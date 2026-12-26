import {
  BFS_DIRS, A_STAR_DIRS, HUMANOID_DEATH_ENTITY_IDS, HUMANOID_SWIM_ENTITY_IDS,
  FOLLOWER_BAG_SLOTS, FOLLOWER_MAX_HP, HEAD_TURN_LIMIT_RAD, HEAD_TURN_MAX_TWIST_RAD,
  RAGDOLL_DEG, FLASHLIGHT_SAMPLE_FRACS, MOB_DEPEN_OPTS,
  resolveMobSoundKey, normalizeAngle, rotateUnitVecToward, bfsCellKey, mobChunkKeyInt,
  MOB_VS, MOB_FS,
} from './mobs/shared.js'
import { installMobPathfinding } from './mobs/pathfinding.js'
import { installMobClientSync } from './mobs/client_sync.js'
import { installMobRenderer } from './mobs/renderer.js'
import { randomUUID } from 'node:crypto'
import { mat4 } from 'gl-matrix'
import { Registry } from './registry.js'
import { CHUNK_HEIGHT, BLOCKS, FLOOR_Y, ROOF_TOP_Y } from './world.js'
import { evaluateWorldLightAt, evaluateWorldLightInto, evaluateWorldSkyLightAt } from './mesher.js'
import { getJournalEntryCount } from './computer.js'
import { isBoxInFrustum, raycastSolidSegment } from './raycast.js'
import { distSqXZ } from './utils.js'
import {
  parseBlockbenchModel,
  parseBlockbenchAnimations,
  evaluateRigPose,
  loadModelFileOrDefault,
  loadAnimationFileOrDefault,
  createAnimationControllerState,
  updateAnimationController,
  applyHeldItemTransform,
} from './blockbench.js'
import { createProgram, createIndexedMesh, setFlashlightUniforms, extractCameraPos, doesMeshHaveCutoutAlpha } from './gl_utils.js'
import {
  worldCollidesAt,
  worldGroundHeightAt,
  worldOverlapDepth,
  worldDepenetrateBox,
  worldStepUpHeight,
} from './physics.js'
import { buildItemMeshData } from './entities.js'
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
} from './ragdoll.js'


export class MobManager {
  constructor(gl, atlas) {
    this.gl = gl
    this.atlas = atlas
    this.mobs = []
    this.hallucinations = []
    this.nextMobUid = 1
    this.assetsByEntity = new Map()
    this._sharedDeathAnimations = null
    this._sharedSwimAnimations = null
    this._sharedHumanoidAnimations = null
    this._pendingClientDeathSmokes = []
    this.itemMeshCache = new Map()
    this.modelMatrix = mat4.create()
    this.itemMatrix = mat4.create()
    this._glitchBoneMatrix = mat4.create()
    this.spawnTimer = 1.5
    this.onNetworkSound = null
    this.onFollowerDeath = null
    this.skinManager = null
    this._animLayers = []
    this._baseLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._airLocoLayer = { anim: null, time: 0, weight: 0, ctx: null }
    this._prevLayer = { anim: null, time: 0, weight: 0, ctx: null }
    this._fadeLayerPool = [
      { anim: null, time: 0, weight: 0, ctx: null, isCrossfade: true },
      { anim: null, time: 0, weight: 0, ctx: null, isCrossfade: true },
      { anim: null, time: 0, weight: 0, ctx: null, isCrossfade: true },
    ]
    this._holdLayer = { anim: null, time: 0, weight: 0.72, ctx: null }
    this._aimLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._atkLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._holdBalloonLayer = { anim: null, time: 0, weight: 0.94, ctx: null }
    this._faceGrabHitLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._shootLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._reloadLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._landLayer = { anim: null, time: 0, weight: 0, ctx: null }
    this._partyHatCache = undefined
    this._partyHatMatrix = mat4.create()
    this._partyHatOffset = [0, 0, 0]
    this._particles = null
    this._blackoutZonesScratch = []
    this._blackoutZonePool = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]
    this._bfsSearchesLeft = 4
    this._bfsNodesLeft = 1000
    this._lastBfsMaxY = 0
    this._lastBfsReachedGoal = false
    this._fleeDirScratch = [0, 0]
    this._steerDirScratch = [0, 0]
    this._posScratch = [0, 0, 0]
    this._scaleScratch = [1, 1, 1]
    this._ragdollPivotScratch = [0, 0, 0]
    this._climbTangentScratch = [0, 0, 0]
    this._hostCamFrontFallback = [0, 0, -1]
    this._stalkerCooldownByPlayer = new Map()
    this._jumpscareCooldownByPlayer = new Map()
    this._activePlayersScratch = []
    this._localPlayerActor = {
      id: 'host',
      isLocal: true,
      player: null,
      position: null,
      eyeHeight: 1.62,
      camFront: null,
      isCreative: false,
      isCrouched: false,
      isSprinting: false,
      sprintSpeed: 8.525,
      lyingInBed: null,
      helmetId: null,
      flashlight: null,
    }
    this._collisionActorsScratch = []
    this._localCollisionActor = {
      isLocal: true,
      player: null,
      position: null,
      velocity: null,
      hw: 0.3,
      h: 1.8,
      flyMode: false,
      isCreative: false,
    }
    this._remoteCollisionActorsPool = []
    this._bfsVisited = new Set()
    this._bfsUsedThisFrame = 0
    this._bfsQueue = []
    this._bfsNodePool = []
    this._aStarHeap = []
    this._aStarNodeMap = new Map()
    this._lastBfsPath = []
    this._bfsRevNodesScratch = []
    this._mobsByChunk = new Map()
    this._spatialQueryStamp = 1
    this._meleeRayOrigin = [0, 0, 0]
    this._meleeRayDir = [0, 0, 0]
    this._losRayOrigin = [0, 0, 0]
    this._losRayDir = [0, 0, 0]
    this._lightColorScratch = [0, 0, 0]

    this._vaoExt = gl.getExtension?.('OES_vertex_array_object') || null
    this._texSortIdMap = new WeakMap()
    this._nextTexSortId = 1
    this._visibleMobsScratch = []
    this._cmpVisibleMobs = (a, b) => (a._renderSortKey || 0) - (b._renderSortKey || 0)
    this._heldBalloonShadowMatrix = mat4.create()
    this._heldBalloonShadowPos = [0, 0, 0]
    this._heldBalloonExtraMeshes = [{ mesh: null, matrix: this._heldBalloonShadowMatrix, texture: null }]

    this.program = createProgram(gl, MOB_VS, MOB_FS)
    this.aPos = gl.getAttribLocation(this.program, 'aPosition')
    this.aUV = gl.getAttribLocation(this.program, 'aUV')
    this.aShade = gl.getAttribLocation(this.program, 'aShade')
    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uView = gl.getUniformLocation(this.program, 'uView')
    this.uModel = gl.getUniformLocation(this.program, 'uModel')
    this.uTex = gl.getUniformLocation(this.program, 'uTex')
    this.uLightColor = gl.getUniformLocation(this.program, 'uLightColor')
    this.uAmbientColor = gl.getUniformLocation(this.program, 'uAmbientColor')
    this.uSkyColor = gl.getUniformLocation(this.program, 'uSkyColor')
    this.uSkyLight = gl.getUniformLocation(this.program, 'uSkyLight')
    this.uEmissiveAlpha = gl.getUniformLocation(this.program, 'uEmissiveAlpha')
    this.uEmissiveBoost = gl.getUniformLocation(this.program, 'uEmissiveBoost')
    this.uTime = gl.getUniformLocation(this.program, 'uTime')
    this.uTexSize = gl.getUniformLocation(this.program, 'uTexSize')
    this.uEntitySeed = gl.getUniformLocation(this.program, 'uEntitySeed')
    this.uEmissiveAnim = gl.getUniformLocation(this.program, 'uEmissiveAnim')
    this.uStaticIntensity = gl.getUniformLocation(this.program, 'uStaticIntensity')
    this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
    this.uFogNear = gl.getUniformLocation(this.program, 'uFogNear')
    this.uFogFar = gl.getUniformLocation(this.program, 'uFogFar')
    this.uPosterize = gl.getUniformLocation(this.program, 'uPosterize')
    this.uDynamicMode = gl.getUniformLocation(this.program, 'uDynamicMode')
    this.uFlashlightPos = gl.getUniformLocation(this.program, 'uFlashlightPos')
    this.uFlashlightDir = gl.getUniformLocation(this.program, 'uFlashlightDir')
    this.uFlashlightOn = gl.getUniformLocation(this.program, 'uFlashlightOn')
    this.uAlphaMode = gl.getUniformLocation(this.program, 'uAlphaMode')
  }

  _isDamageImmune(m) {
    return Boolean(m?.def?.damageImmune || m?.id === 'stalker')
  }

  _usesFlashlightFreezeDespawn(m) {
    return Boolean(
      m?.def?.flashlightFreezeDespawn ||
      m?.def?.lightReaction?.behavior === 'flashlight_freeze_despawn' ||
      m?.id === 'stalker'
    )
  }

  _usesChoppyAnim(m) {
    return Boolean(m?.def?.choppyAnim || m?.id === 'stalker')
  }

  _usesStaticWarp(m) {
    return Boolean(m?.def?.staticCorruption || m?.def?.staticWarp || m?.id === 'stalker')
  }

  _noRandomRoam(m) {
    return Boolean(m?.def?.noRandomRoam || m?.id === 'stalker' || m?.def?.senseMode === 'stalk_ambush')
  }

  _getImpassableLightThreshold(m) {
    if (!m) return 0
    if (typeof m.def?.impassableLightThreshold === 'number') {
      return Math.max(0, m.def.impassableLightThreshold)
    }
    return m.id === 'stalker' ? 0.50 : 0
  }

  _isLightBlocked(world, x, y, z, threshold, elapsedTime = 0, fromLight = 0) {
    if (!world || !(threshold > 0)) return false
    const lvl = this.evaluateLightLevel(world, x, y + 0.5, z, elapsedTime)
    if (lvl < threshold) return false
    return fromLight < threshold || lvl >= fromLight - 0.02
  }

  _computeStaticGlitchLevel(m, animClock) {
    if (!m) return 0
    if (m._isHallucination) return Math.min(1.55, 0.75 + (m._vanishFrac || 0) * 0.8)
    if (!this._usesStaticWarp(m)) return 0
    let level = 0
    const ambientFloor = typeof m.def?.staticAmbient === 'number'
      ? Math.max(0, m.def.staticAmbient)
      : (m.id === 'stalker' ? 0.12 : 0)
    if (ambientFloor > 0) {
      const seed = (m.uid || 1) * 1.731
      const tick = Math.floor(animClock * 11.0 + seed * 19.0)
      const h = Math.abs(Math.sin(tick * 12.9898 + seed * 78.233) * 43758.5453) % 1
      const microSpike = h > 0.87 ? 0.26 : (h > 0.72 ? 0.10 : 0)
      level = Math.max(level, ambientFloor + microSpike)
    }
    if ((m.staticBurstTimer || 0) > 0) {
      const dur = Math.max(0.15, m.staticBurstDuration || 0.52)
      const frac = Math.min(1, Math.max(0, m.staticBurstTimer / dur))
      level = Math.max(level, 0.38 + frac * 0.72)
    }
    if (m.flashlightFrozen || (m.flashlightBeamTime || 0) > 0.02) {
      const despawnTime = Math.max(0.5, m.def?.flashlightDespawnTime ?? 2.5)
      const beamFrac = Math.min(1, Math.max(0, (m.flashlightBeamTime || 0) / despawnTime))
      const beamLevel = m.flashlightFrozen
        ? (0.62 + beamFrac * 0.88)
        : (beamFrac * 0.52)
      level = Math.max(level, beamLevel)
    }
    return Math.min(1.6, level)
  }

  _play3D(audio, key, pos, opts = {}) {
    const resolvedKey = resolveMobSoundKey(key)
    if (!resolvedKey || !Array.isArray(pos) || pos.length < 3) return
    if (audio) audio.play3D(resolvedKey, pos, opts)
    if (this.onNetworkSound) this.onNetworkSound(resolvedKey, pos, opts)
  }

  _getFloorStepSoundKey(world, x, y, z) {
    if (!world) return 'player_step'
    const ix = Math.floor(x)
    const iz = Math.floor(z)
    let bid = world.getBlock(ix, Math.floor(y - 0.15), iz)
    if (bid === BLOCKS.AIR) {
      bid = world.getBlock(ix, Math.floor(y - 0.6), iz)
    }
    return Registry.getBlock(bid)?.sounds?.step || 'player_step'
  }

  _getMobStepProfile(m, def, isFast, isClimbing) {
    const id = m.id
    if (id === 'warden') {
      return {
        forceKey: 'stone_step',
        stride: isFast ? 1.45 : 1.85,
        volume: isFast ? 0.62 : 0.44,
        pitchMin: 0.44,
        pitchMax: 0.54,
        maxDistance: 32,
        rolloff: 1.4,
      }
    }
    if (id === 'hollow_maw') {
      return {
        stride: isFast ? 1.35 : 1.65,
        volume: isFast ? 0.50 : 0.38,
        pitchMin: 0.68,
        pitchMax: 0.82,
        maxDistance: isFast ? 26 : 22,
        rolloff: 1.3,
      }
    }
    if (id === 'surge') {
      return {
        stride: isFast ? 1.20 : 1.45,
        volume: isFast ? 0.46 : 0.34,
        pitchMin: 0.78,
        pitchMax: 0.92,
        maxDistance: isFast ? 26 : 22,
        rolloff: 1.3,
      }
    }
    if (id === 'hound') {
      return {
        stride: isFast ? 0.92 : 1.15,
        volume: isFast ? 0.36 : 0.24,
        pitchMin: 1.12,
        pitchMax: 1.28,
        maxDistance: isFast ? 22 : 18,
        rolloff: 1.35,
      }
    }
    if (id === 'recluse') {
      return {
        stride: isClimbing ? 0.80 : (isFast ? 0.75 : 0.95),
        volume: isClimbing ? 0.24 : (isFast ? 0.28 : 0.19),
        pitchMin: 1.28,
        pitchMax: 1.55,
        maxDistance: isFast ? 20 : 16,
        rolloff: 1.4,
      }
    }
    if (id === 'stalker') {
      return {
        stride: isFast ? 1.20 : 1.55,
        volume: isFast ? 0.34 : 0.20,
        pitchMin: 0.80,
        pitchMax: 0.96,
        maxDistance: isFast ? 22 : 18,
        rolloff: 1.4,
      }
    }
    if (id === 'partygoer') {
      return {
        stride: isFast ? 1.12 : 1.38,
        volume: isFast ? 0.40 : 0.28,
        pitchMin: 0.94,
        pitchMax: 1.12,
        maxDistance: isFast ? 24 : 20,
        rolloff: 1.35,
      }
    }
    if (id === 'mailman') {
      return {
        stride: isFast ? 1.12 : 1.32,
        volume: isFast ? 0.38 : 0.28,
        pitchMin: 0.95,
        pitchMax: 1.12,
        maxDistance: isFast ? 22 : 18,
        rolloff: 1.35,
      }
    }
    // Default human-scale stride (npc, faceling, sentinel, custom grounded mobs)
    return {
      stride: isFast ? 1.22 : 1.48,
      volume: isFast ? 0.40 : 0.28,
      pitchMin: 0.88,
      pitchMax: 1.10,
      maxDistance: isFast ? 24 : 20,
      rolloff: 1.35,
    }
  }

  _spawnDamageParticle(mob, knockDir = null, hitOptions = null, particlesOverride = null) {
    const effectId = mob?.def?.damage_particle
    if (!effectId || typeof effectId !== 'string') return
    const ps = particlesOverride || this._particles
    if (!ps || typeof ps.spawnEffect !== 'function') return
    const scale = mob.isBaby ? 0.58 : 1.0
    const h = (mob.def?.hitbox?.height ?? 1.8) * scale
    let origin
    if (
      Array.isArray(hitOptions?.hitPos) &&
      hitOptions.hitPos.length >= 3 &&
      Number.isFinite(hitOptions.hitPos[0]) &&
      Number.isFinite(hitOptions.hitPos[1]) &&
      Number.isFinite(hitOptions.hitPos[2])
    ) {
      origin = [hitOptions.hitPos[0], hitOptions.hitPos[1], hitOptions.hitPos[2]]
    } else {
      origin = [mob.position[0], mob.position[1] + h * 0.55, mob.position[2]]
    }
    if (Array.isArray(knockDir) && knockDir.length >= 3) {
      const kx = Number(knockDir[0]) || 0
      const ky = Number(knockDir[1]) || 0
      const kz = Number(knockDir[2]) || 0
      const kLen = Math.hypot(kx, ky, kz)
      if (kLen > 1e-4) {
        const dirVec = [
          -kx / kLen,
          Math.max(0.22, (-ky / kLen) * 0.35 + 0.25),
          -kz / kLen,
        ]
        ps.spawnEffect(effectId, origin, { dir: dirVec })
        if (effectId === 'blood') {
          ps.spawnEffect('blood_mist', origin, { dir: dirVec })
        }
        return
      }
    }
    ps.spawnEffect(effectId, origin)
    if (effectId === 'blood') {
      ps.spawnEffect('blood_mist', origin)
    }
  }

  getFaceGrabMobForPlayer(playerId = 'host') {
    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (!m || m.isDying) continue
      if (m.id === 'recluse' && m.spiderPhase === 'face_grab' && m.faceGrabTargetId === playerId) {
        return m
      }
    }
    return null
  }

  _anchorMobToPlayerFace(m, eyePos, camFront = null, snapRender = false) {
    if (!m || !Array.isArray(eyePos) || eyePos.length < 3) return
    let fx = Array.isArray(camFront) && Number.isFinite(camFront[0]) ? camFront[0] : 0
    let fy = Array.isArray(camFront) && Number.isFinite(camFront[1]) ? camFront[1] : 0
    let fz = Array.isArray(camFront) && Number.isFinite(camFront[2]) ? camFront[2] : -1
    const fl = Math.hypot(fx, fy, fz)
    if (fl > 1e-4) {
      fx /= fl; fy /= fl; fz /= fl
    } else {
      fx = 0; fy = 0; fz = -1
    }
    let rx = -fz
    let rz = fx
    const rl = Math.hypot(rx, rz)
    if (rl > 1e-4) {
      rx /= rl; rz /= rl
    } else {
      rx = 1; rz = 0
    }
    // Right x Forward = Camera Up
    const ux = -rz * fy
    const uy = rz * fx - rx * fz
    const uz = rx * fy

    m.position[0] = eyePos[0] + fx * 0.36 - ux * 0.28
    m.position[1] = eyePos[1] + fy * 0.36 - uy * 0.28
    m.position[2] = eyePos[2] + fz * 0.36 - uz * 0.28
    m.renderY = m.position[1]
    m.velocity[0] = 0
    m.velocity[1] = 0
    m.velocity[2] = 0
    m.groundSpeed = 0
    m.onGround = false
    m.climbAttached = true
    m.climbNormal[0] = fx
    m.climbNormal[1] = fy
    m.climbNormal[2] = fz
    m.climbForward[0] = ux
    m.climbForward[1] = uy
    m.climbForward[2] = uz
    if (snapRender) {
      m.renderNormal[0] = fx
      m.renderNormal[1] = fy
      m.renderNormal[2] = fz
      m.renderForward[0] = ux
      m.renderForward[1] = uy
      m.renderForward[2] = uz
    }
    m.yaw = Math.atan2(-fx, -fz)
    m.headYaw = m.yaw
  }

  syncFaceGrabs(localActorId = 'host', localEyePos = null, localCamFront = null, remotePlayers = null) {
    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (!m || m.isDying || m.id !== 'recluse' || m.spiderPhase !== 'face_grab') continue
      if (m.faceGrabTargetId === localActorId && Array.isArray(localEyePos) && localEyePos.length >= 3) {
        this._anchorMobToPlayerFace(m, localEyePos, localCamFront || this._hostCamFrontFallback, true)
        continue
      }
      if (Array.isArray(remotePlayers)) {
        for (let r = 0; r < remotePlayers.length; r++) {
          const rp = remotePlayers[r]
          if (!rp || rp.id !== m.faceGrabTargetId || !Array.isArray(rp.position)) continue
          const rpEye = [
            rp.position[0],
            rp.position[1] + (rp.eyeHeight ?? 1.62),
            rp.position[2],
          ]
          this._anchorMobToPlayerFace(m, rpEye, rp.camFront || this._hostCamFrontFallback, true)
          break
        }
      }
    }
  }

  attachRecluseToFace(m, targetActor, audio = null, world = null) {
    if (!m || m.isDying || m.id !== 'recluse' || !targetActor?.position) return false
    if (targetActor.isCreative || targetActor.lyingInBed) return false
    if (targetActor.isLocal && targetActor.player && targetActor.player.health <= 0) return false
    if (world) {
      const mScale = m.isBaby ? 0.58 : 1.0
      const mH = (m.def?.hitbox?.height ?? 0.78) * mScale
      const tH = targetActor.player?.height ?? targetActor.height ?? 1.8
      const tEyeH = targetActor.eyeHeight ?? targetActor.player?.eyeHeight ?? 1.62
      if (!this.canMeleeReachTarget(world, m.position, mH, targetActor.position, tH, tEyeH)) {
        return false
      }
    }
    const targetId = targetActor.id || 'host'
    if (this.getFaceGrabMobForPlayer(targetId)) return false

    const lCfg = m.def?.lunge || {}
    m.spiderPhase = 'face_grab'
    m.faceGrabTargetId = targetId
    m.faceGrabHits = 0
    m.faceGrabDmgTimer = Math.max(0.25, lCfg.faceGrabInterval ?? 1.0)
    m.faceGrabHitAnimTimer = 0
    m.lungeWillGrab = false
    m.lungeAirTimer = 0
    m.lungePrepTimer = 0
    m.isLungePrep = false
    m.isFrozen = false
    m.isAggro = true
    m.attackAnimTimer = 0
    m.lungeCooldown = lCfg.cooldown ?? 3.4

    const eyePos = [
      targetActor.position[0],
      targetActor.position[1] + (targetActor.eyeHeight ?? 1.62),
      targetActor.position[2],
    ]
    this._anchorMobToPlayerFace(m, eyePos, targetActor.camFront || this._hostCamFrontFallback, true)
    if (audio || this.onNetworkSound) {
      this._play3D(audio, m.def?.sounds?.attack || 'recluse_attack', m.position, {
        volume: 0.9,
        pitchMin: 0.92,
        pitchMax: 1.06,
      })
    }
    return true
  }

  detachFaceGrab(m, knockDir = null, audio = null) {
    if (!m || m.spiderPhase !== 'face_grab') return false
    m.faceGrabTargetId = null
    m.faceGrabHits = 0
    m.faceGrabDmgTimer = 0
    m.lungeWillGrab = false
    m.spiderPhase = 'evade'
    m.spiderHidePos = null
    m.spiderHideTimer = 2.4
    m.climbAttached = false
    m.climbCooldown = 0.48
    m.climbNormal[0] = 0
    m.climbNormal[1] = 1
    m.climbNormal[2] = 0
    m.renderNormal[0] = 0
    m.renderNormal[1] = 1
    m.renderNormal[2] = 0
    m.onGround = false
    m.lungeAirTimer = 0
    m.isLungePrep = false
    m.lungeCooldown = Math.max(m.lungeCooldown || 0, 2.8)
    m.attackCooldown = Math.max(m.attackCooldown || 0, 0.85)
    let kx = Array.isArray(knockDir) && Number.isFinite(knockDir[0]) ? knockDir[0] : -m.climbNormal[0]
    let kz = Array.isArray(knockDir) && Number.isFinite(knockDir[2]) ? knockDir[2] : -m.climbNormal[2]
    if (kx * kx + kz * kz < 1e-8) {
      kx = Math.sin(m.yaw || 0)
      kz = Math.cos(m.yaw || 0)
    }
    const kl = Math.hypot(kx, kz) || 1
    m.velocity[0] = (kx / kl) * 6.6
    m.velocity[1] = Math.max(m.velocity[1], 4.2)
    m.velocity[2] = (kz / kl) * 6.6
    m.knockbackTimer = Math.max(m.knockbackTimer || 0, 0.35)
    if (audio || this.onNetworkSound) {
      this._play3D(audio, m.def?.sounds?.hurt || 'recluse_hurt', m.position, {
        volume: 0.85,
        pitchMin: 0.98,
        pitchMax: 1.12,
      })
    }
    return true
  }

  detachFaceGrabsForPlayer(playerId = 'host', knockDir = null, audio = null) {
    let detached = 0
    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (!m || m.isDying) continue
      if (m.id === 'recluse' && m.spiderPhase === 'face_grab' && m.faceGrabTargetId === playerId) {
        if (this.detachFaceGrab(m, knockDir, audio)) detached++
      }
    }
    return detached
  }

  strikeFaceGrabMob(m, damage = 2, hitDir = null, itemEntities = null, audio = null, attackerType = 'player', particlesOverride = null) {
    if (!m || m.isDying || m.id !== 'recluse' || m.spiderPhase !== 'face_grab') {
      return { hit: false, knockedOff: false, killed: false }
    }
    const prevParticles = this._particles
    if (particlesOverride) this._particles = particlesOverride
    const maxHits = Math.max(1, m.def?.lunge?.faceGrabHitsToBreak ?? 3)
    m.faceGrabHits = (m.faceGrabHits || 0) + 1
    const assets = this.getEntityAssets(m.def)
    const hitAnim = this._getExactStateAnim(assets, m.id, m.def.animations || null, 'face_grab_hit')
    m.faceGrabHitAnimDuration = hitAnim?.length || 0.24
    m.faceGrabHitAnimTimer = m.faceGrabHitAnimDuration
    m.meleeCooldown = 0
    const willBreak = m.faceGrabHits >= maxHits
    const hitPos = [m.position[0], m.position[1], m.position[2]]
    const killed = this.damageMob(
      m,
      damage,
      willBreak ? hitDir : null,
      itemEntities,
      audio,
      true,
      attackerType,
      null,
      { cause: 'melee', power: 0.9, keepFaceGrab: !willBreak, hitPos }
    )
    if (particlesOverride) this._particles = prevParticles
    if (!killed && willBreak) {
      this.detachFaceGrab(m, hitDir, audio)
    }
    return { hit: true, knockedOff: willBreak && !killed, killed }
  }

  getEntityAssets(def) {
    if (this.assetsByEntity.has(def.id)) return this.assetsByEntity.get(def.id)

    const geoJson = loadModelFileOrDefault(def.model || `${def.id}.geo.json`)
    const animJson = loadAnimationFileOrDefault(def.animation || `${def.id}.animation.json`)
    const texEntry = this.atlas.loadEntityTexture(def.texture || `${def.id}.png`)

    let variantTextures = null
    let variantTexEntries = null
    let variantHiddenBones = null
    if (Array.isArray(def.variants) && def.variants.length > 0) {
      variantTexEntries = def.variants.map((v) => {
        const texFile = typeof v === 'string' ? v : (v?.texture || def.texture || `${def.id}.png`)
        return this.atlas.loadEntityTexture(texFile)
      })
      variantTextures = variantTexEntries.map((e) => e.texture)
      const hasAnyHidden = def.variants.some((v) => v && Array.isArray(v.hideBones) && v.hideBones.length > 0)
      if (hasAnyHidden) {
        variantHiddenBones = def.variants.map((v) =>
          (v && Array.isArray(v.hideBones) && v.hideBones.length > 0) ? new Set(v.hideBones) : null
        )
      }
    }

    let roleTextures = null
    if (def.roleTextures && typeof def.roleTextures === 'object') {
      roleTextures = {}
      for (const [role, texFile] of Object.entries(def.roleTextures)) {
        if (typeof texFile === 'string' && texFile.length > 0) {
          const loaded = this.atlas.loadEntityTexture(texFile)
          if (loaded?.texture) roleTextures[role] = loaded.texture
        }
      }
    }

    const rig = parseBlockbenchModel(geoJson, { u0: 0, v0: 0, u1: 1, v1: 1 }, {
      encodeEmissive: true,
    })
    const animations = parseBlockbenchAnimations(animJson)
    const headBoneName = rig.bonesByName.has('head')
      ? 'head'
      : (rig.bonesByName.has('head_core') ? 'head_core' : null)

    const gl = this.gl
    const vaoExt = this._vaoExt
    const boneStride = 6 * Float32Array.BYTES_PER_ELEMENT
    if (vaoExt) vaoExt.bindVertexArrayOES(null)
    const boneBuffers = rig.boneList.map((bone) => {
      if (bone.indices.length === 0) return null
      const { vbo, ebo, indexCount, indexType16 } = createIndexedMesh(gl, bone.vertices, bone.indices, gl.STATIC_DRAW, { allowUint16: true })
      let vao = null
      if (vaoExt) {
        vao = vaoExt.createVertexArrayOES()
        vaoExt.bindVertexArrayOES(vao)
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
        gl.enableVertexAttribArray(this.aPos)
        gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, boneStride, 0)
        gl.enableVertexAttribArray(this.aUV)
        gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, boneStride, 3 * Float32Array.BYTES_PER_ELEMENT)
        gl.enableVertexAttribArray(this.aShade)
        gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, boneStride, 5 * Float32Array.BYTES_PER_ELEMENT)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo)
        vaoExt.bindVertexArrayOES(null)
      }
      const boneName = bone.name || ''
      const glitchAmpBase = boneName.includes('leg') ? 0.018 : (boneName.includes('head') ? 0.095 : 0.065)
      return { bone, vbo, ebo, vao, indexCount, indexType16, glitchAmpBase }
    })

    const emissiveAlphaMode = def.emissiveAlpha === 'cutout' || def.emissiveAlpha === 'alpha_test'
      ? 2.0
      : (def.emissiveAlpha ? 1.0 : 0.0)
    const emissiveBoost = typeof def.emissiveIntensity === 'number' && Number.isFinite(def.emissiveIntensity)
      ? Math.max(0.5, Math.min(2.0, def.emissiveIntensity))
      : 1.15

    const ea = def.emissiveAnim
    const emissiveAnimVec = ea
      ? [
          1.0,
          typeof ea.speed === 'number' && Number.isFinite(ea.speed) ? Math.max(0.05, Math.min(8.0, ea.speed)) : 1.0,
          typeof ea.activeChance === 'number' && Number.isFinite(ea.activeChance) ? Math.max(0.05, Math.min(0.98, ea.activeChance)) : 0.55,
          typeof ea.minBrightness === 'number' && Number.isFinite(ea.minBrightness) ? Math.max(0.0, Math.min(1.0, ea.minBrightness)) : 0.08,
        ]
      : [0.0, 0.0, 0.0, 0.0]

    let hasCutoutAlpha = false
    for (let bi = 0; bi < rig.boneList.length && !hasCutoutAlpha; bi++) {
      const bVerts = rig.boneList[bi].vertices
      if (!bVerts || bVerts.length === 0) continue
      if (doesMeshHaveCutoutAlpha(bVerts, 6, 3, texEntry)) {
        hasCutoutAlpha = true
        break
      }
      if (variantTexEntries) {
        for (let vi = 0; vi < variantTexEntries.length; vi++) {
          if (doesMeshHaveCutoutAlpha(bVerts, 6, 3, variantTexEntries[vi])) {
            hasCutoutAlpha = true
            break
          }
        }
      }
    }

    let texSortId = this._texSortIdMap.get(texEntry.texture)
    if (texSortId === undefined) {
      texSortId = this._nextTexSortId++
      this._texSortIdMap.set(texEntry.texture, texSortId)
    }

    const entry = {
      rig,
      animations,
      headBoneName,
      boneBuffers,
      texture: texEntry.texture,
      texSortId,
      texWidth: Math.max(1, Number(texEntry.width) || 64),
      texHeight: Math.max(1, Number(texEntry.height) || 64),
      variantTextures,
      variantHiddenBones,
      roleTextures,
      emissiveAlphaMode,
      emissiveBoost,
      emissiveAnimVec,
      hasCutoutAlpha,
      exactAnimCache: new Map(),
      renderAnimCache: new Map(),
    }
    this.assetsByEntity.set(def.id, entry)
    return entry
  }

  _supportsHeadTurn(m, def) {
    if (!m || !def || def.stationary || def.headTurn === false) return false
    if (m.id === 'angel' || m.id === 'balloon' || m.id === 'corpse') return false
    if (this.gl) {
      const assets = this.getEntityAssets(def)
      return Boolean(assets?.headBoneName)
    }
    return true
  }

  _getSharedDeathAnimations() {
    if (!this._sharedDeathAnimations) {
      const sharedJson = loadAnimationFileOrDefault('death_defaults.animation.json')
      this._sharedDeathAnimations = parseBlockbenchAnimations(sharedJson)
    }
    return this._sharedDeathAnimations
  }

  _getSharedSwimAnimations() {
    if (!this._sharedSwimAnimations) {
      const sharedJson = loadAnimationFileOrDefault('swim_defaults.animation.json')
      this._sharedSwimAnimations = parseBlockbenchAnimations(sharedJson)
    }
    return this._sharedSwimAnimations
  }

  _getSharedHumanoidAnimations() {
    if (!this._sharedHumanoidAnimations) {
      const sharedJson = loadAnimationFileOrDefault('humanoid.animation.json')
      this._sharedHumanoidAnimations = parseBlockbenchAnimations(sharedJson)
    }
    return this._sharedHumanoidAnimations
  }

  _isHumanoidSwimmer(entityId, def = null) {
    return Boolean(HUMANOID_SWIM_ENTITY_IDS.has(entityId) || def?.humanoid === true || def?.deathCategory === 'humanoid')
  }

  _getWaterAnim(assets, entityId, animNames = null, waterState = 'swim', def = null) {
    const shared = this._getSharedSwimAnimations()
    const explicitKey = animNames?.[waterState] || def?.animations?.[waterState] || null
    if (explicitKey) {
      const byExplicit = assets?.animations?.get(explicitKey) || shared.get(explicitKey)
      if (byExplicit) return byExplicit
    }
    const entitySpecific = assets?.animations?.get(`animation.${entityId}.${waterState}`)
    if (entitySpecific) return entitySpecific
    if (this._isHumanoidSwimmer(entityId, def)) {
      const bones = assets?.rig?.bonesByName
      if (bones?.has('torso')) {
        const torsoAnim = shared.get(`animation.humanoid_torso.${waterState}`)
        if (torsoAnim) return torsoAnim
      }
      if (bones?.has('root') && bones?.has('body')) {
        const rootBodyAnim = shared.get(`animation.humanoid_root_body.${waterState}`)
        if (rootBodyAnim) return rootBodyAnim
      }
      if (bones?.has('body')) {
        const bodyAnim = shared.get(`animation.humanoid_body.${waterState}`)
        if (bodyAnim) return bodyAnim
      }
      return shared.get(`animation.humanoid.${waterState}`) || null
    }
    return null
  }

  _getSwimAnim(assets, entityId, animNames = null, def = null) {
    return this._getWaterAnim(assets, entityId, animNames, 'swim', def)
  }

  _getFloatAnim(assets, entityId, animNames = null, def = null) {
    return this._getWaterAnim(assets, entityId, animNames, 'float', def)
  }

  _getDeathAnim(assets, entityId, animNames = null, def = null) {
    const shared = this._getSharedDeathAnimations()
    const explicitKey = animNames?.death || def?.animations?.death || null
    if (explicitKey) {
      const byExplicit = assets?.animations?.get(explicitKey) || shared.get(explicitKey)
      if (byExplicit) return byExplicit
    }
    const entitySpecific = assets?.animations?.get(`animation.${entityId}.death`)
    if (entitySpecific) return entitySpecific
    if (HUMANOID_DEATH_ENTITY_IDS.has(entityId) || def?.deathCategory === 'humanoid') {
      const hum = shared.get('animation.humanoid.death')
      if (hum) return hum
    }
    return shared.get('animation.hostile.death') || null
  }

  _spawnDeathSmoke(particles, m) {
    if (!particles || !m || m.deathSmokeSpawned) return
    m.deathSmokeSpawned = true
    const yOff = typeof m.def?.deathParticleYOffset === 'number'
      ? m.def.deathParticleYOffset
      : (m.id === 'balloon' ? 1.55 : (m.def?.floating ? 0.45 : -0.25))
    const effectId = m.def?.deathParticle || (m.id === 'balloon' ? 'confetti_explosion' : 'smoke_puff')
    particles.spawnEffect(effectId, [m.position[0], m.position[1] + yOff, m.position[2]])
  }

  _getExactStateAnim(assets, entityId, animNames, state, def = null) {
    const cache = assets.exactAnimCache
    if (cache.has(state)) return cache.get(state)
    const entityKey = `animation.${entityId}.${state}`
    const explicitKey = animNames?.[state] || null
    const preferEntityAnim = Boolean(entityId === 'stalker' || def?.preferEntityAnimations)
    let anim = null
    if (preferEntityAnim) {
      anim = assets.animations.get(entityKey) || (explicitKey ? assets.animations.get(explicitKey) : null) || null
    } else {
      anim = assets.animations.get(explicitKey || entityKey) || null
    }
    if (!anim && this._isHumanoidSwimmer(entityId, def)) {
      const hum = this._getSharedHumanoidAnimations()
      anim = hum.get(explicitKey || entityKey) || hum.get(`animation.humanoid.${state}`) || null
    }
    cache.set(state, anim)
    return anim
  }

  _getRenderStateAnim(assets, entityId, animNames, state, def = null) {
    const cache = assets.renderAnimCache
    if (cache.has(state)) return cache.get(state)
    if (state === 'death') {
      const deathAnim = this._getDeathAnim(assets, entityId, animNames, def)
      cache.set(state, deathAnim)
      return deathAnim
    }
    if (state === 'swim') {
      const swimAnim = this._getSwimAnim(assets, entityId, animNames, def)
      cache.set(state, swimAnim)
      return swimAnim
    }
    if (state === 'float') {
      const floatAnim =
        this._getFloatAnim(assets, entityId, animNames, def) ||
        this._getExactStateAnim(assets, entityId, animNames, 'idle') ||
        assets.animations.get(`animation.${entityId}.idle`) ||
        null
      cache.set(state, floatAnim)
      return floatAnim
    }
    const animMap = assets.animations
    const anim =
      this._getExactStateAnim(assets, entityId, animNames, state, def) ||
      (state === 'run' ? this._getExactStateAnim(assets, entityId, animNames, 'walk', def) : null) ||
      animMap.get(`animation.${entityId}.idle`) ||
      (this._isHumanoidSwimmer(entityId, def) ? this._getSharedHumanoidAnimations().get('animation.humanoid.idle') : null) ||
      null
    cache.set(state, anim)
    return anim
  }

  pickRandomVariant(def) {
    const list = def?.variants
    if (!Array.isArray(list) || list.length <= 1) return 0
    let totalWeight = 0
    for (let i = 0; i < list.length; i++) {
      const w = typeof list[i] === 'object' && typeof list[i]?.weight === 'number'
        ? Math.max(0, list[i].weight)
        : 1
      totalWeight += w
    }
    if (totalWeight <= 0) return Math.floor(Math.random() * list.length)
    let roll = Math.random() * totalWeight
    for (let i = 0; i < list.length; i++) {
      const w = typeof list[i] === 'object' && typeof list[i]?.weight === 'number'
        ? Math.max(0, list[i].weight)
        : 1
      roll -= w
      if (roll <= 0) return i
    }
    return list.length - 1
  }

  storeItemOnMob(mob, item, count = 1, extra = null, maxStacks = 8) {
    if (!mob || !item || !(count > 0)) return 0
    if (!Array.isArray(mob.storedItems)) mob.storedItems = []
    const maxStack = item.maxStack ?? 64
    let remaining = Math.floor(count)
    const hasSpecialMeta = Boolean(
      extra && (
        typeof extra.charge === 'number' ||
        typeof extra.ammo === 'number' ||
        Array.isArray(extra.contents) ||
        typeof extra.noteId === 'number'
      )
    )
    if (!hasSpecialMeta && maxStack > 1) {
      for (let i = 0; i < mob.storedItems.length && remaining > 0; i++) {
        const stack = mob.storedItems[i]
        if (!stack || (stack.id || stack.item?.id) !== item.id) continue
        if (typeof stack.charge === 'number' || typeof stack.ammo === 'number' || Array.isArray(stack.contents) || typeof stack.noteId === 'number') continue
        const space = maxStack - (stack.count || 0)
        if (space > 0) {
          const take = Math.min(space, remaining)
          stack.count += take
          remaining -= take
        }
      }
    }
    while (remaining > 0 && mob.storedItems.length < maxStacks) {
      const take = Math.min(maxStack, remaining)
      const entry = { id: item.id, item, count: take }
      if (extra) {
        if (typeof extra.charge === 'number') entry.charge = extra.charge
        if (typeof extra.ammo === 'number' && Number.isFinite(extra.ammo)) entry.ammo = Math.max(0, Math.floor(extra.ammo))
        if (Array.isArray(extra.contents)) entry.contents = extra.contents
        if (typeof extra.noteId === 'number' && Number.isFinite(extra.noteId)) entry.noteId = extra.noteId
        if (extra.persistent) entry.persistent = true
      }
      mob.storedItems.push(entry)
      remaining -= take
    }
    return count - remaining
  }

  consumeStoredBerry(mob) {
    if (!mob || !Array.isArray(mob.storedItems) || mob.hp >= mob.maxHp) return false
    for (let i = 0; i < mob.storedItems.length; i++) {
      const s = mob.storedItems[i]
      if (!s || (s.id || s.item?.id) !== 'berries' || !(s.count > 0)) continue
      s.count -= 1
      if (s.count <= 0) mob.storedItems.splice(i, 1)
      const healAmt = s.item?.heal ?? Registry.getItem('berries')?.heal ?? 2
      mob.hp = Math.min(mob.maxHp, mob.hp + healAmt)
      return true
    }
    return false
  }

  resolveNpcRetreatTarget(world, mob) {
    if (world && typeof world.findNearestCampfire === 'function') {
      if (mob.home) {
        const homeFire = world.findNearestCampfire(mob.home[0], mob.home[1], mob.home[2], 8)
        if (homeFire) return [homeFire.x, homeFire.y, homeFire.z]
      }
      const nearFire = world.findNearestCampfire(mob.position[0], mob.position[1], mob.position[2], 28)
      if (nearFire) return [nearFire.x, nearFire.y, nearFire.z]
    }
    return mob.home ? [mob.home[0], mob.home[1], mob.home[2]] : [...mob.position]
  }

  findNearbyArcadeMachine(world, mob, radius = 16) {
    if (!world || !mob || world.dimension !== 'substructure') return null
    const arcadeId = BLOCKS.ARCADE_MACHINE
    if (!arcadeId) return null
    const mx = Math.floor(mob.position[0])
    const my = Math.max(1, Math.round(mob.position[1]))
    const mz = Math.floor(mob.position[2])

    // Fast O(1) sector bounds guard so Hotel Facelings far from any Arcade skip the 3D block scan
    if (typeof world.getSubstructureArcadeSiteForSector === 'function') {
      const agx = Math.floor((mx + 12) / 96)
      const agz = Math.floor((mz + 12) / 96)
      let nearArcade = false
      for (let dz = -1; dz <= 1 && !nearArcade; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const site = world.getSubstructureArcadeSiteForSector(agx + dx, agz + dz)
          if (!site) continue
          if (
            mx >= site.boundsMinX - radius &&
            mx <= site.boundsMaxX + radius &&
            mz >= site.boundsMinZ - radius &&
            mz <= site.boundsMaxZ + radius
          ) {
            nearArcade = true
            break
          }
        }
      }
      if (!nearArcade) return null
    }

    const facingOffs = [[0, 1], [-1, 0], [0, -1], [1, 0]]
    const candidates = []

    for (let dx = -radius; dx <= radius; dx++) {
      const bx = mx + dx
      for (let dz = -radius; dz <= radius; dz++) {
        const bz = mz + dz
        if (dx * dx + dz * dz > radius * radius) continue
        if (!world.getChunk(bx >> 4, bz >> 4)) continue
        for (let dy = -1; dy <= 1; dy++) {
          const by = my + dy
          if (by < 1 || by >= CHUNK_HEIGHT - 1) continue
          if (world.getBlock(bx, by, bz) !== arcadeId) continue
          const meta = world.getBlockMeta(bx, by, bz)
          if ((meta & 8) !== 0) continue

          const facing = meta & 3
          const off = facingOffs[facing] || [0, 1]
          const sx = bx + off[0]
          const sz = bz + off[1]
          if (!this.isWalkableCell(world, sx, by, sz)) continue

          let occupied = false
          for (let j = 0; j < this.mobs.length; j++) {
            const other = this.mobs[j]
            if (!other || other === mob || other.isDying || other.id !== 'faceling') continue
            if ((other.facelingState === 'arcade_play' || other.facelingState === 'arcade_seek') && other.arcadeTarget) {
              if (other.arcadeTarget.bx === bx && other.arcadeTarget.by === by && other.arcadeTarget.bz === bz) {
                occupied = true
                break
              }
            }
          }
          if (occupied) continue

          const standX = sx + 0.5
          const standZ = sz + 0.5
          const d2 = (standX - mob.position[0]) ** 2 + (standZ - mob.position[2]) ** 2
          const faceYaw = Math.atan2((bx + 0.5) - standX, (bz + 0.5) - standZ)
          candidates.push({
            bx,
            by,
            bz,
            standX,
            standZ,
            faceYaw,
            d2,
          })
        }
      }
    }

    if (candidates.length === 0) return null
    candidates.sort((a, b) => a.d2 - b.d2)
    const poolSize = Math.min(5, candidates.length)
    const pickIdx = poolSize > 1 ? Math.floor((Math.random() ** 1.35) * poolSize) : 0
    const chosen = candidates[pickIdx]
    return {
      bx: chosen.bx,
      by: chosen.by,
      bz: chosen.bz,
      standX: chosen.standX,
      standZ: chosen.standZ,
      faceYaw: chosen.faceYaw,
    }
  }

  getFacelingAtArcade(bx, by, bz) {
    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (!m || m.isDying || m.id !== 'faceling') continue
      if (m.facelingState !== 'arcade_play' && m.facelingState !== 'arcade_seek') continue
      const at = m.arcadeTarget
      if (!at) continue
      if (at.bx === bx && at.bz === bz && (at.by === by || at.by === by - 1)) {
        return m
      }
    }
    return null
  }

  getOrBuildPartyHatMesh() {
    if (this._partyHatCache !== undefined) return this._partyHatCache
    if (!this.gl || !this.atlas) return null
    const item = Registry.getItem('party_hat')
    const modelFile = item?.armorModel || 'party_hat.geo.json'
    const texFile = item?.armorTexture || 'party_hat_attachable.png'
    const rawGeo = loadModelFileOrDefault(modelFile, null)
    if (!rawGeo) {
      this._partyHatCache = null
      return null
    }
    const rig = parseBlockbenchModel(rawGeo, { u0: 0, v0: 0, u1: 1, v1: 1 }, { bedrock: true })
    const headBone = rig.bonesByName.get('head') || rig.boneList.find((b) => b && b.indices?.length > 0)
    if (!headBone || !headBone.indices?.length) {
      this._partyHatCache = null
      return null
    }
    const texEntry = this.atlas.loadEntityTexture(texFile)
    if (!texEntry?.texture) {
      this._partyHatCache = null
      return null
    }
    const vaoExt = this._vaoExt
    if (vaoExt) vaoExt.bindVertexArrayOES(null)
    const { vbo, ebo, indexCount, indexType16 } = createIndexedMesh(
      this.gl,
      headBone.vertices,
      headBone.indices,
      this.gl.STATIC_DRAW,
      { allowUint16: true }
    )
    let vao = null
    if (vaoExt) {
      const stride = 6 * Float32Array.BYTES_PER_ELEMENT
      vao = vaoExt.createVertexArrayOES()
      vaoExt.bindVertexArrayOES(vao)
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, vbo)
      this.gl.enableVertexAttribArray(this.aPos)
      this.gl.vertexAttribPointer(this.aPos, 3, this.gl.FLOAT, false, stride, 0)
      this.gl.enableVertexAttribArray(this.aUV)
      this.gl.vertexAttribPointer(this.aUV, 2, this.gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      this.gl.enableVertexAttribArray(this.aShade)
      this.gl.vertexAttribPointer(this.aShade, 1, this.gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, ebo)
      vaoExt.bindVertexArrayOES(null)
    }
    this._partyHatCache = { vbo, ebo, vao, indexCount, indexType16, texture: texEntry.texture }
    return this._partyHatCache
  }

  releaseCarriedBalloon(mob, cooldownSec = 6.0) {
    if (!mob) return
    const bUid = mob.carryingBalloonUid || 0
    mob.carryingBalloonUid = 0
    mob.netCarryingBalloon = false
    if (mob.id === 'partygoer' && cooldownSec > 0) {
      mob.balloonCooldown = Math.max(mob.balloonCooldown || 0, cooldownSec)
    }
    if (bUid > 0) {
      for (let i = 0; i < this.mobs.length; i++) {
        const other = this.mobs[i]
        if (other && other.uid === bUid && other.carriedByUid === mob.uid) {
          other.carriedByUid = 0
          other.velocity[1] = Math.max(other.velocity[1], 1.2)
          break
        }
      }
    }
  }

  provokePartyTable(originPos, radius = 24, duration = 32) {
    if (!Array.isArray(originPos) || originPos.length < 3) return 0
    return this.provokeGroup('partygoer', originPos, radius, duration)
  }

  findNearbyLooseBalloon(mob, radius = 18) {
    if (!mob) return null
    const rSq = radius * radius
    let best = null
    let bestDSq = rSq
    for (let i = 0; i < this.mobs.length; i++) {
      const other = this.mobs[i]
      if (!other || other.isDying || other.id !== 'balloon') continue
      if (other.carriedByUid > 0 && other.carriedByUid !== mob.uid) continue
      if (Math.abs(other.position[1] - mob.position[1]) > 4.5) continue
      const dx = other.position[0] - mob.position[0]
      const dz = other.position[2] - mob.position[2]
      const dSq = dx * dx + dz * dz
      if (dSq >= bestDSq) continue
      let claimed = false
      for (let j = 0; j < this.mobs.length; j++) {
        const pg = this.mobs[j]
        if (!pg || pg === mob || pg.isDying || pg.id !== 'partygoer') continue
        if (pg.carryingBalloonUid === other.uid || (pg.partyState === 'balloon_seek' && pg.balloonTargetUid === other.uid)) {
          claimed = true
          break
        }
      }
      if (claimed) continue
      best = other
      bestDSq = dSq
    }
    return best
  }

  findNearbyPartyTable(world, mob, radius = 18) {
    if (!world || !mob) return null
    const cakeId = BLOCKS.CAKE
    const deskId = BLOCKS.DESK
    if (!cakeId && !deskId) return null
    const mx = Math.floor(mob.position[0])
    const my = Math.max(1, Math.round(mob.position[1]))
    const mz = Math.floor(mob.position[2])
    const centers = []
    const rSq = radius * radius
    const seen = new Set()

    for (let dx = -radius; dx <= radius; dx += 2) {
      const bx = mx + dx
      for (let dz = -radius; dz <= radius; dz += 2) {
        if (dx * dx + dz * dz > rSq) continue
        const bz = mz + dz
        if (!world.getChunk(bx >> 4, bz >> 4)) continue
        for (let dy = -1; dy <= 2; dy++) {
          const by = my + dy
          if (by < 1 || by >= CHUNK_HEIGHT - 1) continue
          const bid = world.getBlock(bx, by, bz)
          if (bid !== cakeId && bid !== deskId) continue
          const isCake = bid === cakeId
          const tx = bx
          const tz = bz
          const ty = isCake ? by - 1 : by
          const key = `${tx >> 2},${tz >> 2}`
          if (seen.has(key) && !isCake) continue
          seen.add(key)
          const d2 = (tx + 0.5 - mob.position[0]) ** 2 + (tz + 0.5 - mob.position[2]) ** 2
          centers.push({ bx: tx, by: ty, bz: tz, isCake, d2 })
        }
      }
    }
    if (centers.length === 0) return null
    centers.sort((a, b) => {
      if (a.isCake !== b.isCake) return a.isCake ? -1 : 1
      return a.d2 - b.d2
    })
    const ringOffs = [
      [0, 2], [0, -2], [2, 0], [-2, 0],
      [2, 2], [-2, 2], [2, -2], [-2, -2],
      [1, 2], [-1, 2], [1, -2], [-1, -2],
    ]
    const candidates = []
    const maxTables = Math.min(4, centers.length)
    for (let ci = 0; ci < maxTables; ci++) {
      const c = centers[ci]
      for (let ri = 0; ri < ringOffs.length; ri++) {
        const sx = c.bx + ringOffs[ri][0]
        const sz = c.bz + ringOffs[ri][1]
        if (!this.isWalkableCell(world, sx, c.by, sz)) continue
        let occupied = false
        for (let j = 0; j < this.mobs.length; j++) {
          const other = this.mobs[j]
          if (!other || other === mob || other.isDying || other.id !== 'partygoer') continue
          const pt = other.partyTarget
          if (!pt) continue
          if (Math.hypot(pt.standX - (sx + 0.5), pt.standZ - (sz + 0.5)) < 0.95) {
            occupied = true
            break
          }
        }
        if (occupied) continue
        const standX = sx + 0.5
        const standZ = sz + 0.5
        const faceYaw = Math.atan2(c.bx + 0.5 - standX, c.bz + 0.5 - standZ)
        const d2 = (standX - mob.position[0]) ** 2 + (standZ - mob.position[2]) ** 2
        candidates.push({
          bx: c.bx,
          by: c.by,
          bz: c.bz,
          standX,
          standZ,
          faceYaw,
          d2,
          isCake: c.isCake,
        })
      }
      if (candidates.length >= 6) break
    }
    if (candidates.length === 0) return null
    const pickIdx = candidates.length > 1 ? Math.floor(Math.random() * Math.min(5, candidates.length)) : 0
    const chosen = candidates[pickIdx]
    return {
      bx: chosen.bx,
      by: chosen.by,
      bz: chosen.bz,
      standX: chosen.standX,
      standZ: chosen.standZ,
      faceYaw: chosen.faceYaw,
    }
  }

  triggerArcadeAggro(sourceMob, originPos = null, audio = null, radius = 28) {
    const ox = originPos?.[0] ?? sourceMob?.position?.[0] ?? 0
    const oy = originPos?.[1] ?? sourceMob?.position?.[1] ?? 4
    const oz = originPos?.[2] ?? sourceMob?.position?.[2] ?? 0
    const radSq = radius * radius
    let alerted = 0
    let playedSoundCount = 0

    const enrage = (m) => {
      if (!m || m.isDying || m.id !== 'faceling') return
      const wasAttacking = m.facelingState === 'attack'
      m.facelingState = 'attack'
      m.engagedPlayer = true
      m.isAggro = true
      m.isFrozen = false
      m.arcadeTarget = null
      m.arcadeCooldown = 25.0
      m.walkAwayTimer = 0
      m.stareTimer = 0
      m.bfsTarget = null
      m.bfsTimer = 0
      alerted++
      if (!wasAttacking && (audio || this.onNetworkSound) && playedSoundCount < 3) {
        playedSoundCount++
        this._play3D(audio, m.def?.sounds?.aggro || 'faceling_aggro', m.position, {
          volume: 0.88,
          pitchMin: 0.92,
          pitchMax: 1.06,
        })
      }
    }

    if (sourceMob && !sourceMob.isDying && sourceMob.id === 'faceling') {
      enrage(sourceMob)
    }

    this._forEachMobNear(ox, oz, radius, (m) => {
      if (!m || m.isDying || m.id !== 'faceling' || m === sourceMob) return
      const dx = m.position[0] - ox
      const dz = m.position[2] - oz
      const dy = Math.abs(m.position[1] - oy)
      if (dx * dx + dz * dz <= radSq && dy < 6.0) {
        enrage(m)
      }
    })
    return alerted
  }

  _addMobToSpatial(mob) {
    if (!mob || !mob.position) return
    const cx = Math.floor(mob.position[0]) >> 4
    const cz = Math.floor(mob.position[2]) >> 4
    const key = mobChunkKeyInt(cx, cz)
    let bucket = this._mobsByChunk.get(key)
    if (!bucket) {
      bucket = []
      this._mobsByChunk.set(key, bucket)
    }
    mob._spatialKey = key
    mob._spatialIdx = bucket.length
    bucket.push(mob)
  }

  _removeMobFromSpatial(mob) {
    if (!mob) return
    const key = mob._spatialKey
    if (!Number.isFinite(key)) return
    const bucket = this._mobsByChunk.get(key)
    if (bucket) {
      const idx = mob._spatialIdx
      if (idx >= 0 && idx < bucket.length && bucket[idx] === mob) {
        const last = bucket.pop()
        if (idx < bucket.length && last) {
          bucket[idx] = last
          last._spatialIdx = idx
        }
        if (bucket.length === 0) this._mobsByChunk.delete(key)
      }
    }
    mob._spatialKey = NaN
    mob._spatialIdx = -1
  }

  _syncMobSpatialCell(mob) {
    if (!mob || !mob.position || !mob._active) return
    const cx = Math.floor(mob.position[0]) >> 4
    const cz = Math.floor(mob.position[2]) >> 4
    const key = mobChunkKeyInt(cx, cz)
    if (mob._spatialKey === key) return
    this._removeMobFromSpatial(mob)
    this._addMobToSpatial(mob)
  }

  _addMobToList(mob) {
    mob._mobIdx = this.mobs.length
    mob._active = true
    this.mobs.push(mob)
    this._addMobToSpatial(mob)
  }

  _removeMobAt(idx) {
    const mob = this.mobs[idx]
    if (!mob) return
    this._removeMobFromSpatial(mob)
    mob._active = false
    mob._mobIdx = -1
    const last = this.mobs.pop()
    if (idx < this.mobs.length && last) {
      this.mobs[idx] = last
      last._mobIdx = idx
    }
  }

  _forEachMobNear(x, z, radius, cb) {
    if (this.mobs.length === 0 || this._mobsByChunk.size === 0) return
    const minCx = Math.floor(x - radius) >> 4
    const maxCx = Math.floor(x + radius) >> 4
    const minCz = Math.floor(z - radius) >> 4
    const maxCz = Math.floor(z + radius) >> 4
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this._mobsByChunk.get(mobChunkKeyInt(cx, cz))
        if (!bucket) continue
        for (let k = 0; k < bucket.length; k++) {
          const mob = bucket[k]
          if (mob) cb(mob)
        }
      }
    }
  }

  clear() {
    for (let i = 0; i < this.mobs.length; i++) {
      if (this.mobs[i]) {
        this.mobs[i]._active = false
        this.mobs[i]._mobIdx = -1
        this.mobs[i]._spatialKey = NaN
        this.mobs[i]._spatialIdx = -1
      }
    }
    this.mobs.length = 0
    this.hallucinations.length = 0
    this._mobsByChunk.clear()
    this._pendingClientDeathSmokes = []
  }

  spawnHallucinationApparition(world, playerPos, yawDeg = 0, intensity = 0.5) {
    if (!world || !playerPos || this.hallucinations.length >= 2) return null
    const candidates = ['stalker', 'faceling', 'hollow_maw']
    let chosenDef = null
    for (let tries = 0; tries < candidates.length; tries++) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)]
      const def = Registry.getEntity(pick)
      if (def) {
        chosenDef = def
        break
      }
    }
    if (!chosenDef) return null

    const yawRad = (yawDeg * Math.PI) / 180
    // Place in peripheral / rear arc (50deg to 165deg off forward look) so player spots it at the edge or when turning
    const sideSign = Math.random() < 0.5 ? -1 : 1
    const offsetAngle = sideSign * (0.9 + Math.random() * 1.95)
    const ang = yawRad + offsetAngle
    const fx = Math.sin(ang)
    const fz = -Math.cos(ang)

    for (let attempt = 0; attempt < 5; attempt++) {
      const dist = 7.0 + Math.random() * 7.5
      const tx = playerPos[0] + fx * dist + (Math.random() - 0.5) * 1.6
      const tz = playerPos[2] + fz * dist + (Math.random() - 0.5) * 1.6
      const ix = Math.floor(tx)
      const iz = Math.floor(tz)
      const baseY = Math.floor(playerPos[1])
      let foundY = null
      for (let dy = 2; dy >= -2; dy--) {
        const cy = baseY + dy
        if (cy < 1 || cy > 120) continue
        if (world.isSolid(ix, cy - 1, iz) && !world.isSolid(ix, cy, iz) && !world.isSolid(ix, cy + 1, iz)) {
          foundY = cy
          break
        }
      }
      if (foundY === null) continue
      const lookYaw = Math.atan2(playerPos[0] - tx, playerPos[2] - tz) - Math.PI
      const uid = this.nextMobUid++
      const app = {
        uid,
        id: chosenDef.id,
        def: chosenDef,
        _isHallucination: true,
        _vanishFrac: 0,
        _vanishing: false,
        position: [tx, foundY, tz],
        renderY: foundY,
        yaw: lookYaw,
        headYaw: lookYaw,
        groundSpeed: 0,
        isDying: false,
        isFrozen: true,
        isBaby: false,
        attackAnimTimer: 0,
        _atkBlend: 0,
        _landBlend: 0,
        _cctvInit: false,
        _cctvNextSampleAt: 0,
        _cctvStepCount: 0,
        _cctvHoldState: 'idle',
        _cctvPoseTime: 0,
        _cctvHoldYaw: lookYaw,
        _cctvHoldHeadYaw: lookYaw,
        _cctvHoldPos: [tx, foundY, tz],
        _cctvHoldAtkW: 0,
        _cctvHoldAtkTime: 0,
        _cctvHoldLandW: 0,
        _cctvHoldLandTime: 0,
        _cctvHoldPeekTilt: 0,
        age: 0,
        life: 2.2 + Math.random() * (2.6 - intensity * 0.7),
        animCtrl: createAnimationControllerState('idle'),
        molangCtx: {
          animTime: 0,
          lifeTime: Math.random() * 10,
          movementSpeed: 0,
          groundSpeed: 0,
          modifiedMoveSpeed: 0,
          walkDistance: 0,
          verticalSpeed: 0,
          isOnGround: 1,
          isMoving: 0,
          isInWater: 0,
          isFrozen: 1,
          isAggro: 0,
          hurtTime: 0,
          yawSpeed: 0,
          aimPitch: 0,
        },
      }
      this.hallucinations.push(app)
      return app
    }
    return null
  }

  updateHallucinations(dt, world, playerPos, camFront) {
    if (this.hallucinations.length === 0) return
    for (let i = this.hallucinations.length - 1; i >= 0; i--) {
      const h = this.hallucinations[i]
      h.age += dt
      if (playerPos) {
        const dx = h.position[0] - playerPos[0]
        const dy = h.position[1] + 1.0 - (playerPos[1] + 1.5)
        const dz = h.position[2] - playerPos[2]
        const dist = Math.hypot(dx, dy, dz) || 0.001
        h.yaw = Math.atan2(-dx, -dz) - Math.PI
        h.headYaw = h.yaw
        if (dist < 4.2) {
          h._vanishing = true
        } else if (camFront && dist < 24) {
          const dot = (dx * camFront[0] + dy * camFront[1] + dz * camFront[2]) / dist
          if (dot > 0.91) {
            h._vanishing = true
          }
        }
      }
      if (h._vanishing) {
        h._vanishFrac = Math.min(1, h._vanishFrac + dt * 3.4)
        if (h._vanishFrac >= 1) {
          this.hallucinations.splice(i, 1)
          continue
        }
      } else if (h.age >= h.life) {
        this.hallucinations.splice(i, 1)
        continue
      }
      if (h.animCtrl) {
        updateAnimationController(h.animCtrl, 'idle', dt, 0, 1)
        if (h.molangCtx) {
          h.molangCtx.lifeTime += dt
          h.molangCtx.animTime = h.animCtrl.stateTime
        }
      }
    }
  }

  despawnHostilesNearDeath(x, y, z, options = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0
    const radius = Math.max(8, Number(options.radius) || 38)
    const radiusSq = radius * radius
    const aggroClearRadius = Math.max(radius, Number(options.aggroClearRadius) || 56)
    const aggroClearRadiusSq = aggroClearRadius * aggroClearRadius
    const excludePlayers = Array.isArray(options.excludePlayers) ? options.excludePlayers : null
    const keepSafeRadius = Math.max(4, Number(options.otherPlayerProtectRadius) || 14)
    const keepSafeRadiusSq = keepSafeRadius * keepSafeRadius
    const hardClearRadius = Math.max(2, Number(options.hardClearRadius) || 10)
    const hardClearRadiusSq = hardClearRadius * hardClearRadius
    let removed = 0

    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const m = this.mobs[i]
      if (!m) continue
      const def = m.def || Registry.getEntity(m.id)
      const dx = m.position[0] - x
      const dz = m.position[2] - z
      const distSq = dx * dx + dz * dz

      if (m.isFollower || Registry.isPersistentEntity(def)) {
        if (Registry.hasEntityComponent(def, 'clear_aggro_on_safe_reset') && !m.isFollower && distSq <= aggroClearRadiusSq) {
          m.isAggro = false
          m.provokedTimer = 0
          m.retaliateTimer = 0
          m.permaHostile = false
          m.lastKnownTargetPos = null
          m.bfsTarget = null
          m.investigatePos = null
          m.investigateTimer = 0
        }
        continue
      }

      const isThreat =
        def?.hostile !== false ||
        def?.stalkPlayer ||
        m.id === 'faceling' ||
        m.isAggro ||
        m.permaHostile ||
        m.provokedTimer > 0 ||
        m.engagedPlayer

      if (!isThreat) continue

      const inDespawnRange =
        distSq <= radiusSq ||
        ((m.isAggro || m.permaHostile || m.provokedTimer > 0) && distSq <= aggroClearRadiusSq)
      if (!inDespawnRange) continue

      if (excludePlayers && excludePlayers.length > 0 && distSq > hardClearRadiusSq) {
        let nearOtherPlayer = false
        for (let p = 0; p < excludePlayers.length; p++) {
          const op = excludePlayers[p]
          if (!op?.position) continue
          const odx = m.position[0] - op.position[0]
          const odz = m.position[2] - op.position[2]
          if (odx * odx + odz * odz <= keepSafeRadiusSq) {
            nearOtherPlayer = true
            break
          }
        }
        if (nearOtherPlayer) continue
      }

      this._removeMobAt(i)
      removed++
    }
    return removed
  }

  clearAssetCaches() {
    const gl = this.gl
    if (gl) {
      const vaoExt = this._vaoExt
      for (const entry of this.assetsByEntity.values()) {
        if (!entry?.boneBuffers) continue
        for (const bb of entry.boneBuffers) {
          if (!bb) continue
          if (bb.vao && vaoExt) vaoExt.deleteVertexArrayOES(bb.vao)
          if (bb.vbo) gl.deleteBuffer(bb.vbo)
          if (bb.ebo) gl.deleteBuffer(bb.ebo)
        }
      }
      for (const entry of this.itemMeshCache.values()) {
        if (!entry) continue
        if (entry.vao && vaoExt) vaoExt.deleteVertexArrayOES(entry.vao)
        if (entry.vbo) gl.deleteBuffer(entry.vbo)
        if (entry.ebo) gl.deleteBuffer(entry.ebo)
      }
    }
    if (this._partyHatCache && this.gl) {
      const vaoExt = this._vaoExt
      if (this._partyHatCache.vao && vaoExt) vaoExt.deleteVertexArrayOES(this._partyHatCache.vao)
      if (this._partyHatCache.vbo) this.gl.deleteBuffer(this._partyHatCache.vbo)
      if (this._partyHatCache.ebo) this.gl.deleteBuffer(this._partyHatCache.ebo)
    }
    this._partyHatCache = undefined
    this.assetsByEntity.clear()
    this.itemMeshCache.clear()
    this._sharedDeathAnimations = null
    this._sharedSwimAnimations = null
    this._sharedHumanoidAnimations = null
    this._pendingClientDeathSmokes = []
  }

  dispose() {
    this.clearAssetCaches()
    const gl = this.gl
    if (gl && this.program) {
      gl.deleteProgram(this.program)
      this.program = null
    }
    this.clear()
  }

  getOrBuildItemMesh(itemId, active = false) {
    if (!itemId || !this.gl || !this.atlas) return null
    const item = Registry.getItem(itemId)
    if (!item) return null
    const key = `${item.id}_${active ? 1 : 0}`
    if (this.itemMeshCache.has(key)) return this.itemMeshCache.get(key)
    const isTool = item.category === 'tool'
    const data = buildItemMeshData(item, this.atlas, isTool ? 0.54 : 0.42, 0.34, { emissiveOn: active })
    const vaoExt = this._vaoExt
    if (vaoExt) vaoExt.bindVertexArrayOES(null)
    const { vbo, ebo, indexCount, indexType16 } = createIndexedMesh(this.gl, data.vertices, data.indices, this.gl.STATIC_DRAW, { allowUint16: true })
    let vao = null
    if (vaoExt) {
      const itemStride = 6 * Float32Array.BYTES_PER_ELEMENT
      vao = vaoExt.createVertexArrayOES()
      vaoExt.bindVertexArrayOES(vao)
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, vbo)
      this.gl.enableVertexAttribArray(this.aPos)
      this.gl.vertexAttribPointer(this.aPos, 3, this.gl.FLOAT, false, itemStride, 0)
      this.gl.enableVertexAttribArray(this.aUV)
      this.gl.vertexAttribPointer(this.aUV, 2, this.gl.FLOAT, false, itemStride, 3 * Float32Array.BYTES_PER_ELEMENT)
      this.gl.enableVertexAttribArray(this.aShade)
      this.gl.vertexAttribPointer(this.aShade, 1, this.gl.FLOAT, false, itemStride, 5 * Float32Array.BYTES_PER_ELEMENT)
      this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, ebo)
      vaoExt.bindVertexArrayOES(null)
    }
    const entry = {
      vbo,
      ebo,
      vao,
      indexCount,
      indexType16,
      isBlock: data.isBlock,
      isModel3D: Boolean(data.isModel3D),
      entityTexture: data.entityTexture || null,
      isTool,
    }
    this.itemMeshCache.set(key, entry)
    return entry
  }

  _cloneItemStackEntry(s) {
    if (!s) return null
    const itemId = s.item?.id || s.id
    const item = s.item || (itemId ? Registry.getItem(itemId) : null)
    const count = Math.floor(Number(s.count) || 0)
    if (!item || count <= 0) return null
    const out = { id: item.id, item, count: Math.min(item.maxStack ?? 64, count) }
    if (typeof s.charge === 'number' && Number.isFinite(s.charge)) out.charge = s.charge
    if (typeof s.ammo === 'number' && Number.isFinite(s.ammo)) out.ammo = Math.max(0, Math.floor(s.ammo))
    if (Array.isArray(s.contents)) out.contents = s.contents
    if (typeof s.noteId === 'number' && Number.isFinite(s.noteId)) out.noteId = s.noteId
    if (s.persistent) out.persistent = true
    return out
  }

  _serializeStackEntry(s) {
    if (!s) return null
    const itemId = s.item?.id || s.id
    const count = Math.floor(Number(s.count) || 0)
    if (!itemId || count <= 0) return null
    const obj = { id: itemId, count }
    if (typeof s.charge === 'number' && Number.isFinite(s.charge)) obj.charge = Number(s.charge.toFixed(2))
    if (typeof s.ammo === 'number' && Number.isFinite(s.ammo)) obj.ammo = Math.max(0, Math.floor(s.ammo))
    if (Array.isArray(s.contents)) obj.contents = s.contents
    if (typeof s.noteId === 'number' && Number.isFinite(s.noteId)) obj.noteId = s.noteId
    if (s.persistent) obj.persistent = true
    return obj
  }

  _normalizeFollowerBag(rawBag) {
    const bag = new Array(FOLLOWER_BAG_SLOTS).fill(null)
    if (Array.isArray(rawBag)) {
      for (let i = 0; i < Math.min(FOLLOWER_BAG_SLOTS, rawBag.length); i++) {
        bag[i] = this._cloneItemStackEntry(rawBag[i])
      }
    }
    return bag
  }

  ensureNpcTrades(mob) {
    if (!mob || mob.id !== 'npc') return []
    if (Array.isArray(mob.npcTrades) && mob.npcTrades.length > 0) {
      const valid = mob.npcTrades.filter((tr) => tr && !Registry.isForbiddenNpcTrade(tr.itemId) && Registry.getItem(tr.itemId))
      if (valid.length > 0) {
        mob.npcTrades = valid
        return mob.npcTrades
      }
    }
    const cfg = Registry.getNpcTradesConfig()
    const pool = (cfg?.offers || []).filter((e) => e && !Registry.isForbiddenNpcTrade(e.itemId) && Registry.getItem(e.itemId))
    const targetCount = Math.min(cfg?.offersPerNpc ?? 5, pool.length)
    const remaining = [...pool]
    const rolled = []
    while (rolled.length < targetCount && remaining.length > 0) {
      let totalW = 0
      for (let i = 0; i < remaining.length; i++) totalW += Math.max(0.1, remaining[i].weight || 1)
      let pick = Math.random() * totalW
      let pickIdx = 0
      for (let i = 0; i < remaining.length; i++) {
        pick -= Math.max(0.1, remaining[i].weight || 1)
        if (pick <= 0) {
          pickIdx = i
          break
        }
      }
      const chosen = remaining.splice(pickIdx, 1)[0]
      const price = chosen.minPrice + Math.floor(Math.random() * (chosen.maxPrice - chosen.minPrice + 1))
      rolled.push({
        id: chosen.id,
        itemId: chosen.itemId,
        count: chosen.count,
        price,
        likeGain: chosen.likeGain,
      })
    }
    mob.npcTrades = rolled
    return mob.npcTrades
  }

  getNpcWeaponInfo(mob) {
    const defAtk = mob?.def?.attack || {}
    const weaponStack = mob?.equippedWeapon
    const item = weaponStack?.item || (weaponStack?.id ? Registry.getItem(weaponStack.id) : null)
    if (!item) {
      return {
        kind: 'unarmed',
        item: null,
        damage: 5,
        range: defAtk.range ?? 1.9,
        cooldown: 1.15,
      }
    }
    if (item.toolType === 'gun') {
      return {
        kind: 'gun',
        item,
        damage: Math.max(6, Math.round((item.gunDamage ?? 14) * 0.58)),
        range: 20.0,
        preferredRange: 9.0,
        cooldown: Math.max(0.72, (item.fireCooldown ?? 0.28) * 2.45),
        maxAmmo: Math.max(1, item.maxAmmo ?? 8),
        reloadTime: Math.max(1.4, (item.reloadTime ?? 1.35) * 1.45),
        projSpeed: item.projectileSpeed ?? 72,
      }
    }
    return {
      kind: 'melee',
      item,
      damage: Math.max(5, Math.round(((item.damage ?? 2) + 4) * 0.75) + 1),
      range: 2.25,
      cooldown: Math.max(0.82, (item.attackCooldown ?? 0.55) * 1.6),
    }
  }

  setNpcWeapon(mob, stack) {
    if (!mob || mob.id !== 'npc') return null
    const prev = mob.equippedWeapon || null
    const next = this._cloneItemStackEntry(stack)
    if (next) next.count = 1
    mob.equippedWeapon = next
    if (next?.item?.toolType === 'gun') {
      const maxAmmo = Math.max(1, next.item.maxAmmo ?? 8)
      mob.gunAmmo = typeof next.ammo === 'number' && next.ammo > 0 ? Math.min(maxAmmo, next.ammo) : maxAmmo
      mob.gunReloadTimer = 0
      mob.gunReloadDuration = 0
    } else {
      mob.gunAmmo = 0
      mob.gunReloadTimer = 0
      mob.gunReloadDuration = 0
    }
    mob.gunShootAnimTimer = 0
    return prev
  }

  recruitFollower(mob, currentDim = 'main') {
    if (!mob || mob.id !== 'npc' || mob.isBaby) return false
    const hasExistingFollower = this.mobs.some(
      (other) =>
        other &&
        other !== mob &&
        !other.isDying &&
        (other.hp ?? 1) > 0 &&
        other.id === 'npc' &&
        other.isFollower &&
        other.followerMode !== 'camp'
    )
    if (!mob.isFollower && hasExistingFollower) return false
    const wasFollower = Boolean(mob.isFollower)
    mob.isFollower = true
    mob.followerMode = 'follow'
    mob.stayPos = null
    mob.isCuddlingBed = false
    mob.cuddlePos = null
    mob.cuddleBedKey = null
    if (!mob.homeDimension) {
      mob.homeDimension = currentDim === 'substructure' ? 'substructure' : 'main'
    }
    mob.maxHp = FOLLOWER_MAX_HP
    if (!wasFollower) {
      mob.hp = Math.min(FOLLOWER_MAX_HP, Math.max(mob.hp, Math.round(mob.hp + (FOLLOWER_MAX_HP - (mob.def?.maxHealth ?? 48)))))
    } else {
      mob.hp = Math.min(FOLLOWER_MAX_HP, mob.hp)
    }
    mob.isRetreating = false
    mob.permaHostile = false
    mob.retaliateTimer = 0
    mob.npcTask = 'follow'
    mob.npcTargetPos = null
    mob.npcTargetBush = null
    mob.bfsTarget = null
    return true
  }

  wakeFollowerFromBed(mob, world = null) {
    if (!mob || !mob.isCuddlingBed) return false
    mob.isCuddlingBed = false
    mob.cuddlePos = null
    mob.cuddleBedKey = null
    if (world) {
      const [exitX, exitY, exitZ] = this.findReachableSpawnNearPlayer(
        world,
        mob.position[0],
        Math.max(1, Math.floor(mob.position[1])),
        mob.position[2],
        'npc',
        { minDist: 0.9, idealDist: 1.45, maxDist: 3.5, maxNodes: 140 }
      )
      mob.position[0] = exitX
      mob.position[1] = exitY
      mob.position[2] = exitZ
      mob.renderY = exitY
    }
    mob.velocity[0] = 0
    mob.velocity[1] = 0
    mob.velocity[2] = 0
    mob.onGround = true
    mob.bfsTarget = null
    mob.bfsTimer = 0
    return true
  }

  setFollowerCommand(mob, mode) {
    if (!mob || mob.id !== 'npc' || !mob.isFollower) return false
    if (mode === 'follow') {
      mob.followerMode = 'follow'
      mob.stayPos = null
      mob.isRetreating = false
      mob.npcTask = 'follow'
      mob.npcTargetPos = null
      mob.bfsTarget = null
      return true
    }
    if (mode === 'stay') {
      mob.isCuddlingBed = false
      mob.cuddlePos = null
      mob.cuddleBedKey = null
      mob.followerMode = 'stay'
      mob.stayPos = [mob.position[0], mob.position[1], mob.position[2]]
      mob.isRetreating = false
      mob.npcTask = 'stay'
      mob.npcTargetPos = [...mob.stayPos]
      mob.bfsTarget = null
      return true
    }
    if (mode === 'camp') {
      mob.isCuddlingBed = false
      mob.cuddlePos = null
      mob.cuddleBedKey = null
      mob.followerMode = 'camp'
      mob.stayPos = null
      mob.npcTask = 'return_home'
      mob.npcTargetPos = mob.home ? [...mob.home] : null
      mob.bfsTarget = null
      return true
    }
    return false
  }

  releaseFollowerToCamp(mob) {
    if (!mob || mob.id !== 'npc') return false
    mob.isFollower = false
    mob.followerMode = 'follow'
    mob.stayPos = null
    mob.isCuddlingBed = false
    mob.cuddlePos = null
    mob.cuddleBedKey = null
    mob.isRetreating = false
    mob.isSprintingFollower = false
    mob.npcTask = 'wander'
    mob.npcTargetPos = null
    mob.npcTargetBush = null
    mob.bfsTarget = null
    return true
  }

  teleportFollowerSafely(mob, world, targetPos, particles = null) {
    if (!mob || !world || !Array.isArray(targetPos)) return false
    mob.isCuddlingBed = false
    mob.cuddlePos = null
    mob.cuddleBedKey = null
    mob.hp = Math.max(0.1, Number(mob.hp) || 0.1)
    const [tx, ty, tz] = targetPos
    const [rx, ry, rz] = this.findReachableSpawnNearPlayer(world, tx, ty, tz, 'npc', {
      minDist: 1.5,
      idealDist: 2.8,
      maxDist: 6.0,
      maxNodes: 200,
    })
    if (particles) {
      particles.spawnEffect('smoke_puff', [mob.position[0], mob.position[1] + 0.6, mob.position[2]])
    }
    mob.position[0] = rx
    mob.position[1] = ry
    mob.position[2] = rz
    mob.renderY = ry
    mob.velocity[0] = 0
    mob.velocity[1] = 0
    mob.velocity[2] = 0
    mob.onGround = true
    mob.airTime = 0
    mob.airPeakY = ry
    mob.bfsTarget = null
    mob.bfsTimer = 0
    mob.bfsForceTimer = 0
    mob.stuckTimer = 0
    mob.npcTargetBush = null
    mob.npcTargetPos = null
    if (particles) {
      particles.spawnEffect('smoke_puff', [rx, ry + 0.6, rz])
    }
    return true
  }

  spawnMob(entityId, x, y, z, hpOverride = null, extra = null) {
    const def = Registry.getEntity(entityId)
    if (!def || def.projectile || def.lightningEntity) return null

    let uid
    const requestedUid = typeof extra?.uid === 'number' && Number.isFinite(extra.uid)
      ? Math.floor(extra.uid)
      : null
    if (requestedUid !== null && requestedUid > 0 && !this.mobs.some((m) => m && m.uid === requestedUid)) {
      uid = requestedUid
      if (uid >= this.nextMobUid) this.nextMobUid = uid + 1
    } else {
      while (this.mobs.some((m) => m && m.uid === this.nextMobUid)) {
        this.nextMobUid++
      }
      uid = this.nextMobUid++
    }

    const persistentUuid = typeof extra?.persistentUuid === 'string' && extra.persistentUuid.length > 0
      ? extra.persistentUuid
      : (entityId === 'npc' ? randomUUID() : null)

    const isFollowerNpc = entityId === 'npc' && Boolean(extra?.isFollower)
    const maxHp = isFollowerNpc ? FOLLOWER_MAX_HP : (def.maxHealth ?? 20)
    const initYaw = typeof extra?.yaw === 'number' ? extra.yaw : Math.random() * Math.PI * 2
    const initHeadYaw = typeof extra?.headYaw === 'number' && Number.isFinite(extra.headYaw)
      ? extra.headYaw
      : initYaw
    const variantCount = Array.isArray(def.variants) ? def.variants.length : 0
    let variant = 0
    if (variantCount > 0) {
      if (typeof extra?.variant === 'number' && Number.isFinite(extra.variant)) {
        variant = ((Math.floor(extra.variant) % variantCount) + variantCount) % variantCount
      } else {
        variant = this.pickRandomVariant(def)
      }
    }
    const mob = {
      uid,
      persistentUuid,
      id: entityId,
      def,
      variant,
      position: [x, y, z],
      baseY: y,
      velocity: [0, 0, 0],
      netTargetPos: [x, y, z],
      netTargetYaw: initYaw,
      netTargetHeadYaw: initHeadYaw,
      netTargetAimPitch: typeof extra?.aimPitch === 'number' ? extra.aimPitch : 0,
      netVel: [0, 0, 0],
      netUpdateAge: 0,
      yaw: initYaw,
      headYaw: initHeadYaw,
      aimPitch: typeof extra?.aimPitch === 'number' ? extra.aimPitch : 0,
      hp: hpOverride !== null && hpOverride !== undefined
        ? Math.min(maxHp, Math.max(0.1, hpOverride))
        : maxHp,
      maxHp,
      onGround: false,
      wasOnGround: false,
      airTime: 0,
      airPeakY: y,
      jumpCooldown: 0,
      landAnimTimer: 0,
      landAnimDuration: 0.28,
      hurtTimer: 0,
      knockbackTimer: 0,
      isDying: false,
      deathTimer: 0,
      deathDuration: 0,
      deathSmokeSpawned: false,
      ragdoll: null,
      meleeCooldown: 0,
      attackCooldown: 0,
      attackAnimTimer: 0,
      attackAnimDuration: 0.35,
      animTime: Math.random() * 2.0,
      isAggro: false,
      isWatched: false,
      provokedTimer: extra?.provokedTimer ?? 0,
      ownerId: extra?.ownerId || null,
      ownerName: typeof extra?.ownerName === 'string' && extra.ownerName.length > 0 ? extra.ownerName : null,
      skinKey: typeof extra?.skinKey === 'string' && extra.skinKey.length > 0 ? extra.skinKey : null,
      prologueRole: typeof extra?.prologueRole === 'string' && extra.prologueRole.length > 0 ? extra.prologueRole : null,
      storedItems: Array.isArray(extra?.storedItems) ? extra.storedItems : null,
      preventDespawn: Boolean(extra?.preventDespawn || extra?.vhsActor),
      vhsActor: Boolean(extra?.vhsActor),
      vhsAnimState: typeof extra?.vhsAnimState === 'string' ? extra.vhsAnimState : null,
      vhsMoveSpeed: typeof extra?.vhsMoveSpeed === 'number' ? extra.vhsMoveSpeed : 0,
      vhsOnGround: extra?.vhsOnGround !== undefined ? Boolean(extra.vhsOnGround) : true,
      lightLevel: 0,
      lightColor: [0, 0, 0],
      skyLight: null,
      lightTimer: Math.random() * 0.12,
      burnAccum: 0,
      lookHurtAccum: 0,
      wanderDir: [Math.cos(Math.random() * 6.28), 0, Math.sin(Math.random() * 6.28)],
      wanderTimer: 1.5 + Math.random() * 2.5,
      patrolTarget: null,
      patrolTimer: 0.4 + Math.random() * 1.4,
      patrolPauseTimer: 0,
      lastKnownTargetPos: null,
      lostSightTimer: 0,
      isSearchingLastKnown: false,
      investigatePos: null,
      investigateTimer: 0,
      investigateUrgent: false,
      alertSearchTimer: 0,
      searchSweepCenter: null,
      searchSweepPos: null,
      searchSweepTimer: 0,
      elevatedUnreachableTimer: 0,
      elevatedSearchPos: null,
      elevatedSearchTimer: 0,
      mawAreaKey: typeof extra?.mawAreaKey === 'string' ? extra.mawAreaKey : null,
      mawAwakened: Boolean(extra?.mawAwakened),
      noteId: typeof extra?.noteId === 'number' && Number.isFinite(extra.noteId)
        ? Math.floor(extra.noteId)
        : (entityId === 'journal' ? Math.floor(Math.random() * Math.max(1, getJournalEntryCount())) : 0),
      npcAimTimer: 0,
      npcAimTargetUid: null,
      stalkPhase: 'stalk',
      stalkHidePos: null,
      stalkHideTimer: 0,
      stalkHideTeleportCooldown: 0,
      stalkCornerPos: null,
      stalkCornerIsTrueCorner: false,
      stalkCornerTimer: 0,
      stalkSnapCooldown: 0.9 + Math.random() * 1.1,
      stalkPeekTilt: 0,
      stalkPeekDirX: 0,
      stalkPeekDirZ: 0,
      stalkPeekHoldTimer: 0,
      stalkCornerPeeking: false,
      stalkAmbushCooldown: 10.0 + Math.random() * 14.0,
      stalkAmbushTimer: 0,
      stalkOwnerId: extra?.stalkOwnerId || null,
      stalkJumpscareTimer: 0,
      stalkJumpscareCooldown: 0,
      stalkJumpscareTargetId: null,
      waterDamageTimer: 0.15,
      waterSparkTimer: 0,
      waterClawTimer: 0.2,
      stalkFollowHoldDist: 5.5 + Math.random() * 4.5,
      stalkPeekSoundCooldown: 0,
      stalkBehaviorPhase: 'observe',
      stalkPhaseTimer: 4.5 + Math.random() * 6.5,
      stalkInspectTimer: 0,
      stalkWatchAngle: Math.random() * Math.PI * 2,
      stalkWatchDist: (def.stalkMinDist ?? 5.2) + Math.random() * 4.0,
      stalkHoverBias: -0.35 + Math.random() * 1.0,
      stalkCuriousPos: null,
      stalkCuriousLookPos: null,
      stalkGlanceYaw: null,
      stalkGlanceTimer: 0.9 + Math.random() * 2.2,
      idleSoundTimer: 3.0 + Math.random() * 6.0,
      burnSoundTimer: 0,
      bfsTimer: 0,
      bfsTarget: null,
      bfsForceTimer: 0,
      stuckTimer: 0,
      lastProgressPos: [x, z],
      lastProgressY: y,
      fleeTimer: 0,
      panicTimer: 0,
      creeperFuse: 0,
      creeperIgnited: false,
      creeperFuseSoundTimer: 0,
      fleeTarget: null,
      fleeTargetTimer: 0,
      fleeThreatPos: null,
      isBaby: Boolean(extra?.isBaby),
      age: typeof extra?.age === 'number' ? extra.age : (extra?.isBaby ? 0 : 240),
      breedCooldown: typeof extra?.breedCooldown === 'number' ? extra.breedCooldown : (90 + Math.random() * 90),
      giftCooldown: typeof extra?.giftCooldown === 'number' ? extra.giftCooldown : (50 + Math.random() * 80),
      permaHostile: Boolean(extra?.permaHostile),
      retaliateTimer: typeof extra?.retaliateTimer === 'number' ? extra.retaliateTimer : 0,
      home: Array.isArray(extra?.home) ? [...extra.home] : (entityId === 'npc' ? [x, y, z] : null),
      socialCooldown: 8 + Math.random() * 14,
      forageCooldown: 5 + Math.random() * 12,
      campfireFleeTimer: 0,
      campfireFleePos: null,
      combatTimer: 0,
      regenAccum: 0,
      isRetreating: Boolean(extra?.isRetreating),
      retreatEatCooldown: 0,
      npcTask: 'wander',
      npcTaskTimer: 0.4 + Math.random() * 1.6,
      npcTargetPos: null,
      npcTargetBush: null,
      npcLike: Math.max(0, Math.min(100, Number(extra?.npcLike) || 0)),
      npcTrades: Array.isArray(extra?.npcTrades) ? extra.npcTrades.map((tr) => ({ ...tr })) : null,
      isFollower: isFollowerNpc,
      followerMode: isFollowerNpc
        ? (extra?.followerMode === 'stay' || extra?.followerMode === 'camp' ? extra.followerMode : 'follow')
        : 'camp',
      stayPos: Array.isArray(extra?.stayPos) && extra.stayPos.length === 3 ? [...extra.stayPos] : null,
      isCuddlingBed: false,
      cuddlePos: null,
      cuddleBedKey: null,
      homeDimension: extra?.homeDimension === 'substructure' ? 'substructure' : 'main',
      followerBag: entityId === 'npc' ? this._normalizeFollowerBag(extra?.followerBag) : null,
      equippedWeapon: entityId === 'npc' ? this._cloneItemStackEntry(extra?.equippedWeapon) : null,
      gunAmmo: typeof extra?.gunAmmo === 'number' ? Math.max(0, Math.floor(extra.gunAmmo)) : 0,
      gunReloadTimer: typeof extra?.gunReloadTimer === 'number' ? Math.max(0, extra.gunReloadTimer) : 0,
      gunReloadDuration: typeof extra?.gunReloadDuration === 'number' ? Math.max(0, extra.gunReloadDuration) : 0,
      gunShootAnimTimer: 0,
      netWeaponId: typeof extra?.netWeaponId === 'string' ? extra.netWeaponId : null,
      netGunReloading: Boolean(extra?.netGunReloading),
      netGunReloadElapsed: 0,
      isSprintingFollower: false,
      followerSprintTimer: 0,
      deliveryItems: Array.isArray(extra?.deliveryItems) ? extra.deliveryItems : null,
      deliveryDone: Boolean(extra?.deliveryDone),
      targetPlayerId: typeof extra?.targetPlayerId === 'string' ? extra.targetPlayerId : 'host',
      leaveTimer: typeof extra?.leaveTimer === 'number' ? extra.leaveTimer : 14.0,
      deliveryElapsed: typeof extra?.deliveryElapsed === 'number' ? extra.deliveryElapsed : 0,
      deliveryRelocates: typeof extra?.deliveryRelocates === 'number' ? extra.deliveryRelocates : 0,
      deliveryStuckTimer: 0,
      deliveryLastDist: Infinity,
      facelingState: extra?.facelingState ?? 'idle',
      engagedPlayer: Boolean(extra?.engagedPlayer),
      stareTimer: typeof extra?.stareTimer === 'number' ? extra.stareTimer : 0,
      stareThreshold: typeof extra?.stareThreshold === 'number' ? extra.stareThreshold : (2.3 + Math.random() * 1.1),
      walkAwayTimer: typeof extra?.walkAwayTimer === 'number' ? extra.walkAwayTimer : 0,
      followCooldown: typeof extra?.followCooldown === 'number' ? extra.followCooldown : 0,
      arcadeTarget: extra?.arcadeTarget || null,
      arcadeCooldown: typeof extra?.arcadeCooldown === 'number' ? extra.arcadeCooldown : (0.8 + Math.random() * 1.4),
      arcadePlayTimer: typeof extra?.arcadePlayTimer === 'number' ? extra.arcadePlayTimer : 0,
      arcadeBleepTimer: 1.0 + Math.random() * 1.8,
      hasPartyHat: typeof extra?.hasPartyHat === 'boolean'
        ? extra.hasPartyHat
        : (entityId === 'partygoer' ? Math.random() < (def.partyHatChance ?? 0.55) : false),
      partyState: typeof extra?.partyState === 'string' ? extra.partyState : 'idle',
      partyTarget: extra?.partyTarget || null,
      partyTimer: typeof extra?.partyTimer === 'number' ? extra.partyTimer : (2.0 + Math.random() * 3.0),
      partyCooldown: typeof extra?.partyCooldown === 'number' ? extra.partyCooldown : (1.0 + Math.random() * 2.5),
      partyStareTimer: 0,
      balloonCooldown: typeof extra?.balloonCooldown === 'number' ? extra.balloonCooldown : (1.5 + Math.random() * 4.0),
      balloonTargetUid: 0,
      carryingBalloonUid: typeof extra?.carryingBalloonUid === 'number' ? extra.carryingBalloonUid : 0,
      netCarryingBalloon: Boolean(extra?.netCarryingBalloon),
      carriedByUid: typeof extra?.carriedByUid === 'number' ? extra.carriedByUid : 0,
      isFrozen: false,
      isStalking: false,
      staticBurstTimer: 0,
      staticBurstDuration: 0.52,
      flashlightBeamTime: 0,
      flashlightFrozen: false,
      flashlightGlitchSoundTimer: 0,
      _cctvInit: false,
      _cctvNextSampleAt: 0,
      _cctvStepCount: 0,
      _cctvHoldState: 'idle',
      _cctvPoseTime: 0,
      _cctvHoldYaw: initYaw,
      _cctvHoldHeadYaw: initHeadYaw,
      _cctvHoldPos: [x, y, z],
      _cctvHoldAtkW: 0,
      _cctvHoldAtkTime: 0,
      _cctvHoldLandW: 0,
      _cctvHoldPeekTilt: 0,
      _cctvHoldLandTime: 0,
      climbNormal: Array.isArray(extra?.climbNormal) && extra.climbNormal.length >= 3
        ? [extra.climbNormal[0], extra.climbNormal[1], extra.climbNormal[2]]
        : [0, 1, 0],
      climbAttached: typeof extra?.climbAttached === 'boolean' ? extra.climbAttached : Boolean(def.canClimb),
      climbForward: Array.isArray(extra?.climbForward) && extra.climbForward.length >= 3
        ? [extra.climbForward[0], extra.climbForward[1], extra.climbForward[2]]
        : [Math.sin(initYaw), 0, Math.cos(initYaw)],
      renderNormal: Array.isArray(extra?.climbNormal) && extra.climbNormal.length >= 3
        ? [extra.climbNormal[0], extra.climbNormal[1], extra.climbNormal[2]]
        : [0, 1, 0],
      renderForward: Array.isArray(extra?.climbForward) && extra.climbForward.length >= 3
        ? [extra.climbForward[0], extra.climbForward[1], extra.climbForward[2]]
        : [Math.sin(initYaw), 0, Math.cos(initYaw)],
      netTargetNormal: Array.isArray(extra?.climbNormal) && extra.climbNormal.length >= 3
        ? [extra.climbNormal[0], extra.climbNormal[1], extra.climbNormal[2]]
        : [0, 1, 0],
      netTargetClimbFwd: Array.isArray(extra?.climbForward) && extra.climbForward.length >= 3
        ? [extra.climbForward[0], extra.climbForward[1], extra.climbForward[2]]
        : [Math.sin(initYaw), 0, Math.cos(initYaw)],
      lungePrepTimer: 0,
      lungeCooldown: 1.4 + Math.random() * 1.4,
      lungeAirTimer: 0,
      isLungePrep: false,
      lungeWillGrab: false,
      climbCooldown: 0,
      spiderPhase: 'stalk',
      spiderStareTimer: 0,
      spiderHidePos: null,
      spiderHideTimer: 0,
      spiderHideCooldown: 0,
      spiderClimbBiasTimer: 1.0 + Math.random() * 2.5,
      faceGrabTargetId: null,
      faceGrabDmgTimer: 0,
      faceGrabHits: 0,
      faceGrabHitAnimTimer: 0,
      faceGrabHitAnimDuration: 0.24,
      _faceGrabHitBlend: 0,
      renderY: y,
      prevYaw: typeof extra?.yaw === 'number' ? extra.yaw : 0,
      yawSpeed: 0,
      groundSpeed: 0,
      walkDistance: 0,
      inWater: Boolean(extra?.inWater),
      waterSubmergence: 0,
      waterSurfaceY: -Infinity,
      waterHopTimer: 0,
      idleLookTimer: 1.5 + Math.random() * 2.5,
      idleLookYaw: null,
      _locoAnimState: 'idle',
      _holdBlend: 0,
      _reloadBlend: 0,
      _atkBlend: 0,
      _shootBlend: 0,
      _landBlend: 0,
      _mobIdx: -1,
      _spatialKey: NaN,
      _spatialIdx: -1,
      _lodAccum: Math.random() * 0.05,
      _lastVisibleTime: -99,
      _playerColStamp: 0,
      bfsPath: null,
      bfsPathIdx: 0,
      _bfsGoalX: NaN,
      _bfsGoalY: NaN,
      _bfsGoalZ: NaN,
      fleePath: null,
      fleePathIdx: 0,
      _fleeGoalX: NaN,
      _fleeGoalZ: NaN,
      animCtrl: createAnimationControllerState('idle'),
      molangCtx: {
        animTime: 0,
        lifeTime: Math.random() * 10,
        movementSpeed: 0,
        groundSpeed: 0,
        modifiedMoveSpeed: 0,
        walkDistance: 0,
        verticalSpeed: 0,
        isOnGround: 1,
        isMoving: 0,
        isInWater: 0,
        isFrozen: 0,
        isAggro: 0,
        hurtTime: 0,
        yawSpeed: 0,
        aimPitch: 0,
      },
    }
    this._addMobToList(mob)
    return mob
  }

  provokeGroup(groupId, originPos, radius = 24, duration = 35) {
    if (!groupId || !originPos) return
    const rSq = radius * radius
    for (const m of this.mobs) {
      if (!m || m.isDying || m.def.groupId !== groupId) continue
      const dx = m.position[0] - originPos[0]
      const dz = m.position[2] - originPos[2]
      if (dx * dx + dz * dz <= rSq) {
        m.provokedTimer = Math.max(m.provokedTimer, duration)
        m.isAggro = true
      }
    }
  }

  reportNoise(world, pos, radius = 10, options = {}) {
    if (!world || !Array.isArray(pos) || pos.length < 3) return 0
    if (Registry.isEphemeralDimension(world.dimension)) return 0
    const nx = Number(pos[0])
    const ny = Number(pos[1])
    const nz = Number(pos[2])
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return 0
    const baseRadius = Math.max(0, Number(radius) || 0)
    if (baseRadius <= 0.5) return 0

    const urgentOverride = Boolean(options.urgent)
    const audio = options.audio || null
    let alertedCount = 0

    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (!m || m.isDying || m.def.stationary || m.def.hostile === false) continue
      if (m.fleeTimer > 0 || m.campfireFleeTimer > 0) continue

      const senseMode = m.def.senseMode || (m.def.blind ? 'sound' : 'sight')
      if (senseMode === 'stalk_ambush') continue
      const maxHear = m.def.hearingRange ?? (senseMode === 'sound' ? 30 : 18)
      const mobRadius = senseMode === 'sound'
        ? Math.min(maxHear, baseRadius)
        : Math.min(maxHear, baseRadius * 0.52)
      if (mobRadius <= 1.0) continue

      const dx = nx - m.position[0]
      const dz = nz - m.position[2]
      const dy = Math.abs(ny - m.position[1])
      if (dy > 7.5) continue
      const dist = Math.hypot(dx, dz)
      if (dist > mobRadius) continue

      const h = (m.def.hitbox?.height ?? 2.0) * (m.isBaby ? 0.58 : 1.0)
      const los = this.hasLineOfSight(world, m.position[0], m.position[1] + h * 0.6, m.position[2], nx, ny + 0.4, nz)
      const effRadius = los ? mobRadius : mobRadius * 0.72
      if (dist > effRadius) continue

      const closeOrLoud = urgentOverride || dist <= effRadius * 0.65 || baseRadius >= 12
      if (senseMode === 'sound') {
        const wasAlerted = m.isAggro || m.investigateTimer > 0 || m.lostSightTimer > 0
        m.investigatePos = [nx, ny, nz]
        m.lastKnownTargetPos = [nx, ny, nz]
        m.lostSightTimer = Math.max(m.lostSightTimer || 0, m.def.loseSightTime ?? 8.5)
        m.investigateTimer = Math.max(m.investigateTimer, closeOrLoud ? 10.5 : 8.5)
        m.investigateUrgent = Boolean(m.investigateUrgent || closeOrLoud)
        m.alertSearchTimer = 0
        m.searchSweepCenter = null
        m.searchSweepPos = null
        m.searchSweepTimer = 0
        m.patrolTarget = null
        m.patrolPauseTimer = 0
        m.bfsTimer = 0
        if (closeOrLoud) {
          if (!m.isAggro && (audio || this.onNetworkSound)) {
            this._play3D(audio, m.def.sounds?.aggro || 'entity_aggro', m.position, { volume: 0.85, pitchMin: 0.94, pitchMax: 1.05 })
          }
          m.isAggro = true
        } else if (!wasAlerted && (audio || this.onNetworkSound)) {
          this._play3D(audio, m.def.sounds?.idle || 'entity_idle', m.position, { volume: 0.65, pitchMin: 0.95, pitchMax: 1.06 })
        }
        alertedCount++
      } else if (!m.isAggro && !m.isSearchingLastKnown && (urgentOverride || baseRadius >= 15)) {
        m.investigatePos = [nx, ny, nz]
        m.investigateTimer = Math.max(m.investigateTimer, 6.5)
        m.investigateUrgent = false
        m.alertSearchTimer = 0
        m.patrolTarget = null
        m.patrolPauseTimer = 0
        m.bfsTimer = 0
        alertedCount++
      }
    }
    return alertedCount
  }

  evaluateLightAt(world, x, y, z, time, needGradient = true) {
    return evaluateWorldLightAt(world, x, y, z, time, needGradient)
  }

  evaluateLightInto(world, x, y, z, time, outColor = this._lightColorScratch) {
    return evaluateWorldLightInto(world, x, y, z, time, outColor)
  }

  evaluateLightLevel(world, x, y, z, time) {
    return evaluateWorldLightInto(world, x, y, z, time, this._lightColorScratch)
  }

  _hasSkyAccess(world, ix, iy, iz) {
    if (!world) return false
    for (let cy = Math.max(1, Math.floor(iy) + 1); cy < CHUNK_HEIGHT; cy++) {
      if (!world.isSolid(ix, cy, iz)) continue
      const bDef = Registry.getBlock(world.getBlock(ix, cy, iz))
      if (bDef && (bDef.foliage || bDef.opaque === false || bDef.id?.endsWith('_leaves'))) continue
      return false
    }
    return true
  }

  hasLineOfSight(world, ox, oy, oz, tx, ty, tz) {
    if (!world) return true
    const dx = tx - ox
    const dy = ty - oy
    const dz = tz - oz
    const distSq = dx * dx + dy * dy + dz * dz
    if (distSq < 1e-4) return true
    const dist = Math.sqrt(distSq)
    const inv = 1 / dist
    const origin = this._losRayOrigin
    const dir = this._losRayDir
    origin[0] = ox
    origin[1] = oy
    origin[2] = oz
    dir[0] = dx * inv
    dir[1] = dy * inv
    dir[2] = dz * inv
    return !raycastSolidSegment(world, origin, dir, Math.max(0.001, dist - 0.02))
  }

  _isSegmentClear(world, ax, ay, az, bx, by, bz) {
    const dx = bx - ax
    const dy = by - ay
    const dz = bz - az
    const dist = Math.hypot(dx, dy, dz)
    if (dist <= 0.02) {
      return !world.isSolid(ax, ay, az)
    }
    const inv = 1 / dist
    const origin = this._meleeRayOrigin
    const dir = this._meleeRayDir
    origin[0] = ax
    origin[1] = ay
    origin[2] = az
    dir[0] = dx * inv
    dir[1] = dy * inv
    dir[2] = dz * inv
    return !raycastSolidSegment(world, origin, dir, dist)
  }

  canMeleeReachTarget(world, mobPos, mobH, targetPos, targetH = 1.8, targetEyeH = null) {
    if (!world || !mobPos || !targetPos) return true
    const maxHeadH = typeof targetEyeH === 'number' ? Math.max(0.65, targetEyeH + 0.14) : targetH
    const effTargetH = Math.min(targetH, maxHeadH)
    const mHighY = mobPos[1] + Math.min(Math.max(0.35, mobH * 0.72), 1.55)
    const mMidY = mobPos[1] + Math.min(Math.max(0.25, mobH * 0.48), 1.05)
    const tHighY = targetPos[1] + Math.min(targetEyeH ?? effTargetH * 0.88, Math.max(0.45, effTargetH - 0.10))
    const tMidY = targetPos[1] + effTargetH * 0.54
    return (
      this._isSegmentClear(world, mobPos[0], mHighY, mobPos[2], targetPos[0], tHighY, targetPos[2]) ||
      this._isSegmentClear(world, mobPos[0], mMidY, mobPos[2], targetPos[0], tMidY, targetPos[2])
    )
  }

  isWalkableCell(world, ix, iy, iz) {
    if (iy < 1 || iy >= CHUNK_HEIGHT - 2) return false
    if (!world.isSolid(ix, iy - 1, iz)) return false
    if (world.isSolid(ix, iy, iz) || world.isSolid(ix, iy + 1, iz)) return false
    if (typeof world.isWater === 'function' && world.isWater(ix, iy, iz)) return false
    return true
  }

  isNavCell(world, ix, iy, iz, allowWater = true) {
    if (iy < 1 || iy >= CHUNK_HEIGHT - 2) return false
    if (world.isSolid(ix, iy, iz) || world.isSolid(ix, iy + 1, iz)) return false
    const inWater = typeof world.isWater === 'function' && world.isWater(ix, iy, iz)
    if (inWater) {
      if (!allowWater) return false
      return !world.isWater(ix, iy + 1, iz)
    }
    return world.isSolid(ix, iy - 1, iz)
  }

  _resolveWaterNavY(world, x, y, z) {
    const baseY = Math.max(1, Math.min(CHUNK_HEIGHT - 3, Math.floor(y + 0.2)))
    if (typeof world.isWater !== 'function') return baseY
    const ix = Math.floor(x)
    const iz = Math.floor(z)
    let cy = baseY
    while (cy < CHUNK_HEIGHT - 3 && world.isWater(ix, cy + 1, iz)) {
      cy++
    }
    return cy
  }

  getMobWaterState(world, m, hw, h) {
    if (!world || !m || !m.position || typeof world.isWater !== 'function') {
      return { inWater: false, surfaceY: -Infinity, submergence: 0 }
    }
    const px = m.position[0]
    const py = m.position[1]
    const pz = m.position[2]
    const minX = Math.floor(px - hw * 0.78)
    const maxX = Math.floor(px + hw * 0.78)
    const minY = Math.max(0, Math.floor(py + 0.05))
    const maxY = Math.min(CHUNK_HEIGHT - 1, Math.floor(py + Math.max(0.28, h * 0.85)))
    const minZ = Math.floor(pz - hw * 0.78)
    const maxZ = Math.floor(pz + hw * 0.78)

    let inWater = false
    let maxSurfaceY = -Infinity
    const hasTopHelper = typeof world.getWaterTopY === 'function'
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          if (world.isWater(x, y, z)) {
            inWater = true
            const topY = hasTopHelper ? world.getWaterTopY(x + 0.5, y + 0.1, z + 0.5) : (y + 0.875)
            if (topY > maxSurfaceY) maxSurfaceY = topY
          }
        }
      }
    }
    if (!inWater) {
      return { inWater: false, surfaceY: -Infinity, submergence: 0 }
    }
    return {
      inWater: true,
      surfaceY: maxSurfaceY,
      submergence: Math.max(0, Math.min(1.5, (maxSurfaceY - py) / Math.max(0.4, h))),
    }
  }

  hasWalkClearance(world, ox, y, oz, tx, tz, hw) {
    const dx = tx - ox
    const dz = tz - oz
    const dist = Math.hypot(dx, dz)
    if (dist < 0.15) return true
    const px = -dz / dist
    const pz = dx / dist
    const sideOff = Math.max(0.24, hw * 0.85)
    const testY = y + 0.95
    const lowY = y + 0.62
    return (
      this.hasLineOfSight(world, ox, testY, oz, tx, testY, tz) &&
      this.hasLineOfSight(world, ox, lowY, oz, tx, lowY, tz) &&
      this.hasLineOfSight(world, ox + px * sideOff, testY, oz + pz * sideOff, tx + px * sideOff, testY, tz + pz * sideOff) &&
      this.hasLineOfSight(world, ox - px * sideOff, testY, oz - pz * sideOff, tx - px * sideOff, testY, tz - pz * sideOff)
    )
  }

  _isWideWalkClear(world, x, y, z, clearanceHalfW = 0) {
    if (clearanceHalfW < 0.9) return true
    return (
      !world.isSolid(x + 1, y, z) &&
      !world.isSolid(x - 1, y, z) &&
      !world.isSolid(x, y, z + 1) &&
      !world.isSolid(x, y, z - 1) &&
      !world.isSolid(x + 1, y + 1, z) &&
      !world.isSolid(x - 1, y + 1, z) &&
      !world.isSolid(x, y + 1, z + 1) &&
      !world.isSolid(x, y + 1, z - 1) &&
      !world.isSolid(x + 1, y + 2, z) &&
      !world.isSolid(x - 1, y + 2, z) &&
      !world.isSolid(x, y + 2, z + 1) &&
      !world.isSolid(x, y + 2, z - 1)
    )
  }

  _stepBfsNeighborY(world, cx, cy, cz, nx, nz, clearanceHalfW = 0, allowWater = true) {
    if (this.isNavCell(world, nx, cy, nz, allowWater) && this._isWideWalkClear(world, nx, cy, nz, clearanceHalfW)) return cy
    if (
      cy + 2 < CHUNK_HEIGHT &&
      !world.isSolid(cx, cy + 2, cz) &&
      this.isNavCell(world, nx, cy + 1, nz, allowWater) &&
      this._isWideWalkClear(world, nx, cy + 1, nz, clearanceHalfW)
    ) {
      return cy + 1
    }
    if (
      cy - 1 >= 1 &&
      !world.isSolid(nx, cy, nz) &&
      !world.isSolid(nx, cy + 1, nz) &&
      this.isNavCell(world, nx, cy - 1, nz, allowWater) &&
      this._isWideWalkClear(world, nx, cy - 1, nz, clearanceHalfW)
    ) {
      return cy - 1
    }
    return -1
  }

  _allocBfsNode(idx, x, y, z, depth, firstX, firstZ, parent) {
    let node = this._bfsNodePool[idx]
    if (node) {
      node.x = x
      node.y = y
      node.z = z
      node.depth = depth
      node.firstX = firstX
      node.firstZ = firstZ
      node.parent = parent
      return node
    }
    node = { x, y, z, depth, firstX, firstZ, parent }
    this._bfsNodePool[idx] = node
    return node
  }

  _aStarPush(heap, node) {
    let i = heap.length
    heap.push(node)
    while (i > 0) {
      const p = (i - 1) >> 1
      const parent = heap[p]
      if (parent.f <= node.f) break
      heap[i] = parent
      parent.heapIdx = i
      i = p
    }
    heap[i] = node
    node.heapIdx = i
  }

  _aStarPop(heap) {
    const top = heap[0]
    top.heapIdx = -1
    const last = heap.pop()
    const len = heap.length
    if (len > 0) {
      let i = 0
      while (true) {
        const left = (i << 1) + 1
        if (left >= len) break
        let smallest = left
        const right = left + 1
        if (right < len && heap[right].f < heap[left].f) smallest = right
        if (heap[smallest].f >= last.f) break
        const child = heap[smallest]
        heap[i] = child
        child.heapIdx = i
        i = smallest
      }
      heap[i] = last
      last.heapIdx = i
    }
    return top
  }

  _aStarDecreaseKey(heap, node) {
    let i = node.heapIdx
    while (i > 0) {
      const p = (i - 1) >> 1
      const parent = heap[p]
      if (parent.f <= node.f) break
      heap[i] = parent
      parent.heapIdx = i
      i = p
    }
    heap[i] = node
    node.heapIdx = i
  }

  computeFleeMoveDir(world, mob, threatX, threatZ, elapsedTime, out = this._fleeDirScratch) {
    const targetReached =
      mob.fleeTarget &&
      distSqXZ(mob.fleeTarget[0], mob.fleeTarget[1], mob.position[0], mob.position[2]) < 0.2025
    if (mob.fleeTargetTimer <= 0 || targetReached || !mob.fleeTarget) {
      mob.fleeTargetTimer = 0.35
      const prevLen = Math.hypot(mob.velocity[0], mob.velocity[2])
      const pdx = prevLen > 0.2 ? mob.velocity[0] / prevLen : Math.sin(mob.yaw)
      const pdz = prevLen > 0.2 ? mob.velocity[2] / prevLen : Math.cos(mob.yaw)
      mob.fleeTarget = this.findDarkEscapeStepBFS(
        world,
        mob.position[0],
        mob.position[1],
        mob.position[2],
        threatX,
        threatZ,
        elapsedTime,
        pdx,
        pdz,
        96
      )
    }
    if (mob.fleeTarget) {
      const fx = mob.fleeTarget[0] - mob.position[0]
      const fz = mob.fleeTarget[1] - mob.position[2]
      const fl = Math.hypot(fx, fz) || 1
      out[0] = fx / fl
      out[1] = fz / fl
    } else {
      const fx = mob.position[0] - threatX
      const fz = mob.position[2] - threatZ
      const fl = Math.hypot(fx, fz) || 1
      out[0] = fx / fl
      out[1] = fz / fl
    }
    return out
  }

  _getStalkerRespawnDelay(def, world, playerActor = null) {
    const isHot = Boolean(
      world?.dimension === 'hell' ||
      world?.dimension === 'lockdown' ||
      (playerActor?.position && world?.getBiome?.(playerActor.position[0], playerActor.position[2]) === 'red')
    )
    const cfg = isHot ? (def?.redRespawnCooldown || def?.respawnCooldown) : def?.respawnCooldown
    const minS = Math.max(8, Number(cfg?.min ?? (isHot ? 25 : 45)))
    const maxS = Math.max(minS, Number(cfg?.max ?? (isHot ? 50 : 90)))
    return minS + Math.random() * (maxS - minS)
  }

  _setStalkerCooldown(playerId, def, world, playerActor = null, scale = 1.0) {
    if (!playerId) return
    const delay = this._getStalkerRespawnDelay(def, world, playerActor) * Math.max(0.25, scale)
    this._stalkerCooldownByPlayer.set(playerId, delay)
  }

  _anchorStalkerJumpscare(m, targetActor, distInFront = 1.15) {
    if (!m || !targetActor?.position) return
    const cf = targetActor.camFront || this._hostCamFrontFallback
    const hLen = Math.hypot(cf[0], cf[2]) || 1
    const fx = cf[0] / hLen
    const fz = cf[2] / hLen
    const eyeX = targetActor.position[0]
    const eyeY = targetActor.position[1] + (targetActor.eyeHeight ?? 1.62)
    const eyeZ = targetActor.position[2]
    const dist = Number.isFinite(distInFront) ? distInFront : 1.15
    const h = m.def?.hitbox?.height ?? 1.95
    m.position[0] = eyeX + fx * dist
    m.position[1] = eyeY - h * 0.78
    m.position[2] = eyeZ + fz * dist
    m.renderY = m.position[1]
    m.velocity[0] = 0
    m.velocity[1] = 0
    m.velocity[2] = 0
    const faceYaw = Math.atan2(eyeX - m.position[0], eyeZ - m.position[2])
    m.yaw = faceYaw
    m.headYaw = faceYaw
  }

  _findDinerPatronTeleportSpot(world, mob, targetX, targetEyeY, targetZ, hw, h, options = {}) {
    if (!world || !mob) return null
    const minDist = options.minDist ?? 3.5
    const maxDist = options.maxDist ?? 11.0
    const idealDist = options.idealDist ?? 6.0
    const minPatronSep = options.minPatronSep ?? 2.8
    const minPatronSepSq = minPatronSep * minPatronSep
    const activePlayers = Array.isArray(options.activePlayers) ? options.activePlayers : null
    const requireUnseen = options.requireUnseen !== false
    const affectCreative = Boolean(options.affectCreative)
    const preferBehind = Boolean(options.preferBehind)
    const camFront = options.camFront || null
    const baseY = Math.max(1, Math.floor((Number.isFinite(mob.position?.[1]) ? mob.position[1] : (targetEyeY - 1.5)) + 0.25))
    const pIx = Math.floor(targetX)
    const pIz = Math.floor(targetZ)
    const radius = Math.min(22, Math.max(6, Math.ceil(maxDist)))

    let bestSpot = null
    let bestScore = -Infinity

    for (let dz = -radius; dz <= radius; dz++) {
      const bz = pIz + dz
      if (bz <= -19 || bz >= 19) continue
      for (let dx = -radius; dx <= radius; dx++) {
        const bx = pIx + dx
        if (bx <= -22 || bx >= 22) continue
        const tx = bx + 0.5
        const tz = bz + 0.5
        const distP = Math.hypot(tx - targetX, tz - targetZ)
        if (distP < minDist || distP > maxDist) continue

        const { cx, cz } = world.worldToChunk(bx, bz)
        if (!world.getChunk(cx, cz)) continue

        // Enforce spacing from other mannequin patrons to prevent crowding
        let crowded = false
        for (let k = 0; k < this.mobs.length; k++) {
          const other = this.mobs[k]
          if (!other || other === mob || other.id !== 'diner_patron' || other.isDying) continue
          const odx = tx - other.position[0]
          const odz = tz - other.position[2]
          if (odx * odx + odz * odz < minPatronSepSq) {
            crowded = true
            break
          }
        }
        if (crowded) continue

        for (const dy of [0, 1, -1]) {
          const cy = baseY + dy
          if (cy < 1 || cy >= CHUNK_HEIGHT - 2) continue
          if (!this.isWalkableCell(world, bx, cy, bz)) continue
          if (this.collidesAt(world, tx, cy + 0.05, tz, hw, h)) continue

          const headTestY = cy + h * 0.65
          if (requireUnseen && activePlayers) {
            let exposed = false
            for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
              const ap = activePlayers[pIdx]
              if (!ap || (ap.isCreative && !affectCreative)) continue
              const apEyeY = ap.position[1] + (ap.eyeHeight ?? 1.62)
              const pdx = tx - ap.position[0]
              const pdy = headTestY - apEyeY
              const pdz = tz - ap.position[2]
              const pd3 = Math.hypot(pdx, pdy, pdz) || 1
              const cf = ap.camFront || [0, 0, -1]
              const dot = (cf[0] * pdx + cf[1] * pdy + cf[2] * pdz) / pd3
              if (dot >= 0.35 && this.hasLineOfSight(world, ap.position[0], apEyeY, ap.position[2], tx, headTestY, tz)) {
                exposed = true
                break
              }
            }
            if (exposed) continue
          }

          let score = -Math.abs(distP - idealDist) * 1.15 + Math.random() * 2.5
          if (preferBehind && camFront) {
            const cLen = Math.hypot(camFront[0], camFront[2]) || 1
            const toX = (tx - targetX) / (distP || 1)
            const toZ = (tz - targetZ) / (distP || 1)
            const facingDot = (camFront[0] * toX + camFront[2] * toZ) / cLen
            // Strong bonus for flanking/behind-player blind spots
            score -= facingDot * 9.0
          }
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

  _findNearestDryBankTarget(world, m, maxRadius = 8) {
    if (!world || !m?.position) return null
    const baseX = Math.floor(m.position[0])
    const baseY = Math.floor(m.position[1])
    const baseZ = Math.floor(m.position[2])
    for (let r = 1; r <= maxRadius; r++) {
      let best = null
      let bestD2 = Infinity
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue
          const ix = baseX + dx
          const iz = baseZ + dz
          for (let dy = 1; dy >= -1; dy--) {
            const iy = baseY + dy
            if (iy < 1) continue
            if (typeof world.isWater === 'function' && world.isWater(ix, iy, iz)) continue
            if (!this.isWalkableCell(world, ix, iy, iz)) continue
            const cx = ix + 0.5
            const cz = iz + 0.5
            const d2 = (cx - m.position[0]) ** 2 + (cz - m.position[2]) ** 2
            if (d2 < bestD2) {
              bestD2 = d2
              best = [cx, iy, cz]
            }
          }
        }
      }
      if (best) return best
    }
    return null
  }

  trySpawning(world, playersInput, elapsedTime, isDaytime = false, options = null) {
    const defs = Registry.getAllEntities()
    if (defs.length === 0) return
    const suppressHostilesOnly = Boolean(options?.suppressStarterHostiles)

    const playersList = Array.isArray(playersInput)
      ? playersInput
      : (playersInput ? [playersInput] : [])
    if (playersList.length === 0) return

    const isRunWorld = Registry.isFranticLightsDimension(world.dimension)
    const isDreamWorld = Registry.getDimensionDef(world.dimension)?.voidBehavior === 'wake'
    const isHellWorld = world.dimension === 'hell' || world.dimension === 'lockdown'
    let activeRunCount = 0
    if (isRunWorld) {
      for (let i = 0; i < this.mobs.length; i++) {
        if (this.mobs[i] && !this.mobs[i].isDying) activeRunCount++
      }
      if (activeRunCount >= 7) return
    }

    const anyPlayerInParty =
      !isRunWorld &&
      !isDreamWorld &&
      playersList.some((p) => world.getBiome(p.position[0], p.position[2]) === 'party')
    const maxTotalHostiles = isHellWorld
      ? 11 + Math.min(4, Math.max(0, playersList.length - 1))
      : anyPlayerInParty
        ? 12 + Math.min(3, Math.max(0, playersList.length - 1))
        : 5 + Math.min(3, Math.max(0, playersList.length - 1))
    const isSubstructureWorld = world.dimension === 'substructure'
    const isPlayerInHotelGarage = (p) =>
      Boolean(isSubstructureWorld && p?.position && p.position[1] <= 15.5 && world.getBiome(p.position[0], p.position[2]) === 'hotel')
    const anyPlayerInGarage = isSubstructureWorld && playersList.some(isPlayerInHotelGarage)
    const allPlayersInGarage = isSubstructureWorld && playersList.length > 0 && playersList.every(isPlayerInHotelGarage)
    const anyPlayerInArcade =
      isSubstructureWorld &&
      playersList.some((p) => world.getBiome(p.position[0], p.position[2]) === 'arcade')
    const anyPlayerInRed =
      !isRunWorld &&
      !isDreamWorld &&
      playersList.some((p) => world.getBiome(p.position[0], p.position[2]) === 'red')
    let totalHostileCount = 0
    if (isHellWorld || !Registry.isEphemeralDimension(world.dimension)) {
      for (let i = 0; i < this.mobs.length; i++) {
        const em = this.mobs[i]
        if (!em || em.isDying || em.def?.hostile === false) continue
        if (allPlayersInGarage && em.position[1] > 15.5) continue
        totalHostileCount++
      }
    }

    let orderedDefs = defs
    if (isRunWorld || isHellWorld || isSubstructureWorld) {
      const pool = this._shuffledDefsScratch || (this._shuffledDefsScratch = [])
      pool.length = defs.length
      for (let k = 0; k < defs.length; k++) pool[k] = defs[k]
      for (let k = pool.length - 1; k > 0; k--) {
        const j = Math.floor(Math.random() * (k + 1))
        const tmp = pool[k]
        pool[k] = pool[j]
        pool[j] = tmp
      }
      orderedDefs = pool
    }

    for (let dIdx = 0; dIdx < orderedDefs.length; dIdx++) {
      const def = orderedDefs[dIdx]
      if (!def || def.projectile || def.lightningEntity) continue
      if (def.id === 'warden') continue
      const rules = def.spawnRules
      if (!rules) continue
      const isPrologueWorld = world.dimension === 'prologue'
      if (isPrologueWorld && (!world.prologueQuarantined || !rules.quarantinedOnly || def.hostile !== false)) continue
      if (!isPrologueWorld && rules.quarantinedOnly) continue
      if (suppressHostilesOnly && def.hostile !== false) continue
      if (rules.hotelIntersectionOnly) {
        if (!isRunWorld && !isHellWorld && !isDreamWorld) {
          this._trySpawnHotelIntersectionBoss(world, def, playersList, elapsedTime)
        }
        continue
      }
      if (isHellWorld) {
        if (def.stationary || def.floating) continue
        if (!def.allowHell && def.id !== 'hound' && def.id !== 'stalker' && def.id !== 'partygoer' && def.id !== 'faceling') continue
        if (def.hostile !== false && totalHostileCount >= maxTotalHostiles) continue
      } else if (isRunWorld) {
        if (def.hostile === false || def.stationary || def.floating) continue
        if (!def.allowRun && def.id !== 'hound' && def.id !== 'stalker' && def.id !== 'partygoer' && def.id !== 'faceling') continue
        let liveRunCount = 0
        for (let i = 0; i < this.mobs.length; i++) {
          if (this.mobs[i] && !this.mobs[i].isDying) liveRunCount++
        }
        if (liveRunCount >= 7) return
      } else if (!isDreamWorld && def.hostile !== false && totalHostileCount >= maxTotalHostiles) {
        continue
      }

      const garageRule = (isSubstructureWorld && rules.biomeOverrides?.hotel_garage) || null
      const isGarageOnly = isSubstructureWorld && rules.substructureMaxY != null && rules.substructureMaxY <= 15
      if (allPlayersInGarage && !garageRule && !isGarageOnly) continue

      let currentCount = 0
      for (let i = 0; i < this.mobs.length; i++) {
        const em = this.mobs[i]
        if (!em || em.isDying || em.id !== def.id) continue
        if (allPlayersInGarage && em.position[1] > 15.5) continue
        currentCount++
      }
      const isPerPlayerStalker = Boolean(!isRunWorld && def.perPlayer && def.senseMode === 'stalk_ambush')
      let stalkEligiblePlayers = null
      if (isPerPlayerStalker) {
        stalkEligiblePlayers = []
        for (let pIdx = 0; pIdx < playersList.length; pIdx++) {
          const ap = playersList[pIdx]
          const pid = ap?.id || 'host'
          if (!ap || ap.isCreative || ap.lyingInBed) continue
          const hasLive = this.mobs.some((em) => em && !em.isDying && em.id === def.id && em.stalkOwnerId === pid)
          if (hasLive) continue
          const cd = this._stalkerCooldownByPlayer.get(pid) ?? 0
          if (cd > 0) continue
          stalkEligiblePlayers.push(ap)
        }
        if (stalkEligiblePlayers.length === 0) continue
      }

      let biomeOverride = null
      if (!isRunWorld && !isHellWorld && rules.biomeOverrides) {
        if (allPlayersInGarage && garageRule) {
          biomeOverride = garageRule
        } else if (def.id === 'faceling' && anyPlayerInArcade && rules.biomeOverrides.arcade) {
          biomeOverride = rules.biomeOverrides.arcade
        } else {
          for (let pIdx = 0; pIdx < playersList.length; pIdx++) {
            const p = playersList[pIdx]
            const pb = world.getBiome(p.position[0], p.position[2])
            if (isPlayerInHotelGarage(p) && garageRule) {
              biomeOverride = garageRule
              break
            }
            if (pb && rules.biomeOverrides[pb]) {
              biomeOverride = rules.biomeOverrides[pb]
              break
            }
          }
        }
      }
      const redStalkerBoost = anyPlayerInRed && def.id === 'stalker'
      const effSpawnChance = isPerPlayerStalker
        ? (redStalkerBoost ? 0.72 : (rules.spawnChance ?? 0.45))
        : (redStalkerBoost ? 0.58 : (biomeOverride?.spawnChance ?? rules.spawnChance))
      if (!isRunWorld && !isDreamWorld && typeof effSpawnChance === 'number' && Math.random() > effSpawnChance) {
        continue
      }
      const baseMaxCap = rules.maxCount ?? 3
      const maxCap = isPerPlayerStalker
        ? playersList.length
        : isRunWorld
          ? Math.min(2, Math.max(1, baseMaxCap))
          : isHellWorld
            ? (baseMaxCap <= 1 ? 2 : Math.max(4, baseMaxCap + 2))
            : (biomeOverride?.maxCount ?? baseMaxCap)
      if (!isPerPlayerStalker && currentCount >= maxCap) continue

      const baseMinD = isRunWorld ? 9.5 : isHellWorld ? Math.max(10, (rules.minDistFromPlayer ?? 18) * 0.65) : (redStalkerBoost ? 16 : (rules.minDistFromPlayer ?? 18))
      const baseMaxD = isRunWorld ? 24 : isHellWorld ? Math.min(34, rules.maxDistFromPlayer ?? 44) : (rules.maxDistFromPlayer ?? 44)
      const sampleMinD = biomeOverride?.minDistFromPlayer ?? baseMinD
      const sampleMaxD = biomeOverride?.maxDistFromPlayer ?? baseMaxD
      const minSpawnD = isHellWorld ? 8 : (rules.minDistFromSpawn ?? 14)
      const maxLight = isHellWorld ? Math.max(0.85, rules.maxLightLevel ?? 0.4) : (biomeOverride?.maxLightLevel ?? rules.maxLightLevel ?? 0.4)
      const spawnW = (def.hitbox?.width ?? 0.7) + 0.25
      const isPrologueWild = Boolean(rules.outsideTownOnly && world.dimension === 'prologue' && def.hostile === false)
      const maxAttempts = isRunWorld ? 8 : isHellWorld ? 14 : (isPrologueWild ? 18 : (biomeOverride?.attempts ?? 8))
      const maxSpawnsThisTick = isPerPlayerStalker ? stalkEligiblePlayers.length : (isRunWorld ? 1 : isHellWorld ? 2 : (isPrologueWild ? 2 : (biomeOverride?.maxSpawnsPerTick ?? 1)))
      let spawnsThisTick = 0
      let spawnedThisDef = false

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const anchorPool = (isPerPlayerStalker && stalkEligiblePlayers.length > 0) ? stalkEligiblePlayers : playersList
        const anchor = anchorPool[attempt % anchorPool.length]
        const px = anchor.position[0]
        const py = anchor.position[1]
        const pz = anchor.position[2]

        let sx
        let sz
        if (isRunWorld) {
          sx = Math.floor(-4 + Math.random() * 9) + 0.5
          // Always spawn behind the player toward the dimension's starting point (+Z),
          // independent of player look direction, giving a fair head start before pursuit.
          const runStartZ = world.runSpawnPos?.z ?? 8.5
          const maxStartZ = Math.min(11, Math.floor(runStartZ + 3))
          if (pz >= maxStartZ - 8.5) continue
          sz = Math.floor(Math.min(maxStartZ, pz + 9.5 + Math.random() * 4.0)) + 0.5
          if (sz - pz < 9.0) continue
        } else {
          const angle = Math.random() * Math.PI * 2
          const dist = sampleMinD + Math.random() * (sampleMaxD - sampleMinD)
          sx = Math.floor(px + Math.cos(angle) * dist) + 0.5
          sz = Math.floor(pz + Math.sin(angle) * dist) + 0.5
        }

        if (typeof world.isWithinBounds === 'function' && !world.isWithinBounds(sx, sz)) continue
        if (!isDreamWorld && !isSubstructureWorld && !isRunWorld && distSqXZ(sx, sz, 8, 8) < minSpawnD * minSpawnD) continue
        if (world.dimension === 'hell' && typeof world.isHellEscapeRoomArea === 'function' && world.isHellEscapeRoomArea(sx, sz, 4)) continue
        const subMinSpawnD = Math.max(18, minSpawnD)
        if (isSubstructureWorld && distSqXZ(sx, sz, 0, 6) < subMinSpawnD * subMinSpawnD) continue
        if (
          isDreamWorld &&
          ((typeof world.isDreamSpawnSanctuary === 'function' && world.isDreamSpawnSanctuary(sx, sz)) ||
            (world.dreamSpawnPos && distSqXZ(sx, sz, world.dreamSpawnPos.x, world.dreamSpawnPos.z) < 196))
        ) {
          continue
        }

        const chunkCoords = world.worldToChunk(sx, sz)
        if (!world.getChunk(chunkCoords.cx, chunkCoords.cz)) continue

        const biome = world.getBiome(sx, sz)
        const anchorInGarage = isPlayerInHotelGarage(anchor)
        const isHotelCell = isSubstructureWorld && biome === 'hotel'
        const activeGarageRule = (isHotelCell && anchorInGarage) ? garageRule : null
        const isOutdoorBiome = biome === 'forest' || biome === 'suburb' || biome === 'prologue_town' || (Boolean(world.isModded) && Registry.isOutdoorBiome(biome))
        const useBiomeOverride = Boolean(biomeOverride && (rules.biomeOverrides?.[biome] || activeGarageRule))
        if (!isRunWorld) {
          if (!isHellWorld && Array.isArray(rules.dimensions) && !rules.dimensions.includes(world.dimension || 'main')) continue
          if (!isHellWorld && isOutdoorBiome && isDaytime && def.hostile !== false && !rules.allowCaveSpawn) continue
          if (!isHellWorld && rules.dayOnly && !isDaytime && !isSubstructureWorld) continue
          if (!isHellWorld && rules.nightOnly && isDaytime && !isSubstructureWorld) continue
          if (!isHellWorld && Array.isArray(rules.biomes) && !rules.biomes.includes(biome)) continue
          if (isHotelCell) {
            if (anchorInGarage) {
              if (!garageRule && !isGarageOnly) continue
            } else if (isGarageOnly) {
              continue
            }
          }
          if (!isHellWorld && !useBiomeOverride && !isPerPlayerStalker && currentCount >= baseMaxCap) continue
        }
        if (rules.outsideTownOnly && world.dimension === 'prologue') {
          const pLayout = world.getPrologueLayout?.()
          const tb = pLayout?.townBounds
          if (tb && sx >= tb.minX - 2 && sx <= tb.maxX + 2 && sz >= tb.minZ - 2 && sz <= tb.maxZ + 2) continue
        }

        const effectiveMinD = useBiomeOverride ? sampleMinD : baseMinD
        let tooCloseToAnyPlayer = false
        for (let pIdx = 0; pIdx < playersList.length; pIdx++) {
          const op = playersList[pIdx]
          const minPlayerDistSq = (effectiveMinD * 0.85) * (effectiveMinD * 0.85)
          if (distSqXZ(sx, sz, op.position[0], op.position[2]) < minPlayerDistSq) {
            tooCloseToAnyPlayer = true
            break
          }
        }
        if (tooCloseToAnyPlayer) continue

        if (!isRunWorld && !isDreamWorld && def.hostile !== false) {
          const localRadius = isHellWorld ? 36 : (isOutdoorBiome ? 46 : 40)
          const localHostileCap = isHellWorld ? 6 : (biome === 'party' ? 10 : (isOutdoorBiome ? 4 : (playersList.length > 1 ? 3 : 2)))
          const minHostileSpacing = isHellWorld ? 6 : (biome === 'party' ? 3.5 : (isOutdoorBiome ? 8 : 12))
          let localHostiles = 0
          let tooCrowded = false
          this._forEachMobNear(sx, sz, localRadius, (em) => {
            if (tooCrowded || !em || em.isDying || em.def.hostile === false) return
            if (isHotelCell && Math.abs(em.position[1] - py) > 5.5) return
            const hd = Math.hypot(em.position[0] - sx, em.position[2] - sz)
            if (hd < minHostileSpacing) {
              tooCrowded = true
              return
            }
            if (hd <= localRadius) localHostiles++
          })
          if (tooCrowded || localHostiles >= localHostileCap) continue
        }

        const effSubMinY = activeGarageRule
          ? (activeGarageRule.substructureMinY ?? 8)
          : (isHotelCell && !anchorInGarage)
            ? (rules.substructureMinY ?? ((world.floorY ?? 19) + 1))
            : rules.substructureMinY
        const effSubMaxY = activeGarageRule
          ? (activeGarageRule.substructureMaxY ?? 13)
          : rules.substructureMaxY
        const hasSubYBand = isSubstructureWorld && (effSubMinY != null || effSubMaxY != null)
        if (hasSubYBand && effSubMaxY != null && py > effSubMaxY + 2) continue
        let sy = (biome === 'red' && typeof world._hasRedBasement === 'function' && world._hasRedBasement())
          ? this.resolvePreferredSpawnY(world, sx, sz, py, this.isIndoorRoofRestrictedSpawn(world, biome), def.hitbox?.height ?? 2.0)
          : hasSubYBand
            ? this.resolvePreferredSpawnY(world, sx, sz, py, this.isIndoorRoofRestrictedSpawn(world, biome), def.hitbox?.height ?? 2.0, effSubMinY, effSubMaxY)
            : world.getSurfaceHeight(sx, sz)
        if (hasSubYBand && sy < 0) continue
        if (hasSubYBand && ((effSubMinY != null && sy < effSubMinY) || (effSubMaxY != null && sy > effSubMaxY))) continue
        if (isRunWorld && sy < 4) continue
        const ix = Math.floor(sx)
        const iz = Math.floor(sz)

        // When daytime outdoor hostiles allow cave spawning (modded biomes), seek a covered underground cave pocket
        let forcedCaveSpawn = false
        if (!isHellWorld && !isRunWorld && isOutdoorBiome && isDaytime && def.hostile !== false && rules.allowCaveSpawn) {
          const mobReqH = Math.ceil(def.hitbox?.height ?? 2.0)
          let foundCaveY = -1
          const startScanY = Math.min(CHUNK_HEIGHT - 4, sy - 4)
          for (let cy = startScanY; cy >= 4; cy--) {
            if (!world.isSolid(ix, cy - 1, iz)) continue
            if (typeof world.isWater === 'function' && world.isWater(ix, cy, iz)) continue
            let headroomOk = true
            for (let hy = 0; hy < mobReqH; hy++) {
              if (world.isSolid(ix, cy + hy, iz)) {
                headroomOk = false
                break
              }
            }
            if (!headroomOk) continue
            let hasRoof = false
            for (let ry = cy + mobReqH; ry < CHUNK_HEIGHT; ry++) {
              if (world.isSolid(ix, ry, iz)) {
                hasRoof = true
                break
              }
            }
            if (!hasRoof) continue
            const cLight = this.evaluateLightLevel(world, sx, cy, sz, elapsedTime)
            if (cLight <= maxLight) {
              foundCaveY = cy
              break
            }
          }
          if (foundCaveY < 0) continue
          sy = foundCaveY
          forcedCaveSpawn = true
        }

        if (Array.isArray(rules.requireSurfaceBlock) && rules.requireSurfaceBlock.length > 0) {
          const floorDef = Registry.getBlock(world.getBlock(ix, sy - 1, iz))
          if (!floorDef || !rules.requireSurfaceBlock.includes(floorDef.id)) continue
        }

        let overlapsMob = false
        const isSkyIslands = world.dimension === 'dream_sky_islands'
        const hasRealIslandFloor = world.isSolid(ix, sy - 1, iz)
        let targetSpawnY
        if (isDreamWorld && def.floating) {
          if (hasRealIslandFloor) {
            targetSpawnY = sy + 1.35
          } else if (isSkyIslands) {
            const dimDefSpawn = Registry.getDimensionDef(world.dimension)
            const voidFloorSpawn = typeof dimDefSpawn?.voidThreshold === 'number' ? dimDefSpawn.voidThreshold : 12
            const refY = Number.isFinite(py) && py > voidFloorSpawn + 6
              ? py
              : (Number.isFinite(world.dreamSpawnPos?.y) ? world.dreamSpawnPos.y : voidFloorSpawn + 29)
            targetSpawnY = Math.max(voidFloorSpawn + 12, Math.min(CHUNK_HEIGHT - 6, refY + 1.0 + Math.random() * 4.5))
          } else {
            targetSpawnY = Math.max(4.5, Math.min(20, py + 1.2))
          }
        } else {
          targetSpawnY = sy + (def.floating ? 1.2 : 0)
        }
        this._forEachMobNear(sx, sz, spawnW + 1.0, (em) => {
          if (overlapsMob || !em || em.isDying) return
          if (
            distSqXZ(em.position[0], em.position[2], sx, sz) < spawnW * spawnW &&
            Math.abs(em.position[1] - targetSpawnY) < 1.8
          ) {
            overlapsMob = true
          }
        })
        if (overlapsMob) continue

        if (isDreamWorld && def.floating) {
          // Angels can float above open terrain or void chasms as long as space is clear
          if (world.isSolid(ix, Math.floor(targetSpawnY), iz) || world.isSolid(ix, Math.floor(targetSpawnY + 1), iz)) continue
          this.spawnMob(def.id, sx, targetSpawnY, sz)
          break
        }

        if (!this.isWalkableCell(world, ix, sy, iz)) continue
        if (rules.quarantinedOnly && world.dimension === 'prologue') {
          const groundId = world.getBlockInt(ix, sy - 1, iz)
          const gDef = Registry.getBlock(groundId)
          if (!gDef || (gDef.id !== 'grass' && gDef.id !== 'dirt' && gDef.id !== 'sand' && gDef.id !== 'gravel')) continue
          if (!this._hasSkyAccess(world, ix, sy, iz)) continue
        }

        const isIndoorRestricted = this.isIndoorRoofRestrictedSpawn(world, biome)
        const mobHw = (def.hitbox?.width ?? 0.7) * 0.5
        const mobH = def.hitbox?.height ?? 2.0
        if (isIndoorRestricted && !this.hasIndoorCeilingAbove(world, ix, sy, iz, mobH)) continue

        if (!isRunWorld && !forcedCaveSpawn) {
          const minLight = typeof rules.minLightLevel === 'number' ? rules.minLightLevel : 0
          if (maxLight < 1.5 || minLight > 0) {
            let level = this.evaluateLightLevel(world, sx, sy, sz, elapsedTime)
            if (isDaytime && isOutdoorBiome && this._hasSkyAccess(world, ix, sy, iz)) {
              level = Math.max(level, 0.95)
            }
            if (maxLight < 1.5 && level > maxLight) continue
            if (minLight > 0 && level < minLight) continue
          }
        }

        let spawnExtra = (def.id === 'faceling' && biome === 'office' && Math.random() < 0.75)
          ? { variant: 3 }
          : (def.id === 'faceling' && biome === 'arcade' ? { arcadeCooldown: 0 } : null)
        let spawnYFinal = sy + (def.floating ? 1.2 : 0)

        // Climbing ambush predators can spawn directly clinging to a dark ceiling above the spawn column
        if (def.canClimb && Math.random() < 0.65) {
          const cHw = (def.hitbox?.width ?? 0.92) * 0.5
          const cH = def.hitbox?.height ?? 0.78
          for (let cy = sy + 2; cy <= Math.min(CHUNK_HEIGHT - 2, sy + 7); cy++) {
            if (world.isSolid(ix, cy, iz)) {
              const attachY = cy - cH - 0.005
              if (attachY > sy + 1.2 && !this.collidesAt(world, sx, attachY, sz, cHw, cH)) {
                const ceilLight = this.evaluateLightLevel(world, sx, attachY, sz, elapsedTime)
                if (ceilLight <= maxLight) {
                  spawnYFinal = attachY
                  spawnExtra = { ...(spawnExtra || {}), climbNormal: [0, -1, 0], climbAttached: true }
                }
              }
              break
            }
          }
        }

        if (isIndoorRestricted) {
          const checkH = spawnExtra?.climbAttached ? (def.hitbox?.height ?? 0.78) : mobH
          if (!this.hasIndoorCeilingAbove(world, ix, spawnYFinal, iz, checkH)) continue
          if (!spawnExtra?.climbAttached && this.collidesAt(world, sx, spawnYFinal, sz, mobHw, mobH)) continue
        }

        if (isPerPlayerStalker && anchor) {
          spawnExtra = { ...(spawnExtra || {}), stalkOwnerId: anchor.id || 'host' }
        }
        const spawned = this.spawnMob(def.id, sx, spawnYFinal, sz, null, spawnExtra)
        if (isPerPlayerStalker && spawned && anchor) {
          const ownerId = anchor.id || 'host'
          spawned.stalkOwnerId = ownerId
          this._stalkerCooldownByPlayer.delete(ownerId)
          stalkEligiblePlayers = stalkEligiblePlayers.filter((p) => (p?.id || 'host') !== ownerId)
        }
        if (isRunWorld && spawned) {
          spawned.isAggro = true
          if (spawned.id === 'faceling') {
            spawned.facelingState = 'attack'
            spawned.engagedPlayer = true
          }
        } else if (spawned && spawned.id === 'partygoer' && biome === 'party') {
          const tableSpot = this.findNearbyPartyTable(world, spawned, 20)
          if (tableSpot && Math.random() < 0.78) {
            spawned.partyTarget = tableSpot
            spawned.partyState = 'party_seek'
            spawned.partyTimer = 14 + Math.random() * 14
          } else {
            const bTarget = this.findNearbyLooseBalloon(spawned, 16)
            if (bTarget && Math.random() < 0.65) {
              spawned.balloonTargetUid = bTarget.uid
              spawned.partyState = 'balloon_seek'
            }
          }
        } else if (spawned && spawned.id === 'faceling' && biome === 'arcade') {
          const arcSpot = this.findNearbyArcadeMachine(world, spawned, 20)
          if (arcSpot) {
            let spotClearOfPlayers = true
            for (let pIdx = 0; pIdx < playersList.length; pIdx++) {
              const op = playersList[pIdx]
              if (distSqXZ(arcSpot.standX, arcSpot.standZ, op.position[0], op.position[2]) < 56.25) {
                spotClearOfPlayers = false
                break
              }
            }
            const fHw = (def.hitbox?.width ?? 0.65) * 0.5
            const fH = def.hitbox?.height ?? 1.85
            if (
              spotClearOfPlayers &&
              Math.random() < 0.72 &&
              !this.collidesAt(world, arcSpot.standX, spawnYFinal, arcSpot.standZ, fHw, fH)
            ) {
              spawned.position[0] = arcSpot.standX
              spawned.position[2] = arcSpot.standZ
              spawned.yaw = arcSpot.faceYaw
              spawned.facelingState = 'arcade_play'
              spawned.arcadeTarget = arcSpot
              spawned.arcadePlayTimer = 26 + Math.random() * 28
              spawned.arcadeBleepTimer = 0.5 + Math.random() * 1.2
            } else {
              spawned.arcadeTarget = arcSpot
              spawned.facelingState = 'arcade_seek'
            }
          }
        }
        if (spawned) {
          if (def.hostile !== false) totalHostileCount++
          currentCount++
          spawnsThisTick++
          spawnedThisDef = true
        }
        if (spawnsThisTick >= maxSpawnsThisTick || currentCount >= maxCap) break
      }
      if (isRunWorld && spawnedThisDef) return
    }
  }

  raycast(origin, dir, maxDist = 3.6) {
    const ox = origin[0]
    const oy = origin[1]
    const oz = origin[2]
    const dx = dir[0]
    const dy = dir[1]
    const dz = dir[2]
    let closest = null
    let bestT = maxDist

    for (let i = 0; i < this.mobs.length; i++) {
      const mob = this.mobs[i]
      if (!mob || mob.isDying) continue
      const scale = mob.isBaby ? 0.58 : 1.0
      const hw = (mob.def.hitbox?.width ?? 0.7) * 0.55 * scale
      const h = (mob.def.hitbox?.height ?? 2.0) * scale
      const mx = mob.position[0]
      const my = mob.position[1]
      const mz = mob.position[2]

      let tMin = -Infinity
      let tMax = Infinity

      if (Math.abs(dx) < 1e-6) {
        if (ox < mx - hw || ox > mx + hw) continue
      } else {
        const inv = 1 / dx
        let t1 = (mx - hw - ox) * inv
        let t2 = (mx + hw - ox) * inv
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
        if (t1 > tMin) tMin = t1
        if (t2 < tMax) tMax = t2
        if (tMin > tMax) continue
      }

      if (Math.abs(dy) < 1e-6) {
        if (oy < my || oy > my + h) continue
      } else {
        const inv = 1 / dy
        let t1 = (my - oy) * inv
        let t2 = (my + h - oy) * inv
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
        if (t1 > tMin) tMin = t1
        if (t2 < tMax) tMax = t2
        if (tMin > tMax) continue
      }

      if (Math.abs(dz) < 1e-6) {
        if (oz < mz - hw || oz > mz + hw) continue
      } else {
        const inv = 1 / dz
        let t1 = (mz - hw - oz) * inv
        let t2 = (mz + hw - oz) * inv
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
        if (t1 > tMin) tMin = t1
        if (t2 < tMax) tMax = t2
        if (tMin > tMax) continue
      }

      if (tMax >= 0 && tMin <= bestT) {
        bestT = Math.max(0, tMin)
        closest = { mob, distance: bestT }
      }
    }

    return closest
  }

  damageMob(mob, amount, knockDir = null, itemEntities = null, audio = null, isMelee = false, attackerType = 'player', attackerMob = null, hitOptions = null) {
    if (!mob || mob.isDying || amount <= 0) return false
    if (mob.id === 'journal') return false
    if (mob.id === 'npc' && mob.isFollower && mob.followerMode !== 'camp' && attackerType === 'player') {
      return false
    }
    if (this._isDamageImmune(mob)) {
      if (attackerType === 'light' || attackerType === 'look') return false
      if (isMelee && mob.meleeCooldown > 0) return false
      if (isMelee) {
        mob.meleeCooldown = mob.def.meleeHurtCooldown ?? 0.18
      }
      mob.hurtTimer = 0.28
      mob.staticBurstDuration = 0.52
      mob.staticBurstTimer = 0.52
      mob.combatTimer = 6.5
      if (mob.def?.hostile !== false && !mob.flashlightFrozen && (isMelee || attackerType === 'player')) {
        if (mob.def?.senseMode === 'stalk_ambush') {
          mob.provokedTimer = Math.max(mob.provokedTimer || 0, 5.5)
          mob.stalkPhase = 'ambush'
          mob.stalkAmbushTimer = Math.max(mob.stalkAmbushTimer || 0, 4.0)
          mob.stalkHidePos = null
          mob.isAggro = true
        } else {
          mob.provokedTimer = Math.max(mob.provokedTimer || 0, 5.0)
          mob.isAggro = true
        }
      }
      if (audio || this.onNetworkSound) {
        const staticKey = mob.def?.sounds?.staticHurt || 'feed_glitch'
        this._play3D(audio, staticKey, mob.position, {
          volume: 0.78,
          pitchMin: 0.88,
          pitchMax: 1.18,
          maxDistance: mob.def?.soundMaxDist ?? 28,
          rolloff: mob.def?.soundRolloff ?? 1.55,
        })
      }
      return false
    }
    if (isMelee && mob.meleeCooldown > 0) return false

    if (isMelee) {
      mob.meleeCooldown = mob.def.meleeHurtCooldown ?? 0.18
    }

    const rawRes = mob.def.damageResistance ?? 0
    const effRes = (mob.id === 'npc' && mob.isFollower) ? Math.min(rawRes, 0.15) : rawRes
    const res = attackerType === 'light' ? 0 : effRes
    const finalDmg = mob.def.popsOnHit ? 1 : Math.max(1, Math.round(amount * (1 - res)))

    if (mob.def.popsOnHit) {
      mob.hp = 0
    } else {
      mob.hp -= finalDmg
    }
    mob.hurtTimer = 0.28
    mob.combatTimer = 6.5
    if (attackerType !== 'light' && attackerType !== 'look' && !mob.def?.popsOnHit) {
      this._spawnDamageParticle(mob, knockDir, hitOptions)
    }
    if (mob.isCuddlingBed) {
      mob.isCuddlingBed = false
      mob.cuddlePos = null
      mob.cuddleBedKey = null
    }

    if (mob.def.hostile !== false) {
      if (mob.def.senseMode === 'gaze_rush') {
        mob.mawAwakened = true
        mob.isAggro = true
        if (isMelee || attackerType === 'player') {
          mob.provokedTimer = Math.max(mob.provokedTimer, 8.0)
        }
      } else if (mob.def.senseMode === 'stalk_ambush') {
        if (isMelee || attackerType === 'player') {
          mob.provokedTimer = Math.max(mob.provokedTimer, 5.5)
          mob.stalkPhase = 'ambush'
          mob.stalkAmbushTimer = Math.max(mob.stalkAmbushTimer, 4.0)
          mob.stalkHidePos = null
          mob.isAggro = true
        } else if (attackerType === 'light') {
          mob.stalkPhase = 'hide'
          mob.stalkAmbushTimer = 0
          mob.stalkHideTimer = Math.max(mob.stalkHideTimer, 2.5)
          mob.isAggro = false
        }
      } else if (mob.def.senseMode === 'spider_ambush') {
        if (hitOptions?.keepFaceGrab && mob.spiderPhase === 'face_grab') {
          mob.provokedTimer = Math.max(mob.provokedTimer, 6.0)
          mob.isFrozen = false
          mob.isAggro = true
        } else if (isMelee || attackerType === 'player') {
          mob.provokedTimer = Math.max(mob.provokedTimer, 6.0)
          mob.spiderPhase = 'stalk'
          mob.faceGrabTargetId = null
          mob.faceGrabHits = 0
          mob.faceGrabDmgTimer = 0
          mob.isFrozen = false
          mob.spiderHidePos = null
          mob.isAggro = true
        } else if (attackerType === 'light') {
          mob.spiderPhase = 'evade'
          mob.faceGrabTargetId = null
          mob.faceGrabHits = 0
          mob.faceGrabDmgTimer = 0
          mob.isFrozen = false
          mob.spiderHideTimer = Math.max(mob.spiderHideTimer || 0, 2.5)
          mob.isAggro = false
        }
      } else {
        mob.isAggro = true
        mob.isSearchingLastKnown = false
        if (isMelee || attackerType === 'player') {
          mob.provokedTimer = Math.max(mob.provokedTimer, 5.0)
        }
        if (mob.def.senseMode === 'sound' || mob.def.searchAtLastKnown) {
          mob.lostSightTimer = Math.max(mob.lostSightTimer || 0, mob.def.loseSightTime ?? 8.5)
          mob.searchSweepCenter = null
          mob.searchSweepPos = null
          mob.alertSearchTimer = 0
        }
      }
    } else if (mob.def.fleeOnHit && (isMelee || attackerType === 'player' || attackerType === 'npc' || attackerType === 'mob')) {
      mob.panicTimer = Math.max(mob.panicTimer || 0, mob.def.panicDuration ?? 4.2)
      const kdx = Array.isArray(knockDir) ? (knockDir[0] || 0) : Math.sin(mob.yaw)
      const kdz = Array.isArray(knockDir) ? (knockDir[2] || 0) : Math.cos(mob.yaw)
      const kl = Math.hypot(kdx, kdz) || 1
      mob.fleeThreatPos = [mob.position[0] - (kdx / kl) * 8, mob.position[1], mob.position[2] - (kdz / kl) * 8]
    }
    if (mob.id === 'faceling' && (isMelee || attackerType === 'player')) {
      if (mob.facelingState === 'arcade_play' || mob.facelingState === 'arcade_seek') {
        this.triggerArcadeAggro(mob, mob.position, mob.hp > 0 ? audio : null, 28)
      } else {
        const wasAttacking = mob.facelingState === 'attack'
        mob.facelingState = 'attack'
        mob.engagedPlayer = true
        mob.isAggro = true
        mob.isFrozen = false
        mob.arcadeTarget = null
        mob.arcadeCooldown = 25.0
        if (!wasAttacking && (audio || this.onNetworkSound) && mob.hp > 0) {
          this._play3D(audio, mob.def.sounds?.aggro || 'faceling_aggro', mob.position, { volume: 0.85, pitchMin: 0.94, pitchMax: 1.05 })
        }
      }
    }

    // NPC provocation vs fatal escalation:
    // Hitting an NPC temporarily turns ONLY that NPC hostile until the player stops fighting.
    // Killing an NPC permanently turns all nearby NPCs hostile.
    if (mob.id === 'npc' && !mob.isFollower && (isMelee || attackerType === 'player')) {
      mob.retaliateTimer = 9.0
      if (mob.hp <= 0) {
        const radSq = 26 * 26
        for (const other of this.mobs) {
          if (!other || other === mob || other.isDying || other.id !== 'npc') continue
          const odx = other.position[0] - mob.position[0]
          const odz = other.position[2] - mob.position[2]
          if (odx * odx + odz * odz <= radSq) {
            const wasCalm = !other.permaHostile && !other.isAggro
            other.permaHostile = true
            other.isAggro = true
            if (wasCalm && (audio || this.onNetworkSound)) {
              this._play3D(audio, 'npc_aggro', other.position, { volume: 0.78, pitchMin: 0.92, pitchMax: 1.06 })
            }
          }
        }
      }
    }

    if (mob.def.groupId) {
      this.provokeGroup(
        mob.def.groupId,
        mob.position,
        mob.def.groupAggroRadius ?? 24,
        mob.def.groupProvokeDuration ?? 35
      )
    }
    if (mob.def.provokesGroup) {
      this.provokeGroup(
        mob.def.provokesGroup,
        mob.position,
        mob.def.provokeRadius ?? 24,
        35
      )
    }

    const prevClimbNormal = (mob.def.canClimb && mob.climbAttached)
      ? [mob.climbNormal[0], mob.climbNormal[1], mob.climbNormal[2]]
      : null
    const useRagdollOnDeath = mob.hp <= 0 && isRagdollEntity(mob.id)

    if (knockDir && !mob.def.noKnockback && !mob.def.stationary && !useRagdollOnDeath) {
      const kbResist = Math.max(0, Math.min(1, Number(mob.def.knockbackResistance) || 0))
      const kbScale = 1 - kbResist
      if (kbScale > 0.001) {
        let kx = Array.isArray(knockDir) ? (Number(knockDir[0]) || 0) : 0
        let kz = Array.isArray(knockDir) ? (Number(knockDir[2]) || 0) : 0
        let kLen = Math.hypot(kx, kz)
        if (kLen < 0.08) {
          if (attackerMob?.position) {
            kx = mob.position[0] - attackerMob.position[0]
            kz = mob.position[2] - attackerMob.position[2]
            kLen = Math.hypot(kx, kz)
          } else if (Array.isArray(hitOptions?.attackerPos)) {
            kx = mob.position[0] - hitOptions.attackerPos[0]
            kz = mob.position[2] - hitOptions.attackerPos[2]
            kLen = Math.hypot(kx, kz)
          }
        }
        if (kLen < 1e-4) {
          kx = -Math.sin(mob.yaw || 0)
          kz = -Math.cos(mob.yaw || 0)
          kLen = Math.hypot(kx, kz) || 1
        }
        kx /= kLen
        kz /= kLen

        const cause = typeof hitOptions?.cause === 'string' ? hitOptions.cause : (isMelee ? 'melee' : 'generic')
        const rawPower = Number.isFinite(hitOptions?.power) ? Math.max(0.25, Math.min(3.0, hitOptions.power)) : 1.0
        const sprintMult = hitOptions?.sprint ? 1.22 : 1.0
        const customScale = Number.isFinite(hitOptions?.knockbackScale) ? Math.max(0, hitOptions.knockbackScale) : 1.0

        let baseHoriz = 6.5
        let baseUp = 4.5
        if (cause === 'bullet') {
          baseHoriz = 4.6 * (0.85 + 0.15 * rawPower)
          baseUp = 3.05 * (0.85 + 0.15 * rawPower)
        } else if (cause === 'arrow') {
          baseHoriz = 5.9 * (0.8 + 0.2 * rawPower)
          baseUp = 4.05 * (0.85 + 0.15 * rawPower)
        } else if (cause === 'explosion') {
          const dirMag = Array.isArray(knockDir)
            ? Math.max(0.45, Math.min(1.6, Math.hypot(Number(knockDir[0]) || 0, Number(knockDir[2]) || 0)))
            : 1.0
          baseHoriz = 6.6 * Math.max(0.75, Math.min(1.85, (0.55 + rawPower * 0.48) * (0.7 + 0.3 * dirMag)))
          baseUp = 4.5 * Math.max(0.85, Math.min(1.65, 0.65 + rawPower * 0.38))
        } else {
          baseHoriz = 6.5 * (0.82 + 0.18 * rawPower) * sprintMult
          baseUp = 4.5 * (0.88 + 0.12 * rawPower) * (hitOptions?.sprint ? 1.05 : 1.0)
        }

        const horizImpulse = baseHoriz * customScale * kbScale
        const upImpulse = baseUp * customScale * kbScale * Math.max(0, 1 - kbResist * 0.35)

        const curVx = mob.velocity[0]
        const curVz = mob.velocity[2]
        const vPara = curVx * kx + curVz * kz
        const vPerpX = curVx - vPara * kx
        const vPerpZ = curVz - vPara * kz
        const perpKeep = 1 - 0.7 * kbScale
        const approachKeep = Math.pow(1 - kbScale, 1.35)
        const nextPara = vPara < 0
          ? vPara * approachKeep + horizImpulse
          : Math.min(Math.max(horizImpulse, vPara), vPara * (0.25 + 0.55 * (1 - kbScale)) + horizImpulse)

        mob.velocity[0] = vPerpX * perpKeep + kx * nextPara
        mob.velocity[2] = vPerpZ * perpKeep + kz * nextPara

        if (!mob.def.floating) {
          if (prevClimbNormal && prevClimbNormal[1] < -0.5) {
            mob.velocity[1] = Math.min(mob.velocity[1], -0.6)
          } else if (upImpulse >= 0.9) {
            mob.velocity[1] = Math.max(mob.velocity[1], upImpulse)
          }
          if (upImpulse >= 0.9 || !mob.onGround) {
            mob.onGround = false
          }
        }

        const kbDuration = cause === 'bullet'
          ? 0.25
          : (cause === 'explosion' ? Math.min(0.52, 0.32 + rawPower * 0.10) : (hitOptions?.sprint ? 0.40 : 0.35))
        mob.knockbackTimer = Math.max(mob.knockbackTimer || 0, kbDuration * Math.max(0.32, kbScale))
      }

      if (mob.def.canClimb && !hitOptions?.keepFaceGrab) {
        if (mob.climbAttached) {
          mob.climbAttached = false
          mob.climbCooldown = 0.42
          mob.climbNormal[0] = 0
          mob.climbNormal[1] = 1
          mob.climbNormal[2] = 0
        }
        mob.isLungePrep = false
        if (mob.lungeAirTimer > 0 && kbScale >= 0.4) {
          mob.lungeAirTimer = 0
          mob.lungeWillGrab = false
          if (mob.spiderPhase === 'lunge') mob.spiderPhase = 'stalk'
        }
      }
    } else if (
      !mob.def.noKnockback &&
      !useRagdollOnDeath &&
      !hitOptions?.keepFaceGrab &&
      mob.def.canClimb &&
      mob.climbAttached &&
      prevClimbNormal &&
      prevClimbNormal[1] < 0.5 &&
      attackerType !== 'light' &&
      attackerType !== 'look'
    ) {
      mob.climbAttached = false
      mob.climbCooldown = 0.42
      mob.climbNormal[0] = 0
      mob.climbNormal[1] = 1
      mob.climbNormal[2] = 0
      mob.onGround = false
      if (prevClimbNormal[1] < -0.5) mob.velocity[1] = Math.min(mob.velocity[1], -0.6)
      mob.isLungePrep = false
      mob.lungeAirTimer = 0
    }

    if (mob.hp <= 0) {
      mob.hp = 0
      mob.isDying = true
      mob.deathTimer = 0
      mob.deathSmokeSpawned = false
      mob.attackAnimTimer = 0
      mob.landAnimTimer = 0
      mob.isAggro = false
      mob.isFrozen = false
      mob.isStalking = false
      mob.isLungePrep = false
      mob.lungePrepTimer = 0
      mob.lungeAirTimer = 0
      mob.faceGrabTargetId = null
      mob.faceGrabHits = 0
      mob.faceGrabDmgTimer = 0
      mob.faceGrabHitAnimTimer = 0
      mob.climbAttached = false
      mob.climbCooldown = 99
      mob.climbNormal[0] = 0
      mob.climbNormal[1] = 1
      mob.climbNormal[2] = 0
      mob.groundSpeed = 0
      if (mob.id === 'partygoer') {
        this.releaseCarriedBalloon(mob, 0)
        mob.partyState = 'idle'
        mob.partyTarget = null
        mob.balloonTargetUid = 0
      } else if (mob.id === 'balloon' && mob.carriedByUid > 0) {
        const holderUid = mob.carriedByUid
        mob.carriedByUid = 0
        for (let i = 0; i < this.mobs.length; i++) {
          const hMob = this.mobs[i]
          if (hMob && hMob.uid === holderUid) {
            hMob.carryingBalloonUid = 0
            hMob.netCarryingBalloon = false
            hMob.balloonCooldown = Math.max(hMob.balloonCooldown || 0, 5.0)
            break
          }
        }
      }

      if (useRagdollOnDeath) {
        const resolvedCause = hitOptions?.cause
          ? normalizeDamageCause(hitOptions.cause)
          : (attackerType === 'light' || attackerType === 'look' ? 'collapse' : 'melee')
        const ragSeed = (
          ((mob.uid || 1) * 7919) ^
          (Math.floor((mob.position[0] || 0) * 31) * 131) ^
          (Math.floor((mob.position[2] || 0) * 31) * 977) ^
          ((Date.now() & 0xffff) || 1)
        ) >>> 0 || 1
        const rag = createRagdollState(mob.id, {
          cause: resolvedCause,
          seed: ragSeed,
          yaw: mob.yaw,
          dir: knockDir,
          power: hitOptions?.power,
          climbNormal: prevClimbNormal,
        })
        mob.ragdoll = rag
        if (rag) {
          mob.velocity[0] = rag.launchVel[0]
          mob.velocity[1] = rag.launchVel[1]
          mob.velocity[2] = rag.launchVel[2]
          mob.onGround = false
          mob.deathDuration = getRagdollDuration(mob.id, rag.cause)
        } else {
          mob.deathDuration = 0.9
        }
      } else {
        mob.ragdoll = null
        const assets = this.getEntityAssets(mob.def)
        const deathAnim = this._getDeathAnim(assets, mob.id, mob.def.animations || null, mob.def)
        mob.deathDuration = Math.max(0.18, deathAnim?.length ?? 0.78)
        updateAnimationController(mob.animCtrl, 'death', 0.001, 0, mob.def.speed ?? 3.4)
      }
      if (mob.molangCtx) {
        mob.molangCtx.animTime = mob.animCtrl?.stateTime ?? 0
        mob.molangCtx.isMoving = 0
        mob.molangCtx.groundSpeed = 0
        mob.molangCtx.movementSpeed = 0
        mob.molangCtx.isFrozen = 0
        mob.molangCtx.isAggro = 0
        mob.molangCtx.hurtTime = mob.hurtTimer
      }

      if (!mob.def.silent && (audio || this.onNetworkSound)) {
        const key = mob.def.sounds?.death || 'entity_death'
        const dMax = mob.def.soundAggroDist ?? mob.def.soundMaxDist ?? 28
        const dRoll = mob.def.soundRolloff ?? 1.55
        this._play3D(audio, key, mob.position, {
          volume: mob.def.senseMode === 'gaze_rush' ? 1.12 : 0.85,
          pitchMin: 0.92,
          pitchMax: 1.04,
          maxDistance: dMax,
          rolloff: dRoll,
        })
      }
      this.dropLoot(mob, itemEntities, attackerType, attackerMob)
      if (mob.id === 'npc' && mob.isFollower && typeof this.onFollowerDeath === 'function') {
        this.onFollowerDeath(mob)
      }
      return true
    }

    if (!mob.def.silent && (audio || this.onNetworkSound)) {
      const key = mob.def.sounds?.hurt || 'entity_hurt'
      const hMax = mob.def.soundMaxDist ?? 28
      const hRoll = mob.def.soundRolloff ?? 1.55
      this._play3D(audio, key, mob.position, {
        volume: mob.def.senseMode === 'gaze_rush' ? 0.95 : 0.75,
        pitchMin: 0.92,
        pitchMax: 1.08,
        maxDistance: hMax,
        rolloff: hRoll,
      })
    }
    return false
  }

  dropLoot(mob, itemEntities, attackerType = 'player', attackerMob = null) {
    const [mx, my, mz] = mob.position

    if (itemEntities && Array.isArray(mob.storedItems)) {
      for (const stack of mob.storedItems) {
        const item = stack?.item || (stack?.id ? Registry.getItem(stack.id) : null)
        const count = stack?.count ?? 0
        if (!item || count <= 0) continue
        const extra = {}
        if (typeof stack?.charge === 'number') extra.charge = stack.charge
        if (typeof stack?.ammo === 'number' && Number.isFinite(stack.ammo)) extra.ammo = Math.max(0, Math.floor(stack.ammo))
        if (Array.isArray(stack?.contents)) extra.contents = stack.contents
        if (typeof stack?.noteId === 'number' && Number.isFinite(stack.noteId)) extra.noteId = stack.noteId
        if (stack?.persistent) extra.persistent = true
        itemEntities.spawn(
          item,
          count,
          [mx, my + 0.5, mz],
          [(Math.random() - 0.5) * 3.2, 3.2, (Math.random() - 0.5) * 3.2],
          0.2,
          Object.keys(extra).length > 0 ? extra : null
        )
      }
    }

    // Ensure killing an undelivered mailman never destroys paid Supply Shop items
    if (itemEntities && mob.id === 'mailman' && !mob.deliveryDone && Array.isArray(mob.deliveryItems)) {
      for (const entry of mob.deliveryItems) {
        const dItem = entry?.id ? Registry.getItem(entry.id) : null
        const dCount = entry?.count ?? 0
        if (!dItem || dCount <= 0) continue
        const dExtra = entry.extra || (typeof dItem.maxCharge === 'number' ? { charge: dItem.maxCharge, active: false } : null)
        itemEntities.spawn(
          dItem,
          dCount,
          [mx, my + 0.65, mz],
          [(Math.random() - 0.5) * 3.0, 3.2, (Math.random() - 0.5) * 3.0],
          0.2,
          dExtra
        )
      }
      mob.deliveryDone = true
      mob.deliveryItems = null
    }

    if (itemEntities && mob.id === 'npc') {
      const dropCompanionStack = (stack) => {
        const item = stack?.item || (stack?.id ? Registry.getItem(stack.id) : null)
        const count = stack?.count ?? 0
        if (!item || count <= 0) return
        const extra = {}
        if (typeof stack?.charge === 'number') extra.charge = stack.charge
        if (typeof stack?.ammo === 'number' && Number.isFinite(stack.ammo)) extra.ammo = stack.ammo
        if (Array.isArray(stack?.contents)) extra.contents = stack.contents
        if (typeof stack?.noteId === 'number' && Number.isFinite(stack.noteId)) extra.noteId = stack.noteId
        if (stack?.persistent) extra.persistent = true
        itemEntities.spawn(
          item,
          count,
          [mx, my + 0.55, mz],
          [(Math.random() - 0.5) * 3.2, 3.2, (Math.random() - 0.5) * 3.2],
          0.2,
          Object.keys(extra).length > 0 ? extra : null
        )
      }
      if (mob.equippedWeapon) dropCompanionStack(mob.equippedWeapon)
      if (Array.isArray(mob.followerBag)) {
        for (const s of mob.followerBag) {
          if (s) dropCompanionStack(s)
        }
      }
    }

    // Delete all loot drops from mobs killed by NPCs/followers
    if (attackerType === 'npc') return

    if (!Array.isArray(mob.def.lootTable) || !itemEntities) return

    for (const entry of mob.def.lootTable) {
      if (mob.id === 'partygoer' && entry.itemId === 'party_hat' && !mob.hasPartyHat) continue
      const chance = entry.chance ?? 1.0
      if (Math.random() > chance) continue
      const item = Registry.getItem(entry.itemId)
      if (!item) continue
      const min = entry.min ?? 1
      const max = entry.max ?? min
      const count = min + Math.floor(Math.random() * (max - min + 1))
      if (count <= 0) continue

      itemEntities.spawn(
        item,
        count,
        [mx, my + 0.8, mz],
        [(Math.random() - 0.5) * 3.0, 3.6, (Math.random() - 0.5) * 3.0],
        0.3
      )
    }
  }

  deliverMailmanItems(mob, world, targetPlayer, inventory, itemEntities, audio, particles, onMailmanDeliver, forced = false) {
    if (!mob || mob.deliveryDone || !targetPlayer) return
    const targetPos = targetPlayer.position
    const [px, py, pz] = targetPos
    const dxToP = px - mob.position[0]
    const dzToP = pz - mob.position[2]
    const dist = Math.hypot(dxToP, dzToP)
    const isLocalTarget = targetPlayer.isLocal !== false && Boolean(inventory)

    if (forced) {
      // Teleport courier close to player if far away so the hand-off is visible and drops stay in range
      if (dist > 3.5) {
        if (particles) {
          particles.spawnEffect('smoke_puff', [mob.position[0], mob.position[1] + 0.6, mob.position[2]])
        }
        const closePos = this.findReachableSpawnNearPlayer(world, px, py, pz, 'mailman', {
          minDist: 1.0,
          idealDist: 2.0,
          maxDist: 3.5,
          maxNodes: 200,
        })
        mob.position[0] = closePos[0]
        mob.position[1] = closePos[1]
        mob.position[2] = closePos[2]
        mob.velocity[0] = 0
        mob.velocity[1] = 0
        mob.velocity[2] = 0
        if (particles) {
          particles.spawnEffect('smoke_puff', [mob.position[0], mob.position[1] + 0.6, mob.position[2]])
        }
      }
    }

    let remoteDirectItems = null
    if (Array.isArray(mob.deliveryItems)) {
      const curDx = px - mob.position[0]
      const curDz = pz - mob.position[2]
      const curDist = Math.hypot(curDx, curDz)
      const inv = 1 / (curDist || 1)

      for (let di = 0; di < mob.deliveryItems.length; di++) {
        const entry = mob.deliveryItems[di]
        const dItem = entry?.id ? Registry.getItem(entry.id) : null
        const dCount = entry?.count ?? 0
        if (!dItem || dCount <= 0) continue
        const dExtra = entry.extra || (typeof dItem.maxCharge === 'number' ? { charge: dItem.maxCharge, active: false } : null)

        let rem = dCount
        if (forced) {
          if (isLocalTarget) {
            const added = inventory.addItemStack(dItem, rem, dExtra)
            rem -= added
          } else {
            if (!remoteDirectItems) remoteDirectItems = []
            remoteDirectItems.push({ id: dItem.id, count: rem, extra: dExtra })
            rem = 0
          }
        }
        if (rem > 0 && itemEntities) {
          const spawnPos = forced
            ? [px, py + 0.85, pz]
            : [mob.position[0], mob.position[1] + 1.15, mob.position[2]]
          const spawnVel = forced
            ? [(Math.random() - 0.5) * 0.8, 1.4, (Math.random() - 0.5) * 0.8]
            : [
                curDx * inv * 3.1 + (Math.random() - 0.5) * 0.9,
                2.8 + Math.random() * 0.6,
                curDz * inv * 3.1 + (Math.random() - 0.5) * 0.9,
              ]
          itemEntities.spawn(dItem, rem, spawnPos, spawnVel, forced ? 0.05 : 0.3, dExtra)
        }
      }
    }

    if (audio || this.onNetworkSound) {
      this._play3D(audio, 'npc_gift', mob.position, { volume: 0.78, pitchMin: 0.96, pitchMax: 1.05 })
    }
    mob.deliveryDone = true
    mob.deliveryItems = null
    mob.leaveTimer = 10.0
    mob.bfsTarget = null
    mob.bfsTimer = 0
    mob.bfsForceTimer = 0
    if (typeof onMailmanDeliver === 'function') {
      onMailmanDeliver(mob, {
        forced,
        targetPlayerId: targetPlayer.id || mob.targetPlayerId || 'host',
        directItems: remoteDirectItems,
      })
    }
  }

  _decayMobTimers(m, dt) {
    if (m.hurtTimer > 0) m.hurtTimer = m.hurtTimer > dt ? m.hurtTimer - dt : 0
    if (m.knockbackTimer > 0) m.knockbackTimer = m.knockbackTimer > dt ? m.knockbackTimer - dt : 0
    if (m.staticBurstTimer > 0) m.staticBurstTimer = m.staticBurstTimer > dt ? m.staticBurstTimer - dt : 0
    if (m.flashlightGlitchSoundTimer > 0) m.flashlightGlitchSoundTimer = m.flashlightGlitchSoundTimer > dt ? m.flashlightGlitchSoundTimer - dt : 0
    if (m.meleeCooldown > 0) m.meleeCooldown = m.meleeCooldown > dt ? m.meleeCooldown - dt : 0
    if (m.attackCooldown > 0) m.attackCooldown = m.attackCooldown > dt ? m.attackCooldown - dt : 0
    if (m.attackAnimTimer > 0) m.attackAnimTimer = m.attackAnimTimer > dt ? m.attackAnimTimer - dt : 0
    if (m.jumpCooldown > 0) m.jumpCooldown = m.jumpCooldown > dt ? m.jumpCooldown - dt : 0
    if (m.landAnimTimer > 0) m.landAnimTimer = m.landAnimTimer > dt ? m.landAnimTimer - dt : 0
    if (m.burnSoundTimer > 0) m.burnSoundTimer = m.burnSoundTimer > dt ? m.burnSoundTimer - dt : 0
    if (m.provokedTimer > 0) m.provokedTimer = m.provokedTimer > dt ? m.provokedTimer - dt : 0
    if (m.bfsForceTimer > 0) m.bfsForceTimer = m.bfsForceTimer > dt ? m.bfsForceTimer - dt : 0
    if (m.fleeTimer > 0) m.fleeTimer = m.fleeTimer > dt ? m.fleeTimer - dt : 0
    if (m.panicTimer > 0) m.panicTimer = m.panicTimer > dt ? m.panicTimer - dt : 0
    if (m.creeperFuseSoundTimer > 0) m.creeperFuseSoundTimer = m.creeperFuseSoundTimer > dt ? m.creeperFuseSoundTimer - dt : 0
    if (m.campfireFleeTimer > 0) m.campfireFleeTimer = m.campfireFleeTimer > dt ? m.campfireFleeTimer - dt : 0
    if (m.fleeTargetTimer > 0) m.fleeTargetTimer = m.fleeTargetTimer > dt ? m.fleeTargetTimer - dt : 0
    if (m.socialCooldown > 0) m.socialCooldown = m.socialCooldown > dt ? m.socialCooldown - dt : 0
    if (m.forageCooldown > 0) m.forageCooldown = m.forageCooldown > dt ? m.forageCooldown - dt : 0
    if (m.combatTimer > 0) m.combatTimer = m.combatTimer > dt ? m.combatTimer - dt : 0
    if (m.npcTaskTimer > 0) m.npcTaskTimer = m.npcTaskTimer > dt ? m.npcTaskTimer - dt : 0
    if (m.retreatEatCooldown > 0) m.retreatEatCooldown = m.retreatEatCooldown > dt ? m.retreatEatCooldown - dt : 0
    if (m.walkAwayTimer > 0) m.walkAwayTimer = m.walkAwayTimer > dt ? m.walkAwayTimer - dt : 0
    if (m.followCooldown > 0) m.followCooldown = m.followCooldown > dt ? m.followCooldown - dt : 0
    if (m.arcadeCooldown > 0) m.arcadeCooldown = m.arcadeCooldown > dt ? m.arcadeCooldown - dt : 0
    if (m.partyCooldown > 0) m.partyCooldown = m.partyCooldown > dt ? m.partyCooldown - dt : 0
    if (m.balloonCooldown > 0) m.balloonCooldown = m.balloonCooldown > dt ? m.balloonCooldown - dt : 0
    if (m.patrolTimer > 0) m.patrolTimer = m.patrolTimer > dt ? m.patrolTimer - dt : 0
    if (m.patrolPauseTimer > 0) m.patrolPauseTimer = m.patrolPauseTimer > dt ? m.patrolPauseTimer - dt : 0
    if (m.lostSightTimer > 0) m.lostSightTimer = m.lostSightTimer > dt ? m.lostSightTimer - dt : 0
    if (m.alertSearchTimer > 0) m.alertSearchTimer = m.alertSearchTimer > dt ? m.alertSearchTimer - dt : 0
    if (m.searchSweepTimer > 0) m.searchSweepTimer = m.searchSweepTimer > dt ? m.searchSweepTimer - dt : 0
    if (m.elevatedUnreachableTimer > 0) m.elevatedUnreachableTimer = m.elevatedUnreachableTimer > dt ? m.elevatedUnreachableTimer - dt : 0
    if (m.elevatedSearchTimer > 0) m.elevatedSearchTimer = m.elevatedSearchTimer > dt ? m.elevatedSearchTimer - dt : 0
    if (m.stalkHideTimer > 0) m.stalkHideTimer = m.stalkHideTimer > dt ? m.stalkHideTimer - dt : 0
    if (m.stalkHideTeleportCooldown > 0) m.stalkHideTeleportCooldown = m.stalkHideTeleportCooldown > dt ? m.stalkHideTeleportCooldown - dt : 0
    if (m.stalkCornerTimer > 0) m.stalkCornerTimer = m.stalkCornerTimer > dt ? m.stalkCornerTimer - dt : 0
    if (m.stalkSnapCooldown > 0) m.stalkSnapCooldown = m.stalkSnapCooldown > dt ? m.stalkSnapCooldown - dt : 0
    if (m.stalkPeekHoldTimer > 0) m.stalkPeekHoldTimer = m.stalkPeekHoldTimer > dt ? m.stalkPeekHoldTimer - dt : 0
    if (m.stalkAmbushCooldown > 0) m.stalkAmbushCooldown = m.stalkAmbushCooldown > dt ? m.stalkAmbushCooldown - dt : 0
    if (m.stalkAmbushTimer > 0) m.stalkAmbushTimer = m.stalkAmbushTimer > dt ? m.stalkAmbushTimer - dt : 0
    if (m.stalkJumpscareCooldown > 0) m.stalkJumpscareCooldown = m.stalkJumpscareCooldown > dt ? m.stalkJumpscareCooldown - dt : 0
    if (m.stalkPeekSoundCooldown > 0) m.stalkPeekSoundCooldown = m.stalkPeekSoundCooldown > dt ? m.stalkPeekSoundCooldown - dt : 0
    if (m._dinerTeleportCooldown > 0) m._dinerTeleportCooldown = m._dinerTeleportCooldown > dt ? m._dinerTeleportCooldown - dt : 0
    if (m._dinerCreakCooldown > 0) m._dinerCreakCooldown = m._dinerCreakCooldown > dt ? m._dinerCreakCooldown - dt : 0
    if (m.lungeCooldown > 0) m.lungeCooldown = m.lungeCooldown > dt ? m.lungeCooldown - dt : 0
    if (m.lungeAirTimer > 0) m.lungeAirTimer = m.lungeAirTimer > dt ? m.lungeAirTimer - dt : 0
    if (m.climbCooldown > 0) m.climbCooldown = m.climbCooldown > dt ? m.climbCooldown - dt : 0
    if (m.faceGrabHitAnimTimer > 0) m.faceGrabHitAnimTimer = m.faceGrabHitAnimTimer > dt ? m.faceGrabHitAnimTimer - dt : 0
    if (m.spiderHideTimer > 0) m.spiderHideTimer = m.spiderHideTimer > dt ? m.spiderHideTimer - dt : 0
    if (m.spiderHideCooldown > 0) m.spiderHideCooldown = m.spiderHideCooldown > dt ? m.spiderHideCooldown - dt : 0
    if (m.spiderClimbBiasTimer > 0) m.spiderClimbBiasTimer = m.spiderClimbBiasTimer > dt ? m.spiderClimbBiasTimer - dt : 0
    if (m.investigateTimer > 0) {
      m.investigateTimer = m.investigateTimer > dt ? m.investigateTimer - dt : 0
      if (m.investigateTimer <= 0) {
        m.investigatePos = null
        m.investigateUrgent = false
      }
    }
  }

  _updateVhsActor(m, dt, world, elapsedTime, def) {
      if (m.hurtTimer > 0) m.hurtTimer = Math.max(0, m.hurtTimer - dt)
      if (m.attackAnimTimer > 0) m.attackAnimTimer = Math.max(0, m.attackAnimTimer - dt)
      if (m.landAnimTimer > 0) m.landAnimTimer = Math.max(0, m.landAnimTimer - dt)
      if (m.gunShootAnimTimer > 0) m.gunShootAnimTimer = Math.max(0, m.gunShootAnimTimer - dt)
      if (m.gunReloadTimer > 0) m.gunReloadTimer = Math.max(0, m.gunReloadTimer - dt)
      if (m.staticBurstTimer > 0) m.staticBurstTimer = Math.max(0, m.staticBurstTimer - dt)
      if (!m.isFrozen) m.animTime += dt
      m.lightTimer = (m.lightTimer ?? 0) - dt
      if (m.lightTimer <= 0) {
        if (!m.lightColor) m.lightColor = [0, 0, 0]
        m.lightLevel = this.evaluateLightInto(world, m.position[0], m.position[1], m.position[2], elapsedTime, m.lightColor)
        m.skyLight = evaluateWorldSkyLightAt(world, m.position[0], m.position[1], m.position[2])
        m.lightTimer = 0.08
      }
      const spd = m.isFrozen ? 0 : Math.max(0, Number(m.vhsMoveSpeed) || Math.hypot(m.velocity[0] || 0, m.velocity[2] || 0))
      m.groundSpeed = spd
      m.walkDistance = (m.walkDistance || 0) + spd * dt
      m.onGround = m.vhsOnGround !== undefined ? Boolean(m.vhsOnGround) : true
      const assets = this.getEntityAssets(def)
      const animNames = def.animations || null
      let targetAnimState = m.vhsAnimState || (m.isFrozen ? 'frozen' : (spd > 0.28 ? (spd > (def.speed ?? 3.4) * 1.15 ? 'run' : 'walk') : 'idle'))
      if (targetAnimState === 'chase' && !this._getExactStateAnim(assets, m.id, animNames, 'chase', def)) {
        targetAnimState = 'run'
      }
      const atkDur = Math.max(0.18, m.attackAnimDuration || 0.38)
      const atkTargetBlend = m.attackAnimTimer > 0 ? Math.min(1, m.attackAnimTimer / 0.08, Math.max(0.01, (atkDur - m.attackAnimTimer) / 0.05)) : 0
      m._atkBlend = (m._atkBlend || 0) + (atkTargetBlend - (m._atkBlend || 0)) * (1 - Math.exp(-24 * dt))
      const landTargetBlend = m.landAnimTimer > 0 ? Math.min(1, m.landAnimTimer / 0.12) : 0
      m._landBlend = (m._landBlend || 0) + (landTargetBlend - (m._landBlend || 0)) * (1 - Math.exp(-18 * dt))
      if (m.id === 'npc') {
        const heldId = m.equippedWeapon?.item?.id || m.equippedWeapon?.id || m.netWeaponId || null
        const heldDef = heldId ? Registry.getItem(heldId) : null
        const holdSpec = heldDef ? Registry.getThirdPersonHoldSpec(heldDef) : null
        const isGun = Boolean(heldDef && heldDef.toolType === 'gun')
        const isBlade = Boolean(heldDef && heldDef.toolType === 'sword')
        const isReload = Boolean(heldDef && isGun && (m.gunReloadTimer > 0 || m.netGunReloading))
        const overlayK = 1 - Math.exp(-14 * dt)
        const targetHold = heldDef && !m.isDying && targetAnimState !== 'swim' ? (isGun ? 1.0 : isBlade ? 0.90 : (holdSpec?.holdWeight ?? 0.72)) : 0
        const targetReload = isReload ? 1.0 : 0
        const targetShoot = heldDef && isGun && !isReload && m.gunShootAnimTimer > 0 ? 1.0 : 0
        m._holdBlend = (m._holdBlend || 0) + (targetHold - (m._holdBlend || 0)) * overlayK
        m._reloadBlend = (m._reloadBlend || 0) + (targetReload - (m._reloadBlend || 0)) * (1 - Math.exp(-18 * dt))
        m._shootBlend = (m._shootBlend || 0) + (targetShoot - (m._shootBlend || 0)) * (1 - Math.exp(-24 * dt))
      }
      if (m.animCtrl) {
        updateAnimationController(m.animCtrl, targetAnimState, dt, spd, def.speed ?? 3.4)
      }
      const ctx = m.molangCtx
      if (ctx) {
        if (!m.isFrozen) ctx.lifeTime += dt
        ctx.animTime = m.animCtrl?.stateTime ?? m.animTime
        ctx.movementSpeed = spd
        ctx.groundSpeed = spd
        ctx.modifiedMoveSpeed = Math.min(2.0, spd / Math.max(1.2, def.speed ?? 3.4))
        ctx.walkDistance = m.walkDistance
        ctx.verticalSpeed = m.velocity[1] || 0
        ctx.isOnGround = m.onGround ? 1 : 0
        ctx.isMoving = spd > 0.28 ? 1 : 0
        ctx.isInWater = m.inWater ? 1 : 0
        ctx.isFrozen = (m.isFrozen || targetAnimState === 'frozen') ? 1 : 0
        ctx.isAggro = m.isAggro ? 1 : 0
        ctx.hurtTime = m.hurtTimer || 0
        ctx.yawSpeed = m.yawSpeed || 0
        ctx.aimPitch = Number(m.aimPitch) || 0
      }
      this._syncMobSpatialCell(m)
  }

  _updateDyingMob(m, i, dt, world, elapsedTime, particles, def, hw, h) {
      if (m.hurtTimer > 0) m.hurtTimer = Math.max(0, m.hurtTimer - dt)
      m.attackAnimTimer = 0
      m.landAnimTimer = 0
      m.deathTimer = (m.deathTimer || 0) + dt
      m.animTime += dt
      m.groundSpeed = 0

      m.lightTimer = (m.lightTimer ?? 0) - dt
      if (m.lightTimer <= 0) {
        if (!m.lightColor) m.lightColor = [0, 0, 0]
        m.lightLevel = this.evaluateLightInto(world, m.position[0], m.position[1], m.position[2], elapsedTime, m.lightColor)
        m.skyLight = evaluateWorldSkyLightAt(world, m.position[0], m.position[1], m.position[2])
        m.lightTimer = 0.16
      }

      const dcx = Math.floor(m.position[0]) >> 4
      const dcz = Math.floor(m.position[2]) >> 4
      const rag = m.ragdoll
      if (rag) {
        if (world.getChunk(dcx, dcz)) {
          const dragRate = m.onGround ? rag.dragGround : rag.dragAir
          const drag = Math.exp(-dragRate * dt)
          m.velocity[0] *= drag
          m.velocity[2] *= drag
          m.velocity[1] -= 26.0 * dt

          const prevVy = m.velocity[1]
          const wasOnGround = m.onGround
          const prevYPos = m.position[1]
          const nextY = prevYPos + m.velocity[1] * dt
          if (!this.collidesAt(world, m.position[0], nextY, m.position[2], hw, h)) {
            m.position[1] = nextY
            m.onGround = false
          } else {
            if (prevVy < 0) {
              const top = this.groundHeightAt(world, m.position[0], nextY, m.position[2], hw, h, Math.max(prevYPos, nextY) + 0.55)
              if (top > -Infinity && !this.collidesAt(world, m.position[0], top, m.position[2], hw, h)) {
                m.position[1] = top
              } else if (!this.collidesAt(world, m.position[0], prevYPos, m.position[2], hw, h)) {
                m.position[1] = prevYPos
              }
              if (!wasOnGround && prevVy < -2.4) {
                const imp = Math.min(2.2, Math.abs(prevVy) / 6.5)
                injectRagdollImpactImpulse(rag, imp, m.deathTimer + rag.impactBounces)
                rag.impactBounces += 1
                if (Math.abs(prevVy) > 4.2 && rag.floorBounce > 0.05 && rag.impactBounces <= 2) {
                  m.velocity[1] = -prevVy * rag.floorBounce
                  m.onGround = false
                } else {
                  m.velocity[1] = 0
                  m.onGround = true
                }
              } else {
                m.velocity[1] = 0
                m.onGround = true
              }
            } else {
              m.velocity[1] = 0
            }
          }

          const nextX = m.position[0] + m.velocity[0] * dt
          if (!this.collidesAt(world, nextX, m.position[1], m.position[2], hw, h)) {
            m.position[0] = nextX
          } else {
            if (Math.abs(m.velocity[0]) > 2.2) {
              m.velocity[0] = -m.velocity[0] * rag.wallBounce
              injectRagdollImpactImpulse(rag, Math.min(1.6, Math.abs(m.velocity[0]) / 4.5), m.deathTimer + 1.7)
            } else {
              m.velocity[0] = 0
            }
          }

          const nextZ = m.position[2] + m.velocity[2] * dt
          if (!this.collidesAt(world, m.position[0], m.position[1], nextZ, hw, h)) {
            m.position[2] = nextZ
          } else {
            if (Math.abs(m.velocity[2]) > 2.2) {
              m.velocity[2] = -m.velocity[2] * rag.wallBounce
              injectRagdollImpactImpulse(rag, Math.min(1.6, Math.abs(m.velocity[2]) / 4.5), m.deathTimer + 3.1)
            } else {
              m.velocity[2] = 0
            }
          }

          let airClearance = 0
          if (!m.onGround) {
            const groundTop = this.groundHeightAt(world, m.position[0], m.position[1], m.position[2], hw, h, m.position[1] + 0.5)
            airClearance = groundTop > -Infinity ? Math.max(0, m.position[1] - groundTop) : 1.0
          }
          stepRagdollState(rag, dt, { onGround: m.onGround, velocity: m.velocity, airClearance })
        } else {
          stepRagdollState(rag, dt, { onGround: m.onGround, velocity: m.velocity, airClearance: m.onGround ? 0 : 0.8 })
        }

        if (Math.abs(m.position[1] - m.renderY) > 0.8) {
          m.renderY = m.position[1]
        } else {
          m.renderY += (m.position[1] - m.renderY) * (1 - Math.exp(-26 * dt))
        }
      } else {
        if (!def.stationary && world.getChunk(dcx, dcz)) {
          const drag = Math.exp(-7.5 * dt)
          m.velocity[0] *= drag
          m.velocity[2] *= drag
          if (def.floating && !def.popsOnHit) {
            m.velocity[1] = Math.max(-14, m.velocity[1] - 18.0 * dt)
          } else if (def.popsOnHit) {
            m.velocity[1] *= drag
          } else {
            m.velocity[1] -= 26.0 * dt
          }

          if (!def.popsOnHit) {
            const prevYPos = m.position[1]
            const nextY = prevYPos + m.velocity[1] * dt
            if (!this.collidesAt(world, m.position[0], nextY, m.position[2], hw, h)) {
              m.position[1] = nextY
              m.onGround = false
            } else {
              if (m.velocity[1] < 0) {
                const top = this.groundHeightAt(world, m.position[0], nextY, m.position[2], hw, h, Math.max(prevYPos, nextY) + 0.55)
                if (top > -Infinity && !this.collidesAt(world, m.position[0], top, m.position[2], hw, h)) {
                  m.position[1] = top
                } else if (!this.collidesAt(world, m.position[0], prevYPos, m.position[2], hw, h)) {
                  m.position[1] = prevYPos
                }
                m.onGround = true
              }
              m.velocity[1] = 0
            }
          }

          const nextX = m.position[0] + m.velocity[0] * dt
          if (!this.collidesAt(world, nextX, m.position[1], m.position[2], hw, h)) {
            m.position[0] = nextX
          } else {
            m.velocity[0] = 0
          }

          const nextZ = m.position[2] + m.velocity[2] * dt
          if (!this.collidesAt(world, m.position[0], m.position[1], nextZ, hw, h)) {
            m.position[2] = nextZ
          } else {
            m.velocity[2] = 0
          }
        }

        if (def.canClimb) {
          const normAlpha = 1 - Math.exp(-22 * dt)
          const tgtFx = Math.sin(m.yaw)
          const tgtFz = Math.cos(m.yaw)
          rotateUnitVecToward(
            m.renderNormal,
            0, 1, 0,
            normAlpha,
            m.renderForward[0] || tgtFx, m.renderForward[1] || 0, m.renderForward[2] || tgtFz
          )
          rotateUnitVecToward(m.renderForward, tgtFx, 0, tgtFz, normAlpha, 0, 1, 0)
        }

        if (Math.abs(m.position[1] - m.renderY) > 1.5) {
          m.renderY = m.position[1]
        } else {
          m.renderY += (m.position[1] - m.renderY) * (1 - Math.exp(-18 * dt))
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
        ctx.verticalSpeed = m.velocity[1]
        ctx.isOnGround = m.onGround ? 1 : 0
        ctx.isMoving = 0
        ctx.isFrozen = 0
        ctx.isAggro = 0
        ctx.hurtTime = m.hurtTimer
        ctx.yawSpeed = 0
      }

      if (m.deathTimer >= (m.deathDuration || 0.78)) {
        this._spawnDeathSmoke(particles, m)
        this._removeMobAt(i)
      }
  }

  _updateStalkerJumpscare(m, i, dt, world, audio, particles, activePlayers, def, h) {
      const jsTarget = activePlayers.find((ap) => (ap?.id || 'host') === (m.stalkJumpscareTargetId || m.stalkOwnerId))
      m.stalkJumpscareTimer = Math.max(0, (m.stalkJumpscareTimer || 0) - dt)
      m.animTime += dt
      m.staticBurstTimer = Math.max(m.staticBurstTimer || 0, 0.25)
      m.staticBurstDuration = Math.max(0.25, m.staticBurstDuration || 0.25)
      if (m.animCtrl && this._getExactStateAnim(this.getEntityAssets(def), m.id, def.animations || null, 'jumpscare')) {
        updateAnimationController(m.animCtrl, 'jumpscare', dt, 0, def.speed ?? 2.8)
        m._locoAnimState = 'jumpscare'
        if (m.molangCtx) {
          m.molangCtx.lifeTime = (m.molangCtx.lifeTime || 0) + dt
          m.molangCtx.animTime = m.animCtrl.stateTime ?? m.animTime
        }
      }
      if (jsTarget) {
        const jc = def.jumpscare || {}
        this._anchorStalkerJumpscare(m, jsTarget, jc.distanceInFront ?? 1.15)
      }
      const dinerAborted = m.id === 'diner_patron' && (m._dinerFrozen || (m._dinerStunTimer || 0) > 0)
      if (m.stalkJumpscareTimer <= 0 || !jsTarget || dinerAborted) {
        if (particles) {
          const pY = m.position[1] + h * 0.55
          particles.spawnEffect('smoke_puff', [m.position[0], pY, m.position[2]])
          particles.spawnEffect('electrical_spark', [m.position[0], pY, m.position[2]], { count: 6 })
        }
        if (audio || this.onNetworkSound) {
          this._play3D(audio, def.sounds?.staticDespawn || def.sounds?.staticGlitch || 'feed_glitch', m.position, {
            volume: 0.72,
            pitchMin: 0.65,
            pitchMax: 0.85,
            maxDistance: def.soundMaxDist ?? 28,
          })
        }
        if (def.jumpscare?.despawnAfter === false) {
          const hw = (def.hitbox?.width ?? 0.65) * 0.5
          const anchor = jsTarget || activePlayers[0] || null
          let retreatSpot = null
          if (anchor?.position && world) {
            const aEyeY = anchor.position[1] + (anchor.eyeHeight ?? 1.62)
            retreatSpot = this._findDinerPatronTeleportSpot(world, m, anchor.position[0], aEyeY, anchor.position[2], hw, h, {
              minDist: 8.0,
              maxDist: 18.0,
              idealDist: 12.5,
              minPatronSep: 2.8,
              requireUnseen: true,
              activePlayers,
              affectCreative: Boolean(def.jumpscare?.affectCreative),
            })
          }
          if (retreatSpot) {
            m.position[0] = retreatSpot[0]
            m.position[1] = retreatSpot[1]
            m.position[2] = retreatSpot[2]
            m.renderY = retreatSpot[1]
          } else if (Array.isArray(m.home) && m.home.length >= 3) {
            m.position[0] = m.home[0]
            m.position[1] = m.home[1]
            m.position[2] = m.home[2]
            m.renderY = m.home[1]
          }
          m.velocity[0] = 0
          m.velocity[1] = 0
          m.velocity[2] = 0
          m.bfsTarget = null
          m.stalkPhase = 'stalk'
          m.stalkJumpscareTargetId = null
          m.stalkJumpscareTimer = 0
          m.isAggro = false
          m._dinerTeleportCooldown = 7.0 + Math.random() * 5.0
          m.staticBurstTimer = Math.max(m.staticBurstTimer || 0, 0.35)
          m.staticBurstDuration = Math.max(0.35, m.staticBurstDuration || 0.35)
          return
        }
        if (m.stalkOwnerId) {
          this._setStalkerCooldown(m.stalkOwnerId, def, world, jsTarget || null)
        }
        this._removeMobAt(i)
      }
  }

  _updateRecluseFaceGrab(m, dt, world, elapsedTime, audio, multiplayerContext, activePlayers, def) {
      let grabTarget = null
      for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
        if (activePlayers[pIdx].id === m.faceGrabTargetId) {
          grabTarget = activePlayers[pIdx]
          break
        }
      }
      if (
        !grabTarget ||
        grabTarget.isCreative ||
        grabTarget.lyingInBed ||
        (grabTarget.isLocal && grabTarget.player && grabTarget.player.health <= 0)
      ) {
        this.detachFaceGrab(m, null, audio)
      } else {
        m.lightTimer = (m.lightTimer ?? 0) - dt
        if (m.lightTimer <= 0) {
          if (!m.lightColor) m.lightColor = [0, 0, 0]
          m.lightLevel = this.evaluateLightInto(world, m.position[0], m.position[1], m.position[2], elapsedTime, m.lightColor)
          m.skyLight = evaluateWorldSkyLightAt(world, m.position[0], m.position[1], m.position[2])
          m.lightTimer = 0.14
        }
        const eyePos = [
          grabTarget.position[0],
          grabTarget.position[1] + (grabTarget.eyeHeight ?? 1.62),
          grabTarget.position[2],
        ]
        this._anchorMobToPlayerFace(m, eyePos, grabTarget.camFront || this._hostCamFrontFallback, true)

        const grabInterval = Math.max(0.25, def.lunge?.faceGrabInterval ?? 1.0)
        const grabDmg = def.lunge?.faceGrabDamage ?? 1
        m.faceGrabDmgTimer = (m.faceGrabDmgTimer ?? grabInterval) - dt
        if (m.faceGrabDmgTimer <= 0) {
          m.faceGrabDmgTimer += grabInterval
          const atkSound = resolveMobSoundKey(def.sounds?.attack) || 'recluse_attack'
          if (grabTarget.isLocal) {
            const dealt = grabTarget.player.applyDamage(grabDmg, 0, true)
            if (dealt > 0) {
              this._play3D(audio, atkSound, m.position, {
                volume: 0.72,
                pitchMin: 0.96,
                pitchMax: 1.12,
                maxDistance: 18,
                rolloff: def.soundRolloff ?? 1.55,
              })
              if (multiplayerContext?.onLocalPlayerHurt) {
                multiplayerContext.onLocalPlayerHurt()
              } else if (audio) {
                const hurtKey = (grabTarget.player?.isUnderwater && grabTarget.player?.submergedFluidId !== 'lava') ? 'player_hurt_underwater' : 'player_hurt'
                audio.play(hurtKey, { volume: 0.75, pitchMin: 0.95, pitchMax: 1.08 })
              }
            }
          } else if (multiplayerContext?.onDamageRemotePlayer) {
            multiplayerContext.onDamageRemotePlayer(
              grabTarget.id,
              grabDmg,
              [0, 0, 0],
              this.onNetworkSound ? null : atkSound,
              m.position,
              { bypassInvuln: true }
            )
            this._play3D(audio, atkSound, m.position, {
              volume: 0.72,
              pitchMin: 0.96,
              pitchMax: 1.12,
              maxDistance: 18,
              rolloff: def.soundRolloff ?? 1.55,
            })
          }
        }

        m.animTime += dt
        m.groundSpeed = 0
        const assets = this.getEntityAssets(def)
        const targetAnimState = this._resolveLocomotionAnimState(m, def, assets, def.animations || null, 0, false)
        updateAnimationController(m.animCtrl, targetAnimState, dt, 0, def.speed ?? 3.2)
        const hitBlendTarget = m.faceGrabHitAnimTimer > 0 ? 1 : 0
        m._faceGrabHitBlend = (m._faceGrabHitBlend || 0) + (hitBlendTarget - (m._faceGrabHitBlend || 0)) * (1 - Math.exp(-26 * dt))
        const ctx = m.molangCtx
        if (ctx) {
          ctx.lifeTime += dt
          ctx.animTime = m.animCtrl.stateTime
          ctx.movementSpeed = 0
          ctx.groundSpeed = 0
          ctx.modifiedMoveSpeed = 0
          ctx.walkDistance = m.walkDistance
          ctx.verticalSpeed = 0
          ctx.isOnGround = 0
          ctx.isMoving = 0
          ctx.isInWater = 0
          ctx.isFrozen = 0
          ctx.isAggro = 1
          ctx.hurtTime = m.hurtTimer
          ctx.yawSpeed = 0
          ctx.aimPitch = 0
        }
        return true
      }
    return false
  }

  _updateNpcPreTick(m, dt, world, def, dist) {
      m.isSprintingFollower = false
      if (m.gunShootAnimTimer > 0) m.gunShootAnimTimer = Math.max(0, m.gunShootAnimTimer - dt)
      if (m.npcAimTimer > 0) m.npcAimTimer = Math.max(0, m.npcAimTimer - dt)
      const wInfo = this.getNpcWeaponInfo(m)
      if (wInfo.kind === 'gun') {
        if (m.gunReloadTimer > 0) {
          m.gunReloadTimer = Math.max(0, m.gunReloadTimer - dt)
          if (m.gunReloadTimer <= 0) {
            m.gunAmmo = wInfo.maxAmmo
            m.gunReloadDuration = 0
          }
        } else {
          m.gunReloadDuration = 0
          if (m.gunAmmo > wInfo.maxAmmo) {
            m.gunAmmo = wInfo.maxAmmo
          }
        }
      } else {
        m.gunReloadTimer = 0
        m.gunReloadDuration = 0
      }

      if (m.isBaby) {
        m.age += dt
        if (m.age >= 240) {
          m.isBaby = false
        }
      }
      if (m.retaliateTimer > 0) {
        const coolRate = dist > 7.5 ? 2.2 : 1.0
        m.retaliateTimer = Math.max(0, m.retaliateTimer - dt * coolRate)
      }
      if (m.hp > 0 && m.hp < m.maxHp) {
        const homeD = m.home ? Math.hypot(m.home[0] - m.position[0], m.home[2] - m.position[2]) : Infinity
        const nearFireBonus = homeD < 7.5 ? 1.45 : 1.0
        const regenRate = (m.combatTimer <= 0 ? (m.isFollower ? 0.9 : 1.5) : (m.isFollower ? 0.1 : 0.45)) * nearFireBonus
        m.regenAccum += regenRate * dt
        if (m.regenAccum >= 1.0) {
          const healAmt = Math.floor(m.regenAccum)
          m.regenAccum -= healAmt
          m.hp = Math.min(m.maxHp, m.hp + healAmt)
        }
      } else {
        m.regenAccum = 0
      }

      const allowCampRetreat = !m.isFollower || m.followerMode === 'camp'
      if (allowCampRetreat) {
        // Low-health retreat to home campfire with hysteresis (<= 35% to retreat, >= 65% to resume normal tasks)
        const lowHpThresh = m.maxHp * 0.35
        const safeHpThresh = m.maxHp * 0.65
        if (!m.isRetreating && m.hp > 0 && m.hp <= lowHpThresh) {
          m.isRetreating = true
          m.npcTargetBush = null
          m.npcTargetPos = null
          m.bfsTarget = null
        } else if (m.isRetreating && m.hp >= safeHpThresh) {
          m.isRetreating = false
          m.npcTask = 'wander'
          m.npcTargetPos = null
          m.bfsTarget = null
        }
      } else {
        m.isRetreating = false
      }
      if ((m.isRetreating || (m.isFollower && m.hp < m.maxHp * 0.65)) && m.retreatEatCooldown <= 0) {
        if (this.consumeStoredBerry(m)) {
          m.retreatEatCooldown = 2.4
          if (m.isRetreating && m.hp >= m.maxHp * 0.65) {
            m.isRetreating = false
            m.npcTask = 'wander'
            m.npcTargetPos = null
            m.bfsTarget = null
          }
        } else {
          m.retreatEatCooldown = 1.0
        }
      }

      if (Registry.canEntityBreedInDimension(def, world?.dimension, m) && !m.isRetreating) {
        m.breedCooldown -= dt
      }
  }

  update(frameDt, world, player, inventory, itemEntities, camFront, elapsedTime, audio = null, flashlight = null, isDaytime = false, particles = null, onMailmanDeliver = null, multiplayerContext = null) {
    if (!world) return
    if (particles) this._particles = particles
    // Shared per-frame pathfinding budget prevents simultaneous mob repaths from spiking frame time
    this._bfsSearchesLeft = 4
    this._bfsNodesLeft = 1000

    const activePlayers = this._activePlayersScratch
    activePlayers.length = 0
    if (player) {
      const localActor = this._localPlayerActor
      const pHoriz = Math.hypot(player.velocity?.[0] || 0, player.velocity?.[2] || 0)
      const pWalkBase = (player.walkSpeed ?? 5.5) * (player.effects?.getSpeedMultiplier?.() ?? 1)
      const pSprintMult = player.unlockedPerks?.has?.('sprint_boost')
        ? (player.sprintMultiplier ?? 1.55) * 1.15
        : (player.sprintMultiplier ?? 1.55)
      localActor.player = player
      localActor.position = player.position
      localActor.eyeHeight = player.eyeHeight ?? 1.62
      localActor.camFront = camFront || this._hostCamFrontFallback
      localActor.isCreative = Boolean(player.isCreative)
      localActor.isCrouched = Boolean(player.isCrouched)
      localActor.isSprinting = Boolean(player.wasSprinting || player.isSliding || pHoriz > pWalkBase * 1.28)
      localActor.sprintSpeed = pWalkBase * pSprintMult
      localActor.lyingInBed = player.lyingInBed || null
      localActor.helmetId = inventory?.armor?.[0]?.item?.id || null
      localActor.flashlight = flashlight
      activePlayers.push(localActor)
    }
    const skipFollowerTeleport = Boolean(multiplayerContext?.skipFollowerTeleport)
    const followerAnchorOverride =
      Array.isArray(multiplayerContext?.followerAnchorOverride) &&
      multiplayerContext.followerAnchorOverride.length === 3
        ? multiplayerContext.followerAnchorOverride
        : null
    if (Array.isArray(multiplayerContext?.remotePlayers)) {
      for (let i = 0; i < multiplayerContext.remotePlayers.length; i++) {
        const rp = multiplayerContext.remotePlayers[i]
        if (rp && Array.isArray(rp.position)) activePlayers.push(rp)
      }
    }
    if (activePlayers.length === 0) return

    this._bfsUsedThisFrame = 0
    // Tick per-player stalker spawn cooldowns (pause only while that player has an active stalker)
    if (this._stalkerCooldownByPlayer && this._stalkerCooldownByPlayer.size > 0) {
      for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
        const pid = activePlayers[pIdx]?.id || 'host'
        const rem = this._stalkerCooldownByPlayer.get(pid)
        if (typeof rem === 'number' && rem > 0) {
          let hasLive = false
          for (let mi = 0; mi < this.mobs.length; mi++) {
            const em = this.mobs[mi]
            if (em && !em.isDying && em.def?.senseMode === 'stalk_ambush' && em.stalkOwnerId === pid) {
              hasLive = true
              break
            }
          }
          if (!hasLive) {
            const nextRem = Math.max(0, rem - frameDt)
            if (nextRem <= 0) this._stalkerCooldownByPlayer.delete(pid)
            else this._stalkerCooldownByPlayer.set(pid, nextRem)
          }
        }
      }
    }

    if (this._jumpscareCooldownByPlayer && this._jumpscareCooldownByPlayer.size > 0) {
      for (const [pid, rem] of this._jumpscareCooldownByPlayer.entries()) {
        const nextRem = Math.max(0, rem - frameDt)
        if (nextRem <= 0) this._jumpscareCooldownByPlayer.delete(pid)
        else this._jumpscareCooldownByPlayer.set(pid, nextRem)
      }
    }

    const dimDef = Registry.getDimensionDef(world.dimension)
    const isRunDim = Registry.isFranticLightsDimension(world.dimension)
    const maxDespawnDist = typeof dimDef?.mobDespawnDist === 'number' ? dimDef.mobDespawnDist : 68
    const dimVoidThreshold = typeof dimDef?.voidThreshold === 'number' ? dimDef.voidThreshold : 0.5
    const disableLightReaction = Boolean(dimDef?.disableLightReaction)

    this.spawnTimer -= frameDt
    if (this.spawnTimer <= 0) {
      const inArcade =
        world.dimension === 'substructure' &&
        activePlayers.some((ap) => world.getBiome(ap.position[0], ap.position[2]) === 'arcade')
      const isQuarantinedOakridge = world.dimension === 'prologue' && Boolean(world.prologueQuarantined)
      this.spawnTimer = inArcade
        ? 1.4
        : isQuarantinedOakridge
          ? 3.5
          : (typeof dimDef?.mobSpawnTimer === 'number' ? dimDef.mobSpawnTimer : 4.0)
      if (!multiplayerContext?.suppressHostileSpawns && !world.vhsStage) {
        this.trySpawning(world, activePlayers, elapsedTime, isDaytime, {
          suppressStarterHostiles: Boolean(multiplayerContext?.suppressStarterHostiles),
        })
      }
    }

    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const m = this.mobs[i]
      if (!m) continue
      let dt = frameDt
      const def = m.def
      const scale = m.isBaby ? 0.58 : 1.0
      const hw = (def.hitbox?.width ?? 0.7) * 0.5 * scale
      const h = (def.hitbox?.height ?? 2.0) * scale

      if (m.vhsActor) { this._updateVhsActor(m, dt, world, elapsedTime, def); continue }

      if (m.isDying) { this._updateDyingMob(m, i, dt, world, elapsedTime, particles, def, hw, h); continue }

      // Daytime in vanilla Forest/Suburb despawns hostile mobs with a smoke puff (except in Hell, Lockdown, or modded worlds)
      if (!world.isModded && isDaytime && def.hostile !== false && world.dimension !== 'hell' && world.dimension !== 'lockdown' && m.spiderPhase !== 'face_grab') {
        const mobBiome = world.getBiome(m.position[0], m.position[2])
        if (mobBiome === 'forest' || mobBiome === 'suburb') {
          if (particles) {
            particles.spawnEffect('smoke_puff', [m.position[0], m.position[1], m.position[2]])
          }
          this._removeMobAt(i)
          continue
        }
      }

      // Nighttime despawns day-only mobs (e.g., facelings in vanilla suburb, never in Substructure, Hell, Lockdown, modded worlds, or summoned mobs) with a smoke puff
      if (!world.isModded && !m.preventDespawn && !isDaytime && def.spawnRules?.dayOnly && world.dimension !== 'substructure' && world.dimension !== 'hell' && world.dimension !== 'lockdown') {
        if (particles) {
          particles.spawnEffect('smoke_puff', [m.position[0], m.position[1], m.position[2]])
        }
        this._removeMobAt(i)
        continue
      }

      let nearestPlayer = activePlayers[0]
      let dxToP = nearestPlayer.position[0] - m.position[0]
      let dzToP = nearestPlayer.position[2] - m.position[2]
      let distSq = dxToP * dxToP + dzToP * dzToP
      for (let pIdx = 1; pIdx < activePlayers.length; pIdx++) {
        const cand = activePlayers[pIdx]
        const cdx = cand.position[0] - m.position[0]
        const cdz = cand.position[2] - m.position[2]
        const cdSq = cdx * cdx + cdz * cdz
        if (cdSq < distSq) {
          nearestPlayer = cand
          dxToP = cdx
          dzToP = cdz
          distSq = cdSq
        }
      }
      const dist = Math.sqrt(distSq)
      const [px, py, pz] = nearestPlayer.position

      const isProtectedFollower = (m.id === 'npc' && m.isFollower) || m.spiderPhase === 'face_grab'
      if (
        !def.persistent &&
        !isProtectedFollower &&
        (dist > maxDespawnDist ||
          (isRunDim && (m.position[1] < -4 || m.position[2] > pz + 28)))
      ) {
        if (m.id === 'hollow_maw' && !m.mawAwakened && m.mawAreaKey && world.spawnedWormAreas instanceof Set) {
          world.spawnedWormAreas.delete(m.mawAreaKey)
        }
        this._removeMobAt(i)
        continue
      }

      if (m.id === 'warden' || m.id === 'vance_boss') {
        m.wardenStunTimer = Math.max(0, (m.wardenStunTimer || 0) - dt)
        if (m.id === 'warden') {
          let anyInRed = false
          for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
            const ap = activePlayers[pIdx]
            if (world.getBiome(ap.position[0], ap.position[2]) === 'red') {
              anyInRed = true
              break
            }
          }
          if (!anyInRed && (this.redAlarmHeat || 0) < 20) {
            m._wardenCalmTimer = (m._wardenCalmTimer || 0) + dt
            if (m._wardenCalmTimer > 8.0 && dist > 20) {
              if (particles) particles.spawnEffect('smoke_puff', [m.position[0], m.position[1], m.position[2]])
              this._removeMobAt(i)
              continue
            }
          } else {
            m._wardenCalmTimer = 0
          }
        }
      }

      if (m.id === 'faceling' && m.engagedPlayer && dist > (def.runawayDespawnDist ?? 26)) {
        if (particles) {
          particles.spawnEffect('smoke_puff', [m.position[0], m.position[1], m.position[2]])
        }
        this._removeMobAt(i)
        continue
      }

      // Freeze persistent entities when their chunk is unloaded so gravity does not drop them into the void.
      // Exception: an undelivered mailman immediately relocates near the player instead of freezing!
      const mcx = Math.floor(m.position[0]) >> 4
      const mcz = Math.floor(m.position[2]) >> 4
      if (m.spiderPhase !== 'face_grab' && !world.getChunk(mcx, mcz)) {
        if (m.id === 'mailman') {
          if (m.deliveryDone) {
            this._removeMobAt(i)
            continue
          }
          const [rx, ry, rz] = this.findReachableSpawnNearPlayer(world, px, py, pz, 'mailman', {
            minDist: 4.0,
            idealDist: 7.0,
            maxDist: 10.5,
          })
          m.position[0] = rx
          m.position[1] = ry
          m.position[2] = rz
          m.velocity[0] = 0
          m.velocity[1] = 0
          m.velocity[2] = 0
          m.bfsTarget = null
          m.bfsTimer = 0
          m.deliveryRelocates = (m.deliveryRelocates ?? 0) + 1
          m.deliveryStuckTimer = 0
          m.deliveryLastDist = Math.hypot(px - rx, pz - rz)
          if (particles) {
            particles.spawnEffect('smoke_puff', [rx, ry + 0.6, rz])
          }
        } else if (m.id === 'npc' && m.isFollower && m.followerMode === 'follow') {
          if (skipFollowerTeleport) {
            m.velocity[0] = 0
            m.velocity[1] = 0
            m.velocity[2] = 0
            continue
          }
          this.teleportFollowerSafely(m, world, followerAnchorOverride || [px, py, pz], particles)
        } else {
          m.velocity[0] = 0
          m.velocity[1] = 0
          m.velocity[2] = 0
          continue
        }
      }

      // Void-safe teleport for followers + legacy floor recovery for persistent entities
      if (m.id === 'npc' && m.isFollower) {
        if (!skipFollowerTeleport && !m.isCuddlingBed) {
          const fax = followerAnchorOverride ? followerAnchorOverride[0] : px
          const fay = followerAnchorOverride ? followerAnchorOverride[1] : py
          const faz = followerAnchorOverride ? followerAnchorOverride[2] : pz
          const fDx = fax - m.position[0]
          const fDz = faz - m.position[2]
          const fDistSq = fDx * fDx + fDz * fDz
          const voidThreshold = dimVoidThreshold
          const fellInVoid = m.position[1] < voidThreshold && !this.collidesAt(world, m.position[0], m.position[1] - 0.25, m.position[2], hw, h)
          if (fellInVoid || m.position[1] < -1.5) {
            const followAnchor = followerAnchorOverride || [px, py, pz]
            const anchor = m.followerMode === 'follow'
              ? followAnchor
              : (m.followerMode === 'stay' && Array.isArray(m.stayPos) ? m.stayPos : (m.home || followAnchor))
            const anchorChunkOk = world.getChunk(Math.floor(anchor[0]) >> 4, Math.floor(anchor[2]) >> 4)
            this.teleportFollowerSafely(m, world, anchorChunkOk ? anchor : followAnchor, particles)
          } else if (m.followerMode === 'follow' && (fDistSq > 484 || (Math.abs(fay - m.position[1]) > 9.5 && fDistSq > 90.25))) {
            this.teleportFollowerSafely(m, world, followerAnchorOverride || [px, py, pz], particles)
          }
        }
      } else if (def.persistent && m.position[1] < 0.5) {
        if (Array.isArray(m.home) && Number.isFinite(m.home[1]) && m.home[1] >= 1) {
          m.position[0] = m.home[0]
          m.position[1] = m.home[1]
          m.position[2] = m.home[2]
        } else {
          m.position[1] = Math.max(1, world.getSurfaceHeight(m.position[0], m.position[2]))
        }
        m.velocity[0] = 0
        m.velocity[1] = 0
        m.velocity[2] = 0
        m.onGround = true
      }

      // Distance-tiered AI/physics/sensor update LOD for distant mobs
      const requiresFullRate =
        dist <= 22 ||
        isRunDim ||
        m.isDying ||
        m.knockbackTimer > 0 ||
        m.id === 'mailman' ||
        (m.id === 'npc' && m.isFollower) ||
        m.spiderPhase === 'face_grab' ||
        m.isCuddlingBed ||
        (def.senseMode === 'gaze_rush' && m.mawAwakened)
      if (!requiresFullRate) {
        const recentlySeen = (elapsedTime - (m._lastVisibleTime ?? -99)) < 0.75
        const lodInterval = (dist <= 38 && (m.isAggro || m.isWatched || recentlySeen)) ? 0.05 : 0.10
        let accum = m._lodAccum
        if (accum === undefined) accum = (((m.uid || i) * 0.017) % lodInterval)
        accum += frameDt
        if (accum < lodInterval) {
          m._lodAccum = accum
          continue
        }
        dt = Math.min(0.14, accum)
        const remAccum = accum - lodInterval
        m._lodAccum = remAccum < lodInterval ? remAccum : (remAccum % lodInterval)
      } else {
        m._lodAccum = 0
      }

      this._decayMobTimers(m, dt)

      if (m.def?.senseMode === 'stalk_ambush' && m.stalkPhase === 'jumpscare') { this._updateStalkerJumpscare(m, i, dt, world, audio, particles, activePlayers, def, h); continue }

      if (m.id === 'recluse' && m.spiderPhase === 'face_grab' && this._updateRecluseFaceGrab(m, dt, world, elapsedTime, audio, multiplayerContext, activePlayers, def)) continue

      if (m.id === 'npc') this._updateNpcPreTick(m, dt, world, def, dist)

      const lr = def.lightReaction || {}
      const needsGradient = lr.behavior === 'flee' || lr.behavior === 'flee_and_burn'
      const activeLightReactor = !disableLightReaction && Boolean(lr.behavior && lr.behavior !== 'none') && !def.stationary && dist <= 40

      let lightInfo = null
      m.lightTimer = (m.lightTimer ?? 0) - dt
      if (m.lightTimer <= 0) {
        if (!m.lightColor) m.lightColor = [0, 0, 0]
        if (activeLightReactor) {
          if (needsGradient) {
            lightInfo = this.evaluateLightAt(world, m.position[0], m.position[1], m.position[2], elapsedTime, true)
            m.lightLevel = lightInfo.level
            m.lightColor[0] = lightInfo.color[0]
            m.lightColor[1] = lightInfo.color[1]
            m.lightColor[2] = lightInfo.color[2]
          } else {
            m.lightLevel = this.evaluateLightInto(world, m.position[0], m.position[1], m.position[2], elapsedTime, m.lightColor)
          }
          m.skyLight = evaluateWorldSkyLightAt(world, m.position[0], m.position[1], m.position[2])
          const lightStagger = ((m.uid || 0) & 7) * 0.015
          m.lightTimer = (m.lightLevel >= (lr.threshold ?? 0.45) * 0.7 ? 0.06 : 0.14) + lightStagger
        } else {
          m.lightLevel = this.evaluateLightInto(world, m.position[0], m.position[1], m.position[2], elapsedTime, m.lightColor)
          m.skyLight = evaluateWorldSkyLightAt(world, m.position[0], m.position[1], m.position[2])
          const lightStagger = ((m.uid || 0) & 7) * 0.015
          m.lightTimer = (isRunDim ? 0.45 : (def.stationary || dist > 32 ? 0.30 : 0.16)) + lightStagger
        }
      }

      if (def.stationary) {
        m.animTime += dt
        continue
      }

      if (!def.passive && !def.silent) {
        const isQuietPredator = def.senseMode === 'spider_ambush'
        const isSearchMode = Boolean(def.sounds?.search && (m.isSearchingLastKnown || (def.searchAtLastKnown && m.alertSearchTimer > 0)))
        m.idleSoundTimer -= dt
        if (m.idleSoundTimer <= 0) {
          const hasCustomGap = Number.isFinite(def.idleSoundMinGap) || Number.isFinite(def.idleSoundMaxGap)
          if (isSearchMode) {
            m.idleSoundTimer = 2.2 + Math.random() * 2.1
          } else if (hasCustomGap) {
            const gapMin = def.idleSoundMinGap ?? 6.5
            const gapMax = Math.max(gapMin, def.idleSoundMaxGap ?? 14.0)
            m.idleSoundTimer = gapMin + Math.random() * (gapMax - gapMin)
          } else {
            m.idleSoundTimer = isQuietPredator
              ? (9.5 + Math.random() * 9.5)
              : (m.isAggro ? (2.8 + Math.random() * 3.2) : (5.5 + Math.random() * 6.5))
          }
          const maxSoundDist = isQuietPredator ? 16 : (def.soundMaxDist ?? (def.senseMode === 'gaze_rush' ? 88 : 28))
          if ((audio || this.onNetworkSound) && dist < maxSoundDist && (!isQuietPredator || !m.isFrozen) && !m.flashlightFrozen) {
            const soundKey = isSearchMode ? def.sounds.search : (def.sounds?.idle || 'entity_idle')
            this._play3D(audio, soundKey, m.position, {
              volume: isQuietPredator
                ? 0.24
                : isSearchMode
                  ? 0.62
                  : (def.senseMode === 'gaze_rush' ? (m.isAggro ? 0.96 : 0.78) : (m.isAggro ? 0.68 : 0.48)),
              pitchMin: m.isBaby ? 1.32 : (isSearchMode ? 0.96 : (def.stalkPlayer ? 0.94 : 0.90)),
              pitchMax: m.isBaby ? 1.50 : (isSearchMode ? 1.05 : (def.stalkPlayer ? 1.06 : 1.08)),
              maxDistance: maxSoundDist,
              rolloff: def.soundRolloff ?? 1.55,
            })
          }
        }
      }

      // 1. Light evaluation & Reaction (disabled in "run" so chasers never burn/flee from corridor lights)
      const usesFlashFreeze = this._usesFlashlightFreezeDespawn(m) && !disableLightReaction
      const lightThreshold = lr.threshold ?? 0.45
      let flashIntensity = 0
      let strongestFlashlight = null
      if (activeLightReactor || usesFlashFreeze) {
        for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
          const fl = activePlayers[pIdx].flashlight
          if (!fl || !fl.active) continue
          const fi = this.evaluateFlashlightOnMob(world, m, h, fl)
          if (fi > flashIntensity) {
            flashIntensity = fi
            strongestFlashlight = fl
          }
        }
      }
      if (usesFlashFreeze) {
        if (flashIntensity >= 0.14) {
          m.flashlightFrozen = true
          m.isFrozen = true
          m.isAggro = false
          m.velocity[0] = 0
          m.velocity[2] = 0
          m.flashlightBeamTime = (m.flashlightBeamTime || 0) + dt
          const despawnTime = Math.max(0.5, def.flashlightDespawnTime ?? 2.5)
          const beamFrac = Math.min(1, m.flashlightBeamTime / despawnTime)
          if ((audio || this.onNetworkSound) && m.flashlightGlitchSoundTimer <= 0) {
            m.flashlightGlitchSoundTimer = Math.max(0.11, 0.28 - beamFrac * 0.16)
            this._play3D(audio, def.sounds?.staticGlitch || 'feed_glitch', m.position, {
              volume: 0.46 + beamFrac * 0.42,
              pitchMin: Math.max(0.66, 0.92 - beamFrac * 0.22),
              pitchMax: Math.min(1.42, 1.12 + beamFrac * 0.26),
              maxDistance: def.soundMaxDist ?? 28,
              rolloff: def.soundRolloff ?? 1.55,
            })
          }
          if (m.flashlightBeamTime >= despawnTime) {
            if (particles) {
              const pY = m.position[1] + h * 0.5
              particles.spawnEffect('smoke_puff', [m.position[0], pY, m.position[2]])
              particles.spawnEffect('electrical_spark', [m.position[0], pY, m.position[2]])
            }
            if (audio || this.onNetworkSound) {
              this._play3D(audio, def.sounds?.staticDespawn || 'feed_glitch', m.position, {
                volume: 0.86,
                pitchMin: 0.62,
                pitchMax: 0.78,
                maxDistance: def.soundMaxDist ?? 28,
                rolloff: def.soundRolloff ?? 1.55,
              })
            }
            if (m.def?.senseMode === 'stalk_ambush' && m.stalkOwnerId) {
              const ownerP = activePlayers.find((ap) => (ap?.id || 'host') === m.stalkOwnerId) || null
              this._setStalkerCooldown(m.stalkOwnerId, def, world, ownerP)
            }
            this._removeMobAt(i)
            continue
          }
        } else {
          m.flashlightFrozen = false
          if (m.flashlightBeamTime > 0) {
            m.flashlightBeamTime = Math.max(0, m.flashlightBeamTime - dt * 1.4)
          }
        }
      } else {
        m.flashlightFrozen = false
        m.flashlightBeamTime = 0
      }

      const effectiveLight = isRunDim ? 0 : Math.max(m.lightLevel, flashIntensity * 1.15)
      const inBrightLight = !isRunDim && !usesFlashFreeze && effectiveLight >= lightThreshold
      const impassableLightThreshold = isRunDim ? 0 : this._getImpassableLightThreshold(m)

      let stunnedByLight = false
      let weakenMult = 1.0
      let fleeLightDir = null

      if (lr.behavior === 'sun_burn' && isDaytime && !m.inWater && world.dimension !== 'substructure' && world.dimension !== 'hell' && world.dimension !== 'lockdown') {
        const bx = Math.floor(m.position[0])
        const bz = Math.floor(m.position[2])
        const topHeadY = Math.floor(m.position[1] + h)
        let skyRoof = false
        for (let sy = topHeadY; sy < CHUNK_HEIGHT; sy++) {
          if (world.isSolid(bx, sy, bz)) {
            skyRoof = true
            break
          }
        }
        if (!skyRoof) {
          if ((audio || this.onNetworkSound) && m.burnSoundTimer <= 0) {
            m.burnSoundTimer = 0.85
            this._play3D(audio, def.sounds?.burn || 'entity_burn', m.position, { volume: 0.52, pitchMin: 0.92, pitchMax: 1.12 })
          }
          if (particles && Math.random() < dt * 7.5) {
            particles.spawnEffect('mc_flame', [m.position[0] + (Math.random() - 0.5) * 0.4, m.position[1] + h * 0.55, m.position[2] + (Math.random() - 0.5) * 0.4], { count: 1 })
          }
          m.burnAccum += (lr.burnDamagePerSec ?? 2.2) * dt
          if (m.burnAccum >= 1.0) {
            const dmg = Math.floor(m.burnAccum)
            m.burnAccum -= dmg
            const killed = this.damageMob(m, dmg, null, itemEntities, audio, false, 'light')
            if (killed) continue
          }
        }
      } else if (inBrightLight && lr.behavior && lr.behavior !== 'none') {
        if (lr.behavior === 'burn' || lr.behavior === 'flee_and_burn') {
          if ((audio || this.onNetworkSound) && m.burnSoundTimer <= 0) {
            m.burnSoundTimer = 0.85
            this._play3D(audio, def.sounds?.burn || 'entity_burn', m.position, { volume: 0.55, pitchMin: 0.92, pitchMax: 1.12 })
          }
          m.burnAccum += (lr.burnDamagePerSec ?? 2.5) * dt
          if (m.burnAccum >= 1.0) {
            const dmg = Math.floor(m.burnAccum)
            m.burnAccum -= dmg
            const killed = this.damageMob(m, dmg, null, itemEntities, audio, false, 'light')
            if (killed) continue
          }
        }
        if (lr.behavior === 'flee' || lr.behavior === 'flee_and_burn') {
          m.fleeTimer = 1.65
          if (def.senseMode === 'stalk_ambush') {
            m.stalkPhase = 'hide'
            m.stalkAmbushTimer = 0
            m.stalkHideTimer = Math.max(m.stalkHideTimer, 2.6)
          }
          if (flashIntensity * 1.15 >= m.lightLevel && strongestFlashlight?.pos) {
            m.fleeThreatPos = [strongestFlashlight.pos[0], strongestFlashlight.pos[1], strongestFlashlight.pos[2]]
          } else {
            if (!lightInfo) {
              lightInfo = this.evaluateLightAt(world, m.position[0], m.position[1], m.position[2], elapsedTime, true)
              m.lightLevel = lightInfo.level
              m.lightColor = lightInfo.color
            }
            m.fleeThreatPos = lightInfo?.brightestPos ? [...lightInfo.brightestPos] : [px, py, pz]
          }
        } else if (lr.behavior === 'freeze' || lr.behavior === 'stun') {
          stunnedByLight = true
        } else if (lr.behavior === 'weaken') {
          weakenMult = 0.45
        }
      } else if (!isRunDim && !usesFlashFreeze && (lr.behavior === 'flee' || lr.behavior === 'flee_and_burn') && m.fleeTimer > 0) {
        // Hysteresis: keep fleeing while above 72% threshold
        if (effectiveLight >= lightThreshold * 0.72) {
          m.fleeTimer = Math.max(m.fleeTimer, 0.85)
        }
      }

      // Campfire ward: uses the same BFS flee + hysteresis behavior as light "flee" (throttled ~4 Hz)
      let wardedByFire = false
      if (!isRunDim && def.hostile !== false && typeof world.findNearestCampfire === 'function') {
        m._campfireTimer = (m._campfireTimer || 0) - dt
        if (m._campfireTimer <= 0 || m._cachedCampfire === undefined) {
          m._campfireTimer = 0.25
          m._cachedCampfire = world.findNearestCampfire(m.position[0], m.position[1], m.position[2], 13.0)
        } else if (m._cachedCampfire && (!BLOCKS.CAMPFIRE || world.getBlock(m._cachedCampfire.bx, m._cachedCampfire.by, m._cachedCampfire.bz) !== BLOCKS.CAMPFIRE)) {
          m._cachedCampfire = null
        }
        const nearFire = m._cachedCampfire
        const nearFireDist = nearFire
          ? Math.hypot(nearFire.x - m.position[0], nearFire.y - m.position[1], nearFire.z - m.position[2])
          : Infinity
        if (nearFire && nearFireDist < 9.5) {
          m.campfireFleeTimer = 1.85
          m.campfireFleePos = [nearFire.x, nearFire.y, nearFire.z]
        } else if (m.campfireFleeTimer > 0 && nearFire && nearFireDist < 12.2) {
          // Hysteresis: keep fleeing cleanly past the campfire radius without border jitter
          m.campfireFleeTimer = Math.max(m.campfireFleeTimer, 0.9)
          m.campfireFleePos = [nearFire.x, nearFire.y, nearFire.z]
        }
      }

      if (m.campfireFleeTimer > 0 && m.campfireFleePos) {
        wardedByFire = true
        const threat = m.campfireFleePos
        const targetReached =
          m.fleeTarget &&
          distSqXZ(m.fleeTarget[0], m.fleeTarget[1], m.position[0], m.position[2]) < 0.2025
        if (m.fleeTargetTimer <= 0 || targetReached || !m.fleeTarget) {
          m.fleeTargetTimer = 0.35
          const prevLen = Math.hypot(m.velocity[0], m.velocity[2])
          const pdx = prevLen > 0.2 ? m.velocity[0] / prevLen : Math.sin(m.yaw)
          const pdz = prevLen > 0.2 ? m.velocity[2] / prevLen : Math.cos(m.yaw)
          this._resolveCachedAwayBfsTarget(
            world, m, dt, threat[0], threat[2],
            'fleeTarget', 'fleePath', 'fleePathIdx',
            pdx, pdz, 96, elapsedTime, true
          )
        }
        if (m.fleeTarget) {
          const fx = m.fleeTarget[0] - m.position[0]
          const fz = m.fleeTarget[1] - m.position[2]
          const fl = Math.hypot(fx, fz) || 1
          fleeLightDir = [fx / fl, fz / fl]
        } else {
          const fx = m.position[0] - threat[0]
          const fz = m.position[2] - threat[2]
          const fl = Math.hypot(fx, fz) || 1
          fleeLightDir = [fx / fl, fz / fl]
        }
      } else if ((lr.behavior === 'flee' || lr.behavior === 'flee_and_burn') && m.fleeTimer > 0) {
        const threat = m.fleeThreatPos || [px, py, pz]
        const targetReached =
          m.fleeTarget &&
          distSqXZ(m.fleeTarget[0], m.fleeTarget[1], m.position[0], m.position[2]) < 0.2025
        if (m.fleeTargetTimer <= 0 || targetReached || !m.fleeTarget) {
          m.fleeTargetTimer = 0.35
          const prevLen = Math.hypot(m.velocity[0], m.velocity[2])
          const pdx = prevLen > 0.2 ? m.velocity[0] / prevLen : Math.sin(m.yaw)
          const pdz = prevLen > 0.2 ? m.velocity[2] / prevLen : Math.cos(m.yaw)
          this._resolveCachedAwayBfsTarget(
            world, m, dt, threat[0], threat[2],
            'fleeTarget', 'fleePath', 'fleePathIdx',
            pdx, pdz, 96, elapsedTime, true
          )
        }
        if (m.fleeTarget) {
          const fx = m.fleeTarget[0] - m.position[0]
          const fz = m.fleeTarget[1] - m.position[2]
          const fl = Math.hypot(fx, fz) || 1
          fleeLightDir = [fx / fl, fz / fl]
        } else {
          const fx = m.position[0] - threat[0]
          const fz = m.position[2] - threat[2]
          const fl = Math.hypot(fx, fz) || 1
          fleeLightDir = [fx / fl, fz / fl]
        }
      }

      // 2. Look Reaction, Vision Cone & Aggro Line-of-Sight across all active players
      const lookCfg = def.lookReaction || {}
      const senseMode = def.senseMode || (def.blind ? 'sound' : 'sight')
      const aggroRange = isRunDim ? 54 : (senseMode === 'gaze_rush' ? 140 : (def.aggroRange ?? 20))
      const leashRange = isRunDim ? 64 : (senseMode === 'gaze_rush' ? 150 : (def.leashRange ?? 28))
      const visionFovDot = def.visionFovDot ?? 0.38
      const bumpRange = def.bumpDetectRange ?? (senseMode === 'sound' ? 1.65 : 2.35)
      const mobFwdX = Math.sin(m.yaw)
      const mobFwdZ = Math.cos(m.yaw)
      const cfgLookMaxDist = lookCfg.maxDistance === 0 && senseMode === 'gaze_rush' ? 160 : (lookCfg.maxDistance ?? 24)
      const maxLookDist = isRunDim ? (lookCfg.behavior === 'enrage' ? 18 : 0) : cfgLookMaxDist
      const maxLosDist = isRunDim ? maxLookDist : Math.max(aggroRange, maxLookDist, def.spotRange ?? 20)

      m.isWatched = false
      let watcherPlayer = null
      let bestVisiblePlayer = null
      let bestVisibleDist = Infinity
      let bestEligiblePlayer = null
      let bestEligibleDist = Infinity
      let bestLeashPlayer = null
      let bestLeashDist = Infinity
      let bestStalkPlayer = null
      let bestStalkDist = Infinity
      let bestStalkLos = false
      let bestStalkLookDot = -1
      let stalkWatcherPlayer = null
      let stalkWatcherDot = -1

      const isDinerActive = m.id === 'diner_patron' && !m._dinerFrozen && (m._dinerStunTimer || 0) <= 0
      const allowCreativeTarget = Boolean(def.jumpscare?.affectCreative && (m.id !== 'diner_patron' || isDinerActive))

      for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
        const ap = activePlayers[pIdx]
        if (ap.isCreative && !allowCreativeTarget) continue
        const apDisguised = Boolean(!isRunDim && def.disguiseItem && ap.helmetId === def.disguiseItem && m.provokedTimer <= 0)
        const apDx = ap.position[0] - m.position[0]
        const apDz = ap.position[2] - m.position[2]
        const apDist = Math.hypot(apDx, apDz)
        if (apDist > Math.max(maxLosDist, leashRange)) continue

        const apEyeY = ap.position[1] + (ap.eyeHeight ?? 1.62)
        const losTargetY = senseMode === 'gaze_rush' ? (m.position[1] + h * 0.52) : (m.position[1] + h * 0.65)
        const apLos = maxLosDist > 0 && apDist <= maxLosDist
          ? this.hasLineOfSight(world, ap.position[0], apEyeY, ap.position[2], m.position[0], losTargetY, m.position[2])
          : false

        const dyEye = m.position[1] + h * 0.55 - apEyeY
        const dist3D = Math.hypot(apDx, dyEye, apDz) || 1
        const toMobX = (m.position[0] - ap.position[0]) / dist3D
        const toMobY = dyEye / dist3D
        const toMobZ = (m.position[2] - ap.position[2]) / dist3D
        const cf = ap.camFront || [0, 0, -1]
        const lookAtMobDot = cf[0] * toMobX + cf[1] * toMobY + cf[2] * toMobZ

        if (apDist <= leashRange && apDist < bestStalkDist) {
          bestStalkDist = apDist
          bestStalkPlayer = ap
          bestStalkLos = apLos
          bestStalkLookDot = lookAtMobDot
        }
        if (apLos && lookAtMobDot > stalkWatcherDot) {
          stalkWatcherDot = lookAtMobDot
          stalkWatcherPlayer = ap
        }

        if ((apLos || isRunDim) && apDist < bestVisibleDist) {
          bestVisibleDist = apDist
          bestVisiblePlayer = ap
        }
        if (!apDisguised) {
          if (apDist < bestLeashDist) {
            bestLeashDist = apDist
            bestLeashPlayer = ap
          }

          let canSense = false
          if (isRunDim) {
            canSense = true
          } else if (senseMode === 'gaze_rush') {
            canSense = Boolean(m.mawAwakened && apDist <= leashRange) || (apDist <= bumpRange && apLos)
          } else if (m.provokedTimer > 0) {
            canSense = apDist <= aggroRange
          } else if (senseMode === 'sound') {
            // Blind sound-reactive entities only physically detect body contact unless alerted by noise
            const effBump = ap.isCrouched ? bumpRange * 0.72 : bumpRange
            canSense = apDist <= effBump && apLos
          } else if (senseMode === 'stalk_ambush') {
            // Stalker tracks continuously through walls up to leashRange
            canSense = apDist <= leashRange
          } else if (m.id === 'warden' && (this.redAlarmHeat || 0) >= 35 && world.getBiome(ap.position[0], ap.position[2]) === 'red' && apDist <= aggroRange) {
            canSense = true
          } else {
            const crouchMult = ap.isCrouched ? 0.68 : 1.0
            const effAggroRange = aggroRange * crouchMult
            const effBump = ap.isCrouched ? bumpRange * 0.65 : bumpRange
            const headYawVal = Number.isFinite(m.headYaw) ? m.headYaw : m.yaw
            const headFwdX = Math.sin(headYawVal)
            const headFwdZ = Math.cos(headYawVal)
            const toPDot = Math.max(
              (apDx * mobFwdX + apDz * mobFwdZ) / (apDist || 1),
              (apDx * headFwdX + apDz * headFwdZ) / (apDist || 1)
            )
            const effFovDot = (def.searchAtLastKnown && (m.isAggro || m.isSearchingLastKnown))
              ? Math.min(visionFovDot, -0.35)
              : visionFovDot
            const inFov = toPDot >= effFovDot || apDist <= effBump
            canSense = apLos && apDist <= effAggroRange && inFov
          }

          const neutralCalm = Boolean(
            def.neutralInLight &&
            m.lightLevel >= (def.neutralLightThreshold ?? 0.55) &&
            m.provokedTimer <= 0
          )
          if (canSense && !neutralCalm && apDist < bestEligibleDist) {
            bestEligibleDist = apDist
            bestEligiblePlayer = ap
          }
        }

        const baseLookDot = lookCfg.fovDot ?? 0.90
        const reqLookDot = senseMode === 'gaze_rush'
          ? Math.min(baseLookDot, Math.cos(Math.min(0.45, Math.acos(Math.max(-1, Math.min(1, baseLookDot))) + Math.atan2(hw * 0.9, dist3D) * 0.6)))
          : baseLookDot
        if (apLos && lookCfg.behavior && lookCfg.behavior !== 'none' && apDist <= maxLookDist && apDist > 0.2) {
          if (lookAtMobDot >= reqLookDot) {
            m.isWatched = true
            if (!watcherPlayer) watcherPlayer = ap
            if (senseMode === 'gaze_rush' && !m.mawAwakened) {
              m.mawAwakened = true
              bestEligiblePlayer = ap
              bestEligibleDist = apDist
            }
            if (lookCfg.hurtOnLook > 0) {
              m.lookHurtAccum += lookCfg.hurtOnLook * dt
              if (m.lookHurtAccum >= 1.0) {
                const dmg = Math.floor(m.lookHurtAccum)
                m.lookHurtAccum -= dmg
                const killed = this.damageMob(m, dmg, null, itemEntities, audio, false, 'look')
                if (killed) break
              }
            }
          }
        }
      }
      if (m.hp <= 0) continue
      if (bestVisiblePlayer || m.isWatched) {
        m._lastVisibleTime = elapsedTime
      }

      const focusPlayer = watcherPlayer || bestEligiblePlayer || bestVisiblePlayer || bestLeashPlayer || nearestPlayer
      const fpx = focusPlayer.position[0]
      const fpy = focusPlayer.position[1]
      const fpz = focusPlayer.position[2]
      const fdxToP = fpx - m.position[0]
      const fdzToP = fpz - m.position[2]
      const fDist = Math.hypot(fdxToP, fdzToP)
      const isNearestDisguised = Boolean(def.disguiseItem && nearestPlayer.helmetId === def.disguiseItem && m.provokedTimer <= 0)

      // 3. Target Selection, Aggro & Movement AI
      const wasAggro = m.isAggro
      const wasSearchingLastKnown = Boolean(m.isSearchingLastKnown)
      let targetKind = 'none' // 'player' | 'npc' | 'hostile'
      let targetMob = null
      let targetPlayer = null
      let targetPos = null
      let targetDist = Infinity
      let targetLos = false

      if (m.id === 'npc') {
        if (!m.isBaby && !m.isRetreating) {
          const npcTargetPlayer = bestEligiblePlayer || (!nearestPlayer.isCreative ? nearestPlayer : null)
          if (!m.isFollower && npcTargetPlayer && (m.permaHostile || m.retaliateTimer > 0)) {
            const npDist = Math.hypot(npcTargetPlayer.position[0] - m.position[0], npcTargetPlayer.position[2] - m.position[2])
            if (npDist <= aggroRange) {
              targetKind = 'player'
              targetPlayer = npcTargetPlayer
              targetPos = npcTargetPlayer.position
              targetDist = npDist
              targetLos = true
            }
          }
          if (targetKind === 'none') {
            const wInfo = this.getNpcWeaponInfo(m)
            const followLeashedTooFar = Boolean(
              m.isFollower &&
              m.followerMode === 'follow' &&
              (dist > 18 || (nearestPlayer?.isSprinting && dist > 11))
            )
            if (!followLeashedTooFar) {
              const detectRange = wInfo.kind === 'gun' ? 22 : (m.isFollower ? 18 : 16)
              const scanRadius = (m.isFollower && m.followerMode === 'follow') ? Math.max(detectRange, 28) : detectRange
              let bestHostile = null
              let bestHDist = detectRange
              this._forEachMobNear(m.position[0], m.position[2], scanRadius, (other) => {
                if (!other || other.isDying || other.def.hostile === false) return
                const hd = Math.hypot(other.position[0] - m.position[0], other.position[2] - m.position[2])
                const nearPlayer = m.isFollower && m.followerMode === 'follow' && distSqXZ(other.position[0], other.position[2], px, pz) <= 225
                if ((hd < bestHDist || nearPlayer) && Math.abs(other.position[1] - m.position[1]) < 5.5) {
                  if (hd < 4.5 || this.hasLineOfSight(world, m.position[0], m.position[1] + 1.3, m.position[2], other.position[0], other.position[1] + 0.9, other.position[2])) {
                    if (hd < bestHDist || !bestHostile) {
                      bestHDist = hd
                      bestHostile = other
                    }
                  }
                }
              })
              if (bestHostile) {
                targetKind = 'hostile'
                targetMob = bestHostile
                targetPos = bestHostile.position
                targetDist = bestHDist
                targetLos = true
              }
            }
          }
        }
        m.isAggro = targetKind !== 'none'
      } else if (m.id === 'faceling' && !isRunDim) {
        const fTarget = bestVisiblePlayer || (!nearestPlayer.isCreative ? nearestPlayer : null)
        const arcadeId = BLOCKS.ARCADE_MACHINE
        if (m.facelingState === 'arcade_seek' || m.facelingState === 'arcade_play') {
          const at = m.arcadeTarget
          const chunkLoaded = at && world.getChunk(at.bx >> 4, at.bz >> 4)
          const validMachine = at && arcadeId && (!chunkLoaded || world.getBlock(at.bx, at.by, at.bz) === arcadeId)
          if (!validMachine) {
            m.facelingState = 'idle'
            m.arcadeTarget = null
            m.arcadeCooldown = 5.0
          } else {
            m.isAggro = false
            m.engagedPlayer = false
            if (m.facelingState === 'arcade_play') {
              m.arcadePlayTimer -= dt
              if (m.arcadePlayTimer <= 0) {
                m.facelingState = 'idle'
                m.arcadeTarget = null
                const inArc = world.getBiome(m.position[0], m.position[2]) === 'arcade'
                m.arcadeCooldown = inArc ? (2.5 + Math.random() * 3.5) : (7.0 + Math.random() * 8.0)
              }
            }
          }
        } else if (!fTarget || fTarget.isCreative) {
          m.facelingState = 'idle'
          m.engagedPlayer = false
          m.isAggro = false
          m.stareTimer = 0
          if (m.arcadeCooldown <= 0) {
            const arcSpot = this.findNearbyArcadeMachine(world, m, 20)
            if (arcSpot) {
              m.arcadeTarget = arcSpot
              m.facelingState = 'arcade_seek'
            } else {
              m.arcadeCooldown = 2.5 + Math.random() * 2.0
            }
          }
        } else if (m.facelingState === 'attack') {
          const ftDist = Math.hypot(fTarget.position[0] - m.position[0], fTarget.position[2] - m.position[2])
          targetKind = 'player'
          targetPlayer = fTarget
          targetPos = fTarget.position
          targetDist = ftDist
          targetLos = fTarget === bestVisiblePlayer
          m.isAggro = true
          m.engagedPlayer = true
        } else {
          const ftDist = Math.hypot(fTarget.position[0] - m.position[0], fTarget.position[2] - m.position[2])
          m.isAggro = false
          if (m.facelingState === 'walk_away') {
            if (m.walkAwayTimer <= 0) {
              m.facelingState = 'idle'
              m.followCooldown = 12.0
              m.engagedPlayer = false
              m.fleeTarget = null
            }
          } else {
            if (m.isWatched) {
              m.engagedPlayer = true
              m.stareTimer += dt
              if (m.stareTimer >= m.stareThreshold) {
                m.stareTimer = 0
                if (Math.random() < 0.5) {
                  m.facelingState = 'walk_away'
                  m.walkAwayTimer = 7.0
                  m.fleeTarget = null
                  m.fleeTargetTimer = 0
                  m.isAggro = false
                } else {
                  m.facelingState = 'attack'
                  targetKind = 'player'
                  targetPlayer = fTarget
                  targetPos = fTarget.position
                  targetDist = ftDist
                  targetLos = true
                  m.isAggro = true
                }
              }
            } else if (m.stareTimer > 0) {
              m.stareTimer = Math.max(0, m.stareTimer - dt * 0.55)
            }

            if (m.facelingState === 'idle' && m.arcadeCooldown <= 0) {
              const arcSpot = this.findNearbyArcadeMachine(world, m, 20)
              if (arcSpot) {
                m.arcadeTarget = arcSpot
                m.facelingState = 'arcade_seek'
                m.engagedPlayer = false
              } else {
                m.arcadeCooldown = 2.5 + Math.random() * 2.0
              }
            }

            if (m.facelingState !== 'walk_away' && m.facelingState !== 'attack' && m.facelingState !== 'arcade_seek' && m.followCooldown <= 0) {
              const spotRange = def.spotRange ?? 20
              if ((m.facelingState === 'follow' && ftDist <= (def.runawayDespawnDist ?? 26)) || (ftDist <= spotRange && fTarget === bestVisiblePlayer)) {
                m.facelingState = 'follow'
                m.engagedPlayer = true
                targetPlayer = fTarget
                targetPos = fTarget.position
                targetDist = ftDist
                targetLos = fTarget === bestVisiblePlayer
              } else if (m.facelingState === 'follow') {
                m.facelingState = 'idle'
              }
            }
          }
        }
      } else if (def.stalkPlayer && !wardedByFire && !isRunDim) {
        m.isAggro = false
        if (!Number.isFinite(m.stalkWatchDist)) {
          m.stalkBehaviorPhase = 'observe'
          m.stalkPhaseTimer = 4.5 + Math.random() * 6.5
          m.stalkInspectTimer = 0
          m.stalkWatchAngle = Math.random() * Math.PI * 2
          m.stalkWatchDist = (def.stalkMinDist ?? 5.2) + Math.random() * 4.0
          m.stalkHoverBias = -0.35 + Math.random() * 1.0
          m.stalkCuriousPos = null
          m.stalkCuriousLookPos = null
          m.stalkGlanceYaw = null
          m.stalkGlanceTimer = 0.9 + Math.random() * 2.2
        }
        const stalkCand = bestVisiblePlayer || bestLeashPlayer
        if (!stalkCand || stalkCand.isCreative) {
          m.isStalking = false
          m.stalkBehaviorPhase = 'roam'
        } else {
          const sDist = Math.hypot(stalkCand.position[0] - m.position[0], stalkCand.position[2] - m.position[2])
          const sLos = stalkCand === bestVisiblePlayer
          const engaged =
            (!m.isStalking && sDist <= aggroRange && sLos) ||
            (m.isStalking && sDist <= leashRange) ||
            (m.stalkBehaviorPhase === 'curious' && sDist <= leashRange)
          if (!engaged) {
            m.isStalking = false
            m.stalkBehaviorPhase = 'roam'
          } else {
            let nearbyObservers = 0
            for (let oi = 0; oi < this.mobs.length; oi++) {
              const om = this.mobs[oi]
              if (!om || om === m || om.isDying || !om.def?.stalkPlayer) continue
              if (
                om.stalkBehaviorPhase === 'observe' &&
                distSqXZ(om.position[0], om.position[2], stalkCand.position[0], stalkCand.position[2]) < 144
              ) {
                nearbyObservers++
              }
            }
            if (m.stalkBehaviorPhase !== 'observe' && m.stalkBehaviorPhase !== 'curious') {
              m.stalkBehaviorPhase = 'observe'
              m.stalkPhaseTimer = 5.0 + Math.random() * 7.0
              m.stalkCuriousPos = null
              m.stalkCuriousLookPos = null
            }
            m.stalkWatchAngle = normalizeAngle(m.stalkWatchAngle + dt * 0.11 * (m.uid % 2 === 0 ? 1 : -1))
            if (m.stalkBehaviorPhase === 'observe') {
              const crowdRate = nearbyObservers >= 2 ? (1.0 + (nearbyObservers - 1) * 0.7) : 1.0
              const nearWatchRate = sDist <= (m.stalkWatchDist + 3.0) ? crowdRate : 0.4
              m.stalkPhaseTimer -= dt * nearWatchRate
              if (m.stalkPhaseTimer <= 0) {
                const curiousPick = this.pickFloatingCuriousTarget(world, m, hw, h, stalkCand.position)
                if (curiousPick) {
                  m.stalkBehaviorPhase = 'curious'
                  m.stalkCuriousPos = curiousPick.pos
                  m.stalkCuriousLookPos = curiousPick.lookPos
                  m.stalkInspectTimer = 0
                  m.stalkPhaseTimer = 6.5 + Math.random() * 7.0
                  m.stalkGlanceYaw = null
                  m.stalkGlanceTimer = 0.7 + Math.random() * 1.4
                  m.isStalking = false
                } else {
                  m.stalkPhaseTimer = 4.0 + Math.random() * 4.5
                  m.stalkWatchAngle = Math.random() * Math.PI * 2
                }
              }
              if (m.stalkBehaviorPhase === 'observe') {
                m.isStalking = true
                targetKind = 'player'
                targetPlayer = stalkCand
                targetPos = stalkCand.position
                targetDist = sDist
                targetLos = sLos
              }
            } else if (m.stalkBehaviorPhase === 'curious') {
              m.isStalking = false
              m.stalkPhaseTimer -= dt
              if (!m.stalkCuriousPos || m.stalkPhaseTimer <= 0) {
                if (m.stalkPhaseTimer <= 0 && Math.random() < 0.30) {
                  const nextPick = this.pickFloatingCuriousTarget(world, m, hw, h, stalkCand.position)
                  if (nextPick) {
                    m.stalkCuriousPos = nextPick.pos
                    m.stalkCuriousLookPos = nextPick.lookPos
                    m.stalkInspectTimer = 0
                    m.stalkPhaseTimer = 5.5 + Math.random() * 5.0
                  }
                }
                if (m.stalkPhaseTimer <= 0 || !m.stalkCuriousPos) {
                  m.stalkBehaviorPhase = 'observe'
                  m.stalkCuriousPos = null
                  m.stalkCuriousLookPos = null
                  m.stalkInspectTimer = 0
                  m.stalkGlanceYaw = null
                  m.stalkWatchAngle = Math.random() * Math.PI * 2
                  m.stalkWatchDist = (def.stalkMinDist ?? 5.2) + Math.random() * 4.2
                  m.stalkPhaseTimer = 6.0 + Math.random() * 7.5
                  m.isStalking = true
                  targetKind = 'player'
                  targetPlayer = stalkCand
                  targetPos = stalkCand.position
                  targetDist = sDist
                  targetLos = sLos
                }
              }
            }
          }
        }
      } else if (def.hostile === false || wardedByFire) {
        m.isAggro = false
        m.isStalking = false
        if (senseMode === 'stalk_ambush') {
          m.stalkPhase = 'stalk'
          m.stalkHidePos = null
          m.stalkCornerPos = null
          m.stalkCornerPeeking = false
          m.stalkPeekTilt = 0
          m.stalkPeekDirX = 0
          m.stalkPeekDirZ = 0
          m.stalkPeekHoldTimer = 0
        }
      } else if (senseMode === 'stalk_ambush' && !isRunDim) {
        if (m.id === 'diner_patron' && !isDinerActive) {
          m.stalkPhase = 'stalk'
          m.isAggro = false
          m.stalkHidePos = null
          m.stalkCornerPos = null
          m.stalkCornerPeeking = false
          m.stalkPeekTilt = 0
          targetKind = 'none'
        } else {
        let sp = bestStalkPlayer
        if (m.stalkOwnerId) {
          const ownerPlayer = activePlayers.find((ap) => (ap?.id || 'host') === m.stalkOwnerId) || null
          if (!ownerPlayer) {
            this._removeMobAt(i)
            continue
          }
          if (!ownerPlayer.isCreative && !ownerPlayer.lyingInBed) {
            sp = ownerPlayer
          }
        }
        if (m.flashlightFrozen) {
          m.stalkHidePos = null
          m.stalkCornerPos = null
          m.stalkCornerPeeking = false
          m.stalkPeekTilt = 0
          m.stalkPeekDirX = 0
          m.stalkPeekDirZ = 0
          m.stalkPeekHoldTimer = 0
          m.isAggro = false
          targetKind = 'none'
        } else if (!sp) {
          m.stalkPhase = 'stalk'
          m.stalkHidePos = null
          m.stalkCornerPos = null
          m.stalkCornerPeeking = false
          m.stalkPeekTilt = 0
          m.stalkPeekDirX = 0
          m.stalkPeekDirZ = 0
          m.stalkPeekHoldTimer = 0
          m.isAggro = false
        } else {
          const spDist = bestStalkDist
          const spLos = bestStalkLos
          const spLookDot = bestStalkLookDot
          const spEyeY = sp.position[1] + (sp.eyeHeight ?? 1.62)
          const spLight = this.evaluateLightLevel(world, sp.position[0], sp.position[1] + 0.5, sp.position[2], elapsedTime)
          const spInImpassableLight = impassableLightThreshold > 0 && spLight >= impassableLightThreshold

          let peekSeenByPlayer = false
          if (m.stalkCornerPeeking && (m.stalkPeekDirX !== 0 || m.stalkPeekDirZ !== 0)) {
            const pkX = m.position[0] + m.stalkPeekDirX * 0.62
            const pkY = m.position[1] + h * 0.78
            const pkZ = m.position[2] + m.stalkPeekDirZ * 0.62
            for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
              const ap = activePlayers[pIdx]
              if (!ap || ap.isCreative) continue
              const apEyeY = ap.position[1] + (ap.eyeHeight ?? 1.62)
              const pdx = pkX - ap.position[0]
              const pdy = pkY - apEyeY
              const pdz = pkZ - ap.position[2]
              const pd3 = Math.hypot(pdx, pdy, pdz)
              if (pd3 > 28 || pd3 < 0.2) continue
              const cf = ap.camFront || [0, 0, -1]
              const dot = (cf[0] * pdx + cf[1] * pdy + cf[2] * pdz) / pd3
              if (dot >= 0.62 && this.hasLineOfSight(world, ap.position[0], apEyeY, ap.position[2], pkX, pkY, pkZ)) {
                peekSeenByPlayer = true
                if (m.stalkPeekHoldTimer <= 0) {
                  m.stalkPeekHoldTimer = 0.55 + Math.random() * 0.35
                }
                break
              }
            }
          }

          const gazePlayer = (stalkWatcherPlayer && stalkWatcherDot >= 0.48) ? stalkWatcherPlayer : (spLos ? sp : null)
          const gazeDot = Math.max(spLos ? spLookDot : -1, stalkWatcherDot)
          const lookingToward = Boolean(
            (gazePlayer && gazeDot >= 0.48) ||
            m.isWatched ||
            (peekSeenByPlayer && m.stalkPeekHoldTimer <= 0.12)
          )

          if (m.provokedTimer > 0) {
            m.stalkPhase = 'ambush'
            m.stalkAmbushTimer = Math.max(m.stalkAmbushTimer, 3.0)
            m.stalkHidePos = null
            m.stalkCornerPos = null
            m.stalkCornerPeeking = false
            m.stalkPeekTilt = 0
            m.stalkPeekDirX = 0
            m.stalkPeekDirZ = 0
          } else if (lookingToward) {
            const jc = def.jumpscare || {}
            const jsTargetPid = sp.id || 'host'
            const playerJsReady = ((this._jumpscareCooldownByPlayer?.get(jsTargetPid) || 0) <= 0)
            const canJumpscare = Boolean(
              m.stalkPhase !== 'hide' &&
              m.stalkPhase !== 'jumpscare' &&
              spLos &&
              spLookDot >= 0.72 &&
              spDist <= (jc.maxDistance ?? 22) &&
              (!sp.isCreative || allowCreativeTarget) &&
              !sp.lyingInBed &&
              !m.flashlightFrozen &&
              m.stalkJumpscareCooldown <= 0 &&
              playerJsReady
            )
            if (canJumpscare && Math.random() < (jc.chance ?? 0.25)) {
              const jsDur = jc.duration ?? 0.62
              const jsDmg = jc.damage ?? 3
              m.stalkPhase = 'jumpscare'
              m.stalkJumpscareTargetId = jsTargetPid
              m.stalkJumpscareTimer = jsDur
              m.stalkJumpscareCooldown = jc.cooldown ?? 20
              if ((jc.playerCooldown ?? 0) > 0 && this._jumpscareCooldownByPlayer) {
                this._jumpscareCooldownByPlayer.set(jsTargetPid, jc.playerCooldown)
              }
              m.stalkCornerPeeking = false
              m.stalkPeekTilt = 0
              m.stalkPeekDirX = 0
              m.stalkPeekDirZ = 0
              m.stalkPeekHoldTimer = 0
              m.stalkHidePos = null
              m.isAggro = false
              m.staticBurstTimer = Math.max(m.staticBurstTimer || 0, jsDur + 0.15)
              m.staticBurstDuration = Math.max(jsDur + 0.15, m.staticBurstDuration || 0.75)
              this._anchorStalkerJumpscare(m, sp, jc.distanceInFront ?? 1.15)
              if (audio || this.onNetworkSound) {
                const customScare = resolveMobSoundKey(def.sounds?.jumpscare)
                if (customScare) {
                  this._play3D(audio, customScare, m.position, { volume: 0.96, pitchMin: 0.93, pitchMax: 1.07, maxDistance: 24 })
                } else {
                  const scareAggro = resolveMobSoundKey(def.sounds?.aggro) || 'stalker_aggro'
                  const scareAtk = resolveMobSoundKey(def.sounds?.attack) || 'stalker_attack'
                  this._play3D(audio, scareAggro, m.position, { volume: 1.0, pitchMin: 0.92, pitchMax: 1.08, maxDistance: 24 })
                  this._play3D(audio, scareAtk, m.position, { volume: 0.95, pitchMin: 0.85, pitchMax: 1.05, maxDistance: 24 })
                  this._play3D(audio, def.sounds?.staticGlitch || 'feed_glitch', m.position, { volume: 0.92, pitchMin: 0.72, pitchMax: 1.24, maxDistance: 24 })
                }
              }
              if (jsDmg > 0 && !sp.isCreative) {
                if (sp.isLocal && sp.player) {
                  const dealt = sp.player.applyDamage(jsDmg, 0, true)
                  if (dealt > 0) {
                    if (multiplayerContext?.onLocalPlayerHurt) multiplayerContext.onLocalPlayerHurt()
                    else if (audio) {
                      const hurtKey = (sp.player?.isUnderwater && sp.player?.submergedFluidId !== 'lava') ? 'player_hurt_underwater' : 'player_hurt'
                      audio.play(hurtKey, { volume: 0.78, pitchMin: 0.95, pitchMax: 1.08 })
                    }
                  }
                } else if (multiplayerContext?.onDamageRemotePlayer) {
                  multiplayerContext.onDamageRemotePlayer(sp.id, jsDmg, [0, 0, 0], null, m.position, { bypassInvuln: true })
                }
              }
              multiplayerContext?.onStalkerJumpscare?.(sp.id || 'host', { duration: jsDur, intensity: 1.0 })
            } else if (def.jumpscare?.despawnAfter !== false) {
              if (m.stalkOwnerId && !isRunDim && m.provokedTimer <= 0 && spDist > 2.4) {
                const departPos = [m.position[0], m.position[1], m.position[2]]
                if (particles) {
                  particles.spawnEffect('smoke_puff', [departPos[0], departPos[1] + h * 0.5, departPos[2]])
                  particles.spawnEffect('electrical_spark', [departPos[0], departPos[1] + h * 0.5, departPos[2]], { count: 4 })
                }
                if (audio || this.onNetworkSound) {
                  this._play3D(audio, def.sounds?.retreat || def.sounds?.idle || 'stalker_idle', departPos, {
                    volume: 0.62,
                    pitchMin: 0.88,
                    pitchMax: 1.06,
                  })
                }
                this._setStalkerCooldown(m.stalkOwnerId, def, world, sp)
                this._removeMobAt(i)
                continue
              }
              if (m.stalkPhase === 'ambush' && spDist > 2.4) {
                m.stalkAmbushCooldown = 14.0 + Math.random() * 12.0
                m.stalkAmbushTimer = 0
              }
              m.stalkCornerPeeking = false
              m.stalkPeekTilt = 0
              m.stalkPeekDirX = 0
              m.stalkPeekDirZ = 0
              m.stalkPeekHoldTimer = 0
              const coverAnchor = gazePlayer || sp
              const gEyeY = coverAnchor.position[1] + (coverAnchor.eyeHeight ?? 1.62)
              let teleportedOut = false
              if (m.stalkHideTeleportCooldown <= 0) {
                const retreatSpot = this.findDarkCornerPeekSpot(
                  world, m,
                  coverAnchor.position[0], gEyeY, coverAnchor.position[2],
                  hw, h,
                  impassableLightThreshold || 0.50, elapsedTime,
                  { radius: 18, minDist: 5.5, maxDist: 18.0, idealDist: 10.5, requireUnseenByPlayers: true, activePlayers }
                )
                if (retreatSpot?.pos) {
                  const tpDist = Math.hypot(retreatSpot.pos[0] - m.position[0], retreatSpot.pos[2] - m.position[2])
                  if (tpDist >= 1.5) {
                    const departPos = [m.position[0], m.position[1], m.position[2]]
                    m.position[0] = retreatSpot.pos[0]
                    m.position[1] = retreatSpot.pos[1]
                    m.position[2] = retreatSpot.pos[2]
                    m.renderY = retreatSpot.pos[1]
                    m.velocity[0] = 0
                    m.velocity[1] = 0
                    m.velocity[2] = 0
                    m.bfsTarget = null
                    m.isAggro = false
                    const hideYaw = Math.atan2(sp.position[0] - m.position[0], sp.position[2] - m.position[2])
                    m.yaw = hideYaw
                    m.headYaw = hideYaw
                    m.stalkPhase = 'hide'
                    m.stalkHidePos = retreatSpot.pos
                    m.stalkHideTimer = 2.0 + Math.random() * 2.0
                    m.stalkHideTeleportCooldown = 2.4
                    m.stalkSnapCooldown = Math.max(m.stalkSnapCooldown, 2.2)
                    m.stalkCornerPos = null
                    m.stalkCornerTimer = 0
                    m._cctvInit = false
                    m.staticBurstTimer = Math.max(m.staticBurstTimer || 0, 0.42)
                    m.staticBurstDuration = Math.max(0.42, m.staticBurstDuration || 0.42)
                    if ((audio || this.onNetworkSound) && m.stalkPeekSoundCooldown <= 0) {
                      m.stalkPeekSoundCooldown = 3.5
                      this._play3D(audio, def.sounds?.retreat || def.sounds?.idle || 'stalker_idle', departPos, {
                        volume: 0.58,
                        pitchMin: 0.90,
                        pitchMax: 1.06,
                      })
                    }
                    teleportedOut = true
                  }
                }
              }
              const hideDist = m.stalkHidePos
                ? Math.hypot(m.stalkHidePos[0] - m.position[0], m.stalkHidePos[2] - m.position[2])
                : Infinity
              if (!teleportedOut && (m.stalkPhase !== 'hide' || !m.stalkHidePos || (hideDist < 1.15 && m.stalkHideTimer < 2.2))) {
                const cover = this.findCoverBehindWall(
                  world, m,
                  coverAnchor.position[0], gEyeY, coverAnchor.position[2],
                  hw, h,
                  impassableLightThreshold, elapsedTime
                )
                m.stalkPhase = 'hide'
                m.stalkHidePos = cover
                m.stalkHideTimer = 2.8 + Math.random() * 2.8
                m.bfsTarget = null
                m.isAggro = false
                if (cover && (audio || this.onNetworkSound) && m.stalkPeekSoundCooldown <= 0) {
                  m.stalkPeekSoundCooldown = 7.5
                  this._play3D(audio, def.sounds?.idle || 'stalker_idle', m.position, {
                    volume: 0.42,
                    pitchMin: 0.86,
                    pitchMax: 0.98,
                  })
                }
              }
            }
          } else if (m.id === 'diner_patron' && m.stalkPhase !== 'hide' && m.stalkPhase !== 'jumpscare') {
            // Sporadic movement state machine: pause, creep, lurch, flank (runs in both stalk & ambush)
            m._dinerMoveTimer = (m._dinerMoveTimer || 0) - dt
            if (!m._dinerMoveMode || m._dinerMoveTimer <= 0) {
              const r = Math.random()
              if (r < 0.25) {
                m._dinerMoveMode = 'pause'
                m._dinerMoveTimer = 1.4 + Math.random() * 2.2
              } else if (r < 0.55) {
                m._dinerMoveMode = 'creep'
                m._dinerMoveTimer = 2.0 + Math.random() * 2.0
              } else if (r < 0.75) {
                m._dinerMoveMode = 'lurch'
                m._dinerMoveTimer = 0.65 + Math.random() * 0.60
              } else {
                m._dinerMoveMode = 'flank'
                m._dinerMoveTimer = 1.8 + Math.random() * 1.6
                m._dinerFlankSign = Math.random() < 0.5 ? -1 : 1
              }
            }
            if (!Number.isFinite(m._dinerTeleportCooldown)) {
              m._dinerTeleportCooldown = 2.5 + Math.random() * 6.0
            }
            if (!Number.isFinite(m._dinerCreakCooldown)) {
              m._dinerCreakCooldown = 4.0 + Math.random() * 7.0
            }
            // Unseen unpredictable teleports (ambush behind, lateral reposition, or pull back)
            if (!lookingToward && !m.isWatched && !spLos && m._dinerTeleportCooldown <= 0) {
              const tr = Math.random()
              let tpOpts
              if (tr < 0.50) {
                tpOpts = { minDist: 3.8, maxDist: 10.5, idealDist: 5.8, preferBehind: true }
              } else if (tr < 0.80) {
                tpOpts = { minDist: 6.0, maxDist: 14.0, idealDist: 9.0, preferBehind: false }
              } else {
                tpOpts = { minDist: 11.0, maxDist: 18.0, idealDist: 14.5, preferBehind: false }
              }
              const tpSpot = this._findDinerPatronTeleportSpot(world, m, sp.position[0], spEyeY, sp.position[2], hw, h, {
                ...tpOpts,
                minPatronSep: 2.8,
                requireUnseen: true,
                camFront: sp.camFront || null,
                activePlayers,
                affectCreative: Boolean(def.jumpscare?.affectCreative),
              })
              if (tpSpot && Math.hypot(tpSpot[0] - m.position[0], tpSpot[2] - m.position[2]) >= 2.4) {
                m.position[0] = tpSpot[0]
                m.position[1] = tpSpot[1]
                m.position[2] = tpSpot[2]
                m.renderY = tpSpot[1]
                m.velocity[0] = 0
                m.velocity[1] = 0
                m.velocity[2] = 0
                m.bfsTarget = null
                const tpYaw = Math.atan2(sp.position[0] - m.position[0], sp.position[2] - m.position[2])
                m.yaw = tpYaw
                m.headYaw = tpYaw
                // Randomize post-teleport behavior so player never knows if it will rush, flank, or just stare
                const postR = Math.random()
                if (postR < 0.30) {
                  m._dinerMoveMode = 'pause'
                  m._dinerMoveTimer = 1.6 + Math.random() * 2.2
                  m.stalkPhase = 'stalk'
                } else if (postR < 0.58) {
                  m._dinerMoveMode = 'creep'
                  m._dinerMoveTimer = 2.2 + Math.random() * 1.8
                  m.stalkPhase = 'ambush'
                  m.stalkAmbushTimer = 4.5 + Math.random() * 2.5
                } else if (postR < 0.80) {
                  m._dinerMoveMode = 'flank'
                  m._dinerMoveTimer = 2.0 + Math.random() * 1.5
                  m._dinerFlankSign = Math.random() < 0.5 ? -1 : 1
                  m.stalkPhase = 'stalk'
                } else {
                  m._dinerMoveMode = 'lurch'
                  m._dinerMoveTimer = 0.8 + Math.random() * 0.6
                  m.stalkPhase = 'ambush'
                  m.stalkAmbushTimer = 4.0 + Math.random() * 2.0
                }
                m._dinerTeleportCooldown = 3.5 + Math.random() * 5.5
                m.staticBurstTimer = Math.max(m.staticBurstTimer || 0, 0.28)
                m.staticBurstDuration = Math.max(0.28, m.staticBurstDuration || 0.28)
                if (audio || this.onNetworkSound) {
                  this._play3D(audio, def.sounds?.staticGlitch || 'diner_patron_shift', m.position, {
                    volume: 0.48,
                    pitchMin: 0.84,
                    pitchMax: 1.12,
                    maxDistance: 20,
                  })
                }
              } else {
                m._dinerTeleportCooldown = 2.0 + Math.random() * 2.0
              }
            }
            // Occasional subtle joint creak while moving unseen nearby
            if (!m.isWatched && m._dinerMoveMode !== 'pause' && spDist <= 14.0 && m._dinerCreakCooldown <= 0) {
              m._dinerCreakCooldown = 5.0 + Math.random() * 7.0
              const creakSound = resolveMobSoundKey(def.sounds?.creak)
              if (creakSound && (audio || this.onNetworkSound)) {
                this._play3D(audio, creakSound, m.position, {
                  volume: 0.36,
                  pitchMin: 0.85,
                  pitchMax: 1.18,
                  maxDistance: 16,
                })
              }
            }
            m.stalkCornerPeeking = false
            m.stalkPeekTilt = 0
            m.stalkPeekDirX = 0
            m.stalkPeekDirZ = 0
          } else if (m.stalkPhase === 'hide') {
            m.stalkCornerPeeking = false
            m.stalkPeekTilt = 0
            m.stalkPeekDirX = 0
            m.stalkPeekDirZ = 0
            if (spDist > 18 || (!spLos && m.stalkHideTimer <= 0)) {
              m.stalkPhase = 'stalk'
              m.stalkHidePos = null
              m.stalkCornerPos = null
              m.stalkCornerTimer = 0
              m.stalkFollowHoldDist = 5.0 + Math.random() * 4.5
              m.bfsTarget = null
            }
          } else if (m.stalkPhase === 'ambush') {
            m.stalkCornerPeeking = false
            m.stalkPeekTilt = 0
            m.stalkPeekDirX = 0
            m.stalkPeekDirZ = 0
            if (m.stalkAmbushTimer <= 0 || spDist > (def.aggroRange ?? 42) || (spInImpassableLight && spDist > 3.2)) {
              if (m.stalkOwnerId && !isRunDim && m.provokedTimer <= 0) {
                if (particles) {
                  particles.spawnEffect('smoke_puff', [m.position[0], m.position[1] + h * 0.5, m.position[2]])
                }
                this._setStalkerCooldown(m.stalkOwnerId, def, world, sp)
                this._removeMobAt(i)
                continue
              }
              m.stalkPhase = 'stalk'
              m.stalkAmbushCooldown = 10.0 + Math.random() * 10.0
              m.stalkCornerPos = null
              m.stalkCornerTimer = 0
              m.bfsTarget = null
            }
          } else {
            m.stalkPhase = 'stalk'
            // Ambush when tracked player is not looking and not sheltered inside bright impassable light
            if (
              m.stalkAmbushCooldown <= 0 &&
              !spInImpassableLight &&
              (!spLos || spLookDot < 0.16) &&
              spDist >= 2.3 &&
              spDist <= 15.0
            ) {
              if (Math.random() < 0.65) {
                m.stalkPhase = 'ambush'
                m.stalkAmbushTimer = 5.0 + Math.random() * 3.0
                m.stalkCornerPeeking = false
                m.stalkPeekTilt = 0
                m.stalkPeekDirX = 0
                m.stalkPeekDirZ = 0
                m.bfsTarget = null
              } else {
                m.stalkAmbushCooldown = 4.0 + Math.random() * 4.5
                m.stalkFollowHoldDist = 3.8 + Math.random() * 3.8
              }
            }
            if (m.stalkPhase === 'stalk') {
              if (m.id === 'diner_patron') {
                m.stalkCornerPeeking = false
                m.stalkPeekTilt = 0
                m.stalkPeekDirX = 0
                m.stalkPeekDirZ = 0
              } else {
              const cornerMovedTooFar = Boolean(
                m.stalkCornerPos &&
                distSqXZ(sp.position[0], sp.position[2], m.stalkCornerPos[0], m.stalkCornerPos[2]) > 240.25
              )
              if (m.stalkCornerTimer <= 0 || !m.stalkCornerPos || cornerMovedTooFar) {
                const cornerSpot = this.findDarkCornerPeekSpot(
                  world, m,
                  sp.position[0], spEyeY, sp.position[2],
                  hw, h,
                  impassableLightThreshold || 0.50, elapsedTime,
                  { radius: 13 }
                )
                m.stalkCornerPos = cornerSpot ? cornerSpot.pos : null
                m.stalkCornerIsTrueCorner = Boolean(cornerSpot?.isCorner)
                m.stalkCornerTimer = 1.4 + Math.random() * 1.1
              }

              const cornerDist = m.stalkCornerPos
                ? Math.hypot(m.stalkCornerPos[0] - m.position[0], m.stalkCornerPos[2] - m.position[2])
                : Infinity
              const inLitCellNow = impassableLightThreshold > 0 && m.lightLevel >= impassableLightThreshold
              const wantsCornerSnap = Boolean(
                !lookingToward &&
                !spLos &&
                !m.isWatched &&
                m.stalkSnapCooldown <= 0 &&
                spDist <= (def.aggroRange ?? 42) &&
                (inLitCellNow || spDist > 13.5 || (cornerDist > 3.2 && Math.random() < 0.45))
              )
              if (wantsCornerSnap) {
                const snapSpot = this.findDarkCornerPeekSpot(
                  world, m,
                  sp.position[0], spEyeY, sp.position[2],
                  hw, h,
                  impassableLightThreshold || 0.50, elapsedTime,
                  { radius: 13, minDist: 4.0, maxDist: 14.5, idealDist: 7.5, requireUnseenByPlayers: true, activePlayers }
                )
                if (snapSpot?.pos) {
                  const snapMoveDist = Math.hypot(snapSpot.pos[0] - m.position[0], snapSpot.pos[2] - m.position[2])
                  if (snapMoveDist >= 2.2) {
                    m.position[0] = snapSpot.pos[0]
                    m.position[1] = snapSpot.pos[1]
                    m.position[2] = snapSpot.pos[2]
                    m.renderY = snapSpot.pos[1]
                    m.velocity[0] = 0
                    m.velocity[1] = 0
                    m.velocity[2] = 0
                    m.bfsTarget = null
                    const snapYaw = Math.atan2(sp.position[0] - m.position[0], sp.position[2] - m.position[2])
                    m.yaw = snapYaw
                    m.headYaw = snapYaw
                    m.stalkCornerPos = snapSpot.pos
                    m.stalkCornerIsTrueCorner = Boolean(snapSpot.isCorner)
                    m.stalkCornerTimer = 1.6
                    m.stalkSnapCooldown = 2.4 + Math.random() * 2.2
                    m._cctvInit = false
                    m.staticBurstTimer = Math.max(m.staticBurstTimer || 0, 0.24)
                    m.staticBurstDuration = Math.max(0.24, m.staticBurstDuration || 0.24)
                  }
                }
              }
              }

              const curCornerDist = m.stalkCornerPos
                ? Math.hypot(m.stalkCornerPos[0] - m.position[0], m.stalkCornerPos[2] - m.position[2])
                : Infinity
              if (m.id !== 'diner_patron') {
                if (curCornerDist <= 1.55 || !m.stalkCornerPos || spDist <= 14.0) {
                  this._evaluateStalkerCornerPeek(world, m, sp, h)
                } else {
                  m.stalkCornerPeeking = false
                  m.stalkPeekTilt = 0
                  m.stalkPeekDirX = 0
                  m.stalkPeekDirZ = 0
                }
              }
            }
          }

          if (m.stalkPhase === 'ambush') {
            targetKind = 'player'
            targetPlayer = sp
            targetPos = sp.position
            targetDist = spDist
            targetLos = spLos
            m.isAggro = true
          } else if (m.stalkPhase === 'hide') {
            targetKind = 'stalk_hide'
            targetPlayer = sp
            targetPos = m.stalkHidePos || sp.position
            targetDist = m.stalkHidePos
              ? Math.hypot(m.stalkHidePos[0] - m.position[0], m.stalkHidePos[2] - m.position[2])
              : spDist
            targetLos = Boolean(
              m.stalkHidePos &&
              this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], m.stalkHidePos[0], m.stalkHidePos[2], hw)
            )
            m.isAggro = false
          } else {
            targetKind = 'stalk'
            targetPlayer = sp
            targetPos = m.stalkCornerPos || sp.position
            targetDist = m.stalkCornerPos
              ? Math.hypot(m.stalkCornerPos[0] - m.position[0], m.stalkCornerPos[2] - m.position[2])
              : spDist
            targetLos = Boolean(
              m.stalkCornerPos
                ? this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], m.stalkCornerPos[0], m.stalkCornerPos[2], hw)
                : spLos
            )
            m.isAggro = false
          }
        }
        }
      } else if (senseMode === 'spider_ambush' && !isRunDim) {
        const sp = bestStalkPlayer
        if (!sp) {
          m.spiderPhase = 'stalk'
          m.spiderHidePos = null
          m.spiderStareTimer = 0
          m.isAggro = false
          m.isLungePrep = false
        } else {
          const spDist3D = Math.hypot(
            sp.position[0] - m.position[0],
            (sp.position[1] + 0.9) - (m.position[1] + h * 0.5),
            sp.position[2] - m.position[2]
          )
          const spLos = bestStalkLos
          const spLookDot = bestStalkLookDot
          const gazePlayer = (stalkWatcherPlayer && stalkWatcherDot >= 0.34) ? stalkWatcherPlayer : (spLos ? sp : null)
          const gazeDot = Math.max(spLos ? spLookDot : -1, stalkWatcherDot)
          const spottedPeriph = Boolean(gazePlayer && gazeDot >= 0.34)
          const spottedDirect = Boolean(gazePlayer && gazeDot >= 0.72)

          if (spottedDirect && flashIntensity < 0.3) {
            m.spiderStareTimer += dt
          } else {
            m.spiderStareTimer = Math.max(0, m.spiderStareTimer - dt * 1.4)
          }

          if (m.spiderPhase === 'lunge') {
            const lCfg = def.lunge || {}
            const attachRange = lCfg.faceGrabAttachRange ?? 1.95
            const spEyeY = sp.position[1] + (sp.eyeHeight ?? 1.62)
            const grabDist = Math.hypot(
              sp.position[0] - m.position[0],
              spEyeY - (m.position[1] + h * 0.5),
              sp.position[2] - m.position[2]
            )
            if (
              m.lungeWillGrab &&
              !sp.isCreative &&
              !sp.lyingInBed &&
              m.lungeAirTimer > 0 &&
              grabDist <= attachRange &&
              this.attachRecluseToFace(m, sp, audio, world)
            ) {
              m.animTime += dt
              const assets = this.getEntityAssets(def)
              const targetAnimState = this._resolveLocomotionAnimState(m, def, assets, def.animations || null, 0, false)
              updateAnimationController(m.animCtrl, targetAnimState, dt, 0, def.speed ?? 3.2)
              if (m.molangCtx) {
                m.molangCtx.lifeTime += dt
                m.molangCtx.animTime = m.animCtrl.stateTime
                m.molangCtx.isAggro = 1
              }
              continue
            } else if (m.lungeAirTimer <= 0 || m.climbAttached || m.onGround) {
              m.spiderPhase = m.provokedTimer > 0 ? 'stalk' : 'evade'
              m.lungeAirTimer = 0
              m.lungeWillGrab = false
              m.isAggro = m.provokedTimer > 0
              if (m.spiderPhase === 'evade') {
                const gEyeY = sp.position[1] + (sp.eyeHeight ?? 1.62)
                m.spiderHidePos = this.findSpiderCover(world, m, sp.position[0], gEyeY, sp.position[2], hw, h)
                m.spiderHideTimer = 2.4 + Math.random() * 1.6
              }
            }
          } else if (m.spiderPhase === 'lunge_prep') {
            m.isLungePrep = true
            m.lungePrepTimer -= dt
            m.isAggro = true
            if (m.lungePrepTimer <= 0) {
              m.isLungePrep = false
              const lCfg = def.lunge || {}
              const lSpeed = lCfg.speed ?? 14.5
              const grabChance = Math.max(0, Math.min(1, lCfg.faceGrabChance ?? 0.45))
              m.lungeWillGrab = Boolean(
                !sp.isCreative &&
                !sp.lyingInBed &&
                !this.getFaceGrabMobForPlayer(sp.id || 'host') &&
                Math.random() < grabChance
              )
              const lTargetY = sp.position[1] + (m.lungeWillGrab ? (sp.eyeHeight ?? 1.62) : 0.95)
              const lDx = sp.position[0] - m.position[0]
              const lDy = lTargetY - (m.position[1] + h * 0.5)
              const lDz = sp.position[2] - m.position[2]
              const lD3 = Math.hypot(lDx, lDy, lDz) || 1
              const arcY = lDy < -1.0 ? 0.65 : Math.min(4.2, lD3 * 0.42)
              m.velocity[0] = (lDx / lD3) * lSpeed
              m.velocity[1] = (lDy / lD3) * lSpeed + arcY
              m.velocity[2] = (lDz / lD3) * lSpeed
              m.climbAttached = false
              m.climbNormal[0] = 0
              m.climbNormal[1] = 1
              m.climbNormal[2] = 0
              m.onGround = false
              m.climbCooldown = 0.34
              m.lungeAirTimer = 0.72
              m.lungeCooldown = lCfg.cooldown ?? 3.4
              m.spiderPhase = 'lunge'
              m.climbForward[0] = lDx / lD3
              m.climbForward[1] = 0
              m.climbForward[2] = lDz / lD3
              m.yaw = Math.atan2(lDx, lDz)
              m.headYaw = m.yaw
              if (audio || this.onNetworkSound) {
                this._play3D(audio, def.sounds?.attack || 'recluse_attack', m.position, {
                  volume: 0.78,
                  pitchMin: 0.95,
                  pitchMax: 1.08,
                })
              }
            }
          } else {
            m.isLungePrep = false
            const lCfg = def.lunge || {}
            const lMin = lCfg.minRange ?? 2.3
            const lMax = lCfg.maxRange ?? 7.8
            const isElevatedAbove = m.position[1] > sp.position[1] + 2.0
            const torsoLos = spDist3D <= lMax && this.hasLineOfSight(
              world,
              m.position[0], m.position[1] + h * 0.5, m.position[2],
              sp.position[0], sp.position[1] + 1.0, sp.position[2]
            )
            const canAmbushLunge =
              torsoLos &&
              m.lungeCooldown <= 0 &&
              spDist3D >= lMin &&
              spDist3D <= lMax &&
              (spLookDot < 0.35 || isElevatedAbove || spDist3D <= 3.6 || m.provokedTimer > 0)

            if (canAmbushLunge && m.climbAttached) {
              m.spiderPhase = 'lunge_prep'
              m.lungePrepTimer = lCfg.prepTime ?? 0.24
              m.isLungePrep = true
              m.isAggro = true
              if (audio || this.onNetworkSound) {
                this._play3D(audio, def.sounds?.aggro || 'recluse_aggro', m.position, {
                  volume: 0.45,
                  pitchMin: 0.96,
                  pitchMax: 1.10,
                })
              }
            } else if (m.provokedTimer > 0) {
              m.spiderPhase = 'stalk'
              m.isAggro = true
            } else if (spottedPeriph && spDist3D > 3.6) {
              m.spiderPhase = 'evade'
              m.isAggro = false
              const hideDist = m.spiderHidePos
                ? Math.hypot(m.spiderHidePos[0] - m.position[0], m.spiderHidePos[2] - m.position[2])
                : Infinity
              if (!m.spiderHidePos || (hideDist < 1.1 && m.spiderHideTimer <= 0)) {
                const gEyeY = gazePlayer.position[1] + (gazePlayer.eyeHeight ?? 1.62)
                m.spiderHidePos = this.findSpiderCover(world, m, gazePlayer.position[0], gEyeY, gazePlayer.position[2], hw, h)
                m.spiderHideTimer = 2.2 + Math.random() * 1.8
              }
            } else if (m.spiderPhase === 'evade') {
              if (!spottedPeriph && (m.spiderHideTimer <= 0 || spDist3D > 16)) {
                m.spiderPhase = 'stalk'
                m.spiderHidePos = null
              }
            } else {
              m.spiderPhase = 'stalk'
              m.isAggro = false
            }
          }

          if (m.spiderPhase === 'lunge' || m.spiderPhase === 'lunge_prep') {
            targetKind = 'player'
            targetPlayer = sp
            targetPos = sp.position
            targetDist = bestStalkDist
            targetLos = spLos
          } else if (m.spiderPhase === 'evade') {
            targetKind = 'stalk_hide'
            targetPlayer = sp
            targetPos = m.spiderHidePos || sp.position
            targetDist = m.spiderHidePos
              ? Math.hypot(m.spiderHidePos[0] - m.position[0], m.spiderHidePos[2] - m.position[2])
              : bestStalkDist
            targetLos = false
          } else {
            targetKind = 'stalk'
            targetPlayer = sp
            targetPos = sp.position
            targetDist = bestStalkDist
            targetLos = spLos
          }
        }
      } else if (senseMode === 'gaze_rush') {
        const gTarget = m.mawAwakened ? (bestEligiblePlayer || bestLeashPlayer) : null
        if (gTarget) {
          targetKind = 'player'
          targetPlayer = gTarget
          targetPos = gTarget.position
          targetDist = Math.hypot(targetPos[0] - m.position[0], targetPos[2] - m.position[2])
          targetLos = gTarget === bestVisiblePlayer
          m.isAggro = true
          m.lastKnownTargetPos = [targetPos[0], targetPos[1], targetPos[2]]
          m.lostSightTimer = def.loseSightTime ?? 14.0
        } else {
          m.isAggro = false
        }
      } else {
        const playerCand = bestEligiblePlayer
        const pCandDist = playerCand ? bestEligibleDist : Infinity
        let bestNpc = null
        let bestNpcDist = aggroRange
        if (!isRunDim) {
          this._forEachMobNear(m.position[0], m.position[2], aggroRange, (other) => {
            if (!other || other.isDying || other.id !== 'npc') return
            const ndx = other.position[0] - m.position[0]
            const ndz = other.position[2] - m.position[2]
            const nd = Math.hypot(ndx, ndz)
            if (nd < bestNpcDist && Math.abs(other.position[1] - m.position[1]) < 4.5) {
              const npcLos = this.hasLineOfSight(world, m.position[0], m.position[1] + h * 0.65, m.position[2], other.position[0], other.position[1] + 1.1, other.position[2])
              if (senseMode === 'sound') {
                if ((nd < 4.5 || m.provokedTimer > 0) && npcLos) {
                  bestNpcDist = nd
                  bestNpc = other
                }
              } else {
                const toNpcDot = (ndx * mobFwdX + ndz * mobFwdZ) / (nd || 1)
                if (npcLos && (toNpcDot >= visionFovDot || nd < 3.2 || m.provokedTimer > 0)) {
                  bestNpcDist = nd
                  bestNpc = other
                }
              }
            }
          })
        }

        if (playerCand && (!bestNpc || pCandDist <= bestNpcDist + 1.5)) {
          targetKind = 'player'
          targetPlayer = playerCand
          targetPos = playerCand.position
          targetDist = pCandDist
          targetLos = playerCand === bestVisiblePlayer
          m.isAggro = true
          m.isSearchingLastKnown = false
          m.lastKnownTargetPos = [targetPos[0], targetPos[1], targetPos[2]]
          m.lostSightTimer = def.loseSightTime ?? 4.5
          m.patrolTarget = null
          m.patrolPauseTimer = 0
          m.alertSearchTimer = 0
          m.searchSweepCenter = null
          m.searchSweepPos = null
          if (senseMode === 'sound') {
            m.investigatePos = [targetPos[0], targetPos[1], targetPos[2]]
            m.investigateTimer = Math.max(m.investigateTimer, def.loseSightTime ?? 8.5)
            m.investigateUrgent = true
          }
          if (!wasAggro && def.packAlertOnSight && def.groupId) {
            this.provokeGroup(def.groupId, m.position, def.groupAggroRadius ?? 16, def.groupProvokeDuration ?? 18)
          }
        } else if (bestNpc) {
          targetKind = 'npc'
          targetMob = bestNpc
          targetPos = bestNpc.position
          targetDist = bestNpcDist
          targetLos = true
          m.isAggro = true
          m.isSearchingLastKnown = false
          m.lastKnownTargetPos = [targetPos[0], targetPos[1], targetPos[2]]
          m.lostSightTimer = def.loseSightTime ?? 4.5
          m.patrolTarget = null
          m.patrolPauseTimer = 0
          m.alertSearchTimer = 0
          m.searchSweepCenter = null
          m.searchSweepPos = null
        } else if (m.investigateTimer > 0 && m.investigateUrgent && m.investigatePos) {
          targetKind = 'sound'
          targetPos = m.investigatePos
          targetDist = Math.hypot(m.investigatePos[0] - m.position[0], m.investigatePos[2] - m.position[2])
          targetLos = false
          m.isAggro = true
          if (targetDist <= 1.55) {
            m.lastKnownTargetPos = [m.investigatePos[0], m.investigatePos[1], m.investigatePos[2]]
            m.searchSweepCenter = [m.investigatePos[0], m.investigatePos[1], m.investigatePos[2]]
            m.searchSweepPos = null
            m.searchSweepTimer = 0
            m.investigateUrgent = false
            m.investigateTimer = 0
            m.investigatePos = null
            m.alertSearchTimer = 0
            m.lostSightTimer = Math.max(m.lostSightTimer || 0, def.loseSightTime ?? 6.5)
          }
        } else if (isRunDim && bestLeashPlayer) {
          targetKind = 'player'
          targetPlayer = bestLeashPlayer
          targetPos = bestLeashPlayer.position
          targetDist = bestLeashDist
          targetLos = true
          m.isAggro = true
        } else if (
          (wasAggro || wasSearchingLastKnown || senseMode === 'sound') &&
          m.lastKnownTargetPos &&
          m.lostSightTimer > 0 &&
          (!bestLeashPlayer || bestLeashDist <= leashRange)
        ) {
          if (senseMode === 'sound' || def.searchAtLastKnown) {
            if (!m.searchSweepCenter) {
              const lDist = Math.hypot(m.lastKnownTargetPos[0] - m.position[0], m.lastKnownTargetPos[2] - m.position[2])
              if (lDist <= 1.55) {
                m.searchSweepCenter = [m.lastKnownTargetPos[0], m.lastKnownTargetPos[1], m.lastKnownTargetPos[2]]
                m.searchSweepPos = null
                m.searchSweepTimer = 0
              }
            }
            if (m.searchSweepCenter) {
              const sDist = m.searchSweepPos
                ? Math.hypot(m.searchSweepPos[0] - m.position[0], m.searchSweepPos[2] - m.position[2])
                : Infinity
              if (!m.searchSweepPos || m.searchSweepTimer <= 0 || sDist <= 1.35) {
                m.searchSweepPos = this.pickMemorySweepTarget(
                  world,
                  m,
                  m.searchSweepCenter[0],
                  m.searchSweepCenter[1],
                  m.searchSweepCenter[2],
                  hw,
                  h
                )
                m.searchSweepTimer = 3.2
                m.bfsTarget = null
                m.bfsTimer = 0
              }
              targetPos = m.searchSweepPos || m.lastKnownTargetPos
            } else {
              targetPos = m.lastKnownTargetPos
            }
            targetKind = 'memory'
            targetDist = Math.hypot(targetPos[0] - m.position[0], targetPos[2] - m.position[2])
            targetLos = false
            if (senseMode === 'sound') {
              m.isAggro = true
              m.isSearchingLastKnown = false
            } else {
              m.isAggro = false
              m.isSearchingLastKnown = true
              if (!wasSearchingLastKnown && def.sounds?.search) {
                m.idleSoundTimer = Math.min(m.idleSoundTimer, 0.25)
              }
            }
          } else {
            targetKind = 'memory'
            targetPos = m.lastKnownTargetPos
            targetDist = Math.hypot(m.lastKnownTargetPos[0] - m.position[0], m.lastKnownTargetPos[2] - m.position[2])
            targetLos = false
            if (targetDist <= 1.45) {
              m.lostSightTimer = Math.min(m.lostSightTimer, 1.2)
            }
          }
        } else {
          if (wasAggro || wasSearchingLastKnown) {
            m.patrolPauseTimer = Math.max(m.patrolPauseTimer, 1.3)
          }
          m.isAggro = false
          m.isSearchingLastKnown = false
          m.lastKnownTargetPos = null
          m.searchSweepCenter = null
          m.searchSweepPos = null
        }
      }

      if (!wasAggro && m.isAggro && m.id === 'partygoer') {
        this.releaseCarriedBalloon(m, 8.0)
        m.partyState = 'idle'
        m.partyTarget = null
        m.balloonTargetUid = 0
        m.partyStareTimer = 0
      }

      if (!wasAggro && m.isAggro && !def.silent && !(senseMode === 'stalk_ambush' && !isRunDim && m.provokedTimer <= 0) && (audio || this.onNetworkSound)) {
        this._play3D(audio, def.sounds?.aggro || 'entity_aggro', m.position, {
          volume: senseMode === 'gaze_rush' ? 1.18 : 0.85,
          pitchMin: 0.94,
          pitchMax: 1.05,
          maxDistance: def.soundAggroDist ?? def.soundMaxDist ?? (senseMode === 'gaze_rush' ? 112 : 28),
          rolloff: def.soundRolloff ?? 1.55,
        })
      }

      let moveX = 0
      let moveZ = 0
      let targetSpeed = 0
      let desiredYaw = null
      let bodyDesiredYaw = null

      const freezeAllowed =
        !isRunDim &&
        !(senseMode === 'stalk_ambush' && m.stalkPhase === 'hide' && m.stalkHidePos) &&
        (m.id !== 'faceling' ||
          (m.facelingState !== 'attack' &&
            m.facelingState !== 'walk_away' &&
            m.facelingState !== 'arcade_seek' &&
            m.facelingState !== 'arcade_play'))
      const spiderShadowFreeze = Boolean(
        senseMode === 'spider_ambush' &&
        m.spiderPhase === 'evade' &&
        m.isWatched &&
        m.spiderStareTimer < 1.35 &&
        flashIntensity < 0.3 &&
        (m.climbNormal[1] < 0.5 || m.lightLevel < 0.36)
      )
      const dinerPatronFrozen = Boolean(
        m.id === 'diner_patron' && (m._dinerFrozen || (m._dinerStunTimer || 0) > 0)
      )
      const wardenStunned = Boolean((m.id === 'warden' || m.id === 'vance_boss') && (m.wardenStunTimer || 0) > 0)
      m.isFrozen = Boolean(
        dinerPatronFrozen ||
        wardenStunned ||
        m.flashlightFrozen ||
        spiderShadowFreeze ||
        (m.isWatched && lookCfg.behavior === 'freeze' && freezeAllowed)
      )

      if (dinerPatronFrozen || wardenStunned) {
        targetSpeed = 0
        m.isAggro = false
      } else if (stunnedByLight || m.isFrozen || m.isLungePrep) {
        targetSpeed = 0
        if (m.flashlightFrozen) {
          // Freeze completely in the flashlight beam while glitching out
        } else if (m.isLungePrep) {
          bodyDesiredYaw = Math.atan2(fdxToP, fdzToP)
          desiredYaw = bodyDesiredYaw
        } else if ((m.id === 'faceling' || senseMode === 'stalk_ambush') && m.isFrozen) {
          desiredYaw = Math.atan2(fdxToP, fdzToP)
        }
      } else if (fleeLightDir) {
        moveX = fleeLightDir[0]
        moveZ = fleeLightDir[1]
        targetSpeed = (def.chaseSpeed ?? 5.0) * (wardedByFire ? 1.18 : (lr.fleeSpeedMult ?? 1.25))
      } else if (m.isWatched && lookCfg.behavior === 'flee') {
        const threatX = fpx
        const threatZ = fpz
        const targetReached =
          m.fleeTarget &&
          distSqXZ(m.fleeTarget[0], m.fleeTarget[1], m.position[0], m.position[2]) < 0.2025
        if (m.fleeTargetTimer <= 0 || targetReached || !m.fleeTarget) {
          m.fleeTargetTimer = 0.35
          const prevLen = Math.hypot(m.velocity[0], m.velocity[2])
          const pdx = prevLen > 0.2 ? m.velocity[0] / prevLen : Math.sin(m.yaw)
          const pdz = prevLen > 0.2 ? m.velocity[2] / prevLen : Math.cos(m.yaw)
          m.fleeTarget = this.findDarkEscapeStepBFS(
            world,
            m.position[0],
            m.position[1],
            m.position[2],
            threatX,
            threatZ,
            elapsedTime,
            pdx,
            pdz,
            96
          )
        }
        if (m.fleeTarget) {
          const fx = m.fleeTarget[0] - m.position[0]
          const fz = m.fleeTarget[1] - m.position[2]
          const fl = Math.hypot(fx, fz) || 1
          moveX = fx / fl
          moveZ = fz / fl
        } else {
          const inv = 1 / (fDist || 1)
          moveX = -fdxToP * inv
          moveZ = -fdzToP * inv
        }
        targetSpeed = (def.chaseSpeed ?? 5.5) * 1.2
      } else if (m.id === 'faceling' && m.facelingState === 'arcade_play' && m.arcadeTarget) {
        const at = m.arcadeTarget
        const adx = at.standX - m.position[0]
        const adz = at.standZ - m.position[2]
        const adist = Math.hypot(adx, adz)
        if (adist > 0.55) {
          moveX = adx / adist
          moveZ = adz / adist
          targetSpeed = (def.speed ?? 3.1) * 0.65
        } else {
          targetSpeed = 0
          bodyDesiredYaw = at.faceYaw
          m.arcadeBleepTimer -= dt
          if (m.arcadeBleepTimer <= 0) {
            m.arcadeBleepTimer = 1.5 + Math.random() * 1.8
            if ((audio || this.onNetworkSound) && dist < 24) {
              this._play3D(audio, 'arcade_bleep', [at.bx + 0.5, at.by + 1.2, at.bz + 0.5], {
                volume: 0.28,
                pitchMin: 0.85,
                pitchMax: 1.24,
              })
            }
          }
        }
      } else if (m.id === 'faceling' && m.facelingState === 'arcade_seek' && m.arcadeTarget) {
        const at = m.arcadeTarget
        const adx = at.standX - m.position[0]
        const adz = at.standZ - m.position[2]
        const adist = Math.hypot(adx, adz)
        if (adist <= 0.42) {
          if (!this.collidesAt(world, at.standX, m.position[1], at.standZ, hw, h)) {
            m.position[0] = at.standX
            m.position[2] = at.standZ
          }
          m.velocity[0] = 0
          m.velocity[2] = 0
          m.facelingState = 'arcade_play'
          m.arcadePlayTimer = 28 + Math.random() * 26
          m.arcadeBleepTimer = 0.6 + Math.random() * 1.1
          targetSpeed = 0
          bodyDesiredYaw = at.faceYaw
        } else {
          const canDirectArc =
            m.bfsForceTimer <= 0 &&
            this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], at.standX, at.standZ, hw)
          if (canDirectArc) {
            moveX = adx / adist
            moveZ = adz / adist
          } else {
            this._resolveCachedBfsTarget(world, m, dt, at.standX, at.by, at.standZ, 260, 0, 0, elapsedTime, 0.4, 0.35)
            if (m.bfsTarget) {
              const bx = m.bfsTarget[0] - m.position[0]
              const bz = m.bfsTarget[1] - m.position[2]
              const bl = Math.hypot(bx, bz) || 1
              moveX = bx / bl
              moveZ = bz / bl
            } else {
              moveX = adx / adist
              moveZ = adz / adist
            }
          }
          targetSpeed = (def.speed ?? 3.1) * 0.95
        }
      } else if (m.id === 'faceling' && m.facelingState === 'walk_away') {
        const dir = this.computeFleeMoveDir(world, m, fpx, fpz, elapsedTime)
        moveX = dir[0]
        moveZ = dir[1]
        targetSpeed = (def.speed ?? 3.1) * 0.95
      } else if (senseMode === 'gaze_rush' && !m.mawAwakened) {
        // Dormant intersection entity: stays eerily static until gazed upon
        targetSpeed = 0
        desiredYaw = null
      } else if (m.id === 'partygoer' && !m.isAggro && !m.isSearchingLastKnown) {
        // Partygoer eerie calm behaviors: crowd tables, stare silently when approached, grab & carry balloons
        if (m.carryingBalloonUid > 0) {
          let stillExists = false
          for (let bi = 0; bi < this.mobs.length; bi++) {
            const b = this.mobs[bi]
            if (b && !b.isDying && b.id === 'balloon' && b.uid === m.carryingBalloonUid) {
              stillExists = true
              break
            }
          }
          if (!stillExists) {
            m.carryingBalloonUid = 0
            m.netCarryingBalloon = false
          }
        }
        const starePlayer = !nearestPlayer.isCreative ? nearestPlayer : null
        const stareDist = starePlayer ? Math.hypot(starePlayer.position[0] - m.position[0], starePlayer.position[2] - m.position[2]) : Infinity
        const isStareDisguised = Boolean(starePlayer && def.disguiseItem && starePlayer.helmetId === def.disguiseItem && m.provokedTimer <= 0)
        const closeTrigger = isStareDisguised ? 6.0 : 9.5

        if (m.partyState === 'party_crowd' || m.partyState === 'party_stare') {
          const pt = m.partyTarget
          if (!pt || (Math.abs(pt.standX - m.position[0]) > 4.0 || Math.abs(pt.standZ - m.position[2]) > 4.0)) {
            m.partyState = 'idle'
            m.partyTarget = null
          } else {
            const playerClose = Boolean(
              starePlayer &&
              stareDist <= closeTrigger &&
              Math.abs(starePlayer.position[1] - m.position[1]) < 3.5 &&
              this.hasLineOfSight(world, m.position[0], m.position[1] + 1.8, m.position[2], starePlayer.position[0], starePlayer.position[1] + 1.4, starePlayer.position[2])
            )
            if (playerClose) {
              m.partyState = 'party_stare'
              targetSpeed = 0
              desiredYaw = Math.atan2(starePlayer.position[0] - m.position[0], starePlayer.position[2] - m.position[2])
              if (!isStareDisguised && stareDist <= 7.5) {
                m.partyStareTimer = (m.partyStareTimer || 0) + dt
                if (m.partyStareTimer >= 1.35) {
                  m.partyStareTimer = 0
                  this.provokePartyTable(m.position, 20, 26)
                }
              } else {
                m.partyStareTimer = 0
              }
            } else {
              m.partyStareTimer = 0
              m.partyState = 'party_crowd'
              targetSpeed = 0
              bodyDesiredYaw = pt.faceYaw
              m.partyTimer -= dt
              if (m.partyTimer <= 0) {
                m.partyTarget = null
                m.partyCooldown = 4.0 + Math.random() * 5.0
                if (m.carryingBalloonUid <= 0 && m.balloonCooldown <= 0 && Math.random() < 0.65) {
                  const b = this.findNearbyLooseBalloon(m, 18)
                  if (b) {
                    m.balloonTargetUid = b.uid
                    m.partyState = 'balloon_seek'
                  } else {
                    m.partyState = 'idle'
                  }
                } else {
                  m.partyState = 'idle'
                }
              }
            }
          }
        } else if (m.partyState === 'party_seek' && m.partyTarget) {
          const pt = m.partyTarget
          const pdx = pt.standX - m.position[0]
          const pdz = pt.standZ - m.position[2]
          const pdist = Math.hypot(pdx, pdz)
          if (pdist <= 0.65) {
            m.partyState = 'party_crowd'
            m.partyTimer = 14 + Math.random() * 14
            m.partyStareTimer = 0
            targetSpeed = 0
            bodyDesiredYaw = pt.faceYaw
          } else {
            const canDirect =
              m.bfsForceTimer <= 0 &&
              this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], pt.standX, pt.standZ, hw)
            if (canDirect) {
              moveX = pdx / pdist
              moveZ = pdz / pdist
            } else {
              this._resolveCachedBfsTarget(world, m, dt, pt.standX, pt.by, pt.standZ, 220, 0, 0, elapsedTime, 0.45, 0.4)
              if (m.bfsTarget) {
                const bx = m.bfsTarget[0] - m.position[0]
                const bz = m.bfsTarget[1] - m.position[2]
                const bl = Math.hypot(bx, bz) || 1
                moveX = bx / bl
                moveZ = bz / bl
              } else {
                m.partyState = 'idle'
                m.partyTarget = null
              }
            }
            targetSpeed = (def.speed ?? 2.7) * 0.72
          }
        } else if (m.partyState === 'balloon_seek' && m.balloonTargetUid > 0) {
          let bMob = null
          for (let bi = 0; bi < this.mobs.length; bi++) {
            const cand = this.mobs[bi]
            if (cand && !cand.isDying && cand.id === 'balloon' && cand.uid === m.balloonTargetUid) {
              bMob = cand
              break
            }
          }
          if (!bMob || (bMob.carriedByUid > 0 && bMob.carriedByUid !== m.uid)) {
            m.balloonTargetUid = 0
            m.partyState = 'idle'
          } else {
            const bdx = bMob.position[0] - m.position[0]
            const bdz = bMob.position[2] - m.position[2]
            const bdist = Math.hypot(bdx, bdz)
            if (bdist <= 1.35) {
              m.carryingBalloonUid = bMob.uid
              bMob.carriedByUid = m.uid
              m.balloonTargetUid = 0
              const tSpot = this.findNearbyPartyTable(world, m, 20)
              if (tSpot && Math.random() < 0.7) {
                m.partyTarget = tSpot
                m.partyState = 'party_seek'
              } else {
                m.partyState = 'idle'
              }
              targetSpeed = 0
            } else {
              moveX = bdx / bdist
              moveZ = bdz / bdist
              targetSpeed = (def.speed ?? 2.7) * 0.85
            }
          }
        } else {
          // Idle / roaming in party biome: periodically grab a loose balloon or head to a party table
          if (m.carryingBalloonUid <= 0 && m.balloonCooldown <= 0 && Math.random() < dt * 0.35) {
            const looseB = this.findNearbyLooseBalloon(m, 16)
            if (looseB) {
              m.balloonTargetUid = looseB.uid
              m.partyState = 'balloon_seek'
            }
          }
          if (m.partyState === 'idle' && m.partyCooldown <= 0 && Math.random() < dt * 0.45) {
            const tSpot = this.findNearbyPartyTable(world, m, 20)
            if (tSpot) {
              m.partyTarget = tSpot
              m.partyState = 'party_seek'
            } else {
              m.partyCooldown = 3.5 + Math.random() * 4.0
            }
          }
          if (m.partyState === 'idle') {
            if (m.patrolPauseTimer > 0) {
              targetSpeed = 0
            } else {
              if (!m.patrolTarget || m.patrolTimer <= 0) {
                m.patrolTarget = this.pickPatrolTarget(world, m, hw, h, elapsedTime)
                m.patrolTimer = 4.5 + Math.random() * 4.5
              }
              if (m.patrolTarget) {
                const pdx = m.patrolTarget[0] - m.position[0]
                const pdz = m.patrolTarget[2] - m.position[2]
                const pdist = Math.hypot(pdx, pdz)
                if (pdist <= 0.8) {
                  m.patrolTarget = null
                  m.patrolPauseTimer = 1.6 + Math.random() * 2.4
                  targetSpeed = 0
                } else {
                  moveX = pdx / pdist
                  moveZ = pdz / pdist
                  targetSpeed = (def.speed ?? 2.7) * 0.58
                }
              }
            }
          }
        }
      } else if (
        ((m.isAggro || m.isSearchingLastKnown) && targetPos) ||
        (m.isStalking && targetPos) ||
        ((targetKind === 'stalk' || targetKind === 'stalk_hide') && targetPos) ||
        (m.id === 'faceling' && m.facelingState === 'follow' && targetPos)
      ) {
        const activeTargetPos = targetPos
        const activeTargetLos = targetLos
        const isLooseObserver = Boolean(m.isStalking && def.stalkPlayer)
        const baseWatchDist = Number.isFinite(m.stalkWatchDist) ? m.stalkWatchDist : (def.stalkMinDist ?? 5.2)
        const watchAngle = Number.isFinite(m.stalkWatchAngle) ? m.stalkWatchAngle : 0
        const tx = isLooseObserver ? (activeTargetPos[0] + Math.cos(watchAngle) * baseWatchDist) : activeTargetPos[0]
        const ty = activeTargetPos[1]
        const tz = isLooseObserver ? (activeTargetPos[2] + Math.sin(watchAngle) * baseWatchDist) : activeTargetPos[2]
        const dxToPlayer = activeTargetPos[0] - m.position[0]
        const dzToPlayer = activeTargetPos[2] - m.position[2]
        const distToPlayer = Math.hypot(dxToPlayer, dzToPlayer)
        const dxToT = tx - m.position[0]
        const dzToT = tz - m.position[2]
        const dToT = Math.hypot(dxToT, dzToT)
        const npcGunHold = m.id === 'npc' && (targetKind === 'hostile' || targetKind === 'player') && activeTargetLos && this.getNpcWeaponInfo(m).kind === 'gun'
        if (npcGunHold) {
          bodyDesiredYaw = Math.atan2(dxToPlayer, dzToPlayer)
        }
        const npcStayHold = m.id === 'npc' && m.isFollower && m.followerMode === 'stay'
        const minHoldDist = m.isStalking
          ? (def.stalkPlayer ? 1.35 : (def.stalkMinDist ?? 3.0))
          : (targetKind === 'stalk'
              ? (m.stalkCornerPos
                  ? (m.stalkCornerPeeking ? 1.15 : 0.75)
                  : (bestStalkLos ? Math.max(m.stalkFollowHoldDist, 6.5) : Math.min(m.stalkFollowHoldDist, 5.0)))
              : (m.id === 'faceling' && m.facelingState === 'follow'
                  ? 2.9
                  : (npcGunHold ? 11.0 : (npcStayHold ? 22.0 : 0))))

        if (isLooseObserver && distToPlayer < Math.max(3.2, baseWatchDist * 0.56)) {
          // Keep comfortable breathing room when the player approaches closely
          const awayInv = 1 / (distToPlayer || 1)
          moveX = -dxToPlayer * awayInv
          moveZ = -dzToPlayer * awayInv
          desiredYaw = Math.atan2(dxToPlayer, dzToPlayer)
          targetSpeed = (def.speed ?? 2.5) * 0.72
        } else if (targetKind === 'stalk_hide' && !m.stalkHidePos && bestStalkPlayer) {
          // Cornered with no adjacent wall cover: hold and stare / back off slowly if not directly frozen
          desiredYaw = Math.atan2(bestStalkPlayer.position[0] - m.position[0], bestStalkPlayer.position[2] - m.position[2])
          targetSpeed = 0
        } else if (targetKind === 'stalk_hide' && m.stalkHidePos && dToT <= 0.85) {
          desiredYaw = bestStalkPlayer
            ? Math.atan2(bestStalkPlayer.position[0] - m.position[0], bestStalkPlayer.position[2] - m.position[2])
            : null
          targetSpeed = 0
        } else if (minHoldDist > 0 && dToT <= minHoldDist && (isLooseObserver || Math.abs(ty - m.position[1]) <= 2.2)) {
          if (isLooseObserver) {
            const playerYaw = Math.atan2(dxToPlayer, dzToPlayer)
            m.stalkGlanceTimer -= dt
            if (m.stalkGlanceTimer <= 0) {
              m.stalkGlanceTimer = 1.6 + Math.random() * 2.8
              m.stalkGlanceYaw = Math.random() < 0.45
                ? normalizeAngle(playerYaw + (Math.random() - 0.5) * 1.45)
                : null
            }
            desiredYaw = m.stalkGlanceYaw !== null ? m.stalkGlanceYaw : playerYaw
          } else {
            const holdYaw = (targetKind === 'stalk' && bestStalkPlayer)
              ? Math.atan2(bestStalkPlayer.position[0] - m.position[0], bestStalkPlayer.position[2] - m.position[2])
              : Math.atan2(dxToT, dzToT)
            if (npcGunHold) {
              bodyDesiredYaw = holdYaw
            } else {
              desiredYaw = holdYaw
            }
          }
          targetSpeed = 0
        } else if (targetKind === 'memory' && !m.searchSweepCenter && dToT <= 1.45) {
          targetSpeed = 0
        } else {
          const wideBfsHw = hw >= 0.9 ? hw : 0
          const isElevatedTarget = Boolean(
            !isRunDim &&
            !def.floating &&
            !(def.canClimb && m.climbAttached) &&
            !m.isFollower &&
            (ty - m.position[1]) > 1.55
          )
          const canDirect =
            isRunDim ||
            def.floating || (
              !isElevatedTarget &&
              activeTargetLos &&
              m.bfsForceTimer <= 0 &&
              !(impassableLightThreshold > 0) &&
              this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], tx, tz, hw)
            )
          if (canDirect) {
            m.elevatedUnreachableTimer = 0
            m.elevatedSearchPos = null
            const inv = 1 / (dToT || 1)
            moveX = dxToT * inv
            moveZ = dzToT * inv
          } else {
            const bfsBudget = senseMode === 'stalk_ambush' ? 360 : (wideBfsHw > 0 ? 340 : 280)
            const ranBfs = !this._resolveCachedBfsTarget(world, m, dt, tx, ty, tz, bfsBudget, wideBfsHw, impassableLightThreshold, elapsedTime, 0.45, 0.36)
            if (ranBfs) {
              const goalTileY = Math.max(1, Math.min(CHUNK_HEIGHT - 3, Math.floor(ty + 0.2)))
              if (isElevatedTarget && !this._lastBfsReachedGoal && this._lastBfsMaxY < goalTileY - 1) {
                m.elevatedUnreachableTimer = 1.65
              } else if (!isElevatedTarget || this._lastBfsReachedGoal || this._lastBfsMaxY >= goalTileY - 1) {
                m.elevatedUnreachableTimer = 0
                m.elevatedSearchPos = null
              }
            }

            if (isElevatedTarget && m.elevatedUnreachableTimer > 0) {
              const sDist = m.elevatedSearchPos
                ? Math.hypot(m.elevatedSearchPos[0] - m.position[0], m.elevatedSearchPos[2] - m.position[2])
                : Infinity
              if (!m.elevatedSearchPos || m.elevatedSearchTimer <= 0 || sDist <= 1.25) {
                m.elevatedSearchPos = this.pickElevatedSearchTarget(world, m, tx, ty, tz, hw, h)
                m.elevatedSearchTimer = 2.4 + Math.random() * 1.6
              }
              if (m.elevatedSearchPos) {
                const sxp = m.elevatedSearchPos[0] - m.position[0]
                const szp = m.elevatedSearchPos[2] - m.position[2]
                const spl = Math.hypot(sxp, szp) || 1
                moveX = sxp / spl
                moveZ = szp / spl
              } else {
                // Orbit tangentially around base rather than jittering underneath
                const perpLen = dToT || 1
                moveX = -dzToT / perpLen
                moveZ = dxToT / perpLen
              }
            } else if (m.bfsTarget) {
              const bdx = m.bfsTarget[0] - m.position[0]
              const bdz = m.bfsTarget[1] - m.position[2]
              const bl = Math.hypot(bdx, bdz) || 1
              moveX = bdx / bl
              moveZ = bdz / bl
            } else {
              const inv = 1 / (dToT || 1)
              moveX = dxToT * inv
              moveZ = dzToT * inv
            }
          }
          const rangedCfg = def.attack?.ranged || null
          if (senseMode === 'creeper' && ((targetKind === 'player' && targetDist <= (def.fuseTriggerRange ?? 3.0) && targetLos) || m.creeperIgnited)) {
            targetSpeed = 0
            desiredYaw = Math.atan2(dxToPlayer, dzToPlayer)
          } else if (rangedCfg && activeTargetLos && targetDist <= (rangedCfg.preferredRange ?? 9.5)) {
            desiredYaw = Math.atan2(dxToPlayer, dzToPlayer)
            bodyDesiredYaw = desiredYaw
            const retreatMin = rangedCfg.retreatRange ?? 4.2
            if (targetDist < retreatMin) {
              const inv = 1 / (dToT || 1)
              moveX = -dxToT * inv
              moveZ = -dzToT * inv
              targetSpeed = (def.chaseSpeed ?? 4.2) * 0.72 * weakenMult
            } else {
              targetSpeed = 0
            }
          } else if (m.isStalking) {
            desiredYaw = isLooseObserver ? Math.atan2(dxToPlayer, dzToPlayer) : Math.atan2(dxToT, dzToT)
            const gap = dToT - minHoldDist
            const easeMult = gap < 2.2 ? Math.max(0.32, gap / 2.2) : 1.0
            const baseGlide = isLooseObserver && distToPlayer < 16 ? (def.speed ?? 2.5) : (def.chaseSpeed ?? 3.2)
            targetSpeed = baseGlide * easeMult
          } else if (targetKind === 'stalk_hide') {
            targetSpeed = (def.chaseSpeed ?? 5.4) * 1.08
          } else if (targetKind === 'stalk') {
            targetSpeed = (!bestStalkLos && dToT > 15) ? (def.speed ?? 2.8) * 1.38 : (def.speed ?? 2.8) * 1.02
          } else if (m.id === 'faceling' && m.facelingState === 'follow') {
            targetSpeed = def.speed ?? 3.1
          } else if (m.elevatedUnreachableTimer > 0 && isElevatedTarget) {
            targetSpeed = (def.speed ?? 3.0) * 1.05
          } else if (isRunDim) {
            const runSpeedFloor = typeof def.runSpeedFloor === 'number'
              ? def.runSpeedFloor
              : (m.id === 'hound' ? 7.15 : (m.id === 'partygoer' ? 6.85 : 6.65))
            const behindGap = m.position[2] - tz
            const catchupSurge = behindGap > 11.5 ? Math.min(0.55, (behindGap - 11.5) * 0.06) : 0
            const chaseBase = Math.max(def.chaseSpeed ?? 5.5, runSpeedFloor) + catchupSurge
            const enrageMult = m.isWatched && lookCfg.behavior === 'enrage' ? 1.04 : 1.0
            targetSpeed = Math.min(7.65, chaseBase * enrageMult * weakenMult)
          } else if (m.isSearchingLastKnown && !m.isAggro) {
            targetSpeed = m.searchSweepCenter
              ? (def.speed ?? 2.7) * 1.12
              : (def.speed ?? 2.7) * 1.35
          } else {
            const enrageMult = m.isWatched && lookCfg.behavior === 'enrage' ? (lookCfg.chaseSpeedMult ?? 1.15) : 1.0
            const wardenHeatMult = m.id === 'warden'
              ? (1.0 + Math.min(0.24, Math.max(0, (this.redAlarmHeat || 0) - 35) * 0.0038))
              : 1.0
            targetSpeed = (def.chaseSpeed ?? 5.2) * enrageMult * wardenHeatMult * weakenMult
          }
          if (m.id === 'diner_patron' && !dinerPatronFrozen && !m.isFrozen) {
            const dMode = m._dinerMoveMode || 'creep'
            const dBase = def.chaseSpeed ?? 3.4
            if (dMode === 'pause') {
              targetSpeed = 0
            } else if (dMode === 'lurch') {
              targetSpeed = dBase * 1.28
            } else if (dMode === 'flank') {
              const ang = 1.08 * (m._dinerFlankSign || 1)
              const ca = Math.cos(ang)
              const sa = Math.sin(ang)
              const rmx = moveX * ca - moveZ * sa
              const rmz = moveX * sa + moveZ * ca
              moveX = rmx
              moveZ = rmz
              targetSpeed = dBase * 0.85
            } else {
              targetSpeed = dBase * 0.55
            }
          }
        }
      } else if (m.id === 'npc') {
        if (m.isRetreating) {
          const retreatPos = this.resolveNpcRetreatTarget(world, m)
          const rx = retreatPos[0] - m.position[0]
          const rz = retreatPos[2] - m.position[2]
          const rd = Math.hypot(rx, rz)
          m.npcTask = 'retreat'
          m.npcTargetPos = retreatPos
          m.npcTargetBush = null
          if (rd <= 2.8) {
            desiredYaw = rd > 0.2 ? Math.atan2(rx, rz) : null
            targetSpeed = 0
          } else {
            const canDirectRetreat =
              m.bfsForceTimer <= 0 &&
              this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], retreatPos[0], retreatPos[2], hw)
            if (canDirectRetreat) {
              moveX = rx / (rd || 1)
              moveZ = rz / (rd || 1)
            } else {
              this._resolveCachedBfsTarget(world, m, dt, retreatPos[0], retreatPos[1], retreatPos[2], 420, 0, 0, elapsedTime, 0.45, 0.35)
              if (m.bfsTarget) {
                const bx = m.bfsTarget[0] - m.position[0]
                const bz = m.bfsTarget[1] - m.position[2]
                const bl = Math.hypot(bx, bz) || 1
                moveX = bx / bl
                moveZ = bz / bl
              } else {
                moveX = rx / (rd || 1)
                moveZ = rz / (rd || 1)
              }
            }
            targetSpeed = def.chaseSpeed ?? 5.2
          }
        } else if (m.isFollower && m.followerMode === 'follow') {
          let bedTargetPlayer = null
          let bedTargetDist = 22
          for (let pIdx = 0; pIdx < activePlayers.length; pIdx++) {
            const cand = activePlayers[pIdx]
            if (!cand?.lyingInBed || !Array.isArray(cand.position)) continue
            const cd = Math.hypot(cand.position[0] - m.position[0], cand.position[2] - m.position[2])
            if (cd <= bedTargetDist) {
              bedTargetDist = cd
              bedTargetPlayer = cand
            }
          }
          const bed = bedTargetPlayer?.lyingInBed || null
          const hasValidBed = Boolean(
            bed &&
            BLOCKS.BED > 0 &&
            (world.getBlock(bed.bx, bed.by, bed.bz) === BLOCKS.BED ||
              world.getBlock(bed.headX, bed.by, bed.headZ) === BLOCKS.BED)
          )
          if (hasValidBed && m.combatTimer <= 0 && !m.isAggro && !m.permaHostile && m.retaliateTimer <= 0) {
            const facing = (bed.facing ?? 0) & 3
            const toHead = [[0, 1], [-1, 0], [0, -1], [1, 0]][facing] || [0, 1]
            const toRightX = toHead[1]
            const toRightZ = -toHead[0]
            const bedCx = (bed.bx + bed.headX) * 0.5 + 0.5
            const bedCz = (bed.bz + bed.headZ) * 0.5 + 0.5
            const cuddleX = bedCx + toRightX * 0.21
            const cuddleY = bed.by + 0.5625
            const cuddleZ = bedCz + toRightZ * 0.21
            const cuddleYaw = -(facing * Math.PI * 0.5) - Math.PI
            const bedKey = `${bed.bx},${bed.by},${bed.bz}`

            const distToBed = Math.hypot(bedCx - m.position[0], bedCz - m.position[2])
            const dyToBed = Math.abs(bed.by - m.position[1])
            if (
              m.isCuddlingBed ||
              (distToBed <= 1.55 &&
                dyToBed <= 1.35 &&
                this.hasLineOfSight(world, m.position[0], m.position[1] + 0.9, m.position[2], bedCx, bed.by + 0.85, bedCz))
            ) {
              m.isCuddlingBed = true
              m.cuddlePos = [cuddleX, cuddleY, cuddleZ]
              m.cuddleBedKey = bedKey
              m.npcTask = 'cuddle'
              m.npcTargetBush = null
              m.npcTargetPos = [cuddleX, cuddleY, cuddleZ]
              m.bfsTarget = null
              m.velocity[0] = 0
              m.velocity[1] = 0
              m.velocity[2] = 0
              m.onGround = true
              const snapK = 1 - Math.exp(-12 * dt)
              m.position[0] += (cuddleX - m.position[0]) * snapK
              m.position[1] += (cuddleY - m.position[1]) * snapK
              m.position[2] += (cuddleZ - m.position[2]) * snapK
              m.renderY = m.position[1]
              bodyDesiredYaw = cuddleYaw
              targetSpeed = 0
            } else {
              m.npcTask = 'approach_bed'
              m.npcTargetBush = null
              m.npcTargetPos = [bedCx, bed.by, bedCz]
              const dxBed = bedCx - m.position[0]
              const dzBed = bedCz - m.position[2]
              const canDirectBed =
                m.bfsForceTimer <= 0 &&
                this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], bedCx, bedCz, hw)
              if (canDirectBed) {
                moveX = dxBed / (distToBed || 1)
                moveZ = dzBed / (distToBed || 1)
              } else {
                this._resolveCachedBfsTarget(world, m, dt, bedCx, bed.by, bedCz, 320, 0, 0, elapsedTime, 0.45, 0.34)
                if (m.bfsTarget) {
                  const bx = m.bfsTarget[0] - m.position[0]
                  const bz = m.bfsTarget[1] - m.position[2]
                  const bl = Math.hypot(bx, bz) || 1
                  moveX = bx / bl
                  moveZ = bz / bl
                } else {
                  moveX = dxBed / (distToBed || 1)
                  moveZ = dzBed / (distToBed || 1)
                }
              }
              const bedSprint = Boolean(nearestPlayer?.isSprinting)
              targetSpeed = bedSprint
                ? Math.max(8.55, Number(nearestPlayer?.sprintSpeed) || 8.55)
                : (distToBed > 4.5 ? (def.chaseSpeed ?? 5.2) * 1.1 : (def.speed ?? 3.15) * 1.15)
              m.isSprintingFollower = Boolean(targetSpeed >= (def.chaseSpeed ?? 5.2))
            }
          } else {
            if (m.isCuddlingBed) {
              this.wakeFollowerFromBed(m, world)
            }
            m.npcTask = 'follow'
            m.npcTargetBush = null
            m.npcTargetPos = [px, py, pz]
            const playerSprinting = Boolean(nearestPlayer?.isSprinting)
            if (playerSprinting) {
              m.followerSprintTimer = 0.42
            } else if (m.followerSprintTimer > 0) {
              m.followerSprintTimer = Math.max(0, m.followerSprintTimer - dt)
            }
            const wantsSprintFollow = playerSprinting || (m.followerSprintTimer > 0 && dist > 3.2)
            const stopDist = wantsSprintFollow ? 2.4 : 2.8
            if (dist <= stopDist) {
              desiredYaw = dist > 0.25 ? Math.atan2(dxToP, dzToP) : null
              targetSpeed = 0
            } else {
              const canDirectFollow =
                m.bfsForceTimer <= 0 &&
                this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], px, pz, hw)
              if (canDirectFollow) {
                moveX = dxToP / (dist || 1)
                moveZ = dzToP / (dist || 1)
              } else {
                this._resolveCachedBfsTarget(world, m, dt, px, py, pz, 320, 0, 0, elapsedTime, 0.45, 0.34)
                if (m.bfsTarget) {
                  const bx = m.bfsTarget[0] - m.position[0]
                  const bz = m.bfsTarget[1] - m.position[2]
                  const bl = Math.hypot(bx, bz) || 1
                  moveX = bx / bl
                  moveZ = bz / bl
                } else {
                  moveX = dxToP / (dist || 1)
                  moveZ = dzToP / (dist || 1)
                }
              }
              if (wantsSprintFollow) {
                const pSprintSpd = Math.max(8.55, Number(nearestPlayer?.sprintSpeed) || 8.55)
                const catchupBoost = dist > 6.0 ? Math.min(1.4, (dist - 6.0) * 0.24) : 0.15
                targetSpeed = pSprintSpd + catchupBoost
              } else {
                targetSpeed = dist > 6.0 ? (def.chaseSpeed ?? 5.2) * 1.1 : (def.speed ?? 3.15) * 1.15
              }
              m.isSprintingFollower = Boolean(targetSpeed >= (def.chaseSpeed ?? 5.2))
            }
          }
        } else if (m.isFollower && m.followerMode === 'stay') {
          m.npcTask = 'stay'
          m.npcTargetBush = null
          const anchor = m.stayPos || m.position
          const sx = anchor[0] - m.position[0]
          const sz = anchor[2] - m.position[2]
          const sd = Math.hypot(sx, sz)
          if (sd > 1.4) {
            moveX = sx / (sd || 1)
            moveZ = sz / (sd || 1)
            targetSpeed = def.speed ?? 3.15
          } else {
            if (dist < 6.0) desiredYaw = Math.atan2(dxToP, dzToP)
            targetSpeed = 0
          }
        } else {
        if (m.npcTask === 'retreat') {
          m.npcTask = 'wander'
          m.npcTargetPos = null
        }
        // NPC Idle: breeding, campfire home leash & social conversing
        const breedCfg = Registry.canEntityBreedInDimension(def, world?.dimension, m)
          ? Registry.getEntityBreedingConfig(def)
          : null
        if (breedCfg) {
          // 1. Random Breeding -> baby NPC
          if (m.breedCooldown <= 0) {
            const nearbyRadius = breedCfg.nearbyRadius ?? 24
            const maxNearby = breedCfg.maxNearby ?? 8
            const cdMin = breedCfg.cooldownMin ?? 220
            const cdSpan = Math.max(0, (breedCfg.cooldownMax ?? 360) - cdMin)
            const retryMin = breedCfg.retryMin ?? 25
            const retrySpan = Math.max(0, (breedCfg.retryMax ?? 50) - retryMin)
            const chance = breedCfg.chance ?? 0.32
            let campNpcCount = 0
            let mate = null
            let mateDist = breedCfg.mateDistance ?? 4.2
            this._forEachMobNear(m.position[0], m.position[2], nearbyRadius, (other) => {
              if (!other || other.isDying || other.id !== m.id) return
              const od = Math.hypot(other.position[0] - m.position[0], other.position[2] - m.position[2])
              if (od <= nearbyRadius) campNpcCount++
              if (other !== m && !other.prologueRole && !other.isBaby && !other.permaHostile && other.retaliateTimer <= 0 && other.breedCooldown <= 15 && od < mateDist) {
                mateDist = od
                mate = other
              }
            })
            if (mate && campNpcCount < maxNearby && Math.random() < chance) {
              m.breedCooldown = cdMin + Math.random() * cdSpan
              mate.breedCooldown = cdMin + Math.random() * cdSpan
              const bx = (m.position[0] + mate.position[0]) * 0.5
              const bz = (m.position[2] + mate.position[2]) * 0.5
              const by = Math.max(1, Math.floor(m.position[1] + 0.2))
              const spawnPos = this.isWalkableCell(world, Math.floor(bx), by, Math.floor(bz))
                ? [bx, by, bz]
                : [m.position[0], m.position[1], m.position[2]]
              this.spawnMob(m.id, spawnPos[0], spawnPos[1], spawnPos[2], null, {
                isBaby: true,
                age: 0,
                home: m.home || mate.home || [m.position[0], m.position[1], m.position[2]],
              })
              if ((audio || this.onNetworkSound) && dist < 24) {
                this._play3D(audio, 'npc_idle', spawnPos, { volume: 0.55, pitchMin: 1.35, pitchMax: 1.55 })
              }
            } else {
              m.breedCooldown = retryMin + Math.random() * retrySpan
            }
          }
        }

        // 3. Active camp life: forage berries, wander/explore camp, brief social chats, gravitate home
        const home = m.home || m.position
        const homeDist = m.home ? Math.hypot(home[0] - m.position[0], home[2] - m.position[2]) : 0

        if (m.isFollower && m.followerMode === 'camp' && (!m.home || homeDist <= 18)) {
          this.releaseFollowerToCamp(m)
        }

        if (m.home && homeDist > 18) {
          if (m.isFollower && m.followerMode === 'camp' && homeDist > 42) {
            this.teleportFollowerSafely(m, world, home, particles)
            this.releaseFollowerToCamp(m)
          } else {
            m.npcTask = 'return_home'
            m.npcTargetPos = [home[0], home[1], home[2]]
            m.npcTargetBush = null
            m.npcTaskTimer = 4.5
          }
        } else if (!m.isBaby && m.forageCooldown <= 0 && m.npcTask !== 'forage') {
          const bush = this.findNearbyRipeBerryBush(world, home[0], home[1], home[2], 18)
          if (bush) {
            m.npcTask = 'forage'
            m.npcTargetBush = bush
            m.npcTargetPos = [bush.x, bush.y, bush.z]
            m.npcTaskTimer = 11.0
          } else {
            m.forageCooldown = 12 + Math.random() * 10
          }
        } else if (m.socialCooldown <= 0 && m.npcTask !== 'chat' && m.npcTask !== 'forage' && m.npcTask !== 'return_home') {
          let partnerPos = null
          let partnerDist = 8.5
          if (!m.permaHostile && m.retaliateTimer <= 0 && dist < partnerDist) {
            partnerPos = [px, py, pz]
            partnerDist = dist
          }
          this._forEachMobNear(m.position[0], m.position[2], partnerDist, (other) => {
            if (!other || other === m || other.isDying || other.id !== 'npc') return
            const od = Math.hypot(other.position[0] - m.position[0], other.position[2] - m.position[2])
            if (od < partnerDist) {
              partnerDist = od
              partnerPos = [...other.position]
            }
          })
          if (partnerPos) {
            m.npcTask = 'chat'
            m.npcTargetPos = partnerPos
            m.npcTaskTimer = 2.6 + Math.random() * 2.0
            m.socialCooldown = 16 + Math.random() * 14
          } else {
            m.socialCooldown = 8 + Math.random() * 8
          }
        }

        if (m.npcTask === 'pause') {
          if (m.npcTaskTimer <= 0) {
            m.npcTask = 'wander'
            m.npcTargetPos = this.pickCampWanderTarget(world, m, hw, h)
            m.npcTaskTimer = 4.0 + Math.random() * 4.5
          }
          targetSpeed = 0
        } else if (m.npcTask === 'chat' && m.npcTargetPos) {
          const sx = m.npcTargetPos[0] - m.position[0]
          const sz = m.npcTargetPos[2] - m.position[2]
          const sd = Math.hypot(sx, sz)
          if (m.npcTaskTimer <= 0) {
            m.npcTask = 'wander'
            m.npcTargetPos = this.pickCampWanderTarget(world, m, hw, h)
            m.npcTaskTimer = 4.0 + Math.random() * 4.0
          } else if (sd > 2.8) {
            const sl = sd || 1
            moveX = sx / sl
            moveZ = sz / sl
            targetSpeed = (def.speed ?? 3.15) * 0.65
          } else {
            desiredYaw = Math.atan2(sx, sz)
            targetSpeed = 0
          }
        } else if (m.npcTask === 'forage' && m.npcTargetBush) {
          const b = m.npcTargetBush
          const fx = b.x - m.position[0]
          const fz = b.z - m.position[2]
          const fd = Math.hypot(fx, fz)
          const stillRipe = BLOCKS.BERRY_BUSH > 0 && world.getBlock(b.bx, b.by, b.bz) === BLOCKS.BERRY_BUSH && (world.getBlockMeta(b.bx, b.by, b.bz) & 3) >= 2
          if (!stillRipe || m.npcTaskTimer <= 0) {
            m.npcTargetBush = null
            m.npcTargetPos = null
            m.forageCooldown = 10 + Math.random() * 10
            m.npcTask = 'wander'
            m.npcTaskTimer = 3.5 + Math.random() * 3.5
          } else if (fd <= 1.85) {
            // Harvest berries!
            const bushDef = Registry.getBlock(BLOCKS.BERRY_BUSH)
            const resetStage = bushDef?.resetStage ?? 1
            world.setBlock(b.bx, b.by, b.bz, BLOCKS.BERRY_BUSH, 0, resetStage)
            multiplayerContext?.onBlockChange?.(b.bx, b.by, b.bz, BLOCKS.BERRY_BUSH, 0, resetStage)
            m.hp = Math.min(m.maxHp, m.hp + 2)
            if ((audio || this.onNetworkSound) && dist < 24) {
              this._play3D(audio, 'grass_break', [b.x, b.y + 0.4, b.z], { volume: 0.42, pitchMin: 0.95, pitchMax: 1.15 })
            }
            if (Math.random() < 0.6) {
              const berryItem = Registry.getItem('berries')
              if (berryItem) {
                this.storeItemOnMob(m, berryItem, 1)
              }
            }
            desiredYaw = Math.atan2(fx, fz)
            m.npcTargetBush = null
            m.npcTargetPos = null
            m.forageCooldown = 18 + Math.random() * 18
            m.npcTask = 'pause'
            m.npcTaskTimer = 0.8 + Math.random() * 0.9
          } else {
            if (this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], b.x, b.z, hw)) {
              moveX = fx / (fd || 1)
              moveZ = fz / (fd || 1)
            } else {
              this._resolveCachedBfsTarget(world, m, dt, b.x, b.y, b.z, 260, 0, 0, elapsedTime, 0.45, 0.4)
              if (m.bfsTarget) {
                const bx = m.bfsTarget[0] - m.position[0]
                const bz = m.bfsTarget[1] - m.position[2]
                const bl = Math.hypot(bx, bz) || 1
                moveX = bx / bl
                moveZ = bz / bl
              } else {
                moveX = fx / (fd || 1)
                moveZ = fz / (fd || 1)
              }
            }
            targetSpeed = (def.speed ?? 3.15) * 0.78
          }
        } else {
          // 'wander' or 'return_home'
          if (!m.npcTargetPos || m.npcTaskTimer <= 0) {
            m.npcTask = 'wander'
            m.npcTargetPos = this.pickCampWanderTarget(world, m, hw, h)
            m.npcTaskTimer = 4.0 + Math.random() * 4.5
          }
          if (m.npcTargetPos) {
            const tx = m.npcTargetPos[0]
            const ty = m.npcTargetPos[1]
            const tz = m.npcTargetPos[2]
            const wx = tx - m.position[0]
            const wz = tz - m.position[2]
            const wd = Math.hypot(wx, wz)
            if (wd <= 1.25) {
              m.npcTargetPos = null
              m.npcTask = 'pause'
              m.npcTaskTimer = 1.0 + Math.random() * 1.6
              targetSpeed = 0
            } else {
              if (this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], tx, tz, hw)) {
                moveX = wx / wd
                moveZ = wz / wd
              } else {
                this._resolveCachedBfsTarget(world, m, dt, tx, ty, tz, 260, 0, 0, elapsedTime, 0.45, 0.4)
                if (m.bfsTarget) {
                  const bx = m.bfsTarget[0] - m.position[0]
                  const bz = m.bfsTarget[1] - m.position[2]
                  const bl = Math.hypot(bx, bz) || 1
                  moveX = bx / bl
                  moveZ = bz / bl
                } else {
                  moveX = wx / wd
                  moveZ = wz / wd
                }
              }
              targetSpeed = (def.speed ?? 3.15) * (m.npcTask === 'return_home' ? 0.85 : 0.68)
            }
          } else {
            m.wanderTimer -= dt
            if (m.wanderTimer <= 0) {
              m.wanderTimer = 2.0 + Math.random() * 2.5
              m.wanderDir = Math.random() < 0.78 ? this.pickSmartWanderDir(world, m, hw, h) : [0, 0, 0]
            }
            moveX = m.wanderDir[0]
            moveZ = m.wanderDir[2]
            targetSpeed = (moveX !== 0 || moveZ !== 0) ? (def.speed ?? 3.15) * 0.65 : 0
          }
        }
        }
      } else if (m.id === 'mailman') {
        const mailTarget = activePlayers.find((ap) => ap.id === m.targetPlayerId) || nearestPlayer
        const [mpx, mpy, mpz] = mailTarget.position
        const curDxToP = mpx - m.position[0]
        const curDzToP = mpz - m.position[2]
        const curDist = Math.hypot(curDxToP, curDzToP)
        if (!m.deliveryDone) {
          m.deliveryElapsed = (m.deliveryElapsed ?? 0) + dt

          if (curDist <= 2.6 && Math.abs(mpy - m.position[1]) < 2.6) {
            desiredYaw = Math.atan2(curDxToP, curDzToP)
            targetSpeed = 0
            this.deliverMailmanItems(m, world, mailTarget, inventory, itemEntities, audio, particles, onMailmanDeliver, false)
          } else {
            // Check delivery progress & run multi-layer safety net if stuck, unreachable, or timed out
            if (!Number.isFinite(m.deliveryLastDist)) m.deliveryLastDist = curDist
            if (curDist < m.deliveryLastDist - 0.18) {
              m.deliveryLastDist = curDist
              m.deliveryStuckTimer = Math.max(0, (m.deliveryStuckTimer ?? 0) - dt * 1.5)
            } else {
              m.deliveryStuckTimer = (m.deliveryStuckTimer ?? 0) + dt
            }

            if (m.deliveryElapsed >= 16.0 || (m.deliveryRelocates ?? 0) >= 3) {
              desiredYaw = Math.atan2(curDxToP, curDzToP)
              targetSpeed = 0
              this.deliverMailmanItems(m, world, mailTarget, inventory, itemEntities, audio, particles, onMailmanDeliver, true)
            } else {
              const canDirect =
                m.bfsForceTimer <= 0 &&
                Math.abs(mpy - m.position[1]) <= 1.2 &&
                this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], mpx, mpz, hw)
              if (!canDirect) {
                this._resolveCachedBfsTarget(world, m, dt, mpx, mpy, mpz, 560, 0, 0, elapsedTime, 0.45, 0.35)
              }

              const needsRelocate =
                curDist > 24 ||
                (m.deliveryStuckTimer ?? 0) >= 4.0 ||
                (!canDirect && !m.bfsTarget && curDist > 3.2 && (m.deliveryStuckTimer ?? 0) >= 1.5)

              if (needsRelocate) {
                if (particles) {
                  particles.spawnEffect('smoke_puff', [m.position[0], m.position[1] + 0.6, m.position[2]])
                }
                const [rx, ry, rz] = this.findReachableSpawnNearPlayer(world, mpx, mpy, mpz, 'mailman', {
                  minDist: 3.5,
                  idealDist: 5.5,
                  maxDist: 8.5,
                })
                m.position[0] = rx
                m.position[1] = ry
                m.position[2] = rz
                m.renderY = ry
                m.velocity[0] = 0
                m.velocity[1] = 0
                m.velocity[2] = 0
                m.bfsTarget = null
                m.bfsTimer = 0
                m.bfsForceTimer = 0
                m.deliveryRelocates = (m.deliveryRelocates ?? 0) + 1
                m.deliveryStuckTimer = 0
                m.deliveryLastDist = Math.hypot(mpx - rx, mpz - rz)
                if (particles) {
                  particles.spawnEffect('smoke_puff', [rx, ry + 0.6, rz])
                }
                const rDx = mpx - rx
                const rDz = mpz - rz
                const rInv = 1 / (Math.hypot(rDx, rDz) || 1)
                moveX = rDx * rInv
                moveZ = rDz * rInv
              } else if (canDirect) {
                const inv = 1 / (curDist || 1)
                moveX = curDxToP * inv
                moveZ = curDzToP * inv
              } else if (m.bfsTarget) {
                const bx = m.bfsTarget[0] - m.position[0]
                const bz = m.bfsTarget[1] - m.position[2]
                const bl = Math.hypot(bx, bz) || 1
                moveX = bx / bl
                moveZ = bz / bl
              } else {
                const inv = 1 / (curDist || 1)
                moveX = curDxToP * inv
                moveZ = curDzToP * inv
              }
              targetSpeed = def.chaseSpeed ?? 5.2
            }
          }
        } else {
          m.leaveTimer -= dt
          if (curDist > 22 || m.leaveTimer <= 0) {
            if (particles) {
              particles.spawnEffect('smoke_puff', [m.position[0], m.position[1] + 0.5, m.position[2]])
            }
            this._removeMobAt(i)
            continue
          }

          const inv = 1 / (curDist || 1)
          const rawAwayX = curDist > 0.01 ? -curDxToP * inv : Math.sin(m.yaw)
          const rawAwayZ = curDist > 0.01 ? -curDzToP * inv : Math.cos(m.yaw)
          const probeX = m.position[0] + rawAwayX * 2.2
          const probeZ = m.position[2] + rawAwayZ * 2.2
          const canDirectAway =
            m.bfsForceTimer <= 0 &&
            this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], probeX, probeZ, hw) &&
            this.isNavCell(world, Math.floor(probeX), this._resolveWaterNavY(world, probeX, m.position[1], probeZ), Math.floor(probeZ))

          if (canDirectAway) {
            moveX = rawAwayX
            moveZ = rawAwayZ
            m.bfsTarget = null
            m.bfsPath = null
          } else {
            m.bfsTimer -= dt
            const targetReached =
              m.bfsTarget &&
              distSqXZ(m.bfsTarget[0], m.bfsTarget[1], m.position[0], m.position[2]) < 0.2025
            if (m.bfsTimer <= 0 || targetReached || !m.bfsTarget) {
              m.bfsTimer = 0.4
              const prevLen = Math.hypot(m.velocity[0], m.velocity[2])
              const pdx = prevLen > 0.2 ? m.velocity[0] / prevLen : Math.sin(m.yaw)
              const pdz = prevLen > 0.2 ? m.velocity[2] / prevLen : Math.cos(m.yaw)
              this._resolveCachedAwayBfsTarget(
                world, m, dt, mpx, mpz,
                'bfsTarget', 'bfsPath', 'bfsPathIdx',
                pdx, pdz, 160, 0, false
              )
            }
            if (m.bfsTarget) {
              const bx = m.bfsTarget[0] - m.position[0]
              const bz = m.bfsTarget[1] - m.position[2]
              const bl = Math.hypot(bx, bz) || 1
              moveX = bx / bl
              moveZ = bz / bl
            } else {
              m.wanderTimer -= dt
              if (m.wanderTimer <= 0 || (m.wanderDir[0] === 0 && m.wanderDir[2] === 0)) {
                m.wanderTimer = 1.6
                m.wanderDir = this.pickSmartWanderDir(world, m, hw, h)
              }
              moveX = m.wanderDir[0]
              moveZ = m.wanderDir[2]
            }
          }
          targetSpeed = (moveX !== 0 || moveZ !== 0) ? (def.speed ?? 4.2) : 0
        }
      } else if (senseMode === 'gaze_rush' && !m.mawAwakened) {
        targetSpeed = 0
      } else if (m.alertSearchTimer > 0 && senseMode !== 'sound') {
        targetSpeed = 0
      } else if (m.investigateTimer > 0 && m.investigatePos && !def.floating) {
        const ix = m.investigatePos[0]
        const iy = m.investigatePos[1]
        const iz = m.investigatePos[2]
        const idxTo = ix - m.position[0]
        const idzTo = iz - m.position[2]
        const idist = Math.hypot(idxTo, idzTo)
        if (idist <= 1.5) {
          if (senseMode === 'sound' || def.searchAtLastKnown) {
            m.lastKnownTargetPos = [ix, iy, iz]
            m.searchSweepCenter = [ix, iy, iz]
            m.searchSweepPos = null
            m.lostSightTimer = Math.max(m.lostSightTimer || 0, def.loseSightTime ?? 8.5)
            m.investigateTimer = 0
            m.investigatePos = null
            if (def.searchAtLastKnown && senseMode !== 'sound') {
              m.isSearchingLastKnown = true
              if (def.sounds?.search) m.idleSoundTimer = Math.min(m.idleSoundTimer, 0.25)
            }
            targetSpeed = (def.speed ?? 2.7) * 0.95
          } else {
            m.alertSearchTimer = 2.2
            m.investigateTimer = Math.min(m.investigateTimer, 2.2)
            targetSpeed = 0
          }
        } else {
          const canDirectInv =
            m.bfsForceTimer <= 0 &&
            this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], ix, iz, hw)
          if (canDirectInv) {
            moveX = idxTo / idist
            moveZ = idzTo / idist
          } else {
            this._resolveCachedBfsTarget(world, m, dt, ix, iy, iz, 200, hw >= 0.9 ? hw : 0, 0, elapsedTime, 0.4, 0.42)
            if (m.bfsTarget) {
              const bdx = m.bfsTarget[0] - m.position[0]
              const bdz = m.bfsTarget[1] - m.position[2]
              const bl = Math.hypot(bdx, bdz) || 1
              moveX = bdx / bl
              moveZ = bdz / bl
            } else {
              moveX = idxTo / idist
              moveZ = idzTo / idist
            }
          }
          targetSpeed = (def.speed ?? 2.7) * 1.15
        }
      } else if (def.hostile !== false && !def.floating) {
        if (this._noRandomRoam(m)) {
          m.patrolTarget = null
          m.wanderDir[0] = 0
          m.wanderDir[2] = 0
          targetSpeed = 0
        } else if (m.patrolPauseTimer > 0) {
          targetSpeed = 0
        } else {
          if (!m.patrolTarget || m.patrolTimer <= 0) {
            m.patrolTarget = this.pickPatrolTarget(world, m, hw, h, elapsedTime)
            m.patrolTimer = 4.5 + Math.random() * 4.5
            m.bfsTarget = null
          }
          if (m.patrolTarget) {
            const ptx = m.patrolTarget[0]
            const pty = m.patrolTarget[1]
            const ptz = m.patrolTarget[2]
            const pdx = ptx - m.position[0]
            const pdz = ptz - m.position[2]
            const pdist = Math.hypot(pdx, pdz)
            if (pdist <= 1.35) {
              m.patrolTarget = null
              m.patrolPauseTimer = 1.2 + Math.random() * 1.6
              targetSpeed = 0
            } else {
              const canDirectPatrol =
                m.bfsForceTimer <= 0 &&
                this.hasWalkClearance(world, m.position[0], m.position[1], m.position[2], ptx, ptz, hw)
              if (canDirectPatrol) {
                moveX = pdx / pdist
                moveZ = pdz / pdist
              } else {
                this._resolveCachedBfsTarget(world, m, dt, ptx, pty, ptz, 140, 0, 0, elapsedTime, 0.4, 0.45)
                if (m.bfsTarget) {
                  const bdx = m.bfsTarget[0] - m.position[0]
                  const bdz = m.bfsTarget[1] - m.position[2]
                  const bl = Math.hypot(bdx, bdz) || 1
                  moveX = bdx / bl
                  moveZ = bdz / bl
                } else {
                  m.patrolTarget = null
                  m.patrolPauseTimer = 0.9
                  targetSpeed = 0
                }
              }
              if (m.patrolTarget) {
                targetSpeed = (def.speed ?? 2.7) * 0.72
              }
            }
          } else {
            m.wanderTimer -= dt
            if (m.wanderTimer <= 0) {
              m.wanderTimer = 2.0 + Math.random() * 2.5
              m.wanderDir = Math.random() < 0.75 ? this.pickSmartWanderDir(world, m, hw, h, elapsedTime) : [0, 0, 0]
            }
            moveX = m.wanderDir[0]
            moveZ = m.wanderDir[2]
            targetSpeed = (moveX !== 0 || moveZ !== 0) ? (def.speed ?? 2.7) * 0.65 : 0
          }
        }
      } else if (def.floating && def.stalkPlayer) {
        if (m.stalkBehaviorPhase === 'curious' && m.stalkCuriousPos) {
          const cdx = m.stalkCuriousPos[0] - m.position[0]
          const cdz = m.stalkCuriousPos[2] - m.position[2]
          const cdist = Math.hypot(cdx, cdz)
          if (cdist <= 1.35) {
            if (m.stalkInspectTimer <= 0) {
              m.stalkInspectTimer = 2.6 + Math.random() * 3.4
            }
            m.stalkInspectTimer -= dt
            m.stalkGlanceTimer -= dt
            if (m.stalkGlanceTimer <= 0) {
              m.stalkGlanceTimer = 1.1 + Math.random() * 1.8
              const focusLook = m.stalkCuriousLookPos
              const baseAngle = focusLook
                ? Math.atan2(focusLook[0] - m.position[0], focusLook[2] - m.position[2])
                : m.yaw
              m.stalkGlanceYaw = normalizeAngle(baseAngle + (Math.random() - 0.5) * 2.1)
            }
            desiredYaw = m.stalkGlanceYaw !== null
              ? m.stalkGlanceYaw
              : (m.stalkCuriousLookPos
                  ? Math.atan2(m.stalkCuriousLookPos[0] - m.position[0], m.stalkCuriousLookPos[2] - m.position[2])
                  : null)
            targetSpeed = 0
            if (m.stalkInspectTimer <= 0) {
              m.stalkPhaseTimer = 0
              m.stalkInspectTimer = 0
              m.stalkCuriousPos = null
              m.stalkCuriousLookPos = null
            }
          } else {
            const inv = 1 / (cdist || 1)
            moveX = cdx * inv
            moveZ = cdz * inv
            const cEase = cdist < 2.2 ? Math.max(0.45, cdist / 2.2) : 1.0
            targetSpeed = (def.speed ?? 2.5) * 0.85 * cEase
          }
        } else {
          // Ambient floating roam when not actively observing or inspecting near a player
          if (m.stalkInspectTimer > 0) {
            m.stalkInspectTimer -= dt
            m.stalkGlanceTimer -= dt
            if (m.stalkGlanceTimer <= 0) {
              m.stalkGlanceTimer = 1.2 + Math.random() * 2.0
              m.stalkGlanceYaw = normalizeAngle(m.yaw + (Math.random() - 0.5) * 2.3)
            }
            desiredYaw = m.stalkGlanceYaw
            targetSpeed = 0
          } else {
            m.wanderTimer -= dt
            if (!m.stalkCuriousPos || m.wanderTimer <= 0) {
              const roamPick = this.pickFloatingCuriousTarget(world, m, hw, h, null)
              if (roamPick) {
                m.stalkCuriousPos = roamPick.pos
                m.stalkCuriousLookPos = roamPick.lookPos
                m.wanderTimer = 6.0 + Math.random() * 5.0
              } else {
                m.stalkCuriousPos = null
                m.wanderTimer = 2.5 + Math.random() * 2.5
                m.wanderDir = Math.random() < 0.72 ? [Math.cos(Math.random() * 6.28), 0, Math.sin(Math.random() * 6.28)] : [0, 0, 0]
              }
            }
            if (m.stalkCuriousPos) {
              const rdx = m.stalkCuriousPos[0] - m.position[0]
              const rdz = m.stalkCuriousPos[2] - m.position[2]
              const rdist = Math.hypot(rdx, rdz)
              if (rdist <= 1.35) {
                m.stalkCuriousPos = null
                m.stalkInspectTimer = 2.0 + Math.random() * 3.0
                targetSpeed = 0
              } else {
                moveX = rdx / (rdist || 1)
                moveZ = rdz / (rdist || 1)
                targetSpeed = (def.speed ?? 2.5) * 0.72
              }
            } else {
              moveX = m.wanderDir[0]
              moveZ = m.wanderDir[2]
              targetSpeed = (moveX !== 0 || moveZ !== 0) ? (def.speed ?? 2.5) * 0.6 : 0
            }
          }
        }
      } else if (m.panicTimer > 0 && m.fleeThreatPos) {
        const fpx = m.position[0] - m.fleeThreatPos[0]
        const fpz = m.position[2] - m.fleeThreatPos[2]
        const fpl = Math.hypot(fpx, fpz) || 1
        moveX = fpx / fpl
        moveZ = fpz / fpl
        targetSpeed = def.fleeSpeed ?? ((def.speed ?? 2.2) * 1.9)
      } else if (def.spookRadius > 0 && !def.hostile && activePlayers.length > 0) {
        let closestP = null
        let closestD2 = Infinity
        for (let pi = 0; pi < activePlayers.length; pi++) {
          const ap = activePlayers[pi]
          if (!ap) continue
          const effR = def.spookRadius * (ap.isCrouching ? 0.62 : 1.0)
          const d2 = distSqXZ(ap.position[0], ap.position[2], m.position[0], m.position[2])
          if (d2 < effR * effR && d2 < closestD2 && Math.abs(ap.position[1] - m.position[1]) < 4.5) {
            closestD2 = d2
            closestP = ap
          }
        }
        if (closestP) {
          m.panicTimer = Math.max(m.panicTimer || 0, def.panicDuration ?? 5.0)
          m.fleeThreatPos = [closestP.position[0], closestP.position[1], closestP.position[2]]
          const fpx = m.position[0] - closestP.position[0]
          const fpz = m.position[2] - closestP.position[2]
          const fpl = Math.hypot(fpx, fpz) || 1
          moveX = fpx / fpl
          moveZ = fpz / fpl
          targetSpeed = def.fleeSpeed ?? ((def.speed ?? 2.2) * 1.9)
        } else {
          m.wanderTimer -= dt
          if (m.wanderTimer <= 0) {
            m.wanderTimer = 2.0 + Math.random() * 3.0
            m.wanderDir = Math.random() < 0.72 ? this.pickSmartWanderDir(world, m, hw, h) : [0, 0, 0]
          }
          moveX = m.wanderDir[0]
          moveZ = m.wanderDir[2]
          targetSpeed = (moveX !== 0 || moveZ !== 0) ? (def.speed ?? 3.5) * 0.55 : 0
        }
      } else {
        m.wanderTimer -= dt
        if (m.wanderTimer <= 0) {
          m.wanderTimer = 2.0 + Math.random() * 3.0
          if (Math.random() < 0.72) {
            m.wanderDir = this.pickSmartWanderDir(world, m, hw, h)
          } else {
            m.wanderDir = [0, 0, 0]
          }
        }
        moveX = m.wanderDir[0]
        moveZ = m.wanderDir[2]
        targetSpeed = (moveX !== 0 || moveZ !== 0) ? (def.speed ?? 3.5) * 0.55 : 0
      }

      if (targetSpeed > 0.1 && (moveX !== 0 || moveZ !== 0)) {
        // Soft entity avoidance steering so packs & floating angels fan out instead of bundling together
        let sepX = 0
        let sepZ = 0
        this._forEachMobNear(m.position[0], m.position[2], 6.0, (other) => {
          if (!other || other === m || other === targetMob || other.isDying || other.def.stationary) return
          const oScale = other.isBaby ? 0.58 : 1.0
          const oHw = (other.def.hitbox?.width ?? 0.7) * 0.5 * oScale
          const oH = (other.def.hitbox?.height ?? 2.0) * oScale
          const ySlack = def.floating && other.def?.floating ? 1.2 : 0
          if (m.position[1] >= other.position[1] + oH + ySlack || other.position[1] >= m.position[1] + h + ySlack) return
          const avoidMult = def.floating && other.def?.floating ? 4.2 : 1.65
          const avoidR = (hw + oHw) * avoidMult
          const sdx = m.position[0] - other.position[0]
          const sdz = m.position[2] - other.position[2]
          const sd2 = sdx * sdx + sdz * sdz
          if (sd2 > 1e-4 && sd2 < avoidR * avoidR) {
            const sd = Math.sqrt(sd2)
            const weight = (avoidR - sd) / avoidR
            const pushWeight = def.floating && other.def?.floating ? 1.15 : 0.85
            sepX += (sdx / sd) * weight * pushWeight
            sepZ += (sdz / sd) * weight * pushWeight
          }
        })
        if (sepX !== 0 || sepZ !== 0) {
          const combX = moveX + sepX
          const combZ = moveZ + sepZ
          const combLen = Math.hypot(combX, combZ)
          if (combLen > 0.15) {
            moveX = combX / combLen
            moveZ = combZ / combLen
          }
        }
        const wantsJump = !def.floating && Boolean(
          (targetPos && targetPos[1] > m.position[1] + 0.35) ||
          (m.npcTargetPos && m.npcTargetPos[1] > m.position[1] + 0.35) ||
          (m.bfsTarget && !this.isNavCell(world, Math.floor(m.bfsTarget[0]), this._resolveWaterNavY(world, m.bfsTarget[0], m.position[1], m.bfsTarget[1]), Math.floor(m.bfsTarget[1])))
        )
        const steered = this.steerAroundObstacles(world, m, moveX, moveZ, hw, h, this._steerDirScratch, wantsJump, impassableLightThreshold, elapsedTime, m.lightLevel)
        moveX = steered[0]
        moveZ = steered[1]
      }

      if (m.id === 'npc' && m.isCuddlingBed && m.npcTask !== 'cuddle') {
        this.wakeFollowerFromBed(m, world)
      }

      const moveYaw = (targetSpeed > 0.05 && (moveX * moveX + moveZ * moveZ > 0.01))
        ? Math.atan2(moveX, moveZ)
        : null
      const useHeadTurn =
        this._supportsHeadTurn(m, def) &&
        !(def.canClimb && m.climbAttached && !m.isLungePrep && m.climbNormal[1] < 0.5)

      if (!Number.isFinite(m.headYaw)) m.headYaw = m.yaw
      const prevYaw = m.yaw

      if (!useHeadTurn) {
        const yawTarget = bodyDesiredYaw !== null
          ? bodyDesiredYaw
          : (desiredYaw !== null ? desiredYaw : moveYaw)
        if (yawTarget !== null) {
          m.idleLookYaw = null
          const diff = normalizeAngle(yawTarget - m.yaw)
          const maxTurn = (m.isCuddlingBed ? 16.0 : 8.5) * dt
          const step = diff * Math.min(1, (m.isCuddlingBed ? 16 : 9) * dt)
          m.yaw = normalizeAngle(m.yaw + Math.max(-maxTurn, Math.min(maxTurn, step)))
        } else if (!m.isFrozen && !stunnedByLight && m.id !== 'balloon' && targetSpeed <= 0.05 && !this._noRandomRoam(m)) {
          m.idleLookTimer -= dt
          if (m.idleLookTimer <= 0) {
            m.idleLookTimer = 2.0 + Math.random() * 2.8
            m.idleLookYaw = m.yaw + (Math.random() - 0.5) * 1.4
          }
          if (m.idleLookYaw !== null) {
            const diff = normalizeAngle(m.idleLookYaw - m.yaw)
            if (Math.abs(diff) < 0.03) {
              m.idleLookYaw = null
            } else {
              const maxTurn = 2.1 * dt
              const step = diff * Math.min(1, 3.2 * dt)
              m.yaw = normalizeAngle(m.yaw + Math.max(-maxTurn, Math.min(maxTurn, step)))
            }
          }
        }
        m.headYaw = m.yaw
      } else if (bodyDesiredYaw !== null || moveYaw !== null) {
        m.idleLookYaw = null
        const targetBodyYaw = bodyDesiredYaw !== null ? bodyDesiredYaw : moveYaw
        const diffBody = normalizeAngle(targetBodyYaw - m.yaw)
        const maxBodyTurn = (m.isCuddlingBed ? 16.0 : 8.5) * dt
        const stepBody = diffBody * Math.min(1, (m.isCuddlingBed ? 16 : 9) * dt)
        m.yaw = normalizeAngle(m.yaw + Math.max(-maxBodyTurn, Math.min(maxBodyTurn, stepBody)))

        const rawHeadTarget = bodyDesiredYaw !== null
          ? bodyDesiredYaw
          : (desiredYaw !== null ? desiredYaw : moveYaw)
        const clampedOffset = Math.max(
          -HEAD_TURN_LIMIT_RAD,
          Math.min(HEAD_TURN_LIMIT_RAD, normalizeAngle(rawHeadTarget - m.yaw))
        )
        const targetHeadYaw = normalizeAngle(m.yaw + clampedOffset)
        const diffHead = normalizeAngle(targetHeadYaw - m.headYaw)
        const maxHeadTurn = (m.isCuddlingBed ? 16.0 : 10.5) * dt
        const stepHead = diffHead * Math.min(1, (m.isCuddlingBed ? 16 : 12) * dt)
        m.headYaw = normalizeAngle(m.headYaw + Math.max(-maxHeadTurn, Math.min(maxHeadTurn, stepHead)))
      } else {
        // Stationary with no forced body yaw: head rotates first; body only turns once head hits turn limit
        let lookTarget = null
        let isIdleGlance = false
        if (desiredYaw !== null) {
          m.idleLookYaw = null
          lookTarget = desiredYaw
        } else if (!m.isFrozen && !stunnedByLight && m.id !== 'balloon' && !this._noRandomRoam(m)) {
          m.idleLookTimer -= dt
          if (m.idleLookTimer <= 0) {
            m.idleLookTimer = 2.0 + Math.random() * 2.8
            m.idleLookYaw = normalizeAngle(m.yaw + (Math.random() - 0.5) * 2.3)
          }
          if (m.idleLookYaw !== null) {
            if (Math.abs(normalizeAngle(m.idleLookYaw - m.headYaw)) < 0.03) {
              m.idleLookYaw = null
            } else {
              lookTarget = m.idleLookYaw
              isIdleGlance = true
            }
          }
        }

        if (lookTarget !== null) {
          const diffHead = normalizeAngle(lookTarget - m.headYaw)
          const maxHeadTurn = (isIdleGlance ? 3.2 : 9.5) * dt
          const stepHead = diffHead * Math.min(1, (isIdleGlance ? 4.5 : 11.5) * dt)
          m.headYaw = normalizeAngle(m.headYaw + Math.max(-maxHeadTurn, Math.min(maxHeadTurn, stepHead)))

          const headRel = normalizeAngle(m.headYaw - m.yaw)
          if (Math.abs(headRel) > HEAD_TURN_LIMIT_RAD) {
            const limitBodyYaw = normalizeAngle(
              m.headYaw - (headRel > 0 ? HEAD_TURN_LIMIT_RAD : -HEAD_TURN_LIMIT_RAD)
            )
            const diffBody = normalizeAngle(limitBodyYaw - m.yaw)
            const maxBodyTurn = (isIdleGlance ? 2.4 : 6.8) * dt
            const stepBody = diffBody * Math.min(1, (isIdleGlance ? 3.8 : 9.0) * dt)
            m.yaw = normalizeAngle(m.yaw + Math.max(-maxBodyTurn, Math.min(maxBodyTurn, stepBody)))

            const clampedRel = Math.max(
              -HEAD_TURN_MAX_TWIST_RAD,
              Math.min(HEAD_TURN_MAX_TWIST_RAD, normalizeAngle(m.headYaw - m.yaw))
            )
            m.headYaw = normalizeAngle(m.yaw + clampedRel)
          }
        }
      }

      const yawDelta = normalizeAngle(m.yaw - prevYaw)
      m.yawSpeed = Math.abs(yawDelta) / Math.max(0.001, dt) * (180 / Math.PI)

      // 4. Physics Integration
      const prevX = m.position[0]
      const prevY = m.position[1]
      const prevZ = m.position[2]
      if (def.canClimb && m.climbAttached && !def.floating) {
        // 3D Surface Climbing Movement (floor, walls, and ceilings!)
        let gx = moveX
        let gy = 0
        let gz = moveZ
        let prefersClimbUp = false

        if (m.isLungePrep && targetPos) {
          const lx = targetPos[0] - m.position[0]
          const lz = targetPos[2] - m.position[2]
          const ll = Math.hypot(lx, lz) || 1
          m.climbForward[0] = lx / ll
          m.climbForward[1] = 0
          m.climbForward[2] = lz / ll
          this.stepClimbingMob(dt, world, m, hw, h, [0, 0, 0], 0, false)
        } else if (fleeLightDir) {
          // Fleeing light/campfire: strongly prefer climbing UP onto dark walls & ceilings
          gx = fleeLightDir[0]
          gy = m.position[1] < 7.2 ? 0.78 : 0.0
          gz = fleeLightDir[1]
          prefersClimbUp = true
          const gl = Math.hypot(gx, gy, gz) || 1
          this.stepClimbingMob(dt, world, m, hw, h, [gx / gl, gy / gl, gz / gl], targetSpeed, prefersClimbUp)
        } else if (senseMode === 'spider_ambush' && targetPlayer && !m.isFrozen) {
          const tp = targetPlayer.position
          const tCam = targetPlayer.camFront || [0, 0, -1]
          if (m.spiderPhase === 'evade') {
            if (m.spiderHidePos) {
              const hx = m.spiderHidePos[0] - m.position[0]
              const hy = m.spiderHidePos[1] - m.position[1]
              const hz = m.spiderHidePos[2] - m.position[2]
              const hl = Math.hypot(hx, hy, hz) || 1
              gx = hx / hl; gy = hy / hl; gz = hz / hl
              targetSpeed = (def.chaseSpeed ?? 6.4) * 1.1
            } else {
              // No explicit cover found: bolt sideways + UP onto nearest wall/ceiling
              const wallPos = this.findNearbyClimbWall(world, m, hw, h, 4)
              if (wallPos && m.climbNormal[1] > 0.5) {
                const wx = wallPos[0] - m.position[0]
                const wz = wallPos[2] - m.position[2]
                const wl = Math.hypot(wx, wz) || 1
                gx = wx / wl; gy = 0.55; gz = wz / wl
              } else {
                const awayX = m.position[0] - tp[0]
                const awayZ = m.position[2] - tp[2]
                const al = Math.hypot(awayX, awayZ) || 1
                gx = awayX / al; gy = m.position[1] < 7.2 ? 0.72 : 0; gz = awayZ / al
              }
              targetSpeed = (def.chaseSpeed ?? 6.4) * 1.05
            }
            prefersClimbUp = true
          } else {
            // 'stalk': creep into player's blind spot & take ceiling high ground!
            const distP = Math.hypot(tp[0] - m.position[0], tp[2] - m.position[2])
            if (m.climbNormal[1] > 0.5 && distP > 5.5 && m.provokedTimer <= 0) {
              const climbWall = this.findNearbyClimbWall(world, m, hw, h, 4)
              if (climbWall) {
                const wx = climbWall[0] - m.position[0]
                const wz = climbWall[2] - m.position[2]
                const wl = Math.hypot(wx, wz) || 1
                gx = wx / wl; gy = 0.45; gz = wz / wl
                prefersClimbUp = true
              } else {
                gy = 0.35
                prefersClimbUp = true
              }
            } else if (Math.abs(m.climbNormal[1]) < 0.5) {
              // Currently climbing vertical wall: keep climbing up toward ceiling unless very close
              gy = (m.position[1] < tp[1] + 2.8 && distP > 3.2) ? 0.85 : ((tp[1] + 1.0 - m.position[1]) * 0.4)
              const flX = tp[0] - tCam[0] * 1.8 - m.position[0]
              const flZ = tp[2] - tCam[2] * 1.8 - m.position[2]
              const fll = Math.hypot(flX, flZ) || 1
              gx = (flX / fll) * 0.65; gz = (flZ / fll) * 0.65
              prefersClimbUp = true
            } else if (m.climbNormal[1] < -0.5) {
              // Upside down on ceiling: stalk silently right behind/above player
              const aimX = (m.provokedTimer > 0 ? tp[0] : (tp[0] - tCam[0] * 2.1)) - m.position[0]
              const aimZ = (m.provokedTimer > 0 ? tp[2] : (tp[2] - tCam[2] * 2.1)) - m.position[2]
              const al = Math.hypot(aimX, aimZ) || 1
              gx = aimX / al; gy = 0; gz = aimZ / al
              prefersClimbUp = false
            } else {
              // Floor final close-in behind player
              const aimX = (m.provokedTimer > 0 ? tp[0] : (tp[0] - tCam[0] * 1.8)) - m.position[0]
              const aimZ = (m.provokedTimer > 0 ? tp[2] : (tp[2] - tCam[2] * 1.8)) - m.position[2]
              const al = Math.hypot(aimX, aimZ) || 1
              if (moveX === 0 && moveZ === 0) {
                gx = aimX / al; gz = aimZ / al
              }
              gy = 0
              prefersClimbUp = distP > 5.0
            }
            if (distP > 14 && !bestStalkLos) {
              targetSpeed = (def.chaseSpeed ?? 6.4) * 0.85
            } else if (m.provokedTimer > 0) {
              targetSpeed = def.chaseSpeed ?? 6.4
            } else {
              targetSpeed = Math.max(targetSpeed, (def.speed ?? 3.2) * 1.08)
            }
          }
          const gl = Math.hypot(gx, gy, gz) || 1
          this.stepClimbingMob(dt, world, m, hw, h, [gx / gl, gy / gl, gz / gl], targetSpeed, prefersClimbUp)
        } else {
          // Idle/wander climbing: actively climb nearby walls onto ceilings!
          if (m.spiderClimbBiasTimer <= 0 && m.climbNormal[1] > 0.5) {
            m.spiderClimbBiasTimer = 2.5 + Math.random() * 3.5
            const wallSpot = this.findNearbyClimbWall(world, m, hw, h, 4)
            if (wallSpot) {
              const wx = wallSpot[0] - m.position[0]
              const wz = wallSpot[2] - m.position[2]
              const wl = Math.hypot(wx, wz) || 1
              gx = wx / wl; gz = wz / wl
              gy = 0.6
              targetSpeed = def.speed ?? 3.2
              prefersClimbUp = true
            }
          } else if (Math.abs(m.climbNormal[1]) < 0.5) {
            gy = 0.82
            prefersClimbUp = true
          } else {
            gy = 0
            prefersClimbUp = m.climbNormal[1] > 0.5 && Math.random() < 0.45
          }
          const gl = Math.hypot(gx, gy, gz) || 1
          this.stepClimbingMob(dt, world, m, hw, h, [gx / gl, gy / gl, gz / gl], m.isFrozen ? 0 : targetSpeed, prefersClimbUp)
        }
        this.depenetrateMob(world, m, hw, h)
      }

      if (m.waterHopTimer > 0) m.waterHopTimer = Math.max(0, m.waterHopTimer - dt)
      const waterState = (!def.floating && !def.stationary)
        ? this.getMobWaterState(world, m, hw, h)
        : { inWater: false, surfaceY: -Infinity, submergence: 0 }
      m.inWater = waterState.inWater
      m.waterSubmergence = waterState.submergence || 0
      m.waterSurfaceY = waterState.surfaceY

      if (m.inWater && def.waterWeakness) {
        const ww = def.waterWeakness
        m.waterSparkTimer = (m.waterSparkTimer ?? 0) - dt
        if (m.waterSparkTimer <= 0) {
          m.waterSparkTimer = ww.sparkInterval ?? 0.14
          if (particles) {
            particles.spawnEffect(ww.particle || 'electrical_spark', [
              m.position[0] + (Math.random() - 0.5) * 0.7,
              m.position[1] + Math.min(h * 0.75, Math.max(0.35, h * 0.45)),
              m.position[2] + (Math.random() - 0.5) * 0.7,
            ], { count: 5 })
          }
          if (audio || this.onNetworkSound) {
            this._play3D(audio, ww.sound || 'electric_spark', m.position, {
              volume: 0.65,
              pitchMin: 0.85,
              pitchMax: 1.38,
              maxDistance: 24,
            })
          }
        }
        m.waterDamageTimer = (m.waterDamageTimer ?? 0.15) - dt
        if (m.waterDamageTimer <= 0) {
          m.waterDamageTimer = ww.interval ?? 0.6
          if (audio || this.onNetworkSound) {
            this._play3D(audio, ww.shockSound || 'electric_shock', m.position, {
              volume: 0.58,
              pitchMin: 0.92,
              pitchMax: 1.22,
              maxDistance: 24,
            })
          }
          const killedByWater = this.damageMob(m, ww.damage ?? 3, null, itemEntities, audio, false, 'water')
          if (killedByWater) continue
        }
      } else if (def.waterWeakness) {
        m.waterDamageTimer = Math.min(m.waterDamageTimer ?? 0.15, 0.15)
        m.waterSparkTimer = 0
        m.waterClawTimer = 0.18
      }

      if (def.canClimb && m.climbAttached && m.inWater && waterState.submergence > 0.28) {
        m.climbAttached = false
        m.climbNormal[0] = 0
        m.climbNormal[1] = 1
        m.climbNormal[2] = 0
        m.climbCooldown = 0.4
      }

      const usedClimbingStep = Boolean(def.canClimb && m.climbAttached && !def.floating)
      const wasGrounded = m.onGround

      if (m.isCuddlingBed) {
        m.velocity[0] = 0
        m.velocity[1] = 0
        m.velocity[2] = 0
        m.onGround = true
        m.airTime = 0
        m.airPeakY = m.position[1]
      } else if (!usedClimbingStep) {
        const cantSwimInWater = Boolean(m.inWater && def.canSwim === false)
        const isDeepWaterNonSwimmer = cantSwimInWater && !m.onGround && waterState.submergence >= 0.68
        if (cantSwimInWater && !isDeepWaterNonSwimmer) {
          // Shallow water: try to steer out toward the nearest dry bank while still shorting out
          const dryBank = this._findNearestDryBankTarget(world, m, 8)
          if (dryBank) {
            const bdx = dryBank[0] - m.position[0]
            const bdz = dryBank[2] - m.position[2]
            const bd = Math.hypot(bdx, bdz) || 1
            moveX = bdx / bd
            moveZ = bdz / bd
          }
        }
        const isHumSwim = def.canSwim !== false && this._isHumanoidSwimmer(m.id, def)
        const waterSpeedMult = m.inWater
          ? (cantSwimInWater ? (isDeepWaterNonSwimmer ? 0.22 : 0.36) : (isHumSwim ? (m.isSprintingFollower || m.isAggro ? 0.78 : 0.68) : 0.50))
          : 1.0
        const effectiveTargetSpeed = targetSpeed * waterSpeedMult

        if (m.knockbackTimer > 0) {
          const dragRate = m.inWater ? 7.5 : (m.onGround ? 8.5 : 1.75)
          const drag = Math.exp(-dragRate * dt)
          m.velocity[0] *= drag
          m.velocity[2] *= drag
        } else if (m.isFrozen) {
          m.velocity[0] = 0
          m.velocity[2] = 0
        } else if (m.lungeAirTimer <= 0) {
          const accelRate = m.inWater
            ? 6.8
            : ((!m.onGround && m.jumpCooldown > 0 && m.velocity[1] > -2.5) ? 16 : 10)
          const k = 1 - Math.exp(-accelRate * dt)
          m.velocity[0] += (moveX * effectiveTargetSpeed - m.velocity[0]) * k
          m.velocity[2] += (moveZ * effectiveTargetSpeed - m.velocity[2]) * k
        }

        if (!def.floating) {
          this.depenetrateMob(world, m, hw, h)
        }

        const suppressElevatedJump = Boolean(
          m.elevatedUnreachableTimer > 0 &&
          targetPos &&
          (targetPos[1] - m.position[1]) > 1.55
        )
        const triggerWaterShoreHop = (dirX, dirZ) => {
          const dLen = Math.hypot(dirX, dirZ) || 1
          const hdx = dirX / dLen
          const hdz = dirZ / dLen
          m.velocity[1] = 7.8
          m.onGround = false
          m.jumpCooldown = 0.42
          m.waterHopTimer = 0.44
          const hopCarry = Math.max(Math.hypot(m.velocity[0], m.velocity[2]), Math.min(4.2, Math.max(2.4, effectiveTargetSpeed)))
          m.velocity[0] = hdx * hopCarry
          m.velocity[2] = hdz * hopCarry
        }
        if (
          !def.floating &&
          !suppressElevatedJump &&
          !m.isFrozen &&
          !stunnedByLight &&
          m.knockbackTimer <= 0 &&
          targetSpeed > 0.1 &&
          (moveX !== 0 || moveZ !== 0) &&
          m.jumpCooldown <= 0
        ) {
          if (m.inWater) {
            if (this._hasWaterBankAhead(world, m, moveX, moveZ, hw, h, waterState.surfaceY)) {
              triggerWaterShoreHop(moveX, moveZ)
            }
          } else if (
            m.onGround &&
            (this.canJumpObstacle(world, m.position[0], m.position[1], m.position[2], moveX, moveZ, hw, h) ||
              (isRunDim && targetSpeed > 4.0 && this.canJumpRunGap(world, m.position[0], m.position[1], m.position[2], moveX, moveZ, hw, h)))
          ) {
            m.velocity[1] = 8.55
            m.onGround = false
            m.jumpCooldown = isRunDim ? 0.34 : 0.45
            const curHoriz = Math.hypot(m.velocity[0], m.velocity[2])
            const launchSpeed = isRunDim
              ? Math.max(curHoriz, targetSpeed * 0.94)
              : Math.max(curHoriz, Math.min(Math.max(2.6, targetSpeed), 4.0))
            const jLen = Math.hypot(moveX, moveZ) || 1
            m.velocity[0] = (moveX / jLen) * launchSpeed
            m.velocity[2] = (moveZ / jLen) * launchSpeed
          }
        }

        if (def.floating) {
          if (m.id === 'balloon' && m.carriedByUid > 0) {
            let holder = null
            for (let hi = 0; hi < this.mobs.length; hi++) {
              const cand = this.mobs[hi]
              if (cand && !cand.isDying && cand.id === 'partygoer' && cand.uid === m.carriedByUid) {
                holder = cand
                break
              }
            }
            if (!holder || holder.isAggro || holder.carryingBalloonUid !== m.uid) {
              m.carriedByUid = 0
            } else {
              // Anchor balloon string to holder's posed left hand (with corrected local fallback)
              let wx
              let wy
              let wz
              if (
                Array.isArray(holder._balloonHandWorld) &&
                Number.isFinite(holder._balloonHandWorld[0]) &&
                Number.isFinite(holder._balloonHandWorld[1]) &&
                Number.isFinite(holder._balloonHandWorld[2]) &&
                (elapsedTime - (holder._balloonHandWorldTime ?? -99)) < 0.5
              ) {
                wx = holder._balloonHandWorld[0]
                wy = holder._balloonHandWorld[1]
                wz = holder._balloonHandWorld[2]
              } else {
                const sinY = Math.sin(holder.yaw)
                const cosY = Math.cos(holder.yaw)
                const handLocalX = 0.58
                const handLocalZ = 0.80
                wx = holder.position[0] + handLocalX * cosY + handLocalZ * sinY
                wz = holder.position[2] - handLocalX * sinY + handLocalZ * cosY
                wy = holder.position[1] + 1.09
              }
              // Keep held balloons cleanly anchored to the partygoer's hand without solid-block clamping
              m.position[0] = wx
              m.position[1] = wy
              m.position[2] = wz
              m.renderY = wy
              m.velocity[0] = holder.velocity[0]
              m.velocity[1] = 0
              m.velocity[2] = holder.velocity[2]
              m.groundSpeed = Math.hypot(m.velocity[0], m.velocity[2])
              if (!m.isFrozen) {
                m.animTime += dt
              }
              updateAnimationController(m.animCtrl, 'idle', dt, 0, def.speed ?? 1.35)
              const bCtx = m.molangCtx
              if (bCtx) {
                if (!m.isFrozen) bCtx.lifeTime += dt
                bCtx.animTime = m.animCtrl.stateTime
                bCtx.movementSpeed = 0
                bCtx.groundSpeed = 0
                bCtx.verticalSpeed = 0
                bCtx.isOnGround = 0
                bCtx.isMoving = 0
                bCtx.isFrozen = m.isFrozen ? 1 : 0
                bCtx.isAggro = 0
              }
              this._syncMobSpatialCell(m)
              continue
            }
          }
          if (!Number.isFinite(m.position[0]) || !Number.isFinite(m.position[1]) || !Number.isFinite(m.position[2])) {
            m.velocity[0] = 0; m.velocity[1] = 0; m.velocity[2] = 0
            continue
          }
          const groundY = world.getSurfaceHeight(m.position[0], m.position[2])
          const ix = Math.floor(m.position[0])
          const iz = Math.floor(m.position[2])
          const giy = Math.floor(groundY)
          const hasFloorBelow = Number.isFinite(groundY) && giy >= 1 && world.isSolid(ix, giy - 1, iz)
          let ceilY = CHUNK_HEIGHT - 2
          const scanStart = Math.max(1, hasFloorBelow ? giy + 1 : Math.floor(m.position[1]))
          for (let cy = scanStart; cy < CHUNK_HEIGHT; cy++) {
            if (world.isSolid(ix, cy, iz)) {
              ceilY = cy - h - 0.15
              break
            }
          }
          const hoverBias = Number.isFinite(m.stalkHoverBias) ? m.stalkHoverBias : 0
          const worldFloorY = world.floorY ?? FLOOR_Y
          let baseHover
          if (hasFloorBelow) {
            baseHover = groundY + 1.45 + hoverBias
            if (world.dimension === 'dream_sky_islands') {
              m._balloonAnchorY = groundY + 1.45
            }
          } else if (world.dimension === 'dream_sky_islands') {
            const dimDef = Registry.getDimensionDef(world.dimension)
            const voidFloor = typeof dimDef?.voidThreshold === 'number' ? dimDef.voidThreshold : 12
            const skyRefY = Number.isFinite(world.dreamSpawnPos?.y) ? world.dreamSpawnPos.y : (voidFloor + 29)
            const minSafeSkyY = Math.max(voidFloor + 10, skyRefY - 10)
            const rawAnchor = Number.isFinite(m._balloonAnchorY)
              ? m._balloonAnchorY
              : (Number.isFinite(py) && py > voidFloor + 6 ? py + 1.15 : skyRefY + 1.2)
            baseHover = Math.max(minSafeSkyY, Math.min(CHUNK_HEIGHT - 6, rawAnchor + hoverBias))
            m._balloonAnchorY = Math.max(minSafeSkyY, Math.min(CHUNK_HEIGHT - 6, rawAnchor))
          } else {
            baseHover = Math.max(worldFloorY + 1.5, Math.min(CHUNK_HEIGHT - 4, (Number.isFinite(py) ? py : worldFloorY + 1.5) + 0.95 + hoverBias))
          }
          if (def.stalkPlayer && m.stalkBehaviorPhase === 'curious' && Array.isArray(m.stalkCuriousPos)) {
            const curiousY = m.stalkCuriousPos[1]
            if (Number.isFinite(curiousY)) {
              const minSafeY = hasFloorBelow ? groundY + 0.85 : (worldFloorY + 0.5)
              baseHover = Math.max(minSafeY, curiousY)
            }
          }
          if (m.isFrozen) {
            m.velocity[1] = 0
          } else {
            const desiredY = Math.min(ceilY, baseHover + Math.sin(m.animTime * 2.1) * 0.22)
            const velY = (desiredY - m.position[1]) * 3.5
            m.velocity[1] = Number.isFinite(velY) ? Math.max(-12, Math.min(12, velY)) : 0
            const nextY = m.position[1] + m.velocity[1] * dt
            if (Number.isFinite(nextY) && !this.collidesAt(world, m.position[0], nextY, m.position[2], hw, h)) {
              m.position[1] = nextY
            }
          }
        } else {
          if (m.inWater && Number.isFinite(waterState.surfaceY)) {
            if (def.canSwim === false) {
              // Cannot swim: sinks heavily while frantically clawing upward toward the surface
              m.velocity[1] -= 14.0 * dt
              m.waterClawTimer = (m.waterClawTimer ?? 0.2) - dt
              if (m.waterClawTimer <= 0 && !m.isFrozen) {
                m.waterClawTimer = 0.42 + Math.random() * 0.24
                m.velocity[1] = Math.max(m.velocity[1], 2.5 + Math.random() * 1.4)
                m.attackAnimDuration = 0.35
                m.attackAnimTimer = 0.35
                if (particles) {
                  particles.spawnEffect(def.waterWeakness?.particle || 'electrical_spark', [
                    m.position[0] + (Math.random() - 0.5) * 0.6,
                    Math.min(waterState.surfaceY + 0.08, m.position[1] + h * 0.8),
                    m.position[2] + (Math.random() - 0.5) * 0.6,
                  ], { count: 4 })
                }
              }
              m.velocity[1] *= Math.exp(-3.4 * dt)
              m.velocity[1] = Math.max(-5.2, Math.min(4.2, m.velocity[1]))
            } else if (m.waterHopTimer > 0 && m.velocity[1] > 0) {
              // Let shore-exit hops clear the pool ledge cleanly without buoyancy drag fighting upward velocity
              m.velocity[1] -= 20.0 * dt
            } else {
              const bobPhase = isHumSwim ? Math.sin(m.animTime * 3.8) * 0.035 : Math.sin(m.animTime * 3.1) * 0.045
              const draftDepth = isHumSwim ? Math.min(0.56, Math.max(0.34, h * 0.31)) : Math.min(0.42, Math.max(0.24, h * 0.34))
              const targetFloatY = waterState.surfaceY - draftDepth + bobPhase
              const errY = targetFloatY - m.position[1]
              if (errY > 0.02) {
                // Buoyant lift keeps entities high enough at the water surface to step/hop onto pool ledges
                m.velocity[1] += Math.min(32.0, 10.5 + errY * 28.0) * dt
              } else {
                m.velocity[1] -= 6.8 * dt
              }
              m.velocity[1] *= Math.exp(-5.0 * dt)
              m.velocity[1] = Math.max(-3.8, Math.min(7.8, m.velocity[1]))
            }
          } else {
            m.velocity[1] -= 26.0 * dt
          }
          const prevYPos = m.position[1]
          const nextY = prevYPos + m.velocity[1] * dt
          if (!this.collidesAt(world, m.position[0], nextY, m.position[2], hw, h)) {
            m.position[1] = nextY
            m.onGround = false
          } else {
            if (m.velocity[1] < 0) {
              const top = this.groundHeightAt(world, m.position[0], nextY, m.position[2], hw, h, Math.max(prevYPos, nextY) + 0.55)
              if (top > -Infinity && !this.collidesAt(world, m.position[0], top, m.position[2], hw, h)) {
                m.position[1] = top
              } else if (!this.collidesAt(world, m.position[0], prevYPos, m.position[2], hw, h)) {
                m.position[1] = prevYPos
              } else {
                m.position[1] = top > -Infinity ? top : Math.floor(prevYPos) + 1
              }
              m.onGround = true
              if (def.canClimb && !m.inWater && m.climbCooldown <= 0) {
                m.climbAttached = true
                m.climbNormal[0] = 0; m.climbNormal[1] = 1; m.climbNormal[2] = 0
              }
            } else if (def.canClimb && !m.inWater && m.climbCooldown <= 0 && m.velocity[1] > 0) {
              // Reached ceiling while airborne/jumping -> latch onto ceiling!
              m.climbAttached = true
              m.climbNormal[0] = 0; m.climbNormal[1] = -1; m.climbNormal[2] = 0
              m.onGround = true
            }
            m.velocity[1] = 0
          }
        }

        const waterMaxStep = m.inWater ? 0.78 : 0.55
        const nextX = m.position[0] + m.velocity[0] * dt
        const lightBlockedX = impassableLightThreshold > 0 && !m.isFrozen &&
          this._isLightBlocked(world, nextX, m.position[1], m.position[2], impassableLightThreshold, elapsedTime, m.lightLevel)
        if (lightBlockedX) {
          m.velocity[0] = 0
        } else if (!this.collidesAt(world, nextX, m.position[1], m.position[2], hw, h)) {
          m.position[0] = nextX
        } else if (!def.floating && (m.onGround || m.inWater)) {
          const stepY = this.stepUpHeight(world, nextX, m.position[1], m.position[2], hw, h, waterMaxStep)
          if (stepY !== null) {
            m.position[0] = nextX
            m.position[1] = stepY
          } else {
            if (
              m.inWater &&
              m.waterHopTimer <= 0 &&
              m.jumpCooldown <= 0 &&
              targetSpeed > 0.1 &&
              !this.collidesAt(world, nextX, Math.max(m.position[1] + 0.92, (waterState.surfaceY || m.position[1]) + 0.22), m.position[2], hw * 0.92, h)
            ) {
              triggerWaterShoreHop(moveX || m.velocity[0], moveZ)
            } else if (def.canClimb && !m.inWater && m.climbCooldown <= 0) {
              m.climbAttached = true
              m.climbNormal[0] = m.velocity[0] > 0 ? -1 : 1
              m.climbNormal[1] = 0
              m.climbNormal[2] = 0
            } else {
              m.velocity[0] = 0
            }
          }
        } else {
          if (def.canClimb && !m.inWater && m.climbCooldown <= 0 && m.lungeAirTimer <= 0 && Math.abs(m.velocity[0]) > 0.1) {
            m.climbAttached = true
            m.climbNormal[0] = m.velocity[0] > 0 ? -1 : 1
            m.climbNormal[1] = 0
            m.climbNormal[2] = 0
          }
          m.velocity[0] = 0
        }

        const nextZ = m.position[2] + m.velocity[2] * dt
        const lightBlockedZ = impassableLightThreshold > 0 && !m.isFrozen &&
          this._isLightBlocked(world, m.position[0], m.position[1], nextZ, impassableLightThreshold, elapsedTime, m.lightLevel)
        if (lightBlockedZ) {
          m.velocity[2] = 0
        } else if (!this.collidesAt(world, m.position[0], m.position[1], nextZ, hw, h)) {
          m.position[2] = nextZ
        } else if (!def.floating && (m.onGround || m.inWater)) {
          const stepY = this.stepUpHeight(world, m.position[0], m.position[1], nextZ, hw, h, waterMaxStep)
          if (stepY !== null) {
            m.position[2] = nextZ
            m.position[1] = stepY
          } else {
            if (
              m.inWater &&
              m.waterHopTimer <= 0 &&
              m.jumpCooldown <= 0 &&
              targetSpeed > 0.1 &&
              !this.collidesAt(world, m.position[0], Math.max(m.position[1] + 0.92, (waterState.surfaceY || m.position[1]) + 0.22), nextZ, hw * 0.92, h)
            ) {
              triggerWaterShoreHop(moveX, moveZ || m.velocity[2])
            } else if (def.canClimb && !m.inWater && m.climbCooldown <= 0) {
              m.climbAttached = true
              m.climbNormal[0] = 0
              m.climbNormal[1] = 0
              m.climbNormal[2] = m.velocity[2] > 0 ? -1 : 1
            } else {
              m.velocity[2] = 0
            }
          }
        } else {
          if (def.canClimb && !m.inWater && m.climbCooldown <= 0 && m.lungeAirTimer <= 0 && Math.abs(m.velocity[2]) > 0.1) {
            m.climbAttached = true
            m.climbNormal[0] = 0
            m.climbNormal[1] = 0
            m.climbNormal[2] = m.velocity[2] > 0 ? -1 : 1
          }
          m.velocity[2] = 0
        }

        if (!def.floating) {
          this.depenetrateMob(world, m, hw, h)
        }
      }

      // Smooth visual surface normal & forward orientation for climbing mobs
      if (def.canClimb) {
        if (!m.climbAttached) {
          m.climbNormal[0] = 0
          m.climbNormal[1] = 1
          m.climbNormal[2] = 0
        }
        const tgtNx = m.climbAttached ? m.climbNormal[0] : 0
        const tgtNy = m.climbAttached ? m.climbNormal[1] : 1
        const tgtNz = m.climbAttached ? m.climbNormal[2] : 0
        const normAlpha = 1 - Math.exp(-15 * dt)
        const tgtFx = m.climbAttached ? m.climbForward[0] : Math.sin(m.yaw)
        const tgtFy = m.climbAttached ? m.climbForward[1] : 0
        const tgtFz = m.climbAttached ? m.climbForward[2] : Math.cos(m.yaw)
        rotateUnitVecToward(
          m.renderNormal,
          tgtNx, tgtNy, tgtNz,
          normAlpha,
          m.renderForward[0] || tgtFx, m.renderForward[1] || tgtFy, m.renderForward[2] || tgtFz
        )
        rotateUnitVecToward(m.renderForward, tgtFx, tgtFy, tgtFz, normAlpha, tgtNx, tgtNy, tgtNz)
      }

      if (!def.floating) {
        if (m.inWater) {
          m.airTime = 0
          m.airPeakY = m.position[1]
        } else if (!m.onGround) {
          m.airTime = (m.airTime || 0) + dt
          m.airPeakY = Math.max(m.airPeakY ?? m.position[1], m.position[1])
        } else {
          if (!wasGrounded && (m.airTime >= 0.14 || ((m.airPeakY ?? m.position[1]) - m.position[1]) >= 0.35)) {
            const assets = this.getEntityAssets(def)
            const landAnim = this._getExactStateAnim(assets, m.id, def.animations || null, 'land')
            if (landAnim) {
              m.landAnimDuration = landAnim.length || 0.28
              m.landAnimTimer = m.landAnimDuration
            }
            if (dist < 24 && !def.floating && !m._isHallucination && !m.isFrozen && m.id !== 'diner_patron') {
              const landKey = m.inWater ? 'cloth_step' : (def.stepSound || def.sounds?.step || this._getFloorStepSoundKey(world, m.position[0], m.position[1], m.position[2]))
              const isHeavy = m.id === 'warden' || m.id === 'hollow_maw'
              this._play3D(audio, m.id === 'warden' ? 'stone_step' : landKey, m.position, {
                volume: isHeavy ? 0.56 : 0.34,
                pitchMin: isHeavy ? 0.50 : 0.78,
                pitchMax: isHeavy ? 0.62 : 0.94,
                maxDistance: isHeavy ? 28 : 20,
                reverb: 0.48,
              })
            }
          }
          m.airTime = 0
          m.airPeakY = m.position[1]
        }
        m.wasOnGround = m.onGround
      }

      // Smooth visual elevation (renderY) across block step-ups without affecting physical AABB
      if (Math.abs(m.position[1] - m.renderY) > 1.5) {
        m.renderY = m.position[1]
      } else {
        m.renderY += (m.position[1] - m.renderY) * (1 - Math.exp(-16 * dt))
      }

      const actualSurfSpeed = usedClimbingStep
        ? Math.hypot(m.position[0] - prevX, m.position[1] - prevY, m.position[2] - prevZ) / Math.max(0.001, dt)
        : Math.hypot(m.position[0] - prevX, m.position[2] - prevZ) / Math.max(0.001, dt)
      const velSurf = usedClimbingStep
        ? Math.hypot(m.velocity[0], m.velocity[1], m.velocity[2])
        : Math.hypot(m.velocity[0], m.velocity[2])
      m.groundSpeed = (m.isFrozen || m.isCuddlingBed) ? 0 : (usedClimbingStep ? Math.max(actualSurfSpeed, velSurf * 0.7) : (actualSurfSpeed * 0.65 + velSurf * 0.35))
      m.walkDistance += m.groundSpeed * dt
      const canStep = !def.floating &&
        !m._isHallucination &&
        !m.isFrozen &&
        !m.isCuddlingBed &&
        m.id !== 'diner_patron' &&
        (m.onGround || m.inWater || (usedClimbingStep && m.climbAttached)) &&
        m.groundSpeed > (m.id === 'warden' ? 1.2 : 0.55)
      if (canStep) {
        const isFast = Boolean(m.isAggro && m.groundSpeed > (m.id === 'warden' ? 4.2 : 3.4))
        const isClimbing = Boolean(usedClimbingStep && m.climbAttached)
        const profile = this._getMobStepProfile(m, def, isFast, isClimbing)
        if (!Number.isFinite(m._nextStepDist) || m._nextStepDist < m.walkDistance - 4.0) {
          m._nextStepDist = m.walkDistance + profile.stride * 0.75
        }
        if (m.walkDistance >= m._nextStepDist) {
          m._nextStepDist = m.walkDistance + profile.stride
          const audioCullDist = profile.maxDistance + 2
          if (audio && dist < audioCullDist) {
            const rawKey = profile.forceKey
              || (m.inWater ? 'cloth_step' : null)
              || def.stepSound
              || def.sounds?.step
              || (isClimbing ? 'stone_step' : this._getFloorStepSoundKey(world, m.position[0], m.position[1], m.position[2]))
            const vol = m.inWater ? profile.volume * 0.68 : profile.volume
            const pMin = m.inWater ? 0.64 : profile.pitchMin
            const pMax = m.inWater ? 0.80 : profile.pitchMax
            this._play3D(audio, rawKey, m.position, {
              volume: vol,
              pitchMin: pMin,
              pitchMax: pMax,
              maxDistance: profile.maxDistance,
              rolloff: profile.rolloff,
              reverb: 0.48,
            })
          }
        }
      }

      // Stuck recovery: detect wall-grinding when trying to move and switch to BFS / re-pick open wander direction
      if (targetSpeed > 0.6 && !m.isFrozen) {
        m.stuckTimer += dt
        if (m.stuckTimer >= 0.40) {
          const moved = usedClimbingStep
            ? Math.hypot(
                m.position[0] - m.lastProgressPos[0],
                m.position[1] - (m.lastProgressY ?? m.position[1]),
                m.position[2] - m.lastProgressPos[1]
              )
            : Math.hypot(
                m.position[0] - m.lastProgressPos[0],
                m.position[2] - m.lastProgressPos[1]
              )
          m.lastProgressPos[0] = m.position[0]
          m.lastProgressPos[1] = m.position[2]
          m.lastProgressY = m.position[1]
          m.stuckTimer = 0
          if (moved < 0.16) {
            m._steerSide = -(m._steerSide || 1)
            m._steerSideUntil = elapsedTime + 0.9
            if (senseMode === 'spider_ambush') {
              m.spiderHidePos = null
              m.spiderClimbBiasTimer = 0
            }
            if (fleeLightDir || (m.isWatched && lookCfg.behavior === 'flee') || (m.id === 'faceling' && m.facelingState === 'walk_away')) {
              m.fleeTargetTimer = 0
            } else if (((m.isAggro || m.isSearchingLastKnown) && targetPos) || m.isStalking || ((targetKind === 'stalk' || targetKind === 'stalk_hide') && targetPos) || (m.id === 'faceling' && m.facelingState === 'follow')) {
              m.bfsForceTimer = 1.25
              m.bfsTimer = 0
            } else if (m.id === 'npc') {
              if (m.isRetreating || (m.isFollower && m.followerMode === 'follow')) {
                m.bfsForceTimer = 1.25
                m.bfsTimer = 0
                m.bfsTarget = null
              } else {
                m.bfsTimer = 0
                m.bfsTarget = null
                m.npcTargetPos = this.pickCampWanderTarget(world, m, hw, h)
                m.npcTask = 'wander'
                m.npcTaskTimer = 3.5 + Math.random() * 3.0
              }
            } else if (m.id === 'mailman') {
              m.bfsForceTimer = 1.6
              m.bfsTimer = 0
              m.bfsTarget = null
              m.wanderDir = this.pickSmartWanderDir(world, m, hw, h, elapsedTime)
              m.wanderTimer = 1.4
            } else if (def.hostile !== false && !def.floating) {
              m.bfsForceTimer = 1.0
              m.bfsTimer = 0
              m.bfsTarget = null
              if (!m.investigatePos && !this._noRandomRoam(m)) {
                m.patrolTarget = this.pickPatrolTarget(world, m, hw, h, elapsedTime)
                m.patrolTimer = 4.0 + Math.random() * 3.5
              }
            } else {
              m.wanderDir = this.pickSmartWanderDir(world, m, hw, h, elapsedTime)
              m.wanderTimer = 1.8 + Math.random() * 2.2
            }
          }
        }
      } else {
        m.stuckTimer = 0
        m.lastProgressPos[0] = m.position[0]
        m.lastProgressPos[1] = m.position[2]
        m.lastProgressY = m.position[1]
      }

      // 5. Attack Target (Player or Entity) — Creeper fuse & Ranged Skeleton & Melee
      if (senseMode === 'creeper') {
        const fuseTime = Math.max(0.3, def.fuseTime ?? 1.5)
        const triggerRange = def.fuseTriggerRange ?? 3.0
        const cancelRange = def.fuseCancelRange ?? 5.5
        const cpPlayer = (targetKind === 'player' && targetPlayer) ? targetPlayer : nearestPlayer
        const cpDist = Math.hypot(cpPlayer.position[0] - m.position[0], cpPlayer.position[2] - m.position[2])
        const shouldCharge = m.creeperIgnited || (
          !cpPlayer.isCreative &&
          targetKind === 'player' &&
          targetLos &&
          cpDist <= (m.creeperFuse > 0 ? cancelRange : triggerRange) &&
          Math.abs(cpPlayer.position[1] - m.position[1]) < 2.6
        )
        if (shouldCharge) {
          if (m.creeperFuse <= 0.01 && m.creeperFuseSoundTimer <= 0 && (audio || this.onNetworkSound)) {
            m.creeperFuseSoundTimer = 1.6
            this._play3D(audio, def.sounds?.fuse || 'creeper_fuse', m.position, {
              volume: 0.85,
              pitchMin: 0.96,
              pitchMax: 1.05,
              maxDistance: def.soundMaxDist ?? 24,
              rolloff: def.soundRolloff ?? 1.5,
            })
          }
          m.creeperFuse += dt
          if (m.creeperFuse >= fuseTime) {
            m.isDying = true
            this._removeMobAt(i)
            multiplayerContext?.onMobExplode?.(m, def)
            continue
          }
        } else if (m.creeperFuse > 0) {
          m.creeperFuse = Math.max(0, m.creeperFuse - dt * 1.6)
        }
      }

      const atk = def.attack || {}
      const rangedAtk = atk.ranged || null
      if (
        rangedAtk &&
        targetKind === 'player' &&
        targetPlayer &&
        !targetPlayer.isCreative &&
        targetLos &&
        !stunnedByLight &&
        !m.isFrozen &&
        m.attackCooldown <= 0 &&
        targetDist <= (rangedAtk.maxRange ?? 16.0)
      ) {
        const shootX = m.position[0] + Math.sin(m.yaw) * 0.42
        const shootY = m.position[1] + h * 0.78
        const shootZ = m.position[2] + Math.cos(m.yaw) * 0.42
        const tgtY = targetPlayer.position[1] + (targetPlayer.eyeHeight ?? 1.62) * 0.65
        const dxR = targetPlayer.position[0] - shootX
        const dyR = tgtY - shootY
        const dzR = targetPlayer.position[2] - shootZ
        const dHoriz = Math.hypot(dxR, dzR) || 1
        const speedR = rangedAtk.speed ?? 24.0
        const gravityComp = 0.5 * 19.0 * Math.pow(dHoriz / Math.max(8, speedR), 2)
        const dirLen = Math.hypot(dxR, dyR + gravityComp, dzR) || 1
        const spread = rangedAtk.spread ?? 0.06
        const vx = ((dxR / dirLen) + (Math.random() - 0.5) * spread) * speedR
        const vy = (((dyR + gravityComp) / dirLen) + (Math.random() - 0.5) * spread * 0.6) * speedR
        const vz = ((dzR / dirLen) + (Math.random() - 0.5) * spread) * speedR
        multiplayerContext?.onMobShootArrow?.(m, [shootX, shootY, shootZ], [vx, vy, vz], rangedAtk)
        m.attackCooldown = rangedAtk.cooldown ?? atk.cooldown ?? 2.0
        const assetsR = this.getEntityAssets(def)
        const atkAnimR = this._getExactStateAnim(assetsR, m.id, def.animations || null, 'attack', def) || assetsR.animations.get(`animation.${m.id}.attack`)
        m.attackAnimDuration = atkAnimR?.length || 0.35
        m.attackAnimTimer = m.attackAnimDuration
      }

      const isLungeStrike = Boolean(senseMode === 'spider_ambush' && m.spiderPhase === 'lunge' && m.lungeAirTimer > 0)
      const npcWeapon = m.id === 'npc' ? this.getNpcWeaponInfo(m) : null
      const atkRange = npcWeapon ? npcWeapon.range : (isLungeStrike ? Math.max(atk.range ?? 1.9, 1.85) : (atk.range ?? 1.9))
      const canNpcHitPlayer = m.id === 'npc' && !m.isBaby && !m.isFollower && (m.permaHostile || m.retaliateTimer > 0)
      const canFacelingHitPlayer = m.id === 'faceling' && m.facelingState === 'attack'
      const atkPlayer = targetPlayer || nearestPlayer
      const atkPlayerDisguised = Boolean(def.disguiseItem && atkPlayer.helmetId === def.disguiseItem && m.provokedTimer <= 0)
      const atkDxToP = atkPlayer.position[0] - m.position[0]
      const atkDzToP = atkPlayer.position[2] - m.position[2]
      const atkDistToP = Math.hypot(atkDxToP, atkDzToP)
      const atkDist3D = Math.hypot(atkDxToP, (atkPlayer.position[1] + 0.9) - (m.position[1] + h * 0.5), atkDzToP)
      const stalkCanAttack =
        (senseMode !== 'stalk_ambush' || isRunDim || (m.stalkPhase !== 'jumpscare' && (m.stalkPhase === 'ambush' || m.provokedTimer > 0))) &&
        (senseMode !== 'spider_ambush' || isRunDim || isLungeStrike || m.provokedTimer > 0 || atkDist3D <= 1.85)
      if (
        m.id !== 'diner_patron' &&
        !def.stalkPlayer &&
        !rangedAtk &&
        senseMode !== 'creeper' &&
        (atk.damage ?? 0) > 0 &&
        !stunnedByLight &&
        !wardedByFire &&
        !m.isFrozen &&
        !m.isLungePrep &&
        !m.isRetreating &&
        !m.isCuddlingBed &&
        m.attackCooldown <= 0
      ) {
        const atkTargetH = atkPlayer.player?.height ?? atkPlayer.height ?? 1.8
        const atkTargetEyeH = atkPlayer.eyeHeight ?? atkPlayer.player?.eyeHeight ?? 1.62
        if (
          !atkPlayer.isCreative &&
          stalkCanAttack &&
          (canNpcHitPlayer || canFacelingHitPlayer || (def.hostile !== false && !atkPlayerDisguised)) &&
          (targetKind === 'none' || targetKind === 'player') &&
          (isLungeStrike ? atkDist3D <= atkRange : (atkDistToP <= atkRange && Math.abs(atkPlayer.position[1] - m.position[1]) < 1.8)) &&
          this.canMeleeReachTarget(world, m.position, h, atkPlayer.position, atkTargetH, atkTargetEyeH)
        ) {
          if (isLungeStrike && m.lungeWillGrab && this.attachRecluseToFace(m, atkPlayer, audio, world)) {
            m.attackCooldown = atk.cooldown ?? 1.0
          } else {
            const hitDmg = isLungeStrike ? (def.lunge?.damage ?? atk.damage ?? 6) : (atk.damage ?? 5)
            const kb = isLungeStrike ? (def.lunge?.knockback ?? atk.knockback ?? 6.5) : (atk.knockback ?? 6.0)
            const inv = 1 / (atkDistToP || 1)
            const atkSound = resolveMobSoundKey(def.sounds?.attack) || 'entity_attack'
            const atkMaxDist = def.soundMaxDist ?? 28
            const atkRolloff = def.soundRolloff ?? 1.55
            const atkVol = senseMode === 'gaze_rush' ? 1.0 : 0.8
            if (atkPlayer.isLocal) {
              const defense = inventory ? inventory.getTotalDefense() : 0
              const dealt = atkPlayer.player.applyDamage(hitDmg, defense)
              if (dealt > 0) {
                if (!def.silent) {
                  this._play3D(audio, atkSound, m.position, { volume: atkVol, pitchMin: 0.94, pitchMax: 1.06, maxDistance: atkMaxDist, rolloff: atkRolloff })
                }
                if (multiplayerContext?.onLocalPlayerHurt) {
                  multiplayerContext.onLocalPlayerHurt()
                } else if (audio) {
                  const hurtKey = (atkPlayer.player?.isUnderwater && atkPlayer.player?.submergedFluidId !== 'lava') ? 'player_hurt_underwater' : 'player_hurt'
                  audio.play(hurtKey, { volume: 0.78, pitchMin: 0.94, pitchMax: 1.06 })
                }
                atkPlayer.player.applyKnockback(atkDxToP * inv * kb, 3.6, atkDzToP * inv * kb)
              }
            } else if (multiplayerContext?.onDamageRemotePlayer) {
              multiplayerContext.onDamageRemotePlayer(
                atkPlayer.id,
                hitDmg,
                [atkDxToP * inv * kb, 3.6, atkDzToP * inv * kb],
                this.onNetworkSound ? null : atkSound,
                m.position
              )
              this._play3D(audio, atkSound, m.position, { volume: atkVol, pitchMin: 0.94, pitchMax: 1.06, maxDistance: atkMaxDist, rolloff: atkRolloff })
            }
            if (senseMode === 'sound') {
              m.lastKnownTargetPos = [atkPlayer.position[0], atkPlayer.position[1], atkPlayer.position[2]]
              m.investigatePos = [...m.lastKnownTargetPos]
              m.investigateTimer = Math.max(m.investigateTimer, def.loseSightTime ?? 8.5)
              m.investigateUrgent = true
              m.lostSightTimer = Math.max(m.lostSightTimer || 0, def.loseSightTime ?? 8.5)
              m.searchSweepCenter = null
              m.searchSweepPos = null
            }
            m.attackCooldown = atk.cooldown ?? 1.0
            if (isLungeStrike) {
              m.lungeAirTimer = 0
              m.lungeWillGrab = false
              m.lungeCooldown = def.lunge?.cooldown ?? 3.4
              m.spiderPhase = m.provokedTimer > 0 ? 'stalk' : 'evade'
              m.isAggro = m.provokedTimer > 0
              if (m.spiderPhase === 'evade') {
                m.spiderHidePos = this.findSpiderCover(
                  world, m,
                  atkPlayer.position[0], atkPlayer.position[1] + (atkPlayer.eyeHeight ?? 1.62), atkPlayer.position[2],
                  hw, h
                )
                m.spiderHideTimer = 2.6 + Math.random() * 1.5
              }
            }
          }
          if (senseMode === 'stalk_ambush' && !isRunDim && m.provokedTimer <= 0) {
            m.stalkAmbushCooldown = 14.0 + Math.random() * 14.0
            m.stalkAmbushTimer = 0
            m.stalkPhase = 'hide'
            m.stalkCornerPeeking = false
            m.stalkPeekTilt = 0
            m.stalkPeekDirX = 0
            m.stalkPeekDirZ = 0
            m.stalkHidePos = this.findCoverBehindWall(
              world,
              m,
              atkPlayer.position[0],
              atkPlayer.position[1] + (atkPlayer.eyeHeight ?? 1.62),
              atkPlayer.position[2],
              hw,
              h,
              impassableLightThreshold,
              elapsedTime
            )
            m.stalkHideTimer = 3.2 + Math.random() * 2.5
            m.isAggro = false
            m.bfsTarget = null
          }
          const assets = this.getEntityAssets(def)
          const atkAnim = this._getExactStateAnim(assets, m.id, def.animations || null, 'attack', def) || assets.animations.get(`animation.${m.id}.attack`)
          m.attackAnimDuration = atkAnim?.length || 0.35
          m.attackAnimTimer = m.attackAnimDuration
        } else if (
          m.id === 'npc' &&
          npcWeapon?.kind === 'gun' &&
          targetMob &&
          !targetMob.isDying &&
          targetMob._active === true &&
          targetDist <= npcWeapon.range &&
          targetLos &&
          m.gunReloadTimer <= 0
        ) {
          const targetScale = targetMob.isBaby ? 0.58 : 1.0
          const targetH = (targetMob.def?.hitbox?.height ?? 1.8) * targetScale
          const muzzleX = m.position[0] + Math.sin(m.yaw) * 0.45
          const muzzleY = m.position[1] + 1.38
          const muzzleZ = m.position[2] + Math.cos(m.yaw) * 0.45
          const aimX = targetMob.position[0] - muzzleX
          const aimY = (targetMob.position[1] + targetH * 0.55) - muzzleY
          const aimZ = targetMob.position[2] - muzzleZ
          m.yaw = Math.atan2(aimX, aimZ)
          m.headYaw = m.yaw

          if (m.npcAimTargetUid !== targetMob.uid) {
            m.npcAimTargetUid = targetMob.uid
            m.npcAimTimer = 0.42
          } else if (m.gunAmmo <= 0) {
            m.gunReloadTimer = npcWeapon.reloadTime
            m.gunReloadDuration = npcWeapon.reloadTime
            if (audio || this.onNetworkSound) {
              this._play3D(audio, 'pistol_reload', m.position, { volume: 0.6, pitchMin: 0.96, pitchMax: 1.04 })
            }
          } else if (m.npcAimTimer <= 0) {
            const aimLen = Math.hypot(aimX, aimY, aimZ) || 1
            const panicOffset = Math.random() < 0.28 ? (Math.random() < 0.5 ? 0.16 : -0.16) : 0
            const dir = [
              aimX / aimLen + (Math.random() - 0.5) * 0.26 + panicOffset,
              aimY / aimLen + (Math.random() - 0.5) * 0.12,
              aimZ / aimLen + (Math.random() - 0.5) * 0.26 - panicOffset * 0.5,
            ]
            const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1
            dir[0] /= dl; dir[1] /= dl; dir[2] /= dl
            m.combatTimer = 6.5
            m.gunAmmo -= 1
            m.attackCooldown = npcWeapon.cooldown
            m.gunShootAnimTimer = 0.22
            if (typeof multiplayerContext?.onNpcShoot === 'function') {
              multiplayerContext.onNpcShoot(m, [muzzleX, muzzleY, muzzleZ], dir, npcWeapon)
            } else {
              const hitChance = Math.max(0.35, 0.78 - targetDist * 0.025)
              if (Math.random() < hitChance) {
                this.damageMob(targetMob, npcWeapon.damage, [dir[0], 0, dir[2]], itemEntities, audio, false, 'npc', m, {
                  cause: 'bullet',
                  power: 1.0,
                  hitPos: [targetMob.position[0], targetMob.position[1] + targetH * 0.55, targetMob.position[2]],
                })
              }
              if (audio || this.onNetworkSound) {
                this._play3D(audio, 'pistol_shoot', m.position, { volume: 0.72, pitchMin: 0.94, pitchMax: 1.06 })
              }
            }
            if (m.gunAmmo <= 0) {
              m.gunReloadTimer = npcWeapon.reloadTime
              m.gunReloadDuration = npcWeapon.reloadTime
              if (audio || this.onNetworkSound) {
                this._play3D(audio, 'pistol_reload', m.position, { volume: 0.6, pitchMin: 0.96, pitchMax: 1.04 })
              }
            }
          }
        } else if (
          targetMob &&
          !targetMob.isDying &&
          targetMob._active === true &&
          !(m.id === 'npc' && npcWeapon?.kind === 'gun') &&
          targetDist <= atkRange + 0.15 &&
          Math.abs(targetMob.position[1] - m.position[1]) < 1.8 &&
          (() => {
            const tgtH = (targetMob.def?.hitbox?.height ?? 1.8) * (targetMob.isBaby ? 0.58 : 1.0)
            return this.canMeleeReachTarget(world, m.position, h, targetMob.position, tgtH, tgtH * 0.85)
          })()
        ) {
          const kx = targetMob.position[0] - m.position[0]
          const kz = targetMob.position[2] - m.position[2]
          if (m.id === 'npc') m.combatTimer = 6.5
          const hitDamage = npcWeapon ? npcWeapon.damage : (atk.damage ?? 4)
          this.damageMob(
            targetMob,
            hitDamage,
            [kx, 0, kz],
            itemEntities,
            audio,
            false,
            m.id === 'npc' ? 'npc' : 'mob',
            m,
            { cause: 'melee', power: 0.9 }
          )
          if (!def.silent && (audio || this.onNetworkSound)) {
            this._play3D(audio, def.sounds?.attack || 'entity_attack', m.position, { volume: 0.75, pitchMin: 0.94, pitchMax: 1.06 })
          }
          m.attackCooldown = npcWeapon ? npcWeapon.cooldown : (atk.cooldown ?? 1.0)
          const assets = this.getEntityAssets(def)
          const atkAnim = this._getExactStateAnim(assets, m.id, def.animations || null, 'attack', def) || assets.animations.get(`animation.${m.id}.attack`)
          m.attackAnimDuration = atkAnim?.length || 0.35
          m.attackAnimTimer = m.attackAnimDuration
        }
      }
      if (m.id === 'npc' && (!targetMob || targetMob.uid !== m.npcAimTargetUid || !targetLos)) {
        m.npcAimTargetUid = null
      }

      if (!m.isFrozen) {
        m.animTime += dt
      }

      const assets = this.getEntityAssets(def)
      const animNames = def.animations || null
      const isRunEligible = Boolean(
        m.isAggro ||
        m.isRetreating ||
        m.isSprintingFollower ||
        targetKind === 'stalk_hide' ||
        (m.id === 'mailman' && !m.deliveryDone)
      )
      const targetAnimState = this._resolveLocomotionAnimState(m, def, assets, animNames, m.velocity[1], isRunEligible)

      // Smooth overlay blends so attack/hold/reload/land enter & exit cleanly without snapping
      const overlayK = 1 - Math.exp(-12 * dt)
      const atkTargetBlend = m.attackAnimTimer > 0 ? Math.min(1, m.attackAnimTimer / 0.08, Math.max(0.01, (m.attackAnimDuration - m.attackAnimTimer) / 0.05)) : 0
      m._atkBlend = (m._atkBlend || 0) + (atkTargetBlend - (m._atkBlend || 0)) * (1 - Math.exp(-24 * dt))
      const fgHitTarget = m.faceGrabHitAnimTimer > 0 ? 1 : 0
      m._faceGrabHitBlend = (m._faceGrabHitBlend || 0) + (fgHitTarget - (m._faceGrabHitBlend || 0)) * (1 - Math.exp(-26 * dt))
      const landTargetBlend = m.landAnimTimer > 0 ? Math.min(1, m.landAnimTimer / 0.12) : 0
      m._landBlend = (m._landBlend || 0) + (landTargetBlend - (m._landBlend || 0)) * (1 - Math.exp(-18 * dt))
      if (m.id === 'npc') {
        const heldId = m.equippedWeapon?.item?.id || m.equippedWeapon?.id || m.netWeaponId || null
        const heldDef = heldId ? Registry.getItem(heldId) : null
        const isGun = Boolean(heldDef && heldDef.toolType === 'gun')
        const isBlade = Boolean(heldDef && heldDef.toolType === 'sword')
        const isHorizSwim = targetAnimState === 'swim'
        let targetAimPitch = 0
        if (isGun && !m.isDying && !m.isCuddlingBed && !isHorizSwim) {
          if (targetMob && !targetMob.isDying && targetMob._active === true && targetLos) {
            const tScale = targetMob.isBaby ? 0.58 : 1.0
            const tH = (targetMob.def?.hitbox?.height ?? 1.8) * tScale
            const dyAim = (targetMob.position[1] + tH * 0.55) - (m.position[1] + 1.38)
            const dhAim = Math.hypot(targetMob.position[0] - m.position[0], targetMob.position[2] - m.position[2])
            targetAimPitch = Math.max(-65, Math.min(65, (Math.atan2(dyAim, Math.max(0.25, dhAim)) * 180) / Math.PI))
          } else if (targetKind === 'player' && targetPlayer && targetLos) {
            const dyAim = (targetPlayer.position[1] + (targetPlayer.eyeHeight ?? 1.62) * 0.72) - (m.position[1] + 1.38)
            const dhAim = Math.hypot(targetPlayer.position[0] - m.position[0], targetPlayer.position[2] - m.position[2])
            targetAimPitch = Math.max(-65, Math.min(65, (Math.atan2(dyAim, Math.max(0.25, dhAim)) * 180) / Math.PI))
          }
        }
        const aimK = 1 - Math.exp(-(Math.abs(targetAimPitch) > 0.05 ? 14 : 9) * dt)
        m.aimPitch = (m.aimPitch || 0) + (targetAimPitch - (m.aimPitch || 0)) * aimK

        const isReload = Boolean(heldDef && isGun && (m.gunReloadTimer > 0 || m.netGunReloading) && !isHorizSwim)
        const targetHold = heldDef && !m.isCuddlingBed && !isHorizSwim ? (isGun ? 1.0 : isBlade ? 0.90 : 0.72) : 0
        const targetReload = isReload && !m.isCuddlingBed ? 1.0 : 0
        const targetShoot = heldDef && isGun && !isReload && !isHorizSwim && m.gunShootAnimTimer > 0 ? 1.0 : 0
        m._holdBlend = (m._holdBlend || 0) + (targetHold - (m._holdBlend || 0)) * overlayK
        const reloadK = targetReload > 0 ? (1 - Math.exp(-22 * dt)) : (1 - Math.exp(-16 * dt))
        m._reloadBlend = (m._reloadBlend || 0) + (targetReload - (m._reloadBlend || 0)) * reloadK
        m._shootBlend = (m._shootBlend || 0) + (targetShoot - (m._shootBlend || 0)) * (1 - Math.exp(-24 * dt))
      }

      updateAnimationController(m.animCtrl, targetAnimState, dt, m.groundSpeed, def.speed ?? 3.4)
      const ctx = m.molangCtx
      if (ctx) {
        if (!m.isFrozen) ctx.lifeTime += dt
        ctx.animTime = m.animCtrl.stateTime
        ctx.movementSpeed = m.isFrozen ? 0 : Math.hypot(m.velocity[0], m.velocity[1], m.velocity[2])
        ctx.groundSpeed = m.groundSpeed
        ctx.modifiedMoveSpeed = Math.min(2.0, m.groundSpeed / Math.max(1.2, def.speed ?? 3.4))
        ctx.walkDistance = m.walkDistance
        ctx.verticalSpeed = m.velocity[1]
        ctx.isOnGround = m.onGround ? 1 : 0
        ctx.isMoving = m.groundSpeed > 0.28 ? 1 : 0
        ctx.isInWater = m.inWater ? 1 : (typeof world.isWater === 'function' && world.isWater(m.position[0], m.position[1] + 0.1, m.position[2]) ? 1 : 0)
        ctx.isFrozen = m.isFrozen ? 1 : 0
        ctx.isAggro = m.isAggro ? 1 : 0
        ctx.hurtTime = m.hurtTimer
        ctx.yawSpeed = m.yawSpeed
        ctx.aimPitch = m.id === 'npc' ? Math.max(-75, Math.min(75, Number(m.aimPitch) || 0)) : 0
      }
      this._syncMobSpatialCell(m)
    }

    this.resolveEntityCollisions(frameDt, world)
  }

  resolveEntityCollisions(_dt, world) {
    const count = this.mobs.length
    if (count < 2 || !world) return

    for (let i = 0; i < count; i++) {
      const a = this.mobs[i]
      if (!a || a.isDying || a.def.stationary || a.def.collidable === false || a.isCuddlingBed || a.spiderPhase === 'face_grab') continue
      const acx = Math.floor(a.position[0]) >> 4
      const acz = Math.floor(a.position[2]) >> 4
      if (!world.getChunkInt(acx, acz)) continue

      const aScale = a.isBaby ? 0.58 : 1.0
      const aHw = (a.def.hitbox?.width ?? 0.7) * 0.5 * aScale
      const aH = (a.def.hitbox?.height ?? 2.0) * aScale
      const aMass = aHw * aHw * aH

      for (let oz = acz - 1; oz <= acz + 1; oz++) {
        for (let ox = acx - 1; ox <= acx + 1; ox++) {
          const bucket = this._mobsByChunk.get(mobChunkKeyInt(ox, oz))
          if (!bucket) continue
          for (let k = 0; k < bucket.length; k++) {
            const b = bucket[k]
            if (!b || b._mobIdx <= i || b.isDying || b.def.stationary || b.def.collidable === false || b.isCuddlingBed || b.spiderPhase === 'face_grab') continue
            if (a.isFrozen && b.isFrozen) continue

            const bScale = b.isBaby ? 0.58 : 1.0
            const bHw = (b.def.hitbox?.width ?? 0.7) * 0.5 * bScale
            const bothPatrons = a.id === 'diner_patron' && b.id === 'diner_patron'
            const minSep = bothPatrons ? 1.8 : (aHw + bHw) * 0.96
            const dx = a.position[0] - b.position[0]
            if (dx >= minSep || dx <= -minSep) continue
            const dz = a.position[2] - b.position[2]
            if (dz >= minSep || dz <= -minSep) continue
            const distSq = dx * dx + dz * dz
            if (distSq >= minSep * minSep) continue

            const bH = (b.def.hitbox?.height ?? 2.0) * bScale
            const aMinY = a.position[1]
            const aMaxY = aMinY + aH
            const bMinY = b.position[1]
            const bMaxY = bMinY + bH
            if (aMinY >= bMaxY - 0.05 || bMinY >= aMaxY - 0.05) continue

            const bcx = Math.floor(b.position[0]) >> 4
            const bcz = Math.floor(b.position[2]) >> 4
            if (!world.getChunkInt(bcx, bcz)) continue
            const j = b._mobIdx

        let dist = Math.sqrt(distSq)
        let nx, nz
        if (dist < 1e-4) {
          const angle = (i * 2.399963 + j * 1.13) % (Math.PI * 2)
          nx = Math.cos(angle)
          nz = Math.sin(angle)
          dist = 0
        } else {
          nx = dx / dist
          nz = dz / dist
        }

        const overlap = minSep - dist
        let wA, wB
        if (a.isFrozen) {
          wA = 0
          wB = 1
        } else if (b.isFrozen) {
          wA = 1
          wB = 0
        } else {
          const bMass = bHw * bHw * bH
          const totalMass = aMass + bMass || 1
          wA = bMass / totalMass
          wB = aMass / totalMass
        }

        const push = Math.min(overlap * 0.85, 0.30)
        const stepAx = nx * push * wA
        const stepAz = nz * push * wA
        const stepBx = -nx * push * wB
        const stepBz = -nz * push * wB

        let remAx = 0
        let remAz = 0
        let remBx = 0
        let remBz = 0

        if (stepAx !== 0) {
          if (!this.collidesAt(world, a.position[0] + stepAx, a.position[1], a.position[2], aHw, aH)) {
            a.position[0] += stepAx
          } else {
            remBx -= stepAx
          }
        }
        if (stepBx !== 0) {
          if (!this.collidesAt(world, b.position[0] + stepBx, b.position[1], b.position[2], bHw, bH)) {
            b.position[0] += stepBx
          } else {
            remAx -= stepBx
          }
        }
        if (remAx !== 0 && !a.isFrozen && !this.collidesAt(world, a.position[0] + remAx, a.position[1], a.position[2], aHw, aH)) {
          a.position[0] += remAx
        }
        if (remBx !== 0 && !b.isFrozen && !this.collidesAt(world, b.position[0] + remBx, b.position[1], b.position[2], bHw, bH)) {
          b.position[0] += remBx
        }

        if (stepAz !== 0) {
          if (!this.collidesAt(world, a.position[0], a.position[1], a.position[2] + stepAz, aHw, aH)) {
            a.position[2] += stepAz
          } else {
            remBz -= stepAz
          }
        }
        if (stepBz !== 0) {
          if (!this.collidesAt(world, b.position[0], b.position[1], b.position[2] + stepBz, bHw, bH)) {
            b.position[2] += stepBz
          } else {
            remAz -= stepBz
          }
        }
        if (remAz !== 0 && !a.isFrozen && !this.collidesAt(world, a.position[0], a.position[1], a.position[2] + remAz, aHw, aH)) {
          a.position[2] += remAz
        }
        if (remBz !== 0 && !b.isFrozen && !this.collidesAt(world, b.position[0], b.position[1], b.position[2] + remBz, bHw, bH)) {
          b.position[2] += remBz
        }

        // Apply light bump impulse so moving mobs softly nudge aside idle/nearby mobs
        const relVx = a.velocity[0] - b.velocity[0]
        const relVz = a.velocity[2] - b.velocity[2]
        const relVn = relVx * nx + relVz * nz
        const bump = Math.min(2.6, Math.max(relVn < 0 ? -relVn * 0.9 : 0, overlap * 4.5 + 0.35))
        if (bump > 0.01) {
          if (!a.isFrozen) {
            a.velocity[0] += nx * bump * wA
            a.velocity[2] += nz * bump * wA
          }
          if (!b.isFrozen) {
            b.velocity[0] -= nx * bump * wB
            b.velocity[2] -= nz * bump * wB
          }
        }
          }
        }
      }
    }
    for (let i = 0; i < this.mobs.length; i++) {
      this._syncMobSpatialCell(this.mobs[i])
    }
  }

  resolvePlayerMobCollisions(_dt, world, localPlayer = null, remotePlayers = null, options = null) {
    if (!world || this.mobs.length === 0) return

    const actors = this._collisionActorsScratch
    actors.length = 0
    if (localPlayer && !localPlayer.lyingInBed && !localPlayer.sittingInChair) {
      const localActor = this._localCollisionActor
      localActor.player = localPlayer
      localActor.position = localPlayer.position
      localActor.velocity = localPlayer.velocity
      localActor.hw = localPlayer.halfWidth ?? 0.3
      localActor.h = localPlayer.height ?? 1.8
      localActor.flyMode = Boolean(localPlayer.flyMode)
      localActor.isCreative = Boolean(localPlayer.isCreative)
      actors.push(localActor)
    }
    if (Array.isArray(remotePlayers)) {
      let rPoolIdx = 0
      for (let i = 0; i < remotePlayers.length; i++) {
        const rp = remotePlayers[i]
        if (!rp?.position) continue
        let ra = this._remoteCollisionActorsPool[rPoolIdx]
        if (!ra) {
          ra = {
            isLocal: false,
            player: null,
            position: null,
            velocity: [0, 0, 0],
            hw: 0.3,
            h: 1.8,
            flyMode: false,
            isCreative: false,
          }
          this._remoteCollisionActorsPool[rPoolIdx] = ra
        }
        rPoolIdx++
        ra.position = rp.position
        ra.velocity = rp.velocity || this._posScratch
        ra.isCreative = Boolean(rp.isCreative)
        actors.push(ra)
      }
    }
    if (actors.length === 0) return

    const clientOnly = Boolean(options?.clientOnly)
    for (let aIdx = 0; aIdx < actors.length; aIdx++) {
      const p = actors[aIdx]
      const pcx = Math.floor(p.position[0]) >> 4
      const pcz = Math.floor(p.position[2]) >> 4
      for (let oz = pcz - 1; oz <= pcz + 1; oz++) {
        for (let ox = pcx - 1; ox <= pcx + 1; ox++) {
          const bucket = this._mobsByChunk.get(mobChunkKeyInt(ox, oz))
          if (!bucket) continue
          for (let k = 0; k < bucket.length; k++) {
            const m = bucket[k]
            if (!m || m.isDying || m.def.stationary || m.def.collidable === false || m.isCuddlingBed || m.spiderPhase === 'face_grab') continue
            if (!world.getChunkInt(ox, oz)) continue
            const scale = m.isBaby ? 0.58 : 1.0
            const mHw = (m.def.hitbox?.width ?? 0.7) * 0.5 * scale
            const mH = (m.def.hitbox?.height ?? 2.0) * scale
            const i = m._mobIdx >= 0 ? m._mobIdx : k
        const pMinY = p.position[1]
        const pMaxY = pMinY + p.h
        const mMinY = m.position[1]
        const mMaxY = mMinY + mH
        if (pMinY >= mMaxY - 0.05 || mMinY >= pMaxY - 0.05) continue

        const minSep = (p.hw + mHw) * 0.96
        const dx = p.position[0] - m.position[0]
        const dz = p.position[2] - m.position[2]
        const distSq = dx * dx + dz * dz
        if (distSq >= minSep * minSep) continue

        if (!clientOnly && !p.isCreative && m.id === 'faceling' && (m.facelingState === 'arcade_play' || m.facelingState === 'arcade_seek')) {
          this.triggerArcadeAggro(m, m.position, options?.audio || null, 28)
          options?.onArcadeAggro?.(m, p)
        }

        let dist = Math.sqrt(distSq)
        let nx, nz
        if (dist < 1e-4) {
          const angle = (i * 2.399963 + aIdx * 1.57) % (Math.PI * 2)
          nx = Math.cos(angle)
          nz = Math.sin(angle)
          dist = 0
        } else {
          nx = dx / dist
          nz = dz / dist
        }

        const overlap = minSep - dist
        let wPlayer, wMob
        if (p.flyMode) {
          wPlayer = 0
          wMob = 1.0
        } else if (m.isFrozen) {
          wPlayer = 1.0
          wMob = 0
        } else if (clientOnly && p.isLocal) {
          wPlayer = 0.52
          wMob = 0.25
        } else if (!p.isLocal) {
          // Host pushing mob lightly from a remote player's authoritative position
          wPlayer = 0
          wMob = 0.78
        } else {
          wPlayer = 0.30
          wMob = 0.70
        }

        const push = Math.min(overlap * 0.85, 0.28)
        const stepPx = nx * push * wPlayer
        const stepPz = nz * push * wPlayer
        const stepMx = -nx * push * wMob
        const stepMz = -nz * push * wMob

        let remPx = 0
        let remPz = 0
        let remMx = 0
        let remMz = 0

        if (stepMx !== 0) {
          if (!this.collidesAt(world, m.position[0] + stepMx, m.position[1], m.position[2], mHw, mH)) {
            m.position[0] += stepMx
          } else {
            remPx -= stepMx
          }
        }
        if (stepPx !== 0 && p.player) {
          if (!p.player.collidesAt(p.position[0] + stepPx, p.position[1], p.position[2], p.h)) {
            p.position[0] += stepPx
          } else if (!m.isFrozen) {
            remMx -= stepPx
          }
        }
        if (remMx !== 0 && !m.isFrozen && !this.collidesAt(world, m.position[0] + remMx, m.position[1], m.position[2], mHw, mH)) {
          m.position[0] += remMx
        }
        if (remPx !== 0 && wPlayer > 0 && p.player && !p.player.collidesAt(p.position[0] + remPx, p.position[1], p.position[2], p.h)) {
          p.position[0] += remPx
        }

        if (stepMz !== 0) {
          if (!this.collidesAt(world, m.position[0], m.position[1], m.position[2] + stepMz, mHw, mH)) {
            m.position[2] += stepMz
          } else {
            remPz -= stepMz
          }
        }
        if (stepPz !== 0 && p.player) {
          if (!p.player.collidesAt(p.position[0], p.position[1], p.position[2] + stepPz, p.h)) {
            p.position[2] += stepPz
          } else if (!m.isFrozen) {
            remMz -= stepPz
          }
        }
        if (remMz !== 0 && !m.isFrozen && !this.collidesAt(world, m.position[0], m.position[1], m.position[2] + remMz, mHw, mH)) {
          m.position[2] += remMz
        }
        if (remPz !== 0 && wPlayer > 0 && p.player && !p.player.collidesAt(p.position[0], p.position[1], p.position[2] + remPz, p.h)) {
          p.position[2] += remPz
        }

        // Gentle velocity push transfer between player and collidable mob
        const relVx = p.velocity[0] - m.velocity[0]
        const relVz = p.velocity[2] - m.velocity[2]
        const relVn = relVx * nx + relVz * nz
        const impulse = Math.min(3.2, Math.max(relVn < 0 ? -relVn * 0.75 : 0, overlap * 5.2 + 0.55))
        if (!clientOnly && !m.isFrozen && impulse > 0.01) {
          m.velocity[0] -= nx * impulse * wMob
          m.velocity[2] -= nz * impulse * wMob
        }
          if (p.isLocal && p.velocity && wPlayer > 0 && !p.flyMode && relVn < 0) {
            const pResist = Math.min(2.2, -relVn * 0.45 * wPlayer + overlap * 2.0)
            p.velocity[0] += nx * pResist
            p.velocity[2] += nz * pResist
          }
          }
        }
      }
    }
    for (let i = 0; i < this.mobs.length; i++) {
      this._syncMobSpatialCell(this.mobs[i])
    }
  }

  applyNetworkSnapshot(list, particles = null) {
    if (!Array.isArray(list)) return
    const byUid = new Map()
    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (typeof m.uid === 'number') byUid.set(m.uid, m)
    }

    const seenUids = new Set()
    const nextList = []
    for (let i = 0; i < list.length; i++) {
      const entry = list[i]
      if (!entry?.id) continue
      const pos = entry.p || entry.position
      if (!Array.isArray(pos) || pos.length < 3) continue
      const px = Number.isFinite(pos[0]) ? pos[0] : 0
      const py = Number.isFinite(pos[1]) ? pos[1] : 0
      const pz = Number.isFinite(pos[2]) ? pos[2] : 0
      const vel = entry.v || entry.velocity || [0, 0, 0]
      const vx = Number.isFinite(vel[0]) ? vel[0] : 0
      const vy = Number.isFinite(vel[1]) ? vel[1] : 0
      const vz = Number.isFinite(vel[2]) ? vel[2] : 0
      const tyaw = Number.isFinite(entry.y) ? entry.y : (Number.isFinite(entry.yaw) ? entry.yaw : 0)
      const theadYaw = Number.isFinite(entry.hy) ? entry.hy : (Number.isFinite(entry.headYaw) ? entry.headYaw : tyaw)
      const tryY = Number.isFinite(entry.ry) ? entry.ry : py
      const flags = typeof entry.f === 'number' ? entry.f : 0
      const isAggro = typeof entry.f === 'number' ? Boolean(flags & 1) : Boolean(entry.isAggro)
      const isFrozen = typeof entry.f === 'number' ? Boolean(flags & 2) : Boolean(entry.isFrozen)
      const isStalking = typeof entry.f === 'number' ? Boolean(flags & 4) : Boolean(entry.isStalking)
      const onGround = typeof entry.f === 'number' ? Boolean(flags & 8) : true
      const isBaby = typeof entry.f === 'number' ? Boolean(flags & 16) : Boolean(entry.isBaby)
      const isRetreating = typeof entry.f === 'number' ? Boolean(flags & 32) : Boolean(entry.isRetreating)
      const climbAttached = typeof entry.f === 'number' ? Boolean(flags & 64) : Boolean(entry.climbAttached)
      const isLungePrep = typeof entry.f === 'number' ? Boolean(flags & 128) : Boolean(entry.isLungePrep)
      const isDying = typeof entry.f === 'number' ? Boolean(flags & 256) : Boolean(entry.isDying)
      const isCuddlingBed = typeof entry.f === 'number' ? Boolean(flags & 512) : Boolean(entry.isCuddlingBed)
      const inWater = typeof entry.f === 'number' ? Boolean(flags & 1024) : Boolean(entry.inWater)
      const isLunge = typeof entry.f === 'number' ? Boolean(flags & 2048) : false
      const isFaceGrab = typeof entry.f === 'number' ? Boolean(flags & 4096) : false
      const flashlightFrozen = typeof entry.f === 'number' ? Boolean(flags & 8192) : Boolean(entry.flashlightFrozen)
      const netVariant = typeof entry.vr === 'number' ? entry.vr : (typeof entry.variant === 'number' ? entry.variant : 0)

      if (typeof entry.uid === 'number') seenUids.add(entry.uid)
      const existing = typeof entry.uid === 'number' ? byUid.get(entry.uid) : null
      if (existing && existing.id === entry.id) {
        existing.hp = typeof entry.hp === 'number' ? entry.hp : existing.hp
        const vCount = Array.isArray(existing.def.variants) ? existing.def.variants.length : 0
        if (vCount > 0) {
          existing.variant = ((Math.floor(netVariant) % vCount) + vCount) % vCount
        }
        const distSq =
          (px - existing.position[0]) ** 2 +
          (py - existing.position[1]) ** 2 +
          (pz - existing.position[2]) ** 2
        if (existing.def.stationary || distSq > 64) {
          existing.position[0] = px
          existing.position[1] = py
          existing.position[2] = pz
          existing.renderY = tryY
          if (existing.def.stationary) {
            existing.yaw = tyaw
            existing.headYaw = theadYaw
          }
        }
        existing.netTargetPos[0] = px
        existing.netTargetPos[1] = py
        existing.netTargetPos[2] = pz
        existing.netTargetYaw = tyaw
        existing.netTargetHeadYaw = theadYaw
        existing.netVel[0] = vx
        existing.netVel[1] = vy
        existing.netVel[2] = vz
        existing.velocity[0] = vx
        existing.velocity[1] = vy
        existing.velocity[2] = vz
        existing.netUpdateAge = 0
        existing.isAggro = isAggro
        existing.isFrozen = isFrozen || flashlightFrozen
        existing.flashlightFrozen = flashlightFrozen
        existing.netTargetStalkPeekTilt = typeof entry.sp === 'number' ? entry.sp : 0
        existing.isStalking = isStalking
        existing.onGround = onGround
        existing.isBaby = isBaby
        existing.isRetreating = isRetreating
        existing.climbAttached = climbAttached
        existing.isLungePrep = isLungePrep
        existing.isCuddlingBed = isCuddlingBed
        existing.inWater = inWater
        if (existing.id === 'recluse') {
          if (isFaceGrab) {
            existing.spiderPhase = 'face_grab'
            existing.faceGrabTargetId = typeof entry.fgt === 'string' ? entry.fgt : null
            existing.lungeAirTimer = 0
          } else if (isLunge) {
            existing.spiderPhase = 'lunge'
            existing.faceGrabTargetId = null
            existing.lungeAirTimer = 0.25
          } else if (isLungePrep) {
            existing.spiderPhase = 'lunge_prep'
            existing.faceGrabTargetId = null
            existing.lungeAirTimer = 0
          } else {
            existing.spiderPhase = isAggro ? 'stalk' : 'evade'
            existing.faceGrabTargetId = null
            existing.lungeAirTimer = 0
          }
        }
        if (isDying) {
          if (!existing.isDying) {
            existing.isDying = true
            existing.deathSmokeSpawned = false
            existing.deathTimer = typeof entry.dy === 'number' ? entry.dy : 0
            existing._ragWasOnGround = existing.onGround
            if (isRagdollEntity(existing.id)) {
              existing.ragdoll = createRagdollState(existing.id, {
                cause: entry.rc || 'melee',
                seed: typeof entry.rs === 'number' ? entry.rs : ((existing.uid || 1) * 7919),
                yaw: tyaw,
                dir: Array.isArray(entry.ri) ? entry.ri : [vx, vy, vz],
                climbNormal: Array.isArray(entry.cn) ? entry.cn : null,
              })
              existing.deathDuration = typeof entry.dd === 'number'
                ? entry.dd
                : getRagdollDuration(existing.id, existing.ragdoll?.cause)
              if (existing.ragdoll && existing.deathTimer > 0.02) {
                let rem = Math.min(existing.deathTimer, 1.8)
                while (rem > 0) {
                  const st = Math.min(0.025, rem)
                  stepRagdollState(existing.ragdoll, st, {
                    onGround: existing.onGround,
                    velocity: existing.netVel,
                    airClearance: existing.onGround ? 0 : 0.7,
                  })
                  rem -= st
                }
              }
            } else {
              existing.ragdoll = null
              const assets = this.getEntityAssets(existing.def)
              const deathAnim = this._getDeathAnim(assets, existing.id, existing.def.animations || null, existing.def)
              existing.deathDuration = typeof entry.dd === 'number' ? entry.dd : Math.max(0.18, deathAnim?.length ?? 0.78)
              updateAnimationController(existing.animCtrl, 'death', 0.001, 0, existing.def.speed ?? 3.4)
            }
          } else {
            if (typeof entry.dy === 'number' && entry.dy > existing.deathTimer + 0.08) {
              existing.deathTimer = entry.dy
            }
            if (typeof entry.dd === 'number') {
              existing.deathDuration = entry.dd
            }
          }
        } else if (existing.isDying && existing.hp > 0) {
          existing.isDying = false
          existing.deathTimer = 0
          existing.deathSmokeSpawned = false
          existing.ragdoll = null
        }
        if (!climbAttached) {
          existing.climbNormal[0] = 0
          existing.climbNormal[1] = 1
          existing.climbNormal[2] = 0
          existing.netTargetNormal[0] = 0
          existing.netTargetNormal[1] = 1
          existing.netTargetNormal[2] = 0
        } else if (Array.isArray(entry.cn) && entry.cn.length >= 3) {
          existing.climbNormal[0] = entry.cn[0]
          existing.climbNormal[1] = entry.cn[1]
          existing.climbNormal[2] = entry.cn[2]
          existing.netTargetNormal[0] = entry.cn[0]
          existing.netTargetNormal[1] = entry.cn[1]
          existing.netTargetNormal[2] = entry.cn[2]
        }
        if (Array.isArray(entry.cf) && entry.cf.length >= 3) {
          existing.climbForward[0] = entry.cf[0]
          existing.climbForward[1] = entry.cf[1]
          existing.climbForward[2] = entry.cf[2]
          existing.netTargetClimbFwd[0] = entry.cf[0]
          existing.netTargetClimbFwd[1] = entry.cf[1]
          existing.netTargetClimbFwd[2] = entry.cf[2]
        } else if (!climbAttached) {
          const tyaw = typeof entry.yaw === 'number' ? entry.yaw : (existing.netTargetYaw ?? existing.yaw ?? 0)
          existing.netTargetClimbFwd[0] = Math.sin(tyaw)
          existing.netTargetClimbFwd[1] = 0
          existing.netTargetClimbFwd[2] = Math.cos(tyaw)
        }
        if (typeof entry.fs === 'string') existing.facelingState = entry.fs
        else if (existing.id === 'faceling' && typeof entry.f === 'number') existing.facelingState = 'idle'
        if (existing.id === 'partygoer') {
          existing.hasPartyHat = Boolean(entry.ph)
          existing.partyState = typeof entry.ps === 'string' ? entry.ps : 'idle'
          existing.carryingBalloonUid = typeof entry.cb === 'number' ? entry.cb : 0
          existing.netCarryingBalloon = existing.carryingBalloonUid > 0
        }
        if (existing.id === 'balloon') {
          existing.carriedByUid = typeof entry.cby === 'number' ? entry.cby : 0
        }
        if (typeof entry.ht === 'number' && entry.ht > existing.hurtTimer + 0.06) {
          existing.hurtTimer = entry.ht
          this._spawnDamageParticle(existing, Array.isArray(entry.ri) ? entry.ri : null, null, particles)
        }
        if (typeof entry.st === 'number' && entry.st > existing.staticBurstTimer + 0.04) {
          existing.staticBurstTimer = entry.st
          existing.staticBurstDuration = Math.max(0.35, entry.st)
        }
        existing.flashlightBeamTime = typeof entry.fb === 'number' ? entry.fb : 0
        if (typeof entry.fgh === 'number' && entry.fgh > existing.faceGrabHitAnimTimer + 0.05) {
          existing.faceGrabHitAnimTimer = entry.fgh
        }
        if (typeof entry.at === 'number' && entry.at > existing.attackAnimTimer + 0.06) {
          existing.attackAnimTimer = entry.at
          existing.attackAnimDuration = typeof entry.ad === 'number' ? entry.ad : (existing.attackAnimDuration || 0.35)
        }
        if (existing.id === 'npc') {
          if (typeof entry.pr === 'string' && entry.pr.length > 0) {
            existing.prologueRole = entry.pr
          } else if (entry.pr === null) {
            existing.prologueRole = null
          }
          existing.netWeaponId = typeof entry.wp === 'string' ? entry.wp : null
          const nextNetReloading = Boolean(entry.gr)
          if (nextNetReloading && !existing.netGunReloading) {
            existing.netGunReloadElapsed = 0
          }
          existing.netGunReloading = nextNetReloading
          if (typeof entry.gs === 'number' && entry.gs > existing.gunShootAnimTimer + 0.05) {
            existing.gunShootAnimTimer = entry.gs
          }
          existing.netTargetAimPitch = typeof entry.ap === 'number' ? entry.ap : 0
        }
        if (existing.id === 'corpse') {
          if (typeof entry.oid === 'string') existing.ownerId = entry.oid
          if (typeof entry.onm === 'string') existing.ownerName = entry.onm
          if (typeof entry.sk === 'string') existing.skinKey = entry.sk
        }
        if (existing.id === 'journal' && typeof entry.nid === 'number') {
          existing.noteId = entry.nid
        }
        nextList.push(existing)
      } else {
        const created = this.spawnMob(entry.id, px, py, pz, entry.hp, {
          uid: entry.uid,
          yaw: tyaw,
          headYaw: theadYaw,
          aimPitch: typeof entry.ap === 'number' ? entry.ap : 0,
          variant: netVariant,
          prologueRole: typeof entry.pr === 'string' && entry.pr.length > 0 ? entry.pr : null,
          isBaby,
          isRetreating,
          ownerId: typeof entry.oid === 'string' ? entry.oid : null,
          ownerName: typeof entry.onm === 'string' ? entry.onm : null,
          skinKey: typeof entry.sk === 'string' ? entry.sk : null,
          netWeaponId: typeof entry.wp === 'string' ? entry.wp : null,
          netGunReloading: Boolean(entry.gr),
          facelingState: entry.fs || entry.facelingState,
          hasPartyHat: entry.id === 'partygoer' ? Boolean(entry.ph) : undefined,
          partyState: typeof entry.ps === 'string' ? entry.ps : 'idle',
          carryingBalloonUid: typeof entry.cb === 'number' ? entry.cb : 0,
          netCarryingBalloon: entry.id === 'partygoer' && entry.cb > 0,
          carriedByUid: entry.id === 'balloon' && typeof entry.cby === 'number' ? entry.cby : 0,
          noteId: typeof entry.nid === 'number' ? entry.nid : 0,
          climbAttached,
          climbNormal: entry.cn,
          climbForward: entry.cf,
          inWater,
        })
        if (created) {
          created.renderY = tryY
          created.netTargetPos[0] = px
          created.netTargetPos[1] = py
          created.netTargetPos[2] = pz
          created.netTargetYaw = tyaw
          created.netTargetHeadYaw = theadYaw
          created.netVel[0] = vx
          created.netVel[1] = vy
          created.netVel[2] = vz
          created.velocity[0] = vx
          created.velocity[1] = vy
          created.velocity[2] = vz
          created.isAggro = isAggro
          created.isFrozen = isFrozen || flashlightFrozen
          created.flashlightFrozen = flashlightFrozen
          created.stalkPeekTilt = typeof entry.sp === 'number' ? entry.sp : 0
          created.netTargetStalkPeekTilt = created.stalkPeekTilt
          created.isStalking = isStalking
          if (typeof entry.st === 'number' && entry.st > 0) {
            created.staticBurstTimer = entry.st
            created.staticBurstDuration = Math.max(0.35, entry.st)
          }
          created.flashlightBeamTime = typeof entry.fb === 'number' ? entry.fb : 0
          created.onGround = onGround
          created.isRetreating = isRetreating
          created.climbAttached = climbAttached
          created.isLungePrep = isLungePrep
          created.isCuddlingBed = isCuddlingBed
          if (created.id === 'recluse') {
            if (isFaceGrab) {
              created.spiderPhase = 'face_grab'
              created.faceGrabTargetId = typeof entry.fgt === 'string' ? entry.fgt : null
            } else if (isLunge) {
              created.spiderPhase = 'lunge'
              created.lungeAirTimer = 0.25
            } else if (isLungePrep) {
              created.spiderPhase = 'lunge_prep'
            }
          }
          if (isDying) {
            created.isDying = true
            created.deathSmokeSpawned = false
            created.deathTimer = typeof entry.dy === 'number' ? entry.dy : 0
            created._ragWasOnGround = created.onGround
            if (isRagdollEntity(created.id)) {
              created.ragdoll = createRagdollState(created.id, {
                cause: entry.rc || 'melee',
                seed: typeof entry.rs === 'number' ? entry.rs : ((created.uid || 1) * 7919),
                yaw: tyaw,
                dir: Array.isArray(entry.ri) ? entry.ri : [vx, vy, vz],
                climbNormal: Array.isArray(entry.cn) ? entry.cn : null,
              })
              created.deathDuration = typeof entry.dd === 'number'
                ? entry.dd
                : getRagdollDuration(created.id, created.ragdoll?.cause)
              if (created.ragdoll && created.deathTimer > 0.02) {
                let rem = Math.min(created.deathTimer, 1.8)
                while (rem > 0) {
                  const st = Math.min(0.025, rem)
                  stepRagdollState(created.ragdoll, st, {
                    onGround: created.onGround,
                    velocity: created.netVel,
                    airClearance: created.onGround ? 0 : 0.7,
                  })
                  rem -= st
                }
              }
            } else {
              created.ragdoll = null
              const assets = this.getEntityAssets(created.def)
              const deathAnim = this._getDeathAnim(assets, created.id, created.def.animations || null, created.def)
              created.deathDuration = typeof entry.dd === 'number' ? entry.dd : Math.max(0.18, deathAnim?.length ?? 0.78)
              updateAnimationController(created.animCtrl, 'death', Math.max(0.001, created.deathTimer), 0, created.def.speed ?? 3.4)
            }
          }
          if (typeof entry.ht === 'number') {
            created.hurtTimer = entry.ht
            if (isDying && entry.ht > 0.18) {
              this._spawnDamageParticle(created, Array.isArray(entry.ri) ? entry.ri : null, null, particles)
            }
          }
          if (typeof entry.fgh === 'number') created.faceGrabHitAnimTimer = entry.fgh
          if (typeof entry.at === 'number') {
            created.attackAnimTimer = entry.at
            created.attackAnimDuration = typeof entry.ad === 'number' ? entry.ad : 0.35
          }
          if (typeof entry.gs === 'number') created.gunShootAnimTimer = entry.gs
          nextList.push(created)
        }
      }
    }

    for (const [uid, prevMob] of byUid.entries()) {
      if (!seenUids.has(uid) && prevMob.flashlightFrozen && (prevMob.flashlightBeamTime || 0) >= 1.85) {
        const pY = prevMob.position[1] + (prevMob.def?.hitbox?.height ?? 1.9) * 0.5
        const pPos = [prevMob.position[0], pY, prevMob.position[2]]
        if (particles) {
          particles.spawnEffect('smoke_puff', pPos)
          particles.spawnEffect('electrical_spark', pPos)
        } else {
          this._pendingClientDeathSmokes.push({ pos: pPos, effect: 'smoke_puff' })
          this._pendingClientDeathSmokes.push({ pos: pPos, effect: 'electrical_spark' })
        }
        continue
      }
      if (!seenUids.has(uid) && prevMob.isDying && !prevMob.deathSmokeSpawned) {
        if (particles) {
          this._spawnDeathSmoke(particles, prevMob)
        } else {
          prevMob.deathSmokeSpawned = true
          const yOff = typeof prevMob.def?.deathParticleYOffset === 'number'
            ? prevMob.def.deathParticleYOffset
            : (prevMob.id === 'balloon' ? 1.55 : (prevMob.def?.floating ? 0.45 : -0.25))
          const effect = prevMob.def?.deathParticle || (prevMob.id === 'balloon' ? 'confetti_explosion' : 'smoke_puff')
          this._pendingClientDeathSmokes.push({
            pos: [prevMob.position[0], prevMob.position[1] + yOff, prevMob.position[2]],
            effect,
          })
        }
      }
    }
    this.mobs = nextList
    this._mobsByChunk.clear()
    for (let i = 0; i < this.mobs.length; i++) {
      const mob = this.mobs[i]
      if (!mob) continue
      mob._mobIdx = i
      mob._active = true
      mob._spatialKey = NaN
      mob._spatialIdx = -1
      this._addMobToSpatial(mob)
    }
  }
}

installMobPathfinding(MobManager)
installMobClientSync(MobManager)
installMobRenderer(MobManager)
