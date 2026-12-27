import type { z } from 'zod'
import { ApiError, api, apiBytes } from '../api/client'
import {
  bulkApproveReply,
  changesRequestedReply,
  commentReply,
  contentItemReply,
  decisionReply,
  ownMediaReply,
  postedReply,
  postRevisionReply,
  versionCreatedReply,
  type contentPayload,
} from '../api/schemas'

export type ContentItem = z.infer<typeof contentItemReply>
export type Version = ContentItem['versions'][number]
export type Payload = z.infer<typeof contentPayload>

export const STALE_MESSAGE = 'This item changed. Review the new version.'
// The longest reason or comment the core takes.
export const TEXT_MAX = 2000

// What a refused decision means to the person, by the core's code. Each is answered by reloading the item.
const CONFLICTS: Record<string, string> = {
  stale_hash: STALE_MESSAGE,
  already_decided: 'This version has already been decided. The item has been reloaded.',
  not_awaiting_approval: 'This version is no longer waiting for approval. The item has been reloaded.',
  fact_changed: 'A fact this brief cites changed. Write the brief again from onboarding.',
}

export const BRIEF_KIND = 'strategy_brief'
export const POST_KIND = 'social_post'
// An answer written for AI search: read and decided like any content, posted by the customer by hand.
export const ANSWER_KIND = 'answer_page'
export const BRIEF_OWNER_ONLY = 'Only the platform owner decides on the strategy brief.'

// Why a brief's next version did not start: the revision limit, or the core's refusal code in plain words.
export const REVISION_LIMIT = 'revision_limit'
const NOT_STARTED: Record<string, string> = {
  queue_busy: 'too much work is waiting',
  agent_unavailable: 'the strategist has no live release',
  brief_running: 'a brief is already being written',
  choices_open: 'a brief choice is still open',
  choices_needed: 'no brief choice is settled',
  brief_choices_needed: 'the brief choices are not settled',
  facts_needed: 'no fact is confirmed',
}

export interface ChangesReply {
  runId: string | null
  // Set when a brief's next version did not start: 'revision_limit', or the code of the refusal.
  notStarted: string | null
}

// What the screen says after an ask for changes succeeded. The version is closed either way; for a brief, a new
// version comes only from a rewrite that started.
export function changesNotice(kind: string, reply: ChangesReply): string {
  if (kind === POST_KIND) return postChangesNotice(reply)
  if (kind === ANSWER_KIND) return 'Noted. This answer is closed and will not be used.'
  if (kind !== BRIEF_KIND) return 'Comment saved.'
  if (reply.runId) return 'Your comment was sent. A new version will come back to your inbox.'
  if (reply.notStarted === REVISION_LIMIT)
    return 'Comment saved. The brief was revised three times. Write it again from onboarding.'
  const why = reply.notStarted ? NOT_STARTED[reply.notStarted] : undefined
  return `Comment saved. The next version could not be started${why ? ` (${why})` : ''}. Write it again from onboarding.`
}

// Said after an ask for changes on a post, and for as long as the post waits for the writer (the screen shows it
// from the data too, so a reload still says it).
export const POST_WRITER_WORKING =
  'The writer is working on your comment. A new version will appear here and in the inbox.'

// A post written again from the comment, or why it was not: the owner then plans the week again or writes it.
function postChangesNotice(reply: ChangesReply): string {
  if (reply.runId) return POST_WRITER_WORKING
  if (reply.notStarted === REVISION_LIMIT)
    return 'Comment saved. You have asked for changes three times. Write this one yourself or plan the week again.'
  const why = reply.notStarted ? POST_NOT_STARTED[reply.notStarted] : undefined
  return `Comment saved. The post could not be written again${why ? ` (${why})` : ''}. Plan the week again to try again.`
}
const POST_NOT_STARTED: Record<string, string> = {
  queue_busy: 'too much work is waiting',
  agent_unavailable: 'the writers are not released',
  facts_needed: 'no fact is confirmed',
}

// Who may decide on an item: the owner, brand admins and approvers; on the strategy brief, the platform owner alone.
export function canDecideOn(kind: string, role: string | null | undefined): boolean {
  if (kind === BRIEF_KIND) return role === 'owner'
  return role === 'owner' || role === 'brand_admin' || role === 'approver'
}

