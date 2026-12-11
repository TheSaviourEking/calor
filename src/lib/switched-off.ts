/**
 * Features that are switched off: every page and API under these paths answers 404.
 *
 * Wellness (with Smart Toys, which runs on its APIs), VIP, Gift Registry and Couples failed
 * end-to-end testing on staging on 2026-12-08: most of what they promise is not built, and
 * their APIs had open security holes (account lookup by email, private data readable without
 * login, self-awarded points, gifts marked bought without paying). Their code stays in the
 * repo for the rebuild. A feature comes back by deleting its paths here, in a reviewed change,
 * once it works end to end and its holes are closed. This is deliberately code, not a setting.
 */
export const SWITCHED_OFF_PATHS = [
  // Wellness and Smart Toys
  '/account/wellness',
  '/account/toys',
  '/admin/wellness-test',
  '/api/wellness',
  // VIP
  '/account/vip',
  '/admin/vip',
  '/api/vip',
  // Gift Registry
  '/registry',
  '/api/registry',
  // Couples
  '/account/couple',
  '/api/couples',
  // Subscriptions, Consultations and Referrals, switched off 2026-12-10 by the founder:
  // subscription plans would take payment with no catalogue to fill a box, consultations
  // book without payment and have no consultants, referrals reward nothing.
  '/subscriptions',
  '/api/subscriptions',
  '/admin/subscriptions',
  '/consultations',
  '/api/consultations',
  '/api/consultants',
  '/admin/consultations',
  '/account/referrals',
  '/api/referrals',
] as const

/** Where the proxy rewrites switched-off pages; no route exists there, so the 404 page renders. */
export const SWITCHED_OFF_REWRITE = '/_switched-off'

function normalise(pathname: string): string {
  let path = pathname
  try {
    path = decodeURIComponent(pathname)
  } catch {
    // Malformed encoding: no route would match it either, so compare it as written.
  }
  path = path.toLowerCase().replace(/\/{2,}/g, '/')
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

export function isSwitchedOff(pathname: string): boolean {
  const path = normalise(pathname)
  return SWITCHED_OFF_PATHS.some((prefix) => path === prefix || path.startsWith(prefix + '/'))
}
