import ClientWrapper from '@/components/layout/ClientWrapper'
import { DISCRETION_COPY } from '@/lib/discretion'
import { pageMetadata } from '@/lib/seo/metadata'

export const metadata = pageMetadata({
  path: '/legal/privacy',
  title: 'Privacy policy',
  description: 'What we collect, why we need it, and how we keep it private.',
  card: 'full',
})

export default function PrivacyPage() {
  return (
    <ClientWrapper>
      <div className="min-h-screen pt-20 bg-warm-white">
        <div className="max-w-3xl mx-auto px-6 lg:px-8 py-16 lg:py-24">
          <h1 
            className="font-display text-charcoal mb-8"
            style={{ fontSize: 'clamp(2rem, 4vw, 3rem)', fontWeight: 300 }}
          >
            Privacy Policy
          </h1>
          <p className="font-body text-warm-gray text-sm mb-8">
            Last updated: 10 December 2026
          </p>

          <div className="space-y-8">
            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                1. Information We Collect
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                We collect only what is necessary to process your order and improve your experience: name, email, shipping address, and payment information. Payment details are processed by Stripe and never stored on our servers.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                2. How We Use Your Information
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                Your information is used solely to process orders, communicate about your purchase, and improve our service. We never sell, rent, or share your data with third parties for marketing purposes.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                3. Discreet Billing
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                {DISCRETION_COPY.cardStatement} {DISCRETION_COPY.crypto} We send no product names or descriptions to your card issuer.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                4. Data Security
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                Every connection to calo. is encrypted (HTTPS), from your browser all the way to our server. Card payments are handled by Stripe, which is PCI DSS compliant: your card details never reach our servers. Passwords are stored only as one-way hashes, so nobody, including us, can read them. Our backups are encrypted with 256-bit keys before they leave the server.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                5. Your Rights
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                You have the right to access, correct, or delete your personal data at any time. Contact us at privacy@calo.one to exercise these rights.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                6. Cookies
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                We use essential cookies for site functionality and age verification. No tracking cookies are used without your explicit consent.
              </p>
            </section>

            <section>
              <h2 className="font-display text-charcoal text-xl mb-4" style={{ fontWeight: 400 }}>
                7. Contact
              </h2>
              <p className="font-body text-warm-gray text-base leading-relaxed">
                For privacy-related inquiries, contact us at privacy@calo.one.
              </p>
            </section>
          </div>
        </div>
      </div>
    </ClientWrapper>
  )
}
