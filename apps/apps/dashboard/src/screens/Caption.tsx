'use client'
import { useId, useState } from 'react'

// A caption as written. A long one is shown in its first lines, with "Read the whole caption" under it; the whole
// text stays on the page (it is only clipped by style), so what is approved is always the text in the page.
const LONG = 140

export const isLongCaption = (text: string): boolean => text.length > LONG || text.split('\n').length > 3

export function Caption({ text, className }: { text: string; className: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const long = isLongCaption(text)
  return (
    <>
      <p id={id} className={long && !open ? `${className} clamped` : className}>
        {text}
      </p>
      {long ? (
        <button
          type="button"
          className="btn sm ghost caption-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((now) => !now)}
        >
          {open ? 'Show less' : 'Read the whole caption'}
        </button>
      ) : null}
    </>
  )
}
