import { mat4, vec4 } from 'gl-matrix'
import { Registry } from './registry.js'
import { evaluateWorldLightInto, evaluateWorldSkyLightAt } from './mesher.js'
import { buildItemMeshData } from './entities.js'
import { isBoxInFrustum } from './raycast.js'
import { createProgram, createIndexedMesh, setFlashlightUniforms } from './gl_utils.js'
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

const DRINK_HEAD_TILT_KEYS = [
  [0.0, 0],
  [0.28, 0],
  [0.52, 16],
  [0.74, 24],
  [0.90, 18],
  [1.04, 26],
  [1.20, 4],
  [1.45, 0],
]

function computeDrinkHeadTiltDeg(elapsed, blend) {
  const w = Math.min(1, Math.max(0, Number(blend) || 0))
  if (w <= 0.01) return 0
  const t = Math.min(1.45, Math.max(0, Number(elapsed) || 0))
  for (let i = 0; i < DRINK_HEAD_TILT_KEYS.length - 1; i++) {
    const [t0, v0] = DRINK_HEAD_TILT_KEYS[i]
    const [t1, v1] = DRINK_HEAD_TILT_KEYS[i + 1]
    if (t <= t1) {
      const u = Math.max(0, Math.min(1, (t - t0) / Math.max(0.001, t1 - t0)))
      const s = u * u * (3 - 2 * u)
      return (v0 + (v1 - v0) * s) * w
    }
  }
  return 0
}

const PLAYER_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute float aShade;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  varying vec2 vUV;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPos = uModel * vec4(aPosition, 1.0);
    vec4 viewPos = uView * worldPos;
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vShade = aShade;
    vFogDepth = -viewPos.z;
    vWorldPos = worldPos.xyz;
  }
`

const PLAYER_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uLightColor;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform float uSkyLight;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform float uAlphaMode;
  varying vec2 vUV;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    vec4 tex = texture2D(uTex, vUV);
    if (uAlphaMode > 0.5) {
      if (tex.a < 0.02 || tex.a >= 0.98) discard;
    } else if (uAlphaMode > -0.5) {
      if (tex.a < 0.98) discard;
    } else {
      if (tex.a < 0.1) discard;
    }
    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDistSq = dot(toFrag, toFrag);
      if (fDistSq < 484.0) {
        float invDist = inversesqrt(max(fDistSq, 0.000001));
        float spotCos = dot(toFrag * invDist, uFlashlightDir);
        if (spotCos > 0.78) {
          float fDist = fDistSq * invDist;
          float cone = smoothstep(0.78, 0.95, spotCos);
          float atten = max(0.0, 1.0 - fDist * 0.045454545);
          flashContrib = cone * atten * atten * 1.05;
        }
      }
    }
    vec3 effAmbient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * uSkyLight;
    vec3 light = clamp(effAmbient + uLightColor * 0.92 + vec3(flashContrib), effAmbient, vec3(1.28));
    vec3 lit = tex.rgb * abs(vShade) * light;
    if (uPosterize > 0.5) {
      lit = floor(lit * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.0, 1.0);
    vec3 finalColor = mix(uFogColor, lit, fogFactor);
    gl_FragColor = vec4(finalColor, tex.a);
  }
`

const PLAYER_HEAD_TURN_LIMIT_DEG = 52
const PLAYER_HEAD_MAX_TWIST_DEG = 72

function normalizeAngleDeg(deg) {
  return ((deg + 180) % 360 + 360) % 360 - 180
}

function lerpAngleDeg(fromDeg, toDeg, t) {
  const diff = normalizeAngleDeg(toDeg - fromDeg)
  return normalizeAngleDeg(fromDeg + diff * t)
}

function normalizeArmorArray(rawArmor, fallbackHelmetId = null) {
  const out = [null, null, null, null]
  if (Array.isArray(rawArmor)) {
    for (let i = 0; i < 4; i++) {
      out[i] = typeof rawArmor[i] === 'string' && rawArmor[i] ? rawArmor[i] : null
    }
  }
  if (!out[0] && typeof fallbackHelmetId === 'string' && fallbackHelmetId) {
    out[0] = fallbackHelmetId
  }
  return out
}

function copyArmorArray(target, rawArmor, fallbackHelmetId = null) {
  const out = Array.isArray(target) && target.length === 4 ? target : [null, null, null, null]
  for (let i = 0; i < 4; i++) {
    out[i] = Array.isArray(rawArmor) && typeof rawArmor[i] === 'string' && rawArmor[i] ? rawArmor[i] : null
  }
  if (!out[0] && typeof fallbackHelmetId === 'string' && fallbackHelmetId) {
    out[0] = fallbackHelmetId
  }
  return out
}

export class RemotePlayerManager {
  constructor(gl, atlas, skinManager) {
    this.gl = gl
    this.atlas = atlas
    this.skinManager = skinManager
    this.players = new Map() // id -> remote player state
    this.itemMeshCache = new Map()
    this.armorRigCache = new Map()
    this._armorDrawScratch = []
    this._armorShadowScratch = []

    this.program = createProgram(gl, PLAYER_VS, PLAYER_FS)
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
    this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
    this.uFogNear = gl.getUniformLocation(this.program, 'uFogNear')
    this.uFogFar = gl.getUniformLocation(this.program, 'uFogFar')
    this.uPosterize = gl.getUniformLocation(this.program, 'uPosterize')
    this.uFlashlightPos = gl.getUniformLocation(this.program, 'uFlashlightPos')
    this.uFlashlightDir = gl.getUniformLocation(this.program, 'uFlashlightDir')
    this.uFlashlightOn = gl.getUniformLocation(this.program, 'uFlashlightOn')
    this.uAlphaMode = gl.getUniformLocation(this.program, 'uAlphaMode')

    const geoJson = loadModelFileOrDefault('player.geo.json')
    const femaleGeoJson = loadModelFileOrDefault('player_female.geo.json', geoJson)
    const animJson = loadAnimationFileOrDefault('humanoid.animation.json')
    const swimJson = loadAnimationFileOrDefault('swim_defaults.animation.json')
    const legacyAnimJson = loadAnimationFileOrDefault('player.animation.json')
    this.animations = parseBlockbenchAnimations(animJson)
    this.swimAnimations = parseBlockbenchAnimations(swimJson)
    this.legacyAnimations = parseBlockbenchAnimations(legacyAnimJson)
    const buildRigEntry = (rawGeo) => {
      const rig = parseBlockbenchModel(rawGeo, { u0: 0, v0: 0, u1: 1, v1: 1 }, { bedrock: true })
      const boneBuffers = rig.boneList.map((bone) => {
        if (!bone || bone.indices.length === 0) return null
        const { vbo, ebo, indexCount } = createIndexedMesh(gl, bone.vertices, bone.indices)
        return { bone, vbo, ebo, indexCount }
      })
      return { rig, boneBuffers }
    }
    const classicEntry = buildRigEntry(geoJson)
    const femaleEntry = femaleGeoJson === geoJson ? classicEntry : buildRigEntry(femaleGeoJson)
    this.rigs = {
      classic: classicEntry,
      female: femaleEntry,
    }
    this.rig = classicEntry.rig
    this.boneBuffers = classicEntry.boneBuffers

    this.modelMatrix = mat4.create()
    this.itemMatrix = mat4.create()
    this.previewProj = mat4.create()
    this.previewView = mat4.create()
    this._animLayers = []
    this._fadeLayerPool = [
      { anim: null, time: 0, weight: 0, ctx: null, isCrossfade: true },
      { anim: null, time: 0, weight: 0, ctx: null, isCrossfade: true },
      { anim: null, time: 0, weight: 0, ctx: null, isCrossfade: true },
    ]
    this._prevLayer = { anim: null, time: 0, weight: 0, ctx: null, isCrossfade: true }
    this._baseLayer = { anim: null, time: 0, weight: 1, ctx: null, isCrossfade: false }
    this._airLocoLayer = { anim: null, time: 0, weight: 0, ctx: null }
    this._landLayer = { anim: null, time: 0, weight: 0, ctx: null }
    this._holdLayer = { anim: null, time: 0, weight: 0.72, ctx: null }
    this._aimLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._atkLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._shootLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._reloadLayer = { anim: null, time: 0, weight: 1, ctx: null }
    this._consumeLayer = { anim: null, time: 0, weight: 0, ctx: null }
    this._previewMolangCtx = this._createMolangCtx()
    this.localSleepCtrl = createAnimationControllerState('sleep')
    this._localSleepPos = [0, 0, 0]
    this.localPlayer = this._createLocalVisualState()
    this._projVec = vec4.create()
    this._headOverrideScratch = { enabled: true, relYawDeg: 0, pitchDeg: 0 }
    this._evalOptionsScratch = { headOverride: this._headOverrideScratch }
    this._lightColorScratch = [0, 0, 0]
  }

  _createMolangCtx() {
    return {
      animTime: 0,
      lifeTime: 0,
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
    }
  }

  _getExactPlayerAnim(name) {
    if (!name) return null
    if (name === 'animation.humanoid.swim' || name === 'animation.humanoid.float') {
      return this.swimAnimations?.get(name) || null
    }
    const direct = this.animations?.get(name)
    if (direct) return direct
    if (name.startsWith('animation.player.')) {
      const suffix = name.slice('animation.player.'.length)
      if (suffix === 'swim' || suffix === 'float') {
        return this.swimAnimations?.get(`animation.humanoid.${suffix}`) || null
      }
      return this.animations?.get(`animation.humanoid.${suffix}`) || this.legacyAnimations?.get(name) || null
    }
    if (name.startsWith('animation.humanoid.')) {
      const suffix = name.slice('animation.humanoid.'.length)
      return this.legacyAnimations?.get(`animation.player.${suffix}`) || null
    }
    return this.animations?.get(`animation.humanoid.${name}`) || this.legacyAnimations?.get(`animation.player.${name}`) || null
  }

  _getPlayerStateAnim(state) {
    if (!state) return null
    if (state === 'swim' || state === 'float') {
      return (
        this.swimAnimations?.get(`animation.humanoid.${state}`) ||
        (state === 'float' ? this._getExactPlayerAnim('animation.humanoid.idle') : null)
      )
    }
    return (
      this.animations?.get(`animation.humanoid.${state}`) ||
      this.legacyAnimations?.get(`animation.player.${state}`) ||
      (state === 'run' ? (this.animations?.get('animation.humanoid.walk') || this.legacyAnimations?.get('animation.player.walk')) : null) ||
      null
    )
  }

  _createLocalVisualState() {
    return {
      id: 'local',
      pos: [0, 0, 0],
      prevPosY: 0,
      yaw: -90,
      prevYaw: -90,
      bodyYaw: -90,
      prevBodyYaw: -90,
      targetBodyYaw: -90,
      hasExplicitBodyYaw: false,
      pitch: 0,
      groundSpeed: 0,
      verticalSpeed: 0,
      yawSpeed: 0,
      walkDistance: 0,
      _explicitVelocityY: null,
      moveVelX: 0,
      moveVelZ: 0,
      hasMoveDir: false,
      crouch: false,
      slide: false,
      sprint: false,
      onGround: true,
      wasOnGround: true,
      airTime: 0,
      airPeakY: 0,
      landAnimTimer: 0,
      landAnimDuration: 0.28,
      _landBlend: 0,
      airLocoState: 'walk',
      airLocoTime: 0,
      airLocoElapsed: 0,
      airLocoBlend: 0,
      inWater: false,
      isSwimming: false,
      isCrawling: false,
      isFloating: false,
      swimPoseBlend: 0,
      swimPitchDeg: 0,
      swimRollDeg: 0,
      isFlying: false,
      climbing: false,
      mantling: false,
      mantleProgress: 0,
      ladderYaw: null,
      climbTime: 0,
      hasWaterFlags: true,
      sleeping: false,
      sitting: false,
      heldItemId: null,
      heldItemActive: false,
      helmetId: null,
      armor: [null, null, null, null],
      mining: false,
      dead: false,
      attackTimer: 0,
      attackDuration: 0.34,
      attackAnim: 'animation.humanoid.attack',
      hurtTimer: 0,
      shootTimer: 0,
      reloadTimer: 0,
      reloadDuration: 1.35,
      reloadElapsed: 0,
      reloadBlend: 0,
      reloadHoldGrace: 0,
      consumeKind: null,
      consumeElapsed: 0,
      consumeBlend: 0,
      animCtrl: createAnimationControllerState('idle'),
      molangCtx: this._createMolangCtx(),
    }
  }

