import { PayloadRejected } from '@mkt/canonical'
import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { captureError, choosePhoto, parseTrendResult } from '@mkt/shared'
import { shareBrandRow } from '../approvals/requests.ts'
import { AppError } from '../errors.ts'
import type { JobsDeps } from '../jobs/service.ts'
import { activePhotos, photoForPicture } from '../photos/library.ts'
import { storePicture } from '../photos/pictures.ts'
import { refuseIfStopped } from '../content/plan.ts'
import { markAiGenerated } from '../content/ai-label.ts'
import { coloursOfBrand } from '../content/plan-results.ts'
import { aspectOf, assetIdOf, assetRefOf, NO_PHOTO_WARNING, renderPicture } from '../content/picture.ts'
import { recheck } from '../content/post-edit.ts'
import { createVersion } from '../content/versions.ts'
import { recordSpend, spendGate } from '../spending/ledger.ts'
import { MADE_POST_CTA } from './prices.ts'
import { COLUMNS, NOT_FOUND, estimateRowOf, rupees, type EstimateRow, type Row, creditWords } from './rows.ts'

// The picture maker: an approved price for a ready picture post is made by the platform's own code, in one
// transaction. The picture is drawn from the headline in the brand's colours (on the library photo of the product when
// there is one), the post is saved waiting for approval (the code checks run as for any post), the spend is charged
// once to the ledger, and the estimate is "made". Nothing is fetched and no outside tool or model runs. When making
// fails, nothing of it is kept or charged: the estimate stays approved with the reason, and making it again is the
// Try again.
type Deps = Pick<JobsDeps, 'audit' | 'now'>

// A trend picture post says where it goes; the post's channel is named in its title as the other posts are.
const CHANNEL_OF: Record<string, string> = {
  instagram_post: 'Instagram',
  facebook_post: 'Facebook',
  linkedin_post: 'LinkedIn',
}

const FAILED = 'The picture could not be made. Try again in a moment.'

// A photo the worker got from the provider, ready to sit inside a picture.
export interface AiPhoto {
  base64: string
  width: number
  height: number
}

// The refusals whose words are written for the customer, kept as the reason it was not made.
const TOLD = new Set(['brand_stopped', 'over_limit', 'ai_not_bought', 'no_credit'])

// Refused before anything is made: nothing is recorded on the estimate for these.
class NotMakeable extends AppError {}

export async function makePicture(
  pool: Pool,
  deps: Deps,
  brandId: string,
  actor: { userId: string },
  estimateId: string,
  aiPhoto?: AiPhoto,
): Promise<EstimateRow> {
  try {
    return await withBrand(pool, brandId, (client) => make(client, deps, brandId, actor, estimateId, aiPhoto))
  } catch (error) {
    if (error instanceof NotMakeable) throw error
    // The customer reads a short plain reason: the words of a refusal written for them, else a sentence of ours (an
    // unexpected failure itself goes to error reporting).
    const told = error instanceof AppError && TOLD.has(error.code)
    if (!told && !(error instanceof PayloadRejected)) captureError(error)
    const reason = told
      ? (error as AppError).message.slice(0, 300)
      : error instanceof PayloadRejected
        ? 'The picture post could not be stored: a part of its text is not allowed in a post. Ask for the idea again.'
        : FAILED
    const code =
      error instanceof AppError ? error.code : error instanceof PayloadRejected ? 'payload' : 'error'
    return withBrand(pool, brandId, async (client) => {
      const kept = await client.query<Row>(
        `update app.estimate set make_error = $3 where brand_id = $1 and id = $2 and state = 'approved'
          returning ${COLUMNS}`,
        [brandId, estimateId, reason],
      )
      await deps.audit.record(
        {
          action: 'estimate.make_failed',
          actor: actor.userId,
          brandId,
          subject: estimateId,
          outcome: 'failure',
          detail: { code },
        },
        client,
      )
      if (kept.rows[0]) return estimateRowOf(kept.rows[0])
      // Made or decided otherwise meanwhile: what it is now.
      const now = await client.query<Row>(
        `select ${COLUMNS} from app.estimate where brand_id = $1 and id = $2`,
        [brandId, estimateId],
      )
      if (!now.rows[0]) throw NOT_FOUND()
      return estimateRowOf(now.rows[0])
    })
  }
}

