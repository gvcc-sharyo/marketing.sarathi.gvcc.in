'use client'
import { useParams } from 'next/navigation'
import { Spending } from '../../../../../screens/Spending'

export default function SpendingPage() {
  const { brand } = useParams<{ brand: string }>()
  return <Spending brandId={brand} />
}
