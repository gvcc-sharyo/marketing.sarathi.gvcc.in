import { PayloadRejected } from '@mkt/canonical'
import type { PoolClient } from '@mkt/db'
import {
  captionLimit,
  coloursProblem,
  copywriterFactIssues,
  copywriterInputSchema,
  copywriterResultSchema,
  creativeDirectorInputSchema,
  creativeDirectorReviewIssues,
  creativeDirectorResultSchema,
  DEFAULT_POST_COLOURS,
  SCORE_KEYS,
  socialPostPayload,
  type CreativeDirectorResult,
  type PostColours,
  type PostVariant,
  winnerProblems,
} from '@mkt/shared'
import { AppError } from '../errors.ts'
import type { ResultHandler } from '../jobs/results.ts'
import type { SettledHook } from '../jobs/service.ts'
import { clip } from '../onboarding/input-text.ts'
import { refusalInSavepoint } from './change-handlers.ts'
import { activePhotos, photoForPicture } from '../photos/library.ts'
import { storePicture } from '../photos/pictures.ts'
import { staleCitation } from './invalidate.ts'
import {
  aspectOf,
  assetIdOf,
  assetRefOf,
  choosePhotoFor,
  NO_PHOTO_WARNING,
  renderPicture,
  type PostPhoto,
} from './picture.ts'
import {
  commentOf,
  previousOf,
  REWRITE_LIMIT,
  startCopywriterWithin,
  startCreativeDirectorWithin,
  type ContentDeps,
  type SlotToWrite,
} from './plan.ts'
import { failedChecks, postChecks, type CheckOutcome } from './post-checks.ts'
import { askedOf, choiceFields, pictureChoice, type PictureChoice } from './visual-choice.ts'
import { createVersion, moveState } from './versions.ts'

// The copywriter's and the Creative Director's results (Phase 3 design 5.3 to 5.5). Variants live in the slot's
// drafts until the director picks a winner: versions are immutable, so only the winner becomes one.

const REASON_MAX = 500
const SYSTEM = { kind: 'system' } as const

interface SlotRow extends SlotToWrite {
  state: string
  attempt: number
  content_item_id: string | null
}

// The slot a job belongs to (its current job), locked. A result for a job no slot waits on any more is ignored:
// the job is finished and nothing is written.
async function slotOfJob(client: PoolClient, brandId: string, jobId: string): Promise<SlotRow | null> {
  const found = await client.query<SlotRow>(
    `select id, channel, day::text as day, theme, topic, state, attempt, content_item_id
       from app.content_plan_slot where brand_id = $1 and job_id = $2 for update`,
    [brandId, jobId],
  )
  const slot = found.rows[0]
  return slot && slot.state === 'in_production' ? slot : null
}

const storedInput = async (client: PoolClient, jobId: string): Promise<unknown> =>
  (await client.query<{ input: unknown }>('select input from app.job_input where job_id = $1', [jobId]))
    .rows[0]!.input

// What the code checks need: the facts and the rules in force now.
export async function checkContext(
  client: PoolClient,
  brandId: string,
  channel: string,
  factIds: readonly string[],
) {
  const facts = await client.query<{ id: string }>(
    `select id from app.verified_fact where brand_id = $1 and status = 'active' and id = any($2::uuid[])`,
    [brandId, [...factIds]],
  )
  const rules = await client.query<{ kind: string; text: string }>(
    'select kind, text from app.safety_rule where brand_id = $1 and active',
    [brandId],
  )
  return {
    activeFactIds: new Set(facts.rows.map((row) => row.id)),
    rules: rules.rows,
    captionLimit: captionLimit(channel),
  }
}

async function audit(
  deps: ContentDeps,
  client: PoolClient,
  action: string,
  brandId: string,
  slotId: string,
  outcome: 'success' | 'failure',
  detail: Record<string, unknown>,
): Promise<void> {
  await deps.audit.record(
    { action, actor: null, actorKind: 'agent', brandId, subject: slotId, outcome, detail },
    client,
  )
}

