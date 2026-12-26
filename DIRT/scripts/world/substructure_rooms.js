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

export function installSubstructureRooms(VoxelWorldClass, deps) {
  const { CHUNK_WIDTH, CHUNK_DEPTH, SUBSTRUCTURE_HOTEL_CELL, SUBSTRUCTURE_EXIT_CELL, SUBSTRUCTURE_ARCADE_CELL, SUBSTRUCTURE_OFFICE_CELL, SUBSTRUCTURE_ARMORY_CELL, SUBSTRUCTURE_POWER_ROOM_CELL, SUBSTRUCTURE_SECURITY_CELL } = deps
  class _Methods {
  stampLockdownOverrideSitesInChunk(chunk, ids) {
    if (this.dimension !== 'lockdown' || this.overrideRoomSites.length === 0) return
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    for (let i = 0; i < this.overrideRoomSites.length; i++) {
      const site = this.overrideRoomSites[i]
      if (
        site.boundsMaxX < startX ||
        site.boundsMinX > endX ||
        site.boundsMaxZ < startZ ||
        site.boundsMinZ > endZ
      ) {
        continue
      }
      this.stampOverrideRoomInChunk(chunk, site, ids)
    }
  }

  stampOverrideRoomInChunk(chunk, site, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const { stoneId } = ids
    const floorY = this.floorY
    const topY = this.roofTopY

    const ovrStruct = Registry.getStructure('override_room')
    const [sw = 21, , sd = 21] = ovrStruct?.size || [21, 10, 21]
    const ax = site.cx - Math.floor(sw / 2)
    const az = site.cz - Math.floor(sd / 2)

    const minWx = Math.max(startX, Math.min(site.boundsMinX, ax))
    const maxWx = Math.min(endX, Math.max(site.boundsMaxX, ax + sw - 1))
    const minWz = Math.max(startZ, Math.min(site.boundsMinZ, az))
    const maxWz = Math.min(endZ, Math.max(site.boundsMaxZ, az + sd - 1))
    if (minWx > maxWx || minWz > maxWz) return

    for (let wz = minWz; wz <= maxWz; wz++) {
      const lz = wz - startZ
      for (let wx = minWx; wx <= maxWx; wx++) {
        const lx = wx - startX
        for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
        for (let y = floorY + 1; y <= topY; y++) {
          chunk.setLocal(lx, y, lz, 0)
          chunk.setMetaLocal(lx, y, lz, 0)
        }
      }
    }

    if (!ovrStruct?.blocks || !ovrStruct?.palette) return

    this.stampStructureInChunk(chunk, ovrStruct, ax, floorY, az, 0)

    const ogx = site.ogx || 0
    const ogz = site.ogz || 0
    for (let i = 0; i < ovrStruct.blocks.length; i++) {
      const entry = ovrStruct.blocks[i]
      const pal = ovrStruct.palette[entry.key]
      if (!pal) continue
      const blockName = pal.block ?? pal.id
      if (blockName !== 'chest' && blockName !== 'ammo_box' && blockName !== 'override_console') continue
      const [px, py, pz] = entry.pos
      const wx = ax + px
      const wy = floorY + py
      const wz = az + pz
      if (blockName === 'override_console') {
        site.consoleX = wx
        site.consoleY = wy
        site.consoleZ = wz
        site.consoleFacing = Number(pal.facing ?? pal.meta ?? 2) & 3
        continue
      }
      if (wx < startX || wx > endX || wz < startZ || wz > endZ) continue
      if (blockName === 'ammo_box') {
        this.seedContainerFromLootTable('armory_ammo_box', wx, wy, wz, 9971 + ogx * 19 + ogz * 37 + i)
      } else if (blockName === 'chest') {
        this.seedContainerFromLootTable('armory_chest', wx, wy, wz, 9973 + ogx * 29 + ogz * 13 + i)
      }
    }
  }

  // SUBSTRUCTURE SECURITY ROOM (VHS TURN-IN BUNKER)
  getSubstructureSecurityRoomSiteForSector(sgx, sgz) {
    const key = chunkKeyInt(sgx, sgz)
    if (this._substructureSecurityCache.has(key)) return this._substructureSecurityCache.get(key)

    const isOriginSector = sgx === 0 && sgz === 0
    if (!isOriginSector && this.hash2D(sgx, sgz, 9917) >= 0.78) {
      this._substructureSecurityCache.set(key, null)
      return null
    }

    const cellsPerSector = Math.max(4, Math.round(SUBSTRUCTURE_SECURITY_CELL / SUBSTRUCTURE_HOTEL_CELL))
    const halfSpan = 10

    const overlapsClearance = (cx, cz) => {
      const bMinX = cx - halfSpan
      const bMaxX = cx + halfSpan
      const bMinZ = cz - halfSpan
      const bMaxZ = cz + halfSpan

      // Keep Hotel Reception Lobby & Entry Elevator clear
      if (bMaxX >= -18 && bMinX <= 17 && bMaxZ >= -24 && bMinZ <= 17) return true

      // Keep Exit Elevators clear
      const egxMin = Math.floor((bMinX - 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egxMax = Math.floor((bMaxX + 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egzMin = Math.floor((bMinZ - 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egzMax = Math.floor((bMaxZ + 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      for (let egz = egzMin; egz <= egzMax; egz++) {
        for (let egx = egxMin; egx <= egxMax; egx++) {
          const exSite = this.getSubstructureExitElevatorForCell(egx, egz)
          if (!exSite) continue
          const eOx = exSite.hx * SUBSTRUCTURE_HOTEL_CELL - 12
          const eOz = exSite.hz * SUBSTRUCTURE_HOTEL_CELL - 12
          if (
            bMaxX + 4 >= eOx && bMinX - 4 <= eOx + SUBSTRUCTURE_HOTEL_CELL - 1 &&
            bMaxZ + 4 >= eOz && bMinZ - 4 <= eOz + SUBSTRUCTURE_HOTEL_CELL - 1
          ) {
            return true
          }
        }
      }

      const hx = Math.round(cx / SUBSTRUCTURE_HOTEL_CELL)
      const hz = Math.round(cz / SUBSTRUCTURE_HOTEL_CELL)

      // Keep Arcades clear
      const ARCADE_PAD = 144
      const arcMinX = Math.floor((bMinX - ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMaxX = Math.floor((bMaxX + ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMinZ = Math.floor((bMinZ - ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMaxZ = Math.floor((bMaxZ + ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      for (let arcZ = arcMinZ; arcZ <= arcMaxZ; arcZ++) {
        for (let arcX = arcMinX; arcX <= arcMaxX; arcX++) {
          const arc = this.getSubstructureArcadeSiteForSector(arcX, arcZ)
          if (!arc) continue
          if (
            bMaxX + 4 >= arc.boundsMinX && bMinX - 4 <= arc.boundsMaxX &&
            bMaxZ + 4 >= arc.boundsMinZ && bMinZ - 4 <= arc.boundsMaxZ &&
            arc.hasCellWithPad(hx, hz, 1)
          ) {
            return true
          }
        }
      }

      // Keep Offices clear
      const OFFICE_PAD = 144
      const offMinX = Math.floor((bMinX - OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMaxX = Math.floor((bMaxX + OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMinZ = Math.floor((bMinZ - OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMaxZ = Math.floor((bMaxZ + OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      for (let offZ = offMinZ; offZ <= offMaxZ; offZ++) {
        for (let offX = offMinX; offX <= offMaxX; offX++) {
          const off = this.getSubstructureOfficeSiteForSector(offX, offZ)
          if (!off) continue
          if (
            bMaxX + 4 >= off.boundsMinX && bMinX - 4 <= off.boundsMaxX &&
            bMaxZ + 4 >= off.boundsMinZ && bMinZ - 4 <= off.boundsMaxZ &&
            off.hasCellWithPad(hx, hz, 1)
          ) {
            return true
          }
        }
      }

      // Keep Armories clear
      const armMinX = Math.floor((bMinX - 16 + 12) / SUBSTRUCTURE_ARMORY_CELL)
      const armMaxX = Math.floor((bMaxX + 16 + 12) / SUBSTRUCTURE_ARMORY_CELL)
      const armMinZ = Math.floor((bMinZ - 16 + 12) / SUBSTRUCTURE_ARMORY_CELL)
      const armMaxZ = Math.floor((bMaxZ + 16 + 12) / SUBSTRUCTURE_ARMORY_CELL)
      for (let armZ = armMinZ; armZ <= armMaxZ; armZ++) {
        for (let armX = armMinX; armX <= armMaxX; armX++) {
          const arm = this.getSubstructureArmorySiteForSector(armX, armZ)
          if (!arm) continue
          if (
            bMaxX + 4 >= arm.boundsMinX && bMinX - 4 <= arm.boundsMaxX &&
            bMaxZ + 4 >= arm.boundsMinZ && bMinZ - 4 <= arm.boundsMaxZ
          ) {
            return true
          }
        }
      }

      // Keep Substructure Power Rooms clear
      const prMinX = Math.floor((bMinX - 16 + 12) / SUBSTRUCTURE_POWER_ROOM_CELL)
      const prMaxX = Math.floor((bMaxX + 16 + 12) / SUBSTRUCTURE_POWER_ROOM_CELL)
      const prMinZ = Math.floor((bMinZ - 16 + 12) / SUBSTRUCTURE_POWER_ROOM_CELL)
      const prMaxZ = Math.floor((bMaxZ + 16 + 12) / SUBSTRUCTURE_POWER_ROOM_CELL)
      for (let prZ = prMinZ; prZ <= prMaxZ; prZ++) {
        for (let prX = prMinX; prX <= prMaxX; prX++) {
          const pr = this.getSubstructurePowerRoomSiteForSector(prX, prZ)
          if (!pr) continue
          if (
            bMaxX + 4 >= pr.boundsMinX && bMinX - 4 <= pr.boundsMaxX &&
            bMaxZ + 4 >= pr.boundsMinZ && bMinZ - 4 <= pr.boundsMaxZ
          ) {
            return true
          }
        }
      }

      return false
    }

    let hx = null
    let hz = null
    if (isOriginSector) {
      const originCands = [
        [-2, 0], [-2, -2], [2, -2], [-2, 2], [2, 0], [0, 4], [4, 0], [-4, 0], [0, -4], [4, 2],
      ]
      for (let i = 0; i < originCands.length; i++) {
        const [chx, chz] = originCands[i]
        const cx = chx * SUBSTRUCTURE_HOTEL_CELL
        const cz = chz * SUBSTRUCTURE_HOTEL_CELL
        if (!overlapsClearance(cx, cz)) {
          hx = chx
          hz = chz
          break
        }
      }
      if (hx === null) {
        hx = -2
        hz = 0
      }
    } else {
      const baseHx = sgx * cellsPerSector
      const baseHz = sgz * cellsPerSector
      const candOffsets = [
        [4, 4], [12, 4], [4, 12], [12, 12],
        [8, 6], [6, 8], [14, 8], [8, 14],
        [2, 6], [6, 2], [10, 14], [14, 10],
        [0, 10], [10, 0], [16, 6], [6, 16],
      ]
      const rot = Math.floor(this.hash2D(sgx, sgz, 9923) * candOffsets.length)
      for (let i = 0; i < candOffsets.length; i++) {
        const [ox, oz] = candOffsets[(rot + i) % candOffsets.length]
        const chx = baseHx + ((ox + 1) & ~1)
        const chz = baseHz + ((oz + 1) & ~1)
        const cx = chx * SUBSTRUCTURE_HOTEL_CELL
        const cz = chz * SUBSTRUCTURE_HOTEL_CELL
        if (!overlapsClearance(cx, cz)) {
          hx = chx
          hz = chz
          break
        }
      }
    }

    if (hx === null || hz === null) {
      this._substructureSecurityCache.set(key, null)
      return null
    }

    const cx = hx * SUBSTRUCTURE_HOTEL_CELL
    const cz = hz * SUBSTRUCTURE_HOTEL_CELL
    const site = {
      sgx,
      sgz,
      hx,
      hz,
      cx,
      cz,
      boundsMinX: cx - halfSpan,
      boundsMaxX: cx + halfSpan,
      boundsMinZ: cz - halfSpan,
      boundsMaxZ: cz + halfSpan,
      panelX: cx,
      panelY: this.floorY + 1,
      panelZ: cz - 5,
    }
    this._substructureSecurityCache.set(key, site)
    return site
  }

  getSubstructureSecurityRoomSiteAt(wx, wz) {
    return this._findSubstructureBoundsSiteAt(wx, wz, SUBSTRUCTURE_SECURITY_CELL, this.getSubstructureSecurityRoomSiteForSector)
  }

  stampSecurityRoomInChunk(chunk, site, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const {
      stoneId, securityWallId, securityFloorId, securityCeilingId, securityTrimId,
      securityPanelId, securityMonitorId, serverRackId, hangingWiresId, pipeId,
      flashingLightId, redFlashingLightId, deskId, computerId, chairId, chestId,
    } = ids

    const wallId = securityWallId || ids.hotelWallId
    const floorId = securityFloorId || ids.concreteId
    const ceilId = securityCeilingId || ids.powerCeilId
    const trimId = securityTrimId || ids.hotelTrimId

    const minWx = Math.max(startX, site.boundsMinX)
    const maxWx = Math.min(endX, site.boundsMaxX)
    const minWz = Math.max(startZ, site.boundsMinZ)
    const maxWz = Math.min(endZ, site.boundsMaxZ)
    if (minWx > maxWx || minWz > maxWz) return

    const floorY = this.floorY
    const dy = this.floorOffset
    const topY = this.roofTopY
    const ceilY = 11 + dy

    for (let wz = minWz; wz <= maxWz; wz++) {
      const lz = wz - startZ
      const dz = wz - site.cz
      const absZ = Math.abs(dz)
      for (let wx = minWx; wx <= maxWx; wx++) {
        const lx = wx - startX
        const dx = wx - site.cx
        const absX = Math.abs(dx)

        for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
        for (let y = floorY + 1; y <= topY; y++) {
          chunk.setLocal(lx, y, lz, 0)
          chunk.setMetaLocal(lx, y, lz, 0)
        }

        const isOuterWall = absX === 10 || absZ === 10
        const isPortalNS = absZ === 10 && absX <= 2
        const isPortalEW = absX === 10 && absZ <= 2
        const isPortal = isPortalNS || isPortalEW

        // Floor accents: titanium trim track around central command hub
        const isTrimTile = (absX === 6 && absZ <= 6) || (absZ === 6 && absX <= 6)
        chunk.setLocal(lx, floorY, lz, isTrimTile ? trimId : floorId)
        chunk.setLocal(lx, ceilY + 1, lz, wallId)

        if (isOuterWall && !isPortal) {
          const isCornerCol = (absX === 10 && absZ === 10) || (absX === 10 && absZ === 3) || (absZ === 10 && absX === 3)
          for (let y = floorY + 1; y <= ceilY; y++) {
            const bandTrim = isCornerCol || y === floorY + 1 || y === ceilY - 1
            chunk.setLocal(lx, y, lz, bandTrim ? trimId : wallId)
          }
          continue
        }

        if (isPortal) {
          // Tall portal arch framing into Hotel corridors
          chunk.setLocal(lx, 9 + dy, lz, trimId)
          chunk.setLocal(lx, 10 + dy, lz, wallId)
          chunk.setLocal(lx, ceilY, lz, wallId)
          continue
        }

        // Ceiling grid & lights
        const isLightStrip =
          (absX === 4 && (absZ === 4 || absZ === 0)) ||
          (absZ === 4 && absX === 0)
        const isRedAlertLight = absX === 0 && dz === -4
        const topBlock = isRedAlertLight
          ? (redFlashingLightId || flashingLightId || ceilId)
          : (isLightStrip ? (flashingLightId || ceilId) : ceilId)
        chunk.setLocal(lx, ceilY, lz, topBlock)

        // Structural support pillars inside bunker corners
        if (absX === 7 && absZ === 7) {
          for (let y = floorY + 1; y < ceilY; y++) chunk.setLocal(lx, y, lz, trimId)
          continue
        }

        // Hanging cables & overhead conduit pipes near perimeter
        if ((absX === 8 || absZ === 8) && ((wx + wz) & 1) === 0 && !(absX <= 3 && absZ <= 3)) {
          if (pipeId && (wx + wz) % 4 === 0) {
            chunk.setLocal(lx, ceilY - 1, lz, pipeId)
            chunk.setMetaLocal(lx, ceilY - 1, lz, absX === 8 ? 2 : 1)
          } else if (hangingWiresId) {
            chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
          }
        }

        // Side Server Rack banks along East & West technical bays
        if (absX === 8 && (dz === -4 || dz === -3 || dz === 3 || dz === 4) && serverRackId) {
          const faceDir = dx < 0 ? 3 : 1
          chunk.setLocal(lx, floorY + 1, lz, serverRackId)
          chunk.setMetaLocal(lx, floorY + 1, lz, faceDir)
          chunk.setLocal(lx, floorY + 2, lz, serverRackId)
          chunk.setMetaLocal(lx, floorY + 2, lz, faceDir)
          continue
        }

        // Supply Chest in SW Security alcove
        if (dx === -7 && dz === 5 && chestId) {
          chunk.setLocal(lx, floorY + 1, lz, chestId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 1)
          this.seedHotelChestLoot(wx, floorY + 1, wz, 9901 + (site.sgx || 0) * 31 + (site.sgz || 0) * 17)
        }
      }
    }

    // Stamp editable Security Command Bay and Side Operator Stations
    const secCmdBay = Registry.getStructure('security_command_bay')
    const secOpStation = Registry.getStructure('security_operator_station')
    if (secCmdBay) {
      this.stampStructureInChunk(chunk, secCmdBay, site.cx - 4, floorY + 1, site.cz - 6, 0)
    }
    if (secOpStation) {
      this.stampStructureInChunk(chunk, secOpStation, site.cx - 5, floorY + 1, site.cz - 1, 0)
      this.stampStructureInChunk(chunk, secOpStation, site.cx + 4, floorY + 1, site.cz - 1, 2)
    }

    // Guaranteed Security Room field notes (sticky_note 21: TAPE WALL, sticky_note 22: IF YOU PULL IT)
    const stickyNoteId = Registry.getBlockNum('sticky_note') || 0
    if (stickyNoteId > 0) {
      const wX = site.cx - 9
      const wZ = site.cz - 6
      if (wX >= startX && wX <= endX && wZ >= startZ && wZ <= endZ) {
        chunk.setLocal(wX - startX, floorY + 2, wZ - startZ, stickyNoteId)
        chunk.setMetaLocal(wX - startX, floorY + 2, wZ - startZ, 3 | ((21 & 63) << 2))
      }
      const eX = site.cx + 9
      const eZ = site.cz - 6
      if (eX >= startX && eX <= endX && eZ >= startZ && eZ <= endZ) {
        chunk.setLocal(eX - startX, floorY + 2, eZ - startZ, stickyNoteId)
        chunk.setMetaLocal(eX - startX, floorY + 2, eZ - startZ, 1 | ((22 & 63) << 2))
      }
    }
  }

  // SUBSTRUCTURE ARMORY BIOME / STRUCTURE
  getSubstructureArmorySiteForSector(agx, agz) {
    const key = chunkKeyInt(agx, agz)
    if (this._substructureArmoryCache.has(key)) return this._substructureArmoryCache.get(key)

    // Semi-rare Armory sector roll across the Substructure dimension
    if (this.hash2D(agx, agz, 9751) >= 0.44) {
      this._substructureArmoryCache.set(key, null)
      return null
    }

    const cellsPerSector = Math.max(4, Math.round(SUBSTRUCTURE_ARMORY_CELL / SUBSTRUCTURE_HOTEL_CELL))
    const halfSpan = 10 // 21x21 room aligned on an even Hotel corridor intersection

    const overlapsClearance = (cx, cz) => {
      const bMinX = cx - halfSpan
      const bMaxX = cx + halfSpan
      const bMinZ = cz - halfSpan
      const bMaxZ = cz + halfSpan

      // Keep Hotel Reception Lobby & Entry Elevator clear
      if (bMaxX >= -18 && bMinX <= 17 && bMaxZ >= -24 && bMinZ <= 17) return true

      // Keep Exit Elevators clear
      const egxMin = Math.floor((bMinX - 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egxMax = Math.floor((bMaxX + 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egzMin = Math.floor((bMinZ - 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egzMax = Math.floor((bMaxZ + 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      for (let egz = egzMin; egz <= egzMax; egz++) {
        for (let egx = egxMin; egx <= egxMax; egx++) {
          const exSite = this.getSubstructureExitElevatorForCell(egx, egz)
          if (!exSite) continue
          const eOx = exSite.hx * SUBSTRUCTURE_HOTEL_CELL - 12
          const eOz = exSite.hz * SUBSTRUCTURE_HOTEL_CELL - 12
          if (
            bMaxX + 4 >= eOx && bMinX - 4 <= eOx + SUBSTRUCTURE_HOTEL_CELL - 1 &&
            bMaxZ + 4 >= eOz && bMinZ - 4 <= eOz + SUBSTRUCTURE_HOTEL_CELL - 1
          ) {
            return true
          }
        }
      }

      const hx = Math.round(cx / SUBSTRUCTURE_HOTEL_CELL)
      const hz = Math.round(cz / SUBSTRUCTURE_HOTEL_CELL)

      // Keep Arcades clear
      const ARCADE_PAD = 144
      const arcMinX = Math.floor((bMinX - ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMaxX = Math.floor((bMaxX + ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMinZ = Math.floor((bMinZ - ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMaxZ = Math.floor((bMaxZ + ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      for (let arcZ = arcMinZ; arcZ <= arcMaxZ; arcZ++) {
        for (let arcX = arcMinX; arcX <= arcMaxX; arcX++) {
          const arc = this.getSubstructureArcadeSiteForSector(arcX, arcZ)
          if (!arc) continue
          if (
            bMaxX + 4 >= arc.boundsMinX && bMinX - 4 <= arc.boundsMaxX &&
            bMaxZ + 4 >= arc.boundsMinZ && bMinZ - 4 <= arc.boundsMaxZ &&
            arc.hasCellWithPad(hx, hz, 1)
          ) {
            return true
          }
        }
      }

      // Keep Offices clear
      const OFFICE_PAD = 144
      const offMinX = Math.floor((bMinX - OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMaxX = Math.floor((bMaxX + OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMinZ = Math.floor((bMinZ - OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMaxZ = Math.floor((bMaxZ + OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      for (let offZ = offMinZ; offZ <= offMaxZ; offZ++) {
        for (let offX = offMinX; offX <= offMaxX; offX++) {
          const off = this.getSubstructureOfficeSiteForSector(offX, offZ)
          if (!off) continue
          if (
            bMaxX + 4 >= off.boundsMinX && bMinX - 4 <= off.boundsMaxX &&
            bMaxZ + 4 >= off.boundsMinZ && bMinZ - 4 <= off.boundsMaxZ &&
            off.hasCellWithPad(hx, hz, 1)
          ) {
            return true
          }
        }
      }

      return false
    }

    const baseHx = agx * cellsPerSector
    const baseHz = agz * cellsPerSector
    const candOffsets = [
      [2, 2], [6, 2], [2, 6], [6, 6], [4, 4], [8, 4], [4, 8], [8, 8],
      [0, 4], [4, 0], [0, 8], [8, 0],
    ]
    const rot = Math.floor(this.hash2D(agx, agz, 9757) * candOffsets.length)
    let hx = null
    let hz = null
    for (let i = 0; i < candOffsets.length; i++) {
      const [ox, oz] = candOffsets[(rot + i) % candOffsets.length]
      const chx = baseHx + ((ox + 1) & ~1)
      const chz = baseHz + ((oz + 1) & ~1)
      const cx = chx * SUBSTRUCTURE_HOTEL_CELL
      const cz = chz * SUBSTRUCTURE_HOTEL_CELL
      if (!overlapsClearance(cx, cz)) {
        hx = chx
        hz = chz
        break
      }
    }

    if (hx === null || hz === null) {
      this._substructureArmoryCache.set(key, null)
      return null
    }

    const cx = hx * SUBSTRUCTURE_HOTEL_CELL
    const cz = hz * SUBSTRUCTURE_HOTEL_CELL
    const site = {
      agx,
      agz,
      hx,
      hz,
      cx,
      cz,
      boundsMinX: cx - halfSpan,
      boundsMaxX: cx + halfSpan,
      boundsMinZ: cz - halfSpan,
      boundsMaxZ: cz + halfSpan,
    }
    this._substructureArmoryCache.set(key, site)
    return site
  }

  getSubstructureArmorySiteAt(wx, wz) {
    return this._findSubstructureBoundsSiteAt(wx, wz, SUBSTRUCTURE_ARMORY_CELL, this.getSubstructureArmorySiteForSector)
  }

  stampSubstructureArmoryInChunk(chunk, site, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const {
      stoneId, concreteId, bricksId, powerCeilId, pipeId, flashingLightId, redFlashingLightId, rLight,
      hazardStripeId, crackedConcreteId, rustedMetalId, hangingWiresId,
      hotelWallId, hotelTrimId, hotelCarpetId,
    } = ids

    const minWx = Math.max(startX, site.boundsMinX)
    const maxWx = Math.min(endX, site.boundsMaxX)
    const minWz = Math.max(startZ, site.boundsMinZ)
    const maxWz = Math.min(endZ, site.boundsMaxZ)
    if (minWx > maxWx || minWz > maxWz) return

    const floorY = this.floorY
    const dy = this.floorOffset
    const topY = this.roofTopY
    const ceilY = 10 + dy

    for (let wz = minWz; wz <= maxWz; wz++) {
      const lz = wz - startZ
      const dz = wz - site.cz
      const absZ = Math.abs(dz)
      for (let wx = minWx; wx <= maxWx; wx++) {
        const lx = wx - startX
        const dx = wx - site.cx
        const absX = Math.abs(dx)

        for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
        for (let y = floorY + 1; y <= topY; y++) {
          chunk.setLocal(lx, y, lz, 0)
          chunk.setMetaLocal(lx, y, lz, 0)
        }

        const isOuterWall = absX === 10 || absZ === 10
        const isPortalNS = absZ === 10 && absX <= 2
        const isPortalEW = absX === 10 && absZ <= 2
        const isPortal = isPortalNS || isPortalEW

        if (isOuterWall && !isPortal) {
          chunk.setLocal(lx, floorY, lz, hotelTrimId || concreteId)
          const isCornerCol = (absX === 10 && absZ === 10) || (absX === 10 && absZ === 3) || (absZ === 10 && absX === 3)
          const blend = this.hash2D(wx, wz, 9767)
          for (let y = floorY + 1; y <= topY; y++) {
            let mat = concreteId
            if (isCornerCol) {
              mat = y <= floorY + 2 ? (hazardStripeId || hotelTrimId) : (hotelTrimId || rustedMetalId || concreteId)
            } else if (y === floorY + 1) {
              mat = blend < 0.58 ? (hazardStripeId || hotelTrimId) : (hotelTrimId || bricksId)
            } else if (y >= ceilY - 1) {
              mat = blend < 0.65 ? (hotelWallId || concreteId) : (crackedConcreteId || concreteId)
            } else if (y === floorY + 5) {
              mat = blend < 0.55 ? (bricksId || hotelWallId) : (hotelWallId || concreteId)
            } else {
              mat = blend < 0.44 ? (hotelWallId || concreteId) : blend < 0.76 ? (crackedConcreteId || concreteId) : (rustedMetalId || concreteId)
            }
            chunk.setLocal(lx, y, lz, mat)
          }
          continue
        }

        if (isPortal) {
          // Hazard threshold merging directly into Hotel corridor runners + reinforced header
          chunk.setLocal(lx, floorY, lz, absX <= 1 || absZ <= 1 ? (hazardStripeId || hotelCarpetId) : (hotelTrimId || concreteId))
          chunk.setLocal(lx, 8 + dy, lz, hazardStripeId || rustedMetalId || hotelTrimId)
          chunk.setLocal(lx, 9 + dy, lz, hotelTrimId || concreteId)
          for (let y = 10 + dy; y <= topY; y++) {
            chunk.setLocal(lx, y, lz, hotelWallId || concreteId)
          }
          continue
        }

        // Industrial armory floor blending Hotel edge trim with concrete, rusted plates & hazard safety lanes
        let floorBlock = concreteId
        if (absX === 9 || absZ === 9) {
          const edgeMix = this.hash2D(wx, wz, 9769)
          floorBlock = edgeMix < 0.35 ? (hotelTrimId || concreteId) : (crackedConcreteId || concreteId)
        } else if ((absX === 4 && absZ <= 4) || (absZ === 4 && absX <= 4)) {
          floorBlock = hazardStripeId || concreteId
        } else if (absX >= 4 && absZ >= 7) {
          floorBlock = rustedMetalId || concreteId
        } else if (this.hash2D(wx, wz, 9773) < 0.42) {
          floorBlock = crackedConcreteId || concreteId
        }
        chunk.setLocal(lx, floorY, lz, floorBlock)

        // Ceiling with power-station lights, metal girders & upper Hotel containment shell
        const isLight =
          ((absX === 4 || absX === 0) && (absZ === 4 || absZ === 0)) && !(absX === 4 && absZ === 0) && !(absZ === 4 && absX === 0) ||
          (absX === 0 && absZ === 0) ||
          (absX === 5 && absZ === 5)
        const isGirder = absX === 7 || absZ === 7
        chunk.setLocal(lx, ceilY, lz, isLight ? (redFlashingLightId || rLight || flashingLightId || powerCeilId) : isGirder ? (rustedMetalId || powerCeilId) : powerCeilId)
        for (let y = ceilY + 1; y <= topY; y++) {
          chunk.setLocal(lx, y, lz, hotelWallId || concreteId)
        }

        // Corner support columns clear of structure bays and walkways
        if (absX === 6 && absZ === 5) {
          for (let y = floorY + 1; y < ceilY; y++) {
            chunk.setLocal(lx, y, lz, y === floorY + 1 ? (hazardStripeId || rustedMetalId) : (rustedMetalId || hotelTrimId))
          }
          continue
        }

        // Overhead pipes & sparse hanging wires
        if (absZ === 6 && absX >= 2 && absX <= 8 && pipeId) {
          chunk.setLocal(lx, ceilY - 1, lz, pipeId)
          chunk.setMetaLocal(lx, ceilY - 1, lz, 1)
        } else if (absX === 6 && absZ >= 2 && absZ <= 8 && pipeId && absZ !== 5) {
          chunk.setLocal(lx, ceilY - 1, lz, pipeId)
          chunk.setMetaLocal(lx, ceilY - 1, lz, 2)
        } else if (!isLight && hangingWiresId && absX >= 2 && absX <= 8 && absZ >= 2 && absZ <= 8) {
          if (this.hash2D(wx, wz, 9777) < 0.12) {
            chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
          }
        }
      }
    }

    // Stamp furnished Armory structures cleanly into the 4 quadrant bays & seed ammo boxes / supply chests
    const propY = floorY + 1
    const weaponRack = Registry.getStructure('armory_weapon_rack')
    const ammoDepot = Registry.getStructure('armory_ammo_depot')
    const supplyBench = Registry.getStructure('armory_supply_bench')
    const securityPost = Registry.getStructure('armory_security_post')
    this._stampAndSeedArmoryStructure(chunk, weaponRack, site.cx - 8, propY, site.cz - 9, 0, 21 + (site.agx || 0) * 7)
    this._stampAndSeedArmoryStructure(chunk, ammoDepot, site.cx + 5, propY, site.cz - 9, 0, 0)
    this._stampAndSeedArmoryStructure(chunk, supplyBench, site.cx - 8, propY, site.cz + 8, 2, 1)
    this._stampAndSeedArmoryStructure(chunk, securityPost, site.cx + 4, propY, site.cz + 8, 2, 2)

    // Guaranteed Armory field note (paper_note 22: CAGE COUNT) on the central floor
    const paperNoteId = Registry.getBlockNum('paper_note') || 0
    if (paperNoteId > 0 && site.cx >= startX && site.cx <= endX && site.cz >= startZ && site.cz <= endZ) {
      const lx = site.cx - startX
      const lz = site.cz - startZ
      if (chunk.getLocal(lx, propY, lz) === 0) {
        chunk.setLocal(lx, propY, lz, paperNoteId)
        chunk.setMetaLocal(lx, propY, lz, 0 | ((22 & 63) << 2))
      }
    }
  }

  // SUBSTRUCTURE POWER ROOM BIOME / STRUCTURE
  getSubstructurePowerRoomSiteForSector(pgx, pgz) {
    const key = chunkKeyInt(pgx, pgz)
    if (this._substructurePowerRoomCache.has(key)) return this._substructurePowerRoomCache.get(key)

    const isOriginSector = pgx === 0 && pgz === 0
    if (!isOriginSector && this.hash2D(pgx, pgz, 9831) >= 0.78) {
      this._substructurePowerRoomCache.set(key, null)
      return null
    }

    const cellsPerSector = Math.max(4, Math.round(SUBSTRUCTURE_POWER_ROOM_CELL / SUBSTRUCTURE_HOTEL_CELL))
    const halfSpan = 10 // 21x21 substation aligned on an even Hotel corridor intersection

    const overlapsClearance = (cx, cz) => {
      const bMinX = cx - halfSpan
      const bMaxX = cx + halfSpan
      const bMinZ = cz - halfSpan
      const bMaxZ = cz + halfSpan

      // Keep Hotel Reception Lobby & Entry Elevator clear
      if (bMaxX >= -18 && bMinX <= 17 && bMaxZ >= -24 && bMinZ <= 17) return true

      // Keep Exit Elevators clear
      const egxMin = Math.floor((bMinX - 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egxMax = Math.floor((bMaxX + 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egzMin = Math.floor((bMinZ - 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      const egzMax = Math.floor((bMaxZ + 14 + 12) / SUBSTRUCTURE_EXIT_CELL)
      for (let egz = egzMin; egz <= egzMax; egz++) {
        for (let egx = egxMin; egx <= egxMax; egx++) {
          const exSite = this.getSubstructureExitElevatorForCell(egx, egz)
          if (!exSite) continue
          const eOx = exSite.hx * SUBSTRUCTURE_HOTEL_CELL - 12
          const eOz = exSite.hz * SUBSTRUCTURE_HOTEL_CELL - 12
          if (
            bMaxX + 4 >= eOx && bMinX - 4 <= eOx + SUBSTRUCTURE_HOTEL_CELL - 1 &&
            bMaxZ + 4 >= eOz && bMinZ - 4 <= eOz + SUBSTRUCTURE_HOTEL_CELL - 1
          ) {
            return true
          }
        }
      }

      const hx = Math.round(cx / SUBSTRUCTURE_HOTEL_CELL)
      const hz = Math.round(cz / SUBSTRUCTURE_HOTEL_CELL)

      // Keep Arcades clear
      const ARCADE_PAD = 144
      const arcMinX = Math.floor((bMinX - ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMaxX = Math.floor((bMaxX + ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMinZ = Math.floor((bMinZ - ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      const arcMaxZ = Math.floor((bMaxZ + ARCADE_PAD + 12) / SUBSTRUCTURE_ARCADE_CELL)
      for (let arcZ = arcMinZ; arcZ <= arcMaxZ; arcZ++) {
        for (let arcX = arcMinX; arcX <= arcMaxX; arcX++) {
          const arc = this.getSubstructureArcadeSiteForSector(arcX, arcZ)
          if (!arc) continue
          if (
            bMaxX + 4 >= arc.boundsMinX && bMinX - 4 <= arc.boundsMaxX &&
            bMaxZ + 4 >= arc.boundsMinZ && bMinZ - 4 <= arc.boundsMaxZ &&
            arc.hasCellWithPad(hx, hz, 1)
          ) {
            return true
          }
        }
      }

      // Keep Offices clear
      const OFFICE_PAD = 144
      const offMinX = Math.floor((bMinX - OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMaxX = Math.floor((bMaxX + OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMinZ = Math.floor((bMinZ - OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      const offMaxZ = Math.floor((bMaxZ + OFFICE_PAD + 12 + 288) / SUBSTRUCTURE_OFFICE_CELL)
      for (let offZ = offMinZ; offZ <= offMaxZ; offZ++) {
        for (let offX = offMinX; offX <= offMaxX; offX++) {
          const off = this.getSubstructureOfficeSiteForSector(offX, offZ)
          if (!off) continue
          if (
            bMaxX + 4 >= off.boundsMinX && bMinX - 4 <= off.boundsMaxX &&
            bMaxZ + 4 >= off.boundsMinZ && bMinZ - 4 <= off.boundsMaxZ &&
            off.hasCellWithPad(hx, hz, 1)
          ) {
            return true
          }
        }
      }

      // Keep Armories clear
      const armMinX = Math.floor((bMinX - 16 + 12) / SUBSTRUCTURE_ARMORY_CELL)
      const armMaxX = Math.floor((bMaxX + 16 + 12) / SUBSTRUCTURE_ARMORY_CELL)
      const armMinZ = Math.floor((bMinZ - 16 + 12) / SUBSTRUCTURE_ARMORY_CELL)
      const armMaxZ = Math.floor((bMaxZ + 16 + 12) / SUBSTRUCTURE_ARMORY_CELL)
      for (let armZ = armMinZ; armZ <= armMaxZ; armZ++) {
        for (let armX = armMinX; armX <= armMaxX; armX++) {
          const arm = this.getSubstructureArmorySiteForSector(armX, armZ)
          if (!arm) continue
          if (
            bMaxX + 4 >= arm.boundsMinX && bMinX - 4 <= arm.boundsMaxX &&
            bMaxZ + 4 >= arm.boundsMinZ && bMinZ - 4 <= arm.boundsMaxZ
          ) {
            return true
          }
        }
      }

      return false
    }

    let hx = null
    let hz = null
    if (isOriginSector) {
      // Guaranteed Power Room close to the Reception Lobby in Substructure origin sector
      const originCands = [
        [0, 2], [2, 2], [-2, 2], [2, 0], [0, -2], [-2, -2], [0, 4], [2, 4], [-2, 4], [4, 2],
      ]
      for (let i = 0; i < originCands.length; i++) {
        const [chx, chz] = originCands[i]
        const cx = chx * SUBSTRUCTURE_HOTEL_CELL
        const cz = chz * SUBSTRUCTURE_HOTEL_CELL
        if (!overlapsClearance(cx, cz)) {
          hx = chx
          hz = chz
          break
        }
      }
      if (hx === null) {
        hx = 0
        hz = 4
      }
    } else {
      const baseHx = pgx * cellsPerSector
      const baseHz = pgz * cellsPerSector
      const candOffsets = [
        [6, 6], [10, 2], [2, 10], [10, 10],
        [4, 12], [12, 4], [8, 2], [2, 8],
        [6, 14], [14, 6], [14, 14], [4, 4],
        [8, 12], [12, 8], [0, 6], [6, 0],
      ]
      const rot = Math.floor(this.hash2D(pgx, pgz, 9839) * candOffsets.length)
      for (let i = 0; i < candOffsets.length; i++) {
        const [ox, oz] = candOffsets[(rot + i) % candOffsets.length]
        const chx = baseHx + ((ox + 1) & ~1)
        const chz = baseHz + ((oz + 1) & ~1)
        const cx = chx * SUBSTRUCTURE_HOTEL_CELL
        const cz = chz * SUBSTRUCTURE_HOTEL_CELL
        if (!overlapsClearance(cx, cz)) {
          hx = chx
          hz = chz
          break
        }
      }
    }

    if (hx === null || hz === null) {
      this._substructurePowerRoomCache.set(key, null)
      return null
    }

    const cx = hx * SUBSTRUCTURE_HOTEL_CELL
    const cz = hz * SUBSTRUCTURE_HOTEL_CELL
    const site = {
      pgx,
      pgz,
      hx,
      hz,
      cx,
      cz,
      boundsMinX: cx - halfSpan,
      boundsMaxX: cx + halfSpan,
      boundsMinZ: cz - halfSpan,
      boundsMaxZ: cz + halfSpan,
      calibratorX: cx,
      calibratorY: this.floorY + 1,
      calibratorZ: cz - 4,
    }
    this._substructurePowerRoomCache.set(key, site)
    return site
  }

  getSubstructurePowerRoomSiteAt(wx, wz) {
    return this._findSubstructureBoundsSiteAt(wx, wz, SUBSTRUCTURE_POWER_ROOM_CELL, this.getSubstructurePowerRoomSiteForSector)
  }

  stampSubstructurePowerRoomInChunk(chunk, site, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const {
      stoneId, concreteId, bricksId, powerCeilId, pipeId, yLight, rLight, waterId,
      hazardStripeId, crackedConcreteId, rustedMetalId, hangingWiresId, serverRackId,
      workstationId, deskId, computerId, chairId, hotelWallId, hotelTrimId,
    } = ids

    const minWx = Math.max(startX, site.boundsMinX)
    const maxWx = Math.min(endX, site.boundsMaxX)
    const minWz = Math.max(startZ, site.boundsMinZ)
    const maxWz = Math.min(endZ, site.boundsMaxZ)
    if (minWx > maxWx || minWz > maxWz) return

    const floorY = this.floorY
    const dy = this.floorOffset
    const topY = this.roofTopY
    const ceilY = 11 + dy
    const px = site.calibratorX
    const pz = site.calibratorZ

    for (let wz = minWz; wz <= maxWz; wz++) {
      const lz = wz - startZ
      const dz = wz - site.cz
      const absZ = Math.abs(dz)
      for (let wx = minWx; wx <= maxWx; wx++) {
        const lx = wx - startX
        const dx = wx - site.cx
        const absX = Math.abs(dx)

        for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
        for (let y = floorY + 1; y <= topY; y++) {
          chunk.setLocal(lx, y, lz, 0)
          chunk.setMetaLocal(lx, y, lz, 0)
        }

        const isOuterWall = absX === 10 || absZ === 10
        const isPortalNS = absZ === 10 && absX <= 2
        const isPortalEW = absX === 10 && absZ <= 2
        const isPortal = isPortalNS || isPortalEW
        const onDoorAisle = absX <= 2 || absZ <= 2

        if (isOuterWall && !isPortal) {
          const isDoorJamb = (absX === 10 && absZ === 3) || (absZ === 10 && absX === 3)
          chunk.setLocal(lx, floorY, lz, crackedConcreteId || concreteId)
          for (let y = floorY + 1; y <= topY; y++) {
            let wallBlock = concreteId
            if (isDoorJamb && y <= floorY + 4) {
              wallBlock = ((y - floorY) & 1) === 1 ? (hazardStripeId || hotelTrimId || bricksId) : (rustedMetalId || concreteId)
            } else if (y === floorY + 1) {
              const brk = this.hash2D(wx, wz, 9841)
              wallBlock = brk < 0.78 ? (hazardStripeId || bricksId) : (crackedConcreteId || concreteId)
            } else if (y === floorY + 5 || y === floorY + 6) {
              const bandRoll = this.hash2D(wx + y * 3, wz - y * 5, 9843)
              wallBlock = bandRoll < 0.36 ? (rustedMetalId || bricksId) : bandRoll < 0.72 ? bricksId : (crackedConcreteId || concreteId)
            } else {
              const wallRoll = this.hash2D(wx + y * 7, wz + y * 11, 9845)
              wallBlock = wallRoll < 0.44 ? (crackedConcreteId || concreteId) : wallRoll < 0.64 ? (hotelWallId || bricksId) : concreteId
            }
            chunk.setLocal(lx, y, lz, wallBlock)
          }
          continue
        }

        if (isPortal) {
          chunk.setLocal(lx, floorY, lz, hazardStripeId || hotelTrimId || concreteId)
          chunk.setLocal(lx, 9 + dy, lz, hazardStripeId || rustedMetalId || hotelTrimId)
          for (let y = 10 + dy; y <= topY; y++) {
            chunk.setLocal(lx, y, lz, y === 10 + dy ? (rustedMetalId || concreteId) : (hotelWallId || concreteId))
          }
          continue
        }

        const calDx = Math.abs(wx - px)
        const calDz = Math.abs(wz - pz)
        const isLeakPuddle =
          !onDoorAisle &&
          (((dx === -6 || dx === -5) && (dz === 4 || dz === 5)) ||
           ((dx === 5 || dx === 6) && (dz === -5 || dz === -4)))

        let floorBlock = concreteId
        if (isLeakPuddle && waterId) {
          floorBlock = waterId
        } else if (calDx <= 1 && calDz <= 1) {
          floorBlock = rustedMetalId || concreteId
        } else if (Math.max(calDx, calDz) === 2) {
          const chip = this.hash2D(wx, wz, 9847)
          floorBlock = chip < 0.84 ? (hazardStripeId || concreteId) : (crackedConcreteId || concreteId)
        } else {
          const flRoll = this.hash2D(wx, wz, 9849)
          if (flRoll < 0.50) floorBlock = crackedConcreteId || concreteId
          else if (flRoll < 0.60) floorBlock = rustedMetalId || concreteId
        }
        chunk.setLocal(lx, floorY, lz, floorBlock)

        // Dilapidated ceiling with exposed girder beams, emergency red strobes, and failing white fixtures
        const isEmergencyRed = absX === 7 && absZ === 7
        const isMainFixture =
          (absX === 3 && absZ === 3) ||
          (wx === px && wz === pz - 1)
        const hasLight = isEmergencyRed || isMainFixture
        const ceilDecay = this.hash2D(wx, wz, 9851)
        let ceilBlock = powerCeilId
        if (isEmergencyRed && rLight) ceilBlock = rLight
        else if (isMainFixture) ceilBlock = yLight
        else if (absX === 4 || absZ === 4) ceilBlock = rustedMetalId || powerCeilId
        else if (ceilDecay < 0.16) ceilBlock = bricksId
        else if (ceilDecay < 0.28) ceilBlock = crackedConcreteId || concreteId

        chunk.setLocal(lx, ceilY, lz, ceilBlock)
        chunk.setLocal(lx, topY, lz, hotelWallId || concreteId)

        // Overhead conduit pipe loop + drip risers above coolant puddles
        let hasOverheadPipe = false
        const pipeRow = absZ === 6 || absX === 6
        if (pipeRow && absX <= 9 && absZ <= 9 && pipeId) {
          const py = ceilY - 2
          chunk.setLocal(lx, py, lz, pipeId)
          chunk.setMetaLocal(lx, py, lz, absZ === 6 ? 1 : 2)
          hasOverheadPipe = true
          if ((dx === -6 && dz === 5) || (dx === 6 && dz === -5)) {
            chunk.setLocal(lx, ceilY - 1, lz, pipeId)
            chunk.setMetaLocal(lx, ceilY - 1, lz, 0)
            chunk.setLocal(lx, ceilY - 3, lz, pipeId)
            chunk.setMetaLocal(lx, ceilY - 3, lz, 0)
          }
        }

        let placedFloorFeature = isLeakPuddle
        const nearCalibrator = calDx <= 2 && calDz <= 2
        const inCalibratorStamp = wx >= px - 1 && wx <= px + 1 && (wz === pz || wz === pz + 1)
        const inTransformerCore = (absX === 7 || absX === 8) && (absZ >= 6 && absZ <= 8)

        if (inCalibratorStamp) {
          // Stamped via editable 'power_calibrator_bay' structure below
          placedFloorFeature = true
        } else if (absX === 9 && absZ === 9) {
          // Heavy corner conduit risers anchored in hazard-striped bases
          chunk.setLocal(lx, floorY + 1, lz, hazardStripeId || rustedMetalId || concreteId)
          for (let y = floorY + 2; y <= ceilY - 2; y++) {
            chunk.setLocal(lx, y, lz, pipeId)
            chunk.setMetaLocal(lx, y, lz, 0)
          }
          placedFloorFeature = true
        } else if (!onDoorAisle && !nearCalibrator && !isLeakPuddle) {
          if (inTransformerCore) {
            // Stamped via editable 'power_transformer' structure below
            placedFloorFeature = true
          } else if ((dx === -4 && dz === -7) || (dx === 4 && dz === 7)) {
            chunk.setLocal(lx, floorY + 1, lz, workstationId)
            chunk.setMetaLocal(lx, floorY + 1, lz, dz < 0 ? 0 : 2)
            placedFloorFeature = true
          } else if (dx === -4 && dz === 5) {
            chunk.setLocal(lx, floorY + 1, lz, deskId)
            chunk.setMetaLocal(lx, floorY + 1, lz, 1)
            chunk.setLocal(lx, floorY + 2, lz, computerId)
            chunk.setMetaLocal(lx, floorY + 2, lz, 1)
            placedFloorFeature = true
          } else if (dx === -3 && dz === 5) {
            chunk.setLocal(lx, floorY + 1, lz, chairId)
            chunk.setMetaLocal(lx, floorY + 1, lz, 3)
            placedFloorFeature = true
          } else if (dx === 5 && (dz === 3 || dz === 4)) {
            const stackH = dz === 3 ? 3 : 2
            for (let h = 0; h < stackH; h++) {
              chunk.setLocal(lx, floorY + 1 + h, lz, serverRackId)
              chunk.setMetaLocal(lx, floorY + 1 + h, lz, 1)
            }
            placedFloorFeature = true
          } else if ((absX === 9 && absZ === 3) || (absX === 3 && absZ === 9)) {
            const rubRoll = this.hash2D(wx, wz, 9857)
            if (rubRoll < 0.72) {
              chunk.setLocal(lx, floorY + 1, lz, rubRoll < 0.35 ? (crackedConcreteId || concreteId) : rubRoll < 0.55 ? (rustedMetalId || concreteId) : (hazardStripeId || bricksId))
              if (rubRoll < 0.24) {
                chunk.setLocal(lx, floorY + 2, lz, crackedConcreteId || concreteId)
              }
              placedFloorFeature = true
            }
          } else if (absX === 9 && absZ === 5) {
            for (let py = floorY + 1; py <= ceilY - 2; py++) {
              chunk.setLocal(lx, py, lz, py === floorY + 1 ? (rustedMetalId || pipeId) : pipeId)
              if (py > floorY + 1) chunk.setMetaLocal(lx, py, lz, 0)
            }
            placedFloorFeature = true
          }
        }

        if (!hasLight && !hasOverheadPipe && absX <= 9 && absZ <= 9 && hangingWiresId) {
          const wireZone = !nearCalibrator && !placedFloorFeature
          if (wireZone && this.hash2D(wx, wz, 9859) < 0.38) {
            chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
            if (!onDoorAisle && this.hash2D(wx, wz, 9861) < 0.42) {
              chunk.setLocal(lx, ceilY - 2, lz, hangingWiresId)
            }
          }
        }
      }
    }

    const propY = floorY + 1
    const calStruct = Registry.getStructure('power_calibrator_bay')
    const txStruct = Registry.getStructure('power_transformer')
    if (calStruct) {
      this.stampStructureInChunk(chunk, calStruct, site.calibratorX - 1, propY, site.calibratorZ, 0)
    }
    if (txStruct) {
      this.stampStructureInChunk(chunk, txStruct, site.cx - 8, propY, site.cz - 8, 0)
      this.stampStructureInChunk(chunk, txStruct, site.cx + 7, propY, site.cz - 8, 0, true, false)
      this.stampStructureInChunk(chunk, txStruct, site.cx - 8, propY, site.cz + 6, 0, false, true)
      this.stampStructureInChunk(chunk, txStruct, site.cx + 7, propY, site.cz + 6, 2)
    }
  }

  // 1990s REAL-WORLD TOWN PROLOGUE DIMENSION
  getPrologueLayout() {
    const baseGroundY = 20
    const groundY = this.dimension === 'prologue' && Number.isFinite(this.prologueGroundY)
      ? this.prologueGroundY
      : baseGroundY
    if (
      this._prologueLayout &&
      this._prologueLayoutReloadVer === Registry.reloadVersion &&
      this._prologueLayoutGroundY === groundY
    ) {
      return this._prologueLayout
    }
    const yOffset = groundY - baseGroundY
    const subLabY = 5 + yOffset
    const townStruct = Registry.getStructure('prologue_town')
    const defaultOrigin = [-52, 4, -70]
    const rawOrigin = (Array.isArray(townStruct?.origin) && townStruct.origin.length === 3)
      ? townStruct.origin
      : defaultOrigin
    const origin = [rawOrigin[0], rawOrigin[1] + yOffset, rawOrigin[2]]
    const townW = townStruct?.size?.[0] || 104
    const townD = townStruct?.size?.[2] || 128

    const mapStructLocal = (ax, ay, az, W, D, rot, lx, ly, lz) => {
      const r = rot & 3
      let rx = lx
      let rz = lz
      if (r === 1) {
        rx = D - 1 - lz
        rz = lx
      } else if (r === 2) {
        rx = W - 1 - lx
        rz = D - 1 - lz
      } else if (r === 3) {
        rx = lz
        rz = W - 1 - lx
      }
      return { x: ax + rx, y: ay + ly, z: az + rz }
    }

    // Defaults (used when prologue_town.json is absent or missing a specific anchor block)
    let phonePos = mapStructLocal(-20, groundY, 31, 13, 12, 3, 6, 2, 2)
    let playerChest = mapStructLocal(-20, groundY, 31, 13, 12, 3, 9, 1, 2)
    let shopChest = mapStructLocal(8, groundY, 31, 13, 11, 1, 2, 1, 2)
    let labChest = mapStructLocal(-7, groundY, -34, 15, 13, 0, 11, 1, 7)
    let lobbyElevatorDoor = mapStructLocal(-7, groundY, -34, 15, 13, 0, 7, 1, 4)
    let lobbyElevatorBtn = mapStructLocal(-7, groundY, -34, 15, 13, 0, 5, 2, 5)
    let subElevatorDoor = mapStructLocal(-8, subLabY, -62, 17, 34, 0, 8, 1, 29)
    let portalDoor = mapStructLocal(-8, subLabY, -62, 17, 34, 0, 8, 1, 2)
    let spawnPos = { x: -15.5, y: groundY + 1.0, z: 39.5, yaw: -115 }
    let subLabArrivalPos = { x: 0.5, y: subLabY + 1.0, z: -31.5, yaw: -90 }
    let lobbyEntranceWaypoint = { x: 0.5, y: groundY + 2.4, z: -22.5 }

    const buildings = [
      { id: 'prologue_player_house', ax: -20, ay: groundY, az: 31, w: 13, d: 12, rot: 3 },
      { id: 'prologue_corner_shop', ax: 8, ay: groundY, az: 31, w: 13, d: 11, rot: 1 },
      { id: 'suburb_house_ranch', ax: -48, ay: groundY, az: 3, w: 16, d: 16, rot: 0 },
      { id: 'suburb_house_ranch', ax: -48, ay: groundY, az: 31, w: 16, d: 16, rot: 2 },
      { id: 'suburb_house_modern', ax: -50, ay: groundY - 1, az: -38, w: 20, d: 17, rot: 0 },
      { id: 'suburb_house_colonial', ax: 32, ay: groundY, az: -38, w: 14, d: 17, rot: 0 },
      { id: 'suburb_gas_station', ax: 29, ay: groundY, az: -6, w: 22, d: 22, rot: 0 },
      { id: 'prologue_lab_lobby', ax: -7, ay: groundY, az: -34, w: 15, d: 13, rot: 0 },
      { id: 'prologue_sub_lab', ax: -8, ay: subLabY, az: -62, w: 17, d: 34, rot: 0 },
    ]

    let subLabBounds = { minX: -9, maxX: 9, minY: 4 + yOffset, maxY: 14 + yOffset, minZ: -63, maxZ: -28 }
    // Per-(wx,wz) interior cavity bounds auto-derived from underground structure blocks
    // so editing prologue_town.json in Reality Forge (even if air blocks are stripped) never refills the sub-lab with stone.
    const subLabCarveCols = new Map()

    if (townStruct?.blocks && townStruct?.palette) {
      const phones = []
      const beds = []
      const runDoors = []
      const elevatorDoors = []
      const elevatorButtons = []
      const chests = []
      const blockAt = new Map()
      const [ox, oy, oz] = origin
      let sMinX = Infinity, sMaxX = -Infinity, sMinY = Infinity, sMaxY = -Infinity, sMinZ = Infinity, sMaxZ = -Infinity

      for (let i = 0; i < townStruct.blocks.length; i++) {
        const entry = townStruct.blocks[i]
        const pal = townStruct.palette[entry.key]
        if (!pal) continue
        const bid = pal.block ?? pal.id
        const meta = Number(pal.facing ?? pal.meta ?? 0) & 255
        const wx = ox + entry.pos[0]
        const wy = oy + entry.pos[1]
        const wz = oz + entry.pos[2]
        if (wy < groundY - 2 && bid) {
          if (wx < sMinX) sMinX = wx
          if (wx > sMaxX) sMaxX = wx
          if (wy < sMinY) sMinY = wy
          if (wy > sMaxY) sMaxY = wy
          if (wz < sMinZ) sMinZ = wz
          if (wz > sMaxZ) sMaxZ = wz
          if (bid !== 'air') {
            const colKey = chunkKeyInt(wx, wz)
            let range = subLabCarveCols.get(colKey)
            if (!range) {
              range = [wy, wy]
              subLabCarveCols.set(colKey, range)
            } else {
              if (wy < range[0]) range[0] = wy
              if (wy > range[1]) range[1] = wy
            }
          }
        }
        if (bid && bid !== 'air') {
          blockAt.set(lightFieldKeyInt(wx, wy, wz), bid)
        }
        if (bid === 'home_phone') {
          phones.push({ x: wx, y: wy, z: wz, meta })
        } else if (bid === 'bed') {
          beds.push({ x: wx, y: wy, z: wz, meta })
        } else if (bid === 'run_door' && (meta & 8) === 0) {
          runDoors.push({ x: wx, y: wy, z: wz, meta })
        } else if (bid === 'elevator_door' && (meta & 8) === 0) {
          elevatorDoors.push({ x: wx, y: wy, z: wz, meta })
        } else if (bid === 'elevator_button') {
          elevatorButtons.push({ x: wx, y: wy, z: wz, meta })
        } else if (bid === 'chest') {
          chests.push({ x: wx, y: wy, z: wz })
        }
      }
      if (Number.isFinite(sMinX)) {
        subLabBounds = { minX: sMinX, maxX: sMaxX, minY: sMinY, maxY: sMaxY, minZ: sMinZ, maxZ: sMaxZ }
      }

      const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
      const isClearStand = (x, y, z) => {
        const floor = blockAt.get(lightFieldKeyInt(x, y - 1, z))
        const feet = blockAt.get(lightFieldKeyInt(x, y, z))
        const head = blockAt.get(lightFieldKeyInt(x, y + 1, z))
        return Boolean(floor) && !feet && !head
      }
      const pickClearSpotNear = (anchor, baseY, maxR = 4) => {
        for (let r = 1; r <= maxR; r++) {
          for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
              if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
              const tx = anchor.x + dx
              const tz = anchor.z + dz
              if (isClearStand(tx, baseY, tz)) {
                return { x: tx + 0.5, y: baseY, z: tz + 0.5 }
              }
            }
          }
        }
        return null
      }

      if (phones.length > 0) {
        phonePos = { x: phones[0].x, y: phones[0].y, z: phones[0].z }
      }
      if (runDoors.length > 0) {
        portalDoor = { x: runDoors[0].x, y: runDoors[0].y, z: runDoors[0].z }
      }
      const upperElevDoors = elevatorDoors.filter((e) => e.y >= groundY - 2)
      const lowerElevDoors = elevatorDoors.filter((e) => e.y < groundY - 2)
      if (upperElevDoors.length > 0) {
        lobbyElevatorDoor = { x: upperElevDoors[0].x, y: upperElevDoors[0].y, z: upperElevDoors[0].z }
        lobbyEntranceWaypoint = { x: lobbyElevatorDoor.x + 0.5, y: lobbyElevatorDoor.y + 1.4, z: lobbyElevatorDoor.z + 7.5 }
      }
      if (elevatorButtons.length > 0) {
        const upperBtns = elevatorButtons.filter((e) => e.y >= groundY - 2)
        if (upperBtns.length > 0) {
          lobbyElevatorBtn = { x: upperBtns[0].x, y: upperBtns[0].y, z: upperBtns[0].z }
        }
      }
      if (lowerElevDoors.length > 0) {
        const ld = lowerElevDoors[0]
        subElevatorDoor = { x: ld.x, y: ld.y, z: ld.z }
        const facing = ld.meta & 3
        // Offset backwards from door facing so arrival spawns inside the lower cab looking straight out through the door
        const backOff = facing === 0 ? [0, -1.5] : facing === 1 ? [1.5, 0] : facing === 2 ? [0, 1.5] : [-1.5, 0]
        // Match engine camera yaw convention (cos(yaw), sin(yaw)): +Z(0)=>90, -X(1)=>180, -Z(2)=>-90, +X(3)=>0
        const arrYaw = facing === 0 ? 90 : facing === 1 ? 180 : facing === 2 ? -90 : 0
        subLabArrivalPos = {
          x: ld.x + 0.5 + backOff[0],
          y: ld.y,
          z: ld.z + 0.5 + backOff[1],
          yaw: arrYaw,
        }
      }

      // Auto-sync wake-up spawn to a clear tile beside the bed closest to home_phone (or near home_phone directly if moved/removed)
      const footBeds = beds.filter((b) => (b.meta & 8) === 0)
      const candidateBeds = footBeds.length > 0 ? footBeds : beds
      let spawnFound = null
      if (candidateBeds.length > 0) {
        candidateBeds.sort((a, b) => dist3(a, phonePos) - dist3(b, phonePos))
        const nearestBed = candidateBeds[0]
        if (dist3(nearestBed, phonePos) <= 18) {
          spawnFound = pickClearSpotNear(nearestBed, nearestBed.y, 4)
        }
      }
      if (!spawnFound && phones.length > 0) {
        spawnFound = pickClearSpotNear(phonePos, Math.max(groundY + 1, phonePos.y - 1), 4)
      }
      if (spawnFound) {
        // Keep the classic bedroom facing if unchanged, otherwise aim generally toward the phone
        const dx = (phonePos.x + 0.5) - spawnFound.x
        const dz = (phonePos.z + 0.5) - spawnFound.z
        spawnPos = {
          x: spawnFound.x,
          y: spawnFound.y,
          z: spawnFound.z,
          yaw: (dx * dx + dz * dz > 0.04) ? (Math.atan2(-dx, dz) * (180 / Math.PI)) : -115,
        }
      }

      // Match the 3 starter-supply chests dynamically to the chests placed in prologue_town.json
      if (chests.length > 0) {
        const remaining = chests.slice()
        const takeClosest = (target) => {
          if (remaining.length === 0) return null
          let bestIdx = 0
          let bestD = Infinity
          for (let i = 0; i < remaining.length; i++) {
            const d = dist3(remaining[i], target)
            if (d < bestD) { bestD = d; bestIdx = i }
          }
          return remaining.splice(bestIdx, 1)[0]
        }
        const hc = takeClosest(phonePos)
        const lc = takeClosest(lobbyElevatorDoor)
        const sc = takeClosest(shopChest)
        if (hc) playerChest = hc
        if (lc) labChest = lc
        if (sc) shopChest = sc
      }
    }

    // Build an edit-proof BFS clearance distance map from every non-terrain town block (wy >= groundY)
    // so procedural perimeter trees and undergrowth blend empty outer grass without clipping buildings/props.
    let townClearDist = null
    if (townStruct?.blocks && townStruct?.palette && townW > 0 && townD > 0) {
      const distMap = new Int16Array(townW * townD)
      distMap.fill(1000)
      const queue = new Int32Array(townW * townD)
      let qHead = 0
      let qTail = 0
      const seedCol = (lx, lz) => {
        if (lx < 0 || lx >= townW || lz < 0 || lz >= townD) return
        const i = lx + lz * townW
        if (distMap[i] === 0) return
        distMap[i] = 0
        queue[qTail++] = i
      }
      for (const entry of townStruct.blocks) {
        const pal = townStruct.palette[entry.key]
        if (!pal) continue
        const bName = pal.block ?? pal.id
        if (!bName || bName === 'air' || bName === 'grass' || bName === 'dirt' || bName === 'stone') continue
        const wy = origin[1] + entry.pos[1]
        if (wy < groundY) continue
        seedCol(entry.pos[0], entry.pos[2])
      }
      // Keep a small clear pad around NPC home positions and spawn
      const npcHomes = [
        [-5.5, 36.5], [5.5, 36.5], [-5.5, -7.5],
        [12.5, 0.5], [-13.5, 13.5], [34.5, 0.5],
        [-13.5, 0.5], [-2.5, -25.5], [spawnPos.x, spawnPos.z],
      ]
      for (const [nx, nz] of npcHomes) {
        seedCol(Math.floor(nx) - origin[0], Math.floor(nz) - origin[2])
      }
      while (qHead < qTail) {
        const cur = queue[qHead++]
        const cx = cur % townW
        const cz = (cur / townW) | 0
        const nd = distMap[cur] + 1
        if (cx + 1 < townW) {
          const ni = cur + 1
          if (distMap[ni] > nd) { distMap[ni] = nd; queue[qTail++] = ni }
        }
        if (cx - 1 >= 0) {
          const ni = cur - 1
          if (distMap[ni] > nd) { distMap[ni] = nd; queue[qTail++] = ni }
        }
        if (cz + 1 < townD) {
          const ni = cur + townW
          if (distMap[ni] > nd) { distMap[ni] = nd; queue[qTail++] = ni }
        }
        if (cz - 1 >= 0) {
          const ni = cur - townW
          if (distMap[ni] > nd) { distMap[ni] = nd; queue[qTail++] = ni }
        }
      }
      townClearDist = distMap
    }

    this._prologueLayoutReloadVer = Registry.reloadVersion
    this._prologueLayoutGroundY = groundY
    this._prologueLayout = {
      groundY,
      subLabY,
      halfExtent: 108,
      hasTownStructure: Boolean(townStruct?.blocks && townStruct?.palette),
      townOrigin: origin,
      townW,
      townD,
      townClearDist,
      townBounds: {
        minX: origin[0],
        maxX: origin[0] + townW - 1,
        minZ: origin[2],
        maxZ: origin[2] + townD - 1,
      },
      buildings,
      spawnPos,
      phonePos,
      lobbyElevatorDoor,
      lobbyElevatorBtn,
      lobbyEntranceWaypoint,
      subElevatorDoor,
      subLabArrivalPos,
      portalDoor,
      portalWaypoint: { x: portalDoor.x + 0.5, y: portalDoor.y + 1.4, z: portalDoor.z + 0.5 },
      chests: [
        {
          key: 'prologue_house_chest',
          x: playerChest.x,
          y: playerChest.y,
          z: playerChest.z,
          items: [
            { id: 'flashlight', count: 1 },
            { id: 'battery', count: 1 },
            { id: 'snack_bar', count: 1 },
          ],
        },
        {
          key: 'prologue_shop_chest',
          x: shopChest.x,
          y: shopChest.y,
          z: shopChest.z,
          items: [
            { id: 'almond_water', count: 2 },
            { id: 'snack_bar', count: 1 },
          ],
        },
        {
          key: 'prologue_lab_chest',
          x: labChest.x,
          y: labChest.y,
          z: labChest.z,
          items: [
            { id: 'rusty_knife', count: 1 },
            { id: 'battery', count: 1 },
          ],
        },
      ],
      npcs: [
        { role: 'townsperson_a', variant: 0, x: -5.5, y: groundY + 1.0, z: 36.5, home: [-5.5, groundY + 1.0, 36.5] },
        { role: 'townsperson_b', variant: 2, x: 5.5, y: groundY + 1.0, z: 36.5, home: [5.5, groundY + 1.0, 36.5] },
        { role: 'townsperson_c', variant: 1, x: -5.5, y: groundY + 1.0, z: -7.5, home: [-5.5, groundY + 1.0, -7.5] },
        { role: 'diner_clerk', variant: 0, x: 12.5, y: groundY + 1.0, z: 0.5, home: [12.5, groundY + 1.0, 0.5] },
        { role: 'video_clerk', variant: 2, x: -13.5, y: groundY + 1.0, z: 13.5, home: [-13.5, groundY + 1.0, 13.5] },
        { role: 'gas_attendant', variant: 1, x: 34.5, y: groundY + 1.0, z: 0.5, home: [34.5, groundY + 1.0, 0.5] },
        { role: 'postal_clerk', variant: 3, x: -13.5, y: groundY + 1.0, z: 0.5, home: [-13.5, groundY + 1.0, 0.5] },
        { role: 'lab_lobby', variant: 3, x: -2.5, y: groundY + 1.0, z: -25.5, home: [-2.5, groundY + 1.0, -25.5] },
        { role: 'lab_tech', variant: 3, x: -2.5, y: subLabY + 1.0, z: -53.5, home: [-2.5, subLabY + 1.0, -53.5] },
      ],
      lampPosts: [
        [-6, 28], [-6, 14], [-6, -2], [-6, -18],
        [5, 28], [5, 14], [5, -2], [5, -18],
      ],
      subLabBounds,
      subLabCarveCols,
    }
    return this._prologueLayout
  }


  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(VoxelWorldClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
