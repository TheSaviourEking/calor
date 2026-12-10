import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { discountForPromo } from '@/lib/orders/pricing'

export interface AppliedPromo {
  id: string
  code: string
  name: string
  type: 'percentage' | 'fixed' | 'free_shipping'
  value: number
  discountCents: number
  maxDiscountCents?: number | null
  minOrderCents?: number | null
}

export interface AppliedGiftCard {
  id: string
  code: string
  balanceCents: number
  appliedCents: number
}

export interface AppliedPoints {
  pointsUsed: number
  discountCents: number  // 1 point = 1 cent
}

interface CheckoutState {
  promoCode: AppliedPromo | null
  giftCard: AppliedGiftCard | null
  loyaltyPoints: AppliedPoints | null
  availablePoints: number  // Customer's available loyalty points

  // Actions
  applyPromo: (promo: AppliedPromo) => void
  removePromo: () => void
  applyGiftCard: (giftCard: AppliedGiftCard, maxAmount: number) => void
  removeGiftCard: () => void
  applyPoints: (points: number, maxDiscountCents: number) => void
  removePoints: () => void
  setAvailablePoints: (points: number) => void
  clearAll: () => void

  // Same order and rules as the server's priceOrder (src/lib/orders/pricing.ts): promo, then
  // points, then gift card, each only up to what is left to pay. Free shipping covers
  // shipping only, never gift wrapping.
  getTotalDiscount: (subtotal: number, shipping: number, wrapping: number) => {
    // False when the bag is below the promo's minimum: the server would refuse it
    promoApplies: boolean
    promoDiscount: number
    giftCardDiscount: number
    pointsDiscount: number
    total: number
  }
}

export const useCheckoutStore = create<CheckoutState>()(
  persist(
    (set, get) => ({
      promoCode: null,
      giftCard: null,
      loyaltyPoints: null,
      availablePoints: 0,

      applyPromo: (promo) => set({ promoCode: promo }),

      removePromo: () => set({ promoCode: null }),

      applyGiftCard: (giftCard, maxAmount) => set({
        giftCard: {
          ...giftCard,
          appliedCents: Math.min(giftCard.balanceCents, maxAmount),
        }
      }),

      removeGiftCard: () => set({ giftCard: null }),

      applyPoints: (points, maxDiscountCents) => {
        const maxPoints = Math.min(points, get().availablePoints)
        const actualDiscount = Math.min(Math.floor(maxPoints), maxDiscountCents)
        set({
          loyaltyPoints: {
            pointsUsed: actualDiscount, // 1 point = 1 cent
            discountCents: actualDiscount,
          }
        })
      },

      removePoints: () => set({ loyaltyPoints: null }),

      setAvailablePoints: (points) => set({ availablePoints: points }),

      clearAll: () => set({
        promoCode: null,
        giftCard: null,
        loyaltyPoints: null,
      }),

      getTotalDiscount: (subtotal, shipping, wrapping) => {
        const state = get()
        const minimum = state.promoCode?.minOrderCents ?? null
        const promoApplies = !!state.promoCode && (minimum === null || subtotal >= minimum)
        const promoDiscount = promoApplies && state.promoCode ? discountForPromo(state.promoCode, subtotal, shipping) : 0
        let remaining = Math.max(0, subtotal + shipping + wrapping - promoDiscount)

        const pointsDiscount = state.loyaltyPoints ? Math.min(state.loyaltyPoints.pointsUsed, remaining) : 0
        remaining -= pointsDiscount

        const giftCardDiscount = state.giftCard ? Math.min(state.giftCard.balanceCents, remaining) : 0
        remaining -= giftCardDiscount

        return { promoApplies, promoDiscount, giftCardDiscount, pointsDiscount, total: remaining }
      },
    }),
    {
      name: 'calor-checkout',
      // Version 1 (2026-12-10): discounts saved before the estimate matched the server are
      // dropped once, so none is shown with an outdated amount; the buyer applies them again
      version: 1,
      migrate: () => ({ promoCode: null, giftCard: null, loyaltyPoints: null, availablePoints: 0 }),
    }
  )
)
