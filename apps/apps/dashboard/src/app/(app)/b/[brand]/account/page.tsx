'use client'
import { useParams } from 'next/navigation'
import { Account } from '../../../../../screens/Account'

export default function AccountPage() {
  const { brand } = useParams<{ brand: string }>()
  return <Account brandId={brand} />
}
