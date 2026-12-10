// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const { db, tx, getSession, sendOrderConfirmationFor } = vi.hoisted(() => {
  const tx = {
    address: { create: vi.fn() },
    variant: { updateMany: vi.fn() },
    product: { update: vi.fn(), updateMany: vi.fn() },
    promotion: { updateMany: vi.fn() },
    giftCard: { updateMany: vi.fn() },
    giftCardTransaction: { create: vi.fn() },
    loyaltyAccount: { updateMany: vi.fn() },
    loyaltyTransaction: { create: vi.fn() },
    order: { create: vi.fn() },
    packagingPreference: { findUnique: vi.fn() },
  }
  const db = {
    customer: { findUnique: vi.fn() },
    product: { findMany: vi.fn() },
    promotion: { findUnique: vi.fn() },
    giftCard: { findUnique: vi.fn() },
    loyaltyAccount: { findUnique: vi.fn() },
    giftWrappingOption: { findFirst: vi.fn() },
    address: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  }
  return { db, tx, getSession: vi.fn(), sendOrderConfirmationFor: vi.fn() }
})

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'calor_age_verified' ? { name, value: '1' } : undefined) }),
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/auth', () => ({ getSession }))
vi.mock('@/lib/orders/lifecycle', () => ({ sendOrderConfirmationFor }))

import { POST } from '@/app/api/orders/route'

const product = {
  id: 'p1',
  name: 'Warm Touch Wand',
  isDigital: false,
  inventoryCount: 5,
  variants: [{ id: 'v1', price: 5000, stock: 5 }],
}

const body = {
  items: [{ productId: 'p1', variantId: 'v1', quantity: 1 }],
  shippingAddress: { line1: '12 Admiralty Way', city: 'Lekki', state: 'Lagos', country: 'NG' },
  paymentMethod: 'card',
}

// Every request gets its own client address unless a test pins one, so the
// rate limiter never interferes with unrelated tests
let ipCounter = 0
function post(payload: unknown, ip = `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`) {
  return POST(
    new NextRequest('http://localhost/api/orders', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
      body: JSON.stringify(payload),
    })
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  // The limiter warns once when Upstash is not configured
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  process.env.GUEST_CHECKOUT_ENABLED = 'true'
  getSession.mockResolvedValue(null)
  db.customer.findUnique.mockResolvedValue(null)
  db.product.findMany.mockResolvedValue([product])
  db.promotion.findUnique.mockResolvedValue(null)
  db.giftCard.findUnique.mockResolvedValue(null)
  db.loyaltyAccount.findUnique.mockResolvedValue(null)
  db.giftWrappingOption.findFirst.mockResolvedValue(null)
  db.address.findFirst.mockResolvedValue(null)
  db.$transaction.mockImplementation(async (fn: (client: typeof tx) => unknown) => fn(tx))
  tx.packagingPreference.findUnique.mockResolvedValue(null)
  tx.address.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'addr_1', ...data }))
  tx.variant.updateMany.mockResolvedValue({ count: 1 })
  tx.product.updateMany.mockResolvedValue({ count: 1 })
  tx.promotion.updateMany.mockResolvedValue({ count: 1 })
  tx.giftCard.updateMany.mockResolvedValue({ count: 1 })
  tx.loyaltyAccount.updateMany.mockResolvedValue({ count: 1 })
  tx.order.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'ord_1',
    reference: data.reference,
    totalCents: data.totalCents,
    currency: 'USD',
    status: data.status,
  }))
  sendOrderConfirmationFor.mockResolvedValue(undefined)
})

afterEach(() => {
  delete process.env.GUEST_CHECKOUT_ENABLED
})

