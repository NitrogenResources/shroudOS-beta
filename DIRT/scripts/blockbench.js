import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mat4, vec3 } from 'gl-matrix'
import { shadeFromNormal } from './utils.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MODELS_DIR = path.resolve(__dirname, '../assets/models')
const ANIMS_DIR = path.resolve(__dirname, '../assets/animations')

const DEG_TO_RAD = Math.PI / 180
const FACE_DEFS = [
  {
    name: 'up', shade: 1.0,
    corners: [[0, 1, 0, 0, 0], [0, 1, 1, 0, 1], [1, 1, 1, 1, 1], [1, 1, 0, 1, 0]],
  },
  {
    name: 'down', shade: 0.55,
    corners: [[0, 0, 0, 0, 1], [1, 0, 0, 1, 1], [1, 0, 1, 1, 0], [0, 0, 1, 0, 0]],
  },
  {
    name: 'south', shade: 0.85,
    corners: [[0, 0, 1, 0, 1], [1, 0, 1, 1, 1], [1, 1, 1, 1, 0], [0, 1, 1, 0, 0]],
  },
  {
    name: 'north', shade: 0.78,
    corners: [[1, 0, 0, 0, 1], [0, 0, 0, 1, 1], [0, 1, 0, 1, 0], [1, 1, 0, 0, 0]],
  },
  {
    name: 'east', shade: 0.80,
    corners: [[1, 0, 1, 0, 1], [1, 0, 0, 1, 1], [1, 1, 0, 1, 0], [1, 1, 1, 0, 0]],
  },
  {
    name: 'west', shade: 0.70,
    corners: [[0, 0, 0, 0, 1], [0, 0, 1, 1, 1], [0, 1, 1, 1, 0], [0, 1, 0, 0, 0]],
  },
]

const _velumGeoCache = new WeakMap()

export function extractVelumGeometry(rawJson) {
  if (!rawJson || typeof rawJson !== 'object') return null
  if (_velumGeoCache.has(rawJson)) return _velumGeoCache.get(rawJson)
  let geo = null
  if (Array.isArray(rawJson['velum:geometry'])) {
    geo = rawJson['velum:geometry'][0] || null
  } else {
    const geoKey = Object.keys(rawJson).find((k) => k.startsWith('geometry.'))
    geo = geoKey ? rawJson[geoKey] : null
  }
  _velumGeoCache.set(rawJson, geo)
  return geo
}

function getBedrockGeometry(rawJson) {
  return extractVelumGeometry(rawJson)
}

function getFaceUVRect(cube, faceName, texW, texH, bedrock = true) {
  const [w, h, d] = cube.size || [1, 1, 1]

  if (Array.isArray(cube.uv)) {
    const [u, v] = cube.uv
    const mirror = Boolean(cube.mirror)
    const bw = Math.floor(Math.max(0, w))
    const bh = Math.floor(Math.max(0, h))
    const bd = Math.floor(Math.max(0, d))
    const rects = bedrock
      ? {
          up:    [u + bd,           v,      bw, bd],
          down:  [u + bd + bw,      v,      bw, bd],
          east:  mirror ? [u + bd + bw, v + bd, bd, bh] : [u,           v + bd, bd, bh],
          north: [u + bd,           v + bd, bw, bh],
          west:  mirror ? [u,           v + bd, bd, bh] : [u + bd + bw, v + bd, bd, bh],
          south: [u + bd + bw + bd, v + bd, bw, bh],
        }
      : {
          up:    [u + bd,           v,      bw, bd],
          down:  [u + bd + bw,      v,      bw, bd],
          west:  [u,                v + bd, bd, bh],
          north: [u + bd,           v + bd, bw, bh],
          east:  [u + bd + bw,      v + bd, bd, bh],
          south: [u + bd + bw + bd, v + bd, bw, bh],
        }
    const r = rects[faceName] || [0, 0, texW, texH]
    return mirror ? [r[0] + r[2], r[1], -r[2], r[3]] : r
  }

  if (cube.uv && typeof cube.uv === 'object') {
    const lookupName = bedrock
      ? (faceName === 'east' ? 'west' : faceName === 'west' ? 'east' : faceName)
      : faceName
    const f = cube.uv[lookupName]
    if (f) {
      const [fu, fv] = f.uv || [0, 0]
      const [fw, fh] = f.uv_size || [w, h]
      return bedrock ? [fu + fw, fv, -fw, fh] : [fu, fv, fw, fh]
    }
  }

  return [0, 0, texW, texH]
}

function clampRectUV(px, py, pw, ph, texW, texH) {
  const epsU = Math.abs(pw) > 1e-4 ? Math.min(0.003, Math.abs(pw) * 0.005) * (pw >= 0 ? 1 : -1) : 0
  const epsV = Math.abs(ph) > 1e-4 ? Math.min(0.003, Math.abs(ph) * 0.005) * (ph >= 0 ? 1 : -1) : 0
  return [
    (px + epsU) / texW,
    (px + pw - epsU) / texW,
    (py + epsV) / texH,
    (py + ph - epsV) / texH,
  ]
}

function normalizeUvRotation(raw) {
  const n = Math.round((Number(raw) || 0) / 90) * 90
  return ((n % 360) + 360) % 360
}

function applyUvRotation(cu, cv, rotDeg) {
  if (rotDeg === 90) return [1 - cv, cu]
  if (rotDeg === 180) return [1 - cu, 1 - cv]
  if (rotDeg === 270) return [cv, 1 - cu]
  return [cu, cv]
}

function isZeroAreaFace(faceName, sx, sy, sz) {
  if (faceName === 'up' || faceName === 'down') return Math.abs(sx) < 1e-6 || Math.abs(sz) < 1e-6
  if (faceName === 'north' || faceName === 'south') return Math.abs(sx) < 1e-6 || Math.abs(sy) < 1e-6
  return Math.abs(sy) < 1e-6 || Math.abs(sz) < 1e-6
}

export function buildCubeGeometry(cube, uvBox, texW = 16, texH = 16, scale = 1 / 16, bedrock = true, encodeEmissive = false) {
  const inf = cube.inflate || 0
  const [rawOx, rawOy, rawOz] = cube.origin || [0, 0, 0]
  const [rawSx, rawSy, rawSz] = cube.size || [1, 1, 1]

  const ox = (bedrock ? -(rawOx + rawSx) : rawOx) - inf
  const oy = rawOy - inf
  const oz = rawOz - inf
  const sx = rawSx + inf * 2
  const sy = rawSy + inf * 2
  const sz = rawSz + inf * 2

  let cubeMat = null
  if (Array.isArray(cube.rotation)) {
    const rawCp = cube.pivot
    const cp = rawCp
      ? [bedrock ? -rawCp[0] : rawCp[0], rawCp[1], rawCp[2]]
      : [ox + sx / 2, oy + sy / 2, oz + sz / 2]
    const sign = bedrock ? -1 : 1
    cubeMat = mat4.create()
    mat4.translate(cubeMat, cubeMat, [cp[0] * scale, cp[1] * scale, cp[2] * scale])
    mat4.rotateZ(cubeMat, cubeMat, sign * (cube.rotation[2] || 0) * DEG_TO_RAD)
    mat4.rotateY(cubeMat, cubeMat, sign * (cube.rotation[1] || 0) * DEG_TO_RAD)
    mat4.rotateX(cubeMat, cubeMat, sign * (cube.rotation[0] || 0) * DEG_TO_RAD)
    mat4.translate(cubeMat, cubeMat, [-cp[0] * scale, -cp[1] * scale, -cp[2] * scale])
  }

  const verts = []
  const indices = []
  const tmp = vec3.create()
  let vCount = 0
  const atlasSpanU = uvBox.u1 - uvBox.u0
  const atlasSpanV = uvBox.v1 - uvBox.v0
  const isCubeEmissive = Boolean(encodeEmissive && cube.emissive)

  for (const face of FACE_DEFS) {
    if (isZeroAreaFace(face.name, sx, sy, sz)) continue
    let faceEmissive = isCubeEmissive
    let uvRot = 0
    if (cube.uv && typeof cube.uv === 'object' && !Array.isArray(cube.uv)) {
      const lookupName = bedrock
        ? (face.name === 'east' ? 'west' : face.name === 'west' ? 'east' : face.name)
        : face.name
      const faceSpec = cube.uv[lookupName]
      if (!faceSpec) continue
      if (encodeEmissive && faceSpec.emissive) faceEmissive = true
      uvRot = normalizeUvRotation(faceSpec.uv_rotation)
    }

    const [px, py, pw, ph] = getFaceUVRect(cube, face.name, texW, texH, bedrock)
    const [nu0, nu1, nv0, nv1] = clampRectUV(px, py, pw, ph, texW, texH)
    const fu0 = uvBox.u0 + nu0 * atlasSpanU
    const fu1 = uvBox.u0 + nu1 * atlasSpanU
    const fv0 = uvBox.v0 + nv0 * atlasSpanV
    const fv1 = uvBox.v0 + nv1 * atlasSpanV
    const outShade = faceEmissive ? -face.shade : face.shade

    for (const [cx, cy, cz, cu, cv] of face.corners) {
      vec3.set(tmp, (ox + cx * sx) * scale, (oy + cy * sy) * scale, (oz + cz * sz) * scale)
      if (cubeMat) vec3.transformMat4(tmp, tmp, cubeMat)
      const [ru, rv] = applyUvRotation(cu, cv, uvRot)
      verts.push(tmp[0], tmp[1], tmp[2], ru === 0 ? fu0 : fu1, rv === 0 ? fv0 : fv1, outShade)
    }
    indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
    vCount += 4
  }

  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
  }
}

export function parseBlockbenchModel(rawJson, uvBox, options = {}) {
  const bedrock = options?.bedrock !== false
  const encodeEmissive = Boolean(options?.encodeEmissive)
  if (!rawJson || typeof rawJson !== 'object') {
    return { bonesByName: new Map(), boneList: [], bedrock }
  }

  if (Array.isArray(rawJson.elements)) {
    const bones = [{
      name: 'root',
      parent: null,
      pivot: [8, 8, 8],
      rotation: [0, 0, 0],
      cubes: rawJson.elements.map((el) => ({
        origin: [el.from[0] - 8, el.from[1] - 8, el.from[2] - 8],
        size: [el.to[0] - el.from[0], el.to[1] - el.from[1], el.to[2] - el.from[2]],
      })),
    }]
    return buildBonesFromData(bones, uvBox, 16, 16, bedrock, encodeEmissive)
  }

  const geo = getBedrockGeometry(rawJson)
  const texW = Math.max(1, Number(geo?.description?.texture_width ?? geo?.texturewidth) || 16)
  const texH = Math.max(1, Number(geo?.description?.texture_height ?? geo?.textureheight) || 16)
  return buildBonesFromData(geo?.bones || [], uvBox, texW, texH, bedrock, encodeEmissive)
}