  resetLocalState() {
    this.localPlayer = this._createLocalVisualState()
    this.localSleepCtrl = createAnimationControllerState('sleep')
  }

  canTriggerLocalSwing(minRestartFrac = 0.65) {
    const lp = this.localPlayer
    if (!lp) return true
    if (lp.attackTimer <= 0) return true
    const dur = Math.max(0.1, lp.attackDuration || 0.34)
    const elapsed = dur - lp.attackTimer
    return elapsed >= dur * minRestartFrac
  }

  triggerLocalAction(action) {
    this._applyPlayerAction(this.localPlayer, action)
  }

  getOrBuildItemMesh(itemId, active = false) {
    if (!itemId) return null
    const item = Registry.getItem(itemId)
    if (!item) return null
    const key = `${item.id}_${active ? 1 : 0}`
    if (this.itemMeshCache.has(key)) return this.itemMeshCache.get(key)

    const isTool = item.category === 'tool'
    const data = buildItemMeshData(item, this.atlas, isTool ? 0.56 : 0.42, 0.36, { emissiveOn: active })
    const { vbo, ebo, indexCount } = createIndexedMesh(this.gl, data.vertices, data.indices)

    const entry = {
      vbo,
      ebo,
      indexCount,
      isBlock: data.isBlock,
      isModel3D: Boolean(data.isModel3D),
      entityTexture: data.entityTexture || null,
      isTool,
    }
    this.itemMeshCache.set(key, entry)
    return entry
  }

  getOrBuildArmorRig(itemId, skinModel = 'classic') {
    if (!itemId) return null
    const item = Registry.getItem(itemId)
    if (!item || !item.armorTexture) return null
    const modelFile = (skinModel === 'female' && item.armorFemaleModel)
      ? item.armorFemaleModel
      : item.armorModel
    if (!modelFile) return null

    let cached = this.armorRigCache.get(modelFile)
    if (cached === undefined) {
      const rawGeo = loadModelFileOrDefault(modelFile, null)
      if (!rawGeo) {
        this.armorRigCache.set(modelFile, null)
        return null
      }
      const rig = parseBlockbenchModel(rawGeo, { u0: 0, v0: 0, u1: 1, v1: 1 }, { bedrock: true })
      const parts = []
      for (const bone of rig.boneList) {
        if (!bone || !bone.indices || bone.indices.length === 0) continue
        const { vbo, ebo, indexCount } = createIndexedMesh(this.gl, bone.vertices, bone.indices)
        parts.push({ boneName: bone.name, vbo, ebo, indexCount })
      }
      cached = parts.length > 0 ? { parts } : null
      this.armorRigCache.set(modelFile, cached)
    }
    if (!cached) return null
    const texture = this.atlas.loadEntityTexture(item.armorTexture)?.texture || null
    if (!texture) return null
    return { parts: cached.parts, texture }
  }

  clear() {
    for (const id of this.players.keys()) {
      this.skinManager?.evictRemoteSkins?.(id, this.gl)
    }
    this.players.clear()
  }

  upsertPlayer(data) {
    if (!data || !data.id) return null
    let p = this.players.get(data.id)
    const pos = Array.isArray(data.pos) && data.pos.length === 3 ? data.pos : [8, 4, 8]
    const px = Number.isFinite(pos[0]) ? pos[0] : 8
    const py = Number.isFinite(pos[1]) ? pos[1] : 4
    const pz = Number.isFinite(pos[2]) ? pos[2] : 8
    const pyaw = Number.isFinite(data.yaw) ? data.yaw : -90
    const ppitch = Number.isFinite(data.pitch) ? data.pitch : 0

    if (!p) {
      const rawDim = typeof data.dimension === 'string' ? data.dimension.trim() : ''
      p = {
        id: String(data.id),
        name: String(data.name || 'Explorer').slice(0, 16),
        dimension: rawDim && Registry.getDimensionDef(rawDim) ? rawDim : Registry.getPrimaryDimensionId(),
        pos: [px, py, pz],
        prevPosY: py,
        targetPos: [px, py, pz],
        yaw: pyaw,
        prevYaw: pyaw,
        targetYaw: pyaw,
        bodyYaw: Number.isFinite(data.bodyYaw) ? data.bodyYaw : pyaw,
        prevBodyYaw: Number.isFinite(data.bodyYaw) ? data.bodyYaw : pyaw,
        targetBodyYaw: Number.isFinite(data.bodyYaw) ? data.bodyYaw : pyaw,
        hasExplicitBodyYaw: Number.isFinite(data.bodyYaw),
        pitch: ppitch,
        targetPitch: ppitch,
        groundSpeed: 0,
        verticalSpeed: 0,
        yawSpeed: 0,
        walkDistance: 0,
        _explicitVelocityY: null,
        moveVelX: 0,
        moveVelZ: 0,
        hasMoveDir: false,
        crouch: Boolean(data.crouch),
        slide: Boolean(data.slide),
        sprint: Boolean(data.sprint),
        onGround: data.onGround !== false,
        wasOnGround: data.onGround !== false,
        airTime: 0,
        airPeakY: py,
        landAnimTimer: 0,
        landAnimDuration: 0.28,
        _landBlend: 0,
        airLocoState: 'walk',
        airLocoTime: 0,
        airLocoElapsed: 0,
        airLocoBlend: 0,
        inWater: Boolean(data.inWater),
        isSwimming: Boolean(data.isSwimming),
        isCrawling: Boolean(data.isCrawling),
        isFloating: Boolean(data.isFloating),
        swimPoseBlend: 0,
        swimPitchDeg: 0,
        swimRollDeg: 0,
        isFlying: Boolean(data.isFlying),
        climbing: Boolean(data.climbing),
        mantling: Boolean(data.mantling),
        mantleProgress: Number.isFinite(data.mantleProgress) ? Math.max(0, Math.min(1, data.mantleProgress)) : 0,
        ladderYaw: Number.isFinite(data.ladderYaw) ? data.ladderYaw : null,
        climbTime: 0,
        hasWaterFlags: typeof data.isSwimming === 'boolean' || typeof data.isFloating === 'boolean',
        sleeping: Boolean(data.sleeping),
        sitting: Boolean(data.sitting),
        heldItemId: data.heldItemId || null,
        heldItemActive: Boolean(data.heldItemActive),
        mining: Boolean(data.mining),
        isCreative: Boolean(data.isCreative),
        helmetId: (Array.isArray(data.armor) && data.armor[0]) ? data.armor[0] : (data.helmetId || null),
        armor: normalizeArmorArray(data.armor, data.helmetId || null),
        dead: Boolean(data.dead),
        attackTimer: 0,
        attackDuration: 0.34,
        attackAnim: 'animation.humanoid.attack',
        hurtTimer: 0,
        shootTimer: 0,
        reloadTimer: 0,
        reloadDuration: 1.35,
        reloadElapsed: 0,
        reloadBlend: 0,
        reloadHoldGrace: 0,
        consumeKind: data.consumeKind === 'eat' || data.consumeKind === 'drink' ? data.consumeKind : null,
        consumeElapsed: 0,
        consumeBlend: 0,
        skinBase64: data.skin || null,
        skinModel: data.skinModel === 'female' ? 'female' : 'classic',
        skinEntry: this.skinManager
          ? this.skinManager.getRemoteGLTexture(this.gl, data.id, data.skin || '')
          : null,
        animCtrl: createAnimationControllerState('idle'),
        molangCtx: this._createMolangCtx(),
      }
      this.players.set(data.id, p)
      return p
    }

    if (typeof data.name === 'string' && data.name.trim()) {
      p.name = data.name.trim().slice(0, 16)
    }
    if (data.dimension) {
      p.dimension = Registry.getDimensionDef(data.dimension) ? data.dimension : 'main'
    }
    const distSq =
      (px - p.pos[0]) ** 2 +
      (py - p.pos[1]) ** 2 +
      (pz - p.pos[2]) ** 2
    if (distSq > 49) {
      p.pos[0] = px; p.pos[1] = py; p.pos[2] = pz
    }
    p.targetPos[0] = px; p.targetPos[1] = py; p.targetPos[2] = pz
    p.targetYaw = pyaw
    p.targetPitch = ppitch
    if (Number.isFinite(data.bodyYaw)) {
      p.targetBodyYaw = data.bodyYaw
      p.hasExplicitBodyYaw = true
    } else {
      p.hasExplicitBodyYaw = false
    }
    p.crouch = Boolean(data.crouch)
    p.slide = Boolean(data.slide)
    p.sprint = Boolean(data.sprint)
    p.onGround = data.onGround !== false
    p.inWater = Boolean(data.inWater)
    if (data.isSwimming !== undefined) {
      p.isSwimming = Boolean(data.isSwimming)
      p.hasWaterFlags = true
    }
    if (data.isCrawling !== undefined) {
      p.isCrawling = Boolean(data.isCrawling)
    }
    if (data.isFloating !== undefined) {
      p.isFloating = Boolean(data.isFloating)
      p.hasWaterFlags = true
    }
    if (data.isFlying !== undefined) p.isFlying = Boolean(data.isFlying)
    if (data.climbing !== undefined) p.climbing = Boolean(data.climbing)
    if (data.mantling !== undefined) p.mantling = Boolean(data.mantling)
    if (data.mantleProgress !== undefined) p.mantleProgress = Number.isFinite(data.mantleProgress) ? Math.max(0, Math.min(1, data.mantleProgress)) : 0
    if (data.ladderYaw !== undefined) p.ladderYaw = Number.isFinite(data.ladderYaw) ? data.ladderYaw : null
    p.sleeping = Boolean(data.sleeping)
    p.sitting = Boolean(data.sitting)
    if (data.heldItemId !== undefined) p.heldItemId = data.heldItemId || null
    if (data.heldItemActive !== undefined) p.heldItemActive = Boolean(data.heldItemActive)
    if (data.mining !== undefined) p.mining = Boolean(data.mining)
    if (data.isCreative !== undefined) p.isCreative = Boolean(data.isCreative)
    if (data.armor !== undefined || data.helmetId !== undefined) {
      copyArmorArray(
        p.armor,
        data.armor !== undefined ? data.armor : p.armor,
        data.helmetId !== undefined ? data.helmetId : p.helmetId
      )
      p.helmetId = p.armor[0]
    }
    if (data.dead !== undefined) p.dead = Boolean(data.dead)
    if (data.consumeKind !== undefined) {
      const nextKind = data.consumeKind === 'eat' || data.consumeKind === 'drink' ? data.consumeKind : null
      if (nextKind && nextKind !== p.consumeKind) {
        p.consumeElapsed = 0
      }
      p.consumeKind = nextKind
    }

    if (data.skinModel === 'female' || data.skinModel === 'classic') {
      p.skinModel = data.skinModel
    }
    if (typeof data.skin === 'string' && data.skin !== p.skinBase64) {
      p.skinBase64 = data.skin
      if (this.skinManager) {
        p.skinEntry = this.skinManager.getRemoteGLTexture(this.gl, p.id, data.skin)
      }
    }
    return p
  }

