/**
 * Procedural smooth-curved classic 1990s midsize sedan mesh generator.
 * Shared by both Project Noclip (WebGL BlockEntityRenderer) and Reality Forge (Three.js).
 *
 * Coordinate convention (facing === 0):
 *   Anchor voxel center at (0, 0, 0), ground flush at y = 0.0
 *   Front = +Z (+2.24), Rear = -Z (-2.24)
 *   Left = +X (+0.92), Right = -X (-0.92)
 *   Up = +Y (1.44 roof crown)
 */

export const CLASSIC_CAR_COLORS = [
  { name: 'Burgundy Metallic', hex: '#7a1f2d', rgb: [0.478, 0.122, 0.176] },
  { name: 'Deep Teal',         hex: '#1c5a63', rgb: [0.110, 0.353, 0.388] },
  { name: 'Forest Green',      hex: '#224735', rgb: [0.133, 0.278, 0.208] },
  { name: 'Navy Blue',         hex: '#1d3258', rgb: [0.114, 0.196, 0.345] },
  { name: 'Champagne Gold',    hex: '#b8a582', rgb: [0.722, 0.647, 0.510] },
  { name: 'Pewter Silver',     hex: '#9da5ae', rgb: [0.616, 0.647, 0.682] },
  { name: 'Oxford White',      hex: '#e4e2da', rgb: [0.894, 0.886, 0.855] },
  { name: 'Charcoal Grey',     hex: '#3b4048', rgb: [0.231, 0.251, 0.282] },
  { name: 'Slate Blue',        hex: '#4f6d8c', rgb: [0.310, 0.427, 0.549] },
  { name: 'Cardinal Red',      hex: '#a82328', rgb: [0.659, 0.137, 0.157] },
  { name: 'Hunter Green',      hex: '#2d5a42', rgb: [0.176, 0.353, 0.259] },
  { name: 'Desert Sand',       hex: '#cbb795', rgb: [0.796, 0.718, 0.584] },
  { name: 'Plum Berry',        hex: '#4d2b46', rgb: [0.302, 0.169, 0.275] },
  { name: 'Cobalt Blue',       hex: '#294c8a', rgb: [0.161, 0.298, 0.541] },
  { name: 'Dusty Rose',        hex: '#8f5f66', rgb: [0.561, 0.373, 0.400] },
  { name: 'Midnight Black',    hex: '#1c1f26', rgb: [0.110, 0.122, 0.149] },
]

// UV rectangles inside assets/textures/entities/classic_car.png (256x256, v=0 top)
const UV = {
  PAINT:     [0.006, 0.006, 0.494, 0.494],
  HEADLIGHT: [0.506, 0.006, 0.744, 0.244],
  AMBER:     [0.756, 0.006, 0.869, 0.244],
  REVERSE:   [0.881, 0.006, 0.994, 0.244],
  TAILLIGHT: [0.506, 0.256, 0.744, 0.494],
  CHROME:    [0.756, 0.256, 0.994, 0.494],
  TREAD:     [0.006, 0.506, 0.244, 0.744],
  SIDEWALL:  [0.256, 0.506, 0.494, 0.744],
  ALLOY:     [0.506, 0.506, 0.744, 0.744],
  GRILLE:    [0.756, 0.506, 0.994, 0.744],
  GLASS:     [0.006, 0.756, 0.244, 0.994],
  TRIM:      [0.256, 0.756, 0.494, 0.994],
  VELOUR:    [0.506, 0.756, 0.744, 0.870],
  DASH:      [0.506, 0.880, 0.744, 0.994],
  PLATE:     [0.754, 0.754, 0.996, 0.871],
  UNDERBODY: [0.756, 0.881, 0.994, 0.994],
}

// 4 classic 1990s vehicle body styles stored in meta bits 2..3 ((meta >> 2) & 3)
export const CLASSIC_CAR_STYLES = [
  {
    id: 'sedan',
    name: '90s Sedan',
    wheelR: 0.335,
    wheelZF: 1.32,
    wheelZR: -1.32,
    bodyPivotY: 0.55,
    driverPos: [0.36, 0.55, -0.08],
    boxes: [
      [-0.92, 0.00, -2.24,  0.92, 0.86,  2.24],
      [-0.84, 0.86, -1.28,  0.84, 1.44,  0.72],
    ],
  },
  {
    id: 'coupe',
    name: '90s Coupe',
    wheelR: 0.335,
    wheelZF: 1.34,
    wheelZR: -1.30,
    bodyPivotY: 0.50,
    driverPos: [0.36, 0.49, -0.14],
    boxes: [
      [-0.93, 0.00, -2.18,  0.93, 0.82,  2.20],
      [-0.82, 0.82, -1.16,  0.82, 1.31,  0.54],
    ],
  },
  {
    id: 'suv',
    name: '90s SUV',
    wheelR: 0.385,
    wheelZF: 1.38,
    wheelZR: -1.34,
    bodyPivotY: 0.68,
    driverPos: [0.38, 0.72,  0.02],
    boxes: [
      [-0.95, 0.00, -2.22,  0.95, 0.99,  2.22],
      [-0.88, 0.99, -2.10,  0.88, 1.75,  0.82],
    ],
  },
  {
    id: 'truck',
    name: '90s Pickup',
    wheelR: 0.380,
    wheelZF: 1.44,
    wheelZR: -1.38,
    bodyPivotY: 0.68,
    driverPos: [0.38, 0.71,  0.22],
    boxes: [
      [-0.96, 0.00, -2.30,  0.96, 0.98,  2.28],
      [-0.88, 0.98, -0.28,  0.88, 1.73,  0.88],
    ],
  },
]

function rotateBoxFacing(box, facing) {
  const [x0, y0, z0, x1, y1, z1] = box
  const f = facing & 3
  if (f === 0) return [x0, y0, z0, x1, y1, z1]
  if (f === 1) return [-z1, y0, x0, -z0, y1, x1]
  if (f === 2) return [-x1, y0, -z1, -x0, y1, -z0]
  return [z0, y0, -x1, z1, y1, -x0]
}

const _rotatedBoxesByStyle = CLASSIC_CAR_STYLES.map((st) =>
  [0, 1, 2, 3].map((f) => st.boxes.map((b) => rotateBoxFacing(b, f)))
)

export function getClassicCarCollisionBoxes(facing = 0, styleIdx = 0) {
  const si = ((styleIdx | 0) % CLASSIC_CAR_STYLES.length + CLASSIC_CAR_STYLES.length) % CLASSIC_CAR_STYLES.length
  return _rotatedBoxesByStyle[si][facing & 3]
}

export function getClassicCarBodyStyle(meta = 0) {
  return ((meta >> 2) & 3) % CLASSIC_CAR_STYLES.length
}

export function getClassicCarColor(meta = 0) {
  const idx = ((meta >> 4) & 15) % CLASSIC_CAR_COLORS.length
  return CLASSIC_CAR_COLORS[idx]
}

// Wheel constants
const WHEEL_Z_F = 1.32
const WHEEL_Z_R = -1.32
const WHEEL_X = 0.805
const WHEEL_R = 0.335
const WHEEL_W = 0.215
const WELL_R = 0.388

class MeshBuilder {
  constructor() {
    this.pos = []
    this.nor = []
    this.uv = []
    this.flg = [] // 3 floats per vertex: [paintMask, emissive, glass]
    this.wtag = [] // 1 float per vertex: 0=sprung body, 1=front wheel, 2=rear wheel, 3=unsprung static
    this.currentWTag = 0
    this.idx = []
  }

  pushVert(x, y, z, nx, ny, nz, u, v, paint = 0, emissive = 0, glass = 0) {
    const id = (this.pos.length / 3) | 0
    this.pos.push(x, y, z)
    const len = Math.hypot(nx, ny, nz) || 1
    this.nor.push(nx / len, ny / len, nz / len)
    this.uv.push(u, v)
    this.flg.push(paint, emissive, glass)
    this.wtag.push(this.currentWTag)
    return id
  }

  // Ensures outward CCW winding relative to reference normal (rx, ry, rz)
  quad(p0, p1, p2, p3, uvRect, mat, rx = null, ry = null, rz = null, smoothNorms = null) {
    const [u0, v0, u1, v1] = uvRect
    const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2]
    const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2]
    let fnx = e1y * e2z - e1z * e2y
    let fny = e1z * e2x - e1x * e2z
    let fnz = e1x * e2y - e1y * e2x
    if (fnx * fnx + fny * fny + fnz * fnz < 1e-12) return

    let pts = [p0, p1, p2, p3]
    let uvs = [[u0, v1], [u1, v1], [u1, v0], [u0, v0]]
    let sn = smoothNorms
    if (rx !== null) {
      const dot = fnx * rx + fny * ry + fnz * rz
      if (dot < 0) {
        pts = [p0, p3, p2, p1]
        uvs = [[u0, v1], [u0, v0], [u1, v0], [u1, v1]]
        if (sn) sn = [sn[0], sn[3], sn[2], sn[1]]
        fnx = -fnx; fny = -fny; fnz = -fnz
      }
    }

    const paint = mat.paint || 0
    const emis = mat.emissive || 0
    const glass = mat.glass || 0
    const base = (this.pos.length / 3) | 0
    for (let i = 0; i < 4; i++) {
      const n = sn ? sn[i] : [fnx, fny, fnz]
      this.pushVert(pts[i][0], pts[i][1], pts[i][2], n[0], n[1], n[2], uvs[i][0], uvs[i][1], paint, emis, glass)
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  tri(p0, p1, p2, uv0, uv1, uv2, mat, rx = null, ry = null, rz = null, smoothNorms = null) {
    const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2]
    const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2]
    let fnx = e1y * e2z - e1z * e2y
    let fny = e1z * e2x - e1x * e2z
    let fnz = e1x * e2y - e1y * e2x
    if (fnx * fnx + fny * fny + fnz * fnz < 1e-12) return

    let pts = [p0, p1, p2]
    let uvs = [uv0, uv1, uv2]
    let sn = smoothNorms
    if (rx !== null) {
      if (fnx * rx + fny * ry + fnz * rz < 0) {
        pts = [p0, p2, p1]
        uvs = [uv0, uv2, uv1]
        if (sn) sn = [sn[0], sn[2], sn[1]]
        fnx = -fnx; fny = -fny; fnz = -fnz
      }
    }
    const paint = mat.paint || 0
    const emis = mat.emissive || 0
    const glass = mat.glass || 0
    const base = (this.pos.length / 3) | 0
    for (let i = 0; i < 3; i++) {
      const n = sn ? sn[i] : [fnx, fny, fnz]
      this.pushVert(pts[i][0], pts[i][1], pts[i][2], n[0], n[1], n[2], uvs[i][0], uvs[i][1], paint, emis, glass)
    }
    this.idx.push(base, base + 1, base + 2)
  }

  // Axis-aligned or oriented box with optional tilt around X/Y/Z
  box(cx, cy, cz, sx, sy, sz, uvRect, mat, rx = 0, ry = 0, rz = 0) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5
    const corners = [
      [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
      [-hx, -hy,  hz], [hx, -hy,  hz], [hx, hy,  hz], [-hx, hy,  hz],
    ]
    const crx = Math.cos(rx), srx = Math.sin(rx)
    const cry = Math.cos(ry), sry = Math.sin(ry)
    const crz = Math.cos(rz), srz = Math.sin(rz)
    const xf = (p) => {
      let [x, y, z] = p
      if (rx) { const ny = y * crx - z * srx; const nz = y * srx + z * crx; y = ny; z = nz }
      if (ry) { const nx = x * cry + z * sry; const nz = -x * sry + z * cry; x = nx; z = nz }
      if (rz) { const nx = x * crz - y * srz; const ny = x * srz + y * crz; x = nx; y = ny }
      return [x + cx, y + cy, z + cz]
    }
    const rn = (n) => {
      let [x, y, z] = n
      if (rx) { const ny = y * crx - z * srx; const nz = y * srx + z * crx; y = ny; z = nz }
      if (ry) { const nx = x * cry + z * sry; const nz = -x * sry + z * cry; x = nx; z = nz }
      if (rz) { const nx = x * crz - y * srz; const ny = x * srz + y * crz; x = nx; y = ny }
      return [x, y, z]
    }
    const v = corners.map(xf)
    const faces = [
      [4, 5, 6, 7, [0, 0, 1]],
      [1, 0, 3, 2, [0, 0, -1]],
      [5, 1, 2, 6, [1, 0, 0]],
      [0, 4, 7, 3, [-1, 0, 0]],
      [7, 6, 2, 3, [0, 1, 0]],
      [0, 1, 5, 4, [0, -1, 0]],
    ]
    for (const [a, b, c, d, n] of faces) {
      const wn = rn(n)
      this.quad(v[a], v[b], v[c], v[d], uvRect, mat, wn[0], wn[1], wn[2])
    }
  }

  // Smooth lofted closed or open ring stack: rings[r][s] = [x, y, z]
  loft(rings, uvRect, mat, closed = true, smooth = true, outwardSign = 1) {
    const numR = rings.length
    if (numR < 2) return
    const numS = rings[0].length
    const [u0, v0, u1, v1] = uvRect

    // Compute per-vertex smooth normals
    const norms = []
    if (smooth) {
      for (let r = 0; r < numR; r++) {
        const rn = []
        for (let s = 0; s < numS; s++) rn.push([0, 0, 0])
        norms.push(rn)
      }
      const addNorm = (r, s, nx, ny, nz) => {
        norms[r][s][0] += nx; norms[r][s][1] += ny; norms[r][s][2] += nz
      }
      const sLimit = closed ? numS : numS - 1
      for (let r = 0; r < numR - 1; r++) {
        for (let s = 0; s < sLimit; s++) {
          const s2 = (s + 1) % numS
          const p0 = rings[r][s], p1 = rings[r][s2], p2 = rings[r + 1][s2], p3 = rings[r + 1][s]
          const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2]
          const e2x = p3[0] - p0[0], e2y = p3[1] - p0[1], e2z = p3[2] - p0[2]
          const nx = (e1y * e2z - e1z * e2y) * outwardSign
          const ny = (e1z * e2x - e1x * e2z) * outwardSign
          const nz = (e1x * e2y - e1y * e2x) * outwardSign
          addNorm(r, s, nx, ny, nz)
          addNorm(r, s2, nx, ny, nz)
          addNorm(r + 1, s2, nx, ny, nz)
          addNorm(r + 1, s, nx, ny, nz)
        }
      }
      for (let r = 0; r < numR; r++) {
        for (let s = 0; s < numS; s++) {
          const n = norms[r][s]
          const l = Math.hypot(n[0], n[1], n[2]) || 1
          n[0] /= l; n[1] /= l; n[2] /= l
        }
      }
    }

    const sLimit = closed ? numS : numS - 1
    for (let r = 0; r < numR - 1; r++) {
      const tv0 = v0 + (v1 - v0) * (r / (numR - 1))
      const tv1 = v0 + (v1 - v0) * ((r + 1) / (numR - 1))
      for (let s = 0; s < sLimit; s++) {
        const s2 = (s + 1) % numS
        const tu0 = u0 + (u1 - u0) * (s / sLimit)
        const tu1 = u0 + (u1 - u0) * ((s + 1) / sLimit)
        const p0 = rings[r][s], p1 = rings[r][s2], p2 = rings[r + 1][s2], p3 = rings[r + 1][s]
        if (smooth) {
          const b = (this.pos.length / 3) | 0
          const paint = mat.paint || 0, emis = mat.emissive || 0, glass = mat.glass || 0
          this.pushVert(p0[0], p0[1], p0[2], norms[r][s][0], norms[r][s][1], norms[r][s][2], tu0, tv0, paint, emis, glass)
          this.pushVert(p1[0], p1[1], p1[2], norms[r][s2][0], norms[r][s2][1], norms[r][s2][2], tu1, tv0, paint, emis, glass)
          this.pushVert(p2[0], p2[1], p2[2], norms[r + 1][s2][0], norms[r + 1][s2][1], norms[r + 1][s2][2], tu1, tv1, paint, emis, glass)
          this.pushVert(p3[0], p3[1], p3[2], norms[r + 1][s][0], norms[r + 1][s][1], norms[r + 1][s][2], tu0, tv1, paint, emis, glass)
          if (outwardSign > 0) {
            this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3)
          } else {
            this.idx.push(b, b + 2, b + 1, b, b + 3, b + 2)
          }
        } else {
          this.quad(p0, p1, p2, p3, [tu0, tv0, tu1, tv1], mat)
        }
      }
    }
  }

  // Smooth cylinder along X axis (wheels, axles, steering column, exhaust)
  cylX(cx, cy, cz, r0, r1, len, segs, uvRect, mat, cap0 = true, cap1 = true) {
    const hx = len * 0.5
    const rings = [[], []]
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      const ca = Math.cos(a), sa = Math.sin(a)
      rings[0].push([cx - hx, cy + sa * r0, cz + ca * r0])
      rings[1].push([cx + hx, cy + sa * r1, cz + ca * r1])
    }
    this.loft(rings, uvRect, mat, true, true, 1)
    if (cap0) {
      const uc = (uvRect[0] + uvRect[2]) * 0.5, vc = (uvRect[1] + uvRect[3]) * 0.5
      const ru = (uvRect[2] - uvRect[0]) * 0.48, rv = (uvRect[3] - uvRect[1]) * 0.48
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2
        const a1 = ((s + 1) / segs) * Math.PI * 2
        this.tri(
          [cx - hx, cy, cz],
          [cx - hx, cy + Math.sin(a1) * r0, cz + Math.cos(a1) * r0],
          [cx - hx, cy + Math.sin(a0) * r0, cz + Math.cos(a0) * r0],
          [uc, vc],
          [uc + Math.cos(a1) * ru, vc + Math.sin(a1) * rv],
          [uc + Math.cos(a0) * ru, vc + Math.sin(a0) * rv],
          mat, -1, 0, 0
        )
      }
    }
    if (cap1) {
      const uc = (uvRect[0] + uvRect[2]) * 0.5, vc = (uvRect[1] + uvRect[3]) * 0.5
      const ru = (uvRect[2] - uvRect[0]) * 0.48, rv = (uvRect[3] - uvRect[1]) * 0.48
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2
        const a1 = ((s + 1) / segs) * Math.PI * 2
        this.tri(
          [cx + hx, cy, cz],
          [cx + hx, cy + Math.sin(a0) * r1, cz + Math.cos(a0) * r1],
          [cx + hx, cy + Math.sin(a1) * r1, cz + Math.cos(a1) * r1],
          [uc, vc],
          [uc + Math.cos(a0) * ru, vc + Math.sin(a0) * rv],
          [uc + Math.cos(a1) * ru, vc + Math.sin(a1) * rv],
          mat, 1, 0, 0
        )
      }
    }
  }

  // Smooth cylinder along Z axis (exhaust tips, lamps)
  cylZ(cx, cy, cz, r0, r1, len, segs, uvRect, mat, cap0 = true, cap1 = true) {
    const hz = len * 0.5
    const rings = [[], []]
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      const ca = Math.cos(a), sa = Math.sin(a)
      rings[0].push([cx + ca * r0, cy + sa * r0, cz - hz])
      rings[1].push([cx + ca * r1, cy + sa * r1, cz + hz])
    }
    this.loft(rings, uvRect, mat, true, true, -1)
    if (cap0) {
      const uc = (uvRect[0] + uvRect[2]) * 0.5, vc = (uvRect[1] + uvRect[3]) * 0.5
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2, a1 = ((s + 1) / segs) * Math.PI * 2
        this.tri([cx, cy, cz - hz], [cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0, cz - hz], [cx + Math.cos(a1) * r0, cy + Math.sin(a1) * r0, cz - hz], [uc, vc], [uc, vc], [uc, vc], mat, 0, 0, -1)
      }
    }
    if (cap1) {
      const uc = (uvRect[0] + uvRect[2]) * 0.5, vc = (uvRect[1] + uvRect[3]) * 0.5
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2, a1 = ((s + 1) / segs) * Math.PI * 2
        this.tri([cx, cy, cz + hz], [cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1, cz + hz], [cx + Math.cos(a0) * r1, cy + Math.sin(a0) * r1, cz + hz], [uc, vc], [uc, vc], [uc, vc], mat, 0, 0, 1)
      }
    }
  }
}

