import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('@/lib/age/client', () => ({
  confirmAdult: vi.fn(async () => {
    document.documentElement.setAttribute('data-adult', '')
  }),
  useAdultConfirmed: () => false,
  ADULT_CONFIRMED_EVENT: 'calo:adult-confirmed',
}))

// The root layout pulls in next/font and app-wide widgets that cannot run under vitest.
vi.mock('next/font/local', () => ({ default: () => ({ variable: 'font-var' }) }))
vi.mock('@/app/globals.css', () => ({}))
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => <div data-testid="toaster" /> }))
vi.mock('@/components/layout/CookieConsent', () => ({ default: () => <div data-testid="cookie-consent" /> }))
vi.mock('@vercel/analytics/next', () => ({ Analytics: () => null }))
vi.mock('@vercel/speed-insights/next', () => ({ SpeedInsights: () => null }))

import AgeLine from '@/components/age/AgeLine'
import AdultConfirmInline from '@/components/age/AdultConfirmInline'
import RootLayout from '@/app/layout'
import { AGE_HEAD_SCRIPT } from '@/lib/age/head-script'
import { confirmAdult } from '@/lib/age/client'

afterEach(cleanup)
beforeEach(() => {
  vi.mocked(confirmAdult).mockClear()
  document.documentElement.removeAttribute('data-adult')
})

function ageLine(): HTMLElement {
  return document.querySelector('[data-age-line]') as HTMLElement
}

describe('AgeLine', () => {
  it('is a labelled region marked as no-snippet, not a dialog', () => {
    render(<AgeLine />)
    const region = screen.getByRole('region', { name: 'Age confirmation' })
    expect(region).toBe(ageLine())
    expect(region.tagName).toBe('SECTION')
    expect(region).toHaveAttribute('data-nosnippet')
    expect(region).not.toHaveAttribute('role', 'dialog')
    expect(region).not.toHaveAttribute('role', 'alert')
  })

  it('contains no heading element', () => {
    render(<AgeLine />)
    expect(ageLine().querySelector('h1, h2, h3, h4, h5, h6')).toBeNull()
  })

  it('is a real form posting to the age-confirmation endpoint', () => {
    render(<AgeLine />)
    const form = ageLine().querySelector('form') as HTMLFormElement
    expect(form).not.toBeNull()
    expect(form.getAttribute('method')).toBe('post')
    expect(form.getAttribute('action')).toBe('/api/age-confirmation')
  })

  it('asks the question in a paragraph that describes the Yes button', () => {
    render(<AgeLine />)
    const text = screen.getByText('calo. is for adults, continue?')
    expect(text.tagName).toBe('P')
    const yes = screen.getByRole('button', { name: 'Yes, continue' })
    expect(yes).toHaveAttribute('type', 'submit')
    expect(text.id).not.toBe('')
    expect(yes.getAttribute('aria-describedby')).toBe(text.id)
    expect(yes).toHaveAccessibleDescription('calo. is for adults, continue?')
    expect(ageLine().querySelector('form')).toContainElement(yes)
  })

  it('"No, leave" is a plain link to Google that sends no referrer', () => {
    render(<AgeLine />)
    const no = screen.getByRole('link', { name: 'No, leave' })
    expect(no).toHaveAttribute('href', 'https://www.google.com/')
    expect((no.getAttribute('rel') ?? '').split(/\s+/)).toContain('noreferrer')
  })

  it('with JavaScript, Yes confirms in place and moves focus to <main>', async () => {
    render(
      <>
        <main>page</main>
        <AgeLine />
      </>,
    )
    const yes = screen.getByRole('button', { name: 'Yes, continue' })
    yes.focus()
    const submitted = fireEvent.submit(ageLine().querySelector('form') as HTMLFormElement)
    expect(submitted).toBe(false) // default (full-page post) prevented
    await waitFor(() => expect(confirmAdult).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(document.activeElement?.tagName).toBe('MAIN'))
  })

  it('moves focus to <body> when the page has no <main>', async () => {
    render(<AgeLine />)
    screen.getByRole('button', { name: 'Yes, continue' }).focus()
    fireEvent.submit(ageLine().querySelector('form') as HTMLFormElement)
    await waitFor(() => expect(confirmAdult).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(document.activeElement).toBe(document.body))
  })

  it('does not steal focus on load', () => {
    render(<AgeLine />)
    expect(document.activeElement).toBe(document.body)
  })
})

describe('AdultConfirmInline', () => {
  it('shows the checkout message by default with the same Yes button', () => {
    render(<AdultConfirmInline />)
    const text = screen.getByText('calo. is for adults. Confirm to place your order.')
    const yes = screen.getByRole('button', { name: 'Yes, continue' })
    expect(yes).toHaveAccessibleDescription('calo. is for adults. Confirm to place your order.')
    expect(text.id).not.toBe('')
  })

  it('takes a custom message', () => {
    render(<AdultConfirmInline message="calo. is for adults. Confirm to watch." />)
    expect(screen.getByText('calo. is for adults. Confirm to watch.')).toBeInTheDocument()
  })

  it('confirms, then calls onConfirmed', async () => {
    const order: string[] = []
    vi.mocked(confirmAdult).mockImplementationOnce(async () => {
      order.push('confirm')
    })
    const onConfirmed = vi.fn(() => order.push('onConfirmed'))
    render(<AdultConfirmInline onConfirmed={onConfirmed} />)
    fireEvent.click(screen.getByRole('button', { name: 'Yes, continue' }))
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1))
    expect(order).toEqual(['confirm', 'onConfirmed'])
  })

  it('two inline confirms on one page get distinct description ids', () => {
    render(
      <>
        <AdultConfirmInline />
        <AdultConfirmInline message="other" />
      </>,
    )
    const [a, b] = screen.getAllByRole('button', { name: 'Yes, continue' })
    expect(a.getAttribute('aria-describedby')).not.toBe(b.getAttribute('aria-describedby'))
  })
})

describe('root layout', () => {
  const html = renderToStaticMarkup(RootLayout({ children: <main data-testid="page">page</main> }))
  const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'))

  it('inlines the exact age head script in <head>, marked for Rocket Loader to leave alone', () => {
    expect(head).toContain(`<script data-cfasync="false">${AGE_HEAD_SCRIPT}</script>`)
  })

  it('renders the age line directly after the page, before the toaster and cookie banner', () => {
    const page = html.indexOf('data-testid="page"')
    const line = html.indexOf('data-age-line')
    const toaster = html.indexOf('data-testid="toaster"')
    const cookies = html.indexOf('data-testid="cookie-consent"')
    expect(page).toBeGreaterThan(-1)
    expect(line).toBeGreaterThan(page)
    expect(toaster).toBeGreaterThan(line)
    expect(cookies).toBeGreaterThan(line)
  })
})
