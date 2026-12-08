// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join, relative } from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  serializeJsonLd,
  buildHomeGraph,
  buildProductJsonLd,
  buildBreadcrumbs,
  isAdultOriented,
  PRODUCT_LD_KEYS,
  type ProductLdInput,
} from '@/lib/seo/structured-data'
import { JsonLd } from '@/lib/seo/json-ld'
import { isPurchasable } from '@/lib/catalog/availability'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...sourceFiles(p))
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}

function product(overrides: Partial<ProductLdInput> = {}): ProductLdInput {
  return {
    slug: 'silk-blindfold',
    name: 'Silk Blindfold',
    shortDescription: 'Mulberry silk, soft and light.',
    fullDescription: 'A long description of the blindfold.',
    materialInfo: '100% mulberry silk',
    isDigital: false,
    categoryId: 'cat_1',
    category: { name: 'Accessories', slug: 'accessories' },
    images: [
      { url: '/images/products/b.jpg', sortOrder: 2 },
      { url: '/images/products/a.jpg', sortOrder: 1 },
    ],
    variant: { sku: 'SILK-BF-01', price: 4500, stock: 3 },
    approvedReviews: { count: 0, average: 0 },
    ...overrides,
  }
}

/** Every string value anywhere in a JSON-LD object, with the key it sits under. */
function stringValues(value: unknown, key = ''): { key: string; value: string }[] {
  if (typeof value === 'string') return [{ key, value }]
  if (Array.isArray(value)) return value.flatMap((v) => stringValues(v, key))
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => stringValues(v, k))
  }
  return []
}

function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys)
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [k, ...allKeys(v)])
  }
  return []
}

const URL_KEYS = new Set(['@id', 'url', 'item', 'image', 'logo', 'availability', 'itemCondition'])

function allBlocks(): object[] {
  return [
    buildHomeGraph(),
    buildProductJsonLd(product({ approvedReviews: { count: 2, average: 4.5 } }))!,
    buildBreadcrumbs([
      { name: 'Home', path: '/' },
      { name: 'Shop', path: '/shop' },
      { name: 'Accessories', path: '/shop/accessories' },
      { name: 'Silk Blindfold' },
    ]),
  ]
}

describe('serializeJsonLd and <JsonLd>', () => {
  const hostile = '</script><script>alert(1)</script>'

  it('never lets a value close the script element', () => {
    const block = buildProductJsonLd(product({ name: hostile }))!
    const json = serializeJsonLd(block)
    expect(json).not.toContain('</script')
    expect(json).not.toContain('<')
    expect(JSON.parse(json).name).toBe(hostile)
  })

  it('renders one ld+json script whose only </script is its own closing tag', () => {
    const html = renderToStaticMarkup(createElement(JsonLd, { data: { name: hostile } }))
    expect(html.startsWith('<script type="application/ld+json">')).toBe(true)
    expect(html.match(/<\/script/g)).toHaveLength(1)
    expect(html.endsWith('</script>')).toBe(true)
  })
})

