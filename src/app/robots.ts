import type { MetadataRoute } from 'next'
import { headers } from 'next/headers'
import { isIndexable, SITE_URL } from '@/lib/seo/site'

// Decided per request: the host and the runtime switch (spec 5.5).
export const dynamic = 'force-dynamic'

const DISALLOW = ['/api/', '/admin', '/account/', '/checkout', '/host', '/returns']

// Crawlers that build a search index or a link preview.
const SEARCH_AGENTS = [
  '*',
  'Googlebot',
  'Bingbot',
  'Applebot',
  'OAI-SearchBot',
  'Claude-SearchBot',
  'PerplexityBot',
  'Amzn-SearchBot',
  'Meta-WebIndexer',
  'facebookexternalhit',
  'Twitterbot',
]

// Fetchers that read a page because a person asked an assistant about it.
const LIVE_ANSWER_AGENTS = ['ChatGPT-User', 'Claude-User', 'Perplexity-User', 'Meta-ExternalFetcher', 'Amzn-User']

// Crawlers that collect training data. Same rules today; kept apart so a later decision is a one-group edit.
const TRAINING_AGENTS = [
  'GPTBot',
  'ClaudeBot',
  'Google-Extended',
  'Applebot-Extended',
  'Meta-ExternalAgent',
  'Amazonbot',
  'CCBot',
]

export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get('host')
  if (!isIndexable(host)) {
    return { rules: [{ userAgent: '*', allow: '/' }] }
  }
  return {
    rules: [SEARCH_AGENTS, LIVE_ANSWER_AGENTS, TRAINING_AGENTS].map((userAgent) => ({
      userAgent,
      allow: '/',
      disallow: DISALLOW,
    })),
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
