// Shared OpenGL/WebGL setup, buffer, texture, uniform, and matrix helpers

export function compileShader(gl, type, src) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, src)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(info)
  }
  return shader
}

export function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc)
  let fs
  try {
    fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  } catch (err) {
    gl.deleteShader(vs)
    throw err
  }
  const prog = gl.createProgram()
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.detachShader(prog, vs)
  gl.detachShader(prog, fs)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog)
    gl.deleteProgram(prog)
    throw new Error(info)
  }
  return prog
}

export function createBuffer(gl, target, data, usage = gl.STATIC_DRAW) {
  const buf = gl.createBuffer()
  gl.bindBuffer(target, buf)
  gl.bufferData(target, data, usage)
  return buf
}

export function createIndexedMesh(gl, vertices, indices, usage = gl.STATIC_DRAW, opts = null) {
  let finalIndices = indices
  let indexType16 = indices instanceof Uint16Array
  if (opts?.allowUint16 && !indexType16 && indices && indices.length > 0) {
    let fits16 = true
    for (let i = 0; i < indices.length; i++) {
      if (indices[i] > 65535) {
        fits16 = false
        break
      }
    }
    if (fits16) {
      finalIndices = new Uint16Array(indices)
      indexType16 = true
    }
  }
  return {
    vbo: createBuffer(gl, gl.ARRAY_BUFFER, vertices, usage),
    ebo: createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, finalIndices, usage),
    indexCount: finalIndices.length,
    indexType16,
  }
}

export function createTexture2D(
  gl,
  width,
  height,
  data = null,
  { filter = gl.NEAREST, wrap = gl.CLAMP_TO_EDGE } = {}
) {
  const tex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
  return tex
}

const _camPosScratch = [0, 4, 0]

export function setFlashlightUniforms(gl, locs, flashlight) {
  if (flashlight && flashlight.active) {
    const dx = flashlight.dir[0]
    const dy = flashlight.dir[1]
    const dz = flashlight.dir[2]
    const len = Math.hypot(dx, dy, dz) || 1
    gl.uniform3f(locs.uFlashlightPos, flashlight.pos[0], flashlight.pos[1], flashlight.pos[2])
    gl.uniform3f(locs.uFlashlightDir, dx / len, dy / len, dz / len)
    gl.uniform1f(locs.uFlashlightOn, 1.0)
  } else {
    gl.uniform3f(locs.uFlashlightPos, 0, 0, 0)
    gl.uniform3f(locs.uFlashlightDir, 0, 0, -1)
    gl.uniform1f(locs.uFlashlightOn, 0.0)
  }
}

export function extractCameraPos(view, cameraPos = null, flashlight = null, fallback = _camPosScratch) {
  if (cameraPos && Number.isFinite(cameraPos[0])) {
    _camPosScratch[0] = cameraPos[0]
    _camPosScratch[1] = cameraPos[1]
    _camPosScratch[2] = cameraPos[2]
    return _camPosScratch
  }
  if (view && view.length >= 16) {
    const tx = view[12], ty = view[13], tz = view[14]
    _camPosScratch[0] = -(view[0] * tx + view[1] * ty + view[2] * tz)
    _camPosScratch[1] = -(view[4] * tx + view[5] * ty + view[6] * tz)
    _camPosScratch[2] = -(view[8] * tx + view[9] * ty + view[10] * tz)
    return _camPosScratch
  }
  if (flashlight?.pos && (flashlight.pos[0] !== 0 || flashlight.pos[1] !== 0 || flashlight.pos[2] !== 0)) {
    _camPosScratch[0] = flashlight.pos[0]
    _camPosScratch[1] = flashlight.pos[1]
    _camPosScratch[2] = flashlight.pos[2]
    return _camPosScratch
  }
  if (fallback !== _camPosScratch) {
    _camPosScratch[0] = fallback[0]
    _camPosScratch[1] = fallback[1]
    _camPosScratch[2] = fallback[2]
  }
  return _camPosScratch
}

export function doesMeshHaveCutoutAlpha(verts, vertStride, uvOffset, texEntry, alphaThreshold = 245) {
  const pixels = texEntry?.pixels
  const w = texEntry?.width || 0
  const h = texEntry?.height || 0
  if (!pixels || w <= 0 || h <= 0 || !verts || verts.length < vertStride * 4) return false
  const step = vertStride * 4
  for (let q = 0; q + step <= verts.length; q += step) {
    let minU = verts[q + uvOffset]
    let maxU = minU
    let minV = verts[q + uvOffset + 1]
    let maxV = minV
    for (let c = 1; c < 4; c++) {
      const o = q + c * vertStride + uvOffset
      const u = verts[o]
      const v = verts[o + 1]
      if (u < minU) minU = u
      else if (u > maxU) maxU = u
      if (v < minV) minV = v
      else if (v > maxV) maxV = v
    }
    const x0 = Math.max(0, Math.min(w - 1, Math.floor(minU * w)))
    const x1 = Math.max(x0, Math.min(w - 1, Math.floor(maxU * w - 1e-4)))
    const y0 = Math.max(0, Math.min(h - 1, Math.floor(minV * h)))
    const y1 = Math.max(y0, Math.min(h - 1, Math.floor(maxV * h - 1e-4)))
    for (let py = y0; py <= y1; py++) {
      const rowOff = py * w
      for (let px = x0; px <= x1; px++) {
        if (pixels[(rowOff + px) * 4 + 3] < alphaThreshold) return true
      }
    }
  }
  return false
}

