import { Registry } from './registry.js'
import { createProgram, createTexture2D, extractCameraPos, setFlashlightUniforms } from './gl_utils.js'
import { isBoxInFrustum } from './raycast.js'
import { evaluateWorldSkyLightAt } from './mesher.js'
import { mapCharToAsciiCell } from './ui.js'
import { t } from './lang.js'

const wallChunkKeyInt = (cx, cz) => (cx + 0x800000) * 0x1000000 + (cz + 0x800000)

const DEFAULT_WALL_TEXT_INKS = [
  { id: 'charcoal', labelKey: 'form.ui.wall_write.ink_charcoal', fallback: 'MARKER', color: [0.08, 0.08, 0.09] },
  { id: 'crimson', labelKey: 'form.ui.wall_write.ink_crimson', fallback: 'CRIMSON', color: [0.56, 0.05, 0.06] },
  { id: 'chalk', labelKey: 'form.ui.wall_write.ink_chalk', fallback: 'CHALK', color: [0.84, 0.83, 0.78] },
]

const DEFAULT_WALL_TEXT_FONTS = [
  { id: 'scribble', labelKey: 'form.ui.wall_write.font_scribble', fallback: 'SCRIBBLE', maxChars: 64 },
  { id: 'bubble', labelKey: 'form.ui.wall_write.font_bubble', fallback: 'BUBBLE', maxChars: 20 },
  { id: 'draw', labelKey: 'form.ui.wall_write.font_draw', fallback: 'DOODLE', maxChars: 0 },
]

export const WALL_TEXT_INKS = []
export const WALL_TEXT_INK_MAP = {}
export const WALL_TEXT_FONTS = []
export const WALL_TEXT_FONT_MAP = {}

export function refreshWallTextConfig() {
  const cfg = Registry.getWallTextConfig()
  const inks = Array.isArray(cfg?.inks) && cfg.inks.length > 0 ? cfg.inks : DEFAULT_WALL_TEXT_INKS
  const fonts = Array.isArray(cfg?.fonts) && cfg.fonts.length > 0 ? cfg.fonts : DEFAULT_WALL_TEXT_FONTS

  WALL_TEXT_INKS.length = 0
  WALL_TEXT_INKS.push(...inks)
  for (const k of Object.keys(WALL_TEXT_INK_MAP)) delete WALL_TEXT_INK_MAP[k]
  for (const ink of WALL_TEXT_INKS) WALL_TEXT_INK_MAP[ink.id] = ink.color

  WALL_TEXT_FONTS.length = 0
  WALL_TEXT_FONTS.push(...fonts)
  for (const k of Object.keys(WALL_TEXT_FONT_MAP)) delete WALL_TEXT_FONT_MAP[k]
  for (const font of WALL_TEXT_FONTS) WALL_TEXT_FONT_MAP[font.id] = font
}

refreshWallTextConfig()

// Exact face winding & tangent orientation aligned with mesher.js FACES[2..5]:
// face 0 (+Z front), face 1 (-Z back), face 2 (+X right), face 3 (-X left)
export const WALL_FACE_DATA = [
  {
    face: 0,
    nx: 0, ny: 0, nz: 1,
    tx: 1, tz: 0, // left -> right along face when looking at it from outside
    shade: 0.94,
    // Bottom-left, bottom-right, top-right, top-left
    corners: [
      [0, 0, 1.0045],
      [1, 0, 1.0045],
      [1, 1, 1.0045],
      [0, 1, 1.0045],
    ],
  },
  {
    face: 1,
    nx: 0, ny: 0, nz: -1,
    tx: -1, tz: 0,
    shade: 0.88,
    corners: [
      [1, 0, -0.0045],
      [0, 0, -0.0045],
      [0, 1, -0.0045],
      [1, 1, -0.0045],
    ],
  },
  {
    face: 2,
    nx: 1, ny: 0, nz: 0,
    tx: 0, tz: -1,
    shade: 0.91,
    corners: [
      [1.0045, 0, 1],
      [1.0045, 0, 0],
      [1.0045, 1, 0],
      [1.0045, 1, 1],
    ],
  },
  {
    face: 3,
    nx: -1, ny: 0, nz: 0,
    tx: 0, tz: 1,
    shade: 0.91,
    corners: [
      [-0.0045, 0, 0],
      [-0.0045, 0, 1],
      [-0.0045, 1, 1],
      [-0.0045, 1, 0],
    ],
  },
]

export function normalToWallFace(normal) {
  if (!normal) return -1
  if (normal.y !== 0) return -1
  if (normal.z === 1) return 0
  if (normal.z === -1) return 1
  if (normal.x === 1) return 2
  if (normal.x === -1) return 3
  return -1
}

export function isIndoorWallTextBiome(biome) {
  if (!biome) return false
  const def = Registry.getBiomeDef(biome)
  if (!def || def.outdoor) return false
  return Boolean(def.wallText?.enabled)
}

export function isWritableWallBlockDef(def) {
  if (!def || def.id === 'air' || def.writableWall === false) return false
  if (def.solid !== true || def.opaque === false) return false
  if (def.shape && def.shape !== 'cube') return false
  if (def.emissive || def.flashing || def.dynamicSolid) return false
  return true
}

export function isProceduralWallBlockDef(def) {
  if (!isWritableWallBlockDef(def)) return false
  return Boolean(def.proceduralWall)
}

export function pickOminousWallMessage(biome, randFn) {
  const shared = Registry.getWallTextConfig().shared || ['NO EXIT']
  const biomeMsgs = Registry.getBiomeDef(biome)?.wallText?.messages
  const totalLen = shared.length + (Array.isArray(biomeMsgs) ? biomeMsgs.length : 0)
  if (totalLen <= 0) return t('form.ui.wall_text.shared.0', null, 'NO EXIT')
  const pickIdx = Math.floor(randFn() * totalLen)
  let raw
  if (pickIdx < shared.length) {
    raw = t(`form.ui.wall_text.shared.${pickIdx}`, null, shared[pickIdx])
  } else {
    const bIdx = pickIdx - shared.length
    raw = t(`form.ui.wall_text.biome.${biome}.${bIdx}`, null, biomeMsgs[bIdx])
  }
  return String(raw || 'NO EXIT').replace(/’/g, "'")
}