  _applyPlayerAction(p, action) {
    if (!p) return
    if (action === 'swing' || action === 'attack') {
      const atkAnim = this._getExactPlayerAnim('animation.humanoid.attack')
      p.attackAnim = 'animation.humanoid.attack'
      p.attackDuration = atkAnim?.length || 0.34
      p.attackTimer = p.attackDuration
    } else if (action === 'tool_swing') {
      const atkAnim = this._getExactPlayerAnim('animation.humanoid.tool_swing') || this._getExactPlayerAnim('animation.humanoid.attack')
      p.attackAnim = this._getExactPlayerAnim('animation.humanoid.tool_swing') ? 'animation.humanoid.tool_swing' : 'animation.humanoid.attack'
      p.attackDuration = atkAnim?.length || 0.38
      p.attackTimer = p.attackDuration
    } else if (action === 'sword_swing_1' || action === 'sword_swing_2' || action === 'sword_swing_3') {
      const animName = `animation.humanoid.${action}`
      const atkAnim = this._getExactPlayerAnim(animName) || this._getExactPlayerAnim('animation.humanoid.attack')
      p.attackAnim = this._getExactPlayerAnim(animName) ? animName : 'animation.humanoid.attack'
      p.attackDuration = atkAnim?.length || 0.36
      p.attackTimer = p.attackDuration
    } else if (action === 'face_grab_hit') {
      const atkAnim = this._getExactPlayerAnim('animation.humanoid.face_grab_hit') || this._getExactPlayerAnim('animation.humanoid.attack')
      p.attackAnim = this._getExactPlayerAnim('animation.humanoid.face_grab_hit') ? 'animation.humanoid.face_grab_hit' : 'animation.humanoid.attack'
      p.attackDuration = atkAnim?.length || 0.26
      p.attackTimer = p.attackDuration
    } else if (action === 'hurt') {
      p.hurtTimer = 0.28
    } else if (action === 'shoot') {
      p.shootTimer = 0.22
      p.reloadTimer = 0
      p.reloadHoldGrace = 0
    } else if (action === 'reload') {
      const heldDef = p.heldItemId ? Registry.getItem(p.heldItemId) : null
      p.reloadDuration = Math.max(0.4, heldDef?.reloadTime || 1.35)
      p.reloadTimer = p.reloadDuration
      p.reloadElapsed = 0
      p.reloadHoldGrace = 0.25
    } else if (action === 'reload_cancel') {
      p.reloadTimer = 0
      p.reloadHoldGrace = 0
    } else if (action === 'eat_start') {
      p.consumeKind = 'eat'
      p.consumeElapsed = 0
    } else if (action === 'drink_start') {
      p.consumeKind = 'drink'
      p.consumeElapsed = 0
    } else if (action === 'consume_cancel') {
      p.consumeKind = null
    }
  }

  triggerAction(playerId, action) {
    const p = this.players.get(playerId)
    if (p) this._applyPlayerAction(p, action)
  }

  removePlayer(playerId) {
    this.skinManager?.evictRemoteSkins?.(playerId, this.gl)
    this.players.delete(playerId)
  }

  setRoster(list, localPlayerId = null) {
    const keep = new Set()
    for (const entry of list || []) {
      if (!entry?.id || entry.id === localPlayerId) continue
      keep.add(entry.id)
      this.upsertPlayer(entry)
    }
    for (const id of [...this.players.keys()]) {
      if (!keep.has(id)) {
        this.skinManager?.evictRemoteSkins?.(id, this.gl)
        this.players.delete(id)
      }
    }
  }

  _updateBodyYaw(p, safeDt, isHorizSwim) {
    const headYaw = normalizeAngleDeg(Number.isFinite(p.yaw) ? p.yaw : -90)
    p.bodyYaw = Number.isFinite(p.bodyYaw) ? normalizeAngleDeg(p.bodyYaw) : headYaw
    if (p.sleeping || p.dead) {
      p.bodyYaw = headYaw
      return
    }
    if (p.climbing && Number.isFinite(p.ladderYaw)) {
      p.bodyYaw = lerpAngleDeg(p.bodyYaw, p.ladderYaw, Math.min(1, safeDt * 18))
      const rel = normalizeAngleDeg(headYaw - p.bodyYaw)
      if (Math.abs(rel) > PLAYER_HEAD_MAX_TWIST_DEG) {
        p.bodyYaw = normalizeAngleDeg(headYaw - (rel > 0 ? PLAYER_HEAD_MAX_TWIST_DEG : -PLAYER_HEAD_MAX_TWIST_DEG))
      }
      return
    }
    if (p.hasExplicitBodyYaw && Number.isFinite(p.targetBodyYaw)) {
      p.bodyYaw = lerpAngleDeg(p.bodyYaw, p.targetBodyYaw, Math.min(1, safeDt * 16))
      const rel = normalizeAngleDeg(headYaw - p.bodyYaw)
      if (Math.abs(rel) > PLAYER_HEAD_MAX_TWIST_DEG) {
        p.bodyYaw = normalizeAngleDeg(headYaw - (rel > 0 ? PLAYER_HEAD_MAX_TWIST_DEG : -PLAYER_HEAD_MAX_TWIST_DEG))
      }
      return
    }

    let targetBodyYaw = null
    let turnRate = 11

    const heldItemDef = p.heldItemId ? Registry.getItem(p.heldItemId) : null
    const isHoldingGun = Boolean(heldItemDef?.toolType === 'gun')

    if (p.slide) {
      if (p.hasMoveDir) {
        const slideYaw = (Math.atan2(p.moveVelZ, p.moveVelX) * 180) / Math.PI
        const rel = normalizeAngleDeg(slideYaw - headYaw)
        targetBodyYaw = normalizeAngleDeg(headYaw + Math.max(-PLAYER_HEAD_MAX_TWIST_DEG, Math.min(PLAYER_HEAD_MAX_TWIST_DEG, rel)))
      } else {
        targetBodyYaw = headYaw
      }
      turnRate = 16
    } else if (isHorizSwim) {
      if (p.hasMoveDir && p.groundSpeed > 0.25) {
        let moveYaw = (Math.atan2(p.moveVelZ, p.moveVelX) * 180) / Math.PI
        let rel = normalizeAngleDeg(moveYaw - headYaw)
        if (Math.abs(rel) > 105) {
          moveYaw = normalizeAngleDeg(moveYaw + 180)
          rel = normalizeAngleDeg(moveYaw - headYaw)
        }
        targetBodyYaw = normalizeAngleDeg(headYaw + Math.max(-54, Math.min(54, rel)))
      } else {
        targetBodyYaw = headYaw
      }
      turnRate = 11
    } else if (isHoldingGun || p.attackTimer > 0 || p.shootTimer > 0 || p.mining) {
      targetBodyYaw = headYaw
      turnRate = isHoldingGun ? 18 : 16
    } else if (p.groundSpeed > 0.24) {
      if (p.hasMoveDir) {
        let velYaw = (Math.atan2(p.moveVelZ, p.moveVelX) * 180) / Math.PI
        let rel = normalizeAngleDeg(velYaw - headYaw)
        if (Math.abs(rel) > 102) {
          velYaw = normalizeAngleDeg(velYaw + 180)
          rel = normalizeAngleDeg(velYaw - headYaw)
        }
        targetBodyYaw = normalizeAngleDeg(headYaw + Math.max(-52, Math.min(52, rel)))
      } else {
        targetBodyYaw = headYaw
      }
      turnRate = 12
    }

    if (targetBodyYaw !== null) {
      p.bodyYaw = lerpAngleDeg(p.bodyYaw, targetBodyYaw, Math.min(1, safeDt * turnRate))
    } else {
      const headRel = normalizeAngleDeg(headYaw - p.bodyYaw)
      if (Math.abs(headRel) > PLAYER_HEAD_TURN_LIMIT_DEG) {
        const limitBodyYaw = normalizeAngleDeg(
          headYaw - (headRel > 0 ? PLAYER_HEAD_TURN_LIMIT_DEG : -PLAYER_HEAD_TURN_LIMIT_DEG)
        )
        p.bodyYaw = lerpAngleDeg(p.bodyYaw, limitBodyYaw, Math.min(1, safeDt * 11))
      }
    }

    const finalRel = normalizeAngleDeg(headYaw - p.bodyYaw)
    if (Math.abs(finalRel) > PLAYER_HEAD_MAX_TWIST_DEG) {
      p.bodyYaw = normalizeAngleDeg(headYaw - (finalRel > 0 ? PLAYER_HEAD_MAX_TWIST_DEG : -PLAYER_HEAD_MAX_TWIST_DEG))
    }
  }

