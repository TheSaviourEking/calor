// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const { db, getSession, sendBankTransferInstructionsFor } = vi.hoisted(() => ({
  db: { order: { findUnique: vi.fn(), updateMany: vi.fn() } },
  getSession: vi.fn(),
  sendBankTransferInstructionsFor: vi.fn(),
}))

vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/auth/session', () => ({ getSession }))
vi.mock('@/lib/orders/lifecycle', () => ({ sendBankTransferInstructionsFor }))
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

import { POST } from '@/app/api/payment/bank-transfer/route'

const bankConfig = { DEFAULT: { bankName: 'Test Bank', accountName: 'CALO LTD', iban: 'GB00TEST' } }
const expectedBankDetails = {
  bankName: 'Test Bank',
  accountName: 'CALO LTD',
  accountNumber: null,
  routingNumber: null,
  swiftCode: null,
  iban: 'GB00TEST',
  sortCode: null,
}

const guestOrder = {
  id: 'ord_1',
  reference: 'CLABC123',
  status: 'PENDING',
  totalCents: 6200,
  currency: 'USD',
  customerId: null,
  guestEmail: 'guest@example.com',
  paymentProvider: null,
  paymentRef: null,
}

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest('http://localhost/api/payment/bank-transfer', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  getSession.mockResolvedValue(null)
  process.env.BANK_TRANSFER_DETAILS = JSON.stringify(bankConfig)
})

afterEach(() => {
  delete process.env.BANK_TRANSFER_DETAILS
})

describe('POST /api/payment/bank-transfer: switching from card', () => {
  const cardOrder = { ...guestOrder, paymentProvider: 'stripe', paymentRef: 'pi_1' }

  it.each(['succeeded', 'processing'])('refuses while the card payment %s, and issues no bank details', async (state) => {
    db.order.findUnique.mockResolvedValue(cardOrder)
    stopUnpaidIntent.mockResolvedValue(state)
    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(409)
    expect(db.order.updateMany).not.toHaveBeenCalled()
    expect(sendBankTransferInstructionsFor).not.toHaveBeenCalled()
  })

  it('refuses with 503 when Stripe cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.order.findUnique.mockResolvedValue(cardOrder)
    stopUnpaidIntent.mockRejectedValue(new Error('stripe down'))
    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(503)
    expect(db.order.updateMany).not.toHaveBeenCalled()
  })

  it('stops the card payment, then issues bank details', async () => {
    db.order.findUnique.mockResolvedValue(cardOrder)
    stopUnpaidIntent.mockResolvedValue('stopped')
    db.order.updateMany.mockResolvedValue({ count: 1 })
    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(200)
    expect(stopUnpaidIntent).toHaveBeenCalledWith('pi_1')
    expect(stopUnpaidIntent.mock.invocationCallOrder[0]).toBeLessThan(db.order.updateMany.mock.invocationCallOrder[0])
    expect(db.order.updateMany.mock.calls[0][0].where.paymentRef).toBe('pi_1')
  })

  it('refuses, safe to retry, when a stale tab started a new card payment meanwhile', async () => {
    db.order.findUnique
      .mockResolvedValueOnce(cardOrder)
      .mockResolvedValueOnce({ status: 'PENDING', paymentProvider: 'stripe' })
    stopUnpaidIntent.mockResolvedValue('stopped')
    db.order.updateMany.mockResolvedValue({ count: 0 })
    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('The payment for this order just changed. Please try again.')
    expect(sendBankTransferInstructionsFor).not.toHaveBeenCalled()
  })
})

describe('POST /api/payment/bank-transfer', () => {
  it('returns 404 for a missing order', async () => {
    db.order.findUnique.mockResolvedValue(null)
    const res = await post({ orderId: 'nope', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(404)
  })

  it('returns the same 404 body for an existing order with the wrong guestEmail', async () => {
    db.order.findUnique.mockResolvedValue(null)
    const missing = await post({ orderId: 'nope', guestEmail: 'guest@example.com' })
    db.order.findUnique.mockResolvedValue(guestOrder)
    const wrong = await post({ orderId: 'ord_1', guestEmail: 'other@example.com' })

    expect(wrong.status).toBe(404)
    expect(await wrong.json()).toEqual(await missing.json())
  })

  it('returns 404, not 500, for a non-string guestEmail', async () => {
    db.order.findUnique.mockResolvedValue(guestOrder)
    const res = await post({ orderId: 'ord_1', guestEmail: 1 })
    expect(res.status).toBe(404)
  })

  it('returns 409 for a non-PENDING order', async () => {
    db.order.findUnique.mockResolvedValue({ ...guestOrder, status: 'PAYMENT_RECEIVED' })
    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(409)
  })

  it('returns 409 and writes nothing for a PENDING coinbase order', async () => {
    db.order.findUnique.mockResolvedValue({ ...guestOrder, paymentProvider: 'coinbase', paymentRef: 'ch_1' })
    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: 'This order is waiting for your crypto payment. To pay another way, go back and place the order again.',
    })
    expect(db.order.updateMany).not.toHaveBeenCalled()
    expect(sendBankTransferInstructionsFor).not.toHaveBeenCalled()
  })

  it('returns 503 when bank details are not configured', async () => {
    delete process.env.BANK_TRANSFER_DETAILS
    db.order.findUnique.mockResolvedValue(guestOrder)
    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(503)
  })

  it('issues bank details with one conditional update and emails once', async () => {
    db.order.findUnique.mockResolvedValue(guestOrder)
    db.order.updateMany.mockResolvedValue({ count: 1 })

    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.paymentRef).toBe('BT-CLABC123')
    expect(db.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'ord_1',
        status: 'PENDING',
        paymentRef: null,
        OR: [{ paymentProvider: null }, { paymentProvider: 'stripe' }],
      },
      data: {
        paymentMethod: 'bank',
        paymentProvider: 'bank_transfer',
        paymentRef: 'BT-CLABC123',
      },
    })
    expect(sendBankTransferInstructionsFor).toHaveBeenCalledTimes(1)
    expect(sendBankTransferInstructionsFor).toHaveBeenCalledWith('ord_1', 'BT-CLABC123', expectedBankDetails)
  })

  it('returns the same reference and sends no email when already issued', async () => {
    db.order.findUnique
      .mockResolvedValueOnce(guestOrder)
      .mockResolvedValueOnce({ status: 'PENDING', paymentProvider: 'bank_transfer' })
    db.order.updateMany.mockResolvedValue({ count: 0 })

    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.paymentRef).toBe('BT-CLABC123')
    expect(sendBankTransferInstructionsFor).not.toHaveBeenCalled()
  })

  it('returns 409 with the lock message and sends no email when a crypto charge won the race', async () => {
    db.order.findUnique
      .mockResolvedValueOnce(guestOrder)
      .mockResolvedValueOnce({ status: 'PENDING', paymentProvider: 'coinbase' })
    db.order.updateMany.mockResolvedValue({ count: 0 })

    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: 'This order is waiting for your crypto payment. To pay another way, go back and place the order again.',
    })
    expect(sendBankTransferInstructionsFor).not.toHaveBeenCalled()
  })

  it('returns 409 when the order stopped being payable during the write', async () => {
    db.order.findUnique
      .mockResolvedValueOnce(guestOrder)
      .mockResolvedValueOnce({ status: 'CANCELLED', paymentProvider: null })
    db.order.updateMany.mockResolvedValue({ count: 0 })

    const res = await post({ orderId: 'ord_1', guestEmail: 'guest@example.com' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'This order can no longer be paid' })
    expect(sendBankTransferInstructionsFor).not.toHaveBeenCalled()
  })
})
