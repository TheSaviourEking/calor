'use client'

import { useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { confirmAdult } from '@/lib/age/client'

/** Focus would be lost when the line hides, so hand it to the page (globals.css hides the ring on main). */
function moveFocusToPage(): void {
  const main = document.querySelector<HTMLElement>('main')
  if (main) {
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1')
    main.focus({ preventScroll: true })
    return
  }
  // No <main>: releasing focus hands it to <body>.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

/**
 * The age line's form. Without JavaScript it posts and the endpoint redirects back. With
 * JavaScript it confirms in place, and keeps `--age-line-height` equal to the line's real height
 * so the lifted bottom elements and the body padding match it.
 */
export default function AgeLineClient({ className, children }: { className?: string; children: ReactNode }) {
  const formRef = useRef<HTMLFormElement>(null)
  const pending = useRef(false)

  useEffect(() => {
    const line = formRef.current?.closest<HTMLElement>('[data-age-line]')
    if (!line || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const measure = () => {
      // Hidden once answered; the CSS offset is already 0 then, so keep the last real height.
      if (line.offsetHeight > 0) root.style.setProperty('--age-line-height', `${line.offsetHeight}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(line)
    return () => observer.disconnect()
  }, [])

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    pending.current = true
    try {
      await confirmAdult()
      moveFocusToPage()
    } finally {
      pending.current = false
    }
  }

  return (
    <form ref={formRef} method="post" action="/api/age-confirmation" onSubmit={onSubmit} className={className}>
      {children}
    </form>
  )
}
