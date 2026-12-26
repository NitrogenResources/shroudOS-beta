import { Registry, UNIT_BOXES } from './registry.js'
import { loadBlockModel, isSimpleBoxBlockModel } from './blockbench.js'
import { isBoxInFrustum } from './raycast.js'
import { createProgram, createTexture2D, setFlashlightUniforms, extractCameraPos } from './gl_utils.js'
import { CHUNK_HEIGHT } from './world.js'
import { evaluateWorldSkyLightAt } from './mesher.js'

export const MAX_BULLET_HOLES_PER_CHUNK = 32
const BULLET_HOLE_NORMAL_OFFSET = 0.006
const MAX_QUADS_PER_DRAW = 16000

// 6 cardinal cube faces: t x b == n for CCW front-facing winding
export const BULLET_HOLE_FACES = [
  // 0: +Z (South)
  { nx: 0, ny: 0, nz: 1, tx: 1, ty: 0, tz: 0, bx: 0, by: 1, bz: 0, shade: 0.85 },
  // 1: -Z (North)
  { nx: 0, ny: 0, nz: -1, tx: -1, ty: 0, tz: 0, bx: 0, by: 1, bz: 0, shade: 0.75 },
  // 2: +X (East)
  { nx: 1, ny: 0, nz: 0, tx: 0, ty: 0, tz: -1, bx: 0, by: 1, bz: 0, shade: 0.80 },
  // 3: -X (West)
  { nx: -1, ny: 0, nz: 0, tx: 0, ty: 0, tz: 1, bx: 0, by: 1, bz: 0, shade: 0.70 },
  // 4: +Y (Top)
  { nx: 0, ny: 1, nz: 0, tx: 1, ty: 0, tz: 0, bx: 0, by: 0, bz: -1, shade: 1.0 },
  // 5: -Y (Bottom)
  { nx: 0, ny: -1, nz: 0, tx: 1, ty: 0, tz: 0, bx: 0, by: 0, bz: 1, shade: 0.55 },
]

let _fullSolidTable = null
let _fullSolidReloadVersion = -1

export function invalidateBulletHoleTables() {
  _fullSolidTable = null
  _fullSolidReloadVersion = -1
}

function ensureFullSolidTable() {
  const relVer = Registry.reloadVersion || 0
  if (_fullSolidTable && _fullSolidReloadVersion === relVer) {
    return _fullSolidTable
  }
  const maxId = Math.max(255, Registry.maxBlockNumId || 0)
  const table = new Uint8Array(maxId + 1)
  for (let id = 1; id <= maxId; id++) {
    const def = Registry.blocksByNum[id]
    if (!def || def.id === 'air') continue
    if (def.solid !== true) continue
    if (def.opaque === false) continue
    if (def.fluid || def.dynamicSolid) continue
    if (def.shape && def.shape !== 'cube' && def.shape !== 'slab') continue
    if (def.model && def.shape !== 'slab') {
      const rawModel = loadBlockModel(def.model)
      if (rawModel && !isSimpleBoxBlockModel(rawModel, 16)) continue
    }
    table[id] = 1
  }
  _fullSolidTable = table
  _fullSolidReloadVersion = relVer
  return table
}

export function isFullSolidBulletBlock(blockId, meta = 0) {
  const id = blockId | 0
  if (id <= 0) return false
  const table = ensureFullSolidTable()
  if (id >= table.length || !table[id]) return false
  return Registry.getCollisionBoxes(id, meta) === UNIT_BOXES
}

export function normalToBulletFace(normal) {
  if (!normal) return -1
  const nx = Array.isArray(normal) ? Number(normal[0]) : Number(normal.x)
  const ny = Array.isArray(normal) ? Number(normal[1]) : Number(normal.y)
  const nz = Array.isArray(normal) ? Number(normal[2]) : Number(normal.z)
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return -1
  const ax = Math.abs(nx)
  const ay = Math.abs(ny)
  const az = Math.abs(nz)
  if (ax < 1e-4 && ay < 1e-4 && az < 1e-4) return -1
  if (az >= ax && az >= ay) return nz >= 0 ? 0 : 1
  if (ax >= ay && ax >= az) return nx >= 0 ? 2 : 3
  return ny >= 0 ? 4 : 5
}

function nextRand(state) {
  let x = (state ^ 0x9e3779b9) >>> 0
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  return x >>> 0
}