function buildBonesFromData(rawBones, uvBox, texW, texH, bedrock = true, encodeEmissive = false) {
  const bonesByName = new Map()
  const rawOrder = []

  for (const b of rawBones) {
    const verts = []
    const indices = []
    let vOffset = 0

    for (const cube of b.cubes || []) {
      const geom = buildCubeGeometry(cube, uvBox, texW, texH, 1 / 16, bedrock, encodeEmissive || Boolean(b.emissive))
      for (let i = 0; i < geom.vertices.length; i++) verts.push(geom.vertices[i])
      for (let i = 0; i < geom.indices.length; i++) indices.push(geom.indices[i] + vOffset)
      vOffset += geom.vertices.length / 6
    }

    const rot = b.rotation || b.bind_pose_rotation || [0, 0, 0]
    const piv = b.pivot || [0, 0, 0]
    const rawPx = Number(piv[0]) || 0
    const bone = {
      name: b.name,
      parent: b.parent || null,
      pivot: [bedrock ? -rawPx : rawPx, Number(piv[1]) || 0, Number(piv[2]) || 0],
      rotation: [Number(rot[0]) || 0, Number(rot[1]) || 0, Number(rot[2]) || 0],
      vertices: new Float32Array(verts),
      indices: new Uint32Array(indices),
      worldMatrix: mat4.create(),
      localMatrix: mat4.create(),
    }
    bonesByName.set(bone.name, bone)
    rawOrder.push(bone)
  }

  const boneList = []
  const visited = new Set()
  const visit = (bone) => {
    if (!bone || visited.has(bone.name)) return
    visited.add(bone.name)
    if (bone.parent && bonesByName.has(bone.parent)) {
      bone.parentBone = bonesByName.get(bone.parent)
      visit(bone.parentBone)
    } else {
      bone.parentBone = null
    }
    boneList.push(bone)
  }
  for (const b of rawOrder) visit(b)

  return { bonesByName, boneList, bedrock }
}

const _molangCache = new Map()
const _numLiteralRe = /^[+-]?(\d+\.?\d*|\.\d+)$/

function _constNode(val) {
  return { isConst: true, constVal: val, fn: () => val }
}

function _dynNode(fn) {
  return { isConst: false, constVal: 0, fn }
}

function _compileMolangQuery(ident) {
  switch (ident) {
    case 'query.anim_time': case 'q.anim_time':
      return _dynNode((ctx, animTime) => animTime)
    case 'query.life_time': case 'q.life_time':
    case 'query.age': case 'q.age':
      return _dynNode((ctx, animTime) => ctx?.lifeTime ?? animTime)
    case 'query.movement_speed': case 'q.movement_speed':
      return _dynNode((ctx) => ctx?.movementSpeed ?? ctx?.groundSpeed ?? 0)
    case 'query.ground_speed': case 'q.ground_speed':
      return _dynNode((ctx) => ctx?.groundSpeed ?? ctx?.movementSpeed ?? 0)
    case 'query.modified_move_speed': case 'q.modified_move_speed':
      return _dynNode((ctx) => ctx?.modifiedMoveSpeed ?? Math.min(1.5, (ctx?.groundSpeed ?? ctx?.movementSpeed ?? 0) / 4.2))
    case 'query.modified_distance_moved': case 'q.modified_distance_moved':
    case 'query.walk_distance': case 'q.walk_distance':
      return _dynNode((ctx) => ctx?.walkDistance ?? 0)
    case 'query.vertical_speed': case 'q.vertical_speed':
      return _dynNode((ctx) => ctx?.verticalSpeed ?? 0)
    case 'query.is_on_ground': case 'q.is_on_ground':
    case 'query.on_ground': case 'q.on_ground':
      return _dynNode((ctx) => (ctx?.isOnGround === undefined ? 1 : (ctx.isOnGround ? 1 : 0)))
    case 'query.is_moving': case 'q.is_moving':
      return _dynNode((ctx) => (ctx?.isMoving ? 1 : 0))
    case 'query.is_in_water': case 'q.is_in_water':
      return _dynNode((ctx) => (ctx?.isInWater ? 1 : 0))
    case 'query.is_frozen': case 'q.is_frozen':
      return _dynNode((ctx) => (ctx?.isFrozen ? 1 : 0))
    case 'query.is_aggro': case 'q.is_aggro':
      return _dynNode((ctx) => (ctx?.isAggro ? 1 : 0))
    case 'query.hurt_time': case 'q.hurt_time':
      return _dynNode((ctx) => ctx?.hurtTime ?? 0)
    case 'query.yaw_speed': case 'q.yaw_speed':
      return _dynNode((ctx) => ctx?.yawSpeed ?? 0)
    case 'query.aim_pitch': case 'q.aim_pitch':
      return _dynNode((ctx) => ctx?.aimPitch ?? 0)
    default:
      return _dynNode((_ctx, _animTime, fallback) => fallback)
  }
}

function compileMolang(rawStr) {
  const trimmed = rawStr.trim()
  if (!trimmed) return _dynNode((_ctx, _animTime, fallback) => fallback)
  let compiled = _molangCache.get(trimmed)
  if (compiled) return compiled

  if (_numLiteralRe.test(trimmed)) {
    const n = Number(trimmed)
    compiled = Number.isFinite(n)
      ? _constNode(n)
      : _dynNode((_ctx, _animTime, fallback) => fallback)
    if (_molangCache.size >= 4096) _molangCache.clear()
    _molangCache.set(trimmed, compiled)
    return compiled
  }

  let i = 0
  const s = trimmed
  const len = s.length
  const skipWs = () => { while (i < len && s[i] <= ' ') i++ }

  const combineUnary = (fn, a) => {
    if (a.isConst) {
      const v = fn(a.constVal)
      return Number.isFinite(v) ? _constNode(v) : _dynNode((_c, _t, fb) => fb)
    }
    const af = a.fn
    return _dynNode((ctx, t, fb) => fn(af(ctx, t, fb)))
  }

  const combineBinary = (fn, a, b) => {
    if (a.isConst && b.isConst) {
      const v = fn(a.constVal, b.constVal)
      return Number.isFinite(v) ? _constNode(v) : _dynNode((_c, _t, fb) => fb)
    }
    const af = a.fn
    const bf = b.fn
    return _dynNode((ctx, t, fb) => fn(af(ctx, t, fb), bf(ctx, t, fb)))
  }

  const parseExpr = () => parseTernary()

  const parseTernary = () => {
    const cond = parseOr()
    skipWs()
    if (s[i] === '?') {
      i++
      const tNode = parseTernary()
      skipWs()
      if (s[i] === ':') i++
      const fNode = parseTernary()
      if (cond.isConst) return cond.constVal ? tNode : fNode
      const cf = cond.fn, tf = tNode.fn, ff = fNode.fn
      return _dynNode((ctx, t, fb) => (cf(ctx, t, fb) ? tf(ctx, t, fb) : ff(ctx, t, fb)))
    }
    return cond
  }

  const parseOr = () => {
    let left = parseAnd()
    while (true) {
      skipWs()
      if (s[i] === '|' && s[i + 1] === '|') {
        i += 2
        const right = parseAnd()
        left = combineBinary((l, r) => ((l || r) ? 1 : 0), left, right)
      } else break
    }
    return left
  }

  const parseAnd = () => {
    let left = parseCmp()
    while (true) {
      skipWs()
      if (s[i] === '&' && s[i + 1] === '&') {
        i += 2
        const right = parseCmp()
        left = combineBinary((l, r) => ((l && r) ? 1 : 0), left, right)
      } else break
    }
    return left
  }

  const parseCmp = () => {
    let left = parseAdd()
    while (true) {
      skipWs()
      const c0 = s[i], c1 = s[i + 1]
      if (c0 === '=' && c1 === '=') {
        i += 2
        const right = parseAdd()
        left = combineBinary((l, r) => (l === r ? 1 : 0), left, right)
      } else if (c0 === '!' && c1 === '=') {
        i += 2
        const right = parseAdd()
        left = combineBinary((l, r) => (l !== r ? 1 : 0), left, right)
      } else if (c0 === '<' && c1 === '=') {
        i += 2
        const right = parseAdd()
        left = combineBinary((l, r) => (l <= r ? 1 : 0), left, right)
      } else if (c0 === '>' && c1 === '=') {
        i += 2
        const right = parseAdd()
        left = combineBinary((l, r) => (l >= r ? 1 : 0), left, right)
      } else if (c0 === '<') {
        i++
        const right = parseAdd()
        left = combineBinary((l, r) => (l < r ? 1 : 0), left, right)
      } else if (c0 === '>') {
        i++
        const right = parseAdd()
        left = combineBinary((l, r) => (l > r ? 1 : 0), left, right)
      } else break
    }
    return left
  }

  const parseAdd = () => {
    let left = parseMul()
    while (true) {
      skipWs()
      if (s[i] === '+') {
        i++
        left = combineBinary((l, r) => l + r, left, parseMul())
      } else if (s[i] === '-') {
        i++
        left = combineBinary((l, r) => l - r, left, parseMul())
      } else break
    }
    return left
  }

  const parseMul = () => {
    let left = parseUnary()
    while (true) {
      skipWs()
      if (s[i] === '*') {
        i++
        left = combineBinary((l, r) => l * r, left, parseUnary())
      } else if (s[i] === '/') {
        i++
        left = combineBinary((l, r) => (r === 0 ? 0 : l / r), left, parseUnary())
      } else break
    }
    return left
  }

  const parseUnary = () => {
    skipWs()
    if (s[i] === '-') { i++; return combineUnary((v) => -v, parseUnary()) }
    if (s[i] === '+') { i++; return parseUnary() }
    if (s[i] === '!') { i++; return combineUnary((v) => (v ? 0 : 1), parseUnary()) }
    return parsePrimary()
  }

  const parsePrimary = () => {
    skipWs()
    if (s[i] === '(') {
      i++
      const val = parseExpr()
      skipWs()
      if (s[i] === ')') i++
      return val
    }
    const start = i
    if ((s[i] >= '0' && s[i] <= '9') || s[i] === '.') {
      while (i < len && ((s[i] >= '0' && s[i] <= '9') || s[i] === '.')) i++
      return _constNode(Number.parseFloat(s.slice(start, i)) || 0)
    }
    if ((s[i] >= 'a' && s[i] <= 'z') || (s[i] >= 'A' && s[i] <= 'Z') || s[i] === '_') {
      while (i < len && /[a-zA-Z0-9_.]/.test(s[i])) i++
      const ident = s.slice(start, i).toLowerCase()
      skipWs()
      if (s[i] === '(') {
        i++
        const args = []
        skipWs()
        if (s[i] !== ')') {
          while (true) {
            args.push(parseExpr())
            skipWs()
            if (s[i] === ',') { i++; continue }
            break
          }
        }
        if (s[i] === ')') i++
        const aNode = args[0] ?? _constNode(0)
        const bNode = args[1] ?? _constNode(0)
        const cNode = args[2] ?? _constNode(0)
        switch (ident) {
          case 'math.sin': return combineUnary((a) => Math.sin(a * DEG_TO_RAD), aNode)
          case 'math.cos': return combineUnary((a) => Math.cos(a * DEG_TO_RAD), aNode)
          case 'math.tan': return combineUnary((a) => Math.tan(a * DEG_TO_RAD), aNode)
          case 'math.asin': return combineUnary((a) => Math.asin(Math.max(-1, Math.min(1, a))) / DEG_TO_RAD, aNode)
          case 'math.acos': return combineUnary((a) => Math.acos(Math.max(-1, Math.min(1, a))) / DEG_TO_RAD, aNode)
          case 'math.atan': return combineUnary((a) => Math.atan(a) / DEG_TO_RAD, aNode)
          case 'math.atan2': return combineBinary((a, b) => Math.atan2(a, b) / DEG_TO_RAD, aNode, bNode)
          case 'math.abs': return combineUnary(Math.abs, aNode)
          case 'math.floor': return combineUnary(Math.floor, aNode)
          case 'math.ceil': return combineUnary(Math.ceil, aNode)
          case 'math.round': return combineUnary(Math.round, aNode)
          case 'math.trunc': return combineUnary(Math.trunc, aNode)
          case 'math.sqrt': return combineUnary((a) => Math.sqrt(Math.max(0, a)), aNode)
          case 'math.pow': return combineBinary(Math.pow, aNode, bNode)
          case 'math.min': return combineBinary(Math.min, aNode, bNode)
          case 'math.max': return combineBinary(Math.max, aNode, bNode)
          case 'math.clamp': {
            if (aNode.isConst && bNode.isConst && cNode.isConst) {
              const v = Math.max(bNode.constVal, Math.min(cNode.constVal, aNode.constVal))
              return Number.isFinite(v) ? _constNode(v) : _dynNode((_c, _t, fb) => fb)
            }
            const af = aNode.fn, bf = bNode.fn, cf = cNode.fn
            return _dynNode((ctx, t, fb) => Math.max(bf(ctx, t, fb), Math.min(cf(ctx, t, fb), af(ctx, t, fb))))
          }
          case 'math.lerp': {
            if (aNode.isConst && bNode.isConst && cNode.isConst) {
              const av = aNode.constVal, bv = bNode.constVal, cv = cNode.constVal
              const v = av + (bv - av) * cv
              return Number.isFinite(v) ? _constNode(v) : _dynNode((_c, _t, fb) => fb)
            }
            const af = aNode.fn, bf = bNode.fn, cf = cNode.fn
            return _dynNode((ctx, t, fb) => {
              const av = af(ctx, t, fb)
              return av + (bf(ctx, t, fb) - av) * cf(ctx, t, fb)
            })
          }
          case 'math.hermite_blend': return combineUnary((a) => {
            const t = Math.max(0, Math.min(1, a))
            return 3 * t * t - 2 * t * t * t
          }, aNode)
          case 'math.mod': return combineBinary((a, b) => (b === 0 ? 0 : a % b), aNode, bNode)
          case 'math.exp': return combineUnary(Math.exp, aNode)
          default: return _dynNode((_ctx, _t, fallback) => fallback)
        }
      }
      if (ident.startsWith('query.') || ident.startsWith('q.')) return _compileMolangQuery(ident)
      if (ident === 'math.pi') return _constNode(Math.PI)
      if (ident === 'true') return _constNode(1)
      if (ident === 'false') return _constNode(0)
      return _dynNode((_ctx, _t, fallback) => fallback)
    }
    return _dynNode((_ctx, _t, fallback) => fallback)
  }

  try {
    compiled = parseExpr()
  } catch {
    compiled = _dynNode((_ctx, _t, fallback) => fallback)
  }

  if (_molangCache.size >= 4096) _molangCache.clear()
  _molangCache.set(trimmed, compiled)
  return compiled
}

