'use client'
import { useRouter } from 'next/navigation'
import { api } from '../../api/client'
import { shopReply } from '../../api/schemas'
import { useLoad } from '../../api/use-load'
import { LoadError } from '../../frame/LoadError'
import { formatRupees } from '../customer-words'
import { estimate, GOALS, onSale, type PlatformChoice, type PlatformKey, notRunning } from './order-draft'
import { Crumbs, OrderSteps } from './OrderParts'
import { PLATFORMS, POSTS_ONLY } from './order-words'
import { useDraft } from './use-draft'

// Where to run campaigns (docs/mockups/campaign-setup.html): the platforms, posts or ads or both on each, a goal and
// a monthly ad budget. The customer pays the ad platforms directly; the fee here is for managing the campaigns.
export function Platforms({ brandId }: { brandId: string }) {
  const router = useRouter()
  const loaded = useLoad(() => api(shopReply, 'GET', `/brands/${brandId}/shop`), `shop-${brandId}`)
  const { draft: stored, ready, change } = useDraft(brandId)
  if (loaded.state === 'loading' || !ready) return <p className="page muted">Loading…</p>
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="the platforms" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  const shop = loaded.data
  const ads = shop.paidAds
  const draft = notRunning(onSale(stored, ads), shop.services)
  const chosen = (key: PlatformKey) => draft.platforms.find((p) => p.key === key)
  const priceOf = (key: string) => shop.services.find((s) => s.key === key)
  const set = (key: PlatformKey, next: Partial<PlatformChoice> | null) => {
    const rest = draft.platforms.filter((p) => p.key !== key)
    if (next === null) return change({ platforms: rest, campaigns: rest.length > 0 })
    const current = chosen(key) ?? { key, organic: true, paid: false, adCapInr: 0 }
    change({ platforms: [...rest, { ...current, ...next }], campaigns: true })
  }
  const fee = estimate(
    { ...draft, services: [], content: 'own', campaigns: true },
    shop.services,
    shop.gstPercent,
  )
  const paidOnes = draft.platforms.filter((p) => p.paid)
  const running = (key: string) => shop.running.find((r) => r.key === key)
  const runningWords = (r: { organic: boolean; paid: boolean; adCapInr: number }): string => {
    const parts: string[] = []
    if (r.organic) parts.push('posts')
    if (r.paid)
      parts.push(
        r.adCapInr > 0
          ? `paid ads, up to ${formatRupees(String(r.adCapInr * 1_000_000))} a month`
          : 'paid ads',
      )
    return parts.join(' and ')
  }

  return (
    <main id="content" className="page">
      <Crumbs brandId={brandId} here="Campaigns" />
      <div className="page-head">
        <div>
          <h1>Where do you want to run campaigns?</h1>
          <p>
            Choose every platform you want.{' '}
            {ads
              ? 'For each one you decide whether to post, run paid ads, or both. '
              : 'We plan and write your posts, and you approve each one. Paid ads are not on sale yet. '}
            You connect your accounts after you have paid.
          </p>
        </div>
        <div className="actions">
          <span className="phase">Self-serve</span>
        </div>
      </div>
      <OrderSteps current={1} />
      <div className="cols top-gap-l">
        <div className="stack-l">
          <section className="stack" aria-label="Platforms">
            {PLATFORMS.map((p) => {
              const c = chosen(p.key)
              const s = priceOf(p.key)
              const unpriced = !s || s.priceInrMicros === null
              const posts = ads ? undefined : POSTS_ONLY[p.key]
              return (
                <div key={p.key} className="opt" aria-disabled={unpriced}>
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(c) || Boolean(s?.bought)}
                      disabled={unpriced || s?.bought}
                      onChange={(e) => set(p.key, e.target.checked ? {} : null)}
                    />
                    <span>
                      {posts?.name ?? p.name}
                      <br />
                      <span className="small sub plain">{posts?.sub ?? p.sub}</span>
                    </span>
                    <span className="price">
                      {s?.bought
                        ? 'Already running'
                        : s?.priceInrMicros
                          ? `${formatRupees(s.priceInrMicros)} / month`
                          : 'Price to follow'}
                    </span>
                  </label>
                  {s?.bought && running(p.key) ? (
                    <p className="small sub indent">
                      You chose: {runningWords(running(p.key)!)}. Change this from your account when you want
                      to.
                    </p>
                  ) : null}
                  {c && !ads && p.note ? <p className="small sub indent">{p.note}</p> : null}
                  {c && ads ? (
                    <>
                      <div className="row wrap indent">
                        <label className="small">
                          <input
                            type="checkbox"
                            checked={c.organic}
                            onChange={(e) => set(p.key, { organic: e.target.checked })}
                          />{' '}
                          {p.organic}
                        </label>
                        <label className="small">
                          <input
                            type="checkbox"
                            checked={c.paid}
                            onChange={(e) => set(p.key, { paid: e.target.checked })}
                          />{' '}
                          {p.paid}
                        </label>
                      </div>
                      {!c.organic && !c.paid ? (
                        <p className="small indent errtext">Choose posts, paid ads or both.</p>
                      ) : null}
                      {p.note ? <p className="small sub indent">{p.note}</p> : null}
                    </>
                  ) : null}
                </div>
              )
            })}
            {(['TikTok', 'Pinterest'] as const).map((name) => (
              <div key={name} className="opt" aria-disabled="true">
                <label>
                  <input type="checkbox" disabled />
                  <span>
                    {name} <span className="tag info plain">Coming later</span>
                    <br />
                    <span className="small sub plain">
                      {name === 'TikTok'
                        ? ads
                          ? 'Short video posts and ads.'
                          : 'Short video posts.'
                        : 'Pins for shops and recipes.'}
                    </span>
                  </span>
                </label>
              </div>
            ))}
          </section>

          <section className="panel pad stack-l" aria-labelledby="h-goal">
            <h2 id="h-goal" className="head-18">
              {ads ? 'Goal and budget' : 'Your goal'}
            </h2>
            <div className="field">
              <label htmlFor="g1">What matters most?</label>
              <select
                className="input"
                id="g1"
                value={draft.goal}
                onChange={(e) => change({ goal: e.target.value })}
              >
                {GOALS.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </div>
            {paidOnes.length > 0 ? (
              <div className="grid2">
                {paidOnes.map((p) => (
                  <div className="field" key={p.key}>
                    <label htmlFor={`cap-${p.key}`}>
                      Monthly ad budget, {PLATFORMS.find((x) => x.key === p.key)?.name.split(':')[0]}
                    </label>
                    <input
                      className="input"
                      id={`cap-${p.key}`}
                      inputMode="numeric"
                      value={p.adCapInr === 0 ? '' : String(p.adCapInr)}
                      placeholder="₹ per month"
                      onChange={(e) => {
                        const n = Number(e.target.value.replace(/[^\d]/g, ''))
                        set(p.key, { adCapInr: Number.isFinite(n) ? n : 0 })
                      }}
                    />
                    <p className="small sub">The most that can be spent. Never more.</p>
                  </div>
                ))}
              </div>
            ) : null}
            {shop.running
              .filter((r) => r.paid)
              .map((r) => (
                <p key={r.key} className="small sub">
                  {PLATFORMS.find((x) => x.key === r.key)?.name.split(':')[0]} is already running with paid
                  ads, up to {formatRupees(String(r.adCapInr * 1_000_000))} a month. Ad spend is paid by you
                  to the platform.
                </p>
              ))}
            {ads &&
            paidOnes.length === 0 &&
            draft.platforms.length > 0 &&
            !shop.running.some((r) => r.paid) ? (
              <p className="small sub">You chose posts only, so there is no ad budget to set.</p>
            ) : null}
            <div className="field">
              <label htmlFor="g4">First day</label>
              <input className="input" id="g4" value="After the questionnaire is done" readOnly />
            </div>
            <div className="callout">
              {ads
                ? 'You approve every post, every ad and every budget before it runs. Ad spend is paid from your own ad account to the platform; we never hold your ad money.'
                : 'You approve every post before it goes out.'}
            </div>
          </section>
        </div>

        <aside className="panel pad sticky" aria-label="Platforms chosen">
          <h2 className="head-17">Campaign fee</h2>
          <div className="top-gap">
            {fee.lines.length === 0 ? (
              <p className="small sub">
                {shop.running.length > 0 ? 'Nothing new chosen.' : 'No platform chosen yet.'}
              </p>
            ) : (
              fee.lines.map((l) => (
                <div key={l.key} className="tot">
                  <span>{l.label}</span>
                  <span>{formatRupees(l.micros.toString())}</span>
                </div>
              ))
            )}
          </div>
          <div className="tot big">
            <span>Per month</span>
            <span>{formatRupees(fee.subtotal.toString())}</span>
          </div>
          {shop.running.length > 0 ? (
            <div className="top-gap">
              <p className="small sub">Already running</p>
              {shop.running.map((r) => (
                <div key={r.key} className="tot">
                  <span>{PLATFORMS.find((x) => x.key === r.key)?.name.split(':')[0]}</span>
                  <span>
                    {priceOf(r.key)?.priceInrMicros
                      ? `${formatRupees(priceOf(r.key)!.priceInrMicros!)} / month`
                      : 'Paid'}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
          <p className="small sub gap-text">
            {ads ? 'Management fee only. Ad spend is separate.' : 'A monthly fee for each platform.'}
          </p>
          <button
            className="btn primary full"
            type="button"
            disabled={draft.platforms.some((p) => !p.organic && !p.paid)}
            onClick={() => router.push(`/b/${brandId}/order`)}
          >
            Save and back to your order
          </button>
        </aside>
      </div>
    </main>
  )
}
