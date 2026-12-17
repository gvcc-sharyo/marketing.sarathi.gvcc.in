'use client'
import { useParams } from 'next/navigation'
import { CalendarScreen } from '../../../../../screens/Calendar'

export default function CalendarPage() {
  const { brand } = useParams<{ brand: string }>()
  return <CalendarScreen brandId={brand} />
}
