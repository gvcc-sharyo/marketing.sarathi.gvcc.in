import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { parseTrendResult, PHOTO_MAX_BYTES, sniffPhoto } from '@mkt/shared'
import sharp from 'sharp'
import { refuseIfStopped } from '../content/plan.ts'
import { AppError } from '../errors.ts'
import type { JobsDeps } from '../jobs/service.ts'
import { spendGate } from '../spending/ledger.ts'
import { makePicture, type AiPhoto } from './make-picture.ts'
import { COLUMNS, NOT_FOUND, estimateRowOf, type EstimateRow, type Row } from './rows.ts'

// A photo made with AI. The yes leaves the estimate "approved"; the worker, the only part of the platform that holds
// the provider's key, claims it here, gets a photo and hands it back, and the post is made and charged then. A try
// costs the platform money, so there are three at most for one price.
type Deps = Pick<JobsDeps, 'audit' | 'now'>

export const PHOTO_TRIES = 3
const STALE_MS = 3 * 60_000
// A yes is for a picture now: one still unmade after this long (the worker was away) is not made and charged later.
const WAIT_LIMIT_MS = 60 * 60_000
const WAITED = 'The photo could not be made in time. Try again, or use your own photo.'

export const PHOTO_FAILURES = {
  not_set_up: 'Photos made with AI are not switched on yet. Use your own photo instead.',
  no_picture: 'No photo could be made for this scene. Try again, or use your own photo.',
  error: 'The photo could not be made just now. Try again in a moment.',
} as const
export type PhotoFailure = keyof typeof PHOTO_FAILURES
const USED_UP = 'We tried three times and could not make this photo. Use your own photo instead.'

// What goes to the provider: the scene and nothing else (not the headline, the caption or the business's name). The
// platform draws the words itself, so the photo must hold none.
const promptOf = (scene: string): string =>
  [
    'A realistic photograph for a social media post by a business in India, natural light, uncluttered.',
    `Scene: ${scene}`,
    'Strictly no text anywhere: no letters, numbers, signs, labels, papers with writing, screens with writing, logos, brand names or watermarks. Boxes and products are plain and unbranded.',
  ].join('\n')

export interface ClaimedPhoto {
  id: string
  brandId: string
  prompt: string
  aspect: '4:3' | '3:2'
}

async function fail(
  client: PoolClient,
  deps: Deps,
  brandId: string,
  estimateId: string,
  reason: string,
  code: string,
): Promise<void> {
  const kept = await client.query(
    `update app.estimate set make_error = $3
      where brand_id = $1 and id = $2 and method = 'photo' and state = 'approved' returning id`,
    [brandId, estimateId, reason.slice(0, 300)],
  )
  if (kept.rows.length === 0) return
  await deps.audit.record(
    {
      action: 'estimate.make_failed',
      actor: null,
      actorKind: 'system',
      brandId,
      subject: estimateId,
      outcome: 'failure',
      detail: { code },
    },
    client,
  )
}

// Photos switched off: what is still waiting is ended with the reason, so no screen waits for it and nothing is made
// and charged when they are switched on again.
async function endWaiting(pool: Pool, deps: Deps, brandId: string): Promise<void> {
  await withBrand(pool, brandId, async (client) => {
    const waiting = await client.query<{ id: string }>(
      `select id from app.estimate
        where brand_id = $1 and method = 'photo' and state = 'approved' and make_error is null
          for update skip locked`,
      [brandId],
    )
    for (const { id } of waiting.rows)
      await fail(client, deps, brandId, id, PHOTO_FAILURES.not_set_up, 'not_set_up')
  })
}

