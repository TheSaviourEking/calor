// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const { db, cancelOrderAndRelease, sendUnpaidOrderCancelled, stopUnpaidIntent } = vi.hoisted(() => ({
  db: { order: { findMany: vi.fn() }, giftCardTransaction: { count: vi.fn() } },
  cancelOrderAndRelease: vi.fn(),
  sendUnpaidOrderCancelled: vi.fn(),
  stopUnpaidIntent: vi.fn(),
}))

vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/orders/lifecycle', () => ({ cancelOrderAndRelease }))
vi.mock('@/lib/email', () => ({ sendUnpaidOrderCancelled }))
vi.mock('@/lib/payments/stop-intent', () => ({ stopUnpaidIntent }))

import { expireUnpaidOrders } from '@/lib/orders/unpaid'
import { POST } from '@/app/api/cron/unpaid-orders/route'

const now = new Date('2026-12-20T12:00:00Z')
const HOUR = 60 * 60 * 1000

const bankOrder = {
  id: 'ord_bank',
  reference: 'CLBANK1',
  paymentRef: 'BT-CLBANK1',
  guestEmail: 'guest@example.com',
  loyaltyPointsUsed: 0,
  promotionId: null,
  customer: null,
}

// The first findMany is the bank transfers, the second the card checkouts
function orders(bank: unknown[], checkouts: unknown[]) {
  db.order.findMany.mockResolvedValueOnce(bank).mockResolvedValueOnce(checkouts)
}

