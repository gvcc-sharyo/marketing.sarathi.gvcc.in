'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { FindPage, type PageLink } from './FindPage'
import { HelpDrawer } from './HelpDrawer'
import { StopButton } from './StopButton'

const BELL = 'M6 17V11a6 6 0 0112 0v6l2 2H4z M10 21h4'

// The top bar of a brand screen. A customer's reads "Business / Screen" and has Help, a bell with the number of posts
// waiting for them, and a menu on their name; staff keep the plain bar.
export function TopBar(props: {
  brandId: string
  brandName: string
  userName: string
  canStop: boolean
  selfServe?: boolean
  // The screen's name, after the business (customers only).
  pageTitle?: string
  // Posts waiting for this person's yes, shown on the bell.
  waiting?: number
  // The pages of this person's menu, for "Find a page" (customers only).
  pages?: readonly PageLink[]
  onSignOut: () => void
}) {
  const [help, setHelp] = useState(false)
  const [menu, setMenu] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const away = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setMenu(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(false)
    }
    document.addEventListener('click', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('click', away)
      document.removeEventListener('keydown', escape)
    }
  }, [menu])

  if (!props.selfServe) {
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
  const waiting = props.waiting ?? 0
  return (
    <header className="topbar">
      <div className="where">
        <b>{props.brandName}</b> <span>/ {props.pageTitle ?? 'Home'}</span>
      </div>
      <div className="sp" />
      {props.pages && props.pages.length > 0 ? <FindPage pages={props.pages} /> : null}
      <StopButton brandId={props.brandId} canStop={props.canStop} selfServe />
      <button className="helpbtn" type="button" aria-haspopup="dialog" onClick={() => setHelp(true)}>
        Help
      </button>
      <Link
        className="iconbtn"
        href={`/b/${props.brandId}/inbox`}
        aria-label={waiting > 0 ? `Notifications: ${waiting} waiting for you` : 'Notifications: nothing new'}
        title={waiting > 0 ? `${waiting} waiting for your approval` : 'Nothing is waiting for you'}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d={BELL} />
        </svg>
        {waiting > 0 ? <span className="pip">{waiting}</span> : null}
      </Link>
      <div className="bizwrap" ref={wrap}>
        <button
          className="userchip"
          type="button"
          aria-haspopup="true"
          aria-expanded={menu}
          onClick={() => setMenu((now) => !now)}
        >
          <span className="avatar">{props.userName.slice(0, 1).toUpperCase()}</span>
          <span>{props.userName}</span>
          <span className="chev" aria-hidden="true">
            ▾
          </span>
        </button>
        {menu ? (
          <div className="bizmenu" role="menu" style={{ right: 0, left: 'auto' }}>
            <Link role="menuitem" href={`/b/${props.brandId}/account`} onClick={() => setMenu(false)}>
              Account
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(false)
                props.onSignOut()
              }}
            >
              Sign out
            </button>
          </div>
        ) : null}
      </div>
      <HelpDrawer open={help} onClose={() => setHelp(false)} />
    </header>
  )
}
