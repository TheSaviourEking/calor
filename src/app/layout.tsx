import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import CookieConsent from "@/components/layout/CookieConsent";
import AgeLine from "@/components/age/AgeLine";
import { AGE_HEAD_SCRIPT } from "@/lib/age/head-script";
import { SITE_URL } from "@/lib/seo/site";
import { DEFAULT_OG_IMAGE, HOME_DESCRIPTION, NEUTRAL_SHARE, SITE_NAME } from "@/lib/seo/metadata";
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
  metadataBase: new URL(SITE_URL),
  title: { default: "calo.", template: "%s | calo." },
  description: HOME_DESCRIPTION,
  manifest: "/site.webmanifest",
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
  // Neutral and without a url: pages that are not INDEX inherit this card (spec 8.1, 8.3).
  openGraph: {
    ...NEUTRAL_SHARE,
    siteName: SITE_NAME,
    type: "website",
    images: [DEFAULT_OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    ...NEUTRAL_SHARE,
    images: [DEFAULT_OG_IMAGE],
  },
};

export const viewport: Viewport = { themeColor: "#FAF8F5" };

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
