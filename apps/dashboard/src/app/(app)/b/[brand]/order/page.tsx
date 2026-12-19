'use client'
import { useParams } from 'next/navigation'
import { Shop } from '../../../../../screens/order/Shop'

export default function ShopPage() {
  const { brand } = useParams<{ brand: string }>()
  return <Shop brandId={brand} />
}
