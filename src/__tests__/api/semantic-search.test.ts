// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const db = vi.hoisted(() => ({ product: { findMany: vi.fn() } }))
vi.mock('@/lib/db', () => ({ db }))

import { POST } from '@/app/api/search/semantic/route'

const row = (id: string, badge: string | null) => ({
  id,
  slug: id,
  name: `Rose oil ${id}`,
  shortDescription: 'Warm massage oil.',
  badge,
  purchaseCount: 0,
  inventoryCount: 5,
  isDigital: false,
  originalPrice: null,
  category: { id: 'c', name: 'Massage', slug: 'massage' },
  variants: [{ id: 'v', price: 1000, stock: 5 }],
  images: [],
  _count: { reviews: 0 },
})

async function search(query: string) {
  const req = new NextRequest('http://localhost/api/search/semantic', {
    method: 'POST',
    body: JSON.stringify({ query }),
  })
  const res = await POST(req)
  return (await res.json()) as { results: Array<{ id: string; relevanceScore: number }> }
}

beforeEach(() => db.product.findMany.mockReset())

describe('semantic search ranking', () => {
  it('gives a bestseller badge no boost: badges are not backed by sales data', async () => {
    db.product.findMany.mockResolvedValue([row('plain', null), row('badged', 'bestseller')])
    const { results } = await search('rose oil')
    const score = Object.fromEntries(results.map((r) => [r.id, r.relevanceScore]))
    expect(score.badged).toBe(score.plain)
  })

  it('keeps the database order for equal scores, so a badge cannot jump the queue', async () => {
    db.product.findMany.mockResolvedValue([row('plain', null), row('badged', 'bestseller')])
    const { results } = await search('rose oil')
    expect(results.map((r) => r.id)).toEqual(['plain', 'badged'])
  })
})
