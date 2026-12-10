// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'fs'
import { join, relative } from 'path'
import type { Metadata } from 'next'

vi.mock('next/font/local', () => ({ default: () => ({ variable: 'font' }) }))
vi.mock('@/app/globals.css', () => ({}))
vi.mock('@/lib/auth/session', () => ({ getSession: vi.fn() }))

const db = vi.hoisted(() => ({
  product: { findUnique: vi.fn(), findMany: vi.fn() },
  category: { findUnique: vi.fn() },
  blogPost: { findFirst: vi.fn(), findUnique: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))

import { pageMetadata, NEUTRAL_SHARE, DEFAULT_OG_IMAGE } from '@/lib/seo/metadata'

const ROOT = process.cwd()
const APP = join(ROOT, 'src', 'app')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...sourceFiles(p))
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}

const og = (m: Metadata) => m.openGraph as Record<string, unknown>
const tw = (m: Metadata) => m.twitter as Record<string, unknown>

beforeEach(() => {
  for (const model of Object.values(db)) for (const fn of Object.values(model)) fn.mockReset()
})

describe('root layout metadata', () => {
  it('uses calo.one as the metadata base, one title template, and no og:url', async () => {
    const { metadata, viewport } = await import('@/app/layout')
    expect((metadata.metadataBase as URL).href).toBe('https://calo.one/')
    expect(metadata.title).toEqual({ default: 'calo.', template: '%s | calo.' })
    expect(og(metadata)).not.toHaveProperty('url')
    expect(og(metadata)).toMatchObject({
      siteName: 'calo.',
      type: 'website',
      title: NEUTRAL_SHARE.title,
      description: NEUTRAL_SHARE.description,
      images: [DEFAULT_OG_IMAGE],
    })
    expect(tw(metadata)).toMatchObject({
      card: 'summary_large_image',
      title: NEUTRAL_SHARE.title,
      description: NEUTRAL_SHARE.description,
      images: [DEFAULT_OG_IMAGE],
    })
    expect(metadata.manifest).toBe('/site.webmanifest')
    expect(metadata).not.toHaveProperty('keywords')
    expect(metadata).not.toHaveProperty('authors')
    expect(metadata.description).toBe(
      'A calm, private place to shop for intimacy and wellness. Plain packaging, and a neutral name on your card statement.',
    )
    expect(viewport).toEqual({ themeColor: '#FAF8F5' })
  })

  it('carries no JSON-LD (Organization moves to the home page)', () => {
    expect(readFileSync(join(APP, 'layout.tsx'), 'utf8')).not.toContain('application/ld+json')
  })

  it('the web manifest names calo. and uses the warm-white theme', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'public', 'site.webmanifest'), 'utf8'))
    expect(manifest).toMatchObject({
      name: 'calo.',
      short_name: 'calo.',
      theme_color: '#FAF8F5',
      background_color: '#FAF8F5',
    })
  })
})

