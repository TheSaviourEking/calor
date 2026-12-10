import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const NOT_FOUND = new Error('NEXT_NOT_FOUND')
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw NOT_FOUND
  }),
}))

const db = vi.hoisted(() => ({
  product: { findUnique: vi.fn(), findMany: vi.fn() },
  category: { findUnique: vi.fn() },
  liveStream: { findUnique: vi.fn() },
  packagingPhoto: { findMany: vi.fn() },
  review: { findMany: vi.fn(), aggregate: vi.fn(), groupBy: vi.fn() },
  customer: { findUnique: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/auth/session', () => ({ getSession: vi.fn(async () => null) }))
vi.mock('@/lib/orders/order-view', () => ({ getOrderView: vi.fn(async () => null) }))
vi.mock('@/components/layout/ClientWrapper', () => ({ default: ({ children }: any) => children }))
vi.mock('@/app/product/[slug]/ProductDetailClient', () => ({ default: () => null }))
vi.mock('@/app/shop/[category]/CategoryClient', () => ({ default: () => null }))
vi.mock('@/app/live/[streamId]/StreamViewerClient', () => ({ default: () => null }))
vi.mock('@/components/product/ProductCard', () => ({
  default: ({ product }: any) => React.createElement('div', { 'data-product': product.slug }),
}))

import { notFound } from 'next/navigation'
import ProductPage, { generateMetadata as productMeta } from '@/app/product/[slug]/page'
import CategoryPage, { generateMetadata as categoryMeta } from '@/app/shop/[category]/page'
import OrderPage from '@/app/order/[reference]/page'
import StreamPage from '@/app/live/[streamId]/page'

const p = <T,>(v: T) => Promise.resolve(v)

beforeEach(() => {
  vi.mocked(notFound).mockClear()
  for (const group of Object.values(db)) for (const fn of Object.values(group)) fn.mockReset()
  db.product.findMany.mockResolvedValue([])
  db.packagingPhoto.findMany.mockResolvedValue([])
})

describe('unknown records answer 404', () => {
  it('product: missing, in page and metadata', async () => {
    db.product.findUnique.mockResolvedValue(null)
    await expect(ProductPage({ params: p({ slug: 'nope' }) })).rejects.toBe(NOT_FOUND)
    await expect(productMeta({ params: p({ slug: 'nope' }) })).rejects.toBe(NOT_FOUND)
    expect(notFound).toHaveBeenCalledTimes(2)
  })

  it('product: an upper-case slug that matches nothing', async () => {
    db.product.findUnique.mockResolvedValue(null)
    await expect(ProductPage({ params: p({ slug: 'Some-Product' }) })).rejects.toBe(NOT_FOUND)
    expect(db.product.findUnique.mock.calls[0][0].where.slug).toBe('Some-Product')
  })

  it('product: unpublished is never fetched, so it is a 404', async () => {
    db.product.findUnique.mockImplementation(async ({ where }: any) =>
      where.published === true ? null : { slug: 'x', published: false },
    )
    await expect(ProductPage({ params: p({ slug: 'x' }) })).rejects.toBe(NOT_FOUND)
  })

  it('product: variants are ordered by id', async () => {
    db.product.findUnique.mockResolvedValue(null)
    await expect(ProductPage({ params: p({ slug: 'x' }) })).rejects.toBe(NOT_FOUND)
    expect(db.product.findUnique.mock.calls[0][0].include.variants).toEqual({ orderBy: { id: 'asc' } })
  })

  it('category: missing', async () => {
    db.category.findUnique.mockResolvedValue(null)
    await expect(CategoryPage({ params: p({ category: 'nope' }) })).rejects.toBe(NOT_FOUND)
    await expect(categoryMeta({ params: p({ category: 'nope' }) })).rejects.toBe(NOT_FOUND)
  })

  it('category with no published products is 200 and noindex', async () => {
    db.category.findUnique.mockResolvedValue({
      slug: 'empty', name: 'Empty', description: null, _count: { products: 0 },
    })
    const meta = await categoryMeta({ params: p({ category: 'empty' }) })
    expect(meta.robots).toEqual({ index: false })
    await expect(CategoryPage({ params: p({ category: 'empty' }) })).resolves.toBeTruthy()
    expect(notFound).not.toHaveBeenCalled()
  })

  it('category page counts only published products for its "N products" label', async () => {
    db.category.findUnique.mockResolvedValue({
      slug: 'massage', name: 'Massage', description: null, _count: { products: 2 },
    })
    await expect(CategoryPage({ params: p({ category: 'massage' }) })).resolves.toBeTruthy()
    const count = db.category.findUnique.mock.calls[0][0].include._count
    expect(count).toEqual({ select: { products: { where: { published: true } } } })
  })

  it('order: missing', async () => {
    await expect(OrderPage({ params: p({ reference: 'X' }) })).rejects.toBe(NOT_FOUND)
  })

  it('stream: missing, and looked up by id only', async () => {
    db.liveStream.findUnique.mockResolvedValue(null)
    await expect(StreamPage({ params: p({ streamId: 'zzz' }) })).rejects.toBe(NOT_FOUND)
    expect(db.liveStream.findUnique).toHaveBeenCalledWith({ where: { id: 'zzz' }, select: { id: true } })
  })

  it('stream: found renders the viewer', async () => {
    db.liveStream.findUnique.mockResolvedValue({ id: 'abc' })
    await expect(StreamPage({ params: p({ streamId: 'abc' }) })).resolves.toBeTruthy()
    expect(notFound).not.toHaveBeenCalled()
  })
})

describe('Kink & Fetish is open to customers', () => {
  it('renders its product grid with no consent box', async () => {
    vi.doUnmock('@/app/shop/[category]/CategoryClient')
    vi.resetModules()
    const { default: RealCategoryClient } = await import('@/app/shop/[category]/CategoryClient')
    const html = renderToStaticMarkup(
      React.createElement(RealCategoryClient as any, {
        category: { slug: 'kink-fetish', name: 'Kink & Fetish', description: null, _count: { products: 1 } },
        products: [{ id: '1', slug: 'cuffs', name: 'Cuffs' }],
      }),
    )
    expect(html).toContain('data-product="cuffs"')
    expect(html).not.toContain('A note before you continue')
    expect(html).not.toContain('I understand and wish to continue')
  })
})
