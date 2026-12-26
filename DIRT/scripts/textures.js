import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { Registry } from './registry.js'
import { createTexture2D } from './gl_utils.js'

const TILE_SIZE = 16
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const TEX_ROOT_DIR = path.resolve(__dirname, '../assets/textures')
const BLOCK_TEX_DIR = path.join(TEX_ROOT_DIR, 'blocks')
const ITEM_TEX_DIR = path.join(TEX_ROOT_DIR, 'items')
const ENTITY_TEX_DIR = path.join(TEX_ROOT_DIR, 'entities')
const PARTICLE_TEX_DIR = path.join(TEX_ROOT_DIR, 'particles')
const OVERLAY_TEX_DIR = path.join(TEX_ROOT_DIR, 'overlays')
const LEGACY_ENTITY_TEX_DIR = path.join(TEX_ROOT_DIR, 'entity')
const LEGACY_PARTICLE_TEX_DIR = path.resolve(__dirname, '../assets/particles')

const WALL_GRUNGE_LAYERS = ['dirt', 'rust', 'blood']

let _modTextureDirs = []
let _modTexIsModded = false
const CORE_ENTITY_FALLBACKS = new Set(['player_arm.png', 'player.png', 'female_player.png'])
const CORE_UI_FALLBACKS = new Set(['ascii.png', 'wall_scribble.png', 'wall_bubble.png'])

export function setModTextureRoots(modDirs = [], isModded = false) {
  _modTexIsModded = Boolean(isModded)
  _modTextureDirs = Array.isArray(modDirs)
    ? modDirs.filter((d) => typeof d === 'string' && d)
    : []
}

const CTM_MASKS = []
const CTM_INDEX_BY_MASK = new Uint8Array(256)
for (let m = 0; m < 256; m++) {
  const t = (m & 1) !== 0
  const r = (m & 2) !== 0
  const b = (m & 4) !== 0
  const l = (m & 8) !== 0
  const canon =
    (m & 15) |
    ((t && l) ? (m & 16) : 0) |
    ((t && r) ? (m & 32) : 0) |
    ((b && r) ? (m & 64) : 0) |
    ((b && l) ? (m & 128) : 0)
  let idx = CTM_MASKS.indexOf(canon)
  if (idx === -1) {
    idx = CTM_MASKS.length
    CTM_MASKS.push(canon)
  }
  CTM_INDEX_BY_MASK[m] = idx
}

function buildConnectedBorderTile(basePixels, mask8) {
  const out = new Uint8Array(basePixels)
  const t = (mask8 & 1) !== 0
  const r = (mask8 & 2) !== 0
  const b = (mask8 & 4) !== 0
  const l = (mask8 & 8) !== 0
  const tl = (mask8 & 16) !== 0
  const tr = (mask8 & 32) !== 0
  const br = (mask8 & 64) !== 0
  const bl = (mask8 & 128) !== 0

  const isOpaqueInterior =
    basePixels[(1 * TILE_SIZE + 1) * 4 + 3] >= 128 &&
    basePixels[(1 * TILE_SIZE + 14) * 4 + 3] >= 128 &&
    basePixels[(14 * TILE_SIZE + 1) * 4 + 3] >= 128 &&
    basePixels[(14 * TILE_SIZE + 14) * 4 + 3] >= 128

  const setPx = (x, y, sx, sy) => {
    const di = (y * TILE_SIZE + x) * 4
    if (sx < 0) {
      if (isOpaqueInterior) {
        const cx = x < 1 ? 1 : (x > 14 ? 14 : x)
        const cy = y < 1 ? 1 : (y > 14 ? 14 : y)
        const si = (cy * TILE_SIZE + cx) * 4
        out[di] = basePixels[si]
        out[di + 1] = basePixels[si + 1]
        out[di + 2] = basePixels[si + 2]
        out[di + 3] = basePixels[si + 3]
      } else {
        out[di] = 0; out[di + 1] = 0; out[di + 2] = 0; out[di + 3] = 0
      }
    } else {
      const si = (sy * TILE_SIZE + sx) * 4
      out[di] = basePixels[si]
      out[di + 1] = basePixels[si + 1]
      out[di + 2] = basePixels[si + 2]
      out[di + 3] = basePixels[si + 3]
    }
  }

  for (let x = 1; x <= 14; x++) {
    if (t) setPx(x, 0, -1, -1)
    else if (x === 1 && l) setPx(x, 0, 2, 0)
    else if (x === 14 && r) setPx(x, 0, 13, 0)

    if (b) setPx(x, 15, -1, -1)
    else if (x === 1 && l) setPx(x, 15, 2, 15)
    else if (x === 14 && r) setPx(x, 15, 13, 15)
  }

  for (let y = 1; y <= 14; y++) {
    if (l) setPx(0, y, -1, -1)
    else if (y === 1 && t) setPx(0, y, 0, 2)
    else if (y === 14 && b) setPx(0, y, 0, 13)

    if (r) setPx(15, y, -1, -1)
    else if (y === 1 && t) setPx(15, y, 15, 2)
    else if (y === 14 && b) setPx(15, y, 15, 13)
  }

  // Outer 4 corner pixels (continuous straight bars & crisp concave inner corners)
  if (t && l) setPx(0, 0, tl ? -1 : 0, tl ? -1 : 0)
  else if (!t && l) setPx(0, 0, 2, 0)
  else if (t && !l) setPx(0, 0, 0, 2)

  if (t && r) setPx(15, 0, tr ? -1 : 15, tr ? -1 : 0)
  else if (!t && r) setPx(15, 0, 13, 0)
  else if (t && !r) setPx(15, 0, 15, 2)

  if (b && r) setPx(15, 15, br ? -1 : 15, br ? -1 : 15)
  else if (!b && r) setPx(15, 15, 13, 15)
  else if (b && !r) setPx(15, 15, 15, 13)

  if (b && l) setPx(0, 15, bl ? -1 : 0, bl ? -1 : 15)
  else if (!b && l) setPx(0, 15, 2, 15)
  else if (b && !l) setPx(0, 15, 0, 13)

  return out
}

