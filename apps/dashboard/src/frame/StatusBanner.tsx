import Link from 'next/link'
import type { z } from 'zod'
import type { statusReply } from '../api/schemas'
import { customerAgent } from '../screens/customer-agent-words'

export type Status = z.infer<typeof statusReply>

// What the kill switch holds, in words that match its scope: the whole brand, or only some channels and agents.
function killMessage(brandName: string, scopes: Status['killSwitch']['scopes']): React.ReactNode {
  if (scopes.length === 0 || scopes.some((s) => s.scope === 'brand')) {
    return (
      <>
        <b>Kill switch is on for {brandName}.</b> Waiting work is held and nothing is being sent.
      </>
    )
  }
  const channels = scopes.filter((s) => s.scope === 'channel').map((s) => s.target ?? 'a channel')
  const agents = scopes.filter((s) => s.scope === 'agent').map((s) => s.target ?? 'an agent')
  const parts = [
    channels.length > 0 ? `${channels.length === 1 ? 'channel' : 'channels'} ${channels.join(', ')}` : null,
    agents.length > 0 ? `${agents.length === 1 ? 'agent' : 'agents'} ${agents.join(', ')}` : null,
  ].filter((part) => part !== null)
  return (
    <>
      <b>
        Kill switch is on for {parts.join(' and ')} in {brandName}.
      </b>{' '}
      Work for those is held. Other work continues.
    </>
  )
}

// The coloured bars across the top of every brand screen: kill switch (red), shadow mode and overdue
// approvals (amber). "Later" on the pop-up never removes the overdue bar; only a decision does.
export function StatusBanner(props: {
  brandId: string
  brandName: string
  status: Status | null
  overdueCount: number
  // A self-serve customer reads plain words, not the kill switch's.
  selfServe?: boolean
}) {
  const { brandId, brandName, status, overdueCount, selfServe } = props
  const bars: React.ReactNode[] = []
  if (status?.killSwitch.active && selfServe) {
    const scopes = status.killSwitch.scopes
    const all = scopes.length === 0 || scopes.some((s) => s.scope === 'brand')
    const agents = scopes
      .filter((s) => s.scope === 'agent')
      .map((s) => customerAgent(s.target ?? '')?.name ?? 'an agent')
    bars.push(
      <div className="banner danger" role="alert" key="kill">
        <span>
          {all ? (
            <>
              <b>You stopped everything.</b> Nothing is being worked on or published. Your plan and your data
              are kept.
            </>
          ) : (
            <>
              <b>You paused the {[...new Set(agents)].join(' and the ')}.</b> Other work continues.
            </>
          )}
        </span>
        <Link href={`/b/${brandId}/agents`}>{all ? 'Start again' : 'See your agents'}</Link>
      </div>,
    )
  } else if (status?.killSwitch.active) {
    bars.push(
      <div className="banner danger" role="alert" key="kill">
        <span>{killMessage(brandName, status.killSwitch.scopes)}</span>
        <Link href={`/b/${brandId}/settings/safety`}>Review and release</Link>
      </div>,
    )
  }
  if (status?.shadowMode && !selfServe) {
    bars.push(
      <div className="banner warn" key="shadow">
        <b>Shadow mode is on.</b> Everything is produced and approved as usual, and nothing is published.
        <Link href={`/b/${brandId}/settings/safety`}>Settings</Link>
      </div>,
    )
  }
  if (overdueCount > 0) {
    bars.push(
      <div className="banner warn" key="overdue">
        <b>
          {overdueCount} {overdueCount === 1 ? 'item' : 'items'} overdue for approval
        </b>
        <span>They stay unapproved and unpublished until someone decides.</span>
        <Link href={`/b/${brandId}/inbox?filter=overdue`}>Review overdue items</Link>
      </div>,
    )
  }
  if (bars.length === 0) return null
  return <div className="banners">{bars}</div>
}
