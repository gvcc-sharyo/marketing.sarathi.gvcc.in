'use client'
import { formatTime, stateLabel } from './format'
import { PostPreview } from './PostPreview'
import { editedByPerson, madeForYou, provenanceOf, versionAddress } from './PostReview'
import { diffWords, type Piece } from './word-diff'
import type { Version } from './item-actions'

function Marked({ pieces }: { pieces: Piece[] }) {
  return (
    <p className="compare-words">
      {pieces.map((piece, i) => (
        <span key={`${i}-${piece.text}`}>{piece.changed ? <mark>{piece.text}</mark> : piece.text} </span>
      ))}
    </p>
  )
}

const who = (v: Version): string => {
  if (v.createdBy.kind === 'agent') return 'the writer'
  return v.createdBy.kind === 'user' && !madeForYou(v) ? 'a person' : 'the platform'
}

const sentence = (v: Version): string => v.payload.caption ?? ''
const hashtags = (v: Version): string => (v.payload.hashtags ?? []).join(' ')

// Two versions of a post side by side (stacked on a phone), with the words that differ marked in the caption, the
// hashtags and the call to action. Reading only: nothing here decides or changes anything.
export function ItemCompare(props: {
  brandId: string
  itemId: string
  left: Version
  right: Version
  onClose: () => void
}) {
  const { left, right } = props
  const caption = diffWords(sentence(left), sentence(right))
  const tags = diffWords(hashtags(left), hashtags(right))
  const action = diffWords(left.payload.call_to_action ?? '', right.payload.call_to_action ?? '')
  const column = (v: Version, side: 'left' | 'right') => {
    const origin = provenanceOf(v)
    const alt = v.payload.assets?.find((a) => a.role === 'visual')?.alt
    const failed = v.checks.some((c) => c.passed === false)
    return (
      <section className="compare-col stack" aria-label={`Version ${v.number}`}>
        <h3 className="subhead">{`Version ${v.number}`}</h3>
        <p className="muted small">{`${stateLabel(v.state)} · made by ${who(v)} · ${formatTime(v.createdAt)}`}</p>
        <PostPreview
          post={v.payload}
          src={origin?.picture ? `${versionAddress(props.brandId, props.itemId, v.id)}/picture` : null}
          alt={alt}
          writtenBy={editedByPerson(v) ? 'Edited by you' : 'Written by an AI writer'}
          colours={origin?.visual?.colours === 'brand' ? 'brand' : 'default'}
          photo={
            origin?.visual?.photo
              ? { subject: origin.visual.photoSubject ?? null, ai: origin.visual.aiPhoto === true }
              : null
          }
          photoWarning={origin?.visual?.photoWarning ?? null}
          finished={origin?.visual?.finished === true}
        />
        <div>
          <h4 className="subhead">Caption, with the words that differ marked</h4>
          <Marked pieces={side === 'left' ? caption.left : caption.right} />
        </div>
        {hashtags(left) !== '' || hashtags(right) !== '' ? (
          <div>
            <h4 className="subhead">Hashtags</h4>
            <Marked pieces={side === 'left' ? tags.left : tags.right} />
          </div>
        ) : null}
        <div>
          <h4 className="subhead">Call to action</h4>
          <Marked pieces={side === 'left' ? action.left : action.right} />
        </div>
        <p className="small">
          {v.checks.length === 0 ? 'No check has run.' : failed ? 'Checks failed.' : 'All checks passed.'}
        </p>
        {v.changeRequest ? (
          <p className="muted small">{`Comment when changes were asked: "${v.changeRequest.comment}"`}</p>
        ) : null}
      </section>
    )
  }
  return (
    <section className="stack" aria-labelledby="h-compare">
      <div className="row">
        <h2 id="h-compare" className="subhead">
          {`Comparing version ${left.number} with version ${right.number}`}
        </h2>
        <button className="btn sm sp" type="button" onClick={props.onClose}>
          Close the comparison
        </button>
      </div>
      <div className="compare-grid">
        {column(left, 'left')}
        {column(right, 'right')}
      </div>
    </section>
  )
}