export function evalMolangScalar(raw, ctxOrTime, fallback = 0) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback
  if (typeof raw !== 'string') return fallback
  let compiled = _molangCache.get(raw)
  if (!compiled) {
    if (!raw.trim()) return fallback
    compiled = compileMolang(raw)
  }
  if (compiled.isConst) return compiled.constVal
  const ctx = ctxOrTime && typeof ctxOrTime === 'object' ? ctxOrTime : null
  const animTime = ctx ? (Number(ctx.animTime) || 0) : (Number(ctxOrTime) || 0)
  const out = compiled.fn(ctx, animTime, fallback)
  return Number.isFinite(out) ? out : fallback
}

function compileScalarNode(raw, fallback = 0) {
  if (raw === undefined) return _constNode(fallback)
  if (typeof raw === 'number') return _constNode(Number.isFinite(raw) ? raw : fallback)
  if (typeof raw === 'string') {
    if (!raw.trim()) return _constNode(fallback)
    return compileMolang(raw)
  }
  return _constNode(fallback)
}

function makeVecSpec(rawVal, fallback = 0) {
  if (typeof rawVal === 'number') {
    const v = Number.isFinite(rawVal) ? rawVal : fallback
    return { staticVec: [v, v, v], xNode: null, yNode: null, zNode: null }
  }
  if (typeof rawVal === 'string') {
    const n = compileScalarNode(rawVal, fallback)
    if (n.isConst) return { staticVec: [n.constVal, n.constVal, n.constVal], xNode: null, yNode: null, zNode: null }
    return { staticVec: null, xNode: n, yNode: n, zNode: n }
  }
  if (Array.isArray(rawVal)) {
    const xn = compileScalarNode(rawVal[0], fallback)
    const yn = compileScalarNode(rawVal[1], fallback)
    const zn = compileScalarNode(rawVal[2], fallback)
    if (xn.isConst && yn.isConst && zn.isConst) {
      return { staticVec: [xn.constVal, yn.constVal, zn.constVal], xNode: null, yNode: null, zNode: null }
    }
    return { staticVec: null, xNode: xn, yNode: yn, zNode: zn }
  }
  return { staticVec: [fallback, fallback, fallback], xNode: null, yNode: null, zNode: null }
}

function resolveVecSpecInto(out, spec, ctx, animTime, fallback = 0) {
  const sv = spec.staticVec
  if (sv) {
    out[0] = sv[0]; out[1] = sv[1]; out[2] = sv[2]
    return
  }
  const xn = spec.xNode, yn = spec.yNode, zn = spec.zNode
  const x = xn.isConst ? xn.constVal : xn.fn(ctx, animTime, fallback)
  const y = yn === xn ? x : (yn.isConst ? yn.constVal : yn.fn(ctx, animTime, fallback))
  const z = zn === xn ? x : (zn.isConst ? zn.constVal : zn.fn(ctx, animTime, fallback))
  out[0] = Number.isFinite(x) ? x : fallback
  out[1] = Number.isFinite(y) ? y : fallback
  out[2] = Number.isFinite(z) ? z : fallback
}

function readKeyframeSpecs(kf, fallback = 0) {
  if (Array.isArray(kf) || typeof kf === 'number' || typeof kf === 'string') {
    const spec = makeVecSpec(kf, fallback)
    return { preSpec: spec, postSpec: spec, lerpMode: 'linear' }
  }
  if (kf && typeof kf === 'object') {
    const lerpMode = kf.lerp_mode === 'step' ? 'step' : kf.lerp_mode === 'catmullrom' ? 'catmullrom' : 'linear'
    if (kf.pre !== undefined || kf.post !== undefined) {
      return {
        preSpec: makeVecSpec(kf.pre ?? kf.post, fallback),
        postSpec: makeVecSpec(kf.post ?? kf.pre, fallback),
        lerpMode,
      }
    }
    if (kf.vector !== undefined) {
      const spec = makeVecSpec(kf.vector, fallback)
      return { preSpec: spec, postSpec: spec, lerpMode }
    }
  }
  const emptySpec = makeVecSpec([fallback, fallback, fallback], fallback)
  return { preSpec: emptySpec, postSpec: emptySpec, lerpMode: 'linear' }
}

function parseTimeline(track, fallback = 0) {
  if (!track) return null
  if (Array.isArray(track) || typeof track === 'string' || typeof track === 'number') {
    const spec = makeVecSpec(track, fallback)
    return [{ t: 0, preSpec: spec, postSpec: spec, lerpMode: 'linear' }]
  }
  if (typeof track !== 'object') return null
  const frames = Object.entries(track)
    .map(([timeStr, val]) => {
      const t = Number.parseFloat(timeStr)
      return { t: Number.isFinite(t) ? t : 0, ...readKeyframeSpecs(val, fallback) }
    })
    .sort((a, b) => a.t - b.t)
  return frames.length > 0 ? frames : null
}

function catmullRomComponent(p0, p1, p2, p3, t) {
  const t2 = t * t
  const t3 = t2 * t
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
}

const _tlVa = new Float64Array(3)
const _tlVb = new Float64Array(3)
const _tlV0 = new Float64Array(3)
const _tlV3 = new Float64Array(3)

function sampleTimelineInto(out, frames, time, ctx, animTime, defX, defY, defZ, fallback = 0) {
  if (!frames || frames.length === 0) {
    out[0] = defX; out[1] = defY; out[2] = defZ
    return
  }
  if (time < frames[0].t) {
    resolveVecSpecInto(out, frames[0].preSpec, ctx, animTime, fallback)
    return
  }
  const fLen = frames.length
  if (fLen === 1) {
    resolveVecSpecInto(out, frames[0].postSpec, ctx, animTime, fallback)
    return
  }
  const last = frames[fLen - 1]
  if (time >= last.t) {
    resolveVecSpecInto(out, last.postSpec, ctx, animTime, fallback)
    return
  }

  let idx = -1
  if (fLen <= 8) {
    for (let i = 0; i < fLen - 1; i++) {
      if (time >= frames[i].t && time <= frames[i + 1].t) {
        idx = i
        break
      }
    }
  } else {
    let lo = 0, hi = fLen - 2
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (time < frames[mid].t) hi = mid - 1
      else if (time > frames[mid + 1].t) lo = mid + 1
      else { idx = mid; break }
    }
  }

  if (idx >= 0) {
    const a = frames[idx], b = frames[idx + 1]
    resolveVecSpecInto(_tlVa, a.postSpec, ctx, animTime, fallback)
    if (a.lerpMode === 'step' || b.t === a.t) {
      out[0] = _tlVa[0]; out[1] = _tlVa[1]; out[2] = _tlVa[2]
      return
    }
    resolveVecSpecInto(_tlVb, b.preSpec, ctx, animTime, fallback)
    const alpha = (time - a.t) / (b.t - a.t)

    if (a.lerpMode === 'catmullrom' || b.lerpMode === 'catmullrom') {
      if (idx > 0) resolveVecSpecInto(_tlV0, frames[idx - 1].postSpec, ctx, animTime, fallback)
      else { _tlV0[0] = _tlVa[0]; _tlV0[1] = _tlVa[1]; _tlV0[2] = _tlVa[2] }
      if (idx + 2 < fLen) resolveVecSpecInto(_tlV3, frames[idx + 2].preSpec, ctx, animTime, fallback)
      else { _tlV3[0] = _tlVb[0]; _tlV3[1] = _tlVb[1]; _tlV3[2] = _tlVb[2] }
      out[0] = catmullRomComponent(_tlV0[0], _tlVa[0], _tlVb[0], _tlV3[0], alpha)
      out[1] = catmullRomComponent(_tlV0[1], _tlVa[1], _tlVb[1], _tlV3[1], alpha)
      out[2] = catmullRomComponent(_tlV0[2], _tlVa[2], _tlVb[2], _tlV3[2], alpha)
      return
    }

    out[0] = _tlVa[0] + (_tlVb[0] - _tlVa[0]) * alpha
    out[1] = _tlVa[1] + (_tlVb[1] - _tlVa[1]) * alpha
    out[2] = _tlVa[2] + (_tlVb[2] - _tlVa[2]) * alpha
    return
  }

  resolveVecSpecInto(out, last.postSpec, ctx, animTime, fallback)
}