const MAT_PAINT     = { paint: 1, emissive: 0, glass: 0 }
const MAT_TRIM      = { paint: 0, emissive: 0, glass: 0 }
const MAT_CHROME    = { paint: 0, emissive: 0, glass: 0 }
const MAT_GLASS     = { paint: 0, emissive: 0, glass: 1 }
const MAT_EMIT_LIT  = { paint: 0, emissive: 1, glass: 0 }
const MAT_INTERIOR  = { paint: 0, emissive: 0, glass: 0 }

function lerp(a, b, t) { return a + (b - a) * t }

function buildWheel(mb, cx, cy, cz, isLeft, wheelTag = 0) {
  const prevTag = mb.currentWTag
  mb.currentWTag = wheelTag
  const sgn = isLeft ? 1 : -1
  const outerX = cx + sgn * (WHEEL_W * 0.5)
  const innerX = cx - sgn * (WHEEL_W * 0.5)
  const segs = 24

  // Smooth toroidal-shoulder tire profile (cross-section from inner bead -> sidewall -> shoulder -> tread -> shoulder -> sidewall -> outer bead)
  const rimR = 0.215
  const profile = [
    [-WHEEL_W * 0.44, rimR],
    [-WHEEL_W * 0.50, rimR + 0.032],
    [-WHEEL_W * 0.51, WHEEL_R - 0.055],
    [-WHEEL_W * 0.43, WHEEL_R - 0.012],
    [-WHEEL_W * 0.22, WHEEL_R],
    [ WHEEL_W * 0.22, WHEEL_R],
    [ WHEEL_W * 0.43, WHEEL_R - 0.012],
    [ WHEEL_W * 0.51, WHEEL_R - 0.055],
    [ WHEEL_W * 0.50, rimR + 0.032],
    [ WHEEL_W * 0.44, rimR],
  ]

  // Build tread band separately for clean tread UV
  const treadRings = []
  for (let pi = 3; pi <= 6; pi++) {
    const [ox, rad] = profile[pi]
    const ring = []
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      ring.push([cx + ox, cy + Math.sin(a) * rad, cz + Math.cos(a) * rad])
    }
    treadRings.push(ring)
  }
  mb.loft(treadRings, UV.TREAD, MAT_TRIM, true, true, -1)

  // Inner & outer curved sidewalls
  const innerSw = []
  for (let pi = 0; pi <= 3; pi++) {
    const [ox, rad] = profile[pi]
    const ring = []
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      ring.push([cx + ox, cy + Math.sin(a) * rad, cz + Math.cos(a) * rad])
    }
    innerSw.push(ring)
  }
  mb.loft(innerSw, UV.SIDEWALL, MAT_TRIM, true, true, -1)

  const outerSw = []
  for (let pi = 6; pi < profile.length; pi++) {
    const [ox, rad] = profile[pi]
    const ring = []
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      ring.push([cx + ox, cy + Math.sin(a) * rad, cz + Math.cos(a) * rad])
    }
    outerSw.push(ring)
  }
  mb.loft(outerSw, UV.SIDEWALL, MAT_TRIM, true, true, -1)

  // Alloy outer lip ring (deep dish rim)
  const lipX0 = outerX - sgn * 0.042
  const lipX1 = outerX - sgn * 0.012
  const lipProfile = [
    [lipX0, rimR - 0.032],
    [lipX1, rimR - 0.010],
    [lipX1, rimR + 0.008],
    [outerX - sgn * 0.002, rimR + 0.004],
    [outerX - sgn * 0.010, rimR - 0.022],
  ]
  const lipRings = lipProfile.map(([px, pr]) => {
    const ring = []
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      ring.push([px, cy + Math.sin(a) * pr, cz + Math.cos(a) * pr])
    }
    return ring
  })
  mb.loft(lipRings, UV.ALLOY, MAT_CHROME, true, true, isLeft ? -1 : 1)

  // Dark inner barrel backing + brake disc rotor + static unsprung caliper
  mb.cylX(innerX + sgn * 0.08, cy, cz, rimR - 0.015, rimR - 0.015, 0.14, 16, UV.UNDERBODY, MAT_TRIM, true, true)
  mb.cylX(outerX - sgn * 0.085, cy, cz, 0.155, 0.155, 0.022, 16, UV.ALLOY, MAT_CHROME, true, true)
  mb.currentWTag = 3
  mb.box(outerX - sgn * 0.078, cy + 0.055, cz + 0.115, 0.04, 0.08, 0.06, UV.GRILLE, MAT_TRIM)
  mb.currentWTag = wheelTag

  // 5 sculpted classic 90s alloy spokes
  const spokeX = outerX - sgn * 0.036
  for (let k = 0; k < 5; k++) {
    const ang = (k / 5) * Math.PI * 2 + 0.18
    const dy = Math.sin(ang) * 0.115
    const dz = Math.cos(ang) * 0.115
    mb.box(spokeX, cy + dy, cz + dz, 0.032, 0.16, 0.052, UV.ALLOY, MAT_CHROME, -ang + Math.PI * 0.5, 0, 0)
  }

  // Center hub cap + 5 lug nuts
  mb.cylX(outerX - sgn * 0.028, cy, cz, 0.052, 0.042, 0.032, 12, UV.ALLOY, MAT_CHROME, false, true)
  mb.cylX(outerX - sgn * 0.016, cy, cz, 0.024, 0.024, 0.012, 10, UV.CHROME, MAT_CHROME, false, true)
  for (let k = 0; k < 5; k++) {
    const ang = (k / 5) * Math.PI * 2 + 0.18
    mb.cylX(outerX - sgn * 0.028, cy + Math.sin(ang) * 0.068, cz + Math.cos(ang) * 0.068, 0.010, 0.010, 0.018, 6, UV.CHROME, MAT_CHROME, false, true)
  }
  mb.currentWTag = prevTag
}

// Evaluate vertical wheel arch cut height at a given z
function archFloorY(z, baseY) {
  let y = baseY
  for (const wz of [WHEEL_Z_F, WHEEL_Z_R]) {
    const dz = Math.abs(z - wz)
    if (dz < WELL_R) {
      const h = WHEEL_R + Math.sqrt(Math.max(0, WELL_R * WELL_R - dz * dz)) * 0.96
      if (h > y) y = h
    }
  }
  return y
}

// Smooth classic 90s sedan side/belt/hood/trunk profile heights
function getLowerTopY(z) {
  if (z >= 0.72) {
    // Hood slopes gracefully down toward nose
    const t = Math.min(1, (z - 0.72) / (2.22 - 0.72))
    return 0.87 - 0.115 * Math.pow(t, 1.35) - (t > 0.86 ? 0.09 * Math.pow((t - 0.86) / 0.14, 1.6) : 0)
  }
  if (z <= -1.24) {
    // Classic 90s decklid trunk with slight downward slope
    const t = Math.min(1, (-1.24 - z) / (2.22 - 1.24))
    return 0.90 - 0.065 * Math.pow(t, 1.3) - (t > 0.86 ? 0.08 * Math.pow((t - 0.86) / 0.14, 1.6) : 0)
  }
  // Beltline subtly rises from cowl to trunk
  const t = (0.72 - z) / (0.72 - (-1.24))
  return 0.87 + 0.03 * t
}

// Body half-width tapers smoothly at nose & tail
function getBodyHalfWidth(z) {
  if (z > 1.55) {
    const t = Math.min(1, (z - 1.55) / (2.24 - 1.55))
    return 0.91 - 0.14 * Math.pow(t, 1.7)
  }
  if (z < -1.55) {
    const t = Math.min(1, (-1.55 - z) / (2.24 - 1.55))
    return 0.91 - 0.12 * Math.pow(t, 1.7)
  }
  return 0.91
}

// Sill bottom height along car length (tucked slightly higher at bumper overhangs)
function getSillY(z) {
  if (z > 1.72) return lerp(0.24, 0.285, Math.min(1, (z - 1.72) / 0.52))
  if (z < -1.70) return lerp(0.24, 0.30, Math.min(1, (-1.70 - z) / 0.54))
  return 0.23
}

// Loft painted body flanks continuously while leaving the cabin opening clear
// so no painted sheet cuts through seats, dash, steering wheel, or driver.
function loftOpenCockpitBody(mb, zs, evalRing, hoodMinZ, trunkMaxZ) {
  const rings = zs.map(evalRing)
  // Right outer flank: bottom-right (0) -> beltline-right (3)
  mb.loft(rings.map((r) => r.slice(0, 4)), UV.PAINT, MAT_PAINT, false, true, -1)
  // Left outer flank: beltline-left (7) -> bottom-left (10)
  mb.loft(rings.map((r) => r.slice(7, 11)), UV.PAINT, MAT_PAINT, false, true, -1)
  // Front hood top panel: beltline-right (3) -> crown (5) -> beltline-left (7)
  const hoodRings = []
  for (let i = 0; i < zs.length; i++) {
    if (zs[i] >= hoodMinZ - 1e-4) hoodRings.push(rings[i].slice(3, 8))
  }
  if (hoodRings.length >= 2) {
    mb.loft(hoodRings, UV.PAINT, MAT_PAINT, false, true, -1)
  }
  // Optional rear trunk decklid top panel
  if (trunkMaxZ !== null) {
    const trunkRings = []
    for (let i = 0; i < zs.length; i++) {
      if (zs[i] <= trunkMaxZ + 1e-4) trunkRings.push(rings[i].slice(3, 8))
    }
    if (trunkRings.length >= 2) {
      mb.loft(trunkRings, UV.PAINT, MAT_PAINT, false, true, -1)
    }
  }
}

// Smooth closed wrap-around C-section bumper with rounded corners, top shelf,
// tucked lower valance, and a beveled rubber rub strip seated flush to the curve.
function buildSmoothBumper(mb, endSign, baseZ, outZ, botY, topY, hw, rubY0, isChrome = false, bodyHW = null) {
  const isFront = endSign > 0
  const segs = 24
  const h = topY - botY
  const sideHW = bodyHW !== null ? Math.min(hw, bodyHW) : hw
  const backZ = baseZ - endSign * 0.24
  const faceZ = outZ - baseZ

  // 9-point rounded C-section: tucked under-chin -> rounded lower edge -> convex face -> rounded upper shoulder -> flat top shelf
  const prof = [
    [-0.18, botY + 0.012],
    [-0.06, botY],
    [ 0.015, botY + h * 0.08],
    [ 0.060, botY + h * 0.28],
    [ 0.078, botY + h * 0.52],
    [ 0.076, botY + h * 0.74],
    [ 0.048, topY - h * 0.12],
    [ 0.005, topY - h * 0.02],
    [-0.19, topY],
  ]

  const evalCurve = (u) => {
    const au = Math.abs(u)
    // Gentle rounded nose/tail sweep that pulls smoothly into the fender width
    return 1 - Math.pow(au, 3.2)
  }

  const rings = prof.map(([push, py]) => {
    const ring = []
    // Slight inward taper at very top/bottom lips so corners feel molded
    const isTuck = push < -0.05
    for (let s = 0; s <= segs; s++) {
      const u = (s / segs) * 2 - 1
      const c = evalCurve(u)
      const edgeW = lerp(sideHW, hw, Math.min(1, c * 2.2)) - (isTuck ? 0.012 : 0)
      const x = u * edgeW
      const z = baseZ + endSign * (lerp(backZ - baseZ, faceZ, c) * (isFront ? 1 : -1) + push * lerp(0.28, 1.0, c))
      ring.push([x, py, z])
    }
    return ring
  })
  mb.loft(rings, isChrome ? UV.CHROME : UV.PAINT, isChrome ? MAT_CHROME : MAT_PAINT, false, true, isFront ? 1 : -1)

  // Properly capped 4-ring beveled black rubber rub strip seated tightly onto the bumper face
  const rubH = 0.050
  const rubProf = [
    [0.062, rubY0],
    [0.088, rubY0 + 0.007],
    [0.088, rubY0 + rubH - 0.007],
    [0.062, rubY0 + rubH],
  ]
  const rubRings = rubProf.map(([push, py]) => {
    const ring = []
    for (let s = 0; s <= segs; s++) {
      const u = (s / segs) * 2 - 1
      const c = evalCurve(u)
      const x = u * (lerp(sideHW, hw, Math.min(1, c * 2.2)) + 0.006)
      const z = baseZ + endSign * (lerp(backZ - baseZ, faceZ, c) * (isFront ? 1 : -1) + push * lerp(0.25, 1.0, c))
      ring.push([x, py, z])
    }
    return ring
  })
  mb.loft(rubRings, UV.TRIM, MAT_TRIM, false, true, isFront ? 1 : -1)

  // Smooth rounded under-bumper valance return tucked cleanly beneath the bumper (no square plank!)
  const valFront = []
  const valBack = []
  for (let s = 0; s <= segs; s++) {
    const u = (s / segs) * 2 - 1
    const c = evalCurve(u)
    const w = lerp(sideHW - 0.06, hw - 0.04, Math.min(1, c * 2.2))
    const zf = baseZ + endSign * (lerp(backZ - baseZ, faceZ, c) * (isFront ? 1 : -1) - 0.14 * lerp(0.25, 1.0, c))
    const zb = baseZ - endSign * (0.28 + 0.06 * c)
    valFront.push([u * w, botY + 0.012, zf])
    valBack.push([u * (w - 0.04), botY + 0.025, zb])
  }
  mb.loft([valFront, valBack], UV.UNDERBODY, MAT_TRIM, false, true, isFront ? -1 : 1)
}

// Smooth closed rounded roof shell with rolled side rails, soft front/rear header brows,
// and a matching contoured dark headliner ceiling tucked cleanly inside.
function buildSmoothRoof(mb, stations, opts = {}) {
  const thickness = opts.thickness ?? 0.048
  const railDrop = opts.railDrop ?? 0.036
  const crownRise = opts.crownRise ?? 0.016
  const addRainGutters = Boolean(opts.rainGutters)

  // Expand stations with soft rounded front/rear header roll-down brows (rear -> front)
  const first = stations[0]
  const last = stations[stations.length - 1]
  const ext = [
    [first[0] - 0.030, first[1] - thickness * 0.90, first[2] - 0.022, true],
    [first[0] - 0.016, first[1] - thickness * 0.35, first[2] - 0.008, true],
    ...stations.map(([z, y, hw]) => [z, y, hw, false]),
    [last[0] + 0.016, last[1] - thickness * 0.35, last[2] - 0.008, true],
    [last[0] + 0.030, last[1] - thickness * 0.90, last[2] - 0.022, true],
  ]

  // 11-point smooth cross-section across X with rounded side drip-rail shoulders
  const xFrac = [-1.00, -0.96, -0.84, -0.62, -0.32, 0.00, 0.32, 0.62, 0.84, 0.96, 1.00]
  const roofRings = ext.map(([z, y, hw, isBrow]) => {
    const tDrop = isBrow ? thickness * 0.40 : thickness
    const rDrop = isBrow ? railDrop * 0.55 : railDrop
    const cRise = isBrow ? crownRise * 0.35 : crownRise
    return xFrac.map((f, idx) => {
      const af = Math.abs(f)
      if (idx === 0 || idx === xFrac.length - 1) {
        // Rolled underside return lip tucked slightly inward
        return [f * (hw - 0.014), y - tDrop, z]
      }
      if (idx === 1 || idx === xFrac.length - 2) {
        // Soft outer shoulder bead
        return [f * (hw + 0.006), y - rDrop * 0.68, z]
      }
      // Smooth parabolic dome crown across roof width
      const dome = (1 - Math.pow(af, 2.2)) * (rDrop + cRise) - rDrop
      return [f * hw, y + dome, z]
    })
  })
  mb.loft(roofRings, UV.PAINT, MAT_PAINT, false, true, -1)

  // Matching contoured dark headliner ceiling tucked neatly beneath the roof cap
  const hlXFrac = [-0.90, -0.60, -0.30, 0.00, 0.30, 0.60, 0.90]
  const hlRings = stations.map(([z, y, hw]) =>
    hlXFrac.map((f) => {
      const af = Math.abs(f)
      const dome = (1 - Math.pow(af, 2.2)) * (railDrop + crownRise * 0.65) - railDrop
      return [f * (hw - 0.018), y + dome - thickness + 0.006, z]
    })
  )
  mb.loft(hlRings, UV.UNDERBODY, MAT_INTERIOR, false, true, 1)

  // Optional curved side rain-gutter trim following the exact roof arch stations
  if (addRainGutters) {
    for (const sgn of [-1, 1]) {
      const gTop = []
      const gBot = []
      for (const [z, y, hw] of stations) {
        const gx = sgn * (hw - 0.004)
        const gy = y - railDrop * 0.62
        gTop.push([gx + sgn * 0.010, gy + 0.010, z])
        gBot.push([gx + sgn * 0.012, gy - 0.009, z])
      }
      mb.loft([gBot, gTop], UV.TRIM, MAT_TRIM, false, true, sgn > 0 ? -1 : 1)
    }
  }
}

// Smooth curved rubber gasket strip along a glass arc (replaces flat horizontal box bars)
function buildCurvedGasket(mb, pts, height = 0.036, thick = 0.032, outSign = 1) {
  const rings = [
    pts.map(([x, y, z]) => [x, y - height * 0.5, z - outSign * thick * 0.45]),
    pts.map(([x, y, z]) => [x, y - height * 0.45, z + outSign * thick * 0.55]),
    pts.map(([x, y, z]) => [x, y + height * 0.45, z + outSign * thick * 0.55]),
    pts.map(([x, y, z]) => [x, y + height * 0.5, z - outSign * thick * 0.45]),
  ]
  mb.loft(rings, UV.TRIM, MAT_TRIM, false, true, outSign)
}

