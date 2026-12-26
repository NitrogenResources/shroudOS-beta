import { vec3 } from 'gl-matrix'
import { Registry } from './registry.js'
import { StatusEffectManager } from './effects.js'
import { ModAPI } from './mod_api.js'
import { CHUNK_HEIGHT } from './world.js'
import { chunkKeyInt, distSqXZ } from './utils.js'

export const MAX_WAYPOINTS_PER_DIM = 3
export const MAX_WAYPOINTS = 15

export function sanitizeWaypointName(name, fallback = 'WAYPOINT') {
  const clean = String(name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9 _-]/g, '')
    .trim()
    .slice(0, 14)
  return clean || fallback
}

function worldBoxMaxTop(world, minX, minY, minZ, maxX, maxY, maxZ) {
  if (!world) return -Infinity
  const ix0 = Math.floor(minX)
  const ix1 = Math.floor(maxX)
  const iy0 = Math.floor(minY)
  const iy1 = Math.floor(maxY)
  const iz0 = Math.floor(minZ)
  const iz1 = Math.floor(maxZ)

  let top = -Infinity
  for (let y = iy0; y <= iy1; y++) {
    for (let z = iz0; z <= iz1; z++) {
      for (let x = ix0; x <= ix1; x++) {
        const boxes = world.getCollisionBoxes(x, y, z)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          if (
            minX < x + b[3] && maxX > x + b[0] &&
            minY < y + b[4] && maxY > y + b[1] &&
            minZ < z + b[5] && maxZ > z + b[2]
          ) {
            const boxTop = y + b[4]
            if (boxTop > top) top = boxTop
          }
        }
      }
    }
  }
  return top
}

let _depenCandBuf = new Float64Array(192 * 3)

export function worldCollidesAt(world, px, py, pz, hw, h, topEps = 0.001) {
  if (!world) return false
  const pMinX = px - hw
  const pMaxX = px + hw
  const pMinY = py
  const pMaxY = py + h
  const pMinZ = pz - hw
  const pMaxZ = pz + hw

  const minX = Math.floor(pMinX)
  const maxX = Math.floor(pMaxX)
  const minY = Math.floor(pMinY)
  const maxY = Math.floor(pMaxY - topEps)
  const minZ = Math.floor(pMinZ)
  const maxZ = Math.floor(pMaxZ)

  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const boxes = world.getCollisionBoxes(x, y, z)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          if (
            pMinX < x + b[3] && pMaxX > x + b[0] &&
            pMinY < y + b[4] && pMaxY > y + b[1] &&
            pMinZ < z + b[5] && pMaxZ > z + b[2]
          ) {
            return true
          }
        }
      }
    }
  }
  return false
}

export function worldGroundHeightAt(world, px, py, pz, hw, h, maxTop = Infinity, topEps = 0.001) {
  if (!world) return -Infinity
  const pMinX = px - hw
  const pMaxX = px + hw
  const pMaxY = py + h
  const pMinZ = pz - hw
  const pMaxZ = pz + hw
  const minY = Math.floor(py)
  const maxY = maxTop < Infinity ? Math.floor(Math.max(pMaxY - topEps, maxTop)) : Math.floor(pMaxY - topEps)
  const minX = Math.floor(pMinX)
  const maxX = Math.floor(pMaxX)
  const minZ = Math.floor(pMinZ)
  const maxZ = Math.floor(pMaxZ)

  let top = -Infinity
  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const boxes = world.getCollisionBoxes(x, y, z)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          const boxTop = y + b[4]
          if (
            pMinX < x + b[3] && pMaxX > x + b[0] &&
            pMinZ < z + b[5] && pMaxZ > z + b[2] &&
            py < boxTop && pMaxY > y + b[1] &&
            boxTop <= maxTop + 0.01
          ) {
            if (boxTop > top) top = boxTop
          }
        }
      }
    }
  }
  return top
}

export function worldOverlapDepth(world, px, py, pz, hw, h, topEps = 0.001) {
  if (!world) return 0
  const pMinX = px - hw
  const pMaxX = px + hw
  const pMinY = py
  const pMaxY = py + h
  const pMinZ = pz - hw
  const pMaxZ = pz + hw
  const minX = Math.floor(pMinX)
  const maxX = Math.floor(pMaxX)
  const minY = Math.floor(pMinY)
  const maxY = Math.floor(pMaxY - topEps)
  const minZ = Math.floor(pMinZ)
  const maxZ = Math.floor(pMaxZ)

  let totalDepth = 0
  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const boxes = world.getCollisionBoxes(x, y, z)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          const ox = Math.min(pMaxX, x + b[3]) - Math.max(pMinX, x + b[0])
          if (ox <= 0) continue
          const oy = Math.min(pMaxY, y + b[4]) - Math.max(pMinY, y + b[1])
          if (oy <= 0) continue
          const oz = Math.min(pMaxZ, z + b[5]) - Math.max(pMinZ, z + b[2])
          if (oz <= 0) continue
          totalDepth += Math.min(ox, oy, oz)
        }
      }
    }
  }
  return totalDepth
}

// Returns bitmask: bit 1 = moved, bit 2 = landed vertically (velocity[1] zeroed if vel provided)
export function worldDepenetrateBox(world, pos, vel, hw, h, opts = null) {
  if (!world || !pos) return 0
  let px = pos[0]
  let py = pos[1]
  let pz = pos[2]
  const topEps = opts?.topEps ?? 0.001
  if (!worldCollidesAt(world, px, py, pz, hw, h, topEps)) return 0

  const maxIter = opts?.maxIter ?? 4
  const eps = opts?.eps ?? 0.002
  const dySmallThresh = opts?.dySmallThresh ?? 0.45
  const dyHighThresh = opts?.dyHighThresh ?? 0.65
  const dyHighWeight = opts?.dyHighWeight ?? 4.5
  const maxCost = opts?.maxCost ?? 1.85
  const allowPartial = opts?.allowPartial !== false

  let flags = 0
  for (let iter = 0; iter < maxIter; iter++) {
    const pMinX = px - hw
    const pMaxX = px + hw
    const pMinY = py
    const pMaxY = py + h
    const pMinZ = pz - hw
    const pMaxZ = pz + hw
    const minX = Math.floor(pMinX)
    const maxX = Math.floor(pMaxX)
    const minY = Math.floor(pMinY)
    const maxY = Math.floor(pMaxY - topEps)
    const minZ = Math.floor(pMinZ)
    const maxZ = Math.floor(pMaxZ)

    let candFloats = 0
    let curPen = 0
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const boxes = world.getCollisionBoxes(x, y, z)
          for (let i = 0; i < boxes.length; i++) {
            const b = boxes[i]
            const bMinX = x + b[0]
            const bMaxX = x + b[3]
            const bMinY = y + b[1]
            const bMaxY = y + b[4]
            const bMinZ = z + b[2]
            const bMaxZ = z + b[5]
            const ox = Math.min(pMaxX, bMaxX) - Math.max(pMinX, bMinX)
            if (ox <= 0) continue
            const oy = Math.min(pMaxY, bMaxY) - Math.max(pMinY, bMinY)
            if (oy <= 0) continue
            const oz = Math.min(pMaxZ, bMaxZ) - Math.max(pMinZ, bMinZ)
            if (oz <= 0) continue
            curPen += Math.min(ox, oy, oz)

            if (candFloats + 18 > _depenCandBuf.length) {
              const next = new Float64Array(_depenCandBuf.length * 2)
              next.set(_depenCandBuf)
              _depenCandBuf = next
            }
            const buf = _depenCandBuf
            buf[candFloats] = bMinX - hw - eps; buf[candFloats + 1] = py; buf[candFloats + 2] = pz
            buf[candFloats + 3] = bMaxX + hw + eps; buf[candFloats + 4] = py; buf[candFloats + 5] = pz
            buf[candFloats + 6] = px; buf[candFloats + 7] = py; buf[candFloats + 8] = bMinZ - hw - eps
            buf[candFloats + 9] = px; buf[candFloats + 10] = py; buf[candFloats + 11] = bMaxZ + hw + eps
            buf[candFloats + 12] = px; buf[candFloats + 13] = bMaxY + eps; buf[candFloats + 14] = pz
            buf[candFloats + 15] = px; buf[candFloats + 16] = bMinY - h - eps; buf[candFloats + 17] = pz
            candFloats += 18
          }
        }
      }
    }

    if (candFloats === 0) break

    let hasBestFree = false
    let bestFreeX = 0, bestFreeY = 0, bestFreeZ = 0
    let bestFreeCost = Infinity
    let hasBestPartial = false
    let bestPartX = 0, bestPartY = 0, bestPartZ = 0
    let bestPartialScore = Infinity

    for (let i = 0; i < candFloats; i += 3) {
      const cx = _depenCandBuf[i]
      const cy = _depenCandBuf[i + 1]
      const cz = _depenCandBuf[i + 2]
      const dy = cy - py
      let dyWeight = 1.15
      if (dy > 0) {
        dyWeight = dy <= dySmallThresh ? 0.72 : (dy > dyHighThresh ? dyHighWeight : 1.15)
      } else if (dy < 0) {
        dyWeight = 2.2
      }
      const cost = Math.hypot(cx - px, cz - pz) + Math.abs(dy) * dyWeight
      if (cost > maxCost) continue

      if (!worldCollidesAt(world, cx, cy, cz, hw, h, topEps)) {
        if (cost < bestFreeCost) {
          hasBestFree = true
          bestFreeCost = cost
          bestFreeX = cx
          bestFreeY = cy
          bestFreeZ = cz
        }
      } else if (allowPartial) {
        const remPen = worldOverlapDepth(world, cx, cy, cz, hw, h, topEps)
        if (remPen < curPen - 1e-4) {
          const score = remPen * 6.0 + cost
          if (score < bestPartialScore) {
            hasBestPartial = true
            bestPartialScore = score
            bestPartX = cx
            bestPartY = cy
            bestPartZ = cz
          }
        }
      }
    }

    if (!hasBestFree && !hasBestPartial) break
    const prevPy = py
    if (hasBestFree) {
      px = bestFreeX; py = bestFreeY; pz = bestFreeZ
    } else {
      px = bestPartX; py = bestPartY; pz = bestPartZ
    }
    flags |= 1
    if (vel && py > prevPy && vel[1] < 0 && !worldCollidesAt(world, px, py, pz, hw, h, topEps)) {
      flags |= 2
      vel[1] = 0
    }
    if (hasBestFree) break
  }

  if (flags & 1) {
    pos[0] = px
    pos[1] = py
    pos[2] = pz
  }
  return flags
}

export function worldStepUpHeight(world, nx, py, pz, hw, h, maxStep = Infinity, topEps = 0.001) {
  if (!world) return null
  const pMinX = nx - hw
  const pMaxX = nx + hw
  const pMaxY = py + h
  const pMinZ = pz - hw
  const pMaxZ = pz + hw

  const minX = Math.floor(pMinX)
  const maxX = Math.floor(pMaxX)
  const minY = Math.floor(py)
  const maxY = Math.floor(pMaxY - topEps)
  const minZ = Math.floor(pMinZ)
  const maxZ = Math.floor(pMaxZ)

  let top = -Infinity
  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const boxes = world.getCollisionBoxes(x, y, z)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          if (
            pMinX < x + b[3] && pMaxX > x + b[0] &&
            pMinZ < z + b[5] && pMaxZ > z + b[2] &&
            py < y + b[4] && pMaxY > y + b[1]
          ) {
            const boxTop = y + b[4]
            if (boxTop > top) top = boxTop
          }
        }
      }
    }
  }

  if (top === -Infinity || top - py > maxStep) return null
  if (worldCollidesAt(world, nx, top, pz, hw, h, topEps)) return null
  return top
}

export class PlayerPhysics {
  constructor(world, startX = 32, startY = 22, startZ = 32) {
    this.world = world
    this.position = vec3.fromValues(startX, startY, startZ)
    this.velocity = vec3.create()

    this.halfWidth = 0.3
    this.standHeight = 1.8
    this.sneakHeight = 1.5
    this.slideHeight = 1.0
    this.swimHeight = 0.8
    this.crawlHeight = 0.8
    this.height = this.standHeight
    this.standEyeHeight = 1.62
    this.sneakEyeHeight = 1.27
    this.slideEyeHeight = 0.78
    this.swimEyeHeight = 0.48
    this.crawlEyeHeight = 0.48
    this.chairEyeHeight = 1.36
    this.bedEyeHeight = 0.48
    this.bedEyeForwardOffset = 0.52
    this.bedLateralOffset = 0
    this.eyeHeight = this.standEyeHeight

    this.gravity = -28.0
    this.jumpForce = 9.2
    this.coyoteTime = 0.11
    this.walkSpeed = 5.5
    this.flySpeed = 12.0
    this.sprintMultiplier = 1.55

    this.groundAccel = 13.0
    this.groundFriction = 16.0
    this.airAccel = 3.0
    this.airDrag = 1.2

    this.stepHeight = 0.6
    this.stepOffset = 0

    this.onGround = false
    this.coyoteTimer = 0
    this.flyMode = false
    this.canFly = false
    this.isCreative = false
    this.isCrouched = false
    this.toggleSneakMode = true
    this.isSliding = false
    this.slideTimer = 0
    this.slideMaxDuration = 1.05
    this.slideCooldown = 0
    this.slideDir = [0, 0]
    this.slideSpeed = 0
    this.slideRoll = 0
    this.slideRollSign = -1
    this.slideSoundTimer = 0
    this.slideCoyoteTimer = 0
    this.slideQueued = false
    this.slideQueueGrace = 0
    this.sprintAirborne = false
    this.wasSprinting = false
    this.prevDescendPressed = false
    this.prevJumpPressed = false
    this.inWater = false
    this.wasInWater = false
    this.waterEntryGraceTimer = 0
    this.waterExitClimbTimer = 0
    this.waterSurfaceY = -Infinity
    this.standSubmergence = 0
    this.standEyeUnderwater = false
    this.isUnderwater = false
    this.submergedFluidId = null
    this.isSwimming = false
    this.isCrawling = false
    this.isFloating = false
    this.waterSubmergence = 0
    this.waterDepth = 0
    this.onLadder = false
    this.isClimbing = false
    this.ladderEngaged = false
    this.ladderFacingYaw = null
    this._ladderInfoScratch = { onLadder: false, facingYaw: null }
    this.isMantling = false
    this.mantleState = null
    this.mantleCooldown = 0
    this.mantleInputBuffer = 0
    this.mantleProgress = 0
    this.lastSolidJumpY = -Infinity
    this.lastSolidJumpX = 0
    this.lastSolidJumpZ = 0
    this.lyingInBed = null
    this.sittingInChair = null
    this.isConsuming = false
    this.consumeSpeedMultiplier = 0.36

    const modCfg = ModAPI.getPlayerConfig?.() || {}
    const defaultMaxHp = Number.isFinite(Number(modCfg.maxHealth)) && Number(modCfg.maxHealth) > 0
      ? Math.floor(Number(modCfg.maxHealth))
      : 20
    this.baseMaxHealth = defaultMaxHp
    this.maxHealth = defaultMaxHp
    this.health = defaultMaxHp
    this.maxStamina = 100
    this.stamina = 100
    this.maxRest = 100
    this.rest = 100
    this.maxOxygen = 15
    this.oxygen = 15
    this.drownTimer = 0
    this.sprintExhausted = false
    this.regenDelay = 0
    this.fallPeakY = startY
    this.hurtTimer = 0
    this.invulnTimer = 0
    this.heartbeatTimer = 0
    this.voidTimer = 0
    this.stepAccum = 0
    this.effects = new StatusEffectManager()
    this.unlockedPerks = new Set()
    this._unlockedPerksCache = null
    this.modData = {}

    // Per-player universal control panel progress, security panel VHS progress, last death, respawn bed, and personal teleporter waypoints
    this.invulnerable = false
    this.controlPanelDisks = 0
    this.controlPanelDiskMask = 0
    this.decryptedDiskMask = 0
    this.securityPanelTapes = 0
    this.securityPanelTapeMask = 0
    this.watchedTapeMask = 0
    this.securityActivated = false
    this.hardDriveObtained = false
    this.hardDriveInserted = false
    this.runCompleted = false
    this.lastDeath = null
    this.lastDamageWasVoid = false
    this.lastDamageWasDrowning = false
    this.hasEnteredDream = false
    this.hasObtainedBlackBlade = false
    this.respawnPoint = null
    this.waypoints = []
    this.linkedFollower = null
  }