function buildConnectedSheetTile(sheetPixels, sheetW, sheetH, mask8) {
  const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  const half = TILE_SIZE >> 1
  const mainW = Math.min(sheetW, TILE_SIZE * 2)
  const mainH = Math.min(sheetH, TILE_SIZE * 2)
  const hasInnerSheet = sheetH >= TILE_SIZE * 3
  const t = (mask8 & 1) !== 0
  const r = (mask8 & 2) !== 0
  const b = (mask8 & 4) !== 0
  const l = (mask8 & 8) !== 0
  const tl = (mask8 & 16) !== 0
  const tr = (mask8 & 32) !== 0
  const br = (mask8 & 64) !== 0
  const bl = (mask8 & 128) !== 0

  const copyQuadrant = (qx, qy, hx, hy, diag, cx, cy) => {
    const ox = qx === 0 ? mainW - TILE_SIZE : half
    const oy = qy === 0 ? mainH - TILE_SIZE : half
    const dstX0 = qx * half
    const dstY0 = qy * half
    for (let dy = 0; dy < half; dy++) {
      for (let dx = 0; dx < half; dx++) {
        let sx
        let sy
        if (!hx && !hy) {
          sx = cx + dx
          sy = cy + dy
        } else if (hx && !hy) {
          sx = ox + dx
          sy = cy + dy
        } else if (!hx && hy) {
          sx = cx + dx
          sy = oy + dy
        } else if (diag) {
          sx = ox + dx
          sy = oy + dy
        } else if (hasInnerSheet) {
          sx = dstX0 + dx
          sy = TILE_SIZE * 2 + dstY0 + dy
        } else {
          sx = cx + (half - 1 - dx)
          sy = cy + (half - 1 - dy)
        }
        const si = (sy * sheetW + sx) * 4
        const di = ((dstY0 + dy) * TILE_SIZE + (dstX0 + dx)) * 4
        out[di] = sheetPixels[si]
        out[di + 1] = sheetPixels[si + 1]
        out[di + 2] = sheetPixels[si + 2]
        out[di + 3] = sheetPixels[si + 3]
      }
    }
  }

  copyQuadrant(0, 0, l, t, tl, 0, 0)
  copyQuadrant(1, 0, r, t, tr, mainW - half, 0)
  copyQuadrant(0, 1, l, b, bl, 0, mainH - half)
  copyQuadrant(1, 1, r, b, br, mainW - half, mainH - half)
  return out
}

const BLEND_TERRAIN_TEXTURES = [
  'grass_top.png',
  'dirt.png',
  'gravel.png',
  'sand.png',
  'forest_path_top.png',
]
const BLEND_MASK_VARIANTS = 16
// Indices 0..7: aggressive organic edges; 8..15: extra-heavy encroaching edges (used when surrounded on 3-4 sides)
const BLEND_REACH_SCALES = [
  0.90, 1.14, 0.96, 1.26, 1.04, 1.20, 1.10, 1.32,
  1.28, 1.48, 1.34, 1.58, 1.40, 1.52, 1.44, 1.64,
]

function blendHash2(x, y, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function blendValueNoise(x, y, seed) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const n00 = blendHash2(xi, yi, seed)
  const n10 = blendHash2(xi + 1, yi, seed)
  const n01 = blendHash2(xi, yi + 1, seed)
  const n11 = blendHash2(xi + 1, yi + 1, seed)
  return (n00 + (n10 - n00) * u) + ((n01 + (n11 - n01) * u) - (n00 + (n10 - n00) * u)) * v
}

function buildBlendMaskTile(basePixels, mode, variant = 0) {
  const isCorner = mode === true || mode === 'corner'
  const isInner = mode === 'inner'
  const v = variant & (BLEND_MASK_VARIANTS - 1)
  const isHeavy = v >= 8
  const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  const reachScale = BLEND_REACH_SCALES[v]
  const modeSalt = isInner ? 1237 : (isCorner ? 701 : 307)
  const phaseA = blendHash2(v, 11, modeSalt) * Math.PI * 2
  const phaseB = blendHash2(v, 23, modeSalt + 212) * Math.PI * 2
  const seed = (isInner ? 6829 : (isCorner ? 4177 : 2083)) + v * 313

  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      let effDist
      if (isInner) {
        // Concave L-corner bridge anchored across NW corner (x=0 and y=0 meet).
        // Rounded diagonal distance pulls nature material across the sharp 90-degree notch.
        const dx = x + 0.5
        const dy = y + 0.5
        const radial = Math.hypot(dx, dy) - 1.2
        const manhattan = (dx + dy) * 0.58
        const baseD = Math.min(radial * 0.72 + manhattan * 0.28, Math.min(dx, dy) + 1.4)
        const ang = Math.atan2(dy, dx)
        const wobble =
          Math.sin(ang * 4.0 + phaseA) * 0.85 +
          Math.cos(ang * 7.0 + phaseB) * 0.45 +
          (blendValueNoise(x * 0.36, y * 0.36, seed + 17) - 0.5) * 2.2 +
          (blendValueNoise(x * 0.72, y * 0.72, seed + 53) - 0.5) * 1.1
        effDist = (baseD - (isHeavy ? 1.8 : 0.9) + wobble) / reachScale
      } else if (isCorner) {
        // Outer diagonal corner spill anchored at (0, 0)
        const dx = x + 0.5
        const dy = y + 0.5
        const dist = Math.hypot(dx, dy) - 0.85
        const ang = Math.atan2(dy, dx)
        const wobble =
          Math.sin(ang * 3.0 + phaseA) * 0.9 +
          Math.cos(ang * 6.0 + phaseB) * 0.45 +
          (blendValueNoise(x * 0.40, y * 0.40, seed + 17) - 0.5) * 2.0 +
          (blendValueNoise(x * 0.78, y * 0.78, seed + 47) - 0.5) * 0.9
        effDist = (dist + wobble) / reachScale
      } else {
        // Cardinal edge mask anchored along north edge (y = 0, v = 0)
        // Smoothly taper x-edges so neighboring blocks with different variants never show abrupt vertical/horizontal seams.
        const edgeDist = Math.min(x + 0.5, TILE_SIZE - 0.5 - x)
        const sideTaper = edgeDist < 2.2 ? (0.45 + 0.55 * (edgeDist / 2.2)) : 1.0
        const lobeLow = Math.sin((x + phaseA * 2.5) * 0.44) * 1.35 * sideTaper
        const lobeMid = Math.cos((x + phaseB * 2.5) * 0.89) * 0.72 * sideTaper
        const warpLow = (blendValueNoise(x * 0.32, y * 0.32, seed + 29) - 0.5) * 2.0 * sideTaper
        const warpHigh = (blendValueNoise(x * 0.68, y * 0.68, seed + 83) - 0.5) * 1.05
        effDist = (y + lobeLow + lobeMid + warpLow + warpHigh - (isHeavy ? 0.65 : 0.15)) / (reachScale * (0.72 + 0.28 * sideTaper))
      }

      // Organic seam density that breaks up straight block grid lines without forming opposing hard stripes
      const seamCap = isInner ? (isHeavy ? 0.84 : 0.76) : (isHeavy ? 0.80 : 0.70)
      let prob = 0
      if (effDist < 0.0) prob = seamCap
      else if (effDist < 1.0) prob = seamCap - 0.08
      else if (effDist < 2.0) prob = seamCap - 0.22
      else if (effDist < 3.0) prob = isHeavy ? 0.46 : 0.36
      else if (effDist < 4.0) prob = isHeavy ? 0.30 : 0.22
      else if (effDist < 5.0) prob = isHeavy ? 0.18 : 0.12
      else if (effDist < 6.0) prob = isHeavy ? 0.10 : 0.06
      else if (effDist < 7.2) prob = isHeavy ? 0.048 : 0.025
      else if (effDist < 8.4) prob = isHeavy ? 0.02 : 0.01
      else prob = 0

      // Multi-octave clump modulation creates chunky organic tufts/grains rather than sparse confetti
      const clump =
        (blendValueNoise(x * 0.45, y * 0.45, seed + 71) - 0.5) * 0.26 +
        (blendValueNoise(x * 0.85, y * 0.85, seed + 131) - 0.5) * 0.14
      const roll = blendHash2(x, y, seed)
      const keep = prob > 0 && roll < Math.min(0.92, prob + clump)
      const i = (y * TILE_SIZE + x) * 4
      if (keep) {
        out[i] = basePixels[i]
        out[i + 1] = basePixels[i + 1]
        out[i + 2] = basePixels[i + 2]
        out[i + 3] = 255
      } else {
        out[i] = 0
        out[i + 1] = 0
        out[i + 2] = 0
        out[i + 3] = 0
      }
    }
  }
  return out
}

