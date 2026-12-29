'use client'
import { useParams } from 'next/navigation'
import { SearchReportsScreen } from '../../../../../screens/SearchReports'

export default function SearchPage() {
  const { brand } = useParams<{ brand: string }>()
  return <SearchReportsScreen brandId={brand} />
}
