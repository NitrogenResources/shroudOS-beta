import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FONT_5X7, mapCharToAsciiCell, buildGlyphFontMetrics } from './ui.js'
import { t } from './lang.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OPEN_BOOK_TEX_PATH = path.resolve(__dirname, '../assets/textures/entities/journal_open.png')

function fillRect(buf, w, h, x, y, rw, rh, r, g, b, alpha = 1.0) {
  const x0 = Math.max(0, Math.floor(x))
  const y0 = Math.max(0, Math.floor(y))
  const x1 = Math.min(w, Math.floor(x + rw))
  const y1 = Math.min(h, Math.floor(y + rh))
  const a = Math.max(0, Math.min(1, alpha))
  const invA = 1 - a
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const idx = (py * w + px) * 4
      buf[idx] = Math.round(buf[idx] * invA + r * a)
      buf[idx + 1] = Math.round(buf[idx + 1] * invA + g * a)
      buf[idx + 2] = Math.round(buf[idx + 2] * invA + b * a)
    }
  }
}

function measureBitmapText(text, scale = 1, gap = 1, fontSheet = null) {
  const str = String(text || '')
  if (!str) return 0
  if (!fontSheet) {
    return str.length * (5 * scale + gap) - gap
  }
  let w = 0
  let lastHadGap = false
  for (let i = 0; i < str.length; i++) {
    const code = mapCharToAsciiCell(str.charCodeAt(i))
    const gm = fontSheet.glyphs[code] || fontSheet.glyphs[63]
    if (!gm || gm.isEmpty) {
      w += 4 * scale
      lastHadGap = false
    } else {
      w += gm.glyphW * scale + gap
      lastHadGap = true
    }
  }
  if (lastHadGap) w = Math.max(0, w - gap)
  return w
}

function drawBitmapText(buf, w, h, text, x, y, scale = 1, gap = 1, r = 36, g = 22, b = 12, alpha = 1.0, bold = false, fontSheet = null) {
  const str = String(text || '')
  if (!str) return
  const baseA = Math.max(0, Math.min(1, alpha))
  let cx = Math.round(x)
  const cy = Math.round(y)

  if (fontSheet) {
    const srcW = fontSheet.width
    const srcPixels = fontSheet.pixels
    const srcCols = fontSheet.cellW
    const srcRows = fontSheet.cellH
    for (let i = 0; i < str.length; i++) {
      const code = mapCharToAsciiCell(str.charCodeAt(i))
      const gm = fontSheet.glyphs[code] || fontSheet.glyphs[63]
      if (!gm || gm.isEmpty) {
        cx += 4 * scale
        continue
      }
      const glyphSpanCols = gm.maxCol - gm.minCol + 1
      const destW = Math.max(1, Math.round(gm.glyphW * scale))
      const destH = Math.max(1, Math.round(8 * scale))
      const boldPasses = bold ? 2 : 1
      for (let dy = 0; dy < destH; dy++) {
        const py = cy + dy
        if (py < 0 || py >= h) continue
        const sy = gm.cellY + Math.min(srcRows - 1, Math.floor((dy * srcRows) / destH))
        for (let dx = 0; dx < destW; dx++) {
          const sx = gm.cellX + gm.minCol + Math.min(glyphSpanCols - 1, Math.floor((dx * glyphSpanCols) / destW))
          const sAlpha = srcPixels[(sy * srcW + sx) * 4 + 3] / 255
          if (sAlpha < 0.06) continue
          const effA = baseA * sAlpha
          const invA = 1 - effA
          for (let bp = 0; bp < boldPasses; bp++) {
            const px = cx + dx + bp
            if (px < 0 || px >= w) continue
            const idx = (py * w + px) * 4
            buf[idx] = Math.round(buf[idx] * invA + r * effA)
            buf[idx + 1] = Math.round(buf[idx + 1] * invA + g * effA)
            buf[idx + 2] = Math.round(buf[idx + 2] * invA + b * effA)
          }
        }
      }
      cx += gm.glyphW * scale + gap
    }
    return
  }

  // Fallback to FONT_5X7 if ascii.png is unavailable
  const advance = 5 * scale + gap
  const invA = 1 - baseA
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    const glyph = FONT_5X7[ch] || FONT_5X7[ch.toUpperCase()] || null
    if (glyph) {
      for (let row = 0; row < 7; row++) {
        const rowBits = glyph[row]
        for (let col = 0; col < 5; col++) {
          if (rowBits.charCodeAt(col) !== 49) continue
          const px0 = cx + col * scale
          const py0 = cy + row * scale
          const drawW = scale + (bold ? 1 : 0)
          for (let sy = 0; sy < scale; sy++) {
            const py = py0 + sy
            if (py < 0 || py >= h) continue
            for (let sx = 0; sx < drawW; sx++) {
              const px = px0 + sx
              if (px < 0 || px >= w) continue
              const idx = (py * w + px) * 4
              buf[idx] = Math.round(buf[idx] * invA + r * baseA)
              buf[idx + 1] = Math.round(buf[idx + 1] * invA + g * baseA)
              buf[idx + 2] = Math.round(buf[idx + 2] * invA + b * baseA)
            }
          }
        }
      }
    }
    cx += advance
  }
}

