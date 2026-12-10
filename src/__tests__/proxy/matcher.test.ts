// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { config } from '@/proxy'

const runs = (url: string) => unstable_doesMiddlewareMatch({ config, url })

describe('which requests the proxy sees', () => {
  // The image resizer (/_next/image) fetches the original file from the app itself. When the
  // proxy saw that fetch (under the old age wall) it redirected it and every resized image
  // failed ("The requested resource isn't a valid image"); public/ stays outside the proxy.
  it('skips the files in public/', () => {
    for (const url of [
      '/images/products/date-night-deck.png',
      '/images/hero/hero-1.webp',
      '/favicon.ico',
      '/apple-touch-icon.png',
      '/android-chrome-192x192.png',
      '/robots.txt',
      '/site.webmanifest',
    ]) {
      expect(runs(url), url).toBe(false)
    }
  })

  it('skips the built assets and the image resizer', () => {
    expect(runs('/_next/static/chunks/app.js')).toBe(false)
    expect(runs('/_next/image?url=%2Fimages%2Fproducts%2Fa.png&w=640&q=75')).toBe(false)
  })

  it('sees the sitemap, so it gets its X-Robots-Tag', () => {
    expect(runs('/sitemap.xml')).toBe(true)
  })

  it('skips robots.txt and the share-card images', () => {
    expect(runs('/robots.txt')).toBe(false)
    expect(runs('/images/og/default.png')).toBe(false)
  })

  it('still sees pages and API routes', () => {
    for (const url of ['/', '/shop', '/product/date-night-deck', '/age-gate', '/account/orders', '/admin', '/api/products']) {
      expect(runs(url), url).toBe(true)
    }
  })
})
