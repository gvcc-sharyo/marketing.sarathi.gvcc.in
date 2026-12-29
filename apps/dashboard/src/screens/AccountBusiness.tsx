'use client'
import Link from 'next/link'
import { api } from '../api/client'
import { shopReply } from '../api/schemas'
import { useLoad } from '../api/use-load'

// The business these invoices are for. Its name and website come from the business; the GSTIN and billing name are
// entered at each payment and printed on that invoice, so they are not kept here as a setting.
export function AccountBusiness({ brandId }: { brandId: string }) {
  const loaded = useLoad(
    () => api(shopReply, 'GET', `/brands/${brandId}/shop`),
    `account-business-${brandId}`,
  )
  if (loaded.state !== 'ready' || !loaded.data) return null
  const { brandName, siteUrl } = loaded.data
  return (
    <section className="sec" aria-labelledby="h-business">
      <div className="sec-head">
        <h2 id="h-business">Your business</h2>
      </div>
      <dl className="kv">
        <dt>Name</dt>
        <dd>{brandName}</dd>
        <dt>Website</dt>
        <dd>{siteUrl ?? 'Not given'}</dd>
        <dt>GSTIN</dt>
        <dd>You enter it when you pay, and it is printed on that invoice.</dd>
      </dl>
      <p className="top-gap">
        <Link href="/businesses">All your businesses</Link>
      </p>
    </section>
  )
}
