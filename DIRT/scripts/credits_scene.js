import { CLASSIC_CAR_STYLES } from './car_mesh.js'
import { sampleTrafficPath } from './traffic.js'
import {
  buildOakridgeCreditsShots,
  bakeCreditsShotCurves,
  sampleCreditsCamera,
  createCreditsWalkers,
  findClearWalkerSpawn,
  stepCreditsWalkers,
} from './credits_diorama.js'

export const CREDITS_DIORAMA_CHUNK_RADIUS = 6

const MIN_CAR_SPACING = 15.0
const MAX_TRAFFIC_CARS = 5
const SEED_CAR_DISTANCES = [32, 72, 112, 152]

export function buildCreditsSpiralChunks(radius = CREDITS_DIORAMA_CHUNK_RADIUS) {
  const coords = []
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) {
      coords.push([cx, cz, cx * cx + cz * cz])
    }
  }
  coords.sort((a, b) => a[2] - b[2])
  return coords
}

export function spawnCreditsTrafficCar(diorama, initialDist = 0, trafficCfg) {
  if (!diorama || !trafficCfg) return false
  const { routes, weightSum, trafficY } = trafficCfg
  let pick = Math.random() * weightSum
  let route = routes[0]
  for (const r of routes) {
    pick -= r.weight
    if (pick <= 0) {
      route = r
      break
    }
  }
  const dist = Math.max(0, Math.min(route.path.total - 20, initialDist))
  const s = sampleTrafficPath(route.path, dist)
  for (const other of diorama.traffic) {
    if (Math.hypot(other.x - s.x, other.z - s.z) < MIN_CAR_SPACING) return false
  }
  const baseSpeed = 7.4 + Math.random() * 2.6
  const isUtilityTruck = Math.random() < 0.28
  diorama.traffic.push({
    id: diorama.nextCarId++,
    route,
    dist,
    baseSpeed,
    speed: baseSpeed,
    prevSpeed: baseSpeed,
    isUtilityTruck,
    colorIdx: isUtilityTruck ? 6 : Math.floor(Math.random() * 16),
    styleIdx: isUtilityTruck ? 3 : Math.floor(Math.random() * CLASSIC_CAR_STYLES.length),
    x: s.x,
    y: trafficY,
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
    yielding: false,
    pedYielding: false,
  })
  return true
}

export function populateCreditsDioramaLife(diorama, trafficCfg) {
  if (!diorama || diorama.populated) return
  diorama.populated = true
  const layout = diorama.world.getPrologueLayout?.()
  diorama.groundY = layout?.groundY ?? 20
  const { npcPaths, deerPaths } = createCreditsWalkers(layout)
  diorama.walkers.length = 0

  for (const np of npcPaths) {
    const startRaw = np.waypoints[0]
    const nextWp = np.waypoints[1] || startRaw
    const spawnPos = findClearWalkerSpawn(diorama.world, startRaw[0], startRaw[2], startRaw[1], false)
    const mob = diorama.mobs.spawnMob('npc', spawnPos[0], spawnPos[1], spawnPos[2], null, {
      variant: np.variant,
      prologueRole: np.role,
      preventDespawn: true,
    })
    if (!mob) continue
    const initYaw = Math.atan2(nextWp[0] - spawnPos[0], nextWp[2] - spawnPos[2])
    mob.yaw = initYaw
    mob.headYaw = initYaw
    mob.onGround = true
    mob.renderY = spawnPos[1]
    diorama.walkers.push({
      mob,
      waypoints: np.waypoints,
      wpIdx: 1,
      speed: np.speed,
      pauseTimer: Math.random() * 1.2,
      stuckTimer: 0,
      isDeer: false,
    })
  }

  for (const dp of deerPaths) {
    const startRaw = dp.waypoints[0]
    const nextWp = dp.waypoints[1] || startRaw
    const spawnPos = findClearWalkerSpawn(diorama.world, startRaw[0], startRaw[2], startRaw[1], true)
    const mob = diorama.mobs.spawnMob('deer', spawnPos[0], spawnPos[1], spawnPos[2], null, {
      variant: dp.variant,
      preventDespawn: true,
    })
    if (!mob) continue
    const initYaw = Math.atan2(nextWp[0] - spawnPos[0], nextWp[2] - spawnPos[2])
    mob.yaw = initYaw
    mob.headYaw = initYaw
    mob.onGround = true
    mob.renderY = spawnPos[1]
    diorama.walkers.push({
      mob,
      waypoints: dp.waypoints,
      wpIdx: 1,
      speed: dp.speed,
      pauseTimer: Math.random() * 1.8,
      stuckTimer: 0,
      isDeer: true,
    })
  }

  for (const dist of SEED_CAR_DISTANCES) {
    spawnCreditsTrafficCar(diorama, dist, trafficCfg)
  }
}

export function createCreditsDioramaState(deps) {
  const { baseSeed, VoxelWorld, ItemEntityManager, MobManager, ParticleSystem, attachMobManagerHooks, gl, atlas } = deps
  const dWorld = new VoxelWorld(baseSeed, { dimension: 'prologue', isModded: false, workerPool: null })
  dWorld.prologueQuarantined = false
  const dEntities = new ItemEntityManager(gl, atlas)
  const dMobs = attachMobManagerHooks(new MobManager(gl, atlas))
  const dParticles = new ParticleSystem(gl, atlas)
  const layout = dWorld.getPrologueLayout?.()
  const gY = layout?.groundY ?? 20
  const shots = buildOakridgeCreditsShots(gY)
  const genQueue = buildCreditsSpiralChunks(CREDITS_DIORAMA_CHUNK_RADIUS)

  return {
    world: dWorld,
    entities: dEntities,
    mobs: dMobs,
    particles: dParticles,
    shots,
    walkers: [],
    traffic: [],
    nextCarId: 1,
    trafficSpawnTimer: 1.5,
    elapsed: 0,
    shotFade: 1.0,
    camPos: [...shots[0].startPos],
    camLook: [...shots[0].startLook],
    groundY: gY,
    populated: false,
    shotsBaked: false,
    preload: {
      active: true,
      genQueue,
      genIdx: 0,
      meshQueue: [],
      meshIdx: 0,
      nextOpAt: 0,
    },
  }
}

