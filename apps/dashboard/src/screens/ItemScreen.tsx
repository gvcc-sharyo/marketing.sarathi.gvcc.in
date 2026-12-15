'use client'
import { useState } from 'react'
import { ApiError } from '../api/client'
import { roleIn } from '../api/session'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import {
  approveShown,
  askForChanges,
  canDecideOn,
  changesNotice,
  commentOn,
  editPostText,
  loadItem,
  markShownPosted,
  rejectShown,
  reloadAfterWrite,
  RELOAD_HINT,
  postEditNotice,
  OwnMediaFailed,
  postFinishedNotice,
  platformPictureNotice,
  postPhotoNotice,
  reuseNotice,
  reuseVersion,
  usePlatformPostPicture,
  replacePostPhoto,
  saveEdit,
  undoApproval,
  unmarkShownPosted,
  useFinishedPostPicture,
  useOwnPostMedia,
  type ChangesReply,
  type ContentItem,
  type Version,
  type Outcome,
  type PostedValues,
} from './item-actions'
import { ownMediaNotice, POSTED_AS_SENT } from './posting-words'
import { ItemReview } from './ItemReview'

const STALE_EDIT =
  'This post changed while you were editing. The screen now shows the latest version, and your words are still in the form.'

function failure(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return 'The platform could not be reached. Try again.'
  if (error instanceof ApiError && error.code === 'payload_rejected')
    return 'The edit could not be stored: the content is not valid. Check each field and try again.'
  if (error instanceof ApiError && error.code === 'ask_for_changes_instead')
    return 'The strategy brief cannot be edited. Ask for changes instead.'
  if (error instanceof ApiError && error.status === 403) return 'You may not do that for this brand.'
  // The core words these itself: a post that was decided, sent or replaced cannot be edited or taken back, and
  // a post can be marked as posted only as shown.
  if (
    error instanceof ApiError &&
    ['cannot_undo', 'not_editable', ...POSTED_AS_SENT].includes(error.code) &&
    error.message
  )
    return error.message
  return 'That did not work. Reload the item and try again.'
}

