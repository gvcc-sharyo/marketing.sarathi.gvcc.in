'use client'
import { useParams } from 'next/navigation'
import { Checkout } from '../../../../../../screens/order/Checkout'

export default function CheckoutPage() {
  const { brand } = useParams<{ brand: string }>()
  return <Checkout brandId={brand} />
}
