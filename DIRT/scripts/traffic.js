/**
 * Shared smart traffic pathing, voxel collision sweep, reverse recovery,
 * Substructure B1 parking garage ghost-car AI, and player knockdown state.
 */

export function buildFilletedPolyline(waypoints, radius = 4.6, arcSteps = 9) {
  if (!waypoints || waypoints.length < 2) return { pts: [], cumLen: [0], total: 0 }
  const pts = [waypoints[0]]
  for (let i = 1; i < waypoints.length - 1; i++) {
    const pPrev = waypoints[i - 1]
    const pCur = waypoints[i]
    const pNext = waypoints[i + 1]
    const dx1 = pCur[0] - pPrev[0]
    const dz1 = pCur[1] - pPrev[1]
    const dx2 = pNext[0] - pCur[0]
    const dz2 = pNext[1] - pCur[1]
    const l1 = Math.hypot(dx1, dz1) || 1
    const l2 = Math.hypot(dx2, dz2) || 1
    const r = Math.min(radius, l1 * 0.45, l2 * 0.45)
    const ax = pCur[0] - (dx1 / l1) * r
    const az = pCur[1] - (dz1 / l1) * r
    const bx = pCur[0] + (dx2 / l2) * r
    const bz = pCur[1] + (dz2 / l2) * r
    for (let s = 0; s <= arcSteps; s++) {
      const t = s / arcSteps
      const omt = 1 - t
      pts.push([
        omt * omt * ax + 2 * omt * t * pCur[0] + t * t * bx,
        omt * omt * az + 2 * omt * t * pCur[1] + t * t * bz,
      ])
    }
  }
  pts.push(waypoints[waypoints.length - 1])
  const cumLen = [0]
  let total = 0
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    cumLen.push(total)
  }
  return { pts, cumLen, total }
}

export function sampleTrafficPath(path, dist) {
  const { pts, cumLen, total } = path
  if (!pts || pts.length < 2) {
    return { x: 0, z: 0, yaw: 0, fx: 0, fz: 1 }
  }
  const d = Math.max(0, Math.min(total, dist))
  let lo = 0
  let hi = cumLen.length - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (cumLen[mid] <= d) lo = mid
    else hi = mid
  }
  const segLen = Math.max(1e-4, cumLen[hi] - cumLen[lo])
  const t = (d - cumLen[lo]) / segLen
  const p0 = pts[lo]
  const p1 = pts[hi]
  const dx = p1[0] - p0[0]
  const dz = p1[1] - p0[1]
  return {
    x: p0[0] + dx * t,
    z: p0[1] + dz * t,
    yaw: Math.atan2(dx, dz),
    fx: dx / segLen,
    fz: dz / segLen,
  }
}

export function trafficCarBoxesOverlap(ax, az, afx, afz, bx, bz, bfx, bfz, halfW, halfL) {
  const dx = bx - ax
  const dz = bz - az
  const arx = afz
  const arz = -afx
  const brx = bfz
  const brz = -bfx
  const cFF = Math.abs(afx * bfx + afz * bfz)
  const cFR = Math.abs(afx * brx + afz * brz)
  const cRF = Math.abs(arx * bfx + arz * bfz)
  const cRR = Math.abs(arx * brx + arz * brz)
  if (Math.abs(dx * afx + dz * afz) > halfL + halfL * cFF + halfW * cFR) return false
  if (Math.abs(dx * arx + dz * arz) > halfW + halfL * cRF + halfW * cRR) return false
  if (Math.abs(dx * bfx + dz * bfz) > halfL + halfL * cFF + halfW * cRF) return false
  if (Math.abs(dx * brx + dz * brz) > halfW + halfL * cFR + halfW * cRR) return false
  return true
}

/**
 * Checks whether any solid world collision box (walls, pillars, bollards, barricades,
 * parked vehicles, player-built blocks) blocks the car along `dirSign` (+1 forward, -1 reverse).
 */
