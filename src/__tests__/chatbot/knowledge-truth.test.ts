// @vitest-environment node
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from '@/lib/orders/pricing'
import { UNPAID_BANK_TRANSFER_DAYS } from '@/lib/orders/unpaid-limits'

// The chatbot's standard answers are read by buyers as promises. These pin the claims that
// were false on 2026-12-10, and tie the numbers to the code that decides them.
const ROOT = path.resolve(__dirname, '../../..')
const src = fs.readFileSync(path.join(ROOT, 'prisma/seed-knowledge.ts'), 'utf8')

// Only what a buyer reads: the answer of every entry
const answers = [...src.matchAll(/answer: ([\s\S]*?)\n\s*category:/g)].map((m) => m[1])

function answerFor(question: string): string {
  const at = src.indexOf(`question: '${question}'`)
  expect(at, `entry "${question}" exists`).toBeGreaterThan(-1)
  const entry = src.slice(at)
  return entry.slice(entry.indexOf('answer:'), entry.indexOf('category:'))
}

describe('chatbot standard answers', () => {
  it('every entry has an answer', () => {
    expect(answers.length).toBe((src.match(/question: /g) ?? []).length)
    expect(answers.length).toBeGreaterThan(20)
  })

  it.each([
    [/paypal/i, 'PayPal is not offered'],
    [/you need an account to (place an order|buy)/i, 'guest checkout is open'],
    [/warranty/i, 'no warranty is offered beyond the returns policy'],
    [/15% off|30% off|up to \d+%/i, 'no such discount exists'],
    [/256-bit|encrypted at rest/i, 'not something the code can back'],
    [/\d ?AM|Monday/i, 'no support hours are set'],
    [/within 30 days/i, 'account deletion is immediate'],
    [/referral/i, 'referrals reward nothing'],
    [/consultation/i, 'consultations take no payment and have no consultants'],
    [/subscription box/i, 'boxes cannot be filled with an empty catalogue'],
    [/body-safe|ethically sourced|medical-grade/i, 'product claims belong on product pages'],
  ])('never claims %s (%s)', (pattern) => {
    for (const answer of answers) expect(answer).not.toMatch(pattern)
  })

  it('says buying needs no account, as the proxy and the order API allow', () => {
    const proxy = fs.readFileSync(path.join(ROOT, 'src/proxy.ts'), 'utf8')
    const protectedRoutes = proxy.match(/const PROTECTED_ROUTES = \[([^\]]*)\]/)?.[1] ?? ''
    expect(protectedRoutes).not.toContain('/checkout')
    expect(answerFor('Can I browse and shop anonymously?')).toMatch(/buy without an account/)
  })

  it('shipping numbers match the pricing code', () => {
    const answer = answerFor('What are your shipping options?')
    expect(answer).toContain(`$${FLAT_SHIPPING_CENTS / 100}`)
    expect(answer).toContain(`$${FREE_SHIPPING_THRESHOLD_CENTS / 100}`)
  })

  it('the bank transfer deadline matches the expiry job', () => {
    expect(answerFor('What payment methods do you accept?')).toContain(
      `cancelled after ${UNPAID_BANK_TRANSFER_DAYS} days`
    )
  })

  it('the password reset link lasts as long as the route says', () => {
    const route = fs.readFileSync(path.join(ROOT, 'src/app/api/auth/forgot-password/route.ts'), 'utf8')
    expect(route).toMatch(/Date\.now\(\) \+ 60 \* 60 \* 1000\)/)
    expect(answerFor('I forgot my password')).toContain('**1 hour**')
  })

  it('the shipping answer takes its countries from the shipping list', () => {
    const answer = answerFor('Do you ship internationally?')
    expect(answer).toContain('${shippingCountryNames()}')
    expect(src).toContain("from '../src/lib/shipping/countries'")
  })
})