function makeRng(seed) {
  let s = (seed >>> 0) || 1
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashWallTextKey(str, seed = 0) {
  let h = (seed ^ 2166136261) >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

function stampDisc(alphaBuf, width, height, cx, cy, r, strength) {
  const minX = Math.max(0, Math.floor(cx - r - 1))
  const maxX = Math.min(width - 1, Math.ceil(cx + r + 1))
  const minY = Math.max(0, Math.floor(cy - r - 1))
  const maxY = Math.min(height - 1, Math.ceil(cy + r + 1))
  const invR = 1 / Math.max(0.25, r)
  for (let py = minY; py <= maxY; py++) {
    const dy = py - cy
    const rowOff = py * width
    for (let px = minX; px <= maxX; px++) {
      const dx = px - cx
      const dist = Math.hypot(dx, dy)
      if (dist > r) continue
      const falloff = Math.min(1, (r - dist) * invR * 1.45)
      const val = Math.min(255, Math.round(falloff * strength * 255))
      const idx = rowOff + px
      if (val > alphaBuf[idx]) alphaBuf[idx] = val
    }
  }
}

function drawJaggedStroke(alphaBuf, width, height, x0, y0, x1, y1, radius, strength, rand) {
  const dist = Math.hypot(x1 - x0, y1 - y0)
  if (dist < 0.01) {
    stampDisc(alphaBuf, width, height, x0, y0, radius, strength)
    return
  }
  const segLen = Math.max(3.5, radius * 1.6)
  const subSteps = Math.max(1, Math.ceil(dist / segLen))
  const nx = -(y1 - y0) / dist
  const ny = (x1 - x0) / dist
  let px = x0
  let py = y0
  for (let s = 1; s <= subSteps; s++) {
    const t = s / subSteps
    const wobble = s < subSteps ? (rand() - 0.5) * radius * 1.05 : (rand() - 0.5) * radius * 0.45
    const qx = x0 + (x1 - x0) * t + nx * wobble
    const qy = y0 + (y1 - y0) * t + ny * wobble
    const segDist = Math.hypot(qx - px, qy - py)
    const dots = Math.max(1, Math.ceil(segDist / Math.max(0.65, radius * 0.42)))
    for (let d = 0; d <= dots; d++) {
      const dt = d / dots
      const rJitter = radius * (0.78 + rand() * 0.42)
      stampDisc(alphaBuf, width, height, px + (qx - px) * dt, py + (qy - py) * dt, rJitter, strength)
    }
    px = qx
    py = qy
  }
}

function wrapScribbleLines(text, maxCharsPerLine, maxLines) {
  const clean = String(text || '').replace(/\r/g, '').trim()
  if (!clean) return []
  const explicitLines = clean.split('\n')
  const out = []

  for (const rawLine of explicitLines) {
    const words = rawLine.trim().split(/\s+/).filter(Boolean)
    if (words.length === 0) continue
    let cur = ''
    for (let w = 0; w < words.length; w++) {
      let word = words[w]
      while (word.length > maxCharsPerLine) {
        if (cur) {
          out.push(cur)
          cur = ''
        }
        out.push(word.slice(0, maxCharsPerLine))
        word = word.slice(maxCharsPerLine)
      }
      if (!cur) {
        cur = word
      } else if (cur.length + 1 + word.length <= maxCharsPerLine) {
        cur += ' ' + word
      } else {
        out.push(cur)
        cur = word
      }
    }
    if (cur) out.push(cur)
  }

  return out.slice(0, maxLines)
}

export function encodeDrawingGrid(grid, w = 24, h = 24) {
  const numBytes = Math.ceil((w * h) / 8)
  const bytes = new Uint8Array(numBytes)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (grid[y * w + x]) {
        const idx = y * w + x
        bytes[idx >> 3] |= (1 << (idx & 7))
      }
    }
  }
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return `draw:${w}x${h}:${hex}`
}

export function decodeDrawingGrid(str, defaultW = 24, defaultH = 24) {
  if (!str || typeof str !== 'string' || !str.startsWith('draw:')) {
    return { w: defaultW, h: defaultH, grid: new Uint8Array(defaultW * defaultH) }
  }
  const parts = str.split(':')
  let w = defaultW
  let h = defaultH
  let hex = parts[2] || ''
  if (parts[1] && parts[1].includes('x')) {
    const dims = parts[1].split('x')
    w = parseInt(dims[0], 10) || defaultW
    h = parseInt(dims[1], 10) || defaultH
  }
  const grid = new Uint8Array(w * h)
  const numBytes = Math.ceil((w * h) / 8)
  for (let i = 0; i < numBytes; i++) {
    const byteVal = parseInt(hex.slice(i * 2, i * 2 + 2) || '0', 16)
    if (Number.isNaN(byteVal)) continue
    for (let b = 0; b < 8; b++) {
      const idx = (i << 3) + b
      if (idx < w * h && (byteVal & (1 << b)) !== 0) {
        grid[idx] = 1
      }
    }
  }
  return { w, h, grid }
}

export function sanitizeWallTextInput(rawText, font = 'scribble') {
  const str = String(rawText || '')
  if (font === 'draw' || str.startsWith('draw:')) {
    return str.slice(0, 256)
  }
  const maxChars = font === 'bubble' ? 20 : 64
  return str
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .slice(0, maxChars)
}

export function chooseWallSpanForText(text, font = 'scribble') {
  if (font === 'draw' || String(text || '').startsWith('draw:')) return 1
  const len = sanitizeWallTextInput(text, font).trim().length
  if (font === 'bubble') {
    if (len <= 4) return 1
    if (len <= 8) return 2
    if (len <= 14) return 3
    return 4
  }
  if (len <= 6) return 1
  if (len <= 14) return 2
  if (len <= 24) return 3
  return 4
}

