import type { NextConfig } from "next";
import { STATIC_REMOTE_PATTERNS } from "./src/lib/photos/image-hosts";

// R2 custom/public domain, when configured
function r2PublicPatterns() {
  const raw = process.env.R2_PUBLIC_URL;
  if (!raw) return [];
  try {
    return [{ protocol: "https" as const, hostname: new URL(raw).hostname }];
  } catch {
    return [];
  }
}

// Crawlers that read only the <head>: Next renders their metadata there instead of streaming it.
// Setting this replaces Next's list, so its default pattern is copied verbatim from
// next/dist/shared/lib/router/utils/html-bots.js, then AI and preview crawlers are added (spec 8.7).
const NEXT_DEFAULT_HTML_LIMITED_BOTS =
  /[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight/i;
const EXTRA_HTML_LIMITED_BOTS =
  "Googlebot|GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-SearchBot|Claude-User|PerplexityBot|Perplexity-User|TelegramBot|Pinterest|Amzn-SearchBot|Meta-WebIndexer|Meta-ExternalFetcher|CCBot";

const nextConfig: NextConfig = {
  // standalone output for Docker/VPS — set STANDALONE=true in env
  // Vercel ignores this and uses its own build pipeline
  ...(process.env.STANDALONE === "true" ? { output: "standalone" as const } : {}),
  serverExternalPackages: ["prisma", "@prisma/engines", "@prisma/client"],
  reactStrictMode: true,
  // The web root is read-only on the server: do not try to write revalidated pages to disk.
  experimental: { isrFlushToDisk: false },
  htmlLimitedBots: new RegExp(`${NEXT_DEFAULT_HTML_LIMITED_BOTS.source}|${EXTRA_HTML_LIMITED_BOTS}`, "i"),
  images: {
    // Static hosts are shared with ProductPhoto, which serves anything else unoptimized
    remotePatterns: [
      ...STATIC_REMOTE_PATTERNS.map((p) => ({ ...p })),
      ...r2PublicPatterns(),
    ],
  },
  async redirects() {
    return [
      // The same products live in their category (spec 6).
      { source: '/education', destination: '/shop/education-media', permanent: true },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/images/products/:slug*.jpg',
        destination: '/images/products/:slug*.png',
      },
    ];
  },
};

export default nextConfig;
