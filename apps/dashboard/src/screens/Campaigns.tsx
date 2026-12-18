'use client'
import Link from 'next/link'
import { api } from '../api/client'
import { accountsReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { formatRupees } from './customer-words'
import { PLATFORMS } from './order/order-words'

// Campaigns (docs/mockups/c-campaigns.html): each platform bought, its posts and ads, its cap and its account. What
// the campaigns have brought (reach, visits, cost per visit) and the suggestions to approve come once posting is
// switched on, so this shows only what is true today.
export function Campaigns({ brandId }: { brandId: string }) {
  const loaded = useLoad(() => api(accountsReply, 'GET', `/brands/${brandId}/accounts`), `accounts-${brandId}`)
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
  const nameOf = (key: string) => PLATFORMS.find((p) => p.key === key)?.name ?? key
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Campaigns</h1>
          <p>Each platform you bought: its posts and ads, its budget cap, and what it has brought.</p>
        </div>
        <div className="actions">
          <Link className="btn" href={`/b/${brandId}/order/platforms`}>
            Add a platform
          </Link>
        </div>
      </div>
      {data.platforms.length === 0 ? (
        <div className="callout top-gap-l">
          You have no campaigns yet. <Link href={`/b/${brandId}/order`}>Order a service</Link> to add one.
        </div>
      ) : (
        <section className="panel top-gap-l" aria-label="Your campaigns">
          <div className="scroll-x">
            <table className="t">
              <thead>
                <tr>
                  <th>Platform</th>
                  <th>Posts and ads</th>
                  <th>Account</th>
                  <th className="num">Ad cap a month</th>
                  <th>Results</th>
                </tr>
              </thead>
              <tbody>
                {data.platforms.map((p) => (
                  <tr key={p.platform}>
                    <td>
                      <b>{nameOf(p.platform)}</b>
                    </td>
                    <td>{[p.organic ? 'Posts' : null, p.paid ? 'Paid ads' : null].filter(Boolean).join(' and ')}</td>
                    <td>
                      {p.link ? (
                        p.link.mode === 'gvcc' ? (
                          'GVCC’s account'
                        ) : (
                          'Your account'
                        )
                      ) : (
                        <Link href={`/b/${brandId}/accounts`}>Choose an account</Link>
                      )}
                    </td>
                    <td className="num">
                      {p.paid && p.adCapInr !== null ? formatRupees(String(p.adCapInr * 1_000_000)) : 'No ads'}
                    </td>
                    <td className="sub">Starts after your questionnaire</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <p className="small sub top-gap-l">
        Reach, site visits and cost per visit appear here once your posts and ads are running, with suggestions you can
        approve or decline. Nothing changes until you approve it.
      </p>
    </main>
  )
}
