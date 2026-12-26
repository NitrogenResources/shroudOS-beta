import { Registry } from './registry.js'
import { CHUNK_HEIGHT } from './world.js'
import { clamp } from './utils.js'

const MAX_HORIZ_PROBE = 18
const MAX_CEIL_PROBE = 14
const MAX_FLOOR_PROBE = 6
const INV_SQRT2 = Math.SQRT1_2
const OCC_CACHE_TTL_MS = 120
const OCC_CACHE_MAX_ENTRIES = 128

const HORIZ_RAYS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [INV_SQRT2, 0, INV_SQRT2],
  [-INV_SQRT2, 0, INV_SQRT2],
  [INV_SQRT2, 0, -INV_SQRT2],
  [-INV_SQRT2, 0, -INV_SQRT2],
]

const UP_DIAG_RAYS = [
  [INV_SQRT2, INV_SQRT2, 0],
  [-INV_SQRT2, INV_SQRT2, 0],
  [0, INV_SQRT2, INV_SQRT2],
  [0, INV_SQRT2, -INV_SQRT2],
]



function getBlockReflectance(numericId) {
  const table = Registry.acousticReflectanceFlags
  if (table && numericId >= 0 && numericId < table.length) {
    return table[numericId]
  }
  return Registry.getAcousticReflectance(numericId)
}

function isVoxelSolidFast(world, ix, iy, iz, bid, hasIsSolidInt, hasIsSolid) {
  const dynTable = Registry.dynamicSolidFlags
  if (dynTable && bid >= 0 && bid < dynTable.length && dynTable[bid] !== 0) {
    if (hasIsSolidInt) return world.isSolidInt(ix, iy, iz)
    if (hasIsSolid) return world.isSolid(ix, iy, iz)
  }
  const solidTable = Registry.solidFlags
  if (solidTable && bid >= 0 && bid < solidTable.length) {
    return solidTable[bid] !== 0
  }
  if (hasIsSolidInt) return world.isSolidInt(ix, iy, iz)
  if (hasIsSolid) return world.isSolid(ix, iy, iz)
  return Boolean(Registry.getBlock(bid)?.solid)
}

const _probeDist = new Float64Array(8)
const _probeHit = new Uint8Array(8)
let _rayOutHit = false
let _rayOutDist = 0
let _rayOutReflectance = 0.5

// Fast 3D DDA traversal (single voxel lookup per entered cell, using flat solid & reflectance flags)
function castVoxelProbeRay(world, ox, oy, oz, dx, dy, dz, maxDist) {
  let ix = Math.floor(ox)
  let iy = Math.floor(oy)
  let iz = Math.floor(oz)

  if (iy < 0 || iy >= CHUNK_HEIGHT) {
    _rayOutHit = false
    _rayOutDist = maxDist
    _rayOutReflectance = 0.5
    return
  }

  const hasFastInt = typeof world.getBlockInt === 'function'
  const hasIsSolidInt = typeof world.isSolidInt === 'function'
  const hasIsSolid = typeof world.isSolid === 'function'

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0

  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity
  const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity

  let tMaxX = dx > 0 ? (ix + 1 - ox) * tDeltaX : dx < 0 ? (ox - ix) * tDeltaX : Infinity
  let tMaxY = dy > 0 ? (iy + 1 - oy) * tDeltaY : dy < 0 ? (oy - iy) * tDeltaY : Infinity
  let tMaxZ = dz > 0 ? (iz + 1 - oz) * tDeltaZ : dz < 0 ? (oz - iz) * tDeltaZ : Infinity

  let t = 0
  while (true) {
    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        t = tMaxX
        if (t > maxDist) break
        ix += stepX
        tMaxX += tDeltaX
      } else {
        t = tMaxZ
        if (t > maxDist) break
        iz += stepZ
        tMaxZ += tDeltaZ
      }
    } else {
      if (tMaxY < tMaxZ) {
        t = tMaxY
        if (t > maxDist) break
        iy += stepY
        tMaxY += tDeltaY
      } else {
        t = tMaxZ
        if (t > maxDist) break
        iz += stepZ
        tMaxZ += tDeltaZ
      }
    }

    if (iy < 0 || iy >= CHUNK_HEIGHT) break

    const bid = hasFastInt ? world.getBlockInt(ix, iy, iz) : world.getBlock(ix, iy, iz)
    if (bid === 0) continue
    if (!isVoxelSolidFast(world, ix, iy, iz, bid, hasIsSolidInt, hasIsSolid)) continue

    _rayOutHit = true
    _rayOutDist = Math.max(0.5, t)
    _rayOutReflectance = getBlockReflectance(bid)
    return
  }

  _rayOutHit = false
  _rayOutDist = maxDist
  _rayOutReflectance = 0.5
}