describe('pageMetadata', () => {
  it('neutral pair and default image are the agreed values', () => {
    expect(NEUTRAL_SHARE).toEqual({ title: 'calo.', description: 'Shared with you from calo.' })
    expect(DEFAULT_OG_IMAGE).toEqual({ url: '/images/og/default.png', width: 1200, height: 630, alt: 'calo.' })
  })

  it('full: absolute canonical equal to og:url, and the page’s own title and description on the card', () => {
    const m = pageMetadata({ path: '/shop', title: 'Shop', description: 'All of it.', card: 'full' })
    expect(m.title).toBe('Shop')
    expect(m.description).toBe('All of it.')
    expect(m.alternates?.canonical).toBe('https://calo.one/shop')
    expect(og(m)).toEqual({
      url: 'https://calo.one/shop',
      title: 'Shop',
      description: 'All of it.',
      siteName: 'calo.',
      type: 'website',
      images: [DEFAULT_OG_IMAGE],
    })
    expect(tw(m)).toEqual({
      card: 'summary_large_image',
      title: 'Shop',
      description: 'All of it.',
      images: [DEFAULT_OG_IMAGE],
    })
  })

  it('neutral: the card uses the neutral pair, the page keeps its descriptive title and description', () => {
    const m = pageMetadata({ path: '/product/rose-oil', title: 'Rose oil', description: 'Warm oil.', card: 'neutral' })
    expect(m.title).toBe('Rose oil')
    expect(m.description).toBe('Warm oil.')
    expect(og(m)).toMatchObject({ url: 'https://calo.one/product/rose-oil', ...NEUTRAL_SHARE, images: [DEFAULT_OG_IMAGE] })
    expect(tw(m)).toMatchObject({ card: 'summary_large_image', ...NEUTRAL_SHARE, images: [DEFAULT_OG_IMAGE] })
    expect(JSON.stringify([og(m), tw(m)])).not.toMatch(/Rose|Warm/)
  })

  it('canonical drops any query or fragment', () => {
    const m = pageMetadata({ path: '/shop?category=x&utm_source=y#top', title: 'Shop', description: 'd', card: 'full' })
    expect(m.alternates?.canonical).toBe('https://calo.one/shop')
    expect(og(m).url).toBe('https://calo.one/shop')
  })

  it('an absolute title is kept for <title> and its text used on a full card', () => {
    const m = pageMetadata({ path: '/', title: { absolute: 'Home title' }, description: 'd', card: 'full' })
    expect(m.title).toEqual({ absolute: 'Home title' })
    expect(m.alternates?.canonical).toBe('https://calo.one/')
    expect(og(m).title).toBe('Home title')
    expect(tw(m).title).toBe('Home title')
  })
})

