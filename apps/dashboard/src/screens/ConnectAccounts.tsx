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

const NAMES: Record<Platform['platform'], { name: string; short: string; what: string; handle: string }> = {
  meta: {
    name: 'Instagram and Facebook (Meta)',
    short: 'Meta',
    what: 'Your Instagram account and your Facebook page.',
    handle: 'Your Instagram handle and Facebook page',
  },
  google: {
    name: 'Google and YouTube',
    short: 'Google',
    what: 'Your YouTube channel and your Google Ads account.',
    handle: 'Your YouTube channel',
  },
  linkedin: {
    name: 'LinkedIn',
    short: 'LinkedIn',
    what: 'Your company page, so we can prepare posts for it.',
    handle: 'Your LinkedIn company page',
  },
  x: { name: 'X (Twitter)', short: 'X', what: 'Your X account.', handle: 'Your X handle' },
}

function words(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return 'Only the business admin can change account details.'
    if (error.code === 'not_bought') return 'This platform is not part of your order.'
    if (error.code === 'invalid_request') return 'Check the details: the address must start with https://'
  }
  return 'The details were not saved. Try again in a moment.'
}

// The monthly ad cap for one platform: shown as it stands, changed with one field and a Save.
function CapEditor({
  brandId,
  platform,
  cap,
  canEdit,
  onChanged,
}: {
  brandId: string
  platform: Platform['platform']
  cap: number | null
  canEdit: boolean
  onChanged: () => Promise<void>
}) {
  const [value, setValue] = useState(cap === null ? '' : String(cap))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const next = Number(value.replace(/[^\d]/g, ''))
  const changed = value.trim() !== '' && Number.isFinite(next) && next !== cap
  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      await api(accountSavedReply, 'PUT', `/brands/${brandId}/accounts/${platform}/cap`, { adCapInr: next })
      await onChanged()
      setMessage('Saved.')
    } catch (e) {
      setMessage(words(e))
    } finally {
      setBusy(false)
    }
  }
  if (!canEdit) {
    return (
      <span>
        Monthly cap <b>{cap !== null ? formatRupees(String(cap * 1_000_000)) : 'not set'}</b>
      </span>
    )
  }
  return (
    <span className="row wrap gap10">
      <label htmlFor={`cap-${platform}`}>Monthly cap (₹)</label>
      <input
        className="input"
        id={`cap-${platform}`}
        inputMode="numeric"
        style={{ width: '9rem' }}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button className="btn sm" type="button" disabled={busy || !changed} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save cap'}
      </button>
      {message ? (
        <span className="small sub" role="status">
          {message}
        </span>
      ) : null}
    </span>
  )
}