// `reloaded` carries the fresh item, or null when the reload itself failed: the decision's answer still stands.
export type Outcome<K extends string> =
  | { kind: K }
  | { kind: 'reloaded'; item: ContentItem | null; notice: string }
  | { kind: 'invalid'; message: string }

// Said after a write that succeeded when the item could not be read again afterwards.
export const RELOAD_HINT = 'The screen could not load the latest state; reload the page to see it.'

const itemPath = (brandId: string, itemId: string) => `/brands/${brandId}/content/${itemId}`
const versionPath = (brandId: string, itemId: string, versionId: string) =>
  `${itemPath(brandId, itemId)}/versions/${versionId}`

export function loadItem(brandId: string, itemId: string): Promise<ContentItem> {
  return api(contentItemReply, 'GET', itemPath(brandId, itemId))
}

// The read after a write. Its failure must not turn the write into a failure (the person would repeat it), so
// it answers null and the screen says to reload.
export async function reloadAfterWrite(brandId: string, itemId: string): Promise<ContentItem | null> {
  try {
    return await loadItem(brandId, itemId)
  } catch {
    return null
  }
}

// A 409 from a decision: the screen no longer shows what the core holds, so it reloads and says why. Nothing
// is retried: a decision applies only to the version the person saw.
async function onConflict(error: unknown, brandId: string, itemId: string) {
  if (error instanceof ApiError && error.status === 409 && CONFLICTS[error.code]) {
    const item = await reloadAfterWrite(brandId, itemId)
    return { kind: 'reloaded' as const, item, notice: CONFLICTS[error.code] as string }
  }
  throw error
}

function textProblem(text: string, missing: string): string | null {
  if (text.trim().length === 0) return missing
  if (text.trim().length > TEXT_MAX) return `Keep it under ${TEXT_MAX} characters.`
  return null
}

// Approves exactly the version on screen: its id and the hash the screen shows. If the core holds a newer
// version (409 stale_hash) the item is reloaded and nothing is approved (app-flow 5.6 step 4).
export async function approveShown(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id' | 'hash' | 'hashScheme'>,
): Promise<Outcome<'approved'>> {
  try {
    await api(decisionReply, 'POST', `${versionPath(brandId, itemId, shown.id)}/approve`, {
      hash: shown.hash,
      hash_scheme: shown.hashScheme,
    })
    return { kind: 'approved' }
  } catch (error) {
    return onConflict(error, brandId, itemId)
  }
}

// "I posted it": the owner posted an approved post by hand. The hash that was shown goes with it, so what was posted
// is the version on screen; the core refuses (409 stale_hash) when the post changed since.
export interface PostedValues {
  // An instant (ISO, with its offset), or null for "now".
  postedAt: string | null
  // The address of the live post, or empty.
  link: string
}

export function markShownPosted(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id' | 'hash' | 'hashScheme'>,
  values: PostedValues,
) {
  const link = values.link.trim()
  return api(postedReply, 'POST', `${versionPath(brandId, itemId, shown.id)}/mark-posted`, {
    hash: shown.hash,
    hash_scheme: shown.hashScheme,
    ...(values.postedAt === null ? {} : { postedAt: values.postedAt }),
    ...(link === '' ? {} : { link }),
  })
}

// "Not posted after all": the post is approved again, exactly as it was.
export function unmarkShownPosted(brandId: string, itemId: string, shown: Pick<Version, 'id'>) {
  return api(postedReply, 'POST', `${versionPath(brandId, itemId, shown.id)}/unmark-posted`, {})
}

export async function rejectShown(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id'>,
  reason: string,
): Promise<Outcome<'rejected'>> {
  const problem = textProblem(reason, 'Give a reason for rejecting.')
  if (problem) return { kind: 'invalid', message: problem }
  try {
    await api(decisionReply, 'POST', `${versionPath(brandId, itemId, shown.id)}/reject`, {
      reason: reason.trim(),
    })
    return { kind: 'rejected' }
  } catch (error) {
    return onConflict(error, brandId, itemId)
  }
}

