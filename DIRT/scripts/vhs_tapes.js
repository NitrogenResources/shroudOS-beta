import { Registry } from './registry.js'
import { t } from './lang.js'
import { createSeededRng } from './computer.js'
import { lerp, lightFieldKeyInt } from './utils.js'

const RAD_TO_DEG = 180 / Math.PI

function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}



function smoothstep01(u) {
  const c = clamp01(u)
  return c * c * (3 - 2 * c)
}

function easeRange(time, t0, t1, a, b) {
  if (t1 <= t0) return b
  const u = smoothstep01((time - t0) / (t1 - t0))
  return lerp(a, b, u)
}

function lookAnglesDeg(from, target) {
  const dx = target[0] - from[0]
  const dy = target[1] - from[1]
  const dz = target[2] - from[2]
  const horiz = Math.hypot(dx, dz)
  const yaw = Math.atan2(dz, dx) * RAD_TO_DEG
  const pitch = Math.atan2(dy, Math.max(0.001, horiz)) * RAD_TO_DEG
  return { yaw, pitch }
}

function camLookWithShake(from, target, time, shakeAmp = 0) {
  const sx = shakeAmp > 0 ? Math.sin(time * 47.0) * shakeAmp : 0
  const sy = shakeAmp > 0 ? Math.cos(time * 59.0) * shakeAmp * 0.85 : 0
  const sz = shakeAmp > 0 ? Math.sin(time * 38.0 + 1.4) * shakeAmp : 0
  return lookAnglesDeg([from[0] + sx, from[1] + sy, from[2] + sz], target)
}

function mobLookYawRad(from, target) {
  return Math.atan2(target[0] - from[0], target[2] - from[2])
}

function resolveBlockId(name, fallback = 0) {
  const id = Registry.getBlockNum(name)
  return id > 0 ? id : fallback
}

function safeSetBlock(world, x, y, z, blockId, fluidLevel = 0, meta = 0) {
  if (!world || y < 1 || y > 40) return
  const ch = world.getChunk?.(Math.floor(x / 16), Math.floor(z / 16))
  if (!ch) return
  world.setBlock(x, y, z, blockId || 0, fluidLevel, meta)
}

function fillBox(world, x0, y0, z0, x1, y1, z1, blockId, meta = 0, fluidLevel = 0) {
  if (blockId === undefined || blockId === null) return
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        safeSetBlock(world, x, y, z, blockId, fluidLevel, meta)
      }
    }
  }
}

function stampStageStructure(world, structName, ax, ay, az, rot = 0) {
  if (!world || !structName) return false
  const def = Registry.getStructure(structName)
  if (!def || typeof world.stampStructureInChunk !== 'function') return false
  for (const ch of world.chunks.values()) {
    world.stampStructureInChunk(ch, def, ax, ay, az, rot, false, false, false)
  }
  return true
}

function placeDoor(world, x, yFloor, z, doorId, facing = 0, open = false) {
  if (!doorId) return
  const openBit = open ? 4 : 0
  const baseMeta = (facing & 3) | 16 | openBit
  safeSetBlock(world, x, yFloor + 1, z, doorId, 0, baseMeta)
  safeSetBlock(world, x, yFloor + 2, z, doorId, 0, baseMeta | 8)
}

function setDoorOpen(world, x, yFloor, z, doorId, open = false) {
  if (!doorId || !world) return
  for (let dy = 1; dy <= 2; dy++) {
    const cur = world.getBlock(x, yFloor + dy, z)
    if (cur !== doorId) continue
    const meta = world.getBlockMeta(x, yFloor + dy, z)
    const nextMeta = (meta & ~4) | 16 | (open ? 4 : 0) | (dy === 2 ? 8 : 0)
    safeSetBlock(world, x, yFloor + dy, z, doorId, 0, nextMeta)
  }
}

function buildHollowRoom(world, bounds, mats) {
  const { x0, x1, y0, y1, z0, z1 } = bounds
  const { floor, wall, ceil, trim = 0 } = mats
  if (floor) fillBox(world, x0, y0, z0, x1, y0, z1, floor, 0)
  if (ceil) fillBox(world, x0, y1, z0, x1, y1, z1, ceil, 0)
  if (wall) {
    fillBox(world, x0, y0 + 1, z0, x1, y1 - 1, z0, wall, 0)
    fillBox(world, x0, y0 + 1, z1, x1, y1 - 1, z1, wall, 0)
    fillBox(world, x0, y0 + 1, z0, x0, y1 - 1, z1, wall, 0)
    fillBox(world, x1, y0 + 1, z0, x1, y1 - 1, z1, wall, 0)
  }
  if (trim) {
    fillBox(world, x0 + 1, y0 + 1, z0, x1 - 1, y0 + 1, z0, trim, 0)
    fillBox(world, x0 + 1, y0 + 1, z1, x1 - 1, y0 + 1, z1, trim, 0)
    fillBox(world, x0, y0 + 1, z0 + 1, x0, y0 + 1, z1 - 1, trim, 0)
    fillBox(world, x1, y0 + 1, z0 + 1, x1, y0 + 1, z1 - 1, trim, 0)
  }
}

function giveNpcWeapon(mob, itemId) {
  if (!mob) return
  if (!itemId) {
    mob.equippedWeapon = null
    mob.netWeaponId = null
    return
  }
  const item = Registry.getItem(itemId)
  if (!item) return
  mob.equippedWeapon = { item, id: item.id, count: 1 }
  mob.netWeaponId = item.id
}

function triggerAttack(mob, duration = 0.42) {
  if (!mob) return
  mob.attackAnimDuration = duration
  mob.attackAnimTimer = duration
}

function pickSubtitle(cues, tapeTime) {
  if (!Array.isArray(cues) || cues.length === 0) return ''
  let active = ''
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i]
    if (tapeTime >= c.t && tapeTime <= c.end) {
      active = c.key ? t(c.key, null, c.text) : c.text
    }
  }
  return active
}

