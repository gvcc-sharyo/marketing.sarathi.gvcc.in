'use client'
import Link from 'next/link'
import { useContext, useState } from 'react'
import { ApiError, api } from '../api/client'
import { accountSavedReply, accountsReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { ShellContext } from '../frame/shell-context'
import { formatRupees } from './customer-words'

type Platform = ReturnType<typeof accountsReply.parse>['platforms'][number]

const NAMES: Record<Platform['platform'], { name: string; what: string; handle: string }> = {
  meta: {
    name: 'Instagram and Facebook (Meta)',
    what: 'Your Instagram account and your Facebook page.',
    handle: 'Your Instagram handle and Facebook page',
  },
  google: {
    name: 'Google and YouTube',
    what: 'Your YouTube channel and your Google Ads account.',
    handle: 'Your YouTube channel',
  },
  linkedin: {
    name: 'LinkedIn',
    what: 'Your company page, so we can prepare posts for it.',
    handle: 'Your LinkedIn company page',
  },
  x: { name: 'X (Twitter)', what: 'Your X account.', handle: 'Your X handle' },
}

function words(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return 'Only the business admin can change account details.'
    if (error.code === 'not_bought') return 'This platform is not part of your order.'
    if (error.code === 'invalid_request') return 'Check the details: the address must start with https://'
  }
  return 'The details were not saved. Try again in a moment.'
}

