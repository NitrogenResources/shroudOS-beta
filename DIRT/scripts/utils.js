// Shared low-level math, buffer growth, spatial packing, RNG, and shading helpers

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

export function lerp(a, b, t) {
  return a + (b - a) * t
}

// Fast smooth Padé approximant for tanh (~10x faster than Math.tanh in per-sample loops)
export function fastTanh(x) {
  if (x >= 3) return 1
  if (x <= -3) return -1
  const x2 = x * x
  return (x * (27 + x2)) / (27 + 9 * x2)
}

export function growFloat32(arr, minLen, initialCap = 1024) {
  let cap = arr.length || initialCap
  while (cap < minLen) cap *= 2
  const next = new Float32Array(cap)
  next.set(arr)
  return next
}

export function growUint32(arr, minLen, initialCap = 512) {
  let cap = arr.length || initialCap
  while (cap < minLen) cap *= 2
  const next = new Uint32Array(cap)
  next.set(arr)
  return next
}

export function shadeFromNormal(nx, ny, nz) {
  const ax = Math.abs(nx)
  const ay = Math.abs(ny)
  const az = Math.abs(nz)
  if (ay >= ax && ay >= az) return ny >= 0 ? 1.0 : 0.80
  if (az >= ax) return nz >= 0 ? 0.94 : 0.88
  return nx >= 0 ? 0.91 : 0.85
}

export function createMulberry32Rng(seed) {
  let a = (seed >>> 0) || 1
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function chunkKeyInt(cx, cz) {
  return (cx + 0x800000) * 0x1000000 + (cz + 0x800000)
}

export function lightFieldKeyInt(bx, by, bz) {
  return (bx + 0x80000) * 0x10000000 + (bz + 0x80000) * 256 + by
}

export function distSqXZ(ax, az, bx, bz) {
  const dx = ax - bx
  const dz = az - bz
  return dx * dx + dz * dz
}

export function distSq3D(ax, ay, az, bx, by, bz) {
  const dx = ax - bx
  const dy = ay - by
  const dz = az - bz
  return dx * dx + dy * dy + dz * dz
}