export const VHS_TAPE_DEFS = Object.freeze([
  // VHS 01: HOTEL LOBBY & ARCHWAY
  {
    tapeId: 0,
    code: 'VHS_01',
    shortKey: 'form.ui.vhs.tape.0.short',
    shortFallback: 'LOBBY_CAM_04',
    titleKey: 'form.ui.vhs.tape.0.title',
    titleFallback: 'HOTEL CHECK-IN // 03:14 AM',
    channel: 'CAM-04 // GRAND HOTEL LOBBY',
    dateStamp: '1993-03-14 03:14',
    duration: 20,
    lockTime: 10.8,
    cues: [
      { t: 0.5, end: 5.0, key: 'form.ui.vhs.tape.0.cue0', text: '[03:14:01] LOBBY CHECK-IN CAMERA ONLINE.' },
      { t: 5.3, end: 10.4, key: 'form.ui.vhs.tape.0.cue1', text: 'UNIDENTIFIED GUEST UNLOCKED ROOM 404 ARCH...' },
      { t: 10.7, end: 14.9, key: 'form.ui.vhs.tape.0.cue2', text: '[SIGNAL ANOMALY] CORRIDOR SCONCE VOLTAGE DROP!' },
      { t: 15.1, end: 19.6, key: 'form.ui.vhs.tape.0.cue3', text: 'SIGNAL LOCKED // DO NOT TURN YOUR BACK ON THE ARCHWAY.' },
    ],
    buildStage(ctx) {
      const { world, mobs } = ctx
      const carpet = resolveBlockId('hotel_carpet', resolveBlockId('yellow_floor', 1))
      const oak = resolveBlockId('oak_planks', carpet)
      const wall = resolveBlockId('hotel_wall', resolveBlockId('yellow_wall', 2))
      const ceil = resolveBlockId('hotel_ceiling', resolveBlockId('yellow_ceiling', 3))
      const trim = resolveBlockId('hotel_trim', wall)
      const door = resolveBlockId('hotel_door', resolveBlockId('wooden_door', 0))
      const sconce = resolveBlockId('wall_sconce', resolveBlockId('flashing_light', 0))
      const light = resolveBlockId('flashing_light', sconce)
      const desk = resolveBlockId('desk', trim)
      const chair = resolveBlockId('chair', trim)
      const computer = resolveBlockId('computer', desk)
      const bookshelf = resolveBlockId('bookshelf', trim)
      const candelabra = resolveBlockId('candelabra', sconce)
      const painting = resolveBlockId('painting', 0)
      const vending = resolveBlockId('vending_machine', 0)
      const tv = resolveBlockId('tv', 0)

      // Grand 23x13x23 Hotel Lobby core (x: -11..11, z: -11..11, yFloor: 4, ceil: 10)
      buildHollowRoom(world, { x0: -11, x1: 11, y0: 4, y1: 10, z0: -11, z1: 11 }, { floor: oak, wall, ceil, trim })
      // Crimson carpet runner (matching generateHotelLobbyColumn)
      fillBox(world, -3, 4, -10, 3, 4, 10, carpet, 0)
      fillBox(world, -10, 4, -3, 10, 4, 2, carpet, 0)

      // Lobby structural corner pillars + ceiling 2x2/corner lights
      for (const px of [-5, 5]) {
        for (const pz of [-5, 5]) {
          fillBox(world, px, 5, pz, px, 9, pz, trim, 0)
          if (light) safeSetBlock(world, px, 10, pz, light, 0, 0)
        }
      }

      // South Exit Archway into deep Hotel Corridor (z: 11..26)
      buildHollowRoom(world, { x0: -4, x1: 4, y0: 4, y1: 10, z0: 11, z1: 26 }, { floor: carpet, wall, ceil, trim })
      fillBox(world, -2, 5, 11, 2, 7, 11, 0, 0)
      for (const y of [8, 9, 10]) {
        fillBox(world, -3, y, 11, 3, y, 11, trim, 0)
      }
      fillBox(world, -3, 5, 11, -3, 7, 11, trim, 0)
      fillBox(world, 3, 5, 11, 3, 7, 11, trim, 0)
      // Side locked Room 404 door inside corridor + lobby door
      if (door) {
        placeDoor(world, 0, 4, 11, door, 0, false)
        placeDoor(world, 4, 4, 16, door, 1, false)
      }

      // West Reception Counter (x: -9..-6, z: -4..2)
      fillBox(world, -6, 5, -4, -6, 5, 2, trim, 0)
      fillBox(world, -8, 5, 2, -7, 5, 2, trim, 0)
      if (candelabra) {
        safeSetBlock(world, -6, 6, -4, candelabra, 0, 0)
        safeSetBlock(world, -6, 6, 2, candelabra, 0, 0)
      }
      if (desk) safeSetBlock(world, -7, 5, -1, desk, 0, 1)
      if (computer) safeSetBlock(world, -7, 6, -1, computer, 0, 3)
      if (chair) safeSetBlock(world, -8, 5, -1, chair, 0, 1)
      if (tv) safeSetBlock(world, -6, 6, -2, tv, 0, 3)
      if (bookshelf) {
        fillBox(world, -10, 5, -3, -10, 7, 1, bookshelf, 3)
        fillBox(world, 10, 5, -8, 10, 6, -7, bookshelf, 1)
      }
      if (vending) safeSetBlock(world, 9, 5, -10, vending, 0, 0)

      // Stamp authentic concierge lounge on East side (x: 7, z: -2)
      stampStageStructure(world, 'hotel_concierge_lounge', 7, 5, -2, 0)

      // Paintings & Sconces
      if (painting) {
        safeSetBlock(world, -2, 7, -10, painting, 0, 0 | (6 << 2))
        safeSetBlock(world, 2, 7, -10, painting, 0, 0 | (14 << 2))
      }
      if (sconce) {
        safeSetBlock(world, -4, 7, -10, sconce, 0, 0)
        safeSetBlock(world, 4, 7, -10, sconce, 0, 0)
        safeSetBlock(world, -10, 7, -7, sconce, 0, 3)
        safeSetBlock(world, 10, 7, -7, sconce, 0, 1)
        safeSetBlock(world, -3, 7, 15, sconce, 0, 3)
        safeSetBlock(world, 3, 7, 15, sconce, 0, 1)
        safeSetBlock(world, -3, 7, 21, sconce, 0, 3)
        safeSetBlock(world, 3, 7, 21, sconce, 0, 1)
      }
      if (light) {
        safeSetBlock(world, 0, 10, 16, light, 0, 0)
        safeSetBlock(world, 0, 10, 22, light, 0, 0)
      }

      // Actors: Guest exploring corridor + Armed Guard behind reception + Stalker in deep dark corridor
      const guest = mobs.spawnMob('npc', 0.5, 5.0, 2.0, null, {
        vhsActor: true,
        yaw: 0,
        headYaw: 0,
      })
      giveNpcWeapon(guest, 'flashlight')

      const clerk = mobs.spawnMob('npc', -7.2, 5.0, -2.8, null, {
        vhsActor: true,
        yaw: Math.PI * 0.25,
        headYaw: Math.PI * 0.25,
      })
      giveNpcWeapon(clerk, 'pistol')

      const stalker = mobs.spawnMob('stalker', 0.5, 5.0, 22.5, null, {
        vhsActor: true,
        yaw: Math.PI,
        headYaw: Math.PI,
      })
      ctx.actors = { guest, clerk, stalker }
      ctx.data = { sconce, light, door }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      // Dynamic door open at t=3.8s
      const doorOpen = time >= 3.8
      ctx.syncState('doorOpen', doorOpen, () => {
        setDoorOpen(world, 0, 4, 11, data.door, doorOpen)
        ctx.triggerSound(doorOpen ? 'door_open' : 'door_close', { volume: 0.72 })
      })

      // Dynamic corridor blackout phase at t=10.4s -> flickers at 12.2s -> full blackout 13.8s+
      const lightPhase = time < 10.4 ? 0 : (time < 12.1 ? 1 : (time < 13.6 ? 2 : 3))
      ctx.syncState('lightPhase', lightPhase, () => {
        const corOn = lightPhase === 0 || lightPhase === 2
        if (data.sconce) {
          safeSetBlock(world, -3, 7, 15, corOn ? data.sconce : 0, 0, 3)
          safeSetBlock(world, 3, 7, 15, corOn ? data.sconce : 0, 0, 1)
          safeSetBlock(world, -3, 7, 21, lightPhase === 0 ? data.sconce : 0, 0, 3)
          safeSetBlock(world, 3, 7, 21, lightPhase === 0 ? data.sconce : 0, 0, 1)
        }
        if (data.light) {
          safeSetBlock(world, 0, 10, 16, corOn ? data.light : 0, 0, 0)
          safeSetBlock(world, 0, 10, 22, lightPhase === 0 ? data.light : 0, 0, 0)
          safeSetBlock(world, -5, 10, 5, lightPhase >= 3 ? 0 : data.light, 0, 0)
          safeSetBlock(world, 5, 10, 5, lightPhase >= 3 ? 0 : data.light, 0, 0)
        }
        if (lightPhase === 1 || lightPhase === 3) {
          ctx.triggerSound('power_down', { volume: 0.56 })
          ctx.spawnBurst('electrical_spark', [3.2, 7.2, 15.0])
          ctx.spawnBurst('electrical_spark', [-3.2, 7.2, 21.0])
        }
      })

      // Anomaly beat triggers cleanly at 10.8s
      if (time >= 10.8) {
        ctx.once('vhs0_anomaly', () => {
          ctx.triggerSound('stalker_aggro', { volume: 0.78 })
          if (actors.stalker) actors.stalker.staticBurstTimer = 0.6
        })
      }
      if (time >= 13.4) {
        ctx.once('vhs0_shot', () => {
          if (actors.clerk) {
            actors.clerk.gunShootAnimTimer = 0.24
            ctx.spawnBurst('muzzle_flash', [actors.clerk.position[0] + 0.5, 6.4, actors.clerk.position[2] + 0.6])
            ctx.spawnBurst('gun_smoke', [actors.clerk.position[0] + 0.6, 6.4, actors.clerk.position[2] + 0.8])
          }
          if (actors.stalker) {
            triggerAttack(actors.stalker, 0.45)
            actors.stalker.staticBurstTimer = 0.55
            ctx.spawnBurst('smoke_puff', [actors.stalker.position[0], 6.3, actors.stalker.position[2]])
          }
          ctx.triggerSound('pistol_shoot', { volume: 0.74 })
          ctx.triggerSound('stalker_attack', { volume: 0.75 })
        })
      }
      if (time >= 15.8) {
        ctx.once('vhs0_lunge', () => {
          if (actors.stalker) triggerAttack(actors.stalker, 0.48)
          ctx.triggerSound('stalker_attack_2', { volume: 0.8 })
        })
      }

      // Guest movement & panic retreat
      if (actors.guest) {
        const g = actors.guest
        if (time < 3.8) {
          g.position[0] = 0.5
          g.position[2] = easeRange(time, 0.4, 3.6, 1.5, 9.6)
          g.vhsMoveSpeed = time >= 0.4 && time < 3.6 ? 2.6 : 0
          g.vhsAnimState = g.vhsMoveSpeed > 0.2 ? 'walk' : 'idle'
          g.yaw = 0
          g.headYaw = 0
        } else if (time < 10.6) {
          g.position[0] = 0.5
          g.position[2] = easeRange(time, 4.0, 9.2, 9.6, 13.8)
          g.vhsMoveSpeed = time < 9.2 ? 1.5 : 0
          g.vhsAnimState = g.vhsMoveSpeed > 0.2 ? 'walk' : 'idle'
          g.yaw = time > 9.4 ? easeRange(time, 9.4, 10.4, 0, Math.PI * 0.22) : 0
          g.headYaw = g.yaw
        } else {
          g.position[0] = easeRange(time, 10.8, 16.5, 0.5, -5.0)
          g.position[2] = easeRange(time, 10.8, 16.5, 13.8, -1.8)
          g.vhsMoveSpeed = time < 16.5 ? 4.8 : 0
          g.vhsAnimState = time < 16.5 ? 'run' : 'idle'
          g.yaw = mobLookYawRad(g.position, [-5.5, 5.0, -2.5])
          g.headYaw = time < 14.5 ? mobLookYawRad(g.position, actors.stalker?.position || [0.5, 5.0, 12.0]) : g.yaw
        }
      }

      // Clerk raises pistol toward archway once blackout starts
      if (actors.clerk) {
        const c = actors.clerk
        c.position[0] = easeRange(time, 10.6, 13.0, -7.2, -4.6)
        c.position[2] = easeRange(time, 10.6, 13.0, -2.8, 0.6)
        c.vhsMoveSpeed = time >= 10.6 && time < 13.0 ? 2.8 : 0
        c.vhsAnimState = c.vhsMoveSpeed > 0.2 ? 'walk' : 'idle'
        c.yaw = mobLookYawRad(c.position, actors.stalker?.position || [0.5, 5.0, 12.0])
        c.headYaw = c.yaw
        c.aimPitch = time >= 11.5 ? 4 : -2
      }

      // Stalker: glides -> freezes on inspection -> sprints out of corridor
      if (actors.stalker) {
        const st = actors.stalker
        if (time < 5.5) {
          st.position[0] = 0.5
          st.position[2] = 22.5
          st.vhsMoveSpeed = 0
          st.vhsAnimState = 'frozen'
          st.isFrozen = true
          st.yaw = Math.PI
          st.headYaw = Math.PI
        } else if (time < 9.5) {
          st.isFrozen = false
          st.position[0] = 0.5
          st.position[2] = easeRange(time, 5.5, 9.4, 22.5, 16.5)
          st.vhsMoveSpeed = 1.9
          st.vhsAnimState = 'walk'
          st.yaw = Math.PI
          st.headYaw = Math.PI
        } else if (time < 10.8) {
          st.vhsMoveSpeed = 0
          st.vhsAnimState = 'frozen'
          st.isFrozen = true
          st.yaw = Math.PI
          st.headYaw = Math.PI
        } else {
          st.isFrozen = false
          st.isAggro = true
          st.position[0] = easeRange(time, 10.8, 18.2, 0.5, -2.8)
          st.position[2] = easeRange(time, 10.8, 18.2, 16.5, -5.8)
          st.vhsMoveSpeed = time < 18.2 ? 5.6 : 0
          st.vhsAnimState = time < 18.2 ? 'run' : 'idle'
          st.yaw = mobLookYawRad(st.position, time < 15.5 ? (actors.guest?.position || [-3, 5, 0]) : [-4.5, 5, -7.5])
          st.headYaw = st.yaw
        }
      }

      // 3-Camera CCTV Switching: CAM-04A (Lobby Wide) -> CAM-04B (Archway Corridor) -> CAM-04C (Front Desk Corner)
      let camPos
      let focus
      let camLabel
      let shake = 0
      if (time < 6.0) {
        camLabel = 'CAM-04A // LOBBY EAST'
        camPos = [9.2, 8.7, -8.5 + easeRange(time, 0, 6.0, 0, 2.2)]
        focus = [actors.guest?.position[0] ?? 0.5, 6.1, actors.guest?.position[2] ?? 4.0]
      } else if (time < 13.8) {
        camLabel = 'CAM-04B // ROOM 404 ARCH'
        camPos = [-2.6, 8.4, 9.6]
        focus = [
          easeRange(time, 6.0, 13.8, 0.5, actors.stalker?.position[0] ?? 0.5),
          6.3,
          easeRange(time, 6.0, 13.8, 16.0, actors.stalker?.position[2] ?? 11.0),
        ]
        shake = time >= 10.8 ? 0.045 : 0.008
      } else {
        camLabel = 'CAM-04C // DESK OVERWATCH'
        camPos = [-8.2, 8.6, -8.2]
        focus = [actors.stalker?.position[0] ?? -1.0, 6.2, actors.stalker?.position[2] ?? 2.0]
        shake = time >= 15.6 && time <= 17.2 ? 0.08 : 0.02
      }
      const ang = camLookWithShake(camPos, focus, time, shake)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel,
        anomalyCaptured: time >= 10.8,
        glitch: time >= 15.6 && time <= 17.4 ? 0.58 : (lightPhase === 1 ? 0.34 : 0.14),
        cue: pickSubtitle(this.cues, time),
      }
    },
  },

  // VHS 02: NEON ARCADE OVERRUN
  {
    tapeId: 1,
    code: 'VHS_02',
    shortKey: 'form.ui.vhs.tape.1.short',
    shortFallback: 'ARCADE_REPLAY',
    titleKey: 'form.ui.vhs.tape.1.title',
    titleFallback: 'CABINET #07 OVERRUN // 22:41',
    channel: 'CAM-11 // NEON ARCADE WING',
    dateStamp: '1993-03-19 22:41',
    duration: 19,
    lockTime: 10.6,
    cues: [
      { t: 0.4, end: 5.0, key: 'form.ui.vhs.tape.1.cue0', text: '[22:41:02] PATRONS LOCKED ONTO CABINETS.' },
      { t: 5.3, end: 10.3, key: 'form.ui.vhs.tape.1.cue1', text: 'WARNING: TECHNICIAN INTERRUPTED OCCUPIED CABINET #07.' },
      { t: 10.6, end: 14.6, key: 'form.ui.vhs.tape.1.cue2', text: '[SIGNAL ANOMALY] NEON BALLASTS SHIFTED TO RED!' },
      { t: 14.8, end: 18.6, key: 'form.ui.vhs.tape.1.cue3', text: 'SIGNAL LOCKED // FACELING SWARM IN PRIZE AISLE.' },
    ],
    buildStage(ctx) {
      const { world, mobs } = ctx
      const floor = resolveBlockId('arcade_floor', resolveBlockId('yellow_floor', 1))
      const wall = resolveBlockId('arcade_wall', 2)
      const trim = resolveBlockId('arcade_trim', wall)
      const ceil = resolveBlockId('arcade_ceiling', wall)
      const cabinet = resolveBlockId('arcade_machine', 0)
      const pinkLight = resolveBlockId('pink_flashing_light', resolveBlockId('flashing_light', 0))
      const greenLight = resolveBlockId('green_flashing_light', pinkLight)
      const redLight = resolveBlockId('red_flashing_light', pinkLight)
      const glass = resolveBlockId('glass', 0)
      const pipe = resolveBlockId('pipe', 0)
      const wires = resolveBlockId('hanging_wires', 0)
      const tv = resolveBlockId('tv', 0)
      const monitor = resolveBlockId('control_monitor', 0)
      const vending = resolveBlockId('vending_machine', 0)
      const door = resolveBlockId('wooden_door', 0)

      // 24x8x24 Arcade Wing (x: -11..12, z: -11..12, ceil: 10)
      buildHollowRoom(world, { x0: -11, x1: 12, y0: 4, y1: 10, z0: -11, z1: 12 }, { floor, wall, ceil, trim })
      // Glass partition wall separating prize booth pocket on East (x: 4) with wide archway at z=1..4
      if (glass) {
        fillBox(world, 4, 5, -10, 4, 5, -1, trim, 0)
        fillBox(world, 4, 6, -10, 4, 7, -1, glass, 0)
        fillBox(world, 4, 8, -10, 4, 9, -1, wall, 0)
        fillBox(world, 4, 5, 6, 4, 5, 11, trim, 0)
        fillBox(world, 4, 6, 6, 4, 7, 11, glass, 0)
        fillBox(world, 4, 8, 6, 4, 9, 11, wall, 0)
      }
      fillBox(world, 4, 8, 0, 4, 9, 5, trim, 0)
      if (door) placeDoor(world, 12, 4, 2, door, 1, false)

      // Stamp authentic Arcade Cabinet Islands & Prize Counter
      stampStageStructure(world, 'arcade_cabinet_island', -7, 5, -3, 0)
      stampStageStructure(world, 'arcade_cabinet_island', -7, 5, 4, 0)
      stampStageStructure(world, 'arcade_cabinet_island', -1, 5, -3, 0)
      stampStageStructure(world, 'arcade_prize_counter', 5, 5, -9, 0)

      // Wall cabinet rows along North & West walls with varied meta colors
      if (cabinet) {
        for (let i = 0; i < 4; i++) {
          const cx = -9 + i * 2
          const varBits = ((i & 3) << 4)
          safeSetBlock(world, cx, 5, -10, cabinet, 0, 0 | varBits)
          safeSetBlock(world, cx, 6, -10, cabinet, 0, 8 | varBits)
        }
        // Corner focal Cabinet #07 at (-1, 5, 5)
        safeSetBlock(world, -1, 5, 5, cabinet, 0, 2 | (2 << 4))
        safeSetBlock(world, -1, 6, 5, cabinet, 0, 10 | (2 << 4))
      }
      if (tv) safeSetBlock(world, 9, 6, -10, tv, 0, 0)
      if (monitor) safeSetBlock(world, 10, 6, -7, monitor, 0, 3)
      if (vending) safeSetBlock(world, 11, 5, -4, vending, 0, 3)

      // Overhead pipes, hanging wires & alternating neon ceiling fixtures
      for (let z = -9; z <= 10; z++) {
        if (pipe) safeSetBlock(world, -4, 9, z, pipe, 0, 2)
        if (wires && (z & 1) === 0) safeSetBlock(world, 2, 9, z, wires, 0, 0)
      }
      const lightSpots = [[-6, -6], [-6, 1], [-6, 8], [1, -6], [1, 1], [1, 8], [8, -5], [8, 4]]
      for (let i = 0; i < lightSpots.length; i++) {
        const [lx, lz] = lightSpots[i]
        const blk = (i & 1) === 0 ? pinkLight : greenLight
        if (blk) safeSetBlock(world, lx, 10, lz, blk, 0, 0)
      }

      // Actors: 3 Facelings at cabinets + 1 Technician NPC
      const f1 = mobs.spawnMob('faceling', -1.0, 5.0, 6.2, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI, vhsAnimState: 'arcade' })
      const f2 = mobs.spawnMob('faceling', -7.0, 5.0, -4.1, null, { vhsActor: true, yaw: 0, headYaw: 0, vhsAnimState: 'arcade' })
      const f3 = mobs.spawnMob('faceling', -1.0, 5.0, -4.1, null, { vhsActor: true, yaw: 0, headYaw: 0, vhsAnimState: 'arcade' })
      const tech = mobs.spawnMob('npc', 8.0, 5.0, 3.0, null, { vhsActor: true, yaw: -Math.PI * 0.5, headYaw: -Math.PI * 0.5 })
      giveNpcWeapon(tech, 'flashlight')

      ctx.actors = { f1, f2, f3, tech }
      ctx.data = { redLight, pinkLight, greenLight, lightSpots, door }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      if (time >= 1.5 && time < 10.6) {
        if (Math.floor(time * 0.9) !== Math.floor((time - 0.05) * 0.9)) {
          // Occasional subtle arcade chirp on normal frames
        }
      }

      // At 5.8s: Tech taps Faceling #1 -> arcade_gameover & frozen stare
      if (time >= 5.8) {
        ctx.once('vhs1_interrupt', () => {
          ctx.triggerSound('arcade_gameover', { volume: 0.62 })
        })
      }

      // Anomaly beat at 10.6s: ballasts blow out & shift to red!
      const isAlert = time >= 10.6
      ctx.syncState('isAlert', isAlert, () => {
        for (let i = 0; i < data.lightSpots.length; i++) {
          const [lx, lz] = data.lightSpots[i]
          const blk = isAlert
            ? ((i & 1) === 0 ? data.redLight : 0)
            : ((i & 1) === 0 ? data.pinkLight : data.greenLight)
          safeSetBlock(world, lx, 10, lz, blk, 0, 0)
        }
        if (isAlert) {
          ctx.triggerSound('power_down', { volume: 0.52 })
          ctx.triggerSound('arcade_bleep', { volume: 0.58, pitch: 0.7 })
          ctx.triggerSound('faceling_aggro', { volume: 0.72 })
          ctx.spawnBurst('electrical_spark', [-1.0, 6.2, 5.2])
          ctx.spawnBurst('smoke_puff', [1.0, 9.5, 1.0])
        }
      })

      if (time >= 13.8) {
        ctx.once('vhs1_slash1', () => {
          triggerAttack(actors.f1, 0.4)
          triggerAttack(actors.f3, 0.4)
          ctx.triggerSound('faceling_attack', { volume: 0.75 })
          setDoorOpen(world, 12, 4, 2, data.door, true)
          ctx.triggerSound('door_open', { volume: 0.65 })
        })
      }
      if (time >= 16.4) {
        ctx.once('vhs1_slash2', () => {
          triggerAttack(actors.f1, 0.4)
          triggerAttack(actors.f2, 0.4)
          ctx.triggerSound('faceling_attack', { volume: 0.8 })
        })
      }

      if (actors.tech) {
        const tc = actors.tech
        if (time < 5.6) {
          tc.position[0] = easeRange(time, 0.4, 5.5, 7.5, 0.2)
          tc.position[2] = easeRange(time, 0.4, 5.5, 2.5, 6.2)
          tc.vhsMoveSpeed = 2.0
          tc.vhsAnimState = 'walk'
          tc.yaw = mobLookYawRad(tc.position, [-1.0, 5.0, 6.2])
          tc.headYaw = tc.yaw
        } else if (time < 10.6) {
          tc.position[0] = 0.2
          tc.position[2] = 6.2
          tc.vhsMoveSpeed = 0
          tc.vhsAnimState = 'idle'
          tc.yaw = mobLookYawRad(tc.position, [-1.0, 5.0, 6.2])
          tc.headYaw = tc.yaw
        } else {
          tc.position[0] = easeRange(time, 10.6, 17.8, 0.2, 11.4)
          tc.position[2] = easeRange(time, 10.6, 17.8, 6.2, 2.2)
          tc.vhsMoveSpeed = time < 17.8 ? 5.2 : 0
          tc.vhsAnimState = time < 17.8 ? 'run' : 'idle'
          tc.yaw = mobLookYawRad(tc.position, [11.6, 5.0, 2.2])
          tc.headYaw = time < 14.5 ? mobLookYawRad(tc.position, actors.f1?.position || [-1, 5, 6]) : tc.yaw
        }
      }

      if (actors.f1) {
        const m = actors.f1
        if (time < 5.8) {
          m.vhsMoveSpeed = 0
          m.vhsAnimState = 'arcade'
          m.yaw = Math.PI
          m.headYaw = Math.PI
        } else if (time < 10.6) {
          m.vhsMoveSpeed = 0
          m.vhsAnimState = 'frozen'
          m.isFrozen = true
          m.yaw = Math.PI
          m.headYaw = mobLookYawRad(m.position, actors.tech?.position || [0.2, 5.0, 6.2])
        } else {
          m.isFrozen = false
          m.isAggro = true
          m.position[0] = easeRange(time, 10.6, 18.2, -1.0, 10.2)
          m.position[2] = easeRange(time, 10.6, 18.2, 6.2, 2.3)
          m.vhsMoveSpeed = time < 18.2 ? 5.6 : 0
          m.vhsAnimState = time < 18.2 ? 'run' : 'idle'
          m.yaw = mobLookYawRad(m.position, actors.tech?.position || [11.0, 5.0, 2.2])
          m.headYaw = m.yaw
        }
      }

      for (const [m, sx, sz, delay] of [[actors.f2, -7.0, -4.1, 0.5], [actors.f3, -1.0, -4.1, 0.2]]) {
        if (!m) continue
        if (time < 10.8 + delay) {
          m.vhsMoveSpeed = 0
          m.vhsAnimState = time >= 7.5 ? 'frozen' : 'arcade'
          m.isFrozen = time >= 7.5
          m.yaw = 0
          m.headYaw = time >= 7.5 ? mobLookYawRad(m.position, [2.0, 5.0, 2.0]) : 0
        } else {
          m.isFrozen = false
          m.isAggro = true
          m.position[0] = easeRange(time, 10.8 + delay, 18.5, sx, 8.8)
          m.position[2] = easeRange(time, 10.8 + delay, 18.5, sz, 2.4)
          m.vhsMoveSpeed = 5.0
          m.vhsAnimState = 'run'
          m.yaw = mobLookYawRad(m.position, [9.5, 5.0, 2.2])
          m.headYaw = m.yaw
        }
      }

      let camPos, focus, camLabel, shake = 0
      if (time < 5.7) {
        camLabel = 'CAM-11A // CABINET ROW'
        camPos = [-9.5, 8.5, -8.5]
        focus = [-2.5, 5.8, 0.5]
      } else if (time < 13.0) {
        camLabel = 'CAM-11B // CABINET #07'
        camPos = [-3.8, 7.2, 9.8]
        focus = [actors.f1?.position[0] ?? -1.0, 6.2, actors.f1?.position[2] ?? 6.2]
        shake = isAlert ? 0.055 : 0.01
      } else {
        camLabel = 'CAM-11C // PRIZE BOOTH'
        camPos = [10.6, 8.6, 9.8]
        focus = [actors.tech?.position[0] ?? 7.0, 6.1, actors.tech?.position[2] ?? 2.5]
        shake = 0.04
      }
      const ang = camLookWithShake(camPos, focus, time, shake)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel,
        anomalyCaptured: time >= 10.6,
        glitch: isAlert ? 0.42 : 0.14,
        cue: pickSubtitle(this.cues, time),
      }
    },
  },

  // VHS 03: CUBICLE WING / RECLUSE
  {
    tapeId: 2,
    code: 'VHS_03',
    shortKey: 'form.ui.vhs.tape.2.short',
    shortFallback: 'OFFICE_SHIFT',
    titleKey: 'form.ui.vhs.tape.2.title',
    titleFallback: 'CUBICLE BAY 3C // 01:09 AM',
    channel: 'CAM-07 // CORPORATE WING 3C',
    dateStamp: '1993-03-24 01:09',
    duration: 20,
    lockTime: 11.2,
    cues: [
      { t: 0.4, end: 5.5, key: 'form.ui.vhs.tape.2.cue0', text: '[01:09:04] AFTER-HOURS CUBICLE MONITORING.' },
      { t: 5.8, end: 10.9, key: 'form.ui.vhs.tape.2.cue1', text: 'ACOUSTIC SCRAPING DETECTED ABOVE PARTITIONS.' },
      { t: 11.2, end: 15.2, key: 'form.ui.vhs.tape.2.cue2', text: '[SIGNAL ANOMALY] CEILING BALLAST FAILURE // RECLUSE POUNCE!' },
      { t: 15.4, end: 19.6, key: 'form.ui.vhs.tape.2.cue3', text: 'SIGNAL LOCKED // MULTIPLE ARACHNIDS IN CORRIDOR.' },
    ],
    buildStage(ctx) {
      const { world, mobs } = ctx
      const carpet = resolveBlockId('office_carpet', resolveBlockId('yellow_floor', 1))
      const wall = resolveBlockId('office_wall', resolveBlockId('yellow_wall', 2))
      const ceil = resolveBlockId('office_ceiling', wall)
      const light = resolveBlockId('flashing_light', 0)
      const cubicleWall = resolveBlockId('cubicle_wall', wall)
      const glass = resolveBlockId('glass', 0)
      const wires = resolveBlockId('hanging_wires', 0)
      const door = resolveBlockId('wooden_door', 0)
      const waterCooler = resolveBlockId('water_cooler', 0)
      const cabinet = resolveBlockId('filing_cabinet', 0)
      const bookshelf = resolveBlockId('bookshelf', 0)
      const painting = resolveBlockId('painting', 0)

      // 24x8x24 Office Room (x: -11..12, z: -11..12, floor: 4, ceil: 10)
      buildHollowRoom(world, { x0: -11, x1: 12, y0: 4, y1: 10, z0: -11, z1: 12 }, { floor: carpet, wall, ceil, trim: cubicleWall })

      // Stamp authentic Office Cubicle Pods & Break Room furniture
      stampStageStructure(world, 'office_cubicle_pod', -9, 5, -8, 0)
      stampStageStructure(world, 'office_cubicle_pod', -9, 5, 2, 0)
      stampStageStructure(world, 'office_cubicle_pod', 2, 5, -8, 2)
      stampStageStructure(world, 'office_break_table', 6, 5, 4, 0)

      // Glass executive partition + open doorway in East hall
      if (glass) {
        fillBox(world, 4, 5, 1, 4, 5, 3, cubicleWall, 0)
        fillBox(world, 4, 6, 1, 4, 7, 3, glass, 0)
        fillBox(world, 4, 8, 1, 4, 9, 3, wall, 0)
      }
      if (door) placeDoor(world, 12, 4, -2, door, 1, false)
      if (waterCooler) safeSetBlock(world, 11, 5, 4, waterCooler, 0, 1)
      if (cabinet) {
        safeSetBlock(world, -10, 5, -2, cabinet, 0, 3)
        safeSetBlock(world, -10, 6, -2, cabinet, 0, 3)
      }
      if (bookshelf) fillBox(world, 8, 5, -10, 10, 7, -10, bookshelf, 0)
      if (painting) safeSetBlock(world, 1, 7, -10, painting, 0, 0 | (2 << 2))

      // Overhead ceiling grid lights & hanging cable drops
      const lightCoords = [[-6, -6], [2, -6], [-6, 5], [5, 5], [8, -2]]
      for (const [lx, lz] of lightCoords) {
        if (light) safeSetBlock(world, lx, 10, lz, light, 0, 0)
      }
      if (wires) {
        safeSetBlock(world, -5, 9, -2, wires, 0, 0)
        safeSetBlock(world, 0, 9, 0, wires, 0, 0)
        safeSetBlock(world, 3, 9, 6, wires, 0, 0)
      }

      // Worker NPC with pistol + 2 Recluses (partition ambusher & hallway runner)
      const worker = mobs.spawnMob('npc', -3.0, 5.0, -5.0, null, { vhsActor: true, yaw: 0, headYaw: 0 })
      giveNpcWeapon(worker, 'pistol')

      const recluseTop = mobs.spawnMob('recluse', -6.8, 7.0, 2.5, null, {
        vhsActor: true,
        yaw: 0,
        headYaw: 0,
      })
      const recluseHall = mobs.spawnMob('recluse', 9.5, 5.0, 8.5, null, {
        vhsActor: true,
        yaw: -Math.PI * 0.5,
        headYaw: -Math.PI * 0.5,
      })

      ctx.actors = { worker, recluseTop, recluseHall }
      ctx.data = { light, lightCoords, door }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      const cascade = time < 7.2 ? 0 : (time < 11.2 ? 1 : (time < 14.5 ? 2 : 3))
      ctx.syncState('cascade', cascade, () => {
        for (let i = 0; i < data.lightCoords.length; i++) {
          const [lx, lz] = data.lightCoords[i]
          const off = (cascade >= 1 && i === 2) || (cascade >= 2 && (i === 0 || i === 1)) || (cascade >= 3 && i >= 3)
          safeSetBlock(world, lx, 10, lz, off ? 0 : data.light, 0, 0)
        }
        if (cascade === 1) ctx.triggerSound('flashlight_click', { volume: 0.48 })
        if (cascade === 2) {
          ctx.triggerSound('power_down', { volume: 0.55 })
          ctx.spawnBurst('electrical_spark', [-5.0, 9.0, -2.0])
          ctx.spawnBurst('electrical_spark', [0.0, 9.0, 0.0])
        }
      })

      if (time >= 11.2) {
        ctx.once('vhs2_pounce', () => {
          ctx.triggerSound('recluse_aggro', { volume: 0.78 })
          if (actors.recluseTop) triggerAttack(actors.recluseTop, 0.45)
        })
      }
      if (time >= 12.6) {
        ctx.once('vhs2_shot', () => {
          if (actors.worker) {
            actors.worker.gunShootAnimTimer = 0.24
            ctx.spawnBurst('muzzle_flash', [actors.worker.position[0], 6.4, actors.worker.position[2]])
            ctx.spawnBurst('gun_smoke', [actors.worker.position[0], 6.4, actors.worker.position[2] + 0.5])
          }
          ctx.triggerSound('pistol_shoot', { volume: 0.76 })
          ctx.spawnBurst('smoke_puff', [actors.recluseTop?.position[0] ?? -4, 6.2, actors.recluseTop?.position[2] ?? 0])
          setDoorOpen(world, 12, 4, -2, data.door, true)
          ctx.triggerSound('door_open', { volume: 0.62 })
        })
      }
      if (time >= 15.8) {
        ctx.once('vhs2_attack2', () => {
          if (actors.recluseHall) triggerAttack(actors.recluseHall, 0.42)
          ctx.triggerSound('recluse_attack', { volume: 0.78 })
        })
      }

      if (actors.worker) {
        const w = actors.worker
        if (time < 7.0) {
          w.position[0] = easeRange(time, 0.5, 6.5, -6.5, -1.5)
          w.position[2] = easeRange(time, 0.5, 6.5, -5.5, -1.0)
          w.vhsMoveSpeed = time >= 0.5 && time < 6.5 ? 1.5 : 0
          w.vhsAnimState = w.vhsMoveSpeed > 0.2 ? 'walk' : 'idle'
          w.yaw = mobLookYawRad(w.position, [-6.5, 7.0, 2.5])
          w.headYaw = w.yaw
          w.aimPitch = 6
        } else if (time < 13.0) {
          w.position[0] = easeRange(time, 11.4, 13.0, -1.5, 2.0)
          w.position[2] = easeRange(time, 11.4, 13.0, -1.0, -1.5)
          w.vhsMoveSpeed = time >= 11.4 ? 3.2 : 0
          w.vhsAnimState = time >= 11.4 ? 'walk' : 'idle'
          w.yaw = mobLookYawRad(w.position, actors.recluseTop?.position || [-5, 6, 1])
          w.headYaw = w.yaw
          w.aimPitch = time < 11.5 ? 24 : 4
        } else {
          w.position[0] = easeRange(time, 13.0, 19.0, 2.0, 11.2)
          w.position[2] = easeRange(time, 13.0, 19.0, -1.5, -2.0)
          w.vhsMoveSpeed = time < 19.0 ? 5.2 : 0
          w.vhsAnimState = time < 19.0 ? 'run' : 'idle'
          w.yaw = mobLookYawRad(w.position, [11.5, 5.0, -2.0])
          w.headYaw = w.yaw
          w.aimPitch = 0
        }
      }

      if (actors.recluseTop) {
        const r = actors.recluseTop
        if (time < 6.5) {
          r.position[0] = -8.5
          r.position[1] = 7.0
          r.position[2] = easeRange(time, 2.5, 6.4, 4.5, 2.0)
          r.vhsMoveSpeed = time >= 2.5 ? 1.4 : 0
          r.vhsAnimState = time >= 2.5 ? 'walk' : 'frozen'
          r.yaw = mobLookYawRad(r.position, actors.worker?.position || [-2, 5, -1])
          r.headYaw = r.yaw
        } else if (time < 11.2) {
          // Lunge prep crouch on top of cubicle pod
          r.position[0] = -5.2
          r.position[1] = 7.0
          r.position[2] = 2.0
          r.vhsMoveSpeed = 0
          r.vhsAnimState = 'lunge_prep'
          r.yaw = mobLookYawRad(r.position, actors.worker?.position || [-1.5, 5.0, -1.0])
          r.headYaw = r.yaw
        } else if (time < 12.2) {
          // Midair leap down to floor
          const u = smoothstep01((time - 11.2) / 0.85)
          r.position[0] = lerp(-5.2, -1.5, u)
          r.position[1] = lerp(7.0, 5.0, u) + Math.sin(u * Math.PI) * 1.4
          r.position[2] = lerp(2.0, -0.8, u)
          r.vhsOnGround = false
          r.vhsMoveSpeed = 4.5
          r.vhsAnimState = 'lunge'
          r.yaw = mobLookYawRad(r.position, actors.worker?.position || [1.0, 5.0, -1.5])
          r.headYaw = r.yaw
        } else {
          r.position[1] = 5.0
          r.vhsOnGround = true
          r.isAggro = true
          r.position[0] = easeRange(time, 12.2, 19.2, -1.5, 9.6)
          r.position[2] = easeRange(time, 12.2, 19.2, -0.8, -1.8)
          r.vhsMoveSpeed = time < 19.2 ? 5.6 : 0
          r.vhsAnimState = time < 19.2 ? 'run' : 'idle'
          r.yaw = mobLookYawRad(r.position, actors.worker?.position || [10.0, 5.0, -2.0])
          r.headYaw = r.yaw
        }
      }

      if (actors.recluseHall) {
        const rh = actors.recluseHall
        rh.position[0] = easeRange(time, 12.0, 18.8, 9.5, 5.2)
        rh.position[2] = easeRange(time, 12.0, 18.8, 8.5, -1.5)
        rh.vhsMoveSpeed = time >= 12.0 && time < 18.8 ? 4.8 : 0
        rh.vhsAnimState = time >= 12.0 ? (time < 18.8 ? 'run' : 'idle') : 'frozen'
        rh.yaw = mobLookYawRad(rh.position, actors.worker?.position || [7.0, 5.0, -1.8])
        rh.headYaw = rh.yaw
      }

      let camPos, focus, camLabel, shake = 0
      if (time < 6.4) {
        camLabel = 'CAM-07A // NORTH CUBICLES'
        camPos = [3.2, 8.6, -9.2]
        focus = [-4.5, 6.2, -1.5]
      } else if (time < 13.6) {
        camLabel = 'CAM-07B // PARTITION TOP'
        camPos = [2.6, 8.2, 4.8]
        focus = [actors.recluseTop?.position[0] ?? -4.0, (actors.recluseTop?.position[1] ?? 6.5) + 0.3, actors.recluseTop?.position[2] ?? 1.0]
        shake = time >= 11.2 ? 0.065 : 0.01
      } else {
        camLabel = 'CAM-07C // BREAK EXIT'
        camPos = [11.2, 8.8, 9.8]
        focus = [actors.worker?.position[0] ?? 7.0, 6.0, actors.worker?.position[2] ?? -1.5]
        shake = 0.04
      }
      const ang = camLookWithShake(camPos, focus, time, shake)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel,
        anomalyCaptured: time >= 11.2,
        glitch: cascade >= 2 ? 0.40 : 0.14,
        cue: pickSubtitle(this.cues, time),
      }
    },
  },

  // VHS 04: POWER SUBSTATION (SECTOR 03)
  {
    tapeId: 3,
    code: 'VHS_04',
    shortKey: 'form.ui.vhs.tape.3.short',
    shortFallback: 'POWER_ARC_03',
    titleKey: 'form.ui.vhs.tape.3.title',
    titleFallback: 'SECTOR 03 SUBSTATION // 04:52',
    channel: 'CAM-14 // SECTOR 03',
    dateStamp: '1993-04-02 04:52',
    duration: 19,
    lockTime: 10.6,
    cues: [
      { t: 0.4, end: 5.0, key: 'form.ui.vhs.tape.3.cue0', text: '[04:52:00] SUBSTATION TURBINE & CALIBRATOR STABLE.' },
      { t: 5.3, end: 10.3, key: 'form.ui.vhs.tape.3.cue1', text: 'HIGH-VOLTAGE ARCING ALONG COOLANT TRENCHES!' },
      { t: 10.6, end: 14.8, key: 'form.ui.vhs.tape.3.cue2', text: '[SIGNAL ANOMALY] BREAKER TRIPPED // SURGE DISCHARGE!' },
      { t: 15.0, end: 18.6, key: 'form.ui.vhs.tape.3.cue3', text: 'SIGNAL LOCKED // SUBSTATION COMPROMISED.' },
    ],
    buildStage(ctx) {
      const { world, mobs } = ctx
      const concrete = resolveBlockId('cracked_concrete', resolveBlockId('concrete', 1))
      const bricks = resolveBlockId('bricks', concrete)
      const ceil = resolveBlockId('power_ceiling', concrete)
      const rusted = resolveBlockId('rusted_metal', concrete)
      const hazard = resolveBlockId('hazard_stripe', rusted)
      const pipe = resolveBlockId('pipe', 0)
      const wires = resolveBlockId('hanging_wires', 0)
      const light = resolveBlockId('flashing_light', 0)
      const redLight = resolveBlockId('red_flashing_light', light)
      const rack = resolveBlockId('server_rack', rusted)
      const water = resolveBlockId('water', 0)
      const workstation = resolveBlockId('workstation', rusted)
      const powerBox = resolveBlockId('power_box', hazard)
      const desk = resolveBlockId('desk', rusted)
      const computer = resolveBlockId('computer', desk)
      const chair = resolveBlockId('chair', rusted)

      // Authentic 22x9x22 Substation room (x: -11..10, z: -11..10, yFloor: 4, ceil: 12)
      buildHollowRoom(world, { x0: -11, x1: 10, y0: 4, y1: 12, z0: -11, z1: 10 }, { floor: concrete, wall: bricks, ceil, trim: hazard })
      // Hazard ring & rusted steel calibrator pad in center
      fillBox(world, -3, 4, -3, 1, 4, 1, hazard, 0)
      fillBox(world, -2, 4, -2, 0, 4, 0, rusted, 0)
      // Coolant leak water puddle under north-west pipe drop
      if (water) {
        fillBox(world, -7, 4, 3, -5, 4, 5, water, 0, 0)
        fillBox(world, 4, 4, -7, 6, 4, -5, water, 0, 0)
      }

      // Stamp authentic Power Calibrator Bay & Corner Power Transformers
      stampStageStructure(world, 'power_calibrator_bay', -2, 5, -1, 0)
      stampStageStructure(world, 'power_transformer', -9, 5, -9, 0)
      stampStageStructure(world, 'power_transformer', 7, 5, -9, 0)
      stampStageStructure(world, 'power_transformer', -9, 5, 6, 0)
      stampStageStructure(world, 'power_transformer', 7, 5, 6, 0)

      // Telemetry racks, repair workbench, power box, diagnostic terminal
      if (rack) {
        for (const z of [-2, -1]) {
          safeSetBlock(world, 9, 5, z, rack, 0, 1)
          safeSetBlock(world, 9, 6, z, rack, 0, 1)
          safeSetBlock(world, 9, 7, z, rack, 0, 1)
        }
      }
      if (workstation) safeSetBlock(world, -5, 5, -8, workstation, 0, 0)
      if (powerBox) safeSetBlock(world, -2, 6, -10, powerBox, 0, 0)
      if (desk) safeSetBlock(world, -5, 5, 6, desk, 0, 1)
      if (computer) safeSetBlock(world, -5, 6, 6, computer, 0, 1)
      if (chair) safeSetBlock(world, -4, 5, 6, chair, 0, 3)

      // Overhead industrial pipe bus + leaky vertical drops + hanging wires
      if (pipe) {
        for (let x = -9; x <= 8; x++) {
          safeSetBlock(world, x, 10, -6, pipe, 0, 1)
          safeSetBlock(world, x, 10, 5, pipe, 0, 1)
        }
        for (let y = 9; y <= 11; y++) {
          safeSetBlock(world, -6, y, 5, pipe, 0, 0)
          safeSetBlock(world, 5, y, -6, pipe, 0, 0)
        }
      }
      if (wires) {
        for (const [wx, wz] of [[-4, -3], [3, -2], [-2, 4], [4, 2], [-7, 0]]) {
          safeSetBlock(world, wx, 11, wz, wires, 0, 0)
        }
      }

      // Main white fixtures + corner red emergency lights
      const mainLights = [[-4, -4], [3, -4], [-4, 3], [3, 3], [-1, -2]]
      const redLights = [[-8, -8], [7, -8], [-8, 7], [7, 7]]
      for (const [lx, lz] of mainLights) {
        if (light) safeSetBlock(world, lx, 12, lz, light, 0, 0)
      }
      for (const [rx, rz] of redLights) {
        if (redLight) safeSetBlock(world, rx, 12, rz, redLight, 0, 0)
      }

      const tech = mobs.spawnMob('npc', -2.0, 5.0, -7.8, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI })
      giveNpcWeapon(tech, 'flashlight')

      const surge = mobs.spawnMob('surge', 7.5, 6.2, -6.5, null, { vhsActor: true, yaw: -Math.PI * 0.5, headYaw: -Math.PI * 0.5 })
      const hound = mobs.spawnMob('hound', -7.2, 5.0, 4.2, null, { vhsActor: true, yaw: 0.4, headYaw: 0.4 })

      ctx.actors = { tech, surge, hound }
      ctx.data = { light, redLight, mainLights }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      if (time >= 5.5) {
        ctx.once('vhs3_arc1', () => {
          ctx.triggerSound('electric_spark', { volume: 0.68 })
          ctx.spawnBurst('electrical_spark', [7.2, 8.2, -7.5])
          ctx.spawnBurst('steam_puff', [-6.0, 5.4, 4.5])
        })
      }

      const trip = time >= 10.6
      ctx.syncState('trip', trip, () => {
        for (const [lx, lz] of data.mainLights) {
          safeSetBlock(world, lx, 12, lz, trip ? 0 : data.light, 0, 0)
        }
        if (trip) {
          ctx.triggerSound('power_down', { volume: 0.62 })
          ctx.triggerSound('surge_aggro', { volume: 0.72 })
          ctx.spawnBurst('electrical_spark', [-1.0, 7.2, -0.5])
          ctx.spawnBurst('electrical_spark', [-2.0, 6.2, -9.5])
        }
      })

      if (time >= 13.8) {
        ctx.once('vhs3_shock', () => {
          if (actors.surge) triggerAttack(actors.surge, 0.48)
          if (actors.hound) triggerAttack(actors.hound, 0.42)
          ctx.triggerSound('electric_shock', { volume: 0.72 })
          ctx.triggerSound('surge_attack', { volume: 0.76 })
          ctx.triggerSound('hound_attack', { volume: 0.7 })
          ctx.spawnBurst('strobe_flash', [actors.surge?.position[0] ?? 0, 6.5, actors.surge?.position[2] ?? 0])
          ctx.spawnBurst('electrical_spark', [-6.0, 5.2, 4.0])
        })
      }

      if (actors.tech) {
        const tc = actors.tech
        if (time < 5.6) {
          tc.position[0] = -2.0
          tc.position[2] = easeRange(time, 0.4, 5.0, -7.8, -4.5)
          tc.vhsMoveSpeed = time < 5.0 ? 1.4 : 0
          tc.vhsAnimState = tc.vhsMoveSpeed > 0.2 ? 'walk' : 'idle'
          tc.yaw = mobLookYawRad(tc.position, actors.surge?.position || [6, 6, -6])
          tc.headYaw = tc.yaw
        } else {
          tc.position[0] = easeRange(time, 9.8, 17.0, -2.0, -4.5)
          tc.position[2] = easeRange(time, 9.8, 17.0, -4.5, 5.5)
          tc.vhsMoveSpeed = time >= 9.8 && time < 17.0 ? 4.4 : 0
          tc.vhsAnimState = tc.vhsMoveSpeed > 0.2 ? 'run' : 'idle'
          tc.yaw = mobLookYawRad(tc.position, [-4.5, 5.0, 6.0])
          tc.headYaw = mobLookYawRad(tc.position, actors.surge?.position || [0, 6, 0])
        }
      }

      if (actors.surge) {
        const s = actors.surge
        s.isAggro = time >= 9.5
        s.position[0] = easeRange(time, 3.0, 17.5, 7.5, -2.2) + Math.sin(time * 2.4) * 0.4
        s.position[1] = 6.2 + Math.sin(time * 3.1) * 0.42
        s.position[2] = easeRange(time, 3.0, 17.5, -6.5, 3.5)
        s.vhsMoveSpeed = time >= 3.0 && time < 17.5 ? (time >= 10.6 ? 5.0 : 2.2) : 0
        s.vhsAnimState = time >= 10.6 ? 'run' : (s.vhsMoveSpeed > 0.2 ? 'walk' : 'idle')
        s.yaw = mobLookYawRad(s.position, actors.tech?.position || [-3, 5, 3])
        s.headYaw = s.yaw
      }

      if (actors.hound) {
        const h = actors.hound
        h.isAggro = time >= 10.8
        h.position[0] = easeRange(time, 10.8, 17.2, -7.2, -3.5)
        h.position[2] = easeRange(time, 10.8, 17.2, 4.2, 4.8)
        h.vhsMoveSpeed = time >= 10.8 && time < 17.2 ? 4.8 : 0
        h.vhsAnimState = time >= 10.8 ? (time < 17.2 ? 'run' : 'idle') : 'idle'
        h.yaw = mobLookYawRad(h.position, actors.tech?.position || [-4, 5, 5])
        h.headYaw = h.yaw
      }

      let camPos, focus, camLabel, shake = 0
      if (time < 6.0) {
        camLabel = 'CAM-14A // CALIBRATOR BAY'
        camPos = [8.5, 9.8, 8.2]
        focus = [-1.0, 6.4, -2.0]
      } else if (time < 13.5) {
        camLabel = 'CAM-14B // NORTH BUS'
        camPos = [-8.6, 10.2, -8.2]
        focus = [actors.surge?.position[0] ?? 1.0, actors.surge?.position[1] ?? 6.4, actors.surge?.position[2] ?? -2.0]
        shake = trip ? 0.065 : 0.015
      } else {
        camLabel = 'CAM-14C // COOLANT TRENCH'
        camPos = [8.4, 9.4, -8.2]
        focus = [actors.tech?.position[0] ?? -3.5, 6.0, actors.tech?.position[2] ?? 4.0]
        shake = 0.05
      }
      const ang = camLookWithShake(camPos, focus, time, shake)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel,
        anomalyCaptured: time >= 10.6,
        glitch: trip ? (Math.sin(time * 21) > 0.72 ? 0.54 : 0.28) : 0.12,
        cue: pickSubtitle(this.cues, time),
      }
    },
  },

  // VHS 05: POOLROOMS SECTOR 05
  {
    tapeId: 4,
    code: 'VHS_05',
    shortKey: 'form.ui.vhs.tape.4.short',
    shortFallback: 'POOL_BASIN_05',
    titleKey: 'form.ui.vhs.tape.4.title',
    titleFallback: 'POOLROOMS BASIN 05 // 19:27',
    channel: 'CAM-05 // CERAMIC BASIN B',
    dateStamp: '1993-04-09 19:27',
    duration: 20,
    lockTime: 10.8,
    cues: [
      { t: 0.4, end: 5.2, key: 'form.ui.vhs.tape.4.cue0', text: '[19:27:05] CERAMIC BASIN WATER LEVEL NOMINAL.' },
      { t: 5.5, end: 10.5, key: 'form.ui.vhs.tape.4.cue1', text: 'ACOUSTIC ECHO DETECTED BEHIND TILE COLONNADE.' },
      { t: 10.8, end: 15.0, key: 'form.ui.vhs.tape.4.cue2', text: '[SIGNAL ANOMALY] LINE OF SIGHT BROKEN — ANGEL ADVANCING!' },
      { t: 15.2, end: 19.6, key: 'form.ui.vhs.tape.4.cue3', text: 'SIGNAL LOCKED // WINGED ENTITIES ON WALKWAY.' },
    ],
    buildStage(ctx) {
      const { world, mobs } = ctx
      const wTile = resolveBlockId('white_tile', 1)
      const tealTile = resolveBlockId('teal_tile', resolveBlockId('blue_tile', wTile))
      const blueTile = resolveBlockId('blue_tile', tealTile)
      const pillar = resolveBlockId('pillar', wTile)
      const water = resolveBlockId('water', 0)
      const poolLight = resolveBlockId('pool_light', resolveBlockId('flashing_light', 0))
      const light = resolveBlockId('flashing_light', poolLight)
      const divingBoard = resolveBlockId('diving_board', tealTile)
      const lifebuoy = resolveBlockId('lifebuoy', 0)
      const lounger = resolveBlockId('pool_lounger', 0)
      const door = resolveBlockId('wooden_door', 0)

      // Outer 22x10x24 Poolrooms chamber (x: -10..11, z: -11..12, ceil: 12)
      buildHollowRoom(world, { x0: -10, x1: 11, y0: 4, y1: 12, z0: -11, z1: 12 }, { floor: wTile, wall: wTile, ceil: wTile, trim: tealTile })
      // Waterline dado tile trim (y=5) around perimeter
      fillBox(world, -9, 5, -10, 10, 5, -10, tealTile, 0)
      fillBox(world, -9, 5, 11, 10, 5, 11, tealTile, 0)

      // Recessed ceramic pool basins on West & East flanking central dry bridge (x: -1..2)
      if (water) {
        fillBox(world, -8, 2, -8, -2, 2, 9, wTile, 0)
        fillBox(world, -8, 3, -8, -2, 4, 9, water, 0, 0)
        fillBox(world, 3, 2, -8, 9, 2, 9, wTile, 0)
        fillBox(world, 3, 3, -8, 9, 4, 9, water, 0, 0)
        // Underwater pool lights
        if (poolLight) {
          safeSetBlock(world, -5, 2, -4, poolLight, 0, 0)
          safeSetBlock(world, -5, 2, 5, poolLight, 0, 0)
          safeSetBlock(world, 6, 2, -4, poolLight, 0, 0)
          safeSetBlock(world, 6, 2, 5, poolLight, 0, 0)
        }
      }
      // Central tiled bridge walkway + blue edge curbs
      fillBox(world, -1, 4, -10, 2, 4, 11, wTile, 0)
      fillBox(world, -1, 4, -8, -1, 4, 9, blueTile, 0)
      fillBox(world, 2, 4, -8, 2, 4, 9, blueTile, 0)

      // 4 Tall Tile Colonnade Pillars + Diving Board + Lifebuoy + Loungers + Locker Door
      for (const [px, pz] of [[-1, -5], [2, -5], [-1, 6], [2, 6]]) {
        fillBox(world, px, 5, pz, px, 11, pz, pillar, 0)
      }
      if (divingBoard) safeSetBlock(world, -2, 5, 0, divingBoard, 0, 3)
      if (lifebuoy) {
        safeSetBlock(world, 2, 6, -5, lifebuoy, 0, 1)
        safeSetBlock(world, -1, 6, 6, lifebuoy, 0, 3)
      }
      if (lounger) {
        safeSetBlock(world, -9, 5, -9, lounger, 0, 0)
        safeSetBlock(world, 10, 5, -9, lounger, 0, 0)
      }
      if (door) placeDoor(world, 0, 4, -11, door, 0, false)

      // Ceiling skylights
      const skyLights = [[-5, -4], [6, -4], [0, 0], [-5, 5], [6, 5], [0, 8]]
      for (const [lx, lz] of skyLights) {
        if (light) safeSetBlock(world, lx, 12, lz, light, 0, 0)
      }

      const walker = mobs.spawnMob('npc', 0.5, 5.0, -8.5, null, { vhsActor: true, yaw: 0, headYaw: 0 })
      giveNpcWeapon(walker, 'flashlight')

      const angel1 = mobs.spawnMob('angel', 3.4, 5.0, 9.8, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI, vhsAnimState: 'frozen', isFrozen: true })
      const angel2 = mobs.spawnMob('angel', -3.0, 5.0, 9.8, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI, vhsAnimState: 'frozen', isFrozen: true })

      ctx.actors = { walker, angel1, angel2 }
      ctx.data = { light, skyLights, door }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      const lightsDim = time >= 10.6 && time <= 14.2
      ctx.syncState('lightsDim', lightsDim, () => {
        for (let i = 0; i < data.skyLights.length; i++) {
          const [lx, lz] = data.skyLights[i]
          safeSetBlock(world, lx, 12, lz, (lightsDim && (i % 2 === 0)) ? 0 : data.light, 0, 0)
        }
        if (lightsDim) {
          ctx.triggerSound('power_down', { volume: 0.45 })
          ctx.spawnBurst('steam_puff', [0.5, 5.2, 2.0])
        }
      })

      if (time >= 10.8) {
        ctx.once('vhs4_angel_unfreeze', () => {
          ctx.triggerSound('angel_hurt', { volume: 0.65, pitch: 0.72 })
          if (actors.angel1) triggerAttack(actors.angel1, 0.5)
        })
      }
      if (time >= 14.6) {
        ctx.once('vhs4_angel_strike', () => {
          if (actors.angel1) triggerAttack(actors.angel1, 0.5)
          if (actors.angel2) triggerAttack(actors.angel2, 0.5)
          ctx.triggerSound('angel_hurt', { volume: 0.78, pitch: 0.85 })
          ctx.spawnBurst('glass_shatter', [0.5, 6.2, -1.0])
          setDoorOpen(world, 0, 4, -11, data.door, true)
          ctx.triggerSound('door_open', { volume: 0.62 })
        })
      }

      if (actors.walker) {
        const w = actors.walker
        if (time < 5.6) {
          w.position[0] = 0.5
          w.position[2] = easeRange(time, 0.4, 5.5, -8.5, -0.5)
          w.vhsMoveSpeed = 1.6
          w.vhsAnimState = 'walk'
          w.yaw = 0
          w.headYaw = 0
        } else if (time < 10.8) {
          w.position[0] = 0.5
          w.position[2] = -0.5
          w.vhsMoveSpeed = 0
          w.vhsAnimState = 'idle'
          w.yaw = time < 8.5 ? 0 : Math.PI * 0.45
          w.headYaw = w.yaw
        } else {
          w.position[0] = 0.5
          w.position[2] = easeRange(time, 10.8, 18.8, -0.5, -10.0)
          w.vhsMoveSpeed = time < 18.8 ? 4.9 : 0
          w.vhsAnimState = time < 18.8 ? 'run' : 'idle'
          w.yaw = Math.PI
          w.headYaw = time < 14.0 ? 0 : Math.PI
        }
      }

      // Angels creep only on blind / dark beats!
      if (actors.angel1) {
        const a = actors.angel1
        if (time < 5.8) {
          a.isFrozen = true
          a.vhsMoveSpeed = 0
          a.vhsAnimState = 'frozen'
        } else if (time < 8.4) {
          a.isFrozen = false
          a.position[0] = easeRange(time, 5.8, 8.2, 3.4, 1.1)
          a.position[2] = easeRange(time, 5.8, 8.2, 9.8, 4.0)
          a.vhsMoveSpeed = 2.6
          a.vhsAnimState = 'walk'
          a.yaw = mobLookYawRad(a.position, actors.walker?.position || [0.5, 5, -0.5])
          a.headYaw = a.yaw
        } else if (time < 10.8) {
          a.isFrozen = true
          a.vhsMoveSpeed = 0
          a.vhsAnimState = 'frozen'
        } else {
          a.isFrozen = false
          a.position[0] = easeRange(time, 10.8, 18.5, 1.1, 0.7)
          a.position[2] = easeRange(time, 10.8, 18.5, 4.0, -7.8)
          a.vhsMoveSpeed = time < 18.5 ? 4.5 : 0
          a.vhsAnimState = 'walk'
          a.yaw = mobLookYawRad(a.position, actors.walker?.position || [0.5, 5, -9.0])
          a.headYaw = a.yaw
        }
      }

      if (actors.angel2) {
        const a2 = actors.angel2
        if (time < 11.2) {
          a2.isFrozen = true
          a2.vhsMoveSpeed = 0
          a2.vhsAnimState = 'frozen'
        } else {
          a2.isFrozen = false
          a2.position[0] = easeRange(time, 11.2, 18.8, -3.0, -0.1)
          a2.position[2] = easeRange(time, 11.2, 18.8, 9.8, -4.5)
          a2.vhsMoveSpeed = 4.2
          a2.vhsAnimState = 'walk'
          a2.yaw = mobLookYawRad(a2.position, actors.walker?.position || [0.5, 5, -9.0])
          a2.headYaw = a2.yaw
        }
      }

      let camPos, focus, camLabel, shake = 0
      if (time < 5.7) {
        camLabel = 'CAM-05A // POOL GALLERY'
        camPos = [-8.6, 10.2, -9.0]
        focus = [0.5, 5.5, 0.5]
      } else if (time < 13.5) {
        camLabel = 'CAM-05B // COLONNADE EAST'
        camPos = [8.6, 7.2, 9.2]
        focus = [0.5, 6.2, easeRange(time, 5.7, 13.5, 3.0, 0.0)]
        shake = time >= 10.8 ? 0.05 : 0.008
      } else {
        camLabel = 'CAM-05C // NORTH EXIT'
        camPos = [-8.5, 8.6, 8.5]
        focus = [actors.walker?.position[0] ?? 0.5, 6.0, actors.walker?.position[2] ?? -4.0]
        shake = 0.04
      }
      const ang = camLookWithShake(camPos, focus, time, shake)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel,
        anomalyCaptured: time >= 10.8,
        glitch: lightsDim ? 0.44 : (time >= 14.5 ? 0.34 : 0.13),
        cue: pickSubtitle(this.cues, time),
      }
    },
  },

  // VHS 06: SECTOR 06 BANQUET
  {
    tapeId: 5,
    code: 'VHS_06',
    shortKey: 'form.ui.vhs.tape.5.short',
    shortFallback: 'BANQUET_CAM_09',
    titleKey: 'form.ui.vhs.tape.5.title',
    titleFallback: 'PARTY HALL B // 15:08',
    channel: 'CAM-09 // SECTOR 06 BANQUET',
    dateStamp: '1993-04-14 15:08',
    duration: 19,
    lockTime: 10.6,
    cues: [
      { t: 0.4, end: 5.0, key: 'form.ui.vhs.tape.5.cue0', text: '[15:08:11] PARTY BANQUET HALLWAY STANDBY.' },
      { t: 5.3, end: 10.3, key: 'form.ui.vhs.tape.5.cue1', text: 'AUDIO: CALLIOPE CHIMES & BALLOON RUPTURE NEAR STAGE.' },
      { t: 10.6, end: 14.6, key: 'form.ui.vhs.tape.5.cue2', text: '[SIGNAL ANOMALY] HOSTILE PARTYGOERS CLOSING IN!' },
      { t: 14.8, end: 18.6, key: 'form.ui.vhs.tape.5.cue3', text: 'SIGNAL LOCKED // DO NOT FOLLOW BALLOONS PAST STAGE.' },
    ],
    buildStage(ctx) {
      const { world, mobs } = ctx
      const pFloor = resolveBlockId('party_floor', resolveBlockId('yellow_floor', 1))
      const pCheck = resolveBlockId('party_checkered_floor', pFloor)
      const pWall = resolveBlockId('party_wall', resolveBlockId('yellow_wall', 2))
      const pCeil = resolveBlockId('party_ceiling', pWall)
      const pink = resolveBlockId('pink_concrete', pWall)
      const blue = resolveBlockId('blue_concrete', pWall)
      const lime = resolveBlockId('lime_concrete', pWall)
      const yellow = resolveBlockId('yellow_concrete', pWall)
      const slab = resolveBlockId('oak_slab', pFloor)
      const giftBox = resolveBlockId('gift_box', 0)
      const bunting = resolveBlockId('party_bunting', 0)
      const confettiLight = resolveBlockId('confetti_light', resolveBlockId('flashing_light', 0))
      const pinkLight = resolveBlockId('pink_flashing_light', confettiLight)
      const redLight = resolveBlockId('red_flashing_light', pinkLight)
      const arcade = resolveBlockId('arcade_machine', 0)

      // 24x8x24 Party Banquet Hall (x: -11..12, z: -11..12, ceil: 10)
      buildHollowRoom(world, { x0: -11, x1: 12, y0: 4, y1: 10, z0: -11, z1: 12 }, { floor: pFloor, wall: pWall, ceil: pCeil, trim: pink })
      // Checkered center walkway aisle
      fillBox(world, -2, 4, -10, 3, 4, 11, pCheck, 0)
      // Multi-color wainscot stripes along perimeter
      for (let x = -10; x <= 11; x++) {
        const stripe = [pink, blue, lime, yellow][(x + 16) & 3]
        safeSetBlock(world, x, 5, -11, stripe, 0, 0)
        safeSetBlock(world, x, 5, 12, stripe, 0, 0)
      }
      // Colored striped interior pillars
      for (const [px, pz, c1, c2] of [[-6, -4, pink, yellow], [7, -4, blue, lime], [-6, 5, lime, pink], [7, 5, yellow, blue]]) {
        for (let y = 5; y <= 9; y++) {
          safeSetBlock(world, px, y, pz, (y & 1) === 0 ? c1 : c2, 0, 0)
        }
      }
      // Raised Party Stage at North (z: -10..-6, x: -4..5) + oak slab steps
      fillBox(world, -4, 5, -10, 5, 5, -7, pink, 0)
      fillBox(world, -4, 5, -6, 5, 5, -6, slab, 0)
      if (arcade) {
        safeSetBlock(world, 10, 5, -9, arcade, 0, 1)
        safeSetBlock(world, 10, 6, -9, arcade, 0, 9)
      }

      // Stamp authentic Banquet & Snack Tables
      stampStageStructure(world, 'party_table', -2, 5, 1, 0)
      stampStageStructure(world, 'party_snack_table', -9, 5, 2, 0)
      stampStageStructure(world, 'party_snack_table', 6, 5, 2, 0)
      if (giftBox) {
        safeSetBlock(world, -1, 6, 2, giftBox, 0, 0)
        safeSetBlock(world, 2, 6, 2, giftBox, 0, 1)
        safeSetBlock(world, 0, 6, -8, giftBox, 0, 2)
      }
      if (bunting) {
        for (let x = -5; x <= 6; x += 2) {
          safeSetBlock(world, x, 9, -5, bunting, 0, 0)
          safeSetBlock(world, x, 9, 5, bunting, 0, 0)
        }
      }

      const lightClusters = [[-5, -5], [-4, -5], [5, -5], [6, -5], [-5, 6], [-4, 6], [5, 6], [6, 6], [0, 1], [1, 1]]
      for (const [lx, lz] of lightClusters) {
        if (confettiLight) safeSetBlock(world, lx, 10, lz, confettiLight, 0, 0)
      }

      // Floating Balloons + Wanderer NPC + 3 Partygoers
      const b1 = mobs.spawnMob('balloon', -1.8, 6.2, 2.2, null, { vhsActor: true, vhsOnGround: false })
      const b2 = mobs.spawnMob('balloon', 2.4, 6.4, 2.6, null, { vhsActor: true, vhsOnGround: false })
      const b3 = mobs.spawnMob('balloon', 0.5, 6.6, -7.2, null, { vhsActor: true, vhsOnGround: false })
      const victim = mobs.spawnMob('npc', 0.5, 5.0, 9.5, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI })
      giveNpcWeapon(victim, 'flashlight')

      const pg1 = mobs.spawnMob('partygoer', 0.5, 6.0, -8.0, null, { vhsActor: true, yaw: 0, headYaw: 0 })
      const pg2 = mobs.spawnMob('partygoer', -8.2, 5.0, -2.5, null, { vhsActor: true, yaw: 0.4, headYaw: 0.4 })
      const pg3 = mobs.spawnMob('partygoer', 8.5, 5.0, -2.5, null, { vhsActor: true, yaw: -0.4, headYaw: -0.4 })

      ctx.actors = { b1, b2, b3, victim, pg1, pg2, pg3 }
      ctx.data = { confettiLight, pinkLight, redLight, lightClusters }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      if (time >= 5.5) {
        ctx.once('vhs5_pop', () => {
          ctx.triggerSound('balloon_pop', { volume: 0.72 })
          ctx.spawnBurst('confetti_explosion', [-1.8, 7.0, 2.2])
        })
      }

      const raid = time >= 10.6
      ctx.syncState('raid', raid, () => {
        for (let i = 0; i < data.lightClusters.length; i++) {
          const [lx, lz] = data.lightClusters[i]
          const blk = raid
            ? ((i & 1) === 0 ? data.redLight : data.pinkLight)
            : data.confettiLight
          safeSetBlock(world, lx, 10, lz, blk, 0, 0)
        }
        if (raid) {
          ctx.triggerSound('partygoer_aggro', { volume: 0.78 })
          ctx.triggerSound('party_launcher_explode', { volume: 0.65 })
          ctx.spawnBurst('confetti_blast', [0.5, 6.8, -6.5])
          ctx.spawnBurst('confetti_explosion', [2.4, 7.2, 2.6])
        }
      })

      if (time >= 13.8) {
        ctx.once('vhs5_attack', () => {
          triggerAttack(actors.pg1, 0.48)
          triggerAttack(actors.pg2, 0.48)
          ctx.triggerSound('partygoer_attack', { volume: 0.8 })
          ctx.spawnBurst('confetti_explosion', [0.5, 6.2, 4.5])
        })
      }

      // Gently bobbing balloons
      for (const [b, bx, bz, phase] of [[actors.b1, -1.8, 2.2, 0], [actors.b2, 2.4, 2.6, 2.1], [actors.b3, 0.5, -7.2, 4.0]]) {
        if (!b) continue
        b.position[0] = bx + Math.sin(time * 1.4 + phase) * 0.25
        b.position[1] = (b === actors.b3 ? 6.9 : 6.2) + Math.cos(time * 1.9 + phase) * 0.22
        b.position[2] = bz + Math.cos(time * 1.1 + phase) * 0.25
        b.vhsAnimState = 'idle'
      }

      if (actors.victim) {
        const v = actors.victim
        if (time < 5.6) {
          v.position[0] = 0.5
          v.position[2] = easeRange(time, 0.4, 5.4, 9.5, 4.8)
          v.vhsMoveSpeed = 1.6
          v.vhsAnimState = 'walk'
          v.yaw = Math.PI
          v.headYaw = Math.PI
        } else if (time < 10.6) {
          v.position[0] = 0.5
          v.position[2] = 4.8
          v.vhsMoveSpeed = 0
          v.vhsAnimState = 'idle'
          v.yaw = Math.PI
          v.headYaw = Math.PI + Math.sin(time * 2.5) * 0.35
        } else {
          v.position[0] = easeRange(time, 10.6, 17.8, 0.5, -8.5)
          v.position[2] = easeRange(time, 10.6, 17.8, 4.8, 10.2)
          v.vhsMoveSpeed = time < 17.8 ? 5.2 : 0
          v.vhsAnimState = time < 17.8 ? 'run' : 'idle'
          v.yaw = mobLookYawRad(v.position, [-8.5, 5.0, 10.2])
          v.headYaw = v.yaw
        }
      }

      // Stage Partygoer drops off stage and switches into creepy chase (`run` -> `animation.partygoer_creepy.chase`)
      if (actors.pg1) {
        const p = actors.pg1
        if (time < 5.6) {
          p.position[0] = 0.5
          p.position[1] = 6.0
          p.position[2] = -8.0
          p.vhsMoveSpeed = 0
          p.vhsAnimState = 'idle'
          p.yaw = 0
          p.headYaw = 0
        } else if (time < 10.6) {
          p.position[0] = 0.5
          p.position[1] = easeRange(time, 7.0, 8.2, 6.0, 5.0)
          p.position[2] = easeRange(time, 5.6, 10.5, -8.0, -3.2)
          p.vhsMoveSpeed = 1.6
          p.vhsAnimState = 'walk'
          p.yaw = mobLookYawRad(p.position, actors.victim?.position || [0.5, 5.0, 4.8])
          p.headYaw = p.yaw
        } else {
          p.isAggro = true
          p.position[1] = 5.0
          p.position[0] = easeRange(time, 10.6, 18.0, 0.5, -4.5)
          p.position[2] = easeRange(time, 10.6, 18.0, -3.2, 8.5)
          p.vhsMoveSpeed = time < 18.0 ? 5.6 : 0
          p.vhsAnimState = time < 18.0 ? 'run' : 'idle'
          p.yaw = mobLookYawRad(p.position, actors.victim?.position || [-7.0, 5.0, 9.5])
          p.headYaw = p.yaw
        }
      }

      for (const [pg, sx, sz] of [[actors.pg2, -8.2, -2.5], [actors.pg3, 8.5, -2.5]]) {
        if (!pg) continue
        if (time < 9.5) {
          pg.position[0] = sx
          pg.position[2] = sz
          pg.vhsMoveSpeed = 0
          pg.vhsAnimState = 'idle'
          pg.yaw = mobLookYawRad(pg.position, [0.5, 5.0, 4.8])
          pg.headYaw = pg.yaw
        } else {
          pg.isAggro = time >= 10.6
          pg.position[0] = easeRange(time, 9.5, 18.0, sx, sx * 0.25)
          pg.position[2] = easeRange(time, 9.5, 18.0, sz, 7.6)
          pg.vhsMoveSpeed = time < 10.6 ? 2.2 : 5.2
          pg.vhsAnimState = time < 10.6 ? 'walk' : 'run'
          pg.yaw = mobLookYawRad(pg.position, actors.victim?.position || [-6.0, 5.0, 9.0])
          pg.headYaw = pg.yaw
        }
      }

      let camPos, focus, camLabel, shake = 0
      if (time < 5.5) {
        camLabel = 'CAM-09A // STAGE OVERLOOK'
        camPos = [-9.6, 8.8, -9.4]
        focus = [0.5, 6.0, 2.0]
      } else if (time < 13.0) {
        camLabel = 'CAM-09B // CAKE TABLE'
        camPos = [9.5, 7.6, 9.5]
        focus = [0.5, 6.0, -2.0]
        shake = raid ? 0.055 : 0.01
      } else {
        camLabel = 'CAM-09C // SOUTH AISLE'
        camPos = [-9.5, 8.8, 10.2]
        focus = [actors.pg1?.position[0] ?? -1.5, 6.0, actors.pg1?.position[2] ?? 4.5]
        shake = 0.048
      }
      const ang = camLookWithShake(camPos, focus, time, shake)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel,
        anomalyCaptured: time >= 10.6,
        glitch: raid ? 0.42 : 0.14,
        cue: pickSubtitle(this.cues, time),
      }
    },
  },

  // VHS 07: SECTOR 01 RED ARTERY & WARDEN
  {
    tapeId: 6,
    code: 'VHS_07',
    shortKey: 'form.ui.vhs.tape.6.short',
    shortFallback: 'WARDEN_ALARM',
    titleKey: 'form.ui.vhs.tape.6.title',
    titleFallback: 'SECTOR 01 ARTERY // HEAT 35%',
    channel: 'CAM-RED // SECTOR 01 TRIAGE',
    dateStamp: '1993-04-21 00:00',
    duration: 20,
    lockTime: 10.8,
    cues: [
      { t: 0.4, end: 4.8, key: 'form.ui.vhs.tape.6.cue0', text: '[00:00:03] SECTOR 01 SIREN HEAT EXCEEDED 35%.' },
      { t: 5.0, end: 10.5, key: 'form.ui.vhs.tape.6.cue1', text: 'CRIMSON WARDEN DEPLOYED ALONG GRATE TRENCH!' },
      { t: 10.8, end: 15.2, key: 'form.ui.vhs.tape.6.cue2', text: '[SIGNAL ANOMALY] STROBE FLARE DISCHARGE // RED BLACKOUT!' },
      { t: 15.4, end: 19.6, key: 'form.ui.vhs.tape.6.cue3', text: 'SIGNAL LOCKED // QUARANTINE AIRLOCK SEALED.' },
    ],
    buildStage(ctx) {
      const { world, mobs } = ctx
      const rFloor = resolveBlockId('red_floor', resolveBlockId('bricks', 1))
      const rWall = resolveBlockId('red_wall', rFloor)
      const rCeil = resolveBlockId('red_ceiling', rWall)
      const rLight = resolveBlockId('red_flashing_light', resolveBlockId('flashing_light', 0))
      const trimWall = resolveBlockId('red_trim_wall', rWall)
      const pipePanel = resolveBlockId('red_pipe_panel', trimWall)
      const grate = resolveBlockId('red_grate', rFloor)
      const hazard = resolveBlockId('hazard_stripe', trimWall)
      const rubble = resolveBlockId('red_rubble', rWall)
      const relay = resolveBlockId('red_bypass_relay', hazard)
      const cabinet = resolveBlockId('triage_cabinet', trimWall)
      const pipe = resolveBlockId('pipe', 0)
      const wires = resolveBlockId('hanging_wires', 0)
      const water = resolveBlockId('water', 0)
      const airlock = resolveBlockId('locked_door', resolveBlockId('wooden_door', 0))

      // Deep Sector 01 Crimson Artery Corridor (x: -5..5, z: -13..24, yFloor: 4, ceil: 11)
      buildHollowRoom(world, { x0: -5, x1: 5, y0: 4, y1: 11, z0: -13, z1: 24 }, { floor: rFloor, wall: rWall, ceil: rCeil, trim: trimWall })
      // Recessed grate floor trench running down the center over pipes & coolant water (generateRedColumn motif)
      fillBox(world, -1, 2, -11, 1, 2, 22, rFloor, 0)
      if (water) fillBox(world, -1, 3, -11, 1, 3, 22, water, 0, 0)
      if (pipe) {
        for (let z = -11; z <= 22; z++) safeSetBlock(world, 0, 3, z, pipe, 0, 2)
      }
      fillBox(world, -1, 4, -11, 1, 4, 22, grate, 0)

      // Crimson wall ribs, pipe panels, & overhead emergency pipes/wires
      for (let z = -10; z <= 20; z += 5) {
        fillBox(world, -5, 5, z, -5, 10, z, pipePanel, 0)
        fillBox(world, 5, 5, z, 5, 10, z, pipePanel, 0)
        if (wires) {
          safeSetBlock(world, -2, 10, z + 1, wires, 0, 0)
          safeSetBlock(world, 2, 10, z + 1, wires, 0, 0)
        }
      }
      if (pipe) {
        for (let z = -12; z <= 22; z++) {
          safeSetBlock(world, -4, 9, z, pipe, 0, 2)
          safeSetBlock(world, 4, 9, z, pipe, 0, 2)
        }
      }

      // Collapse rubble mound at far north end + Bypass Relay + Triage Cabinet
      if (rubble) {
        fillBox(world, -4, 5, 18, -2, 6, 22, rubble, 0)
        fillBox(world, 2, 5, 19, 4, 5, 22, rubble, 0)
      }
      if (relay) safeSetBlock(world, -4, 6, 3, relay, 0, 3)
      if (cabinet) safeSetBlock(world, 4, 5, 1, cabinet, 0, 1)

      // South Quarantine Airlock Frame (z=-6) with hazard stripes + locked_door
      fillBox(world, -4, 5, -6, -1, 8, -6, hazard, 0)
      fillBox(world, 1, 5, -6, 4, 8, -6, hazard, 0)
      fillBox(world, -1, 7, -6, 1, 10, -6, trimWall, 0)
      fillBox(world, 0, 5, -6, 0, 6, -6, 0, 0)
      if (airlock) placeDoor(world, 0, 4, -6, airlock, 0, true)

      const alarmLights = [[-2, 16], [2, 16], [-2, 8], [2, 8], [-2, 0], [2, 0], [0, -9]]
      for (const [lx, lz] of alarmLights) {
        if (rLight) safeSetBlock(world, lx, 11, lz, rLight, 0, 0)
      }

      const runner = mobs.spawnMob('npc', 0.5, 5.0, 4.0, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI })
      giveNpcWeapon(runner, 'pistol')
      const warden = mobs.spawnMob('warden', 0.5, 5.0, 19.5, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI })
      const hound = mobs.spawnMob('hound', -2.4, 5.0, 16.0, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI })

      ctx.actors = { runner, warden, hound }
      ctx.data = { rLight, alarmLights, airlock }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      if (time >= 0.8) {
        ctx.once('vhs6_siren', () => {
          ctx.triggerSound('red_siren_pulse', { volume: 0.65 })
        })
      }
      if (time >= 5.2) {
        ctx.once('vhs6_warden_roar', () => {
          ctx.triggerSound('warden_aggro', { volume: 0.78 })
          ctx.triggerSound('hound_aggro', { volume: 0.64 })
        })
      }
      if (time >= 8.4) {
        ctx.once('vhs6_runner_shot', () => {
          if (actors.runner) {
            actors.runner.gunShootAnimTimer = 0.22
            ctx.spawnBurst('muzzle_flash', [actors.runner.position[0], 6.4, actors.runner.position[2] + 0.6])
            ctx.spawnBurst('gun_smoke', [actors.runner.position[0], 6.4, actors.runner.position[2] + 0.8])
          }
          ctx.triggerSound('pistol_shoot', { volume: 0.74 })
        })
      }

      // 10.8s Anomaly Beat: Strobe flare stun + red blackout!
      if (time >= 10.8) {
        ctx.once('vhs6_strobe', () => {
          ctx.triggerSound('strobe_flare', { volume: 0.78 })
          ctx.triggerSound('warden_stun', { volume: 0.72 })
          ctx.spawnBurst('strobe_flash', [0.5, 6.2, 6.0])
          ctx.spawnBurst('smoke_puff', [0.5, 6.0, 6.0])
        })
      }

      const blackout = time >= 11.4 && time < 15.0
      ctx.syncState('blackout', blackout, () => {
        for (let i = 0; i < data.alarmLights.length; i++) {
          const [lx, lz] = data.alarmLights[i]
          safeSetBlock(world, lx, 11, lz, blackout && i >= 2 && i <= 5 ? 0 : data.rLight, 0, 0)
        }
        if (blackout) {
          ctx.triggerSound('red_blackout', { volume: 0.62 })
          ctx.spawnBurst('electrical_spark', [-4.0, 6.5, 3.0])
        }
      })

      if (time >= 15.6) {
        ctx.once('vhs6_seal', () => {
          setDoorOpen(world, 0, 4, -6, data.airlock, false)
          ctx.triggerSound('door_close', { volume: 0.76 })
          ctx.triggerSound('warden_attack', { volume: 0.82 })
          if (actors.warden) triggerAttack(actors.warden, 0.5)
        })
      }

      if (actors.runner) {
        const rn = actors.runner
        if (time < 5.0) {
          rn.position[0] = 0.5
          rn.position[2] = easeRange(time, 0.4, 4.8, 10.0, 2.5)
          rn.vhsMoveSpeed = 4.5
          rn.vhsAnimState = 'run'
          rn.yaw = Math.PI
          rn.headYaw = Math.PI
        } else if (time < 11.2) {
          rn.position[0] = 0.5
          rn.position[2] = 2.5
          rn.vhsMoveSpeed = 0
          rn.vhsAnimState = 'idle'
          rn.yaw = 0
          rn.headYaw = 0
        } else {
          rn.position[0] = 0.5
          rn.position[2] = easeRange(time, 11.2, 16.5, 2.5, -10.5)
          rn.vhsMoveSpeed = time < 16.5 ? 5.6 : 0
          rn.vhsAnimState = time < 16.5 ? 'run' : 'idle'
          rn.yaw = Math.PI
          rn.headYaw = Math.PI
        }
      }

      if (actors.warden) {
        const wd = actors.warden
        if (time < 5.0) {
          wd.position[0] = 0.5
          wd.position[2] = 19.5
          wd.vhsMoveSpeed = 0
          wd.vhsAnimState = 'idle'
          wd.yaw = Math.PI
          wd.headYaw = Math.PI
        } else if (time < 10.8) {
          wd.isAggro = true
          wd.position[0] = 0.5
          wd.position[2] = easeRange(time, 5.0, 10.7, 19.5, 8.2)
          wd.vhsMoveSpeed = 4.4
          wd.vhsAnimState = 'run'
          wd.yaw = Math.PI
          wd.headYaw = Math.PI
        } else if (time < 13.0) {
          // Strobe flare stun!
          wd.isFrozen = true
          wd.vhsMoveSpeed = 0
          wd.vhsAnimState = 'frozen'
        } else {
          wd.isFrozen = false
          wd.isAggro = true
          wd.position[0] = 0.5
          wd.position[2] = easeRange(time, 13.0, 18.6, 8.2, -4.6)
          wd.vhsMoveSpeed = time < 18.6 ? 5.5 : 0
          wd.vhsAnimState = time < 18.6 ? 'run' : 'idle'
          wd.yaw = Math.PI
          wd.headYaw = Math.PI
        }
      }

      if (actors.hound) {
        const hd = actors.hound
        hd.isAggro = time >= 5.0
        hd.position[0] = -2.2
        hd.position[2] = time < 10.8
          ? easeRange(time, 5.0, 10.7, 16.0, 9.0)
          : easeRange(time, 12.2, 18.5, 9.0, -4.2)
        hd.vhsMoveSpeed = (time >= 5.0 && time < 10.7) || (time >= 12.2 && time < 18.5) ? 4.8 : 0
        hd.vhsAnimState = hd.vhsMoveSpeed > 0.2 ? 'run' : 'idle'
        hd.yaw = Math.PI
        hd.headYaw = Math.PI
      }

      let camPos, focus, camLabel, shake = 0.015
      if (time < 5.6) {
        camLabel = 'CAM-RED-A // ARTERY NORTH'
        camPos = [-4.0, 9.6, 1.5]
        focus = [0.5, 6.4, 14.0]
      } else if (time < 14.2) {
        camLabel = 'CAM-RED-B // GRATE TRENCH'
        camPos = [3.9, 8.8, -4.0]
        focus = [0.5, 6.4, actors.warden?.position[2] ?? 8.2]
        shake = time >= 10.8 && time <= 12.0 ? 0.095 : 0.03
      } else {
        camLabel = 'CAM-RED-C // AIRLOCK SEAL'
        camPos = [-3.8, 9.2, -11.4]
        focus = [0.5, 6.2, -5.0]
        shake = 0.06
      }
      const ang = camLookWithShake(camPos, focus, time, shake)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel,
        anomalyCaptured: time >= 10.8,
        glitch: blackout ? 0.62 : (time >= 15.4 ? 0.45 : 0.20),
        cue: pickSubtitle(this.cues, time),
      }
    },
  },

  // VHS 08: SECURITY MATRIX BUNKER
  {
    tapeId: 7,
    code: 'VHS_08',
    shortKey: 'form.ui.vhs.tape.7.short',
    shortFallback: 'SECURITY_FINAL',
    titleKey: 'form.ui.vhs.tape.7.title',
    titleFallback: 'SECURITY BUNKER 01 // BREACH',
    channel: 'CAM-SEC // MATRIX BUNKER 01',
    dateStamp: '1993-05-03 02:19',
    duration: 21,
    lockTime: 11.4,
    cues: [
      { t: 0.5, end: 5.2, key: 'form.ui.vhs.tape.7.cue0', text: '[02:19:00] SECURITY MATRIX PANEL TELEMETRY STANDBY.' },
      { t: 5.5, end: 11.0, key: 'form.ui.vhs.tape.7.cue1', text: 'BREACH ALERT: SOUTH HOTEL PORTAL CONDUITS RUPTURED!' },
      { t: 11.4, end: 15.8, key: 'form.ui.vhs.tape.7.cue2', text: '[SIGNAL ANOMALY] HOLLOW MAW INSIDE COMMAND BUNKER!' },
      { t: 16.0, end: 20.6, key: 'form.ui.vhs.tape.7.cue3', text: 'SIGNAL LOCKED // ALL 8 MATRIX KEYS REQUIRED.' },
    ],
    buildStage(ctx) {
      const { world, mobs } = ctx
      const floor = resolveBlockId('security_floor', 1)
      const wall = resolveBlockId('security_wall', 2)
      const ceil = resolveBlockId('security_ceiling', wall)
      const trim = resolveBlockId('security_trim', wall)
      const light = resolveBlockId('flashing_light', 0)
      const redLight = resolveBlockId('red_flashing_light', light)
      const rack = resolveBlockId('server_rack', trim)
      const pipe = resolveBlockId('pipe', 0)
      const wires = resolveBlockId('hanging_wires', 0)
      const consoleBlk = resolveBlockId('override_console', trim)
      const chest = resolveBlockId('chest', trim)
      const hWall = resolveBlockId('hotel_wall', wall)
      const hCarpet = resolveBlockId('hotel_carpet', floor)

      // Authentic 21x9x21 Security Bunker (x: -10..10, z: -10..10, yFloor: 4, ceil: 12)
      buildHollowRoom(world, { x0: -10, x1: 10, y0: 4, y1: 12, z0: -10, z1: 10 }, { floor, wall, ceil, trim })
      // South breach Hotel Corridor (x: -3..3, z: 10..22)
      buildHollowRoom(world, { x0: -3, x1: 3, y0: 4, y1: 10, z0: 10, z1: 22 }, { floor: hCarpet, wall: hWall, ceil, trim })
      fillBox(world, -2, 5, 10, 2, 8, 10, 0, 0)
      fillBox(world, -2, 9, 10, 2, 10, 10, trim, 0)

      // Structural corner pillars at ±7, ±7 (matching generateSubstructureChunk security_bunker)
      for (const px of [-7, 7]) {
        for (const pz of [-7, 7]) {
          fillBox(world, px, 5, pz, px, 11, pz, trim, 0)
        }
      }

      // Stamp authentic Security Command Bay & Operator Stations
      stampStageStructure(world, 'security_command_bay', -4, 5, -7, 0)
      stampStageStructure(world, 'security_operator_station', -5, 5, -1, 0)
      stampStageStructure(world, 'security_operator_station', 4, 5, -1, 2)

      // Server Rack banks on East/West walls + Override Console + Supply Chest + Ceiling pipes/wires
      if (rack) {
        for (const dz of [-4, -3, 3, 4]) {
          safeSetBlock(world, -8, 5, dz, rack, 0, 3)
          safeSetBlock(world, -8, 6, dz, rack, 0, 3)
          safeSetBlock(world, 8, 5, dz, rack, 0, 1)
          safeSetBlock(world, 8, 6, dz, rack, 0, 1)
        }
      }
      if (consoleBlk) safeSetBlock(world, 5, 5, -8, consoleBlk, 0, 0)
      if (chest) safeSetBlock(world, -7, 5, 5, chest, 0, 1)
      if (pipe) {
        for (let x = -8; x <= 8; x++) {
          safeSetBlock(world, x, 11, -8, pipe, 0, 1)
          safeSetBlock(world, x, 11, 8, pipe, 0, 1)
        }
      }
      if (wires) {
        for (const [wx, wz] of [[-6, 0], [6, 0], [-3, 7], [3, 7], [0, 14]]) {
          safeSetBlock(world, wx, 11, wz, wires, 0, 0)
        }
      }

      const mainStrips = [[-4, -4], [4, -4], [-4, 0], [4, 0], [-4, 4], [4, 4], [0, 4]]
      for (const [lx, lz] of mainStrips) {
        if (light) safeSetBlock(world, lx, 12, lz, light, 0, 0)
      }
      if (redLight) safeSetBlock(world, 0, 12, -4, redLight, 0, 0)
      if (light) safeSetBlock(world, 0, 10, 15, light, 0, 0)

      const op = mobs.spawnMob('npc', 0.5, 5.0, -4.6, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI })
      giveNpcWeapon(op, 'pistol')

      const maw = mobs.spawnMob('hollow_maw', 0.5, 5.0, 19.0, null, { vhsActor: true, yaw: Math.PI, headYaw: Math.PI })

      ctx.actors = { op, maw }
      ctx.data = { light, redLight, mainStrips }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      if (time >= 5.5) {
        ctx.once('vhs7_portal_rupture', () => {
          ctx.triggerSound('power_down', { volume: 0.58 })
          ctx.triggerSound('electric_spark', { volume: 0.68 })
          ctx.triggerSound('hollow_maw_aggro', { volume: 0.78 })
          ctx.spawnBurst('electrical_spark', [7.8, 6.4, 3.5])
          ctx.spawnBurst('electrical_spark', [-7.8, 6.4, 3.5])
          safeSetBlock(world, 0, 10, 15, 0, 0, 0)
        })
      }

      const alert = time >= 11.4
      ctx.syncState('alert', alert, () => {
        for (let i = 0; i < data.mainStrips.length; i++) {
          const [lx, lz] = data.mainStrips[i]
          safeSetBlock(world, lx, 12, lz, alert && (i & 1) === 0 ? data.redLight : (alert ? 0 : data.light), 0, 0)
        }
        if (alert) {
          ctx.triggerSound('security_alarm', { volume: 0.72 })
          ctx.spawnBurst('electrical_spark', [0.5, 11.0, 7.5])
        }
      })

      if (time >= 13.5) {
        ctx.once('vhs7_op_fire', () => {
          if (actors.op) {
            actors.op.gunShootAnimTimer = 0.24
            ctx.spawnBurst('muzzle_flash', [actors.op.position[0], 6.4, actors.op.position[2] + 0.5])
            ctx.spawnBurst('gun_smoke', [actors.op.position[0], 6.4, actors.op.position[2] + 0.8])
          }
          ctx.triggerSound('pistol_shoot', { volume: 0.74 })
          ctx.spawnBurst('glass_shatter', [0.5, 6.2, 0.0])
        })
      }

      if (time >= 16.5) {
        ctx.once('vhs7_maw_bite', () => {
          if (actors.maw) triggerAttack(actors.maw, 0.52)
          ctx.triggerSound('hollow_maw_attack', { volume: 0.84 })
          ctx.spawnBurst('smoke_puff', [actors.maw?.position[0] ?? 0, 6.2, actors.maw?.position[2] ?? 1.0])
        })
      }

      if (actors.op) {
        const o = actors.op
        if (time < 5.8) {
          o.position[0] = 0.5
          o.position[2] = -4.6
          o.vhsMoveSpeed = 0
          o.vhsAnimState = 'idle'
          o.yaw = Math.PI
          o.headYaw = Math.PI
        } else if (time < 12.0) {
          o.position[0] = easeRange(time, 5.8, 10.5, 0.5, 1.5)
          o.position[2] = easeRange(time, 5.8, 10.5, -4.6, -2.5)
          o.vhsMoveSpeed = time < 10.5 ? 1.8 : 0
          o.vhsAnimState = o.vhsMoveSpeed > 0.2 ? 'walk' : 'idle'
          o.yaw = mobLookYawRad(o.position, actors.maw?.position || [0.5, 5.0, 10.0])
          o.headYaw = o.yaw
          o.aimPitch = 4
        } else {
          o.position[0] = easeRange(time, 12.0, 19.2, 1.5, -5.8)
          o.position[2] = easeRange(time, 12.0, 19.2, -2.5, -6.2)
          o.vhsMoveSpeed = time < 19.2 ? 4.8 : 0
          o.vhsAnimState = time < 19.2 ? 'run' : 'idle'
          o.yaw = mobLookYawRad(o.position, [-6.5, 5.0, -6.5])
          o.headYaw = mobLookYawRad(o.position, actors.maw?.position || [0, 5, 2])
        }
      }

      if (actors.maw) {
        const m = actors.maw
        if (time < 5.6) {
          m.position[0] = 0.5
          m.position[2] = 19.0
          m.vhsMoveSpeed = 0
          m.vhsAnimState = 'idle'
          m.yaw = Math.PI
          m.headYaw = Math.PI
        } else if (time < 11.4) {
          m.position[0] = 0.5
          m.position[2] = easeRange(time, 5.6, 11.3, 19.0, 9.2)
          m.vhsMoveSpeed = 2.0
          m.vhsAnimState = 'walk'
          m.yaw = Math.PI
          m.headYaw = Math.PI
        } else {
          m.isAggro = true
          m.position[0] = easeRange(time, 11.4, 19.5, 0.5, -2.5)
          m.position[2] = easeRange(time, 11.4, 19.5, 9.2, -3.5)
          m.vhsMoveSpeed = time < 19.5 ? 5.2 : 0
          m.vhsAnimState = time < 19.5 ? 'run' : 'idle'
          m.yaw = mobLookYawRad(m.position, time < 16.5 ? (actors.op?.position || [-3, 5, -4]) : [-8.0, 6.0, -8.5])
          m.headYaw = m.yaw
        }
      }

      let camPos, focus, camLabel, shake = 0
      if (time < 5.7) {
        camLabel = 'CAM-SEC-A // COMMAND BAY'
        camPos = [-8.2, 9.6, 7.6]
        focus = [0.5, 6.2, -5.2]
      } else if (time < 14.0) {
        camLabel = 'CAM-SEC-B // SOUTH BREACH'
        camPos = [8.2, 9.4, -7.8]
        focus = [actors.maw?.position[0] ?? 0.5, 6.1, actors.maw?.position[2] ?? 8.5]
        shake = alert ? 0.065 : 0.015
      } else {
        camLabel = 'CAM-SEC-C // MATRIX PANEL'
        camPos = [-8.4, 9.8, -8.4]
        focus = [actors.maw?.position[0] ?? -1.5, 6.2, actors.maw?.position[2] ?? 0.0]
        shake = 0.075
      }
      const ang = camLookWithShake(camPos, focus, time, shake)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel,
        anomalyCaptured: time >= 11.4,
        glitch: time >= 16.2 ? 0.58 : (alert ? 0.32 : 0.14),
        cue: pickSubtitle(this.cues, time),
      }
    },
  },
])

