import { createProgram, createBuffer } from './gl_utils.js'

// Fast 3D DDA Voxel Raycast + Selection Wireframe, Break Crack Overlay & Frustum Culling

let _hitT = 0
let _hitNx = 0
let _hitNy = 0
let _hitNz = 0

// Zero-allocation scalar Ray vs AABB (slab method)
function intersectBoxScalar(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ) {
  let tMin = -Infinity
  let tMax = Infinity
  let axis = -1
  let sign = 0

  if (dx === 0) {
    if (ox < minX || ox > maxX) return false
  } else {
    const inv = 1 / dx
    let t1 = (minX - ox) * inv
    let t2 = (maxX - ox) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) { tMin = t1; axis = 0; sign = dx > 0 ? -1 : 1 }
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }

  if (dy === 0) {
    if (oy < minY || oy > maxY) return false
  } else {
    const inv = 1 / dy
    let t1 = (minY - oy) * inv
    let t2 = (maxY - oy) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) { tMin = t1; axis = 1; sign = dy > 0 ? -1 : 1 }
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }

  if (dz === 0) {
    if (oz < minZ || oz > maxZ) return false
  } else {
    const inv = 1 / dz
    let t1 = (minZ - oz) * inv
    let t2 = (maxZ - oz) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) { tMin = t1; axis = 2; sign = dz > 0 ? -1 : 1 }
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }

  if (tMax < 0) return false
  _hitT = tMin
  _hitNx = axis === 0 ? sign : 0
  _hitNy = axis === 1 ? sign : 0
  _hitNz = axis === 2 ? sign : 0
  return true
}

// Gribb-Hartmann frustum plane extraction from column-major mat4 projection * view
export function extractFrustumPlanes(m, outPlanes) {
  // Left
  outPlanes[0] = m[3] + m[0]; outPlanes[1] = m[7] + m[4]; outPlanes[2] = m[11] + m[8];  outPlanes[3] = m[15] + m[12]
  // Right
  outPlanes[4] = m[3] - m[0]; outPlanes[5] = m[7] - m[4]; outPlanes[6] = m[11] - m[8];  outPlanes[7] = m[15] - m[12]
  // Bottom
  outPlanes[8] = m[3] + m[1]; outPlanes[9] = m[7] + m[5]; outPlanes[10] = m[11] + m[9]; outPlanes[11] = m[15] + m[13]
  // Top
  outPlanes[12] = m[3] - m[1]; outPlanes[13] = m[7] - m[5]; outPlanes[14] = m[11] - m[9]; outPlanes[15] = m[15] - m[13]
  // Near
  outPlanes[16] = m[3] + m[2]; outPlanes[17] = m[7] + m[6]; outPlanes[18] = m[11] + m[10]; outPlanes[19] = m[15] + m[14]
  // Far
  outPlanes[20] = m[3] - m[2]; outPlanes[21] = m[7] - m[6]; outPlanes[22] = m[11] - m[10]; outPlanes[23] = m[15] - m[14]
}

const FRUSTUM_TEST_ORDER = [16, 20, 0, 4, 8, 12]

export function isBoxInFrustum(planes, minX, minY, minZ, maxX, maxY, maxZ) {
  for (let o = 0; o < 6; o++) {
    const i = FRUSTUM_TEST_ORDER[o]
    const a = planes[i]
    const b = planes[i + 1]
    const c = planes[i + 2]
    const d = planes[i + 3]
    const px = a >= 0 ? maxX : minX
    const py = b >= 0 ? maxY : minY
    const pz = c >= 0 ? maxZ : minZ
    if (a * px + b * py + c * pz + d < 0) return false
  }
  return true
}