export function createDefaultAcoustics() {
  return {
    envName: 'outdoor',
    wet: 0.05,
    rt60: 0.18,
    earlyDelayMs: 20,
    earlyGain: 0.06,
    hallSlapMs: 48,
    hallSlapGain: 0.0,
    hallPan: 0.0,
    damping: 0.72,
    outdoorFactor: 1.0,
    enclosedRatio: 0.0,
    hallwayFactor: 0.0,
    roomSize: 0.3,
  }
}

export function probeAcousticSpace(world, eyePos, listenerRight = null, out = null) {
  if (!world || !eyePos || typeof world.getBlock !== 'function') {
    if (!out) return createDefaultAcoustics()
    out.envName = 'outdoor'
    out.wet = 0.05
    out.rt60 = 0.18
    out.earlyDelayMs = 20
    out.earlyGain = 0.06
    out.hallSlapMs = 48
    out.hallSlapGain = 0.0
    out.hallPan = 0.0
    out.damping = 0.72
    out.outdoorFactor = 1.0
    out.enclosedRatio = 0.0
    out.hallwayFactor = 0.0
    out.roomSize = 0.3
    return out
  }

  const ox = eyePos[0]
  const oy = eyePos[1]
  const oz = eyePos[2]

  // 8 horizontal probes (+X, -X, +Z, -Z, and 4 diagonals)
  let hSum = 0
  let hHits = 0
  let refSum = 0
  let refCount = 0

  for (let i = 0; i < 8; i++) {
    const r = HORIZ_RAYS[i]
    castVoxelProbeRay(world, ox, oy, oz, r[0], 0, r[2], MAX_HORIZ_PROBE)
    _probeHit[i] = _rayOutHit ? 1 : 0
    _probeDist[i] = _rayOutDist
    hSum += _rayOutDist
    if (_rayOutHit) {
      hHits++
      refSum += _rayOutReflectance
      refCount++
    }
  }

  // Upward ceiling ray + 4 angled upward rays to catch skylights/overhangs accurately
  castVoxelProbeRay(world, ox, oy, oz, 0, 1, 0, MAX_CEIL_PROBE)
  const upHit = _rayOutHit
  const upHitDist = _rayOutDist
  if (upHit) {
    refSum += _rayOutReflectance
    refCount++
  }

  let upDiagHits = 0
  for (let i = 0; i < UP_DIAG_RAYS.length; i++) {
    const r = UP_DIAG_RAYS[i]
    castVoxelProbeRay(world, ox, oy, oz, r[0], r[1], r[2], MAX_CEIL_PROBE)
    if (_rayOutHit) {
      upDiagHits++
      refSum += _rayOutReflectance
      refCount++
    }
  }

  // Floor reflectance probe
  castVoxelProbeRay(world, ox, oy, oz, 0, -1, 0, MAX_FLOOR_PROBE)
  if (_rayOutHit) {
    refSum += _rayOutReflectance
    refCount++
  }

  const ceilingEnclosed = upHit || upDiagHits >= 3
  const ceilingDist = upHit ? upHitDist : (upDiagHits >= 3 ? 6.5 : MAX_CEIL_PROBE)
  const horizEnclosed = hHits / 8
  const rawEnclosed = clamp(
    horizEnclosed * (ceilingEnclosed ? 0.72 : 0.34) +
      (upHit ? 0.22 : 0) +
      (upDiagHits / 4) * 0.14,
    0,
    1
  )
  const outdoorFactor = clamp(
    (upHit ? 0.0 : 0.62) + (1 - horizEnclosed) * 0.45 - (upDiagHits / 4) * 0.22,
    0,
    1
  )

  // Measure axis spans along X, Z, and both horizontal diagonals
  const spanX = _probeDist[0] + _probeDist[1]
  const spanZ = _probeDist[2] + _probeDist[3]
  const spanD1 = _probeDist[4] + _probeDist[7] // +X+Z / -X-Z
  const spanD2 = _probeDist[5] + _probeDist[6] // -X+Z / +X-Z

  const cardinalRatio = Math.max(spanX, spanZ) / Math.max(1.4, Math.min(spanX, spanZ))
  const diagRatio = Math.max(spanD1, spanD2) / Math.max(1.4, Math.min(spanD1, spanD2))

  let minSpan, maxSpan, openAxisX, openAxisZ
  if (cardinalRatio >= diagRatio) {
    minSpan = Math.min(spanX, spanZ)
    maxSpan = Math.max(spanX, spanZ)
    if (spanZ >= spanX) {
      openAxisX = 0
      openAxisZ = 1
    } else {
      openAxisX = 1
      openAxisZ = 0
    }
  } else {
    minSpan = Math.min(spanD1, spanD2)
    maxSpan = Math.max(spanD1, spanD2)
    if (spanD1 >= spanD2) {
      openAxisX = INV_SQRT2
      openAxisZ = INV_SQRT2
    } else {
      openAxisX = -INV_SQRT2
      openAxisZ = INV_SQRT2
    }
  }

  const aspectRatio = maxSpan / Math.max(1.5, minSpan)
  const narrowEnough = clamp((6.8 - minSpan) / 3.8, 0, 1)
  const longEnough = clamp((aspectRatio - 1.75) / 1.85, 0, 1)
  const corridorRoof = ceilingEnclosed ? 1.0 : 0.35
  const hallwayFactor = clamp(narrowEnough * longEnough * corridorRoof * (0.4 + 0.6 * rawEnclosed), 0, 1)

  const avgHoriz = hSum / 8
  const avgReflect = refCount > 0 ? refSum / refCount : 0.65
  const roomSize = clamp((avgHoriz - 1.8) / 12.5 + clamp((ceilingDist - 2.5) / 12, 0, 0.35), 0, 1)

  // Stereo bias for longitudinal hallway bounce relative to listener's right vector
  let hallPan = 0
  if (listenerRight && hallwayFactor > 0.1) {
    const dotRight = openAxisX * listenerRight[0] + openAxisZ * listenerRight[2]
    hallPan = clamp(dotRight * 0.72, -0.75, 0.75)
  }

  // Blend acoustic regimes smoothly: Outdoor vs Closed Room vs Long Hallway vs Large Cavern
  const indoorWeight = clamp(1 - outdoorFactor * 0.92, 0.08, 1)

  // Base enclosed room vs large cavern character
  const baseRt60 = 0.44 + roomSize * 1.45 + rawEnclosed * 0.18
  const baseWet = 0.24 + roomSize * 0.20 + rawEnclosed * 0.08
  const baseEarlyMs = clamp(9 + minSpan * 3.1 + roomSize * 12, 9, 54)
  const baseEarlyGain = clamp(0.28 + rawEnclosed * 0.16 - roomSize * 0.06, 0.16, 0.48)

  // Hallway accents: crisp corridor slapback echo + extended longitudinal tail
  const hallRt60 = 1.05 + clamp(maxSpan / 28, 0, 0.55)
  const hallWet = 0.40 + clamp(avgReflect * 0.08, 0, 0.08)
  const hallSlapMs = clamp(38 + maxSpan * 1.9, 38, 102)
  const hallSlapGain = clamp(0.26 * hallwayFactor * indoorWeight + (roomSize > 0.68 ? 0.12 * indoorWeight : 0), 0, 0.36)

  let rt60 = baseRt60 * (1 - hallwayFactor) + hallRt60 * hallwayFactor
  let wet = baseWet * (1 - hallwayFactor) + hallWet * hallwayFactor
  let earlyDelayMs = baseEarlyMs * (1 - hallwayFactor * 0.4) + clamp(minSpan * 3.0, 9, 22) * (hallwayFactor * 0.4)
  let earlyGain = baseEarlyGain

  // Blend cleanly with outdoor dry open air
  const outRt60 = 0.15 + horizEnclosed * 0.12
  const outWet = 0.03 + horizEnclosed * 0.06
  const outEarlyGain = 0.04 + horizEnclosed * 0.06

  rt60 = outRt60 * outdoorFactor + rt60 * (1 - outdoorFactor)
  wet = outWet * outdoorFactor + wet * (1 - outdoorFactor)
  earlyGain = outEarlyGain * outdoorFactor + earlyGain * (1 - outdoorFactor)

  // Material wall absorption -> filter damping (higher = darker/softer decay)
  const baseDamping = clamp(0.84 - avgReflect * 0.62, 0.14, 0.78)
  const damping = clamp(baseDamping * (1 - outdoorFactor) + 0.76 * outdoorFactor, 0.14, 0.84)

  let envName = 'room'
  if (outdoorFactor >= 0.58) envName = 'outdoor'
  else if (hallwayFactor >= 0.38) envName = 'hallway'
  else if (roomSize >= 0.62) envName = 'cavern'

  const res = out || {}
  res.envName = envName
  res.wet = clamp(wet, 0.02, 0.56)
  res.rt60 = clamp(rt60, 0.14, 2.2)
  res.earlyDelayMs = clamp(earlyDelayMs, 8, 60)
  res.earlyGain = clamp(earlyGain, 0.02, 0.5)
  res.hallSlapMs = clamp(hallSlapMs, 35, 115)
  res.hallSlapGain = clamp(hallSlapGain, 0, 0.38)
  res.hallPan = hallPan
  res.damping = damping
  res.outdoorFactor = outdoorFactor
  res.enclosedRatio = rawEnclosed
  res.hallwayFactor = hallwayFactor
  res.roomSize = roomSize
  return res
}

