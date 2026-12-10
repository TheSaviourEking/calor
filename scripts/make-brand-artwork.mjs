#!/usr/bin/env node
/**
 * Makes the interim calo. artwork (spec 11.1 and 8.3) from the repo's own
 * Cormorant Garamond. Run once, look at the output, commit the files:
 *
 *   node scripts/make-brand-artwork.mjs
 *
 * Writes:
 *   public/favicon.ico (16, 32, 48), favicon-16x16.png, favicon-32x32.png,
 *   apple-touch-icon.png (180), android-chrome-192x192.png, android-chrome-512x512.png
 *     a lowercase "c" with a terracotta dot, cream on charcoal, square
 *   public/images/brand/calo-logo-512.png
 *     the wordmark "calo." on warm-white, 512 x 512 (Organization logo)
 *   public/images/og/default.png
 *     the wordmark on warm-white, 1200 x 630 (default share card)
 *
 * A designer replaces these files at the same paths later; no code changes then.
 *
 * The repo only has .woff2 fonts, so the script unpacks WOFF2 to TTF itself
 * (node:zlib's Brotli, no extra dependency), draws the glyph outlines as SVG
 * paths and lets sharp rasterise them. Same input, same bytes out.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliDecompressSync } from 'node:zlib'
import sharp from 'sharp'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FONTS = join(ROOT, 'src', 'app', 'fonts')
const PUBLIC = join(ROOT, 'public')

// Brand colours, from src/app/globals.css.
const WARM_WHITE = '#FAF8F5'
const CREAM = '#F7F2EC'
const TERRACOTTA = '#C4785A'
const CHARCOAL = '#2C2420'

// ---------------------------------------------------------------------------
// WOFF2 -> TTF (W3C WOFF2 spec, section 5: glyf/loca transform version 0)
// ---------------------------------------------------------------------------

const KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep',
  'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE',
  'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt',
  'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar',
  'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
]

class Reader {
  constructor(buf, pos = 0) {
    this.buf = buf
    this.pos = pos
  }
  u8() { return this.buf.readUInt8(this.pos++) }
  u16() { const v = this.buf.readUInt16BE(this.pos); this.pos += 2; return v }
  i16() { const v = this.buf.readInt16BE(this.pos); this.pos += 2; return v }
  u32() { const v = this.buf.readUInt32BE(this.pos); this.pos += 4; return v }
  bytes(n) { const v = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return v }
  base128() {
    let v = 0
    for (let i = 0; i < 5; i++) {
      const b = this.u8()
      if (i === 0 && b === 0x80) throw new Error('woff2: UIntBase128 with leading zero')
      v = v * 128 + (b & 0x7f)
      if (!(b & 0x80)) return v
    }
    throw new Error('woff2: UIntBase128 longer than 5 bytes')
  }
  u255() {
    const code = this.u8()
    if (code === 253) return this.u16()
    if (code === 255) return this.u8() + 253
    if (code === 254) return this.u8() + 506
    return code
  }
}

function withSign(flag, value) {
  return flag & 1 ? value : -value
}

/** One point's (dx, dy) from the glyph stream, per the WOFF2 triplet table. */
function readTriplet(flag, r) {
  if (flag < 10) return [0, withSign(flag, ((flag & 14) << 7) + r.u8())]
  if (flag < 20) return [withSign(flag, (((flag - 10) & 14) << 7) + r.u8()), 0]
  if (flag < 84) {
    const b0 = flag - 20
    const b1 = r.u8()
    return [withSign(flag, 1 + (b0 & 0x30) + (b1 >> 4)), withSign(flag >> 1, 1 + ((b0 & 0x0c) << 2) + (b1 & 0x0f))]
  }
  if (flag < 120) {
    const b0 = flag - 84
    const dx = withSign(flag, 1 + (Math.floor(b0 / 12) << 8) + r.u8())
    const dy = withSign(flag >> 1, 1 + (((b0 % 12) >> 2) << 8) + r.u8())
    return [dx, dy]
  }
  if (flag < 124) {
    const b0 = r.u8()
    const b1 = r.u8()
    const b2 = r.u8()
    return [withSign(flag, (b0 << 4) + (b1 >> 4)), withSign(flag >> 1, ((b1 & 0x0f) << 8) + b2)]
  }
  const dx = withSign(flag, r.u16())
  const dy = withSign(flag >> 1, r.u16())
  return [dx, dy]
}

