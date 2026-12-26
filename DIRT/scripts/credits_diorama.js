// Curated sunrise panning camera shots & ambient life helpers for the live Oakridge credits diorama.
import { updateAnimationController } from './blockbench.js'
import { Registry } from './registry.js'

export const CREDITS_SHOT_DURATION = 11.5
export const CREDITS_SHOT_FADE_SEC = 0.85

export function buildOakridgeCreditsShots(groundY = 20) {
  const g = Number.isFinite(groundY) ? groundY : 20
  return [
    {
      name: 'main_street_approach',
      startPos: [0.5, g + 6.2, 48.0],
      endPos: [0.5, g + 6.8, 12.0],
      startLook: [0.5, g + 2.4, 8.0],
      endLook: [0.5, g + 2.6, -22.0],
      bakedCurve: null,
    },
    {
      name: 'neighborhood_morning',
      startPos: [-36.0, g + 6.5, 51.0],
      endPos: [-6.0, g + 8.5, 50.5],
      startLook: [-18.0, g + 2.8, 33.0],
      endLook: [-14.0, g + 3.0, 28.0],
      bakedCurve: null,
    },
    {
      name: 'commercial_strip',
      startPos: [16.5, g + 12.5, -20.0],
      endPos: [16.5, g + 12.0, 26.0],
      startLook: [0.5, g + 2.6, 0.0],
      endLook: [0.5, g + 2.4, 18.0],
      bakedCurve: null,
    },
    {
      name: 'velum_complex',
      startPos: [-26.0, g + 11.5, -8.5],
      endPos: [22.0, g + 12.5, -9.5],
      startLook: [0.0, g + 4.4, -30.0],
      endLook: [0.0, g + 4.0, -28.0],
      bakedCurve: null,
    },
    {
      name: 'woodland_deer',
      startPos: [66.0, g + 10.0, 20.0],
      endPos: [62.0, g + 9.0, -24.0],
      startLook: [48.0, g + 2.4, 2.0],
      endLook: [46.0, g + 2.2, -14.0],
      bakedCurve: null,
    },
    {
      name: 'town_panorama',
      startPos: [-52.0, g + 25.0, 48.0],
      endPos: [48.0, g + 23.0, 42.0],
      startLook: [0.0, g + 3.0, 4.0],
      endLook: [0.0, g + 3.0, -4.0],
      bakedCurve: null,
    },
  ]
}

function easeInOutSine(t) {
  return -(Math.cos(Math.PI * Math.max(0, Math.min(1, t))) - 1) * 0.5
}

function isBlockingCameraBlock(world, bx, by, bz) {
  const id = world.getBlockInt ? world.getBlockInt(bx, by, bz) : world.getBlock(bx, by, bz)
  if (!id || id <= 0) return false
  if (Registry.fluidFlags?.[id] === 1) return false
  const def = Registry.blocksByNum?.[id]
  if (!def) return true
  if (def.solid === false) return false
  return true
}

function isCameraPosClear(world, x, y, z, lookX, lookY, lookZ) {
  const r = 1.25
  const minX = Math.floor(x - r), maxX = Math.floor(x + r)
  const minY = Math.floor(y - 0.9), maxY = Math.floor(y + 0.9)
  const minZ = Math.floor(z - r), maxZ = Math.floor(z + r)
  for (let bx = minX; bx <= maxX; bx++) {
    for (let by = minY; by <= maxY; by++) {
      for (let bz = minZ; bz <= maxZ; bz++) {
        if (isBlockingCameraBlock(world, bx, by, bz)) return false
      }
    }
  }
  // Probe ahead along the view ray so roofs, eaves, or pine branches never slice the near plane
  const dx = lookX - x
  const dy = lookY - y
  const dz = lookZ - z
  const len = Math.hypot(dx, dy, dz)
  if (len > 0.25) {
    const inv = 1 / len
    for (const d of [1.1, 2.0, 2.9]) {
      const px = Math.floor(x + dx * inv * d)
      const py = Math.floor(y + dy * inv * d)
      const pz = Math.floor(z + dz * inv * d)
      if (isBlockingCameraBlock(world, px, py, pz)) return false
    }
  }
  return true
}

