// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const { db, getSession, createCryptoCharge } = vi.hoisted(() => ({
  db: { order: { findUnique: vi.fn() } },
  getSession: vi.fn(),
  createCryptoCharge: vi.fn(),
}))

vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/auth/session', () => ({ getSession }))
vi.mock('@/lib/payments/coinbase', () => ({ createCryptoCharge }))
vi.mock('@/lib/payments/methods', () => ({ getAvailablePaymentMethods: () => ({ crypto: true }) }))
// The real stop-intent helper runs against a fake Stripe
const { stopUnpaidIntent, retrieve } = vi.hoisted(() => {
  const stopUnpaidIntent = vi.fn()
  const retrieve = vi.fn(async (id: string) => {
    const result = await stopUnpaidIntent(id)
    return { id, status: result === 'stopped' ? 'requires_payment_method' : result }
  })
  return { stopUnpaidIntent, retrieve }
})
vi.mock('@/lib/payments/stripe', () => ({ stripe: { paymentIntents: { retrieve, cancel: vi.fn(async () => ({})) } } }))

import { POST } from '@/app/api/payment/crypto-charge/route'

const cardOrder = {
  id: 'ord_1',
  reference: 'CLABC123',
  status: 'PENDING',
  customerId: null,
  guestEmail: 'guest@example.com',
  paymentProvider: 'stripe',
  paymentRef: 'pi_1',
}

const post = () =>
  POST(
    new NextRequest('http://localhost/api/payment/crypto-charge', {
      method: 'POST',
      body: JSON.stringify({ orderId: 'ord_1', guestEmail: 'guest@example.com' }),
    }),
  )

beforeEach(() => {
  vi.clearAllMocks()
  getSession.mockResolvedValue(null)
  db.order.findUnique.mockResolvedValue(cardOrder)
  createCryptoCharge.mockResolvedValue({ chargeId: 'ch_1', hostedUrl: 'https://pay.example/ch_1' })
})

describe('POST /api/payment/crypto-charge: switching from card', () => {
  it.each(['succeeded', 'processing'])('refuses while the card payment %s, and creates no charge', async (state) => {
    stopUnpaidIntent.mockResolvedValue(state)
    const res = await post()
    expect(res.status).toBe(409)
    expect(createCryptoCharge).not.toHaveBeenCalled()
  })

  it('refuses with 503 when Stripe cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stopUnpaidIntent.mockRejectedValue(new Error('stripe down'))
    const res = await post()
    expect(res.status).toBe(503)
    expect(createCryptoCharge).not.toHaveBeenCalled()
  })

  it('stops the card payment, then creates the charge', async () => {
    stopUnpaidIntent.mockResolvedValue('stopped')
    const res = await post()
    expect(res.status).toBe(200)
    expect(stopUnpaidIntent.mock.invocationCallOrder[0]).toBeLessThan(createCryptoCharge.mock.invocationCallOrder[0])
    // The charge is pinned to the card payment that was just stopped
    expect(createCryptoCharge).toHaveBeenCalledWith('ord_1', { paymentRef: 'pi_1' })
  })

  it('checks nothing for an order with no card payment', async () => {
    db.order.findUnique.mockResolvedValue({ ...cardOrder, paymentProvider: null, paymentRef: null })
    const res = await post()
    expect(res.status).toBe(200)
    expect(stopUnpaidIntent).not.toHaveBeenCalled()
  })
})
