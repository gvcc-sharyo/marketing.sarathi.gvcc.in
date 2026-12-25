import type { PoolClient } from '@mkt/db'
import { platformOfChannel } from '../content/paused-services.ts'
import { monthBounds } from '../spending/ledger.ts'
import { adsTotal, limitsFor, usedIn } from '../spending/limits.ts'
import { boughtSelection } from './accounts.ts'

// What a self-serve customer's Home adds to the common figures: the limit they set for AI content and ads, and the
// platforms they bought but have not told us the account for yet.
export interface CustomerHome {
  // Whole rupees chosen when ordering (the AI content cap plus each paid platform's monthly ad cap, as changed since),
  // and what has been used against it. Null when nothing that costs extra was bought.
  limit: { limitInr: number; usedInrMicros: string } | null
  notConnected: string[]
  // Posts waiting for approval, by the channel they were planned for ("" when no plan slot made them).
  waitingByChannel: Array<{ channel: string; posts: number }>
  // For each platform bought: its monthly ad cap and spend (when it has paid ads), and where its posts of the latest
  // weekly plan stand.
  platforms: Array<{
    key: string
    ads: { capInr: number; usedInrMicros: string } | null
    posts: { writing: number; waiting: number; approved: number }
  }>
  // The latest website report, which is what the search services (SEO, GEO, AEO) work from.
  report: { state: 'making' | 'ready' | 'failed'; findings: number | null; at: string } | null
  // Money decisions waiting for a yes (only for a person who may approve budgets; empty for everyone else): the price
  // of making something, or a suggestion to move ad cap.
  decisions: Array<{
    kind: 'estimate' | 'cap'
    id: string
    title: string
    detail: string
    amountInrMicros: string
  }>
  // Ideas the agents wrote on their own that nobody has opened yet.
  newIdeas: number
  // Paid, and the questionnaire is not finished yet (only for a person who may answer it; false for everyone else).
  questionnaireToFinish: boolean
}

const PLATFORM_NAME: Record<string, string> = { meta: 'Meta', google: 'Google', linkedin: 'LinkedIn', x: 'X' }

