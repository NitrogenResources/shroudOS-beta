// Minecraft-style 3D extruded voxel clouds driven by a seamless cloud map texture (assets/textures/environment/clouds.png).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLOUDS_TEX_PATH = path.resolve(__dirname, '../assets/textures/environment/clouds.png')
const CELL_SIZE = 12.0

const CLOUD_VS = `
  attribute vec3 aPos;
  attribute float aShade;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform vec3 uOffset;
  uniform float uThickness;
  varying float vShade;
  varying float vDist;
  void main() {
    vec3 worldPos = vec3(aPos.x * ${CELL_SIZE.toFixed(1)}, aPos.y * uThickness, aPos.z * ${CELL_SIZE.toFixed(1)}) + uOffset;
    vec4 mvPos = uView * vec4(worldPos, 1.0);
    vDist = length(mvPos.xyz);
    vShade = aShade;
    gl_Position = uProjection * mvPos;
  }
`

const CLOUD_FS = `
  precision mediump float;
  uniform vec3 uCloudColor;
  uniform float uCloudAlpha;
  uniform vec3 uFogColor;
  uniform float uFogStart;
  uniform float uFogEnd;
  varying float vShade;
  varying float vDist;
  void main() {
    float fogT = clamp((vDist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 1.0);
    vec3 lit = uCloudColor * vShade;
    vec3 col = mix(lit, uFogColor, fogT);
    float alpha = uCloudAlpha * (1.0 - fogT * 0.92);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

function compileShader(gl, type, source) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, source)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || 'Cloud shader compile error'
    gl.deleteShader(sh)
    throw new Error(info)
  }
  return sh
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'Cloud shader link error'
    gl.deleteProgram(prog)
    throw new Error(info)
  }
  return prog
}

function buildFallbackCloudMask(w = 64, h = 64) {
  const mask = new Uint8Array(w * h)
  let seed = 19930517
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < 32; i++) {
    const cx = Math.floor(rnd() * w)
    const cz = Math.floor(rnd() * h)
    const rw = 4 + Math.floor(rnd() * 8)
    const rd = 3 + Math.floor(rnd() * 5)
    for (let z = cz; z < cz + rd; z++) {
      const wz = ((z % h) + h) % h
      for (let x = cx; x < cx + rw; x++) {
        mask[wz * w + (((x % w) + w) % w)] = 1
      }
    }
  }
  return { width: w, height: h, mask }
}

function loadCloudMaskFromDisk(filePath = CLOUDS_TEX_PATH) {
  try {
    if (fs.existsSync(filePath)) {
      const png = PNG.sync.read(fs.readFileSync(filePath))
      const w = png.width
      const h = png.height
      if (w > 0 && h > 0) {
        const mask = new Uint8Array(w * h)
        const data = png.data
        for (let i = 0; i < w * h; i++) {
          const r = data[i * 4 + 0]
          const g = data[i * 4 + 1]
          const b = data[i * 4 + 2]
          const a = data[i * 4 + 3]
          const lum = (r + g + b) / 3
          if (a > 127 && lum > 100) mask[i] = 1
        }
        return { width: w, height: h, mask }
      }
    }
  } catch {
    // Fall back cleanly if the optional cloud texture is missing or invalid
  }
  return buildFallbackCloudMask(64, 64)
}

// Build a seamless greedy-merged extruded voxel mesh (Y in [0, 1], scaled by uThickness in shader).
function buildVoxelCloudGeometry(width, height, mask) {
  const verts = []
  const indices = []
  const has = (x, z) => {
    const wx = ((x % width) + width) % width
    const wz = ((z % height) + height) % height
    return mask[wz * width + wx] === 1
  }
  const pushQuad = (x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, shade) => {
    const base = verts.length / 4
    verts.push(
      x0, y0, z0, shade,
      x1, y1, z1, shade,
      x2, y2, z2, shade,
      x3, y3, z3, shade
    )
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  // Greedy-merged top (+Y, shade 1.0) & bottom (-Y, shade 0.72) rectangles
  const visited = new Uint8Array(width * height)
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const idx = z * width + x
      if (!mask[idx] || visited[idx]) continue
      let rw = 1
      while (x + rw < width && mask[z * width + (x + rw)] && !visited[z * width + (x + rw)]) rw++
      let rd = 1
      outer: while (z + rd < height) {
        for (let dx = 0; dx < rw; dx++) {
          const i2 = (z + rd) * width + (x + dx)
          if (!mask[i2] || visited[i2]) break outer
        }
        rd++
      }
      for (let dz = 0; dz < rd; dz++) {
        for (let dx = 0; dx < rw; dx++) visited[(z + dz) * width + (x + dx)] = 1
      }
      const x0 = x, x1 = x + rw, z0 = z, z1 = z + rd
      // Top (+Y)
      pushQuad(x0, 1, z0, x0, 1, z1, x1, 1, z1, x1, 1, z0, 1.0)
      // Bottom (-Y)
      pushQuad(x0, 0, z1, x0, 0, z0, x1, 0, z0, x1, 0, z1, 0.72)
    }
  }

  // Merged horizontal edge runs along X for -Z (0.80) and +Z (0.80) vertical faces
  for (let z = 0; z < height; z++) {
    let x = 0
    while (x < width) {
      if (has(x, z) && !has(x, z - 1)) {
        const start = x
        while (x < width && has(x, z) && !has(x, z - 1)) x++
        pushQuad(start, 0, z, x, 0, z, x, 1, z, start, 1, z, 0.80)
      } else {
        x++
      }
    }
    x = 0
    while (x < width) {
      if (has(x, z) && !has(x, z + 1)) {
        const start = x
        while (x < width && has(x, z) && !has(x, z + 1)) x++
        pushQuad(x, 0, z + 1, start, 0, z + 1, start, 1, z + 1, x, 1, z + 1, 0.80)
      } else {
        x++
      }
    }
  }

  // Merged vertical edge runs along Z for -X (0.90) and +X (0.90) vertical faces
  for (let x = 0; x < width; x++) {
    let z = 0
    while (z < height) {
      if (has(x, z) && !has(x - 1, z)) {
        const start = z
        while (z < height && has(x, z) && !has(x - 1, z)) z++
        pushQuad(x, 0, start, x, 0, z, x, 1, z, x, 1, start, 0.90)
      } else {
        z++
      }
    }
    z = 0
    while (z < height) {
      if (has(x, z) && !has(x + 1, z)) {
        const start = z
        while (z < height && has(x, z) && !has(x + 1, z)) z++
        pushQuad(x + 1, 0, z, x + 1, 0, start, x + 1, 1, start, x + 1, 1, z, 0.90)
      } else {
        z++
      }
    }
  }

  const vertCount = verts.length / 4
  const useUint32 = vertCount > 65535
  return {
    vertices: new Float32Array(verts),
    indices: useUint32 ? new Uint32Array(indices) : new Uint16Array(indices),
    useUint32,
    indexCount: indices.length,
    periodX: width * CELL_SIZE,
    periodZ: height * CELL_SIZE,
  }
}

export class CloudRenderer {
  constructor(gl) {
    this.gl = gl
    this.program = createProgram(gl, CLOUD_VS, CLOUD_FS)
    this.aPos = gl.getAttribLocation(this.program, 'aPos')
    this.aShade = gl.getAttribLocation(this.program, 'aShade')
    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uView = gl.getUniformLocation(this.program, 'uView')
    this.uOffset = gl.getUniformLocation(this.program, 'uOffset')
    this.uThickness = gl.getUniformLocation(this.program, 'uThickness')
    this.uCloudColor = gl.getUniformLocation(this.program, 'uCloudColor')
    this.uCloudAlpha = gl.getUniformLocation(this.program, 'uCloudAlpha')
    this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
    this.uFogStart = gl.getUniformLocation(this.program, 'uFogStart')
    this.uFogEnd = gl.getUniformLocation(this.program, 'uFogEnd')

    const { width, height, mask } = loadCloudMaskFromDisk()
    const geom = buildVoxelCloudGeometry(width, height, mask)
    this.indexCount = geom.indexCount
    this.useUint32 = geom.useUint32
    this.periodX = geom.periodX
    this.periodZ = geom.periodZ
    this.driftX = 0

    this.vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, geom.vertices, gl.STATIC_DRAW)

    this.ebo = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW)
  }

  computeCloudTint(skyState, rainAmount = 0, isThunder = false, lightningFlash = 0, outColor) {
    const daylight = Math.max(0, Math.min(1, skyState?.daylight ?? 1))
    const sunY = skyState?.sunDir?.[1] ?? 0.6
    // Warm golden-peach tint near sunrise & sunset
    const golden = Math.max(0, 1 - Math.abs(sunY - 0.08) / 0.34) * Math.max(0.2, Math.min(1, daylight * 1.4))

    // Day white -> twilight warm peach -> night cool dim slate
    let r = 0.22 + daylight * 0.78
    let g = 0.25 + daylight * 0.75
    let b = 0.34 + daylight * 0.66
    r = r * (1 - golden * 0.55) + 1.0 * (golden * 0.55)
    g = g * (1 - golden * 0.55) + 0.74 * (golden * 0.55)
    b = b * (1 - golden * 0.55) + 0.54 * (golden * 0.55)

    // Blend slightly toward sky horizon tint in custom-colored skies (e.g. storm castle)
    const skyBot = skyState?.skyBottom
    if (skyBot) {
      r = r * 0.80 + Math.min(1, skyBot[0] * 1.15) * 0.20
      g = g * 0.80 + Math.min(1, skyBot[1] * 1.15) * 0.20
      b = b * 0.80 + Math.min(1, skyBot[2] * 1.15) * 0.20
    }

    // Darken smoothly with rain, deeper during thunderstorms
    const rainT = Math.max(0, Math.min(1, rainAmount))
    if (rainT > 0.001) {
      const targetR = isThunder ? 0.16 : 0.36
      const targetG = isThunder ? 0.19 : 0.39
      const targetB = isThunder ? 0.25 : 0.45
      const stormScale = 0.42 + daylight * 0.58
      const d = isThunder ? Math.min(1, rainT * 1.15) : rainT * 0.88
      r = r * (1 - d) + (targetR * stormScale) * d
      g = g * (1 - d) + (targetG * stormScale) * d
      b = b * (1 - d) + (targetB * stormScale) * d
    }

    // Brief lightning flash illumination across cloud undersides and faces
    const flash = Math.max(0, Math.min(1, lightningFlash))
    if (flash > 0.001) {
      r = Math.min(1, r + flash * 0.65)
      g = Math.min(1, g + flash * 0.72)
      b = Math.min(1, b + flash * 0.88)
    }

    outColor[0] = r
    outColor[1] = g
    outColor[2] = b
  }

  render(projection, view, camPos, fogColor, skyState, config, dt = 0.016, rainAmount = 0, isThunder = false, lightningFlash = 0, visAlpha = 1.0) {
    if (!config?.enabled || this.indexCount <= 0 || visAlpha <= 0.01) return
    const gl = this.gl
    const speed = Number.isFinite(config.speed) ? config.speed : 1.2
    this.driftX = (this.driftX + speed * Math.min(0.1, Math.max(0, dt))) % this.periodX

    const col = this._colorScratch || (this._colorScratch = [1, 1, 1])
    this.computeCloudTint(skyState, rainAmount, isThunder, lightningFlash, col)
    const rainT = Math.max(0, Math.min(1, rainAmount))
    const baseAlpha = 0.80 + rainT * (isThunder ? 0.16 : 0.10)
    const alpha = Math.max(0, Math.min(0.96, baseAlpha * visAlpha))

    const cloudY = Number.isFinite(config.height) ? config.height : 108
    const thickness = Number.isFinite(config.thickness) ? config.thickness : 4

    // Align seamless 3x3 tiling around camera position minus drift
    const px = this.periodX
    const pz = this.periodZ
    const baseTileX = Math.floor((camPos[0] - this.driftX) / px) * px + this.driftX
    const baseTileZ = Math.floor(camPos[2] / pz) * pz
    const fogStart = 120.0
    const fogEnd = 420.0

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform1f(this.uThickness, thickness)
    gl.uniform3f(this.uCloudColor, col[0], col[1], col[2])
    gl.uniform1f(this.uCloudAlpha, alpha)
    gl.uniform3f(this.uFogColor, fogColor[0], fogColor[1], fogColor[2])
    gl.uniform1f(this.uFogStart, fogStart)
    gl.uniform1f(this.uFogEnd, fogEnd)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aShade)
    const stride = 4 * Float32Array.BYTES_PER_ELEMENT
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
    gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo)

    const idxType = this.useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)

    // Two-pass Minecraft-style cloud draw: depth pre-pass eliminates internal overlapping face double-blending
    gl.colorMask(false, false, false, false)
    gl.depthMask(true)
    gl.depthFunc(gl.LESS)
    gl.disable(gl.BLEND)
    for (let tx = -1; tx <= 1; tx++) {
      for (let tz = -1; tz <= 1; tz++) {
        gl.uniform3f(this.uOffset, baseTileX + tx * px, cloudY, baseTileZ + tz * pz)
        gl.drawElements(gl.TRIANGLES, this.indexCount, idxType, 0)
      }
    }

    gl.colorMask(true, true, true, true)
    gl.depthMask(false)
    gl.depthFunc(gl.EQUAL)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    for (let tx = -1; tx <= 1; tx++) {
      for (let tz = -1; tz <= 1; tz++) {
        gl.uniform3f(this.uOffset, baseTileX + tx * px, cloudY, baseTileZ + tz * pz)
        gl.drawElements(gl.TRIANGLES, this.indexCount, idxType, 0)
      }
    }

    // Restore clean GL state
    gl.depthFunc(gl.LESS)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.enable(gl.CULL_FACE)
    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aShade)
  }

  dispose() {
    const gl = this.gl
    if (this.vbo) gl.deleteBuffer(this.vbo)
    if (this.ebo) gl.deleteBuffer(this.ebo)
    if (this.program) gl.deleteProgram(this.program)
    this.vbo = null
    this.ebo = null
    this.program = null
  }
}