export function parseBlockbenchAnimations(rawJson) {
  const out = new Map()
  for (const [name, def] of Object.entries(rawJson?.animations || {})) {
    const bones = new Map()
    let maxKeyTime = 0
    for (const [boneName, tracks] of Object.entries(def.bones || {})) {
      const rotation = parseTimeline(tracks.rotation, 0)
      const position = parseTimeline(tracks.position, 0)
      const scale = parseTimeline(tracks.scale, 1)
      for (const tl of [rotation, position, scale]) {
        if (tl && tl.length > 0 && tl[tl.length - 1].t > maxKeyTime) maxKeyTime = tl[tl.length - 1].t
      }
      bones.set(boneName, { rotation, position, scale })
    }
    const explicitLen = Number(def.animation_length)
    const length = Number.isFinite(explicitLen) && explicitLen >= 0 ? explicitLen : (maxKeyTime > 0 ? maxKeyTime : 0.25)
    out.set(name, { name, length, loop: Boolean(def.loop), overridePrevious: Boolean(def.override_previous_animation), bones })
  }
  return out
}

export function createAnimationControllerState(initialState = 'idle') {
  return {
    currentState: initialState,
    prevState: null,
    stateTime: Math.random() * 2.0,
    prevTime: 0,
    blendWeight: 1.0,
    blendDuration: 0.18,
    walkPhase: Math.random() * 2.0,
    fadeOutLayers: [],
  }
}

function _getTransitionFadeDuration(fromState, toState) {
  if (toState === 'death') return 0.10
  if (toState === 'jump') return 0.09
  if (toState === 'slide' || fromState === 'slide') return 0.10
  if (toState === 'lunge_prep' || fromState === 'lunge_prep') return 0.11
  if (toState === 'face_grab' || fromState === 'face_grab' || toState === 'lunge' || fromState === 'lunge') return 0.08
  if ((fromState === 'swim' && toState === 'float') || (fromState === 'float' && toState === 'swim')) return 0.30
  if (toState === 'swim' || fromState === 'swim' || toState === 'float' || fromState === 'float') return 0.28
  if ((fromState === 'fly_hover' && toState === 'fly_move') || (fromState === 'fly_move' && toState === 'fly_hover')) return 0.32
  if (toState === 'fly_hover' || fromState === 'fly_hover' || toState === 'fly_move' || fromState === 'fly_move') return 0.28
  if (toState === 'frozen' || toState === 'airborne' || toState === 'land') return 0.12
  if (toState === 'sleep_cuddle' || fromState === 'sleep_cuddle') return 0.24
  if (toState === 'run' || fromState === 'run') return 0.16
  return 0.22
}

export function updateAnimationController(ctrl, targetState, dt, groundSpeed = 0, baseWalkSpeed = 3.6) {
  if (!ctrl) return
  if (!Array.isArray(ctrl.fadeOutLayers)) ctrl.fadeOutLayers = []
  const fades = ctrl.fadeOutLayers

  if (targetState !== ctrl.currentState) {
    const outgoingState = ctrl.currentState
    const outgoingTime = ctrl.stateTime
    const dur = _getTransitionFadeDuration(outgoingState, targetState)

    // Current weight of outgoing state equals remaining weight not already held by fading layers
    let fadeSum = 0
    for (let i = 0; i < fades.length; i++) fadeSum += fades[i].weight
    const outgoingWeight = Math.max(0, 1.0 - fadeSum)

    if (outgoingWeight > 0.01) {
      let existingIdx = -1
      for (let i = 0; i < fades.length; i++) {
        if (fades[i].state === outgoingState) {
          existingIdx = i
          break
        }
      }
      if (existingIdx >= 0) {
        fades[existingIdx].time = outgoingTime
        fades[existingIdx].progress = 1.0
        fades[existingIdx].startWeight = Math.min(1.0, fades[existingIdx].weight + outgoingWeight)
        fades[existingIdx].weight = fades[existingIdx].startWeight
        fades[existingIdx].fadeDuration = dur
      } else {
        fades.push({
          state: outgoingState,
          time: outgoingTime,
          progress: 1.0,
          startWeight: outgoingWeight,
          weight: outgoingWeight,
          fadeDuration: dur,
        })
      }
    }

    // Cap active fading layers to 3 by keeping the strongest contributors
    if (fades.length > 3) {
      fades.sort((a, b) => b.weight - a.weight)
      fades.length = 3
    }

    // Ensure summed fade weights stay <= 1.0 so current state begins cleanly with zero pop
    let nextSum = 0
    for (let i = 0; i < fades.length; i++) nextSum += fades[i].weight
    if (nextSum > 1.0) {
      const inv = 1.0 / nextSum
      for (let i = 0; i < fades.length; i++) {
        fades[i].weight *= inv
        fades[i].startWeight *= inv
      }
      nextSum = 1.0
    }

    ctrl.prevState = outgoingState
    ctrl.prevTime = outgoingTime
    ctrl.currentState = targetState
    ctrl.stateTime = 0
    ctrl.blendDuration = dur
    ctrl.blendWeight = Math.max(0, 1.0 - nextSum)
  }

  // Advance and decay all fading-out layers smoothly
  let remainingFade = 0
  for (let i = fades.length - 1; i >= 0; i--) {
    const fl = fades[i]
    const fDur = Math.max(0.05, fl.fadeDuration || 0.18)
    fl.progress -= dt / fDur
    if (fl.progress <= 0.001) {
      fades.splice(i, 1)
      continue
    }
    fl.time += dt
    const smoothP = fl.progress * fl.progress * (3 - 2 * fl.progress)
    fl.weight = fl.startWeight * smoothP
    remainingFade += fl.weight
  }

  if (fades.length > 0) {
    const newest = fades[fades.length - 1]
    ctrl.prevState = newest.state
    ctrl.prevTime = newest.time
    ctrl.blendWeight = Math.max(0, Math.min(1.0, 1.0 - remainingFade))
  } else {
    ctrl.prevState = null
    ctrl.prevTime = 0
    ctrl.blendWeight = 1.0
  }

  if (targetState === 'walk' || targetState === 'run') {
    const speedRatio = Math.max(0.45, Math.min(1.85, groundSpeed / Math.max(1.2, baseWalkSpeed)))
    ctrl.stateTime += dt * speedRatio
    ctrl.walkPhase += dt * speedRatio
  } else if (targetState === 'swim') {
    const swimRatio = Math.max(0.75, Math.min(1.45, groundSpeed / Math.max(1.2, baseWalkSpeed * 0.72)))
    ctrl.stateTime += dt * swimRatio
  } else {
    ctrl.stateTime += dt
  }
}

const _singleLayerScratch = [null]
const _emptyLayerArr = []
const _poseAnimPos = new Float64Array(3)
const _poseAnimRot = new Float64Array(3)
const _poseAnimScale = new Float64Array(3)
const _poseTmpP = new Float64Array(3)
const _poseTmpR = new Float64Array(3)
const _poseTmpS = new Float64Array(3)
const _poseTransVec = new Float64Array(3)
const _headNeckWorld = new Float64Array(3)
const _headBasisMat = mat4.create()
const _headNegPiv = new Float64Array(3)