/** Length in bytes of a composite glyph's component records, from its flags. */
function compositeLength(buf, start) {
  let pos = start
  let haveInstructions = false
  for (;;) {
    const flags = buf.readUInt16BE(pos)
    pos += 4 // flags + glyphIndex
    pos += flags & 0x0001 ? 4 : 2
    if (flags & 0x0008) pos += 2
    else if (flags & 0x0040) pos += 4
    else if (flags & 0x0080) pos += 8
    if (flags & 0x0100) haveInstructions = true
    if (!(flags & 0x0020)) return { length: pos - start, haveInstructions }
  }
}

function encodeSimpleGlyph(endPts, points, instructions, bbox) {
  const n = points.length
  const out = Buffer.alloc(10 + endPts.length * 2 + 2 + instructions.length + n * 5)
  let p = 0
  out.writeInt16BE(endPts.length, p); p += 2
  for (const v of bbox) { out.writeInt16BE(v, p); p += 2 }
  for (const e of endPts) { out.writeUInt16BE(e, p); p += 2 }
  out.writeUInt16BE(instructions.length, p); p += 2
  instructions.copy(out, p); p += instructions.length
  // Plain encoding: one flag byte per point, every coordinate a signed 16-bit delta.
  for (const pt of points) out.writeUInt8(pt.on ? 1 : 0, p++)
  for (const pt of points) { out.writeInt16BE(pt.dx, p); p += 2 }
  for (const pt of points) { out.writeInt16BE(pt.dy, p); p += 2 }
  return out.subarray(0, p)
}

function reconstructGlyf(data) {
  const r = new Reader(data)
  r.u16() // reserved
  const optionFlags = r.u16()
  const numGlyphs = r.u16()
  const indexFormat = r.u16()
  const sizes = Array.from({ length: 7 }, () => r.u32())
  let offset = r.pos
  const streams = sizes.map((size) => {
    const s = new Reader(data.subarray(offset, offset + size))
    offset += size
    return s
  })
  const [nContourS, nPointsS, flagS, glyphS, compositeS, bboxS, instructionS] = streams
  const bitmapLength = ((numGlyphs + 31) >> 5) * 4
  const bboxBitmap = bboxS.bytes(bitmapLength)
  const hasBbox = (i) => (bboxBitmap[i >> 3] & (0x80 >> (i & 7))) !== 0
  if (optionFlags & 1) throw new Error('woff2: overlapSimpleBitmap is not supported')

  const glyphs = []
  for (let i = 0; i < numGlyphs; i++) {
    const nContours = nContourS.i16()
    if (nContours === 0) {
      if (hasBbox(i)) throw new Error(`woff2: empty glyph ${i} has a bbox`)
      glyphs.push(Buffer.alloc(0))
      continue
    }
    if (nContours === -1) {
      if (!hasBbox(i)) throw new Error(`woff2: composite glyph ${i} without bbox`)
      const bbox = [bboxS.i16(), bboxS.i16(), bboxS.i16(), bboxS.i16()]
      const { length, haveInstructions } = compositeLength(compositeS.buf, compositeS.pos)
      const components = compositeS.bytes(length)
      const instructions = haveInstructions ? instructionS.bytes(glyphS.u255()) : Buffer.alloc(0)
      const out = Buffer.alloc(10 + length + (haveInstructions ? 2 + instructions.length : 0))
      out.writeInt16BE(-1, 0)
      bbox.forEach((v, k) => out.writeInt16BE(v, 2 + k * 2))
      components.copy(out, 10)
      if (haveInstructions) {
        out.writeUInt16BE(instructions.length, 10 + length)
        instructions.copy(out, 12 + length)
      }
      glyphs.push(out)
      continue
    }
    const endPts = []
    let total = 0
    for (let c = 0; c < nContours; c++) {
      total += nPointsS.u255()
      endPts.push(total - 1)
    }
    const points = []
    let x = 0
    let y = 0
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let k = 0; k < total; k++) {
      const raw = flagS.u8()
      const [dx, dy] = readTriplet(raw & 0x7f, glyphS)
      x += dx
      y += dy
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      points.push({ on: (raw & 0x80) === 0, dx, dy })
    }
    const instructions = instructionS.bytes(glyphS.u255())
    const bbox = hasBbox(i) ? [bboxS.i16(), bboxS.i16(), bboxS.i16(), bboxS.i16()] : [minX, minY, maxX, maxY]
    glyphs.push(encodeSimpleGlyph(endPts, points, instructions, bbox))
  }

  const padded = glyphs.map((g) => (g.length % 4 ? Buffer.concat([g, Buffer.alloc(4 - (g.length % 4))]) : g))
  const glyf = Buffer.concat(padded)
  const loca = Buffer.alloc((numGlyphs + 1) * (indexFormat ? 4 : 2))
  let at = 0
  for (let i = 0; i <= numGlyphs; i++) {
    if (indexFormat) loca.writeUInt32BE(at, i * 4)
    else loca.writeUInt16BE(at / 2, i * 2)
    if (i < numGlyphs) at += padded[i].length
  }
  return { glyf, loca }
}

