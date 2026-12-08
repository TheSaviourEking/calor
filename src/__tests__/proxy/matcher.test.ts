// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { config } from '@/proxy'

const runs = (url: string) => unstable_doesMiddlewareMatch({ config, url })

describe('which requests the proxy (age gate) sees', () => {
  // The image resizer (/_next/image) fetches the original file from the app itself, without
  // the visitor's age cookie. If the proxy sees that fetch it redirects it to /age-gate and
  // every resized image fails ("The requested resource isn't a valid image").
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

  it('still sees pages and API routes', () => {
    for (const url of ['/', '/shop', '/product/date-night-deck', '/age-gate', '/account/orders', '/admin', '/api/products']) {
      expect(runs(url), url).toBe(true)
    }
  })
})