export class TextureAtlas {
  constructor(gl) {
    this.gl = gl
    this.uvMap = new Map()
    this.connectedUvMap = new Map()
    this.variantUvMap = new Map()
    this.blendUvMap = new Map()
    this.grungeTextures = new Map()
    this.animAtlasMap = new Map()
    this.tileStepU = 0
    this.tileStepV = 0
    this.itemPixels = new Map()
    this.entityTextures = new Map()
    this.particleTextures = new Map()
    this.uiTextures = new Map()
    this.texture = null
    this.buildVersion = 0
    this.build()
  }

  createMissingTile() {
    const px = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        const i = (y * TILE_SIZE + x) * 4
        const mag = ((x >> 2) + (y >> 2)) % 2 === 0
        px[i] = mag ? 255 : 16
        px[i + 1] = mag ? 0 : 16
        px[i + 2] = mag ? 255 : 16
        px[i + 3] = 255
      }
    }
    return px
  }

  createPlaceholderTile() {
    const px = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        const i = (y * TILE_SIZE + x) * 4
        const isBorder = x === 0 || y === 0 || x === TILE_SIZE - 1 || y === TILE_SIZE - 1
        const isChecker = ((x >> 2) + (y >> 2)) % 2 === 0
        let v = isChecker ? 86 : 74
        if (isBorder) v = 54
        else if (x === 1 || y === 1 || x === TILE_SIZE - 2 || y === TILE_SIZE - 2) v = 102
        px[i] = v
        px[i + 1] = v + 2
        px[i + 2] = v + 6
        px[i + 3] = 255
      }
    }
    return px
  }

  _resolveSubTexturePath(subFolder, relPath, vanillaDirs = [], allowCoreFallback = false) {
    const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim()
    if (!clean) return ''
    for (let i = _modTextureDirs.length - 1; i >= 0; i--) {
      const candidate = path.join(_modTextureDirs[i], 'assets', 'textures', subFolder, clean)
      if (fs.existsSync(candidate)) return candidate
    }
    if (!_modTexIsModded || allowCoreFallback) {
      for (let i = 0; i < vanillaDirs.length; i++) {
        const candidate = path.join(vanillaDirs[i], clean)
        if (fs.existsSync(candidate)) return candidate
      }
    }
    return ''
  }

  loadPngTile(fullPath, label, outStatus = null) {
    if (!fs.existsSync(fullPath)) {
      console.warn(`[Textures] Missing "${label}"`)
      if (outStatus) outStatus.loaded = false
      return this.createMissingTile()
    }
    try {
      const png = PNG.sync.read(fs.readFileSync(fullPath))
      if (png.width === TILE_SIZE && png.height === TILE_SIZE) {
        if (outStatus) outStatus.loaded = true
        return new Uint8Array(png.data)
      }
      console.warn(`[Textures] "${label}" is ${png.width}x${png.height} (expected ${TILE_SIZE}x${TILE_SIZE})`)
    } catch (err) {
      console.warn(`[Textures] Failed to load "${label}":`, err.message)
    }
    if (outStatus) outStatus.loaded = false
    return this.createMissingTile()
  }

  loadPngBlockEntry(fullPath, label, outStatus = null) {
    if (!fs.existsSync(fullPath)) {
      console.warn(`[Textures] Missing "${label}"`)
      if (outStatus) outStatus.loaded = false
      return { width: TILE_SIZE, height: TILE_SIZE, pixels: this.createMissingTile() }
    }
    try {
      const png = PNG.sync.read(fs.readFileSync(fullPath))
      if (png.width >= 1 && png.height >= 1) {
        if (outStatus) outStatus.loaded = true
        return { width: png.width, height: png.height, pixels: new Uint8Array(png.data) }
      }
      console.warn(`[Textures] "${label}" has invalid dimensions ${png.width}x${png.height}`)
    } catch (err) {
      console.warn(`[Textures] Failed to load "${label}":`, err.message)
    }
    if (outStatus) outStatus.loaded = false
    return { width: TILE_SIZE, height: TILE_SIZE, pixels: this.createMissingTile() }
  }

  loadPngRaw(fullPath, label) {
    if (!fs.existsSync(fullPath)) {
      console.warn(`[Textures] Missing "${label}"`)
      return null
    }
    try {
      const png = PNG.sync.read(fs.readFileSync(fullPath))
      return {
        width: png.width,
        height: png.height,
        pixels: new Uint8Array(png.data),
      }
    } catch (err) {
      console.warn(`[Textures] Failed to load "${label}":`, err.message)
      return null
    }
  }

  _loadStandaloneTexture(cache, filename, candidateDirs, logLabel, texOpts = null) {
    const cacheKey = texOpts?.cacheKey || filename
    if (cacheKey && cache.has(cacheKey)) return cache.get(cacheKey)

    let width = TILE_SIZE
    let height = TILE_SIZE
    let data = null

    if (filename) {
      const fullPath = candidateDirs.map((d) => path.join(d, filename)).find((p) => fs.existsSync(p))
      if (fullPath) {
        try {
          const png = PNG.sync.read(fs.readFileSync(fullPath))
          width = png.width
          height = png.height
          data = new Uint8Array(png.data)
        } catch (err) {
          console.warn(`[Textures] Failed to load ${logLabel}/${filename}:`, err.message)
        }
      } else {
        console.warn(`[Textures] Missing ${logLabel}/${filename}`)
      }
    }

    const isMissing = !data
    if (!data) {
      width = TILE_SIZE
      height = TILE_SIZE
      data = this.createMissingTile()
    }

    const entry = {
      texture: createTexture2D(this.gl, width, height, data, texOpts || {}),
      width,
      height,
      pixels: data,
      isMissing,
      buildVersion: this.buildVersion || 1,
    }
    if (cacheKey) cache.set(cacheKey, entry)
    return entry
  }

  loadEntityTexture(filename) {
    const cleanName = path.basename(String(filename || '')).toLowerCase()
    const modDirs = _modTextureDirs.flatMap((d) => [
      path.join(d, 'assets', 'textures', 'entities'),
      path.join(d, 'assets', 'textures', 'entity'),
      path.join(d, 'assets', 'textures'),
    ]).reverse()
    const allowFallback = !_modTexIsModded || CORE_ENTITY_FALLBACKS.has(cleanName)
    const dirs = allowFallback
      ? [...modDirs, ENTITY_TEX_DIR, LEGACY_ENTITY_TEX_DIR, TEX_ROOT_DIR]
      : modDirs
    return this._loadStandaloneTexture(
      this.entityTextures,
      filename,
      dirs,
      'entities'
    )
  }

  loadParticleTexture(texRef) {
    const baseName = path.basename(String(texRef || '').trim()).replace(/\.png$/i, '')
    const filename = baseName ? `${baseName}.png` : ''
    const modDirs = _modTextureDirs.flatMap((d) => [
      path.join(d, 'assets', 'textures', 'particles'),
      path.join(d, 'assets', 'particles'),
      path.join(d, 'assets', 'textures'),
    ]).reverse()
    const dirs = _modTexIsModded
      ? modDirs
      : [...modDirs, PARTICLE_TEX_DIR, LEGACY_PARTICLE_TEX_DIR, TEX_ROOT_DIR]
    return this._loadStandaloneTexture(
      this.particleTextures,
      filename,
      dirs,
      'particles'
    )
  }

  loadUiTexture(filename, texOpts = null) {
    const clean = String(filename || '').replace(/\\/g, '/').replace(/^\/+/, '').trim()
    const baseName = path.basename(clean).toLowerCase()
    const modDirs = [..._modTextureDirs].reverse().flatMap((d) => [
      path.join(d, 'assets', 'textures', 'ui'),
      path.join(d, 'assets', 'textures', 'gui'),
      path.join(d, 'assets', 'textures'),
    ])
    const uiCoreDir = path.join(TEX_ROOT_DIR, 'ui')
    const allowFallback = !_modTexIsModded || CORE_UI_FALLBACKS.has(baseName)
    const dirs = allowFallback
      ? [...modDirs, uiCoreDir, TEX_ROOT_DIR]
      : modDirs
    const cacheKey = texOpts?.filter ? `${clean}#f${texOpts.filter}` : clean
    return this._loadStandaloneTexture(
      this.uiTextures,
      clean,
      dirs,
      'ui',
      texOpts ? { ...texOpts, cacheKey } : null
    )
  }

  rebuild() {
    this.dispose()
    this.build()
  }

  build() {
    this.buildVersion = (this.buildVersion || 0) + 1
    const entries = [
      { key: '__missing__', width: TILE_SIZE, height: TILE_SIZE, pixels: this.createMissingTile() },
      { key: '__placeholder__', width: TILE_SIZE, height: TILE_SIZE, pixels: this.createPlaceholderTile() },
    ]
    const entryByKey = new Map([
      ['__missing__', entries[0]],
      ['__placeholder__', entries[1]],
    ])
    const seen = new Set(['__missing__', '__placeholder__'])

    const pushEntry = (key, width, height, pixels) => {
      const e = { key, width, height, pixels }
      entries.push(e)
      entryByKey.set(key, e)
      return e
    }

    const connectedSources = []
    const connectedSheetSources = []
    const seenConnectedSheets = new Set()
    const variantAtlasSources = []
    const seenVariantAtlases = new Set()
    const animAtlasSources = []
    const seenAnimAtlases = new Set()

    const resolveBlockPath = (tex) => this._resolveSubTexturePath('blocks', tex, [BLOCK_TEX_DIR], false)
    const resolveItemPath = (tex) => this._resolveSubTexturePath('items', tex, [ITEM_TEX_DIR], false)

    const addBlockTexture = (tex, allowConnectedBorder = false) => {
      if (!tex) return null
      let entry = entryByKey.get(tex) || null
      if (!seen.has(tex)) {
        seen.add(tex)
        const loaded = this.loadPngBlockEntry(resolveBlockPath(tex), `blocks/${tex}`)
        entry = pushEntry(tex, loaded.width, loaded.height, loaded.pixels)
      }
      if (
        allowConnectedBorder &&
        entry &&
        entry.width === TILE_SIZE &&
        entry.height === TILE_SIZE &&
        !connectedSources.some((s) => s.tex === tex)
      ) {
        connectedSources.push({ tex, pixels: entry.pixels })
      }
      return entry
    }

    const addConnectedSheet = (ctmSheet) => {
      if (!ctmSheet || seenConnectedSheets.has(ctmSheet)) return
      seenConnectedSheets.add(ctmSheet)
      const sheet = this.loadPngRaw(resolveBlockPath(ctmSheet), `blocks/${ctmSheet}`)
      if (sheet && sheet.width >= TILE_SIZE * 2 && sheet.height >= TILE_SIZE * 2) {
        connectedSheetSources.push({ tex: ctmSheet, sheet })
      } else {
        console.warn(
          `[Textures] "${ctmSheet}" must be at least ${TILE_SIZE * 2}x${TILE_SIZE * 2} for connected sheet tiling`
        )
      }
    }

    for (const def of Registry.blocksById.values()) {
      if (def.entityRender && def.model) {
        if (def.shaftTexture) addBlockTexture(def.shaftTexture, false)
        continue
      }
      const blockCtmSheet = def.connectedTexture || null
      if (blockCtmSheet) addConnectedSheet(blockCtmSheet)

      if (def.texture) {
        addBlockTexture(def.texture, Boolean(def.connectedTextures && !blockCtmSheet))
      } else if (!def.faces && def.model && def.id) {
        const autoTex = `${def.id}.png`
        const resolvedAuto = resolveBlockPath(autoTex)
        if (resolvedAuto && fs.existsSync(resolvedAuto)) {
          addBlockTexture(autoTex, Boolean(def.connectedTextures && !blockCtmSheet))
        }
      }

      if (Array.isArray(def.textures)) {
        for (const variantTex of def.textures) {
          if (variantTex) addBlockTexture(variantTex, Boolean(def.connectedTextures && !blockCtmSheet))
        }
      }

      if (def.faces && typeof def.faces === 'object') {
        for (const faceSpec of Object.values(def.faces)) {
          if (!faceSpec || typeof faceSpec !== 'object') continue
          const animSpec = faceSpec.animAtlas
          const animTex = typeof animSpec === 'string' ? animSpec : animSpec?.texture || null
          if (animTex && !seenAnimAtlases.has(animTex)) {
            seenAnimAtlases.add(animTex)
            const sheet = this.loadPngRaw(resolveBlockPath(animTex), `blocks/${animTex}`)
            if (sheet && sheet.width >= TILE_SIZE && sheet.height >= TILE_SIZE) {
              const cols = Math.max(1, Math.min(32, Math.floor((typeof animSpec === 'object' ? animSpec.cols : 0) || (sheet.width / TILE_SIZE))))
              const rows = Math.max(1, Math.floor((typeof animSpec === 'object' ? animSpec.rows : 0) || (sheet.height / TILE_SIZE)))
              const rawCount = Math.floor((typeof animSpec === 'object' ? animSpec.count : 0) || (cols * rows))
              const count = Math.max(1, Math.min(64, cols * rows, rawCount))
              const rawSpeed = typeof animSpec === 'object' ? Number(animSpec.speed) : NaN
              const speed = Number.isFinite(rawSpeed) ? Math.max(0, rawSpeed) : 1.0
              animAtlasSources.push({ tex: animTex, sheet, cols, rows, count, speed })
            } else {
              console.warn(`[Textures] "${animTex}" must be at least ${TILE_SIZE}x${TILE_SIZE} for animated atlas slicing`)
            }
          }
          const atlasTex = faceSpec.atlas || null
          if (atlasTex && !seenVariantAtlases.has(atlasTex)) {
            seenVariantAtlases.add(atlasTex)
            const sheet = this.loadPngRaw(resolveBlockPath(atlasTex), `blocks/${atlasTex}`)
            if (sheet && sheet.width >= TILE_SIZE && sheet.height >= TILE_SIZE) {
              const cols = Math.max(1, Math.floor(faceSpec.atlasCols || (sheet.width / TILE_SIZE)))
              const rows = Math.max(1, Math.floor(faceSpec.atlasRows || (sheet.height / TILE_SIZE)))
              const count = Math.max(1, Math.min(cols * rows, Math.floor(faceSpec.variantCount || (cols * rows))))
              variantAtlasSources.push({ tex: atlasTex, sheet, cols, rows, count })
            } else {
              console.warn(`[Textures] "${atlasTex}" must be at least ${TILE_SIZE}x${TILE_SIZE} for variant atlas slicing`)
            }
          }
          const tex = faceSpec.texture
          const faceCtmSheet = faceSpec.connectedTexture || blockCtmSheet
          if (tex) {
            addBlockTexture(tex, Boolean(def.connectedTextures && !faceCtmSheet))
          }
          if (faceCtmSheet) {
            addConnectedSheet(faceCtmSheet)
          }
          const ovTex = faceSpec.emissiveOverlay
          if (ovTex) addBlockTexture(ovTex, false)
        }
      }

      if (def.offTexture) addBlockTexture(def.offTexture, false)
      if (def.redTexture) addBlockTexture(def.redTexture, false)
      if (def.emissiveOverlay) addBlockTexture(def.emissiveOverlay, false)
    }

    // Bushy flat grass tuft alpha-cutout textures (editable under assets/textures/blocks/)
    addBlockTexture('grass_tuft.png', false)
    addBlockTexture('grass_tuft_tall.png', false)

    const tileStatus = { loaded: false }
    for (const item of Registry.itemsById.values()) {
      if (item.texture) {
        const key = `items/${item.texture}`
        if (!seen.has(key)) {
          seen.add(key)
          const fullPath = resolveItemPath(item.texture)
          const pixels = this.loadPngTile(fullPath, key, tileStatus)
          pushEntry(key, TILE_SIZE, TILE_SIZE, pixels)
          if (tileStatus.loaded) this.itemPixels.set(key, pixels)
        }
      }
      if (item.modelTexture) {
        const mKey = `items/${item.modelTexture}`
        if (!seen.has(mKey)) {
          seen.add(mKey)
          const entry = this.loadPngBlockEntry(resolveItemPath(item.modelTexture), mKey)
          pushEntry(mKey, entry.width, entry.height, entry.pixels)
        }
      }
    }

    const armPath = this._resolveSubTexturePath('entities', 'player_arm.png', [ENTITY_TEX_DIR, LEGACY_ENTITY_TEX_DIR], true)
    pushEntry('__arm__', TILE_SIZE, TILE_SIZE, this.loadPngTile(armPath, 'entities/player_arm.png'))

    for (const { tex, pixels } of connectedSources) {
      for (let ci = 1; ci < CTM_MASKS.length; ci++) {
        const key = `${tex}#ctm${ci}`
        if (!seen.has(key)) {
          seen.add(key)
          pushEntry(key, TILE_SIZE, TILE_SIZE, buildConnectedBorderTile(pixels, CTM_MASKS[ci]))
        }
      }
    }

    for (const { tex, sheet } of connectedSheetSources) {
      for (let ci = 0; ci < CTM_MASKS.length; ci++) {
        const key = `${tex}#ctms${ci}`
        if (!seen.has(key)) {
          seen.add(key)
          pushEntry(
            key,
            TILE_SIZE,
            TILE_SIZE,
            buildConnectedSheetTile(sheet.pixels, sheet.width, sheet.height, CTM_MASKS[ci])
          )
        }
      }
    }

    const blendSources = []
    for (const tex of BLEND_TERRAIN_TEXTURES) {
      const entry = entryByKey.get(tex)
      if (!entry || entry.width !== TILE_SIZE || entry.height !== TILE_SIZE) continue
      blendSources.push(tex)
      for (let v = 0; v < BLEND_MASK_VARIANTS; v++) {
        const edgeKey = `${tex}#be${v}`
        if (!seen.has(edgeKey)) {
          seen.add(edgeKey)
          pushEntry(edgeKey, TILE_SIZE, TILE_SIZE, buildBlendMaskTile(entry.pixels, 'edge', v))
        }
        const cornerKey = `${tex}#bc${v}`
        if (!seen.has(cornerKey)) {
          seen.add(cornerKey)
          pushEntry(cornerKey, TILE_SIZE, TILE_SIZE, buildBlendMaskTile(entry.pixels, 'corner', v))
        }
        const innerKey = `${tex}#bi${v}`
        if (!seen.has(innerKey)) {
          seen.add(innerKey)
          pushEntry(innerKey, TILE_SIZE, TILE_SIZE, buildBlendMaskTile(entry.pixels, 'inner', v))
        }
      }
    }

    // Wall deterioration overlays (dirt/rust/blood) are loaded as standalone seamless gl.REPEAT textures below.

    for (const { tex, sheet, cols, count } of variantAtlasSources) {
      const tileW = TILE_SIZE
      const tileH = TILE_SIZE
      for (let vi = 0; vi < count; vi++) {
        const key = `${tex}#v${vi}`
        if (seen.has(key)) continue
        seen.add(key)
        const c = vi % cols
        const r = Math.floor(vi / cols)
        const sx0 = c * tileW
        const sy0 = r * tileH
        const tile = new Uint8Array(tileW * tileH * 4)
        for (let py = 0; py < tileH; py++) {
          const sy = Math.min(sheet.height - 1, sy0 + py)
          for (let px = 0; px < tileW; px++) {
            const sx = Math.min(sheet.width - 1, sx0 + px)
            const si = (sy * sheet.width + sx) * 4
            const di = (py * tileW + px) * 4
            tile[di] = sheet.pixels[si]
            tile[di + 1] = sheet.pixels[si + 1]
            tile[di + 2] = sheet.pixels[si + 2]
            tile[di + 3] = sheet.pixels[si + 3]
          }
        }
        pushEntry(key, tileW, tileH, tile)
      }
    }

    let totalCells = 0
    let maxEntryCellW = 1
    const sizedEntries = entries.map((entry, idx) => {
      const cellW = Math.max(1, Math.ceil((entry.width || TILE_SIZE) / TILE_SIZE))
      const cellH = Math.max(1, Math.ceil((entry.height || TILE_SIZE) / TILE_SIZE))
      totalCells += cellW * cellH
      if (cellW > maxEntryCellW) maxEntryCellW = cellW
      return { entry, idx, cellW, cellH }
    })

    let cols = Math.max(8, maxEntryCellW, Math.ceil(Math.sqrt(totalCells)))
    for (const src of animAtlasSources) {
      if (src.cols > cols) cols = src.cols
    }

    // Pack larger multi-cell entries before 1x1 tiles for zero-waste 2D grid layout
    sizedEntries.sort((a, b) => {
      const areaDiff = (b.cellW * b.cellH) - (a.cellW * a.cellH)
      if (areaDiff !== 0) return areaDiff
      const wDiff = b.cellW - a.cellW
      if (wDiff !== 0) return wDiff
      return a.idx - b.idx
    })

    const occupied = []
    const ensureOccRow = (r) => {
      while (occupied.length <= r) occupied.push(new Uint8Array(cols))
    }
    const canPlace = (c0, r0, cw, ch) => {
      if (c0 + cw > cols) return false
      for (let dr = 0; dr < ch; dr++) {
        ensureOccRow(r0 + dr)
        const rowArr = occupied[r0 + dr]
        for (let dc = 0; dc < cw; dc++) {
          if (rowArr[c0 + dc] !== 0) return false
        }
      }
      return true
    }
    const markPlace = (c0, r0, cw, ch) => {
      for (let dr = 0; dr < ch; dr++) {
        ensureOccRow(r0 + dr)
        const rowArr = occupied[r0 + dr]
        for (let dc = 0; dc < cw; dc++) rowArr[c0 + dc] = 1
      }
    }

    let firstFreeRow = 0
    let baseRows = 0
    const placedEntries = []
    for (const item of sizedEntries) {
      let placed = false
      for (let r = firstFreeRow; !placed; r++) {
        ensureOccRow(r)
        for (let c = 0; c <= cols - item.cellW; c++) {
          if (canPlace(c, r, item.cellW, item.cellH)) {
            markPlace(c, r, item.cellW, item.cellH)
            placedEntries.push({ entry: item.entry, col: c, row: r })
            if (r + item.cellH > baseRows) baseRows = r + item.cellH
            placed = true
            break
          }
        }
        while (firstFreeRow < occupied.length && !occupied[firstFreeRow].includes(0)) {
          firstFreeRow++
        }
      }
    }

    let curCol = 0
    let curRow = baseRows
    let bandRows = 0
    const placedAnimAtlases = []
    for (const src of animAtlasSources) {
      if (curCol > 0 && curCol + src.cols > cols) {
        curRow += bandRows
        curCol = 0
        bandRows = 0
      }
      placedAnimAtlases.push({ ...src, startCol: curCol, startRow: curRow })
      curCol += src.cols
      if (src.rows > bandRows) bandRows = src.rows
    }
    const rows = Math.max(1, curRow + bandRows)
    const atlasW = cols * TILE_SIZE
    const atlasH = rows * TILE_SIZE
    const atlasPixels = new Uint8Array(atlasW * atlasH * 4)
    this.tileStepU = TILE_SIZE / atlasW
    this.tileStepV = TILE_SIZE / atlasH

    const padU = 0.05 / atlasW
    const padV = 0.05 / atlasH

    for (const { entry, col, row } of placedEntries) {
      const ew = entry.width || TILE_SIZE
      const eh = entry.height || TILE_SIZE
      const pxBuf = entry.pixels
      const dx0 = col * TILE_SIZE
      const dy0 = row * TILE_SIZE

      for (let y = 0; y < eh; y++) {
        for (let x = 0; x < ew; x++) {
          const srcIdx = (y * ew + x) * 4
          const dstIdx = ((dy0 + y) * atlasW + (dx0 + x)) * 4
          atlasPixels[dstIdx] = pxBuf[srcIdx]
          atlasPixels[dstIdx + 1] = pxBuf[srcIdx + 1]
          atlasPixels[dstIdx + 2] = pxBuf[srcIdx + 2]
          atlasPixels[dstIdx + 3] = pxBuf[srcIdx + 3]
        }
      }

      this.uvMap.set(entry.key, {
        u0: dx0 / atlasW + padU,
        v0: dy0 / atlasH + padV,
        u1: (dx0 + ew) / atlasW - padU,
        v1: (dy0 + eh) / atlasH - padV,
      })
    }

    for (const { tex, sheet, cols: sCols, rows: sRows, count, speed, startCol, startRow } of placedAnimAtlases) {
      for (let gy = 0; gy < sRows; gy++) {
        for (let gx = 0; gx < sCols; gx++) {
          const sx0 = gx * TILE_SIZE
          const sy0 = gy * TILE_SIZE
          const dx0 = (startCol + gx) * TILE_SIZE
          const dy0 = (startRow + gy) * TILE_SIZE
          for (let py = 0; py < TILE_SIZE; py++) {
            const sy = Math.min(sheet.height - 1, sy0 + py)
            for (let px = 0; px < TILE_SIZE; px++) {
              const sx = Math.min(sheet.width - 1, sx0 + px)
              const si = (sy * sheet.width + sx) * 4
              const di = ((dy0 + py) * atlasW + (dx0 + px)) * 4
              atlasPixels[di] = sheet.pixels[si]
              atlasPixels[di + 1] = sheet.pixels[si + 1]
              atlasPixels[di + 2] = sheet.pixels[si + 2]
              atlasPixels[di + 3] = sheet.pixels[si + 3]
            }
          }
        }
      }
      const frame0UV = {
        u0: (startCol * TILE_SIZE) / atlasW + padU,
        v0: (startRow * TILE_SIZE) / atlasH + padV,
        u1: ((startCol + 1) * TILE_SIZE) / atlasW - padU,
        v1: ((startRow + 1) * TILE_SIZE) / atlasH - padV,
      }
      if (!this.uvMap.has(tex)) {
        this.uvMap.set(tex, frame0UV)
      }
      this.animAtlasMap.set(tex, { ...frame0UV, cols: sCols, rows: sRows, count, speed })
    }

    for (const { tex } of connectedSources) {
      const arr = new Array(CTM_MASKS.length)
      arr[0] = this.uvMap.get(tex) || this.uvMap.get('__missing__')
      for (let ci = 1; ci < CTM_MASKS.length; ci++) {
        arr[ci] = this.uvMap.get(`${tex}#ctm${ci}`) || arr[0]
      }
      this.connectedUvMap.set(tex, arr)
    }

    for (const { tex } of connectedSheetSources) {
      const arr = new Array(CTM_MASKS.length)
      const fallback = this.uvMap.get('__missing__')
      for (let ci = 0; ci < CTM_MASKS.length; ci++) {
        arr[ci] = this.uvMap.get(`${tex}#ctms${ci}`) || fallback
      }
      this.connectedUvMap.set(tex, arr)
    }

    for (const { tex, count } of variantAtlasSources) {
      const arr = new Array(count)
      const fallback = this.uvMap.get('__missing__')
      for (let vi = 0; vi < count; vi++) {
        arr[vi] = this.uvMap.get(`${tex}#v${vi}`) || fallback
      }
      this.variantUvMap.set(tex, arr)
      if (!this.uvMap.has(tex)) {
        this.uvMap.set(tex, arr[0] || fallback)
      }
    }

    for (const tex of blendSources) {
      const edges = new Array(BLEND_MASK_VARIANTS)
      const corners = new Array(BLEND_MASK_VARIANTS)
      const innerCorners = new Array(BLEND_MASK_VARIANTS)
      for (let v = 0; v < BLEND_MASK_VARIANTS; v++) {
        edges[v] = this.uvMap.get(`${tex}#be${v}`) || null
        corners[v] = this.uvMap.get(`${tex}#bc${v}`) || null
        innerCorners[v] = this.uvMap.get(`${tex}#bi${v}`) || null
      }
      this.blendUvMap.set(tex, { edges, corners, innerCorners })
    }

    for (const layer of WALL_GRUNGE_LAYERS) {
      const file = `grunge_${layer}.png`
      const img = this.loadPngRaw(
        this._resolveSubTexturePath('overlays', file, [OVERLAY_TEX_DIR], false),
        `overlays/${file}`
      )
      if (img && img.width >= 1 && img.height >= 1) {
        const tex = createTexture2D(this.gl, img.width, img.height, img.pixels, {
          filter: this.gl.NEAREST,
          wrap: this.gl.REPEAT,
        })
        this.grungeTextures.set(layer, { texture: tex, width: img.width, height: img.height })
      } else {
        const empty = new Uint8Array(4)
        const tex = createTexture2D(this.gl, 1, 1, empty, {
          filter: this.gl.NEAREST,
          wrap: this.gl.REPEAT,
        })
        this.grungeTextures.set(layer, { texture: tex, width: 1, height: 1 })
      }
    }

    const cellHasAlpha = new Uint8Array(cols * rows)
    for (let cr = 0; cr < rows; cr++) {
      const py0 = cr * TILE_SIZE
      const py1 = py0 + TILE_SIZE
      for (let cc = 0; cc < cols; cc++) {
        const px0 = cc * TILE_SIZE
        const px1 = px0 + TILE_SIZE
        let hasA = 0
        for (let py = py0; py < py1 && !hasA; py++) {
          const rowOff = py * atlasW
          for (let px = px0; px < px1; px++) {
            if (atlasPixels[(rowOff + px) * 4 + 3] < 250) {
              hasA = 1
              break
            }
          }
        }
        cellHasAlpha[cr * cols + cc] = hasA
      }
    }
    this.cols = cols
    this.rows = rows
    this.cellHasAlpha = cellHasAlpha
    this.texture = createTexture2D(this.gl, atlasW, atlasH, atlasPixels)
  }

  getUV(filename) {
    return this.uvMap.get(filename) || this.uvMap.get('__missing__')
  }

  getConnectedUV(filename, mask8 = 0) {
    const arr = this.connectedUvMap.get(filename)
    if (!arr) return this.getUV(filename)
    return arr[CTM_INDEX_BY_MASK[mask8 & 255]] || arr[0]
  }

  getVariantUV(filename, index = 0) {
    const arr = this.variantUvMap.get(filename)
    if (!arr || arr.length === 0) return this.getUV(filename)
    const idx = ((index | 0) % arr.length + arr.length) % arr.length
    return arr[idx]
  }

  getBlendUV(filename, isCorner = false, variant = 0) {
    const set = this.blendUvMap.get(filename)
    if (!set) return null
    const list = isCorner === 'inner'
      ? set.innerCorners
      : ((isCorner === true || isCorner === 'corner') ? set.corners : set.edges)
    if (!list || list.length === 0) return null
    return list[variant & (list.length - 1)] || list[0] || null
  }

  getGrungeTexture(layer) {
    return this.grungeTextures.get(layer)?.texture || null
  }

  getAnimAtlas(spec) {
    const key = typeof spec === 'string' ? spec : spec?.texture
    if (!key) return null
    return this.animAtlasMap.get(key) || null
  }

  getItemUV(item) {
    if (!item?.texture) return this.uvMap.get('__missing__')
    return this.uvMap.get(`items/${item.texture}`) || this.uvMap.get('__missing__')
  }

  getItemModelUV(item) {
    const tex = item?.modelTexture || item?.texture
    if (!tex) return this.uvMap.get('__missing__')
    return this.uvMap.get(`items/${tex}`) || this.uvMap.get('__missing__')
  }

  getItemPixels(item) {
    if (!item?.texture) return null
    return this.itemPixels.get(`items/${item.texture}`) || null
  }

  exportMeshData() {
    return {
      buildVersion: this.buildVersion || 1,
      cols: this.cols || 0,
      rows: this.rows || 0,
      tileStepU: this.tileStepU || 0,
      tileStepV: this.tileStepV || 0,
      cellHasAlpha: this.cellHasAlpha ? new Uint8Array(this.cellHasAlpha) : null,
      uvEntries: Array.from(this.uvMap.entries()),
      connectedEntries: Array.from(this.connectedUvMap.entries()),
      variantEntries: Array.from(this.variantUvMap.entries()),
      blendEntries: Array.from(this.blendUvMap.entries()),
      animEntries: Array.from(this.animAtlasMap.entries()),
    }
  }

  dispose() {
    const gl = this.gl
    if (gl) {
      if (this.texture) {
        gl.deleteTexture(this.texture)
        this.texture = null
      }
      for (const entry of this.entityTextures.values()) {
        if (entry?.texture) gl.deleteTexture(entry.texture)
      }
      for (const entry of this.particleTextures.values()) {
        if (entry?.texture) gl.deleteTexture(entry.texture)
      }
      for (const entry of this.uiTextures.values()) {
        if (entry?.texture) gl.deleteTexture(entry.texture)
      }
      for (const entry of this.grungeTextures.values()) {
        if (entry?.texture) gl.deleteTexture(entry.texture)
      }
    }
    this.entityTextures.clear()
    this.particleTextures.clear()
    this.uiTextures.clear()
    this.grungeTextures.clear()
    this.uvMap.clear()
    this.connectedUvMap.clear()
    this.variantUvMap.clear()
    this.blendUvMap.clear()
    this.animAtlasMap.clear()
    this.itemPixels.clear()
  }
}