function checksum(buf) {
  let sum = 0
  const padded = buf.length % 4 ? Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4))]) : buf
  for (let i = 0; i < padded.length; i += 4) sum = (sum + padded.readUInt32BE(i)) >>> 0
  return sum
}

function woff2ToTtf(woff2) {
  const r = new Reader(woff2)
  if (r.u32() !== 0x774f4632) throw new Error('not a WOFF2 file')
  const flavor = r.u32()
  r.u32() // length
  const numTables = r.u16()
  r.u16() // reserved
  r.u32() // totalSfntSize
  const totalCompressedSize = r.u32()
  r.pos += 2 + 2 + 4 + 4 + 4 + 4 + 4 // versions, meta, priv
  if (flavor === 0x74746366) throw new Error('woff2: font collections are not supported')

  const entries = []
  for (let i = 0; i < numTables; i++) {
    const flags = r.u8()
    const tagIndex = flags & 0x3f
    const tag = tagIndex === 63 ? r.bytes(4).toString('latin1') : KNOWN_TAGS[tagIndex]
    const version = flags >> 6
    const origLength = r.base128()
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0
    const length = transformed ? r.base128() : origLength
    if (transformed && tag !== 'glyf' && tag !== 'loca') throw new Error(`woff2: transformed ${tag} is not supported`)
    entries.push({ tag, transformed, length })
  }
  const data = brotliDecompressSync(woff2.subarray(r.pos, r.pos + totalCompressedSize))
  let at = 0
  const tables = new Map()
  for (const e of entries) {
    tables.set(e.tag, data.subarray(at, at + e.length))
    at += e.length
  }
  const glyfEntry = entries.find((e) => e.tag === 'glyf')
  if (glyfEntry?.transformed) {
    const { glyf, loca } = reconstructGlyf(tables.get('glyf'))
    tables.set('glyf', glyf)
    tables.set('loca', loca)
  }

  const tags = [...tables.keys()].sort()
  const headerLength = 12 + tags.length * 16
  const pad4 = (n) => (n + 3) & ~3
  let offset = headerLength
  const records = tags.map((tag) => {
    const body = tables.get(tag)
    const rec = { tag, body, offset, sum: checksum(tag === 'head' ? zeroAdjustment(body) : body) }
    offset += pad4(body.length)
    return rec
  })
  const out = Buffer.alloc(offset)
  const entrySelector = Math.floor(Math.log2(tags.length))
  out.writeUInt32BE(flavor, 0)
  out.writeUInt16BE(tags.length, 4)
  out.writeUInt16BE(2 ** entrySelector * 16, 6)
  out.writeUInt16BE(entrySelector, 8)
  out.writeUInt16BE(tags.length * 16 - 2 ** entrySelector * 16, 10)
  records.forEach((rec, i) => {
    const p = 12 + i * 16
    out.write(rec.tag, p, 4, 'latin1')
    out.writeUInt32BE(rec.sum, p + 4)
    out.writeUInt32BE(rec.offset, p + 8)
    out.writeUInt32BE(rec.body.length, p + 12)
    rec.body.copy(out, rec.offset)
  })
  const head = records.find((rec) => rec.tag === 'head')
  out.writeUInt32BE(0, head.offset + 8)
  out.writeUInt32BE((0xb1b0afba - checksum(out)) >>> 0, head.offset + 8)
  return out
}

function zeroAdjustment(head) {
  const copy = Buffer.from(head)
  copy.writeUInt32BE(0, 8)
  return copy
}

// ---------------------------------------------------------------------------
// TTF -> outlines -> SVG
//
// The glyphs are drawn as SVG paths from the TTF's own outlines, then rasterised
// by sharp. Pango (sharp's `text` input) is not used: on macOS builds it ignores
// `fontfile` and silently falls back to a system sans, which would ship the
// wrong face.
// ---------------------------------------------------------------------------

