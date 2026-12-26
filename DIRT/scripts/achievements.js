import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { t } from './lang.js'
import { getSysLogsCatalog } from './computer.js'
import {
  createDefaultArcadeHighScores,
  normalizeArcadeHighScores,
  sanitizeInitials,
  ARCADE_GAME_BY_ID,
} from './arcade.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.resolve(__dirname, '../data')
const DEFINITIONS_PATH = path.join(DATA_DIR, 'achievements.json')
const PROGRESS_PATH = path.join(DATA_DIR, 'progress.json')

const MAIN_BIOMES = ['default', 'red', 'pool', 'library', 'party', 'power', 'forest', 'suburb']
const PROLOGUE_SUPPLIES = ['rusty_knife', 'flashlight', 'battery', 'snack_bar', 'almond_water']

function createDefaultProgress() {
  return {
    unlockedAchievements: {},
    prologueCompleted: false,
    stats: {
      adminPerksUnlocked: [],
      floppyDisksInserted: [],
      decryptedDisks: [],
      prologueSuppliesCollected: [],
      vhsTapesInserted: [],
      elevatorLockdownLifted: false,
      controllerUnlocked: false,
      biomesVisited: [],
      dimensionsVisited: [],
      featuresDiscovered: [],
      sysLogsUnlocked: [],
      counters: {},
      arcadeHighScores: createDefaultArcadeHighScores(),
    },
  }
}

function clampProgress(raw) {
  const base = createDefaultProgress()
  if (!raw || typeof raw !== 'object') return base

  if (raw.unlockedAchievements && typeof raw.unlockedAchievements === 'object') {
    for (const [id, entry] of Object.entries(raw.unlockedAchievements)) {
      if (!id || !entry || typeof entry !== 'object') continue
      base.unlockedAchievements[id] = {
        unlockedAt: typeof entry.unlockedAt === 'string' ? entry.unlockedAt : new Date().toISOString(),
      }
    }
  }

  base.prologueCompleted = Boolean(raw.prologueCompleted)

  const s = raw.stats && typeof raw.stats === 'object' ? raw.stats : {}
  const cleanArray = (arr) =>
    Array.isArray(arr) ? Array.from(new Set(arr.filter((v) => typeof v === 'string' && v.length > 0))) : []

  base.stats.adminPerksUnlocked = cleanArray(s.adminPerksUnlocked)
  base.stats.floppyDisksInserted = cleanArray(s.floppyDisksInserted)
  base.stats.decryptedDisks = cleanArray(s.decryptedDisks)
  base.stats.prologueSuppliesCollected = cleanArray(s.prologueSuppliesCollected).filter((id) => PROLOGUE_SUPPLIES.includes(id))
  base.stats.vhsTapesInserted = cleanArray(s.vhsTapesInserted)
  base.stats.elevatorLockdownLifted = Boolean(s.elevatorLockdownLifted)
  base.stats.controllerUnlocked = Boolean(s.controllerUnlocked)
  base.stats.biomesVisited = cleanArray(s.biomesVisited)
  base.stats.dimensionsVisited = cleanArray(s.dimensionsVisited)
  base.stats.featuresDiscovered = cleanArray(s.featuresDiscovered)
  base.stats.sysLogsUnlocked = cleanArray(s.sysLogsUnlocked)
  if (s.counters && typeof s.counters === 'object') {
    for (const [k, v] of Object.entries(s.counters)) {
      const n = Math.floor(Number(v) || 0)
      if (k && n > 0) base.stats.counters[k] = n
    }
  }
  base.stats.arcadeHighScores = normalizeArcadeHighScores(s.arcadeHighScores)
  return base
}

function normalizeDimAlias(dim) {
  if (!dim) return ''
  const s = String(dim).toLowerCase()
  return s === 'backrooms' ? 'main' : s
}

function getTriggerCounterKey(trigger) {
  if (!trigger || !trigger.type) return ''
  const target = trigger.targetId ? String(trigger.targetId) : '*'
  return `${trigger.type}:${target}`
}

class AchievementManager {
  constructor() {
    this.definitions = []
    this.defById = new Map()
    this.progress = createDefaultProgress()
    this._defsMtime = -1
    this._lastDefsCheckMs = 0
    this.earningDisabled = false
    this.loadDefinitions()
    this.loadProgress()
  }

