'use client'
import { useParams } from 'next/navigation'
import { ContentSource } from '../../../../../../screens/order/ContentSource'

export default function ContentSourcePage() {
  const { brand } = useParams<{ brand: string }>()
  return <ContentSource brandId={brand} />
}
