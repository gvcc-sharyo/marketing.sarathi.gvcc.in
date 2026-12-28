'use client'
import type { BillingDraft, GstState } from './gst'

// What a tax invoice needs from the customer: the state (required, the place of supply) and, if they have them, the
// GSTIN, the legal name and a billing address; a Special Economic Zone customer says so. Used on the pay screen
// and on Account for an older order.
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
  const set = (key: Exclude<keyof BillingDraft, 'sez'>) => (e: { target: { value: string } }) =>
    onChange({ ...value, [key]: e.target.value })
  // A tax invoice to a GST-registered buyer must show their registered name and address.
  const registered = value.sez || value.gstin.trim() !== ''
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
        <label htmlFor={`${idPrefix}-gstin`}>GSTIN{value.sez ? '' : ' (optional)'}</label>
        <input
          id={`${idPrefix}-gstin`}
          className="input"
          value={value.gstin}
          onChange={set('gstin')}
          maxLength={20}
          required={value.sez}
          autoComplete="off"
          spellCheck={false}
        />
        <span className="hint">Add it to claim the GST back.</span>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-name`}>Name on the invoice{registered ? '' : ' (optional)'}</label>
        <input
          id={`${idPrefix}-name`}
          className="input"
          value={value.legalName}
          onChange={set('legalName')}
          maxLength={200}
          required={registered}
          autoComplete="organization"
        />
        <span className="hint">In English letters. Without a GSTIN, blank uses your business name.</span>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-address`}>Billing address{registered ? '' : ' (optional)'}</label>
        <input
          id={`${idPrefix}-address`}
          className="input"
          value={value.address}
          onChange={set('address')}
          maxLength={500}
          required={registered}
          autoComplete="street-address"
        />
      </div>
      <div className="checks">
        <label htmlFor={`${idPrefix}-sez`}>
          <input
            id={`${idPrefix}-sez`}
            type="checkbox"
            checked={value.sez}
            onChange={(e) => onChange({ ...value, sez: e.target.checked })}
          />
          <span>
            We are a Special Economic Zone (SEZ) unit or developer, buying this for our authorised operations.
          </span>
        </label>
      </div>
    </div>
  )
}