  setEarningDisabled(disabled) {
    this.earningDisabled = Boolean(disabled)
  }

  isEarningDisabled() {
    return Boolean(this.earningDisabled)
  }

  getUnlockableSysLogIds() {
    return getSysLogsCatalog().unlockableLogIds
  }

  loadDefinitions() {
    try {
      if (fs.existsSync(DEFINITIONS_PATH)) {
        const stat = fs.statSync(DEFINITIONS_PATH)
        this._defsMtime = stat.mtimeMs
        this._lastDefsCheckMs = performance.now()
        const parsed = JSON.parse(fs.readFileSync(DEFINITIONS_PATH, 'utf8'))
        if (Array.isArray(parsed)) {
          this.definitions = parsed.filter((d) => d && typeof d.id === 'string')
          this.defById = new Map(this.definitions.map((d) => [d.id, d]))
          return
        }
      }
    } catch {
      // Keep fallback empty list on parse error
    }
    this.definitions = []
    this.defById = new Map()
  }

  ensureFreshDefinitions() {
    const now = performance.now()
    if (now - this._lastDefsCheckMs < 2000) return
    this._lastDefsCheckMs = now
    try {
      if (fs.existsSync(DEFINITIONS_PATH)) {
        const stat = fs.statSync(DEFINITIONS_PATH)
        if (stat.mtimeMs !== this._defsMtime) {
          this.loadDefinitions()
        }
      }
    } catch {
      // Ignore stat error
    }
  }

  loadProgress() {
    try {
      if (!fs.existsSync(PROGRESS_PATH)) {
        this.progress = createDefaultProgress()
        this.saveProgress()
        return this.progress
      }
      const parsed = JSON.parse(fs.readFileSync(PROGRESS_PATH, 'utf8'))
      this.progress = clampProgress(parsed)
      return this.progress
    } catch {
      this.progress = createDefaultProgress()
      return this.progress
    }
  }

