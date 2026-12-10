import { db } from '@/lib/db'
import { cancelOrderAndRelease } from '@/lib/orders/lifecycle'
import { sendUnpaidOrderCancelled } from '@/lib/email'
import { stopUnpaidIntent } from '@/lib/payments/stop-intent'
import { UNPAID_BANK_TRANSFER_DAYS, UNPAID_CHECKOUT_HOURS } from '@/lib/orders/unpaid-limits'

const HOUR = 60 * 60 * 1000
// Each run handles at most this many orders per kind; the next run picks up the rest
const BATCH = 100

export interface ExpiryResult {
  bankTransfers: number
  checkouts: number
  skipped: number
  failed: number
}

/**
 * Cancels unpaid orders that have held their items and discounts too long, so they go back:
 * - bank transfers after UNPAID_BANK_TRANSFER_DAYS (the buyer is told by email)
 * - card checkouts, and checkouts where no way to pay was chosen, after UNPAID_CHECKOUT_HOURS,
 *   once Stripe confirms nothing was paid
 * Crypto orders are left to Coinbase, whose expired charges cancel themselves.
 */
export async function expireUnpaidOrders(now: Date = new Date()): Promise<ExpiryResult> {
  const result: ExpiryResult = { bankTransfers: 0, checkouts: 0, skipped: 0, failed: 0 }

  const bankTransfers = await db.order.findMany({
    where: {
      status: 'PENDING',
      paymentProvider: 'bank_transfer',
      createdAt: { lt: new Date(now.getTime() - UNPAID_BANK_TRANSFER_DAYS * 24 * HOUR) },
    },
    select: { id: true, reference: true, paymentRef: true, guestEmail: true, customer: { select: { email: true, firstName: true } } },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  })
  for (const order of bankTransfers) {
    try {
      // Scoped to the reference the buyer was given, like the webhooks
      if (!(await cancelOrderAndRelease(order.id, order.paymentRef))) {
        result.skipped++
        continue
      }
      result.bankTransfers++
      const email = order.customer?.email ?? order.guestEmail
      if (email) {
        await sendUnpaidOrderCancelled({
          customerEmail: email,
          customerName: order.customer?.firstName ?? 'there',
          orderReference: order.reference,
        }).catch((err) => console.error('[unpaid-orders] Cancelled, but the email failed:', { orderId: order.id, err }))
      }
    } catch (err) {
      result.failed++
      console.error('[unpaid-orders] Could not cancel a bank transfer order:', { orderId: order.id, err })
    }
  }

  const checkouts = await db.order.findMany({
    where: {
      status: 'PENDING',
      OR: [{ paymentProvider: null }, { paymentProvider: 'stripe' }],
      createdAt: { lt: new Date(now.getTime() - UNPAID_CHECKOUT_HOURS * HOUR) },
    },
    select: { id: true, paymentProvider: true, paymentRef: true },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  })
  for (const order of checkouts) {
    try {
      if (order.paymentProvider === 'stripe' && order.paymentRef) {
        // Paid or on its way: the webhook settles it, never release it here
        if ((await stopUnpaidIntent(order.paymentRef)) !== 'stopped') {
          result.skipped++
          continue
        }
      }
      if (await cancelOrderAndRelease(order.id, order.paymentRef)) result.checkouts++
      else result.skipped++
    } catch (err) {
      // Includes Stripe being unreachable: nothing is released, the next run tries again
      result.failed++
      console.error('[unpaid-orders] Could not cancel an unpaid checkout:', { orderId: order.id, err })
    }
  }

  return result
}
