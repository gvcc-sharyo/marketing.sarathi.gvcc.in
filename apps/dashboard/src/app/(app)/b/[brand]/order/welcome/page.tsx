'use client'
import { useParams } from 'next/navigation'
import { Welcome } from '../../../../../../screens/order/Welcome'

export default function WelcomePage() {
  const { brand } = useParams<{ brand: string }>()
  return <Welcome brandId={brand} />
}
