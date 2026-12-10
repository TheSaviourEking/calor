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

  // Every way an env file can say exactly "on" is refused.
  it.each([
    ['quoted with double quotes', 'SEARCH_INDEXING="on"'],
    ["quoted with single quotes", "SEARCH_INDEXING='on'"],
    ['after export', 'export SEARCH_INDEXING=on'],
    ['with spaces around =', '  SEARCH_INDEXING = on'],
    ['followed by a comment', 'SEARCH_INDEXING=on # turned on by hand'],
    ['followed by # with no space (refused to be safe)', 'SEARCH_INDEXING=on#x'],
    ['followed by trailing spaces', 'SEARCH_INDEXING=on   '],
    ['as the last line with no newline', 'SEARCH_INDEXING=on'],
  ])('refuses SEARCH_INDEXING=on %s', (_name, line) => {
    const r = runPreflight(`STRIPE_SECRET_KEY=sk_test_x\n${line}`)
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('SEARCH_INDEXING')
  })

  // Values that are not exactly "on" do not switch indexing on (src/lib/seo/site.ts), so the
  // switch check must not fire for them. The run still stops later (no Compose config here),
  // but not because of SEARCH_INDEXING.
  it.each([
    ['once', 'SEARCH_INDEXING=once'],
    ['online', 'SEARCH_INDEXING=online'],
    ['quoted online', 'SEARCH_INDEXING="online"'],
    ['off', 'SEARCH_INDEXING=off'],
    ['commented out', '# SEARCH_INDEXING=on'],
    ['another name', 'MY_SEARCH_INDEXING=on'],
  ])('does not flag SEARCH_INDEXING=%s', (_name, line) => {
    const r = runPreflight(`STRIPE_SECRET_KEY=sk_test_x\n${line}\n`)
    expect(r.stderr).not.toContain('SEARCH_INDEXING')
  })
})