function buildBodyShell(mb) {
  // Dense Z stations around wheel arches and cowl/parcel boundaries so curves are butter-smooth
  const zSet = new Set([
    -2.20, -2.14, -2.04, -1.88, -1.74, -1.62, -1.50, -1.36, -1.24, -1.10, -0.96,
    -0.84, -0.42, 0.00, 0.42, 0.72, 0.80, 0.86, 0.98, 1.10, 1.24, 1.38, 1.50,
    1.62, 1.74, 1.88, 2.04, 2.14, 2.20,
  ])
  // Add fine arch samples around both axles
  for (const wz of [WHEEL_Z_R, WHEEL_Z_F]) {
    for (let i = -8; i <= 8; i++) {
      zSet.add(Number((wz + (i / 8) * WELL_R).toFixed(3)))
    }
  }
  const zs = [...zSet].sort((a, b) => a - b)

  // Cross-section from bottom-right -> side-right -> belt-right -> crown-center -> belt-left -> side-left -> bottom-left
  const evalRing = (z) => {
    const hw = getBodyHalfWidth(z)
    const topY = getLowerTopY(z)
    const sillY = getSillY(z)
    const sideBotY = archFloorY(z, sillY)
    const midY = Math.max(sideBotY + 0.03, lerp(sillY, topY, 0.56))
    const upperY = Math.max(midY + 0.025, lerp(sillY, topY, 0.86))
    const crown = (z > 0.70 || z < -1.22) ? 0.036 : 0.005
    const swell = 0.018
    const beltW = hw - 0.055
    const botW = hw - 0.045

    return [
      [-botW,   sideBotY, z],
      [-hw - swell, midY, z],
      [-hw,     upperY,   z],
      [-beltW,  topY,     z],
      [-beltW * 0.48, topY + crown * 0.78, z],
      [0,       topY + crown, z],
      [ beltW * 0.48, topY + crown * 0.78, z],
      [ beltW,  topY,     z],
      [ hw,     upperY,   z],
      [ hw + swell, midY, z],
      [ botW,   sideBotY, z],
    ]
  }

  // Open-cockpit loft: seamless sides + hood top (z >= 0.80) + trunk decklid (z <= -1.24)
  loftOpenCockpitBody(mb, zs, evalRing, 0.80, -1.24)

  // Recessed dark wheel-well inner tubs + wheel-arch lip flares (4 wheels)
  for (const sgn of [-1, 1]) {
    for (const wz of [WHEEL_Z_F, WHEEL_Z_R]) {
      const innerX = sgn * 0.58
      const outerX = sgn * 0.905
      const segs = 18
      const wellRings = [[], []]
      for (let s = 0; s <= segs; s++) {
        const a = Math.PI * (s / segs)
        const cz = wz + Math.cos(a) * WELL_R
        const cy = WHEEL_R + Math.sin(a) * WELL_R * 0.96
        wellRings[0].push([innerX, cy, cz])
        wellRings[1].push([outerX, cy, cz])
      }
      mb.loft(wellRings, UV.UNDERBODY, MAT_TRIM, false, true, sgn > 0 ? 1 : -1)

      for (let s = 0; s < segs; s++) {
        const a0 = Math.PI * (s / segs)
        const a1 = Math.PI * ((s + 1) / segs)
        mb.tri(
          [innerX, WHEEL_R, wz],
          [innerX, WHEEL_R + Math.sin(a0) * WELL_R * 0.96, wz + Math.cos(a0) * WELL_R],
          [innerX, WHEEL_R + Math.sin(a1) * WELL_R * 0.96, wz + Math.cos(a1) * WELL_R],
          [0.82, 0.94], [0.88, 0.94], [0.82, 0.98],
          MAT_TRIM, sgn, 0, 0
        )
      }

      const flareRings = [[], []]
      for (let s = 0; s <= segs; s++) {
        const a = Math.PI * (s / segs)
        const cz = wz + Math.cos(a) * (WELL_R + 0.002)
        const cy = WHEEL_R + Math.sin(a) * (WELL_R * 0.96 + 0.002)
        const cz2 = wz + Math.cos(a) * (WELL_R + 0.048)
        const cy2 = WHEEL_R + Math.sin(a) * (WELL_R * 0.96 + 0.048)
        flareRings[0].push([sgn * 0.892, cy, cz])
        flareRings[1].push([sgn * 0.928, cy2, cz2])
      }
      mb.loft(flareRings, UV.PAINT, MAT_PAINT, false, true, sgn > 0 ? -1 : 1)
    }
  }

  // Underbody floorpan & rocker sill return strips
  mb.box(0, 0.215, 0, 1.54, 0.045, 4.10, UV.UNDERBODY, MAT_TRIM)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.84, 0.25, 0, 0.09, 0.12, 1.88, UV.PAINT, MAT_PAINT)
    mb.box(sgn * 0.81, 0.20, 0, 0.06, 0.035, 1.88, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.928, 0.505, 0.02, 0.026, 0.048, 1.92, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.922, 0.505, 1.91, 0.026, 0.048, 0.42, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.922, 0.505, -1.91, 0.026, 0.048, 0.42, UV.TRIM, MAT_TRIM)
  }

  // Recessed upper fascia backing panels (above bumper top only, tucked inside curved corners)
  mb.box(0, 0.625, 2.13, 1.38, 0.16, 0.12, UV.PAINT, MAT_PAINT)
  mb.box(0, 0.695, -2.13, 1.44, 0.22, 0.12, UV.PAINT, MAT_PAINT)

  // Smooth rounded wrap-around front & rear bumpers
  buildSmoothBumper(mb, 1, 2.02, 2.25, 0.24, 0.56, 0.895, 0.435, false, getBodyHalfWidth(1.90))
  buildSmoothBumper(mb, -1, -2.02, -2.25, 0.26, 0.59, 0.905, 0.465, false, getBodyHalfWidth(-1.90))
}

function buildGreenhouseAndRoof(mb) {
  // Smooth closed rounded roof shell with rolled rails, header brows, contoured headliner & curved rain gutters
  const roofStations = [
    [-0.98, 1.355, 0.640],
    [-0.86, 1.402, 0.660],
    [-0.50, 1.430, 0.675],
    [ 0.00, 1.442, 0.680],
    [ 0.42, 1.425, 0.670],
    [ 0.66, 1.385, 0.648],
    [ 0.78, 1.350, 0.630],
  ]
  buildSmoothRoof(mb, roofStations, { thickness: 0.048, railDrop: 0.036, crownRise: 0.016, rainGutters: true })

  // Helper for angled pillar struts from (x0,y0,z0) to (x1,y1,z1)
  const addPillar = (p0, p1, w, d, uvRect, mat) => {
    const cx = (p0[0] + p1[0]) * 0.5
    const cy = (p0[1] + p1[1]) * 0.5
    const cz = (p0[2] + p1[2]) * 0.5
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2]
    const len = Math.hypot(dx, dy, dz)
    // Build oriented quad-prism
    const ux = dx / len, uy = dy / len, uz = dz / len
    let sx = 0, sy = 0, sz = 1
    if (Math.abs(uz) > 0.85) { sx = 1; sz = 0 }
    // side = normalize(cross(u, ref))
    let bx = uy * sz - uz * sy, by = uz * sx - ux * sz, bz = ux * sy - uy * sx
    const bl = Math.hypot(bx, by, bz) || 1
    bx /= bl; by /= bl; bz /= bl
    // fwd = cross(side, u)
    const fx = by * uz - bz * uy, fy = bz * ux - bx * uz, fz = bx * uy - by * ux
    const hw = w * 0.5, hd = d * 0.5
    const r0 = [
      [p0[0] - bx * hw - fx * hd, p0[1] - by * hw - fy * hd, p0[2] - bz * hw - fz * hd],
      [p0[0] + bx * hw - fx * hd, p0[1] + by * hw - fy * hd, p0[2] + bz * hw - fz * hd],
      [p0[0] + bx * hw + fx * hd, p0[1] + by * hw + fy * hd, p0[2] + bz * hw + fz * hd],
      [p0[0] - bx * hw + fx * hd, p0[1] - by * hw + fy * hd, p0[2] - bz * hw + fz * hd],
    ]
    const r1 = [
      [p1[0] - bx * hw - fx * hd, p1[1] - by * hw - fy * hd, p1[2] - bz * hw - fz * hd],
      [p1[0] + bx * hw - fx * hd, p1[1] + by * hw - fy * hd, p1[2] + bz * hw - fz * hd],
      [p1[0] + bx * hw + fx * hd, p1[1] + by * hw + fy * hd, p1[2] + bz * hw + fz * hd],
      [p1[0] - bx * hw + fx * hd, p1[1] - by * hw + fy * hd, p1[2] - bz * hw + fz * hd],
    ]
    mb.loft([r0, r1], uvRect, mat, true, false, 1)
    void cx; void cy; void cz
  }

  for (const sgn of [-1, 1]) {
    // A-pillar (painted outer frame)
    addPillar([sgn * 0.805, 0.855, 0.84], [sgn * 0.635, 1.355, 0.72], 0.085, 0.075, UV.PAINT, MAT_PAINT)
    // B-pillar (matte black window divider like classic 90s sedans)
    addPillar([sgn * 0.810, 0.865, -0.14], [sgn * 0.670, 1.385, -0.16], 0.072, 0.095, UV.TRIM, MAT_TRIM)
    // C-pillar (thick sculpted painted classic 90s sail panel!)
    addPillar([sgn * 0.800, 0.875, -1.24], [sgn * 0.640, 1.360, -0.92], 0.125, 0.195, UV.PAINT, MAT_PAINT)
    // Upper side window frame header
    addPillar([sgn * 0.645, 1.350, 0.72], [sgn * 0.665, 1.380, -0.16], 0.045, 0.055, UV.TRIM, MAT_TRIM)
    addPillar([sgn * 0.665, 1.380, -0.16], [sgn * 0.642, 1.355, -0.92], 0.045, 0.055, UV.TRIM, MAT_TRIM)
    // Lower window beltline chrome/rubber weatherstrip molding
    mb.box(sgn * 0.835, 0.880, -0.18, 0.036, 0.028, 2.08, UV.CHROME, MAT_CHROME)
  }

  // Curved windshield/rear-window upper & lower black gasket strips
  const wsBot = [], wsTop = []
  const rwBot = [], rwTop = []
  for (let i = 0; i <= 6; i++) {
    const u = (i / 6) * 2 - 1
    const arc = (1 - u * u) * 0.038
    wsBot.push([u * 0.78, 0.875, 0.845 + arc])
    wsTop.push([u * 0.625, 1.345, 0.728 + arc * 0.8])
    const rArc = (1 - u * u) * 0.035
    rwBot.push([u * 0.76, 0.895, -1.24 - rArc])
    rwTop.push([u * 0.625, 1.340, -0.925 - rArc * 0.8])
  }
  buildCurvedGasket(mb, wsTop, 0.036, 0.036, 1)
  mb.box(0, 0.865, 0.825, 1.62, 0.042, 0.14, UV.TRIM, MAT_TRIM) // Black cowl vent panel
  buildCurvedGasket(mb, rwTop, 0.036, 0.036, -1)
  mb.box(0, 0.892, -1.27, 1.56, 0.038, 0.11, UV.TRIM, MAT_TRIM)

  // Curved semi-transparent TINTED FRONT WINDSHIELD (angled)
  mb.loft([wsBot, wsTop], UV.GLASS, MAT_GLASS, false, true, 1)

  // Curved semi-transparent TINTED REAR WINDOW
  mb.loft([rwBot, rwTop], UV.GLASS, MAT_GLASS, false, true, -1)

  // Side windows (front & rear door glass, slightly recessed behind chrome molding)
  for (const sgn of [-1, 1]) {
    // Front door window
    mb.quad(
      [sgn * 0.815, 0.885, 0.78],
      [sgn * 0.815, 0.885, -0.11],
      [sgn * 0.668, 1.352, -0.12],
      [sgn * 0.642, 1.342, 0.68],
      UV.GLASS, MAT_GLASS, sgn, 0.35, 0
    )
    // Rear door window
    mb.quad(
      [sgn * 0.815, 0.885, -0.19],
      [sgn * 0.805, 0.892, -1.16],
      [sgn * 0.645, 1.342, -0.89],
      [sgn * 0.668, 1.352, -0.20],
      UV.GLASS, MAT_GLASS, sgn, 0.35, 0
    )
  }
}

function buildInterior(mb) {
  // Floor carpet & lower door cards
  mb.box(0, 0.34, -0.15, 1.48, 0.06, 2.02, UV.UNDERBODY, MAT_INTERIOR)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.74, 0.60, -0.15, 0.06, 0.48, 1.98, UV.TRIM, MAT_INTERIOR)
  }

  // Sculpted Dashboard + instrument binnacle + glowing 90s green/amber gauges
  mb.box(0, 0.79, 0.60, 1.46, 0.24, 0.40, UV.TRIM, MAT_INTERIOR)
  mb.box(0.36, 0.90, 0.56, 0.42, 0.14, 0.28, UV.TRIM, MAT_INTERIOR) // Instrument hood
  // Gauge cluster face facing driver (-Z)
  mb.quad(
    [0.52, 0.80, 0.41],
    [0.20, 0.80, 0.41],
    [0.20, 0.92, 0.42],
    [0.52, 0.92, 0.42],
    UV.DASH, MAT_EMIT_LIT, 0, 0.1, -1
  )

  // Center console + shifter boot + knob
  mb.box(0, 0.52, 0.14, 0.24, 0.32, 1.05, UV.TRIM, MAT_INTERIOR)
  mb.cylZ(0, 0.74, 0.28, 0.02, 0.015, 0.18, 8, UV.CHROME, MAT_CHROME)
  mb.cylZ(0, 0.83, 0.28, 0.028, 0.028, 0.05, 8, UV.TRIM, MAT_INTERIOR)

  // Steering column + 3-spoke steering wheel on driver side (+X left-hand drive)
  const swX = 0.36, swY = 0.86, swZ = 0.27
  mb.cylZ(swX, 0.82, 0.40, 0.038, 0.038, 0.28, 10, UV.TRIM, MAT_INTERIOR)
  const wheelSegs = 16
  const wr = 0.165, tube = 0.017
  const swRings = []
  for (let i = 0; i <= 4; i++) {
    const phi = (i / 4) * Math.PI * 2
    const offR = Math.cos(phi) * tube
    const offZ = Math.sin(phi) * tube
    const ring = []
    for (let s = 0; s < wheelSegs; s++) {
      const a = (s / wheelSegs) * Math.PI * 2
      const lx = Math.cos(a) * (wr + offR)
      const ly = Math.sin(a) * (wr + offR)
      // Tilted backward toward driver
      ring.push([swX + lx, swY + ly * 0.92 - offZ * 0.38, swZ + ly * 0.38 + offZ * 0.92])
    }
    swRings.push(ring)
  }
  mb.loft(swRings, UV.TRIM, MAT_INTERIOR, true, true, 1)
  mb.box(swX, swY - 0.01, swZ, 0.12, 0.09, 0.04, UV.TRIM, MAT_INTERIOR, -0.38, 0, 0) // Airbag hub

  // Front bucket seats (2) with seat cushions, angled backrests, headrests
  for (const sx of [-0.39, 0.39]) {
    mb.box(sx, 0.50, -0.02, 0.48, 0.13, 0.50, UV.VELOUR, MAT_INTERIOR)
    mb.box(sx, 0.80, -0.25, 0.46, 0.54, 0.13, UV.VELOUR, MAT_INTERIOR, -0.20, 0, 0)
    mb.box(sx, 1.15, -0.32, 0.24, 0.17, 0.10, UV.VELOUR, MAT_INTERIOR)
  }

  // Rear bench seat + angled back + twin headrests + rear parcel shelf
  mb.box(0, 0.51, -0.82, 1.32, 0.14, 0.48, UV.VELOUR, MAT_INTERIOR)
  mb.box(0, 0.81, -1.06, 1.30, 0.52, 0.14, UV.VELOUR, MAT_INTERIOR, -0.22, 0, 0)
  mb.box(-0.38, 1.12, -1.12, 0.24, 0.14, 0.09, UV.VELOUR, MAT_INTERIOR)
  mb.box( 0.38, 1.12, -1.12, 0.24, 0.14, 0.09, UV.VELOUR, MAT_INTERIOR)
  mb.box(0, 0.86, -1.21, 1.34, 0.05, 0.22, UV.UNDERBODY, MAT_INTERIOR) // Parcel shelf

  // Hanging interior rear-view mirror
  mb.box(0, 1.24, 0.62, 0.20, 0.055, 0.03, UV.TRIM, MAT_INTERIOR)
  mb.box(0, 1.30, 0.67, 0.025, 0.09, 0.025, UV.TRIM, MAT_INTERIOR)
}