export function isTrafficObstacleAhead(world, car, dirSign = 1, probeDist = 2.9, halfW = 0.96, halfL = 2.25) {
  if (!world || typeof world.getCollisionBoxesInt !== 'function') return false
  const fx = car.fx
  const fz = car.fz
  const rx = fz
  const rz = -fx
  const minY = car.y + 0.25
  const maxY = car.y + 1.68
  const iyMin = Math.floor(minY)
  const iyMax = Math.floor(maxY)

  // Sample front (or rear) bumper region plus forward sweep distance
  const startOff = dirSign > 0 ? halfL - 0.15 : -(halfL - 0.15)
  const endOff = dirSign > 0 ? halfL + probeDist : -(halfL + probeDist)
  const steps = Math.max(2, Math.ceil(probeDist / 0.85))
  const latSamples = [-halfW * 0.78, 0, halfW * 0.78]

  for (let s = 0; s <= steps; s++) {
    const t = s / steps
    const along = startOff + (endOff - startOff) * t
    const cx = car.x + fx * along
    const cz = car.z + fz * along
    for (let li = 0; li < latSamples.length; li++) {
      const lat = latSamples[li]
      const sx = cx + rx * lat
      const sz = cz + rz * lat
      const bx = Math.floor(sx)
      const bz = Math.floor(sz)
      for (let by = iyMin; by <= iyMax; by++) {
        const boxes = world.getCollisionBoxesInt(bx, by, bz)
        if (!boxes || boxes.length === 0) continue
        for (let bi = 0; bi < boxes.length; bi++) {
          const b = boxes[bi]
          const wx0 = bx + b[0]
          const wy0 = by + b[1]
          const wz0 = bz + b[2]
          const wx1 = bx + b[3]
          const wy1 = by + b[4]
          const wz1 = bz + b[5]
          if (wy1 <= minY || wy0 >= maxY) continue
          if (sx >= wx0 - 0.08 && sx <= wx1 + 0.08 && sz >= wz0 - 0.08 && sz <= wz1 + 0.08) {
            return true
          }
        }
      }
    }
  }
  return false
}

/**
 * Curve-aware obstacle sweep following the car's actual polyline path ahead/behind
 * so turning cars do not falsely trigger on pillars/curbs outside their turn arc.
 */
export function isTrafficObstacleAlongPath(world, car, dirSign = 1, probeDist = 2.6, halfW = 0.84, halfL = 2.15) {
  if (!world || typeof world.getCollisionBoxesInt !== 'function') return false
  const path = car.path || car.route?.path
  if (!path || !path.pts || path.pts.length < 2) {
    return isTrafficObstacleAhead(world, car, dirSign, probeDist, halfW, halfL)
  }
  const minY = car.y + 0.25
  const maxY = car.y + 1.68
  const iyMin = Math.floor(minY)
  const iyMax = Math.floor(maxY)
  const latSamples = [-halfW * 0.78, 0, halfW * 0.78]
  const samples = [halfL + 0.35, halfL + probeDist * 0.52, halfL + probeDist]

  for (let si = 0; si < samples.length; si++) {
    const targetD = car.dist + dirSign * samples[si]
    if (targetD < 0 || targetD > path.total) continue
    const sp = sampleTrafficPath(path, targetD)
    const rx = sp.fz
    const rz = -sp.fx
    for (let li = 0; li < latSamples.length; li++) {
      const sx = sp.x + rx * latSamples[li]
      const sz = sp.z + rz * latSamples[li]
      const bx = Math.floor(sx)
      const bz = Math.floor(sz)
      for (let by = iyMin; by <= iyMax; by++) {
        const boxes = world.getCollisionBoxesInt(bx, by, bz)
        if (!boxes || boxes.length === 0) continue
        for (let bi = 0; bi < boxes.length; bi++) {
          const b = boxes[bi]
          const wy0 = by + b[1]
          const wy1 = by + b[4]
          if (wy1 <= minY || wy0 >= maxY) continue
          if (sx >= bx + b[0] - 0.05 && sx <= bx + b[3] + 0.05 && sz >= bz + b[2] - 0.05 && sz <= bz + b[5] + 0.05) {
            return true
          }
        }
      }
    }
  }
  return false
}

// Substructure B1 Garage road-graph constants (matches substructure_world.js 24x24 cells)
const GARAGE_CELL = 24
const GARAGE_FLOOR_TOP_Y = 9.0
const GARAGE_MAX_CARS = 3

// Direction indices: 0 = +Z (South), 1 = -X (West), 2 = -Z (North), 3 = +X (East)
const DIR_DX = [0, -1, 0, 1]
const DIR_DZ = [1, 0, -1, 0]

function getGarageLaneCoord(dir) {
  // Right-hand driving on the symmetric 6-wide roads (rlx/rlz 9..14, centerline 11..12)
  if (dir === 0) return { axis: 'z', fixed: 10.0, enter: 0, exit: 24 }   // Southbound: West lane
  if (dir === 2) return { axis: 'z', fixed: 14.0, enter: 24, exit: 0 }   // Northbound: East lane
  if (dir === 3) return { axis: 'x', fixed: 14.0, enter: 0, exit: 24 }   // Eastbound:  South lane
  return { axis: 'x', fixed: 10.0, enter: 24, exit: 0 }                  // Westbound:  North lane
}

