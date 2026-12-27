'use client'
import type { BillingDraft, GstState } from './gst'

// What a tax invoice needs from the customer: the state (required, the place of supply) and, if they have them, the
// GSTIN, the legal name and a billing address. Used on the pay screen and on Account for an older order.
export function BillingFields({
  idPrefix,
  states,
  value,
  onChange,
}: {
  idPrefix: string
  states: GstState[]
  value: BillingDraft
  onChange: (next: BillingDraft) => void
}) {
  const set = (key: keyof BillingDraft) => (e: { target: { value: string } }) =>
    onChange({ ...value, [key]: e.target.value })
  return (
    <div className="grid2">
      <div className="field">
        <label htmlFor={`${idPrefix}-state`}>Your state</label>
        <select
          id={`${idPrefix}-state`}
          className="input"
          value={value.stateCode}
          onChange={set('stateCode')}
          required
        >
          <option value="">Choose your state</option>
          {states.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </select>
        <span className="hint">Where your business is. It decides the GST on your invoice.</span>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-gstin`}>GSTIN (optional)</label>
        <input
          id={`${idPrefix}-gstin`}
          className="input"
          value={value.gstin}
          onChange={set('gstin')}
          maxLength={20}
          autoComplete="off"
          spellCheck={false}
        />
        <span className="hint">Add it to claim the GST back.</span>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-name`}>Name on the invoice (optional)</label>
        <input
          id={`${idPrefix}-name`}
          className="input"
          value={value.legalName}
          onChange={set('legalName')}
          maxLength={200}
          autoComplete="organization"
        />
        <span className="hint">Your registered business name. Blank uses your business name.</span>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-address`}>Billing address (optional)</label>
        <input
          id={`${idPrefix}-address`}
          className="input"
          value={value.address}
          onChange={set('address')}
          maxLength={500}
          autoComplete="street-address"
        />
      </div>
    </div>
  )
}
