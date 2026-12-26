import { mat4 } from 'gl-matrix'
import { Registry } from './registry.js'
import { evaluateWorldLightInto, evaluateWorldSkyLightAt } from './mesher.js'
import { isBoxInFrustum } from './raycast.js'
import { createProgram, createIndexedMesh, setFlashlightUniforms } from './gl_utils.js'
import {
  parseBlockbenchModel,
  parseBlockbenchAnimations,
  evaluateRigPose,
  loadModelFileOrDefault,
  loadAnimationFileOrDefault,
} from './blockbench.js'

const PROJ_VS = `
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

const PROJ_FS = `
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
  varying vec2 vUV;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    vec4 tex = texture2D(uTex, vUV);
    if (tex.a < 0.1) discard;
    float isEmissive = vShade < 0.0 ? 1.0 : 0.0;
    float shadeVal = abs(vShade);
    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5 && isEmissive < 0.5) {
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
    vec3 light = isEmissive > 0.5
      ? vec3(1.18)
      : clamp(effAmbient + uLightColor * 0.94 + vec3(flashContrib), effAmbient, vec3(1.28));
    vec3 lit = tex.rgb * shadeVal * light;
    if (uPosterize > 0.5) {
      lit = floor(lit * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.0, 1.0);
    vec3 finalColor = mix(uFogColor, lit, mix(fogFactor, 1.0, isEmissive * 0.6));
    gl_FragColor = vec4(finalColor, tex.a);
  }
`

export class ProjectileRenderer {
  constructor(gl, atlas) {
    this.gl = gl
    this.atlas = atlas
    this.assetCache = new Map()
    this.modelMatrix = mat4.create()
    this._scaleScratch = [1, 1, 1]
    this._centerOffset = [0, -0.5, 0]
    this._animLayers = [{ anim: null, time: 0, weight: 1.0 }]
    this._lightColorScratch = [0, 0, 0]

    this.program = createProgram(gl, PROJ_VS, PROJ_FS)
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
  }

  getRigAssets(modelFile, animFile, entityTexture = null, itemId = null) {
    if (!modelFile || !this.gl) return null
    const cacheKey = `${modelFile}|${animFile || ''}|${entityTexture || ''}|${itemId || ''}`
    if (this.assetCache.has(cacheKey)) return this.assetCache.get(cacheKey)

    const rawGeo = loadModelFileOrDefault(modelFile)
    if (!rawGeo) {
      this.assetCache.set(cacheKey, null)
      return null
    }

    let uvBox = { u0: 0, v0: 0, u1: 1, v1: 1 }
    let textureObj = null
    if (entityTexture) {
      textureObj = this.atlas?.loadEntityTexture(entityTexture)?.texture || this.atlas?.texture || null
    } else if (itemId) {
      const itemDef = Registry.getItem(itemId)
      if (itemDef && this.atlas) {
        uvBox = this.atlas.getItemModelUV(itemDef)
        textureObj = this.atlas.texture
      }
    } else {
      textureObj = this.atlas?.texture || null
    }

    const rig = parseBlockbenchModel(rawGeo, uvBox, { bedrock: false, encodeEmissive: true })
    const boneBuffers = rig.boneList.map((bone) => {
      if (!bone || bone.indices.length === 0) return null
      const { vbo, ebo, indexCount } = createIndexedMesh(this.gl, bone.vertices, bone.indices)
      return { bone, vbo, ebo, indexCount }
    })

    const rawAnim = animFile ? loadAnimationFileOrDefault(animFile) : null
    const animations = rawAnim ? parseBlockbenchAnimations(rawAnim) : new Map()
    const firstAnim = animations.size > 0 ? animations.values().next().value : null

    const entry = { rig, boneBuffers, animations, firstAnim, texture: textureObj }
    this.assetCache.set(cacheKey, entry)
    return entry
  }

  render(projectiles, world, projection, view, settings, frustumPlanes = null, flashlight = null, ambientColor = null, fogColor = null, elapsedTime = 0, skyColor = null) {
    if (!this.gl || !this.program || !Array.isArray(projectiles) || projectiles.length === 0 || !world) return

    const gl = this.gl
    const far = Math.max(24, settings.renderDistance * 16 - 2)
    const near = Math.max(10, far - 34)
    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = skyColor || amb
    const fc = fogColor || [0.02, 0.022, 0.025]
    const activeDim = world.dimension || Registry.getPrimaryDimensionId()

    let anyRendered = false
    const stride = 6 * Float32Array.BYTES_PER_ELEMENT

    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i]
      if (!p || !p.modelFile || p.dimension !== activeDim) continue
      const px = p.pos[0]
      const py = p.pos[1]
      const pz = p.pos[2]
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue
      if (frustumPlanes && !isBoxInFrustum(frustumPlanes, px - 0.6, py - 0.6, pz - 0.6, px + 0.6, py + 0.6, pz + 0.6)) {
        continue
      }

      const assets = this.getRigAssets(p.modelFile, p.animFile, p.entityTexture, p.itemId)
      if (!assets || !assets.texture) continue

      if (!anyRendered) {
        anyRendered = true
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
      }

      let dx = 0
      let dy = 0
      let dz = -1
      if (Array.isArray(p.vel)) {
        const vLen = Math.hypot(p.vel[0], p.vel[1], p.vel[2])
        if (vLen > 0.05) {
          dx = p.vel[0] / vLen
          dy = p.vel[1] / vLen
          dz = p.vel[2] / vLen
        } else if (Array.isArray(p.facingDir)) {
          dx = p.facingDir[0]; dy = p.facingDir[1]; dz = p.facingDir[2]
        }
      } else if (Array.isArray(p.dir)) {
        dx = p.dir[0]; dy = p.dir[1]; dz = p.dir[2]
      }

      const horiz = Math.hypot(dx, dz)
      const yaw = Math.atan2(-dx, -dz)
      const pitch = Math.atan2(dy, Math.max(1e-5, horiz))
      const sc = p.modelScale ?? 1.0
      this._scaleScratch[0] = sc
      this._scaleScratch[1] = sc
      this._scaleScratch[2] = sc

      mat4.identity(this.modelMatrix)
      mat4.translate(this.modelMatrix, this.modelMatrix, p.pos)
      mat4.rotateY(this.modelMatrix, this.modelMatrix, yaw)
      mat4.rotateX(this.modelMatrix, this.modelMatrix, pitch)
      mat4.scale(this.modelMatrix, this.modelMatrix, this._scaleScratch)
      mat4.translate(this.modelMatrix, this.modelMatrix, this._centerOffset)

      const anim = (p.animClip && assets.animations.get(p.animClip)) || assets.firstAnim || null
      if (anim) {
        const len = Math.max(0.05, anim.length || 0.5)
        this._animLayers[0].anim = anim
        this._animLayers[0].time = (p.age || 0) % len
        evaluateRigPose(assets.rig, this.modelMatrix, this._animLayers)
      } else {
        evaluateRigPose(assets.rig, this.modelMatrix, null)
      }

      const lc = this._lightColorScratch
      evaluateWorldLightInto(world, px, py, pz, elapsedTime, lc)
      const skyW = evaluateWorldSkyLightAt(world, px, py, pz)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, assets.texture)
      gl.uniform1i(this.uTex, 0)
      gl.uniform3f(this.uLightColor, lc[0], lc[1], lc[2])
      gl.uniform1f(this.uSkyLight, skyW)

      for (let b = 0; b < assets.boneBuffers.length; b++) {
        const bb = assets.boneBuffers[b]
        if (!bb || bb.indexCount <= 0) continue
        gl.uniformMatrix4fv(this.uModel, false, bb.bone.worldMatrix)
        gl.bindBuffer(gl.ARRAY_BUFFER, bb.vbo)
        gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
        gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bb.ebo)
        gl.drawElements(gl.TRIANGLES, bb.indexCount, gl.UNSIGNED_INT, 0)
      }
    }

    if (anyRendered) {
      gl.disableVertexAttribArray(this.aPos)
      gl.disableVertexAttribArray(this.aUV)
      gl.disableVertexAttribArray(this.aShade)
      gl.enable(gl.CULL_FACE)
    }
  }

  clearAssetCaches() {
    const gl = this.gl
    if (gl) {
      for (const entry of this.assetCache.values()) {
        if (!entry?.boneBuffers) continue
        for (const bb of entry.boneBuffers) {
          if (!bb) continue
          if (bb.vbo) gl.deleteBuffer(bb.vbo)
          if (bb.ebo) gl.deleteBuffer(bb.ebo)
        }
      }
    }
    this.assetCache.clear()
  }

  dispose() {
    this.clearAssetCaches()
    const gl = this.gl
    if (gl && this.program) {
      gl.deleteProgram(this.program)
      this.program = null
    }
  }
}
