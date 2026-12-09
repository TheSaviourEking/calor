import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

// The payment page releases the unpaid order a previous visit left behind BEFORE creating the
// new one: the old order still holds the buyer's loyalty points, gift card money, promo use and
// stock, and pricing would silently give the new order less of them (a higher total). An
// unanswered age question must not cost the buyer the old order, so it is asked first.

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
  // Answering marks <html data-adult> like the real confirmAdult(), then hands back to the page
  default: ({ onConfirmed }: { onConfirmed?: () => void }) => (
    <button
      type="button"
      data-testid="age-confirm"
      onClick={() => {
        document.documentElement.setAttribute('data-adult', '')
        onConfirmed?.()
      }}
    >
      Yes, continue
    </button>
  ),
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

const baseCheckoutData = {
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

// What the checkout session returns; a test may add points, a gift card or a promo
let checkoutData: Record<string, unknown> = baseCheckoutData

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
  // The buyer has answered the age question unless a test says otherwise
  document.documentElement.setAttribute('data-adult', '')
  checkoutData = baseCheckoutData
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
  document.documentElement.removeAttribute('data-adult')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function placeOrder() {
  render(<PaymentPage />)
  fireEvent.click(await screen.findByRole('button', { name: /Place Order/ }))
}

const newOrder = { order: { id: 'new-order', totalCents: 3200, status: 'PENDING' } }

const callIndex = (call: unknown[]) => fetchMock.mock.calls.indexOf(call)

describe('payment page: the previous unpaid order', () => {
  it('is released before the new order is created, so its points and gift card money come back first', async () => {
    checkoutData = {
      ...baseCheckoutData,
      loyaltyPointsUsed: 2000,
      loyaltyDiscountCents: 2000,
      giftCardId: 'gc-1',
      giftCardAppliedCents: 1000,
    }
    sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
    orderReplies = [{ status: 201, body: newOrder }]
    await placeOrder()
    await waitFor(() => expect(orderPosts()).toHaveLength(1))
    expect(cancelCalls()).toHaveLength(1)
    expect(String(cancelCalls()[0][0])).toBe('/api/orders/old-order/cancel')
    expect(callIndex(cancelCalls()[0])).toBeLessThan(callIndex(orderPosts()[0]))
    await waitFor(() => expect(sessionStorage.getItem(PENDING_ORDER_KEY)).toBe('new-order'))
  })

  it('is kept, and no order is created, while the age question is unanswered', async () => {
    document.documentElement.removeAttribute('data-adult')
    sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
    orderReplies = [{ status: 201, body: newOrder }]
    await placeOrder()
    expect(await screen.findByTestId('age-confirm')).toBeInTheDocument()
    expect(orderPosts()).toHaveLength(0)
    expect(cancelCalls()).toHaveLength(0)
    expect(sessionStorage.getItem(PENDING_ORDER_KEY)).toBe('old-order')
  })

  it('is released and then the new order created once the age question is answered', async () => {
    document.documentElement.removeAttribute('data-adult')
    sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
    orderReplies = [{ status: 201, body: newOrder }]
    await placeOrder()
    fireEvent.click(await screen.findByTestId('age-confirm'))
    await waitFor(() => expect(orderPosts()).toHaveLength(1))
    expect(cancelCalls()).toHaveLength(1)
    expect(callIndex(cancelCalls()[0])).toBeLessThan(callIndex(orderPosts()[0]))
    await waitFor(() => expect(sessionStorage.getItem(PENDING_ORDER_KEY)).toBe('new-order'))
    expect(screen.queryByTestId('age-confirm')).toBeNull()
  })

  it('asks the age question when the server still requires it', async () => {
    sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
    orderReplies = [{ status: 403, body: { code: 'AGE_CONFIRMATION_REQUIRED', error: 'Confirm' } }]
    await placeOrder()
    expect(await screen.findByTestId('age-confirm')).toBeInTheDocument()
    expect(orderPosts()).toHaveLength(1)
  })

  it('is not retried: a refusal of the new order is shown', async () => {
    sessionStorage.setItem(PENDING_ORDER_KEY, 'old-order')
    orderReplies = [
      { status: 400, body: { code: 'OUT_OF_STOCK', error: 'Thing just sold out' } },
      { status: 201, body: newOrder },
    ]
    await placeOrder()
    expect(await screen.findByText('Thing just sold out')).toBeInTheDocument()
    expect(orderPosts()).toHaveLength(1)
    expect(cancelCalls()).toHaveLength(1)
  })

  it('without a previous order, nothing is released', async () => {
    orderReplies = [{ status: 201, body: newOrder }]
    await placeOrder()
    await waitFor(() => expect(sessionStorage.getItem(PENDING_ORDER_KEY)).toBe('new-order'))
    expect(orderPosts()).toHaveLength(1)
    expect(cancelCalls()).toHaveLength(0)
  })
})