function buildExteriorDetails(mb) {
  // FRONT FASCIA (+Z)
  // Recessed horizontal-slat front grille + chrome bezel + central oval emblem
  mb.box(0, 0.665, 2.205, 0.68, 0.125, 0.05, UV.CHROME, MAT_CHROME)
  mb.box(0, 0.665, 2.218, 0.62, 0.092, 0.04, UV.GRILLE, MAT_TRIM)
  mb.box(0, 0.665, 2.238, 0.095, 0.052, 0.02, UV.CHROME, MAT_CHROME)

  // Wrap-around fluted glass headlights + amber corner markers
  for (const sgn of [-1, 1]) {
    // Headlight lens
    mb.box(sgn * 0.54, 0.668, 2.185, 0.34, 0.112, 0.09, UV.HEADLIGHT, MAT_EMIT_LIT, 0.06, sgn * 0.14, 0)
    // Amber corner turn indicator wrapping onto front fender
    mb.box(sgn * 0.775, 0.668, 2.095, 0.16, 0.112, 0.14, UV.AMBER, MAT_EMIT_LIT, 0.05, sgn * 0.52, 0)
    // Lower bumper fog light housing & lens
    mb.box(sgn * 0.52, 0.335, 2.248, 0.18, 0.072, 0.04, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.52, 0.335, 2.264, 0.13, 0.048, 0.02, UV.HEADLIGHT, MAT_EMIT_LIT)
  }
  // Lower bumper air intake grille
  mb.box(0, 0.335, 2.252, 0.68, 0.088, 0.04, UV.GRILLE, MAT_TRIM)
  // Front license plate (classic 90s OAK-94)
  mb.box(0, 0.425, 2.285, 0.32, 0.15, 0.025, UV.TRIM, MAT_TRIM)
  mb.quad(
    [-0.145, 0.36, 2.300],
    [ 0.145, 0.36, 2.300],
    [ 0.145, 0.49, 2.300],
    [-0.145, 0.49, 2.300],
    UV.PLATE, MAT_TRIM, 0, 0, 1
  )

  // REAR FASCIA (-Z)
  // Wide wrap-around classic 90s ruby taillights + amber strip + clear reverse lenses
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.62, 0.715, -2.18, 0.44, 0.145, 0.10, UV.TAILLIGHT, MAT_EMIT_LIT, 0, -sgn * 0.14, 0)
    mb.box(sgn * 0.82, 0.715, -2.09, 0.12, 0.145, 0.16, UV.TAILLIGHT, MAT_EMIT_LIT, 0, -sgn * 0.52, 0)
    // Inner clear reverse lens beside trunk plate pocket
    mb.box(sgn * 0.34, 0.715, -2.205, 0.13, 0.085, 0.06, UV.REVERSE, MAT_TRIM)
  }
  // Subtle chrome trunk trim bar + trunk lock cylinder
  mb.box(0, 0.805, -2.21, 1.38, 0.024, 0.03, UV.CHROME, MAT_CHROME)
  mb.cylZ(0, 0.755, -2.22, 0.018, 0.018, 0.02, 8, UV.CHROME, MAT_CHROME)
  // Rear license plate pocket + OAK-94 plate
  mb.box(0, 0.685, -2.205, 0.36, 0.175, 0.03, UV.UNDERBODY, MAT_TRIM)
  mb.quad(
    [ 0.150, 0.615, -2.224],
    [-0.150, 0.615, -2.224],
    [-0.150, 0.755, -2.224],
    [ 0.150, 0.755, -2.224],
    UV.PLATE, MAT_TRIM, 0, 0, -1
  )
  // Subtle 90s trunk lip spoiler
  mb.box(0, 0.862, -2.11, 1.46, 0.034, 0.13, UV.PAINT, MAT_PAINT, -0.06, 0, 0)

  // Dual chrome exhaust tips & muffler tucked under left-rear bumper
  mb.box(0.46, 0.25, -1.90, 0.24, 0.13, 0.42, UV.UNDERBODY, MAT_TRIM)
  mb.cylZ(0.42, 0.23, -2.19, 0.030, 0.032, 0.18, 12, UV.CHROME, MAT_CHROME)
  mb.cylZ(0.50, 0.23, -2.19, 0.030, 0.032, 0.18, 12, UV.CHROME, MAT_CHROME)
  // Rear axle beam underneath
  mb.cylX(0, 0.30, WHEEL_Z_R, 0.042, 0.042, 1.38, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  mb.cylX(0, 0.30, WHEEL_Z_F, 0.038, 0.038, 1.38, 8, UV.UNDERBODY, MAT_TRIM, false, false)

  // SIDE DETAILS (mirrors, handles, fuel door, wipers, antenna)
  for (const sgn of [-1, 1]) {
    // Triangular black mirror stalk on front A-pillar corner
    mb.box(sgn * 0.865, 0.905, 0.65, 0.11, 0.075, 0.12, UV.TRIM, MAT_TRIM)
    // Sculpted aerodynamic painted side mirror housing
    mb.box(sgn * 0.965, 0.925, 0.62, 0.16, 0.102, 0.11, UV.PAINT, MAT_PAINT, 0, sgn * 0.18, 0)
    // Reflective mirror glass facing rear (-Z)
    mb.quad(
      sgn > 0 ? [0.90, 0.885, 0.562] : [-1.03, 0.885, 0.562],
      sgn > 0 ? [1.03, 0.885, 0.562] : [-0.90, 0.885, 0.562],
      sgn > 0 ? [1.03, 0.965, 0.562] : [-0.90, 0.965, 0.562],
      sgn > 0 ? [0.90, 0.965, 0.562] : [-1.03, 0.965, 0.562],
      UV.CHROME, MAT_CHROME, 0, 0, -1
    )
    // 2 flush recessed door handles per side (front & rear doors)
    for (const hz of [0.06, -0.78]) {
      mb.box(sgn * 0.916, 0.775, hz, 0.022, 0.052, 0.165, UV.TRIM, MAT_TRIM)
      mb.box(sgn * 0.926, 0.775, hz, 0.014, 0.032, 0.125, UV.CHROME, MAT_CHROME)
    }
  }

  // Fuel filler door outline on rear-left quarter panel
  mb.box(0.912, 0.75, -1.58, 0.014, 0.15, 0.18, UV.TRIM, MAT_TRIM)
  mb.box(0.918, 0.75, -1.58, 0.012, 0.132, 0.162, UV.PAINT, MAT_PAINT)

  // Articulated twin black windshield wipers
  mb.box(0.28, 0.892, 0.835, 0.48, 0.020, 0.024, UV.TRIM, MAT_TRIM, 0, 0.12, -0.05)
  mb.box(-0.22, 0.892, 0.840, 0.48, 0.020, 0.024, UV.TRIM, MAT_TRIM, 0, 0.12, -0.05)

  // Classic 90s whip radio antenna angled upward & back on rear-left fender
  mb.box(0.75, 0.91, -1.78, 0.036, 0.024, 0.036, UV.TRIM, MAT_TRIM)
  mb.box(0.75, 1.18, -1.85, 0.008, 0.56, 0.008, UV.CHROME, MAT_CHROME, -0.24, 0, 0)
}

// Generalized wheel builder for all body styles (supports larger SUV / truck tires)
function buildWheelStyled(mb, cx, cy, cz, isLeft, wheelTag, wheelR, wheelW) {
  const prevTag = mb.currentWTag
  mb.currentWTag = wheelTag
  const sgn = isLeft ? 1 : -1
  const outerX = cx + sgn * (wheelW * 0.5)
  const innerX = cx - sgn * (wheelW * 0.5)
  const segs = 24
  const rimR = wheelR * 0.61

  const profile = [
    [-wheelW * 0.44, rimR],
    [-wheelW * 0.50, rimR + wheelR * 0.09],
    [-wheelW * 0.51, wheelR - 0.055],
    [-wheelW * 0.43, wheelR - 0.012],
    [-wheelW * 0.22, wheelR],
    [ wheelW * 0.22, wheelR],
    [ wheelW * 0.43, wheelR - 0.012],
    [ wheelW * 0.51, wheelR - 0.055],
    [ wheelW * 0.50, rimR + wheelR * 0.09],
    [ wheelW * 0.44, rimR],
  ]

  const buildBand = (start, end, uvRect) => {
    const rings = []
    for (let pi = start; pi <= end; pi++) {
      const [ox, rad] = profile[pi]
      const ring = []
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2
        ring.push([cx + ox, cy + Math.sin(a) * rad, cz + Math.cos(a) * rad])
      }
      rings.push(ring)
    }
    mb.loft(rings, uvRect, MAT_TRIM, true, true, -1)
  }
  buildBand(3, 6, UV.TREAD)
  buildBand(0, 3, UV.SIDEWALL)
  buildBand(6, profile.length - 1, UV.SIDEWALL)

  const lipX0 = outerX - sgn * 0.044
  const lipX1 = outerX - sgn * 0.012
  const lipRings = [
    [lipX0, rimR - 0.030],
    [lipX1, rimR - 0.010],
    [lipX1, rimR + 0.008],
    [outerX - sgn * 0.002, rimR + 0.004],
    [outerX - sgn * 0.010, rimR - 0.022],
  ].map(([px, pr]) => {
    const ring = []
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      ring.push([px, cy + Math.sin(a) * pr, cz + Math.cos(a) * pr])
    }
    return ring
  })
  mb.loft(lipRings, UV.ALLOY, MAT_CHROME, true, true, isLeft ? -1 : 1)

  mb.cylX(innerX + sgn * 0.08, cy, cz, rimR - 0.014, rimR - 0.014, wheelW * 0.65, 16, UV.UNDERBODY, MAT_TRIM, true, true)
  mb.cylX(outerX - sgn * 0.088, cy, cz, rimR * 0.72, rimR * 0.72, 0.022, 16, UV.ALLOY, MAT_CHROME, true, true)
  mb.currentWTag = 3
  mb.box(outerX - sgn * 0.080, cy + 0.055, cz + rimR * 0.52, 0.04, 0.08, 0.06, UV.GRILLE, MAT_TRIM)
  mb.currentWTag = wheelTag

  const spokeX = outerX - sgn * 0.036
  for (let k = 0; k < 5; k++) {
    const ang = (k / 5) * Math.PI * 2 + 0.18
    const dy = Math.sin(ang) * (rimR * 0.53)
    const dz = Math.cos(ang) * (rimR * 0.53)
    mb.box(spokeX, cy + dy, cz + dz, 0.032, rimR * 0.75, rimR * 0.25, UV.ALLOY, MAT_CHROME, -ang + Math.PI * 0.5, 0, 0)
  }
  mb.cylX(outerX - sgn * 0.028, cy, cz, rimR * 0.24, rimR * 0.19, 0.032, 12, UV.ALLOY, MAT_CHROME, false, true)
  mb.cylX(outerX - sgn * 0.016, cy, cz, rimR * 0.11, rimR * 0.11, 0.012, 10, UV.CHROME, MAT_CHROME, false, true)
  mb.currentWTag = prevTag
}

function addAngledPillar(mb, p0, p1, w, d, uvRect, mat) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2]
  const len = Math.hypot(dx, dy, dz) || 1
  const ux = dx / len, uy = dy / len, uz = dz / len
  let sx = 0, sy = 0, sz = 1
  if (Math.abs(uz) > 0.85) { sx = 1; sz = 0 }
  let bx = uy * sz - uz * sy, by = uz * sx - ux * sz, bz = ux * sy - uy * sx
  const bl = Math.hypot(bx, by, bz) || 1
  bx /= bl; by /= bl; bz /= bl
  const fx = by * uz - bz * uy, fy = bz * ux - bx * uz, fz = bx * uy - by * ux
  const hw = w * 0.5, hd = d * 0.5
  const ring = (p) => [
    [p[0] - bx * hw - fx * hd, p[1] - by * hw - fy * hd, p[2] - bz * hw - fz * hd],
    [p[0] + bx * hw - fx * hd, p[1] + by * hw - fy * hd, p[2] + bz * hw - fz * hd],
    [p[0] + bx * hw + fx * hd, p[1] + by * hw + fy * hd, p[2] + bz * hw + fz * hd],
    [p[0] - bx * hw + fx * hd, p[1] - by * hw + fy * hd, p[2] - bz * hw + fz * hd],
  ]
  mb.loft([ring(p0), ring(p1)], uvRect, mat, true, false, 1)
}

function buildWheelSteel(mb, cx, cy, cz, isLeft, wheelTag, wheelR, wheelW) {
  const prevTag = mb.currentWTag
  mb.currentWTag = wheelTag
  const sgn = isLeft ? 1 : -1
  const outerX = cx + sgn * (wheelW * 0.5)
  const segs = 24
  const rimR = wheelR * 0.61
  const profile = [
    [-wheelW * 0.44, rimR],
    [-wheelW * 0.50, rimR + wheelR * 0.09],
    [-wheelW * 0.51, wheelR - 0.055],
    [-wheelW * 0.43, wheelR - 0.012],
    [-wheelW * 0.22, wheelR],
    [ wheelW * 0.22, wheelR],
    [ wheelW * 0.43, wheelR - 0.012],
    [ wheelW * 0.51, wheelR - 0.055],
    [ wheelW * 0.50, rimR + wheelR * 0.09],
    [ wheelW * 0.44, rimR],
  ]
  const buildBand = (start, end, uvRect) => {
    const rings = []
    for (let pi = start; pi <= end; pi++) {
      const [ox, rad] = profile[pi]
      const ring = []
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2
        ring.push([cx + ox, cy + Math.sin(a) * rad, cz + Math.cos(a) * rad])
      }
      rings.push(ring)
    }
    mb.loft(rings, uvRect, MAT_TRIM, true, true, -1)
  }
  buildBand(3, 6, UV.TREAD)
  buildBand(0, 3, UV.SIDEWALL)
  buildBand(6, profile.length - 1, UV.SIDEWALL)

  // Black stamped-steel barrel & rolled outer rim lip
  const lipX0 = outerX - sgn * 0.050
  const lipX1 = outerX - sgn * 0.010
  const lipRings = [
    [lipX0, rimR - 0.036],
    [lipX1, rimR - 0.012],
    [lipX1, rimR + 0.009],
    [outerX - sgn * 0.001, rimR + 0.005],
    [outerX - sgn * 0.010, rimR - 0.022],
  ].map(([px, pr]) => {
    const ring = []
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      ring.push([px, cy + Math.sin(a) * pr, cz + Math.cos(a) * pr])
    }
    return ring
  })
  mb.loft(lipRings, UV.UNDERBODY, MAT_TRIM, true, true, -1)

  // Dished black steel face (outer flange sloping into center mounting pad)
  const dishRings = [
    [outerX - sgn * 0.044, rimR - 0.034],
    [outerX - sgn * 0.022, rimR * 0.78],
    [outerX - sgn * 0.030, rimR * 0.48],
    [outerX - sgn * 0.052, rimR * 0.34],
  ].map(([px, pr]) => {
    const ring = []
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2
      ring.push([px, cy + Math.sin(a) * pr, cz + Math.cos(a) * pr])
    }
    return ring
  })
  mb.loft(dishRings, UV.TRIM, MAT_TRIM, true, true, sgn > 0 ? 1 : -1)

  // 10 evenly spaced circular vent holes with subtle inner rim highlights
  const holeX = outerX - sgn * 0.021
  const holeOrbitR = rimR * 0.73
  const holeR = rimR * 0.112
  const holeSegs = 10
  for (let i = 0; i < 10; i++) {
    const ha = (i / 10) * Math.PI * 2
    const hy = cy + Math.sin(ha) * holeOrbitR
    const hz = cz + Math.cos(ha) * holeOrbitR
    const hxRim = holeX + sgn * 0.002
    for (let j = 0; j < holeSegs; j++) {
      const a0 = (j / holeSegs) * Math.PI * 2
      const a1 = ((j + 1) / holeSegs) * Math.PI * 2
      mb.tri(
        [holeX, hy, hz],
        [holeX, hy + Math.sin(a0) * holeR, hz + Math.cos(a0) * holeR],
        [holeX, hy + Math.sin(a1) * holeR, hz + Math.cos(a1) * holeR],
        [UV.UNDERBODY[0], UV.UNDERBODY[1]], [UV.UNDERBODY[2], UV.UNDERBODY[1]], [UV.UNDERBODY[0], UV.UNDERBODY[3]],
        MAT_TRIM, sgn, 0, 0
      )
      const rIn = holeR * 0.96, rOut = holeR * 1.18
      mb.quad(
        [hxRim, hy + Math.sin(a0) * rIn, hz + Math.cos(a0) * rIn],
        [hxRim, hy + Math.sin(a1) * rIn, hz + Math.cos(a1) * rIn],
        [hxRim, hy + Math.sin(a1) * rOut, hz + Math.cos(a1) * rOut],
        [hxRim, hy + Math.sin(a0) * rOut, hz + Math.cos(a0) * rOut],
        UV.TRIM, MAT_TRIM, sgn, 0, 0
      )
    }
  }

  // Dark center hub bore
  const boreX = outerX - sgn * 0.050
  const boreR = rimR * 0.24
  for (let s = 0; s < 14; s++) {
    const a0 = (s / 14) * Math.PI * 2
    const a1 = ((s + 1) / 14) * Math.PI * 2
    mb.tri(
      [boreX, cy, cz],
      [boreX, cy + Math.sin(a0) * boreR, cz + Math.cos(a0) * boreR],
      [boreX, cy + Math.sin(a1) * boreR, cz + Math.cos(a1) * boreR],
      [UV.UNDERBODY[0], UV.UNDERBODY[1]], [UV.UNDERBODY[2], UV.UNDERBODY[1]], [UV.UNDERBODY[0], UV.UNDERBODY[3]],
      MAT_TRIM, sgn, 0, 0
    )
  }

  // 5 chrome hex lug nuts
  const lugX = outerX - sgn * 0.036
  const lugOrbitR = rimR * 0.36
  const lugR = rimR * 0.072
  for (let i = 0; i < 5; i++) {
    const la = (i / 5) * Math.PI * 2
    const ly = cy + Math.sin(la) * lugOrbitR
    const lz = cz + Math.cos(la) * lugOrbitR
    mb.cylX(lugX, ly, lz, lugR, lugR, 0.026, 6, UV.CHROME, MAT_CHROME, true, true)
  }

  // Chrome valve stem near rim edge
  const valveR = rimR * 0.90
  mb.cylX(outerX - sgn * 0.020, cy - valveR, cz, 0.008, 0.008, 0.022, 6, UV.CHROME, MAT_CHROME, true, true)

  mb.currentWTag = prevTag
}

function buildCircularWheelWells(mb, wheelZF, wheelZR, wheelR, wellR, outerBodyHW, innerX = 0.56) {
  const segs = 24
  for (const sgn of [-1, 1]) {
    for (const wz of [wheelZF, wheelZR]) {
      const outerX = sgn * (outerBodyHW - 0.002)
      const drumX0 = sgn * innerX
      // Perfectly circular inner drum (zero oval squashing!)
      const wellRings = [[], []]
      for (let s = 0; s <= segs; s++) {
        const a = Math.PI * (s / segs)
        const cz = wz + Math.cos(a) * wellR
        const cy = wheelR + Math.sin(a) * wellR
        wellRings[0].push([drumX0, cy, cz])
        wellRings[1].push([outerX, cy, cz])
      }
      mb.loft(wellRings, UV.UNDERBODY, MAT_TRIM, false, true, sgn > 0 ? 1 : -1)
      // Solid dark inner backplate enclosing the full wheelhouse down past bottom sill
      for (let s = 0; s < segs; s++) {
        const a0 = Math.PI * (s / segs), a1 = Math.PI * ((s + 1) / segs)
        mb.tri(
          [drumX0, wheelR - 0.04, wz],
          [drumX0, wheelR + Math.sin(a0) * wellR, wz + Math.cos(a0) * wellR],
          [drumX0, wheelR + Math.sin(a1) * wellR, wz + Math.cos(a1) * wellR],
          [UV.UNDERBODY[0], UV.UNDERBODY[1]], [UV.UNDERBODY[2], UV.UNDERBODY[1]], [UV.UNDERBODY[0], UV.UNDERBODY[3]],
          MAT_TRIM, sgn, 0, 0
        )
      }
      // Dark inner front/rear end walls from axle height down to bottom sill
      mb.quad(
        [drumX0, 0.30, wz + wellR], [outerX, 0.30, wz + wellR],
        [outerX, wheelR, wz + wellR], [drumX0, wheelR, wz + wellR],
        UV.UNDERBODY, MAT_TRIM, 0, 0, -1
      )
      mb.quad(
        [outerX, 0.30, wz - wellR], [drumX0, 0.30, wz - wellR],
        [drumX0, wheelR, wz - wellR], [outerX, wheelR, wz - wellR],
        UV.UNDERBODY, MAT_TRIM, 0, 0, 1
      )
    }
  }
}

