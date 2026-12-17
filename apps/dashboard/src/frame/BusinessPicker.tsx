'use client'
import { useEffect, useRef, useState } from 'react'
import type { z } from 'zod'
import type { brandSummary } from '../api/schemas'

export type BrandSummary = z.infer<typeof brandSummary>

// The first letters of the first two words: the mark beside a business name.
export function initialsOf(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
  return /[A-Z0-9]/i.test(letters) ? letters : '?'
}

function Face(props: { name: string; label: string }) {
  return (
    <>
      <span className="mark">{initialsOf(props.name)}</span>
      <span>
        <small>{props.label}</small>
        <strong>{props.name}</strong>
      </span>
    </>
  )
}

// The business (or brand) the person is working in, at the top of the side menu. A person with one is shown it;
// the platform owner and anyone with two or more can open the list and switch (or go to the list of all).
export function BusinessPicker(props: {
  currentId: string
  currentName: string
  brands: BrandSummary[] | null
  label: string
  // The label of the last entry, which opens the list of all; null leaves it out.
  allLabel?: string | null
  // Other things to start from, shown under the brands (the platform owner adds a business or checks a website).
  actions?: Array<{ label: string; onChoose: () => void }>
  onSwitch?: (target: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('click', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('click', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  if (!props.brands) {
    return (
      <div className="brandpick" style={{ cursor: 'default' }}>
        <Face name={props.currentName} label={props.label} />
      </div>
    )
  }
  const choose = (target: string | null) => {
    setOpen(false)
    props.onSwitch?.(target)
  }
  return (
    <div className="bizwrap" ref={wrap}>
      <button
        className="brandpick"
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((now) => !now)}
      >
        <Face name={props.currentName} label={props.label} />
        <span className="chev" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <div className="bizmenu" role="menu">
          <div className="small sub" style={{ padding: '6px 10px' }}>
            Switch {props.label.toLowerCase().replace(/^your /, '')}
          </div>
          {props.brands.map((brand) => (
            <button
              key={brand.id}
              type="button"
              role="menuitem"
              aria-current={brand.id === props.currentId ? 'true' : undefined}
              onClick={() => choose(brand.id)}
            >
              <span className="mark">{initialsOf(brand.name)}</span>
              <span>{brand.name}</span>
            </button>
          ))}
          {props.actions?.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                action.onChoose()
              }}
            >
              {action.label}
            </button>
          ))}
          {props.allLabel === null ? null : (
            <button type="button" role="menuitem" onClick={() => choose(null)}>
              {props.allLabel ?? 'All brands'}
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}
