import { isPurchasable } from '@/lib/catalog/availability'
import { SITE_URL, absoluteUrl } from '@/lib/seo/site'

/*
 * Pure builders for every JSON-LD block (spec 10). Rows in, plain objects out. A property is
 * only emitted when its source holds a real value that the page also shows; nothing here may
 * carry the viewer counter, view counts, sold counts or badges.
 */

const SCHEMA = 'https://schema.org'
const ORGANIZATION_ID = `${SITE_URL}/#organization`
const WEBSITE_ID = `${SITE_URL}/#website`
const BRAND_NAME = 'calo.'

/** JSON for a `<script type="application/ld+json">`, with `<` escaped so no value can close it. */
export function serializeJsonLd(data: object): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

/** The first `max` characters of `text`, cut back to the last whole word. */
export function cutAtWord(text: string, max: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) return trimmed
  const cut = trimmed.slice(0, max + 1)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : trimmed.slice(0, max)).trimEnd()
}

/** Home page only (spec 10.2): the shop and the website, in one graph. */
export function buildHomeGraph(): object {
  return {
    '@context': SCHEMA,
    '@graph': [
      {
        '@type': 'OnlineStore',
        '@id': ORGANIZATION_ID,
        name: BRAND_NAME,
        url: SITE_URL,
        logo: absoluteUrl('/images/brand/calo-logo-512.png'),
        description: 'A calm, private place to shop for intimacy and wellness.',
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'customer service',
          url: absoluteUrl('/support'),
        },
      },
      {
        '@type': 'WebSite',
        '@id': WEBSITE_ID,
        name: BRAND_NAME,
        alternateName: 'calo',
        url: SITE_URL,
        publisher: { '@id': ORGANIZATION_ID },
      },
    ],
  }
}

/**
 * Do this product's listings carry Google's adult-content marker? Every product for now;
 * the one place to change if the owner later decides per category (spec 10.3).
 */
export function isAdultOriented(_product: { categoryId: string }): boolean {
  return true
}

export interface ProductLdInput {
  slug: string
  name: string
  shortDescription: string
  fullDescription: string
  materialInfo: string | null
  isDigital: boolean
  categoryId: string
  category: { name: string; slug: string }
  images: { url: string; sortOrder: number }[]
  /** The offered variant: the first by id, as the page selects it. */
  variant: { sku: string; price: number; stock: number } | null
  approvedReviews: { count: number; average: number }
}

/** Every key a Product block may have. Anything else is a bug. */
export const PRODUCT_LD_KEYS = [
  '@context',
  '@type',
  '@id',
  'name',
  'description',
  'image',
  'sku',
  'category',
  'material',
  'hasAdultConsideration',
  'offers',
  'aggregateRating',
] as const

/** Product block for `/product/[slug]` (spec 10.3), or null when there is nothing honest to offer. */
export function buildProductJsonLd(input: ProductLdInput): object | null {
  const { variant } = input
  if (input.images.length === 0 || !variant || !(variant.price > 0)) return null

  const url = absoluteUrl(`/product/${input.slug}`)
  const description = input.shortDescription.trim() || cutAtWord(input.fullDescription, 300)
  const material = input.materialInfo?.trim()
  const images = [...input.images]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((image) => absoluteUrl(image.url))

  const block: Record<string, unknown> = {
    '@context': SCHEMA,
    '@type': 'Product',
    '@id': `${url}#product`,
    name: input.name,
    ...(description && { description }),
    image: images,
    ...(variant.sku && !/\s/.test(variant.sku) && { sku: variant.sku }),
    category: input.category.name,
    ...(material && { material }),
    ...(isAdultOriented(input) && {
      hasAdultConsideration: `${SCHEMA}/SexualContentConsideration`,
    }),
    offers: {
      '@type': 'Offer',
      url,
      price: (variant.price / 100).toFixed(2),
      priceCurrency: 'USD',
      availability: isPurchasable(input, variant)
        ? `${SCHEMA}/InStock`
        : `${SCHEMA}/OutOfStock`,
      itemCondition: `${SCHEMA}/NewCondition`,
      seller: { '@type': 'OnlineStore', '@id': ORGANIZATION_ID, name: BRAND_NAME },
    },
    ...(input.approvedReviews.count > 0 && {
      aggregateRating: {
        '@type': 'AggregateRating',
        // One decimal, the same number the visible review summary shows.
        ratingValue: Number(input.approvedReviews.average.toFixed(1)),
        reviewCount: input.approvedReviews.count,
      },
    }),
  }
  return block
}

/** BreadcrumbList mirroring a visible trail (spec 10.4). The current page has no `path`. */
export function buildBreadcrumbs(items: { name: string; path?: string }[]): object {
  return {
    '@context': SCHEMA,
    '@type': 'BreadcrumbList',
    itemListElement: items.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      ...(crumb.path !== undefined && { item: absoluteUrl(crumb.path) }),
    })),
  }
}