  saveProgress() {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
      fs.writeFileSync(PROGRESS_PATH, JSON.stringify(this.progress, null, 2), 'utf8')
      return true
    } catch {
      return false
    }
  }

  isUnlocked(id) {
    return Boolean(id && this.progress.unlockedAchievements[id])
  }

  localizeDefinition(def) {
    if (!def) return null
    const rawCat = String(def.category || 'GENERAL')
    const catKey = rawCat.replace(/\s+/g, '_').toUpperCase()
    return {
      ...def,
      title: t(`achievement.${def.id}.title`, null, def.title),
      desc: t(`achievement.${def.id}.desc`, null, def.desc),
      category: t(`achievement.category.${catKey}`, null, rawCat),
    }
  }

  unlock(id) {
    if (this.earningDisabled) return null
    this.ensureFreshDefinitions()
    if (!id || this.isUnlocked(id)) return null
    const def = this.defById.get(id)
    if (!def) return null
    this.progress.unlockedAchievements[id] = {
      unlockedAt: new Date().toISOString(),
    }
    this.saveProgress()
    return this.localizeDefinition(def)
  }

  _addStatItem(arrKey, value) {
    if (this.earningDisabled) return false
    if (!value || typeof value !== 'string') return false
    const arr = this.progress.stats[arrKey]
    if (!Array.isArray(arr) || arr.includes(value)) return false
    arr.push(value)
    return true
  }

  _bumpCounter(key, amount = 1) {
    if (this.earningDisabled) return 0
    if (!key) return 0
    if (!this.progress.stats.counters || typeof this.progress.stats.counters !== 'object') {
      this.progress.stats.counters = {}
    }
    const prev = Math.floor(Number(this.progress.stats.counters[key]) || 0)
    const next = prev + Math.max(1, Math.floor(Number(amount) || 1))
    this.progress.stats.counters[key] = next
    return next
  }

  evaluateCustomTriggers(triggerType, payload = {}) {
    if (this.earningDisabled) return []
    this.ensureFreshDefinitions()
    const newlyUnlocked = []
    let counterChanged = false

    const targetId = payload.targetId ? String(payload.targetId) : ''
    const amount = Math.max(1, Math.floor(Number(payload.amount) || 1))
    const payloadDim = normalizeDimAlias(payload.dimension)

    // Pre-increment matching counters for countable trigger types before looping
    const countableTypes = new Set(['item', 'craft', 'break_block', 'place_block', 'kill_mob', 'event'])
    if (countableTypes.has(triggerType)) {
      const hasAnyWildcard = this.definitions.some(
        (d) => !this.isUnlocked(d.id) && d.trigger?.type === triggerType && !d.trigger?.targetId
      )
      const hasSpecific =
        targetId &&
        this.definitions.some(
          (d) => !this.isUnlocked(d.id) && d.trigger?.type === triggerType && d.trigger?.targetId === targetId
        )
      if (hasAnyWildcard) {
        this._bumpCounter(`${triggerType}:*`, amount)
        counterChanged = true
      }
      if (hasSpecific) {
        this._bumpCounter(`${triggerType}:${targetId}`, amount)
        counterChanged = true
      }
    }

    for (const def of this.definitions) {
      if (this.isUnlocked(def.id)) continue
      const trig = def.trigger
      if (!trig || typeof trig !== 'object' || trig.type === 'manual' || trig.type === 'builtin') continue
      if (trig.type !== triggerType) continue

      if (trig.dimension && payloadDim && normalizeDimAlias(trig.dimension) !== payloadDim) {
        continue
      }

      const reqCount = Math.max(1, Math.floor(Number(trig.count ?? def.target) || 1))
      const trigTarget = trig.targetId ? String(trig.targetId) : ''

      if (triggerType === 'biome') {
        if (trigTarget && trigTarget !== targetId) continue
        if (this.progress.stats.biomesVisited.length >= reqCount) {
          const a = this.unlock(def.id)
          if (a) newlyUnlocked.push(a)
        }
      } else if (triggerType === 'dimension') {
        if (trigTarget && normalizeDimAlias(trigTarget) !== normalizeDimAlias(targetId)) continue
        if (this.progress.stats.dimensionsVisited.length >= reqCount) {
          const a = this.unlock(def.id)
          if (a) newlyUnlocked.push(a)
        }
      } else if (triggerType === 'feature') {
        if (trigTarget && trigTarget !== targetId) continue
        if (trig.biome && payload.biome && trig.biome !== payload.biome) continue
        if (this.progress.stats.featuresDiscovered.length >= reqCount) {
          const a = this.unlock(def.id)
          if (a) newlyUnlocked.push(a)
        }
      } else if (triggerType === 'sys_log') {
        if (trigTarget && (!Array.isArray(payload.logIds) || !payload.logIds.includes(trigTarget))) continue
        if (!trigTarget && this.progress.stats.sysLogsUnlocked.length < reqCount) continue
        const a = this.unlock(def.id)
        if (a) newlyUnlocked.push(a)
      } else if (countableTypes.has(triggerType)) {
        if (trigTarget && trigTarget !== targetId) continue
        const key = getTriggerCounterKey(trig)
        const cur = Math.floor(Number(this.progress.stats.counters?.[key]) || 0)
        if (cur >= reqCount) {
          const a = this.unlock(def.id)
          if (a) newlyUnlocked.push(a)
        }
      }
    }

    if (counterChanged && newlyUnlocked.length === 0) {
      this.saveProgress()
    }
    return newlyUnlocked
  }

  recordAdminPerks(perkIds) {
    const newlyUnlocked = []
    let changed = false
    if (Array.isArray(perkIds)) {
      for (const pid of perkIds) {
        if (this._addStatItem('adminPerksUnlocked', pid)) changed = true
      }
    }
    const count = this.progress.stats.adminPerksUnlocked.length
    if (count >= 1) {
      const a = this.unlock('first_admin_mod')
      if (a) newlyUnlocked.push(a)
    }
    if (count >= 6) {
      const a = this.unlock('admin_mods_master')
      if (a) newlyUnlocked.push(a)
    }
    if (changed && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordFloppyDiskInserted(diskId) {
    const newlyUnlocked = []
    const changed = this._addStatItem('floppyDisksInserted', diskId)
    if (this.progress.stats.floppyDisksInserted.length >= 4 || this.progress.stats.elevatorLockdownLifted) {
      this.progress.stats.elevatorLockdownLifted = true
      const a = this.unlock('elevator_unlocked')
      if (a) newlyUnlocked.push(a)
    }
    if (changed && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordElevatorLockdownLifted() {
    if (this.earningDisabled) return []
    const newlyUnlocked = []
    const was = this.progress.stats.elevatorLockdownLifted
    this.progress.stats.elevatorLockdownLifted = true
    if (!Array.isArray(this.progress.stats.floppyDisksInserted)) {
      this.progress.stats.floppyDisksInserted = []
    }
    for (let i = 0; i < 4; i++) this._addStatItem('floppyDisksInserted', `disk_${i}`)
    const a = this.unlock('elevator_unlocked')
    if (a) newlyUnlocked.push(a)
    if (!was && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordControllerUnlocked() {
    if (this.earningDisabled) return []
    const newlyUnlocked = []
    const was = this.progress.stats.controllerUnlocked
    this.progress.stats.controllerUnlocked = true
    const a = this.unlock('controller_unlocked')
    if (a) newlyUnlocked.push(a)
    if (!was && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordBiomeVisited(biomeId, dimension = '') {
    const newlyUnlocked = []
    const changed = this._addStatItem('biomesVisited', biomeId)
    const visitedSet = new Set(this.progress.stats.biomesVisited)
    const allMainVisited = MAIN_BIOMES.every((b) => visitedSet.has(b))
    if (allMainVisited) {
      const a = this.unlock('world_explorer')
      if (a) newlyUnlocked.push(a)
    }
    const custom = this.evaluateCustomTriggers('biome', { targetId: biomeId, dimension })
    newlyUnlocked.push(...custom)
    if (changed && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordDimensionVisited(dimension) {
    if (!dimension) return []
    const normDim = normalizeDimAlias(dimension)
    const changed = this._addStatItem('dimensionsVisited', normDim)
    const custom = this.evaluateCustomTriggers('dimension', { targetId: normDim, dimension: normDim })
    if (changed && custom.length === 0) this.saveProgress()
    return custom
  }

  recordFeatureDiscovered(biomeId, featureId, dimension = '') {
    if (!featureId) return []
    const newlyUnlocked = []
    const key = biomeId ? `${biomeId}:${featureId}` : featureId
    const changed = this._addStatItem('featuresDiscovered', key)
    if (featureId === 'forest_outpost') {
      const a = this.unlock('camp_guest')
      if (a) newlyUnlocked.push(a)
    }
    const custom = this.evaluateCustomTriggers('feature', {
      targetId: featureId,
      biome: biomeId,
      dimension,
    })
    newlyUnlocked.push(...custom)
    if (changed && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordSysLogsUnlocked(logIds, totalUnlockableOrIds = 0) {
    const newlyUnlocked = []
    let changed = false
    const catalogIds = this.getUnlockableSysLogIds()
    const validIds = Array.isArray(totalUnlockableOrIds)
      ? totalUnlockableOrIds.filter((id) => typeof id === 'string' && id.length > 0)
      : catalogIds
    const validSet = validIds.length > 0 ? new Set(validIds) : null

    if (Array.isArray(logIds)) {
      for (const lid of logIds) {
        if (validSet && !validSet.has(lid)) continue
        if (this._addStatItem('sysLogsUnlocked', lid)) changed = true
      }
    }

    const unlockedSet = new Set(this.progress.stats.sysLogsUnlocked)
    const allLogsUnlocked = validIds.length > 0
      ? validIds.every((id) => unlockedSet.has(id))
      : (typeof totalUnlockableOrIds === 'number' &&
          totalUnlockableOrIds > 0 &&
          this.progress.stats.sysLogsUnlocked.length >= totalUnlockableOrIds)

    if (allLogsUnlocked) {
      const a = this.unlock('sys_logs_master')
      if (a) newlyUnlocked.push(a)
    }
    const custom = this.evaluateCustomTriggers('sys_log', { logIds: Array.isArray(logIds) ? logIds : [] })
    newlyUnlocked.push(...custom)
    if (changed && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordJournalRead() {
    const a = this.unlock('first_journal')
    return a ? [a] : []
  }

  recordPowerBoxSolved() {
    const a = this.unlock('wire_technician')
    return a ? [a] : []
  }

  recordSafeCracked() {
    const a = this.unlock('safe_cracker')
    return a ? [a] : []
  }

  recordVendingPurchase() {
    const a = this.unlock('vending_customer')
    return a ? [a] : []
  }

  recordCourierDelivery() {
    const a = this.unlock('courier_delivery')
    return a ? [a] : []
  }

  recordHostileDefeated(mobId = '') {
    const newlyUnlocked = []
    const a = this.unlock('mob_slayer')
    if (a) newlyUnlocked.push(a)
    newlyUnlocked.push(...this.evaluateCustomTriggers('kill_mob', { targetId: mobId }))
    return newlyUnlocked
  }

  recordItemAcquired(itemId, count = 1) {
    if (!itemId) return []
    return this.evaluateCustomTriggers('item', { targetId: itemId, amount: count })
  }

  recordItemCrafted(itemId, count = 1) {
    if (!itemId) return []
    return this.evaluateCustomTriggers('craft', { targetId: itemId, amount: count })
  }

  recordBlockBroken(blockId) {
    if (!blockId) return []
    return this.evaluateCustomTriggers('break_block', { targetId: blockId, amount: 1 })
  }

  recordBlockPlaced(blockId) {
    if (!blockId) return []
    return this.evaluateCustomTriggers('place_block', { targetId: blockId, amount: 1 })
  }

  recordCustomEventTriggered(eventId, dimension = '') {
    if (!eventId) return []
    return this.evaluateCustomTriggers('event', { targetId: eventId, dimension, amount: 1 })
  }

  recordPartyDisguise() {
    const a = this.unlock('party_disguise')
    return a ? [a] : []
  }

  recordBedRespawnSet() {
    const a = this.unlock('bed_respawn')
    return a ? [a] : []
  }

  recordDreamEntered() {
    const a = this.unlock('dream_entered')
    return a ? [a] : []
  }

  recordDreamAwakened() {
    const a = this.unlock('dream_awakened')
    return a ? [a] : []
  }

  recordPowerRestored() {
    const a = this.unlock('power_restored')
    return a ? [a] : []
  }

  recordArcadeTopScore() {
    const a = this.unlock('arcade_champion')
    return a ? [a] : []
  }

  recordVhsTapeInserted(tapeKey) {
    const newlyUnlocked = []
    if (!Array.isArray(this.progress.stats.vhsTapesInserted)) {
      this.progress.stats.vhsTapesInserted = []
    }
    const changed = this._addStatItem('vhsTapesInserted', tapeKey)
    if (this.progress.stats.vhsTapesInserted.length >= 8) {
      const a = this.unlock('security_breach')
      if (a) newlyUnlocked.push(a)
    }
    if (changed && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordSecurityActivated() {
    if (this.earningDisabled) return []
    const newlyUnlocked = []
    if (!Array.isArray(this.progress.stats.vhsTapesInserted)) {
      this.progress.stats.vhsTapesInserted = []
    }
    for (let i = 0; i < 8; i++) this._addStatItem('vhsTapesInserted', `tape_${i}`)
    const a = this.unlock('security_breach')
    if (a) newlyUnlocked.push(a)
    else this.saveProgress()
    return newlyUnlocked
  }

  recordRunEscaped() {
    const a = this.unlock('run_escaped')
    return a ? [a] : []
  }

  recordPrologueCompleted() {
    const a = this.unlock('prologue_completed')
    return a ? [a] : []
  }

  recordPrologueSupplies(itemIds) {
    if (this.earningDisabled) return []
    const newlyUnlocked = []
    if (!Array.isArray(this.progress.stats.prologueSuppliesCollected)) {
      this.progress.stats.prologueSuppliesCollected = []
    }
    let changed = false
    const seen = new Set()
    if (Array.isArray(itemIds)) {
      for (const rawId of itemIds) {
        if (!PROLOGUE_SUPPLIES.includes(rawId)) continue
        seen.add(rawId)
        if (this._addStatItem('prologueSuppliesCollected', rawId)) changed = true
      }
    }
    if (PROLOGUE_SUPPLIES.every((id) => seen.has(id))) {
      const a = this.unlock('prologue_supplies')
      if (a) newlyUnlocked.push(a)
    }
    if (changed && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordDiskDecrypted(diskId) {
    if (this.earningDisabled) return []
    const id = Math.floor(Number(diskId))
    if (!Number.isFinite(id) || id < 0 || id >= 4) return []
    const newlyUnlocked = []
    if (!Array.isArray(this.progress.stats.decryptedDisks)) {
      this.progress.stats.decryptedDisks = []
    }
    const changed = this._addStatItem('decryptedDisks', `disk_${id}`)
    if (this.progress.stats.decryptedDisks.length >= 4) {
      const a = this.unlock('floppies_decrypted')
      if (a) newlyUnlocked.push(a)
    }
    if (changed && newlyUnlocked.length === 0) this.saveProgress()
    return newlyUnlocked
  }

  recordDecoyLured() {
    const a = this.unlock('decoy_lured')
    return a ? [a] : []
  }

  getArcadeHighScores(gameId = null) {
    if (!this.progress.stats.arcadeHighScores) {
      this.progress.stats.arcadeHighScores = createDefaultArcadeHighScores()
    }
    if (gameId) {
      return this.progress.stats.arcadeHighScores[gameId] || []
    }
    return this.progress.stats.arcadeHighScores
  }

  qualifiesArcadeScore(gameId, score) {
    const cleanScore = Math.floor(Number(score) || 0)
    if (cleanScore <= 0 || !ARCADE_GAME_BY_ID.has(gameId)) return false
    const list = this.getArcadeHighScores(gameId)
    if (list.length < 5) return true
    return cleanScore > (list[list.length - 1]?.score || 0)
  }

  submitArcadeScore(gameId, initials, score) {
    const cleanScore = Math.max(0, Math.floor(Number(score) || 0))
    const all = this.getArcadeHighScores()
    if (!ARCADE_GAME_BY_ID.has(gameId) || cleanScore <= 0) {
      return { scores: all[gameId] || [], rank: -1, isNewTop: false, unlockedAchievements: [] }
    }
    const cleanInit = sanitizeInitials(initials || 'AAA')
    const current = Array.isArray(all[gameId]) ? [...all[gameId]] : []
    const prevTop = current[0]?.score || 0
    const entry = { initials: cleanInit, score: cleanScore }
    current.push(entry)
    current.sort((a, b) => b.score - a.score)
    const trimmed = current.slice(0, 5)
    all[gameId] = trimmed
    const rankIdx = trimmed.indexOf(entry)
    const rank = rankIdx >= 0 ? rankIdx + 1 : -1
    const isNewTop = rank === 1 && cleanScore >= prevTop
    let unlockedAchievements = []
    if (rank === 1) {
      unlockedAchievements = this.recordArcadeTopScore()
    }
    this.saveProgress()
    return { scores: trimmed, rank, isNewTop, unlockedAchievements }
  }

  mergeArcadeHighScores(remoteScores) {
    if (!remoteScores || typeof remoteScores !== 'object') return false
    const all = this.getArcadeHighScores()
    let changed = false
    for (const [gameId, entries] of Object.entries(remoteScores)) {
      if (!ARCADE_GAME_BY_ID.has(gameId) || !Array.isArray(entries)) continue
      const combined = [...(all[gameId] || [])]
      for (const e of entries) {
        if (!e || typeof e !== 'object') continue
        const s = Math.max(0, Math.floor(Number(e.score) || 0))
        if (s <= 0) continue
        const init = sanitizeInitials(e.initials || 'AAA')
        if (!combined.some((cur) => cur.initials === init && cur.score === s)) {
          combined.push({ initials: init, score: s })
          changed = true
        }
      }
      if (changed) {
        combined.sort((a, b) => b.score - a.score)
        all[gameId] = combined.slice(0, 5)
      }
    }
    if (changed) this.saveProgress()
    return changed
  }

  getSummary() {
    const totalCount = this.definitions.length
    let unlockedCount = 0
    for (let i = 0; i < totalCount; i++) {
      if (this.isUnlocked(this.definitions[i].id)) unlockedCount++
    }
    return { unlockedCount, totalCount }
  }

  getProgressInfo(def, totalUnlockableLogs = 0) {
    const unlocked = this.isUnlocked(def.id)
    const s = this.progress.stats
    if (def.progressKey === 'adminPerks') {
      const cur = unlocked ? (def.target ?? 6) : Math.min(def.target ?? 6, s.adminPerksUnlocked.length)
      const max = def.target ?? 6
      return { cur, max, label: `${cur}/${max}` }
    }
    if (def.progressKey === 'floppyDisks') {
      const cur = unlocked ? (def.target ?? 4) : Math.min(def.target ?? 4, s.floppyDisksInserted.length)
      const max = def.target ?? 4
      return { cur, max, label: `${cur}/${max}` }
    }
    if (def.progressKey === 'decryptedDisks') {
      const arr = Array.isArray(s.decryptedDisks) ? s.decryptedDisks : []
      const cur = unlocked ? (def.target ?? 4) : Math.min(def.target ?? 4, arr.length)
      const max = def.target ?? 4
      return { cur, max, label: `${cur}/${max}` }
    }
    if (def.progressKey === 'prologueSupplies') {
      const arr = Array.isArray(s.prologueSuppliesCollected) ? s.prologueSuppliesCollected : []
      const cur = unlocked ? (def.target ?? PROLOGUE_SUPPLIES.length) : Math.min(def.target ?? PROLOGUE_SUPPLIES.length, arr.length)
      const max = def.target ?? PROLOGUE_SUPPLIES.length
      return { cur, max, label: `${cur}/${max}` }
    }
    if (def.progressKey === 'vhsTapes') {
      const arr = Array.isArray(s.vhsTapesInserted) ? s.vhsTapesInserted : []
      const cur = unlocked ? (def.target ?? 8) : Math.min(def.target ?? 8, arr.length)
      const max = def.target ?? 8
      return { cur, max, label: `${cur}/${max}` }
    }
    if (def.progressKey === 'biomesVisited') {
      const visitedSet = new Set(s.biomesVisited)
      const mainCount = MAIN_BIOMES.filter((b) => visitedSet.has(b)).length
      const max = def.target ?? MAIN_BIOMES.length
      const cur = unlocked ? max : Math.min(max, mainCount)
      return { cur, max, label: `${cur}/${max}` }
    }
    if (def.progressKey === 'sysLogsUnlocked') {
      const catalogIds = this.getUnlockableSysLogIds()
      const unlockedSet = new Set(s.sysLogsUnlocked)
      if (catalogIds.length > 0) {
        const max = Math.max(catalogIds.length, Number(totalUnlockableLogs) || 0)
        const validCount = catalogIds.filter((id) => unlockedSet.has(id)).length
        const cur = unlocked ? max : Math.min(max, validCount)
        return { cur, max, label: `${cur}/${max}` }
      }
      const max = Math.max(1, totalUnlockableLogs || s.sysLogsUnlocked.length)
      const cur = unlocked ? max : Math.min(max, s.sysLogsUnlocked.length)
      return { cur, max, label: `${cur}/${max}` }
    }
    const trig = def.trigger
    if (trig && typeof trig === 'object') {
      const max = Math.max(1, Math.floor(Number(trig.count ?? def.target) || 1))
      if (max > 1) {
        let cur = 0
        if (trig.type === 'biome' && !trig.targetId) cur = s.biomesVisited.length
        else if (trig.type === 'dimension' && !trig.targetId) cur = s.dimensionsVisited?.length || 0
        else if (trig.type === 'feature' && !trig.targetId) cur = s.featuresDiscovered.length
        else if (trig.type === 'sys_log' && !trig.targetId) cur = s.sysLogsUnlocked.length
        else cur = Math.floor(Number(s.counters?.[getTriggerCounterKey(trig)]) || 0)
        const clamped = unlocked ? max : Math.min(max, cur)
        return { cur: clamped, max, label: `${clamped}/${max}` }
      }
    }
    return null
  }

  getAllWithStatus(totalUnlockableLogs = 0) {
    this.ensureFreshDefinitions()
    return this.definitions.map((def) => {
      const loc = this.localizeDefinition(def)
      const entry = this.progress.unlockedAchievements[def.id] || null
      const progress = this.getProgressInfo(def, totalUnlockableLogs)
      return {
        ...loc,
        unlocked: Boolean(entry),
        unlockedAt: entry?.unlockedAt || null,
        progress,
      }
    })
  }

  isPrologueCompleted() {
    return Boolean(this.progress?.prologueCompleted)
  }

  markPrologueCompleted() {
    if (this.progress?.prologueCompleted) return false
    this.progress.prologueCompleted = true
    this.saveProgress()
    return true
  }
}

export const Achievements = new AchievementManager()
export { AchievementManager, MAIN_BIOMES, PROLOGUE_SUPPLIES }
