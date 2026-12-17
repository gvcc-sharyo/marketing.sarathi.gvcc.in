import { BrandSwitcher, type BrandSummary } from './BrandSwitcher'
import { StopButton } from './StopButton'

export function TopBar(props: {
  brandId: string
  brandName: string
  userName: string
  brands: BrandSummary[] | null
  canStop: boolean
  selfServe?: boolean
  onSwitch: (target: string | null) => void
  allLabel?: string
  switcherLabel?: string
  onSignOut: () => void
}) {
  return (
    <header className="topbar">
      <div className="where">
        Marketing platform <span>/ {props.brandName}</span>
      </div>
      {props.brands ? (
        <BrandSwitcher
          brands={props.brands}
          currentId={props.brandId}
          onSwitch={props.onSwitch}
          allLabel={props.allLabel}
          label={props.switcherLabel}
        />
      ) : null}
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
