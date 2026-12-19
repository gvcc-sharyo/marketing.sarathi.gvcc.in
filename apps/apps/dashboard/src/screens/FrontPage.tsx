'use client'
import { api } from '../api/client'
import { brandsReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { useShell } from '../frame/shell-context'
import { AllBrandsScreen } from './AllBrands'
import { Businesses } from './Businesses'

// The front page. The platform owner and people in staff-run brands get the brands list; a customer (a member of
// a self-serve business) gets their businesses.
export function FrontPage() {
  const { session } = useShell()
  const loaded = useLoad(() => api(brandsReply, 'GET', '/brands'), 'front-brands')
  if (loaded.state === 'loading') return <p className="page muted">Loading…</p>
  const customer =
    !session.platformOwner && loaded.state === 'ready' && loaded.data.brands.some((b) => b.selfServe)
  return customer ? <Businesses single /> : <AllBrandsScreen single />
}
