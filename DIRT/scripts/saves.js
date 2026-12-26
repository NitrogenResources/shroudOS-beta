import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { Registry } from './registry.js'
import { decodeChunkBlockDataBytes } from './world.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SAVES_DIR = path.resolve(__dirname, '../saves')

function ensureSavesDir() {
  if (!fs.existsSync(SAVES_DIR)) {
    fs.mkdirSync(SAVES_DIR, { recursive: true })
  }
}

function sanitizeId(name) {
  const slug = String(name || 'sector')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20) || 'sector'
  return `${slug}_${Date.now().toString(36)}`
}

export const DEFAULT_WORLD_SETTINGS = {
  gameMode: 'survival',
  cheatsEnabled: false,
  keepInventory: false,
  showCoordinates: false,
  achievementsDisabled: false,
}

export function normalizeWorldSettings(raw, prevAchievementsDisabled = false) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const gameMode = r.gameMode === 'creative' ? 'creative' : 'survival'
  const cheatsEnabled = Boolean(r.cheatsEnabled)
  const keepInventory = Boolean(r.keepInventory)
  const showCoordinates = Boolean(r.showCoordinates)
  const achievementsDisabled = Boolean(
    prevAchievementsDisabled || r.achievementsDisabled || cheatsEnabled || gameMode === 'creative'
  )
  return {
    gameMode,
    cheatsEnabled,
    keepInventory,
    showCoordinates,
    achievementsDisabled,
  }
}

function normalizeModList(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (let i = 0; i < raw.length; i++) {
    const id = typeof raw[i] === 'string' ? raw[i].trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export function listWorlds() {
  ensureSavesDir()
  const entries = fs.readdirSync(SAVES_DIR, { withFileTypes: true })
  const worlds = []

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const metaPath = path.join(SAVES_DIR, entry.name, 'meta.json')
    if (!fs.existsSync(metaPath)) continue
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
      meta.worldSettings = normalizeWorldSettings(meta.worldSettings)
      meta.isModded = Boolean(meta.isModded)
      meta.mods = meta.isModded ? normalizeModList(meta.mods) : []
      worlds.push(meta)
    } catch {
      // Skip corrupted metadata
    }
  }

  worlds.sort((a, b) => new Date(b.lastPlayed || 0) - new Date(a.lastPlayed || 0))
  return worlds
}

export function createWorldMeta(name, seedInput, worldSettingsInput = null, modConfig = null) {
  ensureSavesDir()
  const cleanName = String(name || '').trim() || 'SECTOR_01'
  const parsedSeed = Number.parseInt(String(seedInput || '').trim(), 10)
  const seed = Number.isFinite(parsedSeed)
    ? Math.abs(parsedSeed) % 10000000
    : Math.floor(100000 + Math.random() * 900000)

  const id = sanitizeId(cleanName)
  const now = new Date().toISOString()
  const isModded = Boolean(modConfig?.isModded)
  const mods = isModded ? normalizeModList(modConfig?.mods) : []
  const meta = {
    id,
    name: cleanName.slice(0, 18),
    seed,
    createdAt: now,
    lastPlayed: now,
    playTimeSeconds: 0,
    isModded,
    mods,
    worldSettings: normalizeWorldSettings(worldSettingsInput),
  }

  const dir = path.join(SAVES_DIR, id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8')
  return meta
}

export function updateWorldMetaSettings(worldId, nextSettings) {
  if (!worldId) return null
  const metaPath = path.join(SAVES_DIR, worldId, 'meta.json')
  if (!fs.existsSync(metaPath)) return null
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
    const prevDisabled = Boolean(meta.worldSettings?.achievementsDisabled)
    meta.worldSettings = normalizeWorldSettings(nextSettings, prevDisabled)
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8')
    return meta
  } catch {
    return null
  }
}

function encodeTypedMap(val) {
  if (!val) return {}
  if (val instanceof Map) {
    const out = {}
    for (const [key, buf] of val.entries()) {
      if (buf && buf.byteLength > 0) {
        out[key] = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).toString('base64')
      }
    }
    return out
  }
  return typeof val === 'object' ? val : {}
}

function collectRawMapEntries(val, transferList, forceU16 = false) {
  const out = []
  if (!(val instanceof Map)) return out
  for (const [key, buf] of val.entries()) {
    if (buf && buf.length > 0) {
      const copy = (forceU16 || buf instanceof Uint16Array)
        ? new Uint16Array(buf)
        : new Uint8Array(buf)
      out.push([key, copy])
      if (transferList) transferList.push(copy.buffer)
    }
  }
  return out
}

function pushRawLayerTransfers(rawLayers, transferList) {
  if (!rawLayers || !transferList) return
  const lists = [rawLayers.chunks, rawLayers.fluids, rawLayers.meta]
  for (let l = 0; l < lists.length; l++) {
    const arr = lists[l]
    if (!Array.isArray(arr)) continue
    for (let i = 0; i < arr.length; i++) {
      const buf = arr[i]?.[1]
      if (buf?.buffer) transferList.push(buf.buffer)
    }
  }
}