export function evaluateRigPose(rig, rootTransform, animLayers, molangCtx = null, options = null) {
  let layers
  if (!animLayers) layers = _emptyLayerArr
  else if (Array.isArray(animLayers)) layers = animLayers
  else {
    _singleLayerScratch[0] = animLayers
    layers = _singleLayerScratch
  }

  const headOverride = options?.headOverride
  const hasHeadOverride = Boolean(headOverride && headOverride.enabled !== false)

  const bedrock = rig.bedrock !== false
  const sign = bedrock ? -1 : 1
  const boneList = rig.boneList
  const layerCount = layers.length

  for (let bi = 0; bi < boneList.length; bi++) {
    const bone = boneList[bi]
    _poseAnimPos[0] = _poseAnimPos[1] = _poseAnimPos[2] = 0
    _poseAnimRot[0] = _poseAnimRot[1] = _poseAnimRot[2] = 0
    _poseAnimScale[0] = _poseAnimScale[1] = _poseAnimScale[2] = 1

    for (let li = 0; li < layerCount; li++) {
      const layer = layers[li]
      if (!layer?.anim) continue
      const weight = layer.weight === undefined ? 1.0 : Math.max(0, Math.min(1, layer.weight))
      if (weight <= 1e-4) continue
      const tracks = layer.anim.bones.get(bone.name)
      if (!tracks) continue

      if (!layer.isCrossfade && layer.anim.overridePrevious) {
        const keep = 1.0 - weight
        if (keep <= 1e-3) {
          _poseAnimPos[0] = _poseAnimPos[1] = _poseAnimPos[2] = 0
          _poseAnimRot[0] = _poseAnimRot[1] = _poseAnimRot[2] = 0
          _poseAnimScale[0] = _poseAnimScale[1] = _poseAnimScale[2] = 1
        } else {
          _poseAnimPos[0] *= keep
          _poseAnimPos[1] *= keep
          _poseAnimPos[2] *= keep
          _poseAnimRot[0] *= keep
          _poseAnimRot[1] *= keep
          _poseAnimRot[2] *= keep
          _poseAnimScale[0] = 1 + (_poseAnimScale[0] - 1) * keep
          _poseAnimScale[1] = 1 + (_poseAnimScale[1] - 1) * keep
          _poseAnimScale[2] = 1 + (_poseAnimScale[2] - 1) * keep
        }
      }

      const layerCtx = layer.ctx || molangCtx || null
      if (layerCtx) layerCtx.animTime = layer.time
      const layerTime = layer.time
      const animTime = layerCtx ? (Number(layerCtx.animTime) || 0) : (Number(layerTime) || 0)

      sampleTimelineInto(_poseTmpP, tracks.position, layerTime, layerCtx, animTime, 0, 0, 0, 0)
      sampleTimelineInto(_poseTmpR, tracks.rotation, layerTime, layerCtx, animTime, 0, 0, 0, 0)
      sampleTimelineInto(_poseTmpS, tracks.scale, layerTime, layerCtx, animTime, 1, 1, 1, 1)

      _poseAnimPos[0] += _poseTmpP[0] * weight
      _poseAnimPos[1] += _poseTmpP[1] * weight
      _poseAnimPos[2] += _poseTmpP[2] * weight
      _poseAnimRot[0] += _poseTmpR[0] * weight
      _poseAnimRot[1] += _poseTmpR[1] * weight
      _poseAnimRot[2] += _poseTmpR[2] * weight
      _poseAnimScale[0] *= 1 + (_poseTmpS[0] - 1) * weight
      _poseAnimScale[1] *= 1 + (_poseTmpS[1] - 1) * weight
      _poseAnimScale[2] *= 1 + (_poseTmpS[2] - 1) * weight
    }

    const piv = bone.pivot
    const px = piv[0], py = piv[1], pz = piv[2]
    const rot = bone.rotation
    const m = bone.localMatrix
    mat4.identity(m)
    const tx = (px + (bedrock ? -_poseAnimPos[0] : _poseAnimPos[0])) / 16
    const ty = (py + _poseAnimPos[1]) / 16
    const tz = (pz + _poseAnimPos[2]) / 16
    if (tx !== 0 || ty !== 0 || tz !== 0) {
      _poseTransVec[0] = tx
      _poseTransVec[1] = ty
      _poseTransVec[2] = tz
      mat4.translate(m, m, _poseTransVec)
    }

    const rz = rot[2] + _poseAnimRot[2]
    const ry = rot[1] + _poseAnimRot[1]
    const rx = rot[0] + _poseAnimRot[0]
    if (rz !== 0) mat4.rotateZ(m, m, sign * rz * DEG_TO_RAD)
    if (ry !== 0) mat4.rotateY(m, m, sign * ry * DEG_TO_RAD)
    if (rx !== 0) mat4.rotateX(m, m, sign * rx * DEG_TO_RAD)
    if (_poseAnimScale[0] !== 1 || _poseAnimScale[1] !== 1 || _poseAnimScale[2] !== 1) {
      mat4.scale(m, m, _poseAnimScale)
    }
    if (px !== 0 || py !== 0 || pz !== 0) {
      _poseTransVec[0] = -px / 16
      _poseTransVec[1] = -py / 16
      _poseTransVec[2] = -pz / 16
      mat4.translate(m, m, _poseTransVec)
    }

    const parentBone = bone.parentBone
    if (hasHeadOverride && bone.name === 'head') {
      const parentWorld = parentBone ? parentBone.worldMatrix : rootTransform
      _headNeckWorld[0] = parentWorld[0] * tx + parentWorld[4] * ty + parentWorld[8] * tz + parentWorld[12]
      _headNeckWorld[1] = parentWorld[1] * tx + parentWorld[5] * ty + parentWorld[9] * tz + parentWorld[13]
      _headNeckWorld[2] = parentWorld[2] * tx + parentWorld[6] * ty + parentWorld[10] * tz + parentWorld[14]

      mat4.copy(_headBasisMat, rootTransform)
      _headBasisMat[12] = _headNeckWorld[0]
      _headBasisMat[13] = _headNeckWorld[1]
      _headBasisMat[14] = _headNeckWorld[2]

      const relYawDeg = Number.isFinite(headOverride.relYawDeg) ? headOverride.relYawDeg : 0
      const pitchDeg = Math.max(-65, Math.min(65, Number(headOverride.pitchDeg) || 0))
      if (relYawDeg) mat4.rotateY(_headBasisMat, _headBasisMat, -relYawDeg * DEG_TO_RAD)
      if (pitchDeg) mat4.rotateX(_headBasisMat, _headBasisMat, pitchDeg * DEG_TO_RAD)
      if (_poseAnimScale[0] !== 1 || _poseAnimScale[1] !== 1 || _poseAnimScale[2] !== 1) {
        mat4.scale(_headBasisMat, _headBasisMat, _poseAnimScale)
      }
      if (px !== 0 || py !== 0 || pz !== 0) {
        _headNegPiv[0] = -px / 16
        _headNegPiv[1] = -py / 16
        _headNegPiv[2] = -pz / 16
        mat4.translate(bone.worldMatrix, _headBasisMat, _headNegPiv)
      } else {
        mat4.copy(bone.worldMatrix, _headBasisMat)
      }
      continue
    }

    if (parentBone) {
      mat4.multiply(bone.worldMatrix, parentBone.worldMatrix, m)
    } else {
      mat4.multiply(bone.worldMatrix, rootTransform, m)
    }
  }
}

const modelFileCache = new Map()
const animFileCache = new Map()
const blockModelQuadsCache = new WeakMap()
const assetIndexCache = new Map()

let _modAssetDirs = []
let _modIsModded = false

const CORE_PLAYER_ASSETS = new Set([
  'player.geo.json',
  'player_female.geo.json',
  'player_hand.geo.json',
  'player_hand_female.geo.json',
  'player.animation.json',
  'player_hand.animation.json',
  'humanoid.animation.json',
  'swim_defaults.animation.json',
  'death_defaults.animation.json',
])

export function clearBlockbenchCaches() {
  modelFileCache.clear()
  animFileCache.clear()
  assetIndexCache.clear()
}

export function setModAssetRoots(modDirs = [], isModded = false) {
  _modIsModded = Boolean(isModded)
  _modAssetDirs = Array.isArray(modDirs)
    ? modDirs.filter((d) => typeof d === 'string' && d)
    : []
  clearBlockbenchCaches()
}

function buildAssetFileIndex(rootDir) {
  const byRel = new Map()
  const byBase = new Map()
  if (!fs.existsSync(rootDir)) return { byRel, byBase }
  const walk = (dir, relPrefix = '') => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue
      const full = path.join(dir, ent.name)
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name
      if (ent.isDirectory()) {
        walk(full, rel)
      } else if (ent.isFile()) {
        byRel.set(rel, full)
        byRel.set(rel.toLowerCase(), full)
        if (!byBase.has(ent.name)) byBase.set(ent.name, full)
        const baseLower = ent.name.toLowerCase()
        if (!byBase.has(baseLower)) byBase.set(baseLower, full)
      }
    }
  }
  walk(rootDir)
  return { byRel, byBase }
}

function resolveAssetPath(rootDir, filename) {
  const norm = String(filename || '').replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!norm || norm.split('/').some((seg) => seg === '..')) return null
  const direct = path.join(rootDir, norm)
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct
  let idx = assetIndexCache.get(rootDir)
  if (!idx) {
    idx = buildAssetFileIndex(rootDir)
    assetIndexCache.set(rootDir, idx)
  }
  const base = path.posix.basename(norm)
  return (
    idx.byRel.get(norm) ||
    idx.byRel.get(norm.toLowerCase()) ||
    idx.byBase.get(base) ||
    idx.byBase.get(base.toLowerCase()) ||
    null
  )
}

function resolveAssetPathWithMods(subFolder, vanillaRootDir, filename) {
  const norm = String(filename || '').replace(/\\/g, '/').replace(/^\/+/, '').trim()
  const baseLower = path.posix.basename(norm).toLowerCase()
  for (let i = _modAssetDirs.length - 1; i >= 0; i--) {
    const modRoot = path.join(_modAssetDirs[i], 'assets', subFolder)
    const found = resolveAssetPath(modRoot, filename)
    if (found) return found
  }
  if (_modIsModded && !CORE_PLAYER_ASSETS.has(baseLower)) {
    return null
  }
  return resolveAssetPath(vanillaRootDir, filename)
}

function loadAssetJson(subFolder, dir, filename, label, fallback = null) {
  const fullPath = resolveAssetPathWithMods(subFolder, dir, filename)
  if (fullPath) {
    try {
      return JSON.parse(fs.readFileSync(fullPath, 'utf8'))
    } catch (err) {
      console.warn(`[Blockbench] Failed to parse ${label} "${filename}":`, err.message)
    }
  } else {
    console.warn(`[Blockbench] Missing ${label}: ${filename}`)
  }
  return fallback
}

export function loadModelFileOrDefault(filename, fallbackJson = null) {
  if (!filename) return fallbackJson
  const cacheKey = String(filename).replace(/\\/g, '/').replace(/^\/+/, '')
  if (modelFileCache.has(cacheKey)) {
    const cached = modelFileCache.get(cacheKey)
    return cached !== null ? cached : fallbackJson
  }
  const parsed = loadAssetJson('models', MODELS_DIR, cacheKey, 'model', null)
  modelFileCache.set(cacheKey, parsed)
  return parsed !== null ? parsed : fallbackJson
}

export function loadAnimationFileOrDefault(filename, fallbackJson = null) {
  if (!filename) return fallbackJson
  const cacheKey = String(filename).replace(/\\/g, '/').replace(/^\/+/, '')
  if (animFileCache.has(cacheKey)) {
    const cached = animFileCache.get(cacheKey)
    return cached !== null ? cached : fallbackJson
  }
  const parsed = loadAssetJson('animations', ANIMS_DIR, cacheKey, 'animation', null)
  animFileCache.set(cacheKey, parsed)
  return parsed !== null ? parsed : fallbackJson
}

export function loadBlockModel(filename) {
  if (!filename) return null
  const cacheKey = String(filename).replace(/\\/g, '/').replace(/^\/+/, '')
  if (modelFileCache.has(cacheKey)) return modelFileCache.get(cacheKey)
  const parsed = loadAssetJson('models', MODELS_DIR, cacheKey, 'block model', null)
  modelFileCache.set(cacheKey, parsed)
  return parsed
}



function rotatePointFacing(px, py, pz, facing) {
  const dx = px - 0.5, dz = pz - 0.5
  switch (facing & 3) {
    case 1: return [0.5 - dz, py, 0.5 + dx]
    case 2: return [0.5 - dx, py, 0.5 - dz]
    case 3: return [0.5 + dz, py, 0.5 - dx]
    default: return [px, py, pz]
  }
}

