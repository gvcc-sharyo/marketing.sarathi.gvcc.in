'use client'
import { useParams } from 'next/navigation'
import { CustomerQuestionnaire } from '../../../../../../screens/order/CustomerQuestionnaire'

export default function QuestionnairePage() {
  const { brand } = useParams<{ brand: string }>()
  return <CustomerQuestionnaire brandId={brand} />
}