export function buildWallGlyphMetrics(texEntry, fontId = 'scribble') {
  if (!texEntry || !texEntry.pixels || texEntry.width < 16 || texEntry.height < 16 || texEntry.isMissing) {
    return null
  }
  const texW = texEntry.width
  const texH = texEntry.height
  const pixels = texEntry.pixels
  const cellW = Math.max(1, Math.floor(texW / 16))
  const cellH = Math.max(1, Math.floor(texH / 16))
  const sumThreshold = Math.max(110, Math.round(220 * (cellH / 32)))
  const minCoreRatio = fontId === 'bubble' ? 0.28 : 0.20
  const padU = cellW >= 4 ? 0.5 / texW : 0
  const padV = cellH >= 4 ? 0.5 / texH : 0
  const glyphs = new Array(256)

  for (let code = 0; code < 256; code++) {
    const col = code & 15
    const row = code >> 4
    const gx = col * cellW
    const gy = row * cellH
    let anyMinCol = cellW
    let anyMaxCol = -1
    let coreMinCol = cellW
    let coreMaxCol = -1

    for (let cx = 0; cx < cellW; cx++) {
      const px = gx + cx
      let maxColA = 0
      let sumColA = 0
      for (let cy = 0; cy < cellH; cy++) {
        const a = pixels[((gy + cy) * texW + px) * 4 + 3]
        if (a > maxColA) maxColA = a
        sumColA += a
      }
      if (maxColA >= 16) {
        if (cx < anyMinCol) anyMinCol = cx
        if (cx > anyMaxCol) anyMaxCol = cx
      }
      if (maxColA >= 100 && sumColA >= sumThreshold) {
        if (cx < coreMinCol) coreMinCol = cx
        if (cx > coreMaxCol) coreMaxCol = cx
      }
    }

    if (anyMaxCol < anyMinCol || code === 32) {
      glyphs[code] = {
        code,
        isEmpty: true,
        coreRatio: fontId === 'bubble' ? 0.44 : 0.40,
        coreCenterOffset: 0,
        u0: 0,
        v0: 0,
        u1: 0,
        v1: 0,
      }
    } else {
      const useCore = coreMaxCol >= coreMinCol
      const cMin = useCore ? coreMinCol : anyMinCol
      const cMax = useCore ? coreMaxCol : anyMaxCol
      const coreSpan = cMax - cMin + 1
      const coreRatio = Math.max(minCoreRatio, Math.min(1.0, coreSpan / cellW))
      const coreCenterOffset = ((cMin + cMax + 1) * 0.5) / cellW - 0.5
      glyphs[code] = {
        code,
        isEmpty: false,
        coreRatio,
        coreCenterOffset,
        u0: gx / texW + padU,
        v0: gy / texH + padV,
        u1: (gx + cellW) / texW - padU,
        v1: (gy + cellH) / texH - padV,
      }
    }
  }

  return {
    fontId,
    texture: texEntry.texture || null,
    width: texW,
    height: texH,
    cellW,
    cellH,
    buildVersion: texEntry.buildVersion || 1,
    glyphs,
  }
}

function resolveWallGlyph(fontSheet, ch) {
  const glyphs = fontSheet.glyphs
  const code = mapCharToAsciiCell(ch)
  let gm = glyphs[code]
  if (gm && !gm.isEmpty) return gm
  const upper = ch.toUpperCase()
  if (upper !== ch) {
    const upperCode = mapCharToAsciiCell(upper)
    gm = glyphs[upperCode]
    if (gm && !gm.isEmpty) return gm
  }
  const qm = glyphs[63]
  return qm && !qm.isEmpty ? qm : null
}

// Clips a 2D polygon ([ [nx, ny, u, v], ... ]) against nx >= clipVal or similar half-plane.
function clipPolyEdge(poly, axis, cmpSign, bound) {
  const len = poly.length
  if (len === 0) return poly
  const out = []
  let prev = poly[len - 1]
  let prevInside = cmpSign > 0 ? prev[axis] >= bound : prev[axis] <= bound

  for (let i = 0; i < len; i++) {
    const cur = poly[i]
    const curInside = cmpSign > 0 ? cur[axis] >= bound : cur[axis] <= bound
    if (curInside !== prevInside) {
      const denom = cur[axis] - prev[axis]
      const t = Math.abs(denom) > 1e-8 ? (bound - prev[axis]) / denom : 0
      const clampedT = t < 0 ? 0 : t > 1 ? 1 : t
      out.push([
        prev[0] + (cur[0] - prev[0]) * clampedT,
        prev[1] + (cur[1] - prev[1]) * clampedT,
        prev[2] + (cur[2] - prev[2]) * clampedT,
        prev[3] + (cur[3] - prev[3]) * clampedT,
      ])
    }
    if (curInside) {
      out.push(cur)
    }
    prev = cur
    prevInside = curInside
  }
  return out
}

// Clips a quad of 4 [nx, ny, u, v] vertices against [xMin, xMax] x [yMin, yMax].
export function clipWallQuadToBox(corners, xMin, xMax, yMin = 0, yMax = 1) {
  let poly = corners
  poly = clipPolyEdge(poly, 0, 1, xMin)
  if (poly.length < 3) return null
  poly = clipPolyEdge(poly, 0, -1, xMax)
  if (poly.length < 3) return null
  poly = clipPolyEdge(poly, 1, 1, yMin)
  if (poly.length < 3) return null
  poly = clipPolyEdge(poly, 1, -1, yMax)
  if (poly.length < 3) return null
  return poly
}

