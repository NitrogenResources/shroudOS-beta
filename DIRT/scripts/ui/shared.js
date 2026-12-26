import { t } from '../lang.js'

export const FONT_5X7 = {
  A: ['01110','10001','10001','11111','10001','10001','10001'],
  B: ['11110','10001','10001','11110','10001','10001','11110'],
  C: ['01110','10001','10000','10000','10000','10001','01110'],
  D: ['11100','10010','10001','10001','10001','10010','11100'],
  E: ['11111','10000','10000','11110','10000','10000','11111'],
  F: ['11111','10000','10000','11110','10000','10000','10000'],
  G: ['01110','10001','10000','10111','10001','10001','01111'],
  H: ['10001','10001','10001','11111','10001','10001','10001'],
  I: ['01110','00100','00100','00100','00100','00100','01110'],
  J: ['00111','00010','00010','00010','10010','10010','01100'],
  K: ['10001','10010','10100','11000','10100','10010','10001'],
  L: ['10000','10000','10000','10000','10000','10000','11111'],
  M: ['10001','11011','10101','10101','10001','10001','10001'],
  N: ['10001','11001','10101','10011','10001','10001','10001'],
  O: ['01110','10001','10001','10001','10001','10001','01110'],
  P: ['11110','10001','10001','11110','10000','10000','10000'],
  Q: ['01110','10001','10001','10001','10101','10010','01101'],
  R: ['11110','10001','10001','11110','10100','10010','10001'],
  S: ['01111','10000','10000','01110','00001','00001','11110'],
  T: ['11111','00100','00100','00100','00100','00100','00100'],
  U: ['10001','10001','10001','10001','10001','10001','01110'],
  V: ['10001','10001','10001','10001','10001','01010','00100'],
  W: ['10001','10001','10001','10101','10101','11011','10001'],
  X: ['10001','10001','01010','00100','01010','10001','10001'],
  Y: ['10001','10001','01010','00100','00100','00100','00100'],
  Z: ['11111','00001','00010','00100','01000','10000','11111'],
  a: ['00000','00000','01110','00001','01111','10001','01111'],
  b: ['10000','10000','11110','10001','10001','10001','11110'],
  c: ['00000','00000','01110','10001','10000','10001','01110'],
  d: ['00001','00001','01111','10001','10001','10001','01111'],
  e: ['00000','00000','01110','10001','11111','10000','01110'],
  f: ['00110','01001','01000','11110','01000','01000','01000'],
  g: ['00000','01111','10001','10001','01111','00001','01110'],
  h: ['10000','10000','11110','10001','10001','10001','10001'],
  i: ['00100','00000','01100','00100','00100','00100','01110'],
  j: ['00010','00000','00110','00010','00010','10010','01100'],
  k: ['10000','10000','10010','10100','11000','10100','10010'],
  l: ['01100','00100','00100','00100','00100','00100','01110'],
  m: ['00000','00000','11010','10101','10101','10001','10001'],
  n: ['00000','00000','11110','10001','10001','10001','10001'],
  o: ['00000','00000','01110','10001','10001','10001','01110'],
  p: ['00000','11110','10001','10001','11110','10000','10000'],
  q: ['00000','01111','10001','10001','01111','00001','00001'],
  r: ['00000','00000','10110','11001','10000','10000','10000'],
  s: ['00000','00000','01111','10000','01110','00001','11110'],
  t: ['01000','01000','11110','01000','01000','01001','00110'],
  u: ['00000','00000','10001','10001','10001','10011','01101'],
  v: ['00000','00000','10001','10001','10001','01010','00100'],
  w: ['00000','00000','10001','10001','10101','10101','01010'],
  x: ['00000','00000','10001','01010','00100','01010','10001'],
  y: ['00000','10001','10001','01111','00001','10001','01110'],
  z: ['00000','00000','11111','00010','00100','01000','11111'],
  '0': ['01110','10011','10101','10101','11001','10001','01110'],
  '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00110','01000','10000','11111'],
  '3': ['11110','00001','00001','01110','00001','00001','11110'],
  '4': ['00010','00110','01010','10010','11111','00010','00010'],
  '5': ['11111','10000','11110','00001','00001','10001','01110'],
  '6': ['01110','10000','11110','10001','10001','10001','01110'],
  '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'],
  '9': ['01110','10001','10001','01111','00001','00001','01110'],
  ':': ['00000','00100','00100','00000','00100','00100','00000'],
  '/': ['00001','00010','00010','00100','01000','01000','10000'],
  '-': ['00000','00000','00000','11111','00000','00000','00000'],
  '_': ['00000','00000','00000','00000','00000','00000','11111'],
  '.': ['00000','00000','00000','00000','00000','01100','01100'],
  ',': ['00000','00000','00000','00000','00100','00100','01000'],
  '>': ['10000','01000','00100','00010','00100','01000','10000'],
  '<': ['00001','00010','00100','01000','00100','00010','00001'],
  '[': ['01110','01000','01000','01000','01000','01000','01110'],
  ']': ['01110','00010','00010','00010','00010','00010','01110'],
  '{': ['00110','00100','00100','01000','00100','00100','00110'],
  '}': ['01100','00100','00100','00010','00100','00100','01100'],
  '$': ['00100','01111','10100','01110','00101','11110','00100'],
  '^': ['00100','01010','10001','00000','00000','00000','00000'],
  '=': ['00000','00000','11111','00000','11111','00000','00000'],
  '+': ['00000','00100','00100','11111','00100','00100','00000'],
  '%': ['11001','11010','00010','00100','01000','01011','10011'],
  '(': ['00010','00100','01000','01000','01000','00100','00010'],
  ')': ['01000','00100','00010','00010','00010','00100','01000'],
  '!': ['00100','00100','00100','00100','00100','00000','00100'],
  '?': ['01110','10001','00001','00110','00100','00000','00100'],
  '&': ['01100','10010','10100','01000','10101','10010','01101'],
  '#': ['01010','11111','01010','01010','11111','01010','00000'],
  "'": ['00100','00100','01000','00000','00000','00000','00000'],
  '"': ['01010','01010','01010','00000','00000','00000','00000'],
  '~': ['00000','01001','10110','00000','00000','00000','00000'],
  ';': ['00000','00100','00100','00000','00100','00100','01000'],
  '*': ['00000','10101','01110','11111','01110','10101','00000'],
  '@': ['01110','10001','10111','10101','10110','10000','01110'],
  '|': ['00100','00100','00100','00100','00100','00100','00100'],
  '\\': ['10000','01000','01000','00100','00010','00010','00001'],
  '`': ['01000','00100','00000','00000','00000','00000','00000'],
  ' ': ['00000','00000','00000','00000','00000','00000','00000'],
  '©': ['01110','10001','10110','10100','10110','10001','01110'],
}

