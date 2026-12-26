import { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH, BLOCKS } from './world.js'
import { Registry } from './registry.js'
import { lightFieldKeyInt, growFloat32, growUint32 } from './utils.js'
import { loadBlockModel, extractBlockModelQuads, isSimpleBoxBlockModel, analyzeBlockModelCulling, computeModelPocketOcclusion, extractVelumGeometry } from './blockbench.js'
import { computeStairShape, getStairBoxes } from './stairs.js'
import { EXTRUDED_GRASS_ENABLED, emitExtrudedGrassPixels } from './grass_blades.js'

export const LIGHT_RADIUS = 15.5

const FIELD_R = 16
const FIELD_W = FIELD_R * 2 + 1 // 33
const FIELD_D = FIELD_R * 2 + 1 // 33
const FIELD_LAYER = FIELD_W * FIELD_D
let FIELD_H = 0
let FIELD_SIZE = 0

const Q_SCALE = 16
const MAX_Q = Math.round(LIGHT_RADIUS * Q_SCALE) // 248
const MAX_VERTICAL_REACH = Math.floor((MAX_Q - 1) / 9) // 27 (vertical COST_Q = 9)

let LW = 0
let LH = 0
let LD = 0
let LOCAL_SIZE = 0
let EMPTY_LOCAL_LIGHT = null
let EMPTY_SKY_LIGHT = null

const SKY_PAD = 14
let SKY_W = 0
let SKY_H = 0
let SKY_D = 0
let SKY_LAYER = 0
let SKY_SIZE = 0

// Flat 18-connected neighbor tables (6 axial + 12 planar diagonals)
const DX = new Int8Array([1, -1, 0, 0, 0, 0, 1, 1, -1, -1, 1, -1, 1, -1, 0, 0, 0, 0])
const DY = new Int8Array([0, 0, 1, -1, 0, 0, 0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1])
const DZ = new Int8Array([0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1])
const COST_Q = new Uint8Array([16, 16, 9, 9, 16, 16, 23, 23, 23, 23, 18, 18, 18, 18, 18, 18, 18, 18])

// Precompute quantized distance -> uint8 smoothstep weight lookup table
const SMOOTH_Q = new Uint8Array(MAX_Q + 1)
for (let q = 0; q < MAX_Q; q++) {
  const u = 1.0 - q / MAX_Q
  SMOOTH_Q[q] = Math.round(u * u * (3.0 - 2.0 * u) * 255)
}
SMOOTH_Q[MAX_Q] = 0

// Module-level scratch buffers for light field propagation & meshing (zero per-light/per-chunk allocs)
let _tableCap = 256
let opaqueTable = new Uint8Array(256)
let solidTable = new Uint8Array(256)
let lightPassthroughTable = new Uint8Array(256)
let lightBlockTable = new Uint8Array(256)
let skyAttenTable = new Uint8Array(256)
let cullMaskTable = new Uint8Array(256)
let sealedRimMaskTable = new Uint8Array(256)
let slabTable = new Uint8Array(256)
let stairTable = new Uint8Array(256)
let doubleSlabOpaqueTable = new Uint8Array(256)
let doubleSlabLightBlockTable = new Uint8Array(256)
let blockRenderMeta = new Array(256).fill(null)
const OPPOSITE_FACE_BIT = new Uint8Array([2, 1, 8, 4, 32, 16])

function ensureMesherTableCapacity(minSlots) {
  if (minSlots <= _tableCap) return
  let nextCap = _tableCap
  while (nextCap < minSlots) nextCap *= 2
  nextCap = Math.min(65536, Math.max(nextCap, minSlots))
  if (nextCap <= _tableCap) return
  opaqueTable = new Uint8Array(nextCap)
  solidTable = new Uint8Array(nextCap)
  lightPassthroughTable = new Uint8Array(nextCap)
  lightBlockTable = new Uint8Array(nextCap)
  skyAttenTable = new Uint8Array(nextCap)
  cullMaskTable = new Uint8Array(nextCap)
  sealedRimMaskTable = new Uint8Array(nextCap)
  slabTable = new Uint8Array(nextCap)
  stairTable = new Uint8Array(nextCap)
  doubleSlabOpaqueTable = new Uint8Array(nextCap)
  doubleSlabLightBlockTable = new Uint8Array(nextCap)
  blockRenderMeta = new Array(nextCap).fill(null)
  _tableCap = nextCap
}

function effectiveOpaque(id, meta) {
  if (id >= _tableCap) return 0
  if (slabTable[id] !== 0) {
    return ((meta & 3) >= 2 && doubleSlabOpaqueTable[id] !== 0) ? 1 : 0
  }
  return opaqueTable[id]
}

function effectiveLightBlock(id, meta) {
  if (id >= _tableCap) return 0
  if (slabTable[id] !== 0) {
    return ((meta & 3) >= 2 && doubleSlabLightBlockTable[id] !== 0) ? 1 : 0
  }
  return lightBlockTable[id]
}

function effectiveSkyAtten(id, meta) {
  if (id >= _tableCap) return 0
  if (slabTable[id] !== 0 && (meta & 3) >= 2 && doubleSlabLightBlockTable[id] !== 0) {
    return 15
  }
  return skyAttenTable[id]
}

function effectiveCullMask(id, meta) {
  if (id >= _tableCap) return 0
  if (slabTable[id] !== 0) {
    if (doubleSlabOpaqueTable[id] === 0) return 0
    const st = meta & 3
    if (st >= 2) return 63
    return st === 1 ? 1 : 2
  }
  return cullMaskTable[id]
}
let fieldOpaque = null
let distQ = null
let fieldEpoch = null
let _curFieldEpoch = 0
const bucketHead = new Int32Array(MAX_Q + 1)
let nodeCell = new Int32Array(131072)
let nodeNext = new Int32Array(131072)

let _skyGrid = null
let _skyOpaque = null
let _skyAtten = null
const _skyBucketHead = new Int32Array(16)
let _skyQueueCell = null
let _skyQueueNext = null

function ensureSkyQueueCapacity(idx) {
  if (idx < _skyQueueCell.length) return
  const nextCap = _skyQueueCell.length * 2
  const qc = new Int32Array(nextCap)
  const qn = new Int32Array(nextCap)
  qc.set(_skyQueueCell)
  qn.set(_skyQueueNext)
  _skyQueueCell = qc
  _skyQueueNext = qn
}

let _meshIdLocal = null
let _meshMetaLocal = null
let _meshSolidLocal = null
let _meshFluidLocal = null
let _meshScratchChunk = null
let _meshScratchGen = -1
let _meshScratchHasPipes = false
let _dimsInitialized = false

function ensureMesherDimensions() {
  if (_dimsInitialized) return
  _dimsInitialized = true

  FIELD_H = CHUNK_HEIGHT
  FIELD_SIZE = FIELD_W * FIELD_H * FIELD_D

  LW = CHUNK_WIDTH + 2
  LH = CHUNK_HEIGHT
  LD = CHUNK_DEPTH + 2
  LOCAL_SIZE = LW * LH * LD
  EMPTY_LOCAL_LIGHT = new Float32Array(LOCAL_SIZE)
  EMPTY_SKY_LIGHT = new Uint8Array(LOCAL_SIZE)

  SKY_W = CHUNK_WIDTH + SKY_PAD * 2
  SKY_H = CHUNK_HEIGHT
  SKY_D = CHUNK_DEPTH + SKY_PAD * 2
  SKY_LAYER = SKY_W * SKY_D
  SKY_SIZE = SKY_LAYER * SKY_H

  fieldOpaque = new Uint8Array(FIELD_SIZE)
  distQ = new Uint16Array(FIELD_SIZE)
  fieldEpoch = new Uint16Array(FIELD_SIZE)

  _skyGrid = new Uint8Array(SKY_SIZE)
  _skyOpaque = new Uint8Array(SKY_SIZE)
  _skyAtten = new Uint8Array(SKY_SIZE)
  _skyQueueCell = new Int32Array(SKY_SIZE * 2)
  _skyQueueNext = new Int32Array(SKY_SIZE * 2)

  _meshIdLocal = new Uint16Array(LOCAL_SIZE)
  _meshMetaLocal = new Uint8Array(LOCAL_SIZE)
  _meshSolidLocal = new Uint8Array(LOCAL_SIZE)
  _meshFluidLocal = new Uint8Array(LOCAL_SIZE)
}

function ensurePoolCapacity(idx) {
  if (idx < nodeCell.length) return
  const nextCap = nodeCell.length * 2
  const nc = new Int32Array(nextCap)
  const nn = new Int32Array(nextCap)
  nc.set(nodeCell)
  nn.set(nodeNext)
  nodeCell = nc
  nodeNext = nn
}

const _flashOut = { w0: 0, p0: -2, r0: 1, g0: 1, b0: 1, w1: 0, p1: -2, r1: 1, g1: 1, b1: 1 }

const MAX_DYNAMIC_BLACKOUT_ZONES = 4
const _dynamicBlackoutZones = Array.from({ length: MAX_DYNAMIC_BLACKOUT_ZONES }, () => new Float64Array(4))
let _dynamicBlackoutCount = 0

export function setDynamicBlackoutZones(zones) {
  let count = 0
  if (Array.isArray(zones)) {
    for (let i = 0; i < zones.length && count < MAX_DYNAMIC_BLACKOUT_ZONES; i++) {
      const z = zones[i]
      if (!z || z.length < 4) continue
      const zx = Number(z[0]), zy = Number(z[1]), zz = Number(z[2]), zr = Number(z[3])
      if (!Number.isFinite(zx) || !Number.isFinite(zy) || !Number.isFinite(zz) || !Number.isFinite(zr) || zr <= 0.1) continue
      const dst = _dynamicBlackoutZones[count++]
      dst[0] = zx
      dst[1] = zy
      dst[2] = zz
      dst[3] = zr
    }
  }
  _dynamicBlackoutCount = count
}

function sampleDynamicBlackoutFactor(x, y, z) {
  if (_dynamicBlackoutCount <= 0) return 1.0
  let factor = 1.0
  for (let i = 0; i < _dynamicBlackoutCount; i++) {
    const zone = _dynamicBlackoutZones[i]
    const rad = zone[3]
    const dx = x - zone[0]
    const dy = y - zone[1]
    const dz = z - zone[2]
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 >= rad * rad) continue
    const d = Math.sqrt(d2)
    const inner = rad * 0.52
    if (d <= inner) {
      factor = Math.min(factor, 0.06)
    } else {
      const t = (d - inner) / Math.max(0.001, rad - inner)
      const s = t * t * (3.0 - 2.0 * t)
      factor = Math.min(factor, 0.06 + s * 0.94)
    }
  }
  return factor
}

function pickTop2Flashers(flashers, fCount, cellIdx, out = _flashOut, lx = -999, ly = -999, lz = -999) {
  let best0Idx = -1
  let best1Idx = -1
  if (fCount > 0) {
    let b0 = 0.002
    let b1 = 0.002
    const checkBounds = lx > -999
    for (let fi = 0; fi < fCount; fi++) {
      const f = flashers[fi]
      if (checkBounds && (lx < f.minLx || lx > f.maxLx || ly < f.minLy || ly > f.maxLy || lz < f.minLz || lz > f.maxLz)) {
        continue
      }
      const fwArr = f.weights
      const w = cellIdx < fwArr.length ? fwArr[cellIdx] : 0.0
      if (w > b0) {
        b1 = b0; best1Idx = best0Idx; b0 = w; best0Idx = fi
      } else if (w > b1) {
        b1 = w; best1Idx = fi
      }
    }
  }
  const top0 = best0Idx !== -1 ? flashers[best0Idx] : null
  const top1 = best1Idx !== -1 ? flashers[best1Idx] : null
  const c0 = top0?.color
  const c1 = top1?.color
  out.w0 = top0 && cellIdx < top0.weights.length ? top0.weights[cellIdx] : 0.0
  out.p0 = top0 ? top0.phase : -2.0
  out.r0 = c0 ? c0[0] : 1.0
  out.g0 = c0 ? c0[1] : 1.0
  out.b0 = c0 ? c0[2] : 1.0
  out.w1 = top1 && cellIdx < top1.weights.length ? top1.weights[cellIdx] : 0.0
  out.p1 = top1 ? top1.phase : -2.0
  out.r1 = c1 ? c1[0] : 1.0
  out.g1 = c1 ? c1[1] : 1.0
  out.b1 = c1 ? c1[2] : 1.0
  return out
}

let _tablesInitialized = false

export function invalidateMesherBlockTables() {
  _tablesInitialized = false
  _atlasModelQuadCache = new WeakMap()
  _atlasCubeFaceCache = new WeakMap()
  _atlasCubeFaceVariantCache = new WeakMap()
}

function refreshBlockTables() {
  if (_tablesInitialized) return
  _tablesInitialized = true
  const maxId = Math.min(65535, Math.max(255, Registry.maxBlockNumId || 0))
  ensureMesherTableCapacity(maxId + 1)
  opaqueTable.fill(0)
  solidTable.fill(0)
  lightPassthroughTable.fill(0)
  lightBlockTable.fill(0)
  skyAttenTable.fill(0)
  cullMaskTable.fill(0)
  sealedRimMaskTable.fill(0)
  slabTable.fill(0)
  stairTable.fill(0)
  doubleSlabOpaqueTable.fill(0)
  doubleSlabLightBlockTable.fill(0)
  blockRenderMeta.fill(null)

  lightPassthroughTable[0] = 1

  for (let id = 1; id <= maxId; id++) {
    const def = Registry.blocksByNum[id]
    if (!def) {
      solidTable[id] = 0
      lightPassthroughTable[id] = 0
      lightBlockTable[id] = 0
      opaqueTable[id] = 0
      skyAttenTable[id] = 0
      cullMaskTable[id] = 0
      sealedRimMaskTable[id] = 0
      slabTable[id] = 0
      stairTable[id] = 0
      doubleSlabOpaqueTable[id] = 0
      doubleSlabLightBlockTable[id] = 0
      blockRenderMeta[id] = null
      continue
    }

    const isSolid = def.solid ? 1 : 0
    solidTable[id] = isSolid

    const allowPass = Registry.allowsLightPassthrough(def, 0) ? 1 : 0
    lightPassthroughTable[id] = allowPass
    lightBlockTable[id] = allowPass === 0 ? 1 : 0
    if (allowPass === 0) {
      skyAttenTable[id] = 15
    } else if (typeof def.skyLightAttenuation === 'number' && Number.isFinite(def.skyLightAttenuation)) {
      skyAttenTable[id] = Math.max(0, Math.min(15, Math.floor(def.skyLightAttenuation)))
    } else if (def.fluid && !def.emissive) {
      skyAttenTable[id] = 2
    } else if (def.solid && (def.id?.includes('leaves') || def.id?.includes('leaf'))) {
      skyAttenTable[id] = 1
    } else {
      skyAttenTable[id] = 0
    }

    const shape = def.shape || 'cube'
    const rawModel = def.model && !def.entityRender ? loadBlockModel(def.model) : null
    const shaftRawModel = def.entityRender && def.topEntityOnly && def.shaftModel ? loadBlockModel(def.shaftModel) : null

    const isSlabDef = shape === 'slab' && !def.entityRender && !def.fluid
    slabTable[id] = isSlabDef ? 1 : 0
    stairTable[id] = (shape === 'stairs' && !def.entityRender && !def.fluid) ? 1 : 0
    doubleSlabOpaqueTable[id] = (isSlabDef && def.opaque !== false) ? 1 : 0
    doubleSlabLightBlockTable[id] = (isSlabDef && !Registry.allowsLightPassthrough(def, 2)) ? 1 : 0

    let cullMask = 0
    let sealedRimMask = 0
    if (
      def.shape !== 'none' &&
      !def.entityRender &&
      !def.fluid &&
      shape !== 'cross' &&
      def.opaque !== false
    ) {
      if (shape === 'slab') {
        cullMask = 0b000010
        sealedRimMask = 0b000010
      } else if (shape === 'cube') {
        if (rawModel && !isSimpleBoxBlockModel(rawModel, 16)) {
          if (!def.directional) {
            const cInfo = analyzeBlockModelCulling(rawModel)
            cullMask = cInfo.sealedRimMask
            sealedRimMask = cInfo.sealedRimMask
          }
        } else {
          cullMask = 63
          sealedRimMask = 63
        }
      }
    }
    cullMaskTable[id] = cullMask
    sealedRimMaskTable[id] = sealedRimMask
    opaqueTable[id] = cullMask === 63 ? 1 : 0

    const isForceFullLight = Boolean(def.forceFullLight)
    const isFlashing = !isForceFullLight && Boolean(def.flashing)
    const isLightsOutOff = !isForceFullLight && (isFlashing || Boolean(def.lightsOutOff))
    const isEmissive = isForceFullLight || Boolean(def.emissive)
    const baseLightLevel = typeof def.lightLevel === 'number' && Number.isFinite(def.lightLevel)
      ? Math.max(0, Math.min(2.0, def.lightLevel))
      : 1.0
    const selfLevel = isForceFullLight
      ? 1.0
      : typeof def.emissiveLevel === 'number' && Number.isFinite(def.emissiveLevel)
        ? Math.max(0, Math.min(2.0, def.emissiveLevel))
        : (!isFlashing && isEmissive ? Math.max(0.95, baseLightLevel) : baseLightLevel)

    const screenMode = def.screenType === 'binary_green'
      ? 4.0
      : (def.screenType === 'binary_red' ? 5.0 : 0.0)

    blockRenderMeta[id] = {
      isForceFullLight,
      isFlashing,
      isLightsOutOff,
      isEmissive,
      baseLightLevel,
      selfLevel,
      screenMode,
      hasTopEntityShaft: Boolean(def.entityRender && def.topEntityOnly),
      rawModel,
      shaftRawModel,
      offBit: typeof def.offBit === 'number' ? def.offBit : -1,
      hasExplicitOffTex: Boolean(def.faces?.off?.texture || def.offTexture),
      explicitOffTex: def.faces?.off?.texture || def.offTexture || null,
      explicitRedTex: def.faces?.red?.texture || def.redTexture || null,
      defaultTex: (def.entityRender && def.shaftTexture)
        ? def.shaftTexture
        : (def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)),
      variantTextures: Array.isArray(def.textures) && def.textures.length > 0 ? def.textures.filter(Boolean) : null,
      isFastHangDecor: Boolean(def.hangsFromCeiling && !def.solid),
      isProceduralShape: Registry.hasProceduralBlockShape(def),
    }
  }
}

function isDefaultCakeGeo(rawJson) {
  const geo = extractVelumGeometry(rawJson)
  const bones = geo?.bones
  if (!Array.isArray(bones) || bones.length !== 1) return false
  const cubes = bones[0]?.cubes
  if (!Array.isArray(cubes) || cubes.length !== 1) return false
  const s = cubes[0]?.size || [0, 0, 0]
  return Math.abs(s[0] - 14) < 1e-4 && Math.abs(s[1] - 8) < 1e-4 && Math.abs(s[2] - 14) < 1e-4
}

function isDefaultPipeGeo(rawJson) {
  const geo = extractVelumGeometry(rawJson)
  const bones = geo?.bones
  if (!Array.isArray(bones) || bones.length !== 1) return false
  const cubes = bones[0]?.cubes
  if (!Array.isArray(cubes) || cubes.length !== 2) return false
  const o0 = cubes[0]?.origin || [0, 0, 0]
  const s0 = cubes[0]?.size || [0, 0, 0]
  return Math.abs(o0[0] + 2.56) < 0.05 && Math.abs(s0[1] - 16) < 0.05
}

function shouldUseBlockModel(def, rawModel, meta) {
  if (!rawModel) return false
  if (def.fenceConnect) return false
  if (def.benchConnect) return false
  const shape = def.shape || 'cube'
  if (shape === 'cube') return !isSimpleBoxBlockModel(rawModel, 16)
  if (shape === 'slab') return !isSimpleBoxBlockModel(rawModel, 8)
  if (shape === 'fluid') return !isSimpleBoxBlockModel(rawModel, 14)
  if (shape === 'cake') return (meta & 7) === 0 || !isDefaultCakeGeo(rawModel)
  if (shape === 'pipe') return !isDefaultPipeGeo(rawModel)
  return true
}

function shouldEmitModelQuad(def, q, meta) {
  const st = q.state
  if (!st) return true
  const shape = def.shape
  if (shape === 'sword_pedestal') {
    if (st === 'has_blade') return (meta & 1) !== 0
    return true
  }
  if (shape === 'bed') {
    const isHead = (meta & 8) !== 0
    if (st === 'head') return isHead
    if (st === 'foot') return !isHead
    return true
  }
  if (shape === 'safe') {
    const isOpen = (meta & 4) !== 0
    if (st === 'open') return isOpen
    if (st === 'closed') return !isOpen
    return true
  }
  if (Registry.isTallApplianceBlock(def)) {
    const isTop = (meta & 8) !== 0
    if (st === 'top') return isTop
    if (st === 'bottom') return !isTop
    return true
  }
  if (shape === 'door') {
    const isOpen = (meta & 4) !== 0
    const isTop = (meta & 8) !== 0
    if (st === 'top') return isTop
    if (st === 'bottom') return !isTop
    if (st === 'open') return isOpen
    if (st === 'closed') return !isOpen
    if (st === 'top_open') return isTop && isOpen
    if (st === 'top_closed') return isTop && !isOpen
    if (st === 'bottom_open') return !isTop && isOpen
    if (st === 'bottom_closed') return !isTop && !isOpen
    return true
  }
  if (shape === 'run_door') {
    const isTop = (meta & 8) !== 0
    if (st === 'top') return isTop
    if (st === 'bottom') return !isTop
    return true
  }
  return true
}

function resolveModelQuadFaceSpec(def, q, meta, defaultTexOverride = null) {
  const faces = def.faces || {}
  const defaultTex = defaultTexOverride || (
    (def.entityRender && def.shaftTexture)
      ? def.shaftTexture
      : (def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined))
  )
  const defaultSpec = defaultTex ? { texture: defaultTex } : {}
  const withDefaultTex = (spec) => {
    if (!spec) return defaultSpec
    if (defaultTex && !spec.texture && !spec.atlas && !spec.animAtlas) {
      return { texture: defaultTex, ...spec }
    }
    return spec
  }
  const shape = def.shape
  let f = q.face
  if (!f && q.isAutoFront && faces.front && Registry.isConsoleScreenBlock(def)) {
    f = 'front'
  }

  if (shape === 'painting' && f === 'variant') {
    const variant = (meta >> 2) & 63
    if (faces.variant) return withDefaultTex(faces.variant)
    if (faces[`variant${variant}`]) return withDefaultTex(faces[`variant${variant}`])
  }
  if (def.growable && faces[`stage${meta}`]) {
    return withDefaultTex(faces[`stage${meta}`])
  }
  if (def.shape === 'cross' && faces[`variant${meta}`]) {
    return withDefaultTex(faces[`variant${meta}`])
  }
  if (shape === 'door') {
    const isOpen = (meta & 4) !== 0
    const isTop = (meta & 8) !== 0
    if (f === 'frame') {
      return withDefaultTex((isOpen && faces.frame_open) || faces.frame || (isOpen && faces.open) || faces.all)
    }
    if (f === 'panel') {
      if (isTop) return withDefaultTex((isOpen && faces.top_open) || faces.top || (isOpen && faces.open) || faces.all)
      return withDefaultTex((isOpen && faces.bottom_open) || faces.bottom || (isOpen && faces.open) || faces.all)
    }
  }
  if (shape === 'tv' && (meta & 4) !== 0 && f === 'front') {
    return withDefaultTex(faces.off || (def.offTexture ? { texture: def.offTexture } : null) || faces.front || faces.all)
  }
  if (Registry.usesActiveOnTexture(def) && (meta & 4) !== 0) {
    if (q.useOnTexture || f === 'on' || f === 'front') {
      if (faces.on) return withDefaultTex(faces.on)
    }
  }
  if (Registry.isTallApplianceBlock(def) && f === 'screen') {
    const isTop = (meta & 8) !== 0
    return withDefaultTex((isTop ? faces.top_front : faces.bottom_front) || faces.all)
  }
  if (shape === 'bed') {
    const isHead = (meta & 8) !== 0
    if (f === 'mattress_side') return withDefaultTex((isHead ? faces.head_side : faces.foot_side) || faces.side || faces.all)
    if (f === 'mattress_top') return withDefaultTex((isHead ? faces.head_top : faces.foot_top) || faces.all)
  }
  if (f && faces[f]) return withDefaultTex(faces[f])
  if (q.dirKey && faces[q.dirKey]) return withDefaultTex(faces[q.dirKey])
  return withDefaultTex(faces.all || faces.side || faces.top || Object.values(faces)[0] || defaultSpec)
}



function pickBlockVariantIndex(wx, ly, wz, count) {
  if (count <= 1) return 0
  let h = (Math.imul(wx | 0, 374761393) ^ Math.imul(ly | 0, 668265263) ^ Math.imul(wz | 0, 1274126177)) >>> 0
  h ^= h >>> 13
  h = Math.imul(h, 2246822519) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) % count
}

// Reusable scratch buffers for zero-alloc sampleLightCacheAt & buildChunkMesh
let _fAccum = new Float32Array(64)
let _flashStates = new Float32Array(64)
let _evalFlasherIndices = new Int32Array(64)
const _sliceFlashers = []
let _sR = 0
let _sG = 0
let _sB = 0
let _sLevel = 0
let _sWSum = 0

const _cornerAOs = new Float64Array(4)
const _cornerCellCounts = new Uint8Array(4)
const _cornerCells = new Int32Array(16)
const _cornerStatic = new Float64Array(12)
const _cornerStaticFlash = new Float64Array(12)
const _cornerSky = new Float64Array(4)
let _cornerFlashW = new Float32Array(256)
const _rawLightsScratch = []

// Growable chunk mesh staging buffers (25 floats/vert, 6 indices/quad)
let _oVerts = new Float32Array(131072)
let _oIdx = new Uint32Array(32768)
let _oNormFlags = new Uint8Array(8192)
let _oMatBytes = new Uint8Array(8192)
let _wVerts = new Float32Array(32768)
let _wIdx = new Uint32Array(8192)
let _wNormFlags = new Uint8Array(2048)
let _wMatBytes = new Uint8Array(2048)

function ensureOMetaCap(vertCount) {
  if (vertCount <= _oNormFlags.length) return
  let cap = _oNormFlags.length
  while (cap < vertCount) cap *= 2
  const nn = new Uint8Array(cap)
  const nm = new Uint8Array(cap)
  nn.set(_oNormFlags)
  nm.set(_oMatBytes)
  _oNormFlags = nn
  _oMatBytes = nm
}

function ensureWMetaCap(vertCount) {
  if (vertCount <= _wNormFlags.length) return
  let cap = _wNormFlags.length
  while (cap < vertCount) cap *= 2
  const nn = new Uint8Array(cap)
  const nm = new Uint8Array(cap)
  nn.set(_wNormFlags)
  nm.set(_wMatBytes)
  _wNormFlags = nn
  _wMatBytes = nm
}

function encodeFaceNormalId(dx, dy, dz) {
  const ax = dx < 0 ? -dx : dx
  const ay = dy < 0 ? -dy : dy
  const az = dz < 0 ? -dz : dz
  if (ay >= ax && ay >= az) return dy >= 0 ? 0 : 1
  if (ax >= az) return dx >= 0 ? 2 : 3
  return dz >= 0 ? 4 : 5
}

// Packs { smoothness: 0..15 (bits 0..3), reflectivity: 0..7 (bits 4..6), metallic: 0|1 (bit 7) } into 1 byte.
function packDynMatByte(smoothness, reflectivity, metallic) {
  const s = Math.max(0, Math.min(15, Math.round(smoothness)))
  const r = Math.max(0, Math.min(7, Math.round(reflectivity)))
  return s | (r << 4) | (metallic ? 128 : 0)
}

function resolveBlockDynamicMaterial(def) {
  if (!def) return { matByte: 0, wettable: 0 }
  const custom = Registry.getBlockComponent?.(def, 'material') || def.dynamicMaterial || null
  if (custom && typeof custom === 'object') {
    const smoothRaw = custom.smoothness !== undefined
      ? Number(custom.smoothness)
      : (custom.roughness !== undefined ? 1 - Number(custom.roughness) : (custom.shininess !== undefined ? Number(custom.shininess) : 0))
    const reflRaw = custom.reflectivity !== undefined
      ? Number(custom.reflectivity)
      : (custom.reflective ? 0.65 : (smoothRaw > 0.2 ? smoothRaw * 0.65 : 0))
    const metallic = Boolean(custom.metallic)
    const wettable = custom.wettable !== undefined ? (custom.wettable ? 1 : 0) : 0
    return {
      matByte: packDynMatByte(smoothRaw * 15, reflRaw * 7, metallic),
      wettable,
    }
  }
  const id = String(def.id || '').toLowerCase()
  const mat = String(def.material || '').toLowerCase()
  if (def.emissive || id.includes('screen') || id.includes('monitor') || id.includes('tv')) {
    return { matByte: packDynMatByte(11, 3, false), wettable: 0 }
  }
  if (id.includes('chrome') || id.includes('steel') || id.includes('metal') || id.includes('iron') || id.includes('brass') || id.includes('aluminum') || id.includes('pipe') || id.includes('vending') || id.includes('locker') || id.includes('elevator') || id.includes('cabinet') || id.includes('vent') || id.includes('grate') || id.includes('foil') || id.includes('jukebox') || id.includes('stove') || id.includes('sink') || id.includes('register') || mat === 'metal') {
    return { matByte: packDynMatByte(12, 6, true), wettable: 1 }
  }
  if (id.includes('glass') || id.includes('mirror') || id.includes('window') || id.includes('ice') || id.includes('crystal') || mat === 'glass') {
    return { matByte: packDynMatByte(14, 7, false), wettable: 1 }
  }
  if (id.includes('pool_tile') || id.includes('tile') || id.includes('marble') || id.includes('granite') || id.includes('ceramic') || id.includes('porcelain') || id.includes('linoleum') || id.includes('counter') || id.includes('arcade_floor') || id.includes('diner_floor') || id.includes('gloss')) {
    return { matByte: packDynMatByte(11, 4, false), wettable: 1 }
  }
  if (id.includes('asphalt') || id.includes('road') || id.includes('parking') || id.includes('crossing') || id.includes('sidewalk') || id.includes('pavement')) {
    return { matByte: packDynMatByte(2, 1, false), wettable: 1 }
  }
  if (id.includes('concrete') || id.includes('stone') || id.includes('brick') || id.includes('cobble') || id.includes('slate') || id.includes('gravel') || id.includes('pillar') || id.includes('plaster') || mat === 'stone') {
    return { matByte: packDynMatByte(1, 0, false), wettable: 1 }
  }
  if (id.includes('wood') || id.includes('plank') || id.includes('log') || id.includes('table') || id.includes('desk') || id.includes('door') || id.includes('bench') || id.includes('fence') || id.includes('booth') || id.includes('stool') || id.includes('bookshelf') || id.includes('shelf') || mat === 'wood') {
    return { matByte: packDynMatByte(3, 1, false), wettable: 1 }
  }
  if (id.includes('carpet') || id.includes('wool') || id.includes('cloth') || id.includes('fabric') || id.includes('bed') || id.includes('mattress') || id.includes('plush') || id.includes('paper') || id.includes('note') || id.includes('wallpaper') || id.includes('ceiling_tile')) {
    return { matByte: 0, wettable: 0 }
  }
  if (id.includes('dirt') || id.includes('grass') || id.includes('sand') || id.includes('moss') || id.includes('path') || id.includes('mud')) {
    return { matByte: 0, wettable: 1 }
  }
  if (id === 'water') {
    return { matByte: packDynMatByte(14, 7, false), wettable: 0 }
  }
  return { matByte: 0, wettable: 0 }
}

let _dynMatByBlockNum = new Uint8Array(0)
let _dynWetByBlockNum = new Uint8Array(0)

// Compact 36-byte interleaved buffers for opaque terrain & water (vs 100 bytes/vert before)
const COMPACT_VERT_BYTES = 36
let _opBuf = new ArrayBuffer(8192 * COMPACT_VERT_BYTES)
let _opF32 = new Float32Array(_opBuf)
let _opU16 = new Uint16Array(_opBuf)
let _opU8 = new Uint8Array(_opBuf)
let _opIdx16 = new Uint16Array(16384)
let _opIdx32 = new Uint32Array(16384)

let _wpBuf = new ArrayBuffer(2048 * COMPACT_VERT_BYTES)
let _wpF32 = new Float32Array(_wpBuf)
let _wpU16 = new Uint16Array(_wpBuf)
let _wpU8 = new Uint8Array(_wpBuf)
let _wpIdx16 = new Uint16Array(4096)
let _wpIdx32 = new Uint32Array(4096)

let _spVerts = new Float32Array(16384)
let _spIdx16 = new Uint16Array(4096)
let _spIdx32 = new Uint32Array(4096)

let _grVerts = new Float32Array(8192)
let _grIdx16 = new Uint16Array(2048)
let _grIdx32 = new Uint32Array(2048)

let _gbLowVerts = new Float32Array(8192)
let _gbLowIdx32 = new Uint32Array(2048)
let _gbHighVerts = new Float32Array(8192)
let _gbHighIdx32 = new Uint32Array(2048)
let _gbVerts = new Float32Array(16384)
let _gbIdx16 = new Uint16Array(4096)
let _gbIdx32 = new Uint32Array(4096)

const _BLEND_CARDINAL_DX = [0, 1, 0, -1] // N(-Z), E(+X), S(+Z), W(-X)
const _BLEND_CARDINAL_DZ = [-1, 0, 1, 0]
// Corner UV order matching FACES[0] (+Y): [NW(0,0), SW(0,1), SE(1,1), NE(1,0)]
// Edge tile has bleed edge along v=0 (north edge)
const _BLEND_EDGE_UV_ROT = [
  [0, 0, 0, 1, 1, 1, 1, 0], // N (-Z)
  [0, 1, 1, 1, 1, 0, 0, 0], // E (+X)
  [1, 1, 1, 0, 0, 0, 0, 1], // S (+Z)
  [1, 0, 0, 0, 0, 1, 1, 1], // W (-X)
]
// Corner tile has bleed corner at (u=0, v=0) (NW)
const _BLEND_CORNER_DX = [-1, -1, 1, 1] // NW, SW, SE, NE
const _BLEND_CORNER_DZ = [-1, 1, 1, -1]
const _BLEND_CORNER_ADJ_A = [0, 2, 2, 0] // adjacent cardinal Z dir (N or S)
const _BLEND_CORNER_ADJ_B = [3, 3, 1, 1] // adjacent cardinal X dir (W or E)
const _BLEND_CORNER_UV_ROT = [
  [0, 0, 0, 1, 1, 1, 1, 0], // NW
  [1, 0, 0, 0, 0, 1, 1, 1], // SW
  [1, 1, 1, 0, 0, 0, 0, 1], // SE
  [0, 1, 1, 1, 1, 0, 0, 0], // NE
]
const _TERRAIN_BLEND_BY_ID = {
  grass: { tex: 'grass_top.png', topY: 1.0, priority: 5 },
  forest_path: { tex: 'forest_path_top.png', topY: 0.9375, priority: 4 },
  dirt: { tex: 'dirt.png', topY: 1.0, priority: 3 },
  gravel: { tex: 'gravel.png', topY: 1.0, priority: 2 },
  sand: { tex: 'sand.png', topY: 1.0, priority: 1 },
}
const _ASPHALT_OVERLAY_IDS = new Set(['asphalt', 'parking_line', 'crossing_line'])

let _blendTexCacheVer = -1
let _blendTexCacheReload = -1
let _blendTexByBlockNum = []
let _blendTopYByBlockNum = []
let _blendPriorityByBlockNum = []
let _asphaltOverlayByBlockNum = []
let _grungeByBlockNum = []
let _isGrungeReceiverByBlockNum = []
const _blendCIds = [0, 0, 0, 0]
const _blendCTex = [null, null, null, null]
const _blendKTex = [null, null, null, null]
const _blendITex = [null, null, null, null]

function ensureTerrainBlendLookup() {
  const maxId = Registry.maxBlockNumId || 0
  const reloadVer = Registry.reloadVersion || 0
  if (_blendTexCacheVer === maxId && _blendTexCacheReload === reloadVer && _blendTexByBlockNum.length > maxId) return
  _blendTexCacheVer = maxId
  _blendTexCacheReload = reloadVer
  _blendTexByBlockNum = new Array(maxId + 1).fill(null)
  _blendTopYByBlockNum = new Float32Array(maxId + 1)
  _blendPriorityByBlockNum = new Uint8Array(maxId + 1)
  _asphaltOverlayByBlockNum = new Uint8Array(maxId + 1)
  _grungeByBlockNum = new Array(maxId + 1).fill(null)
  _isGrungeReceiverByBlockNum = new Uint8Array(maxId + 1)
  _dynMatByBlockNum = new Uint8Array(maxId + 1)
  _dynWetByBlockNum = new Uint8Array(maxId + 1)
  for (let id = 1; id <= maxId; id++) {
    const def = Registry.blocksByNum[id]
    if (!def) continue
    const dynMat = resolveBlockDynamicMaterial(def)
    _dynMatByBlockNum[id] = dynMat.matByte
    _dynWetByBlockNum[id] = dynMat.wettable
    const spec = _TERRAIN_BLEND_BY_ID[def.id]
    if (spec) {
      _blendTexByBlockNum[id] = spec.tex
      _blendTopYByBlockNum[id] = spec.topY
      _blendPriorityByBlockNum[id] = spec.priority
    }
    if (_ASPHALT_OVERLAY_IDS.has(def.id)) {
      _asphaltOverlayByBlockNum[id] = 1
    }
    const gSpec = Registry.getBlockComponent?.(def, 'grunge') || def.grunge || null
    if (gSpec && typeof gSpec === 'object') {
      const dirt = Number(gSpec.dirt) || 0
      const rust = Number(gSpec.rust) || 0
      const blood = Number(gSpec.blood) || 0
      if (dirt > 0 || rust > 0 || blood > 0) {
        _grungeByBlockNum[id] = { dirt, rust, blood }
      }
    }
    if (
      !def.emissive &&
      def.opaque !== false &&
      !def.model &&
      !def.entityRender &&
      !def.isFluid &&
      def.id !== 'water' &&
      def.id !== 'lava' &&
      !_TERRAIN_BLEND_BY_ID[def.id] &&
      (def.shape || 'cube') === 'cube'
    ) {
      _isGrungeReceiverByBlockNum[id] = 1
    }
  }
}

// Lore-aligned deterioration multipliers per dimension (minimal intro Oakridge with zero blood; heavy ending Oakridge with sparse blood)
function getWallGrungeDimScale(world) {
  const dim = world?.dimension || 'main'
  const quarantined = Boolean(world?.prologueQuarantined)
  switch (dim) {
    case 'prologue':
      return {
        dirt: quarantined ? 1.05 : 0.28,
        rust: quarantined ? 1.05 : 0.22,
        blood: quarantined ? 0.28 : 0.0,
        isSubstructure: false,
      }
    case 'main':
      return { dirt: 1.0, rust: 1.0, blood: 1.0, isSubstructure: false }
    case 'substructure':
      return { dirt: 1.05, rust: 1.1, blood: 1.05, isSubstructure: true }
    case 'lockdown':
    case 'run':
      return { dirt: 1.35, rust: 1.4, blood: 1.45, isSubstructure: false }
    case 'vance_pocket':
      return { dirt: 1.45, rust: 1.4, blood: 1.55, isSubstructure: false }
    case 'hell':
      return { dirt: 1.3, rust: 1.35, blood: 1.5, isSubstructure: false }
    case 'dream_storm_castle':
      return { dirt: 0.72, rust: 0.0, blood: 0.0, isSubstructure: false }
    case 'dream':
    case 'dream_binary':
    case 'dream_diner':
    case 'dream_kids_room':
    case 'dream_sky_islands':
    case 'dream_space':
    case 'limbo':
      return null
    default:
      return { dirt: 0.8, rust: 0.7, blood: 0.4, isSubstructure: false }
  }
}

function blendMix32(wx, ly, wz, salt) {
  let h = (
    Math.imul(wx | 0, 374761393) +
    Math.imul(ly | 0, 1442695041) +
    Math.imul(wz | 0, 668265263) +
    Math.imul(salt | 0, 2147483647)
  ) | 0
  h ^= h >>> 16
  h = Math.imul(h, 0x7feb352d)
  h ^= h >>> 15
  h = Math.imul(h, 0x846ca68b)
  h ^= h >>> 16
  return h >>> 0
}

function growCompactBuffer(curBuf, curU8, vertCount) {
  let capVerts = (curBuf.byteLength / COMPACT_VERT_BYTES) | 0
  while (capVerts < vertCount) capVerts *= 2
  const nextBuf = new ArrayBuffer(capVerts * COMPACT_VERT_BYTES)
  new Uint8Array(nextBuf).set(curU8)
  return nextBuf
}

function ensureOpaquePackedCap(vertCount) {
  if (vertCount * COMPACT_VERT_BYTES <= _opBuf.byteLength) return
  _opBuf = growCompactBuffer(_opBuf, _opU8, vertCount)
  _opF32 = new Float32Array(_opBuf)
  _opU16 = new Uint16Array(_opBuf)
  _opU8 = new Uint8Array(_opBuf)
}

function ensureWaterPackedCap(vertCount) {
  if (vertCount * COMPACT_VERT_BYTES <= _wpBuf.byteLength) return
  _wpBuf = growCompactBuffer(_wpBuf, _wpU8, vertCount)
  _wpF32 = new Float32Array(_wpBuf)
  _wpU16 = new Uint16Array(_wpBuf)
  _wpU8 = new Uint8Array(_wpBuf)
}


function growUint16(buf, needed) {
  let cap = buf.length
  while (cap < needed) cap *= 2
  const next = new Uint16Array(cap)
  next.set(buf)
  return next
}
function toByte01(v) {
  return v <= 0 ? 0 : (v >= 1 ? 255 : ((v * 255 + 0.5) | 0))
}

function toU16_01(v) {
  return v <= 0 ? 0 : (v >= 1 ? 65535 : ((v * 65535 + 0.5) | 0))
}

function encodePhaseByte(p) {
  if (p < 0) return 0
  const q = (p * 256 + 0.5) | 0
  return 1 + (q > 254 ? 254 : q)
}

function packCompactVertex(f32, u16, u8, vIdx, src, sOff, normFlags = 6, matByte = 0) {
  const bOff = vIdx * COMPACT_VERT_BYTES
  const fOff = bOff >> 2
  f32[fOff] = src[sOff]
  f32[fOff + 1] = src[sOff + 1]
  f32[fOff + 2] = src[sOff + 2]
  const u16Off = bOff >> 1
  u16[u16Off + 6] = toU16_01(src[sOff + 3])
  u16[u16Off + 7] = toU16_01(src[sOff + 4])
  u8[bOff + 16] = toByte01(src[sOff + 8])
  u8[bOff + 17] = toByte01(src[sOff + 9])
  u8[bOff + 18] = toByte01(src[sOff + 10])
  u8[bOff + 19] = toByte01(src[sOff + 24])
  u8[bOff + 20] = toByte01(src[sOff + 21])
  u8[bOff + 21] = toByte01(src[sOff + 22])
  u8[bOff + 22] = toByte01(src[sOff + 23])
  u8[bOff + 23] = toByte01(src[sOff + 7])
  u8[bOff + 24] = toByte01(src[sOff + 13])
  u8[bOff + 25] = toByte01(src[sOff + 14])
  u8[bOff + 26] = toByte01(src[sOff + 15])
  u8[bOff + 27] = toByte01(src[sOff + 11])
  u8[bOff + 28] = toByte01(src[sOff + 18])
  u8[bOff + 29] = toByte01(src[sOff + 19])
  u8[bOff + 30] = toByte01(src[sOff + 20])
  u8[bOff + 31] = toByte01(src[sOff + 16])
  u8[bOff + 32] = encodePhaseByte(src[sOff + 12])
  u8[bOff + 33] = encodePhaseByte(src[sOff + 17])
  u8[bOff + 34] = normFlags & 255
  u8[bOff + 35] = matByte & 255
}

function localIndex(lx, ly, lz) {
  return (lx + 1) + (lz + 1) * LW + ly * LW * LD
}

function fract(x) {
  return x - Math.floor(x)
}

// Deterministic per-light hash matching GPU shader role & phase calculation
export function lightPhaseHash(wx, wy, wz) {
  const s = Math.sin(wx * 12.9898 + wy * 78.233 + wz * 37.719) * 43758.5453
  const frac = s - Math.floor(s)
  return Math.floor(frac * 254) * 0.00390625
}

const MAX_FLASH_CLUSTER = 256
const _fcX = new Int32Array(MAX_FLASH_CLUSTER)
const _fcY = new Int32Array(MAX_FLASH_CLUSTER)
const _fcZ = new Int32Array(MAX_FLASH_CLUSTER)
const _fcKeys = new Float64Array(MAX_FLASH_CLUSTER)
const _fcSeen = new Set()
const _fcAnchorOut = { key: 0, phase: 0 }
const _fcDx = [1, -1, 0, 0, 0, 0]
const _fcDy = [0, 0, 1, -1, 0, 0]
const _fcDz = [0, 0, 0, 0, 1, -1]

function evictOldestFlashAnchors(cache, count = 512) {
  let removed = 0
  for (const key of cache.keys()) {
    cache.delete(key)
    if (++removed >= count) break
  }
}

// Resolves any 6-connected cluster of identical flashing light blocks to a shared canonical anchor & phase
export function getConnectedFlashingAnchor(world, bx, by, bz, blockId, out = _fcAnchorOut) {
  const selfKey = lightFieldKeyInt(bx, by, bz)
  if (!world || !blockId) {
    out.key = selfKey
    out.phase = lightPhaseHash(bx, by, bz)
    return out
  }

  const cache = world._flashAnchorCache
  if (cache) {
    const hit = cache.get(selfKey)
    if (hit) {
      out.key = hit.key
      out.phase = hit.phase
      return out
    }
  }

  let hasSameNeighbor = false
  for (let d = 0; d < 6; d++) {
    const ny = by + _fcDy[d]
    if (ny < 0 || ny >= CHUNK_HEIGHT) continue
    if (world.getBlock(bx + _fcDx[d], ny, bz + _fcDz[d]) === blockId) {
      hasSameNeighbor = true
      break
    }
  }
  if (!hasSameNeighbor) {
    const phase = lightPhaseHash(bx, by, bz)
    out.key = selfKey
    out.phase = phase
    if (cache) {
      if (cache.size > 4096) evictOldestFlashAnchors(cache, 512)
      cache.set(selfKey, { key: selfKey, phase })
    }
    return out
  }

  let minX = bx
  let minY = by
  let minZ = bz
  let head = 0
  let tail = 1
  _fcX[0] = bx
  _fcY[0] = by
  _fcZ[0] = bz
  _fcKeys[0] = selfKey
  _fcSeen.clear()
  _fcSeen.add(selfKey)

  while (head < tail) {
    const cx = _fcX[head]
    const cy = _fcY[head]
    const cz = _fcZ[head]
    head++
    for (let d = 0; d < 6; d++) {
      const nx = cx + _fcDx[d]
      const ny = cy + _fcDy[d]
      const nz = cz + _fcDz[d]
      if (ny < 0 || ny >= CHUNK_HEIGHT) continue
      const nKey = lightFieldKeyInt(nx, ny, nz)
      if (_fcSeen.has(nKey)) continue
      if (world.getBlock(nx, ny, nz) !== blockId) continue
      _fcSeen.add(nKey)
      if (nx < minX || (nx === minX && (nz < minZ || (nz === minZ && ny < minY)))) {
        minX = nx
        minY = ny
        minZ = nz
      }
      if (tail < MAX_FLASH_CLUSTER) {
        _fcX[tail] = nx
        _fcY[tail] = ny
        _fcZ[tail] = nz
        _fcKeys[tail] = nKey
        tail++
      }
    }
  }
  _fcSeen.clear()

  const anchorKey = lightFieldKeyInt(minX, minY, minZ)
  const phase = lightPhaseHash(minX, minY, minZ)
  out.key = anchorKey
  out.phase = phase
  if (cache) {
    if (cache.size > 4096) evictOldestFlashAnchors(cache, 512)
    const rec = { key: anchorKey, phase }
    for (let i = 0; i < tail; i++) {
      cache.set(_fcKeys[i], rec)
    }
  }
  return out
}

const _flasherByAnchor = new Map()
const _flashScratchPool = []

// Mirrors index.js GLSL computeFlashState so CPU mob light checks match rendered ceiling lights
export function computeFlashState(phase, time, frantic = false) {
  if (phase < 0) return 1.0
  if (frantic) {
    const speed = 0.88 + fract(phase * 13.7) * 0.28
    const wave = 0.5 + 0.5 * Math.sin((time * speed + phase * 3.17) * 6.2831853)
    return 0.24 + 0.76 * Math.pow(wave, 1.45)
  }
  if (phase < 0.44) return 0.0
  if (phase < 0.70) return 1.0

  const winLen = 4.2 + fract(phase * 17.3) * 3.8
  const raw = (time + phase * 37.0) / winLen
  const slot = Math.floor(raw)
  const lt = raw - slot

  const s = Math.sin(slot * 91.7 + phase * 413.1) * 43758.5453
  const trig = s - Math.floor(s)
  const chance = 0.28 + fract(phase * 29.1) * 0.10
  if (trig >= chance) return 0.0

  if (lt < 0.14) return lt / 0.14
  if (lt < 0.36) return 1.0
  if (lt < 0.44) return 0.25
  if (lt < 0.62) return 1.0
  if (lt < 0.78) return Math.max(0.0, 1.0 - (lt - 0.62) / 0.16)
  return 0.0
}

function getOrBuildLightField(world, bx, by, bz) {
  ensureMesherDimensions()
  const key = lightFieldKeyInt(bx, by, bz)
  const cached = world.lightFields?.get(key)
  if (cached) return cached

  const minX = bx - FIELD_R
  const maxX = bx + FIELD_R
  const minZ = bz - FIELD_R
  const maxZ = bz + FIELD_R

  // Only populate opacity within max vertical Dial reach AND actual region voxel occupancy
  const copyMinY = Math.max(0, by - MAX_VERTICAL_REACH)
  const rawCopyMaxY = Math.min(FIELD_H - 1, by + MAX_VERTICAL_REACH)

  const minCx = Math.floor(minX / CHUNK_WIDTH)
  const maxCx = Math.floor(maxX / CHUNK_WIDTH)
  const minCz = Math.floor(minZ / CHUNK_DEPTH)
  const maxCz = Math.floor(maxZ / CHUNK_DEPTH)

  let regionMaxY = by
  for (let ncz = minCz; ncz <= maxCz; ncz++) {
    for (let ncx = minCx; ncx <= maxCx; ncx++) {
      const nChunk = world.getChunk(ncx, ncz)
      if (nChunk && nChunk.maxDataY > regionMaxY) regionMaxY = nChunk.maxDataY
    }
  }
  const copyMaxY = Math.min(rawCopyMaxY, regionMaxY + 1)
  fieldOpaque.fill(1, copyMinY * FIELD_LAYER, (copyMaxY + 1) * FIELD_LAYER)

  for (let ncz = minCz; ncz <= maxCz; ncz++) {
    const cBaseZ = ncz * CHUNK_DEPTH
    const zStart = Math.max(minZ, cBaseZ)
    const zEnd = Math.min(maxZ, cBaseZ + CHUNK_DEPTH - 1)
    for (let ncx = minCx; ncx <= maxCx; ncx++) {
      const nChunk = world.getChunk(ncx, ncz)
      if (!nChunk) continue
      const cBaseX = ncx * CHUNK_WIDTH
      const xStart = Math.max(minX, cBaseX)
      const xEnd = Math.min(maxX, cBaseX + CHUNK_WIDTH - 1)
      const nData = nChunk.data
      const nMeta = nChunk.meta
      const cMaxY = nChunk.maxDataY >= 0 ? Math.min(copyMaxY, nChunk.maxDataY) : -1

      // Above this neighbor's maxDataY is open air (0), not unloaded solid (1)
      if (cMaxY < copyMaxY) {
        const airStartY = Math.max(copyMinY, cMaxY + 1)
        for (let ly = airStartY; ly <= copyMaxY; ly++) {
          const dstYOff = ly * FIELD_LAYER
          for (let wz = zStart; wz <= zEnd; wz++) {
            const dstZOff = dstYOff + (wz - minZ) * FIELD_W
            for (let wx = xStart; wx <= xEnd; wx++) {
              fieldOpaque[dstZOff + (wx - minX)] = 0
            }
          }
        }
      }

      for (let ly = copyMinY; ly <= cMaxY; ly++) {
        const srcYOff = ly * CHUNK_WIDTH * CHUNK_DEPTH
        const dstYOff = ly * FIELD_LAYER
        for (let wz = zStart; wz <= zEnd; wz++) {
          const srcZOff = srcYOff + (wz - cBaseZ) * CHUNK_WIDTH
          const dstZOff = dstYOff + (wz - minZ) * FIELD_W
          for (let wx = xStart; wx <= xEnd; wx++) {
            const sIdx = srcZOff + (wx - cBaseX)
            fieldOpaque[dstZOff + (wx - minX)] = effectiveLightBlock(nData[sIdx], nMeta ? nMeta[sIdx] : 0)
          }
        }
      }
    }
  }

  // Run O(1)-bucket Dial propagation with epoch array (avoids 69k memset & scans)
  if (++_curFieldEpoch >= 65535) {
    fieldEpoch.fill(0)
    _curFieldEpoch = 1
  }
  const epoch = _curFieldEpoch
  bucketHead.fill(-1)

  const startIdx = FIELD_R + FIELD_R * FIELD_W + by * FIELD_LAYER
  fieldEpoch[startIdx] = epoch
  distQ[startIdx] = 0
  let poolTop = 1
  nodeCell[0] = startIdx
  nodeNext[0] = -1
  bucketHead[0] = 0

  let minRx = FIELD_R, maxRx = FIELD_R
  let minRy = by, maxRy = by
  let minRz = FIELD_R, maxRz = FIELD_R

  for (let b = 0; b < MAX_Q; b++) {
    let k = bucketHead[b]
    while (k !== -1) {
      const cur = nodeCell[k]
      k = nodeNext[k]
      if (distQ[cur] !== b) continue

      const y = (cur / FIELD_LAYER) | 0
      const rem = cur - y * FIELD_LAYER
      const z = (rem / FIELD_W) | 0
      const x = rem - z * FIELD_W

      for (let i = 0; i < 18; i++) {
        const dx = DX[i]
        const dy = DY[i]
        const dz = DZ[i]
        const nx = x + dx
        const ny = y + dy
        const nz = z + dz
        if (nx < 0 || nx >= FIELD_W || ny < copyMinY || ny > copyMaxY || nz < 0 || nz >= FIELD_D) continue

        const nd = b + COST_Q[i]
        if (nd >= MAX_Q) continue

        const ni = nx + nz * FIELD_W + ny * FIELD_LAYER
        if (fieldOpaque[ni] !== 0) continue

        // Block diagonal bleed across touching solid corners
        if (i >= 6) {
          if (dx !== 0 && fieldOpaque[cur + dx] !== 0) continue
          if (dy !== 0 && fieldOpaque[cur + dy * FIELD_LAYER] !== 0) continue
          if (dz !== 0 && fieldOpaque[cur + dz * FIELD_W] !== 0) continue
        }

        const prevD = fieldEpoch[ni] === epoch ? distQ[ni] : 65535
        if (nd < prevD) {
          fieldEpoch[ni] = epoch
          distQ[ni] = nd
          if (nx < minRx) minRx = nx
          else if (nx > maxRx) maxRx = nx
          if (ny < minRy) minRy = ny
          else if (ny > maxRy) maxRy = ny
          if (nz < minRz) minRz = nz
          else if (nz > maxRz) maxRz = nz

          ensurePoolCapacity(poolTop)
          const nk = poolTop++
          nodeCell[nk] = ni
          nodeNext[nk] = bucketHead[nd]
          bucketHead[nd] = nk
        }
      }
    }
  }

  // Store only the tight reached 3D bounding box for minimal memory & cache iteration
  const wW = maxRx - minRx + 1
  const wH = maxRy - minRy + 1
  const wD = maxRz - minRz + 1
  const wLayer = wW * wD
  const weights = new Uint8Array(wLayer * wH)
  for (let y = minRy; y <= maxRy; y++) {
    const srcY = y * FIELD_LAYER
    const dstY = (y - minRy) * wLayer
    for (let z = minRz; z <= maxRz; z++) {
      const srcZ = srcY + z * FIELD_W
      const dstZ = dstY + (z - minRz) * wW
      for (let x = minRx; x <= maxRx; x++) {
        const sIdx = srcZ + x
        if (fieldEpoch[sIdx] === epoch) {
          weights[dstZ + (x - minRx)] = SMOOTH_Q[distQ[sIdx]]
        }
      }
    }
  }

  const entry = {
    bx, by, bz,
    minX: minX + minRx, maxX: minX + maxRx,
    minY: minRy, maxY: maxRy,
    minZ: minZ + minRz, maxZ: minZ + maxRz,
    wW, wD, wLayer,
    weights,
  }
  if (typeof world.setLightField === 'function') {
    world.setLightField(key, entry)
  } else if (world.lightFields) {
    if (world.lightFields.size > 4800) {
      let n = 0
      for (const k of world.lightFields.keys()) {
        world.lightFields.delete(k)
        if (++n >= 600) break
      }
    }
    world.lightFields.set(key, entry)
  }
  return entry
}

let _prevMeshFillEnd = 0

function computeRegionMaxY(world, chunk) {
  let maxY = chunk.maxDataY
  for (let ncz = chunk.cz - 1; ncz <= chunk.cz + 1; ncz++) {
    for (let ncx = chunk.cx - 1; ncx <= chunk.cx + 1; ncx++) {
      if (ncx === chunk.cx && ncz === chunk.cz) continue
      const nChunk = world.getChunk(ncx, ncz)
      if (nChunk && nChunk.maxDataY > maxY) maxY = nChunk.maxDataY
    }
  }
  return maxY
}

function fillMeshNeighborScratch(world, chunk, opaqueLocalOut = null, lightBlockLocalOut = null) {
  ensureMesherDimensions()
  const curGen = chunk._scratchGen || 0
  if (_meshScratchChunk === chunk && _meshScratchGen === curGen) {
    return _meshScratchHasPipes
  }
  const baseX = chunk.cx * CHUNK_WIDTH
  const baseZ = chunk.cz * CHUNK_DEPTH
  const minLocalX = baseX - 1
  const maxLocalX = baseX + CHUNK_WIDTH
  const minLocalZ = baseZ - 1
  const maxLocalZ = baseZ + CHUNK_DEPTH

  const regionMaxY = computeRegionMaxY(world, chunk)
  const fillTop = regionMaxY >= 0 ? Math.min(CHUNK_HEIGHT - 1, regionMaxY + 1) : 0
  const layerStride = LW * LD
  const fillEnd = (fillTop + 1) * layerStride

  _meshIdLocal.fill(0, 0, Math.max(fillEnd, _prevMeshFillEnd))
  _meshMetaLocal.fill(0, 0, Math.max(fillEnd, _prevMeshFillEnd))
  _meshFluidLocal.fill(0, 0, Math.max(fillEnd, _prevMeshFillEnd))
  _meshSolidLocal.fill(1, 0, fillEnd)
  if (_prevMeshFillEnd > fillEnd) {
    _meshSolidLocal.fill(0, fillEnd, _prevMeshFillEnd)
  }
  _prevMeshFillEnd = fillEnd
  const writeOpaque = opaqueLocalOut && opaqueLocalOut.length >= fillEnd
  const writeLightBlock = lightBlockLocalOut && lightBlockLocalOut.length >= fillEnd
  if (opaqueLocalOut) {
    const outFillEnd = Math.min(opaqueLocalOut.length, fillEnd)
    opaqueLocalOut.fill(1, 0, outFillEnd)
    if (outFillEnd < opaqueLocalOut.length) opaqueLocalOut.fill(0, outFillEnd, opaqueLocalOut.length)
  }
  if (lightBlockLocalOut) {
    const outFillEnd = Math.min(lightBlockLocalOut.length, fillEnd)
    lightBlockLocalOut.fill(1, 0, outFillEnd)
    if (outFillEnd < lightBlockLocalOut.length) lightBlockLocalOut.fill(0, outFillEnd, lightBlockLocalOut.length)
  }

  const pipeId = BLOCKS.PIPE || 0
  let hasAdjacentPipes = false

  for (let ncz = chunk.cz - 1; ncz <= chunk.cz + 1; ncz++) {
    const cBaseZ = ncz * CHUNK_DEPTH
    const zStart = Math.max(minLocalZ, cBaseZ)
    const zEnd = Math.min(maxLocalZ, cBaseZ + CHUNK_DEPTH - 1)
    if (zStart > zEnd) continue

    for (let ncx = chunk.cx - 1; ncx <= chunk.cx + 1; ncx++) {
      const nChunk = world.getChunk(ncx, ncz)
      if (!nChunk) continue
      const cMaxY = nChunk.maxDataY >= 0 ? Math.min(fillTop, nChunk.maxDataY) : -1
      const cBaseX = ncx * CHUNK_WIDTH
      const xStart = Math.max(minLocalX, cBaseX)
      const xEnd = Math.min(maxLocalX, cBaseX + CHUNK_WIDTH - 1)
      if (xStart > xEnd) continue
      const nData = nChunk.data
      const nMeta = nChunk.meta
      const nFluid = nChunk.fluid

      // Clear loaded neighbor slices above this neighbor's maxDataY (empty air, not solid wall)
      if (cMaxY < fillTop) {
        for (let ly = cMaxY + 1; ly <= fillTop; ly++) {
          const localYOff = ly * layerStride
          for (let wz = zStart; wz <= zEnd; wz++) {
            const localZOff = localYOff + (wz - minLocalZ) * LW
            for (let wx = xStart; wx <= xEnd; wx++) {
              const dstIdx = localZOff + (wx - minLocalX)
              _meshSolidLocal[dstIdx] = 0
              if (writeOpaque) opaqueLocalOut[dstIdx] = 0
              if (writeLightBlock) lightBlockLocalOut[dstIdx] = 0
            }
          }
        }
      }

      for (let ly = 0; ly <= cMaxY; ly++) {
        const srcYOff = ly * CHUNK_WIDTH * CHUNK_DEPTH
        const dstYOff = ly * layerStride
        for (let wz = zStart; wz <= zEnd; wz++) {
          const srcZOff = srcYOff + (wz - cBaseZ) * CHUNK_WIDTH
          const dstZOff = dstYOff + (wz - minLocalZ) * LW
          for (let wx = xStart; wx <= xEnd; wx++) {
            const srcIdx = srcZOff + (wx - cBaseX)
            const id = nData[srcIdx]
            const m = nMeta ? nMeta[srcIdx] : 0
            if (pipeId > 0 && id === pipeId) hasAdjacentPipes = true
            const dstIdx = dstZOff + (wx - minLocalX)
            _meshIdLocal[dstIdx] = id
            _meshMetaLocal[dstIdx] = m
            _meshFluidLocal[dstIdx] = nFluid ? nFluid[srcIdx] : 0
            _meshSolidLocal[dstIdx] = id < _tableCap ? solidTable[id] : 0
            if (writeOpaque) opaqueLocalOut[dstIdx] = effectiveOpaque(id, m)
            if (writeLightBlock) lightBlockLocalOut[dstIdx] = effectiveLightBlock(id, m)
          }
        }
      }
    }
  }

  _meshScratchChunk = chunk
  _meshScratchGen = curGen
  _meshScratchHasPipes = hasAdjacentPipes
  return hasAdjacentPipes
}

// Incrementally builds missing lightFields for a chunk inside budgetMs before meshing it
export function prewarmChunkLightFields(world, chunk, budgetMs = 1.5) {
  ensureMesherDimensions()
  if (!world || !chunk || chunk.lightCache) return { ready: true, built: 0, ms: 0 }
  refreshBlockTables()

  const baseX = chunk.cx * CHUNK_WIDTH
  const baseZ = chunk.cz * CHUNK_DEPTH
  const minLocalX = baseX - 1
  const maxLocalX = baseX + CHUNK_WIDTH
  const minLocalZ = baseZ - 1
  const maxLocalZ = baseZ + CHUNK_DEPTH
  const centerX = baseX + CHUNK_WIDTH * 0.5
  const centerZ = baseZ + CHUNK_DEPTH * 0.5
  const searchRadius = Math.max(CHUNK_WIDTH, CHUNK_DEPTH) * 0.5 + FIELD_R
  const rawLights = world.getLightsNear(centerX, centerZ, searchRadius, _rawLightsScratch)
  if (rawLights.length === 0) return { ready: true, built: 0, ms: 0 }

  const isFranticDim = Registry.isFranticLightsDimension(world?.dimension)
  const start = performance.now()
  let built = 0
  let missingRemaining = false

  for (let i = 0; i < rawLights.length; i++) {
    const l = rawLights[i]
    if (
      l.bx < minLocalX - FIELD_R ||
      l.bx > maxLocalX + FIELD_R ||
      l.bz < minLocalZ - FIELD_R ||
      l.bz > maxLocalZ + FIELD_R ||
      l.by < 0 ||
      l.by >= CHUNK_HEIGHT
    ) {
      continue
    }
    const level = typeof l.level === 'number' ? l.level : 1.0
    if (level <= 0.001) continue
    const key = lightFieldKeyInt(l.bx, l.by, l.bz)
    if (world.lightFields?.has(key)) continue
    if (l.flashing) {
      const anchor = getConnectedFlashingAnchor(world, l.bx, l.by, l.bz, l.id)
      if (!isFranticDim && anchor.phase >= 0.0 && anchor.phase < 0.62) continue
    }
    if (built > 0 && performance.now() - start >= budgetMs) {
      missingRemaining = true
      break
    }
    getOrBuildLightField(world, l.bx, l.by, l.bz)
    built++
  }

  return { ready: !missingRemaining, built, ms: performance.now() - start }
}

function getReadyLightCache(chunk) {
  return chunk ? (chunk.lightCache || chunk._prevLightCache || null) : null
}

export function ensureChunkLighting(world, chunk, fillMeshScratch = false) {
  ensureMesherDimensions()
  if (!chunk) return null
  if (chunk.lightCache) {
    if (fillMeshScratch) {
      chunk.lightCache.hasAdjacentPipes = fillMeshNeighborScratch(world, chunk, chunk.lightCache.opaqueLocal, chunk.lightCache.lightBlockLocal)
    }
    return chunk.lightCache
  }

  refreshBlockTables()

  const baseX = chunk.cx * CHUNK_WIDTH
  const baseZ = chunk.cz * CHUNK_DEPTH
  const minLocalX = baseX - 1
  const maxLocalX = baseX + CHUNK_WIDTH
  const minLocalZ = baseZ - 1
  const maxLocalZ = baseZ + CHUNK_DEPTH

  const regionMaxY = computeRegionMaxY(world, chunk)
  const skyTop = regionMaxY >= 0 ? Math.min(CHUNK_HEIGHT - 1, regionMaxY + 1) : 0
  const layerStride = LW * LD
  const localFillEnd = (skyTop + 1) * layerStride
  const skyFillEnd = (skyTop + 1) * SKY_LAYER

  const prevLc = chunk._prevLightCache || null
  chunk._prevLightCache = null
  const localAlloc = Math.min(LOCAL_SIZE, Math.max(layerStride, localFillEnd))
  const prevFillEnd = prevLc && typeof prevLc._fillEnd === 'number' ? prevLc._fillEnd : LOCAL_SIZE

  // Reuse previous chunk typed arrays when large enough, or size tightly to skyTop+1 (~11x smaller indoors)
  let opaqueLocal = prevLc?.opaqueLocal && prevLc.opaqueLocal.length >= localAlloc ? prevLc.opaqueLocal : new Uint8Array(localAlloc)
  opaqueLocal.fill(1, 0, localFillEnd)
  if (prevLc && prevFillEnd > localFillEnd && opaqueLocal.length > localFillEnd) {
    opaqueLocal.fill(0, localFillEnd, Math.min(opaqueLocal.length, prevFillEnd))
  }
  let lightBlockLocal = prevLc?.lightBlockLocal && prevLc.lightBlockLocal.length >= localAlloc ? prevLc.lightBlockLocal : new Uint8Array(localAlloc)
  lightBlockLocal.fill(1, 0, localFillEnd)
  if (prevLc && prevFillEnd > localFillEnd && lightBlockLocal.length > localFillEnd) {
    lightBlockLocal.fill(0, localFillEnd, Math.min(lightBlockLocal.length, prevFillEnd))
  }

  const minSkyX = baseX - SKY_PAD
  const maxSkyX = baseX + CHUNK_WIDTH + SKY_PAD - 1
  const minSkyZ = baseZ - SKY_PAD
  const maxSkyZ = baseZ + CHUNK_DEPTH + SKY_PAD - 1
  _skyOpaque.fill(1, 0, skyFillEnd)
  _skyAtten.fill(0, 0, skyFillEnd)

  const pipeId = BLOCKS.PIPE || 0
  let hasAdjacentPipes = false
  if (fillMeshScratch) {
    _meshIdLocal.fill(0, 0, Math.max(localFillEnd, _prevMeshFillEnd))
    _meshMetaLocal.fill(0, 0, Math.max(localFillEnd, _prevMeshFillEnd))
    _meshFluidLocal.fill(0, 0, Math.max(localFillEnd, _prevMeshFillEnd))
    _meshSolidLocal.fill(1, 0, localFillEnd)
    if (_prevMeshFillEnd > localFillEnd) {
      _meshSolidLocal.fill(0, localFillEnd, _prevMeshFillEnd)
    }
    _prevMeshFillEnd = localFillEnd
  }

  for (let ncz = chunk.cz - 1; ncz <= chunk.cz + 1; ncz++) {
    const cBaseZ = ncz * CHUNK_DEPTH
    const zStart = Math.max(minSkyZ, cBaseZ)
    const zEnd = Math.min(maxSkyZ, cBaseZ + CHUNK_DEPTH - 1)
    if (zStart > zEnd) continue

    for (let ncx = chunk.cx - 1; ncx <= chunk.cx + 1; ncx++) {
      const nChunk = world.getChunk(ncx, ncz)
      if (!nChunk) continue
      const cMaxY = nChunk.maxDataY >= 0 ? Math.min(skyTop, nChunk.maxDataY) : -1
      const cBaseX = ncx * CHUNK_WIDTH
      const xStart = Math.max(minSkyX, cBaseX)
      const xEnd = Math.min(maxSkyX, cBaseX + CHUNK_WIDTH - 1)
      if (xStart > xEnd) continue
      const nData = nChunk.data
      const nMeta = nChunk.meta
      const nFluid = nChunk.fluid

      // Slices above this neighbor's maxDataY are known empty air
      if (cMaxY < skyTop) {
        for (let ly = cMaxY + 1; ly <= skyTop; ly++) {
          const skyYOff = ly * SKY_LAYER
          const localYOff = ly * layerStride
          for (let wz = zStart; wz <= zEnd; wz++) {
            const skyZOff = skyYOff + (wz - minSkyZ) * SKY_W
            const inLocalZ = wz >= minLocalZ && wz <= maxLocalZ
            const localZOff = inLocalZ ? (localYOff + (wz - minLocalZ) * LW) : 0
            for (let wx = xStart; wx <= xEnd; wx++) {
              _skyOpaque[skyZOff + (wx - minSkyX)] = 0
              if (inLocalZ && wx >= minLocalX && wx <= maxLocalX) {
                const dstIdx = localZOff + (wx - minLocalX)
                opaqueLocal[dstIdx] = 0
                lightBlockLocal[dstIdx] = 0
                if (fillMeshScratch) _meshSolidLocal[dstIdx] = 0
              }
            }
          }
        }
      }

      for (let ly = 0; ly <= cMaxY; ly++) {
        const srcYOff = ly * CHUNK_WIDTH * CHUNK_DEPTH
        const skyYOff = ly * SKY_LAYER
        const localYOff = ly * layerStride
        for (let wz = zStart; wz <= zEnd; wz++) {
          const srcZOff = srcYOff + (wz - cBaseZ) * CHUNK_WIDTH
          const skyZOff = skyYOff + (wz - minSkyZ) * SKY_W
          const inLocalZ = wz >= minLocalZ && wz <= maxLocalZ
          const localZOff = inLocalZ ? (localYOff + (wz - minLocalZ) * LW) : 0
          for (let wx = xStart; wx <= xEnd; wx++) {
            const srcIdx = srcZOff + (wx - cBaseX)
            const id = nData[srcIdx]
            const m = nMeta ? nMeta[srcIdx] : 0
            const op = effectiveOpaque(id, m)
            const lb = effectiveLightBlock(id, m)
            const skyIdx = skyZOff + (wx - minSkyX)
            _skyOpaque[skyIdx] = lb
            _skyAtten[skyIdx] = effectiveSkyAtten(id, m)
            if (inLocalZ && wx >= minLocalX && wx <= maxLocalX) {
              const dstIdx = localZOff + (wx - minLocalX)
              opaqueLocal[dstIdx] = op
              lightBlockLocal[dstIdx] = lb
              if (fillMeshScratch) {
                if (pipeId > 0 && id === pipeId) hasAdjacentPipes = true
                _meshIdLocal[dstIdx] = id
                _meshMetaLocal[dstIdx] = m
                _meshFluidLocal[dstIdx] = nFluid ? nFluid[srcIdx] : 0
                _meshSolidLocal[dstIdx] = id < _tableCap ? solidTable[id] : 0
              }
            }
          }
        }
      }
    }
  }

  let anySkyBelowTop = false
  // 1. Top-down direct skylight column pass bounded to [0..skyTop] (above skyTop is uniformly 15)
  for (let z = 0; z < SKY_D; z++) {
    const zOff = z * SKY_W
    for (let x = 0; x < SKY_W; x++) {
      let sky = 15
      const colOff = zOff + x
      for (let y = skyTop; y >= 0; y--) {
        const idx = y * SKY_LAYER + colOff
        if (_skyOpaque[idx] !== 0) {
          if (y === skyTop) anySkyBelowTop = true
          _skyGrid[idx] = 0
          sky = 0
        } else {
          if (sky > 0) {
            const att = _skyAtten[idx]
            if (att > 0) sky = sky > att ? sky - att : 0
          }
          if (y < skyTop && sky > 0) anySkyBelowTop = true
          _skyGrid[idx] = sky
        }
      }
    }
  }

  // 2. Bucketed BFS lateral/cavity skylight fill (skipped completely on sealed indoor roofs)
  let skyPoolTop = 0
  if (anySkyBelowTop) {
    _skyBucketHead.fill(-1)
  for (let y = 0; y <= skyTop; y++) {
    const yOff = y * SKY_LAYER
    for (let z = 0; z < SKY_D; z++) {
      const zOff = yOff + z * SKY_W
      for (let x = 0; x < SKY_W; x++) {
        const idx = zOff + x
        const sky = _skyGrid[idx]
        if (sky < 2) continue
        let needPush = false
        if (x + 1 < SKY_W && _skyOpaque[idx + 1] === 0 && _skyGrid[idx + 1] < sky - 1 - _skyAtten[idx + 1]) needPush = true
        else if (x > 0 && _skyOpaque[idx - 1] === 0 && _skyGrid[idx - 1] < sky - 1 - _skyAtten[idx - 1]) needPush = true
        else if (z + 1 < SKY_D && _skyOpaque[idx + SKY_W] === 0 && _skyGrid[idx + SKY_W] < sky - 1 - _skyAtten[idx + SKY_W]) needPush = true
        else if (z > 0 && _skyOpaque[idx - SKY_W] === 0 && _skyGrid[idx - SKY_W] < sky - 1 - _skyAtten[idx - SKY_W]) needPush = true
        else if (y > 0 && sky < 15 && _skyOpaque[idx - SKY_LAYER] === 0 && _skyGrid[idx - SKY_LAYER] < sky - 1 - _skyAtten[idx - SKY_LAYER]) needPush = true
        else if (y < skyTop && sky < 15 && _skyOpaque[idx + SKY_LAYER] === 0 && _skyGrid[idx + SKY_LAYER] < sky - 1 - _skyAtten[idx + SKY_LAYER]) needPush = true
        if (needPush) {
          ensureSkyQueueCapacity(skyPoolTop)
          const k = skyPoolTop++
          _skyQueueCell[k] = idx
          _skyQueueNext[k] = _skyBucketHead[sky]
          _skyBucketHead[sky] = k
        }
      }
    }
  }
  }

  if (skyPoolTop > 0) {
    const skyRelax = (nIdx, nextSky) => {
      if (nextSky > _skyGrid[nIdx]) {
        _skyGrid[nIdx] = nextSky
        if (nextSky >= 2) {
          ensureSkyQueueCapacity(skyPoolTop)
          const nk = skyPoolTop++
          _skyQueueCell[nk] = nIdx
          _skyQueueNext[nk] = _skyBucketHead[nextSky]
          _skyBucketHead[nextSky] = nk
        }
      }
    }

    for (let lvl = 15; lvl >= 2; lvl--) {
      let k = _skyBucketHead[lvl]
      while (k !== -1) {
        const cur = _skyQueueCell[k]
        k = _skyQueueNext[k]
        if (_skyGrid[cur] !== lvl) continue

        const y = (cur / SKY_LAYER) | 0
        const rem = cur - y * SKY_LAYER
        const z = (rem / SKY_W) | 0
        const x = rem - z * SKY_W

        if (x + 1 < SKY_W) {
          const ni = cur + 1
          if (_skyOpaque[ni] === 0) {
            const nSky = lvl - 1 - _skyAtten[ni]
            if (nSky > _skyGrid[ni]) skyRelax(ni, nSky)
          }
        }
        if (x > 0) {
          const ni = cur - 1
          if (_skyOpaque[ni] === 0) {
            const nSky = lvl - 1 - _skyAtten[ni]
            if (nSky > _skyGrid[ni]) skyRelax(ni, nSky)
          }
        }
        if (z + 1 < SKY_D) {
          const ni = cur + SKY_W
          if (_skyOpaque[ni] === 0) {
            const nSky = lvl - 1 - _skyAtten[ni]
            if (nSky > _skyGrid[ni]) skyRelax(ni, nSky)
          }
        }
        if (z > 0) {
          const ni = cur - SKY_W
          if (_skyOpaque[ni] === 0) {
            const nSky = lvl - 1 - _skyAtten[ni]
            if (nSky > _skyGrid[ni]) skyRelax(ni, nSky)
          }
        }
        if (y > 0 && lvl < 15) {
          const ni = cur - SKY_LAYER
          if (_skyOpaque[ni] === 0) {
            const nSky = lvl - 1 - _skyAtten[ni]
            if (nSky > _skyGrid[ni]) skyRelax(ni, nSky)
          }
        }
        if (y < skyTop && lvl < 15) {
          const ni = cur + SKY_LAYER
          if (_skyOpaque[ni] === 0) {
            const nSky = lvl - 1 - _skyAtten[ni]
            if (nSky > _skyGrid[ni]) skyRelax(ni, nSky)
          }
        }
      }
    }
  }

  let skyLightLocal = null
  const reusableSky =
    prevLc?.skyLightLocal &&
    prevLc.skyLightLocal !== EMPTY_SKY_LIGHT &&
    prevLc.skyLightLocal.length >= localAlloc
      ? prevLc.skyLightLocal
      : null
  let skyCleared = false
  let hasSkyLight = false
  const skyPadOff = SKY_PAD - 1
  const skyCopyStartY = anySkyBelowTop ? 0 : skyTop
  for (let ly = skyCopyStartY; ly <= skyTop; ly++) {
    const srcYOff = ly * SKY_LAYER
    const dstYOff = ly * layerStride
    for (let z = 0; z < LD; z++) {
      const srcZOff = srcYOff + (z + skyPadOff) * SKY_W + skyPadOff
      const dstZOff = dstYOff + z * LW
      for (let x = 0; x < LW; x++) {
        const sv = _skyGrid[srcZOff + x]
        if (sv > 0) {
          if (!skyLightLocal) {
            if (reusableSky) {
              if (!skyCleared) {
                const prevSkyEnd = typeof prevLc._skyFillEnd === 'number' ? Math.min(reusableSky.length, prevLc._skyFillEnd) : reusableSky.length
                reusableSky.fill(0, 0, Math.min(reusableSky.length, Math.max(localFillEnd, prevSkyEnd)))
                skyCleared = true
              }
              skyLightLocal = reusableSky
            } else {
              skyLightLocal = new Uint8Array(localAlloc)
            }
          }
          skyLightLocal[dstZOff + x] = sv
          hasSkyLight = true
        }
      }
    }
  }

  if (fillMeshScratch) {
    _meshScratchChunk = chunk
    _meshScratchGen = chunk._scratchGen || 0
    _meshScratchHasPipes = hasAdjacentPipes
  } else if (_meshScratchChunk === chunk) {
    _meshScratchChunk = null
    _meshScratchGen = -1
  }

  let staticR = null
  let staticG = null
  let staticB = null
  let flashStaticR = null
  let flashStaticG = null
  let flashStaticB = null
  let staticMaxFill = 0
  let flashStaticMaxFill = 0
  const reusableStaticR = prevLc?.hasStatic && prevLc.staticR !== EMPTY_LOCAL_LIGHT && prevLc.staticR.length >= localAlloc ? prevLc.staticR : null
  const reusableStaticG = prevLc?.hasStatic && prevLc.staticG !== EMPTY_LOCAL_LIGHT && prevLc.staticG.length >= localAlloc ? prevLc.staticG : null
  const reusableStaticB = prevLc?.hasStatic && prevLc.staticB !== EMPTY_LOCAL_LIGHT && prevLc.staticB.length >= localAlloc ? prevLc.staticB : null
  const reusableFlashStaticR = prevLc?.hasFlashStatic && prevLc.flashStaticR !== EMPTY_LOCAL_LIGHT && prevLc.flashStaticR.length >= localAlloc ? prevLc.flashStaticR : null
  const reusableFlashStaticG = prevLc?.hasFlashStatic && prevLc.flashStaticG !== EMPTY_LOCAL_LIGHT && prevLc.flashStaticG.length >= localAlloc ? prevLc.flashStaticG : null
  const reusableFlashStaticB = prevLc?.hasFlashStatic && prevLc.flashStaticB !== EMPTY_LOCAL_LIGHT && prevLc.flashStaticB.length >= localAlloc ? prevLc.flashStaticB : null
  const prevStaticFill = prevLc && typeof prevLc._staticFillEnd === 'number' ? prevLc._staticFillEnd : LOCAL_SIZE
  const prevFlashStaticFill = prevLc && typeof prevLc._flashStaticFillEnd === 'number' ? prevLc._flashStaticFillEnd : LOCAL_SIZE
  const flashers = []
  const usedFlashScratch = []
  const activeLights = []

  const centerX = baseX + CHUNK_WIDTH * 0.5
  const centerZ = baseZ + CHUNK_DEPTH * 0.5
  const searchRadius = Math.max(CHUNK_WIDTH, CHUNK_DEPTH) * 0.5 + FIELD_R
  const rawLights = world.getLightsNear(centerX, centerZ, searchRadius, _rawLightsScratch)

  const isFranticDim = Registry.isFranticLightsDimension(world?.dimension)
  _flasherByAnchor.clear()

  for (let i = 0; i < rawLights.length; i++) {
    const l = rawLights[i]
    if (
      l.bx < minLocalX - FIELD_R ||
      l.bx > maxLocalX + FIELD_R ||
      l.bz < minLocalZ - FIELD_R ||
      l.bz > maxLocalZ + FIELD_R ||
      l.by < 0 ||
      l.by >= CHUNK_HEIGHT
    ) {
      continue
    }

    const level = typeof l.level === 'number' ? l.level : 1.0
    if (level <= 0.001) continue

    let phase = -1.0
    let anchorKey = 0
    if (l.flashing) {
      const anchor = getConnectedFlashingAnchor(world, l.bx, l.by, l.bz, l.id)
      phase = anchor.phase
      anchorKey = anchor.key
    }
    // Skip permanently dead fixtures in standard dimensions (Run dimension flashes all lights frantically)
    if (!isFranticDim && phase >= 0.0 && phase < 0.62) continue

    const field = getOrBuildLightField(world, l.bx, l.by, l.bz)
    const xStart = Math.max(minLocalX, field.minX)
    const xEnd = Math.min(maxLocalX, field.maxX)
    const yStart = Math.max(0, field.minY)
    const yEnd = Math.min(skyTop, field.maxY)
    const zStart = Math.max(minLocalZ, field.minZ)
    const zEnd = Math.min(maxLocalZ, field.maxZ)
    if (xStart > xEnd || yStart > yEnd || zStart > zEnd) continue

    const color = l.color || [1.0, 1.0, 1.0]
    const isDynamicFlasher = isFranticDim ? (phase >= 0.0) : (phase >= 0.77)
    const shutsOff = isDynamicFlasher || Boolean(l.flashing || l.lightsOutOff)
    const fWeights = field.weights
    const fMinX = field.minX
    const fMinY = field.minY
    const fMinZ = field.minZ
    const fW = field.wW
    const fLayer = field.wLayer
    const scale = level / 255
    const cR = color[0], cG = color[1], cB = color[2]
    let targetR = shutsOff ? flashStaticR : staticR
    let targetG = shutsOff ? flashStaticG : staticG
    let targetB = shutsOff ? flashStaticB : staticB
    const existingFlasher = isDynamicFlasher ? _flasherByAnchor.get(anchorKey) : null
    let flashArr = existingFlasher ? existingFlasher.weights : null
    let touchesChunk = false

    let fMinLx = 99, fMaxLx = -99
    let fMinLy = 99, fMaxLy = -99
    let fMinLz = 99, fMaxLz = -99

    for (let ly = yStart; ly <= yEnd; ly++) {
      const srcYOff = (ly - fMinY) * fLayer
      const dstYOff = ly * LW * LD
      for (let wz = zStart; wz <= zEnd; wz++) {
        const lz = wz - baseZ
        const srcZOff = srcYOff + (wz - fMinZ) * fW
        const dstZOff = dstYOff + (wz - minLocalZ) * LW
        for (let wx = xStart; wx <= xEnd; wx++) {
          const wByte = fWeights[srcZOff + (wx - fMinX)]
          if (wByte === 0) continue
          touchesChunk = true
          const cIdx = dstZOff + (wx - minLocalX)
          const contrib = wByte * scale > 1.0 ? 1.0 : wByte * scale
          if (isDynamicFlasher) {
            if (!flashArr) {
              let scratch = _flashScratchPool.length > 0 ? _flashScratchPool.pop() : new Float32Array(LOCAL_SIZE)
              if (scratch.length !== LOCAL_SIZE) scratch = new Float32Array(LOCAL_SIZE)
              else scratch.fill(0, 0, Math.min(LOCAL_SIZE, (Math.min(LH - 1, yEnd) + 1) * layerStride))
              flashArr = scratch
              usedFlashScratch.push(scratch)
            }
            const prevW = flashArr[cIdx]
            flashArr[cIdx] = prevW <= 0 ? contrib : Math.min(1.0, 1.0 - (1.0 - prevW) * (1.0 - contrib))
            const lx = wx - baseX
            if (lx < fMinLx) fMinLx = lx
            if (lx > fMaxLx) fMaxLx = lx
            if (ly < fMinLy) fMinLy = ly
            if (ly > fMaxLy) fMaxLy = ly
            if (lz < fMinLz) fMinLz = lz
            if (lz > fMaxLz) fMaxLz = lz
          } else {
            if (!targetR) {
              if (shutsOff) {
                if (reusableFlashStaticR && reusableFlashStaticG && reusableFlashStaticB) {
                  const clrLen = Math.min(reusableFlashStaticR.length, prevFlashStaticFill)
                  reusableFlashStaticR.fill(0, 0, clrLen)
                  reusableFlashStaticG.fill(0, 0, clrLen)
                  reusableFlashStaticB.fill(0, 0, clrLen)
                  flashStaticR = reusableFlashStaticR
                  flashStaticG = reusableFlashStaticG
                  flashStaticB = reusableFlashStaticB
                } else {
                  flashStaticR = new Float32Array(localAlloc)
                  flashStaticG = new Float32Array(localAlloc)
                  flashStaticB = new Float32Array(localAlloc)
                }
                targetR = flashStaticR
                targetG = flashStaticG
                targetB = flashStaticB
              } else {
                if (reusableStaticR && reusableStaticG && reusableStaticB) {
                  const clrLen = Math.min(reusableStaticR.length, prevStaticFill)
                  reusableStaticR.fill(0, 0, clrLen)
                  reusableStaticG.fill(0, 0, clrLen)
                  reusableStaticB.fill(0, 0, clrLen)
                  staticR = reusableStaticR
                  staticG = reusableStaticG
                  staticB = reusableStaticB
                } else {
                  staticR = new Float32Array(localAlloc)
                  staticG = new Float32Array(localAlloc)
                  staticB = new Float32Array(localAlloc)
                }
                targetR = staticR
                targetG = staticG
                targetB = staticB
              }
            }
            const nextFill = (ly + 1) * layerStride
            if (shutsOff) {
              if (nextFill > flashStaticMaxFill) flashStaticMaxFill = nextFill
            } else if (nextFill > staticMaxFill) {
              staticMaxFill = nextFill
            }
            const lr = contrib * cR > 1.0 ? 1.0 : contrib * cR
            const lg = contrib * cG > 1.0 ? 1.0 : contrib * cG
            const lb = contrib * cB > 1.0 ? 1.0 : contrib * cB
            const pr = targetR[cIdx]
            const pg = targetG[cIdx]
            const pb = targetB[cIdx]
            targetR[cIdx] = pr === 0 ? lr : 1.0 - (1.0 - pr) * (1.0 - lr)
            targetG[cIdx] = pg === 0 ? lg : 1.0 - (1.0 - pg) * (1.0 - lg)
            targetB[cIdx] = pb === 0 ? lb : 1.0 - (1.0 - pb) * (1.0 - lb)
          }
        }
      }
    }

    if (touchesChunk) {
      activeLights.push({
        x: l.x,
        y: l.y,
        z: l.z,
        phase,
        color,
        level,
        flashing: Boolean(l.flashing),
        lightsOutOff: shutsOff,
      })
      if (isDynamicFlasher) {
        if (!existingFlasher) {
          const entry = {
            x: l.x, y: l.y, z: l.z,
            phase, color, level,
            weights: flashArr,
            minLx: fMinLx, maxLx: fMaxLx,
            minLy: fMinLy, maxLy: fMaxLy,
            minLz: fMinLz, maxLz: fMaxLz,
          }
          flashers.push(entry)
          _flasherByAnchor.set(anchorKey, entry)
        } else {
          if (fMinLx < existingFlasher.minLx) existingFlasher.minLx = fMinLx
          if (fMaxLx > existingFlasher.maxLx) existingFlasher.maxLx = fMaxLx
          if (fMinLy < existingFlasher.minLy) existingFlasher.minLy = fMinLy
          if (fMaxLy > existingFlasher.maxLy) existingFlasher.maxLy = fMaxLy
          if (fMinLz < existingFlasher.minLz) existingFlasher.minLz = fMinLz
          if (fMaxLz > existingFlasher.maxLz) existingFlasher.maxLz = fMaxLz
        }
      }
    }
  }
  _flasherByAnchor.clear()

  // Compact each dynamic flasher's scratch weights to [0..maxLy] and clear/return scratch buffers to the pool
  let maxFlashFill = 0
  for (let i = 0; i < flashers.length; i++) {
    const f = flashers[i]
    const scratch = f.weights
    const needed = Math.min(LOCAL_SIZE, Math.max(layerStride, (Math.max(0, f.maxLy) + 1) * layerStride))
    if (needed > maxFlashFill) maxFlashFill = needed
    const compact = new Float32Array(needed)
    compact.set(scratch.subarray(0, needed))
    f.weights = compact
  }
  const clearEnd = Math.min(LOCAL_SIZE, Math.max(localFillEnd, maxFlashFill))
  for (let i = 0; i < usedFlashScratch.length; i++) {
    const scratch = usedFlashScratch[i]
    scratch.fill(0, 0, clearEnd)
    _flashScratchPool.push(scratch)
  }

  chunk.lightCache = {
    baseX,
    baseZ,
    opaqueLocal,
    lightBlockLocal,
    hasSkyLight,
    skyMaxY: skyTop,
    regionMaxY,
    skyLightLocal: skyLightLocal || EMPTY_SKY_LIGHT,
    hasAdjacentPipes,
    hasStatic: Boolean(staticR),
    hasFlashStatic: Boolean(flashStaticR),
    staticR: staticR || EMPTY_LOCAL_LIGHT,
    staticG: staticG || EMPTY_LOCAL_LIGHT,
    staticB: staticB || EMPTY_LOCAL_LIGHT,
    flashStaticR: flashStaticR || EMPTY_LOCAL_LIGHT,
    flashStaticG: flashStaticG || EMPTY_LOCAL_LIGHT,
    flashStaticB: flashStaticB || EMPTY_LOCAL_LIGHT,
    flashers,
    activeLights,
    _fillEnd: localFillEnd,
    _skyFillEnd: hasSkyLight ? localFillEnd : 0,
    _staticFillEnd: staticMaxFill,
    _flashStaticFillEnd: flashStaticMaxFill,
    _flashCacheTime: NaN,
    _flashCacheLightsOut: false,
    _flashCacheFrantic: false,
    _flashCacheArr: null,
  }
  return chunk.lightCache
}

export function hydrateWorkerLightCache(raw) {
  if (!raw) return null
  ensureMesherDimensions()
  return {
    baseX: raw.baseX,
    baseZ: raw.baseZ,
    opaqueLocal: raw.opaqueLocal || EMPTY_SKY_LIGHT,
    lightBlockLocal: raw.lightBlockLocal || raw.opaqueLocal || EMPTY_SKY_LIGHT,
    hasSkyLight: Boolean(raw.hasSkyLight),
    skyMaxY: raw.skyMaxY,
    regionMaxY: raw.regionMaxY,
    skyLightLocal: raw.hasSkyLight && raw.skyLightLocal ? raw.skyLightLocal : EMPTY_SKY_LIGHT,
    hasAdjacentPipes: Boolean(raw.hasAdjacentPipes),
    hasStatic: Boolean(raw.hasStatic),
    hasFlashStatic: Boolean(raw.hasFlashStatic),
    staticR: raw.hasStatic && raw.staticR ? raw.staticR : EMPTY_LOCAL_LIGHT,
    staticG: raw.hasStatic && raw.staticG ? raw.staticG : EMPTY_LOCAL_LIGHT,
    staticB: raw.hasStatic && raw.staticB ? raw.staticB : EMPTY_LOCAL_LIGHT,
    flashStaticR: raw.hasFlashStatic && raw.flashStaticR ? raw.flashStaticR : EMPTY_LOCAL_LIGHT,
    flashStaticG: raw.hasFlashStatic && raw.flashStaticG ? raw.flashStaticG : EMPTY_LOCAL_LIGHT,
    flashStaticB: raw.hasFlashStatic && raw.flashStaticB ? raw.flashStaticB : EMPTY_LOCAL_LIGHT,
    flashers: Array.isArray(raw.flashers) ? raw.flashers : [],
    activeLights: Array.isArray(raw.activeLights) ? raw.activeLights : [],
    _fillEnd: raw._fillEnd ?? 0,
    _skyFillEnd: raw._skyFillEnd ?? 0,
    _staticFillEnd: raw._staticFillEnd ?? 0,
    _flashStaticFillEnd: raw._flashStaticFillEnd ?? 0,
    _flashCacheTime: NaN,
    _flashCacheLightsOut: false,
    _flashCacheFrantic: false,
    _flashCacheArr: null,
  }
}

function getChunkFlashStates(lc, time, isLightsOut, isFranticDim) {
  const flashers = lc.flashers
  const fLen = flashers.length
  if (fLen === 0) return _flashStates
  if (
    lc._flashCacheArr &&
    lc._flashCacheTime === time &&
    lc._flashCacheLightsOut === isLightsOut &&
    lc._flashCacheFrantic === isFranticDim
  ) {
    return lc._flashCacheArr
  }
  let arr = lc._flashCacheArr
  if (!arr || arr.length < fLen) {
    arr = new Float32Array(fLen)
    lc._flashCacheArr = arr
  }
  if (isLightsOut) {
    arr.fill(0, 0, fLen)
  } else {
    for (let i = 0; i < fLen; i++) {
      arr[i] = computeFlashState(flashers[i].phase, time, isFranticDim)
    }
  }
  lc._flashCacheTime = time
  lc._flashCacheLightsOut = isLightsOut
  lc._flashCacheFrantic = isFranticDim
  return arr
}

function sampleLightCacheScalar(world, lc, sx, sy, sz, flashStates, time = 0, isFranticDim = false) {
  const fx = sx - 0.5
  const fy = Math.max(0.0, Math.min(CHUNK_HEIGHT - 1.001, sy - 0.5))
  const fz = sz - 0.5

  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const z0 = Math.floor(fz)
  const tx = fx - x0
  const ty = fy - y0
  const tz = fz - z0

  let rSum = 0
  let gSum = 0
  let bSum = 0
  let nfRSum = 0
  let nfGSum = 0
  let nfBSum = 0
  let wSum = 0

  const wormAtten = _dynamicBlackoutCount > 0 ? sampleDynamicBlackoutFactor(sx, sy, sz) : 1.0
  const isLightsOut = Boolean(world?.lightsOutActive) || wormAtten <= 0.08
  const flashers = lc.flashers
  const fLen = isLightsOut ? 0 : flashers.length
  let activeFlashCount = 0
  if (fLen > 0) {
    if (_fAccum.length < fLen) _fAccum = new Float32Array(fLen * 2)
    if (_evalFlasherIndices.length < fLen) _evalFlasherIndices = new Int32Array(fLen * 2)
    const lx0 = x0 - lc.baseX
    const lz0 = z0 - lc.baseZ
    const lx1 = lx0 + 1
    const ly1 = Math.min(CHUNK_HEIGHT - 1, y0 + 1)
    const lz1 = lz0 + 1
    for (let fi = 0; fi < fLen; fi++) {
      if (flashStates[fi] <= 0.01) continue
      const f = flashers[fi]
      if (lx1 < f.minLx || lx0 > f.maxLx || ly1 < f.minLy || y0 > f.maxLy || lz1 < f.minLz || lz0 > f.maxLz) {
        continue
      }
      _fAccum[fi] = 0
      _evalFlasherIndices[activeFlashCount++] = fi
    }
  }

  for (let oy = 0; oy <= 1; oy++) {
    const wy = oy ? ty : 1 - ty
    if (wy <= 0) continue
    const ly = Math.min(CHUNK_HEIGHT - 1, Math.max(0, y0 + oy))
    for (let oz = 0; oz <= 1; oz++) {
      const wzWt = wy * (oz ? tz : 1 - tz)
      if (wzWt <= 0) continue
      const wz = z0 + oz
      const lz = wz - lc.baseZ
      for (let ox = 0; ox <= 1; ox++) {
        const wt = wzWt * (ox ? tx : 1 - tx)
        if (wt <= 0) continue
        const wx = x0 + ox
        const lx = wx - lc.baseX

        let cIdx = -1
        let activeLc = lc
        let nlx = lx
        let nlz = lz
        if (lx >= -1 && lx <= CHUNK_WIDTH && lz >= -1 && lz <= CHUNK_DEPTH) {
          cIdx = localIndex(lx, ly, lz)
          if (cIdx < lc.lightBlockLocal.length && lc.lightBlockLocal[cIdx] !== 0) continue
        } else {
          const nChunk = world.getChunk(wx >> 4, wz >> 4)
          if (!nChunk) continue
          activeLc = getReadyLightCache(nChunk)
          if (!activeLc) continue
          nlx = wx - activeLc.baseX
          nlz = wz - activeLc.baseZ
          cIdx = localIndex(nlx, ly, nlz)
          if (cIdx < activeLc.lightBlockLocal.length && activeLc.lightBlockLocal[cIdx] !== 0) continue
        }

        wSum += wt
        const hasSt = activeLc.hasStatic && cIdx < activeLc.staticR.length
        const hasFSt = !isLightsOut && activeLc.hasFlashStatic && cIdx < activeLc.flashStaticR.length
        if (hasSt || hasFSt) {
          if (!hasFSt) {
            rSum += activeLc.staticR[cIdx] * wt
            gSum += activeLc.staticG[cIdx] * wt
            bSum += activeLc.staticB[cIdx] * wt
          } else if (!hasSt) {
            rSum += activeLc.flashStaticR[cIdx] * wt
            gSum += activeLc.flashStaticG[cIdx] * wt
            bSum += activeLc.flashStaticB[cIdx] * wt
          } else {
            rSum += (1.0 - (1.0 - activeLc.staticR[cIdx]) * (1.0 - activeLc.flashStaticR[cIdx])) * wt
            gSum += (1.0 - (1.0 - activeLc.staticG[cIdx]) * (1.0 - activeLc.flashStaticG[cIdx])) * wt
            bSum += (1.0 - (1.0 - activeLc.staticB[cIdx]) * (1.0 - activeLc.flashStaticB[cIdx])) * wt
          }
        }

        if (activeLc === lc) {
          if (activeFlashCount > 0) {
            for (let k = 0; k < activeFlashCount; k++) {
              const fi = _evalFlasherIndices[k]
              const fwArr = flashers[fi].weights
              if (cIdx < fwArr.length) _fAccum[fi] += fwArr[cIdx] * wt
            }
          }
        } else if (!isLightsOut && activeLc.flashers.length > 0) {
          const nFlashers = activeLc.flashers
          const nFLen = nFlashers.length
          const nStates = getChunkFlashStates(activeLc, time, false, isFranticDim)
          let nr = 0
          let ng = 0
          let nb = 0
          for (let nfi = 0; nfi < nFLen; nfi++) {
            const ns = nStates[nfi]
            if (ns <= 0.01) continue
            const nf = nFlashers[nfi]
            if (nlx < nf.minLx || nlx > nf.maxLx || ly < nf.minLy || ly > nf.maxLy || nlz < nf.minLz || nlz > nf.maxLz) {
              continue
            }
            const nfwArr = nf.weights
            if (cIdx >= nfwArr.length) continue
            const nfw = nfwArr[cIdx] * ns
            if (nfw <= 0.002) continue
            const nfc = nf.color
            nr = 1.0 - (1.0 - nr) * (1.0 - nfw * nfc[0])
            ng = 1.0 - (1.0 - ng) * (1.0 - nfw * nfc[1])
            nb = 1.0 - (1.0 - nb) * (1.0 - nfw * nfc[2])
          }
          if (nr > 0 || ng > 0 || nb > 0) {
            nfRSum += nr * wt
            nfGSum += ng * wt
            nfBSum += nb * wt
          }
        }
      }
    }
  }

  _sWSum = wSum
  if (wSum <= 1e-6) {
    _sR = 0; _sG = 0; _sB = 0; _sLevel = 0
    return 0
  }

  const invWSum = 1.0 / wSum
  let r = rSum * invWSum
  let g = gSum * invWSum
  let b = bSum * invWSum

  if (activeFlashCount > 0) {
    for (let k = 0; k < activeFlashCount; k++) {
      const fi = _evalFlasherIndices[k]
      const fw = (_fAccum[fi] * invWSum) * flashStates[fi]
      if (fw <= 0.002) continue
      const fc = flashers[fi].color
      r = 1.0 - (1.0 - r) * (1.0 - fw * fc[0])
      g = 1.0 - (1.0 - g) * (1.0 - fw * fc[1])
      b = 1.0 - (1.0 - b) * (1.0 - fw * fc[2])
    }
  }

  if (nfRSum > 0 || nfGSum > 0 || nfBSum > 0) {
    r = 1.0 - (1.0 - r) * (1.0 - nfRSum * invWSum)
    g = 1.0 - (1.0 - g) * (1.0 - nfGSum * invWSum)
    b = 1.0 - (1.0 - b) * (1.0 - nfBSum * invWSum)
  }

  if (wormAtten < 1.0) {
    const dim = 0.18 + wormAtten * 0.82
    r *= dim
    g *= dim
    b *= dim
  }

  _sR = r
  _sG = g
  _sB = b
  _sLevel = Math.max(r, g, b)
  return _sLevel
}

// Zero-allocation CPU light color evaluator for renderers & mobs
export function evaluateWorldLightInto(world, x, y, z, time = 0, outColor = [0, 0, 0]) {
  outColor[0] = 0
  outColor[1] = 0
  outColor[2] = 0
  if (!world || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return 0
  const chunk = world.getChunk(Math.floor(x) >> 4, Math.floor(z) >> 4)
  if (!chunk) return 0

  const lc = getReadyLightCache(chunk)
  if (!lc) return 0
  const isLightsOut = Boolean(world?.lightsOutActive)
  if (!lc.hasStatic && (isLightsOut || (!lc.hasFlashStatic && lc.flashers.length === 0))) {
    const rlx = x - lc.baseX
    const rlz = z - lc.baseZ
    if (rlx >= 1.5 && rlx <= CHUNK_WIDTH - 1.5 && rlz >= 1.5 && rlz <= CHUNK_DEPTH - 1.5) {
      return 0
    }
  }

  const isFranticDim = Registry.isFranticLightsDimension(world?.dimension)
  const flashStates = getChunkFlashStates(lc, time, isLightsOut, isFranticDim)

  const maxSy = CHUNK_HEIGHT - 1.5
  let sy = Math.max(0.5, Math.min(maxSy, y + 1.0))
  let bestLevel = sampleLightCacheScalar(world, lc, x, sy, z, flashStates, time, isFranticDim)
  let bestR = _sR
  let bestG = _sG
  let bestB = _sB

  // Multi-height fallback only when primary point is occluded or dark (short/tall/doorway/slab entities)
  if (_sWSum <= 1e-6 || bestLevel <= 0.005) {
    const syLow = Math.max(0.5, Math.min(maxSy, y + 0.45))
    const lLow = sampleLightCacheScalar(world, lc, x, syLow, z, flashStates, time, isFranticDim)
    if (lLow > bestLevel) {
      bestLevel = lLow; bestR = _sR; bestG = _sG; bestB = _sB
    }
    if (_sWSum <= 1e-6 || bestLevel <= 0.005) {
      const syHigh = Math.max(0.5, Math.min(maxSy, y + 1.45))
      const lHigh = sampleLightCacheScalar(world, lc, x, syHigh, z, flashStates, time, isFranticDim)
      if (lHigh > bestLevel) {
        bestLevel = lHigh; bestR = _sR; bestG = _sG; bestB = _sB
      }
    }
  }

  if (bestLevel <= 0.005) return 0
  outColor[0] = bestR
  outColor[1] = bestG
  outColor[2] = bestB
  return bestLevel
}

// Zero-allocation CPU sky light evaluator (0..1) matching chunk vertex sky illumination
export function evaluateWorldSkyLightAt(world, x, y, z) {
  if (!world || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return 0
  if (y >= CHUNK_HEIGHT) return 1.0
  if (y < 0) return 0
  const chunk = world.getChunk(Math.floor(x) >> 4, Math.floor(z) >> 4)
  if (!chunk) return 0
  const lc = getReadyLightCache(chunk)
  if (!lc) return 0
  if (typeof lc.skyMaxY === 'number' && y >= lc.skyMaxY + 1) return 1.0
  if (!lc.hasSkyLight) return 0

  const fx = x - 0.5
  const fz = z - 0.5
  const x0 = Math.floor(fx)
  const z0 = Math.floor(fz)
  const tx = fx - x0
  const tz = fz - z0

  let sy = Math.max(0.5, Math.min(CHUNK_HEIGHT - 1.001, y + 0.75))
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt === 1) {
      sy = Math.max(0.5, Math.min(CHUNK_HEIGHT - 1.001, y + 1.35))
    }
    const fy = Math.max(0.0, Math.min(CHUNK_HEIGHT - 1.001, sy - 0.5))
    const y0 = Math.floor(fy)
    const ty = fy - y0

    let skySum = 0
    let wSum = 0
    for (let oy = 0; oy <= 1; oy++) {
      const wy = oy ? ty : 1.0 - ty
      if (wy <= 0) continue
      const ly = Math.min(CHUNK_HEIGHT - 1, Math.max(0, y0 + oy))
      for (let oz = 0; oz <= 1; oz++) {
        const wzWt = wy * (oz ? tz : 1.0 - tz)
        if (wzWt <= 0) continue
        const wz = z0 + oz
        const lz = wz - lc.baseZ
        for (let ox = 0; ox <= 1; ox++) {
          const wt = wzWt * (ox ? tx : 1.0 - tx)
          if (wt <= 0) continue
          const wx = x0 + ox
          const lx = wx - lc.baseX
          let cIdx = -1
          let activeLc = lc
          if (lx >= -1 && lx <= CHUNK_WIDTH && lz >= -1 && lz <= CHUNK_DEPTH) {
            cIdx = localIndex(lx, ly, lz)
            if (cIdx < lc.lightBlockLocal.length && lc.lightBlockLocal[cIdx] !== 0) continue
          } else {
            const nChunk = world.getChunk(wx >> 4, wz >> 4)
            if (!nChunk) continue
            activeLc = getReadyLightCache(nChunk)
            if (!activeLc) continue
            cIdx = localIndex(wx - activeLc.baseX, ly, wz - activeLc.baseZ)
            if (cIdx < activeLc.lightBlockLocal.length && activeLc.lightBlockLocal[cIdx] !== 0) continue
          }
          wSum += wt
          const skyArr = activeLc.skyLightLocal
          skySum += ((typeof activeLc.skyMaxY === 'number' && ly > activeLc.skyMaxY) || cIdx >= skyArr.length ? 15 : skyArr[cIdx]) * wt
        }
      }
    }
    if (wSum > 1e-6) {
      return Math.max(0.0, Math.min(1.0, (skySum / wSum) / 15.0))
    }
  }
  const ix = Math.floor(x) - lc.baseX
  const iy = Math.max(0, Math.min(CHUNK_HEIGHT - 1, Math.floor(Math.max(0.5, Math.min(CHUNK_HEIGHT - 1.001, y + 0.75)))))
  const iz = Math.floor(z) - lc.baseZ
  if (ix >= -1 && ix <= CHUNK_WIDTH && iz >= -1 && iz <= CHUNK_DEPTH) {
    if (typeof lc.skyMaxY === 'number' && iy > lc.skyMaxY) return 1.0
    const sIdx = localIndex(ix, iy, iz)
    return sIdx < lc.skyLightLocal.length ? lc.skyLightLocal[sIdx] / 15.0 : 1.0
  }
  return 0
}

// Zero-allocation single-voxel light cache sampler matching buildChunkMesh() model block lighting
export function evaluateBlockLightCell(world, bx, by, bz, out = {}) {
  out.lc = null
  out.sr = 0
  out.sg = 0
  out.sb = 0
  out.fsr = 0
  out.fsg = 0
  out.fsb = 0
  out.sky = 0
  out.w0 = 0
  out.p0 = -2.0
  out.r0 = 1.0
  out.g0 = 1.0
  out.b0 = 1.0
  out.w1 = 0
  out.p1 = -2.0
  out.r1 = 1.0
  out.g1 = 1.0
  out.b1 = 1.0
  out.opNx = 0
  out.opPx = 0
  out.opNy = 0
  out.opPy = 0
  out.opNz = 0
  out.opPz = 0
  if (!world || !Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) return false

  const ix = Math.floor(bx)
  const iy = Math.floor(by)
  const iz = Math.floor(bz)
  if (iy < 0 || iy >= CHUNK_HEIGHT) return false

  const chunk = world.getChunk(ix >> 4, iz >> 4)
  if (!chunk) return false

  const lc = getReadyLightCache(chunk)
  if (!lc) return false
  const lx = ix - chunk.cx * CHUNK_WIDTH
  const lz = iz - chunk.cz * CHUNK_DEPTH
  const selfIdx = localIndex(lx, iy, lz)

  out.lc = lc
  if (lc.hasStatic && selfIdx < lc.staticR.length) {
    out.sr = lc.staticR[selfIdx]
    out.sg = lc.staticG[selfIdx]
    out.sb = lc.staticB[selfIdx]
  }
  if (lc.hasFlashStatic && selfIdx < lc.flashStaticR.length) {
    out.fsr = lc.flashStaticR[selfIdx]
    out.fsg = lc.flashStaticG[selfIdx]
    out.fsb = lc.flashStaticB[selfIdx]
  }
  out.sky = lc.hasSkyLight ? (selfIdx < lc.skyLightLocal.length ? lc.skyLightLocal[selfIdx] / 15.0 : 1.0) : 0
  out.opNx = isLocalOpaqueSafe(lc, lx - 1, iy, lz)
  out.opPx = isLocalOpaqueSafe(lc, lx + 1, iy, lz)
  out.opNy = isLocalOpaqueSafe(lc, lx, iy - 1, lz)
  out.opPy = isLocalOpaqueSafe(lc, lx, iy + 1, lz)
  out.opNz = isLocalOpaqueSafe(lc, lx, iy, lz - 1)
  out.opPz = isLocalOpaqueSafe(lc, lx, iy, lz + 1)

  const top = pickTop2Flashers(lc.flashers, lc.flashers.length, selfIdx, _flashOut, lx, iy, lz)
  out.w0 = top.w0
  out.p0 = top.p0
  out.r0 = top.r0
  out.g0 = top.g0
  out.b0 = top.b0
  out.w1 = top.w1
  out.p1 = top.p1
  out.r1 = top.r1
  out.g1 = top.g1
  out.b1 = top.b1
  return true
}

// CPU light evaluator for mobs & spawning — samples the exact same occluded voxel lighting
export function evaluateWorldLightAt(world, x, y, z, time, needGradient = true) {
  const chunk = world.getChunk(Math.floor(x) >> 4, Math.floor(z) >> 4)
  if (!chunk) {
    return { level: 0, color: [0, 0, 0], brightestPos: null, fleeDir: null }
  }

  const lc = getReadyLightCache(chunk)
  if (!lc) {
    return { level: 0, color: [0, 0, 0], brightestPos: null, fleeDir: null }
  }
  const isLightsOut = Boolean(world?.lightsOutActive)
  if (!lc.hasStatic && (isLightsOut || (!lc.hasFlashStatic && lc.flashers.length === 0))) {
    const rlx = x - lc.baseX
    const rlz = z - lc.baseZ
    if (rlx >= 1.5 && rlx <= CHUNK_WIDTH - 1.5 && rlz >= 1.5 && rlz <= CHUNK_DEPTH - 1.5) {
      return { level: 0, color: [0, 0, 0], brightestPos: null, fleeDir: null }
    }
  }

  const maxSy = CHUNK_HEIGHT - 1.5
  let sy = Math.max(0.5, Math.min(maxSy, y + 1.0))
  const isFranticDim = Registry.isFranticLightsDimension(world?.dimension)
  const flashStates = getChunkFlashStates(lc, time, isLightsOut, isFranticDim)

  let cLevel = sampleLightCacheScalar(world, lc, x, sy, z, flashStates, time, isFranticDim)
  let cr = _sR
  let cg = _sG
  let cb = _sB

  if (_sWSum <= 1e-6 || cLevel <= 0.005) {
    const syLow = Math.max(0.5, Math.min(maxSy, y + 0.45))
    const lLow = sampleLightCacheScalar(world, lc, x, syLow, z, flashStates, time, isFranticDim)
    if (lLow > cLevel) {
      cLevel = lLow; cr = _sR; cg = _sG; cb = _sB; sy = syLow
    }
    if (_sWSum <= 1e-6 || cLevel <= 0.005) {
      const syHigh = Math.max(0.5, Math.min(maxSy, y + 1.45))
      const lHigh = sampleLightCacheScalar(world, lc, x, syHigh, z, flashStates, time, isFranticDim)
      if (lHigh > cLevel) {
        cLevel = lHigh; cr = _sR; cg = _sG; cb = _sB; sy = syHigh
      }
    }
  }

  if (cLevel <= 0.005) {
    return { level: 0, color: [0, 0, 0], brightestPos: null, fleeDir: null }
  }

  if (!needGradient) {
    return {
      level: cLevel,
      color: [cr, cg, cb],
      brightestPos: null,
      fleeDir: null,
    }
  }

  // Compute local light gradient so mobs flee out of doorways/openings rather than into walls
  const lxP = sampleLightCacheScalar(world, lc, x + 0.75, sy, z, flashStates, time, isFranticDim)
  const lxN = sampleLightCacheScalar(world, lc, x - 0.75, sy, z, flashStates, time, isFranticDim)
  const lzP = sampleLightCacheScalar(world, lc, x, sy, z + 0.75, flashStates, time, isFranticDim)
  const lzN = sampleLightCacheScalar(world, lc, x, sy, z - 0.75, flashStates, time, isFranticDim)

  let fleeDir = null
  const gx = lxN - lxP
  const gz = lzN - lzP
  const gLen = Math.hypot(gx, gz)
  if (gLen > 0.015) {
    fleeDir = [gx / gLen, gz / gLen]
  }

  let brightestPos = null
  let bestScore = 0
  const maxRadSq = LIGHT_RADIUS * LIGHT_RADIUS
  for (let i = 0; i < lc.activeLights.length; i++) {
    const l = lc.activeLights[i]
    if (isLightsOut && (l.flashing || l.lightsOutOff)) continue
    const dx = l.x - x
    const dyS = (l.y - sy) * 0.55
    const dz = l.z - z
    const d2 = dx * dx + dyS * dyS + dz * dz
    if (d2 >= maxRadSq) continue
    const flash = (isFranticDim ? l.phase >= 0.0 : l.phase >= 0.77) ? computeFlashState(l.phase, time, isFranticDim) : 1.0
    if (flash <= 0.01) continue
    const d = Math.sqrt(d2)
    const score = (1.0 - d / LIGHT_RADIUS) * flash * (l.level ?? 1.0)
    if (score > bestScore) {
      bestScore = score
      brightestPos = [l.x, l.y, l.z]
    }
  }

  return {
    level: cLevel,
    color: [cr, cg, cb],
    brightestPos,
    fleeDir,
  }
}

const FACES = [
  { // Top (+Y)
    dx: 0, dy: 1, dz: 0, key: 'top', shade: 1.0,
    corners: [
      { x: 0, y: 1, z: 0, u: 0, v: 0 },
      { x: 0, y: 1, z: 1, u: 0, v: 1 },
      { x: 1, y: 1, z: 1, u: 1, v: 1 },
      { x: 1, y: 1, z: 0, u: 1, v: 0 },
    ],
  },
  { // Bottom (-Y)
    dx: 0, dy: -1, dz: 0, key: 'bottom', shade: 0.80,
    corners: [
      { x: 0, y: 0, z: 0, u: 0, v: 1 },
      { x: 1, y: 0, z: 0, u: 1, v: 1 },
      { x: 1, y: 0, z: 1, u: 1, v: 0 },
      { x: 0, y: 0, z: 1, u: 0, v: 0 },
    ],
  },
  { // Front (+Z)
    dx: 0, dy: 0, dz: 1, key: 'side', shade: 0.94,
    corners: [
      { x: 0, y: 0, z: 1, u: 0, v: 1 },
      { x: 1, y: 0, z: 1, u: 1, v: 1 },
      { x: 1, y: 1, z: 1, u: 1, v: 0 },
      { x: 0, y: 1, z: 1, u: 0, v: 0 },
    ],
  },
  { // Back (-Z)
    dx: 0, dy: 0, dz: -1, key: 'side', shade: 0.88,
    corners: [
      { x: 1, y: 0, z: 0, u: 0, v: 1 },
      { x: 0, y: 0, z: 0, u: 1, v: 1 },
      { x: 0, y: 1, z: 0, u: 1, v: 0 },
      { x: 1, y: 1, z: 0, u: 0, v: 0 },
    ],
  },
  { // Right (+X)
    dx: 1, dy: 0, dz: 0, key: 'side', shade: 0.91,
    corners: [
      { x: 1, y: 0, z: 1, u: 0, v: 1 },
      { x: 1, y: 0, z: 0, u: 1, v: 1 },
      { x: 1, y: 1, z: 0, u: 1, v: 0 },
      { x: 1, y: 1, z: 1, u: 0, v: 0 },
    ],
  },
  { // Left (-X)
    dx: -1, dy: 0, dz: 0, key: 'side', shade: 0.85,
    corners: [
      { x: 0, y: 0, z: 0, u: 0, v: 1 },
      { x: 0, y: 0, z: 1, u: 1, v: 1 },
      { x: 0, y: 1, z: 1, u: 1, v: 0 },
      { x: 0, y: 1, z: 0, u: 0, v: 0 },
    ],
  },
]

// Per-face UV tangent vectors (+U right, +V down) for seamless 47-tile connected textures
const FACE_CTM_AXES = [
  { ux: 1, uy: 0, uz: 0, vx: 0, vy: 0, vz: 1 },   // Top (+Y)
  { ux: 1, uy: 0, uz: 0, vx: 0, vy: 0, vz: -1 },  // Bottom (-Y)
  { ux: 1, uy: 0, uz: 0, vx: 0, vy: -1, vz: 0 },  // Front (+Z)
  { ux: -1, uy: 0, uz: 0, vx: 0, vy: -1, vz: 0 }, // Back (-Z)
  { ux: 0, uy: 0, uz: -1, vx: 0, vy: -1, vz: 0 }, // Right (+X)
  { ux: 0, uy: 0, uz: 1, vx: 0, vy: -1, vz: 0 },  // Left (-X)
]

function isConnectedFaceNeighbor(idLocal, lc, blockId, lx, ly, lz, fdx, fdy, fdz, ox, oy, oz, requireExposedFace = true) {
  const nx = lx + ox
  const ny = ly + oy
  const nz = lz + oz
  if (ny < 0 || ny >= CHUNK_HEIGHT) return false
  if (idLocal[localIndex(nx, ny, nz)] !== blockId) return false
  const fy = ny + fdy
  if (fy < 0 || fy >= CHUNK_HEIGHT) return true
  const fIdx = localIndex(nx + fdx, fy, nz + fdz)
  if (idLocal[fIdx] === blockId) return false
  return requireExposedFace ? (fIdx >= lc.opaqueLocal.length || lc.opaqueLocal[fIdx] === 0) : true
}

function isLocalOpaque(lc, lx, ly, lz) {
  if (ly < 0 || ly >= CHUNK_HEIGHT) return 0
  const idx = localIndex(lx, ly, lz)
  return idx < lc.opaqueLocal.length ? lc.opaqueLocal[idx] : 0
}

function isLocalOpaqueSafe(lc, lx, ly, lz) {
  if (ly < 0 || ly >= CHUNK_HEIGHT) return 0
  if (lx < -1 || lx > CHUNK_WIDTH || lz < -1 || lz > CHUNK_DEPTH) return 0
  const idx = localIndex(lx, ly, lz)
  return idx < lc.opaqueLocal.length ? lc.opaqueLocal[idx] : 0
}

const _mvCells = new Int32Array(8)
const _mvWeights = new Float64Array(8)
const _mvOut = {
  sr: 0, sg: 0, sb: 0,
  fsr: 0, fsg: 0, fsb: 0,
  sky: 0,
  w0: 0, p0: -2.0, r0: 1.0, g0: 1.0, b0: 1.0,
  w1: 0, p1: -2.0, r1: 1.0, g1: 1.0, b1: 1.0,
  ao: 1.0,
}

function sampleModelVertexLightAndAO(
  lc, flashers, fCount,
  lx, ly, lz,
  px, py, pz,
  nx, ny, nz,
  skipFloorAO = false,
  skipAO = false,
  out = _mvOut,
  flashWOut = null,
  flashWOff = 0
) {
  const selfIdx = (lx + 1) + (lz + 1) * LW + ly * LW * LD
  const opaqueLocal = lc.opaqueLocal
  const lightBlockLocal = lc.lightBlockLocal || opaqueLocal
  const hasStatic = lc.hasStatic !== false
  const hasFlashStatic = lc.hasFlashStatic !== false
  const hasSky = lc.hasSkyLight === true
  const skyLightLocal = lc.skyLightLocal

  if (!hasStatic && !hasFlashStatic && fCount === 0 && !hasSky) {
    out.sr = 0; out.sg = 0; out.sb = 0
    out.fsr = 0; out.fsg = 0; out.fsb = 0
    out.sky = 0
    out.w0 = 0; out.p0 = -2.0; out.r0 = 1.0; out.g0 = 1.0; out.b0 = 1.0
    out.w1 = 0; out.p1 = -2.0; out.r1 = 1.0; out.g1 = 1.0; out.b1 = 1.0
  } else {
    const fx = Math.max(-1.0, Math.min(CHUNK_WIDTH - 0.001, lx + px + nx * 0.5 - 0.5))
    const fy = Math.max(0.0, Math.min(CHUNK_HEIGHT - 1.001, ly + py + ny * 0.5 - 0.5))
    const fz = Math.max(-1.0, Math.min(CHUNK_DEPTH - 0.001, lz + pz + nz * 0.5 - 0.5))

    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const z0 = Math.floor(fz)
    const tx = fx - x0
    const ty = fy - y0
    const tz = fz - z0

    let wSum = 0
    let srSum = 0, sgSum = 0, sbSum = 0
    let fsrSum = 0, fsgSum = 0, fsbSum = 0
    let skySum = 0
    let cellCount = 0

    const staticR = lc.staticR
    const staticG = lc.staticG
    const staticB = lc.staticB
    const flashStaticR = lc.flashStaticR
    const flashStaticG = lc.flashStaticG
    const flashStaticB = lc.flashStaticB

    for (let oy = 0; oy <= 1; oy++) {
      const wy = oy ? ty : 1.0 - ty
      if (wy <= 1e-5) continue
      const cy = Math.max(0, Math.min(CHUNK_HEIGHT - 1, y0 + oy))
      const yLayer = cy * LW * LD
      for (let oz = 0; oz <= 1; oz++) {
        const wzWt = wy * (oz ? tz : 1.0 - tz)
        if (wzWt <= 1e-5) continue
        const cz = z0 + oz
        const yzOff = yLayer + (cz + 1) * LW + 1
        for (let ox = 0; ox <= 1; ox++) {
          const wt = wzWt * (ox ? tx : 1.0 - tx)
          if (wt <= 1e-5) continue
          const cIdx = yzOff + (x0 + ox)
          if (cIdx < lightBlockLocal.length && lightBlockLocal[cIdx] !== 0) continue

          _mvCells[cellCount] = cIdx
          _mvWeights[cellCount] = wt
          cellCount++
          wSum += wt
          if (hasStatic && cIdx < staticR.length) {
            srSum += staticR[cIdx] * wt
            sgSum += staticG[cIdx] * wt
            sbSum += staticB[cIdx] * wt
          }
          if (hasFlashStatic && cIdx < flashStaticR.length) {
            fsrSum += flashStaticR[cIdx] * wt
            fsgSum += flashStaticG[cIdx] * wt
            fsbSum += flashStaticB[cIdx] * wt
          }
          if (hasSky) {
            skySum += (cIdx < skyLightLocal.length ? skyLightLocal[cIdx] : 15) * wt
          }
        }
      }
    }

    if (wSum > 1e-6) {
      const invW = 1.0 / wSum
      out.sr = hasStatic ? srSum * invW : 0
      out.sg = hasStatic ? sgSum * invW : 0
      out.sb = hasStatic ? sbSum * invW : 0
      out.fsr = hasFlashStatic ? fsrSum * invW : 0
      out.fsg = hasFlashStatic ? fsgSum * invW : 0
      out.fsb = hasFlashStatic ? fsbSum * invW : 0
      out.sky = hasSky ? (skySum * invW) / 15.0 : 0

      if (fCount > 0) {
        const x1 = x0 + 1, y1 = Math.min(CHUNK_HEIGHT - 1, y0 + 1), z1 = z0 + 1
        if (flashWOut !== null) {
          for (let fi = 0; fi < fCount; fi++) {
            const f = flashers[fi]
            if (x1 < f.minLx || x0 > f.maxLx || y1 < f.minLy || y0 > f.maxLy || z1 < f.minLz || z0 > f.maxLz) {
              flashWOut[flashWOff + fi] = 0.0
              continue
            }
            const fwArr = f.weights
            let fAccum = 0
            for (let k = 0; k < cellCount; k++) {
              const ci = _mvCells[k]
              if (ci < fwArr.length) fAccum += fwArr[ci] * _mvWeights[k]
            }
            flashWOut[flashWOff + fi] = fAccum * invW
          }
          out.w0 = 0.0; out.p0 = -2.0; out.r0 = 1.0; out.g0 = 1.0; out.b0 = 1.0
          out.w1 = 0.0; out.p1 = -2.0; out.r1 = 1.0; out.g1 = 1.0; out.b1 = 1.0
        } else {
          let best0Idx = -1, best1Idx = -1
          let b0 = 0.002, b1 = 0.002
          for (let fi = 0; fi < fCount; fi++) {
            const f = flashers[fi]
            if (x1 < f.minLx || x0 > f.maxLx || y1 < f.minLy || y0 > f.maxLy || z1 < f.minLz || z0 > f.maxLz) {
              continue
            }
            const fwArr = f.weights
            let fAccum = 0
            for (let k = 0; k < cellCount; k++) {
              const ci = _mvCells[k]
              if (ci < fwArr.length) fAccum += fwArr[ci] * _mvWeights[k]
            }
            const fw = fAccum * invW
            if (fw > b0) {
              b1 = b0; best1Idx = best0Idx; b0 = fw; best0Idx = fi
            } else if (fw > b1) {
              b1 = fw; best1Idx = fi
            }
          }
          const top0 = best0Idx !== -1 ? flashers[best0Idx] : null
          const top1 = best1Idx !== -1 ? flashers[best1Idx] : null
          const c0 = top0?.color
          const c1 = top1?.color
          out.w0 = top0 ? b0 : 0.0
          out.p0 = top0 ? top0.phase : -2.0
          out.r0 = c0 ? c0[0] : 1.0; out.g0 = c0 ? c0[1] : 1.0; out.b0 = c0 ? c0[2] : 1.0
          out.w1 = top1 ? b1 : 0.0
          out.p1 = top1 ? top1.phase : -2.0
          out.r1 = c1 ? c1[0] : 1.0; out.g1 = c1 ? c1[1] : 1.0; out.b1 = c1 ? c1[2] : 1.0
        }
      } else {
        out.w0 = 0.0; out.p0 = -2.0; out.r0 = 1.0; out.g0 = 1.0; out.b0 = 1.0
        out.w1 = 0.0; out.p1 = -2.0; out.r1 = 1.0; out.g1 = 1.0; out.b1 = 1.0
      }
    } else {
      out.sr = hasStatic && selfIdx < staticR.length ? staticR[selfIdx] : 0
      out.sg = hasStatic && selfIdx < staticG.length ? staticG[selfIdx] : 0
      out.sb = hasStatic && selfIdx < staticB.length ? staticB[selfIdx] : 0
      out.fsr = hasFlashStatic && selfIdx < flashStaticR.length ? flashStaticR[selfIdx] : 0
      out.fsg = hasFlashStatic && selfIdx < flashStaticG.length ? flashStaticG[selfIdx] : 0
      out.fsb = hasFlashStatic && selfIdx < flashStaticB.length ? flashStaticB[selfIdx] : 0
      out.sky = hasSky ? (selfIdx < skyLightLocal.length ? skyLightLocal[selfIdx] / 15.0 : 1.0) : 0
      if (fCount > 0) {
        if (flashWOut !== null) {
          for (let fi = 0; fi < fCount; fi++) {
            const f = flashers[fi]
            if (lx < f.minLx || lx > f.maxLx || ly < f.minLy || ly > f.maxLy || lz < f.minLz || lz > f.maxLz) {
              flashWOut[flashWOff + fi] = 0.0
            } else {
              flashWOut[flashWOff + fi] = selfIdx < f.weights.length ? f.weights[selfIdx] : 0.0
            }
          }
          out.w0 = 0.0; out.p0 = -2.0; out.r0 = 1.0; out.g0 = 1.0; out.b0 = 1.0
          out.w1 = 0.0; out.p1 = -2.0; out.r1 = 1.0; out.g1 = 1.0; out.b1 = 1.0
        } else {
          const top = pickTop2Flashers(flashers, fCount, selfIdx, _flashOut, lx, ly, lz)
          out.w0 = top.w0; out.p0 = top.p0; out.r0 = top.r0; out.g0 = top.g0; out.b0 = top.b0
          out.w1 = top.w1; out.p1 = top.p1; out.r1 = top.r1; out.g1 = top.g1; out.b1 = top.b1
        }
      } else {
        out.w0 = 0.0; out.p0 = -2.0; out.r0 = 1.0; out.g0 = 1.0; out.b0 = 1.0
        out.w1 = 0.0; out.p1 = -2.0; out.r1 = 1.0; out.g1 = 1.0; out.b1 = 1.0
      }
    }
  }

  if (skipAO) {
    out.ao = 1.0
    return out
  }

  const cx = (px >= -0.001 && px <= 1.001) ? lx : lx + Math.floor(px)
  const cy = (py >= -0.001 && py <= 1.001) ? ly : ly + Math.floor(py)
  const cz = (pz >= -0.001 && pz <= 1.001) ? lz : lz + Math.floor(pz)
  const ux = (px >= -0.001 && px <= 1.001) ? Math.max(0.0, Math.min(1.0, px)) : px - Math.floor(px)
  const uy = (py >= -0.001 && py <= 1.001) ? Math.max(0.0, Math.min(1.0, py)) : py - Math.floor(py)
  const uz = (pz >= -0.001 && pz <= 1.001) ? Math.max(0.0, Math.min(1.0, pz)) : pz - Math.floor(pz)

  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz)
  let occBlend = 0.0

  if (ay >= ax && ay >= az) {
    const nSign = ny >= 0 ? 1 : -1
    let plane = Math.floor(uy + nSign * 0.25)
    if (uy > 0.02 && uy < 0.98 && isLocalOpaqueSafe(lc, cx, cy + plane, cz)) {
      plane = 0
    }
    const aoY = cy + plane
    if (!(skipFloorAO && aoY === ly - 1) && aoY >= 0 && aoY < CHUNK_HEIGHT && cx >= 0 && cx < CHUNK_WIDTH && cz >= 0 && cz < CHUNK_DEPTH) {
      const yBase = aoY * LW * LD + (cz + 1) * LW + (cx + 1)
      for (let i = 0; i <= 1; i++) {
        const sx = i === 0 ? -1 : 1
        const wxu = i === 0 ? 1.0 - ux : ux
        if (wxu <= 1e-5) continue
        const s1 = opaqueLocal[yBase + sx]
        for (let j = 0; j <= 1; j++) {
          const sz = j === 0 ? -1 : 1
          const wzu = j === 0 ? 1.0 - uz : uz
          const w = wxu * wzu
          if (w <= 1e-5) continue
          const zOff = sz * LW
          const s2 = opaqueLocal[yBase + zOff]
          const cr = opaqueLocal[yBase + sx + zOff]
          occBlend += ((s1 && s2) ? 3 : (s1 + s2 + cr)) * w
        }
      }
    } else if (!(skipFloorAO && aoY === ly - 1)) {
      for (let i = 0; i <= 1; i++) {
        const sx = i === 0 ? -1 : 1
        const wxu = i === 0 ? 1.0 - ux : ux
        if (wxu <= 1e-5) continue
        for (let j = 0; j <= 1; j++) {
          const sz = j === 0 ? -1 : 1
          const w = wxu * (j === 0 ? 1.0 - uz : uz)
          if (w <= 1e-5) continue
          const s1 = isLocalOpaqueSafe(lc, cx + sx, aoY, cz)
          const s2 = isLocalOpaqueSafe(lc, cx, aoY, cz + sz)
          const cr = isLocalOpaqueSafe(lc, cx + sx, aoY, cz + sz)
          occBlend += ((s1 && s2) ? 3 : (s1 + s2 + cr)) * w
        }
      }
    }
  } else if (ax >= az) {
    const nSign = nx >= 0 ? 1 : -1
    let plane = Math.floor(ux + nSign * 0.25)
    if (ux > 0.02 && ux < 0.98 && isLocalOpaqueSafe(lc, cx + plane, cy, cz)) {
      plane = 0
    }
    const aoX = cx + plane
    const skipBaseY = skipFloorAO && cy === ly - 1
    for (let i = 0; i <= 1; i++) {
      const sy = i === 0 ? -1 : 1
      const wyu = i === 0 ? 1.0 - uy : uy
      if (wyu <= 1e-5) continue
      const checkY = cy + sy
      const skipSideY = skipFloorAO && checkY === ly - 1
      for (let j = 0; j <= 1; j++) {
        const sz = j === 0 ? -1 : 1
        const w = wyu * (j === 0 ? 1.0 - uz : uz)
        if (w <= 1e-5) continue
        const s1 = skipSideY ? 0 : isLocalOpaqueSafe(lc, aoX, checkY, cz)
        const s2 = skipBaseY ? 0 : isLocalOpaqueSafe(lc, aoX, cy, cz + sz)
        const cr = skipSideY ? 0 : isLocalOpaqueSafe(lc, aoX, checkY, cz + sz)
        occBlend += ((s1 && s2) ? 3 : (s1 + s2 + cr)) * w
      }
    }
  } else {
    const nSign = nz >= 0 ? 1 : -1
    let plane = Math.floor(uz + nSign * 0.25)
    if (uz > 0.02 && uz < 0.98 && isLocalOpaqueSafe(lc, cx, cy, cz + plane)) {
      plane = 0
    }
    const aoZ = cz + plane
    const skipBaseY = skipFloorAO && cy === ly - 1
    for (let i = 0; i <= 1; i++) {
      const sx = i === 0 ? -1 : 1
      const wxu = i === 0 ? 1.0 - ux : ux
      if (wxu <= 1e-5) continue
      for (let j = 0; j <= 1; j++) {
        const sy = j === 0 ? -1 : 1
        const wyu = j === 0 ? 1.0 - uy : uy
        const w = wxu * wyu
        if (w <= 1e-5) continue
        const checkY = cy + sy
        const skipSideY = skipFloorAO && checkY === ly - 1
        const s1 = skipBaseY ? 0 : isLocalOpaqueSafe(lc, cx + sx, cy, aoZ)
        const s2 = skipSideY ? 0 : isLocalOpaqueSafe(lc, cx, checkY, aoZ)
        const cr = skipSideY ? 0 : isLocalOpaqueSafe(lc, cx + sx, checkY, aoZ)
        occBlend += ((s1 && s2) ? 3 : (s1 + s2 + cr)) * w
      }
    }
  }

  out.ao = 1.0 - occBlend * 0.14
  return out
}

function computeCornerSampleInto(lc, lx, wy, lz, face, selfFaceMask, cx, cy, cz, cornerIdx) {
  const sx = cx === 0 ? -1 : 1
  const sy = cy === 0 ? -1 : 1
  const sz = cz === 0 ? -1 : 1

  const useSelfCell = (selfFaceMask === true || selfFaceMask === 1)
    ? face.dy === 1
    : (selfFaceMask === 2 ? face.dy === -1 : false)
  const alx = lx + (useSelfCell ? 0 : face.dx)
  const awy = Math.max(0, Math.min(CHUNK_HEIGHT - 1, wy + (useSelfCell ? 0 : face.dy)))
  const alz = lz + (useSelfCell ? 0 : face.dz)

  const aoNx = alx
  const aoNy = wy + (useSelfCell ? 0 : face.dy)
  const aoNz = alz

  let aoS1 = 0
  let aoS2 = 0
  let aoCr = 0

  let l1x = alx
  let l1y = awy
  let l1z = alz
  let l2x = alx
  let l2y = awy
  let l2z = alz
  let l3x = alx
  let l3y = awy
  let l3z = alz

  if (face.dy !== 0) {
    aoS1 = isLocalOpaque(lc, aoNx + sx, aoNy, aoNz)
    aoS2 = isLocalOpaque(lc, aoNx, aoNy, aoNz + sz)
    aoCr = isLocalOpaque(lc, aoNx + sx, aoNy, aoNz + sz)

    l1x = alx + sx
    l2z = alz + sz
    l3x = alx + sx
    l3z = alz + sz
  } else if (face.dx !== 0) {
    aoS1 = isLocalOpaque(lc, aoNx, aoNy + sy, aoNz)
    aoS2 = isLocalOpaque(lc, aoNx, aoNy, aoNz + sz)
    aoCr = isLocalOpaque(lc, aoNx, aoNy + sy, aoNz + sz)

    l1y = Math.max(0, Math.min(CHUNK_HEIGHT - 1, awy + sy))
    l2z = alz + sz
    l3y = l1y
    l3z = alz + sz
  } else {
    aoS1 = isLocalOpaque(lc, aoNx + sx, aoNy, aoNz)
    aoS2 = isLocalOpaque(lc, aoNx, aoNy + sy, aoNz)
    aoCr = isLocalOpaque(lc, aoNx + sx, aoNy + sy, aoNz)

    l1x = alx + sx
    l2y = Math.max(0, Math.min(CHUNK_HEIGHT - 1, awy + sy))
    l3x = alx + sx
    l3y = l2y
  }

  const occ = aoS1 && aoS2 ? 3 : aoS1 + aoS2 + aoCr
  _cornerAOs[cornerIdx] = 1.0 - occ * 0.14

  const base = cornerIdx * 4
  let count = 0
  const lightBlockLocal = lc.lightBlockLocal || lc.opaqueLocal
  const idx0 = localIndex(alx, awy, alz)
  if (lightBlockLocal[idx0] === 0) _cornerCells[base + count++] = idx0

  const idx1 = localIndex(l1x, l1y, l1z)
  const op1 = lightBlockLocal[idx1]
  if (op1 === 0) _cornerCells[base + count++] = idx1

  const idx2 = localIndex(l2x, l2y, l2z)
  const op2 = lightBlockLocal[idx2]
  if (op2 === 0) _cornerCells[base + count++] = idx2

  if (op1 === 0 || op2 === 0) {
    const idx3 = localIndex(l3x, l3y, l3z)
    if (lightBlockLocal[idx3] === 0) _cornerCells[base + count++] = idx3
  }

  if (count === 0) _cornerCells[base + count++] = idx0
  _cornerCellCounts[cornerIdx] = count
}

function getFluidCellHeight(idLocal, fluidLocal, waterId, lx, ly, lz) {
  if (ly < 0 || ly >= CHUNK_HEIGHT) return 0
  if (lx < -1 || lx > CHUNK_WIDTH || lz < -1 || lz > CHUNK_DEPTH) return 0
  const idx = localIndex(lx, ly, lz)
  if (idLocal[idx] !== waterId) return 0
  if (ly + 1 < CHUNK_HEIGHT && idLocal[localIndex(lx, ly + 1, lz)] === waterId) {
    return 1.0
  }
  const level = fluidLocal[idx]
  if (level === 8) return 1.0
  if (level === 0) return 0.875
  // Steeper downward curve for flowing water (especially around fountain rims & cascades)
  const frac = (8 - level) / 8
  return Math.max(0.06, Math.pow(frac, 2.55) * 0.68)
}

function getFluidCornerHeight(idLocal, fluidLocal, waterId, vx, ly, vz) {
  let maxH = 0
  let hasFallingAdj = false
  let hasSource = false
  let hasFlowing = false
  let hasDropLip = false
  for (let dz = -1; dz <= 0; dz++) {
    for (let dx = -1; dx <= 0; dx++) {
      const cx = vx + dx
      const cz = vz + dz
      if (cx < -1 || cx > CHUNK_WIDTH || cz < -1 || cz > CHUNK_DEPTH) continue
      const idx = localIndex(cx, ly, cz)
      const nid = idLocal[idx]
      if (nid === waterId) {
        const lvl = fluidLocal[idx]
        const h = getFluidCellHeight(idLocal, fluidLocal, waterId, cx, ly, cz)
        if (h > maxH) maxH = h
        if (lvl === 8) hasFallingAdj = true
        else if (lvl === 0) hasSource = true
        else hasFlowing = true
        // If this flowing water sits over a falling water column or open drop, pull the rim sharply down
        if (lvl > 0 && lvl < 8 && ly > 0) {
          const bId = idLocal[localIndex(cx, ly - 1, cz)]
          if (bId === waterId || bId === 0) hasDropLip = true
        }
      } else if (nid === 0 && ly > 0) {
        // Air next to a water block whose cell below is open or water = spill lip
        const bId = idLocal[localIndex(cx, ly - 1, cz)]
        if (bId === waterId || bId === 0) hasDropLip = true
      }
    }
  }
  if (maxH <= 0) return 0.875
  // Keep full 1.0 column height when directly adjacent to a falling column of water below a source above
  if (maxH >= 0.999) return 1.0
  // Sharpen outer crest when water spills off a ledge or fountain lip (without dipping calm enclosed pools)
  if (hasFlowing && (hasDropLip || hasFallingAdj)) {
    maxH = Math.max(0.06, maxH * (hasFallingAdj ? 0.42 : 0.50))
  } else if (hasSource && hasDropLip) {
    maxH = Math.max(0.44, maxH * (hasFallingAdj ? 0.58 : 0.62))
  }
  return maxH
}

let _atlasModelQuadCache = new WeakMap()
let _atlasCubeFaceCache = new WeakMap()
let _atlasCubeFaceVariantCache = new WeakMap()

let _blkVertEpoch = 0
let _blkVertEpochArr = new Int32Array(256)
let _blkVertCache = new Float64Array(256 * 18)
let _blkVertFlashW = new Float32Array(256 * 8)
const _blkFlashers = []
let _quadFlashW = new Float32Array(4 * 8)

let _solidBlkEpoch = 0
const _solidAxIdx = new Int32Array(6)
const _solidAxOpen = new Uint8Array(6)
const _solidDirEpoch = new Int32Array(7)
const _solidDirLight = new Float64Array(7 * 17)

function ensureBlkVertCache(needed, neededFlashSlots = 0) {
  if (needed > _blkVertEpochArr.length) {
    let cap = _blkVertEpochArr.length
    while (cap < needed) cap *= 2
    _blkVertEpochArr = new Int32Array(cap)
    _blkVertCache = new Float64Array(cap * 18)
    if (_blkVertEpoch <= 0) _blkVertEpoch = 1
  }
  if (neededFlashSlots > _blkVertFlashW.length) {
    let fCap = _blkVertFlashW.length
    while (fCap < neededFlashSlots) fCap *= 2
    _blkVertFlashW = new Float32Array(fCap)
  }
}

let _vdCap = 0
let _vdMask = 0
let _vdCount = 0
let _vdSlots = new Int32Array(0)
let _vdKeys = new Int32Array(0)

function _vertDedupeInit(maxEntries) {
  let cap = 64
  const need = Math.max(16, (maxEntries * 2) | 0)
  while (cap < need) cap <<= 1
  if (cap > _vdCap) {
    _vdCap = cap
    _vdSlots = new Int32Array(cap)
    _vdKeys = new Int32Array(cap * 6)
  }
  _vdMask = cap - 1
  _vdCount = 0
  _vdSlots.fill(-1, 0, cap)
}

function _vertDedupeIntern(x, y, z, nx, ny, nz) {
  const mask = _vdMask
  const slots = _vdSlots
  const keys = _vdKeys
  let idx = ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791) ^ (nx * 2654435761) ^ (ny * 2246822519) ^ (nz * 3266489917)) & mask
  while (true) {
    const id = slots[idx]
    if (id === -1) {
      const nextId = _vdCount++
      slots[idx] = nextId
      const base = nextId * 6
      keys[base] = x
      keys[base + 1] = y
      keys[base + 2] = z
      keys[base + 3] = nx
      keys[base + 4] = ny
      keys[base + 5] = nz
      return nextId
    }
    const base = id * 6
    if (
      keys[base] === x &&
      keys[base + 1] === y &&
      keys[base + 2] === z &&
      keys[base + 3] === nx &&
      keys[base + 4] === ny &&
      keys[base + 5] === nz
    ) {
      return id
    }
    idx = (idx + 1) & mask
  }
}

function getResolvedModelQuads(blockId, def, bMeta, meta, modelQuads, atlas, isTopEntityShaft, variantIdx = 0, isLockdownRed = false) {
  const atlasVer = atlas.buildVersion || 0
  let cacheMap = _atlasModelQuadCache.get(atlas)
  if (!cacheMap || cacheMap._atlasVersion !== atlasVer) {
    cacheMap = new Map()
    cacheMap._atlasVersion = atlasVer
    _atlasModelQuadCache.set(atlas, cacheMap)
  }
  const vList = !isTopEntityShaft ? bMeta.variantTextures : null
  const safeVariantIdx = vList && variantIdx >= 0 && variantIdx < vList.length ? variantIdx : 0
  const useRed = Boolean(isLockdownRed && bMeta.explicitRedTex)
  const flags16 = ((useRed ? 1 : 0) << 15) | ((isTopEntityShaft ? 1 : 0) << 14) | ((safeVariantIdx & 63) << 8) | (meta & 255)
  const cacheKey = ((blockId & 0xffff) * 65536) + flags16
  const existing = cacheMap.get(cacheKey)
  if (existing) return existing

  const variantTexOverride = vList ? vList[safeVariantIdx] : null
  const sealedRimMask = isTopEntityShaft ? 0 : sealedRimMaskTable[blockId]
  const isFullySealedShell = !isTopEntityShaft && sealedRimMask === 63
  const isEmissive = bMeta.isEmissive
  const isForceFullLight = bMeta.isForceFullLight
  const selfLevel = bMeta.selfLevel
  const isToggleOff = bMeta.offBit >= 0 && (meta & bMeta.offBit) !== 0
  const isActiveState = (meta & 4) !== 0
  const hasOffTex = bMeta.hasExplicitOffTex
  const explicitOffTex = bMeta.explicitOffTex

  let hasTaggedEmissive = false
  for (let qi = 0; qi < modelQuads.length; qi++) {
    if (modelQuads[qi].emissive || modelQuads[qi].activeEmissive) {
      hasTaggedEmissive = true
      break
    }
  }

  _vertDedupeInit(modelQuads.length * 4)
  let nextVertId = 0
  const resolved = []

  const pocketOccMasks = (!isTopEntityShaft && sealedRimMask !== 0 && bMeta.rawModel)
    ? computeModelPocketOcclusion(bMeta.rawModel, 0)
    : null

  for (let qi = 0; qi < modelQuads.length; qi++) {
    const q = modelQuads[qi]
    if (!shouldEmitModelQuad(def, q, meta)) continue
    const pOcc = pocketOccMasks ? pocketOccMasks[qi] : 0
    if (pOcc === 64) continue

    const faceSpec = resolveModelQuadFaceSpec(def, q, meta, variantTexOverride)
    const animAtlas = faceSpec.animAtlas && typeof atlas.getAnimAtlas === 'function'
      ? atlas.getAnimAtlas(faceSpec.animAtlas)
      : null
    const baseTex = useRed ? bMeta.explicitRedTex : faceSpec.texture
    const uv = useRed
      ? atlas.getUV(baseTex)
      : (animAtlas || (
          faceSpec.atlas && typeof atlas.getVariantUV === 'function'
            ? atlas.getVariantUV(faceSpec.atlas, (meta >> 2) & 63)
            : atlas.getUV(baseTex)
        ))
    const offTex = useRed ? bMeta.explicitRedTex : (explicitOffTex || faceSpec.texture)
    const offUV = atlas.getUV(offTex)

    const uSpan = uv.u1 - uv.u0
    const vSpan = uv.v1 - uv.v0
    const ouSpan = offUV.u1 - offUV.u0
    const ovSpan = offUV.v1 - offUV.v0

    let quadEmissive = false
    if (!isToggleOff) {
      if (q.activeEmissive) {
        quadEmissive = isActiveState
      } else if (hasTaggedEmissive) {
        quadEmissive = Boolean(q.emissive)
      } else {
        quadEmissive = Boolean(q.emissive) || isEmissive
      }
    }
    const screenAnimMode = quadEmissive ? (q.screenMode || 0) : 0
    const isScreenAnim = screenAnimMode > 0
    const useAnimAtlas = !quadEmissive && Boolean(animAtlas)
    const animSpeed = typeof faceSpec.animAtlas === 'object' && Number.isFinite(Number(faceSpec.animAtlas.speed))
      ? Math.max(0, Number(faceSpec.animAtlas.speed))
      : (animAtlas?.speed ?? 1.0)
    const packedAnimMeta = animAtlas
      ? ((Math.max(0, Math.min(31, animAtlas.cols - 1)) * 64) + Math.max(0, Math.min(63, animAtlas.count - 1)))
      : 0

    const cullBit = !isTopEntityShaft
      ? (q.cullFace >= 0
          ? (1 << q.cullFace)
          : (q.pocketCullFace >= 0 && (sealedRimMask & (1 << q.pocketCullFace)) !== 0
              ? (1 << q.pocketCullFace)
              : 0))
      : 0
    const cullAllBit = (!isTopEntityShaft && cullBit === 0 && pOcc > 0 && pOcc < 63) ? pOcc : 0

    const corners = q.corners
    const bakedPos = new Float32Array(12)
    const bakedUV = new Float32Array(16)
    const vertIds = new Int32Array(4)

    for (let ci = 0; ci < 4; ci++) {
      const c = corners[ci]
      const px = c[0], py = c[1], pz = c[2]
      bakedPos[ci * 3] = px
      bakedPos[ci * 3 + 1] = py
      bakedPos[ci * 3 + 2] = pz

      const u = uv.u0 + c[3] * uSpan
      const v = uv.v0 + c[4] * vSpan
      const ou = quadEmissive
        ? (!hasOffTex ? u : offUV.u0 + c[3] * ouSpan)
        : (useAnimAtlas ? (-2.0 - packedAnimMeta) : -1.0)
      const ov = quadEmissive
        ? (!hasOffTex ? v : offUV.v0 + c[4] * ovSpan)
        : (useAnimAtlas ? animSpeed : -1.0)
      bakedUV[ci * 4] = u
      bakedUV[ci * 4 + 1] = v
      bakedUV[ci * 4 + 2] = ou
      bakedUV[ci * 4 + 3] = ov

      const vId = _vertDedupeIntern(
        Math.round(px * 1024) | 0,
        Math.round(py * 1024) | 0,
        Math.round(pz * 1024) | 0,
        Math.round(q.normal[0] * 1024) | 0,
        Math.round(q.normal[1] * 1024) | 0,
        Math.round(q.normal[2] * 1024) | 0
      )
      if (vId >= nextVertId) nextVertId = vId + 1
      vertIds[ci] = vId
    }

    resolved.push({
      corners,
      bakedPos,
      bakedUV,
      vertIds,
      u0: uv.u0,
      v0: uv.v0,
      uSpan,
      vSpan,
      ou0: offUV.u0,
      ov0: offUV.v0,
      ouSpan,
      ovSpan,
      hasOffTex,
      nx: q.normal[0],
      ny: q.normal[1],
      nz: q.normal[2],
      shade: q.shade,
      domAxis: q.domAxis,
      cullBit,
      cullAllBit,
      quadEmissive,
      isScreenAnim,
      screenAnimMode,
      l0W: isForceFullLight ? -2.0 : -1.0,
      l0R: screenAnimMode > 0 ? 0.95 : (q.emissive && !isEmissive ? 0.92 : Math.max(0.88, selfLevel)),
      useAnimAtlas,
      packedAnimMeta,
      animSpeed,
    })
  }

  const entry = {
    quads: resolved,
    isFullySealedShell,
    uniqueVertCount: nextVertId,
  }
  cacheMap.set(cacheKey, entry)
  return entry
}

function getCubeFaceInfo(atlas, blockId, def, bMeta, faceKeyIdx, faceKey, variantIdx = 0) {
  const atlasVer = atlas.buildVersion || 0
  const vList = bMeta.variantTextures
  if (vList && variantIdx > 0 && variantIdx < vList.length) {
    let varMap = _atlasCubeFaceVariantCache.get(atlas)
    if (!varMap || varMap._atlasVersion !== atlasVer) {
      varMap = new Map()
      varMap._atlasVersion = atlasVer
      _atlasCubeFaceVariantCache.set(atlas, varMap)
    }
    const vKey = ((blockId & 0xffff) << 8) | ((variantIdx & 63) << 2) | (faceKeyIdx & 3)
    const vCached = varMap.get(vKey)
    if (vCached) return vCached

    const defaultTex = vList[variantIdx]
    const faceSpec = def.faces?.[faceKey] || def.faces?.all || (defaultTex ? { texture: defaultTex } : {})
    const texName = faceSpec.texture || defaultTex
    const hasCTM = Boolean(def.connectedTextures || faceSpec.connectedTexture || def.connectedTexture)
    const ctmTex = faceSpec.connectedTexture || def.connectedTexture || texName
    const uv = atlas.getUV(texName)
    const overlayTex = !bMeta.isEmissive
      ? (faceSpec.emissiveOverlay !== undefined ? faceSpec.emissiveOverlay : def.emissiveOverlay) || null
      : null
    const offTex = bMeta.isEmissive
      ? (bMeta.explicitOffTex || texName)
      : overlayTex
    const offUV = offTex ? atlas.getUV(offTex) : null

    const res = {
      uv,
      offUV,
      hasCTM,
      ctmTex,
      ctmHorizontalOnly: Boolean(faceSpec.ctmHorizontalOnly),
      skipIsolatedCTM: Boolean(faceSpec.skipIsolatedCTM),
      requireExposed: def.opaque === false,
    }
    varMap.set(vKey, res)
    return res
  }

  let slotArr = _atlasCubeFaceCache.get(atlas)
  const slot = (blockId << 2) | faceKeyIdx
  if (!slotArr || slotArr._atlasVersion !== atlasVer) {
    const cap = Math.max(256, (Registry.maxBlockNumId || 0) + 1) * 4
    slotArr = new Array(Math.max(cap, slot + 1)).fill(null)
    slotArr._atlasVersion = atlasVer
    _atlasCubeFaceCache.set(atlas, slotArr)
  } else if (slot >= slotArr.length) {
    let nextLen = slotArr.length
    while (nextLen <= slot) nextLen *= 2
    const oldLen = slotArr.length
    slotArr.length = nextLen
    slotArr.fill(null, oldLen)
  }
  let cached = slotArr[slot]
  if (cached) return cached

  const defaultTex = (vList && vList[0]) || bMeta.defaultTex
  const faceSpec = def.faces?.[faceKey] || def.faces?.all || (defaultTex ? { texture: defaultTex } : {})
  const hasCTM = Boolean(def.connectedTextures || faceSpec.connectedTexture || def.connectedTexture)
  const ctmTex = faceSpec.connectedTexture || def.connectedTexture || faceSpec.texture || defaultTex
  const uv = atlas.getUV(faceSpec.texture || defaultTex)
  const overlayTex = !bMeta.isEmissive
    ? (faceSpec.emissiveOverlay !== undefined ? faceSpec.emissiveOverlay : def.emissiveOverlay) || null
    : null
  const offTex = bMeta.isEmissive
    ? (bMeta.explicitOffTex || faceSpec.texture || defaultTex)
    : overlayTex
  const offUV = offTex ? atlas.getUV(offTex) : null

  cached = {
    uv,
    offUV,
    hasCTM,
    ctmTex,
    ctmHorizontalOnly: Boolean(faceSpec.ctmHorizontalOnly),
    skipIsolatedCTM: Boolean(faceSpec.skipIsolatedCTM),
    requireExposed: def.opaque === false,
  }
  slotArr[slot] = cached
  return cached
}

export function buildChunkMesh(world, chunk, atlas) {
  ensureMesherDimensions()
  let ovLen = 0
  let oiLen = 0
  let vertexCount = 0

  let wvLen = 0
  let wiLen = 0
  let waterVertexCount = 0

  let grVertsCount = 0
  let grIdxLen = 0
  let grMinY = Infinity
  let grMaxY = -Infinity
  let gbLowVertsCount = 0
  let gbLowIdxLen = 0
  let gbHighVertsCount = 0
  let gbHighIdxLen = 0
  let gbMinY = Infinity
  let gbMaxY = -Infinity
  const grassTuftShortUV = EXTRUDED_GRASS_ENABLED ? (atlas?.getUV?.('grass_tuft.png') || null) : null
  const grassTuftTallUV = EXTRUDED_GRASS_ENABLED ? (atlas?.getUV?.('grass_tuft_tall.png') || null) : null
  const waterId = BLOCKS.WATER
  const blockEntities = []

  const baseX = chunk.cx * CHUNK_WIDTH
  const baseZ = chunk.cz * CHUNK_DEPTH
  const lc = ensureChunkLighting(world, chunk, true)
  const regionMaxY = typeof lc.regionMaxY === 'number' ? lc.regionMaxY : CHUNK_HEIGHT - 1
  const maxBuildY = chunk.maxDataY >= 0
    ? Math.min(CHUNK_HEIGHT - 1, lc.hasAdjacentPipes ? Math.max(chunk.maxDataY, regionMaxY + 1) : chunk.maxDataY)
    : (lc.hasAdjacentPipes ? Math.min(CHUNK_HEIGHT - 1, regionMaxY + 1) : -1)
  if (maxBuildY < 0) {
    return {
      vertices: _opU8.subarray(0, 0),
      indices: _opIdx16.subarray(0, 0),
      indexType16: true,
      specialVertices: _spVerts.subarray(0, 0),
      specialIndices: _spIdx16.subarray(0, 0),
      specialIndexType16: true,
      grungeVertices: _grVerts.subarray(0, 0),
      grungeIndices: _grIdx16.subarray(0, 0),
      grungeIndexType16: true,
      grassVertices: _gbVerts.subarray(0, 0),
      grassIndices: _gbIdx16.subarray(0, 0),
      grassIndexType16: true,
      grassLowIndexCount: 0,
      waterVertices: _wpU8.subarray(0, 0),
      waterIndices: _wpIdx16.subarray(0, 0),
      waterIndexType16: true,
      blockEntities,
      minY: 0,
      maxY: 0,
      specialMinY: 0,
      specialMaxY: 0,
      grungeMinY: 0,
      grungeMaxY: 0,
      grassMinY: 0,
      grassMaxY: 0,
      waterMinY: 0,
      waterMaxY: 0,
    }
  }
  const idLocal = _meshIdLocal
  const metaLocal = _meshMetaLocal
  const solidLocal = _meshSolidLocal
  const fluidLocal = _meshFluidLocal
  const opaqueLocal = lc.opaqueLocal
  const lightBlockLocal = lc.lightBlockLocal || opaqueLocal
  const hasStatic = lc.hasStatic
  const hasFlashStatic = lc.hasFlashStatic
  const hasSkyLight = lc.hasSkyLight === true
  const skyLightLocal = lc.skyLightLocal
  const staticR = lc.staticR, staticG = lc.staticG, staticB = lc.staticB
  const flashStaticR = lc.flashStaticR, flashStaticG = lc.flashStaticG, flashStaticB = lc.flashStaticB
  const flashers = lc.flashers
  const fCount = flashers.length

  if (fCount * 4 > _cornerFlashW.length) {
    _cornerFlashW = new Float32Array(Math.max(256, fCount * 8))
  }

  let minY = CHUNK_HEIGHT
  let maxY = 0
  let waterMinY = CHUNK_HEIGHT
  let waterMaxY = 0

  let curFsR = 0
  let curFsG = 0
  let curFsB = 0

  const pushOpaqueVert = (
    x, y, z, u, v, ou, ov, shade,
    sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B,
    fsr = 0, fsg = 0, fsb = 0, sky = 0,
    normFlags = 6, matByte = 0
  ) => {
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (ovLen + 25 > _oVerts.length) _oVerts = growFloat32(_oVerts, ovLen + 25)
    const vIdx = (ovLen / 25) | 0
    ensureOMetaCap(vIdx + 1)
    _oNormFlags[vIdx] = normFlags
    _oMatBytes[vIdx] = matByte
    const buf = _oVerts
    buf[ovLen++] = x; buf[ovLen++] = y; buf[ovLen++] = z
    buf[ovLen++] = u; buf[ovLen++] = v
    buf[ovLen++] = ou; buf[ovLen++] = ov
    buf[ovLen++] = shade
    buf[ovLen++] = sr; buf[ovLen++] = sg; buf[ovLen++] = sb
    buf[ovLen++] = l0W; buf[ovLen++] = l0P
    buf[ovLen++] = l0R; buf[ovLen++] = l0G; buf[ovLen++] = l0B
    buf[ovLen++] = l1W; buf[ovLen++] = l1P
    buf[ovLen++] = l1R; buf[ovLen++] = l1G; buf[ovLen++] = l1B
    buf[ovLen++] = fsr; buf[ovLen++] = fsg; buf[ovLen++] = fsb
    buf[ovLen++] = sky
  }

  const pushOpaqueQuadIndices = () => {
    if (oiLen + 6 > _oIdx.length) _oIdx = growUint32(_oIdx, oiLen + 6)
    const vc = vertexCount
    _oIdx[oiLen++] = vc;     _oIdx[oiLen++] = vc + 1; _oIdx[oiLen++] = vc + 2
    _oIdx[oiLen++] = vc;     _oIdx[oiLen++] = vc + 2; _oIdx[oiLen++] = vc + 3
    vertexCount += 4
  }

  const pushGrassLowVert = (x, y, z, u, v, ou, ov, shade, sr, sg, sb, fsr, fsg, fsb, sky) => {
    if (y < gbMinY) gbMinY = y
    if (y > gbMaxY) gbMaxY = y
    const need = (gbLowVertsCount + 1) * 25
    if (need > _gbLowVerts.length) _gbLowVerts = growFloat32(_gbLowVerts, need)
    let o = gbLowVertsCount * 25
    _gbLowVerts[o++] = x; _gbLowVerts[o++] = y; _gbLowVerts[o++] = z
    _gbLowVerts[o++] = u; _gbLowVerts[o++] = v
    _gbLowVerts[o++] = ou; _gbLowVerts[o++] = ov
    _gbLowVerts[o++] = shade
    _gbLowVerts[o++] = sr; _gbLowVerts[o++] = sg; _gbLowVerts[o++] = sb
    _gbLowVerts[o++] = 0; _gbLowVerts[o++] = -1; _gbLowVerts[o++] = 0; _gbLowVerts[o++] = 0; _gbLowVerts[o++] = 0
    _gbLowVerts[o++] = 0; _gbLowVerts[o++] = -1; _gbLowVerts[o++] = 0; _gbLowVerts[o++] = 0; _gbLowVerts[o++] = 0
    _gbLowVerts[o++] = fsr; _gbLowVerts[o++] = fsg; _gbLowVerts[o++] = fsb
    _gbLowVerts[o++] = sky
    gbLowVertsCount++
  }

  const pushGrassLowQuadIndices = () => {
    if (gbLowIdxLen + 6 > _gbLowIdx32.length) _gbLowIdx32 = growUint32(_gbLowIdx32, gbLowIdxLen + 6)
    const vc = gbLowVertsCount - 4
    _gbLowIdx32[gbLowIdxLen++] = vc;     _gbLowIdx32[gbLowIdxLen++] = vc + 1; _gbLowIdx32[gbLowIdxLen++] = vc + 2
    _gbLowIdx32[gbLowIdxLen++] = vc;     _gbLowIdx32[gbLowIdxLen++] = vc + 2; _gbLowIdx32[gbLowIdxLen++] = vc + 3
  }

  const pushGrassHighVert = (x, y, z, u, v, ou, ov, shade, sr, sg, sb, fsr, fsg, fsb, sky) => {
    if (y < gbMinY) gbMinY = y
    if (y > gbMaxY) gbMaxY = y
    const need = (gbHighVertsCount + 1) * 25
    if (need > _gbHighVerts.length) _gbHighVerts = growFloat32(_gbHighVerts, need)
    let o = gbHighVertsCount * 25
    _gbHighVerts[o++] = x; _gbHighVerts[o++] = y; _gbHighVerts[o++] = z
    _gbHighVerts[o++] = u; _gbHighVerts[o++] = v
    _gbHighVerts[o++] = ou; _gbHighVerts[o++] = ov
    _gbHighVerts[o++] = shade
    _gbHighVerts[o++] = sr; _gbHighVerts[o++] = sg; _gbHighVerts[o++] = sb
    _gbHighVerts[o++] = 0; _gbHighVerts[o++] = -1; _gbHighVerts[o++] = 0; _gbHighVerts[o++] = 0; _gbHighVerts[o++] = 0
    _gbHighVerts[o++] = 0; _gbHighVerts[o++] = -1; _gbHighVerts[o++] = 0; _gbHighVerts[o++] = 0; _gbHighVerts[o++] = 0
    _gbHighVerts[o++] = fsr; _gbHighVerts[o++] = fsg; _gbHighVerts[o++] = fsb
    _gbHighVerts[o++] = sky
    gbHighVertsCount++
  }

  const pushGrassHighQuadIndices = () => {
    if (gbHighIdxLen + 6 > _gbHighIdx32.length) _gbHighIdx32 = growUint32(_gbHighIdx32, gbHighIdxLen + 6)
    const vc = gbHighVertsCount - 4
    _gbHighIdx32[gbHighIdxLen++] = vc;     _gbHighIdx32[gbHighIdxLen++] = vc + 1; _gbHighIdx32[gbHighIdxLen++] = vc + 2
    _gbHighIdx32[gbHighIdxLen++] = vc;     _gbHighIdx32[gbHighIdxLen++] = vc + 2; _gbHighIdx32[gbHighIdxLen++] = vc + 3
  }

  ensureTerrainBlendLookup()
  const hasBlendAtlas = typeof atlas?.getBlendUV === 'function'

  const emitTerrainBlendOverlay = (blockId, lx, ly, lz, wx, wz, topY, useCornerSamples) => {
    if (!hasBlendAtlas || ly + 1 >= CHUNK_HEIGHT) return
    const aboveIdx = localIndex(lx, ly + 1, lz)
    if ((effectiveCullMask(idLocal[aboveIdx], metaLocal[aboveIdx]) & 2) !== 0) return

    // One-way overlap priority prevents opposing center creases where two nature blocks meet
    const myPriority = _blendPriorityByBlockNum[blockId] || 0
    let hasAny = false
    for (let d = 0; d < 4; d++) {
      const nId = idLocal[localIndex(lx + _BLEND_CARDINAL_DX[d], ly, lz + _BLEND_CARDINAL_DZ[d])]
      _blendCIds[d] = nId
      const nTex = _blendPriorityByBlockNum[nId] > myPriority ? _blendTexByBlockNum[nId] : null
      _blendCTex[d] = nTex
      if (nTex) hasAny = true
    }
    for (let c = 0; c < 4; c++) {
      const adjA = _blendCIds[_BLEND_CORNER_ADJ_A[c]]
      const adjB = _blendCIds[_BLEND_CORNER_ADJ_B[c]]
      const innerTex = (adjA === adjB && _blendPriorityByBlockNum[adjA] > myPriority) ? _blendTexByBlockNum[adjA] : null
      _blendITex[c] = innerTex
      if (innerTex) hasAny = true

      const nId = idLocal[localIndex(lx + _BLEND_CORNER_DX[c], ly, lz + _BLEND_CORNER_DZ[c])]
      // Relaxed outer corner rule: skip only when both adjacent cardinals are already that exact block
      // (the concave inner-corner bridge handles that case much more aggressively).
      const nTex =
        _blendPriorityByBlockNum[nId] > myPriority &&
        !(nId === adjA && nId === adjB)
          ? _blendTexByBlockNum[nId]
          : null
      _blendKTex[c] = nTex
      if (nTex) hasAny = true
    }
    if (!hasAny) return

    let sr0, sg0, sb0, fsr0, fsg0, fsb0, sky0, sh0
    let sr1, sg1, sb1, fsr1, fsg1, fsb1, sky1, sh1
    let sr2, sg2, sb2, fsr2, fsg2, fsb2, sky2, sh2
    let sr3, sg3, sb3, fsr3, fsg3, fsb3, sky3, sh3
    if (useCornerSamples) {
      sh0 = _cornerAOs[0]; sr0 = _cornerStatic[0]; sg0 = _cornerStatic[1]; sb0 = _cornerStatic[2]
      fsr0 = _cornerStaticFlash[0]; fsg0 = _cornerStaticFlash[1]; fsb0 = _cornerStaticFlash[2]; sky0 = _cornerSky[0]
      sh1 = _cornerAOs[1]; sr1 = _cornerStatic[3]; sg1 = _cornerStatic[4]; sb1 = _cornerStatic[5]
      fsr1 = _cornerStaticFlash[3]; fsg1 = _cornerStaticFlash[4]; fsb1 = _cornerStaticFlash[5]; sky1 = _cornerSky[1]
      sh2 = _cornerAOs[2]; sr2 = _cornerStatic[6]; sg2 = _cornerStatic[7]; sb2 = _cornerStatic[8]
      fsr2 = _cornerStaticFlash[6]; fsg2 = _cornerStaticFlash[7]; fsb2 = _cornerStaticFlash[8]; sky2 = _cornerSky[2]
      sh3 = _cornerAOs[3]; sr3 = _cornerStatic[9]; sg3 = _cornerStatic[10]; sb3 = _cornerStatic[11]
      fsr3 = _cornerStaticFlash[9]; fsg3 = _cornerStaticFlash[10]; fsb3 = _cornerStaticFlash[11]; sky3 = _cornerSky[3]
    } else {
      const sR = hasStatic ? staticR[aboveIdx] : 0
      const sG = hasStatic ? staticG[aboveIdx] : 0
      const sB = hasStatic ? staticB[aboveIdx] : 0
      const fR = hasFlashStatic ? flashStaticR[aboveIdx] : 0
      const fG = hasFlashStatic ? flashStaticG[aboveIdx] : 0
      const fB = hasFlashStatic ? flashStaticB[aboveIdx] : 0
      const sk = hasSkyLight ? (skyLightLocal[aboveIdx] / 15.0) : 0
      sh0 = sh1 = sh2 = sh3 = 1.0
      sr0 = sr1 = sr2 = sr3 = sR
      sg0 = sg1 = sg2 = sg3 = sG
      sb0 = sb1 = sb2 = sb3 = sB
      fsr0 = fsr1 = fsr2 = fsr3 = fR
      fsg0 = fsg1 = fsg2 = fsg3 = fG
      fsb0 = fsb1 = fsb2 = fsb3 = fB
      sky0 = sky1 = sky2 = sky3 = sk
    }

    const pushBlendQuad = (uv, rot, yBias, flipU) => {
      const vy = ly + topY + yBias
      const r0 = flipU ? (rot[0] ^ 1) : rot[0]
      const r2 = flipU ? (rot[2] ^ 1) : rot[2]
      const r4 = flipU ? (rot[4] ^ 1) : rot[4]
      const r6 = flipU ? (rot[6] ^ 1) : rot[6]
      pushOpaqueVert(wx,     vy, wz,     r0 ? uv.u1 : uv.u0, rot[1] ? uv.v1 : uv.v0, -1, -1, sh0, sr0, sg0, sb0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, fsr0, fsg0, fsb0, sky0, 8, 0)
      pushOpaqueVert(wx,     vy, wz + 1, r2 ? uv.u1 : uv.u0, rot[3] ? uv.v1 : uv.v0, -1, -1, sh1, sr1, sg1, sb1, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, fsr1, fsg1, fsb1, sky1, 8, 0)
      pushOpaqueVert(wx + 1, vy, wz + 1, r4 ? uv.u1 : uv.u0, rot[5] ? uv.v1 : uv.v0, -1, -1, sh2, sr2, sg2, sb2, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, fsr2, fsg2, fsb2, sky2, 8, 0)
      pushOpaqueVert(wx + 1, vy, wz,     r6 ? uv.u1 : uv.u0, rot[7] ? uv.v1 : uv.v0, -1, -1, sh3, sr3, sg3, sb3, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, fsr3, fsg3, fsb3, sky3, 8, 0)
      pushOpaqueQuadIndices()
    }

    // Helper: count how many cardinal sides match a given blend texture (3+ = surrounded strip/island)
    const countCardinalTex = (tex) => {
      let n = 0
      if (_blendCTex[0] === tex) n++
      if (_blendCTex[1] === tex) n++
      if (_blendCTex[2] === tex) n++
      if (_blendCTex[3] === tex) n++
      return n
    }

    // Cardinal neighbors (16 variants x U-flip = 32 uncorrelated silhouettes; heavy tier 8..15 when surrounded)
    for (let d = 0; d < 4; d++) {
      const nTex = _blendCTex[d]
      if (!nTex) continue
      const h = blendMix32(wx, ly, wz, d)
      const isSurrounded = countCardinalTex(nTex) >= 3
      const variant = isSurrounded ? (8 + (h & 7)) : (h & 15)
      const flipU = ((h >>> 4) & 1) === 1
      const uv = atlas.getBlendUV(nTex, 'edge', variant)
      if (!uv) continue
      pushBlendQuad(uv, _BLEND_EDGE_UV_ROT[d], 0.0022 + d * 0.00028, flipU)
    }

    // Inner (concave L-junction) corners: rounds & bridges sharp 90-degree corners where nature wraps 2 sides
    for (let c = 0; c < 4; c++) {
      const nTex = _blendITex[c]
      if (!nTex) continue
      const h = blendMix32(wx, ly, wz, 32 + c)
      const isSurrounded = countCardinalTex(nTex) >= 3
      const variant = isSurrounded ? (8 + (h & 7)) : (h & 15)
      const uv = atlas.getBlendUV(nTex, 'inner', variant)
      if (!uv) continue
      pushBlendQuad(uv, _BLEND_CORNER_UV_ROT[c], 0.0034 + c * 0.00028, false)
    }

    // Diagonal outer corners (relaxed rule so mixed nature/hard corners also break up cleanly)
    for (let c = 0; c < 4; c++) {
      const nTex = _blendKTex[c]
      if (!nTex) continue
      const h = blendMix32(wx, ly, wz, 16 + c)
      const variant = h & 15
      const uv = atlas.getBlendUV(nTex, 'corner', variant)
      if (!uv) continue
      pushBlendQuad(uv, _BLEND_CORNER_UV_ROT[c], 0.0046 + c * 0.00028, false)
    }
  }

  // Coplanar overlay quad for seed-continuous asphalt damage (cracks, dips, chips, potholes).
  // Copies exact base face UVs from the just-pushed cube top quad so directional stripes stay aligned.
  // Sits at yBias = 0.0012 (above road face 1.0, below terrain blend overlays 0.0022..0.00485).
  const emitAsphaltDamageOverlay = (blockId, lx, ly, lz, wx, wz) => {
    if (!_asphaltOverlayByBlockNum[blockId] || ly + 1 >= CHUNK_HEIGHT) return
    const aboveIdx = localIndex(lx, ly + 1, lz)
    if ((effectiveCullMask(idLocal[aboveIdx], metaLocal[aboveIdx]) & 2) !== 0) return
    const qBase = ovLen - 100
    if (qBase < 0) return
    const u0 = _oVerts[qBase + 3], v0 = _oVerts[qBase + 4]
    const u1 = _oVerts[qBase + 28], v1 = _oVerts[qBase + 29]
    const u2 = _oVerts[qBase + 53], v2 = _oVerts[qBase + 54]
    const u3 = _oVerts[qBase + 78], v3 = _oVerts[qBase + 79]
    const vy = ly + 1.0012
    pushOpaqueVert(wx,     vy, wz,     u0, v0, -4.0, -2.0, _cornerAOs[0], _cornerStatic[0], _cornerStatic[1], _cornerStatic[2], 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, _cornerStaticFlash[0], _cornerStaticFlash[1], _cornerStaticFlash[2], _cornerSky[0], 8, 0)
    pushOpaqueVert(wx,     vy, wz + 1, u1, v1, -4.0, -2.0, _cornerAOs[1], _cornerStatic[3], _cornerStatic[4], _cornerStatic[5], 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, _cornerStaticFlash[3], _cornerStaticFlash[4], _cornerStaticFlash[5], _cornerSky[1], 8, 0)
    pushOpaqueVert(wx + 1, vy, wz + 1, u2, v2, -4.0, -2.0, _cornerAOs[2], _cornerStatic[6], _cornerStatic[7], _cornerStatic[8], 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, _cornerStaticFlash[6], _cornerStaticFlash[7], _cornerStaticFlash[8], _cornerSky[2], 8, 0)
    pushOpaqueVert(wx + 1, vy, wz,     u3, v3, -4.0, -2.0, _cornerAOs[3], _cornerStatic[9], _cornerStatic[10], _cornerStatic[11], 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, _cornerStaticFlash[9], _cornerStaticFlash[10], _cornerStaticFlash[11], _cornerSky[3], 8, 0)
    pushOpaqueQuadIndices()
  }

  const grungeDimScale = getWallGrungeDimScale(world)
  const grungeSeedShiftU = ((world?.seed | 0) & 15) / 16.0

  const sampleBlockIdSafe = (sx, sy, sz) => {
    if (sy < 0 || sy >= CHUNK_HEIGHT) return 0
    if (sx >= -1 && sx <= CHUNK_WIDTH && sz >= -1 && sz <= CHUNK_DEPTH) {
      return idLocal[localIndex(sx, sy, sz)]
    }
    return world.getBlockInt ? (world.getBlockInt(baseX + sx, sy, baseZ + sz) || 0) : 0
  }
  const sampleBlockMetaSafe = (sx, sy, sz) => {
    if (sy < 0 || sy >= CHUNK_HEIGHT) return 0
    if (sx >= -1 && sx <= CHUNK_WIDTH && sz >= -1 && sz <= CHUNK_DEPTH) {
      return metaLocal[localIndex(sx, sy, sz)]
    }
    return world.getBlockMetaInt ? (world.getBlockMetaInt(baseX + sx, sy, baseZ + sz) || 0) : 0
  }

  const _grCornerOps = new Float32Array(4)
  const _GR_ORIENT_WALL = 1.0
  const _GR_ORIENT_TOP = 0.58
  const _GR_ORIENT_BOTTOM = 0.80

  // Continuous world-space deterioration overlays (dirt -> rust -> blood) sampled via gl.REPEAT.
  // Blends symmetrically across BOTH coplanar block borders (e.g. rust-only next to dirt-only)
  // AND perpendicular exposed corners (floors, ledges, ceilings, overhangs) so no hard cutoffs appear.
  const emitWallGrungeOverlay = (blockId, face, faceIdx, lx, ly, lz, wx, wz, diag02, diag13) => {
    if (!grungeDimScale) return
    if (!_isGrungeReceiverByBlockNum[blockId]) return
    const qBase = ovLen - 100
    if (qBase < 0) return

    const nx = face.dx
    const ny = face.dy
    const nz = face.dz
    const oppBit = OPPOSITE_FACE_BIT[faceIdx]
    const invSpan = 1.0 / 8.0

    // Extra wear down in Substructure Deck G1 parking garage (y <= 14)
    const isGarageDeck = grungeDimScale.isSubstructure && ly <= 14
    const deckDirtBoost = isGarageDeck ? 1.32 : 1.0
    const deckRustBoost = isGarageDeck ? 1.36 : 1.0
    const deckBloodBoost = isGarageDeck ? 1.25 : 1.0

    const getExposedReceiverId = (bx, by, bz, fnx, fny, fnz, fOppBit) => {
      if (by < 0 || by >= CHUNK_HEIGHT) return -1
      const id = sampleBlockIdSafe(bx, by, bz)
      if (!_isGrungeReceiverByBlockNum[id]) return -1
      const fx = bx + fnx
      const fy = by + fny
      const fz = bz + fnz
      if (fy >= 0 && fy < CHUNK_HEIGHT) {
        if ((effectiveCullMask(sampleBlockIdSafe(fx, fy, fz), sampleBlockMetaSafe(fx, fy, fz)) & fOppBit) !== 0) return -1
      }
      return id
    }

    const getLayerWeight = (id, layerIdx) => {
      const g = _grungeByBlockNum[id]
      if (!g) return 0
      return layerIdx === 0 ? g.dirt : (layerIdx === 1 ? g.rust : g.blood)
    }

    const computeCornerOpacity = (layerIdx, fc, dimLayerScale, deckBoost, contactBoost) => {
      let sum = 0
      let cnt = 0
      let hasContact = false

      if (ny === 0) {
        // Vertical wall face: blend across 4 coplanar wall blocks + 2 perpendicular floor/ceiling blocks meeting this edge
        const tx = nz !== 0 ? (fc.x ? 1 : -1) : 0
        const tz = nx !== 0 ? (fc.z ? 1 : -1) : 0
        const sy = fc.y ? 1 : -1

        const id0 = blockId
        sum += getLayerWeight(id0, layerIdx) * _GR_ORIENT_WALL; cnt++

        const id1 = getExposedReceiverId(lx + tx, ly, lz + tz, nx, ny, nz, oppBit)
        if (id1 >= 0) { sum += getLayerWeight(id1, layerIdx) * _GR_ORIENT_WALL; cnt++ }

        const id2 = getExposedReceiverId(lx, ly + sy, lz, nx, ny, nz, oppBit)
        if (id2 >= 0) { sum += getLayerWeight(id2, layerIdx) * _GR_ORIENT_WALL; cnt++ }

        const id3 = getExposedReceiverId(lx + tx, ly + sy, lz + tz, nx, ny, nz, oppBit)
        if (id3 >= 0) { sum += getLayerWeight(id3, layerIdx) * _GR_ORIENT_WALL; cnt++ }

        // Perpendicular floor (sy === -1) or ceiling/overhang (sy === +1) directly touching this wall edge
        const perpNy = -sy
        const perpOppBit = sy === -1 ? 2 : 1
        const perpOrient = sy === -1 ? _GR_ORIENT_TOP : _GR_ORIENT_BOTTOM
        const pId0 = getExposedReceiverId(lx + nx, ly + sy, lz + nz, 0, perpNy, 0, perpOppBit)
        if (pId0 >= 0) { sum += getLayerWeight(pId0, layerIdx) * perpOrient; cnt++; hasContact = true }
        const pId1 = getExposedReceiverId(lx + nx + tx, ly + sy, lz + nz + tz, 0, perpNy, 0, perpOppBit)
        if (pId1 >= 0) { sum += getLayerWeight(pId1, layerIdx) * perpOrient; cnt++; hasContact = true }
      } else {
        // Horizontal top (+Y) or bottom/overhang (-Y) face: blend across 4 coplanar blocks + touching vertical walls
        const sx = fc.x ? 1 : -1
        const sz = fc.z ? 1 : -1
        const selfOrient = ny === 1 ? _GR_ORIENT_TOP : _GR_ORIENT_BOTTOM

        sum += getLayerWeight(blockId, layerIdx) * selfOrient; cnt++

        const id1 = getExposedReceiverId(lx + sx, ly, lz, 0, ny, 0, oppBit)
        if (id1 >= 0) { sum += getLayerWeight(id1, layerIdx) * selfOrient; cnt++ }

        const id2 = getExposedReceiverId(lx, ly, lz + sz, 0, ny, 0, oppBit)
        if (id2 >= 0) { sum += getLayerWeight(id2, layerIdx) * selfOrient; cnt++ }

        const id3 = getExposedReceiverId(lx + sx, ly, lz + sz, 0, ny, 0, oppBit)
        if (id3 >= 0) { sum += getLayerWeight(id3, layerIdx) * selfOrient; cnt++ }

        // Touching vertical wall/riser faces sharing this exact corner crease (floors meeting walls, overhangs meeting walls)
        const wy = ly + ny
        const oppX = sx > 0 ? 16 : 32 // neighbor wall faces -sx
        const oppZ = sz > 0 ? 4 : 8   // neighbor wall faces -sz
        const wX0 = getExposedReceiverId(lx + sx, wy, lz, -sx, 0, 0, oppX)
        if (wX0 >= 0) { sum += getLayerWeight(wX0, layerIdx) * _GR_ORIENT_WALL; cnt++; hasContact = true }
        const wX1 = getExposedReceiverId(lx + sx, wy, lz + sz, -sx, 0, 0, oppX)
        if (wX1 >= 0) { sum += getLayerWeight(wX1, layerIdx) * _GR_ORIENT_WALL; cnt++; hasContact = true }
        const wZ0 = getExposedReceiverId(lx, wy, lz + sz, 0, 0, -sz, oppZ)
        if (wZ0 >= 0) { sum += getLayerWeight(wZ0, layerIdx) * _GR_ORIENT_WALL; cnt++; hasContact = true }
        const wZ1 = getExposedReceiverId(lx + sx, wy, lz + sz, 0, 0, -sz, oppZ)
        if (wZ1 >= 0) { sum += getLayerWeight(wZ1, layerIdx) * _GR_ORIENT_WALL; cnt++; hasContact = true }
      }

      if (cnt === 0) return 0
      const op = (sum / cnt) * dimLayerScale * deckBoost * (hasContact ? contactBoost : 1.0)
      return op > 0.95 ? 0.95 : op
    }

    const pushGrungeLayer = (layerIdx, layerCode, dimLayerScale, deckBoost, contactBoost, normBias) => {
      if (dimLayerScale <= 0.005) return

      let maxOp = 0
      for (let c = 0; c < 4; c++) {
        const op = computeCornerOpacity(layerIdx, face.corners[c], dimLayerScale, deckBoost, contactBoost)
        _grCornerOps[c] = op
        if (op > maxOp) maxOp = op
      }
      if (maxOp <= 0.015) return

      const needFloats = (grVertsCount + 4) * 25
      if (needFloats > _grVerts.length) _grVerts = growFloat32(_grVerts, needFloats)
      if (grIdxLen + 6 > _grIdx32.length) _grIdx32 = growUint32(_grIdx32, grIdxLen + 6)

      const dstBase = grVertsCount * 25
      const ox = nx * normBias
      const oy = ny * normBias
      const oz = nz * normBias

      for (let c = 0; c < 4; c++) {
        const sOff = qBase + c * 25
        const dOff = dstBase + c * 25
        const fc = face.corners[c]
        for (let k = 0; k < 25; k++) _grVerts[dOff + k] = _oVerts[sOff + k]
        _grVerts[dOff] = _oVerts[sOff] + ox
        const vy = _oVerts[sOff + 1] + oy
        _grVerts[dOff + 1] = vy
        _grVerts[dOff + 2] = _oVerts[sOff + 2] + oz
        if (vy < grMinY) grMinY = vy
        if (vy > grMaxY) grMaxY = vy

        // Clean face-aligned chunk-local projection (no diagonal/sideways wall shear).
        // With invSpan = 1/8 and CHUNK_WIDTH = 16, repeats align seamlessly across chunk borders.
        let uCoord, vCoord
        if (ny !== 0) {
          uCoord = (lx + fc.x) * invSpan + grungeSeedShiftU
          vCoord = (lz + fc.z) * invSpan
        } else if (nz !== 0) {
          uCoord = (lx + fc.x) * invSpan + grungeSeedShiftU
          vCoord = -(ly + fc.y) * invSpan
        } else {
          uCoord = (lz + fc.z) * invSpan + grungeSeedShiftU
          vCoord = -(ly + fc.y) * invSpan
        }

        _grVerts[dOff + 3] = uCoord
        _grVerts[dOff + 4] = vCoord
        _grVerts[dOff + 5] = layerCode
        _grVerts[dOff + 6] = -2.0 - _grCornerOps[c]
      }
      if (diag02 > diag13) {
        _grIdx32[grIdxLen++] = grVertsCount
        _grIdx32[grIdxLen++] = grVertsCount + 1
        _grIdx32[grIdxLen++] = grVertsCount + 2
        _grIdx32[grIdxLen++] = grVertsCount
        _grIdx32[grIdxLen++] = grVertsCount + 2
        _grIdx32[grIdxLen++] = grVertsCount + 3
      } else {
        _grIdx32[grIdxLen++] = grVertsCount + 1
        _grIdx32[grIdxLen++] = grVertsCount + 2
        _grIdx32[grIdxLen++] = grVertsCount + 3
        _grIdx32[grIdxLen++] = grVertsCount + 1
        _grIdx32[grIdxLen++] = grVertsCount + 3
        _grIdx32[grIdxLen++] = grVertsCount
      }
      grVertsCount += 4
    }

    // Top faces sit slightly tighter (0.0011..0.0019) so they remain cleanly below terrainBlendOverlay (0.0022+)
    const bDirt = ny === 1 ? 0.0011 : 0.0014
    const bRust = ny === 1 ? 0.0015 : 0.0019
    const bBlood = ny === 1 ? 0.0019 : 0.0024
    pushGrungeLayer(0, -5.0, grungeDimScale.dirt, deckDirtBoost, 1.32, bDirt)
    pushGrungeLayer(1, -6.0, grungeDimScale.rust, deckRustBoost, 1.28, bRust)
    pushGrungeLayer(2, -7.0, grungeDimScale.blood, deckBloodBoost, 1.18, bBlood)
  }

  let curSliceFCount = 0
  let curBlkFCount = -1
  let curBlkLx = -999
  let curBlkLy = -999
  let curBlkLz = -999

  const getBlockFlashers = (blx, bly, blz) => {
    if (curSliceFCount === 0) return 0
    if (curBlkFCount >= 0 && curBlkLx === blx && curBlkLy === bly && curBlkLz === blz) {
      return curBlkFCount
    }
    let c = 0
    for (let sfi = 0; sfi < curSliceFCount; sfi++) {
      const f = _sliceFlashers[sfi]
      if (blx + 2 >= f.minLx && blx - 2 <= f.maxLx && blz + 2 >= f.minLz && blz - 2 <= f.maxLz) {
        _blkFlashers[c++] = f
      }
    }
    curBlkLx = blx
    curBlkLy = bly
    curBlkLz = blz
    curBlkFCount = c
    if (c * 4 > _quadFlashW.length) {
      _quadFlashW = new Float32Array(Math.max(32, c * 8))
    }
    return c
  }

  const applyQuadUniformFlashers = (qStart, bfCount) => {
    if (bfCount <= 0) return
    let best0Idx = -1
    let best1Idx = -1
    let b0 = 0.002
    let b1 = 0.002
    for (let bfi = 0; bfi < bfCount; bfi++) {
      let maxW = 0
      for (let ci = 0; ci < 4; ci++) {
        const w = _quadFlashW[ci * bfCount + bfi]
        if (w > maxW) maxW = w
      }
      if (maxW > b0) {
        b1 = b0; best1Idx = best0Idx; b0 = maxW; best0Idx = bfi
      } else if (maxW > b1) {
        b1 = maxW; best1Idx = bfi
      }
    }
    if (best0Idx === -1) return
    const top0 = _blkFlashers[best0Idx]
    const top1 = best1Idx !== -1 ? _blkFlashers[best1Idx] : null
    const c0 = top0.color
    const c1 = top1?.color
    const p0 = top0.phase
    const r0 = c0 ? c0[0] : 1.0, g0 = c0 ? c0[1] : 1.0, bl0 = c0 ? c0[2] : 1.0
    const p1 = top1 ? top1.phase : -2.0
    const r1 = c1 ? c1[0] : 1.0, g1 = c1 ? c1[1] : 1.0, bl1 = c1 ? c1[2] : 1.0
    const buf = _oVerts
    for (let ci = 0; ci < 4; ci++) {
      const w0 = _quadFlashW[ci * bfCount + best0Idx]
      const w1 = best1Idx !== -1 ? _quadFlashW[ci * bfCount + best1Idx] : 0.0
      const vOff = qStart + ci * 25
      buf[vOff + 11] = w0; buf[vOff + 12] = p0
      buf[vOff + 13] = r0; buf[vOff + 14] = g0; buf[vOff + 15] = bl0
      buf[vOff + 16] = w1; buf[vOff + 17] = p1
      buf[vOff + 18] = r1; buf[vOff + 19] = g1; buf[vOff + 20] = bl1
    }
  }

  const emitBox = (
    wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B,
    x0, y0, z0, x1, y1, z1, tileUV, rotY = 0, subU0 = 0, subV0 = 0, subU1 = 1, subV1 = 1, emissiveFace = false, screenAnimMode = 0, skipFaceMask = 0
  ) => {
    let ax0 = x0; let az0 = z0; let ax1 = x1; let az1 = z1
    const r = rotY & 3
    if (r === 1) {
      ax0 = 1 - z1; ax1 = 1 - z0; az0 = x0; az1 = x1
    } else if (r === 2) {
      ax0 = 1 - x1; ax1 = 1 - x0; az0 = 1 - z1; az1 = 1 - z0
    } else if (r === 3) {
      ax0 = z0; ax1 = z1; az0 = 1 - x1; az1 = 1 - x0
    }

    const uSpan = tileUV.u1 - tileUV.u0
    const vSpan = tileUV.v1 - tileUV.v0
    const uMin = tileUV.u0 + subU0 * uSpan
    const uMax = tileUV.u0 + subU1 * uSpan
    const vMin = tileUV.v0 + subV0 * vSpan
    const vMax = tileUV.v0 + subV1 * vSpan

    const useScreenUV = emissiveFace && screenAnimMode > 0
    const blx = wx - baseX
    const blz = wz - baseZ
    const bfCount = emissiveFace ? 0 : getBlockFlashers(blx, ly, blz)

    if (ovLen + 24 * 25 > _oVerts.length) _oVerts = growFloat32(_oVerts, ovLen + 24 * 25)
    if (oiLen + 36 > _oIdx.length) _oIdx = growUint32(_oIdx, oiLen + 36)

    let quadCorner = 0
    const pushV = (cx, cy, cz, u, v, sh, fnx, fny, fnz, su = 0, sv = 0) => {
      const boxNFlag = encodeFaceNormalId(fnx, fny, fnz)
      if (emissiveFace) {
        pushOpaqueVert(
          wx + cx, ly + cy, wz + cz, u, v, u, v, sh,
          0, 0, 0, -1.0, -1.0, 0.95, 1.0, 1.0, screenAnimMode, -2.0,
          useScreenUV ? su : l1R,
          useScreenUV ? sv : l1G,
          useScreenUV ? 1.0 : l1B,
          0, 0, 0, 0,
          boxNFlag, 0
        )
        return
      }
      const ci = quadCorner++
      const vLight = sampleModelVertexLightAndAO(
        lc, _blkFlashers, bfCount,
        blx, ly, blz,
        cx, cy, cz,
        fnx, fny, fnz,
        false, false, _mvOut,
        bfCount > 0 ? _quadFlashW : null,
        bfCount > 0 ? ci * bfCount : 0
      )
      pushOpaqueVert(
        wx + cx, ly + cy, wz + cz, u, v, -1.0, -1.0, sh * vLight.ao,
        vLight.sr, vLight.sg, vLight.sb,
        0.0, -2.0, 1.0, 1.0, 1.0,
        0.0, -2.0, 1.0, 1.0, 1.0,
        vLight.fsr, vLight.fsg, vLight.fsb, vLight.sky,
        boxNFlag, 0
      )
    }

    const finishBoxFace = () => {
      if (!emissiveFace && bfCount > 0) applyQuadUniformFlashers(ovLen - 100, bfCount)
      quadCorner = 0
      pushOpaqueQuadIndices()
    }

    // +Y (bit 1)
    if ((skipFaceMask & 1) === 0) {
      pushV(ax0, y1, az0, uMin, vMin, 1.00, 0, 1, 0, 0, 0); pushV(ax0, y1, az1, uMin, vMax, 1.00, 0, 1, 0, 0, 1)
      pushV(ax1, y1, az1, uMax, vMax, 1.00, 0, 1, 0, 1, 1); pushV(ax1, y1, az0, uMax, vMin, 1.00, 0, 1, 0, 1, 0)
      finishBoxFace()
    }
    // -Y (bit 2)
    if ((skipFaceMask & 2) === 0) {
      pushV(ax0, y0, az0, uMin, vMax, 0.80, 0, -1, 0, 0, 0); pushV(ax1, y0, az0, uMax, vMax, 0.80, 0, -1, 0, 1, 0)
      pushV(ax1, y0, az1, uMax, vMin, 0.80, 0, -1, 0, 1, 1); pushV(ax0, y0, az1, uMin, vMin, 0.80, 0, -1, 0, 0, 1)
      finishBoxFace()
    }
    // +Z (bit 4)
    if ((skipFaceMask & 4) === 0) {
      pushV(ax0, y0, az1, uMin, vMax, 0.94, 0, 0, 1, 0, 0); pushV(ax1, y0, az1, uMax, vMax, 0.94, 0, 0, 1, 1, 0)
      pushV(ax1, y1, az1, uMax, vMin, 0.94, 0, 0, 1, 1, 1); pushV(ax0, y1, az1, uMin, vMin, 0.94, 0, 0, 1, 0, 1)
      finishBoxFace()
    }
    // -Z (bit 8)
    if ((skipFaceMask & 8) === 0) {
      pushV(ax1, y0, az0, uMin, vMax, 0.88, 0, 0, -1, 0, 0); pushV(ax0, y0, az0, uMax, vMax, 0.88, 0, 0, -1, 1, 0)
      pushV(ax0, y1, az0, uMax, vMin, 0.88, 0, 0, -1, 1, 1); pushV(ax1, y1, az0, uMin, vMin, 0.88, 0, 0, -1, 0, 1)
      finishBoxFace()
    }
    // +X (bit 16)
    if ((skipFaceMask & 16) === 0) {
      pushV(ax1, y0, az1, uMin, vMax, 0.91, 1, 0, 0, 0, 0); pushV(ax1, y0, az0, uMax, vMax, 0.91, 1, 0, 0, 1, 0)
      pushV(ax1, y1, az0, uMax, vMin, 0.91, 1, 0, 0, 1, 1); pushV(ax1, y1, az1, uMin, vMin, 0.91, 1, 0, 0, 0, 1)
      finishBoxFace()
    }
    // -X (bit 32)
    if ((skipFaceMask & 32) === 0) {
      pushV(ax0, y0, az0, uMin, vMax, 0.85, -1, 0, 0, 0, 0); pushV(ax0, y0, az1, uMax, vMax, 0.85, -1, 0, 0, 1, 0)
      pushV(ax0, y1, az1, uMax, vMin, 0.85, -1, 0, 0, 1, 1); pushV(ax0, y1, az0, uMin, vMin, 0.85, -1, 0, 0, 0, 1)
      finishBoxFace()
    }
  }

  const cData = chunk.data
  const cMeta = chunk.meta
  const pipeId = BLOCKS.PIPE

  const hasWorldPipe = (px, py, pz) =>
    pipeId > 0 && py >= 0 && py < CHUNK_HEIGHT && world.getBlock(px, py, pz) === pipeId

  const isStraightCornerFeed = (nx, ny, nz, axis, dir, otherAxis) => {
    const bx = nx + (axis === 1 ? dir : 0)
    const by = ny + (axis === 0 ? dir : 0)
    const bz = nz + (axis === 2 ? dir : 0)
    const hasBehind = hasWorldPipe(bx, by, bz)
    const nAxis = world.getBlockMeta(nx, ny, nz) & 3
    if (!hasBehind && nAxis !== axis) return false
    if (otherAxis === 1 && (hasWorldPipe(nx + 1, ny, nz) || hasWorldPipe(nx - 1, ny, nz))) return false
    if (otherAxis === 2 && (hasWorldPipe(nx, ny, nz + 1) || hasWorldPipe(nx, ny, nz - 1))) return false
    if (otherAxis === 0 && (hasWorldPipe(nx, ny + 1, nz) || hasWorldPipe(nx, ny - 1, nz))) return false
    return true
  }

  for (let ly = 0; ly <= maxBuildY; ly++) {
    // Pre-filter flashers whose reachable Y range can touch [ly - 2 .. ly + 2]
    let sliceFCount = 0
    if (fCount > 0) {
      for (let fi = 0; fi < fCount; fi++) {
        const f = flashers[fi]
        if (ly + 2 >= f.minLy && ly - 2 <= f.maxLy) {
          _sliceFlashers[sliceFCount++] = f
        }
      }
    }
    curSliceFCount = sliceFCount
    curBlkFCount = -1

    const yOff = ly << 8
    for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
      const zOff = yOff + (lz << 4)
      for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
        const idx = zOff + lx
        const blockId = cData[idx]
        if (blockId === 0) {
          if (pipeId > 0 && lc.hasAdjacentPipes) {
            const pPX = idLocal[localIndex(lx + 1, ly, lz)] === pipeId
            const pNX = idLocal[localIndex(lx - 1, ly, lz)] === pipeId
            const pPZ = idLocal[localIndex(lx, ly, lz + 1)] === pipeId
            const pNZ = idLocal[localIndex(lx, ly, lz - 1)] === pipeId
            const pPY = ly + 1 < CHUNK_HEIGHT && idLocal[localIndex(lx, ly + 1, lz)] === pipeId
            const pNY = ly > 0 && idLocal[localIndex(lx, ly - 1, lz)] === pipeId

            const count =
              (pPX ? 1 : 0) + (pNX ? 1 : 0) +
              (pPZ ? 1 : 0) + (pNZ ? 1 : 0) +
              (pPY ? 1 : 0) + (pNY ? 1 : 0)

            if (count === 2) {
              const xSingle = pPX !== pNX
              const zSingle = pPZ !== pNZ
              const ySingle = pPY !== pNY
              if ((xSingle && zSingle) || (xSingle && ySingle) || (zSingle && ySingle)) {
                const wx = baseX + lx
                const wz = baseZ + lz
                let axA = 0, dirA = 0, axB = 0, dirB = 0
                if (xSingle && zSingle) {
                  axA = 1; dirA = pPX ? 1 : -1
                  axB = 2; dirB = pPZ ? 1 : -1
                } else if (xSingle && ySingle) {
                  axA = 1; dirA = pPX ? 1 : -1
                  axB = 0; dirB = pPY ? 1 : -1
                } else {
                  axA = 2; dirA = pPZ ? 1 : -1
                  axB = 0; dirB = pPY ? 1 : -1
                }

                const nAx = wx + (axA === 1 ? dirA : 0)
                const nAy = ly + (axA === 0 ? dirA : 0)
                const nAz = wz + (axA === 2 ? dirA : 0)
                const nBx = wx + (axB === 1 ? dirB : 0)
                const nBy = ly + (axB === 0 ? dirB : 0)
                const nBz = wz + (axB === 2 ? dirB : 0)

                if (
                  isStraightCornerFeed(nAx, nAy, nAz, axA, dirA, axB) &&
                  isStraightCornerFeed(nBx, nBy, nBz, axB, dirB, axA)
                ) {
                  const pipeDef = Registry.getBlock(pipeId)
                  const tileUV = atlas.getUV((pipeDef?.faces?.all || {}).texture || pipeDef?.texture)
                  const selfIdx = localIndex(lx, ly, lz)
                  const sr = staticR[selfIdx]
                  const sg = staticG[selfIdx]
                  const sb = staticB[selfIdx]
                  curFsR = flashStaticR[selfIdx]
                  curFsG = flashStaticG[selfIdx]
                  curFsB = flashStaticB[selfIdx]

                  const { w0: l0W, p0: l0P, r0: l0R, g0: l0G, b0: l0B, w1: l1W, p1: l1P, r1: l1R, g1: l1G, b1: l1B } =
                    pickTop2Flashers(flashers, fCount, selfIdx, _flashOut, lx, ly, lz)

                  const pMin = 0.34
                  const pMax = 0.66
                  emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.28, 0.28, 0.28, 0.72, 0.72, 0.72, tileUV, 0, 0.52, 0.02, 0.98, 0.48)
                  if (pPX) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.5, pMin, pMin, 1.0, pMax, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                  if (pNX) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0, pMin, pMin, 0.5, pMax, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                  if (pPY) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, 0.5, pMin, pMax, 1.0, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                  if (pNY) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, 0.0, pMin, pMax, 0.5, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                  if (pPZ) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, pMin, 0.5, pMax, pMax, 1.0, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                  if (pNZ) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, pMin, 0.0, pMax, pMax, 0.5, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                }
              }
            }
          }
          continue
        }

        const def = Registry.getBlock(blockId)
        if (!def || def.shape === 'none') continue
        const bMeta = blockRenderMeta[blockId]

        const meta = cMeta[idx]
        const wx = baseX + lx
        const wz = baseZ + lz
        const isForceFullLight = bMeta.isForceFullLight
        const isFlashing = bMeta.isFlashing
        const isLightsOutOff = bMeta.isLightsOutOff
        const isEmissive = bMeta.isEmissive
        const selfPhase = (isEmissive || isLightsOutOff)
          ? (isFlashing ? getConnectedFlashingAnchor(world, wx, ly, wz, blockId).phase : (isLightsOutOff ? -0.25 : (isForceFullLight ? -2.0 : -1.0)))
          : -1.0
        const selfLevel = bMeta.selfLevel

        const isTopEntityShaft = Boolean(
          bMeta.hasTopEntityShaft &&
          ly + 1 < CHUNK_HEIGHT &&
          cData[idx + 256] === blockId
        )
        if (def.entityRender && !isTopEntityShaft) {
          if (def.customMesh === 'classic_car' || def.customMesh === 'velum_utility_truck' || def.customMesh === 'mail_truck' || (meta & 8) === 0) {
            blockEntities.push({ x: wx, y: ly, z: wz, blockId, meta })
          }
          continue
        }

        const rawModel = isTopEntityShaft ? bMeta.shaftRawModel : bMeta.rawModel
        if (rawModel && (isTopEntityShaft || shouldUseBlockModel(def, rawModel, meta))) {
          const facing = def.directional ? (meta & 3) : 0
          const allowFlat = Boolean(def.placement?.allowFlat)
          const flatMode = allowFlat && (meta & 4) !== 0 ? ((meta & 8) !== 0 ? 2 : 1) : 0
          const flatAxis = allowFlat ? (def.placement?.flatAxis || 'x') : 'x'
          const modelQuads = extractBlockModelQuads(rawModel, facing, flatMode, flatAxis)
          if (modelQuads.length > 0) {
            const variantIdx = !isTopEntityShaft && bMeta.variantTextures
              ? pickBlockVariantIndex(wx, ly, wz, bMeta.variantTextures.length)
              : 0
            const isLockdownRed = world?.dimension === 'lockdown' && Boolean(bMeta.explicitRedTex)
            const resolvedModel = getResolvedModelQuads(blockId, def, bMeta, meta, modelQuads, atlas, isTopEntityShaft, variantIdx, isLockdownRed)
            const rQuads = resolvedModel.quads
            const rqLen = rQuads.length
            if (rqLen === 0) continue

            const selfIdx = (lx + 1) + (lz + 1) * LW + ly * LW * LD

            let occMask = 0
            if (!isTopEntityShaft) {
              if (ly + 1 < CHUNK_HEIGHT && (effectiveCullMask(idLocal[selfIdx + LW * LD], metaLocal[selfIdx + LW * LD]) & 2)) occMask |= 1
              if (ly > 0 && (effectiveCullMask(idLocal[selfIdx - LW * LD], metaLocal[selfIdx - LW * LD]) & 1)) occMask |= 2
              if (effectiveCullMask(idLocal[selfIdx + LW], metaLocal[selfIdx + LW]) & 8) occMask |= 4
              if (effectiveCullMask(idLocal[selfIdx - LW], metaLocal[selfIdx - LW]) & 4) occMask |= 8
              if (effectiveCullMask(idLocal[selfIdx + 1], metaLocal[selfIdx + 1]) & 32) occMask |= 16
              if (effectiveCullMask(idLocal[selfIdx - 1], metaLocal[selfIdx - 1]) & 16) occMask |= 32
              if (occMask === 63 && resolvedModel.isFullySealedShell) continue
            }

            const isCross = def.shape === 'cross'
            let heightScale = 1.0
            let jx = 0
            let jz = 0
            if (isCross) {
              if (Array.isArray(def.heightVariants) && def.heightVariants.length > 0) {
                heightScale = def.heightVariants[meta % def.heightVariants.length]
                if (heightScale > 1.0 && ly + 1 < CHUNK_HEIGHT && cData[idx + 256] !== 0) {
                  heightScale = 0.96
                }
              } else if (def.growable) {
                const stageHeights = [0.82, 0.92, 0.98, 1.0]
                heightScale = stageHeights[Math.min(stageHeights.length - 1, meta)]
              }
              if (def.variableHeight) {
                jx = (lightPhaseHash(wx, ly, wz) - 0.5) * 0.14
                jz = (lightPhaseHash(wx + 17, ly, wz - 31) - 0.5) * 0.14
              }
            }

            const modelWetBit = _dynWetByBlockNum[blockId] ? 8 : 0
            const modelMatByte = _dynMatByBlockNum[blockId] || 0
            const usePassthrough = lightPassthroughTable[blockId] !== 0
            const useSmoothSolidModel = !usePassthrough && (def.id === 'forest_path' || (def.solid && def.shape === 'cube' && resolvedModel.isFullySealedShell))
            const useVertexLitModel = usePassthrough || useSmoothSolidModel
            const useFastHang = usePassthrough && bMeta.isFastHangDecor && !isCross
            if (useFastHang) {
              // Thin non-solid ceiling-hanging decor (e.g. party_bunting) lives inside one open air cell:
              // sample lighting + top-2 flashers once per block instead of per unique vertex across dozens of tiny pennant quads.
              let lightIdx = selfIdx
              let lightLy = ly
              if (lightBlockLocal[lightIdx] !== 0 && ly > 0) {
                const belowIdx = selfIdx - LW * LD
                if (lightBlockLocal[belowIdx] === 0) {
                  lightIdx = belowIdx
                  lightLy = ly - 1
                }
              }
              const hSr = staticR[lightIdx], hSg = staticG[lightIdx], hSb = staticB[lightIdx]
              const hFsr = flashStaticR[lightIdx], hFsg = flashStaticG[lightIdx], hFsb = flashStaticB[lightIdx]
              const hSky = hasSkyLight ? (skyLightLocal[lightIdx] / 15.0) : 0.0
              let hW0 = 0.0, hP0 = -2.0, hR0 = 1.0, hG0 = 1.0, hB0 = 1.0
              let hW1 = 0.0, hP1 = -2.0, hR1 = 1.0, hG1 = 1.0, hB1 = 1.0
              if (fCount > 0) {
                const top = pickTop2Flashers(flashers, fCount, lightIdx, _flashOut, lx, lightLy, lz)
                hW0 = top.w0; hP0 = top.p0; hR0 = top.r0; hG0 = top.g0; hB0 = top.b0
                hW1 = top.w1; hP1 = top.p1; hR1 = top.r1; hG1 = top.g1; hB1 = top.b1
              }
              const needVerts = ovLen + rqLen * 100
              const needIdx = oiLen + rqLen * 6
              if (needVerts > _oVerts.length) _oVerts = growFloat32(_oVerts, needVerts)
              if (needIdx > _oIdx.length) _oIdx = growUint32(_oIdx, needIdx)
              ensureOMetaCap(((ovLen / 25) | 0) + rqLen * 4)
              const buf = _oVerts
              for (let qi = 0; qi < rqLen; qi++) {
                const rq = rQuads[qi]
                if (rq.cullBit !== 0 && (occMask & rq.cullBit) !== 0) continue
                const qMetaV = (ovLen / 25) | 0
                const qNFlag = encodeFaceNormalId(rq.nx, rq.ny, rq.nz) | modelWetBit
                for (let mci = 0; mci < 4; mci++) {
                  _oNormFlags[qMetaV + mci] = qNFlag
                  _oMatBytes[qMetaV + mci] = modelMatByte
                }
                const bp = rq.bakedPos
                const buv = rq.bakedUV
                const sh = rq.shade
                for (let ci = 0; ci < 4; ci++) {
                  const pi = ci * 3
                  const ui = ci * 4
                  const vy = ly + bp[pi + 1]
                  if (vy < minY) minY = vy
                  if (vy > maxY) maxY = vy
                  buf[ovLen++] = wx + bp[pi]; buf[ovLen++] = vy; buf[ovLen++] = wz + bp[pi + 2]
                  buf[ovLen++] = buv[ui]; buf[ovLen++] = buv[ui + 1]
                  buf[ovLen++] = buv[ui + 2]; buf[ovLen++] = buv[ui + 3]
                  buf[ovLen++] = sh
                  buf[ovLen++] = hSr; buf[ovLen++] = hSg; buf[ovLen++] = hSb
                  buf[ovLen++] = hW0; buf[ovLen++] = hP0; buf[ovLen++] = hR0; buf[ovLen++] = hG0; buf[ovLen++] = hB0
                  buf[ovLen++] = hW1; buf[ovLen++] = hP1; buf[ovLen++] = hR1; buf[ovLen++] = hG1; buf[ovLen++] = hB1
                  buf[ovLen++] = hFsr; buf[ovLen++] = hFsg; buf[ovLen++] = hFsb
                  buf[ovLen++] = hSky
                }
                const vc = vertexCount
                _oIdx[oiLen++] = vc; _oIdx[oiLen++] = vc + 1; _oIdx[oiLen++] = vc + 2
                _oIdx[oiLen++] = vc; _oIdx[oiLen++] = vc + 2; _oIdx[oiLen++] = vc + 3
                vertexCount += 4
              }
              continue
            }

            let hasSelfTop = false
            let mTop0W = 0, mTop0P = -2.0, mTop0R = 1.0, mTop0G = 1.0, mTop0B = 1.0
            let mTop1W = 0, mTop1P = -2.0, mTop1R = 1.0, mTop1G = 1.0, mTop1B = 1.0
            const sr = staticR[selfIdx], sg = staticG[selfIdx], sb = staticB[selfIdx]
            const fsr = flashStaticR[selfIdx], fsg = flashStaticG[selfIdx], fsb = flashStaticB[selfIdx]

            let bfCount = 0
            if (useVertexLitModel) {
              bfCount = getBlockFlashers(lx, ly, lz)
              ensureBlkVertCache(resolvedModel.uniqueVertCount, resolvedModel.uniqueVertCount * bfCount)
              if (++_blkVertEpoch >= 0x7ffffff0) {
                _blkVertEpochArr.fill(0)
                _blkVertEpoch = 1
              }
            } else {
              if (++_solidBlkEpoch >= 0x7ffffff0) {
                _solidDirEpoch.fill(0)
                _solidBlkEpoch = 1
              }
            }
            let solidAuxReady = false
            let solidFallbackIdx = selfIdx
            let solidFallbackDir = -1

            for (let qi = 0; qi < rqLen; qi++) {
              const rq = rQuads[qi]
              if (rq.cullBit !== 0 && (occMask & rq.cullBit) !== 0) continue
              if (rq.cullAllBit !== 0 && (occMask & rq.cullAllBit) === rq.cullAllBit) continue

              if (rq.quadEmissive || isForceFullLight) {
                if (!hasSelfTop && !rq.isScreenAnim) {
                  hasSelfTop = true
                  const top = pickTop2Flashers(flashers, fCount, selfIdx, _flashOut, lx, ly, lz)
                  mTop0W = top.w0; mTop0P = top.p0; mTop0R = top.r0; mTop0G = top.g0; mTop0B = top.b0
                  mTop1W = top.w1; mTop1P = top.p1; mTop1R = top.r1; mTop1G = top.g1; mTop1B = top.b1
                }

                if (ovLen + 100 > _oVerts.length) _oVerts = growFloat32(_oVerts, ovLen + 100)
                if (oiLen + 6 > _oIdx.length) _oIdx = growUint32(_oIdx, oiLen + 6)
                const qMetaV = (ovLen / 25) | 0
                ensureOMetaCap(qMetaV + 4)
                const qNFlag = encodeFaceNormalId(rq.nx, rq.ny, rq.nz) | (rq.quadEmissive ? 0 : modelWetBit)
                const qMatB = rq.quadEmissive ? 0 : modelMatByte
                for (let mci = 0; mci < 4; mci++) {
                  _oNormFlags[qMetaV + mci] = qNFlag
                  _oMatBytes[qMetaV + mci] = qMatB
                }
                const buf = _oVerts
                const sh = isForceFullLight ? 1.0 : rq.shade
                const qsr = rq.quadEmissive ? 0 : sr
                const qsg = rq.quadEmissive ? 0 : sg
                const qsb = rq.quadEmissive ? 0 : sb
                const qfsr = rq.quadEmissive ? 0 : fsr
                const qfsg = rq.quadEmissive ? 0 : fsg
                const qfsb = rq.quadEmissive ? 0 : fsb
                const qSky = (rq.quadEmissive || !hasSkyLight) ? 0.0 : (skyLightLocal[selfIdx] / 15.0)
                const l0W = rq.quadEmissive ? rq.l0W : mTop0W
                const l0P = rq.quadEmissive ? selfPhase : mTop0P
                const l0R = rq.quadEmissive ? rq.l0R : mTop0R
                const l0G = rq.quadEmissive ? 1.0 : mTop0G
                const l0B = rq.quadEmissive ? 1.0 : mTop0B
                const l1W = rq.quadEmissive ? rq.screenAnimMode : mTop1W
                const l1P = rq.quadEmissive ? -2.0 : mTop1P
                const isScreenAnim = rq.isScreenAnim

                if (isCross) {
                  const corners = rq.corners
                  for (let ci = 0; ci < 4; ci++) {
                    const c = corners[ci]
                    const vx = wx + c[0] + jx
                    const vy = ly + c[1] * heightScale
                    const vz = wz + c[2] + jz
                    if (vy < minY) minY = vy
                    if (vy > maxY) maxY = vy
                    const u = rq.u0 + c[3] * rq.uSpan
                    const v = rq.v0 + c[4] * rq.vSpan
                    const ou = rq.quadEmissive
                      ? (!rq.hasOffTex ? u : rq.ou0 + c[3] * rq.ouSpan)
                      : (rq.useAnimAtlas ? (-2.0 - rq.packedAnimMeta) : -1.0)
                    const ov = rq.quadEmissive
                      ? (!rq.hasOffTex ? v : rq.ov0 + c[4] * rq.ovSpan)
                      : (rq.useAnimAtlas ? rq.animSpeed : -1.0)
                    buf[ovLen++] = vx; buf[ovLen++] = vy; buf[ovLen++] = vz
                    buf[ovLen++] = u; buf[ovLen++] = v; buf[ovLen++] = ou; buf[ovLen++] = ov
                    buf[ovLen++] = sh
                    buf[ovLen++] = qsr; buf[ovLen++] = qsg; buf[ovLen++] = qsb
                    buf[ovLen++] = l0W; buf[ovLen++] = l0P; buf[ovLen++] = l0R; buf[ovLen++] = l0G; buf[ovLen++] = l0B
                    buf[ovLen++] = l1W; buf[ovLen++] = l1P
                    buf[ovLen++] = isScreenAnim ? (ci === 1 || ci === 2 ? 1.0 : 0.0) : mTop1R
                    buf[ovLen++] = isScreenAnim ? (ci >= 2 ? 1.0 : 0.0) : mTop1G
                    buf[ovLen++] = isScreenAnim ? 1.0 : mTop1B
                    buf[ovLen++] = qfsr; buf[ovLen++] = qfsg; buf[ovLen++] = qfsb
                    buf[ovLen++] = qSky
                  }
                } else {
                  const bp = rq.bakedPos
                  const buv = rq.bakedUV
                  for (let ci = 0; ci < 4; ci++) {
                    const pi = ci * 3
                    const ui = ci * 4
                    const vy = ly + bp[pi + 1]
                    if (vy < minY) minY = vy
                    if (vy > maxY) maxY = vy
                    buf[ovLen++] = wx + bp[pi]; buf[ovLen++] = vy; buf[ovLen++] = wz + bp[pi + 2]
                    buf[ovLen++] = buv[ui]; buf[ovLen++] = buv[ui + 1]
                    buf[ovLen++] = buv[ui + 2]; buf[ovLen++] = buv[ui + 3]
                    buf[ovLen++] = sh
                    buf[ovLen++] = qsr; buf[ovLen++] = qsg; buf[ovLen++] = qsb
                    buf[ovLen++] = l0W; buf[ovLen++] = l0P; buf[ovLen++] = l0R; buf[ovLen++] = l0G; buf[ovLen++] = l0B
                    buf[ovLen++] = l1W; buf[ovLen++] = l1P
                    buf[ovLen++] = isScreenAnim ? (ci === 1 || ci === 2 ? 1.0 : 0.0) : mTop1R
                    buf[ovLen++] = isScreenAnim ? (ci >= 2 ? 1.0 : 0.0) : mTop1G
                    buf[ovLen++] = isScreenAnim ? 1.0 : mTop1B
                    buf[ovLen++] = qfsr; buf[ovLen++] = qfsg; buf[ovLen++] = qfsb
                    buf[ovLen++] = qSky
                  }
                }

                const vc = vertexCount
                _oIdx[oiLen++] = vc;     _oIdx[oiLen++] = vc + 1; _oIdx[oiLen++] = vc + 2
                _oIdx[oiLen++] = vc;     _oIdx[oiLen++] = vc + 2; _oIdx[oiLen++] = vc + 3
                vertexCount += 4
                continue
              }

              if (!useVertexLitModel) {
                if (!solidAuxReady) {
                  solidAuxReady = true
                  _solidAxIdx[0] = ly + 1 < CHUNK_HEIGHT ? selfIdx + LW * LD : selfIdx
                  _solidAxOpen[0] = ly + 1 < CHUNK_HEIGHT && lightBlockLocal[_solidAxIdx[0]] === 0 ? 1 : 0
                  _solidAxIdx[1] = ly > 0 ? selfIdx - LW * LD : selfIdx
                  _solidAxOpen[1] = ly > 0 && lightBlockLocal[_solidAxIdx[1]] === 0 ? 1 : 0
                  _solidAxIdx[2] = selfIdx + LW
                  _solidAxOpen[2] = lightBlockLocal[selfIdx + LW] === 0 ? 1 : 0
                  _solidAxIdx[3] = selfIdx - LW
                  _solidAxOpen[3] = lightBlockLocal[selfIdx - LW] === 0 ? 1 : 0
                  _solidAxIdx[4] = selfIdx + 1
                  _solidAxOpen[4] = lightBlockLocal[selfIdx + 1] === 0 ? 1 : 0
                  _solidAxIdx[5] = selfIdx - 1
                  _solidAxOpen[5] = lightBlockLocal[selfIdx - 1] === 0 ? 1 : 0

                  let bestScore = -1
                  let bestCell = selfIdx
                  solidFallbackDir = -1
                  for (let d = 0; d < 6; d++) {
                    if (_solidAxOpen[d] === 0) continue
                    const cIdx = _solidAxIdx[d]
                    const sc =
                      staticR[cIdx] + staticG[cIdx] + staticB[cIdx] +
                      flashStaticR[cIdx] + flashStaticG[cIdx] + flashStaticB[cIdx] +
                      (hasSkyLight ? (skyLightLocal[cIdx] / 15.0) * 0.5 : 0) +
                      (d >= 2 ? 0.001 : 0)
                    if (sc > bestScore) {
                      bestScore = sc
                      bestCell = cIdx
                      solidFallbackDir = d
                    }
                  }
                  solidFallbackIdx = bestCell
                }

                const d = rq.domAxis
                const dirSlot = _solidAxOpen[d] !== 0 ? d : 6
                const dBase = dirSlot * 17
                if (_solidDirEpoch[dirSlot] !== _solidBlkEpoch) {
                  _solidDirEpoch[dirSlot] = _solidBlkEpoch
                  const cellIdx = dirSlot === 6 ? solidFallbackIdx : _solidAxIdx[dirSlot]
                  _solidDirLight[dBase + 0] = staticR[cellIdx]
                  _solidDirLight[dBase + 1] = staticG[cellIdx]
                  _solidDirLight[dBase + 2] = staticB[cellIdx]
                  _solidDirLight[dBase + 3] = flashStaticR[cellIdx]
                  _solidDirLight[dBase + 4] = flashStaticG[cellIdx]
                  _solidDirLight[dBase + 5] = flashStaticB[cellIdx]
                  _solidDirLight[dBase + 16] = hasSkyLight ? (skyLightLocal[cellIdx] / 15.0) : 0.0
                  if (fCount > 0) {
                    const sampleDir = dirSlot === 6 ? solidFallbackDir : dirSlot
                    const cLx = sampleDir === 4 ? lx + 1 : sampleDir === 5 ? lx - 1 : lx
                    const cLy = sampleDir === 0 ? ly + 1 : sampleDir === 1 ? ly - 1 : ly
                    const cLz = sampleDir === 2 ? lz + 1 : sampleDir === 3 ? lz - 1 : lz
                    const top = pickTop2Flashers(flashers, fCount, cellIdx, _flashOut, cLx, cLy, cLz)
                    _solidDirLight[dBase + 6] = top.w0
                    _solidDirLight[dBase + 7] = top.p0
                    _solidDirLight[dBase + 8] = top.r0
                    _solidDirLight[dBase + 9] = top.g0
                    _solidDirLight[dBase + 10] = top.b0
                    _solidDirLight[dBase + 11] = top.w1
                    _solidDirLight[dBase + 12] = top.p1
                    _solidDirLight[dBase + 13] = top.r1
                    _solidDirLight[dBase + 14] = top.g1
                    _solidDirLight[dBase + 15] = top.b1
                  } else {
                    _solidDirLight[dBase + 6] = 0.0
                    _solidDirLight[dBase + 7] = -2.0
                    _solidDirLight[dBase + 8] = 1.0
                    _solidDirLight[dBase + 9] = 1.0
                    _solidDirLight[dBase + 10] = 1.0
                    _solidDirLight[dBase + 11] = 0.0
                    _solidDirLight[dBase + 12] = -2.0
                    _solidDirLight[dBase + 13] = 1.0
                    _solidDirLight[dBase + 14] = 1.0
                    _solidDirLight[dBase + 15] = 1.0
                  }
                }

                if (ovLen + 100 > _oVerts.length) _oVerts = growFloat32(_oVerts, ovLen + 100)
                if (oiLen + 6 > _oIdx.length) _oIdx = growUint32(_oIdx, oiLen + 6)
                const qMetaV = (ovLen / 25) | 0
                ensureOMetaCap(qMetaV + 4)
                const qNFlag = encodeFaceNormalId(rq.nx, rq.ny, rq.nz) | modelWetBit
                for (let mci = 0; mci < 4; mci++) {
                  _oNormFlags[qMetaV + mci] = qNFlag
                  _oMatBytes[qMetaV + mci] = modelMatByte
                }
                const buf = _oVerts
                const bp = rq.bakedPos
                const buv = rq.bakedUV
                const sh = rq.shade
                const dSr = _solidDirLight[dBase + 0], dSg = _solidDirLight[dBase + 1], dSb = _solidDirLight[dBase + 2]
                const dFsr = _solidDirLight[dBase + 3], dFsg = _solidDirLight[dBase + 4], dFsb = _solidDirLight[dBase + 5]
                const dSky = _solidDirLight[dBase + 16]
                const dw0 = _solidDirLight[dBase + 6], dp0 = _solidDirLight[dBase + 7], dr0 = _solidDirLight[dBase + 8], dg0 = _solidDirLight[dBase + 9], db0 = _solidDirLight[dBase + 10]
                const dw1 = _solidDirLight[dBase + 11], dp1 = _solidDirLight[dBase + 12], dr1 = _solidDirLight[dBase + 13], dg1 = _solidDirLight[dBase + 14], db1 = _solidDirLight[dBase + 15]

                for (let ci = 0; ci < 4; ci++) {
                  const pi = ci * 3
                  const ui = ci * 4
                  const vy = ly + bp[pi + 1]
                  if (vy < minY) minY = vy
                  if (vy > maxY) maxY = vy
                  buf[ovLen++] = wx + bp[pi]; buf[ovLen++] = vy; buf[ovLen++] = wz + bp[pi + 2]
                  buf[ovLen++] = buv[ui]; buf[ovLen++] = buv[ui + 1]
                  buf[ovLen++] = buv[ui + 2]; buf[ovLen++] = buv[ui + 3]
                  buf[ovLen++] = sh
                  buf[ovLen++] = dSr; buf[ovLen++] = dSg; buf[ovLen++] = dSb
                  buf[ovLen++] = dw0; buf[ovLen++] = dp0; buf[ovLen++] = dr0; buf[ovLen++] = dg0; buf[ovLen++] = db0
                  buf[ovLen++] = dw1; buf[ovLen++] = dp1; buf[ovLen++] = dr1; buf[ovLen++] = dg1; buf[ovLen++] = db1
                  buf[ovLen++] = dFsr; buf[ovLen++] = dFsg; buf[ovLen++] = dFsb
                  buf[ovLen++] = dSky
                }

                const vc = vertexCount
                _oIdx[oiLen++] = vc;     _oIdx[oiLen++] = vc + 1; _oIdx[oiLen++] = vc + 2
                _oIdx[oiLen++] = vc;     _oIdx[oiLen++] = vc + 2; _oIdx[oiLen++] = vc + 3
                vertexCount += 4
                continue
              }

              // light_passthrough === true model vertex lighting + bilinear AO with per-block vertex cache
              // and per-quad uniform top-2 flasher selection (prevents per-pixel phase interpolation noise)
              if (ovLen + 100 > _oVerts.length) _oVerts = growFloat32(_oVerts, ovLen + 100)
              if (oiLen + 6 > _oIdx.length) _oIdx = growUint32(_oIdx, oiLen + 6)
              const qMetaV = (ovLen / 25) | 0
              ensureOMetaCap(qMetaV + 4)
              const qNFlag = encodeFaceNormalId(rq.nx, rq.ny, rq.nz) | modelWetBit
              for (let mci = 0; mci < 4; mci++) {
                _oNormFlags[qMetaV + mci] = qNFlag
                _oMatBytes[qMetaV + mci] = modelMatByte
              }
              const buf = _oVerts
              const vertIds = rq.vertIds
              const corners = rq.corners
              const bp = rq.bakedPos
              const buv = rq.bakedUV
              const qStart = ovLen

              for (let ci = 0; ci < 4; ci++) {
                const vId = vertIds[ci]
                const vBase = vId * 18
                let px, py, pz, u, v, ou, ov
                if (isCross) {
                  const c = corners[ci]
                  px = c[0] + jx
                  py = c[1] * heightScale
                  pz = c[2] + jz
                  u = rq.u0 + c[3] * rq.uSpan
                  v = rq.v0 + c[4] * rq.vSpan
                  ou = rq.useAnimAtlas ? (-2.0 - rq.packedAnimMeta) : -1.0
                  ov = rq.useAnimAtlas ? rq.animSpeed : -1.0
                } else {
                  const pi = ci * 3
                  const ui = ci * 4
                  px = bp[pi]; py = bp[pi + 1]; pz = bp[pi + 2]
                  u = buv[ui]; v = buv[ui + 1]; ou = buv[ui + 2]; ov = buv[ui + 3]
                }

                const canCacheVert = vId >= 0 && vId < resolvedModel.uniqueVertCount && vId < _blkVertEpochArr.length
                let vLight = null
                if (!canCacheVert || _blkVertEpochArr[vId] !== _blkVertEpoch) {
                  vLight = sampleModelVertexLightAndAO(
                    lc, _blkFlashers, bfCount,
                    lx, ly, lz,
                    px, py, pz,
                    rq.nx, rq.ny, rq.nz,
                    isCross, false, _mvOut,
                    bfCount > 0 ? (canCacheVert ? _blkVertFlashW : _quadFlashW) : null,
                    bfCount > 0 ? (canCacheVert ? vId * bfCount : ci * bfCount) : 0
                  )
                  if (canCacheVert) {
                    _blkVertEpochArr[vId] = _blkVertEpoch
                    _blkVertCache[vBase + 0] = vLight.sr
                    _blkVertCache[vBase + 1] = vLight.sg
                    _blkVertCache[vBase + 2] = vLight.sb
                    _blkVertCache[vBase + 3] = vLight.fsr
                    _blkVertCache[vBase + 4] = vLight.fsg
                    _blkVertCache[vBase + 5] = vLight.fsb
                    _blkVertCache[vBase + 16] = vLight.ao
                    _blkVertCache[vBase + 17] = vLight.sky
                  }
                } else if (!canCacheVert && bfCount > 0) {
                  for (let bfi = 0; bfi < bfCount; bfi++) _quadFlashW[ci * bfCount + bfi] = 0.0
                }

                const vy = ly + py
                if (vy < minY) minY = vy
                if (vy > maxY) maxY = vy
                buf[ovLen++] = wx + px; buf[ovLen++] = vy; buf[ovLen++] = wz + pz
                buf[ovLen++] = u; buf[ovLen++] = v; buf[ovLen++] = ou; buf[ovLen++] = ov
                if (canCacheVert) {
                  buf[ovLen++] = rq.shade * _blkVertCache[vBase + 16]
                  buf[ovLen++] = _blkVertCache[vBase + 0]; buf[ovLen++] = _blkVertCache[vBase + 1]; buf[ovLen++] = _blkVertCache[vBase + 2]
                  buf[ovLen++] = 0.0; buf[ovLen++] = -2.0
                  buf[ovLen++] = 1.0; buf[ovLen++] = 1.0; buf[ovLen++] = 1.0
                  buf[ovLen++] = 0.0; buf[ovLen++] = -2.0
                  buf[ovLen++] = 1.0; buf[ovLen++] = 1.0; buf[ovLen++] = 1.0
                  buf[ovLen++] = _blkVertCache[vBase + 3]; buf[ovLen++] = _blkVertCache[vBase + 4]; buf[ovLen++] = _blkVertCache[vBase + 5]
                  buf[ovLen++] = _blkVertCache[vBase + 17]
                } else {
                  buf[ovLen++] = rq.shade * vLight.ao
                  buf[ovLen++] = vLight.sr; buf[ovLen++] = vLight.sg; buf[ovLen++] = vLight.sb
                  buf[ovLen++] = 0.0; buf[ovLen++] = -2.0
                  buf[ovLen++] = 1.0; buf[ovLen++] = 1.0; buf[ovLen++] = 1.0
                  buf[ovLen++] = 0.0; buf[ovLen++] = -2.0
                  buf[ovLen++] = 1.0; buf[ovLen++] = 1.0; buf[ovLen++] = 1.0
                  buf[ovLen++] = vLight.fsr; buf[ovLen++] = vLight.fsg; buf[ovLen++] = vLight.fsb
                  buf[ovLen++] = vLight.sky
                }
              }

              if (bfCount > 0) {
                let best0Idx = -1
                let best1Idx = -1
                if (bfCount === 1) {
                  let maxW = 0
                  for (let ci = 0; ci < 4; ci++) {
                    const vId = vertIds[ci]
                    const w = (vId >= 0 && vId < resolvedModel.uniqueVertCount && vId < _blkVertEpochArr.length)
                      ? _blkVertFlashW[vId]
                      : _quadFlashW[ci]
                    if (w > maxW) maxW = w
                  }
                  if (maxW > 0.002) best0Idx = 0
                } else {
                  let b0 = 0.002
                  let b1 = 0.002
                  for (let bfi = 0; bfi < bfCount; bfi++) {
                    let maxW = 0
                    for (let ci = 0; ci < 4; ci++) {
                      const vId = vertIds[ci]
                      const w = (vId >= 0 && vId < resolvedModel.uniqueVertCount && vId < _blkVertEpochArr.length)
                        ? _blkVertFlashW[vId * bfCount + bfi]
                        : _quadFlashW[ci * bfCount + bfi]
                      if (w > maxW) maxW = w
                    }
                    if (maxW > b0) {
                      b1 = b0; best1Idx = best0Idx; b0 = maxW; best0Idx = bfi
                    } else if (maxW > b1) {
                      b1 = maxW; best1Idx = bfi
                    }
                  }
                }
                if (best0Idx !== -1) {
                  const top0 = _blkFlashers[best0Idx]
                  const top1 = best1Idx !== -1 ? _blkFlashers[best1Idx] : null
                  const c0 = top0.color
                  const c1 = top1?.color
                  const p0 = top0.phase
                  const r0 = c0 ? c0[0] : 1.0, g0 = c0 ? c0[1] : 1.0, bl0 = c0 ? c0[2] : 1.0
                  const p1 = top1 ? top1.phase : -2.0
                  const r1 = c1 ? c1[0] : 1.0, g1 = c1 ? c1[1] : 1.0, bl1 = c1 ? c1[2] : 1.0
                  for (let ci = 0; ci < 4; ci++) {
                    const vId = vertIds[ci]
                    const canCache = vId >= 0 && vId < resolvedModel.uniqueVertCount && vId < _blkVertEpochArr.length
                    const w0 = canCache ? _blkVertFlashW[vId * bfCount + best0Idx] : _quadFlashW[ci * bfCount + best0Idx]
                    const w1 = best1Idx !== -1 ? (canCache ? _blkVertFlashW[vId * bfCount + best1Idx] : _quadFlashW[ci * bfCount + best1Idx]) : 0.0
                    const vOff = qStart + ci * 25
                    buf[vOff + 11] = w0; buf[vOff + 12] = p0
                    buf[vOff + 13] = r0; buf[vOff + 14] = g0; buf[vOff + 15] = bl0
                    buf[vOff + 16] = w1; buf[vOff + 17] = p1
                    buf[vOff + 18] = r1; buf[vOff + 19] = g1; buf[vOff + 20] = bl1
                  }
                }
              }

              const v0 = qStart, v1 = qStart + 25, v2 = qStart + 50, v3 = qStart + 75
              const mDiag02 =
                buf[v0 + 7] + buf[v2 + 7] +
                0.35 * (buf[v0 + 8] + buf[v0 + 9] + buf[v0 + 10] +
                        buf[v2 + 8] + buf[v2 + 9] + buf[v2 + 10] +
                        buf[v0 + 21] + buf[v0 + 22] + buf[v0 + 23] +
                        buf[v2 + 21] + buf[v2 + 22] + buf[v2 + 23]) +
                0.55 * (buf[v0 + 24] + buf[v2 + 24]) +
                0.65 * (buf[v0 + 11] + buf[v0 + 16] + buf[v2 + 11] + buf[v2 + 16])
              const mDiag13 =
                buf[v1 + 7] + buf[v3 + 7] +
                0.35 * (buf[v1 + 8] + buf[v1 + 9] + buf[v1 + 10] +
                        buf[v3 + 8] + buf[v3 + 9] + buf[v3 + 10] +
                        buf[v1 + 21] + buf[v1 + 22] + buf[v1 + 23] +
                        buf[v3 + 21] + buf[v3 + 22] + buf[v3 + 23]) +
                0.55 * (buf[v1 + 24] + buf[v3 + 24]) +
                0.65 * (buf[v1 + 11] + buf[v1 + 16] + buf[v3 + 11] + buf[v3 + 16])
              const vc = vertexCount
              if (mDiag02 >= mDiag13) {
                _oIdx[oiLen++] = vc;     _oIdx[oiLen++] = vc + 1; _oIdx[oiLen++] = vc + 2
                _oIdx[oiLen++] = vc;     _oIdx[oiLen++] = vc + 2; _oIdx[oiLen++] = vc + 3
              } else {
                _oIdx[oiLen++] = vc + 1; _oIdx[oiLen++] = vc + 2; _oIdx[oiLen++] = vc + 3
                _oIdx[oiLen++] = vc + 1; _oIdx[oiLen++] = vc + 3; _oIdx[oiLen++] = vc
              }
              vertexCount += 4
            }
            if (_blendTexByBlockNum[blockId]) {
              emitTerrainBlendOverlay(blockId, lx, ly, lz, wx, wz, _blendTopYByBlockNum[blockId], false)
            }
            continue
          }
        }

        if (bMeta.isProceduralShape) {
          const selfIdx = localIndex(lx, ly, lz)
          const sr = staticR[selfIdx]
          const sg = staticG[selfIdx]
          const sb = staticB[selfIdx]
          curFsR = flashStaticR[selfIdx]
          curFsG = flashStaticG[selfIdx]
          curFsB = flashStaticB[selfIdx]

          const { w0: l0W, p0: l0P, r0: l0R, g0: l0G, b0: l0B, w1: l1W, p1: l1P, r1: l1R, g1: l1G, b1: l1B } =
            pickTop2Flashers(flashers, fCount, selfIdx, _flashOut, lx, ly, lz)

          if (def.fenceConnect) {
            const tileUV = atlas.getUV((def.faces?.all || {}).texture || def.texture || `${def.id}.png`)
            const isBarricade = def.fenceStyle === 'road_barricade'
            const canLinkFence = (nid) => {
              if (nid === 0) return false
              const nd = Registry.blocksByNum[nid]
              if (isBarricade) return nd?.fenceStyle === 'road_barricade'
              if (nd?.fenceStyle === 'road_barricade') return false
              if (nd?.fenceConnect) return true
              return opaqueTable[nid] === 1
            }
            const cN = canLinkFence(idLocal[localIndex(lx, ly, lz - 1)])
            const cE = canLinkFence(idLocal[localIndex(lx + 1, ly, lz)])
            const cS = canLinkFence(idLocal[localIndex(lx, ly, lz + 1)])
            const cW = canLinkFence(idLocal[localIndex(lx - 1, ly, lz)])
            const connCount = (cN ? 1 : 0) + (cE ? 1 : 0) + (cS ? 1 : 0) + (cW ? 1 : 0)
            const isStraightNS = cN && cS && !cE && !cW
            const isStraightEW = cE && cW && !cN && !cS
            const isChain = def.fenceStyle === 'chain_link'
            const emitF = (x0, y0, z0, x1, y1, z1, u0, v0, u1, v1, skipMask = 0, rotY = 0) => {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, x0, y0, z0, x1, y1, z1, tileUV, rotY, u0, v0, u1, v1, false, 0, skipMask)
            }
            const PX = 1 / 16

            if (isBarricade) {
              // Type III highway road barricade: 3 diagonal orange/white rails, perforated galvanized posts,
              // T-foot base skids, and crisp double-sided "ROAD CLOSED" sign plate.
              const rot = connCount === 0 ? (meta & 3) : 0
              const RAIL_U0 = 0; const RAIL_V0 = 0; const RAIL_U1 = 32 / 64; const RAIL_V1 = 16 / 64
              const POST_U0 = 0; const POST_V0 = 16 / 64; const POST_U1 = 16 / 64; const POST_V1 = 48 / 64
              const FOOT_U0 = 16 / 64; const FOOT_V0 = 16 / 64; const FOOT_U1 = 32 / 64; const FOOT_V1 = 48 / 64
              const SIGN_U0 = 32 / 64; const SIGN_V0 = 0; const SIGN_U1 = 64 / 64; const SIGN_V1 = 22 / 64
              const emitPostWithFoot = (pxC, pzC, axisIsEW, rY = 0) => {
                // Perforated galvanized steel vertical U-channel post
                emitF(pxC - 0.55 * PX, 0.85 * PX, pzC - 0.55 * PX, pxC + 0.55 * PX, 15.3 * PX, pzC + 0.55 * PX, POST_U0, POST_V0, POST_U1, POST_V1, 0, rY)
                // T-foot base skid perpendicular to rail plane
                if (axisIsEW) {
                  emitF(pxC - 0.72 * PX, 0, pzC - 5.2 * PX, pxC + 0.72 * PX, 0.9 * PX, pzC + 5.2 * PX, FOOT_U0, FOOT_V0, FOOT_U1, FOOT_V1, 0, rY)
                } else {
                  emitF(pxC - 5.2 * PX, 0, pzC - 0.72 * PX, pxC + 5.2 * PX, 0.9 * PX, pzC + 0.72 * PX, FOOT_U0, FOOT_V0, FOOT_U1, FOOT_V1, 0, rY)
                }
              }
              const emitSignBothSides = (axisIsEW, rY = 0) => {
                const sY0 = 7.0 * PX
                const sY1 = 14.9 * PX
                const sHalfW = 5.4 * PX
                if (axisIsEW) {
                  // Slight proud plates on both +Z and -Z faces so ROAD CLOSED is readable non-mirrored from either approach
                  emitF(0.5 - sHalfW, sY0, 0.5 + 0.52 * PX, 0.5 + sHalfW, sY1, 0.5 + 1.05 * PX, SIGN_U0, SIGN_V0, SIGN_U1, SIGN_V1, 0, rY)
                  emitF(0.5 - sHalfW, sY0, 0.5 - 1.05 * PX, 0.5 + sHalfW, sY1, 0.5 - 0.52 * PX, SIGN_U0, SIGN_V0, SIGN_U1, SIGN_V1, 0, rY)
                } else {
                  emitF(0.5 + 0.52 * PX, sY0, 0.5 - sHalfW, 0.5 + 1.05 * PX, sY1, 0.5 + sHalfW, SIGN_U0, SIGN_V0, SIGN_U1, SIGN_V1, 0, rY)
                  emitF(0.5 - 1.05 * PX, sY0, 0.5 - sHalfW, 0.5 - 0.52 * PX, sY1, 0.5 + sHalfW, SIGN_U0, SIGN_V0, SIGN_U1, SIGN_V1, 0, rY)
                }
              }
              const railsY = [[2.2 * PX, 4.8 * PX], [7.2 * PX, 9.8 * PX], [12.2 * PX, 14.8 * PX]]
              if (connCount === 0) {
                // Standalone Type III barricade matching the reference photo
                emitPostWithFoot(2.3 * PX, 0.5, true, rot)
                emitPostWithFoot(13.7 * PX, 0.5, true, rot)
                for (let ri = 0; ri < railsY.length; ri++) {
                  emitF(0, railsY[ri][0], 0.5 - 0.45 * PX, 1.0, railsY[ri][1], 0.5 + 0.45 * PX, RAIL_U0, RAIL_V0, RAIL_U1, RAIL_V1, 0, rot)
                }
                emitSignBothSides(true, rot)
              } else {
                const axisIsEW = (cE || cW) && !(cN || cS)
                const axisIsNS = (cN || cS) && !(cE || cW)
                const isMidEW = isStraightEW
                const isMidNS = isStraightNS
                // Continuous rails along each connected arm (seamless edge-to-edge across neighbors)
                const rHalfT = 0.46 * PX
                const emitBarArm = (dir) => {
                  const x0 = dir === 3 ? 0 : (dir === 1 ? 0.5 : 0.5 - rHalfT)
                  const x1 = dir === 1 ? 1.0 : (dir === 3 ? 0.5 : 0.5 + rHalfT)
                  const z0 = dir === 0 ? 0 : (dir === 2 ? 0.5 : 0.5 - rHalfT)
                  const z1 = dir === 2 ? 1.0 : (dir === 0 ? 0.5 : 0.5 + rHalfT)
                  const skipOuter = dir === 0 ? 8 : (dir === 1 ? 16 : (dir === 2 ? 4 : 32))
                  const skipInner = dir === 0 ? 4 : (dir === 1 ? 32 : (dir === 2 ? 8 : 16))
                  for (let ri = 0; ri < railsY.length; ri++) {
                    emitF(x0, railsY[ri][0], z0, x1, railsY[ri][1], z1, RAIL_U0, RAIL_V0, RAIL_U1, RAIL_V1, skipOuter | skipInner)
                  }
                }
                if (cN) emitBarArm(0)
                if (cE) emitBarArm(1)
                if (cS) emitBarArm(2)
                if (cW) emitBarArm(3)

                // End-caps extend rails out slightly past the end post just like a real Type III barricade
                if (connCount === 1) {
                  if (cE) {
                    for (let ri = 0; ri < railsY.length; ri++) emitF(0.05, railsY[ri][0], 0.5 - rHalfT, 0.5, railsY[ri][1], 0.5 + rHalfT, RAIL_U0, RAIL_V0, RAIL_U1 * 0.5, RAIL_V1, 16)
                    emitPostWithFoot(3.2 * PX, 0.5, true, 0)
                  } else if (cW) {
                    for (let ri = 0; ri < railsY.length; ri++) emitF(0.5, railsY[ri][0], 0.5 - rHalfT, 0.95, railsY[ri][1], 0.5 + rHalfT, RAIL_U1 * 0.5, RAIL_V0, RAIL_U1, RAIL_V1, 32)
                    emitPostWithFoot(12.8 * PX, 0.5, true, 0)
                  } else if (cS) {
                    for (let ri = 0; ri < railsY.length; ri++) emitF(0.5 - rHalfT, railsY[ri][0], 0.05, 0.5 + rHalfT, railsY[ri][1], 0.5, RAIL_U0, RAIL_V0, RAIL_U1 * 0.5, RAIL_V1, 4)
                    emitPostWithFoot(0.5, 3.2 * PX, false, 0)
                  } else if (cN) {
                    for (let ri = 0; ri < railsY.length; ri++) emitF(0.5 - rHalfT, railsY[ri][0], 0.5, 0.5 + rHalfT, railsY[ri][1], 0.95, RAIL_U1 * 0.5, RAIL_V0, RAIL_U1, RAIL_V1, 8)
                    emitPostWithFoot(0.5, 12.8 * PX, false, 0)
                  }
                } else {
                  // Center join post & T-foot on corners/T/cross junctions and alternating middle segments
                  const needsMidPost = !axisIsEW && !axisIsNS || (axisIsEW ? ((wx & 1) !== 0) : ((wz & 1) === 0))
                  if (needsMidPost) {
                    emitPostWithFoot(0.5, 0.5, !axisIsNS, 0)
                  }
                  // Fill tiny seam at 0.5 so perpendicular rail turns join seamlessly
                  if (!isMidEW && !isMidNS) {
                    for (let ri = 0; ri < railsY.length; ri++) {
                      emitF(0.5 - rHalfT, railsY[ri][0], 0.5 - rHalfT, 0.5 + rHalfT, railsY[ri][1], 0.5 + rHalfT, RAIL_U0, RAIL_V0, RAIL_U1 * 0.25, RAIL_V1)
                    }
                  }
                  // Mount crisp ROAD CLOSED signs on centered middle spans (matches z=-11 on Maple/Oak & x=0 on Main)
                  if (isMidEW && (wx & 1) === 0) {
                    emitSignBothSides(true, 0)
                  } else if (isMidNS && (wz & 1) !== 0) {
                    emitSignBothSides(false, 0)
                  }
                }
              }
            } else if (isChain) {
              const isSameChain = (nid) => nid > 0 && Registry.blocksByNum[nid]?.fenceStyle === 'chain_link'
              const nId = idLocal[localIndex(lx, ly, lz - 1)]
              const eId = idLocal[localIndex(lx + 1, ly, lz)]
              const sId = idLocal[localIndex(lx, ly, lz + 1)]
              const wId = idLocal[localIndex(lx - 1, ly, lz)]
              const upChain = ly + 1 < CHUNK_HEIGHT && isSameChain(idLocal[localIndex(lx, ly + 1, lz)])
              const dnChain = ly > 0 && isSameChain(idLocal[localIndex(lx, ly - 1, lz)])

              // Posts strictly wider than rails so side faces are NEVER coplanar
              const needPost = !isStraightNS && !isStraightEW
              const pMin = (needPost || connCount === 0) ? 7.0 * PX : 7.1 * PX
              const pMax = (needPost || connCount === 0) ? 9.0 * PX : 8.9 * PX
              // Cull top/bottom post faces when stacked vertically to eliminate vertical z-fighting
              const postSkip = (upChain ? 1 : 0) | (dnChain ? 2 : 0)
              emitF(pMin, 0, pMin, pMax, 1.0, pMax, 0, 0, 4 / 32, 16 / 32, postSkip)

              // Rails strictly narrower than posts & flush against post outer faces (no piercing to 0.5)
              const r0 = 7.4 * PX
              const r1 = 8.6 * PX
              // Thin chain-link mesh strictly between rails & flush against post outer faces
              const m0 = 7.82 * PX
              const m1 = 8.18 * PX
              const railTopY0 = 14.0 * PX
              const railTopY1 = 15.5 * PX
              const railBotY0 = 1.0 * PX
              const railBotY1 = 2.2 * PX
              const meshY0 = railBotY1
              const meshY1 = railTopY0
              const emitChainArm = (dir) => {
                if (dir === 0) { // North (-Z)
                  const outerSkip = isSameChain(nId) ? 8 : 0
                  const skipArm = outerSkip | 4 // inner +Z abuts post
                  emitF(r0, railTopY0, 0, r1, railTopY1, pMin, 0, 0, 12 / 32, 3 / 32, skipArm)
                  emitF(r0, railBotY0, 0, r1, railBotY1, pMin, 0, 12 / 32, 12 / 32, 15 / 32, skipArm)
                  emitF(m0, meshY0, 0, m1, meshY1, pMin, 16 / 32, 0, 1, 16 / 32, skipArm | 3)
                } else if (dir === 1) { // East (+X)
                  const outerSkip = isSameChain(eId) ? 16 : 0
                  const skipArm = outerSkip | 32 // inner -X abuts post
                  emitF(pMax, railTopY0, r0, 1.0, railTopY1, r1, 0, 0, 12 / 32, 3 / 32, skipArm)
                  emitF(pMax, railBotY0, r0, 1.0, railBotY1, r1, 0, 12 / 32, 12 / 32, 15 / 32, skipArm)
                  emitF(pMax, meshY0, m0, 1.0, meshY1, m1, 16 / 32, 0, 1, 16 / 32, skipArm | 3)
                } else if (dir === 2) { // South (+Z)
                  const outerSkip = isSameChain(sId) ? 4 : 0
                  const skipArm = outerSkip | 8 // inner -Z abuts post
                  emitF(r0, railTopY0, pMax, r1, railTopY1, 1.0, 0, 0, 12 / 32, 3 / 32, skipArm)
                  emitF(r0, railBotY0, pMax, r1, railBotY1, 1.0, 0, 12 / 32, 12 / 32, 15 / 32, skipArm)
                  emitF(m0, meshY0, pMax, m1, meshY1, 1.0, 16 / 32, 0, 1, 16 / 32, skipArm | 3)
                } else { // West (-X)
                  const outerSkip = isSameChain(wId) ? 32 : 0
                  const skipArm = outerSkip | 16 // inner +X abuts post
                  emitF(0, railTopY0, r0, pMin, railTopY1, r1, 0, 0, 12 / 32, 3 / 32, skipArm)
                  emitF(0, railBotY0, r0, pMin, railBotY1, r1, 0, 12 / 32, 12 / 32, 15 / 32, skipArm)
                  emitF(0, meshY0, m0, pMin, meshY1, m1, 16 / 32, 0, 1, 16 / 32, skipArm | 3)
                }
              }
              if (cN) emitChainArm(0)
              if (cE) emitChainArm(1)
              if (cS) emitChainArm(2)
              if (cW) emitChainArm(3)
            } else {
              // White picket fence (wood_fence): centered post on corners/T/cross/ends/isolated + pickets & rails on each arm
              const isStraight = isStraightNS || isStraightEW
              if (!isStraight) {
                // Sturdy corner/end/junction post with pointed cap
                emitF(6.5 * PX, 0, 6.5 * PX, 9.5 * PX, 14.6 * PX, 9.5 * PX, 0, 0, 4 / 32, 14 / 32)
                emitF(7.0 * PX, 14.6 * PX, 7.0 * PX, 9.0 * PX, 15.7 * PX, 9.0 * PX, 0, 0, 2 / 32, 2 / 32)
              }
              const r0 = 7.25 * PX
              const r1 = 8.75 * PX
              const p0 = 7.1 * PX
              const p1 = 8.9 * PX
              const emitPicket = (axisIsZ, posAlong, slatIdx) => {
                const su0 = (slatIdx & 3) * (4 / 32)
                const su1 = su0 + 4 / 32
                const capU1 = su0 + 2 / 32
                if (axisIsZ) {
                  emitF(p0, 0, posAlong - 1.1 * PX, p1, 14 * PX, posAlong + 1.1 * PX, su0, 0, su1, 14 / 32)
                  emitF(7.35 * PX, 14 * PX, posAlong - 0.7 * PX, 8.65 * PX, 15.1 * PX, posAlong + 0.7 * PX, su0, 0, capU1, 2 / 32)
                } else {
                  emitF(posAlong - 1.1 * PX, 0, p0, posAlong + 1.1 * PX, 14 * PX, p1, su0, 0, su1, 14 / 32)
                  emitF(posAlong - 0.7 * PX, 14 * PX, 7.35 * PX, posAlong + 0.7 * PX, 15.1 * PX, 8.65 * PX, su0, 0, capU1, 2 / 32)
                }
              }
              const emitWoodArm = (dir) => {
                if (dir === 0) { // North (-Z)
                  emitF(r0, 3 * PX, 0, r1, 4.8 * PX, 0.5, 16 / 32, 2 / 32, 1, 5 / 32)
                  emitF(r0, 10 * PX, 0, r1, 11.8 * PX, 0.5, 16 / 32, 6 / 32, 1, 9 / 32)
                  emitPicket(true, 2.0 * PX, 0)
                  emitPicket(true, 5.6 * PX, 1)
                } else if (dir === 1) { // East (+X)
                  emitF(0.5, 3 * PX, r0, 1.0, 4.8 * PX, r1, 16 / 32, 2 / 32, 1, 5 / 32)
                  emitF(0.5, 10 * PX, r0, 1.0, 11.8 * PX, r1, 16 / 32, 6 / 32, 1, 9 / 32)
                  emitPicket(false, 10.4 * PX, 2)
                  emitPicket(false, 14.0 * PX, 3)
                } else if (dir === 2) { // South (+Z)
                  emitF(r0, 3 * PX, 0.5, r1, 4.8 * PX, 1.0, 16 / 32, 2 / 32, 1, 5 / 32)
                  emitF(r0, 10 * PX, 0.5, r1, 11.8 * PX, 1.0, 16 / 32, 6 / 32, 1, 9 / 32)
                  emitPicket(true, 10.4 * PX, 2)
                  emitPicket(true, 14.0 * PX, 3)
                } else { // West (-X)
                  emitF(0, 3 * PX, r0, 0.5, 4.8 * PX, r1, 16 / 32, 2 / 32, 1, 5 / 32)
                  emitF(0, 10 * PX, r0, 0.5, 11.8 * PX, r1, 16 / 32, 6 / 32, 1, 9 / 32)
                  emitPicket(false, 2.0 * PX, 0)
                  emitPicket(false, 5.6 * PX, 1)
                }
              }
              if (cN) emitWoodArm(0)
              if (cE) emitWoodArm(1)
              if (cS) emitWoodArm(2)
              if (cW) emitWoodArm(3)
            }
            continue
          }

          if (def.benchConnect) {
            const tileUV = atlas.getUV((def.faces?.all || {}).texture || def.texture || `${def.id}.png`)
            const facing = meta & 3
            const lDx = facing === 0 ? -1 : (facing === 2 ? 1 : 0)
            const lDz = facing === 1 ? -1 : (facing === 3 ? 1 : 0)
            const nLIdx = localIndex(lx + lDx, ly, lz + lDz)
            const nRIdx = localIndex(lx - lDx, ly, lz - lDz)
            const connL = idLocal[nLIdx] === blockId && (metaLocal[nLIdx] & 3) === facing
            const connR = idLocal[nRIdx] === blockId && (metaLocal[nRIdx] & 3) === facing
            const emitB = (x0, y0, z0, x1, y1, z1, u0, v0, u1, v1) => {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, x0, y0, z0, x1, y1, z1, tileUV, facing, u0, v0, u1, v1)
            }
            const PX = 1 / 16
            if (def.benchStyle === 'booth') {
              const x0 = connL ? 0 : 1.5 * PX
              const x1 = connR ? 1 : 14.5 * PX
              // Dark stained wood plinth base ([16..32, 16..32])
              emitB(x0, 0, 2.2 * PX, x1, 4.5 * PX, 13.0 * PX, 16 / 32, 16 / 32, 1, 1)
              // Warm walnut apron trim, backing board, and top cap rail ([16..32, 0..16])
              emitB(x0, 4.5 * PX, 1.4 * PX, x1, 5.8 * PX, 14.4 * PX, 16 / 32, 0, 1, 16 / 32)
              emitB(x0, 4.5 * PX, 1.0 * PX, x1, 15.2 * PX, 2.0 * PX, 16 / 32, 0, 1, 16 / 32)
              emitB(x0, 15.0 * PX, 1.0 * PX, x1, 16.0 * PX, 5.4 * PX, 16 / 32, 0, 1, 16 / 32)
              // Ribbed dark maroon/burgundy vinyl cushions ([0..16, 0..8] seat, [0..16, 8..16] back)
              emitB(x0, 5.8 * PX, 2.0 * PX, x1, 9.0 * PX, 14.8 * PX, 0, 0, 16 / 32, 8 / 32)
              emitB(x0, 8.6 * PX, 1.6 * PX, x1, 15.0 * PX, 5.2 * PX, 0, 8 / 32, 16 / 32, 16 / 32)
              // Solid warm walnut outer end panels when unconnected
              if (!connL) {
                emitB(0, 0, 1.0 * PX, 1.5 * PX, 10.2 * PX, 14.8 * PX, 16 / 32, 0, 1, 16 / 32)
                emitB(0, 10.2 * PX, 1.0 * PX, 1.5 * PX, 16.0 * PX, 5.6 * PX, 16 / 32, 0, 1, 16 / 32)
              }
              if (!connR) {
                emitB(14.5 * PX, 0, 1.0 * PX, 1, 10.2 * PX, 14.8 * PX, 16 / 32, 0, 1, 16 / 32)
                emitB(14.5 * PX, 10.2 * PX, 1.0 * PX, 1, 16.0 * PX, 5.6 * PX, 16 / 32, 0, 1, 16 / 32)
              }
              continue
            }
            const x0 = connL ? 0 : 2.4 * PX
            const x1 = connR ? 1 : 13.6 * PX
            // Wood seat & backrest (park_bench.png left half [0..16, 0..8])
            emitB(x0, 6.8 * PX, 4.2 * PX, x1, 8.3 * PX, 12.4 * PX, 0, 0, 16 / 32, 8 / 32)
            emitB(x0, 10.0 * PX, 3.5 * PX, x1, 15.5 * PX, 4.9 * PX, 0, 0, 16 / 32, 8 / 32)
            // Cast-iron outer end frames (park_bench.png right half [16..32, 0..16])
            if (!connL) {
              emitB(0.8 * PX, 0, 3.5 * PX, 2.4 * PX, 7.0 * PX, 12.5 * PX, 16 / 32, 0, 24 / 32, 8 / 32)
              emitB(0.8 * PX, 7.0 * PX, 4.9 * PX, 2.4 * PX, 10.0 * PX, 11.5 * PX, 16 / 32, 0, 24 / 32, 4 / 32)
              emitB(0.8 * PX, 7.0 * PX, 3.2 * PX, 2.4 * PX, 16.0 * PX, 4.9 * PX, 16 / 32, 0, 19 / 32, 10 / 32)
            }
            if (!connR) {
              emitB(13.6 * PX, 0, 3.5 * PX, 15.2 * PX, 7.0 * PX, 12.5 * PX, 16 / 32, 0, 24 / 32, 8 / 32)
              emitB(13.6 * PX, 7.0 * PX, 4.9 * PX, 15.2 * PX, 10.0 * PX, 11.5 * PX, 16 / 32, 0, 24 / 32, 4 / 32)
              emitB(13.6 * PX, 7.0 * PX, 3.2 * PX, 15.2 * PX, 16.0 * PX, 4.9 * PX, 16 / 32, 0, 19 / 32, 10 / 32)
            }
            continue
          }

          if (def.shape === 'pipe') {
            const tileUV = atlas.getUV((def.faces?.all || {}).texture || def.texture)
            const hasPX = idLocal[localIndex(lx + 1, ly, lz)] === blockId
            const hasNX = idLocal[localIndex(lx - 1, ly, lz)] === blockId
            const hasPY = ly + 1 < CHUNK_HEIGHT && idLocal[localIndex(lx, ly + 1, lz)] === blockId
            const hasNY = ly > 0 && idLocal[localIndex(lx, ly - 1, lz)] === blockId
            const hasPZ = idLocal[localIndex(lx, ly, lz + 1)] === blockId
            const hasNZ = idLocal[localIndex(lx, ly, lz - 1)] === blockId

            const horizX = (hasPX ? 1 : 0) + (hasNX ? 1 : 0)
            const horizZ = (hasPZ ? 1 : 0) + (hasNZ ? 1 : 0)
            const horizCount = horizX + horizZ
            const vertCount = (hasPY ? 1 : 0) + (hasNY ? 1 : 0)
            const totalConns = horizCount + vertCount
            const axis = meta & 3

            const pMin = 0.34
            const pMax = 0.66
            const isPureStraight =
              totalConns === 0 ||
              (vertCount === 0 && horizX === 2 && horizZ === 0) ||
              (vertCount === 0 && horizZ === 2 && horizX === 0) ||
              (horizCount === 0 && vertCount === 2) ||
              (totalConns === 1 && (
                (axis === 0 && vertCount === 1) ||
                (axis === 1 && horizX === 1) ||
                (axis === 2 && horizZ === 1)
              ))

            if (isPureStraight) {
              let effAxis = axis
              if (totalConns > 0) effAxis = vertCount > 0 ? 0 : horizX > 0 ? 1 : 2
              if (effAxis === 1) {
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0, pMin, pMin, 1, pMax, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                if ((wx & 1) === 0) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.42, 0.30, 0.30, 0.58, 0.70, 0.70, tileUV, 0, 0.52, 0.02, 0.98, 0.48)
              } else if (effAxis === 2) {
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, pMin, 0, pMax, pMax, 1, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                if ((wz & 1) === 0) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.30, 0.30, 0.42, 0.70, 0.70, 0.58, tileUV, 0, 0.52, 0.02, 0.98, 0.48)
              } else {
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, 0, pMin, pMax, 1, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
                if ((ly & 1) === 0) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.30, 0.42, 0.30, 0.70, 0.58, 0.70, tileUV, 0, 0.52, 0.02, 0.98, 0.48)
              }
            } else {
              let armPX = hasPX, armNX = hasNX, armPY = hasPY, armNY = hasNY, armPZ = hasPZ, armNZ = hasNZ
              if (totalConns === 1) {
                if (axis === 1 && horizX === 0) { armPX = true; armNX = true }
                else if (axis === 2 && horizZ === 0) { armPZ = true; armNZ = true }
                else if (axis === 0 && vertCount === 0) { armPY = true; armNY = true }
              }

              const armCount = (armPX ? 1 : 0) + (armNX ? 1 : 0) + (armPY ? 1 : 0) + (armNY ? 1 : 0) + (armPZ ? 1 : 0) + (armNZ ? 1 : 0)
              const hasHorizThrough = (armPX && armNX) || (armPZ && armNZ)
              const isCrossFaucet =
                (hasHorizThrough && (armPY || armNY)) ||
                ((armPX || armNX || armPZ || armNZ) && armPY && armNY) ||
                armCount >= 3

              if (isCrossFaucet) {
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.25, 0.25, 0.25, 0.75, 0.75, 0.75, tileUV, 0, 0.52, 0.02, 0.98, 0.48)
              } else {
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.28, 0.28, 0.28, 0.72, 0.72, 0.72, tileUV, 0, 0.52, 0.02, 0.98, 0.48)
              }

              if (armPX) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.5, pMin, pMin, 1.0, pMax, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
              if (armNX) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0, pMin, pMin, 0.5, pMax, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
              if (armPY) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, 0.5, pMin, pMax, 1.0, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
              if (armNY) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, 0.0, pMin, pMax, 0.5, pMax, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
              if (armPZ) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, pMin, 0.5, pMax, pMax, 1.0, tileUV, 0, 0.02, 0.02, 0.48, 0.98)
              if (armNZ) emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, pMin, pMin, 0.0, pMax, pMax, 0.5, tileUV, 0, 0.02, 0.02, 0.48, 0.98)

              if (isCrossFaucet) {
                let fr = 0
                if (!armPZ && solidLocal[localIndex(lx, ly, lz + 1)] === 0) fr = 0
                else if (!armNZ && solidLocal[localIndex(lx, ly, lz - 1)] === 0) fr = 2
                else if (!armPX && solidLocal[localIndex(lx + 1, ly, lz)] === 0) fr = 3
                else if (!armNX && solidLocal[localIndex(lx - 1, ly, lz)] === 0) fr = 1
                else if (!armPZ) fr = 0
                else if (!armNZ) fr = 2
                else if (!armPX) fr = 3
                else if (!armNX) fr = 1

                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.43, 0.43, 0.72, 0.57, 0.57, 0.90, tileUV, fr, 0.52, 0.02, 0.98, 0.48)
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.44, 0.29, 0.80, 0.56, 0.44, 0.91, tileUV, fr, 0.52, 0.02, 0.98, 0.48)
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.30, 0.46, 0.90, 0.70, 0.54, 0.97, tileUV, fr, 0.52, 0.52, 0.98, 0.98)
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.46, 0.30, 0.90, 0.54, 0.70, 0.97, tileUV, fr, 0.52, 0.52, 0.98, 0.98)
                emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.45, 0.45, 0.91, 0.55, 0.55, 0.98, tileUV, fr, 0.52, 0.02, 0.98, 0.48)
              }
            }
            continue
          }

          if (def.shape === 'door') {
            const facing = meta & 3
            const isOpen = (meta & 4) !== 0
            const isTop = (meta & 8) !== 0
            const fallbackTex = isOpen
              ? (def.faces?.open?.texture || def.faces?.all?.texture || def.texture)
              : (def.faces?.all?.texture || def.texture)
            const frameTex = (isOpen && def.faces?.frame_open?.texture) || def.faces?.frame?.texture || fallbackTex
            const panelTex = isTop
              ? ((isOpen && def.faces?.top_open?.texture) || def.faces?.top?.texture || fallbackTex)
              : ((isOpen && def.faces?.bottom_open?.texture) || def.faces?.bottom?.texture || fallbackTex)
            const frameUV = atlas.getUV(frameTex)
            const panelUV = atlas.getUV(panelTex)

            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0, 0.0, 0.36, 0.12, 1.0, 0.64, frameUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.88, 0.0, 0.36, 1.0, 1.0, 0.64, frameUV, facing)
            if (isTop) {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.12, 0.88, 0.36, 0.88, 1.0, 0.64, frameUV, facing)
            }
            if (isOpen) {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.12, 0.0, 0.44, 0.24, isTop ? 0.88 : 1.0, 0.98, panelUV, facing)
            } else {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.12, 0.0, 0.43, 0.88, isTop ? 0.88 : 1.0, 0.57, panelUV, facing)
            }
            continue
          }

          if (def.shape === 'power_box') {
            const facing = meta & 3
            const solved = (meta & 4) !== 0
            const texKey = solved ? (def.faces?.on?.texture || def.faces?.all?.texture) : (def.faces?.all?.texture)
            const tileUV = atlas.getUV(texKey)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.20, 0.12, 0.0, 0.80, 0.88, 0.28, tileUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.43, 0.88, 0.04, 0.57, 1.0, 0.18, tileUV, facing, 0.0, 0.0, 0.35, 0.35)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.44, 0.0, 0.04, 0.56, 0.12, 0.18, tileUV, facing, 0.0, 0.0, 0.35, 0.35)
            continue
          }

          if (def.shape === 'safe') {
            const facing = meta & 3
            const isOpen = (meta & 4) !== 0
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontUV = atlas.getUV(def.faces?.front?.texture || def.faces?.all?.texture)
            const openUV = atlas.getUV(def.faces?.open?.texture || def.faces?.all?.texture)

            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.10, 0.0, 0.10, 0.90, 0.88, 0.82, sideUV, facing)
            if (isOpen) {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.14, 0.04, 0.80, 0.86, 0.84, 0.85, openUV, facing)
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.08, 0.04, 0.78, 0.20, 0.84, 1.0, frontUV, facing)
            } else {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.12, 0.04, 0.82, 0.88, 0.84, 0.90, frontUV, facing)
            }
            continue
          }

          if (def.shape === 'chest') {
            const facing = meta & 3
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontUV = atlas.getUV(def.faces?.front?.texture || def.faces?.all?.texture)
            const topUV = atlas.getUV(def.faces?.top?.texture || def.faces?.all?.texture)

            // Main chest base & lid + front face panel + 3D brass latch
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0625, 0.0, 0.0625, 0.9375, 0.60, 0.90, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0625, 0.625, 0.0625, 0.9375, 0.85, 0.90, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0625, 0.85, 0.0625, 0.9375, 0.875, 0.9375, topUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0625, 0.0, 0.90, 0.9375, 0.85, 0.9375, frontUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.4375, 0.46, 0.9375, 0.5625, 0.68, 0.99, frontUV, facing, 0.375, 0.25, 0.625, 0.56)
            continue
          }

          if (def.shape === 'vending_machine' || def.shape === 'arcade_machine' || def.shape === 'bed') {
            if ((meta & 8) === 0) {
              blockEntities.push({ x: wx, y: ly, z: wz, blockId, meta })
            }
            continue
          }

          if (def.shape === 'server_rack') {
            const facing = meta & 3
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontUV = atlas.getUV(def.faces?.front?.texture || def.faces?.all?.texture)
            const topUV = atlas.getUV(def.faces?.top?.texture || def.faces?.all?.texture)
            // Cabinet chassis + top vent cap + recessed blade front
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.08, 0.0, 0.08, 0.92, 0.94, 0.86, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.08, 0.94, 0.08, 0.92, 1.0, 0.92, topUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.10, 0.04, 0.86, 0.90, 0.94, 0.92, frontUV, facing)
            continue
          }

          if (def.shape === 'floppy_console') {
            const facing = meta & 3
            const collected = (meta & 4) !== 0
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontTex = collected
              ? (def.faces?.on?.texture || def.faces?.front?.texture || def.faces?.all?.texture)
              : (def.faces?.front?.texture || def.faces?.all?.texture)
            const frontUV = atlas.getUV(frontTex)
            // Lower console pedestal + angled drive/CRT face
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.08, 0.0, 0.08, 0.92, 0.56, 0.88, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.12, 0.56, 0.14, 0.88, 0.94, 0.80, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.14, 0.10, 0.80, 0.86, 0.90, 0.90, frontUV, facing, 0, 0, 1, 1, true)
            continue
          }

          if (def.shape === 'control_panel') {
            const facing = meta & 3
            const active = (meta & 4) !== 0
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontTex = active
              ? (def.faces?.on?.texture || def.faces?.front?.texture || def.faces?.all?.texture)
              : (def.faces?.front?.texture || def.faces?.all?.texture)
            const frontUV = atlas.getUV(frontTex)
            // Heavy command console base + keyboard ledge + upper display housing
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.04, 0.0, 0.08, 0.96, 0.48, 0.92, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.06, 0.48, 0.12, 0.94, 0.96, 0.78, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.08, 0.48, 0.78, 0.92, 0.92, 0.88, frontUV, facing, 0, 0, 1, 1, true)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.10, 0.08, 0.90, 0.90, 0.46, 0.96, frontUV, facing, 0.0, 0.5, 1.0, 1.0)
            continue
          }

          if (def.shape === 'power_calibrator') {
            const facing = meta & 3
            const calibrated = (meta & 4) !== 0
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontTex = calibrated
              ? (def.faces?.on?.texture || def.faces?.front?.texture || def.faces?.all?.texture)
              : (def.faces?.front?.texture || def.faces?.all?.texture)
            const frontUV = atlas.getUV(frontTex)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.04, 0.0, 0.08, 0.96, 0.48, 0.92, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.06, 0.48, 0.12, 0.94, 0.96, 0.78, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.08, 0.48, 0.78, 0.92, 0.92, 0.88, frontUV, facing, 0, 0, 1, 1, true)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.10, 0.08, 0.90, 0.90, 0.46, 0.96, frontUV, facing, 0.0, 0.5, 1.0, 1.0)
            continue
          }

          if (def.shape === 'control_monitor') {
            const facing = meta & 3
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontUV = atlas.getUV(def.faces?.front?.texture || def.faces?.all?.texture)
            // Stand + 2x2 CRT monitor enclosure + screen face
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.28, 0.0, 0.28, 0.72, 0.16, 0.68, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.08, 0.16, 0.16, 0.92, 0.94, 0.80, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.10, 0.18, 0.80, 0.90, 0.92, 0.88, frontUV, facing, 0, 0, 1, 1, true)
            continue
          }

          if (def.shape === 'tv') {
            const facing = meta & 3
            const isOff = (meta & 4) !== 0
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontTex = isOff
              ? (def.faces?.off?.texture || def.offTexture || def.faces?.front?.texture || def.faces?.all?.texture)
              : (def.faces?.front?.texture || def.faces?.all?.texture)
            const frontUV = atlas.getUV(frontTex)
            // Retro hotel CRT casing + recessed tube + bunny-ear antenna nubs
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.12, 0.0, 0.14, 0.88, 0.78, 0.80, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.15, 0.05, 0.80, 0.85, 0.73, 0.86, frontUV, facing, 0, 0, 1, 1, !isOff, isOff ? 0 : 1.0)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.36, 0.78, 0.40, 0.64, 0.84, 0.56, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.34, 0.84, 0.45, 0.39, 0.98, 0.50, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.61, 0.84, 0.45, 0.66, 0.98, 0.50, sideUV, facing)
            continue
          }

          if (def.shape === 'security_panel') {
            const facing = meta & 3
            const active = (meta & 4) !== 0
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontTex = active
              ? (def.faces?.on?.texture || def.faces?.front?.texture || def.faces?.all?.texture)
              : (def.faces?.front?.texture || def.faces?.all?.texture)
            const frontUV = atlas.getUV(frontTex)
            // Heavy armored 8-bay VHS security console
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.02, 0.0, 0.06, 0.98, 0.50, 0.94, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.04, 0.50, 0.10, 0.96, 0.98, 0.76, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.06, 0.50, 0.76, 0.94, 0.94, 0.86, frontUV, facing, 0, 0, 1, 1, true)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.08, 0.08, 0.92, 0.92, 0.48, 0.98, frontUV, facing, 0.0, 0.45, 1.0, 1.0, active)
            continue
          }

          if (def.shape === 'security_monitor') {
            const facing = meta & 3
            const sideUV = atlas.getUV(def.faces?.all?.texture)
            const frontUV = atlas.getUV(def.faces?.front?.texture || def.faces?.all?.texture)
            // Sleek wide flatscreen security monitor panel + glowing live CCTV screen
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.03, 0.04, 0.14, 0.97, 0.96, 0.36, sideUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.06, 0.08, 0.36, 0.94, 0.92, 0.43, frontUV, facing, 0, 0, 1, 1, true, 2.0)
            continue
          }

          if (def.shape === 'run_door') {
            const facing = meta & 3
            const isTop = (meta & 8) !== 0
            const frameUV = atlas.getUV(def.faces?.frame?.texture || def.faces?.all?.texture)
            const panelUV = atlas.getUV(isTop ? (def.faces?.top?.texture || def.faces?.all?.texture) : (def.faces?.bottom?.texture || def.faces?.all?.texture))
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0, 0.0, 0.34, 0.14, 1.0, 0.66, frameUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.86, 0.0, 0.34, 1.0, 1.0, 0.66, frameUV, facing)
            if (isTop) {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.14, 0.86, 0.34, 0.86, 1.0, 0.66, frameUV, facing)
            }
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.14, 0.0, 0.45, 0.86, isTop ? 0.86 : 1.0, 0.55, panelUV, facing, 0, 0, 1, 1, true)
            continue
          }

          if (def.shape === 'candelabra') {
            const facing = def.directional ? (meta & 3) : 0
            const cUV = atlas.getUV(def.faces?.all?.texture || 'candelabra.png')
            // Brass base + central stem + crossbar arms
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.34, 0.0, 0.34, 0.66, 0.08, 0.66, cUV, facing, 0.0, 0.6, 1.0, 1.0)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.45, 0.08, 0.45, 0.55, 0.42, 0.55, cUV, facing, 0.0, 0.6, 1.0, 1.0)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.22, 0.36, 0.46, 0.78, 0.43, 0.54, cUV, facing, 0.0, 0.6, 1.0, 1.0)
            // Three wax candles (left, center, right)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.46, 0.42, 0.46, 0.54, 0.72, 0.54, cUV, facing, 0.0, 0.26, 1.0, 0.55)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.23, 0.43, 0.46, 0.31, 0.67, 0.54, cUV, facing, 0.0, 0.26, 1.0, 0.55)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.69, 0.43, 0.46, 0.77, 0.67, 0.54, cUV, facing, 0.0, 0.26, 1.0, 0.55)
            // Emissive flame tips (omitted when unlit via meta & 4)
            if ((meta & 4) === 0) {
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.47, 0.72, 0.47, 0.53, 0.84, 0.53, cUV, facing, 0.0, 0.0, 1.0, 0.22, true)
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.24, 0.67, 0.47, 0.30, 0.79, 0.53, cUV, facing, 0.0, 0.0, 1.0, 0.22, true)
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.70, 0.67, 0.47, 0.76, 0.79, 0.53, cUV, facing, 0.0, 0.0, 1.0, 0.22, true)
            }
            continue
          }

          if (def.shape === 'painting') {
            const facing = meta & 3
            const variant = (meta >> 2) & 63
            const frameUV = atlas.getUV(def.faces?.frame?.texture || def.faces?.all?.texture || 'oak_planks.png')
            const variantSpec = def.faces?.variant || def.faces?.[`variant${variant}`] || def.faces?.all
            const artUV = variantSpec?.atlas && typeof atlas.getVariantUV === 'function'
              ? atlas.getVariantUV(variantSpec.atlas, variant)
              : atlas.getUV(variantSpec?.texture || 'paintings.png')
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.06, 0.08, 0.0, 0.94, 0.92, 0.04, frameUV, facing)
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.09, 0.11, 0.04, 0.91, 0.89, 0.075, artUV, facing)
            continue
          }

          if (def.shape === 'sword_pedestal') {
            const slabUV = atlas.getUV(def.faces?.all?.texture || 'castle_brick.png')
            emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.0, 0.0, 0.0, 1.0, 0.50, 1.0, slabUV, 0)
            if ((meta & 1) !== 0) {
              const bladeUV = atlas.getUV(def.faces?.blade?.texture || 'black_blade_block.png')
              const hiltUV = atlas.getUV(def.faces?.hilt?.texture || 'castle_pillar_top.png')
              // Black Blade plunged deep into the stone slab
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.44, 0.50, 0.47, 0.56, 1.04, 0.53, bladeUV, 0)
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.28, 1.02, 0.44, 0.72, 1.09, 0.56, hiltUV, 0)
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.46, 1.09, 0.46, 0.54, 1.24, 0.54, hiltUV, 0)
              emitBox(wx, ly, wz, sr, sg, sb, l0W, l0P, l0R, l0G, l0B, l1W, l1P, l1R, l1G, l1B, 0.43, 1.24, 0.43, 0.57, 1.32, 0.57, bladeUV, 0, 0, 0, 1, 1, true)
            }
            continue
          }
        }

        if (def.shape === 'cross') {
          let faceSpec = def.faces?.all || def.faces?.side || def.faces?.top || Object.values(def.faces || {})[0] || {}
          if (def.faces?.[`stage${meta}`]) {
            faceSpec = def.faces[`stage${meta}`]
          } else if (def.faces?.[`variant${meta}`]) {
            faceSpec = def.faces[`variant${meta}`]
          }
          const uv = atlas.getUV(faceSpec.texture)
          const offTex = def.faces?.off?.texture || def.offTexture || faceSpec.texture
          const offUV = atlas.getUV(offTex)

          let heightScale = 1.0
          if (Array.isArray(def.heightVariants) && def.heightVariants.length > 0) {
            heightScale = def.heightVariants[meta % def.heightVariants.length]
            if (heightScale > 1.0 && ly + 1 < CHUNK_HEIGHT && cData[lx + (lz << 4) + ((ly + 1) << 8)] !== 0) {
              heightScale = 0.96
            }
          } else if (def.growable) {
            const stageHeights = [0.82, 0.92, 0.98, 1.0]
            heightScale = stageHeights[Math.min(stageHeights.length - 1, meta)]
          }

          let jx = 0
          let jz = 0
          if (def.variableHeight) {
            jx = (lightPhaseHash(wx, ly, wz) - 0.5) * 0.14
            jz = (lightPhaseHash(wx + 17, ly, wz - 31) - 0.5) * 0.14
          }

          const selfIdx = localIndex(lx, ly, lz)
          const sr = staticR[selfIdx]
          const sg = staticG[selfIdx]
          const sb = staticB[selfIdx]
          const fsr = flashStaticR[selfIdx]
          const fsg = flashStaticG[selfIdx]
          const fsb = flashStaticB[selfIdx]

          const { w0: l0W, p0: l0P, r0: l0R, g0: l0G, b0: l0B, w1: l1W, p1: l1P, r1: l1R, g1: l1G, b1: l1B } =
            pickTop2Flashers(flashers, fCount, selfIdx, _flashOut, lx, ly, lz)

          const halfCross = 0.35
          const yawCross = def.variableHeight ? (lightPhaseHash(wx + 37, ly, wz + 59) * Math.PI) : (Math.PI * 0.25)
          const cc = Math.cos(yawCross) * halfCross
          const cs = Math.sin(yawCross) * halfCross
          const flipCross = def.variableHeight && (lightPhaseHash(wx - 19, ly, wz + 43) >= 0.5)
          const cu0 = flipCross ? uv.u1 : uv.u0
          const cu1 = flipCross ? uv.u0 : uv.u1
          const cx = 0.5 + jx
          const cz = 0.5 + jz
          const p1ax = cx - cc, p1az = cz - cs, p1bx = cx + cc, p1bz = cz + cs
          const p2ax = cx + cs, p2az = cz - cc, p2bx = cx - cs, p2bz = cz + cc
          const y0 = 0.0
          const y1 = heightScale

          const bfCount = getBlockFlashers(lx, ly, lz)
          const pushCrossV = (px, py, pz, u, v, sh, ci) => {
            const vLight = sampleModelVertexLightAndAO(
              lc, _blkFlashers, bfCount,
              lx, ly, lz,
              px, py, pz,
              0, 0.25, 0,
              true, false, _mvOut,
              bfCount > 0 ? _quadFlashW : null,
              bfCount > 0 ? ci * bfCount : 0
            )
              pushOpaqueVert(
                wx + px, ly + py, wz + pz, u, v, -1.0, -1.0, sh * vLight.ao,
                vLight.sr, vLight.sg, vLight.sb,
                0.0, -2.0, 1.0, 1.0, 1.0,
                0.0, -2.0, 1.0, 1.0, 1.0,
                vLight.fsr, vLight.fsg, vLight.fsb, vLight.sky
              )
          }

          // Plane 1
          pushCrossV(p1ax, y0, p1az, cu0, uv.v1, 0.96, 0)
          pushCrossV(p1bx, y0, p1bz, cu1, uv.v1, 0.96, 1)
          pushCrossV(p1bx, y1, p1bz, cu1, uv.v0, 0.96, 2)
          pushCrossV(p1ax, y1, p1az, cu0, uv.v0, 0.96, 3)
          if (bfCount > 0) applyQuadUniformFlashers(ovLen - 100, bfCount)
          pushOpaqueQuadIndices()
          // Plane 2
          pushCrossV(p1bx, y0, p1bz, cu0, uv.v1, 0.90, 0)
          pushCrossV(p1ax, y0, p1az, cu1, uv.v1, 0.90, 1)
          pushCrossV(p1ax, y1, p1az, cu1, uv.v0, 0.90, 2)
          pushCrossV(p1bx, y1, p1bz, cu0, uv.v0, 0.90, 3)
          if (bfCount > 0) applyQuadUniformFlashers(ovLen - 100, bfCount)
          pushOpaqueQuadIndices()
          // Plane 3
          pushCrossV(p2ax, y0, p2az, cu0, uv.v1, 0.94, 0)
          pushCrossV(p2bx, y0, p2bz, cu1, uv.v1, 0.94, 1)
          pushCrossV(p2bx, y1, p2bz, cu1, uv.v0, 0.94, 2)
          pushCrossV(p2ax, y1, p2az, cu0, uv.v0, 0.94, 3)
          if (bfCount > 0) applyQuadUniformFlashers(ovLen - 100, bfCount)
          pushOpaqueQuadIndices()
          // Plane 4
          pushCrossV(p2bx, y0, p2bz, cu0, uv.v1, 0.88, 0)
          pushCrossV(p2ax, y0, p2az, cu1, uv.v1, 0.88, 1)
          pushCrossV(p2ax, y1, p2az, cu1, uv.v0, 0.88, 2)
          pushCrossV(p2bx, y1, p2bz, cu0, uv.v0, 0.88, 3)
          if (bfCount > 0) applyQuadUniformFlashers(ovLen - 100, bfCount)
          pushOpaqueQuadIndices()
          continue
        }

        if (def.shape === 'cake') {
          const bites = Math.min(6, meta & 7)
          const minX = (1 + bites * 2) / 16
          const maxX = 15 / 16
          const minY = 0
          const maxY = 0.5
          const minZ = 1 / 16
          const maxZ = 15 / 16

          const uvTop = atlas.getUV((def.faces?.top || def.faces?.all || {}).texture || def.texture)
          const uvBot = atlas.getUV((def.faces?.bottom || def.faces?.all || {}).texture || def.texture)
          const uvSide = atlas.getUV((def.faces?.side || def.faces?.all || {}).texture || def.texture)
          const uvInner = atlas.getUV((def.faces?.inner || def.faces?.side || def.faces?.all || {}).texture || def.texture)
          const bfCount = getBlockFlashers(lx, ly, lz)

          const emitCakeFace = (uvObj, sh, fnx, fny, fnz, u0f, u1f, v0f, v1f, p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p3x, p3y, p3z, lu0, lv0, lu1, lv1, lu2, lv2, lu3, lv3) => {
            const uS = uvObj.u1 - uvObj.u0
            const vS = uvObj.v1 - uvObj.v0
            const ua = uvObj.u0 + u0f * uS, ub = uvObj.u0 + u1f * uS
            const va = uvObj.v0 + v0f * vS, vb = uvObj.v0 + v1f * vS
            const u0 = lu0 ? ub : ua, v0 = lv0 ? vb : va
            const u1 = lu1 ? ub : ua, v1 = lv1 ? vb : va
            const u2 = lu2 ? ub : ua, v2 = lv2 ? vb : va
            const u3 = lu3 ? ub : ua, v3 = lv3 ? vb : va
            const pushCakeV = (px, py, pz, u, v, ci) => {
              const vLight = sampleModelVertexLightAndAO(
                lc, _blkFlashers, bfCount,
                lx, ly, lz,
                px, py, pz,
                fnx, fny, fnz,
                false, false, _mvOut,
                bfCount > 0 ? _quadFlashW : null,
                bfCount > 0 ? ci * bfCount : 0
              )
              pushOpaqueVert(
                wx + px, ly + py, wz + pz, u, v, -1.0, -1.0, sh * vLight.ao,
                vLight.sr, vLight.sg, vLight.sb,
                0.0, -2.0, 1.0, 1.0, 1.0,
                0.0, -2.0, 1.0, 1.0, 1.0,
                vLight.fsr, vLight.fsg, vLight.fsb, vLight.sky
              )
            }
            pushCakeV(p0x, p0y, p0z, u0, v0, 0)
            pushCakeV(p1x, p1y, p1z, u1, v1, 1)
            pushCakeV(p2x, p2y, p2z, u2, v2, 2)
            pushCakeV(p3x, p3y, p3z, u3, v3, 3)
            if (bfCount > 0) applyQuadUniformFlashers(ovLen - 100, bfCount)
            pushOpaqueQuadIndices()
          }

          emitCakeFace(uvTop, 1.0, 0, 1, 0, minX, maxX, minZ, maxZ, minX, maxY, minZ, minX, maxY, maxZ, maxX, maxY, maxZ, maxX, maxY, minZ, 0,0, 0,1, 1,1, 1,0)
          emitCakeFace(uvBot, 0.80, 0, -1, 0, minX, maxX, minZ, maxZ, minX, minY, minZ, maxX, minY, minZ, maxX, minY, maxZ, minX, minY, maxZ, 0,1, 1,1, 1,0, 0,0)
          emitCakeFace(uvSide, 0.94, 0, 0, 1, minX, maxX, 0, 1, minX, minY, maxZ, maxX, minY, maxZ, maxX, maxY, maxZ, minX, maxY, maxZ, 0,1, 1,1, 1,0, 0,0)
          emitCakeFace(uvSide, 0.88, 0, 0, -1, minX, maxX, 0, 1, maxX, minY, minZ, minX, minY, minZ, minX, maxY, minZ, maxX, maxY, minZ, 0,1, 1,1, 1,0, 0,0)
          emitCakeFace(uvSide, 0.91, 1, 0, 0, minZ, maxZ, 0, 1, maxX, minY, maxZ, maxX, minY, minZ, maxX, maxY, minZ, maxX, maxY, maxZ, 0,1, 1,1, 1,0, 0,0)
          emitCakeFace(bites > 0 ? uvInner : uvSide, 0.85, -1, 0, 0, minZ, maxZ, 0, 1, minX, minY, minZ, minX, minY, maxZ, minX, maxY, maxZ, minX, maxY, minZ, 0,1, 1,1, 1,0, 0,0)
          continue
        }

        if (def.shape === 'rubble_pile') {
          const uvAll = atlas.getUV((def.faces?.all || def.faces?.top || def.faces?.side || {}).texture || def.texture)
          const uvS = uvAll.u1 - uvAll.u0
          const uvT = uvAll.v1 - uvAll.v0
          const bfCount = getBlockFlashers(lx, ly, lz)

          // Deterministic spatial hash per world voxel -> 4 presets x 4 quarter-turn rotations (16 distinct piles)
          let rHash = (Math.imul(wx, 374761393) ^ Math.imul(ly, 668265263) ^ Math.imul(wz, 2147483647)) >>> 0
          rHash = Math.imul(rHash ^ (rHash >>> 13), 1274126177) >>> 0
          rHash = (rHash ^ (rHash >>> 16)) >>> 0
          const variant = rHash & 3
          const rot = (rHash >>> 2) & 3
          const hasAboveRubble = ly + 1 < CHUNK_HEIGHT && idLocal[localIndex(lx, ly + 1, lz)] === blockId
          const belowId = ly - 1 >= 0 ? idLocal[localIndex(lx, ly - 1, lz)] : 0
          const hasBelowSolid = belowId > 0 && (opaqueTable[belowId] === 1 || solidTable[belowId] === 1 || belowId === blockId)
          const jitterY = ((rHash >>> 4) & 3) * 0.025
          let boxSeq = 0

          const emitRubbleFace = (sh, fnx, fny, fnz, u0f, u1f, v0f, v1f, p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p3x, p3y, p3z) => {
            const ua = uvAll.u0 + Math.max(0, Math.min(1, u0f)) * uvS
            const ub = uvAll.u0 + Math.max(0, Math.min(1, u1f)) * uvS
            const va = uvAll.v0 + Math.max(0, Math.min(1, v0f)) * uvT
            const vb = uvAll.v0 + Math.max(0, Math.min(1, v1f)) * uvT
            const pushRV = (px, py, pz, u, v, ci) => {
              const vLight = sampleModelVertexLightAndAO(
                lc, _blkFlashers, bfCount,
                lx, ly, lz,
                px, py, pz,
                fnx, fny, fnz,
                false, false, _mvOut,
                bfCount > 0 ? _quadFlashW : null,
                bfCount > 0 ? ci * bfCount : 0
              )
              pushOpaqueVert(
                wx + px, ly + py, wz + pz, u, v, -1.0, -1.0, sh * vLight.ao,
                vLight.sr, vLight.sg, vLight.sb,
                0.0, -2.0, 1.0, 1.0, 1.0,
                0.0, -2.0, 1.0, 1.0, 1.0,
                vLight.fsr, vLight.fsg, vLight.fsb, vLight.sky
              )
            }
            pushRV(p0x, p0y, p0z, ua, vb, 0)
            pushRV(p1x, p1y, p1z, ub, vb, 1)
            pushRV(p2x, p2y, p2z, ub, va, 2)
            pushRV(p3x, p3y, p3z, ua, va, 3)
            if (bfCount > 0) applyQuadUniformFlashers(ovLen - 100, bfCount)
            pushOpaqueQuadIndices()
          }

          const emitRubbleBox = (bx0, by0, bz0, bx1, by1, bz1) => {
            const bi = boxSeq++
            // Keep outer sides strictly inset from [0..1] to avoid z-fighting with walls or neighboring rubble
            const cx0 = Math.max(0.014, Math.min(0.986, bx0))
            const cx1 = Math.max(cx0 + 0.04, Math.min(0.986, bx1))
            const cz0 = Math.max(0.014, Math.min(0.986, bz0))
            const cz1 = Math.max(cz0 + 0.04, Math.min(0.986, bz1))
            // Rotate sub-box around center (0.5, 0.5) by rot * 90 deg
            let x0 = cx0, z0 = cz0, x1 = cx1, z1 = cz1
            if (rot === 1) {
              x0 = 1 - cz1; x1 = 1 - cz0; z0 = cx0; z1 = cx1
            } else if (rot === 2) {
              x0 = 1 - cx1; x1 = 1 - cx0; z0 = 1 - cz1; z1 = 1 - cz0
            } else if (rot === 3) {
              x0 = cz0; x1 = cz1; z0 = 1 - cx1; z1 = 1 - cx0
            }
            const onBase = by0 <= 0.002
            const y0 = onBase ? (hasBelowSolid ? 0.0 : 0.004 + bi * 0.002) : Math.max(0.004, Math.min(0.94, by0))
            const y1 = Math.max(y0 + 0.04, Math.min(0.988, by1))
            const skipBottom = onBase && hasBelowSolid
            emitRubbleFace(1.0, 0, 1, 0, x0, x1, z0, z1, x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0)
            if (!skipBottom) {
              emitRubbleFace(0.76, 0, -1, 0, x0, x1, z0, z1, x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1)
            }
            emitRubbleFace(0.92, 0, 0, 1, x0, x1, 1 - y1, 1 - y0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1)
            emitRubbleFace(0.86, 0, 0, -1, x0, x1, 1 - y1, 1 - y0, x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0)
            emitRubbleFace(0.90, 1, 0, 0, z0, z1, 1 - y1, 1 - y0, x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1)
            emitRubbleFace(0.82, -1, 0, 0, z0, z1, 1 - y1, 1 - y0, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0)
          }

          // When another rubble block rests above, bridge with an irregular core using disjoint face planes
          if (hasAboveRubble) {
            emitRubbleBox(0.08, 0.0, 0.08, 0.92, 0.982, 0.92)
            emitRubbleBox(0.02, 0.0, 0.17, 0.25, 0.66 + jitterY, 0.81)
            emitRubbleBox(0.75, 0.0, 0.21, 0.98, 0.59 + jitterY, 0.85)
            emitRubbleBox(0.19, 0.0, 0.02, 0.79, 0.73 + jitterY, 0.23)
            emitRubbleBox(0.15, 0.0, 0.77, 0.83, 0.52 + jitterY, 0.98)
          } else if (variant === 0) {
            // Broad slumped mound with offset top chunks
            emitRubbleBox(0.02, 0.0, 0.05, 0.96, 0.34, 0.93)
            emitRubbleBox(0.13, 0.30, 0.12, 0.77, 0.64 + jitterY, 0.76)
            emitRubbleBox(0.27, 0.60, 0.24, 0.65, 0.87 + jitterY, 0.63)
            emitRubbleBox(0.69, 0.26, 0.53, 0.98, 0.52, 0.89)
            emitRubbleBox(0.04, 0.0, 0.57, 0.31, 0.46, 0.97)
            emitRubbleBox(0.63, 0.0, 0.02, 0.975, 0.22, 0.35)
          } else if (variant === 1) {
            // Diagonal ridge cresting to loose foreground stones
            emitRubbleBox(0.02, 0.0, 0.02, 0.71, 0.44, 0.73)
            emitRubbleBox(0.08, 0.40, 0.07, 0.53, 0.78 + jitterY, 0.55)
            emitRubbleBox(0.47, 0.0, 0.31, 0.97, 0.38, 0.95)
            emitRubbleBox(0.49, 0.34, 0.43, 0.83, 0.61 + jitterY, 0.79)
            emitRubbleBox(0.04, 0.0, 0.68, 0.41, 0.26, 0.98)
            emitRubbleBox(0.73, 0.0, 0.06, 0.98, 0.20, 0.33)
          } else if (variant === 2) {
            // Twin broken concrete slabs propped at staggered heights
            emitRubbleBox(0.03, 0.0, 0.03, 0.96, 0.28, 0.95)
            emitRubbleBox(0.07, 0.23, 0.14, 0.51, 0.75 + jitterY, 0.85)
            emitRubbleBox(0.52, 0.24, 0.07, 0.93, 0.56 + jitterY, 0.67)
            emitRubbleBox(0.19, 0.70, 0.26, 0.45, 0.92, 0.61)
            emitRubbleBox(0.58, 0.22, 0.66, 0.91, 0.44, 0.93)
            emitRubbleBox(0.36, 0.25, 0.34, 0.65, 0.49, 0.65)
          } else {
            // Corner-packed masonry heap spilling across the floor
            emitRubbleBox(0.02, 0.0, 0.02, 0.83, 0.38, 0.81)
            emitRubbleBox(0.05, 0.33, 0.05, 0.55, 0.71 + jitterY, 0.57)
            emitRubbleBox(0.11, 0.65, 0.10, 0.41, 0.92, 0.39)
            emitRubbleBox(0.53, 0.0, 0.49, 0.97, 0.30, 0.96)
            emitRubbleBox(0.25, 0.31, 0.55, 0.73, 0.52, 0.87)
            emitRubbleBox(0.65, 0.0, 0.09, 0.95, 0.24, 0.43)
          }
          continue
        }

        if (def.shape === 'stairs') {
          const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
          const uvTop = atlas.getUV((def.faces?.top || def.faces?.all || {}).texture || defaultTex)
          const uvBot = atlas.getUV((def.faces?.bottom || def.faces?.all || {}).texture || defaultTex)
          const uvSide = atlas.getUV((def.faces?.side || def.faces?.all || {}).texture || defaultTex)
          const bfCount = getBlockFlashers(lx, ly, lz)
          const startX = wx - lx
          const startZ = wz - lz
          const isStairAt = (qx, qy, qz) => {
            if (qy < 0 || qy >= CHUNK_HEIGHT) return false
            const qlx = qx - startX
            const qlz = qz - startZ
            if (qlx >= -1 && qlx <= 16 && qlz >= -1 && qlz <= 16) {
              const nid = idLocal[localIndex(qlx, qy, qlz)]
              return nid > 0 && nid < stairTable.length && stairTable[nid] !== 0
            }
            if (typeof world.getBlockInt === 'function') {
              const nid = world.getBlockInt(qx, qy, qz)
              return nid > 0 && nid < stairTable.length && stairTable[nid] !== 0
            }
            return false
          }
          const getMetaAt = (qx, qy, qz) => {
            if (qy < 0 || qy >= CHUNK_HEIGHT) return 0
            const qlx = qx - startX
            const qlz = qz - startZ
            if (qlx >= -1 && qlx <= 16 && qlz >= -1 && qlz <= 16) {
              return metaLocal[localIndex(qlx, qy, qlz)]
            }
            return typeof world.getBlockMetaInt === 'function' ? world.getBlockMetaInt(qx, qy, qz) : 0
          }
          const shapeIdx = computeStairShape(isStairAt, getMetaAt, wx, ly, wz, meta)
          const boxes = getStairBoxes(meta, shapeIdx)
          const upsideDown = (meta & 4) !== 0
          const isOuterFaceCulled = (dx, dy, dz, fIdx) => {
            const nly = ly + dy
            if (nly < 0 || nly >= CHUNK_HEIGHT) return false
            const nlx = lx + dx
            const nlz = lz + dz
            const nIdx = localIndex(nlx, nly, nlz)
            return (effectiveCullMask(idLocal[nIdx], metaLocal[nIdx]) & OPPOSITE_FACE_BIT[fIdx]) !== 0
          }
          const emitStairFace = (uv, sh, fnx, fny, fnz, u0f, u1f, v0f, v1f, p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p3x, p3y, p3z) => {
            const uSpan = uv.u1 - uv.u0
            const vSpan = uv.v1 - uv.v0
            const ua = uv.u0 + u0f * uSpan
            const ub = uv.u0 + u1f * uSpan
            const va = uv.v0 + v0f * vSpan
            const vb = uv.v0 + v1f * vSpan
            const pushSV = (px, py, pz, u, v, ci) => {
              const vLight = sampleModelVertexLightAndAO(
                lc, _blkFlashers, bfCount,
                lx, ly, lz,
                px, py, pz,
                fnx, fny, fnz,
                false, false, _mvOut,
                bfCount > 0 ? _quadFlashW : null,
                bfCount > 0 ? ci * bfCount : 0
              )
              pushOpaqueVert(
                wx + px, ly + py, wz + pz, u, v, -1.0, -1.0, sh * vLight.ao,
                vLight.sr, vLight.sg, vLight.sb,
                0.0, -2.0, 1.0, 1.0, 1.0,
                0.0, -2.0, 1.0, 1.0, 1.0,
                vLight.fsr, vLight.fsg, vLight.fsb, vLight.sky
              )
            }
            pushSV(p0x, p0y, p0z, ua, vb, 0)
            pushSV(p1x, p1y, p1z, ub, vb, 1)
            pushSV(p2x, p2y, p2z, ub, va, 2)
            pushSV(p3x, p3y, p3z, ua, va, 3)
            if (bfCount > 0) applyQuadUniformFlashers(ovLen - 100, bfCount)
            pushOpaqueQuadIndices()
          }
          const overlapsBoxFace = (selfIdx, axis, coord, bA0, bA1, bB0, bB1) => {
            for (let oi = 0; oi < boxes.length; oi++) {
              if (oi === selfIdx) continue
              const ob = boxes[oi]
              if (axis === 0) {
                if ((Math.abs(ob[0] - coord) < 1e-4 || Math.abs(ob[3] - coord) < 1e-4) &&
                    bA0 >= ob[1] - 1e-4 && bA1 <= ob[4] + 1e-4 &&
                    bB0 >= ob[2] - 1e-4 && bB1 <= ob[5] + 1e-4) return true
              } else if (axis === 1) {
                if ((Math.abs(ob[1] - coord) < 1e-4 || Math.abs(ob[4] - coord) < 1e-4) &&
                    bA0 >= ob[0] - 1e-4 && bA1 <= ob[3] + 1e-4 &&
                    bB0 >= ob[2] - 1e-4 && bB1 <= ob[5] + 1e-4) return true
              } else {
                if ((Math.abs(ob[2] - coord) < 1e-4 || Math.abs(ob[5] - coord) < 1e-4) &&
                    bA0 >= ob[0] - 1e-4 && bA1 <= ob[3] + 1e-4 &&
                    bB0 >= ob[1] - 1e-4 && bB1 <= ob[4] + 1e-4) return true
              }
            }
            return false
          }

          for (let bi = 0; bi < boxes.length; bi++) {
            const [x0, y0, z0, x1, y1, z1] = boxes[bi]
            // Top (+Y)
            const skipTop = (bi > 0 && upsideDown && Math.abs(y1 - 0.5) < 1e-4) ||
              (Math.abs(y1 - 1.0) < 1e-4 && isOuterFaceCulled(0, 1, 0, 0))
            if (!skipTop) {
              emitStairFace(uvTop, 1.0, 0, 1, 0, x0, x1, z0, z1, x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0)
            }
            // Bottom (-Y)
            const skipBot = (bi > 0 && !upsideDown && Math.abs(y0 - 0.5) < 1e-4) ||
              (Math.abs(y0) < 1e-4 && isOuterFaceCulled(0, -1, 0, 1))
            if (!skipBot) {
              emitStairFace(uvBot, 0.80, 0, -1, 0, x0, x1, 1 - z1, 1 - z0, x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1)
            }
            // Front (+Z)
            if (!(Math.abs(z1 - 1.0) < 1e-4 && isOuterFaceCulled(0, 0, 1, 2)) && !overlapsBoxFace(bi, 2, z1, x0, x1, y0, y1)) {
              emitStairFace(uvSide, 0.94, 0, 0, 1, x0, x1, 1 - y1, 1 - y0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1)
            }
            // Back (-Z)
            if (!(Math.abs(z0) < 1e-4 && isOuterFaceCulled(0, 0, -1, 3)) && !overlapsBoxFace(bi, 2, z0, x0, x1, y0, y1)) {
              emitStairFace(uvSide, 0.88, 0, 0, -1, 1 - x1, 1 - x0, 1 - y1, 1 - y0, x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0)
            }
            // Right (+X)
            if (!(Math.abs(x1 - 1.0) < 1e-4 && isOuterFaceCulled(1, 0, 0, 4)) && !overlapsBoxFace(bi, 0, x1, y0, y1, z0, z1)) {
              emitStairFace(uvSide, 0.91, 1, 0, 0, 1 - z1, 1 - z0, 1 - y1, 1 - y0, x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1)
            }
            // Left (-X)
            if (!(Math.abs(x0) < 1e-4 && isOuterFaceCulled(-1, 0, 0, 5)) && !overlapsBoxFace(bi, 0, x0, y0, y1, z0, z1)) {
              emitStairFace(uvSide, 0.85, -1, 0, 0, z0, z1, 1 - y1, 1 - y0, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0)
            }
          }
          continue
        }

        const isFluid = blockId === waterId || def.shape === 'fluid'
        const isSlab = !isFluid && def.shape === 'slab'
        const slabState = isSlab ? (meta & 3) : 0
        const slabPassCount = isSlab && slabState === 3 ? 2 : 1
        const cubeVariantIdx = bMeta.variantTextures
          ? pickBlockVariantIndex(wx, ly, wz, bMeta.variantTextures.length)
          : 0

        let fH00 = 1.0
        let fH01 = 1.0
        let fH10 = 1.0
        let fH11 = 1.0
        if (isFluid) {
          const hasFluidAbove = ly + 1 < CHUNK_HEIGHT && idLocal[localIndex(lx, ly + 1, lz)] === blockId
          if (!hasFluidAbove) {
            fH00 = getFluidCornerHeight(idLocal, fluidLocal, blockId, lx, ly, lz)
            fH01 = getFluidCornerHeight(idLocal, fluidLocal, blockId, lx, ly, lz + 1)
            fH10 = getFluidCornerHeight(idLocal, fluidLocal, blockId, lx + 1, ly, lz)
            fH11 = getFluidCornerHeight(idLocal, fluidLocal, blockId, lx + 1, ly, lz + 1)
          }
        }

        for (let slabPass = 0; slabPass < slabPassCount; slabPass++) {
          let partId = blockId
          let partDef = def
          let partBMeta = bMeta
          let partIsForceFullLight = isForceFullLight
          let partIsEmissive = isEmissive
          let partSelfPhase = selfPhase
          let partSelfLevel = selfLevel
          let partVariantIdx = cubeVariantIdx

          let yOffset = 0.0
          let yScale = 1.0
          // sideUvMode: 0 = full [v0..v1], 1 = bottom half [midV..v1], 2 = top half [v0..midV]
          let sideUvMode = 0
          let slabSelfFaceMask = 0

          if (isSlab) {
            if (slabState === 0) {
              yOffset = 0.0
              yScale = 0.5
              sideUvMode = 1
              slabSelfFaceMask = 1
            } else if (slabState === 1) {
              yOffset = 0.5
              yScale = 0.5
              sideUvMode = 2
              slabSelfFaceMask = 2
            } else if (slabState === 2) {
              yOffset = 0.0
              yScale = 1.0
              sideUvMode = 0
              slabSelfFaceMask = 0
            } else {
              // Mixed double slab: pass 0 = bottom half (blockId), pass 1 = top half (world.slabData)
              if (slabPass === 0) {
                yOffset = 0.0
                yScale = 0.5
                sideUvMode = 1
              } else {
                const topNumId = typeof world.getSlabTopNumIdInt === 'function'
                  ? world.getSlabTopNumIdInt(wx, ly, wz)
                  : 0
                if (topNumId > 0 && topNumId !== blockId) {
                  const topDef = Registry.getBlock(topNumId)
                  const topBMeta = blockRenderMeta[topNumId]
                  if (topDef && topBMeta) {
                    partId = topNumId
                    partDef = topDef
                    partBMeta = topBMeta
                    partIsForceFullLight = topBMeta.isForceFullLight
                    partIsEmissive = topBMeta.isEmissive
                    partSelfPhase = (topBMeta.isEmissive || topBMeta.isLightsOutOff)
                      ? (topBMeta.isFlashing ? getConnectedFlashingAnchor(world, wx, ly, wz, topNumId).phase : (topBMeta.isLightsOutOff ? -0.25 : (topBMeta.isForceFullLight ? -2.0 : -1.0)))
                      : -1.0
                    partSelfLevel = topBMeta.selfLevel
                    partVariantIdx = topBMeta.variantTextures
                      ? pickBlockVariantIndex(wx, ly, wz, topBMeta.variantTextures.length)
                      : 0
                  }
                }
                yOffset = 0.5
                yScale = 0.5
                sideUvMode = 2
              }
              slabSelfFaceMask = 0
            }
          }

          for (let fIdx = 0; fIdx < 6; fIdx++) {
            if (isSlab && slabState === 3) {
              if (slabPass === 0 && fIdx === 0) continue
              if (slabPass === 1 && fIdx === 1) continue
            }

            const face = FACES[fIdx]
            const nly = ly + face.dy
            const nlx = lx + face.dx
            const nlz = lz + face.dz
            const nInBoundsY = nly >= 0 && nly < CHUNK_HEIGHT

            if (isFluid) {
              if (nInBoundsY) {
                const nIdx = localIndex(nlx, nly, nlz)
                if (idLocal[nIdx] === blockId) continue
                if ((effectiveCullMask(idLocal[nIdx], metaLocal[nIdx]) & OPPOSITE_FACE_BIT[fIdx]) !== 0) {
                  if (face.dy !== 1 || (fH00 >= 0.999 && fH01 >= 0.999 && fH10 >= 0.999 && fH11 >= 0.999)) {
                    continue
                  }
                }
              }
            } else {
              const nIdx = nInBoundsY ? localIndex(nlx, nly, nlz) : -1
              const nId = nInBoundsY ? idLocal[nIdx] : 0
              const nMeta = nInBoundsY ? metaLocal[nIdx] : 0
              let neighborOccludes = nInBoundsY && (effectiveCullMask(nId, nMeta) & OPPOSITE_FACE_BIT[fIdx]) !== 0
              if (
                !neighborOccludes &&
                nInBoundsY &&
                isSlab &&
                slabState < 2 &&
                face.dy === 0 &&
                slabTable[nId] !== 0 &&
                doubleSlabOpaqueTable[partId] !== 0 &&
                doubleSlabOpaqueTable[nId] !== 0 &&
                (nMeta & 3) === slabState
              ) {
                neighborOccludes = true
              }
              if (!neighborOccludes && nInBoundsY && partDef.opaque === false && nId === partId) {
                // Cull all shared faces for seamless glass panes; otherwise use 3D parity for leaf canopies
                neighborOccludes = partDef.cullSameNeighbor ? true : ((wx + ly + wz) & 1) !== 0
              }
              const keepExposedHalfFace =
                (isSlab && slabState === 0 && face.dy === 1) ||
                (isSlab && slabState === 1 && face.dy === -1)
              if (neighborOccludes && !keepExposedHalfFace) continue
            }

            let faceKey = face.key
            let faceKeyIdx = fIdx === 0 ? 0 : fIdx === 1 ? 1 : 2
            let rotUV90 = false
            if (partDef.axisRotatable) {
              const axis = meta & 3
              if (axis === 1) {
                if (fIdx === 4) { faceKey = 'top'; faceKeyIdx = 0 }
                else if (fIdx === 5) { faceKey = 'bottom'; faceKeyIdx = 1 }
                else {
                  faceKey = 'side'
                  faceKeyIdx = 2
                  rotUV90 = true
                }
              } else if (axis === 2) {
                if (fIdx === 2) { faceKey = 'top'; faceKeyIdx = 0 }
                else if (fIdx === 3) { faceKey = 'bottom'; faceKeyIdx = 1 }
                else {
                  faceKey = 'side'
                  faceKeyIdx = 2
                  if (fIdx === 4 || fIdx === 5) rotUV90 = true
                }
              }
            } else if (face.dy === 0 && partDef.faces?.upper && ly > 0) {
              const belowIdx = localIndex(lx, ly - 1, lz)
              if (idLocal[belowIdx] === partId || opaqueLocal[belowIdx] === 0) {
                faceKey = 'upper'
                faceKeyIdx = 3
              }
            } else if (partDef.rotateTopUV && (face.dy === 1 || face.dy === -1) && ((meta & 1) !== 0)) {
              rotUV90 = true
            }

            const faceInfo = getCubeFaceInfo(atlas, partId, partDef, partBMeta, faceKeyIdx, faceKey, partVariantIdx)
            let uv
            if (faceInfo.hasCTM && !rotUV90 && typeof atlas.getConnectedUV === 'function') {
              const axes = FACE_CTM_AXES[fIdx]
              const requireExposed = faceInfo.requireExposed
              const cR = isConnectedFaceNeighbor(idLocal, lc, partId, lx, ly, lz, face.dx, face.dy, face.dz, axes.ux, axes.uy, axes.uz, requireExposed)
              const cL = isConnectedFaceNeighbor(idLocal, lc, partId, lx, ly, lz, face.dx, face.dy, face.dz, -axes.ux, -axes.uy, -axes.uz, requireExposed)
              let ctmMask
              if (faceInfo.ctmHorizontalOnly) {
                ctmMask = (cR ? 2 : 0) | (cL ? 8 : 0)
              } else {
                const cT = isConnectedFaceNeighbor(idLocal, lc, partId, lx, ly, lz, face.dx, face.dy, face.dz, -axes.vx, -axes.vy, -axes.vz, requireExposed)
                const cB = isConnectedFaceNeighbor(idLocal, lc, partId, lx, ly, lz, face.dx, face.dy, face.dz, axes.vx, axes.vy, axes.vz, requireExposed)
                const cTL = cT && cL && isConnectedFaceNeighbor(idLocal, lc, partId, lx, ly, lz, face.dx, face.dy, face.dz, -axes.ux - axes.vx, -axes.uy - axes.vy, -axes.uz - axes.vz, requireExposed)
                const cTR = cT && cR && isConnectedFaceNeighbor(idLocal, lc, partId, lx, ly, lz, face.dx, face.dy, face.dz, axes.ux - axes.vx, axes.uy - axes.vy, axes.uz - axes.vz, requireExposed)
                const cBR = cB && cR && isConnectedFaceNeighbor(idLocal, lc, partId, lx, ly, lz, face.dx, face.dy, face.dz, axes.ux + axes.vx, axes.uy + axes.vy, axes.uz + axes.vz, requireExposed)
                const cBL = cB && cL && isConnectedFaceNeighbor(idLocal, lc, partId, lx, ly, lz, face.dx, face.dy, face.dz, -axes.ux + axes.vx, -axes.uy + axes.vy, -axes.uz + axes.vz, requireExposed)
                ctmMask =
                  (cT ? 1 : 0) |
                  (cR ? 2 : 0) |
                  (cB ? 4 : 0) |
                  (cL ? 8 : 0) |
                  (cTL ? 16 : 0) |
                  (cTR ? 32 : 0) |
                  (cBR ? 64 : 0) |
                  (cBL ? 128 : 0)
              }
              uv = (faceInfo.skipIsolatedCTM && ctmMask === 0)
                ? faceInfo.uv
                : atlas.getConnectedUV(faceInfo.ctmTex, ctmMask)
            } else {
              uv = faceInfo.uv
            }
            const offUV = faceInfo.offUV

            let top0 = null
            let top1 = null
            let top0Base = 0
            let top1Base = 0

            const selfFaceMask = isFluid
              ? ((face.dy === 1 && nInBoundsY && opaqueLocal[localIndex(nlx, nly, nlz)] === 1) ? 1 : 0)
              : slabSelfFaceMask

            if (!partIsEmissive) {
              if (!hasStatic) _cornerStatic.fill(0)
              if (!hasFlashStatic) _cornerStaticFlash.fill(0)
              if (!hasSkyLight) _cornerSky.fill(0)

              for (let ci = 0; ci < 4; ci++) {
                const c = face.corners[ci]
                computeCornerSampleInto(lc, lx, ly, lz, face, selfFaceMask, c.x, c.y, c.z, ci)
                if (isFluid) _cornerAOs[ci] = 1.0

                if (hasStatic || hasFlashStatic || hasSkyLight) {
                  const n = _cornerCellCounts[ci]
                  const cBase = ci * 4
                  const invN = 1 / n
                  const sBase = ci * 3
                  if (hasStatic) {
                    let sr = 0, sg = 0, sb = 0
                    for (let k = 0; k < n; k++) {
                      const cellIdx = _cornerCells[cBase + k]
                      sr += staticR[cellIdx]
                      sg += staticG[cellIdx]
                      sb += staticB[cellIdx]
                    }
                    _cornerStatic[sBase] = sr * invN
                    _cornerStatic[sBase + 1] = sg * invN
                    _cornerStatic[sBase + 2] = sb * invN
                  }
                  if (hasFlashStatic) {
                    let fsr = 0, fsg = 0, fsb = 0
                    for (let k = 0; k < n; k++) {
                      const cellIdx = _cornerCells[cBase + k]
                      fsr += flashStaticR[cellIdx]
                      fsg += flashStaticG[cellIdx]
                      fsb += flashStaticB[cellIdx]
                    }
                    _cornerStaticFlash[sBase] = fsr * invN
                    _cornerStaticFlash[sBase + 1] = fsg * invN
                    _cornerStaticFlash[sBase + 2] = fsb * invN
                  }
                  if (hasSkyLight) {
                    let skyAcc = 0
                    for (let k = 0; k < n; k++) {
                      skyAcc += skyLightLocal[_cornerCells[cBase + k]]
                    }
                    _cornerSky[ci] = (skyAcc * invN) / 15.0
                  }
                }
              }

              if (sliceFCount > 0) {
                let best0Score = 0.002
                let best1Score = 0.002
                let best0Slot = -1
                let best1Slot = -1

                for (let sfi = 0; sfi < sliceFCount; sfi++) {
                  const f = _sliceFlashers[sfi]
                  if (lx + 2 < f.minLx || lx - 2 > f.maxLx || lz + 2 < f.minLz || lz - 2 > f.maxLz) {
                    continue
                  }
                  const fwArr = f.weights
                  const fBase = sfi * 4
                  let maxCorner = 0
                  for (let ci = 0; ci < 4; ci++) {
                    const n = _cornerCellCounts[ci]
                    const cBase = ci * 4
                    let sum = 0
                    for (let k = 0; k < n; k++) {
                      const cIdx = _cornerCells[cBase + k]
                      if (cIdx < fwArr.length) sum += fwArr[cIdx]
                    }
                    const val = sum / n
                    _cornerFlashW[fBase + ci] = val
                    if (val > maxCorner) maxCorner = val
                  }

                  if (maxCorner > best0Score) {
                    best1Score = best0Score
                    best1Slot = best0Slot
                    top1 = top0
                    best0Score = maxCorner
                    best0Slot = sfi
                    top0 = f
                  } else if (maxCorner > best1Score) {
                    best1Score = maxCorner
                    best1Slot = sfi
                    top1 = f
                  }
                }
                top0Base = best0Slot * 4
                top1Base = best1Slot * 4
              }
            } else {
              _cornerAOs[0] = 1.0; _cornerAOs[1] = 1.0; _cornerAOs[2] = 1.0; _cornerAOs[3] = 1.0
              _cornerStatic.fill(0)
              _cornerStaticFlash.fill(0)
              _cornerSky.fill(0)
            }

            const top0P = top0 ? top0.phase : -2.0
            const tc0 = top0?.color
            const top0R = tc0 ? tc0[0] : 1.0, top0G = tc0 ? tc0[1] : 1.0, top0B = tc0 ? tc0[2] : 1.0
            const top1P = top1 ? top1.phase : -2.0
            const tc1 = top1?.color
            const top1R = tc1 ? tc1[0] : 1.0, top1G = tc1 ? tc1[1] : 1.0, top1B = tc1 ? tc1[2] : 1.0

            let vMin = uv.v0
            let vMax = uv.v1
            if (face.key === 'side') {
              if (sideUvMode === 1) {
                vMin = (uv.v0 + uv.v1) * 0.5
                vMax = uv.v1
              } else if (sideUvMode === 2) {
                vMin = uv.v0
                vMax = (uv.v0 + uv.v1) * 0.5
              }
            }
            let ovMin = offUV ? offUV.v0 : -1.0
            let ovMax = offUV ? offUV.v1 : -1.0
            if (offUV && face.key === 'side') {
              if (sideUvMode === 1) {
                ovMin = (offUV.v0 + offUV.v1) * 0.5
                ovMax = offUV.v1
              } else if (sideUvMode === 2) {
                ovMin = offUV.v0
                ovMax = (offUV.v0 + offUV.v1) * 0.5
              }
            }

            if (isFluid) {
              if (wvLen + 100 > _wVerts.length) _wVerts = growFloat32(_wVerts, wvLen + 100)
              if (wiLen + 6 > _wIdx.length) _wIdx = growUint32(_wIdx, wiLen + 6)
            } else {
              if (ovLen + 100 > _oVerts.length) _oVerts = growFloat32(_oVerts, ovLen + 100)
              if (oiLen + 6 > _oIdx.length) _oIdx = growUint32(_oIdx, oiLen + 6)
            }

            const targetBuf = isFluid ? _wVerts : _oVerts
            let tOff = isFluid ? wvLen : ovLen
            const metaBaseV = (tOff / 25) | 0
            const qNormFlags = encodeFaceNormalId(face.dx, face.dy, face.dz) | (_dynWetByBlockNum[partId] ? 8 : 0)
            const qMatByte = _dynMatByBlockNum[partId] || 0
            if (isFluid) {
              ensureWMetaCap(metaBaseV + 4)
              for (let mci = 0; mci < 4; mci++) {
                _wNormFlags[metaBaseV + mci] = qNormFlags
                _wMatBytes[metaBaseV + mci] = qMatByte
              }
            } else {
              ensureOMetaCap(metaBaseV + 4)
              for (let mci = 0; mci < 4; mci++) {
                _oNormFlags[metaBaseV + mci] = qNormFlags
                _oMatBytes[metaBaseV + mci] = qMatByte
              }
            }

            for (let ci = 0; ci < 4; ci++) {
              const c = face.corners[ci]
              const vx = wx + c.x
              let vy
              if (isFluid) {
                if (c.y === 0) {
                  vy = ly
                } else {
                  const ch = c.x === 0 ? (c.z === 0 ? fH00 : fH01) : (c.z === 0 ? fH10 : fH11)
                  vy = ly + ch
                }
              } else {
                vy = ly + yOffset + c.y * yScale
              }
              const vz = wz + c.z

              const lu = rotUV90 ? 1 - c.v : c.u
              const lv = rotUV90 ? c.u : c.v
              const u = lu === 0 ? uv.u0 : uv.u1
              const v = lv === 0 ? vMin : vMax
              const ou = offUV ? (lu === 0 ? offUV.u0 : offUV.u1) : -1.0
              const ov = offUV ? (lv === 0 ? ovMin : ovMax) : -1.0

              const shade = partIsForceFullLight ? 1.0 : face.shade * _cornerAOs[ci]
              const sBase = ci * 3

              if (isFluid) {
                if (vy < waterMinY) waterMinY = vy
                if (vy > waterMaxY) waterMaxY = vy
              } else {
                if (vy < minY) minY = vy
                if (vy > maxY) maxY = vy
              }

              targetBuf[tOff++] = vx
              targetBuf[tOff++] = vy
              targetBuf[tOff++] = vz
              targetBuf[tOff++] = u
              targetBuf[tOff++] = v
              targetBuf[tOff++] = ou
              targetBuf[tOff++] = ov
              targetBuf[tOff++] = shade
              targetBuf[tOff++] = _cornerStatic[sBase]
              targetBuf[tOff++] = _cornerStatic[sBase + 1]
              targetBuf[tOff++] = _cornerStatic[sBase + 2]

              if (partIsEmissive) {
                const partScreenMode = partBMeta.screenMode || 0.0
                const faceAxis = face.dy !== 0 ? 0.0 : (face.dx !== 0 ? 1.0 : 2.0)
                targetBuf[tOff++] = partIsForceFullLight ? -2.0 : -1.0
                targetBuf[tOff++] = partSelfPhase
                targetBuf[tOff++] = partSelfLevel
                targetBuf[tOff++] = 1.0
                targetBuf[tOff++] = 1.0
                targetBuf[tOff++] = partScreenMode
                targetBuf[tOff++] = -2.0
                targetBuf[tOff++] = partScreenMode >= 3.5 ? faceAxis : 1.0
                targetBuf[tOff++] = 1.0
                targetBuf[tOff++] = partScreenMode >= 3.5 ? 0.0 : 1.0
              } else {
                targetBuf[tOff++] = top0 ? _cornerFlashW[top0Base + ci] : 0.0
                targetBuf[tOff++] = top0P
                targetBuf[tOff++] = top0R
                targetBuf[tOff++] = top0G
                targetBuf[tOff++] = top0B
                targetBuf[tOff++] = top1 ? _cornerFlashW[top1Base + ci] : 0.0
                targetBuf[tOff++] = top1P
                targetBuf[tOff++] = top1R
                targetBuf[tOff++] = top1G
                targetBuf[tOff++] = top1B
              }
              targetBuf[tOff++] = _cornerStaticFlash[sBase]
              targetBuf[tOff++] = _cornerStaticFlash[sBase + 1]
              targetBuf[tOff++] = _cornerStaticFlash[sBase + 2]
              targetBuf[tOff++] = partIsEmissive ? 0.0 : _cornerSky[ci]
            }

            if (isFluid) wvLen = tOff
            else ovLen = tOff

            const diagFl0 = !partIsEmissive ? ((top0 ? _cornerFlashW[top0Base + 0] : 0.0) + (top1 ? _cornerFlashW[top1Base + 0] : 0.0)) : 0.0
            const diagFl1 = !partIsEmissive ? ((top0 ? _cornerFlashW[top0Base + 1] : 0.0) + (top1 ? _cornerFlashW[top1Base + 1] : 0.0)) : 0.0
            const diagFl2 = !partIsEmissive ? ((top0 ? _cornerFlashW[top0Base + 2] : 0.0) + (top1 ? _cornerFlashW[top1Base + 2] : 0.0)) : 0.0
            const diagFl3 = !partIsEmissive ? ((top0 ? _cornerFlashW[top0Base + 3] : 0.0) + (top1 ? _cornerFlashW[top1Base + 3] : 0.0)) : 0.0
            const diag02 =
              _cornerAOs[0] + _cornerAOs[2] +
              0.35 * (_cornerStatic[0] + _cornerStatic[1] + _cornerStatic[2] +
                      _cornerStatic[6] + _cornerStatic[7] + _cornerStatic[8] +
                      _cornerStaticFlash[0] + _cornerStaticFlash[1] + _cornerStaticFlash[2] +
                      _cornerStaticFlash[6] + _cornerStaticFlash[7] + _cornerStaticFlash[8]) +
              0.55 * (partIsEmissive ? 0.0 : (_cornerSky[0] + _cornerSky[2])) +
              0.65 * (diagFl0 + diagFl2)
            const diag13 =
              _cornerAOs[1] + _cornerAOs[3] +
              0.35 * (_cornerStatic[3] + _cornerStatic[4] + _cornerStatic[5] +
                      _cornerStatic[9] + _cornerStatic[10] + _cornerStatic[11] +
                      _cornerStaticFlash[3] + _cornerStaticFlash[4] + _cornerStaticFlash[5] +
                      _cornerStaticFlash[9] + _cornerStaticFlash[10] + _cornerStaticFlash[11]) +
              0.55 * (partIsEmissive ? 0.0 : (_cornerSky[1] + _cornerSky[3])) +
              0.65 * (diagFl1 + diagFl3)

            if (isFluid) {
              const baseVC = waterVertexCount
              if (diag02 > diag13) {
                _wIdx[wiLen++] = baseVC;     _wIdx[wiLen++] = baseVC + 1; _wIdx[wiLen++] = baseVC + 2
                _wIdx[wiLen++] = baseVC;     _wIdx[wiLen++] = baseVC + 2; _wIdx[wiLen++] = baseVC + 3
              } else {
                _wIdx[wiLen++] = baseVC + 1; _wIdx[wiLen++] = baseVC + 2; _wIdx[wiLen++] = baseVC + 3
                _wIdx[wiLen++] = baseVC + 1; _wIdx[wiLen++] = baseVC + 3; _wIdx[wiLen++] = baseVC
              }
              waterVertexCount += 4
            } else {
              const baseVC = vertexCount
              if (diag02 > diag13) {
                _oIdx[oiLen++] = baseVC;     _oIdx[oiLen++] = baseVC + 1; _oIdx[oiLen++] = baseVC + 2
                _oIdx[oiLen++] = baseVC;     _oIdx[oiLen++] = baseVC + 2; _oIdx[oiLen++] = baseVC + 3
              } else {
                _oIdx[oiLen++] = baseVC + 1; _oIdx[oiLen++] = baseVC + 2; _oIdx[oiLen++] = baseVC + 3
                _oIdx[oiLen++] = baseVC + 1; _oIdx[oiLen++] = baseVC + 3; _oIdx[oiLen++] = baseVC
              }
              vertexCount += 4
              if (
                face.dy === 1 &&
                !isSlab &&
                !isFluid &&
                !partIsEmissive &&
                partDef.opaque !== false &&
                !partDef.model &&
                !partDef.entityRender &&
                (partDef.shape || 'cube') === 'cube'
              ) {
                emitAsphaltDamageOverlay(partId, lx, ly, lz, wx, wz)
                emitTerrainBlendOverlay(partId, lx, ly, lz, wx, wz, 1.0, true)
                emitWallGrungeOverlay(partId, face, fIdx, lx, ly, lz, wx, wz, diag02, diag13)
                if (EXTRUDED_GRASS_ENABLED && partDef.id === 'grass' && grassTuftShortUV && grassTuftTallUV && ly + 1 < CHUNK_HEIGHT) {
                  const aboveIdx = localIndex(lx, ly + 1, lz)
                  const aboveId = idLocal[aboveIdx]
                  const aboveMeta = metaLocal[aboveIdx]
                  if (aboveId === 0) {
                    let grassEdgeMask = 0
                    for (let ed = 0; ed < 4; ed++) {
                      const enx = lx + _BLEND_CARDINAL_DX[ed]
                      const enz = lz + _BLEND_CARDINAL_DZ[ed]
                      const enIdx = localIndex(enx, ly, enz)
                      const enId = idLocal[enIdx]
                      if (enId !== partId && enId !== 0 && enId !== waterId && fluidLocal[enIdx] === 0 && idLocal[localIndex(enx, ly + 1, enz)] === 0) {
                        const enDef = Registry.blocksByNum[enId]
                        if (enDef && enDef.solid !== false && enDef.opaque !== false && (enDef.shape || 'cube') === 'cube') {
                          grassEdgeMask |= (1 << ed)
                        }
                      }
                    }
                    emitExtrudedGrassPixels(
                      grassTuftShortUV,
                      grassTuftTallUV,
                      lx, ly, lz,
                      wx, wz,
                      _cornerAOs,
                      _cornerStatic,
                      _cornerStaticFlash,
                      _cornerSky,
                      pushGrassLowVert,
                      pushGrassLowQuadIndices,
                      pushGrassHighVert,
                      pushGrassHighQuadIndices,
                      false,
                      grassEdgeMask
                    )
                  } else if (
                    aboveId !== waterId &&
                    fluidLocal[aboveIdx] === 0 &&
                    (effectiveCullMask(aboveId, aboveMeta) & 2) === 0
                  ) {
                    emitExtrudedGrassPixels(
                      grassTuftShortUV,
                      grassTuftTallUV,
                      lx, ly, lz,
                      wx, wz,
                      _cornerAOs,
                      _cornerStatic,
                      _cornerStaticFlash,
                      _cornerSky,
                      pushGrassLowVert,
                      pushGrassLowQuadIndices,
                      pushGrassHighVert,
                      pushGrassHighQuadIndices,
                      true
                    )
                  }
                }
              } else if (
                (face.dy === 0 || face.dy === -1) &&
                !isSlab &&
                !isFluid &&
                !partIsEmissive &&
                partDef.opaque !== false &&
                !partDef.model &&
                !partDef.entityRender &&
                (partDef.shape || 'cube') === 'cube'
              ) {
                emitWallGrungeOverlay(partId, face, fIdx, lx, ly, lz, wx, wz, diag02, diag13)
              }
            }
          }
        }
      }
    }
  }

  // Partition terrain quads into compact 36B opaque (no discard, full Early-Z) and 100B special (cutout/emissive/screen/anim/overlay)
  const cellHasAlpha = atlas?.cellHasAlpha || null
  const aCols = atlas?.cols || 0
  const aRows = atlas?.rows || 0
  const aColsM1 = aCols - 1
  const aRowsM1 = aRows - 1
  const totalQuads = (oiLen / 6) | 0

  let opVertsCount = 0
  let opIdxLen = 0
  let spVertsCount = 0
  let spIdxLen = 0
  let opMinY = Infinity
  let opMaxY = -Infinity
  let spMinY = Infinity
  let spMaxY = -Infinity

  const useOp16 = vertexCount <= 65535
  const useSp16 = vertexCount <= 65535
  if (totalQuads > 0) {
    ensureOpaquePackedCap(vertexCount)
    if (useOp16) {
      if (oiLen > _opIdx16.length) _opIdx16 = growUint16(_opIdx16, oiLen)
      if (oiLen > _spIdx16.length) _spIdx16 = growUint16(_spIdx16, oiLen)
    } else {
      if (oiLen > _opIdx32.length) _opIdx32 = growUint32(_opIdx32, oiLen)
      if (oiLen > _spIdx32.length) _spIdx32 = growUint32(_spIdx32, oiLen)
    }
    const opDstIdx = useOp16 ? _opIdx16 : _opIdx32
    const spDstIdx = useSp16 ? _spIdx16 : _spIdx32
    const hasAlphaTable = cellHasAlpha !== null && aCols > 0 && aRows > 0

    for (let qi = 0; qi < totalQuads; qi++) {
      const qBaseV = qi * 4
      const sBase = qBaseV * 25
      let isSpec = false
      const ou0 = _oVerts[sBase + 5]
      const l0w0 = _oVerts[sBase + 11]
      if (ou0 >= 0.0 || ou0 < -1.5 || l0w0 < -0.5) {
        isSpec = true
      } else {
        for (let c = 1; c < 4; c++) {
          const o = sBase + c * 25
          const ou = _oVerts[o + 5]
          const l0w = _oVerts[o + 11]
          if (ou >= 0.0 || ou < -1.5 || l0w < -0.5) {
            isSpec = true
            break
          }
        }
      }
      if (!isSpec && hasAlphaTable) {
        let minU = _oVerts[sBase + 3]
        let maxU = minU
        let minV = _oVerts[sBase + 4]
        let maxV = minV
        for (let c = 1; c < 4; c++) {
          const o = sBase + c * 25
          const u = _oVerts[o + 3]
          const v = _oVerts[o + 4]
          if (u < minU) minU = u
          else if (u > maxU) maxU = u
          if (v < minV) minV = v
          else if (v > maxV) maxV = v
        }
        let cc0 = (minU * aCols) | 0
        if (cc0 < 0) cc0 = 0
        else if (cc0 > aColsM1) cc0 = aColsM1
        let cc1 = (maxU * aCols) | 0
        if (cc1 < 0) cc1 = 0
        else if (cc1 > aColsM1) cc1 = aColsM1
        let cr0 = (minV * aRows) | 0
        if (cr0 < 0) cr0 = 0
        else if (cr0 > aRowsM1) cr0 = aRowsM1
        let cr1 = (maxV * aRows) | 0
        if (cr1 < 0) cr1 = 0
        else if (cr1 > aRowsM1) cr1 = aRowsM1
        if (cc0 === cc1 && cr0 === cr1) {
          isSpec = cellHasAlpha[cr0 * aCols + cc0] !== 0
        } else {
          for (let cr = cr0; cr <= cr1 && !isSpec; cr++) {
            const rowOff = cr * aCols
            for (let cc = cc0; cc <= cc1; cc++) {
              if (cellHasAlpha[rowOff + cc] !== 0) {
                isSpec = true
                break
              }
            }
          }
        }
      }

      const iBase = qi * 6
      if (isSpec) {
        const needFloats = (spVertsCount + 4) * 25
        if (needFloats > _spVerts.length) _spVerts = growFloat32(_spVerts, needFloats)
        const dstOff = spVertsCount * 25
        for (let k = 0; k < 100; k++) _spVerts[dstOff + k] = _oVerts[sBase + k]
        for (let c = 0; c < 4; c++) {
          const vy = _oVerts[sBase + c * 25 + 1]
          if (vy < spMinY) spMinY = vy
          if (vy > spMaxY) spMaxY = vy
        }
        for (let k = 0; k < 6; k++) {
          spDstIdx[spIdxLen + k] = spVertsCount + (_oIdx[iBase + k] - qBaseV)
        }
        spIdxLen += 6
        spVertsCount += 4
      } else {
        for (let c = 0; c < 4; c++) {
          const cOff = sBase + c * 25
          const vy = _oVerts[cOff + 1]
          if (vy < opMinY) opMinY = vy
          if (vy > opMaxY) opMaxY = vy
          const metaIdx = qBaseV + c
          packCompactVertex(_opF32, _opU16, _opU8, opVertsCount + c, _oVerts, cOff, _oNormFlags[metaIdx], _oMatBytes[metaIdx])
        }
        for (let k = 0; k < 6; k++) {
          opDstIdx[opIdxLen + k] = opVertsCount + (_oIdx[iBase + k] - qBaseV)
        }
        opIdxLen += 6
        opVertsCount += 4
      }
    }
  }

  // Pack water vertices into the same compact 36-byte format
  const useWp16 = waterVertexCount <= 65535
  if (waterVertexCount > 0) {
    ensureWaterPackedCap(waterVertexCount)
    for (let wi = 0; wi < waterVertexCount; wi++) {
      packCompactVertex(_wpF32, _wpU16, _wpU8, wi, _wVerts, wi * 25, _wNormFlags[wi], _wMatBytes[wi])
    }
    if (useWp16) {
      if (wiLen > _wpIdx16.length) _wpIdx16 = growUint16(_wpIdx16, wiLen)
      _wpIdx16.set(_wIdx.subarray(0, wiLen))
    } else {
      if (wiLen > _wpIdx32.length) _wpIdx32 = growUint32(_wpIdx32, wiLen)
      _wpIdx32.set(_wIdx.subarray(0, wiLen))
    }
  }

  const finalOpIdx = useOp16 ? _opIdx16.subarray(0, opIdxLen) : _opIdx32.subarray(0, opIdxLen)
  const finalSpIdx = useSp16 ? _spIdx16.subarray(0, spIdxLen) : _spIdx32.subarray(0, spIdxLen)
  const useGr16 = grVertsCount <= 65535
  let finalGrIdx
  if (grIdxLen === 0) {
    finalGrIdx = _grIdx16.subarray(0, 0)
  } else if (useGr16) {
    if (grIdxLen > _grIdx16.length) _grIdx16 = growUint16(_grIdx16, grIdxLen)
    for (let k = 0; k < grIdxLen; k++) _grIdx16[k] = _grIdx32[k]
    finalGrIdx = _grIdx16.subarray(0, grIdxLen)
  } else {
    finalGrIdx = _grIdx32.subarray(0, grIdxLen)
  }
  const gbTotalVerts = gbLowVertsCount + gbHighVertsCount
  const gbIdxLen = gbLowIdxLen + gbHighIdxLen
  const useGb16 = gbTotalVerts <= 65535
  let finalGbIdx
  if (gbIdxLen === 0) {
    finalGbIdx = _gbIdx16.subarray(0, 0)
  } else {
    const lowFloats = gbLowVertsCount * 25
    const highFloats = gbHighVertsCount * 25
    const totalFloats = lowFloats + highFloats
    if (totalFloats > _gbVerts.length) _gbVerts = growFloat32(_gbVerts, totalFloats)
    if (lowFloats > 0) _gbVerts.set(_gbLowVerts.subarray(0, lowFloats), 0)
    if (highFloats > 0) _gbVerts.set(_gbHighVerts.subarray(0, highFloats), lowFloats)

    if (gbIdxLen > _gbIdx32.length) _gbIdx32 = growUint32(_gbIdx32, gbIdxLen)
    for (let k = 0; k < gbLowIdxLen; k++) _gbIdx32[k] = _gbLowIdx32[k]
    for (let k = 0; k < gbHighIdxLen; k++) _gbIdx32[gbLowIdxLen + k] = _gbHighIdx32[k] + gbLowVertsCount

    if (useGb16) {
      if (gbIdxLen > _gbIdx16.length) _gbIdx16 = growUint16(_gbIdx16, gbIdxLen)
      for (let k = 0; k < gbIdxLen; k++) _gbIdx16[k] = _gbIdx32[k]
      finalGbIdx = _gbIdx16.subarray(0, gbIdxLen)
    } else {
      finalGbIdx = _gbIdx32.subarray(0, gbIdxLen)
    }
  }
  const finalWpIdx = useWp16 ? _wpIdx16.subarray(0, wiLen) : _wpIdx32.subarray(0, wiLen)

  return {
    vertices: _opU8.subarray(0, opVertsCount * COMPACT_VERT_BYTES),
    indices: finalOpIdx,
    indexType16: useOp16,
    specialVertices: _spVerts.subarray(0, spVertsCount * 25),
    specialIndices: finalSpIdx,
    specialIndexType16: useSp16,
    grungeVertices: _grVerts.subarray(0, grVertsCount * 25),
    grungeIndices: finalGrIdx,
    grungeIndexType16: useGr16,
    grassVertices: _gbVerts.subarray(0, gbTotalVerts * 25),
    grassIndices: finalGbIdx,
    grassIndexType16: useGb16,
    grassLowIndexCount: gbLowIdxLen,
    waterVertices: _wpU8.subarray(0, waterVertexCount * COMPACT_VERT_BYTES),
    waterIndices: finalWpIdx,
    waterIndexType16: useWp16,
    blockEntities,
    minY: opIdxLen > 0 ? opMinY : 0,
    maxY: opIdxLen > 0 ? opMaxY : 0,
    specialMinY: spIdxLen > 0 ? spMinY : 0,
    specialMaxY: spIdxLen > 0 ? spMaxY : 0,
    grungeMinY: grIdxLen > 0 ? grMinY : 0,
    grungeMaxY: grIdxLen > 0 ? grMaxY : 0,
    grassMinY: gbIdxLen > 0 ? gbMinY : 0,
    grassMaxY: gbIdxLen > 0 ? gbMaxY : 0,
    waterMinY: wiLen > 0 ? waterMinY : 0,
    waterMaxY: wiLen > 0 ? waterMaxY : 0,
  }
}