const putBody = (platform: Platform['platform']) => `/accounts/${platform}`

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
  const base = `/brands/${brandId}${putBody(p.platform)}`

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
  const useGvcc = () => void run(() => api(accountSavedReply, 'PUT', base, { mode: 'gvcc' }), true)
  const saveOwn = (event: React.FormEvent) => {
    event.preventDefault()
    void run(
      () =>
        api(accountSavedReply, 'PUT', base, {
          mode: 'own',
          handle,
          url: url.trim() === '' ? null : url.trim(),
          adAccount: adAccount.trim() === '' ? null : adAccount.trim(),
        }),
      true,
    )
  }

  const link = p.link
  const tag = !link
    ? ['warn', 'Not chosen']
    : link.mode === 'gvcc'
      ? ['ok', 'GVCC account']
      : ['ok', 'Your account']
  const line = !link
    ? `${info.what} Needed before work on ${info.short} starts.`
    : link.mode === 'gvcc'
      ? `We use GVCC’s ${info.short} account for you. There is nothing to set up.`
      : `${link.handle ?? ''}${link.url ? ` · ${link.url}` : ''}. Added ${new Date(link.addedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.`

  return (
    <li className="acct">
      <div className="acct-main">
        <div className="row wrap gap10">
          <b>{info.name}</b>
          <span className={`tag ${tag[0]}`}>{tag[1]}</span>
        </div>
        <div className="small sub top-gap">{line}</div>
        {open ? (
          <form className="stack top-gap-l" onSubmit={saveOwn}>
            <p className="small sub">
              Give the account you want us to work on. When automatic posting is switched on we will ask you
              to approve access from the platform itself; we never ask for your password.
            </p>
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
          {link?.mode !== 'gvcc' ? (
            <button className="btn sm primary" type="button" disabled={busy} onClick={useGvcc}>
              Use GVCC’s account
            </button>
          ) : null}
          <button className="btn sm" type="button" onClick={() => setOpen(true)}>
            {link?.mode === 'own' ? 'Change' : 'Use my own account'}
          </button>
          {link ? (
            <button
              className="btn sm"
              type="button"
              disabled={busy}
              onClick={() => void run(() => api(accountSavedReply, 'DELETE', base), false)}
            >
              Remove
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

// One row per platform bought, with the one-tap "GVCC's accounts for all". Used here and as part 6 of the
// questionnaire; `refresh` runs after every change.
export function AccountChoices({
  brandId,
  platforms,
  canEdit,
  refresh,
}: {
  brandId: string
  platforms: Platform[]
  canEdit: boolean
  refresh: () => Promise<void>
}) {
  const [all, setAll] = useState<'idle' | 'busy' | 'failed'>('idle')
  const undecided = platforms.filter((p) => p.link === null)
  async function gvccForAll() {
    setAll('busy')
    try {
      for (const p of undecided) {
        await api(accountSavedReply, 'PUT', `/brands/${brandId}${putBody(p.platform)}`, { mode: 'gvcc' })
      }
      await refresh()
      setAll('idle')
    } catch {
      setAll('failed')
    }
  }
  return (
    <>
      {canEdit && undecided.length > 0 ? (
        <div className="panel pad row wrap between top-gap-l">
          <span>
            <b>Not sure? Use GVCC’s accounts for everything.</b>
            <span className="small sub"> One tap, and you can still change any of them later.</span>
          </span>
          <button
            className="btn primary"
            type="button"
            disabled={all === 'busy'}
            onClick={() => void gvccForAll()}
          >
            {all === 'busy' ? 'Saving…' : 'Use GVCC’s accounts for all'}
          </button>
        </div>
      ) : null}
      {all === 'failed' ? (
        <p className="small" role="alert">
          Not everything was saved. Try again in a moment.
        </p>
      ) : null}
      <div className="panel">
        <ul className="list">
          {platforms.map((p) => (
            <Row
              key={`${p.platform}-${p.link?.mode ?? 'none'}-${p.link?.addedAt ?? ''}`}
              brandId={brandId}
              p={p}
              canEdit={canEdit}
              onChanged={refresh}
            />
          ))}
        </ul>
      </div>
    </>
  )
}

// The same choices inside the questionnaire (part 6): loads the platforms bought, and tells the questionnaire after
// each change so it can count the part as done.
export function AccountsPart({ brandId, onChanged }: { brandId: string; onChanged: () => Promise<void> }) {
  const session = useContext(ShellContext)?.session
  const canEdit =
    session !== undefined &&
    (session.platformOwner ||
      session.memberships.some((m) => m.brandId === brandId && m.role === 'brand_admin'))
  const loaded = useLoad(
    () => api(accountsReply, 'GET', `/brands/${brandId}/accounts`),
    `accounts-${brandId}`,
  )
  if (loaded.state === 'error')
    return <LoadError what="your accounts" error={loaded.error} onRetry={loaded.retry} />
  if (!loaded.data) return <p className="sub">Loading…</p>
  return (
    <AccountChoices
      brandId={brandId}
      platforms={loaded.data.platforms}
      canEdit={canEdit}
      refresh={async () => {
        await loaded.refresh()
        await onChanged()
      }}
    />
  )
}

// Connect your accounts (docs/mockups/c-connect.html). For each platform the customer bought there is one easy
// choice: use GVCC's own account (a single tap, nothing to give) or give their own account's details. Nothing is
// sent to a platform for the customer yet, so this records the choice; removing it is the disconnect.
export function ConnectAccounts({ brandId }: { brandId: string }) {
  const session = useContext(ShellContext)?.session
  const canEdit =
    session !== undefined &&
    (session.platformOwner ||
      session.memberships.some((m) => m.brandId === brandId && m.role === 'brand_admin'))
  const loaded = useLoad(
    () => api(accountsReply, 'GET', `/brands/${brandId}/accounts`),
    `accounts-${brandId}`,
  )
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
  // Offered in the shop but not on this order (X is not offered yet).
  const missing = (['meta', 'google', 'linkedin'] as const).filter(
    (key) => data.platforms.length > 0 && !data.platforms.some((p) => p.platform === key),
  )

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Connect your accounts</h1>
          <p>
            The easy way: let us use GVCC’s own accounts, with nothing to set up. Or give us your own accounts
            if you want posts to appear there. You can change your mind at any time.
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
              <>
                <AccountChoices
                  brandId={brandId}
                  platforms={data.platforms}
                  canEdit={canEdit}
                  refresh={loaded.refresh}
                />
              </>
            )}
          </section>
          {missing.length > 0 ? (
            <section className="sec">
              <div className="panel">
                <ul className="list">
                  {missing.map((key) => (
                    <li className="acct" key={key}>
                      <div className="acct-main">
                        <div className="row wrap gap10">
                          <b>{NAMES[key].name}</b>
                          <span className="tag plain">Not in your plan</span>
                        </div>
                        <div className="small sub top-gap">
                          Not bought. Add it from Order a service when you want it.
                        </div>
                      </div>
                      <Link className="btn sm" href={`/b/${brandId}/order`}>
                        Add
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ) : null}
          {paid.length > 0 ? (
            <section className="sec">
              <div className="sec-head">
                <h2>Ads and your monthly cap</h2>
                <p>The cap stops the spending</p>
              </div>
              <div className="panel pad stack">
                {paid.map((p) => (
                  <div className="row wrap gap10 between" key={p.platform}>
                    <span>
                      <b>{NAMES[p.platform].name}</b>
                      <span className="small sub">
                        {' '}
                        {p.link?.mode === 'gvcc'
                          ? 'Ads run from GVCC’s ad account'
                          : p.link?.adAccount
                            ? `Ads run from your ad account, ${p.link.adAccount}`
                            : p.link
                              ? 'No ad account added yet. Choose Change above and add it, or use GVCC’s account.'
                              : 'Choose GVCC’s account or your own above, and the ads follow it.'}
                      </span>
                    </span>
                    <CapEditor
                      key={`${p.platform}-${p.adCapInr}`}
                      brandId={brandId}
                      platform={p.platform}
                      cap={p.adCapInr}
                      canEdit={canEdit}
                      onChanged={async () => {
                        await loaded.refresh()
                      }}
                    />
                  </div>
                ))}
                <p className="small sub">
                  You set the cap when you ordered, and you can change it here. An agent cannot start an ad
                  until you approve it, and it cannot go past the cap. Reaching the cap stops the ads and asks
                  you.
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
                    <div className="small sub top-gap">
                      Shows the searches that really bring people to your site.
                    </div>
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
              <span className="tag ok plain">Can</span> Prepare posts and ads for the accounts you choose
              here, and publish only after you approve that exact version.
            </li>
            <li>
              <span className="tag ok plain">Can</span> Read how your posts and ads performed, to report on
              them.
            </li>
            <li>
              <span className="tag danger plain">Cannot</span> Change your account settings, followers or
              passwords.
            </li>
            <li>
              <span className="tag danger plain">Cannot</span> Spend beyond the cap you set.
            </li>
            <li>
              <span className="tag info plain">You</span> Switch between GVCC’s account and your own, or
              remove a choice, at any time. Publishing to that account stops at once.
            </li>
          </ul>
          <p className="small sub gap-text">
            For now nothing is sent to Instagram, Facebook, LinkedIn or Google for you: you approve a post,
            then it is posted by hand with one tap. Automatic posting comes when each platform approves our
            app. We never ask for your password.
          </p>
        </aside>
      </div>
    </main>
  )
}
