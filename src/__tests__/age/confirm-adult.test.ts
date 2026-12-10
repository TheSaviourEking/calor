import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { confirmAdult, ADULT_CONFIRMED_EVENT } from '@/lib/age/client'
import { AGE_COOKIE } from '@/lib/age/constants'

// confirmAdult asks the server to set the cookie; when that fails it sets a fallback cookie
// itself. Either way the page is marked answered and listeners hear about it.

const fetchMock = vi.fn()
let events: number

function onConfirmed() {
  events++
}

function clearAgeCookie() {
  document.cookie = `${AGE_COOKIE}=; path=/; max-age=0`
}

beforeEach(() => {
  events = 0
  clearAgeCookie()
  document.documentElement.removeAttribute('data-adult')
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  window.addEventListener(ADULT_CONFIRMED_EVENT, onConfirmed)
})

afterEach(() => {
  window.removeEventListener(ADULT_CONFIRMED_EVENT, onConfirmed)
  vi.unstubAllGlobals()
  clearAgeCookie()
  document.documentElement.removeAttribute('data-adult')
})

describe('confirmAdult', () => {
  it('posts to the age-confirmation endpoint and leaves the cookie to the server', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
    await confirmAdult()
    expect(fetchMock).toHaveBeenCalledWith('/api/age-confirmation', expect.objectContaining({ method: 'POST' }))
    expect(document.cookie).not.toContain(`${AGE_COOKIE}=1`)
    expect(document.documentElement.hasAttribute('data-adult')).toBe(true)
    expect(events).toBe(1)
  })

  it('sets the fallback cookie when the request fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await confirmAdult()
    expect(document.cookie).toContain(`${AGE_COOKIE}=1`)
    expect(document.documentElement.hasAttribute('data-adult')).toBe(true)
    expect(events).toBe(1)
  })

  it('sets the fallback cookie when the server answers with an error', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }))
    await confirmAdult()
    expect(document.cookie).toContain(`${AGE_COOKIE}=1`)
    expect(document.documentElement.hasAttribute('data-adult')).toBe(true)
    expect(events).toBe(1)
  })

  it('marks the page answered only after the request settles', async () => {
    let settle: (r: Response) => void = () => {}
    fetchMock.mockReturnValue(new Promise<Response>((r) => (settle = r)))
    const pending = confirmAdult()
    expect(document.documentElement.hasAttribute('data-adult')).toBe(false)
    expect(events).toBe(0)
    settle(new Response(null, { status: 204 }))
    await pending
    expect(document.documentElement.hasAttribute('data-adult')).toBe(true)
    expect(events).toBe(1)
  })
})
