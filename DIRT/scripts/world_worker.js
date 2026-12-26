import { parentPort } from 'node:worker_threads'
import { Registry } from './registry.js'
import { setModLangProfile } from './lang.js'
import { setModAssetRoots } from './blockbench.js'
import { setModTextureRoots, createMeshAtlasProxy } from './textures.js'
import { VoxelWorld, CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH, refreshBlockIds } from './world.js'
import { buildChunkMesh, prewarmChunkLightFields, invalidateMesherBlockTables, setDynamicBlackoutZones } from './mesher.js'
import { chunkKeyInt, lightFieldKeyInt } from './utils.js'

if (!parentPort) {
  throw new Error('world_worker.js must be run inside a worker thread')
}



class MeshWorldView {
  constructor(worldUid, worldEpoch, dimension) {
    this.worldUid = worldUid
    this.worldEpoch = worldEpoch
    this.dimension = dimension
    this.seed = 0
    this.prologueQuarantined = false
    this.lightsOutActive = false
    this.chunks = new Map()
    this.lightFields = new Map()
    this._lightFieldBuckets = new Map()
    this._flashAnchorCache = new Map()
    this._evictedIntKeys = []
    this._lastCx = NaN
    this._lastCz = NaN
    this._lastChunk = null
  }

  getChunkInt(cx, cz) {
    if (cx === this._lastCx && cz === this._lastCz) {
      return this._lastChunk
    }
    const chunk = this.chunks.get(chunkKeyInt(cx, cz)) || null
    this._lastCx = cx
    this._lastCz = cz
    this._lastChunk = chunk
    return chunk
  }

  getChunk(cx, cz) {
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null
    return this.getChunkInt(cx | 0, cz | 0)
  }

  getBlockInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return 0
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    return idx < chunk.data.length ? chunk.data[idx] : 0
  }

  getBlock(wx, wy, wz) {
    return this.getBlockInt(Math.floor(wx), Math.floor(wy), Math.floor(wz))
  }

  getBlockMetaInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return 0
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    return idx < chunk.meta.length ? chunk.meta[idx] : 0
  }

  getBlockMeta(wx, wy, wz) {
    return this.getBlockMetaInt(Math.floor(wx), Math.floor(wy), Math.floor(wz))
  }

  getSlabTopNumIdInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk || !chunk.slabTopMap) return 0
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    return chunk.slabTopMap.get(idx) || 0
  }

  setLightField(key, entry) {
    if (this.lightFields.size > 3600) {
      let removed = 0
      for (const oldKey of this.lightFields.keys()) {
        this._deleteLightFieldByKey(oldKey)
        if (++removed >= 450) break
      }
    }
    if (this.lightFields.has(key)) this._deleteLightFieldByKey(key)
    this.lightFields.set(key, entry)
    const minBx = Math.floor(entry.minX / 16)
    const maxBx = Math.floor(entry.maxX / 16)
    const minBz = Math.floor(entry.minZ / 16)
    const maxBz = Math.floor(entry.maxZ / 16)
    for (let bz = minBz; bz <= maxBz; bz++) {
      for (let bx = minBx; bx <= maxBx; bx++) {
        const bKey = chunkKeyInt(bx, bz)
        let bucket = this._lightFieldBuckets.get(bKey)
        if (!bucket) {
          bucket = []
          this._lightFieldBuckets.set(bKey, bucket)
        }
        bucket.push(key)
      }
    }
  }

  _deleteLightFieldByKey(key) {
    const entry = this.lightFields.get(key)
    if (!entry) return false
    this.lightFields.delete(key)
    const minBx = Math.floor(entry.minX / 16)
    const maxBx = Math.floor(entry.maxX / 16)
    const minBz = Math.floor(entry.minZ / 16)
    const maxBz = Math.floor(entry.maxZ / 16)
    for (let bz = minBz; bz <= maxBz; bz++) {
      for (let bx = minBx; bx <= maxBx; bx++) {
        const bKey = chunkKeyInt(bx, bz)
        const bucket = this._lightFieldBuckets.get(bKey)
        if (!bucket) continue
        const idx = bucket.indexOf(key)
        if (idx !== -1) {
          const last = bucket.pop()
          if (idx < bucket.length) bucket[idx] = last
          if (bucket.length === 0) this._lightFieldBuckets.delete(bKey)
        }
      }
    }
    return true
  }

  invalidateLightFieldsNear(minX, maxX, minZ, maxZ) {
    if (this.lightFields.size === 0) return
    // Expand lookup and AABB bounds by 1 voxel so fields stopped at an unloaded or edited chunk border also refresh
    const reachMinX = minX - 1
    const reachMaxX = maxX + 1
    const reachMinZ = minZ - 1
    const reachMaxZ = maxZ + 1
    const minBx = Math.floor(reachMinX / 16)
    const maxBx = Math.floor(reachMaxX / 16)
    const minBz = Math.floor(reachMinZ / 16)
    const maxBz = Math.floor(reachMaxZ / 16)
    const toDelete = []
    for (let bz = minBz; bz <= maxBz; bz++) {
      for (let bx = minBx; bx <= maxBx; bx++) {
        const bucket = this._lightFieldBuckets.get(chunkKeyInt(bx, bz))
        if (!bucket) continue
        for (let i = 0; i < bucket.length; i++) {
          const key = bucket[i]
          const entry = this.lightFields.get(key)
          if (!entry) continue
          if (entry.maxX < reachMinX || entry.minX > reachMaxX || entry.maxZ < reachMinZ || entry.minZ > reachMaxZ) continue
          toDelete.push(key)
        }
      }
    }
    for (let i = 0; i < toDelete.length; i++) {
      this._deleteLightFieldByKey(toDelete[i])
    }
  }

  getLightsNear(wx, wz, radius, out = []) {
    const minCx = Math.floor((wx - radius) / CHUNK_WIDTH)
    const maxCx = Math.floor((wx + radius) / CHUNK_WIDTH)
    const minCz = Math.floor((wz - radius) / CHUNK_DEPTH)
    const maxCz = Math.floor((wz + radius) / CHUNK_DEPTH)
    out.length = 0
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const chunk = this.getChunkInt(cx, cz)
        if (!chunk || !chunk.lights) continue
        for (let i = 0; i < chunk.lights.length; i++) {
          out.push(chunk.lights[i])
        }
      }
    }
    return out
  }

  upsertChunkSlice(cMsg) {
    const intKey = chunkKeyInt(cMsg.cx, cMsg.cz)
    const existing = this.chunks.get(intKey)
    if (existing && existing._chunkRev === cMsg.chunkRev) {
      this.chunks.delete(intKey)
      this.chunks.set(intKey, existing)
      return
    }
    const minX = cMsg.cx * CHUNK_WIDTH
    const minZ = cMsg.cz * CHUNK_DEPTH
    this.invalidateLightFieldsNear(minX, minX + CHUNK_WIDTH - 1, minZ, minZ + CHUNK_DEPTH - 1)
    if (this._flashAnchorCache.size > 0) {
      if (existing) {
        this._flashAnchorCache.clear()
      } else if (Array.isArray(cMsg.lights) && cMsg.lights.length > 0) {
        for (let i = 0; i < cMsg.lights.length; i++) {
          const l = cMsg.lights[i]
          if (!l.flashing) continue
          const lx = l.bx & 15
          const lz = l.bz & 15
          if (lx === 0 || lx === 15 || lz === 0 || lz === 15) {
            this._flashAnchorCache.clear()
            break
          }
        }
      }
    }

    let slabTopMap = null
    if (Array.isArray(cMsg.slabEntries) && cMsg.slabEntries.length > 0) {
      slabTopMap = new Map()
      for (let i = 0; i < cMsg.slabEntries.length; i++) {
        const entry = cMsg.slabEntries[i]
        if (entry && entry.length >= 2) {
          slabTopMap.set(entry[0] | 0, entry[1] | 0)
        }
      }
    }
    const chunkObj = {
      cx: cMsg.cx,
      cz: cMsg.cz,
      key: `${cMsg.cx},${cMsg.cz}`,
      data: new Uint16Array(cMsg.dataBuf),
      fluid: new Uint8Array(cMsg.fluidBuf),
      meta: new Uint8Array(cMsg.metaBuf),
      maxDataY: cMsg.maxDataY,
      lights: cMsg.lights || [],
      slabTopMap,
      _chunkRev: cMsg.chunkRev,
      _scratchGen: cMsg.chunkRev,
      lightCache: null,
      _prevLightCache: null,
    }
    // Refresh insertion order for LRU eviction
    if (existing) this.chunks.delete(intKey)
    this.chunks.set(intKey, chunkObj)
    if (this._lastCx === cMsg.cx && this._lastCz === cMsg.cz) {
      this._lastChunk = chunkObj
    }

    while (this.chunks.size > 1400) {
      const oldestKey = this.chunks.keys().next().value
      if (oldestKey === undefined || oldestKey === intKey) break
      const oldChunk = this.chunks.get(oldestKey)
      this.chunks.delete(oldestKey)
      this._evictedIntKeys.push(oldestKey)
      if (oldChunk === this._lastChunk) {
        this._lastCx = NaN
        this._lastCz = NaN
        this._lastChunk = null
      }
    }
  }

  touchChunkInt(cx, cz) {
    const intKey = chunkKeyInt(cx, cz)
    const existing = this.chunks.get(intKey)
    if (!existing) return
    this.chunks.delete(intKey)
    this.chunks.set(intKey, existing)
  }

  drainEvictedKeys() {
    if (this._evictedIntKeys.length === 0) return null
    const out = this._evictedIntKeys
    this._evictedIntKeys = []
    return out
  }
}

