'use client'
import { useParams } from 'next/navigation'
import { useFrame } from '../../../../../frame/frame-context'
import { AgentsScreen } from '../../../../../screens/Agents'
import { CustomerAgents } from '../../../../../screens/CustomerAgents'
import { useShell } from '../../../../../frame/shell-context'
import { roleIn } from '../../../../../api/session'

export default function AgentsPage() {
  const { brand } = useParams<{ brand: string }>()
  const { brand: frameBrand } = useFrame()
  const { session } = useShell()
  if (frameBrand?.selfServe && roleIn(session, brand) !== 'owner') return <CustomerAgents brandId={brand} />
  return <AgentsScreen brandId={brand} />
}
