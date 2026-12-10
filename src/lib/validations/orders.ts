import { z } from 'zod'
import { shippingCountry } from '@/lib/shipping/countries'

const orderItemSchema = z.object({
  productId: z.string().min(1, 'Product ID is required'),
  variantId: z.string().optional(),
  quantity: z.number().int().min(1).max(99),
})

// Only countries in SHIPPING_COUNTRIES are accepted; each decides whether a postcode is
// needed and which states exist.
const shippingAddressSchema = z
  .object({
    id: z.string().optional(),
    line1: z.string().min(1, 'Address line 1 is required'),
    line2: z.string().optional().nullable(),
    city: z.string().min(1, 'City is required'),
    state: z.string().optional().nullable(),
    postcode: z.string().optional().nullable(),
    country: z.string().min(2).max(2, 'Country must be a 2-letter code'),
  })
  .superRefine((address, ctx) => {
    const country = shippingCountry(address.country)
    if (!country) {
      ctx.addIssue({ code: 'custom', path: ['country'], message: "We don't ship to this country yet" })
      return
    }
    if (country.postcodeRequired && !address.postcode?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['postcode'], message: 'Postcode is required' })
    }
    if (country.states && !country.states.includes(address.state ?? '')) {
      ctx.addIssue({ code: 'custom', path: ['state'], message: 'Please choose your state' })
    }
  })

// The buyer is derived from the session in the route, never from this body.
// guestEmail is only used when there is no session.
export const orderCreateSchema = z.object({
  items: z.array(orderItemSchema).min(1, 'At least one item is required').max(50),
  shippingAddress: shippingAddressSchema,
  paymentMethod: z.enum(['card', 'bank', 'crypto']),
  guestEmail: z.string().email().optional().nullable(),
  isGift: z.boolean().default(false),
  giftMessage: z.string().max(500).optional().nullable(),
  giftWrappingId: z.string().optional().nullable(),
  isAnonymousGift: z.boolean().default(false),
  recipientEmail: z.string().email().optional().nullable(),
  loyaltyPointsUsed: z.number().int().min(0).optional(),
  promoCodeId: z.string().optional().nullable(),
  giftCardId: z.string().optional().nullable(),
  giftCardAppliedCents: z.number().int().min(0).optional(),
})

export type OrderCreate = z.infer<typeof orderCreateSchema>