let atlasProxy = null
const genWorlds = new Map()
const meshWorlds = new Map()

function getGenWorld(msg) {
  const key = `${msg.worldUid}:${msg.worldEpoch}`
  let gw = genWorlds.get(key)
  if (!gw) {
    if (genWorlds.size >= 4) {
      const firstKey = genWorlds.keys().next().value
      genWorlds.delete(firstKey)
    }
    gw = new VoxelWorld(msg.seed, {
      dimension: msg.dimension,
      isModded: msg.isModded,
      halfExtent: msg.halfExtent,
      hasBlackBlade: msg.dreamCastleHasBlade,
      prologueQuarantined: Boolean(msg.prologueQuarantined),
      prologueGroundY: Number.isFinite(msg.prologueGroundY) ? msg.prologueGroundY : undefined,
    })
    if (Array.isArray(msg.populatedOutposts)) gw.loadPopulatedOutposts(msg.populatedOutposts)
    if (Array.isArray(msg.spawnedJournalChunks)) gw.loadSpawnedJournalChunks(msg.spawnedJournalChunks)
    if (Array.isArray(msg.spawnedWormAreas)) gw.loadSpawnedWormAreas(msg.spawnedWormAreas)
    genWorlds.set(key, gw)
  } else {
    if (msg.prologueQuarantined && !gw.prologueQuarantined) {
      gw.prologueQuarantined = true
    }
    if (Number.isFinite(msg.prologueGroundY) && gw.prologueGroundY !== msg.prologueGroundY) {
      gw.prologueGroundY = Math.max(20, Math.min(80, Math.floor(msg.prologueGroundY)))
      gw._prologueLayout = null
      gw.prologueLayout = gw.dimension === 'prologue' ? gw.getPrologueLayout() : null
    }
  }
  return gw
}

function getMeshWorld(msg) {
  const key = `${msg.worldUid}:${msg.worldEpoch}`
  let mv = meshWorlds.get(key)
  if (!mv) {
    if (meshWorlds.size >= 4) {
      const firstKey = meshWorlds.keys().next().value
      meshWorlds.delete(firstKey)
    }
    mv = new MeshWorldView(msg.worldUid, msg.worldEpoch, msg.dimension)
    meshWorlds.set(key, mv)
  } else {
    mv.dimension = msg.dimension
  }
  if (Number.isFinite(msg.seed)) mv.seed = msg.seed | 0
  mv.prologueQuarantined = Boolean(msg.prologueQuarantined)
  return mv
}