function serializeSubstructureState(sub, rawTransferList = null) {
  if (!sub || typeof sub !== 'object') return null
  if (sub.world) {
    const sw = sub.world
    if (rawTransferList && typeof sw.exportModifiedRawLayers === 'function') {
      const rawLayers = sw.exportModifiedRawLayers()
      pushRawLayerTransfers(rawLayers, rawTransferList)
      return {
        populatedOutposts: typeof sw.exportPopulatedOutposts === 'function' ? sw.exportPopulatedOutposts() : [],
        spawnedWormAreas: typeof sw.exportSpawnedWormAreas === 'function' ? sw.exportSpawnedWormAreas() : [],
        droppedItems: sub.entities ? sub.entities.serialize() : [],
        mobs: sub.mobs ? sub.mobs.serialize() : [],
        _rawModifiedChunks: rawLayers.chunks,
        _rawModifiedFluids: rawLayers.fluids,
        _rawModifiedMeta: rawLayers.meta,
        slabData: typeof sw.exportSlabData === 'function' ? sw.exportSlabData() : {},
        containers: typeof sw.exportContainers === 'function' ? sw.exportContainers() : {},
        stoveStates: typeof sw.exportStoveStates === 'function' ? sw.exportStoveStates() : {},
        wallTexts: typeof sw.exportWallTextDiffs === 'function' ? sw.exportWallTextDiffs() : {},
        ...(sw.dimension === 'prologue' && Number.isFinite(sw.prologueGroundY) ? { prologueGroundY: sw.prologueGroundY } : {}),
      }
    }
    return {
      populatedOutposts: typeof sw.exportPopulatedOutposts === 'function' ? sw.exportPopulatedOutposts() : [],
      spawnedWormAreas: typeof sw.exportSpawnedWormAreas === 'function' ? sw.exportSpawnedWormAreas() : [],
      droppedItems: sub.entities ? sub.entities.serialize() : [],
      mobs: sub.mobs ? sub.mobs.serialize() : [],
      modifiedChunks: typeof sw.exportModifiedChunks === 'function' ? sw.exportModifiedChunks() : {},
      modifiedFluids: typeof sw.exportModifiedFluids === 'function' ? sw.exportModifiedFluids() : {},
      modifiedMeta: typeof sw.exportModifiedMeta === 'function' ? sw.exportModifiedMeta() : {},
      slabData: typeof sw.exportSlabData === 'function' ? sw.exportSlabData() : {},
      containers: typeof sw.exportContainers === 'function' ? sw.exportContainers() : {},
      stoveStates: typeof sw.exportStoveStates === 'function' ? sw.exportStoveStates() : {},
      wallTexts: typeof sw.exportWallTextDiffs === 'function' ? sw.exportWallTextDiffs() : {},
      ...(sw.dimension === 'prologue' && Number.isFinite(sw.prologueGroundY) ? { prologueGroundY: sw.prologueGroundY } : {}),
    }
  }
  if (rawTransferList) {
    const isMapChunks = sub.modifiedChunks instanceof Map
    const isMapFluids = sub.modifiedFluids instanceof Map
    const isMapMeta = sub.modifiedMeta instanceof Map
    const base = {
      populatedOutposts: Array.isArray(sub.populatedOutposts) ? sub.populatedOutposts : [],
      spawnedWormAreas: Array.isArray(sub.spawnedWormAreas) ? sub.spawnedWormAreas : [],
      droppedItems: Array.isArray(sub.droppedItems) ? sub.droppedItems : [],
      mobs: Array.isArray(sub.mobs) ? sub.mobs : [],
      slabData: sub.slabData && typeof sub.slabData === 'object' ? sub.slabData : {},
      containers: sub.containers && typeof sub.containers === 'object' ? sub.containers : {},
      stoveStates: sub.stoveStates && typeof sub.stoveStates === 'object' ? sub.stoveStates : {},
      wallTexts: sub.wallTexts && typeof sub.wallTexts === 'object' ? sub.wallTexts : {},
      ...(Number.isFinite(sub.prologueGroundY) ? { prologueGroundY: sub.prologueGroundY } : {}),
    }
    if (isMapChunks) base._rawModifiedChunks = collectRawMapEntries(sub.modifiedChunks, rawTransferList, true)
    else base.modifiedChunks = encodeTypedMap(sub.modifiedChunks)
    if (isMapFluids) base._rawModifiedFluids = collectRawMapEntries(sub.modifiedFluids, rawTransferList)
    else base.modifiedFluids = encodeTypedMap(sub.modifiedFluids)
    if (isMapMeta) base._rawModifiedMeta = collectRawMapEntries(sub.modifiedMeta, rawTransferList)
    else base.modifiedMeta = encodeTypedMap(sub.modifiedMeta)
    return base
  }
  return {
    populatedOutposts: Array.isArray(sub.populatedOutposts) ? sub.populatedOutposts : [],
    spawnedWormAreas: Array.isArray(sub.spawnedWormAreas) ? sub.spawnedWormAreas : [],
    droppedItems: Array.isArray(sub.droppedItems) ? sub.droppedItems : [],
    mobs: Array.isArray(sub.mobs) ? sub.mobs : [],
    modifiedChunks: encodeTypedMap(sub.modifiedChunks),
    modifiedFluids: encodeTypedMap(sub.modifiedFluids),
    modifiedMeta: encodeTypedMap(sub.modifiedMeta),
    slabData: sub.slabData && typeof sub.slabData === 'object' ? sub.slabData : {},
    containers: sub.containers && typeof sub.containers === 'object' ? sub.containers : {},
    stoveStates: sub.stoveStates && typeof sub.stoveStates === 'object' ? sub.stoveStates : {},
    wallTexts: sub.wallTexts && typeof sub.wallTexts === 'object' ? sub.wallTexts : {},
    ...(Number.isFinite(sub.prologueGroundY) ? { prologueGroundY: sub.prologueGroundY } : {}),
  }
}