export function createBulletHoleEntry(bx, by, bz, faceIdx, hitPoint, seed = null) {
  const f = BULLET_HOLE_FACES[faceIdx]
  if (!f || !hitPoint) return null

  const ix = Math.floor(bx)
  const iy = Math.floor(by)
  const iz = Math.floor(bz)

  let rng = seed !== null && seed !== undefined
    ? (Number(seed) >>> 0)
    : (((Math.random() * 0xffffffff) | 0) >>> 0)
  rng = nextRand(rng)
  const variant = rng & 3
  rng = nextRand(rng)
  const rot = rng & 3
  rng = nextRand(rng)
  const flip = rng & 1
  rng = nextRand(rng)
  const halfSize = 0.072 + ((rng & 255) / 255) * 0.020

  const faceCx = ix + 0.5 + f.nx * 0.5
  const faceCy = iy + 0.5 + f.ny * 0.5
  const faceCz = iz + 0.5 + f.nz * 0.5

  const dx = hitPoint[0] - faceCx
  const dy = hitPoint[1] - faceCy
  const dz = hitPoint[2] - faceCz

  const maxSpan = Math.max(0.05, 0.5 - halfSize - 0.008)
  let lu = dx * f.tx + dy * f.ty + dz * f.tz
  let lv = dx * f.bx + dy * f.by + dz * f.bz
  if (lu < -maxSpan) lu = -maxSpan
  else if (lu > maxSpan) lu = maxSpan
  if (lv < -maxSpan) lv = -maxSpan
  else if (lv > maxSpan) lv = maxSpan

  const cx = faceCx + f.tx * lu + f.bx * lv + f.nx * BULLET_HOLE_NORMAL_OFFSET
  const cy = faceCy + f.ty * lu + f.by * lv + f.ny * BULLET_HOLE_NORMAL_OFFSET
  const cz = faceCz + f.tz * lu + f.bz * lv + f.nz * BULLET_HOLE_NORMAL_OFFSET

  const uBase0 = (variant + 0.02) / 4
  const uBase1 = (variant + 0.98) / 4
  const vBase0 = 0.02
  const vBase1 = 0.98

  const uvCorners = [
    [flip ? uBase1 : uBase0, vBase1],
    [flip ? uBase0 : uBase1, vBase1],
    [flip ? uBase0 : uBase1, vBase0],
    [flip ? uBase1 : uBase0, vBase0],
  ]

  const uv0 = uvCorners[(0 + rot) & 3]
  const uv1 = uvCorners[(1 + rot) & 3]
  const uv2 = uvCorners[(2 + rot) & 3]
  const uv3 = uvCorners[(3 + rot) & 3]

  const txr = f.tx * halfSize
  const tyr = f.ty * halfSize
  const tzr = f.tz * halfSize
  const bxr = f.bx * halfSize
  const byr = f.by * halfSize
  const bzr = f.bz * halfSize

  return {
    bx: ix,
    by: iy,
    bz: iz,
    face: faceIdx,
    nx: f.nx,
    ny: f.ny,
    nz: f.nz,
    shade: f.shade,
    x: cx,
    y: cy,
    z: cz,
    p0x: cx - txr - bxr, p0y: cy - tyr - byr, p0z: cz - tzr - bzr, u0: uv0[0], v0: uv0[1],
    p1x: cx + txr - bxr, p1y: cy + tyr - byr, p1z: cz + tzr - bzr, u1: uv1[0], v1: uv1[1],
    p2x: cx + txr + bxr, p2y: cy + tyr + byr, p2z: cz + tzr + bzr, u2: uv2[0], v2: uv2[1],
    p3x: cx - txr + bxr, p3y: cy - tyr + byr, p3z: cz - tzr + bzr, u3: uv3[0], v3: uv3[1],
  }
}