function buildArchCutoutSpandrels(mb, xOuter, sgn, wz, cy, archR, yBottom, yTop, uvRect, matFlag) {
  const segs = 24
  const zMin = wz - archR
  const zMax = wz + archR
  const [u0, v0, u1, v1] = uvRect
  const uvMid = [(u0 + u1) * 0.5, (v0 + v1) * 0.5]
  const uvA = [u0, v0], uvB = [u1, v0], uvC = [u1, v1]
  const pts = []
  for (let s = 0; s <= segs; s++) {
    const a = Math.PI * (s / segs)
    const cz = wz + Math.cos(a) * archR
    const py = Math.max(yBottom, cy + Math.sin(a) * archR)
    pts.push([xOuter, py, cz])
  }
  const half = segs >> 1
  const cornerF = [xOuter, yTop, zMax]
  const cornerR = [xOuter, yTop, zMin]
  for (let s = 0; s < half; s++) {
    mb.tri(cornerF, pts[s], pts[s + 1], uvA, uvB, uvC, matFlag, sgn, 0, 0)
  }
  for (let s = half; s < segs; s++) {
    mb.tri(cornerR, pts[s], pts[s + 1], uvA, uvB, uvC, matFlag, sgn, 0, 0)
  }
  mb.tri(cornerF, pts[half], cornerR, uvA, uvMid, uvC, matFlag, sgn, 0, 0)
}

function buildRubberArchLip(mb, xInner, xOuter, sgn, wz, cy, archR, uvRect, matFlag) {
  const segs = 24
  const rOut = archR + 0.026
  const lipRings = [[], []]
  const faceRings = [[], []]
  for (let s = 0; s <= segs; s++) {
    const a = Math.PI * (s / segs)
    const c = Math.cos(a), sn = Math.sin(a)
    lipRings[0].push([xInner, cy + sn * archR, wz + c * archR])
    lipRings[1].push([xOuter, cy + sn * archR, wz + c * archR])
    faceRings[0].push([xOuter, cy + sn * archR, wz + c * archR])
    faceRings[1].push([xOuter, cy + sn * rOut, wz + c * rOut])
  }
  mb.loft(lipRings, uvRect, matFlag, false, true, sgn > 0 ? 1 : -1)
  mb.loft(faceRings, uvRect, matFlag, false, true, sgn > 0 ? -1 : 1)
}

function buildStyledWheelWells(mb, wheelZF, wheelZR, wheelR, wellR, bodyHW, innerX = 0.58) {
  for (const sgn of [-1, 1]) {
    for (const wz of [wheelZF, wheelZR]) {
      const outerX = sgn * (bodyHW - 0.005)
      const segs = 18
      const wellRings = [[], []]
      for (let s = 0; s <= segs; s++) {
        const a = Math.PI * (s / segs)
        const cz = wz + Math.cos(a) * wellR
        const cy = wheelR + Math.sin(a) * wellR * 0.96
        wellRings[0].push([sgn * innerX, cy, cz])
        wellRings[1].push([outerX, cy, cz])
      }
      mb.loft(wellRings, UV.UNDERBODY, MAT_TRIM, false, true, sgn > 0 ? 1 : -1)
      for (let s = 0; s < segs; s++) {
        const a0 = Math.PI * (s / segs), a1 = Math.PI * ((s + 1) / segs)
        mb.tri(
          [sgn * innerX, wheelR, wz],
          [sgn * innerX, wheelR + Math.sin(a0) * wellR * 0.96, wz + Math.cos(a0) * wellR],
          [sgn * innerX, wheelR + Math.sin(a1) * wellR * 0.96, wz + Math.cos(a1) * wellR],
          [0.82, 0.94], [0.88, 0.94], [0.82, 0.98],
          MAT_TRIM, sgn, 0, 0
        )
      }
      const flareRings = [[], []]
      for (let s = 0; s <= segs; s++) {
        const a = Math.PI * (s / segs)
        flareRings[0].push([sgn * (bodyHW - 0.018), wheelR + Math.sin(a) * (wellR * 0.96 + 0.002), wz + Math.cos(a) * (wellR + 0.002)])
        flareRings[1].push([sgn * (bodyHW + 0.022), wheelR + Math.sin(a) * (wellR * 0.96 + 0.052), wz + Math.cos(a) * (wellR + 0.052)])
      }
      mb.loft(flareRings, UV.PAINT, MAT_PAINT, false, true, sgn > 0 ? -1 : 1)
    }
  }
}

// buildStyledBumper replaced by shared buildSmoothBumper() above.

function buildGenericSteeringWheel(mb, swX, swY, swZ) {
  mb.cylZ(swX, swY - 0.04, swZ + 0.13, 0.038, 0.038, 0.28, 10, UV.TRIM, MAT_INTERIOR)
  const wheelSegs = 14, wr = 0.165, tube = 0.018
  const swRings = []
  for (let i = 0; i <= 4; i++) {
    const phi = (i / 4) * Math.PI * 2
    const offR = Math.cos(phi) * tube, offZ = Math.sin(phi) * tube
    const ring = []
    for (let s = 0; s < wheelSegs; s++) {
      const a = (s / wheelSegs) * Math.PI * 2
      const lx = Math.cos(a) * (wr + offR), ly = Math.sin(a) * (wr + offR)
      ring.push([swX + lx, swY + ly * 0.92 - offZ * 0.38, swZ + ly * 0.38 + offZ * 0.92])
    }
    swRings.push(ring)
  }
  mb.loft(swRings, UV.TRIM, MAT_INTERIOR, true, true, 1)
  mb.box(swX, swY - 0.01, swZ, 0.12, 0.09, 0.04, UV.TRIM, MAT_INTERIOR, -0.38, 0, 0)
}

function archFloorYFor(z, baseY, wzF, wzR, wheelR, wellR) {
  let y = baseY
  for (const wz of [wzF, wzR]) {
    const dz = Math.abs(z - wz)
    if (dz < wellR) {
      const h = wheelR + Math.sqrt(Math.max(0, wellR * wellR - dz * dz)) * 0.96
      if (h > y) y = h
    }
  }
  return y
}