async function make(
  client: PoolClient,
  deps: Deps,
  brandId: string,
  actor: { userId: string },
  estimateId: string,
  aiPhoto: AiPhoto | undefined,
): Promise<EstimateRow> {
  // Lock order step 1, as every brand writer takes it; then the estimate, so two at once make it once.
  await shareBrandRow(client, brandId)
  const found = await client.query<Row>(
    `select ${COLUMNS} from app.estimate where brand_id = $1 and id = $2 for update`,
    [brandId, estimateId],
  )
  const row = found.rows[0]
  if (!row) throw new NotMakeable(404, 'not_found', 'There is nothing at this address.')
  if (row.state === 'made') return estimateRowOf(row)
  if (row.state !== 'approved')
    throw new NotMakeable(
      409,
      'not_approved',
      row.state === 'waiting'
        ? 'This price is still waiting for a yes in Approvals.'
        : 'You said not now to this price. Ask again from the idea to put a new price in Approvals.',
    )
  const idea =
    row.idea_id === null
      ? null
      : (
          await client.query<{ state: string; result: unknown; place: string | null; request: string }>(
            'select state, result, place, request from app.idea where brand_id = $1 and id = $2',
            [brandId, row.idea_id],
          )
        ).rows[0]
  const result = idea?.state === 'ready' ? parseTrendResult(idea.result) : null
  // A photo estimate is made only with the photo in hand (estimates/ai-photo.ts).
  const madeHere = row.method === 'canva' || (row.method === 'photo' && aiPhoto !== undefined)
  if (!madeHere || !idea || result?.kind !== 'picture_post')
    throw new NotMakeable(
      409,
      'not_made_here',
      'This is approved and waits to be made. Only a picture post is made at once for now.',
    )

  await refuseIfStopped(client, brandId)
  const now = deps.now()
  const amount = BigInt(row.amount_inr_micros)
  // The limit may have changed since the yes, or other work used the credit.
  const gate = await spendGate(
    client,
    brandId,
    { kind: 'ai', source: row.tool, amountInrMicros: amount },
    now,
  )
  if (!gate.ok && gate.reason === 'no_credit')
    throw new AppError(409, 'no_credit', creditWords(amount, gate.balanceInrMicros))
  if (!gate.ok)
    throw new AppError(
      409,
      gate.reason === 'not_bought' ? 'ai_not_bought' : 'over_limit',
      gate.reason === 'not_bought'
        ? 'Your order no longer has AI content, so this cannot be made.'
        : `This ${rupees(amount)} is now above what is left of your limit. Raise it on Spending, then try again.`,
    )

  // The picture, by code: the headline in the brand's colours, on the library photo of the product when one is named.
  const channel = CHANNEL_OF[idea.place ?? ''] ?? 'Instagram'
  const brand = await client.query<{ name: string }>('select name from app.brand where id = $1', [brandId])
  const colours = await coloursOfBrand(client, brandId)
  // An AI photo is this post's own; otherwise the library photo of the product, when one is named.
  const chosen = aiPhoto
    ? null
    : choosePhoto(
        await activePhotos(client, brandId),
        `${result.headline} ${result.caption} ${idea.request}`,
        null,
        result.headline,
      )
  const library = chosen ? await photoForPicture(client, brandId, chosen.id) : null
  const photo = aiPhoto
    ? {
        id: '',
        subject: '',
        alt: result.picture,
        mediaType: 'image/jpeg' as const,
        orientation: 1,
        ...aiPhoto,
      }
    : library
  const drawn = renderPicture({
    headline: result.headline,
    subline: null,
    brandName: brand.rows[0]?.name ?? '',
    colours: colours.colours,
    channel,
    photo,
    // A post with no photo gets the designed poster, with the fixed call to action drawn on it.
    design: { cta: MADE_POST_CTA, caption: result.caption },
  })
  const svg = aiPhoto ? markAiGenerated(drawn) : drawn
  const ref = assetRefOf(svg)
  const pictureSha256 = await storePicture(client, brandId, svg)

  const item = await client.query<{ id: string }>(
    `insert into app.content_item (brand_id, kind) values ($1, 'social_post') returning id`,
    [brandId],
  )
  const itemId = item.rows[0]!.id
  // Built here, not from a writer's variant: a trend idea cites no facts, and its call to action is the fixed one.
  const payload: Record<string, unknown> = {
    kind: 'social_post',
    language: 'en',
    title: `${channel} post: ${result.headline}`,
    body: [{ type: 'paragraph', text: result.caption }],
    caption: result.caption,
    ...(result.hashtags.length === 0 ? {} : { hashtags: result.hashtags }),
    call_to_action: MADE_POST_CTA,
    assets: [
      {
        asset_id: assetIdOf(ref.sha256),
        sha256: 'sha256:' + ref.sha256,
        byte_length: ref.byteLength,
        media_type: ref.mediaType,
        role: 'visual',
        alt: photo !== null && photo.alt.trim() !== '' ? photo.alt.trim() : result.headline,
      },
    ],
  }
  // The dashboard reads a post's provenance as the writers' (source copywriter, which every edit keeps); `made` says
  // it came from the picture maker.
  const provenance: Record<string, unknown> = {
    source: 'copywriter',
    alternatives: [],
    facts: [],
    pictureSha256,
    visual: {
      headline: result.headline,
      subline: null,
      colours: colours.own ? 'brand' : 'default',
      palette: colours.colours,
      photo: photo !== null,
      ...(photo === null
        ? { photoWarning: NO_PHOTO_WARNING }
        : aiPhoto
          ? { aiPhoto: true, aspect: aspectOf(channel) }
          : {
              photoId: photo.id,
              photoHow: chosen?.how ?? 'subject',
              photoSubject: photo.subject,
              aspect: aspectOf(channel),
            }),
    },
    made: { estimateId, ideaId: row.idea_id, by: 'picture_maker' },
  }
  const userActor = { kind: 'user' as const, userId: actor.userId }
  const version = await createVersion(client, deps, {
    brandId,
    contentItemId: itemId,
    payload,
    createdBy: userActor,
    provenance,
  })
  // A post that fails a check (a word the brand's rules forbid) is still made: it waits in check_failed, where the
  // owner edits it.
  const checked = await recheck(client, deps, {
    brandId,
    versionId: version.versionId,
    payload,
    provenance,
    actor: userActor,
    failedCause: 'made_failed_checks',
  })
  await recordSpend(
    client,
    brandId,
    { kind: 'ai', source: row.tool, amountInrMicros: amount, estimateId, note: 'Picture post' },
    now,
  )
  const updated = await client.query<Row>(
    `update app.estimate set state = 'made', made_at = $3, content_item_id = $4, content_version_id = $5,
            make_error = null
      where brand_id = $1 and id = $2 returning ${COLUMNS}`,
    [brandId, estimateId, now, itemId, version.versionId],
  )
  await deps.audit.record(
    {
      action: 'estimate.made',
      actor: actor.userId,
      brandId,
      subject: estimateId,
      outcome: 'success',
      detail: {
        contentItemId: itemId,
        versionId: version.versionId,
        state: checked.state,
        amountInrMicros: String(amount),
        tool: row.tool,
      },
    },
    client,
  )
  return estimateRowOf(updated.rows[0]!)
}