export function raycastVoxel(world, origin, dir, maxDistance = 6.0) {
  const ox = origin[0]
  const oy = origin[1]
  const oz = origin[2]
  const dx = dir[0]
  const dy = dir[1]
  const dz = dir[2]

  let x = Math.floor(ox)
  let y = Math.floor(oy)
  let z = Math.floor(oz)

  const stepX = dx > 0 ? 1 : -1
  const stepY = dy > 0 ? 1 : -1
  const stepZ = dz > 0 ? 1 : -1

  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity
  const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity

  let tMaxX = dx > 0 ? (x + 1 - ox) * tDeltaX : (ox - x) * tDeltaX
  let tMaxY = dy > 0 ? (y + 1 - oy) * tDeltaY : (oy - y) * tDeltaY
  let tMaxZ = dz > 0 ? (z + 1 - oz) * tDeltaZ : (oz - z) * tDeltaZ

  let nx = 0
  let ny = 0
  let nz = 0
  let dist = 0

  const hasBoxApi = typeof world.getSelectionBoxesInt === 'function' || typeof world.getSelectionBoxes === 'function'
  const getSelBoxes = typeof world.getSelectionBoxesInt === 'function'
    ? (bx, by, bz) => world.getSelectionBoxesInt(bx, by, bz)
    : (bx, by, bz) => world.getSelectionBoxes(bx, by, bz)
  const getSelUnion = typeof world.getSelectionUnionInt === 'function'
    ? (bx, by, bz) => world.getSelectionUnionInt(bx, by, bz)
    : typeof world.getSelectionUnion === 'function'
      ? (bx, by, bz) => world.getSelectionUnion(bx, by, bz)
      : null

  while (dist <= maxDistance) {
    if (hasBoxApi) {
      const boxes = getSelBoxes(x, y, z)
      const count = boxes.length
      if (count === 1) {
        const b = boxes[0]
        if (b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 1 && b[4] === 1 && b[5] === 1) {
          const hitD = Math.max(0, dist)
          return {
            blockPos: { x, y, z },
            placePos: { x: x + nx, y: y + ny, z: z + nz },
            normal: { x: nx, y: ny, z: nz },
            hitPos: { x: ox + dx * hitD, y: oy + dy * hitD, z: oz + dz * hitD },
            box: b,
            unionBox: b,
            height: 1,
            distance: dist,
          }
        }
        if (intersectBoxScalar(ox, oy, oz, dx, dy, dz, x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]) && _hitT <= maxDistance) {
          const inside = _hitT < 0
          const fnx = inside ? nx : _hitNx
          const fny = inside ? ny : _hitNy
          const fnz = inside ? nz : _hitNz
          const hitD = Math.max(0, inside ? dist : _hitT)
          return {
            blockPos: { x, y, z },
            placePos: { x: x + fnx, y: y + fny, z: z + fnz },
            normal: { x: fnx, y: fny, z: fnz },
            hitPos: { x: ox + dx * hitD, y: oy + dy * hitD, z: oz + dz * hitD },
            box: b,
            unionBox: b,
            height: b[4],
            distance: inside ? dist : _hitT,
          }
        }
      } else if (count > 1) {
        let bestDist = Infinity
        let bestBox = null
        let bestNx = 0
        let bestNy = 0
        let bestNz = 0
        for (let i = 0; i < count; i++) {
          const b = boxes[i]
          if (intersectBoxScalar(ox, oy, oz, dx, dy, dz, x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]) && _hitT <= maxDistance) {
            const inside = _hitT < 0
            const dHit = inside ? dist : _hitT
            if (dHit < bestDist) {
              bestDist = dHit
              bestBox = b
              bestNx = inside ? nx : _hitNx
              bestNy = inside ? ny : _hitNy
              bestNz = inside ? nz : _hitNz
            }
          }
        }
        if (bestBox) {
          const unionBox = getSelUnion
            ? (getSelUnion(x, y, z) || bestBox)
            : bestBox
          const hitD = Math.max(0, bestDist)
          return {
            blockPos: { x, y, z },
            placePos: { x: x + bestNx, y: y + bestNy, z: z + bestNz },
            normal: { x: bestNx, y: bestNy, z: bestNz },
            hitPos: { x: ox + dx * hitD, y: oy + dy * hitD, z: oz + dz * hitD },
            box: bestBox,
            unionBox,
            height: unionBox[4],
            distance: bestDist,
          }
        }
      }
    } else {
      const h = typeof world.getRaycastHeight === 'function'
        ? world.getRaycastHeight(x, y, z)
        : world.getBlockHeight(x, y, z)
      if (h >= 1) {
        const hitD = Math.max(0, dist)
        return {
          blockPos: { x, y, z },
          placePos: { x: x + nx, y: y + ny, z: z + nz },
          normal: { x: nx, y: ny, z: nz },
          hitPos: { x: ox + dx * hitD, y: oy + dy * hitD, z: oz + dz * hitD },
          height: 1,
          distance: dist,
        }
      }
      if (h > 0 && intersectBoxScalar(ox, oy, oz, dx, dy, dz, x, y, z, x + 1, y + h, z + 1) && _hitT <= maxDistance) {
        const inside = _hitT < 0
        const fnx = inside ? nx : _hitNx
        const fny = inside ? ny : _hitNy
        const fnz = inside ? nz : _hitNz
        const hitD = Math.max(0, inside ? dist : _hitT)
        return {
          blockPos: { x, y, z },
          placePos: { x: x + fnx, y: y + fny, z: z + fnz },
          normal: { x: fnx, y: fny, z: fnz },
          hitPos: { x: ox + dx * hitD, y: oy + dy * hitD, z: oz + dz * hitD },
          height: h,
          distance: inside ? dist : _hitT,
        }
      }
    }

    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        dist = tMaxX
        x += stepX
        tMaxX += tDeltaX
        nx = -stepX; ny = 0; nz = 0
      } else {
        dist = tMaxZ
        z += stepZ
        tMaxZ += tDeltaZ
        nx = 0; ny = 0; nz = -stepZ
      }
    } else {
      if (tMaxY < tMaxZ) {
        dist = tMaxY
        y += stepY
        tMaxY += tDeltaY
        nx = 0; ny = -stepY; nz = 0
      } else {
        dist = tMaxZ
        z += stepZ
        tMaxZ += tDeltaZ
        nx = 0; ny = 0; nz = -stepZ
      }
    }
  }

  return null
}

