'use client'
import { useParams } from 'next/navigation'
import { roleIn } from '../../../../../api/session'
import { useShell } from '../../../../../frame/shell-context'
import { ApprovalsScreen } from '../../../../../screens/Inbox'
import { canDecideOn } from '../../../../../screens/item-actions'

export default function InboxPage() {
  const { brand } = useParams<{ brand: string }>()
  const { session } = useShell()
  return <ApprovalsScreen brandId={brand} canApprove={canDecideOn('social_post', roleIn(session, brand))} />
}