function sfntTables(ttf) {
  const tables = new Map()
  const n = ttf.readUInt16BE(4)
  for (let i = 0; i < n; i++) {
    const p = 12 + i * 16
    const offset = ttf.readUInt32BE(p + 8)
    tables.set(ttf.toString('latin1', p, p + 4), ttf.subarray(offset, offset + ttf.readUInt32BE(p + 12)))
  }
  return tables
}

function cmapFormat4(cmap) {
  const count = cmap.readUInt16BE(2)
  for (let i = 0; i < count; i++) {
    const platform = cmap.readUInt16BE(4 + i * 8)
    const encoding = cmap.readUInt16BE(6 + i * 8)
    const offset = cmap.readUInt32BE(8 + i * 8)
    const unicode = (platform === 3 && encoding === 1) || platform === 0
    if (unicode && cmap.readUInt16BE(offset) === 4) return cmap.subarray(offset)
  }
  throw new Error('ttf: no Unicode cmap format 4')
}

function glyphIndex(sub, code) {
  const segCount = sub.readUInt16BE(6) / 2
  const ends = 14
  const starts = ends + segCount * 2 + 2
  const deltas = starts + segCount * 2
  const rangeOffsets = deltas + segCount * 2
  for (let s = 0; s < segCount; s++) {
    if (code > sub.readUInt16BE(ends + s * 2)) continue
    const start = sub.readUInt16BE(starts + s * 2)
    if (code < start) return 0
    const delta = sub.readInt16BE(deltas + s * 2)
    const rangeOffset = sub.readUInt16BE(rangeOffsets + s * 2)
    if (rangeOffset === 0) return (code + delta) & 0xffff
    const g = sub.readUInt16BE(rangeOffsets + s * 2 + rangeOffset + (code - start) * 2)
    return g === 0 ? 0 : (g + delta) & 0xffff
  }
  return 0
}

/** A TrueType face: advance widths and quadratic outlines, in font units. */
function loadFace(ttf) {
  const t = sfntTables(ttf)
  const head = t.get('head')
  const longLoca = head.readInt16BE(50) === 1
  const loca = t.get('loca')
  const glyf = t.get('glyf')
  const hmtx = t.get('hmtx')
  const numberOfHMetrics = t.get('hhea').readUInt16BE(34)
  const cmap = cmapFormat4(t.get('cmap'))
  const locaAt = (g) => (longLoca ? loca.readUInt32BE(g * 4) : loca.readUInt16BE(g * 2) * 2)

  function glyph(char) {
    const g = glyphIndex(cmap, char.codePointAt(0))
    if (g === 0) throw new Error(`ttf: no glyph for "${char}"`)
    const advance = hmtx.readUInt16BE(Math.min(g, numberOfHMetrics - 1) * 4)
    const start = locaAt(g)
    if (locaAt(g + 1) === start) return { advance, contours: [], bbox: null }
    const r = new Reader(glyf, start)
    const nContours = r.i16()
    if (nContours < 0) throw new Error(`ttf: "${char}" is a composite glyph, not supported`)
    const bbox = [r.i16(), r.i16(), r.i16(), r.i16()]
    const endPts = Array.from({ length: nContours }, () => r.u16())
    const instructionLength = r.u16()
    r.pos += instructionLength
    const total = endPts[nContours - 1] + 1
    const flags = []
    while (flags.length < total) {
      const f = r.u8()
      flags.push(f)
      if (f & 8) for (let k = r.u8(); k > 0; k--) flags.push(f)
    }
    const coords = (short, same) => {
      let v = 0
      return flags.map((f) => {
        if (f & short) v += f & same ? r.u8() : -r.u8()
        else if (!(f & same)) v += r.i16()
        return v
      })
    }
    const xs = coords(2, 16)
    const ys = coords(4, 32)
    const contours = []
    let from = 0
    for (const end of endPts) {
      contours.push(flags.slice(from, end + 1).map((f, k) => ({ x: xs[from + k], y: ys[from + k], on: (f & 1) === 1 })))
      from = end + 1
    }
    return { advance, contours, bbox }
  }
  return { unitsPerEm: head.readUInt16BE(18), glyph }
}

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true })