// The slot cannot produce a post: it says why, in plain words, and waits for the owner's decision.
async function needsDecision(
  deps: ContentDeps,
  client: PoolClient,
  brandId: string,
  slotId: string,
  reason: string,
): Promise<unknown> {
  const text = clip(reason, REASON_MAX) ?? 'No post could be made for this slot.'
  await client.query(
    `update app.content_plan_slot set state = 'needs_decision', reason = $3 where brand_id = $1 and id = $2`,
    [brandId, slotId, text],
  )
  await audit(deps, client, 'content.slot_failed', brandId, slotId, 'failure', { reason: text })
  return { slotId, state: 'needs_decision' }
}

// Writes the slot again with the reasons, or, after the second rewrite, gives it to the owner.
async function reviseOrGiveUp(
  deps: ContentDeps,
  client: PoolClient,
  // `why` is for the writer's next try; `plain` is what the owner reads if the slot gives up (it defaults to `why`).
  ctx: { brandId: string; slot: SlotRow; previous: PostVariant[]; why: string; plain?: string },
): Promise<unknown> {
  const { brandId, slot } = ctx
  if (slot.attempt >= REWRITE_LIMIT)
    return needsDecision(deps, client, brandId, slot.id, ctx.plain ?? ctx.why)
  await client.query(
    `update app.content_plan_slot set attempt = attempt + 1 where brand_id = $1 and id = $2`,
    [brandId, slot.id],
  )
  const outcome = await refusalInSavepoint(client, () =>
    startCopywriterWithin(client, deps, {
      brandId,
      slot,
      actor: SYSTEM,
      change: { comment: commentOf(ctx.why), previous: previousOf(ctx.previous) },
      rewrite: true,
    }),
  )
  if ('refused' in outcome) return needsDecision(deps, client, brandId, slot.id, outcome.refused.message)
  return { slotId: slot.id, state: 'in_production', attempt: slot.attempt + 1 }
}

// ---- A job that ends without a result ----

export const WRITER_STOPPED = 'The writer stopped before it finished.'
export const WRITER_CANCELLED = 'The writer was stopped on purpose.'

// Called when a copywriter or Creative Director job settles (jobs/service.ts SettledHook): by its result being
// applied, which the result handler has already dealt with, or by its being marked dead, which nothing else tells
// the slot. A slot still in production on a job that has no result says so and waits for the owner, who writes it
// again by planning the week again; without this it would read "being written" for ever.
export function slotSettledHook(deps: ContentDeps): SettledHook {
  return async (client, ctx) => {
    const job = await client.query<{ finished: boolean; cancelled: boolean }>(
      `select i.finished_at is not null as finished, c.cancel_requested as cancelled
         from app.job_input i join app.job_control c on c.job_id = i.job_id
        where i.job_id = $1`,
      [ctx.jobId],
    )
    if (!job.rows[0] || job.rows[0].finished) return
    const slot = await slotOfJob(client, ctx.brandId, ctx.jobId)
    if (!slot) return
    await needsDecision(
      deps,
      client,
      ctx.brandId,
      slot.id,
      job.rows[0].cancelled ? WRITER_CANCELLED : WRITER_STOPPED,
    )
  }
}

const invalid = () => new AppError(422, 'result_invalid', 'The result is not a valid set of post variants.')
const unknownFact = () =>
  new AppError(
    422,
    'unknown_fact',
    "A variant cites a fact that is not one of the brand's facts in force. Cite only the facts the job was given.",
  )

// ---- copywriter.v1 ----