function smoothArray(arr, passes = 6) {
  const n = arr.length
  const tmp = new Float32Array(n)
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      const prev = arr[Math.max(0, i - 1)]
      const cur = arr[i]
      const next = arr[Math.min(n - 1, i + 1)]
      tmp[i] = prev * 0.24 + cur * 0.52 + next * 0.24
    }
    for (let i = 0; i < n; i++) arr[i] = tmp[i]
  }
}

function bakeSingleShotCurve(world, shot) {
  const N = 49
  const rawPos = new Array(N)
  const rawLook = new Array(N)
  const sideArr = new Float32Array(N)
  const reqLift = new Float32Array(N)

  const tx = shot.endPos[0] - shot.startPos[0]
  const tz = shot.endPos[2] - shot.startPos[2]
  const tLen = Math.hypot(tx, tz) || 1
  const sideX = -tz / tLen
  const sideZ = tx / tLen

  // Step 1: evaluate gentle lateral dodges around trees vs. vertical lift over wide buildings
  const sideCandidates = [0, 2.2, -2.2, 3.8, -3.8, 5.4, -5.4]
  for (let i = 0; i < N; i++) {
    const p = easeInOutSine(i / (N - 1))
    const rx = shot.startPos[0] + (shot.endPos[0] - shot.startPos[0]) * p
    const ry = shot.startPos[1] + (shot.endPos[1] - shot.startPos[1]) * p
    const rz = shot.startPos[2] + (shot.endPos[2] - shot.startPos[2]) * p
    const lx = shot.startLook[0] + (shot.endLook[0] - shot.startLook[0]) * p
    const ly = shot.startLook[1] + (shot.endLook[1] - shot.startLook[1]) * p
    const lz = shot.startLook[2] + (shot.endLook[2] - shot.startLook[2]) * p
    rawPos[i] = [rx, ry, rz]
    rawLook[i] = [lx, ly, lz]

    let bestCost = Infinity
    let bestSide = 0
    let bestLift = 0
    for (let sIdx = 0; sIdx < sideCandidates.length; sIdx++) {
      const sOff = sideCandidates[sIdx]
      const cx = rx + sideX * sOff
      const cz = rz + sideZ * sOff
      const maxLift = sOff === 0 ? 15.0 : 5.0
      for (let lift = 0; lift <= maxLift; lift += 0.75) {
        if (isCameraPosClear(world, cx, ry + lift, cz, lx, ly, lz)) {
          const cost = Math.abs(sOff) * 1.1 + lift * 1.0
          if (cost < bestCost) {
            bestCost = cost
            bestSide = sOff
            bestLift = lift
          }
          break
        }
      }
      if (bestCost === 0) break
    }
    sideArr[i] = bestSide
    reqLift[i] = Number.isFinite(bestCost) ? bestLift : 12.0
  }

  // Smooth lateral weaving widely first so the camera begins curving well ahead of obstacles
  const sideEnv = new Float32Array(N)
  const sideWin = 8
  for (let i = 0; i < N; i++) {
    let best = 0
    for (let j = Math.max(0, i - sideWin); j <= Math.min(N - 1, i + sideWin); j++) {
      if (Math.abs(sideArr[j]) < 0.01) continue
      const d = Math.abs(i - j) / sideWin
      const w = 0.5 + 0.5 * Math.cos(d * Math.PI)
      const val = sideArr[j] * w
      if (Math.abs(val) > Math.abs(best)) best = val
    }
    sideEnv[i] = best
  }
  smoothArray(sideEnv, 12)

  // Re-verify vertical clearance along the smoothed lateral curve (so weaving never enters a neighbor obstacle)
  const finalLiftReq = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const cx = rawPos[i][0] + sideX * sideEnv[i]
    const cy = rawPos[i][1]
    const cz = rawPos[i][2] + sideZ * sideEnv[i]
    const [lx, ly, lz] = rawLook[i]
    let liftNeeded = 0
    if (!isCameraPosClear(world, cx, cy, cz, lx, ly, lz)) {
      let found = false
      for (let lift = 0.5; lift <= 16.0; lift += 0.5) {
        if (isCameraPosClear(world, cx, cy + lift, cz, lx, ly, lz)) {
          liftNeeded = lift
          found = true
          break
        }
      }
      if (!found) liftNeeded = 16.0
    }
    finalLiftReq[i] = liftNeeded
  }

  // Wide cosine envelope dilation + iterative Gaussian smoothing so altitude changes glide seconds early
  const liftEnv = new Float32Array(N)
  const halfWin = 9
  for (let i = 0; i < N; i++) {
    let best = finalLiftReq[i]
    for (let j = Math.max(0, i - halfWin); j <= Math.min(N - 1, i + halfWin); j++) {
      if (finalLiftReq[j] <= 0) continue
      const d = Math.abs(i - j) / halfWin
      const w = 0.5 + 0.5 * Math.cos(d * Math.PI)
      const val = finalLiftReq[j] * (0.2 + 0.8 * w)
      if (val > best) best = val
    }
    liftEnv[i] = best
  }
  smoothArray(liftEnv, 12)

  // Guarantee zero block dips after smoothing by adding wide smooth bell mounds only where short
  for (let fixPass = 0; fixPass < 4; fixPass++) {
    let adjusted = false
    for (let i = 0; i < N; i++) {
      const deficit = finalLiftReq[i] + 0.3 - liftEnv[i]
      if (deficit > 0 && finalLiftReq[i] > 0) {
        adjusted = true
        for (let j = Math.max(0, i - 7); j <= Math.min(N - 1, i + 7); j++) {
          const d = Math.abs(i - j) / 7
          const bell = 0.5 + 0.5 * Math.cos(d * Math.PI)
          liftEnv[j] = Math.max(liftEnv[j], liftEnv[j] + deficit * bell * 0.55)
        }
      }
    }
    if (!adjusted) break
    smoothArray(liftEnv, 6)
  }

  const pos = new Array(N)
  const look = new Array(N)
  for (let i = 0; i < N; i++) {
    pos[i] = [
      rawPos[i][0] + sideX * sideEnv[i],
      rawPos[i][1] + liftEnv[i],
      rawPos[i][2] + sideZ * sideEnv[i],
    ]
    look[i] = [rawLook[i][0], rawLook[i][1], rawLook[i][2]]
  }
  shot.bakedCurve = { pos, look }
}

