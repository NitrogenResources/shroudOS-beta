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

export function installMobClientSync(MobManagerClass) {
  class _Methods {
  updateClient(dt, world, elapsedTime = 0, particles = null, localFaceAnchor = null) {
    if (particles) this._particles = particles
    if (particles && this._pendingClientDeathSmokes.length > 0) {
      for (let s = 0; s < this._pendingClientDeathSmokes.length; s++) {
        const entry = this._pendingClientDeathSmokes[s]
        if (Array.isArray(entry)) {
          particles.spawnEffect('smoke_puff', entry)
        } else if (entry?.pos) {
          particles.spawnEffect(entry.effect || 'smoke_puff', entry.pos)
        }
      }
      this._pendingClientDeathSmokes.length = 0
    }

    const posAlpha = 1 - Math.exp(-18 * dt)
    const yawAlpha = 1 - Math.exp(-16 * dt)
    const renderYAlpha = 1 - Math.exp(-16 * dt)

    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (!m) continue
      const def = m.def

      if (m.hurtTimer > 0) m.hurtTimer = Math.max(0, m.hurtTimer - dt)
      if (m.staticBurstTimer > 0) m.staticBurstTimer = Math.max(0, m.staticBurstTimer - dt)
      if (m.attackAnimTimer > 0) m.attackAnimTimer = Math.max(0, m.attackAnimTimer - dt)
      if (m.flashlightFrozen) m.isFrozen = true
      if (m.landAnimTimer > 0) m.landAnimTimer = Math.max(0, m.landAnimTimer - dt)
      if (m.gunShootAnimTimer > 0) m.gunShootAnimTimer = Math.max(0, m.gunShootAnimTimer - dt)
      if (m.faceGrabHitAnimTimer > 0) m.faceGrabHitAnimTimer = Math.max(0, m.faceGrabHitAnimTimer - dt)

      m.lightTimer = (m.lightTimer ?? 0) - dt
      if (m.lightTimer <= 0 && world) {
        if (!m.lightColor) m.lightColor = [0, 0, 0]
        m.lightLevel = this.evaluateLightInto(world, m.position[0], m.position[1], m.position[2], elapsedTime, m.lightColor)
        m.skyLight = evaluateWorldSkyLightAt(world, m.position[0], m.position[1], m.position[2])
        m.lightTimer = def.stationary ? 0.30 : 0.14
      }

      if (m.isDying) {
        m.attackAnimTimer = 0
        m.landAnimTimer = 0
        m.deathTimer = (m.deathTimer || 0) + dt
        m.animTime += dt
        m.groundSpeed = 0

        if (m.netTargetPos) {
          m.position[0] += (m.netTargetPos[0] - m.position[0]) * posAlpha
          m.position[1] += (m.netTargetPos[1] - m.position[1]) * posAlpha
          m.position[2] += (m.netTargetPos[2] - m.position[2]) * posAlpha
        }
        if (m.ragdoll) {
          if (!m._ragWasOnGround && m.onGround) {
            injectRagdollImpactImpulse(m.ragdoll, 0.75, m.deathTimer + 0.5)
          }
          m._ragWasOnGround = m.onGround
          let airClearance = m.onGround ? 0 : 0.8
          if (!m.onGround && world) {
            const rcx = Math.floor(m.position[0]) >> 4
            const rcz = Math.floor(m.position[2]) >> 4
            if (world.getChunk(rcx, rcz)) {
              const rScale = m.isBaby ? 0.58 : 1.0
              const rHw = (def.hitbox?.width ?? 0.7) * 0.5 * rScale
              const rH = (def.hitbox?.height ?? 2.0) * rScale
              const groundTop = this.groundHeightAt(world, m.position[0], m.position[1], m.position[2], rHw, rH, m.position[1] + 0.5)
              if (groundTop > -Infinity) airClearance = Math.max(0, m.position[1] - groundTop)
            }
          }
          stepRagdollState(m.ragdoll, dt, {
            onGround: m.onGround,
            velocity: m.netVel || m.velocity,
            airClearance,
          })
          if (Math.abs(m.position[1] - m.renderY) > 0.8) {
            m.renderY = m.position[1]
          } else {
            m.renderY += (m.position[1] - m.renderY) * renderYAlpha
          }
        } else {
          if (def.canClimb) {
            const nAlpha = 1 - Math.exp(-22 * dt)
            const tgtFx = Math.sin(m.yaw)
            const tgtFz = Math.cos(m.yaw)
            rotateUnitVecToward(
              m.renderNormal,
              0, 1, 0,
              nAlpha,
              m.renderForward[0] || tgtFx, m.renderForward[1] || 0, m.renderForward[2] || tgtFz
            )
            rotateUnitVecToward(m.renderForward, tgtFx, 0, tgtFz, nAlpha, 0, 1, 0)
          }
          if (Math.abs(m.position[1] - m.renderY) > 1.5) {
            m.renderY = m.position[1]
          } else {
            m.renderY += (m.position[1] - m.renderY) * renderYAlpha
          }

          updateAnimationController(m.animCtrl, 'death', dt, 0, def.speed ?? 3.4)
        }
        const ctx = m.molangCtx
        if (ctx) {
          ctx.lifeTime += dt
          ctx.animTime = m.animCtrl.stateTime
          ctx.movementSpeed = 0
          ctx.groundSpeed = 0
          ctx.modifiedMoveSpeed = 0
          ctx.verticalSpeed = m.netVel ? m.netVel[1] : m.velocity[1]
          ctx.isOnGround = m.onGround ? 1 : 0
          ctx.isMoving = 0
          ctx.isFrozen = 0
          ctx.isAggro = 0
          ctx.hurtTime = m.hurtTimer
          ctx.yawSpeed = 0
        }

        if (m.deathTimer >= (m.deathDuration || 0.78) && !m.deathSmokeSpawned) {
          this._spawnDeathSmoke(particles, m)
        }
        continue
      }

      if (def.stationary) {
        m.animTime += dt
        continue
      }

      const prevX = m.position[0]
      const prevY = m.position[1]
      const prevZ = m.position[2]

      const isLocalFaceGrab = Boolean(
        m.id === 'recluse' &&
        m.spiderPhase === 'face_grab' &&
        localFaceAnchor?.id &&
        m.faceGrabTargetId === localFaceAnchor.id &&
        Array.isArray(localFaceAnchor.position)
      )
      if (isLocalFaceGrab) {
        const eyePos = [
          localFaceAnchor.position[0],
          localFaceAnchor.position[1] + (localFaceAnchor.eyeHeight ?? 1.62),
          localFaceAnchor.position[2],
        ]
        this._anchorMobToPlayerFace(m, eyePos, localFaceAnchor.camFront || this._hostCamFrontFallback, true)
      } else {
        if (m.netTargetPos) {
          if (m.netUpdateAge < 0.12 && m.netVel && !m.isFrozen) {
            m.netUpdateAge += dt
            const scale = m.isBaby ? 0.58 : 1.0
            const hw = (def.hitbox?.width ?? 0.7) * 0.5 * scale
            const h = (def.hitbox?.height ?? 2.0) * scale
            const nx = m.netTargetPos[0] + m.netVel[0] * dt
            const nz = m.netTargetPos[2] + m.netVel[2] * dt
            if (!world || !this.collidesAt(world, nx, m.netTargetPos[1], nz, hw, h)) {
              m.netTargetPos[0] = nx
              m.netTargetPos[2] = nz
            }
            if (Math.abs(m.netVel[1]) > 0.25) {
              const ny = m.netTargetPos[1] + m.netVel[1] * dt
              if (!world || !this.collidesAt(world, m.netTargetPos[0], ny, m.netTargetPos[2], hw, h)) {
                m.netTargetPos[1] = ny
              }
            }
          }
          m.position[0] += (m.netTargetPos[0] - m.position[0]) * posAlpha
          m.position[1] += (m.netTargetPos[1] - m.position[1]) * posAlpha
          m.position[2] += (m.netTargetPos[2] - m.position[2]) * posAlpha
        }

        if (def.canClimb && m.netTargetNormal && m.netTargetClimbFwd) {
          const nAlpha = 1 - Math.exp(-15 * dt)
          const tgtNx = m.climbAttached ? m.netTargetNormal[0] : 0
          const tgtNy = m.climbAttached ? m.netTargetNormal[1] : 1
          const tgtNz = m.climbAttached ? m.netTargetNormal[2] : 0
          const fallbackYaw = typeof m.netTargetYaw === 'number' ? m.netTargetYaw : (m.yaw || 0)
          const tgtFx = m.climbAttached ? m.netTargetClimbFwd[0] : Math.sin(fallbackYaw)
          const tgtFy = m.climbAttached ? m.netTargetClimbFwd[1] : 0
          const tgtFz = m.climbAttached ? m.netTargetClimbFwd[2] : Math.cos(fallbackYaw)
          rotateUnitVecToward(
            m.renderNormal,
            tgtNx, tgtNy, tgtNz,
            nAlpha,
            m.renderForward[0] || tgtFx, m.renderForward[1] || tgtFy, m.renderForward[2] || tgtFz
          )
          rotateUnitVecToward(m.renderForward, tgtFx, tgtFy, tgtFz, nAlpha, tgtNx, tgtNy, tgtNz)
        }

        if (Math.abs(m.position[1] - m.renderY) > 1.5) {
          m.renderY = m.position[1]
        } else {
          m.renderY += (m.position[1] - m.renderY) * renderYAlpha
        }
      }

      const prevYaw = m.yaw
      const isFaceGrabSynced = Boolean(isLocalFaceGrab || (m.id === 'recluse' && m.spiderPhase === 'face_grab' && m.faceGrabTargetId))
      if (!isFaceGrabSynced && typeof m.netTargetYaw === 'number') {
        const diff = normalizeAngle(m.netTargetYaw - m.yaw)
        m.yaw = normalizeAngle(m.yaw + diff * yawAlpha)
      }
      if (!Number.isFinite(m.headYaw)) m.headYaw = m.yaw
      if (!isFaceGrabSynced && typeof m.netTargetHeadYaw === 'number') {
        const hdiff = normalizeAngle(m.netTargetHeadYaw - m.headYaw)
        m.headYaw = normalizeAngle(m.headYaw + hdiff * yawAlpha)
      }
      if (m.id === 'npc') {
        const apTarget = Number.isFinite(m.netTargetAimPitch) ? m.netTargetAimPitch : 0
        m.aimPitch = (m.aimPitch || 0) + (apTarget - (m.aimPitch || 0)) * yawAlpha
      }
      if (m.id === 'stalker' || def?.senseMode === 'stalk_ambush') {
        const ptTarget = Number.isFinite(m.netTargetStalkPeekTilt) ? m.netTargetStalkPeekTilt : 0
        m.stalkPeekTilt = (m.stalkPeekTilt || 0) + (ptTarget - (m.stalkPeekTilt || 0)) * yawAlpha
      }
      const yawDelta = normalizeAngle(m.yaw - prevYaw)
      m.yawSpeed = (Math.abs(yawDelta) / Math.max(0.001, dt)) * (180 / Math.PI)

      const vx = m.netVel ? m.netVel[0] : m.velocity[0]
      const vy = m.netVel ? m.netVel[1] : m.velocity[1]
      const vz = m.netVel ? m.netVel[2] : m.velocity[2]
      const actualHorizSpeed = def.canClimb
        ? Math.hypot(m.position[0] - prevX, m.position[1] - prevY, m.position[2] - prevZ) / Math.max(0.001, dt)
        : Math.hypot(m.position[0] - prevX, m.position[2] - prevZ) / Math.max(0.001, dt)
      const velHoriz = def.canClimb ? Math.hypot(vx, vy, vz) : Math.hypot(vx, vz)
      m.groundSpeed = (m.isFrozen || m.isCuddlingBed || m.spiderPhase === 'face_grab') ? 0 : (actualHorizSpeed * 0.55 + velHoriz * 0.45)
      m.walkDistance += m.groundSpeed * dt
      const fgHitTarget = m.faceGrabHitAnimTimer > 0 ? 1 : 0
      m._faceGrabHitBlend = (m._faceGrabHitBlend || 0) + (fgHitTarget - (m._faceGrabHitBlend || 0)) * (1 - Math.exp(-26 * dt))
      if (!m.isFrozen) m.animTime += dt

      const assets = this.getEntityAssets(def)
      const animNames = def.animations || null

      if (!def.floating) {
        if (!m.onGround) {
          m.airTime = (m.airTime || 0) + dt
          m.airPeakY = Math.max(m.airPeakY ?? m.position[1], m.position[1])
        } else {
          if (!m.wasOnGround && (m.airTime >= 0.14 || ((m.airPeakY ?? m.position[1]) - m.position[1]) >= 0.35)) {
            const landAnim = this._getExactStateAnim(assets, m.id, animNames, 'land')
            if (landAnim) {
              m.landAnimDuration = landAnim.length || 0.28
              m.landAnimTimer = m.landAnimDuration
            }
          }
          m.airTime = 0
          m.airPeakY = m.position[1]
        }
        m.wasOnGround = m.onGround
      }

      if (m.inWater && world && !def.floating) {
        const scale = m.isBaby ? 0.58 : 1.0
        const hw = (def.hitbox?.width ?? 0.7) * 0.5 * scale
        const h = (def.hitbox?.height ?? 2.0) * scale
        const ws = this.getMobWaterState(world, m, hw, h)
        m.waterSubmergence = ws.submergence
        m.waterSurfaceY = ws.surfaceY
      } else {
        m.waterSubmergence = 0
      }

      const isRunEligible = Boolean(
        m.isAggro ||
        m.isRetreating ||
        m.id === 'mailman' ||
        (m.id === 'npc' && m.groundSpeed >= (def.chaseSpeed ?? 5.2) * 0.88)
      )
      const prevMobAnimState = m.animCtrl?.currentState || 'idle'
      const targetAnimState = this._resolveLocomotionAnimState(m, def, assets, animNames, vy, isRunEligible)
      const baseMobSpd = Math.max(1.2, def.speed ?? 3.4)
      if (this._isHumanoidSwimmer(m.id, def)) {
        if (targetAnimState === 'walk' || targetAnimState === 'run') {
          m._airLocoState = targetAnimState
          m._airLocoTime = m.animCtrl?.stateTime || 0
          m._airLocoElapsed = 0
          m._airLocoBlend = 0
        } else if (targetAnimState === 'jump' || targetAnimState === 'airborne') {
          if (prevMobAnimState === 'walk' || prevMobAnimState === 'run') {
            m._airLocoState = prevMobAnimState
            m._airLocoTime = m.animCtrl?.stateTime || 0
            m._airLocoElapsed = 0
            m._airLocoBlend = Math.max(0.25, Math.min(1, (m.groundSpeed - 0.10) / (baseMobSpd * 0.55)))
          } else if (prevMobAnimState !== 'jump' && prevMobAnimState !== 'airborne') {
            m._airLocoBlend = 0
            m._airLocoElapsed = 0
          } else if ((m._airLocoBlend || 0) > 0.01) {
            m._airLocoElapsed = (m._airLocoElapsed || 0) + dt
            if (m.groundSpeed < 0.12) {
              m._airLocoBlend = Math.max(0, m._airLocoBlend * Math.exp(-6 * dt))
              if (m._airLocoBlend < 0.01) m._airLocoBlend = 0
            }
          }
        } else {
          m._airLocoElapsed = 0
          m._airLocoBlend = 0
        }
      } else {
        m._airLocoElapsed = 0
        m._airLocoBlend = 0
      }

      const overlayK = 1 - Math.exp(-12 * dt)
      const atkTargetBlend = m.attackAnimTimer > 0 ? Math.min(1, m.attackAnimTimer / 0.08, Math.max(0.01, (m.attackAnimDuration - m.attackAnimTimer) / 0.05)) : 0
      m._atkBlend = (m._atkBlend || 0) + (atkTargetBlend - (m._atkBlend || 0)) * (1 - Math.exp(-24 * dt))
      const landTargetBlend = m.landAnimTimer > 0 ? Math.min(1, m.landAnimTimer / 0.12) : 0
      m._landBlend = (m._landBlend || 0) + (landTargetBlend - (m._landBlend || 0)) * (1 - Math.exp(-18 * dt))
      if (m.id === 'npc') {
        const heldId = m.equippedWeapon?.item?.id || m.equippedWeapon?.id || m.netWeaponId || null
        const heldDef = heldId ? Registry.getItem(heldId) : null
        const holdSpec = Registry.getThirdPersonHoldSpec(heldDef)
        const isGun = Boolean(heldDef && holdSpec.holdPose === 'hold_pistol')
        const isReload = Boolean(heldDef && isGun && (m.gunReloadTimer > 0 || m.netGunReloading))
        const suppressWaterHands = targetAnimState === 'swim'
        if (isReload && m.netGunReloading && m.gunReloadTimer <= 0 && !m.isCuddlingBed && !suppressWaterHands) {
          const totalDur = Math.max(0.4, m.gunReloadDuration || Math.max(1.4, (heldDef.reloadTime ?? 1.35) * 1.45))
          m.netGunReloadElapsed = Math.min(totalDur, (m.netGunReloadElapsed || 0) + dt)
        } else if (!isReload) {
          m.netGunReloadElapsed = 0
        }
        const targetHold = heldDef && !m.isCuddlingBed && !suppressWaterHands ? holdSpec.holdWeight : 0
        const targetReload = isReload && !m.isCuddlingBed && !suppressWaterHands ? 1.0 : 0
        const targetShoot = heldDef && isGun && !isReload && !suppressWaterHands && m.gunShootAnimTimer > 0 ? 1.0 : 0
        m._holdBlend = (m._holdBlend || 0) + (targetHold - (m._holdBlend || 0)) * overlayK
        const reloadK = targetReload > 0 ? (1 - Math.exp(-22 * dt)) : (1 - Math.exp(-16 * dt))
        m._reloadBlend = (m._reloadBlend || 0) + (targetReload - (m._reloadBlend || 0)) * reloadK
        m._shootBlend = (m._shootBlend || 0) + (targetShoot - (m._shootBlend || 0)) * (1 - Math.exp(-24 * dt))
      }

      updateAnimationController(m.animCtrl, targetAnimState, dt, m.groundSpeed, baseMobSpd)
      const ctx = m.molangCtx
      if (ctx) {
        if (!m.isFrozen) ctx.lifeTime += dt
        ctx.animTime = m.animCtrl.stateTime
        ctx.movementSpeed = m.isFrozen ? 0 : Math.hypot(vx, vy, vz)
        ctx.groundSpeed = m.groundSpeed
        ctx.modifiedMoveSpeed = Math.min(2.0, m.groundSpeed / Math.max(1.2, def.speed ?? 3.4))
        ctx.walkDistance = m.walkDistance
        ctx.verticalSpeed = vy
        ctx.isOnGround = m.onGround ? 1 : 0
        ctx.isMoving = m.groundSpeed > 0.28 ? 1 : 0
        ctx.isInWater = m.inWater ? 1 : (world && typeof world.isWater === 'function' && world.isWater(m.position[0], m.position[1] + 0.1, m.position[2]) ? 1 : 0)
        ctx.isFrozen = m.isFrozen ? 1 : 0
        ctx.isAggro = m.isAggro ? 1 : 0
        ctx.hurtTime = m.hurtTimer
        ctx.yawSpeed = m.yawSpeed
        ctx.aimPitch = m.id === 'npc' ? Math.max(-75, Math.min(75, Number(m.aimPitch) || 0)) : 0
      }
    }
  }


  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(MobManagerClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
