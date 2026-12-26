/**
 * Shared Minecraft-style stairs geometry, orientation, and 5-shape corner linking.
 *
 * Metadata layout (3 bits, `meta & 7`):
 * - Bits 0..1 (`facing = meta & 3`): direction the tall/back half sits (ascending direction).
 *     0 = +Z, 1 = -X, 2 = -Z, 3 = +X (matches engine placement & rotateBoxY convention).
 * - Bit 2 (`upsideDown = (meta & 4) !== 0`):
 *     0 = upright (bottom half slab + upper step), 1 = upside-down (top half slab + lower step).
 */

export const STAIR_FACING_DX = Object.freeze([0, -1, 0, 1])
export const STAIR_FACING_DZ = Object.freeze([1, 0, -1, 0])

export const STAIR_SHAPE_NAMES = Object.freeze([
  'straight',
  'outer_left',
  'outer_right',
  'inner_left',
  'inner_right',
])

export const STAIR_SHAPE_STRAIGHT = 0
export const STAIR_SHAPE_OUTER_LEFT = 1
export const STAIR_SHAPE_OUTER_RIGHT = 2
export const STAIR_SHAPE_INNER_LEFT = 3
export const STAIR_SHAPE_INNER_RIGHT = 4

function rotateBoxY(box, facing) {
  const r = facing & 3
  if (r === 0) return box
  const [x0, y0, z0, x1, y1, z1] = box
  if (r === 1) return Object.freeze([1 - z1, y0, x0, 1 - z0, y1, x1])
  if (r === 2) return Object.freeze([1 - x1, y0, 1 - z1, 1 - x0, y1, 1 - z0])
  return Object.freeze([z0, y0, 1 - x1, z1, y1, 1 - x0])
}

// Precompute all 4 (facing) x 2 (upsideDown) x 5 (shape) = 40 frozen AABB box lists.
const PRECOMPUTED_STAIR_BOXES = new Array(40)
const PRECOMPUTED_STAIR_UNIONS = new Array(40)

function buildCanonicalBoxes(shapeIdx, upsideDown) {
  const baseSlab = upsideDown
    ? Object.freeze([0, 0.5, 0, 1, 1, 1])
    : Object.freeze([0, 0, 0, 1, 0.5, 1])
  const sy0 = upsideDown ? 0 : 0.5
  const sy1 = upsideDown ? 0.5 : 1

  // Canonical facing = 0 (+Z back wall; looking toward +Z, LEFT = +X, RIGHT = -X)
  if (shapeIdx === STAIR_SHAPE_OUTER_LEFT) {
    return [baseSlab, Object.freeze([0.5, sy0, 0.5, 1, sy1, 1])]
  }
  if (shapeIdx === STAIR_SHAPE_OUTER_RIGHT) {
    return [baseSlab, Object.freeze([0, sy0, 0.5, 0.5, sy1, 1])]
  }
  if (shapeIdx === STAIR_SHAPE_INNER_LEFT) {
    return [
      baseSlab,
      Object.freeze([0, sy0, 0.5, 1, sy1, 1]),
      Object.freeze([0.5, sy0, 0, 1, sy1, 0.5]),
    ]
  }
  if (shapeIdx === STAIR_SHAPE_INNER_RIGHT) {
    return [
      baseSlab,
      Object.freeze([0, sy0, 0.5, 1, sy1, 1]),
      Object.freeze([0, sy0, 0, 0.5, sy1, 0.5]),
    ]
  }
  return [baseSlab, Object.freeze([0, sy0, 0.5, 1, sy1, 1])]
}

for (let half = 0; half < 2; half++) {
  for (let facing = 0; facing < 4; facing++) {
    for (let shapeIdx = 0; shapeIdx < 5; shapeIdx++) {
      const slot = (half * 20) + (facing * 5) + shapeIdx
      const canon = buildCanonicalBoxes(shapeIdx, half === 1)
      const rotated = canon.map((b, i) => (i === 0 ? b : rotateBoxY(b, facing)))
      PRECOMPUTED_STAIR_BOXES[slot] = Object.freeze(rotated)
      PRECOMPUTED_STAIR_UNIONS[slot] = Object.freeze([0, 0, 0, 1, 1, 1])
    }
  }
}

export function getStairBoxes(meta, shapeIdx = STAIR_SHAPE_STRAIGHT) {
  const facing = meta & 3
  const half = (meta & 4) !== 0 ? 1 : 0
  const s = (shapeIdx >= 0 && shapeIdx < 5) ? shapeIdx : 0
  return PRECOMPUTED_STAIR_BOXES[(half * 20) + (facing * 5) + s]
}

