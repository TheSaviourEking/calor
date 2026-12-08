import { REVIEW_AUTHOR_SELECT, toPublicReview } from '@/lib/reviews/public-review';
import { db } from "@/lib/db";
import { notFound } from 'next/navigation';
import ClientWrapper from "@/components/layout/ClientWrapper";
import ProductDetailClient from "./ProductDetailClient";
import { serialise } from "@/lib/serialise";

export const dynamic = 'force-dynamic'

export const revalidate = 3600; // Revalidate every hour

interface PageProps {
  params: Promise<{ slug: string }>;
}

import { Metadata } from 'next';
import { PUBLIC_IMAGE_SELECT } from '@/lib/photos/public-image'
import { pageMetadata } from '@/lib/seo/metadata'
import { isSearchExcludedCategory } from '@/lib/seo/route-policy'
import { buildBreadcrumbs, buildProductJsonLd, cutAtWord } from '@/lib/seo/structured-data'
import { JsonLd } from '@/lib/seo/json-ld'

async function getProduct(slug: string) {
  return db.product.findUnique({
    where: { slug, published: true },
    include: {
      category: true,
      variants: { orderBy: { id: 'asc' } },
      images: { orderBy: { sortOrder: "asc" }, select: PUBLIC_IMAGE_SELECT },
      videos: {
        where: { isActive: true },
        orderBy: [{ isFeatured: "desc" }, { sortOrder: "asc" }],
      },
      sensoryProfile: true,
      features: true,
      sizeVisualization: true,
      sizeRecommendation: true,
      model3D: true,
      regionalPrices: true,
    },
  });
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProduct(slug);

  if (!product) notFound();

  const metadata = pageMetadata({
    path: `/product/${product.slug}`,
    title: product.metaTitle || product.name,
    // Trimmed first, so a whitespace-only field falls through to the next one.
    description:
      product.metaDescription?.trim() ||
      product.shortDescription.trim() ||
      cutAtWord(product.fullDescription, 155),
    card: 'neutral',
  });
  // Products in a category kept out of search are noindex too (spec 6).
  return isSearchExcludedCategory(product.category.slug)
    ? { ...metadata, robots: { index: false } }
    : metadata;
}

async function getRelatedProducts(categoryId: string, excludeId: string) {
  return db.product.findMany({
    where: {
      published: true,
      categoryId,
      id: { not: excludeId },
    },
    include: {
      category: { select: { name: true, slug: true } },
      variants: {
        take: 1,
        select: { id: true, price: true, stock: true },
      },
      images: {
        take: 1,
        select: { url: true, altText: true, treatment: true },
      },
      videos: {
        take: 1,
        select: { url: true, title: true, videoType: true },
      },
    },
    take: 4,
  });
}

async function getPackagingPhotos() {
  return db.packagingPhoto.findMany({
    where: { isActive: true },
    orderBy: [{ isDefault: "desc" }],
  });
}

async function getReviews(productId: string) {
  const reviews = await db.review.findMany({
    where: { productId, isApproved: true },
    include: {
      customer: { select: REVIEW_AUTHOR_SELECT },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const stats = await db.review.aggregate({
    where: { productId, isApproved: true },
    _avg: { rating: true },
    _count: { id: true },
  });

  const ratingDistribution = await db.review.groupBy({
    by: ['rating'],
    where: { productId, isApproved: true },
    _count: { rating: true },
  });

  const summary = {
    averageRating: stats._avg.rating || 0,
    totalReviews: stats._count.id,
    distribution: {
      5: ratingDistribution.find(r => r.rating === 5)?._count.rating || 0,
      4: ratingDistribution.find(r => r.rating === 4)?._count.rating || 0,
      3: ratingDistribution.find(r => r.rating === 3)?._count.rating || 0,
      2: ratingDistribution.find(r => r.rating === 2)?._count.rating || 0,
      1: ratingDistribution.find(r => r.rating === 1)?._count.rating || 0,
    },
  };

  return { reviews: reviews.map(toPublicReview), summary };
}

export default async function ProductPage({ params }: PageProps) {
  const { slug } = await params;
  const product = await getProduct(slug);

  if (!product) notFound();

  const [relatedProducts, packagingPhotos, reviewsData] = await Promise.all([
    getRelatedProducts(product.categoryId, product.id),
    getPackagingPhotos(),
    getReviews(product.id),
  ]);

  const productLd = buildProductJsonLd({
    ...product,
    variant: product.variants[0] ?? null,
    approvedReviews: {
      count: reviewsData.summary.totalReviews,
      average: reviewsData.summary.averageRating,
    },
  })
  // Mirrors the visible trail in ProductDetailClient.
  const breadcrumbsLd = buildBreadcrumbs([
    { name: 'Home', path: '/' },
    { name: 'Shop', path: '/shop' },
    { name: product.category.name, path: `/shop/${product.category.slug}` },
    { name: product.name },
  ])

  return (
    <ClientWrapper>
      {productLd && <JsonLd data={productLd} />}
      <JsonLd data={breadcrumbsLd} />
      <ProductDetailClient
        product={serialise(product)}
        relatedProducts={serialise(relatedProducts)}
        packagingPhotos={serialise(packagingPhotos)}
        initialReviews={serialise(reviewsData.reviews)}
        initialReviewSummary={serialise(reviewsData.summary)}
      />
    </ClientWrapper>
  );
}
