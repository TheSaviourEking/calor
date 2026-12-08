import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

// The payment page releases the unpaid order a previous visit left behind. It must only do so
// once the new order exists, so a failed attempt (age question, server error) keeps it.

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@stripe/stripe-js', () => ({ loadStripe: () => Promise.resolve(null) }))
vi.mock('@stripe/react-stripe-js', () => ({
  Elements: ({ children }: { children: React.ReactNode }) => <div data-testid="stripe-elements">{children}</div>,
  PaymentElement: () => null,
  useStripe: () => null,
  useElements: () => null,
}))
vi.mock('@/components/checkout/PrivacyReceipt', () => ({ default: () => null }))
vi.mock('@/components/age/AdultConfirmInline', () => ({
  default: () => <div data-testid="age-confirm" />,
}))
vi.mock('@/stores', () => {
  const cart = {
    items: [{ id: 'p1-v1', productId: 'p1', variantId: 'v1', name: 'Thing', quantity: 1, price: 2000 }],
    getTotal: () => 2000,
  }
  return {
    useCartStore: () => cart,
    useLocaleStore: () => ({ formatPrice: (n: number) => `$${(n / 100).toFixed(2)}` }),
    useAuthStore: (select: (s: { isAuthenticated: boolean }) => unknown) => select({ isAuthenticated: false }),
  }
})

import PaymentPage from '@/app/checkout/payment/page'

const PENDING_ORDER_KEY = 'calor_checkout_order'

const checkoutData = {
  email: 'guest@example.com',
  firstName: 'A',
  lastName: 'B',
  line1: '1 Street',
  city: 'Town',
  postcode: '12345',
  country: 'US',
  isGift: false,
  isAnonymousGift: false,
}

type OrderReply = { status: number; body: unknown }
let orderReplies: OrderReply[] = []
const fetchMock = vi.fn()

function calls(match: (url: string, init?: RequestInit) => boolean) {
  return fetchMock.mock.calls.filter(([url, init]) => match(String(url), init as RequestInit | undefined))
}
const orderPosts = () => calls((u, i) => u === '/api/orders' && i?.method === 'POST')
const cancelCalls = () => calls((u) => /^\/api\/orders\/[^/]+\/cancel$/.test(u))

beforeEach(() => {
  push.mockReset()
  sessionStorage.clear()
  sessionStorage.setItem('calor_checkout_sid', 'sid-1')
  orderReplies = []
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/payment/methods')) {
      return Response.json({ methods: { card: true, bank: false, crypto: false } })
    }
    if (url.startsWith('/api/checkout/session')) return Response.json({ data: checkoutData })
    if (url === '/api/orders' && init?.method === 'POST') {
      const reply = orderReplies.shift() ?? { status: 500, body: { error: 'no reply set' } }
      return Response.json(reply.body, { status: reply.status })
    }
    if (url.endsWith('/cancel')) return Response.json({ ok: true })
    if (url === '/api/payment/create-intent') return Response.json({ clientSecret: 'cs_1' })
    return Response.json({})
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function placeOrder() {
  render(<PaymentPage />)
  fireEvent.click(await screen.findByRole('button', { name: /Place Order/ }))
}

const newOrder = { order: { id: 'new-order', totalCents: 3200, status: 'PENDING' } }

describe('payment page: the previous unpaid order', () => {
  it('is kept when the order is refused for the age question', async () => {
    sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
    orderReplies = [{ status: 403, body: { code: 'AGE_CONFIRMATION_REQUIRED', error: 'Confirm' } }]
    await placeOrder()
    expect(await screen.findByTestId('age-confirm')).toBeInTheDocument()
    expect(orderPosts()).toHaveLength(1)
    expect(cancelCalls()).toHaveLength(0)
    expect(sessionStorage.getItem(PENDING_ORDER_KEY)).toBe('old-order')
  })

  it('is kept when creating the new order fails', async () => {
    sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
    orderReplies = [{ status: 500, body: { error: 'Failed to create order' } }]
    await placeOrder()
    expect(await screen.findByText('Failed to create order')).toBeInTheDocument()
    expect(orderPosts()).toHaveLength(1)
    expect(cancelCalls()).toHaveLength(0)
    expect(sessionStorage.getItem(PENDING_ORDER_KEY)).toBe('old-order')
  })

  it('is cancelled after the new order is created, and the new one is remembered', async () => {
    sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
    orderReplies = [{ status: 201, body: newOrder }]
    await placeOrder()
    await waitFor(() => expect(cancelCalls()).toHaveLength(1))
    expect(String(cancelCalls()[0][0])).toBe('/api/orders/old-order/cancel')
    const orderIndex = fetchMock.mock.calls.indexOf(orderPosts()[0])
    const cancelIndex = fetchMock.mock.calls.indexOf(cancelCalls()[0])
    expect(cancelIndex).toBeGreaterThan(orderIndex)
    await waitFor(() => expect(sessionStorage.getItem(PENDING_ORDER_KEY)).toBe('new-order'))
  })

  it.each(['OUT_OF_STOCK', 'GIFT_CARD_INVALID', 'PROMO_INVALID'])(
    'is released and the order retried once when it may hold what the new one needs (%s)',
    async (code) => {
      sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
      orderReplies = [
        { status: 400, body: { code, error: 'Held by the old order' } },
        { status: 201, body: newOrder },
      ]
      await placeOrder()
      await waitFor(() => expect(orderPosts()).toHaveLength(2))
      expect(cancelCalls()).toHaveLength(1)
      const cancelIndex = fetchMock.mock.calls.indexOf(cancelCalls()[0])
      expect(cancelIndex).toBeGreaterThan(fetchMock.mock.calls.indexOf(orderPosts()[0]))
      expect(cancelIndex).toBeLessThan(fetchMock.mock.calls.indexOf(orderPosts()[1]))
      await waitFor(() => expect(sessionStorage.getItem(PENDING_ORDER_KEY)).toBe('new-order'))
      expect(screen.queryByText('Held by the old order')).toBeNull()
    },
  )

  it('without a previous order, a stock failure is shown and not retried', async () => {
    orderReplies = [{ status: 400, body: { code: 'OUT_OF_STOCK', error: 'Thing just sold out' } }]
    await placeOrder()
    expect(await screen.findByText('Thing just sold out')).toBeInTheDocument()
    expect(orderPosts()).toHaveLength(1)
    expect(cancelCalls()).toHaveLength(0)
  })
})
