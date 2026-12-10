import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/auth/session'
import { canAccessOrder } from '@/lib/orders/access'
import { cancelOrderAndRelease } from '@/lib/orders/lifecycle'
import { stripe } from '@/lib/payments/stripe'

// The buyer abandons an unpaid order (for example by starting checkout again):
// everything it reserved goes back.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const body = await request.json().catch(() => null)
    const guestEmail: unknown = body && typeof body === 'object' ? body.guestEmail : undefined

    const order = await db.order.findUnique({ where: { id } })
    const session = await getSession()

    // Same response for "missing" and "not yours" so order ids cannot be probed
    if (!order || !canAccessOrder(order, { customerId: session?.customerId, guestEmail })) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    // Already cancelled: everything it held is back, so the buyer can go on
    if (order.status === 'CANCELLED') {
      return NextResponse.json({ success: true, cancelled: false })
    }

    // The codes tell checkout what to do next:
    // ORDER_PAID: paid, so the buyer belongs on its confirmation page
    // ORDER_CLOSED: long past checkout (being packed, shipped, refunded); nothing to wait for
    // PAYMENT_PENDING / PAYMENT_PROCESSING: still holds its points, gift card money and promo use
    if (order.status === 'PAYMENT_RECEIVED') {
      return NextResponse.json({ error: 'This order is already paid', code: 'ORDER_PAID' }, { status: 409 })
    }
    if (order.status !== 'PENDING') {
      return NextResponse.json({ error: 'This order can no longer be cancelled', code: 'ORDER_CLOSED' }, { status: 409 })
    }

    // Crypto and bank payments can be in flight without anything we can check
    // here, so these orders are never auto-cancelled: an expired charge
    // cancels itself via the Coinbase webhook, and an admin cancels an unpaid
    // bank transfer.
    if (order.paymentProvider === 'coinbase' || order.paymentProvider === 'bank_transfer') {
      return NextResponse.json(
        {
          error: 'This order may already be paid and cannot be cancelled here',
          code: 'PAYMENT_PENDING',
          reference: order.reference,
        },
        { status: 409 }
      )
    }

    if (order.paymentProvider === 'stripe' && order.paymentRef) {
      try {
        const intent = await stripe.paymentIntents.retrieve(order.paymentRef)
        // Paid, the webhook just has not arrived yet: never offer a second order
        if (intent.status === 'succeeded') {
          return NextResponse.json({ error: 'This order is already paid', code: 'ORDER_PAID' }, { status: 409 })
        }
        // Some payment methods stay "processing" for days; the money is on its way
        if (intent.status === 'processing') {
          return NextResponse.json(
            { error: 'Payment is already in progress for this order', code: 'PAYMENT_PROCESSING', reference: order.reference },
            { status: 409 }
          )
        }
        if (intent.status !== 'canceled') {
          await stripe.paymentIntents.cancel(order.paymentRef)
        }
      } catch (err) {
        // A failure here must not release an order that might be paid
        console.error('[ORDER] Failed to cancel payment intent:', err)
        return NextResponse.json({ error: 'Could not confirm the payment state, please try again' }, { status: 503 })
      }
    }

    const cancelled = await cancelOrderAndRelease(order.id, order.paymentRef)

    return NextResponse.json({ success: true, cancelled })
  } catch (error) {
    console.error('Order cancel error:', error)
    return NextResponse.json({ error: 'Failed to cancel order' }, { status: 500 })
  }
}