// Returns hit distance in [0, maxDist] (or 0 if origin starts inside AABB), or -1 if no intersection
export function intersectRayAABB(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ, maxDist = Infinity) {
  let tMin = -Infinity
  let tMax = Infinity

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return -1
  } else {
    const inv = 1 / dx
    let t1 = (minX - ox) * inv
    let t2 = (maxX - ox) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return -1
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return -1
  } else {
    const inv = 1 / dy
    let t1 = (minY - oy) * inv
    let t2 = (maxY - oy) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return -1
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return -1
  } else {
    const inv = 1 / dz
    let t1 = (minZ - oz) * inv
    let t2 = (maxZ - oz) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return -1
  }

  if (tMax < 0 || tMin > maxDist) return -1
  return Math.max(0, tMin)
}

// Raycast exclusively against solid collision boxes (ignores air, water, grass, open doors, and entities)
export function raycastSolidSegment(world, origin, dir, maxDistance = 64.0) {
  if (!world || maxDistance <= 0) return null
  const ox = origin[0]
  const oy = origin[1]
  const oz = origin[2]
  const dx = dir[0]
  const dy = dir[1]
  const dz = dir[2]

  let x = Math.floor(ox)
  let y = Math.floor(oy)
  let z = Math.floor(oz)

  const stepX = dx > 0 ? 1 : -1
  const stepY = dy > 0 ? 1 : -1
  const stepZ = dz > 0 ? 1 : -1

  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity
  const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity

  let tMaxX = dx > 0 ? (x + 1 - ox) * tDeltaX : (ox - x) * tDeltaX
  let tMaxY = dy > 0 ? (y + 1 - oy) * tDeltaY : (oy - y) * tDeltaY
  let tMaxZ = dz > 0 ? (z + 1 - oz) * tDeltaZ : (oz - z) * tDeltaZ

  let nx = 0
  let ny = 0
  let nz = 0
  let dist = 0

  const useIntCols = typeof world.getCollisionBoxesInt === 'function'

  while (dist <= maxDistance) {
    const boxes = useIntCols ? world.getCollisionBoxesInt(x, y, z) : world.getCollisionBoxes(x, y, z)
    const count = boxes.length
    if (count === 1) {
      const b = boxes[0]
      if (b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 1 && b[4] === 1 && b[5] === 1) {
        const fnx = nx || -dx
        const fny = nx === 0 && ny === 0 && nz === 0 ? -dy : ny
        const fnz = nx === 0 && ny === 0 && nz === 0 ? -dz : nz
        return {
          distance: dist,
          point: [ox + dx * dist, oy + dy * dist, oz + dz * dist],
          normal: [fnx, fny, fnz],
          blockPos: { x, y, z },
        }
      }
      if (intersectBoxScalar(ox, oy, oz, dx, dy, dz, x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]) && _hitT <= maxDistance) {
        const inside = _hitT < 0
        const dHit = inside ? dist : _hitT
        let fnx = inside ? nx : _hitNx
        let fny = inside ? ny : _hitNy
        let fnz = inside ? nz : _hitNz
        if (fnx === 0 && fny === 0 && fnz === 0) {
          fnx = -dx; fny = -dy; fnz = -dz
        }
        return {
          distance: dHit,
          point: [ox + dx * dHit, oy + dy * dHit, oz + dz * dHit],
          normal: [fnx, fny, fnz],
          blockPos: { x, y, z },
        }
      }
    } else if (count > 1) {
      let bestDist = Infinity
      let bestNx = 0
      let bestNy = 0
      let bestNz = 0
      let hitAny = false
      for (let i = 0; i < count; i++) {
        const b = boxes[i]
        if (intersectBoxScalar(ox, oy, oz, dx, dy, dz, x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]) && _hitT <= maxDistance) {
          const inside = _hitT < 0
          const dHit = inside ? dist : _hitT
          if (dHit < bestDist) {
            hitAny = true
            bestDist = dHit
            bestNx = inside ? nx : _hitNx
            bestNy = inside ? ny : _hitNy
            bestNz = inside ? nz : _hitNz
          }
        }
      }
      if (hitAny) {
        if (bestNx === 0 && bestNy === 0 && bestNz === 0) {
          bestNx = -dx; bestNy = -dy; bestNz = -dz
        }
        return {
          distance: bestDist,
          point: [ox + dx * bestDist, oy + dy * bestDist, oz + dz * bestDist],
          normal: [bestNx, bestNy, bestNz],
          blockPos: { x, y, z },
        }
      }
    }

    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        dist = tMaxX
        x += stepX
        tMaxX += tDeltaX
        nx = -stepX; ny = 0; nz = 0
      } else {
        dist = tMaxZ
        z += stepZ
        tMaxZ += tDeltaZ
        nx = 0; ny = 0; nz = -stepZ
      }
    } else {
      if (tMaxY < tMaxZ) {
        dist = tMaxY
        y += stepY
        tMaxY += tDeltaY
        nx = 0; ny = -stepY; nz = 0
      } else {
        dist = tMaxZ
        z += stepZ
        tMaxZ += tDeltaZ
        nx = 0; ny = 0; nz = -stepZ
      }
    }
  }

  return null
}

