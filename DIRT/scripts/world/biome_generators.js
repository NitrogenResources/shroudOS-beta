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

export function installBiomeGenerators(VoxelWorldClass, deps) {
  const { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH, BLOCKS, DEV_SEED, coordKeyInt } = deps
  class _Methods {
  generateLibraryColumn(chunk, lx, lz, wx, wz, ids, biomeCache = null) {
    const biomeDef = Registry.getBiomeDef('library')
    const resolveBlk = (idStr, fallback) => {
      if (!idStr) return fallback
      const n = Registry.getBlockNum(idStr)
      return n > 0 ? n : fallback
    }
    const { stoneId, oakSlabId, ladderId } = ids
    const yWall = resolveBlk(biomeDef?.wallBlock, ids.yWall)
    const yFloor = resolveBlk(biomeDef?.floorBlock, ids.yFloor)
    const yCeil = resolveBlk(biomeDef?.ceilingBlock, ids.yCeil)
    const yLight = resolveBlk(biomeDef?.lightBlock, ids.yLight)
    const woodPillarId = resolveBlk(biomeDef?.pillarBlock, ids.woodPillarId)
    const bookshelfId = resolveBlk(biomeDef?.trimBlock, ids.bookshelfId)

    const floorY = this.floorY
    const dy = this.floorOffset
    const roofTopY = this.roofTopY
    for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
    chunk.setLocal(lx, floorY, lz, yFloor)

    const cell = this._evalLibraryCell(wx, wz, biomeCache)
    const { rxX, rxZ, style, ceilY, onBorder, doorX, doorZ, doorFrame, onCornerPillar, onSupportPillar } = cell

    if (onBorder) {
      if (doorX || doorZ) {
        chunk.setLocal(lx, 9 + dy, lz, woodPillarId)
        for (let y = 10 + dy; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, yWall)
      } else if (doorFrame) {
        for (let y = 4 + dy; y < ceilY; y++) chunk.setLocal(lx, y, lz, woodPillarId)
        for (let y = ceilY; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, yWall)
      } else {
        for (let y = 4 + dy; y <= 9 + dy; y++) chunk.setLocal(lx, y, lz, bookshelfId)
        chunk.setLocal(lx, 10 + dy, lz, woodPillarId)
        for (let y = 11 + dy; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, yWall)
      }
      return
    }

    if ((onCornerPillar && style !== 2) || onSupportPillar) {
      for (let y = 4 + dy; y < ceilY; y++) chunk.setLocal(lx, y, lz, woodPillarId)
      for (let y = ceilY; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, yWall)
      return
    }

    const setLadder = (y, facing) => {
      chunk.setLocal(lx, y, lz, ladderId)
      chunk.setMetaLocal(lx, y, lz, facing)
    }

    // Upper Book Platforms (y = 8+dy floor -> walkable top y = 9+dy) & Climbable Ladders
    if (style === 0) {
      // Dual Grand Lofts + full-height wood ladder posts
      const inWestLoft = rxX >= 1 && rxX <= 7 && rxZ >= 15 && rxZ <= 22
      const inEastLoft = rxX >= 16 && rxX <= 22 && rxZ >= 1 && rxZ <= 8
      if (inWestLoft || inEastLoft) {
        if ((rxX === 7 && rxZ === 17) || (rxX === 16 && rxZ === 6)) {
          for (let y = 4 + dy; y <= 7 + dy; y++) chunk.setLocal(lx, y, lz, woodPillarId)
        }
        chunk.setLocal(lx, 8 + dy, lz, yFloor)
      } else if (rxX === 8 && rxZ === 17) {
        for (let y = 4 + dy; y <= 8 + dy; y++) setLadder(y, 1) // attached to -X platform edge (x=7)
      } else if (rxX === 15 && rxZ === 6) {
        for (let y = 4 + dy; y <= 8 + dy; y++) setLadder(y, 3) // attached to +X platform edge (x=16)
      }
    } else if (style === 1) {
      // Corner Upper Study Galleries
      const inSwGallery = rxX >= 1 && rxX <= 8 && rxZ >= 1 && rxZ <= 8
      const inNeGallery = rxX >= 15 && rxX <= 22 && rxZ >= 15 && rxZ <= 22
      if (inSwGallery || inNeGallery) {
        if ((rxX === 8 && rxZ === 5) || (rxX === 15 && rxZ === 18)) {
          for (let y = 4 + dy; y <= 7 + dy; y++) chunk.setLocal(lx, y, lz, woodPillarId)
        }
        chunk.setLocal(lx, 8 + dy, lz, yFloor)
      } else if (rxX === 9 && rxZ === 5) {
        for (let y = 4 + dy; y <= 8 + dy; y++) setLadder(y, 1) // attached to -X edge (x=8)
      } else if (rxX === 14 && rxZ === 18) {
        for (let y = 4 + dy; y <= 8 + dy; y++) setLadder(y, 3) // attached to +X edge (x=15)
      }
    } else if (style === 2) {
      // Style 2: Two-Story Mezzanine Balcony + West Wooden Staircase + East Ladder
      const inBalconyRing = rxX <= 6 || rxX >= 17 || rxZ <= 6 || rxZ >= 17
      const inStairShaft = rxX >= 1 && rxX <= 4 && rxZ >= 15 && rxZ <= 19
      const inInnerPillars = (rxX === 6 || rxX === 17) && (rxZ === 6 || rxZ === 17)

      if (inInnerPillars) {
        for (let y = 4 + dy; y < ceilY; y++) chunk.setLocal(lx, y, lz, woodPillarId)
        for (let y = ceilY; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, yWall)
        return
      }

      if (inStairShaft && rxX >= 2 && rxX <= 4) {
        const stepTop = 4 + dy + (19 - rxZ) // 4+dy at z=19 .. 8+dy at z=15
        for (let y = 4 + dy; y < stepTop; y++) chunk.setLocal(lx, y, lz, woodPillarId)
        chunk.setLocal(lx, stepTop, lz, stepTop < 8 + dy ? oakSlabId : yFloor)
      } else if (inBalconyRing) {
        if (rxX === 17 && rxZ === 12) {
          for (let y = 4 + dy; y <= 7 + dy; y++) chunk.setLocal(lx, y, lz, woodPillarId)
        }
        chunk.setLocal(lx, 8 + dy, lz, yFloor)
      } else if (rxX === 16 && rxZ === 12) {
        for (let y = 4 + dy; y <= 8 + dy; y++) setLadder(y, 3) // attached to +X balcony face (x=17)
      }
    } else {
      // Style 3: Opposite NW & SE Upper Reading Lofts with N/S-facing Ladders
      const inNwLoft = rxX >= 1 && rxX <= 8 && rxZ >= 1 && rxZ <= 8
      const inSeLoft = rxX >= 15 && rxX <= 22 && rxZ >= 15 && rxZ <= 22
      if (inNwLoft || inSeLoft) {
        if ((rxX === 5 && rxZ === 8) || (rxX === 18 && rxZ === 15)) {
          for (let y = 4 + dy; y <= 7 + dy; y++) chunk.setLocal(lx, y, lz, woodPillarId)
        }
        chunk.setLocal(lx, 8 + dy, lz, yFloor)
      } else if (rxX === 5 && rxZ === 9) {
        for (let y = 4 + dy; y <= 8 + dy; y++) setLadder(y, 2) // attached to -Z edge (z=8)
      } else if (rxX === 18 && rxZ === 14) {
        for (let y = 4 + dy; y <= 8 + dy; y++) setLadder(y, 0) // attached to +Z edge (z=15)
      }
    }

    // Sparse eerie ceiling lights (many dead/flickering) leaving deep shadowy aisles illuminated by computer CRTs
    const hasLight =
      ((style === 1 || style === 2) && (rxX === 11 || rxX === 12) && (rxZ === 11 || rxZ === 12)) ||
      ((style === 0 || style === 3) && (rxX === 6 || rxX === 17) && (rxZ === 6 || rxZ === 17))

    chunk.setLocal(lx, ceilY, lz, hasLight ? yLight : yCeil)
    for (let y = ceilY + 1; y <= roofTopY; y++) {
      chunk.setLocal(lx, y, lz, yWall)
    }
  }

  // Deterministic cross-chunk substructure stamper supporting 0..3 rotations and optional local X/Z mirroring
  stampStructureInChunk(chunk, structureDef, ax, ay, az, rot = 0, flipX = false, flipZ = false, requireGroundSupport = false) {
    if (!structureDef?.blocks || !structureDef?.palette) return
    const [W = 1, , D = 1] = structureDef.size || [1, 1, 1]
    const r = rot & 3
    const cStartX = chunk.cx * CHUNK_WIDTH
    const cStartZ = chunk.cz * CHUNK_DEPTH
    const cEndX = cStartX + CHUNK_WIDTH - 1
    const cEndZ = cStartZ + CHUNK_DEPTH - 1

    const rotW = (r & 1) === 0 ? W : D
    const rotD = (r & 1) === 0 ? D : W
    if (ax + rotW - 1 < cStartX || ax > cEndX || az + rotD - 1 < cStartZ || az > cEndZ) {
      return
    }

    const maxStructY = Math.min(CHUNK_HEIGHT - 1, Math.max(this.roofTopY, this.topCapY || 0))
    // Fast chunk-bucketed path for large structures stamped without dream sanctuary checks or ground probing
    if (!requireGroundSupport && this.dimension !== 'dream' && structureDef.blocks.length >= 256) {
      if (!this._structBucketCache) this._structBucketCache = new Map()
      const cacheKey = `${structureDef.id || 's'}:${Registry.reloadVersion}:${ax}:${ay}:${az}:${r}:${flipX ? 1 : 0}:${flipZ ? 1 : 0}`
      let byChunk = this._structBucketCache.get(cacheKey)
      if (!byChunk) {
        byChunk = new Map()
        for (const entry of structureDef.blocks) {
          const pal = structureDef.palette[entry.key]
          if (!pal) continue
          const [rawX, py, rawZ] = entry.pos
          const px = flipX ? (W - 1 - rawX) : rawX
          const pz = flipZ ? (D - 1 - rawZ) : rawZ
          let rx = px
          let rz = pz
          if (r === 1) {
            rx = D - 1 - pz
            rz = px
          } else if (r === 2) {
            rx = W - 1 - px
            rz = D - 1 - pz
          } else if (r === 3) {
            rx = pz
            rz = W - 1 - px
          }
          const wx = ax + rx
          const wy = ay + py
          const wz = az + rz
          if (wy < 1 || wy >= maxStructY) continue

          const blockName = pal.block ?? pal.id
          const blockId = blockName === 'air' ? BLOCKS.AIR : Registry.getBlockNum(blockName)
          const def = Registry.getBlock(blockId)
          let blockMeta = 0
          if (def?.shape === 'pipe' || def?.axisRotatable) {
            const m = Number(pal.facing ?? pal.meta ?? 0) & 3
            blockMeta = (r & 1) === 1 && (m === 1 || m === 2) ? (m === 1 ? 2 : 1) : m
          } else if (def?.directional) {
            const base = Number(pal.facing ?? pal.meta ?? 0) & 255
            let lo = base & 3
            if (flipX && (lo === 1 || lo === 3)) lo ^= 2
            if (flipZ && (lo === 0 || lo === 2)) lo ^= 2
            blockMeta = (base & ~3) | ((lo + r) & 3)
          } else if (pal.meta !== undefined) {
            blockMeta = Number(pal.meta) & 255
          }
          if (structureDef?.id === 'arcade_cabinet_island' && blockName === 'arcade_machine') {
            const islandVar = Math.floor(this.hash2D(wx, wz, 9697) * 4) & 3
            blockMeta = (blockMeta & ~0x30) | (islandVar << 4)
          }
          const bx = wx >> 4
          const bz = wz >> 4
          const bKey = chunkKeyInt(bx, bz)
          let list = byChunk.get(bKey)
          if (!list) {
            list = []
            byChunk.set(bKey, list)
          }
          list.push(wx - (bx << 4), wy, wz - (bz << 4), blockId, blockMeta)
        }
        this._structBucketCache.set(cacheKey, byChunk)
      }
      const list = byChunk.get(chunkKeyInt(chunk.cx, chunk.cz))
      if (list) {
        for (let i = 0; i < list.length; i += 5) {
          chunk.setLocal(list[i], list[i + 1], list[i + 2], list[i + 3])
          chunk.setMetaLocal(list[i], list[i + 1], list[i + 2], list[i + 4])
        }
      }
      return
    }

    for (const entry of structureDef.blocks) {
      const pal = structureDef.palette[entry.key]
      if (!pal) continue
      const [rawX, py, rawZ] = entry.pos
      const px = flipX ? (W - 1 - rawX) : rawX
      const pz = flipZ ? (D - 1 - rawZ) : rawZ
      let rx = px
      let rz = pz
      if (r === 1) {
        rx = D - 1 - pz
        rz = px
      } else if (r === 2) {
        rx = W - 1 - px
        rz = D - 1 - pz
      } else if (r === 3) {
        rx = pz
        rz = W - 1 - px
      }

      const wx = ax + rx
      const wy = ay + py
      const wz = az + rz
      if (wx < cStartX || wx > cEndX || wz < cStartZ || wz > cEndZ) continue
      if (wy < 1 || wy >= maxStructY) continue
      if (this.dimension === 'dream' && (!this.isWithinBounds(wx, wz) || this.isDreamCastleSanctuary(wx, wz) || this.isDreamSpawnSanctuary(wx, wz))) continue

      const lx = wx - cStartX
      const lz = wz - cStartZ
      if (requireGroundSupport) {
        if (chunk.getLocal(lx, wy, lz) !== 0) continue
        if (chunk.getLocal(lx, wy - 1, lz) === 0) continue
      }

      const blockName = pal.block ?? pal.id
      const blockId = blockName === 'air' ? BLOCKS.AIR : Registry.getBlockNum(blockName)
      const def = Registry.getBlock(blockId)
      let blockMeta = 0
      if (def?.shape === 'pipe' || def?.axisRotatable) {
        const m = Number(pal.facing ?? pal.meta ?? 0) & 3
        blockMeta = (r & 1) === 1 && (m === 1 || m === 2) ? (m === 1 ? 2 : 1) : m
      } else if (def?.directional) {
        const base = Number(pal.facing ?? pal.meta ?? 0) & 255
        let lo = base & 3
        if (flipX && (lo === 1 || lo === 3)) lo ^= 2
        if (flipZ && (lo === 0 || lo === 2)) lo ^= 2
        blockMeta = (base & ~3) | ((lo + r) & 3)
      } else if (pal.meta !== undefined) {
        blockMeta = Number(pal.meta) & 255
      }
      if (structureDef?.id === 'arcade_cabinet_island' && blockName === 'arcade_machine') {
        const islandVar = Math.floor(this.hash2D(wx, wz, 9697) * 4) & 3
        blockMeta = (blockMeta & ~0x30) | (islandVar << 4)
      }
      chunk.setLocal(lx, wy, lz, blockId)
      chunk.setMetaLocal(lx, wy, lz, blockMeta)
    }
  }

  stampSuburbStructureInChunk(chunk, structureDef, ax, ay, az, rot = 0, flipX = false, opts = null) {
    if (!structureDef?.blocks || !structureDef?.palette) return
    const [W = 1, H = 1, D = 1] = structureDef.size || [1, 1, 1]
    const r = rot & 3
    const cStartX = chunk.cx * CHUNK_WIDTH
    const cStartZ = chunk.cz * CHUNK_DEPTH
    const cEndX = cStartX + CHUNK_WIDTH - 1
    const cEndZ = cStartZ + CHUNK_DEPTH - 1

    const rotW = (r & 1) === 0 ? W : D
    const rotD = (r & 1) === 0 ? D : W
    if (ax + rotW - 1 < cStartX || ax > cEndX || az + rotD - 1 < cStartZ || az > cEndZ) {
      return
    }

    const requireBiome = opts?.requireBiome || null
    const biomeCache = opts?.biomeCache || null
    const waterId = BLOCKS.WATER
    const chestId = BLOCKS.CHEST
    const ammoBoxId = BLOCKS.AMMO_BOX
    const paintingId = BLOCKS.PAINTING

    if (opts?.carveInterior && H > 2) {
      const x0 = Math.max(cStartX, ax)
      const x1 = Math.min(cEndX, ax + rotW - 1)
      const z0 = Math.max(cStartZ, az)
      const z1 = Math.min(cEndZ, az + rotD - 1)
      const y0 = Math.max(1, ay + 1)
      const y1 = Math.min(CHUNK_HEIGHT - 2, ay + H - 2)
      for (let wx = x0; wx <= x1; wx++) {
        for (let wz = z0; wz <= z1; wz++) {
          if (requireBiome && this.getBiomeCached(wx, wz, biomeCache) !== requireBiome) continue
          if (this.dimension === 'dream' && (!this.isWithinBounds(wx, wz) || this.isDreamCastleSanctuary(wx, wz) || this.isDreamSpawnSanctuary(wx, wz) || this.isDreamVoidHole(wx, wz))) continue
          const lx = wx - cStartX
          const lz = wz - cStartZ
          for (let wy = y0; wy <= y1; wy++) {
            chunk.setLocal(lx, wy, lz, 0)
            chunk.setMetaLocal(lx, wy, lz, 0)
            if (waterId) chunk.setFluidLocal(lx, wy, lz, 0)
          }
        }
      }
    }

    const swapMap = opts?.blockSwapMap || null
    const paintSeed = Number(opts?.paintSeed || 0)
    const lotSalt = Number(opts?.lotSalt || 0)
    const atticCutoffY = this.floorY + 5
    const clearFoliageAtFloorY = Boolean(opts?.clearYardFoliageAboveFloor)
    const tallGrassId = clearFoliageAtFloorY ? BLOCKS.TALL_GRASS : 0
    const forestBrushId = clearFoliageAtFloorY ? BLOCKS.FOREST_BRUSH : 0
    const forestFernId = clearFoliageAtFloorY ? BLOCKS.FOREST_FERN : 0
    const berryBushId = clearFoliageAtFloorY ? BLOCKS.BERRY_BUSH : 0

    for (const entry of structureDef.blocks) {
      const pal = structureDef.palette[entry.key]
      if (!pal) continue
      const [rawX, py, rawZ] = entry.pos
      const px = flipX ? (W - 1 - rawX) : rawX
      let rx = px
      let rz = rawZ
      if (r === 1) {
        rx = D - 1 - rawZ
        rz = px
      } else if (r === 2) {
        rx = W - 1 - px
        rz = D - 1 - rawZ
      } else if (r === 3) {
        rx = rawZ
        rz = W - 1 - px
      }

      const wx = ax + rx
      const wy = ay + py
      const wz = az + rz
      if (wx < cStartX || wx > cEndX || wz < cStartZ || wz > cEndZ) continue
      if (wy < 1 || wy >= CHUNK_HEIGHT - 1) continue
      if (requireBiome && this.getBiomeCached(wx, wz, biomeCache) !== requireBiome) continue
      if (this.dimension === 'dream' && (!this.isWithinBounds(wx, wz) || this.isDreamCastleSanctuary(wx, wz) || this.isDreamSpawnSanctuary(wx, wz) || this.isDreamVoidHole(wx, wz))) continue

      const lx = wx - cStartX
      const lz = wz - cStartZ
      const blockName = pal.block ?? pal.id
      let blockId = blockName === 'air' ? BLOCKS.AIR : Registry.getBlockNum(blockName)
      if (swapMap && blockId > 0 && swapMap[blockId]) {
        blockId = swapMap[blockId]
      }
      const def = Registry.getBlock(blockId)
      let blockMeta = 0
      if (def?.shape === 'pipe' || def?.axisRotatable) {
        const m = Number(pal.facing ?? pal.meta ?? 0) & 3
        blockMeta = (r & 1) === 1 && (m === 1 || m === 2) ? (m === 1 ? 2 : 1) : m
      } else if (def?.directional) {
        const base = Number(pal.facing ?? pal.meta ?? 0) & 255
        let lo = base & 3
        if (flipX && (lo === 1 || lo === 3)) lo ^= 2
        blockMeta = (base & ~3) | ((lo + r) & 3)
        if (blockId === paintingId && paintSeed) {
          const paintVar = (((base >> 2) + paintSeed) & 15) << 2
          blockMeta = (blockMeta & 3) | paintVar
        }
      } else if (pal.meta !== undefined) {
        blockMeta = Number(pal.meta) & 255
      }

      chunk.setLocal(lx, wy, lz, blockId)
      chunk.setMetaLocal(lx, wy, lz, blockMeta)
      if (waterId && blockId === waterId) {
        chunk.setFluidLocal(lx, wy, lz, 0)
      }
      if (clearFoliageAtFloorY && blockId > 0 && wy === this.floorY && wy + 1 < CHUNK_HEIGHT - 1) {
        const aboveId = chunk.getLocal(lx, wy + 1, lz)
        if (
          aboveId > 0 &&
          (aboveId === tallGrassId || aboveId === forestBrushId || aboveId === forestFernId || aboveId === berryBushId)
        ) {
          chunk.setLocal(lx, wy + 1, lz, 0)
          chunk.setMetaLocal(lx, wy + 1, lz, 0)
        }
      }
      if (chestId && blockId === chestId) {
        const isAtticChest = opts?.atticChestLootTable && wy >= atticCutoffY
        const tableId = isAtticChest ? opts.atticChestLootTable : opts?.chestLootTable
        if (tableId) {
          const chestSalt = lotSalt + (isAtticChest ? 31 : opts?.carveInterior ? 19 : 0)
          this.seedContainerFromLootTable(tableId, wx, wy, wz, chestSalt)
        }
      } else if (ammoBoxId && blockId === ammoBoxId) {
        const ammoSalt = lotSalt + (opts?.carveInterior ? 23 : 7)
        this.seedContainerFromLootTable('armory_ammo_box', wx, wy, wz, ammoSalt)
      }
    }
  }

  stampSubstructuresForChunk(chunk, biomeCache = null) {
    const bookshelfRow = Registry.getStructure('bookshelf_row')
    const tallBookcase = Registry.getStructure('tall_bookcase')
    const computerDesk = Registry.getStructure('computer_desk')
    const studyTable = Registry.getStructure('study_table')
    const librarianCounter = Registry.getStructure('librarian_counter')
    const partyTable = Registry.getStructure('party_table')
    const partySnackTable = Registry.getStructure('party_snack_table')
    const powerWorkstation = Registry.getStructure('power_workstation')
    const powerConsole = Registry.getStructure('power_console')

    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const floorY = this.floorY
    const dy = this.floorOffset
    const roofTopY = this.roofTopY

    const deskId = BLOCKS.DESK
    const chairId = BLOCKS.CHAIR
    const computerId = BLOCKS.COMPUTER
    const bookshelfId = BLOCKS.BOOKSHELF
    const filingCabinetId = BLOCKS.FILING_CABINET
    const waterCoolerId = BLOCKS.WATER_COOLER
    const vendingMachineId = BLOCKS.VENDING_MACHINE
    const arcadeMachineId = BLOCKS.ARCADE_MACHINE
    const tvId = BLOCKS.TV
    const cakeId = BLOCKS.CAKE
    const chestId = BLOCKS.CHEST
    const safeId = BLOCKS.SAFE
    const workstationId = BLOCKS.WORKSTATION
    const paintingId = BLOCKS.PAINTING
    const oakPlanksId = BLOCKS.OAK_PLANKS
    const oakSlabId = BLOCKS.OAK_SLAB
    const waterId = BLOCKS.WATER
    const poolLoungerId = BLOCKS.POOL_LOUNGER
    const divingBoardId = BLOCKS.DIVING_BOARD
    const lifebuoyId = BLOCKS.LIFEBUOY
    const giftBoxId = BLOCKS.GIFT_BOX
    const partyBuntingId = BLOCKS.PARTY_BUNTING
    const lightBlockSet = new Set([
      BLOCKS.FLASHING_LIGHT,
      BLOCKS.RED_FLASHING_LIGHT,
      BLOCKS.GREEN_FLASHING_LIGHT,
      BLOCKS.PINK_FLASHING_LIGHT,
      BLOCKS.CONFETTI_LIGHT,
      BLOCKS.POOL_LIGHT,
    ].filter((id) => id > 0))

    const tryPlaceBlock = (wx, wy, wz, blockId, meta = 0, expectedBiome = null, requireSolidBelow = true) => {
      if (!blockId) return false
      if (wx < startX || wx > endX || wz < startZ || wz > endZ) return false
      if (wy < floorY + 1 || wy >= roofTopY - 1) return false
      if (expectedBiome && this.getBiomeCached(wx, wz, biomeCache) !== expectedBiome) return false
      if (expectedBiome === 'default' && this.isSpawnRoomColumn(wx, wz)) return false
      const lx = wx - startX
      const lz = wz - startZ
      if (chunk.getLocal(lx, wy, lz) !== 0) return false
      if (requireSolidBelow) {
        const below = chunk.getLocal(lx, wy - 1, lz)
        if (below === 0 || below === waterId) return false
      }
      chunk.setLocal(lx, wy, lz, blockId)
      chunk.setMetaLocal(lx, wy, lz, meta & 255)
      return true
    }

    const tryPlaceTallBlock = (wx, wz, blockId, metaBottom = 0, expectedBiome = null) => {
      if (!blockId) return false
      if (wx < startX || wx > endX || wz < startZ || wz > endZ) return false
      if (expectedBiome && this.getBiomeCached(wx, wz, biomeCache) !== expectedBiome) return false
      if (expectedBiome === 'default' && this.isSpawnRoomColumn(wx, wz)) return false
      const lx = wx - startX
      const lz = wz - startZ
      const below = chunk.getLocal(lx, floorY, lz)
      if (below === 0 || below === waterId) return false
      if (chunk.getLocal(lx, floorY + 1, lz) !== 0 || chunk.getLocal(lx, floorY + 2, lz) !== 0) return false
      chunk.setLocal(lx, floorY + 1, lz, blockId)
      chunk.setMetaLocal(lx, floorY + 1, lz, metaBottom & 255)
      chunk.setLocal(lx, floorY + 2, lz, blockId)
      chunk.setMetaLocal(lx, floorY + 2, lz, (metaBottom & 255) | 8)
      return true
    }

    const tryPlaceWallAttach = (wx, wy, wz, blockId, facing, expectedBiome = null, metaExtra = 0) => {
      if (!blockId) return false
      if (wx < startX || wx > endX || wz < startZ || wz > endZ) return false
      if (wy < floorY + 1 || wy >= roofTopY - 1) return false
      if (expectedBiome && this.getBiomeCached(wx, wz, biomeCache) !== expectedBiome) return false
      const lx = wx - startX
      const lz = wz - startZ
      if (chunk.getLocal(lx, wy, lz) !== 0) return false
      // Behind dir for front facing (0=+Z -> wall -Z, 1=-X -> wall +X, 2=-Z -> wall +Z, 3=+X -> wall -X)
      const backOffs = [[0, -1], [1, 0], [0, 1], [-1, 0]]
      const [bx, bz] = backOffs[facing & 3]
      const blx = lx + bx
      const blz = lz + bz
      if (blx >= 0 && blx < CHUNK_WIDTH && blz >= 0 && blz < CHUNK_DEPTH) {
        const wallBehind = chunk.getLocal(blx, wy, blz)
        if (wallBehind === 0 || wallBehind === waterId) return false
      } else if (expectedBiome === 'pool') {
        const wc = this._evalPoolCell(wx + bx, wz + bz, biomeCache)
        if (!wc.solidWall && !wc.onBorder) return false
      } else if (expectedBiome === 'party') {
        const pc = this._evalPartyCell(wx + bx, wz + bz, biomeCache)
        if (!pc.isWall) return false
      } else if (expectedBiome === 'default') {
        const dc = this.sampleColumn(wx + bx, wz + bz)
        if (!dc.isWall) return false
      }
      chunk.setLocal(lx, wy, lz, blockId)
      chunk.setMetaLocal(lx, wy, lz, ((facing & 3) | metaExtra) & 255)
      return true
    }

    const tryPlaceBunting = (wx, wy, wz, facing, expectedBiome = 'party') => {
      if (!partyBuntingId) return false
      if (wx < startX || wx > endX || wz < startZ || wz > endZ) return false
      if (expectedBiome && this.getBiomeCached(wx, wz, biomeCache) !== expectedBiome) return false
      const lx = wx - startX
      const lz = wz - startZ
      if (chunk.getLocal(lx, wy, lz) !== 0) return false
      const above = chunk.getLocal(lx, wy + 1, lz)
      if (above === 0 || lightBlockSet.has(above)) return false
      chunk.setLocal(lx, wy, lz, partyBuntingId)
      chunk.setMetaLocal(lx, wy, lz, facing & 3)
      return true
    }

    const ROOM = 24
    const minRx = Math.floor((startX - 8) / ROOM)
    const maxRx = Math.floor((endX + 8) / ROOM)
    const minRz = Math.floor((startZ - 8) / ROOM)
    const maxRz = Math.floor((endZ + 8) / ROOM)

    const tryQueueJournal = (rx, rz, ox, oz, roomKey, expectedBiome, candidates, noteSalt, isDefault = false) => {
      if (Registry.isDreamRealm(this.dimension) || this.dimension === 'hell') return
      if (this.spawnedJournalChunks.has(roomKey)) return
      for (let ci = 0; ci < candidates.length; ci++) {
        const [rlx, rlz] = candidates[ci]
        const wx = ox + rlx
        const wz = oz + rlz
        if (wx < startX || wx > endX || wz < startZ || wz > endZ) continue
        if (this.getBiomeCached(wx, wz, biomeCache) !== expectedBiome) continue
        if (isDefault && this.isSpawnRoomColumn(wx, wz)) continue
        const lx = wx - startX
        const lz = wz - startZ
        if (chunk.getLocal(lx, floorY + 1, lz) === 0 && chunk.getLocal(lx, floorY + 2, lz) === 0 && chunk.getLocal(lx, floorY, lz) !== 0) {
          this.spawnedJournalChunks.add(roomKey)
          const totalEntries = Math.max(1, getJournalEntryCount())
          const noteId = Math.floor(this.hash2D(rx, rz, noteSalt) * totalEntries) % totalEntries
          const bookYaw = ((this.hash2D(rx, rz, noteSalt + 17) * 2) - 1) * Math.PI
          this.pendingMobSpawns.push({
            id: 'journal',
            x: wx + 0.5,
            y: floorY + 1.0,
            z: wz + 0.5,
            extra: {
              yaw: bookYaw,
              headYaw: bookYaw,
              noteId,
            },
          })
          return
        }
      }
    }

    const partyBiomeDef = Registry.getBiomeDef('party')
    const partyAllStyles = [0, 1, 2, 3, 4, 5, 6]
    const partyStylePool = partyAllStyles.filter(
      (idx) => !Array.isArray(partyBiomeDef?.enabledVariations) || partyBiomeDef.enabledVariations.length === 0 || partyBiomeDef.enabledVariations.includes(`style_${idx}`)
    )
    const activePartyPool = partyStylePool.length > 0 ? partyStylePool : partyAllStyles

    for (let rz = minRz; rz <= maxRz; rz++) {
      for (let rx = minRx; rx <= maxRx; rx++) {
        const ox = rx * ROOM
        const oz = rz * ROOM
        const centerBiome = this.getBiomeCached(ox + 12, oz + 12, biomeCache)
        const roomKey = `${centerBiome}:${rx},${rz}`

        if (centerBiome === 'library') {
          const style = Math.floor(this.hash2D(rx, rz, 1109) * 4)
          const tryStamp = (struct, lx, ly, lz, rot = 0) => {
            if (!struct) return
            const wx = ox + lx
            const wz = oz + lz
            if (this.getBiomeCached(wx, wz, biomeCache) !== 'library') return
            this.stampStructureInChunk(chunk, struct, wx, ly + dy, wz, rot)
          }

          if (style === 0) {
            tryStamp(tallBookcase, 4, 4, 5, 0)
            tryStamp(tallBookcase, 4, 4, 8, 2)
            tryStamp(bookshelfRow, 15, 4, 15, 0)
            tryStamp(bookshelfRow, 15, 4, 18, 2)
            tryStamp(computerDesk, 10, 4, 5, 0)
            tryStamp(librarianCounter, 9, 4, 17, 0)
            tryStamp(bookshelfRow, 1, 9, 21, 2)
            tryStamp(bookshelfRow, 2, 9, 16, 0)
            tryStamp(computerDesk, 5, 9, 19, 3)
            tryStamp(bookshelfRow, 18, 9, 2, 0)
            tryStamp(bookshelfRow, 17, 9, 7, 2)
            tryStamp(computerDesk, 17, 9, 4, 1)
          } else if (style === 1) {
            tryStamp(librarianCounter, 15, 4, 4, 0)
            tryStamp(studyTable, 4, 4, 15, 0)
            tryStamp(studyTable, 4, 4, 18, 2)
            tryStamp(bookshelfRow, 2, 4, 4, 1)
            tryStamp(bookshelfRow, 2, 9, 2, 0)
            tryStamp(bookshelfRow, 2, 9, 7, 2)
            tryStamp(computerDesk, 5, 9, 4, 1)
            tryStamp(bookshelfRow, 17, 9, 16, 0)
            tryStamp(bookshelfRow, 17, 9, 21, 2)
            tryStamp(computerDesk, 17, 9, 18, 1)
          } else if (style === 2) {
            tryStamp(librarianCounter, 9, 4, 12, 0)
            tryStamp(computerDesk, 8, 4, 8, 0)
            tryStamp(bookshelfRow, 4, 9, 2, 0)
            tryStamp(bookshelfRow, 15, 9, 2, 0)
            tryStamp(bookshelfRow, 4, 9, 21, 2)
            tryStamp(bookshelfRow, 15, 9, 21, 2)
            tryStamp(computerDesk, 18, 9, 5, 3)
          } else {
            tryStamp(librarianCounter, 15, 4, 4, 0)
            tryStamp(bookshelfRow, 3, 4, 15, 1)
            tryStamp(bookshelfRow, 9, 4, 7, 0)
            tryStamp(bookshelfRow, 10, 4, 16, 2)
            tryStamp(computerDesk, 5, 4, 17, 0)
            tryStamp(bookshelfRow, 2, 9, 2, 0)
            tryStamp(bookshelfRow, 2, 9, 6, 2)
            tryStamp(computerDesk, 5, 9, 4, 1)
            tryStamp(bookshelfRow, 17, 9, 17, 0)
            tryStamp(bookshelfRow, 17, 9, 21, 2)
            tryStamp(computerDesk, 16, 9, 18, 1)
          }

          if (this.hash2D(rx, rz, 4203) < 0.12) {
            tryQueueJournal(rx, rz, ox, oz, roomKey, 'library', [[12, 12], [11, 8], [7, 12], [14, 11], [9, 6]], 4211)
          }
        } else if (centerBiome === 'default') {
          // NOTE: Strictly NO beds placed anywhere in default biome! Most rooms stay empty/liminal; ~40% receive scattered general furnishing.
          const distFromOrigin = Math.hypot(ox + 12 - 8, oz + 12 - 8)
          if (distFromOrigin < 56) continue
          const roomSeed = this.hash2D(rx, rz, 101)
          if (roomSeed < 0.36) {
            const rawStyle = Math.floor(this.hash2D(rx, rz, 202) * 11)
            const furnishRoll = this.hash2D(rx, rz, 1201)
            const paintVar = (offset) => (Math.floor(this.hash2D(rx, rz, 1223 + offset) * 16) & 15) << 2
            const tryStampDef = (struct, rlX, rlZ, rot = 0) => {
              if (!struct) return
              const wx = ox + 2 + rlX
              const wz = oz + 2 + rlZ
              if (this.getBiomeCached(wx, wz, biomeCache) !== 'default' || this.isSpawnRoomColumn(wx, wz)) return
              this.stampStructureInChunk(chunk, struct, wx, floorY + 1, wz, rot)
            }
            const placeDef = (rlX, wy, rlZ, blk, meta = 0) => {
              tryPlaceBlock(ox + 2 + rlX, wy + dy, oz + 2 + rlZ, blk, meta, 'default')
            }
            const placeDefTall = (rlX, rlZ, blk, facing = 0) => {
              tryPlaceTallBlock(ox + 2 + rlX, oz + 2 + rlZ, blk, facing, 'default')
            }
            const placeDefChest = (rlX, rlZ, facing, saltOffset) => {
              const wx = ox + 2 + rlX
              const wz = oz + 2 + rlZ
              if (tryPlaceBlock(wx, floorY + 1, wz, chestId, facing, 'default')) {
                this.seedContainerFromLootTable('office_chest', wx, floorY + 1, wz, rx * 31 + rz * 17 + saltOffset)
              }
            }

            if (rawStyle === 3 || rawStyle === 4) {
              // Void pit rooms stay overwhelmingly empty; rare safe rim crate
              if (furnishRoll < 0.16) {
                placeDef(1, 4, 1, oakPlanksId)
                placeDef(2, 4, 1, oakSlabId)
              }
            } else if (furnishRoll < 0.44) {
              const propRoll = this.hash2D(rx, rz, 1207)
              if (rawStyle === 0 || rawStyle === 1) {
                if (propRoll < 0.28) {
                  tryStampDef(computerDesk, 11, 11, Math.floor(propRoll * 40) & 3)
                  placeDef(14, 4, 11, waterCoolerId, 2)
                } else if (propRoll < 0.50) {
                  tryStampDef(bookshelfRow, 4, 3, 0)
                  placeDef(10, 4, 14, deskId, 0)
                  placeDef(10, 4, 15, chairId, 0)
                } else if (propRoll < 0.72) {
                  tryStampDef(studyTable, 8, 8, 0)
                  placeDef(3, 4, 3, filingCabinetId, 2)
                  placeDef(4, 4, 3, filingCabinetId, 2)
                } else {
                  placeDef(3, 4, 15, oakPlanksId)
                  placeDef(3, 5, 15, oakSlabId)
                  placeDef(4, 4, 15, oakPlanksId)
                  placeDefTall(15, 3, vendingMachineId, 2)
                }
                if (this.hash2D(rx, rz, 1217) < 0.28) placeDefChest(16, 16, 3, 1)
              } else if (rawStyle === 2) {
                if (propRoll < 0.45) {
                  placeDef(3, 4, 3, deskId, 0)
                  placeDef(3, 5, 3, computerId, 2)
                  placeDef(3, 4, 4, chairId, 0)
                  placeDef(15, 4, 15, filingCabinetId, 0)
                } else {
                  tryStampDef(bookshelfRow, 13, 3, 0)
                  placeDef(4, 4, 15, waterCoolerId, 1)
                }
              } else if (rawStyle === 5) {
                if (propRoll < 0.40) {
                  placeDef(9, 4, 9, studyTable ? deskId : oakPlanksId, 0)
                  placeDef(9, 4, 10, chairId, 0)
                } else {
                  placeDef(2, 4, 16, oakPlanksId)
                  placeDef(2, 5, 16, oakSlabId)
                  placeDef(16, 4, 2, waterCoolerId, 2)
                }
              } else if (rawStyle === 6) {
                // Partitioned Back-Offices w/ Wooden Doors
                const flip = this.hash2D(rx, rz, 651) < 0.5
                const ax = (u, v) => (flip ? v : u)
                const az = (u, v) => (flip ? u : v)
                placeDef(ax(12, 3), 4, az(12, 3), deskId, 0)
                placeDef(ax(12, 3), 5, az(12, 3), computerId, flip ? 1 : 2)
                placeDef(ax(12, 4), 4, az(12, 4), chairId, flip ? 3 : 0)
                placeDef(ax(16, 2), 4, az(16, 2), filingCabinetId, 2)
                placeDef(ax(17, 2), 4, az(17, 2), filingCabinetId, 2)
                placeDef(ax(4, 15), 4, az(4, 15), waterCoolerId, 1)
                if (propRoll < 0.35) placeDefChest(ax(17, 17), az(17, 17), 3, 2)
                else if (propRoll < 0.55) placeDef(ax(17, 17), 4, az(17, 17), safeId, 3)
              } else if (rawStyle === 7) {
                // Raised Timber Catwalk & Storage Closet
                if (propRoll < 0.55) {
                  placeDef(16, 4, 16, oakPlanksId)
                  placeDef(16, 5, 16, oakSlabId)
                  placeDef(17, 4, 16, oakPlanksId)
                  placeDef(17, 4, 17, bookshelfId, 3)
                }
                if (propRoll < 0.35) placeDefChest(15, 17, 1, 3)
                else if (propRoll < 0.50) placeDef(15, 4, 17, workstationId, 1)
                placeDef(4, 4, 15, deskId, 0)
                placeDef(4, 4, 16, chairId, 0)
                placeDef(4, 5, 3, waterCoolerId, 2)
              } else if (rawStyle === 8) {
                // Baffled Yellow Gallery
                const flip = this.hash2D(rx, rz, 673) < 0.5
                const px = flip ? 9 : 7
                const pz = flip ? 7 : 9
                tryPlaceWallAttach(ox + 2 + px, 6 + dy, oz + 2 + pz, paintingId, flip ? 0 : 3, 'default', paintVar(1))
                placeDef(16, 4, 3, chairId, 3)
                placeDef(15, 4, 3, deskId, 0)
                placeDef(2, 4, 16, filingCabinetId, 1)
              } else if (rawStyle === 9) {
                // Glass Observation Annex
                placeDef(3, 4, 2, deskId, 0)
                placeDef(4, 4, 2, deskId, 0)
                placeDef(3, 5, 2, computerId, 2)
                placeDef(3, 4, 3, chairId, 0)
                placeDef(2, 4, 6, filingCabinetId, 1)
                placeDef(5, 4, 6, waterCoolerId, 0)
                if (propRoll < 0.45) placeDefTall(16, 16, vendingMachineId, 2)
                else placeDefChest(16, 16, 2, 4)
              } else if (rawStyle === 10) {
                // Twin-Chamber Suite w/ Dual Wooden Doors
                placeDef(3, 4, 15, deskId, 0)
                placeDef(3, 5, 15, computerId, 2)
                placeDef(3, 4, 16, chairId, 0)
                placeDef(2, 4, 17, bookshelfId, 1)
                placeDef(16, 4, 16, filingCabinetId, 3)
                placeDef(13, 4, 17, waterCoolerId, 0)
                if (propRoll < 0.40) placeDefChest(17, 17, 3, 5)
                tryPlaceWallAttach(ox + 2 + 12, 6 + dy, oz + 2 + 12, paintingId, 0, 'default', paintVar(2))
              }
            }
          }

          if (this.hash2D(rx, rz, 4303) < 0.045) {
            tryQueueJournal(rx, rz, ox, oz, roomKey, 'default', [[11, 11], [14, 11], [11, 15], [8, 12], [16, 14]], 4311, true)
          }
        } else if (centerBiome === 'party') {
          const style = activePartyPool[Math.floor(this.hash2D(rx, rz, 1709) * activePartyPool.length) % activePartyPool.length]
          const ceilY = ((style === 0 || style === 3 || style === 6) ? 12 : style === 2 ? 11 : 10) + dy
          const tryStampParty = (struct, lx, ly, lz, rot = 0) => {
            if (!struct) return
            const wx = ox + lx
            const wz = oz + lz
            if (this.getBiomeCached(wx, wz, biomeCache) !== 'party') return
            this.stampStructureInChunk(chunk, struct, wx, ly + dy, wz, rot, false, false, true)
          }
          const placeParty = (lx, wy, lz, blk, meta = 0) => tryPlaceBlock(ox + lx, wy + dy, oz + lz, blk, meta, 'party')
          const placePartyTall = (lx, lz, blk, facing = 0, extra = 0) => tryPlaceTallBlock(ox + lx, oz + lz, blk, facing | extra, 'party')
          const placeGift = (lx, wy, lz, rotSeed = 0) => {
            const f = Math.floor(this.hash2D(rx * 13 + lx, rz * 17 + lz, 1751 + rotSeed) * 4) & 3
            return placeParty(lx, wy, lz, giftBoxId, f)
          }
          const partyPaint = (offset) => (Math.floor(this.hash2D(rx, rz, 1763 + offset) * 16) & 15) << 2

          // Overhead festive party bunting strings connected continuously wall-to-wall across ceiling spans
          const buntingY = ceilY - 1
          const placeBuntingSpanX = (rxStart, rxEnd, rxZ) => {
            for (let bx = rxStart; bx <= rxEnd; bx++) {
              tryPlaceBunting(ox + bx, buntingY, oz + rxZ, 0, 'party')
            }
          }
          const placeBuntingSpanZ = (rxX, rzStart, rzEnd) => {
            for (let bz = rzStart; bz <= rzEnd; bz++) {
              tryPlaceBunting(ox + rxX, buntingY, oz + bz, 1, 'party')
            }
          }
          if (style === 1) {
            placeBuntingSpanX(1, 22, 10)
            placeBuntingSpanX(1, 22, 13)
            placeBuntingSpanX(2, 7, 4)
            placeBuntingSpanX(16, 21, 19)
            placeBuntingSpanX(2, 6, 19)
            placeBuntingSpanX(17, 21, 4)
          } else if (style === 2) {
            placeBuntingSpanX(1, 22, 4)
            placeBuntingSpanX(1, 11, 9)
            placeBuntingSpanX(13, 22, 9)
            placeBuntingSpanX(1, 11, 14)
            placeBuntingSpanX(13, 22, 14)
            placeBuntingSpanX(1, 22, 19)
          } else if (style === 4) {
            placeBuntingSpanX(1, 5, 4)
            placeBuntingSpanX(7, 16, 4)
            placeBuntingSpanX(18, 22, 4)
            placeBuntingSpanX(1, 22, 9)
            placeBuntingSpanX(1, 22, 14)
            placeBuntingSpanX(1, 5, 19)
            placeBuntingSpanX(7, 16, 19)
            placeBuntingSpanX(18, 22, 19)
          } else if (style === 5) {
            placeBuntingSpanX(1, 22, 3)
            placeBuntingSpanX(1, 22, 10)
            placeBuntingSpanX(1, 22, 13)
            placeBuntingSpanX(1, 22, 20)
          } else if (((rx ^ rz) & 1) === 0) {
            placeBuntingSpanX(1, 22, 4)
            placeBuntingSpanX(1, 22, 9)
            placeBuntingSpanX(1, 22, 14)
            placeBuntingSpanX(1, 22, 19)
          } else {
            placeBuntingSpanZ(4, 1, 22)
            placeBuntingSpanZ(9, 1, 22)
            placeBuntingSpanZ(14, 1, 22)
            placeBuntingSpanZ(19, 1, 22)
          }

          // Wall paintings around perimeter inner walls away from 10..13 doorways
          tryPlaceWallAttach(ox + 6, 6 + dy, oz + 1, paintingId, 0, 'party', partyPaint(0))
          tryPlaceWallAttach(ox + 17, 6 + dy, oz + 22, paintingId, 2, 'party', partyPaint(1))
          tryPlaceWallAttach(ox + 1, 6 + dy, oz + 17, paintingId, 3, 'party', partyPaint(2))
          tryPlaceWallAttach(ox + 22, 6 + dy, oz + 6, paintingId, 1, 'party', partyPaint(3))

          if (style === 0) {
            tryStampParty(partyTable, 9, 4, 10, (rx + rz) & 1)
            tryStampParty(partySnackTable, 2, 4, 10, 1)
            placeGift(8, 4, 10, 1)
            placeGift(8, 4, 11, 2)
            placeGift(14, 4, 12, 3)
            placeParty(10, 4, 9, chairId, 2)
            placeParty(13, 4, 13, chairId, 0)
            placePartyTall(20, 3, vendingMachineId, 2)
            placeParty(3, 4, 20, waterCoolerId, 2)
          } else if (style === 1) {
            tryStampParty(partySnackTable, 3, 4, 3, 0)
            tryStampParty(partySnackTable, 17, 4, 17, 2)
            placeGift(6, 4, 3, 1)
            placeGift(17, 4, 20, 2)
            placeParty(4, 4, 19, deskId, 0)
            placeParty(4, 5, 19, tvId, 0) // TV with NO tape bit!
            placeParty(4, 4, 21, chairId, 0)
            placeParty(19, 4, 3, chairId, 2)
            placeParty(20, 4, 4, cakeId, 0)
          } else if (style === 2) {
            tryStampParty(partyTable, 3, 4, 10, 0)
            tryStampParty(partySnackTable, 16, 4, 10, 1)
            placeGift(3, 4, 14, 1)
            placeGift(4, 4, 14, 2)
            placeGift(20, 4, 3, 3)
            placeParty(15, 4, 14, cakeId, 0)
            placeParty(2, 4, 20, waterCoolerId, 1)
            placePartyTall(20, 20, vendingMachineId, 1)
          } else if (style === 3) {
            // Neon Dancefloor & Stage Hall
            placeParty(11, 5, 3, deskId, 0)
            placeParty(12, 5, 3, deskId, 0)
            placeParty(11, 6, 3, cakeId, 0)
            placeParty(12, 6, 3, tvId, 0) // Stage monitor TV (no tape)
            placeGift(8, 5, 3, 1)
            placeGift(9, 5, 3, 2)
            placeGift(15, 5, 3, 3)
            placeGift(15, 5, 4, 4)
            tryStampParty(partySnackTable, 2, 4, 14, 1)
            tryStampParty(partySnackTable, 18, 4, 9, 3)
            placeParty(3, 4, 3, chairId, 2)
            placeParty(4, 4, 3, chairId, 2)
            placePartyTall(20, 20, vendingMachineId, 2)
          } else if (style === 4) {
            // Party Arcade & Prize Lounge
            if (arcadeMachineId) {
              placePartyTall(3, 3, arcadeMachineId, 0, 0 << 4)
              placePartyTall(4, 3, arcadeMachineId, 0, 1 << 4)
              placePartyTall(19, 3, arcadeMachineId, 0, 2 << 4)
              placePartyTall(20, 3, arcadeMachineId, 0, 3 << 4)
              placePartyTall(3, 20, arcadeMachineId, 2, 1 << 4)
              placePartyTall(4, 20, arcadeMachineId, 2, 0 << 4)
              placePartyTall(19, 20, arcadeMachineId, 2, 3 << 4)
              placePartyTall(20, 20, arcadeMachineId, 2, 2 << 4)
            }
            tryStampParty(partyTable, 9, 4, 10, 0)
            placeGift(9, 4, 9, 1)
            placeGift(14, 4, 14, 2)
            placeParty(12, 5, 11, cakeId, 0)
            placePartyTall(21, 15, vendingMachineId, 1)
            const cwx = ox + 21
            const cwz = oz + 8
            if (tryPlaceBlock(cwx, 4 + dy, cwz, chestId, 1, 'party')) {
              this.seedContainerFromLootTable('arcade_chest', cwx, 4 + dy, cwz, rx * 23 + rz * 19)
            }
          } else if (style === 5) {
            // Playhouse Maze & Confetti Pillars
            tryStampParty(partyTable, 7, 4, 8, 0)
            placeGift(3, 4, 3, 1)
            placeGift(4, 4, 3, 2)
            placeGift(20, 4, 20, 3)
            placeGift(20, 4, 19, 4)
            placeGift(3, 4, 20, 5)
            placeParty(12, 4, 14, cakeId, 0)
            placeParty(19, 4, 3, waterCoolerId, 2)
          } else {
            // style === 6: Elevated Party Mezzanine Balcony Hall (onMezz at rxX 14..21, rxZ 2..8 -> ox+12..19, oz+0..6)
            tryStampParty(partyTable, 13, 7, 2, 0)
            placeGift(13, 7, 1, 1)
            placeGift(19, 7, 5, 2)
            placeParty(19, 7, 1, cakeId, 0)
            placeParty(18, 7, 1, chairId, 2)
            tryStampParty(partySnackTable, 3, 4, 3, 0)
            tryStampParty(partySnackTable, 15, 4, 17, 2)
            if (arcadeMachineId) {
              placePartyTall(3, 19, arcadeMachineId, 2, 0 << 4)
              placePartyTall(4, 19, arcadeMachineId, 2, 2 << 4)
            }
            placePartyTall(20, 18, vendingMachineId, 1)
          }

          // Spawn 2..4 passive Balloon entities inside Party Halls (Main dimension only)
          if (this.dimension === 'main') {
            const bKey = `party_balloons:${rx},${rz}`
            if (!this.populatedOutposts.has(bKey) && ox + 12 >= startX && ox + 12 <= endX && oz + 12 >= startZ && oz + 12 <= endZ) {
              this.populatedOutposts.add(bKey)
              const bCount = 2 + (Math.floor(this.hash2D(rx, rz, 1777) * 3) % 3)
              const spots = [[9, 9], [15, 9], [9, 15], [15, 15]]
              for (let bi = 0; bi < bCount; bi++) {
                const [slx, slz] = spots[bi]
                const bwx = ox + slx
                const bwz = oz + slz
                const blx = bwx - startX
                const blz = bwz - startZ
                if (blx >= 0 && blx < CHUNK_WIDTH && blz >= 0 && blz < CHUNK_DEPTH &&
                    chunk.getLocal(blx, floorY + 1, blz) === 0 && chunk.getLocal(blx, floorY, blz) !== 0) {
                  this.pendingMobSpawns.push({
                    id: 'balloon',
                    x: bwx + 0.5,
                    y: floorY + 1.15,
                    z: bwz + 0.5,
                    home: [bwx + 0.5, floorY + 1.15, bwz + 0.5],
                  })
                }
              }
            }
          }
        } else if (centerBiome === 'power') {
          const style = Math.floor(this.hash2D(rx, rz, 1909) * 3)
          const tryStampPower = (struct, lx, ly, lz, rot = 0) => {
            if (!struct) return
            const wx = ox + lx
            const wz = oz + lz
            if (this.getBiomeCached(wx, wz, biomeCache) !== 'power') return
            this.stampStructureInChunk(chunk, struct, wx, ly + dy, wz, rot)
          }

          const hasEW = (rz & 1) === 0 || (this.hash2D(rx, rz, 1901) < 0.45) || (this.hash2D(rx - 1, rz, 1901) < 0.45)
          if (hasEW) {
            tryStampPower(powerWorkstation, 2, 4, 1, 0)
            if (style === 1) {
              tryStampPower(powerWorkstation, 17, 4, 19, 2)
            } else {
              tryStampPower(powerConsole, 19, 4, 3, 1)
            }
          } else {
            tryStampPower(powerWorkstation, 1, 4, 18, 3)
            if (style === 1) {
              tryStampPower(powerConsole, 18, 4, 3, 0)
            }
          }

          // Place interactive crafting Workstation blocks deterministically inside Power rooms
          if (workstationId > 0) {
            const tryPlaceWorkstation = (rlx, rlz, meta) => {
              const wx = ox + rlx
              const wz = oz + rlz
              if (wx < startX || wx > endX || wz < startZ || wz > endZ) return
              if (this.getBiomeCached(wx, wz, biomeCache) !== 'power') return
              const lx = wx - startX
              const lz = wz - startZ
              if (chunk.getLocal(lx, floorY + 1, lz) === 0 && chunk.getLocal(lx, floorY, lz) !== 0) {
                chunk.setLocal(lx, floorY + 1, lz, workstationId)
                chunk.setMetaLocal(lx, floorY + 1, lz, meta)
              }
            }

            if (hasEW) {
              if (style === 1) {
                if (this.hash2D(rx, rz, 1957) < 0.50) {
                  tryPlaceWorkstation(16, 17, 1)
                }
              } else {
                if (this.hash2D(rx, rz, 1959) < 0.38) {
                  tryPlaceWorkstation(16, 5, 1)
                } else if (this.hash2D(rx, rz, 1961) < 0.35) {
                  tryPlaceWorkstation(2, 6, 0)
                }
              }
            } else {
              if (style === 1) {
                if (this.hash2D(rx, rz, 1963) < 0.50) {
                  tryPlaceWorkstation(21, 6, 3)
                }
              } else if (this.hash2D(rx, rz, 1965) < 0.35) {
                tryPlaceWorkstation(5, 21, 0)
              }
            }
          }

          // Crowbar ground pickups inside Power Station rooms
          if (BLOCKS.CROWBAR_BLOCK > 0 && this.hash2D(rx, rz, 4127) < 0.62) {
            const crowbarSpots = hasEW
              ? [[3, 3], [5, 3], [2, 5], [16, 4], [4, 2]]
              : [[3, 18], [5, 18], [2, 20], [17, 4], [4, 17]]
            for (let ci = 0; ci < crowbarSpots.length; ci++) {
              const [crx, crz] = crowbarSpots[ci]
              const cwx = ox + crx
              const cwz = oz + crz
              if (cwx < startX || cwx > endX || cwz < startZ || cwz > endZ) continue
              if (this.getBiomeCached(cwx, cwz, biomeCache) !== 'power') continue
              const clx = cwx - startX
              const clz = cwz - startZ
              if (chunk.getLocal(clx, floorY + 1, clz) === 0 && chunk.getLocal(clx, floorY, clz) !== 0) {
                chunk.setLocal(clx, floorY + 1, clz, BLOCKS.CROWBAR_BLOCK)
                chunk.setMetaLocal(clx, floorY + 1, clz, (rx + rz + ci) & 3)
                break
              }
            }
          }

          // Journal spawns inside Power workstation rooms
          if (this.hash2D(rx, rz, 4103) < 0.14) {
            const candidates = hasEW
              ? [[4, 4], [5, 4], [4, 5], [5, 5], [3, 5]]
              : [[4, 19], [5, 19], [4, 20], [5, 20], [3, 20]]
            tryQueueJournal(rx, rz, ox, oz, roomKey, 'power', candidates, 4111)
          }
        }
      }
    }

    // 8x8 Default Maze & Door-Room Light Scattering Pass (NO beds, majority remains empty)
    const CELL = 8
    const minGx = Math.floor(startX / CELL)
    const maxGx = Math.floor(endX / CELL)
    const minGz = Math.floor(startZ / CELL)
    const maxGz = Math.floor(endZ / CELL)
    for (let gz = minGz; gz <= maxGz; gz++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        const cxMid = gx * CELL + 4
        const czMid = gz * CELL + 4
        if (distSqXZ(cxMid, czMid, 8, 8) <= 2704) continue
        if (this.getBiomeCached(cxMid, czMid, biomeCache) !== 'default') continue
        if (this.isSpawnRoomColumn(cxMid, czMid)) continue
        const rx = Math.floor(cxMid / 24)
        const rz = Math.floor(czMid / 24)
        if (this.hash2D(rx, rz, 101) < 0.36 &&
            cxMid >= rx * 24 + 2 && cxMid <= rx * 24 + 21 &&
            czMid >= rz * 24 + 2 && czMid <= rz * 24 + 21) {
          continue
        }
        const cellType = this.hash2D(gx, gz, 11)
        const isDoorCell = cellType >= 0.32 && cellType < 0.44
        const isRoomCell = cellType < 0.32
        if (!isDoorCell && !isRoomCell) continue
        const weirdRoll = this.hash2D(gx, gz, 99)
        if (isRoomCell && weirdRoll >= 0.72 && weirdRoll <= 0.84) continue // skip void-pit rooms

        const furnishRoll = this.hash2D(gx, gz, isDoorCell ? 1291 : 1297)
        if (furnishRoll >= (isDoorCell ? 0.50 : 0.24)) continue

        const variant = Math.floor(this.hash2D(gx, gz, 1303) * 6)
        const bx = gx * CELL
        const bz = gz * CELL
        if (variant === 0) {
          tryPlaceBlock(bx + 2, 4 + dy, bz + 2, deskId, 0, 'default')
          tryPlaceBlock(bx + 2, 5 + dy, bz + 2, computerId, 2, 'default')
          tryPlaceBlock(bx + 2, 4 + dy, bz + 3, chairId, 0, 'default')
        } else if (variant === 1) {
          tryPlaceBlock(bx + 5, 4 + dy, bz + 2, filingCabinetId, 2, 'default')
          tryPlaceBlock(bx + 5, 4 + dy, bz + 5, chairId, 3, 'default')
        } else if (variant === 2) {
          tryPlaceBlock(bx + 2, 4 + dy, bz + 5, oakPlanksId, 0, 'default')
          tryPlaceBlock(bx + 2, 5 + dy, bz + 5, oakSlabId, 0, 'default')
          tryPlaceBlock(bx + 5, 4 + dy, bz + 2, waterCoolerId, 2, 'default')
        } else if (variant === 3) {
          tryPlaceBlock(bx + 2, 4 + dy, bz + 2, bookshelfId, 0, 'default')
          tryPlaceBlock(bx + 2, 5 + dy, bz + 2, bookshelfId, 0, 'default')
        } else if (variant === 4) {
          tryPlaceBlock(bx + 5, 4 + dy, bz + 5, deskId, 0, 'default')
          tryPlaceBlock(bx + 4, 4 + dy, bz + 5, chairId, 1, 'default')
        } else {
          if (isDoorCell && this.hash2D(gx, gz, 1319) < 0.35) {
            if (tryPlaceBlock(bx + 2, 4 + dy, bz + 2, chestId, 2, 'default')) {
              this.seedContainerFromLootTable('office_chest', bx + 2, 4 + dy, bz + 2, gx * 19 + gz * 31)
            }
          } else {
            tryPlaceBlock(bx + 5, 4 + dy, bz + 2, safeId, 2, 'default')
          }
        }
      }
    }

    // 32x32 Poolrooms & Indoor Water Park Furnishing Pass (diving boards, loungers, lifebuoys, benches, lockers)
    const POOL_ROOM = 32
    const minPx = Math.floor((startX - 4) / POOL_ROOM)
    const maxPx = Math.floor((endX + 4) / POOL_ROOM)
    const minPz = Math.floor((startZ - 4) / POOL_ROOM)
    const maxPz = Math.floor((endZ + 4) / POOL_ROOM)

    for (let pz = minPz; pz <= maxPz; pz++) {
      for (let px = minPx; px <= maxPx; px++) {
        const pox = px * POOL_ROOM
        const poz = pz * POOL_ROOM
        if (this.getBiomeCached(pox + 16, poz + 16, biomeCache) !== 'pool') continue
        const roomMeta = this._getPoolRoomMeta(px, pz, biomeCache)
        const { style } = roomMeta
        const placePool = (rlX, wy, rlZ, blk, meta = 0) => tryPlaceBlock(pox + rlX, wy + dy, poz + rlZ, blk, meta, 'pool')

        // Wall-mounted Lifebuoy rescue rings along dry deck walls
        tryPlaceWallAttach(pox + 2, 6 + dy, poz + 9, lifebuoyId, 3, 'pool')
        tryPlaceWallAttach(pox + 29, 6 + dy, poz + 22, lifebuoyId, 1, 'pool')
        tryPlaceWallAttach(pox + 22, 6 + dy, poz + 2, lifebuoyId, 0, 'pool')
        tryPlaceWallAttach(pox + 9, 6 + dy, poz + 29, lifebuoyId, 2, 'pool')

        if (style === 0) {
          placePool(5, 4, 12, divingBoardId, 3)
          placePool(28, 4, 10, poolLoungerId, 3)
          placePool(28, 4, 21, poolLoungerId, 3)
          placePool(10, 4, 28, poolLoungerId, 0)
        } else if (style === 1) {
          placePool(7, 9, 10, divingBoardId, 3)
          placePool(7, 9, 21, divingBoardId, 3)
          placePool(27, 5, 10, poolLoungerId, 3)
          placePool(27, 5, 21, poolLoungerId, 3)
        } else if (style === 2) {
          placePool(15, 5, 16, poolLoungerId, 2)
          placePool(16, 5, 15, poolLoungerId, 0)
        } else if (style === 3) {
          placePool(3, 4, 9, poolLoungerId, 1)
          placePool(28, 4, 22, poolLoungerId, 3)
        } else if (style === 4) {
          placePool(9, 4, 8, divingBoardId, 0)
          placePool(20, 4, 8, divingBoardId, 0)
          placePool(10, 8, 4, poolLoungerId, 2)
          placePool(14, 8, 4, poolLoungerId, 2)
          placePool(18, 8, 4, poolLoungerId, 2)
        } else if (style === 5) {
          placePool(8, 6, 8, divingBoardId, 3)
          placePool(8, 6, 10, divingBoardId, 3)
          placePool(8, 9, 21, divingBoardId, 3)
          placePool(8, 9, 23, divingBoardId, 3)
          placePool(28, 4, 10, poolLoungerId, 3)
          placePool(28, 4, 21, poolLoungerId, 3)
        } else if (style === 6) {
          placePool(28, 4, 10, poolLoungerId, 3)
          placePool(28, 4, 15, poolLoungerId, 3)
          placePool(28, 4, 20, poolLoungerId, 3)
          placePool(28, 4, 25, waterCoolerId, 3)
        } else if (style === 7) {
          placePool(14, 5, 13, poolLoungerId, 0)
          placePool(17, 5, 18, poolLoungerId, 2)
          placePool(14, 5, 18, poolLoungerId, 2)
          placePool(17, 5, 13, waterCoolerId, 0)
          tryPlaceTallBlock(pox + 28, poz + 19, vendingMachineId, 1, 'pool')
          placePool(3, 4, 9, poolLoungerId, 1)
          placePool(28, 4, 22, poolLoungerId, 3)
        } else if (style === 8) {
          placePool(25, 4, 3, poolLoungerId, 2)
          placePool(27, 4, 3, poolLoungerId, 2)
          placePool(29, 4, 4, waterCoolerId, 3)
          placePool(28, 4, 20, oakSlabId, 0)
          placePool(28, 4, 21, oakSlabId, 0)
        } else if (style === 9) {
          placePool(3, 4, 5, oakSlabId, 0)
          placePool(4, 4, 5, oakSlabId, 0)
          placePool(3, 4, 26, oakSlabId, 0)
          placePool(4, 4, 26, oakSlabId, 0)
          placePool(9, 4, 6, waterCoolerId, 1)
          tryPlaceTallBlock(pox + 9, poz + 25, vendingMachineId, 3, 'pool')
          const c1x = pox + 3
          const c1z = poz + 9
          if (tryPlaceBlock(c1x, 4 + dy, c1z, chestId, 2, 'pool')) {
            this.seedContainerFromLootTable('office_chest', c1x, 4 + dy, c1z, px * 29 + pz * 13 + 1)
          }
          const c2x = pox + 3
          const c2z = poz + 22
          if (tryPlaceBlock(c2x, 4 + dy, c2z, chestId, 0, 'pool')) {
            this.seedContainerFromLootTable('office_chest', c2x, 4 + dy, c2z, px * 29 + pz * 13 + 2)
          }
        } else if (style === 10) {
          // Winding Aqueduct benches, water cooler & alcove supply chest
          placePool(5, 4, 5, oakSlabId, 0)
          placePool(22, 4, 15, waterCoolerId, 1)
          placePool(9, 4, 25, poolLoungerId, 2)
          const cx = pox + 15
          const cz = poz + 5
          if (tryPlaceBlock(cx, 4 + dy, cz, chestId, 0, 'pool')) {
            this.seedContainerFromLootTable('office_chest', cx, 4 + dy, cz, px * 31 + pz * 17)
          }
        } else if (style === 11) {
          // Labyrinthine Colonnade corner loungers & vending bay
          placePool(3, 4, 6, poolLoungerId, 1)
          placePool(28, 4, 25, poolLoungerId, 3)
          placePool(15, 5, 15, oakSlabId, 0)
          tryPlaceTallBlock(pox + 3, poz + 26, vendingMachineId, 0, 'pool')
        } else {
          // style === 12: Abyssal Sinkhole Overlook diving boards & loungers
          placePool(15, 5, 9, divingBoardId, 0)
          placePool(16, 5, 22, divingBoardId, 2)
          placePool(3, 4, 15, waterCoolerId, 3)
          placePool(28, 4, 10, poolLoungerId, 3)
          placePool(28, 4, 21, poolLoungerId, 3)
        }
      }
    }

    // Placement hook for user-modded structures with `placement: { enabled, biomes, chance }`
    const modStructs = Registry.getAllStructures().filter(
      (st) => st?.placement?.enabled && Array.isArray(st.placement.biomes) && st.placement.biomes.length > 0
    )
    if (modStructs.length > 0 && !Registry.isDreamRealm(this.dimension)) {
      for (let rx = minRx; rx <= maxRx; rx++) {
        for (let rz = minRz; rz <= maxRz; rz++) {
          const ox = rx * ROOM + 2
          const oz = rz * ROOM + 2
          const centerBiome = this.getBiomeCached(ox + 10, oz + 10, biomeCache)
          const eligible = modStructs.filter((st) => st.placement.biomes.includes(centerBiome))
          if (eligible.length === 0) continue
          const pickIdx = Math.floor(this.hash2D(rx, rz, 8301) * eligible.length)
          const st = eligible[pickIdx]
          const chance = Math.max(0.01, Math.min(1, Number(st.placement.chance) || 0.25))
          if (this.hash2D(rx, rz, 8307) > chance) continue
          const rot = Math.floor(this.hash2D(rx, rz, 8311) * 4) & 3
          const [sw = 1, , sd = 1] = st.size || [1, 1, 1]
          const rW = (rot & 1) === 0 ? sw : sd
          const rD = (rot & 1) === 0 ? sd : sw
          const padX = Math.max(2, Math.floor((20 - rW) * 0.5))
          const padZ = Math.max(2, Math.floor((20 - rD) * 0.5))
          const ax = ox + padX
          const az = oz + padZ
          const ay = Number(st.placement.yOffset || 0) + floorY + 1
          if (this.getBiomeCached(ax, az, biomeCache) === centerBiome) {
            this.stampStructureInChunk(chunk, st, ax, ay, az, rot)
          }
        }
      }
    }
  }

  _evalPowerCell(wx, wz, biomeCache = null) {
    const POWER_ROOM = 24
    const rx = Math.floor(wx / POWER_ROOM)
    const rz = Math.floor(wz / POWER_ROOM)
    const rxX = ((wx % POWER_ROOM) + POWER_ROOM) % POWER_ROOM
    const rxZ = ((wz % POWER_ROOM) + POWER_ROOM) % POWER_ROOM
    const biomeDef = Registry.getBiomeDef('power')
    const stylePool = [0, 1, 2].filter(
      (idx) => !Array.isArray(biomeDef?.enabledVariations) || biomeDef.enabledVariations.length === 0 || biomeDef.enabledVariations.includes(`style_${idx}`)
    )
    const activePool = stylePool.length > 0 ? stylePool : [0, 1, 2]
    const style = activePool[Math.floor(this.hash2D(rx, rz, 1909) * activePool.length) % activePool.length]
    const ewRow = (rz & 1) === 0
    const nsCol = (rx & 1) === 0
    const biomeE = this.getBiomeCached((rx + 1) * POWER_ROOM + 12, rz * POWER_ROOM + 12, biomeCache)
    const biomeW = this.getBiomeCached((rx - 1) * POWER_ROOM + 12, rz * POWER_ROOM + 12, biomeCache)
    const biomeN = this.getBiomeCached(rx * POWER_ROOM + 12, (rz + 1) * POWER_ROOM + 12, biomeCache)
    const biomeS = this.getBiomeCached(rx * POWER_ROOM + 12, (rz - 1) * POWER_ROOM + 12, biomeCache)
    const openE = ewRow || biomeE !== 'power' || this.hash2D(rx, rz, 1901) < 0.45
    const openW = ewRow || biomeW !== 'power' || this.hash2D(rx - 1, rz, 1901) < 0.45
    const openN = nsCol || biomeN !== 'power' || this.hash2D(rx, rz, 1907) < 0.45
    const openS = nsCol || biomeS !== 'power' || this.hash2D(rx, rz - 1, 1907) < 0.45
    const inTunnel =
      (rxX >= 9 && rxX <= 14 && rxZ >= 9 && rxZ <= 14) ||
      (openW && rxX <= 14 && rxZ >= 9 && rxZ <= 14) ||
      (openE && rxX >= 9 && rxZ >= 9 && rxZ <= 14) ||
      (openS && rxZ <= 14 && rxX >= 9 && rxX <= 14) ||
      (openN && rxZ >= 9 && rxX >= 9 && rxX <= 14)
    const hasEW = openW || openE
    const bigSE = hasEW && style === 1 && !openN && this.hash2D(rx, rz, 1933) < 0.75
    const bigNE_EW = hasEW && style !== 1 && !openS && this.hash2D(rx, rz, 1935) < 0.70
    const bigNW = hasEW && style === 1 && !openS && !bigNE_EW && this.hash2D(rx, rz, 1937) < 0.65
    const bigNE_NS = !hasEW && style === 1 && !openE && this.hash2D(rx, rz, 1939) < 0.75
    const inNW = bigNW ? (rxX >= 1 && rxX <= 15 && rxZ >= 1 && rxZ <= 7) : (rxX >= 1 && rxX <= 7 && rxZ >= 1 && rxZ <= 7)
    const inSE = bigSE ? (rxX >= 9 && rxX <= 22 && rxZ >= 16 && rxZ <= 22) : (rxX >= 16 && rxX <= 22 && rxZ >= 16 && rxZ <= 22)
    const inSW = rxX >= 1 && rxX <= 7 && rxZ >= 16 && rxZ <= 22
    const inNE = bigNE_EW
      ? (rxX >= 9 && rxX <= 22 && rxZ >= 1 && rxZ <= 7)
      : bigNE_NS
        ? (rxX >= 16 && rxX <= 22 && rxZ >= 1 && rxZ <= 14)
        : (rxX >= 16 && rxX <= 22 && rxZ >= 1 && rxZ <= 7)
    let isDoorway = false
    let isLockedDoor = false
    let isOpen = inTunnel
    if (hasEW) {
      if (inNW) isOpen = true
      if (openW && rxZ === 8 && (rxX === 4 || rxX === 5)) { isOpen = true; isDoorway = true }
      if (style === 1) {
        if (inSE) isOpen = true
        if (openE && rxZ === 15 && rxX === 19) { isOpen = true; isLockedDoor = true }
      } else {
        if (inNE) isOpen = true
        if (openE && rxZ === 8 && (rxX === 19 || rxX === 20)) { isOpen = true; isDoorway = true }
      }
    } else {
      if (inSW) isOpen = true
      if (openN && rxX === 8 && (rxZ === 18 || rxZ === 19)) { isOpen = true; isDoorway = true }
      if (style === 1) {
        if (inNE) isOpen = true
        if (openS && rxX === 15 && rxZ === 4) { isOpen = true; isLockedDoor = true }
      }
    }
    const placedPowerBox = (hasEW && style === 1 && openE && rxX === 18 && rxZ === 14) || (!hasEW && style === 1 && openS && rxX === 14 && rxZ === 3)
    const solidWall = !isOpen || isLockedDoor
    return {
      rx, rz, rxX, rxZ, style, openE, openW, openN, openS, hasEW,
      inTunnel, inNW, bigNW, inSE, bigSE, inSW, inNE, bigNE_EW, bigNE_NS,
      isDoorway, isLockedDoor, isOpen, placedPowerBox, solidWall,
      openDryWalkable: isOpen && !isLockedDoor && !placedPowerBox,
    }
  }

  // POWER STATION BIOME
  generatePowerColumn(chunk, lx, lz, wx, wz, ids, biomeCache = null) {
    const biomeDef = Registry.getBiomeDef('power')
    const resolveBlk = (idStr, fallback) => {
      if (!idStr) return fallback
      const n = Registry.getBlockNum(idStr)
      return n > 0 ? n : fallback
    }
    const { stoneId, pipeId, lockedDoorId, powerBoxId, hangingWiresId } = ids
    const concreteId = resolveBlk(biomeDef?.floorBlock, ids.concreteId)
    const bricksId = resolveBlk(biomeDef?.wallBlock, ids.bricksId)
    const powerCeilId = resolveBlk(biomeDef?.ceilingBlock, ids.powerCeilId)
    const yLight = resolveBlk(biomeDef?.lightBlock, ids.yLight)

    const floorY = this.floorY
    const dy = this.floorOffset
    const roofTopY = this.roofTopY
    for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
    chunk.setLocal(lx, floorY, lz, concreteId)

    const POWER_ROOM = 24
    const cell = this._evalPowerCell(wx, wz, biomeCache)
    const {
      rx, rz, rxX, rxZ, style, openE, openW, openN, openS, hasEW,
      inTunnel, inNW, bigNW, inSE, bigSE, inSW, inNE, bigNE_EW, bigNE_NS,
      isDoorway, isLockedDoor, isOpen,
    } = cell
    const ceilY = 10 + dy

    if (!isOpen) {
      for (let y = 4 + dy; y <= roofTopY; y++) {
        chunk.setLocal(lx, y, lz, bricksId)
      }
      return
    }

    if (isLockedDoor) {
      const doorFacing = hasEW ? 0 : 1
      chunk.setLocal(lx, 4 + dy, lz, lockedDoorId)
      chunk.setMetaLocal(lx, 4 + dy, lz, doorFacing)
      chunk.setLocal(lx, 5 + dy, lz, lockedDoorId)
      chunk.setMetaLocal(lx, 5 + dy, lz, doorFacing | 8)
      for (let y = 6 + dy; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, bricksId)
      return
    }

    if (isDoorway) {
      for (let y = 7 + dy; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, bricksId)
      return
    }

    // Power Box mounted flush on tunnel brick wall immediately outside locked door
    let placedPowerBox = false
    if (hasEW && style === 1 && openE && rxX === 18 && rxZ === 14) {
      // Attached to +Z brick wall (rxZ = 15) facing -Z (2)
      chunk.setLocal(lx, 5 + dy, lz, powerBoxId)
      chunk.setMetaLocal(lx, 5 + dy, lz, 2)
      placedPowerBox = true
    } else if (!hasEW && style === 1 && openS && rxX === 14 && rxZ === 3) {
      // Attached to +X brick wall (rxX = 15) facing -X (1)
      chunk.setLocal(lx, 5 + dy, lz, powerBoxId)
      chunk.setMetaLocal(lx, 5 + dy, lz, 1)
      placedPowerBox = true
    }

    // Ceiling panels & recessed ceiling lights
    const hasLight =
      ((rxX === 11 || rxX === 12) && (rxZ === 11 || rxZ === 12)) ||
      (inTunnel && ((rxX === 3 && rxZ === 11) || (rxX === 20 && rxZ === 12) || (rxX === 11 && rxZ === 3) || (rxX === 12 && rxZ === 20))) ||
      (inNW && rxX === 4 && rxZ === 4) ||
      (bigNW && rxX === 12 && rxZ === 4) ||
      (inSE && rxX === 19 && rxZ === 19) ||
      (bigSE && rxX === 12 && rxZ === 19) ||
      (inSW && rxX === 4 && rxZ === 19) ||
      (inNE && rxX === 19 && rxZ === 4) ||
      (bigNE_EW && rxX === 12 && rxZ === 4) ||
      (bigNE_NS && rxX === 19 && rxZ === 11)

    chunk.setLocal(lx, ceilY, lz, hasLight ? yLight : powerCeilId)
    for (let y = ceilY + 1; y <= roofTopY; y++) {
      chunk.setLocal(lx, y, lz, bricksId)
    }

    // Lined wall pipes along main tunnels (forming straight runs, 90-deg elbows, and cross joints with faucets)
    let placedPipe = false
    const inEWBranch = (openW && rxX <= 8) || (openE && rxX >= 15)
    const inNSBranch = (openS && rxZ <= 8) || (openN && rxZ >= 15)

    // E-W wall pipe runs on Z=9 (North wall) & Z=14 (South wall)
    if (inEWBranch && (rxZ === 9 || rxZ === 14)) {
      chunk.setLocal(lx, 7 + dy, lz, pipeId)
      chunk.setMetaLocal(lx, 7 + dy, lz, 1)
      placedPipe = true

      if (rxZ === 9 && (rxX === 6 || rxX === 20)) {
        // Vertical riser running straight through y=7+dy horizontal pipe -> Cross/T joint with faucet!
        for (let py = 4 + dy; py < ceilY; py++) {
          if (py === 7 + dy) continue
          chunk.setLocal(lx, py, lz, pipeId)
          chunk.setMetaLocal(lx, py, lz, 0)
        }
      } else if (rxZ === 9 && rxX === 2) {
        // Elbow drop from y=7+dy down to floor
        for (let py = 4 + dy; py <= 6 + dy; py++) {
          chunk.setLocal(lx, py, lz, pipeId)
          chunk.setMetaLocal(lx, py, lz, 0)
        }
      } else if (rxZ === 14 && rxX === 21) {
        // South-wall cross joint with faucet away from locked door (rxX=19) & power box (rxX=18)
        for (let py = 4 + dy; py < ceilY; py++) {
          if (py === 7 + dy) continue
          chunk.setLocal(lx, py, lz, pipeId)
          chunk.setMetaLocal(lx, py, lz, 0)
        }
      } else if (rxZ === 14 && rxX === 4) {
        // South-wall upward elbow into ceiling
        for (let py = 8 + dy; py < ceilY; py++) {
          chunk.setLocal(lx, py, lz, pipeId)
          chunk.setMetaLocal(lx, py, lz, 0)
        }
      }
    } else if (inNSBranch && (rxX === 9 || rxX === 14)) {
      // N-S wall pipe runs on X=9 (West wall) & X=14 (East wall)
      chunk.setLocal(lx, 7 + dy, lz, pipeId)
      chunk.setMetaLocal(lx, 7 + dy, lz, 2)
      placedPipe = true

      if (rxX === 9 && rxZ === 3) {
        for (let py = 4 + dy; py < ceilY; py++) {
          if (py === 7 + dy) continue
          chunk.setLocal(lx, py, lz, pipeId)
          chunk.setMetaLocal(lx, py, lz, 0)
        }
      } else if (rxX === 9 && rxZ === 20) {
        for (let py = 4 + dy; py <= 6 + dy; py++) {
          chunk.setLocal(lx, py, lz, pipeId)
          chunk.setMetaLocal(lx, py, lz, 0)
        }
      } else if (rxX === 14 && rxZ === 18) {
        for (let py = 4 + dy; py < ceilY; py++) {
          if (py === 7 + dy) continue
          chunk.setLocal(lx, py, lz, pipeId)
          chunk.setMetaLocal(lx, py, lz, 0)
        }
      }
    }

    // Random frayed wires hanging down from power_ceiling panels
    if (
      !hasLight &&
      !placedPipe &&
      !placedPowerBox &&
      ((wx + wz) & 1) === 0 &&
      rxX > 1 && rxX < POWER_ROOM - 2 &&
      rxZ > 1 && rxZ < POWER_ROOM - 2 &&
      this.hash2D(wx, wz, 1987) < 0.085
    ) {
      chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
    }
  }

  // PARTY ("LEVEL FUN :)") BIOME
  _evalPartyCell(wx, wz, biomeCache = null) {
    const PARTY_ROOM = 24
    const rx = Math.floor(wx / PARTY_ROOM)
    const rz = Math.floor(wz / PARTY_ROOM)
    const rxX = ((wx % PARTY_ROOM) + PARTY_ROOM) % PARTY_ROOM
    const rxZ = ((wz % PARTY_ROOM) + PARTY_ROOM) % PARTY_ROOM
    const biomeDef = Registry.getBiomeDef('party')
    const allStyles = [0, 1, 2, 3, 4, 5, 6]
    const stylePool = allStyles.filter(
      (idx) => !Array.isArray(biomeDef?.enabledVariations) || biomeDef.enabledVariations.length === 0 || biomeDef.enabledVariations.includes(`style_${idx}`)
    )
    const activePool = stylePool.length > 0 ? stylePool : allStyles
    const style = activePool[Math.floor(this.hash2D(rx, rz, 1709) * activePool.length) % activePool.length]
    const dy = this.floorOffset
    const accentIdx = Math.floor(this.hash2D(rx, rz, 1741) * 4) // 0=pink, 1=blue, 2=lime, 3=yellow
    const ceilY = ((style === 0 || style === 3 || style === 6) ? 12 : style === 2 ? 11 : 10) + dy
    const isOuterE = rxX === PARTY_ROOM - 1
    const isOuterW = rxX === 0
    const isOuterN = rxZ === PARTY_ROOM - 1
    const isOuterS = rxZ === 0
    const onBorder = isOuterE || isOuterW || isOuterN || isOuterS
    const biomeE = this.getBiomeCached((rx + 1) * PARTY_ROOM + 12, rz * PARTY_ROOM + 12, biomeCache)
    const biomeW = this.getBiomeCached((rx - 1) * PARTY_ROOM + 12, rz * PARTY_ROOM + 12, biomeCache)
    const biomeN = this.getBiomeCached(rx * PARTY_ROOM + 12, (rz + 1) * PARTY_ROOM + 12, biomeCache)
    const biomeS = this.getBiomeCached(rx * PARTY_ROOM + 12, (rz - 1) * PARTY_ROOM + 12, biomeCache)
    const openE = biomeE !== 'party' || this.hash2D(rx, rz, 1721) < 0.88
    const openN = biomeN !== 'party' || this.hash2D(rx, rz, 1731) < 0.88
    const openW = biomeW !== 'party' || this.hash2D(rx - 1, rz, 1721) < 0.88
    const openS = biomeS !== 'party' || this.hash2D(rx, rz - 1, 1731) < 0.88
    const doorX = ((isOuterE && openE) || (isOuterW && openW)) && rxZ >= 10 && rxZ <= 13
    const doorZ = ((isOuterN && openN) || (isOuterS && openS)) && rxX >= 10 && rxX <= 13

    const inVestibule =
      (openW && rxX <= 3 && rxZ >= 10 && rxZ <= 13) ||
      (openE && rxX >= 20 && rxZ >= 10 && rxZ <= 13) ||
      (openS && rxZ <= 3 && rxX >= 10 && rxX <= 13) ||
      (openN && rxZ >= 20 && rxX >= 10 && rxX <= 13)

    let isWall = onBorder ? !(doorX || doorZ) : false
    let isColoredPillar = false
    let isCheckeredFloor = false
    let stageTopY = 3 + dy
    let hasStageStep = false

    if (!onBorder) {
      if (style === 0) {
        isWall = (rxX === 5 || rxX === 18) && (rxZ === 5 || rxZ === 18)
        if (isWall) isColoredPillar = true
        if (rxX >= 8 && rxX <= 15 && rxZ >= 8 && rxZ <= 15) isCheckeredFloor = true
      } else if (style === 1) {
        const inHallX = rxZ >= 9 && rxZ <= 14
        const inHallZ = rxX >= 9 && rxX <= 14
        const inSwBooth = rxX >= 2 && rxX <= 7 && rxZ >= 2 && rxZ <= 7
        const inNeBooth = rxX >= 16 && rxX <= 21 && rxZ >= 16 && rxZ <= 21
        const boothDoor =
          (rxX === 8 && rxZ >= 4 && rxZ <= 5) ||
          (rxZ === 8 && rxX >= 4 && rxX <= 5) ||
          (rxX === 15 && rxZ >= 18 && rxZ <= 19) ||
          (rxZ === 15 && rxX >= 18 && rxX <= 19)
        const inSmallCorner = (rxX >= 2 && rxX <= 6 && rxZ >= 17 && rxZ <= 21) ||
          (rxX >= 17 && rxX <= 21 && rxZ >= 2 && rxZ <= 6)
        const cornerLink = (rxZ === 16 && rxX >= 4 && rxX <= 5) || (rxX === 16 && rxZ >= 4 && rxZ <= 5)
        if (!inHallX && !inHallZ && !inSwBooth && !inNeBooth && !boothDoor && !inSmallCorner && !cornerLink) isWall = true
        if (inSwBooth || inNeBooth) isCheckeredFloor = true
      } else if (style === 2) {
        const onDivider = rxX === 12 && !(rxZ >= 4 && rxZ <= 7) && !(rxZ >= 16 && rxZ <= 19)
        const onPillar = (rxX === 8 || rxX === 16) && (rxZ === 5 || rxZ === 18)
        isWall = onDivider || onPillar
        if (onPillar) isColoredPillar = true
      } else if (style === 3) {
        // Neon Checkered Dancefloor & Stage Hall
        const onStage = rxZ >= 2 && rxZ <= 6 && rxX >= 6 && rxX <= 17 && !inVestibule
        const onStagePillar = (rxX === 6 || rxX === 17) && (rxZ === 2 || rxZ === 6) && !inVestibule
        if (onStagePillar) {
          isWall = true
          isColoredPillar = true
        } else if (onStage) {
          if (rxZ === 6 && (rxX === 7 || rxX === 16)) {
            hasStageStep = true
          } else {
            stageTopY = 4 + dy
            isCheckeredFloor = (rxX >= 8 && rxX <= 15 && rxZ >= 3 && rxZ <= 5)
          }
        } else if (rxX >= 6 && rxX <= 17 && rxZ >= 8 && rxZ <= 17) {
          isCheckeredFloor = true
        }
      } else if (style === 4) {
        // Party Arcade & Prize Lounge
        const onAlcoveDivider = (rxX === 6 || rxX === 17) && ((rxZ >= 2 && rxZ <= 5) || (rxZ >= 18 && rxZ <= 21))
        if (onAlcoveDivider) isWall = true
        if ((rxX >= 8 && rxX <= 15 && rxZ >= 8 && rxZ <= 15) || rxX === 3 || rxX === 20 || rxZ === 3 || rxZ === 20) {
          isCheckeredFloor = true
        }
      } else if (style === 5) {
        // Playhouse Maze & Confetti Pillars
        const onPlayWall =
          ((rxX === 6 || rxX === 17) && rxZ >= 4 && rxZ <= 19 && !(rxZ >= 10 && rxZ <= 13)) ||
          ((rxZ === 6 || rxZ === 17) && rxX >= 8 && rxX <= 15 && !(rxX >= 11 && rxX <= 12))
        const onColorCol = (rxX === 8 || rxX === 15) && (rxZ === 8 || rxZ === 15)
        if (onPlayWall || onColorCol) {
          isWall = true
          isColoredPillar = onColorCol || ((rxX === 6 || rxX === 17) && (rxZ === 4 || rxZ === 19))
        }
        if ((rxX + rxZ) % 2 === 0 && rxX >= 7 && rxX <= 16 && rxZ >= 7 && rxZ <= 16) isCheckeredFloor = true
      } else {
        // style === 6: Elevated Party Mezzanine Balcony Hall (NE/SE corner clear of all 4 doorways)
        const onMezz = rxZ >= 2 && rxZ <= 8 && rxX >= 14 && rxX <= 21 && !inVestibule
        const onMezzStair = rxZ >= 5 && rxZ <= 7 && rxX >= 11 && rxX <= 13 && !inVestibule
        const onCol = (rxX === 6 || rxX === 17) && rxZ === 16
        if (onCol) {
          isWall = true
          isColoredPillar = true
        } else if (onMezzStair) {
          stageTopY = 3 + dy + (rxX - 10)
          isCheckeredFloor = true
        } else if (onMezz) {
          stageTopY = 6 + dy
          isCheckeredFloor = true
        } else if (rxX >= 8 && rxX <= 15 && rxZ >= 12 && rxZ <= 18) {
          isCheckeredFloor = true
        }
      }
    }

    return {
      rx, rz, rxX, rxZ, style, accentIdx, ceilY, onBorder, doorX, doorZ,
      isWall, isColoredPillar, isCheckeredFloor, stageTopY, hasStageStep,
      openDryWalkable: !isWall && stageTopY === 3 + dy && !hasStageStep,
    }
  }

  generatePartyColumn(chunk, lx, lz, wx, wz, ids, biomeCache = null) {
    const biomeDef = Registry.getBiomeDef('party')
    const resolveBlk = (idStr, fallback) => {
      if (!idStr) return fallback
      const n = Registry.getBlockNum(idStr)
      return n > 0 ? n : fallback
    }
    const { stoneId, oakSlabId } = ids
    const pWall = resolveBlk(biomeDef?.wallBlock, ids.pWall)
    const pFloor = resolveBlk(biomeDef?.floorBlock, ids.pFloor)
    const pCheckFloor = ids.partyCheckeredFloorId || pFloor
    const pCeil = resolveBlk(biomeDef?.ceilingBlock, ids.pCeil)
    const yLight = resolveBlk(biomeDef?.lightBlock, ids.yLight)
    const confettiLightId = ids.confettiLightId || yLight
    const pinkLightId = ids.pinkFlashingLightId || confettiLightId
    const greenLightId = ids.greenFlashingLightId || yLight

    const accents = [
      ids.pinkConcreteId || pWall,
      ids.blueConcreteId || pWall,
      ids.limeConcreteId || pWall,
      ids.yellowConcreteId || pWall,
    ]

    const cell = this._evalPartyCell(wx, wz, biomeCache)
    const {
      rxX, rxZ, style, accentIdx, ceilY, onBorder, doorX, doorZ,
      isWall, isColoredPillar, isCheckeredFloor, stageTopY, hasStageStep,
    } = cell
    const accentColId = accents[accentIdx % accents.length]
    const trimColId = accents[(accentIdx + 1) % accents.length]

    const floorY = this.floorY
    const dy = this.floorOffset
    const roofTopY = this.roofTopY
    for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
    chunk.setLocal(lx, floorY, lz, isCheckeredFloor ? pCheckFloor : pFloor)

    if (onBorder) {
      if (doorX || doorZ) {
        chunk.setLocal(lx, 9 + dy, lz, (style >= 3 && (rxX === 10 || rxX === 13 || rxZ === 10 || rxZ === 13)) ? accentColId : pWall)
        for (let y = 10 + dy; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, pWall)
      } else {
        for (let y = 4 + dy; y <= roofTopY; y++) {
          const isStripe = (y === 4 + dy && style !== 2) || (y === 8 + dy && (style === 3 || style === 4))
          chunk.setLocal(lx, y, lz, isStripe ? (y === 8 + dy ? trimColId : accentColId) : pWall)
        }
      }
      return
    }

    if (isWall) {
      for (let y = 4 + dy; y <= roofTopY; y++) {
        if (isColoredPillar && y >= 4 + dy && y <= ceilY - 1) {
          chunk.setLocal(lx, y, lz, (y & 1) === 0 ? accentColId : trimColId)
        } else {
          const isWainscot = y === 4 + dy && style >= 1
          chunk.setLocal(lx, y, lz, isWainscot ? accentColId : pWall)
        }
      }
      return
    }

    if (stageTopY > floorY) {
      for (let y = floorY + 1; y < stageTopY; y++) chunk.setLocal(lx, y, lz, accentColId)
      chunk.setLocal(lx, stageTopY, lz, isCheckeredFloor ? pCheckFloor : pFloor)
    } else if (hasStageStep && oakSlabId > 0) {
      chunk.setLocal(lx, floorY + 1, lz, oakSlabId)
    }

    // Generous 2x2 ceiling light clusters mixing warm & colorful party lighting
    const hasLight =
      ((rxX === 6 || rxX === 7 || rxX === 16 || rxX === 17) && (rxZ === 6 || rxZ === 7 || rxZ === 16 || rxZ === 17)) ||
      ((rxX === 11 || rxX === 12) && (rxZ === 11 || rxZ === 12))

    let chosenLightId = yLight
    if (hasLight) {
      if (style === 3 || style === 4) {
        chosenLightId = ((rxX + rxZ) & 1) === 0 ? pinkLightId : confettiLightId
      } else if (style === 5 || style === 6) {
        chosenLightId = (rxX === 11 || rxX === 12) ? confettiLightId : greenLightId
      } else if (style === 0 && (rxX === 11 || rxX === 12)) {
        chosenLightId = confettiLightId
      }
    }

    chunk.setLocal(lx, ceilY, lz, hasLight ? chosenLightId : pCeil)
    for (let y = ceilY + 1; y <= roofTopY; y++) {
      chunk.setLocal(lx, y, lz, pWall)
    }
  }

  // EXTRA-LARGE PINE FOREST BIOME & OUTPOST SETTLEMENTS
  getOutpostInfoForCell(gx, gz, biomeCache = null) {
    if (this.hash2D(gx, gz, 1601) >= 0.55) return null
    const CELL = 112
    const cx = gx * CELL + 28 + Math.floor(this.hash2D(gx, gz, 1603) * 56)
    const cz = gz * CELL + 28 + Math.floor(this.hash2D(gx, gz, 1607) * 56)
    if (distSqXZ(cx, cz, 8, 8) < 14400) return null
    if (this.getBiomeCached(cx, cz, biomeCache) !== 'forest') return null
    if (
      this.getBiomeCached(cx + 22, cz, biomeCache) !== 'forest' ||
      this.getBiomeCached(cx - 22, cz, biomeCache) !== 'forest' ||
      this.getBiomeCached(cx, cz + 22, biomeCache) !== 'forest' ||
      this.getBiomeCached(cx, cz - 22, biomeCache) !== 'forest'
    ) {
      return null
    }
    const rot = Math.floor(this.hash2D(gx, gz, 1619) * 4) & 3
    return {
      key: `${gx},${gz}`,
      gx,
      gz,
      cx,
      cz,
      groundY: this.floorY + 1,
      rot,
    }
  }

  getForestOutpostNear(wx, wz, biomeCache = null, maxDist = 24) {
    const CELL = 112
    const cgx = Math.floor(wx / CELL)
    const cgz = Math.floor(wz / CELL)
    let best = null
    let bestDist = maxDist

    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const info = this.getOutpostInfoForCell(cgx + dx, cgz + dz, biomeCache)
        if (!info) continue
        const dist = Math.hypot(wx - info.cx, wz - info.cz)
        if (dist <= bestDist) {
          bestDist = dist
          best = { ...info, dist }
        }
      }
    }
    return best
  }

  getForestOutpostsOverlapping(minX, maxX, minZ, maxZ, biomeCache = null) {
    const CELL = 112
    const pad = 16
    const minGx = Math.floor((minX - pad) / CELL)
    const maxGx = Math.floor((maxX + pad) / CELL)
    const minGz = Math.floor((minZ - pad) / CELL)
    const maxGz = Math.floor((maxZ + pad) / CELL)
    const list = []
    for (let gz = minGz; gz <= maxGz; gz++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        const info = this.getOutpostInfoForCell(gx, gz, biomeCache)
        if (!info) continue
        if (
          info.cx + pad >= minX && info.cx - pad <= maxX &&
          info.cz + pad >= minZ && info.cz - pad <= maxZ
        ) {
          list.push(info)
        }
      }
    }
    return list
  }

  isForestTrailColumn(wx, wz) {
    const s1 = (this.seed % 4099) * 0.11
    const s2 = (Math.floor(this.seed / 43) % 4099) * 0.19

    // Winding North-South arterial woodland trail
    const curveX = 14 * Math.sin(wz * 0.032 + s1) + 6 * Math.cos(wz * 0.074 - s2)
    const periodA = 56
    const offA = Math.abs(((((wx - curveX) % periodA) + periodA) % periodA) - periodA * 0.5)
    if (offA <= 1.65) return true

    // Winding East-West intersecting woodland trail
    const curveZ = 14 * Math.cos(wx * 0.030 - s2) + 6 * Math.sin(wx * 0.068 + s1)
    const periodB = 64
    const offB = Math.abs(((((wz - curveZ) % periodB) + periodB) % periodB) - periodB * 0.5)
    return offB <= 1.55
  }

  getForestGroundY(wx, wz, biomeCache = null) {
    // Keep biome edges flush with base floorY so doorways exiting indoor biomes align cleanly
    const floorY = this.floorY
    let edgeBlend = 1.0
    if (
      this.getBiomeCached(wx + 5, wz, biomeCache) !== 'forest' ||
      this.getBiomeCached(wx - 5, wz, biomeCache) !== 'forest' ||
      this.getBiomeCached(wx, wz + 5, biomeCache) !== 'forest' ||
      this.getBiomeCached(wx, wz - 5, biomeCache) !== 'forest'
    ) {
      edgeBlend = 0.0
    } else if (
      this.getBiomeCached(wx + 10, wz, biomeCache) !== 'forest' ||
      this.getBiomeCached(wx - 10, wz, biomeCache) !== 'forest' ||
      this.getBiomeCached(wx, wz + 10, biomeCache) !== 'forest' ||
      this.getBiomeCached(wx, wz - 10, biomeCache) !== 'forest'
    ) {
      edgeBlend = 0.45
    }

    let naturalY = floorY
    if (edgeBlend > 0) {
      const s1 = (this.seed % 7919) * 0.07
      const s2 = (Math.floor(this.seed / 71) % 7919) * 0.13
      const hill =
        0.95 * Math.sin(wx * 0.042 + s1) * Math.cos(wz * 0.042 - s2) +
        0.55 * Math.sin((wx * 0.65 + wz * 0.75 + s2 * 2.0) * 0.085) +
        0.65
      const blended = floorY + hill * edgeBlend
      naturalY = Math.max(floorY, Math.min(floorY + 2, Math.round(blended)))
    }

    // Flatten forest clearing smoothly inside outpost glades
    const op = this.getForestOutpostNear(wx, wz, biomeCache, 20)
    if (op) {
      if (op.dist <= 12.5) return op.groundY
      if (op.dist <= 18.0) {
        const t = (op.dist - 12.5) / 5.5
        return Math.max(floorY, Math.min(floorY + 2, Math.round(op.groundY + (naturalY - op.groundY) * t)))
      }
    }

    return naturalY
  }

  generateForestColumn(chunk, lx, lz, wx, wz, ids, biomeCache = null) {
    const { stoneId, dirtId, grassId, forestPathId, pineLeavesId, forestFernId, forestBrushId, tallGrassId, berryBushId } = ids
    const floorY = this.getForestGroundY(wx, wz, biomeCache)
    const onTrail = this.isForestTrailColumn(wx, wz)
    const op = this.getForestOutpostNear(wx, wz, biomeCache, 14)
    const inOutpostClearing = Boolean(op && op.dist <= 11.8)
    const onOutpostPath = Boolean(
      op &&
      (op.dist <= 3.8 || (op.dist <= 9.5 && (Math.abs(wx - op.cx) <= 1 || Math.abs(wz - op.cz) <= 1)))
    )

    for (let y = 0; y < floorY - 1; y++) {
      chunk.setLocal(lx, y, lz, stoneId)
    }
    chunk.setLocal(lx, floorY - 1, lz, dirtId)
    chunk.setLocal(lx, floorY, lz, (onTrail || onOutpostPath) ? forestPathId : grassId)

    // Clusters of roadside pine-leaf bushes, tall grass, forest fern, low brush & wild berry bushes
    if (!onTrail && !onOutpostPath && !inOutpostClearing) {
      const s1 = (this.seed % 3571) * 0.09
      const clumpNoise =
        Math.sin((wx * 0.19 + s1)) * Math.cos((wz * 0.19 - s1)) +
        0.5 * Math.sin((wx * 0.37 - wz * 0.31))
      const berryNoise =
        Math.sin((wx * 0.13 - s1 * 1.7)) * Math.cos((wz * 0.13 + s1 * 1.3))
      const plantRoll = this.hash2D(wx, wz, 1409)
      const grassVariant = Math.floor(this.hash2D(wx, wz, 1423) * 4)

      const adjTrail1 =
        this.isForestTrailColumn(wx + 1, wz) ||
        this.isForestTrailColumn(wx - 1, wz) ||
        this.isForestTrailColumn(wx, wz + 1) ||
        this.isForestTrailColumn(wx, wz - 1)
      const adjTrail2 =
        adjTrail1 ||
        this.isForestTrailColumn(wx + 1, wz + 1) ||
        this.isForestTrailColumn(wx + 1, wz - 1) ||
        this.isForestTrailColumn(wx - 1, wz + 1) ||
        this.isForestTrailColumn(wx - 1, wz - 1) ||
        this.isForestTrailColumn(wx + 2, wz) ||
        this.isForestTrailColumn(wx - 2, wz) ||
        this.isForestTrailColumn(wx, wz + 2) ||
        this.isForestTrailColumn(wx, wz - 2)
      const clearOfEdge =
        adjTrail2 &&
        this.getBiomeCached(wx + 2, wz, biomeCache) === 'forest' &&
        this.getBiomeCached(wx - 2, wz, biomeCache) === 'forest' &&
        this.getBiomeCached(wx, wz + 2, biomeCache) === 'forest' &&
        this.getBiomeCached(wx, wz - 2, biomeCache) === 'forest'
      const bushNoise =
        Math.sin(wx * 0.27 + s1 * 1.3) * Math.cos(wz * 0.27 - s1 * 0.8) +
        0.45 * Math.cos((wx + wz) * 0.41)

      if (
        pineLeavesId &&
        clearOfEdge &&
        ((adjTrail1 && bushNoise > 0.22 && plantRoll < 0.56) || (adjTrail2 && bushNoise > 0.42 && plantRoll < 0.48))
      ) {
        chunk.setLocal(lx, floorY + 1, lz, pineLeavesId)
        if (bushNoise > 0.72 && this.hash2D(wx, wz, 1451) < 0.34) {
          chunk.setLocal(lx, floorY + 2, lz, pineLeavesId)
        }
      } else if (berryNoise > 0.54 && plantRoll < 0.22) {
        const stageRoll = this.hash2D(wx, wz, 1439)
        const stage = stageRoll < 0.18 ? 1 : stageRoll < 0.52 ? 2 : 3
        chunk.setLocal(lx, floorY + 1, lz, berryBushId)
        chunk.setMetaLocal(lx, floorY + 1, lz, stage)
      } else if (clumpNoise > 0.14 && plantRoll < 0.32) {
        if (plantRoll < 0.14) {
          chunk.setLocal(lx, floorY + 1, lz, tallGrassId)
          chunk.setMetaLocal(lx, floorY + 1, lz, grassVariant)
        } else if (plantRoll < 0.24) {
          chunk.setLocal(lx, floorY + 1, lz, forestFernId)
        } else {
          chunk.setLocal(lx, floorY + 1, lz, forestBrushId)
        }
      } else if (plantRoll < 0.11) {
        chunk.setLocal(lx, floorY + 1, lz, tallGrassId)
        chunk.setMetaLocal(lx, floorY + 1, lz, grassVariant)
      } else if (plantRoll < 0.145) {
        chunk.setLocal(lx, floorY + 1, lz, forestFernId)
      }
    }
  }

  stampForestFeaturesForChunk(chunk, ids, biomeCache = null) {
    const { pineLogId, pineLeavesId, woodPillarId, yLight } = ids
    const cStartX = chunk.cx * CHUNK_WIDTH
    const cStartZ = chunk.cz * CHUNK_DEPTH
    const cEndX = cStartX + CHUNK_WIDTH - 1
    const cEndZ = cStartZ + CHUNK_DEPTH - 1

    const CELL = 5
    const PAD = 5
    const minGx = Math.floor((cStartX - PAD) / CELL)
    const maxGx = Math.floor((cEndX + PAD) / CELL)
    const minGz = Math.floor((cStartZ - PAD) / CELL)
    const maxGz = Math.floor((cEndZ + PAD) / CELL)

    const setInChunk = (wx, wy, wz, id, overwrite = false, meta = 0) => {
      if (wx < cStartX || wx > cEndX || wz < cStartZ || wz > cEndZ) return
      if (wy < 1 || wy >= CHUNK_HEIGHT) return
      if (this.dimension === 'dream' && (!this.isWithinBounds(wx, wz) || this.isDreamCastleSanctuary(wx, wz) || this.isDreamSpawnSanctuary(wx, wz))) return
      const lx = wx - cStartX
      const lz = wz - cStartZ
      if (!overwrite && chunk.getLocal(lx, wy, lz) !== BLOCKS.AIR) return
      chunk.setLocal(lx, wy, lz, id)
      chunk.setMetaLocal(lx, wy, lz, meta)
    }

    for (let gz = minGz; gz <= maxGz; gz++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        const treeRoll = this.hash2D(gx, gz, 1511)
        const jx = Math.floor(this.hash2D(gx, gz, 1523) * 3) + 1
        const jz = Math.floor(this.hash2D(gx, gz, 1531) * 3) + 1
        const tx = gx * CELL + jx
        const tz = gz * CELL + jz

        if (this.getBiomeCached(tx, tz, biomeCache) !== 'forest') continue

        // Keep trees out of forest outpost clearings (with canopy margin)
        const nearOp = this.getForestOutpostNear(tx, tz, biomeCache, 19)
        if (nearOp && nearOp.dist <= 18.0) continue

        // Keep trees slightly back from non-forest biome exits and woodland paths
        if (
          this.getBiomeCached(tx + 4, tz, biomeCache) !== 'forest' ||
          this.getBiomeCached(tx - 4, tz, biomeCache) !== 'forest' ||
          this.getBiomeCached(tx, tz + 4, biomeCache) !== 'forest' ||
          this.getBiomeCached(tx, tz - 4, biomeCache) !== 'forest'
        ) {
          continue
        }

        const nearTrail =
          this.isForestTrailColumn(tx, tz) ||
          this.isForestTrailColumn(tx + 1, tz) ||
          this.isForestTrailColumn(tx - 1, tz) ||
          this.isForestTrailColumn(tx, tz + 1) ||
          this.isForestTrailColumn(tx, tz - 1)

        if (nearTrail) {
          // Sparse trail lantern posts every ~6 cells along trails
          if (
            this.isForestTrailColumn(tx, tz) === false &&
            (gx & 3) === 0 && (gz & 3) === 0 &&
            this.hash2D(gx, gz, 1579) < 0.45
          ) {
            const baseY = this.getForestGroundY(tx, tz, biomeCache)
            const trailPost = Registry.getStructure('forest_trail_post')
            if (trailPost) {
              this.stampStructureInChunk(chunk, trailPost, tx, baseY + 1, tz, 0)
            } else {
              setInChunk(tx, baseY + 1, tz, woodPillarId, true)
              setInChunk(tx, baseY + 2, tz, woodPillarId, true)
              setInChunk(tx, baseY + 3, tz, yLight, true)
            }
          }
          continue
        }

        if (treeRoll < 0.56) {
          const hRoll = this.hash2D(gx, gz, 1543)
          const height = 11 + Math.floor(hRoll * 9)
          const isThick = hRoll > 0.84
          const maxCanopyR = isThick ? 4 : 3

          if (tx + maxCanopyR + 1 < cStartX || tx - maxCanopyR > cEndX || tz + maxCanopyR + 1 < cStartZ || tz - maxCanopyR > cEndZ) {
            continue
          }

          const baseY = this.getForestGroundY(tx, tz, biomeCache)
          const trunkOffsets = isThick ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]]

          // Clear undergrowth right at root & place sturdy pine_log trunk
          for (const [ox, oz] of trunkOffsets) {
            const kx = tx + ox
            const kz = tz + oz
            if (this.getBiomeCached(kx, kz, biomeCache) !== 'forest' || this.isForestTrailColumn(kx, kz)) continue
            const kGround = (ox === 0 && oz === 0) ? baseY : this.getForestGroundY(kx, kz, biomeCache)
            for (let y = kGround + 1; y <= Math.min(CHUNK_HEIGHT - 2, baseY + height); y++) {
              setInChunk(kx, y, kz, pineLogId, true)
            }
          }

          // Conical tiered boughs starting at baseY + 4 up to spires above trunk top
          const canopyStart = baseY + 4
          const canopyTop = Math.min(CHUNK_HEIGHT - 1, baseY + height + 2)
          for (let y = canopyStart; y <= canopyTop; y++) {
            const fromTop = canopyTop - y
            let r = 0
            if (fromTop <= 1) r = 0
            else if (fromTop === 2) r = 1
            else if (fromTop === 3) r = 2
            else {
              const tierCycle = (y - canopyStart) % 3
              const taper = fromTop / Math.max(1, canopyTop - canopyStart)
              const baseR = Math.round(1 + taper * (maxCanopyR - 0.6))
              r = Math.max(1, Math.min(maxCanopyR, tierCycle === 0 ? baseR : tierCycle === 1 ? baseR - 1 : baseR))
            }

            const cxCenter = isThick ? tx + 0.5 : tx
            const czCenter = isThick ? tz + 0.5 : tz
            for (let dx = -r; dx <= r + (isThick ? 1 : 0); dx++) {
              for (let dz = -r; dz <= r + (isThick ? 1 : 0); dz++) {
                const lxPos = tx + dx
                const lzPos = tz + dz
                const distSq = (lxPos - cxCenter) * (lxPos - cxCenter) + (lzPos - czCenter) * (lzPos - czCenter)
                if (r === 0) {
                  if (dx !== 0 || dz !== 0) continue
                } else if (distSq > r * r + 0.65) {
                  continue
                }
                if (distSq > (r - 0.5) * (r - 0.5) && this.hash2D(lxPos + y, lzPos - y, 1559) < 0.14) {
                  continue
                }
                setInChunk(lxPos, y, lzPos, pineLeavesId, false)
              }
            }
          }
        } else if (treeRoll > 0.90) {
          // Occasional fallen pine trunk resting on forest floor
          const baseY = this.getForestGroundY(tx, tz, biomeCache)
          const dirX = this.hash2D(gx, gz, 1567) < 0.5 ? 1 : 0
          const len = 3 + Math.floor(this.hash2D(gx, gz, 1571) * 2)
          for (let i = 0; i < len; i++) {
            const fx = tx + (dirX ? i : 0)
            const fz = tz + (dirX ? 0 : i)
            if (this.getBiomeCached(fx, fz, biomeCache) !== 'forest' || this.isForestTrailColumn(fx, fz)) break
            const opCheck = this.getForestOutpostNear(fx, fz, biomeCache, 18)
            if (opCheck && opCheck.dist <= 16.0) break
            const fy = this.getForestGroundY(fx, fz, biomeCache)
            if (Math.abs(fy - baseY) <= 1) {
              setInChunk(fx, fy + 1, fz, pineLogId, true, dirX ? 1 : 2)
            }
          }
        }
      }
    }
  }

  stampForestOutpostForChunk(chunk, ids, biomeCache = null) {
    const cStartX = chunk.cx * CHUNK_WIDTH
    const cStartZ = chunk.cz * CHUNK_DEPTH
    const cEndX = cStartX + CHUNK_WIDTH - 1
    const cEndZ = cStartZ + CHUNK_DEPTH - 1

    const outposts = this.getForestOutpostsOverlapping(cStartX, cEndX, cStartZ, cEndZ, biomeCache)
    if (outposts.length === 0) return

    const tentSmall = Registry.getStructure('camp_tent_small')
    const tentLarge = Registry.getStructure('camp_tent_large')
    const campCart = Registry.getStructure('camp_cart')

    const rotatePoint = (rx, rz, rot) => {
      if (rot === 1) return [-rz, rx]
      if (rot === 2) return [-rx, -rz]
      if (rot === 3) return [rz, -rx]
      return [rx, rz]
    }

    const placeSingleBlock = (cx, cy, cz, rx, rz, rot, blockId, meta = 0) => {
      if (!blockId) return
      const [dx, dz] = rotatePoint(rx, rz, rot)
      const wx = cx + dx
      const wz = cz + dz
      if (wx < cStartX || wx > cEndX || wz < cStartZ || wz > cEndZ) return
      if (this.dimension === 'dream' && (!this.isWithinBounds(wx, wz) || this.isDreamCastleSanctuary(wx, wz) || this.isDreamSpawnSanctuary(wx, wz))) return
      chunk.setLocal(wx - cStartX, cy, wz - cStartZ, blockId)
      chunk.setMetaLocal(wx - cStartX, cy, wz - cStartZ, meta)
    }

    const placeStruct = (op, struct, relAx, relAz, localRot) => {
      if (!struct) return
      const [W = 1, , D = 1] = struct.size || [1, 1, 1]
      const rW = (localRot & 1) === 0 ? W : D
      const rD = (localRot & 1) === 0 ? D : W
      const opRot = op.rot & 3
      let axOff = relAx
      let azOff = relAz
      if (opRot === 1) {
        axOff = -(relAz + rD - 1)
        azOff = relAx
      } else if (opRot === 2) {
        axOff = -(relAx + rW - 1)
        azOff = -(relAz + rD - 1)
      } else if (opRot === 3) {
        axOff = relAz
        azOff = -(relAx + rW - 1)
      }
      this.stampStructureInChunk(chunk, struct, op.cx + axOff, op.groundY + 1, op.cz + azOff, (localRot + opRot) & 3)
    }

    for (const op of outposts) {
      const y = op.groundY + 1
      const rot = op.rot

      // Central campfire, seating benches, crates & wooden crafting workstation
      const forestCampfire = Registry.getStructure('forest_campfire')
      if (forestCampfire) {
        placeStruct(op, forestCampfire, -2, 0, 0)
      } else {
        placeSingleBlock(op.cx, y, op.cz, 0, 0, rot, BLOCKS.CAMPFIRE, 0)
        placeSingleBlock(op.cx, y, op.cz, -2, 0, rot, ids.oakSlabId, 0)
        placeSingleBlock(op.cx, y, op.cz, 2, 0, rot, ids.oakSlabId, 0)
        placeSingleBlock(op.cx, y, op.cz, 0, 2, rot, ids.oakSlabId, 0)
        placeSingleBlock(op.cx, y, op.cz, 4, 4, rot, BLOCKS.WORKSTATION, (0 + rot) & 3)
        placeSingleBlock(op.cx, y, op.cz, 4, 5, rot, BLOCKS.OAK_PLANKS, 0)
        placeSingleBlock(op.cx, y, op.cz, 5, 5, rot, BLOCKS.OAK_PLANKS, 0)
      }

      // Tents & supply cart arranged facing the fire
      placeStruct(op, tentLarge, -2, -9, 0)
      placeStruct(op, tentSmall, -9, -2, 3)
      if (this.hash2D(op.gx, op.gz, 1621) < 0.78) {
        placeStruct(op, tentSmall, 6, -2, 1)
      }
      placeStruct(op, campCart, -2, 5, 0)

      // Guaranteed Forest Outpost field note (paper_note 23: TENT NOTICE)
      const paperNoteId = Registry.getBlockNum('paper_note') || 0
      if (paperNoteId > 0) {
        placeSingleBlock(op.cx, y, op.cz, 3, 2, rot, paperNoteId, rot | ((23 & 63) << 2))
      }

      // Queue persistent camp NPCs once when the outpost center chunk first generates (main dimension only)
      if (this.dimension === 'main' && op.cx >= cStartX && op.cx <= cEndX && op.cz >= cStartZ && op.cz <= cEndZ && !this.populatedOutposts.has(op.key)) {
        this.populatedOutposts.add(op.key)
        const offsets = [
          [-2.5, -2.5],
          [2.5, -2.5],
          [-2.5, 2.5],
        ]
        if (this.hash2D(op.gx, op.gz, 1627) < 0.72) {
          offsets.push([2.5, 2.5])
        }
        for (const [ox, oz] of offsets) {
          const [rx, rz] = rotatePoint(ox, oz, rot)
          this.pendingMobSpawns.push({
            id: 'npc',
            x: op.cx + 0.5 + rx,
            y,
            z: op.cz + 0.5 + rz,
            home: [op.cx + 0.5, y, op.cz + 0.5],
          })
        }
      }
    }
  }

  // SERVER ROOM, CONTROL PANEL & POWER ROOM BIOMES
  generateTechRoomColumn(chunk, lx, lz, wx, wz, site, ids) {
    const {
      stoneId, concreteId, bricksId, powerCeilId, pipeId, yLight, rLight, waterId,
      hazardStripeId, crackedConcreteId, rustedMetalId,
      hangingWiresId, serverRackId, floppyConsoleId, controlPanelId,
      controlMonitorId, powerCalibratorId, workstationId, deskId, computerId, chairId,
    } = ids

    const floorY = this.floorY
    const dy = this.floorOffset
    const roofTopY = this.roofTopY
    const ceilY = ((site.biome === 'control_panel' || site.biome === 'power_room') ? 11 : 10) + dy
    const rx = wx - site.minX
    const rz = wz - site.minZ
    const maxRx = site.maxX - site.minX
    const maxRz = site.maxZ - site.minZ

    for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)

    const inDoorX = wx >= site.doorXMin && wx <= site.doorXMax
    const inDoorZ = wz >= site.doorZMin && wz <= site.doorZMax
    const isWallEdge = rx === 0 || rx === maxRx || rz === 0 || rz === maxRz
    const isDoorwayOpening = ((rx === 0 || rx === maxRx) && inDoorZ) || ((rz === 0 || rz === maxRz) && inDoorX)
    const onDoorAisle = inDoorX || inDoorZ

    if (site.biome === 'power_room') {
      const px = site.calibratorX
      const pz = site.calibratorZ
      const isDoorJamb = isWallEdge && !isDoorwayOpening && (
        ((rx === 0 || rx === maxRx) && (wz === site.doorZMin - 1 || wz === site.doorZMax + 1)) ||
        ((rz === 0 || rz === maxRz) && (wx === site.doorXMin - 1 || wx === site.doorXMax + 1))
      )

      if (isWallEdge && !isDoorwayOpening) {
        chunk.setLocal(lx, floorY, lz, crackedConcreteId || concreteId)
        for (let y = floorY + 1; y <= roofTopY; y++) {
          let wallBlock = concreteId
          if (isDoorJamb && y <= floorY + 4) {
            wallBlock = ((y - floorY) & 1) === 1 ? (hazardStripeId || bricksId) : (rustedMetalId || concreteId)
          } else if (y === floorY + 1) {
            // Caution hazard band along substation lower walls with weathered cracks/breaks
            const brk = this.hash2D(wx, wz, 9601)
            wallBlock = brk < 0.78 ? (hazardStripeId || bricksId) : (crackedConcreteId || concreteId)
          } else if (y === floorY + 5 || y === floorY + 6) {
            const bandRoll = this.hash2D(wx + y * 3, wz - y * 5, 9602)
            wallBlock = bandRoll < 0.36 ? (rustedMetalId || bricksId) : bandRoll < 0.72 ? bricksId : (crackedConcreteId || concreteId)
          } else {
            const wallRoll = this.hash2D(wx + y * 7, wz + y * 11, 9603)
            wallBlock = wallRoll < 0.44 ? (crackedConcreteId || concreteId) : wallRoll < 0.64 ? bricksId : concreteId
          }
          chunk.setLocal(lx, y, lz, wallBlock)
        }
        return
      }

      if (isDoorwayOpening) {
        chunk.setLocal(lx, floorY, lz, hazardStripeId || concreteId)
        chunk.setLocal(lx, floorY + 5, lz, hazardStripeId || bricksId)
        for (let y = floorY + 6; y <= roofTopY; y++) {
          chunk.setLocal(lx, y, lz, (y === floorY + 6) ? (rustedMetalId || concreteId) : (crackedConcreteId || concreteId))
        }
        chunk.setLocal(lx, ceilY, lz, powerCeilId)
        return
      }

      // Dilapidated electrical substation floor: cracked concrete, bolted steel pads, hazard warning ring & coolant leaks
      const calDx = Math.abs(wx - px)
      const calDz = Math.abs(wz - pz)
      const isLeakPuddle =
        !onDoorAisle &&
        (((rx === 4 || rx === 5) && (rz === 15 || rz === 16)) ||
         ((rx === 16 || rx === 17) && (rz === 4 || rz === 5)))

      let floorBlock = concreteId
      if (isLeakPuddle && waterId) {
        floorBlock = waterId
      } else if (calDx <= 1 && calDz <= 1) {
        floorBlock = rustedMetalId || concreteId
      } else if (Math.max(calDx, calDz) === 2) {
        const chip = this.hash2D(wx, wz, 9604)
        floorBlock = chip < 0.84 ? (hazardStripeId || concreteId) : (crackedConcreteId || concreteId)
      } else {
        const flRoll = this.hash2D(wx, wz, 9605)
        if (flRoll < 0.50) floorBlock = crackedConcreteId || concreteId
        else if (flRoll < 0.60) floorBlock = rustedMetalId || concreteId
      }
      chunk.setLocal(lx, floorY, lz, floorBlock)

      // Dilapidated ceiling with exposed girder beams, emergency red strobes, and failing white fixtures
      const isEmergencyRed =
        (rx === 3 || rx === maxRx - 3) && (rz === 3 || rz === maxRz - 3)
      const isMainFixture =
        ((rx === 7 || rx === maxRx - 7) && (rz === 7 || rz === maxRz - 7)) ||
        (wx === px && wz === pz - 1)
      const hasLight = isEmergencyRed || isMainFixture
      const ceilDecay = this.hash2D(wx, wz, 9607)
      let ceilBlock = powerCeilId
      if (isEmergencyRed && rLight) ceilBlock = rLight
      else if (isMainFixture) ceilBlock = yLight
      else if (rx === 6 || rx === maxRx - 6) ceilBlock = rustedMetalId || powerCeilId
      else if (ceilDecay < 0.16) ceilBlock = bricksId
      else if (ceilDecay < 0.28) ceilBlock = crackedConcreteId || concreteId

      chunk.setLocal(lx, ceilY, lz, ceilBlock)
      for (let y = ceilY + 1; y <= roofTopY; y++) {
        chunk.setLocal(lx, y, lz, concreteId)
      }

      // Heavy overhead conduit runs + leaky drip stubs above coolant puddles
      let hasOverheadPipe = false
      const pipeRow = rz === 4 || rz === maxRz - 4 || rx === 4 || rx === maxRx - 4
      if (pipeRow && rx >= 1 && rx <= maxRx - 1 && rz >= 1 && rz <= maxRz - 1) {
        const py = ceilY - 2
        chunk.setLocal(lx, py, lz, pipeId)
        chunk.setMetaLocal(lx, py, lz, (rz === 4 || rz === maxRz - 4) ? 1 : 2)
        hasOverheadPipe = true
        if ((rx === 4 && rz === 15) || (rx === 16 && rz === 5)) {
          chunk.setLocal(lx, ceilY - 1, lz, pipeId)
          chunk.setMetaLocal(lx, ceilY - 1, lz, 0)
          chunk.setLocal(lx, ceilY - 3, lz, pipeId)
          chunk.setMetaLocal(lx, ceilY - 3, lz, 0)
        }
      } else if ((rz === 7 || rz === maxRz - 7) && rx >= 2 && rx <= maxRx - 2 && this.hash2D(wx, wz, 9609) < 0.72) {
        chunk.setLocal(lx, ceilY - 1, lz, pipeId)
        chunk.setMetaLocal(lx, ceilY - 1, lz, 1)
        hasOverheadPipe = true
      }

      let placedFloorFeature = isLeakPuddle
      const nearCalibrator = calDx <= 2 && calDz <= 2
      const inCalibratorStamp = wx >= px - 1 && wx <= px + 1 && (wz === pz || wz === pz + 1)
      const inTransformerCore =
        ((rx === 2 || rx === 3) && (rz >= 2 && rz <= 4)) ||
        ((rx === maxRx - 3 || rx === maxRx - 2) && (rz >= 2 && rz <= 4)) ||
        ((rx === 2 || rx === 3) && (rz >= maxRz - 4 && rz <= maxRz - 2)) ||
        ((rx === maxRx - 3 || rx === maxRx - 2) && (rz >= maxRz - 4 && rz <= maxRz - 2))

      if (inCalibratorStamp) {
        // Stamped via editable 'power_calibrator_bay' structure after column pass
        placedFloorFeature = true
      } else if ((rx === 1 || rx === maxRx - 1) && (rz === 1 || rz === maxRz - 1)) {
        // Heavy corner conduit risers anchored in hazard-striped bases
        chunk.setLocal(lx, floorY + 1, lz, hazardStripeId || rustedMetalId || concreteId)
        for (let y = floorY + 2; y <= ceilY - 2; y++) {
          chunk.setLocal(lx, y, lz, pipeId)
          chunk.setMetaLocal(lx, y, lz, 0)
        }
        placedFloorFeature = true
      } else if (!onDoorAisle && !nearCalibrator && !isLeakPuddle) {
        if (inTransformerCore) {
          // Stamped via editable 'power_transformer' structure after column pass
          placedFloorFeature = true
        } else if ((rx === 6 && rz === 3) || (rx === maxRx - 6 && rz === maxRz - 3)) {
          // Substation repair workbenches
          chunk.setLocal(lx, floorY + 1, lz, workstationId)
          chunk.setMetaLocal(lx, floorY + 1, lz, rz < 10 ? 0 : 2)
          placedFloorFeature = true
        } else if ((rx === 6 && rz === maxRz - 5)) {
          // Single weathered diagnostic terminal + chair
          chunk.setLocal(lx, floorY + 1, lz, deskId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 1)
          chunk.setLocal(lx, floorY + 2, lz, computerId)
          chunk.setMetaLocal(lx, floorY + 2, lz, 1)
          placedFloorFeature = true
        } else if (rx === 7 && rz === maxRz - 5) {
          chunk.setLocal(lx, floorY + 1, lz, chairId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 3)
          placedFloorFeature = true
        } else if (rx === maxRx - 5 && (rz === 6 || rz === 7)) {
          // Relay telemetry rack pair
          const stackH = rz === 6 ? 3 : 2
          for (let h = 0; h < stackH; h++) {
            chunk.setLocal(lx, floorY + 1 + h, lz, serverRackId)
            chunk.setMetaLocal(lx, floorY + 1 + h, lz, 1)
          }
          placedFloorFeature = true
        } else if (
          ((rx === 1 || rx === maxRx - 1) && (rz === 7 || rz === maxRz - 7)) ||
          ((rx === 7 || rx === maxRx - 7) && (rz === 1 || rz === maxRz - 1))
        ) {
          // Fallen masonry rubble & corroded scrap drums
          const rubRoll = this.hash2D(wx, wz, 9621)
          if (rubRoll < 0.72) {
            chunk.setLocal(lx, floorY + 1, lz, rubRoll < 0.35 ? (crackedConcreteId || concreteId) : rubRoll < 0.55 ? (rustedMetalId || concreteId) : (hazardStripeId || bricksId))
            if (rubRoll < 0.24) {
              chunk.setLocal(lx, floorY + 2, lz, crackedConcreteId || concreteId)
            }
            placedFloorFeature = true
          }
        } else if ((rx === 1 || rx === maxRx - 1) && (rz === 5 || rz === maxRz - 5)) {
          // Wall-adjacent corroded conduit columns
          for (let py = floorY + 1; py <= ceilY - 2; py++) {
            chunk.setLocal(lx, py, lz, py === floorY + 1 ? (rustedMetalId || pipeId) : pipeId)
            if (py > floorY + 1) chunk.setMetaLocal(lx, py, lz, 0)
          }
          placedFloorFeature = true
        }
      }

      // Dense frayed ceiling wiring drooping from substation ceiling
      if (!hasLight && !hasOverheadPipe && rx >= 1 && rx <= maxRx - 1 && rz >= 1 && rz <= maxRz - 1) {
        const wireZone = !nearCalibrator && !placedFloorFeature
        if (wireZone && this.hash2D(wx, wz, 9501) < 0.42) {
          chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
          if (!onDoorAisle && this.hash2D(wx, wz, 9502) < 0.46) {
            chunk.setLocal(lx, ceilY - 2, lz, hangingWiresId)
          }
        }
      }
      return
    }

    chunk.setLocal(lx, floorY, lz, concreteId)

    if (isWallEdge && !isDoorwayOpening) {
      for (let y = floorY + 1; y <= roofTopY; y++) {
        chunk.setLocal(lx, y, lz, (y === floorY + 1 || y === floorY + 5) ? bricksId : concreteId)
      }
      return
    }

    if (isDoorwayOpening) {
      for (let y = floorY + 5; y <= roofTopY; y++) {
        chunk.setLocal(lx, y, lz, concreteId)
      }
      chunk.setLocal(lx, ceilY, lz, powerCeilId)
      return
    }

    const hasLight = ((rx - 4) % 6 === 0 && (rz - 4) % 6 === 0) && rx > 1 && rx < maxRx - 1 && rz > 1 && rz < maxRz - 1
    chunk.setLocal(lx, ceilY, lz, hasLight ? yLight : powerCeilId)
    for (let y = ceilY + 1; y <= roofTopY; y++) {
      chunk.setLocal(lx, y, lz, concreteId)
    }

    // Messy overhead cable trays / industrial pipes
    let hasOverheadPipe = false
    const pipeRow = rz === 4 || rz === maxRz - 4 || rx === 4 || rx === maxRx - 4
    if (pipeRow && rx >= 1 && rx <= maxRx - 1 && rz >= 1 && rz <= maxRz - 1) {
      const py = ceilY - 2
      chunk.setLocal(lx, py, lz, pipeId)
      chunk.setMetaLocal(lx, py, lz, (rz === 4 || rz === maxRz - 4) ? 1 : 2)
      hasOverheadPipe = true
    }

    let placedFloorFeature = false

    if (site.biome === 'server_room') {
      // Keep doorway aisles & immediate approach to the floppy console clear
      const nearConsole = Math.abs(wx - site.consoleX) <= 1 && Math.abs(wz - site.consoleZ) <= 1

      if ((wx === site.consoleX && wz === site.consoleZ) || (wx === site.consoleX && wz === site.consoleZ + (site.consoleFacing === 0 ? -1 : 1))) {
        // Stamped via editable 'server_console_bay' structure after column pass
        placedFloorFeature = true
      } else if (!onDoorAisle && !nearConsole && rx >= 2 && rx <= maxRx - 2 && rz >= 2 && rz <= maxRz - 2) {
        // Dense messy server rack banks (x=2,3, 6, 13, 16,17 rows with broken gaps)
        const rackCol = rx === 2 || rx === 5 || rx === 6 || rx === 13 || rx === 14 || rx === 17
        const gapRoll = this.hash2D(wx, wz, 9301)
        if (rackCol && rz !== 9 && rz !== 10 && gapRoll < 0.78) {
          const stackH = gapRoll < 0.25 ? 2 : 3
          const rackFacing = rx < 10 ? 3 : 1
          for (let h = 0; h < stackH; h++) {
            chunk.setLocal(lx, floorY + 1 + h, lz, serverRackId)
            chunk.setMetaLocal(lx, floorY + 1 + h, lz, rackFacing)
          }
          placedFloorFeature = true
        } else if (rx === 3 && (rz === 3 || rz === 16)) {
          // Messy sysadmin desk + CRT computer
          chunk.setLocal(lx, floorY + 1, lz, deskId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 1)
          chunk.setLocal(lx, floorY + 2, lz, computerId)
          chunk.setMetaLocal(lx, floorY + 2, lz, 1)
          placedFloorFeature = true
        } else if (rx === 4 && (rz === 3 || rz === 16)) {
          chunk.setLocal(lx, floorY + 1, lz, chairId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 3)
          placedFloorFeature = true
        } else if (rx === 16 && rz === 16) {
          chunk.setLocal(lx, floorY + 1, lz, deskId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 3)
          chunk.setLocal(lx, floorY + 2, lz, computerId)
          chunk.setMetaLocal(lx, floorY + 2, lz, 3)
          placedFloorFeature = true
        } else if (rx === 15 && rz === 16) {
          chunk.setLocal(lx, floorY + 1, lz, chairId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 1)
          placedFloorFeature = true
        }
      }
    } else {
      // 'control_panel' room: perimeter server racks + operator workstations + center command console hub
      const px = site.panelX
      const pz = site.panelZ

      if (wx >= px - 1 && wx <= px + 1 && (wz === pz || wz === pz + 1)) {
        // Stamped via editable 'control_command_hub' structure after column pass
        placedFloorFeature = true
      } else if (!onDoorAisle) {
        // Perimeter server rack clusters framing the room
        const inPerimeterBand = (rx === 2 || rx === maxRx - 2 || rz === 2 || rz === maxRz - 2) &&
          rx >= 2 && rx <= maxRx - 2 && rz >= 2 && rz <= maxRz - 2
        if (inPerimeterBand && this.hash2D(wx, wz, 9401) < 0.72) {
          const facing = rx === 2 ? 3 : rx === maxRx - 2 ? 1 : rz === 2 ? 0 : 2
          const stackH = this.hash2D(wx, wz, 9402) < 0.45 ? 3 : 2
          for (let h = 0; h < stackH; h++) {
            chunk.setLocal(lx, floorY + 1 + h, lz, serverRackId)
            chunk.setMetaLocal(lx, floorY + 1 + h, lz, facing)
          }
          placedFloorFeature = true
        } else if ((rx === 5 || rx === maxRx - 5) && (rz === 5 || rz === maxRz - 5)) {
          const f = rx < 10 ? 1 : 3
          chunk.setLocal(lx, floorY + 1, lz, deskId)
          chunk.setMetaLocal(lx, floorY + 1, lz, f)
          chunk.setLocal(lx, floorY + 2, lz, computerId)
          chunk.setMetaLocal(lx, floorY + 2, lz, f)
          placedFloorFeature = true
        } else if ((rx === 6 || rx === maxRx - 6) && (rz === 5 || rz === maxRz - 5)) {
          chunk.setLocal(lx, floorY + 1, lz, chairId)
          chunk.setMetaLocal(lx, floorY + 1, lz, rx < 10 ? 3 : 1)
          placedFloorFeature = true
        }
      }
    }

    // Messy dense ceiling wires hanging down throughout server & control rooms
    if (!hasLight && !hasOverheadPipe && rx >= 1 && rx <= maxRx - 1 && rz >= 1 && rz <= maxRz - 1) {
      const wireChance = site.biome === 'server_room' ? 0.30 : 0.16
      const nearConsole = site.biome === 'server_room'
        ? Math.abs(wx - site.consoleX) <= 1 && Math.abs(wz - site.consoleZ) <= 1
        : Math.abs(wx - site.panelX) <= 1 && Math.abs(wz - site.panelZ) <= 1
      if (!nearConsole && !placedFloorFeature && this.hash2D(wx, wz, 9501) < wireChance) {
        chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
      }
    }
  }

  // UNIFIED DATA-DRIVEN LOOT SEEDING
  seedContainerFromLootTable(lootTableId, wx, wy, wz, salt = 0) {
    const tbl = Registry.getLootTable(lootTableId)
    if (!tbl) return
    const key = this.containerKey(wx, wy, wz)
    const flag = `${tbl.flagPrefix || lootTableId}:${key}`
    if (this.containers.has(key) || this.populatedOutposts.has(flag)) return
    this.populatedOutposts.add(flag)

    const slotCap = Math.max(1, Number(tbl.slots) || 8)
    const slots = new Array(slotCap).fill(null)

    if (tbl.mode === 'multi_slot_roll') {
      const base = Number(tbl.slotCountBase) || 1
      const span = Math.max(1, Number(tbl.slotCountSpan) || 1)
      const countSeed = Number(tbl.slotCountHashSeed) || 9761
      const itemSeed = Number(tbl.itemHashSeed) || 9763
      const minC = Number(tbl.minCount) || 1
      const maxC = Math.max(minC, Number(tbl.maxCount) || minC)
      const slotCount = Math.min(slotCap, base + Math.floor(this.hash2D(wx + salt, wz - salt, countSeed) * span))
      for (let i = 0; i < slotCount; i++) {
        const r = this.hash2D(wx + i * 17 + salt, wz - i * 23, itemSeed + i)
        const count = minC + Math.floor(r * (maxC - minC + 1))
        slots[i] = { id: tbl.itemId, count }
      }
      this.setContainerSlots(wx, wy, wz, slots, slotCap)
      return
    }

    const maxPopulated = Math.min(slotCap, Number(tbl.maxPopulatedSlots) || slotCap)
    const rolls = Array.isArray(tbl.rolls) ? tbl.rolls : []
    const defaultHashSeed = Number(tbl.hashSeed) || 8801
    const defaultCountSeed = Number(tbl.countHashSeed) || 8833
    let idx = 0

    for (let i = 0; i < rolls.length && idx < maxPopulated; i++) {
      const roll = rolls[i]
      if (!roll?.id) continue
      const ox = Number(roll.offsetX) || i * (roll.hashSeed ? 11 : 7)
      const oz = Number(roll.offsetZ) || -i * (roll.hashSeed ? 13 : 11)
      const seedVal = roll.hashSeed !== undefined ? (Number(roll.hashSeed) + (roll.forceOnSalt !== undefined ? salt : 0)) : (defaultHashSeed + salt)
      const r = this.hash2D(wx + ox, wz + oz, seedVal)
      const forced = roll.forceOnSalt !== undefined && salt === roll.forceOnSalt
      if (!forced && r > (Number(roll.chance) ?? 1)) continue

      let count = 1
      if (roll.countChance !== undefined) {
        const cox = Number(roll.countOffsetX) || 0
        const coz = Number(roll.countOffsetZ) || 0
        const cSeed = (Number(roll.countHashSeed) || defaultCountSeed) + salt
        count = (Number(roll.min) || 1) + (this.hash2D(wx + cox, wz + coz, cSeed) < Number(roll.countChance) ? 1 : 0)
      } else {
        const minC = Number(roll.min) || 1
        const maxC = Math.max(minC, Number(roll.max) || minC)
        if (maxC > minC) {
          const cox = roll.countOffsetX !== undefined ? Number(roll.countOffsetX) : -i * 5
          const coz = roll.countOffsetZ !== undefined ? Number(roll.countOffsetZ) : i * 11
          const cSeed = roll.countHashSeed !== undefined ? (Number(roll.countHashSeed) + salt) : (defaultCountSeed + salt)
          const r2 = this.hash2D(wx + cox, wz + coz, cSeed)
          count = minC + Math.floor(r2 * (maxC - minC + 1))
        } else {
          count = minC
        }
      }

      const entry = { id: roll.id, count }
      if (roll.chargeSpan !== undefined) {
        entry.charge = (Number(roll.chargeMin) || 0) + Math.floor(r * Number(roll.chargeSpan))
      } else if (roll.charge !== undefined) {
        entry.charge = roll.charge
      }
      slots[idx++] = entry
    }

    if (idx === 0 && Array.isArray(tbl.fallback)) {
      for (let i = 0; i < tbl.fallback.length; i++) {
        const fb = tbl.fallback[i]
        const slotIdx = Number.isFinite(fb?.slot) ? fb.slot : i
        if (slotIdx >= 0 && slotIdx < slotCap && fb?.id) {
          const entry = { id: fb.id, count: Number(fb.count) || 1 }
          if (fb.charge !== undefined) entry.charge = fb.charge
          slots[slotIdx] = entry
        }
      }
    }
    this.setContainerSlots(wx, wy, wz, slots, slotCap)
  }

  seedArmoryAmmoBoxLoot(wx, wy, wz, salt = 0) {
    this.seedContainerFromLootTable('armory_ammo_box', wx, wy, wz, salt)
  }

  seedArmoryChestLoot(wx, wy, wz, salt = 0) {
    this.seedContainerFromLootTable('armory_chest', wx, wy, wz, salt)
  }

  _stampAndSeedArmoryStructure(chunk, structureDef, ax, ay, az, rot = 0, chestSalt = 0) {
    if (!structureDef?.blocks || !structureDef?.palette) return
    this.stampStructureInChunk(chunk, structureDef, ax, ay, az, rot)
    const [W = 1, , D = 1] = structureDef.size || [1, 1, 1]
    const r = rot & 3
    const cStartX = chunk.cx * CHUNK_WIDTH
    const cStartZ = chunk.cz * CHUNK_DEPTH
    const cEndX = cStartX + CHUNK_WIDTH - 1
    const cEndZ = cStartZ + CHUNK_DEPTH - 1

    for (const entry of structureDef.blocks) {
      const pal = structureDef.palette[entry.key]
      if (!pal) continue
      const blockName = pal.block ?? pal.id
      if (blockName !== 'ammo_box' && blockName !== 'chest') continue
      const [px, py, pz] = entry.pos
      let rx = px
      let rz = pz
      if (r === 1) {
        rx = D - 1 - pz
        rz = px
      } else if (r === 2) {
        rx = W - 1 - px
        rz = D - 1 - pz
      } else if (r === 3) {
        rx = pz
        rz = W - 1 - px
      }
      const wx = ax + rx
      const wy = ay + py
      const wz = az + rz
      if (wx < cStartX || wx > cEndX || wz < cStartZ || wz > cEndZ) continue
      if (blockName === 'ammo_box') {
        this.seedArmoryAmmoBoxLoot(wx, wy, wz, chestSalt)
      } else {
        this.seedArmoryChestLoot(wx, wy, wz, chestSalt)
      }
    }
  }

  _getArmorySurroundingMaterials(wx, wz, site, ids, biomeCache = null) {
    let probeX = wx
    let probeZ = wz
    const rx = wx - site.minX
    const rz = wz - site.minZ
    const maxRx = site.maxX - site.minX
    const maxRz = site.maxZ - site.minZ
    if (rx <= 1) probeX = site.minX - 4
    else if (rx >= maxRx - 1) probeX = site.maxX + 4
    if (rz <= 1) probeZ = site.minZ - 4
    else if (rz >= maxRz - 1) probeZ = site.maxZ + 4
    const outerBiome = this.getBiomeCached(probeX, probeZ, biomeCache)
    const pal = Registry.getBiomeDef(outerBiome)?.surroundingPalette
    const wall = pal?.wall ? (Registry.getBlockNum(pal.wall) || ids.yWall) : ids.yWall
    const floor = pal?.floor ? (Registry.getBlockNum(pal.floor) || ids.yFloor) : ids.yFloor
    return { wall, floor }
  }

  generateArmoryRoomColumn(chunk, lx, lz, wx, wz, site, ids, biomeCache = null) {
    const {
      stoneId, concreteId, bricksId, powerCeilId, pipeId, yLight, rLight,
      hazardStripeId, crackedConcreteId, rustedMetalId, hangingWiresId,
    } = ids

    const floorY = this.floorY
    const dy = this.floorOffset
    const roofTopY = this.roofTopY
    const ceilY = 10 + dy
    const rx = wx - site.minX
    const rz = wz - site.minZ
    const maxRx = site.maxX - site.minX
    const maxRz = site.maxZ - site.minZ

    for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)

    const inDoorX = wx >= site.doorXMin && wx <= site.doorXMax
    const inDoorZ = wz >= site.doorZMin && wz <= site.doorZMax
    const isWallEdge = rx === 0 || rx === maxRx || rz === 0 || rz === maxRz
    const isDoorwayOpening = ((rx === 0 || rx === maxRx) && inDoorZ) || ((rz === 0 || rz === maxRz) && inDoorX)
    const onDoorAisle = inDoorX || inDoorZ
    const surround = this._getArmorySurroundingMaterials(wx, wz, site, ids, biomeCache)

    const isDoorJamb = isWallEdge && !isDoorwayOpening && (
      ((rx === 0 || rx === maxRx) && (wz === site.doorZMin - 1 || wz === site.doorZMax + 1)) ||
      ((rz === 0 || rz === maxRz) && (wx === site.doorXMin - 1 || wx === site.doorXMax + 1))
    )

    if (isWallEdge && !isDoorwayOpening) {
      chunk.setLocal(lx, floorY, lz, surround.floor || concreteId)
      const isCorner = (rx <= 1 || rx >= maxRx - 1) && (rz <= 1 || rz >= maxRz - 1)
      const outerBlend = this.hash2D(wx, wz, 9711)
      for (let y = floorY + 1; y <= roofTopY; y++) {
        let wallBlock = concreteId
        if (isDoorJamb && y <= floorY + 4) {
          wallBlock = ((y - floorY) & 1) === 1 ? (hazardStripeId || bricksId) : (rustedMetalId || concreteId)
        } else if (y >= ceilY - 1 || isCorner) {
          wallBlock = outerBlend < 0.72 ? surround.wall : (crackedConcreteId || concreteId)
        } else if (y === floorY + 1) {
          wallBlock = outerBlend < 0.65 ? (hazardStripeId || bricksId) : (crackedConcreteId || surround.wall)
        } else if (y === floorY + 5) {
          wallBlock = outerBlend < 0.50 ? bricksId : surround.wall
        } else {
          wallBlock = outerBlend < 0.42 ? surround.wall : outerBlend < 0.75 ? (crackedConcreteId || concreteId) : (rustedMetalId || concreteId)
        }
        chunk.setLocal(lx, y, lz, wallBlock)
      }
      return
    }

    if (isDoorwayOpening) {
      chunk.setLocal(lx, floorY, lz, hazardStripeId || surround.floor || concreteId)
      chunk.setLocal(lx, floorY + 5, lz, hazardStripeId || bricksId)
      for (let y = floorY + 6; y <= roofTopY; y++) {
        chunk.setLocal(lx, y, lz, y === floorY + 6 ? (rustedMetalId || surround.wall) : surround.wall)
      }
      chunk.setLocal(lx, ceilY, lz, powerCeilId)
      return
    }

    // Industrial armory floor blended with cracked concrete, rusted metal pads & hazard safety bands
    let floorBlock = concreteId
    if (rx === 1 || rx === maxRx - 1 || rz === 1 || rz === maxRz - 1) {
      const edgeHash = this.hash2D(wx, wz, 9717)
      floorBlock = edgeHash < 0.28 ? surround.floor : (crackedConcreteId || concreteId)
    } else if (Math.abs(wx - site.cx) === 2 && Math.abs(wz - site.cz) === 2) {
      floorBlock = hazardStripeId || concreteId
    } else if ((rx >= 2 && rx <= 6 && rz >= 2 && rz <= 3) || (rx >= 12 && rx <= 16 && rz >= 2 && rz <= 3) ||
               (rx >= 2 && rx <= 5 && rz >= 15 && rz <= 16) || (rx >= 12 && rx <= 16 && rz >= 15 && rz <= 16)) {
      floorBlock = rustedMetalId || concreteId
    } else if (this.hash2D(wx, wz, 9719) < 0.44) {
      floorBlock = crackedConcreteId || concreteId
    }
    chunk.setLocal(lx, floorY, lz, floorBlock)

    // Power-station style ceiling grid with flashing lights & industrial cross girders
    const isLight =
      ((rx === 5 || rx === maxRx - 5) && (rz === 5 || rz === maxRz - 5)) ||
      (rx === 9 && rz === 9)
    const isGirder = rx === 7 || rx === maxRx - 7 || rz === 7 || rz === maxRz - 7
    chunk.setLocal(lx, ceilY, lz, isLight ? (rLight || yLight) : isGirder ? (rustedMetalId || powerCeilId) : powerCeilId)
    for (let y = ceilY + 1; y <= roofTopY; y++) {
      chunk.setLocal(lx, y, lz, surround.wall)
    }

    // Overhead conduit pipes & sparse hanging wires
    if ((rz === 4 || rz === maxRz - 4) && rx >= 2 && rx <= maxRx - 2) {
      chunk.setLocal(lx, ceilY - 1, lz, pipeId)
      chunk.setMetaLocal(lx, ceilY - 1, lz, 1)
    } else if ((rx === 4 || rx === maxRx - 4) && rz >= 2 && rz <= maxRz - 2) {
      chunk.setLocal(lx, ceilY - 1, lz, pipeId)
      chunk.setMetaLocal(lx, ceilY - 1, lz, 2)
    } else if (!isLight && !onDoorAisle && hangingWiresId && rx >= 2 && rx <= maxRx - 2 && rz >= 2 && rz <= maxRz - 2) {
      if (this.hash2D(wx, wz, 9723) < 0.14) {
        chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
      }
    }
  }

  stampArmorySiteStructuresInChunk(chunk) {
    if ((this.dimension !== 'main' && this.dimension !== 'lockdown') || this.seed === DEV_SEED || this.armorySites.length === 0) return
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const propY = this.floorY + 1

    const weaponRack = Registry.getStructure('armory_weapon_rack')
    const ammoDepot = Registry.getStructure('armory_ammo_depot')
    const supplyBench = Registry.getStructure('armory_supply_bench')
    const securityPost = Registry.getStructure('armory_security_post')
    if (!weaponRack && !ammoDepot && !supplyBench && !securityPost) return

    for (let i = 0; i < this.armorySites.length; i++) {
      const site = this.armorySites[i]
      if (site.maxX < startX || site.minX > endX || site.maxZ < startZ || site.minZ > endZ) continue
      this._stampAndSeedArmoryStructure(chunk, weaponRack, site.minX + 2, propY, site.minZ + 2, 0, 11)
      this._stampAndSeedArmoryStructure(chunk, ammoDepot, site.maxX - 5, propY, site.minZ + 2, 0, 0)
      this._stampAndSeedArmoryStructure(chunk, supplyBench, site.minX + 2, propY, site.maxZ - 3, 2, 1)
      this._stampAndSeedArmoryStructure(chunk, securityPost, site.maxX - 6, propY, site.maxZ - 3, 2, 2)

      // Guaranteed Armory field note (paper_note 22: CAGE COUNT) on the central floor
      const paperNoteId = Registry.getBlockNum('paper_note') || 0
      const cxMid = Math.floor((site.minX + site.maxX) / 2)
      const czMid = Math.floor((site.minZ + site.maxZ) / 2)
      if (paperNoteId > 0 && cxMid >= startX && cxMid <= endX && czMid >= startZ && czMid <= endZ) {
        const lx = cxMid - startX
        const lz = czMid - startZ
        if (chunk.getLocal(lx, propY, lz) === 0) {
          chunk.setLocal(lx, propY, lz, paperNoteId)
          chunk.setMetaLocal(lx, propY, lz, 0 | ((22 & 63) << 2))
        }
      }
    }
  }

  carveArmoryDoorApproachesForChunk(chunk, ids) {
    if (this.armorySites.length === 0) return
    const startX = chunk.cx * CHUNK_WIDTH
    const endX = startX + CHUNK_WIDTH - 1
    const startZ = chunk.cz * CHUNK_DEPTH
    const endZ = startZ + CHUNK_DEPTH - 1
    const floorY = this.floorY

    const pad = 3
    for (let i = 0; i < this.armorySites.length; i++) {
      const s = this.armorySites[i]
      if (s.maxX + pad < startX || s.minX - pad > endX || s.maxZ + pad < startZ || s.minZ - pad > endZ) {
        continue
      }

      const mouths = [
        { x0: s.minX - 2, x1: s.minX - 1, z0: s.doorZMin, z1: s.doorZMax },
        { x0: s.maxX + 1, x1: s.maxX + 2, z0: s.doorZMin, z1: s.doorZMax },
        { x0: s.doorXMin, x1: s.doorXMax, z0: s.minZ - 2, z1: s.minZ - 1 },
        { x0: s.doorXMin, x1: s.doorXMax, z0: s.maxZ + 1, z1: s.maxZ + 2 },
      ]

      for (const m of mouths) {
        const cx0 = Math.max(startX, m.x0)
        const cx1 = Math.min(endX, m.x1)
        const cz0 = Math.max(startZ, m.z0)
        const cz1 = Math.min(endZ, m.z1)
        if (cx0 > cx1 || cz0 > cz1) continue
        for (let wx = cx0; wx <= cx1; wx++) {
          for (let wz = cz0; wz <= cz1; wz++) {
            if (this.isSpawnRoomColumn(wx, wz) || this.getTechSiteAt(wx, wz) || this.getArmorySiteAt(wx, wz)) continue
            const lx = wx - startX
            const lz = wz - startZ
            for (let y = 0; y < floorY; y++) {
              if (chunk.getLocal(lx, y, lz) === 0) chunk.setLocal(lx, y, lz, ids.stoneId)
            }
            if (chunk.getLocal(lx, floorY, lz) === 0) chunk.setLocal(lx, floorY, lz, ids.concreteId)
            for (let y = floorY + 1; y <= floorY + 4; y++) {
              chunk.setLocal(lx, y, lz, 0)
              chunk.setMetaLocal(lx, y, lz, 0)
            }
          }
        }
      }
    }
  }

  // Ensures the 2-block exterior threshold right outside tech room doorways is always passable
  carveTechDoorApproachesForChunk(chunk, ids) {
    if (this.techSites.length === 0) return
    const startX = chunk.cx * CHUNK_WIDTH
    const endX = startX + CHUNK_WIDTH - 1
    const startZ = chunk.cz * CHUNK_DEPTH
    const endZ = startZ + CHUNK_DEPTH - 1
    const floorY = this.floorY

    const pad = 3
    for (let i = 0; i < this.techSites.length; i++) {
      const s = this.techSites[i]
      if (s.maxX + pad < startX || s.minX - pad > endX || s.maxZ + pad < startZ || s.minZ - pad > endZ) {
        continue
      }

      const mouths = [
        { x0: s.minX - 2, x1: s.minX - 1, z0: s.doorZMin, z1: s.doorZMax },
        { x0: s.maxX + 1, x1: s.maxX + 2, z0: s.doorZMin, z1: s.doorZMax },
        { x0: s.doorXMin, x1: s.doorXMax, z0: s.minZ - 2, z1: s.minZ - 1 },
        { x0: s.doorXMin, x1: s.doorXMax, z0: s.maxZ + 1, z1: s.maxZ + 2 },
      ]

      for (const m of mouths) {
        const cx0 = Math.max(startX, m.x0)
        const cx1 = Math.min(endX, m.x1)
        const cz0 = Math.max(startZ, m.z0)
        const cz1 = Math.min(endZ, m.z1)
        if (cx0 > cx1 || cz0 > cz1) continue
        for (let wx = cx0; wx <= cx1; wx++) {
          for (let wz = cz0; wz <= cz1; wz++) {
            if (this.isSpawnRoomColumn(wx, wz) || this.getTechSiteAt(wx, wz)) continue
            const lx = wx - startX
            const lz = wz - startZ
            for (let y = 0; y < floorY; y++) {
              if (chunk.getLocal(lx, y, lz) === 0) chunk.setLocal(lx, y, lz, ids.stoneId)
            }
            if (chunk.getLocal(lx, floorY, lz) === 0) chunk.setLocal(lx, floorY, lz, ids.concreteId)
            for (let y = floorY + 1; y <= floorY + 4; y++) {
              chunk.setLocal(lx, y, lz, 0)
              chunk.setMetaLocal(lx, y, lz, 0)
            }
          }
        }
      }
    }
  }

  // INFINITE SUBURBIA ("suburb") BIOME
  getSuburbNeighborhood(lotX, lotZ) {
    const wxShift = Math.round(Math.sin(lotZ * 0.42 + 0.7) * 0.65)
    const wzShift = Math.round(Math.cos(lotX * 0.42 - 0.5) * 0.65)
    const nX = Math.floor((lotX + wxShift) / 3)
    const nZ = Math.floor((lotZ + wzShift) / 3)
    const r = this.hash2D(nX, nZ, 2089)
    if (r < 0.34) return 'pastel_lane'
    if (r < 0.60) return 'oakwood_ave'
    if (r < 0.80) return 'overgrown_court'
    return 'commercial_strip'
  }

  _mapSuburbFacing(canonicalFacing, orient, mirror) {
    let f = canonicalFacing & 3
    if (mirror && (f & 1)) f ^= 2
    if (orient === 1) f ^= 3
    return f
  }

  getSuburbLotSpec(lotX, lotZ, ids, biomeCache = null) {
    const CELL = 33
    const ox = lotX * CELL
    const oz = lotZ * CELL
    const neighborhood = this.getSuburbNeighborhood(lotX, lotZ)
    const wholeLotSuburb =
      this.dimension === 'hell' ||
      (
        this.getBiomeCached(ox + 19, oz + 19, biomeCache) === 'suburb' &&
        this.getBiomeCached(ox + 9, oz + 9, biomeCache) === 'suburb' &&
        this.getBiomeCached(ox + 30, oz + 9, biomeCache) === 'suburb' &&
        this.getBiomeCached(ox + 9, oz + 30, biomeCache) === 'suburb' &&
        this.getBiomeCached(ox + 30, oz + 30, biomeCache) === 'suburb'
      )

    if (!wholeLotSuburb) {
      const features = []
      const treeChance = neighborhood === 'overgrown_court' ? 0.88 : 0.72
      const treeRoll = this.hash2D(lotX, lotZ, 2161)
      if (treeRoll < treeChance) {
        const tx = 12 + Math.floor(this.hash2D(lotX, lotZ, 2167) * 16)
        const tz = 12 + Math.floor(this.hash2D(lotX, lotZ, 2171) * 16)
        const trunkH = neighborhood === 'overgrown_court'
          ? (this.hash2D(lotX, lotZ, 2173) < 0.5 ? 3 : 4)
          : (this.hash2D(lotX, lotZ, 2173) < 0.5 ? 2 : 3)
        features.push({ kind: 'tree', x: tx, z: tz, trunkH })
      }
      if (this.hash2D(lotX, lotZ, 2179) < (neighborhood === 'overgrown_court' ? 0.65 : 0.45)) {
        const tx2 = 12 + Math.floor(this.hash2D(lotX, lotZ, 2183) * 16)
        const tz2 = 12 + Math.floor(this.hash2D(lotX, lotZ, 2189) * 16)
        const ok = features.every((f) => Math.abs(f.x - tx2) >= 4 || Math.abs(f.z - tz2) >= 4)
        if (ok) features.push({ kind: 'tree', x: tx2, z: tz2, trunkH: neighborhood === 'overgrown_court' ? 3 : 2 })
      }
      for (let bi = 0; bi < 4; bi++) {
        if (this.hash2D(lotX * 7 + bi, lotZ * 11 - bi, 2197) < (neighborhood === 'overgrown_court' ? 0.78 : 0.60)) {
          const bx = 10 + Math.floor(this.hash2D(lotX + bi, lotZ, 2203 + bi * 2) * 20)
          const bz = 10 + Math.floor(this.hash2D(lotX, lotZ + bi, 2207 + bi * 2) * 20)
          const tall = this.hash2D(lotX + bi, lotZ - bi, 2213) < 0.38
          const cross = this.hash2D(lotX - bi, lotZ + bi, 2221) < 0.45
          const ok = features.every((f) => Math.abs(f.x - bx) >= 3 || Math.abs(f.z - bz) >= 3)
          if (ok) features.push({ kind: 'bush', x: bx, z: bz, tall, cross })
        }
      }
      return { type: 'lawn', neighborhood, features }
    }

    const orient = this.hash2D(lotX, lotZ, 2107) < 0.5 ? 0 : 1
    const mirror = this.hash2D(lotX, lotZ, 2123) < 0.5
    const canPlaceGas = ((lotX + lotZ) & 1) === 0
    const gasThreshold =
      neighborhood === 'commercial_strip' ? 0.56 :
      neighborhood === 'pastel_lane' ? 0.22 :
      neighborhood === 'overgrown_court' ? 0.22 :
      0.16
    const lotRoll = this.hash2D(lotX, lotZ, 2101)

    if (canPlaceGas && lotRoll < gasThreshold) {
      const abandoned = neighborhood === 'overgrown_court'
        ? this.hash2D(lotX, lotZ, 2105) < 0.75
        : this.hash2D(lotX, lotZ, 2105) < 0.14
      const brandVariant = Math.floor(this.hash2D(lotX, lotZ, 2109) * 3) % 3
      const hasBackAmmo = this.hash2D(lotX, lotZ, 2271) < (abandoned ? 0.52 : 0.30)
      const hasBackPistol = this.hash2D(lotX, lotZ, 2273) < (abandoned ? 0.26 : 0.14)
      return {
        type: 'gas_station',
        neighborhood,
        orient,
        mirror,
        abandoned,
        gasStructId: abandoned ? 'suburb_gas_station_abandoned' : 'suburb_gas_station',
        brandVariant,
        hasBackAmmo,
        hasBackPistol,
        lotSalt: ((lotX * 73856093) ^ (lotZ * 19349663)) & 0xffff,
        frontFacing: this._mapSuburbFacing(2, orient, mirror),
        backFacing: this._mapSuburbFacing(0, orient, mirror),
      }
    }

    // Choose house archetype weighted cleanly by neighborhood identity
    const archRoll = this.hash2D(lotX, lotZ, 2113)
    let archetype = 'ranch'
    if (neighborhood === 'pastel_lane') {
      archetype = archRoll < 0.48 ? 'ranch' : archRoll < 0.84 ? 'colonial' : 'modern'
    } else if (neighborhood === 'oakwood_ave') {
      archetype = archRoll < 0.44 ? 'colonial' : archRoll < 0.82 ? 'split_basement' : 'ranch'
    } else if (neighborhood === 'overgrown_court') {
      archetype = archRoll < 0.52 ? 'dilapidated' : archRoll < 0.84 ? 'split_basement' : 'ranch'
    } else {
      archetype = archRoll < 0.58 ? 'modern' : archRoll < 0.86 ? 'colonial' : 'ranch'
    }

    const pastelColors = [ids.pinkConcreteId, ids.yellowConcreteId, ids.limeConcreteId, ids.blueConcreteId]
    const modernColors = [ids.whiteTileId, ids.concreteId, ids.blueConcreteId, ids.yellowConcreteId]
    const oakwoodColors = [ids.bricksId, ids.oakPlanksId, ids.yellowConcreteId, ids.pinkConcreteId]
    const ruinedColors = [ids.crackedConcreteId, ids.bricksId, ids.concreteId]

    let wallId = ids.pinkConcreteId
    let trimWallId = ids.concreteId
    if (neighborhood === 'oakwood_ave') {
      const idx = Math.floor(this.hash2D(lotX, lotZ, 2111) * oakwoodColors.length) % oakwoodColors.length
      wallId = oakwoodColors[idx] || ids.bricksId
      trimWallId = wallId === ids.oakPlanksId ? ids.bricksId : ids.oakPlanksId
    } else if (neighborhood === 'overgrown_court' || archetype === 'dilapidated') {
      const idx = Math.floor(this.hash2D(lotX, lotZ, 2111) * ruinedColors.length) % ruinedColors.length
      wallId = ruinedColors[idx] || ids.crackedConcreteId
      trimWallId = ids.bricksId
    } else if (neighborhood === 'commercial_strip' || archetype === 'modern') {
      const idx = Math.floor(this.hash2D(lotX, lotZ, 2111) * modernColors.length) % modernColors.length
      wallId = modernColors[idx] || ids.whiteTileId
      trimWallId = ids.concreteId
    } else {
      const idx = Math.floor(this.hash2D(lotX, lotZ, 2111) * pastelColors.length) % pastelColors.length
      wallId = pastelColors[idx] || ids.pinkConcreteId
      trimWallId = ids.whiteTileId
    }

    const unfurnished = archetype === 'dilapidated'
      ? false
      : this.hash2D(lotX, lotZ, 2131) < 0.20

    const atticRoll = this.hash2D(lotX, lotZ, 2281)
    const basementRoll = this.hash2D(lotX, lotZ, 2287)
    const hasAttic =
      archetype === 'colonial' ? true :
      archetype === 'ranch' ? atticRoll < 0.65 :
      archetype === 'dilapidated' ? atticRoll < 0.55 :
      false

    const hasBasement =
      archetype === 'split_basement' ? true :
      archetype === 'dilapidated' ? (!hasAttic || basementRoll < 0.62) :
      archetype === 'modern' ? basementRoll < 0.58 :
      archetype === 'ranch' ? basementRoll < 0.26 :
      basementRoll < 0.30

    const hasChest = !unfurnished && this.hash2D(lotX, lotZ, 2137) < 0.68
    const hasBasementAmmo = hasBasement && this.hash2D(lotX, lotZ, 2293) < (archetype === 'dilapidated' ? 0.52 : 0.34)
    const hasBasementPistol = hasBasement && this.hash2D(lotX, lotZ, 2297) < (archetype === 'dilapidated' ? 0.22 : 0.14)
    const paintSeed = Math.floor(this.hash2D(lotX, lotZ, 2309) * 16) & 15

    // Yard decorative bushes & trees (in house u/v yard coordinates shifted for [9..30] lot bounds)
    const yardFeatures = []
    if (this.hash2D(lotX, lotZ, 2231) < (neighborhood === 'overgrown_court' ? 0.80 : 0.62)) {
      yardFeatures.push({ kind: 'bush', u: 14, v: 11, tall: false, wideX: true })
    }
    if (this.hash2D(lotX, lotZ, 2237) < (neighborhood === 'overgrown_court' ? 0.72 : 0.52)) {
      yardFeatures.push({ kind: 'bush', u: 20, v: 11, tall: false, wideX: true })
    }
    if (this.hash2D(lotX, lotZ, 2243) < (neighborhood === 'overgrown_court' ? 0.78 : 0.52)) {
      const variant = this.hash2D(lotX, lotZ, 2251) < 0.5 ? 0 : 1
      const trunkH = neighborhood === 'overgrown_court'
        ? (this.hash2D(lotX, lotZ, 2257) < 0.5 ? 3 : 4)
        : (this.hash2D(lotX, lotZ, 2257) < 0.55 ? 2 : 3)
      if (variant === 0) {
        yardFeatures.push({ kind: 'tree', u: 28, v: 26, trunkH })
      } else {
        yardFeatures.push({ kind: 'tree', u: 13, v: 28, trunkH })
      }
    }
    if (this.hash2D(lotX, lotZ, 2263) < 0.45 && archetype !== 'modern') {
      yardFeatures.push({ kind: 'bush', u: 22, v: 28, tall: true, cross: false })
    }

    const houseStructId =
      archetype === 'colonial' ? 'suburb_house_colonial' :
      archetype === 'modern' ? 'suburb_house_modern' :
      archetype === 'dilapidated' ? 'suburb_house_dilapidated' :
      archetype === 'split_basement' ? 'suburb_house_split_basement' :
      hasAttic ? 'suburb_house_ranch' :
      'suburb_house'
    const basementStructId =
      archetype === 'dilapidated' ? 'suburb_basement_dilapidated' :
      archetype === 'modern' ? 'suburb_basement_modern' :
      'suburb_basement'

    return {
      type: 'house',
      neighborhood,
      archetype,
      houseStructId,
      basementStructId,
      orient,
      mirror,
      unfurnished,
      hasAttic,
      hasBasement,
      hasChest,
      hasBasementAmmo,
      hasBasementPistol,
      paintSeed,
      lotSalt: ((lotX * 73856093) ^ (lotZ * 19349663)) & 0xffff,
      yardFeatures,
      wallId,
      trimWallId,
      frontFacing: this._mapSuburbFacing(2, orient, mirror),
      backFacing: this._mapSuburbFacing(0, orient, mirror),
    }
  }

  generateSuburbColumn(chunk, lx, lz, wx, wz, ids, biomeCache = null, lotCache = null) {
    const CELL = 33
    const lotX = Math.floor(wx / CELL)
    const lotZ = Math.floor(wz / CELL)
    const mx = ((wx % CELL) + CELL) % CELL
    const mz = ((wz % CELL) + CELL) % CELL

    const {
      stoneId,
      dirtId,
      grassId,
      tallGrassId,
      forestPathId,
      forestFernId,
      forestBrushId,
      berryBushId,
      asphaltId,
      sidewalkId,
      yellowConcreteId,
      concreteId,
      crackedConcreteId,
      hazardStripeId,
      bricksId,
      whiteTileId,
    } = ids

    const floorY = this.floorY
    const neighborhood = this.getSuburbNeighborhood(lotX, lotZ)

    for (let y = 0; y < floorY - 1; y++) chunk.setLocal(lx, y, lz, stoneId)
    chunk.setLocal(lx, floorY - 1, lz, dirtId)

    // 7-block wide centered road (0..6, centerline at 3) -> symmetric 3 | 1 | 3 or 1 | 2 | 1 | 2 | 1
    const inRoad = mx < 7 || mz < 7
    if (inRoad) {
      const inIntersection = mx < 7 && mz < 7
      // Keep shared street strips consistent with adjacent commercial/oakwood avenues when districts meet
      let roadNbh = neighborhood
      if (mx < 7 && mz >= 7) {
        const oppNbh = this.getSuburbNeighborhood(lotX - 1, lotZ)
        if (oppNbh === 'commercial_strip' || (roadNbh !== 'commercial_strip' && oppNbh === 'oakwood_ave')) {
          roadNbh = oppNbh
        }
      } else if (mz < 7 && mx >= 7) {
        const oppNbh = this.getSuburbNeighborhood(lotX, lotZ - 1)
        if (oppNbh === 'commercial_strip' || (roadNbh !== 'commercial_strip' && oppNbh === 'oakwood_ave')) {
          roadNbh = oppNbh
        }
      }

      const isCrosswalkBar =
        inIntersection &&
        (
          ((mx === 0 || mx === 6) && mz >= 1 && mz <= 5 && (mz & 1) === 1) ||
          ((mz === 0 || mz === 6) && mx >= 1 && mx <= 5 && (mx & 1) === 1)
        )
      const isRoadApronCorner =
        inIntersection && (mx === 0 || mx === 6) && (mz === 0 || mz === 6)

      if (roadNbh === 'oakwood_ave') {
        const isBrickCurb =
          isRoadApronCorner ||
          (!inIntersection && ((mx === 0 || mx === 6) || (mz === 0 || mz === 6)))
        const isCenterDash =
          !inIntersection &&
          (
            (mz === 3 && mx >= 7 && ((mx - 7) & 3) < 2) ||
            (mx === 3 && mz >= 7 && ((mz - 7) & 3) < 2)
          )
        chunk.setLocal(
          lx,
          floorY,
          lz,
          isBrickCurb ? bricksId : isCrosswalkBar ? whiteTileId : isCenterDash ? yellowConcreteId : asphaltId
        )
      } else if (roadNbh === 'overgrown_court') {
        const crackRoll = this.hash2D(wx, wz, 2093)
        const onEdge = !inIntersection && (mx === 0 || mx === 6 || mz === 0 || mz === 6)
        if (onEdge && crackRoll < 0.44) {
          chunk.setLocal(lx, floorY, lz, forestPathId || dirtId)
          if (crackRoll < 0.14 && tallGrassId) {
            chunk.setLocal(lx, floorY + 1, lz, tallGrassId)
            chunk.setMetaLocal(lx, floorY + 1, lz, Math.floor(this.hash2D(wx, wz, 2095) * 4))
          }
        } else if (crackRoll < 0.28 && crackedConcreteId) {
          chunk.setLocal(lx, floorY, lz, crackedConcreteId)
        } else {
          const isFadeLine =
            !inIntersection &&
            ((mz === 3 && mx >= 7 && ((mx - 7) & 3) < 2) || (mx === 3 && mz >= 7 && ((mz - 7) & 3) < 2)) &&
            crackRoll > 0.42
          chunk.setLocal(lx, floorY, lz, isFadeLine ? yellowConcreteId : asphaltId)
        }
      } else if (roadNbh === 'commercial_strip') {
        // Spaced double-yellow boulevard: 2 asphalt | 1 yellow | 1 center asphalt | 1 yellow | 2 asphalt
        const isDoubleLine =
          !inIntersection &&
          (((mz === 2 || mz === 4) && mx >= 7) || ((mx === 2 || mx === 4) && mz >= 7))
        chunk.setLocal(lx, floorY, lz, isCrosswalkBar ? whiteTileId : isDoubleLine ? yellowConcreteId : asphaltId)
      } else {
        // pastel_lane: centered single dashed yellow stripe (3 asphalt | 1 yellow | 3 asphalt)
        const isCenterStripe =
          !inIntersection &&
          ((mz === 3 && mx >= 7 && ((mx - 7) & 3) < 2) || (mx === 3 && mz >= 7 && ((mz - 7) & 3) < 2))
        chunk.setLocal(lx, floorY, lz, isCrosswalkBar ? whiteTileId : isCenterStripe ? yellowConcreteId : asphaltId)
      }
      return
    }

    // Matching 2-block sidewalks on every street edge (7..8 and 31..32)
    const onSidewalk = mx <= 8 || mx >= 31 || mz <= 8 || mz >= 31
    if (onSidewalk) {
      // Match sidewalk styling cleanly to the bordering road segment
      let walkNbh = neighborhood
      if (mx >= 31 && mz >= 9 && mz <= 30) {
        const nextX = this.getSuburbNeighborhood(lotX + 1, lotZ)
        if (nextX === 'commercial_strip' || (walkNbh !== 'commercial_strip' && nextX === 'oakwood_ave')) walkNbh = nextX
      } else if (mz >= 31 && mx >= 9 && mx <= 30) {
        const nextZ = this.getSuburbNeighborhood(lotX, lotZ + 1)
        if (nextZ === 'commercial_strip' || (walkNbh !== 'commercial_strip' && nextZ === 'oakwood_ave')) walkNbh = nextZ
      }

      if (walkNbh === 'overgrown_court') {
        const wRoll = this.hash2D(wx, wz, 2099)
        chunk.setLocal(lx, floorY, lz, wRoll < 0.36 && crackedConcreteId ? crackedConcreteId : sidewalkId)
        const onCornerLamp =
          (mx === 7 || mx === 32) && (mz === 7 || mz === 32)
        if (!onCornerLamp && wRoll < 0.12 && tallGrassId) {
          chunk.setLocal(lx, floorY + 1, lz, tallGrassId)
          chunk.setMetaLocal(lx, floorY + 1, lz, Math.floor(this.hash2D(wx, wz, 2103) * 4))
        }
      } else if (walkNbh === 'commercial_strip') {
        const nearX = mx <= 8 || mx >= 31
        const nearZ = mz <= 8 || mz >= 31
        const isInnerCornerTile =
          (mx === 8 && mz === 8) || (mx === 31 && mz === 8) ||
          (mx === 8 && mz === 31) || (mx === 31 && mz === 31)
        const isCornerHazard = nearX && nearZ && !isInnerCornerTile
        const isCurbTrim = mx === 7 || mz === 7 || mx === 32 || mz === 32
        chunk.setLocal(lx, floorY, lz, isCornerHazard && hazardStripeId ? hazardStripeId : isCurbTrim ? concreteId : sidewalkId)
      } else if (walkNbh === 'oakwood_ave') {
        const isCurbTrim = mx === 7 || mz === 7 || mx === 32 || mz === 32
        chunk.setLocal(lx, floorY, lz, isCurbTrim && concreteId ? concreteId : sidewalkId)
      } else {
        chunk.setLocal(lx, floorY, lz, sidewalkId)
      }
      return
    }

    let spec = lotCache?.get(coordKeyInt(lotX, lotZ))
    if (!spec) {
      spec = this.getSuburbLotSpec(lotX, lotZ, ids, biomeCache)
      if (lotCache) lotCache.set(coordKeyInt(lotX, lotZ), spec)
    }

    if (spec.type === 'lawn') {
      chunk.setLocal(lx, floorY, lz, grassId)
      const gRoll = this.hash2D(wx, wz, 2141)
      const grassChance = spec.neighborhood === 'overgrown_court' ? 0.24 : 0.09
      if (gRoll < grassChance) {
        if (spec.neighborhood === 'overgrown_court' && gRoll < 0.04 && berryBushId) {
          chunk.setLocal(lx, floorY + 1, lz, berryBushId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 2)
        } else if (spec.neighborhood === 'overgrown_court' && gRoll < 0.09 && forestFernId) {
          chunk.setLocal(lx, floorY + 1, lz, forestFernId)
        } else {
          chunk.setLocal(lx, floorY + 1, lz, tallGrassId)
          chunk.setMetaLocal(lx, floorY + 1, lz, Math.floor(this.hash2D(wx, wz, 2143) * 4))
        }
      }
      return
    }

    if (spec.type === 'gas_station') {
      chunk.setLocal(lx, floorY, lz, asphaltId)
      return
    }

    // House lot baseline yard, driveway & front walkway (structures stamped in stampSuburbFeaturesForChunk)
    const rawU = spec.orient === 0 ? mx : mz
    const v = spec.orient === 0 ? mz : mx
    const u = spec.mirror ? (39 - rawU) : rawU
    const arch = spec.archetype
    const minV = arch === 'modern' ? 13 : 14
    const onDriveway = u >= 26 && u <= 28 && v >= 9 && v <= 23
    const onFrontWalk = u >= 17 && u <= 18 && v >= 9 && v < minV

    if (onDriveway || onFrontWalk) {
      chunk.setLocal(lx, floorY, lz, (arch === 'dilapidated' && crackedConcreteId && this.hash2D(wx, wz, 2333) < 0.45) ? crackedConcreteId : sidewalkId)
      return
    }

    chunk.setLocal(lx, floorY, lz, grassId)
    if (!(u === 25 && v === 9)) {
      const yRoll = this.hash2D(wx, wz, 2153)
      const weedChance = (spec.neighborhood === 'overgrown_court' || arch === 'dilapidated') ? 0.32 : v >= 27 ? 0.14 : 0.03
      if (yRoll < weedChance) {
        if (arch === 'dilapidated' && yRoll < 0.045 && berryBushId) {
          chunk.setLocal(lx, floorY + 1, lz, berryBushId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 2)
        } else if ((spec.neighborhood === 'overgrown_court' || arch === 'dilapidated') && yRoll < 0.11 && forestBrushId) {
          chunk.setLocal(lx, floorY + 1, lz, forestBrushId)
        } else {
          chunk.setLocal(lx, floorY + 1, lz, tallGrassId)
          chunk.setMetaLocal(lx, floorY + 1, lz, Math.floor(this.hash2D(wx, wz, 2159) * 4))
        }
      }
    }
  }

  stampSuburbFeaturesForChunk(chunk, ids, biomeCache = null, lotCache = null) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const CELL = 33
    const minLotX = Math.floor((startX - 4) / CELL)
    const maxLotX = Math.floor((endX + 4) / CELL)
    const minLotZ = Math.floor((startZ - 4) / CELL)
    const maxLotZ = Math.floor((endZ + 4) / CELL)
    const floorY = this.floorY
    const allowBasement = this.floorOffset >= 8

    const streetlampStruct = Registry.getStructure('suburb_streetlamp')
    const oakwoodLampStruct = Registry.getStructure('suburb_streetlamp_oakwood')
    const overgrownLampStruct = Registry.getStructure('suburb_streetlamp_overgrown')
    const overgrownRedLampStruct = Registry.getStructure('suburb_streetlamp_overgrown_red')
    const commercialLampStruct = Registry.getStructure('suburb_streetlamp_commercial')
    const treeSmallStruct = Registry.getStructure('suburb_tree_small')
    const treeTallStruct = Registry.getStructure('suburb_tree_tall')
    const bushStruct = Registry.getStructure('suburb_bush')
    const hedgeStruct = Registry.getStructure('suburb_hedge')
    const mailboxStruct = Registry.getStructure('suburb_mailbox')

    const stampLampAt = (lwx, lwz, nbh, idxSeed, lampRot = 0) => {
      if (lwx < startX || lwx > endX || lwz < startZ || lwz > endZ) return
      if (this.getBiomeCached(lwx, lwz, biomeCache) !== 'suburb') return
      const rot = lampRot & 3
      if (nbh === 'oakwood_ave' && oakwoodLampStruct) {
        this.stampSuburbStructureInChunk(chunk, oakwoodLampStruct, lwx, floorY + 1, lwz, rot, false, { requireBiome: 'suburb', biomeCache })
      } else if (nbh === 'overgrown_court') {
        const lRoll = this.hash2D(lwx, lwz, 2351 + idxSeed)
        const st = lRoll < 0.45 ? overgrownLampStruct : (lRoll < 0.78 && oakwoodLampStruct) ? oakwoodLampStruct : overgrownRedLampStruct
        if (st) this.stampSuburbStructureInChunk(chunk, st, lwx, floorY + 1, lwz, rot, false, { requireBiome: 'suburb', biomeCache })
      } else if (nbh === 'commercial_strip' && commercialLampStruct) {
        this.stampSuburbStructureInChunk(chunk, commercialLampStruct, lwx, floorY + 1, lwz, rot, false, { requireBiome: 'suburb', biomeCache })
      } else if (streetlampStruct) {
        this.stampSuburbStructureInChunk(chunk, streetlampStruct, lwx, floorY + 1, lwz, rot, false, { requireBiome: 'suburb', biomeCache })
      }
    }

    for (let lotZ = minLotZ; lotZ <= maxLotZ; lotZ++) {
      for (let lotX = minLotX; lotX <= maxLotX; lotX++) {
        const ox = lotX * CELL
        const oz = lotZ * CELL
        let spec = lotCache?.get(coordKeyInt(lotX, lotZ))
        if (!spec) {
          spec = this.getSuburbLotSpec(lotX, lotZ, ids, biomeCache)
          if (lotCache) lotCache.set(coordKeyInt(lotX, lotZ), spec)
        }
        const nbh = spec.neighborhood

        // Diagonal corner lamps + clear mid-block opposite-side lamps (avoiding driveways u=11..13 / 26..28 & walks 17..18 / 21..22)
        const cornerPhase = (lotX + lotZ) & 1
        stampLampAt(ox + 7, oz + 7, nbh, 0, cornerPhase === 0 ? 1 : 2)
        stampLampAt(ox + 32, oz + 32, nbh, 7, cornerPhase === 0 ? 3 : 0)
        if (nbh === 'commercial_strip' || nbh === 'oakwood_ave') {
          stampLampAt(ox + 7, oz + 24, nbh, 13, 1)
          stampLampAt(ox + 32, oz + 15, nbh, 19, 3)
          stampLampAt(ox + 24, oz + 7, nbh, 29, 2)
          stampLampAt(ox + 15, oz + 32, nbh, 37, 0)
        }

        if (spec.type === 'lawn') {
          if (Array.isArray(spec.features)) {
            for (let fi = 0; fi < spec.features.length; fi++) {
              const f = spec.features[fi]
              const st = f.kind === 'tree'
                ? ((f.trunkH || 2) >= 3 ? (treeTallStruct || treeSmallStruct) : (treeSmallStruct || treeTallStruct))
                : ((f.cross || f.tall) ? (bushStruct || hedgeStruct) : (hedgeStruct || bushStruct))
              if (!st) continue
              const isCentered3x3 = st === treeSmallStruct || st === treeTallStruct || st === bushStruct
              const ax = ox + f.x - (isCentered3x3 ? 1 : 0)
              const az = oz + f.z - (isCentered3x3 ? 1 : 0)
              this.stampSuburbStructureInChunk(chunk, st, ax, floorY + 1, az, fi & 3, false, {
                requireBiome: 'suburb',
                biomeCache,
              })
            }
          }
          continue
        }

        const stampCanonical = (structDef, u0, ay, v0, opts = null) => {
          if (!structDef) return
          const [W = 1] = structDef.size || [1, 1, 1]
          const rot = spec.orient === 1 ? 3 : 0
          const flipX = spec.orient === 0 ? Boolean(spec.mirror) : !spec.mirror
          const effU0 = spec.mirror ? (39 - u0 - (W - 1)) : u0
          const ax = ox + (spec.orient === 0 ? effU0 : v0)
          const az = oz + (spec.orient === 0 ? v0 : effU0)
          this.stampSuburbStructureInChunk(chunk, structDef, ax, ay, az, rot, flipX, opts)
        }

        if (spec.type === 'gas_station') {
          const gasStruct = Registry.getStructure(spec.gasStructId || (spec.abandoned ? 'suburb_gas_station_abandoned' : 'suburb_gas_station'))
          const brandAccentId = spec.abandoned
            ? (ids.rustedMetalId || ids.bricksId)
            : spec.brandVariant === 0 ? ids.yellowConcreteId : spec.brandVariant === 1 ? ids.pinkConcreteId : ids.blueConcreteId
          const gasSwap = (!spec.abandoned && brandAccentId && ids.pinkConcreteId && brandAccentId !== ids.pinkConcreteId)
            ? { [ids.pinkConcreteId]: brandAccentId }
            : null
          stampCanonical(gasStruct, 9, floorY, 9, {
            requireBiome: 'suburb',
            biomeCache,
            blockSwapMap: gasSwap,
            lotSalt: spec.lotSalt,
            chestLootTable: 'suburb_gas_station_chest',
          })
          // Guaranteed Gas Station field note (paper_note 25: REGISTER SLIP) on a clear apron spot
          const paperNoteId = Registry.getBlockNum('paper_note') || 0
          if (paperNoteId > 0) {
            const cStartX = chunk.cx * CHUNK_WIDTH
            const cStartZ = chunk.cz * CHUNK_DEPTH
            const noteSpots = [[10, 10], [10, 11], [11, 10], [12, 10], [10, 12], [11, 11]]
            let placed = false
            for (let si = 0; si < noteSpots.length && !placed; si++) {
              const [u, v] = noteSpots[si]
              const effU = spec.mirror ? (39 - u) : u
              const wx = ox + (spec.orient === 0 ? effU : v)
              const wz = oz + (spec.orient === 0 ? v : effU)
              if (wx < cStartX || wx >= cStartX + CHUNK_WIDTH || wz < cStartZ || wz >= cStartZ + CHUNK_DEPTH) continue
              const lx = wx - cStartX
              const lz = wz - cStartZ
              const below = chunk.getLocal(lx, floorY, lz)
              if (below > 0 && Registry.solidFlags[below] === 1 && chunk.getLocal(lx, floorY + 1, lz) === 0) {
                chunk.setLocal(lx, floorY + 1, lz, paperNoteId)
                chunk.setMetaLocal(lx, floorY + 1, lz, (spec.orient & 3) | ((25 & 63) << 2))
                placed = true
              }
            }
          }
          continue
        }

        // Houses, basements, mailboxes, and yard foliage
        const arch = spec.archetype
        const houseStruct = Registry.getStructure(spec.houseStructId || 'suburb_house')
        const hU0 = arch === 'colonial' ? 11 : 10
        const hV0 = arch === 'colonial' ? 11 : 12
        const hAy = arch === 'modern' ? floorY - 1 : floorY
        const wallSwap = (arch === 'ranch' || arch === 'split_basement') && spec.wallId && ids.pinkConcreteId && spec.wallId !== ids.pinkConcreteId
          ? { [ids.pinkConcreteId]: spec.wallId }
          : null

        stampCanonical(houseStruct, hU0, hAy, hV0, {
          requireBiome: 'suburb',
          biomeCache,
          blockSwapMap: wallSwap,
          paintSeed: spec.paintSeed,
          lotSalt: spec.lotSalt,
          clearYardFoliageAboveFloor: true,
          chestLootTable: 'suburb_house_chest',
          atticChestLootTable: 'suburb_attic_chest',
        })

        if (allowBasement && spec.hasBasement) {
          const basementStruct = Registry.getStructure(spec.basementStructId || 'suburb_basement')
          stampCanonical(basementStruct, 13, floorY - 5, 15, {
            requireBiome: 'suburb',
            biomeCache,
            carveInterior: true,
            lotSalt: spec.lotSalt,
            chestLootTable: 'suburb_basement_chest',
          })
        }

        stampCanonical(mailboxStruct, 25, floorY + 1, 9, {
          requireBiome: 'suburb',
          biomeCache,
        })

        if (Array.isArray(spec.yardFeatures)) {
          for (let fi = 0; fi < spec.yardFeatures.length; fi++) {
            const f = spec.yardFeatures[fi]
            if (f.kind === 'bush' && f.wideX) {
              stampCanonical(hedgeStruct, f.u, floorY + 1, f.v, { requireBiome: 'suburb', biomeCache })
            } else if (f.kind === 'bush') {
              stampCanonical(bushStruct, f.u - 1, floorY + 1, f.v - 1, { requireBiome: 'suburb', biomeCache })
            } else if (f.kind === 'tree') {
              const st = (f.trunkH || 2) >= 3 ? (treeTallStruct || treeSmallStruct) : (treeSmallStruct || treeTallStruct)
              stampCanonical(st, f.u - 1, floorY + 1, f.v - 1, { requireBiome: 'suburb', biomeCache })
            }
          }
        }
      }
    }
  }

  stampTechSiteStructuresInChunk(chunk) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const propY = this.floorY + 1

    const seen = new Set()
    const checkPts = [
      [startX, startZ],
      [endX, startZ],
      [startX, endZ],
      [endX, endZ],
      [startX + 8, startZ + 8],
    ]
    const calStruct = Registry.getStructure('power_calibrator_bay')
    const txStruct = Registry.getStructure('power_transformer')
    const ctrlStruct = Registry.getStructure('control_command_hub')
    const srvStruct = Registry.getStructure('server_console_bay')

    for (let i = 0; i < checkPts.length; i++) {
      const site = this.getTechSiteAt(checkPts[i][0], checkPts[i][1])
      if (!site) continue
      const key = `${site.biome}:${site.minX},${site.minZ}`
      if (seen.has(key)) continue
      seen.add(key)

      if (site.biome === 'power_room') {
        if (calStruct) {
          this.stampStructureInChunk(chunk, calStruct, site.calibratorX - 1, propY, site.calibratorZ, 0)
        }
        if (txStruct) {
          this.stampStructureInChunk(chunk, txStruct, site.minX + 2, propY, site.minZ + 2, 0)
          this.stampStructureInChunk(chunk, txStruct, site.maxX - 3, propY, site.minZ + 2, 0, true, false)
          this.stampStructureInChunk(chunk, txStruct, site.minX + 2, propY, site.maxZ - 4, 0, false, true)
          this.stampStructureInChunk(chunk, txStruct, site.maxX - 3, propY, site.maxZ - 4, 2)
        }
      } else if (site.biome === 'control_panel') {
        if (ctrlStruct) {
          this.stampStructureInChunk(chunk, ctrlStruct, site.panelX - 1, propY, site.panelZ, 0)
        }
      } else if (site.biome === 'server_room') {
        if (srvStruct) {
          const facing = site.consoleFacing ?? 2
          if (facing === 0) {
            this.stampStructureInChunk(chunk, srvStruct, site.consoleX, propY, site.consoleZ - 1, 2)
          } else {
            this.stampStructureInChunk(chunk, srvStruct, site.consoleX, propY, site.consoleZ, 0)
          }
        }
      }
    }
  }

  selectBiomeArchitectureRule(biomeDef, gx, gz) {
    const raw = Array.isArray(biomeDef?.architectures) ? biomeDef.architectures : []
    const enabled = raw.filter((r) => r && r.enabled !== false)
    const pool = enabled.length > 0 ? enabled : raw
    if (pool.length === 0) return null
    if (pool.length === 1) return pool[0]
    let totalWeight = 0
    for (const r of pool) totalWeight += Math.max(0.05, Number(r.weight ?? 1))
    let pick = this.hash2D(gx, gz, 7307) * totalWeight
    for (const r of pool) {
      pick -= Math.max(0.05, Number(r.weight ?? 1))
      if (pick <= 0) return r
    }
    return pool[pool.length - 1]
  }

  getBiomeMacroSize(biomeDef) {
    const raw = Array.isArray(biomeDef?.architectures) ? biomeDef.architectures : []
    const enabled = raw.filter((r) => r && r.enabled !== false)
    const first = enabled[0] || raw[0]
    return Math.max(12, Math.min(32, Math.floor(Number(biomeDef?.corridorScale || first?.cellSize || 20))))
  }

  scatterBackroomsLoreInChunk(chunk, biomeCache = null) {
    if (!chunk || (this.dimension !== 'main' && this.dimension !== 'substructure' && this.dimension !== 'lockdown')) return
    const stickyId = Registry.getBlockNum('sticky_note') || 0
    const paperId = Registry.getBlockNum('paper_note') || 0
    const newsId = Registry.getBlockNum('newspaper') || 0
    if (!stickyId && !paperId && !newsId) return

    const cx = chunk.cx
    const cz = chunk.cz
    const startX = cx * CHUNK_WIDTH
    const startZ = cz * CHUNK_DEPTH
    const floorY = this.floorY
    const solidLut = Registry.solidFlags
    const opaqueLut = Registry.opaqueFlags
    const asphaltId = Registry.getBlockNum('asphalt') || 0
    const parkingLineId = Registry.getBlockNum('parking_line') || 0
    const waterId = Registry.getBlockNum('water') || 0
    const lavaId = Registry.getBlockNum('lava') || 0

    const isSolidWall = (id) => id > 0 && solidLut[id] === 1 && opaqueLut[id] === 1
    const isSafeFloor = (id, allowAsphalt = true) => {
      if (id <= 0 || solidLut[id] !== 1 || opaqueLut[id] !== 1) return false
      if (id === waterId || id === lavaId) return false
      if (!allowAsphalt && (id === asphaltId || id === parkingLineId)) return false
      return true
    }

    const tryPlaceSticky = (targetY, noteId, salt) => {
      if (!stickyId) return false
      const ox = Math.floor(this.hash2D(cx, cz, salt) * 12)
      const oz = Math.floor(this.hash2D(cx, cz, salt + 7) * 12)
      const dirs = [
        [0, -1, 0], // North wall
        [1, 0, 1],  // East wall
        [0, 1, 2],  // South wall
        [-1, 0, 3], // West wall
      ]
      for (let k = 0; k < 144; k++) {
        const lx = 2 + ((ox + (k % 12)) % 12)
        const lz = 2 + ((oz + Math.floor(k / 12)) % 12)
        if (chunk.getLocal(lx, targetY, lz) !== 0) continue
        if (chunk.getLocal(lx, targetY - 1, lz) !== 0) continue
        const wx = startX + lx
        const wz = startZ + lz
        if (this.dimension === 'main' && this.isSpawnRoomColumn(wx, wz)) continue
        for (let di = 0; di < 4; di++) {
          const [dx, dz, facing] = dirs[(di + k) & 3]
          const nb = chunk.getLocal(lx + dx, targetY, lz + dz)
          if (!isSolidWall(nb)) continue
          chunk.setLocal(lx, targetY, lz, stickyId)
          chunk.setMetaLocal(lx, targetY, lz, (facing & 3) | ((noteId & 63) << 2))
          return true
        }
      }
      return false
    }

    const tryPlaceFlat = (blockId, yMin, yMax, noteId, salt, allowAsphalt = true) => {
      if (!blockId) return false
      const ox = Math.floor(this.hash2D(cx, cz, salt) * 12)
      const oz = Math.floor(this.hash2D(cx, cz, salt + 13) * 12)
      const facing = Math.floor(this.hash2D(cx, cz, salt + 29) * 4) & 3
      for (let k = 0; k < 144; k++) {
        const lx = 2 + ((ox + (k % 12)) % 12)
        const lz = 2 + ((oz + Math.floor(k / 12)) % 12)
        const wx = startX + lx
        const wz = startZ + lz
        if (this.dimension === 'main' && this.isSpawnRoomColumn(wx, wz)) continue
        for (let y = yMin; y <= yMax; y++) {
          if (chunk.getLocal(lx, y, lz) !== 0 || chunk.getLocal(lx, y + 1, lz) !== 0) continue
          const below = chunk.getLocal(lx, y - 1, lz)
          if (!isSafeFloor(below, allowAsphalt)) continue
          chunk.setLocal(lx, y, lz, blockId)
          chunk.setMetaLocal(lx, y, lz, facing | ((noteId & 63) << 2))
          return true
        }
      }
      return false
    }

    const centerBiome = this.getBiomeCached(startX + 8, startZ + 8, biomeCache)
    const roll = this.hash2D(cx, cz, 8111)
    const subRoll = this.hash2D(cx, cz, 8123)

    if (this.dimension === 'substructure') {
      if (centerBiome === 'hotel') {
        // Avoid placing stray notes in the arrival lobby chunk (0,0)
        if (Math.abs(startX + 8) < 15 && Math.abs(startZ + 8) < 15) return
        // Upstairs Hotel lore (paper_note 19, sticky_note 20, newspaper 5/6)
        if (roll < 0.24) {
          if (subRoll < 0.38) tryPlaceFlat(paperId, floorY + 1, floorY + 1, 19, 8201, true)
          else if (subRoll < 0.72) tryPlaceSticky(floorY + 2, 20, 8203)
          else tryPlaceFlat(newsId, floorY + 1, floorY + 1, subRoll < 0.86 ? 5 : 6, 8207, true)
        }
        // Subterranean G1 Parking Garage lore (sticky_note 14 on pillars, paper_note 7-11 on concrete aprons)
        const gRoll = this.hash2D(cx, cz, 8231)
        const gPick = this.hash2D(cx, cz, 8237)
        if (gRoll < 0.24) {
          if (gPick < 0.45) {
            tryPlaceSticky(10, 14, 8243)
          } else {
            const gNoteId = 7 + (Math.floor(this.hash2D(cx, cz, 8263) * 5) % 5)
            tryPlaceFlat(paperId, 9, 9, gNoteId, 8269, false)
          }
        }
      } else if (centerBiome === 'office' && roll < 0.22) {
        if (subRoll < 0.42) tryPlaceSticky(floorY + 2, 12, 8311)
        else if (subRoll < 0.76) tryPlaceFlat(paperId, floorY + 1, floorY + 1, 18, 8317, true)
        else tryPlaceFlat(newsId, floorY + 1, floorY + 1, subRoll < 0.88 ? 4 : 6, 8329, true)
      } else if (centerBiome === 'arcade' && roll < 0.22) {
        tryPlaceSticky(floorY + 2, 13, 8353)
      }
      return
    }

    // Main Backrooms & Lockdown biomes
    if (centerBiome === 'default' && roll < 0.18) {
      if (subRoll < 0.36) tryPlaceSticky(floorY + 2, 7, 8419)
      else if (subRoll < 0.68) tryPlaceFlat(paperId, floorY + 1, floorY + 1, 12, 8423, true)
      else tryPlaceSticky(floorY + 2, 19, 8429)
    } else if (centerBiome === 'red' && roll < 0.24) {
      if (subRoll < 0.34) tryPlaceSticky(floorY + 2, 15, 8431)
      else if (subRoll < 0.62) tryPlaceSticky(floorY + 2, 16, 8433)
      else if (subRoll < 0.82) tryPlaceFlat(paperId, floorY + 1, floorY + 1, 20, 8437, true)
      else tryPlaceFlat(paperId, floorY + 1, floorY + 1, 21, 8439, true)
    } else if (centerBiome === 'pool' && roll < 0.20) {
      if (subRoll < 0.55) tryPlaceSticky(floorY + 2, 8, 8443)
      else tryPlaceSticky(floorY + 2, 17, 8447)
    } else if (centerBiome === 'library' && roll < 0.20) {
      if (subRoll < 0.40) tryPlaceSticky(floorY + 2, 9, 8461)
      else if (subRoll < 0.78) tryPlaceFlat(paperId, floorY + 1, floorY + 1, 17, 8467, true)
      else tryPlaceFlat(newsId, floorY + 1, floorY + 1, 4, 8501, true)
    } else if (centerBiome === 'power' && roll < 0.22) {
      if (subRoll < 0.34) tryPlaceSticky(floorY + 2, 10, 8513)
      else if (subRoll < 0.67) tryPlaceSticky(floorY + 2, 18, 8517)
      else tryPlaceFlat(paperId, floorY + 1, floorY + 1, 15, 8521, true)
    } else if (centerBiome === 'party' && roll < 0.18) {
      if (subRoll < 0.48) tryPlaceSticky(floorY + 2, 11, 8537)
      else tryPlaceFlat(paperId, floorY + 1, floorY + 1, 16, 8543, true)
    } else if (centerBiome === 'forest' && roll < 0.18) {
      if (subRoll < 0.42) tryPlaceFlat(paperId, floorY + 1, floorY + 18, 14, 8563, true)
      else if (subRoll < 0.76) tryPlaceFlat(paperId, floorY + 1, floorY + 18, 24, 8567, true)
      else tryPlaceFlat(newsId, floorY + 1, floorY + 18, 5, 8573, true)
    } else if (centerBiome === 'suburb' && roll < 0.22) {
      if (subRoll < 0.34) tryPlaceFlat(paperId, floorY + 1, floorY + 8, 13, 8597, true)
      else if (subRoll < 0.56) tryPlaceFlat(paperId, floorY + 1, floorY + 8, 24, 8603, true)
      else if (subRoll < 0.72) tryPlaceFlat(paperId, floorY + 1, floorY + 8, 25, 8605, true)
      else {
        const issue = 4 + (Math.floor(this.hash2D(cx, cz, 8609) * 3) % 3)
        tryPlaceFlat(newsId, floorY + 1, floorY + 8, issue, 8623, true)
      }
    }
  }


  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(VoxelWorldClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
