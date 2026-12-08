// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest'
import { isIndexable, absoluteUrl, SITE_URL, BLOG_INDEX_PATH, blogPostPath } from '@/lib/seo/site'

afterEach(() => vi.unstubAllEnvs())

describe('isIndexable', () => {
  it('is true only for host calo.one with SEARCH_INDEXING=on', () => {
    expect(isIndexable('calo.one')).toBe(false)
    vi.stubEnv('SEARCH_INDEXING', 'on')
    expect(isIndexable('calo.one')).toBe(true)
  })

  it('lowercases the host and strips the port', () => {
    vi.stubEnv('SEARCH_INDEXING', 'on')
    expect(isIndexable('CALO.ONE:443')).toBe(true)
    expect(isIndexable('calo.one:443')).toBe(true)
  })

  it.each(['staging.calo.one', 'www.calo.one', 'calo.one.', 'calo.one.evil.example', '', null, undefined])(
    'is false for host %j even when the switch is on',
    (host) => {
      vi.stubEnv('SEARCH_INDEXING', 'on')
      expect(isIndexable(host)).toBe(false)
    },
  )

  it.each(['On', 'true', 'on ', 'ON', '1', ''])('is false for switch value %j', (value) => {
    vi.stubEnv('SEARCH_INDEXING', value)
    expect(isIndexable('calo.one')).toBe(false)
  })

  it('is false when the switch is unset', () => {
    vi.stubEnv('SEARCH_INDEXING', undefined)
    expect(isIndexable('calo.one')).toBe(false)
  })
})

describe('urls', () => {
  it('has the fixed site url', () => {
    expect(SITE_URL).toBe('https://calo.one')
  })
  it('makes absolute urls', () => {
    expect(absoluteUrl('/x')).toBe('https://calo.one/x')
    expect(absoluteUrl('https://other.example/y')).toBe('https://other.example/y')
  })
  it('builds blog paths from one place', () => {
    expect(BLOG_INDEX_PATH).toBe('/blog')
    expect(blogPostPath('hello')).toBe('/blog/hello')
  })
})
