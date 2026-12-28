'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Crumbs, OrderSteps } from './OrderParts'
import { CONTENT_SOURCES, TOOLS } from './order-words'
import type { ContentSource as Source, ToolKey } from './order-draft'
import { useDraft } from './use-draft'

const num = (text: string): number => {
  const n = Number(text.replace(/[^\d]/g, ''))
  return Number.isFinite(n) ? n : 0
}

// How content is made (docs/mockups/content-source.html): own pictures and videos, AI tools, or both, which tools,
// and the limits the customer sets on what AI content may cost.
export function ContentSource({ brandId }: { brandId: string }) {
  const router = useRouter()
  const { draft, ready, change } = useDraft(brandId)
  if (!ready) return <p className="page muted">Loading…</p>
  const ai = draft.content !== 'own'
  const toggleTool = (key: ToolKey, on: boolean) =>
    change({ aiTools: on ? [...draft.aiTools, key] : draft.aiTools.filter((k) => k !== key) })

  return (
    <main id="content" className="page">
      <Crumbs brandId={brandId} here="Content" />
      <div className="page-head">
        <div>
          <h1>How should your content be made?</h1>
          <p>
            Use what you already have, let AI make it, or mix both. You can change this at any time and every
            piece waits for your approval.
          </p>
        </div>
        <div className="actions">
          <span className="phase">Self-serve</span>
        </div>
      </div>
      <OrderSteps current={1} />
      <div className="stack-l top-gap-l">
        <section className="grid3 radios" role="radiogroup" aria-label="Content source">
          {CONTENT_SOURCES.map((s) => (
            <label key={s.key} className="opt">
              <span className="opt-title">
                <input
                  type="radio"
                  name="src"
                  checked={draft.content === s.key}
                  onChange={() => change({ content: s.key as Source })}
                />{' '}
                {s.name}
              </span>
              <span className="small sub">{s.text}</span>
            </label>
          ))}
        </section>

        {draft.content !== 'ai' ? (
          <section className="panel pad stack-l" aria-labelledby="h-up">
            <div className="sec-head flush">
              <h2 id="h-up">Upload your own</h2>
              <p>Pictures (JPEG, PNG, WebP) and videos (MP4, MOV, WebM, up to 100 MB each)</p>
            </div>
            <div className="drop">
              <b>Add your pictures once you have paid</b>
              <p className="small sub top-gap">
                You add them on Photos, one by one. By adding a file you confirm it is yours, or you have the
                right to use it. Each file is stored as you give it, and we never change it without showing
                you.
              </p>
              <Link className="btn sm top-gap-l" href={`/b/${brandId}/photos`}>
                Open Photos
              </Link>
            </div>
          </section>
        ) : null}

        {ai ? (
          <section className="panel pad stack-l" aria-labelledby="h-ai">
            <div className="sec-head flush">
              <h2 id="h-ai">Make it with AI tools</h2>
              <p>
                Video making is not open yet. Choose the tools you are happy with for later; prices are
                estimates.
              </p>
            </div>
            <div className="scroll-x">
              <table className="t">
                <thead>
                  <tr>
                    <th>Use</th>
                    <th>Tool</th>
                    <th>Good for</th>
                    <th className="num">Estimate</th>
                  </tr>
                </thead>
                <tbody>
                  {TOOLS.map((t) => (
                    <tr key={t.key}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Use ${t.name}`}
                          checked={draft.aiTools.includes(t.key)}
                          onChange={(e) => toggleTool(t.key, e.target.checked)}
                        />
                      </td>
                      <td>
                        <b>{t.name}</b>
                      </td>
                      <td>{t.good}</td>
                      <td className="num">{t.cost}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid2">
              <div className="field">
                <label htmlFor="cap">Most AI content may cost in a month (₹)</label>
                <input
                  className="input"
                  id="cap"
                  inputMode="numeric"
                  value={String(draft.aiCapInr)}
                  onChange={(e) => change({ aiCapInr: num(e.target.value) })}
                />
                <p className="small sub">When it is reached we stop making AI content and ask you.</p>
              </div>
              <div className="field">
                <label htmlFor="batch">Ask me before any batch that costs more than (₹)</label>
                <input
                  className="input"
                  id="batch"
                  inputMode="numeric"
                  value={String(draft.askAboveInr)}
                  onChange={(e) => change({ askAboveInr: num(e.target.value) })}
                />
                <p className="small sub">You see the price first and say yes or no.</p>
              </div>
            </div>
            <div className="proposal">
              <b>How AI content is paid:</b> from a credit you top up; it never renews by itself. Unused
              credit stays for 12 months and is refunded if you close your account. Estimates are shown before
              each batch and the real cost is shown after.
            </div>
          </section>
        ) : null}

        <div className="row">
          <button className="btn primary" type="button" onClick={() => router.push(`/b/${brandId}/order`)}>
            Save and back to your order
          </button>
        </div>
      </div>
    </main>
  )
}
