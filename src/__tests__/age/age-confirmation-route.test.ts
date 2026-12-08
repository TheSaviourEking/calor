import { describe, it, expect, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as route from '@/app/api/age-confirmation/route'

function post(url: string, headers: Record<string, string> = {}) {
  return route.POST(new NextRequest(url, { method: 'POST', headers }))
}

describe('POST /api/age-confirmation', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('sets the cookie: Path, Max-Age, SameSite=Lax, readable by script', async () => {
    const res = await post('https://calo.one/api/age-confirmation', { accept: 'application/json' })
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toContain('calor_age_verified=1')
    expect(cookie).toMatch(/Path=\//i)
    expect(cookie).toMatch(/Max-Age=31536000/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
    expect(cookie).not.toMatch(/HttpOnly/i)
  })

  it('is Secure only in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect((await post('https://calo.one/api/age-confirmation')).headers.get('set-cookie')).toMatch(/Secure/i)
    vi.stubEnv('NODE_ENV', 'development')
    expect((await post('http://localhost:3000/api/age-confirmation')).headers.get('set-cookie')).not.toMatch(/Secure/i)
  })

  it('answers script requests with 204', async () => {
    const res = await post('https://calo.one/api/age-confirmation', { accept: 'application/json' })
    expect(res.status).toBe(204)
  })

  it('redirects a form post back to the same-origin Referer path', async () => {
    const res = await post('https://calo.one/api/age-confirmation', { referer: 'https://calo.one/shop?category=x' })
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/shop?category=x')
  })

  it('on staging, returns to staging (compares with the request origin, not SITE_URL)', async () => {
    const res = await post('https://staging.calo.one/api/age-confirmation', { referer: 'https://staging.calo.one/shop' })
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/shop')
  })

  it.each([
    ['a foreign Referer', { referer: 'https://evil.example/shop' }],
    ['no Referer', {}],
    ['a protocol-relative path', { referer: 'https://calo.one//evil.example' }],
    ['an unparsable Referer', { referer: 'not a url' }],
  ])('falls back to / for %s', async (_n, headers) => {
    const res = await post('https://calo.one/api/age-confirmation', headers)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/')
  })

  describe('behind the standalone server (internal request URL, public Host header)', () => {
    const internal = 'http://localhost:3000/api/age-confirmation'
    const host = 'staging.calo.one'

    it('returns to the Referer path on the visitor host with a relative Location', async () => {
      const res = await post(internal, { host, referer: 'https://staging.calo.one/shop?category=x' })
      expect(res.status).toBe(303)
      expect(res.headers.get('location')).toBe('/shop?category=x')
      expect(res.headers.get('set-cookie')).toContain('calor_age_verified=1')
    })

    it('sends a foreign Referer to /', async () => {
      const res = await post(internal, { host, referer: 'https://evil.example/x' })
      expect(res.status).toBe(303)
      expect(res.headers.get('location')).toBe('/')
    })

    it('never puts localhost in Location', async () => {
      const cases: Record<string, string>[] = [{ host }, { host, referer: 'https://staging.calo.one/a' }, { host, referer: 'https://evil.example/x' }]
      for (const headers of cases) {
        const res = await post(internal, headers)
        expect(res.headers.get('location')).not.toContain('localhost')
      }
    })
  })

  it('has no GET handler, so GET is 405', () => {
    expect((route as Record<string, unknown>).GET).toBeUndefined()
  })
})
