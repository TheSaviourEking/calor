'use client'

import Link from 'next/link'
import ProductCard from '@/components/product/ProductCard'

interface Product {
  id: string
  slug: string
  name: string
  shortDescription: string
  badge: string | null
  originalPrice: number | null
  viewCount: number
  purchaseCount: number
  isDigital: boolean
  category: {
    name: string
    slug: string
  }
  variants: Array<{
    id: string
    price: number
  }>
  images: Array<{
    url: string
    altText: string
  }>
  videos?: Array<{
    url: string
    title: string | null
    videoType?: string
  }>
}

interface Category {
  id: string
  slug: string
  name: string
  description: string | null
  iconName: string
  _count: { products: number }
}

interface CategoryClientProps {
  category: Category
  products: Product[]
}

export default function CategoryClient({ category, products }: CategoryClientProps) {
  return (
    <div className="min-h-screen pt-20">
      {/* Header */}
      <div className="bg-charcoal py-16">
        <div className="max-w-7xl mx-auto px-6 lg:px-8">
          <nav aria-label="Breadcrumb" className="mb-6">
            <ol className="flex flex-wrap items-center gap-2 font-body text-sm text-warm-gray">
              <li>
                <Link href="/" className="hover:text-terracotta transition-colors">
                  Home
                </Link>
              </li>
              <li className="flex items-center gap-2">
                <span aria-hidden="true">/</span>
                <Link href="/shop" className="hover:text-terracotta transition-colors">
                  Shop
                </Link>
              </li>
              <li className="flex items-center gap-2">
                <span aria-hidden="true">/</span>
                <span aria-current="page" className="text-cream">
                  {category.name}
                </span>
              </li>
            </ol>
          </nav>
          <div className="flex items-center gap-3 mb-4">
            <h1
              className="font-display text-cream"
              style={{ fontSize: 'clamp(2.5rem, 4vw, 4rem)', fontWeight: 300 }}
            >
              {category.name}
            </h1>
          </div>
          {category.description && (
            <p className="font-body text-warm-gray text-base max-w-lg">
              {category.description}
            </p>
          )}
          <p className="font-body text-warm-gray text-sm mt-4">
            {category._count.products} products
          </p>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 lg:px-8 py-12">
        {products.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-8">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <div className="text-center py-16">
            <p className="font-body text-warm-gray text-lg">
              No products in this category yet.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