/** One closed contour as SVG path data; `pt` maps font units to pixels. */
function contourPath(points, pt) {
  let pts = points
  let s = pts.findIndex((p) => p.on)
  if (s === -1) {
    pts = [mid(pts[0], pts[1]), ...pts.slice(1), pts[0]]
    s = 0
  }
  const n = pts.length
  const f = (p) => pt(p).map((v) => v.toFixed(2)).join(' ')
  let d = `M${f(pts[s])}`
  let control = null
  for (let k = 1; k <= n; k++) {
    const p = pts[(s + k) % n]
    if (p.on) {
      d += control ? `Q${f(control)} ${f(p)}` : `L${f(p)}`
      control = null
    } else {
      if (control) d += `Q${f(control)} ${f(mid(control, p))}`
      control = p
    }
  }
  return `${d}Z`
}

/**
 * SVG of `runs` ([text, colour] pairs) set in `face`, scaled so the ink is
 * `inkHeight` px tall and centred on a `width` x `height` ground.
 */
function wordSvg(face, runs, { width, height, background, inkHeight }) {
  const placed = []
  let pen = 0
  for (const [text, colour] of runs) {
    for (const char of text) {
      const g = face.glyph(char)
      placed.push({ g, x: pen, colour })
      pen += g.advance
    }
  }
  const inked = placed.filter((p) => p.g.bbox)
  const minX = Math.min(...inked.map((p) => p.x + p.g.bbox[0]))
  const maxX = Math.max(...inked.map((p) => p.x + p.g.bbox[2]))
  const minY = Math.min(...inked.map((p) => p.g.bbox[1]))
  const maxY = Math.max(...inked.map((p) => p.g.bbox[3]))
  const scale = inkHeight / (maxY - minY)
  const left = (width - (maxX - minX) * scale) / 2
  const top = (height - inkHeight) / 2
  const paths = inked.map(({ g, x, colour }) => {
    const pt = (p) => [left + (x + p.x - minX) * scale, top + (maxY - p.y) * scale]
    return `<path fill="${colour}" d="${g.contours.map((c) => contourPath(c, pt)).join('')}"/>`
  })
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<rect width="100%" height="100%" fill="${background}"/>${paths.join('')}</svg>`,
  )
}

const png = (svg, size) =>
  (size ? sharp(svg, { density: 72 }).resize(size, size) : sharp(svg)).png({ compressionLevel: 9 }).toBuffer()

function ico(pngs) {
  const header = Buffer.alloc(6 + pngs.length * 16)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(pngs.length, 4)
  let offset = header.length
  pngs.forEach(({ size, data }, i) => {
    const p = 6 + i * 16
    header.writeUInt8(size, p)
    header.writeUInt8(size, p + 1)
    header.writeUInt16LE(1, p + 4) // colour planes
    header.writeUInt16LE(32, p + 6) // bits per pixel
    header.writeUInt32LE(data.length, p + 8)
    header.writeUInt32LE(offset, p + 12)
    offset += data.length
  })
  return Buffer.concat([header, ...pngs.map((p) => p.data)])
}

function write(relative, data) {
  const path = join(PUBLIC, relative)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  console.log(`wrote public/${relative} (${data.length} bytes)`)
}

async function main() {
  const face = (weight) =>
    loadFace(woff2ToTtf(readFileSync(join(FONTS, `cormorant-garamond-latin-${weight}-normal.woff2`))))
  const light = face(300)
  // Medium for the icon: light strokes vanish at 16 px.
  const medium = face(500)

  // Icon: one square drawing, rasterised at each size.
  const icon = wordSvg(medium, [['c', CREAM], ['.', TERRACOTTA]], {
    width: 512, height: 512, background: CHARCOAL, inkHeight: 270,
  })
  write('android-chrome-512x512.png', await png(icon, 512))
  write('android-chrome-192x192.png', await png(icon, 192))
  write('apple-touch-icon.png', await png(icon, 180))
  write('favicon-32x32.png', await png(icon, 32))
  write('favicon-16x16.png', await png(icon, 16))
  const icoSizes = [16, 32, 48]
  write('favicon.ico', ico(await Promise.all(icoSizes.map(async (size) => ({ size, data: await png(icon, size) })))))

  // Wordmark: light weight, charcoal with a terracotta dot, on warm white.
  const word = [['calo', CHARCOAL], ['.', TERRACOTTA]]
  write('images/brand/calo-logo-512.png', await png(wordSvg(light, word, {
    width: 512, height: 512, background: WARM_WHITE, inkHeight: 120,
  })))
  write('images/og/default.png', await png(wordSvg(light, word, {
    width: 1200, height: 630, background: WARM_WHITE, inkHeight: 150,
  })))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