function getGarageEntryPoint(hx, hz, dir) {
  const ox = hx * GARAGE_CELL - 12
  const oz = hz * GARAGE_CELL - 12
  const l = getGarageLaneCoord(dir)
  return l.axis === 'z' ? [ox + l.fixed, oz + l.enter] : [ox + l.enter, oz + l.fixed]
}

function getGarageExitPoint(hx, hz, dir) {
  const ox = hx * GARAGE_CELL - 12
  const oz = hz * GARAGE_CELL - 12
  const l = getGarageLaneCoord(dir)
  return l.axis === 'z' ? [ox + l.fixed, oz + l.exit] : [ox + l.exit, oz + l.fixed]
}

function isValidGarageCell(world, hx, hz) {
  if (hx === 0 && hz === 0) return false
  if (typeof world?.isSubstructureMacroCell === 'function' && world.isSubstructureMacroCell(hx, hz)) {
    return false
  }
  return true
}

function isGarageEdgeOpen(world, hx, hz, outDir) {
  const nhx = hx + DIR_DX[outDir]
  const nhz = hz + DIR_DZ[outDir]
  if (!isValidGarageCell(world, nhx, nhz)) return false
  // Ensure the next cell's entry edge isn't blocked by a player wall or unloaded bulkhead
  const [ex, ez] = getGarageExitPoint(hx, hz, outDir)
  const bx = Math.floor(ex + DIR_DX[outDir] * 1.5)
  const bz = Math.floor(ez + DIR_DZ[outDir] * 1.5)
  if (typeof world?.getCollisionBoxesInt === 'function') {
    const boxes = world.getCollisionBoxesInt(bx, Math.floor(GARAGE_FLOOR_TOP_Y + 0.5), bz)
    if (boxes && boxes.length > 0) return false
  }
  return true
}

function buildGarageSegmentPath(hx, hz, inDir, outDir) {
  const ox = hx * GARAGE_CELL - 12
  const oz = hz * GARAGE_CELL - 12
  const pStart = getGarageEntryPoint(hx, hz, inDir)
  const pEnd = getGarageExitPoint(hx, hz, outDir)

  if (inDir === outDir) {
    return buildFilletedPolyline([pStart, pEnd], 0)
  }

  const lIn = getGarageLaneCoord(inDir)
  const lOut = getGarageLaneCoord(outDir)

  // U-turn inside the open asphalt intersection (9..15)
  if (((inDir + 2) & 3) === outDir) {
    const mid1 = lIn.axis === 'z'
      ? [ox + lIn.fixed, oz + (inDir === 0 ? 13.0 : 11.0)]
      : [ox + (inDir === 3 ? 13.0 : 11.0), oz + lIn.fixed]
    const mid2 = lOut.axis === 'z'
      ? [ox + lOut.fixed, oz + (inDir === 0 ? 13.0 : 11.0)]
      : [ox + (inDir === 3 ? 13.0 : 11.0), oz + lOut.fixed]
    return buildFilletedPolyline([pStart, mid1, mid2, pEnd], 1.6, 8)
  }

  // Smooth 90° intersection turn staying inside [9..15]
  const corner = lIn.axis === 'z'
    ? [ox + lIn.fixed, oz + lOut.fixed]
    : [ox + lOut.fixed, oz + lIn.fixed]
  const isRightTurn = ((inDir + 1) & 3) === outDir
  return buildFilletedPolyline([pStart, corner, pEnd], isRightTurn ? 2.5 : 3.2, 8)
}

function clampCoord(v, min, max) {
  return v < min ? min : (v > max ? max : v)
}

/**
 * Builds a zero-teleport reroute path starting EXACTLY at the car's current position
 * and tangent, staying strictly inside the 6-wide asphalt road corridors (9..15)
 * as it curves cleanly into the requested exit lane of cell (hx, hz).
 */
