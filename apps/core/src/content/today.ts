import type { PoolClient } from '@mkt/db'
import { BULK_KINDS } from '@mkt/shared'
import { currentMondayIst } from './plan.ts'

// What waits for the owner (Milestone 14, app flow 4.1): one read for the Today block of Home. Plain reads, no
// locks. Cards are the current versions that wait or failed their checks, and slots that need a decision; passed
// first, oldest first, at most CARD_LIMIT.

export const CARD_LIMIT = 30
const SUMMARY_MAX = 140
const WEEKS_BACK_DAYS = 56

export interface TodayCard {
  itemId: string | null
  versionId: string | null
  hash: string | null
  hashScheme: string | null
  kind: string
  title: string
  summary: string
  channel: string | null
  day: string | null
  // The version's picture as an SVG text (made by code); null for anything that has none.
  thumbnail: string | null
  check: { passed: boolean; reason: string | null }
  waitingSince: string
  overdue: boolean
  // Approve in one tap: only a post that passed, of a kind the brand lets one button approve (R42).
  oneTap: boolean
}

export interface Today {
  cards: TodayCard[]
  more: number
  bulk: { allowed: boolean; count: number }
  beingWritten: number
  plannedThisWeek: boolean
  autoPlan: boolean
  autoPlanNote: string | null
}

interface VersionRow {
  item_id: string
  version_id: string
  hash: string
  hash_scheme: string
  kind: string
  state: string
  title: string | null
  caption: string | null
  first_text: string | null
  thumbnail: string | null
  channel: string | null
  day: string | null
  requested_at: Date | string | null
  created_at: Date | string
  overdue: boolean | null
  reason: string | null
}

interface SlotRow {
  id: string
  content_item_id: string | null
  channel: string
  day: string
  topic: string
  reason: string | null
  at: Date | string
}

const iso = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString()
const clip = (text: string): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= SUMMARY_MAX ? one : `${one.slice(0, SUMMARY_MAX - 1).trimEnd()}…`
}

// `seesBriefs`: a strategy brief is the platform owner's to decide, so only they see its card.
export async function readToday(
  client: PoolClient,
  input: { brandId: string; now: Date; seesBriefs: boolean },
): Promise<Today> {
  const { brandId } = input
  const brand = await client.query<{ auto_plan: boolean; auto_plan_note: string | null }>(
    'select auto_plan, auto_plan_note from app.brand where id = $1',
    [brandId],
  )
  const setting = await client.query<{ bulk_kinds: string[] }>(
    'select bulk_kinds from app.approval_setting where brand_id = $1',
    [brandId],
  )
  const bulkKinds = new Set(setting.rows[0]?.bulk_kinds ?? [])

  const versions = await client.query<VersionRow>(
    `select i.id as item_id, v.id as version_id, v.hash, v.hash_scheme, i.kind::text as kind, s.state::text as state,
            v.payload_canonical::jsonb ->> 'title' as title,
            v.payload_canonical::jsonb ->> 'caption' as caption,
            v.payload_canonical::jsonb -> 'body' -> 0 ->> 'text' as first_text,
            v.provenance ->> 'visual_svg' as thumbnail,
            sl.channel, sl.day::text as day,
            r.requested_at, v.created_at, r.overdue,
            (select c.detail ->> 'reason' from app.check_result c
              where c.brand_id = v.brand_id and c.content_version_id = v.id and c.kind = 'blocking' and c.passed = false
              order by c.created_at, c.id limit 1) as reason
       from app.content_item i
       join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
       join app.content_version_state s on s.brand_id = v.brand_id and s.content_version_id = v.id
       left join app.approval_request r on r.content_version_id = v.id and r.closed_at is null
       left join app.content_plan_slot sl on sl.brand_id = i.brand_id and sl.content_item_id = i.id
      where i.brand_id = $1 and s.state in ('awaiting_approval', 'check_failed')
        and ($2::boolean or i.kind <> 'strategy_brief')
      order by coalesce(r.requested_at, v.created_at), i.id`,
    [brandId, input.seesBriefs],
  )
  const cards: TodayCard[] = versions.rows.map((row) => {
    const passed = row.state === 'awaiting_approval'
    return {
      itemId: row.item_id,
      versionId: row.version_id,
      hash: row.hash,
      hashScheme: row.hash_scheme,
      kind: row.kind,
      title: row.title ?? 'Untitled',
      summary: clip(row.caption ?? row.first_text ?? ''),
      channel: row.channel,
      day: row.day,
      thumbnail: row.thumbnail,
      check: passed
        ? { passed: true, reason: null }
        : { passed: false, reason: row.reason ?? 'It did not pass the checks.' },
      waitingSince: iso(row.requested_at ?? row.created_at),
      overdue: row.overdue ?? false,
      oneTap: passed && row.kind === 'social_post' && bulkKinds.has('social_post'),
    }
  })

  // Slots that need a decision and have no post waiting: the writers gave up, or stopped.
  const waitingItems = new Set(versions.rows.map((row) => row.item_id))
  const since = new Date(input.now.getTime() - WEEKS_BACK_DAYS * 86_400_000).toISOString().slice(0, 10)
  const slots = await client.query<SlotRow>(
    `select s.id, s.content_item_id, s.channel, s.day::text as day, s.topic, s.reason, p.created_at as at
       from app.content_plan_slot s join app.content_plan p on p.brand_id = s.brand_id and p.id = s.plan_id
      where s.brand_id = $1 and s.state = 'needs_decision' and p.week_start >= $2::date
      order by p.created_at, s.day, s.id`,
    [brandId, since],
  )
  for (const slot of slots.rows) {
    if (slot.content_item_id !== null && waitingItems.has(slot.content_item_id)) continue
    cards.push({
      itemId: slot.content_item_id,
      versionId: null,
      hash: null,
      hashScheme: null,
      kind: 'social_post',
      title: `${slot.channel} post: ${slot.topic}`,
      summary: '',
      channel: slot.channel,
      day: slot.day,
      thumbnail: null,
      check: { passed: false, reason: slot.reason ?? 'No post could be made for this slot.' },
      waitingSince: iso(slot.at),
      overdue: false,
      oneTap: false,
    })
  }

  // Passed first, then the ones that need a person; each group oldest first (the sort is stable).
  const ordered = [...cards].sort((a, b) => Number(b.check.passed) - Number(a.check.passed))
  const written = await client.query<{ n: number }>(
    `select count(*)::int as n from app.content_plan_slot where brand_id = $1 and state in ('planned', 'in_production')`,
    [brandId],
  )
  const planned = await client.query(
    'select 1 from app.content_plan where brand_id = $1 and week_start >= $2::date limit 1',
    [brandId, currentMondayIst(input.now)],
  )
  return {
    cards: ordered.slice(0, CARD_LIMIT),
    more: Math.max(0, ordered.length - CARD_LIMIT),
    bulk: {
      allowed: BULK_KINDS.some((kind) => bulkKinds.has(kind)),
      count: ordered.filter((card) => card.oneTap).length,
    },
    beingWritten: written.rows[0]?.n ?? 0,
    plannedThisWeek: planned.rows.length > 0,
    autoPlan: brand.rows[0]?.auto_plan ?? false,
    autoPlanNote: brand.rows[0]?.auto_plan_note ?? null,
  }
}