beforeEach(() => {
  vi.clearAllMocks()
  db.order.findMany.mockReset()
  db.giftCardTransaction.count.mockResolvedValue(0)
  cancelOrderAndRelease.mockResolvedValue(true)
  sendUnpaidOrderCancelled.mockResolvedValue({ success: true })
  stopUnpaidIntent.mockResolvedValue('stopped')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('expireUnpaidOrders', () => {
  it('looks for bank transfers older than 7 days and checkouts older than 24 hours, still PENDING', async () => {
    orders([], [])
    await expireUnpaidOrders(now)

    const bankWhere = db.order.findMany.mock.calls[0][0].where
    expect(bankWhere).toEqual({
      status: 'PENDING',
      paymentProvider: 'bank_transfer',
      // From when the bank details were issued (the order's last change while it waits)
      updatedAt: { lt: new Date(now.getTime() - 7 * 24 * HOUR) },
    })
    const checkoutWhere = db.order.findMany.mock.calls[1][0].where
    expect(checkoutWhere).toEqual({
      status: 'PENDING',
      OR: [{ paymentProvider: null }, { paymentProvider: 'stripe' }],
      createdAt: { lt: new Date(now.getTime() - 24 * HOUR) },
    })
    // Crypto is never picked up: Coinbase cancels expired charges itself
    expect(JSON.stringify([bankWhere, checkoutWhere])).not.toContain('coinbase')
  })

  it('cancels an overdue bank transfer, scoped to its reference, and tells the buyer', async () => {
    orders([bankOrder], [])
    const result = await expireUnpaidOrders(now)

    expect(cancelOrderAndRelease).toHaveBeenCalledWith('ord_bank', 'BT-CLBANK1')
    expect(sendUnpaidOrderCancelled).toHaveBeenCalledWith({
      customerEmail: 'guest@example.com',
      customerName: 'there',
      orderReference: 'CLBANK1',
      returned: { points: false, giftCard: false, promoCode: false },
    })
    expect(result).toEqual({ bankTransfers: 1, checkouts: 0, skipped: 0, failed: 0, needsAttention: 0 })
  })

  it("emails a signed-in customer's own address and first name", async () => {
    orders([{ ...bankOrder, guestEmail: null, customer: { email: 'me@example.com', firstName: 'Ada' } }], [])
    await expireUnpaidOrders(now)
    expect(sendUnpaidOrderCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ customerEmail: 'me@example.com', customerName: 'Ada' }),
    )
  })

  it('sends no email when the order was paid or cancelled meanwhile', async () => {
    cancelOrderAndRelease.mockResolvedValue(false)
    orders([bankOrder], [])
    const result = await expireUnpaidOrders(now)
    expect(sendUnpaidOrderCancelled).not.toHaveBeenCalled()
    expect(result.skipped).toBe(1)
  })

  it('keeps the cancellation when the email fails', async () => {
    sendUnpaidOrderCancelled.mockRejectedValue(new Error('mail down'))
    orders([bankOrder], [])
    const result = await expireUnpaidOrders(now)
    expect(result.bankTransfers).toBe(1)
    expect(result.failed).toBe(0)
  })

  it('cancels a checkout where no way to pay was chosen', async () => {
    orders([], [{ id: 'ord_none', paymentProvider: null, paymentRef: null }])
    const result = await expireUnpaidOrders(now)
    expect(stopUnpaidIntent).not.toHaveBeenCalled()
    expect(cancelOrderAndRelease).toHaveBeenCalledWith('ord_none', null)
    expect(result.checkouts).toBe(1)
  })

  it('stops the Stripe payment before cancelling a card checkout', async () => {
    orders([], [{ id: 'ord_card', paymentProvider: 'stripe', paymentRef: 'pi_1' }])
    const result = await expireUnpaidOrders(now)
    expect(stopUnpaidIntent).toHaveBeenCalledWith('pi_1')
    expect(cancelOrderAndRelease).toHaveBeenCalledWith('ord_card', 'pi_1')
    expect(stopUnpaidIntent.mock.invocationCallOrder[0]).toBeLessThan(cancelOrderAndRelease.mock.invocationCallOrder[0])
    expect(result.checkouts).toBe(1)
  })

  it('leaves a card checkout whose payment is processing alone', async () => {
    stopUnpaidIntent.mockResolvedValue('processing')
    orders([], [{ id: 'ord_card', paymentProvider: 'stripe', paymentRef: 'pi_1' }])
    const result = await expireUnpaidOrders(now)
    expect(cancelOrderAndRelease).not.toHaveBeenCalled()
    expect(result.skipped).toBe(1)
  })

  it('reports, and never cancels, a card checkout Stripe says is paid (its webhook never came)', async () => {
    stopUnpaidIntent.mockResolvedValue('succeeded')
    orders([], [{ id: 'ord_card', reference: 'CLCARD1', paymentProvider: 'stripe', paymentRef: 'pi_1' }])
    const result = await expireUnpaidOrders(now)
    expect(cancelOrderAndRelease).not.toHaveBeenCalled()
    expect(result.needsAttention).toBe(1)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Paid at Stripe but still PENDING'), {
      orderId: 'ord_card',
      reference: 'CLCARD1',
    })
  })

  it('tells the buyer only what the order actually gives back', async () => {
    db.giftCardTransaction.count.mockResolvedValue(1)
    orders([{ ...bankOrder, loyaltyPointsUsed: 300, promotionId: 'promo_1' }], [])
    await expireUnpaidOrders(now)
    expect(db.giftCardTransaction.count).toHaveBeenCalledWith({ where: { orderId: 'ord_bank', type: 'redemption' } })
    expect(sendUnpaidOrderCancelled.mock.calls[0][0].returned).toEqual({ points: true, giftCard: true, promoCode: true })
  })

  it('pages past orders it leaves alone, so they never block newer ones', async () => {
    stopUnpaidIntent.mockResolvedValue('processing')
    const stuck = Array.from({ length: 100 }, (_, i) => ({
      id: `ord_${String(i).padStart(3, '0')}`,
      paymentProvider: 'stripe',
      paymentRef: `pi_${i}`,
    }))
    db.order.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce([{ id: 'ord_new', paymentProvider: null, paymentRef: null }])
    const result = await expireUnpaidOrders(now)
    expect(db.order.findMany.mock.calls[2][0]).toMatchObject({ cursor: { id: 'ord_099' }, skip: 1 })
    expect(cancelOrderAndRelease).toHaveBeenCalledWith('ord_new', null)
    expect(result).toMatchObject({ checkouts: 1, skipped: 100 })
  })

  it('releases nothing when Stripe cannot be reached, and carries on with the rest', async () => {
    stopUnpaidIntent.mockRejectedValueOnce(new Error('stripe down'))
    orders([], [
      { id: 'ord_card', paymentProvider: 'stripe', paymentRef: 'pi_1' },
      { id: 'ord_none', paymentProvider: null, paymentRef: null },
    ])
    const result = await expireUnpaidOrders(now)
    expect(cancelOrderAndRelease).toHaveBeenCalledTimes(1)
    expect(cancelOrderAndRelease).toHaveBeenCalledWith('ord_none', null)
    expect(result).toEqual({ bankTransfers: 0, checkouts: 1, skipped: 0, failed: 1, needsAttention: 0 })
  })
})

describe('POST /api/cron/unpaid-orders', () => {
  const call = (auth?: string) =>
    POST(new NextRequest('http://localhost/api/cron/unpaid-orders', { method: 'POST', headers: auth ? { authorization: auth } : {} }))

  it('refuses without the cron secret', async () => {
    process.env.CRON_SECRET = 'test-secret'
    const res = await call('Bearer wrong')
    expect(res.status).toBe(401)
    expect(db.order.findMany).not.toHaveBeenCalled()
  })

  it('runs the expiry and reports the counts', async () => {
    process.env.CRON_SECRET = 'test-secret'
    orders([bankOrder], [])
    const res = await call('Bearer test-secret')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, bankTransfers: 1, checkouts: 0, skipped: 0, failed: 0, needsAttention: 0 })
  })
})

describe('the cancellation email', () => {
  it('says only what came back, and nothing for an order that used no discounts', async () => {
    const { returnedLines } = await import('@/lib/orders/unpaid-limits')
    expect(returnedLines({ points: false, giftCard: false, promoCode: false })).toEqual([])
    expect(returnedLines({ points: false, giftCard: true, promoCode: false })).toEqual([
      'The gift card money it used is back on your gift card.',
    ])
    expect(returnedLines({ points: true, giftCard: false, promoCode: true })).toEqual([
      'The loyalty points it used are back in your account.',
      'The promo code it used can be used again.',
    ])
  })
})
