'use client'
import { useParams } from 'next/navigation'
import { TopUp } from '../../../../../../screens/TopUp'

export default function TopUpPage() {
  const { brand } = useParams<{ brand: string }>()
  return <TopUp brandId={brand} />
}
