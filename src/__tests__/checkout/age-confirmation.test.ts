// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'

const { db, getSession, cookieJar } = vi.hoisted(() => {
  const w = () => ({ create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() })
  const db: any = { customer: w(), product: w(), order: w(), subscription: w(), subscriptionPlan: w(), address: w() }
  db.$transaction = vi.fn()
  return { db, getSession: vi.fn(), cookieJar: { value: undefined as string | undefined } }
})

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'calor_age_verified' && cookieJar.value !== undefined ? { name, value: cookieJar.value } : undefined,
  }),
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/auth', () => ({ getSession }))
vi.mock('@/lib/auth/session', () => ({ getSession }))
vi.mock('@/lib/payments/stripe', () => ({ stripe: {} }))
vi.mock('@/lib/payments/stripe-subscriptions', () => ({ createSubscriptionCheckout: vi.fn() }))
vi.mock('@/lib/config', () => ({ config: { app: { baseUrl: 'http://localhost:3000' } } }))
vi.mock('@/lib/orders/lifecycle', () => ({ sendOrderConfirmationFor: vi.fn() }))

import { POST as ordersPost } from '@/app/api/orders/route'
import { POST as subsPost } from '@/app/api/subscriptions/route'

const orderBody = {
  items: [{ productId: 'p1', variantId: 'v1', quantity: 1 }],
  shippingAddress: { line1: '12 Admiralty Way', city: 'Lekki', state: 'Lagos', country: 'NG' },
  paymentMethod: 'card',
}

let n = 0
const orderReq = () =>
  new NextRequest('http://localhost/api/orders', {
    method: 'POST',
    headers: { 'x-forwarded-for': `10.9.0.${++n}` },
    body: JSON.stringify(orderBody),
  })
const subReq = () =>
  new NextRequest('http://localhost/api/subscriptions', { method: 'POST', body: JSON.stringify({ planId: 'plan1' }) })

const expected = { error: 'Please confirm you are an adult to continue.', code: 'AGE_CONFIRMATION_REQUIRED' }

function expectNoWrites() {
  for (const model of Object.values(db) as any[]) {
    if (typeof model === 'function') continue
    for (const fn of [model.create, model.update, model.updateMany]) expect(fn).not.toHaveBeenCalled()
  }
  expect(db.$transaction).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  cookieJar.value = undefined
  getSession.mockResolvedValue(null)
})

describe('age confirmation at the payment APIs', () => {
  it('POST /api/orders without the cookie answers 403 and writes nothing', async () => {
    const res = await ordersPost(orderReq())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(expected)
    expectNoWrites()
  })

  it('POST /api/subscriptions without the cookie answers 403 even when signed out', async () => {
    const res = await subsPost(subReq())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(expected)
    expectNoWrites()
  })

  it('an empty cookie value does not count as confirmed', async () => {
    cookieJar.value = ''
    expect((await ordersPost(orderReq())).status).toBe(403)
    expect((await subsPost(subReq())).status).toBe(403)
  })

  it.each(['1', 'true'])('cookie value %s passes the age check on both routes', async (value) => {
    cookieJar.value = value
    // Signed out with no email: the next check (an email is needed to order) answers 400,
    // and subscriptions need sign-in (401), so the age check passed on both
    expect((await ordersPost(orderReq())).status).toBe(400)
    expect((await subsPost(subReq())).status).toBe(401)
  })
})

describe('the old redirect is gone from the source', () => {
  it('only the proxy, the route policy and tests mention /age-gate', () => {
    const root = join(process.cwd(), 'src')
    const allowed = new Set(['proxy.ts', join('lib', 'seo', 'route-policy.ts')])
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name)
        const rel = relative(root, full)
        if (statSync(full).isDirectory()) {
          if (rel === '__tests__') continue
          walk(full)
        } else if (!allowed.has(rel) && readFileSync(full, 'utf8').includes('/age-gate')) {
          hits.push(rel)
        }
      }
    }
    walk(root)
    expect(hits).toEqual([])
  })
})