const _saveSeqById = new Map()
const _asyncSaveInFlight = new Set()
let _saveWorker = null
let _saveWorkerFailed = false
let _nextSaveJobId = 1
const _pendingSaveJobs = new Map()

function ensureSaveWorker() {
  if (_saveWorkerFailed) return null
  if (_saveWorker) return _saveWorker
  try {
    const worker = new Worker(new URL('./save_worker.js', import.meta.url))
    worker.unref()
    worker.on('message', (msg) => {
      if (!msg || typeof msg !== 'object') return
      const pending = _pendingSaveJobs.get(msg.jobId)
      if (!pending) return
      _pendingSaveJobs.delete(msg.jobId)
      if (msg.type === 'written') {
        pending.resolve(msg)
      } else {
        pending.reject(new Error(msg.error || 'Async save worker failed'))
      }
    })
    worker.on('error', (err) => {
      _saveWorkerFailed = true
      shutdownSaveWorker(err)
    })
    _saveWorker = worker
    return worker
  } catch {
    _saveWorkerFailed = true
    return null
  }
}

export function shutdownSaveWorker(err = null) {
  const w = _saveWorker
  _saveWorker = null
  if (_pendingSaveJobs.size > 0) {
    const rejectErr = err || new Error('Save worker shutdown')
    for (const pending of _pendingSaveJobs.values()) {
      pending.reject(rejectErr)
    }
    _pendingSaveJobs.clear()
  }
  if (w) {
    w.removeAllListeners()
    w.terminate().catch(() => {})
  }
}