function buildBulletHoleAtlasRGBA() {
  const tile = 16
  const count = 4
  const width = tile * count
  const height = tile
  const rgba = new Uint8Array(width * height * 4)

  const variants = [
    { coreR: 2.15, rimR: 3.55, sootR: 5.9, seed: 0x13572468 },
    { coreR: 2.40, rimR: 3.90, sootR: 6.2, seed: 0x2468ace0 },
    { coreR: 1.90, rimR: 3.25, sootR: 6.4, seed: 0x9e3779b1 },
    { coreR: 2.25, rimR: 3.70, sootR: 6.1, seed: 0x517cc1b7 },
  ]

  for (let v = 0; v < count; v++) {
    const spec = variants[v]
    let rng = spec.seed >>> 0

    // Pick 4 radial crack angles per variant
    const crackAngles = []
    for (let c = 0; c < 4; c++) {
      rng = nextRand(rng)
      crackAngles.push((c * Math.PI * 0.5) + ((rng & 255) / 255 - 0.5) * 0.85)
    }

    for (let py = 0; py < tile; py++) {
      for (let px = 0; px < tile; px++) {
        // Keep 1px outer border transparent to avoid edge clamping artifacts
        if (px === 0 || py === 0 || px === tile - 1 || py === tile - 1) continue

        const dx = px + 0.5 - 8.0
        const dy = py + 0.5 - 8.0
        const dist = Math.hypot(dx, dy)
        const ang = Math.atan2(dy, dx)

        rng = nextRand((rng ^ Math.imul(px + 17, 73856093) ^ Math.imul(py + 31, 19349663)) >>> 0)
        const jitter = ((rng & 255) / 255 - 0.5) * 0.85

        let crackHit = false
        if (dist > spec.coreR * 0.7 && dist < spec.sootR + 0.4) {
          for (let c = 0; c < crackAngles.length; c++) {
            let da = Math.abs(ang - crackAngles[c])
            if (da > Math.PI) da = Math.PI * 2 - da
            if (da < 0.19 && dist < spec.rimR + 2.3) {
              crackHit = true
              break
            }
          }
        }

        const idx = (py * width + (v * tile + px)) * 4
        const effDist = dist + jitter * 0.65

        if (effDist <= spec.coreR) {
          // Deep dark entry hole
          const n = rng & 7
          rgba[idx] = 8 + n
          rgba[idx + 1] = 7 + n
          rgba[idx + 2] = 8 + n
          rgba[idx + 3] = 248
        } else if (effDist <= spec.rimR || crackHit) {
          // Fractured dark charcoal rim / crack
          const isChip = !crackHit && ((rng >>> 8) & 15) === 0
          if (isChip) {
            rgba[idx] = 96
            rgba[idx + 1] = 92
            rgba[idx + 2] = 86
            rgba[idx + 3] = 175
          } else {
            const shade = 22 + ((rng >>> 4) & 15)
            rgba[idx] = shade
            rgba[idx + 1] = shade - 1
            rgba[idx + 2] = shade - 2
            rgba[idx + 3] = crackHit ? 195 : 220
          }
        } else if (effDist <= spec.sootR) {
          // Subtle gunpowder soot halo
          const t = 1.0 - (effDist - spec.rimR) / Math.max(0.5, spec.sootR - spec.rimR)
          const a = Math.max(0, Math.min(140, Math.round(t * t * 135)))
          if (a >= 18) {
            const shade = 34 + ((rng >>> 6) & 15)
            rgba[idx] = shade
            rgba[idx + 1] = shade - 1
            rgba[idx + 2] = shade - 3
            rgba[idx + 3] = a
          }
        }
      }
    }
  }

  return { width, height, data: rgba }
}

const vsBulletHole = `
  attribute vec3 aPosition;
  attribute vec2 aTexCoord;
  attribute vec3 aColor;

  uniform mat4 uProjection;
  uniform mat4 uView;

  varying vec2 vTexCoord;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying float vFogDepth;

  void main() {
    vTexCoord = aTexCoord;
    vColor = aColor;
    vWorldPos = aPosition;
    vec4 viewPos = uView * vec4(aPosition, 1.0);
    vFogDepth = -viewPos.z;
    gl_Position = uProjection * viewPos;
  }
`

