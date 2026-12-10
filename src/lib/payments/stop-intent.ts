import { stripe } from '@/lib/payments/stripe'

// Before an unpaid card order is released, its Stripe payment must be stopped, or
// it could still be paid after its items and discounts went back.
//   stopped:    no payment happened and none can now (cancelled, or already was)
//   succeeded:  paid; the webhook will mark the order
//   processing: money on its way (some methods take days); leave the order alone
// Throws when Stripe cannot be reached: the caller must then release nothing.
export type StopIntentResult = 'stopped' | 'succeeded' | 'processing'

export async function stopUnpaidIntent(paymentIntentId: string): Promise<StopIntentResult> {
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId)
  if (intent.status === 'succeeded') return 'succeeded'
  if (intent.status === 'processing') return 'processing'
  if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(paymentIntentId)
  return 'stopped'
}

/**
 * Before an order switches from card to bank transfer or crypto, its card payment is stopped,
 * so a stale tab cannot still take card money for it. Returns why the switch must not happen
 * ('paying': a card payment went through or is going through; 'unknown': Stripe could not be
 * reached), or null when the switch can go ahead.
 */
export async function stopCardPaymentBeforeSwitch(order: {
  paymentProvider: string | null
  paymentRef: string | null
}): Promise<'paying' | 'unknown' | null> {
  if (order.paymentProvider !== 'stripe' || !order.paymentRef) return null
  try {
    return (await stopUnpaidIntent(order.paymentRef)) === 'stopped' ? null : 'paying'
  } catch (err) {
    console.error('[payments] Could not stop the card payment before switching method:', err)
    return 'unknown'
  }
}

export const SWITCH_REFUSED = {
  paying: { error: 'A card payment for this order is already going through', status: 409 },
  unknown: { error: 'Could not confirm the card payment state, please try again', status: 503 },
} as const