const _camOrbitDir = [0, 0, 0]
const _camDeltaDir = [0, 0, 0]
const _camRayStart = [0, 0, 0]
const _camDiagDir = [0, 0, 0]
const _camOffsetsU = [1, -1, 0, 0, 0.72, -0.72, 0.72, -0.72]
const _camOffsetsV = [0, 0, 1, -1, 0.72, 0.72, -0.72, -0.72]

function _pointBoxOverlapsSolid(world, cx, cy, cz, r) {
  if (!world || typeof world.getCollisionBoxes !== 'function' || r <= 0) return false
  const minX = cx - r
  const minY = cy - r
  const minZ = cz - r
  const maxX = cx + r
  const maxY = cy + r
  const maxZ = cz + r
  const x0 = Math.floor(minX)
  const x1 = Math.floor(maxX)
  const y0 = Math.floor(minY)
  const y1 = Math.floor(maxY)
  const z0 = Math.floor(minZ)
  const z1 = Math.floor(maxZ)
  const useIntCols = typeof world.getCollisionBoxesInt === 'function'
  for (let bx = x0; bx <= x1; bx++) {
    for (let by = y0; by <= y1; by++) {
      for (let bz = z0; bz <= z1; bz++) {
        const boxes = useIntCols ? world.getCollisionBoxesInt(bx, by, bz) : world.getCollisionBoxes(bx, by, bz)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          if (
            maxX > bx + b[0] && minX < bx + b[3] &&
            maxY > by + b[1] && minY < by + b[4] &&
            maxZ > bz + b[2] && minZ < bz + b[5]
          ) {
            return true
          }
        }
      }
    }
  }
  return false
}