  _updatePlayerAnimState(p, dt) {
    const safeDt = Math.max(0.0001, Math.min(0.1, Number(dt) || 0.016))
    const heldItemDef = p.heldItemId ? Registry.getItem(p.heldItemId) : null
    const isReloadActiveNow = Boolean(p.reloadTimer > 0 && (heldItemDef?.toolType === 'gun' || p.reloadHoldGrace > 0))
    const isMiningLoop = Boolean(p.mining && !p.sleeping && !p.dead && !isReloadActiveNow)
    if (isMiningLoop) {
      let desiredMiningAnim = 'animation.humanoid.attack'
      if (Registry.isBreakingTool(heldItemDef)) {
        desiredMiningAnim = this._getExactPlayerAnim('animation.humanoid.tool_swing')
          ? 'animation.humanoid.tool_swing'
          : 'animation.humanoid.attack'
      } else if (heldItemDef?.toolType === 'sword') {
        const curSword = typeof p.attackAnim === 'string' && p.attackAnim.startsWith('animation.humanoid.sword_swing_')
          ? p.attackAnim
          : 'animation.humanoid.sword_swing_1'
        desiredMiningAnim = this._getExactPlayerAnim(curSword) ? curSword : 'animation.humanoid.attack'
      }
      const atkAnimObj = this._getExactPlayerAnim(desiredMiningAnim)
      const dur = Math.max(0.12, atkAnimObj?.length || 0.36)
      p.attackAnim = desiredMiningAnim
      p.attackDuration = dur
      if (p.attackTimer <= 0) {
        p.attackTimer = dur
      } else {
        p.attackTimer -= safeDt
        if (p.attackTimer <= 0) {
          p.attackTimer = dur - ((-p.attackTimer) % dur)
        }
      }
    } else if (p.attackTimer > 0) {
      p.attackTimer = Math.max(0, p.attackTimer - safeDt)
    }
    if (p.hurtTimer > 0) p.hurtTimer = Math.max(0, p.hurtTimer - safeDt)
    if (p.shootTimer > 0) p.shootTimer = Math.max(0, p.shootTimer - safeDt)
    if (p.reloadHoldGrace > 0) p.reloadHoldGrace = Math.max(0, p.reloadHoldGrace - safeDt)
    const reloadAnim = this._getExactPlayerAnim('animation.humanoid.reload')
    const reloadAnimLen = reloadAnim?.length || 1.35
    const reloadTotalDur = Math.max(0.4, p.reloadDuration || 1.35)
    if (p.reloadTimer > 0) {
      if (heldItemDef?.toolType === 'gun' || p.reloadHoldGrace > 0) {
        p.reloadTimer = Math.max(0, p.reloadTimer - safeDt)
        p.reloadElapsed = Math.min(reloadAnimLen, (p.reloadElapsed || 0) + safeDt * (reloadAnimLen / reloadTotalDur))
      } else {
        p.reloadTimer = 0
      }
    }

    const posY = Number.isFinite(p.pos?.[1]) ? p.pos[1] : 0
    const prevY = Number.isFinite(p.prevPosY) ? p.prevPosY : posY
    const rawVelY = Number.isFinite(p._explicitVelocityY) ? p._explicitVelocityY : ((posY - prevY) / safeDt)
    p.prevPosY = posY
    p.verticalSpeed = (p.verticalSpeed || 0) + (Math.max(-32, Math.min(24, rawVelY)) - (p.verticalSpeed || 0)) * (1 - Math.exp(-22 * safeDt))

    p.prevYaw = p.yaw

    p.walkDistance = (p.walkDistance || 0) + (p.groundSpeed || 0) * safeDt

    const inWater = Boolean(p.inWater)
    const swimming = p.hasWaterFlags
      ? Boolean(inWater && p.isSwimming)
      : Boolean(inWater && (p.sprint || (!p.onGround && p.groundSpeed > 0.35)))
    const crawling = Boolean(!inWater && p.isCrawling)
    const floating = p.hasWaterFlags
      ? Boolean(inWater && p.isFloating && !swimming)
      : Boolean(inWater && !swimming && !p.onGround)
    const isHorizSwim = Boolean((swimming || crawling) && !p.sleeping && !p.sitting && !p.mantling)
    const isFlying = Boolean(p.isFlying && !p.sleeping && !p.sitting && !p.dead && !p.climbing && !p.mantling && !inWater)
    const fly3DSpeed = Math.hypot(p.groundSpeed || 0, Math.abs(p.verticalSpeed || 0) * 0.65)
    const isFlyMove = Boolean(isFlying && (fly3DSpeed > 1.35 || (p.sprint && fly3DSpeed > 0.45)))

    this._updateBodyYaw(p, safeDt, isHorizSwim || isFlyMove || Boolean(p.mantling))
    const prevBodyYaw = Number.isFinite(p.prevBodyYaw) ? p.prevBodyYaw : p.bodyYaw
    let bodyYawDelta = (p.bodyYaw || 0) - prevBodyYaw
    while (bodyYawDelta > 180) bodyYawDelta -= 360
    while (bodyYawDelta < -180) bodyYawDelta += 360
    p.prevBodyYaw = p.bodyYaw
    const rawYawSpeed = Math.max(-360, Math.min(360, bodyYawDelta / safeDt))
    p.yawSpeed = (p.yawSpeed || 0) + (rawYawSpeed - (p.yawSpeed || 0)) * (1 - Math.exp(-16 * safeDt))

    let targetSwimPitch = 0
    let targetSwimRoll = 0
    if (isHorizSwim && !crawling) {
      const horizSpd = Math.max(0.65, p.groundSpeed || 0)
      const velClimbDeg = (Math.atan2(p.verticalSpeed || 0, horizSpd) * 180) / Math.PI
      const aimPitchClamped = Math.max(-68, Math.min(68, Number(p.pitch) || 0))
      const velComponent = Math.max(-52, Math.min(46, velClimbDeg)) * 0.68
      const aimWeight = (p.groundSpeed > 0.35 || Math.abs(p.verticalSpeed) > 0.25) ? 0.38 : 0.22
      targetSwimPitch = Math.max(-46, Math.min(42, velComponent + aimPitchClamped * aimWeight))
      targetSwimRoll = Math.max(-18, Math.min(18, -(p.yawSpeed || 0) * 0.14))
    }
    p.swimPoseBlend = (p.swimPoseBlend || 0) + ((isHorizSwim ? 1 : 0) - (p.swimPoseBlend || 0)) * (1 - Math.exp(-(isHorizSwim ? 10 : 8) * safeDt))
    if (!isHorizSwim && p.swimPoseBlend < 0.005) p.swimPoseBlend = 0
    p.swimPitchDeg = (p.swimPitchDeg || 0) + (targetSwimPitch - (p.swimPitchDeg || 0)) * (1 - Math.exp(-9 * safeDt))
    p.swimRollDeg = (p.swimRollDeg || 0) + (targetSwimRoll - (p.swimRollDeg || 0)) * (1 - Math.exp(-10 * safeDt))

    const prevOnGround = p.wasOnGround !== false
    if (!p.onGround && !inWater && !isFlying) {
      p.airTime = (p.airTime || 0) + safeDt
      p.airPeakY = Math.max(Number.isFinite(p.airPeakY) ? p.airPeakY : posY, posY)
    } else if (inWater || isFlying || p.sleeping || p.sitting) {
      p.airTime = 0
      p.airPeakY = posY
    } else {
      if (!prevOnGround && p.onGround && ((p.airTime || 0) >= 0.14 || ((p.airPeakY ?? posY) - posY) >= 0.35)) {
        const landAnim = this._getExactPlayerAnim('animation.humanoid.land')
        p.landAnimDuration = landAnim?.length || 0.28
        p.landAnimTimer = p.landAnimDuration
      }
      p.airTime = 0
      p.airPeakY = posY
    }
    p.wasOnGround = p.onGround

    if (p.landAnimTimer > 0) p.landAnimTimer = Math.max(0, p.landAnimTimer - safeDt)
    const landActive = Boolean(p.landAnimTimer > 0 && !p.sleeping && !isHorizSwim)
    const landRate = landActive ? 24 : 14
    p._landBlend = (p._landBlend || 0) + ((landActive ? 1.0 : 0.0) - (p._landBlend || 0)) * (1 - Math.exp(-landRate * safeDt))
    if (!landActive && p._landBlend < 0.01) p._landBlend = 0

    const reloadActive = Boolean(p.reloadTimer > 0 && !p.sleeping && !isHorizSwim)
    const reloadTarget = reloadActive ? 1.0 : 0.0
    const reloadRate = reloadActive ? 22 : 16
    p.reloadBlend = (p.reloadBlend || 0) + (reloadTarget - (p.reloadBlend || 0)) * (1 - Math.exp(-reloadRate * safeDt))
    if (!reloadActive && p.reloadBlend < 0.01) {
      p.reloadBlend = 0
      p.reloadElapsed = 0
    }

    const consumeActive = Boolean((p.consumeKind === 'eat' || p.consumeKind === 'drink') && !p.sleeping && !isHorizSwim && !reloadActive)
    const consumeTarget = consumeActive ? 1.0 : 0.0
    const consumeRate = consumeActive ? 16 : 14
    p.consumeBlend = (p.consumeBlend || 0) + (consumeTarget - (p.consumeBlend || 0)) * (1 - Math.exp(-consumeRate * safeDt))
    if (consumeActive || p.consumeBlend >= 0.01) {
      p.consumeElapsed = (p.consumeElapsed || 0) + safeDt
    }
    if (!consumeActive && p.consumeBlend < 0.01) {
      p.consumeBlend = 0
      p.consumeElapsed = 0
    }

    let state = 'idle'
    if (p.sleeping) state = 'sleep'
    else if (p.sitting) state = 'sit'
    else if (p.mantling) state = 'mantle'
    else if (p.climbing) state = 'climb'
    else if (swimming || crawling) state = 'swim'
    else if (floating) state = 'float'
    else if (isFlying) state = isFlyMove ? 'fly_move' : 'fly_hover'
    else if (p.slide) state = 'slide'
    else if (!p.onGround && !inWater) {
      const keepJump = p.animCtrl.currentState === 'jump' && p.animCtrl.stateTime < 0.36 && p.verticalSpeed > -0.8
      const startJump = prevOnGround && p.verticalSpeed > 1.8
      state = (startJump || keepJump) ? 'jump' : 'airborne'
    }
    else if (p.crouch) state = 'sneak'
    else if (p.groundSpeed > 0.22) state = p.sprint ? 'run' : 'walk'

    const prevAnimState = p.animCtrl?.currentState || 'idle'
    const baseWalkSpd = p.sprint ? 5.2 : 3.6
    if (state === 'walk' || state === 'run') {
      p.airLocoState = state
      p.airLocoTime = p.animCtrl?.stateTime || 0
      p.airLocoElapsed = 0
      p.airLocoBlend = 0
    } else if (state === 'jump' || state === 'airborne') {
      if (prevAnimState === 'walk' || prevAnimState === 'run') {
        p.airLocoState = prevAnimState
        p.airLocoTime = p.animCtrl?.stateTime || 0
        p.airLocoElapsed = 0
        p.airLocoBlend = Math.max(0.25, Math.min(1, (p.groundSpeed - 0.10) / 1.8))
      } else if (prevAnimState !== 'jump' && prevAnimState !== 'airborne') {
        p.airLocoBlend = 0
        p.airLocoElapsed = 0
      } else if ((p.airLocoBlend || 0) > 0.01) {
        p.airLocoElapsed = (p.airLocoElapsed || 0) + safeDt
        if (p.groundSpeed < 0.12) {
          p.airLocoBlend = Math.max(0, p.airLocoBlend * Math.exp(-6 * safeDt))
          if (p.airLocoBlend < 0.01) p.airLocoBlend = 0
        }
      }
    } else {
      p.airLocoElapsed = 0
      p.airLocoBlend = 0
    }

    if (p.climbing) {
      const climbVelY = Number(p.verticalSpeed) || 0
      if (Math.abs(climbVelY) > 0.14) {
        p.climbTime = (p.climbTime || 0) + climbVelY * 0.28 * safeDt
      }
    } else {
      p.climbTime = 0
    }

    const animMoveSpeed = crawling
      ? (p.groundSpeed > 0.12 ? p.groundSpeed * 0.72 : 0)
      : state === 'swim'
        ? Math.max(p.groundSpeed || 0, Math.abs(p.verticalSpeed || 0) * 0.85)
        : p.groundSpeed
    const effectiveDt = (crawling && p.groundSpeed <= 0.12) ? 0.0001 : safeDt
    updateAnimationController(p.animCtrl, state, effectiveDt, animMoveSpeed, baseWalkSpd)

    const ctx = p.molangCtx || (p.molangCtx = this._createMolangCtx())
    ctx.lifeTime = (ctx.lifeTime || 0) + safeDt
    ctx.animTime = p.animCtrl.stateTime
    ctx.movementSpeed = p.groundSpeed
    ctx.groundSpeed = p.groundSpeed
    ctx.modifiedMoveSpeed = Math.min(1.5, p.groundSpeed / (p.sprint ? 5.2 : 3.6))
    ctx.walkDistance = p.walkDistance || 0
    ctx.verticalSpeed = p.verticalSpeed || 0
    ctx.isOnGround = p.onGround ? 1 : 0
    ctx.isMoving = p.groundSpeed > 0.24 ? 1 : 0
    ctx.isInWater = inWater ? 1 : 0
    ctx.hurtTime = p.hurtTimer > 0 ? p.hurtTimer : 0
    ctx.yawSpeed = p.yawSpeed || 0
    ctx.aimPitch = Number.isFinite(p.pitch) ? Math.max(-75, Math.min(75, p.pitch)) : 0
  }

