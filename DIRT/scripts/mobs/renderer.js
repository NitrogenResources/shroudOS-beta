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

export function installMobRenderer(MobManagerClass) {
  class _Methods {
  render(projection, view, settings, frustumPlanes = null, flashlight = null, ambientColor = null, fogColor = null, shadowCtx = null, elapsedTime = null, skyColor = null) {
    if (this.mobs.length === 0 && this.hallucinations.length === 0) return
    const gl = this.gl

    const far = Math.max(24, settings.renderDistance * 16 - 2)
    const near = Math.max(10, far - 34)
    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = skyColor || amb
    const fc = fogColor || [0.02, 0.022, 0.025]
    const animClock = Number.isFinite(elapsedTime) ? elapsedTime : performance.now() * 0.001

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
    gl.uniform1f(this.uFogNear, near)
    gl.uniform1f(this.uFogFar, far)
    gl.uniform1f(this.uPosterize, settings.retroShader ? 1.0 : 0.0)
    if (this.uDynamicMode) gl.uniform1f(this.uDynamicMode, settings.shaderMode === 'dynamic' ? 1.0 : 0.0)
    gl.uniform3f(this.uAmbientColor, amb[0], amb[1], amb[2])
    gl.uniform3f(this.uSkyColor, sky[0], sky[1], sky[2])
    gl.uniform1f(this.uTime, animClock)
    setFlashlightUniforms(gl, this, flashlight)

    let cullEnabled = true
    gl.enable(gl.CULL_FACE)
    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aShade)

    const stride = 6 * Float32Array.BYTES_PER_ELEMENT
    const layers = this._animLayers
    const posScratch = this._posScratch
    const scaleScratch = this._scaleScratch
    const camPos = extractCameraPos(view, null, flashlight)
    const camX = camPos[0]
    const camZ = camPos[2]
    const entDistMult = Math.max(0.5, Math.min(1.0, Number(settings?.entityDistance) || 1.0))
    const entFar = Math.max(18, far * entDistMult)
    const maxDistSq = (entFar + 4) * (entFar + 4)
    const useShadows = Boolean(shadowCtx?.renderer && shadowCtx.world && shadowCtx.quality && shadowCtx.quality !== 'off')
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform1i(this.uTex, 0)
    gl.uniform1f(this.uAlphaMode, -1.0)
    let boundTex = null
    let lastSkyW = NaN
    let lastEmAlpha = NaN
    let lastEmBoost = NaN
    let lastTexW = -1
    let lastTexH = -1
    let lastSeed = NaN
    let lastEa0 = NaN
    let lastEa1 = NaN
    let lastEa2 = NaN
    let lastEa3 = NaN
    let lastStatic = NaN
    let lastLr = NaN
    let lastLg = NaN
    let lastLb = NaN

    const vaoExt = this._vaoExt
    const visMobs = this._visibleMobsScratch
    visMobs.length = 0
    for (let i = 0; i < this.mobs.length; i++) {
      const m = this.mobs[i]
      if (!Number.isFinite(m.position[0]) || !Number.isFinite(m.position[1]) || !Number.isFinite(m.position[2])) continue
      const mdx = m.position[0] - camX
      const mdz = m.position[2] - camZ
      if (mdx * mdx + mdz * mdz > maxDistSq) continue
      const scale = (m.isBaby ? 0.58 : 1.0) * (m.def.modelScale ?? 1.0)
      const hw = (m.def.hitbox?.width ?? 0.8) * (m.def.canClimb ? 0.95 : 0.65) * scale
      const mh = (m.def.hitbox?.height ?? 2.0) * scale
      const ry = Number.isFinite(m.renderY) ? m.renderY : m.position[1]
      const isRagdollRender = Boolean(m.isDying && m.ragdoll)
      const cullPad = isRagdollRender ? 1.25 : 0
      if (
        m.spiderPhase !== 'face_grab' &&
        frustumPlanes &&
        !isBoxInFrustum(
          frustumPlanes,
          m.position[0] - hw - cullPad, ry - 0.55 - cullPad * 0.4, m.position[2] - hw - cullPad,
          m.position[0] + hw + cullPad, ry + mh + 0.65, m.position[2] + hw + cullPad
        )
      ) {
        continue
      }
      const assets = this.getEntityAssets(m.def)
      m._renderSortKey = assets.texSortId || 0
      m._renderAssets = assets
      visMobs.push(m)
    }
    for (let i = 0; i < this.hallucinations.length; i++) {
      const h = this.hallucinations[i]
      if (!h || !Number.isFinite(h.position[0])) continue
      const hdx = h.position[0] - camX
      const hdz = h.position[2] - camZ
      if (hdx * hdx + hdz * hdz > maxDistSq) continue
      const assets = this.getEntityAssets(h.def)
      h._renderSortKey = assets.texSortId || 0
      h._renderAssets = assets
      visMobs.push(h)
    }
    if (visMobs.length > 1) {
      visMobs.sort(this._cmpVisibleMobs)
    }

    for (let i = 0; i < visMobs.length; i++) {
      const m = visMobs[i]
      const scale = (m.isBaby ? 0.58 : 1.0) * (m.def.modelScale ?? 1.0)
      const hw = (m.def.hitbox?.width ?? 0.8) * (m.def.canClimb ? 0.95 : 0.65) * scale
      const ry = Number.isFinite(m.renderY) ? m.renderY : m.position[1]
      const isRagdollRender = Boolean(m.isDying && m.ragdoll)
      const assets = m._renderAssets || this.getEntityAssets(m.def)
      const animNames = m.def.animations || null
      const animMap = assets.animations

      const ctrl = m.animCtrl
      const curState = ctrl?.currentState || (m.isDying ? 'death' : m.isFrozen ? 'frozen' : m.groundSpeed > 0.28 ? 'walk' : 'idle')
      const atkW = m._atkBlend > 0.02 ? m._atkBlend : (m.attackAnimTimer > 0 ? 1.0 : 0)
      const baseStatic = this._computeStaticGlitchLevel(m, animClock)
      const staticIntensity = Number.isFinite(m.deathStaticLevel) && m.deathStaticLevel > baseStatic
        ? Math.min(1.65, m.deathStaticLevel)
        : baseStatic
      const useChoppy = this._usesChoppyAnim(m) && !isRagdollRender

      let renderState = curState
      let renderPosX = m.position[0]
      let renderPosY = ry
      let renderPosZ = m.position[2]
      let renderYaw = Number.isFinite(m.yaw) ? m.yaw : 0
      let renderHeadYaw = Number.isFinite(m.headYaw) ? m.headYaw : renderYaw
      if (useChoppy) {
        if (!m._cctvHoldPos) {
          m._cctvHoldPos = [m.position[0], ry, m.position[2]]
          m._cctvInit = false
        }
        const posLagSq =
          (m.position[0] - m._cctvHoldPos[0]) ** 2 +
          (ry - m._cctvHoldPos[1]) ** 2 +
          (m.position[2] - m._cctvHoldPos[2]) ** 2
        const peekTiltChanged = Math.abs((m.stalkPeekTilt || 0) - (m._cctvHoldPeekTilt || 0)) > 10
        const atkTriggered = m.attackAnimTimer > 0 && (m._cctvHoldAtkW || 0) <= 0.05
        const isGlitching = Boolean(m.flashlightFrozen || (m.staticBurstTimer || 0) > 0.04)
        if (!m._cctvInit || animClock >= m._cctvNextSampleAt || posLagSq > 2.25 || atkTriggered || peekTiltChanged) {
          m._cctvInit = true
          m._cctvStepCount = (m._cctvStepCount || 0) + 1
          const stepSeed = (m.uid || 1) * 17.31 + m._cctvStepCount * 31.73
          const r1 = Math.abs(Math.sin(stepSeed * 12.9898) * 43758.5453) % 1
          const r2 = Math.abs(Math.sin(stepSeed * 78.233 + 5.1) * 43758.5453) % 1
          m._cctvHoldState = curState
          const liveTime = ctrl ? ctrl.stateTime : m.animTime
          if (isGlitching) {
            m._cctvPoseTime = Math.max(0, liveTime + (r1 - 0.35) * 0.55)
            if (m.flashlightFrozen && r2 > 0.62) {
              const altState = r2 > 0.84 ? 'attack' : (r2 > 0.72 ? 'walk' : 'idle')
              if (this._getRenderStateAnim(assets, m.id, animNames, altState, m.def)) {
                m._cctvHoldState = altState
              }
            }
          } else {
            m._cctvPoseTime = liveTime
          }
          m._cctvHoldYaw = renderYaw
          m._cctvHoldHeadYaw = renderHeadYaw
          m._cctvHoldPos[0] = m.position[0]
          m._cctvHoldPos[1] = ry
          m._cctvHoldPos[2] = m.position[2]
          m._cctvHoldAtkW = atkW
          m._cctvHoldAtkTime = Math.max(0, (m.attackAnimDuration || 0.35) - (m.attackAnimTimer || 0))
          m._cctvHoldLandW = m._landBlend > 0.01 ? m._landBlend : 0
          const landDur = m.landAnimDuration || 0.28
          m._cctvHoldLandTime = m.landAnimTimer > 0 ? Math.max(0, landDur - m.landAnimTimer) : landDur
          m._cctvHoldPeekTilt = m.stalkPeekTilt || 0
          if (isGlitching) {
            m._cctvNextSampleAt = animClock + 0.045 + r1 * 0.070
          } else {
            const isLagStall = r1 < 0.24
            m._cctvNextSampleAt = animClock + (isLagStall ? (0.24 + r2 * 0.13) : (0.13 + r2 * 0.07))
          }
        }
        renderState = m._cctvHoldState || curState
        renderPosX = m._cctvHoldPos[0]
        renderPosY = m._cctvHoldPos[1]
        renderPosZ = m._cctvHoldPos[2]
        renderYaw = m._cctvHoldYaw
        renderHeadYaw = m._cctvHoldHeadYaw
      }

      const curAnim = isRagdollRender ? null : this._getRenderStateAnim(assets, m.id, animNames, renderState, m.def)

      layers.length = 0
      if (!isRagdollRender) {
        if (useChoppy) {
          if (curAnim && curAnim.length > 0) {
            const ct = m._cctvPoseTime || 0
            this._baseLayer.anim = curAnim
            this._baseLayer.time = curAnim.loop ? (ct % curAnim.length) : Math.min(Math.max(0, curAnim.length - 0.001), Math.max(0, ct))
            this._baseLayer.weight = 1.0
            this._baseLayer.ctx = m.molangCtx
            this._baseLayer.isCrossfade = false
            layers.push(this._baseLayer)
          }
        } else {
          const rawW = ctrl ? ctrl.blendWeight : 1.0
          const smoothW = rawW < 0.999 ? (rawW * rawW * (3 - 2 * rawW)) : 1.0
          const isAirState = curState === 'jump' || curState === 'airborne'
          const locoStateName = m._airLocoState || (m.isAggro || m.isRetreating ? 'run' : 'walk')
          const locoAnim = isAirState && (m._airLocoBlend || 0) > 0.01 && curAnim && curAnim.length > 0
            ? (
                this._getRenderStateAnim(assets, m.id, animNames, locoStateName, m.def) ||
                this._getRenderStateAnim(assets, m.id, animNames, 'walk', m.def)
              )
            : null
          const useAirLoco = Boolean(locoAnim && locoAnim.length > 0 && locoAnim !== curAnim)

          let otherFadeW = 0
          let fadeLocoW = 0
          const fadeList = ctrl?.fadeOutLayers
          if (Array.isArray(fadeList) && fadeList.length > 0) {
            for (let fi = 0; fi < fadeList.length && fi < this._fadeLayerPool.length; fi++) {
              const fl = fadeList[fi]
              if (!fl || fl.weight <= 0.002) continue
              if (useAirLoco && fl.state === locoStateName) {
                fadeLocoW += fl.weight
                continue
              }
              const fAnim = this._getRenderStateAnim(assets, m.id, animNames, fl.state, m.def)
              if (!fAnim || fAnim.length <= 0 || fAnim === curAnim) continue
              const slot = this._fadeLayerPool[fi]
              const ft = fl.time || 0
              slot.anim = fAnim
              slot.time = fAnim.loop ? (ft % fAnim.length) : Math.min(Math.max(0, fAnim.length - 0.001), Math.max(0, ft))
              slot.weight = fl.weight
              slot.ctx = m.molangCtx
              slot.isCrossfade = true
              layers.push(slot)
              otherFadeW += fl.weight
            }
          } else {
            const prevState = ctrl?.prevState && ctrl.blendWeight < 0.999 ? ctrl.prevState : null
            const prevAnim = prevState ? this._getRenderStateAnim(assets, m.id, animNames, prevState, m.def) : null
            if (prevAnim && prevAnim.length > 0 && prevAnim !== curAnim && smoothW < 0.999) {
              const prevW = 1.0 - smoothW
              if (useAirLoco && prevState === locoStateName) {
                fadeLocoW = prevW
              } else {
                const pt = ctrl.prevTime || 0
                this._prevLayer.anim = prevAnim
                this._prevLayer.time = prevAnim.loop ? (pt % prevAnim.length) : Math.min(Math.max(0, prevAnim.length - 0.001), Math.max(0, pt))
                this._prevLayer.weight = prevW
                this._prevLayer.ctx = m.molangCtx
                this._prevLayer.isCrossfade = true
                layers.push(this._prevLayer)
                otherFadeW = prevW
              }
            }
          }

          const locoFrac = useAirLoco
            ? Math.min(0.68, m._airLocoBlend * (0.68 - 0.18 * Math.min(1, (m._airLocoElapsed || 0) / 0.55)))
            : 0
          if (locoFrac > 0) {
            fadeLocoW = Math.min(Math.max(0, 1.0 - otherFadeW), fadeLocoW)
            for (let li = 0; li < layers.length; li++) {
              layers[li].weight = Math.max(0.001, layers[li].weight * (1 - locoFrac))
            }
          }

          if (curAnim && curAnim.length > 0) {
            const ct = ctrl ? ctrl.stateTime : m.animTime
            this._baseLayer.anim = curAnim
            this._baseLayer.time = curAnim.loop ? (ct % curAnim.length) : Math.min(Math.max(0, curAnim.length - 0.001), Math.max(0, ct))
            const rawBaseW = Math.max(0.001, 1.0 - Math.min(0.999, otherFadeW + fadeLocoW))
            this._baseLayer.weight = locoFrac > 0 ? Math.max(0.001, rawBaseW * (1 - locoFrac)) : rawBaseW
            this._baseLayer.ctx = m.molangCtx
            this._baseLayer.isCrossfade = false
            layers.push(this._baseLayer)
          }
          if (useAirLoco && locoFrac > 0) {
            const frozenTime = m._airLocoTime || 0
            const airLocoW = fadeLocoW + (1 - fadeLocoW) * locoFrac
            this._airLocoLayer.anim = locoAnim
            this._airLocoLayer.time = locoAnim.loop
              ? (((frozenTime % locoAnim.length) + locoAnim.length) % locoAnim.length)
              : Math.min(Math.max(0, locoAnim.length - 0.001), Math.max(0, frozenTime))
            this._airLocoLayer.weight = Math.max(0.001, airLocoW)
            this._airLocoLayer.ctx = m.molangCtx
            layers.push(this._airLocoLayer)
          }
        }
      }

      const landWeight = useChoppy ? (m._cctvHoldLandW || 0) : (m._landBlend > 0.01 ? m._landBlend : 0)
      if ((useChoppy ? landWeight > 0.02 : (m.landAnimTimer > 0 || landWeight > 0.01)) && renderState !== 'land') {
        const landAnim = this._getExactStateAnim(assets, m.id, animNames, 'land', m.def)
        if (landAnim) {
          const dur = m.landAnimDuration || landAnim.length || 0.28
          const elapsed = useChoppy ? (m._cctvHoldLandTime || 0) : (m.landAnimTimer > 0 ? Math.max(0, dur - m.landAnimTimer) : dur)
          const prog = dur > 0 ? Math.min(1, elapsed / dur) : 1
          const w = useChoppy ? landWeight : (m.landAnimTimer > 0 ? (prog > 0.5 ? Math.max(0, (1 - prog) / 0.5) : Math.min(1, prog / 0.18)) : landWeight)
          if (w > 0.01) {
            this._landLayer.anim = landAnim
            this._landLayer.time = Math.min(dur, elapsed)
            this._landLayer.weight = w
            this._landLayer.ctx = m.molangCtx
            layers.push(this._landLayer)
          }
        }
      }

      if (m.id === 'npc' && !m.isDying && !m.isCuddlingBed && curState !== 'swim') {
        const heldWeaponId = m.equippedWeapon?.item?.id || m.equippedWeapon?.id || m.netWeaponId || null
        const heldItem = heldWeaponId ? Registry.getItem(heldWeaponId) : null
        if (heldItem) {
          const holdSpec = Registry.getThirdPersonHoldSpec(heldItem)
          const isGun = holdSpec.holdPose === 'hold_pistol'
          const isSwordPose = holdSpec.holdPose === 'hold_sword'
          const isReloading = Boolean(m.gunReloadTimer > 0 || m.netGunReloading)
          const reloadW = m._reloadBlend > 0.02 ? m._reloadBlend : (isReloading ? 1.0 : 0)
          let holdW = m._holdBlend > 0.02 ? (isGun && m._holdBlend > 0.985 ? 1.0 : m._holdBlend) : holdSpec.holdWeight
          if (isSwordPose && atkW > 0.02) {
            holdW *= Math.max(0.08, 1 - Math.min(1, atkW) * 0.90)
          }

          if (holdW > 0.02) {
            const holdAnim = this._getExactStateAnim(assets, m.id, animNames, holdSpec.holdPose)
              || (isSwordPose ? this._getExactStateAnim(assets, m.id, animNames, 'hold_pistol') : null)
              || this._getExactStateAnim(assets, m.id, animNames, 'hold_item')
            if (holdAnim) {
              this._holdLayer.anim = holdAnim
              this._holdLayer.time = m.animTime % (holdAnim.length || 1.0)
              this._holdLayer.weight = holdW
              this._holdLayer.ctx = m.molangCtx
              layers.push(this._holdLayer)
            }
          }
          if (isGun && holdW > 0.02) {
            const aimAnim = this._getExactStateAnim(assets, m.id, animNames, 'aim_pistol')
            const aimW = holdW * (1 - Math.min(1, reloadW))
            if (aimAnim && aimW > 0.02) {
              this._aimLayer.anim = aimAnim
              this._aimLayer.time = 0
              this._aimLayer.weight = aimW
              this._aimLayer.ctx = m.molangCtx
              layers.push(this._aimLayer)
            }
          }
          if (isGun && (isReloading || reloadW > 0.02)) {
            const reloadAnim = this._getExactStateAnim(assets, m.id, animNames, 'reload')
            if (reloadAnim) {
              const animLen = reloadAnim.length || 1.35
              const totalDur = Math.max(0.4,
                m.gunReloadDuration || Math.max(1.4, (heldItem.reloadTime ?? 1.35) * 1.45)
              )
              const elapsedReal = m.gunReloadTimer > 0
                ? Math.max(0, totalDur - m.gunReloadTimer)
                : (m.netGunReloadElapsed || 0)
              const prog = Math.max(0, Math.min(0.999, elapsedReal / totalDur))
              this._reloadLayer.anim = reloadAnim
              this._reloadLayer.time = prog * animLen
              this._reloadLayer.weight = Math.min(1, reloadW)
              this._reloadLayer.ctx = m.molangCtx
              layers.push(this._reloadLayer)
            }
          }
          const shootW = m._shootBlend > 0.02 ? m._shootBlend : (m.gunShootAnimTimer > 0 ? 1.0 : 0)
          if (isGun && !isReloading && (m.gunShootAnimTimer > 0 || shootW > 0.02)) {
            const shootAnim = this._getExactStateAnim(assets, m.id, animNames, 'shoot')
            if (shootAnim) {
              this._shootLayer.anim = shootAnim
              this._shootLayer.time = Math.max(0, 0.22 - m.gunShootAnimTimer)
              this._shootLayer.weight = shootW
              this._shootLayer.ctx = m.molangCtx
              layers.push(this._shootLayer)
            }
          }
        }
      }

      if (!m.isDying && m.id === 'partygoer' && !m.isAggro && (m.carryingBalloonUid > 0 || m.netCarryingBalloon)) {
        const holdBalloonAnim = this._getExactStateAnim(assets, m.id, animNames, 'hold_balloon', m.def) || animMap.get('animation.partygoer.hold_balloon')
        if (holdBalloonAnim) {
          this._holdBalloonLayer.anim = holdBalloonAnim
          this._holdBalloonLayer.time = animClock % (holdBalloonAnim.length || 2.4)
          this._holdBalloonLayer.weight = 1.0
          this._holdBalloonLayer.ctx = m.molangCtx
          layers.push(this._holdBalloonLayer)
        }
      }

      const effAtkW = useChoppy ? (m._cctvHoldAtkW || 0) : atkW
      if (!m.isDying && (useChoppy ? effAtkW > 0.02 : (m.attackAnimTimer > 0 || effAtkW > 0.02))) {
        const atkAnim = this._getExactStateAnim(assets, m.id, animNames, 'attack', m.def) || animMap.get(`animation.${m.id}.attack`)
        if (atkAnim) {
          const dur = m.attackAnimDuration || 0.35
          this._atkLayer.anim = atkAnim
          this._atkLayer.time = useChoppy ? (m._cctvHoldAtkTime || 0) : Math.max(0, dur - m.attackAnimTimer)
          this._atkLayer.weight = Math.min(1, effAtkW)
          this._atkLayer.ctx = m.molangCtx
          layers.push(this._atkLayer)
        }
      }

      const fgHitW = m._faceGrabHitBlend > 0.02 ? m._faceGrabHitBlend : (m.faceGrabHitAnimTimer > 0 ? 1.0 : 0)
      if (!m.isDying && m.id === 'recluse' && (m.faceGrabHitAnimTimer > 0 || fgHitW > 0.02)) {
        const fgHitAnim = this._getExactStateAnim(assets, m.id, animNames, 'face_grab_hit')
        if (fgHitAnim) {
          const dur = m.faceGrabHitAnimDuration || fgHitAnim.length || 0.24
          this._faceGrabHitLayer.anim = fgHitAnim
          this._faceGrabHitLayer.time = Math.max(0, dur - (m.faceGrabHitAnimTimer || 0))
          this._faceGrabHitLayer.weight = Math.min(1, fgHitW)
          this._faceGrabHitLayer.ctx = m.molangCtx
          layers.push(this._faceGrabHitLayer)
        }
      }

      if (!isRagdollRender && m.def.canClimb && m.renderNormal && m.renderForward) {
        const rHw = (m.def.hitbox?.width ?? 0.92) * 0.5 * scale
        const rHh = (m.def.hitbox?.height ?? 0.78) * 0.5 * scale
        const rnx = m.renderNormal[0]
        const rny = m.renderNormal[1]
        const rnz = m.renderNormal[2]
        const nl = Math.hypot(rnx, rny, rnz) || 1
        const ux = rnx / nl, uy = rny / nl, uz = rnz / nl

        let fx = m.renderForward[0]
        let fy = m.renderForward[1]
        let fz = m.renderForward[2]
        const fDotU = fx * ux + fy * uy + fz * uz
        fx -= fDotU * ux
        fy -= fDotU * uy
        fz -= fDotU * uz
        let fl = Math.hypot(fx, fy, fz)
        if (fl < 1e-4) {
          // Pick an orthogonal tangent vector if forward aligned straight with normal
          const ax = Math.abs(uy) < 0.9 ? 0 : 0
          const ay = Math.abs(uy) < 0.9 ? 1 : 0
          const az = Math.abs(uy) < 0.9 ? 0 : 1
          fx = uy * az - uz * ay
          fy = uz * ax - ux * az
          fz = ux * ay - uy * ax
          fl = Math.hypot(fx, fy, fz) || 1
        }
        fx /= fl; fy /= fl; fz /= fl

        // Local -Z is head forward => Z_axis = -F, Y_axis = U, X_axis = Y_axis x Z_axis
        let zx = -fx, zy = -fy, zz = -fz
        let xx = uy * zz - uz * zy
        let xy = uz * zx - ux * zz
        let xz = ux * zy - uy * zx
        const xl = Math.hypot(xx, xy, xz) || 1
        xx /= xl; xy /= xl; xz /= xl
        zx = xy * uz - xz * uy
        zy = xz * ux - xx * uz
        zz = xx * uy - xy * ux

        const mm = this.modelMatrix
        mm[0] = xx * scale; mm[1] = xy * scale; mm[2] = xz * scale; mm[3] = 0
        mm[4] = ux * scale; mm[5] = uy * scale; mm[6] = uz * scale; mm[7] = 0
        mm[8] = zx * scale; mm[9] = zy * scale; mm[10] = zz * scale; mm[11] = 0
        if (m.spiderPhase === 'face_grab') {
          mm[12] = m.position[0] - ux * 0.28
          mm[13] = ry - uy * 0.28
          mm[14] = m.position[2] - uz * 0.28
        } else {
          mm[12] = m.position[0] - ux * rHw
          mm[13] = (ry + rHh) - uy * rHh
          mm[14] = m.position[2] - uz * rHw
        }
        mm[15] = 1
      } else {
        posScratch[0] = renderPosX
        posScratch[1] = renderPosY
        posScratch[2] = renderPosZ
        mat4.identity(this.modelMatrix)
        mat4.translate(this.modelMatrix, this.modelMatrix, posScratch)
        mat4.rotateY(this.modelMatrix, this.modelMatrix, renderYaw + Math.PI)
        const fuseFrac = (m.creeperFuse || 0) > 0 ? Math.min(1, (m.creeperFuse || 0) / Math.max(0.3, m.def?.fuseTime ?? 1.5)) : 0
        const fuseSwell = fuseFrac > 0 ? (1 + Math.pow(fuseFrac, 2) * 0.34) : 1.0
        const renderScaleXZ = scale * fuseSwell
        const renderScaleY = scale * (fuseFrac > 0 ? (1 + Math.pow(fuseFrac, 2) * 0.22) : 1.0)
        if (renderScaleXZ !== 1.0 || renderScaleY !== 1.0) {
          scaleScratch[0] = renderScaleXZ
          scaleScratch[1] = renderScaleY
          scaleScratch[2] = renderScaleXZ
          mat4.scale(this.modelMatrix, this.modelMatrix, scaleScratch)
        }
        if (isRagdollRender) {
          const r = m.ragdoll
          const pivot = this._ragdollPivotScratch
          pivot[0] = 0
          pivot[1] = r.comY + (r.lift || 0)
          pivot[2] = 0
          mat4.translate(this.modelMatrix, this.modelMatrix, pivot)
          if (r.yawDeg) mat4.rotateY(this.modelMatrix, this.modelMatrix, r.yawDeg * RAGDOLL_DEG)
          if (r.pitchDeg) mat4.rotateX(this.modelMatrix, this.modelMatrix, r.pitchDeg * RAGDOLL_DEG)
          if (r.rollDeg) mat4.rotateZ(this.modelMatrix, this.modelMatrix, r.rollDeg * RAGDOLL_DEG)
          pivot[1] = -r.comY
          mat4.translate(this.modelMatrix, this.modelMatrix, pivot)
        }
      }

      const headBone = assets.headBoneName ? assets.rig.bonesByName.get(assets.headBoneName) : null
      let prevHeadRotY = 0
      let appliedHeadRot = false
      if (
        headBone &&
        !m.isDying &&
        !m.isCuddlingBed &&
        m.spiderPhase !== 'face_grab' &&
        !(m.def.canClimb && m.climbAttached && m.climbNormal[1] < 0.5)
      ) {
        const glitchHeadSnap = staticIntensity > 0.45
          ? (((Math.sin(Math.floor(animClock * 24.0 + (m.uid || 1) * 5.0) * 19.7) * 43758.5453) % 1) * 0.42 * Math.min(1, staticIntensity - 0.35))
          : 0
        const relHeadYaw = Math.max(
          -HEAD_TURN_MAX_TWIST_RAD,
          Math.min(HEAD_TURN_MAX_TWIST_RAD, normalizeAngle(renderHeadYaw - renderYaw) + glitchHeadSnap)
        )
        if (Math.abs(relHeadYaw) > 0.0005) {
          prevHeadRotY = headBone.rotation[1]
          headBone.rotation[1] = prevHeadRotY - relHeadYaw * (180 / Math.PI)
          appliedHeadRot = true
        }
      }

      const effPeekTilt = useChoppy ? (m._cctvHoldPeekTilt || 0) : (m.stalkPeekTilt || 0)
      const torsoBone = (!m.isDying && !m.flashlightFrozen && Math.abs(effPeekTilt) > 0.5)
        ? (assets.rig.bonesByName.get('body') || assets.rig.bonesByName.get('waist') || assets.rig.bonesByName.get('torso'))
        : null
      let prevTorsoRotZ = 0
      if (torsoBone) {
        prevTorsoRotZ = torsoBone.rotation[2]
        torsoBone.rotation[2] = prevTorsoRotZ + effPeekTilt
      }

      const savedRagBones = isRagdollRender ? applyRagdollBoneOffsets(assets.rig, m.ragdoll) : null
      evaluateRigPose(assets.rig, this.modelMatrix, layers, m.molangCtx)
      if (savedRagBones) {
        restoreRagdollBoneOffsets(savedRagBones)
      }
      if (torsoBone) {
        torsoBone.rotation[2] = prevTorsoRotZ
      }
      if (appliedHeadRot) {
        headBone.rotation[1] = prevHeadRotY
      }

      let activeTexture =
        (m.prologueRole && assets.roleTextures && assets.roleTextures[m.prologueRole]) ||
        (assets.variantTextures && assets.variantTextures[m.variant]) ||
        assets.texture
      const variantHiddenBones = (assets.variantHiddenBones && assets.variantHiddenBones[m.variant]) || null
      let activeHiddenBones = variantHiddenBones
      if (m.deathHiddenBones && m.deathHiddenBones.size > 0) {
        if (!variantHiddenBones) {
          activeHiddenBones = m.deathHiddenBones
        } else {
          activeHiddenBones = new Set(variantHiddenBones)
          for (const bName of m.deathHiddenBones) activeHiddenBones.add(bName)
        }
      }
      if (m.id === 'corpse' && this.skinManager && m.skinKey) {
        activeTexture = this.skinManager.getWorldSkinGLTexture(gl, m.skinKey)?.texture || activeTexture
      }

      let npcWeaponMesh = null
      let npcWeaponTex = null
      if (m.id === 'npc' && !m.isDying && !m.isCuddlingBed) {
        const weaponId = m.equippedWeapon?.item?.id || m.equippedWeapon?.id || m.netWeaponId || null
        if (weaponId) {
          const heldItem = Registry.getItem(weaponId)
          const mesh = this.getOrBuildItemMesh(weaponId, false)
          const anchorBone = assets.rig.bonesByName.get('rightItem') || assets.rig.bonesByName.get('right_arm')
          const npcHandX = 0.344
          if (mesh && mesh.indexCount > 0 && anchorBone) {
            mat4.copy(this.itemMatrix, anchorBone.worldMatrix)
            const tpTransform = Registry.resolveHeldItemTransform(heldItem, mesh, 'thirdPerson')
            applyHeldItemTransform(this.itemMatrix, tpTransform, npcHandX - 0.375)
            npcWeaponMesh = mesh
            npcWeaponTex = mesh.entityTexture
              ? this.atlas.loadEntityTexture(mesh.entityTexture).texture
              : this.atlas.texture
          }
        }
      }

      let partyHatMesh = null
      if (m.id === 'partygoer' && m.hasPartyHat) {
        const hMesh = this.getOrBuildPartyHatMesh()
        const headBone = assets.rig.bonesByName.get('head')
        if (hMesh && hMesh.indexCount > 0 && headBone) {
          mat4.copy(this._partyHatMatrix, headBone.worldMatrix)
          const off = this._partyHatOffset
          off[0] = 0; off[1] = 43.3 / 16; off[2] = 0
          mat4.translate(this._partyHatMatrix, this._partyHatMatrix, off)
          mat4.rotateZ(this._partyHatMatrix, this._partyHatMatrix, 0.17)
          mat4.rotateX(this._partyHatMatrix, this._partyHatMatrix, -0.08)
          off[0] = 1.10; off[1] = 1.12; off[2] = 1.10
          mat4.scale(this._partyHatMatrix, this._partyHatMatrix, off)
          off[0] = 0; off[1] = -32.0 / 16; off[2] = 0
          mat4.translate(this._partyHatMatrix, this._partyHatMatrix, off)
          partyHatMesh = hMesh
        }
      }

      let heldBalloonExtraMeshes = null
      if (m.id === 'partygoer' && !m.isDying && !m.isAggro && (m.carryingBalloonUid > 0 || m.netCarryingBalloon)) {
        const handBone = assets.rig.bonesByName.get('left_hand_jaw_upper') || assets.rig.bonesByName.get('left_forearm')
        if (handBone && handBone.worldMatrix) {
          const hm = handBone.worldMatrix
          const lx = -5.5 / 16
          const ly = handBone.name === 'left_forearm' ? 11.0 / 16 : 7.5 / 16
          const lz = 0
          if (!Array.isArray(m._balloonHandWorld)) m._balloonHandWorld = [0, 0, 0]
          m._balloonHandWorld[0] = hm[0] * lx + hm[4] * ly + hm[8] * lz + hm[12]
          m._balloonHandWorld[1] = hm[1] * lx + hm[5] * ly + hm[9] * lz + hm[13]
          m._balloonHandWorld[2] = hm[2] * lx + hm[6] * ly + hm[10] * lz + hm[14]
          m._balloonHandWorldTime = animClock
          if (useShadows) {
            const bDef = Registry.getEntity('balloon')
            const bAssets = bDef ? this.getEntityAssets(bDef) : null
            const bBuf = bAssets?.boneBuffers?.[0]
            if (bBuf && bBuf.indexCount > 0) {
              const sPos = this._heldBalloonShadowPos
              sPos[0] = m._balloonHandWorld[0]
              sPos[1] = m._balloonHandWorld[1]
              sPos[2] = m._balloonHandWorld[2]
              mat4.identity(this._heldBalloonShadowMatrix)
              mat4.translate(this._heldBalloonShadowMatrix, this._heldBalloonShadowMatrix, sPos)
              const slot = this._heldBalloonExtraMeshes[0]
              slot.mesh = bBuf
              slot.texture = bAssets.texture || null
              heldBalloonExtraMeshes = this._heldBalloonExtraMeshes
            }
          }
        }
      }

      const wantCull = !assets.hasCutoutAlpha && m.id !== 'corpse' && m.id !== 'balloon' && staticIntensity <= 0.88
      const isHeldBalloon = m.id === 'balloon' && m.carriedByUid > 0
      if (useShadows && !isHeldBalloon && m.spiderPhase !== 'face_grab') {
        const baseRad = m.def.canClimb
          ? Math.max(0.45, (m.def.hitbox?.width ?? 0.92) * 0.65 * scale)
          : Math.max(0.32, (m.def.hitbox?.width ?? 0.8) * 0.56 * scale)
        const rad = isRagdollRender ? baseRad * 1.25 : baseRad
        if (shadowCtx.renderer.renderRigShadow({
          quality: shadowCtx.quality,
          world: shadowCtx.world,
          projection,
          view,
          x: renderPosX,
          feetY: renderPosY,
          z: renderPosZ,
          sampleHw: Math.max(0.24, hw * 0.75),
          near,
          far,
          boneBuffers: assets.boneBuffers,
          hiddenBones: activeHiddenBones,
          texture: activeTexture,
          extraMesh: npcWeaponMesh,
          extraMatrix: npcWeaponMesh ? this.itemMatrix : null,
          extraTex: npcWeaponTex,
          extraMeshes: heldBalloonExtraMeshes,
          basicRadiusX: rad,
          basicRadiusZ: rad,
          inWater: Boolean(m.inWater),
          shadowCtx,
          restore: {
            program: this.program,
            attribs: [this.aPos, this.aUV, this.aShade],
            texture: activeTexture,
            cullFace: wantCull,
          },
        })) {
          boundTex = activeTexture
          cullEnabled = wantCull
        }
      }

      if (wantCull !== cullEnabled) {
        cullEnabled = wantCull
        if (wantCull) gl.enable(gl.CULL_FACE)
        else gl.disable(gl.CULL_FACE)
      }
      if (activeTexture !== boundTex) {
        boundTex = activeTexture
        gl.bindTexture(gl.TEXTURE_2D, activeTexture)
      }
      const renderWorld = shadowCtx?.world
      if (renderWorld) {
        const mobChunk = renderWorld.getChunk(Math.floor(renderPosX) >> 4, Math.floor(renderPosZ) >> 4)
        const readyLc = mobChunk ? (mobChunk.lightCache || mobChunk._prevLightCache || null) : null
        if (m.skyLight === null || (readyLc && m._lastLightLc !== readyLc)) {
          if (!m.lightColor) m.lightColor = [0, 0, 0]
          m.lightLevel = this.evaluateLightInto(renderWorld, renderPosX, renderPosY, renderPosZ, animClock, m.lightColor)
          m.skyLight = evaluateWorldSkyLightAt(renderWorld, renderPosX, renderPosY, renderPosZ)
          m._lastLightLc = readyLc
        }
      }
      const lc = m.lightColor
      let lrVal = lc && Number.isFinite(lc[0]) ? lc[0] : 0
      let lgVal = lc && Number.isFinite(lc[1]) ? lc[1] : 0
      let lbVal = lc && Number.isFinite(lc[2]) ? lc[2] : 0
      if ((m.creeperFuse || 0) > 0) {
        const fFrac = Math.min(1, m.creeperFuse / Math.max(0.3, m.def?.fuseTime ?? 1.5))
        if (Math.sin(animClock * (14 + fFrac * 24)) > 0) {
          lrVal = Math.max(lrVal, 0.95)
          lgVal = Math.max(lgVal, 0.95)
          lbVal = Math.max(lbVal, 0.95)
        }
      }
      if (lrVal !== lastLr || lgVal !== lastLg || lbVal !== lastLb) {
        lastLr = lrVal; lastLg = lgVal; lastLb = lbVal
        gl.uniform3f(this.uLightColor, lrVal, lgVal, lbVal)
      }
      const rawSkyW = m.skyLight ?? (renderWorld ? evaluateWorldSkyLightAt(renderWorld, renderPosX, renderPosY, renderPosZ) : 0)
      const skyW = Number.isFinite(rawSkyW) ? rawSkyW : 0
      if (skyW !== lastSkyW) {
        lastSkyW = skyW
        gl.uniform1f(this.uSkyLight, skyW)
      }
      const emAlpha = assets.emissiveAlphaMode || 0.0
      if (emAlpha !== lastEmAlpha) {
        lastEmAlpha = emAlpha
        gl.uniform1f(this.uEmissiveAlpha, emAlpha)
      }
      const emBoost = assets.emissiveBoost || 1.15
      if (emBoost !== lastEmBoost) {
        lastEmBoost = emBoost
        gl.uniform1f(this.uEmissiveBoost, emBoost)
      }
      const texW = assets.texWidth || 64
      const texH = assets.texHeight || 64
      if (texW !== lastTexW || texH !== lastTexH) {
        lastTexW = texW
        lastTexH = texH
        gl.uniform2f(this.uTexSize, texW, texH)
      }
      const entSeed = ((m.uid || 1) % 256) * 0.37
      if (entSeed !== lastSeed) {
        lastSeed = entSeed
        gl.uniform1f(this.uEntitySeed, entSeed)
      }
      const eaVec = assets.emissiveAnimVec
      const ea0 = eaVec ? eaVec[0] : 0.0
      const ea1 = eaVec ? eaVec[1] : 0.0
      const ea2 = eaVec ? eaVec[2] : 0.0
      const ea3 = eaVec ? eaVec[3] : 0.0
      if (ea0 !== lastEa0 || ea1 !== lastEa1 || ea2 !== lastEa2 || ea3 !== lastEa3) {
        lastEa0 = ea0; lastEa1 = ea1; lastEa2 = ea2; lastEa3 = ea3
        gl.uniform4f(this.uEmissiveAnim, ea0, ea1, ea2, ea3)
      }
      if (staticIntensity !== lastStatic) {
        lastStatic = staticIntensity
        gl.uniform1f(this.uStaticIntensity, staticIntensity)
      }

      const isCorpseSkin = m.id === 'corpse'
      if (isCorpseSkin) {
        gl.uniform1f(this.uAlphaMode, 0.0)
      }
      for (let b = 0; b < assets.boneBuffers.length; b++) {
        const bb = assets.boneBuffers[b]
        if (!bb || bb.indexCount <= 0) continue
        if (activeHiddenBones && activeHiddenBones.has(bb.bone.name)) continue
        if (staticIntensity > 0.35) {
          const gAmt = Math.min(1.0, (staticIntensity - 0.35) / 1.1)
          const amp = bb.glitchAmpBase * gAmt
          const qT = Math.floor(animClock * 26.0 + (m.uid || 1) * 7.0)
          const jx = (Math.sin(qT * 17.3 + b * 23.1) * 43758.5453) % 1
          const jy = (Math.sin(qT * 31.7 + b * 11.9) * 43758.5453) % 1
          const jz = (Math.sin(qT * 43.1 + b * 37.3) * 43758.5453) % 1
          const wm = this._glitchBoneMatrix
          mat4.copy(wm, bb.bone.worldMatrix)
          wm[12] += jx * amp
          wm[13] += jy * amp * 0.6
          wm[14] += jz * amp
          gl.uniformMatrix4fv(this.uModel, false, wm)
        } else {
          gl.uniformMatrix4fv(this.uModel, false, bb.bone.worldMatrix)
        }
        if (vaoExt && bb.vao) {
          vaoExt.bindVertexArrayOES(bb.vao)
        } else {
          gl.bindBuffer(gl.ARRAY_BUFFER, bb.vbo)
          gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
          gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
          gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bb.ebo)
        }
        gl.drawElements(gl.TRIANGLES, bb.indexCount, bb.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)
      }
      if (isCorpseSkin) {
        gl.uniform1f(this.uAlphaMode, 1.0)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        gl.depthMask(false)
        for (let b = 0; b < assets.boneBuffers.length; b++) {
          const bb = assets.boneBuffers[b]
          if (!bb || bb.indexCount <= 0) continue
          gl.uniformMatrix4fv(this.uModel, false, bb.bone.worldMatrix)
          if (vaoExt && bb.vao) {
            vaoExt.bindVertexArrayOES(bb.vao)
          } else {
            gl.bindBuffer(gl.ARRAY_BUFFER, bb.vbo)
            gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
            gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
            gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bb.ebo)
          }
          gl.drawElements(gl.TRIANGLES, bb.indexCount, bb.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)
        }
        gl.depthMask(true)
        gl.disable(gl.BLEND)
        gl.uniform1f(this.uAlphaMode, -1.0)
      }

      if (npcWeaponMesh) {
        if (npcWeaponTex !== boundTex) {
          boundTex = npcWeaponTex
          gl.bindTexture(gl.TEXTURE_2D, npcWeaponTex)
        }
        if (lastEmAlpha !== 0.0) {
          lastEmAlpha = 0.0
          gl.uniform1f(this.uEmissiveAlpha, 0.0)
        }
        if (lastEa0 !== 0.0 || lastEa1 !== 0.0 || lastEa2 !== 0.0 || lastEa3 !== 0.0) {
          lastEa0 = 0.0; lastEa1 = 0.0; lastEa2 = 0.0; lastEa3 = 0.0
          gl.uniform4f(this.uEmissiveAnim, 0.0, 0.0, 0.0, 0.0)
        }
        if (lastStatic !== 0.0) {
          lastStatic = 0.0
          gl.uniform1f(this.uStaticIntensity, 0.0)
        }
        gl.uniformMatrix4fv(this.uModel, false, this.itemMatrix)
        if (vaoExt && npcWeaponMesh.vao) {
          vaoExt.bindVertexArrayOES(npcWeaponMesh.vao)
        } else {
          gl.bindBuffer(gl.ARRAY_BUFFER, npcWeaponMesh.vbo)
          gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
          gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
          gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, npcWeaponMesh.ebo)
        }
        gl.drawElements(gl.TRIANGLES, npcWeaponMesh.indexCount, npcWeaponMesh.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)
      }

      if (partyHatMesh) {
        if (partyHatMesh.texture !== boundTex) {
          boundTex = partyHatMesh.texture
          gl.bindTexture(gl.TEXTURE_2D, partyHatMesh.texture)
        }
        if (lastEmAlpha !== 0.0) {
          lastEmAlpha = 0.0
          gl.uniform1f(this.uEmissiveAlpha, 0.0)
        }
        if (lastEa0 !== 0.0 || lastEa1 !== 0.0 || lastEa2 !== 0.0 || lastEa3 !== 0.0) {
          lastEa0 = 0.0; lastEa1 = 0.0; lastEa2 = 0.0; lastEa3 = 0.0
          gl.uniform4f(this.uEmissiveAnim, 0.0, 0.0, 0.0, 0.0)
        }
        if (lastStatic !== 0.0) {
          lastStatic = 0.0
          gl.uniform1f(this.uStaticIntensity, 0.0)
        }
        if (cullEnabled) {
          cullEnabled = false
          gl.disable(gl.CULL_FACE)
        }
        gl.uniformMatrix4fv(this.uModel, false, this._partyHatMatrix)
        if (vaoExt && partyHatMesh.vao) {
          vaoExt.bindVertexArrayOES(partyHatMesh.vao)
        } else {
          gl.bindBuffer(gl.ARRAY_BUFFER, partyHatMesh.vbo)
          gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
          gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
          gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, partyHatMesh.ebo)
        }
        gl.drawElements(gl.TRIANGLES, partyHatMesh.indexCount, partyHatMesh.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)
      }
    }

    visMobs.length = 0
    if (vaoExt) vaoExt.bindVertexArrayOES(null)
    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
    if (!cullEnabled) gl.enable(gl.CULL_FACE)
  }

  serializeMob(m) {
    if (!m || m.isDying) return null
    return {
      uid: m.uid,
      ...(m.persistentUuid ? { persistentUuid: m.persistentUuid } : {}),
      id: m.id,
      hp: m.hp,
      yaw: Number(m.yaw.toFixed(3)),
      headYaw: Number((Number.isFinite(m.headYaw) ? m.headYaw : m.yaw).toFixed(3)),
      provokedTimer: m.provokedTimer > 0 ? Number(m.provokedTimer.toFixed(2)) : 0,
      ...(m.variant > 0 ? { variant: m.variant } : {}),
      ...(m.preventDespawn ? { preventDespawn: true } : {}),
      ...(m.isBaby ? { isBaby: true, age: Number(m.age.toFixed(2)) } : {}),
      ...(m.id === 'npc' ? {
        ...(m.prologueRole ? { prologueRole: m.prologueRole } : {}),
        breedCooldown: Number(m.breedCooldown.toFixed(2)),
        giftCooldown: Number(m.giftCooldown.toFixed(2)),
        permaHostile: Boolean(m.permaHostile),
        retaliateTimer: Number(m.retaliateTimer.toFixed(2)),
        ...(m.isRetreating ? { isRetreating: true } : {}),
        home: m.home ? m.home.map((n) => Number(n.toFixed(3))) : null,
        ...(m.npcLike > 0 ? { npcLike: Math.round(m.npcLike) } : {}),
        ...(Array.isArray(m.npcTrades) && m.npcTrades.length > 0 ? { npcTrades: m.npcTrades } : {}),
        ...(m.isFollower ? {
          isFollower: true,
          followerMode: m.followerMode || 'follow',
          homeDimension: m.homeDimension || 'main',
          ...(Array.isArray(m.stayPos) ? { stayPos: m.stayPos.map((n) => Number(n.toFixed(3))) } : {}),
        } : {}),
        ...(Array.isArray(m.followerBag) && m.followerBag.some(Boolean) ? {
          followerBag: m.followerBag.map((s) => this._serializeStackEntry(s)),
        } : {}),
        ...(m.equippedWeapon ? {
          equippedWeapon: this._serializeStackEntry(m.equippedWeapon),
          gunAmmo: m.gunAmmo ?? 0,
          gunReloadTimer: Number((m.gunReloadTimer ?? 0).toFixed(2)),
        } : {}),
      } : {}),
      ...(m.id === 'mailman' ? {
        deliveryItems: m.deliveryItems || null,
        deliveryDone: Boolean(m.deliveryDone),
        targetPlayerId: m.targetPlayerId || 'host',
        leaveTimer: Number((m.leaveTimer ?? 10).toFixed(2)),
        deliveryElapsed: Number((m.deliveryElapsed ?? 0).toFixed(2)),
        deliveryRelocates: m.deliveryRelocates ?? 0,
      } : {}),
      ...(m.id === 'faceling' ? {
        facelingState: m.facelingState || 'idle',
        engagedPlayer: Boolean(m.engagedPlayer),
        stareTimer: Number((m.stareTimer ?? 0).toFixed(2)),
        stareThreshold: Number((m.stareThreshold ?? 2.8).toFixed(2)),
        walkAwayTimer: Number((m.walkAwayTimer ?? 0).toFixed(2)),
        followCooldown: Number((m.followCooldown ?? 0).toFixed(2)),
        arcadeCooldown: Number((m.arcadeCooldown ?? 0).toFixed(2)),
        ...(m.arcadeTarget ? { arcadeTarget: m.arcadeTarget } : {}),
      } : {}),
      ...(m.id === 'partygoer' ? {
        hasPartyHat: Boolean(m.hasPartyHat),
        partyState: m.partyState || 'idle',
        ...(m.partyTarget ? { partyTarget: m.partyTarget } : {}),
        ...(m.carryingBalloonUid > 0 ? { carryingBalloonUid: m.carryingBalloonUid } : {}),
      } : {}),
      ...(m.id === 'balloon' && m.carriedByUid > 0 ? { carriedByUid: m.carriedByUid } : {}),
      ...(m.ownerId ? { ownerId: m.ownerId } : {}),
      ...(m.ownerName ? { ownerName: m.ownerName } : {}),
      ...(m.skinKey ? { skinKey: m.skinKey } : {}),
      storedItems: m.storedItems
        ? m.storedItems
            .map((s) => this._serializeStackEntry(s))
            .filter(Boolean)
        : null,
      ...(m.id === 'hollow_maw' ? {
        mawAwakened: Boolean(m.mawAwakened),
        ...(m.mawAreaKey ? { mawAreaKey: m.mawAreaKey } : {}),
      } : {}),
      ...(m.id === 'journal' ? { noteId: m.noteId ?? 0 } : {}),
      ...(m.def.canClimb ? {
        climbAttached: Boolean(m.climbAttached),
        climbNormal: m.spiderPhase === 'face_grab'
          ? m.climbNormal.map((n) => Number(n.toFixed(3)))
          : m.climbNormal.map((n) => Math.round(n)),
        climbForward: m.climbForward.map((n) => Number(n.toFixed(3))),
      } : {}),
      position: m.position.map((n) => Number(n.toFixed(3))),
    }
  }

  serialize() {
    return this.mobs.map((m) => this.serializeMob(m)).filter(Boolean)
  }

  serializeNet() {
    return this.mobs.map((m) => {
      const out = {
        uid: m.uid,
        id: m.id,
        hp: Number(m.hp.toFixed(1)),
        p: [Number(m.position[0].toFixed(3)), Number(m.position[1].toFixed(3)), Number(m.position[2].toFixed(3))],
        v: [Number(m.velocity[0].toFixed(2)), Number(m.velocity[1].toFixed(2)), Number(m.velocity[2].toFixed(2))],
        y: Number(m.yaw.toFixed(3)),
        ry: Number((Number.isFinite(m.renderY) ? m.renderY : m.position[1]).toFixed(3)),
        f:
          (m.isAggro ? 1 : 0) |
          (m.isFrozen ? 2 : 0) |
          (m.isStalking ? 4 : 0) |
          (m.onGround ? 8 : 0) |
          (m.isBaby ? 16 : 0) |
          (m.isRetreating ? 32 : 0) |
          (m.climbAttached ? 64 : 0) |
          (m.isLungePrep ? 128 : 0) |
          (m.isDying ? 256 : 0) |
          (m.isCuddlingBed ? 512 : 0) |
          (m.inWater ? 1024 : 0) |
          (m.spiderPhase === 'lunge' && m.lungeAirTimer > 0 ? 2048 : 0) |
          (m.spiderPhase === 'face_grab' ? 4096 : 0) |
          (m.flashlightFrozen ? 8192 : 0),
      }
      if (Number.isFinite(m.headYaw) && Math.abs(normalizeAngle(m.headYaw - m.yaw)) > 0.004) {
        out.hy = Number(m.headYaw.toFixed(3))
      }
      if (m.variant > 0) out.vr = m.variant
      if (m.hurtTimer > 0.01) out.ht = Number(m.hurtTimer.toFixed(2))
      if (m.staticBurstTimer > 0.01) out.st = Number(m.staticBurstTimer.toFixed(2))
      if (m.flashlightBeamTime > 0.01) out.fb = Number(m.flashlightBeamTime.toFixed(2))
      if ((m.id === 'stalker' || m.def?.senseMode === 'stalk_ambush') && Math.abs(m.stalkPeekTilt || 0) > 1) {
        out.sp = Math.round(m.stalkPeekTilt)
      }
      if (m.spiderPhase === 'face_grab' && m.faceGrabTargetId) out.fgt = m.faceGrabTargetId
      if (m.faceGrabHitAnimTimer > 0.01) out.fgh = Number(m.faceGrabHitAnimTimer.toFixed(2))
      if (m.isDying) {
        out.dy = Number((m.deathTimer || 0).toFixed(2))
        out.dd = Number((m.deathDuration || 0.78).toFixed(2))
        if (m.ragdoll) {
          out.rs = m.ragdoll.seed
          out.rc = encodeDamageCause(m.ragdoll.cause)
          out.ri = [
            Number(m.ragdoll.launchVel[0].toFixed(2)),
            Number(m.ragdoll.launchVel[1].toFixed(2)),
            Number(m.ragdoll.launchVel[2].toFixed(2)),
          ]
        }
      }
      if (m.attackAnimTimer > 0.01) {
        out.at = Number(m.attackAnimTimer.toFixed(2))
        out.ad = Number((m.attackAnimDuration || 0.35).toFixed(2))
      }
      if (m.id === 'npc') {
        if (m.prologueRole) out.pr = m.prologueRole
        const wid = m.equippedWeapon?.item?.id || m.equippedWeapon?.id || null
        if (wid) out.wp = wid
        if (m.gunReloadTimer > 0.01) out.gr = 1
        if (m.gunShootAnimTimer > 0.01) out.gs = Number(m.gunShootAnimTimer.toFixed(2))
        if (Math.abs(m.aimPitch || 0) > 0.4) out.ap = Number(m.aimPitch.toFixed(1))
      }
      if (m.id === 'faceling' && m.facelingState !== 'idle') out.fs = m.facelingState
      if (m.id === 'partygoer') {
        if (m.hasPartyHat) out.ph = 1
        if (m.partyState && m.partyState !== 'idle') out.ps = m.partyState
        if (m.carryingBalloonUid > 0) out.cb = m.carryingBalloonUid
      }
      if (m.id === 'balloon' && m.carriedByUid > 0) out.cby = m.carriedByUid
      if (m.id === 'corpse') {
        if (m.ownerId) out.oid = m.ownerId
        if (m.ownerName) out.onm = m.ownerName
        if (m.skinKey) out.sk = m.skinKey
      }
      if (m.id === 'journal') {
        out.nid = m.noteId ?? 0
      }
      if (m.def.canClimb) {
        out.cn = m.spiderPhase === 'face_grab'
          ? [
              Number(m.climbNormal[0].toFixed(3)),
              Number(m.climbNormal[1].toFixed(3)),
              Number(m.climbNormal[2].toFixed(3)),
            ]
          : [Math.round(m.climbNormal[0]), Math.round(m.climbNormal[1]), Math.round(m.climbNormal[2])]
        out.cf = [
          Number(m.climbForward[0].toFixed(3)),
          Number(m.climbForward[1].toFixed(3)),
          Number(m.climbForward[2].toFixed(3)),
        ]
      }
      return out
    })
  }

  deserializeSingle(entry, posOverride = null) {
    if (!entry?.id || !Array.isArray(entry.position)) return null
    const resolvedId = entry.id === 'eyes' ? 'angel' : entry.id
    const restoredItems = Array.isArray(entry.storedItems)
      ? entry.storedItems
          .map((s) => this._cloneItemStackEntry(s))
          .filter(Boolean)
      : null
    const spawnPos = Array.isArray(posOverride) && posOverride.length === 3 ? posOverride : entry.position
    return this.spawnMob(resolvedId, spawnPos[0], spawnPos[1], spawnPos[2], entry.hp, {
      uid: entry.uid,
      persistentUuid: typeof entry.persistentUuid === 'string' ? entry.persistentUuid : null,
      yaw: entry.yaw,
      headYaw: typeof entry.headYaw === 'number' ? entry.headYaw : entry.yaw,
      variant: typeof entry.variant === 'number' ? entry.variant : 0,
      preventDespawn: Boolean(entry.preventDespawn),
      prologueRole: typeof entry.prologueRole === 'string' && entry.prologueRole.length > 0 ? entry.prologueRole : null,
      provokedTimer: entry.provokedTimer ?? 0,
      ownerId: entry.ownerId || null,
      ownerName: typeof entry.ownerName === 'string' ? entry.ownerName : null,
      skinKey: typeof entry.skinKey === 'string' ? entry.skinKey : null,
      storedItems: restoredItems,
      isBaby: Boolean(entry.isBaby),
      age: entry.age,
      breedCooldown: entry.breedCooldown,
      giftCooldown: entry.giftCooldown,
      permaHostile: Boolean(entry.permaHostile),
      retaliateTimer: entry.retaliateTimer,
      isRetreating: Boolean(entry.isRetreating),
      home: entry.home,
      npcLike: entry.npcLike,
      npcTrades: entry.npcTrades,
      isFollower: Boolean(entry.isFollower),
      followerMode: entry.followerMode,
      homeDimension: entry.homeDimension,
      stayPos: entry.stayPos,
      followerBag: entry.followerBag,
      equippedWeapon: entry.equippedWeapon,
      gunAmmo: entry.gunAmmo,
      gunReloadTimer: entry.gunReloadTimer,
      deliveryItems: Array.isArray(entry.deliveryItems) ? entry.deliveryItems : null,
      deliveryDone: Boolean(entry.deliveryDone),
      targetPlayerId: entry.targetPlayerId,
      leaveTimer: entry.leaveTimer,
      deliveryElapsed: entry.deliveryElapsed,
      deliveryRelocates: entry.deliveryRelocates,
      facelingState: entry.facelingState,
      engagedPlayer: Boolean(entry.engagedPlayer),
      stareTimer: entry.stareTimer,
      stareThreshold: entry.stareThreshold,
      walkAwayTimer: entry.walkAwayTimer,
      followCooldown: entry.followCooldown,
      arcadeTarget: entry.arcadeTarget || null,
      arcadeCooldown: entry.arcadeCooldown,
      hasPartyHat: typeof entry.hasPartyHat === 'boolean' ? entry.hasPartyHat : undefined,
      partyState: entry.partyState,
      partyTarget: entry.partyTarget || null,
      carryingBalloonUid: entry.carryingBalloonUid,
      carriedByUid: entry.carriedByUid,
      mawAreaKey: entry.mawAreaKey || null,
      mawAwakened: Boolean(entry.mawAwakened),
      noteId: typeof entry.noteId === 'number' ? entry.noteId : 0,
      climbAttached: entry.climbAttached,
      climbNormal: entry.climbNormal,
      climbForward: entry.climbForward,
    })
  }

  deserialize(list) {
    this.clear()
    if (!Array.isArray(list)) return
    for (const entry of list) {
      this.deserializeSingle(entry)
    }
  }


  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(MobManagerClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