// Checked again here (the worker's check is not trusted). A result that asks is not a set of variants. A variant
// that fails a code check is dropped; those left (two at least, for the director to compare) go to the Creative
// Director. With fewer, the copywriter writes again with the reasons, twice at most, then the slot waits for the
// owner.
export function copywriterResultHandler(deps: ContentDeps): ResultHandler {
  return async (client, ctx) => {
    const parsed = copywriterResultSchema.safeParse(ctx.result)
    if (!parsed.success || parsed.data.ask !== null) throw invalid()
    const input = copywriterInputSchema.parse(await storedInput(client, ctx.jobId))
    // Only an invented fact refuses the reply. A forbidden word, a second call to action or a long caption is a
    // reason to drop that variant (below), with the reason for the next try.
    if (copywriterFactIssues(parsed.data, input).length > 0) throw unknownFact()

    const slot = await slotOfJob(client, ctx.brandId, ctx.jobId)
    if (!slot) return { ignored: 'slot_not_waiting' }
    const variants = parsed.data.variants
    const context = await checkContext(
      client,
      ctx.brandId,
      slot.channel,
      variants.flatMap((variant) => variant.factIds),
    )
    const survivors: PostVariant[] = []
    const reasons: string[] = []
    variants.forEach((variant, i) => {
      const failed = failedChecks(postChecks(variant, context))
      if (failed.length === 0) survivors.push(variant)
      else reasons.push(`Variant ${i + 1}: ${failed.map((check) => check.reason).join(' ')}`)
    })
    await client.query(
      `update app.content_plan_slot set drafts = $3::jsonb where brand_id = $1 and id = $2`,
      [ctx.brandId, slot.id, JSON.stringify(survivors)],
    )

    if (survivors.length >= 2) {
      const started = await refusalInSavepoint(client, () =>
        startCreativeDirectorWithin(client, deps, {
          brandId: ctx.brandId,
          slotId: slot.id,
          copywriterInput: input,
          variants: survivors,
        }),
      )
      if ('refused' in started)
        return needsDecision(deps, client, ctx.brandId, slot.id, started.refused.message)
      return { slotId: slot.id, state: 'in_production', variants: survivors.length }
    }
    // The writer is told to write two or three that pass; the owner is told how it stands.
    const one = survivors.length === 1
    return reviseOrGiveUp(deps, client, {
      brandId: ctx.brandId,
      slot,
      previous: variants,
      why: `Nothing could be used. ${reasons.join(' ')}${one ? ' Only one variant passed the checks: write two or three that do.' : ''}`,
      plain: `Not enough versions of this post passed the checks. ${reasons.map((r) => r.replace(/^Variant /, 'Version ')).join(' ')}${one ? ' Only one passed, and two are needed to choose between.' : ''}`,
    })
  }
}

// ---- creative_director.v1 ----

const SCORE_NAMES: Record<(typeof SCORE_KEYS)[number], string> = {
  brandVoice: 'brand_voice',
  clarity: 'clarity',
  originality: 'originality',
  fitForPlatform: 'fit_for_platform',
  callToAction: 'call_to_action',
  visualQuality: 'visual_quality',
}

const reviewsText = (result: CreativeDirectorResult): string =>
  result.reviews.map((review) => `Variant ${review.index + 1}: ${review.note}`).join(' ')

// A set of variants from a comment only about the picture: the words (caption, hashtags, call to action, headline and
// subline) are the same in every variant, and at least one variant asks for a background or a layout (R163).
export function isPictureOnlyRun(variants: readonly PostVariant[]): boolean {
  if (variants.length === 0 || !variants.some((variant) => askedOf(variant.visualChange) !== null))
    return false
  const words = (variant: PostVariant) =>
    JSON.stringify([
      variant.caption,
      variant.hashtags,
      variant.callToAction,
      variant.visual.headline,
      variant.visual.subline,
    ])
  return variants.every((variant) => words(variant) === words(variants[0]!))
}

// The variant a picture-only run is made from when the reviewer named no usable winner: the best scored of those
// that ask for a picture change (the others would leave the picture as it was); the first on a tie.
function bestPictureVariant(variants: readonly PostVariant[], result: CreativeDirectorResult): number {
  const total = (index: number) =>
    SCORE_KEYS.reduce((sum, key) => sum + result.reviews.find((r) => r.index === index)!.scores[key], 0)
  let best = -1
  for (const [index, variant] of variants.entries()) {
    if (askedOf(variant.visualChange) === null) continue
    if (best === -1 || total(index) > total(best)) best = index
  }
  return best === -1 ? 0 : best
}