export async function customerHome(
  client: PoolClient,
  brandId: string,
  now: Date,
  seesMoney: boolean,
  answersQuestionnaire: boolean,
): Promise<CustomerHome> {
  const selection = await boughtSelection(client, brandId)
  const questionnaireToFinish =
    answersQuestionnaire &&
    (
      await client.query<{ due: boolean }>(
        `select exists (select 1 from app.checkout_order where brand_id = $1 and state = 'paid')
            and not exists (select 1 from app.questionnaire where brand_id = $1 and finished_at is not null) as due`,
        [brandId],
      )
    ).rows[0]!.due
  const newIdeas = (
    await client.query<{ n: number }>(
      `select count(*)::int as n from app.idea
        where brand_id = $1 and source = 'weekly' and state = 'ready' and seen_at is null`,
      [brandId],
    )
  ).rows[0]!.n
  const decisions: CustomerHome['decisions'] = []
  if (seesMoney) {
    const estimates = await client.query<{ id: string; title: string; detail: string; amount: string }>(
      `select id, title, detail, amount_inr_micros::text as amount from app.estimate
        where brand_id = $1 and state = 'waiting' order by created_at`,
      [brandId],
    )
    for (const e of estimates.rows)
      decisions.push({
        kind: 'estimate',
        id: e.id,
        title: e.title,
        detail: e.detail,
        amountInrMicros: e.amount,
      })
    const moves = await client.query<{
      id: string
      from_platform: string
      to_platform: string
      amount_inr: number
      reason: string
    }>(
      `select id, from_platform, to_platform, amount_inr, reason from app.cap_suggestion
        where brand_id = $1 and state = 'waiting' order by created_at`,
      [brandId],
    )
    for (const m of moves.rows)
      decisions.push({
        kind: 'cap',
        id: m.id,
        title: `Move ₹${m.amount_inr.toLocaleString('en-IN')} of ad cap from ${PLATFORM_NAME[m.from_platform] ?? m.from_platform} to ${PLATFORM_NAME[m.to_platform] ?? m.to_platform}`,
        detail: m.reason,
        amountInrMicros: String(BigInt(m.amount_inr) * 1_000_000n),
      })
  }
  const noPlatforms = {
    waitingByChannel: [],
    platforms: [],
    report: null,
    decisions,
    newIdeas,
    questionnaireToFinish,
  }
  if (!selection) return { limit: null, notConnected: [], ...noPlatforms }
  const caps = await client.query<{ platform: string; monthly_cap_inr: number }>(
    'select platform, monthly_cap_inr from app.ad_cap where brand_id = $1',
    [brandId],
  )
  const capOf = new Map(caps.rows.map((c) => [c.platform, c.monthly_cap_inr]))
  const links = await client.query<{ platform: string }>(
    'select platform from app.account_link where brand_id = $1',
    [brandId],
  )
  const linked = new Set(links.rows.map((l) => l.platform))
  // The same limit the Spending screen shows: the overall one in force, and what this month has used of it.
  const total = (await limitsFor(client, brandId))?.overall?.limitInr ?? 0
  const { from, to } = monthBounds(now)
  const used = await usedIn(client, brandId, from, to)
  const usedAds = (platform: string) => (used.adsInrMicros.get(platform) ?? 0n).toString()
  const waiting = await client.query<{ channel: string; n: number }>(
    `select coalesce(s.channel, '') as channel, count(*)::int as n
       from app.content_version_state v
       join app.content_version cv on cv.brand_id = v.brand_id and cv.id = v.content_version_id
       left join app.content_plan_slot s on s.brand_id = v.brand_id and s.content_item_id = cv.content_item_id
      where v.brand_id = $1 and v.state = 'awaiting_approval'
      group by 1 order by 2 desc, 1`,
    [brandId],
  )
  const slots = await client.query<{ channel: string; state: string; n: number }>(
    `select s.channel, s.state, count(*)::int as n
       from app.content_plan_slot s
      where s.brand_id = $1
        and s.plan_id = (select id from app.content_plan where brand_id = $1 order by week_start desc limit 1)
      group by 1, 2`,
    [brandId],
  )
  const posts = new Map<string, { writing: number; waiting: number; approved: number }>()
  for (const row of slots.rows) {
    const platform = platformOfChannel(row.channel)
    if (!platform) continue
    const p = posts.get(platform) ?? { writing: 0, waiting: 0, approved: 0 }
    if (row.state === 'planned' || row.state === 'in_production') p.writing += row.n
    if (row.state === 'awaiting_approval') p.waiting += row.n
    if (row.state === 'approved') p.approved += row.n
    posts.set(platform, p)
  }
  const report = await client.query<{ state: string; findings: number | null; at: Date }>(
    `select state, case when jsonb_typeof(findings) = 'array' then jsonb_array_length(findings) end as findings,
            coalesce(finished_at, created_at) as at
       from app.site_report where brand_id = $1 order by created_at desc limit 1`,
    [brandId],
  )
  const latest = report.rows[0]
  return {
    waitingByChannel: waiting.rows.map((w) => ({ channel: w.channel, posts: w.n })),
    platforms: selection.platforms.map((p) => ({
      key: p.key,
      ads: p.paid ? { capInr: capOf.get(p.key) ?? p.adCapInr ?? 0, usedInrMicros: usedAds(p.key) } : null,
      posts: posts.get(p.key) ?? { writing: 0, waiting: 0, approved: 0 },
    })),
    report: latest
      ? {
          state: latest.state === 'ready' ? 'ready' : latest.state === 'failed' ? 'failed' : 'making',
          findings: latest.findings,
          at: latest.at.toISOString(),
        }
      : null,
    limit:
      total > 0 ? { limitInr: total, usedInrMicros: (used.aiInrMicros + adsTotal(used)).toString() } : null,
    notConnected: selection.platforms.filter((p) => !linked.has(p.key)).map((p) => p.key),
    decisions,
    newIdeas,
    questionnaireToFinish,
  }
}