function buildWorldBoneMatrices(rawBones) {
  const byName = new Map()
  const ordered = []
  for (const b of rawBones) {
    const rot = b.rotation || b.bind_pose_rotation || [0, 0, 0]
    const piv = b.pivot || [0, 0, 0]
    const m = mat4.create()
    const px = Number(piv[0]) || 0, py = Number(piv[1]) || 0, pz = Number(piv[2]) || 0
    mat4.translate(m, m, [px / 16, py / 16, pz / 16])
    mat4.rotateZ(m, m, (Number(rot[2]) || 0) * DEG_TO_RAD)
    mat4.rotateY(m, m, (Number(rot[1]) || 0) * DEG_TO_RAD)
    mat4.rotateX(m, m, (Number(rot[0]) || 0) * DEG_TO_RAD)
    mat4.translate(m, m, [-px / 16, -py / 16, -pz / 16])
    const entry = {
      name: b.name,
      parent: b.parent || null,
      cubes: b.cubes || [],
      face: b.face || null,
      state: b.state || null,
      emissive: Boolean(b.emissive),
      invertWinding: Boolean(b.invertWinding),
      useOnTexture: Boolean(b.useOnTexture),
      local: m,
      world: mat4.create(),
    }
    byName.set(entry.name, entry)
    ordered.push(entry)
  }

  const resolved = new Set()
  const evalBone = (entry) => {
    if (!entry || resolved.has(entry.name)) return
    resolved.add(entry.name)
    if (entry.parent && byName.has(entry.parent)) {
      const p = byName.get(entry.parent)
      evalBone(p)
      mat4.multiply(entry.world, p.world, entry.local)
    } else {
      mat4.copy(entry.world, entry.local)
    }
  }
  for (const e of ordered) evalBone(e)
  return ordered
}

export function extractBlockModelQuads(rawJson, facing = 0, flatMode = 0, flatAxis = 'x') {
  if (!rawJson || typeof rawJson !== 'object') return []
  const fIdx = facing & 3
  const fm = (flatMode === 1 || flatMode === 2) ? flatMode : 0
  const fa = flatAxis === 'z' ? 'z' : 'x'
  const cacheIdx = fIdx + fm * 4 + (fm > 0 && fa === 'z' ? 12 : 0)
  let cachedByFacing = blockModelQuadsCache.get(rawJson)
  if (!cachedByFacing) {
    cachedByFacing = new Array(24).fill(null)
    blockModelQuadsCache.set(rawJson, cachedByFacing)
  }
  if (cachedByFacing[cacheIdx]) return cachedByFacing[cacheIdx]

  let bones = []
  let texW = 16
  let texH = 16
  let isJavaElements = false

  if (Array.isArray(rawJson.elements)) {
    isJavaElements = true
    bones = [{
      name: 'root',
      parent: null,
      pivot: [8, 8, 8],
      rotation: [0, 0, 0],
      cubes: rawJson.elements.map((el) => ({
        origin: [el.from[0], el.from[1], el.from[2]],
        size: [el.to[0] - el.from[0], el.to[1] - el.from[1], el.to[2] - el.from[2]],
        uv: el.faces
          ? Object.fromEntries(
              Object.entries(el.faces).map(([k, f]) => {
                const uv = f.uv || [0, 0, 16, 16]
                return [k, { uv: [uv[0], uv[1]], uv_size: [uv[2] - uv[0], uv[3] - uv[1]], uv_rotation: f.rotation || 0 }]
              })
            )
          : undefined,
      })),
    }]
  } else {
    const geo = getBedrockGeometry(rawJson)
    texW = Math.max(1, Number(geo?.description?.texture_width ?? geo?.texturewidth) || 16)
    texH = Math.max(1, Number(geo?.description?.texture_height ?? geo?.textureheight) || 16)
    bones = geo?.bones || []
  }

  const evalBones = buildWorldBoneMatrices(bones)
  let modelMaxZ = -Infinity
  let minBx = Infinity, maxBx = -Infinity
  let minBy = Infinity, maxBy = -Infinity
  let minBz = Infinity, maxBz = -Infinity
  const bTmp = vec3.create()
  const scale = 1 / 16
  const xOff = isJavaElements ? 0 : 0.5
  const zOff = isJavaElements ? 0 : 0.5

  for (const bone of evalBones) {
    for (const cube of bone.cubes) {
      const inf = cube.inflate || 0
      const oz = (cube.origin?.[2] || 0) - inf
      const sz = (cube.size?.[2] || 1) + inf * 2
      if (oz + sz > modelMaxZ) modelMaxZ = oz + sz
      if (fm > 0) {
        const [rawOx, rawOy, rawOz] = cube.origin || [0, 0, 0]
        const [rawSx, rawSy, rawSz] = cube.size || [1, 1, 1]
        const ox = rawOx - inf, oy = rawOy - inf, oz2 = rawOz - inf
        const sx = rawSx + inf * 2, sy = rawSy + inf * 2, sz2 = rawSz + inf * 2
        let cubeMat = null
        if (Array.isArray(cube.rotation)) {
          const cp = cube.pivot || [ox + sx / 2, oy + sy / 2, oz2 + sz2 / 2]
          cubeMat = mat4.create()
          mat4.translate(cubeMat, cubeMat, [cp[0] * scale, cp[1] * scale, cp[2] * scale])
          mat4.rotateZ(cubeMat, cubeMat, (cube.rotation[2] || 0) * DEG_TO_RAD)
          mat4.rotateY(cubeMat, cubeMat, (cube.rotation[1] || 0) * DEG_TO_RAD)
          mat4.rotateX(cubeMat, cubeMat, (cube.rotation[0] || 0) * DEG_TO_RAD)
          mat4.translate(cubeMat, cubeMat, [-cp[0] * scale, -cp[1] * scale, -cp[2] * scale])
        }
        const fmMat = mat4.create()
        if (cubeMat) mat4.multiply(fmMat, bone.world, cubeMat)
        else mat4.copy(fmMat, bone.world)
        for (let cx = 0; cx <= 1; cx++) {
          for (let cy = 0; cy <= 1; cy++) {
            for (let cz = 0; cz <= 1; cz++) {
              vec3.set(bTmp, (ox + cx * sx) * scale, (oy + cy * sy) * scale, (oz2 + cz * sz2) * scale)
              vec3.transformMat4(bTmp, bTmp, fmMat)
              const px = bTmp[0] + xOff, py = bTmp[1], pz = bTmp[2] + zOff
              if (px < minBx) minBx = px
              if (px > maxBx) maxBx = px
              if (py < minBy) minBy = py
              if (py > maxBy) maxBy = py
              if (pz < minBz) minBz = pz
              if (pz > maxBz) maxBz = pz
            }
          }
        }
      }
    }
  }

  let flatCx = 0.5, flatCy = 0.5, flatCz = 0.5, flatYShift = 0
  if (fm > 0 && Number.isFinite(minBx)) {
    flatCx = (minBx + maxBx) * 0.5
    flatCy = (minBy + maxBy) * 0.5
    flatCz = (minBz + maxBz) * 0.5
    const halfThick = fa === 'z' ? (maxBz - minBz) * 0.5 : (maxBx - minBx) * 0.5
    flatYShift = fm === 2 ? (1 - halfThick) : halfThick
  }

  const quads = []
  const tmp = vec3.create()

  for (const bone of evalBones) {
    for (const cube of bone.cubes) {
      const inf = cube.inflate || 0
      const [rawOx, rawOy, rawOz] = cube.origin || [0, 0, 0]
      const [rawSx, rawSy, rawSz] = cube.size || [1, 1, 1]
      const ox = rawOx - inf, oy = rawOy - inf, oz = rawOz - inf
      const sx = rawSx + inf * 2, sy = rawSy + inf * 2, sz = rawSz + inf * 2

      let cubeMat = null
      if (Array.isArray(cube.rotation)) {
        const cp = cube.pivot || [ox + sx / 2, oy + sy / 2, oz + sz / 2]
        cubeMat = mat4.create()
        mat4.translate(cubeMat, cubeMat, [cp[0] * scale, cp[1] * scale, cp[2] * scale])
        mat4.rotateZ(cubeMat, cubeMat, (cube.rotation[2] || 0) * DEG_TO_RAD)
        mat4.rotateY(cubeMat, cubeMat, (cube.rotation[1] || 0) * DEG_TO_RAD)
        mat4.rotateX(cubeMat, cubeMat, (cube.rotation[0] || 0) * DEG_TO_RAD)
        mat4.translate(cubeMat, cubeMat, [-cp[0] * scale, -cp[1] * scale, -cp[2] * scale])
      }

      const fullMat = mat4.create()
      if (cubeMat) mat4.multiply(fullMat, bone.world, cubeMat)
      else mat4.copy(fullMat, bone.world)

      const isFrontZ = oz + sz >= modelMaxZ - 0.2 && sx >= 4 && sy >= 2

      for (const face of FACE_DEFS) {
        if (isZeroAreaFace(face.name, sx, sy, sz)) continue
        const uvMap = cube.uv && typeof cube.uv === 'object' && !Array.isArray(cube.uv) ? cube.uv : null
        if (uvMap && !uvMap[face.name]) continue
        const uvFace = uvMap ? uvMap[face.name] : null

        const [px, py, pw, ph] = getFaceUVRect(cube, face.name, texW, texH, false)
        const [fu0, fu1, fv0, fv1] = clampRectUV(px, py, pw, ph, texW, texH)
        const uvRot = normalizeUvRotation(uvFace?.uv_rotation)

        const corners = []
        for (const [cx, cy, cz, cu, cv] of face.corners) {
          vec3.set(tmp, (ox + cx * sx) * scale, (oy + cy * sy) * scale, (oz + cz * sz) * scale)
          vec3.transformMat4(tmp, tmp, fullMat)
          let bx = tmp[0] + xOff
          let by = tmp[1]
          let bz = tmp[2] + zOff
          if (fm > 0) {
            const dx = bx - flatCx
            const dy = by - flatCy
            const dz = bz - flatCz
            if (fa === 'z') {
              if (fm === 1) {
                bx = 0.5 + dx
                by = flatYShift - dz
                bz = 0.5 + dy
              } else {
                bx = 0.5 + dx
                by = flatYShift + dz
                bz = 0.5 - dy
              }
            } else {
              if (fm === 1) {
                bx = 0.5 - dy
                by = flatYShift + dx
                bz = 0.5 + dz
              } else {
                bx = 0.5 + dy
                by = flatYShift - dx
                bz = 0.5 + dz
              }
            }
          }
          const [rx, ry, rz] = rotatePointFacing(bx, by, bz, fIdx)
          const [ru, rv] = applyUvRotation(cu, cv, uvRot)
          corners.push([rx, ry, rz, ru === 0 ? fu0 : fu1, rv === 0 ? fv0 : fv1])
        }

        const e1x = corners[1][0] - corners[0][0], e1y = corners[1][1] - corners[0][1], e1z = corners[1][2] - corners[0][2]
        const e2x = corners[2][0] - corners[0][0], e2y = corners[2][1] - corners[0][1], e2z = corners[2][2] - corners[0][2]
        let nx = e1y * e2z - e1z * e2y
        let ny = e1z * e2x - e1x * e2z
        let nz = e1x * e2y - e1y * e2x
        const nLen = Math.hypot(nx, ny, nz)
        if (nLen <= 1e-7) continue
        nx /= nLen; ny /= nLen; nz /= nLen

        const invertWinding = Boolean(uvFace?.invertWinding ?? cube.invertWinding ?? bone.invertWinding)
        const finalCorners = invertWinding
          ? [corners[0], corners[3], corners[2], corners[1]]
          : corners
        if (invertWinding) {
          nx = -nx; ny = -ny; nz = -nz
        }

        const anx = Math.abs(nx), any = Math.abs(ny), anz = Math.abs(nz)
        const domAxis = (any >= anx && any >= anz)
          ? (ny >= 0 ? 0 : 1)
          : (anz >= anx ? (nz >= 0 ? 2 : 3) : (nx >= 0 ? 4 : 5))

        let cullFace = -1
        let pocketCullFace = -1
        const c0 = finalCorners[0], c1 = finalCorners[1], c2 = finalCorners[2], c3 = finalCorners[3]
        if (domAxis === 0 && ny > 0.999) {
          const mnY = Math.min(c0[1], c1[1], c2[1], c3[1])
          const mxY = Math.max(c0[1], c1[1], c2[1], c3[1])
          if (mnY >= 0.998 && mxY <= 1.002) cullFace = 0
          else if (mnY >= 0.935 && mxY <= 0.998) pocketCullFace = 0
        } else if (domAxis === 1 && ny < -0.999) {
          const mnY = Math.min(c0[1], c1[1], c2[1], c3[1])
          const mxY = Math.max(c0[1], c1[1], c2[1], c3[1])
          if (mnY >= -0.002 && mxY <= 0.002) cullFace = 1
          else if (mnY >= 0.002 && mxY <= 0.065) pocketCullFace = 1
        } else if (domAxis === 2 && nz > 0.999) {
          const mnZ = Math.min(c0[2], c1[2], c2[2], c3[2])
          const mxZ = Math.max(c0[2], c1[2], c2[2], c3[2])
          if (mnZ >= 0.998 && mxZ <= 1.002) cullFace = 2
          else if (mnZ >= 0.935 && mxZ <= 0.998) pocketCullFace = 2
        } else if (domAxis === 3 && nz < -0.999) {
          const mnZ = Math.min(c0[2], c1[2], c2[2], c3[2])
          const mxZ = Math.max(c0[2], c1[2], c2[2], c3[2])
          if (mnZ >= -0.002 && mxZ <= 0.002) cullFace = 3
          else if (mnZ >= 0.002 && mxZ <= 0.065) pocketCullFace = 3
        } else if (domAxis === 4 && nx > 0.999) {
          const mnX = Math.min(c0[0], c1[0], c2[0], c3[0])
          const mxX = Math.max(c0[0], c1[0], c2[0], c3[0])
          if (mnX >= 0.998 && mxX <= 1.002) cullFace = 4
          else if (mnX >= 0.935 && mxX <= 0.998) pocketCullFace = 4
        } else if (domAxis === 5 && nx < -0.999) {
          const mnX = Math.min(c0[0], c1[0], c2[0], c3[0])
          const mxX = Math.max(c0[0], c1[0], c2[0], c3[0])
          if (mnX >= -0.002 && mxX <= 0.002) cullFace = 5
          else if (mnX >= 0.002 && mxX <= 0.065) pocketCullFace = 5
        }

        const faceTag = uvFace?.face ?? cube.face ?? bone.face ?? (bone.name === 'front' && face.name === 'south' ? 'front' : null)
        quads.push({
          corners: finalCorners,
          normal: [nx, ny, nz],
          shade: shadeFromNormal(nx, ny, nz),
          emissive: Boolean(uvFace?.emissive ?? cube.emissive ?? bone.emissive),
          activeEmissive: Boolean(uvFace?.activeEmissive ?? cube.activeEmissive ?? bone.activeEmissive),
          invertWinding,
          screenMode: Number(uvFace?.screenMode ?? cube.screenMode ?? bone.screenMode ?? 0) || 0,
          face: faceTag,
          state: uvFace?.state ?? cube.state ?? bone.state ?? null,
          dirKey: face.name === 'up' ? 'top' : face.name === 'down' ? 'bottom' : 'side',
          faceName: face.name,
          isAutoFront: face.name === 'south' && isFrontZ,
          useOnTexture: Boolean(uvFace?.useOnTexture ?? cube.useOnTexture ?? bone.useOnTexture),
          domAxis,
          cullFace,
          pocketCullFace,
        })
      }
    }
  }

  cachedByFacing[cacheIdx] = quads
  return quads
}

