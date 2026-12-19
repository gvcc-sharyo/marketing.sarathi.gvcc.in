import Link from 'next/link'

// Staff stop from the safety screen; a self-serve customer stops everything from their Agents screen, in their words.
export function StopButton({
  brandId,
  canStop,
  selfServe = false,
}: {
  brandId: string
  canStop: boolean
  selfServe?: boolean
}) {
  if (!canStop) return null
  if (selfServe) {
    return (
      <Link
        className="stopbtn"
        href={`/b/${brandId}/agents#stop`}
        title="Stop every agent now. You confirm first, and you can start again."
      >
        Stop all
      </Link>
    )
  }
  return (
    <Link className="stopbtn" href={`/b/${brandId}/settings/safety`} title="Stop activity for this brand">
      Stop
    </Link>
  )
}