// The oldest waiting request (or one whose worker went away). What would stop the post being made is checked before
// the provider is asked, so no money is spent on a photo that could not be used.
export async function claimAiPhoto(pool: Pool, deps: Deps, on: boolean): Promise<ClaimedPhoto | null> {
  const brands = await pool.query<{ id: string }>('select app.brands_with_ai_photos() as id')
  for (const { id: brandId } of brands.rows) {
    if (!on) {
      await endWaiting(pool, deps, brandId)
      continue
    }
    const claimed = await withBrand(pool, brandId, async (client): Promise<ClaimedPhoto | null> => {
      const now = deps.now()
      const next = await client.query<{
        id: string
        tool: 'platform'
        amount: string
        tries: number
        result: unknown
        place: string | null
        since: Date
      }>(
        `select e.id, e.tool, e.amount_inr_micros::text as amount, e.photo_tries as tries, i.result, i.place,
                greatest(e.decided_at, e.photo_queued_at) as since
           from app.estimate e join app.idea i on i.brand_id = e.brand_id and i.id = e.idea_id
          where e.brand_id = $1 and e.method = 'photo' and e.state = 'approved' and e.make_error is null
            and (e.photo_claimed_at is null or e.photo_claimed_at < $2)
          order by e.decided_at limit 1 for update of e skip locked`,
        [brandId, new Date(now.getTime() - STALE_MS)],
      )
      const row = next.rows[0]
      if (!row) return null
      const result = parseTrendResult(row.result)
      if (row.tries >= PHOTO_TRIES || result?.kind !== 'picture_post') {
        await fail(client, deps, brandId, row.id, USED_UP, 'tries')
        return null
      }
      if (now.getTime() - row.since.getTime() > WAIT_LIMIT_MS) {
        await fail(client, deps, brandId, row.id, WAITED, 'waited')
        return null
      }
      try {
        await refuseIfStopped(client, brandId)
      } catch (error) {
        if (!(error instanceof AppError)) throw error
        await fail(client, deps, brandId, row.id, error.message, error.code)
        return null
      }
      const gate = await spendGate(
        client,
        brandId,
        { kind: 'ai', source: row.tool, amountInrMicros: BigInt(row.amount) },
        now,
      )
      if (!gate.ok) {
        const short = gate.reason === 'no_credit'
        const why = short
          ? 'There is not enough AI credit left for this. Top up on Spending, then try again.'
          : 'This is now above what is left of your AI limit. Raise it on Spending, then try again.'
        await fail(client, deps, brandId, row.id, why, short ? 'no_credit' : 'over_limit')
        return null
      }
      await client.query(
        `update app.estimate set photo_claimed_at = $3, photo_tries = photo_tries + 1 where brand_id = $1 and id = $2`,
        [brandId, row.id, now],
      )
      // Instagram's picture holds the photo in a 4:3 area above the headline, the others in a wider one.
      const aspect = row.place === null || row.place === 'instagram_post' ? '4:3' : '3:2'
      return { id: row.id, brandId, prompt: promptOf(result.picture), aspect }
    })
    if (claimed) return claimed
  }
  return null
}

// The photo as a picture can hold it: a JPEG within the library's size limit.
async function readyPhoto(bytes: Buffer): Promise<AiPhoto> {
  const refused = () => new AppError(400, 'not_a_picture', 'That is not a picture that can be used.')
  if (sniffPhoto(bytes) === null) throw refused()
  try {
    let out = await sharp(bytes)
      .rotate()
      .resize({ width: 1280, withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer({ resolveWithObject: true })
    if (out.data.length > PHOTO_MAX_BYTES)
      out = await sharp(out.data).jpeg({ quality: 70 }).toBuffer({ resolveWithObject: true })
    return { base64: out.data.toString('base64'), width: out.info.width, height: out.info.height }
  } catch {
    throw refused()
  }
}

// The worker hands the photo over. The post is made on behalf of the person who said yes; handed over twice, it is
// made and charged once.
export async function acceptAiPhoto(
  pool: Pool,
  deps: Deps,
  input: { brandId: string; estimateId: string; bytes: Buffer },
): Promise<{ made: boolean }> {
  const found = await withBrand(pool, input.brandId, (client) =>
    client.query<{ decided_by: string }>(
      `select decided_by from app.estimate
        where brand_id = $1 and id = $2 and method = 'photo' and state in ('approved', 'made')`,
      [input.brandId, input.estimateId],
    ),
  )
  const row = found.rows[0]
  if (!row) throw NOT_FOUND()
  const photo = await readyPhoto(input.bytes)
  const made = await makePicture(
    pool,
    deps,
    input.brandId,
    { userId: row.decided_by },
    input.estimateId,
    photo,
  )
  return { made: made.state === 'made' }
}

export async function failAiPhoto(
  pool: Pool,
  deps: Deps,
  input: { brandId: string; estimateId: string; why: PhotoFailure },
): Promise<void> {
  await withBrand(pool, input.brandId, async (client) => {
    const found = await client.query<{ photo_tries: number }>(
      'select photo_tries from app.estimate where brand_id = $1 and id = $2',
      [input.brandId, input.estimateId],
    )
    // After the last try the words must not offer another.
    const usedUp = input.why !== 'not_set_up' && (found.rows[0]?.photo_tries ?? 0) >= PHOTO_TRIES
    const reason = usedUp ? USED_UP : PHOTO_FAILURES[input.why]
    await fail(client, deps, input.brandId, input.estimateId, reason, input.why)
  })
}

// "Try again" on a photo puts the request back in line for the worker.
export async function retryAiPhoto(
  pool: Pool,
  deps: Deps,
  brandId: string,
  estimateId: string,
): Promise<EstimateRow> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<Row & { photo_tries: number }>(
      `select ${COLUMNS}, photo_tries from app.estimate where brand_id = $1 and id = $2 for update`,
      [brandId, estimateId],
    )
    const row = found.rows[0]
    if (!row) throw NOT_FOUND()
    if (row.state !== 'approved' || row.make_error === null) return estimateRowOf(row)
    if (row.photo_tries >= PHOTO_TRIES) throw new AppError(409, 'too_many_tries', USED_UP)
    const updated = await client.query<Row>(
      `update app.estimate set make_error = null, photo_claimed_at = null, photo_queued_at = $3
        where brand_id = $1 and id = $2 returning ${COLUMNS}`,
      [brandId, estimateId, deps.now()],
    )
    return estimateRowOf(updated.rows[0]!)
  })
}