// Anti-X-Ray third-person camera collision:
// Sweeps center + 8 near-plane perimeter rays (parallel where clear around head + diagonal fan from head)
// and verifies final near-plane AABB clearance against world collision boxes so the camera cannot clip through walls or corners.
export function resolveThirdPersonCameraPos(world, headPos, orbitDir, maxDistance = 3.8, options = null) {
  const out = options?.out || [headPos[0], headPos[1], headPos[2]]
  const hx = headPos[0]
  const hy = headPos[1]
  const hz = headPos[2]
  if (!world || maxDistance <= 0) {
    out[0] = hx; out[1] = hy; out[2] = hz
    return out
  }

  const odLen = Math.hypot(orbitDir[0], orbitDir[1], orbitDir[2])
  if (odLen < 1e-6) {
    out[0] = hx; out[1] = hy; out[2] = hz
    return out
  }
  const odx = orbitDir[0] / odLen
  const ody = orbitDir[1] / odLen
  const odz = orbitDir[2] / odLen
  _camOrbitDir[0] = odx
  _camOrbitDir[1] = ody
  _camOrbitDir[2] = odz

  // If the head itself is currently inside solid geometry (e.g. creative noclip), stay at headPos
  if (_pointBoxOverlapsSolid(world, hx, hy, hz, 0.04)) {
    out[0] = hx; out[1] = hy; out[2] = hz
    return out
  }

  const nearRadius = Math.max(0.08, Math.min(0.45, Number(options?.nearRadius ?? 0.20)))
  const margin = Math.max(0.04, Math.min(0.35, Number(options?.margin ?? 0.14)))
  const upHint = options?.upHint || [0, 1, 0]

  // Orthonormal basis (right, up) perpendicular to orbitDir
  let rx = upHint[1] * odz - upHint[2] * ody
  let ry = upHint[2] * odx - upHint[0] * odz
  let rz = upHint[0] * ody - upHint[1] * odx
  let rLen = Math.hypot(rx, ry, rz)
  if (rLen < 1e-4) {
    // Near-vertical pitch: cross against X axis instead
    rx = 0
    ry = -odz
    rz = ody
    rLen = Math.hypot(rx, ry, rz)
    if (rLen < 1e-4) {
      rx = 1; ry = 0; rz = 0; rLen = 1
    }
  }
  rx /= rLen; ry /= rLen; rz /= rLen

  const ux = ody * rz - odz * ry
  const uy = odz * rx - odx * rz
  const uz = odx * ry - ody * rx

  let safeDist = maxDistance

  // 1. Center ray
  const centerHit = raycastSolidSegment(world, headPos, _camOrbitDir, maxDistance + margin)
  if (centerHit) {
    safeDist = Math.min(safeDist, Math.max(0, centerHit.distance - margin))
  }

  // 2. Perimeter parallel + diagonal rays
  if (safeDist > 0.02) {
    for (let i = 0; i < 8; i++) {
      const su = _camOffsetsU[i] * nearRadius
      const sv = _camOffsetsV[i] * nearRadius
      const offX = rx * su + ux * sv
      const offY = ry * su + uy * sv
      const offZ = rz * su + uz * sv
      const offLen = Math.hypot(offX, offY, offZ) || 1
      _camDeltaDir[0] = offX / offLen
      _camDeltaDir[1] = offY / offLen
      _camDeltaDir[2] = offZ / offLen

      const preHit = raycastSolidSegment(world, headPos, _camDeltaDir, offLen + 0.04)
      const clearFrac = preHit ? Math.max(0, Math.min(1, (preHit.distance - 0.04) / offLen)) : 1.0
      if (clearFrac > 0.15) {
        _camRayStart[0] = hx + offX * clearFrac
        _camRayStart[1] = hy + offY * clearFrac
        _camRayStart[2] = hz + offZ * clearFrac
        const paraHit = raycastSolidSegment(world, _camRayStart, _camOrbitDir, safeDist + margin)
        if (paraHit) {
          safeDist = Math.min(safeDist, Math.max(0, paraHit.distance - margin))
        }
      }

      if (safeDist > 0.08) {
        const diagEndX = odx * safeDist + offX
        const diagEndY = ody * safeDist + offY
        const diagEndZ = odz * safeDist + offZ
        const diagLen = Math.hypot(diagEndX, diagEndY, diagEndZ)
        if (diagLen > 1e-4) {
          _camDiagDir[0] = diagEndX / diagLen
          _camDiagDir[1] = diagEndY / diagLen
          _camDiagDir[2] = diagEndZ / diagLen
          const diagHit = raycastSolidSegment(world, headPos, _camDiagDir, diagLen + margin * 0.5)
          if (diagHit) {
            const cosTheta = _camDiagDir[0] * odx + _camDiagDir[1] * ody + _camDiagDir[2] * odz
            const projDist = diagHit.distance * Math.max(0, cosTheta)
            safeDist = Math.min(safeDist, Math.max(0, projDist - margin))
          }
        }
      }
      if (safeDist <= 0.01) {
        safeDist = 0
        break
      }
    }
  }

  // 3. Final AABB clearance check at clamped camera position (prevents near-plane corner clipping)
  const solidPad = Math.min(0.16, nearRadius * 0.8)
  if (safeDist > 0.02 && _pointBoxOverlapsSolid(world, hx + odx * safeDist, hy + ody * safeDist, hz + odz * safeDist, solidPad)) {
    let lo = 0
    let hi = safeDist
    if (!_pointBoxOverlapsSolid(world, hx, hy, hz, solidPad * 0.75)) {
      for (let step = 0; step < 8; step++) {
        const mid = (lo + hi) * 0.5
        if (_pointBoxOverlapsSolid(world, hx + odx * mid, hy + ody * mid, hz + odz * mid, solidPad)) {
          hi = mid
        } else {
          lo = mid
        }
      }
      safeDist = Math.max(0, lo - 0.03)
    } else {
      safeDist = 0
    }
  }

  if (safeDist < 0.08) safeDist = 0
  out[0] = hx + odx * safeDist
  out[1] = hy + ody * safeDist
  out[2] = hz + odz * safeDist
  return out
}


