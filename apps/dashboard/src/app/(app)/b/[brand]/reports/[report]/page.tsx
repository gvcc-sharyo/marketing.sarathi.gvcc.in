'use client'
import { useParams } from 'next/navigation'
import { isUuid } from '../../../../../../api/ids'
import { SearchReportScreen } from '../../../../../../screens/SearchReport'

export default function SearchReportPage() {
  const { brand, report } = useParams<{ brand: string; report: string }>()
  if (!isUuid(report)) {
    return (
      <main id="content" className="page">
        <div className="callout warn" role="alert">
          <b>There is nothing at this address.</b>
        </div>
      </main>
    )
  }
  return <SearchReportScreen brandId={brand} reportId={report} />
}
