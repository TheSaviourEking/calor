// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import sharp from 'sharp'

// Spec 11.1 and 8.3: interim icons, the Organization logo and the default share card.
const PUBLIC = join(process.cwd(), 'public')

const PNGS: Array<[string, number, number]> = [
  ['favicon-16x16.png', 16, 16],
  ['favicon-32x32.png', 32, 32],
  ['apple-touch-icon.png', 180, 180],
  ['android-chrome-192x192.png', 192, 192],
  ['android-chrome-512x512.png', 512, 512],
  ['images/brand/calo-logo-512.png', 512, 512],
  ['images/og/default.png', 1200, 630],
]

describe('brand artwork', () => {
  it.each(PNGS)('%s is a %ix%i PNG', async (file, width, height) => {
    const path = join(PUBLIC, file)
    expect(existsSync(path)).toBe(true)
    const meta = await sharp(path).metadata()
    expect(meta.format).toBe('png')
    expect(meta.width).toBe(width)
    expect(meta.height).toBe(height)
  })

  it('the default share card is under 600 KB', () => {
    expect(statSync(join(PUBLIC, 'images/og/default.png')).size).toBeLessThan(600 * 1024)
  })

  it('favicon.ico is an icon file holding 16, 32 and 48 px images', () => {
    const path = join(PUBLIC, 'favicon.ico')
    expect(existsSync(path)).toBe(true)
    const buf = readFileSync(path)
    // ICONDIR: reserved 0, type 1 (icon), then the image count.
    expect(buf.readUInt16LE(0)).toBe(0)
    expect(buf.readUInt16LE(2)).toBe(1)
    const count = buf.readUInt16LE(4)
    const sizes: number[] = []
    for (let i = 0; i < count; i++) {
      const w = buf.readUInt8(6 + i * 16)
      sizes.push(w === 0 ? 256 : w)
    }
    expect(sizes.sort((a, b) => a - b)).toEqual([16, 32, 48])
  })
})
