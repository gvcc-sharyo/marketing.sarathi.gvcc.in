import type { z } from 'zod'
import type { brandSummary } from '../api/schemas'

export type BrandSummary = z.infer<typeof brandSummary>

// Only the platform owner gets this; everyone else is fixed to their brand.
export function BrandSwitcher(props: {
  brands: BrandSummary[]
  currentId: string
  onSwitch: (target: string | null) => void
  allLabel?: string
  label?: string
}) {
  const label = props.label ?? 'Brand'
  return (
    <label className="brandswitch">
      <span className="tiny muted">{label}</span>
      {/* The visible label is hidden at 640 px and below, so the select names itself. */}
      <select
        className="input"
        aria-label={label}
        value={props.currentId}
        onChange={(event) => props.onSwitch(event.target.value === '' ? null : event.target.value)}
      >
        <option value="">{props.allLabel ?? 'All brands'}</option>
        {props.brands.map((brand) => (
          <option key={brand.id} value={brand.id}>
            {brand.name}
          </option>
        ))}
      </select>
    </label>
  )
}