const modelCullingCache = new WeakMap()

export function analyzeBlockModelCulling(rawJson) {
  if (!rawJson || typeof rawJson !== 'object') {
    return { fullFaceMask: 0, sealedRimMask: 0 }
  }
  const existing = modelCullingCache.get(rawJson)
  if (existing) return existing

  const quads = extractBlockModelQuads(rawJson, 0)
  let fullFaceMask = 0
  let sealedRimMask = 0

  for (let f = 0; f < 6; f++) {
    const outerGrid = new Uint8Array(256)
    const pocketGrid = new Uint8Array(256)
    let hasOuter = false
    let hasPocket = false

    for (let qi = 0; qi < quads.length; qi++) {
      const q = quads[qi]
      if (q.state) continue
      const isOuter = q.cullFace === f
      const isPocket = q.pocketCullFace === f
      if (!isOuter && !isPocket) continue
      if (isOuter) hasOuter = true
      else hasPocket = true

      let minU = Infinity, maxU = -Infinity
      let minV = Infinity, maxV = -Infinity
      for (let ci = 0; ci < 4; ci++) {
        const c = q.corners[ci]
        const u = f <= 1 ? c[0] : (f <= 3 ? c[0] : c[2])
        const v = f <= 1 ? c[2] : c[1]
        if (u < minU) minU = u
        if (u > maxU) maxU = u
        if (v < minV) minV = v
        if (v > maxV) maxV = v
      }

      const u0 = Math.max(0, Math.min(15, Math.floor(minU * 16 + 0.05)))
      const u1 = Math.max(0, Math.min(15, Math.ceil(maxU * 16 - 0.05) - 1))
      const v0 = Math.max(0, Math.min(15, Math.floor(minV * 16 + 0.05)))
      const v1 = Math.max(0, Math.min(15, Math.ceil(maxV * 16 - 0.05) - 1))
      const dst = isOuter ? outerGrid : pocketGrid
      for (let iv = v0; iv <= v1; iv++) {
        const row = iv * 16
        for (let iu = u0; iu <= u1; iu++) {
          dst[row + iu] = 1
        }
      }
    }

    if (!hasOuter) continue
    let allOuter = true
    let allRimOuter = true
    let allInterior = true
    for (let iv = 0; iv < 16; iv++) {
      const row = iv * 16
      for (let iu = 0; iu < 16; iu++) {
        const o = outerGrid[row + iu]
        if (!o) allOuter = false
        if (iu === 0 || iu === 15 || iv === 0 || iv === 15) {
          if (!o) allRimOuter = false
        } else if (!o && (!hasPocket || !pocketGrid[row + iu])) {
          allInterior = false
        }
      }
    }
    if (allOuter) {
      fullFaceMask |= 1 << f
      sealedRimMask |= 1 << f
    } else if (allRimOuter && allInterior) {
      sealedRimMask |= 1 << f
    }
  }

  const res = { fullFaceMask, sealedRimMask }
  modelCullingCache.set(rawJson, res)
  return res
}

const modelPocketOccCache = new WeakMap()
const _occGrid = new Uint8Array(4096)
const _occVisited = new Int32Array(4096)
const _occQueue = new Int16Array(4096)
let _occEpoch = 0

function isNearInt(v, eps = 0.01) {
  return Math.abs(v - Math.round(v)) <= eps
}