// STYLE 1: CLASSIC 90S SPORT COUPE (lower, sleeker, fastback glass + lip wing)
function buildCoupeMesh(mb) {
  const wf = 1.34, wr = -1.30, wRad = 0.335, wW = 0.220, wX = 0.815, wellR = 0.388
  const topY = (z) => {
    if (z >= 0.56) {
      const t = Math.min(1, (z - 0.56) / (2.18 - 0.56))
      return 0.83 - 0.145 * Math.pow(t, 1.25) - (t > 0.86 ? 0.08 * Math.pow((t - 0.86) / 0.14, 1.6) : 0)
    }
    if (z <= -1.16) {
      const t = Math.min(1, (-1.16 - z) / (2.16 - 1.16))
      return 0.88 - 0.055 * Math.pow(t, 1.3) - (t > 0.86 ? 0.08 * Math.pow((t - 0.86) / 0.14, 1.6) : 0)
    }
    return 0.83 + 0.05 * ((0.56 - z) / 1.72)
  }
  const halfW = (z) => {
    if (z > 1.50) return 0.92 - 0.16 * Math.pow(Math.min(1, (z - 1.50) / 0.70), 1.65)
    if (z < -1.50) return 0.92 - 0.13 * Math.pow(Math.min(1, (-1.50 - z) / 0.68), 1.65)
    return 0.92
  }
  const sillY = (z) => z > 1.66 ? lerp(0.21, 0.26, Math.min(1, (z - 1.66) / 0.54)) : z < -1.66 ? lerp(0.21, 0.28, Math.min(1, (-1.66 - z) / 0.52)) : 0.20

  const zSet = new Set([-2.16, -2.08, -1.94, -1.78, -1.62, -1.46, -1.34, -1.28, -1.12, -0.92, -0.50, 0.0, 0.54, 0.66, 0.78, 1.00, 1.24, 1.48, 1.68, 1.88, 2.04, 2.16])
  for (const wz of [wr, wf]) for (let i = -8; i <= 8; i++) zSet.add(Number((wz + (i / 8) * wellR).toFixed(3)))
  const zs = [...zSet].sort((a, b) => a - b)

  const evalRing = (z) => {
    const hw = halfW(z), ty = topY(z), sy = sillY(z)
    const sb = archFloorYFor(z, sy, wf, wr, wRad, wellR)
    const my = Math.max(sb + 0.03, lerp(sy, ty, 0.55))
    const uy = Math.max(my + 0.025, lerp(sy, ty, 0.86))
    const crown = (z > 0.52 || z < -1.14) ? 0.032 : 0.005
    const bw = hw - 0.06, botW = hw - 0.045
    return [
      [-botW, sb, z], [-hw - 0.022, my, z], [-hw, uy, z], [-bw, ty, z],
      [-bw * 0.48, ty + crown * 0.78, z], [0, ty + crown, z], [bw * 0.48, ty + crown * 0.78, z],
      [bw, ty, z], [hw, uy, z], [hw + 0.022, my, z], [botW, sb, z],
    ]
  }
  loftOpenCockpitBody(mb, zs, evalRing, 0.66, -1.34)
  buildStyledWheelWells(mb, wf, wr, wRad, wellR, 0.915, 0.58)
  mb.box(0, 0.19, 0, 1.54, 0.045, 4.00, UV.UNDERBODY, MAT_TRIM)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.85, 0.23, 0, 0.09, 0.12, 1.90, UV.PAINT, MAT_PAINT)
    mb.box(sgn * 0.938, 0.47, 0.02, 0.026, 0.042, 1.88, UV.TRIM, MAT_TRIM)
  }
  // Recessed upper fascia backing only (above bumpers, tucked inside curved corners)
  mb.box(0, 0.585, 2.09, 1.38, 0.15, 0.12, UV.PAINT, MAT_PAINT)
  mb.box(0, 0.675, -2.08, 1.44, 0.22, 0.12, UV.PAINT, MAT_PAINT)
  buildSmoothBumper(mb, 1, 1.98, 2.21, 0.21, 0.52, 0.90, 0.39, false, halfW(1.86))
  buildSmoothBumper(mb, -1, -1.96, -2.18, 0.24, 0.56, 0.91, 0.43, false, halfW(-1.86))

  // Smooth closed arched coupe roof + contoured headliner
  buildSmoothRoof(mb, [
    [-0.90, 1.255, 0.625],
    [-0.62, 1.300, 0.648],
    [-0.18, 1.314, 0.652],
    [ 0.26, 1.298, 0.640],
    [ 0.54, 1.255, 0.618],
  ], { thickness: 0.044, railDrop: 0.032, crownRise: 0.015 })

  for (const sgn of [-1, 1]) {
    addAngledPillar(mb, [sgn * 0.805, 0.815, 0.68], [sgn * 0.622, 1.252, 0.52], 0.082, 0.075, UV.PAINT, MAT_PAINT)
    addAngledPillar(mb, [sgn * 0.805, 0.855, -0.52], [sgn * 0.655, 1.290, -0.56], 0.062, 0.075, UV.TRIM, MAT_TRIM)
    addAngledPillar(mb, [sgn * 0.790, 0.875, -1.36], [sgn * 0.625, 1.260, -0.84], 0.130, 0.210, UV.PAINT, MAT_PAINT)
    addAngledPillar(mb, [sgn * 0.630, 1.250, 0.52], [sgn * 0.640, 1.275, -0.84], 0.042, 0.052, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.835, 0.848, -0.32, 0.034, 0.024, 2.02, UV.CHROME, MAT_CHROME)
    // Single wide coupe door handle + side mirrors
    mb.box(sgn * 0.928, 0.735, -0.26, 0.022, 0.048, 0.175, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.938, 0.735, -0.26, 0.014, 0.028, 0.130, UV.CHROME, MAT_CHROME)
    mb.box(sgn * 0.870, 0.860, 0.48, 0.11, 0.068, 0.11, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.968, 0.878, 0.45, 0.16, 0.095, 0.10, UV.PAINT, MAT_PAINT, 0, sgn * 0.18, 0)
  }

  // Windshield & fastback rear glass + curved upper gaskets
  const wsB = [], wsT = [], rwB = [], rwT = []
  for (let i = 0; i <= 6; i++) {
    const u = (i / 6) * 2 - 1, arc = (1 - u * u) * 0.038
    wsB.push([u * 0.78, 0.830, 0.695 + arc])
    wsT.push([u * 0.61, 1.245, 0.535 + arc * 0.8])
    rwB.push([u * 0.75, 0.880, -1.42 - arc])
    rwT.push([u * 0.61, 1.248, -0.84 - arc * 0.8])
  }
  buildCurvedGasket(mb, wsT, 0.034, 0.034, 1)
  buildCurvedGasket(mb, rwT, 0.034, 0.034, -1)
  mb.loft([wsB, wsT], UV.GLASS, MAT_GLASS, false, true, 1)
  mb.loft([rwB, rwT], UV.GLASS, MAT_GLASS, false, true, -1)
  for (const sgn of [-1, 1]) {
    mb.quad([sgn * 0.818, 0.845, 0.64], [sgn * 0.818, 0.865, -0.49], [sgn * 0.652, 1.275, -0.52], [sgn * 0.630, 1.245, 0.49], UV.GLASS, MAT_GLASS, sgn, 0.35, 0)
    mb.quad([sgn * 0.812, 0.868, -0.56], [sgn * 0.795, 0.885, -1.28], [sgn * 0.632, 1.250, -0.82], [sgn * 0.652, 1.275, -0.58], UV.GLASS, MAT_GLASS, sgn, 0.35, 0)
  }

  // Interior (sport low bucket seats + dash + steering wheel + rear parcel shelf)
  mb.box(0, 0.31, -0.22, 1.48, 0.06, 1.92, UV.UNDERBODY, MAT_INTERIOR)
  mb.box(0, 0.82, -1.26, 1.34, 0.05, 0.28, UV.UNDERBODY, MAT_INTERIOR)
  mb.box(0, 0.74, 0.48, 1.46, 0.22, 0.38, UV.TRIM, MAT_INTERIOR)
  buildGenericSteeringWheel(mb, 0.36, 0.79, 0.18)
  for (const sx of [-0.38, 0.38]) {
    mb.box(sx, 0.44, -0.10, 0.46, 0.12, 0.50, UV.VELOUR, MAT_INTERIOR)
    mb.box(sx, 0.72, -0.32, 0.44, 0.50, 0.12, UV.VELOUR, MAT_INTERIOR, -0.24, 0, 0)
    mb.box(sx, 1.04, -0.40, 0.22, 0.15, 0.09, UV.VELOUR, MAT_INTERIOR)
  }
  mb.box(0, 0.47, -0.88, 1.28, 0.13, 0.44, UV.VELOUR, MAT_INTERIOR)
  mb.box(0, 0.74, -1.10, 1.26, 0.46, 0.13, UV.VELOUR, MAT_INTERIOR, -0.25, 0, 0)

  // Front & rear fascia + sporty 90s wing spoiler
  mb.box(0, 0.59, 2.17, 0.66, 0.105, 0.05, UV.GRILLE, MAT_TRIM)
  mb.box(0, 0.59, 2.185, 0.10, 0.048, 0.02, UV.CHROME, MAT_CHROME)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.54, 0.595, 2.15, 0.36, 0.098, 0.09, UV.HEADLIGHT, MAT_EMIT_LIT, 0.06, sgn * 0.16, 0)
    mb.box(sgn * 0.78, 0.595, 2.06, 0.15, 0.098, 0.14, UV.AMBER, MAT_EMIT_LIT, 0.05, sgn * 0.52, 0)
    mb.box(sgn * 0.62, 0.695, -2.13, 0.44, 0.125, 0.10, UV.TAILLIGHT, MAT_EMIT_LIT, 0, -sgn * 0.12, 0)
    mb.box(sgn * 0.34, 0.695, -2.15, 0.12, 0.075, 0.06, UV.REVERSE, MAT_TRIM)
    // Wing pylons
    mb.box(sgn * 0.54, 0.905, -2.01, 0.06, 0.13, 0.16, UV.PAINT, MAT_PAINT)
  }
  // Classic 90s coupe rear wing
  mb.box(0, 0.975, -2.02, 1.48, 0.042, 0.22, UV.PAINT, MAT_PAINT, -0.09, 0, 0)
  // Twin sport exhaust tips
  mb.cylZ(-0.44, 0.22, -2.14, 0.036, 0.038, 0.18, 12, UV.CHROME, MAT_CHROME)
  mb.cylZ( 0.44, 0.22, -2.14, 0.036, 0.038, 0.18, 12, UV.CHROME, MAT_CHROME)
  // Plates
  mb.quad([-0.145, 0.32, 2.26], [0.145, 0.32, 2.26], [0.145, 0.45, 2.26], [-0.145, 0.45, 2.26], UV.PLATE, MAT_TRIM, 0, 0, 1)
  mb.quad([0.15, 0.61, -2.17], [-0.15, 0.61, -2.17], [-0.15, 0.75, -2.17], [0.15, 0.75, -2.17], UV.PLATE, MAT_TRIM, 0, 0, -1)

  mb.cylX(0, 0.30, wr, 0.040, 0.040, 1.38, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  mb.cylX(0, 0.30, wf, 0.038, 0.038, 1.38, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  buildWheelStyled(mb,  wX, wRad, wf, true, 1, wRad, wW)
  buildWheelStyled(mb, -wX, wRad, wf, false, 1, wRad, wW)
  buildWheelStyled(mb,  wX, wRad, wr, true, 2, wRad, wW)
  buildWheelStyled(mb, -wX, wRad, wr, false, 2, wRad, wW)
}

// STYLE 2: CLASSIC 90S SUV (higher ride, boxy-curved wagon body, roof rack, chunky tires)
function buildSuvMesh(mb) {
  const wf = 1.38, wr = -1.34, wRad = 0.385, wW = 0.245, wX = 0.815, wellR = 0.448
  const topY = (z) => {
    if (z >= 0.82) {
      const t = Math.min(1, (z - 0.82) / (2.22 - 0.82))
      return 0.99 - 0.085 * Math.pow(t, 1.45) - (t > 0.88 ? 0.06 * Math.pow((t - 0.88) / 0.12, 1.5) : 0)
    }
    return 1.00
  }
  const halfW = (z) => {
    if (z > 1.62) return 0.94 - 0.09 * Math.pow(Math.min(1, (z - 1.62) / 0.62), 1.7)
    if (z < -1.72) return 0.94 - 0.07 * Math.pow(Math.min(1, (-1.72 - z) / 0.50), 1.7)
    return 0.94
  }
  const sillY = () => 0.34

  const zSet = new Set([-2.18, -2.06, -1.86, -1.62, -1.34, -0.98, -0.45, 0.10, 0.62, 0.82, 0.88, 1.04, 1.38, 1.68, 1.94, 2.12, 2.20])
  for (const wz of [wr, wf]) for (let i = -8; i <= 8; i++) zSet.add(Number((wz + (i / 8) * wellR).toFixed(3)))
  const zs = [...zSet].sort((a, b) => a - b)

  const evalRing = (z) => {
    const hw = halfW(z), ty = topY(z), sy = sillY(z)
    const sb = archFloorYFor(z, sy, wf, wr, wRad, wellR)
    const my = Math.max(sb + 0.03, lerp(sy, ty, 0.55))
    const uy = Math.max(my + 0.025, lerp(sy, ty, 0.86))
    const crown = z > 0.80 ? 0.026 : 0.004
    const bw = hw - 0.045, botW = hw - 0.040
    return [
      [-botW, sb, z], [-hw - 0.015, my, z], [-hw, uy, z], [-bw, ty, z],
      [-bw * 0.48, ty + crown * 0.78, z], [0, ty + crown, z], [bw * 0.48, ty + crown * 0.78, z],
      [bw, ty, z], [hw, uy, z], [hw + 0.015, my, z], [botW, sb, z],
    ]
  }
  // Open-cockpit wagon loft: seamless sides + hood top only (cabin & cargo bay completely open!)
  loftOpenCockpitBody(mb, zs, evalRing, 0.88, null)
  buildStyledWheelWells(mb, wf, wr, wRad, wellR, 0.935, 0.58)
  mb.box(0, 0.31, 0, 1.56, 0.055, 4.10, UV.UNDERBODY, MAT_TRIM)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.88, 0.36, 0, 0.09, 0.14, 1.82, UV.TRIM, MAT_TRIM) // lower cladding
    mb.box(sgn * 0.955, 0.62, 0.02, 0.028, 0.075, 1.82, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.945, 0.62, 1.94, 0.026, 0.070, 0.36, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.945, 0.62, -1.94, 0.026, 0.070, 0.36, UV.TRIM, MAT_TRIM)
  }
  // Recessed upper fascia backing only (above bumpers, tucked inside curved corners)
  mb.box(0, 0.755, 2.13, 1.50, 0.31, 0.12, UV.PAINT, MAT_PAINT)
  mb.box(0, 0.805, -2.14, 1.58, 0.37, 0.12, UV.PAINT, MAT_PAINT)
  buildSmoothBumper(mb, 1, 2.02, 2.25, 0.32, 0.60, 0.925, 0.49, true, halfW(1.90))
  buildSmoothBumper(mb, -1, -2.02, -2.26, 0.34, 0.62, 0.935, 0.51, true, halfW(-1.90))

  // Smooth closed tall SUV roof + contoured headliner + roof rack
  buildSmoothRoof(mb, [
    [-2.06, 1.690, 0.780],
    [-1.75, 1.725, 0.800],
    [-0.90, 1.742, 0.805],
    [ 0.00, 1.745, 0.805],
    [ 0.58, 1.725, 0.795],
    [ 0.80, 1.695, 0.775],
  ], { thickness: 0.050, railDrop: 0.032, crownRise: 0.015 })
  // Roof rack side rails & crossbars (feet seated neatly into rounded roof)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.66, 1.778, -0.78, 0.038, 0.036, 2.18, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.66, 1.746, 0.22, 0.044, 0.056, 0.08, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.66, 1.746, -1.78, 0.044, 0.056, 0.08, UV.TRIM, MAT_TRIM)
  }
  mb.box(0, 1.790, -0.22, 1.32, 0.026, 0.055, UV.TRIM, MAT_TRIM)
  mb.box(0, 1.790, -1.36, 1.32, 0.026, 0.055, UV.TRIM, MAT_TRIM)

  // Pillars (A, B, C, D) for authentic 3-window SUV greenhouse
  for (const sgn of [-1, 1]) {
    addAngledPillar(mb, [sgn * 0.875, 0.990, 0.92], [sgn * 0.775, 1.695, 0.76], 0.090, 0.085, UV.PAINT, MAT_PAINT)
    addAngledPillar(mb, [sgn * 0.880, 1.000, -0.02], [sgn * 0.798, 1.720, -0.04], 0.075, 0.100, UV.TRIM, MAT_TRIM)
    addAngledPillar(mb, [sgn * 0.880, 1.000, -1.04], [sgn * 0.798, 1.718, -1.06], 0.085, 0.115, UV.TRIM, MAT_TRIM)
    addAngledPillar(mb, [sgn * 0.870, 1.000, -2.08], [sgn * 0.775, 1.690, -2.02], 0.115, 0.135, UV.PAINT, MAT_PAINT)
    addAngledPillar(mb, [sgn * 0.785, 1.695, 0.76], [sgn * 0.785, 1.690, -2.02], 0.045, 0.055, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.895, 1.015, -0.58, 0.036, 0.028, 2.94, UV.TRIM, MAT_TRIM)
    for (const hz of [0.16, -0.82]) {
      mb.box(sgn * 0.946, 0.895, hz, 0.022, 0.052, 0.165, UV.TRIM, MAT_TRIM)
      mb.box(sgn * 0.956, 0.895, hz, 0.014, 0.032, 0.125, UV.CHROME, MAT_CHROME)
    }
    // Larger truck-style SUV mirrors
    mb.box(sgn * 0.905, 1.055, 0.78, 0.12, 0.085, 0.12, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 1.020, 1.090, 0.74, 0.17, 0.135, 0.11, UV.TRIM, MAT_TRIM)
  }

  // Windshield, upright rear liftgate glass, and 3 side windows per side
  mb.quad([-0.82, 1.00, 0.93], [0.82, 1.00, 0.93], [0.74, 1.685, 0.77], [-0.74, 1.685, 0.77], UV.GLASS, MAT_GLASS, 0, 0.25, 1)
  mb.quad([0.78, 1.02, -2.11], [-0.78, 1.02, -2.11], [-0.73, 1.675, -2.05], [0.73, 1.675, -2.05], UV.GLASS, MAT_GLASS, 0, 0.15, -1)
  mb.box(0, 1.66, -2.06, 0.42, 0.042, 0.04, UV.TAILLIGHT, MAT_EMIT_LIT) // high-mount brake light
  for (const sgn of [-1, 1]) {
    mb.quad([sgn * 0.885, 1.02, 0.86], [sgn * 0.885, 1.02, 0.02], [sgn * 0.802, 1.688, 0.00], [sgn * 0.782, 1.685, 0.72], UV.GLASS, MAT_GLASS, sgn, 0.2, 0)
    mb.quad([sgn * 0.885, 1.02, -0.09], [sgn * 0.885, 1.02, -0.99], [sgn * 0.802, 1.688, -1.01], [sgn * 0.802, 1.688, -0.09], UV.GLASS, MAT_GLASS, sgn, 0.2, 0)
    mb.quad([sgn * 0.882, 1.02, -1.11], [sgn * 0.872, 1.02, -2.00], [sgn * 0.785, 1.685, -1.96], [sgn * 0.802, 1.688, -1.11], UV.GLASS, MAT_GLASS, sgn, 0.2, 0)
  }

  // Interior (taller SUV seating + full cargo floor to rear liftgate)
  mb.box(0, 0.46, -0.62, 1.56, 0.06, 2.98, UV.UNDERBODY, MAT_INTERIOR)
  mb.box(0, 0.94, 0.72, 1.54, 0.26, 0.42, UV.TRIM, MAT_INTERIOR)
  buildGenericSteeringWheel(mb, 0.38, 1.01, 0.38)
  for (const sx of [-0.41, 0.41]) {
    mb.box(sx, 0.65, 0.08, 0.50, 0.14, 0.50, UV.VELOUR, MAT_INTERIOR)
    mb.box(sx, 0.96, -0.14, 0.48, 0.56, 0.13, UV.VELOUR, MAT_INTERIOR, -0.18, 0, 0)
    mb.box(sx, 1.32, -0.21, 0.24, 0.18, 0.10, UV.VELOUR, MAT_INTERIOR)
  }
  mb.box(0, 0.66, -0.84, 1.40, 0.14, 0.50, UV.VELOUR, MAT_INTERIOR)
  mb.box(0, 0.97, -1.08, 1.38, 0.54, 0.14, UV.VELOUR, MAT_INTERIOR, -0.18, 0, 0)

  // Front grille, headlights, vertical SUV taillights, plates, rear wiper
  mb.box(0, 0.79, 2.20, 0.80, 0.18, 0.05, UV.CHROME, MAT_CHROME)
  mb.box(0, 0.79, 2.215, 0.74, 0.145, 0.04, UV.GRILLE, MAT_TRIM)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.60, 0.795, 2.18, 0.32, 0.145, 0.08, UV.HEADLIGHT, MAT_EMIT_LIT)
    mb.box(sgn * 0.82, 0.795, 2.12, 0.14, 0.145, 0.14, UV.AMBER, MAT_EMIT_LIT, 0, sgn * 0.45, 0)
    mb.box(sgn * 0.80, 0.815, -2.18, 0.18, 0.28, 0.10, UV.TAILLIGHT, MAT_EMIT_LIT)
    mb.box(sgn * 0.80, 0.645, -2.18, 0.14, 0.08, 0.08, UV.REVERSE, MAT_TRIM)
  }
  mb.box(0.24, 1.04, -2.13, 0.42, 0.022, 0.022, UV.TRIM, MAT_TRIM) // rear wiper
  mb.quad([-0.145, 0.42, 2.30], [0.145, 0.42, 2.30], [0.145, 0.55, 2.30], [-0.145, 0.55, 2.30], UV.PLATE, MAT_TRIM, 0, 0, 1)
  mb.quad([0.15, 0.73, -2.21], [-0.15, 0.73, -2.21], [-0.15, 0.87, -2.21], [0.15, 0.87, -2.21], UV.PLATE, MAT_TRIM, 0, 0, -1)

  mb.cylX(0, 0.34, wr, 0.048, 0.048, 1.40, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  mb.cylX(0, 0.34, wf, 0.044, 0.044, 1.40, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  buildWheelStyled(mb,  wX, wRad, wf, true, 1, wRad, wW)
  buildWheelStyled(mb, -wX, wRad, wf, false, 1, wRad, wW)
  buildWheelStyled(mb,  wX, wRad, wr, true, 2, wRad, wW)
  buildWheelStyled(mb, -wX, wRad, wr, false, 2, wRad, wW)
}

// STYLE 3: CLASSIC 90S PICKUP TRUCK (regular cab + open lined cargo bed + step bumper)
function buildTruckMesh(mb) {
  const wf = 1.44, wr = -1.38, wRad = 0.380, wW = 0.245, wX = 0.825, wellR = 0.445
  const topY = (z) => {
    if (z >= 0.88) {
      const t = Math.min(1, (z - 0.88) / (2.26 - 0.88))
      return 0.98 - 0.08 * Math.pow(t, 1.5) - (t > 0.88 ? 0.05 * Math.pow((t - 0.88) / 0.12, 1.5) : 0)
    }
    return 0.98
  }
  const halfW = (z) => z > 1.72 ? 0.95 - 0.08 * Math.pow(Math.min(1, (z - 1.72) / 0.56), 1.7) : 0.95
  const sillY = () => 0.34

  // Front hood & cab lower body (z = -0.30..2.26) — open cab cockpit, hood top only
  const cabZs = new Set([-0.30, 0.10, 0.55, 0.88, 0.94, 1.15, 1.44, 1.72, 1.98, 2.18, 2.26])
  for (let i = -8; i <= 8; i++) cabZs.add(Number((wf + (i / 8) * wellR).toFixed(3)))
  const sortedCab = [...cabZs].sort((a, b) => a - b)
  loftOpenCockpitBody(mb, sortedCab, (z) => {
    const hw = halfW(z), ty = topY(z), sy = sillY(z)
    const sb = archFloorYFor(z, sy, wf, wr, wRad, wellR)
    const my = Math.max(sb + 0.03, lerp(sy, ty, 0.55))
    const uy = Math.max(my + 0.025, lerp(sy, ty, 0.86))
    const crown = z > 0.86 ? 0.024 : 0.004
    const bw = hw - 0.045, botW = hw - 0.04
    return [[-botW, sb, z], [-hw - 0.015, my, z], [-hw, uy, z], [-bw, ty, z], [-bw * 0.48, ty + crown * 0.78, z], [0, ty + crown, z], [bw * 0.48, ty + crown * 0.78, z], [bw, ty, z], [hw, uy, z], [hw + 0.015, my, z], [botW, sb, z]]
  }, 0.94, null)

  // Open cargo bed outer side panels (z = -2.24..-0.34) with real recessed bed interior!
  const bedZs = new Set([-2.24, -2.08, -1.86, -1.38, -0.90, -0.58, -0.34])
  for (let i = -8; i <= 8; i++) bedZs.add(Number((wr + (i / 8) * wellR).toFixed(3)))
  const sortedBed = [...bedZs].sort((a, b) => a - b)
  for (const sgn of [-1, 1]) {
    const sideRings = sortedBed.map((z) => {
      const hw = 0.95, ty = 0.98, sy = 0.34
      const sb = archFloorYFor(z, sy, wf, wr, wRad, wellR)
      const my = Math.max(sb + 0.03, lerp(sy, ty, 0.55))
      const uy = Math.max(my + 0.025, lerp(sy, ty, 0.86))
      return [
        [sgn * (hw - 0.04), sb, z],
        [sgn * (hw + 0.015), my, z],
        [sgn * hw, uy, z],
        [sgn * (hw - 0.045), ty, z],
      ]
    })
    mb.loft(sideRings, UV.PAINT, MAT_PAINT, false, true, sgn > 0 ? 1 : -1)
    // Inner bed sidewall + black protective bed-rail cap
    mb.box(sgn * 0.84, 0.74, -1.29, 0.08, 0.48, 1.92, UV.UNDERBODY, MAT_TRIM)
    mb.box(sgn * 0.885, 0.995, -1.29, 0.11, 0.032, 1.92, UV.TRIM, MAT_TRIM)
    // Wheel-well hump inside the bed
    mb.box(sgn * 0.67, 0.60, wr, 0.28, 0.24, 0.86, UV.UNDERBODY, MAT_TRIM)
    // Body-side protective molding split cleanly around front & rear wheel arches + door handle + truck mirrors
    mb.box(sgn * 0.928, 0.60,  2.065, 0.026, 0.068, 0.23, UV.TRIM, MAT_TRIM, 0, -sgn * 0.17, 0) // front fender nose
    mb.box(sgn * 0.962, 0.60,  0.325, 0.026, 0.068, 1.23, UV.TRIM, MAT_TRIM)                   // cab door
    mb.box(sgn * 0.962, 0.60, -0.615, 0.026, 0.068, 0.53, UV.TRIM, MAT_TRIM)                   // bed ahead of rear wheel
    mb.box(sgn * 0.962, 0.60, -2.050, 0.026, 0.068, 0.34, UV.TRIM, MAT_TRIM)                   // bed behind rear wheel
    mb.box(sgn * 0.956, 0.885, 0.08, 0.022, 0.052, 0.165, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.966, 0.885, 0.08, 0.014, 0.032, 0.125, UV.CHROME, MAT_CHROME)
    mb.box(sgn * 0.910, 1.055, 0.82, 0.12, 0.085, 0.12, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 1.035, 1.095, 0.78, 0.18, 0.145, 0.11, UV.TRIM, MAT_TRIM)
  }

  // Dark matte bedliner floor + cab rear bulkhead + painted tailgate
  mb.box(0, 0.49, -1.29, 1.64, 0.06, 1.90, UV.UNDERBODY, MAT_TRIM)
  mb.box(0, 0.74, -0.32, 1.76, 0.54, 0.10, UV.UNDERBODY, MAT_TRIM)
  mb.box(0, 0.68, -2.23, 1.80, 0.60, 0.11, UV.PAINT, MAT_PAINT)
  mb.box(0, 0.995, -2.23, 1.82, 0.032, 0.12, UV.TRIM, MAT_TRIM) // tailgate cap
  mb.box(0, 0.86, -2.295, 0.22, 0.075, 0.03, UV.TRIM, MAT_TRIM) // tailgate handle
  mb.box(0, 0.86, -2.310, 0.14, 0.032, 0.02, UV.CHROME, MAT_CHROME)

  buildStyledWheelWells(mb, wf, wr, wRad, wellR, 0.945, 0.58)
  mb.box(0, 0.31, 0, 1.56, 0.055, 4.26, UV.UNDERBODY, MAT_TRIM)
  // Recessed upper front fascia backing only (above bumper top)
  mb.box(0, 0.75, 2.20, 1.54, 0.30, 0.12, UV.PAINT, MAT_PAINT)
  buildSmoothBumper(mb, 1, 2.08, 2.31, 0.32, 0.60, 0.935, 0.49, true, halfW(1.96))
  buildSmoothBumper(mb, -1, -2.14, -2.36, 0.34, 0.58, 0.945, 0.49, true, 0.95)

  // Smooth closed regular cab roof + contoured headliner
  buildSmoothRoof(mb, [
    [-0.28, 1.685, 0.785],
    [ 0.05, 1.720, 0.805],
    [ 0.58, 1.715, 0.798],
    [ 0.85, 1.680, 0.775],
  ], { thickness: 0.048, railDrop: 0.032, crownRise: 0.015 })
  mb.box(0, 1.67, -0.28, 0.44, 0.045, 0.04, UV.TAILLIGHT, MAT_EMIT_LIT) // cab third brake light

  // Pillars & rear cab lower corners
  for (const sgn of [-1, 1]) {
    addAngledPillar(mb, [sgn * 0.885, 0.985, 0.98], [sgn * 0.780, 1.680, 0.82], 0.092, 0.085, UV.PAINT, MAT_PAINT)
    addAngledPillar(mb, [sgn * 0.885, 0.985, -0.26], [sgn * 0.785, 1.680, -0.26], 0.145, 0.145, UV.PAINT, MAT_PAINT)
    addAngledPillar(mb, [sgn * 0.785, 1.680, 0.82], [sgn * 0.785, 1.680, -0.26], 0.045, 0.055, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.900, 1.005, 0.34, 0.036, 0.028, 1.24, UV.TRIM, MAT_TRIM)
  }

  // Windshield, vertical rear cab glass, side cab windows
  mb.quad([-0.83, 0.99, 0.99], [0.83, 0.99, 0.99], [0.75, 1.670, 0.83], [-0.75, 1.670, 0.83], UV.GLASS, MAT_GLASS, 0, 0.25, 1)
  mb.quad([0.74, 1.00, -0.32], [-0.74, 1.00, -0.32], [-0.72, 1.630, -0.32], [0.72, 1.630, -0.32], UV.GLASS, MAT_GLASS, 0, 0, -1)
  for (const sgn of [-1, 1]) {
    mb.quad([sgn * 0.892, 1.01, 0.92], [sgn * 0.892, 1.01, -0.18], [sgn * 0.790, 1.670, -0.18], [sgn * 0.785, 1.670, 0.78], UV.GLASS, MAT_GLASS, sgn, 0.2, 0)
  }

  // Interior (classic bench seat + dash + steering wheel)
  mb.box(0, 0.45, 0.28, 1.58, 0.06, 1.12, UV.UNDERBODY, MAT_INTERIOR)
  mb.box(0, 0.93, 0.78, 1.56, 0.26, 0.42, UV.TRIM, MAT_INTERIOR)
  buildGenericSteeringWheel(mb, 0.38, 1.00, 0.46)
  mb.box(0, 0.65, 0.16, 1.42, 0.14, 0.50, UV.VELOUR, MAT_INTERIOR)
  mb.box(0, 0.96, -0.06, 1.40, 0.56, 0.14, UV.VELOUR, MAT_INTERIOR, -0.16, 0, 0)

  // Front grille, headlights, vertical pickup taillights, plates
  mb.box(0, 0.785, 2.26, 0.88, 0.20, 0.05, UV.CHROME, MAT_CHROME)
  mb.box(0, 0.785, 2.275, 0.82, 0.16, 0.04, UV.GRILLE, MAT_TRIM)
  mb.box(0, 0.785, 2.295, 0.84, 0.032, 0.02, UV.CHROME, MAT_CHROME)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.64, 0.790, 2.24, 0.32, 0.155, 0.08, UV.HEADLIGHT, MAT_EMIT_LIT)
    mb.box(sgn * 0.84, 0.790, 2.18, 0.14, 0.155, 0.14, UV.AMBER, MAT_EMIT_LIT, 0, sgn * 0.45, 0)
    mb.box(sgn * 0.86, 0.76, -2.26, 0.14, 0.30, 0.10, UV.TAILLIGHT, MAT_EMIT_LIT)
    mb.box(sgn * 0.86, 0.60, -2.26, 0.12, 0.08, 0.08, UV.REVERSE, MAT_TRIM)
  }
  mb.quad([-0.145, 0.42, 2.36], [0.145, 0.42, 2.36], [0.145, 0.55, 2.36], [-0.145, 0.55, 2.36], UV.PLATE, MAT_TRIM, 0, 0, 1)
  mb.quad([0.15, 0.43, -2.41], [-0.15, 0.43, -2.41], [-0.15, 0.56, -2.41], [0.15, 0.56, -2.41], UV.PLATE, MAT_TRIM, 0, 0, -1)

  mb.cylX(0, 0.34, wr, 0.048, 0.048, 1.42, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  mb.cylX(0, 0.34, wf, 0.044, 0.044, 1.42, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  buildWheelStyled(mb,  wX, wRad, wf, true, 1, wRad, wW)
  buildWheelStyled(mb, -wX, wRad, wf, false, 1, wRad, wW)
  buildWheelStyled(mb,  wX, wRad, wr, true, 2, wRad, wW)
  buildWheelStyled(mb, -wX, wRad, wr, false, 2, wRad, wW)
}

const _cachedCarMeshes = [null, null, null, null]
const _cachedDriverMeshes = [null, null, null, null]

/**
 * Returns cached typed arrays for the requested classic 90s body style:
 *   0 = Sedan, 1 = Coupe, 2 = SUV, 3 = Pickup Truck
 * { positions, normals, uvs, flags, wheelTags, indices, vertexCount, indexCount }
 */
export function buildClassicCarMesh(styleIdx = 0) {
  const si = ((styleIdx | 0) % CLASSIC_CAR_STYLES.length + CLASSIC_CAR_STYLES.length) % CLASSIC_CAR_STYLES.length
  if (_cachedCarMeshes[si]) return _cachedCarMeshes[si]
  const mb = new MeshBuilder()

  if (si === 1) {
    buildCoupeMesh(mb)
  } else if (si === 2) {
    buildSuvMesh(mb)
  } else if (si === 3) {
    buildTruckMesh(mb)
  } else {
    buildBodyShell(mb)
    buildGreenhouseAndRoof(mb)
    buildInterior(mb)
    buildExteriorDetails(mb)
    // 4 full-detail smooth wheels (wheelTag 1=front axle, 2=rear axle)
    buildWheel(mb,  WHEEL_X, WHEEL_R, WHEEL_Z_F, true, 1)
    buildWheel(mb, -WHEEL_X, WHEEL_R, WHEEL_Z_F, false, 1)
    buildWheel(mb,  WHEEL_X, WHEEL_R, WHEEL_Z_R, true, 2)
    buildWheel(mb, -WHEEL_X, WHEEL_R, WHEEL_Z_R, false, 2)
  }

  _cachedCarMeshes[si] = {
    positions: new Float32Array(mb.pos),
    normals: new Float32Array(mb.nor),
    uvs: new Float32Array(mb.uv),
    flags: new Float32Array(mb.flg),
    wheelTags: new Float32Array(mb.wtag),
    indices: new Uint32Array(mb.idx),
    vertexCount: (mb.pos.length / 3) | 0,
    indexCount: mb.idx.length,
  }
  return _cachedCarMeshes[si]
}

/**
 * Dark silhouette of a seated driver positioned at the left-hand-drive steering wheel.
 * Rendered ONLY on ambient driving vehicles (never on parked block entities).
 */
export function buildClassicCarDriverMesh(styleIdx = 0) {
  const si = ((styleIdx | 0) % CLASSIC_CAR_STYLES.length + CLASSIC_CAR_STYLES.length) % CLASSIC_CAR_STYLES.length
  if (_cachedDriverMeshes[si]) return _cachedDriverMeshes[si]
  const [dx, seatY, dz] = CLASSIC_CAR_STYLES[si].driverPos
  const mb = new MeshBuilder()
  mb.currentWTag = 0

  // Torso (slightly reclined against seat back) + broad rounded shoulders
  mb.box(dx, seatY + 0.25, dz - 0.04, 0.36, 0.42, 0.22, UV.UNDERBODY, MAT_INTERIOR, -0.14, 0, 0)
  mb.box(dx, seatY + 0.42, dz - 0.03, 0.46, 0.14, 0.21, UV.UNDERBODY, MAT_INTERIOR, -0.10, 0, 0)
  // Neck
  mb.cylZ(dx, seatY + 0.50, dz - 0.01, 0.068, 0.068, 0.10, 8, UV.UNDERBODY, MAT_INTERIOR)
  // Rounded human head silhouette (clean upright silhouette visible through windshield & side glass)
  mb.box(dx, seatY + 0.61, dz + 0.01, 0.21, 0.23, 0.22, UV.UNDERBODY, MAT_INTERIOR, 0.04, 0, 0)
  mb.box(dx, seatY + 0.62, dz + 0.01, 0.23, 0.16, 0.18, UV.UNDERBODY, MAT_INTERIOR, 0.04, 0, 0)
  // Two arms angled forward onto the steering wheel rim
  for (const sgn of [-1, 1]) {
    mb.box(dx + sgn * 0.20, seatY + 0.32, dz + 0.13, 0.085, 0.085, 0.34, UV.UNDERBODY, MAT_INTERIOR, 0.24, -sgn * 0.18, 0)
  }

  _cachedDriverMeshes[si] = {
    positions: new Float32Array(mb.pos),
    normals: new Float32Array(mb.nor),
    uvs: new Float32Array(mb.uv),
    flags: new Float32Array(mb.flg),
    wheelTags: new Float32Array(mb.wtag),
    indices: new Uint32Array(mb.idx),
    vertexCount: (mb.pos.length / 3) | 0,
    indexCount: mb.idx.length,
  }
  return _cachedDriverMeshes[si]
}

// Velum Utility Truck (standalone block: velum_utility_truck, numericId 173)
// Built on the pickup truck chassis with a 256x512 atlas:
//   - Top half (v = 0.0..0.5): classic_car.png base body/wheels/glass/lights
//   - Bottom half (v = 0.5..1.0): VELUM door decal, aluminum ladders, steel
//     diamond-plate toolboxes, amber strobe lenses, rack steel, hazard caps
const UTILITY_UV = {
  VELUM_DOOR:   [0.004, 0.504, 0.746, 0.652],
  ALUMINUM:     [0.754, 0.504, 0.996, 0.621],
  TOOLBOX:      [0.004, 0.660, 0.496, 0.839],
  AMBER_ON:     [0.504, 0.660, 0.746, 0.777],
  AMBER_OFF:    [0.754, 0.660, 0.996, 0.777],
  RACK_STEEL:   [0.004, 0.848, 0.246, 0.965],
  HAZARD_CAP:   [0.254, 0.848, 0.496, 0.965],
}

const MAT_AMBER_FLASH_L = { paint: 0, emissive: 2, glass: 0 } // left strobe lens (isEmit = 2.0)
const MAT_AMBER_FLASH_R = { paint: 0, emissive: 3, glass: 0 } // right strobe lens (isEmit = 3.0)

export const UTILITY_TRUCK_SPEC = {
  id: 'velum_utility_truck',
  name: 'Velum Utility Truck',
  paintRgb: [0.910, 0.905, 0.880], // crisp Oxford corporate white
  wheelR: 0.380,
  wheelZF: 1.44,
  wheelZR: -1.38,
  bodyPivotY: 0.68,
  driverPos: [0.38, 0.71, 0.22],
  boxes: [
    [-0.96, 0.00, -2.30,  0.96, 0.98,  2.28],
    [-0.88, 0.98, -0.28,  0.88, 1.73,  0.88],
    [-0.86, 1.73, -2.20,  0.86, 2.08,  0.76], // overhead ladder rack & ladders
  ],
}

const _rotatedUtilityBoxes = [0, 1, 2, 3].map((f) => UTILITY_TRUCK_SPEC.boxes.map((b) => rotateBoxFacing(b, f)))

export function getVelumUtilityTruckCollisionBoxes(facing = 0) {
  return _rotatedUtilityBoxes[facing & 3]
}

let _cachedUtilityTruckMesh = null

export function buildUtilityTruckMesh() {
  if (_cachedUtilityTruckMesh) return _cachedUtilityTruckMesh
  const mb = new MeshBuilder()
  buildTruckMesh(mb)

  // Remap base pickup UV v coordinates from [0..1] into the top half [0..0.5] of velum_utility_truck.png
  for (let i = 1; i < mb.uv.length; i += 2) {
    mb.uv[i] = mb.uv[i] * 0.5
  }
  mb.currentWTag = 0

  // 1. VELUM branding door decals on both cab doors (un-tinted so navy/orange logo pops crisply on white)
  const [du0, dv0, du1, dv1] = UTILITY_UV.VELUM_DOOR
  // Right side door (+X): looking from +X toward -X, left is +Z (front) and right is -Z (rear)
  mb.quad([ 0.979, 0.65,  0.82], [ 0.979, 0.65, -0.18], [ 0.979, 0.96, -0.18], [ 0.979, 0.96,  0.82], [du0, dv0, du1, dv1], MAT_TRIM, 1, 0, 0)
  // Left side door (-X): looking from -X toward +X, left is -Z (rear) and right is +Z (front)
  mb.quad([-0.979, 0.65, -0.18], [-0.979, 0.65,  0.82], [-0.979, 0.96,  0.82], [-0.979, 0.96, -0.18], [du0, dv0, du1, dv1], MAT_TRIM, -1, 0, 0)

  // 2. Steel diamond-plate utility toolboxes inside the left & right cargo bed rails + front cross-bed chest
  for (const sgn of [-1, 1]) {
    // Side-mounted bed toolbox
    mb.box(sgn * 0.62, 0.80, -1.36, 0.38, 0.42, 1.38, UTILITY_UV.TOOLBOX, MAT_TRIM)
    mb.box(sgn * 0.62, 1.02, -1.36, 0.40, 0.04, 1.40, UTILITY_UV.TOOLBOX, MAT_TRIM)
    // Chrome latch handles on inner/top edge
    mb.box(sgn * 0.62, 1.045, -1.04, 0.14, 0.025, 0.08, [UV.CHROME[0], UV.CHROME[1] * 0.5, UV.CHROME[2], UV.CHROME[3] * 0.5], MAT_CHROME)
    mb.box(sgn * 0.62, 1.045, -1.68, 0.14, 0.025, 0.08, [UV.CHROME[0], UV.CHROME[1] * 0.5, UV.CHROME[2], UV.CHROME[3] * 0.5], MAT_CHROME)
  }
  // Cross-bed tool chest tucked behind cab bulkhead
  mb.box(0, 0.92, -0.56, 1.62, 0.42, 0.38, UTILITY_UV.TOOLBOX, MAT_TRIM)
  mb.box(0, 1.14, -0.56, 1.66, 0.045, 0.40, UTILITY_UV.TOOLBOX, MAT_TRIM)
  mb.box(0, 1.165, -0.56, 0.22, 0.025, 0.07, [UV.CHROME[0], UV.CHROME[1] * 0.5, UV.CHROME[2], UV.CHROME[3] * 0.5], MAT_CHROME)

  // 3. Heavy powdercoated utility ladder rack spanning bed & cab roof
  const rackPostZs = [-0.42, -2.12]
  for (const sgn of [-1, 1]) {
    // Vertical rack uprights rising from bed rail caps (y=1.00) to upper deck (y=1.88)
    for (const pz of rackPostZs) {
      mb.box(sgn * 0.85, 1.44, pz, 0.065, 0.88, 0.065, UTILITY_UV.RACK_STEEL, MAT_TRIM)
    }
    // Longitudinal side rail carrying ladders forward over the cab
    mb.box(sgn * 0.85, 1.88, -0.82, 0.065, 0.065, 2.74, UTILITY_UV.RACK_STEEL, MAT_TRIM)
    // Angled cab-guard diagonal brace
    addAngledPillar(mb, [sgn * 0.85, 1.02, -0.44], [sgn * 0.85, 1.86, 0.48], 0.052, 0.052, UTILITY_UV.RACK_STEEL, MAT_TRIM)
  }
  // Upper crossbars (rear, mid, front overhang over cab)
  for (const cz of [-2.12, -1.24, -0.42, 0.48]) {
    mb.box(0, 1.88, cz, 1.76, 0.06, 0.065, UTILITY_UV.RACK_STEEL, MAT_TRIM)
  }
  // Hazard yellow/black reflective corner end-caps on rear rack bar
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.89, 1.88, -2.15, 0.08, 0.08, 0.04, UTILITY_UV.HAZARD_CAP, MAT_TRIM)
  }

  // 4. Two stacked brushed-aluminum extension ladders strapped to the overhead rack
  const drawLadder = (cx, baseY, zStart, zEnd, width, rungCount) => {
    const zMid = (zStart + zEnd) * 0.5
    const zLen = Math.abs(zEnd - zStart)
    const hw = width * 0.5
    for (const ls of [-1, 1]) {
      mb.box(cx + ls * hw, baseY + 0.05, zMid, 0.048, 0.095, zLen, UTILITY_UV.ALUMINUM, MAT_CHROME)
    }
    for (let r = 0; r < rungCount; r++) {
      const t = r / Math.max(1, rungCount - 1)
      const rz = zStart + (zEnd - zStart) * (0.04 + t * 0.92)
      mb.box(cx, baseY + 0.05, rz, width - 0.04, 0.032, 0.032, UTILITY_UV.ALUMINUM, MAT_CHROME)
    }
  }
  // Main wide extension ladder + slightly narrower top section stacked cleanly
  drawLadder(-0.22, 1.92, -2.38, 0.72, 0.52, 12)
  drawLadder( 0.42, 1.92, -2.28, 0.58, 0.44, 11)
  drawLadder(-0.22, 2.01, -2.18, 0.46, 0.44, 10)

  // 5. Dual-lens flashing orange amber roof lightbar mounted ahead of cab rack overhang
  mb.box(0, 1.745, 0.28, 0.96, 0.055, 0.20, UTILITY_UV.RACK_STEEL, MAT_TRIM) // mounting base
  mb.box(0, 1.805, 0.28, 0.14, 0.095, 0.18, UTILITY_UV.RACK_STEEL, MAT_TRIM) // center divider
  // Left & Right strobe lens pods (independently animated via MAT_AMBER_FLASH_L / R)
  mb.box(-0.27, 1.805, 0.28, 0.36, 0.095, 0.175, UTILITY_UV.AMBER_ON, MAT_AMBER_FLASH_L)
  mb.box( 0.27, 1.805, 0.28, 0.36, 0.095, 0.175, UTILITY_UV.AMBER_ON, MAT_AMBER_FLASH_R)

  _cachedUtilityTruckMesh = {
    positions: new Float32Array(mb.pos),
    normals: new Float32Array(mb.nor),
    uvs: new Float32Array(mb.uv),
    flags: new Float32Array(mb.flg),
    wheelTags: new Float32Array(mb.wtag),
    indices: new Uint32Array(mb.idx),
    vertexCount: (mb.pos.length / 3) | 0,
    indexCount: mb.idx.length,
  }
  return _cachedUtilityTruckMesh
}