// Precompile FONT_5X7 into flat Uint8Array [col, row, ...] per ASCII charCode (0..127) + extra Unicode glyphs (fallback if ascii.png missing)
export const FONT_GLYPHS = new Array(128).fill(null)
export const FONT_EXTRA_GLYPHS = new Map()
// Reusable scratch containers to avoid per-frame allocations inside UI renderers
export const _EMPTY_SET = new Set()
export const _ZERO_STICK = { x: 0, y: 0 }
export const _uiSelectedModsScratch = new Set()
export const _uiCatalogByCodeScratch = new Map()
export const _uiUnlockedPerksScratch = new Set()
export const _uiActiveTabsScratch = new Set()
for (const [ch, rows] of Object.entries(FONT_5X7)) {
  const cc = ch.charCodeAt(0)
  const coords = []
  for (let row = 0; row < 7; row++) {
    const r = rows[row]
    for (let col = 0; col < 5; col++) {
      if (r.charCodeAt(col) === 49) {
        coords.push(col, row)
      }
    }
  }
  const packed = new Uint8Array(coords)
  if (cc < 128) FONT_GLYPHS[cc] = packed
  else FONT_EXTRA_GLYPHS.set(cc, packed)
}

export function mapCharToAsciiCell(ch) {
  const cc = typeof ch === 'number' ? ch : String(ch || '').charCodeAt(0)
  if (!Number.isFinite(cc)) return 32
  if (cc === 0x2014 || cc === 0x2013) return 151 // em/en dash '—' / '–'
  if (cc === 0x2018 || cc === 0x2019) return 39  // curly single quotes -> "'"
  if (cc === 0x201c || cc === 0x201d) return 34  // curly double quotes -> '"'
  if (cc === 0x2022) return 183                   // bullet '•'
  if (cc === 0x2191) return 24                    // '↑'
  if (cc === 0x2193) return 25                    // '↓'
  if (cc === 0x2192) return 26                    // '→'
  if (cc === 0x2190) return 27                    // '←'
  if (cc === 0x00a9) return 169                   // '©'
  if (cc >= 0 && cc < 256) return cc
  return 63 // '?'
}