function Row({
  brandId,
  p,
  canEdit,
  onChanged,
}: {
  brandId: string
  p: Platform
  canEdit: boolean
  onChanged: () => Promise<void>
}) {
  const info = NAMES[p.platform]
  const [open, setOpen] = useState(false)
  const [handle, setHandle] = useState(p.link?.handle ?? '')
  const [url, setUrl] = useState(p.link?.url ?? '')
  const [adAccount, setAdAccount] = useState(p.link?.adAccount ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const base = `/brands/${brandId}/accounts/${p.platform}`

  async function run(work: () => Promise<unknown>, close: boolean) {
    setBusy(true)
    setError(null)
    try {
      await work()
      await onChanged()
      if (close) setOpen(false)
    } catch (e) {
      setError(words(e))
    } finally {
      setBusy(false)
    }
  }
  const save = (event: React.FormEvent) => {
    event.preventDefault()
    void run(
      () =>
        api(accountSavedReply, 'PUT', base, {
          handle,
          url: url.trim() === '' ? null : url.trim(),
          adAccount: adAccount.trim() === '' ? null : adAccount.trim(),
        }),
      true,
    )
  }

  return (
    <li className="acct">
      <div className="acct-main">
        <div className="row wrap gap10">
          <b>{info.name}</b>
          <span className={`tag ${p.link ? 'ok' : 'warn'}`}>{p.link ? 'Details added' : 'Not added'}</span>
        </div>
        <div className="small sub top-gap">
          {p.link
            ? `${p.link.handle}${p.link.url ? ` · ${p.link.url}` : ''}. Added ${new Date(p.link.addedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.`
            : `${info.what} Needed before work on ${info.name.split(' (')[0]} starts.`}
        </div>
        {open ? (
          <form className="stack top-gap-l" onSubmit={save}>
            <div className="field">
              <label htmlFor={`h-${p.platform}`}>{info.handle}</label>
              <input
                className="input"
                id={`h-${p.platform}`}
                required
                maxLength={200}
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor={`u-${p.platform}`}>Address of the page (optional)</label>
              <input
                className="input"
                id={`u-${p.platform}`}
                placeholder="https://"
                maxLength={300}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            {p.paid ? (
              <div className="field">
                <label htmlFor={`a-${p.platform}`}>Your ad account (name or number)</label>
                <input
                  className="input"
                  id={`a-${p.platform}`}
                  maxLength={200}
                  value={adAccount}
                  onChange={(e) => setAdAccount(e.target.value)}
                />
              </div>
            ) : null}
            {error ? (
              <p className="small" role="alert">
                {error}
              </p>
            ) : null}
            <div className="row">
              <button className="btn sm primary" type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save details'}
              </button>
              <button className="btn sm" type="button" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : error ? (
          <p className="small top-gap" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {canEdit && !open ? (
        <div className="nowrap row">
          <button className={`btn sm${p.link ? '' : ' primary'}`} type="button" onClick={() => setOpen(true)}>
            {p.link ? 'Change' : 'Add details'}
          </button>
          {p.link ? (
            <button className="btn sm" type="button" disabled={busy} onClick={() => void run(() => api(accountSavedReply, 'DELETE', base), false)}>
              Remove details
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

// Connect your accounts (docs/mockups/c-connect.html). Nothing is sent to a platform for the customer yet, so this
// records which account is theirs for each platform they bought; removing the details is the disconnect.
export function ConnectAccounts({ brandId }: { brandId: string }) {
  const session = useContext(ShellContext)?.session
  const canEdit =
    session !== undefined &&
    (session.platformOwner || session.memberships.some((m) => m.brandId === brandId && m.role === 'brand_admin'))
  const loaded = useLoad(() => api(accountsReply, 'GET', `/brands/${brandId}/accounts`), `accounts-${brandId}`)
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="your accounts" error={loaded.error} onRetry={loaded.retry} />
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
  const paid = data.platforms.filter((p) => p.paid)
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Connect your accounts</h1>
          <p>
            Tell us which accounts are yours, so the agents prepare the right posts and the ads you set up. You stay
            in control of every account.
          </p>
        </div>
        <div className="actions">
          <Link className="btn primary" href={`/b/${brandId}/content`}>
            Continue
          </Link>
          <span className="phase">Self-serve</span>
        </div>
      </div>
      <div className="cols">
        <div className="stack-l">
          <section className="sec">
            <div className="sec-head">
              <h2>Social accounts</h2>
              <p>For the campaigns you bought</p>
            </div>
            {data.platforms.length === 0 ? (
              <div className="panel pad">
                <p className="sub">
                  You have not bought a campaign yet, so there is nothing to connect.{' '}
                  <Link href={`/b/${brandId}/order`}>Choose services</Link>
                </p>
              </div>
            ) : (
              <div className="panel">
                <ul className="list">
                  {data.platforms.map((p) => (
                    <Row
                      key={p.platform}
                      brandId={brandId}
                      p={p}
                      canEdit={canEdit}
                      onChanged={loaded.refresh}
                    />
                  ))}
                </ul>
              </div>
            )}
          </section>
          {paid.length > 0 ? (
            <section className="sec">
              <div className="sec-head">
                <h2>Ad accounts and your monthly cap</h2>
                <p>You pay the platform directly. The cap stops the spending.</p>
              </div>
              <div className="panel pad stack">
                {paid.map((p) => (
                  <div className="row wrap gap10 between" key={p.platform}>
                    <span>
                      <b>{NAMES[p.platform].name}</b>
                      <span className="small sub"> {p.link?.adAccount ?? 'No ad account added yet'}</span>
                    </span>
                    <span>
                      Monthly cap <b>{p.adCapInr !== null ? formatRupees(String(p.adCapInr * 1_000_000)) : 'not set'}</b>
                    </span>
                  </div>
                ))}
                <p className="small sub">
                  The cap is the one you set when you ordered. An agent cannot start an ad until you approve it, and it
                  cannot go past the cap. Reaching the cap stops the ads and asks you.
                </p>
              </div>
            </section>
          ) : null}
          <section className="sec">
            <div className="sec-head">
              <h2>Your website (optional)</h2>
              <p>Makes the SEO report more exact</p>
            </div>
            <div className="panel">
              <ul className="list">
                <li className="acct">
                  <div className="acct-main">
                    <div className="row wrap gap10">
                      <b>Google Search Console</b>
                      <span className="tag plain">Coming later</span>
                    </div>
                    <div className="small sub top-gap">Shows the searches that really bring people to your site.</div>
                  </div>
                </li>
                <li className="acct">
                  <div className="acct-main">
                    <div className="row wrap gap10">
                      <b>Google Analytics</b>
                      <span className="tag plain">Coming later</span>
                    </div>
                    <div className="small sub top-gap">Shows what visitors do once they arrive.</div>
                  </div>
                </li>
              </ul>
            </div>
          </section>
        </div>
        <aside className="panel pad sticky" aria-label="What we can and cannot do">
          <h2 className="head-17">What we can and cannot do</h2>
          <ul className="stack aside-list">
            <li>
              <span className="tag ok plain">Can</span> Prepare posts and ads for the accounts you list here, and
              publish only after you approve that exact version.
            </li>
            <li>
              <span className="tag danger plain">Cannot</span> Change your account settings, followers or passwords.
            </li>
            <li>
              <span className="tag danger plain">Cannot</span> Spend beyond the cap you set.
            </li>
            <li>
              <span className="tag info plain">You</span> Remove any account’s details at any time.
            </li>
          </ul>
          <p className="small sub gap-text">
            For now nothing is sent to Instagram, Facebook, LinkedIn or Google for you: you approve a post, then post
            it by hand with one tap. Automatic posting comes when each platform approves our app. We never ask for
            your password.
          </p>
        </aside>
      </div>
    </main>
  )
}