function writeOcclusion(out, gainMul, lpfAlpha, reverbBoost, wallUnits) {
  if (out) {
    out.gainMul = gainMul
    out.lpfAlpha = lpfAlpha
    out.reverbBoost = reverbBoost
    out.wallUnits = wallUnits
    return out
  }
  return { gainMul, lpfAlpha, reverbBoost, wallUnits }
}

const _occCache = new Map()

export function clearOcclusionCache() {
  _occCache.clear()
}

export function computeSoundOcclusion(world, listenerPos, sourcePos, out = null) {
  if (!world || !listenerPos || !sourcePos || typeof world.getBlock !== 'function') {
    return writeOcclusion(out, 1, 1, 0, 0)
  }

  const dx = sourcePos[0] - listenerPos[0]
  const dy = sourcePos[1] - listenerPos[1]
  const dz = sourcePos[2] - listenerPos[2]
  const dist = Math.hypot(dx, dy, dz)
  if (dist < 1.25) {
    return writeOcclusion(out, 1, 1, 0, 0)
  }

  const maxT = Math.min(dist - 0.55, 25.5)
  if (maxT <= 0.1) {
    return writeOcclusion(out, 1, 1, 0, 0)
  }

  const startX = Math.floor(listenerPos[0])
  const startY = Math.floor(listenerPos[1])
  const startZ = Math.floor(listenerPos[2])
  const endX = Math.floor(sourcePos[0])
  const endY = Math.floor(sourcePos[1])
  const endZ = Math.floor(sourcePos[2])

  const worldId = world._worldUid || 0
  const cacheKey = `${worldId}|${startX},${startY},${startZ}|${endX},${endY},${endZ}`
  const nowMs = performance.now()
  const cached = _occCache.get(cacheKey)
  if (cached && nowMs <= cached.expireMs) {
    return writeOcclusion(out, cached.gainMul, cached.lpfAlpha, cached.reverbBoost, cached.wallUnits)
  }

  const invDist = 1 / dist
  const ux = dx * invDist
  const uy = dy * invDist
  const uz = dz * invDist

  const hasFastInt = typeof world.getBlockInt === 'function'
  const hasIsSolidInt = typeof world.isSolidInt === 'function'
  const hasIsSolid = typeof world.isSolid === 'function'
  const semiTable = Registry.acousticSemiTransparentFlags

  let ix = startX
  let iy = startY
  let iz = startZ

  const stepX = ux > 0 ? 1 : ux < 0 ? -1 : 0
  const stepY = uy > 0 ? 1 : uy < 0 ? -1 : 0
  const stepZ = uz > 0 ? 1 : uz < 0 ? -1 : 0

  const tDeltaX = ux !== 0 ? Math.abs(1 / ux) : Infinity
  const tDeltaY = uy !== 0 ? Math.abs(1 / uy) : Infinity
  const tDeltaZ = uz !== 0 ? Math.abs(1 / uz) : Infinity

  let tMaxX = ux > 0 ? (ix + 1 - listenerPos[0]) * tDeltaX : ux < 0 ? (listenerPos[0] - ix) * tDeltaX : Infinity
  let tMaxY = uy > 0 ? (iy + 1 - listenerPos[1]) * tDeltaY : uy < 0 ? (listenerPos[1] - iy) * tDeltaY : Infinity
  let tMaxZ = uz > 0 ? (iz + 1 - listenerPos[2]) * tDeltaZ : uz < 0 ? (listenerPos[2] - iz) * tDeltaZ : Infinity

  let wallUnits = 0
  let t = 0
  while (true) {
    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        t = tMaxX
        if (t >= maxT) break
        ix += stepX
        tMaxX += tDeltaX
      } else {
        t = tMaxZ
        if (t >= maxT) break
        iz += stepZ
        tMaxZ += tDeltaZ
      }
    } else {
      if (tMaxY < tMaxZ) {
        t = tMaxY
        if (t >= maxT) break
        iy += stepY
        tMaxY += tDeltaY
      } else {
        t = tMaxZ
        if (t >= maxT) break
        iz += stepZ
        tMaxZ += tDeltaZ
      }
    }

    if (iy < 0 || iy >= CHUNK_HEIGHT) continue
    if (ix === endX && iy === endY && iz === endZ) break

    const bid = hasFastInt ? world.getBlockInt(ix, iy, iz) : world.getBlock(ix, iy, iz)
    if (bid === 0) continue
    if (!isVoxelSolidFast(world, ix, iy, iz, bid, hasIsSolidInt, hasIsSolid)) continue

    const isSemi = semiTable && bid >= 0 && bid < semiTable.length
      ? semiTable[bid] !== 0
      : Registry.isAcousticSemiTransparent(bid)
    wallUnits += isSemi ? 0.42 : 1.0
    if (wallUnits >= 4.0) break
  }

  // Mild high-frequency air rolloff over long distances even with line-of-sight
  const airLpf = dist > 8 ? clamp(1 - (dist - 8) * 0.018, 0.52, 1.0) : 1.0
  let gainMul = 1
  let lpfAlpha = airLpf
  let reverbBoost = 0
  let finalWallUnits = 0

  if (wallUnits > 0.01) {
    gainMul = clamp(Math.pow(0.56, wallUnits), 0.2, 1.0)
    const wallLpf = clamp(Math.pow(0.42, wallUnits), 0.12, 0.85)
    lpfAlpha = Math.min(airLpf, wallLpf)
    reverbBoost = clamp(wallUnits * 0.14, 0, 0.35)
    finalWallUnits = wallUnits
  }

  if (_occCache.size >= OCC_CACHE_MAX_ENTRIES) {
    const firstKey = _occCache.keys().next().value
    if (firstKey !== undefined) _occCache.delete(firstKey)
  }
  _occCache.set(cacheKey, {
    expireMs: nowMs + OCC_CACHE_TTL_MS,
    gainMul,
    lpfAlpha,
    reverbBoost,
    wallUnits: finalWallUnits,
  })

  return writeOcclusion(out, gainMul, lpfAlpha, reverbBoost, finalWallUnits)
}

