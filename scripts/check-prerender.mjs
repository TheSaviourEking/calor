// Fails when a page that must be prerendered became dynamic (spec 5.8).
// Run after `next build`: node scripts/check-prerender.mjs
// A shared component or layout that reads cookies() or headers() makes every page under it
// dynamic; this list catches that. Never shorten it to make the check pass.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REQUIRED_PAGES = [
  '/account/alerts',
  '/account/couple',
  '/account/digital',
  '/account/packaging',
  '/account/security',
  '/changelog',
  '/checkout/payment',
  '/consultations',
  '/experience',
  '/features',
  '/forgot-password',
  '/gift-cards',
  '/legal/cookies',
  '/legal/privacy',
  '/legal/returns',
  '/legal/terms',
  '/live',
  '/members',
  '/our-story',
  '/quiz',
  '/registry/new',
  '/reset-password',
  '/search',
  '/subscriptions',
  '/support',
  '/track-order',
]

// These read the request, so they must never be prerendered.
export const FORBIDDEN_ROUTES = ['/robots.txt', '/sitemap.xml']

export function checkRoutes(routes) {
  const present = new Set(routes)
  return [
    ...REQUIRED_PAGES.filter((r) => !present.has(r)).map((r) => `missing prerendered page: ${r}`),
    ...FORBIDDEN_ROUTES.filter((r) => present.has(r)).map((r) => `must not be prerendered: ${r}`),
  ]
}

function main() {
  const manifestPath = resolve(process.argv[2] ?? '.next/prerender-manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const problems = checkRoutes(Object.keys(manifest.routes ?? {}))

  if (problems.length > 0) {
    for (const p of problems) console.error(`FAIL ${p}`)
    process.exit(1)
  }
  console.log(`ok: ${REQUIRED_PAGES.length} pages prerendered; robots.txt and sitemap.xml are dynamic`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