// 12 edges (24 vertices) of a normalized [0..1] cube (shader expands slightly by uBoxMin/uBoxSize to prevent Z-fighting)
const BOX_LINES = new Float32Array([
  0, 0, 0,  1, 0, 0,
  1, 0, 0,  1, 0, 1,
  1, 0, 1,  0, 0, 1,
  0, 0, 1,  0, 0, 0,
  0, 1, 0,  1, 1, 0,
  1, 1, 0,  1, 1, 1,
  1, 1, 1,  0, 1, 1,
  0, 1, 1,  0, 1, 0,
  0, 0, 0,  0, 1, 0,
  1, 0, 0,  1, 1, 0,
  1, 0, 1,  1, 1, 1,
  0, 0, 1,  0, 1, 1,
])

// 6 faces (36 vertices, xyz + face UV) in normalized [0..1] space for break crack overlay
const CRACK_CUBE = new Float32Array([
  // Top (+Y)
  0, 1, 0, 0, 0,  0, 1, 1, 0, 1,  1, 1, 1, 1, 1,
  0, 1, 0, 0, 0,  1, 1, 1, 1, 1,  1, 1, 0, 1, 0,
  // Bottom (-Y)
  0, 0, 0, 0, 0,  1, 0, 0, 1, 0,  1, 0, 1, 1, 1,
  0, 0, 0, 0, 0,  1, 0, 1, 1, 1,  0, 0, 1, 0, 1,
  // Front (+Z)
  0, 0, 1, 0, 1,  1, 0, 1, 1, 1,  1, 1, 1, 1, 0,
  0, 0, 1, 0, 1,  1, 1, 1, 1, 0,  0, 1, 1, 0, 0,
  // Back (-Z)
  1, 0, 0, 0, 1,  0, 0, 0, 1, 1,  0, 1, 0, 1, 0,
  1, 0, 0, 0, 1,  0, 1, 0, 1, 0,  1, 1, 0, 0, 0,
  // Right (+X)
  1, 0, 1, 0, 1,  1, 0, 0, 1, 1,  1, 1, 0, 1, 0,
  1, 0, 1, 0, 1,  1, 1, 0, 1, 0,  1, 1, 1, 0, 0,
  // Left (-X)
  0, 0, 0, 0, 1,  0, 0, 1, 1, 1,  0, 1, 1, 1, 0,
  0, 0, 0, 0, 1,  0, 1, 1, 1, 0,  0, 1, 0, 0, 0,
])

