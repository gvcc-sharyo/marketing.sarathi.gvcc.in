import type { PoolClient } from '@mkt/db'
import { BULK_KINDS } from '@mkt/shared'
import { currentMondayIst } from './plan.ts'

// What waits for the owner (Milestone 14, app flow 4.1): one read for the Today block of Home. Plain reads, no
// locks. Cards are the current versions that wait or failed their checks, and slots that need a decision; passed
// first, oldest first, at most CARD_LIMIT.

export const CARD_LIMIT = 30
const WEEKS_BACK_DAYS = 56

export interface TodayCard {
  itemId: string | null
  versionId: string | null
  hash: string | null
  hashScheme: string | null
  kind: string
  title: string
  // Everything the approval covers, whole and as written (R83): the caption with its line breaks, the hashtags and
  // the call to action. A card of a slot with no post has an empty caption.
  caption: string
  hashtags: string[]
  callToAction: string | null
  channel: string | null
  day: string | null
  // The address of the version's picture (an image the platform serves with safe headers); null when it has none.
  picture: string | null
  // A plain warning that does not block approval (a post with no photo of its product); null when there is none.
  warning: string | null
  // The picture is a finished picture of the owner's (its words are in it and were not checked by the platform).
  finished: boolean
  // The version has the owner's own video (a player, not a picture); it is never approved from a tile.
  video: boolean
  // The version was written after the owner's comment on the one before it (R134).
  afterComment: boolean
  check: { passed: boolean; reason: string | null }
  waitingSince: string
  overdue: boolean
  // Approve in one tap: only a post that passed, of a kind the brand lets one button approve (R42).
  oneTap: boolean
}

// An approved post the owner has not posted yet (R175: late is gentle, never an alert).
export interface ReadyCard {
  itemId: string
  versionId: string
  hash: string
  hashScheme: string
  title: string
  channel: string | null
  // The planned day (India), null for a post that is in no plan.
  day: string | null
  picture: string | null
  // The post has the owner's own video instead of a picture.
  video: boolean
  // The planned day has passed.
  late: boolean
  approvedAt: string
}

// A post the owner marked as posted lately.
export interface PostedCard {
  itemId: string
  title: string
  channel: string | null
  day: string | null
  postedAt: string
  link: string | null
}

export interface Today {
  cards: TodayCard[]
  // The owner's daily to-do: approved, not yet posted. Planned day first, then the oldest approval.
  ready: ReadyCard[]
  readyMore: number
  // Posted in the last seven days, newest first, at most five.
  posted: PostedCard[]
  more: number
  bulk: { allowed: boolean; count: number }
  beingWritten: number
  plannedThisWeek: boolean
  autoPlan: boolean
  autoPlanNote: string | null
}

// What the order and the counts need: no payload and no picture.
interface WaitingRow {
  item_id: string
  version_id: string
  kind: string
  state: string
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
  hashtags: unknown
  call_to_action: string | null
  has_picture: boolean
  video: boolean
  warning: string | null
  finished: boolean
  after_comment: boolean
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

