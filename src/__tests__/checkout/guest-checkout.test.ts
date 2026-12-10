// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// Guest checkout (founder, 2026-12-10): anyone can buy with an email. These tests pin
// what that opened up: the saved checkout form is readable only by the browser that
// made it, and signing in from checkout brings the buyer back to checkout.

const { db, getSession, redirect } = vi.hoisted(() => ({
  db: { checkoutSession: { create: vi.fn(), findUnique: vi.fn() } },
  getSession: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`)
  }),
}))

vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/auth/session', () => ({ getSession }))
vi.mock('next/navigation', () => ({ redirect }))
vi.mock('@/app/account/AccountClient', () => ({ default: () => null }))

import { GET, POST } from '@/app/api/checkout/session/route'
import AccountPage from '@/app/account/page'

const ID = 'cs_123'
const saved = { id: ID, data: { email: 'guest@example.com' }, expiresAt: new Date(Date.now() + 60_000) }

function get(id: string, cookie?: string) {
  return GET(
    new NextRequest(`http://localhost/api/checkout/session?id=${id}`, {
      headers: cookie ? { cookie } : {},
    }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  getSession.mockResolvedValue(null)
  db.checkoutSession.create.mockResolvedValue({ id: ID })
  db.checkoutSession.findUnique.mockResolvedValue(saved)
})

describe('saved checkout form', () => {
  it('ties the form to the browser that saved it with an httpOnly cookie', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/checkout/session', {
        method: 'POST',
        body: JSON.stringify({ email: 'guest@example.com' }),
      }),
    )
    expect(await res.json()).toEqual({ sessionId: ID })
    const cookie = res.cookies.get('calor_checkout')
    expect(cookie?.value).toBe(ID)
    expect(cookie?.httpOnly).toBe(true)
    expect(cookie?.maxAge).toBe(30 * 60)
  })

  it('gives the form back to the browser holding the matching cookie', async () => {
    const res = await get(ID, `calor_checkout=${ID}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: saved.data })
  })

  it('refuses an id without the cookie, as if it did not exist', async () => {
    const res = await get(ID)
    expect(res.status).toBe(404)
    expect(db.checkoutSession.findUnique).not.toHaveBeenCalled()
  })

  it('refuses an id that does not match the cookie', async () => {
    const res = await get(ID, 'calor_checkout=cs_other')
    expect(res.status).toBe(404)
    expect(db.checkoutSession.findUnique).not.toHaveBeenCalled()
  })

  it('refuses an expired form even with the cookie', async () => {
    db.checkoutSession.findUnique.mockResolvedValue({ ...saved, expiresAt: new Date(Date.now() - 1000) })
    expect((await get(ID, `calor_checkout=${ID}`)).status).toBe(404)
  })
})

describe('signing in from checkout', () => {
  const page = (redirectTo?: string) =>
    AccountPage({ searchParams: Promise.resolve(redirectTo === undefined ? {} : { redirect: redirectTo }) })

  it('sends a signed-in buyer back to checkout', async () => {
    getSession.mockResolvedValue({ customerId: 'c1' })
    await expect(page('/checkout')).rejects.toThrow('redirect:/checkout')
  })

  it('goes to orders when no page is named', async () => {
    getSession.mockResolvedValue({ customerId: 'c1' })
    await expect(page()).rejects.toThrow('redirect:/account/orders')
  })

  it('never sends the buyer to another site', async () => {
    getSession.mockResolvedValue({ customerId: 'c1' })
    await expect(page('//evil.example')).rejects.toThrow('redirect:/account/orders')
    await expect(page('https://evil.example/x')).rejects.toThrow('redirect:/account/orders')
  })

  it('passes the page to the sign-in form for a signed-out visitor', async () => {
    const el = (await page('/checkout')) as { props: { next: string } }
    expect(el.props.next).toBe('/checkout')
  })
})
