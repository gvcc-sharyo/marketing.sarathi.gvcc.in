import { postProvenance } from '../api/schemas'
import { PostPreview } from './PostPreview'
import type { Version } from './item-actions'

// The social post branch of the item review: the post as it will look, the other versions the writers made,
// and the facts it relies on. All words are plain; scores are 1 to 5.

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

export function PostBody({ version }: { version: Version }) {
  const { payload } = version
  const origin = provenanceOf(version)
  const alt = payload.assets?.find((a) => a.role === 'visual')?.alt
  return (
    <div className="stack-l">
      <div className="post-pair">
        <PostPreview post={payload} svg={origin?.visual_svg ?? null} alt={alt} badge="Chosen" />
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
      {origin && origin.alternatives.length > 0 ? (
        <section aria-labelledby="h-alternatives">
          <h2 id="h-alternatives" className="subhead">
            Other versions the writers made
          </h2>
          <ul className="alts">
            {origin.alternatives.map((alt, i) => (
              <li key={`${i}-${alt.variant.caption}`} className="panel pad stack">
                <p className="alt-caption">{alt.variant.caption}</p>
                {alt.variant.hashtags && alt.variant.hashtags.length > 0 ? (
                  <p className="muted small">{alt.variant.hashtags.join(' ')}</p>
                ) : null}
                {alt.variant.callToAction ? <p className="small">{alt.variant.callToAction}</p> : null}
                <Scores scores={alt.scores} />
                {alt.note ? <p className="muted small">{alt.note}</p> : null}
                <span className="tag plain">Not chosen</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

export function PostFacts({ version }: { version: Version }) {
  const facts = provenanceOf(version)?.facts ?? []
  return (
    <div className="panel">
      <div className="ph">
        <h3>Facts it relies on</h3>
      </div>
      <div className="pb">
        {facts.length === 0 ? (
          <p className="muted small">This post states no fact from the brand&apos;s list.</p>
        ) : (
          <ul className="stack">
            {facts.map((fact) => (
              <li key={fact.id}>{fact.statement}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
