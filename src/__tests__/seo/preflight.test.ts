// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function runPreflight(envText: string) {
  const root = mkdtempSync(join(tmpdir(), 'preflight-'))
  dirs.push(root)
  mkdirSync(join(root, 'calor-staging'))
  writeFileSync(join(root, 'calor-staging', 'env'), envText, { mode: 0o600 })
  return spawnSync('sh', [join(process.cwd(), 'deploy/staging/preflight.sh')], {
    env: { ...process.env, SRV_ROOT: root },
    encoding: 'utf8',
  })
}

describe('deploy/staging/preflight.sh', () => {
  it('refuses a staging env file with SEARCH_INDEXING=on', () => {
    const r = runPreflight('STRIPE_SECRET_KEY=sk_test_x\nSEARCH_INDEXING=on\n')
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('SEARCH_INDEXING')
  })
})
