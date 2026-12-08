import { describe, it, expect } from 'vitest'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('check-prerender', () => {
  it('can be imported without running, and checkRoutes reports problems', async () => {
    const mod = await import('../../../scripts/check-prerender.mjs')
    expect(mod.checkRoutes(mod.REQUIRED_PAGES)).toEqual([])
    expect(mod.checkRoutes(mod.REQUIRED_PAGES.slice(1))).toEqual([`missing prerendered page: ${mod.REQUIRED_PAGES[0]}`])
    expect(mod.checkRoutes([...mod.REQUIRED_PAGES, '/sitemap.xml'])).toEqual(['must not be prerendered: /sitemap.xml'])
  })
})

describe('crawl.sh product-name check', () => {
  const script = resolve(__dirname, '../../../deploy/test/crawl.sh')

  it('counts occurrences on a single-line HTML body, including escaped names', async () => {
    const name = 'Tom &amp; Jerry&#x27;s Wand'
    const page = `<html><head><title>${name} | calo.</title></head><body><h1>${name}</h1></body></html>`
    const server = createServer((req, res) => {
      const u = req.url ?? ''
      if (u.startsWith('/shop')) return void res.end('<a href="/product/wand">x</a>')
      if (u.startsWith('/product/wand')) return void res.end(page)
      res.statusCode = 404
      res.end('')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as { port: number }).port
    try {
      const out = await new Promise<string>((done) => {
        const p = spawn('sh', [script, `127.0.0.1:${port}`, 'noindex'], {
          env: { ...process.env, CRAWL_SCHEME: 'http' },
        })
        let s = ''
        p.stdout.on('data', (d: Buffer) => (s += d))
        p.on('close', () => done(s))
      })
      expect(out).toContain('PASS googlebot /product/wand body carries the name')
      expect(out).not.toContain('FAIL googlebot /product/wand body')
    } finally {
      server.close()
    }
  })

  it('has no unused status variable for /account/orders', () => {
    expect(readFileSync(script, 'utf8')).not.toMatch(/code=\$\(fetch "\$ua" \/account\/orders\)/)
  })
})
