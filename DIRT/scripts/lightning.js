import { Registry } from './registry.js'
import { createProgram } from './gl_utils.js'

const LIGHTNING_VS = `
  attribute vec3 aPosition;
  attribute vec4 aColor;
  uniform mat4 uProjection;
  uniform mat4 uView;
  varying vec4 vColor;
  varying float vFogDepth;
  void main() {
    vec4 viewPos = uView * vec4(aPosition, 1.0);
    gl_Position = uProjection * viewPos;
    vColor = aColor;
    vFogDepth = -viewPos.z;
  }
`

const LIGHTNING_FS = `
  precision mediump float;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uAlphaScale;
  varying vec4 vColor;
  varying float vFogDepth;
  void main() {
    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.25, 1.0);
    vec3 col = mix(uFogColor, vColor.rgb, fogFactor);
    gl_FragColor = vec4(col, vColor.a * uAlphaScale);
  }
`

function pushBoxPrism(verts, x0, y0, z0, x1, y1, z1, r, g, b, a) {
  const dx = x1 - x0
  const dy = y1 - y0
  const dz = z1 - z0
  const len = Math.hypot(dx, dy, dz) || 1
  // Build two orthogonal side basis vectors perpendicular to segment direction
  const ux = dx / len
  const uy = dy / len
  const uz = dz / len
  let sx = uz
  let sy = 0
  let sz = -ux
  let sl = Math.hypot(sx, sy, sz)
  if (sl < 1e-4) {
    sx = 1; sy = 0; sz = 0; sl = 1
  }
  sx /= sl; sy /= sl; sz /= sl
  const tx = uy * sz - uz * sy
  const ty = uz * sx - ux * sz
  const tz = ux * sy - uy * sx

  const pushTri = (ax, ay, az, bx, by, bz, cx, cy, cz) => {
    verts.push(ax, ay, az, r, g, b, a, bx, by, bz, r, g, b, a, cx, cy, cz, r, g, b, a)
  }

  // Return helper that creates a half-width w prism
  return (w) => {
    const p0 = [x0 - sx * w - tx * w, y0 - sy * w - ty * w, z0 - sz * w - tz * w]
    const p1 = [x0 + sx * w - tx * w, y0 + sy * w - ty * w, z0 + sz * w - tz * w]
    const p2 = [x0 + sx * w + tx * w, y0 + sy * w + ty * w, z0 + sz * w + tz * w]
    const p3 = [x0 - sx * w + tx * w, y0 - sy * w + ty * w, z0 - sz * w + tz * w]
    const q0 = [x1 - sx * w - tx * w, y1 - sy * w - ty * w, z1 - sz * w - tz * w]
    const q1 = [x1 + sx * w - tx * w, y1 + sy * w - ty * w, z1 + sz * w - tz * w]
    const q2 = [x1 + sx * w + tx * w, y1 + sy * w + ty * w, z1 + sz * w + tz * w]
    const q3 = [x1 - sx * w + tx * w, y1 - sy * w + ty * w, z1 - sz * w + tz * w]
    const quad = (a, b, c, d) => {
      pushTri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
      pushTri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2])
    }
    quad(p0, p1, q1, q0)
    quad(p1, p2, q2, q1)
    quad(p2, p3, q3, q2)
    quad(p3, p0, q0, q3)
  }
}

export class LightningSystem {
  constructor(gl) {
    this.gl = gl
    this.bolts = []
    this.flashIntensity = 0
    this.nextAutoStrikeTimer = 2.4
    this._vaoExt = gl ? gl.getExtension('OES_vertex_array_object') : null
    if (gl) {
      this.program = createProgram(gl, LIGHTNING_VS, LIGHTNING_FS)
      this.aPos = gl.getAttribLocation(this.program, 'aPosition')
      this.aColor = gl.getAttribLocation(this.program, 'aColor')
      this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
      this.uView = gl.getUniformLocation(this.program, 'uView')
      this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
      this.uFogNear = gl.getUniformLocation(this.program, 'uFogNear')
      this.uFogFar = gl.getUniformLocation(this.program, 'uFogFar')
      this.uAlphaScale = gl.getUniformLocation(this.program, 'uAlphaScale')
      this.vbo = gl.createBuffer()
    } else {
      this.program = null
      this.vbo = null
    }
  }

