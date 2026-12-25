'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { api } from '../api/client'
import { brandsReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { landingBrand, rememberedBrand } from '../frame/gating'
import { useShell } from '../frame/shell-context'
import { AllBrandsScreen } from './AllBrands'
import { Businesses } from './Businesses'

// The front page. The platform owner goes straight into the brand they were last in (or the first), because the
// brand picker in the side menu already lists them all; a customer (a member of a self-serve business) gets their
// businesses; people in staff-run brands get the brands list.
export function FrontPage() {
  const router = useRouter()
  const { session } = useShell()
  const loaded = useLoad(() => api(brandsReply, 'GET', '/brands'), 'front-brands')
  const target =
    session.platformOwner && loaded.state === 'ready'
      ? landingBrand(loaded.data.brands, rememberedBrand())
      : null
  useEffect(() => {
    if (target) router.replace(`/b/${target}`)
  }, [target, router])
  if (loaded.state === 'loading' || target) return <p className="page muted">Loading…</p>
  const customer =
    !session.platformOwner && loaded.state === 'ready' && loaded.data.brands.some((b) => b.selfServe)
  return customer ? <Businesses single /> : <AllBrandsScreen single />
}