export class BlockOutlineRenderer {
  constructor(gl) {
    this.gl = gl

    const vs = `
      attribute vec3 aPos;
      uniform mat4 uProjection;
      uniform mat4 uView;
      uniform vec3 uBlockOffset;
      uniform vec3 uBoxMin;
      uniform vec3 uBoxSize;
      void main() {
        vec3 p = uBoxMin - vec3(0.002) + aPos * (uBoxSize + vec3(0.004));
        gl_Position = uProjection * uView * vec4(p + uBlockOffset, 1.0);
      }
    `
    const fs = `
      precision mediump float;
      void main() {
        gl_FragColor = vec4(0.08, 0.08, 0.08, 0.85);
      }
    `
    this.program = createProgram(gl, vs, fs)

    this.aPos = gl.getAttribLocation(this.program, 'aPos')
    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uView = gl.getUniformLocation(this.program, 'uView')
    this.uBlockOffset = gl.getUniformLocation(this.program, 'uBlockOffset')
    this.uBoxMin = gl.getUniformLocation(this.program, 'uBoxMin')
    this.uBoxSize = gl.getUniformLocation(this.program, 'uBoxSize')

    this.vbo = createBuffer(gl, gl.ARRAY_BUFFER, BOX_LINES)

    const crackVS = `
      attribute vec3 aPos;
      attribute vec2 aUV;
      uniform mat4 uProjection;
      uniform mat4 uView;
      uniform vec3 uBlockOffset;
      uniform vec3 uBoxMin;
      uniform vec3 uBoxSize;
      varying vec2 vUV;
      void main() {
        vec3 p = uBoxMin - vec3(0.003) + aPos * (uBoxSize + vec3(0.006));
        gl_Position = uProjection * uView * vec4(p + uBlockOffset, 1.0);
        vUV = aUV;
      }
    `
    const crackFS = `
      precision mediump float;
      uniform float uBreakProgress;
      varying vec2 vUV;
      void main() {
        vec2 q = floor(vUV * 16.0) / 16.0 - vec2(0.5);
        float r = length(q);
        float a = atan(q.y, q.x);
        float branch = abs(sin(a * 6.0 + r * 9.0));
        float branch2 = abs(cos(a * 4.0 - r * 14.0));
        float crack = step(0.86 - uBreakProgress * 0.36, max(branch, branch2));
        float reach = step(r, 0.08 + uBreakProgress * 0.65);
        float mask = crack * reach;
        if (mask < 0.5) discard;
        gl_FragColor = vec4(0.03, 0.03, 0.03, 0.38 + uBreakProgress * 0.42);
      }
    `
    this.crackProgram = createProgram(gl, crackVS, crackFS)

    this.cPos = gl.getAttribLocation(this.crackProgram, 'aPos')
    this.cUV = gl.getAttribLocation(this.crackProgram, 'aUV')
    this.cuProjection = gl.getUniformLocation(this.crackProgram, 'uProjection')
    this.cuView = gl.getUniformLocation(this.crackProgram, 'uView')
    this.cuBlockOffset = gl.getUniformLocation(this.crackProgram, 'uBlockOffset')
    this.cuBoxMin = gl.getUniformLocation(this.crackProgram, 'uBoxMin')
    this.cuBoxSize = gl.getUniformLocation(this.crackProgram, 'uBoxSize')
    this.cuBreakProgress = gl.getUniformLocation(this.crackProgram, 'uBreakProgress')

    this.crackVbo = createBuffer(gl, gl.ARRAY_BUFFER, CRACK_CUBE)
  }

