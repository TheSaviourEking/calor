/**
 * Product badges that may be shown to customers. "bestseller" is an unearned
 * claim (no sales ranking exists), so it is never displayed.
 */
export function visibleBadge(badge: string | null | undefined): string | null {
  if (!badge?.trim()) return null
  return badge.trim().toLowerCase() === 'bestseller' ? null : badge
}

const BADGE_CLASS: Record<string, string> = {
  new: 'bg-charcoal text-warm-white',
  sale: 'bg-ember text-warm-white',
  'editors-pick': 'bg-gold text-charcoal',
}
const DEFAULT_BADGE_CLASS = 'bg-charcoal text-warm-white'

export interface ShownBadge {
  /** Text to print, hyphens as spaces ("editors-pick" → "editors pick"). */
  label: string
  /** Background and text colour classes for the badge. */
  className: string
}

/** The badge a product card or product page shows, or null when it shows none. */
export function shownBadge(badge: string | null | undefined): ShownBadge | null {
  const visible = visibleBadge(badge)?.trim()
  if (!visible) return null
  return {
    label: visible.replace(/-/g, ' '),
    className: BADGE_CLASS[visible.toLowerCase()] ?? DEFAULT_BADGE_CLASS,
  }
}
