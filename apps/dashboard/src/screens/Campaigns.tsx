'use client'
import Link from 'next/link'
import { useState } from 'react'
import { api } from '../api/client'
import { accountsReply, servicePauseReply, servicesReply, spendingReply } from '../api/schemas'
import { roleIn } from '../api/session'
import { useLoad } from '../api/use-load'
import { MoveSuggestions } from './MoveSuggestions'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import {
  FOOTNOTE,
  MONEY_HIDDEN,
  NOT_STARTED,
  NO_ADS,
  NO_RESULTS,
  STATE_TAG,
  STATE_WORDS,
  controlProblem,
  pauseAsk,
  type CampaignState,
} from './campaigns-words'
import { formatRupees } from './customer-words'
import { PLATFORMS, PLATFORM_SHORT } from './order/order-words'

const SUBS: Record<string, string> = {
  meta: 'Instagram and Facebook',
  google: 'YouTube',
  linkedin: 'Company page',
  x: 'Posts on X',
}

// Campaigns (docs/mockups/c-campaigns.html): each platform bought, its state, its ad cap and what has been spent,
// with Pause, Start again or Connect. What the campaigns have brought (reach, visits, cost per visit), an ad's own
// page and the suggestions come once posts and ads run, so those say so rather than show numbers.
export function Campaigns({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const role = roleIn(session, brandId)
  const mayControl = role === 'brand_admin' || role === 'owner'
  const loaded = useLoad(async () => {
    const [accounts, services, spending] = await Promise.all([
      api(accountsReply, 'GET', `/brands/${brandId}/accounts`),
      api(servicesReply, 'GET', `/brands/${brandId}/services`),
      // Only a person who may see money asks for it; a refusal leaves the column empty rather than the screen.
      mayControl
        ? api(spendingReply, 'GET', `/brands/${brandId}/spending`).catch(() => null)
        : Promise.resolve(null),
    ])
    return { accounts, services, spending }
  }, `campaigns-${brandId}`)
  const [asking, setAsking] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="your campaigns" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  const data = loaded.data
  if (!data) {
    return (
      <main id="content" className="page">
        <p className="sub">Loading…</p>
      </main>
    )
  }
  const { accounts, services, spending } = data
  const nameOf = (key: string) => PLATFORMS.find((p) => p.key === key)?.name ?? key
  const shortOf = (key: string) => PLATFORM_SHORT[key] ?? key
  const stateOf = (key: string, linked: boolean): CampaignState => {
    const service = services.items.find((s) => s.key === key)
    if (!linked) return 'connect'
    return service?.state ?? 'setting_up'
  }
  const spentOn = (key: string): string | null => {
    if (!spending) return null
    const row = spending.spent.find((r) => r.kind === 'ads' && r.source === key)
    return formatRupees(row?.usedInrMicros ?? '0')
  }
  const change = async (key: string, action: 'pause' | 'resume') => {
    setBusy(true)
    setProblem(null)
    try {
      await api(servicePauseReply, 'POST', `/brands/${brandId}/services/${key}/${action}`, {})
      setAsking(null)
      await loaded.refresh()
    } catch (error) {
      setProblem(controlProblem(error, action, shortOf(key)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Campaigns</h1>
          <p>Each platform you bought: what runs on it, its state, and what it has brought.</p>
        </div>
        <div className="actions">
          <Link className="btn" href={`/b/${brandId}/order/platforms`}>
            Add a platform
          </Link>
        </div>
      </div>
      {mayControl ? <MoveSuggestions brandId={brandId} onChanged={() => void loaded.refresh()} /> : null}
      {accounts.platforms.length === 0 ? (
        <div className="callout top-gap-l">
          You have no campaigns yet. <Link href={`/b/${brandId}/order`}>Order a service</Link> to add one.
        </div>
      ) : (
        <section className="panel top-gap-l" aria-label="Your campaigns">
          {problem ? (
            <div className="callout warn" role="alert">
              {problem}
            </div>
          ) : null}
          <div className="scroll-x">
            <table className="t stack-sm">
              <thead>
                <tr>
                  <th>Platform</th>
                  <th>What runs</th>
                  <th>State</th>
                  <th className="num">Ad cap a month</th>
                  <th className="num">Spent</th>
                  <th>Results this month</th>
                  <th>Control</th>
                </tr>
              </thead>
              <tbody>
                {accounts.platforms.map((p) => {
                  const state = stateOf(p.platform, p.link !== null)
                  const spent = spentOn(p.platform)
                  return (
                    <tr key={p.platform}>
                      <td>
                        <b>{shortOf(p.platform)}</b>
                        <div className="small sub">{SUBS[p.platform] ?? nameOf(p.platform)}</div>
                        {p.paid && mayControl ? (
                          <div className="small">
                            <Link href={`/b/${brandId}/campaigns/${p.platform}`}>Ad details</Link>
                          </div>
                        ) : null}
                      </td>
                      <td data-label="What runs">
                        {[p.organic ? 'Posts' : null, p.paid ? 'ads' : null]
                          .filter(Boolean)
                          .join(' and ')
                          .replace(/^ads$/, 'Ads')}
                      </td>
                      <td data-label="State">
                        <span className={`tag ${STATE_TAG[state]}`}>{STATE_WORDS[state]}</span>
                      </td>
                      <td className="num" data-label="Ad cap a month">
                        {p.paid && p.adCapInr !== null
                          ? formatRupees(String(p.adCapInr * 1_000_000))
                          : NO_ADS}
                      </td>
                      <td className="num" data-label="Spent">
                        {p.paid ? (
                          (spent ?? <span title={MONEY_HIDDEN}>—</span>)
                        ) : (
                          <span className="sub">—</span>
                        )}
                      </td>
                      <td className="sub" data-label="Results this month">
                        {state === 'working' ? NO_RESULTS : NOT_STARTED}
                      </td>
                      <td>
                        {state === 'connect' ? (
                          <Link className="btn sm" href={`/b/${brandId}/accounts`}>
                            Connect
                          </Link>
                        ) : mayControl && state === 'working' ? (
                          <button
                            className="btn sm"
                            type="button"
                            aria-label={`Pause ${shortOf(p.platform)}`}
                            onClick={() => setAsking(p.platform)}
                          >
                            Pause
                          </button>
                        ) : mayControl && state === 'paused' ? (
                          <button
                            className="btn sm"
                            type="button"
                            disabled={busy}
                            aria-label={`Start ${shortOf(p.platform)} again`}
                            onClick={() => void change(p.platform, 'resume')}
                          >
                            Start again
                          </button>
                        ) : (
                          <span className="sub">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {asking ? (
            <div className="callout" role="alertdialog" aria-label={`Pause ${shortOf(asking)}`}>
              <p>{pauseAsk(shortOf(asking))}</p>
              <div className="row-gap">
                <button
                  className="btn primary"
                  type="button"
                  disabled={busy}
                  onClick={() => void change(asking, 'pause')}
                >
                  {busy ? 'Pausing…' : `Pause ${shortOf(asking)}`}
                </button>
                <button className="btn" type="button" disabled={busy} onClick={() => setAsking(null)}>
                  Keep it working
                </button>
              </div>
            </div>
          ) : null}
        </section>
      )}
      <p className="small sub top-gap-l">{FOOTNOTE}</p>
    </main>
  )
}
