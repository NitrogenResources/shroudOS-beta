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

export function installSubstructureWorld(VoxelWorldClass, deps) {
  const { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH, BLOCKS, DEV_SEED, MAIN_ELEVATOR_CELL, SUBSTRUCTURE_HOTEL_CELL, SUBSTRUCTURE_EXIT_CELL, SUBSTRUCTURE_ARCADE_CELL, SUBSTRUCTURE_OFFICE_CELL, SUBSTRUCTURE_ARMORY_CELL, SUBSTRUCTURE_POWER_ROOM_CELL, SUBSTRUCTURE_SECURITY_CELL } = deps
  class _Methods {
  stampElevatorForChunk(chunk, site, ids, carveApproach = false, approachFloorId = null) {
    if (!site) return
    const {
      stoneId, elevatorWallId, elevatorDoorId, elevatorButtonId, elevatorFloorId, wallSconceId,
      yFloor, rFloor, whiteTileId, oakPlanksId, partyFloorId, concreteId, hotelCarpetId,
    } = ids
    if (!elevatorWallId || !elevatorDoorId || !elevatorButtonId || !elevatorFloorId) return

    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const maxReach = carveApproach ? 9 : 4
    if (
      site.ex + maxReach < startX || site.ex - maxReach > endX ||
      site.ez + maxReach < startZ || site.ez - maxReach > endZ
    ) {
      return
    }

    const { fwd, right } = this.getElevatorBasis(site.facing)
    const floorY = this.floorY
    const dy = this.floorOffset
    const topCap = this.topCapY

    const defaultApproachFloor = () => {
      if (approachFloorId) return approachFloorId
      if (this.dimension === 'substructure') return hotelCarpetId || oakPlanksId
      const pal = Registry.getBiomeDef(site.biome)?.surroundingPalette
      return (pal?.floor && Registry.getBlockNum(pal.floor)) || yFloor
    }

    // 1. Optional vestibule & connecting approach in front of the elevator door (along = 3..9, side = -1..1)
    if (carveApproach) {
      const floorFill = defaultApproachFloor()
      for (let along = 3; along <= 9; along++) {
        for (let side = -1; side <= 1; side++) {
          const wx = site.ex + fwd[0] * along + right[0] * side
          const wz = site.ez + fwd[1] * along + right[1] * side
          if (wx < startX || wx > endX || wz < startZ || wz > endZ) continue
          if (this.isSpawnRoomColumn(wx, wz)) continue
          const lx = wx - startX
          const lz = wz - startZ
          for (let y = 0; y < floorY; y++) {
            if (chunk.getLocal(lx, y, lz) === BLOCKS.AIR) chunk.setLocal(lx, y, lz, stoneId)
          }
          if (chunk.getLocal(lx, floorY, lz) === BLOCKS.AIR) {
            chunk.setLocal(lx, floorY, lz, floorFill)
          }
          for (let y = floorY + 1; y <= floorY + 3; y++) {
            chunk.setLocal(lx, y, lz, BLOCKS.AIR)
            chunk.setMetaLocal(lx, y, lz, 0)
          }
        }
      }
    }

    // 2. Sealed 5x5 Elevator Shaft & Cabin (along = -2..2, side = -2..2)
    for (let along = -2; along <= 2; along++) {
      for (let side = -2; side <= 2; side++) {
        const wx = site.ex + fwd[0] * along + right[0] * side
        const wz = site.ez + fwd[1] * along + right[1] * side
        if (wx < startX || wx > endX || wz < startZ || wz > endZ) continue
        const lx = wx - startX
        const lz = wz - startZ

        for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
        const isInterior = Math.abs(along) <= 1 && Math.abs(side) <= 1
        const isDoorCol = along === 2 && side === 0

        chunk.setLocal(lx, floorY, lz, (isInterior || isDoorCol) ? elevatorFloorId : elevatorWallId)
        chunk.setMetaLocal(lx, floorY, lz, 0)

        for (let y = floorY + 1; y <= topCap; y++) {
          if (y >= 7 + dy) {
            chunk.setLocal(lx, y, lz, elevatorWallId)
            chunk.setMetaLocal(lx, y, lz, 0)
          } else if (isDoorCol && (y === 4 + dy || y === 5 + dy)) {
            chunk.setLocal(lx, y, lz, elevatorDoorId)
            chunk.setMetaLocal(lx, y, lz, (site.facing & 3) | (y === 5 + dy ? 8 : 0))
          } else if (isInterior) {
            if (along === -1 && side === 0 && y === 6 + dy && wallSconceId) {
              chunk.setLocal(lx, y, lz, wallSconceId)
              chunk.setMetaLocal(lx, y, lz, site.facing & 3)
            } else {
              chunk.setLocal(lx, y, lz, BLOCKS.AIR)
              chunk.setMetaLocal(lx, y, lz, 0)
            }
          } else {
            chunk.setLocal(lx, y, lz, elevatorWallId)
            chunk.setMetaLocal(lx, y, lz, 0)
          }
        }
      }
    }

    // 3. Exterior call button mounted right beside door at (along = 3, side = 1, y = 5 + dy)
    {
      const bx = site.ex + fwd[0] * 3 + right[0] * 1
      const bz = site.ez + fwd[1] * 3 + right[1] * 1
      if (bx >= startX && bx <= endX && bz >= startZ && bz <= endZ) {
        const lx = bx - startX
        const lz = bz - startZ
        chunk.setLocal(lx, 5 + dy, lz, elevatorButtonId)
        chunk.setMetaLocal(lx, 5 + dy, lz, site.facing & 3)
      }
    }

    // 4. Interior exit call button mounted inside cabin beside door at (along = 1, side = 1, y = 5 + dy)
    {
      const ibx = site.ex + fwd[0] * 1 + right[0] * 1
      const ibz = site.ez + fwd[1] * 1 + right[1] * 1
      if (ibx >= startX && ibx <= endX && ibz >= startZ && ibz <= endZ) {
        const lx = ibx - startX
        const lz = ibz - startZ
        chunk.setLocal(lx, 5 + dy, lz, elevatorButtonId)
        chunk.setMetaLocal(lx, 5 + dy, lz, (site.facing + 2) & 3)
      }
    }
  }

  stampMainElevatorsForChunk(chunk, ids, biomeCache = null) {
    if ((this.dimension !== 'main' && this.dimension !== 'lockdown') || this.seed === DEV_SEED) return
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const cgxMin = Math.floor((startX - 12) / MAIN_ELEVATOR_CELL)
    const cgxMax = Math.floor((startX + CHUNK_WIDTH + 12) / MAIN_ELEVATOR_CELL)
    const cgzMin = Math.floor((startZ - 12) / MAIN_ELEVATOR_CELL)
    const cgzMax = Math.floor((startZ + CHUNK_DEPTH + 12) / MAIN_ELEVATOR_CELL)
    for (let cgz = cgzMin; cgz <= cgzMax; cgz++) {
      for (let cgx = cgxMin; cgx <= cgxMax; cgx++) {
        const site = this.getMainElevatorForCell(cgx, cgz)
        if (site) {
          this.stampElevatorForChunk(chunk, site, ids, false)
        }
      }
    }
  }

  hasHotelCorridorNS(hx, hz) {
    if (hx === 0 && hz === 0) return true
    if ((hx & 1) === 0) return true
    return this.hash2D(hx, hz, 8301) < 0.72
  }

  hasHotelCorridorEW(hx, hz) {
    if (hx === 0 && hz === 0) return true
    if ((hz & 1) === 0) return true
    return this.hash2D(hx, hz, 8307) < 0.72
  }

  generateHotelLobbyColumn(chunk, lx, lz, wx, wz, ids) {
    const {
      stoneId, hotelCarpetId, hotelWallId, hotelCeilingId, hotelTrimId,
      oakPlanksId, wallSconceId, bookshelfId, deskId, chairId, computerId,
      candelabraId, chestId, paintingId, vendingMachineId, flashingLightId,
    } = ids

    const floorY = this.floorY
    const dy = this.floorOffset
    const topY = this.roofTopY

    for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)

    const inMainHall = Math.abs(wx) <= 11 && wz >= -11 && wz <= 11
    if (!inMainHall) {
      chunk.setLocal(lx, floorY, lz, oakPlanksId)
      for (let y = floorY + 1; y <= topY; y++) chunk.setLocal(lx, y, lz, hotelWallId)
      return
    }

    const onPerimeter = wx === -11 || wx === 11 || wz === -11 || wz === 11
    const isEastExit = wx === 11 && wz >= -3 && wz <= 2
    const isWestExit = wx === -11 && wz >= -3 && wz <= 2
    const isSouthExit = wz === 11 && wx >= -3 && wx <= 2
    const isExitArch = isEastExit || isWestExit || isSouthExit

    // Floor: crimson runner down lobby core + oak border + mahogany corner trim
    const onRunner = (Math.abs(wx) <= 3) || (wz >= -3 && wz <= 2)
    chunk.setLocal(lx, floorY, lz, onRunner ? hotelCarpetId : oakPlanksId)

    if (onPerimeter) {
      if (isExitArch) {
        for (let y = 4 + dy; y <= 7 + dy; y++) chunk.setLocal(lx, y, lz, BLOCKS.AIR)
        for (let y = 8 + dy; y <= topY; y++) chunk.setLocal(lx, y, lz, hotelTrimId)
        return
      }
      const isCorner = Math.abs(wx) === 11 && Math.abs(wz) === 11
      const isArchFrame =
        ((wx === -11 || wx === 11) && (wz === -4 || wz === 3)) ||
        (wz === 11 && (wx === -4 || wx === 3))
      for (let y = 4 + dy; y <= topY; y++) {
        chunk.setLocal(lx, y, lz, (isCorner || isArchFrame) ? hotelTrimId : hotelWallId)
      }
      return
    }

    // Lobby Ceiling at y = 10 + dy, roof seal y = 11 + dy .. topY
    const isLobbyLight = (wx === -5 || wx === 5) && (wz === -5 || wz === 5)
    chunk.setLocal(lx, 10 + dy, lz, isLobbyLight ? (flashingLightId || hotelCeilingId) : hotelCeilingId)
    chunk.setLocal(lx, 11 + dy, lz, hotelWallId)
    chunk.setLocal(lx, topY, lz, hotelWallId)

    // Lobby corner pillars & pilasters
    if ((wx === -5 || wx === 5) && (wz === -5 || wz === 5)) {
      for (let y = 4 + dy; y <= 9 + dy; y++) chunk.setLocal(lx, y, lz, hotelTrimId)
      return
    }

    // Wall sconces & paintings around lobby walls
    if (wz === -10 && (wx === -4 || wx === 4)) {
      chunk.setLocal(lx, 6 + dy, lz, wallSconceId)
      chunk.setMetaLocal(lx, 6 + dy, lz, 0)
    } else if (wz === 10 && (wx === -7 || wx === 7)) {
      chunk.setLocal(lx, 6 + dy, lz, wallSconceId)
      chunk.setMetaLocal(lx, 6 + dy, lz, 2)
    } else if (wx === -10 && (wz === -7 || wz === 6)) {
      chunk.setLocal(lx, 6 + dy, lz, wallSconceId)
      chunk.setMetaLocal(lx, 6 + dy, lz, 3)
    } else if (wx === 10 && (wz === -7 || wz === 6)) {
      chunk.setLocal(lx, 6 + dy, lz, wallSconceId)
      chunk.setMetaLocal(lx, 6 + dy, lz, 1)
    } else if (wz === -10 && (wx === -8 || wx === 7)) {
      const lobbyPaintVar = ((wx === -8 ? 6 : 14) + Math.floor(this.hash2D(0, 0, 8401) * 16)) & 15
      chunk.setLocal(lx, 6 + dy, lz, paintingId)
      chunk.setMetaLocal(lx, 6 + dy, lz, 0 | (lobbyPaintVar << 2))
    }

    // West Front Desk Counter (-9..-6, -4..2)
    if (wx === -6 && wz >= -4 && wz <= 2) {
      chunk.setLocal(lx, 4 + dy, lz, hotelTrimId)
      if (wz === -4 || wz === 2) {
        chunk.setLocal(lx, 5 + dy, lz, candelabraId)
      }
      return
    }
    if ((wx === -7 || wx === -8) && wz === 2) {
      chunk.setLocal(lx, 4 + dy, lz, hotelTrimId)
      return
    }
    if (wx === -7 && wz === -1) {
      chunk.setLocal(lx, 4 + dy, lz, deskId)
      chunk.setMetaLocal(lx, 4 + dy, lz, 1)
      chunk.setLocal(lx, 5 + dy, lz, computerId)
      chunk.setMetaLocal(lx, 5 + dy, lz, 3)
      return
    }
    if (wx === -8 && wz === -1) {
      chunk.setLocal(lx, 4 + dy, lz, chairId)
      chunk.setMetaLocal(lx, 4 + dy, lz, 1)
      return
    }
    if (wx === -9 && wz === -3) {
      chunk.setLocal(lx, 4 + dy, lz, chestId)
      chunk.setMetaLocal(lx, 4 + dy, lz, 1)
      this.seedHotelChestLoot(wx, 4 + dy, wz, 901)
      return
    }
    if (wx === -10 && wz >= -3 && wz <= 1) {
      for (let y = 4 + dy; y <= 6 + dy; y++) {
        chunk.setLocal(lx, y, lz, bookshelfId)
        chunk.setMetaLocal(lx, y, lz, 3)
      }
      return
    }

    // East Concierge Lounge stamped via 'hotel_concierge_lounge' structure in generateSubstructureChunk
    if (wx === 10 && (wz === -8 || wz === -7 || wz === 6 || wz === 7)) {
      for (let y = 4 + dy; y <= 5 + dy; y++) {
        chunk.setLocal(lx, y, lz, bookshelfId)
        chunk.setMetaLocal(lx, y, lz, 1)
      }
      return
    }
    if (wx === 9 && wz === -10 && vendingMachineId) {
      chunk.setLocal(lx, 4 + dy, lz, vendingMachineId)
      chunk.setMetaLocal(lx, 4 + dy, lz, 0)
      chunk.setLocal(lx, 5 + dy, lz, vendingMachineId)
      chunk.setMetaLocal(lx, 5 + dy, lz, 8)
    }
  }

  seedHotelChestLoot(wx, wy, wz, salt = 0) {
    this.seedContainerFromLootTable('hotel_chest', wx, wy, wz, salt)
  }

  stampHotelRoomInChunk(chunk, roomOx, roomOz, doorSide, roomSeed, ids) {
    // roomOx, roomOz is top-left interior corner (7x7 interior: rx in 0..6, rz in 0..6; enclosing walls at -1 & 7)
    // doorSide: 0 = South wall (rz=7), 1 = West wall (rx=-1), 2 = North wall (rz=-1), 3 = East wall (rx=7)
    const {
      woodenDoorId, hotelDoorId, bedId, deskId, chairId, bookshelfId, chestId, safeId,
      candelabraId, paintingId, wallSconceId, computerId, hotelCarpetId, oakPlanksId,
      cakeId, tvId,
    } = ids

    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    if (roomOx + 7 < startX || roomOx - 1 > endX || roomOz + 7 < startZ || roomOz - 1 > endZ) return

    // Map canonical room coordinates (rx in 0..6, rz in 0..6, door at (3, 7)) by rotating CW by doorSide
    const mapCoord = (rx, rz) => {
      if (doorSide === 0) return [rx, rz]
      if (doorSide === 1) return [6 - rz, rx]
      if (doorSide === 2) return [6 - rx, 6 - rz]
      return [rz, 6 - rx]
    }
    const placeBlock = (rx, rz, y, blockId, baseMeta = 0) => {
      if (!blockId) return
      const [mr, mz] = mapCoord(rx, rz)
      const wx = roomOx + mr
      const wz = roomOz + mz
      if (wx < startX || wx > endX || wz < startZ || wz > endZ) return
      const lx = wx - startX
      const lz = wz - startZ
      const def = Registry.getBlock(blockId)
      let meta = baseMeta
      if (def?.directional) {
        const hi = baseMeta & ~3
        const lo = (baseMeta + doorSide) & 3
        meta = hi | lo
      }
      chunk.setLocal(lx, y, lz, blockId)
      chunk.setMetaLocal(lx, y, lz, meta)
    }

    const floorY = this.floorY
    const dy = this.floorOffset

    // Carpet rug inside guest room
    for (let rz = 2; rz <= 5; rz++) {
      for (let rx = 1; rx <= 5; rx++) {
        placeBlock(rx, rz, floorY, hotelCarpetId, 0)
      }
    }

    // Mahogany hotel room door opening onto corridor
    const doorBlockId = hotelDoorId || woodenDoorId
    placeBlock(3, 7, 4 + dy, doorBlockId, 2 | 16)
    placeBlock(3, 7, 5 + dy, doorBlockId, 2 | 8 | 16)

    // Roll TV & VHS tape chance deterministically per Hotel room
    const tvRoll = this.hash2D(roomOx, roomOz, 8591)
    const hasTv = tvId && tvRoll < 0.66
    const hasTape = hasTv && this.hash2D(roomOx, roomOz, 8599) < 0.72
    const tvMeta = hasTape ? 8 : 0 // bit 4=0 (ON), bit 8=hasTape

    // Style 0..2: Deluxe Suite (0, 1) or Lounge Suite (2)
    const variant = Math.floor(roomSeed * 3) % 3
    if (variant === 0 || variant === 1) {
      // Guest Bed against North back wall: foot at (1, 1), head at (1, 0), facing=2
      placeBlock(1, 1, 4 + dy, bedId, 2)
      placeBlock(1, 0, 4 + dy, bedId, 2 | 8)
      // Nightstand + Candelabra
      placeBlock(2, 0, 4 + dy, deskId, 0)
      placeBlock(2, 0, 5 + dy, candelabraId, 0)
      // Wall Sconce & Painting
      placeBlock(3, 0, 6 + dy, wallSconceId, 0)
      const roomPaintVar = Math.floor(this.hash2D(roomOx, roomOz, 8611) * 16) & 15
      placeBlock(1, 0, 6 + dy, paintingId, 0 | (roomPaintVar << 2))
      // Writing Desk + Computer/Candelabra + Chair facing desk
      placeBlock(5, 0, 4 + dy, deskId, 0)
      if (roomSeed > 0.35) {
        placeBlock(5, 0, 5 + dy, computerId, 2)
      } else {
        placeBlock(5, 0, 5 + dy, candelabraId, 0)
      }
      placeBlock(5, 1, 4 + dy, chairId, 0)
      // Bookshelves along West wall
      placeBlock(0, 3, 4 + dy, bookshelfId, 3)
      placeBlock(0, 3, 5 + dy, bookshelfId, 3)
      placeBlock(0, 4, 4 + dy, bookshelfId, 3)
      placeBlock(0, 4, 5 + dy, bookshelfId, 3)
      // Optional TV on stand centered at (3, 0) facing South (0) via 'hotel_tv_stand'
      if (hasTv) {
        const tvStandStruct = Registry.getStructure('hotel_tv_stand')
        if (tvStandStruct) {
          const [tr, tz] = mapCoord(3, 0)
          this.stampStructureInChunk(chunk, tvStandStruct, roomOx + tr, 4 + dy, roomOz + tz, doorSide)
        } else {
          placeBlock(3, 0, 4 + dy, deskId, 0)
        }
        placeBlock(3, 0, 5 + dy, tvId, tvMeta | 0)
      }
      // Chest + optional Safe along East wall
      placeBlock(6, 4, 4 + dy, chestId, 3)
      const [crx, crz] = mapCoord(6, 4)
      const cwx = roomOx + crx
      const cwz = roomOz + crz
      if (cwx >= startX && cwx <= endX && cwz >= startZ && cwz <= endZ) {
        this.seedHotelChestLoot(cwx, 4 + dy, cwz, Math.floor(roomSeed * 1000))
      }
      if (roomSeed > 0.65 && safeId) {
        placeBlock(6, 2, 4 + dy, safeId, 1)
      }
    } else {
      // Cozy Hotel Parlor / Twin Suite: bed on East side + dining table & cake + bookshelves
      placeBlock(5, 1, 4 + dy, bedId, 2)
      placeBlock(5, 0, 4 + dy, bedId, 2 | 8)
      placeBlock(4, 0, 4 + dy, deskId, 0)
      placeBlock(4, 0, 5 + dy, candelabraId, 0)
      placeBlock(3, 0, 6 + dy, wallSconceId, 0)
      const parlorPaintVar = Math.floor(this.hash2D(roomOx, roomOz, 8613) * 16) & 15
      placeBlock(5, 0, 6 + dy, paintingId, 0 | (parlorPaintVar << 2))
      // Lounge table with cake & 2 chairs
      placeBlock(1, 3, 4 + dy, oakPlanksId, 0)
      if (cakeId) placeBlock(1, 3, 5 + dy, cakeId, 0)
      placeBlock(1, 2, 4 + dy, chairId, 2)
      placeBlock(1, 4, 4 + dy, chairId, 0)
      // Optional TV on stand against North wall facing South (0) via 'hotel_tv_stand'
      if (hasTv) {
        const tvStandStruct = Registry.getStructure('hotel_tv_stand')
        if (tvStandStruct) {
          const [tr, tz] = mapCoord(3, 0)
          this.stampStructureInChunk(chunk, tvStandStruct, roomOx + tr, 4 + dy, roomOz + tz, doorSide)
        } else {
          placeBlock(3, 0, 4 + dy, deskId, 0)
        }
        placeBlock(3, 0, 5 + dy, tvId, tvMeta | 0)
      }
      // Bookshelves + Chest
      placeBlock(0, 0, 4 + dy, bookshelfId, 3)
      placeBlock(0, 0, 5 + dy, bookshelfId, 3)
      placeBlock(1, 0, 4 + dy, bookshelfId, 0)
      placeBlock(6, 5, 4 + dy, chestId, 3)
      const [crx, crz] = mapCoord(6, 5)
      const cwx = roomOx + crx
      const cwz = roomOz + crz
      if (cwx >= startX && cwx <= endX && cwz >= startZ && cwz <= endZ) {
        this.seedHotelChestLoot(cwx, 4 + dy, cwz, Math.floor(roomSeed * 1000))
      }
    }
  }

  generateSubstructureChunk(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const {
      stoneId, hotelCarpetId, hotelWallId, hotelCeilingId, hotelTrimId,
      oakPlanksId, wallSconceId, paintingId, flashingLightId,
    } = ids

    const macroCellCache = new Map()
    const isMacroCell = (hx, hz) => {
      const ck = chunkKeyInt(hx, hz)
      if (macroCellCache.has(ck)) return macroCellCache.get(ck)
      const val = this.isSubstructureMacroCell(hx, hz)
      macroCellCache.set(ck, val)
      return val
    }

    const floorY = this.floorY
    const dy = this.floorOffset
    const topY = this.roofTopY

    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wx = startX + lx
        const wz = startZ + lz
        const hx = Math.floor((wx + 12) / SUBSTRUCTURE_HOTEL_CELL)
        const hz = Math.floor((wz + 12) / SUBSTRUCTURE_HOTEL_CELL)

        if (hx === 0 && hz === 0) {
          this.generateHotelLobbyColumn(chunk, lx, lz, wx, wz, ids)
          continue
        }
        if (isMacroCell(hx, hz)) continue

        const rlx = ((wx + 12) % SUBSTRUCTURE_HOTEL_CELL + SUBSTRUCTURE_HOTEL_CELL) % SUBSTRUCTURE_HOTEL_CELL
        const rlz = ((wz + 12) % SUBSTRUCTURE_HOTEL_CELL + SUBSTRUCTURE_HOTEL_CELL) % SUBSTRUCTURE_HOTEL_CELL

        for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)

        const openNS = this.hasHotelCorridorNS(hx, hz)
        const openEW = this.hasHotelCorridorEW(hx, hz)
        const inNS = openNS && rlx >= 9 && rlx <= 14
        const inEW = openEW && rlz >= 9 && rlz <= 14
        const inCenter = rlx >= 9 && rlx <= 14 && rlz >= 9 && rlz <= 14

        if (inNS || inEW || inCenter) {
          // Long Hallway column
          const isCarpetRunner =
            (inNS && rlx >= 10 && rlx <= 13) ||
            (inEW && rlz >= 10 && rlz <= 13)
          chunk.setLocal(lx, floorY, lz, isCarpetRunner ? hotelCarpetId : oakPlanksId)

          const isHallCeilLight = rlx === 11 && rlz === 11
          chunk.setLocal(lx, 9 + dy, lz, isHallCeilLight ? (flashingLightId || hotelCeilingId) : hotelCeilingId)
          for (let y = 10 + dy; y <= topY; y++) chunk.setLocal(lx, y, lz, hotelWallId)

          // Brass wall sconces mounted cleanly on corridor border walls at y = 6 + dy
          if (openNS && rlx === 9 && (rlz === 3 || rlz === 19)) {
            chunk.setLocal(lx, 6 + dy, lz, wallSconceId)
            chunk.setMetaLocal(lx, 6 + dy, lz, 3)
          } else if (openNS && rlx === 14 && (rlz === 3 || rlz === 19)) {
            chunk.setLocal(lx, 6 + dy, lz, wallSconceId)
            chunk.setMetaLocal(lx, 6 + dy, lz, 1)
          } else if (openEW && rlz === 9 && (rlx === 3 || rlx === 19)) {
            chunk.setLocal(lx, 6 + dy, lz, wallSconceId)
            chunk.setMetaLocal(lx, 6 + dy, lz, 0)
          } else if (openEW && rlz === 14 && (rlx === 3 || rlx === 19)) {
            chunk.setLocal(lx, 6 + dy, lz, wallSconceId)
            chunk.setMetaLocal(lx, 6 + dy, lz, 2)
          } else if (openNS && rlx === 9 && rlz === 6) {
            const corrPaintN = Math.floor(this.hash2D(hx, hz, 8711) * 16) & 15
            chunk.setLocal(lx, 6 + dy, lz, paintingId)
            chunk.setMetaLocal(lx, 6 + dy, lz, 3 | (corrPaintN << 2))
          } else if (openEW && rlz === 9 && rlx === 17) {
            const corrPaintE = Math.floor(this.hash2D(hx, hz, 8713) * 16) & 15
            chunk.setLocal(lx, 6 + dy, lz, paintingId)
            chunk.setMetaLocal(lx, 6 + dy, lz, 0 | (corrPaintE << 2))
          }
          continue
        }

        // Room interior vs Room/Corridor Partition Walls
        const inRoomX = (rlx >= 1 && rlx <= 7) || (rlx >= 16 && rlx <= 22)
        const inRoomZ = (rlz >= 1 && rlz <= 7) || (rlz >= 16 && rlz <= 22)
        if (inRoomX && inRoomZ) {
          chunk.setLocal(lx, floorY, lz, oakPlanksId)
          chunk.setLocal(lx, 8 + dy, lz, hotelCeilingId)
          for (let y = 9 + dy; y <= topY; y++) chunk.setLocal(lx, y, lz, hotelWallId)
        } else {
          // Partition wall or mahogany pilaster
          const isPilaster =
            (rlx === 8 || rlx === 15) && (rlz === 0 || rlz === 8 || rlz === 15 || rlz === 23) ||
            (rlz === 8 || rlz === 15) && (rlx === 0 || rlx === 23)
          chunk.setLocal(lx, floorY, lz, oakPlanksId)
          for (let y = floorY + 1; y <= topY; y++) {
            chunk.setLocal(lx, y, lz, isPilaster ? hotelTrimId : hotelWallId)
          }
        }
      }
    }

    // Stamp Hotel Lobby East Concierge Lounge from editable structure stamp
    const lobbyLounge = Registry.getStructure('hotel_concierge_lounge')
    if (lobbyLounge) {
      this.stampStructureInChunk(chunk, lobbyLounge, 8, 4 + dy, -2, 0)
    }

    // Stamp furnished hotel rooms & exit elevators overlapping this chunk
    const minHx = Math.floor((startX + 12 - 2) / SUBSTRUCTURE_HOTEL_CELL)
    const maxHx = Math.floor((startX + CHUNK_WIDTH + 12 + 2) / SUBSTRUCTURE_HOTEL_CELL)
    const minHz = Math.floor((startZ + 12 - 2) / SUBSTRUCTURE_HOTEL_CELL)
    const maxHz = Math.floor((startZ + CHUNK_DEPTH + 12 + 2) / SUBSTRUCTURE_HOTEL_CELL)

    for (let hz = minHz; hz <= maxHz; hz++) {
      for (let hx = minHx; hx <= maxHx; hx++) {
        if ((hx === 0 && hz === 0) || isMacroCell(hx, hz)) continue
        const ox = hx * SUBSTRUCTURE_HOTEL_CELL - 12
        const oz = hz * SUBSTRUCTURE_HOTEL_CELL - 12
        const openNS = this.hasHotelCorridorNS(hx, hz)
        const openEW = this.hasHotelCorridorEW(hx, hz)

        // Check if this cell hosts an Exit Elevator in its NE quadrant
        const cellsPerExit = Math.max(1, Math.round(SUBSTRUCTURE_EXIT_CELL / SUBSTRUCTURE_HOTEL_CELL))
        const egx = Math.floor(hx / cellsPerExit)
        const egz = Math.floor(hz / cellsPerExit)
        const exitSite = this.getSubstructureExitElevatorForCell(egx, egz)
        const hasExitInCell = exitSite && exitSite.hx === hx && exitSite.hz === hz

        // Check if this cell hosts a B1 Parking Garage stairwell in its NW quadrant (walls off NW room cleanly)
        const adjMacro =
          (hx - 1 === 0 && hz === 0) || isMacroCell(hx - 1, hz) ||
          (hx + 1 === 0 && hz === 0) || isMacroCell(hx + 1, hz) ||
          (hx === 0 && hz - 1 === 0) || isMacroCell(hx, hz - 1) ||
          (hx === 0 && hz + 1 === 0) || isMacroCell(hx, hz + 1)
        const hasStairwellInCell = !adjMacro && this.isHotelGarageStairwellCell(hx, hz, isMacroCell)

        const quads = [
          { qx: 1, qz: 1, nsDoor: 3, ewDoor: 0 },     // NW quadrant: East wall rlx=8, South wall rlz=8
          { qx: 16, qz: 1, nsDoor: 1, ewDoor: 0 },    // NE quadrant: West wall rlx=15, South wall rlz=8
          { qx: 1, qz: 16, nsDoor: 3, ewDoor: 2 },    // SW quadrant: East wall rlx=8, North wall rlz=15
          { qx: 16, qz: 16, nsDoor: 1, ewDoor: 2 },   // SE quadrant: West wall rlx=15, North wall rlz=15
        ]
        for (let qi = 0; qi < quads.length; qi++) {
          if (hasExitInCell && qi === 1) continue
          if (hasStairwellInCell && qi === 0) continue
          const q = quads[qi]
          const rSeed = this.hash2D(hx * 7 + qi, hz * 11 - qi, 8501)
          const doorSide = openNS && openEW
            ? (rSeed < 0.5 ? q.nsDoor : q.ewDoor)
            : (openNS ? q.nsDoor : q.ewDoor)
          this.stampHotelRoomInChunk(chunk, ox + q.qx, oz + q.qz, doorSide, rSeed, ids)
        }
      }
    }

    // Stamp Substructure Arcade Macro-Biomes (large connected 24x24 multi-room neon arcades)
    const ARCADE_PAD = 144
    const arcGxMin = Math.floor((startX + 12 - ARCADE_PAD) / SUBSTRUCTURE_ARCADE_CELL)
    const arcGxMax = Math.floor((startX + CHUNK_WIDTH + 12 + ARCADE_PAD) / SUBSTRUCTURE_ARCADE_CELL)
    const arcGzMin = Math.floor((startZ + 12 - ARCADE_PAD) / SUBSTRUCTURE_ARCADE_CELL)
    const arcGzMax = Math.floor((startZ + CHUNK_DEPTH + 12 + ARCADE_PAD) / SUBSTRUCTURE_ARCADE_CELL)
    for (let agz = arcGzMin; agz <= arcGzMax; agz++) {
      for (let agx = arcGxMin; agx <= arcGxMax; agx++) {
        const arcadeSite = this.getSubstructureArcadeSiteForSector(agx, agz)
        if (!arcadeSite) continue
        if (
          arcadeSite.boundsMaxX + 2 < startX ||
          arcadeSite.boundsMinX - 2 > startX + CHUNK_WIDTH - 1 ||
          arcadeSite.boundsMaxZ + 2 < startZ ||
          arcadeSite.boundsMinZ - 2 > startZ + CHUNK_DEPTH - 1
        ) {
          continue
        }
        this.stampSubstructureArcadeInChunk(chunk, arcadeSite, ids)
      }
    }

    // Stamp Substructure Liminal Corporate Office Macro-Biomes (large connected 24x24 multi-room office wings)
    const OFFICE_PAD = 144
    const offGxMin = Math.floor((startX + 12 + 288 - OFFICE_PAD) / SUBSTRUCTURE_OFFICE_CELL)
    const offGxMax = Math.floor((startX + CHUNK_WIDTH + 12 + 288 + OFFICE_PAD) / SUBSTRUCTURE_OFFICE_CELL)
    const offGzMin = Math.floor((startZ + 12 + 288 - OFFICE_PAD) / SUBSTRUCTURE_OFFICE_CELL)
    const offGzMax = Math.floor((startZ + CHUNK_DEPTH + 12 + 288 + OFFICE_PAD) / SUBSTRUCTURE_OFFICE_CELL)
    for (let ogz = offGzMin; ogz <= offGzMax; ogz++) {
      for (let ogx = offGxMin; ogx <= offGxMax; ogx++) {
        const officeSite = this.getSubstructureOfficeSiteForSector(ogx, ogz)
        if (!officeSite) continue
        if (
          officeSite.boundsMaxX + 2 < startX ||
          officeSite.boundsMinX - 2 > startX + CHUNK_WIDTH - 1 ||
          officeSite.boundsMaxZ + 2 < startZ ||
          officeSite.boundsMinZ - 2 > startZ + CHUNK_DEPTH - 1
        ) {
          continue
        }
        this.stampSubstructureOfficeInChunk(chunk, officeSite, ids)
      }
    }

    // Stamp Substructure Armories (semi-rare industrial armory pockets integrated cleanly with surrounding Hotel corridors)
    const armGxMin = Math.floor((startX + 12 - 16) / SUBSTRUCTURE_ARMORY_CELL)
    const armGxMax = Math.floor((startX + CHUNK_WIDTH + 12 + 16) / SUBSTRUCTURE_ARMORY_CELL)
    const armGzMin = Math.floor((startZ + 12 - 16) / SUBSTRUCTURE_ARMORY_CELL)
    const armGzMax = Math.floor((startZ + CHUNK_DEPTH + 12 + 16) / SUBSTRUCTURE_ARMORY_CELL)
    for (let agz = armGzMin; agz <= armGzMax; agz++) {
      for (let agx = armGxMin; agx <= armGxMax; agx++) {
        const armSite = this.getSubstructureArmorySiteForSector(agx, agz)
        if (!armSite) continue
        if (
          armSite.boundsMaxX + 2 < startX ||
          armSite.boundsMinX - 2 > startX + CHUNK_WIDTH - 1 ||
          armSite.boundsMaxZ + 2 < startZ ||
          armSite.boundsMinZ - 2 > startZ + CHUNK_DEPTH - 1
        ) {
          continue
        }
        this.stampSubstructureArmoryInChunk(chunk, armSite, ids)
      }
    }

    // Stamp Substructure Power Rooms (dilapidated substations with Power Calibrator for Lights Out recovery)
    const prGxMin = Math.floor((startX + 12 - 20) / SUBSTRUCTURE_POWER_ROOM_CELL)
    const prGxMax = Math.floor((startX + CHUNK_WIDTH + 12 + 20) / SUBSTRUCTURE_POWER_ROOM_CELL)
    const prGzMin = Math.floor((startZ + 12 - 20) / SUBSTRUCTURE_POWER_ROOM_CELL)
    const prGzMax = Math.floor((startZ + CHUNK_DEPTH + 12 + 20) / SUBSTRUCTURE_POWER_ROOM_CELL)
    let stampedOriginPr = false
    for (let pgz = prGzMin; pgz <= prGzMax; pgz++) {
      for (let pgx = prGxMin; pgx <= prGxMax; pgx++) {
        if (pgx === 0 && pgz === 0) stampedOriginPr = true
        const prSite = this.getSubstructurePowerRoomSiteForSector(pgx, pgz)
        if (!prSite) continue
        if (
          prSite.boundsMaxX + 2 < startX ||
          prSite.boundsMinX - 2 > startX + CHUNK_WIDTH - 1 ||
          prSite.boundsMaxZ + 2 < startZ ||
          prSite.boundsMinZ - 2 > startZ + CHUNK_DEPTH - 1
        ) {
          continue
        }
        this.stampSubstructurePowerRoomInChunk(chunk, prSite, ids)
      }
    }
    if (!stampedOriginPr) {
      const originPrSite = this.getSubstructurePowerRoomSiteForSector(0, 0)
      if (
        originPrSite &&
        originPrSite.boundsMaxX + 2 >= startX &&
        originPrSite.boundsMinX - 2 <= startX + CHUNK_WIDTH - 1 &&
        originPrSite.boundsMaxZ + 2 >= startZ &&
        originPrSite.boundsMinZ - 2 <= startZ + CHUNK_DEPTH - 1
      ) {
        this.stampSubstructurePowerRoomInChunk(chunk, originPrSite, ids)
      }
    }

    // Stamp Substructure Security Rooms (VHS tape turn-in bunker granting the Hard Drive)
    const secGxMin = Math.floor((startX + 12 - 20) / SUBSTRUCTURE_SECURITY_CELL)
    const secGxMax = Math.floor((startX + CHUNK_WIDTH + 12 + 20) / SUBSTRUCTURE_SECURITY_CELL)
    const secGzMin = Math.floor((startZ + 12 - 20) / SUBSTRUCTURE_SECURITY_CELL)
    const secGzMax = Math.floor((startZ + CHUNK_DEPTH + 12 + 20) / SUBSTRUCTURE_SECURITY_CELL)
    let stampedOriginSec = false
    for (let sgz = secGzMin; sgz <= secGzMax; sgz++) {
      for (let sgx = secGxMin; sgx <= secGxMax; sgx++) {
        if (sgx === 0 && sgz === 0) stampedOriginSec = true
        const secSite = this.getSubstructureSecurityRoomSiteForSector(sgx, sgz)
        if (!secSite) continue
        if (
          secSite.boundsMaxX + 2 < startX ||
          secSite.boundsMinX - 2 > startX + CHUNK_WIDTH - 1 ||
          secSite.boundsMaxZ + 2 < startZ ||
          secSite.boundsMinZ - 2 > startZ + CHUNK_DEPTH - 1
        ) {
          continue
        }
        this.stampSecurityRoomInChunk(chunk, secSite, ids)
      }
    }
    if (!stampedOriginSec) {
      const originSecSite = this.getSubstructureSecurityRoomSiteForSector(0, 0)
      if (
        originSecSite &&
        originSecSite.boundsMaxX + 2 >= startX &&
        originSecSite.boundsMinX - 2 <= startX + CHUNK_WIDTH - 1 &&
        originSecSite.boundsMaxZ + 2 >= startZ &&
        originSecSite.boundsMinZ - 2 <= startZ + CHUNK_DEPTH - 1
      ) {
        this.stampSecurityRoomInChunk(chunk, originSecSite, ids)
      }
    }

    // Stamp Substructure Entry Elevator (in lobby cell 0,0) and nearby Exit Elevators
    this.stampElevatorForChunk(chunk, this.getSubstructureEntryElevator(), ids, false, ids.hotelCarpetId)
    const cgxMin = Math.floor((startX + 12 - 10) / SUBSTRUCTURE_EXIT_CELL)
    const cgxMax = Math.floor((startX + CHUNK_WIDTH + 12 + 10) / SUBSTRUCTURE_EXIT_CELL)
    const cgzMin = Math.floor((startZ + 12 - 10) / SUBSTRUCTURE_EXIT_CELL)
    const cgzMax = Math.floor((startZ + CHUNK_DEPTH + 12 + 10) / SUBSTRUCTURE_EXIT_CELL)
    for (let cgz = cgzMin; cgz <= cgzMax; cgz++) {
      for (let cgx = cgxMin; cgx <= cgxMax; cgx++) {
        const site = this.getSubstructureExitElevatorForCell(cgx, cgz)
        if (site) {
          this.stampElevatorForChunk(chunk, site, ids, false, ids.hotelCarpetId)
        }
      }
    }

    // Stamp continuous subterranean B1 Parking Garage beneath all non-macro Hotel cells
    this.stampSubstructureGarageInChunk(chunk, ids, isMacroCell)
  }

  _isHotelDeadEndCell(hx, hz, isMacroCellFn) {
    if (hx === 0 && hz === 0) return false
    if (isMacroCellFn(hx, hz)) return false
    const openNS = this.hasHotelCorridorNS(hx, hz)
    const openEW = this.hasHotelCorridorEW(hx, hz)
    if (!openNS && !openEW) return false
    if (openNS !== openEW) return true
    const blockedN = (hx === 0 && hz - 1 === 0) || isMacroCellFn(hx, hz - 1) || !this.hasHotelCorridorNS(hx, hz - 1)
    const blockedS = (hx === 0 && hz + 1 === 0) || isMacroCellFn(hx, hz + 1) || !this.hasHotelCorridorNS(hx, hz + 1)
    const blockedW = (hx - 1 === 0 && hz === 0) || isMacroCellFn(hx - 1, hz) || !this.hasHotelCorridorEW(hx - 1, hz)
    const blockedE = (hx + 1 === 0 && hz === 0) || isMacroCellFn(hx + 1, hz) || !this.hasHotelCorridorEW(hx + 1, hz)
    return blockedN || blockedS || blockedW || blockedE
  }

  isHotelGarageStairwellCell(hx, hz, isMacroCellFn) {
    if (!this._isHotelDeadEndCell(hx, hz, isMacroCellFn)) return false
    const cellsPerExit = Math.max(1, Math.round(SUBSTRUCTURE_EXIT_CELL / SUBSTRUCTURE_HOTEL_CELL))
    const egx = Math.floor(hx / cellsPerExit)
    const egz = Math.floor(hz / cellsPerExit)
    const exitSite = this.getSubstructureExitElevatorForCell(egx, egz)
    if (exitSite && exitSite.hx === hx && exitSite.hz === hz) return false

    const score = this.hash2D(hx, hz, 9601)
    if (score >= 0.42) return false
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]]
    for (let i = 0; i < dirs.length; i++) {
      const nhx = hx + dirs[i][0]
      const nhz = hz + dirs[i][1]
      if (!this._isHotelDeadEndCell(nhx, nhz, isMacroCellFn)) continue
      const nScore = this.hash2D(nhx, nhz, 9601)
      if (nScore < 0.42 && (nScore < score || (nScore === score && (nhx < hx || (nhx === hx && nhz < hz))))) {
        return false
      }
    }
    return true
  }

  isHotelGarageSecurityCageCell(hx, hz, isMacroCellFn) {
    if ((hx === 0 && hz === 0) || isMacroCellFn(hx, hz)) return false
    if (this.isHotelGarageStairwellCell(hx, hz, isMacroCellFn)) return false
    const score = this.hash2D(hx, hz, 9623)
    if (score >= 0.22) return false
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]]
    for (let i = 0; i < dirs.length; i++) {
      const nhx = hx + dirs[i][0]
      const nhz = hz + dirs[i][1]
      if ((nhx === 0 && nhz === 0) || isMacroCellFn(nhx, nhz)) continue
      const nScore = this.hash2D(nhx, nhz, 9623)
      if (nScore < 0.22 && (nScore < score || (nScore === score && nhx < hx))) {
        return false
      }
    }
    return true
  }

  stampSubstructureGarageInChunk(chunk, ids, isMacroCellFn) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const concreteId = Registry.getBlockNum('concrete') || ids.stoneId
    const crackedId = Registry.getBlockNum('cracked_concrete') || concreteId
    const asphaltId = Registry.getBlockNum('asphalt') || concreteId
    const parkingLineId = Registry.getBlockNum('parking_line') || asphaltId
    const bollardId = Registry.getBlockNum('parking_bollard') || 0
    const hazardId = Registry.getBlockNum('hazard_stripe') || concreteId
    const pipeId = Registry.getBlockNum('pipe') || 0
    const flashLightId = ids.flashingLightId || Registry.getBlockNum('flashing_light') || 0
    const classicCarId = Registry.getBlockNum('classic_car') || 0
    const velumTruckId = Registry.getBlockNum('velum_utility_truck') || 0
    const paperNoteId = Registry.getBlockNum('paper_note') || 0
    const parkingSignId = Registry.getBlockNum('parking_sign') || 0

    const GARAGE_FLOOR_Y = 8
    const GARAGE_CEIL_Y = 14
    const HOTEL_FLOOR_Y = this.floorY

    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      const wx = startX + lx
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wz = startZ + lz
        const hx = Math.floor((wx + 12) / SUBSTRUCTURE_HOTEL_CELL)
        const hz = Math.floor((wz + 12) / SUBSTRUCTURE_HOTEL_CELL)
        if ((hx === 0 && hz === 0) || isMacroCellFn(hx, hz)) continue

        const rlx = ((wx + 12) % SUBSTRUCTURE_HOTEL_CELL + SUBSTRUCTURE_HOTEL_CELL) % SUBSTRUCTURE_HOTEL_CELL
        const rlz = ((wz + 12) % SUBSTRUCTURE_HOTEL_CELL + SUBSTRUCTURE_HOTEL_CELL) % SUBSTRUCTURE_HOTEL_CELL

        const isBulkhead =
          (rlx <= 1 && ((hx - 1 === 0 && hz === 0) || isMacroCellFn(hx - 1, hz))) ||
          (rlx >= 22 && ((hx + 1 === 0 && hz === 0) || isMacroCellFn(hx + 1, hz))) ||
          (rlz <= 1 && ((hx === 0 && hz - 1 === 0) || isMacroCellFn(hx, hz - 1))) ||
          (rlz >= 22 && ((hx === 0 && hz + 1 === 0) || isMacroCellFn(hx, hz + 1)))

        if (isBulkhead) {
          for (let y = GARAGE_FLOOR_Y; y <= GARAGE_CEIL_Y; y++) {
            const wallMat = (y === GARAGE_FLOOR_Y + 1) ? hazardId : (((wx + y + wz) % 7 === 0) ? crackedId : concreteId)
            chunk.setLocal(lx, y, lz, wallMat)
          }
          continue
        }

        const inLaneNS = rlx >= 9 && rlx <= 14
        const inLaneEW = rlz >= 9 && rlz <= 14
        if (inLaneNS || inLaneEW) {
          // Plain asphalt intersection; symmetric double-yellow dashed centerline (2 asphalt | 2 line | 2 asphalt)
          const isCenterDashNS = inLaneNS && !inLaneEW && (rlx === 11 || rlx === 12) && (rlz % 4 < 2)
          const isCenterDashEW = inLaneEW && !inLaneNS && (rlz === 11 || rlz === 12) && (rlx % 4 < 2)
          if (isCenterDashNS) {
            chunk.setLocal(lx, GARAGE_FLOOR_Y, lz, parkingLineId)
            chunk.setMetaLocal(lx, GARAGE_FLOOR_Y, lz, 0)
          } else if (isCenterDashEW) {
            chunk.setLocal(lx, GARAGE_FLOOR_Y, lz, parkingLineId)
            chunk.setMetaLocal(lx, GARAGE_FLOOR_Y, lz, 1)
          } else {
            chunk.setLocal(lx, GARAGE_FLOOR_Y, lz, asphaltId)
          }
        } else {
          const isCracked = this.hash2D(wx, wz, 9613) < 0.22
          chunk.setLocal(lx, GARAGE_FLOOR_Y, lz, isCracked ? crackedId : concreteId)
        }

        for (let y = GARAGE_FLOOR_Y + 1; y < GARAGE_CEIL_Y; y++) {
          chunk.setLocal(lx, y, lz, BLOCKS.AIR)
        }

        const isBeam = rlx === 0 || rlx === 23 || rlz === 0 || rlz === 23 || rlx === 8 || rlx === 15 || rlz === 8 || rlz === 15
        const isLaneLight = ((rlx === 11 && rlz === 5) || (rlx === 12 && rlz === 18)) && (this.hash2D(hx, hz, 9631) < 0.72)
        if (isLaneLight && flashLightId) {
          chunk.setLocal(lx, GARAGE_CEIL_Y, lz, flashLightId)
        } else if (isBeam) {
          chunk.setLocal(lx, GARAGE_CEIL_Y, lz, concreteId)
        } else {
          const isCeilCrack = this.hash2D(wx, wz, 9643) < 0.16
          chunk.setLocal(lx, GARAGE_CEIL_Y, lz, isCeilCrack ? crackedId : concreteId)
        }

        // Continuous connected overhead utility pipe mains running along East/South lane edges
        if (pipeId) {
          const onPipeNS = rlx === 14
          const onPipeEW = rlz === 14
          if (onPipeNS || onPipeEW) {
            chunk.setLocal(lx, GARAGE_CEIL_Y - 1, lz, pipeId)
            chunk.setMetaLocal(lx, GARAGE_CEIL_Y - 1, lz, onPipeNS ? 2 : 1)
          }
        }
      }
    }

    const stairwellStruct = Registry.getStructure('parking_stairwell')
    const vestibuleStruct = Registry.getStructure('parking_stairwell_vestibule')
    const cageStruct = Registry.getStructure('parking_security_cage')
    const stallBayStruct = Registry.getStructure('parking_stall_bay')
    const cornerWallStruct = Registry.getStructure('parking_corner_wall')
    const thickPillarStruct = Registry.getStructure('parking_thick_pillar')
    const stagingStruct = Registry.getStructure('parking_staging_bay')

    const minHx = Math.floor((startX + 12 - 2) / SUBSTRUCTURE_HOTEL_CELL)
    const maxHx = Math.floor((endX + 12 + 2) / SUBSTRUCTURE_HOTEL_CELL)
    const minHz = Math.floor((startZ + 12 - 2) / SUBSTRUCTURE_HOTEL_CELL)
    const maxHz = Math.floor((endZ + 12 + 2) / SUBSTRUCTURE_HOTEL_CELL)

    const setInChunk = (wx, wy, wz, bid, meta = 0) => {
      if (!bid || wy < 1 || wy >= CHUNK_HEIGHT - 1) return false
      if (wx < startX || wx > endX || wz < startZ || wz > endZ) return false
      const lx = wx - startX
      const lz = wz - startZ
      chunk.setLocal(lx, wy, lz, bid)
      chunk.setMetaLocal(lx, wy, lz, meta)
      return true
    }

    const placeStallVehicle = (vx, vz, facingMask, roll, saltBase) => {
      if (!classicCarId && !velumTruckId) return
      if (vx < startX || vx > endX || vz < startZ || vz > endZ) return
      const isTruck = Boolean(velumTruckId) && roll < 0.16
      const facing = facingMask === 0
        ? (this.hash2D(vx, vz, saltBase) < 0.5 ? 0 : 2)
        : (this.hash2D(vx, vz, saltBase) < 0.5 ? 1 : 3)
      const styleBits = isTruck ? 0 : ((Math.floor(this.hash2D(vx, vz, saltBase + 7) * 4) & 3) << 2)
      setInChunk(vx, GARAGE_FLOOR_Y + 1, vz, isTruck ? velumTruckId : classicCarId, facing | styleBits)
    }

    for (let hz = minHz; hz <= maxHz; hz++) {
      for (let hx = minHx; hx <= maxHx; hx++) {
        if ((hx === 0 && hz === 0) || isMacroCellFn(hx, hz)) continue
        const ox = hx * SUBSTRUCTURE_HOTEL_CELL - 12
        const oz = hz * SUBSTRUCTURE_HOTEL_CELL - 12

        const blockedW = (hx - 1 === 0 && hz === 0) || isMacroCellFn(hx - 1, hz)
        const blockedE = (hx + 1 === 0 && hz === 0) || isMacroCellFn(hx + 1, hz)
        const blockedN = (hx === 0 && hz - 1 === 0) || isMacroCellFn(hx, hz - 1)
        const blockedS = (hx === 0 && hz + 1 === 0) || isMacroCellFn(hx, hz + 1)
        const adjMacro = blockedW || blockedE || blockedN || blockedS

        const hasStairwell = !adjMacro && this.isHotelGarageStairwellCell(hx, hz, isMacroCellFn)
        if (hasStairwell && stairwellStruct && vestibuleStruct) {
          const openNS = this.hasHotelCorridorNS(hx, hz)
          const openEW = this.hasHotelCorridorEW(hx, hz)
          // Orient vestibule + stairwell flush with active Hotel hallway wall (EW -> South rot=0, NS-only -> East rot=3)
          const stairRot = (!openEW && openNS) ? 3 : 0
          if (stairRot === 0) {
            this.stampStructureInChunk(chunk, stairwellStruct, ox + 1, GARAGE_FLOOR_Y, oz + 1, 0)
            this.stampStructureInChunk(chunk, vestibuleStruct, ox + 1, HOTEL_FLOOR_Y, oz + 1, 0)
            // Keep corridor apron right outside the flush doorway clear of wall sconces
            for (let y = HOTEL_FLOOR_Y + 1; y <= HOTEL_FLOOR_Y + 3; y++) {
              setInChunk(ox + 5, y, oz + 9, BLOCKS.AIR, 0)
              setInChunk(ox + 6, y, oz + 9, BLOCKS.AIR, 0)
            }
            if (parkingSignId) {
              // Double-sided emissive EXIT B1 sign hanging from Hotel ceiling & garage ceiling
              setInChunk(ox + 5, HOTEL_FLOOR_Y + 4, oz + 9, parkingSignId, 0)
              setInChunk(ox + 2, GARAGE_FLOOR_Y + 5, oz + 9, parkingSignId, 0)
            }
            // Clear garage lane apron directly outside stairwell exit
            for (let y = GARAGE_FLOOR_Y + 1; y <= GARAGE_FLOOR_Y + 4; y++) {
              setInChunk(ox + 2, y, oz + 9, BLOCKS.AIR, 0)
              setInChunk(ox + 3, y, oz + 9, BLOCKS.AIR, 0)
            }
          } else {
            this.stampStructureInChunk(chunk, stairwellStruct, ox + 1, GARAGE_FLOOR_Y, oz + 2, 3)
            this.stampStructureInChunk(chunk, vestibuleStruct, ox + 1, HOTEL_FLOOR_Y, oz + 1, 3)
            for (let y = HOTEL_FLOOR_Y + 1; y <= HOTEL_FLOOR_Y + 3; y++) {
              setInChunk(ox + 9, y, oz + 4, BLOCKS.AIR, 0)
              setInChunk(ox + 9, y, oz + 5, BLOCKS.AIR, 0)
            }
            if (parkingSignId) {
              setInChunk(ox + 9, HOTEL_FLOOR_Y + 4, oz + 4, parkingSignId, 1)
              setInChunk(ox + 9, GARAGE_FLOOR_Y + 5, oz + 7, parkingSignId, 1)
            }
            for (let y = GARAGE_FLOOR_Y + 1; y <= GARAGE_FLOOR_Y + 4; y++) {
              setInChunk(ox + 9, y, oz + 6, BLOCKS.AIR, 0)
              setInChunk(ox + 9, y, oz + 7, BLOCKS.AIR, 0)
            }
          }
          if (paperNoteId && this.hash2D(hx, hz, 9697) < 0.40) {
            const noteId = 7 + (Math.abs(Math.floor(this.hash2D(hx, hz, 9701) * 5)) % 5)
            // Place on the clear concrete garage floor just outside the B1 stairwell opening
            const noteCoords = stairRot === 0
              ? [[ox + 4, oz + 8], [ox + 5, oz + 8], [ox + 4, oz + 9]]
              : [[ox + 8, oz + 5], [ox + 8, oz + 6], [ox + 9, oz + 5]]
            for (let ni = 0; ni < noteCoords.length; ni++) {
              const [nx, nz] = noteCoords[ni]
              if (nx < startX || nx > endX || nz < startZ || nz > endZ) continue
              const nlx = nx - startX
              const nlz = nz - startZ
              if (chunk.getLocal(nlx, GARAGE_FLOOR_Y + 1, nlz) === 0 && chunk.getLocal(nlx, GARAGE_FLOOR_Y, nlz) !== 0) {
                setInChunk(nx, GARAGE_FLOOR_Y + 1, nz, paperNoteId, (noteId & 63) << 2)
                break
              }
            }
          }
        }

        const hasCage = !hasStairwell && !blockedW && !blockedS && this.isHotelGarageSecurityCageCell(hx, hz, isMacroCellFn)
        const nwRoll = this.hash2D(hx, hz, 9653)
        const neRoll = this.hash2D(hx, hz, 9661)
        const swRoll = this.hash2D(hx, hz, 9667)
        const seRoll = this.hash2D(hx, hz, 9673)

        // NW quadrant (ox+0..8, oz+0..8) — reserved for stairwell when hasStairwell is true
        if (!hasStairwell && !blockedW && !blockedN) {
          if (nwRoll < 0.45 && stallBayStruct) {
            this.stampStructureInChunk(chunk, stallBayStruct, ox, GARAGE_FLOOR_Y, oz, 0)
            const vRoll = this.hash2D(hx, hz, 9677)
            if (vRoll < 0.62) placeStallVehicle(ox + 3, oz + 4, 0, vRoll, 9679)
          } else if (nwRoll < 0.78 && cornerWallStruct) {
            this.stampStructureInChunk(chunk, cornerWallStruct, ox, GARAGE_FLOOR_Y, oz, 0)
          } else if (thickPillarStruct) {
            this.stampStructureInChunk(chunk, thickPillarStruct, ox, GARAGE_FLOOR_Y, oz, 0)
          }
        }

        // NE quadrant (ox+15..23, oz+0..8)
        if (!blockedE && !blockedN) {
          if (neRoll < 0.44 && stallBayStruct) {
            this.stampStructureInChunk(chunk, stallBayStruct, ox + 15, GARAGE_FLOOR_Y, oz, 1)
            const vRoll = this.hash2D(hx, hz, 9683)
            if (vRoll < 0.62) placeStallVehicle(ox + 19, oz + 3, 1, vRoll, 9685)
          } else if (neRoll < 0.78 && cornerWallStruct) {
            this.stampStructureInChunk(chunk, cornerWallStruct, ox + 15, GARAGE_FLOOR_Y, oz, 1)
          } else if (thickPillarStruct) {
            this.stampStructureInChunk(chunk, thickPillarStruct, ox + 15, GARAGE_FLOOR_Y, oz, 0)
          }
        }

        // SW quadrant (ox+0..8, oz+15..23) — security cage or staging/stall/curve
        if (!blockedW && !blockedS) {
          if (hasCage && cageStruct) {
            const cageX = ox + 1
            const cageZ = oz + 16
            this.stampStructureInChunk(chunk, cageStruct, cageX, GARAGE_FLOOR_Y, cageZ, 0)
            // Exterior bollards flanking the cage doorway outside on the concrete apron
            if (bollardId) {
              setInChunk(ox + 2, GARAGE_FLOOR_Y + 1, oz + 15, bollardId, 0)
              setInChunk(ox + 6, GARAGE_FLOOR_Y + 1, oz + 15, bollardId, 0)
            }
            const cacheCoords = [
              [cageX + 1, GARAGE_FLOOR_Y + 1, cageZ + 5, 11],
              [cageX + 3, GARAGE_FLOOR_Y + 1, cageZ + 5, 23],
              [cageX + 5, GARAGE_FLOOR_Y + 1, cageZ + 5, 37],
              [cageX + 5, GARAGE_FLOOR_Y + 1, cageZ + 3, 53],
            ]
            for (let ci = 0; ci < cacheCoords.length; ci++) {
              const [cx, cy, cz, salt] = cacheCoords[ci]
              if (cx >= startX && cx <= endX && cz >= startZ && cz <= endZ) {
                this.seedContainerFromLootTable('garage_cache', cx, cy, cz, salt + hx * 13 + hz * 29)
              }
            }
            if (paperNoteId) {
              const noteId = 7 + (Math.abs(hx * 3 + hz * 5) % 5)
              setInChunk(cageX + 1, GARAGE_FLOOR_Y + 2, cageZ + 2, paperNoteId, (noteId & 63) << 2)
            }
          } else if (hasStairwell && thickPillarStruct) {
            this.stampStructureInChunk(chunk, thickPillarStruct, ox, GARAGE_FLOOR_Y, oz + 15, 0)
          } else if (swRoll < 0.40 && stallBayStruct) {
            this.stampStructureInChunk(chunk, stallBayStruct, ox, GARAGE_FLOOR_Y, oz + 15, 3)
            const vRoll = this.hash2D(hx, hz, 9691)
            if (vRoll < 0.62) placeStallVehicle(ox + 4, oz + 20, 1, vRoll, 9693)
          } else if (swRoll < 0.72 && stagingStruct) {
            this.stampStructureInChunk(chunk, stagingStruct, ox, GARAGE_FLOOR_Y, oz + 15, 3)
          } else if (cornerWallStruct) {
            this.stampStructureInChunk(chunk, cornerWallStruct, ox, GARAGE_FLOOR_Y, oz + 15, 3)
          }
        }

        // SE quadrant (ox+15..23, oz+15..23)
        if (!blockedE && !blockedS) {
          if (seRoll < 0.44 && stallBayStruct) {
            this.stampStructureInChunk(chunk, stallBayStruct, ox + 15, GARAGE_FLOOR_Y, oz + 15, 2)
            const vRoll = this.hash2D(hx, hz, 9703)
            if (vRoll < 0.62) placeStallVehicle(ox + 20, oz + 19, 0, vRoll, 9707)
          } else if (seRoll < 0.76 && thickPillarStruct) {
            this.stampStructureInChunk(chunk, thickPillarStruct, ox + 15, GARAGE_FLOOR_Y, oz + 15, 0)
          } else if (cornerWallStruct) {
            this.stampStructureInChunk(chunk, cornerWallStruct, ox + 15, GARAGE_FLOOR_Y, oz + 15, 2)
          }
        }

        // Occasional loose handwritten B1 note placed cleanly along an open apron edge
        if (!hasCage && !hasStairwell && neRoll >= 0.44 && paperNoteId && this.hash2D(hx, hz, 9719) < 0.14) {
          const noteId = 7 + (Math.abs(hx * 7 + hz * 3) % 5)
          setInChunk(ox + 16, GARAGE_FLOOR_Y + 1, oz + 8, paperNoteId, (noteId & 63) << 2)
        }
      }
    }
  }

  _buildSubstructureMacroCellSet(centerHx, centerHz, minHx, maxHx, minHz, maxHz, targetCount, salt, isBlockedFn) {
    const cellKey = chunkKeyInt
    const rawMap = new Map()
    const tryAdd = (hx, hz) => {
      if (hx < minHx || hx > maxHx || hz < minHz || hz > maxHz) return false
      const k = cellKey(hx, hz)
      if (rawMap.has(k)) return false
      if (isBlockedFn && isBlockedFn(hx, hz)) return false
      rawMap.set(k, { hx, hz, key: k })
      return true
    }

    tryAdd(centerHx, centerHz)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue
        if (Math.abs(dx) + Math.abs(dz) <= 1 || this.hash2D(centerHx + dx, centerHz + dz, salt + 3) < 0.72) {
          tryAdd(centerHx + dx, centerHz + dz)
        }
      }
    }

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    let step = 0
    while (rawMap.size < targetCount && step < 48) {
      step++
      const frontier = []
      const seen = new Set()
      for (const c of rawMap.values()) {
        for (let d = 0; d < 4; d++) {
          const nx = c.hx + dirs[d][0]
          const nz = c.hz + dirs[d][1]
          if (nx < minHx || nx > maxHx || nz < minHz || nz > maxHz) continue
          const nk = cellKey(nx, nz)
          if (rawMap.has(nk) || seen.has(nk)) continue
          if (isBlockedFn && isBlockedFn(nx, nz)) continue
          seen.add(nk)
          const dist = Math.abs(nx - centerHx) + Math.abs(nz - centerHz)
          const score = this.hash2D(nx * 7 + step, nz * 11 - step, salt + 19) - dist * 0.10
          frontier.push({ hx: nx, hz: nz, score })
        }
      }
      if (frontier.length === 0) break
      frontier.sort((a, b) => b.score - a.score)
      const takeCount = Math.min(frontier.length, Math.max(1, Math.min(3, targetCount - rawMap.size)))
      for (let i = 0; i < takeCount; i++) {
        tryAdd(frontier[i].hx, frontier[i].hz)
      }
    }

    // 4-connected BFS from center so every cell in the macro-biome is reachable
    const cellSet = new Set()
    const cellList = []
    const rootKey = cellKey(centerHx, centerHz)
    if (rawMap.has(rootKey)) {
      const queue = [rawMap.get(rootKey)]
      cellSet.add(rootKey)
      let head = 0
      while (head < queue.length) {
        const cur = queue[head++]
        cellList.push(cur)
        for (let d = 0; d < 4; d++) {
          const nx = cur.hx + dirs[d][0]
          const nz = cur.hz + dirs[d][1]
          const nk = cellKey(nx, nz)
          if (!cellSet.has(nk) && rawMap.has(nk)) {
            cellSet.add(nk)
            queue.push(rawMap.get(nk))
          }
        }
      }
    }

    let boundsMinX = Infinity
    let boundsMaxX = -Infinity
    let boundsMinZ = Infinity
    let boundsMaxZ = -Infinity
    for (let i = 0; i < cellList.length; i++) {
      const c = cellList[i]
      const ox = c.hx * SUBSTRUCTURE_HOTEL_CELL - 12
      const oz = c.hz * SUBSTRUCTURE_HOTEL_CELL - 12
      if (ox < boundsMinX) boundsMinX = ox
      if (ox + SUBSTRUCTURE_HOTEL_CELL - 1 > boundsMaxX) boundsMaxX = ox + SUBSTRUCTURE_HOTEL_CELL - 1
      if (oz < boundsMinZ) boundsMinZ = oz
      if (oz + SUBSTRUCTURE_HOTEL_CELL - 1 > boundsMaxZ) boundsMaxZ = oz + SUBSTRUCTURE_HOTEL_CELL - 1
    }

    return {
      cellSet,
      cellList,
      boundsMinX,
      boundsMaxX,
      boundsMinZ,
      boundsMaxZ,
      hasCellWithPad(hx, hz, pad = 0) {
        for (let dz = -pad; dz <= pad; dz++) {
          for (let dx = -pad; dx <= pad; dx++) {
            if (cellSet.has(chunkKeyInt(hx + dx, hz + dz))) return true
          }
        }
        return false
      },
    }
  }

  seedArcadeChestLoot(wx, wy, wz, salt = 0) {
    this.seedContainerFromLootTable('arcade_chest', wx, wy, wz, salt)
  }

  isSubstructureMacroCell(hx, hz) {
    const cellKey = chunkKeyInt(hx, hz)
    const wx = hx * SUBSTRUCTURE_HOTEL_CELL
    const wz = hz * SUBSTRUCTURE_HOTEL_CELL
    const agx = Math.floor((wx + 12) / SUBSTRUCTURE_ARCADE_CELL)
    const agz = Math.floor((wz + 12) / SUBSTRUCTURE_ARCADE_CELL)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const site = this.getSubstructureArcadeSiteForSector(agx + dx, agz + dz)
        if (site && site.cellSet.has(cellKey)) return true
      }
    }
    const ogx = Math.floor((wx + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
    const ogz = Math.floor((wz + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const site = this.getSubstructureOfficeSiteForSector(ogx + dx, ogz + dz)
        if (site && site.cellSet.has(cellKey)) return true
      }
    }
    return false
  }

  getSubstructureArcadeSiteForSector(agx, agz) {
    const key = chunkKeyInt(agx, agz)
    if (this._arcadeSiteCache.has(key)) return this._arcadeSiteCache.get(key)

    const isOriginSector = agx === 0 && agz === 0
    if (!isOriginSector && this.hash2D(agx, agz, 9601) >= 0.62) {
      this._arcadeSiteCache.set(key, null)
      return null
    }

    const cellsPerSector = Math.max(8, Math.round(SUBSTRUCTURE_ARCADE_CELL / SUBSTRUCTURE_HOTEL_CELL))
    const cellsPerExit = Math.max(1, Math.round(SUBSTRUCTURE_EXIT_CELL / SUBSTRUCTURE_HOTEL_CELL))

    const isBlockedCell = (chx, chz) => {
      // Keep Hotel Reception Lobby (0,0) and immediate 1-cell border around Lobby clear
      if (Math.abs(chx) <= 1 && Math.abs(chz) <= 1) return true
      // Keep Exit Elevator cells clear
      const exSite = this.getSubstructureExitElevatorForCell(
        Math.floor(chx / cellsPerExit),
        Math.floor(chz / cellsPerExit),
      )
      if (exSite && exSite.hx === chx && exSite.hz === chz) return true
      return false
    }

    let centerHx = null
    let centerHz = null
    let minHx = 0
    let maxHx = 0
    let minHz = 0
    let maxHz = 0

    if (isOriginSector) {
      // Large Neon Arcade East of Lobby (starts at hx=3 -> wx=60, clear of Lobby & Exit Elevator)
      centerHx = 6
      centerHz = 0
      minHx = 3
      maxHx = 9
      minHz = -3
      maxHz = 3
    } else {
      // Strictly inside [7..16] of the 24x24-cell (576x576) sector so adjacent Arcades stay >= 264 blocks apart
      // (Sector (0,-1) shifts North of z=-11 so it also stays >= 192 blocks clear of Origin Arcade (0,0))
      const baseHx = agx * cellsPerSector
      const baseHz = agz * cellsPerSector
      const jx = Math.floor(this.hash2D(agx, agz, 9613) * 4)
      const jz = Math.floor(this.hash2D(agx, agz, 9617) * 4)
      centerHx = baseHx + ((agx === 0 && agz === -1) ? (11 + (jx % 3)) : (10 + jx))
      centerHz = baseHz + ((agx === 0 && agz === -1) ? (7 + (jz % 3)) : (10 + jz))
      if (isBlockedCell(centerHx, centerHz)) {
        centerHx = baseHx + 12
        centerHz = baseHz + ((agx === 0 && agz === -1) ? 8 : 12)
      }
      minHx = centerHx - 3
      maxHx = centerHx + 3
      minHz = centerHz - 3
      maxHz = centerHz + 3
    }

    const targetCount = isOriginSector
      ? 28
      : (22 + Math.floor(this.hash2D(agx, agz, 9623) * 14))
    const shape = this._buildSubstructureMacroCellSet(
      centerHx, centerHz, minHx, maxHx, minHz, maxHz, targetCount, 9630 + agx * 37 + agz * 53, isBlockedCell,
    )
    if (shape.cellList.length < 10) {
      this._arcadeSiteCache.set(key, null)
      return null
    }

    const getCellArch = (hx, hz) => {
      if (isOriginSector && hx === 3 && hz === 0) return 0 // East Lobby entry greets with Main Cabinet Hall
      const roll = this.hash2D(hx, hz, 9641)
      if (roll < 0.34) return 0 // Classic Cabinet Hall
      if (roll < 0.54) return 1 // Prize Counter & Snack Lounge
      if (roll < 0.70) return 3 // Retro Parlor Alcoves
      if (roll < 0.82) return 2 // VIP Tournament Arena
      if (roll < 0.92) return 4 // Party / Birthday Arcade Wing
      return 5                  // Arcade Tech & Maintenance Bay
    }
    const supportsOpenHall = (arch) => arch === 0 || arch === 1 || arch === 3 || arch === 4

    const cellMeta = new Map()
    for (let i = 0; i < shape.cellList.length; i++) {
      const c = shape.cellList[i]
      const arch = getCellArch(c.hx, c.hz)
      const rot = Math.floor(this.hash2D(c.hx, c.hz, 9649) * 4) & 3
      cellMeta.set(c.key, { hx: c.hx, hz: c.hz, arch, rot })
    }

    const getEdgeMode = (hx, hz, dirX, dirZ) => {
      const nKey = chunkKeyInt(hx + dirX, hz + dirZ)
      if (!shape.cellSet.has(nKey)) {
        if (dirZ !== 0) {
          return (this.hasHotelCorridorNS(hx, hz) && this.hasHotelCorridorNS(hx, hz + dirZ)) ? 'portal' : 'closed'
        }
        return (this.hasHotelCorridorEW(hx, hz) && this.hasHotelCorridorEW(hx + dirX, hz)) ? 'portal' : 'closed'
      }
      const m1 = cellMeta.get(chunkKeyInt(hx, hz))
      const m2 = cellMeta.get(nKey)
      const axis = dirX !== 0 ? 1 : 2
      const ehx = dirX < 0 ? hx - 1 : hx
      const ehz = dirZ < 0 ? hz - 1 : hz
      if (m1 && m2 && supportsOpenHall(m1.arch) && supportsOpenHall(m2.arch)) {
        if (this.hash2D(ehx * 5 + axis, ehz * 7 - axis, 9659) < 0.42) {
          return 'open_hall'
        }
      }
      return 'portal'
    }

    const site = {
      agx,
      agz,
      centerHx,
      centerHz,
      cx: centerHx * SUBSTRUCTURE_HOTEL_CELL,
      cz: centerHz * SUBSTRUCTURE_HOTEL_CELL,
      cellSet: shape.cellSet,
      cellList: shape.cellList,
      cellMeta,
      getEdgeMode,
      roomCache: new Map(),
      hasCellWithPad: shape.hasCellWithPad,
      boundsMinX: shape.boundsMinX,
      boundsMaxX: shape.boundsMaxX,
      boundsMinZ: shape.boundsMinZ,
      boundsMaxZ: shape.boundsMaxZ,
    }
    this._arcadeSiteCache.set(key, site)
    return site
  }

  _getArcadeRoomLayout(site, hx, hz) {
    const ck = chunkKeyInt(hx, hz)
    if (site.roomCache.has(ck)) return site.roomCache.get(ck)
    const meta = site.cellMeta.get(ck)
    if (!meta) return null

    const ox = hx * SUBSTRUCTURE_HOTEL_CELL - 12
    const oz = hz * SUBSTRUCTURE_HOTEL_CELL - 12
    const { arch, rot } = meta
    const edgeN = site.getEdgeMode(hx, hz, 0, -1)
    const edgeS = site.getEdgeMode(hx, hz, 0, 1)
    const edgeW = site.getEdgeMode(hx, hz, -1, 0)
    const edgeE = site.getEdgeMode(hx, hz, 1, 0)

    // Rotate boundary edges into local unrotated room space (top=0, right=1, bottom=2, left=3)
    const edgeArr = [edgeN, edgeE, edgeS, edgeW]
    const edgeTop = edgeArr[rot & 3]
    const edgeRight = edgeArr[(rot + 1) & 3]
    const edgeBottom = edgeArr[(rot + 2) & 3]
    const edgeLeft = edgeArr[(rot + 3) & 3]

    const mapCoord = (rx, rz) => {
      if (rot === 0) return [rx, rz]
      if (rot === 1) return [23 - rz, rx]
      if (rot === 2) return [23 - rx, 23 - rz]
      return [rz, 23 - rx]
    }
    const rotDir = (d) => (d + rot) & 3
    const DIR_M = { N: 0, E: 1, S: 2, W: 3 }
    const DIR_B = { S: 0, W: 1, N: 2, E: 3 }

    // wallGrid: 0=open floor, 1=arcade_wall(+trim cove), 2=arcade_trim pillar, 3=glass curtain, 4=arcade_trim+glass divider, 5=wooden_door header, 6=portal arch
    const wallGrid = new Uint8Array(24 * 24)
    const lightMask = new Uint8Array(24 * 24)
    const pipeMask = new Uint8Array(24 * 24)
    const wireMask = new Uint8Array(24 * 24)
    const rIdx = (rx, rz) => rz * 24 + rx

    const setWall = (rx, rz, val) => {
      if (rx < 0 || rx >= 24 || rz < 0 || rz >= 24) return
      wallGrid[rIdx(rx, rz)] = val
    }
    const fillWallRect = (x0, z0, x1, z1, val) => {
      for (let rz = z0; rz <= z1; rz++) {
        for (let rx = x0; rx <= x1; rx++) setWall(rx, rz, val)
      }
    }

    // 1. Apply outer perimeter walls/portals/open_hall edges
    for (let i = 0; i < 24; i++) {
      if (edgeTop === 'closed') setWall(i, 0, 1)
      else if (edgeTop === 'portal') setWall(i, 0, (i >= 9 && i <= 14) ? 6 : (i === 8 || i === 15 ? 2 : 1))
      else if (i === 0 || i === 23) setWall(i, 0, 2)

      if (edgeBottom === 'closed') setWall(i, 23, 1)
      else if (edgeBottom === 'portal') setWall(i, 23, (i >= 9 && i <= 14) ? 6 : (i === 8 || i === 15 ? 2 : 1))
      else if (i === 0 || i === 23) setWall(i, 23, 2)

      if (edgeLeft === 'closed') setWall(0, i, 1)
      else if (edgeLeft === 'portal') setWall(0, i, (i >= 9 && i <= 14) ? 6 : (i === 8 || i === 15 ? 2 : 1))
      else if (i === 0 || i === 23) setWall(0, i, 2)

      if (edgeRight === 'closed') setWall(23, i, 1)
      else if (edgeRight === 'portal') setWall(23, i, (i >= 9 && i <= 14) ? 6 : (i === 8 || i === 15 ? 2 : 1))
      else if (i === 0 || i === 23) setWall(23, i, 2)
    }

    // 2. Archetype interior architecture (columns, low counters, viewing partitions, tech booth)
    if (arch === 0) {
      // Classic Cabinet Hall: 4 neon arcade_trim pillars
      for (const [px, pz] of [[6, 6], [17, 6], [6, 17], [17, 17]]) setWall(px, pz, 2)
    } else if (arch === 2) {
      // VIP Tournament Arena: recessed glass & arcade_trim arena frame
      fillWallRect(6, 5, 17, 5, 4)
      fillWallRect(10, 5, 13, 5, 0)
      fillWallRect(6, 18, 17, 18, 4)
      fillWallRect(10, 18, 13, 18, 0)
      setWall(6, 5, 2)
      setWall(17, 5, 2)
      setWall(6, 18, 2)
      setWall(17, 18, 2)
    } else if (arch === 3) {
      // Retro Parlor Alcoves: interior low divider walls creating cozy cabinet rows
      fillWallRect(7, 4, 7, 7, 1)
      fillWallRect(16, 4, 16, 7, 1)
      fillWallRect(7, 16, 7, 19, 1)
      fillWallRect(16, 16, 16, 19, 1)
      setWall(7, 4, 2)
      setWall(16, 4, 2)
      setWall(7, 19, 2)
      setWall(16, 19, 2)
    } else if (arch === 4) {
      // Party / Birthday Arcade Wing: 4 accent columns
      for (const [px, pz] of [[5, 5], [18, 5], [5, 18], [18, 18]]) setWall(px, pz, 2)
    } else if (arch === 5) {
      // Arcade Tech & Maintenance Bay: enclosed back-right Technician Booth (14..22, 1..8)
      fillWallRect(14, 1, 14, 8, 1)
      fillWallRect(14, 8, 22, 8, 1)
      fillWallRect(14, 3, 14, 5, 3) // Glass viewing window
      setWall(17, 8, 5)             // Wooden door entrance
      setWall(14, 8, 2)
      // Conduit pipes across booth ceiling
      for (let rx = 15; rx <= 21; rx++) pipeMask[rIdx(rx, 4)] = 1
      for (let rz = 2; rz <= 7; rz++) pipeMask[rIdx(19, rz)] = 2
    }

    // 3. Ceiling pink neon lights & sparse hanging wires
    const lightSpots = [[5, 5], [18, 5], [5, 18], [18, 18], [11, 11], [12, 12]]
    for (let i = 0; i < lightSpots.length; i++) {
      const [lx0, lz0] = lightSpots[i]
      if (wallGrid[rIdx(lx0, lz0)] === 0) lightMask[rIdx(lx0, lz0)] = 1
    }
    for (let rz = 2; rz < 22; rz++) {
      for (let rx = 2; rx < 22; rx++) {
        if (wallGrid[rIdx(rx, rz)] !== 0 || lightMask[rIdx(rx, rz)] || pipeMask[rIdx(rx, rz)]) continue
        const wRand = this.hash2D(hx * 29 + rx, hz * 31 + rz, 9671)
        const wireThreshold = arch === 5 ? 0.032 : 0.014
        if (wRand < wireThreshold) {
          wireMask[rIdx(rx, rz)] = 1
        }
      }
    }

    // 4. Deterministic props, structures, paintings, CRT monitors & interactive furniture
    const props = []
    const structures = []
    const blocked = new Set()
    const reserved = new Set()
    const placedY4 = new Set()
    const placedY5 = new Set()

    const reserveRect = (x0, z0, x1, z1) => {
      for (let rz = z0; rz <= z1; rz++) {
        for (let rx = x0; rx <= x1; rx++) {
          if (rx >= 0 && rx < 24 && rz >= 0 && rz < 24) reserved.add(rIdx(rx, rz))
        }
      }
    }
    // Keep portal aisles & open_hall margins unobstructed
    if (edgeTop === 'portal') reserveRect(8, 0, 15, 3)
    else if (edgeTop === 'open_hall') reserveRect(1, 0, 22, 2)
    if (edgeBottom === 'portal') reserveRect(8, 20, 15, 23)
    else if (edgeBottom === 'open_hall') reserveRect(1, 21, 22, 23)
    if (edgeLeft === 'portal') reserveRect(0, 8, 3, 15)
    else if (edgeLeft === 'open_hall') reserveRect(0, 1, 2, 22)
    if (edgeRight === 'portal') reserveRect(20, 8, 23, 15)
    else if (edgeRight === 'open_hall') reserveRect(21, 1, 23, 22)

    const dy = this.floorOffset
    const baseY = this.floorY + 1
    const isOpenTile = (rx, rz) => {
      if (rx < 1 || rx > 22 || rz < 1 || rz > 22) return false
      return wallGrid[rIdx(rx, rz)] === 0
    }
    const addLocalProp = (type, rx, rz, y = baseY, rawFacing = 0, extra = null, allowReserved = false) => {
      if (!isOpenTile(rx, rz)) return false
      const k = rIdx(rx, rz)
      if (y === baseY) {
        if (blocked.has(k) || (!allowReserved && reserved.has(k))) return false
        blocked.add(k)
        placedY4.add(k)
      } else if (y === baseY + 1) {
        if (!placedY4.has(k)) return false
        placedY5.add(k)
      } else if (y >= baseY + 2 && type !== 'painting') {
        if (!placedY5.has(k)) return false
      }
      const [mx, mz] = mapCoord(rx, rz)
      props.push({
        type,
        x: ox + mx,
        z: oz + mz,
        y,
        meta: rotDir(rawFacing),
        extra,
      })
      return true
    }
    const addCabinet = (rx, rz, rawFacing, variantSeed) => {
      if (!isOpenTile(rx, rz)) return false
      const k = rIdx(rx, rz)
      if (blocked.has(k) || reserved.has(k)) return false
      const fOff = rawFacing === 0 ? [0, 1] : rawFacing === 1 ? [-1, 0] : rawFacing === 2 ? [0, -1] : [1, 0]
      const fx = rx + fOff[0]
      const fz = rz + fOff[1]
      if (!isOpenTile(fx, fz) || blocked.has(rIdx(fx, fz))) return false
      blocked.add(k)
      reserved.add(rIdx(fx, fz))
      const [mx, mz] = mapCoord(rx, rz)
      props.push({
        type: 'arcade_machine',
        x: ox + mx,
        z: oz + mz,
        y: baseY,
        facing: rotDir(rawFacing),
        variant: Math.abs(Math.floor(variantSeed)) & 3,
      })
      return true
    }
    const addVending = (rx, rz, rawFacing) => {
      if (!isOpenTile(rx, rz)) return false
      const k = rIdx(rx, rz)
      if (blocked.has(k) || reserved.has(k)) return false
      const fOff = rawFacing === 0 ? [0, 1] : rawFacing === 1 ? [-1, 0] : rawFacing === 2 ? [0, -1] : [1, 0]
      const fx = rx + fOff[0]
      const fz = rz + fOff[1]
      if (!isOpenTile(fx, fz) || blocked.has(rIdx(fx, fz))) return false
      blocked.add(k)
      reserved.add(rIdx(fx, fz))
      const [mx, mz] = mapCoord(rx, rz)
      props.push({
        type: 'vending_machine',
        x: ox + mx,
        z: oz + mz,
        y: baseY,
        facing: rotDir(rawFacing),
      })
      return true
    }
    const addPainting = (rx, rz, rawDirB, variantSeed) => {
      if (!isOpenTile(rx, rz)) return false
      const bOff = rawDirB === 0 ? [0, -1] : rawDirB === 1 ? [1, 0] : rawDirB === 2 ? [0, 1] : [-1, 0]
      const bx = rx + bOff[0]
      const bz = rz + bOff[1]
      if (bx < 0 || bx >= 24 || bz < 0 || bz >= 24) return false
      const bw = wallGrid[rIdx(bx, bz)]
      if (bw !== 1 && bw !== 2) return false
      const [mx, mz] = mapCoord(rx, rz)
      props.push({
        type: 'painting',
        x: ox + mx,
        z: oz + mz,
        y: baseY + 2,
        meta: rotDir(rawDirB),
        extra: { variant: Math.abs(Math.floor(variantSeed)) & 15 },
      })
      return true
    }
    const addDoor = (rx, rz, rawDirB, ajar = false) => {
      const [mx, mz] = mapCoord(rx, rz)
      const f = rotDir(rawDirB) | 16 | (ajar ? 4 : 0)
      blocked.add(rIdx(rx, rz))
      props.push({ type: 'wooden_door', x: ox + mx, z: oz + mz, y: baseY, meta: f })
      props.push({ type: 'wooden_door', x: ox + mx, z: oz + mz, y: baseY + 1, meta: f | 8 })
    }
    const addStruct = (name, rx0, rz0, sW, sD, extraRot = 0) => {
      for (let dz = 0; dz < sD; dz++) {
        for (let dx = 0; dx < sW; dx++) {
          if (!isOpenTile(rx0 + dx, rz0 + dz) || blocked.has(rIdx(rx0 + dx, rz0 + dz)) || reserved.has(rIdx(rx0 + dx, rz0 + dz))) {
            return false
          }
        }
      }
      for (let dz = 0; dz < sD; dz++) {
        for (let dx = 0; dx < sW; dx++) blocked.add(rIdx(rx0 + dx, rz0 + dz))
      }
      const effRot = (rot + extraRot) & 3
      const [ax0, az0] = mapCoord(rx0, rz0)
      const [ax1, az1] = mapCoord(rx0 + sW - 1, rz0 + sD - 1)
      structures.push({
        name,
        ax: ox + Math.min(ax0, ax1),
        az: oz + Math.min(az0, az1),
        rot: effRot,
      })
      return true
    }
    const addStand = (rx, rz, topType, rawFacing, y5Extra = null) => {
      if (!addLocalProp('arcade_trim', rx, rz, baseY, 0)) return false
      if (topType) {
        addLocalProp(topType, rx, rz, baseY + 1, rawFacing, y5Extra, true)
      }
      return true
    }
    const addWallCabinetRows = () => {
      if (edgeTop !== 'open_hall') {
        for (const x of [3, 5, 18, 20]) addCabinet(x, 1, DIR_B.S, x + hx)
      }
      if (edgeBottom !== 'open_hall') {
        for (const x of [3, 5, 18, 20]) addCabinet(x, 22, DIR_B.N, x + hz + 1)
      }
      if (edgeLeft !== 'open_hall') {
        for (const z of [3, 5, 18, 20]) addCabinet(1, z, DIR_B.E, z + hx + 2)
      }
      if (edgeRight !== 'open_hall') {
        for (const z of [3, 5, 18, 20]) addCabinet(22, z, DIR_B.W, z + hz + 3)
      }
    }

    const pBase = Math.floor(this.hash2D(hx, hz, 9679) * 16)
    if (arch === 0) {
      // Archetype 0: Classic Cabinet Hall (cabinet islands, high-score monitor kiosk, perimeter machines, vending, paintings)
      for (const [ix, iz] of [[4, 3], [19, 3], [4, 19], [19, 19]]) {
        addStruct('arcade_cabinet_island', ix, iz, 1, 2, 0)
      }
      for (const [ix, iz] of [[9, 8], [14, 8], [9, 14], [14, 14]]) {
        addStruct('arcade_cabinet_island', ix, iz, 1, 2, 0)
      }
      addWallCabinetRows()
      addVending(2, 16, DIR_B.E)
      addStand(11, 11, 'control_monitor', DIR_B.S)
      addStand(12, 11, 'tv', DIR_B.S) // CRT attract screen (meta & 8 === 0 -> no VHS tape)
      addLocalProp('chair', 3, 19, baseY, DIR_M.E)
      addLocalProp('chair', 20, 4, baseY, DIR_M.W)
      addPainting(6, 5, DIR_B.N, pBase)
      addPainting(17, 7, DIR_B.S, pBase + 3)
      addPainting(6, 18, DIR_B.S, pBase + 7)
      addPainting(17, 16, DIR_B.N, pBase + 11)
    } else if (arch === 1) {
      // Archetype 1: Prize Counter, Vending Wall & Snack Café Lounge
      addStruct('arcade_prize_counter', 3, 4, 6, 3, 0)
      addLocalProp('chest', 3, 3, baseY, DIR_M.S, { salt: hx * 31 + hz * 17 + 1 })
      if (this.hash2D(hx, hz, 9683) < 0.45) addLocalProp('safe', 7, 3, baseY, DIR_B.S)
      for (const bx of [4, 5, 6]) {
        addLocalProp('bookshelf', bx, 3, baseY, DIR_B.S)
        addLocalProp('bookshelf', bx, 3, baseY + 1, DIR_B.S)
      }
      addVending(20, 3, DIR_B.W)
      addVending(20, 5, DIR_B.W)
      addVending(20, 7, DIR_B.W)
      addLocalProp('water_cooler', 18, 3, baseY, DIR_M.S)
      // Café tables with cakes & corner TV display
      for (const [tx, tz] of [[5, 16], [17, 17]]) {
        addLocalProp('desk', tx, tz, baseY, DIR_M.N)
        addLocalProp('cake', tx, tz, baseY + 1, 0)
        addLocalProp('chair', tx - 1, tz, baseY, DIR_M.E)
        addLocalProp('chair', tx + 1, tz, baseY, DIR_M.W)
      }
      addStand(2, 20, 'tv', DIR_B.E)
      addCabinet(15, 2, DIR_B.S, 1)
      addCabinet(17, 2, DIR_B.S, 3)
      addCabinet(15, 22, DIR_B.N, 0)
      addCabinet(17, 22, DIR_B.N, 2)
      addPainting(4, 1, DIR_B.S, pBase + 2)
      addPainting(19, 1, DIR_B.S, pBase + 9)
    } else if (arch === 2) {
      // Archetype 2: VIP Tournament Arena
      for (const rx of [8, 10, 13, 15]) {
        addCabinet(rx, 8, DIR_B.S, rx)
        addCabinet(rx, 15, DIR_B.N, rx + 2)
      }
      addStand(11, 8, 'control_monitor', DIR_B.S)
      addStand(12, 8, 'tv', DIR_B.S)
      addStand(11, 15, 'tv', DIR_B.N)
      addStand(12, 15, 'control_monitor', DIR_B.N)
      for (const cxS of [8, 10, 13, 15]) {
        addLocalProp('chair', cxS, 3, baseY, DIR_M.S)
        addLocalProp('chair', cxS, 20, baseY, DIR_M.N)
      }
      addLocalProp('desk', 3, 11, baseY, DIR_M.E)
      addLocalProp('computer', 3, 11, baseY + 1, DIR_M.W)
      addLocalProp('chair', 2, 11, baseY, DIR_M.E)
      addVending(20, 3, DIR_B.W)
      addLocalProp('water_cooler', 20, 5, baseY, DIR_M.W)
      addLocalProp('chest', 21, 20, baseY, DIR_M.W, { salt: hx * 19 + hz * 23 + 2 })
      addPainting(4, 1, DIR_B.S, pBase + 4)
      addPainting(19, 22, DIR_B.N, pBase + 13)
    } else if (arch === 3) {
      // Archetype 3: Retro Parlor Alcoves
      for (const z of [4, 6]) {
        addCabinet(6, z, DIR_B.W, z)
        addCabinet(8, z, DIR_B.E, z + 1)
        addCabinet(15, z, DIR_B.W, z + 2)
        addCabinet(17, z, DIR_B.E, z + 3)
      }
      for (const z of [17, 19]) {
        addCabinet(6, z, DIR_B.W, z + 1)
        addCabinet(8, z, DIR_B.E, z + 2)
        addCabinet(15, z, DIR_B.W, z + 3)
        addCabinet(17, z, DIR_B.E, z)
      }
      addWallCabinetRows()
      addVending(3, 16, DIR_B.N)
      addLocalProp('chair', 11, 6, baseY, DIR_M.S)
      addLocalProp('chair', 12, 6, baseY, DIR_M.S)
      addLocalProp('chest', 19, 17, baseY, DIR_M.S, { salt: hx * 13 + hz * 29 + 3 })
      addPainting(6, 5, DIR_B.W, pBase + 1)
      addPainting(17, 5, DIR_B.E, pBase + 6)
      addPainting(8, 18, DIR_B.E, pBase + 10)
      addPainting(15, 18, DIR_B.W, pBase + 14)
    } else if (arch === 4) {
      // Archetype 4: Party / Birthday Arcade Wing
      addStruct('party_table', 3, 14, 5, 4, 0)
      addStruct('party_snack_table', 16, 4, 3, 3, 0)
      addWallCabinetRows()
      addVending(20, 16, DIR_B.W)
      addVending(20, 18, DIR_B.W)
      addLocalProp('water_cooler', 20, 20, baseY, DIR_M.W)
      addStand(4, 5, 'tv', DIR_B.S)
      addLocalProp('chest', 3, 4, baseY, DIR_M.S, { salt: hx * 17 + hz * 41 + 4 })
      addPainting(5, 6, DIR_B.S, pBase + 5)
      addPainting(18, 6, DIR_B.S, pBase + 8)
      addPainting(5, 17, DIR_B.N, pBase + 12)
    } else {
      // Archetype 5: Arcade Tech, CRT Repair & Server Bay
      addDoor(17, 8, DIR_B.N, this.hash2D(hx, hz, 9689) < 0.4)
      for (const sz of [2, 4, 6]) {
        addLocalProp('server_rack', 21, sz, baseY, DIR_B.W)
        addLocalProp('server_rack', 21, sz, baseY + 1, DIR_B.W)
      }
      addLocalProp('workstation', 16, 2, baseY, DIR_M.S)
      addLocalProp('desk', 18, 2, baseY, DIR_M.S)
      addLocalProp('computer', 18, 2, baseY + 1, DIR_M.S)
      addLocalProp('chair', 18, 3, baseY, DIR_M.N)
      addLocalProp('filing_cabinet', 15, 6, baseY, DIR_M.E)
      addLocalProp('chest', 21, 7, baseY, DIR_M.W, { salt: hx * 43 + hz * 19 + 5 })
      // Front testing floor
      for (const rx of [4, 6, 8]) addCabinet(rx, 4, DIR_B.S, rx)
      addStand(5, 16, 'control_monitor', DIR_B.N)
      addStand(6, 16, 'tv', DIR_B.N)
      addLocalProp('desk', 4, 18, baseY, DIR_M.N)
      addLocalProp('chair', 4, 19, baseY, DIR_M.N)
      addVending(19, 20, DIR_B.W)
      addCabinet(16, 20, DIR_B.N, 2)
      addPainting(13, 4, DIR_B.W, pBase + 15)
      addPainting(5, 1, DIR_B.S, pBase + 3)
    }

    const layout = {
      ox,
      oz,
      arch,
      rot,
      wallGrid,
      lightMask,
      pipeMask,
      wireMask,
      props,
      structures,
    }
    site.roomCache.set(ck, layout)
    return layout
  }

  getSubstructureArcadeSiteAt(wx, wz) {
    return this._findSubstructureCellSiteAt(wx, wz, SUBSTRUCTURE_ARCADE_CELL, 0, this.getSubstructureArcadeSiteForSector)
  }

  stampSubstructureArcadeInChunk(chunk, site, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const {
      stoneId, arcadeFloorId, arcadeWallId, arcadeCeilingId, arcadeTrimId,
      pinkFlashingLightId, greenFlashingLightId, hangingWiresId, arcadeMachineId, vendingMachineId,
      deskId, chairId, computerId, bookshelfId, chestId, safeId, paintingId,
      cakeId, tvId, controlMonitorId, glassId, woodenDoorId, serverRackId,
      workstationId, filingCabinetId, waterCoolerId, pipeId,
    } = ids

    const floorY = this.floorY
    const dy = this.floorOffset
    const topY = this.roofTopY
    const ceilY = 10 + dy
    const minHx = Math.floor((startX + 12) / SUBSTRUCTURE_HOTEL_CELL)
    const maxHx = Math.floor((endX + 12) / SUBSTRUCTURE_HOTEL_CELL)
    const minHz = Math.floor((startZ + 12) / SUBSTRUCTURE_HOTEL_CELL)
    const maxHz = Math.floor((endZ + 12) / SUBSTRUCTURE_HOTEL_CELL)

    for (let hz = minHz; hz <= maxHz; hz++) {
      for (let hx = minHx; hx <= maxHx; hx++) {
        if (!site.cellSet.has(chunkKeyInt(hx, hz))) continue
        const room = this._getArcadeRoomLayout(site, hx, hz)
        if (!room) continue

        const rMinX = Math.max(startX, room.ox)
        const rMaxX = Math.min(endX, room.ox + 23)
        const rMinZ = Math.max(startZ, room.oz)
        const rMaxZ = Math.min(endZ, room.oz + 23)

        for (let wz = rMinZ; wz <= rMaxZ; wz++) {
          const lz = wz - startZ
          const mrZ = wz - room.oz
          for (let wx = rMinX; wx <= rMaxX; wx++) {
            const lx = wx - startX
            const mrX = wx - room.ox

            // Unrotate room coords back to canonical grid index
            let rx = mrX
            let rz = mrZ
            if (room.rot === 1) {
              rx = mrZ
              rz = 23 - mrX
            } else if (room.rot === 2) {
              rx = 23 - mrX
              rz = 23 - mrZ
            } else if (room.rot === 3) {
              rx = 23 - mrZ
              rz = mrX
            }
            const tidx = rz * 24 + rx
            const wCode = room.wallGrid[tidx]

            for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)

            if (wCode === 1 || wCode === 2) {
              chunk.setLocal(lx, floorY, lz, arcadeFloorId)
              chunk.setMetaLocal(lx, floorY, lz, 0)
              for (let y = floorY + 1; y <= topY; y++) {
                const mat = (y === ceilY - 1) ? arcadeTrimId : arcadeWallId
                chunk.setLocal(lx, y, lz, mat)
                chunk.setMetaLocal(lx, y, lz, 0)
              }
              continue
            }

            // Walkable classic dark retro arcade carpet
            chunk.setLocal(lx, floorY, lz, arcadeFloorId)
            chunk.setMetaLocal(lx, floorY, lz, 0)

            for (let y = floorY + 1; y < ceilY; y++) {
              chunk.setLocal(lx, y, lz, BLOCKS.AIR)
              chunk.setMetaLocal(lx, y, lz, 0)
            }

            if (wCode === 3) {
              chunk.setLocal(lx, 4 + dy, lz, arcadeWallId)
              chunk.setLocal(lx, 5 + dy, lz, glassId || arcadeWallId)
              chunk.setLocal(lx, 6 + dy, lz, glassId || arcadeWallId)
              for (let y = 7 + dy; y <= topY; y++) {
                chunk.setLocal(lx, y, lz, y === ceilY - 1 ? arcadeTrimId : arcadeWallId)
              }
              continue
            }
            if (wCode === 4) {
              chunk.setLocal(lx, 4 + dy, lz, arcadeTrimId)
              chunk.setLocal(lx, 5 + dy, lz, glassId || BLOCKS.AIR)
            } else if (wCode === 5) {
              for (let y = 6 + dy; y <= topY; y++) {
                chunk.setLocal(lx, y, lz, y === ceilY - 1 ? arcadeTrimId : arcadeWallId)
              }
              continue
            } else if (wCode === 6) {
              for (let y = 8 + dy; y <= topY; y++) {
                chunk.setLocal(lx, y, lz, y === ceilY - 1 ? arcadeTrimId : arcadeWallId)
              }
              continue
            }

            const isLight = room.lightMask[tidx] === 1
            chunk.setLocal(lx, ceilY, lz, isLight ? (pinkFlashingLightId || greenFlashingLightId) : arcadeCeilingId)
            chunk.setMetaLocal(lx, ceilY, lz, 0)
            for (let y = ceilY + 1; y <= topY; y++) {
              chunk.setLocal(lx, y, lz, arcadeWallId)
              chunk.setMetaLocal(lx, y, lz, 0)
            }

            const pAxis = room.pipeMask[tidx]
            if (pAxis && pipeId) {
              const rotAxis = (room.rot & 1) === 1 ? (pAxis === 1 ? 2 : 1) : pAxis
              chunk.setLocal(lx, ceilY - 1, lz, pipeId)
              chunk.setMetaLocal(lx, ceilY - 1, lz, rotAxis)
            } else if (room.wireMask[tidx] >= 1 && hangingWiresId) {
              chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
              chunk.setMetaLocal(lx, ceilY - 1, lz, 0)
            }
          }
        }

        // Stamp structures belonging to this 24x24 arcade room
        for (let i = 0; i < room.structures.length; i++) {
          const st = room.structures[i]
          const def = Registry.getStructure(st.name)
          if (def) this.stampStructureInChunk(chunk, def, st.ax, floorY + 1, st.az, st.rot || 0)
        }

        const PROP_MAP = {
          arcade_trim: arcadeTrimId,
          arcade_wall: arcadeWallId,
          desk: deskId,
          chair: chairId,
          computer: computerId,
          bookshelf: bookshelfId,
          chest: chestId,
          safe: safeId,
          painting: paintingId,
          cake: cakeId,
          tv: tvId,
          control_monitor: controlMonitorId,
          wooden_door: woodenDoorId,
          server_rack: serverRackId,
          workstation: workstationId,
          filing_cabinet: filingCabinetId,
          water_cooler: waterCoolerId,
        }

        for (let i = 0; i < room.props.length; i++) {
          const p = room.props[i]
          if (p.x < startX || p.x > endX || p.z < startZ || p.z > endZ) continue
          const lx = p.x - startX
          const lz = p.z - startZ

          if (p.type === 'arcade_machine' && arcadeMachineId) {
            const m = (p.facing & 3) | ((p.variant & 3) << 4)
            chunk.setLocal(lx, p.y, lz, arcadeMachineId)
            chunk.setMetaLocal(lx, p.y, lz, m)
            chunk.setLocal(lx, p.y + 1, lz, arcadeMachineId)
            chunk.setMetaLocal(lx, p.y + 1, lz, m | 8)
          } else if (p.type === 'vending_machine' && vendingMachineId) {
            const m = p.facing & 3
            chunk.setLocal(lx, p.y, lz, vendingMachineId)
            chunk.setMetaLocal(lx, p.y, lz, m)
            chunk.setLocal(lx, p.y + 1, lz, vendingMachineId)
            chunk.setMetaLocal(lx, p.y + 1, lz, m | 8)
          } else {
            const bId = PROP_MAP[p.type]
            if (!bId) continue
            let meta = p.meta || 0
            if (p.type === 'painting' && p.extra && typeof p.extra.variant === 'number') {
              meta = (meta & 3) | ((p.extra.variant & 63) << 2)
            }
            chunk.setLocal(lx, p.y, lz, bId)
            chunk.setMetaLocal(lx, p.y, lz, meta)
            if (p.type === 'chest') {
              this.seedArcadeChestLoot(p.x, p.y, p.z, p.extra?.salt || 0)
            }
          }
        }

        // Pre-populate Arcade rooms once per chunk-room intersection with Facelings playing open machines
        if (arcadeMachineId) {
          const popFlag = `arcade_facelings:${hx},${hz}:${chunk.cx},${chunk.cz}`
          if (!this.populatedOutposts.has(popFlag)) {
            this.populatedOutposts.add(popFlag)
            if (this.hash2D(chunk.cx * 7 + hx, chunk.cz * 11 + hz, 9911) < 0.72) {
              const facingOffs = [[0, 1], [-1, 0], [0, -1], [1, 0]]
              const machineSpots = []
              const seenStands = new Set()
              const tryAddCabinet = (bx, bz, facing) => {
                if (bx < startX || bx > endX || bz < startZ || bz > endZ) return
                const off = facingOffs[facing & 3] || [0, 1]
                const sx = bx + off[0]
                const sz = bz + off[1]
                if (sx < startX || sx > endX || sz < startZ || sz > endZ) return
                const sk = chunkKeyInt(sx, sz)
                if (seenStands.has(sk)) return
                const slx = sx - startX
                const slz = sz - startZ
                if (
                  chunk.getLocal(slx, floorY, slz) === 0 ||
                  chunk.getLocal(slx, floorY + 1, slz) !== 0 ||
                  chunk.getLocal(slx, floorY + 2, slz) !== 0
                ) {
                  return
                }
                seenStands.add(sk)
                machineSpots.push({ bx, bz, sx, sz })
              }

              for (let wz = rMinZ; wz <= rMaxZ; wz++) {
                const lz = wz - startZ
                for (let wx = rMinX; wx <= rMaxX; wx++) {
                  const lx = wx - startX
                  if (chunk.getLocal(lx, floorY + 1, lz) !== arcadeMachineId) continue
                  const meta = chunk.getMetaLocal(lx, floorY + 1, lz)
                  if ((meta & 8) !== 0) continue
                  tryAddCabinet(wx, wz, meta & 3)
                }
              }

              if (machineSpots.length > 0) {
                const maxPerRoomChunk = machineSpots.length >= 4
                  ? (this.hash2D(chunk.cx, chunk.cz, 9917) < 0.65 ? 2 : 1)
                  : 1
                const startIdx = Math.floor(this.hash2D(hx * 13 + chunk.cx, hz * 17 + chunk.cz, 9921) * machineSpots.length)
                const step = machineSpots.length > 1 ? Math.max(1, Math.floor(machineSpots.length / 2)) : 1
                let queued = 0
                for (let k = 0; k < machineSpots.length && queued < maxPerRoomChunk; k++) {
                  const spot = machineSpots[(startIdx + k * step) % machineSpots.length]
                  const standX = spot.sx + 0.5
                  const standZ = spot.sz + 0.5
                  const faceYaw = Math.atan2((spot.bx + 0.5) - standX, (spot.bz + 0.5) - standZ)
                  this.pendingMobSpawns.push({
                    id: 'faceling',
                    x: standX,
                    y: floorY + 1,
                    z: standZ,
                    extra: {
                      yaw: faceYaw,
                      facelingState: 'arcade_play',
                      arcadeTarget: {
                        bx: spot.bx,
                        by: floorY + 1,
                        bz: spot.bz,
                        standX,
                        standZ,
                        faceYaw,
                      },
                      arcadePlayTimer: 24 + this.hash2D(spot.bx, spot.bz, 9929) * 30,
                      arcadeCooldown: 0,
                    },
                  })
                  queued++
                }
              }
            }
          }
        }
      }
    }
  }

  seedOfficeChestLoot(wx, wy, wz, salt = 0) {
    this.seedContainerFromLootTable('office_chest', wx, wy, wz, salt)
  }

  getSubstructureOfficeSiteForSector(ogx, ogz) {
    const key = chunkKeyInt(ogx, ogz)
    if (this._officeSiteCache.has(key)) return this._officeSiteCache.get(key)

    const isOriginSector = ogx === 0 && ogz === 0
    if (!isOriginSector && this.hash2D(ogx, ogz, 9801) >= 0.72) {
      this._officeSiteCache.set(key, null)
      return null
    }

    const cellsPerSector = Math.max(8, Math.round(SUBSTRUCTURE_OFFICE_CELL / SUBSTRUCTURE_HOTEL_CELL))
    const cellsPerExit = Math.max(1, Math.round(SUBSTRUCTURE_EXIT_CELL / SUBSTRUCTURE_HOTEL_CELL))

    const isBlockedCell = (chx, chz) => {
      // Keep Hotel Reception Lobby (0,0) and immediate 1-cell border around Lobby clear
      if (Math.abs(chx) <= 1 && Math.abs(chz) <= 1) return true

      // Keep Exit Elevator cells clear
      const exSite = this.getSubstructureExitElevatorForCell(
        Math.floor(chx / cellsPerExit),
        Math.floor(chz / cellsPerExit),
      )
      if (exSite && exSite.hx === chx && exSite.hz === chz) return true

      // Keep at least a 2-cell (48-block) Hotel corridor buffer from any Arcade Macro-Biome
      const approxWx = chx * SUBSTRUCTURE_HOTEL_CELL
      const approxWz = chz * SUBSTRUCTURE_HOTEL_CELL
      const agxBase = Math.floor((approxWx + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const agzBase = Math.floor((approxWz + 12) / SUBSTRUCTURE_ARCADE_CELL)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const arc = this.getSubstructureArcadeSiteForSector(agxBase + dx, agzBase + dz)
          if (arc && arc.hasCellWithPad(chx, chz, 2)) return true
        }
      }

      return false
    }

    let centerHx = null
    let centerHz = null
    let minHx = 0
    let maxHx = 0
    let minHz = 0
    let maxHz = 0

    if (isOriginSector) {
      // Large Corporate Office Wing down the South corridor from the Hotel Lobby (starts at hz=4 -> wz=84)
      centerHx = 0
      centerHz = 7
      minHx = -3
      maxHx = 3
      minHz = 4
      maxHz = 10
    } else {
      // Centered around (ogx*24, ogz*24) — half-sector staggered from Arcades (ogx*24+12, ogz*24+12)
      const baseHx = ogx * cellsPerSector
      const baseHz = ogz * cellsPerSector
      const jx = Math.floor(this.hash2D(ogx, ogz, 9811) * 5) - 2
      const jz = Math.floor(this.hash2D(ogx, ogz, 9817) * 5) - 2
      centerHx = baseHx + jx
      centerHz = baseHz + jz
      if (isBlockedCell(centerHx, centerHz)) {
        const fallbacks = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2]]
        let picked = false
        for (const [fx, fz] of fallbacks) {
          if (!isBlockedCell(baseHx + fx, baseHz + fz)) {
            centerHx = baseHx + fx
            centerHz = baseHz + fz
            picked = true
            break
          }
        }
        if (!picked) {
          this._officeSiteCache.set(key, null)
          return null
        }
      }
      minHx = centerHx - 3
      maxHx = centerHx + 3
      minHz = centerHz - 3
      maxHz = centerHz + 3
    }

    const targetCount = isOriginSector
      ? 28
      : (22 + Math.floor(this.hash2D(ogx, ogz, 9823) * 14))
    const shape = this._buildSubstructureMacroCellSet(
      centerHx, centerHz, minHx, maxHx, minHz, maxHz, targetCount, 9830 + ogx * 41 + ogz * 59, isBlockedCell,
    )
    if (shape.cellList.length < 10) {
      this._officeSiteCache.set(key, null)
      return null
    }

    const getCellArch = (hx, hz) => {
      if (isOriginSector && hx === 0 && hz === 4) return 3 // South Lobby entry greets with Reception Atrium
      const roll = this.hash2D(hx, hz, 9839)
      if (roll < 0.26) return 0 // Open-Plan Cubicle Bullpen
      if (roll < 0.41) return 1 // Executive Conference & Director's Suite
      if (roll < 0.55) return 2 // Checkered Breakroom, Cafeteria & Restroom
      if (roll < 0.69) return 3 // Corporate Reception Atrium & Lobby
      if (roll < 0.81) return 4 // Executive 4-Suite Private Offices
      if (roll < 0.91) return 5 // Archive Vault, Copy & IT Server Wing
      return 6                  // Corporate Training Room & Computer Lab
    }
    const supportsOpenHall = (arch) => arch === 0 || arch === 3 || arch === 6

    const cellMeta = new Map()
    for (let i = 0; i < shape.cellList.length; i++) {
      const c = shape.cellList[i]
      const arch = getCellArch(c.hx, c.hz)
      const rot = (isOriginSector && c.hx === 0 && c.hz === 4)
        ? 0
        : (Math.floor(this.hash2D(c.hx, c.hz, 9841) * 4) & 3)
      cellMeta.set(c.key, { hx: c.hx, hz: c.hz, arch, rot })
    }

    const getEdgeMode = (hx, hz, dirX, dirZ) => {
      const nKey = chunkKeyInt(hx + dirX, hz + dirZ)
      if (!shape.cellSet.has(nKey)) {
        if (dirZ !== 0) {
          return (this.hasHotelCorridorNS(hx, hz) && this.hasHotelCorridorNS(hx, hz + dirZ)) ? 'portal' : 'closed'
        }
        return (this.hasHotelCorridorEW(hx, hz) && this.hasHotelCorridorEW(hx + dirX, hz)) ? 'portal' : 'closed'
      }
      const m1 = cellMeta.get(chunkKeyInt(hx, hz))
      const m2 = cellMeta.get(nKey)
      const axis = dirX !== 0 ? 1 : 2
      const ehx = dirX < 0 ? hx - 1 : hx
      const ehz = dirZ < 0 ? hz - 1 : hz
      if (m1 && m2 && supportsOpenHall(m1.arch) && supportsOpenHall(m2.arch)) {
        if (this.hash2D(ehx * 5 + axis, ehz * 7 - axis, 9851) < 0.44) {
          return 'open_hall'
        }
      }
      return 'portal'
    }

    const site = {
      ogx,
      ogz,
      centerHx,
      centerHz,
      cx: centerHx * SUBSTRUCTURE_HOTEL_CELL,
      cz: centerHz * SUBSTRUCTURE_HOTEL_CELL,
      cellSet: shape.cellSet,
      cellList: shape.cellList,
      cellMeta,
      getEdgeMode,
      roomCache: new Map(),
      hasCellWithPad: shape.hasCellWithPad,
      boundsMinX: shape.boundsMinX,
      boundsMaxX: shape.boundsMaxX,
      boundsMinZ: shape.boundsMinZ,
      boundsMaxZ: shape.boundsMaxZ,
    }
    this._officeSiteCache.set(key, site)
    return site
  }

  _getOfficeRoomLayout(site, hx, hz) {
    const ck = chunkKeyInt(hx, hz)
    if (site.roomCache.has(ck)) return site.roomCache.get(ck)
    const meta = site.cellMeta.get(ck)
    if (!meta) return null

    const ox = hx * SUBSTRUCTURE_HOTEL_CELL - 12
    const oz = hz * SUBSTRUCTURE_HOTEL_CELL - 12
    const { arch, rot } = meta
    const edgeN = site.getEdgeMode(hx, hz, 0, -1)
    const edgeS = site.getEdgeMode(hx, hz, 0, 1)
    const edgeW = site.getEdgeMode(hx, hz, -1, 0)
    const edgeE = site.getEdgeMode(hx, hz, 1, 0)

    const edgeArr = [edgeN, edgeE, edgeS, edgeW]
    const edgeTop = edgeArr[rot & 3]
    const edgeRight = edgeArr[(rot + 1) & 3]
    const edgeBottom = edgeArr[(rot + 2) & 3]
    const edgeLeft = edgeArr[(rot + 3) & 3]

    const mapCoord = (rx, rz) => {
      if (rot === 0) return [rx, rz]
      if (rot === 1) return [23 - rz, rx]
      if (rot === 2) return [23 - rx, 23 - rz]
      return [rz, 23 - rx]
    }
    const rotDir = (d) => (d + rot) & 3
    const DIR_M = { N: 0, E: 1, S: 2, W: 3 }
    const DIR_B = { S: 0, W: 1, N: 2, E: 3 }

    // floorType: 1=office_carpet, 2=white_tile, 3=blue_tile, 4=oak_planks
    // wallGrid:  0=open, 1=full drywall, 2=pillar, 3=curtain glass window,
    //            4=half glass divider, 5=wooden_door transom header, 6=glass portal transom
    // ceilHeight: 8 (enclosed rooms/suites/archive/breakroom) or 9 (corridors/bullpen/atrium/training lab)
    const dy = this.floorOffset
    const baseY = this.floorY + 1
    const size = 24 * 24
    const floorType = new Uint8Array(size).fill(1)
    const wallGrid = new Uint8Array(size)
    const ceilHeight = new Uint8Array(size).fill(9 + dy)
    const lightMask = new Uint8Array(size)
    const wireMask = new Uint8Array(size)
    const rIdx = (rx, rz) => rz * 24 + rx

    const inRoom = (rx, rz) => rx >= 0 && rx < 24 && rz >= 0 && rz < 24
    const fillArr = (arr, x0, z0, x1, z1, val) => {
      for (let rz = z0; rz <= z1; rz++) {
        for (let rx = x0; rx <= x1; rx++) {
          if (inRoom(rx, rz)) arr[rIdx(rx, rz)] = val
        }
      }
    }
    const setWall = (rx, rz, val) => {
      if (inRoom(rx, rz)) wallGrid[rIdx(rx, rz)] = val
    }

    // 1. Apply outer perimeter walls / glass portal archways / open_hall transitions
    for (let i = 0; i < 24; i++) {
      if (edgeTop === 'closed') setWall(i, 0, 1)
      else if (edgeTop === 'portal') setWall(i, 0, (i >= 9 && i <= 14) ? 6 : (i === 8 || i === 15 ? 2 : 1))
      else if (i === 0 || i === 23) setWall(i, 0, 2)

      if (edgeBottom === 'closed') setWall(i, 23, 1)
      else if (edgeBottom === 'portal') setWall(i, 23, (i >= 9 && i <= 14) ? 6 : (i === 8 || i === 15 ? 2 : 1))
      else if (i === 0 || i === 23) setWall(i, 23, 2)

      if (edgeLeft === 'closed') setWall(0, i, 1)
      else if (edgeLeft === 'portal') setWall(0, i, (i >= 9 && i <= 14) ? 6 : (i === 8 || i === 15 ? 2 : 1))
      else if (i === 0 || i === 23) setWall(0, i, 2)

      if (edgeRight === 'closed') setWall(23, i, 1)
      else if (edgeRight === 'portal') setWall(23, i, (i >= 9 && i <= 14) ? 6 : (i === 8 || i === 15 ? 2 : 1))
      else if (i === 0 || i === 23) setWall(23, i, 2)
    }

    // Helper for standard 4-quadrant cross-corridor partitioning (used by closed-suite archetypes)
    const buildFourQuadrantShell = () => {
      // Lower ceiling inside enclosed quadrant suites (cross-hallways 9..14 stay (9+dy)-high)
      fillArr(ceilHeight, 1, 1, 8, 8, 8 + dy)
      fillArr(ceilHeight, 15, 1, 22, 8, 8 + dy)
      fillArr(ceilHeight, 1, 15, 8, 22, 8 + dy)
      fillArr(ceilHeight, 15, 15, 22, 22, 8 + dy)

      // Quadrant framing walls (rx=8, rx=15, rz=8, rz=15)
      fillArr(wallGrid, 8, 1, 8, 8, 1)
      fillArr(wallGrid, 1, 8, 8, 8, 1)
      fillArr(wallGrid, 15, 1, 15, 8, 1)
      fillArr(wallGrid, 15, 8, 22, 8, 1)
      fillArr(wallGrid, 8, 15, 8, 22, 1)
      fillArr(wallGrid, 1, 15, 8, 15, 1)
      fillArr(wallGrid, 15, 15, 15, 22, 1)
      fillArr(wallGrid, 15, 15, 22, 15, 1)

      for (const [px, pz] of [[8, 8], [15, 8], [8, 15], [15, 15]]) setWall(px, pz, 2)
    }

    const bullpenVariant = this.hash2D(hx, hz, 9857) < 0.60 ? 0 : 1
    if (arch === 0) {
      // Archetype 0: Open-Plan Cubicle Bullpen
      for (const [px, pz] of [[8, 8], [15, 8], [8, 15], [15, 15]]) setWall(px, pz, 2)
      if (bullpenVariant === 1) {
        // Low cubicle-glass partitions down center of desk rows
        fillArr(wallGrid, 3, 5, 7, 5, 4)
        fillArr(wallGrid, 16, 5, 20, 5, 4)
        fillArr(wallGrid, 3, 18, 7, 18, 4)
        fillArr(wallGrid, 16, 18, 20, 18, 4)
      }
    } else if (arch === 1) {
      // Archetype 1: Executive Conference, Director's Office, Records Vault & Waiting Lounge
      buildFourQuadrantShell()
      // NW Conference Room: curtain glass windows & East door (8, 6)
      fillArr(wallGrid, 8, 2, 8, 4, 3)
      fillArr(wallGrid, 2, 8, 5, 8, 3)
      setWall(8, 6, 5)
      // NE Director's Office: curtain glass windows & West door (15, 6) + warm wood rug
      fillArr(wallGrid, 15, 2, 15, 4, 3)
      fillArr(wallGrid, 18, 8, 21, 8, 3)
      setWall(15, 6, 5)
      fillArr(floorType, 17, 2, 21, 6, 4)
      // SW Records Vault: narrow glass peek & East door (8, 18)
      setWall(8, 20, 3)
      setWall(8, 18, 5)
      // SE Waiting Lounge: wide glass window & West door (15, 18) + wood accent floor
      fillArr(wallGrid, 17, 15, 20, 15, 3)
      setWall(15, 18, 5)
      fillArr(floorType, 17, 17, 21, 21, 4)
    } else if (arch === 2) {
      // Archetype 2: Checkered Breakroom, Cafeteria, Restroom & Lounge
      buildFourQuadrantShell()
      for (let rz = 1; rz <= 7; rz++) {
        for (let rx = 1; rx <= 7; rx++) {
          floorType[rIdx(rx, rz)] = ((rx + rz) & 1) === 0 ? 2 : 3
        }
        for (let rx = 16; rx <= 22; rx++) {
          floorType[rIdx(rx, rz)] = ((rx + rz) & 1) === 0 ? 2 : 3
        }
      }
      // NW Breakroom wide glass & East door (8, 6)
      fillArr(wallGrid, 8, 2, 8, 4, 3)
      fillArr(wallGrid, 2, 8, 5, 8, 3)
      setWall(8, 6, 5)
      // NE Cafeteria open archway into hallway + South curtain glass
      fillArr(wallGrid, 15, 3, 15, 5, 6)
      fillArr(wallGrid, 17, 8, 20, 8, 3)
      // SW Restroom (white tiles + enclosed stalls)
      fillArr(floorType, 1, 16, 7, 22, 2)
      setWall(8, 17, 5)
      fillArr(wallGrid, 1, 19, 5, 19, 1)
      fillArr(wallGrid, 3, 20, 3, 22, 1)
      fillArr(wallGrid, 5, 20, 5, 22, 1)
      setWall(2, 19, 5)
      setWall(4, 19, 5)
      // SE Coffee Lounge: wide archway onto E-W corridor
      fillArr(wallGrid, 17, 15, 20, 15, 6)
      fillArr(floorType, 17, 17, 21, 21, 4)
    } else if (arch === 3) {
      // Archetype 3: Corporate Reception Atrium
      for (const [px, pz] of [[6, 6], [17, 6], [6, 17], [17, 17]]) setWall(px, pz, 2)
      fillArr(floorType, 9, 9, 14, 14, 4)
    } else if (arch === 4) {
      // Archetype 4: 4-Suite Private Offices Cluster
      buildFourQuadrantShell()
      fillArr(wallGrid, 8, 2, 8, 4, 3)
      setWall(8, 6, 5)
      fillArr(wallGrid, 15, 2, 15, 4, 3)
      setWall(15, 6, 5)
      fillArr(wallGrid, 8, 19, 8, 21, 3)
      setWall(8, 17, 5)
      fillArr(wallGrid, 15, 19, 15, 21, 3)
      setWall(15, 17, 5)
      if (this.hash2D(hx, hz, 9861) < 0.5) fillArr(floorType, 17, 2, 21, 6, 4)
      if (this.hash2D(hx, hz, 9863) < 0.5) fillArr(floorType, 2, 17, 6, 21, 4)
    } else if (arch === 5) {
      // Archetype 5: Archive Vault, Copy Center & IT Server Wing
      buildFourQuadrantShell()
      // NW & SW Archives
      setWall(8, 6, 5)
      setWall(8, 2, 3)
      setWall(8, 17, 5)
      setWall(8, 21, 3)
      // NE IT Server Closet (locked-look glass peek + door)
      setWall(15, 6, 5)
      fillArr(wallGrid, 15, 2, 15, 4, 3)
      // SE Tech Support Bench
      fillArr(wallGrid, 17, 15, 20, 15, 3)
      setWall(15, 18, 5)
    } else {
      // Archetype 6: Corporate Training Room & Computer Lab
      for (const [px, pz] of [[8, 6], [15, 6], [8, 17], [15, 17]]) setWall(px, pz, 2)
      fillArr(floorType, 9, 4, 14, 6, 4)
    }

    // 2. Ceiling fluorescent lights (~14% dark/burnt-out fixtures in side bays for liminal atmosphere)
    const spineLights = [[11, 3], [12, 3], [11, 11], [12, 12], [11, 20], [12, 20], [3, 11], [20, 12]]
    for (const [lx0, lz0] of spineLights) {
      if (wallGrid[rIdx(lx0, lz0)] === 0) lightMask[rIdx(lx0, lz0)] = 1
    }
    for (const [lx0, lz0] of [[4, 4], [19, 4], [4, 19], [19, 19]]) {
      if (wallGrid[rIdx(lx0, lz0)] === 0 && this.hash2D(hx * 23 + lx0, hz * 29 + lz0, 9869) >= 0.14) {
        lightMask[rIdx(lx0, lz0)] = 1
      }
    }
    // Sparse dangling wires in Server Closet (arch 5 NE quad) or burnt-out corners
    for (let rz = 2; rz <= 21; rz++) {
      for (let rx = 2; rx <= 21; rx++) {
        if (wallGrid[rIdx(rx, rz)] !== 0 || lightMask[rIdx(rx, rz)]) continue
        const inServer = arch === 5 && rx >= 16 && rx <= 21 && rz >= 2 && rz <= 7
        const thresh = inServer ? 0.16 : 0.012
        if (this.hash2D(hx * 17 + rx, hz * 31 + rz, 9871) < thresh) {
          wireMask[rIdx(rx, rz)] = 1
        }
      }
    }

    // 3. Deterministic props, structures, doors, chests & paintings
    const props = []
    const structures = []
    const occupiedFloor = new Set()
    const reserved = new Set()
    const placedY4 = new Set()
    const placedY5 = new Set()

    const reserveRect = (x0, z0, x1, z1) => {
      for (let rz = z0; rz <= z1; rz++) {
        for (let rx = x0; rx <= x1; rx++) {
          if (inRoom(rx, rz)) reserved.add(rIdx(rx, rz))
        }
      }
    }
    if (edgeTop === 'portal') reserveRect(8, 0, 15, 3)
    else if (edgeTop === 'open_hall') reserveRect(1, 0, 22, 2)
    if (edgeBottom === 'portal') reserveRect(8, 20, 15, 23)
    else if (edgeBottom === 'open_hall') reserveRect(1, 21, 22, 23)
    if (edgeLeft === 'portal') reserveRect(0, 8, 3, 15)
    else if (edgeLeft === 'open_hall') reserveRect(0, 1, 2, 22)
    if (edgeRight === 'portal') reserveRect(20, 8, 23, 15)
    else if (edgeRight === 'open_hall') reserveRect(21, 1, 23, 22)

    const isOpenTile = (rx, rz) => rx >= 1 && rx <= 22 && rz >= 1 && rz <= 22 && wallGrid[rIdx(rx, rz)] === 0
    const addLocalProp = (type, rx, rz, y = baseY, rawFacing = 0, extra = null, allowReserved = false) => {
      if (!isOpenTile(rx, rz)) return false
      const k = rIdx(rx, rz)
      if (y === baseY) {
        if (occupiedFloor.has(k) || (!allowReserved && reserved.has(k))) return false
        occupiedFloor.add(k)
        placedY4.add(k)
      } else if (y === baseY + 1) {
        if (!placedY4.has(k)) return false
        placedY5.add(k)
      } else if (y >= baseY + 2 && type !== 'painting') {
        if (!placedY5.has(k)) return false
      }
      const [mx, mz] = mapCoord(rx, rz)
      props.push({
        type,
        x: ox + mx,
        z: oz + mz,
        y,
        meta: rotDir(rawFacing),
        extra,
      })
      return true
    }
    const addDeskSet = (dx, dz, chairSide, hasComp = true, salt = 0) => {
      const cxOff = chairSide === 'E' ? 1 : chairSide === 'W' ? -1 : 0
      const czOff = chairSide === 'S' ? 1 : chairSide === 'N' ? -1 : 0
      const compFacing = DIR_M[chairSide]
      const oppSide = chairSide === 'N' ? 'S' : chairSide === 'S' ? 'N' : chairSide === 'E' ? 'W' : 'E'
      const roll = this.hash2D(dx + hx * 13, dz + hz * 19, 9877 + salt)
      let chairFacing = DIR_M[oppSide]
      if (roll < 0.16) chairFacing = (chairFacing + 1) & 3
      else if (roll < 0.30) chairFacing = (chairFacing + 3) & 3

      if (!addLocalProp('desk', dx, dz, baseY, compFacing)) return false
      if (hasComp) addLocalProp('computer', dx, dz, baseY + 1, compFacing, null, true)
      if (roll < 0.94) addLocalProp('chair', dx + cxOff, dz + czOff, baseY, chairFacing)
      return true
    }
    const addDoor = (rx, rz, rawDirB, ajar = false) => {
      if (!inRoom(rx, rz)) return
      const [mx, mz] = mapCoord(rx, rz)
      const f = rotDir(rawDirB) | 16 | (ajar ? 4 : 0)
      occupiedFloor.add(rIdx(rx, rz))
      props.push({ type: 'wooden_door', x: ox + mx, z: oz + mz, y: baseY, meta: f })
      props.push({ type: 'wooden_door', x: ox + mx, z: oz + mz, y: baseY + 1, meta: f | 8 })
    }
    const addVending = (rx, rz, rawDirB) => {
      if (!isOpenTile(rx, rz)) return false
      const k = rIdx(rx, rz)
      if (occupiedFloor.has(k) || reserved.has(k)) return false
      occupiedFloor.add(k)
      const [mx, mz] = mapCoord(rx, rz)
      const f = rotDir(rawDirB)
      props.push({ type: 'vending_machine', x: ox + mx, z: oz + mz, y: baseY, meta: f })
      props.push({ type: 'vending_machine', x: ox + mx, z: oz + mz, y: baseY + 1, meta: f | 8 })
      return true
    }
    const addPainting = (rx, rz, rawDirB, variantSeed) => {
      if (!isOpenTile(rx, rz)) return false
      const bOff = rawDirB === 0 ? [0, -1] : rawDirB === 1 ? [1, 0] : rawDirB === 2 ? [0, 1] : [-1, 0]
      const bx = rx + bOff[0]
      const bz = rz + bOff[1]
      if (!inRoom(bx, bz)) return false
      const bw = wallGrid[rIdx(bx, bz)]
      if (bw !== 1 && bw !== 2) return false
      const [mx, mz] = mapCoord(rx, rz)
      props.push({
        type: 'painting',
        x: ox + mx,
        z: oz + mz,
        y: baseY + 2,
        meta: rotDir(rawDirB),
        extra: { variant: Math.abs(Math.floor(variantSeed)) & 15 },
      })
      return true
    }
    const addStruct = (name, rx0, rz0, sW, sD, extraRot = 0) => {
      for (let dz = 0; dz < sD; dz++) {
        for (let dx = 0; dx < sW; dx++) {
          if (!isOpenTile(rx0 + dx, rz0 + dz) || occupiedFloor.has(rIdx(rx0 + dx, rz0 + dz)) || reserved.has(rIdx(rx0 + dx, rz0 + dz))) {
            return false
          }
        }
      }
      for (let dz = 0; dz < sD; dz++) {
        for (let dx = 0; dx < sW; dx++) occupiedFloor.add(rIdx(rx0 + dx, rz0 + dz))
      }
      const [ax0, az0] = mapCoord(rx0, rz0)
      const [ax1, az1] = mapCoord(rx0 + sW - 1, rz0 + sD - 1)
      structures.push({
        name,
        ax: ox + Math.min(ax0, ax1),
        az: oz + Math.min(az0, az1),
        rot: (rot + extraRot) & 3,
      })
      return true
    }

    const pBase = Math.floor(this.hash2D(hx, hz, 9883) * 16)
    const chestSalt = hx * 31 + hz * 17 + arch

    if (arch === 0) {
      // Archetype 0: Open-Plan Cubicle Bullpen
      if (bullpenVariant === 0) {
        addStruct('office_cubicle_pod', 3, 3, 5, 4, 0)
        addStruct('office_cubicle_pod', 16, 3, 5, 4, 0)
        addStruct('office_cubicle_pod', 3, 17, 5, 4, 2)
        addStruct('office_cubicle_pod', 16, 17, 5, 4, 2)
        for (const fz of [3, 4, 19, 20]) {
          addLocalProp('filing_cabinet', 1, fz, baseY, DIR_M.E)
          addLocalProp('filing_cabinet', 22, fz, baseY, DIR_M.W)
        }
        addLocalProp('water_cooler', 1, 6, baseY, DIR_M.E)
        addLocalProp('water_cooler', 22, 17, baseY, DIR_M.W)
        addLocalProp('chest', 1, 17, baseY, DIR_M.E, { salt: chestSalt + 1 })
      } else {
        for (const dx of [3, 5, 7, 16, 18, 20]) {
          addDeskSet(dx, 4, 'N', true, dx)
          addDeskSet(dx, 6, 'S', true, dx + 7)
          addDeskSet(dx, 17, 'N', true, dx + 13)
          addDeskSet(dx, 19, 'S', true, dx + 19)
        }
        addLocalProp('filing_cabinet', 1, 4, baseY, DIR_M.E)
        addLocalProp('filing_cabinet', 1, 5, baseY, DIR_M.E)
        addLocalProp('water_cooler', 22, 4, baseY, DIR_M.W)
        addLocalProp('water_cooler', 1, 19, baseY, DIR_M.E)
        addLocalProp('chest', 22, 19, baseY, DIR_M.W, { salt: chestSalt + 2 })
      }
      addPainting(8, 7, DIR_B.N, pBase)
      addPainting(15, 7, DIR_B.N, pBase + 4)
      addPainting(8, 16, DIR_B.S, pBase + 8)
      addPainting(15, 16, DIR_B.S, pBase + 12)
    } else if (arch === 1) {
      // Archetype 1: Executive Conference, Director's Office, Records Vault & Waiting Lounge
      addDoor(8, 6, DIR_B.E, false)
      addDoor(15, 6, DIR_B.W, this.hash2D(hx, hz, 9887) < 0.4)
      addDoor(8, 18, DIR_B.E, false)
      addDoor(15, 18, DIR_B.W, true)

      // NW: Conference Room (1..7, 1..7)
      addStruct('office_conference_table', 2, 2, 6, 4, 0)
      addLocalProp('bookshelf', 1, 1, baseY, DIR_B.E)
      addLocalProp('bookshelf', 1, 1, baseY + 1, DIR_B.E)
      addLocalProp('water_cooler', 1, 7, baseY, DIR_M.E)
      addPainting(4, 1, DIR_B.S, pBase + 1)

      // NE: Director's Office (16..22, 1..7)
      addLocalProp('desk', 19, 3, baseY, DIR_M.S)
      addLocalProp('desk', 20, 3, baseY, DIR_M.S)
      addLocalProp('computer', 19, 3, baseY + 1, DIR_M.N)
      addLocalProp('chair', 19, 2, baseY, DIR_M.S)
      addLocalProp('chair', 19, 4, baseY, DIR_M.N)
      addLocalProp('filing_cabinet', 16, 1, baseY, DIR_M.S)
      addLocalProp('filing_cabinet', 17, 1, baseY, DIR_M.S)
      addLocalProp('bookshelf', 22, 1, baseY, DIR_B.W)
      addLocalProp('bookshelf', 22, 1, baseY + 1, DIR_B.W)
      addLocalProp('bookshelf', 22, 2, baseY, DIR_B.W)
      addLocalProp('safe', 22, 7, baseY, DIR_B.W)
      addPainting(19, 1, DIR_B.S, pBase + 5)

      // SW: Records & Safe Vault (1..7, 16..22)
      for (const fx of [2, 3, 4]) {
        addLocalProp('filing_cabinet', fx, 16, baseY, DIR_M.S)
        addLocalProp('filing_cabinet', fx, 16, baseY + 1, DIR_M.S)
      }
      addDeskSet(5, 20, 'N', true, 3)
      addLocalProp('safe', 1, 22, baseY, DIR_B.E)
      addLocalProp('chest', 2, 22, baseY, DIR_M.N, { salt: chestSalt + 3 })
      addPainting(5, 22, DIR_B.N, pBase + 9)

      // SE: Client Waiting Lounge (16..22, 16..22)
      addLocalProp('chair', 17, 17, baseY, DIR_M.S)
      addLocalProp('chair', 18, 17, baseY, DIR_M.S)
      addLocalProp('chair', 19, 17, baseY, DIR_M.S)
      addLocalProp('desk', 18, 19, baseY, DIR_M.N)
      addLocalProp('bookshelf', 22, 17, baseY, DIR_B.W)
      addLocalProp('bookshelf', 22, 18, baseY, DIR_B.W)
      addLocalProp('water_cooler', 22, 21, baseY, DIR_M.W)
      addPainting(19, 22, DIR_B.N, pBase + 13)
    } else if (arch === 2) {
      // Archetype 2: Breakroom, Cafeteria, Restroom & Lounge
      addDoor(8, 6, DIR_B.E, true)
      addDoor(8, 17, DIR_B.E, false)
      addDoor(2, 19, DIR_B.N, false)
      addDoor(4, 19, DIR_B.N, false)

      // NW: Breakroom
      addStruct('office_break_table', 3, 4, 3, 1, 0)
      for (let rx = 2; rx <= 5; rx++) addLocalProp('oak_planks', rx, 1, baseY, 0)
      addLocalProp('cake', 3, 1, baseY + 1, 0)
      addVending(7, 2, DIR_B.W)
      addLocalProp('water_cooler', 1, 6, baseY, DIR_M.E)
      addLocalProp('chest', 1, 1, baseY, DIR_M.S, { salt: chestSalt + 4 })
      addPainting(4, 7, DIR_B.N, pBase + 2)

      // NE: Cafeteria Dining
      addStruct('office_break_table', 17, 3, 3, 1, 0)
      addStruct('office_break_table', 17, 6, 3, 1, 0)
      addVending(22, 2, DIR_B.W)
      addVending(22, 4, DIR_B.W)
      addLocalProp('oak_planks', 22, 7, baseY, 0)
      addLocalProp('tv', 22, 7, baseY + 1, DIR_B.W) // meta & 8 === 0
      addPainting(19, 1, DIR_B.S, pBase + 6)

      // SW: Restroom Stalls & Sinks
      addLocalProp('oak_slab', 6, 22, baseY, 0)
      addLocalProp('oak_slab', 7, 22, baseY, 0)
      addLocalProp('water_cooler', 7, 16, baseY, DIR_M.W)

      // SE: Coffee Lounge
      addLocalProp('chair', 17, 18, baseY, DIR_M.E)
      addLocalProp('chair', 21, 18, baseY, DIR_M.W)
      addLocalProp('desk', 19, 18, baseY, DIR_M.N)
      addLocalProp('cake', 19, 18, baseY + 1, 0)
      addLocalProp('bookshelf', 22, 20, baseY, DIR_B.W)
      addLocalProp('chest', 17, 22, baseY, DIR_M.N, { salt: chestSalt + 5 })
      addPainting(19, 22, DIR_B.N, pBase + 10)
    } else if (arch === 3) {
      // Archetype 3: Corporate Reception Atrium & Lobby
      // Central Check-In Desk Island (leaves 3-tile perimeter aisles on all sides)
      for (let rx = 10; rx <= 13; rx++) addLocalProp('desk', rx, 12, baseY, DIR_M.N)
      addLocalProp('computer', 11, 12, baseY + 1, DIR_M.S)
      addLocalProp('chair', 11, 13, baseY, DIR_M.N)
      addLocalProp('chair', 12, 13, baseY, DIR_M.N)
      addLocalProp('chest', 10, 13, baseY, DIR_M.N, { salt: chestSalt + 6 })

      // Perimeter waiting bays & amenities
      for (const cz of [4, 5, 18, 19]) {
        addLocalProp('chair', 3, cz, baseY, DIR_M.E)
        addLocalProp('chair', 20, cz, baseY, DIR_M.W)
      }
      addLocalProp('desk', 3, 6, baseY, DIR_M.E)
      addLocalProp('desk', 20, 6, baseY, DIR_M.W)
      addLocalProp('water_cooler', 3, 17, baseY, DIR_M.E)
      addLocalProp('filing_cabinet', 20, 17, baseY, DIR_M.W)
      addVending(22, 4, DIR_B.W)
      for (const bx of [18, 19, 20]) {
        addLocalProp('bookshelf', bx, 3, baseY, DIR_B.S)
        addLocalProp('bookshelf', bx, 3, baseY + 1, DIR_B.S)
      }
      addPainting(6, 5, DIR_B.N, pBase + 3)
      addPainting(17, 7, DIR_B.S, pBase + 7)
      addPainting(6, 18, DIR_B.S, pBase + 11)
      addPainting(17, 16, DIR_B.N, pBase + 15)
    } else if (arch === 4) {
      // Archetype 4: 4-Suite Private Offices Cluster
      addDoor(8, 6, DIR_B.E, this.hash2D(hx, hz, 9891) < 0.35)
      addDoor(15, 6, DIR_B.W, false)
      addDoor(8, 17, DIR_B.E, false)
      addDoor(15, 17, DIR_B.W, this.hash2D(hx, hz, 9893) < 0.35)

      // Office NW
      addDeskSet(4, 3, 'N', true, 11)
      addLocalProp('bookshelf', 1, 2, baseY, DIR_B.E)
      addLocalProp('bookshelf', 1, 3, baseY, DIR_B.E)
      addLocalProp('filing_cabinet', 7, 1, baseY, DIR_M.S)
      addLocalProp('chest', 1, 7, baseY, DIR_M.E, { salt: chestSalt + 7 })
      addPainting(4, 1, DIR_B.S, pBase)

      // Office NE
      addDeskSet(19, 4, 'E', true, 12)
      addLocalProp('bookshelf', 22, 2, baseY, DIR_B.W)
      addLocalProp('bookshelf', 22, 2, baseY + 1, DIR_B.W)
      addLocalProp('filing_cabinet', 16, 1, baseY, DIR_M.S)
      addLocalProp('safe', 22, 7, baseY, DIR_B.W)
      addPainting(19, 1, DIR_B.S, pBase + 4)

      // Office SW
      addDeskSet(4, 19, 'S', true, 13)
      addLocalProp('filing_cabinet', 1, 22, baseY, DIR_M.N)
      addLocalProp('filing_cabinet', 2, 22, baseY, DIR_M.N)
      addLocalProp('water_cooler', 7, 22, baseY, DIR_M.N)
      addPainting(4, 22, DIR_B.N, pBase + 8)

      // Office SE
      addDeskSet(19, 19, 'W', true, 14)
      addLocalProp('bookshelf', 22, 20, baseY, DIR_B.W)
      addLocalProp('bookshelf', 22, 21, baseY, DIR_B.W)
      addLocalProp('chest', 16, 22, baseY, DIR_M.N, { salt: chestSalt + 8 })
      addPainting(19, 22, DIR_B.N, pBase + 12)
    } else if (arch === 5) {
      // Archetype 5: Archive Vault, Copy Center & IT Server Wing
      addDoor(8, 6, DIR_B.E, false)
      addDoor(8, 17, DIR_B.E, true)
      addDoor(15, 6, DIR_B.W, false)
      addDoor(15, 18, DIR_B.W, false)

      // NW: Filing Archive
      for (const fx of [2, 3, 4]) {
        addLocalProp('filing_cabinet', fx, 1, baseY, DIR_M.S)
        addLocalProp('filing_cabinet', fx, 1, baseY + 1, DIR_M.S)
        addLocalProp('filing_cabinet', fx, 7, baseY, DIR_M.N)
      }
      addDeskSet(5, 4, 'E', true, 21)
      addLocalProp('chest', 1, 7, baseY, DIR_M.E, { salt: chestSalt + 9 })

      // SW: Bindery & Bookshelf Vault
      for (const bz of [17, 18, 19, 20]) {
        addLocalProp('bookshelf', 1, bz, baseY, DIR_B.E)
        addLocalProp('bookshelf', 1, bz, baseY + 1, DIR_B.E)
        addLocalProp('bookshelf', 4, bz, baseY, DIR_B.E)
      }
      addLocalProp('filing_cabinet', 6, 22, baseY, DIR_M.N)
      addPainting(5, 16, DIR_B.S, pBase + 5)

      // NE: IT Server Closet
      for (const sz of [2, 4, 6]) {
        addLocalProp('server_rack', 17, sz, baseY, DIR_B.E)
        addLocalProp('server_rack', 17, sz, baseY + 1, DIR_B.E)
        addLocalProp('server_rack', 21, sz, baseY, DIR_B.W)
        addLocalProp('server_rack', 21, sz, baseY + 1, DIR_B.W)
      }
      addLocalProp('safe', 22, 1, baseY, DIR_B.W)

      // SE: Tech Support Bench
      addDeskSet(20, 19, 'W', true, 22)
      addLocalProp('control_monitor', 19, 19, baseY + 1, DIR_M.W)
      addLocalProp('server_rack', 22, 16, baseY, DIR_B.W)
      addLocalProp('server_rack', 22, 16, baseY + 1, DIR_B.W)
      addLocalProp('water_cooler', 16, 22, baseY, DIR_M.N)
      addLocalProp('chest', 22, 22, baseY, DIR_M.W, { salt: chestSalt + 10 })
      addPainting(19, 22, DIR_B.N, pBase + 14)
    } else {
      // Archetype 6: Corporate Training Room & Computer Lab
      // Front Instructor Dais
      addLocalProp('desk', 11, 5, baseY, DIR_M.S)
      addLocalProp('desk', 12, 5, baseY, DIR_M.S)
      addLocalProp('computer', 11, 5, baseY + 1, DIR_M.N)
      addLocalProp('chair', 11, 4, baseY, DIR_M.S)
      addLocalProp('oak_planks', 10, 4, baseY, 0)
      addLocalProp('tv', 10, 4, baseY + 1, DIR_B.S) // meta & 8 === 0
      addLocalProp('oak_planks', 13, 4, baseY, 0)
      addLocalProp('control_monitor', 13, 4, baseY + 1, DIR_B.S)

      // Left & Right Workstation Lab Rows (clear of central cross corridors)
      for (const lx of [3, 5, 18, 20]) {
        addDeskSet(lx, 8, 'N', true, lx + 30)
        addDeskSet(lx, 18, 'S', true, lx + 40)
      }
      addLocalProp('bookshelf', 1, 3, baseY, DIR_B.E)
      addLocalProp('bookshelf', 1, 4, baseY, DIR_B.E)
      addLocalProp('filing_cabinet', 22, 3, baseY, DIR_M.W)
      addLocalProp('water_cooler', 1, 20, baseY, DIR_M.E)
      addVending(22, 20, DIR_B.W)
      addLocalProp('chest', 2, 21, baseY, DIR_M.N, { salt: chestSalt + 11 })
      addPainting(8, 7, DIR_B.N, pBase + 1)
      addPainting(15, 7, DIR_B.N, pBase + 9)
    }

    const layout = {
      ox,
      oz,
      arch,
      rot,
      floorType,
      wallGrid,
      ceilHeight,
      lightMask,
      wireMask,
      props,
      structures,
    }
    site.roomCache.set(ck, layout)
    return layout
  }

  getSubstructureOfficeSiteAt(wx, wz) {
    return this._findSubstructureCellSiteAt(wx, wz, SUBSTRUCTURE_OFFICE_CELL, 288, this.getSubstructureOfficeSiteForSector)
  }

  stampSubstructureOfficeInChunk(chunk, site, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const {
      stoneId, officeCarpetId, officeWallId, officeCeilingId, cubicleWallId,
      filingCabinetId, waterCoolerId, whiteTileId, blueTileId, oakPlanksId,
      oakSlabId, pillarId, glassId, flashingLightId, hangingWiresId,
      deskId, chairId, computerId, bookshelfId, vendingMachineId, serverRackId,
      woodenDoorId, chestId, safeId, paintingId, cakeId, tvId, controlMonitorId,
    } = ids

    const cFloorId = officeCarpetId || oakPlanksId
    const wWallId = officeWallId || pillarId
    const cCeilId = officeCeilingId || wWallId

    const minHx = Math.floor((startX + 12) / SUBSTRUCTURE_HOTEL_CELL)
    const maxHx = Math.floor((endX + 12) / SUBSTRUCTURE_HOTEL_CELL)
    const minHz = Math.floor((startZ + 12) / SUBSTRUCTURE_HOTEL_CELL)
    const maxHz = Math.floor((endZ + 12) / SUBSTRUCTURE_HOTEL_CELL)

    const PROP_BLOCK_MAP = {
      desk: deskId,
      chair: chairId,
      computer: computerId,
      cubicle_wall: cubicleWallId,
      filing_cabinet: filingCabinetId,
      water_cooler: waterCoolerId,
      bookshelf: bookshelfId,
      vending_machine: vendingMachineId,
      server_rack: serverRackId,
      wooden_door: woodenDoorId,
      chest: chestId,
      safe: safeId,
      painting: paintingId,
      cake: cakeId,
      tv: tvId,
      control_monitor: controlMonitorId,
      oak_planks: oakPlanksId,
      oak_slab: oakSlabId,
    }

    const floorY = this.floorY
    const dy = this.floorOffset
    const topY = this.roofTopY

    for (let hz = minHz; hz <= maxHz; hz++) {
      for (let hx = minHx; hx <= maxHx; hx++) {
        if (!site.cellSet.has(chunkKeyInt(hx, hz))) continue
        const room = this._getOfficeRoomLayout(site, hx, hz)
        if (!room) continue

        const rMinX = Math.max(startX, room.ox)
        const rMaxX = Math.min(endX, room.ox + 23)
        const rMinZ = Math.max(startZ, room.oz)
        const rMaxZ = Math.min(endZ, room.oz + 23)

        for (let wz = rMinZ; wz <= rMaxZ; wz++) {
          const lz = wz - startZ
          const mrZ = wz - room.oz
          for (let wx = rMinX; wx <= rMaxX; wx++) {
            const lx = wx - startX
            const mrX = wx - room.ox

            let rx = mrX
            let rz = mrZ
            if (room.rot === 1) {
              rx = mrZ
              rz = 23 - mrX
            } else if (room.rot === 2) {
              rx = 23 - mrX
              rz = 23 - mrZ
            } else if (room.rot === 3) {
              rx = 23 - mrZ
              rz = mrX
            }
            const tidx = rz * 24 + rx

            for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)

            const fCode = room.floorType[tidx]
            const floorMat =
              fCode === 2 ? whiteTileId :
              fCode === 3 ? blueTileId :
              fCode === 4 ? oakPlanksId :
              cFloorId
            chunk.setLocal(lx, floorY, lz, floorMat)
            chunk.setMetaLocal(lx, floorY, lz, 0)

            const wCode = room.wallGrid[tidx]
            const cH = room.ceilHeight[tidx] || (8 + dy)

            if (wCode === 1) {
              for (let y = floorY + 1; y <= topY; y++) {
                chunk.setLocal(lx, y, lz, wWallId)
                chunk.setMetaLocal(lx, y, lz, 0)
              }
              continue
            }

            if (wCode === 2) {
              for (let y = floorY + 1; y < cH; y++) {
                chunk.setLocal(lx, y, lz, pillarId || wWallId)
                chunk.setMetaLocal(lx, y, lz, 0)
              }
              for (let y = cH; y <= topY; y++) {
                chunk.setLocal(lx, y, lz, wWallId)
                chunk.setMetaLocal(lx, y, lz, 0)
              }
              continue
            }

            for (let y = floorY + 1; y < cH; y++) {
              chunk.setLocal(lx, y, lz, BLOCKS.AIR)
              chunk.setMetaLocal(lx, y, lz, 0)
            }

            if (wCode === 3) {
              chunk.setLocal(lx, 4 + dy, lz, wWallId)
              chunk.setLocal(lx, 5 + dy, lz, glassId || wWallId)
              chunk.setLocal(lx, 6 + dy, lz, glassId || wWallId)
              for (let y = 7 + dy; y <= topY; y++) chunk.setLocal(lx, y, lz, wWallId)
              continue
            }

            if (wCode === 4) {
              chunk.setLocal(lx, 4 + dy, lz, cubicleWallId || wWallId)
              chunk.setLocal(lx, 5 + dy, lz, glassId || BLOCKS.AIR)
            }

            if (wCode === 5) {
              for (let y = 6 + dy; y <= topY; y++) chunk.setLocal(lx, y, lz, wWallId)
              continue
            }

            if (wCode === 6) {
              chunk.setLocal(lx, 7 + dy, lz, glassId || wWallId)
              for (let y = 8 + dy; y <= topY; y++) chunk.setLocal(lx, y, lz, wWallId)
              continue
            }

            const hasLight = room.lightMask[tidx] === 1
            chunk.setLocal(lx, cH, lz, hasLight ? (flashingLightId || cCeilId) : cCeilId)
            chunk.setMetaLocal(lx, cH, lz, 0)
            for (let y = cH + 1; y <= topY; y++) {
              chunk.setLocal(lx, y, lz, wWallId)
              chunk.setMetaLocal(lx, y, lz, 0)
            }

            if (room.wireMask[tidx] === 1 && hangingWiresId) {
              chunk.setLocal(lx, cH - 1, lz, hangingWiresId)
              chunk.setMetaLocal(lx, cH - 1, lz, 0)
            }
          }
        }

        // Stamp structures belonging to this 24x24 office room
        for (let i = 0; i < room.structures.length; i++) {
          const st = room.structures[i]
          const def = Registry.getStructure(st.name)
          if (def) this.stampStructureInChunk(chunk, def, st.ax, floorY + 1, st.az, st.rot || 0)
        }

        for (let i = 0; i < room.props.length; i++) {
          const p = room.props[i]
          if (p.x < startX || p.x > endX || p.z < startZ || p.z > endZ) continue
          const bId = PROP_BLOCK_MAP[p.type]
          if (!bId) continue
          const lx = p.x - startX
          const lz = p.z - startZ
          let meta = p.meta || 0
          if (p.type === 'painting' && p.extra && typeof p.extra.variant === 'number') {
            meta = (meta & 3) | ((p.extra.variant & 63) << 2)
          }
          chunk.setLocal(lx, p.y, lz, bId)
          chunk.setMetaLocal(lx, p.y, lz, meta)
          if (p.type === 'chest') {
            this.seedOfficeChestLoot(p.x, p.y, p.z, p.extra?.salt || 0)
          }
        }
      }
    }
  }


  // TEMPORARY PER-PLAYER DREAM DIMENSION
  isDreamCastleSanctuary(wx, wz) {
    const inCastle = Math.abs(wx) <= 22 && Math.abs(wz) <= 22
    const onApproach = Math.abs(wx) <= 4 && wz >= 22 && wz <= 27
    return inCastle || onApproach
  }

  isDreamSpawnSanctuary(wx, wz) {
    const inPlaza = Math.abs(wx) <= 9 && wz >= 103 && wz <= 121
    const onNorthPath = Math.abs(wx) <= 2 && wz >= 95 && wz <= 102
    return inPlaza || onNorthPath
  }

  isDreamVoidHole(wx, wz) {
    if (!this.isWithinBounds(wx, wz)) return true
    if (this.isDreamCastleSanctuary(wx, wz) || this.isDreamSpawnSanctuary(wx, wz)) return false

    const s1 = this._s1
    const s2 = this._s2
    const warpX = wx + Math.sin(wz * 0.085 + s1) * 5.2
    const warpZ = wz + Math.cos(wx * 0.082 - s2) * 5.2

    // Large torn chasm pockets
    const abyssA =
      Math.sin(warpX * 0.072 + s1 * 1.3) * Math.cos(warpZ * 0.068 - s2 * 1.1) +
      0.42 * Math.sin((warpX - warpZ) * 0.11 + s2)
    // Secondary shattered void holes inside corridors
    const cellX = Math.floor(warpX / 15)
    const cellZ = Math.floor(warpZ / 15)
    const cellVoid = this.hash2D(cellX, cellZ, 7701) < 0.34
    const inCellCore =
      ((warpX - cellX * 15) >= 3 && (warpX - cellX * 15) <= 11) &&
      ((warpZ - cellZ * 15) >= 3 && (warpZ - cellZ * 15) <= 11)

    if (abyssA > 0.34) return true
    if (cellVoid && inCellCore) return true

    // Micro jagged tears breaking hallways apart
    const micro = Math.sin(wx * 0.21 + s2) * Math.cos(wz * 0.19 - s1)
    return micro > 0.72 && this.hash2D(wx >> 2, wz >> 2, 7717) < 0.65
  }

  getDreamAmalgamBiome(wx, wz) {
    const s1 = this._s1
    const s2 = this._s2
    const warpX = wx + Math.sin(wz * 0.11 + s1) * 7.5
    const warpZ = wz + Math.cos(wx * 0.11 - s2) * 7.5
    const gx = Math.floor(warpX / 18)
    const gz = Math.floor(warpZ / 18)
    const list = Registry.getDreamAmalgamBiomes()
    const idx = Math.floor(this.hash2D(gx, gz, 7801) * list.length) % list.length
    return list[idx]
  }


  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(VoxelWorldClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