function lerpAngleRad(a, b, u) {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a))
  return a + diff * u
}

function sampleActorKeyframes(actor, time) {
  const kfs = Array.isArray(actor?.keyframes) ? actor.keyframes : []
  if (kfs.length === 0) {
    return {
      pos: actor.pos || [0, 5, 0],
      yaw: actor.yaw ?? 0,
      headYaw: actor.headYaw ?? actor.yaw ?? 0,
      aimPitch: actor.aimPitch ?? 0,
      speed: 0,
      animState: actor.animState || 'idle',
      onGround: actor.onGround !== false,
      frozen: Boolean(actor.frozen),
      aggro: Boolean(actor.aggro),
    }
  }
  if (time <= kfs[0].t) {
    const k = kfs[0]
    return {
      pos: k.pos || actor.pos || [0, 5, 0],
      yaw: k.yaw ?? 0,
      headYaw: k.headYaw ?? k.yaw ?? 0,
      aimPitch: k.aimPitch ?? 0,
      speed: k.speed ?? 0,
      animState: k.animState || 'idle',
      onGround: k.onGround !== false,
      frozen: Boolean(k.frozen),
      aggro: Boolean(k.aggro),
    }
  }
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i]
    const b = kfs[i + 1]
    if (time <= b.t) {
      const span = Math.max(0.001, b.t - a.t)
      const rawU = clamp01((time - a.t) / span)
      const u = a.ease === 'linear' ? rawU : (a.ease === 'step' ? (rawU >= 1 ? 1 : 0) : smoothstep01(rawU))
      const pa = a.pos || actor.pos || [0, 5, 0]
      const pb = b.pos || pa
      return {
        pos: [lerp(pa[0], pb[0], u), lerp(pa[1], pb[1], u), lerp(pa[2], pb[2], u)],
        yaw: lerpAngleRad(a.yaw ?? 0, b.yaw ?? a.yaw ?? 0, u),
        headYaw: lerpAngleRad(a.headYaw ?? a.yaw ?? 0, b.headYaw ?? b.yaw ?? a.headYaw ?? 0, u),
        aimPitch: lerp(a.aimPitch ?? 0, b.aimPitch ?? a.aimPitch ?? 0, u),
        speed: a.speed ?? 0,
        animState: a.animState || 'idle',
        onGround: a.onGround !== false,
        frozen: Boolean(a.frozen),
        aggro: Boolean(a.aggro),
      }
    }
  }
  const last = kfs[kfs.length - 1]
  return {
    pos: last.pos || actor.pos || [0, 5, 0],
    yaw: last.yaw ?? 0,
    headYaw: last.headYaw ?? last.yaw ?? 0,
    aimPitch: last.aimPitch ?? 0,
    speed: last.speed ?? 0,
    animState: last.animState || 'idle',
    onGround: last.onGround !== false,
    frozen: Boolean(last.frozen),
    aggro: Boolean(last.aggro),
  }
}