function wrapBitmapText(text, maxWidth, scale = 1, gap = 1, fontSheet = null) {
  const str = String(text || '').trim()
  if (!str) return ['']
  const words = str.split(/\s+/)
  const out = []
  let line = ''
  for (const word of words) {
    const test = line ? `${line} ${word}` : word
    if (measureBitmapText(test, scale, gap, fontSheet) <= maxWidth) {
      line = test
    } else if (!line) {
      let chunk = ''
      for (const ch of word) {
        if (measureBitmapText(chunk + ch, scale, gap, fontSheet) <= maxWidth || !chunk) {
          chunk += ch
        } else {
          out.push(chunk)
          chunk = ch
        }
      }
      line = chunk
    } else {
      out.push(line)
      line = word
    }
  }
  if (line) out.push(line)
  return out
}

function expandLines(rawLines, maxWidth, scale = 1, gap = 1, fontSheet = null) {
  const out = []
  for (const raw of rawLines || []) {
    const trimmed = String(raw || '')
    if (!trimmed.trim()) {
      out.push('')
    } else {
      for (const wl of wrapBitmapText(trimmed, maxWidth, scale, gap, fontSheet)) {
        out.push(wl)
      }
    }
  }
  return out
}

export class JournalBookTextureCache {
  constructor(gl, atlas) {
    this.gl = gl
    this.atlas = atlas
    this.baseImage = null
    this.workPixels = null
    this.glTexture = null
    this.lastCacheKey = null
    this.fontSheet = null
    this.fontBuildVersion = -1
  }

  clearAssetCaches() {
    this.fontSheet = null
    this.fontBuildVersion = -1
    this.baseImage = null
    this.lastCacheKey = null
  }

  _ensureFontSheet() {
    const ver = this.atlas?.buildVersion || 1
    if (this.fontSheet && this.fontBuildVersion === ver) return this.fontSheet
    const texEntry = this.atlas?.loadUiTexture?.('ascii.png')
    this.fontSheet = buildGlyphFontMetrics(texEntry)
    this.fontBuildVersion = ver
    return this.fontSheet
  }

  _ensureBaseImage() {
    if (this.baseImage) return this.baseImage
    if (!this.atlas || typeof this.atlas.loadPngRaw !== 'function') return null
    const raw = this.atlas.loadPngRaw(OPEN_BOOK_TEX_PATH, 'entities/journal_open.png')
    if (!raw || !raw.pixels || !raw.width || !raw.height) return null
    this.baseImage = raw
    this.workPixels = new Uint8Array(raw.pixels.length)
    return this.baseImage
  }

