import { describe, it, expect, vi } from 'vitest'
import { render } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('next/image', () => ({
   
  default: ({ fill: _fill, priority: _priority, ...p }: any) => <img alt="" {...p} />,
}))
vi.mock('@/components/layout/SearchModal', () => ({ default: () => null }))

import Navigation from '@/components/layout/Navigation'
import Footer from '@/components/layout/Footer'
import Hero from '@/components/home/Hero'
import FeaturesShowcase from '@/components/home/FeaturesShowcase'
import Marquee from '@/components/home/Marquee'

const UNFINISHED = [
  '/live', '/features', '/quiz', '/subscriptions', '/consultations', '/gifts',
  '/members', '/gift-cards', '/shop/bundles', '/size-guide', '/changelog',
  '/experience', '/returns',
]
const SOCIAL_PREFIXES = [
  'https://www.instagram.com', 'https://www.tiktok.com', 'https://www.pinterest.com',
  'https://x.com', 'https://twitter.com',
  'https://instagram.com', 'https://tiktok.com', 'https://pinterest.com',
]

function hrefsOf(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') ?? '')
}

function allHrefs(): string[] {
  const parts = [Navigation, Footer, Hero, FeaturesShowcase, Marquee].map((C) => {
    const { container, unmount } = render(<C />)
    const h = hrefsOf(container)
    unmount()
    return h
  })
  return parts.flat()
}

describe('navigation links only finished pages', () => {
  it('links to no unfinished page', () => {
    const hrefs = allHrefs()
    for (const bad of UNFINISHED) expect(hrefs, bad).not.toContain(bad)
  })

  it('has no social network links', () => {
    const hrefs = allHrefs()
    for (const h of hrefs) {
      for (const p of SOCIAL_PREFIXES) expect(h.startsWith(p), h).toBe(false)
    }
  })

  it('footer keeps categories and help/company links', () => {
    const { container } = render(<Footer />)
    const hrefs = hrefsOf(container)
    for (const h of [
      '/shop/intimacy-toys', '/shop/wellness-body', '/shop/lingerie-apparel',
      '/shop/adult-fiction', '/shop/education-media', '/shop/couples',
      '/shop/sexual-health', '/shop/kink-fetish',
      '/track-order', '/legal/returns', '/legal/discreet-billing', '/support',
      '/our-story', '/blog',
    ]) expect(hrefs).toContain(h)
  })

  it('main navigation keeps Shop with its category menu', () => {
    const { container } = render(<Navigation />)
    const hrefs = hrefsOf(container)
    expect(hrefs).toContain('/shop')
    expect(hrefs).toContain('/shop/intimacy-toys')
  })

  it('hero has one button and features keep two cards', () => {
    const hero = render(<Hero />)
    expect(hrefsOf(hero.container)).toEqual(['/shop'])
    hero.unmount()
    const f = render(<FeaturesShowcase />)
    expect(hrefsOf(f.container)).toEqual(['/shop', '/account/packaging'])
  })
})
