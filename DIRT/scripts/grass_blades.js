// Isolated, easily removable flat crossed-card grass tuft module.
// Set EXTRUDED_GRASS_ENABLED = false to disable completely without touching the rest of the mesher.
export const EXTRUDED_GRASS_ENABLED = true

// Distance culling radii (in blocks, measured to chunk center) per Performance -> Grass Quality setting.
export const GRASS_QUALITY_DIST = {
  off: 0,
  low: 22,
  high: 32,
}

// Keep legacy export name for clarity
export const GRASS_RENDER_DIST = GRASS_QUALITY_DIST.high

// Deterministic integer hash for stable per-block tuft placement across remeshes.
function grassHash(x, y, z, salt) {
  let h = (
    Math.imul(x | 0, 374761393) +
    Math.imul(y | 0, 1442695041) +
    Math.imul(z | 0, 668265263) +
    Math.imul(salt | 0, 2147483647)
  ) | 0
  h ^= h >>> 16
  h = Math.imul(h, 0x7feb352d)
  h ^= h >>> 15
  h = Math.imul(h, 0x846ca68b)
  h ^= h >>> 16
  return h >>> 0
}

/**
 * Emits a single crossed tuft (2 intersecting vertical quads = 4 triangles, rendered double-sided
 * with gl.disable(gl.CULL_FACE)) sampling an editable 16x16 alpha-cutout tuft texture.
 *
 * Future wind sway hook: encode a sentinel on the top two vertices of each plane (e.g. ou = -8.0, ov = 1.0)
 * and displace `aPosition.xz` by `sin(uTime * freq + worldPos.x + worldPos.z)` inside `vsSource`.
 */