// 1990s Mail Truck (standalone parked block: mail_truck, numericId 174)
// Boxy Grumman LLV-style postal delivery truck with a 256x512 atlas:
//   - Top half (v = 0.0..0.5): classic_car.png base wheels/glass/chrome/trim
//   - Bottom half (v = 0.5..1.0): postal red/white/blue stripe, MAIL door
//     badge, corrugated aluminum roll-up rear door, brushed aluminum body,
//     unlit amber roof beacon lens, matte black rubber trim, and PO 418 plate
const MAIL_UV = {
  SIDE_STRIPE: [0.004, 0.502, 0.746, 0.654],
  MAIL_DOOR:   [0.754, 0.502, 0.996, 0.654],
  ROLL_DOOR:   [0.004, 0.658, 0.496, 0.842],
  ALUM_BODY:   [0.504, 0.658, 0.746, 0.842],
  AMBER_OFF:   [0.754, 0.658, 0.996, 0.842],
  RUBBER:      [0.004, 0.846, 0.246, 0.967],
  PLATE_PO:    [0.254, 0.846, 0.496, 0.967],
}

export const MAIL_TRUCK_SPEC = {
  id: 'mail_truck',
  name: '90s Mail Truck',
  paintRgb: [0.925, 0.922, 0.895], // warm postal fleet white
  wheelR: 0.340,
  wheelZF: 1.38,
  wheelZR: -1.16,
  bodyPivotY: 0.56,
  driverPos: [-0.36, 0.80, 0.65], // right-hand drive Grumman LLV
  boxes: [
    [-0.90, 0.00, -2.10,  0.90, 2.18,  1.35],
    [-0.88, 0.00,  1.35,  0.88, 1.18,  2.08],
  ],
}

const _rotatedMailBoxes = [0, 1, 2, 3].map((f) => MAIL_TRUCK_SPEC.boxes.map((b) => rotateBoxFacing(b, f)))

export function getMailTruckCollisionBoxes(facing = 0) {
  return _rotatedMailBoxes[facing & 3]
}

let _cachedMailTruckMesh = null

