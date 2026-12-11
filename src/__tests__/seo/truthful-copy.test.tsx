import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'

const db = vi.hoisted(() => ({
  subscriptionPlan: { findMany: vi.fn(), create: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))

import CookieConsent from '@/components/layout/CookieConsent'
import { GET as getPlans } from '@/app/api/subscriptions/plans/route'
import { STATEMENT_DESCRIPTOR } from '@/lib/discretion'

const ROOT = path.resolve(__dirname, '../../..')

describe('cookie banner', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.documentElement.setAttribute('data-adult', '')
    document.cookie = 'calor_consent=; path=/; max-age=0'
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    document.documentElement.removeAttribute('data-adult')
    document.cookie = 'calor_consent=; path=/; max-age=0'
  })

  it('says only essential cookies are used and offers no choice that does nothing', () => {
    const { container } = render(<CookieConsent />)
    act(() => vi.advanceTimersByTime(1000))
    const text = container.textContent ?? ''
    expect(text).toMatch(/only essential cookies/i)
    expect(text).not.toMatch(/optional|improve your experience|analytics/i)
    expect(screen.queryByText(/accept all/i)).toBeNull()
    expect(screen.queryByText(/essential only/i)).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('OK records the answer and closes the banner', () => {
    render(<CookieConsent />)
    act(() => vi.advanceTimersByTime(1000))
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(screen.queryByRole('button')).toBeNull()
    expect(document.cookie).toContain('calor_consent=')
  })
})

describe('subscription plan defaults', () => {
  // Each of these is a perk or fact nothing in the code provides or checks.
  const UNBACKED = [
    /express/i,
    /concierge/i,
    /loyalty points/i,
    /exclusive/i,
    /first access|priority access|limited edition/i,
    /value worth/i,
    /priority (customer )?support/i,
    /gift wrapping/i,
    /most popular|bestselling|best-selling/i,
    /not available elsewhere|top brands/i,
    /personali[sz]ed recommendations/i,
  ]

  it('promise nothing the code does not back up', async () => {
    db.subscriptionPlan.findMany.mockResolvedValue([])
    db.subscriptionPlan.create.mockResolvedValue({})
    await getPlans()
    const plans = db.subscriptionPlan.create.mock.calls.map(([arg]) => arg.data)
    expect(plans.length).toBeGreaterThanOrEqual(5)
    const lines = plans.flatMap((p: any) => [
      p.name, p.description, p.shortDescription, ...JSON.parse(p.features), ...JSON.parse(p.boxContents),
    ]) as string[]
    const hits = lines.filter((line) => UNBACKED.some((re) => re.test(line)))
    expect(hits).toEqual([])
  })
})

describe('seeded help answers', () => {
  it('the age answer says we ask for confirmation and do not check ID', () => {
    const src = fs.readFileSync(path.join(ROOT, 'prisma/seed-knowledge.ts'), 'utf8')
    const entry = src.slice(src.indexOf("question: 'Are your products age-restricted?'"))
    const answer = entry.slice(entry.indexOf('answer:'), entry.indexOf('category:'))
    expect(answer).toMatch(/confirm you are an adult before you pay/)
    expect(answer).toMatch(/do not check ID/)
    expect(answer).not.toMatch(/verif/i)
  })

  it('seed-phase5 names the real card statement descriptor', () => {
    const src = fs.readFileSync(path.join(ROOT, 'seed-phase5.ts'), 'utf8')
    expect(src).not.toMatch(/"CAL"/)
    expect(src).toMatch(/import \{[^}]*STATEMENT_DESCRIPTOR[^}]*\} from '\.\/src\/lib\/discretion'/)
    expect(src).toContain('${STATEMENT_DESCRIPTOR}')
    expect(STATEMENT_DESCRIPTOR).not.toBe('CAL')
  })
})

describe('security claims', () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

  it('says 256-bit only about the backups, which age encrypts with 256-bit keys', () => {
    const privacy = read('src/app/legal/privacy/page.tsx')
    expect(privacy).not.toMatch(/SSL|encrypted servers|encrypted at rest/i)
    expect(privacy.match(/256-bit[^.]*\./g)).toEqual(['256-bit keys before they leave the server.'])
  })

  it('trust badges claim an encrypted connection, not a key length', () => {
    for (const rel of ['src/app/checkout/CheckoutClient.tsx', 'src/components/home/PaymentTrust.tsx']) {
      expect(read(rel), rel).not.toMatch(/256-bit|SSL/)
    }
  })
})
