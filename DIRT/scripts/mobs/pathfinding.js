import { randomUUID } from 'node:crypto'
import { mat4 } from 'gl-matrix'
import { Registry } from '../registry.js'
import { CHUNK_HEIGHT, BLOCKS, FLOOR_Y, ROOF_TOP_Y } from '../world.js'
import { evaluateWorldLightAt, evaluateWorldLightInto, evaluateWorldSkyLightAt } from '../mesher.js'
import { getJournalEntryCount } from '../computer.js'
import { isBoxInFrustum, raycastSolidSegment } from '../raycast.js'
import { distSqXZ } from '../utils.js'
import {
  parseBlockbenchModel,
  parseBlockbenchAnimations,
  evaluateRigPose,
  loadModelFileOrDefault,
  loadAnimationFileOrDefault,
  createAnimationControllerState,
  updateAnimationController,
  applyHeldItemTransform,
} from '../blockbench.js'
import { createProgram, createIndexedMesh, setFlashlightUniforms, extractCameraPos, doesMeshHaveCutoutAlpha } from '../gl_utils.js'
import {
  worldCollidesAt,
  worldGroundHeightAt,
  worldOverlapDepth,
  worldDepenetrateBox,
  worldStepUpHeight,
} from '../physics.js'
import { buildItemMeshData } from '../entities.js'
import {
  normalizeDamageCause,
  encodeDamageCause,
  isRagdollEntity,
  getRagdollDuration,
  createRagdollState,
  injectRagdollImpactImpulse,
  stepRagdollState,
  applyRagdollBoneOffsets,
  restoreRagdollBoneOffsets,
} from '../ragdoll.js'
import {
  BFS_DIRS, A_STAR_DIRS, HUMANOID_DEATH_ENTITY_IDS, HUMANOID_SWIM_ENTITY_IDS,
  FOLLOWER_BAG_SLOTS, FOLLOWER_MAX_HP, HEAD_TURN_LIMIT_RAD, HEAD_TURN_MAX_TWIST_RAD,
  RAGDOLL_DEG, FLASHLIGHT_SAMPLE_FRACS, MOB_DEPEN_OPTS,
  resolveMobSoundKey, normalizeAngle, rotateUnitVecToward, bfsCellKey, mobChunkKeyInt,
  MOB_VS, MOB_FS,
} from './shared.js'