  render(projection, view, blockPos, boxOrHeight = 1, breakProgress = 0) {
    if (!blockPos) return
    const gl = this.gl

    let minX = 0
    let minY = 0
    let minZ = 0
    let sizeX = 1
    let sizeY = 1
    let sizeZ = 1

    if (boxOrHeight && typeof boxOrHeight === 'object' && boxOrHeight.length >= 6) {
      minX = boxOrHeight[0]
      minY = boxOrHeight[1]
      minZ = boxOrHeight[2]
      sizeX = Math.max(0.02, boxOrHeight[3] - minX)
      sizeY = Math.max(0.02, boxOrHeight[4] - minY)
      sizeZ = Math.max(0.02, boxOrHeight[5] - minZ)
    } else if (typeof boxOrHeight === 'number') {
      sizeY = Math.max(0.02, boxOrHeight)
    }

    if (breakProgress > 0.01) {
      const stride = 5 * Float32Array.BYTES_PER_ELEMENT
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      gl.useProgram(this.crackProgram)
      gl.uniformMatrix4fv(this.cuProjection, false, projection)
      gl.uniformMatrix4fv(this.cuView, false, view)
      gl.uniform3f(this.cuBlockOffset, blockPos.x, blockPos.y, blockPos.z)
      gl.uniform3f(this.cuBoxMin, minX, minY, minZ)
      gl.uniform3f(this.cuBoxSize, sizeX, sizeY, sizeZ)
      gl.uniform1f(this.cuBreakProgress, Math.min(1, breakProgress))

      gl.bindBuffer(gl.ARRAY_BUFFER, this.crackVbo)
      gl.enableVertexAttribArray(this.cPos)
      gl.vertexAttribPointer(this.cPos, 3, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(this.cUV)
      gl.vertexAttribPointer(this.cUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.drawArrays(gl.TRIANGLES, 0, 36)
      gl.disableVertexAttribArray(this.cPos)
      gl.disableVertexAttribArray(this.cUV)
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uBlockOffset, blockPos.x, blockPos.y, blockPos.z)
    gl.uniform3f(this.uBoxMin, minX, minY, minZ)
    gl.uniform3f(this.uBoxSize, sizeX, sizeY, sizeZ)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.enableVertexAttribArray(this.aPos)
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 0, 0)

    gl.drawArrays(gl.LINES, 0, 24)
    gl.disableVertexAttribArray(this.aPos)
  }

  dispose() {
    const gl = this.gl
    if (!gl) return
    if (this.vbo) {
      gl.deleteBuffer(this.vbo)
      this.vbo = null
    }
    if (this.crackVbo) {
      gl.deleteBuffer(this.crackVbo)
      this.crackVbo = null
    }
    if (this.program) {
      gl.deleteProgram(this.program)
      this.program = null
    }
    if (this.crackProgram) {
      gl.deleteProgram(this.crackProgram)
      this.crackProgram = null
    }
  }
}
