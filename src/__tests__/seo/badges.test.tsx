import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import fs from 'node:fs'
import path from 'node:path'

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
vi.mock('@/components/reviews/ReviewsSection', () => ({ default: () => null }))
vi.mock('@/components/social-proof/SocialProof', () => ({ default: () => null }))

import { shownBadge, visibleBadge } from '@/lib/badges'
import ProductCard from '@/components/product/ProductCard'
import ProductDetailClient from '@/app/product/[slug]/ProductDetailClient'

const ROOT = path.resolve(__dirname, '../../..')

describe('shownBadge', () => {
  it('shows nothing for no badge or a bestseller badge, in any case or padding', () => {
    for (const b of [null, undefined, '', '   ', 'bestseller', 'Bestseller', ' BESTSELLER ']) {
      expect(shownBadge(b)).toBeNull()
    }
  })

  it('gives the label with spaces for hyphens and the badge colour', () => {
    expect(shownBadge('editors-pick')).toEqual({ label: 'editors pick', className: 'bg-gold text-charcoal' })
    expect(shownBadge('Sale')).toEqual({ label: 'Sale', className: 'bg-ember text-warm-white' })
    expect(shownBadge('new')).toEqual({ label: 'new', className: 'bg-charcoal text-warm-white' })
  })

  it('falls back to the plain colour for a badge it does not know', () => {
    expect(shownBadge('limited')).toEqual({ label: 'limited', className: 'bg-charcoal text-warm-white' })
  })

  it('visibleBadge ignores padding around bestseller too', () => {
    expect(visibleBadge(' bestseller ')).toBeNull()
  })

  it('ProductCard and ProductDetailClient both use it and keep no badge colour table of their own', () => {
    for (const f of ['src/components/product/ProductCard.tsx', 'src/app/product/[slug]/ProductDetailClient.tsx']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
      expect(src).toContain('shownBadge(')
      expect(src).not.toMatch(/badgeStyles/)
    }
  })
})

const card = (badge: string | null): any => ({
  id: 'p1', slug: 'p1', name: 'Thing', shortDescription: 'x', badge,
  originalPrice: null, viewCount: 0, purchaseCount: 0, isDigital: false,
  category: { name: 'C' }, variants: [{ id: 'v', price: 1000, stock: 5 }], images: [],
})

const detail = (badge: string | null): any => ({
  id: 'p1', slug: 'p1', name: 'Thing', shortDescription: 'x', fullDescription: 'y', badge,
  originalPrice: null, isDigital: false, isRestricted: false, requiresConsentGate: false, inventoryCount: 5,
  materialInfo: null, safetyInfo: null, cleaningGuide: null, usageGuide: null, estimatedDeliveryDays: null,
  waterproofRating: null, whatsInTheBox: null, batteryType: null, chargeTimeMinutes: null,
  usageTimeMinutes: null, chargingMethod: null,
  category: { id: 'c', name: 'C', slug: 'c' },
  variants: [{ id: 'v', name: 'One', price: 1000, stock: 5, sku: 's' }],
  images: [], videos: [], features: [], regionalPrices: [],
})

describe('badge rendering', () => {
  it('ProductCard: no bestseller badge; other badges show their label', () => {
    const hidden = renderToStaticMarkup(React.createElement(ProductCard, { product: card('bestseller') } as any))
    expect(hidden.toLowerCase()).not.toContain('bestseller')
    const shown = renderToStaticMarkup(React.createElement(ProductCard, { product: card('editors-pick') } as any))
    expect(shown).toContain('>editors pick</span>')
  })

  it('ProductDetailClient: no bestseller badge; other badges show their label', () => {
    const hidden = renderToStaticMarkup(React.createElement(ProductDetailClient, { product: detail('bestseller') }))
    expect(hidden.toLowerCase()).not.toContain('bestseller')
    const shown = renderToStaticMarkup(React.createElement(ProductDetailClient, { product: detail('editors-pick') }))
    expect(shown).toContain('>editors pick</span>')
  })
})
