// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'fs'
import { join, relative } from 'path'

// Spec 11: every customer-visible old brand spelling becomes "calo.".
// Case-sensitive, so identifiers such as `calor_session` stay allowed.
// Written with escapes so this file does not match itself.
const OLD_BRAND = /CAL[O\u014C]R|Cal\u014Dr/

const ROOT = process.cwd()
const BINARY = /\.(woff2?|ttf|otf|png|jpe?g|gif|webp|ico|avif)$|\.DS_Store$/

function textFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...textFiles(p))
    else if (!BINARY.test(e.name)) out.push(p)
  }
  return out
}

function offenders(files: string[]): string[] {
  const found: string[] = []
  for (const f of files) {
    readFileSync(f, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (OLD_BRAND.test(line)) found.push(`${relative(ROOT, f)}:${i + 1}: ${line.trim().slice(0, 80)}`)
      })
  }
  return found
}

describe('brand strings', () => {
  it('the pattern catches every old spelling and spares identifiers', () => {
    for (const s of ['CAL' + 'OR Members', 'the CAL\u014CR app', '| Cal\u014Dr']) expect(OLD_BRAND.test(s)).toBe(true)
    for (const s of ['calor_session', 'calor-cart', 'X-Origin: calor', 'calo.']) expect(OLD_BRAND.test(s)).toBe(false)
  })

  it('no file under src/ uses an old brand spelling', () => {
    expect(offenders(textFiles(join(ROOT, 'src')))).toEqual([])
  })

  it('no seed file uses an old brand spelling', () => {
    const prisma = join(ROOT, 'prisma')
    const seeds = readdirSync(prisma)
      .filter((n) => /^seed.*\.ts$/.test(n))
      .map((n) => join(prisma, n))
    const phase5 = join(ROOT, 'seed-phase5.ts')
    expect(existsSync(phase5)).toBe(true)
    expect(seeds.length).toBeGreaterThan(0)
    expect(offenders([...seeds, phase5])).toEqual([])
  })
})