const COMB_BASE_L = [1116, 1277, 1422, 1617]
const COMB_BASE_R = [1139, 1300, 1445, 1640]
const AP_BASE_L = [225, 556]
const AP_BASE_R = [236, 567]

export class StereoReverbBus {
  constructor(sampleRate = 44100) {
    this.sampleRate = Math.max(8000, Number(sampleRate) || 44100)
    const scale = this.sampleRate / 44100

    this.earlyCap = Math.max(1024, Math.ceil(this.sampleRate * 0.18))
    this.earlyBufL = new Float32Array(this.earlyCap)
    this.earlyBufR = new Float32Array(this.earlyCap)
    this.earlyIdx = 0

    this.combsL = COMB_BASE_L.map((n) => ({
      buf: new Float32Array(Math.max(64, Math.round(n * scale))),
      idx: 0,
      filt: 0,
    }))
    this.combsR = COMB_BASE_R.map((n) => ({
      buf: new Float32Array(Math.max(64, Math.round(n * scale))),
      idx: 0,
      filt: 0,
    }))
    this.allpassesL = AP_BASE_L.map((n) => ({
      buf: new Float32Array(Math.max(32, Math.round(n * scale))),
      idx: 0,
    }))
    this.allpassesR = AP_BASE_R.map((n) => ({
      buf: new Float32Array(Math.max(32, Math.round(n * scale))),
      idx: 0,
    }))

    this.combAvgSec =
      COMB_BASE_L.reduce((acc, n) => acc + Math.round(n * scale), 0) /
      (COMB_BASE_L.length * this.sampleRate)

    this.outL = 0
    this.outR = 0
    this._earlySamplesL = 512
    this._earlySamplesR = 640
    this._slapSamplesL = 1800
    this._slapSamplesR = 2050
    this._slapRegen = 0
    this._earlyGain = 0.1
    this._slapGainL = 0
    this._slapGainR = 0
    this._fb = 0.5
    this._damp1 = 0.3
    this._damp2 = 0.7
  }

