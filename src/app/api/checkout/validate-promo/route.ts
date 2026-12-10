import { NextRequest, NextResponse } from 'next/server'
import { discountForPromo } from '@/lib/orders/pricing'
import { db } from '@/lib/db'
import { rateLimitByIp } from '@/lib/rate-limit'

export async function POST(request: NextRequest) {
  try {
    // Slow down guessing of codes
    const rl = await rateLimitByIp(request, 'promo:validate', { windowMs: 60_000, maxRequests: 10 })
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Too many attempts. Please try again later.' }, { status: 429 })
    }

    const body = await request.json()
    const { code, subtotalCents } = body

    if (!code) {
      return NextResponse.json({ error: 'Promo code is required' }, { status: 400 })
    }

    const promo = await db.promotion.findUnique({
      where: { code: code.toUpperCase() },
    })

    if (!promo) {
      return NextResponse.json({ error: 'Invalid promo code' }, { status: 400 })
    }

    // Check if active
    if (!promo.isActive) {
      return NextResponse.json({ error: 'This promo code is no longer active' }, { status: 400 })
    }

    // Check dates
    const now = new Date()
    if (promo.startsAt > now) {
      return NextResponse.json({ error: 'This promo code is not yet active' }, { status: 400 })
    }
    if (promo.endsAt < now) {
      return NextResponse.json({ error: 'This promo code has expired' }, { status: 400 })
    }

    // Check usage limit
    if (promo.usageLimit && promo.usageCount >= promo.usageLimit) {
      return NextResponse.json({ error: 'This promo code has reached its usage limit' }, { status: 400 })
    }

    // Check minimum order
    if (promo.minOrderCents && subtotalCents < promo.minOrderCents) {
      return NextResponse.json({ 
        error: `Minimum order of $${(promo.minOrderCents / 100).toFixed(2)} required`,
        minOrder: promo.minOrderCents 
      }, { status: 400 })
    }

    // The same rule the order uses (free shipping is shown separately, so 0 here)
    const discountCents = promo.type === 'free_shipping' ? 0 : discountForPromo(promo, subtotalCents, 0)

    return NextResponse.json({
      valid: true,
      promo: {
        id: promo.id,
        code: promo.code,
        name: promo.name,
        type: promo.type,
        value: promo.value,
        discountCents,
        maxDiscountCents: promo.maxDiscountCents,
        minOrderCents: promo.minOrderCents,
      },
    })
  } catch (error) {
    console.error('Promo validation error:', error)
    return NextResponse.json({ error: 'Failed to validate promo code' }, { status: 500 })
  }
}
