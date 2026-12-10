import { isSwitchedOff } from '@/lib/switched-off'

export type RouteClass = 'index' | 'noindex' | 'private' | 'switched-off'

interface Rule {
  pattern: string
  cls: RouteClass
}

/** Pages that redirect elsewhere; they deliberately have no rule. */
export const REDIRECTED_PATHS = ['/education'] as const

/** Categories whose pages are noindex (unfinished or kept out of search). */
export const NOINDEX_CATEGORY_SLUGS = ['bundles', 'kink-fetish'] as const

/** Categories whose products are kept out of search and the sitemap. */
export const SEARCH_EXCLUDED_CATEGORIES = ['kink-fetish'] as const

export function isSearchExcludedCategory(slug: string): boolean {
  return (SEARCH_EXCLUDED_CATEGORIES as readonly string[]).includes(slug)
}

/** Fixed sitemap entries; every one must be an `index` route. */
export const STATIC_SITEMAP_PATHS: readonly string[] = [
  '/',
  '/shop',
  '/our-story',
  '/legal/privacy',
  '/legal/terms',
  '/legal/cookies',
  '/legal/returns',
  '/legal/discreet-billing',
]

/**
 * Ordered, first match wins (spec 6). `[x]` matches one segment; a trailing `/*` matches the
 * rest, including nothing. Anything not listed is `noindex`. Specific rules come before the
 * general ones they overlap (`/shop/bundles` before `/shop/[category]`, `/account` before
 * `/account/*`).
 */
const RULES: readonly Rule[] = [
  // NOINDEX that must beat a broader INDEX rule
  { pattern: '/shop/bundles', cls: 'noindex' },
  { pattern: '/shop/kink-fetish', cls: 'noindex' },

  // INDEX
  { pattern: '/', cls: 'index' },
  { pattern: '/shop', cls: 'index' },
  { pattern: '/shop/[category]', cls: 'index' },
  { pattern: '/product/[slug]', cls: 'index' },
  { pattern: '/our-story', cls: 'index' },
  { pattern: '/legal/privacy', cls: 'index' },
  { pattern: '/legal/terms', cls: 'index' },
  { pattern: '/legal/cookies', cls: 'index' },
  { pattern: '/legal/returns', cls: 'index' },
  { pattern: '/legal/discreet-billing', cls: 'index' },
  { pattern: '/blog', cls: 'index' },
  { pattern: '/blog/[slug]', cls: 'index' },

  // NOINDEX utility
  { pattern: '/search', cls: 'noindex' },
  { pattern: '/account', cls: 'noindex' },
  { pattern: '/forgot-password', cls: 'noindex' },
  { pattern: '/track-order', cls: 'noindex' },
  { pattern: '/support', cls: 'noindex' },
  { pattern: '/sitemap.xml', cls: 'noindex' },

  // NOINDEX unfinished
  { pattern: '/features', cls: 'noindex' },
  { pattern: '/changelog', cls: 'noindex' },
  { pattern: '/experience', cls: 'noindex' },
  { pattern: '/members', cls: 'noindex' },
  { pattern: '/consultations', cls: 'noindex' },
  { pattern: '/quiz', cls: 'noindex' },
  { pattern: '/subscriptions', cls: 'noindex' },
  { pattern: '/live', cls: 'noindex' },
  { pattern: '/live/[streamId]', cls: 'noindex' },
  { pattern: '/size-guide', cls: 'noindex' },
  { pattern: '/digital', cls: 'noindex' },
  { pattern: '/gifts', cls: 'noindex' },
  { pattern: '/gift-cards', cls: 'noindex' },

  // PRIVATE
  { pattern: '/account/*', cls: 'private' },
  { pattern: '/admin/*', cls: 'private' },
  { pattern: '/host/*', cls: 'private' },
  { pattern: '/checkout/*', cls: 'private' },
  { pattern: '/returns', cls: 'private' },
  { pattern: '/wishlist/[code]', cls: 'private' },
  { pattern: '/order/[reference]', cls: 'private' },
  { pattern: '/reset-password', cls: 'private' },
  { pattern: '/verify-email', cls: 'private' },
  { pattern: '/age-gate', cls: 'private' },
  // The proxy's rewrite target for switched-off pages (SWITCHED_OFF_REWRITE); renders the 404.
  { pattern: '/_switched-off', cls: 'private' },
  { pattern: '/api/*', cls: 'private' },
]

function segments(path: string): string[] {
  let decoded = path
  try {
    decoded = decodeURIComponent(path)
  } catch {
    // Malformed encoding: no route would match it either, so match it as written.
  }
  return decoded.toLowerCase().split('/').filter(Boolean)
}

function matches(pattern: string, path: string[]): boolean {
  const pat = segments(pattern)
  const rest = pat[pat.length - 1] === '*'
  const fixed = rest ? pat.slice(0, -1) : pat
  if (rest ? path.length < fixed.length : path.length !== fixed.length) return false
  return fixed.every((seg, i) => (seg.startsWith('[') && seg.endsWith(']') ? true : seg === path[i]))
}

/** The explicit rule for a path, or null when none applies (default class is `noindex`). */
export function ruleFor(pathname: string): Rule | null {
  const path = segments(pathname.split(/[?#]/)[0])
  return RULES.find((r) => matches(r.pattern, path)) ?? null
}

export function routeClass(pathname: string): RouteClass {
  if (isSwitchedOff(pathname)) return 'switched-off'
  return ruleFor(pathname)?.cls ?? 'noindex'
}

/** The `X-Robots-Tag` value for a response, or null for none (spec 5.3). */
export function robotsHeaderFor(pathname: string, indexable: boolean): string | null {
  const cls = routeClass(pathname)
  if (cls === 'switched-off' || !indexable) return 'noindex, nofollow'
  if (cls === 'index') return null
  if (cls === 'noindex') return 'noindex'
  return 'noindex, nofollow'
}
