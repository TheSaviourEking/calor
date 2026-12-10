import { describe, it, expect, afterEach } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const checkPrerender = resolve(__dirname, '../../../scripts/check-prerender.mjs')

describe('check-prerender', () => {
  const dirs: string[] = []
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
  })

  it('can be imported without running, and checkRoutes reports problems', async () => {
    const mod = await import('../../../scripts/check-prerender.mjs')
    expect(mod.checkRoutes(mod.REQUIRED_PAGES)).toEqual([])
    expect(mod.checkRoutes(mod.REQUIRED_PAGES.slice(1))).toEqual([`missing prerendered page: ${mod.REQUIRED_PAGES[0]}`])
    expect(mod.checkRoutes([...mod.REQUIRED_PAGES, '/sitemap.xml'])).toEqual(['must not be prerendered: /sitemap.xml'])
  })

  // The CI step runs the file directly: it must still read a manifest and set the exit code.
  function manifestWith(routes: string[]) {
    const dir = mkdtempSync(join(tmpdir(), 'prerender-'))
    dirs.push(dir)
    const file = join(dir, 'prerender-manifest.json')
    writeFileSync(file, JSON.stringify({ routes: Object.fromEntries(routes.map((r) => [r, {}])) }))
    return file
  }

  it('run directly: exit 0 when every required page is prerendered', async () => {
    const mod = await import('../../../scripts/check-prerender.mjs')
    const r = spawnSync(process.execPath, [checkPrerender, manifestWith(mod.REQUIRED_PAGES)], { encoding: 'utf8' })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('ok:')
  })

  it('run directly: exit 1 and a FAIL line when a page became dynamic', async () => {
    const mod = await import('../../../scripts/check-prerender.mjs')
    const r = spawnSync(process.execPath, [checkPrerender, manifestWith(mod.REQUIRED_PAGES.slice(1))], {
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`FAIL missing prerendered page: ${mod.REQUIRED_PAGES[0]}`)
  })
})

describe('crawl.sh', () => {
  const script = resolve(__dirname, '../../../deploy/test/crawl.sh')

  // Serves `routes` (exact path, query ignored); everything else is 404. Runs crawl.sh against it.
  async function crawl(mode: 'noindex' | 'index', routes: Record<string, (res: ServerResponse) => void>) {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const path = (req.url ?? '').split('?')[0]
      const handle = routes[path]
      if (handle) return handle(res)
      res.statusCode = 404
      res.end('')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as { port: number }).port
    try {
      return await new Promise<string>((done) => {
        const p = spawn('sh', [script, `127.0.0.1:${port}`, mode], { env: { ...process.env, CRAWL_SCHEME: 'http' } })
        let s = ''
        p.stdout.on('data', (d: Buffer) => (s += d))
        p.on('close', () => done(s))
      })
    } finally {
      server.close()
    }
  }
  const html = (body: string) => (res: ServerResponse) => void res.end(body)
  const shop = html('<a href="/product/wand">x</a>')

  it('counts occurrences on a single-line HTML body, including escaped names', async () => {
    const name = 'Tom &amp; Jerry&#x27;s Wand'
    const page = `<html><head><title>${name} | calo.</title></head><body><h1>${name}</h1></body></html>`
    const out = await crawl('noindex', { '/shop': shop, '/product/wand': html(page) })
    expect(out).toContain('PASS googlebot /product/wand body carries the name')
    expect(out).not.toContain('FAIL googlebot /product/wand body')
  })

  it('finds the name when the title and the body escape it differently', async () => {
    // The title escapes the apostrophe one way, the h1 another, the JSON-LD not at all.
    const page =
      '<html><head><title>Tom &amp; Jerry&#39;s &quot;Wand&quot; | calo.</title>' +
      '<script type="application/ld+json">{"name":"Tom & Jerry\'s Wand"}</script></head>' +
      '<body><h1>Tom &amp; Jerry&#x27;s &quot;Wand&quot;</h1></body></html>'
    const out = await crawl('noindex', { '/shop': shop, '/product/wand': html(page) })
    expect(out).toContain(`PASS googlebot /product/wand body carries the name 'Tom & Jerry's "Wand"'`)
    expect(out).not.toContain('FAIL googlebot /product/wand body')
  })

  it('still fails when the body does not carry the name', async () => {
    const page = '<html><head><title>Tom &amp; Jerry | calo.</title></head><body><h1>Something else</h1></body></html>'
    const out = await crawl('noindex', { '/shop': shop, '/product/wand': html(page) })
    expect(out).toContain('FAIL googlebot /product/wand body does not carry the name')
  })

  describe('index mode: /account/orders', () => {
    const page = '<html><head><title>Wand | calo.</title></head><body><h1>Wand</h1></body></html>'
    const indexRoutes = (orders: (res: ServerResponse) => void) => ({
      '/sitemap.xml': html('<urlset><url><loc>https://calo.one/product/wand</loc></url></urlset>'),
      '/product/wand': html(page),
      '/account/orders': orders,
    })
    const ordersWith =
      (status: number, extra: Record<string, string> = {}) =>
      (res: ServerResponse) => {
        res.statusCode = status
        res.setHeader('X-Robots-Tag', 'noindex, nofollow')
        for (const [k, v] of Object.entries(extra)) res.setHeader(k, v)
        res.end('')
      }

    it('fails a 5xx even when it carries the noindex header', async () => {
      const out = await crawl('index', indexRoutes(ordersWith(500)))
      expect(out).toContain('FAIL googlebot /account/orders -> 500 (want 2xx or 3xx)')
      expect(out).toContain("PASS googlebot /account/orders x-robots-tag 'noindex, nofollow'")
    })

    it('passes a redirect to sign in', async () => {
      const out = await crawl('index', indexRoutes(ordersWith(307, { Location: '/login?callbackUrl=%2Faccount%2Forders' })))
      expect(out).toContain('PASS googlebot /account/orders -> 307')
      expect(out).not.toContain('FAIL googlebot /account/orders')
    })
  })
})