function prepareWorldSaveSnapshot(
  meta,
  {
    world,
    player,
    inventory,
    entities,
    mobs,
    yaw,
    pitch,
    playTimeSeconds,
    worldTime,
    weather,
    lightsOut,
    starterSpawnGate,
    prologueState = null,
    unlockedSysLogs,
    discoveredBiomes,
    discoveredFeatures,
    activeDimension = 'main',
    substructure = null,
    prologueDim = null,
    substructureReturn = null,
    runReturnPose = null,
    lockdownReturnPose = null,
    worldSettings = null,
    corpseSkins = null,
  },
  rawTransferList = null
) {
  if (!meta || !world || !player || !inventory) return null
  ensureSavesDir()

  const dir = path.join(SAVES_DIR, meta.id)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })

  meta.lastPlayed = new Date().toISOString()
  meta.playTimeSeconds = Math.max(0, Math.floor(playTimeSeconds || 0))
  const resolvedWorldSettings = normalizeWorldSettings(
    worldSettings || meta.worldSettings,
    Boolean(meta.worldSettings?.achievementsDisabled)
  )
  meta.worldSettings = resolvedWorldSettings
  meta.isModded = Boolean(meta.isModded || world.isModded)
  meta.mods = meta.isModded ? normalizeModList(meta.mods) : []

  const primaryDim = Registry.getPrimaryDimensionId()
  const savedActiveDim =
    activeDimension === 'run'
      ? 'run'
      : activeDimension === 'lockdown'
        ? 'lockdown'
        : activeDimension === 'prologue'
          ? 'prologue'
          : (activeDimension === 'substructure' ? 'substructure' : (world.dimension || primaryDim))
  const sanitizePose = (poseRaw) =>
    poseRaw &&
    Array.isArray(poseRaw.pos) &&
    poseRaw.pos.length === 3
      ? {
          pos: poseRaw.pos.map((n) => Number(Number(n || 0).toFixed(4))),
          yaw: Number((Number(poseRaw.yaw) || -90).toFixed(3)),
          pitch: Number((Number(poseRaw.pitch) || 0).toFixed(3)),
        }
      : null
  const cleanSubReturn = sanitizePose(substructureReturn)
  const cleanRunReturn = sanitizePose(runReturnPose)
  const cleanLockdownReturn = sanitizePose(lockdownReturnPose)

  const useRawWorkerLayers = Boolean(rawTransferList && typeof world.exportModifiedRawLayers === 'function')
  let rawLayers = null
  if (useRawWorkerLayers) {
    rawLayers = world.exportModifiedRawLayers()
    pushRawLayerTransfers(rawLayers, rawTransferList)
  }

  const worldData = {
    seed: world.seed,
    isModded: meta.isModded,
    mods: meta.mods,
    blockDataBytes: 2,
    blockPalette: Registry.exportBlockPalette(),
    worldSettings: resolvedWorldSettings,
    activeDimension: savedActiveDim,
    substructureReturn: cleanSubReturn,
    runReturnPose: cleanRunReturn,
    lockdownReturnPose: cleanLockdownReturn,
    worldTime: typeof worldTime === 'number' && Number.isFinite(worldTime) ? Number(worldTime.toFixed(2)) : 90,
    weather: weather && typeof weather === 'object'
      ? {
          rainActive: Boolean(weather.rainActive),
          rainTimer: Math.max(0, Number(weather.rainTimer) || 0),
          rainCooldown: Math.max(0, Number(weather.rainCooldown) || 0),
          rainIsThunder: Boolean(weather.rainIsThunder),
          rainDay: Number.isFinite(Number(weather.rainDay)) ? Math.floor(Number(weather.rainDay)) : -1,
          rainDoneToday: Boolean(weather.rainDoneToday),
          rainScheduledTime: Number.isFinite(Number(weather.rainScheduledTime)) ? Number(weather.rainScheduledTime) : -1,
        }
      : { rainActive: false, rainTimer: 0, rainCooldown: 60, rainIsThunder: false, rainDay: -1, rainDoneToday: false, rainScheduledTime: -1 },
    lightsOut: lightsOut && typeof lightsOut === 'object'
      ? {
          active: Boolean(lightsOut.active),
          cooldown: Math.max(0, Number(lightsOut.cooldown) || 0),
        }
      : { active: false, cooldown: 600 },
    starterSpawnGate: starterSpawnGate && typeof starterSpawnGate === 'object'
      ? {
          hostilesUnlocked: Boolean(starterSpawnGate.hostilesUnlocked),
          graceElapsed: Math.max(0, Number(starterSpawnGate.graceElapsed) || 0),
        }
      : { hostilesUnlocked: true, graceElapsed: 0 },
    prologueState: prologueState && typeof prologueState === 'object' && prologueState.active
      ? {
          active: true,
          stage: typeof prologueState.stage === 'string' ? prologueState.stage : 'phone_ringing',
          inSubLab: Boolean(prologueState.inSubLab),
          phoneAnswered: Boolean(prologueState.phoneAnswered),
          quarantined: Boolean(prologueState.quarantined),
          collectedSupplies: Array.isArray(prologueState.collectedSupplies) ? [...prologueState.collectedSupplies] : [],
          blackoutArrivalShown: Boolean(prologueState.blackoutArrivalShown),
          blackoutBorderShown: Boolean(prologueState.blackoutBorderShown),
          siteBTraceUnlocked: Boolean(prologueState.siteBTraceUnlocked),
          siteBDiscovered: Boolean(prologueState.siteBDiscovered),
          vanceDefeated: Boolean(prologueState.vanceDefeated),
        }
      : null,
    populatedOutposts: typeof world.exportPopulatedOutposts === 'function' ? world.exportPopulatedOutposts() : [],
    spawnedJournalChunks: typeof world.exportSpawnedJournalChunks === 'function' ? world.exportSpawnedJournalChunks() : [],
    unlockedSysLogs: Array.isArray(unlockedSysLogs) ? unlockedSysLogs : [],
    discoveredBiomes: Array.isArray(discoveredBiomes) ? discoveredBiomes : [],
    discoveredFeatures: Array.isArray(discoveredFeatures) ? discoveredFeatures : [],
    player: {
      position: [
        Number(player.position[0].toFixed(4)),
        Number(player.position[1].toFixed(4)),
        Number(player.position[2].toFixed(4)),
      ],
      yaw: Number(yaw.toFixed(3)),
      pitch: Number(pitch.toFixed(3)),
      flyMode: Boolean(player.flyMode),
      health: Number(player.health ?? 20),
      stamina: Number((player.stamina ?? 100).toFixed(2)),
      rest: Number((player.rest ?? 100).toFixed(2)),
      effects: player.effects ? player.effects.serialize() : [],
      unlockedPerks: typeof player.getUnlockedPerks === 'function' ? player.getUnlockedPerks() : [],
      controlPanelDisks: typeof player.getControlPanelDisks === 'function' ? player.getControlPanelDisks() : 0,
      controlPanelDiskMask: typeof player.getControlPanelDiskMask === 'function' ? player.getControlPanelDiskMask() : 0,
      decryptedDiskMask: (Number(player.decryptedDiskMask) || 0) & 15,
      securityPanelTapes: typeof player.getSecurityPanelTapes === 'function' ? player.getSecurityPanelTapes() : 0,
      securityPanelTapeMask: typeof player.getSecurityPanelTapeMask === 'function' ? player.getSecurityPanelTapeMask() : 0,
      watchedTapeMask: (Number(player.watchedTapeMask) || 0) & 255,
      securityActivated: Boolean(player.securityActivated),
      hardDriveObtained: Boolean(player.hardDriveObtained),
      hardDriveInserted: Boolean(player.hardDriveInserted),
      runCompleted: Boolean(player.runCompleted),
      lastDeath: typeof player.exportLastDeath === 'function' ? player.exportLastDeath() : null,
      respawnPoint: typeof player.exportRespawnPoint === 'function' ? player.exportRespawnPoint() : null,
      waypoints: typeof player.exportWaypoints === 'function' ? player.exportWaypoints() : [],
      hasEnteredDream: Boolean(player.hasEnteredDream),
      hasObtainedBlackBlade: Boolean(player.hasObtainedBlackBlade),
      linkedFollower: typeof player.exportLinkedFollower === 'function' ? player.exportLinkedFollower() : null,
      ...(player.modData && typeof player.modData === 'object' && Object.keys(player.modData).length > 0
        ? { modData: player.modData }
        : {}),
    },
    inventory: inventory.serialize(),
    droppedItems: entities ? entities.serialize() : [],
    mobs: mobs ? mobs.serialize() : [],
    ...(useRawWorkerLayers
      ? {
          _rawModifiedChunks: rawLayers.chunks,
          _rawModifiedFluids: rawLayers.fluids,
          _rawModifiedMeta: rawLayers.meta,
        }
      : {
          modifiedChunks: world.exportModifiedChunks(),
          modifiedFluids: typeof world.exportModifiedFluids === 'function' ? world.exportModifiedFluids() : {},
          modifiedMeta: typeof world.exportModifiedMeta === 'function' ? world.exportModifiedMeta() : {},
        }),
    slabData: typeof world.exportSlabData === 'function' ? world.exportSlabData() : {},
    containers: typeof world.exportContainers === 'function' ? world.exportContainers() : {},
    stoveStates: typeof world.exportStoveStates === 'function' ? world.exportStoveStates() : {},
    wallTexts: typeof world.exportWallTextDiffs === 'function' ? world.exportWallTextDiffs() : {},
    corpseSkins: corpseSkins && typeof corpseSkins === 'object' ? corpseSkins : {},
    substructure: serializeSubstructureState(substructure, rawTransferList),
    prologueDim: serializeSubstructureState(prologueDim, rawTransferList),
    ...(typeof world.exportModData === 'function' && Object.keys(world.exportModData() || {}).length > 0
      ? { modWorldData: world.exportModData() }
      : {}),
  }

  return {
    dir,
    metaSnapshot: { ...meta, mods: [...meta.mods], worldSettings: { ...meta.worldSettings } },
    worldData,
  }
}