// Checked again here. With no winner, or a winner that no longer passes the code checks (a fact retired since), the
// copywriter writes again with the director's notes (a picture-only run, whose words the owner has seen, picks a
// variant instead of writing again). With a winner: one social_post item for the slot, its version
// (the winner, with its alternatives and scores kept), the check results, and the version waits for approval.
export function creativeDirectorResultHandler(deps: ContentDeps): ResultHandler {
  return async (client, ctx) => {
    const parsed = creativeDirectorResultSchema.safeParse(ctx.result)
    if (!parsed.success) throw new AppError(422, 'result_invalid', 'The result is not a valid review.')
    const result = parsed.data
    const input = creativeDirectorInputSchema.parse(await storedInput(client, ctx.jobId))
    if (creativeDirectorReviewIssues(result, input).length > 0)
      throw new AppError(422, 'result_invalid', 'The result is not a valid review.')

    const slot = await slotOfJob(client, ctx.brandId, ctx.jobId)
    if (!slot) return { ignored: 'slot_not_waiting' }
    const revise = (why: string) =>
      reviseOrGiveUp(deps, client, {
        brandId: ctx.brandId,
        slot,
        previous: input.variants,
        why,
      })

    // A run that only changes the picture (R163) has the owner's own, already seen words in every variant, so the
    // reviewer's verdict on the words is no reason to write them again: the post is made from one of the variants.
    const pictureOnly = isPictureOnlyRun(input.variants)
    let winnerIndex: number
    if (result.winner === null) {
      if (!pictureOnly)
        return revise(`The reviewer found no variant good enough: ${result.reason} ${reviewsText(result)}`)
      winnerIndex = bestPictureVariant(input.variants, result)
    } else {
      winnerIndex = result.winner
      // A pick that is flagged (wording its facts do not support, unsafe, a second call to action) or scores under
      // the pass mark is no winner: the post is written again with what the reviewer said about each variant. On a
      // picture-only run the pick stands (unless it asks for no picture change, when the best that does is used).
      if (winnerProblems(result.reviews.find((review) => review.index === winnerIndex)!).length > 0) {
        if (!pictureOnly) return revise(`The reviewer found no variant good enough. ${reviewsText(result)}`)
        if (askedOf(input.variants[winnerIndex]!.visualChange) === null)
          winnerIndex = bestPictureVariant(input.variants, result)
      }
    }
    const winner = input.variants[winnerIndex]!
    const context = await checkContext(client, ctx.brandId, slot.channel, winner.factIds)
    const checks = postChecks(winner, context)
    const failed = failedChecks(checks)
    if (failed.length > 0)
      return revise(
        `The best variant no longer passes the checks. ${failed.map((check) => check.reason).join(' ')}`,
      )
    const made = await makePost(deps, client, { ctx, slot, input, result, winnerIndex, checks })
    return 'unusable' in made
      ? revise(`The best variant could not be used as a post: ${made.unusable} ${reviewsText(result)}`)
      : made
  }
}

// What stops a made post from being kept, in plain words, thrown inside makePost's savepoint.
class Unusable extends Error {}

async function makePost(
  deps: ContentDeps,
  client: PoolClient,
  args: {
    ctx: { brandId: string; runId: string; jobId: string }
    slot: SlotRow
    input: ReturnType<typeof creativeDirectorInputSchema.parse>
    result: CreativeDirectorResult
    winnerIndex: number
    checks: CheckOutcome[]
  },
): Promise<Record<string, unknown> | { unusable: string }> {
  // The post is made inside a savepoint: when it cannot be kept (its text cannot be stored, or a fact it cites
  // moved while it was being made) everything written for it is undone and the slot writes again.
  await client.query('savepoint make_post')
  try {
    const made = await writePost(deps, client, args)
    await client.query('release savepoint make_post')
    return made
  } catch (error) {
    if (!(error instanceof PayloadRejected || error instanceof Unusable)) throw error
    await client.query('rollback to savepoint make_post')
    await client.query('release savepoint make_post')
    return {
      unusable:
        error instanceof Unusable
          ? error.message
          : 'Its text could not be stored (a line break or a hidden character in a part that must be one line).',
    }
  }
}

// The brand's own colours for the picture, when the owner set a valid set; the standard colours otherwise.
export async function coloursOfBrand(
  client: PoolClient,
  brandId: string,
): Promise<{ colours: PostColours; own: boolean }> {
  const found = await client.query<{ post_colours: PostColours | null }>(
    'select post_colours from app.brand where id = $1',
    [brandId],
  )
  const set = found.rows[0]?.post_colours ?? null
  return set !== null && coloursProblem(set) === null
    ? { colours: set, own: true }
    : { colours: DEFAULT_POST_COLOURS, own: false }
}