// Precompute smooth predictive camera curves for every shot so nothing ever pops or clips mid-pan.
export function bakeCreditsShotCurves(world, shots) {
  if (!world || !Array.isArray(shots)) return
  for (let i = 0; i < shots.length; i++) {
    if (!shots[i].bakedCurve) {
      bakeSingleShotCurve(world, shots[i])
    }
  }
}

export function sampleCreditsCamera(shots, totalElapsed, outPos, outLook) {
  if (!shots || shots.length === 0) return { shotIdx: 0, shotFade: 0 }
  const dur = CREDITS_SHOT_DURATION
  const idx = Math.floor(Math.max(0, totalElapsed) / dur) % shots.length
  const localT = (Math.max(0, totalElapsed) % dur)
  const rawP = localT / dur
  const shot = shots[idx]

  if (shot.bakedCurve && shot.bakedCurve.pos.length > 1) {
    const pts = shot.bakedCurve.pos
    const lks = shot.bakedCurve.look
    const maxIdx = pts.length - 1
    const fIdx = Math.max(0, Math.min(maxIdx, rawP * maxIdx))
    const i0 = Math.floor(fIdx)
    const i1 = Math.min(maxIdx, i0 + 1)
    const frac = fIdx - i0

    outPos[0] = pts[i0][0] + (pts[i1][0] - pts[i0][0]) * frac
    outPos[1] = pts[i0][1] + (pts[i1][1] - pts[i0][1]) * frac
    outPos[2] = pts[i0][2] + (pts[i1][2] - pts[i0][2]) * frac

    outLook[0] = lks[i0][0] + (lks[i1][0] - lks[i0][0]) * frac
    outLook[1] = lks[i0][1] + (lks[i1][1] - lks[i0][1]) * frac
    outLook[2] = lks[i0][2] + (lks[i1][2] - lks[i0][2]) * frac
  } else {
    const p = easeInOutSine(rawP)
    outPos[0] = shot.startPos[0] + (shot.endPos[0] - shot.startPos[0]) * p
    outPos[1] = shot.startPos[1] + (shot.endPos[1] - shot.startPos[1]) * p
    outPos[2] = shot.startPos[2] + (shot.endPos[2] - shot.startPos[2]) * p

    outLook[0] = shot.startLook[0] + (shot.endLook[0] - shot.startLook[0]) * p
    outLook[1] = shot.startLook[1] + (shot.endLook[1] - shot.startLook[1]) * p
    outLook[2] = shot.startLook[2] + (shot.endLook[2] - shot.startLook[2]) * p
  }

  let shotFade = 0
  if (localT < CREDITS_SHOT_FADE_SEC) {
    shotFade = 1 - localT / CREDITS_SHOT_FADE_SEC
  } else if (dur - localT < CREDITS_SHOT_FADE_SEC) {
    shotFade = 1 - (dur - localT) / CREDITS_SHOT_FADE_SEC
  }
  return { shotIdx: idx, shotFade: Math.max(0, Math.min(1, shotFade)) }
}

