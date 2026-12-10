import { describe, it, expect, beforeEach } from 'vitest'
import { useCheckoutStore, type AppliedPromo } from '@/stores/checkout'
import { priceOrder, FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from '@/lib/orders/pricing'

// The checkout page's estimate must be exactly what the server charges: the buyer sees the
// estimate on checkout, and a higher server total would only show up on the payment page.

const now = new Date('2026-12-10T12:00:00Z')

function serverTotal(opts: {
  subtotal: number
  wrapping: number
  promo: AppliedPromo | null
  points: number
  giftCardBalance: number | null
  giftCardRequested: number
}) {
  const product = {
    id: 'p1',
    name: 'Thing',
    isDigital: false,
    inventoryCount: 10,
    variants: [{ id: 'v1', price: opts.subtotal, stock: 10 }],
  }
  return priceOrder({
    items: [{ productId: 'p1', variantId: 'v1', quantity: 1 }],
    products: [product],
    promotion: opts.promo
      ? {
          id: opts.promo.id,
          type: opts.promo.type,
          value: opts.promo.value,
          isActive: true,
          startsAt: new Date('2026-01-01'),
          endsAt: new Date('2027-01-01'),
          usageLimit: null,
          usageCount: 0,
          minOrderCents: null,
          maxDiscountCents: opts.promo.maxDiscountCents ?? null,
        }
      : null,
    giftCard: opts.giftCardBalance === null ? null : { id: 'g1', balanceCents: opts.giftCardBalance, expiresAt: null, isExpired: false },
    giftCardRequestedCents: opts.giftCardRequested,
    loyaltyPointsRequested: opts.points,
    loyaltyPointsAvailable: 100000,
    wrappingCents: opts.wrapping,
    now,
  })
}

const promos: Array<AppliedPromo | null> = [
  null,
  { id: 'pr1', code: 'TEN', name: '10%', type: 'percentage', value: 10, discountCents: 0, maxDiscountCents: null },
  { id: 'pr2', code: 'HALF', name: '50% max $15', type: 'percentage', value: 50, discountCents: 0, maxDiscountCents: 1500 },
  { id: 'pr3', code: 'FIVE', name: '$5', type: 'fixed', value: 500, discountCents: 500 },
  { id: 'pr4', code: 'BIG', name: '$500', type: 'fixed', value: 50000, discountCents: 50000 },
  { id: 'pr5', code: 'SHIP', name: 'Free shipping', type: 'free_shipping', value: 0, discountCents: 0 },
]

beforeEach(() => {
  useCheckoutStore.getState().clearAll()
})

describe('checkout estimate', () => {
  const cases: Array<[number, number, AppliedPromo | null, number, number | null]> = []
  for (const subtotal of [2000, 7400, 7500, 12000])
    for (const wrapping of [0, 550])
      for (const promo of promos)
        for (const points of [0, 300, 999999])
          for (const giftCardBalance of [null, 1000, 999999]) cases.push([subtotal, wrapping, promo, points, giftCardBalance])

  it.each(cases)(
    'subtotal %i, wrapping %i, promo %o, points %i, gift card %o: matches the server total',
    (subtotal, wrapping, promo, points, giftCardBalance) => {
      const store = useCheckoutStore.getState()
      if (promo) store.applyPromo(promo)
      if (points) {
        store.setAvailablePoints(points)
        store.applyPoints(points, points)
      }
      if (giftCardBalance !== null) {
        // Applied while the bag was small: the amount sent must follow the bag, not this
        store.applyGiftCard({ id: 'g1', code: 'GC', balanceCents: giftCardBalance, appliedCents: 0 }, 100)
      }

      const shipping = subtotal >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS
      const estimate = useCheckoutStore.getState().getTotalDiscount(subtotal, shipping, wrapping)

      // What the checkout page sends: the amounts it shows
      const server = serverTotal({
        subtotal,
        wrapping,
        promo,
        points: estimate.pointsDiscount,
        giftCardBalance,
        giftCardRequested: giftCardBalance === null ? 0 : estimate.giftCardDiscount,
      })

      expect(estimate.total).toBe(server.totalCents)
      expect(estimate.promoDiscount).toBe(server.promoDiscountCents)
      expect(estimate.pointsDiscount).toBe(server.pointsUsed)
      expect(estimate.giftCardDiscount).toBe(server.giftCardDiscountCents)
    },
  )

  it('free shipping takes off shipping only, not gift wrapping', () => {
    useCheckoutStore.getState().applyPromo(promos[5]!)
    const estimate = useCheckoutStore.getState().getTotalDiscount(2000, FLAT_SHIPPING_CENTS, 550)
    expect(estimate.promoDiscount).toBe(FLAT_SHIPPING_CENTS)
    expect(estimate.total).toBe(2000 + 550)
  })

  it('a promo below its minimum order takes nothing off and is not sent, matching a server order without it', () => {
    useCheckoutStore.getState().applyPromo({ ...promos[3]!, minOrderCents: 5000 })
    const estimate = useCheckoutStore.getState().getTotalDiscount(2000, FLAT_SHIPPING_CENTS, 0)
    expect(estimate.promoApplies).toBe(false)
    expect(estimate.promoDiscount).toBe(0)
    const server = serverTotal({ subtotal: 2000, wrapping: 0, promo: null, points: 0, giftCardBalance: null, giftCardRequested: 0 })
    expect(estimate.total).toBe(server.totalCents)

    const above = useCheckoutStore.getState().getTotalDiscount(6000, FLAT_SHIPPING_CENTS, 0)
    expect(above.promoApplies).toBe(true)
    expect(above.promoDiscount).toBe(500)
  })

  it('drops discounts saved by the earlier version of the store', () => {
    const persist = (useCheckoutStore as unknown as { persist: { getOptions: () => { version?: number; migrate?: (s: unknown, v: number) => unknown } } }).persist
    const options = persist.getOptions()
    expect(options.version).toBe(1)
    expect(options.migrate?.({ promoCode: { id: 'old' }, referralDiscount: 500 }, 0)).toEqual({
      promoCode: null,
      giftCard: null,
      loyaltyPoints: null,
      availablePoints: 0,
    })
  })

  it('a percentage promo stops at its maximum', () => {
    useCheckoutStore.getState().applyPromo(promos[2]!)
    expect(useCheckoutStore.getState().getTotalDiscount(12000, 0, 0).promoDiscount).toBe(1500)
  })
})
