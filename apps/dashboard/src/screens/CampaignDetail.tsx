'use client'
import Link from 'next/link'
import { api } from '../api/client'
import { campaignDetailReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { formatRupees } from './customer-words'

const NAME: Record<string, string> = { meta: 'Meta', google: 'Google', linkedin: 'LinkedIn', x: 'X' }
const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })

// One platform's ads (docs/mockups/c-campaigns.html, an ad's own page): what the cap is, what has been spent and on
// which days. Visits and cost per visit come once an ad runs; until then they say so.
export function CampaignDetail({ brandId, platform }: { brandId: string; platform: string }) {
  const name = NAME[platform] ?? platform
  const loaded = useLoad(
    () => api(campaignDetailReply, 'GET', `/brands/${brandId}/campaigns/${platform}`),
    `campaign-${brandId}-${platform}`,
  )
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what={`your ${name} ads`} error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  if (loaded.state === 'loading') {
    return (
      <main id="content" className="page">
        <p className="sub">Loading…</p>
      </main>
    )
  }
  const d = loaded.data
  const cap = BigInt(d.capInr) * 1_000_000n
  const spent = BigInt(d.spentInrMicros)
  const biggest = d.perDay.reduce((m, r) => (BigInt(r.inrMicros) > m ? BigInt(r.inrMicros) : m), 0n)
  const used = cap === 0n ? 0 : Number((spent * 100n) / cap)
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>{name} ads</h1>
          <p>
            <Link href={`/b/${brandId}/campaigns`}>Back to Campaigns</Link>
          </p>
        </div>
      </div>
      <div className="grid3 top-gap-l">
        <div className="panel pad">
          <div className="small sub">Spent this month</div>
          <div style={{ fontSize: 26, fontWeight: 700 }}>{formatRupees(d.spentInrMicros)}</div>
          <div className="small sub">of {formatRupees(cap.toString())} cap</div>
        </div>
        <div className="panel pad">
          <div className="small sub">Site visits</div>
          <div style={{ fontSize: 26, fontWeight: 700 }}>Nothing yet</div>
          <div className="small sub">Visits and cost per visit appear once an ad is running.</div>
        </div>
        <div className="panel pad">
          <div className="small sub">When it stops</div>
          <div className="small">
            The ads stop by themselves when {formatRupees(cap.toString())} is spent, and start again on the
            1st. Only you can raise the cap.
          </div>
        </div>
      </div>
      <section className="panel pad stack top-gap-l" aria-labelledby="h-daily">
        <h2 id="h-daily" className="head-18">
          Spent each day
        </h2>
        <div
          className={`meter${used >= 100 ? ' danger' : used >= 80 ? ' warn' : ' ok'}`}
          role="progressbar"
          aria-label={`${name} ads: ${used}% of the cap is spent`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(used, 100)}
        >
          <i style={{ width: `${Math.min(used, 100)}%` }} />
        </div>
        {biggest === 0n ? (
          <p className="sub">Nothing has been spent on {name} ads this month.</p>
        ) : (
          <table className="t">
            <thead>
              <tr>
                <th>Day</th>
                <th className="num">Spent</th>
                <th aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {d.perDay.map((r) => (
                <tr key={r.day}>
                  <td>{day(r.day)}</td>
                  <td className="num">{formatRupees(r.inrMicros)}</td>
                  <td>
                    <span
                      aria-hidden="true"
                      style={{
                        display: 'inline-block',
                        height: 8,
                        borderRadius: 4,
                        background: 'var(--brand, #2563eb)',
                        width: `${Number((BigInt(r.inrMicros) * 100n) / biggest)}%`,
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  )
}