  restoreRest(amount) {
    const add = Math.max(0, Number(amount) || 0)
    if (add <= 0) return 0
    const prev = Number.isFinite(this.rest) ? this.rest : this.maxRest
    this.rest = Math.min(this.maxRest, prev + add)
    return this.rest - prev
  }

  getStaminaRegenLimits() {
    const modCfg = ModAPI.getPlayerConfig?.() || {}
    if (this.isCreative || modCfg.disableStamina || modCfg.disableRest) {
      return { regenMult: 1.0, regenCap: this.maxStamina }
    }
    const curRest = Number.isFinite(this.rest) ? this.rest : this.maxRest
    if (curRest <= 0) {
      return { regenMult: 0, regenCap: 0 }
    }
    const regenMult = curRest >= 70
      ? 1.0
      : Math.max(0.15, 0.15 + 0.85 * (curRest / 70))
    const regenCap = curRest >= 50
      ? this.maxStamina
      : Math.max(0, Math.min(this.maxStamina, this.maxStamina * (curRest / 50)))
    return { regenMult, regenCap }
  }

  hasPerk(perkId) {
    return Boolean(perkId && this.unlockedPerks.has(perkId))
  }

  setUnlockedPerks(perks) {
    this.unlockedPerks.clear()
    this._unlockedPerksCache = null
    if (Array.isArray(perks)) {
      for (const p of perks) {
        if (typeof p === 'string' && p) this.unlockedPerks.add(p)
      }
    }
    const modCfg = ModAPI.getPlayerConfig?.() || {}
    const baseHp = Number.isFinite(Number(modCfg.maxHealth)) && Number(modCfg.maxHealth) > 0
      ? Math.floor(Number(modCfg.maxHealth))
      : 20
    this.baseMaxHealth = this.unlockedPerks.has('health_boost') ? baseHp + 10 : baseHp
    this.maxHealth = this.getEffectiveMaxHealth()
    if (this.health > this.maxHealth) this.health = this.maxHealth
  }

  getUnlockedPerks() {
    if (!this._unlockedPerksCache) {
      this._unlockedPerksCache = Array.from(this.unlockedPerks)
    }
    return this._unlockedPerksCache
  }

  unlockPerk(perkId) {
    if (!perkId || this.unlockedPerks.has(perkId)) return false
    this.unlockedPerks.add(perkId)
    this._unlockedPerksCache = null
    if (perkId === 'health_boost') {
      const modCfg = ModAPI.getPlayerConfig?.() || {}
      const baseHp = Number.isFinite(Number(modCfg.maxHealth)) && Number(modCfg.maxHealth) > 0
        ? Math.floor(Number(modCfg.maxHealth))
        : 20
      this.baseMaxHealth = baseHp + 10
      this.maxHealth = this.getEffectiveMaxHealth()
      this.health = Math.min(this.maxHealth, this.health + 10)
    }
    return true
  }

