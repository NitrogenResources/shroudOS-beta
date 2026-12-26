import { Registry } from './registry.js'

// Ordered bone dissolution sequence matching assets/models/entities/vance_boss.geo.json
export const VANCE_DISSOLVE_STAGES = [
  { start: 1.55, end: 2.15, bones: ['cable_loop_r', 'wall_shard'] },
  { start: 2.05, end: 2.65, bones: ['coat_tail_l', 'coat_tail_r'] },
  { start: 2.55, end: 3.15, bones: ['arm_l_lower', 'arm_r_lower'] },
  { start: 3.05, end: 3.65, bones: ['arm_l_upper', 'arm_r_upper'] },
  { start: 3.55, end: 4.15, bones: ['leg_l', 'leg_r'] },
  { start: 4.05, end: 4.55, bones: ['jaw'] },
  { start: 4.45, end: 5.05, bones: ['head', 'neck'] },
  { start: 4.95, end: 5.45, bones: ['pelvis'] },
  { start: 5.35, end: 5.85, bones: ['torso'] },
  { start: 5.75, end: 6.35, bones: ['crt_core'] },
]

const CUBE_FACES = [
  // +Z (front)
  { shade: 0.90, verts: [[-0.5, -0.5, 0.5, 0, 1], [0.5, -0.5, 0.5, 1, 1], [0.5, 0.5, 0.5, 1, 0], [-0.5, 0.5, 0.5, 0, 0]] },
  // -Z (back)
  { shade: 0.78, verts: [[0.5, -0.5, -0.5, 0, 1], [-0.5, -0.5, -0.5, 1, 1], [-0.5, 0.5, -0.5, 1, 0], [0.5, 0.5, -0.5, 0, 0]] },
  // +X (right)
  { shade: 0.84, verts: [[0.5, -0.5, 0.5, 0, 1], [0.5, -0.5, -0.5, 1, 1], [0.5, 0.5, -0.5, 1, 0], [0.5, 0.5, 0.5, 0, 0]] },
  // -X (left)
  { shade: 0.82, verts: [[-0.5, -0.5, -0.5, 0, 1], [-0.5, -0.5, 0.5, 1, 1], [-0.5, 0.5, 0.5, 1, 0], [-0.5, 0.5, -0.5, 0, 0]] },
  // +Y (top)
  { shade: 1.00, verts: [[-0.5, 0.5, 0.5, 0, 1], [0.5, 0.5, 0.5, 1, 1], [0.5, 0.5, -0.5, 1, 0], [-0.5, 0.5, -0.5, 0, 0]] },
  // -Y (bottom)
  { shade: 0.65, verts: [[-0.5, -0.5, -0.5, 0, 1], [0.5, -0.5, -0.5, 1, 1], [0.5, -0.5, 0.5, 1, 0], [-0.5, -0.5, 0.5, 0, 0]] },
]

const DEBRIS_VS = `
  attribute vec3 aPos;
  attribute vec2 aUV;
  attribute float aShade;
  uniform mat4 uProj;
  uniform mat4 uView;
  varying vec2 vUV;
  varying float vShade;
  varying float vDist;
  void main() {
    vec4 mv = uView * vec4(aPos, 1.0);
    vDist = length(mv.xyz);
    vUV = aUV;
    vShade = aShade;
    gl_Position = uProj * mv;
  }
`

const DEBRIS_FS = `
  precision mediump float;
  uniform sampler2D uAtlas;
  uniform vec3 uAmbient;
  uniform vec3 uFogColor;
  uniform float uCrimson;
  uniform float uFlash;
  varying vec2 vUV;
  varying float vShade;
  varying float vDist;
  void main() {
    vec4 tex = texture2D(uAtlas, vUV);
    if (tex.a < 0.25) discard;
    vec3 tint = mix(vec3(1.0), vec3(1.18, 0.42, 0.36), clamp(uCrimson * 0.72, 0.0, 0.75));
    vec3 lit = tex.rgb * (uAmbient * 0.85 + vec3(0.45)) * vShade * tint;
    lit += vec3(0.95, 0.26, 0.20) * (uFlash * 0.55);
    float fogF = clamp((vDist - 12.0) / 48.0, 0.0, 1.0);
    gl_FragColor = vec4(mix(lit, uFogColor, fogF), 1.0);
  }
`

function compileShader(gl, type, src) {
  const s = gl.createShader(type)
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s)
    gl.deleteShader(s)
    throw new Error(`VanceCollapseRenderer shader error: ${log}`)
  }
  return s
}

