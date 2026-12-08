// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let hostValue: string | null = 'calo.one'
vi.mock('next/headers', () => ({
  headers: async () => new Headers(hostValue === null ? {} : { host: hostValue }),
}))

import robots, { dynamic } from '@/app/robots'

const DISALLOW = ['/api/', '/admin', '/account/', '/checkout', '/host', '/returns']

beforeEach(() => {
  hostValue = 'calo.one'
})
afterEach(() => vi.unstubAllEnvs())

describe('robots', () => {
  it('is force-dynamic', () => {
    expect(dynamic).toBe('force-dynamic')
  })

  it('switch off: one open group and no sitemap', async () => {
    const r = await robots()
    expect(r.rules).toEqual([{ userAgent: '*', allow: '/' }])
    expect(r.sitemap).toBeUndefined()
  })

  it('staging host with the switch on is still closed', async () => {
    vi.stubEnv('SEARCH_INDEXING', 'on')
    hostValue = 'staging.calo.one'
    const r = await robots()
    expect(r.rules).toEqual([{ userAgent: '*', allow: '/' }])
    expect(r.sitemap).toBeUndefined()
  })

  it('switch on: three groups with the same rules and the sitemap line', async () => {
    vi.stubEnv('SEARCH_INDEXING', 'on')
    const r = await robots()
    const rules = r.rules as Array<{ userAgent: string[]; allow: string; disallow: string[] }>
    expect(rules).toHaveLength(3)
    for (const rule of rules) {
      expect(rule.allow).toBe('/')
      expect(rule.disallow).toEqual(DISALLOW)
    }
    expect(rules[0].userAgent).toEqual([
      '*', 'Googlebot', 'Bingbot', 'Applebot', 'OAI-SearchBot', 'Claude-SearchBot',
      'PerplexityBot', 'Amzn-SearchBot', 'Meta-WebIndexer', 'facebookexternalhit', 'Twitterbot',
    ])
    expect(rules[1].userAgent).toEqual(['ChatGPT-User', 'Claude-User', 'Perplexity-User', 'Meta-ExternalFetcher', 'Amzn-User'])
    expect(rules[2].userAgent).toEqual(
      ['GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'Meta-ExternalAgent', 'Amazonbot', 'CCBot'],
    )
    expect(r.sitemap).toBe('https://calo.one/sitemap.xml')
  })
})
