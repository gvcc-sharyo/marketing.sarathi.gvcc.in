'use client'
import { useParams } from 'next/navigation'
import { roleIn } from '../../../../../api/session'
import { useShell } from '../../../../../frame/shell-context'
import { IdeasAndScripts } from '../../../../../screens/IdeasAndScripts'
import { canDecideOn } from '../../../../../screens/item-actions'

// A link such as /ideas?idea=<id> opens that script (the screen only reads what it is given: an id of another
// business simply finds nothing).
const ideaFromAddress = (): string | null =>
  typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('idea')

export default function IdeasPage() {
  const { brand } = useParams<{ brand: string }>()
  const { session } = useShell()
  return (
    <IdeasAndScripts
      brandId={brand}
      canAsk={canDecideOn('social_post', roleIn(session, brand))}
      initialId={ideaFromAddress()}
    />
  )
}