export function applyVanceBoneDissolve(boss, elapsed, prevDoneCount, onStagePop) {
  if (!boss) return prevDoneCount
  if (!boss.deathHiddenBones) boss.deathHiddenBones = new Set()
  boss.deathHiddenBones.clear()

  // Smoothly escalate static corruption from 0.25 → 1.65 as Vance kneels and destabilizes
  const staticT = Math.max(0, Math.min(1, (elapsed - 0.35) / 5.4))
  const staticPulse = 0.08 * Math.sin(elapsed * 47.0) + 0.06 * Math.cos(elapsed * 73.0)
  boss.deathStaticLevel = Math.max(0, Math.min(1.65, 0.18 + staticT * 1.42 + staticPulse * staticT))

  let doneCount = 0
  for (let i = 0; i < VANCE_DISSOLVE_STAGES.length; i++) {
    const st = VANCE_DISSOLVE_STAGES[i]
    if (elapsed >= st.end) {
      doneCount++
      for (const bone of st.bones) boss.deathHiddenBones.add(bone)
    } else if (elapsed >= st.start) {
      const p = (elapsed - st.start) / Math.max(0.05, st.end - st.start)
      // Rapidly flicker bones off/on at escalating frequency before vanishing completely
      const hash = Math.abs(Math.sin(Math.floor(elapsed * (18 + p * 26)) * 19.37 + i * 7.13))
      if (hash < 0.18 + p * 0.72) {
        for (const bone of st.bones) boss.deathHiddenBones.add(bone)
      }
    }
  }

  if (doneCount > prevDoneCount && typeof onStagePop === 'function') {
    onStagePop(doneCount)
  }
  return doneCount
}

export function collectVanceArenaPeelBlocks(world, playerX, playerZ) {
  const entries = []
  if (!world) return entries
  const minX = -21
  const maxX = 21
  const minY = 1
  const maxY = 19
  const minZ = -21
  const maxZ = 21
  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const id = world.getBlock(x, y, z)
        if (!id || id <= 0) continue
        const dist = Math.hypot(x + 0.5 - playerX, z + 0.5 - playerZ)
        const isWallOrPillar = y >= 4
        // Higher walls/pillars peel slightly earlier so the arena opens skyward first
        const priority = dist + (isWallOrPillar ? 6.5 : 0) + (y >= 11 ? 3.5 : 0)
        // Hold the exact tiles around/under the player for the dramatic final drop wave
        const underPlayer = dist <= 2.35 && y <= 3
        entries.push({ x, y, z, id, dist, priority, underPlayer })
      }
    }
  }
  // Sort highest priority first (outer walls -> outer floor -> inner floor -> under player last)
  entries.sort((a, b) => {
    if (a.underPlayer !== b.underPlayer) return a.underPlayer ? 1 : -1
    return b.priority - a.priority
  })
  return entries
}

export function resolveBlockAtlasUV(atlas, blockId) {
  const def = Registry.blocksByNum ? Registry.blocksByNum[blockId] : null
  const tex =
    def?.faces?.side?.texture ||
    def?.faces?.all?.texture ||
    def?.faces?.top?.texture ||
    def?.texture ||
    'concrete.png'
  const uv = atlas?.getUV?.(tex) || atlas?.getUV?.('concrete.png')
  if (uv && Number.isFinite(uv.u0)) {
    return [uv.u0, uv.v0, uv.u1, uv.v1]
  }
  return [0, 0, 1, 1]
}

export class VanceCollapseRenderer {
  constructor(gl, atlas) {
    this.gl = gl
    this.atlas = atlas
    this.maxBlocks = 420
    this.vertsPerBlock = 24
    this.indicesPerBlock = 36
    this.strideFloats = 6 // x, y, z, u, v, shade
    this.vertices = new Float32Array(this.maxBlocks * this.vertsPerBlock * this.strideFloats)
    this.indices = new Uint16Array(this.maxBlocks * this.indicesPerBlock)
    this.uvCache = new Map()

    for (let b = 0; b < this.maxBlocks; b++) {
      const iBase = b * this.indicesPerBlock
      const vBase = b * this.vertsPerBlock
      for (let f = 0; f < 6; f++) {
        const fi = iBase + f * 6
        const fv = vBase + f * 4
        this.indices[fi + 0] = fv + 0
        this.indices[fi + 1] = fv + 1
        this.indices[fi + 2] = fv + 2
        this.indices[fi + 3] = fv + 0
        this.indices[fi + 4] = fv + 2
        this.indices[fi + 5] = fv + 3
      }
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, DEBRIS_VS)
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, DEBRIS_FS)
    const prog = gl.createProgram()
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    this.program = prog
    this.aPos = gl.getAttribLocation(prog, 'aPos')
    this.aUV = gl.getAttribLocation(prog, 'aUV')
    this.aShade = gl.getAttribLocation(prog, 'aShade')
    this.uProj = gl.getUniformLocation(prog, 'uProj')
    this.uView = gl.getUniformLocation(prog, 'uView')
    this.uAtlas = gl.getUniformLocation(prog, 'uAtlas')
    this.uAmbient = gl.getUniformLocation(prog, 'uAmbient')
    this.uFogColor = gl.getUniformLocation(prog, 'uFogColor')
    this.uCrimson = gl.getUniformLocation(prog, 'uCrimson')
    this.uFlash = gl.getUniformLocation(prog, 'uFlash')

