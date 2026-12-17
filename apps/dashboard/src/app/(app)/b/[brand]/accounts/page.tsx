'use client'
import { useParams } from 'next/navigation'
import { ConnectAccounts } from '../../../../../screens/ConnectAccounts'

export default function AccountsPage() {
  const { brand } = useParams<{ brand: string }>()
  return <ConnectAccounts brandId={brand} />
}