function prepareWorldSave(meta, opts) {
  const snap = prepareWorldSaveSnapshot(meta, opts, null)
  if (!snap) return null
  return {
    dir: snap.dir,
    metaJson: JSON.stringify(snap.metaSnapshot, null, 2),
    worldJson: JSON.stringify(snap.worldData),
  }
}

function nextSaveSeq(worldId) {
  const next = (_saveSeqById.get(worldId) || 0) + 1
  _saveSeqById.set(worldId, next)
  return next
}

export function saveWorldState(meta, opts) {
  const prepared = prepareWorldSave(meta, opts)
  if (!prepared) return false
  nextSaveSeq(meta.id)
  const metaPath = path.join(prepared.dir, 'meta.json')
  const worldPath = path.join(prepared.dir, 'world.json')
  const metaTmp = `${metaPath}.sync.tmp`
  const worldTmp = `${worldPath}.sync.tmp`
  fs.writeFileSync(metaTmp, prepared.metaJson, 'utf8')
  fs.writeFileSync(worldTmp, prepared.worldJson, 'utf8')
  fs.renameSync(metaTmp, metaPath)
  fs.renameSync(worldTmp, worldPath)
  return true
}

export function saveWorldStateAsync(meta, opts) {
  if (!meta || _asyncSaveInFlight.has(meta.id)) return Promise.resolve(false)
  const worldId = meta.id
  const worker = ensureSaveWorker()
  if (worker) {
    const transferList = []
    const snap = prepareWorldSaveSnapshot(meta, opts, transferList)
    if (!snap) return Promise.resolve(false)
    const seq = nextSaveSeq(worldId)
    const jobId = _nextSaveJobId++
    _asyncSaveInFlight.add(worldId)

    return new Promise((resolve) => {
      _pendingSaveJobs.set(jobId, {
        resolve: async (msg) => {
          try {
            if (_saveSeqById.get(worldId) === seq) {
              await fs.promises.rename(msg.metaTmp, msg.metaPath)
              await fs.promises.rename(msg.worldTmp, msg.worldPath)
              resolve(true)
            } else {
              await fs.promises.unlink(msg.metaTmp).catch(() => {})
              await fs.promises.unlink(msg.worldTmp).catch(() => {})
              resolve(false)
            }
          } catch {
            await fs.promises.unlink(msg.metaTmp).catch(() => {})
            await fs.promises.unlink(msg.worldTmp).catch(() => {})
            resolve(false)
          } finally {
            _asyncSaveInFlight.delete(worldId)
          }
        },
        reject: () => {
          _asyncSaveInFlight.delete(worldId)
          resolve(false)
        },
      })

      try {
        worker.postMessage(
          {
            type: 'serialize_and_write',
            jobId,
            worldId,
            seq,
            dir: snap.dir,
            meta: snap.metaSnapshot,
            worldData: snap.worldData,
          },
          transferList
        )
      } catch {
        _pendingSaveJobs.delete(jobId)
        _asyncSaveInFlight.delete(worldId)
        resolve(false)
      }
    })
  }

  const prepared = prepareWorldSave(meta, opts)
  if (!prepared) return Promise.resolve(false)
  const seq = nextSaveSeq(worldId)
  const metaPath = path.join(prepared.dir, 'meta.json')
  const worldPath = path.join(prepared.dir, 'world.json')
  const metaTmp = `${metaPath}.async.tmp`
  const worldTmp = `${worldPath}.async.tmp`
  _asyncSaveInFlight.add(worldId)
  return (async () => {
    try {
      await fs.promises.writeFile(metaTmp, prepared.metaJson, 'utf8')
      await fs.promises.writeFile(worldTmp, prepared.worldJson, 'utf8')
      // Only commit if no newer save (e.g. quit/manual save) ran while writing
      if (_saveSeqById.get(worldId) === seq) {
        await fs.promises.rename(metaTmp, metaPath)
        await fs.promises.rename(worldTmp, worldPath)
        return true
      }
      await fs.promises.unlink(metaTmp).catch(() => {})
      await fs.promises.unlink(worldTmp).catch(() => {})
      return false
    } catch {
      await fs.promises.unlink(metaTmp).catch(() => {})
      await fs.promises.unlink(worldTmp).catch(() => {})
      return false
    } finally {
      _asyncSaveInFlight.delete(worldId)
    }
  })()
}