const SOURCE_MAX = 200
const NO_CHOICE: PictureChoice = { background: null, layout: null }

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

// The owner's finished picture of the post's last version (its stored picture and the owner's description of it), or
// null when that version was not made on one.
async function finishedOf(
  client: PoolClient,
  brandId: string,
  earlier: { provenance: Record<string, unknown> | null; payload_canonical: string } | null,
): Promise<{
  svg: string | null
  alt: string
  video: { sha256: string; mediaType: string; byteLength: number } | null
} | null> {
  if (earlier === null || record(earlier.provenance?.visual).finished !== true) return null
  const payloadOf = JSON.parse(earlier.payload_canonical) as Record<string, unknown>
  const visualAsset = (Array.isArray(payloadOf.assets) ? payloadOf.assets.map(record) : []).find(
    (asset) => asset.role === 'visual',
  )
  // The owner's own video stays as it is, with the owner's description of it (R131 holds for video too).
  const videoSha = record(earlier.provenance?.visual).videoSha256
  if (record(earlier.provenance?.visual).video === true && typeof videoSha === 'string') {
    const video = await client.query<{ media_type: string; byte_length: string }>(
      'select media_type, byte_length::text from app.post_video where brand_id = $1 and sha256 = $2',
      [brandId, videoSha],
    )
    if (!video.rows[0]) return null
    return {
      svg: null,
      alt: typeof visualAsset?.alt === 'string' ? visualAsset.alt : '',
      video: {
        sha256: videoSha,
        mediaType: video.rows[0].media_type,
        byteLength: Number(video.rows[0].byte_length),
      },
    }
  }
  const sha = earlier.provenance?.pictureSha256
  if (typeof sha !== 'string') return null
  const found = await client.query<{ svg: string }>(
    'select svg from app.post_picture where brand_id = $1 and sha256 = $2',
    [brandId, sha],
  )
  if (!found.rows[0]) return null
  const payload = JSON.parse(earlier.payload_canonical) as Record<string, unknown>
  const assets = Array.isArray(payload.assets) ? payload.assets.map(record) : []
  const alt = assets.find((asset) => asset.role === 'visual')?.alt
  return { svg: found.rows[0].svg, alt: typeof alt === 'string' ? alt : '', video: null }
}

// Where each fact came from, in words the owner reads: the page's address, the document's name, or "Your own word".
async function sourcesOfFacts(
  client: PoolClient,
  brandId: string,
  facts: { id: string; source_ids: string[] }[],
): Promise<Map<string, string[]>> {
  const ids = [...new Set(facts.flatMap((fact) => fact.source_ids))]
  const found = await client.query<{
    id: string
    kind: string
    address: string | null
    file_name: string | null
  }>(
    `select s.id, s.kind, s.address, d.file_name
       from app.research_source s left join app.brand_document d on d.brand_id = s.brand_id and d.id = s.document_id
      where s.brand_id = $1 and s.id = any($2::uuid[])`,
    [brandId, ids],
  )
  const named = new Map(
    found.rows.map((row) => [
      row.id,
      row.kind === 'owner_statement'
        ? 'Your own word'
        : (row.file_name ?? row.address ?? 'A source the brand gave'),
    ]),
  )
  return new Map(
    facts.map((fact) => [
      fact.id,
      [...new Set(fact.source_ids.map((id) => named.get(id)).filter((name) => name !== undefined))].map(
        (name) => name.slice(0, SOURCE_MAX),
      ),
    ]),
  )
}

