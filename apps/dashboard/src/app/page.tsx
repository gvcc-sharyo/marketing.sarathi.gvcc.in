'use client'
import { useEffect, useState } from 'react'
import { hasSession } from '../api/session'
import { Shell } from '../frame/Shell'
import { FrontPage } from '../screens/FrontPage'
import { SiteHome } from '../screens/site/SiteHome'

// The front address. A visitor sees the public website; someone signed in sees their brands (the platform owner) or
// their businesses (a customer), or goes straight into their one brand.
export default function Front() {
  const [signedIn, setSignedIn] = useState(false)
  useEffect(() => {
    let live = true
    void hasSession().then((ok) => {
      if (live) setSignedIn(ok)
    })
    return () => {
      live = false
    }
  }, [])
  if (signedIn) {
    return (
      <Shell>
        <FrontPage />
      </Shell>
    )
  }
  return <SiteHome onSignedIn={() => setSignedIn(true)} />
}
