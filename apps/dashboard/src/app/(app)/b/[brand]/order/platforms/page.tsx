'use client'
import { useParams } from 'next/navigation'
import { Platforms } from '../../../../../../screens/order/Platforms'

export default function PlatformsPage() {
  const { brand } = useParams<{ brand: string }>()
  return <Platforms brandId={brand} />
}
