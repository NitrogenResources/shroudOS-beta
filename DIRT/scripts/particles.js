import { mat4, vec3 } from 'gl-matrix'
import { Registry } from './registry.js'
import { createProgram, extractCameraPos } from './gl_utils.js'
import { isBoxInFrustum } from './raycast.js'
import { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH } from './world.js'

const MAX_PARTICLES = 1200
const FLOATS_PER_VERTEX = 10 // x, y, z, u, v, r, g, b, a, emissive
const DRAG_CACHE_CAP = 16
const _dragCoefCache = new Float64Array(DRAG_CACHE_CAP)
const _dampValCache = new Float64Array(DRAG_CACHE_CAP)

function isPointSolidFast(world, x, y, z, hasFastInt, hasIsSolidInt) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const iz = Math.floor(z)
  if (iy < 0 || iy >= CHUNK_HEIGHT) return false
  if (hasFastInt) {
    const bid = world.getBlockInt(ix, iy, iz)
    if (bid === 0) return false
    const dynTable = Registry.dynamicSolidFlags
    if (dynTable && bid >= 0 && bid < dynTable.length && dynTable[bid] !== 0) {
      return hasIsSolidInt ? world.isSolidInt(ix, iy, iz) : world.isSolid(ix, iy, iz)
    }
    const solidTable = Registry.solidFlags
    if (solidTable && bid >= 0 && bid < solidTable.length) {
      return solidTable[bid] !== 0
    }
  }
  return world.isSolid(ix, iy, iz)
}

function pHashJS(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123
  return s - Math.floor(s)
}

function pNoiseJS(x, y) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const ux = fx * fx * (3.0 - 2.0 * fx)
  const uy = fy * fy * (3.0 - 2.0 * fy)
  const a = pHashJS(ix, iy)
  const b = pHashJS(ix + 1.0, iy)
  const c = pHashJS(ix, iy + 1.0)
  const d = pHashJS(ix + 1.0, iy + 1.0)
  return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy
}

function samplePuddleMaskJS(wx, wz) {
  const qx = wx * 0.19
  const qz = wz * 0.19
  const warp = pNoiseJS(qx + 5.2, qz + 1.3) - 0.5
  const wx2 = qx + warp * 1.35
  const wz2 = qz - warp * 1.15
  const n = pNoiseJS(wx2, wz2) * 0.65 + pNoiseJS(wx2 * 2.17 + 11.4, wz2 * 2.17 + 7.9) * 0.35
  const t = Math.max(0, Math.min(1, (n - 0.50) / 0.16))
  return t * t * (3.0 - 2.0 * t)
}

function isWaterAtFast(world, x, y, z, hasFastInt) {
  if (!hasFastInt) return false
  const iy = Math.floor(y)
  if (iy < 0 || iy >= CHUNK_HEIGHT) return false
  const bid = world.getBlockInt(Math.floor(x), iy, Math.floor(z))
  if (bid === 0) return false
  const def = Registry.blocksByNum?.[bid]
  return Boolean(def && (def.id === 'water' || def.isFluid))
}

function createProceduralTex(gl, size, fillFn) {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      fillFn(x, y, size, data, idx)
    }
  }
  const tex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
  return { texture: tex, width: size, height: size }
}

const PARTICLE_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute vec4 aColor;
  attribute float aEmissive;
  uniform mat4 uProjection;
  uniform mat4 uView;
  varying vec2 vUV;
  varying vec4 vColor;
  varying float vEmissive;
  varying float vFogDepth;
  void main() {
    vec4 viewPos = uView * vec4(aPosition, 1.0);
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vColor = aColor;
    vEmissive = aEmissive;
    vFogDepth = -viewPos.z;
  }
`

const PARTICLE_FS = `
  precision mediump float;
  uniform sampler2D uTexture;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform float uAdditive;
  varying vec2 vUV;
  varying vec4 vColor;
  varying float vEmissive;
  varying float vFogDepth;
  void main() {
    vec4 tex = texture2D(uTexture, vUV) * vColor;
    if (tex.a < 0.02) discard;

    vec3 rgb = tex.rgb * mix(0.55, 1.0, vEmissive);
    if (uPosterize > 0.5) {
      rgb = floor(rgb * 32.0 + 0.5) / 32.0;
    }

    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.0, 1.0);
    vec3 finalRgb = mix(uFogColor, rgb, mix(fogFactor, 1.0, uAdditive));
    float finalAlpha = tex.a * mix(1.0, fogFactor, uAdditive);
    gl_FragColor = vec4(finalRgb, finalAlpha);
  }
