import { Registry, EMPTY_BOXES, UNIT_BOXES } from '../registry.js'
import { chunkKeyInt, distSqXZ, lightFieldKeyInt } from '../utils.js'
import { getClassicCarCollisionBoxes, getClassicCarBodyStyle } from '../car_mesh.js'
import {
  WALL_FACE_DATA,
  isIndoorWallTextBiome,
  isWritableWallBlockDef,
  isProceduralWallBlockDef,
  pickOminousWallMessage,
  chooseWallSpanForText,
  hashWallTextKey,
  sanitizeWallTextInput,
} from '../wall_text.js'
import {
  MAX_BULLET_HOLES_PER_CHUNK,
  isFullSolidBulletBlock,
  normalToBulletFace,
  createBulletHoleEntry,
} from '../bullet_holes.js'
import { getJournalEntryCount } from '../computer.js'

export function installDreamGenerators(VoxelWorldClass, deps) {
  const { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH, FLOOR_Y, BLOCKS, coordKeyInt } = deps
  class _Methods {
  generateDreamTechFragmentColumn(chunk, lx, lz, wx, wz, subBiome, ids) {
    const {
      stoneId, concreteId, bricksId, powerCeilId, pipeId, yLight, rLight,
      hazardStripeId, crackedConcreteId, rustedMetalId,
      hangingWiresId, serverRackId, controlMonitorId, deskId, chairId, computerId,
    } = ids

    for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, stoneId)
    const isPowerRoomFrag = subBiome === 'power_room'
    chunk.setLocal(lx, FLOOR_Y, lz, isPowerRoomFrag && this.hash2D(wx, wz, 7901) < 0.65 ? (crackedConcreteId || concreteId) : concreteId)

    const rx = ((wx % 12) + 12) % 12
    const rz = ((wz % 12) + 12) % 12
    const isWall = (rx === 0 || rz === 0) && this.hash2D(wx, wz, 7903) < 0.62
    const ceilH = 9 + Math.floor(this.hash2D(wx >> 2, wz >> 2, 7907) * 5)

    if (isWall) {
      for (let y = FLOOR_Y + 1; y <= ceilH; y++) {
        let wb = y === 4 || y === 8 ? bricksId : concreteId
        if (isPowerRoomFrag) {
          if (y === 4) wb = hazardStripeId || bricksId
          else if (this.hash2D(wx + y, wz - y, 7905) < 0.45) wb = crackedConcreteId || concreteId
        }
        chunk.setLocal(lx, y, lz, wb)
      }
      return
    }

    if (this.hash2D(wx, wz, 7913) < 0.42) {
      const hasLight = rx === 6 && rz === 6
      chunk.setLocal(lx, ceilH, lz, hasLight ? (isPowerRoomFrag && rLight ? rLight : yLight) : powerCeilId)
    }
    if ((rx === 3 || rz === 3) && this.hash2D(wx, wz, 7919) < 0.55) {
      chunk.setLocal(lx, ceilH - 2, lz, pipeId)
      chunk.setMetaLocal(lx, ceilH - 2, lz, rx === 3 ? 2 : 1)
    }

    const r = this.hash2D(wx, wz, 7927)
    if (subBiome === 'server_room') {
      if ((rx === 2 || rx === 5 || rx === 8) && rz >= 2 && rz <= 9 && r < 0.68) {
        const stack = 1 + (Math.floor(r * 10) % 3)
        for (let h = 0; h < stack; h++) {
          chunk.setLocal(lx, FLOOR_Y + 1 + h, lz, serverRackId)
          chunk.setMetaLocal(lx, FLOOR_Y + 1 + h, lz, rx < 5 ? 3 : 1)
        }
      } else if (hangingWiresId && r > 0.88) {
        chunk.setLocal(lx, ceilH - 1, lz, hangingWiresId)
      }
    } else if (isPowerRoomFrag) {
      if ((rx === 2 || rx === 9) && (rz === 2 || rz === 3) && r < 0.72) {
        chunk.setLocal(lx, FLOOR_Y + 1, lz, hazardStripeId || concreteId)
        chunk.setLocal(lx, FLOOR_Y + 2, lz, rustedMetalId || concreteId)
      } else if (rx === 5 && rz === 5) {
        chunk.setLocal(lx, FLOOR_Y + 1, lz, rustedMetalId || concreteId)
        chunk.setLocal(lx, FLOOR_Y + 2, lz, controlMonitorId)
        chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, 2)
      } else if (hangingWiresId && r > 0.65) {
        chunk.setLocal(lx, ceilH - 1, lz, hangingWiresId)
      }
    } else {
      if (rx === 6 && rz === 5) {
        chunk.setLocal(lx, FLOOR_Y + 1, lz, controlMonitorId)
        chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 2)
      } else if ((rx === 2 || rx === 9) && rz === 4 && r < 0.7) {
        chunk.setLocal(lx, FLOOR_Y + 1, lz, deskId)
        chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 2)
        chunk.setLocal(lx, FLOOR_Y + 2, lz, computerId)
        chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, 2)
      } else if ((rx === 2 || rx === 9) && rz === 5 && r < 0.7) {
        chunk.setLocal(lx, FLOOR_Y + 1, lz, chairId)
        chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 0)
      } else if (serverRackId && (rx === 1 || rx === 10) && r < 0.5) {
        chunk.setLocal(lx, FLOOR_Y + 1, lz, serverRackId)
        chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, rx === 1 ? 3 : 1)
        chunk.setLocal(lx, FLOOR_Y + 2, lz, serverRackId)
        chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, rx === 1 ? 3 : 1)
      }
    }
  }

  generateDreamCastleColumn(chunk, lx, lz, wx, wz, ids) {
    const {
      stoneId, oakSlabId, oakPlanksId, bookshelfId, deskId, chairId,
      bedId, glassId, chestId, ladderId, cakeId,
      castleBrickId, castlePillarId, castleCarpetId,
      candelabraId, paintingId, swordPedestalId,
    } = ids

    const absX = Math.abs(wx)
    const absZ = Math.abs(wz)

    // Castle south entrance terrace extending toward Dream ruins (z = 22..26)
    if (wz >= 22 && wz <= 27) {
      if (absX > 3 || wz === 27) return
      for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, stoneId)
      const isBridgeCarpet = absX <= 1 && wz <= 26
      chunk.setLocal(lx, FLOOR_Y, lz, isBridgeCarpet ? castleCarpetId : castleBrickId)
      if (absX === 3 && wz <= 26) {
        const isPost = wz === 23 || wz === 26
        chunk.setLocal(lx, FLOOR_Y + 1, lz, isPost ? castleBrickId : oakSlabId)
        if (wz === 23 || wz === 26) {
          chunk.setLocal(lx, FLOOR_Y + 2, lz, candelabraId)
        }
      }
      return
    }

    // Castle main keep bounds (-21..21, -21..21); 22 is surrounding air rim
    if (absX > 21 || absZ > 21) return

    // Foundation + Castle Floor
    for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, stoneId)

    const inGrandNave = absX <= 2 && wz >= -17 && wz <= 21
    const inCrossAisle = absZ <= 2 && absX <= 15
    const inRoyalCarpet = absX <= 5 && wz >= -18 && wz <= -11
    const isCarpet = inGrandNave || inCrossAisle || inRoyalCarpet
    chunk.setLocal(lx, FLOOR_Y, lz, isCarpet ? castleCarpetId : castleBrickId)

    const inTurret = absX >= 16 && absZ >= 16
    if (inTurret) {
      const onTurretWall = absX === 16 || absX === 21 || absZ === 16 || absZ === 21
      const isCornerVertex = absX === 21 && absZ === 21
      const isTurretDoor = absX === 16 && absZ === 18
      const turretUpperWallY = 20

      if (onTurretWall) {
        for (let y = FLOOR_Y + 1; y <= turretUpperWallY; y++) {
          if (isTurretDoor && y >= 4 && y <= 6) continue
          chunk.setLocal(lx, y, lz, isCornerVertex ? castlePillarId : castleBrickId)
        }
        // Battlement crenelations on top of turret
        if (((wx + wz) & 1) === 0 || isCornerVertex) {
          chunk.setLocal(lx, turretUpperWallY + 1, lz, castleBrickId)
        }
      } else {
        // Turret interior platform at y = 14 + ladder access + roof candelabra
        chunk.setLocal(lx, 14, lz, castleBrickId)
        if (absX === 18 && absZ === 18) {
          chunk.setLocal(lx, 15, lz, candelabraId)
        }
        // Turret access ladder on outer wall facing inward
        if (absX === 20 && absZ === 17) {
          const lMeta = wx < 0 ? 1 : 3
          for (let y = 4; y <= 14; y++) {
            chunk.setLocal(lx, y, lz, ladderId)
            chunk.setMetaLocal(lx, y, lz, lMeta)
          }
        }
      }
      return
    }

    // Outer Curtain Walls
    const onOuterWall = absX === 21 || absZ === 21
    const isSouthGate = wz === 21 && absX <= 2
    if (onOuterWall) {
      if (isSouthGate) {
        for (let y = 10; y <= 14; y++) {
          chunk.setLocal(lx, y, lz, castleBrickId)
        }
        if ((absX & 1) === 0) chunk.setLocal(lx, 15, lz, castleBrickId)
        return
      }
      const isGateFlankPillar = wz === 21 && absX === 3
      const isButtress = (absX === 21 && absZ % 6 === 0) || (absZ === 21 && absX % 6 === 0)
      const isWindow =
        (absX === 21 && (absZ === 9 || absZ === 3)) ||
        (absZ === 21 && (absX === 9 || absX === 13))
      for (let y = 4; y <= 14; y++) {
        if (isWindow && y >= 7 && y <= 9) {
          chunk.setLocal(lx, y, lz, glassId)
        } else if (isGateFlankPillar || isButtress) {
          chunk.setLocal(lx, y, lz, castlePillarId)
        } else {
          chunk.setLocal(lx, y, lz, castleBrickId)
        }
      }
      if (isGateFlankPillar || ((wx + wz) & 1) === 0) {
        chunk.setLocal(lx, 15, lz, castleBrickId)
      }
      return
    }

    // Vaulted Castle Roof (higher over Grand Nave)
    const ceilY = absX <= 7 ? 15 : 13
    const isSkylight = absX <= 1 && (wz === -14 || wz === 0 || wz === 10)
    chunk.setLocal(lx, ceilY, lz, isSkylight ? glassId : castleBrickId)
    if (absX === 7 && wz % 4 === 0) {
      chunk.setLocal(lx, 13, lz, castlePillarId)
      chunk.setLocal(lx, 14, lz, castlePillarId)
    }

    // Royal Bedchamber Partition Wall at z = -10
    if (wz === -10) {
      if (absX === 4 || absX === 7 || absX === 14) {
        for (let y = 4; y <= 12; y++) chunk.setLocal(lx, y, lz, castlePillarId)
        return
      }
      if (absX > 3) {
        for (let y = 4; y <= 12; y++) chunk.setLocal(lx, y, lz, castleBrickId)
        return
      }
      // Archway header above central opening (|wx| <= 3)
      for (let y = 10; y <= 14; y++) chunk.setLocal(lx, y, lz, castleBrickId)
      return
    }

    // Grand Nave Colonnade Pillars
    if (absX === 6 && (wz === -16 || wz === -4 || wz === 4 || wz === 10 || wz === 16)) {
      for (let y = 4; y <= 14; y++) chunk.setLocal(lx, y, lz, castlePillarId)
      return
    }

    // Central Dais & Excalibur "Black Blade" in Slab
    if (absX <= 1 && absZ <= 1) {
      chunk.setLocal(lx, 4, lz, castleBrickId)
      if (wx === 0 && wz === 0) {
        chunk.setLocal(lx, 5, lz, swordPedestalId)
        chunk.setMetaLocal(lx, 5, lz, this.dreamCastleHasBlade ? 1 : 0)
      }
      return
    }
    if (absX === 2 && absZ === 2) {
      chunk.setLocal(lx, 4, lz, castleBrickId)
      chunk.setLocal(lx, 5, lz, candelabraId)
      return
    }
    if (wx === 2 && wz === 0) {
      const paperNoteId = Registry.getBlockNum('paper_note') || 0
      if (paperNoteId > 0) {
        chunk.setLocal(lx, 4, lz, paperNoteId)
        chunk.setMetaLocal(lx, 4, lz, 3 | ((27 & 63) << 2))
      }
      return
    }

    // North Royal Bedchamber Furnishings (wz < -10)
    if (wz < -10) {
      // Castle Return Bed (foot at (0, 4, -14), head at (0, 4, -15), facing = 2)
      if (wx === 0 && wz === -14) {
        chunk.setLocal(lx, 4, lz, bedId)
        chunk.setMetaLocal(lx, 4, lz, 2)
        return
      }
      if (wx === 0 && wz === -15) {
        chunk.setLocal(lx, 4, lz, bedId)
        chunk.setMetaLocal(lx, 4, lz, 10)
        return
      }
      if (absX === 1 && wz === -16) {
        for (let y = 4; y <= 6; y++) {
          chunk.setLocal(lx, y, lz, bookshelfId)
          chunk.setMetaLocal(lx, y, lz, 0)
        }
        return
      }
      if (absX === 2 && wz === -15) {
        chunk.setLocal(lx, 4, lz, candelabraId)
        return
      }
      if (absX === 4 && wz === -15) {
        chunk.setLocal(lx, 4, lz, chestId)
        chunk.setMetaLocal(lx, 4, lz, 2)
        return
      }
      // Side Study Tables inside outer North Wings
      if (absX >= 11 && absX <= 13 && wz === -15) {
        chunk.setLocal(lx, 4, lz, deskId)
        chunk.setMetaLocal(lx, 4, lz, 0)
        if (absX === 12) chunk.setLocal(lx, 5, lz, candelabraId)
        return
      }
      if (absX === 12 && wz === -14) {
        chunk.setLocal(lx, 4, lz, chairId)
        chunk.setMetaLocal(lx, 4, lz, 0)
        return
      }
      if (absX === 15 && wz >= -18 && wz <= -13) {
        for (let y = 4; y <= 6; y++) {
          chunk.setLocal(lx, y, lz, bookshelfId)
          chunk.setMetaLocal(lx, y, lz, wx < 0 ? 3 : 1)
        }
        return
      }
    }

    // West Banquet & East Library Wings (wz between -8 and 14)
    if (wz >= -6 && wz <= 8 && (wx === -15 || wx === 15)) {
      if (wz === 0 || wz === 1) return
      for (let y = 4; y <= 6; y++) {
        chunk.setLocal(lx, y, lz, bookshelfId)
        chunk.setMetaLocal(lx, y, lz, wx < 0 ? 3 : 1)
      }
      return
    }
    if (wx === -12 && wz >= -5 && wz <= 5 && wz !== 0) {
      chunk.setLocal(lx, 4, lz, oakPlanksId)
      if (wz === -3 || wz === 3) chunk.setLocal(lx, 5, lz, candelabraId)
      else if (wz === 1) chunk.setLocal(lx, 5, lz, cakeId)
      return
    }
    if (wx === -10 && (wz === -4 || wz === -2 || wz === 2 || wz === 4)) {
      chunk.setLocal(lx, 4, lz, chairId)
      chunk.setMetaLocal(lx, 4, lz, 3)
      return
    }
    if (wx === 12 && (wz === -4 || wz === 4)) {
      chunk.setLocal(lx, 4, lz, deskId)
      chunk.setMetaLocal(lx, 4, lz, 1)
      chunk.setLocal(lx, 5, lz, candelabraId)
      return
    }
    if (wx === 11 && (wz === -4 || wz === 4)) {
      chunk.setLocal(lx, 4, lz, chairId)
      chunk.setMetaLocal(lx, 4, lz, 1)
      return
    }
    if ((wx === -18 || wx === 18) && (wz === -6 || wz === 6)) {
      chunk.setLocal(lx, 4, lz, chestId)
      chunk.setMetaLocal(lx, 4, lz, wx < 0 ? 1 : 3)
      return
    }

    // Wall Paintings hanging flush around interior walls & partitions (all 16 atlas variants 0..15)
    let paintFacing = -1
    let paintVariant = 0
    const castlePaintShift = Math.floor(this.hash2D(0, 0, 7701) * 16) & 15
    if (wz === -20 && (wx === -12 || wx === -4 || wx === 4 || wx === 12)) {
      paintFacing = 0
      const idx = wx === -12 ? 0 : wx === -4 ? 1 : wx === 4 ? 2 : 3
      paintVariant = (idx + castlePaintShift) & 15
    } else if (wx === 20 && (wz === -12 || wz === -4 || wz === 4 || wz === 12)) {
      paintFacing = 1
      const idx = wz === -12 ? 4 : wz === -4 ? 5 : wz === 4 ? 6 : 7
      paintVariant = (idx + castlePaintShift) & 15
    } else if (wz === 20 && (wx === -12 || wx === -6 || wx === 6 || wx === 12)) {
      paintFacing = 2
      const idx = wx === -12 ? 8 : wx === -6 ? 9 : wx === 6 ? 10 : 11
      paintVariant = (idx + castlePaintShift) & 15
    } else if (wx === -20 && (wz === -12 || wz === -4 || wz === 4 || wz === 12)) {
      paintFacing = 3
      const idx = wz === -12 ? 12 : wz === -4 ? 13 : wz === 4 ? 14 : 15
      paintVariant = (idx + castlePaintShift) & 15
    } else if (wz === -9 && (wx === -12 || wx === -9 || wx === 9 || wx === 12)) {
      paintFacing = 0
      const idx = wx === -12 ? 9 : wx === -9 ? 14 : wx === 9 ? 15 : 7
      paintVariant = (idx + castlePaintShift) & 15
    }
    if (paintFacing >= 0) {
      chunk.setLocal(lx, 6, lz, paintingId)
      chunk.setMetaLocal(lx, 6, lz, (paintFacing & 3) | ((paintVariant & 63) << 2))
    }
  }

  generateDreamSpawnSanctuaryColumn(chunk, lx, lz, wx, wz, ids) {
    const {
      stoneId, oakSlabId, oakPlanksId, chestId,
      castleBrickId, castlePillarId, castleCarpetId, candelabraId,
    } = ids

    const absX = Math.abs(wx)

    // North stepping stone causeway leading out toward the distant Castle (wz = 95..102)
    if (wz >= 95 && wz <= 102) {
      if (absX > 2) return
      for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, stoneId)
      chunk.setLocal(lx, FLOOR_Y, lz, absX === 0 ? castleCarpetId : castleBrickId)
      if (absX === 2) {
        chunk.setLocal(lx, FLOOR_Y + 1, lz, oakSlabId)
      }
      return
    }

    // Safe 19x19 Starting Sanctuary Plaza (wx: -9..9, wz: 103..121)
    if (absX > 9 || wz < 103 || wz > 121) return

    for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, stoneId)

    const onBorder = absX === 9 || wz === 103 || wz === 121
    const isNorthGateOpen = wz === 103 && absX <= 2
    const isCarpetAisle = absX <= 1 && wz >= 103 && wz <= 119
    chunk.setLocal(lx, FLOOR_Y, lz, isCarpetAisle ? castleCarpetId : (onBorder ? stoneId : castleBrickId))

    // Safe perimeter parapet wall + open north archway framing the Castle Waypoint
    if (onBorder) {
      const isGatePost = wz === 103 && absX === 3
      const isCornerTower = absX === 9 && (wz === 103 || wz === 121)
      if (isNorthGateOpen) {
        chunk.setLocal(lx, 7, lz, castleBrickId)
        chunk.setLocal(lx, 8, lz, castleBrickId)
        return
      }
      if (isGatePost || isCornerTower) {
        for (let y = 4; y <= 8; y++) chunk.setLocal(lx, y, lz, castlePillarId)
        if (isGatePost) chunk.setLocal(lx, 9, lz, candelabraId)
        return
      }
      chunk.setLocal(lx, 4, lz, castleBrickId)
      chunk.setLocal(lx, 5, lz, (wx + wz) % 2 === 0 ? castleBrickId : oakSlabId)
      return
    }

    // Covered South Sanctuary Shelter Alcove behind spawn (wx: -5..5, wz: 116..120)
    if (absX <= 5 && wz >= 116 && wz <= 120) {
      const isShelterPillar = absX === 5 && (wz === 116 || wz === 120)
      if (isShelterPillar) {
        for (let y = 4; y <= 7; y++) chunk.setLocal(lx, y, lz, castlePillarId)
      }
      chunk.setLocal(lx, 8, lz, absX === 5 || wz === 120 ? castleBrickId : oakPlanksId)
      if (wx === -4 && wz === 119) {
        chunk.setLocal(lx, 4, lz, chestId)
        chunk.setMetaLocal(lx, 4, lz, 1)
      }
    }

    // Corner Candelabras lighting the starting safe plaza
    if ((absX === 6 && (wz === 106 || wz === 118)) || (absX === 3 && wz === 105)) {
      chunk.setLocal(lx, 4, lz, castleBrickId)
      chunk.setLocal(lx, 5, lz, candelabraId)
    }

    // Guaranteed Dream Spawn Sanctuary field note (paper_note 26: SLEEP NOTE)
    if (wx === 2 && wz === 117) {
      const paperNoteId = Registry.getBlockNum('paper_note') || 0
      if (paperNoteId > 0) {
        chunk.setLocal(lx, FLOOR_Y + 1, lz, paperNoteId)
        chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 0 | ((26 & 63) << 2))
      }
    }
  }

  generateDreamChunk(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH

    // Pre-populate chaotic amalgam sub-biome cache across chunk + 24-block neighbor halo
    const dreamCache = new Map()
    for (let wz = startZ - 24; wz < startZ + CHUNK_DEPTH + 24; wz++) {
      for (let wx = startX - 24; wx < startX + CHUNK_WIDTH + 24; wx++) {
        dreamCache.set(coordKeyInt(wx, wz), this.getDreamAmalgamBiome(wx, wz))
      }
    }

    const suburbLotCache = new Map()
    let hasForestColumns = false
    let hasSuburbColumns = false
    let hasOuterColumns = false

    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wx = startX + lx
        const wz = startZ + lz

        if (!this.isWithinBounds(wx, wz)) continue

        if (this.isDreamCastleSanctuary(wx, wz)) {
          this.generateDreamCastleColumn(chunk, lx, lz, wx, wz, ids)
          continue
        }
        if (this.isDreamSpawnSanctuary(wx, wz)) {
          this.generateDreamSpawnSanctuaryColumn(chunk, lx, lz, wx, wz, ids)
          continue
        }

        hasOuterColumns = true
        if (this.isDreamVoidHole(wx, wz)) continue

        const subBiome = dreamCache.get(coordKeyInt(wx, wz)) || 'default'
        if (subBiome === 'pool') {
          this.generatePoolColumn(chunk, lx, lz, wx, wz, ids, dreamCache)
        } else if (subBiome === 'library') {
          this.generateLibraryColumn(chunk, lx, lz, wx, wz, ids, dreamCache)
        } else if (subBiome === 'forest') {
          hasForestColumns = true
          this.generateForestColumn(chunk, lx, lz, wx, wz, ids, dreamCache)
        } else if (subBiome === 'suburb') {
          hasSuburbColumns = true
          this.generateSuburbColumn(chunk, lx, lz, wx, wz, ids, dreamCache, suburbLotCache)
        } else if (subBiome === 'party') {
          this.generatePartyColumn(chunk, lx, lz, wx, wz, ids, dreamCache)
        } else if (subBiome === 'power') {
          this.generatePowerColumn(chunk, lx, lz, wx, wz, ids, dreamCache)
        } else if (subBiome === 'server_room' || subBiome === 'control_panel' || subBiome === 'power_room') {
          this.generateDreamTechFragmentColumn(chunk, lx, lz, wx, wz, subBiome, ids)
        } else if (subBiome === 'red') {
          this.generateRedColumn(chunk, lx, lz, wx, wz, ids, dreamCache)
        } else {
          // Corrupted Backrooms yellow hallways ignoring normal safety rules
          const col = this.sampleColumn(wx, wz)
          const wallId = ids.yWall
          const floorId = ids.yFloor
          const ceilId = ids.yCeil
          const lightId = ids.yLight

          for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, ids.stoneId)
          chunk.setLocal(lx, FLOOR_Y, lz, col.hasOakPlanks && ids.oakPlanksId ? ids.oakPlanksId : floorId)
          if (col.hasWoodenDoor && ids.woodenDoorId > 0) {
            const doorMeta = (col.doorFacing & 3) | 16 | (col.doorOpen ? 4 : 0)
            chunk.setLocal(lx, FLOOR_Y + 1, lz, ids.woodenDoorId)
            chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, doorMeta)
            chunk.setLocal(lx, FLOOR_Y + 2, lz, ids.woodenDoorId)
            chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, doorMeta | 8)
            for (let y = FLOOR_Y + 3; y < col.ceilY; y++) chunk.setLocal(lx, y, lz, wallId)
          } else if (col.hasGlassWindow && ids.glassId > 0) {
            chunk.setLocal(lx, FLOOR_Y + 1, lz, wallId)
            chunk.setLocal(lx, FLOOR_Y + 2, lz, ids.glassId)
            chunk.setLocal(lx, FLOOR_Y + 3, lz, ids.glassId)
            for (let y = FLOOR_Y + 4; y < col.ceilY; y++) chunk.setLocal(lx, y, lz, wallId)
          } else {
            for (let y = FLOOR_Y + 1; y < col.ceilY; y++) {
              if (col.isWall || (col.hangingWallFromY && y >= col.hangingWallFromY)) {
                chunk.setLocal(lx, y, lz, wallId)
              }
            }
          }
          if (!col.isWall && !col.hasWoodenDoor && !col.hasGlassWindow && col.hasFloorSlab) {
            chunk.setLocal(lx, FLOOR_Y + 1, lz, ids.oakSlabId)
          }
          chunk.setLocal(lx, col.ceilY, lz, (col.isWall || col.hasWoodenDoor || col.hasGlassWindow) ? wallId : (col.hasLight ? lightId : ceilId))
        }
      }
    }

    if (hasOuterColumns) {
      this.stampSubstructuresForChunk(chunk, dreamCache)
      if (hasSuburbColumns) {
        this.stampSuburbFeaturesForChunk(chunk, ids, dreamCache, suburbLotCache)
      }
      if (hasForestColumns) {
        this.stampForestFeaturesForChunk(chunk, ids, dreamCache)
        this.stampForestOutpostForChunk(chunk, ids, dreamCache)
      }

      // Corruption & rule-breaking pass: shatter ceilings, inject glitch blocks, keep Castle & Void holes pure
      const glitchPalette = [
        ids.castleBrickId, ids.serverRackId, ids.pipeId, ids.redWall || ids.rWall,
        ids.pWall, ids.blueTileId, ids.bookshelfId, ids.hangingWiresId,
      ]
      for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
        for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
          const wx = startX + lx
          const wz = startZ + lz
          if (!this.isWithinBounds(wx, wz) || this.isDreamCastleSanctuary(wx, wz) || this.isDreamSpawnSanctuary(wx, wz)) continue

          if (this.isDreamVoidHole(wx, wz)) {
            for (let y = 0; y < CHUNK_HEIGHT; y++) {
              chunk.setLocal(lx, y, lz, 0)
              chunk.setFluidLocal(lx, y, lz, 0)
              chunk.setMetaLocal(lx, y, lz, 0)
            }
            continue
          }

          // Tear away upper roof blocks irregularly to expose hallways to the Dream abyss sky
          const shatterRoll = this.hash2D(wx, wz, 7951)
          if (shatterRoll < 0.62) {
            const cutY = 10 + Math.floor(shatterRoll * 12)
            for (let y = cutY; y < CHUNK_HEIGHT; y++) {
              chunk.setLocal(lx, y, lz, 0)
              chunk.setMetaLocal(lx, y, lz, 0)
            }
          }

          // Sparse floating glitch spires / displaced fragments
          const glitchRoll = this.hash2D(wx, wz, 7963)
          if (glitchRoll < 0.035) {
            const floatY = 12 + Math.floor(glitchRoll * 300) % 10
            const gId = glitchPalette[Math.floor(this.hash2D(wx, wz, 7973) * glitchPalette.length)]
            if (gId) chunk.setLocal(lx, floatY, lz, gId)
          }
        }
      }
    }
  }

  // LIMBO DIMENSION (WHITE VOID HOTEL CORRIDOR)
  generateLimboChunk(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const whiteVoidId = ids.whiteVoidId || ids.whiteTileId || ids.stoneId
    const hotelDoorId = ids.hotelDoorId || ids.woodenDoorId

    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wx = startX + lx
        const wz = startZ + lz
        const absX = Math.abs(wx)
        if (absX > 5) continue

        // Sealed white-void corridor floor & subfloor
        for (let y = 0; y <= FLOOR_Y; y++) {
          chunk.setLocal(lx, y, lz, whiteVoidId)
        }

        // Solid outer backing at |x| = 5 and upper ceiling cap at y = 9
        if (absX === 5) {
          for (let y = FLOOR_Y + 1; y <= 9; y++) {
            chunk.setLocal(lx, y, lz, whiteVoidId)
          }
          continue
        }

        const isDoorSlot = wz !== 0 && (((wz % 6) + 6) % 6 === 0)
        if (absX === 4) {
          // 1-block white-void alcove behind each hotel door so doors swing into void threshold
          for (let y = FLOOR_Y + 1; y <= 9; y++) {
            if (isDoorSlot && (y === FLOOR_Y + 1 || y === FLOOR_Y + 2)) continue
            chunk.setLocal(lx, y, lz, whiteVoidId)
          }
          continue
        }

        if (absX === 3) {
          if (isDoorSlot && hotelDoorId > 0) {
            // West wall (x=-3) faces East (+X, meta=3); East wall (x=3) faces West (-X, meta=1)
            const facing = wx < 0 ? 3 : 1
            const baseMeta = facing | 16
            chunk.setLocal(lx, FLOOR_Y + 1, lz, hotelDoorId)
            chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, baseMeta)
            chunk.setLocal(lx, FLOOR_Y + 2, lz, hotelDoorId)
            chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, baseMeta | 8)
            for (let y = FLOOR_Y + 3; y <= 9; y++) {
              chunk.setLocal(lx, y, lz, whiteVoidId)
            }
          } else {
            for (let y = FLOOR_Y + 1; y <= 9; y++) {
              chunk.setLocal(lx, y, lz, whiteVoidId)
            }
          }
          continue
        }

        // Open walkable hallway (x = -2..2, y = 4..8) with white-void ceiling at y = 9
        chunk.setLocal(lx, 9, lz, whiteVoidId)
      }
    }
  }

  _syncDreamStructureMetadata(structureDef, ax, ay, az, cStartX, cStartZ, cEndX, cEndZ, { isStormCastle = false } = {}) {
    if (!structureDef?.blocks || !structureDef?.palette) return
    for (let i = 0; i < structureDef.blocks.length; i++) {
      const entry = structureDef.blocks[i]
      const pal = structureDef.palette[entry.key]
      if (!pal) continue
      const blockName = pal.block ?? pal.id
      if (blockName !== 'bed' && blockName !== 'chest' && blockName !== 'gift_box' && blockName !== 'ammo_box') continue
      const wx = ax + entry.pos[0]
      const wy = ay + entry.pos[1]
      const wz = az + entry.pos[2]
      if (wx < cStartX || wx > cEndX || wz < cStartZ || wz > cEndZ) continue
      if (blockName === 'bed') {
        const meta = Number(pal.facing ?? pal.meta ?? 0) & 255
        if ((meta & 8) === 0 || !this.dreamCastleBedPos) {
          this.dreamCastleBedPos = { x: wx + 0.5, y: wy + 0.5, z: wz + 0.5 }
        }
      } else if (blockName === 'gift_box') {
        this.seedContainerFromLootTable('gift_box', wx, wy, wz, 107 + wx * 7 + wz * 13)
      } else if (blockName === 'ammo_box') {
        this.seedContainerFromLootTable('armory_ammo_box', wx, wy, wz, 823 + wx * 5 + wz * 11)
      } else if (blockName === 'chest') {
        const table = isStormCastle
          ? (wx > 0 && wy < 10 ? 'armory_chest' : 'hotel_chest')
          : (wz < 0 ? 'gift_box' : 'hotel_chest')
        this.seedContainerFromLootTable(table, wx, wy, wz, 404 + wx * 11 + wz * 19)
      }
    }
  }

  // DREAM VARIANT: GIANT KIDS ROOM (DOORS 1-100)
  generateDreamKidsRoomChunk(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const { stoneId } = ids
    const HALF = 48

    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      const wx = startX + lx
      if (Math.abs(wx) > HALF) continue
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wz = startZ + lz
        if (Math.abs(wz) > HALF) continue
        for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, stoneId)
      }
    }

    const kidsStruct = Registry.getStructure('dream_kids_room')
    if (kidsStruct?.blocks && kidsStruct?.palette) {
      const ax = -HALF
      const ay = FLOOR_Y
      const az = -HALF
      this.stampStructureInChunk(chunk, kidsStruct, ax, ay, az, 0)
      this._syncDreamStructureMetadata(kidsStruct, ax, ay, az, startX, startZ, endX, endZ, { isStormCastle: false })
    }

    // Spawn playful floating balloons in the center playroom chunks
    if (chunk.cx === 0 && chunk.cz === 0) {
      const balloonSpots = [
        [-8.5, 5.2, 6.5],
        [9.5, 6.0, -4.5],
        [-14.5, 5.5, -12.5],
        [10.5, 5.4, 10.5],
      ]
      for (const [bx, by, bz] of balloonSpots) {
        this.pendingMobSpawns.push({ id: 'balloon', x: bx, y: by, z: bz })
      }
    }
  }

  // DREAM VARIANT: BARREN STORM CITADEL (DOORS 101-200)
  getStormBarrensGroundY(wx, wz) {
    const n1 = Math.sin(wx * 0.045 + this._s1) * Math.cos(wz * 0.045 - this._s2)
    const n2 = Math.sin((wx + wz) * 0.09 - this._s1) * 0.6
    const raw = 3 + Math.round((n1 * 1.4 + n2) * 1.2)
    const baseY = Math.max(2, Math.min(7, raw))
    // Smoothly level ground near the central castle & south causeway perimeter (-28..28, -28..36)
    const dx = wx < -28 ? -28 - wx : (wx > 28 ? wx - 28 : 0)
    const dz = wz < -28 ? -28 - wz : (wz > 36 ? wz - 36 : 0)
    const rimDist = Math.hypot(dx, dz)
    if (rimDist === 0) return FLOOR_Y - 1
    if (rimDist < 10) {
      const t = rimDist / 10
      return Math.round((FLOOR_Y - 1) * (1 - t) + baseY * t)
    }
    return baseY
  }

  generateDreamStormCastleChunk(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const {
      stoneId, crackedConcreteId, asphaltId, dirtId,
      castleBrickId, castlePillarId,
    } = ids

    const barrenStone = stoneId
    const barrenCrack = crackedConcreteId || stoneId
    const barrenAsh = asphaltId || dirtId || stoneId

    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wx = startX + lx
        const wz = startZ + lz
        const inCastleKeep = Math.abs(wx) <= 27 && Math.abs(wz) <= 27
        const inCauseway = Math.abs(wx) <= 4 && wz >= 25 && wz <= 36

        if (inCastleKeep || inCauseway) {
          for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, barrenStone)
          continue
        }

        // Barren Outdoor Wasteland Terrain around the Castle
        const gy = this.getStormBarrensGroundY(wx, wz)
        const h1 = this.hash2D(wx, wz, 4919)
        const h2 = this.hash2D(wx, wz, 5107)
        for (let y = 0; y < gy; y++) chunk.setLocal(lx, y, lz, barrenStone)
        const topBlk = h1 < 0.34 ? barrenCrack : (h1 < 0.48 ? barrenAsh : barrenStone)
        chunk.setLocal(lx, gy, lz, topBlk)

        // Occasional weathered dark ruin monoliths out in the barrens (well clear of castle & spawn)
        if ((Math.abs(wx) > 38 || wz < -38 || wz > 46) && distSqXZ(wx, wz, 0.5, 116.5) > 64 && h2 < 0.0045) {
          const spireH = 2 + Math.floor(h1 * 4)
          for (let y = gy + 1; y <= gy + spireH; y++) {
            chunk.setLocal(lx, y, lz, y === gy + 1 ? castleBrickId : castlePillarId)
          }
        }
      }
    }

    const castleStruct = Registry.getStructure('dream_storm_castle')
    if (castleStruct?.blocks && castleStruct?.palette) {
      const ax = -28
      const ay = FLOOR_Y
      const az = -28
      this.stampStructureInChunk(chunk, castleStruct, ax, ay, az, 0)
      this._syncDreamStructureMetadata(castleStruct, ax, ay, az, startX, startZ, endX, endZ, { isStormCastle: true })
    }

    // Spawn a single Silent Armored Sentinel patrolling the Lower Grand Hall
    if (chunk.cx === 0 && chunk.cz === 0) {
      this.pendingMobSpawns.push({
        id: 'sentinel',
        x: 0.5,
        y: 4.0,
        z: 5.5,
        home: [0.5, 4.0, 5.5],
      })
    }
  }

  // DREAM VARIANT: MONOCHROME DINER (DOORS 201-300)
  generateDreamDinerChunk(chunk, ids) {
    const dinerStruct = Registry.getStructure('dream_diner')
    if (dinerStruct?.blocks && dinerStruct?.palette) {
      const ax = -25
      const ay = FLOOR_Y
      const az = -22
      this.stampStructureInChunk(chunk, dinerStruct, ax, ay, az, 0)
    }

    if (chunk.cx === 0 && chunk.cz === 0) {
      this.dreamSpawnPos = { x: -8.5, y: FLOOR_Y + 1.0, z: 14.5, yaw: -90 }
      this.dinerJukeboxPos = { x: -20, y: FLOOR_Y + 1, z: 18 }
      this.dinerExitDoors = [
        { x: -17, y: FLOOR_Y + 1, z: -20 },
        { x: -7, y: FLOOR_Y + 1, z: -20 },
        { x: 5, y: FLOOR_Y + 1, z: -20 },
        { x: 17, y: FLOOR_Y + 1, z: -20 },
        { x: -5, y: FLOOR_Y + 1, z: 20 },
        { x: 7, y: FLOOR_Y + 1, z: 20 },
        { x: 23, y: FLOOR_Y + 1, z: 8 },
        { x: 23, y: FLOOR_Y + 1, z: 16 },
      ]
      // Seed 10 frozen featureless mannequin patrons across booths, counter, jukebox, kitchen, freezer, bathrooms & corridor
      const patrons = [
        { x: -20.5, y: FLOOR_Y + 1.0, z: -13.5, home: [-20.5, FLOOR_Y + 1.0, -13.5] }, // West booth 1
        { x: -19.5, y: FLOOR_Y + 1.0, z: -1.5, home: [-19.5, FLOOR_Y + 1.0, -1.5] },   // West booth 3
        { x: -12.5, y: FLOOR_Y + 1.0, z: -8.5, home: [-12.5, FLOOR_Y + 1.0, -8.5] },   // Center booth 1
        { x: -6.5, y: FLOOR_Y + 1.0, z: 1.5, home: [-6.5, FLOOR_Y + 1.0, 1.5] },       // Counter stool lane
        { x: -17.5, y: FLOOR_Y + 1.0, z: 16.5, home: [-17.5, FLOOR_Y + 1.0, 16.5] },   // Jukebox alcove
        { x: 0.5, y: FLOOR_Y + 1.0, z: -18.5, home: [0.5, FLOOR_Y + 1.0, -18.5] },     // Back service corridor
        { x: 8.5, y: FLOOR_Y + 1.0, z: -10.5, home: [8.5, FLOOR_Y + 1.0, -10.5] },     // Bathroom A sink area
        { x: 18.5, y: FLOOR_Y + 1.0, z: -10.5, home: [18.5, FLOOR_Y + 1.0, -10.5] },   // Bathroom B sink area
        { x: 14.5, y: FLOOR_Y + 1.0, z: 3.5, home: [14.5, FLOOR_Y + 1.0, 3.5] },       // Commercial kitchen line
        { x: 18.5, y: FLOOR_Y + 1.0, z: 14.5, home: [18.5, FLOOR_Y + 1.0, 14.5] },     // Walk-in freezer
      ]
      for (const p of patrons) {
        this.pendingMobSpawns.push({ id: 'diner_patron', x: p.x, y: p.y, z: p.z, home: p.home })
      }
    }
  }

  // DREAM VARIANT: ORBITAL VOID (DOORS 301-400)
  generateDreamSpaceChunk(chunk) {
    // Open zero-G orbital void — the giant voxel Earth, clouds, moon & debris are rendered by SpaceEarthRenderer
    if (chunk.cx === 0 && chunk.cz === 0) {
      this.dreamSpawnPos = { x: 0.5, y: 32.0, z: 0.5, yaw: -90 }
    }
  }

  // DREAM VARIANT: BINARY SUBSTRATE (DOORS 401-500)
  generateDreamBinaryChunk(chunk) {
    const binId = BLOCKS.BINARY_BLOCK || Registry.getBlockNum('binary_block')
    const glitchId = BLOCKS.BINARY_GLITCH_BLOCK || Registry.getBlockNum('binary_glitch_block') || binId
    const termId = BLOCKS.BINARY_TERMINAL || Registry.getBlockNum('binary_terminal')
    if (!binId) return

    if (chunk.cx === 0 && chunk.cz === 0) {
      this.dreamSpawnPos = { x: 0.5, y: 4.0, z: 30.5, yaw: -90 }
    }

    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    // Entire cathedral fits inside x in [-26..26], z in [-35..37]
    if (startX > 28 || startX + 15 < -28 || startZ > 38 || startZ + 15 < -36) return

    const FLOOR_Y = 3
    const CEIL_Y = 16
    const SANCTUM_CEIL_Y = 18

    const inVestibule = (x, z) => x >= -5 && x <= 5 && z >= 24 && z <= 34
    const inMainCorridor = (x, z) => x >= -3 && x <= 3 && z >= -20 && z <= 24
    const inAbyssTrench = (x, z) => (Math.abs(x) >= 4 && Math.abs(x) <= 9) && z >= -19 && z <= 23
    const inWestHall = (x, z) => x >= -15 && x <= -4 && z >= 12 && z <= 16
    const inWestRoom = (x, z) => x >= -21 && x <= -15 && z >= 10 && z <= 18
    const inEastHall = (x, z) => x >= 4 && x <= 15 && z >= -4 && z <= 0
    const inEastRoom = (x, z) => x >= 15 && x <= 21 && z >= -6 && z <= 2
    const inSanctum = (x, z) => x >= -11 && x <= 11 && z >= -32 && z <= -20

    const isWalkableSpace = (x, z) =>
      inVestibule(x, z) ||
      inMainCorridor(x, z) ||
      inWestHall(x, z) ||
      inWestRoom(x, z) ||
      inEastHall(x, z) ||
      inEastRoom(x, z) ||
      inSanctum(x, z)

    const isInterior = (x, z) => isWalkableSpace(x, z) || inAbyssTrench(x, z)

    const isShellWall = (x, z) => {
      if (isInterior(x, z)) return false
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx === 0 && dz === 0) continue
          if (isInterior(x + dx, z + dz)) return true
        }
      }
      return false
    }

    const isGlitchStreamFloor = (x, z) => {
      if (x === 0 && z >= -25 && z <= 29) return true
      if (z === 14 && x >= -17 && x <= 0) return true
      if (z === -2 && x >= 0 && x <= 17) return true
      return false
    }

    const isTrenchPillar = (x, z) => {
      const ax = Math.abs(x)
      if (ax !== 6 && ax !== 7) return false
      if (z < -16 || z > 20) return false
      // Don't block West or East branch bridges
      if (x < 0 && z >= 11 && z <= 17) return false
      if (x > 0 && z >= -5 && z <= 1) return false
      const modZ = ((z + 40) % 10)
      return modZ === 0 || modZ === 1
    }

    const isSanctumPillar = (x, z) => {
      const ax = Math.abs(x)
      if (ax !== 7 && ax !== 8) return false
      return (z === -23 || z === -24 || z === -29 || z === -30)
    }

    const isRareWallGlitch = (x, y, z) => {
      if (y < 6) return false
      let h = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647)) >>> 0
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0
      return ((h ^ (h >>> 16)) & 31) === 0
    }

    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      const wx = startX + lx
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wz = startZ + lz
        const walkable = isWalkableSpace(wx, wz)
        const trench = !walkable && inAbyssTrench(wx, wz)
        const wall = !walkable && !trench && isShellWall(wx, wz)
        if (!walkable && !trench && !wall) continue

        const topY = inSanctum(wx, wz) ? SANCTUM_CEIL_Y : CEIL_Y

        if (wall) {
          for (let y = 1; y <= topY; y++) {
            chunk.setLocal(lx, y, lz, isRareWallGlitch(wx, y, wz) ? glitchId : binId)
          }
          continue
        }

        if (trench) {
          // Recessed glowing binary data channel (y = 2, jumpable back onto y = 3 causeway) with towering monolith pillars
          chunk.setLocal(lx, 1, lz, binId)
          chunk.setLocal(lx, 2, lz, binId)
          if (isTrenchPillar(wx, wz)) {
            for (let y = 3; y <= CEIL_Y; y++) {
              chunk.setLocal(lx, y, lz, (y === 9 || isRareWallGlitch(wx, y, wz)) ? glitchId : binId)
            }
          }
          chunk.setLocal(lx, CEIL_Y, lz, binId)
          continue
        }

        // Walkable chamber / causeway floor + ceiling
        const onDais = inSanctum(wx, wz) && wx >= -4 && wx <= 4 && wz >= -29 && wz <= -23
        const floorBlk = isGlitchStreamFloor(wx, wz) ? glitchId : binId
        chunk.setLocal(lx, FLOOR_Y, lz, floorBlk)
        chunk.setLocal(lx, FLOOR_Y - 1, lz, binId)
        chunk.setLocal(lx, FLOOR_Y - 2, lz, binId)

        if (onDais) {
          // Stepped dais in North Sanctum: front edge z = -23 is a step-up except center glitch ramp
          const isDaisCore = wx >= -3 && wx <= 3 && wz >= -28 && wz <= -24
          if (isDaisCore) {
            chunk.setLocal(lx, FLOOR_Y + 1, lz, (wx === 0 && wz >= -26 && wz <= -24) ? glitchId : binId)
          }
        }

        // Ceiling (with occasional glowing red ceiling fault lines along main corridor)
        const ceilBlk = (wx === 0 && wz >= -28 && wz <= 28 && (wz & 3) === 0) ? glitchId : binId
        chunk.setLocal(lx, topY, lz, ceilBlk)

        // Sanctum corner monoliths
        if (isSanctumPillar(wx, wz)) {
          for (let y = FLOOR_Y + 1; y < topY; y++) {
            chunk.setLocal(lx, y, lz, (y === 8 || y === 12) ? glitchId : binId)
          }
        }

        // Dramatic crimson binary spires behind each terminal
        // West ENV_TERM backdrop spire at x = -20, z = 13..15
        if (wx === -20 && wz >= 13 && wz <= 15) {
          for (let y = FLOOR_Y + 1; y < CEIL_Y; y++) {
            chunk.setLocal(lx, y, lz, (wz === 14 || y >= 11) ? glitchId : binId)
          }
        }
        // East SCAN_TERM backdrop spire at x = 20, z = -3..-1
        if (wx === 20 && wz >= -3 && wz <= -1) {
          for (let y = FLOOR_Y + 1; y < CEIL_Y; y++) {
            chunk.setLocal(lx, y, lz, (wz === -2 || y >= 11) ? glitchId : binId)
          }
        }
        // North ROOT_TERM crimson data spire at x = -1..1, z = -28
        if (wz === -28 && wx >= -1 && wx <= 1) {
          for (let y = FLOOR_Y + 2; y < SANCTUM_CEIL_Y; y++) {
            chunk.setLocal(lx, y, lz, (wx === 0 || (y & 1) === 0) ? glitchId : binId)
          }
        }

        // Terminal consoles:
        // meta encoding: (meta & 3) = facing, (meta & 4) = red root screen, ((meta >> 3) & 3) = role (0=ENV, 1=SCAN, 2=ROOT)
        if (termId) {
          if (wx === -18 && wz === 14) {
            chunk.setLocal(lx, FLOOR_Y + 1, lz, termId)
            chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 3 | (0 << 3)) // ENV_TERM facing East (+X)
          } else if (wx === 18 && wz === -2) {
            chunk.setLocal(lx, FLOOR_Y + 1, lz, termId)
            chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1 | (1 << 3)) // SCAN_TERM facing West (-X)
          } else if (wx === 0 && wz === -26) {
            chunk.setLocal(lx, FLOOR_Y + 2, lz, termId)
            chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, 0 | 4 | (2 << 3)) // ROOT_TERM facing South (+Z), crimson active screen
          }
        }
      }
    }
  }

  // DREAM VARIANT: FLOATING ISLES (DOORS 501-600)
  _skyIslandContains(isl, wx, wz) {
    const dx = wx - isl.cx
    const dz = wz - isl.cz
    if (Math.abs(dx) > isl.rx + 2 || Math.abs(dz) > isl.rz + 2) return false
    if (isl.kind === 'house') {
      // Keep cabin footprint & front approach terrace broad and reliable
      const nx = dx / Math.max(1, isl.rx)
      const nz = dz / Math.max(1, isl.rz)
      const ang = Math.atan2(dz, dx)
      const lobe = 1.0 + 0.08 * Math.sin(ang * 3 + isl.phaseA) + 0.05 * Math.cos(ang * 5 + isl.phaseB)
      return (nx * nx + nz * nz) <= lobe * lobe
    }
    const nx = dx / Math.max(1, isl.rx)
    const nz = dz / Math.max(1, isl.rz)
    const ang = Math.atan2(dz, dx)
    const lobe = 1.0 + 0.14 * Math.sin(ang * 2 + isl.phaseA) + 0.10 * Math.cos(ang * 3 + isl.phaseB)
    return (nx * nx + nz * nz) <= lobe * lobe
  }

  _skyIslandRadiusNorm(isl, wx, wz) {
    const dx = wx - isl.cx
    const dz = wz - isl.cz
    const nx = dx / Math.max(1, isl.rx)
    const nz = dz / Math.max(1, isl.rz)
    const ang = Math.atan2(dz, dx)
    const lobe = isl.kind === 'house'
      ? (1.0 + 0.08 * Math.sin(ang * 3 + isl.phaseA) + 0.05 * Math.cos(ang * 5 + isl.phaseB))
      : (1.0 + 0.14 * Math.sin(ang * 2 + isl.phaseA) + 0.10 * Math.cos(ang * 3 + isl.phaseB))
    return Math.sqrt(nx * nx + nz * nz) / Math.max(0.25, lobe)
  }

  _getSkyIslandCells(isl, housePad = null) {
    const cells = []
    const minX = Math.floor(isl.cx - isl.rx - 2)
    const maxX = Math.ceil(isl.cx + isl.rx + 2)
    const minZ = Math.floor(isl.cz - isl.rz - 2)
    const maxZ = Math.ceil(isl.cz + isl.rz + 2)
    const blocked = new Set()
    if (isl.trees) {
      for (let i = 0; i < isl.trees.length; i++) {
        blocked.add(chunkKeyInt(isl.trees[i].x, isl.trees[i].z))
      }
    }
    for (let wx = minX; wx <= maxX; wx++) {
      for (let wz = minZ; wz <= maxZ; wz++) {
        if (!this._skyIslandContains(isl, wx, wz)) continue
        if (blocked.has(chunkKeyInt(wx, wz))) continue
        if (housePad && wx >= housePad.minX && wx <= housePad.maxX && wz >= housePad.minZ && wz <= housePad.maxZ) {
          continue
        }
        cells.push([wx, wz])
      }
    }
    return cells
  }

  _canJumpSkyIslandHop(yA, yB, edgeDist) {
    const dy = yB - yA
    if (dy <= 1 && dy >= -3) return edgeDist <= 3.1
    if (dy === 2) return edgeDist <= 2.2   // Jump + second-press mantle
    if (dy === 3) return edgeDist <= 1.75  // Apex jump + mantle climb
    if (dy < -3 && dy >= -5) return edgeDist <= 3.3
    return false
  }

  _closestSkyIslandPair(cellsA, cellsB) {
    let bestD2 = Infinity
    let bestA = null
    let bestB = null
    for (let i = 0; i < cellsA.length; i++) {
      const ax = cellsA[i][0]
      const az = cellsA[i][1]
      for (let j = 0; j < cellsB.length; j++) {
        const dx = cellsB[j][0] - ax
        const dz = cellsB[j][1] - az
        const d2 = dx * dx + dz * dz
        if (d2 < bestD2) {
          bestD2 = d2
          bestA = cellsA[i]
          bestB = cellsB[j]
        }
      }
    }
    return { dist: Math.sqrt(bestD2), a: bestA, b: bestB }
  }

  getSkyIslandsLayout() {
    if (this._skyIslandsLayout) return this._skyIslandsLayout

    // Seeded Mulberry32 PRNG — identical across main thread & workers
    let state = (Math.imul(this.seed | 0, 1597334677) ^ 0x51a7beef) >>> 0
    const rng = () => {
      state = (state + 0x6d2b79f5) >>> 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }

    const islands = []
    const makeIsland = (id, kind, cx, cz, topY, rx, rz, depth, opts = {}) => {
      const phaseA = rng() * Math.PI * 2
      const phaseB = rng() * Math.PI * 2
      const isl = {
        id,
        kind,
        cx: Math.round(cx),
        cz: Math.round(cz),
        topY: Math.round(topY),
        rx,
        rz,
        depth: Math.round(depth),
        phaseA,
        phaseB,
        minX: Math.round(cx - rx - 2),
        maxX: Math.round(cx + rx + 2),
        minZ: Math.round(cz - rz - 2),
        maxZ: Math.round(cz + rz + 2),
        trees: [],
        hasCampfire: Boolean(opts.hasCampfire),
        hasLampPost: Boolean(opts.hasLampPost),
        lampPos: opts.lampPos || null,
        campfirePos: opts.campfirePos || null,
        hasBalloon: Boolean(opts.hasBalloon),
        balloonPos: opts.balloonPos || null,
        mantleHop: Boolean(opts.mantleHop),
        isSpine: Boolean(opts.isSpine),
      }
      return isl
    }

    // 1. Spawn island (0, 40, 0)
    const spawnIsl = makeIsland(0, 'spawn', 0, 0, 40, 6, 6, 10, {
      isSpine: true,
      hasLampPost: true,
      lampPos: { x: 3, z: -2 },
    })
    spawnIsl.trees.push({ x: -4, z: 3, h: 7 })
    islands.push(spawnIsl)

    // 2. Main parkour spine (16 islands curving generally North -Z with vertical & mantle variation)
    const SPINE_COUNT = 16
    let prev = spawnIsl
    for (let i = 1; i <= SPINE_COUNT; i++) {
      // Pick island size: periodic larger tree islands for pacing & landmarks
      let kind = 'small'
      let rx = 2.6 + rng() * 0.8
      let rz = 2.6 + rng() * 0.8
      let depth = 5 + Math.floor(rng() * 4)
      const isLandmark = (i === 4 || i === 8 || i === 12 || i === 15)
      if (isLandmark) {
        kind = 'large'
        rx = 6.0 + rng() * 1.4
        rz = 5.6 + rng() * 1.4
        depth = 10 + Math.floor(rng() * 5)
      } else if (rng() < 0.45) {
        kind = 'medium'
        rx = 3.8 + rng() * 1.1
        rz = 3.8 + rng() * 1.1
        depth = 7 + Math.floor(rng() * 4)
      }

      // Vertical step variation: include rewarding Jump+Mantle climbs (+2, occasional +3 onto large landmark)
      const rollY = rng()
      let dy = 0
      let mantleHop = false
      if (rollY < 0.24) {
        dy = isLandmark && rng() < 0.4 ? 3 : 2
        mantleHop = true
      } else if (rollY < 0.56) {
        dy = 1
      } else if (rollY < 0.78) {
        dy = 0
      } else if (rollY < 0.92) {
        dy = -1
      } else {
        dy = -2
      }
      const nextY = Math.max(30, Math.min(64, prev.topY + dy))
      const actualDy = nextY - prev.topY
      if (actualDy >= 2) mantleHop = true

      // Safe edge-to-edge gap based on actual vertical delta & mantling reach
      const targetGap = actualDy >= 3
        ? 1.15
        : (actualDy === 2 ? (1.2 + rng() * 0.65) : (1.5 + rng() * 1.25))

      // Sweep gently North (-Z) with an organic S-curve in X
      const curveBias = Math.sin(i * 0.68) * 0.65
      const headingJitter = (rng() - 0.5) * 0.65
      const theta = -Math.PI / 2 + curveBias + headingJitter
      const dirX = Math.cos(theta)
      const dirZ = Math.sin(theta)
      const prevR = Math.hypot(prev.rx * dirX, prev.rz * dirZ)
      const nextR = Math.hypot(rx * dirX, rz * dirZ)
      const centerDist = Math.max(prevR + nextR + targetGap, 4.5)
      const ncx = prev.cx + dirX * centerDist
      const ncz = prev.cz + dirZ * centerDist

      const hasCampfire = kind === 'large' && (i === 8 || i === 15)
      const hasLampPost = kind === 'large' && !hasCampfire
      const hasBalloon = (i % 2 === 1) || kind === 'large'
      const isl = makeIsland(i, kind, ncx, ncz, nextY, rx, rz, depth, {
        isSpine: true,
        mantleHop,
        hasCampfire,
        hasLampPost,
        hasBalloon,
      })

      // Place pine trees carefully away from center landing zone & opposite edge
      if (kind === 'large') {
        const treeCount = 2 + (rng() < 0.55 ? 1 : 0)
        for (let t = 0; t < treeCount; t++) {
          const tang = (t / treeCount) * Math.PI * 2 + rng() * 0.8
          const tr = 2.6 + rng() * Math.max(1.0, Math.min(rx, rz) - 3.6)
          const tx = Math.round(isl.cx + Math.cos(tang) * tr)
          const tz = Math.round(isl.cz + Math.sin(tang) * tr)
          if (this._skyIslandContains(isl, tx, tz) && distSqXZ(tx, tz, isl.cx, isl.cz) >= 4.84) {
            if (!isl.trees.some((et) => distSqXZ(et.x, et.z, tx, tz) < 9)) {
              isl.trees.push({ x: tx, z: tz, h: 6 + Math.floor(rng() * 4) })
            }
          }
        }
        if (hasCampfire) isl.campfirePos = { x: isl.cx, z: isl.cz }
        if (hasLampPost) isl.lampPos = { x: isl.cx + 1, z: isl.cz }
      } else if (kind === 'medium' && rng() < 0.4) {
        const tang = rng() * Math.PI * 2
        const tx = Math.round(isl.cx + Math.cos(tang) * 2.0)
        const tz = Math.round(isl.cz + Math.sin(tang) * 2.0)
        if (this._skyIslandContains(isl, tx, tz)) {
          isl.trees.push({ x: tx, z: tz, h: 5 + Math.floor(rng() * 3) })
        }
      }

      if (hasBalloon) {
        isl.balloonPos = {
          x: isl.cx + 0.5 + (rng() - 0.5) * 4.5,
          y: isl.topY + 2.8 + rng() * 2.6,
          z: isl.cz + 0.5 + (rng() - 0.5) * 4.5,
        }
      }

      islands.push(isl)
      prev = isl
    }

    // 3. Final Rustic House Exit Island (directly North of final spine island so porch greets the player)
    const houseRx = 11.5
    const houseRz = 12.5
    const houseY = Math.max(38, Math.min(68, prev.topY + (rng() < 0.45 ? 2 : 1)))
    const houseDy = houseY - prev.topY
    const houseGap = houseDy >= 2 ? 1.4 : 2.0
    const houseCx = Math.round(prev.cx + (rng() - 0.5) * 2)
    const houseCz = Math.round(prev.cz - (prev.rz + houseRz + houseGap))
    const houseIsl = makeIsland(SPINE_COUNT + 1, 'house', houseCx, houseCz, houseY, houseRx, houseRz, 16, {
      isSpine: true,
      mantleHop: houseDy >= 2,
      hasBalloon: true,
    })
    // Cabin (13x11x14) anchor so front porch faces South (+Z) with a generous approach meadow
    const houseAnchor = {
      x: houseIsl.cx - 6,
      y: houseIsl.topY,
      z: houseIsl.cz - 8,
    }
    const housePad = {
      minX: houseAnchor.x - 1,
      maxX: houseAnchor.x + 13,
      minZ: houseAnchor.z - 1,
      maxZ: houseAnchor.z + 14,
    }
    // Framing pine trees behind and beside the rustic house
    const houseTreeOffsets = [
      [-9, -5, 8],
      [9, -4, 7],
      [-9, 3, 6],
      [9, 4, 8],
      [0, -10, 9],
    ]
    for (const [ox, oz, h] of houseTreeOffsets) {
      const tx = houseIsl.cx + ox
      const tz = houseIsl.cz + oz
      if (this._skyIslandContains(houseIsl, tx, tz) &&
          (tx < housePad.minX || tx > housePad.maxX || tz < housePad.minZ || tz > housePad.maxZ)) {
        houseIsl.trees.push({ x: tx, z: tz, h })
      }
    }
    houseIsl.balloonPos = {
      x: houseIsl.cx + 5.5,
      y: houseIsl.topY + 6.5,
      z: houseIsl.cz + 8.5,
    }
    islands.push(houseIsl)

    // 4. Verify & repair parkour connectivity from spawn island -> every spine hop -> house island
    const spineChain = islands.slice() // [spawn, 1..SPINE_COUNT, house]
    let repairs = 0
    const MAX_REPAIRS = 20
    const repairBridges = []
    for (let i = 0; i < spineChain.length - 1 && repairs < MAX_REPAIRS; i++) {
      let curA = spineChain[i]
      const targetB = spineChain[i + 1]
      const targetPad = targetB.kind === 'house' ? housePad : null
      let cellsB = this._getSkyIslandCells(targetB, targetPad)
      let guard = 0
      while (guard++ < 4 && repairs < MAX_REPAIRS) {
        const padA = curA.kind === 'house' ? housePad : null
        const cellsA = this._getSkyIslandCells(curA, padA)
        const closest = this._closestSkyIslandPair(cellsA, cellsB)
        if (!closest.a || !closest.b) break
        if (this._canJumpSkyIslandHop(curA.topY, targetB.topY, closest.dist)) {
          break
        }
        // Insert a small guaranteed stepping-stone island midway between closest cells
        const mx = Math.round((closest.a[0] + closest.b[0]) * 0.5)
        const mz = Math.round((closest.a[1] + closest.b[1]) * 0.5)
        const dy = targetB.topY - curA.topY
        const midY = dy > 1 ? curA.topY + 1 : (dy < -3 ? curA.topY - 2 : Math.round((curA.topY + targetB.topY) * 0.5))
        const bridge = makeIsland(100 + repairs, 'small', mx, mz, midY, 2.2, 2.2, 4, {
          isSpine: true,
        })
        islands.push(bridge)
        repairBridges.push(bridge)
        repairs++
        curA = bridge
      }
    }

    // Final BFS graph verification across all spine + repair islands (spawn -> house)
    const navIslands = islands.filter((isl) => isl.isSpine)
    const navCells = navIslands.map((isl) => this._getSkyIslandCells(isl, isl.kind === 'house' ? housePad : null))
    const visited = new Uint8Array(navIslands.length)
    const houseIdx = navIslands.findIndex((isl) => isl.kind === 'house')
    const queue = [0]
    visited[0] = 1
    while (queue.length > 0) {
      const ci = queue.shift()
      for (let ni = 0; ni < navIslands.length; ni++) {
        if (visited[ni]) continue
        const pair = this._closestSkyIslandPair(navCells[ci], navCells[ni])
        if (pair.a && pair.b && this._canJumpSkyIslandHop(navIslands[ci].topY, navIslands[ni].topY, pair.dist)) {
          visited[ni] = 1
          queue.push(ni)
        }
      }
    }
    const pathVerified = houseIdx >= 0 && visited[houseIdx] === 1

    // 5. Scenic ambient islands drifting around the horizon
    const ambientCount = 22
    const minZ = Math.min(spawnIsl.cz, houseIsl.cz) - 35
    const maxZ = Math.max(spawnIsl.cz, houseIsl.cz) + 35
    for (let k = 0; k < ambientCount; k++) {
      let placed = false
      for (let attempt = 0; attempt < 24 && !placed; attempt++) {
        const ax = (rng() - 0.5) * 180
        const az = minZ + rng() * (maxZ - minZ)
        const arx = rng() < 0.25 ? (5.5 + rng() * 2.5) : (2.4 + rng() * 2.4)
        const arz = rng() < 0.25 ? (5.5 + rng() * 2.5) : (2.4 + rng() * 2.4)
        const ay = 26 + Math.floor(rng() * 38)
        let tooClose = false
        for (let j = 0; j < islands.length; j++) {
          const other = islands[j]
          const minSep = Math.max(arx, arz) + Math.max(other.rx, other.rz) + (other.isSpine ? 10 : 7)
          if (distSqXZ(ax, az, other.cx, other.cz) < minSep * minSep) {
            tooClose = true
            break
          }
        }
        if (tooClose) continue
        const kind = Math.max(arx, arz) >= 5.2 ? 'large' : (Math.max(arx, arz) >= 3.6 ? 'medium' : 'small')
        const amb = makeIsland(200 + k, kind, ax, az, ay, arx, arz, kind === 'large' ? 11 : 6, {
          isSpine: false,
          hasBalloon: rng() < 0.35,
        })
        if (kind === 'large') {
          const tc = 1 + (rng() < 0.65 ? 1 : 0)
          for (let t = 0; t < tc; t++) {
            const tx = Math.round(amb.cx + (rng() - 0.5) * (arx * 0.9))
            const tz = Math.round(amb.cz + (rng() - 0.5) * (arz * 0.9))
            if (this._skyIslandContains(amb, tx, tz)) {
              amb.trees.push({ x: tx, z: tz, h: 6 + Math.floor(rng() * 4) })
            }
          }
        }
        if (amb.hasBalloon) {
          amb.balloonPos = {
            x: amb.cx + 0.5 + (rng() - 0.5) * 4,
            y: amb.topY + 3.0 + rng() * 3.0,
            z: amb.cz + 0.5 + (rng() - 0.5) * 4,
          }
        }
        islands.push(amb)
        placed = true
      }
    }

    // Face the player toward the first parkour island on spawn
    const firstTarget = spineChain[1]
    const faceYaw = firstTarget
      ? (Math.atan2(firstTarget.cz - spawnIsl.cz, firstTarget.cx - spawnIsl.cx) * 180) / Math.PI
      : -90

    const spawnPos = {
      x: spawnIsl.cx + 0.5,
      y: spawnIsl.topY + 1.0,
      z: spawnIsl.cz + 0.5,
      yaw: faceYaw,
    }
    const bedPos = {
      x: houseAnchor.x + 3.5,
      y: houseAnchor.y + 1.5,
      z: houseAnchor.z + 3.5,
    }

    this._skyIslandsLayout = {
      islands,
      spawnIsland: spawnIsl,
      houseIsland: houseIsl,
      houseAnchor,
      housePad,
      spawnPos,
      bedPos,
      pathVerified,
      repairsApplied: repairs,
    }
    return this._skyIslandsLayout
  }

  generateDreamSkyIslandsChunk(chunk, ids) {
    const layout = this.getSkyIslandsLayout()
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const {
      grassId,
      dirtId,
      stoneId,
      pineLogId,
      pineLeavesId,
      tallGrassId,
      forestFernId,
      forestBrushId,
      berryBushId,
      woodenLampPostId,
    } = ids
    const campfireId = BLOCKS.CAMPFIRE

    const houseIsl = layout.houseIsland
    const houseAnchor = layout.houseAnchor
    const housePad = layout.housePad

    const setWorldIfInChunk = (wx, wy, wz, id, meta = 0) => {
      if (id <= 0 || wy < 1 || wy >= CHUNK_HEIGHT) return
      if (wx < startX || wx > endX || wz < startZ || wz > endZ) return
      const lx = wx - startX
      const lz = wz - startZ
      chunk.setLocal(lx, wy, lz, id)
      if (meta) chunk.setMetaLocal(lx, wy, lz, meta)
    }

    // 1. Stamp terrain & undersides for all islands intersecting this chunk
    for (let i = 0; i < layout.islands.length; i++) {
      const isl = layout.islands[i]
      if (isl.maxX < startX || isl.minX > endX || isl.maxZ < startZ || isl.minZ > endZ) continue

      const x0 = Math.max(startX, isl.minX)
      const x1 = Math.min(endX, isl.maxX)
      const z0 = Math.max(startZ, isl.minZ)
      const z1 = Math.min(endZ, isl.maxZ)
      const topY = isl.topY

      for (let wx = x0; wx <= x1; wx++) {
        for (let wz = z0; wz <= z1; wz++) {
          if (!this._skyIslandContains(isl, wx, wz)) continue
          const rn = Math.min(1.0, this._skyIslandRadiusNorm(isl, wx, wz))
          const h1 = this.hash2D(wx, wz, 313)
          const h2 = this.hash2D(wx, wz, 797)

          // Tapered rocky underside cone with organic stalactite crags
          const cone = Math.pow(Math.max(0, 1 - rn * rn), 0.72)
          const crag = (h1 - 0.35) * (rn < 0.6 ? 3.2 : 1.4)
          const totalDepth = Math.max(1, Math.round(isl.depth * cone + crag))
          const dirtLayers = Math.min(totalDepth, (rn > 0.78 ? 1 : (h2 < 0.45 ? 2 : 3)))

          setWorldIfInChunk(wx, topY, wz, grassId)
          for (let d = 1; d <= totalDepth; d++) {
            const wy = topY - d
            if (wy < 1) break
            setWorldIfInChunk(wx, wy, wz, d <= dirtLayers ? dirtId : stoneId)
          }

          // Surface foliage (keep spawn spot, campfire/lamp, tree trunks, and cabin pad clear)
          const inHousePad = isl.kind === 'house' &&
            wx >= housePad.minX && wx <= housePad.maxX &&
            wz >= housePad.minZ && wz <= housePad.maxZ
          const nearSpawn = isl.kind === 'spawn' && distSqXZ(wx, wz, isl.cx, isl.cz) < 3.24
          const nearCamp = isl.campfirePos && distSqXZ(wx, wz, isl.campfirePos.x, isl.campfirePos.z) < 3.24
          const nearLamp = isl.lampPos && distSqXZ(wx, wz, isl.lampPos.x, isl.lampPos.z) < 1.44
          const onTree = isl.trees.some((t) => t.x === wx && t.z === wz)
          const isHouseApproach = isl.kind === 'house' &&
            Math.abs(wx - (houseAnchor.x + 6)) <= 1 && wz >= houseAnchor.z + 13 && wz <= isl.maxZ
          if (!inHousePad && !nearSpawn && !nearCamp && !nearLamp && !onTree && !isHouseApproach) {
            const fRoll = this.hash2D(wx, wz, 1511)
            if (fRoll < 0.14 && tallGrassId) {
              setWorldIfInChunk(wx, topY + 1, wz, tallGrassId, Math.floor(h2 * 3))
            } else if (fRoll < 0.21 && forestFernId) {
              setWorldIfInChunk(wx, topY + 1, wz, forestFernId)
            } else if (fRoll < 0.25 && forestBrushId && rn > 0.35) {
              setWorldIfInChunk(wx, topY + 1, wz, forestBrushId)
            } else if (fRoll < 0.285 && berryBushId && rn > 0.30) {
              setWorldIfInChunk(wx, topY + 1, wz, berryBushId, Math.floor(h1 * 4))
            }
          }
        }
      }

      // 2. Campfire & wooden lamp post landmarks
      if (isl.hasCampfire && isl.campfirePos && campfireId) {
        setWorldIfInChunk(isl.campfirePos.x, topY + 1, isl.campfirePos.z, campfireId)
      }
      if (isl.hasLampPost && isl.lampPos && woodenLampPostId) {
        setWorldIfInChunk(isl.lampPos.x, topY + 1, isl.lampPos.z, woodenLampPostId)
        setWorldIfInChunk(isl.lampPos.x, topY + 2, isl.lampPos.z, woodenLampPostId)
      }

      // 3. Drifting balloon spawns (emitted once from the chunk containing the balloon)
      if (isl.hasBalloon && isl.balloonPos) {
        const bx = Math.floor(isl.balloonPos.x)
        const bz = Math.floor(isl.balloonPos.z)
        if (bx >= startX && bx <= endX && bz >= startZ && bz <= endZ) {
          this.pendingMobSpawns.push({
            id: 'balloon',
            x: isl.balloonPos.x,
            y: isl.balloonPos.y,
            z: isl.balloonPos.z,
          })
        }
      }
    }

    // 4. Pine trees (canopy may spill across chunk borders — filter per-block cleanly)
    for (let i = 0; i < layout.islands.length; i++) {
      const isl = layout.islands[i]
      if (isl.trees.length === 0) continue
      const pad = 4
      if (isl.maxX + pad < startX || isl.minX - pad > endX || isl.maxZ + pad < startZ || isl.minZ - pad > endZ) continue
      const baseY = isl.topY + 1
      for (let t = 0; t < isl.trees.length; t++) {
        const tree = isl.trees[t]
        if (tree.x + 3 < startX || tree.x - 3 > endX || tree.z + 3 < startZ || tree.z - 3 > endZ) continue
        const h = tree.h
        // Trunk
        for (let y = 0; y < h; y++) {
          setWorldIfInChunk(tree.x, baseY + y, tree.z, pineLogId)
        }
        // Conical layered pine canopy
        const canopyStart = Math.max(2, Math.floor(h * 0.34))
        for (let y = canopyStart; y <= h + 1; y++) {
          const fromTop = (h + 1) - y
          const r = fromTop <= 0 ? 0 : (fromTop === 1 ? 1 : (fromTop % 2 === 0 ? 2 : 1))
          const maxR = Math.min(2, r + (fromTop >= 4 ? 1 : 0))
          for (let dx = -maxR; dx <= maxR; dx++) {
            for (let dz = -maxR; dz <= maxR; dz++) {
              if (dx === 0 && dz === 0 && y < h) continue
              const manh = Math.abs(dx) + Math.abs(dz)
              if (manh > maxR + (maxR >= 2 ? 1 : 0)) continue
              if (maxR >= 2 && Math.abs(dx) === maxR && Math.abs(dz) === maxR) continue
              setWorldIfInChunk(tree.x + dx, baseY + y, tree.z + dz, pineLeavesId)
            }
          }
        }
      }
    }

    // 5. Editable Rustic House structure on the exit island
    if (houseIsl.maxX >= startX && houseIsl.minX <= endX && houseIsl.maxZ >= startZ && houseIsl.minZ <= endZ) {
      const houseStruct = Registry.getStructure('dream_rustic_house')
      if (houseStruct?.blocks && houseStruct?.palette) {
        const ax = houseAnchor.x
        const ay = houseAnchor.y
        const az = houseAnchor.z
        this.stampStructureInChunk(chunk, houseStruct, ax, ay, az, 0)
        this._syncDreamStructureMetadata(houseStruct, ax, ay, az, startX, startZ, endX, endZ, { isStormCastle: false })
      }
    }
  }

  // SITE B: DR. VANCE POCKET DIMENSION
  generateVancePocketChunk(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const arena = Registry.getStructure('vance_arena')
    if (arena?.blocks && arena?.palette) {
      const ax = -20
      const ay = 1
      const az = -20
      const [sx, , sz] = arena.size || [41, 18, 41]
      if (ax + sx - 1 >= startX && ax <= endX && az + sz - 1 >= startZ && az <= endZ) {
        this.stampStructureInChunk(chunk, arena, ax, ay, az, 0)
      }
    }

    // Drifting fractured lab/Backrooms shards floating in the void perimeter outside the arena
    const concreteId = ids?.concreteId || Registry.getBlockNum('concrete')
    const yellowWallId = Registry.getBlockNum('yellow_wall') || concreteId
    const glitchId = Registry.getBlockNum('binary_glitch_block') || concreteId
    const r = this.hash2D(chunk.cx, chunk.cz, 9311)
    if (r > 0.45 && (Math.abs(chunk.cx) >= 1 || Math.abs(chunk.cz) >= 1)) {
      const bx = Math.floor(this.hash2D(chunk.cx, chunk.cz, 9312) * (CHUNK_WIDTH - 2)) + 1
      const bz = Math.floor(this.hash2D(chunk.cx, chunk.cz, 9313) * (CHUNK_DEPTH - 2)) + 1
      const wx = startX + bx
      const wz = startZ + bz
      if (Math.hypot(wx, wz) > 23) {
        const by = 4 + Math.floor(this.hash2D(chunk.cx, chunk.cz, 9314) * 12)
        const mat = r > 0.8 ? glitchId : (r > 0.62 ? yellowWallId : concreteId)
        if (mat) {
          chunk.setLocal(bx, by, bz, mat)
          if (by + 1 < CHUNK_HEIGHT - 1) chunk.setLocal(bx, by + 1, bz, mat)
        }
      }
    }
  }

  // LOCKDOWN OVERRIDE ROOM (ARMORY + CONTROL ROOM HYBRID)

  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(VoxelWorldClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