function handleGenChunk(msg) {
  const gw = getGenWorld(msg)
  const intKey = chunkKeyInt(msg.cx, msg.cz)
  gw.chunks.delete(intKey)
  gw.dirtyChunks.clear()
  gw.pendingMobSpawns.length = 0
  gw.pendingItemSpawns.length = 0
  gw.containers.clear()

  const prevOutposts = new Set(gw.populatedOutposts)
  const prevJournals = new Set(gw.spawnedJournalChunks)
  const prevWorms = new Set(gw.spawnedWormAreas)

  const chunk = gw.generateChunk(msg.cx, msg.cz)
  if (!chunk) {
    parentPort.postMessage({ type: 'gen_done', id: msg.id, worldUid: msg.worldUid, worldEpoch: msg.worldEpoch, cx: msg.cx, cz: msg.cz, error: 'gen_failed' })
    return
  }

  const outpostsAdded = []
  if (gw.populatedOutposts.size > prevOutposts.size) {
    for (const k of gw.populatedOutposts) {
      if (!prevOutposts.has(k)) outpostsAdded.push(k)
    }
  }
  const journalsAdded = []
  if (gw.spawnedJournalChunks.size > prevJournals.size) {
    for (const k of gw.spawnedJournalChunks) {
      if (!prevJournals.has(k)) journalsAdded.push(k)
    }
  }
  const wormsAdded = []
  if (gw.spawnedWormAreas.size > prevWorms.size) {
    for (const k of gw.spawnedWormAreas) {
      if (!prevWorms.has(k)) wormsAdded.push(k)
    }
  }

  const mobSpawns = gw.drainPendingMobSpawns()
  const itemSpawns = gw.drainPendingItemSpawns()
  const containersAdded = gw.containers.size > 0 ? Array.from(gw.containers.entries()) : []
  const growables = chunk.growables.size > 0 ? Array.from(chunk.growables) : []
  const lights = chunk.lights || []
  const hasCampfire = Boolean(chunk.hasCampfire)
  const maxDataY = chunk.maxDataY

  // Detach chunk from genWorld cache so buffers can be transferred cleanly with zero extra copies
  const dataArr = chunk.data
  const fluidArr = chunk.fluid
  const metaArr = chunk.meta
  gw.chunks.delete(intKey)
  gw.dirtyChunks.clear()
  if (gw._lastChunk === chunk) {
    gw._lastCx = NaN
    gw._lastCz = NaN
    gw._lastChunk = null
  }

  const transfer = [dataArr.buffer, fluidArr.buffer, metaArr.buffer]
  parentPort.postMessage(
    {
      type: 'gen_done',
      id: msg.id,
      worldUid: msg.worldUid,
      worldEpoch: msg.worldEpoch,
      cx: msg.cx,
      cz: msg.cz,
      data: dataArr.buffer,
      fluid: fluidArr.buffer,
      meta: metaArr.buffer,
      maxDataY,
      hasCampfire,
      lights,
      growables,
      outpostsAdded,
      journalsAdded,
      wormsAdded,
      pendingMobSpawns: mobSpawns,
      pendingItemSpawns: itemSpawns,
      containersAdded,
    },
    transfer
  )
}