export function buildGlyphFontMetrics(texEntry) {
  if (!texEntry || !texEntry.pixels || texEntry.width < 16 || texEntry.height < 16 || texEntry.isMissing) {
    return null
  }
  const texW = texEntry.width
  const texH = texEntry.height
  const pixels = texEntry.pixels
  const cellW = Math.max(1, Math.floor(texW / 16))
  const cellH = Math.max(1, Math.floor(texH / 16))
  const unitScale = 8 / cellW
  const glyphs = new Array(256)

  for (let code = 0; code < 256; code++) {
    const col = code & 15
    const row = code >> 4
    const gx = col * cellW
    const gy = row * cellH
    let minCol = cellW
    let maxCol = -1
    for (let cx = 0; cx < cellW; cx++) {
      const px = gx + cx
      for (let cy = 0; cy < cellH; cy++) {
        const a = pixels[((gy + cy) * texW + px) * 4 + 3]
        if (a >= 16) {
          if (cx < minCol) minCol = cx
          if (cx > maxCol) maxCol = cx
          break
        }
      }
    }
    if (maxCol < minCol || code === 32) {
      glyphs[code] = {
        code,
        isEmpty: true,
        minCol: 0,
        maxCol: 0,
        cellX: gx,
        cellY: gy,
        cellW,
        cellH,
        glyphW: 0,
        advance: 4,
        monoAdvance: 6,
        u0: 0,
        v0: 0,
        u1: 0,
        v1: 0,
      }
    } else {
      const glyphW = (maxCol - minCol + 1) * unitScale
      glyphs[code] = {
        code,
        isEmpty: false,
        minCol,
        maxCol,
        cellX: gx,
        cellY: gy,
        cellW,
        cellH,
        glyphW,
        advance: glyphW + 1,
        monoAdvance: 6,
        u0: (gx + minCol) / texW,
        v0: gy / texH,
        u1: (gx + maxCol + 1) / texW,
        v1: (gy + cellH) / texH,
      }
    }
  }

  return {
    texture: texEntry.texture,
    width: texW,
    height: texH,
    pixels,
    cellW,
    cellH,
    unitScale,
    buildVersion: texEntry.buildVersion || 1,
    glyphs,
  }
}

export const BARCODE_PATTERN = [3,1,2,1,1,3,2,1,3,1,1,2,2,1,3,2,1,2,1,3,1,2]
export const BARCODE_TOTAL_W = BARCODE_PATTERN.reduce((a, b) => a + b * 2 + 3, 0)

export class FloatBatch {
  constructor(initialFloats = 4096) {
    this.data = new Float32Array(initialFloats)
    this.len = 0
    this._colorVertsAccounted = 0
    this._glyphBatch = null
    this._runs = null
  }
  reset() {
    this.len = 0
    this._colorVertsAccounted = 0
    if (this._runs) this._runs.length = 0
    if (this._glyphBatch) this._glyphBatch.reset()
  }
  ensure(extra) {
    const needed = this.len + extra
    if (needed > this.data.length) {
      let cap = this.data.length * 2
      while (cap < needed) cap *= 2
      const next = new Float32Array(cap)
      next.set(this.data.subarray(0, this.len))
      this.data = next
    }
  }
}

export const C_BG         = [0.01, 0.02, 0.01]
export const C_PANEL      = [0.02, 0.05, 0.02]
export const C_PANEL_IN   = [0.01, 0.03, 0.01]
export const C_GREEN      = [0.12, 0.95, 0.30]
export const C_GREEN_DIM  = [0.06, 0.45, 0.16]
export const C_GREEN_DARK = [0.03, 0.18, 0.06]
export const C_TEXT_DARK   = [0.01, 0.04, 0.01]
export const C_WARN        = [0.95, 0.32, 0.24]
export const C_PACK_BODY   = [0.10, 0.15, 0.08]
export const C_PACK_DARK   = [0.05, 0.08, 0.04]
export const C_PACK_FLAP   = [0.13, 0.20, 0.10]
export const C_PACK_CAVITY = [0.02, 0.03, 0.02]
export const C_PACK_STITCH = [0.22, 0.45, 0.18]
export const C_PACK_BRASS  = [0.76, 0.62, 0.24]
export const C_BIOS_BG     = [0.00, 0.00, 0.00]
export const C_BIOS_GREEN  = [0.00, 1.00, 0.255]
export const C_BIOS_DIM    = [0.00, 0.62, 0.16]
export const C_BIOS_BRIGHT = [0.48, 1.00, 0.62]
export const C_BIOS_WARN   = [0.96, 0.72, 0.18]