describe('titles', () => {
  // Ruling R3: page-level title values only; `template:` keys are not `title:` values.
  it('no title under src/app (or the shared metadata helpers) carries a brand suffix', () => {
    const files = [...sourceFiles(APP), join(ROOT, 'src', 'lib', 'public-metadata.ts')]
    const offenders: string[] = []
    const titleValue = /\btitle\s*:\s*(['"`])((?:(?!\1).)*)\1/g
    const scanned: string[] = []
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
      for (const m of text.matchAll(titleValue)) {
        scanned.push(m[2])
        if (/\|\s*calo\.|Cal\u014Dr/.test(m[2])) offenders.push(`${relative(ROOT, f)}: ${m[2]}`)
      }
    }
    // Guard against a vacuous pass (wrong directory, broken pattern): about 150 titles today.
    expect(scanned.length).toBeGreaterThanOrEqual(100)
    expect(scanned).toContain('Shop')
    expect(offenders).toEqual([])
  })

  it('the admin layout has its own template', async () => {
    const { metadata } = await import('@/app/admin/layout')
    expect(metadata.title).toEqual({ template: '%s | calo. Admin', default: 'calo. Admin' })
  })

  it('the not-found page is titled "Page not found"', async () => {
    const { metadata } = await import('@/app/not-found')
    expect(metadata.title).toBe('Page not found')
  })
})

describe('INDEX pages', () => {
  const STATIC: [string, string, string | { absolute: string }, string][] = [
    ['@/app/page', '/', { absolute: 'calo. — the private home for intimacy' },
      'A calm, private place to shop for intimacy and wellness. Plain packaging, and a neutral name on your card statement.'],
    ['@/app/shop/page', '/shop', 'Shop', 'Everything calo. carries, in one place. Sent in plain packaging.'],
    ['@/app/our-story/page', '/our-story', 'Our story', 'Why calo. exists, and how we keep your private life private.'],
    ['@/app/legal/privacy/page', '/legal/privacy', 'Privacy policy', 'What we collect, why we need it, and how we keep it private.'],
    ['@/app/legal/terms/page', '/legal/terms', 'Terms of service', 'The terms that apply when you use calo. and buy from us.'],
    ['@/app/legal/cookies/page', '/legal/cookies', 'Cookie policy', 'The cookies calo. uses, and what each one is for.'],
    ['@/app/legal/returns/page', '/legal/returns', 'Returns policy',
      'Unopened products can come back within 30 days. What qualifies, and how a return works.'],
    ['@/app/legal/discreet-billing/page', '/legal/discreet-billing', 'Discreet billing',
      'What your card statement and your parcel show, and what they never show.'],
  ]

  it.each(STATIC)('%s has the agreed title, description, canonical and a full card', async (mod, path, title, description) => {
    const { metadata } = (await import(/* @vite-ignore */ mod)) as { metadata: Metadata }
    expect(metadata).toEqual(pageMetadata({ path, title, description, card: 'full' }))
  }, 30_000) // the first import transforms the whole home page tree

  it('/blog: Journal, full card, and noindex while there is no published post', async () => {
    const { generateMetadata } = await import('@/app/blog/page')
    db.blogPost.findFirst.mockResolvedValue(null)
    const empty = await generateMetadata()
    expect(empty).toMatchObject(pageMetadata({
      path: '/blog', title: 'Journal', description: 'Plain-spoken guides to intimacy, care and choosing well.', card: 'full',
    }))
    expect(empty.robots).toEqual({ index: false })

    db.blogPost.findFirst.mockResolvedValue({ id: 'p1' })
    const withPosts = await generateMetadata()
    expect(withPosts).not.toHaveProperty('robots')
    expect(db.blogPost.findFirst.mock.calls[0][0].where).toMatchObject({ published: true })
  })

  it('/blog/[slug]: the post’s title and excerpt, canonical on the post path, no view counted', async () => {
    const { generateMetadata } = await import('@/app/blog/[slug]/page')
    db.blogPost.findUnique.mockResolvedValue({ slug: 'first-steps', title: 'First steps', excerpt: 'Where to begin.' })
    const m = await generateMetadata({ params: Promise.resolve({ slug: 'first-steps' }) })
    expect(m).toEqual(pageMetadata({ path: '/blog/first-steps', title: 'First steps', description: 'Where to begin.', card: 'full' }))
    expect(db.blogPost.findUnique.mock.calls[0][0].where).toMatchObject({ slug: 'first-steps', published: true })
    expect(db.blogPost.findUnique.mock.calls[0][0].where.publishedAt.lte).toBeInstanceOf(Date)
  })

  it('/blog/[slug]: a future-dated post is a 404 for the page and for its metadata', async () => {
    const mod = await import('@/app/blog/[slug]/page')
    db.blogPost.findUnique.mockReset()
    // Stand in for the database: honour the publishedAt cutoff in the query.
    const future = { id: 'p', slug: 'later', title: 'Later', excerpt: 'x', publishedAt: new Date(Date.now() + 86_400_000) }
    db.blogPost.findUnique.mockImplementation(async ({ where }: { where: { publishedAt?: { lte: Date } } }) =>
      !where.publishedAt || future.publishedAt <= where.publishedAt.lte ? future : null,
    )
    await expect(mod.generateMetadata({ params: Promise.resolve({ slug: 'later' }) })).rejects.toThrow()
    await expect(mod.default({ params: Promise.resolve({ slug: 'later' }) })).rejects.toThrow()
  })

  it('/blog/[slug]: every published-post query (page, metadata, related links) also cuts off future dates', () => {
    const src = readFileSync(join(APP, 'blog', '[slug]', 'page.tsx'), 'utf8')
    const published = src.match(/published: true/g) ?? []
    const cutoff = src.match(/publishedAt: \{ lte: new Date\(\) \}/g) ?? []
    expect(published.length).toBeGreaterThanOrEqual(3)
    expect(cutoff.length).toBe(published.length)
  })
})

describe('product metadata', () => {
  const product = (over: Record<string, unknown> = {}) => ({
    slug: 'rose-oil',
    name: 'Rose oil',
    metaTitle: null,
    metaDescription: null,
    shortDescription: 'Warm rose massage oil.',
    fullDescription: '',
    images: [],
    category: { slug: 'massage', name: 'Massage' },
    ...over,
  })

  async function meta(p: unknown) {
    db.product.findUnique.mockResolvedValue(p)
    const { generateMetadata } = await import('@/app/product/[slug]/page')
    return generateMetadata({ params: Promise.resolve({ slug: 'rose-oil' }) })
  }

  it('uses the name and short description, a neutral card, and no robots rule', async () => {
    const m = await meta(product())
    expect(m).toEqual(pageMetadata({ path: '/product/rose-oil', title: 'Rose oil', description: 'Warm rose massage oil.', card: 'neutral' }))
    expect(m).not.toHaveProperty('robots')
  })

  it('prefers metaTitle and metaDescription', async () => {
    const m = await meta(product({ metaTitle: 'Rose massage oil', metaDescription: 'A warm oil.' }))
    expect(m.title).toBe('Rose massage oil')
    expect(m.description).toBe('A warm oil.')
  })

  it('falls back to the first 155 characters of the full description, cut at a word', async () => {
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')
    const m = await meta(product({ shortDescription: '', fullDescription: words }))
    const d = m.description as string
    expect(d.length).toBeLessThanOrEqual(155)
    expect(words.startsWith(d)).toBe(true)
    expect(words[d.length]).toBe(' ')
  })

  it('a whitespace-only short description falls through to the full description', async () => {
    const m = await meta(product({ shortDescription: '  \n\t ', fullDescription: 'Warm oil for slow evenings.' }))
    expect(m.description).toBe('Warm oil for slow evenings.')
  })

  it('a whitespace-only meta description falls through, and kept text is trimmed', async () => {
    const m = await meta(product({ metaDescription: '   ', shortDescription: '  Warm rose massage oil.  ' }))
    expect(m.description).toBe('Warm rose massage oil.')
  })

  it('a Kink & Fetish product is noindex', async () => {
    const m = await meta(product({ category: { slug: 'kink-fetish', name: 'Kink & Fetish' } }))
    expect(m.robots).toEqual({ index: false })
  })
})

describe('category metadata', () => {
  async function meta(row: unknown) {
    db.category.findUnique.mockResolvedValue(row)
    const { generateMetadata } = await import('@/app/shop/[category]/page')
    return generateMetadata({ params: Promise.resolve({ category: 'massage' }) })
  }

  it('uses the category name and description with a neutral card', async () => {
    const m = await meta({ slug: 'massage', name: 'Massage', description: 'Oils and candles.', _count: { products: 3 } })
    expect(m).toEqual(pageMetadata({ path: '/shop/massage', title: 'Massage', description: 'Oils and candles.', card: 'neutral' }))
    const where = db.category.findUnique.mock.calls[0][0].select._count.select.products.where
    expect(where).toEqual({ published: true })
  })

  it('falls back to a plain line when the category has no description', async () => {
    const m = await meta({ slug: 'massage', name: 'Massage', description: null, _count: { products: 3 } })
    expect(m.description).toBe('Massage at calo. Sent in plain packaging.')
  })

  it('is noindex while it has no published product', async () => {
    const m = await meta({ slug: 'massage', name: 'Massage', description: '', _count: { products: 0 } })
    expect(m.robots).toEqual({ index: false })
    expect(m.alternates?.canonical).toBe('https://calo.one/shop/massage')
  })
})

describe('/education', () => {
  it('is gone from src/app and redirects permanently to /shop/education-media', async () => {
    expect(existsSync(join(APP, 'education'))).toBe(false)
    const { default: config } = await import('../../../next.config')
    const redirects = await config.redirects!()
    expect(redirects).toContainEqual({ source: '/education', destination: '/shop/education-media', permanent: true })
  })
})
