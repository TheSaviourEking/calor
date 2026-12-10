'use client'

import { useSyncExternalStore } from 'react'
import { AGE_COOKIE, AGE_COOKIE_MAX_AGE } from './constants'

export const ADULT_CONFIRMED_EVENT = 'calo:adult-confirmed'

function subscribe(onChange: () => void): () => void {
  window.addEventListener(ADULT_CONFIRMED_EVENT, onChange)
  return () => window.removeEventListener(ADULT_CONFIRMED_EVENT, onChange)
}

/** The age answer as this page knows it now (<html data-adult>), for code outside render. */
export function isAdultConfirmed(): boolean {
  return document.documentElement.hasAttribute('data-adult')
}

const getSnapshot = isAdultConfirmed
const getServerSnapshot = () => false

export function useAdultConfirmed(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

export async function confirmAdult(): Promise<void> {
  try {
    const res = await fetch('/api/age-confirmation', {
      method: 'POST',
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) throw new Error(`age confirmation failed: ${res.status}`)
  } catch {
    document.cookie = `${AGE_COOKIE}=1; path=/; max-age=${AGE_COOKIE_MAX_AGE}; samesite=lax`
  }
  document.documentElement.setAttribute('data-adult', '')
  window.dispatchEvent(new Event(ADULT_CONFIRMED_EVENT))
}
