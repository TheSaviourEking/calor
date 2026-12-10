// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readdirSync } from 'fs'
import { join, relative, sep } from 'path'
import {
  ruleFor,
  routeClass,
  robotsHeaderFor,
  STATIC_SITEMAP_PATHS,
  NOINDEX_CATEGORY_SLUGS,
  SEARCH_EXCLUDED_CATEGORIES,
  isSearchExcludedCategory,
  REDIRECTED_PATHS,
} from '@/lib/seo/route-policy'
import { isSwitchedOff } from '@/lib/switched-off'

const APP = join(process.cwd(), 'src', 'app')

function pageFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...pageFiles(p))
    else if (e.name === 'page.tsx') out.push(p)
  }
  return out
}

function routeOf(file: string): string {
  const segs = relative(APP, file).split(sep).slice(0, -1)
  const kept = segs.filter((s) => !(s.startsWith('(') && s.endsWith(')')) && !s.startsWith('_'))
  return '/' + kept.join('/')
}

const routes = pageFiles(APP).map(routeOf)

// Spec section 6, INDEX row.
const SPEC_INDEX = [
  '/', '/shop', '/shop/[category]', '/product/[slug]', '/our-story',
  '/legal/privacy', '/legal/terms', '/legal/cookies', '/legal/returns', '/legal/discreet-billing',
  '/blog', '/blog/[slug]',
]

describe('route policy table', () => {
  it('finds pages to check', () => {
    expect(routes.length).toBeGreaterThan(50)
  })

  it('gives every page an explicit rule (switched-off and redirected pages excepted)', () => {
    const missing = routes.filter(
      (r) => !isSwitchedOff(r) && !(REDIRECTED_PATHS as readonly string[]).includes(r) && ruleFor(r) === null,
    )
    expect(missing).toEqual([])
  })

  it('the INDEX set equals the spec list', () => {
    const index = routes.filter((r) => routeClass(r) === 'index')
    expect(new Set(index)).toEqual(new Set(SPEC_INDEX))
    expect(index.length).toBe(SPEC_INDEX.length)
  })

  it('every static sitemap path is INDEX', () => {
    for (const p of STATIC_SITEMAP_PATHS) expect(routeClass(p)).toBe('index')
  })

  it('has no rule for gone or redirected paths, and defaults to noindex', () => {
    expect(ruleFor('/pitch')).toBeNull()
    expect(ruleFor('/education')).toBeNull()
    expect(routeClass('/pitch')).toBe('noindex')
  })

  it('specific rules win over /shop/[category]', () => {
    expect(routeClass('/shop/bundles')).toBe('noindex')
    expect(routeClass('/shop/kink-fetish')).toBe('noindex')
    expect(routeClass('/shop/lubricants')).toBe('index')
  })

  it('treats /account as a noindex utility and below it as private', () => {
    expect(routeClass('/account')).toBe('noindex')
    expect(routeClass('/account/orders')).toBe('private')
    expect(routeClass('/admin')).toBe('private')
    expect(routeClass('/admin/orders/1')).toBe('private')
    expect(routeClass('/checkout')).toBe('private')
    expect(routeClass('/checkout/payment')).toBe('private')
    expect(routeClass('/api/orders')).toBe('private')
    expect(routeClass('/age-gate')).toBe('private')
    expect(routeClass('/Admin')).toBe('private')
    expect(routeClass('/shop/')).toBe('index')
  })

  it('classifies switched-off paths before the table', () => {
    expect(routeClass('/registry/x')).toBe('switched-off')
    expect(routeClass('/api/couples')).toBe('switched-off')
    expect(routeClass('/account/vip')).toBe('switched-off')
  })

  it('keeps the switched-off rewrite target out of search entirely', () => {
    expect(routeClass('/_switched-off')).toBe('private')
    expect(robotsHeaderFor('/_switched-off', true)).toBe('noindex, nofollow')
  })

  it('exposes the category lists', () => {
    expect([...NOINDEX_CATEGORY_SLUGS]).toEqual(['bundles', 'kink-fetish'])
    expect([...SEARCH_EXCLUDED_CATEGORIES]).toEqual(['kink-fetish'])
    expect(isSearchExcludedCategory('kink-fetish')).toBe(true)
    expect(isSearchExcludedCategory('lubricants')).toBe(false)
  })
})

describe('robotsHeaderFor', () => {
  const cases: Array<[string, string | null]> = [
    ['/shop', null],
    ['/search', 'noindex'],
    ['/account/orders', 'noindex, nofollow'],
    ['/admin', 'noindex, nofollow'],
    ['/admin/users', 'noindex, nofollow'],
    ['/api/orders', 'noindex, nofollow'],
    ['/shop/%62undles', 'noindex'],
    ['/shop/%6Bink-fetish', 'noindex'],
    ['/shop//kink-fetish', 'noindex'],
    ['/shop/Kink-Fetish/', 'noindex'],
    ['/%61dmin', 'noindex, nofollow'],
    ['/%61dmin/users', 'noindex, nofollow'],
  ]
  it.each(cases)('indexable: %s', (path, expected) => {
    expect(robotsHeaderFor(path, true)).toBe(expected)
  })
  it.each(['/shop', '/search', '/account/orders'])('not indexable: %s', (path) => {
    expect(robotsHeaderFor(path, false)).toBe('noindex, nofollow')
  })
  it.each(['/registry/x', '/api/couples'])('switched off: %s', (path) => {
    expect(robotsHeaderFor(path, true)).toBe('noindex, nofollow')
    expect(robotsHeaderFor(path, false)).toBe('noindex, nofollow')
  })
})
