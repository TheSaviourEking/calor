// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'

// Spec 4.7 and 5.3: no age wall in the proxy, /age-gate is a safe 308 to the real page,
// and every response the proxy produces carries the X-Robots-Tag for its route and host.

interface Call {
  host?: string
  method?: string
  cookies?: Record<string, string>
}

function call(path: string, { host = 'calo.one', method = 'GET', cookies }: Call = {}) {
  const headers = new Headers({ host })
  if (cookies) {
    headers.set('cookie', Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '))
  }
  return proxy(new NextRequest(`https://${host}${path}`, { method, headers }))
}

/** The redirect target as path + query, or null when the response is not a redirect. */
function target(res: Response): string | null {
  const location = res.headers.get('location')
  if (!location) return null
  const url = new URL(location)
  return url.pathname + url.search
}

const verified = { calor_age_verified: '1' }

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('proxy: no age wall', () => {
  it.each(['/', '/shop', '/product/x'])('lets a cookieless visitor read %s', (path) => {
    const res = call(path)
    expect(res.headers.get('location')).toBeNull()
    expect(res.status).toBe(200)
  })
})

describe('proxy: /age-gate', () => {
  it('sends the visitor to callbackUrl with a 308, with and without the cookie', () => {
    for (const cookies of [undefined, verified]) {
      const res = call('/age-gate?callbackUrl=%2Fshop', { cookies })
      expect(res.status).toBe(308)
      expect(target(res)).toBe('/shop')
    }
  })

  it('keeps the query of the target', () => {
    const res = call('/age-gate?callbackUrl=%2Fshop%3Fcategory%3Dx')
    expect(res.status).toBe(308)
    expect(target(res)).toBe('/shop?category=x')
  })

  it('accepts returnTo', () => {
    const res = call('/age-gate?returnTo=%2Fcheckout')
    expect(res.status).toBe(308)
    expect(target(res)).toBe('/checkout')
  })

  it('falls back to returnTo when callbackUrl is empty', () => {
    const res = call('/age-gate?callbackUrl=&returnTo=%2Fcheckout')
    expect(res.status).toBe(308)
    expect(target(res)).toBe('/checkout')
  })

  it('sends a bare /age-gate home', () => {
    const res = call('/age-gate')
    expect(res.status).toBe(308)
    expect(target(res)).toBe('/')
  })

  it.each([
    '//evil.example',
    '/\\evil.example',
    '/%0d%0aSet-Cookie:x',
    'https://evil.example',
    '/age-gate?callbackUrl=%2Fshop',
    '/age-gate',
  ])('sends an unsafe or looping target %s home', (value) => {
    const res = call(`/age-gate?callbackUrl=${encodeURIComponent(value)}`)
    expect(res.status).toBe(308)
    expect(target(res)).toBe('/')
    expect(new URL(res.headers.get('location')!).host).toBe('calo.one')
  })
})

describe('proxy: login redirect', () => {
  it('sends a visitor without a session from a protected page to the login form', () => {
    for (const cookies of [undefined, verified]) {
      const res = call('/account/orders', { cookies })
      expect(target(res)).toBe('/account?redirect=%2Faccount%2Forders')
    }
  })

  it('lets a signed-in visitor through', () => {
    const res = call('/account/orders', { cookies: { calor_session: 'x' } })
    expect(res.headers.get('location')).toBeNull()
  })
})

describe('proxy: X-Robots-Tag', () => {
  // Every exit path of the proxy, with its route's header on an indexable deployment.
  const exits: Array<[string, Call, string | null]> = [
    ['/', {}, null], // pass-through, INDEX
    ['/shop', {}, null],
    ['/product/x', {}, null],
    ['/search', {}, 'noindex'], // pass-through, NOINDEX utility
    ['/shop/kink-fetish', {}, 'noindex'],
    ['/api/products', {}, 'noindex, nofollow'], // API early return
    ['/api/products', { method: 'OPTIONS' }, 'noindex, nofollow'], // CORS preflight
    ['/age-gate?callbackUrl=%2Fshop', {}, 'noindex, nofollow'], // 308
    ['/account/orders', {}, 'noindex, nofollow'], // login redirect
    ['/account/orders', { cookies: { calor_session: 'x' } }, 'noindex, nofollow'], // PRIVATE pass-through
    ['/api/couples', { method: 'POST' }, 'noindex, nofollow'], // switched-off 404 JSON
    ['/registry', {}, 'noindex, nofollow'], // switched-off rewrite
    ['/_switched-off', {}, 'noindex, nofollow'], // the rewrite target's own pass
  ]

  describe('calo.one with the switch on', () => {
    it.each(exits)('%s %o', (path, init, expected) => {
      vi.stubEnv('SEARCH_INDEXING', 'on')
      expect(call(path, init).headers.get('x-robots-tag')).toBe(expected)
    })

    it('ignores the port and case of the host', () => {
      vi.stubEnv('SEARCH_INDEXING', 'on')
      expect(call('/shop', { host: 'CALO.ONE:443' }).headers.get('x-robots-tag')).toBeNull()
    })
  })

  describe('calo.one with the switch off', () => {
    it.each(exits)('%s %o', (path, init) => {
      vi.stubEnv('SEARCH_INDEXING', '')
      expect(call(path, init).headers.get('x-robots-tag')).toBe('noindex, nofollow')
    })
  })

  describe('staging.calo.one, even with the switch on', () => {
    it.each(exits)('%s %o', (path, init) => {
      vi.stubEnv('SEARCH_INDEXING', 'on')
      expect(call(path, { ...init, host: 'staging.calo.one' }).headers.get('x-robots-tag')).toBe(
        'noindex, nofollow'
      )
    })
  })

  it('marks every API response noindex, nofollow', () => {
    vi.stubEnv('SEARCH_INDEXING', 'on')
    for (const path of ['/api/products', '/api/orders', '/api/age-confirmation', '/api/registry/x']) {
      expect(call(path).headers.get('x-robots-tag'), path).toBe('noindex, nofollow')
    }
  })

  it('marks switched-off responses noindex, nofollow on every host', () => {
    vi.stubEnv('SEARCH_INDEXING', 'on')
    for (const host of ['calo.one', 'staging.calo.one', 'localhost:3000']) {
      const api = call('/api/couples', { host })
      expect(api.status).toBe(404)
      expect(api.headers.get('x-robots-tag'), host).toBe('noindex, nofollow')
      const page = call('/registry', { host })
      expect(page.headers.get('x-middleware-rewrite')).toMatch(/\/_switched-off$/)
      expect(page.headers.get('x-robots-tag'), host).toBe('noindex, nofollow')
    }
  })
})

describe('proxy: security headers', () => {
  it('still sets them on pages', () => {
    const res = call('/shop')
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })
})