// Gentle fallback safety helper: shots are pre-baked smoothly via bakeCreditsShotCurves().
export function ensureCreditsCameraClearance(world, camPos, camLook) {
  if (!world || !camPos || !camLook) return
  if (isCameraPosClear(world, camPos[0], camPos[1], camPos[2], camLook[0], camLook[1], camLook[2])) return
  for (let lift = 0.5; lift <= 12.0; lift += 0.5) {
    if (isCameraPosClear(world, camPos[0], camPos[1] + lift, camPos[2], camLook[0], camLook[1], camLook[2])) {
      camPos[1] += lift
      return
    }
  }
}

function isNonFloorBlock(id) {
  if (!id || id <= 0) return true
  if (Registry.fluidFlags?.[id] === 1) return true
  const def = Registry.blocksByNum?.[id]
  if (!def || def.solid === false) return true
  if (def.foliage) return true
  const name = def.id || ''
  if (
    name.endsWith('_leaves') ||
    name.includes('lamp_post') ||
    name.includes('fence') ||
    name.includes('sign') ||
    name.includes('hydrant') ||
    name.includes('trash_can') ||
    name.includes('payphone') ||
    name.includes('mailbox') ||
    name.includes('barricade') ||
    name.includes('cone')
  ) {
    return true
  }
  return false
}

function isPassableBodyCell(world, bx, by, bz) {
  const id = world.getBlockInt ? world.getBlockInt(bx, by, bz) : world.getBlock(bx, by, bz)
  if (!id || id <= 0) return true
  if (Registry.fluidFlags?.[id] === 1) return false
  const def = Registry.blocksByNum?.[id]
  if (!def || def.solid === false) return true
  return false
}

