// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'
import { isSwitchedOff, SWITCHED_OFF_PATHS } from '@/lib/switched-off'

// Wellness, VIP, Gift Registry and Couples failed end-to-end testing on staging
// (2026-12-08) and their APIs had open security holes. They are switched off: every
// page and API under these paths answers 404 until each is rebuilt and switched back on.

function call(path: string, init?: { method?: string; cookies?: Record<string, string> }) {
  const headers = new Headers()
  if (init?.cookies) {
    headers.set('cookie', Object.entries(init.cookies).map(([k, v]) => `${k}=${v}`).join('; '))
  }
  return proxy(new NextRequest(`http://localhost${path}`, { method: init?.method ?? 'GET', headers }))
}

const signedIn = { calor_age_verified: '1', calor_session: 'x' }

describe('isSwitchedOff', () => {
  it.each([
    '/account/wellness', '/account/vip', '/account/couple', '/account/toys',
    '/registry', '/registry/new', '/registry/some-slug', '/registry/some-slug/manage',
    '/admin/vip', '/admin/wellness-test',
    '/api/wellness/patterns', '/api/wellness/challenges/abc', '/api/vip/tiers', '/api/vip/progress',
    '/api/couples', '/api/registry', '/api/registry/abc/purchases', '/api/registry/slug/s',
    // Switched off 2026-12-10
    '/subscriptions', '/api/subscriptions', '/api/subscriptions/plans', '/admin/subscriptions',
    '/consultations', '/api/consultations', '/api/consultants', '/admin/consultations',
    '/account/referrals', '/api/referrals/stats',
  ])('switches off %s', (path) => {
    expect(isSwitchedOff(path)).toBe(true)
  })

  it.each([
    '/', '/account', '/account/orders', '/account/rewards', '/account/loyalty', '/account/wishlist',
    '/admin', '/admin/products', '/api/points/rewards', '/api/products', '/shop/couples',
    '/registry-guide', '/api/couples-x', '/account/vipx',
    // Stripe still reports on any subscription already paid for
    '/api/stripe/webhook', '/account/security', '/api/account',
  ])('leaves %s on', (path) => {
    expect(isSwitchedOff(path)).toBe(false)
  })

  it('is not fooled by trailing slashes, case or encoding', () => {
    expect(isSwitchedOff('/registry/')).toBe(true)
    expect(isSwitchedOff('/API/Registry/abc')).toBe(true)
    expect(isSwitchedOff('/%72egistry')).toBe(true)
    expect(isSwitchedOff('//api//couples')).toBe(true)
    expect(isSwitchedOff('/%E0%A4%A')).toBe(false)
  })
})

describe('proxy: switched-off features', () => {
  it('answers 404 JSON for their APIs, whatever the method and without a session', async () => {
    for (const [method, path] of [
      ['GET', '/api/wellness/patterns'],
      ['POST', '/api/registry/abc/purchases'],
      ['POST', '/api/couples'],
      ['POST', '/api/wellness/challenges/abc'],
      ['PUT', '/api/vip/progress'],
    ]) {
      const res = call(path, { method })
      expect(res.status, `${method} ${path}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'Not found' })
    }
  })

  it('shows the not-found page for their pages, before the login redirect', () => {
    for (const path of ['/registry', '/registry/a/manage', '/account/vip', '/account/wellness']) {
      for (const cookies of [{}, signedIn]) {
        const res = call(path, { cookies })
        expect(res.headers.get('location'), path).toBeNull()
        expect(res.headers.get('x-middleware-rewrite'), path).toMatch(/\/_switched-off$/)
      }
    }
  })

  it('lets the rewrite target through on the second pass, so no login redirect follows', () => {
    // Seen with the standalone server: a rewritten request reached the proxy as /_switched-off.
    for (const cookies of [{}, signedIn]) {
      const res = call('/_switched-off', { cookies })
      expect(res.headers.get('location')).toBeNull()
      expect(res.headers.get('x-middleware-rewrite')).toBeNull()
      expect(res.headers.get('x-frame-options')).toBe('DENY')
    }
  })

  it('lets other APIs through', () => {
    expect(call('/api/products').status).toBe(200)
    expect(call('/api/points/rewards').headers.get('x-middleware-rewrite')).toBeNull()
  })

  it('leaves other pages to the login redirect as before', () => {
    expect(call('/account/orders').headers.get('location')).toMatch(/\/account\?redirect=%2Faccount%2Forders$/)
  })
})

describe('nothing links to a switched-off page', () => {
  const root = join(process.cwd(), 'src')
  // The features' own folders keep their code for the rebuild; the admin changelog is history.
  const skip = [
    'app/account/wellness', 'app/account/vip', 'app/account/couple', 'app/account/toys',
    'app/registry', 'app/admin/vip', 'app/admin/wellness-test', 'app/admin/changelog',
    'app/api/wellness', 'app/api/vip', 'app/api/couples', 'app/api/registry',
    'app/subscriptions', 'app/admin/subscriptions', 'app/api/subscriptions', 'lib/payments/stripe-subscriptions.ts',
    'app/consultations', 'app/admin/consultations', 'app/api/consultations', 'app/api/consultants',
    'app/account/referrals', 'app/api/referrals',
    '__tests__', 'lib/switched-off.ts', 'lib/features.ts',
  ].map((p) => join(root, p))

  function files(dir: string): string[] {
    if (skip.some((s) => dir === s || dir.startsWith(s + '/'))) return []
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name)
      if (skip.includes(p)) return []
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(name) ? [p] : []
    })
  }

  it('has no link or fetch to a switched-off path', () => {
    const hits: string[] = []
    // A path in quotes, or after a template expression or a host (`${base}/registry`,
    // 'https://calo.one/account/vip').
    const pathLike = /(?:['"`}]|\.one|localhost:\d+)(\/[^'"`\s?#)]*)/g
    for (const file of files(root)) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(pathLike)) {
        if (isSwitchedOff(m[1])) hits.push(`${file.slice(root.length + 1)}: ${m[1]}`)
      }
    }
    expect(hits).toEqual([])
  })

  it('the guard itself catches the ways a link can be written', () => {
    const pathLike = /(?:['"`}]|\.one|localhost:\d+)(\/[^'"`\s?#)]*)/g
    for (const sample of ["href='/account/vip'", 'fetch(`${base}/api/registry/${id}`)', "'https://calo.one/registry/x'"]) {
      const found = [...sample.matchAll(pathLike)].some((m) => isSwitchedOff(m[1]))
      expect(found, sample).toBe(true)
    }
  })

  it('lists every switched-off path once', () => {
    expect(new Set(SWITCHED_OFF_PATHS).size).toBe(SWITCHED_OFF_PATHS.length)
  })
})
