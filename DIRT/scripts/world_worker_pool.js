import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH } from './world.js'
import { chunkKeyInt } from './utils.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const WORKER_FILE = path.join(__dirname, 'world_worker.js')



export class WorldWorkerPool {
  constructor(workerCount = null) {
    const cpuCount = typeof os.availableParallelism === 'function'
      ? os.availableParallelism()
      : Math.max(2, os.cpus()?.length || 2)
    this.workerCount = Math.max(1, Math.min(3, workerCount ?? (cpuCount - 1)))
    this.workers = []
    this._nextJobId = 1
    this._rrGen = 0
    this._inFlightGen = 0
    this._inFlightMesh = 0
    this._maxInFlightGen = this.workerCount * 4
    this._maxInFlightMesh = this.workerCount * 4
    this._completedGen = []
    this._completedMesh = []
    this._disposed = false
    this._hasAtlas = false
    this._profileMsg = null
    this._atlasMsg = null

    this._initWorkers()
  }

  _initWorkers() {
    for (let i = 0; i < this.workerCount; i++) {
      const worker = new Worker(WORKER_FILE)
      worker.unref()
      const slot = {
        id: i,
        worker,
        inFlightGen: 0,
        inFlightMesh: 0,
        syncedGenWorlds: new Set(),
        syncedRevsByWorld: new Map(),
      }
      worker.on('message', (msg) => {
        if (!msg || this._disposed) return
        if (msg.type === 'gen_done') {
          slot.inFlightGen = Math.max(0, slot.inFlightGen - 1)
          this._inFlightGen = Math.max(0, this._inFlightGen - 1)
          this._completedGen.push(msg)
        } else if (msg.type === 'mesh_done') {
          slot.inFlightMesh = Math.max(0, slot.inFlightMesh - 1)
          this._inFlightMesh = Math.max(0, this._inFlightMesh - 1)
          if (msg.worldUid !== undefined && msg.worldEpoch !== undefined) {
            const revMap = slot.syncedRevsByWorld.get(`${msg.worldUid}:${msg.worldEpoch}`)
            if (revMap) {
              if (Array.isArray(msg.evictedKeys)) {
                for (let k = 0; k < msg.evictedKeys.length; k++) {
                  revMap.delete(msg.evictedKeys[k])
                }
              }
              if ((msg.skipped || msg.error) && Number.isFinite(msg.cx) && Number.isFinite(msg.cz)) {
                if (msg.error) {
                  console.warn('[WorldWorkerPool] Mesh worker failed:', msg.error)
                }
                for (let dz = -2; dz <= 2; dz++) {
                  for (let dx = -2; dx <= 2; dx++) {
                    revMap.delete(chunkKeyInt((msg.cx | 0) + dx, (msg.cz | 0) + dz))
                  }
                }
              }
            }
          }
          this._completedMesh.push(msg)
        }
      })
      worker.on('error', (err) => {
        console.warn('[WorldWorkerPool] Worker error:', err?.message || err)
      })
      this.workers.push(slot)
    }
  }

  isReady() {
    return !this._disposed && this.workers.length > 0
  }

  canMeshAsync() {
    return this.isReady() && this._hasAtlas
  }

  syncProfile({ isModded = false, modDirs = [] } = {}) {
    if (this._disposed) return
    this._profileMsg = {
      type: 'sync_profile',
      isModded: Boolean(isModded),
      modDirs: Array.isArray(modDirs) ? [...modDirs] : [],
    }
    for (let i = 0; i < this.workers.length; i++) {
      const s = this.workers[i]
      s.syncedGenWorlds.clear()
      s.syncedRevsByWorld.clear()
      s.worker.postMessage(this._profileMsg)
    }
  }

  syncAtlas(atlas) {
    if (this._disposed || !atlas || typeof atlas.exportMeshData !== 'function') return
    const atlasData = atlas.exportMeshData()
    this._hasAtlas = Boolean(atlasData && atlasData.uvEntries?.length > 0)
    this._atlasMsg = { type: 'set_atlas', atlasData }
    for (let i = 0; i < this.workers.length; i++) {
      this.workers[i].worker.postMessage(this._atlasMsg)
    }
  }

