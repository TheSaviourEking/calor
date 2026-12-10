import Link from 'next/link'
import { db } from '@/lib/db'

// Homepage "Shop by category": a typographic list, one row per category, in the house style
// (numbered, display-serif name, an italic line, an arrow). Approved mock-up, 2026-12-10.

// The line under each name. A category without one here shows its own description.
const CATEGORY_LINES: Record<string, string> = {
  'intimacy-toys': 'Quiet companions, chosen with care.',
  'wellness-body': 'Oils, balms and slow rituals.',
  'lingerie-apparel': 'Silk and lace, close to the skin.',
  'adult-fiction': 'Stories for after the lights go low.',
  'education-media': 'Guides to knowing each other better.',
  couples: 'Games and rituals for two.',
  'sexual-health': 'The essentials, plainly done.',
}

// Kept off the homepage; still in the shop for those who look for it
const HIDDEN_ON_HOME = new Set(['kink-fetish'])

async function getCategories() {
  const categories = await db.category.findMany({
    orderBy: { sortOrder: 'asc' },
    select: { id: true, slug: true, name: true, description: true },
  })
  return categories.filter((category) => !HIDDEN_ON_HOME.has(category.slug))
}

export default async function CategoryGrid() {
  const categories = await getCategories()
  if (categories.length === 0) return null

  return (
    <section id="categories" className="py-20 lg:py-32 bg-warm-white">
      <div className="max-w-[1120px] mx-auto px-6 lg:px-8">
        <div className="flex flex-col items-center gap-4 lg:gap-5 mb-11 lg:mb-[72px] text-center">
          <div className="flex items-center gap-3 lg:gap-4">
            <span className="w-7 lg:w-10 h-px bg-terracotta/40" aria-hidden="true" />
            <span className="eyebrow">Shop by Category</span>
            <span className="w-7 lg:w-10 h-px bg-terracotta/40" aria-hidden="true" />
          </div>
          <h2
            className="font-display text-charcoal leading-none"
            style={{ fontSize: 'clamp(2.375rem, 4vw, 3.5rem)', fontWeight: 300 }}
          >
            Every <em className="text-terracotta italic">dimension</em> of intimacy
          </h2>
        </div>

        <nav aria-label="Shop by category" className="border-b border-sand">
          <ul>
            {categories.map((category, index) => {
              const line = CATEGORY_LINES[category.slug] ?? category.description?.trim() ?? ''
              return (
                <li key={category.id}>
                  <Link
                    href={`/shop/${category.slug}`}
                    className="group flex items-center gap-4 border-t border-sand px-1 py-[22px] min-h-11 transition-colors duration-500 hover:bg-cream focus-visible:bg-cream active:bg-cream lg:grid lg:grid-cols-[72px_minmax(0,1.15fr)_minmax(0,1fr)_40px] lg:items-baseline lg:gap-x-6 lg:px-5 lg:py-[30px]"
                  >
                    <span className="hidden lg:block font-body text-[11px] tracking-[0.2em] text-mid-gray" aria-hidden="true">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="flex flex-1 min-w-0 flex-col gap-1.5 lg:contents">
                      <span
                        className="font-display text-charcoal text-[29px] leading-[1.05] lg:text-[44px] lg:leading-none motion-safe:transition-transform motion-safe:duration-500 lg:group-hover:translate-x-3 lg:group-focus-visible:translate-x-3"
                        style={{ fontWeight: 300 }}
                      >
                        {category.name}
                      </span>
                      {line && (
                        <span className="font-display italic text-mid-gray text-[17px] leading-[1.3] lg:text-[21px]">
                          {line}
                        </span>
                      )}
                    </span>
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 28 12"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1"
                      className="h-3 w-[22px] shrink-0 text-charcoal lg:w-7 lg:justify-self-end motion-safe:transition-transform motion-safe:duration-500 transition-colors group-hover:translate-x-1.5 group-hover:text-terracotta group-focus-visible:translate-x-1.5 group-focus-visible:text-terracotta"
                    >
                      <path d="M0 6h26M21 1l5 5-5 5" />
                    </svg>
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        <div className="flex justify-center mt-10 lg:mt-14">
          <Link
            href="/shop"
            className="font-body text-[11px] tracking-[0.25em] uppercase text-charcoal border border-charcoal px-7 lg:px-8 py-4 transition-colors duration-300 hover:text-ember hover:border-ember"
          >
            View the whole collection
          </Link>
        </div>
      </div>
    </section>
  )
}
