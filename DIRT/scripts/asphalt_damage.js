// Seed-deterministic seamlessly tileable asphalt damage map generator & WebGL texture cache.
// Packs height (R), wrapped normal slopes dH/dx (G) and dH/dz (B), and damage class mask (A):
//   A = 0       : untouched
//   A = 1..63   : shallow dip / tire-rut depression
//   A = 64..127 : surface chip / spalled edge aggregate
//   A = 128..191: branching crack / split fissure
//   A = 192..255: deep pothole exposing gravel/sub-base

export const ASPHALT_DMG_SIZE = 512
export const ASPHALT_DMG_WORLD_BLOCKS = 32 // 16 px per block exact voxel parity
export const ASPHALT_DMG_INV_SPAN = 1.0 / ASPHALT_DMG_WORLD_BLOCKS

function mulberry32(seed) {
  let a = (seed | 0) ^ 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hash2i(x, y, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function wrapCoord(v, size) {
  const m = v % size
  return m < 0 ? m + size : m
}

function writeMinHeight(heights, masks, x, y, hVal, maskVal, size) {
  const wx = wrapCoord(x | 0, size)
  const wy = wrapCoord(y | 0, size)
  const idx = wy * size + wx
  if (hVal < heights[idx]) heights[idx] = hVal
  if (maskVal > masks[idx]) masks[idx] = maskVal
}

/**
 * Generates a seamless 512x512 RGBA byte buffer representing moderate asphalt road wear
 * (branching cracks, edge chips, and occasional potholes).
 */
export function generateAsphaltDamageData(seed = 0) {
  const size = ASPHALT_DMG_SIZE
  const total = size * size
  const heights = new Float32Array(total)
  const masks = new Uint8Array(total)
  heights.fill(1.0)

  const rand = mulberry32((seed | 0) ^ 0x51a7f31d)
  const noiseSeed = ((seed | 0) * 1664525 + 1013904223) | 0

  // 2. Coherent branching cracks / thermal & fatigue splits
  const crackStacks = []
  const primaryCracks = 30
  for (let i = 0; i < primaryCracks; i++) {
    crackStacks.push({
      x: rand() * size,
      y: rand() * size,
      angle: rand() * Math.PI * 2,
      steps: 46 + Math.floor(rand() * 92),
      isBranch: false,
      depth: 0.56 + rand() * 0.18,
    })
  }

  while (crackStacks.length > 0) {
    const c = crackStacks.pop()
    let px = c.x
    let py = c.y
    let ang = c.angle
    let turnVel = 0
    for (let s = 0; s < c.steps; s++) {
      const t = s / Math.max(1, c.steps - 1)
      const taper = t < 0.12 ? t / 0.12 : (t > 0.84 ? (1.0 - t) / 0.16 : 1.0)
      const ix = Math.round(px)
      const iy = Math.round(py)
      const coreDepth = c.depth * (0.55 + 0.45 * taper)
      const hCore = Math.max(0.24, 1.0 - coreDepth)
      writeMinHeight(heights, masks, ix, iy, hCore, 168, size)

      // Occasional crisp chipped shoulder pixel on stronger mid-sections
      if (!c.isBranch && taper > 0.45 && rand() < 0.34) {
        const sx = ix + (rand() < 0.5 ? -1 : 1)
        const sy = iy + (rand() < 0.5 ? -1 : 1)
        writeMinHeight(heights, masks, sx, sy, Math.max(0.56, hCore + 0.28), 102, size)
      }
      // Subtle hairline width on the thickest middle segment
      if (!c.isBranch && taper > 0.65 && rand() < 0.28) {
        const ox = Math.cos(ang + Math.PI * 0.5)
        const oy = Math.sin(ang + Math.PI * 0.5)
        writeMinHeight(heights, masks, Math.round(px + ox), Math.round(py + oy), hCore + 0.14, 156, size)
      }

      // Secondary forks split off coherently from the main crack path
      if (!c.isBranch && s > 10 && s < c.steps - 12 && rand() < 0.032 && crackStacks.length < 110) {
        const side = rand() < 0.5 ? -1 : 1
        crackStacks.push({
          x: px,
          y: py,
          angle: ang + side * (0.42 + rand() * 0.62),
          steps: 18 + Math.floor(rand() * 34),
          isBranch: true,
          depth: c.depth * (0.72 + rand() * 0.2),
        })
      }

      // Smooth meandering angular momentum with sharp occasional kinks
      turnVel = turnVel * 0.62 + (rand() - 0.5) * 0.34
      if (rand() < 0.09) turnVel += (rand() - 0.5) * 0.72
      ang += Math.max(-0.68, Math.min(0.68, turnVel))
      px += Math.cos(ang) * 0.85
      py += Math.sin(ang) * 0.85
    }
  }

  // 3. Surface chips / spalling aggregate patches
  const chipCount = 34
  for (let i = 0; i < chipCount; i++) {
    const cx = rand() * size
    const cy = rand() * size
    const baseR = 2.4 + rand() * 3.8
    const pSeed = (noiseSeed + i * 977) | 0
    const phase = rand() * Math.PI * 2
    const maxR = Math.ceil(baseR) + 2
    for (let dy = -maxR; dy <= maxR; dy++) {
      for (let dx = -maxR; dx <= maxR; dx++) {
        const dist = Math.hypot(dx, dy)
        const a = Math.atan2(dy, dx)
        const wobble = Math.sin(a * 3.0 + phase) * 0.65 + (hash2i(dx + 17, dy + 31, pSeed) - 0.5) * 1.1
        const eff = dist + wobble
        if (eff > baseR) continue
        const n = hash2i(Math.round(cx) + dx, Math.round(cy) + dy, pSeed + 53)
        const hVal = 0.62 + n * 0.16 + (eff / baseR) * 0.08
        writeMinHeight(heights, masks, Math.round(cx) + dx, Math.round(cy) + dy, Math.min(0.84, hVal), 98, size)
      }
    }
  }

  // 4. Occasional potholes (chipped collar -> stepped broken wall -> rough sub-base basin)
  const potholeCount = 11
  for (let i = 0; i < potholeCount; i++) {
    const cx = rand() * size
    const cy = rand() * size
    const rx = 5.2 + rand() * 6.8
    const ry = 4.6 + rand() * 6.2
    const rot = rand() * Math.PI
    const cosA = Math.cos(rot)
    const sinA = Math.sin(rot)
    const ph1 = rand() * Math.PI * 2
    const ph2 = rand() * Math.PI * 2
    const pSeed = (noiseSeed + i * 2689 + 41) | 0
    const maxR = Math.ceil(Math.max(rx, ry)) + 4
    let centerX = Math.round(cx)
    let centerY = Math.round(cy)

    for (let dy = -maxR; dy <= maxR; dy++) {
      for (let dx = -maxR; dx <= maxR; dx++) {
        const u = (dx * cosA - dy * sinA) / rx
        const v = (dx * sinA + dy * cosA) / ry
        const a = Math.atan2(v, u)
        const warp =
          Math.sin(a * 2.0 + ph1) * 0.14 +
          Math.cos(a * 3.0 + ph2) * 0.11 +
          (hash2i(dx + 64, dy + 64, pSeed) - 0.5) * 0.16
        const d = Math.hypot(u, v) + warp
        if (d > 1.24) continue

        const n = hash2i(centerX + dx, centerY + dy, pSeed + 109)
        if (d <= 0.72) {
          // Deep pothole interior basin (exposed gravel/sub-base)
          const hVal = 0.09 + n * 0.16 + (d / 0.72) * 0.10
          writeMinHeight(heights, masks, centerX + dx, centerY + dy, hVal, 232, size)
        } else if (d <= 0.94) {
          // Steep broken asphalt lip / stepped vertical edge
          const rimT = (d - 0.72) / 0.22
          const hVal = 0.30 + rimT * 0.24 + n * 0.08
          writeMinHeight(heights, masks, centerX + dx, centerY + dy, hVal, 174, size)
        } else if (n < 0.76) {
          // Outer chipped collar halo around the pothole
          const hVal = 0.64 + n * 0.18
          writeMinHeight(heights, masks, centerX + dx, centerY + dy, hVal, 106, size)
        }
      }
    }

    // Spawn 1-2 short radiating stress cracks outward from each pothole
    const radCracks = 1 + (rand() < 0.6 ? 1 : 0)
    for (let rc = 0; rc < radCracks; rc++) {
      const ca = rand() * Math.PI * 2
      let px = cx + Math.cos(ca) * rx * 0.85
      let py = cy + Math.sin(ca) * ry * 0.85
      let ang = ca + (rand() - 0.5) * 0.5
      const steps = 14 + Math.floor(rand() * 24)
      for (let s = 0; s < steps; s++) {
        const taper = 1.0 - s / steps
        writeMinHeight(heights, masks, Math.round(px), Math.round(py), 0.32 + (1.0 - taper) * 0.38, 162, size)
        ang += (rand() - 0.5) * 0.55
        px += Math.cos(ang) * 0.85
        py += Math.sin(ang) * 0.85
      }
    }
  }

  // 5. Bake RGBA texture: R=height, G=dH/dx slope, B=dH/dz slope, A=damage class mask
  const rgba = new Uint8Array(total * 4)
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size
    const yp = (y + 1) % size
    const row = y * size
    const rowM = ym * size
    const rowP = yp * size
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size
      const xp = (x + 1) % size
      const idx = row + x
      const hC = heights[idx]
      const dHdx = (heights[row + xp] - heights[row + xm]) * 2.4
      const dHdz = (heights[rowP + x] - heights[rowM + x]) * 2.4
      const o = idx * 4
      rgba[o] = Math.max(0, Math.min(255, Math.round(hC * 255)))
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(128 + dHdx * 127)))
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(128 + dHdz * 127)))
      rgba[o + 3] = masks[idx]
    }
  }

  return rgba
}

export class AsphaltDamageMap {
  constructor(gl) {
    this.gl = gl
    this.seed = null
    this.texture = null
  }

  ensureForSeed(seed) {
    const s = seed | 0
    if (this.texture && this.seed === s) return this.texture
    this.seed = s
    const gl = this.gl
    if (!gl) return null
    const data = generateAsphaltDamageData(s)
    if (!this.texture) {
      this.texture = gl.createTexture()
    }
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ASPHALT_DMG_SIZE, ASPHALT_DMG_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    return this.texture
  }

  dispose() {
    if (this.gl && this.texture) {
      this.gl.deleteTexture(this.texture)
    }
    this.texture = null
    this.seed = null
  }
}