  clear() {
    this.earlyBufL.fill(0)
    this.earlyBufR.fill(0)
    this.earlyIdx = 0
    this.outL = 0
    this.outR = 0
    for (let i = 0; i < 4; i++) {
      this.combsL[i].buf.fill(0)
      this.combsL[i].idx = 0
      this.combsL[i].filt = 0
      this.combsR[i].buf.fill(0)
      this.combsR[i].idx = 0
      this.combsR[i].filt = 0
    }
    for (let i = 0; i < 2; i++) {
      this.allpassesL[i].buf.fill(0)
      this.allpassesL[i].idx = 0
      this.allpassesR[i].buf.fill(0)
      this.allpassesR[i].idx = 0
    }
  }

  prepareBlock(params) {
    const sr = this.sampleRate
    const earlyCap = this.earlyCap
    const earlySamplesL = clamp(Math.round((params.earlyDelayMs * 0.001) * sr), 64, earlyCap - 32)
    this._earlySamplesL = earlySamplesL
    this._earlySamplesR = clamp(earlySamplesL + Math.round(0.0031 * sr), 64, earlyCap - 16)

    const slapSamplesL = clamp(Math.round((params.hallSlapMs * 0.001) * sr), 128, earlyCap - 32)
    this._slapSamplesL = slapSamplesL
    this._slapSamplesR = clamp(slapSamplesL + Math.round(0.0057 * sr), 128, earlyCap - 16)

    this._slapRegen = params.hallSlapGain > 0.02 ? 0.22 * clamp(params.hallwayFactor ?? 0.5, 0.2, 1) : 0
    this._earlyGain = params.earlyGain || 0
    const pan = clamp(params.hallPan || 0, -0.8, 0.8)
    this._slapGainL = (params.hallSlapGain || 0) * (1 - pan * 0.45)
    this._slapGainR = (params.hallSlapGain || 0) * (1 + pan * 0.45)

    const rt60 = Math.max(0.12, params.rt60 || 0.2)
    this._fb = clamp(Math.pow(10, (-3 * this.combAvgSec) / rt60), 0.1, 0.89)
    this._damp1 = clamp((params.damping || 0.45) * 0.72, 0.05, 0.68)
    this._damp2 = 1 - this._damp1
  }

