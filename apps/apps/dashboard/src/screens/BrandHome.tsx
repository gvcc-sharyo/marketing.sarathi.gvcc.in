'use client'
import { api } from '../api/client'
import { homeReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { useFrame } from '../frame/frame-context'
import { canSeeDeadLetters } from '../frame/gating'
import { LoadError } from '../frame/LoadError'
import { roleIn } from '../api/session'
import { useShell } from '../frame/shell-context'
import { CustomerHome } from './CustomerHome'
import { HomeBlocks } from './HomeBlocks'

// A customer of a self-serve business sees their own Home; the platform owner and staff-run brands see this one.
export function BrandHome({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const { brand } = useFrame()
  if (brand?.selfServe && roleIn(session, brandId) !== 'owner') return <CustomerHome brandId={brandId} />
  return <StaffHome brandId={brandId} />
}

function StaffHome({ brandId }: { brandId: string }) {
  const { session, reload } = useShell()
  const loaded = useLoad(() => api(homeReply, 'GET', `/brands/${brandId}/home`), brandId)
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Home</h1>
          <p>What waits for you today comes first; results, progress and any problems follow.</p>
        </div>
      </div>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="the home figures" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' ? (
        <HomeBlocks
          brandId={brandId}
          home={loaded.data}
          now={Date.now()}
          canSeeDeadLetters={canSeeDeadLetters(session)}
          isOwner={roleIn(session, brandId) === 'owner'}
          onDecided={() => void reload()}
          holdBelow
        />
      ) : null}
    </main>
  )
}
