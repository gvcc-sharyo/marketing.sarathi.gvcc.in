'use client'
import { useParams } from 'next/navigation'
import { MonthlyReport } from '../../../../../../screens/MonthlyReport'

export default function MonthlyReportPage() {
  const { brand } = useParams<{ brand: string }>()
  return <MonthlyReport brandId={brand} />
}