export function compileVhsClipDef(raw) {
  if (!raw || typeof raw !== 'object') return null
  const tapeId = typeof raw.tapeId === 'number' && Number.isFinite(raw.tapeId) ? Math.floor(raw.tapeId) : 0
  const duration = Math.max(1, Number(raw.duration) || 20)
  const lockTime = Math.max(0.5, Math.min(duration, Number(raw.lockTime) || 11.0))
  const anomalyTime = Math.max(0, Math.min(duration, Number(raw.anomalyTime ?? lockTime)))
  const stageSpec = raw.stage || {}
  const actorSpecs = Array.isArray(raw.actors) ? raw.actors : []
  const cameraSpecs = Array.isArray(raw.cameras) ? [...raw.cameras].sort((a, b) => (a.t ?? 0) - (b.t ?? 0)) : []
  const eventSpecs = Array.isArray(raw.events) ? [...raw.events].sort((a, b) => (a.t ?? 0) - (b.t ?? 0)) : []
  const cues = Array.isArray(raw.cues) ? raw.cues : []

  return {
    tapeId,
    id: raw.id || `vhs_${tapeId}`,
    code: raw.code || `VHS_${String(tapeId + 1).padStart(2, '0')}`,
    shortKey: raw.shortKey || `form.ui.vhs.tape.${tapeId}.short`,
    shortFallback: raw.shortFallback || `TAPE_${tapeId + 1}`,
    titleKey: raw.titleKey || `form.ui.vhs.tape.${tapeId}.title`,
    titleFallback: raw.titleFallback || `FEED #${tapeId + 1}`,
    channel: raw.channel || `CAM-0${tapeId + 1}`,
    dateStamp: raw.dateStamp || '1993-01-01 00:00',
    duration,
    lockTime,
    anomalyTime,
    cues,
    isDataDriven: true,
    rawData: raw,
    buildStage(ctx) {
      const { world, mobs } = ctx
      const doorsById = {}
      const lightGroups = stageSpec.lightGroups || {}

      // 1. Hollow rooms
      for (const rm of (stageSpec.rooms || [])) {
        if (!rm?.min || !rm?.max) continue
        buildHollowRoom(
          world,
          { x0: rm.min[0], y0: rm.min[1], z0: rm.min[2], x1: rm.max[0], y1: rm.max[1], z1: rm.max[2] },
          {
            floor: rm.floor ? resolveBlockId(rm.floor, 0) : 0,
            wall: rm.wall ? resolveBlockId(rm.wall, 0) : 0,
            ceil: rm.ceil ? resolveBlockId(rm.ceil, 0) : 0,
            trim: rm.trim ? resolveBlockId(rm.trim, 0) : 0,
          }
        )
      }
      // 2. Greedy/merged boxes
      for (const bx of (stageSpec.boxes || [])) {
        if (!bx?.min || !bx?.max || !bx.block) continue
        const bid = bx.block === 'air' ? 0 : resolveBlockId(bx.block, 0)
        fillBox(world, bx.min[0], bx.min[1], bx.min[2], bx.max[0], bx.max[1], bx.max[2], bid, bx.meta | 0, bx.fluid | 0)
      }
      // 3. Stamped structures
      for (const st of (stageSpec.structures || [])) {
        if (!st?.id || !st?.pos) continue
        stampStageStructure(world, st.id, st.pos[0], st.pos[1], st.pos[2], st.rot | 0)
      }
      // 4. Doors
      for (const dr of (stageSpec.doors || [])) {
        if (!dr?.pos || !dr?.block) continue
        const did = resolveBlockId(dr.block, 0)
        if (!did) continue
        placeDoor(world, dr.pos[0], dr.pos[1], dr.pos[2], did, dr.facing | 0, Boolean(dr.open))
        if (dr.id) doorsById[dr.id] = { pos: dr.pos, blockId: did }
      }
      // 5. Individual blocks (applied last so Reality Forge edits always win!)
      for (const bl of (stageSpec.blocks || [])) {
        if (!bl?.pos) continue
        const bid = (!bl.block || bl.block === 'air') ? 0 : resolveBlockId(bl.block, 0)
        safeSetBlock(world, bl.pos[0], bl.pos[1], bl.pos[2], bid, bl.fluid | 0, bl.meta | 0)
      }

      // 6. Snapshot initial blocks touched by dynamic 'blocks', 'door', or 'light_group' events for clean rewind
      const dynamicCoords = new Map()
      const remember = (x, y, z) => {
        const k = lightFieldKeyInt(x, y, z)
        if (!dynamicCoords.has(k)) {
          dynamicCoords.set(k, {
            x, y, z,
            id: world.getBlock?.(x, y, z) || 0,
            meta: world.getBlockMeta?.(x, y, z) || 0,
          })
        }
      }
      for (const ev of eventSpecs) {
        if (ev.kind === 'blocks' && Array.isArray(ev.changes)) {
          for (const ch of ev.changes) {
            if (Array.isArray(ch.pos)) remember(ch.pos[0], ch.pos[1], ch.pos[2])
          }
        } else if (ev.kind === 'door' && ev.doorId && doorsById[ev.doorId]) {
          const dp = doorsById[ev.doorId].pos
          remember(dp[0], dp[1] + 1, dp[2])
          remember(dp[0], dp[1] + 2, dp[2])
        } else if (ev.kind === 'light_group' && ev.groupId && Array.isArray(lightGroups[ev.groupId])) {
          for (const l of lightGroups[ev.groupId]) {
            if (Array.isArray(l.pos)) remember(l.pos[0], l.pos[1], l.pos[2])
          }
        }
      }

      // 7. Spawn actors
      ctx.actors = {}
      for (const a of actorSpecs) {
        if (!a?.id || !a?.entityId) continue
        const p = a.pos || [0, 5, 0]
        const mob = mobs.spawnMob(a.entityId, p[0], p[1], p[2], null, {
          vhsActor: true,
          yaw: a.yaw ?? 0,
          headYaw: a.headYaw ?? a.yaw ?? 0,
          vhsOnGround: a.onGround !== false,
          vhsAnimState: a.animState || 'idle',
          isFrozen: Boolean(a.frozen),
        })
        if (a.weapon) giveNpcWeapon(mob, a.weapon)
        ctx.actors[a.id] = mob
      }

      ctx.data = {
        doorsById,
        lightGroups,
        initialSnapshots: Array.from(dynamicCoords.values()),
        restoreInitialBlocks() {
          for (const snap of this.initialSnapshots) {
            safeSetBlock(world, snap.x, snap.y, snap.z, snap.id, 0, snap.meta)
          }
        },
      }
    },
    evaluate(ctx, time) {
      const { world, actors, data } = ctx

      // 1. Apply one-shot & block events whose timestamp <= time
      for (let i = 0; i < eventSpecs.length; i++) {
        const ev = eventSpecs[i]
        if (time < (ev.t ?? 0)) continue
        const evKey = `ev_${i}_${ev.kind}_${ev.t}`
        ctx.once(evKey, () => {
          if (ev.kind === 'sound' && ev.sound) {
            ctx.triggerSound(ev.sound, { volume: ev.volume ?? 0.7, onceKey: evKey })
          } else if (ev.kind === 'particle' && ev.effect && Array.isArray(ev.pos)) {
            ctx.spawnBurst(ev.effect, ev.pos)
          } else if (ev.kind === 'door' && ev.doorId && data.doorsById?.[ev.doorId]) {
            const dr = data.doorsById[ev.doorId]
            setDoorOpen(world, dr.pos[0], dr.pos[1], dr.pos[2], dr.blockId, Boolean(ev.open))
            if (ev.sound) ctx.triggerSound(ev.sound, { volume: ev.volume ?? 0.7, onceKey: evKey })
          } else if (ev.kind === 'light_group' && ev.groupId && Array.isArray(data.lightGroups?.[ev.groupId])) {
            for (const l of data.lightGroups[ev.groupId]) {
              if (!Array.isArray(l.pos)) continue
              const bName = ev.on ? l.onBlock : (l.offBlock || 'air')
              const bid = (!bName || bName === 'air') ? 0 : resolveBlockId(bName, 0)
              safeSetBlock(world, l.pos[0], l.pos[1], l.pos[2], bid, 0, l.meta | 0)
            }
            if (ev.sound) ctx.triggerSound(ev.sound, { volume: ev.volume ?? 0.6, onceKey: evKey })
          } else if (ev.kind === 'blocks' && Array.isArray(ev.changes)) {
            for (const ch of ev.changes) {
              if (!Array.isArray(ch.pos)) continue
              const bid = (!ch.block || ch.block === 'air') ? 0 : resolveBlockId(ch.block, 0)
              safeSetBlock(world, ch.pos[0], ch.pos[1], ch.pos[2], bid, ch.fluid | 0, ch.meta | 0)
            }
            if (ev.sound) ctx.triggerSound(ev.sound, { volume: ev.volume ?? 0.6, onceKey: evKey })
          }
        })
      }

      // 2. Update actors from keyframes + trigger one-shot attack/shoot/static bursts
      for (const a of actorSpecs) {
        const mob = actors[a.id]
        if (!mob) continue
        const pose = sampleActorKeyframes(a, time)
        mob.position[0] = pose.pos[0]
        mob.position[1] = pose.pos[1]
        mob.position[2] = pose.pos[2]
        mob.yaw = pose.yaw
        mob.headYaw = pose.headYaw
        mob.aimPitch = pose.aimPitch
        mob.vhsMoveSpeed = pose.speed
        mob.vhsAnimState = pose.animState
        mob.vhsOnGround = pose.onGround
        mob.isFrozen = pose.frozen
        mob.isAggro = pose.aggro

        const kfs = Array.isArray(a.keyframes) ? a.keyframes : []
        for (let ki = 0; ki < kfs.length; ki++) {
          const kf = kfs[ki]
          if (time < (kf.t ?? 0)) continue
          if (kf.attack > 0) {
            ctx.once(`act_atk_${a.id}_${ki}`, () => triggerAttack(mob, kf.attack))
          }
          if (kf.shoot > 0) {
            ctx.once(`act_sht_${a.id}_${ki}`, () => { mob.gunShootAnimTimer = kf.shoot })
          }
          if (kf.staticBurst > 0) {
            ctx.once(`act_stc_${a.id}_${ki}`, () => { mob.staticBurstTimer = kf.staticBurst })
          }
        }
      }

      // 3. Evaluate active CCTV camera shot
      let activeCam = cameraSpecs[0] || { t: 0, end: duration, label: 'CAM-A', pos: [8, 8, 8], target: [0, 5.5, 0], shake: 0, glitch: 0.14 }
      for (let i = 0; i < cameraSpecs.length; i++) {
        const c = cameraSpecs[i]
        if (time >= (c.t ?? 0)) activeCam = c
      }
      const cSpan = Math.max(0.001, (activeCam.end ?? duration) - (activeCam.t ?? 0))
      const cu = clamp01((time - (activeCam.t ?? 0)) / cSpan)
      const cPosA = activeCam.pos || [8, 8, 8]
      const cPosB = activeCam.posEnd || cPosA
      const camPos = [lerp(cPosA[0], cPosB[0], cu), lerp(cPosA[1], cPosB[1], cu), lerp(cPosA[2], cPosB[2], cu)]
      let focus
      if (activeCam.followActor && actors[activeCam.followActor]?.position) {
        const fp = actors[activeCam.followActor].position
        focus = [fp[0], fp[1] + 1.2, fp[2]]
      } else {
        const tA = activeCam.target || [0, 5.5, 0]
        const tB = activeCam.targetEnd || tA
        const tM = activeCam.targetMid || [lerp(tA[0], tB[0], 0.5), lerp(tA[1], tB[1], 0.5), lerp(tA[2], tB[2], 0.5)]
        if (cu <= 0.5) {
          const u2 = cu * 2
          focus = [lerp(tA[0], tM[0], u2), lerp(tA[1], tM[1], u2), lerp(tA[2], tM[2], u2)]
        } else {
          const u2 = (cu - 0.5) * 2
          focus = [lerp(tM[0], tB[0], u2), lerp(tM[1], tB[1], u2), lerp(tM[2], tB[2], u2)]
        }
      }
      const ang = camLookWithShake(camPos, focus, time, activeCam.shake ?? 0.01)

      return {
        camPos,
        camYaw: ang.yaw,
        camPitch: ang.pitch,
        camLabel: activeCam.label || 'CAM-A',
        anomalyCaptured: time >= anomalyTime,
        glitch: activeCam.glitch ?? 0.14,
        cue: pickSubtitle(cues, time),
      }
    },
  }
}

