import { db } from '@/lib/db'
import ClientWrapper from '@/components/layout/ClientWrapper'
import BlogPageClient from './BlogPageClient'
import { serialise } from '@/lib/serialise'
import type { Metadata } from 'next'
import { pageMetadata } from '@/lib/seo/metadata'
import { BLOG_INDEX_PATH } from '@/lib/seo/site'

export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const metadata = pageMetadata({
    path: BLOG_INDEX_PATH,
    title: 'Journal',
    description: 'Plain-spoken guides to intimacy, care and choosing well.',
    card: 'full',
  })
  // Kept out of search while there is nothing to read (spec 6).
  const anyPost = await db.blogPost.findFirst({
    where: { published: true, publishedAt: { lte: new Date() } },
    select: { id: true },
  })
  return anyPost ? metadata : { ...metadata, robots: { index: false } }
}

async function getBlogData() {
  const [posts, categories, featuredPost] = await Promise.all([
    db.blogPost.findMany({
      where: { published: true, publishedAt: { lte: new Date() } },
      include: {
        author: { select: { id: true, name: true, avatar: true } },
        category: { select: { id: true, name: true, slug: true } },
      },
      orderBy: { publishedAt: 'desc' },
      take: 12,
    }),
    db.blogCategory.findMany({
      include: {
        _count: { select: { posts: { where: { published: true } } } },
      },
      orderBy: { name: 'asc' },
    }),
    db.blogPost.findFirst({
      where: { published: true, publishedAt: { lte: new Date() } },
      include: {
        author: { select: { id: true, name: true, avatar: true } },
        category: { select: { id: true, name: true, slug: true } },
      },
      orderBy: { viewCount: 'desc' },
    }),
  ])

  return { posts, categories, featuredPost }
}

export default async function BlogPage() {
  const { posts, categories, featuredPost } = await getBlogData()
  
  return (
    <ClientWrapper>
      <BlogPageClient
        initialPosts={serialise(posts) as any}
        categories={serialise(categories) as any}
        featuredPost={serialise(featuredPost) as any}
      />
    </ClientWrapper>
  )
}