  processSample(inL, inR) {
    const earlyCap = this.earlyCap
    const wIdx = this.earlyIdx
    let rEarlyL = wIdx - this._earlySamplesL
    if (rEarlyL < 0) rEarlyL += earlyCap
    let rEarlyR = wIdx - this._earlySamplesR
    if (rEarlyR < 0) rEarlyR += earlyCap
    let rSlapL = wIdx - this._slapSamplesL
    if (rSlapL < 0) rSlapL += earlyCap
    let rSlapR = wIdx - this._slapSamplesR
    if (rSlapR < 0) rSlapR += earlyCap

    const eL = this.earlyBufL[rEarlyL]
    const eR = this.earlyBufR[rEarlyR]
    const sL = this.earlyBufL[rSlapL]
    const sR = this.earlyBufR[rSlapR]

    const slapRegen = this._slapRegen
    this.earlyBufL[wIdx] = inL + sR * slapRegen
    this.earlyBufR[wIdx] = inR + sL * slapRegen
    this.earlyIdx = wIdx + 1 >= earlyCap ? 0 : wIdx + 1

    const earlyGain = this._earlyGain
    const earlyMixL = (eL * 0.72 + eR * 0.28) * earlyGain
    const earlyMixR = (eR * 0.72 + eL * 0.28) * earlyGain

    const slapMixL = (sL * 0.8 + sR * 0.2) * this._slapGainL
    const slapMixR = (sR * 0.8 + sL * 0.2) * this._slapGainR

    const tankInL = inL * 0.65 + earlyMixL * 0.35 + slapMixL * 0.22
    const tankInR = inR * 0.65 + earlyMixR * 0.35 + slapMixR * 0.22

    const fb = this._fb
    const damp1 = this._damp1
    const damp2 = this._damp2

    let tailL = 0
    let tailR = 0
    for (let c = 0; c < 4; c++) {
      const cl = this.combsL[c]
      const bl = cl.buf
      const il = cl.idx
      const outCL = bl[il]
      cl.filt = outCL * damp2 + cl.filt * damp1
      bl[il] = tankInL + cl.filt * fb
      cl.idx = il + 1 >= bl.length ? 0 : il + 1
      tailL += outCL

      const cr = this.combsR[c]
      const br = cr.buf
      const ir = cr.idx
      const outCR = br[ir]
      cr.filt = outCR * damp2 + cr.filt * damp1
      br[ir] = tankInR + cr.filt * fb
      cr.idx = ir + 1 >= br.length ? 0 : ir + 1
      tailR += outCR
    }

    tailL *= 0.24
    tailR *= 0.24

    for (let a = 0; a < 2; a++) {
      const al = this.allpassesL[a]
      const bl = al.buf
      const il = al.idx
      const bufOutL = bl[il]
      const outAL = bufOutL - tailL
      bl[il] = tailL + bufOutL * 0.5
      al.idx = il + 1 >= bl.length ? 0 : il + 1
      tailL = outAL

      const ar = this.allpassesR[a]
      const br = ar.buf
      const ir = ar.idx
      const bufOutR = br[ir]
      const outAR = bufOutR - tailR
      br[ir] = tailR + bufOutR * 0.5
      ar.idx = ir + 1 >= br.length ? 0 : ir + 1
      tailR = outAR
    }

    this.outL = earlyMixL + slapMixL + tailL * 0.78
    this.outR = earlyMixR + slapMixR + tailR * 0.78
  }