function emitCrossTuft(
  uv,
  cx, cz,
  y0, y1,
  halfSpan,
  yaw,
  flipA, flipB,
  leanX, leanZ,
  ao, sr, sg, sb, fsr, fsg, fsb, sky,
  pushGrassVert,
  pushGrassQuadIndices
) {
  const c = Math.cos(yaw) * halfSpan
  const s = Math.sin(yaw) * halfSpan
  // Slightly skewed cross angle feels more organic than a rigid 90-degree plus sign
  const yawB = yaw + 1.48 + (flipA ? 0.18 : -0.14)
  const pc = Math.cos(yawB) * halfSpan
  const ps = Math.sin(yawB) * halfSpan

  const shBot = ao * 0.80
  const shTop = ao * 1.03
  const ou = -1.0
  const ov = -1.0

  // Plane A
  const au0 = flipA ? uv.u1 : uv.u0
  const au1 = flipA ? uv.u0 : uv.u1
  const ax0 = cx - c, az0 = cz - s
  const ax1 = cx + c, az1 = cz + s
  pushGrassVert(ax0, y0, az0, au0, uv.v1, ou, ov, shBot, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(ax1, y0, az1, au1, uv.v1, ou, ov, shBot, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(ax1 + leanX, y1, az1 + leanZ, au1, uv.v0, ou, ov, shTop, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(ax0 + leanX, y1, az0 + leanZ, au0, uv.v0, ou, ov, shTop, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassQuadIndices()

  // Plane B
  const bu0 = flipB ? uv.u1 : uv.u0
  const bu1 = flipB ? uv.u0 : uv.u1
  const bx0 = cx - pc, bz0 = cz - ps
  const bx1 = cx + pc, bz1 = cz + ps
  pushGrassVert(bx0, y0, bz0, bu0, uv.v1, ou, ov, shBot, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(bx1, y0, bz1, bu1, uv.v1, ou, ov, shBot, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(bx1 - leanZ * 0.7, y1, bz1 + leanX * 0.7, bu1, uv.v0, ou, ov, shTop, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(bx0 - leanZ * 0.7, y1, bz0 + leanX * 0.7, bu0, uv.v0, ou, ov, shTop, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassQuadIndices()
}

// Single angled overhanging rim tuft (only 2 triangles!) used where grass borders a non-grass block.
function emitOverhangCard(
  uv,
  x0, z0, x1, z1,
  outDx, outDz,
  y0, y1,
  flipU,
  ao, sr, sg, sb, fsr, fsg, fsb, sky,
  pushGrassVert,
  pushGrassQuadIndices
) {
  const u0 = flipU ? uv.u1 : uv.u0
  const u1 = flipU ? uv.u0 : uv.u1
  const shBot = ao * 0.80
  const shTop = ao * 1.03
  pushGrassVert(x0, y0, z0, u0, uv.v1, -1.0, -1.0, shBot, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(x1, y0, z1, u1, uv.v1, -1.0, -1.0, shBot, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(x1 + outDx, y1, z1 + outDz, u1, uv.v0, -1.0, -1.0, shTop, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassVert(x0 + outDx, y1, z0 + outDz, u0, uv.v0, -1.0, -1.0, shTop, sr, sg, sb, fsr, fsg, fsb, sky)
  pushGrassQuadIndices()
}

// edgeMask bits for exposed non-grass neighbors: 1 = N(-Z), 2 = E(+X), 4 = S(+Z), 8 = W(-X).
const _EDGE_DX = [0, 1, 0, -1]
const _EDGE_DZ = [-1, 0, 1, 0]

// Switching between Off / Low / High requires ZERO chunk remeshing:
// - LOW buffer: 2 fuller randomized tufts (8 tris) + up to 2 border overhang cards
// - HIGH buffer: +2 randomized tufts (8 tris) + 2 compact border filler cards (4 tris) + remaining overhang cards
export function emitExtrudedGrassPixels(
  tuftShortUV,
  tuftTallUV,
  lx, ly, lz,
  wx, wz,
  cornerAOs,
  cornerStatic,
  cornerStaticFlash,
  cornerSky,
  pushLowVert,
  pushLowQuadIndices,
  pushHighVert,
  pushHighQuadIndices,
  simplified = false,
  edgeMask = 0
) {
  if (!EXTRUDED_GRASS_ENABLED || !tuftShortUV || !tuftTallUV) return

  // Seat right at the block top surface so blades read full and lush instead of sunk underground
  const y0 = ly + 0.992

  const sampleAt = (fx, fz) => {
    const cf = fx < 0 ? 0 : (fx > 1 ? 1 : fx)
    const cg = fz < 0 ? 0 : (fz > 1 ? 1 : fz)
    const w0 = (1 - cf) * (1 - cg)
    const w1 = (1 - cf) * cg
    const w2 = cf * cg
    const w3 = cf * (1 - cg)
    return {
      ao: cornerAOs[0] * w0 + cornerAOs[1] * w1 + cornerAOs[2] * w2 + cornerAOs[3] * w3,
      sr: cornerStatic[0] * w0 + cornerStatic[3] * w1 + cornerStatic[6] * w2 + cornerStatic[9] * w3,
      sg: cornerStatic[1] * w0 + cornerStatic[4] * w1 + cornerStatic[7] * w2 + cornerStatic[10] * w3,
      sb: cornerStatic[2] * w0 + cornerStatic[5] * w1 + cornerStatic[8] * w2 + cornerStatic[11] * w3,
      fsr: cornerStaticFlash[0] * w0 + cornerStaticFlash[3] * w1 + cornerStaticFlash[6] * w2 + cornerStaticFlash[9] * w3,
      fsg: cornerStaticFlash[1] * w0 + cornerStaticFlash[4] * w1 + cornerStaticFlash[7] * w2 + cornerStaticFlash[10] * w3,
      fsb: cornerStaticFlash[2] * w0 + cornerStaticFlash[5] * w1 + cornerStaticFlash[8] * w2 + cornerStaticFlash[11] * w3,
      sky: cornerSky[0] * w0 + cornerSky[1] * w1 + cornerSky[2] * w2 + cornerSky[3] * w3,
    }
  }

  if (simplified) {
    const baseSide = grassHash(wx, ly, wz, 2411) & 1
    for (let ti = 0; ti < 2; ti++) {
      const h = grassHash(wx, ly, wz, 2503 + ti * 131)
      const side = (baseSide + ti) & 1
      const edgeA = 0.12 + ((h & 255) / 255) * 0.14
      const edgeB = 0.74 + (((h >>> 8) & 255) / 255) * 0.14
      const fx = side === 0 ? edgeA : edgeB
      const fz = ((h >>> 12) & 1) === 0 ? edgeA : edgeB
      const yaw = (((h >>> 16) & 1023) / 1024) * Math.PI * 2
      const flipA = ((h >>> 13) & 1) === 1
      const flipB = ((h >>> 14) & 1) === 1
      const leanX = ((((h >>> 2) & 15) / 15) - 0.5) * 0.08
      const leanZ = ((((h >>> 6) & 15) / 15) - 0.5) * 0.08
      const halfSpan = 0.21 + (((h >>> 26) & 15) / 15) * 0.07
      const height = 0.20 + (((h >>> 20) & 15) / 15) * 0.12
      const l = sampleAt(fx, fz)

      if (ti === 0) {
        emitCrossTuft(tuftShortUV, wx + fx, wz + fz, y0, y0 + height, halfSpan, yaw, flipA, flipB, leanX, leanZ, l.ao, l.sr, l.sg, l.sb, l.fsr, l.fsg, l.fsb, l.sky, pushLowVert, pushLowQuadIndices)
      } else {
        emitCrossTuft(tuftShortUV, wx + fx, wz + fz, y0, y0 + height, halfSpan, yaw, flipA, flipB, leanX, leanZ, l.ao, l.sr, l.sg, l.sb, l.fsr, l.fsg, l.fsb, l.sky, pushHighVert, pushHighQuadIndices)
      }
    }
    return
  }

  // 4 main interior tufts with full 360-deg random yaw, horizontal flips, outward flare, and fuller size
  for (let ti = 0; ti < 4; ti++) {
    const h = grassHash(wx, ly, wz, 1301 + ti * 197)
    const qx = (ti === 0 || ti === 2) ? 0.27 : 0.73
    const qz = (ti === 0 || ti === 3) ? 0.27 : 0.73
    const jx = (((h & 255) / 255) - 0.5) * 0.34
    const jz = ((((h >>> 8) & 255) / 255) - 0.5) * 0.34
    const fx = Math.max(0.10, Math.min(0.90, qx + jx))
    const fz = Math.max(0.10, Math.min(0.90, qz + jz))

    const yaw = (((h >>> 12) & 1023) / 1024) * Math.PI * 2
    const flipA = ((h >>> 22) & 1) === 1
    const flipB = ((h >>> 23) & 1) === 1
    const leanX = ((((h >>> 3) & 15) / 15) - 0.5) * 0.11
    const leanZ = ((((h >>> 7) & 15) / 15) - 0.5) * 0.11

    const isTall = (((h >>> 24) & 3) !== 0) || ti === 1 || ti === 3
    const uv = isTall ? tuftTallUV : tuftShortUV
    const halfSpan = (isTall ? 0.38 : 0.33) + (((h >>> 26) & 15) / 15) * 0.12
    const height = (isTall ? 0.48 : 0.34) + (((h >>> 20) & 15) / 15) * 0.22
    const l = sampleAt(fx, fz)

    if (ti < 2) {
      emitCrossTuft(uv, wx + fx, wz + fz, y0, y0 + height, halfSpan, yaw, flipA, flipB, leanX, leanZ, l.ao, l.sr, l.sg, l.sb, l.fsr, l.fsg, l.fsb, l.sky, pushLowVert, pushLowQuadIndices)
    } else {
      emitCrossTuft(uv, wx + fx, wz + fz, y0, y0 + height, halfSpan, yaw, flipA, flipB, leanX, leanZ, l.ao, l.sr, l.sg, l.sb, l.fsr, l.fsg, l.fsb, l.sky, pushHighVert, pushHighQuadIndices)
    }
  }

  // Extra compact border filler tufts on HIGH (2 tiny single cards = 4 tris total) so block borders feel lush and gap-free
  for (let bi = 0; bi < 2; bi++) {
    const hb = grassHash(wx, ly, wz, 4219 + bi * 227)
    const side = (hb & 3)
    const off = 0.20 + (((hb >>> 8) & 255) / 255) * 0.60
    const span = 0.24 + (((hb >>> 16) & 15) / 15) * 0.12
    const height = 0.22 + (((hb >>> 20) & 15) / 15) * 0.14
    const flipU = ((hb >>> 24) & 1) === 1
    let fx, fz, tx, tz
    if (side === 0) { fx = off; fz = 0.08; tx = span; tz = 0.05 }
    else if (side === 1) { fx = 0.92; fz = off; tx = 0.05; tz = span }
    else if (side === 2) { fx = off; fz = 0.92; tx = span; tz = -0.05 }
    else { fx = 0.08; fz = off; tx = -0.05; tz = span }
    const l = sampleAt(fx, fz)
    emitOverhangCard(
      tuftShortUV,
      wx + fx - tx, wz + fz - tz,
      wx + fx + tx, wz + fz + tz,
      _EDGE_DX[side] * 0.08, _EDGE_DZ[side] * 0.08,
      y0, y0 + height, flipU,
      l.ao, l.sr, l.sg, l.sb, l.fsr, l.fsg, l.fsb, l.sky,
      pushHighVert, pushHighQuadIndices
    )
  }

  // Overhanging small tufts spilling gently across borders onto adjacent non-grass blocks (2 tris/edge!)
  if (edgeMask !== 0) {
    let emittedLow = 0
    for (let d = 0; d < 4; d++) {
      if ((edgeMask & (1 << d)) === 0) continue
      const he = grassHash(wx, ly, wz, 5107 + d * 313)
      const slide = 0.26 + (((he & 255) / 255) * 0.48)
      const halfW = 0.28 + (((he >>> 8) & 15) / 15) * 0.14
      const height = 0.20 + (((he >>> 12) & 15) / 15) * 0.13
      const tilt = 0.10 + (((he >>> 16) & 15) / 15) * 0.10
      const flipU = ((he >>> 20) & 1) === 1
      let x0, z0, x1, z1, l
      if (d === 0) { // N (-Z)
        x0 = wx + slide - halfW; x1 = wx + slide + halfW; z0 = z1 = wz + 0.01
        l = sampleAt(slide, 0.02)
      } else if (d === 1) { // E (+X)
        x0 = x1 = wx + 0.99; z0 = wz + slide - halfW; z1 = wz + slide + halfW
        l = sampleAt(0.98, slide)
      } else if (d === 2) { // S (+Z)
        x0 = wx + slide - halfW; x1 = wx + slide + halfW; z0 = z1 = wz + 0.99
        l = sampleAt(slide, 0.98)
      } else { // W (-X)
        x0 = x1 = wx + 0.01; z0 = wz + slide - halfW; z1 = wz + slide + halfW
        l = sampleAt(0.02, slide)
      }
      const dx = _EDGE_DX[d] * tilt
      const dz = _EDGE_DZ[d] * tilt
      if (emittedLow < 2) {
        emitOverhangCard(tuftShortUV, x0, z0, x1, z1, dx, dz, y0, y0 + height, flipU, l.ao, l.sr, l.sg, l.sb, l.fsr, l.fsg, l.fsb, l.sky, pushLowVert, pushLowQuadIndices)
        emittedLow++
      } else {
        emitOverhangCard(tuftShortUV, x0, z0, x1, z1, dx, dz, y0, y0 + height, flipU, l.ao, l.sr, l.sg, l.sb, l.fsr, l.fsg, l.fsb, l.sky, pushHighVert, pushHighQuadIndices)
      }
    }
  }
}