export function createMeshAtlasProxy(snapshot) {
  if (!snapshot) return null
  const uvMap = new Map(snapshot.uvEntries || [])
  const connectedUvMap = new Map(snapshot.connectedEntries || [])
  const variantUvMap = new Map(snapshot.variantEntries || [])
  const blendUvMap = new Map(snapshot.blendEntries || [])
  const animAtlasMap = new Map(snapshot.animEntries || [])
  const missingUV = uvMap.get('__missing__') || { u0: 0, v0: 0, u1: 1, v1: 1 }
  return {
    buildVersion: snapshot.buildVersion || 1,
    cols: snapshot.cols || 0,
    rows: snapshot.rows || 0,
    tileStepU: snapshot.tileStepU || 0,
    tileStepV: snapshot.tileStepV || 0,
    cellHasAlpha: snapshot.cellHasAlpha || null,
    getUV(filename) {
      return uvMap.get(filename) || missingUV
    },
    getConnectedUV(filename, mask8 = 0) {
      const arr = connectedUvMap.get(filename)
      if (!arr) return uvMap.get(filename) || missingUV
      return arr[CTM_INDEX_BY_MASK[mask8 & 255]] || arr[0]
    },
    getVariantUV(filename, index = 0) {
      const arr = variantUvMap.get(filename)
      if (!arr || arr.length === 0) return uvMap.get(filename) || missingUV
      const idx = ((index | 0) % arr.length + arr.length) % arr.length
      return arr[idx]
    },
    getBlendUV(filename, isCorner = false, variant = 0) {
      const set = blendUvMap.get(filename)
      if (!set) return null
      const list = isCorner === 'inner'
        ? set.innerCorners
        : ((isCorner === true || isCorner === 'corner') ? set.corners : set.edges)
      if (!list || list.length === 0) return null
      return list[variant & (list.length - 1)] || list[0] || null
    },
    getAnimAtlas(spec) {
      const key = typeof spec === 'string' ? spec : spec?.texture
      if (!key) return null
      return animAtlasMap.get(key) || null
    },
  }
}