  processBlock(inL, inR, outL, outR, wetGain, frames, wetStart = wetGain) {
    const earlyCap = this.earlyCap
    const earlyBufL = this.earlyBufL
    const earlyBufR = this.earlyBufR
    let wIdx = this.earlyIdx
    let rEarlyL = wIdx - this._earlySamplesL
    if (rEarlyL < 0) rEarlyL += earlyCap
    let rEarlyR = wIdx - this._earlySamplesR
    if (rEarlyR < 0) rEarlyR += earlyCap
    let rSlapL = wIdx - this._slapSamplesL
    if (rSlapL < 0) rSlapL += earlyCap
    let rSlapR = wIdx - this._slapSamplesR
    if (rSlapR < 0) rSlapR += earlyCap

    const slapRegen = this._slapRegen
    const earlyGain = this._earlyGain
    const slapGainL = this._slapGainL
    const slapGainR = this._slapGainR
    const fb = this._fb
    const damp1 = this._damp1
    const damp2 = this._damp2
    const rampWet = Math.abs(wetGain - wetStart) > 1e-5 && frames > 0
    const wetStep = rampWet ? (wetGain - wetStart) / frames : 0
    let curWet = rampWet ? wetStart : wetGain

    // Unroll 4 comb filters (L/R) and 2 allpass filters (L/R) into locals
    const cL0 = this.combsL[0], cL1 = this.combsL[1], cL2 = this.combsL[2], cL3 = this.combsL[3]
    const cR0 = this.combsR[0], cR1 = this.combsR[1], cR2 = this.combsR[2], cR3 = this.combsR[3]
    const cbL0 = cL0.buf, cbL1 = cL1.buf, cbL2 = cL2.buf, cbL3 = cL3.buf
    const cbR0 = cR0.buf, cbR1 = cR1.buf, cbR2 = cR2.buf, cbR3 = cR3.buf
    const clL0 = cbL0.length, clL1 = cbL1.length, clL2 = cbL2.length, clL3 = cbL3.length
    const clR0 = cbR0.length, clR1 = cbR1.length, clR2 = cbR2.length, clR3 = cbR3.length
    let ciL0 = cL0.idx, ciL1 = cL1.idx, ciL2 = cL2.idx, ciL3 = cL3.idx
    let ciR0 = cR0.idx, ciR1 = cR1.idx, ciR2 = cR2.idx, ciR3 = cR3.idx
    let cfL0 = cL0.filt, cfL1 = cL1.filt, cfL2 = cL2.filt, cfL3 = cL3.filt
    let cfR0 = cR0.filt, cfR1 = cR1.filt, cfR2 = cR2.filt, cfR3 = cR3.filt

    const aL0 = this.allpassesL[0], aL1 = this.allpassesL[1]
    const aR0 = this.allpassesR[0], aR1 = this.allpassesR[1]
    const abL0 = aL0.buf, abL1 = aL1.buf
    const abR0 = aR0.buf, abR1 = aR1.buf
    const alL0 = abL0.length, alL1 = abL1.length
    const alR0 = abR0.length, alR1 = abR1.length
    let aiL0 = aL0.idx, aiL1 = aL1.idx
    let aiR0 = aR0.idx, aiR1 = aR1.idx

    for (let i = 0; i < frames; i++) {
      const iL = inL[i]
      const iR = inR[i]

      const eL = earlyBufL[rEarlyL]
      const eR = earlyBufR[rEarlyR]
      const sL = earlyBufL[rSlapL]
      const sR = earlyBufR[rSlapR]

      let ewL = iL + sR * slapRegen
      let ewR = iR + sL * slapRegen
      if (ewL < 1e-10 && ewL > -1e-10) ewL = 0
      if (ewR < 1e-10 && ewR > -1e-10) ewR = 0
      earlyBufL[wIdx] = ewL
      earlyBufR[wIdx] = ewR

      if (++wIdx >= earlyCap) wIdx = 0
      if (++rEarlyL >= earlyCap) rEarlyL = 0
      if (++rEarlyR >= earlyCap) rEarlyR = 0
      if (++rSlapL >= earlyCap) rSlapL = 0
      if (++rSlapR >= earlyCap) rSlapR = 0

      const earlyMixL = (eL * 0.72 + eR * 0.28) * earlyGain
      const earlyMixR = (eR * 0.72 + eL * 0.28) * earlyGain

      const slapMixL = (sL * 0.8 + sR * 0.2) * slapGainL
      const slapMixR = (sR * 0.8 + sL * 0.2) * slapGainR

      const tankInL = iL * 0.65 + earlyMixL * 0.35 + slapMixL * 0.22
      const tankInR = iR * 0.65 + earlyMixR * 0.35 + slapMixR * 0.22

      // Left combs
      const oL0 = cbL0[ciL0]
      cfL0 = oL0 * damp2 + cfL0 * damp1
      if (cfL0 < 1e-10 && cfL0 > -1e-10) cfL0 = 0
      cbL0[ciL0] = tankInL + cfL0 * fb
      if (++ciL0 >= clL0) ciL0 = 0

      const oL1 = cbL1[ciL1]
      cfL1 = oL1 * damp2 + cfL1 * damp1
      if (cfL1 < 1e-10 && cfL1 > -1e-10) cfL1 = 0
      cbL1[ciL1] = tankInL + cfL1 * fb
      if (++ciL1 >= clL1) ciL1 = 0

      const oL2 = cbL2[ciL2]
      cfL2 = oL2 * damp2 + cfL2 * damp1
      if (cfL2 < 1e-10 && cfL2 > -1e-10) cfL2 = 0
      cbL2[ciL2] = tankInL + cfL2 * fb
      if (++ciL2 >= clL2) ciL2 = 0

      const oL3 = cbL3[ciL3]
      cfL3 = oL3 * damp2 + cfL3 * damp1
      if (cfL3 < 1e-10 && cfL3 > -1e-10) cfL3 = 0
      cbL3[ciL3] = tankInL + cfL3 * fb
      if (++ciL3 >= clL3) ciL3 = 0

      // Right combs
      const oR0 = cbR0[ciR0]
      cfR0 = oR0 * damp2 + cfR0 * damp1
      if (cfR0 < 1e-10 && cfR0 > -1e-10) cfR0 = 0
      cbR0[ciR0] = tankInR + cfR0 * fb
      if (++ciR0 >= clR0) ciR0 = 0

      const oR1 = cbR1[ciR1]
      cfR1 = oR1 * damp2 + cfR1 * damp1
      if (cfR1 < 1e-10 && cfR1 > -1e-10) cfR1 = 0
      cbR1[ciR1] = tankInR + cfR1 * fb
      if (++ciR1 >= clR1) ciR1 = 0

      const oR2 = cbR2[ciR2]
      cfR2 = oR2 * damp2 + cfR2 * damp1
      if (cfR2 < 1e-10 && cfR2 > -1e-10) cfR2 = 0
      cbR2[ciR2] = tankInR + cfR2 * fb
      if (++ciR2 >= clR2) ciR2 = 0

      const oR3 = cbR3[ciR3]
      cfR3 = oR3 * damp2 + cfR3 * damp1
      if (cfR3 < 1e-10 && cfR3 > -1e-10) cfR3 = 0
      cbR3[ciR3] = tankInR + cfR3 * fb
      if (++ciR3 >= clR3) ciR3 = 0

      let tailL = (oL0 + oL1 + oL2 + oL3) * 0.24
      let tailR = (oR0 + oR1 + oR2 + oR3) * 0.24

      // Left allpasses
      const apL0 = abL0[aiL0]
      const outAL0 = apL0 - tailL
      abL0[aiL0] = tailL + apL0 * 0.5
      if (++aiL0 >= alL0) aiL0 = 0
      tailL = outAL0

      const apL1 = abL1[aiL1]
      const outAL1 = apL1 - tailL
      abL1[aiL1] = tailL + apL1 * 0.5
      if (++aiL1 >= alL1) aiL1 = 0
      tailL = outAL1

      // Right allpasses
      const apR0 = abR0[aiR0]
      const outAR0 = apR0 - tailR
      abR0[aiR0] = tailR + apR0 * 0.5
      if (++aiR0 >= alR0) aiR0 = 0
      tailR = outAR0

      const apR1 = abR1[aiR1]
      const outAR1 = apR1 - tailR
      abR1[aiR1] = tailR + apR1 * 0.5
      if (++aiR1 >= alR1) aiR1 = 0
      tailR = outAR1

      outL[i] += (earlyMixL + slapMixL + tailL * 0.78) * curWet
      outR[i] += (earlyMixR + slapMixR + tailR * 0.78) * curWet
      if (rampWet) curWet += wetStep
    }

    this.earlyIdx = wIdx
    cL0.idx = ciL0; cL1.idx = ciL1; cL2.idx = ciL2; cL3.idx = ciL3
    cR0.idx = ciR0; cR1.idx = ciR1; cR2.idx = ciR2; cR3.idx = ciR3
    cL0.filt = cfL0; cL1.filt = cfL1; cL2.filt = cfL2; cL3.filt = cfL3
    cR0.filt = cfR0; cR1.filt = cfR1; cR2.filt = cfR2; cR3.filt = cfR3
    aL0.idx = aiL0; aL1.idx = aiL1
    aR0.idx = aiR0; aR1.idx = aiR1
  }
}
