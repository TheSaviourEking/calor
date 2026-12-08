import { NextRequest, NextResponse } from 'next/server'
import { AGE_COOKIE, AGE_COOKIE_MAX_AGE } from '@/lib/age/cookie'
import { safeInternalPath } from '@/lib/safe-redirect'

function returnPath(request: NextRequest): string {
  const referer = request.headers.get('referer')
  if (!referer) return '/'
  try {
    const ref = new URL(referer)
    if (ref.origin !== new URL(request.url).origin) return '/'
    return safeInternalPath(ref.pathname + ref.search)
  } catch {
    return '/'
  }
}

export async function POST(request: NextRequest) {
  const wantsJson = (request.headers.get('accept') ?? '').includes('application/json')
  const response = wantsJson
    ? new NextResponse(null, { status: 204 })
    : NextResponse.redirect(new URL(returnPath(request), request.url), 303)

  response.cookies.set(AGE_COOKIE, '1', {
    path: '/',
    maxAge: AGE_COOKIE_MAX_AGE,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: false,
  })
  return response
}
