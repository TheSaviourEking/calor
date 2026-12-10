// How long an unpaid order holds its items, points, gift card money and promo use.
// Shown to buyers (bank transfer email, confirmation page), so change the copy with it.
export const UNPAID_BANK_TRANSFER_DAYS = 7
// Card orders, and orders where no way to pay was chosen, are abandoned checkouts
export const UNPAID_CHECKOUT_HOURS = 24

/** What a cancelled unpaid order gives back, in plain sentences; only what it actually used. */
export function returnedLines(returned: { points: boolean; giftCard: boolean; promoCode: boolean }): string[] {
  const lines: string[] = []
  if (returned.points) lines.push('The loyalty points it used are back in your account.')
  if (returned.giftCard) lines.push('The gift card money it used is back on your gift card.')
  if (returned.promoCode) lines.push('The promo code it used can be used again.')
  return lines
}
