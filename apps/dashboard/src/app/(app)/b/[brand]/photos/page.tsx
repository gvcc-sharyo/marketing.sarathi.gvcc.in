'use client'
import { useParams } from 'next/navigation'
import { PhotosScreen } from '../../../../../screens/Photos'

export default function PhotosPage() {
  const { brand } = useParams<{ brand: string }>()
  return <PhotosScreen brandId={brand} />
}
