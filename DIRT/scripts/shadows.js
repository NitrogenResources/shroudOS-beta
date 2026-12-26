import { createProgram, createTexture2D } from './gl_utils.js'
import { worldGroundHeightAt } from './physics.js'

const MAX_SHADOW_DROP = 6.5
const LIGHT_SLOPE_X = 0.22
const LIGHT_SLOPE_Z = 0.18

const SHADOW_MESH_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;

  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  uniform float uPlaneY;
  uniform vec2 uLightSlope;

  varying vec2 vUV;
  varying float vFogDepth;

  void main() {
    vec4 wp = uModel * vec4(aPosition, 1.0);
    float h = max(0.0, wp.y - uPlaneY);
    vec3 sp = vec3(
      wp.x - h * uLightSlope.x,
      uPlaneY + 0.011 + min(h, 5.0) * 0.00035,
      wp.z - h * uLightSlope.y
    );
    vec4 mv = uView * vec4(sp, 1.0);
    vUV = aUV;
    vFogDepth = -mv.z;
    gl_Position = uProjection * mv;
  }
`

const SHADOW_MESH_FS = `
  precision mediump float;
  varying vec2 vUV;
  varying float vFogDepth;

  uniform sampler2D uTex;
  uniform float uUseTexAlpha;
  uniform vec4 uShadowColor;
  uniform float uFogNear;
  uniform float uFogFar;

  void main() {
    if (uUseTexAlpha > 0.5) {
      if (texture2D(uTex, vUV).a < 0.1) discard;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
    float alpha = uShadowColor.a * fogFactor;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(uShadowColor.rgb, alpha);
  }
`

const SHADOW_BASIC_VS = `
  attribute vec3 aPos;
  attribute vec2 aLocal;
  attribute float aAlpha;

  uniform mat4 uProjection;
  uniform mat4 uView;

  varying vec2 vLocal;
  varying float vAlpha;
  varying float vFogDepth;

  void main() {
    vec4 mv = uView * vec4(aPos, 1.0);
    vLocal = aLocal;
    vAlpha = aAlpha;
    vFogDepth = -mv.z;
    gl_Position = uProjection * mv;
  }
`

const SHADOW_BASIC_FS = `
  precision mediump float;
  varying vec2 vLocal;
  varying float vAlpha;
  varying float vFogDepth;

  uniform sampler2D uBlobTex;
  uniform float uFogNear;
  uniform float uFogFar;

  void main() {
    vec2 uv = vLocal * 0.5 + 0.5;
    float blob = texture2D(uBlobTex, uv).a;
    float fogFactor = clamp((uFogFar - vFogDepth) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
    float alpha = vAlpha * blob * fogFactor;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
  }
`

export function normalizeShadowQuality(rawQuality) {
  if (rawQuality === 'off' || rawQuality === false) return 'off'
  if (rawQuality === 'basic' || rawQuality === 'low') return 'basic'
  return 'high'
}

export function computeShadowAlpha(heightAbove, baseOpacity = 0.42, inWater = false) {
  const h = Math.max(0, Number(heightAbove) || 0)
  if (h >= MAX_SHADOW_DROP) return 0
  const factor = Math.max(0, 1 - h / MAX_SHADOW_DROP)
  const faded = baseOpacity * Math.pow(factor, 1.15) * (inWater ? 0.65 : 1.0)
  return faded > 0.005 ? faded : 0
}

export function getBasicShadowMetrics(x, feetY, z, floorY, baseRadiusX = 0.42, baseRadiusZ = baseRadiusX) {
  const gap = Math.max(0, feetY - floorY)
  const scale = Math.max(0.45, 1.0 - (gap / MAX_SHADOW_DROP) * 0.42)
  return {
    cx: x - gap * 0.12,
    cy: floorY + 0.012,
    cz: z - gap * 0.10,
    rx: baseRadiusX * scale,
    rz: baseRadiusZ * scale,
  }
}

export function findShadowFloorY(world, x, feetY, z, sampleHw = 0.28, requireCenterSupport = false) {
  if (!world || typeof world.getCollisionBoxes !== 'function') return null
  if (!Number.isFinite(x) || !Number.isFinite(feetY) || !Number.isFinite(z)) return null
  const hw = requireCenterSupport ? 0.08 : Math.max(0.16, Math.min(0.68, Number(sampleHw) || 0.28))
  const floorY = worldGroundHeightAt(world, x, feetY - MAX_SHADOW_DROP, z, hw, MAX_SHADOW_DROP + 0.28, feetY + 0.18, 0.01)
  if (!Number.isFinite(floorY) || floorY === -Infinity) return null
  const gap = feetY - floorY
  if (gap < -0.35 || gap > MAX_SHADOW_DROP) return null
  return floorY
}

function buildRadialBlobRGBA(size = 64) {
  const data = new Uint8Array(size * size * 4)
  const half = (size - 1) * 0.5
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half
      const dy = (y - half) / half
      const dist = Math.hypot(dx, dy)
      const falloff = dist >= 1 ? 0 : Math.pow(Math.max(0, 1 - dist), 1.45)
      const idx = (y * size + x) * 4
      data[idx + 0] = 0
      data[idx + 1] = 0
      data[idx + 2] = 0
      data[idx + 3] = Math.round(falloff * 255)
    }
  }
  return data
}

export class EntityShadowRenderer {
  constructor(gl) {
    this.gl = gl
    this.meshProgram = createProgram(gl, SHADOW_MESH_VS, SHADOW_MESH_FS)
    this.meshAPos = gl.getAttribLocation(this.meshProgram, 'aPosition')
    this.meshAUV = gl.getAttribLocation(this.meshProgram, 'aUV')
    this.meshUProjection = gl.getUniformLocation(this.meshProgram, 'uProjection')
    this.meshUView = gl.getUniformLocation(this.meshProgram, 'uView')
    this.meshUModel = gl.getUniformLocation(this.meshProgram, 'uModel')
    this.meshUPlaneY = gl.getUniformLocation(this.meshProgram, 'uPlaneY')
    this.meshULightSlope = gl.getUniformLocation(this.meshProgram, 'uLightSlope')
    this.meshUTex = gl.getUniformLocation(this.meshProgram, 'uTex')
    this.meshUUseTexAlpha = gl.getUniformLocation(this.meshProgram, 'uUseTexAlpha')
    this.meshUShadowColor = gl.getUniformLocation(this.meshProgram, 'uShadowColor')
    this.meshUFogNear = gl.getUniformLocation(this.meshProgram, 'uFogNear')
    this.meshUFogFar = gl.getUniformLocation(this.meshProgram, 'uFogFar')

    this.basicProgram = createProgram(gl, SHADOW_BASIC_VS, SHADOW_BASIC_FS)
    this.basicAPos = gl.getAttribLocation(this.basicProgram, 'aPos')
    this.basicALocal = gl.getAttribLocation(this.basicProgram, 'aLocal')
    this.basicAAlpha = gl.getAttribLocation(this.basicProgram, 'aAlpha')
    this.basicUProjection = gl.getUniformLocation(this.basicProgram, 'uProjection')
    this.basicUView = gl.getUniformLocation(this.basicProgram, 'uView')
    this.basicUBlobTex = gl.getUniformLocation(this.basicProgram, 'uBlobTex')
    this.basicUFogNear = gl.getUniformLocation(this.basicProgram, 'uFogNear')
    this.basicUFogFar = gl.getUniformLocation(this.basicProgram, 'uFogFar')

    this.basicVbo = gl.createBuffer()
    this.basicEbo = gl.createBuffer()
    this._basicCapQuads = 0
    this._basicVerts = new Float32Array(0)
    this._basicIndices = new Uint16Array(0)
    this._basicCount = 0
    this._ensureBasicCapacity(64)

    this.blobTex = createTexture2D(gl, 64, 64, buildRadialBlobRGBA(64), {
      filter: gl.LINEAR,
      wrap: gl.CLAMP_TO_EDGE,
    })

    // Cache stencil support once at startup instead of querying gl.getParameter() every frame/shadow
    this._defaultHasStencil = (gl.getParameter(gl.STENCIL_BITS) || 0) > 0
    this._frameHasStencil = this._defaultHasStencil

    // Pooled frame batching state so entities/mobs/players don't thrash GL state inline
    this._batching = false
    this._frameProjection = null
    this._frameView = null
    this._frameNear = 10
    this._frameFar = 64
    this._texIdMap = new WeakMap()
    this._nextTexId = 1
    this._meshPool = []
    this._meshCount = 0
    this._meshOrder = []
    this._cmpMeshOrder = (a, b) => this._meshPool[a].texId - this._meshPool[b].texId
    this._floorCacheFrameArr = new Int32Array(512)
    this._floorCacheFrameArr.fill(-999999)
    this._floorCacheQx = new Int32Array(512)
    this._floorCacheQy = new Int32Array(512)
    this._floorCacheQz = new Int32Array(512)
    this._floorCacheQh = new Int32Array(512)
    this._floorCacheY = new Float64Array(512)
    this._floorCacheWorld = null
    this._floorCacheFrame = 0
    this._frameCamX = 0
    this._frameCamY = 0
    this._frameCamZ = 0
    this._hasFrameCam = false
  }

  _getCachedFloorY(world, x, feetY, z, sampleHw, requireCenterSupport = false) {
    if (world !== this._floorCacheWorld) {
      this._floorCacheFrameArr.fill(-999999)
      this._floorCacheWorld = world
    }
    const qx = Math.floor(x * 4) | 0
    const qy = Math.floor(feetY * 4) | 0
    const qz = Math.floor(z * 4) | 0
    const qh = requireCenterSupport ? -1 : (Math.round((Number(sampleHw) || 0.28) * 8) | 0)
    const slot = ((qx * 73856093) ^ (qy * 19349663) ^ (qz * 83492791) ^ (qh * 2654435761)) & 511
    if (
      (this._floorCacheFrame - this._floorCacheFrameArr[slot]) < 16 &&
      this._floorCacheQx[slot] === qx &&
      this._floorCacheQy[slot] === qy &&
      this._floorCacheQz[slot] === qz &&
      this._floorCacheQh[slot] === qh
    ) {
      return this._floorCacheY[slot]
    }
    const y = findShadowFloorY(world, x, feetY, z, sampleHw, requireCenterSupport)
    this._floorCacheFrameArr[slot] = this._floorCacheFrame
    this._floorCacheQx[slot] = qx
    this._floorCacheQy[slot] = qy
    this._floorCacheQz[slot] = qz
    this._floorCacheQh[slot] = qh
    this._floorCacheY[slot] = y
    return y
  }

  _isFarForMeshShadow(x, y, z, maxDistSq) {
    if (!this._hasFrameCam) return false
    const dx = x - this._frameCamX
    const dy = y - this._frameCamY
    const dz = z - this._frameCamZ
    return (dx * dx + dy * dy + dz * dz) > maxDistSq
  }

  _getTexId(tex) {
    if (!tex) return 0
    let id = this._texIdMap.get(tex)
    if (id === undefined) {
      id = this._nextTexId++
      this._texIdMap.set(tex, id)
    }
    return id
  }

  _ensureBasicCapacity(needQuads) {
    if (needQuads <= this._basicCapQuads) return
    const nextCap = Math.min(16380, Math.max(64, needQuads, this._basicCapQuads * 2))
    if (nextCap <= this._basicCapQuads) return
    const prevIdx = this._basicIndices
    const nextVerts = new Float32Array(nextCap * 24) // 4 verts * 6 floats
    if (this._basicCount > 0) {
      nextVerts.set(this._basicVerts.subarray(0, this._basicCount * 24))
    }
    const nextIndices = new Uint16Array(nextCap * 6)
    for (let q = 0; q < nextCap; q++) {
      const vi = q * 4
      const ii = q * 6
      nextIndices[ii + 0] = vi + 0
      nextIndices[ii + 1] = vi + 1
      nextIndices[ii + 2] = vi + 2
      nextIndices[ii + 3] = vi + 0
      nextIndices[ii + 4] = vi + 2
      nextIndices[ii + 5] = vi + 3
    }
    this._basicCapQuads = nextCap
    this._basicVerts = nextVerts
    this._basicIndices = nextIndices
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.basicVbo)
    gl.bufferData(gl.ARRAY_BUFFER, nextVerts.byteLength, gl.DYNAMIC_DRAW)
    if (!prevIdx || prevIdx.length !== nextIndices.length) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.basicEbo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, nextIndices, gl.STATIC_DRAW)
    }
  }

  _pushBasicQuad(x, feetY, z, floorY, alpha, radiusX, radiusZ) {
    if (this._basicCount >= 16380) return
    if (this._basicCount >= this._basicCapQuads) {
      this._ensureBasicCapacity(this._basicCount + 1)
    }
    const m = getBasicShadowMetrics(x, feetY, z, floorY, radiusX, radiusZ)
    const v = this._basicVerts
    const o = this._basicCount * 24
    const cy = m.cy
    const x0 = m.cx - m.rx
    const x1 = m.cx + m.rx
    const z0 = m.cz - m.rz
    const z1 = m.cz + m.rz

    // v0: (-1, -1)
    v[o + 0] = x0; v[o + 1] = cy; v[o + 2] = z0; v[o + 3] = -1; v[o + 4] = -1; v[o + 5] = alpha
    // v1: (1, -1)
    v[o + 6] = x1; v[o + 7] = cy; v[o + 8] = z0; v[o + 9] = 1; v[o + 10] = -1; v[o + 11] = alpha
    // v2: (1, 1)
    v[o + 12] = x1; v[o + 13] = cy; v[o + 14] = z1; v[o + 15] = 1; v[o + 16] = 1; v[o + 17] = alpha
    // v3: (-1, 1)
    v[o + 18] = x0; v[o + 19] = cy; v[o + 20] = z1; v[o + 21] = -1; v[o + 22] = 1; v[o + 23] = alpha
    this._basicCount++
  }

  _pushMeshDraw(meshObj, matrix, texture, planeY, alpha, stride) {
    if (!meshObj || meshObj.indexCount <= 0 || !matrix) return
    const idx = this._meshCount++
    let slot = this._meshPool[idx]
    if (!slot) {
      slot = {
        vbo: null,
        ebo: null,
        indexCount: 0,
        indexType16: false,
        stride: 24,
        texture: null,
        texId: 0,
        planeY: 0,
        alpha: 0,
        mat: new Float32Array(16),
      }
      this._meshPool[idx] = slot
    }
    slot.vbo = meshObj.vbo
    slot.ebo = meshObj.ebo
    slot.indexCount = meshObj.indexCount
    slot.indexType16 = Boolean(meshObj.indexType16)
    slot.stride = stride
    slot.texture = texture || null
    slot.texId = this._getTexId(slot.texture)
    slot.planeY = planeY
    slot.alpha = alpha
    slot.mat.set(matrix)
  }

  beginFrame(projection, view, near = 10, far = 64, hasStencil = undefined) {
    this._batching = true
    this._frameProjection = projection
    this._frameView = view
    this._frameNear = near
    this._frameFar = far
    this._frameHasStencil = hasStencil === undefined ? this._defaultHasStencil : Boolean(hasStencil)
    this._basicCount = 0
    this._meshCount = 0
    this._floorCacheFrame++
    if (view && view.length >= 16) {
      const tx = view[12], ty = view[13], tz = view[14]
      this._frameCamX = -(view[0] * tx + view[1] * ty + view[2] * tz)
      this._frameCamY = -(view[4] * tx + view[5] * ty + view[6] * tz)
      this._frameCamZ = -(view[8] * tx + view[9] * ty + view[10] * tz)
      this._hasFrameCam = true
    } else {
      this._hasFrameCam = false
    }
  }

  flushFrame() {
    if (!this._batching) return
    this._batching = false
    const basicCount = this._basicCount
    const meshCount = this._meshCount
    this._basicCount = 0
    this._meshCount = 0
    if (basicCount === 0 && meshCount === 0) return

    const gl = this.gl
    const projection = this._frameProjection
    const view = this._frameView
    const near = this._frameNear
    const far = this._frameFar

    if (basicCount > 0) {
      this._drawBasicBatch(gl, projection, view, near, far, basicCount, this._frameHasStencil)
    }
    if (meshCount > 0) {
      this._drawMeshBatch(gl, projection, view, near, far, meshCount, this._frameHasStencil)
    }

    gl.disable(gl.STENCIL_TEST)
    gl.stencilMask(0xff)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.enable(gl.CULL_FACE)
  }

  _drawBasicBatch(gl, projection, view, near, far, quadCount, hasStencil = this._defaultHasStencil) {
    this._beginBlendState(gl, false, hasStencil)
    gl.useProgram(this.basicProgram)
    gl.uniformMatrix4fv(this.basicUProjection, false, projection)
    gl.uniformMatrix4fv(this.basicUView, false, view)
    gl.uniform1f(this.basicUFogNear, near)
    gl.uniform1f(this.basicUFogFar, far)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.blobTex)
    gl.uniform1i(this.basicUBlobTex, 0)

    const floatCount = quadCount * 24
    const stride = 6 * Float32Array.BYTES_PER_ELEMENT
    gl.bindBuffer(gl.ARRAY_BUFFER, this.basicVbo)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._basicVerts.subarray(0, floatCount))
    if (this.basicAPos >= 0) {
      gl.enableVertexAttribArray(this.basicAPos)
      gl.vertexAttribPointer(this.basicAPos, 3, gl.FLOAT, false, stride, 0)
    }
    if (this.basicALocal >= 0) {
      gl.enableVertexAttribArray(this.basicALocal)
      gl.vertexAttribPointer(this.basicALocal, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
    }
    if (this.basicAAlpha >= 0) {
      gl.enableVertexAttribArray(this.basicAAlpha)
      gl.vertexAttribPointer(this.basicAAlpha, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.basicEbo)
    gl.drawElements(gl.TRIANGLES, quadCount * 6, gl.UNSIGNED_SHORT, 0)

    if (this.basicAPos >= 0) gl.disableVertexAttribArray(this.basicAPos)
    if (this.basicALocal >= 0) gl.disableVertexAttribArray(this.basicALocal)
    if (this.basicAAlpha >= 0) gl.disableVertexAttribArray(this.basicAAlpha)
  }

  _drawMeshBatch(gl, projection, view, near, far, count, hasStencil) {
    const order = this._meshOrder
    for (let i = 0; i < count; i++) {
      order[i] = i
    }
    if (order.length > count) order.length = count
    if (count > 1) {
      order.sort(this._cmpMeshOrder)
    }

    this._beginBlendState(gl, true, hasStencil)
    gl.useProgram(this.meshProgram)
    gl.uniformMatrix4fv(this.meshUProjection, false, projection)
    gl.uniformMatrix4fv(this.meshUView, false, view)
    gl.uniform2f(this.meshULightSlope, LIGHT_SLOPE_X, LIGHT_SLOPE_Z)
    gl.uniform1f(this.meshUFogNear, near)
    gl.uniform1f(this.meshUFogFar, far)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform1i(this.meshUTex, 0)

    if (this.meshAPos >= 0) gl.enableVertexAttribArray(this.meshAPos)
    if (this.meshAUV >= 0) gl.enableVertexAttribArray(this.meshAUV)

    let boundTex = undefined
    let boundUseAlpha = -1
    let boundPlaneY = NaN
    let boundAlpha = NaN
    let boundVbo = null
    let boundEbo = null
    let boundStride = 0

    for (let i = 0; i < count; i++) {
      const slot = this._meshPool[order[i]]
      if (slot.texture !== boundTex) {
        boundTex = slot.texture
        if (boundTex) {
          gl.bindTexture(gl.TEXTURE_2D, boundTex)
          if (boundUseAlpha !== 1) {
            boundUseAlpha = 1
            gl.uniform1f(this.meshUUseTexAlpha, 1.0)
          }
        } else if (boundUseAlpha !== 0) {
          boundUseAlpha = 0
          gl.uniform1f(this.meshUUseTexAlpha, 0.0)
        }
      }
      if (slot.planeY !== boundPlaneY) {
        boundPlaneY = slot.planeY
        gl.uniform1f(this.meshUPlaneY, boundPlaneY)
      }
      if (slot.alpha !== boundAlpha) {
        boundAlpha = slot.alpha
        gl.uniform4f(this.meshUShadowColor, 0.0, 0.0, 0.0, boundAlpha)
      }
      gl.uniformMatrix4fv(this.meshUModel, false, slot.mat)
      if (slot.vbo !== boundVbo || slot.stride !== boundStride) {
        boundVbo = slot.vbo
        boundStride = slot.stride
        gl.bindBuffer(gl.ARRAY_BUFFER, boundVbo)
        if (this.meshAPos >= 0) gl.vertexAttribPointer(this.meshAPos, 3, gl.FLOAT, false, boundStride, 0)
        if (this.meshAUV >= 0) gl.vertexAttribPointer(this.meshAUV, 2, gl.FLOAT, false, boundStride, 3 * Float32Array.BYTES_PER_ELEMENT)
      }
      if (slot.ebo !== boundEbo) {
        boundEbo = slot.ebo
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, boundEbo)
      }
      gl.drawElements(gl.TRIANGLES, slot.indexCount, slot.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)
    }

    if (this.meshAPos >= 0) gl.disableVertexAttribArray(this.meshAPos)
    if (this.meshAUV >= 0) gl.disableVertexAttribArray(this.meshAUV)
  }

  _beginBlendState(gl, useStencil, hasStencil = this._defaultHasStencil) {
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(-1.5, -2.0)

    if (hasStencil) {
      gl.enable(gl.STENCIL_TEST)
      if (useStencil) {
        // Test exact terrain bit 0x80 and increment to 0x81 to reject void/sky (0x00) and prevent overlap darkening
        gl.stencilMask(0xff)
        gl.stencilFunc(gl.EQUAL, 0x80, 0xff)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR)
      } else {
        // Basic blob shadows clip to terrain bit 0x80 without modifying the stencil buffer
        gl.stencilMask(0x00)
        gl.stencilFunc(gl.EQUAL, 0x80, 0x80)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
      }
    } else {
      gl.disable(gl.STENCIL_TEST)
    }
  }

  _restoreCallerState(gl, restore, activeAttribs) {
    if (Array.isArray(activeAttribs)) {
      for (let i = 0; i < activeAttribs.length; i++) {
        if (activeAttribs[i] >= 0) gl.disableVertexAttribArray(activeAttribs[i])
      }
    }
    gl.disable(gl.STENCIL_TEST)
    gl.stencilMask(0xff)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    if (restore?.cullFace) {
      gl.enable(gl.CULL_FACE)
    } else {
      gl.disable(gl.CULL_FACE)
    }
    if (restore?.program) {
      gl.useProgram(restore.program)
    }
    if (Array.isArray(restore?.attribs)) {
      for (let i = 0; i < restore.attribs.length; i++) {
        if (restore.attribs[i] >= 0) gl.enableVertexAttribArray(restore.attribs[i])
      }
    }
    if (restore?.texture !== undefined) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, restore.texture)
    }
  }

  _drawBasicShadow(gl, opts, floorY, alpha) {
    const prevCount = this._basicCount
    this._basicCount = 0
    this._pushBasicQuad(
      opts.x,
      opts.feetY,
      opts.z,
      floorY,
      alpha,
      opts.basicRadiusX ?? 0.42,
      opts.basicRadiusZ ?? opts.basicRadiusX ?? 0.42
    )
    if (this._basicCount > 0) {
      this._drawBasicBatch(gl, opts.projection, opts.view, opts.near ?? 10, opts.far ?? 64, this._basicCount)
    }
    this._basicCount = prevCount
    this._restoreCallerState(gl, opts.restore, null)
  }

  renderRigShadow(opts) {
    const quality = normalizeShadowQuality(opts?.quality)
    if (quality === 'off' || !opts?.world) return false
    const hasStencil = this._batching ? this._frameHasStencil : this._defaultHasStencil
    const floorY = this._getCachedFloorY(opts.world, opts.x, opts.feetY, opts.z, opts.sampleHw, !hasStencil)
    if (floorY === null) return false

    const heightAbove = Math.max(0, opts.feetY - floorY)
    const defaultOpacity = quality === 'basic' ? 0.44 : 0.38
    const alpha = computeShadowAlpha(heightAbove, opts.baseAlpha ?? defaultOpacity, Boolean(opts.inWater))
    if (alpha <= 0.005) return false

    const farFallback = this._batching && this._isFarForMeshShadow(opts.x, opts.feetY, opts.z, 676) // 26m
    const useBasic = quality === 'basic' || farFallback || !Array.isArray(opts.boneBuffers) || opts.boneBuffers.length === 0
    if (this._batching) {
      if (useBasic) {
        this._pushBasicQuad(
          opts.x,
          opts.feetY,
          opts.z,
          floorY,
          alpha,
          opts.basicRadiusX ?? 0.42,
          opts.basicRadiusZ ?? opts.basicRadiusX ?? 0.42
        )
        return false
      }
      const stride = opts.stride || 6 * Float32Array.BYTES_PER_ELEMENT
      const baseTex = opts.texture || null
      const hiddenBones = opts.hiddenBones || null
      for (let b = 0; b < opts.boneBuffers.length; b++) {
        const bb = opts.boneBuffers[b]
        if (!bb || bb.indexCount <= 0 || !bb.bone?.worldMatrix) continue
        if (hiddenBones && hiddenBones.has(bb.bone.name)) continue
        this._pushMeshDraw(bb, bb.bone.worldMatrix, baseTex, floorY, alpha, stride)
      }
      if (opts.extraMesh && opts.extraMatrix) {
        this._pushMeshDraw(opts.extraMesh, opts.extraMatrix, opts.extraTex || null, floorY, alpha, stride)
      }
      if (Array.isArray(opts.extraMeshes)) {
        for (let ei = 0; ei < opts.extraMeshes.length; ei++) {
          const em = opts.extraMeshes[ei]
          if (em) this._pushMeshDraw(em.mesh || em, em.matrix, em.texture || em.tex || null, floorY, alpha, stride)
        }
      }
      return false
    }

    const gl = this.gl
    if (useBasic) {
      this._drawBasicShadow(gl, opts, floorY, alpha)
      return true
    }

    const stride = opts.stride || 6 * Float32Array.BYTES_PER_ELEMENT
    this._beginBlendState(gl, true, this._defaultHasStencil)
    gl.useProgram(this.meshProgram)
    gl.uniformMatrix4fv(this.meshUProjection, false, opts.projection)
    gl.uniformMatrix4fv(this.meshUView, false, opts.view)
    gl.uniform1f(this.meshUPlaneY, floorY)
    gl.uniform2f(this.meshULightSlope, LIGHT_SLOPE_X, LIGHT_SLOPE_Z)
    gl.uniform4f(this.meshUShadowColor, 0.0, 0.0, 0.0, alpha)
    gl.uniform1f(this.meshUFogNear, opts.near ?? 10)
    gl.uniform1f(this.meshUFogFar, opts.far ?? 64)

    gl.activeTexture(gl.TEXTURE0)
    let boundTex = opts.texture || null
    if (boundTex) {
      gl.bindTexture(gl.TEXTURE_2D, boundTex)
      gl.uniform1i(this.meshUTex, 0)
      gl.uniform1f(this.meshUUseTexAlpha, 1.0)
    } else {
      gl.uniform1f(this.meshUUseTexAlpha, 0.0)
    }

    if (this.meshAPos >= 0) gl.enableVertexAttribArray(this.meshAPos)
    if (this.meshAUV >= 0) gl.enableVertexAttribArray(this.meshAUV)

    const hiddenBones = opts.hiddenBones || null
    for (let b = 0; b < opts.boneBuffers.length; b++) {
      const bb = opts.boneBuffers[b]
      if (!bb || bb.indexCount <= 0 || !bb.bone?.worldMatrix) continue
      if (hiddenBones && hiddenBones.has(bb.bone.name)) continue
      gl.uniformMatrix4fv(this.meshUModel, false, bb.bone.worldMatrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, bb.vbo)
      if (this.meshAPos >= 0) gl.vertexAttribPointer(this.meshAPos, 3, gl.FLOAT, false, stride, 0)
      if (this.meshAUV >= 0) gl.vertexAttribPointer(this.meshAUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bb.ebo)
      gl.drawElements(gl.TRIANGLES, bb.indexCount, bb.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)
    }

    const drawExtra = (meshObj, matrix, tex) => {
      if (!meshObj || meshObj.indexCount <= 0 || !matrix) return
      const extraTex = tex || null
      if (extraTex && extraTex !== boundTex) {
        boundTex = extraTex
        gl.bindTexture(gl.TEXTURE_2D, boundTex)
        gl.uniform1f(this.meshUUseTexAlpha, 1.0)
      } else if (!extraTex) {
        boundTex = null
        gl.uniform1f(this.meshUUseTexAlpha, 0.0)
      }
      gl.uniformMatrix4fv(this.meshUModel, false, matrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, meshObj.vbo)
      if (this.meshAPos >= 0) gl.vertexAttribPointer(this.meshAPos, 3, gl.FLOAT, false, stride, 0)
      if (this.meshAUV >= 0) gl.vertexAttribPointer(this.meshAUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshObj.ebo)
      gl.drawElements(gl.TRIANGLES, meshObj.indexCount, meshObj.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)
    }

    drawExtra(opts.extraMesh, opts.extraMatrix, opts.extraTex)
    if (Array.isArray(opts.extraMeshes)) {
      for (let ei = 0; ei < opts.extraMeshes.length; ei++) {
        const em = opts.extraMeshes[ei]
        if (em) drawExtra(em.mesh || em, em.matrix, em.texture || em.tex || null)
      }
    }

    this._restoreCallerState(gl, opts.restore, [this.meshAPos, this.meshAUV])
    return true
  }

  renderMeshShadow(opts) {
    const quality = normalizeShadowQuality(opts?.quality)
    if (quality === 'off' || !opts?.world) return false
    const hasStencil = this._batching ? this._frameHasStencil : this._defaultHasStencil
    const floorY = this._getCachedFloorY(opts.world, opts.x, opts.feetY, opts.z, opts.sampleHw, !hasStencil)
    if (floorY === null) return false

    const heightAbove = Math.max(0, opts.feetY - floorY)
    const defaultOpacity = quality === 'basic' ? 0.36 : 0.34
    const alpha = computeShadowAlpha(heightAbove, opts.baseAlpha ?? defaultOpacity, Boolean(opts.inWater))
    if (alpha <= 0.005) return false

    const farFallback = this._batching && this._isFarForMeshShadow(opts.x, opts.feetY, opts.z, 324) // 18m
    const useBasic = quality === 'basic' || farFallback || !opts.mesh || opts.mesh.indexCount <= 0 || !opts.modelMatrix
    if (this._batching) {
      if (useBasic) {
        this._pushBasicQuad(
          opts.x,
          opts.feetY,
          opts.z,
          floorY,
          alpha,
          opts.basicRadiusX ?? 0.42,
          opts.basicRadiusZ ?? opts.basicRadiusX ?? 0.42
        )
        return false
      }
      const stride = opts.stride || 6 * Float32Array.BYTES_PER_ELEMENT
      this._pushMeshDraw(opts.mesh, opts.modelMatrix, opts.texture || null, floorY, alpha, stride)
      return false
    }

    const gl = this.gl
    if (useBasic) {
      this._drawBasicShadow(gl, opts, floorY, alpha)
      return true
    }

    const stride = opts.stride || 6 * Float32Array.BYTES_PER_ELEMENT
    this._beginBlendState(gl, true, this._defaultHasStencil)
    gl.useProgram(this.meshProgram)
    gl.uniformMatrix4fv(this.meshUProjection, false, opts.projection)
    gl.uniformMatrix4fv(this.meshUView, false, opts.view)
    gl.uniformMatrix4fv(this.meshUModel, false, opts.modelMatrix)
    gl.uniform1f(this.meshUPlaneY, floorY)
    gl.uniform2f(this.meshULightSlope, LIGHT_SLOPE_X, LIGHT_SLOPE_Z)
    gl.uniform4f(this.meshUShadowColor, 0.0, 0.0, 0.0, alpha)
    gl.uniform1f(this.meshUFogNear, opts.near ?? 10)
    gl.uniform1f(this.meshUFogFar, opts.far ?? 64)

    gl.activeTexture(gl.TEXTURE0)
    if (opts.texture) {
      gl.bindTexture(gl.TEXTURE_2D, opts.texture)
      gl.uniform1i(this.meshUTex, 0)
      gl.uniform1f(this.meshUUseTexAlpha, 1.0)
    } else {
      gl.uniform1f(this.meshUUseTexAlpha, 0.0)
    }

    if (this.meshAPos >= 0) gl.enableVertexAttribArray(this.meshAPos)
    if (this.meshAUV >= 0) gl.enableVertexAttribArray(this.meshAUV)
    gl.bindBuffer(gl.ARRAY_BUFFER, opts.mesh.vbo)
    if (this.meshAPos >= 0) gl.vertexAttribPointer(this.meshAPos, 3, gl.FLOAT, false, stride, 0)
    if (this.meshAUV >= 0) gl.vertexAttribPointer(this.meshAUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, opts.mesh.ebo)
    gl.drawElements(gl.TRIANGLES, opts.mesh.indexCount, opts.mesh.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)

    this._restoreCallerState(gl, opts.restore, [this.meshAPos, this.meshAUV])
    return true
  }

  dispose() {
    this._floorCacheFrameArr.fill(-999999)
    this._floorCacheWorld = null
    const gl = this.gl
    if (!gl) return
    if (this.meshProgram) { gl.deleteProgram(this.meshProgram); this.meshProgram = null }
    if (this.basicProgram) { gl.deleteProgram(this.basicProgram); this.basicProgram = null }
    if (this.basicVbo) { gl.deleteBuffer(this.basicVbo); this.basicVbo = null }
    if (this.basicEbo) { gl.deleteBuffer(this.basicEbo); this.basicEbo = null }
    if (this.blobTex) { gl.deleteTexture(this.blobTex); this.blobTex = null }
  }
}