// Builds normalized [0..segCount] x [0..1] character quads using scribble/bubble glyph metrics.
export function buildWallTextQuads(text, fontId, seed = 0, segCount = 1, fontSheet = null) {
  if (!fontSheet || !fontSheet.glyphs) return []
  const isBubble = fontId === 'bubble'
  const cleaned = sanitizeWallTextInput(text, isBubble ? 'bubble' : 'scribble').trim()
  if (!cleaned) return []

  const TILE_PX = 96
  const segs = Math.max(1, Math.min(4, Math.floor(segCount) || 1))
  const width = segs * TILE_PX
  const height = TILE_PX
  const rand = makeRng(hashWallTextKey(text, seed))

  let lines
  if (isBubble) {
    const singleCap = Math.max(4, Math.floor((width - 16) / 20))
    if (cleaned.length <= singleCap) {
      lines = [cleaned]
    } else {
      const twoCap = Math.max(5, Math.floor((width - 16) / 13))
      lines = wrapScribbleLines(cleaned, twoCap, 2)
    }
    if (lines.length === 0) lines = [cleaned.slice(0, singleCap)]
  } else {
    const singleCap = Math.max(5, Math.floor((width - 14) / 14))
    if (cleaned.length <= singleCap) {
      lines = [cleaned]
    } else {
      const twoCap = Math.max(7, Math.floor((width - 14) / 10))
      if (cleaned.length <= twoCap * 2) {
        lines = wrapScribbleLines(cleaned, twoCap, 2)
      } else {
        const threeCap = Math.max(9, Math.floor((width - 14) / 7.5))
        lines = wrapScribbleLines(cleaned, threeCap, 3)
      }
    }
    if (lines.length === 0) lines = [cleaned.slice(0, singleCap)]
  }

  const padX = Math.round(width * 0.05) + (isBubble ? 5 : 4)
  const padY = 8
  const availW = Math.max(16, width - padX * 2)
  const availH = Math.max(16, height - padY * 2)
  const lineCount = lines.length

  const gapRatio = isBubble ? 0.07 : 0.09
  const spaceRatio = isBubble ? 0.44 : 0.40
  let maxLineUnits = 1
  for (let li = 0; li < lineCount; li++) {
    const line = lines[li]
    let lineUnits = 0
    for (let ci = 0; ci < line.length; ci++) {
      const ch = line[ci]
      if (ch === ' ') {
        lineUnits += spaceRatio
      } else {
        const gm = resolveWallGlyph(fontSheet, ch)
        lineUnits += (gm ? gm.coreRatio : 0.55) + gapRatio
      }
    }
    if (lineUnits > maxLineUnits) maxLineUnits = lineUnits
  }

  const maxSizeByHeight = isBubble
    ? (lineCount === 1 ? availH * 0.86 : availH / (lineCount * 0.96))
    : (lineCount === 1 ? availH * 0.78 : availH / (lineCount * 1.02))
  const charSizeByWidth = availW / Math.max(1, maxLineUnits * 1.06)
  const minSize = isBubble ? 18 : 15
  const charSize = Math.max(minSize, Math.min(maxSizeByHeight, charSizeByWidth))

  const lineStep = charSize * (isBubble ? 0.94 : 0.92)
  const totalBlockH = (lineCount - 1) * lineStep + charSize
  const startY = padY + (availH - totalBlockH) * 0.5 + (isBubble ? 0 : (rand() - 0.5) * 4)
  const globalTilt = isBubble ? 0 : (rand() - 0.5) * 0.055

  const quads = []
  for (let li = 0; li < lineCount; li++) {
    const line = lines[li]
    const glyphsInLine = []
    let penX = 0

    for (let ci = 0; ci < line.length; ci++) {
      const ch = line[ci]
      if (ch === ' ') {
        penX += charSize * spaceRatio * (isBubble ? 1.0 : (0.78 + rand() * 0.34))
        continue
      }
      const gm = resolveWallGlyph(fontSheet, ch)
      if (!gm) {
        penX += charSize * spaceRatio
        continue
      }

      const cScaleX = charSize * (isBubble ? (0.94 + rand() * 0.16) : (0.86 + rand() * 0.28))
      const cScaleY = charSize * (isBubble ? (0.94 + rand() * 0.14) : (0.88 + rand() * 0.26))
      const cAngle = isBubble
        ? (rand() - 0.5) * 0.16 + (ci % 2 === 0 ? 0.04 : -0.04)
        : (rand() - 0.5) * 0.32
      const offY = isBubble
        ? Math.sin(ci * 1.8 + li * 2.2) * (charSize * 0.05)
        : (rand() - 0.5) * (charSize * 0.13)
      const advMult = isBubble ? (0.92 + rand() * 0.12) : (0.88 + rand() * 0.22)
      const advW = cScaleX * (gm.coreRatio + gapRatio) * advMult
      const cRelCenterX = penX + advW * 0.5 - gm.coreCenterOffset * cScaleX

      glyphsInLine.push({
        gm,
        cScaleX,
        cScaleY,
        cAngle,
        offY,
        cRelCenterX,
      })
      penX += advW
    }

    if (glyphsInLine.length === 0) continue

    const jitterX = isBubble ? 0 : (rand() - 0.5) * 5
    const lineStartX = Math.max(
      padX * 0.5,
      Math.min(width - padX * 0.5 - penX, (width - penX) * 0.5 + jitterX)
    )
    const baseLineY = startY + li * lineStep

    for (let gi = 0; gi < glyphsInLine.length; gi++) {
      const item = glyphsInLine[gi]
      const gm = item.gm
      const cCenterX = lineStartX + item.cRelCenterX
      const cCenterY = baseLineY + (cCenterX - width * 0.5) * globalTilt + item.offY + charSize * 0.5
      const cosA = Math.cos(item.cAngle)
      const sinA = Math.sin(item.cAngle)
      const hx = item.cScaleX * 0.5
      const hy = item.cScaleY * 0.5

      // Corners ordered CCW looking at wall front (BL, BR, TR, TL)
      const blX = (cCenterX + (-hx) * cosA - hy * sinA) / TILE_PX
      const blY = (cCenterY + (-hx) * sinA + hy * cosA) / TILE_PX
      const brX = (cCenterX + hx * cosA - hy * sinA) / TILE_PX
      const brY = (cCenterY + hx * sinA + hy * cosA) / TILE_PX
      const trX = (cCenterX + hx * cosA - (-hy) * sinA) / TILE_PX
      const trY = (cCenterY + hx * sinA + (-hy) * cosA) / TILE_PX
      const tlX = (cCenterX + (-hx) * cosA - (-hy) * sinA) / TILE_PX
      const tlY = (cCenterY + (-hx) * sinA + (-hy) * cosA) / TILE_PX

      quads.push([
        [blX, blY, gm.u0, gm.v1],
        [brX, brY, gm.u1, gm.v1],
        [trX, trY, gm.u1, gm.v0],
        [tlX, tlY, gm.u0, gm.v0],
      ])
    }
  }

  return quads
}