export function getStairUnionBox() {
  return PRECOMPUTED_STAIR_UNIONS[0]
}

/**
 * Computes the Minecraft 5-shape stair connection state from neighboring stairs.
 * Accepts lookup callbacks so both `World` and `mesher.js` (including worker local caches) share it identically.
 */
export function computeStairShape(isStairAt, getMetaAt, ix, iy, iz, meta) {
  const facing = meta & 3
  const half = (meta & 4) !== 0 ? 1 : 0
  const opp = (facing + 2) & 3
  const cw = (facing + 1) & 3 // right when looking toward `facing`
  const ccw = (facing + 3) & 3 // left when looking toward `facing`

  const canTakeShape = (nx, nz) => {
    if (!isStairAt(nx, iy, nz)) return true
    const nm = getMetaAt(nx, iy, nz)
    return (nm & 3) !== facing || (((nm & 4) !== 0 ? 1 : 0) !== half)
  }

  // 1. Check back neighbor (+facing): outer corner if perpendicular neighbor stair faces left/right
  const bx = ix + STAIR_FACING_DX[facing]
  const bz = iz + STAIR_FACING_DZ[facing]
  if (isStairAt(bx, iy, bz)) {
    const bm = getMetaAt(bx, iy, bz)
    const bf = bm & 3
    const bh = (bm & 4) !== 0 ? 1 : 0
    if (bh === half && bf !== facing && bf !== opp) {
      const checkX = ix + STAIR_FACING_DX[(bf + 2) & 3]
      const checkZ = iz + STAIR_FACING_DZ[(bf + 2) & 3]
      if (canTakeShape(checkX, checkZ)) {
        if (bf === ccw) return STAIR_SHAPE_OUTER_LEFT
        if (bf === cw) return STAIR_SHAPE_OUTER_RIGHT
      }
    }
  }

  // 2. Check front neighbor (-facing): inner corner if perpendicular neighbor stair faces left/right
  const fx = ix - STAIR_FACING_DX[facing]
  const fz = iz - STAIR_FACING_DZ[facing]
  if (isStairAt(fx, iy, fz)) {
    const fm = getMetaAt(fx, iy, fz)
    const ff = fm & 3
    const fh = (fm & 4) !== 0 ? 1 : 0
    if (fh === half && ff !== facing && ff !== opp) {
      const checkX = ix + STAIR_FACING_DX[ff]
      const checkZ = iz + STAIR_FACING_DZ[ff]
      if (canTakeShape(checkX, checkZ)) {
        if (ff === ccw) return STAIR_SHAPE_INNER_LEFT
        if (ff === cw) return STAIR_SHAPE_INNER_RIGHT
      }
    }
  }

  return STAIR_SHAPE_STRAIGHT
}

export function getStairBoxesFromWorld(world, ix, iy, iz, meta, isStairIdFn) {
  const isStairAt = (nx, ny, nz) => {
    const nid = typeof world.getBlockInt === 'function'
      ? world.getBlockInt(nx, ny, nz)
      : world.getBlock(nx, ny, nz)
    return isStairIdFn(nid)
  }
  const getMetaAt = (nx, ny, nz) => (
    typeof world.getBlockMetaInt === 'function'
      ? world.getBlockMetaInt(nx, ny, nz)
      : world.getBlockMeta(nx, ny, nz)
  )
  const shapeIdx = computeStairShape(isStairAt, getMetaAt, ix, iy, iz, meta)
  return getStairBoxes(meta, shapeIdx)
}

/**
 * Resolves stair placement metadata (`meta & 7`) from player forward vector and hit face/height.
 */
export function resolveStairPlacementMeta(flatForward, hitNormal, hitYOffset = 0) {
  const fx = flatForward?.[0] ?? 0
  const fz = flatForward?.[2] ?? 1
  let facing
  if (Math.abs(fx) >= Math.abs(fz)) {
    facing = fx > 0 ? 3 : 1
  } else {
    facing = fz > 0 ? 0 : 2
  }
  let upsideDown = 0
  if (hitNormal && hitNormal.y === -1) {
    upsideDown = 4
  } else if (hitNormal && hitNormal.y === 1) {
    upsideDown = 0
  } else if (hitYOffset >= 0.5) {
    upsideDown = 4
  }
  return facing | upsideDown
}