    this.vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices.byteLength, gl.DYNAMIC_DRAW)

    this.ebo = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.indices, gl.STATIC_DRAW)
  }

  _getUV(blockId) {
    let uv = this.uvCache.get(blockId)
    if (!uv) {
      uv = resolveBlockAtlasUV(this.atlas, blockId)
      this.uvCache.set(blockId, uv)
    }
    return uv
  }

  render(blocks, projection, view, ambientColor, fogColor, crimsonAmount, flashAmount) {
    if (!blocks || blocks.length === 0) return
    const gl = this.gl
    const count = Math.min(this.maxBlocks, blocks.length)
    const verts = this.vertices
    let vOff = 0

    for (let i = 0; i < count; i++) {
      const blk = blocks[i]
      const lifeRatio = blk.age / Math.max(0.1, blk.maxAge)
      const scale = lifeRatio > 0.72 ? Math.max(0.05, 1.0 - (lifeRatio - 0.72) / 0.28) : 1.0
      const [u0, v0, u1, v1] = this._getUV(blk.blockId)

      const cx = Math.cos(blk.rx), sx = Math.sin(blk.rx)
      const cy = Math.cos(blk.ry), sy = Math.sin(blk.ry)
      const cz = Math.cos(blk.rz), sz = Math.sin(blk.rz)

      // Combined XYZ rotation matrix rows
      const m00 = cy * cz
      const m01 = sx * sy * cz - cx * sz
      const m02 = cx * sy * cz + sx * sz
      const m10 = cy * sz
      const m11 = sx * sy * sz + cx * cz
      const m12 = cx * sy * sz - sx * cz
      const m20 = -sy
      const m21 = sx * cy
      const m22 = cx * cy

      const px = blk.x
      const py = blk.y
      const pz = blk.z

      for (let f = 0; f < 6; f++) {
        const face = CUBE_FACES[f]
        const shade = face.shade
        const fVerts = face.verts
        for (let k = 0; k < 4; k++) {
          const fv = fVerts[k]
          const lx = fv[0] * scale
          const ly = fv[1] * scale
          const lz = fv[2] * scale
          verts[vOff++] = px + m00 * lx + m01 * ly + m02 * lz
          verts[vOff++] = py + m10 * lx + m11 * ly + m12 * lz
          verts[vOff++] = pz + m20 * lx + m21 * ly + m22 * lz
          verts[vOff++] = fv[3] > 0.5 ? u1 : u0
          verts[vOff++] = fv[4] > 0.5 ? v1 : v0
          verts[vOff++] = shade
        }
      }
    }

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProj, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform1i(this.uAtlas, 0)
    gl.uniform3f(this.uAmbient, ambientColor[0], ambientColor[1], ambientColor[2])
    gl.uniform3f(this.uFogColor, fogColor[0], fogColor[1], fogColor[2])
    gl.uniform1f(this.uCrimson, crimsonAmount)
    gl.uniform1f(this.uFlash, flashAmount)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.texture)
    gl.disable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.disable(gl.CULL_FACE)

    const stride = this.strideFloats * 4
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts.subarray(0, vOff))
    gl.enableVertexAttribArray(this.aPos)
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
    gl.enableVertexAttribArray(this.aUV)
    gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 12)
    gl.enableVertexAttribArray(this.aShade)
    gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 20)

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo)
    gl.drawElements(gl.TRIANGLES, count * this.indicesPerBlock, gl.UNSIGNED_SHORT, 0)

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
    gl.enable(gl.CULL_FACE)
  }

  dispose() {
    const gl = this.gl
    if (this.vbo) gl.deleteBuffer(this.vbo)
    if (this.ebo) gl.deleteBuffer(this.ebo)
    if (this.program) gl.deleteProgram(this.program)
  }
}