export const UI_VS = `
  attribute vec2 aPos;
  attribute vec4 aColor;
  uniform vec2 uResolution;
  varying vec4 vColor;
  void main() {
    vec2 zeroToOne = aPos / uResolution;
    vec2 clipSpace = zeroToOne * 2.0 - 1.0;
    gl_Position = vec4(clipSpace.x, -clipSpace.y, 0.0, 1.0);
    vColor = aColor;
  }
`

export const UI_FS = `
  precision mediump float;
  varying vec4 vColor;
  void main() {
    gl_FragColor = vColor;
  }
`

export const TEX_UI_VS = `
  attribute vec2 aPos;
  attribute vec2 aUV;
  attribute float aShade;
  uniform vec2 uResolution;
  varying vec2 vUV;
  varying float vShade;
  void main() {
    vec2 zeroToOne = aPos / uResolution;
    vec2 clipSpace = zeroToOne * 2.0 - 1.0;
    gl_Position = vec4(clipSpace.x, -clipSpace.y, 0.0, 1.0);
    vUV = aUV;
    vShade = aShade;
  }
`

export const TEX_UI_FS = `
  precision mediump float;
  uniform sampler2D uAtlas;
  varying vec2 vUV;
  varying float vShade;
  void main() {
    vec4 tex = texture2D(uAtlas, vUV);
    if (tex.a < 0.05) discard;
    gl_FragColor = vec4(tex.rgb * vShade, tex.a);
  }
`

export const GLYPH_UI_VS = `
  attribute vec2 aPos;
  attribute vec2 aUV;
  attribute vec4 aColor;
  uniform vec2 uResolution;
  varying vec2 vUV;
  varying vec4 vColor;
  void main() {
    vec2 zeroToOne = aPos / uResolution;
    vec2 clipSpace = zeroToOne * 2.0 - 1.0;
    gl_Position = vec4(clipSpace.x, -clipSpace.y, 0.0, 1.0);
    vUV = aUV;
    vColor = aColor;
  }
`

export const GLYPH_UI_FS = `
  precision mediump float;
  uniform sampler2D uAtlas;
  varying vec2 vUV;
  varying vec4 vColor;
  void main() {
    vec4 tex = texture2D(uAtlas, vUV);
    float alpha = tex.a * vColor.a;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(tex.rgb * vColor.rgb, alpha);
  }
`

export const BLOOD_VS = `
  attribute vec2 aPos;
  varying vec2 vUV;
  void main() {
    vUV = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos.x, -aPos.y, 0.0, 1.0);
  }
`