export async function commentOn(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id'>,
  text: string,
): Promise<Outcome<'commented'>> {
  const problem = textProblem(text, 'Write the comment first.')
  if (problem) return { kind: 'invalid', message: problem }
  await api(commentReply, 'POST', `${versionPath(brandId, itemId, shown.id)}/comments`, { text: text.trim() })
  return { kind: 'commented' }
}

// Ask for changes: the version is closed with the comment. For a strategy brief the core starts a rewrite
// (`runId`), or none (`runId` null), saying why in `notStarted`: the revision limit, or the refusal's code.
export async function askForChanges(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id'>,
  comment: string,
): Promise<Outcome<never> | ({ kind: 'changes_requested' } & ChangesReply)> {
  const problem = textProblem(comment, 'Write what should change first.')
  if (problem) return { kind: 'invalid', message: problem }
  try {
    const reply = await api(
      changesRequestedReply,
      'POST',
      `${versionPath(brandId, itemId, shown.id)}/changes`,
      {
        comment: comment.trim(),
      },
    )
    return { kind: 'changes_requested', runId: reply.runId, notStarted: reply.notStarted ?? null }
  } catch (error) {
    return onConflict(error, brandId, itemId)
  }
}

export interface EditValues {
  title: string
  summary: string
  // One keyword per line.
  keywords: string
}

// The fields the server sets itself; the edit route refuses a payload that carries them.
const SERVER_FIELDS = new Set(['schema', 'brand_id', 'content_item_id'])

// Where an item keeps its keywords: the body's first list (the summary agent's shape), else its hashtags.
function keywordSource(payload: Payload): 'list' | 'hashtags' {
  if (payload.body?.some((block) => block.type === 'list')) return 'list'
  return payload.hashtags ? 'hashtags' : 'list'
}

export function keywordsOf(payload: Payload): string[] {
  if (keywordSource(payload) === 'hashtags') return payload.hashtags ?? []
  const items = payload.body?.find((block) => block.type === 'list')?.['items']
  return Array.isArray(items) ? items.filter((k): k is string => typeof k === 'string') : []
}

export function editValues(payload: Payload): EditValues {
  return {
    title: payload.title ?? '',
    summary: payload.summary ?? '',
    keywords: keywordsOf(payload).join('\n'),
  }
}

// The next version: the current payload with the edited title, summary and keywords, and everything the form
// does not cover kept as it was. The summary is also the body's first paragraph. The keywords go back where
// they came from: the body's first list (as the summary agent writes them), or the hashtags.
export function editedPayload(current: Payload, values: EditValues): Record<string, unknown> {
  const kept = Object.fromEntries(Object.entries(current).filter(([key]) => !SERVER_FIELDS.has(key)))
  const title = values.title.trim()
  const summary = values.summary.trim()
  const keywords = values.keywords
    .split('\n')
    .map((k) => k.trim())
    .filter((k) => k.length > 0)
  const body: Array<Record<string, unknown>> = [...(current.body ?? [])]
  const paragraph = body.findIndex((block) => block.type === 'paragraph')
  if (paragraph >= 0) body[paragraph] = { type: 'paragraph', text: summary }
  else body.unshift({ type: 'paragraph', text: summary })
  const next: Record<string, unknown> = { ...kept, summary, body }
  if (keywordSource(current) === 'hashtags') {
    next['hashtags'] = keywords
  } else {
    const list = body.findIndex((block) => block.type === 'list')
    const listBlock = { type: 'list', ordered: false, items: keywords }
    if (list >= 0) body[list] = listBlock
    else body.push(listBlock)
  }
  if (title) next['title'] = title
  else delete next['title']
  return next
}

export async function saveEdit(
  brandId: string,
  itemId: string,
  current: Payload,
  values: EditValues,
): Promise<{ number: number; item: ContentItem | null }> {
  const created = await api(
    versionCreatedReply,
    'POST',
    `${itemPath(brandId, itemId)}/versions`,
    editedPayload(current, values),
  )
  return { number: created.number, item: await reloadAfterWrite(brandId, itemId) }
}

export type PostRevision = z.infer<typeof postRevisionReply>
export type BulkResult = z.infer<typeof bulkApproveReply>