const fsBulletHole = `
  precision mediump float;

  varying vec2 vTexCoord;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying float vFogDepth;

  uniform sampler2D uTexture;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;

  void main() {
    vec4 tex = texture2D(uTexture, vTexCoord);
    if (tex.a < 0.06) discard;

    vec3 finalColor = tex.rgb * vColor;

    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float distSq = dot(toFrag, toFrag);
      if (distSq < 1156.0) {
        float invDist = inversesqrt(max(distSq, 0.000001));
        float spotDot = dot(toFrag * invDist, uFlashlightDir);
        if (spotDot > 0.79) {
          float dist = distSq * invDist;
          float cone = smoothstep(0.79, 0.96, spotDot);
          float atten = clamp(1.0 - dist * 0.029411765, 0.0, 1.0);
          atten = atten * atten;
          vec3 beam = cone * atten * vec3(1.15, 1.08, 0.92);
          finalColor += tex.rgb * beam;
        }
      }
    }

    if (uPosterize > 0.5) {
      finalColor = floor(finalColor * 24.0 + 0.5) / 24.0;
    }

    float fogFactor = clamp((uFogFar - vFogDepth) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
    finalColor = mix(uFogColor, finalColor, fogFactor);
    gl_FragColor = vec4(finalColor, tex.a);
  }
`