// Resolve the exact feet Y coordinate flush atop the nearest solid walkable floor around refY.
// Avoids world.getSurfaceHeight() which scans from sky-down (snapping walkers onto roofs)
// and returns the air cell above the floor (which caused +1.0 block floating when +1.0 was added).
export function resolveWalkableGroundY(world, x, z, refY) {
  if (!world) return refY
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const baseY = Math.round(Number.isFinite(refY) ? refY : 21)
  const candidateOffsets = [0, -1, 1, -2, 2, -3, 3]
  for (let i = 0; i < candidateOffsets.length; i++) {
    const y = baseY + candidateOffsets[i]
    if (y < 2 || y > 120) continue
    const floorId = world.getBlockInt ? world.getBlockInt(ix, y - 1, iz) : world.getBlock(ix, y - 1, iz)
    if (isNonFloorBlock(floorId)) continue
    if (!isPassableBodyCell(world, ix, y, iz)) continue
    if (!isPassableBodyCell(world, ix, y + 1, iz)) continue
    return y
  }
  return null
}

function isClearWalkerFootprint(world, x, y, z, radius = 0.34, isDeer = false) {
  const fy0 = Math.floor(y + 0.08)
  const fy1 = Math.floor(y + (isDeer ? 1.15 : 1.55))
  const offsets = [
    [0, 0],
    [radius, radius],
    [radius, -radius],
    [-radius, radius],
    [-radius, -radius],
  ]
  for (let i = 0; i < offsets.length; i++) {
    const bx = Math.floor(x + offsets[i][0])
    const bz = Math.floor(z + offsets[i][1])
    for (let by = fy0; by <= fy1; by++) {
      if (!isPassableBodyCell(world, bx, by, bz)) return false
    }
  }
  return true
}

export function findClearWalkerSpawn(world, x, z, refY, isDeer = false) {
  const g0 = resolveWalkableGroundY(world, x, z, refY)
  if (g0 !== null && isClearWalkerFootprint(world, x, g0, z, isDeer ? 0.38 : 0.32, isDeer)) {
    return [x, g0, z]
  }
  for (let r = 1; r <= 6; r++) {
    for (let a = 0; a < 12; a++) {
      const ang = (a / 12) * Math.PI * 2
      const tx = Math.floor(x + Math.cos(ang) * r) + 0.5
      const tz = Math.floor(z + Math.sin(ang) * r) + 0.5
      const gy = resolveWalkableGroundY(world, tx, tz, refY)
      if (gy !== null && isClearWalkerFootprint(world, tx, gy, tz, isDeer ? 0.38 : 0.32, isDeer)) {
        return [tx, gy, tz]
      }
    }
  }
  return [x, refY, z]
}