// Computes exact per-quad 6-bit neighbor-seal masks for axis-aligned sub-voxel models.
// Returns Int8Array aligned with extractBlockModelQuads(rawJson, facing):
//   0   = cannot be pocket-culled (or already an outer cullFace)
//   1..62 = cull when ALL bits in mask are sealed in mesher occMask
//   64  = completely buried inside the model's own geometry (safe to drop unconditionally)
export function computeModelPocketOcclusion(rawJson, facing = 0) {
  if (!rawJson || typeof rawJson !== 'object') return null
  const fIdx = facing & 3
  let cachedByFacing = modelPocketOccCache.get(rawJson)
  if (!cachedByFacing) {
    cachedByFacing = [null, null, null, null]
    modelPocketOccCache.set(rawJson, cachedByFacing)
  }
  if (cachedByFacing[fIdx]) return cachedByFacing[fIdx]

  const quads = extractBlockModelQuads(rawJson, fIdx)
  if (!quads || quads.length === 0) {
    cachedByFacing[fIdx] = null
    return null
  }

  let cubes = []
  if (Array.isArray(rawJson.elements)) {
    cubes = rawJson.elements.map((el) => ({
      origin: el.from || [0, 0, 0],
      size: [(el.to?.[0] ?? 16) - (el.from?.[0] ?? 0), (el.to?.[1] ?? 16) - (el.from?.[1] ?? 0), (el.to?.[2] ?? 16) - (el.from?.[2] ?? 0)],
      isJava: true,
    }))
  } else {
    const geo = getBedrockGeometry(rawJson)
    const bones = geo?.bones
    if (!Array.isArray(bones)) {
      cachedByFacing[fIdx] = null
      return null
    }
    for (let bi = 0; bi < bones.length; bi++) {
      const b = bones[bi]
      if (b.parent || b.state || b.emissive || b.activeEmissive) continue
      if (Array.isArray(b.rotation) && (b.rotation[0] || b.rotation[1] || b.rotation[2])) continue
      const bCubes = b.cubes
      if (!Array.isArray(bCubes)) continue
      for (let ci = 0; ci < bCubes.length; ci++) {
        cubes.push(bCubes[ci])
      }
    }
  }

  if (cubes.length === 0) {
    cachedByFacing[fIdx] = null
    return null
  }

  _occGrid.fill(0)
  let solidCubeCount = 0
  for (let i = 0; i < cubes.length; i++) {
    const c = cubes[i]
    if (c.state || c.inflate || c.emissive || c.activeEmissive) continue
    if (Array.isArray(c.rotation) && (c.rotation[0] || c.rotation[1] || c.rotation[2])) continue
    const [ox0, oy0, oz0] = c.origin || [0, 0, 0]
    const [sx, sy, sz] = c.size || [0, 0, 0]
    if (sx <= 0 || sy <= 0 || sz <= 0) continue

    const bx0 = c.isJava ? ox0 : ox0 + 8
    const by0 = oy0
    const bz0 = c.isJava ? oz0 : oz0 + 8
    const bx1 = bx0 + sx
    const by1 = by0 + sy
    const bz1 = bz0 + sz
    if (!isNearInt(bx0) || !isNearInt(by0) || !isNearInt(bz0) || !isNearInt(bx1) || !isNearInt(by1) || !isNearInt(bz1)) continue

    let x0 = Math.round(bx0), y0 = Math.round(by0), z0 = Math.round(bz0)
    let x1 = Math.round(bx1), y1 = Math.round(by1), z1 = Math.round(bz1)
    if (fIdx !== 0) {
      const p0 = rotatePointFacing(x0 / 16, y0 / 16, z0 / 16, fIdx)
      const p1 = rotatePointFacing(x1 / 16, y1 / 16, z1 / 16, fIdx)
      x0 = Math.round(Math.min(p0[0], p1[0]) * 16)
      x1 = Math.round(Math.max(p0[0], p1[0]) * 16)
      z0 = Math.round(Math.min(p0[2], p1[2]) * 16)
      z1 = Math.round(Math.max(p0[2], p1[2]) * 16)
    }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); z0 = Math.max(0, z0)
    x1 = Math.min(16, x1); y1 = Math.min(16, y1); z1 = Math.min(16, z1)
    if (x0 >= x1 || y0 >= y1 || z0 >= z1) continue

    solidCubeCount++
    for (let y = y0; y < y1; y++) {
      const yOff = y << 8
      for (let z = z0; z < z1; z++) {
        const row = yOff | (z << 4)
        for (let x = x0; x < x1; x++) {
          _occGrid[row | x] = 1
        }
      }
    }
  }

  if (solidCubeCount === 0) {
    cachedByFacing[fIdx] = null
    return null
  }

  const masks = new Int8Array(quads.length)
  for (let qi = 0; qi < quads.length; qi++) {
    const q = quads[qi]
    if (q.cullFace >= 0 || q.state || q.emissive || q.activeEmissive) continue
    const [nx, ny, nz] = q.normal
    let axis = -1
    let dir = 0
    if (Math.abs(ny) > 0.999) { axis = 1; dir = ny > 0 ? 1 : -1 }
    else if (Math.abs(nz) > 0.999) { axis = 2; dir = nz > 0 ? 1 : -1 }
    else if (Math.abs(nx) > 0.999) { axis = 0; dir = nx > 0 ? 1 : -1 }
    if (axis === -1) continue

    let minX = Infinity, maxX = -Infinity
    let minY = Infinity, maxY = -Infinity
    let minZ = Infinity, maxZ = -Infinity
    for (let ci = 0; ci < 4; ci++) {
      const c = q.corners[ci]
      if (c[0] < minX) minX = c[0]; if (c[0] > maxX) maxX = c[0]
      if (c[1] < minY) minY = c[1]; if (c[1] > maxY) maxY = c[1]
      if (c[2] < minZ) minZ = c[2]; if (c[2] > maxZ) maxZ = c[2]
    }
    const x0f = minX * 16, x1f = maxX * 16
    const y0f = minY * 16, y1f = maxY * 16
    const z0f = minZ * 16, z1f = maxZ * 16
    if (!isNearInt(x0f) || !isNearInt(x1f) || !isNearInt(y0f) || !isNearInt(y1f) || !isNearInt(z0f) || !isNearInt(z1f)) continue

    let sx0 = Math.round(x0f), sx1 = Math.round(x1f)
    let sy0 = Math.round(y0f), sy1 = Math.round(y1f)
    let sz0 = Math.round(z0f), sz1 = Math.round(z1f)

    if (axis === 0) {
      const px = sx0 + (dir > 0 ? 0 : -1)
      if (px < 0 || px > 15) continue
      sx0 = px; sx1 = px + 1
    } else if (axis === 1) {
      const py = sy0 + (dir > 0 ? 0 : -1)
      if (py < 0 || py > 15) continue
      sy0 = py; sy1 = py + 1
    } else {
      const pz = sz0 + (dir > 0 ? 0 : -1)
      if (pz < 0 || pz > 15) continue
      sz0 = pz; sz1 = pz + 1
    }

    sx0 = Math.max(0, sx0); sy0 = Math.max(0, sy0); sz0 = Math.max(0, sz0)
    sx1 = Math.min(16, sx1); sy1 = Math.min(16, sy1); sz1 = Math.min(16, sz1)

    if (++_occEpoch >= 0x7ffffff0) {
      _occVisited.fill(0)
      _occEpoch = 1
    }
    const epoch = _occEpoch
    let head = 0
    let tail = 0
    for (let y = sy0; y < sy1; y++) {
      const yOff = y << 8
      for (let z = sz0; z < sz1; z++) {
        const row = yOff | (z << 4)
        for (let x = sx0; x < sx1; x++) {
          const idx = row | x
          if (_occGrid[idx] === 0 && _occVisited[idx] !== epoch) {
            _occVisited[idx] = epoch
            _occQueue[tail++] = idx
          }
        }
      }
    }

    if (tail === 0) {
      masks[qi] = 64
      continue
    }

    let reachMask = 0
    while (head < tail && reachMask !== 63) {
      const idx = _occQueue[head++]
      const x = idx & 15
      const z = (idx >> 4) & 15
      const y = idx >> 8

      if (y === 15) reachMask |= 1
      else {
        const n = idx + 256
        if (_occGrid[n] === 0 && _occVisited[n] !== epoch) { _occVisited[n] = epoch; _occQueue[tail++] = n }
      }
      if (y === 0) reachMask |= 2
      else {
        const n = idx - 256
        if (_occGrid[n] === 0 && _occVisited[n] !== epoch) { _occVisited[n] = epoch; _occQueue[tail++] = n }
      }
      if (z === 15) reachMask |= 4
      else {
        const n = idx + 16
        if (_occGrid[n] === 0 && _occVisited[n] !== epoch) { _occVisited[n] = epoch; _occQueue[tail++] = n }
      }
      if (z === 0) reachMask |= 8
      else {
        const n = idx - 16
        if (_occGrid[n] === 0 && _occVisited[n] !== epoch) { _occVisited[n] = epoch; _occQueue[tail++] = n }
      }
      if (x === 15) reachMask |= 16
      else {
        const n = idx + 1
        if (_occGrid[n] === 0 && _occVisited[n] !== epoch) { _occVisited[n] = epoch; _occQueue[tail++] = n }
      }
      if (x === 0) reachMask |= 32
      else {
        const n = idx - 1
        if (_occGrid[n] === 0 && _occVisited[n] !== epoch) { _occVisited[n] = epoch; _occQueue[tail++] = n }
      }
    }

    if (reachMask === 0) masks[qi] = 64
    else if (reachMask !== 63) masks[qi] = reachMask
  }

  cachedByFacing[fIdx] = masks
  return masks
}

export function isSimpleBoxBlockModel(rawJson, expectedHeight = 16) {
  if (!rawJson || typeof rawJson !== 'object') return true
  if (Array.isArray(rawJson.elements)) {
    if (rawJson.elements.length !== 1) return false
    const el = rawJson.elements[0]
    const f = el.from || [0, 0, 0], t = el.to || [16, 16, 16]
    return (
      Math.abs(f[0]) < 1e-4 && Math.abs(f[1]) < 1e-4 && Math.abs(f[2]) < 1e-4 &&
      Math.abs(t[0] - 16) < 1e-4 && Math.abs(t[1] - expectedHeight) < 1e-4 && Math.abs(t[2] - 16) < 1e-4
    )
  }
  const geo = getBedrockGeometry(rawJson)
  const texW = Math.max(1, Number(geo?.description?.texture_width ?? geo?.texturewidth) || 16)
  const texH = Math.max(1, Number(geo?.description?.texture_height ?? geo?.textureheight) || 16)
  if (texW !== 16 || texH !== 16) return false
  const bones = geo?.bones
  if (!Array.isArray(bones) || bones.length !== 1) return false
  const b = bones[0]
  if (b.parent || b.state || b.emissive || b.face) return false
  if (Array.isArray(b.rotation) && (b.rotation[0] || b.rotation[1] || b.rotation[2])) return false
  const cubes = b.cubes
  if (!Array.isArray(cubes) || cubes.length !== 1) return false
  const c = cubes[0]
  if (c.state || c.emissive || c.inflate || c.face) return false
  if (Array.isArray(c.rotation) && (c.rotation[0] || c.rotation[1] || c.rotation[2])) return false
  if (Array.isArray(c.uv)) return false
  if (c.uv && typeof c.uv === 'object') {
    const faceNames = ['up', 'down', 'north', 'south', 'east', 'west']
    for (const fn of faceNames) {
      const f = c.uv[fn]
      if (!f || f.uv_rotation || f.emissive || f.face) return false
      const [fu, fv] = f.uv || [0, 0]
      const [fw, fh] = f.uv_size || [16, 16]
      if (fw <= 0 || fh <= 0) return false
      const isVertical = fn === 'up' || fn === 'down'
      const expY = isVertical ? 0 : (16 - expectedHeight)
      const expH = isVertical ? 16 : expectedHeight
      if (Math.abs(fu) > 1e-3 || Math.abs(fv - expY) > 1e-3 || Math.abs(fw - 16) > 1e-3 || Math.abs(fh - expH) > 1e-3) {
        return false
      }
    }
  }
  const o = c.origin || [0, 0, 0], s = c.size || [0, 0, 0]
  return (
    Math.abs(o[0] + 8) < 1e-4 && Math.abs(o[1]) < 1e-4 && Math.abs(o[2] + 8) < 1e-4 &&
    Math.abs(s[0] - 16) < 1e-4 && Math.abs(s[1] - expectedHeight) < 1e-4 && Math.abs(s[2] - 16) < 1e-4
  )
}

const _heldItemOffsetVec = new Float64Array(3)
export function applyHeldItemTransform(outMat, transform, handXShift = 0) {
  if (!outMat || !transform || typeof transform !== 'object') return outMat
  if (Array.isArray(transform.offset) && transform.offset.length === 3) {
    _heldItemOffsetVec[0] = (Number(transform.offset[0]) || 0) + handXShift
    _heldItemOffsetVec[1] = Number(transform.offset[1]) || 0
    _heldItemOffsetVec[2] = Number(transform.offset[2]) || 0
    mat4.translate(outMat, outMat, _heldItemOffsetVec)
  } else if (handXShift !== 0) {
    _heldItemOffsetVec[0] = handXShift
    _heldItemOffsetVec[1] = 0
    _heldItemOffsetVec[2] = 0
    mat4.translate(outMat, outMat, _heldItemOffsetVec)
  }
  if (Array.isArray(transform.rotation) && transform.rotation.length === 3) {
    if (transform.rotation[1]) mat4.rotateY(outMat, outMat, (transform.rotation[1] * Math.PI) / 180)
    if (transform.rotation[0]) mat4.rotateX(outMat, outMat, (transform.rotation[0] * Math.PI) / 180)
    if (transform.rotation[2]) mat4.rotateZ(outMat, outMat, (transform.rotation[2] * Math.PI) / 180)
  }
  if (Array.isArray(transform.scale) && transform.scale.length === 3) {
    mat4.scale(outMat, outMat, transform.scale)
  }
  if (Array.isArray(transform.postOffset) && transform.postOffset.length === 3) {
    mat4.translate(outMat, outMat, transform.postOffset)
  }
  return outMat
}