  _buildPlayerLayers(p) {
    const layers = this._animLayers
    const ctrl = p.animCtrl
    const ctx = p.molangCtx || (p.molangCtx = this._createMolangCtx())
    const curAnim = this._getPlayerStateAnim(ctrl.currentState) || this._getPlayerStateAnim('idle')

    const curState = ctrl.currentState
    const isAirState = curState === 'jump' || curState === 'airborne'
    const locoAnim = isAirState && (p.airLocoBlend || 0) > 0.01
      ? this._getPlayerStateAnim(p.airLocoState || (p.sprint ? 'run' : 'walk'))
      : null
    const useAirLoco = Boolean(locoAnim && locoAnim.length > 0 && curAnim && curAnim.length > 0 && locoAnim !== curAnim)

    layers.length = 0
    let otherFadeW = 0
    let fadeLocoW = 0
    const fadeList = ctrl.fadeOutLayers
    if (Array.isArray(fadeList) && fadeList.length > 0) {
      for (let fi = 0; fi < fadeList.length && fi < this._fadeLayerPool.length; fi++) {
        const fl = fadeList[fi]
        if (!fl || fl.weight <= 0.002) continue
        if (useAirLoco && fl.state === p.airLocoState) {
          fadeLocoW += fl.weight
          continue
        }
        const fAnim = this._getPlayerStateAnim(fl.state)
        if (!fAnim || fAnim.length <= 0 || fAnim === curAnim) continue
        const slot = this._fadeLayerPool[fi]
        const ft = fl.time || 0
        slot.anim = fAnim
        slot.time = fAnim.loop ? (ft % fAnim.length) : Math.min(Math.max(0, fAnim.length - 0.001), Math.max(0, ft))
        slot.weight = fl.weight
        slot.ctx = ctx
        layers.push(slot)
        otherFadeW += fl.weight
      }
    } else {
      const prevAnim = ctrl.prevState && ctrl.blendWeight < 0.999
        ? this._getPlayerStateAnim(ctrl.prevState)
        : null
      const smoothW = ctrl.blendWeight < 0.999 ? (ctrl.blendWeight * ctrl.blendWeight * (3 - 2 * ctrl.blendWeight)) : 1.0
      if (prevAnim && prevAnim.length > 0 && prevAnim !== curAnim && smoothW < 0.999) {
        const prevW = 1.0 - smoothW
        if (useAirLoco && ctrl.prevState === p.airLocoState) {
          fadeLocoW = prevW
        } else {
          this._prevLayer.anim = prevAnim
          this._prevLayer.time = prevAnim.loop ? (ctrl.prevTime % prevAnim.length) : Math.min(Math.max(0, prevAnim.length - 0.001), Math.max(0, ctrl.prevTime))
          this._prevLayer.weight = prevW
          this._prevLayer.ctx = ctx
          layers.push(this._prevLayer)
          otherFadeW = prevW
        }
      }
    }

    const locoFrac = useAirLoco
      ? Math.min(0.68, p.airLocoBlend * (0.68 - 0.18 * Math.min(1, (p.airLocoElapsed || 0) / 0.55)))
      : 0
    if (locoFrac > 0) {
      fadeLocoW = Math.min(Math.max(0, 1.0 - otherFadeW), fadeLocoW)
      for (let li = 0; li < layers.length; li++) {
        layers[li].weight = Math.max(0.001, layers[li].weight * (1 - locoFrac))
      }
    }

    if (curAnim && curAnim.length > 0) {
      this._baseLayer.anim = curAnim
      this._baseLayer.time = curAnim.loop ? (ctrl.stateTime % curAnim.length) : Math.min(Math.max(0, curAnim.length - 0.001), Math.max(0, ctrl.stateTime))
      const rawBaseW = Math.max(0.001, 1.0 - Math.min(0.999, otherFadeW + fadeLocoW))
      this._baseLayer.weight = locoFrac > 0 ? Math.max(0.001, rawBaseW * (1 - locoFrac)) : rawBaseW
      this._baseLayer.ctx = ctx
      layers.push(this._baseLayer)
    }

    if (useAirLoco && locoFrac > 0) {
      const frozenTime = p.airLocoTime || 0
      const airLocoW = fadeLocoW + (1 - fadeLocoW) * locoFrac
      this._airLocoLayer.anim = locoAnim
      this._airLocoLayer.time = locoAnim.loop
        ? (((frozenTime % locoAnim.length) + locoAnim.length) % locoAnim.length)
        : Math.min(Math.max(0, locoAnim.length - 0.001), Math.max(0, frozenTime))
      this._airLocoLayer.weight = Math.max(0.001, airLocoW)
      this._airLocoLayer.ctx = ctx
      layers.push(this._airLocoLayer)
    }

    const isHorizSwim = ctrl.currentState === 'swim'
    const isClimbing = ctrl.currentState === 'climb'
    const isMantling = ctrl.currentState === 'mantle'
    const isFlyingState = ctrl.currentState === 'fly_hover' || ctrl.currentState === 'fly_move'
    if (isClimbing && curAnim && curAnim.length > 0) {
      const cLen = curAnim.length
      this._baseLayer.time = (((p.climbTime || 0) % cLen) + cLen) % cLen
    } else if (isMantling && curAnim && curAnim.length > 0) {
      const mLen = curAnim.length
      this._baseLayer.time = Math.min(Math.max(0, mLen - 0.001), Math.max(0, (p.mantleProgress || 0) * mLen))
    }

    const landWeight = p._landBlend > 0.01 ? p._landBlend : 0
    if ((p.landAnimTimer > 0 || landWeight > 0.01) && ctrl.currentState !== 'land' && !p.sleeping && !isHorizSwim && !isClimbing && !isMantling && !isFlyingState) {
      const landAnim = this._getExactPlayerAnim('animation.humanoid.land')
      if (landAnim) {
        const dur = p.landAnimDuration || landAnim.length || 0.28
        const elapsed = p.landAnimTimer > 0 ? Math.max(0, dur - p.landAnimTimer) : dur
        const prog = dur > 0 ? Math.min(1, elapsed / dur) : 1
        const w = p.landAnimTimer > 0 ? (prog > 0.5 ? Math.max(0, (1 - prog) / 0.5) : Math.min(1, prog / 0.18)) : landWeight
        if (w > 0.01) {
          this._landLayer.anim = landAnim
          this._landLayer.time = Math.min(dur, elapsed)
          this._landLayer.weight = w
          this._landLayer.ctx = ctx
          layers.push(this._landLayer)
        }
      }
    }

    if (p.heldItemId && !p.sleeping && !isHorizSwim && !isClimbing && !isMantling) {
      const heldDef = Registry.getItem(p.heldItemId)
      const holdSpec = Registry.getThirdPersonHoldSpec(heldDef)
      const isPistol = holdSpec.holdPose === 'hold_pistol'
      const isSwordPose = holdSpec.holdPose === 'hold_sword'
      const holdAnim = this._getExactPlayerAnim(`animation.humanoid.${holdSpec.holdPose}`)
        || (isSwordPose ? this._getExactPlayerAnim('animation.humanoid.hold_pistol') : null)
        || this._getExactPlayerAnim('animation.humanoid.hold_item')
      if (holdAnim) {
        let holdWeight = holdSpec.holdWeight
        if (ctrl.currentState === 'fly_move' && !isPistol && p.attackTimer <= 0 && p.shootTimer <= 0 && p.reloadBlend <= 0.05 && p.consumeBlend <= 0.05) {
          holdWeight *= 0.45
        }
        if (isSwordPose && p.attackTimer > 0) {
          const atkDur = Math.max(0.05, p.attackDuration || 0.36)
          const atkProg = Math.max(0, Math.min(1, 1 - p.attackTimer / atkDur))
          holdWeight *= Math.max(0.08, 1 - 0.90 * Math.sin(Math.PI * atkProg))
        }
        this._holdLayer.anim = holdAnim
        this._holdLayer.time = 0
        this._holdLayer.weight = holdWeight
        this._holdLayer.ctx = ctx
        layers.push(this._holdLayer)
      }
      if (isPistol) {
        const aimAnim = this._getExactPlayerAnim('animation.humanoid.aim_pistol')
        if (aimAnim) {
          const reloadFade = p.reloadBlend > 0.01 ? (1.0 - Math.min(1, p.reloadBlend)) : (p.reloadTimer > 0 ? 0.0 : 1.0)
          if (reloadFade > 0.02) {
            this._aimLayer.anim = aimAnim
            this._aimLayer.time = 0
            this._aimLayer.weight = reloadFade
            this._aimLayer.ctx = ctx
            layers.push(this._aimLayer)
          }
        }
      }
    }
    const reloadW = p.reloadBlend > 0.01 ? p.reloadBlend : (p.reloadTimer > 0 ? 1.0 : 0)
    if (reloadW > 0.01 && !p.sleeping && !isHorizSwim && !isClimbing && !isMantling) {
      const reloadAnim = this._getExactPlayerAnim('animation.humanoid.reload')
      if (reloadAnim) {
        const animLen = reloadAnim.length || 1.35
        const totalDur = Math.max(0.4, p.reloadDuration || 1.35)
        const fallbackElapsed = p.reloadTimer > 0 ? Math.max(0, (1 - p.reloadTimer / totalDur) * animLen) : animLen
        this._reloadLayer.anim = reloadAnim
        this._reloadLayer.time = Math.min(Math.max(0, animLen - 0.001), Math.max(0, p.reloadElapsed || fallbackElapsed))
        this._reloadLayer.weight = Math.min(1, reloadW)
        this._reloadLayer.ctx = ctx
        layers.push(this._reloadLayer)
      }
    }
    if (p.shootTimer > 0 && !isHorizSwim && !isClimbing && !isMantling) {
      const shootAnim = this._getExactPlayerAnim('animation.humanoid.shoot')
      if (shootAnim) {
        this._shootLayer.anim = shootAnim
        this._shootLayer.time = Math.max(0, 0.22 - p.shootTimer)
        this._shootLayer.weight = 1.0
        this._shootLayer.ctx = ctx
        layers.push(this._shootLayer)
      }
    }
    if ((p.consumeBlend || 0) > 0.01 && !p.sleeping && !isHorizSwim && !isClimbing && !isMantling) {
      const cKind = p.consumeKind === 'drink' ? 'animation.humanoid.drink' : 'animation.humanoid.eat'
      const cAnim = this._getExactPlayerAnim(cKind)
      if (cAnim && cAnim.length > 0) {
        this._consumeLayer.anim = cAnim
        this._consumeLayer.time = p.consumeKind === 'drink'
          ? Math.min(cAnim.length, Math.max(0, p.consumeElapsed || 0))
          : ((p.consumeElapsed || 0) % cAnim.length)
        this._consumeLayer.weight = Math.min(1, p.consumeBlend)
        this._consumeLayer.ctx = ctx
        layers.push(this._consumeLayer)
      }
    }
    if (p.attackTimer > 0) {
      const atkAnim = this._getExactPlayerAnim(p.attackAnim || 'animation.humanoid.attack') || this._getExactPlayerAnim('animation.humanoid.attack')
      if (atkAnim) {
        const atkDur = p.attackDuration || atkAnim.length || 0.34
        this._atkLayer.anim = atkAnim
        this._atkLayer.time = Math.max(0, atkDur - p.attackTimer)
        this._atkLayer.weight = 1.0
        this._atkLayer.ctx = ctx
        layers.push(this._atkLayer)
      }
    }
    return layers
  }

  update(dt) {
    const step = Math.min(1, dt * 14)
    for (const p of this.players.values()) {
      const dx = p.targetPos[0] - p.pos[0]
      const dz = p.targetPos[2] - p.pos[2]
      const horizStep = Math.hypot(dx, dz) / Math.max(0.005, dt)
      p.moveVelX = dx
      p.moveVelZ = dz
      p.hasMoveDir = dx * dx + dz * dz > 0.000225
      p.pos[0] += dx * step
      p.pos[1] += (p.targetPos[1] - p.pos[1]) * step
      p.pos[2] += dz * step
      p.yaw = lerpAngleDeg(p.yaw, p.targetYaw, step)
      p.pitch += (p.targetPitch - p.pitch) * step
      const targetSpeed = Math.min(12, horizStep * 0.22)
      const speedRate = targetSpeed < p.groundSpeed ? 18 : 10
      p.groundSpeed += (targetSpeed - p.groundSpeed) * Math.min(1, dt * speedRate)
      if (targetSpeed < 0.05 && p.groundSpeed < 0.14) p.groundSpeed = 0
      this._updatePlayerAnimState(p, dt)
    }
  }