export function installMobPathfinding(MobManagerClass) {
  class _Methods {
  findNextStepBFS(world, sx, sy, sz, tx, ty, tz, maxNodes = 320, clearanceHalfW = 0, lightBlockThreshold = 0, elapsedTime = 0) {
    const startX = Math.floor(sx)
    const startY = this._resolveWaterNavY(world, sx, sy, sz)
    const startZ = Math.floor(sz)
    const goalX = Math.floor(tx)
    const goalY = this._resolveWaterNavY(world, tx, ty, tz)
    const goalZ = Math.floor(tz)

    this._lastBfsMaxY = startY
    this._lastBfsReachedGoal = false
    this._lastBfsPath.length = 0

    const useLightBlock = lightBlockThreshold > 0
    if (startX === goalX && startZ === goalZ && Math.abs(startY - goalY) <= 1) {
      this._lastBfsReachedGoal = true
      this._lastBfsPath.push(tx, ty, tz)
      return [tx, tz]
    }
    if (this._bfsSearchesLeft <= 0 || this._bfsNodesLeft < 24) {
      return null
    }
    const effMaxNodes = Math.min(Math.max(maxNodes, 240), this._bfsNodesLeft)
    this._bfsSearchesLeft--

    const heap = this._aStarHeap
    const nodeMap = this._aStarNodeMap
    heap.length = 0
    nodeMap.clear()

    const calcH = (x, y, z) => {
      const adx = Math.abs(x - goalX)
      const adz = Math.abs(z - goalZ)
      const hXZ = (adx + adz) + 0.414 * (adx < adz ? adx : adz)
      return hXZ + Math.abs(y - goalY) * 2.2
    }

    let poolIdx = 0
    const startNode = this._allocBfsNode(poolIdx++, startX, startY, startZ, 0, null, null, null)
    const startH = calcH(startX, startY, startZ)
    startNode.g = 0
    startNode.f = startH * 1.25
    startNode.closed = false
    startNode.heapIdx = -1
    startNode.light = useLightBlock
      ? this.evaluateLightLevel(world, startX + 0.5, startY + 0.5, startZ + 0.5, elapsedTime)
      : 0

    nodeMap.set(bfsCellKey(startX, startY, startZ), startNode)
    this._aStarPush(heap, startNode)

    let bestNode = startNode
    let bestH = startH
    let maxReachedY = startY
    let expanded = 0

    while (heap.length > 0 && expanded < effMaxNodes) {
      const cur = this._aStarPop(heap)
      if (cur.closed) continue
      cur.closed = true
      expanded++
      if (cur.y > maxReachedY) maxReachedY = cur.y

      const curH = calcH(cur.x, cur.y, cur.z)
      if (cur !== startNode && curH < bestH) {
        bestH = curH
        bestNode = cur
      }
      if (cur.x === goalX && cur.z === goalZ && Math.abs(cur.y - goalY) <= 1) {
        this._bfsNodesLeft = Math.max(0, this._bfsNodesLeft - expanded)
        this._lastBfsMaxY = Math.max(maxReachedY, cur.y)
        this._lastBfsReachedGoal = true
        this._extractBfsPath(cur, startNode)
        return cur.firstX !== null ? [cur.firstX + 0.5, cur.firstZ + 0.5] : [tx, tz]
      }

      // Cache cardinal step results so diagonal moves can reject corner-cutting cheaply
      let cPx = -1, cNx = -1, cPz = -1, cNz = -1
      for (let d = 0; d < 8; d++) {
        const dir = A_STAR_DIRS[d]
        const dx = dir[0]
        const dz = dir[1]
        const nx = cur.x + dx
        const nz = cur.z + dz
        let ny
        if (d < 4) {
          ny = this._stepBfsNeighborY(world, cur.x, cur.y, cur.z, nx, nz, clearanceHalfW)
          if (d === 0) cPx = ny
          else if (d === 1) cNx = ny
          else if (d === 2) cPz = ny
          else cNz = ny
          if (ny < 0) continue
        } else {
          // Strict flat corner check: both flanking cardinals must be open at the same level
          const adjX = dx > 0 ? cPx : cNx
          const adjZ = dz > 0 ? cPz : cNz
          if (adjX !== cur.y || adjZ !== cur.y) continue
          ny = this._stepBfsNeighborY(world, cur.x, cur.y, cur.z, nx, nz, clearanceHalfW)
          if (ny !== cur.y) continue
        }

        const k = bfsCellKey(nx, ny, nz)
        const existing = nodeMap.get(k)
        if (existing && existing.closed) continue

        let nLight = existing ? existing.light : 0
        if (!existing && useLightBlock) {
          nLight = this.evaluateLightLevel(world, nx + 0.5, ny + 0.5, nz + 0.5, elapsedTime)
          if (nLight >= lightBlockThreshold && (cur.light < lightBlockThreshold || nLight >= cur.light - 0.02)) {
            continue
          }
        }

        const stepCost = dir[2] + (ny !== cur.y ? 0.35 : 0)
        const tentativeG = cur.g + stepCost
        if (existing) {
          if (tentativeG < existing.g) {
            existing.g = tentativeG
            existing.f = tentativeG + calcH(nx, ny, nz) * 1.25
            existing.parent = cur
            existing.depth = cur.depth + 1
            existing.firstX = cur.firstX !== null ? cur.firstX : nx
            existing.firstZ = cur.firstZ !== null ? cur.firstZ : nz
            if (existing.heapIdx >= 0) this._aStarDecreaseKey(heap, existing)
            else this._aStarPush(heap, existing)
          }
        } else {
          if (nodeMap.size >= effMaxNodes * 2) continue
          const nextNode = this._allocBfsNode(
            poolIdx++,
            nx, ny, nz,
            cur.depth + 1,
            cur.firstX !== null ? cur.firstX : nx,
            cur.firstZ !== null ? cur.firstZ : nz,
            cur
          )
          nextNode.g = tentativeG
          nextNode.f = tentativeG + calcH(nx, ny, nz) * 1.25
          nextNode.closed = false
          nextNode.heapIdx = -1
          nextNode.light = nLight
          nodeMap.set(k, nextNode)
          this._aStarPush(heap, nextNode)
        }
      }
    }

    this._bfsNodesLeft = Math.max(0, this._bfsNodesLeft - expanded)
    this._lastBfsMaxY = maxReachedY
    if (bestNode && bestNode !== startNode && bestNode.firstX !== null) {
      this._extractBfsPath(bestNode, startNode)
      return [bestNode.firstX + 0.5, bestNode.firstZ + 0.5]
    }
    return null
  }

  _extractBfsPath(endNode, startNode) {
    const rev = this._bfsRevNodesScratch
    rev.length = 0
    let cur = endNode
    while (cur && cur !== startNode) {
      rev.push(cur)
      cur = cur.parent
    }
    const path = this._lastBfsPath
    path.length = 0
    for (let i = rev.length - 1; i >= 0; i--) {
      const n = rev[i]
      path.push(n.x + 0.5, n.y, n.z + 0.5)
    }
  }

  _resolveCachedBfsTarget(world, m, dt, tx, ty, tz, maxNodes = 320, clearanceHalfW = 0, lightBlockThreshold = 0, elapsedTime = 0, reachDist = 0.62, repathDelay = 0.45) {
    if (!m.bfsTarget || m.bfsForceTimer > 0) {
      m.bfsPath = null
      m.bfsPathIdx = 0
    }
    m.bfsTimer -= dt
    const mx = m.position[0]
    const my = m.position[1]
    const mz = m.position[2]
    const path = m.bfsPath
    const effReach = Math.max(reachDist, 0.58)
    const reachDistSq = effReach * effReach
    if (path && m.bfsPathIdx < path.length) {
      const goalMoved = Math.abs(tx - m._bfsGoalX) > 2.6 || Math.abs(tz - m._bfsGoalZ) > 2.6 || Math.abs(ty - m._bfsGoalY) > 1.9
      while (m.bfsPathIdx < path.length) {
        const wx = path[m.bfsPathIdx]
        const wy = path[m.bfsPathIdx + 1]
        const wz = path[m.bfsPathIdx + 2]
        if (distSqXZ(wx, wz, mx, mz) < reachDistSq && m.bfsPathIdx + 3 < path.length) {
          m.bfsPathIdx += 3
          continue
        }
        break
      }
      // Lightweight path string-pulling so mobs glide smoothly around corners instead of zig-zagging
      if (lightBlockThreshold <= 0 && m.bfsPathIdx + 3 < path.length && Math.abs(path[m.bfsPathIdx + 1] - my) <= 1.05) {
        let bestAdvance = m.bfsPathIdx
        const maxLook = Math.min(path.length - 3, m.bfsPathIdx + 12)
        const pullHw = Math.max(0.28, clearanceHalfW)
        for (let li = m.bfsPathIdx + 3; li <= maxLook; li += 3) {
          if (Math.abs(path[li + 1] - my) > 1.05) break
          if (this.hasWalkClearance(world, mx, my, mz, path[li], path[li + 2], pullHw)) {
            bestAdvance = li
          } else {
            break
          }
        }
        if (bestAdvance > m.bfsPathIdx) m.bfsPathIdx = bestAdvance
      }
      if (m.bfsPathIdx < path.length && !(goalMoved && m.bfsTimer <= 0)) {
        const wx = path[m.bfsPathIdx]
        const wy = path[m.bfsPathIdx + 1]
        const wz = path[m.bfsPathIdx + 2]
        const reachedFinal = distSqXZ(wx, wz, mx, mz) < reachDistSq
        if (!reachedFinal && Math.abs(wy - my) <= 2.6) {
          if (!m.bfsTarget) m.bfsTarget = [wx, wz]
          else { m.bfsTarget[0] = wx; m.bfsTarget[1] = wz }
          return true
        }
      }
    }

    if (m.bfsTimer <= 0 || !m.bfsTarget || distSqXZ(m.bfsTarget[0], m.bfsTarget[1], mx, mz) < reachDistSq) {
      const urgent = distSqXZ(tx, tz, mx, mz) < 42
      if (!urgent && this._bfsUsedThisFrame >= 4) {
        m.bfsTimer = 0.05 + ((m.uid || 0) & 3) * 0.02
        return Boolean(m.bfsTarget)
      }
      this._bfsUsedThisFrame++
      m.bfsTimer = Math.max(repathDelay, 0.55) + ((m.uid || 0) & 7) * 0.025
      const step = this.findNextStepBFS(world, mx, my, mz, tx, ty, tz, maxNodes, clearanceHalfW, lightBlockThreshold, elapsedTime)
      m.bfsTarget = step
      if (step && this._lastBfsPath.length >= 3) {
        if (!m.bfsPath) m.bfsPath = []
        m.bfsPath.length = this._lastBfsPath.length
        for (let k = 0; k < this._lastBfsPath.length; k++) m.bfsPath[k] = this._lastBfsPath[k]
        m.bfsPathIdx = 0
        m._bfsGoalX = tx
        m._bfsGoalY = ty
        m._bfsGoalZ = tz
      } else {
        m.bfsPath = null
        m.bfsPathIdx = 0
      }
      return false
    }
    return true
  }

  pickElevatedSearchTarget(world, mob, targetX, targetY, targetZ, hw, h) {
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const baseY = Math.max(1, Math.floor(my + 0.2))
    const baseAngle = Math.atan2(mz - targetZ, mx - targetX)
    const dirAngles = [0.75, -0.75, 1.35, -1.35, 1.95, -1.95, 2.55, -2.55, 0.35, -0.35, Math.PI]
    let best = null
    let bestScore = -Infinity

    for (let attempt = 0; attempt < 20; attempt++) {
      const aOff = attempt < dirAngles.length ? dirAngles[attempt] : ((Math.random() - 0.5) * Math.PI * 2)
      const ang = baseAngle + aOff + (Math.random() - 0.5) * 0.45
      const r = 4.8 + Math.random() * 7.2
      const tx = mx + Math.cos(ang) * r
      const tz = mz + Math.sin(ang) * r
      const ix = Math.floor(tx)
      const iz = Math.floor(tz)
      const { cx, cz } = world.worldToChunk(ix, iz)
      if (!world.getChunk(cx, cz)) continue

      for (const dy of [2, 1, 0, -1]) {
        const cy = baseY + dy
        if (cy < 1 || cy >= CHUNK_HEIGHT - 2) continue
        if (!this.isNavCell(world, ix, cy, iz)) continue
        if (this.collidesAt(world, ix + 0.5, cy + 0.05, iz + 0.5, hw, h)) continue
        const dFromTarget = Math.hypot(ix + 0.5 - targetX, iz + 0.5 - targetZ)
        const dFromSelf = Math.hypot(ix + 0.5 - mx, iz + 0.5 - mz)
        if (dFromSelf < 2.2) continue
        let score = dy * 4.5 + Math.min(6.0, dFromSelf) * 0.6
        if (dFromTarget >= 3.2 && dFromTarget <= 11.5) score += 3.0
        else if (dFromTarget < 2.6) score -= 4.0
        if (score > bestScore) {
          bestScore = score
          best = [ix + 0.5, cy, iz + 0.5]
        }
        break
      }
    }
    return best
  }

  pickMemorySweepTarget(world, mob, centerX, centerY, centerZ, hw, h) {
    const baseY = this._resolveWaterNavY(world, centerX, centerY, centerZ)
    const curYaw = Number.isFinite(mob.yaw) ? mob.yaw : Math.random() * Math.PI * 2
    for (let attempt = 0; attempt < 18; attempt++) {
      const ang = curYaw + (Math.random() - 0.5) * Math.PI * 2
      const r = 2.5 + Math.random() * 6.5
      const tx = centerX + Math.sin(ang) * r
      const tz = centerZ + Math.cos(ang) * r
      const ix = Math.floor(tx)
      const iz = Math.floor(tz)
      const { cx, cz } = world.worldToChunk(ix, iz)
      if (!world.getChunk(cx, cz)) continue
      for (const dy of [0, 1, -1, 2, -2]) {
        const cy = baseY + dy
        if (cy < 1 || cy >= CHUNK_HEIGHT - 2) continue
        if (
          this.isNavCell(world, ix, cy, iz) &&
          !this.collidesAt(world, ix + 0.5, cy + 0.05, iz + 0.5, hw, h)
        ) {
          return [ix + 0.5, cy, iz + 0.5]
        }
      }
    }
    return null
  }

  getWormBlackoutZones(world = null) {
    const out = this._blackoutZonesScratch
    out.length = 0
    if (world && world.dimension && world.dimension !== 'substructure') return out
    const pool = this._blackoutZonePool
    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (!m || m.isDying || m.id !== 'hollow_maw') continue
      const radius = m.def?.blackoutRadius ?? 11.5
      if (radius <= 0.5) continue
      const z = pool[out.length]
      z[0] = m.position[0]
      z[1] = m.position[1] + 1.5
      z[2] = m.position[2]
      z[3] = radius
      out.push(z)
      if (out.length >= 4) break
    }
    return out
  }

  resolvePreferredSpawnY(world, sx, sz, targetY, isIndoorRestricted = false, mobH = 2.0, minY = null, maxY = null) {
    if (!world) return 0
    const ix = Math.floor(sx)
    const iz = Math.floor(sz)
    const defaultMaxY = world.isModded
      ? CHUNK_HEIGHT - 2
      : Math.min(CHUNK_HEIGHT - 2, (world.roofTopY ?? ROOF_TOP_Y) + 2)
    const hasMinBound = Number.isFinite(minY)
    const hasMaxBound = Number.isFinite(maxY)
    const startY = hasMinBound ? Math.max(1, Math.floor(minY)) : 1
    const maxScanY = hasMaxBound ? Math.min(defaultMaxY, Math.floor(maxY) + 1) : defaultMaxY
    const waterId = Registry.getBlockNum('water')
    const hasPrefY = Number.isFinite(targetY)
    let bestY = -1
    let bestDiff = Infinity
    for (let y = startY; y < maxScanY; y++) {
      const b = world.getBlockInt(ix, y, iz)
      const bUp = world.getBlockInt(ix, y + 1, iz)
      if (waterId && (b === waterId || bUp === waterId)) continue
      if (!world.isSolidInt(ix, y - 1, iz) || world.isSolidInt(ix, y, iz) || world.isSolidInt(ix, y + 1, iz)) continue
      if (!this.isWalkableCell(world, ix, y, iz)) continue
      if (isIndoorRestricted && !this.hasIndoorCeilingAbove(world, ix, y, iz, mobH)) continue
      if (!hasPrefY) return y
      const diff = Math.abs(y - targetY)
      if (diff < bestDiff) {
        bestDiff = diff
        bestY = y
      }
    }
    if (hasMinBound || hasMaxBound) return bestY
    return bestY > 0 ? bestY : world.getSurfaceHeight(sx, sz)
  }

  trySpawnRedWarden(world, player, redAlarmHeat = 0, elapsedTime = 0) {
    if (!world || !player?.position || redAlarmHeat < 35) return null
    const def = Registry.getEntity('warden')
    if (!def) return null
    const px = player.position[0]
    const py = player.position[1]
    const pz = player.position[2]
    if (world.getBiome(px, pz) !== 'red') return null

    for (let i = 0; i < this.mobs.length; i++) {
      const em = this.mobs[i]
      if (em && !em.isDying && em.id === 'warden') return null
    }

    const hw = (def.hitbox?.width ?? 0.80) * 0.5
    const h = def.hitbox?.height ?? 2.45
    const indoorRestricted = this.isIndoorRoofRestrictedSpawn(world, 'red')
    for (let attempt = 0; attempt < 18; attempt++) {
      const angle = Math.random() * Math.PI * 2
      const dist = 20 + Math.random() * 18
      const sx = Math.floor(px + Math.cos(angle) * dist) + 0.5
      const sz = Math.floor(pz + Math.sin(angle) * dist) + 0.5
      if (typeof world.isWithinBounds === 'function' && !world.isWithinBounds(sx, sz)) continue
      const chunkCoords = world.worldToChunk(sx, sz)
      if (!world.getChunk(chunkCoords.cx, chunkCoords.cz)) continue
      if (world.getBiome(sx, sz) !== 'red') continue
      const sy = this.resolvePreferredSpawnY(world, sx, sz, py, indoorRestricted, h)
      const ix = Math.floor(sx)
      const iz = Math.floor(sz)
      if (!this.isWalkableCell(world, ix, sy, iz)) continue
      if (indoorRestricted && !this.hasIndoorCeilingAbove(world, ix, sy, iz, h)) continue
      if (this.collidesAt(world, sx, sy, sz, hw, h)) continue

      const spawned = this.spawnMob('warden', sx, sy, sz, null, {
        preventDespawn: false,
      })
      if (spawned) {
        spawned.lastKnownTargetPos = [player.position[0], player.position[1], player.position[2]]
        spawned.lostSightTimer = 10.0
        spawned.isAggro = true
        spawned._wardenCalmTimer = 0
        spawned._wardenNextStepDist = 1.4
        return spawned
      }
    }
    return null
  }

  triggerRedStrobeFlare(originPos, audio = null, particles = null) {
    if (!Array.isArray(originPos) || originPos.length < 3) return { stunnedWardens: 0, banishedStalkers: 0, stunnedOthers: 0 }
    const ox = originPos[0]
    const oy = originPos[1]
    const oz = originPos[2]
    let stunnedWardens = 0
    let banishedStalkers = 0
    let stunnedOthers = 0

    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const m = this.mobs[i]
      if (!m || m.isDying) continue
      const d = Math.hypot(m.position[0] - ox, m.position[2] - oz)
      const dy = Math.abs((m.position[1] || 0) - oy)
      if (dy > 7.5) continue
      if (m.id === 'warden' && d <= 28) {
        m.wardenStunTimer = Math.max(m.wardenStunTimer || 0, 5.5)
        m.isFrozen = true
        m.isAggro = false
        m.velocity[0] = 0
        m.velocity[2] = 0
        stunnedWardens++
        this._play3D(audio, 'warden_stun', m.position, { volume: 0.92, pitchMin: 0.94, pitchMax: 1.06, maxDistance: 36 })
        if (particles) {
          particles.spawnEffect('electrical_spark', [m.position[0], m.position[1] + 1.4, m.position[2]], { count: 14 })
        }
      } else if (m.id === 'vance_boss' && d <= 28) {
        m.wardenStunTimer = Math.max(m.wardenStunTimer || 0, 4.0)
        m.vanceStunCancelled = true
        m.isFrozen = true
        m.isAggro = false
        m.velocity[0] = 0
        m.velocity[2] = 0
        stunnedWardens++
        this._play3D(audio, 'vance_hurt', m.position, { volume: 0.95, pitchMin: 0.95, pitchMax: 1.04, maxDistance: 44 })
        if (particles) {
          particles.spawnEffect('electrical_spark', [m.position[0], m.position[1] + 1.5, m.position[2]], { count: 22 })
          particles.spawnEffect('muzzle_flash', [m.position[0], m.position[1] + 1.4, m.position[2]], { count: 6 })
        }
      } else if ((m.id === 'stalker' || m.def?.senseMode === 'stalk_ambush') && d <= 18) {
        this._play3D(audio, m.def?.sounds?.burn || 'stalker_burn', m.position, { volume: 0.85, pitchMin: 0.95, pitchMax: 1.1, maxDistance: 28 })
        if (particles) {
          particles.spawnEffect('smoke_puff', [m.position[0], m.position[1] + 0.9, m.position[2]], { count: 10 })
        }
        this._removeMobAt(i)
        banishedStalkers++
      } else if (m.def?.hostile !== false && d <= 14) {
        m.fleeTimer = Math.max(m.fleeTimer || 0, 2.8)
        m.fleeThreatPos = [ox, oy, oz]
        stunnedOthers++
      }
    }
    return { stunnedWardens, banishedStalkers, stunnedOthers }
  }

  isIndoorRoofRestrictedSpawn(world, biome) {
    if (!world) return false
    const dim = world.dimension || 'main'
    if (dim !== 'main' && dim !== 'substructure') return false
    if (!biome || biome === 'forest' || biome === 'suburb') return false
    if (Registry.isOutdoorBiome(biome)) return false
    return true
  }

  hasIndoorCeilingAbove(world, ix, spawnY, iz, entityHeight = 1.8) {
    if (!world) return false
    const roofTopY = world.roofTopY ?? (world.dimension === 'substructure' ? 12 : ROOF_TOP_Y)
    if (spawnY >= roofTopY) return false
    const minCeilY = Math.max(1, Math.floor(spawnY + Math.max(1.5, entityHeight)))
    for (let cy = minCeilY; cy < CHUNK_HEIGHT; cy++) {
      if (world.isSolid(ix, cy, iz)) return true
    }
    return false
  }

  _trySpawnHotelIntersectionBoss(world, def, playersList, elapsedTime) {
    if (!world || world.dimension !== 'substructure') return 0
    if (typeof world.hasHotelCorridorNS !== 'function' || typeof world.hasHotelCorridorEW !== 'function') return 0
    if (!(world.spawnedWormAreas instanceof Set)) {
      world.spawnedWormAreas = new Set()
    }
    const rules = def.spawnRules || {}
    const maxCap = rules.maxCount ?? 3
    let currentCount = 0
    for (let i = 0; i < this.mobs.length; i++) {
      const em = this.mobs[i]
      if (em && !em.isDying && em.id === def.id) currentCount++
    }
    if (currentCount >= maxCap) return 0

    const areaCells = Math.max(2, rules.areaCells ?? 4)
    const minPlayerDist = rules.minDistFromPlayer ?? 22
    const maxPlayerDist = rules.maxDistFromPlayer ?? 68
    const minSpawnDist = rules.minDistFromSpawn ?? 28
    const minSep = rules.minSeparation ?? 72
    const CELL_SIZE = 24
    const hw = (def.hitbox?.width ?? 2.7) * 0.5
    const h = def.hitbox?.height ?? 3.2
    let spawnedCount = 0

    for (let pIdx = 0; pIdx < playersList.length && currentCount < maxCap; pIdx++) {
      const p = playersList[pIdx]
      if (!p?.position) continue
      const px = p.position[0]
      const pz = p.position[2]
      const baseHx = Math.floor((px + 12) / CELL_SIZE)
      const baseHz = Math.floor((pz + 12) / CELL_SIZE)

      for (let dHx = -3; dHx <= 3 && currentCount < maxCap; dHx++) {
        for (let dHz = -3; dHz <= 3 && currentCount < maxCap; dHz++) {
          const hx = baseHx + dHx
          const hz = baseHz + dHz
          if (hx === 0 && hz === 0) continue
          if (typeof world.isSubstructureMacroCell === 'function' && world.isSubstructureMacroCell(hx, hz)) continue
          if (!world.hasHotelCorridorNS(hx, hz) || !world.hasHotelCorridorEW(hx, hz)) continue

          const areaKey = `${Math.floor(hx / areaCells)},${Math.floor(hz / areaCells)}`
          if (world.spawnedWormAreas.has(areaKey)) continue

          const subFloorY = world.floorY ?? FLOOR_Y
          const sx = hx * CELL_SIZE
          const sy = subFloorY + 2.0
          const sz = hz * CELL_SIZE
          if (typeof world.isWithinBounds === 'function' && !world.isWithinBounds(sx, sz)) continue
          if (distSqXZ(sx, sz, 0, 6) < minSpawnDist * minSpawnDist) continue
          if (world.getBiome(sx, sz) !== 'hotel') continue

          const cCenter = world.worldToChunk(sx, sz)
          const cMin = world.worldToChunk(sx - 2, sz - 2)
          const cMax = world.worldToChunk(sx + 2, sz + 2)
          if (
            !world.getChunk(cCenter.cx, cCenter.cz) ||
            !world.getChunk(cMin.cx, cMin.cz) ||
            !world.getChunk(cMax.cx, cMax.cz)
          ) {
            continue
          }

          let tooClose = false
          let withinAny = false
          for (let q = 0; q < playersList.length; q++) {
            const qp = playersList[q]
            if (!qp?.position) continue
            const pd = Math.hypot(sx - qp.position[0], sz - qp.position[2])
            if (pd < minPlayerDist) {
              tooClose = true
              break
            }
            if (pd <= maxPlayerDist) withinAny = true
          }
          if (tooClose || !withinAny) continue

          let tooNearOther = false
          this._forEachMobNear(sx, sz, minSep, (em) => {
            if (tooNearOther || !em || em.isDying || em.id !== def.id) return
            if (distSqXZ(em.position[0], em.position[2], sx, sz) < minSep * minSep) {
              tooNearOther = true
            }
          })
          if (tooNearOther) continue

          if (!world.isSolid(Math.floor(sx), subFloorY, Math.floor(sz))) continue
          if (!this.hasIndoorCeilingAbove(world, Math.floor(sx), sy, Math.floor(sz), h)) continue
          if (this.collidesAt(world, sx, sy, sz, hw, h)) continue

          const dirs = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5]
          const initYaw = dirs[Math.floor(Math.random() * dirs.length)]
          const worm = this.spawnMob(def.id, sx, sy, sz, null, {
            yaw: initYaw,
            mawAreaKey: areaKey,
            mawAwakened: false,
          })
          if (worm) {
            world.spawnedWormAreas.add(areaKey)
            currentCount++
            spawnedCount++
          }
        }
      }
    }
    return spawnedCount
  }

  _resolveLocomotionAnimState(m, def, assets, animNames, vy, isRunningEligible) {
    if (m.isCuddlingBed && this._getExactStateAnim(assets, m.id, animNames, 'sleep_cuddle')) {
      m._locoAnimState = 'sleep_cuddle'
      return 'sleep_cuddle'
    }
    if (m.stalkPhase === 'jumpscare' && this._getExactStateAnim(assets, m.id, animNames, 'jumpscare')) {
      m._locoAnimState = 'jumpscare'
      return 'jumpscare'
    }
    if (m.spiderPhase === 'face_grab' && this._getExactStateAnim(assets, m.id, animNames, 'face_grab')) {
      m._locoAnimState = 'face_grab'
      return 'face_grab'
    }
    if (m.isLungePrep && this._getExactStateAnim(assets, m.id, animNames, 'lunge_prep')) {
      m._locoAnimState = 'lunge_prep'
      return 'lunge_prep'
    }
    if (m.spiderPhase === 'lunge' && m.lungeAirTimer > 0 && this._getExactStateAnim(assets, m.id, animNames, 'lunge')) {
      m._locoAnimState = 'lunge'
      return 'lunge'
    }
    if (m.isFrozen && this._getExactStateAnim(assets, m.id, animNames, 'frozen')) {
      m._locoAnimState = 'frozen'
      return 'frozen'
    }
    if (m.inWater && !def.floating && def.canSwim !== false && !(def.canClimb && m.climbAttached)) {
      const prevLoco = m._locoAnimState || 'idle'
      if (this._isHumanoidSwimmer(m.id, def) && this._getSwimAnim(assets, m.id, animNames, def)) {
        const submergence = m.waterSubmergence ?? 0
        const buoyantSwimState = !m.onGround || submergence >= 0.54
        const baseSpd = def.speed ?? 3.4
        if (buoyantSwimState) {
          const swimEnter = 0.30
          const swimExit = 0.14
          const activelySwimming = prevLoco === 'swim'
            ? m.groundSpeed > swimExit
            : m.groundSpeed > swimEnter
          if (activelySwimming) {
            m._locoAnimState = 'swim'
            return 'swim'
          }
          if (this._getFloatAnim(assets, m.id, animNames, def)) {
            m._locoAnimState = 'float'
            return 'float'
          }
          m._locoAnimState = 'idle'
          return 'idle'
        }
        // Standing on shallow pool bottom: only swim when sprinting/chasing fast, otherwise walk/idle
        if (isRunningEligible && m.groundSpeed > baseSpd * 1.15) {
          m._locoAnimState = 'swim'
          return 'swim'
        }
      } else {
        // Non-humanoids float buoyantly and paddle rather than playing falling/airborne loops
        const paddleThreshEnter = 0.26
        const paddleThreshExit = 0.14
        if (prevLoco === 'walk' ? m.groundSpeed > paddleThreshExit : m.groundSpeed > paddleThreshEnter) {
          m._locoAnimState = 'walk'
          return 'walk'
        }
        m._locoAnimState = 'idle'
        return 'idle'
      }
    }
    if (!m.onGround && !def.floating && !(def.canClimb && m.climbAttached)) {
      if (vy > 0.65 && this._getExactStateAnim(assets, m.id, animNames, 'jump')) {
        m._locoAnimState = 'jump'
        return 'jump'
      }
      if (this._getExactStateAnim(assets, m.id, animNames, 'airborne')) {
        m._locoAnimState = 'airborne'
        return 'airborne'
      }
      if (this._getExactStateAnim(assets, m.id, animNames, 'jump')) {
        m._locoAnimState = 'jump'
        return 'jump'
      }
    }
    const baseSpd = def.speed ?? 3.5
    const runEnter = baseSpd * 1.12
    const runExit = baseSpd * 0.92
    const prevLoco = m._locoAnimState || 'idle'
    const hasRun = Boolean(this._getExactStateAnim(assets, m.id, animNames, 'run'))
    const walkThreshEnter = 0.34
    const walkThreshExit = 0.16

    if (m.landAnimTimer > 0 && m.groundSpeed <= walkThreshEnter && this._getExactStateAnim(assets, m.id, animNames, 'land')) {
      m._locoAnimState = 'land'
      return 'land'
    }
    if (
      hasRun &&
      isRunningEligible &&
      (prevLoco === 'run' ? m.groundSpeed > runExit : m.groundSpeed > runEnter)
    ) {
      m._locoAnimState = 'run'
      return 'run'
    }
    if (prevLoco === 'walk' || prevLoco === 'run' ? m.groundSpeed > walkThreshExit : m.groundSpeed > walkThreshEnter) {
      m._locoAnimState = 'walk'
      return 'walk'
    }
    if (m.id === 'faceling' && m.facelingState === 'arcade_play' && this._getExactStateAnim(assets, m.id, animNames, 'arcade')) {
      m._locoAnimState = 'arcade'
      return 'arcade'
    }
    if (m.id === 'partygoer' && !m.isAggro) {
      if (m.partyState === 'party_stare' && this._getExactStateAnim(assets, m.id, animNames, 'party_stare')) {
        m._locoAnimState = 'party_stare'
        return 'party_stare'
      }
      if (m.partyState === 'party_crowd' && this._getExactStateAnim(assets, m.id, animNames, 'party_crowd')) {
        m._locoAnimState = 'party_crowd'
        return 'party_crowd'
      }
    }
    m._locoAnimState = 'idle'
    return 'idle'
  }

  findReachableSpawnNearPlayer(world, px, py, pz, entityId = 'mailman', options = {}) {
    if (!world) return [px + 3, py, pz + 3]
    const def = Registry.getEntity(entityId)
    const hw = (def?.hitbox?.width ?? 0.65) * 0.5
    const h = def?.hitbox?.height ?? 1.85

    const minDist = options.minDist ?? 5.5
    const idealDist = options.idealDist ?? 8.5
    const maxDist = options.maxDist ?? 13.5
    const maxNodes = options.maxNodes ?? 680

    const baseX = Math.floor(px)
    const baseY = Math.max(1, Math.min(CHUNK_HEIGHT - 3, Math.floor(py + 0.2)))
    const baseZ = Math.floor(pz)

    // Locate the best walkable seed cell near the player (supporting jumping, slabs, desks, flying slightly above ground)
    let seedX = 0, seedY = 0, seedZ = 0, hasSeed = false
    let bestSeedScore = Infinity
    for (let r = 0; r <= 7; r++) {
      if (hasSeed && bestSeedScore < 1000 && r > 3) break
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const ix = baseX + dx
          const iz = baseZ + dz
          if (typeof world.isWithinBounds === 'function' && !world.isWithinBounds(ix + 0.5, iz + 0.5)) continue
          if (world.dimension === 'dream' && typeof world.isDreamVoidHole === 'function' && world.isDreamVoidHole(ix, iz)) continue
          const { cx, cz } = world.worldToChunk(ix, iz)
          if (!world.getChunk(cx, cz)) continue
          for (let dy = 0; dy <= 8; dy++) {
            for (let side = 0; side < (dy === 0 ? 1 : 2); side++) {
              const iy = dy === 0 ? baseY : (side === 0 ? baseY - dy : baseY + dy)
              if (iy < 1 || iy >= CHUNK_HEIGHT - 2) continue
              if (!this.isWalkableCell(world, ix, iy, iz)) continue
              if (this.collidesAt(world, ix + 0.5, iy, iz + 0.5, hw, h)) continue
              const cellRestricted = this.isIndoorRoofRestrictedSpawn(world, world.getBiome(ix + 0.5, iz + 0.5))
              const aboveRoofPenalty = (cellRestricted && !this.hasIndoorCeilingAbove(world, ix, iy, iz, h)) ? 5000 : 0
              const roofPenalty = (baseY < 8 && iy >= 8 ? 1000 : 0) + aboveRoofPenalty
              const score = dx * dx + dz * dz + Math.abs(iy - baseY) * 1.5 + roofPenalty
              if (score < bestSeedScore) {
                bestSeedScore = score
                seedX = ix; seedY = iy; seedZ = iz; hasSeed = true
              }
            }
          }
        }
      }
      if (hasSeed && bestSeedScore < 1000) break
    }

    if (hasSeed) {
      const visited = this._bfsVisited
      const queue = this._bfsQueue
      visited.clear()
      queue.length = 0
      visited.add(bfsCellKey(seedX, seedY, seedZ))
      let poolIdx = 0
      queue.push(this._allocBfsNode(poolIdx++, seedX, seedY, seedZ, 0, null, null, null))

      let bestInBandX = 0, bestInBandY = 0, bestInBandZ = 0, hasBestInBand = false
      let bestInBandErr = Infinity
      let bestMidX = 0, bestMidY = 0, bestMidZ = 0, hasBestMid = false
      let bestMidErr = Infinity
      let bestNearX = 0, bestNearY = 0, bestNearZ = 0, hasBestNear = false
      let bestNearDist = -Infinity

      let head = 0
      while (head < queue.length && visited.size < maxNodes) {
        const cur = queue[head++]
        const cxPos = cur.x + 0.5
        const czPos = cur.z + 0.5
        const dist = Math.hypot(cxPos - px, czPos - pz)

        if (cur.depth > 0 && !this.collidesAt(world, cxPos, cur.y, czPos, hw, h)) {
          const cellRestricted = this.isIndoorRoofRestrictedSpawn(world, world.getBiome(cxPos, czPos))
          const aboveRoofPenalty = (cellRestricted && !this.hasIndoorCeilingAbove(world, cur.x, cur.y, cur.z, h)) ? 5000 : 0
          const roofPenalty = (baseY < 8 && cur.y >= 8 ? 1000 : 0) + aboveRoofPenalty
          const voidPenalty = world.dimension === 'dream' && typeof world.isDreamVoidHole === 'function' && world.isDreamVoidHole(cur.x, cur.z)
            ? 500
            : 0
          if (dist >= minDist && dist <= maxDist) {
            const err = Math.abs(dist - idealDist) + roofPenalty + voidPenalty
            if (err < bestInBandErr) {
              bestInBandErr = err
              bestInBandX = cxPos; bestInBandY = cur.y; bestInBandZ = czPos; hasBestInBand = true
            }
          } else if (dist >= 2.2) {
            const err = Math.abs(dist - idealDist) + roofPenalty + voidPenalty
            if (err < bestMidErr) {
              bestMidErr = err
              bestMidX = cxPos; bestMidY = cur.y; bestMidZ = czPos; hasBestMid = true
            }
          } else {
            const nearScore = dist - roofPenalty - voidPenalty
            if (nearScore > bestNearDist) {
              bestNearDist = nearScore
              bestNearX = cxPos; bestNearY = cur.y; bestNearZ = czPos; hasBestNear = true
            }
          }
        }

        if (cur.depth >= 24) continue

        for (let d = 0; d < 4; d++) {
          const nx = cur.x + BFS_DIRS[d][0]
          const nz = cur.z + BFS_DIRS[d][1]
          if (typeof world.isWithinBounds === 'function' && !world.isWithinBounds(nx + 0.5, nz + 0.5)) continue
          const { cx, cz } = world.worldToChunk(nx, nz)
          if (!world.getChunk(cx, cz)) continue

          const ny = this._stepBfsNeighborY(world, cur.x, cur.y, cur.z, nx, nz, 0, false)
          if (ny < 0) continue
          const k = bfsCellKey(nx, ny, nz)
          if (visited.has(k)) continue
          visited.add(k)
          queue.push(this._allocBfsNode(poolIdx++, nx, ny, nz, cur.depth + 1, null, null, null))
        }
      }

      if (hasBestInBand && (bestInBandErr < 1000 || ((!hasBestMid || bestMidErr >= 1000) && (!hasBestNear || bestNearDist < -500)))) {
        return [bestInBandX, bestInBandY, bestInBandZ]
      }
      if (hasBestMid && (bestMidErr < 1000 || !hasBestNear || bestNearDist < -500)) {
        return [bestMidX, bestMidY, bestMidZ]
      }
      if (hasBestNear) return [bestNearX, bestNearY, bestNearZ]
      return [seedX + 0.5, seedY, seedZ + 0.5]
    }

    // Ultimate fallback if player is floating with no ground nearby
    const clampedY = Math.max(1, Math.min(CHUNK_HEIGHT - 3, py))
    const baseSafe =
      (typeof world.isWithinBounds !== 'function' || world.isWithinBounds(px, pz)) &&
      !(world.dimension === 'dream' && typeof world.isDreamVoidHole === 'function' && world.isDreamVoidHole(baseX, baseZ))
    if (baseSafe && this.isWalkableCell(world, baseX, Math.floor(clampedY), baseZ) && !this.collidesAt(world, px, clampedY, pz, hw, h)) {
      return [px, clampedY, pz]
    }
    const surfY = world.getSurfaceHeight(px, pz)
    const surfRestricted = this.isIndoorRoofRestrictedSpawn(world, world.getBiome(px, pz))
    if (
      baseSafe &&
      !(py < 8 && surfY >= 8) &&
      (!surfRestricted || this.hasIndoorCeilingAbove(world, baseX, surfY, baseZ, h)) &&
      !this.collidesAt(world, px, surfY, pz, hw, h)
    ) {
      return [px, surfY, pz]
    }
    for (let r = 1; r <= 6; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const ix = baseX + dx
          const iz = baseZ + dz
          const tx = ix + 0.5
          const tz = iz + 0.5
          if (typeof world.isWithinBounds === 'function' && !world.isWithinBounds(tx, tz)) continue
          if (world.dimension === 'dream' && typeof world.isDreamVoidHole === 'function' && world.isDreamVoidHole(ix, iz)) continue
          if (this.isWalkableCell(world, ix, baseY, iz) && !this.collidesAt(world, tx, baseY, tz, hw, h)) {
            return [tx, baseY, tz]
          }
        }
      }
    }
    for (let r = 1; r <= 6; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const tx = baseX + dx + 0.5
          const tz = baseZ + dz + 0.5
          if (typeof world.isWithinBounds === 'function' && !world.isWithinBounds(tx, tz)) continue
          if (!this.collidesAt(world, tx, clampedY, tz, hw, h)) {
            return [tx, clampedY, tz]
          }
        }
      }
    }
    return [px, clampedY, pz]
  }

  evaluateFlashlightOnMob(world, mob, mobHeight, flashlight) {
    if (!flashlight || !flashlight.active || !flashlight.pos || !flashlight.dir) return 0
    const range = flashlight.range ?? 22
    const dirLen = Math.hypot(flashlight.dir[0], flashlight.dir[1], flashlight.dir[2]) || 1
    const fdx = flashlight.dir[0] / dirLen
    const fdy = flashlight.dir[1] / dirLen
    const fdz = flashlight.dir[2] / dirLen
    const tx = mob.position[0]
    const tz = mob.position[2]
    let bestScore = 0
    for (let s = 0; s < FLASHLIGHT_SAMPLE_FRACS.length; s++) {
      const ty = mob.position[1] + mobHeight * FLASHLIGHT_SAMPLE_FRACS[s]
      const dx = tx - flashlight.pos[0]
      const dy = ty - flashlight.pos[1]
      const dz = tz - flashlight.pos[2]
      const dist = Math.hypot(dx, dy, dz)
      if (dist > range) continue
      if (dist < 0.05) return 1.0

      const invD = 1 / dist
      const dot = (dx * invD) * fdx + (dy * invD) * fdy + (dz * invD) * fdz
      if (dot < 0.78) continue
      if (!this.hasLineOfSight(world, flashlight.pos[0], flashlight.pos[1], flashlight.pos[2], tx, ty, tz)) {
        continue
      }
      const cone = Math.min(1, Math.max(0, (dot - 0.78) / (0.95 - 0.78)))
      const atten = Math.max(0, 1 - dist / range)
      const score = cone * (0.45 + 0.75 * atten)
      if (score > bestScore) bestScore = score
      if (s === 0 && bestScore >= 0.35) break
    }
    if (bestScore < 0.14 && Math.abs(mob.stalkPeekTilt || 0) > 10 && (mob.stalkPeekDirX || mob.stalkPeekDirZ)) {
      const ptx = tx + mob.stalkPeekDirX * 0.58
      const pty = mob.position[1] + mobHeight * 0.76
      const ptz = tz + mob.stalkPeekDirZ * 0.58
      const pdx = ptx - flashlight.pos[0]
      const pdy = pty - flashlight.pos[1]
      const pdz = ptz - flashlight.pos[2]
      const pdist = Math.hypot(pdx, pdy, pdz)
      if (pdist <= range && pdist >= 0.05) {
        const invPD = 1 / pdist
        const pdot = (pdx * invPD) * fdx + (pdy * invPD) * fdy + (pdz * invPD) * fdz
        if (pdot >= 0.78 && this.hasLineOfSight(world, flashlight.pos[0], flashlight.pos[1], flashlight.pos[2], ptx, pty, ptz)) {
          const pcone = Math.min(1, Math.max(0, (pdot - 0.78) / (0.95 - 0.78)))
          const patten = Math.max(0, 1 - pdist / range)
          const pscore = pcone * (0.45 + 0.75 * patten)
          if (pscore > bestScore) bestScore = pscore
        }
      }
    }
    return bestScore
  }

  _findAwayStepBFS(world, sx, sy, sz, awayX, awayZ, prevDirX, prevDirZ, maxNodes, elapsedTime, scoreDarkness) {
    if (this._bfsSearchesLeft <= 0 || this._bfsNodesLeft < 24) return null
    const effMaxNodes = Math.min(maxNodes, this._bfsNodesLeft)
    this._bfsSearchesLeft--

    const startX = Math.floor(sx)
    const startY = this._resolveWaterNavY(world, sx, sy, sz)
    const startZ = Math.floor(sz)

    const visited = this._bfsVisited
    const queue = this._bfsQueue
    visited.clear()
    queue.length = 0
    visited.add(bfsCellKey(startX, startY, startZ))
    let poolIdx = 0
    queue.push(this._allocBfsNode(poolIdx++, startX, startY, startZ, 0, null, null, null))

    let bestNode = null
    let bestScore = -Infinity

    let head = 0
    while (head < queue.length && visited.size < effMaxNodes) {
      const cur = queue[head++]
      if (cur.depth > 0) {
        const cx = cur.x + 0.5
        const cz = cur.z + 0.5
        const awayDist = Math.hypot(cx - awayX, cz - awayZ)
        const stepX = cx - sx
        const stepZ = cz - sz
        const stepLen = Math.hypot(stepX, stepZ) || 1
        const inertiaDot = (stepX / stepLen) * prevDirX + (stepZ / stepLen) * prevDirZ
        let score
        if (scoreDarkness) {
          const cellLight = this.evaluateLightLevel(world, cx, cur.y, cz, elapsedTime)
          const darknessBonus = (1.0 - Math.min(1.2, cellLight)) * 11.0
          score = awayDist * 1.15 + darknessBonus + cur.depth * 0.45 + inertiaDot * 1.4
        } else {
          score = awayDist * 1.25 + cur.depth * 0.55 + inertiaDot * 1.6
        }
        if (score > bestScore) {
          bestScore = score
          bestNode = cur
        }
      }

      for (let d = 0; d < 4; d++) {
        const nx = cur.x + BFS_DIRS[d][0]
        const nz = cur.z + BFS_DIRS[d][1]
        const ny = this._stepBfsNeighborY(world, cur.x, cur.y, cur.z, nx, nz)
        if (ny < 0) continue
        const k = bfsCellKey(nx, ny, nz)
        if (visited.has(k)) continue
        visited.add(k)
        queue.push(this._allocBfsNode(
          poolIdx++,
          nx, ny, nz,
          cur.depth + 1,
          cur.firstX !== null ? cur.firstX : nx,
          cur.firstZ !== null ? cur.firstZ : nz,
          cur
        ))
      }
    }

    this._bfsNodesLeft = Math.max(0, this._bfsNodesLeft - visited.size)
    this._lastBfsPath.length = 0
    if (bestNode && bestNode.firstX !== null) {
      this._extractBfsPath(bestNode, queue[0])
      let anchor = bestNode
      while (anchor && anchor.depth > 1) {
        if (
          anchor.y === startY &&
          this.hasWalkClearance(world, sx, sy, sz, anchor.x + 0.5, anchor.z + 0.5, 0.34)
        ) {
          return [anchor.x + 0.5, anchor.z + 0.5]
        }
        anchor = anchor.parent
      }
      return [bestNode.firstX + 0.5, bestNode.firstZ + 0.5]
    }
    return null
  }

  _resolveCachedAwayBfsTarget(world, m, dt, threatX, threatZ, awayTargetField, awayPathField, awayIdxField, prevDirX, prevDirZ, maxNodes, elapsedTime, scoreDarkness) {
    const mx = m.position[0]
    const my = m.position[1]
    const mz = m.position[2]
    const path = m[awayPathField]
    if (path && m[awayIdxField] < path.length) {
      while (m[awayIdxField] < path.length) {
        const wx = path[m[awayIdxField]]
        const wz = path[m[awayIdxField] + 2]
        if (distSqXZ(wx, wz, mx, mz) < 0.2025 && m[awayIdxField] + 3 < path.length) {
          m[awayIdxField] += 3
          continue
        }
        break
      }
      if (m[awayIdxField] < path.length) {
        const wx = path[m[awayIdxField]]
        const wy = path[m[awayIdxField] + 1]
        const wz = path[m[awayIdxField] + 2]
        if (distSqXZ(wx, wz, mx, mz) >= 0.2025 && Math.abs(wy - my) <= 2.6) {
          if (!m[awayTargetField]) m[awayTargetField] = [wx, wz]
          else { m[awayTargetField][0] = wx; m[awayTargetField][1] = wz }
          return m[awayTargetField]
        }
      }
    }
    const step = this._findAwayStepBFS(world, mx, my, mz, threatX, threatZ, prevDirX, prevDirZ, maxNodes, elapsedTime, scoreDarkness)
    m[awayTargetField] = step
    if (step && this._lastBfsPath.length >= 3) {
      if (!m[awayPathField]) m[awayPathField] = []
      m[awayPathField].length = this._lastBfsPath.length
      for (let k = 0; k < this._lastBfsPath.length; k++) m[awayPathField][k] = this._lastBfsPath[k]
      m[awayIdxField] = 0
    } else {
      m[awayPathField] = null
      m[awayIdxField] = 0
    }
    return step
  }

  findDarkEscapeStepBFS(world, sx, sy, sz, threatX, threatZ, elapsedTime, prevDirX = 0, prevDirZ = 0, maxNodes = 96) {
    return this._findAwayStepBFS(world, sx, sy, sz, threatX, threatZ, prevDirX, prevDirZ, maxNodes, elapsedTime, true)
  }

  findLeaveStepBFS(world, sx, sy, sz, awayX, awayZ, prevDirX = 0, prevDirZ = 0, maxNodes = 160) {
    return this._findAwayStepBFS(world, sx, sy, sz, awayX, awayZ, prevDirX, prevDirZ, maxNodes, 0, false)
  }

  pickSmartWanderDir(world, mob, hw, h, elapsedTime = 0) {
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const baseAngle = Math.random() * Math.PI * 2
    const iy = this._resolveWaterNavY(world, mx, my, mz)
    const preferDark = Boolean(mob?.def?.preferDark)
    const preferSidewalk = Boolean(world?.dimension === 'prologue' && mob?.prologueRole && mob.prologueRole !== 'lab_tech')
    const sidewalkId = preferSidewalk ? (Registry.getBlockNum('sidewalk') || 0) : 0
    const asphaltId = preferSidewalk ? (Registry.getBlockNum('asphalt') || 0) : 0
    for (let pass = 0; pass < 2; pass++) {
      const checkDist = pass === 0 ? 2.1 : 1.05
      let bestDir = null
      let bestScore = -Infinity
      for (let a = 0; a < 8; a++) {
        const angle = baseAngle + (a * Math.PI) / 4
        const dx = Math.cos(angle)
        const dz = Math.sin(angle)
        const tx = mx + dx * checkDist
        const tz = mz + dz * checkDist
        const tix = Math.floor(tx)
        const tiz = Math.floor(tz)
        if (
          this.isNavCell(world, tix, iy, tiz) &&
          !this.collidesAt(world, tx, my + 0.05, tz, hw, h) &&
          this.hasWalkClearance(world, mx, my, mz, tx, tz, hw)
        ) {
          if (!preferDark && !preferSidewalk) return [dx, 0, dz]
          let score = Math.random() * 0.25
          if (preferDark) {
            const cellLight = this.evaluateLightLevel(world, tx, iy + 0.5, tz, elapsedTime)
            score += (1.0 - Math.min(1.2, cellLight)) * 4.5
          }
          if (preferSidewalk) {
            score += this._getPrologueWalkScore(world, tix, iy, tiz, sidewalkId, asphaltId)
          }
          if (score > bestScore) {
            bestScore = score
            bestDir = [dx, 0, dz]
          }
        }
      }
      if (bestDir) return bestDir
    }
    // Fallback: if stuck inside a 1-block pit or pool bank, look for a climbable/jumpable y+1 rim exit
    if (!world.isSolid(Math.floor(mx), iy + 2, Math.floor(mz))) {
      for (let a = 0; a < 8; a++) {
        const angle = baseAngle + (a * Math.PI) / 4
        const dx = Math.cos(angle)
        const dz = Math.sin(angle)
        const tx = mx + dx * 1.1
        const tz = mz + dz * 1.1
        if (
          this.isNavCell(world, Math.floor(tx), iy + 1, Math.floor(tz)) &&
          !this.collidesAt(world, tx, iy + 1.05, tz, hw, h)
        ) {
          return [dx, 0, dz]
        }
      }
    }
    return [0, 0, 0]
  }

  pickFloatingCuriousTarget(world, mob, hw, h, anchorPos = null) {
    if (!world || !mob) return null
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    let bestPos = null
    let bestLookPos = null
    let bestScore = -Infinity

    for (let attempt = 0; attempt < 16; attempt++) {
      let angle = Math.random() * Math.PI * 2
      if (anchorPos) {
        const toAnchorDist = Math.hypot(anchorPos[0] - mx, anchorPos[2] - mz)
        if (toAnchorDist > 20 && attempt < 8) {
          angle = Math.atan2(anchorPos[2] - mz, anchorPos[0] - mx) + (Math.random() - 0.5) * 1.65
        }
      }
      const stepDist = 5.5 + Math.random() * 9.5
      const tx = mx + Math.cos(angle) * stepDist
      const tz = mz + Math.sin(angle) * stepDist
      const ix = Math.floor(tx)
      const iz = Math.floor(tz)
      if (!world.getChunk(ix >> 4, iz >> 4)) continue

      const groundY = world.getSurfaceHeight(tx, tz)
      const hasFloor = Number.isFinite(groundY) && (groundY > 1 || world.isSolid(ix, 0, iz))
      const baseRefY = hasFloor ? groundY + 1.2 : Math.max(4.5, Math.min(20, Number.isFinite(my) ? my : 6.0))
      const ty = hasFloor
        ? baseRefY + Math.random() * 1.35
        : Math.max(4.5, Math.min(20, baseRefY + (Math.random() - 0.5) * 2.6))

      if (this.collidesAt(world, tx, ty, tz, hw, h)) continue

      let score = 2.0 - Math.abs(stepDist - 9.0) * 0.14

      if (anchorPos) {
        const dAnchor = Math.hypot(tx - anchorPos[0], tz - anchorPos[2])
        if (dAnchor < 5.0) score -= (5.0 - dAnchor) * 1.6
        else if (dAnchor >= 6.5 && dAnchor <= 18.0) score += 1.6
        else if (dAnchor > 26.0) score -= (dAnchor - 26.0) * 0.35
      }

      this._forEachMobNear(tx, tz, 6.0, (other) => {
        if (!other || other === mob || other.isDying || !other.def?.floating) return
        const dOther = Math.hypot(tx - other.position[0], tz - other.position[2])
        if (dOther < 5.0) score -= (5.0 - dOther) * 0.95
      })

      // Bonus for inspecting notable world blocks/landmarks near the destination
      let foundLook = null
      const iy = Math.max(1, Math.min(CHUNK_HEIGHT - 2, Math.floor(ty)))
      for (let dz = -2; dz <= 2 && !foundLook; dz++) {
        for (let dx = -2; dx <= 2 && !foundLook; dx++) {
          for (let dy = -1; dy <= 2; dy++) {
            const by = iy + dy
            if (by < 1 || by >= CHUNK_HEIGHT - 1) continue
            const blk = world.getBlock(ix + dx, by, iz + dz)
            if (
              blk > 0 &&
              ((BLOCKS.CANDELABRA > 0 && blk === BLOCKS.CANDELABRA) ||
                (BLOCKS.PAINTING > 0 && blk === BLOCKS.PAINTING) ||
                (BLOCKS.SWORD_PEDESTAL > 0 && blk === BLOCKS.SWORD_PEDESTAL) ||
                (BLOCKS.CHEST > 0 && blk === BLOCKS.CHEST) ||
                (BLOCKS.BOOKSHELF > 0 && blk === BLOCKS.BOOKSHELF) ||
                (BLOCKS.BED > 0 && blk === BLOCKS.BED) ||
                (BLOCKS.ARCADE_MACHINE > 0 && blk === BLOCKS.ARCADE_MACHINE) ||
                (BLOCKS.COMPUTER > 0 && blk === BLOCKS.COMPUTER) ||
                (BLOCKS.CASTLE_PILLAR > 0 && blk === BLOCKS.CASTLE_PILLAR))
            ) {
              score += 3.4
              foundLook = [ix + dx + 0.5, by + 0.5, iz + dz + 0.5]
              break
            }
          }
        }
      }

      if (score > bestScore) {
        bestScore = score
        bestPos = [tx, ty, tz]
        bestLookPos = foundLook
      }
    }

    if (!bestPos) return null
    return { pos: bestPos, lookPos: bestLookPos }
  }

  findNearbyRipeBerryBush(world, centerX, centerY, centerZ, radius = 18) {
    const berryId = BLOCKS.BERRY_BUSH
    if (!berryId) return null
    const cx = Math.floor(centerX)
    const cy = Math.floor(centerY)
    const cz = Math.floor(centerZ)
    let best = null
    let bestDistSq = radius * radius

    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const d2 = dx * dx + dz * dz
        if (d2 > bestDistSq) continue
        const bx = cx + dx
        const bz = cz + dz
        for (let dy = -2; dy <= 3; dy++) {
          const by = cy + dy
          if (by < 1 || by >= CHUNK_HEIGHT - 1) continue
          if (world.getBlock(bx, by, bz) === berryId) {
            const meta = world.getBlockMeta(bx, by, bz) & 3
            if (meta >= 2) {
              bestDistSq = d2
              best = { bx, by, bz, x: bx + 0.5, y: by, z: bz + 0.5 }
            }
          }
        }
      }
    }
    return best
  }

  _isPrologueCrosswalk(wx, wz) {
    // Verified crosswalk bands from prologue_town.json (north & south intersections)
    // North intersection: Main Ave (z=-15..-14, z=-8..-7) and Cross St (x=-5..-4, x=4..5)
    if (wx >= -3 && wx <= 4 && wz >= -15 && wz <= -13) return true
    if (wx >= -3 && wx <= 4 && wz >= -8 && wz <= -6) return true
    if (wx >= -5 && wx <= -3 && wz >= -13 && wz <= -8) return true
    if (wx >= 4 && wx <= 6 && wz >= -13 && wz <= -8) return true
    // South intersection: Main Ave (z=21..22, z=28..29) and Cross St (x=-5..-4, x=4..5)
    if (wx >= -3 && wx <= 4 && wz >= 21 && wz <= 23) return true
    if (wx >= -3 && wx <= 4 && wz >= 28 && wz <= 30) return true
    if (wx >= -5 && wx <= -3 && wz >= 23 && wz <= 28) return true
    if (wx >= 4 && wx <= 6 && wz >= 23 && wz <= 28) return true
    return false
  }

  _getPrologueWalkScore(world, ix, cy, iz, sidewalkId, asphaltId) {
    const groundId = world.getBlock(ix, cy - 1, iz)
    const isCw = this._isPrologueCrosswalk(ix + 0.5, iz + 0.5)
    if (sidewalkId && groundId === sidewalkId) return 3.2
    if (isCw) return 2.4
    if (asphaltId && groundId === asphaltId) return -6.0
    return 0.0
  }

  pickCampWanderTarget(world, mob, hw, h) {
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const home = mob.home || mob.position
    const homeDist = Math.hypot(home[0] - mx, home[2] - mz)
    const towardHomeAngle = Math.atan2(home[2] - mz, home[0] - mx)
    const preferSidewalk = Boolean(world?.dimension === 'prologue' && mob?.prologueRole && mob.prologueRole !== 'lab_tech')
    const sidewalkId = preferSidewalk ? (Registry.getBlockNum('sidewalk') || 0) : 0
    const asphaltId = preferSidewalk ? (Registry.getBlockNum('asphalt') || 0) : 0
    const baseY = this._resolveWaterNavY(world, mx, my, mz)

    let bestPos = null
    let bestScore = -Infinity
    const attempts = preferSidewalk ? 24 : 16

    for (let attempt = 0; attempt < attempts; attempt++) {
      let tx, tz
      if (homeDist > 10.5 && attempt < 10) {
        const angle = towardHomeAngle + (Math.random() - 0.5) * 1.15
        const stepDist = 3.5 + Math.random() * 6.0
        tx = mx + Math.cos(angle) * stepDist
        tz = mz + Math.sin(angle) * stepDist
      } else {
        const angle = Math.random() * Math.PI * 2
        const r = 2.5 + Math.random() * (preferSidewalk ? 12.0 : 11.0)
        tx = home[0] + Math.cos(angle) * r
        tz = home[2] + Math.sin(angle) * r
      }
      const ix = Math.floor(tx)
      const iz = Math.floor(tz)
      for (const dy of [0, 1, -1, 2, -2]) {
        const cy = baseY + dy
        if (
          this.isNavCell(world, ix, cy, iz) &&
          !this.collidesAt(world, ix + 0.5, cy + 0.05, iz + 0.5, hw, h)
        ) {
          if (!preferSidewalk) return [ix + 0.5, cy, iz + 0.5]
          let score = this._getPrologueWalkScore(world, ix, cy, iz, sidewalkId, asphaltId) + Math.random() * 0.65
          // Penalize diagonal/straight shortcuts that cut across open non-crosswalk asphalt
          const steps = 4
          for (let s = 1; s < steps; s++) {
            const f = s / steps
            const sx = Math.floor(mx + (ix + 0.5 - mx) * f)
            const sz = Math.floor(mz + (iz + 0.5 - mz) * f)
            if (asphaltId && world.getBlock(sx, cy - 1, sz) === asphaltId && !this._isPrologueCrosswalk(sx + 0.5, sz + 0.5)) {
              score -= 3.5
              break
            }
          }
          if (score > bestScore) {
            bestScore = score
            bestPos = [ix + 0.5, cy, iz + 0.5]
          }
          break
        }
      }
    }
    return bestPos
  }

  pickPatrolTarget(world, mob, hw, h, elapsedTime = 0) {
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const baseY = this._resolveWaterNavY(world, mx, my, mz)
    const fwdYaw = Number.isFinite(mob.yaw) ? mob.yaw : Math.random() * Math.PI * 2
    const angleOffsets = [0, 0.35, -0.35, 0.75, -0.75, 1.3, -1.3, 1.9, -1.9, 2.5, -2.5, Math.PI]
    const preferDark = Boolean(mob?.def?.preferDark)
    let bestDarkPos = null
    let bestDarkScore = -Infinity
    let darkSamples = 0

    for (let attempt = 0; attempt < 18; attempt++) {
      const offIdx = attempt < angleOffsets.length
        ? attempt
        : Math.floor(Math.random() * angleOffsets.length)
      const jitter = (Math.random() - 0.5) * 0.45
      const ang = fwdYaw + angleOffsets[offIdx] + jitter
      const dist = 6.0 + Math.random() * 8.5
      const tx = mx + Math.sin(ang) * dist
      const tz = mz + Math.cos(ang) * dist
      if (mob?.home && Number.isFinite(mob.def?.patrolRadius) && mob.def.patrolRadius > 0) {
        const hDist = Math.hypot(tx - mob.home[0], tz - mob.home[2])
        if (hDist > mob.def.patrolRadius) continue
      }
      const ix = Math.floor(tx)
      const iz = Math.floor(tz)
      const { cx, cz } = world.worldToChunk(ix, iz)
      if (!world.getChunk(cx, cz)) continue

      for (const dy of [0, 1, -1, 2, -2]) {
        const cy = baseY + dy
        if (cy < 1 || cy >= CHUNK_HEIGHT - 2) continue
        if (
          this.isNavCell(world, ix, cy, iz) &&
          !this.collidesAt(world, ix + 0.5, cy + 0.05, iz + 0.5, hw, h)
        ) {
          if (!preferDark) return [ix + 0.5, cy, iz + 0.5]
          const cellLight = this.evaluateLightLevel(world, ix + 0.5, cy + 0.5, iz + 0.5, elapsedTime)
          const fwdBias = Math.cos(ang - fwdYaw) * 0.28
          const score = (1.0 - Math.min(1.2, cellLight)) * 4.5 + fwdBias + Math.random() * 0.35
          if (score > bestDarkScore) {
            bestDarkScore = score
            bestDarkPos = [ix + 0.5, cy, iz + 0.5]
          }
          darkSamples++
          break
        }
      }
      if (preferDark && darkSamples >= 8) break
    }
    return bestDarkPos
  }

  findCoverBehindWall(world, mob, playerX, playerEyeY, playerZ, hw, h, lightThreshold = 0, elapsedTime = 0) {
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const baseY = Math.max(1, Math.floor(my + 0.2))
    const ix0 = Math.floor(mx)
    const iz0 = Math.floor(mz)
    const pDx = mx - playerX
    const pDz = mz - playerZ
    const pDist = Math.hypot(pDx, pDz) || 1
    const dirFromPX = pDx / pDist
    const dirFromPZ = pDz / pDist
    const sideX = -dirFromPZ
    const sideZ = dirFromPX

    let bestSpot = null
    let bestScore = -Infinity

    for (let dz = -7; dz <= 7; dz++) {
      for (let dx = -7; dx <= 7; dx++) {
        const d2 = dx * dx + dz * dz
        if (d2 < 2 || d2 > 54) continue
        const bx = ix0 + dx
        const bz = iz0 + dz
        const { cx, cz } = world.worldToChunk(bx, bz)
        if (!world.getChunk(cx, cz)) continue

        const tx = bx + 0.5
        const tz = bz + 0.5
        const distToPlayer = Math.hypot(tx - playerX, tz - playerZ)
        if (distToPlayer < 3.4 || distToPlayer > 22.0) continue

        for (const dy of [0, 1, -1]) {
          const cy = baseY + dy
          if (cy < 1 || cy >= CHUNK_HEIGHT - 2) continue
          if (
            !this.isWalkableCell(world, bx, cy, bz) ||
            this.collidesAt(world, tx, cy + 0.05, tz, hw, h)
          ) {
            continue
          }
          let cellLight = 0
          if (lightThreshold > 0) {
            cellLight = this.evaluateLightLevel(world, tx, cy + 0.5, tz, elapsedTime)
            if (cellLight >= lightThreshold) continue
          }
          if (this.hasLineOfSight(world, playerX, playerEyeY, playerZ, tx, cy + h * 0.65, tz)) {
            continue
          }

          const stepDist = Math.hypot(tx - mx, tz - mz)
          const directClear =
            Math.abs(cy - my) <= 0.8 &&
            this.hasWalkClearance(world, mx, my, mz, tx, tz, hw * 0.9)
          if (!directClear && stepDist > 5.5) continue

          const stepInv = 1 / (stepDist || 1)
          const sdx = (tx - mx) * stepInv
          const sdz = (tz - mz) * stepInv
          const lateralDot = Math.abs(sdx * sideX + sdz * sideZ)
          const awayDot = sdx * dirFromPX + sdz * dirFromPZ

          let score = directClear ? 8.0 : 0.0
          score -= stepDist * 1.15
          score += lateralDot * 2.4
          score += Math.max(0, awayDot) * 1.4
          if (lightThreshold > 0) score += (1.0 - Math.min(1.0, cellLight)) * 5.0
          if (distToPlayer >= 5.0 && distToPlayer <= 14.0) score += 2.2
          else if (distToPlayer < 4.5) score -= (4.5 - distToPlayer) * 1.8

          if (score > bestScore) {
            bestScore = score
            bestSpot = [tx, cy, tz]
          }
          break
        }
      }
    }
    return bestSpot
  }

  findDarkCornerPeekSpot(world, mob, playerX, playerEyeY, playerZ, hw, h, lightThreshold = 0.5, elapsedTime = 0, options = {}) {
    if (!world || !mob) return null
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const pIx = Math.floor(playerX)
    const pIz = Math.floor(playerZ)
    const baseY = Math.max(1, Math.floor((playerEyeY - 1.5) + 0.25))
    const minDist = options.minDist ?? 3.8
    const maxDist = options.maxDist ?? 15.0
    const idealDist = options.idealDist ?? 7.8
    const radius = Math.min(20, Math.max(6, Math.round(options.radius ?? 12)))
    const effLightMax = lightThreshold > 0 ? lightThreshold : 0.50
    const activePlayers = Array.isArray(options.activePlayers) ? options.activePlayers : null
    const requireUnseen = Boolean(options.requireUnseenByPlayers && activePlayers)

    let bestSpot = null
    let bestScore = -Infinity

    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const d2 = dx * dx + dz * dz
        if (d2 < 9 || d2 > radius * radius) continue
        const bx = pIx + dx
        const bz = pIz + dz
        const { cx, cz } = world.worldToChunk(bx, bz)
        if (!world.getChunk(cx, cz)) continue

        const tx = bx + 0.5
        const tz = bz + 0.5
        const distP = Math.hypot(tx - playerX, tz - playerZ)
        if (distP < minDist || distP > maxDist) continue

        for (const dy of [0, 1, -1, 2, -2]) {
          const cy = baseY + dy
          if (cy < 1 || cy >= CHUNK_HEIGHT - 2) continue
          if (!this.isWalkableCell(world, bx, cy, bz)) continue
          if (this.collidesAt(world, tx, cy + 0.05, tz, hw, h)) continue

          const cellLight = this.evaluateLightLevel(world, tx, cy + 0.5, tz, elapsedTime)
          if (cellLight >= effLightMax) continue

          const headTestY = cy + h * 0.65
          if (this.hasLineOfSight(world, playerX, playerEyeY, playerZ, tx, headTestY, tz)) {
            continue
          }

          if (requireUnseen) {
            let exposed = false
            for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
              const ap = activePlayers[pIdx]
              if (!ap || ap.isCreative) continue
              const apEyeY = ap.position[1] + (ap.eyeHeight ?? 1.62)
              if (this.hasLineOfSight(world, ap.position[0], apEyeY, ap.position[2], tx, headTestY, tz)) {
                exposed = true
                break
              }
              if (ap.flashlight && ap.flashlight.active) {
                const flPos = ap.flashlight.pos
                const flDir = ap.flashlight.dir
                if (flPos && flDir) {
                  const fx = tx - flPos[0]
                  const fy = headTestY - flPos[1]
                  const fz = tz - flPos[2]
                  const fd = Math.hypot(fx, fy, fz)
                  if (fd < (ap.flashlight.range ?? 22) && fd > 0.1) {
                    const dl = Math.hypot(flDir[0], flDir[1], flDir[2]) || 1
                    const dot = (fx * flDir[0] + fy * flDir[1] + fz * flDir[2]) / (fd * dl)
                    if (dot >= 0.72) {
                      exposed = true
                      break
                    }
                  }
                }
              }
            }
            if (exposed) continue
          }

          const toPX = (playerX - tx) / (distP || 1)
          const toPZ = (playerZ - tz) / (distP || 1)
          const sideX = -toPZ
          const sideZ = toPX

          const posClear = !world.isSolid(Math.floor(tx + sideX * 0.72), Math.floor(cy + 1.15), Math.floor(tz + sideZ * 0.72)) &&
            !world.isSolid(Math.floor(tx + sideX * 0.72), Math.floor(cy + 1.6), Math.floor(tz + sideZ * 0.72))
          const negClear = !world.isSolid(Math.floor(tx - sideX * 0.72), Math.floor(cy + 1.15), Math.floor(tz - sideZ * 0.72)) &&
            !world.isSolid(Math.floor(tx - sideX * 0.72), Math.floor(cy + 1.6), Math.floor(tz - sideZ * 0.72))

          const losPos = posClear && this.hasLineOfSight(world, playerX, playerEyeY, playerZ, tx + sideX * 0.82, headTestY, tz + sideZ * 0.82)
          const losNeg = negClear && this.hasLineOfSight(world, playerX, playerEyeY, playerZ, tx - sideX * 0.82, headTestY, tz - sideZ * 0.82)
          const isTrueCorner = (losPos && !losNeg) || (losNeg && !losPos)
          const peekDir = losPos && !losNeg ? [sideX, sideZ] : (losNeg && !losPos ? [-sideX, -sideZ] : null)

          let score = (1.0 - Math.min(1.0, cellLight / effLightMax)) * 10.0
          score -= Math.abs(distP - idealDist) * 1.05
          if (isTrueCorner) score += 16.0
          else if (losPos || losNeg) score += 6.0
          if (cellLight < 0.16) score += 3.5

          const stepFromMob = Math.hypot(tx - mx, tz - mz)
          score -= Math.min(14.0, stepFromMob) * 0.25

          if (score > bestScore) {
            bestScore = score
            bestSpot = {
              pos: [tx, cy, tz],
              isCorner: isTrueCorner,
              peekDir,
              light: cellLight,
            }
          }
          break
        }
      }
    }

    return bestSpot
  }

  _evaluateStalkerCornerPeek(world, mob, player, h) {
    if (!world || !mob || !player) {
      if (mob) {
        mob.stalkCornerPeeking = false
        mob.stalkPeekTilt = 0
        mob.stalkPeekDirX = 0
        mob.stalkPeekDirZ = 0
      }
      return false
    }
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const px = player.position[0]
    const pz = player.position[2]
    const pEyeY = player.position[1] + (player.eyeHeight ?? 1.62)
    const dx = px - mx
    const dz = pz - mz
    const dist = Math.hypot(dx, dz)
    if (dist < 1.8 || dist > 26.0) {
      mob.stalkCornerPeeking = false
      mob.stalkPeekTilt = 0
      mob.stalkPeekDirX = 0
      mob.stalkPeekDirZ = 0
      return false
    }

    const headY = my + h * 0.65
    if (this.hasLineOfSight(world, px, pEyeY, pz, mx, headY, mz)) {
      mob.stalkCornerPeeking = false
      mob.stalkPeekTilt = 0
      mob.stalkPeekDirX = 0
      mob.stalkPeekDirZ = 0
      return false
    }

    const toPX = dx / dist
    const toPZ = dz / dist
    const sideX = -toPZ
    const sideZ = toPX
    const peekDist = 0.80

    const posOpen = !world.isSolid(Math.floor(mx + sideX * 0.68), Math.floor(my + 1.15), Math.floor(mz + sideZ * 0.68)) &&
      !world.isSolid(Math.floor(mx + sideX * 0.68), Math.floor(my + 1.62), Math.floor(mz + sideZ * 0.68))
    const negOpen = !world.isSolid(Math.floor(mx - sideX * 0.68), Math.floor(my + 1.15), Math.floor(mz - sideZ * 0.68)) &&
      !world.isSolid(Math.floor(mx - sideX * 0.68), Math.floor(my + 1.62), Math.floor(mz - sideZ * 0.68))

    const losPos = posOpen && this.hasLineOfSight(world, px, pEyeY, pz, mx + sideX * peekDist, headY, mz + sideZ * peekDist)
    const losNeg = negOpen && this.hasLineOfSight(world, px, pEyeY, pz, mx - sideX * peekDist, headY, mz - sideZ * peekDist)

    if (losPos === losNeg) {
      mob.stalkCornerPeeking = false
      mob.stalkPeekTilt = 0
      mob.stalkPeekDirX = 0
      mob.stalkPeekDirZ = 0
      return false
    }

    const peekX = losPos ? sideX : -sideX
    const peekZ = losPos ? sideZ : -sideZ
    const yaw = Number.isFinite(mob.yaw) ? mob.yaw : Math.atan2(dx, dz)
    const localRightX = -Math.cos(yaw)
    const localRightZ = Math.sin(yaw)
    const dot = peekX * localRightX + peekZ * localRightZ

    mob.stalkCornerPeeking = true
    mob.stalkPeekDirX = peekX
    mob.stalkPeekDirZ = peekZ
    mob.stalkPeekTilt = dot >= 0 ? 45 : -45
    return true
  }

  collidesAt(world, x, y, z, hw, h) {
    return worldCollidesAt(world, x, y, z, hw, h, 0.01)
  }

  hasSurfaceSupport(world, x, y, z, hw, h, nx, ny, nz) {
    const probe = 0.09
    const shrinkH = Math.max(0.12, hw - 0.03)
    const shrinkV = Math.max(0.12, h - 0.03)
    const offsetY = ny === 0 ? 0.015 : 0
    return worldCollidesAt(
      world,
      x - nx * probe,
      y - ny * probe + offsetY,
      z - nz * probe,
      shrinkH,
      shrinkV,
      0.01
    )
  }

  snapMobToSurface(world, m, hw, h, nx, ny, nz) {
    const step = 0.02
    for (let k = 0; k < 4; k++) {
      const tx = m.position[0] - nx * step
      const ty = m.position[1] - ny * step
      const tz = m.position[2] - nz * step
      if (!this.collidesAt(world, tx, ty, tz, hw, h)) {
        m.position[0] = tx
        m.position[1] = ty
        m.position[2] = tz
      } else {
        break
      }
    }
  }

  findNearbyClimbWall(world, mob, hw, h, radius = 4) {
    if (!world || !mob) return null
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const ix0 = Math.floor(mx)
    const iz0 = Math.floor(mz)
    const iy = Math.max(1, Math.floor(my + 0.2))
    let best = null
    let bestD2 = radius * radius
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const d2 = dx * dx + dz * dz
        if (d2 < 1 || d2 > bestD2) continue
        const bx = ix0 + dx
        const bz = iz0 + dz
        if (!world.isSolid(bx, iy, bz) || !world.isSolid(bx, iy + 2, bz)) continue
        for (let d = 0; d < 4; d++) {
          const ax = bx + dirs[d][0]
          const az = bz + dirs[d][1]
          if (world.isSolid(ax, iy, az) || world.isSolid(ax, iy + 1, az) || world.isSolid(ax, iy + 2, az)) continue
          if (this.collidesAt(world, ax + 0.5, iy, az + 0.5, hw, h)) continue
          bestD2 = d2
          best = [ax + 0.5, iy, az + 0.5]
          break
        }
      }
    }
    return best
  }

  findSpiderCover(world, mob, playerX, playerEyeY, playerZ, hw, h) {
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const ix0 = Math.floor(mx)
    const iz0 = Math.floor(mz)
    const baseY = Math.max(1, Math.floor(my + 0.2))
    const pDx = mx - playerX
    const pDz = mz - playerZ
    const pDist = Math.hypot(pDx, pDz) || 1
    const awayX = pDx / pDist
    const awayZ = pDz / pDist
    let best = null
    let bestScore = -Infinity

    for (let dz = -7; dz <= 7; dz++) {
      for (let dx = -7; dx <= 7; dx++) {
        const d2 = dx * dx + dz * dz
        if (d2 < 2 || d2 > 52) continue
        const bx = ix0 + dx
        const bz = iz0 + dz
        const { cx, cz } = world.worldToChunk(bx, bz)
        if (!world.getChunk(cx, cz)) continue
        const tx = bx + 0.5
        const tz = bz + 0.5
        const distP = Math.hypot(tx - playerX, tz - playerZ)
        if (distP < 3.0 || distP > 24.0) continue

        for (let pass = 0; pass < 2; pass++) {
          let cy = baseY
          let isCeilingSpot = false
          if (pass === 0) {
            // Look for dark ceiling spot above open air
            let ceilBlockY = -1
            for (let sy = Math.max(baseY + 2, 6); sy <= Math.min(CHUNK_HEIGHT - 2, baseY + 6); sy++) {
              if (world.isSolid(bx, sy, bz)) {
                ceilBlockY = sy
                break
              }
            }
            if (ceilBlockY < 0) continue
            cy = ceilBlockY - h - 0.02
            if (cy < 2 || this.collidesAt(world, tx, cy, tz, hw, h)) continue
            isCeilingSpot = true
          } else {
            if (!this.isWalkableCell(world, bx, baseY, bz) || this.collidesAt(world, tx, baseY + 0.04, tz, hw, h)) continue
            cy = baseY
          }

          if (this.hasLineOfSight(world, playerX, playerEyeY, playerZ, tx, cy + h * 0.5, tz)) continue

          const stepD = Math.hypot(tx - mx, tz - mz)
          const invS = 1 / (stepD || 1)
          const awayDot = ((tx - mx) * invS) * awayX + ((tz - mz) * invS) * awayZ
          let score = (isCeilingSpot ? 4.5 : 1.5) - stepD * 0.8 + Math.max(0, awayDot) * 2.2
          if (distP >= 4.5 && distP <= 12.0) score += 2.0
          if (score > bestScore) {
            bestScore = score
            best = [tx, cy, tz]
          }
        }
      }
    }
    return best
  }

  stepClimbingMob(dt, world, m, hw, h, goalDir3D, targetSpeed, prefersClimbUp = true) {
    let nx = m.climbNormal[0]
    let ny = m.climbNormal[1]
    let nz = m.climbNormal[2]

    // Project 3D goal direction onto surface tangent plane
    const gx = goalDir3D[0]
    const gy = goalDir3D[1]
    const gz = goalDir3D[2]
    const gDot = gx * nx + gy * ny + gz * nz
    let tx = gx - gDot * nx
    let ty = gy - gDot * ny
    let tz = gz - gDot * nz
    let tLen = Math.hypot(tx, ty, tz)
    if (tLen < 0.04) {
      const fx = m.climbForward[0]
      const fy = m.climbForward[1]
      const fz = m.climbForward[2]
      const fDot = fx * nx + fy * ny + fz * nz
      tx = fx - fDot * nx
      ty = fy - fDot * ny
      tz = fz - fDot * nz
      tLen = Math.hypot(tx, ty, tz)
    }
    if (tLen > 1e-4) {
      tx /= tLen
      ty /= tLen
      tz /= tLen
    } else {
      tx = 0; ty = 0; tz = 0
    }

    if (targetSpeed > 0.05 && tLen > 1e-4) {
      const turnK = 1 - Math.exp(-12 * dt)
      m.climbForward[0] += (tx - m.climbForward[0]) * turnK
      m.climbForward[1] += (ty - m.climbForward[1]) * turnK
      m.climbForward[2] += (tz - m.climbForward[2]) * turnK
      const fl = Math.hypot(m.climbForward[0], m.climbForward[1], m.climbForward[2]) || 1
      m.climbForward[0] /= fl
      m.climbForward[1] /= fl
      m.climbForward[2] /= fl
    }

    const kVel = 1 - Math.exp(-14 * dt)
    m.velocity[0] += (tx * targetSpeed - m.velocity[0]) * kVel
    m.velocity[1] += (ty * targetSpeed - m.velocity[1]) * kVel
    m.velocity[2] += (tz * targetSpeed - m.velocity[2]) * kVel

    if (m.isFrozen || targetSpeed <= 0.02) {
      m.velocity[0] *= Math.max(0, 1 - 16 * dt)
      m.velocity[1] *= Math.max(0, 1 - 16 * dt)
      m.velocity[2] *= Math.max(0, 1 - 16 * dt)
    }

    const totalDx = m.velocity[0] * dt
    const totalDy = m.velocity[1] * dt
    const totalDz = m.velocity[2] * dt
    const maxMove = Math.max(Math.abs(totalDx), Math.abs(totalDy), Math.abs(totalDz))
    const steps = Math.max(1, Math.min(8, Math.ceil(maxMove / 0.16)))
    const sdx = totalDx / steps
    const sdy = totalDy / steps
    const sdz = totalDz / steps

    for (let s = 0; s < steps; s++) {
      // Axis-by-axis displacement with concave corner mounting
      const tryAxis = (axisIdx, disp) => {
        if (Math.abs(disp) < 1e-6) return false
        const prev = m.position[axisIdx]
        m.position[axisIdx] = prev + disp
        if (!this.collidesAt(world, m.position[0], m.position[1], m.position[2], hw, h)) {
          return true
        }
        m.position[axisIdx] = prev
        if (axisIdx !== 1 && ny > 0.5) {
          const stepY = this.stepUpHeight(
            world,
            axisIdx === 0 ? prev + disp : m.position[0],
            m.position[1],
            axisIdx === 2 ? prev + disp : m.position[2],
            hw,
            h
          )
          if (stepY !== null && !prefersClimbUp) {
            m.position[axisIdx] = prev + disp
            m.position[1] = stepY
            return true
          }
        }
        // Check mounting onto hit perpendicular surface (concave corner: floor->wall or wall->ceiling!)
        const candN = [0, 0, 0]
        candN[axisIdx] = disp > 0 ? -1 : 1
        if (
          m.climbCooldown <= 0 &&
          (prefersClimbUp || axisIdx === 1) &&
          this.hasSurfaceSupport(world, m.position[0], m.position[1], m.position[2], hw, h, candN[0], candN[1], candN[2])
        ) {
          m.climbNormal[0] = candN[0]
          m.climbNormal[1] = candN[1]
          m.climbNormal[2] = candN[2]
          nx = candN[0]; ny = candN[1]; nz = candN[2]
          // Project climbForward onto new surface so heading wraps cleanly onto wall/ceiling
          const fDotNew = m.climbForward[0] * nx + m.climbForward[1] * ny + m.climbForward[2] * nz
          m.climbForward[0] -= fDotNew * nx
          m.climbForward[1] -= fDotNew * ny
          m.climbForward[2] -= fDotNew * nz
          const nfl = Math.hypot(m.climbForward[0], m.climbForward[1], m.climbForward[2])
          if (nfl > 1e-4) {
            m.climbForward[0] /= nfl; m.climbForward[1] /= nfl; m.climbForward[2] /= nfl
          } else {
            m.climbForward[0] = 0
            m.climbForward[1] = ny === 0 ? 1 : 0
            m.climbForward[2] = ny !== 0 ? 1 : 0
          }
          m.velocity[axisIdx] = 0
          return false
        }
        m.velocity[axisIdx] = 0
        return false
      }

      tryAxis(0, sdx)
      tryAxis(1, sdy)
      tryAxis(2, sdz)

      if (!this.hasSurfaceSupport(world, m.position[0], m.position[1], m.position[2], hw, h, nx, ny, nz)) {
        // First try gentle adhesion snap along -normal
        this.snapMobToSurface(world, m, hw, h, nx, ny, nz)
      }
      if (!this.hasSurfaceSupport(world, m.position[0], m.position[1], m.position[2], hw, h, nx, ny, nz)) {
        // Convex edge wrap: check wrapping around the edge onto the perpendicular face opposing movement
        let wrapped = false
        const probePush = 0.14
        const testX = m.position[0] - nx * probePush
        const testY = m.position[1] - ny * probePush
        const testZ = m.position[2] - nz * probePush
        if (!this.collidesAt(world, testX, testY, testZ, hw, h)) {
          const moveArr = [sdx, sdy, sdz]
          let domAxis = 0
          if (Math.abs(moveArr[1]) > Math.abs(moveArr[domAxis])) domAxis = 1
          if (Math.abs(moveArr[2]) > Math.abs(moveArr[domAxis])) domAxis = 2
          if (Math.abs(moveArr[domAxis]) > 1e-5) {
            const wrapN = [0, 0, 0]
            wrapN[domAxis] = moveArr[domAxis] > 0 ? 1 : -1
            if (this.hasSurfaceSupport(world, testX, testY, testZ, hw, h, wrapN[0], wrapN[1], wrapN[2])) {
              m.position[0] = testX
              m.position[1] = testY
              m.position[2] = testZ
              m.climbNormal[0] = wrapN[0]
              m.climbNormal[1] = wrapN[1]
              m.climbNormal[2] = wrapN[2]
              nx = wrapN[0]; ny = wrapN[1]; nz = wrapN[2]
              this.snapMobToSurface(world, m, hw, h, nx, ny, nz)
              wrapped = true
            }
          }
        }
        if (!wrapped) {
          // Detach and fall under gravity
          m.climbAttached = false
          m.climbNormal[0] = 0
          m.climbNormal[1] = 1
          m.climbNormal[2] = 0
          m.onGround = false
          break
        }
      }
    }

    if (m.climbAttached) {
      m.onGround = true
      if (Math.abs(m.climbForward[0]) > 1e-4 || Math.abs(m.climbForward[2]) > 1e-4) {
        m.yaw = Math.atan2(m.climbForward[0], m.climbForward[2])
        if (m.climbNormal[1] < 0.5) m.headYaw = m.yaw
      }
    }
  }

  groundHeightAt(world, x, y, z, hw, h, maxTop = y + 0.55) {
    return worldGroundHeightAt(world, x, y, z, hw, h, maxTop, 0.01)
  }

  measureOverlapDepth(world, x, y, z, hw, h) {
    return worldOverlapDepth(world, x, y, z, hw, h, 0.01)
  }

  depenetrateMob(world, m, hw, h) {
    if (!world || !m) return false
    const flags = worldDepenetrateBox(world, m.position, m.velocity, hw, h, MOB_DEPEN_OPTS)
    if (flags & 2) m.onGround = true
    return (flags & 1) !== 0
  }

  stepUpHeight(world, nx, y, nz, hw, h, maxStep = 0.55) {
    return worldStepUpHeight(world, nx, y, nz, hw, h, maxStep, 0.01)
  }

  _hasWaterBankAhead(world, mob, dirX, dirZ, hw, h, surfaceY = -Infinity) {
    const len = Math.hypot(dirX, dirZ)
    if (len < 1e-4) return false
    const dx = dirX / len
    const dz = dirZ / len
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const surfTop = Number.isFinite(surfaceY) ? surfaceY : (my + 0.55)
    const probes = [Math.max(0.26, hw + 0.14), Math.max(0.50, hw + 0.38)]
    for (let i = 0; i < probes.length; i++) {
      const nx = mx + dx * probes[i]
      const nz = mz + dz * probes[i]
      const hitLow = this.collidesAt(world, nx, my + 0.05, nz, hw, Math.min(h, 0.85))
      const hitMid = this.collidesAt(world, nx, Math.max(my, surfTop - 0.55), nz, hw, h)
      if (!hitLow && !hitMid) continue
      const clearTopY = Math.max(my + 0.92, surfTop + 0.22)
      if (
        !this.collidesAt(world, nx, clearTopY, nz, hw * 0.92, h) &&
        !this.collidesAt(world, mx, my + 1.05, mz, hw * 0.92, h)
      ) {
        return true
      }
    }
    return false
  }

  canJumpObstacle(world, x, y, z, dirX, dirZ, hw, h) {
    const len = Math.hypot(dirX, dirZ)
    if (len < 1e-4) return false
    const dx = dirX / len
    const dz = dirZ / len
    // Require vertical clearance directly above the mob before jumping
    if (this.collidesAt(world, x, y + 1.08, z, hw, h)) return false

    const probes = [Math.max(0.32, hw + 0.16), Math.max(0.55, hw + 0.42)]
    for (let i = 0; i < probes.length; i++) {
      const dist = probes[i]
      const nx = x + dx * dist
      const nz = z + dz * dist
      if (!this.collidesAt(world, nx, y, nz, hw, h)) continue
      if (this.stepUpHeight(world, nx, y, nz, hw, h) !== null) continue
      // Check that the 1-block ledge top is clear to land on AND actually has solid support beneath it
      if (
        !this.collidesAt(world, nx, y + 1.08, nz, hw, h) &&
        this.collidesAt(world, nx, y + 0.15, nz, hw, 0.85)
      ) {
        return true
      }
    }
    return false
  }

  canJumpRunGap(world, x, y, z, dirX, dirZ, hw, h) {
    const len = Math.hypot(dirX, dirZ)
    if (len < 1e-4) return false
    const dx = dirX / len
    const dz = dirZ / len
    if (this.collidesAt(world, x, y + 1.05, z, hw, h)) return false
    const edgeX = x + dx * Math.max(0.55, hw + 0.35)
    const edgeZ = z + dz * Math.max(0.55, hw + 0.35)
    // Only vault when there is actually an open void drop immediately ahead
    if (world.isSolid(Math.floor(edgeX), Math.floor(y - 0.5), Math.floor(edgeZ))) return false
    for (let jumpDist = 1.6; jumpDist <= 2.45; jumpDist += 0.42) {
      const lx = x + dx * jumpDist
      const lz = z + dz * jumpDist
      if (
        world.isSolid(Math.floor(lx), Math.floor(y - 0.5), Math.floor(lz)) &&
        !this.collidesAt(world, lx, y + 0.15, lz, hw, h)
      ) {
        return true
      }
    }
    return false
  }

  canAdvanceHoriz(world, x, y, z, hw, h, onGround, inWater = false) {
    if (!this.collidesAt(world, x, y, z, hw, h)) return true
    if ((onGround || inWater) && this.stepUpHeight(world, x, y, z, hw, h, inWater ? 0.78 : 0.55) !== null) return true
    return false
  }

  steerAroundObstacles(world, mob, moveX, moveZ, hw, h, out = this._steerDirScratch, wantsJump = false, lightBlockThreshold = 0, elapsedTime = 0, curLightLevel = 0) {
    const len = Math.hypot(moveX, moveZ)
    if (len < 1e-4) {
      out[0] = 0
      out[1] = 0
      return out
    }
    const dx = moveX / len
    const dz = moveZ / len
    const probeDist = Math.max(0.75, hw + 0.45)
    const mx = mob.position[0]
    const my = mob.position[1]
    const mz = mob.position[2]
    const useLightBlock = lightBlockThreshold > 0

    const canStepDir = (rx, rz, dist) => {
      const tx = mx + rx * dist
      const tz = mz + rz * dist
      if (useLightBlock && this._isLightBlocked(world, tx, my, tz, lightBlockThreshold, elapsedTime, curLightLevel)) {
        return false
      }
      return this.canAdvanceHoriz(world, tx, my, tz, hw, h, mob.onGround, mob.inWater)
    }

    if (canStepDir(dx, dz, probeDist)) {
      out[0] = dx
      out[1] = dz
      return out
    }

    const canHopBank = mob.inWater && this._hasWaterBankAhead(world, mob, dx, dz, hw, h, mob.waterSurfaceY)
    const canJumpAhead = !this._isLightBlocked(world, mx + dx * probeDist, my + 1.0, mz + dz * probeDist, lightBlockThreshold, elapsedTime, curLightLevel) &&
      ((mob.onGround && this.canJumpObstacle(world, mx, my, mz, dx, dz, hw, h)) || canHopBank)
    if (canJumpAhead && (wantsJump || canHopBank)) {
      out[0] = dx
      out[1] = dz
      return out
    }

    // 3-whisker angle search (+/-35 deg, +/-70 deg, +/-105 deg) to glide cleanly past corners
    const angles = [0.61, -0.61, 1.22, -1.22, 1.83, -1.83]
    const curVx = mob.velocity[0]
    const curVz = mob.velocity[2]
    const hasVel = (curVx * curVx + curVz * curVz) > 0.04
    const committedSide = (elapsedTime < (mob._steerSideUntil || 0)) ? (mob._steerSide || 0) : 0
    let bestDirX = dx
    let bestDirZ = dz
    let bestScore = -Infinity
    let bestAngle = 0
    let bestSign = 0

    for (let i = 0; i < angles.length; i++) {
      const a = angles[i]
      const c = Math.cos(a)
      const s = Math.sin(a)
      const rx = dx * c - dz * s
      const rz = dx * s + dz * c
      const clearShort = canStepDir(rx, rz, probeDist)
      if (!clearShort) continue
      const clearLong = canStepDir(rx, rz, probeDist * 1.7)
      let score = (clearLong ? 2.0 : 1.0) - Math.abs(a) * 0.55
      if (hasVel) score += (rx * curVx + rz * curVz) * 0.12
      const aSign = a > 0 ? 1 : -1
      if (committedSide !== 0 && aSign === committedSide) score += 0.85
      if (score > bestScore) {
        bestScore = score
        bestDirX = rx
        bestDirZ = rz
        bestAngle = Math.abs(a)
        bestSign = aSign
      }
    }

    // If surrounded (no flat forward/side route) and we can jump over the 1-block obstacle ahead, go straight up & over it
    if (canJumpAhead && (bestScore === -Infinity || bestAngle > 1.3)) {
      out[0] = dx
      out[1] = dz
      return out
    }

    if (useLightBlock && bestScore === -Infinity) {
      out[0] = 0
      out[1] = 0
      return out
    }

    if (bestSign !== 0) {
      mob._steerSide = bestSign
      mob._steerSideUntil = elapsedTime + 0.65
    }
    out[0] = bestDirX
    out[1] = bestDirZ
    return out
  }


  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(MobManagerClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