export function rasterizeDrawingTexture(encoded, seed = 0, segCount = 1) {
  const TILE_PX = 96
  const width = Math.max(1, Math.min(4, Math.floor(segCount) || 1)) * TILE_PX
  const height = TILE_PX
  const alphaBuf = new Uint8Array(width * height)
  const rand = makeRng(hashWallTextKey(encoded, seed))

  const { w, h, grid } = decodeDrawingGrid(encoded, 24, 24)

  const padX = 12
  const padY = 12
  const activeW = TILE_PX - padX * 2 // 72px
  const activeH = height - padY * 2   // 72px
  const cellW = activeW / w
  const cellH = activeH / h
  const brushRad = Math.max(1.8, Math.min(cellW, cellH) * 0.68)

  for (let gy = 0; gy < h; gy++) {
    for (let gx = 0; gx < w; gx++) {
      if (!grid[gy * w + gx]) continue
      const cx0 = padX + (gx + 0.5) * cellW
      const cy0 = padY + (gy + 0.5) * cellH

      stampDisc(alphaBuf, width, height, cx0, cy0, brushRad, 0.95)

      // Bridge right
      if (gx + 1 < w && grid[gy * w + gx + 1]) {
        const cx1 = padX + (gx + 1.5) * cellW
        drawJaggedStroke(alphaBuf, width, height, cx0, cy0, cx1, cy0, brushRad * 0.88, 0.92, rand)
      }
      // Bridge down
      if (gy + 1 < h && grid[(gy + 1) * w + gx]) {
        const cy1 = padY + (gy + 1.5) * cellH
        drawJaggedStroke(alphaBuf, width, height, cx0, cy0, cx0, cy1, brushRad * 0.88, 0.92, rand)
      }
      // Bridge diagonal bottom-right if corners aren't filled
      if (gx + 1 < w && gy + 1 < h && grid[(gy + 1) * w + gx + 1] && (!grid[gy * w + gx + 1] || !grid[(gy + 1) * w + gx])) {
        const cx1 = padX + (gx + 1.5) * cellW
        const cy1 = padY + (gy + 1.5) * cellH
        drawJaggedStroke(alphaBuf, width, height, cx0, cy0, cx1, cy1, brushRad * 0.82, 0.88, rand)
      }
    }
  }

  // Fine paint grain
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < alphaBuf.length; i++) {
    const a = alphaBuf[i]
    if (a === 0) continue
    const grain = 224 + Math.floor(rand() * 31)
    const o = i * 4
    rgba[o] = grain
    rgba[o + 1] = grain
    rgba[o + 2] = grain
    rgba[o + 3] = a
  }

  return { width, height, data: rgba }
}

const vsWallText = `
  attribute vec3 aPosition;
  attribute vec2 aTexCoord;
  attribute vec3 aColor;

  uniform mat4 uProjection;
  uniform mat4 uView;

  varying vec2 vTexCoord;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying float vFogDepth;

  void main() {
    vTexCoord = aTexCoord;
    vColor = aColor;
    vWorldPos = aPosition;
    vec4 viewPos = uView * vec4(aPosition, 1.0);
    vFogDepth = -viewPos.z;
    gl_Position = uProjection * viewPos;
  }
`

const fsWallText = `
  precision mediump float;

  varying vec2 vTexCoord;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying float vFogDepth;

  uniform sampler2D uTexture;
  uniform vec3 uInkColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;

  void main() {
    vec4 tex = texture2D(uTexture, vTexCoord);
    if (tex.a < 0.08) discard;

    vec3 finalColor = tex.rgb * uInkColor * vColor;

    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float distSq = dot(toFrag, toFrag);
      if (distSq < 1156.0) {
        float invDist = inversesqrt(max(distSq, 0.000001));
        float spotDot = dot(toFrag * invDist, uFlashlightDir);
        if (spotDot > 0.79) {
          float dist = distSq * invDist;
          float cone = smoothstep(0.79, 0.96, spotDot);
          float atten = clamp(1.0 - dist * 0.029411765, 0.0, 1.0);
          atten = atten * atten;
          vec3 beam = cone * atten * vec3(1.15, 1.08, 0.92);
          finalColor += tex.rgb * uInkColor * beam;
        }
      }
    }

    if (uPosterize > 0.5) {
      finalColor = floor(finalColor * 24.0 + 0.5) / 24.0;
    }

    float fogFactor = clamp((uFogFar - vFogDepth) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
    finalColor = mix(uFogColor, finalColor, fogFactor);
    gl_FragColor = vec4(finalColor, tex.a);
  }
`

