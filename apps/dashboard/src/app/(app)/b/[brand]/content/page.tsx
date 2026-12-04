'use client'
import { useParams } from 'next/navigation'
import { ContentScreen } from '../../../../../screens/Content'

export default function ContentPage() {
  const { brand } = useParams<{ brand: string }>()
  return <ContentScreen brandId={brand} />
}