  disposeWorld(world) {
    if (this._disposed || !world) return
    const prefix = `${world._worldUid}:`
    const msg = { type: 'dispose_world', worldUid: world._worldUid }
    for (let i = 0; i < this.workers.length; i++) {
      const s = this.workers[i]
      for (const k of s.syncedGenWorlds) {
        if (k.startsWith(prefix)) s.syncedGenWorlds.delete(k)
      }
      for (const k of s.syncedRevsByWorld.keys()) {
        if (k.startsWith(prefix)) s.syncedRevsByWorld.delete(k)
      }
      s.worker.postMessage(msg)
    }
  }

  invalidateChunk(world, cx, cz) {
    if (this._disposed || !world) return
    const wKey = `${world._worldUid}:${world._worldEpoch}`
    const cInt = chunkKeyInt(cx | 0, cz | 0)
    for (let i = 0; i < this.workers.length; i++) {
      const revMap = this.workers[i].syncedRevsByWorld.get(wKey)
      if (revMap) revMap.delete(cInt)
    }
  }

  _pickGenWorker() {
    let best = null
    let bestLoad = Infinity
    const n = this.workers.length
    for (let k = 0; k < n; k++) {
      const idx = (this._rrGen + k) % n
      const s = this.workers[idx]
      const load = s.inFlightGen + s.inFlightMesh * 0.5
      if (load < bestLoad) {
        bestLoad = load
        best = s
      }
    }
    this._rrGen = (this._rrGen + 1) % n
    return best
  }

  _pickMeshWorker(cx, cz) {
    const hash = (((cx * 73856093) ^ (cz * 19349663)) >>> 0) % this.workers.length
    return this.workers[hash]
  }

  requestChunkGen(world, cx, cz) {
    if (!this.isReady() || !world) return false
    if (this._inFlightGen >= this._maxInFlightGen) return false

    const slot = this._pickGenWorker()
    if (!slot) return false

    const wKey = `${world._worldUid}:${world._worldEpoch}`
    const includeKnown = !slot.syncedGenWorlds.has(wKey)
    if (includeKnown) {
      if (slot.syncedGenWorlds.size >= 4) {
        slot.syncedGenWorlds.delete(slot.syncedGenWorlds.values().next().value)
      }
      slot.syncedGenWorlds.add(wKey)
    }

    slot.inFlightGen++
    this._inFlightGen++
    slot.worker.postMessage({
      type: 'gen_chunk',
      id: this._nextJobId++,
      worldUid: world._worldUid,
      worldEpoch: world._worldEpoch,
      seed: world.seed,
      dimension: world.dimension,
      isModded: world.isModded,
      halfExtent: world.halfExtent,
      dreamCastleHasBlade: world.dreamCastleHasBlade,
      prologueQuarantined: Boolean(world.prologueQuarantined),
      prologueGroundY: Number.isFinite(world.prologueGroundY) ? world.prologueGroundY : 20,
      cx,
      cz,
      populatedOutposts: includeKnown ? world.exportPopulatedOutposts() : null,
      spawnedJournalChunks: includeKnown ? world.exportSpawnedJournalChunks() : null,
      spawnedWormAreas: includeKnown ? world.exportSpawnedWormAreas() : null,
    })
    return true
  }

