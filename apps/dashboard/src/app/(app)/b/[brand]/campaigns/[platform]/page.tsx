'use client'
import { useParams } from 'next/navigation'
import { CampaignDetail } from '../../../../../../screens/CampaignDetail'

export default function CampaignDetailPage() {
  const { brand, platform } = useParams<{ brand: string; platform: string }>()
  return <CampaignDetail brandId={brand} platform={platform} />
}
