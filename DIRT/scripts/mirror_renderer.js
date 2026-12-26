import { mat4, vec4 } from 'gl-matrix'
import { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH } from './world.js'
import { Registry } from './registry.js'
import { createProgram, setFlashlightUniforms } from './gl_utils.js'
import { extractFrustumPlanes, isBoxInFrustum } from './raycast.js'

const MAX_MIRROR_PLANES = 3
const MIRROR_MAX_DIST = 18
const MIRROR_MAX_DIST_SQ = MIRROR_MAX_DIST * MIRROR_MAX_DIST
const REFL_PRIMARY_MIN_HEIGHT = 96
const REFL_PRIMARY_MAX_HEIGHT = 180
const REFL_SECONDARY_MIN_HEIGHT = 64
const REFL_SECONDARY_MAX_HEIGHT = 112
const FACE_SURFACE_OFFSET = 0.0016
const VERTEX_FLOATS = 11

// Horizontal cube faces eligible for planar mirrors: 0=+X, 1=-X, 2=+Z, 3=-Z
// Tangents match mesher.js FACE_CTM_AXES (+U right, +V down) for exact CTM parity.
const MIRROR_DIRS = [
  { axis: 0, sign: 1, nx: 1, nz: 0, ux: 0, uz: -1 },
  { axis: 0, sign: -1, nx: -1, nz: 0, ux: 0, uz: 1 },
  { axis: 2, sign: 1, nx: 0, nz: 1, ux: 1, uz: 0 },
  { axis: 2, sign: -1, nx: 0, nz: -1, ux: -1, uz: 0 },
]

const MIRROR_VS = `
  attribute vec3 aPosition;
  attribute vec2 aLocalUV;
  attribute vec2 aAtlasUV;
  attribute vec3 aNormal;
  attribute float aCtmMask;

  uniform mat4 uProjection;
  uniform mat4 uView;

  varying vec2 vLocalUV;
  varying vec2 vAtlasUV;
  varying vec4 vClipPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vFogDepth;
  varying vec4 vKeepEdges;
  varying vec4 vKeepCorners;

  float ctmBit(float m, float p) {
    return step(1.0, mod(floor(m / p), 2.0));
  }

  void main() {
    vec4 viewPos = uView * vec4(aPosition, 1.0);
    vec4 clipPos = uProjection * viewPos;
    gl_Position = clipPos;
    vClipPos = clipPos;
    vWorldPos = aPosition;
    vNormal = aNormal;
    vFogDepth = -viewPos.z;
    vLocalUV = aLocalUV;
    vAtlasUV = aAtlasUV;

    float m = aCtmMask + 0.5;
    float hasT = ctmBit(m, 1.0);
    float hasR = ctmBit(m, 2.0);
    float hasB = ctmBit(m, 4.0);
    float hasL = ctmBit(m, 8.0);
    float hasTL = ctmBit(m, 16.0);
    float hasTR = ctmBit(m, 32.0);
    float hasBR = ctmBit(m, 64.0);
    float hasBL = ctmBit(m, 128.0);

    // Keep outer 1px frame only on unlinked edges and concave inner corners
    vKeepEdges = vec4(1.0 - hasT, 1.0 - hasR, 1.0 - hasB, 1.0 - hasL);
    vKeepCorners = vec4(1.0 - hasTL, 1.0 - hasTR, 1.0 - hasBR, 1.0 - hasBL);
  }
`