  clear() {
    this.bolts.length = 0
    this.flashIntensity = 0
    this.nextAutoStrikeTimer = 2.2 + Math.random() * 2.5
  }

  _buildBoltVertices(x, y, z) {
    const verts = []
    const segCount = 6
    const skyTopY = y + 46
    const pts = [[x, y, z]]
    let cx = x
    let cz = z
    for (let i = 1; i <= segCount; i++) {
      const t = i / segCount
      const sy = y + t * (skyTopY - y)
      const jitter = i === segCount ? 0.5 : 1.75
      cx += (Math.random() - 0.5) * 2 * jitter
      cz += (Math.random() - 0.5) * 2 * jitter
      pts.push([cx, sy, cz])
    }

    // Main jagged trunk: outer royal-cyan glow + inner blinding white core
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      const outer = pushBoxPrism(verts, a[0], a[1], a[2], b[0], b[1], b[2], 0.55, 0.78, 1.0, 0.42)
      outer(0.42)
      const inner = pushBoxPrism(verts, a[0], a[1], a[2], b[0], b[1], b[2], 0.96, 0.98, 1.0, 0.98)
      inner(0.18)

      // 1-2 branching forks mid-bolt like Minecraft lightning
      if (i >= 1 && i <= 4 && Math.random() < 0.65) {
        const bx1 = a[0] + (Math.random() - 0.5) * 4.5
        const by1 = a[1] - 4.0 - Math.random() * 3.5
        const bz1 = a[2] + (Math.random() - 0.5) * 4.5
        const brOuter = pushBoxPrism(verts, a[0], a[1], a[2], bx1, by1, bz1, 0.50, 0.74, 1.0, 0.34)
        brOuter(0.24)
        const brInner = pushBoxPrism(verts, a[0], a[1], a[2], bx1, by1, bz1, 0.94, 0.97, 1.0, 0.92)
        brInner(0.10)
      }
    }
    return new Float32Array(verts)
  }

  spawnBolt(x, y, z, { audio = null, particles = null, player = null, armorDefense = 0, onHurt = null, damageRadius = 2.4 } = {}) {
    const verts = this._buildBoltVertices(x, y, z)
    this.bolts.push({
      x,
      y,
      z,
      verts,
      vertCount: verts.length / 7,
      elapsed: 0,
      duration: 0.46,
    })
    this.flashIntensity = 1.0
    if (audio) {
      if (typeof audio.play3D === 'function') {
        audio.play3D('thunder_strike', [x, y + 2, z], {
          volume: 0.95,
          pitchMin: 0.88,
          pitchMax: 1.12,
          maxDistance: 120,
          rolloff: 0.85,
          reverb: 1.0,
        })
      } else {
        audio.play?.('thunder_strike', {
          volume: 0.92,
          pitchMin: 0.88,
          pitchMax: 1.12,
        })
      }
    }
    if (particles && typeof particles.spawnEffect === 'function') {
      particles.spawnEffect('electrical_spark', [x, y + 0.35, z], { count: 14 })
      particles.spawnEffect('smoke_puff', [x, y + 0.25, z], { count: 3 })
    }
    if (player && !player.isCreative && player.health > 0) {
      const dist = Math.hypot(player.position[0] - x, player.position[2] - z)
      if (dist <= damageRadius && Math.abs(player.position[1] - y) <= 3.5) {
        const dealt = player.applyDamage(5, armorDefense, false, onHurt, false)
        if (dealt > 0 && Array.isArray(player.velocity)) {
          const kLen = dist > 0.05 ? dist : 1
          const dx = dist > 0.05 ? (player.position[0] - x) / kLen : 0
          const dz = dist > 0.05 ? (player.position[2] - z) / kLen : 0
          player.velocity[0] += dx * 5.2
          player.velocity[1] = Math.max(player.velocity[1], 4.5)
          player.velocity[2] += dz * 5.2
        }
      }
    }
  }

  update(dt, world, player, particles, audio, { armorDefense = 0, onHurt = null, thunderstorm = false } = {}) {
    if (this.flashIntensity > 0) {
      this.flashIntensity = Math.max(0, this.flashIntensity - dt * 3.1)
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]
      b.elapsed += dt
      if (b.elapsed >= b.duration) {
        this.bolts.splice(i, 1)
      }
    }

    const dimDef = world?.dimension ? Registry.getDimensionDef(world.dimension) : null
    const stormActive = Boolean(dimDef?.lightningEnabled || thunderstorm)
    if (!stormActive || !world || !player) return

    this.nextAutoStrikeTimer -= dt
    if (this.nextAutoStrikeTimer <= 0) {
      this.nextAutoStrikeTimer = thunderstorm && !dimDef?.lightningEnabled
        ? (6.5 + Math.random() * 11.5)
        : (3.2 + Math.random() * 4.8)
      const px = player.position[0]
      const pz = player.position[2]
      for (let attempt = 0; attempt < 8; attempt++) {
        const ang = Math.random() * Math.PI * 2
        const dist = thunderstorm && !dimDef?.lightningEnabled
          ? (24 + Math.random() * 58)
          : (16 + Math.random() * 46)
        const sx = Math.floor(px + Math.cos(ang) * dist) + 0.5
        const sz = Math.floor(pz + Math.sin(ang) * dist) + 0.5
        // Strike outdoors in the barren storm plains (outside central castle walls -25..25)
        if (dimDef?.lightningEnabled && Math.abs(sx) <= 25 && Math.abs(sz) <= 25) continue
        const ix = Math.floor(sx)
        const iz = Math.floor(sz)
        const sy = typeof world.getStormBarrensGroundY === 'function' && dimDef?.lightningEnabled
          ? world.getStormBarrensGroundY(ix, iz) + 1
          : (typeof world.getSurfaceHeight === 'function' ? world.getSurfaceHeight(ix, iz) : 4)
        this.spawnBolt(sx, sy, sz, { audio, particles, player, armorDefense, onHurt })
        break
      }
    }
  }

  render(projection, view, fogColor, fogNear, fogFar) {
    if (!this.gl || !this.program || this.bolts.length === 0) return
    const gl = this.gl
    const vaoExt = this._vaoExt
    if (vaoExt) vaoExt.bindVertexArrayOES(null)

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uFogColor, fogColor[0], fogColor[1], fogColor[2])
    gl.uniform1f(this.uFogNear, fogNear)
    gl.uniform1f(this.uFogFar, fogFar)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)

    const stride = 7 * Float32Array.BYTES_PER_ELEMENT
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aColor)
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
    gl.vertexAttribPointer(this.aColor, 4, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)

    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i]
      // Minecraft-style multi-flicker pulse
      const t = b.elapsed / b.duration
      const flicker = ((Math.floor(b.elapsed * 26) % 2) === 0 ? 1.0 : 0.45) * Math.max(0, 1.0 - t * 0.65)
      gl.uniform1f(this.uAlphaScale, flicker)
      gl.bufferData(gl.ARRAY_BUFFER, b.verts, gl.DYNAMIC_DRAW)
      gl.drawArrays(gl.TRIANGLES, 0, b.vertCount)
    }

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aColor)
    gl.enable(gl.CULL_FACE)
    gl.depthMask(true)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.disable(gl.BLEND)
  }

  dispose() {
    if (!this.gl) return
    if (this.vbo) this.gl.deleteBuffer(this.vbo)
    if (this.program) this.gl.deleteProgram(this.program)
  }
}
