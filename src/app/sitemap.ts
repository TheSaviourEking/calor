import type { MetadataRoute } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { db } from '@/lib/db'
import { isIndexable, absoluteUrl, BLOG_INDEX_PATH, blogPostPath } from '@/lib/seo/site'
import { STATIC_SITEMAP_PATHS, NOINDEX_CATEGORY_SLUGS, SEARCH_EXCLUDED_CATEGORIES } from '@/lib/seo/route-policy'

// Read at request time: the build has only a placeholder database (spec 5.6).
export const dynamic = 'force-dynamic'

// No try/catch around the queries: a database failure must be a 500 that crawlers retry,
// never an empty sitemap.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = (await headers()).get('host')
  if (!isIndexable(host)) notFound()

  const [products, categories, posts] = await Promise.all([
    db.product.findMany({
      where: { published: true, category: { slug: { notIn: [...SEARCH_EXCLUDED_CATEGORIES] } } },
      select: { slug: true },
      orderBy: { slug: 'asc' },
    }),
    db.category.findMany({
      where: { slug: { notIn: [...NOINDEX_CATEGORY_SLUGS] }, products: { some: { published: true } } },
      select: { slug: true },
      orderBy: { slug: 'asc' },
    }),
    db.blogPost.findMany({
      where: { published: true, publishedAt: { lte: new Date() } },
      select: { slug: true, publishedAt: true },
      orderBy: { publishedAt: 'desc' },
    }),
  ])

  const entries: MetadataRoute.Sitemap = [
    ...STATIC_SITEMAP_PATHS.map((p) => ({ url: absoluteUrl(p) })),
    ...categories.map((c) => ({ url: absoluteUrl(`/shop/${c.slug}`) })),
    ...products.map((p) => ({ url: absoluteUrl(`/product/${p.slug}`) })),
  ]
  if (posts.length > 0) {
    entries.push({ url: absoluteUrl(BLOG_INDEX_PATH) })
    for (const post of posts) {
      entries.push({ url: absoluteUrl(blogPostPath(post.slug)), lastModified: post.publishedAt ?? undefined })
    }
  }
  return entries
}