export const BLOOD_FS = `
  precision mediump float;
  uniform float uSeverity;
  uniform float uHurtFlash;
  uniform float uTime;
  uniform float uAspect;
  varying vec2 vUV;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    v += 0.55 * vnoise(p);
    v += 0.30 * vnoise(p * 2.13 + 7.1);
    v += 0.15 * vnoise(p * 4.41 + 19.3);
    return v;
  }

  void main() {
    float sev = clamp(uSeverity, 0.0, 1.0);
    float flash = clamp(uHurtFlash, 0.0, 1.0);
    if (sev <= 0.001 && flash <= 0.001) discard;

    vec2 centered = vUV * 2.0 - 1.0;
    vec2 aspUV = vec2(vUV.x * uAspect, vUV.y);

    // Subtle heartbeat throb when missing significant health
    float lowHeart = smoothstep(0.45, 0.95, sev);
    float beat = 0.5 + 0.5 * sin(uTime * (4.8 + sev * 3.2));
    float pulse = 1.0 + lowHeart * (beat * 0.14);

    // Edge + corner distance field
    float boxEdge = max(abs(centered.x), abs(centered.y));
    float radEdge = length(centered * vec2(0.92, 1.0));
    float edgeDist = mix(boxEdge, radEdge, 0.42);

    // Organic creeping blood boundary warped by multi-octave noise
    float nLarge = fbm(aspUV * 4.2 + vec2(1.7, 3.1));
    float nFine = fbm(aspUV * 13.5 + vec2(9.2, 5.4));
    float warp = (nLarge - 0.45) * 0.36 + (nFine - 0.5) * 0.14;

    float reach = (0.10 + sev * 0.58) * pulse + flash * 0.22;
    float baseBorder = smoothstep(1.06 - reach, 1.24 - reach * 0.65, edgeDist + warp);

    // Gravity blood drips hanging from top edge
    float colNoise = vnoise(vec2(aspUV.x * 18.0, 2.3)) * 0.65 + vnoise(vec2(aspUV.x * 46.0, 8.1)) * 0.35;
    float dripMask = smoothstep(0.62 - sev * 0.18, 0.86, colNoise);
    float dripLen = (0.04 + sev * 0.28 + flash * 0.08) * dripMask * (0.5 + nFine * 0.8);
    float topDrip = (1.0 - smoothstep(dripLen * 0.65, dripLen + 0.025, vUV.y)) * dripMask;

    // Scattered splatters & droplets along outer rim and corners
    vec2 cell = floor(aspUV * 34.0);
    vec2 cellF = fract(aspUV * 34.0) - 0.5;
    float cellRand = hash21(cell);
    vec2 jitter = vec2(hash21(cell + 11.3), hash21(cell + 27.9)) - 0.5;
    float dropR = length(cellF - jitter * 0.45);
    float dropThreshold = 0.90 - sev * 0.24 - flash * 0.14;
    float inRim = smoothstep(0.55 - sev * 0.25, 0.98, edgeDist);
    float splatter = step(dropThreshold, cellRand) * (1.0 - smoothstep(0.14, 0.34, dropR)) * inRim;

    // Vein-like streaking in heavy damage
    float veins = smoothstep(0.66, 0.82, nFine) * smoothstep(0.88 - sev * 0.50, 1.05, edgeDist) * sev;

    float bloodMask = clamp(max(baseBorder, max(topDrip * 0.92, splatter * 0.85)) + veins * 0.38, 0.0, 1.0);
    if (bloodMask <= 0.01) discard;

    // Color shifts from deep coagulated crimson near edge/pools to brighter arterial red on hit flash
    vec3 darkBlood = vec3(0.20, 0.006, 0.010);
    vec3 freshBlood = vec3(0.64, 0.024, 0.028);
    float freshness = clamp(flash * 0.75 + (1.0 - baseBorder) * 0.45 + topDrip * 0.35, 0.0, 1.0);
    vec3 col = mix(darkBlood, freshBlood, freshness);

    float alpha = bloodMask * clamp(0.18 + sev * 0.68 + flash * 0.40, 0.0, 0.90);
    gl_FragColor = vec4(col, alpha);
  }
`

export const UNDERWATER_FS = `
  precision mediump float;
  uniform float uTime;
  uniform float uAspect;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform float uAlphaMin;
  uniform float uAlphaMax;
  varying vec2 vUV;

  void main() {
    vec2 centered = vUV * 2.0 - 1.0;
    vec2 aspUV = vec2(vUV.x * uAspect, vUV.y);
    float edgeDist = length(centered * vec2(0.88, 1.0));

    float w1 = sin(aspUV.x * 11.0 + uTime * 2.1 + sin(aspUV.y * 7.5 - uTime * 1.6));
    float w2 = cos(aspUV.y * 13.0 - uTime * 1.8 + cos(aspUV.x * 8.0 + uTime * 1.3));
    float caustic = pow(max(0.0, (w1 * 0.5 + w2 * 0.5) * 0.5 + 0.5), 3.0);

    vec3 highlight = mix(vec3(0.06, 0.14, 0.18), uShallowColor * 0.24, step(0.3, uAlphaMin - 0.35));
    vec3 col = mix(uShallowColor, uDeepColor, clamp(edgeDist * 0.65, 0.0, 1.0)) + highlight * caustic;

    float alpha = clamp(uAlphaMin + edgeDist * 0.18 + caustic * 0.05, uAlphaMin - 0.04, uAlphaMax);
    gl_FragColor = vec4(col, alpha);
  }
`

export function formatDuration(totalSec) {
  const s = Math.max(0, Math.floor(totalSec || 0))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

export function formatDateShort(iso) {
  if (!iso) return t('form.ui.common.unknown')
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return t('form.ui.common.unknown')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${mm}/${dd} ${hh}:${min}`
}

export function formatClockTimestamp(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return null
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`
}

export function formatElapsedAgo(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 5) return 'JUST NOW'
  if (sec < 60) return `${sec}S AGO`
  const mins = Math.floor(sec / 60)
  const remS = sec % 60
  if (mins < 60) return `${mins}M ${String(remS).padStart(2, '0')}S AGO`
  const hrs = Math.floor(mins / 60)
  const remM = mins % 60
  if (hrs < 24) return `${hrs}H ${String(remM).padStart(2, '0')}M AGO`
  const days = Math.floor(hrs / 24)
  return `${days}D AGO`
}
