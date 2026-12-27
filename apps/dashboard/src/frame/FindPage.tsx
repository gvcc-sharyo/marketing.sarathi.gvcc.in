'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'

export interface PageLink {
  label: string
  href: string
}

export const NO_MATCH = 'No page matches'

// The pages whose name holds what was typed, in menu order; everything when nothing is typed.
export function matchPages(pages: readonly PageLink[], query: string): PageLink[] {
  const wanted = query.trim().toLowerCase()
  if (wanted === '') return [...pages]
  return pages.filter((p) => p.label.toLowerCase().includes(wanted))
}

// "Find a page" in the customer's top bar: it searches only the names of the pages this person's menu already shows
// (never the business's own posts or data), and goes to the one chosen. A combobox: arrows move, Enter goes, Escape
// closes the list (and clears what was typed when it is already closed).
export function FindPage({ pages }: { pages: readonly PageLink[] }) {
  const router = useRouter()
  const id = useId()
  const listId = `${id}-list`
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const wrap = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const found = matchPages(pages, query)
  const current = found.length > 0 ? Math.min(active, found.length - 1) : -1

  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('click', away)
    return () => document.removeEventListener('click', away)
  }, [open])

  const go = (page: PageLink) => {
    setOpen(false)
    setQuery('')
    setActive(0)
    input.current?.blur()
    router.push(page.href)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      if (found.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((current + step + found.length) % found.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const chosen = found[current]
      if (open && chosen) go(chosen)
      else setOpen(true)
    } else if (event.key === 'Escape') {
      if (open) setOpen(false)
      else setQuery('')
    }
  }

  const optionId = (index: number) => `${id}-opt-${index}`
  return (
    <div className="findpage" ref={wrap}>
      <input
        ref={input}
        className="input"
        type="search"
        role="combobox"
        aria-label="Find a page"
        placeholder="Find a page"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && current >= 0 ? optionId(current) : undefined}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setActive(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {open ? (
        <ul className="findpage-list" id={listId} role="listbox" aria-label="Pages">
          {found.length === 0 ? (
            <li className="findpage-none" role="presentation">
              {NO_MATCH}
            </li>
          ) : (
            found.map((page, index) => (
              <li
                key={page.href}
                id={optionId(index)}
                role="option"
                aria-selected={index === current}
                // Keeps the focus in the box so the click is not lost to a blur first.
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(page)}
              >
                {page.label}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  )
}