// Gentle roaming routes for diorama townspeople (verified prologue roleTextures + numeric variants)
// and woodland deer (numeric variant 0 = buck, 1 = doe).
export function createCreditsWalkers(layout) {
  const g = (layout?.groundY ?? 20) + 1.0
  const npcPaths = [
    // West Main St clear sidewalk (block x=-5 -> center -4.5, clear z=12..42)
    { role: 'townsperson_a', variant: 0, speed: 1.48, waypoints: [[-4.5, g, 36.5], [-4.5, g, 29.5], [-4.5, g, 16.5], [-4.5, g, 29.5]] },
    // East Main St clear sidewalk (block x=5 -> center 5.5, avoids lamp posts at z=12 and z=-4)
    { role: 'townsperson_b', variant: 2, speed: 1.42, waypoints: [[5.5, g, 36.5], [5.5, g, 29.5], [5.5, g, 15.5], [5.5, g, 29.5]] },
    // North cross sidewalk (block z=-7 -> center -6.5, completely clear x=-28..28)
    { role: 'townsperson_c', variant: 1, speed: 1.95, waypoints: [[-18.5, g, -6.5], [-5.5, g, -6.5], [5.5, g, -6.5], [16.5, g, -6.5], [5.5, g, -6.5], [-5.5, g, -6.5]] },
    // Diner clear interior floor (avoids counter at x=15..16)
    { role: 'diner_clerk', variant: 0, speed: 1.22, waypoints: [[10.5, g, 2.5], [10.5, g, -2.5], [13.5, g, -2.5], [13.5, g, 2.5]] },
    // Video Store clear outdoor front sidewalk (block z=20 -> center 20.5)
    { role: 'video_clerk', variant: 2, speed: 1.30, waypoints: [[-16.5, g, 20.5], [-5.5, g, 20.5], [-10.5, g, 20.5]] },
    // Gas Station clear outdoor pump apron (stays cleanly outside wall at z=4)
    { role: 'gas_attendant', variant: 1, speed: 1.38, waypoints: [[30.5, g, 2.5], [37.5, g, 2.5], [37.5, g, 0.5], [30.5, g, 0.5]] },
    // Post Office clear interior floor (stays cleanly inside wall at x=-8)
    { role: 'postal_clerk', variant: 3, speed: 1.24, waypoints: [[-15.5, g, -2.5], [-10.5, g, -2.5], [-10.5, g, 3.5], [-15.5, g, 3.5]] },
    // Velum Lab clear front plaza (stays cleanly outside lobby wall at z=-23)
    { role: 'lab_lobby', variant: 3, speed: 1.32, waypoints: [[-1.5, g, -21.5], [2.5, g, -21.5], [2.5, g, -17.5], [-1.5, g, -17.5]] },
  ]
  const deerPaths = [
    { variant: 0, speed: 1.85, waypoints: [[50.5, g, 12.5], [53.5, g, 2.5], [49.5, g, -8.5], [46.5, g, 2.5]] },
    { variant: 1, speed: 1.68, waypoints: [[54.5, g, 8.5], [51.5, g, -4.5], [56.5, g, -14.5], [58.5, g, 0.5]] },
    { variant: 0, speed: 1.95, waypoints: [[48.5, g, -10.5], [53.5, g, -18.5], [47.5, g, -22.5], [45.5, g, -14.5]] },
    { variant: 1, speed: 1.65, waypoints: [[56.5, g, 2.5], [60.5, g, -8.5], [55.5, g, -18.5], [52.5, g, -6.5]] },
    { variant: 1, speed: 1.75, waypoints: [[-54.5, g, 14.5], [-58.5, g, 4.5], [-53.5, g, -4.5], [-51.5, g, 6.5]] },
    { variant: 0, speed: 1.92, waypoints: [[-58.5, g, -8.5], [-54.5, g, -18.5], [-60.5, g, -24.5], [-62.5, g, -12.5]] },
  ]
  return { npcPaths, deerPaths }
}

function lerpAngleRad(cur, target, alpha) {
  let diff = target - cur
  while (diff > Math.PI) diff -= Math.PI * 2
  while (diff < -Math.PI) diff += Math.PI * 2
  return cur + diff * Math.min(1, Math.max(0, alpha))
}

function setWalkerIdle(mob, w, safeDt) {
  mob.groundSpeed = 0
  mob.velocity[0] = 0
  mob.velocity[2] = 0
  if (mob.animCtrl) {
    updateAnimationController(mob.animCtrl, 'idle', safeDt, 0, w.speed)
  }
  if (mob.molangCtx) {
    mob.molangCtx.animTime = mob.animCtrl?.stateTime ?? mob.animTime ?? 0
    mob.molangCtx.groundSpeed = 0
    mob.molangCtx.movementSpeed = 0
    mob.molangCtx.isMoving = 0
    mob.molangCtx.isOnGround = 1
  }
}

const STEER_ANGLES = [0, 0.55, -0.55, 1.05, -1.05, 1.45, -1.45]

