'use client'
import { api } from '../api/client'
import { companyReply } from '../api/schemas'
import { useLoad } from '../api/use-load'

// The company's legal name and address as on its tax invoices, read from the server's settings so that neither is
// written into the code. Unset, or a failed read: nothing is shown and the page still works.
export function CompanyDetails() {
  const loaded = useLoad(() => api(companyReply, 'GET', '/company'), 'company')
  if (loaded.state !== 'ready' || !loaded.data.legalName) return null
  return (
    <address>
      <b>{loaded.data.legalName}</b>
      {loaded.data.addressLines.map((line) => (
        <span key={line}>
          <br />
          {line}
        </span>
      ))}
    </address>
  )
}
