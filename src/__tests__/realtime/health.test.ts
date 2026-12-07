// @vitest-environment node
import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'

const procs: ChildProcess[] = []

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => resolve(port))
    })
  })
}

async function start(entry: string): Promise<number> {
  const port = await freePort()
  const env = { ...process.env, PORT: String(port), REALTIME_TOKEN_SECRET: 'test-secret-test-secret-test-secret' }
  delete (env as Record<string, string | undefined>).REDIS_URL
  const child = spawn('bun', [entry], { env, stdio: 'ignore' })
  procs.push(child)
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${entry} exited with ${child.exitCode}`)
    try {
      await fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`, { signal: AbortSignal.timeout(1000) })
      return port
    } catch {
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  throw new Error(`${entry} did not start`)
}

afterAll(() => {
  for (const p of procs) p.kill('SIGKILL')
})

describe.each([
  ['support-chat', 'mini-services/support-chat/index.ts'],
  ['live-stream', 'mini-services/live-stream/index.ts'],
])('%s health', (_name, entry) => {
  let base = ''
  beforeAll(async () => {
    base = `http://127.0.0.1:${await start(entry)}`
  }, 30000)

  it('GET /healthz -> 200 ok', async () => {
    const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(3000) })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
  })

  it('other paths -> 404', async () => {
    expect((await fetch(`${base}/nope`, { signal: AbortSignal.timeout(3000) })).status).toBe(404)
  })

  it('socket.io polling still works', async () => {
    const res = await fetch(`${base}/socket.io/?EIO=4&transport=polling`)
    expect(res.status).toBe(200)
  })
})
