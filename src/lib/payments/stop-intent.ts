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
