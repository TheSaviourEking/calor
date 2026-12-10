import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import fs from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'

const db = vi.hoisted(() => ({
  product: { findMany: vi.fn(), findUnique: vi.fn() },
  productView: { count: vi.fn() },
  stockAlert: { count: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/auth/session', () => ({ getSession: vi.fn(async () => null) }))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: any) => React.createElement('a', { href, ...rest }, children),
}))
vi.mock('@/stores', () => ({
  useCartStore: () => ({ addItem: vi.fn() }),
  useWishlistStore: () => ({ items: [], toggleItem: vi.fn(), isInWishlist: () => false }),
  useLocaleStore: () => ({ formatPrice: (n: number) => String(n) }),
}))
vi.mock('@/components/comparison/ComparisonContext', () => ({
  useComparison: () => ({ addToComparison: vi.fn(), removeFromComparison: vi.fn(), isInComparison: () => false, comparisonItems: [] }),
}))
vi.mock('@/components/product/ProductPhoto', () => ({ default: () => null }))

import ProductCard from '@/components/product/ProductCard'
import GiftSets from '@/components/home/GiftSets'
import { GET as getViews } from '@/app/api/products/[id]/views/route'

const ROOT = path.resolve(__dirname, '../../..')

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      sourceFiles(full, out)
    } else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

const files = [
  ...sourceFiles(path.join(ROOT, 'src')),
  ...fs.readdirSync(path.join(ROOT, 'prisma')).filter((f) => /^seed.*\.ts$/.test(f)).map((f) => path.join(ROOT, 'prisma', f)),
]

const banned: Array<[string, RegExp]> = [
  ['12k+', /12k\+/i],
  ['48h', /\b48h\b/],
  ['Curated by intimacy experts', /Curated by intimacy experts/i],
  ['Age-verified', /Age-verified/i],
  ['Free Return Shipping', /Free Return Shipping/i],
  ['Conversation not stored', /Conversation not stored/i],
  ['Date Night Duo', /Date Night Duo/i],
  ['under 2 minutes', /under 2 minutes/i],
  ['certified wellness experts', /certified wellness experts/i],
  ['Written by experts', /Written by experts/i],
  ['500+', /(?<![\d,$])500\+/],
  ['10K+', /\b10K\+/i],
  ['CALO' + 'R LLC', new RegExp('CALO' + 'R LLC')],
  ['hassle-free', /hassle-free/i],
]

describe('untrue claims are gone from the source', () => {
  for (const [label, re] of banned) {
    it(`no "${label}"`, () => {
      const hits = files.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f))
      expect(hits).toEqual([])
    })
  }

  it('the cookie policy names no Google Analytics and lists the real cookies', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/app/legal/cookies/page.tsx'), 'utf8')
    expect(src).not.toMatch(/Google Analytics/)
    for (const name of ['calor_session', 'calor_age_verified', 'calor_consent', 'oauth_state']) {
      expect(src).toContain(name)
    }
    expect(src).not.toMatch(/calor_cart|calor_wishlist|calor_locale|theme_preference/)
  })

  it('the cookie policy claims no preference, analytics or marketing cookies', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/app/legal/cookies/page.tsx'), 'utf8')
    expect(src).not.toMatch(/Preference Cookies|Analytics Cookies|Marketing Cookies/)
    expect(src).not.toMatch(/understanding how you use our site|remember your bag/i)
    expect(src).toMatch(/no analytics or marketing cookies/i)
  })

  it('the subscription plans carry no "Most Popular" label nothing backs', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/app/subscriptions/SubscriptionsClient.tsx'), 'utf8')
    expect(src).not.toMatch(/Most Popular/i)
  })

  it('src/app/education stays deleted', () => {
    expect(fs.existsSync(path.join(ROOT, 'src/app/education'))).toBe(false)
  })
})

describe('behaviour', () => {
  beforeEach(() => vi.clearAllMocks())

  it('ProductCard shows no bestseller badge', () => {
    const product: any = {
      id: 'p1', slug: 'p1', name: 'Thing', shortDescription: 'x', badge: 'bestseller',
      originalPrice: null, viewCount: 0, purchaseCount: 0, isDigital: false,
      category: { name: 'C' }, variants: [{ id: 'v', price: 1000, stock: 5 }], images: [],
    }
    const html = renderToStaticMarkup(React.createElement(ProductCard, { product } as any))
    expect(html.toLowerCase()).not.toContain('bestseller')
  })

  it('GiftSets renders nothing with no gift products', async () => {
    db.product.findMany.mockResolvedValue([])
    const el = await GiftSets()
    expect(el).toBeNull()
  })

  it('views route returns wishlistCount only from the product wishlist count', async () => {
    db.product.findUnique.mockResolvedValue({ viewCount: 3, purchaseCount: 1, wishlistCount: 0, inventoryCount: 9 })
    db.productView.count.mockResolvedValue(2)
    db.stockAlert.count.mockResolvedValue(7)
    const res = await getViews(new NextRequest('http://localhost/api/products/p1/views'), { params: Promise.resolve({ id: 'p1' }) })
    const body = await res.json()
    expect(body.wishlistCount).toBe(0)
  })
})

describe('bestseller claim helper', () => {
  it('visibleBadge hides bestseller in any case and keeps other badges', async () => {
    const { visibleBadge } = await import('@/lib/badges')
    expect(visibleBadge('bestseller')).toBeNull()
    expect(visibleBadge('Bestseller')).toBeNull()
    expect(visibleBadge(null)).toBeNull()
    expect(visibleBadge('new')).toBe('new')
  })

  it('no customer-facing source offers a bestseller search or badge', () => {
    for (const f of [
      'src/components/search/SearchPage.tsx',
      'src/components/home/SearchSection.tsx',
    ]) {
      expect(fs.readFileSync(path.join(ROOT, f), 'utf8').toLowerCase()).not.toContain('bestseller')
    }
    // shownBadge (src/lib/badges.ts) wraps visibleBadge; badges.test.tsx renders both. Every
    // badge site uses it, with no inline badge pattern or colour table of its own.
    for (const f of [
      'src/components/product/ProductCard.tsx',
      'src/app/product/[slug]/ProductDetailClient.tsx',
      'src/components/search/SearchResults.tsx',
    ]) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
      expect(src).toContain('shownBadge(')
      expect(src).not.toMatch(/visibleBadge\(|badgeStyles/)
    }
  })
})