export function ItemScreen({ brandId, itemId }: { brandId: string; itemId: string }) {
  const { session, reload: reloadOverdue } = useShell()
  const role = roleIn(session, brandId)
  const loaded = useLoad(() => loadItem(brandId, itemId), `${brandId}:${itemId}`)
  // The item as last reloaded after an action; it replaces the first load until the address changes.
  const [fresh, setFresh] = useState<ContentItem | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [approving, setApproving] = useState(false)
  // Why marking a post as posted (or taking that back) was refused; shown in the hand-off panel.
  const [postedProblem, setPostedProblem] = useState<string | null>(null)
  // Each finished action closes the open forms of the review (it is told by this count), but the review itself and
  // its pictures stay mounted: nothing is drawn or decoded again, and the page keeps its place.
  const [round, setRound] = useState(0)

  // True once the core holds something newer than the screen and it could not be read: no decision may be
  // taken on what is shown until the page is reloaded.
  const [outdated, setOutdated] = useState(false)

  // After a write: the fresh item, or, when it could not be read, the answer plus a request to reload. The
  // write's own success is never reported as a failure.
  const show = (next: ContentItem | null, said: string) => {
    if (next) setFresh(next)
    setOutdated(next === null)
    setNotice(next ? said : `${said} ${RELOAD_HINT}`)
    setRound((n) => n + 1)
  }

  const finish = async (
    work: () => Promise<
      | Outcome<'approved'>
      | Outcome<'rejected'>
      | Outcome<'commented'>
      | Awaited<ReturnType<typeof askForChanges>>
    >,
    done: string | ((reply: ChangesReply) => string),
  ) => {
    setBusy(true)
    setError(null)
    try {
      const outcome = await work()
      if (outcome.kind === 'invalid') {
        setError(outcome.message)
      } else {
        // A decision closes the item's approval request (and a refused one means somebody else did), so the
        // overdue banner and pop-up are read again now, not at the next minute's poll.
        if (outcome.kind !== 'commented') void reloadOverdue()
        if (outcome.kind === 'reloaded') show(outcome.item, outcome.notice)
        else {
          const said =
            typeof done === 'function'
              ? done('runId' in outcome ? outcome : { runId: null, notStarted: null })
              : done
          show(await reloadAfterWrite(brandId, itemId), said)
        }
      }
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }

  // "I posted it" and "Not posted after all": the post's state changes and the item is read again. A post that
  // changed since it was shown (stale_hash) is reloaded and nothing is recorded.
  const markPosted = async (shown: Version, values: PostedValues) => {
    setBusy(true)
    setError(null)
    setPostedProblem(null)
    try {
      await markShownPosted(brandId, itemId, shown, values)
      void reloadOverdue()
      show(await reloadAfterWrite(brandId, itemId), 'Marked as posted. Well done.')
    } catch (e) {
      const moved = e instanceof ApiError && e.status === 409 && e.code === 'stale_hash'
      const latest = await reloadAfterWrite(brandId, itemId)
      if (latest) setFresh(latest)
      setPostedProblem(
        moved
          ? 'This post changed while you were looking. The screen now shows the latest version; nothing was recorded.'
          : failure(e),
      )
    } finally {
      setBusy(false)
    }
  }
  const unmarkPosted = async (shown: Version) => {
    setBusy(true)
    setError(null)
    setPostedProblem(null)
    try {
      await unmarkShownPosted(brandId, itemId, shown)
      void reloadOverdue()
      show(await reloadAfterWrite(brandId, itemId), 'Not posted after all. The post is ready to post again.')
    } catch (e) {
      const latest = await reloadAfterWrite(brandId, itemId)
      if (latest) setFresh(latest)
      setPostedProblem(failure(e))
    } finally {
      setBusy(false)
    }
  }

  const item = fresh?.id === itemId ? fresh : loaded.data
  const canDecide = canDecideOn(item?.kind ?? '', role)
  return (
    <main id="content" className="page">
      {loaded.state === 'loading' && !item ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="this item" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {item ? (
        <ItemReview
          round={round}
          brandId={brandId}
          item={item}
          canDecide={canDecide}
          busy={busy || outdated}
          approving={approving}
          notice={notice}
          error={error}
          onApprove={(shown) => {
            setApproving(true)
            void finish(
              () => approveShown(brandId, itemId, shown),
              item?.kind === 'social_post'
                ? 'Approved. It is ready to post: download the picture and copy the caption below.'
                : 'Approved. Nothing is published in this phase.',
            ).finally(() => setApproving(false))
          }}
          onMarkPosted={(shown, values) => void markPosted(shown, values)}
          onUnmarkPosted={(shown) => void unmarkPosted(shown)}
          postedProblem={postedProblem}
          onReject={(shown, reason) =>
            void finish(
              () => rejectShown(brandId, itemId, shown, reason),
              'Rejected. The reason is kept with the decision.',
            )
          }
          onComment={(shown, text) =>
            void finish(() => commentOn(brandId, itemId, shown, text), 'Comment saved.')
          }
          onAskChanges={(shown, text) =>
            void finish(
              () => askForChanges(brandId, itemId, shown, text),
              (reply) => changesNotice(item.kind, reply),
            )
          }
          onEditPost={(shown, values) => {
            setBusy(true)
            setError(null)
            editPostText(brandId, itemId, shown, values).then(
              ({ revision, item: next }) => {
                void reloadOverdue()
                show(next, postEditNotice(revision))
                setBusy(false)
              },
              async (e: unknown) => {
                // The post is not what the form was made on (someone edited it, decided it or it was written again): show
                // what the core holds. The form is not closed, so the person's words are still there to keep or drop.
                const moved =
                  e instanceof ApiError && e.status === 409 && ['stale_hash', 'not_editable'].includes(e.code)
                const latest = moved ? await reloadAfterWrite(brandId, itemId) : null
                if (latest) setFresh(latest)
                const said = e instanceof ApiError && e.code === 'stale_hash' ? STALE_EDIT : failure(e)
                setError(moved && !latest ? `${said} ${RELOAD_HINT}` : said)
                setBusy(false)
              },
            )
          }}
          onReplacePhoto={(shown, photoId) => {
            setBusy(true)
            setError(null)
            replacePostPhoto(brandId, itemId, shown, photoId).then(
              ({ revision, item: next }) => {
                void reloadOverdue()
                show(next, postPhotoNotice(revision))
                setBusy(false)
              },
              async (e: unknown) => {
                const moved =
                  e instanceof ApiError && e.status === 409 && ['stale_hash', 'not_editable'].includes(e.code)
                const latest = moved ? await reloadAfterWrite(brandId, itemId) : null
                if (latest) setFresh(latest)
                setError(
                  e instanceof ApiError &&
                    ['photo_not_available', 'not_editable'].includes(e.code) &&
                    e.message
                    ? e.message
                    : e instanceof ApiError && e.code === 'stale_hash'
                      ? 'This post changed while you were looking. The screen now shows the latest version.'
                      : failure(e),
                )
                setBusy(false)
              },
            )
          }}
          onUseFinished={(shown, photoId) => {
            setBusy(true)
            setError(null)
            useFinishedPostPicture(brandId, itemId, shown, photoId).then(
              ({ revision, item: next }) => {
                void reloadOverdue()
                show(next, postFinishedNotice(revision))
                setBusy(false)
              },
              async (e: unknown) => {
                const moved =
                  e instanceof ApiError && e.status === 409 && ['stale_hash', 'not_editable'].includes(e.code)
                const latest = moved ? await reloadAfterWrite(brandId, itemId) : null
                if (latest) setFresh(latest)
                setError(
                  e instanceof ApiError &&
                    ['photo_not_available', 'not_editable'].includes(e.code) &&
                    e.message
                    ? e.message
                    : e instanceof ApiError && e.code === 'stale_hash'
                      ? 'This post changed while you were looking. The screen now shows the latest version.'
                      : failure(e),
                )
                setBusy(false)
              },
            )
          }}
          onUseOwnMedia={(shown, file, alt) => {
            setBusy(true)
            setError(null)
            useOwnPostMedia(brandId, itemId, shown, file, alt).then(
              ({ revision, kind, item: next, tookBack }) => {
                void reloadOverdue()
                show(next, ownMediaNotice(revision, kind, tookBack))
                setBusy(false)
              },
              async (e: unknown) => {
                const reason = e instanceof OwnMediaFailed ? e.reason : e
                const tookBack = e instanceof OwnMediaFailed && e.tookBack
                const moved =
                  tookBack ||
                  (reason instanceof ApiError &&
                    reason.status === 409 &&
                    ['stale_hash', 'not_editable'].includes(reason.code))
                const latest = moved ? await reloadAfterWrite(brandId, itemId) : null
                if (latest) setFresh(latest)
                const said =
                  reason instanceof ApiError && reason.code === 'stale_hash'
                    ? 'This post changed while you were looking. The screen now shows the latest version.'
                    : reason instanceof ApiError &&
                        [
                          'not_editable',
                          'unsupported_type',
                          'too_large',
                          'wrong_shape',
                          'photo_words',
                          'library_full',
                          'duplicate_photo',
                        ].includes(reason.code) &&
                        reason.message
                      ? reason.message
                      : failure(reason)
                setError(
                  tookBack
                    ? `The approval was taken back, but your file could not be used. ${said} The post is waiting for you again.`
                    : said,
                )
                setBusy(false)
              },
            )
          }}
          onUsePlatformPicture={(shown) => {
            setBusy(true)
            setError(null)
            usePlatformPostPicture(brandId, itemId, shown).then(
              ({ revision, item: next }) => {
                void reloadOverdue()
                show(next, platformPictureNotice(revision))
                setBusy(false)
              },
              async (e: unknown) => {
                const moved =
                  e instanceof ApiError && e.status === 409 && ['stale_hash', 'not_editable'].includes(e.code)
                const latest = moved ? await reloadAfterWrite(brandId, itemId) : null
                if (latest) setFresh(latest)
                setError(
                  e instanceof ApiError && e.code === 'stale_hash'
                    ? 'This post changed while you were looking. The screen now shows the latest version.'
                    : e instanceof ApiError && ['not_editable', 'not_finished'].includes(e.code) && e.message
                      ? e.message
                      : failure(e),
                )
                setBusy(false)
              },
            )
          }}
          onReuse={(newest, from) => {
            setBusy(true)
            setError(null)
            reuseVersion(brandId, itemId, newest, from).then(
              ({ revision, item: next }) => {
                void reloadOverdue()
                show(next, reuseNotice(revision, from.number))
                setBusy(false)
              },
              async (e: unknown) => {
                const moved =
                  e instanceof ApiError && e.status === 409 && ['stale_hash', 'not_editable'].includes(e.code)
                const latest = moved ? await reloadAfterWrite(brandId, itemId) : null
                if (latest) setFresh(latest)
                setError(
                  e instanceof ApiError && e.code === 'stale_hash'
                    ? 'This post changed while you were looking. The screen now shows the latest version.'
                    : e instanceof ApiError &&
                        ['not_editable', 'already_newest'].includes(e.code) &&
                        e.message
                      ? e.message
                      : failure(e),
                )
                setBusy(false)
              },
            )
          }}
          onUndo={(shown) => {
            setBusy(true)
            setError(null)
            undoApproval(brandId, itemId, shown).then(
              async (revision) => {
                void reloadOverdue()
                show(
                  await reloadAfterWrite(brandId, itemId),
                  revision.state === 'awaiting_approval'
                    ? `Approval taken back. The post is waiting for you again as version ${revision.number}.`
                    : `Approval taken back. Version ${revision.number} needs your decision: ${revision.failed.join(' ')}`,
                )
                setBusy(false)
              },
              async (e: unknown) => {
                setError(failure(e))
                // The post may have moved on (sent, or decided by someone else): show what the core holds.
                const latest = await reloadAfterWrite(brandId, itemId)
                if (latest) setFresh(latest)
                setBusy(false)
              },
            )
          }}
          onEdit={(shown, values) => {
            setBusy(true)
            setError(null)
            saveEdit(brandId, itemId, shown.payload, values).then(
              ({ number, item: next }) => {
                // The old version's request is closed by the new one.
                void reloadOverdue()
                show(
                  next,
                  `Saved as version ${number}. It goes through the checks before it can be approved.`,
                )
                setBusy(false)
              },
              (e: unknown) => {
                setError(failure(e))
                setBusy(false)
              },
            )
          }}
        />
      ) : null}
    </main>
  )
}
