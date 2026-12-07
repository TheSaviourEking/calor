// @vitest-environment node
/// <reference types="vite/client" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { db } = vi.hoisted(() => ({ db: { $queryRaw: vi.fn() } as any }))
vi.mock('@/lib/db', () => ({ db }))

import { GET } from '@/app/api/health/route'

describe('GET /api/health', () => {
  beforeEach(() => {
    db.$queryRaw.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it('answers 200 {ok:true} when SELECT 1 resolves', async () => {
    db.$queryRaw.mockResolvedValue([{ '?column?': 1 }])
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('answers 503 {ok:false} without error text when the query rejects', async () => {
    db.$queryRaw.mockRejectedValue(new Error('secret connection string postgres://u:p@host'))
    const res = await GET()
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ ok: false })
    expect(text).not.toMatch(/secret|postgres/)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('answers 503 after 2 s when the query hangs', async () => {
    vi.useFakeTimers()
    db.$queryRaw.mockReturnValue(new Promise(() => {}))
    const pending = GET()
    await vi.advanceTimersByTimeAsync(2000)
    const res = await pending
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ ok: false })
    expect(vi.getTimerCount()).toBe(0)
  })
})
