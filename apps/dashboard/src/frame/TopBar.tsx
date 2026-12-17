import { StopButton } from './StopButton'

export function TopBar(props: {
  brandId: string
  brandName: string
  userName: string
  canStop: boolean
  selfServe?: boolean
  onSignOut: () => void
}) {
  return (
    <header className="topbar">
      <div className="where">
        Marketing platform <span>/ {props.brandName}</span>
      </div>
      <div className="sp" />
      <StopButton brandId={props.brandId} canStop={props.canStop} selfServe={props.selfServe} />
      <div className="userchip">
        <span className="avatar">{props.userName.slice(0, 1).toUpperCase()}</span>
        <span>{props.userName}</span>
      </div>
      <button className="btn sm" type="button" onClick={props.onSignOut}>
        Sign out
      </button>
    </header>
  )
}
