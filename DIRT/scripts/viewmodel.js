import { mat4 } from 'gl-matrix'
import { Registry } from './registry.js'
import { buildItemMeshData } from './entities.js'
import { createProgram, createIndexedMesh } from './gl_utils.js'
import { JournalBookTextureCache } from './journal_book.js'
import {
  parseBlockbenchModel,
  parseBlockbenchAnimations,
  evaluateRigPose,
  loadModelFileOrDefault,
  loadAnimationFileOrDefault,
  buildCubeGeometry,
  applyHeldItemTransform,
  extractVelumGeometry,
} from './blockbench.js'

const VM_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute float aShade;
  uniform mat4 uProjection;
  uniform mat4 uModel;
  varying vec2 vUV;
  varying float vShade;
  void main() {
    gl_Position = uProjection * uModel * vec4(aPosition, 1.0);
    vUV = aUV;
    vShade = aShade;
  }
`

const VM_FS = `
  precision mediump float;
  uniform sampler2D uAtlas;
  uniform float uPosterize;
  uniform float uAlphaMode;
  varying vec2 vUV;
  varying float vShade;
  void main() {
    vec4 tex = texture2D(uAtlas, vUV);
    if (uAlphaMode > 0.5) {
      if (tex.a < 0.02 || tex.a >= 0.98) discard;
    } else if (uAlphaMode > -0.5) {
      if (tex.a < 0.98) discard;
    } else {
      if (tex.a < 0.1) discard;
    }
    vec3 litColor = tex.rgb * abs(vShade);
    if (uPosterize > 0.5) {
      litColor = floor(litColor * 32.0 + 0.5) / 32.0;
    }
    gl_FragColor = vec4(litColor, tex.a);
  }
