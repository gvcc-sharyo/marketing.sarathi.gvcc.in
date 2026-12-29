'use client'
import Link from 'next/link'
import { api } from '../../api/client'
import { shopReply } from '../../api/schemas'
import { useLoad } from '../../api/use-load'
import { LoadError } from '../../frame/LoadError'
import { formatRupees } from '../customer-words'
import { EACH_MONTH_PAID } from '../stopping-words'
import {
  estimate,
  platformsWithoutChoice,
  type PlatformChoice,
  type ServiceKey,
  notRunning,
} from './order-draft'
import { OrderSteps, Totals } from './OrderParts'
import { CONTENT_WORDS, INCLUDES, PLATFORM_SHORT, SERVICE_LEAD, SERVICE_SUB } from './order-words'
import { useDraft } from './use-draft'

const SEARCH: ServiceKey[] = ['seo', 'aeo', 'geo']

// Order a service (docs/mockups/shop.html): choose what to market, see the price move, then pay.
export function Shop({ brandId }: { brandId: string }) {
  const loaded = useLoad(() => api(shopReply, 'GET', `/brands/${brandId}/shop`), `shop-${brandId}`)
  const { draft: stored, ready, change } = useDraft(brandId)

  if (loaded.state === 'loading' || !ready) return <p className="page muted">Loading…</p>
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="the shop" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  const shop = loaded.data
  const ads = shop.paidAds
  const draft = notRunning(stored, shop.services)
  const price = (key: string) => shop.services.find((s) => s.key === key)
  const est = estimate(draft, shop.services, shop.gstPercent)
  const needPlatforms = platformsWithoutChoice(draft)
  const canPay = est.lines.length > 0 && !needPlatforms
  const toggleService = (key: ServiceKey, on: boolean) =>
    change({ services: on ? [...draft.services, key] : draft.services.filter((k) => k !== key) })
  const toggleCampaigns = (on: boolean) => {
    if (on && draft.platforms.length === 0 && !price('meta')?.bought) {
      const first: PlatformChoice = { key: 'meta', organic: true, paid: false, adCapInr: 0 }
      change({ campaigns: true, platforms: [first] })
    } else change({ campaigns: on })
  }
  const campaignFrom = price('meta')?.priceInrMicros ?? null

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Choose what you want marketed</h1>
          <p>
            Pick one or more. You will see the price before you pay, and the agents only start after you have
            paid and answered the questionnaire.
          </p>
        </div>
        <div className="actions">
          <span className="phase">Self-serve</span>
        </div>
      </div>
      <OrderSteps current={0} />
      {shop.payments === 'off' ? (
        <div className="callout warn top-gap-l" role="status">
          <b>Payments are not set up yet.</b> You can choose services and see the price, but you cannot pay
          yet.
        </div>
      ) : null}
      <div className="cols top-gap-l">
        <div className="stack-l">
          <section className="panel pad stack-l" aria-labelledby="h-where">
            <h2 id="h-where" className="head-18">
              What should we market?
            </h2>
            <div className="field">
              <label htmlFor="w2">Business name</label>
              <input className="input" id="w2" value={shop.brandName} readOnly />
            </div>
            <div className="field">
              <label htmlFor="w3">Website or product</label>
              <input className="input" id="w3" value={shop.siteUrl ?? ''} placeholder="Not given" readOnly />
            </div>
            <p className="small sub">
              Not sure how findable you are? <Link href="/free-check">See a sample report</Link>, or{' '}
              <Link href={`/b/${brandId}/reports`}>see your website reports</Link>.
            </p>
          </section>

          <section aria-labelledby="h-find">
            <div className="sec-head">
              <h2 id="h-find">Be found in search and in AI answers</h2>
              <p>Choose any. Each one is a monthly service you can stop.</p>
            </div>
            <div className="stack" role="group" aria-label="Search services">
              {SEARCH.map((key) => {
                const s = price(key)
                const bought = s?.bought ?? false
                const unpriced = !s || s.priceInrMicros === null
                return (
                  <div key={key} className="opt" aria-disabled={bought || unpriced}>
                    <label>
                      <input
                        type="checkbox"
                        checked={draft.services.includes(key)}
                        disabled={bought || unpriced}
                        onChange={(e) => toggleService(key, e.target.checked)}
                      />
                      <span>
                        {SERVICE_LEAD[key]}
                        <br />
                        <span className="small sub plain">{SERVICE_SUB[key]}</span>
                      </span>
                      <span className="price">
                        {bought
                          ? 'Already running'
                          : s?.priceInrMicros
                            ? `${formatRupees(s.priceInrMicros)} / month`
                            : 'Price to follow'}
                      </span>
                    </label>
                    <ul>
                      {(INCLUDES[key] ?? []).map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </div>
          </section>

          <section aria-labelledby="h-camp">
            <div className="sec-head">
              <h2 id="h-camp">{ads ? 'Social and paid campaigns' : 'Social media posts'}</h2>
              <p>You choose the platforms next.</p>
            </div>
            <div className="opt">
              <label>
                <input
                  type="checkbox"
                  checked={draft.campaigns}
                  onChange={(e) => toggleCampaigns(e.target.checked)}
                />
                <span>
                  {ads ? 'Run campaigns on social and ad platforms' : 'Run campaigns on social platforms'}
                  <br />
                  <span className="small sub plain">
                    {ads
                      ? 'Posts and ads for the platforms you choose. You approve every post, every ad and every budget.'
                      : 'Posts for the platforms you choose. You approve every post. Paid ads are not on sale yet.'}
                  </span>
                </span>
                <span className="price">
                  {campaignFrom
                    ? `from ${formatRupees(campaignFrom)} per platform / month`
                    : 'Price to follow'}
                </span>
              </label>
              {draft.campaigns ? (
                <div className="row indent gap10">
                  <Link className="btn sm" href={`/b/${brandId}/order/platforms`}>
                    Choose platforms
                  </Link>
                  <span className="small sub">
                    {draft.platforms.length > 0
                      ? `Selected: ${draft.platforms.map((p) => PLATFORM_SHORT[p.key]).join(', ')}.${ads ? ' Ad spend is separate and set by you.' : ''}`
                      : 'Choose at least one platform.'}
                  </span>
                </div>
              ) : null}
            </div>
          </section>

          <section aria-labelledby="h-cont">
            <div className="sec-head">
              <h2 id="h-cont">Your content</h2>
              <p>Use your own pictures and videos, let AI make them, or both.</p>
            </div>
            <div className="opt">
              <label>
                <input
                  type="checkbox"
                  checked={draft.content !== 'own'}
                  disabled={price('content')?.priceInrMicros == null}
                  onChange={(e) => change({ content: e.target.checked ? 'both' : 'own' })}
                />
                <span>
                  {ads ? 'Content for your posts and ads' : 'Content for your posts'}
                  <br />
                  <span className="small sub plain">
                    Upload your own, or have AI make pictures. AI content is paid from a credit you top up,
                    with the price shown before anything is made. Video making is not open yet.
                  </span>
                </span>
                <span className="price">
                  {price('content')?.priceInrMicros
                    ? `${formatRupees(price('content')!.priceInrMicros!)} credit`
                    : ''}
                </span>
              </label>
              <div className="row indent gap10">
                <Link className="btn sm" href={`/b/${brandId}/order/content`}>
                  Choose how content is made
                </Link>
                <span className="small sub">Selected: {CONTENT_WORDS[draft.content]}.</span>
              </div>
            </div>
          </section>
        </div>

        <aside className="panel pad sticky" aria-label="Your order">
          <h2 className="head-17">Your order</h2>
          <Totals est={est} gstPercent={shop.gstPercent} totalLabel="Total today" />
          <p className="small sub gap-text">
            Services are paid by the month. {EACH_MONTH_PAID} AI credit is a one-time top-up that lasts 12
            months. Stop any time.
            {ads ? ' Ad spend is not included: you set it and pay the ad platform.' : null}
          </p>
          <button
            className="btn primary full"
            type="button"
            disabled={!canPay}
            // A full page load, not a move inside the app: the security policy that lets Razorpay's form open
            // comes with the pay screen's own page, and a move would keep this page's policy.
            onClick={() => window.location.assign(`/b/${brandId}/order/pay`)}
          >
            Continue to payment
          </button>
          {needPlatforms ? (
            <p className="small sub top-gap">Choose a platform for your campaigns first.</p>
          ) : null}
          <p className="small sub top-gap">Prices are set by the platform owner and can change.</p>
        </aside>
      </div>
    </main>
  )
}