  // First which versions wait, in the order they are shown (passed first, then the ones that need a person, each
  // oldest first) without their payloads and pictures; then the payloads and pictures of the cards that fit only.
  const waiting = await client.query<WaitingRow>(
    `select i.id as item_id, v.id as version_id, i.kind::text as kind, s.state::text as state
       from app.content_item i
       join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
       join app.content_version_state s on s.brand_id = v.brand_id and s.content_version_id = v.id
       left join app.approval_request r on r.content_version_id = v.id and r.closed_at is null
      where i.brand_id = $1 and s.state in ('awaiting_approval', 'check_failed')
        and ($2::boolean or i.kind <> 'strategy_brief')
      order by (s.state = 'awaiting_approval') desc, coalesce(r.requested_at, v.created_at), i.id`,
    [brandId, input.seesBriefs],
  )
  const shownIds = waiting.rows.slice(0, CARD_LIMIT).map((row) => row.version_id)
  const detail = await client.query<VersionRow>(
    `select i.id as item_id, v.id as version_id, v.hash, v.hash_scheme, i.kind::text as kind, s.state::text as state,
            v.payload_canonical::jsonb ->> 'title' as title,
            v.payload_canonical::jsonb ->> 'caption' as caption,
            v.payload_canonical::jsonb -> 'body' -> 0 ->> 'text' as first_text,
            v.payload_canonical::jsonb -> 'hashtags' as hashtags,
            v.payload_canonical::jsonb ->> 'call_to_action' as call_to_action,
            (v.provenance ? 'pictureSha256' or v.provenance ? 'visual_svg') as has_picture,
            -- A picture the picture maker made is the picture of the post: no photo is missing from it.
            case when v.provenance ? 'made' then null else v.provenance -> 'visual' ->> 'photoWarning' end as warning,
            coalesce((v.provenance -> 'visual' ->> 'finished') = 'true', false) as finished,
            coalesce((v.provenance -> 'visual' ->> 'video') = 'true', false) as video,
            s.state = 'awaiting_approval' and v.provenance ->> 'source' = 'copywriter' and exists (
              select 1 from app.content_version pv
                join app.approval a on a.brand_id = pv.brand_id and a.content_version_id = pv.id
               where pv.brand_id = v.brand_id and pv.content_item_id = v.content_item_id
                 and pv.number = v.number - 1 and a.decision = 'changes_requested'
            ) as after_comment,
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
      where i.brand_id = $1 and v.id = any($2::uuid[])`,
    [brandId, shownIds],
  )
  const byVersion = new Map(detail.rows.map((row) => [row.version_id, row]))
  const rows = shownIds.flatMap((id) => byVersion.get(id) ?? [])
  const cards: TodayCard[] = rows.map((row) => {
    const passed = row.state === 'awaiting_approval'
    return {
      itemId: row.item_id,
      versionId: row.version_id,
      hash: row.hash,
      hashScheme: row.hash_scheme,
      kind: row.kind,
      title: row.title ?? 'Untitled',
      caption: row.caption ?? row.first_text ?? '',
      hashtags: Array.isArray(row.hashtags)
        ? row.hashtags.filter((t): t is string => typeof t === 'string')
        : [],
      callToAction: row.call_to_action,
      channel: row.channel,
      day: row.day,
      picture: row.has_picture
        ? `/api/v1/brands/${brandId}/content/${row.item_id}/versions/${row.version_id}/picture`
        : null,
      warning: row.warning ?? null,
      finished: row.finished,
      video: row.video,
      afterComment: row.after_comment === true,
      check: passed
        ? { passed: true, reason: null }
        : { passed: false, reason: row.reason ?? 'It did not pass the checks.' },
      waitingSince: iso(row.requested_at ?? row.created_at),
      overdue: row.overdue ?? false,
      oneTap: passed && row.kind === 'social_post' && !row.video && bulkKinds.has('social_post'),
    }
  })

  // Slots that need a decision and have no post waiting: the writers gave up, or stopped.
  const waitingItems = new Set(waiting.rows.map((row) => row.item_id))
  const since = new Date(input.now.getTime() - WEEKS_BACK_DAYS * 86_400_000).toISOString().slice(0, 10)
  const slots = await client.query<SlotRow>(
    `select s.id, s.content_item_id, s.channel, s.day::text as day, s.topic, s.reason, p.created_at as at
       from app.content_plan_slot s join app.content_plan p on p.brand_id = s.brand_id and p.id = s.plan_id
      where s.brand_id = $1 and s.state = 'needs_decision' and p.week_start >= $2::date
      order by p.created_at, s.day, s.id`,
    [brandId, since],
  )
  let slotCards = 0
  for (const slot of slots.rows) {
    if (slot.content_item_id !== null && waitingItems.has(slot.content_item_id)) continue
    slotCards += 1
    cards.push({
      itemId: slot.content_item_id,
      versionId: null,
      hash: null,
      hashScheme: null,
      kind: 'social_post',
      title: `${slot.channel} post: ${slot.topic}`,
      caption: '',
      hashtags: [],
      callToAction: null,
      channel: slot.channel,
      day: slot.day,
      picture: null,
      warning: null,
      finished: false,
      video: false,
      afterComment: false,
      check: { passed: false, reason: slot.reason ?? 'No post could be made for this slot.' },
      waitingSince: iso(slot.at),
      overdue: false,
      oneTap: false,
    })
  }