`

export class ViewModelRenderer {
  constructor(gl, atlas, skinManager = null) {
    this.gl = gl
    this.atlas = atlas
    this.skinManager = skinManager
    this.skinId = 'default'
    this.skinModel = 'classic'
    this.program = createProgram(gl, VM_VS, VM_FS)
    this.aPos = gl.getAttribLocation(this.program, 'aPosition')
    this.aUV = gl.getAttribLocation(this.program, 'aUV')
    this.aShade = gl.getAttribLocation(this.program, 'aShade')
    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uModel = gl.getUniformLocation(this.program, 'uModel')
    this.uAtlas = gl.getUniformLocation(this.program, 'uAtlas')
    this.uPosterize = gl.getUniformLocation(this.program, 'uPosterize')
    this.uAlphaMode = gl.getUniformLocation(this.program, 'uAlphaMode')

    this.projection = mat4.create()
    this.rootTransform = mat4.create()
    this.leftRootTransform = mat4.create()
    this.itemTransform = mat4.create()

    const rawGeo = loadModelFileOrDefault('player_hand.geo.json')
    const rawFemaleGeo = loadModelFileOrDefault('player_hand_female.geo.json', rawGeo)
    const rawAnim = loadAnimationFileOrDefault('player_hand.animation.json')
    const fullSkinUV = { u0: 0, v0: 0, u1: 1, v1: 1 }
    const classicRig = parseBlockbenchModel(rawGeo, fullSkinUV, { bedrock: false })
    const femaleRig = rawFemaleGeo === rawGeo
      ? classicRig
      : parseBlockbenchModel(rawFemaleGeo, fullSkinUV, { bedrock: false })
    this.animations = parseBlockbenchAnimations(rawAnim)

    const uploadRigBuffers = (rig) => {
      for (const bone of rig.boneList) {
        if (bone.indices.length === 0) continue
        const { vbo, ebo } = createIndexedMesh(gl, bone.vertices, bone.indices)
        bone.vbo = vbo
        bone.ebo = ebo
      }
      return rig
    }
    this.rigs = {
      classic: uploadRigBuffers(classicRig),
      female: femaleRig === classicRig ? classicRig : uploadRigBuffers(femaleRig),
    }
    this.rig = this.rigs.classic

    const rawOpenBookGeo = loadModelFileOrDefault('journal_open.geo.json', null)
    this.openBookRig = rawOpenBookGeo
      ? uploadRigBuffers(parseBlockbenchModel(rawOpenBookGeo, fullSkinUV, { bedrock: false }))
      : null
    this.journalBookCache = new JournalBookTextureCache(gl, atlas)
    this.bookTransform = mat4.create()
    this.bookTime = 0
    this._bookLayers = [{ anim: null, time: 0 }]

    this.itemMeshCache = new Map()
    this.armorArmCache = new Map()
    this.currentItem = null
    this.currentItemActive = false
    this.displayedItem = null
    this.displayedItemActive = false
    this.pendingItem = null
    this.pendingItemActive = false
    this.lastSlotKey = null
    this.lastSlotIndex = null

    this.swinging = false
    this.swingTime = 0
    this.swingAnimName = 'animation.hand.swing'
    this.shooting = false
    this.shootTime = 0
    this.reloading = false
    this.reloadTime = 0
    this.reloadDuration = 1.35
    this._pendingReload = false
    this.idleTime = 0
    this.walkBobTime = 0
    this.bobStrength = 0
    this.swapActive = false
    this.swapTime = 0
    this.swapDuration = 0.34
    this.swapHandoff = 0.30
    this.swapDir = 1
    this.swapDip = 0
    this.swapSwayX = 0
    this.swapBackZ = 0
    this.swapPitch = 0
    this.swapYaw = 0
    this.swapRoll = 0
    this.swapScale = 1
    this.slideDip = 0

    // Secondary motion: camera look inertia & vertical movement cushion
    this._hasPrevLook = false
    this._prevCamYaw = 0
    this._prevCamPitch = 0
    this.lookSwayX = 0
    this.lookSwayY = 0
    this.lookSwayRoll = 0
    this.airYOffset = 0
    this.airPitch = 0
    this.landImpulse = 0
    this.landTime = 0
    this._wasOnGround = true
    this.inWater = false
    this.isSwimming = false
    this.isFloating = false
    this.waterBlend = 0
    this.swimTime = 0
    this.swimBlend = 0
    this.floatTime = 0
    this.floatBlend = 0
    this.isClimbing = false
    this.climbTime = 0
    this.climbBlend = 0
    this.isMantling = false
    this.mantleProgress = 0
    this.mantleBlend = 0
    this.isFlying = false
    this.flyTime = 0
    this.flyBlend = 0
    this.consuming = false
    this.consumeKind = null
    this.consumeTime = 0
    this.consumeBlend = 0

    this._animLayers = []
    this._idleLayer = { anim: null, time: 0 }
    this._floatLayer = { anim: null, time: 0, weight: 0 }
    this._swimLayer = { anim: null, time: 0, weight: 0 }
    this._climbLayer = { anim: null, time: 0, weight: 0 }
    this._mantleLayer = { anim: null, time: 0, weight: 0 }
    this._flyLayer = { anim: null, time: 0, weight: 0 }
    this._swingLayer = { anim: null, time: 0 }
    this._reloadLayer = { anim: null, time: 0 }
    this._shootLayer = { anim: null, time: 0 }
    this._consumeLayer = { anim: null, time: 0, weight: 0 }
    this._posScratch = [0, 0, 0]
    this._scaleScratch = [1, 1, 1]
    this.isFirstPersonActive = true
  }

  setFirstPersonActive(active) {
    const next = Boolean(active)
    if (next === this.isFirstPersonActive) return
    this.isFirstPersonActive = next
    this.swinging = false
    this.swingTime = 0
    this.shooting = false
    this.shootTime = 0
    this.swapActive = false
    this.swapTime = 0
    this.swapDip = 0
    this.swapSwayX = 0
    this.swapBackZ = 0
    this.swapPitch = 0
    this.swapYaw = 0
    this.swapRoll = 0
    this.swapScale = 1
    this._hasPrevLook = false
    this.lookSwayX = 0
    this.lookSwayY = 0
    this.lookSwayRoll = 0
    this.landImpulse = 0
    this.landTime = 0
    this.bobStrength = 0
    this.isClimbing = false
    this.climbBlend = 0
    this.climbTime = 0
    this.isMantling = false
    this.mantleBlend = 0
    this.mantleProgress = 0
    this.isFlying = false
    this.flyBlend = 0
    this.flyTime = 0
    this._pendingReload = false
    if (!next) {
      this.reloading = false
      this.reloadTime = 0
      this.consuming = false
      this.consumeTime = 0
      this.consumeBlend = 0
      this.lastSlotKey = null
    } else {
      this.lastSlotKey = null
      this.displayedItem = this.currentItem
      this.displayedItemActive = this.currentItemActive
      this.pendingItem = this.currentItem
      this.pendingItemActive = this.currentItemActive
    }
  }

  _commitSwapOnAction() {
    if (!this.swapActive) return
    this.currentItem = this.pendingItem
    this.currentItemActive = this.pendingItemActive
    this.displayedItem = this.pendingItem
    this.displayedItemActive = this.pendingItemActive
    const minDone = this.swapDuration * 0.72
    if (this.swapTime < minDone) this.swapTime = minDone
  }

  triggerSwing(animName = 'animation.hand.swing', options = null) {
    if (!this.isFirstPersonActive) return false
    const nextAnim = typeof animName === 'string' && animName ? animName : 'animation.hand.swing'
    const force = Boolean(options?.force)
    const minRestartFrac = Number.isFinite(options?.minRestartFrac) ? options.minRestartFrac : 0.68
    if (this.swinging && !force) {
      const curAnim = this.animations.get(this.swingAnimName) || this.animations.get('animation.hand.swing')
      const curLen = curAnim?.length || 0.26
      if (this.swingTime < curLen * minRestartFrac) {
        return false
      }
    }
    this._commitSwapOnAction()
    this.swingAnimName = nextAnim
    this.swinging = true
    this.swingTime = 0
    return true
  }

  triggerShoot() {
    if (!this.isFirstPersonActive) return
    this._commitSwapOnAction()
    this.shooting = true
    this.shootTime = 0
  }

  triggerReload(duration = 1.35) {
    if (!this.isFirstPersonActive) return
    this._commitSwapOnAction()
    this.reloading = true
    this.reloadTime = 0
    this.reloadDuration = Math.max(0.1, Number(duration) || 1.35)
    this._pendingReload = true
  }

  cancelReload() {
    this.reloading = false
    this.reloadTime = 0
    this._pendingReload = false
  }

  cancelConsume() {
    this.consuming = false
    this.consumeTime = 0
  }

  getOrBuildItemMesh(item, active = false) {
    if (!item) return null
    const cacheKey = item.model ? `${item.id}_${active ? 1 : 0}` : item.id
    if (this.itemMeshCache.has(cacheKey)) return this.itemMeshCache.get(cacheKey)

    const isTool = item.category === 'tool'
    const data = buildItemMeshData(item, this.atlas, isTool ? 0.58 : 0.42, 0.34, { emissiveOn: active })
    const { vbo, ebo } = createIndexedMesh(this.gl, data.vertices, data.indices)

    const entry = {
      vbo,
      ebo,
      indexCount: data.indices.length,
      isBlock: data.isBlock,
      isModel3D: Boolean(data.isModel3D),
      entityTexture: data.entityTexture || null,
      isTool,
    }
    this.itemMeshCache.set(cacheKey, entry)
    return entry
  }

  getOrBuildArmorArmMeshes(armorItemId, skinModel = 'classic') {
    if (!armorItemId) return null
    const item = Registry.getItem(armorItemId)
    if (!item || !item.armorTexture) return null
    const resolvedModel = skinModel === 'female' ? 'female' : 'classic'
    const modelFile = (resolvedModel === 'female' && item.armorFemaleModel)
      ? item.armorFemaleModel
      : item.armorModel
    if (!modelFile) return null

    const cacheKey = `${modelFile}:${resolvedModel}`
    let cached = this.armorArmCache.get(cacheKey)
    if (cached === undefined) {
      const rawGeo = loadModelFileOrDefault(modelFile, null)
      if (!rawGeo) {
        this.armorArmCache.set(cacheKey, null)
        return null
      }
      const geo = extractVelumGeometry(rawGeo)
      const bones = Array.isArray(geo?.bones) ? geo.bones : []
      const texW = Math.max(1, Number(geo?.description?.texture_width ?? geo?.texturewidth) || 64)
      const texH = Math.max(1, Number(geo?.description?.texture_height ?? geo?.textureheight) || 64)
      const armCenterAbs = resolvedModel === 'female' ? 5.25 : 6.0
      const fullUV = { u0: 0, v0: 0, u1: 1, v1: 1 }

      const buildArmBoneMesh = (boneName, centerX) => {
        const rawBone = bones.find((b) => b.name === boneName)
        if (!rawBone || !Array.isArray(rawBone.cubes) || rawBone.cubes.length === 0) return null
        const verts = []
        const indices = []
        let vOffset = 0
        for (const cube of rawBone.cubes) {
          const geom = buildCubeGeometry(cube, fullUV, texW, texH, 1 / 16, true, Boolean(rawBone.emissive))
          for (let i = 0; i < geom.vertices.length; i += 6) {
            verts.push(
              geom.vertices[i] - centerX,
              15 / 16 - geom.vertices[i + 1],
              -geom.vertices[i + 2],
              geom.vertices[i + 3],
              geom.vertices[i + 4],
              geom.vertices[i + 5]
            )
          }
          for (let i = 0; i < geom.indices.length; i++) {
            indices.push(geom.indices[i] + vOffset)
          }
          vOffset += geom.vertices.length / 6
        }
        if (indices.length === 0) return null
        const { vbo, ebo } = createIndexedMesh(this.gl, new Float32Array(verts), new Uint32Array(indices))
        return { vbo, ebo, indexCount: indices.length }
      }

      cached = {
        rightArm: buildArmBoneMesh('rightArm', armCenterAbs / 16),
        leftArm: buildArmBoneMesh('leftArm', -armCenterAbs / 16),
      }
      this.armorArmCache.set(cacheKey, cached)
    }

    if (!cached) return null
    const texture = this.atlas.loadEntityTexture(item.armorTexture)?.texture || null
    if (!texture) return null
    return {
      rightArm: cached.rightArm,
      leftArm: cached.leftArm,
      texture,
    }
  }

  update(dt, { selectedSlot, slotIndex = null, isMoving, onGround, isSprinting, isSliding = false, inWater = false, isSwimming = false, isFloating = false, isClimbing = false, isMantling = false, mantleProgress = 0, isFlying = false, climbSpeed = 0, reloadActive, reloadElapsed, reloadDuration, consumeKind = null, consumeElapsed = 0, yaw = null, pitch = null, velY = 0, isMining = false, miningAnimName = null, onMiningLoop = null, skinId = null, skinModel = null } = {}) {
    if (typeof skinId === 'string' && skinId) this.skinId = skinId
    if (skinModel === 'female' || skinModel === 'classic') this.skinModel = skinModel
    const item = selectedSlot?.item || null
    const isActive = Boolean(item?.maxCharge && selectedSlot?.active && (selectedSlot?.charge ?? 0) > 0)
    const slotKey = (slotIndex !== undefined && slotIndex !== null ? `${slotIndex}:` : '') + (item ? `${item.id}` : 'empty')

    if (this.lastSlotKey === null) {
      this.lastSlotKey = slotKey
      this.lastSlotIndex = slotIndex
      this.currentItem = item
      this.currentItemActive = isActive
      this.displayedItem = item
      this.displayedItemActive = isActive
      this.pendingItem = item
      this.pendingItemActive = isActive
    } else if (slotKey !== this.lastSlotKey) {
      let dir = 1
      if (
        typeof slotIndex === 'number' &&
        typeof this.lastSlotIndex === 'number' &&
        slotIndex !== this.lastSlotIndex
      ) {
        let delta = slotIndex - this.lastSlotIndex
        if (delta > 5) delta -= 10
        else if (delta < -5) delta += 10
        dir = delta >= 0 ? 1 : -1
      }
      this.lastSlotKey = slotKey
      this.lastSlotIndex = slotIndex
      this.swapDir = dir
      this.pendingItem = item
      this.pendingItemActive = isActive
      this.currentItem = item
      this.currentItemActive = isActive

      const pNow = this.swapActive && this.swapDuration > 0 ? this.swapTime / this.swapDuration : 1.0
      if (!this.swapActive) {
        this.swapActive = true
        // Empty hand raises directly from a soft dip; holding an item tucks it cleanly first
        this.swapTime = this.displayedItem ? 0.0 : this.swapDuration * 0.16
      } else if (pNow >= this.swapHandoff) {
        // Rapid mid-swap re-scroll: blend smoothly back into tuck without snapping
        const raiseU = (pNow - this.swapHandoff) / (1 - this.swapHandoff)
        this.swapTime = this.swapDuration * (this.swapHandoff * Math.max(0.25, 1.0 - raiseU * 0.7))
      }

      this.shooting = false
      this.shootTime = 0
      this.cancelConsume()
      this.consumeBlend = 0
      if (reloadActive !== true && !this._pendingReload) {
        this.cancelReload()
      }
    } else {
      this.currentItem = item
      this.currentItemActive = isActive
      if (this.swapActive) {
        this.pendingItem = item
        this.pendingItemActive = isActive
        if (this.swapTime / this.swapDuration >= this.swapHandoff) {
          this.displayedItem = item
          this.displayedItemActive = isActive
        }
      } else {
        this.displayedItem = item
        this.displayedItemActive = isActive
      }
    }
    this._pendingReload = false

    // Evaluate smooth two-phase Actions & Stuff style swap curve
    if (this.swapActive) {
      this.swapTime += dt
      const p = Math.min(1.0, this.swapTime / this.swapDuration)
      const hFrac = this.swapHandoff

      if (p < hFrac) {
        // Phase 1: silky eased tuck-away with natural wrist tilt
        const u = p / hFrac
        const easeOut = 1 - Math.pow(1 - u, 2.2)
        const dir = this.swapDir
        this.swapDip = easeOut * 0.255
        this.swapSwayX = -easeOut * 0.045 * dir
        this.swapBackZ = easeOut * 0.068
        this.swapPitch = -easeOut * 24.0
        this.swapYaw = -easeOut * 11.0 * dir
        this.swapRoll = easeOut * 15.0 * dir
        this.swapScale = 1.0 - easeOut * 0.10
      } else {
        // Swap rendered mesh cleanly at tucked apex
        this.displayedItem = this.pendingItem
        this.displayedItemActive = this.pendingItemActive

        // Phase 2: curved raise + damped spring overshoot settle
        const u = Math.min(1.0, (p - hFrac) / (1.0 - hFrac))
        const quintic = u * u * u * (u * (u * 6 - 15) + 10)
        const remain = 1.0 - quintic
        const bounce = Math.sin(u * Math.PI * 1.45) * Math.exp(-u * 4.4)
        const dir = this.swapDir

        this.swapDip = remain * 0.255 - bounce * 0.032
        this.swapSwayX = (remain * 0.055 + bounce * 0.012) * dir
        this.swapBackZ = remain * 0.068 - bounce * 0.022
        this.swapPitch = -remain * 22.0 + bounce * 7.5
        this.swapYaw = (remain * 12.0 - bounce * 3.5) * dir
        this.swapRoll = (-remain * 18.0 + bounce * 6.0) * dir
        this.swapScale = 0.88 + quintic * 0.12 + bounce * 0.035

        if (p >= 1.0) {
          this.swapActive = false
          this.swapDip = 0
          this.swapSwayX = 0
          this.swapBackZ = 0
          this.swapPitch = 0
          this.swapYaw = 0
          this.swapRoll = 0
          this.swapScale = 1
        }
      }
    }

    // Smooth camera-look sway inertia
    if (typeof yaw === 'number' && typeof pitch === 'number') {
      if (!this._hasPrevLook) {
        this._hasPrevLook = true
        this._prevCamYaw = yaw
        this._prevCamPitch = pitch
      } else {
        let dYaw = yaw - this._prevCamYaw
        while (dYaw > Math.PI) dYaw -= Math.PI * 2
        while (dYaw < -Math.PI) dYaw += Math.PI * 2
        const dPitch = pitch - this._prevCamPitch
        this._prevCamYaw = yaw
        this._prevCamPitch = pitch

        const clampedYaw = Math.max(-0.22, Math.min(0.22, dYaw))
        const clampedPitch = Math.max(-0.22, Math.min(0.22, dPitch))
        this.lookSwayX = Math.max(-0.045, Math.min(0.045, this.lookSwayX - clampedYaw * 0.14))
        this.lookSwayY = Math.max(-0.040, Math.min(0.040, this.lookSwayY - clampedPitch * 0.12))
        this.lookSwayRoll = Math.max(-6.5, Math.min(6.5, this.lookSwayRoll + clampedYaw * 24.0))
      }
    }
    const swayDecay = Math.exp(-13.5 * dt)
    this.lookSwayX *= swayDecay
    this.lookSwayY *= swayDecay
    this.lookSwayRoll *= swayDecay

    // Smooth airborne vertical velocity cushion & landing dip bounce
    if (!this._wasOnGround && onGround) {
      this.landImpulse = Math.min(1.0, Math.max(0.22, Math.abs(velY) * 0.09))
      this.landTime = 0
    }
    this._wasOnGround = Boolean(onGround)
    if (this.landImpulse > 0.001) {
      this.landTime += dt
      if (this.landTime >= 0.28) {
        this.landImpulse = 0
      }
    }
    const targetAirY = onGround ? 0 : Math.max(-0.036, Math.min(0.032, -velY * 0.0045))
    const targetAirPitch = onGround ? 0 : Math.max(-5.5, Math.min(5.5, -velY * 0.65))
    const airK = 1 - Math.exp(-12 * dt)
    this.airYOffset += (targetAirY - this.airYOffset) * airK
    this.airPitch += (targetAirPitch - this.airPitch) * airK

    this.slideDip += ((isSliding ? 1.0 : 0.0) - this.slideDip) * Math.min(1, 14 * dt)
    if (!isSliding && this.slideDip < 0.001) this.slideDip = 0

    this.inWater = Boolean(inWater)
    this.isMantling = Boolean(isMantling)
    this.isClimbing = Boolean(isClimbing) && !this.isMantling
    this.isSwimming = Boolean(isSwimming) && !this.isClimbing && !this.isMantling
    this.isFloating = Boolean(isFloating) && !this.isSwimming && !this.isClimbing && !this.isMantling
    this.isFlying = Boolean(isFlying) && !this.isClimbing && !this.inWater && !this.isMantling
    const isConsumeActive = consumeKind === 'eat' || consumeKind === 'drink'
    if (isConsumeActive) {
      this._commitSwapOnAction()
      this.consuming = true
      this.consumeKind = consumeKind
      this.consumeTime = Math.max(0, Number(consumeElapsed) || 0)
    } else {
      this.consuming = false
    }
    const consumeTarget = isConsumeActive ? 1.0 : 0.0
    const consumeRate = isConsumeActive ? 16.0 : 14.0
    this.consumeBlend += (consumeTarget - this.consumeBlend) * (1 - Math.exp(-consumeRate * dt))
    if (!isConsumeActive && this.consumeBlend < 0.008) {
      this.consumeBlend = 0
      this.consumeKind = null
      this.consumeTime = 0
    } else if (!isConsumeActive && this.consumeBlend >= 0.008) {
      this.consumeTime += dt
    }

    const targetClimb = this.isClimbing ? 1.0 : 0.0
    const climbRate = this.isClimbing ? 12.0 : 10.0
    this.climbBlend += (targetClimb - this.climbBlend) * (1 - Math.exp(-climbRate * dt))
    if (this.climbBlend < 0.008 && !this.isClimbing) {
      this.climbBlend = 0
      this.climbTime = 0
    } else if (this.isClimbing) {
      const climbVel = Number.isFinite(climbSpeed) ? climbSpeed : velY
      if (Math.abs(climbVel) > 0.12) {
        this.climbTime += climbVel * 0.34 * dt
      }
    }

    const targetMantle = this.isMantling ? 1.0 : 0.0
    const mantleRate = this.isMantling ? 16.0 : 8.5
    this.mantleBlend += (targetMantle - this.mantleBlend) * (1 - Math.exp(-mantleRate * dt))
    if (this.isMantling) {
      this.mantleProgress = Math.max(0, Math.min(1, Number(mantleProgress) || 0))
    } else if (this.mantleBlend < 0.008) {
      this.mantleBlend = 0
      this.mantleProgress = 0
    } else {
      this.mantleProgress = Math.min(1, this.mantleProgress + dt * 0.8)
    }

    const targetWater = this.inWater ? 1.0 : 0.0
    const waterRate = this.inWater ? 7.5 : 8.5
    this.waterBlend += (targetWater - this.waterBlend) * (1 - Math.exp(-waterRate * dt))
    if (this.waterBlend < 0.008 && !this.inWater) {
      this.waterBlend = 0
    }

    const actionSuppressWater = this.swinging || this.shooting || this.reloading || isConsumeActive || this.consumeBlend > 0.12 || this.isClimbing || this.isMantling

    let targetSwim = this.isSwimming ? 0.95 : 0.0
    if (actionSuppressWater) targetSwim *= 0.14
    const swimRate = this.isSwimming ? 7.5 : 8.5
    this.swimBlend += (targetSwim - this.swimBlend) * (1 - Math.exp(-swimRate * dt))
    if (this.swimBlend < 0.008 && !this.isSwimming) {
      this.swimBlend = 0
      this.swimTime = 0
    } else {
      const swimSpeedScale = isSprinting ? 1.32 : (isMoving ? 1.05 : 0.85)
      this.swimTime += dt * swimSpeedScale
    }

    let targetFloat = this.isFloating ? 0.90 : 0.0
    if (actionSuppressWater) targetFloat *= 0.18
    const floatRate = this.isFloating ? 6.5 : 8.0
    this.floatBlend += (targetFloat - this.floatBlend) * (1 - Math.exp(-floatRate * dt))
    if (this.floatBlend < 0.008 && !this.isFloating) {
      this.floatBlend = 0
      this.floatTime = 0
    } else {
      this.floatTime += dt
    }

    let targetFly = this.isFlying ? 0.92 : 0.0
    if (actionSuppressWater) targetFly *= 0.25
    const flyRate = this.isFlying ? 6.5 : 8.5
    this.flyBlend += (targetFly - this.flyBlend) * (1 - Math.exp(-flyRate * dt))
    if (this.flyBlend < 0.008 && !this.isFlying) {
      this.flyBlend = 0
      this.flyTime = 0
    } else {
      const flySpeedScale = isSprinting ? 1.25 : (isMoving ? 1.05 : 0.82)
      this.flyTime += dt * flySpeedScale
    }

    this.idleTime += dt
    const targetBob = isMoving && onGround && !isSliding && !this.isSwimming && !this.isFloating && !this.isClimbing && !this.isMantling && !this.isFlying
      ? (isConsumeActive ? 0.35 : (this.inWater ? 0.58 : (isSprinting ? 1.38 : 1.0)))
      : 0.0
    this.bobStrength += (targetBob - this.bobStrength) * Math.min(1, 11 * dt)
    if (this.bobStrength > 0.01) {
      this.walkBobTime += dt * (isConsumeActive ? 5.6 : (this.inWater ? 6.8 : (isSprinting ? 12.6 : 9.2)))
    }

    const activeMining = Boolean(isMining && !reloadActive && !isConsumeActive)
    const swingAnim = this.animations.get(this.swingAnimName) || this.animations.get('animation.hand.swing')
    if (this.swinging && swingAnim) {
      this.swingTime += dt
      if (this.swingTime >= swingAnim.length) {
        if (activeMining) {
          const loopLen = Math.max(0.05, swingAnim.length)
          this.swingTime %= loopLen
          if (typeof miningAnimName === 'string' && miningAnimName && miningAnimName !== this.swingAnimName) {
            this.swingAnimName = miningAnimName
          }
          if (typeof onMiningLoop === 'function') onMiningLoop()
        } else {
          this.swinging = false
          this.swingTime = 0
        }
      }
    } else if (this.swinging) {
      this.swinging = false
      this.swingTime = 0
    }
    if (activeMining && !this.swinging && this.isFirstPersonActive) {
      const startAnim = typeof miningAnimName === 'string' && miningAnimName
        ? miningAnimName
        : 'animation.hand.swing'
      this.triggerSwing(startAnim, { force: true })
    }

    const shootAnim = this.animations.get('animation.hand.pistol_shoot')
    if (this.shooting && shootAnim) {
      this.shootTime += dt
      if (this.shootTime >= shootAnim.length) {
        this.shooting = false
        this.shootTime = 0
      }
    } else if (this.shooting) {
      this.shooting = false
      this.shootTime = 0
    }

    if (typeof reloadActive === 'boolean') {
      if (reloadActive) {
        this.reloading = true
        this.reloadDuration = Math.max(0.1, Number(reloadDuration) || this.reloadDuration || 1.35)
        this.reloadTime = Math.max(0, Math.min(this.reloadDuration, Number(reloadElapsed) || 0))
      } else {
        this.cancelReload()
      }
    } else if (this.reloading) {
      this.reloadTime += dt
      if (this.reloadTime >= this.reloadDuration) {
        this.reloading = false
        this.reloadTime = 0
      }
    }
  }

  render(pixelWidth, pixelHeight, retroShader = true, skinId = null, skinModel = null, chestArmorId = null) {
    if (!pixelWidth || !pixelHeight) return
    if (typeof skinId === 'string' && skinId) this.skinId = skinId
    if (skinModel === 'female' || skinModel === 'classic') this.skinModel = skinModel
    const resolvedModel = skinModel === 'female' || skinModel === 'classic'
      ? skinModel
      : (this.skinManager?.getSkinModel?.(this.skinId || 'default') || this.skinModel || 'classic')
    const activeRig = this.rigs?.[resolvedModel] || this.rig
    const gl = this.gl

    mat4.perspective(this.projection, (65 * Math.PI) / 180, pixelWidth / pixelHeight, 0.05, 20.0)

    const DEG = Math.PI / 180
    const bobX = Math.cos(this.walkBobTime) * 0.018 * this.bobStrength
    const bobY = -Math.abs(Math.sin(this.walkBobTime)) * 0.020 * this.bobStrength + Math.sin(this.walkBobTime * 2.0) * 0.004 * this.bobStrength
    const bobRoll = Math.sin(this.walkBobTime) * 1.45 * this.bobStrength

    let landBounceY = 0
    let landBouncePitch = 0
    if (this.landImpulse > 0.001) {
      const lt = this.landTime / 0.28
      const wave = Math.sin(lt * Math.PI) * Math.exp(-lt * 2.6) * this.landImpulse
      landBounceY = -wave * 0.042
      landBouncePitch = -wave * 5.0
    }

    const dipY = -this.swapDip - this.slideDip * 0.045 + this.airYOffset + landBounceY
    const slideX = this.slideDip * 0.02
    const slideZ = this.slideDip * 0.025

    const pos = this._posScratch
    pos[0] = 0.42 + bobX + slideX + this.swapSwayX + this.lookSwayX
    pos[1] = -0.02 + bobY + dipY + this.lookSwayY
    pos[2] = -0.58 + slideZ + this.swapBackZ
    mat4.identity(this.rootTransform)
    mat4.translate(this.rootTransform, this.rootTransform, pos)
    mat4.rotateY(this.rootTransform, this.rootTransform, (-8 + this.swapYaw) * DEG)
    mat4.rotateX(this.rootTransform, this.rootTransform, (this.swapPitch + this.airPitch + landBouncePitch) * DEG)
    mat4.rotateZ(this.rootTransform, this.rootTransform, (7.5 * this.slideDip + this.swapRoll + this.lookSwayRoll + bobRoll) * DEG)

    let faceGrabVis = 0
    if (this.swinging && this.swingAnimName === 'animation.hand.face_grab_hit' && this.swingDuration > 0) {
      const sp = Math.max(0, Math.min(1, this.swingTime / this.swingDuration))
      if (sp < 0.18) faceGrabVis = sp / 0.18
      else if (sp > 0.72) faceGrabVis = Math.max(0, (1 - sp) / 0.28)
      else faceGrabVis = 1
    }
    const waterVis = Math.max(
      this.waterBlend,
      this.floatBlend / 0.90,
      this.swimBlend / 0.92,
      this.climbBlend,
      this.mantleBlend,
      faceGrabVis
    )
    const showLeftArm = waterVis > 0.02
    if (showLeftArm) {
      const clampedVis = Math.max(0, Math.min(1, waterVis))
      const entryDrop = (1 - clampedVis) * (1 - clampedVis)
      pos[0] = -0.42 - bobX + this.lookSwayX - entryDrop * 0.14
      pos[1] = -0.02 + bobY + this.airYOffset + landBounceY + this.lookSwayY - entryDrop * 0.40
      pos[2] = -0.58 + slideZ
      mat4.identity(this.leftRootTransform)
      mat4.translate(this.leftRootTransform, this.leftRootTransform, pos)
      mat4.rotateY(this.leftRootTransform, this.leftRootTransform, 8 * DEG)
      mat4.rotateX(this.leftRootTransform, this.leftRootTransform, (this.airPitch + landBouncePitch - entryDrop * 26) * DEG)
      mat4.rotateZ(this.leftRootTransform, this.leftRootTransform, (this.lookSwayRoll - bobRoll) * DEG)
    }

    const idleAnim = this.animations.get('animation.hand.idle')
    const floatAnim = this.animations.get('animation.hand.float')
    const swimAnim = this.animations.get('animation.hand.swim')
    const climbAnim = this.animations.get('animation.hand.climb')
    const mantleAnim = this.animations.get('animation.hand.mantle')
    const flyAnim = this.animations.get('animation.hand.fly')
    const swingAnim = this.animations.get(this.swingAnimName) || this.animations.get('animation.hand.swing')
    const shootAnim = this.animations.get('animation.hand.pistol_shoot')
    const reloadAnim = this.animations.get('animation.hand.pistol_reload')
    const layers = this._animLayers
    layers.length = 0

    if (idleAnim) {
      this._idleLayer.anim = idleAnim
      this._idleLayer.time = idleAnim.length > 0 ? this.idleTime % idleAnim.length : 0
      layers.push(this._idleLayer)
    }
    if (this.floatBlend > 0.008 && floatAnim) {
      this._floatLayer.anim = floatAnim
      this._floatLayer.time = floatAnim.length > 0 ? this.floatTime % floatAnim.length : 0
      this._floatLayer.weight = this.floatBlend
      layers.push(this._floatLayer)
    }
    if (this.swimBlend > 0.008 && swimAnim) {
      this._swimLayer.anim = swimAnim
      this._swimLayer.time = swimAnim.length > 0 ? this.swimTime % swimAnim.length : 0
      this._swimLayer.weight = this.swimBlend
      layers.push(this._swimLayer)
    }
    if (this.climbBlend > 0.008 && climbAnim) {
      const climbLen = climbAnim.length > 0 ? climbAnim.length : 1.0
      this._climbLayer.anim = climbAnim
      this._climbLayer.time = ((this.climbTime % climbLen) + climbLen) % climbLen
      this._climbLayer.weight = this.climbBlend
      layers.push(this._climbLayer)
    }
    if (this.mantleBlend > 0.008 && mantleAnim) {
      const mLen = mantleAnim.length > 0 ? mantleAnim.length : 1.0
      this._mantleLayer.anim = mantleAnim
      this._mantleLayer.time = Math.min(Math.max(0, mLen - 0.001), Math.max(0, this.mantleProgress * mLen))
      this._mantleLayer.weight = this.mantleBlend
      layers.push(this._mantleLayer)
    }
    if (this.flyBlend > 0.008 && flyAnim) {
      this._flyLayer.anim = flyAnim
      this._flyLayer.time = flyAnim.length > 0 ? this.flyTime % flyAnim.length : 0
      this._flyLayer.weight = this.flyBlend
      layers.push(this._flyLayer)
    }
    if (this.swinging && swingAnim) {
      this._swingLayer.anim = swingAnim
      this._swingLayer.time = this.swingTime
      layers.push(this._swingLayer)
    }
    if (this.reloading && reloadAnim) {
      this._reloadLayer.anim = reloadAnim
      this._reloadLayer.time = this.reloadDuration > 0
        ? Math.min(reloadAnim.length, (this.reloadTime / this.reloadDuration) * reloadAnim.length)
        : 0
      layers.push(this._reloadLayer)
    }
    if (this.shooting && shootAnim) {
      this._shootLayer.anim = shootAnim
      this._shootLayer.time = this.shootTime
      layers.push(this._shootLayer)
    }
    if (this.consumeBlend > 0.008 && (this.consumeKind === 'eat' || this.consumeKind === 'drink')) {
      const consumeAnim = this.animations.get(this.consumeKind === 'drink' ? 'animation.hand.drink' : 'animation.hand.eat')
      if (consumeAnim && consumeAnim.length > 0) {
        this._consumeLayer.anim = consumeAnim
        this._consumeLayer.time = this.consumeKind === 'drink'
          ? Math.min(consumeAnim.length, Math.max(0, this.consumeTime))
          : (this.consumeTime % consumeAnim.length)
        this._consumeLayer.weight = Math.min(1, this.consumeBlend)
        layers.push(this._consumeLayer)
      }
    }

    evaluateRigPose(activeRig, this.rootTransform, layers)
    if (showLeftArm) {
      const leftArmBone = activeRig.bonesByName.get('left_arm')
      if (leftArmBone) {
        mat4.multiply(leftArmBone.worldMatrix, this.leftRootTransform, leftArmBone.localMatrix)
      }
    }

    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)

    const skinEntry = this.skinManager ? this.skinManager.getGLTexture(gl, this.skinId || 'default') : null
    const handTexture = skinEntry?.texture || this.atlas.texture

    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, handTexture)
    gl.uniform1i(this.uAtlas, 0)
    gl.uniform1f(this.uPosterize, retroShader ? 1.0 : 0.0)
    gl.uniform1f(this.uAlphaMode, 0.0)
    gl.uniformMatrix4fv(this.uProjection, false, this.projection)

    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aShade)

    const stride = 6 * Float32Array.BYTES_PER_ELEMENT
    const drawMesh = (vbo, ebo, indexCount, modelMatrix) => {
      gl.uniformMatrix4fv(this.uModel, false, modelMatrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo)
      gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0)
    }

    for (const bone of activeRig.boneList) {
      if (bone.name === 'left_arm' && !showLeftArm) continue
      if (bone.indices.length > 0 && bone.vbo && bone.ebo) {
        drawMesh(bone.vbo, bone.ebo, bone.indices.length, bone.worldMatrix)
      }
    }

    gl.uniform1f(this.uAlphaMode, 1.0)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    for (const bone of activeRig.boneList) {
      if (bone.name === 'left_arm' && !showLeftArm) continue
      if (bone.indices.length > 0 && bone.vbo && bone.ebo) {
        drawMesh(bone.vbo, bone.ebo, bone.indices.length, bone.worldMatrix)
      }
    }
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.uniform1f(this.uAlphaMode, -1.0)

    if (chestArmorId) {
      const armArmor = this.getOrBuildArmorArmMeshes(chestArmorId, resolvedModel)
      if (armArmor?.texture) {
        gl.bindTexture(gl.TEXTURE_2D, armArmor.texture)
        if (armArmor.rightArm) {
          const rightArmBone = activeRig.bonesByName.get('right_arm')
          if (rightArmBone) {
            drawMesh(armArmor.rightArm.vbo, armArmor.rightArm.ebo, armArmor.rightArm.indexCount, rightArmBone.worldMatrix)
          }
        }
        if (showLeftArm && armArmor.leftArm) {
          const leftArmBone = activeRig.bonesByName.get('left_arm')
          if (leftArmBone) {
            drawMesh(armArmor.leftArm.vbo, armArmor.leftArm.ebo, armArmor.leftArm.indexCount, leftArmBone.worldMatrix)
          }
        }
      }
    }

    gl.enable(gl.CULL_FACE)

    const climbItemScale = Math.max(0, 1 - Math.min(1, Math.max(0, (this.climbBlend - 0.10) / 0.40)))
    const activeDrawItem = this.swapActive ? this.displayedItem : this.currentItem
    const activeDrawEmissive = this.swapActive ? this.displayedItemActive : this.currentItemActive
    const itemMesh = climbItemScale > 0.04 ? this.getOrBuildItemMesh(activeDrawItem, activeDrawEmissive) : null
    if (itemMesh) {
      const attachBone = activeRig.bonesByName.get('held_item') || activeRig.boneList[0]
      mat4.copy(this.itemTransform, attachBone ? attachBone.worldMatrix : this.rootTransform)
      mat4.rotateX(this.itemTransform, this.itemTransform, (90 * Math.PI) / 180)
      const combinedItemScale = this.swapScale * climbItemScale
      if (Math.abs(combinedItemScale - 1.0) > 0.001) {
        this._scaleScratch[0] = combinedItemScale
        this._scaleScratch[1] = combinedItemScale
        this._scaleScratch[2] = combinedItemScale
        mat4.scale(this.itemTransform, this.itemTransform, this._scaleScratch)
      }

      if (itemMesh.entityTexture) {
        gl.bindTexture(gl.TEXTURE_2D, this.atlas.loadEntityTexture(itemMesh.entityTexture).texture)
      } else {
        gl.bindTexture(gl.TEXTURE_2D, this.atlas.texture)
      }
      const fpTransform = Registry.resolveHeldItemTransform(activeDrawItem, itemMesh, 'firstPerson')
      applyHeldItemTransform(this.itemTransform, fpTransform)

      drawMesh(itemMesh.vbo, itemMesh.ebo, itemMesh.indexCount, this.itemTransform)
    }

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
  }

  renderReadingBook(pixelWidth, pixelHeight, dt, journal, retroShader = true, skinId = null, skinModel = null, chestArmorId = null) {
    if (!pixelWidth || !pixelHeight || !journal || !this.openBookRig) return
    if (typeof skinId === 'string' && skinId) this.skinId = skinId
    if (skinModel === 'female' || skinModel === 'classic') this.skinModel = skinModel
    const resolvedModel = skinModel === 'female' || skinModel === 'classic'
      ? skinModel
      : (this.skinManager?.getSkinModel?.(this.skinId || 'default') || this.skinModel || 'classic')
    const activeRig = this.rigs?.[resolvedModel] || this.rig
    const gl = this.gl

    this.bookTime += Math.min(0.1, Math.max(0, Number(dt) || 0))
    const aspect = pixelWidth / pixelHeight
    mat4.perspective(this.projection, (65 * Math.PI) / 180, aspect, 0.05, 20.0)

    const DEG = Math.PI / 180
    // Keep the full open two-page spread comfortably framed even in narrower aspect ratios
    const fitScale = aspect < 1.48 ? (1.48 / Math.max(0.85, aspect)) : 1.0
    const bobY = Math.sin(this.bookTime * 1.45) * 0.0045
    const bobRoll = Math.sin(this.bookTime * 0.95) * 0.45

    const pos = this._posScratch
    pos[0] = 0.0
    pos[1] = 0.04 + bobY
    pos[2] = -0.84 * fitScale
    mat4.identity(this.bookTransform)
    mat4.translate(this.bookTransform, this.bookTransform, pos)
    mat4.rotateX(this.bookTransform, this.bookTransform, -7 * DEG)
    mat4.rotateZ(this.bookTransform, this.bookTransform, bobRoll * DEG)

    const readAnim = this.animations.get('animation.hand.read_book')
    const layers = this._bookLayers
    if (readAnim) {
      layers[0].anim = readAnim
      layers[0].time = readAnim.length > 0 ? (this.bookTime % readAnim.length) : 0
      evaluateRigPose(activeRig, this.bookTransform, layers)
    } else {
      evaluateRigPose(activeRig, this.bookTransform, null)
    }
    evaluateRigPose(this.openBookRig, this.bookTransform, null)

    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)

    const skinEntry = this.skinManager ? this.skinManager.getGLTexture(gl, this.skinId || 'default') : null
    const handTexture = skinEntry?.texture || this.atlas.texture

    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform1i(this.uAtlas, 0)
    gl.uniform1f(this.uPosterize, retroShader ? 1.0 : 0.0)
    gl.uniformMatrix4fv(this.uProjection, false, this.projection)

    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aShade)

    const stride = 6 * Float32Array.BYTES_PER_ELEMENT
    const drawMesh = (vbo, ebo, indexCount, modelMatrix) => {
      gl.uniformMatrix4fv(this.uModel, false, modelMatrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo)
      gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0)
    }

    gl.bindTexture(gl.TEXTURE_2D, handTexture)
    for (const bone of activeRig.boneList) {
      if (bone.name !== 'right_arm' && bone.name !== 'left_arm') continue
      if (bone.indices.length > 0 && bone.vbo && bone.ebo) {
        drawMesh(bone.vbo, bone.ebo, bone.indices.length, bone.worldMatrix)
      }
    }

    if (chestArmorId) {
      const armArmor = this.getOrBuildArmorArmMeshes(chestArmorId, resolvedModel)
      if (armArmor?.texture) {
        gl.bindTexture(gl.TEXTURE_2D, armArmor.texture)
        if (armArmor.rightArm) {
          const rightArmBone = activeRig.bonesByName.get('right_arm')
          if (rightArmBone) {
            drawMesh(armArmor.rightArm.vbo, armArmor.rightArm.ebo, armArmor.rightArm.indexCount, rightArmBone.worldMatrix)
          }
        }
        if (armArmor.leftArm) {
          const leftArmBone = activeRig.bonesByName.get('left_arm')
          if (leftArmBone) {
            drawMesh(armArmor.leftArm.vbo, armArmor.leftArm.ebo, armArmor.leftArm.indexCount, leftArmBone.worldMatrix)
          }
        }
      }
    }

    const bookTex = this.journalBookCache.getTextureForJournal(journal)
    if (bookTex) {
      gl.bindTexture(gl.TEXTURE_2D, bookTex)
      for (const bone of this.openBookRig.boneList) {
        if (bone.indices.length > 0 && bone.vbo && bone.ebo) {
          drawMesh(bone.vbo, bone.ebo, bone.indices.length, bone.worldMatrix)
        }
      }
    }

    gl.enable(gl.CULL_FACE)
    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
  }

  clearAssetCaches() {
    const gl = this.gl
    if (gl) {
      for (const entry of this.itemMeshCache.values()) {
        if (entry?.vbo) gl.deleteBuffer(entry.vbo)
        if (entry?.ebo) gl.deleteBuffer(entry.ebo)
      }
      for (const entry of this.armorArmCache.values()) {
        if (!entry) continue
        if (entry.rightArm?.vbo) gl.deleteBuffer(entry.rightArm.vbo)
        if (entry.rightArm?.ebo) gl.deleteBuffer(entry.rightArm.ebo)
        if (entry.leftArm?.vbo) gl.deleteBuffer(entry.leftArm.vbo)
        if (entry.leftArm?.ebo) gl.deleteBuffer(entry.leftArm.ebo)
      }
    }
    this.itemMeshCache.clear()
    this.armorArmCache.clear()
    this.journalBookCache?.clearAssetCaches?.()
    this.currentItem = null
    this.currentItemActive = false
    this.displayedItem = null
    this.displayedItemActive = false
    this.pendingItem = null
    this.pendingItemActive = false
    this.lastSlotKey = null
  }

  dispose() {
    const gl = this.gl
    this.clearAssetCaches()
    if (gl) {
      const seenRigs = new Set()
      for (const r of Object.values(this.rigs || {})) {
        if (!r || seenRigs.has(r)) continue
        seenRigs.add(r)
        for (const bone of r.boneList) {
          if (bone.vbo) { gl.deleteBuffer(bone.vbo); bone.vbo = null }
          if (bone.ebo) { gl.deleteBuffer(bone.ebo); bone.ebo = null }
        }
      }
      if (this.openBookRig) {
        for (const bone of this.openBookRig.boneList) {
          if (bone.vbo) { gl.deleteBuffer(bone.vbo); bone.vbo = null }
          if (bone.ebo) { gl.deleteBuffer(bone.ebo); bone.ebo = null }
        }
      }
      if (this.program) {
        gl.deleteProgram(this.program)
        this.program = null
      }
    }
    this.journalBookCache?.dispose()
  }
}