// Takes an approval back while nothing has been sent: the same text waits again as a new version. The core
// refuses it, in plain words, once the post is scheduled or sent.
export function undoApproval(
  brandId: string,
  itemId: string,
  approved: Pick<Version, 'id'>,
): Promise<PostRevision> {
  return api(postRevisionReply, 'POST', `${versionPath(brandId, itemId, approved.id)}/undo`, {})
}

export interface PostEditValues {
  caption: string
  // One hashtag per line.
  hashtags: string
  callToAction: string
}

export function postEditValues(payload: Payload): PostEditValues {
  return {
    caption: payload.caption ?? '',
    hashtags: (payload.hashtags ?? []).join('\n'),
    callToAction: payload.call_to_action ?? '',
  }
}

// The three fields a post edit sends, and the version and hash it was made on: the picture, the headline and the
// facts cannot be changed here, and an edit of a version that is no longer the current one is refused (R84).
export function postEditBody(shown: Pick<Version, 'id' | 'hash'>, values: PostEditValues) {
  return {
    versionId: shown.id,
    hash: shown.hash,
    caption: values.caption.trim(),
    hashtags: values.hashtags
      .split('\n')
      .map((h) => h.trim())
      .filter((h) => h.length > 0),
    callToAction: values.callToAction.trim(),
  }
}

// Saves an edited post as a new version and checks it again in the same request.
export async function editPostText(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id' | 'hash'>,
  values: PostEditValues,
): Promise<{ revision: PostRevision; item: ContentItem | null }> {
  const revision = await api(
    postRevisionReply,
    'POST',
    `${itemPath(brandId, itemId)}/post-edit`,
    postEditBody(shown, values),
  )
  return { revision, item: await reloadAfterWrite(brandId, itemId) }
}

// Replaces the photo of a post with another of the library: a new version, checked again, with the same words.
export async function replacePostPhoto(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id' | 'hash'>,
  photoId: string,
): Promise<{ revision: PostRevision; item: ContentItem | null }> {
  const revision = await api(postRevisionReply, 'POST', `${itemPath(brandId, itemId)}/post-photo`, {
    versionId: shown.id,
    hash: shown.hash,
    photoId,
  })
  return { revision, item: await reloadAfterWrite(brandId, itemId) }
}

// Uses a finished picture of the library exactly as it is: a new version, checked again, with the same words.
export async function useFinishedPostPicture(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id' | 'hash'>,
  photoId: string,
): Promise<{ revision: PostRevision; item: ContentItem | null }> {
  const revision = await api(
    postRevisionReply,
    'POST',
    `${itemPath(brandId, itemId)}/post-finished-picture`,
    {
      versionId: shown.id,
      hash: shown.hash,
      photoId,
    },
  )
  return { revision, item: await reloadAfterWrite(brandId, itemId) }
}

// Makes a post on a finished picture with the platform's own picture, with the choices from the fixed lists (or the
// ones the comment asked, when none are given): a new version, checked again.
export async function usePlatformPostPicture(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id' | 'hash'>,
  choice: { background?: string | null; layout?: string | null } = {},
): Promise<{ revision: PostRevision; item: ContentItem | null }> {
  const revision = await api(
    postRevisionReply,
    'POST',
    `${itemPath(brandId, itemId)}/post-platform-picture`,
    {
      versionId: shown.id,
      hash: shown.hash,
      ...choice,
    },
  )
  return { revision, item: await reloadAfterWrite(brandId, itemId) }
}

// Makes an older version the next one: through the same checks, nothing approved. `newest` is the version the person
// saw as waiting; `from` the older one.
export async function reuseVersion(
  brandId: string,
  itemId: string,
  newest: Pick<Version, 'id' | 'hash'>,
  from: Pick<Version, 'id'>,
): Promise<{ revision: PostRevision; item: ContentItem | null }> {
  const revision = await api(postRevisionReply, 'POST', `${itemPath(brandId, itemId)}/post-reuse`, {
    versionId: newest.id,
    hash: newest.hash,
    fromVersionId: from.id,
  })
  return { revision, item: await reloadAfterWrite(brandId, itemId) }
}

export function platformPictureNotice(revision: PostRevision): string {
  if (revision.state === 'awaiting_approval')
    return `The post now has the platform's own picture. Saved as version ${revision.number}. All checks passed.`
  const why = revision.failed.length > 0 ? `: ${revision.failed.join(' ')}` : ''
  return `The post now has the platform's own picture. Saved as version ${revision.number}, but it needs your decision${why}`
}