  getActiveFlashlights(localDim = Registry.getPrimaryDimensionId()) {
    const out = []
    if (!Registry.isPrimaryDimension(localDim) && localDim !== 'substructure') return out
    for (const p of this.players.values()) {
      if (p.dead || p.dimension !== localDim) continue
      const heldDef = p.heldItemId ? Registry.getItem(p.heldItemId) : null
      if (!heldDef || (heldDef.id !== 'flashlight' && !heldDef.hasFlashlight) || !p.heldItemActive) continue
      const yawRad = (p.yaw * Math.PI) / 180
      const pitchRad = (p.pitch * Math.PI) / 180
      const cp = Math.cos(pitchRad)
      out.push({
        active: true,
        pos: [p.pos[0], p.pos[1] + (p.slide ? 0.78 : p.crouch ? 1.2 : 1.48), p.pos[2]],
        dir: [Math.cos(yawRad) * cp, Math.sin(pitchRad), Math.sin(yawRad) * cp],
      })
    }
    return out
  }

  drawPlayerRig(gl, skinTex, rootMat, layers, headPitchDeg, heldItemId, heldItemActive, hurtFlash, lightColor, options = null) {
    const activeModel = options?.skinModel === 'female' ? 'female' : 'classic'
    const activeRigEntry = this.rigs?.[activeModel] || { rig: this.rig, boneBuffers: this.boneBuffers }
    const activeRig = activeRigEntry.rig
    const activeBoneBuffers = activeRigEntry.boneBuffers
    const disableHeadOverride = Boolean(options?.disableHeadOverride)
    const ho = this._headOverrideScratch
    ho.enabled = !disableHeadOverride
    ho.pitchDeg = (headPitchDeg || 0) + (Number(options?.consumeDrinkPitchDeg) || 0)
    ho.relYawDeg = Number.isFinite(options?.relHeadYawDeg) ? options.relHeadYawDeg : 0

    evaluateRigPose(activeRig, rootMat, layers, null, this._evalOptionsScratch)

    let heldMesh = null
    let heldTex = null
    if (heldItemId && !options?.hideHeldItem) {
      const heldItem = Registry.getItem(heldItemId)
      const mesh = this.getOrBuildItemMesh(heldItemId, Boolean(heldItemActive))
      const anchorBone = activeRig.bonesByName.get('rightItem') || activeRig.bonesByName.get('rightArm')
      const defaultHandX = activeModel === 'female' ? 0.33 : 0.375
      if (mesh && mesh.indexCount > 0 && anchorBone) {
        mat4.copy(this.itemMatrix, anchorBone.worldMatrix)
        const tpTransform = Registry.resolveHeldItemTransform(heldItem, mesh, 'thirdPerson')
        applyHeldItemTransform(this.itemMatrix, tpTransform, defaultHandX - 0.375)
        heldMesh = mesh
        heldTex = mesh.entityTexture
          ? this.atlas.loadEntityTexture(mesh.entityTexture).texture
          : this.atlas.texture
      }
    }

    const armorDraws = this._armorDrawScratch
    const armorShadows = this._armorShadowScratch
    armorDraws.length = 0
    armorShadows.length = 0
    const armorList = options?.armor
    if (Array.isArray(armorList)) {
      for (let slotIdx = 0; slotIdx < armorList.length; slotIdx++) {
        const armorItemId = armorList[slotIdx]
        if (!armorItemId) continue
        const arm = this.getOrBuildArmorRig(armorItemId, activeModel)
        if (!arm || !arm.texture) continue
        for (let pi = 0; pi < arm.parts.length; pi++) {
          const part = arm.parts[pi]
          const targetBone =
            activeRig.bonesByName.get(part.boneName) ||
            (part.boneName === 'breast' ? activeRig.bonesByName.get('body') : null)
          if (!targetBone) continue
          armorDraws.push({
            boneName: part.boneName,
            mesh: part,
            matrix: targetBone.worldMatrix,
            texture: arm.texture,
          })
          armorShadows.push({
            mesh: part,
            matrix: targetBone.worldMatrix,
            texture: arm.texture,
          })
        }
      }
    }
    if (heldMesh) {
      armorShadows.push({ mesh: heldMesh, matrix: this.itemMatrix, texture: heldTex })
    }

    const shadowCtx = options?.shadowCtx
    const shadowInfo = options?.shadowInfo
    if (shadowCtx?.renderer && shadowCtx.world && shadowCtx.quality && shadowCtx.quality !== 'off' && shadowInfo) {
      shadowCtx.renderer.renderRigShadow({
        quality: shadowCtx.quality,
        world: shadowCtx.world,
        projection: shadowInfo.projection,
        view: shadowInfo.view,
        x: shadowInfo.x,
        feetY: shadowInfo.feetY,
        z: shadowInfo.z,
        sampleHw: shadowInfo.sampleHw ?? 0.28,
        near: shadowInfo.near,
        far: shadowInfo.far,
        boneBuffers: activeBoneBuffers,
        texture: skinTex,
        extraMeshes: armorShadows,
        basicRadiusX: shadowInfo.basicRadiusX ?? 0.42,
        basicRadiusZ: shadowInfo.basicRadiusZ ?? 0.42,
        inWater: Boolean(shadowInfo.inWater),
        isLocalPlayer: Boolean(shadowInfo.isLocalPlayer),
        shadowCtx,
        restore: options?.skipMeshDraw
          ? { program: null, attribs: null, texture: null, cullFace: true }
          : { program: this.program, attribs: [this.aPos, this.aUV, this.aShade], texture: skinTex, cullFace: false },
      })
    }

    if (options?.skipMeshDraw) return

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, skinTex)
    gl.uniform1i(this.uTex, 0)
    gl.uniform3f(this.uLightColor, lightColor ? lightColor[0] : 0, lightColor ? lightColor[1] : 0, lightColor ? lightColor[2] : 0)

