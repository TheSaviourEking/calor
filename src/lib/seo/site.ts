/** The production origin. A constant on purpose (spec 5.7): never read from the environment. */
export const SITE_URL = 'https://calo.one'

const INDEXING_SWITCH = 'SEARCH_INDEXING'

/**
 * May a response be indexed? Only when the host (lowercased, port stripped) is exactly
 * `calo.one` and the runtime setting SEARCH_INDEXING is exactly `on`. Everything else fails
 * closed. The key is a variable so no build step can inline the value.
 */
export function isIndexable(host: string | null | undefined): boolean {
  if (!host) return false
  const hostname = host.toLowerCase().replace(/:\d+$/, '')
  if (hostname !== 'calo.one') return false
  return process.env[INDEXING_SWITCH] === 'on'
}

export function absoluteUrl(pathOrUrl: string): string {
  return new URL(pathOrUrl, SITE_URL).href
}

// Blog paths come from here so the move to /journal is a one-place change.
export const BLOG_INDEX_PATH = '/blog'
export function blogPostPath(slug: string): string {
  return `${BLOG_INDEX_PATH}/${slug}`
}