export function stepCreditsDioramaPreloadState(diorama, eyelidClose = 0, collapseElapsed = 0, forceDrain = false, deps) {
  if (!diorama?.preload?.active || !diorama.world) return true
  const p = diorama.preload
  const now = performance.now()

  // Let the defeat hit and initial strobe play cleanly before background chunk work starts
  if (!forceDrain && collapseElapsed < 0.35 && eyelidClose < 0.5) return false

  // Cooldown-paced single-op slicing keeps high FPS during visible collapse;
  // once eyelids nearly close to black, drain behind the screen.
  const pitchBlack = forceDrain || eyelidClose >= 0.92
  const nearBlack = !pitchBlack && eyelidClose >= 0.68
  if (!pitchBlack && now < p.nextOpAt) return false

  const tStart = now
  const budgetMs = pitchBlack ? 12.0 : (nearBlack ? 3.5 : 1.0)
  const maxOps = pitchBlack ? 16 : (nearBlack ? 2 : 1)
  let ops = 0

  while (p.genIdx < p.genQueue.length && ops < maxOps) {
    if (ops > 0 && performance.now() - tStart >= budgetMs) break
    const [cx, cz] = p.genQueue[p.genIdx++]
    diorama.world.generateChunk(cx, cz)
    ops++
  }

  if (p.genIdx >= p.genQueue.length && !diorama.populated && (pitchBlack || ops === 0)) {
    populateCreditsDioramaLife(diorama, deps.trafficCfg)
    for (let i = 0; i < p.genQueue.length; i++) {
      const [cx, cz] = p.genQueue[i]
      const ch = diorama.world.getChunkInt(cx, cz)
      if (ch && ch.dirty) p.meshQueue.push(ch)
    }
    ops++
  }

  if (diorama.populated && !diorama.shotsBaked && (pitchBlack || ops === 0)) {
    bakeCreditsShotCurves(diorama.world, diorama.shots)
    diorama.shotsBaked = true
    ops++
  }

  while (diorama.populated && diorama.shotsBaked && p.meshIdx < p.meshQueue.length && ops < maxOps) {
    const elapsed = performance.now() - tStart
    if (ops > 0 && elapsed >= budgetMs) break
    const ch = p.meshQueue[p.meshIdx]
    if (!ch || !ch.dirty) {
      p.meshIdx++
      continue
    }
    if (!ch.lightCache) {
      const pwBudget = pitchBlack ? Math.max(2.0, budgetMs - elapsed) : (nearBlack ? 1.8 : 0.75)
      const pw = deps.prewarmChunkLightFields(diorama.world, ch, pwBudget)
      ops++
      if (!pw.ready) break
    }
    // Avoid chaining a mesh upload onto the same visible frame as a lightCache build
    if (!pitchBlack && ops > 0 && performance.now() - tStart >= budgetMs) break
    deps.uploadChunkMesh(ch, diorama.world)
    p.meshIdx++
    ops++
  }

  if (p.genIdx >= p.genQueue.length && diorama.populated && diorama.shotsBaked && p.meshIdx >= p.meshQueue.length) {
    p.active = false
    return true
  }

  const opMs = performance.now() - tStart
  if (!pitchBlack) {
    const mult = nearBlack ? 1.8 : 5.2
    const minWait = nearBlack ? 12 : 28
    p.nextOpAt = performance.now() + Math.max(minWait, opMs * mult)
  }
  return false
}

export function stepCreditsDioramaScene(diorama, dt, trafficCfg) {
  if (!diorama) return
  const safeDt = Math.min(0.05, Math.max(0, dt || 0.016))
  diorama.elapsed += safeDt

  const { shotFade } = sampleCreditsCamera(diorama.shots, diorama.elapsed, diorama.camPos, diorama.camLook)
  diorama.shotFade = shotFade

  diorama.trafficSpawnTimer -= safeDt
  if (diorama.trafficSpawnTimer <= 0 && diorama.traffic.length < MAX_TRAFFIC_CARS) {
    spawnCreditsTrafficCar(diorama, 0, trafficCfg)
    diorama.trafficSpawnTimer = 2.8 + Math.random() * 2.4
  }
  for (let i = diorama.traffic.length - 1; i >= 0; i--) {
    const car = diorama.traffic[i]
    car.dist += car.speed * safeDt
    if (car.dist >= car.route.path.total) {
      diorama.traffic.splice(i, 1)
      continue
    }
    const s = sampleTrafficPath(car.route.path, car.dist)
    car.x = s.x
    car.z = s.z
    car.fx = s.fx
    car.fz = s.fz
    car.prevYaw = car.yaw
    car.yaw = s.yaw
    car.wheelAngle += car.speed * safeDt * 2.4
    car.roadPhase += car.speed * safeDt * 0.9
    car.bodyBounce = Math.sin(car.roadPhase * 2.2 + car.seed) * 0.018
  }

  stepCreditsWalkers(diorama, safeDt)
}

export function disposeCreditsDioramaState(diorama, gl, onError = null) {
  if (!diorama) return null
  try {
    diorama.world?.dispose?.(gl)
    diorama.entities?.dispose?.()
    diorama.mobs?.dispose?.()
    diorama.particles?.dispose?.()
  } catch (err) {
    if (onError) onError(err)
  }
  return null
}