export function decodeBase64Map(obj) {
  const map = new Map()
  if (obj && typeof obj === 'object') {
    for (const [key, b64] of Object.entries(obj)) {
      if (typeof b64 === 'string') {
        map.set(key, new Uint8Array(Buffer.from(b64, 'base64')))
      }
    }
  }
  return map
}

function decodeBase64ChunkMap(obj, blockDataBytes = 0) {
  const map = new Map()
  if (obj && typeof obj === 'object') {
    for (const [key, b64] of Object.entries(obj)) {
      if (typeof b64 === 'string') {
        map.set(key, decodeChunkBlockDataBytes(Buffer.from(b64, 'base64'), blockDataBytes))
      }
    }
  }
  return map
}

export function loadWorldState(worldId) {
  const dir = path.join(SAVES_DIR, worldId)
  const metaPath = path.join(dir, 'meta.json')
  const worldPath = path.join(dir, 'world.json')

  if (!fs.existsSync(metaPath)) return null
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  meta.worldSettings = normalizeWorldSettings(meta.worldSettings)
  meta.isModded = Boolean(meta.isModded)
  meta.mods = meta.isModded ? normalizeModList(meta.mods) : []

  if (!fs.existsSync(worldPath)) {
    return { meta, state: null }
  }

  const raw = JSON.parse(fs.readFileSync(worldPath, 'utf8'))
  const hasMetaWs = Boolean(meta.worldSettings && typeof meta.worldSettings === 'object')
  const worldSettings = normalizeWorldSettings(
    hasMetaWs ? meta.worldSettings : raw.worldSettings,
    Boolean(meta.worldSettings?.achievementsDisabled || raw.worldSettings?.achievementsDisabled)
  )
  meta.worldSettings = worldSettings
  meta.isModded = Boolean(meta.isModded || raw.isModded)
  meta.mods = meta.isModded
    ? normalizeModList(meta.mods.length > 0 ? meta.mods : raw.mods)
    : []
  const blockDataBytes = Number(raw.blockDataBytes) || 0
  const blockPalette = raw.blockPalette && typeof raw.blockPalette === 'object' ? raw.blockPalette : null
  const modifiedChunks = decodeBase64ChunkMap(raw.modifiedChunks, blockDataBytes)
  const modifiedFluids = decodeBase64Map(raw.modifiedFluids)
  const modifiedMeta = decodeBase64Map(raw.modifiedMeta)

  const legacyPanelMax = raw.controlPanels && typeof raw.controlPanels === 'object'
    ? Object.values(raw.controlPanels).reduce((m, v) => Math.max(m, Math.floor(Number(v) || 0)), 0)
    : 0
  const controlPanelDisks = Math.max(
    0,
    Math.min(
      4,
      Number.isFinite(Number(raw.player?.controlPanelDisks))
        ? Math.floor(Number(raw.player.controlPanelDisks))
        : legacyPanelMax
    )
  )
  const controlPanelDiskMask = Number.isFinite(Number(raw.player?.controlPanelDiskMask))
    ? (Math.floor(Number(raw.player.controlPanelDiskMask)) & 15)
    : ((controlPanelDisks >= 4 ? 15 : (1 << controlPanelDisks) - 1) & 15)
  const decryptedDiskMask = Number.isFinite(Number(raw.player?.decryptedDiskMask))
    ? ((Math.floor(Number(raw.player.decryptedDiskMask)) & 15) | controlPanelDiskMask)
    : controlPanelDiskMask

  const subRaw = raw.substructure && typeof raw.substructure === 'object' ? raw.substructure : null
  const subBlockDataBytes = subRaw ? (Number(subRaw.blockDataBytes) || blockDataBytes) : blockDataBytes
  const subBlockPalette = subRaw?.blockPalette && typeof subRaw.blockPalette === 'object' ? subRaw.blockPalette : blockPalette
  const substructure = subRaw
    ? {
        populatedOutposts: Array.isArray(subRaw.populatedOutposts) ? subRaw.populatedOutposts : [],
        spawnedWormAreas: Array.isArray(subRaw.spawnedWormAreas) ? subRaw.spawnedWormAreas : [],
        droppedItems: Array.isArray(subRaw.droppedItems) ? subRaw.droppedItems : [],
        mobs: Array.isArray(subRaw.mobs) ? subRaw.mobs : [],
        blockDataBytes: subBlockDataBytes,
        blockPalette: subBlockPalette,
        modifiedChunks: decodeBase64ChunkMap(subRaw.modifiedChunks, subBlockDataBytes),
        modifiedFluids: decodeBase64Map(subRaw.modifiedFluids),
        modifiedMeta: decodeBase64Map(subRaw.modifiedMeta),
        slabData: subRaw.slabData && typeof subRaw.slabData === 'object' ? subRaw.slabData : {},
        containers: subRaw.containers && typeof subRaw.containers === 'object' ? subRaw.containers : {},
        stoveStates: subRaw.stoveStates && typeof subRaw.stoveStates === 'object' ? subRaw.stoveStates : {},
        wallTexts: subRaw.wallTexts && typeof subRaw.wallTexts === 'object' ? subRaw.wallTexts : {},
      }
    : null

  const proRaw = raw.prologueDim && typeof raw.prologueDim === 'object' ? raw.prologueDim : null
  const proBlockDataBytes = proRaw ? (Number(proRaw.blockDataBytes) || blockDataBytes) : blockDataBytes
  const proBlockPalette = proRaw?.blockPalette && typeof proRaw.blockPalette === 'object' ? proRaw.blockPalette : blockPalette
  const prologueDim = proRaw
    ? {
        populatedOutposts: Array.isArray(proRaw.populatedOutposts) ? proRaw.populatedOutposts : [],
        spawnedWormAreas: Array.isArray(proRaw.spawnedWormAreas) ? proRaw.spawnedWormAreas : [],
        droppedItems: Array.isArray(proRaw.droppedItems) ? proRaw.droppedItems : [],
        mobs: Array.isArray(proRaw.mobs) ? proRaw.mobs : [],
        blockDataBytes: proBlockDataBytes,
        blockPalette: proBlockPalette,
        modifiedChunks: decodeBase64ChunkMap(proRaw.modifiedChunks, proBlockDataBytes),
        modifiedFluids: decodeBase64Map(proRaw.modifiedFluids),
        modifiedMeta: decodeBase64Map(proRaw.modifiedMeta),
        slabData: proRaw.slabData && typeof proRaw.slabData === 'object' ? proRaw.slabData : {},
        containers: proRaw.containers && typeof proRaw.containers === 'object' ? proRaw.containers : {},
        stoveStates: proRaw.stoveStates && typeof proRaw.stoveStates === 'object' ? proRaw.stoveStates : {},
        wallTexts: proRaw.wallTexts && typeof proRaw.wallTexts === 'object' ? proRaw.wallTexts : {},
        ...(Number.isFinite(Number(proRaw.prologueGroundY)) ? { prologueGroundY: Math.floor(Number(proRaw.prologueGroundY)) } : {}),
      }
    : null

  const parsePose = (poseRaw) =>
    poseRaw && Array.isArray(poseRaw.pos) && poseRaw.pos.length === 3
      ? {
          pos: poseRaw.pos.map((n) => Number(n) || 0),
          yaw: Number.isFinite(Number(poseRaw.yaw)) ? Number(poseRaw.yaw) : -90,
          pitch: Number.isFinite(Number(poseRaw.pitch)) ? Number(poseRaw.pitch) : 0,
        }
      : null
  const substructureReturn = parsePose(raw.substructureReturn)
  const runReturnPose = parsePose(raw.runReturnPose)
  const lockdownReturnPose = parsePose(raw.lockdownReturnPose)

  const securityPanelTapes = Math.max(
    0,
    Math.min(8, Number.isFinite(Number(raw.player?.securityPanelTapes)) ? Math.floor(Number(raw.player.securityPanelTapes)) : 0)
  )
  const securityPanelTapeMask = Number.isFinite(Number(raw.player?.securityPanelTapeMask))
    ? (Math.floor(Number(raw.player.securityPanelTapeMask)) & 255)
    : ((securityPanelTapes >= 8 ? 255 : (1 << securityPanelTapes) - 1) & 255)
  const watchedTapeMask = Number.isFinite(Number(raw.player?.watchedTapeMask))
    ? ((Math.floor(Number(raw.player.watchedTapeMask)) & 255) | securityPanelTapeMask)
    : securityPanelTapeMask
  const securityActivated = Boolean(raw.player?.securityActivated) || securityPanelTapes >= 8
  const runCompleted = Boolean(raw.player?.runCompleted)
  const hardDriveInserted = Boolean(raw.player?.hardDriveInserted) || runCompleted
  const hardDriveObtained = Boolean(
    raw.player?.hardDriveObtained ||
    hardDriveInserted ||
    securityActivated ||
    (Array.isArray(raw.inventory?.slots) && raw.inventory.slots.some((s) => s?.id === 'hard_drive'))
  )

  return {
    meta,
    state: {
      seed: raw.seed ?? meta.seed ?? 0,
      isModded: meta.isModded,
      mods: meta.mods,
      worldSettings,
      activeDimension:
        typeof raw.activeDimension === 'string' && raw.activeDimension.length > 0
          ? raw.activeDimension
          : 'main',
      substructureReturn,
      runReturnPose,
      lockdownReturnPose,
      substructure,
      prologueDim,
      worldTime: typeof raw.worldTime === 'number' && Number.isFinite(raw.worldTime) ? raw.worldTime : 90,
      weather: raw.weather && typeof raw.weather === 'object'
        ? {
            rainActive: Boolean(raw.weather.rainActive),
            rainTimer: Math.max(0, Number(raw.weather.rainTimer) || 0),
            rainCooldown: Math.max(0, Number(raw.weather.rainCooldown) || 0),
            rainIsThunder: Boolean(raw.weather.rainIsThunder),
            rainDay: Number.isFinite(Number(raw.weather.rainDay)) ? Math.floor(Number(raw.weather.rainDay)) : -1,
            rainDoneToday: Boolean(raw.weather.rainDoneToday),
            rainScheduledTime: Number.isFinite(Number(raw.weather.rainScheduledTime)) ? Number(raw.weather.rainScheduledTime) : -1,
          }
        : null,
      lightsOut: raw.lightsOut && typeof raw.lightsOut === 'object'
        ? {
            active: Boolean(raw.lightsOut.active),
            cooldown: Math.max(0, Number(raw.lightsOut.cooldown) || 0),
          }
        : null,
      starterSpawnGate: raw.starterSpawnGate && typeof raw.starterSpawnGate === 'object'
        ? {
            hostilesUnlocked: Boolean(raw.starterSpawnGate.hostilesUnlocked),
            graceElapsed: Math.max(0, Number(raw.starterSpawnGate.graceElapsed) || 0),
          }
        : null,
      prologueState: raw.prologueState && typeof raw.prologueState === 'object' && raw.prologueState.active
        ? {
            active: true,
            stage: typeof raw.prologueState.stage === 'string' ? raw.prologueState.stage : 'phone_ringing',
            inSubLab: Boolean(raw.prologueState.inSubLab),
            phoneAnswered: Boolean(raw.prologueState.phoneAnswered),
            quarantined: Boolean(raw.prologueState.quarantined),
            collectedSupplies: Array.isArray(raw.prologueState.collectedSupplies) ? raw.prologueState.collectedSupplies : [],
            blackoutArrivalShown: Boolean(raw.prologueState.blackoutArrivalShown),
            blackoutBorderShown: Boolean(raw.prologueState.blackoutBorderShown),
            siteBTraceUnlocked: Boolean(raw.prologueState.siteBTraceUnlocked),
            siteBDiscovered: Boolean(raw.prologueState.siteBDiscovered),
            vanceDefeated: Boolean(raw.prologueState.vanceDefeated),
          }
        : null,
      populatedOutposts: Array.isArray(raw.populatedOutposts) ? raw.populatedOutposts : [],
      spawnedJournalChunks: Array.isArray(raw.spawnedJournalChunks) ? raw.spawnedJournalChunks : [],
      unlockedSysLogs: Array.isArray(raw.unlockedSysLogs) ? raw.unlockedSysLogs : [],
      discoveredBiomes: Array.isArray(raw.discoveredBiomes) ? raw.discoveredBiomes : [],
      discoveredFeatures: Array.isArray(raw.discoveredFeatures) ? raw.discoveredFeatures : [],
      player: raw.player,
      inventory: raw.inventory,
      droppedItems: raw.droppedItems || [],
      mobs: raw.mobs || [],
      blockDataBytes,
      blockPalette,
      modifiedChunks,
      modifiedFluids,
      modifiedMeta,
      slabData: raw.slabData && typeof raw.slabData === 'object' ? raw.slabData : {},
      containers: raw.containers && typeof raw.containers === 'object' ? raw.containers : {},
      stoveStates: raw.stoveStates && typeof raw.stoveStates === 'object' ? raw.stoveStates : {},
      wallTexts: raw.wallTexts && typeof raw.wallTexts === 'object' ? raw.wallTexts : {},
      corpseSkins: raw.corpseSkins && typeof raw.corpseSkins === 'object' ? raw.corpseSkins : {},
      modWorldData: raw.modWorldData && typeof raw.modWorldData === 'object' ? raw.modWorldData : null,
      waypoints: Array.isArray(raw.player?.waypoints)
        ? raw.player.waypoints
        : (Array.isArray(raw.waypoints) ? raw.waypoints : []),
      controlPanelDisks,
      controlPanelDiskMask,
      decryptedDiskMask,
      securityPanelTapes,
      securityPanelTapeMask,
      watchedTapeMask,
      securityActivated,
      hardDriveObtained,
      hardDriveInserted,
      runCompleted,
      lastDeath: raw.player?.lastDeath ?? null,
      respawnPoint: raw.player?.respawnPoint ?? null,
      linkedFollower: raw.player?.linkedFollower ?? null,
      hasEnteredDream: Boolean(raw.player?.hasEnteredDream),
      hasObtainedBlackBlade: Boolean(
        raw.player?.hasObtainedBlackBlade ||
        (Array.isArray(raw.inventory?.slots) && raw.inventory.slots.some((s) => s?.id === 'black_blade')) ||
        (Array.isArray(raw.droppedItems) && raw.droppedItems.some((e) => e?.id === 'black_blade'))
      ),
    },
  }
}

export function deleteWorld(worldId) {
  const dir = path.join(SAVES_DIR, worldId)
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