  getTextureForJournal(journal) {
    const gl = this.gl
    const base = this._ensureBaseImage()
    if (!gl || !base) return null

    const fontSheet = this._ensureFontSheet()
    const fontVer = fontSheet ? fontSheet.buildVersion : 0
    const noteId = journal?.noteId ?? 0
    const title = String(journal?.title || t('form.ui.journal.title'))
    const sector = String(journal?.sector || t('form.ui.common.unknown'))
    const password = String(journal?.password || '')
    const perkName = String(journal?.perkName || '')
    const hasPassword = Boolean(journal?.hasPassword && password)
    const cacheKey = `${fontVer}|${noteId}|${hasPassword ? 1 : 0}|${password}|${title}|${sector}|${perkName}`

    if (this.glTexture && this.lastCacheKey === cacheKey) {
      return this.glTexture
    }

    const w = base.width
    const h = base.height
    const buf = this.workPixels
    buf.set(base.pixels)

    // Left page printable region matches UV [16, 12, 228, 260] -> inner margin [28..232, 20..264]
    const leftX = 28
    const leftW = 200
    drawBitmapText(buf, w, h, t('form.ui.journal.page_left'), leftX, 20, 1, 1, 114, 82, 54, 0.92, false, fontSheet)
    fillRect(buf, w, h, leftX, 29, leftW, 1, 138, 108, 76, 0.55)

    const titleWrapped = wrapBitmapText(title, leftW - 4, 1, 1, fontSheet).slice(0, 2)
    let cursorY = 34
    for (const tl of titleWrapped) {
      drawBitmapText(buf, w, h, tl, leftX, cursorY, 1, 1, 34, 20, 11, 0.98, true, fontSheet)
      cursorY += 10
    }
    const sectorStr = t('form.ui.journal.sector', { sector })
    const sectorWrapped = wrapBitmapText(sectorStr, leftW, 1, 1, fontSheet).slice(0, 1)
    drawBitmapText(buf, w, h, sectorWrapped[0] || sectorStr, leftX, Math.max(48, cursorY + 1), 1, 1, 132, 62, 24, 0.95, false, fontSheet)

    const ruleY = Math.max(58, cursorY + 11)
    fillRect(buf, w, h, leftX, ruleY, leftW, 1, 96, 66, 40, 0.72)
    fillRect(buf, w, h, leftX, ruleY + 2, leftW * 0.45, 1, 146, 86, 42, 0.6)

    const leftBody = expandLines(
      Array.isArray(journal?.leftLines) && journal.leftLines.length > 0 ? journal.leftLines : (journal?.lines || []),
      leftW,
      1,
      1,
      fontSheet
    )
    let bodyY = ruleY + 9
    const maxLeftY = 244
    for (let i = 0; i < leftBody.length && bodyY + 7 <= maxLeftY; i++) {
      if (leftBody[i]) {
        drawBitmapText(buf, w, h, leftBody[i], leftX, bodyY, 1, 1, 42, 28, 18, 0.96, false, fontSheet)
      }
      bodyY += 12
    }
    const p1Label = '- 01 -'
    const p1X = 16 + Math.floor((228 - measureBitmapText(p1Label, 1, 1, fontSheet)) * 0.5)
    drawBitmapText(buf, w, h, p1Label, p1X, 257, 1, 1, 118, 92, 66, 0.85, false, fontSheet)

    // Right page printable region matches UV [268, 12, 228, 260] -> inner margin [282..484, 20..264]
    const rightX = 282
    const rightW = 200
    const rightTag = t('form.ui.journal.page_right', null, 'PAGE 02 // FIELD LOG')
    drawBitmapText(
      buf,
      w,
      h,
      rightTag,
      rightX,
      20,
      1,
      1,
      114,
      82,
      54,
      0.92,
      false,
      fontSheet
    )
    fillRect(buf, w, h, rightX, 29, rightW, 1, 138, 108, 76, 0.55)

    const rightBody = expandLines(
      Array.isArray(journal?.rightLines) ? journal.rightLines : [],
      rightW,
      1,
      1,
      fontSheet
    )
    let rY = 39
    const maxRightBodyY = hasPassword ? 192 : 244
    for (let i = 0; i < rightBody.length && rY + 7 <= maxRightBodyY; i++) {
      if (rightBody[i]) {
        drawBitmapText(buf, w, h, rightBody[i], rightX, rY, 1, 1, 42, 28, 18, 0.96, false, fontSheet)
      }
      rY += 12
    }

    if (hasPassword) {
      const keyScale = measureBitmapText(password, 2, 1, fontSheet) <= (rightW - 4) ? 2 : 1
      const keyGap = 1
      const keyW = measureBitmapText(password, keyScale, keyGap, fontSheet)
      const keyX = rightX + Math.max(0, Math.floor((rightW - keyW) * 0.5))
      const keyY = Math.min(230, Math.max(rY + 26, 212))
      drawBitmapText(buf, w, h, password, keyX, keyY, keyScale, keyGap, 34, 22, 14, 0.98, keyScale === 1, fontSheet)
    }

    const p2Label = '- 02 -'
    const p2X = 268 + Math.floor((228 - measureBitmapText(p2Label, 1, 1, fontSheet)) * 0.5)
    drawBitmapText(buf, w, h, p2Label, p2X, 257, 1, 1, 118, 92, 66, 0.85, false, fontSheet)

    if (!this.glTexture) {
      this.glTexture = gl.createTexture()
    }
    gl.bindTexture(gl.TEXTURE_2D, this.glTexture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.lastCacheKey = cacheKey
    return this.glTexture
  }

  dispose() {
    if (this.gl && this.glTexture) {
      this.gl.deleteTexture(this.glTexture)
      this.glTexture = null
    }
    this.fontSheet = null
    this.fontBuildVersion = -1
    this.lastCacheKey = null
  }
}
