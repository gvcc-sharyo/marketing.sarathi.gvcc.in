'use client'
import { useEffect, useRef } from 'react'
import { SessionSupportContact } from './SupportContact'

// "How this works", in plain words, from the Help button in the top bar (docs/mockups/assets/app.js addHelp).
const TERMS: Array<[string, string]> = [
  ['SEO', 'Search engine optimisation: getting your website found on Google and Bing when people search.'],
  [
    'AEO',
    'Answer engine optimisation: making your pages the answer that Google and voice assistants show directly.',
  ],
  [
    'GEO',
    'Generative engine optimisation: getting AI assistants such as Claude, ChatGPT and Gemini to name your business. Today we check Claude; others follow.',
  ],
  [
    'AI credit',
    'Money set aside for designs and videos made by AI tools. You approve an estimate before anything is made.',
  ],
  [
    'Ad cap',
    'The most that can be spent on ads on one platform in a month. You pay it to the platform, never to us.',
  ],
  [
    'Checks',
    'Before anything reaches you it is checked for wrong facts, promised results, rights to every picture, and your spend limits.',
  ],
  [
    'Pause and Stop all',
    'Pause holds one agent or service until you resume it. Stop all halts every agent and every ad at once. Your plan and your files are kept.',
  ],
]

export function HelpDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const closeBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    closeBtn.current?.focus()
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [open, onClose])
  return (
    <div
      className={`drawer${open ? ' open' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-h"
      aria-hidden={!open}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="dw">
        <div className="dh">
          <h2 id="help-h">How this works</h2>
          <button type="button" className="btn sm ghost" ref={closeBtn} onClick={onClose}>
            Close
          </button>
        </div>
        <ol className="hsteps">
          <li>
            <b>You choose and pay</b>Pick services, see one price, pay for each month yourself.
          </li>
          <li>
            <b>Agents do the work</b>They read, plan, write and design. Watch each one on Agents.
          </li>
          <li>
            <b>You approve</b>Nothing is posted, bought or made with AI money until you say yes on Approvals.
          </li>
          <li>
            <b>You see results</b>Reports show what your posts and ads brought. Spending shows every rupee.
          </li>
        </ol>
        <h3>Words we use</h3>
        <dl className="gloss">
          {TERMS.map(([term, text]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <h3>Need a person?</h3>
        <p className="small sub">
          <SessionSupportContact />
        </p>
      </div>
    </div>
  )
}