let _compiledCacheVersion = -1
const _compiledTapeCache = new Map()

export function getVhsTapeDef(tapeId = 0) {
  const n = typeof tapeId === 'number' && Number.isFinite(tapeId) ? Math.floor(tapeId) : 0
  const idx = ((n % VHS_TAPE_DEFS.length) + VHS_TAPE_DEFS.length) % VHS_TAPE_DEFS.length
  const regVer = Registry.reloadVersion ?? 0
  if (regVer !== _compiledCacheVersion) {
    _compiledTapeCache.clear()
    _compiledCacheVersion = regVer
  }
  const fromReg = Registry.getVhsTape?.(idx)
  if (fromReg) {
    const cached = _compiledTapeCache.get(idx)
    if (cached && cached.rawData === fromReg) return cached
    const compiled = compileVhsClipDef(fromReg)
    if (compiled) {
      _compiledTapeCache.set(idx, compiled)
      return compiled
    }
  }
  return VHS_TAPE_DEFS[idx]
}

export function formatVhsTapeLabel(stack, short = false) {
  if (!stack) return ''
  const watched = Boolean(stack.watched)
  if (typeof stack.tapeId === 'number' && Number.isFinite(stack.tapeId)) {
    const def = getVhsTapeDef(stack.tapeId)
    const shortName = t(def.shortKey, null, def.shortFallback)
    if (short) {
      return `${shortName} [${watched ? 'LOCKED' : 'RAW'}]`
    }
    return t(
      watched ? 'form.ui.vhs.label_locked' : 'form.ui.vhs.label_raw',
      { num: String(def.tapeId + 1).padStart(2, '0'), name: shortName },
      `TAPE #${String(def.tapeId + 1).padStart(2, '0')} ${shortName} [${watched ? 'SIGNAL LOCKED' : 'UNWATCHED'}]`
    )
  }
  return t(
    watched ? 'form.ui.vhs.legacy_locked' : 'form.ui.vhs.legacy_raw',
    null,
    watched ? 'VHS TAPE [SIGNAL LOCKED]' : 'VHS TAPE'
  )
}

