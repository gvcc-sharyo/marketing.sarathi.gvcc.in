import { SLOT_STATES, channelName } from './content-words'

interface MonthSlot {
  id: string
  day: string
  channel: string
  state: string
}

const KEY_STATES = ['planned', 'in_production', 'awaiting_approval', 'approved', 'posted', 'stopped']

export function ColourKey() {
  return (
    <div className="legend mt-4" aria-label="Colour key">
      {KEY_STATES.map((state) => (
        <span key={state} className={`tag ${SLOT_STATES[state]!.tone}`}>
          {SLOT_STATES[state]!.label}
        </span>
      ))}
    </div>
  )
}

// This month's posts in three figures. Stopped and refused posts are not counted as planned.
export function MonthTotals({ slots, month }: { slots: MonthSlot[]; month: string }) {
  const mine = slots.filter((s) => s.day.startsWith(month) && s.state !== 'stopped' && s.state !== 'rejected')
  const cards: Array<[string, string]> = [
    ['Planned', `${mine.length} ${mine.length === 1 ? 'post' : 'posts'}`],
    ['Posted so far', String(mine.filter((s) => s.state === 'posted').length)],
    ['Waiting for you', String(mine.filter((s) => s.state === 'awaiting_approval').length)],
  ]
  return (
    <section className="sec" aria-labelledby="h-month-totals">
      <div className="sec-head">
        <h2 id="h-month-totals">This month</h2>
      </div>
      <div className="kpi-row">
        {cards.map(([label, value]) => (
          <div key={label} className="panel">
            <div className="small sub">{label}</div>
            <div className="v">{value}</div>
          </div>
        ))}
      </div>
    </section>
  )
}

const asDate = (day: string): Date => new Date(`${day}T00:00:00Z`)
const monthTitle = (month: string): string =>
  asDate(`${month}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

const shiftMonth = (month: string, by: number): string => {
  const date = asDate(`${month}-01`)
  date.setUTCMonth(date.getUTCMonth() + by)
  return date.toISOString().slice(0, 7)
}

// A month at a glance. Choosing a day opens its week, where posts are opened, moved and stopped.
export function MonthView(props: {
  month: string
  slots: MonthSlot[]
  onMonth: (month: string) => void
  onDay: (day: string) => void
}) {
  const { month } = props
  const last = asDate(`${shiftMonth(month, 1)}-01`)
  last.setUTCDate(0)
  const days = Array.from(
    { length: last.getUTCDate() },
    (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`,
  )
  // Empty cells so that the first day sits under its weekday; Monday comes first.
  const blanks = (asDate(`${month}-01`).getUTCDay() + 6) % 7
  return (
    <>
      <div className="cal-nav">
        <button className="btn" type="button" onClick={() => props.onMonth(shiftMonth(month, -1))}>
          Previous month
        </button>
        <button className="btn" type="button" onClick={() => props.onMonth(shiftMonth(month, 1))}>
          Next month
        </button>
        <h2 className="h3 cal-week-name">{monthTitle(month)}</h2>
      </div>
      <div className="cal-week cal-month">
        {Array.from({ length: blanks }, (_, i) => (
          <div key={`blank-${i}`} className="cal-blank" aria-hidden="true" />
        ))}
        {days.map((day) => {
          const slots = props.slots.filter((s) => s.day === day)
          return (
            <section key={day} className={`panel cal-day${slots.length ? '' : ' empty-day'}`} data-day={day}>
              <button className="btn ghost sm" type="button" onClick={() => props.onDay(day)}>
                {asDate(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}
              </button>
              {slots.map((slot) => {
                const state = SLOT_STATES[slot.state] ?? { label: slot.state, tone: '' }
                return (
                  <div key={slot.id} className="small">
                    {channelName(slot.channel)}
                    <span className={`tag ${state.tone}`}>{state.label}</span>
                  </div>
                )
              })}
            </section>
          )
        })}
      </div>
    </>
  )
}
