import { Globe } from 'lucide-react'
import { shippingCountryNames } from '@/lib/shipping/countries'

const shopLinks = [
  { label: 'Intimacy & Toys', href: '/shop/intimacy-toys' },
  { label: 'Wellness & Body', href: '/shop/wellness-body' },
  { label: 'Lingerie & Apparel', href: '/shop/lingerie-apparel' },
  { label: 'Adult Fiction', href: '/shop/adult-fiction' },
  { label: 'Education & Media', href: '/shop/education-media' },
  { label: 'Couples & Connection', href: '/shop/couples' },
  { label: 'Sexual Health', href: '/shop/sexual-health' },
  { label: 'Kink & Fetish', href: '/shop/kink-fetish' },
]

const helpLinks = [
  { label: 'Track Order', href: '/track-order' },
  { label: 'Returns', href: '/legal/returns' },
  { label: 'Discreet Billing', href: '/legal/discreet-billing' },
  { label: 'Support', href: '/support' },
]

const companyLinks = [
  { label: 'Our Story', href: '/our-story' },
  { label: 'Blog', href: '/blog' },
]

export default function Footer() {
  return (
    <footer className="mt-auto" style={{ background: '#1A1410' }}>
      <div className="max-w-7xl mx-auto px-6 lg:px-8 py-16">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-8 lg:gap-6">
          {/* Column 1: Brand — full width on mobile */}
          <div className="col-span-2 md:col-span-1 pb-8 md:pb-0 border-b border-charcoal/40 md:border-none">
            <h2
              className="font-display text-cream text-2xl tracking-[0.15em] lowercase mb-4"
              style={{ fontWeight: 400 }}
            >
              calo<span className="text-terracotta">.</span>
            </h2>
            <p className="font-body text-warm-gray text-sm leading-relaxed mb-6">
              An elevated destination for intimacy, wellness, and pleasure. Curated with care. Delivered discreetly.
            </p>
            {/* Where we ship: from the one list in src/lib/shipping/countries.ts */}
            <p className="flex items-center gap-2 font-body text-warm-gray text-sm mb-4">
              <Globe className="w-4 h-4" aria-hidden="true" />
              <span>Shipping to {shippingCountryNames()}</span>
            </p>
          </div>

          {/* Column 2: Shop */}
          <div>
            <h3 className="font-body text-cream text-sm tracking-wider uppercase mb-6">
              Shop
            </h3>
            <ul className="space-y-3">
              {shopLinks.map((link) => (
                <li key={link.label}>
                  <a
                    href={link.href}
                    className="font-body text-warm-gray text-sm hover:text-terracotta transition-colors duration-300"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Column 3: Help */}
          <div>
            <h3 className="font-body text-cream text-sm tracking-wider uppercase mb-6">
              Help
            </h3>
            <ul className="space-y-3">
              {helpLinks.map((link) => (
                <li key={link.label}>
                  <a
                    href={link.href}
                    className="font-body text-warm-gray text-sm hover:text-terracotta transition-colors duration-300"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Column 4: Company */}
          <div>
            <h3 className="font-body text-cream text-sm tracking-wider uppercase mb-6">
              Company
            </h3>
            <ul className="space-y-3">
              {companyLinks.map((link) => (
                <li key={link.label}>
                  <a
                    href={link.href}
                    className="font-body text-warm-gray text-sm hover:text-terracotta transition-colors duration-300"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="mt-16 pt-8 border-t border-charcoal/50 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p className="font-body text-warm-gray text-xs">
            © {new Date().getFullYear()} calo. All rights reserved.
          </p>
          <div className="flex flex-wrap justify-center gap-4 sm:gap-6">
            <a
              href="/legal/privacy"
              className="font-body text-warm-gray text-xs hover:text-terracotta transition-colors duration-300"
            >
              Privacy Policy
            </a>
            <a
              href="/legal/terms"
              className="font-body text-warm-gray text-xs hover:text-terracotta transition-colors duration-300"
            >
              Terms of Service
            </a>
            <a
              href="/legal/cookies"
              className="font-body text-warm-gray text-xs hover:text-terracotta transition-colors duration-300"
            >
              Cookie Policy
            </a>
            <a
              href="/legal/returns"
              className="font-body text-warm-gray text-xs hover:text-terracotta transition-colors duration-300"
            >
              Returns
            </a>
          </div>
        </div>
      </div>
    </footer>
  )
}