function buildSmoothReroutePath(car, hx, hz, outDir) {
  const ox = hx * GARAGE_CELL - 12
  const oz = hz * GARAGE_CELL - 12
  const pEnd = getGarageExitPoint(hx, hz, outDir)
  const lOut = getGarageLaneCoord(outDir)
  const start = [car.x, car.z]
  const distToEnd = Math.hypot(pEnd[0] - car.x, pEnd[1] - car.z)
  if (distToEnd < 1.5) return buildFilletedPolyline([start, pEnd], 0)

  const lead = Math.min(0.85, distToEnd * 0.25)
  const fwdX = Number.isFinite(car.fx) ? car.fx : 0
  const fwdZ = Number.isFinite(car.fz) ? car.fz : 1

  if (lOut.axis === 'z') {
    const targetX = ox + lOut.fixed
    if (Math.abs(car.x - targetX) < 0.35) {
      return buildFilletedPolyline([start, pEnd], 0)
    }
    const inNsCorridor = car.x >= ox + 9.2 && car.x <= ox + 14.8
    if (inNsCorridor) {
      // Shift cleanly across the N/S asphalt width (10..14) toward the target lane
      const pLead = [car.x + fwdX * lead, clampCoord(car.z + fwdZ * lead, oz + 1.2, oz + 22.8)]
      const dirZ = DIR_DZ[outDir]
      const pivotZ = clampCoord(pLead[1] + dirZ * Math.min(3.6, Math.abs(pEnd[1] - pLead[1]) * 0.45), oz + 1.5, oz + 22.5)
      const pAlign = [targetX, pivotZ]
      return buildFilletedPolyline([start, pLead, pAlign, pEnd], 1.8, 8)
    }
    // Car is in the E/W road: stay inside [oz+9.8..14.2] until reaching the intersection lane
    const safeZ = clampCoord(car.z, oz + 9.8, oz + 14.2)
    const pLead = [car.x + fwdX * lead, safeZ]
    const pCorner = [targetX, safeZ]
    return buildFilletedPolyline([start, pLead, pCorner, pEnd], 2.0, 8)
  } else {
    const targetZ = oz + lOut.fixed
    if (Math.abs(car.z - targetZ) < 0.35) {
      return buildFilletedPolyline([start, pEnd], 0)
    }
    const inEwCorridor = car.z >= oz + 9.2 && car.z <= oz + 14.8
    if (inEwCorridor) {
      const pLead = [clampCoord(car.x + fwdX * lead, ox + 1.2, ox + 22.8), car.z + fwdZ * lead]
      const dirX = DIR_DX[outDir]
      const pivotX = clampCoord(pLead[0] + dirX * Math.min(3.6, Math.abs(pEnd[0] - pLead[0]) * 0.45), ox + 1.5, ox + 22.5)
      const pAlign = [pivotX, targetZ]
      return buildFilletedPolyline([start, pLead, pAlign, pEnd], 1.8, 8)
    }
    // Car is in the N/S road: stay inside [ox+9.8..14.2] until reaching the intersection lane
    const safeX = clampCoord(car.x, ox + 9.8, ox + 14.2)
    const pLead = [safeX, car.z + fwdZ * lead]
    const pCorner = [safeX, targetZ]
    return buildFilletedPolyline([start, pLead, pCorner, pEnd], 2.0, 8)
  }
}

function chooseGarageOutDir(world, hx, hz, inDir, excludeDirs = null) {
  const candidates = []
  const dirs = [
    { dir: inDir, weight: 2.2 },                 // straight
    { dir: (inDir + 1) & 3, weight: 1.4 },       // right
    { dir: (inDir + 3) & 3, weight: 1.4 },       // left
  ]
  for (const c of dirs) {
    if (excludeDirs && excludeDirs.has(c.dir)) continue
    if (isGarageEdgeOpen(world, hx, hz, c.dir)) candidates.push(c)
  }
  if (candidates.length === 0) {
    const uTurn = (inDir + 2) & 3
    if (isGarageEdgeOpen(world, hx, hz, uTurn)) return uTurn
    return -1
  }
  const sum = candidates.reduce((s, c) => s + c.weight, 0)
  let r = Math.random() * sum
  for (const c of candidates) {
    r -= c.weight
    if (r <= 0) return c.dir
  }
  return candidates[0].dir
}

export function createGarageTrafficState() {
  return {
    cars: [],
    spawnTimer: 0.6,
    nextId: 1,
    playerHitCooldown: 0,
  }
}

export function clearGarageTraffic(state, audio = null) {
  if (!state) return
  state.cars.length = 0
  state.spawnTimer = 1.6
  state.playerHitCooldown = 0
  audio?.fadeOutPrologueTraffic?.(0.25)
}

