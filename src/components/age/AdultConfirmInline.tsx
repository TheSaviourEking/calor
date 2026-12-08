'use client'

import { useId, useState } from 'react'
import { confirmAdult } from '@/lib/age/client'
import { YES_BUTTON_CLASS } from './styles'

/**
 * Shown by an action that needs an answer first (checkout, live stream, chat), so nobody has to
 * reach the age line at the end of the page. Callers decide when to show it (useAdultConfirmed).
 */
export default function AdultConfirmInline({
  message = 'calo. is for adults. Confirm to place your order.',
  onConfirmed,
}: {
  message?: string
  onConfirmed?: () => void
}) {
  const textId = useId()
  const [pending, setPending] = useState(false)

  async function onClick() {
    if (pending) return
    setPending(true)
    try {
      await confirmAdult()
      onConfirmed?.()
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border border-sand bg-cream p-4 font-body text-charcoal">
      <p id={textId} className="text-sm leading-5">
        {message}
      </p>
      <button type="button" aria-describedby={textId} onClick={onClick} disabled={pending} className={YES_BUTTON_CLASS}>
        Yes, continue
      </button>
    </div>
  )
}