export function reuseNotice(revision: PostRevision, from: number): string {
  if (revision.state === 'awaiting_approval')
    return `Version ${from} is used again. Saved as version ${revision.number}. The checks ran again and all passed. Nothing is approved yet.`
  const why = revision.failed.length > 0 ? `: ${revision.failed.join(' ')}` : ''
  return `Version ${from} is used again. Saved as version ${revision.number}, but it needs your decision${why}`
}

export function postFinishedNotice(revision: PostRevision): string {
  if (revision.state === 'awaiting_approval')
    return `The finished picture is in place. Saved as version ${revision.number}. All checks passed. Check the words in the picture yourself.`
  const why = revision.failed.length > 0 ? `: ${revision.failed.join(' ')}` : ''
  return `The finished picture is in place. Saved as version ${revision.number}, but it needs your decision${why}`
}

export function postPhotoNotice(revision: PostRevision): string {
  if (revision.state === 'awaiting_approval')
    return `The photo is replaced. Saved as version ${revision.number}. All checks passed.`
  const why = revision.failed.length > 0 ? `: ${revision.failed.join(' ')}` : ''
  return `The photo is replaced. Saved as version ${revision.number}, but it needs your decision${why}`
}

// What the screen says after an edit: the new version's number and whether it can be approved.
export function postEditNotice(revision: PostRevision): string {
  if (revision.state === 'awaiting_approval') return `Saved as version ${revision.number}. All checks passed.`
  const why = revision.failed.length > 0 ? `: ${revision.failed.join(' ')}` : ''
  return `Saved as version ${revision.number}, but it needs your decision${why}`
}

export interface BulkCard {
  itemId: string
  versionId: string
  hash: string
  hashScheme: string
}

// Approves several posts, each against the hash its card showed. The core says which it skipped and why.
export function approveBulk(brandId: string, cards: BulkCard[]): Promise<BulkResult> {
  return api(bulkApproveReply, 'POST', `/brands/${brandId}/content/approve-bulk`, {
    items: cards.map((c) => ({
      itemId: c.itemId,
      versionId: c.versionId,
      hash: c.hash,
      hash_scheme: c.hashScheme,
    })),
  })
}

export const OWN_MEDIA_MAX_BYTES = 104_857_600

// The attempt failed after an approval had already been taken back: the post waits again and the screen must say so.
export class OwnMediaFailed extends Error {
  readonly tookBack: boolean
  readonly reason: unknown
  constructor(reason: unknown, tookBack: boolean) {
    super('own media failed')
    this.reason = reason
    this.tookBack = tookBack
  }
}

// Uses the owner's own picture or video for a post: one upload, a new version with the same words, checked again.
// An approved post first has its approval taken back (the new version is approved again by the owner).
export async function useOwnPostMedia(
  brandId: string,
  itemId: string,
  shown: Pick<Version, 'id' | 'hash' | 'state'>,
  file: File,
  alt: string,
): Promise<{
  revision: PostRevision
  kind: 'picture' | 'video'
  item: ContentItem | null
  tookBack: boolean
}> {
  let target: { id: string; hash: string } = { id: shown.id, hash: shown.hash }
  let tookBack = false
  try {
    if (shown.state === 'approved') {
      const undone = await undoApproval(brandId, itemId, shown)
      tookBack = true
      const latest = (await loadItem(brandId, itemId)).versions.find((v) => v.id === undone.versionId)
      if (!latest) throw new Error('The version made by taking the approval back was not found.')
      target = { id: latest.id, hash: latest.hash }
    }
    const made = await apiBytes(ownMediaReply, `${itemPath(brandId, itemId)}/own-media`, file, {
      'x-file-name': encodeURIComponent(Array.from(file.name).slice(0, 80).join('')),
      'x-photo-alt': encodeURIComponent(alt.trim()),
      'x-version-id': target.id,
      'x-version-hash': target.hash,
    })
    const { kind, ...revision } = made
    return { revision, kind, item: await reloadAfterWrite(brandId, itemId), tookBack }
  } catch (error) {
    throw new OwnMediaFailed(error, tookBack)
  }
}