function trySpawnGarageCar(state, world, px, pz, styleCount) {
  const pHx = Math.floor((px + 12) / GARAGE_CELL)
  const pHz = Math.floor((pz + 12) / GARAGE_CELL)

  for (let attempt = 0; attempt < 18; attempt++) {
    const dx = Math.floor(Math.random() * 7) - 3
    const dz = Math.floor(Math.random() * 7) - 3
    const hx = pHx + dx
    const hz = pHz + dz
    if (!isValidGarageCell(world, hx, hz)) continue

    const inDir = Math.floor(Math.random() * 4)
    const outDir = chooseGarageOutDir(world, hx, hz, inDir)
    if (outDir < 0) continue

    const path = buildGarageSegmentPath(hx, hz, inDir, outDir)
    const s = sampleTrafficPath(path, 0)
    const distToPlayer = Math.hypot(s.x - px, s.z - pz)
    if (distToPlayer < 20 || distToPlayer > 60) continue

    let tooClose = false
    for (let i = 0; i < state.cars.length; i++) {
      const o = state.cars[i]
      if (Math.hypot(o.x - s.x, o.z - s.z) < 18) {
        tooClose = true
        break
      }
    }
    if (tooClose) continue

    const probe = { x: s.x, y: GARAGE_FLOOR_TOP_Y, z: s.z, fx: s.fx, fz: s.fz }
    if (isTrafficObstacleAhead(world, probe, 1, 3.0)) continue

    const isUtilityTruck = Math.random() < 0.25
    const baseSpeed = 6.8 + Math.random() * 2.8
    state.cars.push({
      id: state.nextId++,
      hx,
      hz,
      inDir,
      outDir,
      path,
      dist: 0,
      baseSpeed,
      speed: baseSpeed * 0.65,
      prevSpeed: baseSpeed * 0.65,
      isUtilityTruck,
      driverless: true,
      colorIdx: isUtilityTruck ? 6 : Math.floor(Math.random() * 16),
      styleIdx: isUtilityTruck ? 3 : Math.floor(Math.random() * Math.max(1, styleCount)),
      x: s.x,
      y: GARAGE_FLOOR_TOP_Y,
      z: s.z,
      yaw: s.yaw,
      prevYaw: s.yaw,
      fx: s.fx,
      fz: s.fz,
      wheelAngle: Math.random() * Math.PI * 2,
      roadPhase: Math.random() * Math.PI * 2,
      seed: Math.random() * 100,
      bodyBounce: 0,
      bodyPitch: 0,
      bodyRoll: 0,
      reverseTimer: 0,
      reverseCooldown: 0,
      shiftPauseTimer: 0,
      stuckTimer: 0,
      yieldTimer: 0,
      hornCooldown: 0,
      failedDirs: new Set(),
      boxWaitTimer: 0,
    })
    return true
  }
  return false
}

export function createPlayerKnockdownState(impactX, impactZ, sideSign = 1) {
  return {
    active: true,
    elapsed: 0,
    tumbleDuration: 0.92,
    recoverDuration: 0.62,
    rollSign: sideSign >= 0 ? 1 : -1,
    rollPeak: 0.72 + Math.random() * 0.16,
    pitchKick: -14 - Math.random() * 10,
    impactX,
    impactZ,
    shakeTimer: 0.42,
  }
}

export function stepPlayerKnockdown(state, dt) {
  if (!state || !state.active) {
    return { active: false, lockMove: false, eyeDrop: 0, roll: 0, pitchOffset: 0, shakeMag: 0 }
  }
  state.elapsed += Math.max(0, dt || 0)
  if (state.shakeTimer > 0) state.shakeTimer = Math.max(0, state.shakeTimer - dt)
  const total = state.tumbleDuration + state.recoverDuration
  if (state.elapsed >= total) {
    state.active = false
    return { active: false, lockMove: false, eyeDrop: 0, roll: 0, pitchOffset: 0, shakeMag: 0 }
  }

  let env = 0
  let lockMove = false
  if (state.elapsed < state.tumbleDuration) {
    lockMove = true
    const u = state.elapsed / state.tumbleDuration
    // Fast slam down with subtle asphalt bounce at ~0.35
    const slam = Math.min(1, u / 0.28)
    const easedSlam = 1 - Math.pow(1 - slam, 3)
    const bounce = u > 0.28 && u < 0.62 ? Math.sin(((u - 0.28) / 0.34) * Math.PI) * -0.14 : 0
    env = Math.max(0, Math.min(1.06, easedSlam + bounce))
  } else {
    const r = Math.min(1, (state.elapsed - state.tumbleDuration) / state.recoverDuration)
    const smooth = r * r * (3 - 2 * r)
    env = 1 - smooth
  }

  return {
    active: true,
    lockMove,
    eyeDrop: env * 1.12,
    roll: state.rollSign * state.rollPeak * env,
    pitchOffset: state.pitchKick * env,
    shakeMag: state.shakeTimer > 0 ? (state.shakeTimer / 0.42) * 0.065 : 0,
  }
}