  setRespawnPoint(x, y, z, bedInfo, dimension = null) {
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y)) || !Number.isFinite(Number(z)) || !bedInfo) return false
    const primaryDim = Registry.getPrimaryDimensionId()
    const dim = dimension || this.world?.dimension || primaryDim
    this.respawnPoint = {
      x: Number(x),
      y: Number(y),
      z: Number(z),
      bedFootX: Math.floor(bedInfo.bx),
      bedBy: Math.floor(bedInfo.by),
      bedFootZ: Math.floor(bedInfo.bz),
      bedHeadX: Math.floor(bedInfo.headX),
      bedHeadZ: Math.floor(bedInfo.headZ),
      dimension: dim === 'substructure' ? 'substructure' : (Registry.allowsWaypoints(dim) ? (Registry.isPrimaryDimension(dim) ? primaryDim : dim) : primaryDim),
    }
    return true
  }

  clearRespawnPoint() {
    this.respawnPoint = null
  }

  exportRespawnPoint() {
    if (!this.respawnPoint) return null
    const rp = this.respawnPoint
    const primaryDim = Registry.getPrimaryDimensionId()
    return {
      x: Number(rp.x.toFixed(3)),
      y: Number(rp.y.toFixed(3)),
      z: Number(rp.z.toFixed(3)),
      bedFootX: rp.bedFootX,
      bedBy: rp.bedBy,
      bedFootZ: rp.bedFootZ,
      bedHeadX: rp.bedHeadX,
      bedHeadZ: rp.bedHeadZ,
      dimension: Registry.allowsWaypoints(rp.dimension) ? rp.dimension : primaryDim,
    }
  }

  importRespawnPoint(raw) {
    if (
      raw &&
      Number.isFinite(Number(raw.x)) &&
      Number.isFinite(Number(raw.y)) &&
      Number.isFinite(Number(raw.z)) &&
      Number.isFinite(Number(raw.bedFootX)) &&
      Number.isFinite(Number(raw.bedBy)) &&
      Number.isFinite(Number(raw.bedFootZ)) &&
      Number.isFinite(Number(raw.bedHeadX)) &&
      Number.isFinite(Number(raw.bedHeadZ))
    ) {
      const primaryDim = Registry.getPrimaryDimensionId()
      const dim = Registry.allowsWaypoints(raw.dimension)
        ? (Registry.isPrimaryDimension(raw.dimension) ? primaryDim : raw.dimension)
        : primaryDim
      this.respawnPoint = {
        x: Number(raw.x),
        y: Number(raw.y),
        z: Number(raw.z),
        bedFootX: Math.floor(Number(raw.bedFootX)),
        bedBy: Math.floor(Number(raw.bedBy)),
        bedFootZ: Math.floor(Number(raw.bedFootZ)),
        bedHeadX: Math.floor(Number(raw.bedHeadX)),
        bedHeadZ: Math.floor(Number(raw.bedHeadZ)),
        dimension: dim,
      }
    } else {
      this.respawnPoint = null
    }
  }

  _cloneLinkedFollowerData(raw) {
    if (!raw || typeof raw !== 'object') return null
    if (raw.id && raw.id !== 'npc') return null
    const hpNum = Number(raw.hp)
    if (!Number.isFinite(hpNum) || hpNum <= 0) return null
    const cloneItem = (s) => {
      if (!s || typeof s !== 'object') return null
      const id = s.id || s.item?.id
      const count = Math.floor(Number(s.count) || 0)
      if (!id || count <= 0) return null
      const out = { id, count }
      if (typeof s.charge === 'number' && Number.isFinite(s.charge)) out.charge = Number(s.charge.toFixed(2))
      if (typeof s.ammo === 'number' && Number.isFinite(s.ammo)) out.ammo = Math.max(0, Math.floor(s.ammo))
      if (typeof s.noteId === 'number' && Number.isFinite(s.noteId)) out.noteId = Math.floor(s.noteId)
      if (s.persistent) out.persistent = true
      if (Array.isArray(s.contents)) out.contents = s.contents.map((c) => cloneItem(c))
      return out
    }
    const mode = raw.followerMode === 'stay' || raw.followerMode === 'camp' ? raw.followerMode : 'follow'
    const primaryDim = Registry.getPrimaryDimensionId()
    const homeDim = raw.homeDimension === 'substructure'
      ? 'substructure'
      : (raw.homeDimension && !Registry.isPrimaryDimension(raw.homeDimension) && Registry.getDimensionDef(raw.homeDimension) ? raw.homeDimension : primaryDim)
    const curDim =
      raw.currentDimension === 'substructure' ||
      Registry.isDreamRealm(raw.currentDimension) ||
      raw.currentDimension === 'hell' ||
      raw.currentDimension === 'run'
        ? raw.currentDimension
        : (raw.currentDimension && !Registry.isPrimaryDimension(raw.currentDimension) && Registry.getDimensionDef(raw.currentDimension) ? raw.currentDimension : primaryDim)
    return {
      id: 'npc',
      persistentUuid: typeof raw.persistentUuid === 'string' && raw.persistentUuid.length > 0 ? raw.persistentUuid : null,
      hp: Math.max(0.1, Number(hpNum.toFixed(2))),
      yaw: Number.isFinite(Number(raw.yaw)) ? Number(Number(raw.yaw).toFixed(3)) : 0,
      provokedTimer: 0,
      ...(Number.isFinite(Number(raw.variant)) && Number(raw.variant) > 0 ? { variant: Math.floor(Number(raw.variant)) } : {}),
      breedCooldown: Number.isFinite(Number(raw.breedCooldown)) ? Number(Number(raw.breedCooldown).toFixed(2)) : 0,
      giftCooldown: Number.isFinite(Number(raw.giftCooldown)) ? Number(Number(raw.giftCooldown).toFixed(2)) : 0,
      permaHostile: false,
      retaliateTimer: 0,
      isRetreating: Boolean(raw.isRetreating),
      home: Array.isArray(raw.home) && raw.home.length === 3 ? raw.home.map((n) => Number(Number(n || 0).toFixed(3))) : null,
      homeDimension: homeDim,
      currentDimension: curDim,
      npcLike: Number.isFinite(Number(raw.npcLike)) && Number(raw.npcLike) > 0 ? Math.round(Number(raw.npcLike)) : 100,
      ...(Array.isArray(raw.npcTrades) && raw.npcTrades.length > 0 ? { npcTrades: raw.npcTrades.map((t) => ({ ...t })) } : {}),
      isFollower: true,
      followerMode: mode,
      ...(Array.isArray(raw.stayPos) && raw.stayPos.length === 3 ? { stayPos: raw.stayPos.map((n) => Number(Number(n || 0).toFixed(3))) } : {}),
      ...(Array.isArray(raw.followerBag) ? { followerBag: raw.followerBag.map((s) => cloneItem(s)) } : {}),
      ...(raw.equippedWeapon
        ? {
            equippedWeapon: cloneItem(raw.equippedWeapon),
            gunAmmo: Number.isFinite(Number(raw.gunAmmo)) ? Math.max(0, Math.floor(Number(raw.gunAmmo))) : 0,
            gunReloadTimer: Number.isFinite(Number(raw.gunReloadTimer)) ? Number(Math.max(0, Number(raw.gunReloadTimer)).toFixed(2)) : 0,
          }
        : {}),
      ...(Array.isArray(raw.storedItems) ? { storedItems: raw.storedItems.map((s) => cloneItem(s)).filter(Boolean) } : {}),
      position:
        Array.isArray(raw.position) && raw.position.length === 3
          ? raw.position.map((n) => Number(Number(n || 0).toFixed(3)))
          : [0, 4, 0],
    }
  }

  setLinkedFollower(raw) {
    this.linkedFollower = this._cloneLinkedFollowerData(raw)
    return this.linkedFollower
  }

  clearLinkedFollower() {
    this.linkedFollower = null
  }

  exportLinkedFollower() {
    return this._cloneLinkedFollowerData(this.linkedFollower)
  }

  importLinkedFollower(raw) {
    this.linkedFollower = this._cloneLinkedFollowerData(raw)
    return this.linkedFollower
  }

  isPositionSafeToSpawn(x, y, z) {
    if (!this.world) return false
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false
    const maxSpawnY = this.world?.isModded ? CHUNK_HEIGHT - 2 : 30
    if (y < 1 || y >= maxSpawnY) return false
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const iz = Math.floor(z)
    const isFluidCheck = typeof this.world.isFluid === 'function' ? this.world.isFluid.bind(this.world) : this.world.isWater.bind(this.world)
    if (isFluidCheck(ix, iy, iz) || isFluidCheck(ix, iy + 1, iz)) return false
    const feetDef = Registry.getBlock(this.world.getBlock(ix, iy, iz))
    if (feetDef?.shape === 'bed' || feetDef?.id === 'campfire') return false
    if (!this.hasSupportBelow(x, y, z)) return false
    return !this.collidesAt(x, y, z, this.standHeight)
  }

  findSafeBedSpawnSpot(bedInfo) {
    if (!this.world || !bedInfo) return null
    const bx = Math.floor(bedInfo.bx)
    const by = Math.floor(bedInfo.by)
    const bz = Math.floor(bedInfo.bz)
    const hx = Math.floor(bedInfo.headX)
    const hz = Math.floor(bedInfo.headZ)

    const seen = new Set([chunkKeyInt(bx, bz), chunkKeyInt(hx, hz)])
    const candidates = []
    const orthoDirs = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    const diagDirs = [[1, 1], [1, -1], [-1, 1], [-1, -1]]
    const anchors = [[bx, bz], [hx, hz]]

    for (const dirs of [orthoDirs, diagDirs]) {
      for (const [ax, az] of anchors) {
        for (const [ox, oz] of dirs) {
          const gx = ax + ox
          const gz = az + oz
          const key = chunkKeyInt(gx, gz)
          if (seen.has(key)) continue
          seen.add(key)
          candidates.push([gx, gz])
        }
      }
    }

    const hw = this.halfWidth
    for (const [gx, gz] of candidates) {
      const sx = gx + 0.5
      const sz = gz + 0.5
      const maxStandY = this.world?.isModded ? CHUNK_HEIGHT - 2 : 30
      for (const dy of [0, -1, 1]) {
        const standYBase = by + dy
        if (standYBase < 1 || standYBase >= maxStandY) continue
        if (!this.world.isSolid(gx, standYBase - 1, gz)) continue
        const supportTop = worldBoxMaxTop(
          this.world,
          sx - hw,
          standYBase - 1,
          sz - hw,
          sx + hw,
          standYBase,
          sz + hw
        )
        const sy = (Number.isFinite(supportTop) ? supportTop : standYBase) + 0.002
        if (this.isPositionSafeToSpawn(sx, sy, sz)) {
          return { x: sx, y: sy, z: sz }
        }
      }
    }
    return null
  }

  getControlPanelDiskMask() {
    let m = (Number(this.controlPanelDiskMask) || 0) & 15
    const cnt = Math.max(0, Math.min(4, Math.floor(this.controlPanelDisks || 0)))
    let bits = 0
    for (let i = 0; i < 4; i++) {
      if ((m & (1 << i)) !== 0) bits++
    }
    if (bits < cnt) {
      for (let i = 0; i < 4 && bits < cnt; i++) {
        if ((m & (1 << i)) === 0) {
          m |= 1 << i
          bits++
        }
      }
    }
    return m
  }

  getControlPanelDisks() {
    const m = this.getControlPanelDiskMask()
    let bits = 0
    for (let i = 0; i < 4; i++) {
      if ((m & (1 << i)) !== 0) bits++
    }
    return Math.max(bits, Math.max(0, Math.min(4, Math.floor(this.controlPanelDisks || 0))))
  }

  setControlPanelDisks(count, mask = null) {
    if (typeof mask === 'number' && Number.isFinite(mask)) {
      const m = Math.floor(mask) & 15
      let bits = 0
      for (let i = 0; i < 4; i++) {
        if ((m & (1 << i)) !== 0) bits++
      }
      this.controlPanelDiskMask = m
      this.controlPanelDisks = bits
      return this.controlPanelDisks
    }
    const c = Math.max(0, Math.min(4, Math.floor(Number(count) || 0)))
    this.controlPanelDisks = c
    this.controlPanelDiskMask = c >= 4 ? 15 : ((1 << c) - 1) & 15
    return this.controlPanelDisks
  }

  hasControlPanelDisk(diskId) {
    const id = Math.floor(Number(diskId))
    if (id < 0 || id >= 4) return false
    return (this.getControlPanelDiskMask() & (1 << id)) !== 0
  }

  insertControlPanelDisk(diskId) {
    let targetId = Number.isInteger(diskId) && diskId >= 0 && diskId < 4 ? diskId : -1
    const mask = this.getControlPanelDiskMask()
    if (targetId < 0) {
      for (let i = 0; i < 4; i++) {
        if ((mask & (1 << i)) === 0) {
          targetId = i
          break
        }
      }
    }
    if (targetId < 0 || (mask & (1 << targetId)) !== 0) {
      return { inserted: false, diskId: targetId, count: this.getControlPanelDisks(), mask }
    }
    const nextMask = mask | (1 << targetId)
    const count = this.setControlPanelDisks(null, nextMask)
    this.decryptedDiskMask = ((Number(this.decryptedDiskMask) || 0) | (1 << targetId)) & 15
    return { inserted: true, diskId: targetId, count, mask: nextMask }
  }

  markDiskDecrypted(diskId) {
    const id = Math.floor(Number(diskId))
    if (id < 0 || id >= 4) return this.decryptedDiskMask & 15
    this.decryptedDiskMask = ((Number(this.decryptedDiskMask) || 0) | (1 << id)) & 15
    return this.decryptedDiskMask
  }

  hasDecryptedDisk(diskId) {
    const id = Math.floor(Number(diskId))
    if (id < 0 || id >= 4) return false
    return (((Number(this.decryptedDiskMask) || 0) | this.getControlPanelDiskMask()) & (1 << id)) !== 0
  }

  isElevatorLockdownLifted() {
    return this.getControlPanelDisks() >= 4
  }

  getSecurityPanelTapeMask() {
    let m = (Number(this.securityPanelTapeMask) || 0) & 255
    const cnt = Math.max(0, Math.min(8, Math.floor(this.securityPanelTapes || 0)))
    let bits = 0
    for (let i = 0; i < 8; i++) {
      if ((m & (1 << i)) !== 0) bits++
    }
    if (bits < cnt) {
      for (let i = 0; i < 8 && bits < cnt; i++) {
        if ((m & (1 << i)) === 0) {
          m |= 1 << i
          bits++
        }
      }
    }
    return m
  }

  getSecurityPanelTapes() {
    const m = this.getSecurityPanelTapeMask()
    let bits = 0
    for (let i = 0; i < 8; i++) {
      if ((m & (1 << i)) !== 0) bits++
    }
    return Math.max(bits, Math.max(0, Math.min(8, Math.floor(this.securityPanelTapes || 0))))
  }

  setSecurityPanelTapes(count, mask = null) {
    if (typeof mask === 'number' && Number.isFinite(mask)) {
      const m = Math.floor(mask) & 255
      let bits = 0
      for (let i = 0; i < 8; i++) {
        if ((m & (1 << i)) !== 0) bits++
      }
      this.securityPanelTapeMask = m
      this.securityPanelTapes = bits
      if (bits >= 8) this.securityActivated = true
      return this.securityPanelTapes
    }
    const c = Math.max(0, Math.min(8, Math.floor(Number(count) || 0)))
    this.securityPanelTapes = c
    this.securityPanelTapeMask = c >= 8 ? 255 : ((1 << c) - 1) & 255
    if (this.securityPanelTapes >= 8) this.securityActivated = true
    return this.securityPanelTapes
  }

  hasSecurityPanelTape(tapeId) {
    const id = Math.floor(Number(tapeId))
    if (id < 0 || id >= 8) return false
    return (this.getSecurityPanelTapeMask() & (1 << id)) !== 0
  }

  insertSecurityPanelTape(tapeId) {
    let targetId = Number.isInteger(tapeId) && tapeId >= 0 && tapeId < 8 ? tapeId : -1
    const mask = this.getSecurityPanelTapeMask()
    if (targetId < 0) {
      for (let i = 0; i < 8; i++) {
        if ((mask & (1 << i)) === 0) {
          targetId = i
          break
        }
      }
    }
    if (targetId < 0 || (mask & (1 << targetId)) !== 0) {
      return { inserted: false, tapeId: targetId, count: this.getSecurityPanelTapes(), mask }
    }
    const nextMask = mask | (1 << targetId)
    const count = this.setSecurityPanelTapes(null, nextMask)
    this.watchedTapeMask = ((Number(this.watchedTapeMask) || 0) | (1 << targetId)) & 255
    return { inserted: true, tapeId: targetId, count, mask: nextMask }
  }

  markTapeWatched(tapeId) {
    const id = Math.floor(Number(tapeId))
    if (id < 0 || id >= 8) return this.watchedTapeMask & 255
    this.watchedTapeMask = ((Number(this.watchedTapeMask) || 0) | (1 << id)) & 255
    return this.watchedTapeMask
  }

  hasWatchedTape(tapeId) {
    const id = Math.floor(Number(tapeId))
    if (id < 0 || id >= 8) return false
    return (((Number(this.watchedTapeMask) || 0) | this.getSecurityPanelTapeMask()) & (1 << id)) !== 0
  }

  isLockdownUnlocked() {
    return Boolean((this.securityActivated || this.hardDriveObtained) && !this.runCompleted)
  }

  setLastDeath(x, y, z, dimension = null) {
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y)) || !Number.isFinite(Number(z))) return
    const primaryDim = Registry.getPrimaryDimensionId()
    const dim = dimension || this.world?.dimension || primaryDim
    if (Registry.isEphemeralDimension(dim)) {
      this.clearLastDeath()
      return
    }
    this.lastDeath = {
      x: Number(x),
      y: Number(y),
      z: Number(z),
      dimension: Registry.allowsWaypoints(dim) ? (Registry.isPrimaryDimension(dim) ? primaryDim : dim) : primaryDim,
    }
  }

  clearLastDeath() {
    this.lastDeath = null
  }

  exportLastDeath() {
    if (!this.lastDeath) return null
    if (Registry.isEphemeralDimension(this.lastDeath.dimension)) return null
    const primaryDim = Registry.getPrimaryDimensionId()
    return {
      x: Number(this.lastDeath.x.toFixed(3)),
      y: Number(this.lastDeath.y.toFixed(3)),
      z: Number(this.lastDeath.z.toFixed(3)),
      dimension: Registry.allowsWaypoints(this.lastDeath.dimension) ? this.lastDeath.dimension : primaryDim,
    }
  }

  importLastDeath(raw) {
    if (
      raw &&
      !Registry.isEphemeralDimension(raw.dimension) &&
      Number.isFinite(Number(raw.x)) &&
      Number.isFinite(Number(raw.y)) &&
      Number.isFinite(Number(raw.z))
    ) {
      const primaryDim = Registry.getPrimaryDimensionId()
      this.lastDeath = {
        x: Number(raw.x),
        y: Number(raw.y),
        z: Number(raw.z),
        dimension: Registry.allowsWaypoints(raw.dimension)
          ? (Registry.isPrimaryDimension(raw.dimension) ? primaryDim : raw.dimension)
          : primaryDim,
      }
    } else {
      this.lastDeath = null
    }
  }

  exportWaypoints() {
    const primaryDim = Registry.getPrimaryDimensionId()
    return this.waypoints.map((wp) => ({
      name: wp.name,
      x: Number(wp.x.toFixed(3)),
      y: Number(wp.y.toFixed(3)),
      z: Number(wp.z.toFixed(3)),
      yaw: Number((wp.yaw ?? -90).toFixed(2)),
      pitch: Number((wp.pitch ?? 0).toFixed(2)),
      dimension: Registry.allowsWaypoints(wp.dimension) ? wp.dimension : primaryDim,
      slot: Number.isInteger(wp.slot) && wp.slot >= 0 && wp.slot < MAX_WAYPOINTS_PER_DIM ? wp.slot : undefined,
    }))
  }

  importWaypoints(raw) {
    this.waypoints.length = 0
    if (!Array.isArray(raw)) return
    const primaryDim = Registry.getPrimaryDimensionId()
    const dimCounts = new Map()
    const usedSlots = new Map()
    for (let i = 0; i < raw.length && this.waypoints.length < MAX_WAYPOINTS; i++) {
      const wp = raw[i]
      if (!wp || !Number.isFinite(Number(wp.x)) || !Number.isFinite(Number(wp.y)) || !Number.isFinite(Number(wp.z))) continue
      const dim = Registry.allowsWaypoints(wp.dimension)
        ? (Registry.isPrimaryDimension(wp.dimension) ? primaryDim : wp.dimension)
        : primaryDim
      const count = dimCounts.get(dim) || 0
      if (count >= MAX_WAYPOINTS_PER_DIM) continue
      let used = usedSlots.get(dim)
      if (!used) {
        used = new Set()
        usedSlots.set(dim, used)
      }
      let slot = Number.isInteger(wp.slot) && wp.slot >= 0 && wp.slot < MAX_WAYPOINTS_PER_DIM && !used.has(wp.slot)
        ? wp.slot
        : -1
      if (slot < 0) {
        for (let s = 0; s < MAX_WAYPOINTS_PER_DIM; s++) {
          if (!used.has(s)) {
            slot = s
            break
          }
        }
      }
      if (slot < 0) continue
      used.add(slot)
      dimCounts.set(dim, count + 1)
      this.waypoints.push({
        name: sanitizeWaypointName(wp.name, `WP_${slot + 1}`),
        x: Number(wp.x),
        y: Number(wp.y),
        z: Number(wp.z),
        yaw: Number.isFinite(Number(wp.yaw)) ? Number(wp.yaw) : -90,
        pitch: Number.isFinite(Number(wp.pitch)) ? Number(wp.pitch) : 0,
        dimension: dim,
        slot,
      })
    }
  }

  getEffectiveMaxHealth() {
    if (this.isCreative) return this.baseMaxHealth
    return Math.max(2, this.baseMaxHealth - this.effects.getMaxHealthPenalty())
  }

  resetSlideState(clearAirborne = true) {
    this.isSliding = false
    this.slideTimer = 0
    this.slideSpeed = 0
    this.slideCoyoteTimer = 0
    this.slideSoundTimer = 0
    if (clearAirborne) {
      this.slideQueued = false
      this.slideQueueGrace = 0
      this.sprintAirborne = false
    }
  }

  startSlide(vx, vz, ix, iz, sprintBaseSpeed, callbacks = null) {
    const hLen = Math.hypot(vx, vz)
    let dx = 0
    let dz = 0
    if (hLen > 1.8) {
      dx = vx / hLen
      dz = vz / hLen
    } else if (ix !== 0 || iz !== 0) {
      const iLen = Math.hypot(ix, iz)
      dx = ix / iLen
      dz = iz / iLen
    } else {
      return false
    }
    this.slideDir[0] = dx
    this.slideDir[1] = dz
    this.slideSpeed = Math.min(sprintBaseSpeed * 1.28, Math.max(hLen * 1.12, sprintBaseSpeed * 1.18))
    this.isSliding = true
    this.isCrouched = false
    this.slideTimer = this.slideMaxDuration
    this.slideCoyoteTimer = 0
    this.slideQueued = false
    this.slideQueueGrace = 0
    this.sprintAirborne = false
    this.regenDelay = Math.max(this.regenDelay, 0.45)
    this.slideSoundTimer = 0.22
    const cross = ix * dz - iz * dx
    this.slideRollSign = Math.abs(cross) > 0.15 ? Math.sign(cross) : -1
    this.height = this.slideHeight
    if (callbacks?.onSlide) {
      callbacks.onSlide(this.position[0], this.position[1], this.position[2], true)
    }
    return true
  }

  lieInBed(bedInfo) {
    if (!bedInfo) return false
    const cx = (bedInfo.bx + bedInfo.headX) * 0.5 + 0.5
    const cz = (bedInfo.bz + bedInfo.headZ) * 0.5 + 0.5
    const prevPos = [this.position[0], this.position[1], this.position[2]]
    this.lyingInBed = { ...bedInfo, prevPos }
    this.bedLateralOffset = 0
    vec3.set(this.position, cx, bedInfo.by + 0.5625, cz)
    vec3.set(this.velocity, 0, 0, 0)
    this.resetSlideState(true)
    this.slideRoll = 0
    this.isCrouched = false
    this.height = this.standHeight
    this.fallPeakY = this.position[1]
    this.onGround = true
    return true
  }

  standUpFromBed() {
    if (!this.lyingInBed) return false
    const info = this.lyingInBed
    this.lyingInBed = null
    this.bedLateralOffset = 0
    if (
      Array.isArray(info.prevPos) &&
      !this.collidesAt(info.prevPos[0], info.prevPos[1], info.prevPos[2], this.standHeight)
    ) {
      vec3.set(this.position, info.prevPos[0], info.prevPos[1], info.prevPos[2])
    } else {
      const safeSpot = this.findSafeBedSpawnSpot(info)
      if (safeSpot) {
        vec3.set(this.position, safeSpot.x, safeSpot.y, safeSpot.z)
      } else {
        this.position[1] = info.by + 0.565
      }
    }
    vec3.set(this.velocity, 0, 0, 0)
    this.resetSlideState(true)
    this.slideRoll = 0
    this.fallPeakY = this.position[1]
    this.eyeHeight = this.sneakEyeHeight
    return true
  }

  findSafeChairExitSpot(chairInfo) {
    if (!this.world || !chairInfo) return null
    const bx = Math.floor(chairInfo.bx)
    const by = Math.floor(chairInfo.by)
    const bz = Math.floor(chairInfo.bz)
    const facing = (chairInfo.facing ?? 0) & 3
    const frontOffsets = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ]
    const f = frontOffsets[facing] || [0, -1]
    const ortho = [
      f,
      [-f[1], f[0]],
      [f[1], -f[0]],
      [-f[0], -f[1]],
    ]
    const hw = this.halfWidth
    for (const [ox, oz] of ortho) {
      const gx = bx + ox
      const gz = bz + oz
      const sx = gx + 0.5
      const sz = gz + 0.5
      const maxStandY = this.world?.isModded ? CHUNK_HEIGHT - 2 : 30
      for (const dy of [0, -1, 1]) {
        const standYBase = by + dy
        if (standYBase < 1 || standYBase >= maxStandY) continue
        if (!this.world.isSolid(gx, standYBase - 1, gz)) continue
        const supportTop = worldBoxMaxTop(
          this.world,
          sx - hw,
          standYBase - 1,
          sz - hw,
          sx + hw,
          standYBase,
          sz + hw
        )
        const sy = (Number.isFinite(supportTop) ? supportTop : standYBase) + 0.002
        if (this.isPositionSafeToSpawn(sx, sy, sz)) {
          return { x: sx, y: sy, z: sz }
        }
      }
    }
    return null
  }

  sitInChair(chairInfo) {
    if (!chairInfo) return false
    if (this.lyingInBed) this.lyingInBed = null
    const facing = (chairInfo.facing ?? 0) & 3
    const frontOffsets = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ]
    const [fx, fz] = frontOffsets[facing] || [0, -1]
    const prevPos = this.sittingInChair?.prevPos
      ? [...this.sittingInChair.prevPos]
      : [this.position[0], this.position[1], this.position[2]]
    this.sittingInChair = { ...chairInfo, facing, prevPos }
    vec3.set(
      this.position,
      chairInfo.bx + 0.5 + fx * 0.04,
      chairInfo.by,
      chairInfo.bz + 0.5 + fz * 0.04
    )
    vec3.set(this.velocity, 0, 0, 0)
    this.resetSlideState(true)
    this.slideRoll = 0
    this.isCrouched = false
    this.height = this.standHeight
    this.fallPeakY = this.position[1]
    this.onGround = true
    return true
  }

  standUpFromChair() {
    if (!this.sittingInChair) return false
    const info = this.sittingInChair
    this.sittingInChair = null
    if (
      Array.isArray(info.prevPos) &&
      !this.collidesAt(info.prevPos[0], info.prevPos[1], info.prevPos[2], this.standHeight)
    ) {
      vec3.set(this.position, info.prevPos[0], info.prevPos[1], info.prevPos[2])
    } else {
      const safeSpot = this.findSafeChairExitSpot(info)
      if (safeSpot) {
        vec3.set(this.position, safeSpot.x, safeSpot.y, safeSpot.z)
      } else {
        this.position[1] = info.by + 0.555
      }
    }
    vec3.set(this.velocity, 0, 0, 0)
    this.resetSlideState(true)
    this.slideRoll = 0
    this.fallPeakY = this.position[1]
    this.eyeHeight = this.sneakEyeHeight
    return true
  }

  getEyePosition(out = vec3.create()) {
    const [x, y, z] = this.position
    if (this.lyingInBed) {
      const facing = (this.lyingInBed.facing ?? 0) & 3
      const offsets = [[0, 1], [-1, 0], [0, -1], [1, 0]]
      const toHead = offsets[facing] || [0, 1]
      const fwd = this.bedEyeForwardOffset ?? 0.52
      const lat = this.bedLateralOffset || 0
      return vec3.set(
        out,
        x + toHead[0] * fwd + toHead[1] * lat,
        y + this.eyeHeight - this.stepOffset,
        z + toHead[1] * fwd - toHead[0] * lat
      )
    }
    return vec3.set(out, x, y + this.eyeHeight - this.stepOffset, z)
  }

  canSprint() {
    if (this.isConsuming) return false
    if (this.isCreative) return true
    const modCfg = ModAPI.getPlayerConfig?.() || {}
    const baseCan = modCfg.disableStamina ? true : (!this.sprintExhausted && this.stamina > 0)
    return Boolean(ModAPI.runHook('canSprint', baseCan, { player: this }))
  }

  _resolveClimbableFacingYaw(x, y, z, def, px, pz) {
    if (def?.directional) {
      const meta = typeof this.world.getBlockMeta === 'function' ? (this.world.getBlockMeta(x, y, z) & 3) : 0
      if (meta === 0) return 90
      if (meta === 1) return 180
      if (meta === 2) return -90
      return 0
    }
    const cx = x + 0.5
    const cz = z + 0.5
    let bestYaw = null
    let bestDist = Infinity
    const checkSide = (nx, nz, faceYaw) => {
      const nDef = Registry.getBlock(this.world.getBlock(nx, y, nz))
      if (!nDef?.solid) return
      const dx = (cx + (nx - x) * 0.5) - px
      const dz = (cz + (nz - z) * 0.5) - pz
      const d = dx * dx + dz * dz
      if (d < bestDist) {
        bestDist = d
        bestYaw = faceYaw
      }
    }
    checkSide(x + 1, z, 0)
    checkSide(x - 1, z, 180)
    checkSide(x, z + 1, 90)
    checkSide(x, z - 1, -90)
    return bestYaw
  }

  getLadderClimbInfo(px = this.position[0], py = this.position[1], pz = this.position[2]) {
    const out = this._ladderInfoScratch
    out.onLadder = false
    out.facingYaw = null
    if (!this.world) return out
    const minX = Math.floor(px - this.halfWidth)
    const maxX = Math.floor(px + this.halfWidth)
    const minY = Math.floor(py + 0.05)
    const maxY = Math.floor(py + this.height - 0.1)
    const minZ = Math.floor(pz - this.halfWidth)
    const maxZ = Math.floor(pz + this.halfWidth)

    let bestYawDist = Infinity
    for (let y = maxY; y >= minY; y--) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const def = Registry.getBlock(this.world.getBlock(x, y, z))
          if (!Registry.isClimbableBlock(def)) continue
          out.onLadder = true
          const fYaw = this._resolveClimbableFacingYaw(x, y, z, def, px, pz)
          if (fYaw !== null) {
            const d = (x + 0.5 - px) ** 2 + (z + 0.5 - pz) ** 2
            if (d < bestYawDist || out.facingYaw === null) {
              bestYawDist = d
              out.facingYaw = fYaw
            }
          }
        }
      }
    }
    return out
  }

  isOnLadder(px = this.position[0], py = this.position[1], pz = this.position[2]) {
    return this.getLadderClimbInfo(px, py, pz).onLadder
  }

  updateWaterState() {
    if (!this.world) {
      this.inWater = false
      this.isUnderwater = false
      this.standEyeUnderwater = false
      this.submergedFluidId = null
      this.isSwimming = false
      this.isFloating = false
      this.waterSubmergence = 0
      this.standSubmergence = 0
      this.waterDepth = 0
      this.waterSurfaceY = -Infinity
      return
    }
    const [px, py, pz] = this.position
    const minX = Math.floor(px - this.halfWidth * 0.85)
    const maxX = Math.floor(px + this.halfWidth * 0.85)
    const minY = Math.floor(py + 0.02)
    const maxY = Math.floor(py + this.height * 0.75)
    const minZ = Math.floor(pz - this.halfWidth * 0.85)
    const maxZ = Math.floor(pz + this.halfWidth * 0.85)

    let touchingFluid = false
    let maxFluidTop = -Infinity
    let maxColumnDepth = 0
    const hasFluidCheck = typeof this.world.isFluid === 'function'
    const hasFluidTop = typeof this.world.getFluidTopY === 'function'
    const hasWaterCheck = typeof this.world.isWater === 'function'
    const hasWaterTop = typeof this.world.getWaterTopY === 'function'
    const isFluidAt = (x, y, z) => (hasFluidCheck ? this.world.isFluid(x, y, z) : (hasWaterCheck && this.world.isWater(x, y, z)))
    const getTopAt = (x, y, z) => (hasFluidTop ? this.world.getFluidTopY(x, y, z) : (hasWaterTop ? this.world.getWaterTopY(x, y, z) : -Infinity))

    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (isFluidAt(x, y, z)) {
            const cellTop = (hasFluidTop || hasWaterTop) ? getTopAt(x + 0.5, y + 0.1, z + 0.5) : (y + 0.875)
            const effTop = Number.isFinite(cellTop) && cellTop !== null ? cellTop : (y + 0.875)
            if (effTop < py - 0.03) continue
            touchingFluid = true
            if (effTop > maxFluidTop) maxFluidTop = effTop
            let botY = y
            let depthScan = 0
            while (botY > 0 && depthScan < 6 && isFluidAt(x, botY - 1, z)) {
              botY--
              depthScan++
            }
            const colDepth = effTop - botY
            if (colDepth > maxColumnDepth) maxColumnDepth = colDepth
          }
        }
      }
    }
    this.inWater = touchingFluid
    this.waterSurfaceY = touchingFluid ? maxFluidTop : -Infinity
    this.waterDepth = touchingFluid ? Math.max(0, maxColumnDepth) : 0
    this.waterSubmergence = touchingFluid && maxFluidTop > -Infinity
      ? Math.max(0, Math.min(1.5, (maxFluidTop - py) / Math.max(0.4, this.height)))
      : 0
    this.standSubmergence = touchingFluid && maxFluidTop > -Infinity
      ? Math.max(0, Math.min(1.5, (maxFluidTop - py) / Math.max(0.4, this.standHeight)))
      : 0
    if (!touchingFluid) {
      this.isSwimming = false
      this.isFloating = false
    }

    const eyeY = py + this.eyeHeight - this.stepOffset
    const standEyeY = py + this.standEyeHeight - this.stepOffset
    if (hasFluidTop || hasWaterTop) {
      const topY = getTopAt(px, eyeY, pz)
      this.isUnderwater = topY !== null && topY > -Infinity && eyeY < topY
      const standTopY = getTopAt(px, standEyeY, pz)
      this.standEyeUnderwater = standTopY !== null && standTopY > -Infinity && standEyeY < standTopY
      if (this.isUnderwater) {
        this.submergedFluidId = typeof this.world.getSubmergedFluidId === 'function'
          ? (this.world.getSubmergedFluidId(px, eyeY, pz) || 'water')
          : 'water'
      } else {
        this.submergedFluidId = null
      }
    } else {
      this.isUnderwater = false
      this.standEyeUnderwater = false
      this.submergedFluidId = null
    }
  }

  hasSupportBelow(px, py, pz) {
    const pMinX = px - this.halfWidth
    const pMaxX = px + this.halfWidth
    const pMinZ = pz - this.halfWidth
    const pMaxZ = pz + this.halfWidth
    const minX = Math.floor(pMinX)
    const maxX = Math.floor(pMaxX)
    const minZ = Math.floor(pMinZ)
    const maxZ = Math.floor(pMaxZ)
    const checkY = Math.floor(py - 0.15)
    const checkYLower = Math.floor(py - 0.55)

    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        let boxes = this.world.getCollisionBoxes(x, checkY, z)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          if (pMinX < x + b[3] && pMaxX > x + b[0] && pMinZ < z + b[5] && pMaxZ > z + b[2]) {
            return true
          }
        }
        boxes = this.world.getCollisionBoxes(x, checkYLower, z)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          if (pMinX < x + b[3] && pMaxX > x + b[0] && pMinZ < z + b[5] && pMaxZ > z + b[2]) {
            return true
          }
        }
      }
    }
    return false
  }

  applyDamage(amount, armorDefense = 0, bypassInvuln = false, onHurt = null, isVoid = false, isDrowning = false) {
    if (this.isCreative || this.invulnerable || amount <= 0) return 0
    if (!bypassInvuln && this.invulnTimer > 0) return 0

    let finalDamage = amount
    const passiveDefense = !bypassInvuln && this.unlockedPerks.has('natural_armor') ? 2 : 0
    const effectiveDefense = armorDefense + passiveDefense
    if (!bypassInvuln && effectiveDefense > 0) {
      const clampedDefense = Math.max(0, Math.min(20, effectiveDefense))
      const reduction = clampedDefense * 0.04
      finalDamage = Math.max(1, Math.round(amount * (1 - reduction)))
    }

    const dmgHook = ModAPI.runHook(
      'beforeApplyDamage',
      { amount, finalDamage, bypassInvuln, isVoid, isDrowning, cancelled: false },
      { player: this, armorDefense }
    )
    if (dmgHook?.cancelled) return 0
    if (typeof dmgHook?.finalDamage === 'number' && Number.isFinite(dmgHook.finalDamage)) {
      finalDamage = Math.max(0, dmgHook.finalDamage)
    }
    if (finalDamage <= 0) return 0

    this.lastDamageWasVoid = Boolean(isVoid)
    this.lastDamageWasDrowning = Boolean(isDrowning)

    if (this.lyingInBed) {
      this.standUpFromBed()
    }
    if (this.sittingInChair) {
      this.standUpFromChair()
    }

    this.health = Math.max(0, this.health - finalDamage)
    this.hurtTimer = 0.35
    if (!bypassInvuln) {
      this.invulnTimer = 0.5
    }
    if (onHurt) onHurt(finalDamage)
    ModAPI.emit('playerHurt', {
      player: this,
      amount: finalDamage,
      rawAmount: amount,
      armorDefense,
      bypassInvuln,
      isVoid,
      isDrowning,
    })
    return finalDamage
  }

  applyKnockback(vx, vy, vz) {
    if (this.isCreative || this.flyMode) return
    this.velocity[0] += vx
    this.velocity[1] = Math.max(this.velocity[1], vy)
    this.velocity[2] += vz
    this.onGround = false
    this.coyoteTimer = 0
  }

  respawn(x, y, z) {
    vec3.set(this.position, x, y, z)
    vec3.set(this.velocity, 0, 0, 0)
    this.effects.clear()
    this.lyingInBed = null
    this.sittingInChair = null
    const modCfg = ModAPI.getPlayerConfig?.() || {}
    const baseHp = Number.isFinite(Number(modCfg.maxHealth)) && Number(modCfg.maxHealth) > 0
      ? Math.floor(Number(modCfg.maxHealth))
      : 20
    this.baseMaxHealth = this.unlockedPerks.has('health_boost') ? baseHp + 10 : baseHp
    this.maxHealth = this.baseMaxHealth
    this.health = this.maxHealth
    this.stamina = this.maxStamina
    this.rest = this.maxRest
    this.oxygen = this.maxOxygen
    this.drownTimer = 0
    this.sprintExhausted = false
    this.regenDelay = 0
    this.hurtTimer = 0
    this.invulnTimer = 0
    this.heartbeatTimer = 0
    this.voidTimer = 0
    this.lastDamageWasVoid = false
    this.lastDamageWasDrowning = false
    this.fallPeakY = y
    this.onGround = false
    this.coyoteTimer = 0
    this.resetSlideState(true)
    this.slideCooldown = 0
    this.slideRoll = 0
    this.wasSprinting = false
    this.prevDescendPressed = false
    this.prevJumpPressed = false
    this.isCrouched = false
    this.inWater = false
    this.wasInWater = false
    this.waterEntryGraceTimer = 0
    this.isUnderwater = false
    this.submergedFluidId = null
    this.isSwimming = false
    this.isCrawling = false
    this.isFloating = false
    this.waterSubmergence = 0
    this.waterDepth = 0
    this.onLadder = false
    this.isClimbing = false
    this.ladderEngaged = false
    this.ladderFacingYaw = null
    this.isMantling = false
    this.mantleState = null
    this.mantleCooldown = 0
    this.mantleInputBuffer = 0
    this.mantleProgress = 0
    this.waterExitClimbTimer = 0
    this.lastSolidJumpY = -Infinity
    this.lastSolidJumpX = 0
    this.lastSolidJumpZ = 0
    this.height = this.standHeight
    this.eyeHeight = this.standEyeHeight
    ModAPI.emit('playerRespawn', { player: this })
  }

  updateVitals(dt, isSprinting, isMoving, callbacks = null) {
    const modCfg = ModAPI.getPlayerConfig?.() || {}
    this.effects.update(dt, callbacks)
    this.maxHealth = this.getEffectiveMaxHealth()

    if (this.hurtTimer > 0) {
      this.hurtTimer = Math.max(0, this.hurtTimer - dt)
    }
    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - dt)
    }

    const dimDef = Registry.getDimensionDef(this.world?.dimension)
    const voidBehavior = dimDef?.voidBehavior || 'damage'
    if (voidBehavior === 'wake') {
      this.voidTimer = 0
      this.lastDamageWasVoid = false
      if (this.position[1] < -9.5 && !this.flyMode) {
        callbacks?.onDreamVoidFall?.()
      }
    } else if (voidBehavior === 'fail_escape') {
      this.voidTimer = 0
      this.lastDamageWasVoid = false
      if (this.position[1] < -4.0 && !this.flyMode) {
        callbacks?.onRunVoidFall?.()
      }
    } else if (voidBehavior === 'hell_void') {
      this.voidTimer = 0
      this.lastDamageWasVoid = false
      if (this.position[1] < -4.0 && !this.flyMode) {
        callbacks?.onHellVoidFall?.()
      }
    } else if (voidBehavior === 'space_orbit') {
      this.voidTimer = 0
      this.lastDamageWasVoid = false
      this.fallPeakY = this.position[1]
    }

    if (this.isCreative) {
      this.maxHealth = this.baseMaxHealth
      this.health = this.maxHealth
      this.stamina = this.maxStamina
      this.rest = this.maxRest
      this.oxygen = this.maxOxygen
      this.drownTimer = 0
      this.sprintExhausted = false
      this.regenDelay = 0
      this.heartbeatTimer = 0
      this.voidTimer = 0
      this.lastDamageWasVoid = false
      this.lastDamageWasDrowning = false
      this.fallPeakY = this.position[1]
      ModAPI.emit('playerTick', { player: this, dt, isSprinting: false, isMoving, isCreative: true, callbacks })
      return
    }

    if (this.health > this.maxHealth) {
      this.health = this.maxHealth
    }

    if (voidBehavior === 'damage' && this.position[1] < -2.0 && this.health > 0) {
      this.voidTimer -= dt
      if (this.voidTimer <= 0) {
        const isHellDim = this.world?.dimension === 'hell'
        this.voidTimer = isHellDim ? 0.3 : 0.45
        const dmg = isHellDim
          ? (this.position[1] < -14.0 ? 12 : 6)
          : (this.position[1] < -24.0 ? 8 : 4)
        this.applyDamage(dmg, 0, true, callbacks?.onHurt, true)
      }
    } else if (voidBehavior === 'damage') {
      this.voidTimer = 0
    }

    if (modCfg.disableOxygen) {
      this.oxygen = this.maxOxygen
      this.drownTimer = 0
      this.lastDamageWasDrowning = false
    } else if (this.isUnderwater && !this.invulnerable) {
      const curOxy = Number.isFinite(this.oxygen) ? this.oxygen : this.maxOxygen
      this.oxygen = Math.max(0, curOxy - dt)
      if (this.oxygen <= 0 && this.health > 0) {
        this.drownTimer -= dt
        if (this.drownTimer <= 0) {
          this.drownTimer = 1.0
          this.applyDamage(1, 0, true, callbacks?.onDrownHurt || callbacks?.onHurt, false, true)
        }
      } else {
        this.drownTimer = 0
      }
    } else {
      this.drownTimer = 0
      const curOxy = Number.isFinite(this.oxygen) ? this.oxygen : this.maxOxygen
      this.oxygen = Math.min(this.maxOxygen, curOxy + 5.0 * dt)
    }

    if (modCfg.disableStamina) {
      this.stamina = this.maxStamina
      this.sprintExhausted = false
      this.regenDelay = 0
    } else {
      const infiniteStamina = this.effects.hasInfiniteStamina()
      const curRestForStm = Number.isFinite(this.rest) ? this.rest : this.maxRest
      const { regenMult, regenCap } = this.getStaminaRegenLimits()
      if (infiniteStamina) {
        this.sprintExhausted = false
        this.regenDelay = 0
        this.stamina = Math.min(this.maxStamina, this.stamina + 24 * dt)
      } else if (isSprinting && isMoving) {
        const drainRate = this.unlockedPerks.has('stamina_efficiency') ? 5.5 : 10.0
        this.stamina = Math.max(0, this.stamina - drainRate * dt)
        this.regenDelay = 0.45
        if (this.stamina <= 0) {
          this.sprintExhausted = true
        }
      } else if (!modCfg.disableRest && curRestForStm <= 0) {
        if (this.stamina > 0) {
          this.stamina = Math.max(0, this.stamina - (isMoving ? 6.0 : 2.5) * dt)
        }
        if (this.stamina <= 0) {
          this.sprintExhausted = true
        }
      } else if (this.isSliding) {
        this.regenDelay = Math.max(this.regenDelay, 0.45)
      } else {
        if (this.regenDelay > 0) {
          this.regenDelay = Math.max(0, this.regenDelay - dt)
        } else {
          if (regenMult > 0 && this.stamina < regenCap) {
            this.stamina = Math.min(regenCap, this.stamina + 18 * regenMult * dt)
          }
          const recoverThresh = regenCap >= 20 ? 20 : Math.max(4, regenCap * 0.65)
          if (this.sprintExhausted && regenCap >= 4 && this.stamina >= recoverThresh) {
            this.sprintExhausted = false
          }
        }
      }
    }

    const lowThreshold = this.maxHealth * 0.4
    if (!modCfg.disableHeartbeat && this.health > 0 && this.health <= lowThreshold) {
      const intensity = Math.max(0, Math.min(1, 1 - this.health / lowThreshold))
      this.heartbeatTimer -= dt
      if (this.heartbeatTimer <= 0) {
        this.heartbeatTimer = 1.15 - intensity * 0.55
        if (callbacks?.onHeartbeat) callbacks.onHeartbeat(intensity, this.health, this.maxHealth)
      }
    } else {
      this.heartbeatTimer = 0
    }

    if (!modCfg.disableRest && !this.lyingInBed && !Registry.isDreamRealm(this.world?.dimension) && !(this.world?.dimension === 'prologue' && !this.world?.prologueQuarantined)) {
      const baseRestDrain = 0.12
      const sprintBonus = (isSprinting && isMoving) ? 0.06 : 0
      const poisonMult = this.effects.has('poisoning') ? 1.35 : 1.0
      const effectMult = this.effects.getRestDrainMultiplier()
      this.rest = Math.max(0, (Number.isFinite(this.rest) ? this.rest : this.maxRest) - (baseRestDrain + sprintBonus) * poisonMult * effectMult * dt)
    }

    ModAPI.emit('playerTick', { player: this, dt, isSprinting, isMoving, isCreative: false, callbacks })
  }

  collidesAt(px, py, pz, testHeight = this.height) {
    return worldCollidesAt(this.world, px, py, pz, this.halfWidth, testHeight, 0.001)
  }

  groundHeightAt(px, py, pz, maxTop = py + this.stepHeight) {
    return worldGroundHeightAt(this.world, px, py, pz, this.halfWidth, this.height, maxTop, 0.001)
  }

  ceilingBottomAt(px, py, pz, testHeight = this.height, minBot = py) {
    const pMinX = px - this.halfWidth
    const pMaxX = px + this.halfWidth
    const pMaxY = py + testHeight
    const pMinZ = pz - this.halfWidth
    const pMaxZ = pz + this.halfWidth
    const minY = Math.floor(py)
    const maxY = Math.floor(pMaxY - 0.001)
    const minX = Math.floor(pMinX)
    const maxX = Math.floor(pMaxX)
    const minZ = Math.floor(pMinZ)
    const maxZ = Math.floor(pMaxZ)

    let bottom = Infinity
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const boxes = this.world.getCollisionBoxes(x, y, z)
          for (let i = 0; i < boxes.length; i++) {
            const b = boxes[i]
            const boxBot = y + b[1]
            if (
              pMinX < x + b[3] && pMaxX > x + b[0] &&
              pMinZ < z + b[5] && pMaxZ > z + b[2] &&
              py < y + b[4] && pMaxY > boxBot &&
              boxBot >= minBot - 0.05
            ) {
              if (boxBot < bottom) bottom = boxBot
            }
          }
        }
      }
    }
    return bottom
  }

  measureOverlapDepth(px, py, pz, testHeight = this.height) {
    return worldOverlapDepth(this.world, px, py, pz, this.halfWidth, testHeight, 0.001)
  }

  depenetrateFromWorld(testHeight = this.height) {
    if (!this.world || this.flyMode || this.lyingInBed || this.sittingInChair) return false
    const flags = worldDepenetrateBox(this.world, this.position, this.velocity, this.halfWidth, testHeight, {
      maxIter: 5,
      eps: 0.0015,
      topEps: 0.001,
      dySmallThresh: 0.45,
      dyHighThresh: 0.65,
      dyHighWeight: 4.5,
      maxCost: 1.85,
      allowPartial: true,
    })
    if (flags & 2) {
      this.onGround = true
      if (this.position[1] > this.fallPeakY) this.fallPeakY = this.position[1]
    }
    return (flags & 1) !== 0
  }

  stepUpHeight(nx, py, nz) {
    if (!this.onGround) return null
    return worldStepUpHeight(this.world, nx, py, nz, this.halfWidth, this.height, this.stepHeight, 0.001)
  }

  _tryFindMantleLedge(ix, iz, opts = {}) {
    if (!this.world) return null
    const inLen = Math.hypot(ix, iz)
    if (inLen < 0.05) return null
    const baseFx = ix / inLen
    const baseFz = iz / inLen
    const minLift = opts.minLift ?? 0.30
    const maxLift = opts.maxLift ?? 2.18
    const skipJumpableOneBlock = opts.skipJumpableOneBlock !== false
    const [px, py, pz] = this.position
    const hw = this.halfWidth
    const scanMinY = Math.floor(py + minLift - 0.5)
    const scanMaxY = Math.floor(py + maxLift + 0.05)
    const probeDistances = [0.30, 0.46, 0.64, 0.82, 0.98]
    const angleOffsets = [0, 0.36, -0.36]

    // Measure non-liquid solid floor under the player (and takeoff spot when dry)
    // so blocks within ~1 block (normal jump height) are never unnecessarily mantled.
    const canCheckNonLiquidFloor = skipJumpableOneBlock && !this.onLadder && (!this.inWater || this.onGround)
    const localSolidFloorY = canCheckNonLiquidFloor
      ? worldGroundHeightAt(this.world, px, py - 2.1, pz, hw, 2.1, py + 0.1, 0.001)
      : -Infinity

    let bestCandidate = null
    let bestScore = Infinity

    for (let aIdx = 0; aIdx < angleOffsets.length; aIdx++) {
      const ang = angleOffsets[aIdx]
      const ca = Math.cos(ang)
      const sa = Math.sin(ang)
      const fx = baseFx * ca - baseFz * sa
      const fz = baseFx * sa + baseFz * ca

      for (let dIdx = 0; dIdx < probeDistances.length; dIdx++) {
        const dist = probeDistances[dIdx]
        const destX = px + fx * dist
        const destZ = pz + fz * dist
        const ix0 = Math.floor(destX - hw * 0.84)
        const ix1 = Math.floor(destX + hw * 0.84)
        const iz0 = Math.floor(destZ - hw * 0.84)
        const iz1 = Math.floor(destZ + hw * 0.84)

        const candTops = []
        for (let y = scanMinY; y <= scanMaxY; y++) {
          for (let z = iz0; z <= iz1; z++) {
            for (let x = ix0; x <= ix1; x++) {
              const boxes = this.world.getCollisionBoxes(x, y, z)
              for (let i = 0; i < boxes.length; i++) {
                const b = boxes[i]
                if (
                  destX - hw * 0.84 < x + b[3] && destX + hw * 0.84 > x + b[0] &&
                  destZ - hw * 0.84 < z + b[5] && destZ + hw * 0.84 > z + b[2]
                ) {
                  const boxTop = y + b[4]
                  const lift = boxTop - py
                  if (lift >= minLift && lift <= maxLift && !candTops.includes(boxTop)) {
                    candTops.push(boxTop)
                  }
                }
              }
            }
          }
        }

        if (candTops.length === 0) continue
        candTops.sort((a, b) => a - b)

        for (let t = 0; t < candTops.length; t++) {
          const endY = candTops[t] + 0.004
          let targetHeight = null
          let targetCrouch = false
          if (!this.collidesAt(destX, endY, destZ, this.standHeight)) {
            targetHeight = this.standHeight
            targetCrouch = false
          } else if (!this.collidesAt(destX, endY, destZ, this.sneakHeight)) {
            targetHeight = this.sneakHeight
            targetCrouch = true
          } else if (!this.collidesAt(destX, endY, destZ, this.swimHeight)) {
            targetHeight = this.swimHeight
            targetCrouch = true
          }
          if (targetHeight === null) continue

          // Prevent mantling onto ordinary ~1-block steps/ledges above a solid non-liquid surface
          // that a normal jump can clear cleanly on its own.
          if (canCheckNonLiquidFloor && !targetCrouch) {
            const jumpFloorY = Number.isFinite(this.lastSolidJumpY) &&
              distSqXZ(destX, destZ, this.lastSolidJumpX, this.lastSolidJumpZ) <= 3.4225
              ? this.lastSolidJumpY
              : -Infinity
            const ledgeBaseCheckX = destX - fx * 0.65
            const ledgeBaseCheckZ = destZ - fz * 0.65
            const baseIsLiquid = typeof this.world.isFluid === 'function'
              ? this.world.isFluid(Math.floor(ledgeBaseCheckX), Math.floor(endY - 0.9), Math.floor(ledgeBaseCheckZ))
              : false
            const nearLedgeFloorY = !baseIsLiquid
              ? worldGroundHeightAt(this.world, ledgeBaseCheckX, py - 2.1, ledgeBaseCheckZ, hw, 2.1, py + 0.1, 0.001)
              : -Infinity
            const nonLiquidBaseY = Math.max(localSolidFloorY, jumpFloorY, nearLedgeFloorY)
            if (
              Number.isFinite(nonLiquidBaseY) &&
              py >= nonLiquidBaseY - 0.15 &&
              (endY - nonLiquidBaseY) <= 1.32
            ) {
              continue
            }
          }

          // Ensure takeoff column can lift up to ledge height without jamming head in ceiling
          const checkH = Math.min(this.height, targetHeight)
          const apexClearY = Math.max(py, endY)
          if (this.collidesAt(px, apexClearY, pz, checkH)) continue

          // Nudge landing point cleanly onto solid support when clear so the player doesn't teeter on the very lip
          let finalDestX = destX
          let finalDestZ = destZ
          const nudgeX = destX + fx * 0.18
          const nudgeZ = destZ + fz * 0.18
          if (
            !this.collidesAt(nudgeX, endY, nudgeZ, targetHeight) &&
            this.groundHeightAt(nudgeX, endY, nudgeZ, endY + 0.05) >= endY - 0.06
          ) {
            finalDestX = nudgeX
            finalDestZ = nudgeZ
          }

          const score = dist + (aIdx === 0 ? 0 : 0.25) + (targetCrouch ? 0.12 : 0)
          if (score < bestScore) {
            bestScore = score
            bestCandidate = {
              endX: finalDestX,
              endY,
              endZ: finalDestZ,
              dirX: baseFx,
              dirZ: baseFz,
              targetHeight,
              targetCrouch,
            }
          }
          break
        }
        if (bestCandidate && aIdx === 0) return bestCandidate
      }
    }
    return bestCandidate
  }

  _beginMantle(ledge, callbacks = null) {
    if (!ledge) return false
    const lift = Math.max(0.05, ledge.endY - this.position[1])
    const horizDist = Math.hypot(ledge.endX - this.position[0], ledge.endZ - this.position[2])
    const duration = Math.max(0.50, Math.min(0.68, 0.36 + lift * 0.14 + horizDist * 0.08))
    this.isMantling = true
    this.mantleProgress = 0
    this.mantleInputBuffer = 0
    this.onLadder = false
    this.isClimbing = false
    this.ladderEngaged = false
    this.ladderFacingYaw = null
    this.isSwimming = false
    this.isCrawling = false
    this.isFloating = false
    this.sprintAirborne = false
    this.waterEntryGraceTimer = 0
    this.waterExitClimbTimer = 0
    this.resetSlideState(true)
    this.height = Math.min(this.height, ledge.targetHeight)
    this.isCrouched = ledge.targetCrouch
    this.mantleState = {
      startX: this.position[0],
      startY: this.position[1],
      startZ: this.position[2],
      endX: ledge.endX,
      endY: ledge.endY,
      endZ: ledge.endZ,
      dirX: ledge.dirX || 0,
      dirZ: ledge.dirZ || 0,
      targetHeight: ledge.targetHeight,
      targetCrouch: ledge.targetCrouch,
      duration,
      elapsed: 0,
    }
    if (callbacks?.onMantle) {
      callbacks.onMantle(ledge.endX, ledge.endY, ledge.endZ, lift)
    }
    return true
  }

  update(dt, inputDir, jumpPressed, descendPressed, sprintPressed = false, callbacks = null) {
    if (!this.canFly) this.flyMode = false

    const jumpJustPressed = Boolean(jumpPressed && !this.prevJumpPressed)
    if (this.mantleCooldown > 0) this.mantleCooldown = Math.max(0, this.mantleCooldown - dt)
    if (this.mantleInputBuffer > 0) this.mantleInputBuffer = Math.max(0, this.mantleInputBuffer - dt)
    if (this.waterEntryGraceTimer > 0) this.waterEntryGraceTimer = Math.max(0, this.waterEntryGraceTimer - dt)
    if (this.waterExitClimbTimer > 0) this.waterExitClimbTimer = Math.max(0, this.waterExitClimbTimer - dt)

    if (this.lyingInBed) {
      vec3.set(this.velocity, 0, 0, 0)
      this.onGround = true
      this.coyoteTimer = 0
      this.isCrouched = false
      this.isSwimming = false
      this.isCrawling = false
      this.isFloating = false
      this.onLadder = false
      this.isClimbing = false
      this.ladderEngaged = false
      this.ladderFacingYaw = null
      this.isMantling = false
      this.mantleState = null
      this.resetSlideState(true)
      this.slideRoll += (0 - this.slideRoll) * Math.min(1, 14 * dt)
      this.prevDescendPressed = Boolean(descendPressed)
      this.prevJumpPressed = Boolean(jumpPressed)
      this.fallPeakY = this.position[1]
      this.eyeHeight += (this.bedEyeHeight - this.eyeHeight) * Math.min(1, 14 * dt)
      return
    }

    if (this.sittingInChair) {
      vec3.set(this.velocity, 0, 0, 0)
      this.onGround = true
      this.coyoteTimer = 0
      this.isCrouched = false
      this.isSwimming = false
      this.isCrawling = false
      this.isFloating = false
      this.onLadder = false
      this.isClimbing = false
      this.ladderEngaged = false
      this.ladderFacingYaw = null
      this.isMantling = false
      this.mantleState = null
      this.resetSlideState(true)
      this.slideRoll += (0 - this.slideRoll) * Math.min(1, 14 * dt)
      this.prevDescendPressed = Boolean(descendPressed)
      this.prevJumpPressed = Boolean(jumpPressed)
      this.fallPeakY = this.position[1]
      this.eyeHeight += (this.chairEyeHeight - this.eyeHeight) * Math.min(1, 14 * dt)
      return
    }

    // Weightless 3D Zero-G floating in the Orbital Void (dream_space)
    if (this.world?.dimension === 'dream_space') {
      const [ix, iy, iz] = inputDir
      let tx = ix
      let ty = iy + (jumpPressed ? 1 : 0) + (descendPressed ? -1 : 0)
      let tz = iz
      const tLen = Math.hypot(tx, ty, tz)
      if (tLen > 1) {
        tx /= tLen
        ty /= tLen
        tz /= tLen
      }
      const hasThrust = tLen > 0.001
      const maxSpeed = sprintPressed ? 21.5 : 12.5
      const accel = hasThrust ? 2.9 : 0.72
      const k = 1 - Math.exp(-accel * dt)
      this.velocity[0] += (tx * maxSpeed - this.velocity[0]) * k
      this.velocity[1] += (ty * maxSpeed - this.velocity[1]) * k
      this.velocity[2] += (tz * maxSpeed - this.velocity[2]) * k
      if (!hasThrust) {
        if (Math.abs(this.velocity[0]) < 0.02) this.velocity[0] = 0
        if (Math.abs(this.velocity[1]) < 0.02) this.velocity[1] = 0
        if (Math.abs(this.velocity[2]) < 0.02) this.velocity[2] = 0
      }
      vec3.scaleAndAdd(this.position, this.position, this.velocity, dt)
      this.onGround = false
      this.isCrouched = false
      this.height = this.standHeight
      this.isSwimming = false
      this.isCrawling = false
      this.isFloating = false
      this.onLadder = false
      this.isClimbing = false
      this.ladderEngaged = false
      this.ladderFacingYaw = null
      this.isMantling = false
      this.mantleState = null
      this.resetSlideState(true)
      this.slideRoll += (0 - this.slideRoll) * Math.min(1, 14 * dt)
      this.eyeHeight += (this.standEyeHeight - this.eyeHeight) * Math.min(1, 14 * dt)
      this.fallPeakY = this.position[1]
      this.prevDescendPressed = Boolean(descendPressed)
      this.prevJumpPressed = Boolean(jumpPressed)
      return
    }

    if (this.stepOffset > 0) {
      this.stepOffset *= Math.exp(-18 * dt)
      if (this.stepOffset < 0.001) this.stepOffset = 0
    }
    if (this.slideCooldown > 0) this.slideCooldown = Math.max(0, this.slideCooldown - dt)
    if (this.slideQueueGrace > 0) this.slideQueueGrace = Math.max(0, this.slideQueueGrace - dt)

    if (this.isMantling && this.mantleState && !this.flyMode) {
      const ms = this.mantleState
      ms.elapsed += dt
      const u = Math.min(1, ms.elapsed / Math.max(0.1, ms.duration))
      this.mantleProgress = u

      // Collision-free two-phase vault curve:
      // 1) Brief ledge catch (0..0.22 of liftU) then strong hoist above ledge height (u = 0..0.62)
      // 2) Smoothly pull forward onto the ledge deck (u = 0.48..1.0) once body clears the wall face
      const liftU = Math.min(1, u / 0.62)
      const liftEase = liftU < 0.22
        ? 0.18 * (liftU / 0.22) * (liftU / 0.22)
        : 0.18 + 0.82 * Math.sin(((liftU - 0.22) / 0.78) * Math.PI * 0.5)
      const fwdU = Math.max(0, Math.min(1, (u - 0.48) / 0.52))
      const fwdEase = fwdU * fwdU * (3 - 2 * fwdU)

      const ny = ms.startY + (ms.endY - ms.startY) * liftEase
      const nx = ms.startX + (ms.endX - ms.startX) * fwdEase
      const nz = ms.startZ + (ms.endZ - ms.startZ) * fwdEase
      const checkH = Math.min(this.height, ms.targetHeight)

      // Axis-resilient placement so neither height nor forward slide ever freezes mid-vault
      let cx = this.position[0]
      let cy = this.position[1]
      let cz = this.position[2]
      if (!this.collidesAt(cx, ny, cz, checkH)) {
        cy = ny
      }
      if (!this.collidesAt(nx, cy, nz, checkH)) {
        cx = nx
        cz = nz
      } else {
        if (!this.collidesAt(nx, cy, cz, checkH)) cx = nx
        if (!this.collidesAt(cx, cy, nz, checkH)) cz = nz
      }
      vec3.set(this.position, cx, cy, cz)

      this.height = ms.targetHeight
      this.isCrouched = ms.targetCrouch
      const targetEye = ms.targetHeight <= this.swimHeight + 0.02
        ? this.swimEyeHeight
        : (ms.targetCrouch ? this.sneakEyeHeight : this.standEyeHeight)
      this.eyeHeight += (targetEye - this.eyeHeight) * Math.min(1, 18 * dt)
      const carrySpd = (inputDir[0] !== 0 || inputDir[2] !== 0) ? this.walkSpeed * 0.45 : 0
      vec3.set(this.velocity, ms.dirX * carrySpd, 0, ms.dirZ * carrySpd)
      this.onGround = u >= 0.85
      this.isSwimming = false
      this.isCrawling = false
      this.isFloating = false
      this.onLadder = false
      this.isClimbing = false
      this.fallPeakY = this.position[1]

      if (u >= 1) {
        if (!this.collidesAt(ms.endX, ms.endY, ms.endZ, ms.targetHeight)) {
          vec3.set(this.position, ms.endX, ms.endY, ms.endZ)
        }
        this.isMantling = false
        this.mantleState = null
        this.mantleProgress = 0
        this.mantleCooldown = 0.20
        this.onGround = true
        this.fallPeakY = this.position[1]
        vec3.set(this.velocity, ms.dirX * carrySpd, 0, ms.dirZ * carrySpd)
      }
      this.prevDescendPressed = Boolean(descendPressed)
      this.prevJumpPressed = Boolean(jumpPressed)
      return
    } else if (this.isMantling) {
      this.isMantling = false
      this.mantleState = null
      this.mantleProgress = 0
    }

    if (this.onGround && !this.inWater && !this.onLadder && !this.flyMode) {
      this.coyoteTimer = this.coyoteTime
      this.lastSolidJumpY = this.position[1]
      this.lastSolidJumpX = this.position[0]
      this.lastSolidJumpZ = this.position[2]
    } else if (this.inWater || this.onLadder || this.flyMode) {
      this.coyoteTimer = 0
    } else if (this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt)
    }
    const prevInWater = Boolean(this.wasInWater)
    this.updateWaterState()
    const enteredWater = Boolean(this.inWater && !prevInWater)
    this.wasInWater = this.inWater
    if (this.inWater && !this.onGround) {
      this.lastSolidJumpY = -Infinity
      this.coyoteTimer = 0
    }
    const [ix, , iz] = inputDir
    let [vx, vy, vz] = this.velocity
    const hasInput = ix !== 0 || iz !== 0
    if (enteredWater) {
      this.waterEntryGraceTimer = 0.20
      this.sprintAirborne = false
      this.wasSprinting = false
      vx *= 0.45
      vz *= 0.45
      if (vy < -1.2) {
        vy = Math.max(-6.8, vy * 0.56)
      } else if (vy > 1.2) {
        vy *= 0.42
      }
    }
    const curHorizSpeed = Math.hypot(vx, vz)

    const ladderInfo = !this.flyMode ? this.getLadderClimbInfo() : null
    if (!ladderInfo || !ladderInfo.onLadder) {
      this.ladderEngaged = false
    } else {
      const hasFacing = Number.isFinite(ladderInfo.facingYaw)
      const inLen = hasInput ? Math.hypot(ix, iz) : 0
      let inputDot = 0
      if (hasFacing && inLen > 0.001) {
        const rad = (ladderInfo.facingYaw * Math.PI) / 180
        inputDot = (ix / inLen) * Math.cos(rad) + (iz / inLen) * Math.sin(rad)
      }
      if (!this.ladderEngaged) {
        const holdingToClimb = Boolean(descendPressed)
        const pushingIntoLadder = hasFacing
          ? (
              inLen > 0.001 &&
              inputDot > 0.42 &&
              (
                this.onGround ||
                vy < 4.8 ||
                this.collidesAt(
                  this.position[0] + (ix / inLen) * 0.28,
                  this.position[1],
                  this.position[2] + (iz / inLen) * 0.28
                )
              )
            )
          : (this.onGround && inLen > 0.001 && curHorizSpeed < this.walkSpeed * 1.15)
        const stationaryOrTowardLadder = !hasInput || !hasFacing || inputDot >= 0.25
        const intentionalJumpClimb = Boolean(
          jumpPressed &&
          stationaryOrTowardLadder &&
          (this.onGround || (!this.sprintAirborne && curHorizSpeed < this.walkSpeed * 0.65 && vy < 4.2))
        )
        if (holdingToClimb || pushingIntoLadder || intentionalJumpClimb) {
          this.ladderEngaged = true
        }
      } else if (this.onGround && !jumpPressed && !descendPressed && hasFacing && inLen > 0.001 && inputDot < -0.35) {
        // Backing off the base of a ladder while grounded releases cleanly
        this.ladderEngaged = false
      }
    }
    this.onLadder = Boolean(this.ladderEngaged && ladderInfo && ladderInfo.onLadder)
    this.ladderFacingYaw = this.onLadder && Number.isFinite(ladderInfo.facingYaw) ? ladderInfo.facingYaw : null
    const descendJustPressed = Boolean(descendPressed && !this.prevDescendPressed)
    const sprintMult = this.unlockedPerks.has('sprint_boost') ? this.sprintMultiplier * 1.15 : this.sprintMultiplier
    const sprintBaseSpeed = this.walkSpeed * this.effects.getSpeedMultiplier() * sprintMult
    let jumpedFromSlide = false

    if (this.flyMode || this.inWater || this.onLadder || this.isConsuming) {
      this.resetSlideState(true)
      this.wasSprinting = false
    } else {
      if (!this.onGround) {
        if ((sprintPressed || this.wasSprinting) && hasInput && curHorizSpeed >= this.walkSpeed * 1.12) {
          this.sprintAirborne = true
        }
        if (this.sprintAirborne) {
          if (descendPressed) {
            this.slideQueued = true
            this.slideQueueGrace = 0.28
          } else if (this.slideQueueGrace <= 0) {
            this.slideQueued = false
          }
        }
      } else {
        if (
          !this.isSliding &&
          !this.isCrouched &&
          !this.isCrawling &&
          this.slideCooldown <= 0 &&
          this.slideQueued &&
          (descendPressed || this.slideQueueGrace > 0)
        ) {
          this.startSlide(vx, vz, ix, iz, sprintBaseSpeed, callbacks)
        } else if (
          !this.isSliding &&
          !this.isCrouched &&
          !this.isCrawling &&
          this.slideCooldown <= 0 &&
          descendJustPressed &&
          (sprintPressed || this.wasSprinting || curHorizSpeed >= this.walkSpeed * 1.24)
        ) {
          this.startSlide(vx, vz, ix, iz, sprintBaseSpeed, callbacks)
        }
        this.sprintAirborne = false
        if (!this.isSliding) {
          this.slideQueued = false
          this.slideQueueGrace = 0
        }
      }

      if (this.isSliding) {
        this.slideTimer -= dt
        if (this.onGround) {
          this.slideCoyoteTimer = 0
        } else {
          this.slideCoyoteTimer += dt
        }

        if (jumpPressed && this.onGround) {
          jumpedFromSlide = true
          const jumpCarrySpeed = Math.max(this.walkSpeed * 1.12, this.slideSpeed * 0.96)
          vx = this.slideDir[0] * jumpCarrySpeed
          vz = this.slideDir[1] * jumpCarrySpeed
          this.resetSlideState(true)
          this.sprintAirborne = true
          this.slideCooldown = 0.20
          if (!this.collidesAt(this.position[0], this.position[1], this.position[2], this.standHeight)) {
            this.isCrouched = false
            this.height = this.standHeight
          } else if (!this.collidesAt(this.position[0], this.position[1], this.position[2], this.sneakHeight)) {
            this.isCrouched = true
            this.height = this.sneakHeight
          }
        } else if (this.slideCoyoteTimer > 0.12) {
          this.resetSlideState(true)
          this.sprintAirborne = true
          if (descendPressed) {
            this.slideQueued = true
            this.slideQueueGrace = 0.28
          }
          if (!descendPressed && !this.collidesAt(this.position[0], this.position[1], this.position[2], this.standHeight)) {
            this.isCrouched = false
            this.height = this.standHeight
          } else {
            this.isCrouched = !this.sprintAirborne
            this.height = this.collidesAt(this.position[0], this.position[1], this.position[2], this.sneakHeight)
              ? this.slideHeight
              : this.sneakHeight
          }
        } else if (!descendPressed || this.slideTimer <= 0 || this.slideSpeed < 3.4) {
          this.resetSlideState(true)
          this.slideCooldown = 0.22
          const blockedStand = this.collidesAt(this.position[0], this.position[1], this.position[2], this.standHeight)
          const blockedSneak = this.collidesAt(this.position[0], this.position[1], this.position[2], this.sneakHeight)
          const blockedSlide = this.collidesAt(this.position[0], this.position[1], this.position[2], this.slideHeight)
          const holdCrouch = !this.toggleSneakMode && descendPressed
          if (blockedSlide) {
            this.isCrawling = true
            this.isCrouched = false
            this.height = this.crawlHeight
          } else if (holdCrouch || blockedStand) {
            this.isCrawling = false
            this.isCrouched = true
            this.height = blockedSneak ? this.slideHeight : this.sneakHeight
          } else {
            this.isCrawling = false
            this.isCrouched = false
            this.height = this.standHeight
          }
        } else {
          if (hasInput) {
            const inLen = Math.hypot(ix, iz)
            const tx = ix / inLen
            const tz = iz / inLen
            const blend = Math.min(1, 2.4 * dt)
            const sx = this.slideDir[0] + (tx - this.slideDir[0]) * blend
            const sz = this.slideDir[1] + (tz - this.slideDir[1]) * blend
            const sLen = Math.hypot(sx, sz)
            if (sLen > 0.001) {
              this.slideDir[0] = sx / sLen
              this.slideDir[1] = sz / sLen
            }
          }
          this.slideSpeed = Math.max(0, this.slideSpeed - 5.2 * dt)
          vx = this.slideDir[0] * this.slideSpeed
          vz = this.slideDir[1] * this.slideSpeed
          this.isCrouched = false
          this.height = this.slideHeight
          this.slideSoundTimer -= dt
          if (this.slideSoundTimer <= 0 && this.onGround) {
            this.slideSoundTimer = 0.24
            if (callbacks?.onSlide) {
              callbacks.onSlide(this.position[0], this.position[1], this.position[2], false)
            }
          }
        }
      }
    }

    const airSlideTuck = !this.flyMode && !this.inWater && !this.onLadder && !this.isConsuming && !this.onGround && this.sprintAirborne && descendPressed
    const underLowWaterCeiling = this.inWater && this.collidesAt(this.position[0], this.position[1], this.position[2], this.sneakHeight)
    const inLenForWater = hasInput ? Math.hypot(ix, iz) : 0
    const approachingLowWaterTunnel = Boolean(
      this.inWater &&
      inLenForWater > 0.05 &&
      !underLowWaterCeiling &&
      this.collidesAt(
        this.position[0] + (ix / inLenForWater) * 0.48,
        this.position[1] + 0.88,
        this.position[2] + (iz / inLenForWater) * 0.48,
        0.88
      ) &&
      !this.collidesAt(
        this.position[0] + (ix / inLenForWater) * 0.48,
        this.position[1],
        this.position[2] + (iz / inLenForWater) * 0.48,
        0.8
      )
    )
    const inWadableDepth = this.inWater && this.onGround && !this.standEyeUnderwater && !underLowWaterCeiling && !approachingLowWaterTunnel && !descendPressed
    const deepSwimReady = this.inWater && !inWadableDepth && (
      this.standEyeUnderwater ||
      underLowWaterCeiling ||
      approachingLowWaterTunnel ||
      this.waterDepth > 1.25
    )
    // Stay upright at the surface when wading/treading (head above water); only fold into the
    // compact 0.8m swim hitbox when actually submerged/diving or entering a 1-block gap.
    const wantsSwimCompact = !this.flyMode && !this.onLadder && this.inWater && (
      underLowWaterCeiling ||
      approachingLowWaterTunnel ||
      (deepSwimReady && Boolean(descendPressed)) ||
      (this.standEyeUnderwater && (Boolean(sprintPressed && hasInput) || (this.height <= this.swimHeight + 0.05 && this.isSwimming)))
    )
    const underLowDryCeiling = !this.flyMode && !this.inWater && !this.onLadder && (
      this.collidesAt(this.position[0], this.position[1], this.position[2], this.slideHeight)
    )
    if (!this.isSliding && !jumpedFromSlide) {
      const wantsCrouch = !this.flyMode && !this.inWater && !this.onLadder && descendPressed && !airSlideTuck
      if (wantsSwimCompact) {
        this.isCrawling = false
        this.isCrouched = false
        this.height = this.swimHeight
      } else if (underLowDryCeiling) {
        // Always crawl when trapped in a 1-block-high dry space so the player never clips upward
        this.isCrawling = true
        this.isCrouched = false
        this.height = this.crawlHeight
      } else if (airSlideTuck) {
        this.isCrawling = false
        this.isCrouched = false
        this.height = this.sneakHeight
      } else if (wantsCrouch) {
        const sneakBlocked = this.collidesAt(this.position[0], this.position[1], this.position[2], this.sneakHeight)
        if (sneakBlocked) {
          this.isCrawling = true
          this.isCrouched = false
          this.height = this.crawlHeight
        } else {
          this.isCrawling = false
          this.isCrouched = true
          this.height = this.sneakHeight
        }
      } else if (this.isCrawling || this.isCrouched || this.height < this.standHeight - 0.01) {
        if (!this.collidesAt(this.position[0], this.position[1], this.position[2], this.standHeight)) {
          this.isCrawling = false
          this.isCrouched = false
          this.height = this.standHeight
        } else if (!this.collidesAt(this.position[0], this.position[1], this.position[2], this.sneakHeight)) {
          this.isCrawling = false
          this.isCrouched = true
          this.height = this.sneakHeight
        } else if (!this.collidesAt(this.position[0], this.position[1], this.position[2], this.slideHeight)) {
          this.isCrawling = true
          this.isCrouched = false
          this.height = this.crawlHeight
        } else {
          this.isCrawling = true
          this.isCrouched = false
          this.height = this.crawlHeight
        }
      } else {
        this.isCrawling = false
        this.height = this.standHeight
      }
    } else if (this.isSliding) {
      this.isCrawling = false
    }

    const targetEye = this.isCrawling
      ? this.crawlEyeHeight
      : this.height <= this.swimHeight + 0.02
        ? this.swimEyeHeight
        : this.isSliding
          ? this.slideEyeHeight
          : (this.isCrouched || airSlideTuck)
            ? this.sneakEyeHeight
            : this.standEyeHeight
    const eyeLerpRate = (this.isSliding || wantsSwimCompact || this.isCrawling) ? 20 : 18
    this.eyeHeight += (targetEye - this.eyeHeight) * Math.min(1, eyeLerpRate * dt)

    const targetRoll = this.isSliding ? 0.055 * this.slideRollSign : 0
    this.slideRoll += (targetRoll - this.slideRoll) * Math.min(1, 14 * dt)
    if (!this.isSliding && Math.abs(this.slideRoll) < 0.0004) this.slideRoll = 0

    // Strictly second jump press triggers mantling (with a 0.14s buffer while airborne/ladder/in-water so apex taps catch consistently)
    if (this.onGround && !this.inWater && !this.onLadder) {
      this.mantleInputBuffer = 0
    } else if (jumpJustPressed && !this.flyMode && !this.isSliding && !this.isConsuming) {
      this.mantleInputBuffer = 0.14
    }

    if (!this.flyMode && !this.isSliding && !this.isConsuming && this.mantleCooldown <= 0 && (jumpJustPressed || this.mantleInputBuffer > 0) && hasInput) {
      if (!this.onGround || this.onLadder || this.inWater) {
        const ledge = this._tryFindMantleLedge(ix, iz, {
          minLift: this.inWater ? 0.22 : 0.30,
          maxLift: 2.18,
          skipJumpableOneBlock: true,
        })
        if (ledge && this._beginMantle(ledge, callbacks)) {
          this.prevDescendPressed = Boolean(descendPressed)
          this.prevJumpPressed = Boolean(jumpPressed)
          return
        }
      }
    }

    let baseSpeed = this.flyMode ? this.flySpeed : this.walkSpeed
    if (!this.flyMode) {
      if (this.inWater) {
        baseSpeed *= (wantsSwimCompact || this.isUnderwater) ? 0.78 : 0.62
      } else if (this.isCrawling) baseSpeed *= 0.36
      else if (this.isCrouched) baseSpeed *= 0.45
      else if (this.onLadder) baseSpeed *= 0.65
      if (this.isConsuming) baseSpeed *= this.consumeSpeedMultiplier
      baseSpeed *= this.effects.getSpeedMultiplier()
    }
    const allowSprintMult = !this.isCrawling && !this.isCrouched && !this.isConsuming && (!this.inWater || wantsSwimCompact) && (sprintPressed || airSlideTuck)
    const speed = allowSprintMult ? baseSpeed * sprintMult : baseSpeed

    const targetVx = ix * speed
    const targetVz = iz * speed

    if (this.flyMode) {
      vx = targetVx
      vz = targetVz
      vy = (jumpPressed ? this.flySpeed : 0) + (descendPressed ? -this.flySpeed : 0)
      vec3.set(this.velocity, vx, vy, vz)
      vec3.scaleAndAdd(this.position, this.position, this.velocity, dt)
      const halfLim = Number.isFinite(this.world?.halfExtent) ? (this.world.halfExtent - this.halfWidth - 0.05) : Infinity
      if (Number.isFinite(halfLim)) {
        this.position[0] = Math.max(-halfLim, Math.min(halfLim, this.position[0]))
        this.position[2] = Math.max(-halfLim, Math.min(halfLim, this.position[2]))
      }
      this.onGround = false
      this.isSwimming = false
      this.isCrawling = false
      this.isFloating = false
      this.isClimbing = false
      this.ladderEngaged = false
      this.ladderFacingYaw = null
      this.fallPeakY = this.position[1]
      this.prevDescendPressed = Boolean(descendPressed)
      this.prevJumpPressed = Boolean(jumpPressed)
      return
    }

    if (!this.isSliding && !jumpedFromSlide) {
      let rate
      if (this.onGround && !this.inWater) rate = hasInput ? this.groundAccel : this.groundFriction
      else if (this.inWater) rate = hasInput ? 7.5 : 6.0
      else rate = hasInput ? this.airAccel : this.airDrag
      const k = 1 - Math.exp(-rate * dt)
      vx += (targetVx - vx) * k
      vz += (targetVz - vz) * k
      if (!hasInput && Math.abs(vx) < 0.01) vx = 0
      if (!hasInput && Math.abs(vz) < 0.01) vz = 0
    }

    if (this.onLadder) {
      this.isSwimming = false
      this.isCrawling = false
      this.isFloating = false
      if (jumpPressed) vy = 4.6
      else if (descendPressed) vy = 0
      else if (hasInput && this.collidesAt(this.position[0] + ix * 0.2, this.position[1], this.position[2] + iz * 0.2)) {
        vy = 4.2
      } else {
        vy = -2.6
      }
      // Smooth top-of-ladder crest assist: step cleanly onto flush top landing instead of slipping off
      if (hasInput && vy >= 0) {
        const ladderAbove = this.isOnLadder(this.position[0], this.position[1] + 0.9, this.position[2])
        if (!ladderAbove) {
          const topLedge = this._tryFindMantleLedge(ix, iz, { minLift: -0.25, maxLift: 1.15, skipJumpableOneBlock: false })
          if (topLedge && this._beginMantle(topLedge, callbacks)) {
            this.prevDescendPressed = Boolean(descendPressed)
            this.prevJumpPressed = Boolean(jumpPressed)
            return
          }
        }
      }
      this.fallPeakY = this.position[1]
    } else if (this.inWater) {
      const inCompactWaterPassage = this.height <= this.swimHeight + 0.05 && (underLowWaterCeiling || approachingLowWaterTunnel)
      this.isSwimming = Boolean(wantsSwimCompact && (this.isUnderwater || this.standEyeUnderwater || inCompactWaterPassage || (sprintPressed && hasInput) || descendPressed))
      this.isFloating = Boolean(deepSwimReady && !this.isSwimming && !this.onGround)

      const standSurfDepth = Number.isFinite(this.waterSurfaceY) && this.waterSurfaceY > -Infinity
        ? (this.waterSurfaceY - this.position[1])
        : (this.waterSubmergence * this.height)

      if (this.waterExitClimbTimer > 0) {
        // Active water-exit jump/climb arc: clean normal gravity until cresting the edge
        vy += this.gravity * 0.85 * dt
      } else if (this.onGround && !this.isSwimming) {
        // Grounded wading: firm floor contact with zero bounce jitter
        vy += this.gravity * 0.85 * dt
      } else if (!jumpPressed && !descendPressed) {
        // Gentle Minecraft-like sinking/floating when idle or walking off a step without pressing Jump
        const sinkAccel = deepSwimReady ? -2.2 : -8.5
        vy += sinkAccel * dt
      }

      if (jumpPressed) {
        const inLen = hasInput ? Math.hypot(ix, iz) : 0
        const fwdX = inLen > 0.05 ? (ix / inLen) : 0
        const fwdZ = inLen > 0.05 ? (iz / inLen) : 0
        const wallAtEdge = inLen > 0.05 && (
          this.collidesAt(this.position[0] + fwdX * 0.40, this.position[1] + 0.05, this.position[2] + fwdZ * 0.40, 1.0) ||
          this.collidesAt(this.position[0] + fwdX * 0.54, this.position[1] + 0.25, this.position[2] + fwdZ * 0.54, 0.85)
        ) && !this.collidesAt(this.position[0] + fwdX * 0.56, this.position[1] + 1.06, this.position[2] + fwdZ * 0.56, Math.max(0.8, this.standHeight - 0.12))

        if (this.onGround && (!deepSwimReady || standSurfDepth <= 1.25)) {
          // Clean jump directly out of wading water onto 1-block pool curbs/steps
          vy = 8.1
          this.onGround = false
          this.waterExitClimbTimer = 0.38
        } else if (wallAtEdge && (jumpJustPressed || this.waterExitClimbTimer <= 0)) {
          // Minecraft-like hop up out of deeper pools against a rim wall
          vy = Math.max(vy, 7.6)
          this.onGround = false
          this.waterExitClimbTimer = 0.38
        } else if (this.waterExitClimbTimer > 0) {
          // Continue active exit climb arc without mid-jump clamping
        } else if (this.isSwimming && (this.isUnderwater || this.standEyeUnderwater)) {
          vy += (4.0 - vy) * Math.min(1, 6.5 * dt)
        } else if (this.onGround && jumpJustPressed) {
          vy = 6.2
          this.onGround = false
        } else {
          // Minecraft-like surface treading: lift cleanly up to ~0.78m submerged so head sits high above water
          const targetDepth = 0.78
          let targetVy = standSurfDepth > targetDepth
            ? Math.min(4.0, (standSurfDepth - targetDepth) * 4.8 + 0.45)
            : Math.max(-1.6, (standSurfDepth - targetDepth) * 3.0)
          if (this.waterEntryGraceTimer > 0 && standSurfDepth < 0.74) {
            targetVy = Math.min(targetVy, 0.25)
          }
          vy += (targetVy - vy) * Math.min(1, 8.0 * dt)
        }
      } else if (descendPressed) {
        vy += (-12.0 - vy) * Math.min(1, 5.5 * dt)
        vy = Math.max(-5.2, vy)
      } else if (this.waterExitClimbTimer <= 0 && !(this.onGround && !this.isSwimming)) {
        const dragExp = deepSwimReady ? Math.exp(-3.6 * dt) : Math.exp(-2.8 * dt)
        const minFall = deepSwimReady ? -2.0 : -5.5
        const maxRise = deepSwimReady ? (this.isUnderwater ? 4.2 : 2.2) : 5.5
        vy = Math.max(minFall, Math.min(maxRise, vy * dragExp))
      }
      this.fallPeakY = this.position[1]
    } else {
      this.isSwimming = false
      this.isFloating = false
      vy += this.gravity * dt
      const canCoyoteJump = this.onGround || (jumpJustPressed && this.coyoteTimer > 0 && vy <= 0.5)
      if (jumpPressed && canCoyoteJump && !this.isCrawling) {
        const jumpSprinting = Boolean(sprintPressed || this.wasSprinting)
        if (jumpSprinting) {
          this.sprintAirborne = true
        }
        this.lastSolidJumpY = this.position[1]
        this.lastSolidJumpX = this.position[0]
        this.lastSolidJumpZ = this.position[2]
        vy = this.jumpForce
        this.onGround = false
        this.coyoteTimer = 0
        this.fallPeakY = this.position[1]
        if (callbacks?.onJump) callbacks.onJump()
        ModAPI.emit('playerJump', { player: this, isSprinting: jumpSprinting, inWater: this.inWater })
      }
    }

    // Push out of any partial world block overlap before sweeping movement
    this.depenetrateFromWorld()

    let [px, py, pz] = this.position
    const startX = px
    const startY = py
    const startZ = pz

    const maxDisp = Math.max(Math.abs(vx * dt), Math.abs(vy * dt), Math.abs(vz * dt))
    const subSteps = Math.max(1, Math.min(32, Math.ceil(maxDisp / 0.12)))
    const subDt = dt / subSteps

    for (let s = 0; s < subSteps; s++) {
      const stepWasOnGround = this.onGround
      const stepVy = vy

      // 1. Move & resolve Y axis
      const prevY = py
      const nextY = py + vy * subDt
      if (!this.collidesAt(px, nextY, pz)) {
        py = nextY
        if (vy > 0 || !stepWasOnGround || !this.collidesAt(px, py - 0.003, pz)) {
          this.onGround = false
        }
        if (py > this.fallPeakY) this.fallPeakY = py
      } else {
        if (vy < 0) {
          const top = this.groundHeightAt(px, nextY, pz, Math.max(prevY, nextY) + this.stepHeight)
          if (top > -Infinity && !this.collidesAt(px, top, pz)) {
            py = top
          } else if (!this.collidesAt(px, prevY, pz)) {
            py = prevY
          } else {
            py = top > -Infinity ? top : Math.floor(prevY) + 1
          }
          this.onGround = true

          if (!stepWasOnGround && !this.inWater && !this.onLadder) {
            const fallDistance = Math.max(0, this.fallPeakY - py)
            if (callbacks?.onLand && (fallDistance > 0.6 || stepVy < -5.5)) {
              callbacks.onLand(fallDistance, stepVy)
            }
            if (!this.isCreative && fallDistance > 3.0) {
              const dmg = Math.floor(fallDistance - 3.0)
              if (dmg > 0) this.applyDamage(dmg, 0, true, callbacks?.onHurt)
            }
          }
          this.fallPeakY = py
        } else if (vy > 0) {
          const ceilBottom = this.ceilingBottomAt(px, nextY, pz, this.height, Math.min(prevY, nextY))
          py = ceilBottom < Infinity
            ? ceilBottom - this.height - 0.001
            : Math.floor(prevY + this.height) - this.height - 0.001
          this.onGround = false
        }
        vy = 0
      }

      // 2. Move & resolve X axis (with crouch edge-guard; disabled while sliding)
      const nextX = px + vx * subDt
      if (!this.collidesAt(nextX, py, pz)) {
        if (this.isCrouched && !this.isSliding && this.onGround && !this.hasSupportBelow(nextX, py, pz)) {
          vx = 0
        } else {
          px = nextX
        }
      } else {
        const stepY = this.stepUpHeight(nextX, py, pz)
        if (stepY !== null) {
          this.stepOffset += stepY - py
          py = stepY
          px = nextX
        } else {
          vx = 0
        }
      }

      // 3. Move & resolve Z axis (with crouch edge-guard; disabled while sliding)
      const nextZ = pz + vz * subDt
      if (!this.collidesAt(px, py, nextZ)) {
        if (this.isCrouched && !this.isSliding && this.onGround && !this.hasSupportBelow(px, py, nextZ)) {
          vz = 0
        } else {
          pz = nextZ
        }
      } else {
        const stepY = this.stepUpHeight(px, py, nextZ)
        if (stepY !== null) {
          this.stepOffset += stepY - py
          py = stepY
          pz = nextZ
        } else {
          vz = 0
        }
      }
    }

    if (this.onGround && vy <= 0 && !this.collidesAt(px, py - 0.004, pz)) {
      this.onGround = false
    }

    if (!this.flyMode && !this.onLadder && this.inWater) {
      const postUnderLowCeil = this.collidesAt(px, py, pz, this.sneakHeight)
      const postInWadable = this.onGround && !this.standEyeUnderwater && !postUnderLowCeil && !descendPressed
      const postDeepReady = !postInWadable && (
        this.standEyeUnderwater ||
        postUnderLowCeil ||
        (this.waterDepth > 1.32 && (this.standSubmergence >= 0.72 || !this.onGround))
      )
      const postInCompactPassage = this.height <= this.swimHeight + 0.05 && (postUnderLowCeil || approachingLowWaterTunnel)
      const postWantsSwim = (
        postUnderLowCeil ||
        approachingLowWaterTunnel ||
        (postDeepReady && Boolean(descendPressed)) ||
        (this.standEyeUnderwater && (Boolean(sprintPressed && hasInput) || (this.height <= this.swimHeight + 0.05 && this.isSwimming)))
      )
      this.isSwimming = Boolean(postWantsSwim && (this.isUnderwater || this.standEyeUnderwater || postInCompactPassage || postUnderLowCeil || approachingLowWaterTunnel || descendPressed))
      this.isFloating = Boolean(postDeepReady && !this.isSwimming && !this.onGround)
    } else {
      this.isSwimming = false
      this.isFloating = false
    }

    if (this.isSliding && vx * vx + vz * vz < 4.84) {
      this.resetSlideState(true)
      this.slideCooldown = 0.22
      const holdCrouch = !this.toggleSneakMode && descendPressed
      if (holdCrouch || this.collidesAt(px, py, pz, this.standHeight)) {
        this.isCrouched = true
        this.height = this.collidesAt(px, py, pz, this.sneakHeight) ? this.slideHeight : this.sneakHeight
      } else {
        this.isCrouched = false
        this.height = this.standHeight
      }
    }

    if ((this.onGround || this.inWater) && !this.isSliding) {
      if (this.onGround) this.fallPeakY = py
      const movedDist = Math.hypot(px - startX, pz - startZ)
      if (movedDist > 0.001) {
        this.stepAccum += movedDist
        const strideLen = sprintPressed ? 2.15 : this.isCrouched ? 1.85 : 2.35
        if (this.stepAccum >= strideLen) {
          this.stepAccum %= strideLen
          if (callbacks?.onStep) callbacks.onStep(px, py, pz, sprintPressed, this.inWater, this.isCrouched)
        }
      } else {
        this.stepAccum = Math.min(this.stepAccum, 1.4)
      }
    } else if (this.onGround) {
      this.fallPeakY = py
    }

    const halfLim = Number.isFinite(this.world?.halfExtent) ? (this.world.halfExtent - this.halfWidth - 0.05) : Infinity
    if (Number.isFinite(halfLim)) {
      if (px < -halfLim) { px = -halfLim; vx = Math.max(0, vx) }
      else if (px > halfLim) { px = halfLim; vx = Math.min(0, vx) }
      if (pz < -halfLim) { pz = -halfLim; vz = Math.max(0, vz) }
      else if (pz > halfLim) { pz = halfLim; vz = Math.min(0, vz) }
    }

    vec3.set(this.position, px, py, pz)
    vec3.set(this.velocity, vx, vy, vz)
    this.depenetrateFromWorld()
    this.isClimbing = Boolean(this.onLadder && (!this.onGround || Math.abs(vy) > 0.25))
    this.wasSprinting = Boolean(sprintPressed && !this.isCrouched && !this.isSliding)
    this.prevDescendPressed = Boolean(descendPressed)
    this.prevJumpPressed = Boolean(jumpPressed)

    const horizDist = Math.hypot(px - startX, pz - startZ)
    if (horizDist > 0.0001 || Math.abs(py - startY) > 0.0001) {
      ModAPI.emit('playerMove', {
        player: this,
        dx: px - startX,
        dy: py - startY,
        dz: pz - startZ,
        horizDist,
        isSprinting: this.wasSprinting,
        inWater: this.inWater,
        isSwimming: this.isSwimming,
        onGround: this.onGround,
        dt,
      })
    }
  }
}