function createHeadlessMobManager() {
  const mobs = []
  let nextUid = 1
  return {
    mobs,
    spawnMob(entityId, x, y, z, _hpOverride = null, extra = {}) {
      const m = {
        uid: nextUid++,
        id: entityId,
        position: [x, y, z],
        velocity: [0, 0, 0],
        yaw: typeof extra?.yaw === 'number' ? extra.yaw : 0,
        headYaw: typeof extra?.headYaw === 'number' ? extra.headYaw : 0,
        vhsActor: Boolean(extra?.vhsActor),
        vhsAnimState: extra?.vhsAnimState || 'idle',
        vhsMoveSpeed: typeof extra?.vhsMoveSpeed === 'number' ? extra.vhsMoveSpeed : 0,
        vhsOnGround: extra?.vhsOnGround !== undefined ? Boolean(extra.vhsOnGround) : true,
        isFrozen: Boolean(extra?.isFrozen),
        isAggro: false,
        attackAnimTimer: 0,
        attackAnimDuration: 0.4,
        gunShootAnimTimer: 0,
        gunReloadTimer: 0,
        staticBurstTimer: 0,
        equippedWeapon: null,
        netWeaponId: null,
        aimPitch: 0,
      }
      mobs.push(m)
      return m
    },
    update() {},
    resolvePlayerMobCollisions() {},
    getWormBlackoutZones() { return [] },
    clear() { mobs.length = 0 },
    dispose() { mobs.length = 0 },
  }
}