export function buildMailTruckMesh() {
  if (_cachedMailTruckMesh) return _cachedMailTruckMesh
  const mb = new MeshBuilder()

  const wRad = MAIL_TRUCK_SPEC.wheelR
  const wW = 0.205
  const wf = MAIL_TRUCK_SPEC.wheelZF
  const wr = MAIL_TRUCK_SPEC.wheelZR
  const wX = 0.775
  const wellR = 0.390

  // Phase 1: Base parts using classic_car.png UVs (auto-remapped to v = 0..0.5)
  buildCircularWheelWells(mb, wf, wr, wRad, wellR, 0.900, 0.56)

  // Underbody chassis rails, axles, and exhaust (parked & dead — no glowing parts)
  mb.box(0, 0.31, -0.05, 1.48, 0.08, 3.88, UV.UNDERBODY, MAT_TRIM)
  mb.cylX(0, 0.31, wr, 0.046, 0.046, 1.38, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  mb.cylX(0, 0.31, wf, 0.042, 0.042, 1.38, 8, UV.UNDERBODY, MAT_TRIM, false, false)
  mb.cylZ(-0.48, 0.25, -1.96, 0.032, 0.032, 0.28, 10, UV.CHROME, MAT_CHROME)

  // Front black slat grille & unlit sealed-beam headlights + amber corner lamps
  mb.box(0, 0.76, 2.062, 0.90, 0.26, 0.05, UV.TRIM, MAT_TRIM)
  mb.box(0, 0.76, 2.078, 0.82, 0.20, 0.04, UV.GRILLE, MAT_TRIM)
  for (const sgn of [-1, 1]) {
    // Headlight bezel & unlit fluted lens
    mb.box(sgn * 0.62, 0.78, 2.065, 0.27, 0.19, 0.05, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.62, 0.78, 2.082, 0.21, 0.14, 0.03, UV.HEADLIGHT, MAT_TRIM)
    // Lower amber turn signal (unlit)
    mb.box(sgn * 0.62, 0.62, 2.076, 0.20, 0.075, 0.03, UV.AMBER, MAT_TRIM)
    // Rear vertical taillight cluster (unlit red brake + amber turn + clear backup)
    mb.box(sgn * 0.78, 0.86, -2.096, 0.12, 0.34, 0.04, UV.TRIM, MAT_TRIM)
    mb.box(sgn * 0.78, 0.94, -2.110, 0.085, 0.14, 0.025, UV.TAILLIGHT, MAT_TRIM)
    mb.box(sgn * 0.78, 0.81, -2.110, 0.085, 0.085, 0.025, UV.AMBER, MAT_TRIM)
    mb.box(sgn * 0.78, 0.73, -2.110, 0.085, 0.055, 0.025, UV.REVERSE, MAT_TRIM)
    // Chrome tubular mirror stalks + commercial door handles
    mb.box(sgn * 0.915, 1.32, 1.12, 0.035, 0.022, 0.18, UV.CHROME, MAT_CHROME)
    mb.box(sgn * 0.915, 1.62, 1.12, 0.035, 0.022, 0.18, UV.CHROME, MAT_CHROME)
    mb.box(sgn * 1.005, 1.47, 1.03, 0.024, 0.34, 0.024, UV.CHROME, MAT_CHROME)
    mb.box(sgn * 0.912, 0.94, 0.44, 0.022, 0.048, 0.14, UV.CHROME, MAT_CHROME)
  }

  // Rear roll-up door chrome T-handle & lock cylinder
  mb.box(0.0, 0.64, -2.118, 0.24, 0.06, 0.03, UV.TRIM, MAT_TRIM)
  mb.box(0.0, 0.64, -2.132, 0.16, 0.028, 0.02, UV.CHROME, MAT_CHROME)

  // Right-hand-drive interior silhouette (dash, steering wheel on -X, single mail carrier seat + parcel shelf)
  mb.box(0, 0.44, 0.62, 1.56, 0.06, 1.40, UV.UNDERBODY, MAT_INTERIOR)
  mb.box(0, 1.04, 1.12, 1.58, 0.28, 0.42, UV.TRIM, MAT_INTERIOR)
  mb.box(-0.36, 1.18, 1.10, 0.42, 0.12, 0.28, UV.TRIM, MAT_INTERIOR)
  // Gauge cluster (unlit — truck is dead)
  mb.quad(
    [-0.20, 1.07, 0.90],
    [-0.52, 1.07, 0.90],
    [-0.52, 1.19, 0.91],
    [-0.20, 1.19, 0.91],
    UV.DASH, MAT_INTERIOR, 0, 0.1, -1
  )
  buildGenericSteeringWheel(mb, -0.36, 1.12, 0.80)
  // Driver seat (right side -X) + flat aluminum mail sorting tray (left side +X)
  mb.box(-0.36, 0.66, 0.48, 0.46, 0.14, 0.48, UV.VELOUR, MAT_INTERIOR)
  mb.box(-0.36, 0.98, 0.26, 0.44, 0.56, 0.12, UV.VELOUR, MAT_INTERIOR, -0.14, 0, 0)
  mb.box(-0.36, 1.32, 0.22, 0.24, 0.16, 0.09, UV.VELOUR, MAT_INTERIOR)
  mb.box(0.42, 0.92, 0.62, 0.58, 0.06, 0.66, UV.CHROME, MAT_INTERIOR)
  // Bulkhead partition separating cab from cargo bay
  mb.box(0, 1.24, 0.12, 1.70, 1.66, 0.06, UV.UNDERBODY, MAT_INTERIOR)

  // Tinted windshield (slightly raked Grumman LLV glass) + side sliding cab windows
  mb.quad(
    [-0.81, 1.18, 1.36],
    [ 0.81, 1.18, 1.36],
    [ 0.77, 1.98, 1.22],
    [-0.77, 1.98, 1.22],
    UV.GLASS, MAT_GLASS, 0, 0.18, 1
  )
  for (const sgn of [-1, 1]) {
    // Front cab sliding door glass
    mb.quad(
      sgn > 0 ? [ 0.892, 1.18, 1.18] : [-0.892, 1.18, 0.34],
      sgn > 0 ? [ 0.892, 1.18, 0.34] : [-0.892, 1.18, 1.18],
      sgn > 0 ? [ 0.892, 1.92, 0.34] : [-0.892, 1.92, 1.12],
      sgn > 0 ? [ 0.892, 1.92, 1.12] : [-0.892, 1.92, 0.34],
      UV.GLASS, MAT_GLASS, sgn, 0, 0
    )
    // Chrome/silver side mirror housing
    mb.box(sgn * 1.005, 1.47, 1.04, 0.11, 0.28, 0.04, UV.TRIM, MAT_TRIM)
    mb.quad(
      sgn > 0 ? [0.955, 1.35, 1.018] : [-1.055, 1.35, 1.018],
      sgn > 0 ? [1.055, 1.35, 1.018] : [-0.955, 1.35, 1.018],
      sgn > 0 ? [1.055, 1.59, 1.018] : [-0.955, 1.59, 1.018],
      sgn > 0 ? [0.955, 1.59, 1.018] : [-1.055, 1.59, 1.018],
      UV.CHROME, MAT_CHROME, 0, 0, -1
    )
  }

  // 4 chunky commercial mail truck wheels (tag 1 = front, 2 = rear)
  buildWheelSteel(mb,  wX, wRad, wf, true,  1, wRad, wW)
  buildWheelSteel(mb, -wX, wRad, wf, false, 1, wRad, wW)
  buildWheelSteel(mb,  wX, wRad, wr, true,  2, wRad, wW)
  buildWheelSteel(mb, -wX, wRad, wr, false, 2, wRad, wW)

  // Remap all base UV v coordinates from [0..1] into top half [0..0.5] of mail_truck.png
  for (let i = 1; i < mb.uv.length; i += 2) {
    mb.uv[i] = mb.uv[i] * 0.5
  }
  mb.currentWTag = 0

  // Phase 2: Boxy Grumman LLV body & postal livery using bottom half (MAIL_UV)
  const archTopY = wRad + wellR // 0.730 — exact circular apex above wheel center
  const ySill = 0.36
  // Rear cargo box split cleanly around rear wheel wells (wr = -1.16, span z = -1.55..-0.77)
  mb.box(0, (archTopY + 2.18) * 0.5, -0.91, 1.80, 2.18 - archTopY, 2.38, MAIL_UV.ALUM_BODY, MAT_TRIM)
  mb.box(0, (ySill + archTopY) * 0.5, (-2.10 + (wr - wellR)) * 0.5, 1.80, archTopY - ySill, (wr - wellR) - (-2.10), MAIL_UV.ALUM_BODY, MAT_TRIM)
  mb.box(0, (ySill + archTopY) * 0.5, ((wr + wellR) + 0.28) * 0.5, 1.80, archTopY - ySill, 0.28 - (wr + wellR), MAIL_UV.ALUM_BODY, MAT_TRIM)
  // Inner cargo bay core strictly inside wheelhouse backplates (width 1.08 < 1.12)
  mb.box(0, (ySill + archTopY) * 0.5, wr, 1.08, archTopY - ySill, wellR * 2, MAIL_UV.ALUM_BODY, MAT_TRIM)
  // Upper cab roof & header brow over windshield (z = 0.28..1.28, y = 1.96..2.18)
  mb.box(0, 2.07, 0.78, 1.80, 0.22, 1.00, MAIL_UV.ALUM_BODY, MAT_TRIM)
  mb.box(0, 2.185, -0.44, 1.72, 0.04, 3.30, MAIL_UV.ALUM_BODY, MAT_TRIM) // slight roof cap
  // Lower cab door flanks & exact circular wheel arch cutouts (front wheel wf = 1.38, span z = 0.99..1.77)
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.855, (archTopY + 1.16) * 0.5, (0.28 + 1.35) * 0.5, 0.09, 1.16 - archTopY, 1.35 - 0.28, MAIL_UV.ALUM_BODY, MAT_TRIM)
    mb.box(sgn * 0.855, (ySill + archTopY) * 0.5, (0.28 + (wf - wellR)) * 0.5, 0.09, archTopY - ySill, (wf - wellR) - 0.28, MAIL_UV.ALUM_BODY, MAT_TRIM)
    buildArchCutoutSpandrels(mb, sgn * 0.900, sgn, wr, wRad, wellR, ySill, archTopY, MAIL_UV.ALUM_BODY, MAT_TRIM)
    buildArchCutoutSpandrels(mb, sgn * 0.900, sgn, wf, wRad, wellR, ySill, archTopY, MAIL_UV.ALUM_BODY, MAT_TRIM)
    buildRubberArchLip(mb, sgn * 0.892, sgn * 0.908, sgn, wr, wRad, wellR, MAIL_UV.RUBBER, MAT_TRIM)
    buildRubberArchLip(mb, sgn * 0.892, sgn * 0.908, sgn, wf, wRad, wellR, MAIL_UV.RUBBER, MAT_TRIM)
    // Thin A-pillar framing windshield edge
    addAngledPillar(mb, [sgn * 0.855, 1.15, 1.35], [sgn * 0.835, 2.00, 1.22], 0.095, 0.11, MAIL_UV.ALUM_BODY, MAT_TRIM)
    // Door divider mullion between sliding glass panes
    mb.box(sgn * 0.896, 1.55, 0.75, 0.025, 0.74, 0.045, MAIL_UV.RUBBER, MAT_TRIM)
    // Upper/lower black window gasket rails
    mb.box(sgn * 0.896, 1.94, 0.74, 0.032, 0.045, 0.90, MAIL_UV.RUBBER, MAT_TRIM)
    mb.box(sgn * 0.896, 1.16, 0.74, 0.032, 0.045, 0.92, MAIL_UV.RUBBER, MAT_TRIM)
    // Black rubber rear-side lower fender kick trim
    mb.box(sgn * 0.908, 0.42, -1.84, 0.022, 0.12, 0.52, MAIL_UV.RUBBER, MAT_TRIM)
    // Black roof edge rain gutter rail
    mb.box(sgn * 0.908, 2.13, -0.44, 0.028, 0.042, 3.36, MAIL_UV.RUBBER, MAT_TRIM)
  }

  // Front Grumman LLV nose split cleanly around front wheel wells (outer width 1.80 flush with door arch)
  mb.box(0, (archTopY + 1.08) * 0.5, 1.68, 1.80, 1.08 - archTopY, 0.76, MAIL_UV.ALUM_BODY, MAT_TRIM)
  mb.box(0, (ySill + archTopY) * 0.5, (1.30 + (wf + wellR)) * 0.5, 1.08, archTopY - ySill, (wf + wellR) - 1.30, MAIL_UV.ALUM_BODY, MAT_TRIM)
  mb.box(0, (ySill + archTopY) * 0.5, ((wf + wellR) + 2.06) * 0.5, 1.80, archTopY - ySill, 2.06 - (wf + wellR), MAIL_UV.ALUM_BODY, MAT_TRIM)
  // Gently sloped hood lid dropping from cowl (y=1.18, z=1.34) to front nose (y=1.06, z=2.06)
  mb.box(0, 1.11, 1.70, 1.76, 0.09, 0.75, MAIL_UV.ALUM_BODY, MAT_TRIM, 0.16, 0, 0)
  // Lower black cowl / windshield gasket & twin wipers
  mb.box(0, 1.175, 1.365, 1.72, 0.06, 0.08, MAIL_UV.RUBBER, MAT_TRIM)
  mb.box(0, 1.995, 1.235, 1.68, 0.055, 0.07, MAIL_UV.RUBBER, MAT_TRIM)
  mb.box(0.32, 1.23, 1.385, 0.46, 0.022, 0.026, MAIL_UV.RUBBER, MAT_TRIM, 0, 0.08, -0.08)
  mb.box(-0.28, 1.23, 1.385, 0.46, 0.022, 0.026, MAIL_UV.RUBBER, MAT_TRIM, 0, 0.08, -0.08)

  // Heavy-duty black rubber front & rear step bumpers
  mb.box(0, 0.42, 2.09, 1.84, 0.19, 0.16, MAIL_UV.RUBBER, MAT_TRIM)
  mb.box(0, 0.39, -2.14, 1.86, 0.20, 0.18, MAIL_UV.RUBBER, MAT_TRIM)
  // Black ribbed rubber mud flaps behind rear wheels
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.78, 0.22, -1.58, 0.24, 0.28, 0.03, MAIL_UV.RUBBER, MAT_TRIM)
  }

  // Front & Rear PO 418 license plates
  mb.quad(
    [-0.145, 0.355, 2.174],
    [ 0.145, 0.355, 2.174],
    [ 0.145, 0.485, 2.174],
    [-0.145, 0.485, 2.174],
    MAIL_UV.PLATE_PO, MAT_TRIM, 0, 0, 1
  )
  mb.quad(
    [ 0.150, 0.325, -2.234],
    [-0.150, 0.325, -2.234],
    [-0.150, 0.455, -2.234],
    [ 0.150, 0.455, -2.234],
    MAIL_UV.PLATE_PO, MAT_TRIM, 0, 0, -1
  )

  // Corrugated aluminum rear roll-up door inset in black frame
  mb.box(0, 1.28, -2.095, 1.38, 1.48, 0.03, MAIL_UV.RUBBER, MAT_TRIM)
  mb.quad(
    [ 0.64, 0.58, -2.114],
    [-0.64, 0.58, -2.114],
    [-0.64, 1.98, -2.114],
    [ 0.64, 1.98, -2.114],
    MAIL_UV.ROLL_DOOR, MAT_TRIM, 0, 0, -1
  )

  // Classic red/white/blue postal stripe running continuously down both flanks (un-mirrored!)
  const [su0, sv0, su1, sv1] = MAIL_UV.SIDE_STRIPE
  // Right flank (+X): looking from +X toward -X, left is +Z (front), right is -Z (rear)
  mb.quad([ 0.906, 0.76,  0.28], [ 0.906, 0.76, -2.08], [ 0.906, 1.02, -2.08], [ 0.906, 1.02,  0.28], [su0, sv0, su1, sv1], MAT_TRIM,  1, 0, 0)
  // Left flank (-X): looking from -X toward +X, left is -Z (rear), right is +Z (front)
  mb.quad([-0.906, 0.76, -2.08], [-0.906, 0.76,  0.28], [-0.906, 1.02,  0.28], [-0.906, 1.02, -2.08], [su0, sv0, su1, sv1], MAT_TRIM, -1, 0, 0)
  // Matching nose flank stripe forward of front doors (flush on x = ±0.906, clear above wheel arch)
  mb.quad([ 0.906, 0.76,  2.02], [ 0.906, 0.76,  1.35], [ 0.906, 0.98,  1.35], [ 0.906, 0.98,  2.02], [su0, sv0, su1, sv1], MAT_TRIM,  1, 0, 0)
  mb.quad([-0.906, 0.76,  1.35], [-0.906, 0.76,  2.02], [-0.906, 0.98,  2.02], [-0.906, 0.98,  1.35], [su0, sv0, su1, sv1], MAT_TRIM, -1, 0, 0)

  // Winged crest MAIL door decals on both sliding cab doors (cleared behind front wheel arch at z = 0.99)
  const [mu0, mv0, mu1, mv1] = MAIL_UV.MAIL_DOOR
  mb.quad([ 0.906, 0.68,  0.96], [ 0.906, 0.68,  0.34], [ 0.906, 1.10,  0.34], [ 0.906, 1.10,  0.96], [mu0, mv0, mu1, mv1], MAT_TRIM,  1, 0, 0)
  mb.quad([-0.906, 0.68,  0.34], [-0.906, 0.68,  0.96], [-0.906, 1.10,  0.96], [-0.906, 1.10,  0.34], [mu0, mv0, mu1, mv1], MAT_TRIM, -1, 0, 0)

  // Front hood & rear roof corner postal stripe accent strips
  mb.quad([-0.895, 0.92, 2.066], [ 0.895, 0.92, 2.066], [ 0.895, 1.04, 2.066], [-0.895, 1.04, 2.066], MAIL_UV.SIDE_STRIPE, MAT_TRIM, 0, 0, 1)
  mb.quad([ 0.88, 2.01, -2.104], [-0.88, 2.01, -2.104], [-0.88, 2.13, -2.104], [ 0.88, 2.13, -2.104], MAIL_UV.SIDE_STRIPE, MAT_TRIM, 0, 0, -1)

  // Unlit roof amber hazard beacon (dead parked mail truck — MAT_TRIM, emissive = 0)
  mb.box(0, 2.215, -1.68, 0.22, 0.045, 0.22, MAIL_UV.RUBBER, MAT_TRIM)
  mb.box(0, 2.285, -1.68, 0.16, 0.10, 0.16, MAIL_UV.AMBER_OFF, MAT_TRIM)

  // Unlit rear upper corner clearance markers
  for (const sgn of [-1, 1]) {
    mb.box(sgn * 0.78, 2.10, -2.106, 0.09, 0.055, 0.025, MAIL_UV.AMBER_OFF, MAT_TRIM)
  }

  _cachedMailTruckMesh = {
    positions: new Float32Array(mb.pos),
    normals: new Float32Array(mb.nor),
    uvs: new Float32Array(mb.uv),
    flags: new Float32Array(mb.flg),
    wheelTags: new Float32Array(mb.wtag),
    indices: new Uint32Array(mb.idx),
    vertexCount: (mb.pos.length / 3) | 0,
    indexCount: mb.idx.length,
  }
  return _cachedMailTruckMesh
}


