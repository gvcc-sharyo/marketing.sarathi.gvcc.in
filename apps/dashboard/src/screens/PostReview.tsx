'use client'
import { useRef, useState } from 'react'
import { postProvenance } from '../api/schemas'
import { PostPreview } from './PostPreview'
import type { Version } from './item-actions'

// The social post branch of the item review: the post in a phone frame, the other versions the writers made as
// tabs to read, and the facts it relies on with where each comes from. All words are plain; scores are 1 to 5.

const SCORE_NAMES: Array<[string, string]> = [
  ['brandVoice', 'Brand voice'],
  ['clarity', 'Clarity'],
  ['originality', 'Originality'],
  ['fitForPlatform', 'Fit for the channel'],
  ['callToAction', 'Call to action'],
  ['visualQuality', 'Picture'],
]

function Scores({ scores }: { scores: Record<string, unknown> }) {
  return (
    <ul className="scores">
      {SCORE_NAMES.map(([key, label]) => {
        const value = scores[key]
        return typeof value === 'number' ? (
          <li key={key}>
            <span className="muted small">{label}</span> <b>{`${value} out of 5`}</b>
          </li>
        ) : null
      })}
    </ul>
  )
}

export function provenanceOf(version: Version) {
  const parsed = postProvenance.safeParse(version.provenance)
  return parsed.success ? parsed.data : null
}

// True for a post the platform made on a person's yes and nobody has changed since: it is saved under that person,
// but its words are the writer's.
export function madeForYou(version: Version): boolean {
  const origin = provenanceOf(version)
  return Boolean(origin?.made) && !origin?.edited
}

// True when a person, not a writer, made these words (an edit): the label then says so.
export function editedByPerson(version: Version): boolean {
  if (madeForYou(version)) return false
  return version.createdBy.kind === 'user' || Boolean(provenanceOf(version)?.edited)
}

const AI_WRITER = 'Written by an AI writer'
const EDITED = 'Edited by you'

interface Tab {
  label: string
  panel: React.ReactNode
}

// Tabs that only change what is shown: the choice is never stored or sent anywhere (R43).
function Tabs({ tabs }: { tabs: Tab[] }) {
  const [active, setActive] = useState(0)
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const go = (index: number) => {
    const next = (index + tabs.length) % tabs.length
    setActive(next)
    buttons.current[next]?.focus()
  }
  return (
    <div className="tabs">
      <div className="tablist" role="tablist" aria-label="Versions the writers made">
        {tabs.map((tab, i) => (
          <button
            key={tab.label}
            ref={(el) => {
              buttons.current[i] = el
            }}
            id={`post-tab-${i}`}
            type="button"
            role="tab"
            className="tab"
            aria-selected={i === active}
            aria-controls={`post-panel-${i}`}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight') go(i + 1)
              else if (event.key === 'ArrowLeft') go(i - 1)
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab, i) => (
        <div
          key={tab.label}
          id={`post-panel-${i}`}
          role="tabpanel"
          aria-labelledby={`post-tab-${i}`}
          hidden={i !== active}
        >
          {tab.panel}
        </div>
      ))}
    </div>
  )
}

// Where the picture of a version, and of each other version the writers made, is served.
export const versionAddress = (brandId: string, itemId: string, versionId: string): string =>
  `/api/v1/brands/${brandId}/content/${itemId}/versions/${versionId}`

export function PostBody({
  version,
  brandId,
  itemId,
}: {
  version: Version
  brandId: string
  itemId: string
}) {
  const { payload } = version
  const origin = provenanceOf(version)
  const alt = payload.assets?.find((a) => a.role === 'visual')?.alt
  const edited = editedByPerson(version)
  const colours = origin?.visual?.colours === 'brand' ? 'brand' : 'default'
  const chosen = (
    <div className="post-pair">
      <PostPreview
        post={payload}
        src={origin?.picture ? `${versionAddress(brandId, itemId, version.id)}/picture` : null}
        alt={alt}
        badge={edited || madeForYou(version) ? undefined : 'Chosen'}
        writtenBy={edited ? EDITED : AI_WRITER}
        colours={colours}
        photo={
          origin?.visual?.photo
            ? { subject: origin.visual.photoSubject ?? null, ai: origin.visual.aiPhoto === true }
            : null
        }
        photoWarning={origin?.visual?.photoWarning ?? null}
        finished={origin?.visual?.finished === true}
        video={
          origin?.visual?.video === true ? `${versionAddress(brandId, itemId, version.id)}/post-video` : null
        }
      />
      <div className="stack">
        {origin?.reason ? (
          <div>
            <h3 className="subhead">Why this one</h3>
            <p>{origin.reason}</p>
          </div>
        ) : null}
        {origin?.scores ? (
          <div>
            <h3 className="subhead">How it scored</h3>
            <Scores scores={origin.scores} />
          </div>
        ) : null}
      </div>
    </div>
  )
  const others = origin?.alternatives ?? []
  if (others.length === 0) return <div className="stack-l">{chosen}</div>
  const tabs: Tab[] = [
    { label: edited ? 'Your version' : 'Chosen', panel: chosen },
    ...others.map((other, i) => ({
      label: `Version ${i + 2}`,
      panel: (
        <div className="post-pair">
          <PostPreview
            post={{
              caption: other.variant.caption,
              hashtags: other.variant.hashtags,
              call_to_action: other.variant.callToAction,
              title: payload.title,
            }}
            src={
              other.picture
                ? `${versionAddress(brandId, itemId, version.id)}/alternatives/${i}/picture`
                : null
            }
            alt={other.variant.visual?.headline ?? alt}
            writtenBy={AI_WRITER}
            colours={colours}
            photo={other.photoId ? { subject: other.photoSubject ?? null } : null}
            photoWarning={other.photoId === null ? 'No photo yet. This version uses a text picture.' : null}
          />
          <div className="stack">
            <div>
              <h3 className="subhead">How it scored</h3>
              <Scores scores={other.scores} />
            </div>
            {other.note ? <p className="muted small">{other.note}</p> : null}
            <span className="tag plain">{edited ? 'Not your version' : 'Not chosen'}</span>
          </div>
        </div>
      ),
    })),
  ]
  return (
    <section className="stack-l" aria-label="The post and the other versions the writers made">
      <Tabs tabs={tabs} />
    </section>
  )
}

export function PostFacts({ version }: { version: Version }) {
  const facts = provenanceOf(version)?.facts ?? []
  return (
    <details className="panel fold">
      <summary className="ph">
        <h3>Facts it relies on</h3>
        <span className="tag plain sp">{facts.length === 1 ? '1 fact' : `${facts.length} facts`}</span>
      </summary>
      <div className="pb">
        {facts.length === 0 ? (
          <p className="muted small">This post states no fact from the brand&apos;s list.</p>
        ) : (
          <ul className="stack">
            {facts.map((fact) => (
              <li key={fact.id}>
                {fact.statement}
                {fact.sources && fact.sources.length > 0 ? (
                  <span className="block muted small">{`Source: ${fact.sources.join(', ')}`}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}