    const hideHead = Boolean(options?.hideHead)
    const shouldHideBone = (bName) => hideHead && (bName === 'head' || bName === 'hat')
    const stride = 6 * Float32Array.BYTES_PER_ELEMENT
    gl.uniform1f(this.uAlphaMode, 0.0)
    for (let b = 0; b < activeBoneBuffers.length; b++) {
      const bb = activeBoneBuffers[b]
      if (!bb || bb.indexCount <= 0) continue
      const bName = bb.bone?.name
      if (shouldHideBone(bName)) continue
      gl.uniformMatrix4fv(this.uModel, false, bb.bone.worldMatrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, bb.vbo)
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bb.ebo)
      gl.drawElements(gl.TRIANGLES, bb.indexCount, gl.UNSIGNED_INT, 0)
    }

    let boundTex = skinTex
    if (armorDraws.length > 0 || heldMesh) {
      gl.uniform1f(this.uAlphaMode, -1.0)
    }
    for (let ai = 0; ai < armorDraws.length; ai++) {
      const ad = armorDraws[ai]
      if (shouldHideBone(ad.boneName)) continue
      if (ad.texture !== boundTex) {
        boundTex = ad.texture
        gl.bindTexture(gl.TEXTURE_2D, boundTex)
      }
      gl.uniformMatrix4fv(this.uModel, false, ad.matrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, ad.mesh.vbo)
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ad.mesh.ebo)
      gl.drawElements(gl.TRIANGLES, ad.mesh.indexCount, gl.UNSIGNED_INT, 0)
    }

    if (heldMesh) {
      if (heldTex !== boundTex) {
        boundTex = heldTex
        gl.bindTexture(gl.TEXTURE_2D, heldTex)
      }
      gl.uniformMatrix4fv(this.uModel, false, this.itemMatrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, heldMesh.vbo)
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, heldMesh.ebo)
      gl.drawElements(gl.TRIANGLES, heldMesh.indexCount, gl.UNSIGNED_INT, 0)
    }

    // Translucent skin overlay pass (supports semi-transparent glasses/visors/layers)
    if (boundTex !== skinTex) {
      gl.bindTexture(gl.TEXTURE_2D, skinTex)
    }
    gl.uniform1f(this.uAlphaMode, 1.0)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    for (let b = 0; b < activeBoneBuffers.length; b++) {
      const bb = activeBoneBuffers[b]
      if (!bb || bb.indexCount <= 0) continue
      const bName = bb.bone?.name
      if (shouldHideBone(bName)) continue
      gl.uniformMatrix4fv(this.uModel, false, bb.bone.worldMatrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, bb.vbo)
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bb.ebo)
      gl.drawElements(gl.TRIANGLES, bb.indexCount, gl.UNSIGNED_INT, 0)
    }
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }

  render(world, projection, view, settings, frustumPlanes = null, flashlight = null, ambientColor = null, fogColor = null, elapsedTime = 0, localDim = Registry.getPrimaryDimensionId(), shadowCtx = null, skyColor = null) {
    if (this.players.size === 0 || (!Registry.isPrimaryDimension(localDim) && localDim !== 'substructure')) return
    const gl = this.gl
    const far = Math.max(24, settings.renderDistance * 16 - 2)
    const near = Math.max(10, far - 34)
    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = skyColor || amb
    const fc = fogColor || [0.02, 0.022, 0.025]

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
    gl.uniform1f(this.uFogNear, near)
    gl.uniform1f(this.uFogFar, far)
    gl.uniform1f(this.uPosterize, settings.retroShader ? 1.0 : 0.0)
    gl.uniform3f(this.uAmbientColor, amb[0], amb[1], amb[2])
    gl.uniform3f(this.uSkyColor, sky[0], sky[1], sky[2])
    setFlashlightUniforms(gl, this, flashlight)

    gl.disable(gl.CULL_FACE)
    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aShade)

    const layers = this._animLayers
    for (const p of this.players.values()) {
      if (p.dead || p.dimension !== localDim) continue
      if (!Number.isFinite(p.pos[0]) || !Number.isFinite(p.pos[1]) || !Number.isFinite(p.pos[2])) continue
      if (
        frustumPlanes &&
        !isBoxInFrustum(frustumPlanes, p.pos[0] - 0.7, p.pos[1] - 0.1, p.pos[2] - 0.7, p.pos[0] + 0.7, p.pos[1] + 2.1, p.pos[2] + 0.7)
      ) {
        continue
      }

      const skinTex = p.skinEntry?.texture || this.skinManager?.getGLTexture(gl, 'default')?.texture
      if (!skinTex) continue

      this._buildPlayerLayers(p)

      const bodyYaw = Number.isFinite(p.bodyYaw) ? p.bodyYaw : p.yaw
      const modelYawRad = (-bodyYaw * Math.PI) / 180 - Math.PI * 0.5
      const maxTwistDeg = p.climbing ? 52 : PLAYER_HEAD_MAX_TWIST_DEG
      const relHeadYawDeg = Math.max(-maxTwistDeg, Math.min(maxTwistDeg, normalizeAngleDeg(p.yaw - bodyYaw)))
      const swimW = p.swimPoseBlend || 0
      const swimPitchDeg = swimW > 0.005 ? (p.swimPitchDeg || 0) * swimW : 0
      const swimRollDeg = swimW > 0.005 ? (p.swimRollDeg || 0) * swimW : 0
      const effHeadPitchDeg = Math.max(-60, Math.min(60, (p.pitch || 0) - swimPitchDeg))
      mat4.identity(this.modelMatrix)
      mat4.translate(this.modelMatrix, this.modelMatrix, p.pos)
      mat4.rotateY(this.modelMatrix, this.modelMatrix, modelYawRad)
      if (Math.abs(swimPitchDeg) > 0.05 || Math.abs(swimRollDeg) > 0.05) {
        mat4.translate(this.modelMatrix, this.modelMatrix, [0, 0.42, 0])
        if (Math.abs(swimPitchDeg) > 0.05) {
          mat4.rotateX(this.modelMatrix, this.modelMatrix, (swimPitchDeg * Math.PI) / 180)
        }
        if (Math.abs(swimRollDeg) > 0.05) {
          mat4.rotateZ(this.modelMatrix, this.modelMatrix, (swimRollDeg * Math.PI) / 180)
        }
        mat4.translate(this.modelMatrix, this.modelMatrix, [0, -0.42, 0])
      }
      mat4.scale(this.modelMatrix, this.modelMatrix, [0.9375, 0.9375, 0.9375])

      let lightColor = null
      let skyW = 0.0
      if (world) {
        evaluateWorldLightInto(world, p.pos[0], p.pos[1] + 0.9, p.pos[2], elapsedTime, this._lightColorScratch)
        lightColor = this._lightColorScratch
        skyW = evaluateWorldSkyLightAt(world, p.pos[0], p.pos[1], p.pos[2])
      }
      gl.uniform1f(this.uSkyLight, skyW)
      const baseRad = p.sleeping ? 0.62 : (p.crouch || p.slide ? 0.48 : 0.42)
      this.drawPlayerRig(
        gl,
        skinTex,
        this.modelMatrix,
        layers,
        effHeadPitchDeg,
        p.heldItemId,
        p.heldItemActive,
        p.hurtTimer > 0 ? p.hurtTimer / 0.28 : 0.0,
        lightColor,
        {
          hideHeldItem: Boolean(p.climbing || p.animCtrl?.currentState === 'climb'),
          skinModel: p.skinModel,
          armor: p.armor,
          relHeadYawDeg,
          disableHeadOverride: Boolean(p.sleeping || p.dead),
          consumeDrinkPitchDeg: p.consumeKind === 'drink' && !p.sleeping && !p.dead ? computeDrinkHeadTiltDeg(p.consumeElapsed, p.consumeBlend) : 0,
          shadowCtx,
          shadowInfo: {
            projection,
            view,
            near,
            far,
            x: p.pos[0],
            feetY: p.pos[1],
            z: p.pos[2],
            sampleHw: 0.28,
            basicRadiusX: baseRad,
            basicRadiusZ: baseRad,
            inWater: Boolean(p.inWater),
          },
        }
      )
    }

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
    gl.enable(gl.CULL_FACE)
  }

  renderLocalSleepingBody(
    world,
    projection,
    view,
    settings,
    bedInfo,
    playerPos,
    skinId = 'default',
    dt = 0.016,
    lateralOffset = 0,
    hurtTimer = 0,
    flashlight = null,
    ambientColor = null,
    fogColor = null,
    elapsedTime = 0,
    skinModel = null,
    shadowCtx = null,
    armor = null,
    skyColor = null
  ) {
    if (!bedInfo || !playerPos || !this.skinManager) return
    const gl = this.gl
    const resolvedId = skinId || 'default'
    const resolvedModel = skinModel === 'female' || skinModel === 'classic'
      ? skinModel
      : (this.skinManager.getSkinModel?.(resolvedId) || 'classic')
    const skinEntry = this.skinManager.getGLTexture(gl, resolvedId)
    const skinTex = skinEntry?.texture
    if (!skinTex) return

    const sleepAnim = this._getPlayerStateAnim('sleep') || this._getPlayerStateAnim('idle')
    if (!sleepAnim) return

    updateAnimationController(this.localSleepCtrl, 'sleep', Math.max(0, dt || 0.016), 0, 3.6)

    const facing = (bedInfo.facing ?? 0) & 3
    const toHead = [[0, 1], [-1, 0], [0, -1], [1, 0]][facing] || [0, 1]
    const viewYawByFacing = [-90, 0, 90, 180]
    const bedYaw = viewYawByFacing[facing] ?? -90
    const modelYawRad = (-bedYaw * Math.PI) / 180 - Math.PI * 0.5

    this._localSleepPos[0] = playerPos[0] + toHead[1] * (lateralOffset || 0)
    this._localSleepPos[1] = playerPos[1]
    this._localSleepPos[2] = playerPos[2] - toHead[0] * (lateralOffset || 0)

    const far = Math.max(24, settings.renderDistance * 16 - 2)
    const near = Math.max(10, far - 34)
    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = skyColor || amb
    const fc = fogColor || [0.02, 0.022, 0.025]

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
    gl.uniform1f(this.uFogNear, near)
    gl.uniform1f(this.uFogFar, far)
    gl.uniform1f(this.uPosterize, settings.retroShader ? 1.0 : 0.0)
    gl.uniform3f(this.uAmbientColor, amb[0], amb[1], amb[2])
    gl.uniform3f(this.uSkyColor, sky[0], sky[1], sky[2])
    setFlashlightUniforms(gl, this, flashlight)

    this._previewMolangCtx.lifeTime = elapsedTime
    this._previewMolangCtx.animTime = this.localSleepCtrl.stateTime
    this._animLayers.length = 0
    this._baseLayer.anim = sleepAnim
    this._baseLayer.time = this.localSleepCtrl.stateTime % Math.max(0.1, sleepAnim.length || 3.6)
    this._baseLayer.weight = 1.0
    this._baseLayer.ctx = this._previewMolangCtx
    this._animLayers.push(this._baseLayer)

    mat4.identity(this.modelMatrix)
    mat4.translate(this.modelMatrix, this.modelMatrix, this._localSleepPos)
    mat4.rotateY(this.modelMatrix, this.modelMatrix, modelYawRad)
    mat4.scale(this.modelMatrix, this.modelMatrix, [0.9375, 0.9375, 0.9375])

    let lightColor = null
    let skyW = 0.0
    if (world) {
      evaluateWorldLightInto(world, this._localSleepPos[0], this._localSleepPos[1] + 0.35, this._localSleepPos[2], elapsedTime, this._lightColorScratch)
      lightColor = this._lightColorScratch
      skyW = evaluateWorldSkyLightAt(world, this._localSleepPos[0], this._localSleepPos[1], this._localSleepPos[2])
    }
    gl.uniform1f(this.uSkyLight, skyW)

    gl.disable(gl.CULL_FACE)
    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aShade)

    this.drawPlayerRig(
      gl,
      skinTex,
      this.modelMatrix,
      this._animLayers,
      0,
      null,
      false,
      hurtTimer > 0 ? Math.min(1, hurtTimer / 0.35) : 0.0,
      lightColor,
      {
        hideHead: true,
        disableHeadOverride: true,
        skinModel: resolvedModel,
        armor: Array.isArray(armor) ? armor : null,
        shadowCtx,
        shadowInfo: {
          projection,
          view,
          near,
          far,
          x: this._localSleepPos[0],
          feetY: this._localSleepPos[1],
          z: this._localSleepPos[2],
          sampleHw: 0.32,
          basicRadiusX: 0.62,
          basicRadiusZ: 0.62,
          inWater: false,
          isLocalPlayer: true,
        },
      }
    )

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
    gl.enable(gl.CULL_FACE)
  }

  updateLocalVisualState(localState, dt = 0.016) {
    const lp = this.localPlayer || (this.localPlayer = this._createLocalVisualState())
    if (!localState) return lp
    const safeDt = Math.max(0.0001, Math.min(0.1, Number(dt) || 0.016))
    const pos = localState.position || localState.pos
    if (pos) {
      lp.pos[0] = pos[0]
      lp.pos[1] = pos[1] - (localState.stepOffset || 0)
      lp.pos[2] = pos[2]
    }
    lp.yaw = Number.isFinite(localState.yaw) ? normalizeAngleDeg(localState.yaw) : lp.yaw
    lp.pitch = Number.isFinite(localState.pitch) ? localState.pitch : lp.pitch
    lp._explicitVelocityY = Number.isFinite(localState.velocityY) ? localState.velocityY : null
    const targetSpeed = Math.max(0, Math.min(14, Number(localState.groundSpeed) || 0))
    const speedRate = targetSpeed < lp.groundSpeed ? 22 : 14
    lp.groundSpeed += (targetSpeed - lp.groundSpeed) * Math.min(1, safeDt * speedRate)
    if (targetSpeed < 0.05 && lp.groundSpeed < 0.14) lp.groundSpeed = 0
    const mvX = Number(localState.moveVelX) || 0
    const mvZ = Number(localState.moveVelZ) || 0
    lp.moveVelX = mvX
    lp.moveVelZ = mvZ
    lp.hasMoveDir = mvX * mvX + mvZ * mvZ > 0.0144
    lp.crouch = Boolean(localState.crouch)
    lp.slide = Boolean(localState.slide)
    lp.sprint = Boolean(localState.sprint)
    lp.onGround = localState.onGround !== false
    lp.inWater = Boolean(localState.inWater)
    lp.isSwimming = Boolean(localState.isSwimming)
    lp.isCrawling = Boolean(localState.isCrawling)
    lp.isFloating = Boolean(localState.isFloating)
    lp.isFlying = Boolean(localState.isFlying)
    lp.climbing = Boolean(localState.climbing)
    lp.mantling = Boolean(localState.mantling)
    lp.mantleProgress = Number.isFinite(localState.mantleProgress) ? Math.max(0, Math.min(1, localState.mantleProgress)) : 0
    lp.ladderYaw = Number.isFinite(localState.ladderYaw) ? localState.ladderYaw : null
    lp.hasWaterFlags = true
    lp.sleeping = Boolean(localState.sleeping)
    lp.sitting = Boolean(localState.sitting)
    lp.heldItemId = localState.heldItemId || null
    lp.heldItemActive = Boolean(localState.heldItemActive)
    if (localState.armor !== undefined || localState.helmetId !== undefined) {
      copyArmorArray(lp.armor, localState.armor, localState.helmetId || null)
      lp.helmetId = lp.armor[0]
    }
    lp.mining = Boolean(localState.mining)
    lp.dead = Boolean(localState.dead)

    const nextConsume = localState.consumeKind === 'eat' || localState.consumeKind === 'drink' ? localState.consumeKind : null
    if (nextConsume && nextConsume !== lp.consumeKind) {
      lp.consumeElapsed = 0
    }
    lp.consumeKind = nextConsume
    if (nextConsume && Number.isFinite(localState.consumeElapsed)) {
      lp.consumeElapsed = Math.max(0, localState.consumeElapsed)
    }

    if (localState.reloadActive) {
      lp.reloadDuration = Math.max(0.4, Number(localState.reloadDuration) || lp.reloadDuration || 1.35)
      if (lp.reloadTimer <= 0) lp.reloadTimer = lp.reloadDuration
      if (typeof localState.reloadElapsed === 'number') {
        lp.reloadElapsed = localState.reloadElapsed
      }
    } else if (lp.reloadHoldGrace <= 0) {
      lp.reloadTimer = 0
    }

    this._updatePlayerAnimState(lp, safeDt)
    return lp
  }

  renderLocalThirdPersonBody(
    world,
    projection,
    view,
    settings,
    localState,
    dt = 0.016,
    flashlight = null,
    ambientColor = null,
    fogColor = null,
    elapsedTime = 0,
    options = null
  ) {
    if (!localState || !this.skinManager) return
    const gl = this.gl
    const skinId = localState.skinId || settings?.selectedSkin || 'default'
    const skinModel =
      localState.skinModel === 'female' || localState.skinModel === 'classic'
        ? localState.skinModel
        : (this.skinManager.getSkinModel?.(skinId) || 'classic')
    const skinEntry = this.skinManager.getGLTexture(gl, skinId)
    const skinTex = skinEntry?.texture
    if (!skinTex) return

    const lp = options?.skipStateUpdate && this.localPlayer
      ? this.localPlayer
      : this.updateLocalVisualState(localState, dt)
    const skipDraw = Boolean(options?.skipDraw)
    const shadowCtx = options?.shadowCtx
    const wantsShadow = Boolean(shadowCtx?.renderer && shadowCtx.world && shadowCtx.quality && shadowCtx.quality !== 'off')
    if (skipDraw && !wantsShadow) return

    this._buildPlayerLayers(lp)

    const far = Math.max(24, (settings?.renderDistance || 4) * 16 - 2)
    const near = Math.max(10, far - 34)
    const bodyYaw = Number.isFinite(lp.bodyYaw) ? lp.bodyYaw : lp.yaw
    const modelYawRad = (-bodyYaw * Math.PI) / 180 - Math.PI * 0.5
    const maxTwistDeg = lp.climbing ? 52 : PLAYER_HEAD_MAX_TWIST_DEG
    const relHeadYawDeg = Math.max(-maxTwistDeg, Math.min(maxTwistDeg, normalizeAngleDeg(lp.yaw - bodyYaw)))
    const swimW = lp.swimPoseBlend || 0
    const swimPitchDeg = swimW > 0.005 ? (lp.swimPitchDeg || 0) * swimW : 0
    const swimRollDeg = swimW > 0.005 ? (lp.swimRollDeg || 0) * swimW : 0
    const effHeadPitchDeg = Math.max(-60, Math.min(60, (lp.pitch || 0) - swimPitchDeg))
    mat4.identity(this.modelMatrix)
    mat4.translate(this.modelMatrix, this.modelMatrix, lp.pos)
    mat4.rotateY(this.modelMatrix, this.modelMatrix, modelYawRad)
    if (Math.abs(swimPitchDeg) > 0.05 || Math.abs(swimRollDeg) > 0.05) {
      mat4.translate(this.modelMatrix, this.modelMatrix, [0, 0.42, 0])
      if (Math.abs(swimPitchDeg) > 0.05) {
        mat4.rotateX(this.modelMatrix, this.modelMatrix, (swimPitchDeg * Math.PI) / 180)
      }
      if (Math.abs(swimRollDeg) > 0.05) {
        mat4.rotateZ(this.modelMatrix, this.modelMatrix, (swimRollDeg * Math.PI) / 180)
      }
      mat4.translate(this.modelMatrix, this.modelMatrix, [0, -0.42, 0])
    }
    mat4.scale(this.modelMatrix, this.modelMatrix, [0.9375, 0.9375, 0.9375])

    const hideClimbingItem = Boolean(lp.climbing || lp.animCtrl?.currentState === 'climb')
    const baseRad = lp.crouch || lp.slide ? 0.48 : 0.42
    const shadowInfo = {
      projection,
      view,
      near,
      far,
      x: lp.pos[0],
      feetY: lp.pos[1],
      z: lp.pos[2],
      sampleHw: 0.28,
      basicRadiusX: baseRad,
      basicRadiusZ: baseRad,
      inWater: Boolean(lp.inWater),
      isLocalPlayer: true,
    }

    if (skipDraw) {
      this.drawPlayerRig(
        gl,
        skinTex,
        this.modelMatrix,
        this._animLayers,
        effHeadPitchDeg,
        lp.heldItemId,
        lp.heldItemActive,
        0,
        null,
        {
          hideHead: false,
          hideHeldItem: hideClimbingItem,
          skinModel,
          armor: lp.armor,
          relHeadYawDeg,
          disableHeadOverride: Boolean(lp.sleeping || lp.dead),
          consumeDrinkPitchDeg: lp.consumeKind === 'drink' && !lp.sleeping && !lp.dead ? computeDrinkHeadTiltDeg(lp.consumeElapsed, lp.consumeBlend) : 0,
          shadowCtx,
          shadowInfo,
          skipMeshDraw: true,
        }
      )
      return
    }

    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = options?.skyColor || amb
    const fc = fogColor || [0.02, 0.022, 0.025]

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
    gl.uniform1f(this.uFogNear, near)
    gl.uniform1f(this.uFogFar, far)
    gl.uniform1f(this.uPosterize, settings?.retroShader ? 1.0 : 0.0)
    gl.uniform3f(this.uAmbientColor, amb[0], amb[1], amb[2])
    gl.uniform3f(this.uSkyColor, sky[0], sky[1], sky[2])
    setFlashlightUniforms(gl, this, flashlight)

    let lightColor = null
    let skyW = 0.0
    if (world) {
      evaluateWorldLightInto(world, lp.pos[0], lp.pos[1] + 0.9, lp.pos[2], elapsedTime, this._lightColorScratch)
      lightColor = this._lightColorScratch
      skyW = evaluateWorldSkyLightAt(world, lp.pos[0], lp.pos[1], lp.pos[2])
    }
    gl.uniform1f(this.uSkyLight, skyW)
    const externalHurt = localState.hurtTimer > 0 ? Math.min(1, localState.hurtTimer / 0.35) : 0
    const actionHurt = lp.hurtTimer > 0 ? Math.min(1, lp.hurtTimer / 0.28) : 0

    gl.disable(gl.CULL_FACE)
    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aShade)

    this.drawPlayerRig(
      gl,
      skinTex,
      this.modelMatrix,
      this._animLayers,
      effHeadPitchDeg,
      lp.heldItemId,
      lp.heldItemActive,
      Math.max(externalHurt, actionHurt),
      lightColor,
      {
        hideHead: Boolean(options?.hideHead),
        hideHeldItem: hideClimbingItem,
        skinModel,
        armor: lp.armor,
        relHeadYawDeg,
        disableHeadOverride: Boolean(lp.sleeping || lp.dead),
        consumeDrinkPitchDeg: lp.consumeKind === 'drink' && !lp.sleeping && !lp.dead ? computeDrinkHeadTiltDeg(lp.consumeElapsed, lp.consumeBlend) : 0,
        shadowCtx,
        shadowInfo,
      }
    )

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
    gl.enable(gl.CULL_FACE)
  }

  // Renders live spinning 3D player skin inside the Skins screen preview box
  renderPreview(skinId, boxRect, pixelWidth, pixelHeight, elapsedTime, retroShader = true, skinModel = null) {
    if (!boxRect || !pixelWidth || !pixelHeight || !this.skinManager) return
    const gl = this.gl
    const resolvedId = skinId || 'default'
    const resolvedModel = skinModel === 'female' || skinModel === 'classic'
      ? skinModel
      : (this.skinManager.getSkinModel?.(resolvedId) || 'classic')
    const skinEntry = this.skinManager.getGLTexture(gl, resolvedId)
    if (!skinEntry?.texture) return

    const vx = Math.max(0, Math.round(boxRect.x))
    const vy = Math.max(0, Math.round(pixelHeight - (boxRect.y + boxRect.h)))
    const vw = Math.max(1, Math.round(boxRect.w))
    const vh = Math.max(1, Math.round(boxRect.h))

    gl.viewport(vx, vy, vw, vh)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)

    mat4.perspective(this.previewProj, (38 * Math.PI) / 180, vw / vh, 0.1, 20.0)
    mat4.lookAt(this.previewView, [0, 1.08, 3.35], [0, 0.96, 0], [0, 1, 0])

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, this.previewProj)
    gl.uniformMatrix4fv(this.uView, false, this.previewView)
    gl.uniform3f(this.uFogColor, 0, 0, 0)
    gl.uniform1f(this.uFogNear, 40)
    gl.uniform1f(this.uFogFar, 80)
    gl.uniform1f(this.uPosterize, retroShader ? 1.0 : 0.0)
    gl.uniform3f(this.uAmbientColor, 0.88, 0.88, 0.90)
    gl.uniform3f(this.uSkyColor, 0.88, 0.88, 0.90)
    gl.uniform1f(this.uSkyLight, 0.0)
    setFlashlightUniforms(gl, this, null)

    const idleAnim = this._getPlayerStateAnim('idle')
    this._previewMolangCtx.lifeTime = elapsedTime
    this._previewMolangCtx.animTime = idleAnim ? (elapsedTime % Math.max(0.1, idleAnim.length)) : 0
    this._animLayers.length = 0
    if (idleAnim) {
      this._baseLayer.anim = idleAnim
      this._baseLayer.time = elapsedTime % Math.max(0.1, idleAnim.length)
      this._baseLayer.weight = 1.0
      this._baseLayer.ctx = this._previewMolangCtx
      this._animLayers.push(this._baseLayer)
    }

    mat4.identity(this.modelMatrix)
    mat4.rotateY(this.modelMatrix, this.modelMatrix, Math.PI + elapsedTime * 0.75)
    mat4.scale(this.modelMatrix, this.modelMatrix, [0.95, 0.95, 0.95])

    gl.disable(gl.CULL_FACE)
    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aShade)

    this.drawPlayerRig(gl, skinEntry.texture, this.modelMatrix, this._animLayers, Math.sin(elapsedTime * 1.4) * 6, null, false, 0, [0.22, 0.22, 0.24], { skinModel: resolvedModel })

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
    gl.enable(gl.CULL_FACE)
    gl.viewport(0, 0, pixelWidth, pixelHeight)
  }

  collectNametags(projView, camPos, pixelWidth, pixelHeight, localDim = Registry.getPrimaryDimensionId(), maxDist = 42) {
    const tags = []
    if (!projView || this.players.size === 0 || (!Registry.isPrimaryDimension(localDim) && localDim !== 'substructure')) return tags
    const v = this._projVec
    for (const p of this.players.values()) {
      if (p.dead || p.dimension !== localDim) continue
      if (!Number.isFinite(p.pos[0]) || !Number.isFinite(p.pos[1]) || !Number.isFinite(p.pos[2])) continue
      const dx = p.pos[0] - camPos[0]
      const dy = p.pos[1] - camPos[1]
      const dz = p.pos[2] - camPos[2]
      const dist = Math.hypot(dx, dy, dz)
      if (dist > maxDist || dist < 0.4) continue

      const headY = p.pos[1] + (p.sleeping ? 0.85 : p.slide ? 1.28 : p.sitting ? 1.88 : p.crouch ? 1.85 : 2.18)
      vec4.set(v, p.pos[0], headY, p.pos[2], 1.0)
      vec4.transformMat4(v, v, projView)
      if (v[3] <= 0.05) continue
      const ndcX = v[0] / v[3]
      const ndcY = v[1] / v[3]
      if (ndcX < -1.05 || ndcX > 1.05 || ndcY < -1.05 || ndcY > 1.05) continue

      const sx = (ndcX * 0.5 + 0.5) * pixelWidth
      const sy = (0.5 - ndcY * 0.5) * pixelHeight
      tags.push({
        id: p.id,
        name: p.name,
        x: sx,
        y: sy,
        dist,
      })
    }
    return tags
  }

  clearAssetCaches() {
    const gl = this.gl
    if (gl) {
      for (const entry of this.itemMeshCache.values()) {
        if (entry?.vbo) gl.deleteBuffer(entry.vbo)
        if (entry?.ebo) gl.deleteBuffer(entry.ebo)
      }
      for (const cached of this.armorRigCache.values()) {
        if (!cached?.parts) continue
        for (const part of cached.parts) {
          if (part?.vbo) gl.deleteBuffer(part.vbo)
          if (part?.ebo) gl.deleteBuffer(part.ebo)
        }
      }
    }
    this.itemMeshCache.clear()
    this.armorRigCache.clear()
  }

  dispose() {
    const gl = this.gl
    this.clearAssetCaches()
    if (gl) {
      const disposed = new Set()
      for (const rigEntry of Object.values(this.rigs || {})) {
        if (!rigEntry || disposed.has(rigEntry)) continue
        disposed.add(rigEntry)
        for (const bb of rigEntry.boneBuffers || []) {
          if (!bb) continue
          if (bb.vbo) gl.deleteBuffer(bb.vbo)
          if (bb.ebo) gl.deleteBuffer(bb.ebo)
        }
      }
      if (this.program) {
        gl.deleteProgram(this.program)
        this.program = null
      }
    }
    this.players.clear()
  }
}