  requestChunkMesh(world, chunk, blackoutZones = null, allowPriorityOvercommit = false) {
    if (!this.canMeshAsync() || !world || !chunk) return false
    if (chunk._inFlightMeshVer === chunk._meshVer) return false
    const limit = allowPriorityOvercommit ? this._maxInFlightMesh + 4 : this._maxInFlightMesh
    if (this._inFlightMesh >= limit) return false

    const slot = this._pickMeshWorker(chunk.cx, chunk.cz)
    if (!slot) return false

    const wKey = `${world._worldUid}:${world._worldEpoch}`
    let revMap = slot.syncedRevsByWorld.get(wKey)
    if (!revMap) {
      if (slot.syncedRevsByWorld.size >= 4) {
        slot.syncedRevsByWorld.delete(slot.syncedRevsByWorld.keys().next().value)
      }
      revMap = new Map()
      slot.syncedRevsByWorld.set(wKey, revMap)
    }

    const chunkPayloads = []
    const transfer = []
    const baseLayerSize = CHUNK_WIDTH * CHUNK_DEPTH

    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ncx = chunk.cx + dx
        const ncz = chunk.cz + dz
        const nChunk = world.getChunkInt(ncx, ncz)
        if (!nChunk) continue
        const cInt = chunkKeyInt(ncx, ncz)
        const syncedRev = revMap.get(cInt)
        if (syncedRev === nChunk._chunkRev) {
          revMap.delete(cInt)
          revMap.set(cInt, syncedRev)
          continue
        }

        if (nChunk.lightsDirty) {
          world.rebuildChunkLights(nChunk)
        }
        const sliceTop = nChunk.maxDataY >= 0 ? Math.min(CHUNK_HEIGHT - 1, nChunk.maxDataY) : -1
        const voxelCount = sliceTop >= 0 ? (sliceTop + 1) * baseLayerSize : 0
        const dataCopy = voxelCount > 0 ? new Uint16Array(nChunk.data.subarray(0, voxelCount)) : new Uint16Array(0)
        const fluidCopy = voxelCount > 0 ? new Uint8Array(nChunk.fluid.subarray(0, voxelCount)) : new Uint8Array(0)
        const metaCopy = voxelCount > 0 ? new Uint8Array(nChunk.meta.subarray(0, voxelCount)) : new Uint8Array(0)
        if (voxelCount > 0) {
          transfer.push(dataCopy.buffer, fluidCopy.buffer, metaCopy.buffer)
        }
        const slabEntries = typeof world.getChunkSlabEntries === 'function' ? world.getChunkSlabEntries(ncx, ncz) : null
        chunkPayloads.push({
          cx: ncx,
          cz: ncz,
          chunkRev: nChunk._chunkRev,
          maxDataY: nChunk.maxDataY,
          dataBuf: dataCopy.buffer,
          fluidBuf: fluidCopy.buffer,
          metaBuf: metaCopy.buffer,
          lights: nChunk.lights || [],
          slabEntries,
        })
        revMap.delete(cInt)
        revMap.set(cInt, nChunk._chunkRev)
      }
    }

    if (revMap.size > 1000) {
      let n = 0
      const excess = revMap.size - 800
      for (const k of revMap.keys()) {
        revMap.delete(k)
        if (++n >= excess) break
      }
    }

    chunk._inFlightMeshVer = chunk._meshVer
    chunk._inFlightMeshAt = performance.now()
    slot.inFlightMesh++
    this._inFlightMesh++

    slot.worker.postMessage(
      {
        type: 'mesh_chunk',
        id: this._nextJobId++,
        worldUid: world._worldUid,
        worldEpoch: world._worldEpoch,
        dimension: world.dimension,
        seed: world.seed | 0,
        prologueQuarantined: Boolean(world.prologueQuarantined),
        lightsOutActive: Boolean(world.lightsOutActive),
        blackoutZones: Array.isArray(blackoutZones) && blackoutZones.length > 0 ? blackoutZones : null,
        cx: chunk.cx,
        cz: chunk.cz,
        meshVer: chunk._meshVer,
        chunks: chunkPayloads,
      },
      transfer
    )
    return true
  }

  drainCompletedGen(maxCount = Infinity) {
    if (this._completedGen.length === 0) return null
    if (maxCount >= this._completedGen.length) {
      const out = this._completedGen
      this._completedGen = []
      return out
    }
    return this._completedGen.splice(0, maxCount)
  }

  drainCompletedMesh(maxCount = Infinity) {
    if (this._completedMesh.length === 0) return null
    if (maxCount >= this._completedMesh.length) {
      const out = this._completedMesh
      this._completedMesh = []
      return out
    }
    return this._completedMesh.splice(0, maxCount)
  }

  shiftCompletedGen() {
    return this._completedGen.length > 0 ? this._completedGen.shift() : null
  }

  shiftCompletedMesh() {
    return this._completedMesh.length > 0 ? this._completedMesh.shift() : null
  }

  dispose() {
    if (this._disposed) return
    this._disposed = true
    this._completedGen.length = 0
    this._completedMesh.length = 0
    for (let i = 0; i < this.workers.length; i++) {
      this.workers[i].syncedGenWorlds.clear()
      this.workers[i].syncedRevsByWorld.clear()
      this.workers[i].worker.terminate()
    }
    this.workers.length = 0
  }
}