async function writePost(
  deps: ContentDeps,
  client: PoolClient,
  args: Parameters<typeof makePost>[2],
): Promise<Record<string, unknown>> {
  const { ctx, slot, input, result, winnerIndex, checks } = args
  const winner = input.variants[winnerIndex]!
  const winnerReview = result.reviews.find((review) => review.index === winnerIndex)!
  const facts = await client.query<{
    id: string
    statement: string
    fact_hash: string
    source_ids: string[]
  }>(
    `select id, statement, fact_hash, source_ids from app.verified_fact
      where brand_id = $1 and status = 'active' and id = any($2::uuid[])`,
    [ctx.brandId, winner.factIds],
  )
  const sources = await sourcesOfFacts(client, ctx.brandId, facts.rows)
  const colours = await coloursOfBrand(client, ctx.brandId)

  let itemId = slot.content_item_id
  if (itemId === null) {
    const made = await client.query<{ id: string }>(
      `insert into app.content_item (brand_id, kind) values ($1, 'social_post') returning id`,
      [ctx.brandId],
    )
    itemId = made.rows[0]!.id
  }
  // The picture is built by code from the headline, the brand's name and colours and, when the library holds a photo
  // of the product the post is about, that photo: no AI picture, nothing fetched. M15 turns it into a stored PNG;
  // until then the SVG text is kept with the version and the asset id comes from its hash.
  const library = await activePhotos(client, ctx.brandId)
  // The post's last version, when the owner asked for changes to it: its picture choices carry over (a change of
  // words keeps what the comment does not touch), and a finished picture is never dropped (R131).
  const earlier =
    itemId === null
      ? null
      : ((
          await client.query<{ provenance: Record<string, unknown> | null; payload_canonical: string }>(
            `select provenance, payload_canonical from app.content_version
              where brand_id = $1 and content_item_id = $2 order by number desc limit 1`,
            [ctx.brandId, itemId],
          )
        ).rows[0] ?? null)
  const earlierVisual = record(earlier?.provenance?.visual)
  const keptFinished = await finishedOf(client, ctx.brandId, earlier)
  const { asked: _askedBefore, finishedKept: _keptBefore, ...earlierCarried } = earlierVisual
  void [_askedBefore, _keptBefore]
  const factStatements = new Map(input.facts.map((fact) => [fact.id, fact.statement]))
  const pictureOf = async (variant: PostVariant) => {
    const choice = pictureChoice(variant.visualChange, earlierVisual)
    const chosen = choosePhotoFor(library, variant, { factStatements, topic: slot.topic })
    const photo: (PostPhoto & { how: 'model' | 'subject' }) | null = chosen
      ? await photoForPicture(client, ctx.brandId, chosen.id).then((found) =>
          found === null ? null : { ...found, how: chosen.how },
        )
      : null
    return {
      photo,
      choice,
      svg: renderPicture({
        ...choice,
        headline: variant.visual.headline,
        subline: variant.visual.subline,
        brandName: input.brandName,
        colours: colours.colours,
        channel: input.slot.channel,
        photo,
      }),
    }
  }
  const drawn = await pictureOf(winner)
  // The owner's finished picture stays as it is; the comment's picture choices wait for the owner's decision.
  const made = keptFinished === null ? drawn : { ...drawn, photo: null, choice: NO_CHOICE }
  const keptVideo = keptFinished?.video ?? null
  const svg = keptFinished === null ? drawn.svg : (keptFinished.svg ?? drawn.svg)
  // Each other variant is drawn when someone looks at it; only the photo it would use is kept (small).
  const otherPhotos = new Map<number, { id: string; subject: string } | null>()
  for (const [index, variant] of input.variants.entries()) {
    if (index === winnerIndex) continue
    const chosen = choosePhotoFor(library, variant, { factStatements, topic: slot.topic })
    const found = chosen ? await photoForPicture(client, ctx.brandId, chosen.id) : null
    otherPhotos.set(index, found ? { id: found.id, subject: found.subject } : null)
  }
  // A video is not a picture: nothing is drawn or stored for it.
  const pictureSha256 = keptVideo === null ? await storePicture(client, ctx.brandId, svg) : null
  const payload = socialPostPayload(winner, {
    brandId: ctx.brandId,
    contentItemId: itemId,
    channel: input.slot.channel,
    brandName: input.brandName,
    facts: facts.rows.map((row) => ({ id: row.id, statement: row.statement, factHash: row.fact_hash })),
    visualAssetRef:
      keptVideo === null
        ? assetRefOf(svg)
        : {
            assetId: assetIdOf(keptVideo.sha256),
            sha256: keptVideo.sha256,
            byteLength: keptVideo.byteLength,
            mediaType: keptVideo.mediaType,
          },
    visualAlt: keptFinished === null ? (made.photo?.alt ?? null) : keptFinished.alt,
  })
  const actor = { kind: 'agent' as const, runId: ctx.runId }
  const version = await createVersion(client, deps, {
    brandId: ctx.brandId,
    contentItemId: itemId,
    payload,
    createdBy: actor,
    provenance: {
      source: 'copywriter',
      alternatives: input.variants.flatMap((variant, index) => {
        const review = result.reviews.find((r) => r.index === index)!
        return index === winnerIndex
          ? []
          : [
              {
                variant,
                photoId: otherPhotos.get(index)?.id ?? null,
                photoSubject: otherPhotos.get(index)?.subject ?? null,
                scores: review.scores,
                unsupportedWording: review.unsupportedWording,
                unsafe: review.unsafe,
                extraCallToAction: review.extraCallToAction,
                note: review.note,
              },
            ]
      }),
      scores: winnerReview.scores,
      // The statements the post relies on, as they read when it was made (the payload keeps only ids and hashes).
      facts: facts.rows.map((row) => ({
        id: row.id,
        statement: row.statement,
        sources: sources.get(row.id) ?? [],
      })),
      reason: result.reason,
      ...(pictureSha256 === null ? {} : { pictureSha256 }),
      // How the picture was made, for the labels the owner reads: by code, in the brand's colours or the standard ones.
      visual:
        keptFinished === null
          ? {
              headline: winner.visual.headline,
              subline: winner.visual.subline,
              colours: colours.own ? 'brand' : 'default',
              palette: colours.colours,
              photo: made.photo !== null,
              ...(made.photo === null
                ? { photoWarning: NO_PHOTO_WARNING }
                : { photoId: made.photo.id, photoHow: made.photo.how, photoSubject: made.photo.subject }),
              ...(made.photo === null ? {} : { aspect: aspectOf(input.slot.channel) }),
              ...choiceFields(made.choice),
            }
          : {
              // The earlier version's picture facts stay; the words of the new version are the writer's.
              ...earlierCarried,
              headline: winner.visual.headline,
              subline: winner.visual.subline,
              finishedKept: true,
              ...(askedOf(winner.visualChange) === null ? {} : { asked: askedOf(winner.visualChange) }),
            },
    },
  })
  await moveState(client, deps, version.versionId, 'in_checks', actor)
  for (const check of checks)
    await client.query(
      `insert into app.check_result (brand_id, content_version_id, check_name, kind, passed, detail)
       values ($1, $2, $3, 'blocking', $4, $5::jsonb)`,
      [ctx.brandId, version.versionId, check.name, check.passed, JSON.stringify({ reason: check.reason })],
    )
  const definition = await client.query<{ definition_version_id: string }>(
    'select definition_version_id from app.run where id = $1',
    [ctx.runId],
  )
  for (const key of SCORE_KEYS)
    await client.query(
      `insert into app.check_result (brand_id, content_version_id, check_name, kind, score, definition_version_id)
       values ($1, $2, $3, 'score', $4, $5)`,
      [
        ctx.brandId,
        version.versionId,
        SCORE_NAMES[key],
        winnerReview.scores[key],
        definition.rows[0]?.definition_version_id ?? null,
      ],
    )
  // The facts are looked at once more, as an approval does for a brief: one that moved since the checks ran must
  // not reach the inbox.
  if ((await staleCitation(client, ctx.brandId, version.versionId)) !== null)
    throw new Unusable('A fact it cites changed while it was being made.')
  await moveState(client, deps, version.versionId, 'awaiting_approval', actor, 'checks_passed')
  await client.query(
    `update app.content_plan_slot set state = 'awaiting_approval', reason = null, content_item_id = $3
      where brand_id = $1 and id = $2`,
    [ctx.brandId, slot.id, itemId],
  )
  await audit(deps, client, 'content.post_ready', ctx.brandId, slot.id, 'success', {
    contentItemId: itemId,
    versionId: version.versionId,
    variants: input.variants.length,
  })
  return { slotId: slot.id, contentItemId: itemId, versionId: version.versionId, number: version.number }
}
