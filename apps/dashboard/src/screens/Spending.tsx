'use client'
import { useEffect, useState } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { accountSavedReply, spendLimitsReply, spendSettingsReply, spendingReply } from '../api/schemas'
import { roleIn } from '../api/session'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { AccountInvoices } from './AccountInvoices'
import { customerAgent } from './customer-agent-words'
import { formatRupees } from './customer-words'
import { PLATFORM_SHORT } from './order/order-words'
import {
  ALERT_ROWS,
  ALERTS_HELP,
  AD_FOOTNOTE,
  AD_LIMIT_NOTE,
  CREDIT_GONE,
  CREDIT_HELP,
  CREDIT_LOW,
  TOP_UP,
  LIMIT_NAMES,
  LIMIT_NOTE,
  LIMIT_SUB,
  LIMITS_HELP,
  NO_LIMITS,
  NOT_USED_YET,
  NOTHING_SPENT,
  ON_LIMIT_ROWS,
  SPENDING_INTRO,
  adName,
  adSub,
  alertLine,
  paceLine,
  sourceName,
  LIMITS_PACE_HELP,
  parseLimit,
  percentOf,
  resetsLine,
  settingProblem,
  type AlertKey,
} from './spending-words'

// This month and the five before it, newest first, as YYYY-MM.
export function lastMonths(now: number): string[] {
  const d = new Date(now)
  const out: string[] = []
  for (let i = 0; i < 6; i += 1) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1))
    out.push(`${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const day = (iso: string) => SHORT.format(new Date(`${iso}T00:00:00Z`))
const LONG_MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

// What the agents' work cost, by the names a customer knows them by. The agents' work is included in the monthly
// fee; AI tools and ads, which cost extra, arrive with the slices that sell them.
export function Spending({ brandId, now = Date.now() }: { brandId: string; now?: number }) {
  const { session } = useShell()
  const role = roleIn(session, brandId)
  const mayUse = role === 'brand_admin' || role === 'owner'
  const months = lastMonths(now)
  const [month, setMonth] = useState(months[0]!)
  const loaded = useLoad(
    () =>
      mayUse
        ? api(
            spendingReply,
            'GET',
            `/brands/${brandId}/spending${month === months[0] ? '' : `?month=${month}`}`,
          )
        : Promise.resolve(null),
    `${brandId}:${month}:${mayUse}`,
  )
  if (!mayUse) {
    return (
      <main id="content" className="page">
        <Empty title="Only the person who manages this business can see spending." />
      </main>
    )
  }
  const byName = new Map<string, bigint>()
  if (loaded.state === 'ready' && loaded.data) {
    for (const row of loaded.data.agentWork.byAgent) {
      const known = customerAgent(row.agent)
      if (!known) continue
      byName.set(known.name, (byName.get(known.name) ?? 0n) + BigInt(row.cost.inrMicros))
    }
  }
  const rows = [...byName.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const total = rows.reduce((sum, [, v]) => sum + v, 0n)
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Spending</h1>
          <p>{SPENDING_INTRO}</p>
        </div>
        <label className="field">
          <span className="tiny muted">Month</span>
          <select
            id="spending-month"
            className="input"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {LONG_MONTH.format(new Date(`${m}-01T00:00:00Z`))}
              </option>
            ))}
          </select>
        </label>
      </div>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="your spending" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' && loaded.data ? (
        <>
          <section className="sec" aria-labelledby="h-fee">
            <div className="sec-head">
              <h2 id="h-fee">Your monthly fee</h2>
            </div>
            {loaded.data.fee.monthlyInrMicros ? (
              <p>
                <b>{formatRupees(loaded.data.fee.monthlyInrMicros)}</b>
                {loaded.data.fee.periodStart && loaded.data.fee.periodEnd
                  ? ` for ${day(loaded.data.fee.periodStart)} to ${day(loaded.data.fee.periodEnd)}.`
                  : '.'}{' '}
                All agent work is included.
              </p>
            ) : (
              <p className="muted">No fee yet. It appears here once a service is ordered.</p>
            )}
          </section>

          {loaded.data.credit ? <CreditBlock brandId={brandId} credit={loaded.data.credit} /> : null}

          <Limits
            brandId={brandId}
            data={loaded.data}
            current={month === months[0]}
            onChanged={() => void loaded.refresh()}
          />

          <section className="sec" aria-labelledby="h-work">
            <div className="sec-head">
              <h2 id="h-work">Where the agents’ work went</h2>
              <p>Included in your fee, never charged again.</p>
            </div>
            {rows.length === 0 ? (
              <Empty title="No agent work this month yet.">It appears here as your agents work.</Empty>
            ) : (
              <div className="panel">
                <ul className="list">
                  {rows.map(([name, value]) => (
                    <li key={name} className="wrap-row">
                      <div className="grow">
                        <b>{name}</b>
                      </div>
                      <span>{formatRupees(value.toString())}</span>
                      <span className="tag">Included in your fee</span>
                    </li>
                  ))}
                </ul>
                <p className="muted small pad">All agents: {formatRupees(total.toString())}.</p>
              </div>
            )}
          </section>

          <WhereItWent data={loaded.data} />

          <AccountInvoices brandId={brandId} />
        </>
      ) : null}
    </main>
  )
}

type Reply = z.infer<typeof spendingReply>

const FULL_DAY = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

// The prepaid AI credit: what is left of what was added, and the way to add more.
function CreditBlock({ brandId, credit }: { brandId: string; credit: NonNullable<Reply['credit']> }) {
  const balance = BigInt(credit.balanceInrMicros)
  const low = balance < BigInt(credit.lowBelowInr) * 1_000_000n
  return (
    <section className="sec" aria-labelledby="h-credit">
      <div className="sec-head">
        <h2 id="h-credit">AI credit</h2>
        <p>{CREDIT_HELP}</p>
      </div>
      <div className="panel pad">
        <p>
          <b>{formatRupees(credit.balanceInrMicros)} left</b> of {formatRupees(credit.addedInrMicros)} added.
        </p>
        {credit.expires ? (
          <p className="muted small">
            {formatRupees(credit.expires.amountInrMicros)} of it is valid until{' '}
            {FULL_DAY.format(new Date(`${credit.expires.on}T00:00:00Z`))}.
          </p>
        ) : null}
        {low ? (
          <div className="callout warn top-gap" role="status">
            {balance === 0n ? CREDIT_GONE : CREDIT_LOW}
          </div>
        ) : null}
        <p className="top-gap">
          {/* A full page load, so that the payment form is allowed there (proxy.ts). */}
          <a className="btn primary" href={`/b/${brandId}/spending/top-up`}>
            {TOP_UP}
          </a>
        </p>
      </div>
    </section>
  )
}

interface LimitBar {
  key: string
  name: string
  sub: string
  limitInr: number
  usedInrMicros: string
  expectedInrMicros: string
}

function bars(limits: NonNullable<Reply['limits']>): LimitBar[] {
  const out: LimitBar[] = []
  if (limits.ai) {
    out.push({ key: 'ai', name: LIMIT_NAMES.ai, sub: LIMIT_SUB.ai, ...limits.ai })
  }
  for (const a of limits.ads) {
    const name = PLATFORM_SHORT[a.platform] ?? a.platform
    out.push({ key: `ads-${a.platform}`, name: adName(name), sub: adSub(name), ...a })
  }
  if (limits.overall) {
    out.push({ key: 'overall', name: LIMIT_NAMES.overall, sub: LIMIT_SUB.overall, ...limits.overall })
  }
  return out
}

function Limits({
  brandId,
  data,
  current,
  onChanged,
}: {
  brandId: string
  data: Reply
  current: boolean
  onChanged: () => void
}) {
  const [settings, setSettings] = useState(data.settings)
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => setSettings(data.settings), [data.settings])

  const save = async (change: Partial<typeof settings>) => {
    const before = settings
    setSettings({ ...settings, ...change })
    setSaving(true)
    setProblem(null)
    try {
      const reply = await api(spendSettingsReply, 'PUT', `/brands/${brandId}/spending/settings`, change)
      setSettings(reply.settings)
    } catch (error) {
      setSettings(before)
      setProblem(settingProblem(error))
    } finally {
      setSaving(false)
    }
  }

  const limits = data.limits
  if (limits === null) {
    return (
      <section className="sec" aria-labelledby="h-limits">
        <div className="sec-head">
          <h2 id="h-limits">Against your limits</h2>
        </div>
        <Empty title="No limits yet.">{NO_LIMITS}</Empty>
      </section>
    )
  }
  const rows = bars(limits)
  const overall = limits.overall
  return (
    <>
      <section className="sec" aria-labelledby="h-cards">
        <h2 id="h-cards" className="sr-only">
          This month at a glance
        </h2>
        <div className="sp-cards">
          {overall ? (
            <div className="panel pad">
              <div className="muted small">Used against your limit so far</div>
              <div className="sp-big">{formatRupees(overall.usedInrMicros)}</div>
              <div className="muted small">
                of {formatRupees(String(BigInt(overall.limitInr) * 1_000_000n))}
                {current ? `. ${resetsLine(data.resetsOn)}.` : '.'}
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="sec" aria-labelledby="h-limits">
        <div className="sec-head">
          <h2 id="h-limits">Against your limits</h2>
          <p>{LIMITS_HELP}</p>
        </div>
        <div className="panel">
          <ul className="list">
            {rows.map((row) => {
              const percent = percentOf(row.usedInrMicros, row.limitInr)
              const pace = (r: LimitBar) =>
                BigInt(r.usedInrMicros) === 0n ? null : percentOf(r.expectedInrMicros, r.limitInr)
              return (
                <li key={row.key} className="sp-limit">
                  <div className="sp-row">
                    <div className="grow">
                      <b>{row.name}</b>
                      <div className="muted small">{row.sub}</div>
                    </div>
                    <span>
                      {formatRupees(row.usedInrMicros)} of{' '}
                      {formatRupees(String(BigInt(row.limitInr) * 1_000_000n))}
                    </span>
                  </div>
                  <div
                    className={`meter${percent >= 100 ? ' danger' : percent >= 80 ? ' warn' : ' ok'}`}
                    role="progressbar"
                    aria-label={`${row.name}: ${percent}% used`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                  >
                    <i style={{ width: `${percent}%` }} />
                    {current && pace(row) !== null ? (
                      <b
                        className="pace"
                        style={{ left: `${pace(row)}%` }}
                        title="Where you will be at month end at today’s pace"
                      />
                    ) : null}
                  </div>
                  {current ? (
                    <div className="muted small">
                      {paceLine(row.usedInrMicros, row.expectedInrMicros, row.limitInr, formatRupees)}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
          {BigInt(overall?.usedInrMicros ?? '0') === 0n ? (
            <p className="muted small sp-note">{NOTHING_SPENT}</p>
          ) : (
            <p className="muted small sp-note">{LIMITS_PACE_HELP}</p>
          )}
        </div>
        <RaiseLimits brandId={brandId} rows={rows} onChanged={onChanged} />
      </section>

      <section className="sec" aria-labelledby="h-alerts">
        <div className="sec-head">
          <h2 id="h-alerts">Alerts</h2>
          <p>{ALERTS_HELP}</p>
        </div>
        <div className="panel pad">
          {data.alerts.length > 0 ? (
            <div className="callout mb-4" role="status">
              <b>Told so far this month</b>
              <ul className="sp-told">
                {data.alerts.map((a) => (
                  <li key={`${a.limit}-${a.kind}`}>
                    {alertLine(a.kind, a.limit, (key) => PLATFORM_SHORT[key] ?? key)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <fieldset className="sp-fieldset">
            <legend className="sr-only">Which alerts you want</legend>
            {ALERT_ROWS.map((row) => (
              <label key={row.key} className="check-row" htmlFor={`alert-${row.key}`}>
                <input
                  id={`alert-${row.key}`}
                  type="checkbox"
                  checked={settings[row.key as AlertKey]}
                  disabled={saving}
                  onChange={(event) => void save({ [row.key]: event.target.checked })}
                />
                <span>
                  <b>{row.label}</b>
                  <span className="block muted small">{row.help}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      </section>

      <section className="sec" aria-labelledby="h-onlimit">
        <div className="sec-head">
          <h2 id="h-onlimit">When a limit is reached</h2>
        </div>
        <div className="panel pad">
          <fieldset className="sp-fieldset">
            <legend className="sr-only">What happens when a limit is reached</legend>
            {ON_LIMIT_ROWS.map((row) => (
              <label key={row.key} className="check-row" htmlFor={`onlimit-${row.key}`}>
                <input
                  id={`onlimit-${row.key}`}
                  type="radio"
                  name="on-limit"
                  checked={settings.onLimit === row.key}
                  disabled={saving}
                  onChange={() => void save({ onLimit: row.key })}
                />
                <span>
                  <b>{row.label}</b>
                  <span className="block muted small">{row.help}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="muted small">
            {LIMIT_NOTE}
            {(data.limits?.ads.length ?? 0) > 0 ? ` ${AD_LIMIT_NOTE}` : null}
          </p>
        </div>
        {problem ? (
          <div className="callout warn" role="alert">
            {problem}
          </div>
        ) : null}
      </section>
    </>
  )
}

// Raising or lowering a limit: free, it only sets the cap. The AI and overall limits are kept with the spending
// settings; an ad limit is kept where the accounts are.
function RaiseLimits({
  brandId,
  rows,
  onChanged,
}: {
  brandId: string
  rows: LimitBar[]
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const start = () => {
    setText(Object.fromEntries(rows.map((r) => [r.key, String(r.limitInr)])))
    setProblem(null)
    setDone(false)
    setOpen(true)
  }
  if (!open) {
    return (
      <div className="sp-raise">
        <button className="btn" type="button" onClick={start}>
          Raise a limit (free)
        </button>
        {done ? (
          <span className="muted small" role="status">
            Saved. Your new limits are in force.
          </span>
        ) : null}
      </div>
    )
  }
  const submit = async () => {
    const changes: Array<{ row: LimitBar; value: number }> = []
    for (const row of rows) {
      const parsed = parseLimit(text[row.key] ?? '')
      if (!parsed.ok) {
        setProblem(`${row.name}: ${parsed.why}`)
        return
      }
      if (parsed.value !== row.limitInr) changes.push({ row, value: parsed.value })
    }
    if (changes.length === 0) {
      setOpen(false)
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const own = changes.filter((c) => c.row.key === 'ai' || c.row.key === 'overall')
      if (own.length > 0) {
        const body: Record<string, number> = {}
        for (const c of own) body[c.row.key === 'ai' ? 'aiCapInr' : 'overallCapInr'] = c.value
        await api(spendLimitsReply, 'PUT', `/brands/${brandId}/spending/limits`, body)
      }
      for (const c of changes.filter((x) => x.row.key.startsWith('ads-'))) {
        await api(accountSavedReply, 'PUT', `/brands/${brandId}/accounts/${c.row.key.slice(4)}/cap`, {
          adCapInr: c.value,
        })
      }
      setOpen(false)
      setDone(true)
      onChanged()
    } catch (error) {
      setProblem(settingProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="panel pad sp-form"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <h3 className="head-17">Raise a limit</h3>
      <p className="muted small">
        {LIMIT_NOTE}
        {rows.some((row) => row.key.startsWith('ads-')) ? ` ${AD_LIMIT_NOTE}` : null}
      </p>
      {rows.map((row) => (
        <div key={row.key} className="field">
          <label htmlFor={`limit-${row.key}`}>{row.name} (₹ a month)</label>
          <input
            id={`limit-${row.key}`}
            className="input"
            inputMode="numeric"
            value={text[row.key] ?? ''}
            onChange={(event) => setText({ ...text, [row.key]: event.target.value })}
          />
        </div>
      ))}
      {problem ? (
        <div className="callout warn" role="alert">
          {problem}
        </div>
      ) : null}
      <div className="row-gap">
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save limits'}
        </button>
        <button className="btn" type="button" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function WhereItWent({ data }: { data: Reply }) {
  const platformName = (key: string) => PLATFORM_SHORT[key] ?? key
  const ai = data.spent.filter((r) => r.kind === 'ai')
  const ads = data.spent.filter((r) => r.kind === 'ads')
  const sum = (rows: typeof ai) => rows.reduce((total, r) => total + BigInt(r.usedInrMicros), 0n)
  const counted = sum(ai) + sum(ads)
  // Ads are mentioned only to a business that has some: they are not on sale.
  const hasAds = ads.length > 0 || (data.limits?.ads.length ?? 0) > 0
  const group = (title: string, note: string, rows: typeof ai, label: (r: (typeof ai)[number]) => string) => (
    <>
      <li className="wrap-row sp-group">
        <div className="grow">
          <b>{title}</b>
          <div className="muted small">{note}</div>
        </div>
        <b>{rows.length > 0 ? formatRupees(sum(rows).toString()) : NOT_USED_YET}</b>
      </li>
      {rows.map((r) => (
        <li key={r.source} className="wrap-row sp-sub">
          <div className="grow">{label(r)}</div>
          <span>{formatRupees(r.usedInrMicros)}</span>
        </li>
      ))}
    </>
  )
  return (
    <section className="sec" aria-labelledby="h-extra">
      <div className="sec-head">
        <h2 id="h-extra">Where it went</h2>
        <p>What costs extra, and what has been spent on it this month.</p>
      </div>
      <div className="panel">
        <ul className="list">
          {group('AI tools', 'Pictures and other work made by AI tools, from your AI credit.', ai, (r) =>
            sourceName(r.source, platformName),
          )}
          {hasAds
            ? group(
                'Ads',
                'Paid by you to the ad platform.',
                ads,
                (r) => `${sourceName(r.source, platformName)} ads`,
              )
            : null}
        </ul>
        {counted > 0n ? (
          <p className="sp-note">
            <b>Counted against your limit so far: {formatRupees(counted.toString())}</b>
          </p>
        ) : null}
      </div>
      {hasAds ? <p className="muted small">{AD_FOOTNOTE}</p> : null}
    </section>
  )
}