`

function hashBlock3D(x, y, z) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 1274126177) + Math.imul(z, 668265263)) | 0
  h = (h ^ (h >>> 13)) >>> 0
  h = Math.imul(h, 1274126177) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function sampleRange(spec, fallback = 1) {
  if (typeof spec === 'number' && Number.isFinite(spec)) return spec
  if (Array.isArray(spec) && spec.length >= 2) {
    const a = Number(spec[0])
    const b = Number(spec[1])
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return a + Math.random() * (b - a)
    }
  }
  return fallback
}

function parseHexColor(hex) {
  const s = String(hex).trim().replace(/^#/, '')
  if (s.length === 8) {
    const a = parseInt(s.slice(0, 2), 16) / 255
    const r = parseInt(s.slice(2, 4), 16) / 255
    const g = parseInt(s.slice(4, 6), 16) / 255
    const b = parseInt(s.slice(6, 8), 16) / 255
    return [r, g, b, a]
  }
  if (s.length === 6) {
    const r = parseInt(s.slice(0, 2), 16) / 255
    const g = parseInt(s.slice(2, 4), 16) / 255
    const b = parseInt(s.slice(4, 6), 16) / 255
    return [r, g, b, 1]
  }
  return [1, 1, 1, 1]
}

function parseTintSpec(colorSpec) {
  if (!colorSpec) {
    return { type: 'solid', color: [1, 1, 1, 1] }
  }
  if (typeof colorSpec === 'string') {
    return { type: 'solid', color: parseHexColor(colorSpec) }
  }
  if (Array.isArray(colorSpec)) {
    const maxVal = Math.max(
      Number(colorSpec[0]) || 0,
      Number(colorSpec[1]) || 0,
      Number(colorSpec[2]) || 0
    )
    const scale = maxVal > 1.01 ? 1 / 255 : 1
    return {
      type: 'solid',
      color: [
        (Number(colorSpec[0]) ?? 1) * scale,
        (Number(colorSpec[1]) ?? 1) * scale,
        (Number(colorSpec[2]) ?? 1) * scale,
        colorSpec.length >= 4 ? Number(colorSpec[3]) * (Number(colorSpec[3]) > 1.01 ? scale : 1) : 1,
      ],
    }
  }
  if (typeof colorSpec === 'object' && Array.isArray(colorSpec.palette) && colorSpec.palette.length > 0) {
    const colors = colorSpec.palette.map((val) => (
      typeof val === 'string'
        ? parseHexColor(val)
        : Array.isArray(val)
          ? val
          : [1, 1, 1, 1]
    ))
    const fadeOut = Math.max(0, Math.min(0.95, Number(colorSpec.fade_out) || 0))
    return { type: 'palette', colors, fadeOut }
  }
  if (typeof colorSpec === 'object' && colorSpec.gradient && typeof colorSpec.gradient === 'object') {
    const stops = Object.entries(colorSpec.gradient)
      .map(([k, val]) => ({
        t: Number(k),
        rgba: typeof val === 'string' ? parseHexColor(val) : Array.isArray(val) ? val : [1, 1, 1, 1],
      }))
      .filter((s) => Number.isFinite(s.t))
      .sort((a, b) => a.t - b.t)
    if (stops.length > 0) {
      return { type: 'gradient', stops }
    }
  }
  return { type: 'solid', color: [1, 1, 1, 1] }
}

function evalTint(tint, ratio, colorIdx, outRgba) {
  if (tint.type === 'palette') {
    const c = tint.colors[colorIdx % tint.colors.length]
    let alpha = c[3]
    if (tint.fadeOut > 0) {
      const start = 1.0 - tint.fadeOut
      if (ratio > start) {
        alpha *= Math.max(0, 1.0 - (ratio - start) / tint.fadeOut)
      }
    }
    outRgba[0] = c[0]
    outRgba[1] = c[1]
    outRgba[2] = c[2]
    outRgba[3] = alpha
    return
  }
  if (tint.type === 'solid') {
    outRgba[0] = tint.color[0]
    outRgba[1] = tint.color[1]
    outRgba[2] = tint.color[2]
    outRgba[3] = tint.color[3]
    return
  }
  const stops = tint.stops
  const r = Math.max(0, Math.min(1, ratio))
  if (r <= stops[0].t || stops.length === 1) {
    const c = stops[0].rgba
    outRgba[0] = c[0]; outRgba[1] = c[1]; outRgba[2] = c[2]; outRgba[3] = c[3]
    return
  }
  const last = stops[stops.length - 1]
  if (r >= last.t) {
    const c = last.rgba
    outRgba[0] = c[0]; outRgba[1] = c[1]; outRgba[2] = c[2]; outRgba[3] = c[3]
    return
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]
    const b = stops[i + 1]
    if (r >= a.t && r <= b.t) {
      const span = Math.max(1e-5, b.t - a.t)
      const f = (r - a.t) / span
      outRgba[0] = a.rgba[0] + (b.rgba[0] - a.rgba[0]) * f
      outRgba[1] = a.rgba[1] + (b.rgba[1] - a.rgba[1]) * f
      outRgba[2] = a.rgba[2] + (b.rgba[2] - a.rgba[2]) * f
      outRgba[3] = a.rgba[3] + (b.rgba[3] - a.rgba[3]) * f
      return
    }
  }
}

export class ParticleSystem {
  constructor(gl, atlas) {
    this.gl = gl
    this.atlas = atlas
    this.particles = []
    this.effectCache = new Map()
    this.soundCooldowns = new Map()
    this._ambientNextFire = new Map()
    this._rgbaScratch = [1, 1, 1, 1]
    this._rightVec = vec3.create()
    this._upVec = vec3.create()
    this._camPos = vec3.create()
    this._invView = mat4.create()
    this._vertScratch = new Float32Array(MAX_PARTICLES * 4 * FLOATS_PER_VERTEX)
    this._buckets = new Map()
    this._uvScratch = { u0: 0, v0: 0, u1: 1, v1: 1 }
    this._emitPos = [0, 0, 0]
    this._extraEmitPos = [0, 0, 0]
    this._evictCursor = 0

    this.program = null
    this.vbo = null
    this.ebo = null

    if (gl) {
      this.initGL(gl)
    }
  }

  initGL(gl) {
    const prog = createProgram(gl, PARTICLE_VS, PARTICLE_FS)
    this.program = prog

    this.aPos = gl.getAttribLocation(prog, 'aPosition')
    this.aUV = gl.getAttribLocation(prog, 'aUV')
    this.aColor = gl.getAttribLocation(prog, 'aColor')
    this.aEmissive = gl.getAttribLocation(prog, 'aEmissive')
    this.uProjection = gl.getUniformLocation(prog, 'uProjection')
    this.uView = gl.getUniformLocation(prog, 'uView')
    this.uTexture = gl.getUniformLocation(prog, 'uTexture')
    this.uFogColor = gl.getUniformLocation(prog, 'uFogColor')
    this.uFogNear = gl.getUniformLocation(prog, 'uFogNear')
    this.uFogFar = gl.getUniformLocation(prog, 'uFogFar')
    this.uPosterize = gl.getUniformLocation(prog, 'uPosterize')
    this.uAdditive = gl.getUniformLocation(prog, 'uAdditive')

    this._vboRing = [gl.createBuffer(), gl.createBuffer()]
    this._vboCaps = [0, 0]
    this._ringIdx = 0
    this._vboWriteBytes = 0

    // Single static 16-bit quad index buffer shared across all particle buckets (eliminates per-frame EBO uploads)
    const quadIndices = new Uint16Array(MAX_PARTICLES * 6)
    for (let q = 0; q < MAX_PARTICLES; q++) {
      const vb = q * 4
      const ib = q * 6
      quadIndices[ib] = vb
      quadIndices[ib + 1] = vb + 1
      quadIndices[ib + 2] = vb + 2
      quadIndices[ib + 3] = vb
      quadIndices[ib + 4] = vb + 2
      quadIndices[ib + 5] = vb + 3
    }
    this._staticQuadEbo = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._staticQuadEbo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices, gl.STATIC_DRAW)

    // Tiny built-in procedural textures for raindrop splashes & puddle/water ripples (zero disk I/O)
    this._rainSplashTex = createProceduralTex(gl, 8, (x, y, s, out, idx) => {
      const dx = (x + 0.5) / s - 0.5
      const dy = (y + 0.5) / s - 0.5
      const d = Math.hypot(dx, dy)
      const a = Math.max(0, Math.min(1, 1.0 - d / 0.48))
      out[idx] = 225; out[idx + 1] = 240; out[idx + 2] = 255
      out[idx + 3] = Math.round(a * a * 225)
    })
    this._rainRippleTex = createProceduralTex(gl, 24, (x, y, s, out, idx) => {
      const dx = (x + 0.5) / s - 0.5
      const dy = (y + 0.5) / s - 0.5
      const d = Math.hypot(dx, dy)
      const ring = Math.max(0, 1.0 - Math.abs(d - 0.40) / 0.085)
      const inner = Math.max(0, 1.0 - Math.abs(d - 0.24) / 0.055) * 0.45
      const a = Math.min(1, Math.max(ring * ring, inner))
      out[idx] = 215; out[idx + 1] = 234; out[idx + 2] = 252
      out[idx + 3] = Math.round(a * 175)
    })
  }

  clear() {
    this.particles.length = 0
    this.soundCooldowns.clear()
    this._ambientNextFire?.clear()
  }

  clearAssetCaches() {
    this.effectCache.clear()
    this.clear()
  }

  dispose() {
    const gl = this.gl
    if (gl) {
      if (this._vboRing) {
        if (this._vboRing[0]) gl.deleteBuffer(this._vboRing[0])
        if (this._vboRing[1]) gl.deleteBuffer(this._vboRing[1])
      }
      if (this._staticQuadEbo) { gl.deleteBuffer(this._staticQuadEbo); this._staticQuadEbo = null }
      if (this._rainSplashTex?.texture) { gl.deleteTexture(this._rainSplashTex.texture); this._rainSplashTex = null }
      if (this._rainRippleTex?.texture) { gl.deleteTexture(this._rainRippleTex.texture); this._rainRippleTex = null }
      if (this.program) { gl.deleteProgram(this.program); this.program = null }
    }
    this._vboRing = [null, null]
    this._staticQuadEbo = null
    this.effectCache.clear()
    this.soundCooldowns.clear()
    this.particles.length = 0
  }

  _getRainBuiltinEffect(effectId) {
    if (effectId === 'rain_splash') {
      if (!this._rainSplashTex) return null
      return {
        id: 'rain_splash',
        textureEntry: this._rainSplashTex,
        texW: this._rainSplashTex.width,
        texH: this._rainSplashTex.height,
        additive: false,
        emissive: 0.55,
        numParticles: 2,
        offset: [0, 0, 0],
        halfDim: [0, 0, 0],
        dir: [0, 1, 0],
        coneSpread: 1.05,
        maxLifetime: [0.14, 0.24],
        initialSpeed: [1.3, 2.5],
        accel: [0, -14.0, 0],
        drag: 0.35,
        collisionEnabled: false,
        expireOnCollide: false,
        collisionDrag: 0,
        restitution: 0,
        halfW: 0.036,
        halfH: 0.036,
        sizeScale: [1.0, 0.35],
        facingMode: 'lookat_xyz',
        spinSpeedRange: null,
        staticUV: { u0: 0, v0: 0, u1: 1, v1: 1 },
        flipbook: null,
        tint: {
          type: 'gradient',
          stops: [
            { t: 0.0, rgba: [0.84, 0.91, 0.98, 0.72] },
            { t: 1.0, rgba: [0.76, 0.86, 0.96, 0.0] },
          ],
        },
      }
    }
    if (effectId === 'rain_ripple') {
      if (!this._rainRippleTex) return null
      return {
        id: 'rain_ripple',
        textureEntry: this._rainRippleTex,
        texW: this._rainRippleTex.width,
        texH: this._rainRippleTex.height,
        additive: false,
        emissive: 0.55,
        numParticles: 1,
        offset: [0, 0, 0],
        halfDim: [0, 0, 0],
        dir: [0, 1, 0],
        coneSpread: 0,
        maxLifetime: [0.38, 0.54],
        initialSpeed: 0,
        accel: [0, 0, 0],
        drag: 0,
        collisionEnabled: false,
        expireOnCollide: false,
        collisionDrag: 0,
        restitution: 0,
        halfW: 0.16,
        halfH: 0.16,
        sizeScale: [0.32, 1.95],
        facingMode: 'flat_ground',
        spinSpeedRange: null,
        staticUV: { u0: 0, v0: 0, u1: 1, v1: 1 },
        flipbook: null,
        tint: {
          type: 'gradient',
          stops: [
            { t: 0.0, rgba: [0.82, 0.91, 0.99, 0.68] },
            { t: 0.55, rgba: [0.76, 0.88, 0.98, 0.40] },
            { t: 1.0, rgba: [0.72, 0.84, 0.96, 0.0] },
          ],
        },
      }
    }
    return null
  }

  getCompiledEffect(effectId) {
    if (!effectId) return null
    if (this.effectCache.has(effectId)) return this.effectCache.get(effectId)

    if (effectId === 'rain_splash' || effectId === 'rain_ripple') {
      const builtin = this._getRainBuiltinEffect(effectId)
      if (builtin) this.effectCache.set(effectId, builtin)
      return builtin
    }

    const def = Registry.getParticle(effectId)
    if (!def) return null

    const c = def.components || {}
    const rateInst = c['velum:emitter_rate_instant'] || {}
    const shapePt = c['velum:emitter_shape_point']
    const shapeBox = c['velum:emitter_shape_box']
    const shape = shapeBox || shapePt || {}
    const lifeSpec = c['velum:particle_lifetime_expression'] || {}
    const initSpeed = c['velum:particle_initial_speed']
    const dyn = c['velum:particle_motion_dynamic'] || {}
    const col = c['velum:particle_motion_collision'] || {}
    const bb = c['velum:particle_appearance_billboard'] || {}
    const tintSpec = c['velum:particle_appearance_tinting'] || {}
    const uvSpec = bb.uv || {}
    const flip = uvSpec.flipbook || null

    const texEntry = this.atlas ? this.atlas.loadParticleTexture(def.texture) : null
    const texW = Math.max(1, Number(uvSpec.texture_width) || texEntry?.width || 16)
    const texH = Math.max(1, Number(uvSpec.texture_height) || texEntry?.height || 16)

    const sizeArr = Array.isArray(bb.size) ? bb.size : [Number(bb.size) || 0.12, Number(bb.size) || 0.12]
    const accel = Array.isArray(dyn.linear_acceleration) ? dyn.linear_acceleration : [0, 0, 0]
    const offset = Array.isArray(shape.offset) ? shape.offset : [0, 0, 0]
    const halfDim = shapeBox && Array.isArray(shapeBox.half_dimensions) ? shapeBox.half_dimensions : [0, 0, 0]

    const rawEmissive = tintSpec.emissive ?? def.emissive ?? c?.basic_render_parameters?.emissive
    const parsedEmissive = typeof rawEmissive === 'number' && Number.isFinite(rawEmissive)
      ? Math.max(0, Math.min(1, rawEmissive))
      : (def.material === 'particles_add' ? 1.0 : 0.25)
    const sizeScaleArr = Array.isArray(bb.size_scale) && bb.size_scale.length >= 2
      ? [Math.max(0.05, Number(bb.size_scale[0]) || 1), Math.max(0.05, Number(bb.size_scale[1]) || 1)]
      : null

    const compiled = {
      id: def.id,
      material: def.material || 'particles_alpha',
      additive: def.material === 'particles_add',
      emissive: parsedEmissive,
      textureEntry: texEntry,
      texW,
      texH,
      numParticles: rateInst.num_particles ?? 1,
      isBoxShape: Boolean(shapeBox),
      offset: [Number(offset[0]) || 0, Number(offset[1]) || 0, Number(offset[2]) || 0],
      halfDimensions: [Number(halfDim[0]) || 0, Number(halfDim[1]) || 0, Number(halfDim[2]) || 0],
      direction: shape.direction ?? 'outwards',
      upwardBias: Number(shape.upward_bias) || 0,
      coneSpread: shape.cone_spread !== undefined ? Math.max(0.05, Number(shape.cone_spread) || 0.5) : null,
      maxLifetime: lifeSpec.max_lifetime ?? 1.0,
      initialSpeed: initSpeed ?? 0,
      accel: [Number(accel[0]) || 0, Number(accel[1]) || 0, Number(accel[2]) || 0],
      drag: Math.max(0, Number(dyn.linear_drag_coefficient) || 0),
      collisionEnabled: Boolean(col.enabled),
      expireOnCollide: Boolean(col.expire_on_collide),
      id: effectId,
      collisionDrag: Math.max(0, Number(col.collision_drag) || 0),
      restitution: Math.max(0, Math.min(1, Number(col.coefficient_of_restitution) ?? 0.3)),
      halfW: (Number(sizeArr[0]) || 0.12) * 0.5,
      halfH: (Number(sizeArr[1]) || Number(sizeArr[0]) || 0.12) * 0.5,
      sizeScale: sizeScaleArr,
      facingMode: bb.facing_camera_mode || 'lookat_xyz',
      spinSpeedRange: bb.spin_speed !== undefined
        ? (Array.isArray(bb.spin_speed)
            ? [Number(bb.spin_speed[0]) * (Math.PI / 180), Number(bb.spin_speed[1]) * (Math.PI / 180)]
            : [Number(bb.spin_speed) * (Math.PI / 180), Number(bb.spin_speed) * (Math.PI / 180)])
        : null,
      staticUV: !flip ? {
        u0: (Number(uvSpec.uv?.[0]) || 0) / texW,
        v0: (Number(uvSpec.uv?.[1]) || 0) / texH,
        u1: ((Number(uvSpec.uv?.[0]) || 0) + (Number(uvSpec.uv_size?.[0]) || texW)) / texW,
        v1: ((Number(uvSpec.uv?.[1]) || 0) + (Number(uvSpec.uv_size?.[1]) || texH)) / texH,
      } : null,
      flipbook: flip ? {
        baseU: Number(flip.base_UV?.[0]) || 0,
        baseV: Number(flip.base_UV?.[1]) || 0,
        sizeU: Number(flip.size_UV?.[0]) || 16,
        sizeV: Number(flip.size_UV?.[1]) || 16,
        stepU: Number(flip.step_UV?.[0]) || 16,
        stepV: Number(flip.step_UV?.[1]) || 0,
        fps: Math.max(0.1, Number(flip.frames_per_second) || 8),
        maxFrame: Math.max(1, Math.floor(Number(flip.max_frame) || 1)),
        stretchToLifetime: Boolean(flip.stretch_to_lifetime),
        loop: Boolean(flip.loop),
        randomFrame: Boolean(flip.random_frame),
      } : null,
      tint: parseTintSpec(tintSpec.color),
    }

    this.effectCache.set(effectId, compiled)
    return compiled
  }

  spawnEffect(effectId, origin, options = {}) {
    const fx = this.getCompiledEffect(effectId)
    if (!fx || !origin) return 0

    const count = Math.max(1, Math.round(options.count ?? sampleRange(fx.numParticles, 1)))
    const optDir = Array.isArray(options.dir) && options.dir.length === 3 ? options.dir : null
    const coneSpread = options.coneSpread ?? fx.coneSpread
    const speedScale = Number.isFinite(options.speedScale) ? Math.max(0.1, options.speedScale) : 1.0
    const paletteLen = fx.tint.type === 'palette' ? fx.tint.colors.length : 1
    let spawned = 0

    for (let i = 0; i < count; i++) {
      let sx = origin[0] + fx.offset[0]
      let sy = origin[1] + fx.offset[1]
      let sz = origin[2] + fx.offset[2]
      let ox = 0
      let oy = 0
      let oz = 0

      if (fx.isBoxShape) {
        ox = (Math.random() * 2 - 1) * fx.halfDimensions[0]
        oy = (Math.random() * 2 - 1) * fx.halfDimensions[1]
        oz = (Math.random() * 2 - 1) * fx.halfDimensions[2]
        sx += ox
        sy += oy
        sz += oz
      }

      let dx, dy, dz
      if (optDir && coneSpread !== null && i < Math.floor(count * 0.72)) {
        const odLen = Math.hypot(optDir[0], optDir[1], optDir[2]) || 1
        const tx = optDir[0] / odLen
        const ty = optDir[1] / odLen
        const tz = optDir[2] / odLen
        dx = tx + (Math.random() * 2 - 1) * coneSpread
        dy = ty + (Math.random() * 2 - 1) * coneSpread + fx.upwardBias
        dz = tz + (Math.random() * 2 - 1) * coneSpread
      } else if (Array.isArray(fx.direction)) {
        dx = (Number(fx.direction[0]) || 0) + (Math.random() - 0.5) * 0.25
        dy = (Number(fx.direction[1]) || 0) + (Math.random() - 0.5) * 0.25
        dz = (Number(fx.direction[2]) || 0) + (Math.random() - 0.5) * 0.25
      } else if (fx.direction === 'inwards') {
        dx = -ox || (Math.random() - 0.5)
        dy = -oy || (Math.random() - 0.5)
        dz = -oz || (Math.random() - 0.5)
      } else {
        // Outwards or fallback spherical scatter
        const theta = Math.random() * Math.PI * 2
        const cosPhi = Math.random() * 2 - 1
        const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi))
        dx = sinPhi * Math.cos(theta)
        dy = cosPhi + fx.upwardBias
        dz = sinPhi * Math.sin(theta)
      }
      const dLen = Math.hypot(dx, dy, dz) || 1
      dx /= dLen; dy /= dLen; dz /= dLen

      let vx, vy, vz
      if (Array.isArray(fx.initialSpeed) && fx.initialSpeed.length === 3) {
        vx = (Number(fx.initialSpeed[0]) || 0) * speedScale
        vy = (Number(fx.initialSpeed[1]) || 0) * speedScale
        vz = (Number(fx.initialSpeed[2]) || 0) * speedScale
      } else {
        const spd = sampleRange(fx.initialSpeed, 0) * speedScale
        vx = dx * spd
        vy = dy * spd
        vz = dz * spd
      }

      const maxLife = Math.max(0.05, sampleRange(fx.maxLifetime, 1.0))
      const frameIdx = fx.flipbook?.randomFrame ? Math.floor(Math.random() * fx.flipbook.maxFrame) : 0
      const colorIdx = paletteLen > 1 ? Math.floor(Math.random() * paletteLen) : 0
      const angle = fx.spinSpeedRange ? Math.random() * Math.PI * 2 : 0
      const spinSpeed = fx.spinSpeedRange ? sampleRange(fx.spinSpeedRange, 0) : 0
      const sizeJitter = fx.sizeScale ? (0.82 + Math.random() * 0.38) : 1.0
      if (this.particles.length >= MAX_PARTICLES) {
        const slot = this._evictCursor % this.particles.length
        this._evictCursor = (slot + 1) % MAX_PARTICLES
        const p = this.particles[slot]
        p.fx = fx
        p.x = sx
        p.y = sy
        p.z = sz
        p.vx = vx
        p.vy = vy
        p.vz = vz
        p.age = 0
        p.maxLife = maxLife
        p.collided = false
        p.sleeping = false
        p.sleepSupportCheck = false
        p.sleepCheckTimer = 0
        p.frameIdx = frameIdx
        p.colorIdx = colorIdx
        p.angle = angle
        p.spinSpeed = spinSpeed
        p.sizeJitter = sizeJitter
      } else {
        this.particles.push({
          fx,
          x: sx,
          y: sy,
          z: sz,
          vx,
          vy,
          vz,
          age: 0,
          maxLife,
          collided: false,
          sleeping: false,
          sleepSupportCheck: false,
          sleepCheckTimer: 0,
          frameIdx,
          colorIdx,
          angle,
          spinSpeed,
          sizeJitter,
        })
      }
      spawned++
    }
    return spawned
  }

  getBlockEmitPosition(wx, wy, wz, meta, def, out = this._emitPos) {
    let sx = wx + 0.5
    let sy = wy + 0.5
    let sz = wz + 0.5

    if (def.emitOffset === 'wall_facing') {
      const facing = meta & 3
      const push = 0.24
      if (facing === 0) sz += push
      else if (facing === 1) sx -= push
      else if (facing === 2) sz -= push
      else sx += push
    } else if (Array.isArray(def.emitOffset) && def.emitOffset.length >= 3) {
      sx = wx + (Number(def.emitOffset[0]) || 0.5)
      sy = wy + (Number(def.emitOffset[1]) || 0.5)
      sz = wz + (Number(def.emitOffset[2]) || 0.5)
    } else if (def.hangsFromCeiling) {
      sy = wy + 0.34
    } else if (def.shape === 'pipe') {
      sy = wy + 0.42
    } else if (def.shape === 'power_box') {
      const facing = meta & 3
      const push = 0.24
      if (facing === 0) sz += push
      else if (facing === 1) sx -= push
      else if (facing === 2) sz -= push
      else sx += push
    } else if (def.shape === 'model') {
      sy = wy + 0.48
    } else if (def.emissive) {
      sy = wy + 0.02
    }
    out[0] = sx
    out[1] = sy
    out[2] = sz
    return out
  }

  rebuildChunkAmbients(chunk) {
    const out = []
    const maxY = typeof chunk.maxDataY === 'number' ? Math.min(CHUNK_HEIGHT - 1, chunk.maxDataY) : CHUNK_HEIGHT - 1
    if (maxY < 0) {
      chunk.ambientBlocks = out
      chunk.ambientDirty = false
      return
    }
    const data = chunk.data
    const W = CHUNK_WIDTH
    const D = CHUNK_DEPTH
    for (let ly = 0; ly <= maxY; ly++) {
      const yOff = ly << 8
      for (let lz = 0; lz < D; lz++) {
        const zOff = yOff + (lz << 4)
        for (let lx = 0; lx < W; lx++) {
          const id = data[zOff + lx]
          if (id !== 0 && Registry.hasBlockAmbient(id)) {
            out.push(lx, ly, lz, id)
          }
        }
      }
    }
    chunk.ambientBlocks = out
    chunk.ambientDirty = false
  }

  updateBlockAmbients(dt, world, playerPos, elapsedTime, audio = null, qualityScale = 1.0) {
    if (!world || !playerPos || dt <= 0) return
    const px = playerPos[0]
    const py = playerPos[1]
    const pz = playerPos[2]
    const pcx = Math.floor(px / 16)
    const pcz = Math.floor(pz / 16)
    const prevElapsed = Math.max(0, elapsedTime - dt)
    const maxDistSq = 22 * 22
    const maxSoundDistSq = 16 * 16
    let rebuiltThisFrame = 0

    // Prioritize the standing chunk before neighbors when pacing dirty ambient scans
    const standingChunk = world.getChunk(pcx, pcz)
    if (standingChunk?.ambientDirty) {
      this.rebuildChunkAmbients(standingChunk)
      rebuiltThisFrame++
    }

    for (let dcz = -1; dcz <= 1; dcz++) {
      for (let dcx = -1; dcx <= 1; dcx++) {
        const chunk = (dcx === 0 && dcz === 0) ? standingChunk : world.getChunk(pcx + dcx, pcz + dcz)
        if (!chunk) continue
        if (chunk.ambientDirty) {
          if (rebuiltThisFrame >= 1) continue
          this.rebuildChunkAmbients(chunk)
          rebuiltThisFrame++
        }
        const list = chunk.ambientBlocks
        if (!list || list.length === 0) continue

        const baseX = chunk.cx * 16
        const baseZ = chunk.cz * 16
        for (let i = 0; i < list.length; i += 4) {
          const lx = list[i]
          const ly = list[i + 1]
          const lz = list[i + 2]
          const id = list[i + 3]
          const wx = baseX + lx
          const wz = baseZ + lz

          const dx = wx + 0.5 - px
          const dy = ly + 0.5 - py
          const dz = wz + 0.5 - pz
          const distSq = dx * dx + dy * dy + dz * dz
          if (distSq > maxDistSq) continue

          const def = Registry.getBlock(id)
          if (!def) continue
          if (world.lightsOutActive && (def.flashing || def.lightsOutOff)) continue
          let meta = -1
          let spawnPos = null
          const getMeta = () => {
            if (meta === -1) meta = chunk.getMetaLocal(lx, ly, lz)
            return meta
          }
          if (typeof def.ambientOffBit === 'number' && (getMeta() & def.ambientOffBit) !== 0) continue
          const getSpawnPos = () => {
            if (!spawnPos) spawnPos = this.getBlockEmitPosition(wx, ly, wz, getMeta(), def, this._emitPos)
            return spawnPos
          }

          if (def.ambient_particle || def.ambient_sound) {
            const key = `${wx},${ly},${wz}`
            const baseInterval = Math.max(0.12, Number(def.ambient_interval) || 4.0)
            const hasMinMax = Number.isFinite(def.ambient_interval_min) && Number.isFinite(def.ambient_interval_max)
            const minInt = hasMinMax
              ? Math.max(0.12, Number(def.ambient_interval_min))
              : Math.max(0.12, baseInterval * (1.0 - Math.min(0.95, Math.max(0, Number(def.ambient_jitter) || 0.35))))
            const maxInt = hasMinMax
              ? Math.max(minInt, Number(def.ambient_interval_max))
              : Math.max(minInt, baseInterval * (1.0 + Math.min(4.0, Math.max(0, Number(def.ambient_jitter) || 0.35))))
            let nextFire = this._ambientNextFire.get(key)
            if (nextFire === undefined) {
              if (this._ambientNextFire.size > 4096) this._ambientNextFire.clear()
              const h = hashBlock3D(wx, ly, wz)
              const seedSpan = Math.max(0.12, maxInt)
              nextFire = elapsedTime + (h * 0.55 + Math.random() * 0.45) * seedSpan
              this._ambientNextFire.set(key, nextFire)
            }
            if (elapsedTime >= nextFire) {
              this._ambientNextFire.set(key, elapsedTime + minInt + Math.random() * (maxInt - minInt))
              const chance = Number.isFinite(def.ambient_chance) ? Math.max(0, Math.min(1, Number(def.ambient_chance))) : 1.0
              if (Math.random() <= chance) {
                const basePos = getSpawnPos()
                if (def.ambient_particle && (qualityScale >= 0.99 || Math.random() < qualityScale)) {
                  this.spawnEffect(def.ambient_particle, basePos)
                }

                if (def.ambient_sound && audio && distSq <= maxSoundDistSq) {
                  const soundChance = Number.isFinite(def.ambient_sound_chance) ? Math.max(0, Math.min(1, Number(def.ambient_sound_chance))) : 1.0
                  if (Math.random() <= soundChance) {
                    const lastPlay = this.soundCooldowns.get(def.ambient_sound) ?? -Infinity
                    const soundCooldown = Math.max(0.5, Number(def.ambient_sound_interval) || 0.75)
                    if (elapsedTime - lastPlay >= soundCooldown) {
                      this.soundCooldowns.set(def.ambient_sound, elapsedTime)
                      audio.play3D(def.ambient_sound, basePos, {
                        volume: 0.28,
                        refDistance: 2.2,
                        maxDistance: 15,
                        pitchMin: 0.90,
                        pitchMax: 1.12,
                      })
                    }
                  }
                }
              }
            }
          }

          if (Array.isArray(def.ambient_particles)) {
            for (let pIdx = 0; pIdx < def.ambient_particles.length; pIdx++) {
              const spec = def.ambient_particles[pIdx]
              if (!spec?.particle) continue
              const extraInterval = Math.max(0.12, Number(spec.interval) || 1.0)
              const hExtra = hashBlock3D(wx + (pIdx + 1) * 19, ly + (pIdx + 1) * 37, wz - (pIdx + 1) * 29)
              const effExtra = extraInterval * (0.85 + hExtra * 0.30)
              const offExtra = hExtra * effExtra
              const prevExtraSlot = Math.floor((prevElapsed + offExtra) / effExtra)
              const curExtraSlot = Math.floor((elapsedTime + offExtra) / effExtra)
              if (curExtraSlot > prevExtraSlot) {
                const basePos = getSpawnPos()
                const off = Array.isArray(spec.offset) ? spec.offset : null
                let emitPos = basePos
                if (off) {
                  const ox = Number(off[0]) || 0
                  const oy = Number(off[1]) || 0
                  const oz = Number(off[2]) || 0
                  const facing = def.directional ? (getMeta() & 3) : 0
                  let rx = ox
                  let rz = oz
                  if (facing === 1) {
                    rx = -oz
                    rz = ox
                  } else if (facing === 2) {
                    rx = -ox
                    rz = -oz
                  } else if (facing === 3) {
                    rx = oz
                    rz = -ox
                  }
                  const extra = this._extraEmitPos
                  extra[0] = basePos[0] + rx
                  extra[1] = basePos[1] + oy
                  extra[2] = basePos[2] + rz
                  emitPos = extra
                }
                if (qualityScale >= 0.99 || Math.random() < qualityScale) {
                  this.spawnEffect(spec.particle, emitPos)
                }
              }
            }
          }
        }
      }
    }
  }

  update(dt, world, playerPos = null, elapsedTime = 0, audio = null, particleQuality = 'high', dynamicOpts = null) {
    if (dt <= 0) return
    if (particleQuality === 'off') {
      if (this.particles.length > 0) this.particles.length = 0
      return
    }
    const qScale = particleQuality === 'low' ? 0.35 : (particleQuality === 'medium' ? 0.65 : 1.0)
    const isDynamic = Boolean(dynamicOpts?.isDynamic)
    const rainAmount = Number(dynamicOpts?.rainAmount) || 0

    if (world && playerPos) {
      this.updateBlockAmbients(dt, world, playerPos, elapsedTime, audio, qScale)
    }

    const hasWorld = Boolean(world)
    const hasFastInt = hasWorld && typeof world.getBlockInt === 'function'
    const hasIsSolidInt = hasWorld && typeof world.isSolidInt === 'function'
    let dragCacheCount = 0

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]
      p.age += dt
      if (p.age >= p.maxLife) {
        const last = this.particles.length - 1
        if (i !== last) this.particles[i] = this.particles[last]
        this.particles.pop()
        continue
      }

      const fx = p.fx
      if (p.sleeping) {
        if (p.sleepSupportCheck && hasWorld) {
          p.sleepCheckTimer -= dt
          if (p.sleepCheckTimer <= 0) {
            p.sleepCheckTimer = 0.25
            if (!isPointSolidFast(world, p.x, p.y - 0.08, p.z, hasFastInt, hasIsSolidInt)) {
              p.sleeping = false
              p.sleepSupportCheck = false
            }
          }
        }
        continue
      }

      p.vx += fx.accel[0] * dt
      p.vy += fx.accel[1] * dt
      p.vz += fx.accel[2] * dt

      const dragCoef = p.collided ? Math.max(fx.drag, fx.collisionDrag) : fx.drag
      if (dragCoef > 0) {
        let damp = -1
        for (let c = 0; c < dragCacheCount; c++) {
          if (_dragCoefCache[c] === dragCoef) {
            damp = _dampValCache[c]
            break
          }
        }
        if (damp < 0) {
          damp = Math.exp(-dragCoef * dt)
          if (dragCacheCount < DRAG_CACHE_CAP) {
            _dragCoefCache[dragCacheCount] = dragCoef
            _dampValCache[dragCacheCount] = damp
            dragCacheCount++
          }
        }
        p.vx *= damp
        p.vy *= damp
        p.vz *= damp
      }

      if (p.spinSpeed) {
        p.angle += p.spinSpeed * (p.collided ? 0.15 : 1.0) * dt
      }

      const nx = p.x + p.vx * dt
      const ny = p.y + p.vy * dt
      const nz = p.z + p.vz * dt

      if (fx.collisionEnabled && hasWorld) {
        let hit = false
        let hitYDown = false
        if (isPointSolidFast(world, nx, p.y, p.z, hasFastInt, hasIsSolidInt)) {
          p.vx = -p.vx * fx.restitution
          p.collided = true
          hit = true
        } else {
          p.x = nx
        }
        if (isPointSolidFast(world, p.x, ny, p.z, hasFastInt, hasIsSolidInt)) {
          if (ny < p.y && p.vy <= 0) hitYDown = true
          p.vy = -p.vy * fx.restitution
          p.collided = true
          hit = true
        } else {
          p.y = ny
        }
        if (isPointSolidFast(world, p.x, p.y, nz, hasFastInt, hasIsSolidInt)) {
          p.vz = -p.vz * fx.restitution
          p.collided = true
          hit = true
        } else {
          p.z = nz
        }
        let hitWater = false
        if (!hit && fx.id === 'rain_drop' && p.vy < 0 && isWaterAtFast(world, p.x, ny, p.z, hasFastInt)) {
          const waterSurfY = Math.floor(ny) + 0.895
          if (ny <= waterSurfY) {
            hit = true
            hitYDown = true
            hitWater = true
          }
        }
        if (hit && fx.expireOnCollide) {
          const isRainHit = fx.id === 'rain_drop' && hitYDown
          const impactX = p.x
          const impactZ = p.z
          const impactY = hitWater ? (Math.floor(ny) + 0.90) : (Math.floor(ny) + 1.02)
          const last = this.particles.length - 1
          if (i !== last) this.particles[i] = this.particles[last]
          this.particles.pop()
          if (isRainHit) {
            const splashCount = particleQuality === 'low' ? 1 : 2
            this.spawnEffect('rain_splash', [impactX, impactY, impactZ], { count: splashCount })
            const inDynamicPuddle = isDynamic && !hitWater && rainAmount > 0.08 && samplePuddleMaskJS(impactX, impactZ) > 0.20
            if (hitWater || inDynamicPuddle) {
              this.spawnEffect('rain_ripple', [impactX, impactY, impactZ], { count: 1 })
            }
          }
          continue
        }
        if (
          p.collided &&
          Math.abs(fx.accel[0]) < 0.01 &&
          Math.abs(fx.accel[2]) < 0.01 &&
          Math.abs(p.vx) < 0.03 &&
          Math.abs(p.vz) < 0.03 &&
          Math.abs(p.vy) < 0.04 &&
          ((hitYDown && fx.accel[1] <= 0) || Math.abs(fx.accel[1]) < 0.01)
        ) {
          p.sleeping = true
          p.sleepSupportCheck = hitYDown && fx.accel[1] < -0.01
          p.sleepCheckTimer = 0.25
          p.vx = 0
          p.vy = 0
          p.vz = 0
          p.spinSpeed = 0
        }
      } else {
        p.x = nx
        p.y = ny
        p.z = nz
      }
    }
  }

  computeParticleUV(fx, p, out = this._uvScratch) {
    if (!fx.flipbook) {
      return fx.staticUV || (out.u0 = 0, out.v0 = 0, out.u1 = 1, out.v1 = 1, out)
    }
    const fb = fx.flipbook
    let frame = 0
    if (fb.randomFrame) {
      frame = p.frameIdx || 0
    } else if (fb.stretchToLifetime) {
      frame = Math.min(fb.maxFrame - 1, Math.floor((p.age / p.maxLife) * fb.maxFrame))
    } else {
      const raw = Math.floor(p.age * fb.fps)
      frame = fb.loop ? (raw % fb.maxFrame) : Math.min(fb.maxFrame - 1, raw)
    }
    const px = fb.baseU + fb.stepU * frame
    const py = fb.baseV + fb.stepV * frame
    out.u0 = px / fx.texW
    out.v0 = py / fx.texH
    out.u1 = (px + fb.sizeU) / fx.texW
    out.v1 = (py + fb.sizeV) / fx.texH
    return out
  }

  render(projection, view, settings, fogColor = null, frustumPlanes = null) {
    if (!this.gl || !this.program || this.particles.length === 0 || settings?.particleQuality === 'off') return

    const gl = this.gl
    const far = Math.max(24, settings.renderDistance * 16 - 2)
    const near = Math.max(10, far - 34)
    const entDistMult = Math.max(0.5, Math.min(1.0, Number(settings?.entityDistance) || 1.0))
    const pFar = Math.max(16, far * entDistMult)
    const maxDistSq = (pFar + 2) * (pFar + 2)
    const maxQualityCap = settings?.particleQuality === 'low' ? 320 : (settings?.particleQuality === 'medium' ? 700 : MAX_PARTICLES)
    const camPos = extractCameraPos(view)
    const camX = camPos[0]
    const camZ = camPos[2]
    const fc = fogColor || [0.02, 0.022, 0.025]

    // Camera right & up axes in world space from view matrix rows
    const rx = view[0], ry = view[4], rz = view[8]
    const ux = view[1], uy = view[5], uz = view[9]
    const rHorizLen = Math.hypot(rx, rz) || 1
    const yRx = rx / rHorizLen
    const yRz = rz / rHorizLen

    // Bucket active particles by effect object (reusing map & arrays across frames)
    const buckets = this._buckets
    for (const bucket of buckets.values()) {
      bucket.list.length = 0
    }
    let hasVisible = false
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i]
      const fx = p.fx
      const texObj = fx.textureEntry
      if (!texObj) continue
      const dx = p.x - camX
      const dz = p.z - camZ
      if (dx * dx + dz * dz > maxDistSq) continue
      if (frustumPlanes && !isBoxInFrustum(frustumPlanes, p.x - fx.halfW, p.y - fx.halfH, p.z - fx.halfW, p.x + fx.halfW, p.y + fx.halfH, p.z + fx.halfW)) {
        continue
      }
      let bucket = buckets.get(fx)
      if (!bucket) {
        bucket = { additive: fx.additive, texture: texObj.texture, list: [] }
        buckets.set(fx, bucket)
      } else if (bucket.texture !== texObj.texture) {
        bucket.texture = texObj.texture
      }
      bucket.list.push(p)
      hasVisible = true
    }
    if (!hasVisible) return

    this._ringIdx = (this._ringIdx + 1) & 1
    this._vboWriteBytes = 0
    const ri = this._ringIdx
    const ringVbo = this._vboRing[ri]
    const quadEbo = this._staticQuadEbo
    if (!ringVbo || !quadEbo) return

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform1i(this.uTexture, 0)
    gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
    gl.uniform1f(this.uFogNear, near)
    gl.uniform1f(this.uFogFar, far)
    gl.uniform1f(this.uPosterize, settings.retroShader ? 1.0 : 0.0)

    gl.enable(gl.BLEND)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aColor)
    gl.enableVertexAttribArray(this.aEmissive)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quadEbo)

    const stride = FLOATS_PER_VERTEX * Float32Array.BYTES_PER_ELEMENT
    const rgba = this._rgbaScratch

    // Pass 0: alpha-blended particles, Pass 1: additive particles
    for (let pass = 0; pass < 2; pass++) {
      const wantAdd = pass === 1
      gl.blendFunc(gl.SRC_ALPHA, wantAdd ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA)
      gl.uniform1f(this.uAdditive, wantAdd ? 1.0 : 0.0)

      for (const bucket of buckets.values()) {
        if (bucket.additive !== wantAdd || bucket.list.length === 0) continue

        let vOff = 0
        let quadCount = 0
        const list = bucket.list
        const count = Math.min(maxQualityCap, list.length)

        for (let i = 0; i < count; i++) {
          const p = list[i]
          const fx = p.fx
          const lifeFrac = Math.max(0, Math.min(1, p.age / p.maxLife))
          const sCurve = fx.sizeScale
            ? (fx.sizeScale[0] + (fx.sizeScale[1] - fx.sizeScale[0]) * lifeFrac) * (p.sizeJitter || 1)
            : 1.0
          const hw = fx.halfW * sCurve
          const hh = fx.halfH * sCurve
          const isFlatGround = fx.facingMode === 'flat_ground'
          const isYOnly = fx.facingMode === 'lookat_y'
          const baseRx = isFlatGround ? 1 : (isYOnly ? yRx : rx)
          const baseRy = isFlatGround ? 0 : (isYOnly ? 0 : ry)
          const baseRz = isFlatGround ? 0 : (isYOnly ? yRz : rz)
          const baseUx = isFlatGround ? 0 : (isYOnly ? 0 : ux)
          const baseUy = isFlatGround ? 0 : (isYOnly ? 1 : uy)
          const baseUz = isFlatGround ? 1 : (isYOnly ? 0 : uz)

          let ax, ay, az, bx, by, bz
          if (p.spinSpeed || p.angle) {
            const cosA = Math.cos(p.angle || 0)
            const sinA = Math.sin(p.angle || 0)
            const flutter = 0.55 + 0.45 * Math.abs(Math.cos((p.angle || 0) * 1.3))
            const fw = hw * flutter
            ax = (baseRx * cosA + baseUx * sinA) * fw
            ay = (baseRy * cosA + baseUy * sinA) * fw
            az = (baseRz * cosA + baseUz * sinA) * fw
            bx = (-baseRx * sinA + baseUx * cosA) * hh
            by = (-baseRy * sinA + baseUy * cosA) * hh
            bz = (-baseRz * sinA + baseUz * cosA) * hh
          } else {
            ax = baseRx * hw
            ay = baseRy * hw
            az = baseRz * hw
            bx = baseUx * hh
            by = baseUy * hh
            bz = baseUz * hh
          }

          evalTint(fx.tint, p.age / p.maxLife, p.colorIdx || 0, rgba)
          const uv = this.computeParticleUV(fx, p)
          const em = fx.emissive
          const verts = this._vertScratch

          // Bottom-left
          verts[vOff++] = p.x - ax - bx; verts[vOff++] = p.y - ay - by; verts[vOff++] = p.z - az - bz
          verts[vOff++] = uv.u0; verts[vOff++] = uv.v1
          verts[vOff++] = rgba[0]; verts[vOff++] = rgba[1]; verts[vOff++] = rgba[2]; verts[vOff++] = rgba[3]
          verts[vOff++] = em
          // Bottom-right
          verts[vOff++] = p.x + ax - bx; verts[vOff++] = p.y + ay - by; verts[vOff++] = p.z + az - bz
          verts[vOff++] = uv.u1; verts[vOff++] = uv.v1
          verts[vOff++] = rgba[0]; verts[vOff++] = rgba[1]; verts[vOff++] = rgba[2]; verts[vOff++] = rgba[3]
          verts[vOff++] = em
          // Top-right
          verts[vOff++] = p.x + ax + bx; verts[vOff++] = p.y + ay + by; verts[vOff++] = p.z + az + bz
          verts[vOff++] = uv.u1; verts[vOff++] = uv.v0
          verts[vOff++] = rgba[0]; verts[vOff++] = rgba[1]; verts[vOff++] = rgba[2]; verts[vOff++] = rgba[3]
          verts[vOff++] = em
          // Top-left
          verts[vOff++] = p.x - ax + bx; verts[vOff++] = p.y - ay + by; verts[vOff++] = p.z - az + bz
          verts[vOff++] = uv.u0; verts[vOff++] = uv.v0
          verts[vOff++] = rgba[0]; verts[vOff++] = rgba[1]; verts[vOff++] = rgba[2]; verts[vOff++] = rgba[3]
          verts[vOff++] = em

          quadCount++
        }

        if (quadCount <= 0 || vOff <= 0) continue
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, bucket.texture)
        const vView = this._vertScratch.subarray(0, vOff)
        let vByteOff = this._vboWriteBytes
        let vCap = this._vboCaps[ri]
        gl.bindBuffer(gl.ARRAY_BUFFER, ringVbo)
        if (vByteOff + vView.byteLength > vCap) {
          vByteOff = 0
          vCap = Math.max(vView.byteLength * 2, vCap * 2, 32768)
          this._vboCaps[ri] = vCap
          gl.bufferData(gl.ARRAY_BUFFER, vCap, gl.DYNAMIC_DRAW)
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, vByteOff, vView)
        gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, vByteOff)
        gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, vByteOff + 3 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this.aColor, 4, gl.FLOAT, false, stride, vByteOff + 5 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this.aEmissive, 1, gl.FLOAT, false, stride, vByteOff + 9 * Float32Array.BYTES_PER_ELEMENT)
        this._vboWriteBytes = vByteOff + vView.byteLength
        gl.drawElements(gl.TRIANGLES, quadCount * 6, gl.UNSIGNED_SHORT, 0)
      }
    }

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aColor)
    gl.disableVertexAttribArray(this.aEmissive)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.enable(gl.CULL_FACE)
    gl.depthMask(true)
  }
}