export function updateGarageTraffic(state, dt, {
  world,
  player,
  audio,
  styleCount = 4,
  wheelRadii = null,
  onPlayerHit = null,
} = {}) {
  if (!state || !world || world.dimension !== 'substructure') {
    if (state?.cars?.length > 0) clearGarageTraffic(state, audio)
    return
  }

  const safeDt = Math.min(0.08, Math.max(0, dt || 0.016))
  if (state.playerHitCooldown > 0) {
    state.playerHitCooldown = Math.max(0, state.playerHitCooldown - safeDt)
  }

  const px = player ? player.position[0] : 0
  const py = player ? player.position[1] : 0
  const pz = player ? player.position[2] : 0

  // Keep ambient ghost cars circulating around the B1 deck (including audible while descending stairwell)
  const nearGarageLevel = py <= 22
  if (nearGarageLevel) {
    state.spawnTimer -= safeDt
    if (state.spawnTimer <= 0 && state.cars.length < GARAGE_MAX_CARS) {
      trySpawnGarageCar(state, world, px, pz, styleCount)
      state.spawnTimer = 2.6 + Math.random() * 2.8
    }
  } else if (state.cars.length > 0) {
    clearGarageTraffic(state, audio)
    return
  }

  const nCars = state.cars.length
  let nearestCar = null
  let nearestDist = Infinity

  for (let i = nCars - 1; i >= 0; i--) {
    const car = state.cars[i]
    const distFromPlayer = Math.hypot(car.x - px, car.z - pz)
    if (distFromPlayer > 88) {
      state.cars.splice(i, 1)
      continue
    }

    if (car.reverseCooldown > 0) car.reverseCooldown = Math.max(0, car.reverseCooldown - safeDt)
    if (car.hornCooldown > 0) car.hornCooldown = Math.max(0, car.hornCooldown - safeDt)

    // Check vehicle-to-vehicle ahead spacing
    let blockedByCar = false
    let targetSpeed = car.baseSpeed
    for (let j = 0; j < state.cars.length; j++) {
      if (i === j) continue
      const o = state.cars[j]
      const odx = o.x - car.x
      const odz = o.z - car.z
      const d = Math.hypot(odx, odz)
      if (d > 14) continue
      const ahead = odx * car.fx + odz * car.fz
      const lat = Math.abs(odx * car.fz - odz * car.fx)
      if (ahead > 0 && ahead < 10.5 && lat < 2.2) {
        if (ahead < 5.6) {
          targetSpeed = 0
          blockedByCar = true
        } else {
          targetSpeed = Math.min(targetSpeed, Math.max(0, o.speed) * ((ahead - 5.6) / 4.9))
        }
      } else if (trafficCarBoxesOverlap(car.x + car.fx * 1.4, car.z + car.fz * 1.4, car.fx, car.fz, o.x, o.z, o.fx, o.fz, 1.15, 2.45)) {
        if (car.id < o.id) {
          targetSpeed = 0
          blockedByCar = true
        }
      }
    }

    // Curve-aware voxel collision sweep (avoids false hits on intersection corner pillars!)
    const blockedAhead = isTrafficObstacleAlongPath(world, car, 1, 2.6, 0.84, 2.15)
    const blockedBehind = isTrafficObstacleAlongPath(world, car, -1, 2.2, 0.84, 2.15)

    if (car.shiftPauseTimer > 0) {
      // Smooth gear-shift pause holding zero speed before reversing or driving forward
      car.shiftPauseTimer = Math.max(0, car.shiftPauseTimer - safeDt)
      targetSpeed = 0
      if (car.shiftPauseTimer === 0 && car.pendingReroute) {
        car.pendingReroute = false
        car.failedDirs.add(car.outDir)
        const altOut = chooseGarageOutDir(world, car.hx, car.hz, car.inDir, car.failedDirs)
        if (altOut >= 0 && altOut !== car.outDir) {
          car.outDir = altOut
          car.path = buildSmoothReroutePath(car, car.hx, car.hz, altOut)
          car.dist = 0
        }
      }
    } else if (car.reverseTimer > 0) {
      car.reverseTimer = Math.max(0, car.reverseTimer - safeDt)
      if (blockedBehind) {
        car.reverseTimer = 0
        car.shiftPauseTimer = 0.28
        car.pendingReroute = true
        car.reverseCooldown = 1.2
        targetSpeed = 0
        car.boxWaitTimer += safeDt
      } else {
        targetSpeed = -2.8
        car.boxWaitTimer = 0
      }
      if (car.reverseTimer === 0 && !blockedBehind) {
        car.reverseCooldown = 1.2
        car.shiftPauseTimer = 0.28
        car.pendingReroute = true
        targetSpeed = 0
      }
    } else if (blockedAhead) {
      targetSpeed = 0
      car.stuckTimer += safeDt
      if (!blockedBehind && car.reverseCooldown <= 0 && Math.abs(car.speed) < 0.85) {
        car.reverseTimer = 1.0 + Math.random() * 0.45
        car.shiftPauseTimer = 0.24
        car.stuckTimer = 0
      } else if (blockedBehind) {
        car.boxWaitTimer += safeDt
      }
    } else if (blockedByCar && Math.abs(car.speed) < 0.4) {
      car.stuckTimer += safeDt
      if (car.stuckTimer > 1.8 && !blockedBehind && car.reverseCooldown <= 0) {
        car.reverseTimer = 0.85
        car.shiftPauseTimer = 0.24
        car.stuckTimer = 0
      }
    } else {
      car.stuckTimer = Math.max(0, car.stuckTimer - safeDt * 0.5)
      car.boxWaitTimer = 0
    }

    // Relocate silently if permanently boxed in out of immediate sight
    if (car.boxWaitTimer > 4.0 && distFromPlayer > 32) {
      state.cars.splice(i, 1)
      continue
    }

    car.prevSpeed = car.speed
    car.prevYaw = car.yaw
    const accelRate = targetSpeed < 0 ? 3.8 : (targetSpeed === 0 ? 6.5 : 2.8)
    car.speed += (targetSpeed - car.speed) * Math.min(1, safeDt * accelRate)
    if (Math.abs(car.speed) < 0.04 && targetSpeed === 0) car.speed = 0

    car.dist += car.speed * safeDt
    if (car.dist <= 0) {
      car.dist = 0
      if (car.reverseTimer > 0) {
        car.reverseTimer = 0
        car.speed = 0
        car.reverseCooldown = 1.1
        car.shiftPauseTimer = 0.28
        car.pendingReroute = true
      }
    }

    if (car.dist >= car.path.total) {
      const nextHx = car.hx + DIR_DX[car.outDir]
      const nextHz = car.hz + DIR_DZ[car.outDir]
      if (!isValidGarageCell(world, nextHx, nextHz)) {
        state.cars.splice(i, 1)
        continue
      }
      const nextInDir = car.outDir
      const nextOutDir = chooseGarageOutDir(world, nextHx, nextHz, nextInDir)
      if (nextOutDir < 0) {
        car.dist = car.path.total
        car.speed = 0
        car.reverseTimer = 1.1
        car.shiftPauseTimer = 0.26
      } else {
        car.hx = nextHx
        car.hz = nextHz
        car.inDir = nextInDir
        car.outDir = nextOutDir
        car.failedDirs.clear()
        car.dist = car.dist - car.path.total
        car.path = buildGarageSegmentPath(nextHx, nextHz, nextInDir, nextOutDir)
      }
    }

    const s = sampleTrafficPath(car.path, car.dist)
    car.x = s.x
    car.z = s.z
    car.fx = s.fx
    car.fz = s.fz
    let dYaw = s.yaw - car.yaw
    while (dYaw > Math.PI) dYaw -= Math.PI * 2
    while (dYaw < -Math.PI) dYaw += Math.PI * 2
    car.yaw += dYaw * Math.min(1, safeDt * 12.0)

    const wheelR = (wheelRadii && wheelRadii[car.styleIdx || 0]) || 0.335
    car.wheelAngle = (car.wheelAngle + (car.speed / wheelR) * safeDt) % (Math.PI * 2)

    // Subtle suspension bounce, braking nose-dive & corner roll
    const speedNorm = Math.min(1, Math.abs(car.speed) / 9.0)
    car.roadPhase += (1.1 + Math.abs(car.speed) * 0.72) * safeDt
    const accel = safeDt > 0.0001 ? (car.speed - car.prevSpeed) / safeDt : 0
    let yawDelta = car.yaw - car.prevYaw
    while (yawDelta > Math.PI) yawDelta -= Math.PI * 2
    while (yawDelta < -Math.PI) yawDelta += Math.PI * 2
    const yawRate = safeDt > 0.0001 ? yawDelta / safeDt : 0

    const roadWave = Math.sin(car.roadPhase * 1.9 + car.seed) * 0.62 + Math.sin(car.roadPhase * 3.7 + car.seed * 1.3) * 0.38
    const idleVib = Math.sin(car.roadPhase * 9.5 + car.seed) * 0.0028 * (1 - speedNorm)
    const targetBounce = roadWave * 0.017 * speedNorm + idleVib
    const targetPitch = Math.max(-0.018, Math.min(0.026, -accel * 0.0046)) + Math.sin(car.roadPhase * 1.35 + car.seed) * 0.0045 * speedNorm
    const targetRoll = Math.max(-0.028, Math.min(0.028, yawRate * speedNorm * 0.032)) + Math.sin(car.roadPhase * 0.88 + car.seed * 1.7) * 0.0048 * speedNorm
    const suspRate = Math.min(1, safeDt * 10.0)
    car.bodyBounce += (targetBounce - car.bodyBounce) * suspRate
    car.bodyPitch += (targetPitch - car.bodyPitch) * suspRate
    car.bodyRoll += (targetRoll - car.bodyRoll) * suspRate

    // Aggressive player collision check — damage + launch + knockdown ragdoll!
    if (player && py < car.y + 1.85 && py + (player.height || 1.8) > car.y - 0.3) {
      const dx = px - car.x
      const dz = pz - car.z
      const cy = Math.cos(car.yaw)
      const sy = Math.sin(car.yaw)
      const localX = dx * cy - dz * sy
      const localZ = dx * sy + dz * cy
      const halfW = 1.18
      const halfL = 2.48
      if (Math.abs(localX) < halfW && Math.abs(localZ) < halfL) {
        const side = localX >= 0 ? 1 : -1
        const rightX = cy
        const rightZ = -sy
        const pushDist = (halfW + 0.28) - Math.abs(localX)
        player.position[0] += rightX * side * pushDist
        player.position[2] += rightZ * side * pushDist

        const absSpeed = Math.abs(car.speed)
        if (state.playerHitCooldown <= 0 && absSpeed >= 2.2) {
          state.playerHitCooldown = 2.2
          const damage = Math.max(6, Math.min(10, Math.round(absSpeed * 1.05)))
          const dirSign = car.speed >= 0 ? 1 : -1
          const kbVx = rightX * side * 5.8 + car.fx * dirSign * absSpeed * 0.65
          const kbVy = 5.2
          const kbVz = rightZ * side * 5.8 + car.fz * dirSign * absSpeed * 0.65
          if (typeof player.applyKnockback === 'function') {
            player.applyKnockback(kbVx, kbVy, kbVz)
          } else if (player.velocity) {
            player.velocity[0] = kbVx
            player.velocity[1] = kbVy
            player.velocity[2] = kbVz
          }
          if (car.hornCooldown <= 0 && audio) {
            car.hornCooldown = 4.0
            audio.play3D('car_horn', [car.x, car.y + 0.85, car.z], {
              volume: 0.55, pitchMin: 0.82, pitchMax: 0.96, maxDistance: 52, rolloff: 1.25,
            })
          }
          if (onPlayerHit) onPlayerHit({ car, damage, side })
        } else if (player.velocity) {
          player.velocity[0] = rightX * side * 3.8
          player.velocity[2] = rightZ * side * 3.8
        }
      }
    }

    const d = Math.hypot(car.x - px, car.y + 0.7 - py, car.z - pz)
    if (d < nearestDist) {
      nearestDist = d
      nearestCar = car
    }
  }

  // Distance-attenuated echoing engine hum inside the parking garage
  if (nearestCar && audio && nearestDist < 48) {
    const norm = Math.max(0, 1 - nearestDist / 48)
    const vol = norm * norm * 0.28
    const toCarX = (nearestCar.x - px) / Math.max(0.001, nearestDist)
    const toCarZ = (nearestCar.z - pz) / Math.max(0.001, nearestDist)
    const pan = audio.listenerRight
      ? Math.max(-0.92, Math.min(0.92, toCarX * audio.listenerRight[0] + toCarZ * audio.listenerRight[2]))
      : 0
    const relVel = -(nearestCar.fx * nearestCar.speed * toCarX + nearestCar.fz * nearestCar.speed * toCarZ)
    const pitch = Math.max(0.86, Math.min(1.10, 0.96 + relVel * 0.009))
    audio.updatePrologueTraffic?.(safeDt, vol, pan, pitch)
  } else {
    audio?.updatePrologueTraffic?.(safeDt, 0, 0, 1.0)
  }
}
