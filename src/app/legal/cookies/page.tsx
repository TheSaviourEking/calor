import ClientWrapper from '@/components/layout/ClientWrapper'
import Link from 'next/link'
import { pageMetadata } from '@/lib/seo/metadata'

export const metadata = pageMetadata({
  path: '/legal/cookies',
  title: 'Cookie policy',
  description: 'The cookies calo. uses, and what each one is for.',
  card: 'full',
})

export default function CookiesPage() {
  return (
    <ClientWrapper>
      <div className="min-h-screen pt-20 bg-warm-white">
        <div className="max-w-3xl mx-auto px-6 lg:px-8 py-16 lg:py-24">
          <h1 
            className="font-display text-charcoal mb-8"
            style={{ fontSize: 'clamp(2rem, 4vw, 3rem)', fontWeight: 300 }}
          >
            Cookie Policy
          </h1>
          <p className="font-body text-warm-gray text-sm mb-8">
            Last updated: December 2026
          </p>

          <div className="space-y-8">
            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                What Are Cookies
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                Cookies are small text files stored on your device when you visit a website. calo. uses only the few it needs to work.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                How We Use Cookies
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                We use only essential cookies: they keep you signed in, remember that you confirmed you are an adult and that you have seen our cookie notice, and protect sign-in with Google or Apple. calo. uses no analytics or marketing cookies.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                Cookies We Set
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full font-body text-sm">
                  <thead>
                    <tr className="border-b border-sand">
                      <th className="text-left py-3 text-charcoal font-medium">Cookie Name</th>
                      <th className="text-left py-3 text-charcoal font-medium">Purpose</th>
                      <th className="text-left py-3 text-charcoal font-medium">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="text-warm-gray">
                    <tr className="border-b border-sand/50">
                      <td className="py-3">calor_session</td>
                      <td className="py-3">Keeps you signed in</td>
                      <td className="py-3">30 days</td>
                    </tr>
                    <tr className="border-b border-sand/50">
                      <td className="py-3">calor_age_verified</td>
                      <td className="py-3">Remembers that you confirmed you are an adult</td>
                      <td className="py-3">1 year</td>
                    </tr>
                    <tr className="border-b border-sand/50">
                      <td className="py-3">calor_consent</td>
                      <td className="py-3">Remembers your cookie choice</td>
                      <td className="py-3">1 year</td>
                    </tr>
                    <tr>
                      <td className="py-3">oauth_state</td>
                      <td className="py-3">Protects sign-in with Google or Apple; deleted once sign-in finishes</td>
                      <td className="py-3">A few minutes</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="font-body text-warm-gray text-base leading-relaxed mt-4">
                Your cart, wishlist, language and theme are kept in your browser&apos;s own storage on your device, not in cookies. Clearing your browser data removes them.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                Third-Party Cookies
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed mb-4">
                We use trusted third-party services that may set their own cookies:
              </p>
              <ul className="font-body text-warm-gray text-base leading-relaxed space-y-2 ml-4">
                <li className="list-disc ml-4">
                  <strong className="text-charcoal">Stripe</strong> — Payment processing and fraud prevention
                </li>
                <li className="list-disc ml-4">
                  <strong className="text-charcoal">Coinbase Commerce</strong> — Cryptocurrency payment processing
                </li>
              </ul>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                Your Privacy Matters
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                We take your privacy seriously. Our cookies are not used to track you across other websites, to show you advertisements, or to share your information with anyone for marketing. See our <Link href="/legal/privacy" className="text-terracotta hover:underline">Privacy Policy</Link> for more details.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                Managing Cookies
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed mb-4">
                You can control cookies through your browser settings:
              </p>
              <ul className="font-body text-warm-gray text-base leading-relaxed space-y-2 ml-4">
                <li className="list-disc ml-4">
                  <strong className="text-charcoal">Chrome</strong> — Settings → Privacy and security → Cookies
                </li>
                <li className="list-disc ml-4">
                  <strong className="text-charcoal">Firefox</strong> — Options → Privacy & Security → Cookies
                </li>
                <li className="list-disc ml-4">
                  <strong className="text-charcoal">Safari</strong> — Preferences → Privacy → Cookies
                </li>
                <li className="list-disc ml-4">
                  <strong className="text-charcoal">Edge</strong> — Settings → Cookies and site permissions
                </li>
              </ul>
              <p className="font-body text-warm-gray text-base leading-relaxed mt-4">
                Disabling cookies may affect website functionality. Essential cookies cannot be disabled without impacting core features like checkout and account access.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                Discreet by Design
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                Our cookies keep you signed in and remember your age answer; your bag stays in your browser&apos;s own storage. Your browser history will still list the calo. pages you visit, including product pages, so use a private window on a shared device.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                Contact
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                For questions about our use of cookies, contact us at privacy@calo.one.
              </p>
            </section>
          </div>
        </div>
      </div>
    </ClientWrapper>
  )
}
