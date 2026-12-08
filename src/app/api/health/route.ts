import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

const TIMEOUT_MS = 2000
const headers = { 'Cache-Control': 'no-store' }

// Liveness plus database reachability. No auth; never reports the cause.
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      db.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)
      }),
    ])
    return NextResponse.json({ ok: true }, { status: 200, headers })
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers })
  } finally {
    clearTimeout(timer)
  }
}
