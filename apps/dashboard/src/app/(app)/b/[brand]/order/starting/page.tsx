'use client'
import { useParams } from 'next/navigation'
import { Starting } from '../../../../../../screens/order/Starting'

export default function StartingPage() {
  const { brand } = useParams<{ brand: string }>()
  return <Starting brandId={brand} />
}