describe('URLs', () => {
  it('no URL value is relative or points at localhost', () => {
    for (const block of allBlocks()) {
      for (const { key, value } of stringValues(block)) {
        expect(value.startsWith('/'), `${key}: ${value}`).toBe(false)
        expect(value, key).not.toContain('localhost')
        if (URL_KEYS.has(key)) expect(value, key).toMatch(/^https:\/\//)
      }
    }
  })

  it('product images are absolute on calo.one, in sortOrder', () => {
    const block = buildProductJsonLd(product()) as Record<string, unknown>
    expect(block.image).toEqual([
      'https://calo.one/images/products/a.jpg',
      'https://calo.one/images/products/b.jpg',
    ])
    expect(block['@id']).toBe('https://calo.one/product/silk-blindfold#product')
  })
})

describe('buildProductJsonLd', () => {
  it('has no brand key anywhere', () => {
    for (const block of allBlocks()) expect(allKeys(block)).not.toContain('brand')
  })

  it('leaves aggregateRating out when there are no approved reviews', () => {
    const block = buildProductJsonLd(product()) as Record<string, unknown>
    expect(block).not.toHaveProperty('aggregateRating')
  })

  it('reports the approved review numbers when there are some', () => {
    const block = buildProductJsonLd(
      product({ approvedReviews: { count: 2, average: 4.5 } }),
    ) as Record<string, any>
    expect(block.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.5,
      reviewCount: 2,
    })
  })

  it('rounds the rating to one decimal, as the visible summary does', () => {
    const block = buildProductJsonLd(
      product({ approvedReviews: { count: 3, average: 13 / 3 } }),
    ) as Record<string, any>
    expect(block.aggregateRating.ratingValue).toBe(4.3)
  })

  it('is omitted with no image, no variant, or a zero price', () => {
    expect(buildProductJsonLd(product({ images: [] }))).toBeNull()
    expect(buildProductJsonLd(product({ variant: null }))).toBeNull()
    expect(buildProductJsonLd(product({ variant: { sku: 'X', price: 0, stock: 5 } }))).toBeNull()
  })

  it('offers the variant price in USD with two decimals, sold by calo.', () => {
    const block = buildProductJsonLd(product()) as Record<string, any>
    expect(block.offers).toEqual({
      '@type': 'Offer',
      url: 'https://calo.one/product/silk-blindfold',
      price: '45.00',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'OnlineStore', '@id': 'https://calo.one/#organization', name: 'calo.' },
    })
  })

  it('digital products are in stock even at stock 0', () => {
    const block = buildProductJsonLd(
      product({ isDigital: true, variant: { sku: 'GUIDE-1', price: 900, stock: 0 } }),
    ) as Record<string, any>
    expect(block.offers.availability).toBe('https://schema.org/InStock')
  })

  it('a physical product with stock 0 is out of stock', () => {
    const block = buildProductJsonLd(
      product({ variant: { sku: 'SILK-BF-01', price: 4500, stock: 0 } }),
    ) as Record<string, any>
    expect(block.offers.availability).toBe('https://schema.org/OutOfStock')
  })

  it('marks every product as adult-oriented', () => {
    const block = buildProductJsonLd(product()) as Record<string, unknown>
    expect(block.hasAdultConsideration).toBe('https://schema.org/SexualContentConsideration')
    expect(isAdultOriented({ categoryId: 'anything' })).toBe(true)
  })

  it('omits a sku that contains whitespace', () => {
    const block = buildProductJsonLd(
      product({ variant: { sku: 'SILK BF 01', price: 4500, stock: 3 } }),
    ) as Record<string, unknown>
    expect(block).not.toHaveProperty('sku')
    expect((buildProductJsonLd(product()) as Record<string, unknown>).sku).toBe('SILK-BF-01')
  })

  it('omits material when it is not filled', () => {
    expect(buildProductJsonLd(product({ materialInfo: null }))).not.toHaveProperty('material')
    expect(buildProductJsonLd(product({ materialInfo: '  ' }))).not.toHaveProperty('material')
    expect((buildProductJsonLd(product()) as Record<string, unknown>).material).toBe(
      '100% mulberry silk',
    )
  })

  it('falls back to the full description cut at a word, at most 300 characters', () => {
    const words = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ')
    const block = buildProductJsonLd(
      product({ shortDescription: '', fullDescription: words }),
    ) as Record<string, string>
    expect(block.description.length).toBeLessThanOrEqual(300)
    expect(words.startsWith(block.description)).toBe(true)
    expect(words.charAt(block.description.length)).toBe(' ')
  })

  it('uses only allow-listed keys, so no viewer count can slip in', () => {
    const input = {
      ...product({ approvedReviews: { count: 2, average: 4.5 } }),
      viewCount: 812,
      purchaseCount: 40,
      badge: 'bestseller',
    }
    const block = buildProductJsonLd(input) as Record<string, unknown>
    expect(PRODUCT_LD_KEYS.length).toBeGreaterThan(0)
    for (const key of Object.keys(block)) expect(PRODUCT_LD_KEYS).toContain(key)
    expect(Object.keys(block)).toEqual(expect.arrayContaining([...PRODUCT_LD_KEYS]))
  })
})

