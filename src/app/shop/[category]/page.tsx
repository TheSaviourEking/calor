import { db } from "@/lib/db";
import ClientWrapper from "@/components/layout/ClientWrapper";
import CategoryClient from "./CategoryClient";
import Link from "next/link";
import { serialise } from "@/lib/serialise";
import { PUBLIC_IMAGE_SELECT } from '@/lib/photos/public-image'
import type { Metadata } from "next";
import { pageMetadata } from '@/lib/seo/metadata'

export const dynamic = 'force-dynamic'

interface PageProps {
  params: Promise<{ category: string }>;
}

async function getCategory(slug: string) {
  return db.category.findUnique({
    where: { slug },
    include: {
      _count: { select: { products: true } },
    },
  });
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { category: slug } = await params;
  const category = await db.category.findUnique({
    where: { slug },
    select: {
      slug: true,
      name: true,
      description: true,
      _count: { select: { products: { where: { published: true } } } },
    },
  });

  if (!category) {
    return { title: 'Category not found' };
  }

  // Neutral card: a category name in a chat preview says what someone was browsing (spec 8.3).
  const metadata = pageMetadata({
    path: `/shop/${category.slug}`,
    title: category.name,
    description: category.description || `${category.name} at calo. Sent in plain packaging.`,
    card: 'neutral',
  });
  // An empty category stays a 200 for shoppers but is kept out of search (spec 6).
  return category._count.products === 0 ? { ...metadata, robots: { index: false } } : metadata;
}

async function getProductsByCategory(categorySlug: string) {
  return db.product.findMany({
    where: {
      published: true,
      category: { slug: categorySlug },
    },
    include: {
      category: {
        select: { name: true, slug: true },
      },
      variants: { take: 1 },
      images: { take: 2, orderBy: { sortOrder: "asc" }, select: PUBLIC_IMAGE_SELECT },
      videos: {
        take: 1,
        orderBy: { sortOrder: "asc" },
        select: { url: true, title: true, videoType: true }
      },
    },
    orderBy: { createdAt: "desc" },
  });
}

export default async function CategoryPage({ params }: PageProps) {
  const { category: categorySlug } = await params;
  const [category, products] = await Promise.all([
    getCategory(categorySlug),
    getProductsByCategory(categorySlug),
  ]);

  if (!category) {
    return (
      <ClientWrapper>
        <div className="min-h-screen pt-20 flex items-center justify-center">
          <div className="text-center">
            <h1 className="font-display text-charcoal text-2xl mb-4">
              Category not found
            </h1>
            <Link
              href="/shop"
              className="font-body text-terracotta hover:underline"
            >
              Browse all products
            </Link>
          </div>
        </div>
      </ClientWrapper>
    );
  }

  return (
    <ClientWrapper>
      <CategoryClient category={serialise(category) as any} products={serialise(products) as any} />
    </ClientWrapper>
  );
}
