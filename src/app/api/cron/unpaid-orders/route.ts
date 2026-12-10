import { NextRequest, NextResponse } from 'next/server'
import { isAuthorizedCron } from '@/lib/cron'
import { expireUnpaidOrders } from '@/lib/orders/unpaid'

// POST /api/cron/unpaid-orders: cancels unpaid orders past their time (src/lib/orders/unpaid.ts).
// Run hourly by deploy/calor-jobs.cron.
export async function POST(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await expireUnpaidOrders()
    console.warn('[CRON] unpaid-orders', result)
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    console.error('[CRON] unpaid-orders failed:', error)
    return NextResponse.json({ error: 'Failed' }, { status: 500 })
  }
}