export class WallTextRenderer {
  constructor(gl, evaluateWorldLightAtFn = null, evaluateWorldLightIntoFn = null, atlas = null) {
    this.gl = gl
    this.evaluateWorldLightAt = evaluateWorldLightAtFn
    this.evaluateWorldLightInto = evaluateWorldLightIntoFn
    this.atlas = atlas
    this.program = createProgram(gl, vsWallText, fsWallText)

    this.aPos = gl.getAttribLocation(this.program, 'aPosition')
    this.aUV = gl.getAttribLocation(this.program, 'aTexCoord')
    this.aColor = gl.getAttribLocation(this.program, 'aColor')

    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uView = gl.getUniformLocation(this.program, 'uView')
    this.uTexture = gl.getUniformLocation(this.program, 'uTexture')
    this.uInkColor = gl.getUniformLocation(this.program, 'uInkColor')
    this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
    this.uFogNear = gl.getUniformLocation(this.program, 'uFogNear')
    this.uFogFar = gl.getUniformLocation(this.program, 'uFogFar')
    this.uPosterize = gl.getUniformLocation(this.program, 'uPosterize')
    this.uFlashlightPos = gl.getUniformLocation(this.program, 'uFlashlightPos')
    this.uFlashlightDir = gl.getUniformLocation(this.program, 'uFlashlightDir')
    this.uFlashlightOn = gl.getUniformLocation(this.program, 'uFlashlightOn')

    this.vbo = gl.createBuffer()
    this.ebo = gl.createBuffer()
    this.texCache = new Map()
    this.maxTexCache = 96
    this._fontSheets = { scribble: null, bubble: null }
    this._layoutCache = new Map()
    this.maxLayoutCache = 256
    this._groups = new Map()
    this._groupPool = []
    this._vertScratch = new Float32Array(256 * 4 * 8)
    this._idxScratch = new Uint16Array(256 * 6)
    this._vboCapBytes = this._vertScratch.byteLength
    this._eboCapBytes = this._idxScratch.byteLength
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, this._vboCapBytes, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._eboCapBytes, gl.DYNAMIC_DRAW)
    this._lightColorScratch = [0, 0, 0]
    this._frameCounter = 0
  }

  _getWallFontSheet(fontId) {
    const key = fontId === 'bubble' ? 'bubble' : 'scribble'
    const filename = key === 'bubble' ? 'wall_bubble.png' : 'wall_scribble.png'
    const texEntry = this.atlas?.loadUiTexture?.(filename, { filter: this.gl.LINEAR })
    if (!texEntry || texEntry.isMissing || !texEntry.texture) return null
    const cached = this._fontSheets[key]
    const ver = texEntry.buildVersion || 1
    if (cached && cached.buildVersion === ver && cached.texture === texEntry.texture) {
      return cached
    }
    const built = buildWallGlyphMetrics(texEntry, key)
    if (built) {
      this._fontSheets[key] = built
      this._layoutCache.clear()
    }
    return built
  }

  _getMessageLayout(entry, fontSheet) {
    const font = entry.font === 'bubble' ? 'bubble' : 'scribble'
    const segCount = Math.max(1, Math.min(4, Math.floor(entry.segCount) || 1))
    const key = `${font}|${fontSheet.buildVersion || 1}|${entry.text}|${entry.seed || 0}|${segCount}`
    let quads = this._layoutCache.get(key)
    if (quads) {
      this._layoutCache.delete(key)
      this._layoutCache.set(key, quads)
      return quads
    }
    quads = buildWallTextQuads(entry.text, font, entry.seed || 0, segCount, fontSheet)
    if (this._layoutCache.size >= this.maxLayoutCache) {
      const oldest = this._layoutCache.keys().next().value
      this._layoutCache.delete(oldest)
    }
    this._layoutCache.set(key, quads)
    return quads
  }

  getTextureForEntry(entry, allowCreate = true) {
    const key = `draw|${entry.text}|${entry.seed || 0}|${entry.segCount || 1}`
    const cached = this.texCache.get(key)
    if (cached) {
      this.texCache.delete(key)
      this.texCache.set(key, cached)
      return cached
    }
    if (!allowCreate) return null

    const gl = this.gl
    const { width, height, data } = rasterizeDrawingTexture(entry.text, entry.seed || 0, entry.segCount || 1)
    const tex = createTexture2D(gl, width, height, data, { filter: gl.LINEAR })

    if (this.texCache.size >= this.maxTexCache) {
      const oldestKey = this.texCache.keys().next().value
      const oldest = this.texCache.get(oldestKey)
      this.texCache.delete(oldestKey)
      if (oldest?.texture) gl.deleteTexture(oldest.texture)
    }

    const record = { texture: tex, width, height }
    this.texCache.set(key, record)
    return record
  }

  clearAssetCaches() {
    const gl = this.gl
    for (const rec of this.texCache.values()) {
      if (rec?.texture) gl.deleteTexture(rec.texture)
    }
    this.texCache.clear()
    this._fontSheets.scribble = null
    this._fontSheets.bubble = null
    this._layoutCache.clear()
  }

  _ensureScratchCapacity(needVertFloats, needIndices) {
    if (this._vertScratch.length < needVertFloats) {
      this._vertScratch = new Float32Array(Math.max(needVertFloats, this._vertScratch.length * 2))
    }
    if (this._idxScratch.length < needIndices) {
      this._idxScratch = new Uint16Array(Math.max(needIndices, this._idxScratch.length * 2))
    }
  }

  _flushGroupDraw(vOff, iOff) {
    if (vOff === 0 || iOff === 0) return
    const gl = this.gl
    const stride = 8 * Float32Array.BYTES_PER_ELEMENT
    const vView = this._vertScratch.subarray(0, vOff)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    if (vView.byteLength > this._vboCapBytes) {
      this._vboCapBytes = Math.max(vView.byteLength, this._vertScratch.byteLength)
      gl.bufferData(gl.ARRAY_BUFFER, this._vboCapBytes, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vView)
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
    gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
    gl.vertexAttribPointer(this.aColor, 3, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)

    const iView = this._idxScratch.subarray(0, iOff)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo)
    if (iView.byteLength > this._eboCapBytes) {
      this._eboCapBytes = Math.max(iView.byteLength, this._idxScratch.byteLength)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._eboCapBytes, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, iView)
    gl.drawElements(gl.TRIANGLES, iOff, gl.UNSIGNED_SHORT, 0)
  }

  render(world, projection, view, settings, frustumPlanes, flashlight, ambientColor, fogColor, elapsedTime, cameraPos = null, skyColor = null) {
    if (!world || !world.wallTexts || world.wallTexts.size === 0) return
    const gl = this.gl
    const camPos = extractCameraPos(view, cameraPos, flashlight)

    const entDistMult = Math.max(0.5, Math.min(1.0, Number(settings?.entityDistance) || 1.0))
    const maxDist = Math.max(20, ((settings?.renderDistance ?? 6) * 16 * entDistMult) + 12)
    const maxDistSq = maxDist * maxDist

    // Group visible entries by (font + inkId) for glyph sheets, or (drawKey + inkId) for doodles
    const groups = this._groups
    for (const grp of groups.values()) {
      grp.items.length = 0
      this._groupPool.push(grp)
    }
    groups.clear()

    const collectEntry = (entry) => {
      if (!entry || !entry.text) return
      const fInfo = WALL_FACE_DATA[entry.face]
      if (!fInfo) return

      const dx = entry.x + 0.5 - camPos[0]
      const dy = entry.y + 0.5 - camPos[1]
      const dz = entry.z + 0.5 - camPos[2]
      if (dx * dx + dy * dy + dz * dz > maxDistSq) return

      // Backface & frustum check relative to camera position BEFORE world voxel lookups
      const dotFront =
        (camPos[0] - (entry.x + 0.5 + fInfo.nx * 0.5)) * fInfo.nx +
        (camPos[1] - (entry.y + 0.5 + fInfo.ny * 0.5)) * fInfo.ny +
        (camPos[2] - (entry.z + 0.5 + fInfo.nz * 0.5)) * fInfo.nz
      if (dotFront <= -0.15) return

      if (frustumPlanes && !isBoxInFrustum(frustumPlanes, entry.x - 0.1, entry.y - 0.1, entry.z - 0.1, entry.x + 1.1, entry.y + 1.1, entry.z + 1.1)) {
        return
      }

      // Check chunk loaded + block still solid + front air voxel unobstructed
      const blockId = world.getBlock(entry.x, entry.y, entry.z)
      const blockDef = Registry.getBlock(blockId)
      if (!isWritableWallBlockDef(blockDef)) return

      const ax = entry.x + fInfo.nx
      const ay = entry.y + fInfo.ny
      const az = entry.z + fInfo.nz
      if (world.isSolid(ax, ay, az)) return

      const rawFont = entry.font || 'scribble'
      const isDraw = rawFont === 'draw' || String(entry.text).startsWith('draw:')
      const font = isDraw ? 'draw' : (rawFont === 'bubble' ? 'bubble' : 'scribble')
      const inkId = WALL_TEXT_INK_MAP[entry.ink] ? entry.ink : 'charcoal'

      let gk
      if (isDraw) {
        gk = entry._gk
        if (!gk) {
          gk = `draw|${entry.text}|${entry.seed || 0}|${entry.segCount || 1}|${inkId}`
          entry._gk = gk
        }
      } else {
        gk = `${font}|${inkId}`
      }

      let group = groups.get(gk)
      if (!group) {
        group = this._groupPool.pop() || { isDraw: false, font: 'scribble', entry: null, inkColor: null, items: [] }
        group.isDraw = isDraw
        group.font = font
        group.entry = entry
        group.inkColor = WALL_TEXT_INK_MAP[inkId]
        groups.set(gk, group)
      }
      group.items.push(entry)
    }

    if (world.wallTextsByChunk && world.wallTextsByChunk.size > 0) {
      const minCx = Math.floor((camPos[0] - maxDist) / 16)
      const maxCx = Math.floor((camPos[0] + maxDist) / 16)
      const minCz = Math.floor((camPos[2] - maxDist) / 16)
      const maxCz = Math.floor((camPos[2] + maxDist) / 16)
      const chunkMaxDistSq = (maxDist + 14) * (maxDist + 14)
      for (let cz = minCz; cz <= maxCz; cz++) {
        const cMinZ = cz * 16
        const cdz = cMinZ + 8 - camPos[2]
        for (let cx = minCx; cx <= maxCx; cx++) {
          const set = world.wallTextsByChunk.get(wallChunkKeyInt(cx, cz))
          if (!set || set.size === 0) continue
          const cMinX = cx * 16
          const cdx = cMinX + 8 - camPos[0]
          if (cdx * cdx + cdz * cdz > chunkMaxDistSq) continue
          if (frustumPlanes) {
            const chunk = world.getChunk?.(cx, cz)
            const cMinY = chunk?.minY ?? -1
            const cMaxY = chunk?.maxY ?? 128
            if (!isBoxInFrustum(frustumPlanes, cMinX - 0.5, cMinY - 0.5, cMinZ - 0.5, cMinX + 16.5, cMaxY + 0.5, cMinZ + 16.5)) {
              continue
            }
          }
          for (const fk of set) {
            collectEntry(world.wallTexts.get(fk))
          }
        }
      }
    } else {
      for (const entry of world.wallTexts.values()) {
        collectEntry(entry)
      }
    }

    if (groups.size === 0) return

    const far = Math.max(24, (settings?.renderDistance ?? 6) * 16 - 2)
    const near = Math.max(10, far - 34)
    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = skyColor || amb
    const skyDr = Math.max(0, sky[0] - amb[0])
    const skyDg = Math.max(0, sky[1] - amb[1])
    const skyDb = Math.max(0, sky[2] - amb[2])
    const fc = fogColor || [0.02, 0.022, 0.025]

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
    gl.uniform1f(this.uFogNear, near)
    gl.uniform1f(this.uFogFar, far)
    gl.uniform1f(this.uPosterize, settings?.retroShader ? 1.0 : 0.0)
    setFlashlightUniforms(gl, this, flashlight)
    gl.uniform1i(this.uTexture, 0)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(-1.0, -1.0)
    gl.depthMask(false)

    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aColor)

    gl.activeTexture(gl.TEXTURE0)
    const lightScratch = this._lightColorScratch
    const frameId = (this._frameCounter = (this._frameCounter + 1) & 0x7fffffff)
    const isFrantic = Registry.isFranticLightsDimension(world.dimension)

    const sampleEntryLight = (e, fInfo, idx) => {
      let lr0 = e._lr0
      let lg0 = e._lg0
      let lb0 = e._lb0
      let skyW = e._sky
      if (lr0 === undefined || skyW === undefined || ((frameId + idx) & 3) === 0 || isFrantic) {
        const ax = e.x + fInfo.nx
        const ay = e.y + fInfo.ny
        const az = e.z + fInfo.nz
        lr0 = 0; lg0 = 0; lb0 = 0
        if (this.evaluateWorldLightInto) {
          this.evaluateWorldLightInto(world, ax + 0.5, ay - 0.5, az + 0.5, elapsedTime, lightScratch)
          lr0 = lightScratch[0]
          lg0 = lightScratch[1]
          lb0 = lightScratch[2]
        } else if (this.evaluateWorldLightAt) {
          const light = this.evaluateWorldLightAt(world, ax + 0.5, ay - 0.5, az + 0.5, elapsedTime, false)
          if (light?.color) {
            lr0 = light.color[0]
            lg0 = light.color[1]
            lb0 = light.color[2]
          }
        }
        skyW = evaluateWorldSkyLightAt(world, ax + 0.5, ay - 0.5, az + 0.5)
        e._lr0 = lr0
        e._lg0 = lg0
        e._lb0 = lb0
        e._sky = skyW
      }
      const effAmbR = amb[0] + skyDr * skyW
      const effAmbG = amb[1] + skyDg * skyW
      const effAmbB = amb[2] + skyDb * skyW
      return [
        Math.min(1.5, (effAmbR + lr0) * fInfo.shade),
        Math.min(1.5, (effAmbG + lg0) * fInfo.shade),
        Math.min(1.5, (effAmbB + lb0) * fInfo.shade),
      ]
    }

    let newTexturesBuilt = 0
    for (const group of groups.values()) {
      const items = group.items
      if (items.length === 0) continue

      if (group.isDraw) {
        const texKey = `draw|${group.entry.text}|${group.entry.seed || 0}|${group.entry.segCount || 1}`
        const isCached = this.texCache.has(texKey)
        const texRec = this.getTextureForEntry(group.entry, isCached || newTexturesBuilt < 1)
        if (!texRec) continue
        if (!isCached) newTexturesBuilt++

        this._ensureScratchCapacity(items.length * 32, items.length * 6)
        const verts = this._vertScratch
        const indices = this._idxScratch
        let vOff = 0
        let iOff = 0

        for (let idx = 0; idx < items.length; idx++) {
          const e = items[idx]
          const fInfo = WALL_FACE_DATA[e.face]
          const [lr, lg, lb] = sampleEntryLight(e, fInfo, idx)
          const segCount = Math.max(1, e.segCount || 1)
          const segIdx = Math.max(0, Math.min(segCount - 1, e.segIdx || 0))
          const u0 = segIdx / segCount
          const u1 = (segIdx + 1) / segCount

          const baseV = (vOff / 8) | 0
          const corners = fInfo.corners
          verts[vOff++] = e.x + corners[0][0]; verts[vOff++] = e.y + corners[0][1]; verts[vOff++] = e.z + corners[0][2]
          verts[vOff++] = u0; verts[vOff++] = 1.0; verts[vOff++] = lr; verts[vOff++] = lg; verts[vOff++] = lb
          verts[vOff++] = e.x + corners[1][0]; verts[vOff++] = e.y + corners[1][1]; verts[vOff++] = e.z + corners[1][2]
          verts[vOff++] = u1; verts[vOff++] = 1.0; verts[vOff++] = lr; verts[vOff++] = lg; verts[vOff++] = lb
          verts[vOff++] = e.x + corners[2][0]; verts[vOff++] = e.y + corners[2][1]; verts[vOff++] = e.z + corners[2][2]
          verts[vOff++] = u1; verts[vOff++] = 0.0; verts[vOff++] = lr; verts[vOff++] = lg; verts[vOff++] = lb
          verts[vOff++] = e.x + corners[3][0]; verts[vOff++] = e.y + corners[3][1]; verts[vOff++] = e.z + corners[3][2]
          verts[vOff++] = u0; verts[vOff++] = 0.0; verts[vOff++] = lr; verts[vOff++] = lg; verts[vOff++] = lb

          indices[iOff++] = baseV
          indices[iOff++] = baseV + 1
          indices[iOff++] = baseV + 2
          indices[iOff++] = baseV
          indices[iOff++] = baseV + 2
          indices[iOff++] = baseV + 3
        }

        gl.bindTexture(gl.TEXTURE_2D, texRec.texture)
        gl.uniform3f(this.uInkColor, group.inkColor[0], group.inkColor[1], group.inkColor[2])
        this._flushGroupDraw(vOff, iOff)
      } else {
        const fontSheet = this._getWallFontSheet(group.font)
        if (!fontSheet || !fontSheet.texture) continue

        gl.bindTexture(gl.TEXTURE_2D, fontSheet.texture)
        gl.uniform3f(this.uInkColor, group.inkColor[0], group.inkColor[1], group.inkColor[2])

        let vOff = 0
        let iOff = 0
        let vertCount = 0

        for (let idx = 0; idx < items.length; idx++) {
          const e = items[idx]
          const layout = this._getMessageLayout(e, fontSheet)
          if (!layout || layout.length === 0) continue

          const fInfo = WALL_FACE_DATA[e.face]
          const [lr, lg, lb] = sampleEntryLight(e, fInfo, idx)
          const segCount = Math.max(1, e.segCount || 1)
          const segIdx = Math.max(0, Math.min(segCount - 1, e.segIdx || 0))
          const xMin = segIdx
          const xMax = segIdx + 1

          const c0 = fInfo.corners[0]
          const c1 = fInfo.corners[1]
          const c3 = fInfo.corners[3]
          const dx01x = c1[0] - c0[0]
          const dx01y = c1[1] - c0[1]
          const dx01z = c1[2] - c0[2]
          const dy03x = c3[0] - c0[0]
          const dy03y = c3[1] - c0[1]
          const dy03z = c3[2] - c0[2]
          const baseX = e.x + c0[0]
          const baseY = e.y + c0[1]
          const baseZ = e.z + c0[2]

          for (let q = 0; q < layout.length; q++) {
            const poly = clipWallQuadToBox(layout[q], xMin, xMax, 0, 1)
            if (!poly) continue
            const pLen = poly.length
            const addIndices = (pLen - 2) * 3

            if (vertCount + pLen > 65000) {
              this._flushGroupDraw(vOff, iOff)
              vOff = 0
              iOff = 0
              vertCount = 0
            }
            this._ensureScratchCapacity(vOff + pLen * 8, iOff + addIndices)
            const verts = this._vertScratch
            const indices = this._idxScratch

            const baseV = vertCount
            for (let k = 0; k < pLen; k++) {
              const pt = poly[k]
              const uLocal = pt[0] - segIdx
              const vUp = 1.0 - pt[1]
              verts[vOff++] = baseX + dx01x * uLocal + dy03x * vUp
              verts[vOff++] = baseY + dx01y * uLocal + dy03y * vUp
              verts[vOff++] = baseZ + dx01z * uLocal + dy03z * vUp
              verts[vOff++] = pt[2]
              verts[vOff++] = pt[3]
              verts[vOff++] = lr
              verts[vOff++] = lg
              verts[vOff++] = lb
            }
            for (let k = 1; k < pLen - 1; k++) {
              indices[iOff++] = baseV
              indices[iOff++] = baseV + k
              indices[iOff++] = baseV + k + 1
            }
            vertCount += pLen
          }
        }

        this._flushGroupDraw(vOff, iOff)
      }
    }

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aColor)
    gl.depthMask(true)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.disable(gl.BLEND)
  }

  dispose() {
    this.clearAssetCaches()
    const gl = this.gl
    if (this.vbo) gl.deleteBuffer(this.vbo)
    if (this.ebo) gl.deleteBuffer(this.ebo)
    if (this.program) {
      gl.deleteProgram(this.program)
      this.program = null
    }
  }
}
