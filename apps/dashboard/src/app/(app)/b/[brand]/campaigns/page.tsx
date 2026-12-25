'use client'
import { useParams } from 'next/navigation'
import { Campaigns } from '../../../../../screens/Campaigns'

export default function CampaignsPage() {
  const { brand } = useParams<{ brand: string }>()
  return <Campaigns brandId={brand} />
}