  const written = await client.query<{ n: number }>(
    `select count(*)::int as n from app.content_plan_slot where brand_id = $1 and state in ('planned', 'in_production')`,
    [brandId],
  )
  const planned = await client.query(
    'select 1 from app.content_plan where brand_id = $1 and week_start >= $2::date limit 1',
    [brandId, currentMondayIst(input.now)],
  )
  const istToday = new Date(input.now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  const readyRows = await client.query<{
    item_id: string
    version_id: string
    hash: string
    hash_scheme: string
    title: string | null
    has_picture: boolean
    video: boolean
    channel: string | null
    day: string | null
    approved_at: Date | string
  }>(
    `select i.id as item_id, v.id as version_id, v.hash, v.hash_scheme,
            v.payload_canonical::jsonb ->> 'title' as title,
            (v.provenance ? 'pictureSha256' or v.provenance ? 'visual_svg') as has_picture,
            coalesce((v.provenance -> 'visual' ->> 'video') = 'true', false) as video,
            sl.channel, sl.day::text as day, s.updated_at as approved_at
       from app.content_item i
       join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
       join app.content_version_state s on s.brand_id = v.brand_id and s.content_version_id = v.id
       left join app.content_plan_slot sl on sl.brand_id = i.brand_id and sl.content_item_id = i.id
      where i.brand_id = $1 and i.kind = 'social_post' and s.state = 'approved'
      order by sl.day nulls last, s.updated_at, i.id`,
    [brandId],
  )
  const ready: ReadyCard[] = readyRows.rows.slice(0, CARD_LIMIT).map((row) => ({
    itemId: row.item_id,
    versionId: row.version_id,
    hash: row.hash,
    hashScheme: row.hash_scheme,
    title: row.title ?? 'Untitled',
    channel: row.channel,
    day: row.day,
    picture: row.has_picture
      ? `/api/v1/brands/${brandId}/content/${row.item_id}/versions/${row.version_id}/picture`
      : null,
    video: row.video,
    late: row.day !== null && row.day < istToday,
    approvedAt: iso(row.approved_at),
  }))
  const postedRows = await client.query<{
    item_id: string
    title: string | null
    channel: string | null
    day: string | null
    posted_at: Date | string
    post_link: string | null
  }>(
    `select i.id as item_id, v.payload_canonical::jsonb ->> 'title' as title, sl.channel, sl.day::text as day,
            m.posted_at, m.post_link
       from app.manual_post m
       join app.content_item i on i.brand_id = m.brand_id and i.id = m.content_item_id
       join app.content_version v on v.brand_id = m.brand_id and v.id = m.content_version_id
       join app.content_version_state s on s.brand_id = v.brand_id and s.content_version_id = v.id
       left join app.content_plan_slot sl on sl.brand_id = i.brand_id and sl.content_item_id = i.id
      where m.brand_id = $1 and m.undone_at is null and s.state = 'published' and m.posted_at >= $2
      order by m.posted_at desc, m.id
      limit 5`,
    [brandId, new Date(input.now.getTime() - 7 * 86_400_000).toISOString()],
  )
  return {
    cards: cards.slice(0, CARD_LIMIT),
    ready,
    readyMore: Math.max(0, readyRows.rows.length - CARD_LIMIT),
    posted: postedRows.rows.map((row) => ({
      itemId: row.item_id,
      title: row.title ?? 'Untitled',
      channel: row.channel,
      day: row.day,
      postedAt: iso(row.posted_at),
      link: row.post_link,
    })),
    more: Math.max(0, waiting.rows.length + slotCards - CARD_LIMIT),
    bulk: {
      allowed: BULK_KINDS.some((kind) => bulkKinds.has(kind)),
      count: waiting.rows.filter(
        (row) =>
          row.state === 'awaiting_approval' && row.kind === 'social_post' && bulkKinds.has('social_post'),
      ).length,
    },
    beingWritten: written.rows[0]?.n ?? 0,
    plannedThisWeek: planned.rows.length > 0,
    autoPlan: brand.rows[0]?.auto_plan ?? false,
    autoPlanNote: brand.rows[0]?.auto_plan_note ?? null,
  }
}