function createNoopEntityManager() {
  return {
    entities: [],
    update() {},
    render() {},
    clear() {},
    dispose() {},
  }
}

export function createVhsStageSession(seed, tapeId, deps) {
  const def = getVhsTapeDef(tapeId)
  const {
    gl = null,
    atlas = null,
    VoxelWorld,
    MobManager,
    ItemEntityManager,
    ParticleSystem = null,
    audio = null,
    worldOptions = {},
    BLOCKS = null,
  } = deps || {}

  const stageSeed = ((seed | 0) ^ ((def.tapeId + 1) * 0x45d9f3b)) >>> 0
  const world = new VoxelWorld(stageSeed, {
    dimension: 'substructure',
    isModded: Boolean(worldOptions.isModded),
    vhsStage: true,
    halfExtent: 28,
  })
  const mobs = gl && MobManager ? new MobManager(gl, atlas) : createHeadlessMobManager()
  const entities = gl && ItemEntityManager ? new ItemEntityManager(gl, atlas) : createNoopEntityManager()
  const particles = gl && ParticleSystem
    ? new ParticleSystem(gl, atlas)
    : { update() {}, render() {}, spawnEffect() {}, clear() {}, dispose() {} }

  // Pre-create isolated stage chunks covering -1..0 on X (-16..15) and -1..1 on Z (-16..31)
  for (let cx = -1; cx <= 0; cx++) {
    for (let cz = -1; cz <= 1; cz++) {
      world.generateChunk(cx, cz)
    }
  }

  const triggeredSounds = new Set()
  const firedEvents = new Set()
  const syncedStates = new Map()
  let lastEvalTime = -1

  const ctx = {
    def,
    seed: stageSeed,
    world,
    mobs,
    entities,
    particles,
    BLOCKS,
    rng: createSeededRng(stageSeed, 777),
    actors: {},
    data: {},
    once(eventKey, fn) {
      if (!eventKey || firedEvents.has(eventKey)) return false
      firedEvents.add(eventKey)
      fn?.()
      return true
    },
    syncState(stateKey, value, onChange) {
      if (syncedStates.get(stateKey) === value) return false
      syncedStates.set(stateKey, value)
      onChange?.(value)
      return true
    },
    spawnBurst(effectId, pos, opts = null) {
      if (!effectId || !pos || !particles?.spawnEffect) return
      try {
        particles.spawnEffect(effectId, pos, opts || undefined)
      } catch {
        // Ignore missing particle defs gracefully
      }
    },
    triggerSound(soundKey, opts = {}) {
      if (!audio?.play || !soundKey) return
      const tag = opts?.onceKey ? `${soundKey}:${opts.onceKey}` : `${soundKey}:${firedEvents.size}`
      if (triggeredSounds.has(tag)) return
      triggeredSounds.add(tag)
      try {
        audio.play(soundKey, opts)
      } catch {
        // Ignore missing sound keys cleanly
      }
    },
  }

  def.buildStage(ctx)
  for (const ch of world.chunks.values()) {
    ch.dirty = true
  }

  const initFrame = def.evaluate(ctx, 0, 0)
  lastEvalTime = 0
  return {
    def,
    tapeId: def.tapeId,
    world,
    mobs,
    entities,
    particles,
    ctx,
    camPos: initFrame.camPos,
    camYaw: initFrame.camYaw,
    camPitch: initFrame.camPitch,
    camLabel: initFrame.camLabel || 'CAM-A',
    anomalyCaptured: Boolean(initFrame.anomalyCaptured),
    glitch: initFrame.glitch || 0.14,
    cue: initFrame.cue || '',
    update(tapeTime, dt = 0) {
      const clampedT = Math.max(0, Math.min(def.duration, tapeTime))
      if (clampedT + 0.05 < lastEvalTime) {
        triggeredSounds.clear()
        firedEvents.clear()
        syncedStates.clear()
        ctx.data?.restoreInitialBlocks?.()
      }
      lastEvalTime = clampedT
      const frame = def.evaluate(ctx, clampedT, dt)
      this.camPos = frame.camPos
      this.camYaw = frame.camYaw
      this.camPitch = frame.camPitch
      this.camLabel = frame.camLabel || 'CAM-A'
      if (frame.anomalyCaptured) this.anomalyCaptured = true
      this.glitch = frame.glitch ?? 0.14
      this.cue = frame.cue || ''
      return frame
    },
    resetSounds() {
      triggeredSounds.clear()
      firedEvents.clear()
      syncedStates.clear()
      ctx.data?.restoreInitialBlocks?.()
      lastEvalTime = -1
    },
    dispose() {
      world.dispose?.(gl)
      mobs.dispose?.()
      entities.dispose?.()
      particles.dispose?.()
    },
  }
}