describe('buildBreadcrumbs', () => {
  it('lists positions from 1, with absolute items except the last', () => {
    expect(
      buildBreadcrumbs([
        { name: 'Home', path: '/' },
        { name: 'Shop', path: '/shop' },
        { name: 'Accessories' },
      ]),
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://calo.one/' },
        { '@type': 'ListItem', position: 2, name: 'Shop', item: 'https://calo.one/shop' },
        { '@type': 'ListItem', position: 3, name: 'Accessories' },
      ],
    })
  })
})

describe('buildHomeGraph', () => {
  it('is exactly the graph in spec 10.2', () => {
    expect(buildHomeGraph()).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'OnlineStore',
          '@id': 'https://calo.one/#organization',
          name: 'calo.',
          url: 'https://calo.one',
          logo: 'https://calo.one/images/brand/calo-logo-512.png',
          description: 'A calm, private place to shop for intimacy and wellness.',
          contactPoint: {
            '@type': 'ContactPoint',
            contactType: 'customer service',
            url: 'https://calo.one/support',
          },
        },
        {
          '@type': 'WebSite',
          '@id': 'https://calo.one/#website',
          name: 'calo.',
          alternateName: 'calo',
          url: 'https://calo.one',
          publisher: { '@id': 'https://calo.one/#organization' },
        },
      ],
    })
  })

  it('is used by the home page and nowhere else', () => {
    const users = sourceFiles(SRC)
      .filter((f) => !f.includes(join('src', '__tests__')))
      .filter((f) => !f.endsWith(join('lib', 'seo', 'structured-data.ts')))
      .filter((f) => readFileSync(f, 'utf8').includes('buildHomeGraph'))
      .map((f) => relative(ROOT, f))
    expect(users).toEqual([join('src', 'app', 'page.tsx')])
  })

  it('OnlineStore and WebSite blocks come only from the home builder', () => {
    const offenders = sourceFiles(SRC)
      .filter((f) => !f.includes(join('src', '__tests__')))
      .filter((f) => !f.endsWith(join('lib', 'seo', 'structured-data.ts')))
      .filter((f) => /['"]@type['"]\s*:\s*['"](OnlineStore|WebSite|Organization)['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(ROOT, f))
    expect(offenders).toEqual([])
  })
})

describe('isPurchasable', () => {
  it('digital products are always available', () => {
    expect(isPurchasable({ isDigital: true }, { stock: 0 })).toBe(true)
    expect(isPurchasable({ isDigital: true }, null)).toBe(true)
  })

  it('physical products need a variant with stock', () => {
    expect(isPurchasable({ isDigital: false }, { stock: 1 })).toBe(true)
    expect(isPurchasable({ isDigital: false }, { stock: 0 })).toBe(false)
    expect(isPurchasable({ isDigital: false }, null)).toBe(false)
    expect(isPurchasable({ isDigital: false }, undefined)).toBe(false)
  })
})

describe('pages', () => {
  const read = (p: string) => readFileSync(join(SRC, 'app', p), 'utf8')

  it('product and category pages render JSON-LD only through <JsonLd>', () => {
    for (const p of ['product/[slug]/page.tsx', 'shop/[category]/page.tsx', 'page.tsx']) {
      const src = read(p)
      expect(src, p).toContain('<JsonLd')
      expect(src, p).not.toContain('application/ld+json')
    }
  })

  it('the product page decides "Out of Stock" with isPurchasable', () => {
    const src = read('product/[slug]/ProductDetailClient.tsx')
    expect(src).toContain('isPurchasable(')
    expect(src).not.toContain('inventoryCount === 0')
  })

  it('the category page shows a Home → Shop → category trail instead of "Back to Shop"', () => {
    const src = read('shop/[category]/CategoryClient.tsx')
    expect(src).not.toContain('Back to Shop')
    expect(src).toContain('aria-label="Breadcrumb"')
  })
})
