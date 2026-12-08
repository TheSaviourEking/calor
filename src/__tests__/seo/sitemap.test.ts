// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let hostValue: string | null = 'calo.one'
vi.mock('next/headers', () => ({
  headers: async () => new Headers(hostValue === null ? {} : { host: hostValue }),
}))

const db = vi.hoisted(() => ({
  product: { findMany: vi.fn() },
  category: { findMany: vi.fn() },
  blogPost: { findMany: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))

import sitemap, { dynamic } from '@/app/sitemap'

beforeEach(() => {
  hostValue = 'calo.one'
  vi.stubEnv('SEARCH_INDEXING', 'on')
  db.product.findMany.mockReset().mockResolvedValue([{ slug: 'rose-oil' }, { slug: 'silk-tie' }])
  db.category.findMany.mockReset().mockResolvedValue([{ slug: 'massage' }])
  db.blogPost.findMany.mockReset().mockResolvedValue([])
})
afterEach(() => vi.unstubAllEnvs())

describe('sitemap', () => {
  it('is force-dynamic', () => {
    expect(dynamic).toBe('force-dynamic')
  })

  it('is a 404 when indexing is off', async () => {
    vi.stubEnv('SEARCH_INDEXING', '')
    await expect(sitemap()).rejects.toMatchObject({ digest: expect.stringContaining('404') })
    expect(db.product.findMany).not.toHaveBeenCalled()
  })

  it('is a 404 on a non-production host', async () => {
    hostValue = 'staging.calo.one'
    await expect(sitemap()).rejects.toMatchObject({ digest: expect.stringContaining('404') })
  })

  it('queries only published products outside excluded categories, and non-empty, indexable categories', async () => {
    await sitemap()
    const productWhere = db.product.findMany.mock.calls[0][0].where
    expect(productWhere.published).toBe(true)
    expect(productWhere.category.slug.notIn).toEqual(['kink-fetish'])
    const catWhere = db.category.findMany.mock.calls[0][0].where
    expect(catWhere.products).toEqual({ some: { published: true } })
    expect(catWhere.slug.notIn).toEqual(['bundles', 'kink-fetish'])
  })

  it('lists static, product and category URLs on calo.one with no lastModified, priority or changeFrequency', async () => {
    const entries = await sitemap()
    const urls = entries.map((e) => e.url)
    expect(urls).toEqual(expect.arrayContaining([
      'https://calo.one/', 'https://calo.one/shop', 'https://calo.one/product/rose-oil',
      'https://calo.one/product/silk-tie', 'https://calo.one/shop/massage',
    ]))
    expect(urls.every((u) => u.startsWith('https://calo.one/'))).toBe(true)
    for (const e of entries) {
      expect(e).not.toHaveProperty('lastModified')
      expect(e).not.toHaveProperty('priority')
      expect(e).not.toHaveProperty('changeFrequency')
    }
  })

  it('omits /blog when there is no published post', async () => {
    const urls = (await sitemap()).map((e) => e.url)
    expect(urls).not.toContain('https://calo.one/blog')
  })

  it('lists /blog and posts with lastModified = publishedAt when posts exist', async () => {
    const publishedAt = new Date('2026-11-01T00:00:00Z')
    db.blogPost.findMany.mockResolvedValue([{ slug: 'first', publishedAt }])
    const entries = await sitemap()
    expect(db.blogPost.findMany.mock.calls[0][0].where).toMatchObject({ published: true, publishedAt: { lte: expect.any(Date) } })
    expect(entries.find((e) => e.url === 'https://calo.one/blog')).toEqual({ url: 'https://calo.one/blog' })
    expect(entries.find((e) => e.url === 'https://calo.one/blog/first')).toEqual({
      url: 'https://calo.one/blog/first',
      lastModified: publishedAt,
    })
  })

  it('rejects when the database fails (a 500, never an empty sitemap)', async () => {
    db.product.findMany.mockRejectedValue(new Error('db down'))
    await expect(sitemap()).rejects.toThrow('db down')
  })
})