const MIRROR_FS = `
  precision mediump float;

  uniform sampler2D uReflTex;
  uniform sampler2D uAtlas;
  uniform vec3 uCameraPos;
  uniform vec3 uAmbientColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;

  varying vec2 vLocalUV;
  varying vec2 vAtlasUV;
  varying vec4 vClipPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vFogDepth;
  varying vec4 vKeepEdges;
  varying vec4 vKeepCorners;

  void main() {
    const float B = 0.0625;
    bool inL = vLocalUV.x < B;
    bool inR = vLocalUV.x > (1.0 - B);
    bool inT = vLocalUV.y < B;
    bool inB = vLocalUV.y > (1.0 - B);

    // Preserve the linked 1px baked-AO/lit border frame from the main chunk mesh
    if (
      (inT && vKeepEdges.x > 0.5) ||
      (inR && vKeepEdges.y > 0.5) ||
      (inB && vKeepEdges.z > 0.5) ||
      (inL && vKeepEdges.w > 0.5) ||
      (inT && inL && vKeepCorners.x > 0.5) ||
      (inT && inR && vKeepCorners.y > 0.5) ||
      (inB && inR && vKeepCorners.z > 0.5) ||
      (inB && inL && vKeepCorners.w > 0.5)
    ) {
      discard;
    }

    vec2 screenUV = (vClipPos.xy / max(0.0001, vClipPos.w)) * 0.5 + 0.5;
    screenUV = clamp(screenUV, vec2(0.002), vec2(0.998));

    vec3 reflRgb = texture2D(uReflTex, screenUV).rgb;
    vec3 glassTex = texture2D(uAtlas, vAtlasUV).rgb;

    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDistSq = dot(toFrag, toFrag);
      if (fDistSq < 484.0 && fDistSq > 0.0001) {
        float invDist = inversesqrt(fDistSq);
        vec3 toFragDir = toFrag * invDist;
        float spotCos = dot(toFragDir, uFlashlightDir);
        if (spotCos > 0.78) {
          float fDist = fDistSq * invDist;
          float cone = smoothstep(0.78, 0.95, spotCos);
          float atten = 1.0 - fDist * 0.045454545;
          float facing = clamp(dot(vNormal, -toFragDir), 0.15, 1.0);
          flashContrib = cone * atten * atten * facing * 0.85;
        }
      }
    }

    vec3 surfaceLight = min(vec3(1.25), uAmbientColor * 0.88 + vec3(0.08 + flashContrib * 0.55));
    vec3 glassLit = glassTex * surfaceLight;

    // Extract the subtle diagonal sheen streak present in diner_mirror.png
    float texLum = dot(glassTex, vec3(0.3333));
    float streak = clamp((texLum - 0.72) * 3.0, 0.0, 1.0);

    vec3 toCamVec = uCameraPos - vWorldPos;
    float camDist = length(toCamVec);
    vec3 toCam = toCamVec / max(0.0001, camDist);
    float ndv = clamp(dot(toCam, vNormal), 0.0, 1.0);
    float glassMix = mix(0.14, 0.24, ndv);
    float grazingVis = smoothstep(0.015, 0.14, ndv);
    float distFade = 1.0 - smoothstep(12.0, 17.5, camDist);
    float reflVis = grazingVis * distFade;

    vec3 reflTinted = reflRgb * vec3(0.86, 0.89, 0.93);
    vec3 mirrorCol = mix(glassLit, mix(reflTinted, glassLit, glassMix), reflVis);
    mirrorCol += surfaceLight * (streak * 0.20) + vec3(flashContrib * 0.14);

    if (uPosterize > 0.5) {
      mirrorCol = floor(mirrorCol * 32.0 + 0.5) / 32.0;
    }

    float fogSpan = max(0.001, uFogFar - uFogNear);
    float fogFactor = clamp((uFogFar - vFogDepth) / fogSpan, 0.0, 1.0);
    vec3 finalCol = mix(uFogColor, clamp(mirrorCol, 0.0, 1.0), fogFactor);
    gl_FragColor = vec4(finalCol, 1.0);
  }
`

function isNeighborFullOpaque(world, wx, wy, wz) {
  if (wy < 0 || wy >= CHUNK_HEIGHT) return false
  const id = world.getBlock(wx, wy, wz)
  if (!id) return false
  const def = Registry.getBlock(id)
  if (!def) return false
  const shape = def.shape || 'cube'
  if (shape !== 'cube' || def.entityRender || def.fluid || def.opaque === false || def.model) {
    return false
  }
  return Boolean(def.solid)
}

function isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, ox, oy, oz) {
  const ny = wy + oy
  if (ny < 0 || ny >= CHUNK_HEIGHT) return false
  const nx = wx + ox
  const nz = wz + oz
  if (world.getBlock(nx, ny, nz) !== mirrorBlockId) return false
  return world.getBlock(nx + dir.nx, ny, nz + dir.nz) !== mirrorBlockId
}

function computeMirrorCtmMask(world, mirrorBlockId, wx, wy, wz, dir) {
  const cT = isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, 0, 1, 0)
  const cR = isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, dir.ux, 0, dir.uz)
  const cB = isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, 0, -1, 0)
  const cL = isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, -dir.ux, 0, -dir.uz)
  const cTL = cT && cL && isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, -dir.ux, 1, -dir.uz)
  const cTR = cT && cR && isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, dir.ux, 1, dir.uz)
  const cBR = cB && cR && isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, dir.ux, -1, dir.uz)
  const cBL = cB && cL && isConnectedMirrorNeighbor(world, mirrorBlockId, wx, wy, wz, dir, -dir.ux, -1, -dir.uz)
  return (
    (cT ? 1 : 0) |
    (cR ? 2 : 0) |
    (cB ? 4 : 0) |
    (cL ? 8 : 0) |
    (cTL ? 16 : 0) |
    (cTR ? 32 : 0) |
    (cBR ? 64 : 0) |
    (cBL ? 128 : 0)
  )
}

function createReflectionTarget(gl, width, height) {
  const colorTex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, colorTex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  let depthRb = gl.createRenderbuffer()
  gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb)
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_STENCIL, width, height)

  const fbo = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0)
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depthRb)

  let valid = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  if (!valid) {
    gl.deleteRenderbuffer(depthRb)
    depthRb = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, null)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb)
    valid = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.bindTexture(gl.TEXTURE_2D, null)
  gl.bindRenderbuffer(gl.RENDERBUFFER, null)
  return { fbo, colorTex, depthRb, width, height, valid }
}

function disposeReflectionTarget(gl, target) {
  if (!target) return
  if (target.fbo) gl.deleteFramebuffer(target.fbo)
  if (target.colorTex) gl.deleteTexture(target.colorTex)
  if (target.depthRb) gl.deleteRenderbuffer(target.depthRb)
  target.fbo = null
  target.colorTex = null
  target.depthRb = null
  target.width = 0
  target.height = 0
  target.valid = false
}

export class MirrorRenderer {
  constructor(gl) {
    this.gl = gl
    this.program = createProgram(gl, MIRROR_VS, MIRROR_FS)
    this.aPosition = gl.getAttribLocation(this.program, 'aPosition')
    this.aLocalUV = gl.getAttribLocation(this.program, 'aLocalUV')
    this.aAtlasUV = gl.getAttribLocation(this.program, 'aAtlasUV')
    this.aNormal = gl.getAttribLocation(this.program, 'aNormal')
    this.aCtmMask = gl.getAttribLocation(this.program, 'aCtmMask')

    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uView = gl.getUniformLocation(this.program, 'uView')
    this.uReflTex = gl.getUniformLocation(this.program, 'uReflTex')
    this.uAtlas = gl.getUniformLocation(this.program, 'uAtlas')
    this.uCameraPos = gl.getUniformLocation(this.program, 'uCameraPos')
    this.uAmbientColor = gl.getUniformLocation(this.program, 'uAmbientColor')
    this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
    this.uFogNear = gl.getUniformLocation(this.program, 'uFogNear')
    this.uFogFar = gl.getUniformLocation(this.program, 'uFogFar')
    this.uPosterize = gl.getUniformLocation(this.program, 'uPosterize')
    this.uFlashlightPos = gl.getUniformLocation(this.program, 'uFlashlightPos')
    this.uFlashlightDir = gl.getUniformLocation(this.program, 'uFlashlightDir')
    this.uFlashlightOn = gl.getUniformLocation(this.program, 'uFlashlightOn')

    this.vbo = gl.createBuffer()
    this._vertCapacityFloats = VERTEX_FLOATS * 6 * 64
    this._vertScratch = new Float32Array(this._vertCapacityFloats)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, this._vertScratch.byteLength, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)

