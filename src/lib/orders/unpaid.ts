import { db } from '@/lib/db'
import { cancelOrderAndRelease } from '@/lib/orders/lifecycle'
import { sendUnpaidOrderCancelled } from '@/lib/email'
import { stopUnpaidIntent } from '@/lib/payments/stop-intent'
import { UNPAID_BANK_TRANSFER_DAYS, UNPAID_CHECKOUT_HOURS } from '@/lib/orders/unpaid-limits'

const HOUR = 60 * 60 * 1000
// Orders are read a page at a time, moving past ones left alone (so they never block newer
// ones); a run stops after MAX_PAGES and the next run carries on.
const PAGE = 100
const MAX_PAGES = 10

export interface ExpiryResult {
  bankTransfers: number
  checkouts: number
  skipped: number
  failed: number
  // Paid at Stripe but still PENDING here: the payment webhook did not arrive. Needs a human.
  needsAttention: number
}

async function* pages<T extends { id: string }>(read: (cursor: string | undefined) => Promise<T[]>) {
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await read(cursor)
    if (rows.length === 0) return
    yield rows
    if (rows.length < PAGE) return
    cursor = rows[rows.length - 1].id
  }
}

const after = (cursor: string | undefined): { cursor?: { id: string }; skip?: number } =>
  cursor ? { cursor: { id: cursor }, skip: 1 } : {}

/**
 * Cancels unpaid orders that have held their items and discounts too long, so they go back:
 * - bank transfers UNPAID_BANK_TRANSFER_DAYS after the bank details were issued (the buyer
 *   is told by email)
 * - card checkouts, and checkouts where no way to pay was chosen, after UNPAID_CHECKOUT_HOURS,
 *   once Stripe confirms nothing was paid
 * Crypto orders are left to Coinbase, whose expired charges cancel themselves.
 */
export async function expireUnpaidOrders(now: Date = new Date()): Promise<ExpiryResult> {
  const result: ExpiryResult = { bankTransfers: 0, checkouts: 0, skipped: 0, failed: 0, needsAttention: 0 }

  // Issuing bank details is the order's last change while it waits for the money, so
  // updatedAt is when the buyer was given the 7 days
  const bankDeadline = new Date(now.getTime() - UNPAID_BANK_TRANSFER_DAYS * 24 * HOUR)
  for await (const orders of pages((cursor) =>
    db.order.findMany({
      where: { status: 'PENDING', paymentProvider: 'bank_transfer', updatedAt: { lt: bankDeadline } },
      select: {
        id: true,
        reference: true,
        paymentRef: true,
        guestEmail: true,
        loyaltyPointsUsed: true,
        promotionId: true,
        customer: { select: { email: true, firstName: true } },
      },
      orderBy: { id: 'asc' },
      take: PAGE,
      ...after(cursor),
    })
  )) {
    for (const order of orders) {
      try {
        const usedGiftCard =
          (await db.giftCardTransaction.count({ where: { orderId: order.id, type: 'redemption' } })) > 0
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
            returned: {
              points: order.loyaltyPointsUsed > 0,
              giftCard: usedGiftCard,
              promoCode: order.promotionId !== null,
            },
          }).catch((err) => console.error('[unpaid-orders] Cancelled, but the email failed:', { orderId: order.id, err }))
        }
      } catch (err) {
        result.failed++
        console.error('[unpaid-orders] Could not cancel a bank transfer order:', { orderId: order.id, err })
      }
    }
  }

  const checkoutDeadline = new Date(now.getTime() - UNPAID_CHECKOUT_HOURS * HOUR)
  for await (const orders of pages((cursor) =>
    db.order.findMany({
      where: {
        status: 'PENDING',
        OR: [{ paymentProvider: null }, { paymentProvider: 'stripe' }],
        createdAt: { lt: checkoutDeadline },
      },
      select: { id: true, reference: true, paymentProvider: true, paymentRef: true },
      orderBy: { id: 'asc' },
      take: PAGE,
      ...after(cursor),
    })
  )) {
    for (const order of orders) {
      try {
        if (order.paymentProvider === 'stripe' && order.paymentRef) {
          const state = await stopUnpaidIntent(order.paymentRef)
          if (state === 'succeeded') {
            result.needsAttention++
            console.error(
              '[unpaid-orders] Paid at Stripe but still PENDING: the payment webhook did not arrive. Check it in Stripe and mark the order paid in admin.',
              { orderId: order.id, reference: order.reference }
            )
            continue
          }
          // Money on its way: the webhook settles it
          if (state === 'processing') {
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
  }

  return result
}
