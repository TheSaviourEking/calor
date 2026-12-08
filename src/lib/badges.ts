/**
 * Product badges that may be shown to customers. "bestseller" is an unearned
 * claim (no sales ranking exists), so it is never displayed.
 */
export function visibleBadge(badge: string | null | undefined): string | null {
  if (!badge) return null
  return badge.toLowerCase() === 'bestseller' ? null : badge
}
