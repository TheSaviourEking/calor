// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const db = vi.hoisted(() => ({ category: { findMany: vi.fn() } }))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: any) => React.createElement('a', { href, ...rest }, children),
}))

import CategoryGrid from '@/components/home/CategoryGrid'

const seeded = [
  { id: 'c1', slug: 'intimacy-toys', name: 'Intimacy & Toys', description: 'Personal massagers.' },
  { id: 'c2', slug: 'wellness-body', name: 'Wellness & Body', description: 'Lubricants.' },
  { id: 'c8', slug: 'kink-fetish', name: 'Kink & Fetish', description: 'Restraints.' },
  { id: 'c9', slug: 'new-thing', name: 'New Thing', description: '  A category added later.  ' },
]

async function render() {
  return renderToStaticMarkup(await CategoryGrid())
}

beforeEach(() => {
  db.category.findMany.mockReset()
  db.category.findMany.mockResolvedValue(seeded)
})

describe('homepage category list', () => {
  it('lists the categories in order as links to their shop pages, numbered', async () => {
    const html = await render()
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
    expect(hrefs).toEqual(['/shop/intimacy-toys', '/shop/wellness-body', '/shop/new-thing', '/shop'])
    expect(html).toContain('>01<')
    expect(html).toContain('>03<')
    expect(db.category.findMany.mock.calls[0][0].orderBy).toEqual({ sortOrder: 'asc' })
  })

  it('keeps Kink & Fetish off the homepage', async () => {
    const html = await render()
    expect(html).not.toContain('kink-fetish')
    expect(html).not.toContain('Kink')
  })

  it("shows the house line for known categories and a new category's own description", async () => {
    const html = await render()
    expect(html).toContain('Quiet companions, chosen with care.')
    expect(html).toContain('Oils, balms and slow rituals.')
    expect(html).toContain('A category added later.')
    expect(html).not.toContain('Personal massagers.')
  })

  it('is a labelled navigation list with decorative arrows and no product counts or icons', async () => {
    const html = await render()
    expect(html).toContain('<nav aria-label="Shop by category"')
    expect(html).toMatch(/<svg aria-hidden="true"/)
    expect(html).not.toMatch(/products</)
    expect(html).not.toContain('lucide')
  })

  it('renders nothing when there are no categories', async () => {
    db.category.findMany.mockResolvedValue([])
    expect(await CategoryGrid()).toBeNull()
  })
})
