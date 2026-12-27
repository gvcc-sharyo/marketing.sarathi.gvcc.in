'use client'
import { useContext } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { supportContactReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { ShellContext } from './shell-context'

export type Support = z.infer<typeof supportContactReply>

export const NO_SUPPORT_CONTACT = 'Ask your account contact.'

// Where to reach a person: the support email and WhatsApp number the deployment set, as links. With neither set it
// says to ask the account contact, never a link that goes nowhere.
export function SupportContact({ support }: { support: Support | null | undefined }) {
  const email = support?.email ?? null
  const whatsapp = support?.whatsapp ?? null
  if (!email && !whatsapp) return <span>{NO_SUPPORT_CONTACT}</span>
  return (
    <span>
      {email ? (
        <>
          Email <a href={`mailto:${email}`}>{email}</a>
        </>
      ) : null}
      {email && whatsapp ? ' or ' : null}
      {whatsapp ? (
        <>
          WhatsApp{' '}
          <a href={`https://wa.me/${whatsapp.replace(/^\+/, '')}`} target="_blank" rel="noopener noreferrer">
            {whatsapp}
          </a>
        </>
      ) : null}
      .
    </span>
  )
}

// On a signed-in screen: the contact that came with the session.
export function SessionSupportContact() {
  const support = useContext(ShellContext)?.session.support
  return <SupportContact support={support} />
}

// On a public page, read before anyone signs in. A failed read shows the calm line: the page itself still works.
export function PublicSupportContact() {
  const loaded = useLoad(() => api(supportContactReply, 'GET', '/support-contact'), 'support-contact')
  return <SupportContact support={loaded.state === 'ready' ? loaded.data : null} />
}