describe('POST /api/orders', () => {
  it('rejects a request with no session and no guest email', async () => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('requires sign-in when guest checkout is not enabled', async () => {
    delete process.env.GUEST_CHECKOUT_ENABLED

    const res = await post({ ...body, guestEmail: 'guest@example.com' })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Please sign in to place an order' })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('lets a signed-in buyer order when guest checkout is not enabled', async () => {
    delete process.env.GUEST_CHECKOUT_ENABLED
    getSession.mockResolvedValue({ customerId: 'cust_1', email: 'me@example.com' })
    db.customer.findUnique.mockResolvedValue({ id: 'cust_1' })

    const res = await post(body)
    expect(res.status).toBe(200)
  })

  it('rate limits the 11th order request from one address within a minute', async () => {
    const ip = '203.0.113.7'
    for (let i = 0; i < 10; i++) {
      const allowed = await post({ ...body, guestEmail: 'guest@example.com' }, ip)
      expect(allowed.status).toBe(200)
    }
    db.$transaction.mockClear()

    const res = await post({ ...body, guestEmail: 'guest@example.com' }, ip)
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: 'Too many orders. Please try again in a minute.' })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('creates a guest order with a customer-less address', async () => {
    const res = await post({ ...body, guestEmail: 'guest@example.com' })
    expect(res.status).toBe(200)
    expect(tx.address.create.mock.calls[0][0].data.customerId).toBeNull()
    const order = tx.order.create.mock.calls[0][0].data
    expect(order.customerId).toBeNull()
    expect(order.guestEmail).toBe('guest@example.com')
    expect(order.loyaltyPointsEarned).toBe(0)
  })

  it('takes the buyer from the session even when the body claims to be a guest', async () => {
    getSession.mockResolvedValue({ customerId: 'cust_1', email: 'me@example.com' })
    db.customer.findUnique.mockResolvedValue({ id: 'cust_1', email: 'me@example.com', firstName: 'Ada', lastName: 'L' })

    const res = await post({ ...body, isGuest: true, guestEmail: 'someone-else@example.com' })
    expect(res.status).toBe(200)
    const order = tx.order.create.mock.calls[0][0].data
    expect(order.customerId).toBe('cust_1')
    expect(order.guestEmail).toBeNull()
    expect(tx.address.create.mock.calls[0][0].data.customerId).toBe('cust_1')
    expect(order.loyaltyPointsEarned).toBe(62)
  })

  it('refuses a saved address in a country we no longer ship to', async () => {
    getSession.mockResolvedValue({ customerId: 'cust_1', email: 'me@example.com' })
    db.customer.findUnique.mockResolvedValue({ id: 'cust_1', email: 'me@example.com', firstName: 'Ada', lastName: 'L' })
    db.address.findFirst.mockResolvedValue({ id: 'addr_us', customerId: 'cust_1', line1: '1 Main St', city: 'Austin', postcode: '73301', country: 'US' })

    const res = await post({ ...body, shippingAddress: { ...body.shippingAddress, id: 'addr_us' } })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('SHIPPING_COUNTRY')
    expect(tx.order.create).not.toHaveBeenCalled()
  })

  it('stores an empty postcode when a Nigerian address has none', async () => {
    getSession.mockResolvedValue({ customerId: 'cust_1', email: 'me@example.com' })
    db.customer.findUnique.mockResolvedValue({ id: 'cust_1', email: 'me@example.com', firstName: 'Ada', lastName: 'L' })

    const res = await post(body)
    expect(res.status).toBe(200)
    expect(tx.address.create.mock.calls[0][0].data).toMatchObject({ country: 'NG', state: 'Lagos', postcode: '' })
  })

  it('returns 400 and creates no order when the last unit was sold during checkout', async () => {
    tx.variant.updateMany.mockResolvedValue({ count: 0 })

    const res = await post({ ...body, guestEmail: 'guest@example.com' })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('OUT_OF_STOCK')
    expect(tx.order.create).not.toHaveBeenCalled()
  })

  it('rejects a promo code id that does not exist', async () => {
    const res = await post({ ...body, guestEmail: 'guest@example.com', promoCodeId: 'missing' })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('PROMO_INVALID')
  })

  it('records the promo code on the order, so cancelling it can give the use back', async () => {
    const now = Date.now()
    db.promotion.findUnique.mockResolvedValue({
      id: 'promo_1',
      type: 'fixed',
      value: 500,
      isActive: true,
      startsAt: new Date(now - 86_400_000),
      endsAt: new Date(now + 86_400_000),
      usageLimit: 1,
      usageCount: 0,
      minOrderCents: null,
      maxDiscountCents: null,
    })
    const res = await post({ ...body, guestEmail: 'guest@example.com', promoCodeId: 'promo_1' })
    expect(res.status).toBe(200)
    expect(tx.order.create.mock.calls[0][0].data.promotionId).toBe('promo_1')
  })

  it('refuses with POINTS_UNAVAILABLE when the points are spent elsewhere during checkout', async () => {
    getSession.mockResolvedValue({ customerId: 'cust_1', email: 'me@example.com' })
    db.customer.findUnique.mockResolvedValue({ id: 'cust_1', email: 'me@example.com', firstName: 'Ada', lastName: 'L' })
    db.loyaltyAccount.findUnique.mockResolvedValue({ id: 'acct_1', customerId: 'cust_1', points: 500 })
    tx.loyaltyAccount.updateMany.mockResolvedValue({ count: 0 })

    const res = await post({ ...body, loyaltyPointsUsed: 300 })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('POINTS_UNAVAILABLE')
    expect(tx.order.create).not.toHaveBeenCalled()
  })

  it('records no promo code when none was used', async () => {
    await post({ ...body, guestEmail: 'guest@example.com' })
    expect(tx.order.create.mock.calls[0][0].data.promotionId).toBeNull()
  })

  it('creates a normal order as PENDING and sends no confirmation yet', async () => {
    const res = await post({ ...body, guestEmail: 'guest@example.com' })
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(tx.order.create.mock.calls[0][0].data.status).toBe('PENDING')
    expect(json.order.status).toBe('PENDING')
    expect(sendOrderConfirmationFor).not.toHaveBeenCalled()
  })

  it('confirms an order inside the transaction when a gift card covers the whole total', async () => {
    db.giftCard.findUnique.mockResolvedValue({ id: 'g1', balanceCents: 100000, expiresAt: null, isExpired: false })

    const res = await post({ ...body, guestEmail: 'guest@example.com', giftCardId: 'g1', giftCardAppliedCents: 100000 })
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.order.totalCents).toBe(0)
    expect(tx.order.create.mock.calls[0][0].data.status).toBe('PAYMENT_RECEIVED')
    expect(json.order.status).toBe('PAYMENT_RECEIVED')
    expect(sendOrderConfirmationFor).toHaveBeenCalledWith('ord_1')
    expect(tx.giftCard.updateMany.mock.calls[0][0].data).toEqual({ balanceCents: { decrement: 6200 } })
  })

  it('still succeeds when the confirmation email for a zero-total order fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.giftCard.findUnique.mockResolvedValue({ id: 'g1', balanceCents: 100000, expiresAt: null, isExpired: false })
    sendOrderConfirmationFor.mockRejectedValue(new Error('smtp down'))

    const res = await post({ ...body, guestEmail: 'guest@example.com', giftCardId: 'g1', giftCardAppliedCents: 100000 })
    expect(res.status).toBe(200)
    expect((await res.json()).order.status).toBe('PAYMENT_RECEIVED')
    expect(errorSpy).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })

  it('does not reuse a saved address that belongs to another customer', async () => {
    getSession.mockResolvedValue({ customerId: 'cust_1', email: 'me@example.com' })
    db.customer.findUnique.mockResolvedValue({ id: 'cust_1', email: 'me@example.com', firstName: 'Ada', lastName: 'L' })

    await post({ ...body, shippingAddress: { ...body.shippingAddress, id: 'addr_of_someone_else' } })
    expect(db.address.findFirst).toHaveBeenCalledWith({ where: { id: 'addr_of_someone_else', customerId: 'cust_1' } })
    expect(tx.address.create).toHaveBeenCalledTimes(1)
  })

  it('guest orders default to plain packaging, a discreet label and no instructions', async () => {
    const res = await post({ ...body, guestEmail: 'guest@example.com' })
    expect(res.status).toBe(200)
    const order = tx.order.create.mock.calls[0][0].data
    expect(order.plainPackaging).toBe(true)
    expect(order.discreetLabel).toBe(true)
    expect(order.deliveryInstructions).toBeNull()
    expect(tx.packagingPreference.findUnique).not.toHaveBeenCalled()
  })

  it('copies the customer packaging preference onto the order', async () => {
    getSession.mockResolvedValue({ customerId: 'cust_1', email: 'me@example.com' })
    db.customer.findUnique.mockResolvedValue({ id: 'cust_1' })
    tx.packagingPreference.findUnique.mockResolvedValue({
      plainPackaging: false,
      discreteLabel: true,
      deliveryInstructions: 'Leave with concierge',
    })

    const res = await post(body)
    expect(res.status).toBe(200)
    expect(tx.packagingPreference.findUnique.mock.calls[0][0].where).toEqual({ customerId: 'cust_1' })
    const order = tx.order.create.mock.calls[0][0].data
    expect(order.plainPackaging).toBe(false)
    expect(order.discreetLabel).toBe(true)
    expect(order.deliveryInstructions).toBe('Leave with concierge')
  })

  it('a signed-in customer with no saved preference gets the defaults', async () => {
    getSession.mockResolvedValue({ customerId: 'cust_1', email: 'me@example.com' })
    db.customer.findUnique.mockResolvedValue({ id: 'cust_1' })

    await post(body)
    const order = tx.order.create.mock.calls[0][0].data
    expect(order.plainPackaging).toBe(true)
    expect(order.discreetLabel).toBe(true)
    expect(order.deliveryInstructions).toBeNull()
  })
})