export class BulletHoleRenderer {
  constructor(gl, evaluateWorldLightAtFn = null, evaluateWorldLightIntoFn = null) {
    this.gl = gl
    this.evaluateWorldLightAt = evaluateWorldLightAtFn
    this.evaluateWorldLightInto = evaluateWorldLightIntoFn
    this.program = createProgram(gl, vsBulletHole, fsBulletHole)

    this.aPos = gl.getAttribLocation(this.program, 'aPosition')
    this.aUV = gl.getAttribLocation(this.program, 'aTexCoord')
    this.aColor = gl.getAttribLocation(this.program, 'aColor')

    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uView = gl.getUniformLocation(this.program, 'uView')
    this.uTexture = gl.getUniformLocation(this.program, 'uTexture')
    this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
    this.uFogNear = gl.getUniformLocation(this.program, 'uFogNear')
    this.uFogFar = gl.getUniformLocation(this.program, 'uFogFar')
    this.uPosterize = gl.getUniformLocation(this.program, 'uPosterize')
    this.uFlashlightPos = gl.getUniformLocation(this.program, 'uFlashlightPos')
    this.uFlashlightDir = gl.getUniformLocation(this.program, 'uFlashlightDir')
    this.uFlashlightOn = gl.getUniformLocation(this.program, 'uFlashlightOn')

    const atlas = buildBulletHoleAtlasRGBA()
    this.atlasTexture = createTexture2D(gl, atlas.width, atlas.height, atlas.data, { filter: gl.NEAREST })

    this.vbo = gl.createBuffer()
    this.ebo = gl.createBuffer()
    this._vertScratch = new Float32Array(256 * 4 * 8)
    this._idxScratch = new Uint16Array(256 * 6)
    this._vboCapBytes = this._vertScratch.byteLength
    this._eboCapBytes = this._idxScratch.byteLength
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, this._vboCapBytes, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._eboCapBytes, gl.DYNAMIC_DRAW)
    this._lightColorScratch = [0, 0, 0]
    this._frameCounter = 0
  }

  _flushBatch(vOff, iOff) {
    if (iOff <= 0) return
    const gl = this.gl
    const stride = 8 * Float32Array.BYTES_PER_ELEMENT
    const vView = this._vertScratch.subarray(0, vOff)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    if (vView.byteLength > this._vboCapBytes) {
      this._vboCapBytes = Math.max(vView.byteLength, this._vertScratch.byteLength)
      gl.bufferData(gl.ARRAY_BUFFER, this._vboCapBytes, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vView)
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
    gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
    gl.vertexAttribPointer(this.aColor, 3, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)

    const iView = this._idxScratch.subarray(0, iOff)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo)
    if (iView.byteLength > this._eboCapBytes) {
      this._eboCapBytes = Math.max(iView.byteLength, this._idxScratch.byteLength)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._eboCapBytes, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, iView)
    gl.drawElements(gl.TRIANGLES, iOff, gl.UNSIGNED_SHORT, 0)
  }

  render(world, projection, view, settings, frustumPlanes, flashlight, ambientColor, fogColor, elapsedTime, cameraPos = null, skyColor = null) {
    if (!world || !world.bulletHolesByChunk || world.bulletHolesByChunk.size === 0) return
    const gl = this.gl
    const camPos = extractCameraPos(view, cameraPos, flashlight)

    const entDistMult = Math.max(0.5, Math.min(1.0, Number(settings?.entityDistance) || 1.0))
    const maxDist = Math.max(18, ((settings?.renderDistance ?? 6) * 16 * entDistMult) + 12)
    const maxDistSq = maxDist * maxDist
    const chunkMaxDistSq = (maxDist + 16) * (maxDist + 16)

    const far = Math.max(24, (settings?.renderDistance ?? 6) * 16 - 2)
    const near = Math.max(10, far - 34)
    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = skyColor || amb
    const skyDr = Math.max(0, sky[0] - amb[0])
    const skyDg = Math.max(0, sky[1] - amb[1])
    const skyDb = Math.max(0, sky[2] - amb[2])
    const fc = fogColor || [0.02, 0.022, 0.025]

    let started = false
    let quadCount = 0
    let vOff = 0
    let iOff = 0
    const lightScratch = this._lightColorScratch

    const beginGL = () => {
      if (started) return
      started = true
      gl.useProgram(this.program)
      gl.uniformMatrix4fv(this.uProjection, false, projection)
      gl.uniformMatrix4fv(this.uView, false, view)
      gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
      gl.uniform1f(this.uFogNear, near)
      gl.uniform1f(this.uFogFar, far)
      gl.uniform1f(this.uPosterize, settings?.retroShader ? 1.0 : 0.0)
      setFlashlightUniforms(gl, this, flashlight)
      gl.uniform1i(this.uTexture, 0)

      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      gl.enable(gl.POLYGON_OFFSET_FILL)
      gl.polygonOffset(-1.0, -1.0)
      gl.depthMask(false)

      gl.enableVertexAttribArray(this.aPos)
      gl.enableVertexAttribArray(this.aUV)
      gl.enableVertexAttribArray(this.aColor)

      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTexture)
    }

    const frameId = (this._frameCounter = (this._frameCounter + 1) & 0x7fffffff)
    const solidTable = ensureFullSolidTable()

    for (const [cInt, holes] of world.bulletHolesByChunk.entries()) {
      if (!holes || holes.length === 0) continue
      const chunk = world.chunks.get(cInt)
      if (!chunk) continue

      const cBaseX = chunk.cx * 16
      const cBaseZ = chunk.cz * 16
      const cdx = cBaseX + 8 - camPos[0]
      const cdz = cBaseZ + 8 - camPos[2]
      if (cdx * cdx + cdz * cdz > chunkMaxDistSq) continue

      if (frustumPlanes && !isBoxInFrustum(frustumPlanes, cBaseX, 0, cBaseZ, cBaseX + 16, CHUNK_HEIGHT, cBaseZ + 16)) {
        continue
      }

      for (let idx = 0; idx < holes.length; idx++) {
        const h = holes[idx]
        const dx = h.x - camPos[0]
        const dy = h.y - camPos[1]
        const dz = h.z - camPos[2]
        if (dx * dx + dy * dy + dz * dz > maxDistSq) continue

        // Backface check relative to camera
        const dotFront = -dx * h.nx - dy * h.ny - dz * h.nz
        if (dotFront <= -0.05) continue

        // Confirm target block is still a solid full block and front face is exposed
        const lx = h.bx & 15
        const lz = h.bz & 15
        const cellIdx = lx + (lz << 4) + (h.by << 8)
        const hostId = chunk.data[cellIdx]
        if (!solidTable[hostId] || Registry.getCollisionBoxes(hostId, chunk.meta[cellIdx]) !== UNIT_BOXES) continue

        const ax = h.bx + h.nx
        const ay = h.by + h.ny
        const az = h.bz + h.nz
        const frontId = world.getBlock(ax, ay, az)
        if (frontId > 0 && frontId < solidTable.length && solidTable[frontId] && Registry.getCollisionBoxes(frontId, world.getBlockMeta(ax, ay, az)) === UNIT_BOXES) continue

        let lr0 = h._lr0
        let lg0 = h._lg0
        let lb0 = h._lb0
        let skyW = h._sky
        if (lr0 === undefined || skyW === undefined || ((frameId + idx) & 1) === 0 || world.dimension === 'run') {
          lr0 = 0
          lg0 = 0
          lb0 = 0
          if (this.evaluateWorldLightInto) {
            this.evaluateWorldLightInto(world, h.x + h.nx * 0.08, h.y + h.ny * 0.08 - 1.0, h.z + h.nz * 0.08, elapsedTime, lightScratch)
            lr0 = lightScratch[0]
            lg0 = lightScratch[1]
            lb0 = lightScratch[2]
          } else if (this.evaluateWorldLightAt) {
            const light = this.evaluateWorldLightAt(world, h.x + h.nx * 0.08, h.y + h.ny * 0.08 - 1.0, h.z + h.nz * 0.08, elapsedTime, false)
            if (light?.color) {
              lr0 = light.color[0]
              lg0 = light.color[1]
              lb0 = light.color[2]
            }
          }
          skyW = evaluateWorldSkyLightAt(world, h.x + h.nx * 0.08, h.y + h.ny * 0.08 - 0.5, h.z + h.nz * 0.08)
          h._lr0 = lr0
          h._lg0 = lg0
          h._lb0 = lb0
          h._sky = skyW
        }

        const effAmbR = amb[0] + skyDr * skyW
        const effAmbG = amb[1] + skyDg * skyW
        const effAmbB = amb[2] + skyDb * skyW
        const lr = Math.min(1.5, (effAmbR + lr0) * h.shade)
        const lg = Math.min(1.5, (effAmbG + lg0) * h.shade)
        const lb = Math.min(1.5, (effAmbB + lb0) * h.shade)

        if (quadCount >= MAX_QUADS_PER_DRAW) {
          beginGL()
          this._flushBatch(vOff, iOff)
          quadCount = 0
          vOff = 0
          iOff = 0
        }

        const needVerts = vOff + 32
        const needIdx = iOff + 6
        if (this._vertScratch.length < needVerts) {
          const next = new Float32Array(Math.max(needVerts, this._vertScratch.length * 2))
          next.set(this._vertScratch)
          this._vertScratch = next
        }
        if (this._idxScratch.length < needIdx) {
          const next = new Uint16Array(Math.max(needIdx, this._idxScratch.length * 2))
          next.set(this._idxScratch)
          this._idxScratch = next
        }

        const verts = this._vertScratch
        const indices = this._idxScratch
        const baseV = quadCount * 4

        verts[vOff++] = h.p0x; verts[vOff++] = h.p0y; verts[vOff++] = h.p0z
        verts[vOff++] = h.u0;  verts[vOff++] = h.v0;  verts[vOff++] = lr; verts[vOff++] = lg; verts[vOff++] = lb

        verts[vOff++] = h.p1x; verts[vOff++] = h.p1y; verts[vOff++] = h.p1z
        verts[vOff++] = h.u1;  verts[vOff++] = h.v1;  verts[vOff++] = lr; verts[vOff++] = lg; verts[vOff++] = lb

        verts[vOff++] = h.p2x; verts[vOff++] = h.p2y; verts[vOff++] = h.p2z
        verts[vOff++] = h.u2;  verts[vOff++] = h.v2;  verts[vOff++] = lr; verts[vOff++] = lg; verts[vOff++] = lb

        verts[vOff++] = h.p3x; verts[vOff++] = h.p3y; verts[vOff++] = h.p3z
        verts[vOff++] = h.u3;  verts[vOff++] = h.v3;  verts[vOff++] = lr; verts[vOff++] = lg; verts[vOff++] = lb

        indices[iOff++] = baseV
        indices[iOff++] = baseV + 1
        indices[iOff++] = baseV + 2
        indices[iOff++] = baseV
        indices[iOff++] = baseV + 2
        indices[iOff++] = baseV + 3
        quadCount++
      }
    }

    if (quadCount > 0) {
      beginGL()
      this._flushBatch(vOff, iOff)
    }

    if (started) {
      gl.disableVertexAttribArray(this.aPos)
      gl.disableVertexAttribArray(this.aUV)
      gl.disableVertexAttribArray(this.aColor)
      gl.depthMask(true)
      gl.disable(gl.POLYGON_OFFSET_FILL)
      gl.disable(gl.BLEND)
    }
  }

  dispose() {
    const gl = this.gl
    if (this.atlasTexture) {
      gl.deleteTexture(this.atlasTexture)
      this.atlasTexture = null
    }
    if (this.vbo) {
      gl.deleteBuffer(this.vbo)
      this.vbo = null
    }
    if (this.ebo) {
      gl.deleteBuffer(this.ebo)
      this.ebo = null
    }
    if (this.program) {
      gl.deleteProgram(this.program)
      this.program = null
    }
  }
}
