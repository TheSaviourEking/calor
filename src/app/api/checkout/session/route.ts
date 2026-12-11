import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/auth/session'

// The checkout form (name, address, email) is kept here for 30 minutes so it never sits
// in the browser's storage. Only the browser that created a checkout can read it back:
// its id travels in the query, and must match this httpOnly cookie set on creation.
// With guest checkout open to anyone, the id alone is not enough (it also lands in logs).
const COOKIE = 'calor_checkout'
const TTL_SECONDS = 30 * 60

// POST - Create checkout session (store form data server-side)
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    const body = await request.json()

    const checkoutSession = await db.checkoutSession.create({
      data: {
        customerId: session?.customerId || null,
        guestEmail: body.email || null,
        data: body,
        expiresAt: new Date(Date.now() + TTL_SECONDS * 1000),
      },
    })

    const response = NextResponse.json({ sessionId: checkoutSession.id })
    response.cookies.set(COOKIE, checkoutSession.id, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: TTL_SECONDS,
    })
    return response
  } catch (error) {
    console.error('Checkout session creation error:', error)
    return NextResponse.json({ error: 'Failed to create checkout session' }, { status: 500 })
  }
}

// GET - Retrieve checkout session data
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const sessionId = searchParams.get('id')

    if (!sessionId) {
      return NextResponse.json({ error: 'Session ID required' }, { status: 400 })
    }

    // Another browser, or a copied id, gets the same answer as an unknown one
    if (request.cookies.get(COOKIE)?.value !== sessionId) {
      return NextResponse.json({ error: 'Session expired or not found' }, { status: 404 })
    }

    const checkoutSession = await db.checkoutSession.findUnique({
      where: { id: sessionId },
    })

    if (!checkoutSession || checkoutSession.expiresAt < new Date()) {
      return NextResponse.json({ error: 'Session expired or not found' }, { status: 404 })
    }

    return NextResponse.json({ data: checkoutSession.data })
  } catch (error) {
    console.error('Checkout session fetch error:', error)
    return NextResponse.json({ error: 'Failed to fetch checkout session' }, { status: 500 })
  }
}
