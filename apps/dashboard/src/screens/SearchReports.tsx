'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { api } from '../api/client'
import { reportListReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { useFrame } from '../frame/frame-context'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { AnswersForAiSearch } from './AnswersForAiSearch'
import { ReportForm } from './CheckWebsite'
import { formatTime, words } from './format'
import { CHECKED_MONTHLY, NO_REPORTS, changeWords } from './report-words'

// A brand's website reports, newest first. The platform owner runs a new one; everyone who can read the brand
// reads the list.
export function SearchReportsScreen({ brandId }: { brandId: string }) {
  const router = useRouter()
  const { session } = useShell()
  // A customer of a self-serve business reads reports; only the platform owner runs them.
  const customer = useFrame().brand?.selfServe === true && !session.platformOwner
  const loaded = useLoad(() => api(reportListReply, 'GET', `/brands/${brandId}/reports`), brandId)
  const [form, setForm] = useState(false)

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>{customer ? 'Reports' : 'Search'}</h1>
          <p>How findable the site is: its pages, and what an AI assistant says when buyers ask about it.</p>
        </div>
        {session.platformOwner ? (
          <button className="btn primary" type="button" onClick={() => setForm((v) => !v)}>
            Run a report
          </button>
        ) : null}
      </div>
      {form ? (
        <ReportForm
          brandId={brandId}
          onStarted={(_b, reportId) => router.push(`/b/${brandId}/search/${reportId}`)}
        />
      ) : null}
      {loaded.state === 'error' ? (
        <LoadError what="the reports" error={loaded.error} onRetry={loaded.retry} />
      ) : loaded.state === 'loading' ? (
        <p className="muted">Loading…</p>
      ) : loaded.data.reports.length === 0 ? (
        <Empty title="No report yet">
          {customer ? 'Your website report appears here once your first check has run.' : NO_REPORTS}
        </Empty>
      ) : (
        <div className="panel">
          {customer ? <p className="muted pad">{CHECKED_MONTHLY}</p> : null}
          <ul className="list">
            {loaded.data.reports.map((r) => (
              <li key={r.id} className="wrap-row">
                <div className="grow">
                  <b>
                    <Link href={`/b/${brandId}/search/${r.id}`}>{formatTime(r.createdAt)}</Link>
                  </b>
                  <div className="muted small">
                    {r.state === 'ready' && r.score !== null ? `Score ${r.score} out of 100` : 'No score'}
                    {changeWords(r.scoreChange) ? ` · ${changeWords(r.scoreChange)}` : ''}
                  </div>
                </div>
                {r.partial ? <span className="tag warn">Partial</span> : null}
                <span
                  className={`tag ${r.state === 'ready' ? 'ok' : r.state === 'failed' ? 'danger' : 'info'}`}
                >
                  {words(r.state)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {loaded.state === 'ready' ? <AnswersForAiSearch brandId={brandId} /> : null}
    </main>
  )
}