    this._targets = []
    this._planePool = Array.from({ length: 16 }, () => ({
      key: 0,
      axis: 0,
      coord: 0,
      sign: 1,
      nx: 0,
      nz: 0,
      p0x: 0,
      p0y: 0,
      p0z: 0,
      minDistSq: Infinity,
      maxFaceNdv: 0,
      facingCos: 0,
      sortScore: Infinity,
      faces: [],
      mirrorView: mat4.create(),
      obliqueProj: mat4.create(),
      projView: mat4.create(),
      frustumPlanes: new Float32Array(24),
      camPos: new Float32Array(3),
      target: null,
    }))
    this._facePool = Array.from({ length: 64 }, () => ({
      wx: 0,
      wy: 0,
      wz: 0,
      dirIdx: 0,
      ctmMask: 0,
    }))
    this._activePlanes = []
    this._planeByKey = new Map()

    // Scratch math buffers (zero per-frame allocs)
    this._reflMat = mat4.create()
    this._invTransposeView = mat4.create()
    this._worldClipPlane = vec4.create()
    this._viewClipPlane = vec4.create()
  }

  _ensureTargets(reqCount, pixelWidth, pixelHeight) {
    const gl = this.gl
    const aspect = Math.max(0.25, Math.min(4.0, (pixelWidth || 1280) / Math.max(1, pixelHeight || 720)))
    const ph = pixelHeight || 720

    for (let i = 0; i < reqCount; i++) {
      const isPrimary = i === 0
      const targetH = isPrimary
        ? Math.max(REFL_PRIMARY_MIN_HEIGHT, Math.min(REFL_PRIMARY_MAX_HEIGHT, Math.round(ph * 0.25)))
        : Math.max(REFL_SECONDARY_MIN_HEIGHT, Math.min(REFL_SECONDARY_MAX_HEIGHT, Math.round(ph * 0.15)))
      const targetW = Math.max(64, Math.min(480, Math.round(targetH * aspect)))
      let t = this._targets[i]
      if (!t || !t.valid || t.width !== targetW || t.height !== targetH) {
        if (t) disposeReflectionTarget(gl, t)
        t = createReflectionTarget(gl, targetW, targetH)
        this._targets[i] = t
      }
    }
  }

  _scanChunkMirrors(chunk, mirrorBlockId) {
    chunk._mirrorScanId = mirrorBlockId
    chunk._mirrorScanRev = chunk._chunkRev
    chunk._mirrorScanMeshVer = chunk._meshVer
    if (mirrorBlockId <= 0 || chunk.maxDataY < 0) {
      chunk._mirrorCoords = null
      return null
    }
    const maxY = Math.min(CHUNK_HEIGHT - 1, chunk.maxDataY | 0)
    const data = chunk.data
    let found = null
    for (let ly = 0; ly <= maxY; ly++) {
      const yOff = ly << 8
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const rowOff = yOff + (lz << 4)
        for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
          if (data[rowOff + lx] === mirrorBlockId) {
            if (!found) found = []
            found.push(lx, ly, lz)
          }
        }
      }
    }
    chunk._mirrorCoords = found
    return found
  }

  _setupPlaneMatrices(plane, projection, view) {
    const { nx, nz, p0x, p0z } = plane
    // Planar reflection matrix: R = I - 2 * N * N^T + 2 * dot(P0, N) * N
    const d = -(nx * p0x + nz * p0z)
    const rm = this._reflMat
    rm[0] = 1 - 2 * nx * nx; rm[4] = 0; rm[8] = -2 * nx * nz;     rm[12] = -2 * nx * d
    rm[1] = 0;               rm[5] = 1; rm[9] = 0;                rm[13] = 0
    rm[2] = -2 * nx * nz;    rm[6] = 0; rm[10] = 1 - 2 * nz * nz; rm[14] = -2 * nz * d
    rm[3] = 0;               rm[7] = 0; rm[11] = 0;               rm[15] = 1

    mat4.multiply(plane.mirrorView, view, rm)

    // Extract virtual reflected camera position (-R^T * t)
    const mv = plane.mirrorView
    const tx = mv[12], ty = mv[13], tz = mv[14]
    plane.camPos[0] = -(mv[0] * tx + mv[1] * ty + mv[2] * tz)
    plane.camPos[1] = -(mv[4] * tx + mv[5] * ty + mv[6] * tz)
    plane.camPos[2] = -(mv[8] * tx + mv[9] * ty + mv[10] * tz)

    // Un-tilted frustum for chunk/entity culling, with Near plane replaced by exact mirror plane
    mat4.multiply(plane.projView, projection, mv)
    extractFrustumPlanes(plane.projView, plane.frustumPlanes)
    plane.frustumPlanes[16] = nx
    plane.frustumPlanes[17] = 0
    plane.frustumPlanes[18] = nz
    plane.frustumPlanes[19] = d

    // Lengyel oblique near-plane clipping (clips geometry behind the mirror face)
    mat4.copy(plane.obliqueProj, projection)
    const clipBias = 0.002
    this._worldClipPlane[0] = nx
    this._worldClipPlane[1] = 0
    this._worldClipPlane[2] = nz
    this._worldClipPlane[3] = d - clipBias

    if (mat4.invert(this._invTransposeView, mv)) {
      mat4.transpose(this._invTransposeView, this._invTransposeView)
      vec4.transformMat4(this._viewClipPlane, this._worldClipPlane, this._invTransposeView)
      const cx = this._viewClipPlane[0]
      const cy = this._viewClipPlane[1]
      const cz = this._viewClipPlane[2]
      const cw = this._viewClipPlane[3]
      // Only apply oblique clipping when camera has clearance and mirror isn't nearly edge-on
      // (extreme grazing angles tilt the far plane inward across the reflected room)
      if (cw < -0.035 && cz < -0.08) {
        const P = projection
        const qx = ((cx >= 0 ? 1 : -1) + P[8]) / P[0]
        const qy = ((cy >= 0 ? 1 : -1) + P[9]) / P[5]
        const qz = -1.0
        const qw = (1.0 + P[10]) / P[14]
        const dotCQ = cx * qx + cy * qy + cz * qz + cw * qw
        if (Math.abs(dotCQ) > 1e-5) {
          const scale = 2.0 / dotCQ
          const op = plane.obliqueProj
          op[2] = cx * scale - P[3]
          op[6] = cy * scale - P[7]
          op[10] = cz * scale - P[11]
          op[14] = cw * scale - P[15]
        }
      }
    }
  }

  collectActivePlanes(
    world,
    mirrorBlockId,
    camPos,
    mainFrustumPlanes,
    projection,
    view,
    pixelWidth,
    pixelHeight,
    useFrustumCulling = true
  ) {
    this._activePlanes.length = 0
    this._planeByKey.clear()
    if (!world || !mirrorBlockId || mirrorBlockId <= 0 || !camPos || !world.chunks) {
      return this._activePlanes
    }

    const camX = camPos[0]
    const camY = camPos[1]
    const camZ = camPos[2]
    const minCx = Math.floor((camX - MIRROR_MAX_DIST) / CHUNK_WIDTH)
    const maxCx = Math.floor((camX + MIRROR_MAX_DIST) / CHUNK_WIDTH)
    const minCz = Math.floor((camZ - MIRROR_MAX_DIST) / CHUNK_DEPTH)
    const maxCz = Math.floor((camZ + MIRROR_MAX_DIST) / CHUNK_DEPTH)

    let faceCount = 0
    let planeCount = 0

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const chunk = world.getChunkInt(cx, cz)
        if (!chunk || chunk._generating || chunk.maxDataY < 0) continue

        let coords = chunk._mirrorCoords
        if (
          chunk._mirrorScanId !== mirrorBlockId ||
          chunk._mirrorScanRev !== chunk._chunkRev ||
          chunk._mirrorScanMeshVer !== chunk._meshVer
        ) {
          coords = this._scanChunkMirrors(chunk, mirrorBlockId)
        }
        if (!coords || coords.length === 0) continue

        const baseX = cx * CHUNK_WIDTH
        const baseZ = cz * CHUNK_DEPTH
        if (useFrustumCulling && mainFrustumPlanes && !isBoxInFrustum(mainFrustumPlanes, baseX, 0, baseZ, baseX + 16, chunk.maxDataY + 1, baseZ + 16)) {
          continue
        }

        for (let i = 0; i < coords.length; i += 3) {
          const wx = baseX + coords[i]
          const wy = coords[i + 1]
          const wz = baseZ + coords[i + 2]

          const dx = wx + 0.5 - camX
          const dy = wy + 0.5 - camY
          const dz = wz + 0.5 - camZ
          const dSq = dx * dx + dy * dy + dz * dz
          if (dSq > MIRROR_MAX_DIST_SQ) continue

          if (useFrustumCulling && mainFrustumPlanes && !isBoxInFrustum(mainFrustumPlanes, wx, wy, wz, wx + 1, wy + 1, wz + 1)) {
            continue
          }

          for (let d = 0; d < 4; d++) {
            const dir = MIRROR_DIRS[d]
            const planeCoord = dir.axis === 0
              ? (dir.sign > 0 ? wx + 1 : wx)
              : (dir.sign > 0 ? wz + 1 : wz)
            const distFront = dir.axis === 0
              ? (camX - planeCoord) * dir.nx
              : (camZ - planeCoord) * dir.nz
            // Camera must be in front of the mirror face
            if (distFront <= 0.02) continue

            // Skip face if occluded by an opaque solid neighbor block
            if (isNeighborFullOpaque(world, wx + dir.nx, wy, wz + dir.nz)) continue

            // Unique integer key for (axis, sign, planeCoord)
            const planeKey = (planeCoord + 0x200000) * 8 + d
            let plane = this._planeByKey.get(planeKey)
            if (!plane) {
              if (planeCount >= this._planePool.length) continue
              plane = this._planePool[planeCount++]
              plane.key = planeKey
              plane.axis = dir.axis
              plane.coord = planeCoord
              plane.sign = dir.sign
              plane.nx = dir.nx
              plane.nz = dir.nz
              plane.p0x = dir.axis === 0 ? planeCoord : wx + 0.5
              plane.p0y = wy + 0.5
              plane.p0z = dir.axis === 2 ? planeCoord : wz + 0.5
              plane.minDistSq = Infinity
              plane.maxFaceNdv = 0
              plane.facingCos = Math.max(0, -( -view[2] * dir.nx + -view[10] * dir.nz ))
              plane.sortScore = Infinity
              plane.faces.length = 0
              plane.target = null
              this._planeByKey.set(planeKey, plane)
              this._activePlanes.push(plane)
            }

            if (dSq < plane.minDistSq) plane.minDistSq = dSq
            const faceNdv = distFront / Math.sqrt(Math.max(0.01, dSq))
            if (faceNdv > plane.maxFaceNdv) plane.maxFaceNdv = faceNdv
            if (faceCount >= this._facePool.length) {
              this._facePool.push({ wx: 0, wy: 0, wz: 0, dirIdx: 0, ctmMask: 0 })
            }
            const fSlot = this._facePool[faceCount++]
            fSlot.wx = wx
            fSlot.wy = wy
            fSlot.wz = wz
            fSlot.dirIdx = d
            fSlot.ctmMask = computeMirrorCtmMask(world, mirrorBlockId, wx, wy, wz, dir)
            plane.faces.push(fSlot)
          }
        }
      }
    }

    if (this._activePlanes.length === 0) return this._activePlanes

    // Drop far edge-on slivers whose reflection contribution is already ~0
    let writeIdx = 0
    for (let i = 0; i < this._activePlanes.length; i++) {
      const p = this._activePlanes[i]
      if (p.minDistSq > 2.25 && p.maxFaceNdv < 0.025) continue
      this._activePlanes[writeIdx++] = p
    }
    this._activePlanes.length = writeIdx
    if (writeIdx === 0) return this._activePlanes

    if (this._activePlanes.length > 1) {
      for (let i = 0; i < this._activePlanes.length; i++) {
        const p = this._activePlanes[i]
        const areaBoost = 1.0 + Math.min(6, p.faces.length - 1) * 0.25
        const facingWeight = 0.35 + 0.65 * p.facingCos
        p.sortScore = p.minDistSq / (facingWeight * areaBoost)
      }
      this._activePlanes.sort((a, b) => a.sortScore - b.sortScore)
      if (this._activePlanes.length > MAX_MIRROR_PLANES) {
        this._activePlanes.length = MAX_MIRROR_PLANES
      }
    }

    this._ensureTargets(this._activePlanes.length, pixelWidth, pixelHeight)
    for (let i = 0; i < this._activePlanes.length; i++) {
      const plane = this._activePlanes[i]
      const target = this._targets[i]
      if (!target || !target.valid) {
        this._activePlanes.length = i
        break
      }
      plane.target = target
      this._setupPlaneMatrices(plane, projection, view)
    }

    return this._activePlanes
  }

  _writeFaceQuad(verts, off, face, atlas) {
    const { wx, wy, wz, dirIdx, ctmMask } = face
    const o = FACE_SURFACE_OFFSET
    const tile = typeof atlas.getConnectedUV === 'function'
      ? atlas.getConnectedUV('diner_mirror.png', ctmMask)
      : atlas.getUV('diner_mirror.png')
    const u0 = tile.u0
    const v0 = tile.v0
    const u1 = tile.u1
    const v1 = tile.v1

    // 11 floats per vertex: x, y, z, localU, localV, atlasU, atlasV, nx, ny, nz, ctmMask
    const pushV = (x, y, z, lu, lv, nx, nz) => {
      verts[off++] = x
      verts[off++] = y
      verts[off++] = z
      verts[off++] = lu
      verts[off++] = lv
      verts[off++] = u0 + (u1 - u0) * lu
      verts[off++] = v0 + (v1 - v0) * lv
      verts[off++] = nx
      verts[off++] = 0
      verts[off++] = nz
      verts[off++] = ctmMask
    }

    if (dirIdx === 0) {
      // +X
      const x = wx + 1 + o
      pushV(x, wy, wz + 1,     0, 1, 1, 0)
      pushV(x, wy, wz,         1, 1, 1, 0)
      pushV(x, wy + 1, wz,     1, 0, 1, 0)
      pushV(x, wy, wz + 1,     0, 1, 1, 0)
      pushV(x, wy + 1, wz,     1, 0, 1, 0)
      pushV(x, wy + 1, wz + 1, 0, 0, 1, 0)
    } else if (dirIdx === 1) {
      // -X
      const x = wx - o
      pushV(x, wy, wz,         0, 1, -1, 0)
      pushV(x, wy, wz + 1,     1, 1, -1, 0)
      pushV(x, wy + 1, wz + 1, 1, 0, -1, 0)
      pushV(x, wy, wz,         0, 1, -1, 0)
      pushV(x, wy + 1, wz + 1, 1, 0, -1, 0)
      pushV(x, wy + 1, wz,     0, 0, -1, 0)
    } else if (dirIdx === 2) {
      // +Z
      const z = wz + 1 + o
      pushV(wx, wy, z,         0, 1, 0, 1)
      pushV(wx + 1, wy, z,     1, 1, 0, 1)
      pushV(wx + 1, wy + 1, z, 1, 0, 0, 1)
      pushV(wx, wy, z,         0, 1, 0, 1)
      pushV(wx + 1, wy + 1, z, 1, 0, 0, 1)
      pushV(wx, wy + 1, z,     0, 0, 0, 1)
    } else {
      // -Z
      const z = wz - o
      pushV(wx + 1, wy, z,     0, 1, 0, -1)
      pushV(wx, wy, z,         1, 1, 0, -1)
      pushV(wx, wy + 1, z,     1, 0, 0, -1)
      pushV(wx + 1, wy, z,     0, 1, 0, -1)
      pushV(wx, wy + 1, z,     1, 0, 0, -1)
      pushV(wx + 1, wy + 1, z, 0, 0, 0, -1)
    }
    return off
  }

  renderOverlays(
    planes,
    projection,
    view,
    cameraPos,
    atlas,
    ambientColor,
    fogColor,
    fogNear,
    fogFar,
    posterize,
    flashlight
  ) {
    if (!planes || planes.length === 0 || !atlas?.texture) return
    const gl = this.gl
    const vaoExt = gl._vaoExt
    if (vaoExt) vaoExt.bindVertexArrayOES(null)

    const stride = VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT
    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uCameraPos, cameraPos[0], cameraPos[1], cameraPos[2])
    gl.uniform3f(
      this.uAmbientColor,
      ambientColor ? ambientColor[0] : 0.2,
      ambientColor ? ambientColor[1] : 0.2,
      ambientColor ? ambientColor[2] : 0.2
    )
    gl.uniform3f(
      this.uFogColor,
      fogColor ? fogColor[0] : 0.02,
      fogColor ? fogColor[1] : 0.02,
      fogColor ? fogColor[2] : 0.025
    )
    gl.uniform1f(this.uFogNear, fogNear)
    gl.uniform1f(this.uFogFar, fogFar)
    gl.uniform1f(this.uPosterize, posterize ? 1.0 : 0.0)
    setFlashlightUniforms(gl, this, flashlight)

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, atlas.texture)
    gl.uniform1i(this.uAtlas, 1)

    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.enable(gl.CULL_FACE)
    gl.frontFace(gl.CCW)
    gl.disable(gl.BLEND)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.enableVertexAttribArray(this.aPosition)
    gl.vertexAttribPointer(this.aPosition, 3, gl.FLOAT, false, stride, 0)
    gl.enableVertexAttribArray(this.aLocalUV)
    gl.vertexAttribPointer(this.aLocalUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
    gl.enableVertexAttribArray(this.aAtlasUV)
    gl.vertexAttribPointer(this.aAtlasUV, 2, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
    gl.enableVertexAttribArray(this.aNormal)
    gl.vertexAttribPointer(this.aNormal, 3, gl.FLOAT, false, stride, 7 * Float32Array.BYTES_PER_ELEMENT)
    gl.enableVertexAttribArray(this.aCtmMask)
    gl.vertexAttribPointer(this.aCtmMask, 1, gl.FLOAT, false, stride, 10 * Float32Array.BYTES_PER_ELEMENT)

    for (let i = 0; i < planes.length; i++) {
      const plane = planes[i]
      if (!plane.target?.valid || plane.faces.length === 0) continue

      const neededFloats = plane.faces.length * 6 * VERTEX_FLOATS
      if (neededFloats > this._vertCapacityFloats) {
        let nextCap = this._vertCapacityFloats
        while (nextCap < neededFloats) nextCap *= 2
        this._vertCapacityFloats = nextCap
        this._vertScratch = new Float32Array(nextCap)
        gl.bufferData(gl.ARRAY_BUFFER, this._vertScratch.byteLength, gl.DYNAMIC_DRAW)
      }

      let off = 0
      for (let f = 0; f < plane.faces.length; f++) {
        off = this._writeFaceQuad(this._vertScratch, off, plane.faces[f], atlas)
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._vertScratch.subarray(0, off))

      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, plane.target.colorTex)
      gl.uniform1i(this.uReflTex, 0)

      gl.drawArrays(gl.TRIANGLES, 0, plane.faces.length * 6)
    }

    gl.disableVertexAttribArray(this.aPosition)
    gl.disableVertexAttribArray(this.aLocalUV)
    gl.disableVertexAttribArray(this.aAtlasUV)
    gl.disableVertexAttribArray(this.aNormal)
    gl.disableVertexAttribArray(this.aCtmMask)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, atlas.texture)
    gl.depthFunc(gl.LESS)
  }

  dispose() {
    const gl = this.gl
    if (!gl) return
    for (let i = 0; i < this._targets.length; i++) {
      disposeReflectionTarget(gl, this._targets[i])
    }
    this._targets.length = 0
    if (this.vbo) {
      gl.deleteBuffer(this.vbo)
      this.vbo = null
    }
    if (this.program) {
      gl.deleteProgram(this.program)
      this.program = null
    }
  }
}
