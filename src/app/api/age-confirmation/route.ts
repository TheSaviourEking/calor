import { NextRequest, NextResponse } from 'next/server'
import { AGE_COOKIE, AGE_COOKIE_MAX_AGE } from '@/lib/age/cookie'
import { safeInternalPath } from '@/lib/safe-redirect'

function returnPath(request: NextRequest): string {
  const referer = request.headers.get('referer')
  if (!referer) return '/'
  try {
    const ref = new URL(referer)
    // Behind the standalone server request.url is the internal listen origin; the visitor's host is in Host.
    const host = request.headers.get('host') ?? new URL(request.url).host
    if (ref.host.toLowerCase() !== host.toLowerCase()) return '/'
    return safeInternalPath(ref.pathname + ref.search)
  } catch {
    return '/'
  }
}

export async function POST(request: NextRequest) {
  const wantsJson = (request.headers.get('accept') ?? '').includes('application/json')
  const response = wantsJson
    ? new NextResponse(null, { status: 204 })
    : new NextResponse(null, { status: 303, headers: { Location: returnPath(request) } })

  response.cookies.set(AGE_COOKIE, '1', {
    path: '/',
    maxAge: AGE_COOKIE_MAX_AGE,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: false,
  })
  return response
}
