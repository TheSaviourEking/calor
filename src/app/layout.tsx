import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import CookieConsent from "@/components/layout/CookieConsent";
import AgeLine from "@/components/age/AgeLine";
import { AGE_HEAD_SCRIPT } from "@/lib/age/head-script";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

// Kept in the repo (Fontsource, SIL OFL; licences beside the files) so builds never
// download from Google Fonts. Latin subset, the weights and styles the site uses.
const cormorant = localFont({
  src: [
    { path: "./fonts/cormorant-garamond-latin-300-normal.woff2", weight: "300", style: "normal" },
    { path: "./fonts/cormorant-garamond-latin-300-italic.woff2", weight: "300", style: "italic" },
    { path: "./fonts/cormorant-garamond-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/cormorant-garamond-latin-400-italic.woff2", weight: "400", style: "italic" },
    { path: "./fonts/cormorant-garamond-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/cormorant-garamond-latin-500-italic.woff2", weight: "500", style: "italic" },
  ],
  variable: "--font-cormorant",
  display: "swap",
  fallback: ["Georgia", "serif"],
});

const dmSans = localFont({
  src: [
    { path: "./fonts/dm-sans-latin-300-normal.woff2", weight: "300", style: "normal" },
    { path: "./fonts/dm-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/dm-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-dm-sans",
  display: "swap",
  fallback: ["system-ui", "sans-serif"],
});

export const metadata: Metadata = {
  title: "calo. — Intimacy & Wellness, Elevated",
  description:
    "An elevated destination for intimacy, wellness, and pleasure. Discreet shipping. Premium products. Pay by card, bank transfer, or crypto.",
  keywords: ["calo.", "calo", "intimacy", "wellness", "pleasure", "discreet shipping"],
  authors: [{ name: "calo." }],
  icons: {
    apple: "/apple-touch-icon.png",
    icon: [
      { url: "/favicon.ico" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      {
        url: "/android-chrome-192x192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        url: "/android-chrome-512x512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  },
  openGraph: {
    title: "calo. — Warmth lives here",
    description:
      "Intimacy & wellness, elevated. Curated products. Total discretion.",
    url: "https://calo.one",
    siteName: "calo.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "calo. — Warmth lives here",
    description:
      "Intimacy & wellness, elevated. Curated products. Total discretion.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html data-scroll-behavior="smooth" lang="en" suppressHydrationWarning>
      <head>
        {/* Classic inline script: runs before first paint, so answered visitors never see the age line. */}
        <script data-cfasync="false" dangerouslySetInnerHTML={{ __html: AGE_HEAD_SCRIPT }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'Organization',
              name: 'calo.',
              url: 'https://calo.one',
              logo: 'https://calo.one/android-chrome-512x512.png',
              description: 'An elevated destination for intimacy, wellness, and pleasure.',
              sameAs: [],
              contactPoint: {
                '@type': 'ContactPoint',
                contactType: 'customer service',
                url: 'https://calo.one/support',
              },
            }),
          }}
        />
      </head>
      <body
        className={`${cormorant.variable} ${dmSans.variable} antialiased bg-warm-white text-charcoal min-h-screen flex flex-col`}
      >
        {children}
        <AgeLine />
        <Toaster position="bottom-center" />
        <CookieConsent />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