export function stepCreditsWalkers(diorama, dt) {
  if (!diorama?.walkers || !diorama?.mobs || !diorama?.world) return
  const world = diorama.world
  const safeDt = Math.min(0.08, Math.max(0, dt || 0.016))
  for (let i = 0; i < diorama.walkers.length; i++) {
    const w = diorama.walkers[i]
    const mob = w.mob
    if (!mob || mob.isDying) continue
    const pts = w.waypoints
    const tgt = pts[w.wpIdx % pts.length]
    const dx = tgt[0] - mob.position[0]
    const dz = tgt[2] - mob.position[2]
    const dist = Math.hypot(dx, dz)

    if (dist < 0.65) {
      w.stuckTimer = 0
      w.pauseTimer = (w.pauseTimer || 0) - safeDt
      setWalkerIdle(mob, w, safeDt)
      if (w.pauseTimer <= 0) {
        w.wpIdx = (w.wpIdx + 1) % pts.length
        w.pauseTimer = w.isDeer ? (1.2 + Math.random() * 2.2) : (0.5 + Math.random() * 1.4)
      }
      continue
    }

    const baseAng = Math.atan2(dz, dx)
    const step = Math.min(dist, w.speed * safeDt)
    const bodyRadius = w.isDeer ? 0.36 : 0.30
    let moved = false
    let chosenNx = Math.cos(baseAng)
    let chosenNz = Math.sin(baseAng)
    let chosenX = mob.position[0]
    let chosenZ = mob.position[2]
    let chosenGroundY = mob.position[1]

    for (let sIdx = 0; sIdx < STEER_ANGLES.length; sIdx++) {
      const ang = baseAng + STEER_ANGLES[sIdx]
      const nx = Math.cos(ang)
      const nz = Math.sin(ang)
      const candX = mob.position[0] + nx * step
      const candZ = mob.position[2] + nz * step
      const gY = resolveWalkableGroundY(world, candX, candZ, mob.position[1])
      if (gY === null) continue
      if (Math.abs(gY - mob.position[1]) > 1.25) continue
      if (!isClearWalkerFootprint(world, candX, gY, candZ, bodyRadius, w.isDeer)) continue
      moved = true
      chosenNx = nx
      chosenNz = nz
      chosenX = candX
      chosenZ = candZ
      chosenGroundY = gY
      break
    }

    if (!moved) {
      w.stuckTimer = (w.stuckTimer || 0) + safeDt
      setWalkerIdle(mob, w, safeDt)
      if (w.stuckTimer >= 0.85) {
        w.stuckTimer = 0
        w.wpIdx = (w.wpIdx + 1) % pts.length
        w.pauseTimer = 0.25
      }
      continue
    }

    w.stuckTimer = 0
    mob.position[0] = chosenX
    mob.position[2] = chosenZ
    mob.position[1] = mob.position[1] + (chosenGroundY - mob.position[1]) * Math.min(1, safeDt * 12.0)
    mob.renderY = mob.position[1]
    mob.velocity[0] = chosenNx * w.speed
    mob.velocity[2] = chosenNz * w.speed
    mob.groundSpeed = w.speed
    mob.onGround = true
    // Renderer applies rotateY(mob.yaw + Math.PI) where local forward is -Z -> world forward is (+sin(yaw), 0, +cos(yaw))
    const targetYaw = Math.atan2(chosenNx, chosenNz)
    const curYaw = Number.isFinite(mob.yaw) ? mob.yaw : targetYaw
    const curHeadYaw = Number.isFinite(mob.headYaw) ? mob.headYaw : curYaw
    mob.yaw = lerpAngleRad(curYaw, targetYaw, safeDt * (w.isDeer ? 6.5 : 8.5))
    mob.headYaw = lerpAngleRad(curHeadYaw, targetYaw, safeDt * 11.0)
    mob.animTime = (mob.animTime || 0) + safeDt
    if (mob.animCtrl) {
      updateAnimationController(mob.animCtrl, 'walk', safeDt, w.speed, w.speed)
    }
    if (mob.molangCtx) {
      mob.molangCtx.animTime = mob.animCtrl?.stateTime ?? mob.animTime
      mob.molangCtx.groundSpeed = w.speed
      mob.molangCtx.movementSpeed = w.speed
      mob.molangCtx.isMoving = 1
      mob.molangCtx.isOnGround = 1
    }
  }
}