function handleMeshChunk(msg) {
  if (!atlasProxy) {
    parentPort.postMessage({ type: 'mesh_done', id: msg.id, worldUid: msg.worldUid, worldEpoch: msg.worldEpoch, cx: msg.cx, cz: msg.cz, meshVer: msg.meshVer, skipped: true })
    return
  }

  const mv = getMeshWorld(msg)
  mv.lightsOutActive = Boolean(msg.lightsOutActive)
  setDynamicBlackoutZones(msg.blackoutZones || null)

  if (Array.isArray(msg.chunks)) {
    for (let i = 0; i < msg.chunks.length; i++) {
      mv.upsertChunkSlice(msg.chunks[i])
    }
  }
  mv.touchChunkInt(msg.cx, msg.cz)
  const evictedKeys = mv.drainEvictedKeys()

  const chunk = mv.getChunkInt(msg.cx, msg.cz)
  if (!chunk) {
    parentPort.postMessage({ type: 'mesh_done', id: msg.id, worldUid: msg.worldUid, worldEpoch: msg.worldEpoch, cx: msg.cx, cz: msg.cz, meshVer: msg.meshVer, skipped: true, evictedKeys })
    return
  }

  chunk.lightCache = null
  chunk._prevLightCache = null
  prewarmChunkLightFields(mv, chunk, 1000)
  const rawMesh = buildChunkMesh(mv, chunk, atlasProxy)
  const rawLc = chunk.lightCache
  chunk.lightCache = null
  chunk._prevLightCache = null

  const transfer = []
  const copyAndQueue = (arr, EmptyCtor, Ctor) => {
    if (!arr || arr.length === 0) return new EmptyCtor(0)
    const copy = new Ctor(arr)
    transfer.push(copy.buffer)
    return copy
  }

  const vertices = copyAndQueue(rawMesh.vertices, Uint8Array, Uint8Array)
  const indices = rawMesh.indexType16
    ? copyAndQueue(rawMesh.indices, Uint16Array, Uint16Array)
    : copyAndQueue(rawMesh.indices, Uint32Array, Uint32Array)
  const specialVertices = copyAndQueue(rawMesh.specialVertices, Float32Array, Float32Array)
  const specialIndices = rawMesh.specialIndexType16
    ? copyAndQueue(rawMesh.specialIndices, Uint16Array, Uint16Array)
    : copyAndQueue(rawMesh.specialIndices, Uint32Array, Uint32Array)
  const grungeVertices = copyAndQueue(rawMesh.grungeVertices, Float32Array, Float32Array)
  const grungeIndices = rawMesh.grungeIndexType16
    ? copyAndQueue(rawMesh.grungeIndices, Uint16Array, Uint16Array)
    : copyAndQueue(rawMesh.grungeIndices, Uint32Array, Uint32Array)
  const grassVertices = copyAndQueue(rawMesh.grassVertices, Float32Array, Float32Array)
  const grassIndices = rawMesh.grassIndexType16
    ? copyAndQueue(rawMesh.grassIndices, Uint16Array, Uint16Array)
    : copyAndQueue(rawMesh.grassIndices, Uint32Array, Uint32Array)
  const waterVertices = copyAndQueue(rawMesh.waterVertices, Uint8Array, Uint8Array)
  const waterIndices = rawMesh.waterIndexType16
    ? copyAndQueue(rawMesh.waterIndices, Uint16Array, Uint16Array)
    : copyAndQueue(rawMesh.waterIndices, Uint32Array, Uint32Array)

  let lightCachePayload = null
  if (rawLc) {
    const seenBufs = new Set()
    const pushOwnedBuf = (typedArr) => {
      if (!typedArr || typedArr.byteLength === 0) return null
      if (seenBufs.has(typedArr.buffer)) {
        const clone = new typedArr.constructor(typedArr)
        seenBufs.add(clone.buffer)
        transfer.push(clone.buffer)
        return clone
      }
      seenBufs.add(typedArr.buffer)
      transfer.push(typedArr.buffer)
      return typedArr
    }
    const flashersOut = []
    if (Array.isArray(rawLc.flashers)) {
      for (let i = 0; i < rawLc.flashers.length; i++) {
        const f = rawLc.flashers[i]
        const weights = pushOwnedBuf(f.weights)
        flashersOut.push({
          x: f.x,
          y: f.y,
          z: f.z,
          phase: f.phase,
          color: f.color,
          level: f.level,
          weights,
          minLx: f.minLx,
          maxLx: f.maxLx,
          minLy: f.minLy,
          maxLy: f.maxLy,
          minLz: f.minLz,
          maxLz: f.maxLz,
        })
      }
    }
    lightCachePayload = {
      baseX: rawLc.baseX,
      baseZ: rawLc.baseZ,
      opaqueLocal: pushOwnedBuf(rawLc.opaqueLocal),
      lightBlockLocal: pushOwnedBuf(rawLc.lightBlockLocal),
      hasSkyLight: Boolean(rawLc.hasSkyLight),
      skyMaxY: rawLc.skyMaxY,
      regionMaxY: rawLc.regionMaxY,
      skyLightLocal: rawLc.hasSkyLight ? pushOwnedBuf(rawLc.skyLightLocal) : null,
      hasAdjacentPipes: Boolean(rawLc.hasAdjacentPipes),
      hasStatic: Boolean(rawLc.hasStatic),
      hasFlashStatic: Boolean(rawLc.hasFlashStatic),
      staticR: rawLc.hasStatic ? pushOwnedBuf(rawLc.staticR) : null,
      staticG: rawLc.hasStatic ? pushOwnedBuf(rawLc.staticG) : null,
      staticB: rawLc.hasStatic ? pushOwnedBuf(rawLc.staticB) : null,
      flashStaticR: rawLc.hasFlashStatic ? pushOwnedBuf(rawLc.flashStaticR) : null,
      flashStaticG: rawLc.hasFlashStatic ? pushOwnedBuf(rawLc.flashStaticG) : null,
      flashStaticB: rawLc.hasFlashStatic ? pushOwnedBuf(rawLc.flashStaticB) : null,
      flashers: flashersOut,
      activeLights: rawLc.activeLights || [],
      _fillEnd: rawLc._fillEnd,
      _skyFillEnd: rawLc._skyFillEnd,
      _staticFillEnd: rawLc._staticFillEnd,
      _flashStaticFillEnd: rawLc._flashStaticFillEnd,
    }
  }

  parentPort.postMessage(
    {
      type: 'mesh_done',
      id: msg.id,
      worldUid: msg.worldUid,
      worldEpoch: msg.worldEpoch,
      cx: msg.cx,
      cz: msg.cz,
      meshVer: msg.meshVer,
      mesh: {
        vertices,
        indices,
        indexType16: Boolean(rawMesh.indexType16),
        specialVertices,
        specialIndices,
        specialIndexType16: Boolean(rawMesh.specialIndexType16),
        grungeVertices,
        grungeIndices,
        grungeIndexType16: Boolean(rawMesh.grungeIndexType16),
        grassVertices,
        grassIndices,
        grassIndexType16: Boolean(rawMesh.grassIndexType16),
        grassLowIndexCount: rawMesh.grassLowIndexCount || 0,
        waterVertices,
        waterIndices,
        waterIndexType16: Boolean(rawMesh.waterIndexType16),
        blockEntities: rawMesh.blockEntities || [],
        minY: rawMesh.minY ?? 0,
        maxY: rawMesh.maxY ?? 0,
        specialMinY: rawMesh.specialMinY ?? 0,
        specialMaxY: rawMesh.specialMaxY ?? 0,
        grungeMinY: rawMesh.grungeMinY ?? 0,
        grungeMaxY: rawMesh.grungeMaxY ?? 0,
        grassMinY: rawMesh.grassMinY ?? 0,
        grassMaxY: rawMesh.grassMaxY ?? 0,
        waterMinY: rawMesh.waterMinY ?? 0,
        waterMaxY: rawMesh.waterMaxY ?? 0,
      },
      lightCache: lightCachePayload,
      evictedKeys,
    },
    transfer
  )
}

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return
  try {
    switch (msg.type) {
      case 'sync_profile': {
        const isModded = Boolean(msg.isModded)
        const modDirs = Array.isArray(msg.modDirs) ? msg.modDirs : []
        setModLangProfile({ isModded, modDirs })
        Registry.reload({ isModded, modDirs })
        Registry.refreshTranslations()
        refreshBlockIds()
        invalidateMesherBlockTables()
        setModAssetRoots(modDirs, isModded)
        setModTextureRoots(modDirs, isModded)
        genWorlds.clear()
        meshWorlds.clear()
        break
      }
      case 'set_atlas': {
        atlasProxy = msg.atlasData ? createMeshAtlasProxy(msg.atlasData) : null
        break
      }
      case 'dispose_world': {
        const prefix = `${msg.worldUid}:`
        for (const k of genWorlds.keys()) {
          if (k.startsWith(prefix)) genWorlds.delete(k)
        }
        for (const k of meshWorlds.keys()) {
          if (k.startsWith(prefix)) meshWorlds.delete(k)
        }
        break
      }
      case 'gen_chunk': {
        handleGenChunk(msg)
        break
      }
      case 'mesh_chunk': {
        handleMeshChunk(msg)
        break
      }
    }
  } catch (err) {
    if (msg.type === 'gen_chunk') {
      parentPort.postMessage({ type: 'gen_done', id: msg.id, worldUid: msg.worldUid, worldEpoch: msg.worldEpoch, cx: msg.cx, cz: msg.cz, error: err?.message || String(err) })
    } else if (msg.type === 'mesh_chunk') {
      parentPort.postMessage({ type: 'mesh_done', id: msg.id, worldUid: msg.worldUid, worldEpoch: msg.worldEpoch, cx: msg.cx, cz: msg.cz, meshVer: msg.meshVer, error: err?.message || String(err) })
    }
  }
})
