import { installBiomeGenerators } from './world/biome_generators.js'
import { installSubstructureWorld } from './world/substructure_world.js'
import { installDreamGenerators } from './world/dream_generators.js'
import { installSubstructureRooms } from './world/substructure_rooms.js'
import { installPrologueGen } from './world/prologue_gen.js'
import { Registry, EMPTY_BOXES, UNIT_BOXES } from './registry.js'
import { getStairBoxesFromWorld } from './stairs.js'
import { chunkKeyInt, distSqXZ, lightFieldKeyInt } from './utils.js'
import { getClassicCarCollisionBoxes, getClassicCarBodyStyle, getVelumUtilityTruckCollisionBoxes, getMailTruckCollisionBoxes } from './car_mesh.js'
import {
  WALL_FACE_DATA,
  isIndoorWallTextBiome,
  isWritableWallBlockDef,
  isProceduralWallBlockDef,
  pickOminousWallMessage,
  chooseWallSpanForText,
  hashWallTextKey,
  sanitizeWallTextInput,
} from './wall_text.js'
import {
  MAX_BULLET_HOLES_PER_CHUNK,
  isFullSolidBulletBlock,
  normalToBulletFace,
  createBulletHoleEntry,
} from './bullet_holes.js'
import { getJournalEntryCount } from './computer.js'

export const CHUNK_WIDTH = 16
export const CHUNK_HEIGHT = 128
export const CHUNK_DEPTH = 16
export const CHUNK_VOXEL_COUNT = CHUNK_WIDTH * CHUNK_HEIGHT * CHUNK_DEPTH
export const FLOOR_Y = 3

export function decodeChunkBlockDataBytes(rawBytes, blockDataBytes = 0) {
  if (rawBytes instanceof Uint16Array) return new Uint16Array(rawBytes)
  if (!rawBytes || rawBytes.byteLength === 0) return new Uint16Array(0)
  const bytes = rawBytes instanceof Uint8Array
    ? rawBytes
    : new Uint8Array(rawBytes.buffer || rawBytes, rawBytes.byteOffset || 0, rawBytes.byteLength)
  if (blockDataBytes === 1 || (blockDataBytes !== 2 && bytes.byteLength === CHUNK_VOXEL_COUNT)) {
    const out = new Uint16Array(bytes.byteLength)
    for (let i = 0; i < bytes.byteLength; i++) out[i] = bytes[i]
    return out
  }
  const count = bytes.byteLength >> 1
  const out = new Uint16Array(count)
  for (let i = 0; i < count; i++) {
    out[i] = bytes[i * 2] | (bytes[i * 2 + 1] << 8)
  }
  return out
}
export const ROOF_TOP_Y = 18
export const RAISED_FLOOR_Y = 19
export const RAISED_ROOF_TOP_Y = 34

const CARDINAL_XZ_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const _lightingBlockChangeLightsScratch = []
// Model +X rotated by -(facing & 3) * PI/2 gives the right-hand partner offset from primary -> secondary chest
export const DOUBLE_CHEST_RIGHT_OFFSETS = Object.freeze([[1, 0], [0, 1], [-1, 0], [0, -1]])

// Precomputed 16-state collision & selection box arrays for 4-way connected fences.
// Bitmask: 1=N(-Z), 2=E(+X), 4=S(+Z), 8=W(-X)
const CONNECTED_FENCE_COL_BOXES = (() => {
  const out = new Array(16)
  for (let m = 0; m < 16; m++) {
    const n = (m & 1) !== 0
    const e = (m & 2) !== 0
    const s = (m & 4) !== 0
    const w = (m & 8) !== 0
    if (m === 0b1010) {
      out[m] = Object.freeze([Object.freeze([0, 0, 0.375, 1, 1, 0.625])])
    } else if (m === 0b0101) {
      out[m] = Object.freeze([Object.freeze([0.375, 0, 0, 0.625, 1, 1])])
    } else {
      const boxes = [Object.freeze([0.375, 0, 0.375, 0.625, 1, 0.625])]
      if (n) boxes.push(Object.freeze([0.375, 0, 0, 0.625, 1, 0.375]))
      if (e) boxes.push(Object.freeze([0.625, 0, 0.375, 1, 1, 0.625]))
      if (s) boxes.push(Object.freeze([0.375, 0, 0.625, 0.625, 1, 1]))
      if (w) boxes.push(Object.freeze([0, 0, 0.375, 0.375, 1, 0.625]))
      out[m] = Object.freeze(boxes)
    }
  }
  return out
})()

const CONNECTED_FENCE_SEL_BOXES = (() => {
  const out = new Array(16)
  for (let m = 0; m < 16; m++) {
    const n = (m & 1) !== 0
    const e = (m & 2) !== 0
    const s = (m & 4) !== 0
    const w = (m & 8) !== 0
    const x0 = w ? 0 : 0.3125
    const x1 = e ? 1 : 0.6875
    const z0 = n ? 0 : 0.3125
    const z1 = s ? 1 : 0.6875
    out[m] = Object.freeze([Object.freeze([x0, 0, z0, x1, 1, z1])])
  }
  return out
})()

const CONNECTED_FENCE_SEL_UNION = CONNECTED_FENCE_SEL_BOXES.map((b) => b[0])

export function getConnectedFenceMask(world, ix, iy, iz) {
  let mask = 0
  const selfChunk = world.getChunkInt(ix >> 4, iz >> 4)
  const selfId = selfChunk ? selfChunk.data[(ix & 15) + ((iz & 15) << 4) + (iy << 8)] : 0
  const selfIsBarricade = selfId > 0 && Registry.blocksByNum[selfId]?.fenceStyle === 'road_barricade'
  const check = (nx, nz) => {
    const nc = world.getChunkInt(nx >> 4, nz >> 4)
    if (!nc) return false
    const nIdx = (nx & 15) + ((nz & 15) << 4) + (iy << 8)
    const nid = nc.data[nIdx]
    if (nid === 0) return false
    const nd = Registry.blocksByNum[nid]
    if (selfIsBarricade) return nd?.fenceStyle === 'road_barricade'
    if (nd?.fenceStyle === 'road_barricade') return false
    if (nd?.fenceConnect) return true
    return Registry.isBlockOpaque(nid, nc.meta[nIdx])
  }
  if (check(ix, iz - 1)) mask |= 1
  if (check(ix + 1, iz)) mask |= 2
  if (check(ix, iz + 1)) mask |= 4
  if (check(ix - 1, iz)) mask |= 8
  return mask
}

export function isDoubleChestPaired(world, wx, wy, wz, blockId = null, meta = null) {
  if (!world) return false
  const ix = Math.floor(wx)
  const iy = Math.floor(wy)
  const iz = Math.floor(wz)
  const id = blockId ?? world.getBlock(ix, iy, iz)
  if (!id) return false
  const def = Registry.getBlock(id)
  if (!def?.doubleChest) return false
  const m = meta ?? world.getBlockMeta(ix, iy, iz)
  const facing = m & 3
  const ro = DOUBLE_CHEST_RIGHT_OFFSETS[facing] || DOUBLE_CHEST_RIGHT_OFFSETS[0]
  if ((m & 8) !== 0) {
    const px = ix - ro[0]
    const pz = iz - ro[1]
    if (world.getBlock(px, iy, pz) !== id) return false
    const pm = world.getBlockMeta(px, iy, pz)
    return (pm & 3) === facing && (pm & 8) === 0
  }
  const sx = ix + ro[0]
  const sz = iz + ro[1]
  if (world.getBlock(sx, iy, sz) !== id) return false
  const sm = world.getBlockMeta(sx, iy, sz)
  return (sm & 3) === facing && (sm & 8) !== 0
}

export function resolveContainerCluster(world, wx, wy, wz) {
  const ix = Math.floor(wx)
  const iy = Math.floor(wy)
  const iz = Math.floor(wz)
  if (!world) {
    return { isDouble: false, primary: { x: ix, y: iy, z: iz }, partner: null, facing: 0, blockId: 0, def: null }
  }
  const id = world.getBlock(ix, iy, iz)
  const def = id ? Registry.getBlock(id) : null
  const meta = world.getBlockMeta(ix, iy, iz)
  const facing = meta & 3
  if (!def?.doubleChest) {
    return { isDouble: false, primary: { x: ix, y: iy, z: iz }, partner: null, facing, blockId: id, def }
  }
  const ro = DOUBLE_CHEST_RIGHT_OFFSETS[facing] || DOUBLE_CHEST_RIGHT_OFFSETS[0]
  if ((meta & 8) !== 0) {
    const px = ix - ro[0]
    const pz = iz - ro[1]
    if (world.getBlock(px, iy, pz) === id) {
      const pm = world.getBlockMeta(px, iy, pz)
      if ((pm & 3) === facing && (pm & 8) === 0) {
        return {
          isDouble: true,
          primary: { x: px, y: iy, z: pz },
          partner: { x: ix, y: iy, z: iz },
          facing,
          blockId: id,
          def,
        }
      }
    }
    return { isDouble: false, primary: { x: ix, y: iy, z: iz }, partner: null, facing, blockId: id, def }
  }
  const sx = ix + ro[0]
  const sz = iz + ro[1]
  if (world.getBlock(sx, iy, sz) === id) {
    const sm = world.getBlockMeta(sx, iy, sz)
    if ((sm & 3) === facing && (sm & 8) !== 0) {
      return {
        isDouble: true,
        primary: { x: ix, y: iy, z: iz },
        partner: { x: sx, y: iy, z: sz },
        facing,
        blockId: id,
        def,
      }
    }
  }
  return { isDouble: false, primary: { x: ix, y: iy, z: iz }, partner: null, facing, blockId: id, def }
}



function coordKeyInt(wx, wz) {
  return (wx + 0x800000) * 0x1000000 + (wz + 0x800000)
}

function fluidKeyInt(x, y, z) {
  return (x + 0x80000) * 0x10000000 + (z + 0x80000) * 256 + y
}

function unpackFluidKeyX(k) {
  return Math.floor(k / 0x10000000) - 0x80000
}

function unpackFluidKeyY(k) {
  const xShifted = Math.floor(k / 0x10000000)
  return (k - xShifted * 0x10000000) & 255
}

function unpackFluidKeyZ(k) {
  const xShifted = Math.floor(k / 0x10000000)
  return ((k - xShifted * 0x10000000) >>> 8) - 0x80000
}

let _nextWorldUid = 1

const FLUID_NEIGHBOR_OFFSETS = [
  [0, 0, 0],
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1],
]
const FLUID_HORIZ_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const SPIRAL_OFFSETS_CACHE = new Map()

function getSpiralOffsets(renderDistance) {
  let list = SPIRAL_OFFSETS_CACHE.get(renderDistance)
  if (list) return list
  list = []
  for (let dx = -renderDistance; dx <= renderDistance; dx++) {
    for (let dz = -renderDistance; dz <= renderDistance; dz++) {
      list.push([dx, dz])
    }
  }
  list.sort((a, b) => {
    const ra = Math.max(Math.abs(a[0]), Math.abs(a[1]))
    const rb = Math.max(Math.abs(b[0]), Math.abs(b[1]))
    if (ra !== rb) return ra - rb
    return (a[0] * a[0] + a[1] * a[1]) - (b[0] * b[0] + b[1] * b[1])
  })
  SPIRAL_OFFSETS_CACHE.set(renderDistance, list)
  return list
}

const BLOCK_ID_KEYS = {
  GRASS: 'grass',
  DIRT: 'dirt',
  STONE: 'stone',
  OAK_SLAB: 'oak_slab',
  YELLOW_WALL: 'yellow_wall',
  YELLOW_FLOOR: 'yellow_floor',
  YELLOW_CEILING: 'yellow_ceiling',
  RED_WALL: 'red_wall',
  RED_FLOOR: 'red_floor',
  RED_CEILING: 'red_ceiling',
  RED_RUBBLE: 'red_rubble',
  RED_BYPASS_RELAY: 'red_bypass_relay',
  TRIAGE_CABINET: 'triage_cabinet',
  RED_GRATE: 'red_grate',
  RED_TRIM_WALL: 'red_trim_wall',
  RED_PIPE_PANEL: 'red_pipe_panel',
  RED_CATWALK_SLAB: 'red_catwalk_slab',
  FLASHING_LIGHT: 'flashing_light',
  RED_FLASHING_LIGHT: 'red_flashing_light',
  WATER: 'water',
  LAVA: 'lava',
  WHITE_TILE: 'white_tile',
  BLUE_TILE: 'blue_tile',
  PILLAR: 'pillar',
  BOOKSHELF: 'bookshelf',
  DESK: 'desk',
  COMPUTER: 'computer',
  CHAIR: 'chair',
  WOODEN_PILLAR: 'wooden_pillar',
  LADDER: 'ladder',
  FOREST_PATH: 'forest_path',
  PINE_LOG: 'pine_log',
  PINE_LEAVES: 'pine_leaves',
  FOREST_FERN: 'forest_fern',
  FOREST_BRUSH: 'forest_brush',
  TALL_GRASS: 'tall_grass',
  BERRY_BUSH: 'berry_bush',
  PARTY_FLOOR: 'party_floor',
  PARTY_WALL: 'party_wall',
  PARTY_CEILING: 'party_ceiling',
  CAKE: 'cake',
  CONCRETE: 'concrete',
  BRICKS: 'bricks',
  POWER_CEILING: 'power_ceiling',
  PIPE: 'pipe',
  LOCKED_DOOR: 'locked_door',
  POWER_BOX: 'power_box',
  HANGING_WIRES: 'hanging_wires',
  WORKSTATION: 'workstation',
  CAMPFIRE: 'campfire',
  OAK_PLANKS: 'oak_planks',
  TENT_CANVAS: 'tent_canvas',
  PINK_CONCRETE: 'pink_concrete',
  YELLOW_CONCRETE: 'yellow_concrete',
  LIME_CONCRETE: 'lime_concrete',
  BLUE_CONCRETE: 'blue_concrete',
  ASPHALT: 'asphalt',
  SIDEWALK: 'sidewalk',
  ROOF_SHINGLES: 'roof_shingles',
  MAILBOX: 'mailbox',
  SAFE: 'safe',
  VENDING_MACHINE: 'vending_machine',
  BED: 'bed',
  WOODEN_DOOR: 'wooden_door',
  GLASS: 'glass',
  CHEST: 'chest',
  SERVER_RACK: 'server_rack',
  FLOPPY_CONSOLE: 'floppy_console',
  CONTROL_PANEL: 'control_panel',
  CONTROL_MONITOR: 'control_monitor',
  CASTLE_BRICK: 'castle_brick',
  CASTLE_PILLAR: 'castle_pillar',
  CASTLE_CARPET: 'castle_carpet',
  CANDELABRA: 'candelabra',
  PAINTING: 'painting',
  SWORD_PEDESTAL: 'sword_pedestal',
  POWER_CALIBRATOR: 'power_calibrator',
  HAZARD_STRIPE: 'hazard_stripe',
  CRACKED_CONCRETE: 'cracked_concrete',
  RUSTED_METAL: 'rusted_metal',
  ELEVATOR_WALL: 'elevator_wall',
  ELEVATOR_DOOR: 'elevator_door',
  ELEVATOR_BUTTON: 'elevator_button',
  HOTEL_CARPET: 'hotel_carpet',
  HOTEL_WALL: 'hotel_wall',
  HOTEL_CEILING: 'hotel_ceiling',
  HOTEL_TRIM: 'hotel_trim',
  WALL_SCONCE: 'wall_sconce',
  ELEVATOR_FLOOR: 'elevator_floor',
  ARCADE_FLOOR: 'arcade_floor',
  ARCADE_WALL: 'arcade_wall',
  ARCADE_CEILING: 'arcade_ceiling',
  GREEN_FLASHING_LIGHT: 'green_flashing_light',
  PINK_FLASHING_LIGHT: 'pink_flashing_light',
  ARCADE_MACHINE: 'arcade_machine',
  ARCADE_TRIM: 'arcade_trim',
  PISTOL_BLOCK: 'pistol_block',
  CROWBAR_BLOCK: 'crowbar_block',
  AMMO_BOX: 'ammo_box',
  OFFICE_CARPET: 'office_carpet',
  OFFICE_WALL: 'office_wall',
  OFFICE_CEILING: 'office_ceiling',
  CUBICLE_WALL: 'cubicle_wall',
  FILING_CABINET: 'filing_cabinet',
  WATER_COOLER: 'water_cooler',
  TV: 'tv',
  SECURITY_WALL: 'security_wall',
  SECURITY_FLOOR: 'security_floor',
  SECURITY_CEILING: 'security_ceiling',
  SECURITY_TRIM: 'security_trim',
  SECURITY_PANEL: 'security_panel',
  SECURITY_MONITOR: 'security_monitor',
  OVERRIDE_CONSOLE: 'override_console',
  RUN_DOOR: 'run_door',
  TEAL_TILE: 'teal_tile',
  CORAL_TILE: 'coral_tile',
  YELLOW_TILE: 'yellow_tile',
  POOL_LIGHT: 'pool_light',
  POOL_LOUNGER: 'pool_lounger',
  DIVING_BOARD: 'diving_board',
  LIFEBUOY: 'lifebuoy',
  PARTY_CHECKERED_FLOOR: 'party_checkered_floor',
  GIFT_BOX: 'gift_box',
  PARTY_BUNTING: 'party_bunting',
  CONFETTI_LIGHT: 'confetti_light',
  WHITE_VOID: 'white_void',
  HOTEL_DOOR: 'hotel_door',
  WOODEN_LAMP_POST: 'wooden_lamp_post',
  SUBURB_LAMP_POST: 'suburb_lamp_post',
  RED_SUBURB_LAMP_POST: 'red_suburb_lamp_post',
  DINER_MIRROR: 'diner_mirror',
  BINARY_BLOCK: 'binary_block',
  BINARY_GLITCH_BLOCK: 'binary_glitch_block',
  BINARY_TERMINAL: 'binary_terminal',
  PLACEHOLDER: 'placeholder',
}

export const BLOCKS = { AIR: 0 }

export function refreshBlockIds() {
  BLOCKS.AIR = 0
  for (const prop in BLOCK_ID_KEYS) {
    BLOCKS[prop] = Registry.getBlockNum(BLOCK_ID_KEYS[prop])
  }
}

refreshBlockIds()

export const DEV_SEED = 3151998
export const MAX_WAYPOINTS = 15
export const TECH_INDOOR_BUFFER = 42
const TECH_BUCKET_SIZE = 32
const SR_CELL = 240
const CP_CELL = 560
const PR_CELL = 520
const SEC_CELL = 560
const OVR_CELL = 560
export const ARMORY_CELL = 360
export const MAIN_ELEVATOR_CELL = 224
export const SUBSTRUCTURE_HOTEL_CELL = 24
export const SUBSTRUCTURE_EXIT_CELL = 96
export const SUBSTRUCTURE_ARCADE_CELL = 576
export const SUBSTRUCTURE_OFFICE_CELL = 576
export const SUBSTRUCTURE_ARMORY_CELL = 240
export const SUBSTRUCTURE_POWER_ROOM_CELL = 384
export const SUBSTRUCTURE_SECURITY_CELL = 432

export class Chunk {
  constructor(cx, cz, world = null) {
    this.cx = cx
    this.cz = cz
    this.world = world
    this.key = `${cx},${cz}`
    const size = CHUNK_WIDTH * CHUNK_HEIGHT * CHUNK_DEPTH
    this.data = new Uint16Array(size)
    // Fluid depth: 0 = source/still (or empty), 1..7 = horizontal distance from source/drop, 8 = falling
    this.fluid = new Uint8Array(size)
    // Per-voxel metadata (e.g. directional facing 0..3, tall grass height 0..3, bush stage 0..3)
    this.meta = new Uint8Array(size)
    this.growables = new Set()
    this.dirty = true
    this.modified = false
    this.vbo = null
    this.ebo = null
    this.indexCount = 0
    this.indexType16 = false
    this.specialVbo = null
    this.specialEbo = null
    this.specialIndexCount = 0
    this.specialIndexType16 = false
    this.grungeVbo = null
    this.grungeEbo = null
    this.grungeIndexCount = 0
    this.grungeIndexType16 = false
    this.grassVbo = null
    this.grassEbo = null
    this.grassIndexCount = 0
    this.grassIndexType16 = false
    this.waterVbo = null
    this.waterEbo = null
    this.waterIndexCount = 0
    this.waterIndexType16 = false
    this.lights = []
    this.hasCampfire = false
    this.lightsDirty = true
    this.lightCache = null
    this.ambientBlocks = []
    this.ambientDirty = true
    this.minY = 0
    this.maxY = CHUNK_HEIGHT
    this.specialMinY = 0
    this.specialMaxY = CHUNK_HEIGHT
    this.grungeMinY = 0
    this.grungeMaxY = CHUNK_HEIGHT
    this.waterMinY = 0
    this.waterMaxY = CHUNK_HEIGHT
    this.maxDataY = -1
    this._generating = false
    this._chunkRev = (world && typeof world._nextChunkRev === 'number') ? (++world._nextChunkRev) : 1
    this._meshVer = 1
    this._inFlightMeshVer = 0
    this._inFlightMeshAt = 0
  }

  markDirty() {
    this.dirty = true
    if (!this._generating && this.world) this.world.dirtyChunks.add(this)
  }

  index(lx, ly, lz) {
    return lx + (lz << 4) + (ly << 8)
  }

  getLocal(lx, ly, lz) {
    if (
      lx < 0 || lx >= CHUNK_WIDTH ||
      ly < 0 || ly >= CHUNK_HEIGHT ||
      lz < 0 || lz >= CHUNK_DEPTH
    ) {
      return BLOCKS.AIR
    }
    return this.data[this.index(lx, ly, lz)]
  }

  setLocal(lx, ly, lz, id) {
    if (
      lx < 0 || lx >= CHUNK_WIDTH ||
      ly < 0 || ly >= CHUNK_HEIGHT ||
      lz < 0 || lz >= CHUNK_DEPTH
    ) {
      return
    }
    const idx = this.index(lx, ly, lz)
    this.data[idx] = id
    if (id !== 0 && ly > this.maxDataY) this.maxDataY = ly
    if (!this._generating) {
      this._chunkRev = (this.world && typeof this.world._nextChunkRev === 'number') ? (++this.world._nextChunkRev) : (this._chunkRev + 1)
      this.markDirty()
      this.ambientDirty = true
    }
    if (BLOCKS.BERRY_BUSH > 0 && id === BLOCKS.BERRY_BUSH) {
      this.growables.add(idx)
      if (!this._generating && this.world) this.world.growableChunks.add(this)
    } else if (this.growables.size > 0) {
      this.growables.delete(idx)
      if (this.growables.size === 0 && !this._generating && this.world) {
        this.world.growableChunks.delete(this)
      }
    }
  }

  getFluidLocal(lx, ly, lz) {
    if (
      lx < 0 || lx >= CHUNK_WIDTH ||
      ly < 0 || ly >= CHUNK_HEIGHT ||
      lz < 0 || lz >= CHUNK_DEPTH
    ) {
      return 0
    }
    return this.fluid[this.index(lx, ly, lz)]
  }

  setFluidLocal(lx, ly, lz, level) {
    if (
      lx < 0 || lx >= CHUNK_WIDTH ||
      ly < 0 || ly >= CHUNK_HEIGHT ||
      lz < 0 || lz >= CHUNK_DEPTH
    ) {
      return
    }
    this.fluid[this.index(lx, ly, lz)] = level
    if (level !== 0 && ly > this.maxDataY) this.maxDataY = ly
    if (!this._generating) {
      this._chunkRev = (this.world && typeof this.world._nextChunkRev === 'number') ? (++this.world._nextChunkRev) : (this._chunkRev + 1)
      this.markDirty()
    }
  }

  getMetaLocal(lx, ly, lz) {
    if (
      lx < 0 || lx >= CHUNK_WIDTH ||
      ly < 0 || ly >= CHUNK_HEIGHT ||
      lz < 0 || lz >= CHUNK_DEPTH
    ) {
      return 0
    }
    return this.meta[this.index(lx, ly, lz)]
  }

  setMetaLocal(lx, ly, lz, val) {
    if (
      lx < 0 || lx >= CHUNK_WIDTH ||
      ly < 0 || ly >= CHUNK_HEIGHT ||
      lz < 0 || lz >= CHUNK_DEPTH
    ) {
      return
    }
    this.meta[this.index(lx, ly, lz)] = val & 255
    if (!this._generating) {
      this._chunkRev = (this.world && typeof this.world._nextChunkRev === 'number') ? (++this.world._nextChunkRev) : (this._chunkRev + 1)
      this.markDirty()
    }
  }

  rebuildGrowables() {
    this.growables.clear()
    const bushId = BLOCKS.BERRY_BUSH
    const data = this.data
    const fluid = this.fluid
    let maxY = -1
    for (let i = data.length - 1; i >= 0; i--) {
      if (data[i] !== 0 || fluid[i] !== 0) {
        maxY = i >> 8
        break
      }
    }
    this.maxDataY = maxY
    if (!bushId || maxY < 0) {
      if (!this._generating && this.world) this.world.growableChunks.delete(this)
      return
    }
    const limit = (maxY + 1) << 8
    for (let i = 0; i < limit; i++) {
      if (data[i] === bushId) this.growables.add(i)
    }
    if (!this._generating && this.world) {
      if (this.growables.size > 0) this.world.growableChunks.add(this)
      else this.world.growableChunks.delete(this)
    }
  }
}

export class VoxelWorld {
  constructor(seed = 0, options = {}) {
    this.seed = seed
    this.dimension = options.dimension || Registry.getPrimaryDimensionId()
    this.isModded = Boolean(options.isModded)
    this.vhsStage = Boolean(options.vhsStage)
    const dimDef = Registry.getDimensionDef(this.dimension)
    this.dimensionDef = dimDef || null
    this.floorY = typeof dimDef?.floorY === 'number' && Number.isFinite(dimDef.floorY)
      ? Math.floor(dimDef.floorY)
      : (this.isModded ? FLOOR_Y : ((Registry.isPrimaryDimension(this.dimension) || this.dimension === 'substructure') ? RAISED_FLOOR_Y : FLOOR_Y))
    this.floorOffset = this.floorY - FLOOR_Y
    this.roofTopY = this.dimension === 'substructure'
      ? (12 + this.floorOffset)
      : (ROOF_TOP_Y + this.floorOffset)
    this.topCapY = typeof dimDef?.topCapY === 'number' && Number.isFinite(dimDef.topCapY)
      ? Math.floor(dimDef.topCapY)
      : this.roofTopY
    this.halfExtent = Number.isFinite(options.halfExtent)
      ? Math.max(16, Math.floor(options.halfExtent))
      : (typeof dimDef?.halfExtent === 'number' && dimDef.halfExtent > 0
          ? Math.max(16, Math.floor(dimDef.halfExtent))
          : Infinity)
    const defSpawn = dimDef?.defaultSpawn || null
    const mapSpawn = (s, fb) => (s && Number.isFinite(s.x)) ? { ...s } : fb
    this.dreamCastleHasBlade = this.dimension === 'dream' && Boolean(options.hasBlackBlade)
    this.dreamCastleBedPos = (Registry.isDreamVariant(this.dimension) && dimDef?.hasWakeBed !== false && dimDef?.castleBedPos !== null)
      ? mapSpawn(dimDef?.castleBedPos, { x: 0.5, y: 4.5, z: -14.5 })
      : null
    this.dreamSpawnPos = Registry.isDreamRealm(this.dimension) ? mapSpawn(defSpawn, { x: 0.5, y: 4.0, z: 112.5 }) : null
    if (this.dimension === 'dream_sky_islands') {
      const skyLayout = this.getSkyIslandsLayout()
      if (skyLayout?.spawnPos) this.dreamSpawnPos = { ...skyLayout.spawnPos }
      if (skyLayout?.bedPos) this.dreamCastleBedPos = { ...skyLayout.bedPos }
    }
    this.prologueQuarantined = this.dimension === 'prologue' && Boolean(options.prologueQuarantined)
    this.prologueGroundY = this.dimension === 'prologue'
      ? (Number.isFinite(options.prologueGroundY)
          ? Math.max(20, Math.min(80, Math.floor(options.prologueGroundY)))
          : (this.prologueQuarantined ? 48 : 20))
      : 20
    if (this.dimension === 'prologue' && this.prologueGroundY > 20) {
      this.topCapY = CHUNK_HEIGHT - 1
    }
    this.prologueLayout = this.dimension === 'prologue' ? this.getPrologueLayout() : null
    this.substructureSpawnPos = this.dimension === 'substructure' ? mapSpawn(defSpawn, { x: 0.5, y: this.floorY + 1.0, z: -8.0, yaw: 90 }) : null
    this.runSpawnPos = this.dimension === 'run' ? mapSpawn(defSpawn, { x: 0.5, y: 4.1, z: 8.5, yaw: -90 }) : null
    this.runDoorPos = this.dimension === 'run' ? mapSpawn(dimDef?.exitDoorPos, { x: 0.5, y: 5.0, z: -221.5 }) : null
    this.allowedLightBlockIds = Array.isArray(dimDef?.allowedLightBlocks) && dimDef.allowedLightBlocks.length > 0
      ? new Set(dimDef.allowedLightBlocks.map((name) => Registry.getBlockNum(name)).filter((id) => id > 0))
      : null
    this._largeColliderAnchors = new Map()
    this._s1 = (seed % 9973) * 0.13
    this._s2 = (Math.floor(seed / 97) % 9973) * 0.17
    this._worldUid = _nextWorldUid++
    this._worldEpoch = 1
    this._nextChunkRev = 0
    this._workerPool = options.workerPool || null
    this._pendingGenKeys = new Map()
    this.chunks = new Map()
    this.dirtyChunks = new Set()
    this.growableChunks = new Set()
    this.savedChunkData = new Map()
    this.savedFluidData = new Map()
    this.savedMetaData = new Map()
    this.lightFields = new Map()
    this._lightFieldBuckets = new Map()
    this._flashAnchorCache = new Map()
    this._flashAnchorGen = 0
    this._glMeshPool = []
    this._glSpecialMeshPool = []
    this._glGrungeMeshPool = []
    this._glGrassMeshPool = []
    this._glWaterMeshPool = []
    this._glDeleteQueue = []
    this._chunkPoolCap = 32
    this._unloadQueue = []
    this._unloadPending = false
    this.fluidQueue = new Set()
    this.lavaFluidQueue = new Set()
    this._fluidBatch = new Float64Array(512)
    this.fluidTickAccum = 0
    this.lavaTickAccum = 0
    this.cropTickAccum = 0
    this.populatedOutposts = new Set()
    this.pendingMobSpawns = []
    this.spawnedJournalChunks = new Set()
    this.spawnedWormAreas = new Set()
    this.pendingItemSpawns = []
    this.containers = new Map()
    this.stoveStates = new Map()
    this.slabData = new Map()
    this.slabDataByChunk = new Map()
    this.wallTexts = new Map()
    this.wallTextsByChunk = new Map()
    this.wallTextDiffs = new Map()
    this.bulletHolesByChunk = new Map()
    this.modData = {}
    this.lightsOutActive = false
    this.techSites = []
    this.serverRoomSites = []
    this.controlPanelSites = []
    this.powerRoomSites = []
    this.securityRoomSites = []
    this.overrideRoomSites = []
    this._techSiteIds = new Set()
    this._techCellBuckets = new Map()
    this._techBufferBuckets = new Map()
    this._generatedSrCells = new Set()
    this._generatedCpCells = new Set()
    this._generatedPrCells = new Set()
    this._generatedSecCells = new Set()
    this._generatedOvrCells = new Set()
    this._lastTechCpGx = NaN
    this._lastTechCpGz = NaN
    this._lastTechPrGx = NaN
    this._lastTechPrGz = NaN
    this._lastTechSrGx = NaN
    this._lastTechSrGz = NaN
    this._lastTechSecGx = NaN
    this._lastTechSecGz = NaN
    this._lastTechOvrGx = NaN
    this._lastTechOvrGz = NaN
    this.armorySites = []
    this._armorySiteIds = new Set()
    this._armoryCellBuckets = new Map()
    this._armoryBufferBuckets = new Map()
    this._generatedArmoryCells = new Set()
    this._lastArmoryGx = NaN
    this._lastArmoryGz = NaN
    this._mainElevatorCache = new Map()
    this._exitElevatorCache = new Map()
    this._arcadeSiteCache = new Map()
    this._officeSiteCache = new Map()
    this._substructureArmoryCache = new Map()
    this._substructurePowerRoomCache = new Map()
    this._substructureSecurityCache = new Map()
    this._structBucketCache = new Map()
    this._lastCx = NaN
    this._lastCz = NaN
    this._lastChunk = null
    this._streamCx = NaN
    this._streamCz = NaN
    this._streamRD = -1
    this._streamIdx = 0
    this._streamDone = false
    this._biomeSiteVer = 1
    this._lastBiomeWx = NaN
    this._lastBiomeWz = NaN
    this._lastBiomeSkip = false
    this._lastBiomeVer = -1
    this._lastBiomeVal = 'default'
    this._biomeColX = new Int32Array(2048)
    this._biomeColZ = new Int32Array(2048)
    this._biomeColSkip = new Uint8Array(2048)
    this._biomeColVer = new Int32Array(2048)
    this._biomeColVer.fill(-1)
    this._biomeColVal = new Array(2048)
    if ((Registry.isPrimaryDimension(this.dimension) || this.dimension === 'lockdown') && !this.isModded) {
      this.initTechSites()
      this.initArmorySites()
    }
    this.hellEscapeRoom = (!this.isModded && this.dimension === 'hell') ? this._computeHellEscapeRoomSite() : null
  }

  isWithinBounds(wx, wz) {
    if (!Number.isFinite(this.halfExtent)) return true
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    return ix >= -this.halfExtent && ix < this.halfExtent && iz >= -this.halfExtent && iz < this.halfExtent
  }

  chunkKey(cx, cz) {
    return `${cx},${cz}`
  }

  worldToChunk(wx, wz) {
    return {
      cx: Math.floor(wx / CHUNK_WIDTH),
      cz: Math.floor(wz / CHUNK_DEPTH),
    }
  }

  getChunkInt(cx, cz) {
    if (cx === this._lastCx && cz === this._lastCz) {
      return this._lastChunk
    }
    const chunk = this.chunks.get(chunkKeyInt(cx, cz)) || null
    this._lastCx = cx
    this._lastCz = cz
    this._lastChunk = chunk
    return chunk
  }

  getChunk(cx, cz) {
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null
    return this.getChunkInt(cx | 0, cz | 0)
  }

  markDirty(cx, cz) {
    const chunk = this.getChunkInt(cx | 0, cz | 0)
    if (chunk) {
      chunk.dirty = true
      chunk._meshVer++
      chunk._inFlightMeshVer = 0
      chunk._scratchGen = (chunk._scratchGen || 0) + 1
      if (chunk.lightCache) {
        chunk._prevLightCache = chunk.lightCache
        chunk.lightCache = null
      }
      this.dirtyChunks.add(chunk)
    }
  }

  markMeshDirty(cx, cz) {
    const chunk = this.getChunkInt(cx | 0, cz | 0)
    if (chunk) {
      chunk.dirty = true
      chunk._meshVer++
      chunk._inFlightMeshVer = 0
      chunk._scratchGen = (chunk._scratchGen || 0) + 1
      this.dirtyChunks.add(chunk)
    }
  }

  loadModifiedChunks(chunkMap, fluidMap = null, metaMap = null, blockPalette = null, blockDataBytes = 0) {
    this.savedChunkData.clear()
    this.savedFluidData.clear()
    this.savedMetaData.clear()
    const remap = blockPalette ? Registry.buildBlockIdRemap(blockPalette) : null
    if (chunkMap) {
      for (const [key, rawData] of chunkMap.entries()) {
        const arr = decodeChunkBlockDataBytes(rawData, blockDataBytes)
        if (remap) {
          for (let i = 0; i < arr.length; i++) {
            const bid = arr[i]
            if (bid !== 0 && bid < remap.length) {
              arr[i] = remap[bid]
            }
          }
        }
        this.savedChunkData.set(key, arr)
      }
    }
    if (fluidMap) {
      for (const [key, fdata] of fluidMap.entries()) {
        this.savedFluidData.set(key, new Uint8Array(fdata))
      }
    }
    if (metaMap) {
      for (const [key, mdata] of metaMap.entries()) {
        this.savedMetaData.set(key, new Uint8Array(mdata))
      }
    }
  }

  _exportChunkLayer(savedMap, chunkProp) {
    const isU16 = chunkProp === 'data'
    for (const chunk of this.chunks.values()) {
      if (chunk.modified) {
        savedMap.set(chunk.key, isU16 ? new Uint16Array(chunk[chunkProp]) : new Uint8Array(chunk[chunkProp]))
      }
    }
    const out = {}
    for (const [key, data] of savedMap.entries()) {
      if (data && data.byteLength > 0) {
        out[key] = Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64')
      }
    }
    return out
  }

  exportModifiedChunks() {
    for (const chunk of this.chunks.values()) {
      if (chunk.modified) {
        const key = chunk.key
        this.savedFluidData.set(key, new Uint8Array(chunk.fluid))
        this.savedMetaData.set(key, new Uint8Array(chunk.meta))
      }
    }
    return this._exportChunkLayer(this.savedChunkData, 'data')
  }

  exportModifiedFluids() {
    return this._exportChunkLayer(this.savedFluidData, 'fluid')
  }

  exportModifiedMeta() {
    return this._exportChunkLayer(this.savedMetaData, 'meta')
  }

  exportModifiedRawLayers() {
    for (const chunk of this.chunks.values()) {
      if (chunk.modified) {
        const key = chunk.key
        this.savedChunkData.set(key, new Uint16Array(chunk.data))
        this.savedFluidData.set(key, new Uint8Array(chunk.fluid))
        this.savedMetaData.set(key, new Uint8Array(chunk.meta))
      }
    }
    const snapMap = (map, isU16) => {
      const entries = []
      for (const [key, data] of map.entries()) {
        if (data && data.length > 0) {
          entries.push([key, isU16 ? new Uint16Array(data) : new Uint8Array(data)])
        }
      }
      return entries
    }
    return {
      chunks: snapMap(this.savedChunkData, true),
      fluids: snapMap(this.savedFluidData, false),
      meta: snapMap(this.savedMetaData, false),
    }
  }

  exportModData() {
    return this.modData && typeof this.modData === 'object' ? this.modData : {}
  }

  importModData(data) {
    this.modData = data && typeof data === 'object' ? JSON.parse(JSON.stringify(data)) : {}
  }

  dispose(gl) {
    if (gl) {
      const vaoExt = gl._vaoExt
      for (const chunk of this.chunks.values()) {
        if (chunk.vbo) gl.deleteBuffer(chunk.vbo)
        if (chunk.ebo) gl.deleteBuffer(chunk.ebo)
        if (chunk.vao && vaoExt) vaoExt.deleteVertexArrayOES(chunk.vao)
        if (chunk.specialVbo) gl.deleteBuffer(chunk.specialVbo)
        if (chunk.specialEbo) gl.deleteBuffer(chunk.specialEbo)
        if (chunk.specialVao && vaoExt) vaoExt.deleteVertexArrayOES(chunk.specialVao)
        if (chunk.grungeVbo) gl.deleteBuffer(chunk.grungeVbo)
        if (chunk.grungeEbo) gl.deleteBuffer(chunk.grungeEbo)
        if (chunk.grungeVao && vaoExt) vaoExt.deleteVertexArrayOES(chunk.grungeVao)
        if (chunk.grassVbo) gl.deleteBuffer(chunk.grassVbo)
        if (chunk.grassEbo) gl.deleteBuffer(chunk.grassEbo)
        if (chunk.grassVao && vaoExt) vaoExt.deleteVertexArrayOES(chunk.grassVao)
        if (chunk.waterVbo) gl.deleteBuffer(chunk.waterVbo)
        if (chunk.waterEbo) gl.deleteBuffer(chunk.waterEbo)
        if (chunk.waterVao && vaoExt) vaoExt.deleteVertexArrayOES(chunk.waterVao)
        if (chunk._beStaticBatches) {
          const buckets = chunk._beStaticBatches.buckets
          const beVaoExt = chunk._beStaticBatches.vaoExt || vaoExt
          if (buckets) {
            for (let bi = 0; bi < buckets.length; bi++) {
              const bk = buckets[bi]
              if (bk.vao && beVaoExt) beVaoExt.deleteVertexArrayOES(bk.vao)
              if (bk.vbo) gl.deleteBuffer(bk.vbo)
              if (bk.ebo) gl.deleteBuffer(bk.ebo)
            }
          }
          chunk._beStaticBatches = null
        }
        chunk.lightCache = null
        chunk._prevLightCache = null
      }
      for (let i = 0; i < this._glMeshPool.length; i++) {
        const slot = this._glMeshPool[i]
        if (slot.vbo) gl.deleteBuffer(slot.vbo)
        if (slot.ebo) gl.deleteBuffer(slot.ebo)
        if (slot.vao && vaoExt) vaoExt.deleteVertexArrayOES(slot.vao)
      }
      for (let i = 0; i < this._glSpecialMeshPool.length; i++) {
        const slot = this._glSpecialMeshPool[i]
        if (slot.vbo) gl.deleteBuffer(slot.vbo)
        if (slot.ebo) gl.deleteBuffer(slot.ebo)
        if (slot.vao && vaoExt) vaoExt.deleteVertexArrayOES(slot.vao)
      }
      for (let i = 0; i < this._glGrungeMeshPool.length; i++) {
        const slot = this._glGrungeMeshPool[i]
        if (slot.vbo) gl.deleteBuffer(slot.vbo)
        if (slot.ebo) gl.deleteBuffer(slot.ebo)
        if (slot.vao && vaoExt) vaoExt.deleteVertexArrayOES(slot.vao)
      }
      for (let i = 0; i < this._glGrassMeshPool.length; i++) {
        const slot = this._glGrassMeshPool[i]
        if (slot.vbo) gl.deleteBuffer(slot.vbo)
        if (slot.ebo) gl.deleteBuffer(slot.ebo)
        if (slot.vao && vaoExt) vaoExt.deleteVertexArrayOES(slot.vao)
      }
      for (let i = 0; i < this._glWaterMeshPool.length; i++) {
        const slot = this._glWaterMeshPool[i]
        if (slot.vbo) gl.deleteBuffer(slot.vbo)
        if (slot.ebo) gl.deleteBuffer(slot.ebo)
        if (slot.vao && vaoExt) vaoExt.deleteVertexArrayOES(slot.vao)
      }
      for (let i = 0; i < this._glDeleteQueue.length; i++) {
        const slot = this._glDeleteQueue[i]
        if (slot.vbo) gl.deleteBuffer(slot.vbo)
        if (slot.ebo) gl.deleteBuffer(slot.ebo)
        if (slot.vao && vaoExt) vaoExt.deleteVertexArrayOES(slot.vao)
      }
    }
    this._worldEpoch++
    if (this._workerPool) this._workerPool.disposeWorld(this)
    this._pendingGenKeys.clear()
    this._glMeshPool.length = 0
    this._glSpecialMeshPool.length = 0
    this._glGrungeMeshPool.length = 0
    this._glGrassMeshPool.length = 0
    this._glWaterMeshPool.length = 0
    this._glDeleteQueue.length = 0
    this.chunks.clear()
    this.dirtyChunks.clear()
    this.growableChunks.clear()
    this.savedChunkData.clear()
    this.savedFluidData.clear()
    this.savedMetaData.clear()
    this.lightFields.clear()
    this._lightFieldBuckets.clear()
    this._flashAnchorCache.clear()
    this._flashAnchorGen++
    this.fluidQueue.clear()
    this.lavaFluidQueue.clear()
    this.fluidTickAccum = 0
    this.lavaTickAccum = 0
    this.populatedOutposts.clear()
    this.pendingMobSpawns.length = 0
    this.spawnedJournalChunks.clear()
    this.spawnedWormAreas.clear()
    this.pendingItemSpawns.length = 0
    this.containers.clear()
    this.stoveStates.clear()
    this.slabData.clear()
    this.slabDataByChunk.clear()
    this.wallTexts.clear()
    this.wallTextsByChunk.clear()
    this.wallTextDiffs.clear()
    this.bulletHolesByChunk.clear()
    this._mainElevatorCache.clear()
    this._exitElevatorCache.clear()
    this._arcadeSiteCache.clear()
    this._officeSiteCache.clear()
    this._substructureArmoryCache.clear()
    this._substructurePowerRoomCache.clear()
    this._substructureSecurityCache.clear()
    this._structBucketCache?.clear()
    this._lastCx = NaN
    this._lastCz = NaN
    this._lastChunk = null
    this._streamCx = NaN
    this._streamCz = NaN
    this._streamRD = -1
    this._streamIdx = 0
    this._streamDone = false
  }

  wallTextFaceKey(wx, wy, wz, face) {
    return `${Math.floor(wx)},${Math.floor(wy)},${Math.floor(wz)},${Math.floor(face)}`
  }

  _setWallTextInternal(entry) {
    const fk = this.wallTextFaceKey(entry.x, entry.y, entry.z, entry.face)
    this.wallTexts.set(fk, entry)
    const cInt = chunkKeyInt(Math.floor(entry.x) >> 4, Math.floor(entry.z) >> 4)
    let set = this.wallTextsByChunk.get(cInt)
    if (!set) {
      set = new Set()
      this.wallTextsByChunk.set(cInt, set)
    }
    set.add(fk)
    return fk
  }

  _deleteWallTextInternal(fk) {
    const cur = this.wallTexts.get(fk)
    if (!cur) return null
    this.wallTexts.delete(fk)
    const cInt = chunkKeyInt(Math.floor(cur.x) >> 4, Math.floor(cur.z) >> 4)
    const set = this.wallTextsByChunk.get(cInt)
    if (set) {
      set.delete(fk)
      if (set.size === 0) this.wallTextsByChunk.delete(cInt)
    }
    return cur
  }

  clearWallTextsForChunk(cx, cz) {
    const cInt = chunkKeyInt(cx, cz)
    const set = this.wallTextsByChunk.get(cInt)
    if (!set) return
    for (const fk of set) {
      this.wallTexts.delete(fk)
    }
    this.wallTextsByChunk.delete(cInt)
  }

  clearWallTextsOnBlock(wx, wy, wz) {
    const ix = Math.floor(wx)
    const iy = Math.floor(wy)
    const iz = Math.floor(wz)
    for (let face = 0; face < 4; face++) {
      const fk = this.wallTextFaceKey(ix, iy, iz, face)
      const prev = this.wallTexts.get(fk) ?? this.wallTextDiffs.get(fk)
      if (!prev && !this.wallTextDiffs.has(fk)) continue
      this._deleteWallTextInternal(fk)
      if (prev && prev.generated) {
        this.wallTextDiffs.set(fk, null)
      } else {
        this.wallTextDiffs.delete(fk)
      }
    }
  }

  clearBulletHolesForChunk(cx, cz) {
    this.bulletHolesByChunk.delete(chunkKeyInt(cx, cz))
  }

  clearAllBulletHoles() {
    this.bulletHolesByChunk.clear()
  }

  clearBulletHolesOnBlock(wx, wy, wz) {
    const ix = Math.floor(wx)
    const iy = Math.floor(wy)
    const iz = Math.floor(wz)
    const cInt = chunkKeyInt(ix >> 4, iz >> 4)
    const list = this.bulletHolesByChunk.get(cInt)
    if (!list || list.length === 0) return
    let write = 0
    for (let i = 0; i < list.length; i++) {
      const h = list[i]
      if (h.bx === ix && h.by === iy && h.bz === iz) continue
      list[write++] = h
    }
    list.length = write
    if (write === 0) {
      this.bulletHolesByChunk.delete(cInt)
    }
  }

  addBulletHole(bx, by, bz, point, normal, seed = null) {
    if (!point || !normal) return null
    const ix = Math.floor(bx)
    const iy = Math.floor(by)
    const iz = Math.floor(bz)
    if (iy < 0 || iy >= CHUNK_HEIGHT || !this.isWithinBounds(ix, iz)) return null

    const cx = ix >> 4
    const cz = iz >> 4
    const chunk = this.getChunk(cx, cz)
    if (!chunk) return null

    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    if (!isFullSolidBulletBlock(chunk.data[idx], chunk.meta[idx])) return null

    const faceIdx = normalToBulletFace(normal)
    if (faceIdx < 0) return null

    const nx = faceIdx === 2 ? 1 : faceIdx === 3 ? -1 : 0
    const ny = faceIdx === 4 ? 1 : faceIdx === 5 ? -1 : 0
    const nz = faceIdx === 0 ? 1 : faceIdx === 1 ? -1 : 0
    const ax = ix + nx
    const ay = iy + ny
    const az = iz + nz
    if (ay >= 0 && ay < CHUNK_HEIGHT) {
      const frontId = this.getBlock(ax, ay, az)
      if (frontId !== 0 && isFullSolidBulletBlock(frontId, this.getBlockMeta(ax, ay, az))) {
        return null
      }
    }

    const entry = createBulletHoleEntry(ix, iy, iz, faceIdx, point, seed)
    if (!entry) return null

    const cInt = chunkKeyInt(cx, cz)
    let list = this.bulletHolesByChunk.get(cInt)
    if (!list) {
      list = []
      this.bulletHolesByChunk.set(cInt, list)
    }
    while (list.length >= MAX_BULLET_HOLES_PER_CHUNK) {
      list.shift()
    }
    list.push(entry)
    return entry
  }

  canWriteWallFaceAt(wx, wy, wz, face) {
    const fInfo = WALL_FACE_DATA[face]
    if (!fInfo) return false
    const ix = Math.floor(wx)
    const iy = Math.floor(wy)
    const iz = Math.floor(wz)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return false
    const blockId = this.getBlock(ix, iy, iz)
    const def = Registry.getBlock(blockId)
    if (!isWritableWallBlockDef(def)) return false
    const frontId = this.getBlock(ix + fInfo.nx, iy + fInfo.ny, iz + fInfo.nz)
    if (frontId !== BLOCKS.AIR) return false
    return true
  }

  placeWallText(anchorX, anchorY, anchorZ, face, rawText, { ink = 'charcoal', font = 'scribble', seed = null, generated = false, syncDiff = true } = {}) {
    const fInfo = WALL_FACE_DATA[face]
    if (!fInfo) return null
    const finalFont = (font === 'bubble' || font === 'draw') ? font : 'scribble'
    const cleanText = sanitizeWallTextInput(rawText, finalFont).trim()
    if (!cleanText) return null

    const ix = Math.floor(anchorX)
    const iy = Math.floor(anchorY)
    const iz = Math.floor(anchorZ)
    if (!this.canWriteWallFaceAt(ix, iy, iz, face)) return null

    const desiredSpan = chooseWallSpanForText(cleanText, finalFont)
    let minStep = 0
    let maxStep = 0
    for (let ext = 1; ext < desiredSpan; ext++) {
      let extended = false
      const nextRight = maxStep + 1
      if (this.canWriteWallFaceAt(ix + nextRight * fInfo.tx, iy, iz + nextRight * fInfo.tz, face)) {
        maxStep = nextRight
        extended = true
      }
      if (maxStep - minStep + 1 >= desiredSpan) break
      const nextLeft = minStep - 1
      if (this.canWriteWallFaceAt(ix + nextLeft * fInfo.tx, iy, iz + nextLeft * fInfo.tz, face)) {
        minStep = nextLeft
        extended = true
      }
      if (maxStep - minStep + 1 >= desiredSpan) break
      if (!extended) break
    }

    const segCount = maxStep - minStep + 1
    const finalSeed = seed !== null ? (seed >>> 0) : hashWallTextKey(`${ix},${iy},${iz},${face},${cleanText}`, this.seed)
    const entries = []
    for (let step = minStep; step <= maxStep; step++) {
      const bx = ix + step * fInfo.tx
      const bz = iz + step * fInfo.tz
      const entry = {
        x: bx,
        y: iy,
        z: bz,
        face,
        text: cleanText,
        font: finalFont,
        segIdx: step - minStep,
        segCount,
        seed: finalSeed,
        ink: String(ink || 'charcoal'),
        generated: Boolean(generated),
      }
      const fk = this._setWallTextInternal(entry)
      if (syncDiff) {
        this.wallTextDiffs.set(fk, entry)
      }
      entries.push(entry)
    }
    return entries
  }

  applyWallTextEntries(list, syncDiff = true) {
    if (!Array.isArray(list)) return
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      if (!item || typeof item !== 'object') continue
      const fk = this.wallTextFaceKey(item.x, item.y, item.z, item.face)
      if (item.removed) {
        this._deleteWallTextInternal(fk)
        if (syncDiff) this.wallTextDiffs.set(fk, null)
        continue
      }
      if (!item.text) continue
      const finalFont = (item.font === 'bubble' || item.font === 'draw') ? item.font : 'scribble'
      const clean = {
        x: Math.floor(item.x),
        y: Math.floor(item.y),
        z: Math.floor(item.z),
        face: Math.floor(item.face),
        text: sanitizeWallTextInput(item.text, finalFont).trim(),
        font: finalFont,
        segIdx: Math.max(0, Math.floor(item.segIdx || 0)),
        segCount: Math.max(1, Math.min(4, Math.floor(item.segCount || 1))),
        seed: (Number(item.seed) || 0) >>> 0,
        ink: String(item.ink || 'charcoal'),
        generated: Boolean(item.generated),
      }
      if (!clean.text || clean.face < 0 || clean.face > 3) continue
      this._setWallTextInternal(clean)
      if (syncDiff) {
        this.wallTextDiffs.set(fk, clean)
      }
    }
  }

  exportWallTextDiffs() {
    const out = {}
    for (const [fk, entry] of this.wallTextDiffs.entries()) {
      out[fk] = entry ? { ...entry } : null
    }
    return out
  }

  importWallTextDiffs(raw) {
    this.wallTextDiffs.clear()
    this.wallTexts.clear()
    this.wallTextsByChunk.clear()
    if (!raw || typeof raw !== 'object') return
    for (const [fk, val] of Object.entries(raw)) {
      if (val === null) {
        this.wallTextDiffs.set(fk, null)
        continue
      }
      if (!val || typeof val !== 'object' || !val.text) continue
      const finalFont = (val.font === 'bubble' || val.font === 'draw') ? val.font : 'scribble'
      const entry = {
        x: Math.floor(val.x),
        y: Math.floor(val.y),
        z: Math.floor(val.z),
        face: Math.floor(val.face),
        text: sanitizeWallTextInput(val.text, finalFont).trim(),
        font: finalFont,
        segIdx: Math.max(0, Math.floor(val.segIdx || 0)),
        segCount: Math.max(1, Math.min(4, Math.floor(val.segCount || 1))),
        seed: (Number(val.seed) || 0) >>> 0,
        ink: String(val.ink || 'charcoal'),
        generated: Boolean(val.generated),
      }
      if (!entry.text || entry.face < 0 || entry.face > 3) continue
      this.wallTextDiffs.set(fk, entry)
      const cx = entry.x >> 4
      const cz = entry.z >> 4
      if (this.getChunk(cx, cz)) {
        this._setWallTextInternal(entry)
      }
    }
  }

  syncChunkWallTexts(chunk, biomeCache = null) {
    if (!chunk) return
    const cx = chunk.cx
    const cz = chunk.cz
    this.clearWallTextsForChunk(cx, cz)

    // Procedural ominous wall text spawns in indoor main/substructure/hell dimensions
    if (Registry.allowsProceduralWallText(this.dimension)) {
      let cSeed = (Math.imul(cx, 374761393) ^ Math.imul(cz, 668265263) ^ Math.imul(this.seed | 0, 1442695041) ^ 0x51a7f31) >>> 0
      const cRng = () => {
        cSeed = (cSeed + 0x6d2b79f5) | 0
        let t = Math.imul(cSeed ^ (cSeed >>> 15), 1 | cSeed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }

      if (cRng() < 0.16) {
        const wy = this.floorY + 2 // Eye-level wall block
        const baseX = cx * CHUNK_WIDTH
        const baseZ = cz * CHUNK_DEPTH
        const getColBiome = (lx, lz) => {
          const wx = baseX + lx
          const wz = baseZ + lz
          if (biomeCache instanceof Map) {
            const cached = biomeCache.get(coordKeyInt(wx, wz))
            if (cached !== undefined) return cached
          }
          return this.getBiome(wx, wz)
        }

        const candidates = []
        for (let lz = 2; lz <= 13; lz++) {
          for (let lx = 2; lx <= 13; lx++) {
            const wx = baseX + lx
            const wz = baseZ + lz
            if (this.isHellEscapeRoomArea(wx, wz, 2)) continue
            const wallBiome = getColBiome(lx, lz)
            if (!isIndoorWallTextBiome(wallBiome)) continue
            const id = chunk.getLocal(lx, wy, lz)
            const def = Registry.getBlock(id)
            if (!isProceduralWallBlockDef(def)) continue

            for (let face = 0; face < 4; face++) {
              const fInfo = WALL_FACE_DATA[face]
              const nlx = lx + fInfo.nx
              const nlz = lz + fInfo.nz
              if (this.isHellEscapeRoomArea(baseX + nlx, baseZ + nlz, 2)) continue
              const airBiome = getColBiome(nlx, nlz)
              if (!isIndoorWallTextBiome(airBiome)) continue
              if (chunk.getLocal(nlx, wy, nlz) !== BLOCKS.AIR) continue
              if (chunk.getLocal(nlx, wy - 1, nlz) !== BLOCKS.AIR) continue
              candidates.push({ lx, lz, face, biome: wallBiome })
            }
          }
        }

        if (candidates.length > 0) {
          const pick = candidates[Math.floor(cRng() * candidates.length)]
          const fInfo = WALL_FACE_DATA[pick.face]
          const text = pickOminousWallMessage(pick.biome, cRng)
          const desiredSpan = chooseWallSpanForText(text)

          const canGenStep = (step) => {
            const slx = pick.lx + step * fInfo.tx
            const slz = pick.lz + step * fInfo.tz
            const snlx = slx + fInfo.nx
            const snlz = slz + fInfo.nz
            if (slx < 1 || slx > 14 || slz < 1 || slz > 14) return false
            if (snlx < 0 || snlx > 15 || snlz < 0 || snlz > 15) return false
            if (this.isHellEscapeRoomArea(baseX + slx, baseZ + slz, 2)) return false
            if (this.isHellEscapeRoomArea(baseX + snlx, baseZ + snlz, 2)) return false
            if (!isIndoorWallTextBiome(getColBiome(slx, slz))) return false
            if (!isIndoorWallTextBiome(getColBiome(snlx, snlz))) return false
            const bId = chunk.getLocal(slx, wy, slz)
            if (!isProceduralWallBlockDef(Registry.getBlock(bId))) return false
            if (chunk.getLocal(snlx, wy, snlz) !== BLOCKS.AIR) return false
            if (chunk.getLocal(snlx, wy - 1, snlz) !== BLOCKS.AIR) return false
            return true
          }

          let minStep = 0
          let maxStep = 0
          for (let ext = 1; ext < desiredSpan; ext++) {
            let extended = false
            if (canGenStep(maxStep + 1)) {
              maxStep++
              extended = true
            }
            if (maxStep - minStep + 1 >= desiredSpan) break
            if (canGenStep(minStep - 1)) {
              minStep--
              extended = true
            }
            if (maxStep - minStep + 1 >= desiredSpan) break
            if (!extended) break
          }

          const segCount = maxStep - minStep + 1
          const wx0 = baseX + pick.lx
          const wz0 = baseZ + pick.lz
          const msgSeed = hashWallTextKey(`${wx0},${wy},${wz0},${pick.face},${text}`, this.seed)
          const ink = pick.biome === 'red'
            ? (cRng() < 0.72 ? 'crimson' : 'charcoal')
            : (cRng() < 0.28 && pick.biome !== 'party' ? 'crimson' : 'charcoal')

          for (let step = minStep; step <= maxStep; step++) {
            const bx = wx0 + step * fInfo.tx
            const bz = wz0 + step * fInfo.tz
            const fk = this.wallTextFaceKey(bx, wy, bz, pick.face)
            if (this.wallTextDiffs.has(fk)) continue
            this._setWallTextInternal({
              x: bx,
              y: wy,
              z: bz,
              face: pick.face,
              text,
              segIdx: step - minStep,
              segCount,
              seed: msgSeed,
              ink,
              generated: true,
            })
          }
        }
      }
    }

    // Overlay player custom wall writings saved for blocks inside this chunk
    for (const [fk, diff] of this.wallTextDiffs.entries()) {
      if (!diff) continue
      if ((diff.x >> 4) !== cx || (diff.z >> 4) !== cz) continue
      const lx = diff.x & 15
      const lz = diff.z & 15
      if (diff.y < 0 || diff.y >= CHUNK_HEIGHT) continue
      const id = chunk.getLocal(lx, diff.y, lz)
      if (!isWritableWallBlockDef(Registry.getBlock(id))) continue
      this._setWallTextInternal(diff)
    }
  }

  containerKey(wx, wy, wz) {
    return `${Math.floor(wx)},${Math.floor(wy)},${Math.floor(wz)}`
  }

  getContainerSlots(wx, wy, wz) {
    const key = this.containerKey(wx, wy, wz)
    return this.containers.get(key) || null
  }

  setContainerSlots(wx, wy, wz, slots, maxSlots = null) {
    const key = this.containerKey(wx, wy, wz)
    if (!Array.isArray(slots)) {
      this.containers.delete(key)
      return
    }
    const ix = Math.floor(wx)
    const iy = Math.floor(wy)
    const iz = Math.floor(wz)
    const loadedId = this.getBlock(ix, iy, iz)
    const loadedDef = loadedId ? Registry.getBlock(loadedId) : null
    const explicitMax = Number(maxSlots)
    const cap = loadedDef?.slots > 0
      ? Math.max(1, Math.min(108, Math.floor(loadedDef.slots)))
      : (Number.isFinite(explicitMax) && explicitMax > 0
        ? Math.max(1, Math.min(108, Math.floor(explicitMax)))
        : Math.max(8, Math.min(108, slots.length)))
    const allowedItems = Array.isArray(loadedDef?.allowedItems) && loadedDef.allowedItems.length > 0
      ? new Set(loadedDef.allowedItems)
      : null
    const clean = new Array(cap).fill(null)
    let any = false
    for (let i = 0; i < Math.min(cap, slots.length); i++) {
      const s = slots[i]
      if (!s || s.count <= 0) continue
      const id = s.item?.id || s.id
      if (!id) continue
      if (allowedItems && !allowedItems.has(id)) continue
      const iDef = Registry.getItem(id)
      const iBlk = iDef?.blockId ? Registry.getBlock(iDef.blockId) : null
      const isContainerItem = Boolean(iDef?.isContainer || iBlk?.isContainer || id === 'chest' || id === 'ammo_box')
      if (isContainerItem) {
        const retains = Registry.containerRetainsContents(iDef || iBlk || id)
        const hasStored = Array.isArray(s.contents) && s.contents.some((c) => c && c.count > 0 && (c.item || c.id))
        if (retains || hasStored) continue
      }
      const entry = { id, count: Math.max(1, Math.floor(s.count)) }
      if (typeof s.charge === 'number') entry.charge = Number(s.charge.toFixed(2))
      if (s.active) entry.active = true
      if (typeof s.ammo === 'number' && Number.isFinite(s.ammo)) entry.ammo = Math.max(0, Math.floor(s.ammo))
      if (typeof s.durability === 'number' && Number.isFinite(s.durability)) entry.durability = Math.max(0, Math.floor(s.durability))
      if (typeof s.noteId === 'number' && Number.isFinite(s.noteId)) entry.noteId = Math.floor(s.noteId)
      clean[i] = entry
      any = true
    }
    if (any) {
      this.containers.set(key, clean)
    } else {
      this.containers.delete(key)
    }
  }

  deleteContainer(wx, wy, wz) {
    this.containers.delete(this.containerKey(wx, wy, wz))
  }

  exportContainers() {
    const out = {}
    for (const [key, slots] of this.containers.entries()) {
      out[key] = slots
    }
    return out
  }

  importContainers(raw) {
    this.containers.clear()
    if (!raw || typeof raw !== 'object') return
    for (const [key, slots] of Object.entries(raw)) {
      if (!Array.isArray(slots)) continue
      const parts = key.split(',')
      if (parts.length !== 3) continue
      this.setContainerSlots(Number(parts[0]), Number(parts[1]), Number(parts[2]), slots)
    }
  }

  stoveKey(wx, wy, wz) {
    return `${Math.floor(wx)},${Math.floor(wy)},${Math.floor(wz)}`
  }

  getStoveState(wx, wy, wz) {
    return this.stoveStates.get(this.stoveKey(wx, wy, wz)) || null
  }

  setStoveState(wx, wy, wz, state) {
    const key = this.stoveKey(wx, wy, wz)
    const cleanSlot = (s) => {
      if (!s || typeof s.id !== 'string' || !s.id || !(s.count > 0)) return null
      const entry = { id: s.id, count: Math.max(1, Math.floor(s.count)) }
      if (s.extra && typeof s.extra === 'object') {
        entry.extra = { ...s.extra }
      }
      return entry
    }
    const input = cleanSlot(state?.input)
    const output = cleanSlot(state?.output)
    const progress = input && Number.isFinite(Number(state?.progress)) ? Math.max(0, Number(state.progress)) : 0
    const cookTime = Number.isFinite(Number(state?.cookTime)) ? Math.max(0.5, Number(state.cookTime)) : 0
    if (!input && !output) {
      this.stoveStates.delete(key)
      return null
    }
    const clean = { input, output, progress, cookTime }
    this.stoveStates.set(key, clean)
    return clean
  }

  deleteStoveState(wx, wy, wz) {
    this.stoveStates.delete(this.stoveKey(wx, wy, wz))
  }

  exportStoveStates() {
    const out = {}
    for (const [key, st] of this.stoveStates.entries()) {
      if (!st || (!st.input && !st.output)) continue
      out[key] = {
        input: st.input ? { ...st.input } : null,
        output: st.output ? { ...st.output } : null,
        progress: Number.isFinite(st.progress) ? st.progress : 0,
        cookTime: Number.isFinite(st.cookTime) ? st.cookTime : 0,
      }
    }
    return out
  }

  importStoveStates(raw) {
    this.stoveStates.clear()
    if (!raw || typeof raw !== 'object') return
    for (const [key, st] of Object.entries(raw)) {
      if (!st || typeof st !== 'object') continue
      const parts = key.split(',')
      if (parts.length !== 3) continue
      this.setStoveState(Number(parts[0]), Number(parts[1]), Number(parts[2]), st)
    }
  }

  slabKey(wx, wy, wz) {
    return `${Math.floor(wx)},${Math.floor(wy)},${Math.floor(wz)}`
  }

  _setSlabTopInternal(ix, iy, iz, topSlabId) {
    const k = `${ix},${iy},${iz}`
    const cInt = chunkKeyInt(ix >> 4, iz >> 4)
    if (typeof topSlabId === 'string' && topSlabId.length > 0) {
      this.slabData.set(k, topSlabId)
      let set = this.slabDataByChunk.get(cInt)
      if (!set) {
        set = new Set()
        this.slabDataByChunk.set(cInt, set)
      }
      set.add(k)
    } else if (this.slabData.has(k)) {
      this.slabData.delete(k)
      const set = this.slabDataByChunk.get(cInt)
      if (set) {
        set.delete(k)
        if (set.size === 0) this.slabDataByChunk.delete(cInt)
      }
    }
  }

  getSlabTopBlock(wx, wy, wz) {
    return this.slabData.get(`${Math.floor(wx)},${Math.floor(wy)},${Math.floor(wz)}`) || null
  }

  getSlabTopNumIdInt(ix, iy, iz) {
    const topStr = this.slabData.get(`${ix | 0},${iy | 0},${iz | 0}`)
    return topStr ? Registry.getBlockNum(topStr) : 0
  }

  exportSlabData() {
    const out = {}
    for (const [key, topId] of this.slabData.entries()) {
      out[key] = topId
    }
    return out
  }

  importSlabData(raw) {
    this.slabData.clear()
    this.slabDataByChunk.clear()
    if (!raw || typeof raw !== 'object') return
    for (const [key, topId] of Object.entries(raw)) {
      if (typeof topId !== 'string' || !topId) continue
      const parts = key.split(',')
      if (parts.length !== 3) continue
      const ix = Math.floor(Number(parts[0]))
      const iy = Math.floor(Number(parts[1]))
      const iz = Math.floor(Number(parts[2]))
      if (!Number.isFinite(ix) || !Number.isFinite(iy) || !Number.isFinite(iz)) continue
      if (iy < 0 || iy >= CHUNK_HEIGHT) continue
      this._setSlabTopInternal(ix, iy, iz, topId)
    }
  }

  getChunkSlabEntries(cx, cz) {
    const set = this.slabDataByChunk.get(chunkKeyInt(cx, cz))
    if (!set || set.size === 0) return null
    const entries = []
    for (const k of set) {
      const topIdStr = this.slabData.get(k)
      if (!topIdStr) continue
      const topNum = Registry.getBlockNum(topIdStr)
      if (topNum <= 0) continue
      const parts = k.split(',')
      const ix = Number(parts[0]) | 0
      const iy = Number(parts[1]) | 0
      const iz = Number(parts[2]) | 0
      const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
      entries.push([idx, topNum])
    }
    return entries.length > 0 ? entries : null
  }

  loadPopulatedOutposts(keys) {
    this.populatedOutposts.clear()
    if (Array.isArray(keys)) {
      for (const k of keys) {
        if (typeof k === 'string' && k) this.populatedOutposts.add(k)
      }
    }
  }

  exportPopulatedOutposts() {
    return Array.from(this.populatedOutposts)
  }

  drainPendingMobSpawns() {
    if (this.pendingMobSpawns.length === 0) return []
    const out = this.pendingMobSpawns.slice()
    this.pendingMobSpawns.length = 0
    return out
  }

  loadSpawnedJournalChunks(keys) {
    this.spawnedJournalChunks.clear()
    if (Array.isArray(keys)) {
      for (const k of keys) {
        if (typeof k === 'string' && k) this.spawnedJournalChunks.add(k)
      }
    }
  }

  exportSpawnedJournalChunks() {
    return Array.from(this.spawnedJournalChunks)
  }

  loadSpawnedWormAreas(keys) {
    this.spawnedWormAreas.clear()
    if (Array.isArray(keys)) {
      for (const k of keys) {
        if (typeof k === 'string' && k) this.spawnedWormAreas.add(k)
      }
    }
  }

  exportSpawnedWormAreas() {
    return Array.from(this.spawnedWormAreas)
  }

  drainPendingItemSpawns() {
    if (this.pendingItemSpawns.length === 0) return []
    const out = this.pendingItemSpawns.slice()
    this.pendingItemSpawns.length = 0
    return out
  }

  _insertSiteBuckets(buckets, site, pad = 0) {
    const bMinX = Math.floor((site.minX - pad) / TECH_BUCKET_SIZE)
    const bMaxX = Math.floor((site.maxX + pad) / TECH_BUCKET_SIZE)
    const bMinZ = Math.floor((site.minZ - pad) / TECH_BUCKET_SIZE)
    const bMaxZ = Math.floor((site.maxZ + pad) / TECH_BUCKET_SIZE)
    for (let bx = bMinX; bx <= bMaxX; bx++) {
      for (let bz = bMinZ; bz <= bMaxZ; bz++) {
        const key = chunkKeyInt(bx, bz)
        let arr = buckets.get(key)
        if (!arr) {
          arr = []
          buckets.set(key, arr)
        }
        arr.push(site)
      }
    }
  }

  _findSiteInBuckets(buckets, wx, wz, pad = 0) {
    const list = buckets.get(chunkKeyInt(Math.floor(wx / TECH_BUCKET_SIZE), Math.floor(wz / TECH_BUCKET_SIZE)))
    if (!list) return null
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      if (wx >= s.minX - pad && wx <= s.maxX + pad && wz >= s.minZ - pad && wz <= s.maxZ + pad) {
        return s
      }
    }
    return null
  }

  _isTooCloseToSites(sites, cx, cz, minDist) {
    const minDistSq = minDist * minDist
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i]
      if (distSqXZ(cx, cz, s.cx, s.cz) < minDistSq) return true
    }
    return false
  }

  _findClosestSiteInList(list, wx, wz, xKey, yKey, zKey) {
    let best = null
    let bestDistSq = Infinity
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      const dx = s[xKey] + 0.5 - wx
      const dz = s[zKey] + 0.5 - wz
      const d2 = dx * dx + dz * dz
      if (d2 < bestDistSq) {
        bestDistSq = d2
        best = s
      }
    }
    if (!best) return null
    return {
      site: best,
      [xKey]: best[xKey],
      [yKey]: best[yKey],
      [zKey]: best[zKey],
      dist: Math.sqrt(bestDistSq),
    }
  }

  _findClosestSubstructureSite(wx, wz, cellSize, getter, xKey, yKey, zKey) {
    const gxCenter = Math.floor((Math.floor(wx) + 12) / cellSize)
    const gzCenter = Math.floor((Math.floor(wz) + 12) / cellSize)
    let best = null
    let bestDistSq = Infinity
    const consider = (site) => {
      if (!site) return
      const sdx = site[xKey] + 0.5 - wx
      const sdz = site[zKey] + 0.5 - wz
      const d2 = sdx * sdx + sdz * sdz
      if (d2 < bestDistSq) {
        bestDistSq = d2
        best = site
      }
    }
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        consider(getter.call(this, gxCenter + dx, gzCenter + dz))
      }
    }
    consider(getter.call(this, 0, 0))
    if (!best) return null
    return {
      site: best,
      [xKey]: best[xKey],
      [yKey]: best[yKey],
      [zKey]: best[zKey],
      dist: Math.sqrt(bestDistSq),
    }
  }

  _findSubstructureCellSiteAt(wx, wz, cellSize, sectorOffset, getter) {
    if (this.dimension !== 'substructure') return null
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const cellKey = chunkKeyInt(
      Math.floor((ix + 12) / SUBSTRUCTURE_HOTEL_CELL),
      Math.floor((iz + 12) / SUBSTRUCTURE_HOTEL_CELL)
    )
    const gx = Math.floor((ix + 12 + sectorOffset) / cellSize)
    const gz = Math.floor((iz + 12 + sectorOffset) / cellSize)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const site = getter.call(this, gx + dx, gz + dz)
        if (site && site.cellSet.has(cellKey)) return site
      }
    }
    return null
  }

  _findSubstructureBoundsSiteAt(wx, wz, cellSize, getter) {
    if (this.dimension !== 'substructure') return null
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const gx = Math.floor((ix + 12) / cellSize)
    const gz = Math.floor((iz + 12) / cellSize)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const site = getter.call(this, gx + dx, gz + dz)
        if (
          site &&
          ix >= site.boundsMinX && ix <= site.boundsMaxX &&
          iz >= site.boundsMinZ && iz <= site.boundsMaxZ
        ) {
          return site
        }
      }
    }
    return null
  }

  _registerTechSite(site) {
    if (!site || this._techSiteIds.has(site.id)) return
    this._techSiteIds.add(site.id)
    this.techSites.push(site)
    this._biomeSiteVer++
    if (site.biome === 'control_panel') {
      this.controlPanelSites.push(site)
    } else if (site.biome === 'power_room') {
      this.powerRoomSites.push(site)
    } else if (site.biome === 'security') {
      this.securityRoomSites.push(site)
    } else if (site.biome === 'override_room') {
      this.overrideRoomSites.push(site)
    } else {
      this.serverRoomSites.push(site)
    }

    this._insertSiteBuckets(this._techCellBuckets, site, 0)
    this._insertSiteBuckets(this._techBufferBuckets, site, TECH_INDOOR_BUFFER)
  }

  _generateControlPanelCell(gx, gz) {
    const cKey = chunkKeyInt(gx, gz)
    if (this._generatedCpCells.has(cKey)) return
    this._generatedCpCells.add(cKey)

    const offX = 120 + Math.floor(this.hash2D(gx, gz, 9101) * (CP_CELL - 240))
    const offZ = 120 + Math.floor(this.hash2D(gx, gz, 9102) * (CP_CELL - 240))
    const cx = gx * CP_CELL + offX
    const cz = gz * CP_CELL + offZ
    // Keep away from immediate spawn area in non-dev seeds
    const minCpDist = Math.max(200, this.getSpawnSafetyRadius() + 20)
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < minCpDist * minCpDist) return

    this._registerTechSite({
      id: `cp_${gx}_${gz}`,
      biome: 'control_panel',
      minX: cx - 11,
      maxX: cx + 10,
      minZ: cz - 11,
      maxZ: cz + 10,
      cx,
      cz,
      doorXMin: cx - 2,
      doorXMax: cx + 2,
      doorZMin: cz - 2,
      doorZMax: cz + 2,
      panelX: cx,
      panelY: this.floorY + 1,
      panelZ: cz + 1,
      panelFacing: 2,
    })
  }

  _generateServerRoomCell(gx, gz) {
    const cKey = chunkKeyInt(gx, gz)
    if (this._generatedSrCells.has(cKey)) return
    this._generatedSrCells.add(cKey)

    if (this.hash2D(gx, gz, 9200) >= 0.72) return
    const offX = 48 + Math.floor(this.hash2D(gx, gz, 9201) * (SR_CELL - 96))
    const offZ = 48 + Math.floor(this.hash2D(gx, gz, 9202) * (SR_CELL - 96))
    const cx = gx * SR_CELL + offX
    const cz = gz * SR_CELL + offZ
    const minSrDist = Math.max(180, this.getSpawnSafetyRadius() + 20)
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < minSrDist * minSrDist) return

    // Ensure nearby control panel sectors exist so we never overlap a control panel
    const cpGx = Math.floor(cx / CP_CELL)
    const cpGz = Math.floor(cz / CP_CELL)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        this._generateControlPanelCell(cpGx + dx, cpGz + dz)
      }
    }
    if (this._isTooCloseToSites(this.controlPanelSites, cx, cz, 96)) return

    const offsetSide = this.hash2D(gx, gz, 9205) < 0.5 ? -3 : 3
    this._registerTechSite({
      id: `sr_${gx}_${gz}`,
      biome: 'server_room',
      minX: cx - 10,
      maxX: cx + 9,
      minZ: cz - 10,
      maxZ: cz + 9,
      cx,
      cz,
      doorXMin: cx - 2,
      doorXMax: cx + 2,
      doorZMin: cz - 2,
      doorZMax: cz + 2,
      consoleX: cx + offsetSide,
      consoleY: this.floorY + 1,
      consoleZ: cz + 4,
      consoleFacing: 2,
    })
  }

  _generatePowerRoomCell(gx, gz) {
    const cKey = chunkKeyInt(gx, gz)
    if (this._generatedPrCells.has(cKey)) return
    this._generatedPrCells.add(cKey)

    const offX = 110 + Math.floor(this.hash2D(gx, gz, 9311) * (PR_CELL - 220))
    const offZ = 110 + Math.floor(this.hash2D(gx, gz, 9312) * (PR_CELL - 220))
    const cx = gx * PR_CELL + offX
    const cz = gz * PR_CELL + offZ
    // Keep away from immediate spawn area in non-dev seeds
    const minPrDist = Math.max(185, this.getSpawnSafetyRadius() + 20)
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < minPrDist * minPrDist) return

    // Ensure nearby control panels and server rooms exist so we never overlap them
    const cpGx = Math.floor(cx / CP_CELL)
    const cpGz = Math.floor(cz / CP_CELL)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        this._generateControlPanelCell(cpGx + dx, cpGz + dz)
      }
    }
    if (this._isTooCloseToSites(this.controlPanelSites, cx, cz, 44)) return

    const srGx = Math.floor(cx / SR_CELL)
    const srGz = Math.floor(cz / SR_CELL)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        this._generateServerRoomCell(srGx + dx, srGz + dz)
      }
    }
    if (this._isTooCloseToSites(this.serverRoomSites, cx, cz, 44)) return
    if (this._isTooCloseToSites(this.powerRoomSites, cx, cz, 44)) return

    this._registerTechSite({
      id: `pr_${gx}_${gz}`,
      biome: 'power_room',
      minX: cx - 11,
      maxX: cx + 10,
      minZ: cz - 11,
      maxZ: cz + 10,
      cx,
      cz,
      doorXMin: cx - 2,
      doorXMax: cx + 2,
      doorZMin: cz - 2,
      doorZMax: cz + 2,
      calibratorX: cx,
      calibratorY: this.floorY + 1,
      calibratorZ: cz + 1,
      calibratorFacing: 2,
    })
  }

  _generateSecurityRoomCell(gx, gz) {
    const cKey = chunkKeyInt(gx, gz)
    if (this._generatedSecCells.has(cKey)) return
    this._generatedSecCells.add(cKey)

    const offX = 120 + Math.floor(this.hash2D(gx, gz, 9911) * (SEC_CELL - 240))
    const offZ = 120 + Math.floor(this.hash2D(gx, gz, 9912) * (SEC_CELL - 240))
    const cx = gx * SEC_CELL + offX
    const cz = gz * SEC_CELL + offZ
    // Keep away from immediate spawn area in non-dev seeds
    const minSecDist = Math.max(200, this.getSpawnSafetyRadius() + 20)
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < minSecDist * minSecDist) return

    // Only check overlaps against small tech rooms when they actually exist in this dimension
    if (this.dimension === 'main') {
      const cpGx = Math.floor(cx / CP_CELL)
      const cpGz = Math.floor(cz / CP_CELL)
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          this._generateControlPanelCell(cpGx + dx, cpGz + dz)
        }
      }
      if (this._isTooCloseToSites(this.controlPanelSites, cx, cz, 48)) return

      const prGx = Math.floor(cx / PR_CELL)
      const prGz = Math.floor(cz / PR_CELL)
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          this._generatePowerRoomCell(prGx + dx, prGz + dz)
        }
      }
      if (this._isTooCloseToSites(this.powerRoomSites, cx, cz, 48)) return

      const srGx = Math.floor(cx / SR_CELL)
      const srGz = Math.floor(cz / SR_CELL)
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          this._generateServerRoomCell(srGx + dx, srGz + dz)
        }
      }
      if (this._isTooCloseToSites(this.serverRoomSites, cx, cz, 48)) return
    }

    if (this._isTooCloseToSites(this.securityRoomSites, cx, cz, 48)) return

    this._registerTechSite({
      id: `sec_${gx}_${gz}`,
      biome: 'security',
      sgx: gx,
      sgz: gz,
      minX: cx - 10,
      maxX: cx + 10,
      minZ: cz - 10,
      maxZ: cz + 10,
      boundsMinX: cx - 10,
      boundsMaxX: cx + 10,
      boundsMinZ: cz - 10,
      boundsMaxZ: cz + 10,
      cx,
      cz,
      doorXMin: cx - 2,
      doorXMax: cx + 2,
      doorZMin: cz - 2,
      doorZMax: cz + 2,
      panelX: cx,
      panelY: this.floorY + 1,
      panelZ: cz - 5,
      panelFacing: 2,
    })
  }

  _generateOverrideRoomCell(gx, gz) {
    const cKey = chunkKeyInt(gx, gz)
    if (this._generatedOvrCells.has(cKey)) return
    this._generatedOvrCells.add(cKey)

    const offX = 120 + Math.floor(this.hash2D(gx, gz, 9941) * (OVR_CELL - 240))
    const offZ = 120 + Math.floor(this.hash2D(gx, gz, 9942) * (OVR_CELL - 240))
    const cx = gx * OVR_CELL + offX
    const cz = gz * OVR_CELL + offZ
    const minOvrDist = Math.max(200, this.getSpawnSafetyRadius() + 20)
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < minOvrDist * minOvrDist) return

    if (this._isTooCloseToSites(this.overrideRoomSites, cx, cz, 48)) return

    this._registerTechSite({
      id: `ovr_${gx}_${gz}`,
      biome: 'override_room',
      ogx: gx,
      ogz: gz,
      minX: cx - 10,
      maxX: cx + 10,
      minZ: cz - 10,
      maxZ: cz + 10,
      boundsMinX: cx - 10,
      boundsMaxX: cx + 10,
      boundsMinZ: cz - 10,
      boundsMaxZ: cz + 10,
      cx,
      cz,
      doorXMin: cx - 2,
      doorXMax: cx + 2,
      doorZMin: cz - 2,
      doorZMax: cz + 2,
      consoleX: cx,
      consoleY: this.floorY + 1,
      consoleZ: cz - 4,
      consoleFacing: 2,
    })
  }

  _ensureTechRegionsAround(wx, wz) {
    if (this.seed === DEV_SEED) return
    if (this.dimension === 'lockdown') {
      const ovrGx = Math.floor(wx / OVR_CELL)
      const ovrGz = Math.floor(wz / OVR_CELL)
      if (ovrGx === this._lastTechOvrGx && ovrGz === this._lastTechOvrGz) return
      this._lastTechOvrGx = ovrGx
      this._lastTechOvrGz = ovrGz
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          this._generateOverrideRoomCell(ovrGx + dx, ovrGz + dz)
        }
      }
      return
    }
    if (this.dimension !== 'main') return
    const cpGx = Math.floor(wx / CP_CELL)
    const cpGz = Math.floor(wz / CP_CELL)
    const prGx = Math.floor(wx / PR_CELL)
    const prGz = Math.floor(wz / PR_CELL)
    const srGx = Math.floor(wx / SR_CELL)
    const srGz = Math.floor(wz / SR_CELL)
    if (
      cpGx === this._lastTechCpGx && cpGz === this._lastTechCpGz &&
      prGx === this._lastTechPrGx && prGz === this._lastTechPrGz &&
      srGx === this._lastTechSrGx && srGz === this._lastTechSrGz
    ) {
      return
    }
    this._lastTechCpGx = cpGx
    this._lastTechCpGz = cpGz
    this._lastTechPrGx = prGx
    this._lastTechPrGz = prGz
    this._lastTechSrGx = srGx
    this._lastTechSrGz = srGz
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        this._generateControlPanelCell(cpGx + dx, cpGz + dz)
      }
    }
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        this._generatePowerRoomCell(prGx + dx, prGz + dz)
      }
    }
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        this._generateServerRoomCell(srGx + dx, srGz + dz)
      }
    }
  }

  initTechSites() {
    this.techSites.length = 0
    this._biomeSiteVer++
    this.serverRoomSites.length = 0
    this.controlPanelSites.length = 0
    this.powerRoomSites.length = 0
    this.securityRoomSites.length = 0
    this.overrideRoomSites.length = 0
    this._techSiteIds.clear()
    this._techCellBuckets.clear()
    this._techBufferBuckets.clear()
    this._generatedSrCells.clear()
    this._generatedCpCells.clear()
    this._generatedPrCells.clear()
    this._generatedSecCells.clear()
    this._generatedOvrCells.clear()
    this._lastTechCpGx = NaN
    this._lastTechCpGz = NaN
    this._lastTechPrGx = NaN
    this._lastTechPrGz = NaN
    this._lastTechSrGx = NaN
    this._lastTechSrGz = NaN
    this._lastTechSecGx = NaN
    this._lastTechSecGz = NaN
    this._lastTechOvrGx = NaN
    this._lastTechOvrGz = NaN

    if (this.dimension === 'lockdown') {
      if (this.seed === DEV_SEED) {
        this._registerTechSite({
          id: 'dev_ovr_0',
          biome: 'override_room',
          ogx: 0,
          ogz: 0,
          minX: -34,
          maxX: -14,
          minZ: -34,
          maxZ: -14,
          boundsMinX: -34,
          boundsMaxX: -14,
          boundsMinZ: -34,
          boundsMaxZ: -14,
          cx: -24,
          cz: -24,
          doorXMin: -26,
          doorXMax: -22,
          doorZMin: -26,
          doorZMax: -22,
          consoleX: -24,
          consoleY: this.floorY + 1,
          consoleZ: -28,
          consoleFacing: 2,
        })
        return
      }
      for (let gx = -2; gx <= 2; gx++) {
        for (let gz = -2; gz <= 2; gz++) {
          this._generateOverrideRoomCell(gx, gz)
        }
      }
      return
    }

    if (this.dimension !== 'main') return

    if (this.seed === DEV_SEED) {
      // Dev Seed 3151998: 4 server rooms + 1 control panel + 1 power room clustered directly around spawn
      this._registerTechSite({
        id: 'dev_sr_0',
        biome: 'server_room',
        minX: 28,
        maxX: 47,
        minZ: -2,
        maxZ: 17,
        cx: 38,
        cz: 8,
        doorXMin: 36,
        doorXMax: 40,
        doorZMin: 6,
        doorZMax: 10,
        consoleX: 41,
        consoleY: this.floorY + 1,
        consoleZ: 12,
        consoleFacing: 2,
      })
      this._registerTechSite({
        id: 'dev_cp_0',
        biome: 'control_panel',
        minX: 28,
        maxX: 49,
        minZ: 18,
        maxZ: 39,
        cx: 39,
        cz: 29,
        doorXMin: 36,
        doorXMax: 40,
        doorZMin: 27,
        doorZMax: 31,
        panelX: 39,
        panelY: this.floorY + 1,
        panelZ: 30,
        panelFacing: 2,
      })
      this._registerTechSite({
        id: 'dev_sr_1',
        biome: 'server_room',
        minX: -32,
        maxX: -13,
        minZ: -2,
        maxZ: 17,
        cx: -22,
        cz: 8,
        doorXMin: -24,
        doorXMax: -20,
        doorZMin: 6,
        doorZMax: 10,
        consoleX: -25,
        consoleY: this.floorY + 1,
        consoleZ: 12,
        consoleFacing: 2,
      })
      this._registerTechSite({
        id: 'dev_sr_2',
        biome: 'server_room',
        minX: -2,
        maxX: 17,
        minZ: 28,
        maxZ: 47,
        cx: 8,
        cz: 38,
        doorXMin: 6,
        doorXMax: 10,
        doorZMin: 36,
        doorZMax: 40,
        consoleX: 12,
        consoleY: this.floorY + 1,
        consoleZ: 42,
        consoleFacing: 2,
      })
      this._registerTechSite({
        id: 'dev_sr_3',
        biome: 'server_room',
        minX: -2,
        maxX: 17,
        minZ: -32,
        maxZ: -13,
        cx: 8,
        cz: -22,
        doorXMin: 6,
        doorXMax: 10,
        doorZMin: -24,
        doorZMax: -20,
        consoleX: 12,
        consoleY: this.floorY + 1,
        consoleZ: -26,
        consoleFacing: 0,
      })
      this._registerTechSite({
        id: 'dev_pr_0',
        biome: 'power_room',
        minX: -34,
        maxX: -13,
        minZ: 18,
        maxZ: 39,
        cx: -23,
        cz: 29,
        doorXMin: -25,
        doorXMax: -21,
        doorZMin: 27,
        doorZMax: 31,
        calibratorX: -23,
        calibratorY: this.floorY + 1,
        calibratorZ: 30,
        calibratorFacing: 2,
      })
      return
    }

    // Predetermine regional server rooms, control panels, and power rooms in memory from world seed (Security Room lives in lockdown)
    for (let gx = -2; gx <= 2; gx++) {
      for (let gz = -2; gz <= 2; gz++) {
        this._generateControlPanelCell(gx, gz)
        this._generatePowerRoomCell(gx, gz)
      }
    }
    for (let gx = -4; gx <= 4; gx++) {
      for (let gz = -4; gz <= 4; gz++) {
        this._generateServerRoomCell(gx, gz)
      }
    }
  }

  getTechSiteAt(wx, wz) {
    this._ensureTechRegionsAround(wx, wz)
    return this._findSiteInBuckets(this._techCellBuckets, wx, wz, 0)
  }

  isNearTechSite(wx, wz, pad = TECH_INDOOR_BUFFER) {
    return this._findSiteInBuckets(this._techBufferBuckets, wx, wz, pad) !== null
  }

  _registerArmorySite(site) {
    if (!site || this._armorySiteIds.has(site.id)) return
    this._armorySiteIds.add(site.id)
    this.armorySites.push(site)
    this._biomeSiteVer++
    this._insertSiteBuckets(this._armoryCellBuckets, site, 0)
    this._insertSiteBuckets(this._armoryBufferBuckets, site, 28)
  }

  _generateArmoryCell(gx, gz) {
    const cKey = chunkKeyInt(gx, gz)
    if (this._generatedArmoryCells.has(cKey)) return
    this._generatedArmoryCells.add(cKey)
    if ((this.dimension !== 'main' && this.dimension !== 'lockdown') || this.seed === DEV_SEED) return

    // Semi-rare Armory chambers across the main dimension
    if (this.hash2D(gx, gz, 9701) >= 0.42) return

    const offX = 56 + Math.floor(this.hash2D(gx, gz, 9703) * (ARMORY_CELL - 112))
    const offZ = 56 + Math.floor(this.hash2D(gx, gz, 9707) * (ARMORY_CELL - 112))
    const cx = gx * ARMORY_CELL + offX
    const cz = gz * ARMORY_CELL + offZ
    const minArmoryDist = Math.max(180, this.getSpawnSafetyRadius() + 20)
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < minArmoryDist * minArmoryDist) return

    // Never overlap Server Rooms, Control Panels, or Power Rooms
    this._ensureTechRegionsAround(cx, cz)
    if (this._isTooCloseToSites(this.techSites, cx, cz, 32)) return

    // Never spawn inside outdoor Forest / Suburb biomes
    const probePts = [
      [cx, cz],
      [cx - 14, cz - 14],
      [cx + 14, cz - 14],
      [cx - 14, cz + 14],
      [cx + 14, cz + 14],
    ]
    for (let i = 0; i < probePts.length; i++) {
      const b = this.getBiome(probePts[i][0], probePts[i][1], { skipArmory: true })
      if (b === 'forest' || b === 'suburb' || Registry.isDreamRealm(b)) return
    }

    this._registerArmorySite({
      id: `armory_${gx}_${gz}`,
      biome: 'armory',
      minX: cx - 9,
      maxX: cx + 9,
      minZ: cz - 9,
      maxZ: cz + 9,
      cx,
      cz,
      doorXMin: cx - 1,
      doorXMax: cx + 1,
      doorZMin: cz - 1,
      doorZMax: cz + 1,
    })
  }

  _ensureArmoryRegionsAround(wx, wz) {
    if ((this.dimension !== 'main' && this.dimension !== 'lockdown') || this.seed === DEV_SEED) return
    const agx = Math.floor(wx / ARMORY_CELL)
    const agz = Math.floor(wz / ARMORY_CELL)
    if (agx === this._lastArmoryGx && agz === this._lastArmoryGz) return
    this._lastArmoryGx = agx
    this._lastArmoryGz = agz
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        this._generateArmoryCell(agx + dx, agz + dz)
      }
    }
  }

  initArmorySites() {
    this.armorySites.length = 0
    this._biomeSiteVer++
    this._armorySiteIds.clear()
    this._armoryCellBuckets.clear()
    this._armoryBufferBuckets.clear()
    this._generatedArmoryCells.clear()
    this._lastArmoryGx = NaN
    this._lastArmoryGz = NaN
    if ((this.dimension !== 'main' && this.dimension !== 'lockdown') || this.seed === DEV_SEED) return
    for (let gx = -2; gx <= 2; gx++) {
      for (let gz = -2; gz <= 2; gz++) {
        this._generateArmoryCell(gx, gz)
      }
    }
  }

  getArmorySiteAt(wx, wz) {
    if ((this.dimension !== 'main' && this.dimension !== 'lockdown') || this.seed === DEV_SEED) return null
    this._ensureArmoryRegionsAround(wx, wz)
    return this._findSiteInBuckets(this._armoryCellBuckets, wx, wz, 0)
  }

  isNearArmorySite(wx, wz, pad = 28) {
    if ((this.dimension !== 'main' && this.dimension !== 'lockdown') || this.seed === DEV_SEED) return false
    return this._findSiteInBuckets(this._armoryBufferBuckets, wx, wz, pad) !== null
  }

  getClosestControlPanel(wx, wz) {
    if (this.dimension !== 'main') return null
    this._ensureTechRegionsAround(wx, wz)
    return this._findClosestSiteInList(this.controlPanelSites, wx, wz, 'panelX', 'panelY', 'panelZ')
  }

  getClosestPowerRoom(wx, wz) {
    if (this.dimension === 'substructure') {
      return this._findClosestSubstructureSite(wx, wz, SUBSTRUCTURE_POWER_ROOM_CELL, this.getSubstructurePowerRoomSiteForSector, 'calibratorX', 'calibratorY', 'calibratorZ')
    }
    if (this.dimension !== 'main') return null
    this._ensureTechRegionsAround(wx, wz)
    return this._findClosestSiteInList(this.powerRoomSites, wx, wz, 'calibratorX', 'calibratorY', 'calibratorZ')
  }

  getClosestSecurityRoom(wx, wz) {
    if (this.dimension !== 'substructure') return null
    return this._findClosestSubstructureSite(wx, wz, SUBSTRUCTURE_SECURITY_CELL, this.getSubstructureSecurityRoomSiteForSector, 'panelX', 'panelY', 'panelZ')
  }

  getClosestOverrideRoom(wx, wz) {
    if (this.dimension !== 'lockdown') return null
    this._ensureTechRegionsAround(wx, wz)
    return this._findClosestSiteInList(this.overrideRoomSites, wx, wz, 'consoleX', 'consoleY', 'consoleZ')
  }

  getClosestUncollectedFloppyConsole(wx, wy, wz, maxDist = 30) {
    if (this.dimension !== 'main') return null
    this._ensureTechRegionsAround(wx, wz)
    const maxDistSq = maxDist * maxDist
    const floppyConsoleId = BLOCKS.FLOPPY_CONSOLE
    let best = null
    let bestDistSq = maxDistSq
    for (let i = 0; i < this.serverRoomSites.length; i++) {
      const sr = this.serverRoomSites[i]
      const tx = sr.consoleX + 0.5
      const ty = sr.consoleY + 1.0
      const tz = sr.consoleZ + 0.5
      const dx = tx - wx
      const dy = ty - wy
      const dz = tz - wz
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 > maxDistSq || d2 >= bestDistSq) continue

      // Check chunk state once loaded: hide waypoint if floppy disk was already extracted (meta & 4)
      const chunk = this.getChunk(sr.consoleX >> 4, sr.consoleZ >> 4)
      if (chunk) {
        const localIdx = (sr.consoleX & 15) + ((sr.consoleZ & 15) << 4) + (sr.consoleY << 8)
        if (chunk.data[localIdx] !== floppyConsoleId || (chunk.meta[localIdx] & 4) !== 0) {
          continue
        }
      }

      bestDistSq = d2
      best = sr
    }
    if (!best) return null
    return {
      site: best,
      consoleX: best.consoleX,
      consoleY: best.consoleY,
      consoleZ: best.consoleZ,
      dist: Math.sqrt(bestDistSq),
    }
  }

  setLightField(key, entry) {
    if (this.lightFields.has(key)) {
      this.deleteLightField(key)
    } else if (this.lightFields.size > 4800) {
      let n = 0
      for (const k of this.lightFields.keys()) {
        this.deleteLightField(k)
        if (++n >= 64) break
      }
    }
    this.lightFields.set(key, entry)
    const bKey = chunkKeyInt(entry.bx >> 4, entry.bz >> 4)
    let bucket = this._lightFieldBuckets.get(bKey)
    if (!bucket) {
      bucket = new Set()
      this._lightFieldBuckets.set(bKey, bucket)
    }
    bucket.add(key)
  }

  deleteLightField(key) {
    const entry = this.lightFields.get(key)
    if (!entry) return false
    this.lightFields.delete(key)
    const bKey = chunkKeyInt(entry.bx >> 4, entry.bz >> 4)
    const bucket = this._lightFieldBuckets.get(bKey)
    if (bucket) {
      bucket.delete(key)
      if (bucket.size === 0) this._lightFieldBuckets.delete(bKey)
    }
    return true
  }

  invalidateLightFieldsNear(minWx, maxWx, minWz, maxWz, minWy = -Infinity, maxWy = Infinity, onDeleted = null) {
    if (this.lightFields.size === 0) return
    const pad = 16
    const minBx = minWx - pad
    const maxBx = maxWx + pad
    const minBz = minWz - pad
    const maxBz = maxWz + pad
    const minBcx = minBx >> 4
    const maxBcx = maxBx >> 4
    const minBcz = minBz >> 4
    const maxBcz = maxBz >> 4
    // Expand reached-AABB test by 1 voxel so fields stopped at the edited/loaded border also refresh
    const reachMinX = minWx - 1
    const reachMaxX = maxWx + 1
    const reachMinZ = minWz - 1
    const reachMaxZ = maxWz + 1
    const checkY = Number.isFinite(minWy) && Number.isFinite(maxWy)
    const reachMinY = minWy - 1
    const reachMaxY = maxWy + 1

    for (let bcz = minBcz; bcz <= maxBcz; bcz++) {
      for (let bcx = minBcx; bcx <= maxBcx; bcx++) {
        const bKey = chunkKeyInt(bcx, bcz)
        const bucket = this._lightFieldBuckets.get(bKey)
        if (!bucket || bucket.size === 0) continue
        for (const key of bucket) {
          const entry = this.lightFields.get(key)
          if (!entry) {
            bucket.delete(key)
            continue
          }
          let overlaps =
            typeof entry.minX === 'number'
              ? (entry.minX <= reachMaxX && entry.maxX >= reachMinX && entry.minZ <= reachMaxZ && entry.maxZ >= reachMinZ)
              : (entry.bx >= minBx && entry.bx <= maxBx && entry.bz >= minBz && entry.bz <= maxBz)
          if (overlaps && checkY && typeof entry.minY === 'number' && typeof entry.maxY === 'number') {
            overlaps = entry.minY <= reachMaxY && entry.maxY >= reachMinY
          }
          if (overlaps) {
            this.lightFields.delete(key)
            bucket.delete(key)
            if (onDeleted) onDeleted(entry)
          }
        }
        if (bucket.size === 0) {
          this._lightFieldBuckets.delete(bKey)
        }
      }
    }
  }

  _invalidateLightingForBlockChange(chunk, ix, iy, iz, prevHasLight, nextHasLight, checkSky = true) {
    const cx = chunk.cx
    const cz = chunk.cz
    const lx = ix & 15
    const lz = iz & 15

    // Inspect skylight state BEFORE markDirty rotates chunk.lightCache into _prevLightCache
    let skyMayChange = false
    if (checkSky) {
      const lc = chunk.lightCache || chunk._prevLightCache
      if (!lc) {
        skyMayChange = true
      } else {
        let colOpenAbove = true
        const topY = Math.min(CHUNK_HEIGHT - 1, chunk.maxDataY)
        const colBase = lx + (lz << 4)
        const cData = chunk.data
        const cMeta = chunk.meta
        for (let y = iy + 1; y <= topY; y++) {
          const idxAbove = colBase + (y << 8)
          if (!Registry.allowsLightPassthrough(cData[idxAbove], cMeta[idxAbove])) {
            colOpenAbove = false
            break
          }
        }
        if (!lc.hasSkyLight) {
          skyMayChange = colOpenAbove
        } else if (colOpenAbove) {
          skyMayChange = true
        } else {
          const sky = lc.skyLightLocal
          const skyMaxY = typeof lc.skyMaxY === 'number' ? lc.skyMaxY : -1
          if (sky && iy <= skyMaxY) {
            const LW = CHUNK_WIDTH + 2
            const LAYER = LW * (CHUNK_DEPTH + 2)
            const sIdx = (lx + 1) + (lz + 1) * LW + iy * LAYER
            const len = sky.length
            skyMayChange =
              (sIdx < len && sky[sIdx] > 0) ||
              (sIdx + 1 < len && sky[sIdx + 1] > 0) ||
              (sIdx - 1 >= 0 && sky[sIdx - 1] > 0) ||
              (sIdx + LW < len && sky[sIdx + LW] > 0) ||
              (sIdx - LW >= 0 && sky[sIdx - LW] > 0) ||
              (iy + 1 <= skyMaxY && sIdx + LAYER < len && sky[sIdx + LAYER] > 0) ||
              (iy > 0 && sIdx - LAYER >= 0 && sky[sIdx - LAYER] > 0)
          }
        }
      }
    }

    let removedOwnLightField = false
    this.invalidateLightFieldsNear(ix, ix, iz, iz, iy, iy, (entry) => {
      if (prevHasLight && entry.bx === ix && entry.by === iy && entry.bz === iz) {
        removedOwnLightField = true
      }
      // Include both the old cached field bounds and the light's potential unblocked reach so breaking an occluding wall updates newly lit neighbors
      const minReachX = typeof entry.minX === 'number' ? Math.min(entry.minX - 1, entry.bx - 17) : entry.bx - 17
      const maxReachX = typeof entry.maxX === 'number' ? Math.max(entry.maxX + 1, entry.bx + 17) : entry.bx + 17
      const minReachZ = typeof entry.minZ === 'number' ? Math.min(entry.minZ - 1, entry.bz - 17) : entry.bz - 17
      const maxReachZ = typeof entry.maxZ === 'number' ? Math.max(entry.maxZ + 1, entry.bz + 17) : entry.bz + 17
      const fMinCx = Math.floor(minReachX / CHUNK_WIDTH)
      const fMaxCx = Math.floor(maxReachX / CHUNK_WIDTH)
      const fMinCz = Math.floor(minReachZ / CHUNK_DEPTH)
      const fMaxCz = Math.floor(maxReachZ / CHUNK_DEPTH)
      for (let ncz = fMinCz; ncz <= fMaxCz; ncz++) {
        for (let ncx = fMinCx; ncx <= fMaxCx; ncx++) {
          this.markDirty(ncx, ncz)
        }
      }
    })

    // When chunk meshing runs in workers, main-thread lightFields is empty (or incomplete);
    // dirty any chunks within reach of nearby lights whose 3D flood path could be altered by this edit.
    if (this._workerPool?.canMeshAsync?.() || this.lightFields.size === 0) {
      const nearbyLights = this.getLightsNear(ix, iz, 17, _lightingBlockChangeLightsScratch)
      for (let i = 0; i < nearbyLights.length; i++) {
        const l = nearbyLights[i]
        if (
          Math.abs(l.bx - ix) > 17 ||
          Math.abs(l.bz - iz) > 17 ||
          Math.abs(l.by - iy) > 28
        ) {
          continue
        }
        const lMinCx = Math.floor((l.bx - 17) / CHUNK_WIDTH)
        const lMaxCx = Math.floor((l.bx + 17) / CHUNK_WIDTH)
        const lMinCz = Math.floor((l.bz - 17) / CHUNK_DEPTH)
        const lMaxCz = Math.floor((l.bz + 17) / CHUNK_DEPTH)
        for (let ncz = lMinCz; ncz <= lMaxCz; ncz++) {
          for (let ncx = lMinCx; ncx <= lMaxCx; ncx++) {
            this.markDirty(ncx, ncz)
          }
        }
      }
    }

    // Always mark the edited chunk dirty (letting markDirty preserve _prevLightCache for typed-array reuse)
    this.markDirty(cx, cz)

    // Newly placed lights (or removed lights without a cached field) need their radius invalidated
    if (nextHasLight || (prevHasLight && !removedOwnLightField) || skyMayChange) {
      const rad = (nextHasLight || prevHasLight) ? 17 : 15
      const minCx = Math.floor((ix - rad) / CHUNK_WIDTH)
      const maxCx = Math.floor((ix + rad) / CHUNK_WIDTH)
      const minCz = Math.floor((iz - rad) / CHUNK_DEPTH)
      const maxCz = Math.floor((iz + rad) / CHUNK_DEPTH)
      for (let ncz = minCz; ncz <= maxCz; ncz++) {
        for (let ncx = minCx; ncx <= maxCx; ncx++) {
          this.markDirty(ncx, ncz)
        }
      }
      return
    }

    // Touching edge/corner neighbors only need face culling, AO, and border lightBlock refreshed (no light BFS wipe)
    const refreshBorder = (ncx, ncz) => {
      const nChunk = this.getChunk(ncx, ncz)
      if (!nChunk) return
      const nLc = nChunk.lightCache
      if (nLc && iy < (nLc.skyMaxY ?? -1)) {
        this.markMeshDirty(ncx, ncz)
      } else {
        this.markDirty(ncx, ncz)
      }
    }
    const onMinX = lx === 0
    const onMaxX = lx === CHUNK_WIDTH - 1
    const onMinZ = lz === 0
    const onMaxZ = lz === CHUNK_DEPTH - 1
    if (onMinX) refreshBorder(cx - 1, cz)
    else if (onMaxX) refreshBorder(cx + 1, cz)
    if (onMinZ) refreshBorder(cx, cz - 1)
    else if (onMaxZ) refreshBorder(cx, cz + 1)
    if (onMinX && onMinZ) refreshBorder(cx - 1, cz - 1)
    else if (onMinX && onMaxZ) refreshBorder(cx - 1, cz + 1)
    else if (onMaxX && onMinZ) refreshBorder(cx + 1, cz - 1)
    else if (onMaxX && onMaxZ) refreshBorder(cx + 1, cz + 1)
  }

  hash2D(x, z, salt = 0) {
    let h = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(this.seed + salt, 1442695041)
    h = (h ^ (h >>> 13)) >>> 0
    h = Math.imul(h, 1274126177) >>> 0
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }

  valueNoise2D(x, z, salt = 0) {
    const ix = Math.floor(x)
    const iz = Math.floor(z)
    const fx = x - ix
    const fz = z - iz
    const sx = fx * fx * (3 - 2 * fx)
    const sz = fz * fz * (3 - 2 * fz)
    const v00 = this.hash2D(ix, iz, salt)
    const v10 = this.hash2D(ix + 1, iz, salt)
    const v01 = this.hash2D(ix, iz + 1, salt)
    const v11 = this.hash2D(ix + 1, iz + 1, salt)
    const a = v00 + (v10 - v00) * sx
    const b = v01 + (v11 - v01) * sx
    return a + (b - a) * sz
  }

  fbm2D(x, z, octaves = 3, freq = 0.03, salt = 0) {
    let total = 0
    let amp = 1.0
    let norm = 0
    let f = freq
    for (let o = 0; o < octaves; o++) {
      total += (this.valueNoise2D(x * f, z * f, salt + o * 101) * 2 - 1) * amp
      norm += amp
      amp *= 0.5
      f *= 2.03
    }
    return norm > 0 ? total / norm : 0
  }

  hash3D(x, y, z, salt = 0) {
    let h =
      Math.imul(x, 374761393) +
      Math.imul(y, 668265263) +
      Math.imul(z, 2147483647) +
      Math.imul(this.seed + salt, 1442695041)
    h = (h ^ (h >>> 13)) >>> 0
    h = Math.imul(h, 1274126177) >>> 0
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }

  valueNoise3D(x, y, z, salt = 0) {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const iz = Math.floor(z)
    const fx = x - ix
    const fy = y - iy
    const fz = z - iz
    const sx = fx * fx * (3 - 2 * fx)
    const sy = fy * fy * (3 - 2 * fy)
    const sz = fz * fz * (3 - 2 * fz)
    const v000 = this.hash3D(ix, iy, iz, salt)
    const v100 = this.hash3D(ix + 1, iy, iz, salt)
    const v010 = this.hash3D(ix, iy + 1, iz, salt)
    const v110 = this.hash3D(ix + 1, iy + 1, iz, salt)
    const v001 = this.hash3D(ix, iy, iz + 1, salt)
    const v101 = this.hash3D(ix + 1, iy, iz + 1, salt)
    const v011 = this.hash3D(ix, iy + 1, iz + 1, salt)
    const v111 = this.hash3D(ix + 1, iy + 1, iz + 1, salt)
    const ax0 = v000 + (v100 - v000) * sx
    const bx0 = v010 + (v110 - v010) * sx
    const ax1 = v001 + (v101 - v001) * sx
    const bx1 = v011 + (v111 - v011) * sx
    const y0 = ax0 + (bx0 - ax0) * sy
    const y1 = ax1 + (bx1 - ax1) * sy
    return y0 + (y1 - y0) * sz
  }

  fbm3D(x, y, z, octaves = 2, freq = 0.05, salt = 0) {
    let total = 0
    let amp = 1.0
    let norm = 0
    let f = freq
    for (let o = 0; o < octaves; o++) {
      total += (this.valueNoise3D(x * f, y * f, z * f, salt + o * 131) * 2 - 1) * amp
      norm += amp
      amp *= 0.5
      f *= 2.02
    }
    return norm > 0 ? total / norm : 0
  }

  getSubstructureBiome(wx, wz) {
    if (Number.isFinite(wx) && Number.isFinite(wz)) {
      const ix = Math.floor(wx)
      const iz = Math.floor(wz)
      if (this.getSubstructureSecurityRoomSiteAt(ix, iz)) return 'security'
      if (this.getSubstructurePowerRoomSiteAt(ix, iz)) return 'power_room'
      if (this.getSubstructureArmorySiteAt(ix, iz)) return 'armory'
      if (this.getSubstructureArcadeSiteAt(ix, iz)) return 'arcade'
      if (this.getSubstructureOfficeSiteAt(ix, iz)) return 'office'
    }
    return 'hotel'
  }

  getRunSegmentBiome(wz) {
    const cfg = Registry.getStructure('run_gauntlet')?.proceduralConfig
    const startZ = Number.isFinite(cfg?.startZ) ? cfg.startZ : 2
    const endZ = Number.isFinite(cfg?.endZ) ? cfg.endZ : -209
    const segLen = Math.max(1, Number(cfg?.segmentLength) || 14)
    const seq = Array.isArray(cfg?.segmentSequence) && cfg.segmentSequence.length > 0
      ? cfg.segmentSequence
      : [
          'default', 'red', 'pool', 'library', 'party', 'power', 'forest', 'suburb',
          'hotel', 'arcade', 'office', 'server_room', 'control_panel', 'power_room', 'castle',
        ]
    if (wz >= startZ) return 'default'
    if (wz <= endZ) return 'security'
    const segIdx = Math.floor((startZ - wz) / segLen)
    return seq[Math.max(0, Math.min(seq.length - 1, segIdx))]
  }

  _computeModMainBiome(wx, wz) {
    const modBiomes = Registry.getAllBiomes().filter(
      (b) => b && b.enabled !== false && (!b.dimension || Registry.isPrimaryDimension(b.dimension))
    )
    if (modBiomes.length === 0) return '__mod_flat__'
    if (modBiomes.length === 1) return modBiomes[0].id
    const sorted = [...modBiomes].sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0) || a.id.localeCompare(b.id))
    const scale = Math.max(0.001, Math.min(0.03, Number(sorted[0]?.regionScale) || 0.0032))
    const hasClimate = sorted.some((b) => b.climate && typeof b.climate === 'object')
    if (!hasClimate) {
      const val = (this.fbm2D(wx, wz, 2, scale, 4301) + 1) * 0.5
      const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(val * sorted.length)))
      return sorted[idx]?.id || '__mod_flat__'
    }

    let temp = (this.fbm2D(wx, wz, 2, scale, 4301) + 1) * 0.5
    let humid = (this.fbm2D(wx, wz, 2, scale, 4391) + 1) * 0.5
    let cont = (this.fbm2D(wx, wz, 2, scale * 0.78, 4457) + 1) * 0.5
    const spawnDist = Math.hypot(wx - 8, wz - 8)
    if (spawnDist < 42) {
      const blend = 1 - spawnDist / 42
      temp = temp + (0.54 - temp) * blend * 0.85
      humid = humid + (0.48 - humid) * blend * 0.85
      cont = cont + (0.72 - cont) * blend * 0.92
    }

    let bestBiome = sorted[0]
    let bestScore = Infinity
    for (let i = 0; i < sorted.length; i++) {
      const b = sorted[i]
      const c = b.climate || {}
      const tMin = Number.isFinite(Number(c.tempMin)) ? Number(c.tempMin) : 0
      const tMax = Number.isFinite(Number(c.tempMax)) ? Number(c.tempMax) : 1
      const hMin = Number.isFinite(Number(c.humidMin)) ? Number(c.humidMin) : 0
      const hMax = Number.isFinite(Number(c.humidMax)) ? Number(c.humidMax) : 1
      const cMin = Number.isFinite(Number(c.continentMin)) ? Number(c.continentMin) : 0
      const cMax = Number.isFinite(Number(c.continentMax)) ? Number(c.continentMax) : 1
      const tMid = (tMin + tMax) * 0.5
      const hMid = (hMin + hMax) * 0.5
      const cMid = (cMin + cMax) * 0.5
      const tOut = temp < tMin ? (tMin - temp) : temp > tMax ? (temp - tMax) : 0
      const hOut = humid < hMin ? (hMin - humid) : humid > hMax ? (humid - hMax) : 0
      const cOut = cont < cMin ? (cMin - cont) : cont > cMax ? (cont - cMax) : 0
      const weight = Math.max(0.1, Number(b.weight) || 1)
      const score = (tOut * tOut + hOut * hOut + cOut * cOut * 2.2) * 14 + (Math.hypot(temp - tMid, humid - hMid, (cont - cMid) * 1.15) / weight)
      if (score < bestScore) {
        bestScore = score
        bestBiome = b
      }
    }
    return bestBiome?.id || '__mod_flat__'
  }

  getBiome(wx, wz, options = null) {
    const fallbackBiome = this.isModded ? '__mod_flat__' : (this.dimensionDef?.defaultBiome || 'default')
    if (!Number.isFinite(wx) || !Number.isFinite(wz)) {
      return fallbackBiome
    }
    if (this.isModded && Registry.isPrimaryDimension(this.dimension)) {
      return this._computeModMainBiome(wx, wz)
    }
    if (Registry.isDreamRealm(this.dimension) || this.dimension === 'run' || this.dimension === 'prologue' || this.dimension === 'vance_pocket') return fallbackBiome
    if (this.dimension === 'substructure') return this.getSubstructureBiome(wx, wz)

    const skipArmory = Boolean(options && options.skipArmory)
    const ver = this._biomeSiteVer
    if (
      wx === this._lastBiomeWx &&
      wz === this._lastBiomeWz &&
      skipArmory === this._lastBiomeSkip &&
      ver === this._lastBiomeVer
    ) {
      return this._lastBiomeVal
    }

    const isIntCoord = wx === (wx | 0) && wz === (wz | 0)
    let cacheSlot = -1
    if (isIntCoord) {
      cacheSlot = ((wx * 73856093) ^ (wz * 19349663) ^ (skipArmory ? 0x9e3779b9 : 0)) & 2047
      if (
        this._biomeColVer[cacheSlot] === ver &&
        this._biomeColX[cacheSlot] === wx &&
        this._biomeColZ[cacheSlot] === wz &&
        this._biomeColSkip[cacheSlot] === (skipArmory ? 1 : 0)
      ) {
        const cached = this._biomeColVal[cacheSlot]
        this._lastBiomeWx = wx
        this._lastBiomeWz = wz
        this._lastBiomeSkip = skipArmory
        this._lastBiomeVer = ver
        this._lastBiomeVal = cached
        return cached
      }
    }

    const res = this.dimension === 'hell'
      ? this._computeHellBiome(wx, wz)
      : this._computeMainBiome(wx, wz, skipArmory)
    const afterVer = this._biomeSiteVer
    this._lastBiomeWx = wx
    this._lastBiomeWz = wz
    this._lastBiomeSkip = skipArmory
    this._lastBiomeVer = afterVer
    this._lastBiomeVal = res
    if (isIntCoord && cacheSlot >= 0) {
      this._biomeColX[cacheSlot] = wx
      this._biomeColZ[cacheSlot] = wz
      this._biomeColSkip[cacheSlot] = skipArmory ? 1 : 0
      this._biomeColVer[cacheSlot] = afterVer
      this._biomeColVal[cacheSlot] = res
    }
    return res
  }

  getSpawnSafetyRadius() {
    const defDefault = Registry.getBiomeDef('default')
    const raw = Number(defDefault?.spawnSafetyRadius)
    return Number.isFinite(raw) ? Math.max(24, raw) : 180
  }

  _computeMainBiome(wx, wz, skipArmory) {
    if (this.isSpawnRoomColumn(wx, wz)) return 'default'
    const techSite = this.getTechSiteAt(wx, wz)
    if (techSite) return techSite.biome
    const armorySite = skipArmory ? null : this.getArmorySiteAt(wx, wz)
    if (armorySite) return 'armory'

    // Spawn safety radius: always 'default' within configured radius of spawn (8, 8)
    const dx = wx - 8
    const dz = wz - 8
    const distSq = dx * dx + dz * dz
    const defDefault = Registry.getBiomeDef('default')
    const safeR = this.getSpawnSafetyRadius()
    if (distSq < safeR * safeR) return 'default'

    const s1 = this._s1
    const s2 = this._s2

    const fDef = Registry.getBiomeDef('forest')
    const pDef = Registry.getBiomeDef('pool')
    const lDef = Registry.getBiomeDef('library')
    const partyDef = Registry.getBiomeDef('party')
    const powerDef = Registry.getBiomeDef('power')
    const subDef = Registry.getBiomeDef('suburb')
    const rDef = Registry.getBiomeDef('red')

    const isEligible = (def, fallbackMin = safeR) => {
      if (def && def.enabled === false) return false
      const md = Number(def?.minDistFromSpawn)
      const minD = Number.isFinite(md) ? Math.max(safeR, md) : Math.max(safeR, fallbackMin)
      return distSq >= minD * minD
    }

    // Extra-large low-frequency Pine Forest biome macro regions
    const fScale = Number(fDef?.regionScale) || 0.0025
    const fThresh = Number.isFinite(Number(fDef?.spawnThreshold)) ? Number(fDef.spawnThreshold) : 0.14
    const forestV =
      Math.sin((wx * 0.78 - wz * 0.62 - s1 * 1.4) * fScale) *
        Math.cos((wx * 0.61 + wz * 0.79 + s2 * 1.8) * fScale) +
      0.34 * Math.sin((wx * 1.08 - wz * 0.85 + s2 * 0.9) * fScale * 1.65)

    // Large low-frequency Poolrooms biome macro regions
    const pScale = Number(pDef?.regionScale) || 0.0045
    const pThresh = Number.isFinite(Number(pDef?.spawnThreshold)) ? Number(pDef.spawnThreshold) : 0.26
    const poolV =
      Math.sin((wx * 0.86 + wz * 0.34 + s2 * 1.9) * pScale) *
        Math.cos((wz * 0.91 - wx * 0.29 - s1 * 1.5) * pScale) +
      0.38 * Math.sin((wx + wz * 1.12 + s1) * pScale * 1.75)

    // Large low-frequency Creepy Library biome macro regions
    const lScale = Number(lDef?.regionScale) || 0.0052
    const lThresh = Number.isFinite(Number(lDef?.spawnThreshold)) ? Number(lDef.spawnThreshold) : 0.24
    const libV =
      Math.sin((wx * 0.42 - wz * 0.89 + s1 * 2.1) * lScale) *
        Math.cos((wx * 0.88 + wz * 0.44 - s2 * 1.4) * lScale) +
      0.32 * Math.cos((wx * 1.15 - wz * 0.92 + s2) * lScale * 1.7)

    // Large low-frequency Party ("Level Fun :)") biome macro regions
    const partyScale = Number(partyDef?.regionScale) || 0.0046
    const partyThresh = Number.isFinite(Number(partyDef?.spawnThreshold)) ? Number(partyDef.spawnThreshold) : 0.20
    const partyV =
      Math.sin((wx * 0.68 + wz * 0.73 - s1 * 1.7) * partyScale) *
        Math.cos((wx * 0.73 - wz * 0.68 + s2 * 1.6) * partyScale) +
      0.35 * Math.sin((wx * 1.09 + wz * 0.88 - s2 * 1.1) * partyScale * 1.68)

    // Large low-frequency Power Station biome macro regions
    const powerScale = Number(powerDef?.regionScale) || 0.0044
    const powerThresh = Number.isFinite(Number(powerDef?.spawnThreshold)) ? Number(powerDef.spawnThreshold) : 0.20
    const powerV =
      Math.sin((wx * 0.54 - wz * 0.84 + s2 * 1.5) * powerScale) *
        Math.cos((wx * 0.84 + wz * 0.54 - s1 * 1.8) * powerScale) +
      0.36 * Math.sin((wx * 1.07 - wz * 0.91 + s1 * 1.2) * powerScale * 1.72)

    // Infinite Suburbia ("suburb") biome regions strictly paired with / bordered by Forest
    const subScale = Number(subDef?.regionScale) || 0.0040
    const subThresh = Number.isFinite(Number(subDef?.spawnThreshold)) ? Number(subDef.spawnThreshold) : 0.22
    const suburbV =
      Math.sin((wx * 0.63 + wz * 0.77 + s1 * 1.6) * subScale) *
        Math.cos((wx * 0.77 - wz * 0.63 - s2 * 1.4) * subScale) +
      0.35 * Math.sin((wx * 1.04 - wz * 0.96 - s1 * 0.8) * subScale * 1.7)

    // Moderately common large Sector ! ("red") macro regions
    const rScale = Number(rDef?.regionScale) || 0.0046
    const rThresh = Number.isFinite(Number(rDef?.spawnThreshold)) ? Number(rDef.spawnThreshold) : 0.20
    const redV =
      Math.sin((wx * 0.76 + wz * 0.65 + s1 * 1.3) * rScale) *
        Math.cos((wx * 0.65 - wz * 0.76 + s2 * 1.7) * rScale) +
      0.34 * Math.sin((wx * 1.11 - wz * 0.87 - s1 * 0.9) * rScale * 1.66)

    const forestMargin = isEligible(fDef, 88) ? (forestV - fThresh) * 1.32 : -99
    const poolMargin = isEligible(pDef, 88) ? (poolV - pThresh) : -99
    const libMargin = isEligible(lDef, 88) ? (libV - lThresh) : -99
    const partyMargin = isEligible(partyDef, 88) ? (partyV - partyThresh) : -99
    const powerMargin = isEligible(powerDef, 88) ? (powerV - powerThresh) : -99
    const redMargin = isEligible(rDef, 88) ? (redV - rThresh) : -99

    const maxOtherMargin = Math.max(0, poolMargin, libMargin, partyMargin, powerMargin, redMargin)
    const forestWinMargin = forestMargin - maxOtherMargin

    const forceIndoor = this.isNearTechSite(wx, wz, TECH_INDOOR_BUFFER) || (!skipArmory && this.isNearArmorySite(wx, wz, 28))

    // High-priority custom biomes (priority > 10) can claim macro regions ahead of vanilla biomes
    const customBiomes = Registry.getCustomMainBiomesSorted()
    const sampleCustomBiome = (cb) => {
      const minDist = Math.max(safeR, Number(cb.minDistFromSpawn ?? 104))
      if (distSq < minDist * minDist) return false
      const freq = Math.max(0.001, Math.min(0.03, Number(cb.regionScale) || 0.0048))
      const threshold = Math.max(-0.5, Math.min(0.95, Number(cb.spawnThreshold) || 0.56))
      const octaves = Math.max(1, Math.min(4, Math.floor(Number(cb.noiseOctaves) || 2)))
      let h1 = cb._h1
      if (h1 === undefined) {
        let idHash = 0
        for (let k = 0; k < cb.id.length; k++) idHash = (idHash * 31 + cb.id.charCodeAt(k)) | 0
        h1 = ((Math.abs(idHash) % 97) + 1) * 1.37
        cb._h1 = h1
      }
      let field =
        Math.sin((wx * 0.72 + wz * 0.69 + s1 * h1) * freq) *
        Math.cos((wx * 0.69 - wz * 0.72 - s2 * h1) * freq)
      if (octaves >= 2) {
        field += 0.32 * Math.sin((wx * 1.05 - wz * 0.95 + h1) * freq * 1.6)
      }
      if (octaves >= 3) {
        field += 0.16 * Math.cos((wx * 1.41 + wz * 1.27 - s1 * 0.5) * freq * 2.4)
      }
      if (octaves >= 4) {
        field += 0.08 * Math.sin((wx * 0.4 - wz * 1.7 + s2 * 0.4) * freq * 3.5)
      }
      return field > threshold
    }

    if (customBiomes.length > 0 && !forceIndoor) {
      for (let ci = 0; ci < customBiomes.length; ci++) {
        const cb = customBiomes[ci]
        if ((Number(cb.priority) || 0) > 10 && sampleCustomBiome(cb)) return cb.id
      }
    }

    if (forestWinMargin > 0 && !forceIndoor) {
      if (isEligible(subDef, 112) && forestWinMargin > 0.14 && suburbV > subThresh) {
        return 'suburb'
      }
      return 'forest'
    }
    if (redMargin > 0 && redMargin >= powerMargin && redMargin >= partyMargin && redMargin >= poolMargin && redMargin >= libMargin) return 'red'
    if (powerMargin > 0 && powerMargin >= partyMargin && powerMargin >= poolMargin && powerMargin >= libMargin) return 'power'
    if (partyMargin > 0 && partyMargin >= poolMargin && partyMargin >= libMargin) return 'party'
    if (poolMargin > 0 && poolMargin >= libMargin) return 'pool'
    if (libMargin > 0) return 'library'
    if (forceIndoor && forestWinMargin > 0) {
      return (powerMargin > -0.25 && isEligible(powerDef, 88)) ? 'power' : 'default'
    }

    if (customBiomes.length > 0 && !forceIndoor) {
      for (let ci = 0; ci < customBiomes.length; ci++) {
        const cb = customBiomes[ci]
        if ((Number(cb.priority) || 0) <= 10 && sampleCustomBiome(cb)) return cb.id
      }
    }

    if (defDefault && defDefault.enabled === false) {
      return customBiomes[0]?.id || 'default'
    }
    return 'default'
  }

  _computeHellBiome(wx, wz) {
    let pool = this._hellBiomePool
    if (!pool) {
      const baseMain = ['default', 'red', 'pool', 'library', 'party', 'power', 'forest', 'suburb']
      const picked = []
      for (let i = 0; i < baseMain.length; i++) {
        const bId = baseMain[i]
        const def = Registry.getBiomeDef(bId)
        if (def && def.enabled === false) continue
        picked.push(bId)
      }
      const customMain = Registry.getCustomMainBiomesSorted()
      for (let i = 0; i < customMain.length; i++) {
        const cb = customMain[i]
        if (cb && cb.id && !picked.includes(cb.id)) picked.push(cb.id)
      }
      pool = picked.length > 0 ? picked : ['default', 'red']
      this._hellBiomePool = pool
    }

    const s1 = this._s1 || 0
    const s2 = this._s2 || 0
    // Domain-warped jagged patchwork cells + smaller intrusive fractures so biomes collide chaotically
    const wxW = wx + Math.round(5.5 * Math.sin((wz + s1) * 0.085) + 3.0 * Math.cos((wx - s2) * 0.13))
    const wzW = wz + Math.round(5.5 * Math.cos((wx - s2) * 0.085) + 3.0 * Math.sin((wz + s1) * 0.13))
    const macroGx = Math.floor(wxW / 11)
    const macroGz = Math.floor(wzW / 11)

    const microGx = Math.floor((wx + Math.round(2.0 * Math.sin(wz * 0.21))) / 6)
    const microGz = Math.floor((wz + Math.round(2.0 * Math.cos(wx * 0.21))) / 6)
    const useMicro = this.hash2D(microGx, microGz, 6679) < 0.24

    const pickRoll = useMicro
      ? this.hash2D(microGx, microGz, 6673)
      : this.hash2D(macroGx, macroGz, 6661)
    const idx = Math.floor(pickRoll * pool.length) % pool.length
    return pool[idx] || 'default'
  }

  isSpawnRoomColumn(wx, wz) {
    if (this.isModded || (this.dimension !== 'main' && this.dimension !== 'lockdown')) return false
    const cfg = Registry.getStructure('spawn_room')?.proceduralConfig
    const minX = Number.isFinite(cfg?.minX) ? cfg.minX : -8
    const maxX = Number.isFinite(cfg?.maxX) ? cfg.maxX : 23
    const minZ = Number.isFinite(cfg?.minZ) ? cfg.minZ : -8
    const maxZ = Number.isFinite(cfg?.maxZ) ? cfg.maxZ : 23
    return wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ
  }

  _hasRedBasement() {
    return this.floorY >= 16 && (this.dimension === 'main' || this.dimension === 'lockdown')
  }

  _evalRedCell(wx, wz, biomeCache = null) {
    const RED_CELL = 16
    const rgx = Math.floor(wx / RED_CELL)
    const rgz = Math.floor(wz / RED_CELL)
    const rlx = ((wx % RED_CELL) + RED_CELL) % RED_CELL
    const rlz = ((wz % RED_CELL) + RED_CELL) % RED_CELL

    const bandX = Math.floor(rgx / 4)
    const bandZ = Math.floor(rgz / 4)
    const runEW = this.hash2D(rgz, bandX, 901) < 0.76
    const runNS = this.hash2D(rgx, bandZ, 907) < 0.76

    const openE = runEW || this.hash2D(rgx, rgz, 921) < 0.58
    const openW = runEW || this.hash2D(rgx - 1, rgz, 921) < 0.58
    const openN = runNS || this.hash2D(rgx, rgz, 931) < 0.58
    const openS = runNS || this.hash2D(rgx, rgz - 1, 931) < 0.58

    const isSpotRed = (px, pz) => this.getBiomeCached(px, pz, biomeCache) === 'red'
    const isWholeCellRed = (cx, cz) => {
      const bx = cx * RED_CELL
      const bz = cz * RED_CELL
      return (
        isSpotRed(bx + 8, bz + 8) &&
        isSpotRed(bx + 1, bz + 1) &&
        isSpotRed(bx + 14, bz + 1) &&
        isSpotRed(bx + 1, bz + 14) &&
        isSpotRed(bx + 14, bz + 14)
      )
    }

    const hasBasement = this._hasRedBasement()
    const cellRoll = this.hash2D(rgx, rgz, 919)
    let roomType = 'corridor'
    if (cellRoll < 0.18) roomType = 'grand_hall'
    else if (cellRoll < 0.37) roomType = 'triage_bay'
    else if (cellRoll < 0.53) roomType = 'quarantine_vault'
    else if (cellRoll < 0.71) roomType = (hasBasement && isWholeCellRed(rgx, rgz)) ? 'basement_stairwell' : (hasBasement ? 'corridor' : 'dead_end_stairwell')
    else if (cellRoll < 0.85) roomType = 'collapsed_detour'

    const cMin = 5
    const cMax = 10
    const inCorridor =
      (rlx >= cMin && rlx <= cMax && rlz >= cMin && rlz <= cMax) ||
      (openE && rlx >= cMin && rlz >= cMin && rlz <= cMax) ||
      (openW && rlx <= cMax && rlz >= cMin && rlz <= cMax) ||
      (openN && rlz >= cMin && rlx >= cMin && rlx <= cMax) ||
      (openS && rlz <= cMax && rlx >= cMin && rlx <= cMax)

    // Determine stairwell side for fallback (hell) dead-end stairwells
    let stairSide = null
    if (roomType === 'dead_end_stairwell') {
      if (!openS) stairSide = 'S'
      else if (!openN) stairSide = 'N'
      else if (!openW) stairSide = 'W'
      else if (!openE) stairSide = 'E'
      else roomType = 'corridor'
    }

    // Determine collapsed detour axis & bypass side without overlapping open cross-corridors
    let collapseAxis = null
    let bypassSide = null
    if (roomType === 'collapsed_detour') {
      if (openE && openW && (!openS || !openN)) {
        collapseAxis = 'EW'
        bypassSide = !openS ? 'S' : 'N'
      } else if (openN && openS && (!openW || !openE)) {
        collapseAxis = 'NS'
        bypassSide = !openW ? 'W' : 'E'
      } else {
        roomType = 'corridor'
      }
    }

    let isOpen = inCorridor
    let isHallPillar = false
    let inVaultPerimeter = false
    let inVaultInterior = false
    let isVaultWall = false
    let isVaultGlass = false
    let isVaultDoor = false
    let isStairShaft = false
    let stairStepHeight = -1
    let isStairDoor = false
    let isBasementStairwell = false
    let stairSurfaceHalf = -1 // Top surface in half-blocks relative to baseFloorY (9) -> 0..20
    let isStairDivider = false
    let isStairRailing = false
    let isStairUpperWalk = false
    let isBypassTunnel = false
    let isCollapseZone = false
    let rubbleHeight = 0

    if (roomType === 'grand_hall') {
      if (rlx >= 2 && rlx <= 13 && rlz >= 2 && rlz <= 13) {
        isOpen = true
        const isCornerPillar =
          (rlx === 3 || rlx === 4 || rlx === 11 || rlx === 12) &&
          (rlz === 3 || rlz === 4 || rlz === 11 || rlz === 12)
        if (isCornerPillar) {
          isOpen = false
          isHallPillar = true
        }
      }
    } else if (roomType === 'triage_bay') {
      if (rlx >= 2 && rlx <= 13 && rlz >= 2 && rlz <= 13) {
        isOpen = true
        if ((rlx === 2 || rlx === 13) && (rlz === 2 || rlz === 13)) {
          isOpen = false
          isHallPillar = true
        }
      }
    } else if (roomType === 'quarantine_vault') {
      if (rlx >= 1 && rlx <= 14 && rlz >= 1 && rlz <= 14) {
        isOpen = true
      }
      const inVaultBox = rlx >= 5 && rlx <= 10 && rlz >= 5 && rlz <= 10
      inVaultInterior = rlx >= 6 && rlx <= 9 && rlz >= 6 && rlz <= 9
      const onVaultEdge = inVaultBox && !inVaultInterior
      if (onVaultEdge) {
        isOpen = false
        if (rlx === 7 && rlz === 5) {
          isVaultDoor = true
        } else if (
          ((rlx === 5 || rlx === 10) && (rlz === 5 || rlz === 10)) ||
          (rlx === 9 && rlz === 5)
        ) {
          isVaultWall = true
        } else {
          isVaultGlass = true
        }
      } else if (inVaultInterior) {
        isOpen = true
      } else if (isOpen) {
        inVaultPerimeter = true
      }
    } else if (roomType === 'basement_stairwell') {
      isBasementStairwell = true
      isStairShaft = true
      // Perimeter upper ring connects all open cardinal corridors (N/S/W/E)
      if (rlx >= 1 && rlx <= 14 && rlz >= 1 && rlz <= 14) {
        isOpen = true
      }
      // Exact stairwell shaft pit footprint (rlx=3..12, rlz=4..9) — leaves no open floor gaps under rlz=3 or rlz=10
      const inAtrium = rlx >= 3 && rlx <= 12 && rlz >= 4 && rlz <= 9
      const inWalkRing = isOpen && !inAtrium
      if (inWalkRing) {
        isStairUpperWalk = true
      }
      // Corner structural buttresses framing the upper atrium rim
      if ((rlx === 2 || rlx === 13) && (rlz === 3 || rlz === 10)) {
        isOpen = false
        isHallPillar = true
        isStairUpperWalk = false
      }
      // Safety railing separating upper walkway from stair drop (except stair entry at rlx=13, rlz=4..5)
      const onAtriumRim =
        !isHallPillar &&
        (
          (rlx === 2 && rlz >= 4 && rlz <= 9) ||
          (rlz === 3 && rlx >= 3 && rlx <= 12) ||
          (rlz === 10 && rlx >= 3 && rlx <= 12) ||
          (rlx === 13 && rlz >= 6 && rlz <= 9)
        )
      if (onAtriumRim) {
        isStairRailing = true
        isStairUpperWalk = false
      }
      // Center structural divider between upper flight (rlz 4..5) and lower flight (rlz 8..9)
      if (rlx >= 4 && rlx <= 12 && (rlz === 6 || rlz === 7)) {
        isStairDivider = true
      }
      // Flight 1 (descending West along rlz=4..5, rlx=12..4): drops from 19.5 down to 15.5
      if (rlx >= 4 && rlx <= 12 && (rlz === 4 || rlz === 5)) {
        stairSurfaceHalf = 19 - (12 - rlx) // rlx=12 -> 19 (top 19.5), rlx=4 -> 11 (top 15.5)
      } else if (rlx === 3 && rlz >= 4 && rlz <= 9) {
        // Mid landing at y = 14 solid (top 15.0 -> 10 half-blocks above baseFloorY=9)
        stairSurfaceHalf = 10
      } else if (rlx >= 4 && rlx <= 12 && (rlz === 8 || rlz === 9)) {
        // Flight 2 (descending East along rlz=8..9, rlx=4..12): drops from 14.5 down to 10.5
        stairSurfaceHalf = 9 - (rlx - 4) // rlx=4 -> 9 (top 14.5), rlx=12 -> 1 (top 10.5)
      } else if (rlx === 13 && (rlz === 8 || rlz === 9)) {
        // Bottom landing flush with basement floor (baseFloorY=9 -> top 10.0)
        stairSurfaceHalf = 0
      }
    } else if (roomType === 'dead_end_stairwell' && stairSide) {
      let u = rlx
      let v = rlz
      if (stairSide === 'N') {
        u = 15 - rlx
        v = 15 - rlz
      } else if (stairSide === 'W') {
        u = rlz
        v = rlx
      } else if (stairSide === 'E') {
        u = 15 - rlz
        v = 15 - rlx
      }
      if (u >= 3 && u <= 12 && v >= 1 && v <= 4) {
        isStairShaft = true
        if (v === 1 || v === 4) {
          isOpen = u === 4 && v === 4
        } else if (u >= 4 && u <= 11) {
          isOpen = true
          if (u >= 5 && u <= 10) {
            stairStepHeight = u - 5
          } else if (u === 11) {
            stairStepHeight = 6
          }
        } else if (u === 12) {
          isOpen = false
          if (v === 2) {
            isStairDoor = true
          }
        }
      }
    } else if (roomType === 'collapsed_detour' && collapseAxis && bypassSide) {
      let u = collapseAxis === 'EW' ? rlx : rlz
      let v = collapseAxis === 'EW' ? rlz : rlx
      const flipV = (collapseAxis === 'EW' && bypassSide === 'N') || (collapseAxis === 'NS' && bypassSide === 'E')
      if (flipV) v = 15 - v
      if ((v >= 2 && v <= 3 && u >= 2 && u <= 13) || ((u === 2 || u === 3 || u === 12 || u === 13) && v === 4)) {
        isOpen = true
        isBypassTunnel = true
      }
      if (inCorridor && u >= 7 && u <= 8 && v >= 5 && v <= 10) {
        isCollapseZone = true
        const rHash = this.hash2D(wx, wz, 967)
        rubbleHeight = u === 7 ? (rHash < 0.55 ? 2 : 1) : (rHash < 0.45 ? 3 : 2)
      }
    } else if (roomType === 'corridor' && cellRoll > 0.92) {
      if (rlx >= 7 && rlx <= 8 && rlz >= 7 && rlz <= 8) {
        isOpen = false
        isHallPillar = true
      }
    }

    // Sub-Level Basement Evaluation (y = 9..16)
    let baseRoomType = 'none'
    let baseOpen = false
    let baseDrain = false
    let baseCoolantWater = false
    let baseGrateCatwalk = false
    let basePillar = false
    let baseVaultEdge = false
    let baseVaultGlass = false
    let baseVaultDoor = false
    let baseVaultInterior = false
    let baseCellDoor = false
    let baseLadderColumn = false
    let baseOpenE = false
    let baseOpenW = false
    let baseOpenN = false
    let baseOpenS = false

    let hasSouthHoldingCell = false
    let hasNorthHoldingCell = false

    if (hasBasement) {
      const cellIsStair = (cx, cz) => {
        if (!isWholeCellRed(cx, cz)) return false
        const cr = this.hash2D(cx, cz, 919)
        return cr >= 0.53 && cr < 0.71
      }
      const bBandX = Math.floor(rgx / 3)
      const bBandZ = Math.floor(rgz / 3)
      const bRunEW = this.hash2D(rgz, bBandX, 1901) < 0.72
      const bRunNS = this.hash2D(rgx, bBandZ, 1907) < 0.72

      // Seal basement hallways cleanly at Red biome boundaries (verify shared doorway strip is fully Red)
      const rawE = bRunEW || cellIsStair(rgx, rgz) || this.hash2D(rgx, rgz, 1921) < 0.62
      const rawW = bRunEW || cellIsStair(rgx - 1, rgz) || this.hash2D(rgx - 1, rgz, 1921) < 0.62
      const rawN = bRunNS || this.hash2D(rgx, rgz, 1931) < 0.62
      const rawS = bRunNS || this.hash2D(rgx, rgz - 1, 1931) < 0.62

      const cellBx = rgx * RED_CELL
      const cellBz = rgz * RED_CELL
      const edgeRedE = isWholeCellRed(rgx + 1, rgz) && isSpotRed(cellBx + 15, cellBz + 6) && isSpotRed(cellBx + 15, cellBz + 9) && isSpotRed(cellBx + 16, cellBz + 6) && isSpotRed(cellBx + 16, cellBz + 9)
      const edgeRedW = isWholeCellRed(rgx - 1, rgz) && isSpotRed(cellBx, cellBz + 6) && isSpotRed(cellBx, cellBz + 9) && isSpotRed(cellBx - 1, cellBz + 6) && isSpotRed(cellBx - 1, cellBz + 9)
      const edgeRedN = isWholeCellRed(rgx, rgz + 1) && isSpotRed(cellBx + 6, cellBz + 15) && isSpotRed(cellBx + 9, cellBz + 15) && isSpotRed(cellBx + 6, cellBz + 16) && isSpotRed(cellBx + 9, cellBz + 16)
      const edgeRedS = isWholeCellRed(rgx, rgz - 1) && isSpotRed(cellBx + 6, cellBz) && isSpotRed(cellBx + 9, cellBz) && isSpotRed(cellBx + 6, cellBz - 1) && isSpotRed(cellBx + 9, cellBz - 1)

      baseOpenE = rawE && edgeRedE
      baseOpenW = rawW && edgeRedW
      baseOpenN = rawN && edgeRedN
      baseOpenS = rawS && edgeRedS

      const wholeRedHere = isWholeCellRed(rgx, rgz)
      const baseRoll = this.hash2D(rgx, rgz, 1919)
      if (isBasementStairwell) {
        baseRoomType = 'stair_landing'
      } else if (!wholeRedHere || baseRoll < 0.36) {
        baseRoomType = 'pipe_corridor'
      } else if (baseRoll < 0.58) {
        baseRoomType = 'coolant_hall'
      } else if (baseRoll < 0.78) {
        // Holding cells only build when an E/W central corridor exists and at least one N/S bay is closed
        baseRoomType = ((baseOpenE || baseOpenW) && (!baseOpenS || !baseOpenN)) ? 'holding_cells' : 'pipe_corridor'
      } else if (baseRoll < 0.91) {
        baseRoomType = 'sub_vault'
      } else {
        baseRoomType = 'ladder_shaft'
      }

      const bMin = 6
      const bMax = 9
      const inBaseCorridor =
        (rlx >= bMin && rlx <= bMax && rlz >= bMin && rlz <= bMax) ||
        (baseOpenE && rlx >= bMin && rlz >= bMin && rlz <= bMax) ||
        (baseOpenW && rlx <= bMax && rlz >= bMin && rlz <= bMax) ||
        (baseOpenN && rlz >= bMin && rlx >= bMin && rlx <= bMax) ||
        (baseOpenS && rlz <= bMax && rlx >= bMin && rlx <= bMax)

      baseOpen = inBaseCorridor

      if (baseRoomType === 'stair_landing') {
        // Keep space underneath Flight 2 (rlx=4..14, rlz=7..10) + east corridor exit open at basement floor
        if ((rlx >= 11 && rlx <= 14 && rlz >= 5 && rlz <= 10) || (rlx >= 5 && rlx <= 11 && rlz >= 8 && rlz <= 10)) {
          baseOpen = true
        }
        // Connect to any open basement cardinal edges from the landing
        if (baseOpenE && rlx >= 11 && rlz >= 6 && rlz <= 9) baseOpen = true
        if (baseOpenN && rlz >= 9 && rlx >= 6 && rlx <= 9) baseOpen = true
        if (baseOpenS && rlz <= 6 && rlx >= 6 && rlx <= 9) baseOpen = true
        if (baseOpenW && rlx <= 6 && rlz >= 6 && rlz <= 9) baseOpen = true
      } else if (baseRoomType === 'pipe_corridor') {
        if (baseOpen && ((rlx === 7 || rlx === 8) && (rlz === 7 || rlz === 8) || (rlx === 7 && (baseOpenN || baseOpenS) && rlz >= 2 && rlz <= 13) || (rlz === 7 && (baseOpenE || baseOpenW) && rlx >= 2 && rlx <= 13))) {
          baseDrain = true
        }
      } else if (baseRoomType === 'coolant_hall') {
        if (rlx >= 3 && rlx <= 12 && rlz >= 3 && rlz <= 12) {
          baseOpen = true
          if ((rlx === 4 || rlx === 11) && (rlz === 4 || rlz === 11)) {
            baseOpen = false
            basePillar = true
          } else if (rlx >= 5 && rlx <= 10 && rlz >= 5 && rlz <= 10) {
            const onBridge = (rlx >= 7 && rlx <= 8) || (rlz >= 7 && rlz <= 8)
            if (onBridge) {
              baseGrateCatwalk = true
            } else {
              baseCoolantWater = true
            }
          }
        }
      } else if (baseRoomType === 'holding_cells') {
        // Central guard corridor rlz=6..9 + detention cells ONLY on closed N/S sides so entrances never trap players inside locked cells
        hasSouthHoldingCell = !baseOpenS
        hasNorthHoldingCell = !baseOpenN
        if (rlx >= 2 && rlx <= 13 && rlz >= 6 && rlz <= 9) {
          baseOpen = true
        }
        if (hasSouthHoldingCell && rlx >= 2 && rlx <= 13 && rlz >= 2 && rlz <= 5) {
          if (rlz === 5 && rlx >= 3 && rlx <= 12) {
            baseOpen = false
            if (rlx === 7) {
              baseCellDoor = true
            } else if (rlx === 5 || rlx === 6 || rlx === 9 || rlx === 10) {
              baseVaultGlass = true
            } else {
              basePillar = true
            }
          } else if (rlz >= 2 && rlz <= 4 && rlx >= 4 && rlx <= 11) {
            baseOpen = true
          }
        }
        if (hasNorthHoldingCell && rlx >= 2 && rlx <= 13 && rlz >= 10 && rlz <= 13) {
          if (rlz === 10 && rlx >= 3 && rlx <= 12) {
            baseOpen = false
            if (rlx === 7) {
              baseCellDoor = true
            } else if (rlx === 5 || rlx === 6 || rlx === 9 || rlx === 10) {
              baseVaultGlass = true
            } else {
              basePillar = true
            }
          } else if (rlz >= 11 && rlz <= 13 && rlx >= 4 && rlx <= 11) {
            baseOpen = true
          }
        }
      } else if (baseRoomType === 'sub_vault') {
        if (rlx >= 2 && rlx <= 13 && rlz >= 2 && rlz <= 13) {
          baseOpen = true
        }
        const inSubBox = rlx >= 5 && rlx <= 10 && rlz >= 5 && rlz <= 10
        baseVaultInterior = rlx >= 6 && rlx <= 9 && rlz >= 6 && rlz <= 9
        if (inSubBox && !baseVaultInterior) {
          baseOpen = false
          baseVaultEdge = true
          if (rlx === 7 && rlz === 5) {
            baseVaultDoor = true
          } else if ((rlx === 5 || rlx === 10) && (rlz === 5 || rlz === 10) || (rlx === 9 && rlz === 5)) {
            basePillar = true
          } else {
            baseVaultGlass = true
          }
        }
      } else if (baseRoomType === 'ladder_shaft') {
        if (rlx >= 4 && rlx <= 11 && rlz >= 4 && rlz <= 11) {
          baseOpen = true
        }
        // Only place ladder shaft cleanly in rooms whose upper floor is an open corridor/hall at (11,11)
        if (roomType === 'corridor' && rlx === 11 && rlz === 11) {
          baseLadderColumn = true
          isOpen = true
        }
      }
    }

    const ceilY = (isBypassTunnel ? 8 : 13) + this.floorOffset
    const isLight =
      isOpen &&
      !isBypassTunnel &&
      !inVaultInterior &&
      (
        (rlx === 7 && rlz === 7 && !isStairDivider) ||
        (isBasementStairwell && ((rlx === 3 && rlz === 7) || (rlx === 12 && rlz === 4) || (rlx === 14 && rlz === 8))) ||
        (inVaultPerimeter && ((rlx === 2 && rlz === 7) || (rlx === 13 && rlz === 7) || (rlx === 7 && rlz === 2) || (rlx === 7 && rlz === 13))) ||
        ((openE || openW) && (rlx === 1 || rlx === 14) && rlz === 7) ||
        ((openN || openS) && (rlz === 1 || rlz === 14) && rlx === 7)
      )

    return {
      biome: 'red',
      rgx,
      rgz,
      rlx,
      rlz,
      openE,
      openW,
      openN,
      openS,
      roomType,
      stairSide,
      collapseAxis,
      bypassSide,
      inCorridor,
      isOpen,
      isWall: !isOpen && !isVaultDoor && !isVaultGlass && !isStairDoor,
      isHallPillar,
      inVaultPerimeter,
      inVaultInterior,
      isVaultWall,
      isVaultGlass,
      isVaultDoor,
      isStairShaft,
      stairStepHeight,
      isStairDoor,
      isBasementStairwell,
      stairSurfaceHalf,
      isStairDivider,
      isStairRailing,
      isStairUpperWalk,
      isBypassTunnel,
      isCollapseZone,
      rubbleHeight,
      ceilY,
      hasLight: isLight,
      hasBasement,
      baseRoomType,
      baseOpen,
      baseDrain,
      baseCoolantWater,
      baseGrateCatwalk,
      basePillar,
      baseVaultEdge,
      baseVaultGlass,
      baseVaultDoor,
      baseVaultInterior,
      baseCellDoor,
      baseLadderColumn,
      baseOpenE,
      baseOpenW,
      baseOpenN,
      baseOpenS,
      hasSouthHoldingCell,
      hasNorthHoldingCell,
    }
  }

  getRedRoomInfo(wx, wz) {
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const cell = this._evalRedCell(ix, iz)
    return {
      roomType: cell.roomType,
      baseRoomType: cell.baseRoomType,
      rgx: cell.rgx,
      rgz: cell.rgz,
      inVaultInterior: cell.inVaultInterior,
      isStairShaft: cell.isStairShaft,
      isBasementStairwell: cell.isBasementStairwell,
      isBypassTunnel: cell.isBypassTunnel,
      hasLight: cell.hasLight,
    }
  }

  sampleRedColumn(wx, wz) {
    const cell = this._evalRedCell(wx, wz)
    return {
      biome: 'red',
      isWall: cell.isWall,
      isVoidHole: false,
      hasFloorSlab: cell.stairStepHeight >= 0 || cell.stairSurfaceHalf >= 0,
      hasWoodenDoor: cell.isVaultDoor || cell.isStairDoor,
      doorFacing: cell.isVaultDoor ? 0 : 1,
      doorOpen: false,
      hasGlassWindow: cell.isVaultGlass,
      hangingWallFromY: 0,
      ceilY: cell.ceilY,
      hasLight: cell.hasLight,
      isSpecialFeature: cell.isCollapseZone || cell.inVaultInterior || cell.isStairShaft || cell.isBasementStairwell || cell.roomType === 'triage_bay' || cell.baseLadderColumn,
    }
  }

  generateRedColumn(chunk, lx, lz, wx, wz, ids, biomeCache = null) {
    const floorY = this.floorY
    const dy = this.floorOffset
    const roofTopY = this.roofTopY
    const {
      stoneId,
      rWall,
      rFloor,
      rCeil,
      rLight,
      oakSlabId,
      crackedConcreteId,
      rustedMetalId,
      pipeId,
      hangingWiresId,
      glassId,
      lockedDoorId,
      powerBoxId,
      chestId,
      ammoBoxId,
      safeId,
      redRubbleId,
      redBypassRelayId,
      triageCabinetId,
      hazardStripeId,
      serverRackId,
      controlMonitorId,
      ladderId,
      waterId,
      redGrateId,
      redTrimWallId,
      redPipePanelId,
      redCatwalkSlabId,
    } = ids

    const trimWall = redTrimWallId > 0 ? redTrimWallId : (rustedMetalId > 0 ? rustedMetalId : rWall)
    const pipePanel = redPipePanelId > 0 ? redPipePanelId : trimWall
    const grateBlk = redGrateId > 0 ? redGrateId : (rustedMetalId > 0 ? rustedMetalId : rFloor)
    const stairSlab = redCatwalkSlabId > 0 ? redCatwalkSlabId : oakSlabId
    const hazardBlk = hazardStripeId > 0 ? hazardStripeId : trimWall

    // Keep starter cardinal arteries from Spawn Room clean and unobstructed
    if (this.dimension === 'main' || this.dimension === 'lockdown') {
      const onStarterX = wz >= 6 && wz <= 10 && Math.abs(wx - 8) <= 44
      const onStarterZ = wx >= 6 && wx <= 10 && Math.abs(wz - 8) <= 44
      if (onStarterX || onStarterZ) {
        for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
        const ceilY = 13 + dy
        const hasLight = ((wx - 8) % 8 === 0 && wz === 8) || ((wz - 8) % 8 === 0 && wx === 8)
        chunk.setLocal(lx, floorY, lz, rFloor)
        chunk.setLocal(lx, ceilY, lz, hasLight ? rLight : rCeil)
        for (let y = ceilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, rWall)
        return
      }
    }

    const cell = this._evalRedCell(wx, wz, biomeCache)
    const {
      rgx,
      rgz,
      rlx,
      rlz,
      roomType,
      isOpen,
      isHallPillar,
      isVaultWall,
      isVaultGlass,
      isVaultDoor,
      inVaultInterior,
      inVaultPerimeter,
      isStairDoor,
      stairStepHeight,
      isBasementStairwell,
      stairSurfaceHalf,
      isStairDivider,
      isStairRailing,
      isStairUpperWalk,
      isBypassTunnel,
      isCollapseZone,
      rubbleHeight,
      ceilY,
      hasLight,
      hasBasement,
      baseRoomType,
      baseOpen,
      baseDrain,
      baseCoolantWater,
      baseGrateCatwalk,
      basePillar,
      baseVaultGlass,
      baseVaultDoor,
      baseVaultInterior,
      baseCellDoor,
      baseLadderColumn,
      hasSouthHoldingCell,
      hasNorthHoldingCell,
    } = cell

    const baseFloorY = 9
    const baseCeilY = 16
    const roomSalt = rgx * 37 + rgz * 53

    // 1. Lower Sub-Level Basement & Foundation (y = 0 .. floorY - 1)
    if (hasBasement) {
      for (let y = 0; y < baseFloorY; y++) chunk.setLocal(lx, y, lz, stoneId)

      // Seal any basement opening touching non-Red biomes or starter/spawn columns so stone never peeks through downstairs
      let baseEdgeBlocked = false
      if (!isBasementStairwell && (baseOpen || baseVaultGlass || baseVaultDoor || baseCellDoor || baseLadderColumn)) {
        for (let ndx = -1; ndx <= 1 && !baseEdgeBlocked; ndx++) {
          for (let ndz = -1; ndz <= 1; ndz++) {
            if (ndx === 0 && ndz === 0) continue
            const nx = wx + ndx
            const nz = wz + ndz
            const onStarter = (nz >= 6 && nz <= 10 && Math.abs(nx - 8) <= 44) || (nx >= 6 && nx <= 10 && Math.abs(nz - 8) <= 44)
            if (onStarter || this.isSpawnRoomColumn(nx, nz) || this.getBiomeCached(nx, nz, biomeCache) !== 'red') {
              baseEdgeBlocked = true
              break
            }
          }
        }
      }

      if (isBasementStairwell && (stairSurfaceHalf >= 0 || isStairDivider)) {
        // Stairwell pit cuts cleanly from floorY down to baseFloorY
        if (isStairDivider) {
          for (let y = baseFloorY; y <= floorY; y++) {
            chunk.setLocal(lx, y, lz, y === floorY - 1 || y === baseFloorY + 3 ? pipePanel : trimWall)
          }
          if (rlx === 8 && rlz === 6) {
            chunk.setLocal(lx, baseFloorY + 4, lz, rLight)
          }
        } else if (stairSurfaceHalf >= 0) {
          const fullStepsAboveBase = Math.floor(stairSurfaceHalf / 2)
          const hasHalfSlab = (stairSurfaceHalf % 2) === 1
          const topSolidY = baseFloorY + fullStepsAboveBase
          for (let y = baseFloorY; y <= topSolidY; y++) {
            chunk.setLocal(lx, y, lz, y === baseFloorY ? rFloor : (crackedConcreteId > 0 ? crackedConcreteId : trimWall))
          }
          if (hasHalfSlab && stairSlab > 0) {
            chunk.setLocal(lx, topSolidY + 1, lz, stairSlab)
          }
          if (rlx === 13 && (rlz === 8 || rlz === 9)) {
            chunk.setLocal(lx, baseCeilY, lz, rCeil)
            for (let y = baseCeilY + 1; y < floorY; y++) chunk.setLocal(lx, y, lz, rWall)
          }
        }
      } else if (baseEdgeBlocked) {
        for (let y = baseFloorY; y < floorY; y++) {
          let wallMat = rWall
          if (y === baseFloorY || y === baseCeilY - 1 || ((rlx + rlz) & 3) === 0) {
            wallMat = trimWall
          }
          chunk.setLocal(lx, y, lz, wallMat)
        }
      } else if (baseLadderColumn && ladderId > 0) {
        // Vertical emergency ladder shaft bridging basement (y=10) -> upper floor (y=20)
        chunk.setLocal(lx, baseFloorY - 1, lz, crackedConcreteId > 0 ? crackedConcreteId : rFloor)
        chunk.setLocal(lx, baseFloorY, lz, grateBlk)
        for (let y = baseFloorY + 1; y <= floorY; y++) {
          chunk.setLocal(lx, y, lz, ladderId)
          chunk.setMetaLocal(lx, y, lz, 2)
        }
      } else if (baseVaultDoor && lockedDoorId > 0) {
        chunk.setLocal(lx, baseFloorY, lz, hazardBlk)
        chunk.setLocal(lx, baseFloorY + 1, lz, lockedDoorId)
        chunk.setMetaLocal(lx, baseFloorY + 1, lz, 0)
        chunk.setLocal(lx, baseFloorY + 2, lz, lockedDoorId)
        chunk.setMetaLocal(lx, baseFloorY + 2, lz, 8)
        for (let y = baseFloorY + 3; y < floorY; y++) chunk.setLocal(lx, y, lz, trimWall)
      } else if (baseCellDoor && lockedDoorId > 0) {
        chunk.setLocal(lx, baseFloorY, lz, hazardBlk)
        chunk.setLocal(lx, baseFloorY + 1, lz, lockedDoorId)
        chunk.setMetaLocal(lx, baseFloorY + 1, lz, rlz === 5 ? 0 : 2)
        chunk.setLocal(lx, baseFloorY + 2, lz, lockedDoorId)
        chunk.setMetaLocal(lx, baseFloorY + 2, lz, (rlz === 5 ? 0 : 2) | 8)
        for (let y = baseFloorY + 3; y < floorY; y++) chunk.setLocal(lx, y, lz, trimWall)
      } else if (baseVaultGlass && glassId > 0) {
        chunk.setLocal(lx, baseFloorY, lz, crackedConcreteId > 0 ? crackedConcreteId : rFloor)
        chunk.setLocal(lx, baseFloorY + 1, lz, trimWall)
        chunk.setLocal(lx, baseFloorY + 2, lz, glassId)
        chunk.setLocal(lx, baseFloorY + 3, lz, glassId)
        for (let y = baseFloorY + 4; y < floorY; y++) chunk.setLocal(lx, y, lz, trimWall)
      } else if (baseOpen && !basePillar) {
        // Basement floor & sub-floor drainage trenches (always lined beneath transparent grates/pipes)
        if (baseCoolantWater && waterId > 0) {
          chunk.setLocal(lx, baseFloorY - 1, lz, crackedConcreteId > 0 ? crackedConcreteId : rFloor)
          chunk.setLocal(lx, baseFloorY, lz, waterId)
        } else if (baseGrateCatwalk) {
          chunk.setLocal(lx, baseFloorY - 2, lz, crackedConcreteId > 0 ? crackedConcreteId : rFloor)
          if (waterId > 0) chunk.setLocal(lx, baseFloorY - 1, lz, waterId)
          chunk.setLocal(lx, baseFloorY, lz, grateBlk)
        } else if (baseDrain) {
          chunk.setLocal(lx, baseFloorY - 2, lz, crackedConcreteId > 0 ? crackedConcreteId : rFloor)
          if (pipeId > 0) {
            chunk.setLocal(lx, baseFloorY - 1, lz, pipeId)
            chunk.setMetaLocal(lx, baseFloorY - 1, lz, (cell.baseOpenN || cell.baseOpenS) ? 2 : 1)
          }
          chunk.setLocal(lx, baseFloorY, lz, grateBlk)
        } else if (baseVaultInterior) {
          if ((rlx === 7 || rlx === 8) && (rlz === 7 || rlz === 8)) {
            chunk.setLocal(lx, baseFloorY - 1, lz, crackedConcreteId > 0 ? crackedConcreteId : rFloor)
            chunk.setLocal(lx, baseFloorY, lz, grateBlk)
          } else {
            chunk.setLocal(lx, baseFloorY, lz, crackedConcreteId > 0 ? crackedConcreteId : rFloor)
          }
        } else if (baseRoomType === 'sub_vault' && (rlx === 4 || rlx === 11 || rlz === 4 || rlz === 11)) {
          chunk.setLocal(lx, baseFloorY, lz, hazardBlk)
        } else {
          chunk.setLocal(lx, baseFloorY, lz, ((rlx + rlz) & 3) === 0 && crackedConcreteId > 0 ? crackedConcreteId : rFloor)
        }

        // Basement ceiling & subfloor slab (y = 16..18) unless upper stairwell shaft cuts through
        const isBaseLight =
          ((rlx === 7 && rlz === 7) ||
            (baseRoomType === 'coolant_hall' && (rlx === 5 || rlx === 10) && (rlz === 5 || rlz === 10)) ||
            (baseRoomType === 'sub_vault' &&
              ((rlx === 7 && rlz === 8) || (rlx === 9 && rlz === 3) || (rlx === 3 && rlz === 7) || (rlx === 12 && rlz === 7))))
        const keepShaftOpen = isBasementStairwell && rlx >= 3 && rlx <= 12 && rlz >= 4 && rlz <= 9
        if (!keepShaftOpen) {
          chunk.setLocal(lx, baseCeilY, lz, isBaseLight ? rLight : rCeil)
          for (let y = baseCeilY + 1; y < floorY; y++) chunk.setLocal(lx, y, lz, rWall)
        }

        // Continuous connected overhead pipes & hanging wires in basement hallways
        let placedBasePipe = false
        if (!keepShaftOpen && !isBaseLight && pipeId > 0) {
          if (baseRoomType === 'pipe_corridor') {
            const onNS = (cell.baseOpenN || cell.baseOpenS) && (rlx === 6 || rlx === 9)
            const onEW = (cell.baseOpenE || cell.baseOpenW) && (rlz === 6 || rlz === 9)
            if (onNS || onEW) {
              chunk.setLocal(lx, baseCeilY - 1, lz, pipeId)
              chunk.setMetaLocal(lx, baseCeilY - 1, lz, onNS ? 2 : 1)
              placedBasePipe = true
            }
          } else if (baseRoomType === 'coolant_hall' && (rlz === 3 || rlz === 12) && rlx >= 3 && rlx <= 12) {
            chunk.setLocal(lx, baseCeilY - 1, lz, pipeId)
            chunk.setMetaLocal(lx, baseCeilY - 1, lz, 1)
            placedBasePipe = true
          } else if (baseRoomType === 'holding_cells' && (cell.baseOpenE || cell.baseOpenW) && (rlz === 6 || rlz === 9) && rlx >= 0 && rlx <= 15) {
            chunk.setLocal(lx, baseCeilY - 1, lz, pipeId)
            chunk.setMetaLocal(lx, baseCeilY - 1, lz, 1)
            placedBasePipe = true
          }
        }
        if (!keepShaftOpen && !placedBasePipe && hangingWiresId > 0 && ((rlx === 7 && rlz === 8) || (rlx === 10 && rlz === 7)) && this.hash2D(wx, wz, 1951) < 0.35) {
          chunk.setLocal(lx, baseCeilY - 1, lz, hangingWiresId)
        }

        // Basement Room Props & Loot
        if (baseRoomType === 'sub_vault') {
          if (rlx === 9 && rlz === 4 && powerBoxId > 0) {
            chunk.setLocal(lx, baseFloorY + 2, lz, powerBoxId)
            chunk.setMetaLocal(lx, baseFloorY + 2, lz, 2)
          } else if (rlx === 11 && rlz === 5 && redBypassRelayId > 0) {
            chunk.setLocal(lx, baseFloorY + 2, lz, redBypassRelayId)
            chunk.setMetaLocal(lx, baseFloorY + 2, lz, 3)
          } else if (rlx === 7 && rlz === 8 && chestId > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, chestId)
            chunk.setMetaLocal(lx, baseFloorY + 1, lz, 2)
            this.seedContainerFromLootTable('red_vault_chest', wx, baseFloorY + 1, wz, roomSalt + 101)
          } else if (rlx === 8 && rlz === 8 && ammoBoxId > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, ammoBoxId)
            chunk.setMetaLocal(lx, baseFloorY + 1, lz, 2)
            this.seedContainerFromLootTable('armory_ammo_box', wx, baseFloorY + 1, wz, roomSalt + 103)
          } else if (rlx === 6 && rlz === 8 && safeId > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, safeId)
            chunk.setMetaLocal(lx, baseFloorY + 1, lz, 1)
          } else if (rlx === 9 && rlz === 8 && BLOCKS.CROWBAR_BLOCK > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, BLOCKS.CROWBAR_BLOCK)
            chunk.setMetaLocal(lx, baseFloorY + 1, lz, 2)
          }
        } else if (baseRoomType === 'holding_cells') {
          if (hasSouthHoldingCell && rlx === 8 && rlz === 6 && powerBoxId > 0) {
            chunk.setLocal(lx, baseFloorY + 2, lz, powerBoxId)
            chunk.setMetaLocal(lx, baseFloorY + 2, lz, 0)
          } else if (!hasSouthHoldingCell && hasNorthHoldingCell && rlx === 8 && rlz === 9 && powerBoxId > 0) {
            chunk.setLocal(lx, baseFloorY + 2, lz, powerBoxId)
            chunk.setMetaLocal(lx, baseFloorY + 2, lz, 2)
          } else if (rlx === 4 && rlz === 9 && redBypassRelayId > 0 && this.hash2D(rgx, rgz, 1961) < 0.55) {
            chunk.setLocal(lx, baseFloorY + 2, lz, redBypassRelayId)
            chunk.setMetaLocal(lx, baseFloorY + 2, lz, 2)
          } else if (hasSouthHoldingCell && rlx === 4 && rlz === 2 && triageCabinetId > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, triageCabinetId)
            chunk.setMetaLocal(lx, baseFloorY + 1, lz, 0)
            this.seedContainerFromLootTable('red_triage_cabinet', wx, baseFloorY + 1, wz, roomSalt + 113)
          } else if (hasNorthHoldingCell && rlx === 11 && rlz === 13 && triageCabinetId > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, triageCabinetId)
            chunk.setMetaLocal(lx, baseFloorY + 1, lz, 2)
            this.seedContainerFromLootTable('red_triage_cabinet', wx, baseFloorY + 1, wz, roomSalt + 127)
          } else if (hasSouthHoldingCell && (rlx === 10 || rlx === 11) && rlz === 2 && stairSlab > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, stairSlab)
          } else if (hasNorthHoldingCell && (rlx === 4 || rlx === 5) && rlz === 13 && stairSlab > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, stairSlab)
          }
        } else if (baseRoomType === 'coolant_hall') {
          if (rlx === 3 && rlz === 3 && serverRackId > 0) {
            chunk.setLocal(lx, baseFloorY + 1, lz, serverRackId)
            chunk.setMetaLocal(lx, baseFloorY + 1, lz, 0)
            chunk.setLocal(lx, baseFloorY + 2, lz, serverRackId)
            chunk.setMetaLocal(lx, baseFloorY + 2, lz, 8)
          } else if (rlx === 12 && rlz === 12 && redBypassRelayId > 0) {
            chunk.setLocal(lx, baseFloorY + 2, lz, redBypassRelayId)
            chunk.setMetaLocal(lx, baseFloorY + 2, lz, 1)
          }
        } else if (baseRoomType === 'pipe_corridor' && redBypassRelayId > 0 && rlx === 6 && rlz === 7 && !cell.baseOpenW && this.hash2D(rgx, rgz, 1973) < 0.4) {
          chunk.setLocal(lx, baseFloorY + 2, lz, redBypassRelayId)
          chunk.setMetaLocal(lx, baseFloorY + 2, lz, 3)
        }
      } else {
        // Solid basement walls: alternate structural trim ribs and conduit pipe panels!
        for (let y = baseFloorY; y < floorY; y++) {
          let wallMat = rWall
          if (basePillar) {
            wallMat = trimWall
          } else if (y === baseFloorY || y === baseCeilY - 1 || ((rlx + rlz) & 3) === 0) {
            wallMat = trimWall
          } else if ((y === baseFloorY + 2 || y === baseFloorY + 3) && ((wx + wz) % 5 === 0)) {
            wallMat = pipePanel
          }
          chunk.setLocal(lx, y, lz, wallMat)
        }
      }
    } else {
      for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, stoneId)
    }

    // 2. Upper Floor (floorY = 19 .. roofTopY)
    // Basement stairwell pit & safety railings override upper floor, while perimeter/corner walls fall through to solid floor+wall
    if (isBasementStairwell && !isHallPillar && (isStairRailing || (!isStairUpperWalk && (stairSurfaceHalf >= 0 || isStairDivider)))) {
      if (isStairRailing) {
        chunk.setLocal(lx, floorY, lz, hazardBlk)
        chunk.setLocal(lx, floorY + 1, lz, rustedMetalId > 0 ? rustedMetalId : trimWall)
      }
      // Stairwell ceiling high above
      chunk.setLocal(lx, ceilY, lz, hasLight ? rLight : rCeil)
      for (let y = ceilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, rWall)
      if (isStairRailing && rlx === 2 && rlz === 6 && redBypassRelayId > 0) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 3)
      }
      return
    }

    // Floor block (upper floor)
    let floorBlock = rFloor
    if (baseLadderColumn && ladderId > 0) {
      // Ladder hatch opening down to basement
      chunk.setLocal(lx, floorY, lz, ladderId)
      chunk.setMetaLocal(lx, floorY, lz, 2)
      chunk.setLocal(lx, ceilY, lz, rLight)
      for (let y = ceilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, rWall)
      return
    }
    if (inVaultInterior && crackedConcreteId > 0) {
      floorBlock = ((rlx === 7 || rlx === 8) && (rlz === 7 || rlz === 8)) ? grateBlk : crackedConcreteId
    } else if (roomType === 'quarantine_vault' && inVaultPerimeter && (rlx === 4 || rlx === 11 || rlz === 4 || rlz === 11)) {
      floorBlock = hazardBlk
    } else if (roomType === 'grand_hall' && (rlx === 7 || rlx === 8) && rlz >= 5 && rlz <= 10) {
      if (waterId > 0) chunk.setLocal(lx, floorY - 1, lz, waterId)
      floorBlock = grateBlk
    } else if (roomType === 'grand_hall' && (rlx === 6 || rlx === 9) && rlz >= 5 && rlz <= 10) {
      floorBlock = hazardBlk
    } else if (roomType === 'triage_bay' && isOpen && crackedConcreteId > 0) {
      const inAlcove = (rlx <= 3 || rlx >= 12) && (rlz <= 4 || rlz >= 11)
      if (inAlcove) floorBlock = crackedConcreteId
      else if ((rlx === 4 || rlx === 11) && (rlz === 7 || rlz === 8)) floorBlock = hazardBlk
    } else if (roomType === 'basement_stairwell' && rlx === 13 && (rlz === 4 || rlz === 5)) {
      floorBlock = hazardBlk
    } else if (isBypassTunnel && crackedConcreteId > 0) {
      floorBlock = ((rlx + rlz) & 1) === 0 ? grateBlk : crackedConcreteId
    } else if (roomType === 'corridor' && ((wx + wz) % 7 === 0) && crackedConcreteId > 0) {
      floorBlock = crackedConcreteId
    }
    chunk.setLocal(lx, floorY, lz, floorBlock)

    // Sealed Vault Door & Dead-End Bulkhead Door
    if (isVaultDoor && lockedDoorId > 0) {
      chunk.setLocal(lx, floorY, lz, hazardBlk)
      chunk.setLocal(lx, floorY + 1, lz, lockedDoorId)
      chunk.setMetaLocal(lx, floorY + 1, lz, 0)
      chunk.setLocal(lx, floorY + 2, lz, lockedDoorId)
      chunk.setMetaLocal(lx, floorY + 2, lz, 8)
      chunk.setLocal(lx, floorY + 3, lz, trimWall)
      for (let y = floorY + 4; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, rWall)
      return
    }

    if (isStairDoor && lockedDoorId > 0) {
      for (let y = floorY + 1; y <= floorY + 4; y++) chunk.setLocal(lx, y, lz, trimWall)
      const doorFacing = (cell.stairSide === 'W' || cell.stairSide === 'E') ? 0 : 1
      chunk.setLocal(lx, floorY + 5, lz, lockedDoorId)
      chunk.setMetaLocal(lx, floorY + 5, lz, doorFacing)
      chunk.setLocal(lx, floorY + 6, lz, lockedDoorId)
      chunk.setMetaLocal(lx, floorY + 6, lz, doorFacing | 8)
      for (let y = floorY + 7; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, rWall)
      return
    }

    // Glass Quarantine Observation Walls with reinforced trim sill & header
    if (isVaultGlass && glassId > 0) {
      chunk.setLocal(lx, floorY + 1, lz, trimWall)
      chunk.setLocal(lx, floorY + 2, lz, glassId)
      chunk.setLocal(lx, floorY + 3, lz, glassId)
      chunk.setLocal(lx, floorY + 4, lz, trimWall)
      for (let y = floorY + 5; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, rWall)
      return
    }

    if (!isOpen) {
      // Richer layered Red Sector walls: dark trim baseboards, ribbed pilasters, and conduit pipe bays
      for (let y = floorY + 1; y <= roofTopY; y++) {
        let wallMat = rWall
        if (isHallPillar || isVaultWall) {
          wallMat = y <= ceilY ? trimWall : rWall
        } else if (y === floorY + 1 || y === ceilY - 1 || y === ceilY) {
          wallMat = trimWall
        } else if ((rlx === 4 || rlx === 11 || rlz === 4 || rlz === 11) && y <= ceilY) {
          wallMat = trimWall
        } else if ((y === floorY + 2 || y === floorY + 3) && ((wx + wz) % 4 === 0)) {
          wallMat = pipePanel
        }
        chunk.setLocal(lx, y, lz, wallMat)
      }
      return
    }

    // Ceiling & Overhead Pipes/Lights/Wires
    const isVaultLight = inVaultInterior && ((rlx === 7 && rlz === 7) || (rlx === 8 && rlz === 7))
    chunk.setLocal(lx, ceilY, lz, (hasLight || isVaultLight) ? rLight : rCeil)
    for (let y = ceilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, rWall)

    let placedUpperPipe = false
    if (pipeId > 0 && !isVaultLight && !hasLight) {
      const hasAdjZRed = this.getBiomeCached(wx, wz + 1, biomeCache) === 'red' || this.getBiomeCached(wx, wz - 1, biomeCache) === 'red'
      const hasAdjXRed = this.getBiomeCached(wx + 1, wz, biomeCache) === 'red' || this.getBiomeCached(wx - 1, wz, biomeCache) === 'red'
      if (isBypassTunnel) {
        let u = cell.collapseAxis === 'EW' ? rlx : rlz
        let v = cell.collapseAxis === 'EW' ? rlz : rlx
        const flipV = (cell.collapseAxis === 'EW' && cell.bypassSide === 'N') || (cell.collapseAxis === 'NS' && cell.bypassSide === 'E')
        if (flipV) v = 15 - v
        const onMain = v === 2 && u >= 2 && u <= 13
        const onArm = (u === 2 || u === 13) && (v === 3 || v === 4)
        if ((onMain || onArm) && (hasAdjXRed || hasAdjZRed)) {
          chunk.setLocal(lx, ceilY - 1, lz, pipeId)
          chunk.setMetaLocal(lx, ceilY - 1, lz, onMain ? (cell.collapseAxis === 'NS' ? 2 : 1) : (cell.collapseAxis === 'NS' ? 1 : 2))
          placedUpperPipe = true
        }
      } else if (roomType === 'grand_hall' && (rlx === 5 || rlx === 10) && rlz >= 3 && rlz <= 12 &&
        ((rlz > 3 && this.getBiomeCached(wx, wz - 1, biomeCache) === 'red') || (rlz < 12 && this.getBiomeCached(wx, wz + 1, biomeCache) === 'red'))) {
        chunk.setLocal(lx, ceilY - 1, lz, pipeId)
        chunk.setMetaLocal(lx, ceilY - 1, lz, 2)
        placedUpperPipe = true
      } else if (roomType === 'quarantine_vault' && inVaultPerimeter && (rlz === 3 || rlz === 12) && rlx >= 2 && rlx <= 13 &&
        ((rlx > 2 && this.getBiomeCached(wx - 1, wz, biomeCache) === 'red') || (rlx < 13 && this.getBiomeCached(wx + 1, wz, biomeCache) === 'red'))) {
        chunk.setLocal(lx, ceilY - 1, lz, pipeId)
        chunk.setMetaLocal(lx, ceilY - 1, lz, 1)
        placedUpperPipe = true
      } else if (roomType === 'corridor') {
        const onNS = (cell.openN || cell.openS) && (rlx === 5 || rlx === 10) && hasAdjZRed
        const onEW = (cell.openE || cell.openW) && (rlz === 5 || rlz === 10) && hasAdjXRed
        if (onNS || onEW) {
          chunk.setLocal(lx, ceilY - 1, lz, pipeId)
          chunk.setMetaLocal(lx, ceilY - 1, lz, onNS ? 2 : 1)
          placedUpperPipe = true
        }
      }
    }

    if (hangingWiresId > 0 && !placedUpperPipe && !hasLight && !isVaultLight && ((rlx === 6 && rlz === 9) || (rlx === 9 && rlz === 6)) && this.hash2D(wx, wz, 983) < 0.22) {
      chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
    }

    // Fallback Hell dead-end stairwell step ramp
    if (stairStepHeight >= 0) {
      const fullBlocks = Math.floor((stairStepHeight + 1) / 2)
      const hasHalfTop = (stairStepHeight % 2) === 0
      const stepMat = crackedConcreteId > 0 ? crackedConcreteId : rWall
      for (let s = 1; s <= fullBlocks; s++) {
        chunk.setLocal(lx, floorY + s, lz, stepMat)
      }
      if (hasHalfTop && stairSlab > 0) {
        chunk.setLocal(lx, floorY + fullBlocks + 1, lz, stairSlab)
      }
      return
    }

    // Collapsed Maintenance Detour rubble & fallen structural concrete
    if (isCollapseZone && rubbleHeight > 0) {
      const rubbleBlk = redRubbleId > 0 ? redRubbleId : (crackedConcreteId > 0 ? crackedConcreteId : rWall)
      for (let h = 1; h <= rubbleHeight; h++) {
        chunk.setLocal(lx, floorY + h, lz, rubbleBlk)
      }
      if (pipeId > 0 && ((rlx === 7 && rlz === 6) || (rlx === 6 && rlz === 7))) {
        chunk.setLocal(lx, ceilY - 1, lz, pipeId)
        chunk.setMetaLocal(lx, ceilY - 1, lz, 0)
      }
      return
    }

    // Room-specific interior props, containers, power boxes & alarm bypass relays
    if (roomType === 'quarantine_vault') {
      if (rlx === 9 && rlz === 4 && powerBoxId > 0) {
        chunk.setLocal(lx, floorY + 2, lz, powerBoxId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 2)
      }
      if (rlx === 11 && rlz === 5 && redBypassRelayId > 0) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 3)
      }
      // Exterior security monitoring station in NW/SW vault perimeter
      if (rlx === 2 && rlz === 2 && serverRackId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, serverRackId)
        chunk.setMetaLocal(lx, floorY + 1, lz, 0)
        chunk.setLocal(lx, floorY + 2, lz, serverRackId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 8)
      } else if (rlx === 3 && rlz === 2 && controlMonitorId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, trimWall)
        chunk.setLocal(lx, floorY + 2, lz, controlMonitorId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 0)
      } else if (rlx === 4 && rlz === 2) {
        const paperNoteId = Registry.getBlockNum('paper_note') || 0
        if (paperNoteId > 0) {
          chunk.setLocal(lx, floorY + 1, lz, paperNoteId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 0 | ((21 & 63) << 2))
        }
      }
      // Vault Interior Loot
      if (rlx === 7 && rlz === 8 && chestId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, chestId)
        chunk.setMetaLocal(lx, floorY + 1, lz, 2)
        this.seedContainerFromLootTable('red_vault_chest', wx, floorY + 1, wz, roomSalt + 11)
      } else if (rlx === 8 && rlz === 8 && ammoBoxId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, ammoBoxId)
        chunk.setMetaLocal(lx, floorY + 1, lz, 2)
        this.seedContainerFromLootTable('armory_ammo_box', wx, floorY + 1, wz, roomSalt + 23)
      } else if (rlx === 6 && rlz === 8 && triageCabinetId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, triageCabinetId)
        chunk.setMetaLocal(lx, floorY + 1, lz, 1)
        this.seedContainerFromLootTable('red_triage_cabinet', wx, floorY + 1, wz, roomSalt + 31)
      } else if (rlx === 9 && rlz === 7 && safeId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, safeId)
        chunk.setMetaLocal(lx, floorY + 1, lz, 3)
      } else if (rlx === 9 && rlz === 8 && BLOCKS.CROWBAR_BLOCK > 0) {
        chunk.setLocal(lx, floorY + 1, lz, BLOCKS.CROWBAR_BLOCK)
        chunk.setMetaLocal(lx, floorY + 1, lz, 1)
      }
      return
    }

    if (roomType === 'triage_bay') {
      if ((rlx === 3 || rlx === 4) && rlz === 3 && stairSlab > 0) {
        chunk.setLocal(lx, floorY + 1, lz, stairSlab)
      } else if (rlx === 2 && rlz === 3 && rustedMetalId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, rustedMetalId)
      } else if ((rlx === 11 || rlx === 12) && rlz === 12 && stairSlab > 0) {
        chunk.setLocal(lx, floorY + 1, lz, stairSlab)
      } else if (rlx === 13 && rlz === 12 && rustedMetalId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, rustedMetalId)
      } else if (rlx === 3 && rlz === 13 && triageCabinetId > 0) {
        chunk.setLocal(lx, floorY + 1, lz, triageCabinetId)
        chunk.setMetaLocal(lx, floorY + 1, lz, 2)
        this.seedContainerFromLootTable('red_triage_cabinet', wx, floorY + 1, wz, roomSalt + 7)
      } else if (rlx === 12 && rlz === 2 && triageCabinetId > 0 && this.hash2D(rgx, rgz, 971) < 0.70) {
        chunk.setLocal(lx, floorY + 1, lz, triageCabinetId)
        chunk.setMetaLocal(lx, floorY + 1, lz, 0)
        this.seedContainerFromLootTable('red_triage_cabinet', wx, floorY + 1, wz, roomSalt + 19)
      } else if (rlx === 2 && rlz === 4 && redBypassRelayId > 0 && this.hash2D(rgx, rgz, 953) < 0.65) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 3)
      } else if (rlx === 4 && rlz === 13 && BLOCKS.CROWBAR_BLOCK > 0 && this.hash2D(rgx, rgz, 983) < 0.45) {
        chunk.setLocal(lx, floorY + 1, lz, BLOCKS.CROWBAR_BLOCK)
        chunk.setMetaLocal(lx, floorY + 1, lz, 0)
      }
      if (hangingWiresId > 0 && ((rlx === 3 && rlz === 12) || (rlx === 12 && rlz === 3))) {
        chunk.setLocal(lx, ceilY - 1, lz, hangingWiresId)
      }
      return
    }

    if (roomType === 'grand_hall') {
      if (rlx === 2 && rlz === 4 && redBypassRelayId > 0 && this.hash2D(rgx, rgz, 953) < 0.50) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 3)
      } else if (rlx === 13 && rlz === 3 && triageCabinetId > 0 && this.hash2D(rgx, rgz, 977) < 0.45) {
        chunk.setLocal(lx, floorY + 1, lz, triageCabinetId)
        chunk.setMetaLocal(lx, floorY + 1, lz, 1)
        this.seedContainerFromLootTable('red_triage_cabinet', wx, floorY + 1, wz, roomSalt + 41)
      } else if (rlx === 4 && rlz === 4) {
        const paperNoteId = Registry.getBlockNum('paper_note') || 0
        if (paperNoteId > 0) {
          chunk.setLocal(lx, floorY + 1, lz, paperNoteId)
          chunk.setMetaLocal(lx, floorY + 1, lz, 2 | ((20 & 63) << 2))
        }
      }
      return
    }

    if (roomType === 'collapsed_detour' && isBypassTunnel && redBypassRelayId > 0) {
      if (cell.collapseAxis === 'EW' && cell.bypassSide === 'S' && rlx === 7 && rlz === 2) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 0)
      } else if (cell.collapseAxis === 'EW' && cell.bypassSide === 'N' && rlx === 7 && rlz === 13) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 2)
      } else if (cell.collapseAxis === 'NS' && cell.bypassSide === 'W' && rlx === 2 && rlz === 7) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 3)
      } else if (cell.collapseAxis === 'NS' && cell.bypassSide === 'E' && rlx === 13 && rlz === 7) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 1)
      }
      return
    }

    if (roomType === 'corridor' && redBypassRelayId > 0 && !cell.openW && rlx === 5 && rlz === 7) {
      if (this.hash2D(rgx, rgz, 953) < 0.35) {
        chunk.setLocal(lx, floorY + 2, lz, redBypassRelayId)
        chunk.setMetaLocal(lx, floorY + 2, lz, 3)
      }
    }
  }

  sampleColumn(wx, wz, biomeOverride = null) {
    const dy = this.floorOffset
    const floorY = this.floorY
    const biome = biomeOverride || this.getBiome(wx, wz)
    if (biome === 'pool' || biome === 'party' || biome === 'power' || biome === 'server_room' || biome === 'control_panel' || biome === 'power_room' || biome === 'security' || biome === 'override_room') {
      // Dedicated multi-room biome generators
      return {
        biome,
        isWall: false,
        isVoidHole: false,
        hasFloorSlab: false,
        hangingWallFromY: 0,
        ceilY: (biome === 'pool' ? 15 : biome === 'power' || biome === 'server_room' ? 10 : (biome === 'control_panel' || biome === 'power_room' || biome === 'security' || biome === 'override_room') ? 11 : 12) + dy,
        hasLight: false,
      }
    }
    const isRed = biome === 'red'

    // 1. Guaranteed 30x30 Spawn Room (-8..23, -8..23)
    if (this.isSpawnRoomColumn(wx, wz)) {
      const ceilY = 11 + dy
      const inWallX = wx === -8 || wx === 23
      const inWallZ = wz === -8 || wz === 23

      const exitX = wx >= 6 && wx <= 10
      const exitZ = wz >= 6 && wz <= 10
      const isPerimeterWall = (inWallX && !exitZ) || (inWallZ && !exitX)

      // Corner 2x2 pillars
      const onPillar =
        ((wx === -2 || wx === -1) && (wz === -2 || wz === -1)) ||
        ((wx === 16 || wx === 17) && (wz === -2 || wz === -1)) ||
        ((wx === -2 || wx === -1) && (wz === 16 || wz === 17)) ||
        ((wx === 16 || wx === 17) && (wz === 16 || wz === 17))

      const lightSet =
        !isPerimeterWall &&
        !onPillar &&
        (
          (wx === 8 && wz === 8) ||
          ((wx === 2 || wx === 14) && (wz === 2 || wz === 8 || wz === 14)) ||
          (wx === 8 && (wz === 2 || wz === 14)) ||
          ((wx === -4 || wx === 20) && (wz === 2 || wz === 8 || wz === 14)) ||
          ((wx === 2 || wx === 14) && (wz === -4 || wz === 20))
        )

      return {
        biome: 'default',
        isWall: isPerimeterWall || onPillar,
        isVoidHole: false,
        hasFloorSlab: false,
        hangingWallFromY: 0,
        ceilY,
        hasLight: lightSet,
      }
    }

    // 2. Starter Cardinal Arteries from Spawn Room exits (main & lockdown dimensions)
    if (this.dimension === 'main' || this.dimension === 'lockdown') {
      const onStarterX = wz >= 6 && wz <= 10 && Math.abs(wx - 8) <= 44
      const onStarterZ = wx >= 6 && wx <= 10 && Math.abs(wz - 8) <= 44
      if (onStarterX || onStarterZ) {
        const hasLight = ((wx - 8) % 8 === 0 && wz === 8) || ((wz - 8) % 8 === 0 && wx === 8)
        return {
          biome,
          isWall: false,
          isVoidHole: false,
          hasFloorSlab: false,
          hangingWallFromY: 0,
          ceilY: (isRed ? 13 : 10) + dy,
          hasLight,
        }
      }
    }

    if (isRed) {
      return this.sampleRedColumn(wx, wz)
    }

    // 3. Default Biome Procedural Sector Grid (8x8 macro cells + 24x24 merged rooms)
    const CELL = 8
    const gx = Math.floor(wx / CELL)
    const gz = Math.floor(wz / CELL)
    const lx = ((wx % CELL) + CELL) % CELL
    const lz = ((wz % CELL) + CELL) % CELL
    const distFromOrigin = Math.hypot(wx - 8, wz - 8)

    const rx = Math.floor(wx / 24)
    const rz = Math.floor(wz / 24)
    const roomSeed = this.hash2D(rx, rz, 101)
    const inMergedRoom = roomSeed < 0.36 &&
      wx >= rx * 24 + 2 && wx <= rx * 24 + 21 &&
      wz >= rz * 24 + 2 && wz <= rz * 24 + 21

    if (inMergedRoom) {
      // Room styles:
      // 0=open, 1=pillars, 2=partitioned, 3=pitfalls grid, 4=void chasm, 5=vaulted atrium,
      // 6=partitioned offices w/ wooden doors, 7=timber catwalk & storage closet,
      // 8=baffled yellow gallery, 9=glass observation annex, 10=twin-chamber suite w/ doors
      const rawStyle = Math.floor(this.hash2D(rx, rz, 202) * 11)
      const style = distFromOrigin <= 36 && (rawStyle === 3 || rawStyle === 4) ? 0 : rawStyle
      const rlX = wx - (rx * 24 + 2)
      const rlZ = wz - (rz * 24 + 2)
      let isWall = false
      let isVoidHole = false
      let hasFloorSlab = false
      let hasOakPlanks = false
      let hasGlassWindow = false
      let hasWoodenDoor = false
      let doorFacing = 0
      let doorOpen = false
      let hangingWallFromY = 0
      let ceilY = 9 + dy + (Math.floor(roomSeed * 10) % 2)

      if (style === 1) {
        isWall = (rlX % 6 === 3 || rlX % 6 === 4) && (rlZ % 6 === 3 || rlZ % 6 === 4)
      } else if (style === 2) {
        const midWall = (rlX === 9 || rlZ === 9) && !(rlX >= 7 && rlX <= 11 && rlZ >= 7 && rlZ <= 11)
        isWall = midWall && this.hash2D(Math.floor(wx / 3), Math.floor(wz / 3), 303) > 0.35
      } else if (style === 3) {
        // Pitfalls Room: 4x4 sub-grid of abyssal void holes with carpeted walkways
        ceilY = 11 + dy + (Math.floor(this.hash2D(rx, rz, 405) * 2))
        const onOuterRim = rlX <= 1 || rlX >= 18 || rlZ <= 1 || rlZ >= 18
        if (!onOuterRim) {
          const px = Math.floor((rlX - 2) / 4)
          const pz = Math.floor((rlZ - 2) / 4)
          const sx = (rlX - 2) % 4
          const sz = (rlZ - 2) % 4
          const pitRoll = this.hash2D(rx * 8 + px, rz * 8 + pz, 411)
          if (pitRoll < 0.62) {
            if (pitRoll < 0.25) {
              isVoidHole = sx >= 1 && sx <= 3 && sz >= 1 && sz <= 3
            } else {
              isVoidHole = sx >= 1 && sx <= 2 && sz >= 1 && sz <= 2
            }
          }
        }
      } else if (style === 4) {
        // Void Fissure / Split Chasm Room with a narrow bridge across the middle
        ceilY = 11 + dy
        const verticalSplit = this.hash2D(rx, rz, 509) < 0.5
        const along = verticalSplit ? rlZ : rlX
        const across = verticalSplit ? rlX : rlZ
        const onBridge = along >= 8 && along <= 10
        const inBounds = along >= 2 && along <= 17
        const jitter = this.hash2D(wx, wz, 517)
        const halfSpan = jitter < 0.30 ? 3 : jitter < 0.80 ? 2 : 1
        if (inBounds && !onBridge && Math.abs(across - 9.5) <= halfSpan) {
          isVoidHole = true
        }
      } else if (style === 5) {
        // Vaulted Weird Atrium: hanging ceiling columns + stepped slab dais
        ceilY = 12 + dy + (Math.floor(this.hash2D(rx, rz, 601) * 2))
        const isHangCol = (rlX % 6 === 3 || rlX % 6 === 4) && (rlZ % 6 === 3 || rlZ % 6 === 4)
        if (isHangCol) {
          hangingWallFromY = floorY + 3 + Math.floor(this.hash2D(rx + rlX, rz + rlZ, 613) * 2)
        } else if (rlX >= 6 && rlX <= 13 && rlZ >= 6 && rlZ <= 13 && (rlX === 6 || rlX === 13 || rlZ === 6 || rlZ === 13)) {
          hasFloorSlab = true
        }
      } else if (style === 6) {
        // Partitioned Back-Offices with real Wooden Doors
        ceilY = 9 + dy
        const flip = this.hash2D(rx, rz, 651) < 0.5
        const a = flip ? rlZ : rlX
        const b = flip ? rlX : rlZ
        const onMainDiv = a === 9
        const onSubDiv = a >= 10 && b === 10
        if (onMainDiv && (b === 5 || b === 14)) {
          hasWoodenDoor = true
          doorFacing = flip ? 0 : 1
          doorOpen = this.hash2D(rx + b, rz + a, 653) < 0.35
        } else if (onSubDiv && a === 14) {
          hasWoodenDoor = true
          doorFacing = flip ? 1 : 0
          doorOpen = this.hash2D(rx + a, rz + b, 659) < 0.40
        } else if (onMainDiv || onSubDiv) {
          isWall = true
        }
      } else if (style === 7) {
        // Raised Timber Catwalk & Corner Storage Closet with Wooden Door
        ceilY = 11 + dy
        if (rlZ <= 3 && rlX >= 2 && rlX <= 17) {
          hasOakPlanks = true
        } else if (rlZ === 4 && (rlX === 2 || rlX === 17)) {
          hasFloorSlab = true
        } else if ((rlX === 13 && rlZ >= 12) || (rlZ === 12 && rlX >= 13)) {
          if (rlX === 13 && rlZ === 15) {
            hasWoodenDoor = true
            doorFacing = 1
            doorOpen = this.hash2D(rx, rz, 661) < 0.45
          } else {
            isWall = true
          }
        }
      } else if (style === 8) {
        // Baffled Partition Gallery with Staggered Portals & Door
        ceilY = 10 + dy
        const flip = this.hash2D(rx, rz, 673) < 0.5
        const a = flip ? rlZ : rlX
        const b = flip ? rlX : rlZ
        if (a === 6) {
          if (b === 4) {
            hasWoodenDoor = true
            doorFacing = flip ? 0 : 1
            doorOpen = this.hash2D(rx, rz, 677) < 0.50
          } else if (!(b >= 14 && b <= 15)) {
            isWall = true
          }
        } else if (a === 13) {
          if (!(b >= 8 && b <= 10)) {
            isWall = true
          }
        }
      } else if (style === 9) {
        // Glass-Walled Observation Annex overlooking pillared yellow hall
        ceilY = 10 + dy
        const onAnnexEast = rlX === 8 && rlZ <= 8
        const onAnnexNorth = rlZ === 8 && rlX <= 8
        if (onAnnexEast && rlZ === 4) {
          hasWoodenDoor = true
          doorFacing = 1
          doorOpen = this.hash2D(rx, rz, 683) < 0.35
        } else if ((onAnnexEast && rlZ >= 1 && rlZ <= 2) || (onAnnexNorth && rlX >= 2 && rlX <= 5)) {
          hasGlassWindow = true
        } else if (onAnnexEast || onAnnexNorth) {
          isWall = true
        } else if ((rlX === 14 || rlX === 15) && (rlZ === 4 || rlZ === 5 || rlZ === 13 || rlZ === 14)) {
          isWall = true
        }
      } else if (style === 10) {
        // Twin-Chamber Suite with Dual Wooden Doors
        ceilY = 10 + dy
        if (rlZ === 11) {
          if (rlX === 5 || rlX === 15) {
            hasWoodenDoor = true
            doorFacing = 0
            doorOpen = (rlX === 5) === (this.hash2D(rx, rz, 691) < 0.5)
          } else {
            isWall = true
          }
        } else if (rlX === 10 && rlZ >= 12) {
          isWall = true
        }
      }

      const hasLight = !isWall && !hasWoodenDoor && !hasGlassWindow && !hangingWallFromY && rlX % 6 === 1 && rlZ % 6 === 1
      return {
        biome,
        isWall,
        isVoidHole,
        hasFloorSlab,
        hasOakPlanks,
        hasGlassWindow,
        hasWoodenDoor,
        doorFacing,
        doorOpen,
        hangingWallFromY,
        ceilY,
        hasLight,
      }
    }

    // Standard Cell Corridor + Room Maze
    const cellType = this.hash2D(gx, gz, 11)
    const openE = this.hash2D(gx, gz, 21) < 0.64
    const openN = this.hash2D(gx, gz, 31) < 0.64
    const openW = this.hash2D(gx - 1, gz, 21) < 0.64
    const openS = this.hash2D(gx, gz - 1, 31) < 0.64

    const cMin = 2
    const cMax = 5

    let isOpen = false
    let hasWoodenDoor = false
    let doorFacing = 0
    let doorOpen = false
    const isDoorRoomCell = cellType >= 0.32 && cellType < 0.44 && distFromOrigin > 32
    const isRoomCell = cellType < 0.32

    if (isDoorRoomCell) {
      // Enclosed 4x4 room inside 8x8 cell with 1-wide wooden_door frames onto open corridor branches
      const inInner = lx >= 2 && lx <= 5 && lz >= 2 && lz <= 5
      if (inInner) isOpen = true
      if (openW && lx === 0 && lz >= cMin && lz <= cMax) isOpen = true
      if (openE && lx === 7 && lz >= cMin && lz <= cMax) isOpen = true
      if (openS && lz === 0 && lx >= cMin && lx <= cMax) isOpen = true
      if (openN && lz === 7 && lx >= cMin && lx <= cMax) isOpen = true

      if (openW && lx === 1 && lz === 3) {
        isOpen = true
        hasWoodenDoor = true
        doorFacing = 1
        doorOpen = this.hash2D(gx, gz, 711) < 0.35
      } else if (openE && lx === 6 && lz === 4) {
        isOpen = true
        hasWoodenDoor = true
        doorFacing = 1
        doorOpen = this.hash2D(gx, gz, 719) < 0.35
      } else if (openS && lz === 1 && lx === 3) {
        isOpen = true
        hasWoodenDoor = true
        doorFacing = 0
        doorOpen = this.hash2D(gx, gz, 727) < 0.35
      } else if (openN && lz === 6 && lx === 4) {
        isOpen = true
        hasWoodenDoor = true
        doorFacing = 0
        doorOpen = this.hash2D(gx, gz, 733) < 0.35
      }
    } else {
      const inCenter = lx >= cMin && lx <= cMax && lz >= cMin && lz <= cMax
      if (inCenter) isOpen = true
      if (openE && lx >= cMin && lz >= cMin && lz <= cMax) isOpen = true
      if (openW && lx <= cMax && lz >= cMin && lz <= cMax) isOpen = true
      if (openN && lz >= cMin && lx >= cMin && lx <= cMax) isOpen = true
      if (openS && lz <= cMax && lx >= cMin && lx <= cMax) isOpen = true

      if (isRoomCell) {
        const margin = 1
        if (lx >= margin && lx <= CELL - 1 - margin && lz >= margin && lz <= CELL - 1 - margin) {
          isOpen = true
        }
      }
    }

    let isVoidHole = false
    let hasFloorSlab = false
    let hangingWallFromY = 0
    let ceilY = (cellType > 0.5 ? 10 : 9) + dy
    let deadZone = false

    const weirdRoll = this.hash2D(gx, gz, 99)
    if (weirdRoll > 0.88 && !isDoorRoomCell) {
      ceilY = 12 + dy // Sudden high liminal shaft
    } else if (weirdRoll < 0.08 && distFromOrigin > 32 && !isDoorRoomCell) {
      ceilY = 6 + dy // Low claustrophobic drop ceiling (solid bulkhead above y=ceilY prevents space gaps)
    }

    if (isOpen && !hasWoodenDoor && distFromOrigin > 40) {
      if (isRoomCell && weirdRoll >= 0.72 && weirdRoll <= 0.84) {
        const jagged = this.hash2D(wx, wz, 731) < 0.22
        const inCore = lx >= 3 && lx <= 4 && lz >= 3 && lz <= 4
        const inEdge = jagged && lx >= 2 && lx <= 5 && lz >= 2 && lz <= 5 &&
          (lx === 2 || lx === 5 || lz === 2 || lz === 5) && !((lx === 2 || lx === 5) && (lz === 2 || lz === 5))
        if (inCore || inEdge) {
          isVoidHole = true
        }
      } else if (weirdRoll >= 0.56 && weirdRoll < 0.65 && !isDoorRoomCell) {
        deadZone = true
      } else if (isRoomCell && weirdRoll >= 0.44 && weirdRoll < 0.54) {
        if (lx === 2 && lz === 2) {
          hangingWallFromY = floorY + 3
        } else if (lx >= 2 && lx <= 3 && lz === 5) {
          hasFloorSlab = true
        }
      }
    }

    const lightCheck = isOpen && !hasWoodenDoor && !deadZone && lx === 4 && lz === 4

    return {
      biome,
      isWall: !isOpen,
      isVoidHole,
      hasFloorSlab,
      hasOakPlanks: false,
      hasGlassWindow: false,
      hasWoodenDoor,
      doorFacing,
      doorOpen,
      hangingWallFromY,
      ceilY,
      hasLight: lightCheck,
    }
  }

  getBiomeCached(wx, wz, cache) {
    if (!cache) return this.getBiome(wx, wz)
    const k = coordKeyInt(wx, wz)
    let b = cache.get(k)
    if (b === undefined) {
      b = this.getBiome(wx, wz)
      cache.set(k, b)
    }
    return b
  }

  _isWholePoolCell(rx, rz, biomeCache = null) {
    const ROOM = 32
    const bx = rx * ROOM
    const bz = rz * ROOM
    const midX = bx + 16
    const midZ = bz + 16
    if (this.isSpawnRoomColumn(midX, midZ)) return false
    this._ensureTechRegionsAround?.(midX, midZ)
    this._ensureArmoryRegionsAround?.(midX, midZ)

    const cacheVer = this._biomeSiteVer || 0
    if (!this._poolWholeCache || this._poolWholeCacheVer !== cacheVer) {
      this._poolWholeCache = new Map()
      this._poolWholeCacheVer = cacheVer
    }
    const cacheKey = coordKeyInt(rx, rz)
    const cached = this._poolWholeCache.get(cacheKey)
    if (cached !== undefined) return cached

    let isWhole = true
    if (this.isNearTechSite?.(midX, midZ, 18) || this.isNearArmorySite?.(midX, midZ, 18)) {
      isWhole = false
    }
    if (isWhole) {
      const edgeCoords = [-2, 0, 6, 12, 18, 25, 31, 33]
      for (let i = 0; i < edgeCoords.length; i++) {
        const c = edgeCoords[i]
        if (
          this.getBiomeCached(bx + c, bz - 2, biomeCache) !== 'pool' ||
          this.getBiomeCached(bx + c, bz + 33, biomeCache) !== 'pool' ||
          this.getBiomeCached(bx - 2, bz + c, biomeCache) !== 'pool' ||
          this.getBiomeCached(bx + 33, bz + c, biomeCache) !== 'pool'
        ) {
          isWhole = false
          break
        }
      }
    }
    if (isWhole) {
      const innerCoords = [4, 10, 16, 22, 27]
      for (let ix = 0; ix < innerCoords.length && isWhole; ix++) {
        const wx = bx + innerCoords[ix]
        for (let iz = 0; iz < innerCoords.length; iz++) {
          const wz = bz + innerCoords[iz]
          if (this.isSpawnRoomColumn(wx, wz) || this.getBiomeCached(wx, wz, biomeCache) !== 'pool') {
            isWhole = false
            break
          }
        }
      }
    }
    if (this._poolWholeCache.size > 4096) this._poolWholeCache.clear()
    this._poolWholeCache.set(cacheKey, isWhole)
    return isWhole
  }

  _getPoolEdgeMeta(ex, ez, axis, allowDeep, biomeCache = null) {
    const ROOM = 32
    const ax = axis === 'X' ? ex * ROOM + 16 : ex * ROOM + 16
    const az = axis === 'X' ? ez * ROOM + 16 : ez * ROOM + 16
    const bx = axis === 'X' ? (ex + 1) * ROOM + 16 : ex * ROOM + 16
    const bz = axis === 'X' ? ez * ROOM + 16 : (ez + 1) * ROOM + 16
    const biomeA = this.getBiomeCached(ax, az, biomeCache)
    const biomeB = this.getBiomeCached(bx, bz, biomeCache)
    const bothPool = biomeA === 'pool' && biomeB === 'pool'
    const open = !bothPool || this.hash2D(ex, ez, axis === 'X' ? 821 : 831) < 0.84

    let laneMin = 13
    let laneMax = 18
    if (bothPool) {
      const laneRoll = this.hash2D(ex, ez, axis === 'X' ? 823 : 827)
      if (laneRoll < 0.33) {
        laneMin = 7
        laneMax = 12
      } else if (laneRoll >= 0.67) {
        laneMin = 19
        laneMax = 24
      }
    }

    const tunnelRoll = this.hash2D(ex, ez, axis === 'X' ? 841 : 847)
    let tunnelMode = 'dry_gallery'
    if (tunnelRoll < 0.38) tunnelMode = 'wet_arch'
    else if (bothPool && tunnelRoll >= 0.72) tunnelMode = 'twin_culvert'

    const wholeA = bothPool && this._isWholePoolCell(ex, ez, biomeCache)
    const wholeB = bothPool && this._isWholePoolCell(axis === 'X' ? ex + 1 : ex, axis === 'Z' ? ez + 1 : ez, biomeCache)
    const submergedPass = allowDeep && wholeA && wholeB && this.hash2D(ex, ez, axis === 'X' ? 849 : 851) < 0.46
    const subLaneMin = laneMin === 13 ? 20 : 14
    const subLaneMax = subLaneMin + 3

    return {
      open,
      laneMin,
      laneMax,
      tunnelMode,
      isNarrowWetTunnel: tunnelMode === 'wet_arch',
      submergedPass,
      subLaneMin,
      subLaneMax,
    }
  }

  _getPoolRoomMeta(rx, rz, biomeCache = null) {
    const dy = this.floorOffset
    const allowDeep = dy >= 10
    const biomeDef = Registry.getBiomeDef('pool')
    const allStyles = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    const stylePool = allStyles.filter(
      (idx) => !Array.isArray(biomeDef?.enabledVariations) || biomeDef.enabledVariations.length === 0 || biomeDef.enabledVariations.includes(`style_${idx}`)
    )
    const activePool = stylePool.length > 0 ? stylePool : allStyles

    let style = 0
    if (Array.isArray(biomeDef?.enabledVariations) && biomeDef.enabledVariations.length > 0) {
      style = activePool[Math.floor(this.hash2D(rx, rz, 809) * activePool.length) % activePool.length]
    } else {
      // Weighted blend: ~36% extended tunnels / colonnade labyrinths / abyssal sinkholes, ~64% pool halls
      const r = this.hash2D(rx, rz, 809)
      if (r < 0.14) style = 10
      else if (r < 0.27) style = 11
      else if (r < 0.36) style = 12
      else style = Math.floor(this.hash2D(rx, rz, 811) * 10) % 10
    }

    const colorTheme = Math.floor(this.hash2D(rx, rz, 817) * 4) // 0=classic blue, 1=teal lagoon, 2=coral splash, 3=sunburst tropical
    const wholePool = this._isWholePoolCell(rx, rz, biomeCache)

    const edgeE = this._getPoolEdgeMeta(rx, rz, 'X', allowDeep, biomeCache)
    const edgeW = this._getPoolEdgeMeta(rx - 1, rz, 'X', allowDeep, biomeCache)
    const edgeN = this._getPoolEdgeMeta(rx, rz, 'Z', allowDeep, biomeCache)
    const edgeS = this._getPoolEdgeMeta(rx, rz - 1, 'Z', allowDeep, biomeCache)

    // Semi-rare underground pipe-layer access shafts (~23% of full pool cells)
    let pipeEntry = null
    if (allowDeep && wholePool && this.hash2D(rx, rz, 1801) < 0.23) {
      if (style === 1) {
        pipeEntry = { type: 'dive', qx: 1, qz: 0, x0: 19, x1: 21, z0: 10, z1: 12 }
      } else if (style === 4) {
        pipeEntry = { type: 'dive', qx: 1, qz: 1, x0: 19, x1: 21, z0: 19, z1: 21 }
      } else if (style === 5) {
        pipeEntry = { type: 'dive', qx: 1, qz: 0, x0: 20, x1: 22, z0: 10, z1: 12 }
      } else if (style === 6 || style === 8) {
        pipeEntry = { type: 'dive', qx: 1, qz: 1, x0: 19, x1: 21, z0: 19, z1: 21 }
      } else if (style === 12) {
        pipeEntry = { type: 'dive', qx: 0, qz: 1, x0: 10, x1: 12, z0: 19, z1: 21 }
      } else if (style === 2) {
        pipeEntry = { type: 'ladder', qx: 0, qz: 0, x0: 3, x1: 4, z0: 2, z1: 3, wallX: 2, ladderX: 3, ladderZ: 2, ladderFacing: 1 }
      } else {
        // Styles 0, 3, 7, 9, 10, 11 -> dry maintenance alcove ladder shaft in NE corner quadrant (1, 1)
        pipeEntry = { type: 'ladder', qx: 1, qz: 1, x0: 26, x1: 27, z0: 27, z1: 28, wallX: 25, ladderX: 26, ladderZ: 27, ladderFacing: 1 }
      }
    }

    return {
      dy,
      allowDeep,
      wholePool,
      style,
      colorTheme,
      edgeE,
      edgeW,
      edgeN,
      edgeS,
      pipeEntry,
    }
  }

  _evalPoolSubCell(wx, wz, rx, rz, roomMeta, biomeCache = null) {
    if (!roomMeta.allowDeep || !roomMeta.wholePool) {
      return { subActive: false }
    }
    const sx = Math.floor(wx / 16)
    const sz = Math.floor(wz / 16)
    const slx = ((wx % 16) + 16) % 16
    const slz = ((wz % 16) + 16) % 16
    const qx = sx - rx * 2
    const qz = sz - rz * 2

    const entry = roomMeta.pipeEntry
    const isEntryHere = Boolean(entry && entry.qx === qx && entry.qz === qz)

    const isSubCellValid = (cx, cz) => {
      const prx = Math.floor(cx / 2)
      const prz = Math.floor(cz / 2)
      if (prx === rx && prz === rz) return roomMeta.wholePool
      return this._isWholePoolCell(prx, prz, biomeCache)
    }

    const subEdgeEW = (cx, cz) => {
      if (!isSubCellValid(cx, cz) || !isSubCellValid(cx + 1, cz)) return false
      const spine = this.hash2D(cz, Math.floor(cx / 3), 1821) < 0.72
      const local = this.hash2D(cx, cz, 1841) < 0.58
      return spine || local
    }
    const subEdgeNS = (cx, cz) => {
      if (!isSubCellValid(cx, cz) || !isSubCellValid(cx, cz + 1)) return false
      const spine = this.hash2D(cx, Math.floor(cz / 3), 1831) < 0.72
      const local = this.hash2D(cx, cz, 1847) < 0.58
      return spine || local
    }

    // Ensure any upper entry shaft always opens into at least 2 valid adjacent underground corridors
    const hasEntryNeighbor = (cx, cz) => {
      const prx = Math.floor(cx / 2)
      const prz = Math.floor(cz / 2)
      const meta = (prx === rx && prz === rz) ? roomMeta : this._getPoolRoomMeta(prx, prz, biomeCache)
      if (!meta.pipeEntry) return false
      return meta.pipeEntry.qx === (cx - prx * 2) && meta.pipeEntry.qz === (cz - prz * 2)
    }

    let subOpenE = subEdgeEW(sx, sz)
    let subOpenW = subEdgeEW(sx - 1, sz)
    let subOpenN = subEdgeNS(sx, sz)
    let subOpenS = subEdgeNS(sx, sz - 1)

    if ((isEntryHere || hasEntryNeighbor(sx + 1, sz)) && isSubCellValid(sx + 1, sz)) subOpenE = true
    if ((isEntryHere || hasEntryNeighbor(sx - 1, sz)) && isSubCellValid(sx - 1, sz)) subOpenW = true
    if ((isEntryHere || hasEntryNeighbor(sx, sz + 1)) && isSubCellValid(sx, sz + 1)) subOpenN = true
    if ((isEntryHere || hasEntryNeighbor(sx, sz - 1)) && isSubCellValid(sx, sz - 1)) subOpenS = true

    if (!subOpenE && !subOpenW && !subOpenN && !subOpenS) {
      return { subActive: false }
    }

    const isEntryAt = (cx, cz) => {
      const prx = Math.floor(cx / 2)
      const prz = Math.floor(cz / 2)
      const meta = (prx === rx && prz === rz) ? roomMeta : this._getPoolRoomMeta(prx, prz, biomeCache)
      if (!meta.pipeEntry) return false
      return meta.pipeEntry.qx === (cx - prx * 2) && meta.pipeEntry.qz === (cz - prz * 2)
    }

    const getSubTypeAt = (cx, cz) => {
      if (isEntryAt(cx, cz)) return 'entry_hub'
      const roll = this.hash2D(cx, cz, 1853)
      if (roll < 0.28) return 'culvert_wet'
      if (roll < 0.54) return 'culvert_submerged'
      if (roll < 0.72) return 'pump_room'
      if (roll < 0.88) return 'cistern'
      return 'echo_vault'
    }

    const subType = getSubTypeAt(sx, sz)
    const neighborTypeE = subOpenE ? getSubTypeAt(sx + 1, sz) : null
    const neighborTypeW = subOpenW ? getSubTypeAt(sx - 1, sz) : null
    const neighborTypeN = subOpenN ? getSubTypeAt(sx, sz + 1) : null
    const neighborTypeS = subOpenS ? getSubTypeAt(sx, sz - 1) : null

    // Unified underground water plane at y = 5 (y = 0 solid stone bedrock everywhere)
    const subWaterY = 5
    const inDoorE = subOpenE && slx >= 14 && slz >= 6 && slz <= 9
    const inDoorW = subOpenW && slx <= 1 && slz >= 6 && slz <= 9
    const inDoorN = subOpenN && slz >= 14 && slx >= 6 && slx <= 9
    const inDoorS = subOpenS && slz <= 1 && slx >= 6 && slx <= 9
    const inSubDoor = inDoorE || inDoorW || inDoorN || inDoorS
    const activeDoorNeighborType =
      inDoorE ? neighborTypeE :
      inDoorW ? neighborTypeW :
      inDoorN ? neighborTypeN :
      inDoorS ? neighborTypeS : null
    const isOuterDoorSeam = inSubDoor && (slx === 0 || slx === 15 || slz === 0 || slz === 15)

    const inCenterPipeX = slz >= 6 && slz <= 9 && (
      (slx >= 6 && slx <= 9) ||
      (subOpenE && slx >= 6) ||
      (subOpenW && slx <= 9)
    )
    const inCenterPipeZ = slx >= 6 && slx <= 9 && (
      (slz >= 6 && slz <= 9) ||
      (subOpenN && slz >= 6) ||
      (subOpenS && slz <= 9)
    )
    const inCorridor = inCenterPipeX || inCenterPipeZ

    let subOpen = false
    let subFloorY = 4
    let subCeilY = 10
    let subIsDryDeck = false
    let subPillar = false
    let subAirPocket = false

    if (subType === 'culvert_wet') {
      subOpen = inCorridor
      subFloorY = 4 // ankle/knee water y=5
      subCeilY = 10
    } else if (subType === 'culvert_submerged') {
      subOpen = inCorridor
      subFloorY = 1 // 4 blocks of water (y=2..5)
      if (!inSubDoor && slx >= 6 && slx <= 9 && slz >= 6 && slz <= 9) {
        // Central air-pocket dome so swimmers can surface mid-pipe
        subCeilY = 9
        subAirPocket = true
      } else {
        subCeilY = 6 // dipped ceiling creates natural pressurized siphon underwater
      }
    } else if (subType === 'pump_room') {
      subCeilY = 11
      const inHall = slx >= 2 && slx <= 13 && slz >= 2 && slz <= 13
      subOpen = inHall || inSubDoor
      const onCatwalkCore = inHall && (
        (slz >= 6 && slz <= 9 && ((subOpenW && slx <= 5) || (subOpenE && slx >= 10))) ||
        (slx >= 6 && slx <= 9 && ((subOpenS && slz <= 5) || (subOpenN && slz >= 10))) ||
        ((slx === 3 || slx === 12) && slz >= 3 && slz <= 12) ||
        ((slz === 3 || slz === 12) && slx >= 3 && slx <= 12)
      )
      const onCatwalkStep = inHall && (
        ((slx === 4 || slx === 11) && (slz === 7 || slz === 8)) ||
        ((slz === 4 || slz === 11) && (slx === 7 || slx === 8))
      )
      const onDoorCatwalk = inSubDoor && activeDoorNeighborType !== 'culvert_submerged' && (
        ((inDoorE || inDoorW) && (slz === 7 || slz === 8)) ||
        ((inDoorN || inDoorS) && (slx === 7 || slx === 8))
      ) && (!isOuterDoorSeam || activeDoorNeighborType === 'pump_room' || activeDoorNeighborType === 'entry_hub')
      const onPipeStand = inHall && ((slx === 5 || slx === 10) && (slz === 5 || slz === 10))
      if (onPipeStand) {
        subOpen = false
        subPillar = true
      } else if (onCatwalkCore || onDoorCatwalk) {
        subFloorY = 5 // top solid block at y=5 -> feet walk dry at y=6
        subIsDryDeck = true
      } else if (onCatwalkStep) {
        subFloorY = 4
      } else if (inSubDoor && activeDoorNeighborType !== 'culvert_submerged') {
        subFloorY = 4
      } else {
        subFloorY = 3
      }
    } else if (subType === 'cistern') {
      subCeilY = 12
      const inHall = slx >= 2 && slx <= 13 && slz >= 2 && slz <= 13
      subOpen = inHall || inSubDoor
      const onCisternPillar = inHall && ((slx === 4 || slx === 11) && (slz === 4 || slz === 11))
      const onRimLedge = inHall && (slx === 2 || slx === 13 || slz === 2 || slz === 13) && !inSubDoor
      const onRimStep = inHall && ((slx === 3 || slx === 12 || slz === 3 || slz === 12) && (slx >= 3 && slx <= 12 && slz >= 3 && slz <= 12))
      if (onCisternPillar) {
        subOpen = false
        subPillar = true
      } else if (onRimLedge) {
        subFloorY = 5
        subIsDryDeck = true
      } else if (onRimStep && !inSubDoor) {
        subFloorY = 3
      } else {
        subFloorY = inSubDoor && activeDoorNeighborType !== 'culvert_submerged' ? 3 : 1
      }
    } else if (subType === 'echo_vault') {
      subCeilY = 11
      const inHall = slx >= 2 && slx <= 13 && slz >= 2 && slz <= 13
      subOpen = inHall || inSubDoor
      const onIsland = inHall && slx >= 6 && slx <= 9 && slz >= 6 && slz <= 9
      const onIslandStep = inHall && (
        ((slx === 5 || slx === 10) && (slz === 7 || slz === 8)) ||
        ((slz === 5 || slz === 10) && (slx === 7 || slx === 8))
      )
      const onStepRing = inHall && slx >= 4 && slx <= 11 && slz >= 4 && slz <= 11 && !onIsland
      if (onIsland) {
        subFloorY = 5
        subIsDryDeck = true
      } else if (onIslandStep) {
        subFloorY = 4
      } else if (onStepRing) {
        subFloorY = 2
      } else {
        subFloorY = 3
      }
    } else {
      // entry_hub
      subCeilY = 10
      const inHall = slx >= 2 && slx <= 13 && slz >= 2 && slz <= 13
      subOpen = inHall || inSubDoor
      if (entry?.type === 'ladder') {
        const elx0 = entry.x0 % 16
        const elx1 = entry.x1 % 16
        const elz0 = entry.z0 % 16
        const elz1 = entry.z1 % 16
        const onLanding = inHall && slx >= elx0 - 1 && slx <= elx1 + 2 && slz >= elz0 - 1 && slz <= elz1 + 1
        const bridgeMinX = Math.min(6, elx0)
        const bridgeMaxX = Math.max(9, elx1)
        const bridgeMinZ = Math.min(6, elz0)
        const bridgeMaxZ = Math.max(9, elz1)
        const onAccessPath = inHall && !inSubDoor && (
          (slx >= bridgeMinX && slx <= bridgeMaxX && slz >= 6 && slz <= 9) ||
          (slz >= bridgeMinZ && slz <= bridgeMaxZ && slx >= elx0 && slx <= elx1 + 1)
        )
        const onDoorCatwalk = inSubDoor && activeDoorNeighborType !== 'culvert_submerged' && (
          ((inDoorE || inDoorW) && (slz === 7 || slz === 8)) ||
          ((inDoorN || inDoorS) && (slx === 7 || slx === 8))
        ) && (!isOuterDoorSeam || activeDoorNeighborType === 'pump_room' || activeDoorNeighborType === 'entry_hub')
        if (onLanding || onAccessPath || onDoorCatwalk) {
          subFloorY = 5 // dry landing at y=5 under ladder
          subIsDryDeck = true
        } else {
          subFloorY = 4
        }
      } else {
        // Dive entry basin
        const onCornerRim = inHall && (slx === 2 || slx === 13) && (slz === 2 || slz === 13)
        if (onCornerRim) {
          subFloorY = 5
          subIsDryDeck = true
        } else {
          subFloorY = inSubDoor && activeDoorNeighborType !== 'culvert_submerged' ? 3 : 1
        }
      }
    }

    // Standardize doorway portal collar heights across chunk borders so adjacent sub-cells match with >= 2 blocks headroom
    if (inSubDoor && subOpen) {
      if (subType === 'culvert_submerged' || activeDoorNeighborType === 'culvert_submerged') {
        subCeilY = subType === 'culvert_submerged' ? 6 : 7
        subFloorY = Math.min(subFloorY, 2)
        subIsDryDeck = false
      } else {
        subCeilY = 9
      }
    }

    return {
      subActive: true,
      sx,
      sz,
      slx,
      slz,
      subType,
      subOpen,
      subOpenE,
      subOpenW,
      subOpenN,
      subOpenS,
      inSubDoor,
      subFloorY,
      subWaterY,
      subCeilY,
      subIsDryDeck,
      subPillar,
      subAirPocket,
    }
  }

  _evalPoolCell(wx, wz, biomeCache = null) {
    const ROOM = 32
    const rx = Math.floor(wx / ROOM)
    const rz = Math.floor(wz / ROOM)
    const rxX = ((wx % ROOM) + ROOM) % ROOM
    const rxZ = ((wz % ROOM) + ROOM) % ROOM
    const roomMeta = this._getPoolRoomMeta(rx, rz, biomeCache)
    const {
      dy,
      allowDeep,
      wholePool,
      style,
      colorTheme,
      edgeE,
      edgeW,
      edgeN,
      edgeS,
      pipeEntry,
    } = roomMeta

    const subCell = this._evalPoolSubCell(wx, wz, rx, rz, roomMeta, biomeCache)

    const isOuterE = rxX >= 30
    const isOuterW = rxX <= 1
    const isOuterN = rxZ >= 30
    const isOuterS = rxZ <= 1
    const onBorder = isOuterE || isOuterW || isOuterN || isOuterS

    const isTunnelE = isOuterE && edgeE.open && rxZ >= edgeE.laneMin && rxZ <= edgeE.laneMax
    const isTunnelW = isOuterW && edgeW.open && rxZ >= edgeW.laneMin && rxZ <= edgeW.laneMax
    const isTunnelN = isOuterN && edgeN.open && rxX >= edgeN.laneMin && rxX <= edgeN.laneMax
    const isTunnelS = isOuterS && edgeS.open && rxX >= edgeS.laneMin && rxX <= edgeS.laneMax
    const isTunnelX = isTunnelE || isTunnelW
    const isTunnelZ = isTunnelN || isTunnelS

    const isSubEdgeE = isOuterE && edgeE.submergedPass && rxZ >= edgeE.subLaneMin && rxZ <= edgeE.subLaneMax
    const isSubEdgeW = isOuterW && edgeW.submergedPass && rxZ >= edgeW.subLaneMin && rxZ <= edgeW.subLaneMax
    const isSubEdgeN = isOuterN && edgeN.submergedPass && rxX >= edgeN.subLaneMin && rxX <= edgeN.subLaneMax
    const isSubEdgeS = isOuterS && edgeS.submergedPass && rxX >= edgeS.subLaneMin && rxX <= edgeS.subLaneMax
    const isSubEdgePortal = isSubEdgeE || isSubEdgeW || isSubEdgeN || isSubEdgeS

    if (onBorder) {
      if (!isTunnelX && !isTunnelZ) {
        return {
          onBorder: true,
          rx,
          rz,
          rxX,
          rxZ,
          colorTheme,
          isTunnelX: false,
          isTunnelZ: false,
          isNarrowWetTunnel: false,
          tunnelMode: 'wall',
          sideWall: true,
          solidWall: !isSubEdgePortal,
          isSubEdgePortal,
          openDryWalkable: false,
          subCell,
        }
      }
      const edge = isTunnelE ? edgeE : isTunnelW ? edgeW : isTunnelN ? edgeN : edgeS
      const across = isTunnelX ? (rxZ - edge.laneMin) : (rxX - edge.laneMin) // 0..5
      const tunnelMode = edge.tunnelMode
      const isNarrowWetTunnel = tunnelMode === 'wet_arch'
      const isTwinCulvert = tunnelMode === 'twin_culvert'
      const sideWall = (isNarrowWetTunnel && (across === 0 || across === 5)) || (isTwinCulvert && (across === 2 || across === 3))
      const tunnelCeilY = (isNarrowWetTunnel ? 8 : isTwinCulvert ? 9 : 11) + dy
      return {
        onBorder: true,
        rx,
        rz,
        rxX,
        rxZ,
        colorTheme,
        isTunnelX,
        isTunnelZ,
        isNarrowWetTunnel,
        isTwinCulvert,
        tunnelMode,
        across,
        tunnelCeilY,
        sideWall,
        solidWall: sideWall,
        isSubEdgePortal,
        openDryWalkable: !sideWall && !isNarrowWetTunnel && !(isTwinCulvert && across <= 1) && !isSubEdgePortal,
        subCell,
      }
    }

    // Extended entrance collar (rxX/rxZ depth 2..5) so transitions feel like long vaulted tunnels
    const collarE = edgeE.open && rxX >= 26 && rxZ >= edgeE.laneMin && rxZ <= edgeE.laneMax
    const collarW = edgeW.open && rxX <= 5 && rxZ >= edgeW.laneMin && rxZ <= edgeW.laneMax
    const collarN = edgeN.open && rxZ >= 26 && rxX >= edgeN.laneMin && rxX <= edgeN.laneMax
    const collarS = edgeS.open && rxZ <= 5 && rxX >= edgeS.laneMin && rxX <= edgeS.laneMax
    const inVestibule = collarE || collarW || collarN || collarS
    const collarEdge = collarE ? edgeE : collarW ? edgeW : collarN ? edgeN : collarS ? edgeS : null
    const collarAcross = collarE || collarW
      ? (rxZ - collarEdge.laneMin)
      : collarN || collarS
        ? (rxX - collarEdge.laneMin)
        : -1
    const inVestibuleVault =
      (collarE && rxX >= 28) ||
      (collarW && rxX <= 3) ||
      (collarN && rxZ >= 28) ||
      (collarS && rxZ <= 3)

    // Submerged edge plunge alcove inside room (rxX 2..7 / 24..29) connecting underwater edge portals
    const inSubAlcoveE = edgeE.submergedPass && rxX >= 24 && rxZ >= edgeE.subLaneMin && rxZ <= edgeE.subLaneMax
    const inSubAlcoveW = edgeW.submergedPass && rxX <= 7 && rxZ >= edgeW.subLaneMin && rxZ <= edgeW.subLaneMax
    const inSubAlcoveN = edgeN.submergedPass && rxZ >= 24 && rxX >= edgeN.subLaneMin && rxX <= edgeN.subLaneMax
    const inSubAlcoveS = edgeS.submergedPass && rxZ <= 7 && rxX >= edgeS.subLaneMin && rxX <= edgeS.subLaneMax
    const inSubmergedAlcove = !inVestibule && (inSubAlcoveE || inSubAlcoveW || inSubAlcoveN || inSubAlcoveS)

    // Deep/subterranean entry shaft markers
    let isDiveShaft = false
    let isDiveRim = false
    let isLadderShaft = false
    let isLadderWall = false
    let isLadderCurb = false
    let ladderFacing = 1
    let isLadderClimbCol = false

    if (pipeEntry) {
      if (pipeEntry.type === 'dive') {
        if (rxX >= pipeEntry.x0 && rxX <= pipeEntry.x1 && rxZ >= pipeEntry.z0 && rxZ <= pipeEntry.z1) {
          isDiveShaft = true
        } else if (rxX >= pipeEntry.x0 - 1 && rxX <= pipeEntry.x1 + 1 && rxZ >= pipeEntry.z0 - 1 && rxZ <= pipeEntry.z1 + 1) {
          isDiveRim = true
        }
      } else if (pipeEntry.type === 'ladder') {
        if (rxX >= pipeEntry.x0 && rxX <= pipeEntry.x1 && rxZ >= pipeEntry.z0 && rxZ <= pipeEntry.z1) {
          isLadderShaft = true
          if (rxX === pipeEntry.ladderX && rxZ === pipeEntry.ladderZ) {
            isLadderClimbCol = true
            ladderFacing = pipeEntry.ladderFacing
          }
        } else if (rxX === pipeEntry.wallX && rxZ >= pipeEntry.z0 && rxZ <= pipeEntry.z1) {
          isLadderWall = true
        } else if (
          rxX >= pipeEntry.x0 &&
          rxX <= pipeEntry.x1 + 1 &&
          rxZ >= pipeEntry.z0 - 1 &&
          rxZ <= pipeEntry.z1 + 1
        ) {
          isLadderCurb = true
        }
      }
    }

    let roomCeilY = 15 + dy
    let solidTopY = 3 + dy
    let waterTopY = 0
    let poolFloorY = 1 + dy
    let isPool = false
    let isPillar = false
    let isPartitionWall = false
    let isArchWindowWall = false
    let isShowerBay = false
    let lockerDoor = false
    let doorFacing = 0
    let bridgeY = 0
    let waterfallLip = 0
    let forceFloorTile = null
    let forceWallTile = null
    let corridorLight = false

    const deepVal = (deepFloor, shallowFloor = 1 + dy) => (allowDeep ? deepFloor : shallowFloor)

    if (style === 0) {
      roomCeilY = 15 + dy
      const onOuterDeck = rxX <= 5 || rxX >= 26 || rxZ <= 5 || rxZ >= 26
      const onCornerDeck = rxX >= 2 && rxX <= 8 && rxZ >= 2 && rxZ <= 8
      const onCornerStairs = rxX >= 2 && rxX <= 4 && rxZ >= 9 && rxZ <= 10
      const onPillar = (rxX >= 8 && rxX <= 10 || rxX >= 21 && rxX <= 23) && (rxZ >= 8 && rxZ <= 10 || rxZ >= 21 && rxZ <= 23)
      const inInnerDeepBasin = rxX >= 10 && rxX <= 21 && rxZ >= 10 && rxZ <= 21
      if (onPillar && !inVestibule) isPillar = true
      else if (onCornerDeck && !inVestibule) solidTopY = 6 + dy
      else if (onCornerStairs && !inVestibule) solidTopY = (rxZ === 9 ? 5 : 4) + dy
      else if (!onOuterDeck) {
        isPool = true
        poolFloorY = inInnerDeepBasin ? deepVal(11) : 1 + dy
        waterTopY = 3 + dy
        if (rxX >= 14 && rxX <= 17 && !onPillar) bridgeY = ((rxZ <= 7 || rxZ >= 24) ? 4 : 5) + dy
      }
    } else if (style === 1) {
      roomCeilY = 16 + dy
      const inDeepPool = rxX >= 8 && rxX <= 24 && rxZ >= 7 && rxZ <= 24
      const inShallowStep = (rxX === 8 || rxX === 24 || rxZ === 7 || rxZ === 24)
      const onWestDeck = rxX >= 2 && rxX <= 7 && rxZ >= 5 && rxZ <= 25
      const onWestStairs = rxX >= 2 && rxX <= 5 && rxZ >= 22 && rxZ <= 25
      const onPillar = (rxX >= 9 && rxX <= 10 || rxX >= 22 && rxX <= 23) && (rxZ >= 8 && rxZ <= 9 || rxZ >= 22 && rxZ <= 23)
      if (onPillar && !inVestibule) isPillar = true
      else if (onWestDeck && !inVestibule) solidTopY = (onWestStairs ? (4 + (25 - rxZ)) : 8) + dy
      else if (inDeepPool) {
        isPool = true
        poolFloorY = inShallowStep ? 1 + dy : deepVal(8)
        waterTopY = 4 + dy
      } else {
        solidTopY = ((rxX <= 3 || rxX >= 28 || rxZ <= 3 || rxZ >= 28) ? 3 : 4) + dy
      }
    } else if (style === 2) {
      roomCeilY = 15 + dy
      const inFlood = rxX >= 4 && rxX <= 27 && rxZ >= 4 && rxZ <= 27
      const pModX = (rxX - 5) % 6
      const pModZ = (rxZ - 5) % 6
      const onGridPillar = rxX >= 5 && rxX <= 26 && rxZ >= 5 && rxZ <= 26 && (pModX === 0 || pModX === 1) && (pModZ === 0 || pModZ === 1)
      const onIsland = rxX >= 14 && rxX <= 17 && rxZ >= 14 && rxZ <= 17
      if (onGridPillar && !inVestibule) isPillar = true
      else if (onIsland) solidTopY = 4 + dy
      else if (inFlood && !inVestibule) {
        isPool = true
        poolFloorY = deepVal(12)
        waterTopY = 3 + dy
        if ((rxZ === 15 || rxZ === 16) && rxX >= 4 && rxX <= 27) bridgeY = 4 + dy
      }
    } else if (style === 3) {
      roomCeilY = (((rxX < 16) === (rxZ < 16)) ? 13 : 10) + dy
      const onDivX = rxX === 15 || rxX === 16
      const onDivZ = rxZ === 15 || rxZ === 16
      const doorOnDivX = rxZ >= 7 && rxZ <= 9 || rxZ >= 22 && rxZ <= 24
      const doorOnDivZ = rxX >= 7 && rxX <= 9 || rxX >= 22 && rxX <= 24
      if ((onDivX && !doorOnDivX) || (onDivZ && !doorOnDivZ)) isPartitionWall = true
      else {
        const qx = rxX < 15 ? rxX - 2 : rxX - 17
        const qz = rxZ < 15 ? rxZ - 2 : rxZ - 17
        const inChamberCenter = qx >= 3 && qx <= 9 && qz >= 3 && qz <= 9 && !inVestibule
        const centerPillar = (qx === 6 && qz === 6) && this.hash2D(rx * 2 + (rxX < 16 ? 0 : 1), rz * 2 + (rxZ < 16 ? 0 : 1), 853) < 0.5
        if (centerPillar) isPillar = true
        else if (inChamberCenter && !onDivX && !onDivZ) {
          isPool = true
          poolFloorY = deepVal(12)
          waterTopY = 3 + dy
        }
      }
    } else if (style === 4) {
      roomCeilY = 16 + dy
      const onMezz = (rxZ >= 2 && rxZ <= 7 && rxX >= 2 && rxX <= 26) && !inVestibule
      const onMezzStair = rxZ >= 3 && rxZ <= 6 && rxX >= 25 && rxX <= 28 && !inVestibule
      const inBigPool = rxX >= 5 && rxX <= 24 && rxZ >= 9 && rxZ <= 26 && !inVestibule
      const inDeepCore = rxX >= 7 && rxX <= 22 && rxZ >= 11 && rxZ <= 24
      const onPillar = (rxX === 7 || rxX === 8 || rxX === 22 || rxX === 23) && (rxZ === 11 || rxZ === 12 || rxZ === 24 || rxZ === 25)
      if (onPillar && !inVestibule) isPillar = true
      else if (onMezzStair) solidTopY = 3 + dy + Math.max(0, 28 - rxX)
      else if (onMezz) solidTopY = 7 + dy
      else if (inBigPool) {
        isPool = true
        poolFloorY = inDeepCore ? deepVal(9) : 1 + dy
        waterTopY = 3 + dy
      }
    } else if (style === 5) {
      // High-Dive Plunge Natatorium: 2-tier diving tower + 15-block-deep plunge tank
      roomCeilY = 17 + dy
      const inPlunge = rxX >= 9 && rxX <= 26 && rxZ >= 6 && rxZ <= 25 && !inVestibule
      const inAbyssTank = rxX >= 11 && rxX <= 24 && rxZ >= 8 && rxZ <= 23
      const onLowerTower = rxX >= 3 && rxX <= 8 && rxZ >= 6 && rxZ <= 12 && !inVestibule
      const onHighTower = rxX >= 3 && rxX <= 8 && rxZ >= 19 && rxZ <= 25 && !inVestibule
      const onLowerStair = rxX >= 4 && rxX <= 6 && rxZ >= 4 && rxZ <= 5 && !inVestibule
      const onHighStair = rxX >= 4 && rxX <= 6 && rxZ >= 13 && rxZ <= 18 && !inVestibule
      const onTowerPillar = (rxX === 3 && (rxZ === 6 || rxZ === 12 || rxZ === 19 || rxZ === 25))
      if (onTowerPillar && !inVestibule) isPillar = true
      else if (onHighTower) solidTopY = 8 + dy
      else if (onHighStair) solidTopY = 5 + dy + Math.min(3, Math.floor((rxZ - 12) / 2))
      else if (onLowerTower) solidTopY = 5 + dy
      else if (onLowerStair) solidTopY = 3 + dy + (rxZ - 3)
      else if (inPlunge) {
        isPool = true
        poolFloorY = inAbyssTank ? deepVal(5) : 1 + dy
        waterTopY = 3 + dy
        if ((rxZ === 10 || rxZ === 15 || rxZ === 20) && rxX >= 11 && rxX <= 24) forceFloorTile = 'teal'
      }
    } else if (style === 6) {
      // Twin Racing Water Slides & Deep Plunge Court
      roomCeilY = 17 + dy
      const onLaunchTower = rxX >= 3 && rxX <= 8 && rxZ >= 9 && rxZ <= 22 && !inVestibule
      const onSouthStair = rxX >= 3 && rxX <= 6 && rxZ >= 4 && rxZ <= 8 && !inVestibule
      const onNorthStair = rxX >= 3 && rxX <= 6 && rxZ >= 23 && rxZ <= 27 && !inVestibule
      const inPlungePool = rxX >= 9 && rxX <= 26 && rxZ >= 6 && rxZ <= 25 && !inVestibule
      const inDeepZone = rxX >= 15 && rxX <= 24 && rxZ >= 8 && rxZ <= 23
      const onCornerPillar = (rxX === 10 || rxX === 25) && (rxZ === 7 || rxZ === 24)
      if (onCornerPillar && !inVestibule) isPillar = true
      else if (onLaunchTower) solidTopY = 8 + dy
      else if (onSouthStair) solidTopY = 3 + dy + (rxZ - 3)
      else if (onNorthStair) solidTopY = 3 + dy + (28 - rxZ)
      else if (inPlungePool) {
        isPool = true
        poolFloorY = inDeepZone ? deepVal(8) : 1 + dy
        waterTopY = 3 + dy
        if ((rxZ === 12 || rxZ === 19) && rxX >= 17 && rxX <= 24) forceFloorTile = 'yellow'
      }
    } else if (style === 7) {
      // Deep Lazy River Loop & Central Cabana Island
      roomCeilY = 15 + dy
      const inOuterBox = rxX >= 5 && rxX <= 26 && rxZ >= 5 && rxZ <= 26
      const inIslandBox = rxX >= 11 && rxX <= 20 && rxZ >= 11 && rxZ <= 20
      const onBridgeW = rxX >= 5 && rxX <= 10 && (rxZ === 15 || rxZ === 16)
      const onBridgeE = rxX >= 21 && rxX <= 26 && (rxZ === 15 || rxZ === 16)
      const onIslandPillar = (rxX === 12 || rxX === 19) && (rxZ === 12 || rxZ === 19)
      if (onIslandPillar) isPillar = true
      else if (inIslandBox) {
        solidTopY = 4 + dy
        if (rxX === 11 || rxX === 20 || rxZ === 11 || rxZ === 20) forceFloorTile = 'teal'
      } else if (inOuterBox && !inVestibule) {
        isPool = true
        poolFloorY = deepVal(13)
        waterTopY = 3 + dy
        if (onBridgeW || onBridgeE) {
          bridgeY = ((rxX === 5 || rxX === 10 || rxX === 21 || rxX === 26) ? 4 : 5) + dy
        }
      }
    } else if (style === 8) {
      // Cascading Waterfall Terraces & Deep Spa Grotto
      roomCeilY = 16 + dy
      const inUpperBasin = rxX >= 5 && rxX <= 11 && rxZ >= 5 && rxZ <= 11 && !inVestibule
      const onUpperRim = rxX >= 4 && rxX <= 12 && rxZ >= 4 && rxZ <= 12 && !inUpperBasin && !inVestibule
      const inMidBasin = rxX >= 13 && rxX <= 20 && rxZ >= 5 && rxZ <= 14 && !inVestibule
      const onMidRim = rxX >= 12 && rxX <= 21 && rxZ >= 4 && rxZ <= 15 && !inMidBasin && !onUpperRim && !inUpperBasin && !inVestibule
      const inLowerBasin = rxX >= 6 && rxX <= 26 && rxZ >= 16 && rxZ <= 26 && !inVestibule
      const inDeepGrotto = rxX >= 15 && rxX <= 24 && rxZ >= 17 && rxZ <= 24
      const onPillar = (rxX === 4 && rxZ === 4) || (rxX === 25 && rxZ === 6) || (rxX === 6 && rxZ === 26) || (rxX === 26 && rxZ === 26)
      if (onPillar && !inVestibule) isPillar = true
      else if (onUpperRim) {
        if (rxX === 12 && rxZ >= 7 && rxZ <= 9) {
          waterfallLip = 1
          solidTopY = 5 + dy
          forceWallTile = 'coral'
        } else {
          solidTopY = 7 + dy
          forceFloorTile = 'coral'
        }
      } else if (inUpperBasin) {
        isPool = true; poolFloorY = 4 + dy; waterTopY = 6 + dy
        forceFloorTile = 'coral'
      } else if (onMidRim) {
        if (rxZ === 15 && rxX >= 15 && rxX <= 18) {
          waterfallLip = 2
          solidTopY = 3 + dy
          forceWallTile = 'teal'
        } else {
          solidTopY = 5 + dy
          forceFloorTile = 'teal'
        }
      } else if (inMidBasin) {
        isPool = true; poolFloorY = 2 + dy; waterTopY = 4 + dy
        forceFloorTile = 'teal'
      } else if (inLowerBasin) {
        isPool = true
        poolFloorY = inDeepGrotto ? deepVal(9) : 1 + dy
        waterTopY = 3 + dy
      }
    } else if (style === 9) {
      // Indoor Water Park Locker Room, Shower Bays & Wading Court
      roomCeilY = 13 + dy
      const inWading = rxX >= 11 && rxX <= 20 && rxZ >= 9 && rxZ <= 22 && !inVestibule
      const onWestWall = (rxX === 7 && ((rxZ >= 4 && rxZ <= 10) || (rxZ >= 21 && rxZ <= 27))) ||
        ((rxZ === 4 || rxZ === 10 || rxZ === 21 || rxZ === 27) && rxX >= 2 && rxX <= 7)
      const westDoor = rxX === 7 && (rxZ === 7 || rxZ === 24)
      const onEastDivider = rxX >= 25 && rxX <= 29 && (rxZ === 5 || rxZ === 8 || rxZ === 11 || rxZ === 20 || rxZ === 23 || rxZ === 26)
      const inEastShower = rxX >= 26 && rxX <= 28 && ((rxZ >= 6 && rxZ <= 7) || (rxZ >= 9 && rxZ <= 10) || (rxZ >= 21 && rxZ <= 22) || (rxZ >= 24 && rxZ <= 25))
      if (westDoor) {
        lockerDoor = true
        doorFacing = 1
      } else if (onWestWall || onEastDivider) {
        isPartitionWall = true
      } else if (inEastShower) {
        isShowerBay = true
        forceFloorTile = 'teal'
      } else if (inWading) {
        isPool = true; poolFloorY = 2 + dy; waterTopY = 3 + dy
        if ((rxX + rxZ) % 4 === 0) forceFloorTile = 'teal'
      }
    } else if (style === 10) {
      // Style 10: Winding Arched Aqueduct & Blind Pool Overlook (long twisting corridors around an inner deep atrium)
      const inSouthSpine = rxZ >= 4 && rxZ <= 8 && rxX >= 3 && rxX <= 23
      const inEastLeg = rxX >= 19 && rxX <= 23 && rxZ >= 4 && rxZ <= 26
      const inNorthBranch = rxZ >= 22 && rxZ <= 26 && rxX >= 7 && rxX <= 23
      const inWestCross = rxX >= 7 && rxX <= 10 && rxZ >= 8 && rxZ <= 26
      const inDoorCollector =
        (edgeW.open && rxX <= 4 && rxZ >= 4 && rxZ <= 26) ||
        (edgeE.open && rxX >= 26 && rxZ >= 4 && rxZ <= 26) ||
        (edgeS.open && rxZ <= 4 && rxX >= 4 && rxX <= 26) ||
        (edgeN.open && rxZ >= 26 && rxX >= 4 && rxX <= 26)
      const inLadderCorner = pipeEntry?.type === 'ladder' && rxX >= 24 && rxX <= 29 && rxZ >= 22 && rxZ <= 29
      const inAtriumPool = rxX >= 12 && rxX <= 17 && rxZ >= 10 && rxZ <= 20
      const onAtriumWindowWall =
        ((rxX === 11 || rxX === 18) && rxZ >= 10 && rxZ <= 20) ||
        ((rxZ === 9 || rxZ === 21) && rxX >= 11 && rxX <= 18)
      const onWindowGap = ((rxX === 11 || rxX === 18) && (rxZ === 12 || rxZ === 13 || rxZ === 17 || rxZ === 18)) ||
        ((rxZ === 9 || rxZ === 21) && (rxX === 14 || rxX === 15))
      const inWalk = inSouthSpine || inEastLeg || inNorthBranch || inWestCross || inDoorCollector || inLadderCorner || inVestibule

      if (inAtriumPool) {
        roomCeilY = 16 + dy
        isPool = true
        poolFloorY = deepVal(9)
        waterTopY = 3 + dy
      } else if (onAtriumWindowWall && !inWalk) {
        roomCeilY = 13 + dy
        if (onWindowGap) isArchWindowWall = true
        else isPartitionWall = true
      } else if (inWalk) {
        roomCeilY = 10 + dy
        const isRibPillar = !inVestibule && (
          ((rxX === 19 || rxX === 23) && (rxZ % 4 === 0)) ||
          ((rxZ === 4 || rxZ === 8 || rxZ === 22 || rxZ === 26) && (rxX % 4 === 0))
        )
        const isHalfFloodChannel = !inVestibule && (
          (inEastLeg && (rxX === 20 || rxX === 21) && rxZ >= 7 && rxZ <= 23) ||
          (inNorthBranch && (rxZ === 23 || rxZ === 24) && rxX >= 9 && rxX <= 19)
        )
        if (isRibPillar && !inLadderCorner) {
          isPillar = true
        } else if (isHalfFloodChannel) {
          isPool = true
          poolFloorY = 2 + dy
          waterTopY = 3 + dy
          forceFloorTile = 'teal'
        } else {
          solidTopY = 3 + dy
          corridorLight = (rxX % 5 === 1 && (rxZ === 6 || rxZ === 24)) || ((rxX === 21 || rxX === 8) && rxZ % 5 === 1)
        }
      } else {
        isPartitionWall = true
        roomCeilY = 10 + dy
      }
    } else if (style === 11) {
      // Style 11: Labyrinthine Flooded Colonnade & Step-Well Maze (broken sightlines, deep colonnade + zig-zag bridge)
      roomCeilY = 15 + dy
      const inInnerBasin = rxX >= 8 && rxX <= 23 && rxZ >= 8 && rxZ <= 23
      const onScreenWall =
        ((rxX === 7 || rxX === 24) && rxZ >= 7 && rxZ <= 24) ||
        ((rxZ === 7 || rxZ === 24) && rxX >= 7 && rxX <= 24)
      const screenDoor =
        (rxX === 7 && rxZ >= 10 && rxZ <= 12) ||
        (rxX === 24 && rxZ >= 19 && rxZ <= 21) ||
        (rxZ === 7 && rxX >= 19 && rxX <= 21) ||
        (rxZ === 24 && rxX >= 10 && rxX <= 12)
      const onColonnadePillar = inInnerBasin && ((rxX === 11 || rxX === 15 || rxX === 19) && (rxZ === 11 || rxZ === 15 || rxZ === 19)) && !(rxX === 15 && rxZ === 15)
      const onZigBridge = inInnerBasin && (
        (rxZ >= 11 && rxZ <= 12 && rxX >= 8 && rxX <= 16) ||
        (rxX >= 15 && rxX <= 16 && rxZ >= 12 && rxZ <= 20) ||
        (rxZ >= 19 && rxZ <= 20 && rxX >= 16 && rxX <= 23)
      )
      const onCenterBaffle = !inInnerBasin && !inVestibule && (
        (rxX === 4 && rxZ >= 12 && rxZ <= 19) ||
        (rxX === 27 && rxZ >= 12 && rxZ <= 19)
      )
      const onOuterWaterChannel = !inInnerBasin && !onScreenWall && !inVestibule && !(pipeEntry?.type === 'ladder' && rxX >= 25 && rxZ >= 25) && (
        (rxZ >= 3 && rxZ <= 5 && rxX >= 11 && rxX <= 20) ||
        (rxZ >= 26 && rxZ <= 28 && rxX >= 11 && rxX <= 20)
      )

      if (onScreenWall && !screenDoor && !inVestibule) {
        isPartitionWall = true
      } else if (onColonnadePillar || onCenterBaffle) {
        isPillar = true
      } else if (inInnerBasin) {
        isPool = true
        poolFloorY = deepVal(9)
        waterTopY = 3 + dy
        if (onZigBridge) bridgeY = 4 + dy
      } else if (onOuterWaterChannel) {
        isPool = true
        poolFloorY = 1 + dy
        waterTopY = 3 + dy
        forceFloorTile = 'teal'
      } else if (screenDoor) {
        roomCeilY = 8 + dy
      }
    } else {
      // Style 12: Abyssal Sinkhole & Spiral Descent Gallery
      roomCeilY = 17 + dy
      const inOuterRim = rxX >= 6 && rxX <= 25 && rxZ >= 6 && rxZ <= 25
      const inDeepCrater = rxX >= 9 && rxX <= 22 && rxZ >= 9 && rxZ <= 22
      const inAbyssCore = rxX >= 11 && rxX <= 20 && rxZ >= 11 && rxZ <= 20
      const onCornerCol = ((rxX === 6 || rxX === 25) && (rxZ === 6 || rxZ === 25))
      const onOverlookSpur = (rxX === 15 || rxX === 16) && ((rxZ >= 6 && rxZ <= 9) || (rxZ >= 22 && rxZ <= 25))
      if (onCornerCol && !inVestibule) {
        isPillar = true
      } else if (onOverlookSpur) {
        solidTopY = 4 + dy
        forceFloorTile = 'teal'
      } else if (inAbyssCore) {
        isPool = true
        poolFloorY = deepVal(4)
        waterTopY = 3 + dy
      } else if (inDeepCrater) {
        isPool = true
        poolFloorY = deepVal(8)
        waterTopY = 3 + dy
        forceFloorTile = 'teal'
      } else if (inOuterRim && !inVestibule) {
        isPool = true
        poolFloorY = 1 + dy
        waterTopY = 3 + dy
      }
    }

    // Apply submerged side-pool alcove near border portals (carving cleanly through partitions so underwater portals connect)
    if (inSubmergedAlcove && !isDiveShaft && !isDiveRim && !isLadderShaft && !isLadderWall && !isShowerBay) {
      isPillar = false
      isPartitionWall = false
      isArchWindowWall = false
      isPool = true
      poolFloorY = Math.min(poolFloorY, deepVal(11))
      waterTopY = Math.max(waterTopY, 3 + dy)
      bridgeY = 0
    }

    // Apply safety ladder maintenance hatch (2x2 pit + flush walk-off backing wall + flush metal apron)
    if (isLadderShaft) {
      isPool = false
      isPillar = false
      isPartitionWall = false
      bridgeY = 0
      solidTopY = 3 + dy
    } else if (isLadderWall) {
      isPool = false
      isPillar = false
      isPartitionWall = false
      bridgeY = 0
      solidTopY = 3 + dy
      forceFloorTile = 'rusted_metal'
    } else if (isLadderCurb) {
      isPool = false
      isPillar = false
      isPartitionWall = false
      bridgeY = 0
      solidTopY = 3 + dy
      forceFloorTile = 'rusted_metal'
    }

    // Keep upper pool floor cleanly above any active underground room/tunnel ceiling (unless dive shaft drops straight through!)
    if (isPool && subCell.subActive && !isDiveShaft) {
      const minClearPoolFloor = subCell.subCeilY + 1
      if (poolFloorY < minClearPoolFloor) {
        poolFloorY = Math.min(minClearPoolFloor, waterTopY - 2)
      }
    }
    if (isDiveShaft && subCell.subActive) {
      isPool = true
      isPillar = false
      isPartitionWall = false
      bridgeY = 0
      poolFloorY = subCell.subFloorY
      waterTopY = Math.max(waterTopY, 3 + dy)
    }

    let slideSpec = null
    let slideSpec2 = null
    if (style === 1 && rxX >= 7 && rxX <= 13 && rxZ >= 13 && rxZ <= 18) {
      slideSpec = { t: rxX - 8, across: rxZ - 14, topBaseY: 8 + dy, maxT: 5, color: 'blue' }
    } else if (style === 4 && rxZ >= 6 && rxZ <= 12 && rxX >= 13 && rxX <= 18) {
      slideSpec = { t: rxZ - 7, across: rxX - 14, topBaseY: 7 + dy, maxT: 5, color: 'blue' }
    } else if (style === 0 && this.hash2D(rx, rz, 861) < 0.60 && rxX >= 7 && rxX <= 12 && rxZ >= 5 && rxZ <= 8) {
      slideSpec = { t: rxX - 8, across: rxZ - 6, topBaseY: 6 + dy, maxT: 4, color: 'teal' }
    } else if (style === 6) {
      if (rxX >= 7 && rxX <= 15 && rxZ >= 10 && rxZ <= 13) {
        slideSpec = { t: rxX - 8, across: rxZ - 11, topBaseY: 8 + dy, maxT: 6, color: 'coral', railColor: 'pink_concrete' }
      }
      if (rxX >= 7 && rxX <= 15 && rxZ >= 17 && rxZ <= 20) {
        slideSpec2 = { t: rxX - 8, across: rxZ - 18, topBaseY: 8 + dy, maxT: 6, color: 'yellow', railColor: 'blue_concrete' }
      }
    }

    // Apply extended border entrance collar ceiling/side framing
    if (inVestibule && collarEdge) {
      isPillar = false
      isPartitionWall = false
      isArchWindowWall = false
      isPool = collarEdge.tunnelMode === 'wet_arch' || (collarEdge.tunnelMode === 'twin_culvert' && collarAcross <= 1)
      if (isPool) {
        poolFloorY = 1 + dy
        waterTopY = 3 + dy
      } else {
        solidTopY = 3 + dy
      }
      if (inVestibuleVault) {
        if ((collarEdge.tunnelMode === 'wet_arch' && (collarAcross === 0 || collarAcross === 5)) ||
            (collarEdge.tunnelMode === 'twin_culvert' && (collarAcross === 2 || collarAcross === 3))) {
          isPartitionWall = true
        } else {
          roomCeilY = Math.min(roomCeilY, (collarEdge.tunnelMode === 'wet_arch' ? 8 : collarEdge.tunnelMode === 'twin_culvert' ? 9 : 11) + dy)
        }
      }
    }

    const solidWall = isPartitionWall || isPillar
    return {
      onBorder: false,
      rx,
      rz,
      rxX,
      rxZ,
      style,
      colorTheme,
      inVestibule,
      inVestibuleVault,
      corridorLight,
      roomCeilY,
      solidTopY,
      waterTopY,
      poolFloorY,
      isPool,
      isPillar,
      isPartitionWall,
      isArchWindowWall,
      isShowerBay,
      lockerDoor,
      doorFacing,
      bridgeY,
      waterfallLip,
      forceFloorTile,
      forceWallTile,
      slideSpec,
      slideSpec2,
      solidWall,
      isDiveShaft,
      isDiveRim,
      isLadderShaft,
      isLadderWall,
      isLadderCurb,
      isLadderClimbCol,
      ladderFacing,
      isSubmergedAlcove: inSubmergedAlcove,
      subCell,
      openDryWalkable: !solidWall && !isPool && !isArchWindowWall && !isShowerBay && !lockerDoor && !waterfallLip &&
        !isDiveShaft && !isDiveRim && !isLadderShaft && !isLadderWall && !isLadderCurb && !inSubmergedAlcove &&
        solidTopY === 3 + dy && !slideSpec && !slideSpec2,
    }
  }

  // Deterministic Poolrooms & Indoor Water Park generator (deep pools, long winding aqueducts, submerged arches & underground pipe network)
  generatePoolColumn(chunk, lx, lz, wx, wz, ids, biomeCache = null) {
    const biomeDef = Registry.getBiomeDef('pool')
    const resolveBlk = (idStr, fallback) => {
      if (!idStr) return fallback
      const n = Registry.getBlockNum(idStr)
      return n > 0 ? n : fallback
    }
    const stoneId = ids.stoneId
    const whiteTileId = resolveBlk(biomeDef?.floorBlock, ids.whiteTileId)
    const wallTileId = resolveBlk(biomeDef?.wallBlock, ids.whiteTileId)
    const ceilTileId = resolveBlk(biomeDef?.ceilingBlock, ids.whiteTileId)
    const blueTileId = resolveBlk(biomeDef?.trimBlock, ids.blueTileId)
    const tealTileId = ids.tealTileId || blueTileId
    const coralTileId = ids.coralTileId || blueTileId
    const yellowTileId = ids.yellowTileId || blueTileId
    const pillarId = resolveBlk(biomeDef?.pillarBlock, ids.pillarId)
    const waterId = resolveBlk(biomeDef?.fluidBlock, ids.waterId)
    const flashLightId = resolveBlk(biomeDef?.lightBlock, ids.lightId)
    const poolLightId = ids.poolLightId || flashLightId
    const pinkConcreteId = ids.pinkConcreteId || coralTileId
    const blueConcreteId = ids.blueConcreteId || blueTileId
    const woodenDoorId = ids.woodenDoorId || 0
    const rustedMetalId = ids.rustedMetalId || pillarId
    const pipeId = ids.pipeId || 0
    const ladderId = ids.ladderId || 0
    const chestId = ids.chestId || 0
    const waterCoolerId = ids.waterCoolerId || 0
    const vendingMachineId = ids.vendingMachineId || 0
    const lifebuoyId = ids.lifebuoyId || 0

    const tileByName = (key) => {
      if (key === 'teal') return tealTileId
      if (key === 'coral') return coralTileId
      if (key === 'yellow') return yellowTileId
      if (key === 'blue') return blueTileId
      if (key === 'rusted_metal') return rustedMetalId
      return whiteTileId
    }

    const dy = this.floorOffset
    const allowDeep = dy >= 10
    const roofTopY = this.roofTopY
    const cell = this._evalPoolCell(wx, wz, biomeCache)
    const themeTileId =
      cell.colorTheme === 1 ? tealTileId :
      cell.colorTheme === 2 ? coralTileId :
      cell.colorTheme === 3 ? yellowTileId :
      blueTileId
    const accentTrimId =
      cell.colorTheme === 1 ? blueTileId :
      cell.colorTheme === 2 ? tealTileId :
      cell.colorTheme === 3 ? tealTileId :
      blueTileId
    const activeLightId = (cell.colorTheme !== 0 || cell.style >= 5) ? poolLightId : flashLightId

    const sub = cell.subCell
    const hasSub = Boolean(sub && sub.subActive)
    // Top Y of stone-or-underground stack before upper pool layer builds up
    const upperBaseBottomY = hasSub ? (sub.subCeilY + 1) : (cell.isPool ? Math.min(dy + 1, cell.poolFloorY) : (dy + 1))

    // 1. Bedrock & Optional Underground Pipe / Cistern Layer (y = 0 .. upperBaseBottomY - 1)
    chunk.setLocal(lx, 0, lz, stoneId)
    if (!hasSub) {
      for (let y = 1; y <= dy; y++) {
        chunk.setLocal(lx, y, lz, (allowDeep || y >= upperBaseBottomY) ? whiteTileId : stoneId)
      }
    } else {
      const { slx, slz, subType, subOpen, subFloorY, subWaterY, subCeilY, subIsDryDeck, subPillar, subAirPocket, subOpenE, subOpenW, subOpenN, subOpenS } = sub
      const subRoomSalt = (sub.sx * 73856093) ^ (sub.sz * 19349663)

      if (!subOpen) {
        // Solid underground structural tile / rusted_metal ribbed wall
        for (let y = 1; y <= subCeilY; y++) {
          let blk = stoneId
          if (subPillar) {
            blk = (y === subFloorY || y === subCeilY) ? rustedMetalId : pillarId
          } else {
            const isRib = (slx % 4 === 0) || (slz % 4 === 0)
            if (y === 1 || y === subCeilY) blk = whiteTileId
            else if (y === 5 || y === subCeilY - 1) blk = tealTileId
            else if (isRib && (y === 6 || y === 7)) blk = rustedMetalId
            else blk = whiteTileId
          }
          chunk.setLocal(lx, y, lz, blk)
        }
      } else {
        // Floor layers up to subFloorY
        for (let y = 1; y < subFloorY; y++) {
          chunk.setLocal(lx, y, lz, y === 1 ? whiteTileId : tealTileId)
        }
        let subBottomBlk = whiteTileId
        if (subIsDryDeck) {
          subBottomBlk = (slx === 3 || slx === 12 || slz === 3 || slz === 12) ? rustedMetalId : whiteTileId
        } else if (subType === 'culvert_submerged' && slx >= 6 && slx <= 9 && slz >= 6 && slz <= 9 && ((slx + slz) & 1) === 0) {
          subBottomBlk = poolLightId
        } else if (subType === 'cistern' && ((slx === 6 || slx === 9) && (slz === 6 || slz === 9))) {
          subBottomBlk = poolLightId
        } else if (subType === 'echo_vault' && (slx === 5 || slx === 10) && (slz === 5 || slz === 10)) {
          subBottomBlk = poolLightId
        } else if (subType === 'culvert_wet' && ((slx + slz) % 4 === 0)) {
          subBottomBlk = tealTileId
        } else if (subType === 'pump_room') {
          subBottomBlk = rustedMetalId
        } else {
          subBottomBlk = (slx === 2 || slx === 13 || slz === 2 || slz === 13) ? blueTileId : whiteTileId
        }
        chunk.setLocal(lx, subFloorY, lz, subBottomBlk)

        // Water fill up to unified subWaterY (= 5) when floor < subWaterY
        if (!subIsDryDeck && subFloorY < subWaterY) {
          for (let y = subFloorY + 1; y <= subWaterY; y++) {
            chunk.setLocal(lx, y, lz, waterId)
            chunk.setFluidLocal(lx, y, lz, 0)
          }
        }

        // Ceiling cap at subCeilY
        const isSubLight =
          subAirPocket && (slx === 7 || slx === 8) && (slz === 7 || slz === 8)
            ? true
            : (slx === 7 || slx === 8) && (slz === 7 || slz === 8) ||
              ((slx === 3 || slx === 12) && (slz === 3 || slz === 12) && subType !== 'culvert_wet' && subType !== 'culvert_submerged') ||
              ((subOpenE && slx === 14 || subOpenW && slx === 1) && slz === 7) ||
              ((subOpenN && slz === 14 || subOpenS && slz === 1) && slx === 7)
        const ceilMat = isSubLight ? poolLightId : (subType === 'pump_room' && ((slx + slz) & 3) === 0 ? rustedMetalId : whiteTileId)
        chunk.setLocal(lx, subCeilY, lz, ceilMat)

        // Overhead & side pipes inside underground rooms & culverts (terminate cleanly at bulkhead doorway collars)
        if (pipeId > 0 && !cell.isDiveShaft && !cell.isLadderShaft && !sub.inSubDoor) {
          if (subType === 'culvert_wet') {
            const onPipeEW = (slz === 6 || slz === 9) && ((subOpenE && slx >= 6 && slx <= 13) || (subOpenW && slx >= 2 && slx <= 9))
            const onPipeNS = (slx === 6 || slx === 9) && ((subOpenN && slz >= 6 && slz <= 13) || (subOpenS && slz >= 2 && slz <= 9))
            if (onPipeEW && !isSubLight) {
              chunk.setLocal(lx, subCeilY - 1, lz, pipeId)
              chunk.setMetaLocal(lx, subCeilY - 1, lz, 1)
            } else if (onPipeNS && !isSubLight) {
              chunk.setLocal(lx, subCeilY - 1, lz, pipeId)
              chunk.setMetaLocal(lx, subCeilY - 1, lz, 2)
            }
          } else if (subType === 'pump_room') {
            if ((slx === 4 || slx === 11) && (slz === 4 || slz === 11)) {
              for (let y = subFloorY + 1; y < subCeilY; y++) {
                chunk.setLocal(lx, y, lz, y === 7 ? rustedMetalId : pipeId)
                chunk.setMetaLocal(lx, y, lz, 0)
              }
            } else if ((slz === 4 || slz === 11) && slx > 4 && slx < 11) {
              chunk.setLocal(lx, subCeilY - 2, lz, pipeId)
              chunk.setMetaLocal(lx, subCeilY - 2, lz, 1)
            }
          } else if (subType === 'echo_vault' && (slx === 7 || slz === 7) && (slx >= 3 && slx <= 12) && (slz >= 3 && slz <= 12) && !(slx >= 6 && slx <= 9 && slz >= 6 && slz <= 9)) {
            chunk.setLocal(lx, subCeilY - 1, lz, pipeId)
            chunk.setMetaLocal(lx, subCeilY - 1, lz, slz === 7 ? 1 : 2)
          }
        }

        // Subterranean props & loot caches in dry stations / pedestals (placed directly so workers populate too)
        if (subType === 'pump_room' && subIsDryDeck) {
          if (slx === 3 && slz === 12 && chestId > 0) {
            chunk.setLocal(lx, subFloorY + 1, lz, chestId)
            chunk.setMetaLocal(lx, subFloorY + 1, lz, 2)
            this.seedContainerFromLootTable('office_chest', wx, subFloorY + 1, wz, subRoomSalt + 17)
          } else if (slx === 12 && slz === 3 && waterCoolerId > 0) {
            chunk.setLocal(lx, subFloorY + 1, lz, waterCoolerId)
            chunk.setMetaLocal(lx, subFloorY + 1, lz, 0)
          } else if (slx === 12 && slz === 12 && vendingMachineId > 0 && (this.hash2D(sub.sx, sub.sz, 1871) < 0.45)) {
            chunk.setLocal(lx, subFloorY + 1, lz, vendingMachineId)
            chunk.setMetaLocal(lx, subFloorY + 1, lz, 2)
            chunk.setLocal(lx, subFloorY + 2, lz, vendingMachineId)
            chunk.setMetaLocal(lx, subFloorY + 2, lz, 2 | 8)
          }
        } else if (subType === 'echo_vault' && subIsDryDeck) {
          if (slx === 7 && slz === 7 && chestId > 0) {
            chunk.setLocal(lx, subFloorY + 1, lz, chestId)
            chunk.setMetaLocal(lx, subFloorY + 1, lz, 0)
            this.seedContainerFromLootTable('office_chest', wx, subFloorY + 1, wz, subRoomSalt + 29)
          } else if (slx === 8 && slz === 8 && lifebuoyId > 0) {
            chunk.setLocal(lx, subFloorY + 1, lz, lifebuoyId)
            chunk.setMetaLocal(lx, subFloorY + 1, lz, 4)
          }
        } else if (subType === 'entry_hub' && subIsDryDeck && slx === 12 && slz === 12 && waterCoolerId > 0) {
          chunk.setLocal(lx, subFloorY + 1, lz, waterCoolerId)
          chunk.setMetaLocal(lx, subFloorY + 1, lz, 1)
        }
      }

      // Fill any buffer slab between subCeilY + 1 and dy with whiteTileId (or stoneId below upper solid)
      for (let y = subCeilY + 1; y <= dy; y++) {
        chunk.setLocal(lx, y, lz, whiteTileId)
      }
    }

    const { rxX, rxZ } = cell

    // 2. Border Columns & Submerged Edge Arches
    if (cell.onBorder) {
      const subMinY = Math.max(13, hasSub ? sub.subCeilY + 1 : 13)
      const subMaxY = 17
      const carveSubPortal = cell.isSubEdgePortal && allowDeep
      const setBorderBlock = (y, blk) => {
        if (carveSubPortal && y >= subMinY && y <= subMaxY) {
          if (y === subMinY) {
            chunk.setLocal(lx, y, lz, (rxX === 0 || rxX === 31 || rxZ === 0 || rxZ === 31) ? poolLightId : tealTileId)
          } else if (y === subMaxY) {
            chunk.setLocal(lx, y, lz, tealTileId)
          } else {
            chunk.setLocal(lx, y, lz, waterId)
            chunk.setFluidLocal(lx, y, lz, 0)
          }
          return
        }
        chunk.setLocal(lx, y, lz, blk)
      }

      if (carveSubPortal) {
        for (let y = Math.max(subMinY, hasSub ? sub.subCeilY + 1 : 1); y <= dy; y++) {
          setBorderBlock(y, whiteTileId)
        }
      }

      if (cell.isTunnelX || cell.isTunnelZ) {
        const { isTunnelX, isNarrowWetTunnel, isTwinCulvert, across, tunnelCeilY, sideWall } = cell
        if (sideWall) {
          for (let y = 1 + dy; y <= roofTopY; y++) {
            setBorderBlock(y, y === 4 + dy ? themeTileId : wallTileId)
          }
        } else if (isNarrowWetTunnel || (isTwinCulvert && across <= 1)) {
          chunk.setLocal(lx, 1 + dy, lz, whiteTileId)
          chunk.setLocal(lx, 2 + dy, lz, themeTileId)
          chunk.setLocal(lx, 3 + dy, lz, waterId)
          chunk.setFluidLocal(lx, 3 + dy, lz, 0)
          const tLight = (isTunnelX ? rxX === 1 || rxX === 30 : rxZ === 1 || rxZ === 30) && (across === 2 || across === 1)
          chunk.setLocal(lx, tunnelCeilY, lz, tLight ? activeLightId : ceilTileId)
          for (let y = tunnelCeilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, wallTileId)
        } else {
          chunk.setLocal(lx, 1 + dy, lz, whiteTileId)
          chunk.setLocal(lx, 2 + dy, lz, whiteTileId)
          chunk.setLocal(lx, 3 + dy, lz, whiteTileId)
          const tLight = (isTunnelX ? rxX === 1 || rxX === 30 : rxZ === 1 || rxZ === 30) && (across === 2 || across === 3 || across === 4)
          chunk.setLocal(lx, tunnelCeilY, lz, tLight ? activeLightId : ceilTileId)
          for (let y = tunnelCeilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, wallTileId)
        }
      } else {
        for (let y = 1 + dy; y <= roofTopY; y++) {
          const isDado = y === 4 + dy
          setBorderBlock(y, isDado ? themeTileId : wallTileId)
        }
      }
      return
    }

    const {
      inVestibule,
      inVestibuleVault,
      corridorLight,
      roomCeilY,
      solidTopY,
      waterTopY,
      poolFloorY,
      isPool,
      isPillar,
      isPartitionWall,
      isArchWindowWall,
      isShowerBay,
      lockerDoor,
      doorFacing,
      bridgeY,
      waterfallLip,
      forceFloorTile,
      forceWallTile,
      slideSpec,
      slideSpec2,
      isDiveShaft,
      isDiveRim,
      isLadderShaft,
      isLadderClimbCol,
      ladderFacing,
    } = cell

    const skylightGrid = ((rxX % 10 === 6 || rxX % 10 === 7) && (rxZ % 10 === 6 || rxZ % 10 === 7)) ||
      (rxX >= 14 && rxX <= 15 && rxZ >= 14 && rxZ <= 15)

    // 3. Vertical Underground Shafts (Dive Tube & Ladder Hatch)
    if (isDiveShaft && allowDeep && hasSub) {
      // Water-filled vertical dive shaft from upper pool straight down to subFloorY (=1)
      chunk.setLocal(lx, sub.subFloorY, lz, poolLightId)
      for (let y = sub.subFloorY + 1; y <= waterTopY; y++) {
        chunk.setLocal(lx, y, lz, waterId)
        chunk.setFluidLocal(lx, y, lz, 0)
      }
      chunk.setLocal(lx, roomCeilY, lz, poolLightId)
      for (let y = roomCeilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, wallTileId)
      return
    }

    if (isDiveRim && allowDeep && hasSub && !isDiveShaft) {
      // Frame only the upper drop-tube ceiling collar (y = subCeilY .. dy), leaving entry_hub chamber fully open below
      for (let y = sub.subCeilY; y <= dy; y++) {
        chunk.setLocal(lx, y, lz, (y === sub.subCeilY) ? rustedMetalId : (y % 3 === 0 ? poolLightId : whiteTileId))
      }
    }

    if (isLadderShaft && allowDeep && hasSub && ladderId > 0) {
      // Clear open 2x2 vertical maintenance shaft from subFloorY (=5) up to roomCeilY
      for (let y = sub.subFloorY + 1; y <= 3 + dy; y++) {
        chunk.setLocal(lx, y, lz, 0)
      }
      if (isLadderClimbCol) {
        for (let y = sub.subFloorY + 1; y <= 3 + dy; y++) {
          chunk.setLocal(lx, y, lz, ladderId)
          chunk.setMetaLocal(lx, y, lz, ladderFacing & 3)
        }
      }
      chunk.setLocal(lx, roomCeilY, lz, activeLightId)
      for (let y = roomCeilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, wallTileId)
      return
    }

    if (cell.isLadderWall && allowDeep && hasSub) {
      // Solid ladder backing up to flush deck height (3 + dy) so climber steps straight forward onto top landing at 4 + dy
      for (let y = sub.subFloorY + 1; y <= 3 + dy; y++) {
        chunk.setLocal(lx, y, lz, (y === 3 + dy || y === sub.subCeilY) ? rustedMetalId : whiteTileId)
      }
      chunk.setLocal(lx, roomCeilY, lz, activeLightId)
      for (let y = roomCeilY + 1; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, wallTileId)
      return
    }

    // 4. Upper Room Columns
    if (isPartitionWall) {
      const startY = hasSub ? Math.max(1 + dy, sub.subCeilY + 1) : (1 + dy)
      for (let y = startY; y <= roofTopY; y++) {
        chunk.setLocal(lx, y, lz, y === 4 + dy ? themeTileId : whiteTileId)
      }
      return
    }

    if (isArchWindowWall) {
      // Blind arched viewing window in Style 10 overlooking inner sunken pool atrium
      for (let y = 1 + dy; y <= 3 + dy; y++) chunk.setLocal(lx, y, lz, whiteTileId)
      chunk.setLocal(lx, 4 + dy, lz, themeTileId)
      chunk.setLocal(lx, 5 + dy, lz, whiteTileId)
      // Open viewing gap y = 6..8 + dy
      for (let y = 9 + dy; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, whiteTileId)
      return
    }

    if (isPillar) {
      const pillarBaseY = cell.isPool ? Math.min(1 + dy, poolFloorY) : (hasSub ? sub.subCeilY + 1 : (allowDeep ? 1 : 1 + dy))
      for (let y = pillarBaseY; y < roomCeilY - 1; y++) {
        chunk.setLocal(lx, y, lz, (y === 4 + dy) ? themeTileId : pillarId)
      }
      chunk.setLocal(lx, roomCeilY - 1, lz, whiteTileId)
      for (let y = roomCeilY; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, whiteTileId)
      return
    }

    if (lockerDoor && woodenDoorId > 0) {
      for (let y = 1 + dy; y <= 3 + dy; y++) chunk.setLocal(lx, y, lz, whiteTileId)
      chunk.setLocal(lx, 4 + dy, lz, woodenDoorId)
      chunk.setMetaLocal(lx, 4 + dy, lz, (doorFacing & 3) | 16)
      chunk.setLocal(lx, 5 + dy, lz, woodenDoorId)
      chunk.setMetaLocal(lx, 5 + dy, lz, (doorFacing & 3) | 16 | 8)
      for (let y = 6 + dy; y <= roofTopY; y++) chunk.setLocal(lx, y, lz, whiteTileId)
      return
    }

    if (isPool) {
      const subFloorMin = hasSub ? (sub.subCeilY + 1) : 1
      for (let y = subFloorMin; y < poolFloorY; y++) chunk.setLocal(lx, y, lz, whiteTileId)
      let bottomId = forceFloorTile ? tileByName(forceFloorTile) : themeTileId
      // Glowing underwater pool_light accents in deep pools, plunge tanks & sinkholes
      if (cell.style === 8 && ((rxX === 8 && rxZ === 8) || (rxX === 16 && rxZ === 9) || (rxX === 16 && rxZ === 21))) {
        bottomId = poolLightId
      } else if (cell.style === 5 && (rxX === 18 && (rxZ === 11 || rxZ === 20))) {
        bottomId = poolLightId
      } else if (poolFloorY <= 12 && ((rxX % 5 === 2 && rxZ % 5 === 2))) {
        bottomId = poolLightId
      }
      chunk.setLocal(lx, poolFloorY, lz, bottomId)
      for (let y = poolFloorY + 1; y <= waterTopY; y++) {
        chunk.setLocal(lx, y, lz, waterId)
        chunk.setFluidLocal(lx, y, lz, 0)
      }
      if (bridgeY > waterTopY) {
        chunk.setLocal(lx, bridgeY, lz, cell.colorTheme >= 1 && (rxZ === 15 || rxX === 15) ? accentTrimId : whiteTileId)
      }
    } else {
      const topCapTile = forceFloorTile ? tileByName(forceFloorTile) : whiteTileId
      const wallColTile = forceWallTile ? tileByName(forceWallTile) : whiteTileId
      const floorFillStart = hasSub ? (sub.subCeilY + 1) : 1
      for (let y = floorFillStart; y < solidTopY; y++) {
        // Put underwater pool_light wall markers along deep pool retaining walls
        const isDepthBeacon = allowDeep && y < 3 + dy && (y % 4 === 2) && ((rxX + rxZ) % 6 === 0)
        chunk.setLocal(lx, y, lz, isDepthBeacon ? poolLightId : wallColTile)
      }
      chunk.setLocal(lx, solidTopY, lz, topCapTile)

      if (waterfallLip === 1) {
        chunk.setLocal(lx, 6 + dy, lz, waterId)
        chunk.setFluidLocal(lx, 6 + dy, lz, 0)
        chunk.setLocal(lx, 7 + dy, lz, waterId)
        chunk.setFluidLocal(lx, 7 + dy, lz, 1)
      } else if (waterfallLip === 2) {
        chunk.setLocal(lx, 4 + dy, lz, waterId)
        chunk.setFluidLocal(lx, 4 + dy, lz, 0)
        chunk.setLocal(lx, 5 + dy, lz, waterId)
        chunk.setFluidLocal(lx, 5 + dy, lz, 1)
      }

      if (isShowerBay && pipeId > 0) {
        chunk.setLocal(lx, 8 + dy, lz, pipeId)
        chunk.setMetaLocal(lx, 8 + dy, lz, 0)
        if (rxX === 27) {
          chunk.setLocal(lx, 7 + dy, lz, pipeId)
          chunk.setMetaLocal(lx, 7 + dy, lz, 1)
        }
      }
    }

    const applySlide = (spec) => {
      if (!spec || spec.t < -1 || spec.t > spec.maxT) return
      const { t, across, topBaseY, maxT } = spec
      const chuteTile = spec.color ? tileByName(spec.color) : themeTileId
      const railTile = spec.railColor === 'pink_concrete'
        ? pinkConcreteId
        : spec.railColor === 'blue_concrete'
          ? blueConcreteId
          : whiteTileId
      const inSideRail = across === -1 || across === 2
      const inTrough = across === 0 || across === 1

      if (t === -1 && (inTrough || inSideRail)) {
        const yBack = topBaseY + 1
        chunk.setLocal(lx, yBack - 1, lz, railTile)
        chunk.setLocal(lx, yBack, lz, railTile)
      } else if (t >= 0 && t <= maxT) {
        const floorY = topBaseY - t
        if (inSideRail) {
          if (t === 0 || t === maxT) {
            for (let y = poolFloorY + 1; y < floorY; y++) chunk.setLocal(lx, y, lz, whiteTileId)
          }
          chunk.setLocal(lx, floorY, lz, railTile)
          chunk.setLocal(lx, floorY + 1, lz, railTile)
          if (t < maxT) chunk.setLocal(lx, floorY + 2, lz, railTile)
        } else if (inTrough) {
          if (t === 0) {
            for (let y = poolFloorY + 1; y < floorY; y++) chunk.setLocal(lx, y, lz, whiteTileId)
          }
          chunk.setLocal(lx, floorY, lz, chuteTile)
          if (t === 0) {
            chunk.setLocal(lx, floorY + 1, lz, waterId)
            chunk.setFluidLocal(lx, floorY + 1, lz, 0)
          } else {
            chunk.setLocal(lx, floorY + 1, lz, waterId)
            chunk.setFluidLocal(lx, floorY + 1, lz, 8)
            chunk.setLocal(lx, floorY + 2, lz, waterId)
            chunk.setFluidLocal(lx, floorY + 2, lz, 1)
          }
        }
      }
    }

    applySlide(slideSpec)
    applySlide(slideSpec2)

    const collarLight = inVestibuleVault && ((rxX === 3 || rxX === 28) && (rxZ % 6 === 3) || (rxZ === 3 || rxZ === 28) && (rxX % 6 === 3))
    const hasLight = (!inVestibule && (skylightGrid || corridorLight)) || collarLight
    chunk.setLocal(lx, roomCeilY, lz, hasLight ? activeLightId : ceilTileId)
    for (let y = roomCeilY + 1; y <= roofTopY; y++) {
      chunk.setLocal(lx, y, lz, wallTileId)
    }
  }

  _evalLibraryCell(wx, wz, biomeCache = null) {
    const LIB_ROOM = 24
    const rx = Math.floor(wx / LIB_ROOM)
    const rz = Math.floor(wz / LIB_ROOM)
    const rxX = ((wx % LIB_ROOM) + LIB_ROOM) % LIB_ROOM
    const rxZ = ((wz % LIB_ROOM) + LIB_ROOM) % LIB_ROOM
    const biomeDef = Registry.getBiomeDef('library')
    const stylePool = [0, 1, 2, 3].filter(
      (idx) => !Array.isArray(biomeDef?.enabledVariations) || biomeDef.enabledVariations.length === 0 || biomeDef.enabledVariations.includes(`style_${idx}`)
    )
    const activePool = stylePool.length > 0 ? stylePool : [0, 1, 2, 3]
    const style = activePool[Math.floor(this.hash2D(rx, rz, 1109) * activePool.length) % activePool.length]
    const ceilY = (style === 2 ? 16 : 15) + this.floorOffset
    const isOuterE = rxX === LIB_ROOM - 1
    const isOuterW = rxX === 0
    const isOuterN = rxZ === LIB_ROOM - 1
    const isOuterS = rxZ === 0
    const onBorder = isOuterE || isOuterW || isOuterN || isOuterS
    const biomeE = this.getBiomeCached((rx + 1) * LIB_ROOM + 12, rz * LIB_ROOM + 12, biomeCache)
    const biomeW = this.getBiomeCached((rx - 1) * LIB_ROOM + 12, rz * LIB_ROOM + 12, biomeCache)
    const biomeN = this.getBiomeCached(rx * LIB_ROOM + 12, (rz + 1) * LIB_ROOM + 12, biomeCache)
    const biomeS = this.getBiomeCached(rx * LIB_ROOM + 12, (rz - 1) * LIB_ROOM + 12, biomeCache)
    const openE = biomeE !== 'library' || this.hash2D(rx, rz, 1121) < 0.86
    const openN = biomeN !== 'library' || this.hash2D(rx, rz, 1131) < 0.86
    const openW = biomeW !== 'library' || this.hash2D(rx - 1, rz, 1121) < 0.86
    const openS = biomeS !== 'library' || this.hash2D(rx, rz - 1, 1131) < 0.86
    const doorX = ((isOuterE && openE) || (isOuterW && openW)) && rxZ >= 10 && rxZ <= 13
    const doorZ = ((isOuterN && openN) || (isOuterS && openS)) && rxX >= 10 && rxX <= 13
    const doorFrame =
      (((isOuterE && openE) || (isOuterW && openW)) && (rxZ === 9 || rxZ === 14)) ||
      (((isOuterN && openN) || (isOuterS && openS)) && (rxX === 9 || rxX === 14))
    const onCornerPillar = (rxX === 3 || rxX === 20) && (rxZ === 3 || rxZ === 20)
    const onSupportPillar =
      (style === 0 && ((rxX === 7 && rxZ === 15) || (rxX === 16 && rxZ === 8))) ||
      ((style === 1 || style === 3) && ((rxX === 8 && rxZ === 8) || (rxX === 15 && rxZ === 15)))
    const inInnerPillars = style === 2 && (rxX === 6 || rxX === 17) && (rxZ === 6 || rxZ === 17)
    const solidWall = (onBorder && !doorX && !doorZ) || (onCornerPillar && style !== 2) || onSupportPillar || inInnerPillars
    const hasStairOrLadder = style === 2 && rxX >= 1 && rxX <= 4 && rxZ >= 15 && rxZ <= 19
    return {
      rx, rz, rxX, rxZ, style, ceilY, onBorder, doorX, doorZ, doorFrame,
      onCornerPillar, onSupportPillar, inInnerPillars, solidWall, hasStairOrLadder,
    }
  }

  // Deterministic Creepy Library base generator (24x24 chambers, soaring shelves, full-height wooden pillars, upper book platforms & climbable ladders)
  generateCustomBiomeColumn(chunk, lx, lz, wx, wz, biomeDef, ids) {
    const resolveBlk = (idStr, fallback) => {
      if (!idStr) return fallback
      const n = Registry.getBlockNum(idStr)
      return n > 0 ? n : fallback
    }
    const modSolidFallback = this.isModded ? (ids.placeholderId || 254) : 0
    const baseFloorId = resolveBlk(biomeDef.floorBlock, ids.yFloor || modSolidFallback)
    const baseWallId = resolveBlk(biomeDef.wallBlock, ids.yWall || modSolidFallback)
    const baseCeilId = resolveBlk(biomeDef.ceilingBlock, ids.yCeil || modSolidFallback)
    const baseLightId = resolveBlk(biomeDef.lightBlock, ids.yLight || baseCeilId)
    const basePillarId = resolveBlk(biomeDef.pillarBlock, baseWallId)
    const baseTrimId = resolveBlk(biomeDef.trimBlock, baseFloorId)
    const baseFluidId = resolveBlk(biomeDef.fluidBlock, ids.waterId)
    const floorY = this.floorY
    const roofTopY = this.roofTopY
    const subDepth = Math.max(0, Math.min(3, Math.floor(Number(biomeDef.layerProfile?.subfloorDepth ?? 0))))
    const subBlkId = resolveBlk(biomeDef.layerProfile?.subfloorBlock, ids.stoneId || modSolidFallback)
    const surfaceFloorY = Math.min(roofTopY - 6, floorY + subDepth)

    const hasArch = Array.isArray(biomeDef.architectures) && biomeDef.architectures.length > 0
    if (hasArch) {
      const macroSize = this.getBiomeMacroSize(biomeDef)
      const gx = Math.floor(wx / macroSize)
      const gz = Math.floor(wz / macroSize)
      const x = ((wx % macroSize) + macroSize) % macroSize
      const z = ((wz % macroSize) + macroSize) % macroSize
      const rule = this.selectBiomeArchitectureRule(biomeDef, gx, gz)
      const arch = rule?.archetype || 'corridor_maze'

      const floorId = resolveBlk(rule?.floorBlock, baseFloorId)
      const wallId = resolveBlk(rule?.wallBlock, baseWallId)
      const ceilId = resolveBlk(rule?.ceilingBlock, baseCeilId)
      const lightId = resolveBlk(rule?.lightBlock, baseLightId)
      const pillarId = resolveBlk(rule?.pillarBlock, basePillarId)
      const trimId = resolveBlk(rule?.trimBlock, baseTrimId)
      const fluidId = resolveBlk(rule?.fluidBlock, baseFluidId)

      const baseCeilH = Math.max(4, Math.min(18, Math.floor(Number(rule?.ceilingHeight ?? biomeDef.ceilingHeight ?? 6))))
      const ceilY = Math.min(roofTopY - 1, surfaceFloorY + baseCeilH)
      const rCell = Math.max(4, Math.min(macroSize, Math.floor(Number(rule?.cellSize || biomeDef.corridorScale || 8))))
      const rCorrW = Math.max(2, Math.min(rCell - 2, Math.floor(Number(rule?.corridorWidth ?? biomeDef.corridorWidth ?? 4))))
      const rWallDen = Math.max(0.02, Math.min(0.95, Number(rule?.wallDensity ?? biomeDef.wallDensity ?? 0.36)))
      const rPilDen = Math.max(0, Math.min(1, Number(rule?.pillarDensity ?? biomeDef.pillarDensity ?? 0.35)))
      const rWater = Math.max(0, Math.min(4, Math.floor(Number(rule?.waterDepth ?? biomeDef.waterLevel ?? 0))))
      const rVoid = Math.max(0, Math.min(1, Number(rule?.voidChance ?? biomeDef.voidChance ?? 0)))
      const lightStep = Math.max(3, Math.min(16, Math.floor(Number(biomeDef.lightSpacing) || 6)))

      const W = macroSize
      const D = macroSize
      const onRim = x === 0 || z === 0 || x === W - 1 || z === D - 1
      const midW = Math.floor(W / 2)
      const midD = Math.floor(D / 2)
      const door = (x >= midW - 2 && x <= midW + 1) || (z >= midD - 2 && z <= midD + 1)
      const distC = Math.hypot(x - W / 2 + 0.5, z - D / 2 + 0.5)

      let isWall = false
      let isPillar = false
      let isVoid = false
      let isWater = false
      let hasMezz = false
      let bridgeTile = false
      let customSurfaceId = 0

      if (arch === 'corridor_maze') {
        const subGx = Math.floor(wx / rCell)
        const subGz = Math.floor(wz / rCell)
        const lxCell = ((wx % rCell) + rCell) % rCell
        const lzCell = ((wz % rCell) + rCell) % rCell
        const cMin = Math.max(1, Math.floor((rCell - rCorrW) / 2))
        const cMax = Math.min(rCell - 2, cMin + rCorrW - 1)
        const inCorr = (lxCell >= cMin && lxCell <= cMax) || (lzCell >= cMin && lzCell <= cMax)
        isWall = !inCorr && !door && this.hash2D(subGx, subGz, 7101) < rWallDen * 1.45
      } else if (arch === 'open_hall') {
        isWall = onRim && !door
        isPillar = !onRim && x % 7 === 4 && z % 7 === 4 && this.hash2D(gx * 31 + x, gz * 31 + z, 7202) < rPilDen + 0.25
      } else if (arch === 'colonnade') {
        isWall = onRim && !door
        isPillar = !onRim && (x % 5 === 2 || x % 5 === 3) && (z % 5 === 2 || z % 5 === 3)
      } else if (arch === 'partitioned') {
        isWall =
          (onRim && !door) ||
          ((x === midW || z === midD) &&
            !(Math.abs(x - midW) <= 2 && Math.abs(z - midD) <= 2) &&
            this.hash2D(gx * 16 + Math.floor(x / 3), gz * 16 + Math.floor(z / 3), 7303) > 0.35)
      } else if (arch === 'pitfall_grid') {
        isWall = onRim && !door
        const onWalk = x <= 2 || x >= W - 3 || z <= 2 || z >= D - 3 || x % 5 === 2 || z % 5 === 2
        isVoid = !onWalk && this.hash2D(gx * 16 + Math.floor(x / 5), gz * 16 + Math.floor(z / 5), 7404) < Math.max(0.35, rVoid)
      } else if (arch === 'void_chasm') {
        isWall = onRim && !door
        const bridge = rule?.hasBridge !== false && Math.abs(z - midD) <= 1
        bridgeTile = bridge && !onRim
        isVoid = !onRim && !bridge && Math.abs(x - midW) < Math.max(3, Math.floor(W * 0.28))
      } else if (arch === 'vaulted_atrium') {
        isWall = onRim && !door
        isPillar = !onRim && (x === 4 || x === W - 5) && (z === 4 || z === D - 5)
        if (!onRim && distC < 3.4) customSurfaceId = trimId
      } else if (arch === 'pool_basin' || arch === 'hypostyle_flood') {
        isWall = onRim && !door
        const step = arch === 'hypostyle_flood' ? 5 : 7
        isPillar = !onRim && x % step === 3 && z % step === 3 && this.hash2D(gx * 31 + x, gz * 31 + z, 7505) < rPilDen + 0.35
        const inPool =
          arch === 'hypostyle_flood'
            ? !onRim && !isPillar && distC > 2.2
            : !onRim && !isPillar && x >= 3 && x <= W - 4 && z >= 3 && z <= D - 4
        bridgeTile = Boolean(rule?.hasBridge) && Math.abs(z - midD) <= 1 && !onRim
        isWater = inPool && !bridgeTile
      } else if (arch === 'mezzanine_loft') {
        isWall = onRim && !door
        isPillar = !onRim && (x === 4 || x === W - 5) && (z === 4 || z === D - 5)
        hasMezz = !onRim && (x <= 5 || x >= W - 6)
      } else if (arch === 'banquet_hall') {
        isWall = onRim && !door
        isPillar = !onRim && (x === 3 || x === W - 4) && (z === 3 || z === D - 4)
      } else if (arch === 'substation_bay') {
        isWall = onRim && !door
        isPillar = !onRim && x % 6 === 3 && z % 6 === 3
        isWater = !onRim && !isPillar && rWater > 0 && distC < 2.8
      } else if (arch === 'woodland_clearing') {
        const trail = Math.abs(x - (W / 2 + Math.sin(wz * 0.16) * 3)) < 1.8
        customSurfaceId = trail ? trimId : floorId
      } else if (arch === 'suburb_lot') {
        const road = z <= 4
        const house = x >= 5 && x <= W - 6 && z >= 7 && z <= D - 5
        const onHouseWall = house && (x === 5 || x === W - 6 || z === 7 || z === D - 5)
        const houseDoor = x === midW && z === 7
        customSurfaceId = road ? ids.asphaltId : house ? trimId : floorId
        isWall = onHouseWall && !houseDoor
      } else if (arch === 'citadel_keep') {
        const outer = onRim && !door
        const tower = (x <= 3 || x >= W - 4) && (z <= 3 || z >= D - 4)
        isWall = outer || tower
        bridgeTile = !isWall && Math.abs(x - midW) <= 1
        if (bridgeTile) customSurfaceId = trimId
      }

      if (!isVoid) {
        for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, ids.stoneId)
        for (let y = floorY; y < surfaceFloorY; y++) chunk.setLocal(lx, y, lz, subBlkId)
        if (isWater) {
          chunk.setLocal(lx, surfaceFloorY - 1, lz, trimId)
          const waterDepth = Math.max(1, Math.min(3, rWater || 1))
          for (let wy = 0; wy < waterDepth; wy++) {
            chunk.setLocal(lx, surfaceFloorY + wy, lz, fluidId)
            chunk.setFluidLocal(lx, surfaceFloorY + wy, lz, 0)
          }
        } else {
          chunk.setLocal(lx, surfaceFloorY, lz, bridgeTile ? trimId : customSurfaceId || floorId)
        }
      }

      if (!biomeDef.outdoor) {
        const hasLight =
          !isWall &&
          !isPillar &&
          ((x % lightStep) + lightStep) % lightStep === 2 &&
          ((z % lightStep) + lightStep) % lightStep === 2
        for (let y = surfaceFloorY + 1; y < ceilY; y++) {
          if (isWall) chunk.setLocal(lx, y, lz, wallId)
          else if (isPillar) chunk.setLocal(lx, y, lz, pillarId)
        }
        if (hasMezz && !isWall && !isPillar) {
          const mezzY = surfaceFloorY + Math.max(3, Math.floor(baseCeilH / 2))
          if (mezzY < ceilY) chunk.setLocal(lx, mezzY, lz, trimId)
        }
        chunk.setLocal(lx, ceilY, lz, isWall ? wallId : isPillar ? pillarId : hasLight ? lightId : ceilId)
        for (let y = ceilY + 1; y <= roofTopY; y++) {
          chunk.setLocal(lx, y, lz, wallId)
        }
      } else if (isWall || isPillar) {
        const outdoorTop = arch === 'woodland_clearing' ? 3 : baseCeilH - 1
        for (let y = surfaceFloorY + 1; y <= Math.min(roofTopY - 1, surfaceFloorY + outdoorTop); y++) {
          chunk.setLocal(lx, y, lz, isPillar ? pillarId : wallId)
        }
      }
      return
    }

    const baseCeilH = Math.max(4, Math.min(16, Math.floor(Number(biomeDef.ceilingHeight) || 6)))
    const ceilY = Math.min(roofTopY - 1, surfaceFloorY + baseCeilH)
    const cellSize = Math.max(6, Math.min(32, Math.floor(Number(biomeDef.corridorScale) || 8)))
    const corridorW = Math.max(2, Math.min(cellSize - 2, Math.floor(Number(biomeDef.corridorWidth) || 4)))
    const lightStep = Math.max(3, Math.min(16, Math.floor(Number(biomeDef.lightSpacing) || Math.floor(cellSize / 2))))
    const gx = Math.floor(wx / cellSize)
    const gz = Math.floor(wz / cellSize)
    const clx = ((wx % cellSize) + cellSize) % cellSize
    const clz = ((wz % cellSize) + cellSize) % cellSize
    const wallDensity = Math.max(0.05, Math.min(0.95, Number(biomeDef.wallDensity ?? 0.36)))
    const roomChance = Math.max(0, Math.min(1, Number(biomeDef.roomChance ?? 0.35)))
    const pillarDensity = Math.max(0, Math.min(1, Number(biomeDef.pillarDensity ?? 0.35)))
    const voidChance = Math.max(0, Math.min(1, Number(biomeDef.voidChance ?? 0)))
    const waterLevel = Math.max(0, Math.min(4, Math.floor(Number(biomeDef.waterLevel ?? 0))))

    const isOpenRoom = this.hash2D(gx, gz, 7103) < roomChance
    const cMin = Math.max(1, Math.floor((cellSize - corridorW) / 2))
    const cMax = Math.min(cellSize - 2, cMin + corridorW - 1)
    const inCorridor = (clx >= cMin && clx <= cMax) || (clz >= cMin && clz <= cMax)

    let isWall = false
    let isPillar = false
    let isVoid = false
    let isBasin = false

    if (isOpenRoom) {
      const onRim = (clx === 0 || clz === 0) && !inCorridor
      isWall = onRim
      const pEdge = Math.max(2, Math.floor(cellSize / 4))
      if (!onRim && (clx === pEdge || clx === cellSize - 1 - pEdge) && (clz === pEdge || clz === cellSize - 1 - pEdge)) {
        isPillar = this.hash2D(gx, gz, 7109) < pillarDensity
      }
      if (!onRim && !isPillar && waterLevel > 0 && clx >= pEdge + 1 && clx <= cellSize - 2 - pEdge && clz >= pEdge + 1 && clz <= cellSize - 2 - pEdge) {
        isBasin = this.hash2D(gx, gz, 7121) < 0.65
      } else if (!onRim && !isPillar && voidChance > 0 && clx >= pEdge + 1 && clx <= cellSize - 2 - pEdge && clz >= pEdge + 1 && clz <= cellSize - 2 - pEdge) {
        isVoid = this.hash2D(gx, gz, 7127) < voidChance
      }
    } else {
      isWall = !inCorridor && this.hash2D(gx, gz, 7101) < wallDensity * 1.4
    }

    const hasLight = !isWall && !isPillar && (((wx % lightStep) + lightStep) % lightStep === Math.floor(lightStep / 2)) && (((wz % lightStep) + lightStep) % lightStep === Math.floor(lightStep / 2))

    const modStoneFallback = ids.stoneId || ids.placeholderId || 254
    if (!isVoid) {
      for (let y = 0; y < floorY; y++) chunk.setLocal(lx, y, lz, modStoneFallback)
      for (let y = floorY; y < surfaceFloorY; y++) chunk.setLocal(lx, y, lz, subBlkId || baseFloorId)
      if (isBasin && baseFluidId > 0) {
        chunk.setLocal(lx, surfaceFloorY - 1, lz, baseTrimId || baseFloorId)
        chunk.setLocal(lx, surfaceFloorY, lz, baseFluidId)
        chunk.setFluidLocal(lx, surfaceFloorY, lz, 0)
      } else {
        chunk.setLocal(lx, surfaceFloorY, lz, baseFloorId)
      }
    }

    if (!biomeDef.outdoor) {
      for (let y = surfaceFloorY + 1; y < ceilY; y++) {
        if (isWall) chunk.setLocal(lx, y, lz, baseWallId)
        else if (isPillar) chunk.setLocal(lx, y, lz, basePillarId)
      }
      chunk.setLocal(lx, ceilY, lz, isWall ? baseWallId : isPillar ? basePillarId : hasLight ? baseLightId : baseCeilId)
      for (let y = ceilY + 1; y <= roofTopY; y++) {
        chunk.setLocal(lx, y, lz, baseWallId)
      }
    } else if (isWall || isPillar) {
      chunk.setLocal(lx, surfaceFloorY + 1, lz, isPillar ? basePillarId : baseWallId)
      chunk.setLocal(lx, surfaceFloorY + 2, lz, isPillar ? basePillarId : baseWallId)
    }
  }

  generateModFlatColumn(chunk, lx, lz, ids) {
    const blkId = ids.placeholderId || BLOCKS.PLACEHOLDER || 254
    const topY = Math.max(0, Math.min(CHUNK_HEIGHT - 8, this.floorY ?? FLOOR_Y))
    for (let y = 0; y <= topY; y++) {
      chunk.setLocal(lx, y, lz, blkId)
    }
  }

  sampleModTerrainColumn(wx, wz, biomeDef, ids) {
    const t = biomeDef?.terrain && typeof biomeDef.terrain === 'object' ? biomeDef.terrain : {}
    const resolveBlk = (key, fallback = 0) => {
      if (!key) return fallback
      const id = Registry.getBlockNum(key)
      return id > 0 ? id : fallback
    }
    const phId = ids.placeholderId || BLOCKS.PLACEHOLDER || 254
    const surfaceId = resolveBlk(t.surfaceBlock || biomeDef?.floorBlock, ids.grassId || phId)
    const subsurfaceId = resolveBlk(t.subsurfaceBlock || biomeDef?.layerProfile?.subfloorBlock, ids.dirtId || surfaceId)
    const underwaterSurfaceId = resolveBlk(t.underwaterSurfaceBlock, subsurfaceId)
    const deepId = resolveBlk(t.deepBlock, ids.stoneId || subsurfaceId)
    const fluidId = resolveBlk(t.fluidBlock || biomeDef?.fluidBlock, ids.waterId || 0)
    const bedrockId = resolveBlk(t.bedrockBlock, 0)
    const shoreId = resolveBlk(t.shoreBlock, 0)
    const lavaId = resolveBlk(t.undergroundLavaBlock || t.lavaBlock, 0)

    const computeRawBiomeHeight = (terrainSpec) => {
      const bH = Math.max(3, Math.min(CHUNK_HEIGHT - 16, Number(terrainSpec?.baseHeight ?? 10)))
      const amp = Math.max(0, Math.min(32, Number(terrainSpec?.amplitude ?? 5.5)))
      const freq = Math.max(0.004, Math.min(0.15, Number(terrainSpec?.frequency ?? 0.022)))
      const dAmp = Math.max(0, Math.min(8, Number(terrainSpec?.detailAmplitude ?? 1.4)))
      const dFreq = Math.max(0.01, Math.min(0.25, Number(terrainSpec?.detailFrequency ?? 0.065)))
      let val =
        bH +
        this.fbm2D(wx, wz, 3, freq, 3101) * amp +
        this.fbm2D(wx, wz, 2, dFreq, 3199) * dAmp
      if (fluidId > 0 && terrainSpec?.waterLevel !== false && terrainSpec?.waterLevel !== null && terrainSpec?.waterPonds !== false) {
        const pFreq = Math.max(0.008, Math.min(0.12, Number(terrainSpec?.pondFrequency ?? 0.036)))
        const pThresh = Number.isFinite(Number(terrainSpec?.pondThreshold)) ? Number(terrainSpec.pondThreshold) : 0.24
        const pDepth = Math.max(1, Math.min(10, Number(terrainSpec?.pondDepth ?? 4.2)))
        const pField = this.fbm2D(wx, wz, 2, pFreq, 3407)
        if (pField > pThresh) {
          const strength = Math.min(1, (pField - pThresh) / Math.max(0.12, 1 - pThresh))
          val -= strength * pDepth
        }
      }
      return val
    }

    const rawBaseHeight = Math.max(3, Math.min(CHUNK_HEIGHT - 16, Number(t.baseHeight ?? 10)))
    const subsurfaceDepth = Math.max(1, Math.min(6, Math.floor(Number(t.subsurfaceDepth ?? 3))))
    const hasWater = fluidId > 0 && t.waterLevel !== false && t.waterLevel !== null
    const waterLevel = hasWater
      ? Math.max(1, Math.min(CHUNK_HEIGHT - 12, Math.floor(Number(t.waterLevel ?? Math.max(2, rawBaseHeight - 2)))))
      : null

    // Smoothly blend the full height evaluation across nearby biome transitions so coastlines,
    // oceans, islands, and overland biomes connect without cliffs or broken seams.
    let h = computeRawBiomeHeight(t)
    const allModBiomes = Registry.getAllBiomes()
    if (allModBiomes.length > 1) {
      const sOffsets = [
        [0, 0, 2],
        [4, 0, 2], [-4, 0, 2], [0, 4, 2], [0, -4, 2],
        [4, 4, 1], [-4, 4, 1], [4, -4, 1], [-4, -4, 1],
        [8, 0, 1], [-8, 0, 1], [0, 8, 1], [0, -8, 1],
      ]
      const evalCache = new Map()
      let sumH = 0
      let sumW = 0
      for (let si = 0; si < sOffsets.length; si++) {
        const sx = wx + sOffsets[si][0]
        const sz = wz + sOffsets[si][1]
        const w = sOffsets[si][2]
        const sbId = this._computeModMainBiome(sx, sz)
        let sampledH = evalCache.get(sbId)
        if (sampledH === undefined) {
          const sbT = Registry.getBiomeDef(sbId)?.terrain
          sampledH = sbT ? computeRawBiomeHeight(sbT) : h
          evalCache.set(sbId, sampledH)
        }
        sumH += sampledH * w
        sumW += w
      }
      if (sumW > 0) {
        h = sumH / sumW
      }
    }

    // Guarantee dry solid ground near world spawn (8, 8)
    const spawnDist = Math.hypot(wx - 8, wz - 8)
    if (waterLevel !== null && spawnDist < 8.5) {
      const minDry = waterLevel + 1.8
      const blend = Math.max(0, 1 - spawnDist / 8.5)
      h = Math.max(h, h + (minDry - h) * blend)
    }

    const groundY = Math.max(bedrockId > 0 ? 4 : 2, Math.min(CHUNK_HEIGHT - 10, Math.round(h)))
    return {
      groundY,
      waterLevel,
      surfaceId,
      underwaterSurfaceId,
      subsurfaceId,
      subsurfaceDepth,
      deepId,
      fluidId,
      bedrockId,
      bedrockRough: t.bedrockRough !== false,
      shoreId,
      shoreAboveWater: Math.max(0, Math.min(4, Math.floor(Number(t.shoreAboveWater ?? 1)))),
      shoreBelowWater: Math.max(0, Math.min(5, Math.floor(Number(t.shoreBelowWater ?? 2)))),
      lavaId,
      lavaLevel: Math.max(1, Math.min(24, Math.floor(Number(t.lavaLevel ?? 3)))),
      caves: t.caves && t.caves.enabled !== false ? t.caves : null,
      spawnDist,
    }
  }

  generateModTerrainColumn(chunk, lx, lz, wx, wz, biomeDef, ids) {
    const col = this.sampleModTerrainColumn(wx, wz, biomeDef, ids)
    const {
      groundY,
      waterLevel,
      surfaceId,
      underwaterSurfaceId,
      subsurfaceId,
      subsurfaceDepth,
      deepId,
      fluidId,
      bedrockId,
      bedrockRough,
      shoreId,
      shoreAboveWater,
      shoreBelowWater,
      lavaId,
      lavaLevel,
      caves,
      spawnDist,
    } = col

    const subStartY = Math.max(bedrockId > 0 ? 1 : 0, groundY - subsurfaceDepth)
    for (let y = 0; y < subStartY; y++) {
      chunk.setLocal(lx, y, lz, deepId)
    }
    for (let y = subStartY; y < groundY; y++) {
      chunk.setLocal(lx, y, lz, subsurfaceId)
    }

    const submerged = fluidId > 0 && waterLevel !== null && groundY < waterLevel
    const nearShore = Boolean(
      shoreId > 0 &&
      waterLevel !== null &&
      groundY >= waterLevel - shoreBelowWater &&
      groundY <= waterLevel + shoreAboveWater
    )
    const topBlk = nearShore ? shoreId : (submerged ? underwaterSurfaceId : surfaceId)
    chunk.setLocal(lx, groundY, lz, topBlk)

    if (submerged) {
      const topWater = Math.min(CHUNK_HEIGHT - 2, waterLevel)
      for (let y = groundY + 1; y <= topWater; y++) {
        chunk.setLocal(lx, y, lz, fluidId)
        chunk.setFluidLocal(lx, y, lz, 0)
      }
    }

    if (caves) {
      const minCaveY = Math.max(bedrockId > 0 ? 2 : 1, Math.floor(Number(caves.minY ?? 2)))
      const surfaceMargin = Math.max(3, Math.min(8, Math.floor(Number(caves.surfaceMargin ?? 4))))
      const minCover = submerged ? Math.max(surfaceMargin, 6) : surfaceMargin
      const maxCaveTop = groundY - minCover
      const maxCaveY = Math.min(maxCaveTop, Math.floor(Number(caves.maxY ?? maxCaveTop)))
      const cFreq = Math.max(0.02, Math.min(0.25, Number(caves.frequency ?? 0.058)))
      const cThresh = Math.max(0.06, Math.min(0.26, Number(caves.threshold ?? 0.165)))
      const safeSurfaceTop = spawnDist < 8.5 ? groundY - 6 : CHUNK_HEIGHT
      const carveLimitY = Math.min(maxCaveY, safeSurfaceTop)
      const lavaTopY = Math.min(lavaLevel, groundY - Math.max(7, minCover + 2))
      if (carveLimitY >= minCaveY) {
        for (let y = minCaveY; y <= carveLimitY; y++) {
          const n1 = Math.abs(this.fbm3D(wx, y * 1.15, wz, 2, cFreq, 6101))
          const n2 = Math.abs(this.fbm3D(wx, y * 1.15, wz, 2, cFreq, 6703))
          if (n1 < cThresh && n2 < cThresh) {
            if (lavaId > 0 && y <= lavaTopY) {
              chunk.setLocal(lx, y, lz, lavaId)
              chunk.setFluidLocal(lx, y, lz, 0)
            } else {
              chunk.setLocal(lx, y, lz, BLOCKS.AIR)
            }
          }
        }
      }
    }

    if (bedrockId > 0) {
      chunk.setLocal(lx, 0, lz, bedrockId)
      if (bedrockRough && this.hash2D(wx, wz, 3511) < 0.62) {
        chunk.setLocal(lx, 1, lz, bedrockId)
        if (this.hash2D(wx, wz, 3517) < 0.28) {
          chunk.setLocal(lx, 2, lz, bedrockId)
        }
      }
    }
  }

  stampModTerrainFeaturesForChunk(chunk, ids, biomeCache = null) {
    const cStartX = chunk.cx * CHUNK_WIDTH
    const cStartZ = chunk.cz * CHUNK_DEPTH
    const cEndX = cStartX + CHUNK_WIDTH - 1
    const cEndZ = cStartZ + CHUNK_DEPTH - 1

    const seenBiomes = new Map()
    for (let lx = -6; lx <= CHUNK_WIDTH + 6; lx += 3) {
      for (let lz = -6; lz <= CHUNK_DEPTH + 6; lz += 3) {
        const bId = this.getBiomeCached(cStartX + lx, cStartZ + lz, biomeCache)
        if (seenBiomes.has(bId)) continue
        const def = Registry.getBiomeDef(bId)
        seenBiomes.set(bId, def?.terrain ? def : null)
      }
    }

    const setInChunk = (wx, wy, wz, id, overwrite = false) => {
      if (!id || wx < cStartX || wx > cEndX || wz < cStartZ || wz > cEndZ) return
      if (wy < 1 || wy >= CHUNK_HEIGHT - 1) return
      const lx = wx - cStartX
      const lz = wz - cStartZ
      if (!overwrite && chunk.getLocal(lx, wy, lz) !== BLOCKS.AIR) return
      chunk.setLocal(lx, wy, lz, id)
    }

    // 1. Ore veins (collect unique ore rules across chunk's active biomes)
    const oreSeen = new Set()
    for (const biomeDef of seenBiomes.values()) {
      const ores = Array.isArray(biomeDef?.terrain?.ores) ? biomeDef.terrain.ores : null
      if (!ores) continue
      const defaultReplaceId = Registry.getBlockNum(biomeDef.terrain.deepBlock || 'stone') || ids.stoneId
      for (let oi = 0; oi < ores.length; oi++) {
        const spec = ores[oi]
        if (!spec?.block || oreSeen.has(spec.block)) continue
        oreSeen.add(spec.block)
        const oreId = Registry.getBlockNum(spec.block)
        const replaceId = spec.replaceBlock ? Registry.getBlockNum(spec.replaceBlock) : defaultReplaceId
        if (!oreId || !replaceId) continue
        const minY = Math.max(1, Math.min(CHUNK_HEIGHT - 2, Math.floor(Number(spec.minY ?? 2))))
        const maxY = Math.max(minY, Math.min(CHUNK_HEIGHT - 2, Math.floor(Number(spec.maxY ?? 24))))
        const veins = Math.max(1, Math.min(28, Math.floor(Number(spec.veinsPerChunk ?? 6))))
        const veinSize = Math.max(1, Math.min(18, Math.floor(Number(spec.veinSize ?? spec.size ?? 6))))
        for (let v = 0; v < veins; v++) {
          const seedSalt = 7100 + oreId * 37 + v * 13
          let vx = Math.floor(this.hash3D(chunk.cx, v, chunk.cz, seedSalt) * CHUNK_WIDTH)
          let vy = minY + Math.floor(this.hash3D(chunk.cx, v, chunk.cz, seedSalt + 1) * (maxY - minY + 1))
          let vz = Math.floor(this.hash3D(chunk.cx, v, chunk.cz, seedSalt + 2) * CHUNK_DEPTH)
          for (let b = 0; b < veinSize; b++) {
            const ox = Math.max(0, Math.min(CHUNK_WIDTH - 1, vx))
            const oy = Math.max(1, Math.min(CHUNK_HEIGHT - 2, vy))
            const oz = Math.max(0, Math.min(CHUNK_DEPTH - 1, vz))
            if (chunk.getLocal(ox, oy, oz) === replaceId) {
              chunk.setLocal(ox, oy, oz, oreId)
            }
            const stepR = Math.floor(this.hash3D(ox + b, oy, oz + v, seedSalt + b * 7 + 3) * 6)
            if (stepR === 0) vx++
            else if (stepR === 1) vx--
            else if (stepR === 2) vy++
            else if (stepR === 3) vy--
            else if (stepR === 4) vz++
            else vz--
          }
        }
      }
    }

    // 2. Trees (pine & oak canopy styles — deterministic across every neighboring chunk)
    for (const [bId, biomeDef] of seenBiomes.entries()) {
      if (!biomeDef?.terrain?.trees) continue
      const treeCfg = biomeDef.terrain.trees === true ? {} : biomeDef.terrain.trees
      if (treeCfg.enabled === false) continue

      const logId = Registry.getBlockNum(treeCfg.logBlock || 'pine_log') || ids.pineLogId
      const leafId = Registry.getBlockNum(treeCfg.leafBlock || 'pine_leaves') || ids.pineLeavesId
      if (!logId || !leafId) continue

      const treeStyle = treeCfg.style === 'oak' ? 'oak' : 'pine'
      const cell = Math.max(4, Math.min(12, Math.floor(Number(treeCfg.spacing ?? 5))))
      const chance = Math.max(0.02, Math.min(1, Number(treeCfg.chance ?? 0.42)))
      const minH = Math.max(4, Math.min(14, Math.floor(Number(treeCfg.minHeight ?? (treeStyle === 'oak' ? 4 : 6)))))
      const maxH = Math.max(minH, Math.min(16, Math.floor(Number(treeCfg.maxHeight ?? (treeStyle === 'oak' ? 6 : 10)))))
      const maxCanopyR = Math.max(1, Math.min(4, Math.floor(Number(treeCfg.canopyRadius ?? 2))))
      const avoidWater = treeCfg.avoidWater !== false
      const spawnExcl = Math.max(0, Number(treeCfg.spawnExclusionRadius ?? 3.5))

      const pad = maxCanopyR + 2
      const minGx = Math.floor((cStartX - pad) / cell)
      const maxGx = Math.floor((cEndX + pad) / cell)
      const minGz = Math.floor((cStartZ - pad) / cell)
      const maxGz = Math.floor((cEndZ + pad) / cell)

      for (let gz = minGz; gz <= maxGz; gz++) {
        for (let gx = minGx; gx <= maxGx; gx++) {
          const jitterSpan = Math.max(1, cell - 2)
          const jx = 1 + Math.floor(this.hash2D(gx, gz, 4127) * jitterSpan)
          const jz = 1 + Math.floor(this.hash2D(gx, gz, 4139) * jitterSpan)
          const tx = gx * cell + jx
          const tz = gz * cell + jz

          if (distSqXZ(tx, tz, 8, 8) < spawnExcl * spawnExcl) continue
          if (this.hash2D(gx, gz, 4111) >= chance) continue
          if (this.getBiomeCached(tx, tz, biomeCache) !== bId) continue
          if (tx + maxCanopyR < cStartX || tx - maxCanopyR > cEndX || tz + maxCanopyR < cStartZ || tz - maxCanopyR > cEndZ) {
            continue
          }

          const col = this.sampleModTerrainColumn(tx, tz, biomeDef, ids)
          if (avoidWater && col.waterLevel !== null && col.groundY < col.waterLevel) continue
          if (col.shoreId > 0 && col.waterLevel !== null && col.groundY <= col.waterLevel + col.shoreAboveWater) continue
          if (col.groundY + maxH + 3 >= CHUNK_HEIGHT) continue

          const baseY = col.groundY
          const treeH = minH + Math.floor(this.hash2D(gx, gz, 4153) * (maxH - minH + 1))

          for (let y = baseY + 1; y <= baseY + treeH; y++) {
            setInChunk(tx, y, tz, logId, true)
          }

          if (treeStyle === 'oak') {
            const topY = baseY + treeH
            for (let dy = -2; dy <= 1; dy++) {
              const ly = topY + dy
              const rad = dy <= -1 ? 2 : 1
              for (let dx = -rad; dx <= rad; dx++) {
                for (let dz = -rad; dz <= rad; dz++) {
                  if (dy === 1 && Math.abs(dx) === 1 && Math.abs(dz) === 1) continue
                  if (Math.abs(dx) === rad && Math.abs(dz) === rad) {
                    if (dy === -1 || dy === 0) {
                      if (this.hash2D(tx + dx + ly, tz + dz, 4211) < 0.45) continue
                    } else if (dy === -2 && this.hash2D(tx + dx, tz + dz, 4217) < 0.35) {
                      continue
                    }
                  }
                  setInChunk(tx + dx, ly, tz + dz, leafId, false)
                }
              }
            }
          } else {
            const canopyStart = baseY + Math.max(2, Math.floor(treeH * 0.35))
            const canopyTop = Math.min(CHUNK_HEIGHT - 2, baseY + treeH + 2)
            for (let y = canopyStart; y <= canopyTop; y++) {
              const fromTop = canopyTop - y
              let r = 0
              if (fromTop <= 1) r = 0
              else if (fromTop === 2) r = 1
              else {
                const tierCycle = (y - canopyStart) % 2
                const taper = fromTop / Math.max(1, canopyTop - canopyStart)
                const targetR = Math.round(1 + taper * (maxCanopyR - 0.5))
                r = Math.max(1, Math.min(maxCanopyR, tierCycle === 0 ? targetR : targetR - 1))
              }

              for (let dx = -r; dx <= r; dx++) {
                for (let dz = -r; dz <= r; dz++) {
                  const distSq = dx * dx + dz * dz
                  if (r === 0) {
                    if (dx !== 0 || dz !== 0) continue
                  } else if (distSq > r * r + 0.5) {
                    continue
                  }
                  if (distSq > (r - 0.4) * (r - 0.4) && this.hash2D(tx + dx + y, tz + dz - y, 4177) < 0.16) {
                    continue
                  }
                  setInChunk(tx + dx, y, tz + dz, leafId, false)
                }
              }
            }
          }
        }
      }
    }

    // 3. Surface scatter (flowers, tall grass, cacti)
    for (const [bId, biomeDef] of seenBiomes.entries()) {
      const scatters = Array.isArray(biomeDef?.terrain?.scatter) ? biomeDef.terrain.scatter : null
      if (!scatters) continue
      for (let si = 0; si < scatters.length; si++) {
        const spec = scatters[si]
        if (!spec?.block) continue
        const blkId = Registry.getBlockNum(spec.block)
        if (!blkId) continue
        const reqOnId = (spec.onBlock || spec.surfaceBlock) ? Registry.getBlockNum(spec.onBlock || spec.surfaceBlock) : 0
        const chance = Math.max(0.002, Math.min(1, Number(spec.chance ?? 0.08)))
        const minH = Math.max(1, Math.min(5, Math.floor(Number(spec.minHeight ?? 1))))
        const maxH = Math.max(minH, Math.min(6, Math.floor(Number(spec.maxHeight ?? minH))))
        const avoidWater = spec.avoidWater !== false
        const needCardinalsClear = Boolean(spec.requireAdjacentClear)

        for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
          for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
            const wx = cStartX + lx
            const wz = cStartZ + lz
            if (distSqXZ(wx, wz, 8, 8) < 6.25) continue
            if (this.hash2D(wx, wz, 5101 + si * 97) >= chance) continue
            if (this.getBiomeCached(wx, wz, biomeCache) !== bId) continue

            const col = this.sampleModTerrainColumn(wx, wz, biomeDef, ids)
            if (avoidWater && col.waterLevel !== null && col.groundY < col.waterLevel) continue
            if (col.shoreId > 0 && col.waterLevel !== null && col.groundY < col.waterLevel) continue
            const baseBlk = chunk.getLocal(lx, col.groundY, lz)
            if (!baseBlk || (ids.waterId > 0 && baseBlk === ids.waterId)) continue
            if (reqOnId > 0 && baseBlk !== reqOnId) continue
            if (chunk.getLocal(lx, col.groundY + 1, lz) !== BLOCKS.AIR) continue

            if (needCardinalsClear) {
              const adj1 = lx > 0 ? chunk.getLocal(lx - 1, col.groundY + 1, lz) : 0
              const adj2 = lx < CHUNK_WIDTH - 1 ? chunk.getLocal(lx + 1, col.groundY + 1, lz) : 0
              const adj3 = lz > 0 ? chunk.getLocal(lx, col.groundY + 1, lz - 1) : 0
              const adj4 = lz < CHUNK_DEPTH - 1 ? chunk.getLocal(lx, col.groundY + 1, lz + 1) : 0
              if (adj1 || adj2 || adj3 || adj4) continue
            }

            const stackH = minH === maxH
              ? minH
              : minH + Math.floor(this.hash2D(wx, wz, 5209 + si * 31) * (maxH - minH + 1))
            for (let sy = 1; sy <= stackH; sy++) {
              setInChunk(wx, col.groundY + sy, wz, blkId, false)
            }
          }
        }
      }
    }
  }

  stampCustomBiomeFeaturesForChunk(chunk, ids, biomeCache = null) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const cEndX = startX + CHUNK_WIDTH - 1
    const cEndZ = startZ + CHUNK_DEPTH - 1

    const seenBiomes = new Map()
    for (let lx = 0; lx < CHUNK_WIDTH; lx += 4) {
      for (let lz = 0; lz < CHUNK_DEPTH; lz += 4) {
        const bId = this.getBiomeCached(startX + lx, startZ + lz, biomeCache)
        if (seenBiomes.has(bId)) continue
        const def = Registry.getBiomeDef(bId)
        if (def && !def.terrain && (!def.builtin || (Array.isArray(def.architectures) && def.architectures.length > 0))) {
          seenBiomes.set(bId, def)
        } else {
          seenBiomes.set(bId, null)
        }
      }
    }

    for (const [bId, biomeDef] of seenBiomes.entries()) {
      if (!biomeDef) continue
      const subDepth = Math.max(0, Math.min(3, Math.floor(Number(biomeDef.layerProfile?.subfloorDepth ?? 0))))
      const surfaceFloorY = Math.min(this.roofTopY - 6, this.floorY + subDepth)
      const macroSize = this.getBiomeMacroSize(biomeDef)
      const minGx = Math.floor((startX - 8) / macroSize)
      const maxGx = Math.floor((cEndX + 8) / macroSize)
      const minGz = Math.floor((startZ - 8) / macroSize)
      const maxGz = Math.floor((cEndZ + 8) / macroSize)

      // 1. Architecture rule structure pools (centered in macro cell)
      if (Array.isArray(biomeDef.architectures) && biomeDef.architectures.length > 0) {
        for (let gx = minGx; gx <= maxGx; gx++) {
          for (let gz = minGz; gz <= maxGz; gz++) {
            const ox = gx * macroSize
            const oz = gz * macroSize
            if (this.getBiomeCached(ox + Math.floor(macroSize / 2), oz + Math.floor(macroSize / 2), biomeCache) !== bId) continue
            const rule = this.selectBiomeArchitectureRule(biomeDef, gx, gz)
            const pool = (rule?.structurePool || []).filter(Boolean)
            if (pool.length === 0) continue
            const pickedId = pool[Math.floor(this.hash2D(gx, gz, 8111) * pool.length) % pool.length]
            const st = Registry.getStructure(pickedId)
            if (!st) continue
            const [sW = 1, , sD = 1] = st.size || [1, 1, 1]
            const rot = Math.floor(this.hash2D(gx, gz, 8117) * 4) & 3
            const ax = ox + Math.floor((macroSize - sW) / 2)
            const az = oz + Math.floor((macroSize - sD) / 2)
            if (this.isSpawnRoomColumn(ax, az)) continue
            this.stampStructureInChunk(chunk, st, ax, surfaceFloorY + 1, az, rot)
          }
        }
      }

      // 2. Woodland clearing / biome decorators
      const decs = Array.isArray(biomeDef.decorators) ? biomeDef.decorators : []
      for (let di = 0; di < decs.length; di++) {
        const dec = decs[di]
        if (!dec?.targetId) continue
        const step = Math.max(3, Math.min(20, Math.floor(Number(dec.spacing) || 7)))
        const chance = Math.max(0.01, Math.min(1, Number(dec.chance ?? 0.2)))
        const minCellX = Math.floor((startX - 4) / step)
        const maxCellX = Math.floor((cEndX + 4) / step)
        const minCellZ = Math.floor((startZ - 4) / step)
        const maxCellZ = Math.floor((cEndZ + 4) / step)
        const ceilH = Math.max(4, Math.min(18, Math.floor(Number(biomeDef.ceilingHeight ?? 6))))
        const ceilY = Math.min(this.roofTopY - 1, surfaceFloorY + ceilH)

        for (let sx = minCellX; sx <= maxCellX; sx++) {
          for (let sz = minCellZ; sz <= maxCellZ; sz++) {
            const wx = sx * step + Math.floor(step / 2)
            const wz = sz * step + Math.floor(step / 2)
            if (this.isSpawnRoomColumn(wx, wz)) continue
            if (this.getBiomeCached(wx, wz, biomeCache) !== bId) continue
            if (this.hash2D(sx + di * 31, sz - di * 17, 7909) > chance) continue
            const rot =
              dec.facingMode === 'east'
                ? 1
                : dec.facingMode === 'south'
                  ? 2
                  : dec.facingMode === 'west'
                    ? 3
                    : dec.facingMode === 'north'
                      ? 0
                      : Math.floor(this.hash2D(sx, sz, 7919 + di) * 4) & 3

            if (dec.kind === 'structure') {
              const st = Registry.getStructure(dec.targetId)
              if (st) this.stampStructureInChunk(chunk, st, wx, surfaceFloorY + 1, wz, rot)
            } else if (dec.kind === 'tree') {
              const logId = Registry.getBlockNum(dec.targetId) || ids.pineLogId
              const leafId = ids.pineLeavesId
              if (logId > 0 && leafId > 0) {
                for (let dxTree = -1; dxTree <= 1; dxTree++) {
                  for (let dzTree = -1; dzTree <= 1; dzTree++) {
                    const tx = wx + dxTree
                    const tz = wz + dzTree
                    if (tx < startX || tx > cEndX || tz < startZ || tz > cEndZ) continue
                    const tlx = tx - startX
                    const tlz = tz - startZ
                    if (chunk.getLocal(tlx, surfaceFloorY, tlz) === BLOCKS.AIR) continue
                    if (dxTree === 0 && dzTree === 0) {
                      for (let ty = 1; ty <= 4; ty++) chunk.setLocal(tlx, surfaceFloorY + ty, tlz, logId)
                      chunk.setLocal(tlx, surfaceFloorY + 5, tlz, leafId)
                    } else if (Math.abs(dxTree) + Math.abs(dzTree) <= 1) {
                      chunk.setLocal(tlx, surfaceFloorY + 4, tlz, leafId)
                      chunk.setLocal(tlx, surfaceFloorY + 3, tlz, leafId)
                    }
                  }
                }
              }
            } else if (wx >= startX && wx <= cEndX && wz >= startZ && wz <= cEndZ) {
              const dlx = wx - startX
              const dlz = wz - startZ
              if (chunk.getLocal(dlx, surfaceFloorY, dlz) === BLOCKS.AIR) continue
              if (dec.kind === 'puddle') {
                const pid = Registry.getBlockNum(dec.targetId) || ids.waterId
                if (pid > 0) {
                  chunk.setLocal(dlx, surfaceFloorY, dlz, pid)
                  chunk.setFluidLocal(dlx, surfaceFloorY, dlz, 0)
                }
              } else {
                const bidNum = Registry.getBlockNum(dec.targetId)
                if (bidNum > 0) {
                  const py = dec.placement === 'ceiling' ? ceilY - 1 : surfaceFloorY + 1
                  if (chunk.getLocal(dlx, py, dlz) === BLOCKS.AIR) {
                    chunk.setLocal(dlx, py, dlz, bidNum)
                    chunk.setMetaLocal(dlx, py, dlz, rot)
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  generateChunk(cx, cz) {
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null
    const intKey = chunkKeyInt(cx, cz)
    const existing = this.chunks.get(intKey)
    if (existing) return existing

    const chunk = new Chunk(cx, cz, this)
    chunk._generating = true
    const key = chunk.key

    if (this.savedChunkData.has(key)) {
      const sd = this.savedChunkData.get(key)
      chunk.data.set(sd.length > chunk.data.length ? sd.subarray(0, chunk.data.length) : sd)
      if (this.savedFluidData.has(key)) {
        const sf = this.savedFluidData.get(key)
        chunk.fluid.set(sf.length > chunk.fluid.length ? sf.subarray(0, chunk.fluid.length) : sf)
      }
      if (this.savedMetaData.has(key)) {
        const sm = this.savedMetaData.get(key)
        chunk.meta.set(sm.length > chunk.meta.length ? sm.subarray(0, chunk.meta.length) : sm)
      }
      chunk.rebuildGrowables()
      chunk.modified = true
      chunk.dirty = true
    } else {
      const startX = cx * CHUNK_WIDTH
      const startZ = cz * CHUNK_DEPTH
      const biomeCache = new Map()

      const ids = {
        grassId: BLOCKS.GRASS,
        dirtId: BLOCKS.DIRT,
        stoneId: BLOCKS.STONE,
        oakSlabId: BLOCKS.OAK_SLAB,
        yWall: BLOCKS.YELLOW_WALL,
        yFloor: BLOCKS.YELLOW_FLOOR,
        yCeil: BLOCKS.YELLOW_CEILING,
        rWall: BLOCKS.RED_WALL,
        rFloor: BLOCKS.RED_FLOOR,
        rCeil: BLOCKS.RED_CEILING,
        redRubbleId: BLOCKS.RED_RUBBLE,
        redBypassRelayId: BLOCKS.RED_BYPASS_RELAY,
        triageCabinetId: BLOCKS.TRIAGE_CABINET,
        redGrateId: BLOCKS.RED_GRATE,
        redTrimWallId: BLOCKS.RED_TRIM_WALL,
        redPipePanelId: BLOCKS.RED_PIPE_PANEL,
        redCatwalkSlabId: BLOCKS.RED_CATWALK_SLAB,
        yLight: BLOCKS.FLASHING_LIGHT,
        rLight: BLOCKS.RED_FLASHING_LIGHT,
        whiteTileId: BLOCKS.WHITE_TILE,
        blueTileId: BLOCKS.BLUE_TILE,
        pillarId: BLOCKS.PILLAR,
        woodPillarId: BLOCKS.WOODEN_PILLAR,
        ladderId: BLOCKS.LADDER,
        waterId: BLOCKS.WATER,
        lightId: BLOCKS.FLASHING_LIGHT,
        flashingLightId: BLOCKS.FLASHING_LIGHT,
        redFlashingLightId: BLOCKS.RED_FLASHING_LIGHT,
        bookshelfId: BLOCKS.BOOKSHELF,
        forestPathId: BLOCKS.FOREST_PATH,
        pineLogId: BLOCKS.PINE_LOG,
        pineLeavesId: BLOCKS.PINE_LEAVES,
        forestFernId: BLOCKS.FOREST_FERN,
        forestBrushId: BLOCKS.FOREST_BRUSH,
        tallGrassId: BLOCKS.TALL_GRASS,
        berryBushId: BLOCKS.BERRY_BUSH,
        pFloor: BLOCKS.PARTY_FLOOR,
        pWall: BLOCKS.PARTY_WALL,
        pCeil: BLOCKS.PARTY_CEILING,
        partyTableId: BLOCKS.PARTY_TABLE,
        partySnackTableId: BLOCKS.PARTY_SNACK_TABLE,
        cakeId: BLOCKS.CAKE,
        concreteId: BLOCKS.CONCRETE,
        bricksId: BLOCKS.BRICKS,
        powerCeilId: BLOCKS.POWER_CEILING,
        pipeId: BLOCKS.PIPE,
        lockedDoorId: BLOCKS.LOCKED_DOOR,
        powerBoxId: BLOCKS.POWER_BOX,
        workstationId: BLOCKS.WORKSTATION,
        oakPlanksId: BLOCKS.OAK_PLANKS,
        pinkConcreteId: BLOCKS.PINK_CONCRETE,
        yellowConcreteId: BLOCKS.YELLOW_CONCRETE,
        limeConcreteId: BLOCKS.LIME_CONCRETE,
        blueConcreteId: BLOCKS.BLUE_CONCRETE,
        asphaltId: BLOCKS.ASPHALT,
        sidewalkId: BLOCKS.SIDEWALK,
        roofShinglesId: BLOCKS.ROOF_SHINGLES,
        mailboxId: BLOCKS.MAILBOX,
        safeId: BLOCKS.SAFE,
        vendingMachineId: BLOCKS.VENDING_MACHINE,
        bedId: BLOCKS.BED,
        woodenDoorId: BLOCKS.WOODEN_DOOR,
        glassId: BLOCKS.GLASS,
        chestId: BLOCKS.CHEST,
        deskId: BLOCKS.DESK,
        computerId: BLOCKS.COMPUTER,
        chairId: BLOCKS.CHAIR,
        hangingWiresId: BLOCKS.HANGING_WIRES,
        serverRackId: BLOCKS.SERVER_RACK,
        floppyConsoleId: BLOCKS.FLOPPY_CONSOLE,
        controlPanelId: BLOCKS.CONTROL_PANEL,
        controlMonitorId: BLOCKS.CONTROL_MONITOR,
        powerCalibratorId: BLOCKS.POWER_CALIBRATOR,
        castleBrickId: BLOCKS.CASTLE_BRICK,
        castlePillarId: BLOCKS.CASTLE_PILLAR,
        castleCarpetId: BLOCKS.CASTLE_CARPET,
        candelabraId: BLOCKS.CANDELABRA,
        paintingId: BLOCKS.PAINTING,
        swordPedestalId: BLOCKS.SWORD_PEDESTAL,
        hazardStripeId: BLOCKS.HAZARD_STRIPE,
        crackedConcreteId: BLOCKS.CRACKED_CONCRETE,
        rustedMetalId: BLOCKS.RUSTED_METAL,
        elevatorWallId: BLOCKS.ELEVATOR_WALL,
        elevatorDoorId: BLOCKS.ELEVATOR_DOOR,
        elevatorButtonId: BLOCKS.ELEVATOR_BUTTON,
        elevatorFloorId: BLOCKS.ELEVATOR_FLOOR,
        hotelCarpetId: BLOCKS.HOTEL_CARPET,
        hotelWallId: BLOCKS.HOTEL_WALL,
        hotelCeilingId: BLOCKS.HOTEL_CEILING,
        hotelTrimId: BLOCKS.HOTEL_TRIM,
        wallSconceId: BLOCKS.WALL_SCONCE,
        arcadeFloorId: BLOCKS.ARCADE_FLOOR,
        arcadeWallId: BLOCKS.ARCADE_WALL,
        arcadeCeilingId: BLOCKS.ARCADE_CEILING,
        greenFlashingLightId: BLOCKS.GREEN_FLASHING_LIGHT,
        pinkFlashingLightId: BLOCKS.PINK_FLASHING_LIGHT,
        arcadeMachineId: BLOCKS.ARCADE_MACHINE,
        arcadeTrimId: BLOCKS.ARCADE_TRIM,
        pistolBlockId: BLOCKS.PISTOL_BLOCK,
        crowbarBlockId: BLOCKS.CROWBAR_BLOCK,
        ammoBoxId: BLOCKS.AMMO_BOX,
        officeCarpetId: BLOCKS.OFFICE_CARPET,
        officeWallId: BLOCKS.OFFICE_WALL,
        officeCeilingId: BLOCKS.OFFICE_CEILING,
        cubicleWallId: BLOCKS.CUBICLE_WALL,
        filingCabinetId: BLOCKS.FILING_CABINET,
        waterCoolerId: BLOCKS.WATER_COOLER,
        tvId: BLOCKS.TV,
        securityWallId: BLOCKS.SECURITY_WALL,
        securityFloorId: BLOCKS.SECURITY_FLOOR,
        securityCeilingId: BLOCKS.SECURITY_CEILING,
        securityTrimId: BLOCKS.SECURITY_TRIM,
        securityPanelId: BLOCKS.SECURITY_PANEL,
        securityMonitorId: BLOCKS.SECURITY_MONITOR,
        overrideConsoleId: BLOCKS.OVERRIDE_CONSOLE,
        runDoorId: BLOCKS.RUN_DOOR,
        tealTileId: BLOCKS.TEAL_TILE,
        coralTileId: BLOCKS.CORAL_TILE,
        yellowTileId: BLOCKS.YELLOW_TILE,
        poolLightId: BLOCKS.POOL_LIGHT,
        poolLoungerId: BLOCKS.POOL_LOUNGER,
        divingBoardId: BLOCKS.DIVING_BOARD,
        lifebuoyId: BLOCKS.LIFEBUOY,
        partyCheckeredFloorId: BLOCKS.PARTY_CHECKERED_FLOOR,
        giftBoxId: BLOCKS.GIFT_BOX,
        partyBuntingId: BLOCKS.PARTY_BUNTING,
        confettiLightId: BLOCKS.CONFETTI_LIGHT,
        whiteVoidId: BLOCKS.WHITE_VOID,
        hotelDoorId: BLOCKS.HOTEL_DOOR,
        woodenLampPostId: BLOCKS.WOODEN_LAMP_POST,
        placeholderId: BLOCKS.PLACEHOLDER || 254,
      }

      if (this.vhsStage) {
        // Simulated VHS playback stages are built explicitly by vhs_tapes.js
      } else if (this.isModded && Registry.isPrimaryDimension(this.dimension)) {
        let hasTerrainColumns = false
        let hasCustomBiomeColumns = false
        for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
          for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
            const wx = startX + lx
            const wz = startZ + lz
            const biome = this.getBiomeCached(wx, wz, biomeCache)
            if (biome === '__mod_flat__') {
              this.generateModFlatColumn(chunk, lx, lz, ids)
              continue
            }
            const biomeDef = Registry.getBiomeDef(biome)
            if (biomeDef?.terrain) {
              hasTerrainColumns = true
              this.generateModTerrainColumn(chunk, lx, lz, wx, wz, biomeDef, ids)
            } else if (biomeDef) {
              hasCustomBiomeColumns = true
              this.generateCustomBiomeColumn(chunk, lx, lz, wx, wz, biomeDef, ids)
            } else {
              this.generateModFlatColumn(chunk, lx, lz, ids)
            }
          }
        }
        if (hasTerrainColumns) {
          this.stampModTerrainFeaturesForChunk(chunk, ids, biomeCache)
        }
        if (hasCustomBiomeColumns) {
          this.stampCustomBiomeFeaturesForChunk(chunk, ids, biomeCache)
        }
      } else if (this.dimension === 'limbo') {
        this.generateLimboChunk(chunk, ids)
      } else if (this.dimension === 'dream_kids_room') {
        this.generateDreamKidsRoomChunk(chunk, ids)
      } else if (this.dimension === 'dream_storm_castle') {
        this.generateDreamStormCastleChunk(chunk, ids)
      } else if (this.dimension === 'dream_diner') {
        this.generateDreamDinerChunk(chunk, ids)
      } else if (this.dimension === 'dream_space') {
        this.generateDreamSpaceChunk(chunk, ids)
      } else if (this.dimension === 'dream_binary') {
        this.generateDreamBinaryChunk(chunk)
      } else if (this.dimension === 'dream_sky_islands') {
        this.generateDreamSkyIslandsChunk(chunk, ids)
      } else if (this.dimension === 'prologue') {
        this.generatePrologueChunk(chunk, ids)
      } else if (this.dimension === 'vance_pocket') {
        this.generateVancePocketChunk(chunk, ids)
      } else if (this.dimension === 'dream') {
        this.generateDreamChunk(chunk, ids)
      } else if (this.dimension === 'substructure') {
        this.generateSubstructureChunk(chunk, ids)
      } else if (this.dimension === 'run') {
        this.generateRunChunk(chunk, ids)
      } else {
        let hasForestColumns = false
        let hasSuburbColumns = false
        const suburbLotCache = new Map()
        const floorY = this.floorY
        const roofTopY = this.roofTopY
        const biomeBlockCache = new Map()
        const getBiomeBlockSet = (bId) => {
          let cached = biomeBlockCache.get(bId)
          if (cached) return cached
          const isRed = bId === 'red'
          const bDef = Registry.getBiomeDef(bId)
          const resolveId = (idStr, fallback) => {
            if (!idStr) return fallback
            const n = Registry.getBlockNum(idStr)
            return n > 0 ? n : fallback
          }
          cached = {
            wallId: resolveId(bDef?.wallBlock, isRed ? ids.rWall : ids.yWall),
            floorId: resolveId(bDef?.floorBlock, isRed ? ids.rFloor : ids.yFloor),
            ceilId: resolveId(bDef?.ceilingBlock, isRed ? ids.rCeil : ids.yCeil),
            lightId: resolveId(bDef?.lightBlock, isRed ? ids.rLight : ids.yLight),
            fixedCeilY: typeof bDef?.ceilingHeight === 'number' && bDef.ceilingHeight >= 5
              ? Math.min(roofTopY - 1, Math.floor(floorY + bDef.ceilingHeight))
              : -1,
          }
          biomeBlockCache.set(bId, cached)
          return cached
        }
        for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
          for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
            const wx = startX + lx
            const wz = startZ + lz
            const techSite = this.getTechSiteAt(wx, wz)
            if (techSite && !this.isSpawnRoomColumn(wx, wz)) {
              if (techSite.biome === 'security' || techSite.biome === 'override_room') continue
              this.generateTechRoomColumn(chunk, lx, lz, wx, wz, techSite, ids)
              continue
            }
            const armorySite = this.getArmorySiteAt(wx, wz)
            if (armorySite && !this.isSpawnRoomColumn(wx, wz)) {
              this.generateArmoryRoomColumn(chunk, lx, lz, wx, wz, armorySite, ids, biomeCache)
              continue
            }
            const biome = this.getBiomeCached(wx, wz, biomeCache)
            const customOrArchDef = Registry.getBiomeDef(biome)
            const hasCustomArch =
              customOrArchDef &&
              !this.isSpawnRoomColumn(wx, wz) &&
              (!customOrArchDef.builtin ||
                (Array.isArray(customOrArchDef.architectures) && customOrArchDef.architectures.length > 0))

            if (hasCustomArch) {
              this.generateCustomBiomeColumn(chunk, lx, lz, wx, wz, customOrArchDef, ids)
              continue
            }

            if (biome === 'pool') {
              this.generatePoolColumn(chunk, lx, lz, wx, wz, ids, biomeCache)
              continue
            }

            if (biome === 'library') {
              this.generateLibraryColumn(chunk, lx, lz, wx, wz, ids, biomeCache)
              continue
            }

            if (biome === 'forest') {
              hasForestColumns = true
              this.generateForestColumn(chunk, lx, lz, wx, wz, ids, biomeCache)
              continue
            }

            if (biome === 'suburb') {
              hasSuburbColumns = true
              this.generateSuburbColumn(chunk, lx, lz, wx, wz, ids, biomeCache, suburbLotCache)
              continue
            }

            if (biome === 'party') {
              this.generatePartyColumn(chunk, lx, lz, wx, wz, ids, biomeCache)
              continue
            }

            if (biome === 'power') {
              this.generatePowerColumn(chunk, lx, lz, wx, wz, ids, biomeCache)
              continue
            }

            if (biome === 'red' && !this.isSpawnRoomColumn(wx, wz)) {
              this.generateRedColumn(chunk, lx, lz, wx, wz, ids, biomeCache)
              continue
            }

            const col = this.sampleColumn(wx, wz, biome)
            const bSet = col.biome === biome ? getBiomeBlockSet(biome) : getBiomeBlockSet(col.biome)
            const wallId = bSet.wallId
            const floorId = bSet.floorId
            const ceilId = bSet.ceilId
            const lightId = bSet.lightId
            const targetCeilY = bSet.fixedCeilY >= 0 ? bSet.fixedCeilY : col.ceilY

            if (!col.isVoidHole) {
              for (let y = 0; y < floorY; y++) {
                chunk.setLocal(lx, y, lz, ids.stoneId)
              }
              chunk.setLocal(lx, floorY, lz, col.hasOakPlanks && ids.oakPlanksId ? ids.oakPlanksId : floorId)
            }

            // Walls, doors, windows & hanging anomalies up to targetCeilY
            if (col.hasWoodenDoor && ids.woodenDoorId > 0) {
              const doorMeta = (col.doorFacing & 3) | 16 | (col.doorOpen ? 4 : 0)
              chunk.setLocal(lx, floorY + 1, lz, ids.woodenDoorId)
              chunk.setMetaLocal(lx, floorY + 1, lz, doorMeta)
              chunk.setLocal(lx, floorY + 2, lz, ids.woodenDoorId)
              chunk.setMetaLocal(lx, floorY + 2, lz, doorMeta | 8)
              for (let y = floorY + 3; y < targetCeilY; y++) {
                chunk.setLocal(lx, y, lz, wallId)
              }
            } else if (col.hasGlassWindow && ids.glassId > 0) {
              chunk.setLocal(lx, floorY + 1, lz, wallId)
              chunk.setLocal(lx, floorY + 2, lz, ids.glassId)
              chunk.setLocal(lx, floorY + 3, lz, ids.glassId)
              for (let y = floorY + 4; y < targetCeilY; y++) {
                chunk.setLocal(lx, y, lz, wallId)
              }
            } else {
              for (let y = floorY + 1; y < targetCeilY; y++) {
                if (col.isWall) {
                  chunk.setLocal(lx, y, lz, wallId)
                } else if (col.hangingWallFromY && y >= col.hangingWallFromY) {
                  chunk.setLocal(lx, y, lz, wallId)
                }
              }
            }

            if (!col.isVoidHole && !col.isWall && !col.hasWoodenDoor && !col.hasGlassWindow && col.hasFloorSlab) {
              chunk.setLocal(lx, floorY + 1, lz, ids.oakSlabId)
            }

            if (col.isWall || col.hasWoodenDoor || col.hasGlassWindow) {
              chunk.setLocal(lx, targetCeilY, lz, wallId)
            } else if (col.hasLight) {
              chunk.setLocal(lx, targetCeilY, lz, lightId)
            } else {
              chunk.setLocal(lx, targetCeilY, lz, ceilId)
            }

            const topCap = Math.max(roofTopY, targetCeilY + 1)
            for (let y = targetCeilY + 1; y <= topCap; y++) {
              chunk.setLocal(lx, y, lz, wallId)
            }
          }
        }

        this.stampTechSiteStructuresInChunk(chunk)
        this.stampLockdownOverrideSitesInChunk(chunk, ids)
        this.stampArmorySiteStructuresInChunk(chunk)
        this.stampSubstructuresForChunk(chunk, biomeCache)
        this.stampCustomBiomeFeaturesForChunk(chunk, ids, biomeCache)
        this.carveTechDoorApproachesForChunk(chunk, ids)
        this.carveArmoryDoorApproachesForChunk(chunk, ids)
        this.stampMainElevatorsForChunk(chunk, ids, biomeCache)
        if (this.dimension === 'hell') {
          this.stampHellCrossBiomeStructures(chunk, ids)
          this.applyHellMutationsForChunk(chunk, ids)
        }
        if (hasSuburbColumns || this.dimension === 'hell') {
          this.stampSuburbFeaturesForChunk(chunk, ids, biomeCache, suburbLotCache)
        }
        if (hasForestColumns || this.dimension === 'hell') {
          this.stampForestFeaturesForChunk(chunk, ids, biomeCache)
          this.stampForestOutpostForChunk(chunk, ids, biomeCache)
        }
        if (this.dimension === 'hell') {
          this.ensureHellSpawnClearing(chunk, ids)
          this.stampHellEscapeRoomForChunk(chunk, ids)
        }
      }
    }

    if (this.dimension === 'hell') {
      this.replaceAllLightsWithRedInChunk(chunk)
    } else if (this.dimension === 'lockdown') {
      this.replaceCeilingLightsWithRedInChunk(chunk)
    }

    if (this.dimension === 'main' || this.dimension === 'substructure' || this.dimension === 'lockdown') {
      this.scatterBackroomsLoreInChunk(chunk, typeof biomeCache !== 'undefined' ? biomeCache : null)
    }

    this._applyCoveredPathTransformChunk(chunk)

    return this._finalizeChunkInsertion(chunk, typeof biomeCache !== 'undefined' ? biomeCache : null, false)
  }

  _applyCoveredPathTransformChunk(chunk) {
    if (!chunk || chunk.maxDataY < 1) return false
    const transformLut = Registry.coveredTransformId
    const solidLut = Registry.solidFlags
    const dynSolidLut = Registry.dynamicSolidFlags
    const data = chunk.data
    const meta = chunk.meta
    const topY = Math.min(CHUNK_HEIGHT - 2, chunk.maxDataY)
    let changed = false
    for (let ly = 0; ly <= topY; ly++) {
      const yOff = ly << 8
      const upOff = (ly + 1) << 8
      for (let i = 0; i < 256; i++) {
        const targetId = transformLut[data[yOff + i]]
        if (targetId === 0) continue
        const aboveId = data[upOff + i]
        if (aboveId === 0 || solidLut[aboveId] !== 1) continue
        if (dynSolidLut[aboveId] === 1 && (meta[upOff + i] & 4) !== 0) continue
        data[yOff + i] = targetId
        meta[yOff + i] = 0
        changed = true
      }
    }
    if (changed && chunk.modified) {
      this.savedChunkData.set(chunk.key, chunk.data)
      this.savedMetaData.set(chunk.key, chunk.meta)
    }
    return changed
  }

  _finalizeChunkInsertion(chunk, biomeCache = null, skipRebuildLights = false) {
    const cx = chunk.cx
    const cz = chunk.cz
    const intKey = chunkKeyInt(cx, cz)

    chunk._generating = false
    chunk.dirty = true
    chunk.ambientDirty = true
    this.chunks.set(intKey, chunk)
    if (chunk.dirty) this.dirtyChunks.add(chunk)
    if (chunk.growables.size > 0) this.growableChunks.add(chunk)
    this._lastCx = cx
    this._lastCz = cz
    this._lastChunk = chunk

    this.syncChunkWallTexts(chunk, biomeCache)
    if (!skipRebuildLights || chunk.lightsDirty) {
      this.rebuildChunkLights(chunk)
    }
    chunk.lightCache = null

    const startX = cx * CHUNK_WIDTH
    const startZ = cz * CHUNK_DEPTH
    this.invalidateLightFieldsNear(startX, startX + CHUNK_WIDTH - 1, startZ, startZ + CHUNK_DEPTH - 1)
    if (this._flashAnchorCache.size > 0 && this._chunkHasBorderFlashingLight(chunk)) {
      this._invalidateFlashAnchorCacheForChunk(chunk)
    }

    const chunkLights = chunk.lights
    const hasAnyLights = chunkLights.length > 0
    let lightMinX = Infinity, lightMaxX = -Infinity
    let lightMinZ = Infinity, lightMaxZ = -Infinity
    if (hasAnyLights) {
      for (let i = 0; i < chunkLights.length; i++) {
        const l = chunkLights[i]
        if (l.bx < lightMinX) lightMinX = l.bx
        if (l.bx > lightMaxX) lightMaxX = l.bx
        if (l.bz < lightMinZ) lightMinZ = l.bz
        if (l.bz > lightMaxZ) lightMaxZ = l.bz
      }
    }
    // Check if the chunk border has a sky-sealing roof high enough to block lateral sky leaks into neighbor
    const isChunkBorderSealed = (edgeDx, edgeDz, neighborMaxY) => {
      if (chunk.maxDataY < 0) return false
      const topY = Math.min(CHUNK_HEIGHT - 1, chunk.maxDataY)
      const minSealY = Math.max(0, neighborMaxY)
      if (topY < minSealY) return false
      const data = chunk.data
      if (edgeDx !== 0) {
        const lx = edgeDx < 0 ? 0 : CHUNK_WIDTH - 1
        for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
          let topOpaqueY = -1
          const colOff = lx + (lz << 4)
          for (let ly = topY; ly >= minSealY; ly--) {
            const cIdx = colOff + (ly << 8)
            const bid = data[cIdx]
            if (bid !== 0 && Registry.isBlockOpaque(bid, chunk.meta[cIdx])) {
              topOpaqueY = ly
              break
            }
          }
          if (topOpaqueY < minSealY) return false
        }
        return true
      }
      const lz = edgeDz < 0 ? 0 : CHUNK_DEPTH - 1
      for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
        let topOpaqueY = -1
        const colOff = lx + (lz << 4)
        for (let ly = topY; ly >= minSealY; ly--) {
          const cIdx = colOff + (ly << 8)
          const bid = data[cIdx]
          if (bid !== 0 && Registry.isBlockOpaque(bid, chunk.meta[cIdx])) {
            topOpaqueY = ly
            break
          }
        }
        if (topOpaqueY < minSealY) return false
      }
      return true
    }

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dz === 0) continue
        const neighbor = this.getChunkInt(cx + dx, cz + dz)
        if (!neighbor) continue

        const nMinX = (cx + dx) * CHUNK_WIDTH
        const nMaxX = nMinX + CHUNK_WIDTH - 1
        const nMinZ = (cz + dz) * CHUNK_DEPTH
        const nMaxZ = nMinZ + CHUNK_DEPTH - 1
        const lightReachesNeighbor =
          hasAnyLights &&
          lightMaxX + 16 >= nMinX - 1 &&
          lightMinX - 16 <= nMaxX + 1 &&
          lightMaxZ + 16 >= nMinZ - 1 &&
          lightMinZ - 16 <= nMaxZ + 1

        if (dx !== 0 && dz !== 0 && !lightReachesNeighbor) {
          // Only mark diagonal neighbors dirty when the shared corner column is open (affects AO/skylight)
          if (neighbor.dirty && !neighbor._inFlightMeshVer) continue
          const cornerLx = dx < 0 ? 0 : CHUNK_WIDTH - 1
          const cornerLz = dz < 0 ? 0 : CHUNK_DEPTH - 1
          const cornerTopY = Math.min(CHUNK_HEIGHT - 1, Math.max(chunk.maxDataY, neighbor.maxDataY))
          let cornerOpen = false
          for (let ly = 0; ly <= cornerTopY; ly++) {
            const cIdx = cornerLx + (cornerLz << 4) + (ly << 8)
            const bid = chunk.data[cIdx]
            if (bid === 0 || !Registry.isBlockOpaque(bid, chunk.meta[cIdx])) {
              cornerOpen = true
              break
            }
          }
          if (!cornerOpen) continue
        }

        let neighborLightReachesChunk = false
        if (!lightReachesNeighbor && neighbor.lightCache && !neighbor.lightCache.hasSkyLight && neighbor.lights && neighbor.lights.length > 0) {
          const cEndX = startX + CHUNK_WIDTH - 1
          const cEndZ = startZ + CHUNK_DEPTH - 1
          const nLights = neighbor.lights
          for (let i = 0; i < nLights.length; i++) {
            const nl = nLights[i]
            const rad = nl.radius || 16
            if (nl.bx + rad >= startX && nl.bx - rad <= cEndX && nl.bz + rad >= startZ && nl.bz - rad <= cEndZ) {
              neighborLightReachesChunk = true
              break
            }
          }
        }

        if (
          !lightReachesNeighbor &&
          !neighborLightReachesChunk &&
          neighbor.lightCache &&
          !neighbor.lightCache.hasSkyLight &&
          (dx === 0 || isChunkBorderSealed(dx, 0, neighbor.maxDataY)) &&
          (dz === 0 || isChunkBorderSealed(0, dz, neighbor.maxDataY))
        ) {
          // Preserve sealed indoor neighbor lightCache when neither chunk casts light across the shared border
          this.markMeshDirty(cx + dx, cz + dz)
        } else {
          this.markDirty(cx + dx, cz + dz)
        }
      }
    }

    // Automatically enqueue exposed water/lava source blocks (level === 0) so naturally placed fluid flows without disturbing static level-7 puddles
    this._enqueueExposedFluidSourcesInChunk(chunk)

    return chunk
  }

  clearPendingGenKey(cx, cz) {
    this._pendingGenKeys.delete(`${cx | 0},${cz | 0}`)
  }

  adoptGeneratedChunk(payload) {
    if (!payload) return null
    const cx = payload.cx | 0
    const cz = payload.cz | 0
    const keyStr = `${cx},${cz}`
    if (payload.worldUid !== this._worldUid || payload.worldEpoch !== this._worldEpoch) {
      if (payload.worldUid === this._worldUid) this._pendingGenKeys.delete(keyStr)
      return null
    }
    this._pendingGenKeys.delete(keyStr)

    const intKey = chunkKeyInt(cx, cz)
    const existing = this.chunks.get(intKey)
    if (existing) return existing

    // Saved modified chunks take precedence over procedural gen
    if (this.savedChunkData.has(keyStr)) {
      return this.generateChunk(cx, cz)
    }

    if ((Registry.isPrimaryDimension(this.dimension) || this.dimension === 'lockdown') && !this.isModded) {
      const centerWx = cx * CHUNK_WIDTH + 8
      const centerWz = cz * CHUNK_DEPTH + 8
      this._ensureTechRegionsAround(centerWx, centerWz)
      this._ensureArmoryRegionsAround(centerWx, centerWz)
    }

    const chunk = new Chunk(cx, cz, this)
    chunk._generating = true
    chunk.data = new Uint16Array(payload.data)
    chunk.fluid = new Uint8Array(payload.fluid)
    chunk.meta = new Uint8Array(payload.meta)
    chunk.maxDataY = typeof payload.maxDataY === 'number' ? payload.maxDataY : -1
    chunk.lights = Array.isArray(payload.lights) ? payload.lights : []
    chunk.hasCampfire = Boolean(payload.hasCampfire)
    chunk.lightsDirty = false
    if (Array.isArray(payload.growables) && payload.growables.length > 0) {
      for (let i = 0; i < payload.growables.length; i++) {
        chunk.growables.add(payload.growables[i])
      }
    }

    let skipOutpostMobs = false
    if (Array.isArray(payload.outpostsAdded)) {
      for (let i = 0; i < payload.outpostsAdded.length; i++) {
        const k = payload.outpostsAdded[i]
        if (this.populatedOutposts.has(k)) skipOutpostMobs = true
        else this.populatedOutposts.add(k)
      }
    }
    let skipJournalMobs = false
    if (Array.isArray(payload.journalsAdded)) {
      for (let i = 0; i < payload.journalsAdded.length; i++) {
        const k = payload.journalsAdded[i]
        if (this.spawnedJournalChunks.has(k)) skipJournalMobs = true
        else this.spawnedJournalChunks.add(k)
      }
    }
    if (Array.isArray(payload.wormsAdded)) {
      for (let i = 0; i < payload.wormsAdded.length; i++) {
        this.spawnedWormAreas.add(payload.wormsAdded[i])
      }
    }
    if (Array.isArray(payload.pendingMobSpawns)) {
      for (let i = 0; i < payload.pendingMobSpawns.length; i++) {
        const ms = payload.pendingMobSpawns[i]
        if (!ms) continue
        if (ms.id === 'journal' && skipJournalMobs) continue
        if ((ms.id === 'npc' || ms.id === 'balloon') && skipOutpostMobs) continue
        this.pendingMobSpawns.push(ms)
      }
    }
    if (Array.isArray(payload.pendingItemSpawns)) {
      for (let i = 0; i < payload.pendingItemSpawns.length; i++) {
        this.pendingItemSpawns.push(payload.pendingItemSpawns[i])
      }
    }
    if (Array.isArray(payload.containersAdded)) {
      for (let i = 0; i < payload.containersAdded.length; i++) {
        const entry = payload.containersAdded[i]
        if (entry && !this.containers.has(entry[0])) {
          this.containers.set(entry[0], entry[1])
        }
      }
    }

    return this._finalizeChunkInsertion(chunk, null, true)
  }

  _getHellCrossBiomeStructuresPool() {
    if (this._hellStructPool) return this._hellStructPool
    const excluded = new Set([
      'spawn_room',
      'armory_vault',
      'power_calibrator_bay',
      'power_transformer',
      'control_command_hub',
      'server_console_bay',
    ])
    const all = Registry.getAllStructures()
    const pool = []
    for (let i = 0; i < all.length; i++) {
      const st = all[i]
      if (!st?.id || !Array.isArray(st.blocks) || st.blocks.length === 0) continue
      const sid = String(st.id)
      if (excluded.has(sid)) continue
      if (
        sid.startsWith('dream_') ||
        sid.startsWith('run_') ||
        sid.startsWith('hotel_') ||
        sid.startsWith('security_') ||
        sid.startsWith('elevator_') ||
        sid.startsWith('control_') ||
        sid.startsWith('server_') ||
        sid.startsWith('armory_')
      ) {
        continue
      }
      pool.push(st)
    }
    this._hellStructPool = pool
    return pool
  }

  stampHellCrossBiomeStructures(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const structPool = this._getHellCrossBiomeStructuresPool()
    const CELL = 12
    const minGx = Math.floor((startX - 8) / CELL)
    const maxGx = Math.floor((endX + 8) / CELL)
    const minGz = Math.floor((startZ - 8) / CELL)
    const maxGz = Math.floor((endZ + 8) / CELL)

    if (structPool.length > 0) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        for (let gx = minGx; gx <= maxGx; gx++) {
          if (this.hash2D(gx, gz, 6701) >= 0.48) continue
          const st = structPool[Math.floor(this.hash2D(gx, gz, 6703) * structPool.length) % structPool.length]
          if (!st) continue
          const rot = Math.floor(this.hash2D(gx, gz, 6709) * 4) & 3
          const ax = gx * CELL + 2 + Math.floor(this.hash2D(gx, gz, 6719) * 5)
          const az = gz * CELL + 2 + Math.floor(this.hash2D(gx, gz, 6733) * 5)
          if (distSqXZ(ax, az, 8, 8) < 30.25) continue
          const [W = 1, , D = 1] = st.size || [1, 1, 1]
          const rW = (rot & 1) === 0 ? W : D
          const rD = (rot & 1) === 0 ? D : W
          if (ax + rW - 1 < startX || ax > endX || az + rD - 1 < startZ || az > endZ) continue
          if (
            this.isHellEscapeRoomArea(ax, az, 2) ||
            this.isHellEscapeRoomArea(ax + rW - 1, az + rD - 1, 2) ||
            this.isHellEscapeRoomArea(ax + (rW >> 1), az + (rD >> 1), 2)
          ) {
            continue
          }

          // Determine ground elevation around anchor inside this chunk
          let ay = FLOOR_Y + 1
          const sampleX = Math.max(startX, Math.min(endX, ax))
          const sampleZ = Math.max(startZ, Math.min(endZ, az))
          const slx = sampleX - startX
          const slz = sampleZ - startZ
          for (let y = 10; y >= 1; y--) {
            const bid = chunk.getLocal(slx, y, slz)
            if (bid !== BLOCKS.AIR && bid !== ids.waterId) {
              if (y <= 6) ay = y + 1
              break
            }
          }
          if (chunk.getLocal(slx, Math.max(1, ay - 1), slz) === BLOCKS.AIR) continue
          this.stampStructureInChunk(chunk, st, ax, ay, az, rot, false, false, false)
        }
      }
    }

    // Scattered mismatched single-block/tall furnishings (vending machines, beds, diving boards, chests, safes, etc.)
    const scatterCount = 3
    for (let i = 0; i < scatterCount; i++) {
      if (this.hash2D(chunk.cx * 7 + i, chunk.cz * 11 - i, 6761) >= 0.42) continue
      const lx = 2 + Math.floor(this.hash2D(chunk.cx + i, chunk.cz, 6763 + i) * 12)
      const lz = 2 + Math.floor(this.hash2D(chunk.cx, chunk.cz + i, 6779 + i) * 12)
      const wx = startX + lx
      const wz = startZ + lz
      if (distSqXZ(wx, wz, 8, 8) < 20.25) continue
      if (this.isHellEscapeRoomArea(wx, wz, 2)) continue
      const groundBlk = chunk.getLocal(lx, FLOOR_Y, lz)
      if (groundBlk === BLOCKS.AIR || groundBlk === ids.waterId) continue
      if (chunk.getLocal(lx, FLOOR_Y + 1, lz) !== BLOCKS.AIR || chunk.getLocal(lx, FLOOR_Y + 2, lz) !== BLOCKS.AIR) continue

      const roll = this.hash2D(wx, wz, 6781)
      const facing = Math.floor(this.hash2D(wx, wz, 6791) * 4) & 3
      if (roll < 0.18 && ids.vendingMachineId > 0) {
        chunk.setLocal(lx, 4, lz, ids.vendingMachineId)
        chunk.setMetaLocal(lx, 4, lz, facing)
        chunk.setLocal(lx, 5, lz, ids.vendingMachineId)
        chunk.setMetaLocal(lx, 5, lz, facing | 8)
      } else if (roll < 0.34 && ids.safeId > 0) {
        chunk.setLocal(lx, 4, lz, ids.safeId)
        chunk.setMetaLocal(lx, 4, lz, facing)
      } else if (roll < 0.48 && ids.divingBoardId > 0) {
        chunk.setLocal(lx, 4, lz, ids.divingBoardId)
        chunk.setMetaLocal(lx, 4, lz, facing)
      } else if (roll < 0.62 && ids.poolLoungerId > 0) {
        chunk.setLocal(lx, 4, lz, ids.poolLoungerId)
        chunk.setMetaLocal(lx, 4, lz, facing)
      } else if (roll < 0.76 && ids.filingCabinetId > 0) {
        chunk.setLocal(lx, 4, lz, ids.filingCabinetId)
        chunk.setMetaLocal(lx, 4, lz, facing)
      } else if (roll < 0.88 && ids.arcadeMachineId > 0) {
        chunk.setLocal(lx, 4, lz, ids.arcadeMachineId)
        chunk.setMetaLocal(lx, 4, lz, facing)
        chunk.setLocal(lx, 5, lz, ids.arcadeMachineId)
        chunk.setMetaLocal(lx, 5, lz, facing | 8)
      } else if (ids.chestId > 0) {
        chunk.setLocal(lx, 4, lz, ids.chestId)
        chunk.setMetaLocal(lx, 4, lz, facing)
        this.seedContainerFromLootTable('office_chest', wx, 4, wz, wx * 31 + wz * 17)
      }
    }
  }

  applyHellMutationsForChunk(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const cx = chunk.cx
    const cz = chunk.cz

    const mutRoll = this.hash2D(cx, cz, 6803)

    // 1. Sky-breach ceiling holes: tear jagged roofs open to the midnight starry sky & moon
    if (mutRoll < 0.36) {
      const bx = 2 + Math.floor(this.hash2D(cx, cz, 6823) * 10)
      const bz = 2 + Math.floor(this.hash2D(cx, cz, 6827) * 10)
      const rad = 1.6 + this.hash2D(cx, cz, 6829) * 2.2
      for (let lx = Math.max(0, Math.floor(bx - rad - 1)); lx <= Math.min(15, Math.ceil(bx + rad + 1)); lx++) {
        for (let lz = Math.max(0, Math.floor(bz - rad - 1)); lz <= Math.min(15, Math.ceil(bz + rad + 1)); lz++) {
          const wx = startX + lx
          const wz = startZ + lz
          if (this.isHellEscapeRoomArea(wx, wz, 2)) continue
          const dist = Math.hypot(lx - bx, lz - bz)
          const j = this.hash2D(wx, wz, 6833) * 0.75
          if (dist <= rad - j * 0.4) {
            for (let y = FLOOR_Y + 4; y < CHUNK_HEIGHT; y++) {
              chunk.setLocal(lx, y, lz, BLOCKS.AIR)
              chunk.setMetaLocal(lx, y, lz, 0)
            }
          }
        }
      }
    }

    // 2. Jagged floor void chasms / abyssal drops (never inside spawn landing radius or escape room)
    if (this.hash2D(cx, cz, 6841) < 0.24) {
      const vx = 3 + Math.floor(this.hash2D(cx, cz, 6857) * 9)
      const vz = 3 + Math.floor(this.hash2D(cx, cz, 6863) * 9)
      const vRad = 1.2 + this.hash2D(cx, cz, 6869) * 1.4
      for (let lx = Math.max(0, Math.floor(vx - vRad - 1)); lx <= Math.min(15, Math.ceil(vx + vRad + 1)); lx++) {
        for (let lz = Math.max(0, Math.floor(vz - vRad - 1)); lz <= Math.min(15, Math.ceil(vz + vRad + 1)); lz++) {
          const wx = startX + lx
          const wz = startZ + lz
          if (distSqXZ(wx, wz, 8, 8) < 42.25) continue
          if (this.isHellEscapeRoomArea(wx, wz, 3)) continue
          if (distSqXZ(lx, lz, vx, vz) <= vRad * vRad) {
            for (let y = 0; y <= FLOOR_Y; y++) {
              chunk.setLocal(lx, y, lz, BLOCKS.AIR)
              chunk.setMetaLocal(lx, y, lz, 0)
            }
          }
        }
      }
    }

    // 3. Unsettling column/surface corruptions: rust/cracked/crimson bleed, severed pillars, dangling wires, water leaks
    const corruptPatches = 3
    for (let pi = 0; pi < corruptPatches; pi++) {
      if (this.hash2D(cx * 13 + pi, cz * 17 - pi, 6871) >= 0.65) continue
      const px = Math.floor(this.hash2D(cx + pi, cz, 6883 + pi) * 16)
      const pz = Math.floor(this.hash2D(cx, cz + pi, 6899 + pi) * 16)
      const kind = this.hash2D(cx - pi, cz + pi, 6907)
      const rSpan = 1 + Math.floor(this.hash2D(cx + pi * 3, cz - pi * 5, 6911) * 2)

      for (let dx = -rSpan; dx <= rSpan; dx++) {
        for (let dz = -rSpan; dz <= rSpan; dz++) {
          const lx = px + dx
          const lz = pz + dz
          if (lx < 0 || lx >= CHUNK_WIDTH || lz < 0 || lz >= CHUNK_DEPTH) continue
          const wx = startX + lx
          const wz = startZ + lz
          if (distSqXZ(wx, wz, 8, 8) < 9.0) continue
          if (this.isHellEscapeRoomArea(wx, wz, 2)) continue
          if (this.hash2D(wx, wz, 6917) < 0.25) continue

          if (kind < 0.35) {
            // Cracked / rusted decay & red floor bleed
            const fl = chunk.getLocal(lx, FLOOR_Y, lz)
            if (fl !== BLOCKS.AIR && fl !== ids.waterId) {
              const bleed = this.hash2D(wx, wz, 6947) < 0.45
                ? (ids.rFloor || ids.crackedConcreteId)
                : (ids.crackedConcreteId || ids.rustedMetalId)
              if (bleed) chunk.setLocal(lx, FLOOR_Y, lz, bleed)
            }
            for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 5; y++) {
              const wb = chunk.getLocal(lx, y, lz)
              if (wb !== BLOCKS.AIR && wb !== ids.waterId && !this._isHellLightCandidateId(wb)) {
                const rotWall = this.hash2D(wx + y, wz - y, 6949) < 0.4
                  ? (ids.rWall || ids.rustedMetalId)
                  : (ids.rustedMetalId || ids.crackedConcreteId)
                if (rotWall) chunk.setLocal(lx, y, lz, rotWall)
              }
            }
          } else if (kind < 0.58) {
            // Hanging severed masonry / floating wall anomaly
            for (let y = FLOOR_Y + 3; y <= FLOOR_Y + 6; y++) {
              if (chunk.getLocal(lx, y, lz) === BLOCKS.AIR && this.hash2D(wx, wz + y, 6959) < 0.45) {
                chunk.setLocal(lx, y, lz, ids.crackedConcreteId || ids.rWall || ids.stoneId)
              }
            }
          } else if (kind < 0.80) {
            // Torn interior wall breaches revealing adjacent chaotic biomes + dangling wires
            if (dx === 0 && dz === 0) {
              for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 3; y++) {
                if (chunk.getLocal(lx, y, lz) !== BLOCKS.AIR) {
                  chunk.setLocal(lx, y, lz, BLOCKS.AIR)
                  chunk.setMetaLocal(lx, y, lz, 0)
                }
              }
            } else if (ids.hangingWiresId > 0 && chunk.getLocal(lx, FLOOR_Y + 6, lz) === BLOCKS.AIR && chunk.getLocal(lx, FLOOR_Y + 7, lz) !== BLOCKS.AIR) {
              if (this.hash2D(wx, wz, 6961) < 0.45) {
                chunk.setLocal(lx, FLOOR_Y + 6, lz, ids.hangingWiresId)
              }
            }
          } else {
            // Flooded floor depression / water leak
            const fl = chunk.getLocal(lx, FLOOR_Y, lz)
            if (fl !== BLOCKS.AIR && fl !== ids.waterId && chunk.getLocal(lx, FLOOR_Y + 1, lz) === BLOCKS.AIR) {
              chunk.setLocal(lx, FLOOR_Y, lz, ids.waterId)
              chunk.setFluidLocal(lx, FLOOR_Y, lz, 7)
            }
          }
        }
      }
    }
  }

  ensureHellSpawnClearing(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    if (endX < 7 || startX > 9 || endZ < 7 || startZ > 9) return

    for (let wx = 7; wx <= 9; wx++) {
      for (let wz = 7; wz <= 9; wz++) {
        if (wx < startX || wx > endX || wz < startZ || wz > endZ) continue
        const lx = wx - startX
        const lz = wz - startZ
        for (let y = 0; y < FLOOR_Y; y++) {
          if (chunk.getLocal(lx, y, lz) === BLOCKS.AIR) {
            chunk.setLocal(lx, y, lz, ids.stoneId)
          }
        }
        const fl = chunk.getLocal(lx, FLOOR_Y, lz)
        if (fl === BLOCKS.AIR || fl === ids.waterId) {
          chunk.setLocal(lx, FLOOR_Y, lz, ids.crackedConcreteId || ids.rFloor || ids.stoneId)
          chunk.setFluidLocal(lx, FLOOR_Y, lz, 0)
        }
        for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 3; y++) {
          chunk.setLocal(lx, y, lz, BLOCKS.AIR)
          chunk.setMetaLocal(lx, y, lz, 0)
          chunk.setFluidLocal(lx, y, lz, 0)
        }
      }
    }
  }

  _computeHellEscapeRoomSite() {
    const angle = this.hash2D(this.seed, 9101, 9103) * Math.PI * 2
    const dist = 95 + this.hash2D(this.seed, 9109, 9119) * 40
    const cx = Math.round(8 + Math.cos(angle) * dist)
    const cz = Math.round(8 + Math.sin(angle) * dist)
    const toSpawnX = 8 - cx
    const toSpawnZ = 8 - cz
    let facing = 0
    if (Math.abs(toSpawnX) >= Math.abs(toSpawnZ)) {
      facing = toSpawnX >= 0 ? 3 : 1
    } else {
      facing = toSpawnZ >= 0 ? 0 : 2
    }
    const { fwd } = this.getElevatorBasis(facing)
    return {
      cx,
      cz,
      facing,
      doorX: cx + fwd[0] * 4,
      doorZ: cz + fwd[1] * 4,
    }
  }

  isHellEscapeRoomArea(wx, wz, pad = 0) {
    const room = this.hellEscapeRoom
    if (!room || this.dimension !== 'hell') return false
    const { fwd, right } = this.getElevatorBasis(room.facing)
    const dx = wx - room.cx
    const dz = wz - room.cz
    const u = dx * right[0] + dz * right[1]
    const v = dx * fwd[0] + dz * fwd[1]
    return (
      (Math.abs(u) <= 4 + pad && Math.abs(v) <= 4 + pad) ||
      (Math.abs(u) <= 2 + pad && v >= 4 && v <= 8 + pad)
    )
  }

  isHellEscapeRoomProtectedBlock(wx, wy, wz) {
    const room = this.hellEscapeRoom
    if (!room || this.dimension !== 'hell') return false
    if (wy < 0 || wy > 9) return false
    const { fwd, right } = this.getElevatorBasis(room.facing)
    const dx = wx - room.cx
    const dz = wz - room.cz
    const u = dx * right[0] + dz * right[1]
    const v = dx * fwd[0] + dz * fwd[1]
    return Math.abs(u) <= 4 && Math.abs(v) <= 4
  }
  isDimensionProtectedBlock(wx, wy, wz) {
    if (!this.dimension) return false
    const bid = this.getBlock(wx, wy, wz)
    if (!bid) return false
    return Registry.isProtectedInDimension(bid, this.dimension)
  }

  isDreamDinerProtectedBlock(wx, wy, wz) {
    return this.dimension === 'dream_diner' && this.isDimensionProtectedBlock(wx, wy, wz)
  }

  isInsideHellEscapeRoom(px, py, pz) {
    const room = this.hellEscapeRoom
    if (!room || this.dimension !== 'hell') return false
    const { fwd, right } = this.getElevatorBasis(room.facing)
    const dx = px - (room.cx + 0.5)
    const dz = pz - (room.cz + 0.5)
    const u = dx * right[0] + dz * right[1]
    const v = dx * fwd[0] + dz * fwd[1]
    return Math.abs(u) <= 2.75 && v >= -2.75 && v <= 3.15 && py >= 3.2 && py <= 7.8
  }

  stampHellEscapeRoomForChunk(chunk, ids) {
    const room = this.hellEscapeRoom
    if (!room || this.dimension !== 'hell') return
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const minX = room.cx - 8
    const maxX = room.cx + 8
    const minZ = room.cz - 8
    const maxZ = room.cz + 8
    if (endX < minX || startX > maxX || endZ < minZ || startZ > maxZ) return

    const { fwd, right } = this.getElevatorBasis(room.facing)
    const whiteVoidId = ids.whiteVoidId || BLOCKS.WHITE_VOID || 116
    const outerWallA = ids.securityWallId || ids.crackedConcreteId || ids.concreteId || ids.stoneId
    const outerWallB = ids.crackedConcreteId || ids.rustedMetalId || outerWallA
    const outerTrim = ids.securityTrimId || ids.rustedMetalId || outerWallA
    const outerFloor = ids.securityFloorId || ids.crackedConcreteId || ids.concreteId || ids.stoneId
    const jambId = ids.hazardStripeId || outerTrim
    const doorId = ids.woodenDoorId || BLOCKS.WOODEN_DOOR || 56
    const doorBeaconLightId = ids.redFlashingLightId || BLOCKS.RED_FLASHING_LIGHT || 0
    const subStone = ids.stoneId || outerWallA

    for (let u = -4; u <= 4; u++) {
      for (let v = -4; v <= 8; v++) {
        const isBunker = Math.abs(u) <= 4 && Math.abs(v) <= 4
        const isPorch = Math.abs(u) <= 2 && v >= 5 && v <= 8
        if (!isBunker && !isPorch) continue

        const wx = room.cx + u * right[0] + v * fwd[0]
        const wz = room.cz + u * right[1] + v * fwd[1]
        if (wx < startX || wx > endX || wz < startZ || wz > endZ) continue
        const lx = wx - startX
        const lz = wz - startZ

        // Solid foundation up to y=2
        for (let y = 0; y <= 2; y++) {
          chunk.setLocal(lx, y, lz, subStone)
          chunk.setMetaLocal(lx, y, lz, 0)
          chunk.setFluidLocal(lx, y, lz, 0)
        }

        if (isPorch) {
          if (chunk.getLocal(lx, FLOOR_Y, lz) === BLOCKS.AIR || chunk.getLocal(lx, FLOOR_Y, lz) === ids.waterId) {
            chunk.setLocal(lx, FLOOR_Y, lz, outerFloor)
            chunk.setMetaLocal(lx, FLOOR_Y, lz, 0)
            chunk.setFluidLocal(lx, FLOOR_Y, lz, 0)
          }
          for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 4; y++) {
            chunk.setLocal(lx, y, lz, BLOCKS.AIR)
            chunk.setMetaLocal(lx, y, lz, 0)
            chunk.setFluidLocal(lx, y, lz, 0)
          }
          continue
        }

        const isOuterEdge = Math.abs(u) === 4 || Math.abs(v) === 4
        const isCorner = Math.abs(u) === 4 && Math.abs(v) === 4
        const isInnerBox = Math.abs(u) <= 3 && Math.abs(v) <= 3
        const isInnerWall = isInnerBox && (Math.abs(u) === 3 || Math.abs(v) === 3)
        const isInnerFloorOrCeil = isInnerBox && !isInnerWall

        // Clear sky above the bunker roof
        for (let y = 10; y < CHUNK_HEIGHT; y++) {
          chunk.setLocal(lx, y, lz, BLOCKS.AIR)
          chunk.setMetaLocal(lx, y, lz, 0)
          chunk.setFluidLocal(lx, y, lz, 0)
        }

        // Solid dark industrial roof at y=9 so no white_void is visible from outside/above
        chunk.setLocal(lx, 9, lz, isOuterEdge ? outerTrim : outerWallA)
        chunk.setMetaLocal(lx, 9, lz, 0)
        chunk.setFluidLocal(lx, 9, lz, 0)

        if (isOuterEdge) {
          // Dark threshold floor at y=3
          chunk.setLocal(lx, 3, lz, (u === 0 && v === 4) ? outerFloor : (isCorner ? outerTrim : outerWallA))
          chunk.setMetaLocal(lx, 3, lz, 0)
          chunk.setFluidLocal(lx, 3, lz, 0)

          for (let y = 4; y <= 8; y++) {
            let blk = outerWallA
            let meta = 0
            if (isCorner || y === 8) {
              blk = outerTrim
            } else if (v === 4 && u === 0 && (y === 4 || y === 5)) {
              blk = doorId
              meta = (room.facing & 3) | 16 | (y === 5 ? 8 : 0)
            } else if (v === 4 && u === 0 && y === 6 && doorBeaconLightId > 0) {
              blk = doorBeaconLightId
            } else if (v === 4 && Math.abs(u) === 1 && (y === 4 || y === 5)) {
              blk = jambId
            } else if (this.hash2D(wx + y * 3, wz - y * 5, 9137) < 0.34) {
              blk = outerWallB
            }
            chunk.setLocal(lx, y, lz, blk)
            chunk.setMetaLocal(lx, y, lz, meta)
            chunk.setFluidLocal(lx, y, lz, 0)
          }
          continue
        }

        // Inner white-void shell (|u|<=3 && |v|<=3)
        chunk.setLocal(lx, 3, lz, whiteVoidId)
        chunk.setMetaLocal(lx, 3, lz, 0)
        chunk.setFluidLocal(lx, 3, lz, 0)

        chunk.setLocal(lx, 8, lz, whiteVoidId)
        chunk.setMetaLocal(lx, 8, lz, 0)
        chunk.setFluidLocal(lx, 8, lz, 0)

        for (let y = 4; y <= 7; y++) {
          const isInnerDoorway = u === 0 && v === 3 && (y === 4 || y === 5)
          const blk = isInnerWall && !isInnerDoorway ? whiteVoidId : BLOCKS.AIR
          chunk.setLocal(lx, y, lz, blk)
          chunk.setMetaLocal(lx, y, lz, 0)
          chunk.setFluidLocal(lx, y, lz, 0)
        }
        if (isInnerFloorOrCeil) {
          // Ensure no lingering fluid/meta in inner floor/ceil
          chunk.setFluidLocal(lx, 3, lz, 0)
        }
      }
    }
  }

  _getHellLightReplaceSet() {
    if (this._hellLightReplaceSet) return this._hellLightReplaceSet
    const s = new Set()
    const explicit = [
      BLOCKS.FLASHING_LIGHT,
      BLOCKS.GREEN_FLASHING_LIGHT,
      BLOCKS.PINK_FLASHING_LIGHT,
      BLOCKS.CONFETTI_LIGHT,
      BLOCKS.POOL_LIGHT,
      BLOCKS.WALL_SCONCE,
      BLOCKS.CANDELABRA,
    ]
    for (let i = 0; i < explicit.length; i++) {
      if (explicit[i] > 0) s.add(explicit[i])
    }
    const allBiomes = Registry.getAllBiomes()
    for (let i = 0; i < allBiomes.length; i++) {
      const lb = allBiomes[i]?.lightBlock
      if (!lb) continue
      const num = Registry.getBlockNum(lb)
      if (num > 0 && num !== BLOCKS.RED_FLASHING_LIGHT) s.add(num)
    }
    this._hellLightReplaceSet = s
    return s
  }

  _isHellLightCandidateId(blockId) {
    if (!blockId) return false
    return blockId === BLOCKS.RED_FLASHING_LIGHT || this._getHellLightReplaceSet().has(blockId)
  }

  replaceAllLightsWithRedInChunk(chunk) {
    const redLightId = BLOCKS.RED_FLASHING_LIGHT
    if (!chunk || !redLightId) return
    const replaceSet = this._getHellLightReplaceSet()
    const data = chunk.data
    const meta = chunk.meta
    let changed = false
    for (let i = 0; i < data.length; i++) {
      const id = data[i]
      if (id !== BLOCKS.AIR && replaceSet.has(id)) {
        data[i] = redLightId
        meta[i] = 0
        changed = true
      }
    }
    if (changed) {
      chunk.lightsDirty = true
      chunk.dirty = true
    }
  }

  _getCeilingFixtureLightSet() {
    if (this._ceilingFixtureLightSet) return this._ceilingFixtureLightSet
    const s = new Set()
    const ceilingIds = [
      BLOCKS.FLASHING_LIGHT,
      BLOCKS.GREEN_FLASHING_LIGHT,
      BLOCKS.PINK_FLASHING_LIGHT,
      BLOCKS.CONFETTI_LIGHT,
      BLOCKS.POOL_LIGHT,
    ]
    for (let i = 0; i < ceilingIds.length; i++) {
      if (ceilingIds[i] > 0 && ceilingIds[i] !== BLOCKS.RED_FLASHING_LIGHT) s.add(ceilingIds[i])
    }
    this._ceilingFixtureLightSet = s
    return s
  }

  replaceCeilingLightsWithRedInChunk(chunk) {
    const redLightId = BLOCKS.RED_FLASHING_LIGHT
    if (!chunk || !redLightId) return
    const replaceSet = this._getCeilingFixtureLightSet()
    const data = chunk.data
    const meta = chunk.meta
    let changed = false
    for (let i = 0; i < data.length; i++) {
      const id = data[i]
      if (id !== BLOCKS.AIR && replaceSet.has(id)) {
        data[i] = redLightId
        meta[i] = 0
        changed = true
      }
    }
    if (changed) {
      chunk.lightsDirty = true
      chunk.dirty = true
    }
  }

  // ELEVATORS & SUBSTRUCTURE DIMENSION (HOTEL)
  getElevatorBasis(facing) {
    const f = facing & 3
    if (f === 0) return { fwd: [0, 1], right: [1, 0] }
    if (f === 1) return { fwd: [-1, 0], right: [0, 1] }
    if (f === 2) return { fwd: [0, -1], right: [-1, 0] }
    return { fwd: [1, 0], right: [0, -1] }
  }

  getElevatorArrivalPose(site) {
    if (!site) return null
    const { fwd } = this.getElevatorBasis(site.facing)
    // Yaw facing outward from the elevator door:
    // +Z (0) => yaw 90, -X (1) => yaw 180, -Z (2) => yaw -90, +X (3) => yaw 0
    const yawByFacing = [90, 180, -90, 0]
    return {
      x: site.ex + 0.5 + fwd[0] * 0.25,
      y: this.floorY + 1.0,
      z: site.ez + 0.5 + fwd[1] * 0.25,
      yaw: yawByFacing[site.facing & 3] ?? 90,
      doorX: site.ex + fwd[0] * 2,
      doorZ: site.ez + fwd[1] * 2,
    }
  }

  _probeMainElevatorColumn(wx, wz) {
    if (this.isSpawnRoomColumn(wx, wz) || this.getTechSiteAt(wx, wz) || this.getArmorySiteAt(wx, wz)) {
      return { isOutdoor: false, isSpecial: true, solidWall: false, openDryWalkable: false }
    }
    const biome = this.getBiome(wx, wz)
    if (Registry.isOutdoorBiome(biome) || Registry.isDreamRealm(biome)) {
      return { isOutdoor: true, isSpecial: false, solidWall: false, openDryWalkable: false }
    }
    if (biome === 'default' || biome === 'red') {
      const col = this.sampleColumn(wx, wz)
      const solidWall = Boolean(col.isWall) && !col.hasWoodenDoor
      const openDryWalkable = !col.isWall && !col.hasWoodenDoor && !col.hasGlassWindow && !col.isVoidHole && !col.hasFloorSlab && !col.hasOakPlanks && !col.hangingWallFromY && !col.isSpecialFeature
      return { isOutdoor: false, isSpecial: false, solidWall, openDryWalkable }
    }
    if (biome === 'party') {
      const cell = this._evalPartyCell(wx, wz)
      return { isOutdoor: false, isSpecial: false, solidWall: cell.isWall, openDryWalkable: Boolean(cell.openDryWalkable) }
    }
    if (biome === 'power') {
      const cell = this._evalPowerCell(wx, wz)
      return { isOutdoor: false, isSpecial: false, solidWall: cell.solidWall, openDryWalkable: cell.openDryWalkable }
    }
    if (biome === 'library') {
      const cell = this._evalLibraryCell(wx, wz)
      return { isOutdoor: false, isSpecial: false, solidWall: cell.solidWall, openDryWalkable: !cell.solidWall && !cell.hasStairOrLadder }
    }
    if (biome === 'pool') {
      const cell = this._evalPoolCell(wx, wz)
      return { isOutdoor: false, isSpecial: false, solidWall: cell.solidWall, openDryWalkable: cell.openDryWalkable }
    }
    return { isOutdoor: false, isSpecial: true, solidWall: false, openDryWalkable: false }
  }

  _evaluateMainElevatorCandidate(ex, ez, facing) {
    const { fwd, right } = this.getElevatorBasis(facing)

    // Mandatory exposed check: door threshold & button side tile + 2-block approach must be open dry floor
    for (const [along, side] of [[3, 0], [4, 0], [3, 1], [4, 1]]) {
      const wx = ex + fwd[0] * along + right[0] * side
      const wz = ez + fwd[1] * along + right[1] * side
      const p = this._probeMainElevatorColumn(wx, wz)
      if (p.isOutdoor || p.isSpecial || !p.openDryWalkable) return null
    }
    const leftEntry = this._probeMainElevatorColumn(ex + fwd[0] * 3 - right[0], ez + fwd[1] * 3 - right[1])
    if (leftEntry.isOutdoor || leftEntry.isSpecial) return null

    let wallCount = 0
    let flankWalls = 0
    for (let along = -2; along <= 2; along++) {
      for (let side = -2; side <= 2; side++) {
        const wx = ex + fwd[0] * along + right[0] * side
        const wz = ez + fwd[1] * along + right[1] * side
        const p = this._probeMainElevatorColumn(wx, wz)
        if (p.isOutdoor || p.isSpecial) return null
        if (along === 2 && side === 0) continue
        if (p.solidWall) {
          wallCount++
          if ((along === 2 && (side === -1 || side === 1)) || (along === 1 && (side === -2 || side === 2))) {
            flankWalls++
          }
        }
      }
    }
    return { ex, ez, facing, wallCount, flankWalls, score: wallCount * 4 + flankWalls * 6 }
  }

  getMainElevatorForCell(gx, gz) {
    const key = chunkKeyInt(gx, gz)
    if (this._mainElevatorCache.has(key)) return this._mainElevatorCache.get(key)
    if ((this.dimension !== 'main' && this.dimension !== 'lockdown') || this.seed === DEV_SEED) {
      this._mainElevatorCache.set(key, null)
      return null
    }
    // Keep Main elevators noticeably sparser outside the origin cell
    if ((gx !== 0 || gz !== 0) && this.hash2D(gx, gz, 9131) >= 0.50) {
      this._mainElevatorCache.set(key, null)
      return null
    }

    const baseX = gx * MAIN_ELEVATOR_CELL
    const baseZ = gz * MAIN_ELEVATOR_CELL
    const anchors = []
    if (gx === 0 && gz === 0) {
      anchors.push([46, 46], [56, 36], [36, 56], [68, 48], [48, 68], [84, 52])
    } else {
      for (let i = 0; i < 8; i++) {
        const h1 = this.hash2D(gx * 13 + i, gz * 7 - i, 9101)
        const h2 = this.hash2D(gx * 19 - i, gz * 11 + i, 9109)
        anchors.push([
          baseX + 24 + Math.floor(h1 * (MAIN_ELEVATOR_CELL - 48)),
          baseZ + 24 + Math.floor(h2 * (MAIN_ELEVATOR_CELL - 48)),
        ])
      }
    }

    let bestStrict = null
    let bestFallback = null
    const faceBase = Math.floor(this.hash2D(gx, gz, 9117) * 4) & 3

    for (let ai = 0; ai < anchors.length; ai++) {
      const [ax, az] = anchors[ai]
      for (let dz = -6; dz <= 6; dz += 2) {
        for (let dx = -6; dx <= 6; dx += 2) {
          const ex = ax + dx
          const ez = az + dz
          if (distSqXZ(ex, ez, 8, 8) < 1156) continue
          if (this.isNearTechSite(ex, ez, 10) || this.isNearArmorySite(ex, ez, 10)) continue
          if (
            this.getBiome(ex, ez) === 'pool' ||
            this.getBiome(ex - 8, ez - 8) === 'pool' ||
            this.getBiome(ex + 8, ez - 8) === 'pool' ||
            this.getBiome(ex - 8, ez + 8) === 'pool' ||
            this.getBiome(ex + 8, ez + 8) === 'pool'
          ) continue
          for (let fi = 0; fi < 4; fi++) {
            const facing = (faceBase + fi) & 3
            const res = this._evaluateMainElevatorCandidate(ex, ez, facing)
            if (!res) continue
            if (res.flankWalls >= 2 && res.wallCount >= 10) {
              if (!bestStrict || res.score > bestStrict.score) bestStrict = res
            } else if (res.flankWalls >= 1 && res.wallCount >= 6) {
              if (!bestFallback || res.score > bestFallback.score) bestFallback = res
            }
          }
        }
      }
      if (bestStrict && bestStrict.wallCount >= 16) break
    }

    const chosen = bestStrict || bestFallback
    const site = chosen
      ? { ex: chosen.ex, ez: chosen.ez, facing: chosen.facing, biome: this.getBiome(chosen.ex, chosen.ez), kind: 'main_to_substructure' }
      : null
    this._mainElevatorCache.set(key, site)
    return site
  }

  getSubstructureEntryElevator() {
    return { ex: 0, ez: -8, facing: 0, biome: 'hotel', kind: 'substructure_entry' }
  }

  getSubstructureExitElevatorForCell(egx, egz) {
    const key = chunkKeyInt(egx, egz)
    if (this._exitElevatorCache.has(key)) return this._exitElevatorCache.get(key)
    const isOrigin = egx === 0 && egz === 0
    if (!isOrigin && this.hash2D(egx, egz, 9419) >= 0.75) {
      this._exitElevatorCache.set(key, null)
      return null
    }
    const cellsPerExit = Math.max(1, Math.round(SUBSTRUCTURE_EXIT_CELL / SUBSTRUCTURE_HOTEL_CELL))
    let hx
    let hz
    if (isOrigin) {
      // Avoid Lobby (0,0) and Origin Arcade (2,0) while keeping a nearby return elevator in (0,0)
      hx = this.hash2D(egx, egz, 9401) < 0.5 ? 0 : 2
      hz = 2
    } else {
      const subX = Math.floor(this.hash2D(egx, egz, 9401) * (cellsPerExit / 2)) * 2
      const subZ = Math.floor(this.hash2D(egx, egz, 9407) * (cellsPerExit / 2)) * 2
      hx = egx * cellsPerExit + subX
      hz = egz * cellsPerExit + subZ
    }
    const ox = hx * SUBSTRUCTURE_HOTEL_CELL - 12
    const oz = hz * SUBSTRUCTURE_HOTEL_CELL - 12
    // Nested inside NE room wall flush with open N-S corridor (rlx=15..19, rlz=2..6, door rlx=15 facing West, button rlx=14, rlz=5)
    const site = {
      ex: ox + 17,
      ez: oz + 4,
      facing: 1,
      hx,
      hz,
      biome: 'hotel',
      kind: 'substructure_to_main',
    }
    this._exitElevatorCache.set(key, site)
    return site
  }

  findElevatorNear(wx, wz, maxDist = 4.5) {
    if (this.dimension === 'main' || this.dimension === 'lockdown') {
      const cgx = Math.floor(wx / MAIN_ELEVATOR_CELL)
      const cgz = Math.floor(wz / MAIN_ELEVATOR_CELL)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const site = this.getMainElevatorForCell(cgx + dx, cgz + dz)
          if (!site) continue
          if (Math.abs(wx - (site.ex + 0.5)) <= maxDist && Math.abs(wz - (site.ez + 0.5)) <= maxDist) {
            return site
          }
        }
      }
      return null
    }
    if (this.dimension === 'substructure') {
      const entry = this.getSubstructureEntryElevator()
      if (Math.abs(wx - (entry.ex + 0.5)) <= maxDist && Math.abs(wz - (entry.ez + 0.5)) <= maxDist) {
        return entry
      }
      const cgx = Math.floor((wx + 12) / SUBSTRUCTURE_EXIT_CELL)
      const cgz = Math.floor((wz + 12) / SUBSTRUCTURE_EXIT_CELL)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const site = this.getSubstructureExitElevatorForCell(cgx + dx, cgz + dz)
          if (!site) continue
          if (Math.abs(wx - (site.ex + 0.5)) <= maxDist && Math.abs(wz - (site.ez + 0.5)) <= maxDist) {
            return site
          }
        }
      }
      return null
    }
    return null
  }

  isInsideElevatorCabin(site, wx, wy, wz) {
    if (!site) return false
    if (wy < this.floorY + 0.5 || wy > this.floorY + 3.5) return false
    const { fwd, right } = this.getElevatorBasis(site.facing)
    const dx = wx - (site.ex + 0.5)
    const dz = wz - (site.ez + 0.5)
    const along = dx * fwd[0] + dz * fwd[1]
    const side = dx * right[0] + dz * right[1]
    return Math.abs(along) <= 1.25 && Math.abs(side) <= 1.25
  }

  _minDistSqToGridCell(gx, gz, cellSize, offset, wx, wz) {
    const x0 = gx * cellSize - offset
    const z0 = gz * cellSize - offset
    const x1 = x0 + cellSize
    const z1 = z0 + cellSize
    const dx = wx < x0 ? x0 - wx : (wx > x1 ? wx - x1 : 0)
    const dz = wz < z0 ? z0 - wz : (wz > z1 ? wz - z1 : 0)
    return dx * dx + dz * dz
  }

  getClosestMainElevator(wx = 0, wz = 0, maxRing = 6) {
    if (this.dimension !== 'main' || this.seed === DEV_SEED) return null
    const cgx = Math.floor(wx / MAIN_ELEVATOR_CELL)
    const cgz = Math.floor(wz / MAIN_ELEVATOR_CELL)
    let best = null
    let bestD2 = Infinity
    for (let r = 0; r <= maxRing; r++) {
      const ringFloorMin = r <= 1 ? 0 : (r - 1) * MAIN_ELEVATOR_CELL
      if (best && ringFloorMin * ringFloorMin >= bestD2) break
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const gx = cgx + dx
          const gz = cgz + dz
          if (best && this._minDistSqToGridCell(gx, gz, MAIN_ELEVATOR_CELL, 0, wx, wz) >= bestD2) continue
          const s = this.getMainElevatorForCell(gx, gz)
          if (!s || s.kind !== 'main_to_substructure') continue
          const d2 = (s.ex + 0.5 - wx) * (s.ex + 0.5 - wx) + (s.ez + 0.5 - wz) * (s.ez + 0.5 - wz)
          if (d2 < bestD2) {
            bestD2 = d2
            best = s
          }
        }
      }
    }
    return best
  }

  getNearestSubstructureExitElevatorPos(wx = 0, wz = 0, maxRing = 6) {
    if (this.dimension !== 'substructure') return null
    const cgx = Math.floor((wx + 12) / SUBSTRUCTURE_EXIT_CELL)
    const cgz = Math.floor((wz + 12) / SUBSTRUCTURE_EXIT_CELL)
    let best = null
    let bestD2 = Infinity
    for (let r = 0; r <= maxRing; r++) {
      const ringFloorMin = r <= 1 ? 0 : (r - 1) * SUBSTRUCTURE_EXIT_CELL
      if (best && ringFloorMin * ringFloorMin >= bestD2) break
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const gx = cgx + dx
          const gz = cgz + dz
          if (best && this._minDistSqToGridCell(gx, gz, SUBSTRUCTURE_EXIT_CELL, 12, wx, wz) >= bestD2) continue
          const s = this.getSubstructureExitElevatorForCell(gx, gz)
          if (!s || s.kind !== 'substructure_to_main') continue
          const d2 = (s.ex + 0.5 - wx) * (s.ex + 0.5 - wx) + (s.ez + 0.5 - wz) * (s.ez + 0.5 - wz)
          if (d2 < bestD2) {
            bestD2 = d2
            best = s
          }
        }
      }
    }
    return best
  }

  generateRunChunk(chunk, ids) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const runCfg = Registry.getStructure('run_gauntlet')?.proceduralConfig || {}
    const minX = Number.isFinite(runCfg.minX) ? runCfg.minX : -14
    const maxX = Number.isFinite(runCfg.maxX) ? runCfg.maxX : 14
    const minZ = Number.isFinite(runCfg.minZ) ? runCfg.minZ : -228
    const maxZ = Number.isFinite(runCfg.maxZ) ? runCfg.maxZ : 14
    const segLen = Math.max(1, Number(runCfg.segmentLength) || 14)
    const segStartZ = Number.isFinite(runCfg.startZ) ? runCfg.startZ : 2
    const segEndZ = Number.isFinite(runCfg.endZ) ? runCfg.endZ : -209
    const exitDoor = Array.isArray(runCfg.exitDoorPos) ? runCfg.exitDoorPos : [0, 5, -221]
    const {
      stoneId, oakPlanksId, yFloor, yWall, yCeil, yLight,
      rLight, pineLogId, pineLeavesId, dirtId, waterId, whiteTileId,
      pipeId, deskId, tvId, hangingWiresId, partyTableId, cakeId,
      castleCarpetId, hotelTrimId, arcadeMachineId,
      securityFloorId, securityWallId, securityCeilingId, securityTrimId, greenFlashingLightId, runDoorId,
    } = ids
    const resBlk = (name, fb) => (name ? (Registry.getBlockNum(name) || fb) : fb)

    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wx = startX + lx
        const wz = startZ + lz
        if (wx < minX || wx > maxX || wz > maxZ || wz < minZ) continue

        const absX = Math.abs(wx)

        // 1. Starting Safe Landing Chamber (z: 2..12, x: -5..5)
        if (wz >= segStartZ && wz <= 12) {
          if (absX > 5) continue
          for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, stoneId)
          const onEdge = absX === 5 || wz === 12
          chunk.setLocal(lx, FLOOR_Y, lz, onEdge ? securityTrimId : securityFloorId)
          if (onEdge) {
            for (let y = FLOOR_Y + 1; y <= 9; y++) {
              chunk.setLocal(lx, y, lz, (y === 9 || (absX === 5 && (wz === segStartZ || wz === 12))) ? securityTrimId : securityWallId)
            }
          }
          chunk.setLocal(lx, 10, lz, absX <= 1 && (wz === 4 || wz === 7 || wz === 10) ? (rLight || yLight) : securityCeilingId)
          continue
        }

        // 2. End Sanctuary Chamber & Glowing Exit Doorway
        if (wz >= -225 && wz <= segEndZ) {
          if (absX > 6) continue
          for (let y = 0; y < FLOOR_Y; y++) chunk.setLocal(lx, y, lz, stoneId)
          const onWall = absX === 6 || wz === -225
          const isAisle = absX <= 1 && wz >= -222
          chunk.setLocal(lx, FLOOR_Y, lz, onWall ? securityTrimId : (isAisle ? castleCarpetId : securityFloorId))

          if (wz <= -219 && wz >= -224 && absX <= 3) {
            chunk.setLocal(lx, FLOOR_Y + 1, lz, isAisle ? castleCarpetId : securityTrimId)
          }

          if (onWall) {
            for (let y = FLOOR_Y + 1; y <= 10; y++) {
              chunk.setLocal(lx, y, lz, (absX === 6 && wz % 4 === 0) ? securityTrimId : securityWallId)
            }
          } else {
            chunk.setLocal(lx, 10, lz, (absX <= 1 && (wz === -212 || wz === -216)) ? (rLight || yLight) : securityCeilingId)
            if (wz === exitDoor[2]) {
              if (wx === exitDoor[0] && runDoorId) {
                chunk.setLocal(lx, exitDoor[1], lz, runDoorId)
                chunk.setMetaLocal(lx, exitDoor[1], lz, 0)
                chunk.setLocal(lx, exitDoor[1] + 1, lz, runDoorId)
                chunk.setMetaLocal(lx, exitDoor[1] + 1, lz, 0 | 8)
              } else if (absX === 1) {
                for (let y = 5; y <= 8; y++) chunk.setLocal(lx, y, lz, securityTrimId)
              } else if (absX === 2) {
                chunk.setLocal(lx, 5, lz, securityTrimId)
                chunk.setLocal(lx, 6, lz, greenFlashingLightId || securityTrimId)
              }
              if (absX <= 1) chunk.setLocal(lx, 7, lz, greenFlashingLightId || securityTrimId)
            }
          }
          continue
        }

        // 3. Long Multi-Biome Hallway & Stamped Obstacle Gauntlet
        if (wz <= segEndZ || wz >= segStartZ) continue

        const segIdx = Math.floor((segStartZ - wz) / segLen)
        const segBiome = this.getRunSegmentBiome(wz)
        const segLocalZ = ((segStartZ - wz) % segLen + segLen) % segLen
        const segHash = this.hash2D(segIdx, 419, 8831)
        const segHash2 = this.hash2D(segIdx, 911, 4723)
        const openLane = (Math.floor(segHash * 3) % 3) - 1
        const altLane = openLane === 0 ? (segHash2 < 0.5 ? -1 : 1) : -openLane
        const segPattern = (segIdx + Math.floor(segHash2 * 4)) % 4

        const rp = Registry.getBiomeDef(segBiome)?.runPalette
        let fBlk = resBlk(rp?.floor, yFloor)
        let wBlk = resBlk(rp?.wall, yWall)
        const cBlk = resBlk(rp?.ceiling, yCeil)
        const lBlk = resBlk(rp?.light, rLight || yLight)
        const trimBlk = resBlk(rp?.trim, yWall)
        const propHurdle = resBlk(rp?.propHurdle, oakPlanksId)
        const propTall = resBlk(rp?.propTall, yWall)
        const propAccent = resBlk(rp?.propAccent, deskId || yWall)
        const isOutdoor = Boolean(rp?.outdoor)

        if (rp?.centerFloor) {
          const cf = resBlk(rp.centerFloor, fBlk)
          if (rp.centerStripeMod) {
            if (absX <= 1 && segLocalZ % rp.centerStripeMod === 1) fBlk = cf
          } else if (typeof rp.centerAbsX === 'number') {
            if (absX <= rp.centerAbsX) fBlk = cf
          }
        }
        if (rp?.edgeFloor && typeof rp.edgeAbsX === 'number' && absX === rp.edgeAbsX) {
          fBlk = resBlk(rp.edgeFloor, fBlk)
        }
        if (rp?.altWall && (wz & 4) !== 0) {
          wBlk = resBlk(rp.altWall, wBlk)
        }

        // Outer hallway walls / railings (with full-height gantry posts on light rows outdoors)
        if (absX === 5) {
          if (isOutdoor) {
            if (segLocalZ % 4 === 0 || segLocalZ % 4 === 2) {
              const topY = segLocalZ % 4 === 2 ? 10 : 9
              for (let y = FLOOR_Y; y <= topY; y++) chunk.setLocal(lx, y, lz, trimBlk)
              if (segBiome === 'forest' && pineLeavesId && topY === 9) {
                chunk.setLocal(lx, 10, lz, pineLeavesId)
              }
            } else {
              chunk.setLocal(lx, FLOOR_Y, lz, trimBlk)
              chunk.setLocal(lx, FLOOR_Y + 1, lz, segBiome === 'forest' ? (dirtId || oakPlanksId) : trimBlk)
            }
          } else {
            chunk.setLocal(lx, FLOOR_Y, lz, fBlk || oakPlanksId)
            for (let y = FLOOR_Y + 1; y <= 10; y++) {
              chunk.setLocal(lx, y, lz, (segLocalZ % 4 === 0 && y < 10) ? trimBlk : wBlk)
            }
          }
          continue
        }

        if (absX > 5) continue

        // Dynamic corridor floor geometry, void trenches, and elevated catwalks
        const laneCenterX = openLane * 2 // -2, 0, +2
        const altCenterX = altLane * 2   // -2, 0, +2
        const isGapRowA = segLocalZ === 6
        const isGapRowB = segLocalZ === 12
        let hasFloor = absX <= 4
        let floorY = FLOOR_Y

        if (isGapRowA) {
          // 1-block void trench with shifting narrow 2-block bridge + side stepping block
          const onBridgeA = wx >= laneCenterX - 1 && wx <= laneCenterX
          const onStepping = wx === altCenterX
          hasFloor = onBridgeA || onStepping
        } else if (isGapRowB) {
          // Opposite-side 1-block void trench forcing a lateral cut or jump
          const onBridgeB = wx >= altCenterX - 1 && wx <= altCenterX
          const onSideRail = absX === 4 && (segIdx & 1) === 1
          hasFloor = onBridgeB || onSideRail
        } else if (segLocalZ === 9 || segLocalZ === 10) {
          // Elevated narrow catwalk platform (+1 height) flanked by void side drops
          const onCatwalk = Math.abs(wx - laneCenterX) <= 1
          if (onCatwalk) {
            floorY = FLOOR_Y + 1
          } else if (absX >= 2 && segLocalZ === 10) {
            hasFloor = false
          }
        } else if (segLocalZ === 8 || segLocalZ === 11) {
          // Ramp/step edge + scattered edge pitfalls
          const pitHash = this.hash2D(wx, wz, 7109)
          if (absX >= 3 && Math.abs(wx - laneCenterX) > 2 && pitHash < 0.45) {
            hasFloor = false
          }
        } else {
          // Scattered open void pitfalls away from entry z: 1..-2
          const pitHash = this.hash2D(wx, wz, 7109)
          if (wz <= -2 && absX >= 2 && pitHash < 0.24) {
            hasFloor = false
          }
        }

        if (hasFloor) {
          // Single-layer platform floor (deteriorating drops directly into open void!)
          if (segBiome === 'pool' && absX >= 2 && !isGapRowA && !isGapRowB && waterId && segLocalZ >= 3 && segLocalZ <= 8) {
            chunk.setLocal(lx, FLOOR_Y, lz, whiteTileId)
            chunk.setFluidLocal(lx, FLOOR_Y + 1, lz, 7)
          } else {
            chunk.setLocal(lx, floorY, lz, fBlk)
          }
          if (floorY > FLOOR_Y) {
            chunk.setLocal(lx, FLOOR_Y, lz, fBlk)
          }
        }

        // Stamped Obstacle Structures across x in [-4..4] (guaranteed passable weave/jump paths!)
        if (hasFloor && wz <= -1 && segLocalZ !== 6 && segLocalZ !== 12) {
          const isElevated = floorY > FLOOR_Y
          const openDoorStart = laneCenterX - 1
          const openDoorEnd = laneCenterX + 1

          // A. SegLocalZ === 2: Chokepoint Wall / Pillar Slalom / Twin-Arch Gate
          if (segLocalZ === 2 && !isElevated) {
            if (segPattern === 0) {
              // Offset Chokepoint Gate: tall wall blocking 6 of 9 lanes, 3-wide archway open (+ jump hurdle on odd segments)
              if (wx < openDoorStart || wx > openDoorEnd) {
                for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 4; y++) {
                  chunk.setLocal(lx, y, lz, y === FLOOR_Y + 4 ? trimBlk : propTall)
                }
              } else if ((segIdx & 1) === 1) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
                if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
              }
            } else if (segPattern === 1) {
              // Staggered Pillar Slalom (columns at -3, 0, +3) + side hurdle
              if (wx === -3 || wx === 0 || wx === 3) {
                for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 4; y++) {
                  chunk.setLocal(lx, y, lz, y === FLOOR_Y + 1 ? trimBlk : propTall)
                }
              } else if (wx === altCenterX) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
                if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
              }
            } else if (segPattern === 2) {
              // Twin Side Walls + 1-block jumpable hurdle across the center 3 columns!
              if (absX >= 3) {
                for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 4; y++) {
                  chunk.setLocal(lx, y, lz, propTall)
                }
              } else if (absX <= 1) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
                if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
              }
            } else {
              // Half-width heavy barricade + stacked accent furniture on the blocked side
              if (Math.sign(wx) === (altLane || 1) || (wx === 0 && segHash2 > 0.45)) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, propTall)
                chunk.setLocal(lx, FLOOR_Y + 2, lz, absX === 2 ? propAccent : propTall)
                if (propAccent === arcadeMachineId) chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, 8)
                chunk.setLocal(lx, FLOOR_Y + 3, lz, trimBlk)
              } else if (wx >= laneCenterX - 1 && wx <= laneCenterX + 1) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
                if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
              }
            }
          }

          // B. SegLocalZ === 4: Full/Wide 1-Block Jump Hurdle Bar + Offset Tall Pillar
          if (segLocalZ === 4 && !isElevated) {
            if (wx === altCenterX) {
              // One tall anchor block/pillar to dodge around
              for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 3; y++) {
                chunk.setLocal(lx, y, lz, y === FLOOR_Y + 1 ? propAccent : propTall)
              }
            } else if (wx !== altCenterX + 1 || absX <= 3) {
              // Jumpable 1-block hurdle row across most of the corridor (leaving at most 1 narrow weave gap at edge)
              if (wx !== (openLane === 0 ? 4 : -openLane * 4)) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
                if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
                else if (propHurdle === deskId || propHurdle === tvId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 2)
                if ((segIdx & 1) === 1 && wx === -altCenterX && Math.abs(wx - laneCenterX) >= 2) {
                  chunk.setLocal(lx, FLOOR_Y + 2, lz, propAccent)
                }
              }
            }
          }

          // C1. SegLocalZ === 5: Pre-trench funnel bumper forcing sharp bridge alignment
          if (segLocalZ === 5 && !isElevated && segPattern >= 1) {
            if (wx === altCenterX) {
              chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
              if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
            }
          }

          // C2. SegLocalZ === 7: Post-trench Biome Mini-Structure / Slalom Obstacles
          if (segLocalZ === 7 && !isElevated) {
            if (Math.abs(wx - altCenterX) <= 1 && wx !== 0) {
              // Biome mini-cluster (arcade machines, server racks, bookshelves, pine tree, desk+monitor)
              if (segBiome === 'arcade' && arcadeMachineId && wx === altCenterX) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, arcadeMachineId)
                chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 2)
                chunk.setLocal(lx, FLOOR_Y + 2, lz, arcadeMachineId)
                chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, 2 | 8)
              } else if (segBiome === 'forest' && pineLogId && wx === altCenterX) {
                for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 4; y++) {
                  chunk.setLocal(lx, y, lz, y >= FLOOR_Y + 3 && pineLeavesId ? pineLeavesId : pineLogId)
                }
              } else if (segBiome === 'party' && cakeId && wx === altCenterX) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, partyTableId || oakPlanksId)
                chunk.setLocal(lx, FLOOR_Y + 2, lz, cakeId)
              } else if (segBiome === 'hotel' && tvId && wx === altCenterX) {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, deskId || hotelTrimId)
                chunk.setLocal(lx, FLOOR_Y + 2, lz, tvId)
                chunk.setMetaLocal(lx, FLOOR_Y + 2, lz, 2 | 4)
              } else {
                chunk.setLocal(lx, FLOOR_Y + 1, lz, propAccent)
                if (wx === altCenterX) chunk.setLocal(lx, FLOOR_Y + 2, lz, propTall)
              }
            } else if (wx === -altCenterX && segPattern % 2 === 1) {
              chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
              if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
            }
          }

          // C3. SegLocalZ === 8: Pre-catwalk lateral blocker on opposite lane
          if (segLocalZ === 8 && !isElevated && laneCenterX !== 0 && wx === -laneCenterX) {
            chunk.setLocal(lx, FLOOR_Y + 1, lz, propTall)
            chunk.setLocal(lx, FLOOR_Y + 2, lz, propAccent)
          }

          // D. SegLocalZ === 10: Catwalk Side Obstacles + Hurdle Step
          if (segLocalZ === 10) {
            if (isElevated && wx === laneCenterX && segPattern >= 1) {
              // Small 1-block jump hurdle atop the elevated catwalk (with >= 4 blocks ceiling clearance above it!)
              chunk.setLocal(lx, floorY + 1, lz, propHurdle)
              if (propHurdle === pipeId) chunk.setMetaLocal(lx, floorY + 1, lz, 1)
            } else if (!isElevated && absX === 1) {
              chunk.setLocal(lx, floorY + 1, lz, propAccent)
            }
          }

          // D2. SegLocalZ === 11: Post-catwalk hurdle forcing clean jump or lateral cut to altCenterX bridge
          if (segLocalZ === 11 && !isElevated && (segIdx & 1) === 0) {
            if (wx >= laneCenterX - 1 && wx <= laneCenterX + 1) {
              chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
              if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
            }
          }

          // E. SegLocalZ === 13: Segment-End Chokepoint Pillars before next biome
          if (segLocalZ === 13 && !isElevated) {
            if (absX === 2 || (segPattern === 1 && wx === 0)) {
              for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 3; y++) {
                chunk.setLocal(lx, y, lz, y === FLOOR_Y + 2 ? propAccent : propTall)
                if (propAccent === arcadeMachineId && y === FLOOR_Y + 2) chunk.setMetaLocal(lx, y, lz, 8)
              }
            } else if (wx === 0 && (segPattern === 2 || segPattern === 3)) {
              chunk.setLocal(lx, FLOOR_Y + 1, lz, propHurdle)
              if (propHurdle === pipeId) chunk.setMetaLocal(lx, FLOOR_Y + 1, lz, 1)
            }
          }
        }

        // Ceiling & overhead red flashing alarm lighting (continuous across ALL indoor + outdoor biomes!)
        const isLightRow = segLocalZ % 4 === 2
        const isLightCell = (absX === 0 || absX === 3) && isLightRow
        if (!isOutdoor) {
          chunk.setLocal(lx, 10, lz, isLightCell ? lBlk : cBlk)
          if ((segBiome === 'server_room' || segBiome === 'power') && hangingWiresId && absX === 2 && segLocalZ % 5 === 1) {
            chunk.setLocal(lx, 9, lz, hangingWiresId)
          }
        } else if (isLightRow) {
          // Overhead gantry crossbeam holding red_flashing_light fixtures across outdoor segments
          chunk.setLocal(lx, 10, lz, isLightCell ? lBlk : trimBlk)
        } else if (segBiome === 'forest' && absX >= 3 && segLocalZ % 3 !== 0 && pineLeavesId) {
          chunk.setLocal(lx, 10, lz, pineLeavesId)
        }
      }
    }
  }

  // MINECRAFT-STYLE 7-BLOCK WATER SIMULATION
  _isFluidSourceExposed(wx, wy, wz, bid, otherId) {
    // Check downward first
    if (wy > 0) {
      const belowId = this.getBlockInt(wx, wy - 1, wz)
      if (belowId === 0 || (otherId && belowId === otherId)) return true
      if (belowId === bid) {
        const bf = this.getFluidLevelInt(wx, wy - 1, wz)
        if (bf !== 0 && bf !== 8) return true
      }
    }
    // Check horizontal cardinal neighbors (only enqueue when water can actually spread or react)
    for (let di = 0; di < 4; di++) {
      const nx = wx + CARDINAL_XZ_DIRS[di][0]
      const nz = wz + CARDINAL_XZ_DIRS[di][1]
      const nChunk = this.getChunkInt(nx >> 4, nz >> 4)
      if (!nChunk) continue
      const nIdx = (nx & 15) + ((nz & 15) << 4) + (wy << 8)
      const nb = nChunk.data[nIdx]
      if (nb === 0 || (otherId && nb === otherId)) return true
      if (nb === bid && nChunk.fluid[nIdx] > 1) return true
    }
    return false
  }

  _enqueueExposedFluidSourcesInChunk(chunk) {
    const waterId = BLOCKS.WATER
    const lavaId = BLOCKS.LAVA
    if (!waterId && !lavaId) return
    if (!chunk || chunk.maxDataY < 0) return

    const cx = chunk.cx
    const cz = chunk.cz
    const startX = cx * CHUNK_WIDTH
    const startZ = cz * CHUNK_DEPTH
    const maxY = Math.min(CHUNK_HEIGHT - 1, chunk.maxDataY)
    const data = chunk.data
    const fluid = chunk.fluid

    // 1. Scan this chunk for source fluid blocks (level === 0) touching air / opposite fluid
    for (let ly = 0; ly <= maxY; ly++) {
      const yOff = ly << 8
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const zOff = yOff + (lz << 4)
        for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
          const idx = zOff + lx
          const bid = data[idx]
          if (bid !== waterId && bid !== lavaId) continue
          if (fluid[idx] !== 0) continue
          const isWater = bid === waterId
          const wx = startX + lx
          const wz = startZ + lz
          if (this._isFluidSourceExposed(wx, ly, wz, bid, isWater ? lavaId : waterId)) {
            this.enqueueFluidAndNeighbors(wx, ly, wz, isWater ? this.fluidQueue : this.lavaFluidQueue)
          }
        }
      }
    }

    // 2. Check the facing 1-block shell of already-loaded cardinal neighbor chunks
    for (let di = 0; di < 4; di++) {
      const dx = CARDINAL_XZ_DIRS[di][0]
      const dz = CARDINAL_XZ_DIRS[di][1]
      const nChunk = this.getChunkInt(cx + dx, cz + dz)
      if (!nChunk || nChunk.maxDataY < 0) continue
      const nMaxY = Math.min(CHUNK_HEIGHT - 1, nChunk.maxDataY)
      const nStartX = (cx + dx) * CHUNK_WIDTH
      const nStartZ = (cz + dz) * CHUNK_DEPTH
      const nData = nChunk.data
      const nFluid = nChunk.fluid
      const lx0 = dx === 1 ? 0 : dx === -1 ? CHUNK_WIDTH - 1 : 0
      const lx1 = dx === 0 ? CHUNK_WIDTH - 1 : lx0
      const lz0 = dz === 1 ? 0 : dz === -1 ? CHUNK_DEPTH - 1 : 0
      const lz1 = dz === 0 ? CHUNK_DEPTH - 1 : lz0
      for (let ly = 0; ly <= nMaxY; ly++) {
        const yOff = ly << 8
        for (let lz = lz0; lz <= lz1; lz++) {
          const zOff = yOff + (lz << 4)
          for (let lx = lx0; lx <= lx1; lx++) {
            const idx = zOff + lx
            const bid = nData[idx]
            if (bid !== waterId && bid !== lavaId) continue
            if (nFluid[idx] !== 0) continue
            const isWater = bid === waterId
            const wx = nStartX + lx
            const wz = nStartZ + lz
            if (this._isFluidSourceExposed(wx, ly, wz, bid, isWater ? lavaId : waterId)) {
              this.enqueueFluidAndNeighbors(wx, ly, wz, isWater ? this.fluidQueue : this.lavaFluidQueue)
            }
          }
        }
      }
    }
  }

  fluidKey(x, y, z) {
    return fluidKeyInt(x, y, z)
  }

  enqueueFluidAndNeighbors(wx, wy, wz, queueSet = this.fluidQueue) {
    const ix = Math.floor(wx)
    const iy = Math.floor(wy)
    const iz = Math.floor(wz)
    for (let i = 0; i < FLUID_NEIGHBOR_OFFSETS.length; i++) {
      const off = FLUID_NEIGHBOR_OFFSETS[i]
      const nx = ix + off[0]
      const ny = iy + off[1]
      const nz = iz + off[2]
      if (ny < 0 || ny >= CHUNK_HEIGHT) continue
      queueSet.add(fluidKeyInt(nx, ny, nz))
    }
  }

  _enqueueRelevantFluidsAround(ix, iy, iz, id, prevId) {
    const waterId = BLOCKS.WATER
    const lavaId = BLOCKS.LAVA
    let needWater = Boolean(waterId && (id === waterId || prevId === waterId))
    let needLava = Boolean(lavaId && (id === lavaId || prevId === lavaId))

    if ((!needWater || !needLava) && (waterId || lavaId)) {
      for (let i = 0; i < FLUID_NEIGHBOR_OFFSETS.length; i++) {
        const off = FLUID_NEIGHBOR_OFFSETS[i]
        const nx = ix + off[0]
        const ny = iy + off[1]
        const nz = iz + off[2]
        if (ny < 0 || ny >= CHUNK_HEIGHT) continue
        const nb = this.getBlockInt(nx, ny, nz)
        if (waterId && nb === waterId) needWater = true
        if (lavaId && nb === lavaId) needLava = true
        if (needWater && (!lavaId || needLava)) break
      }
    }

    if (needWater) this.enqueueFluidAndNeighbors(ix, iy, iz, this.fluidQueue)
    if (needLava) this.enqueueFluidAndNeighbors(ix, iy, iz, this.lavaFluidQueue)
  }

  setWaterInternal(wx, wy, wz, id, fluidLevel) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return false
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const cx = ix >> 4
    const cz = iz >> 4
    const chunk = this.getChunkInt(cx, cz)
    if (!chunk) return false

    const lx = ix & 15
    const lz = iz & 15
    const idx = lx + (lz << 4) + (iy << 8)
    const prevId = chunk.data[idx]
    const prevFluid = chunk.fluid[idx]
    if (prevId === id && prevFluid === fluidLevel) return false

    chunk.setLocal(lx, iy, lz, id)
    chunk.setFluidLocal(lx, iy, lz, fluidLevel)
    chunk.modified = true
    this.savedChunkData.set(chunk.key, chunk.data)
    this.savedFluidData.set(chunk.key, chunk.fluid)

    const prevEmissive = Registry.emissiveFlags[prevId] === 1
    const nextEmissive = Registry.emissiveFlags[id] === 1
    if (prevEmissive || nextEmissive) {
      chunk.lightsDirty = true
      this._invalidateLightingForBlockChange(chunk, ix, iy, iz, prevEmissive, nextEmissive, false)
      return true
    }

    // Water and air share light passthrough; mark only meshes dirty without invalidating chunk lighting
    this.markMeshDirty(cx, cz)
    if (lx === 0) this.markMeshDirty(cx - 1, cz)
    if (lx === CHUNK_WIDTH - 1) this.markMeshDirty(cx + 1, cz)
    if (lz === 0) this.markMeshDirty(cx, cz - 1)
    if (lz === CHUNK_DEPTH - 1) this.markMeshDirty(cx, cz + 1)
    return true
  }

  _tryReactWaterLava(wx, wy, wz) {
    const waterId = BLOCKS.WATER
    const lavaId = BLOCKS.LAVA
    if (!waterId || !lavaId || wy < 0 || wy >= CHUNK_HEIGHT) return false
    const cobbleId = Registry.getBlockNum('cobblestone')
    const obbyId = Registry.getBlockNum('obsidian')
    if (!cobbleId && !obbyId) return false
    const curId = this.getBlockInt(wx, wy, wz)
    if (curId === lavaId) {
      let touchesWater = wy + 1 < CHUNK_HEIGHT && this.getBlockInt(wx, wy + 1, wz) === waterId
      if (!touchesWater) {
        for (let di = 0; di < 4; di++) {
          const nx = wx + CARDINAL_XZ_DIRS[di][0]
          const nz = wz + CARDINAL_XZ_DIRS[di][1]
          if (this.getBlockInt(nx, wy, nz) === waterId) {
            touchesWater = true
            break
          }
        }
      }
      if (touchesWater) {
        const isSource = this.getFluidLevelInt(wx, wy, wz) === 0
        const solidOut = isSource ? (obbyId || cobbleId) : (cobbleId || obbyId)
        this.setBlock(wx, wy, wz, solidOut, 0, 0)
        return true
      }
    } else if (curId === waterId && wy + 1 < CHUNK_HEIGHT && this.getBlockInt(wx, wy + 1, wz) === lavaId) {
      const stoneId = Registry.getBlockNum('stone') || cobbleId || obbyId
      if (stoneId) {
        this.setBlock(wx, wy, wz, stoneId, 0, 0)
        return true
      }
    }
    return false
  }

  processFluidCell(wx, wy, wz, fluidKindId = BLOCKS.WATER) {
    const fluidId = fluidKindId || BLOCKS.WATER
    if (!fluidId || wy < 0 || wy >= CHUNK_HEIGHT) return
    if (!this.getChunkInt(wx >> 4, wz >> 4)) return

    if (this._tryReactWaterLava(wx, wy, wz)) return

    const curId = this.getBlockInt(wx, wy, wz)
    if (curId !== BLOCKS.AIR && curId !== fluidId) return

    const fluidDef = Registry.getBlock(fluidId)
    if (!fluidDef || fluidDef.fluid !== true) return
    const isWaterFluid = fluidId === BLOCKS.WATER
    const queueSet = isWaterFluid ? this.fluidQueue : this.lavaFluidQueue
    const maxFlow = Math.max(1, Math.min(7, Math.floor(fluidDef.maxFlow ?? (isWaterFluid ? 7 : 4))))

    const curFluid = curId === fluidId ? this.getFluidLevelInt(wx, wy, wz) : 0
    const isSource = curId === fluidId && curFluid === 0

    // Determine target fluid state at (wx, wy, wz)
    let targetId = BLOCKS.AIR
    let targetLevel = 0

    // Treat air, non-source same fluid, and (for non-source/falling cells) source same fluid below
    // as open downward space so falling streams enter pools cleanly instead of fanning out above them.
    const canFallIntoBelow = (x, y, z, cellLevel) => {
      if (y <= 0) return false
      const bId = this.getBlockInt(x, y - 1, z)
      if (bId === BLOCKS.AIR) return true
      if (bId === fluidId) return cellLevel !== 0 || this.getFluidLevelInt(x, y - 1, z) !== 0
      return false
    }

    const aboveId = wy + 1 < CHUNK_HEIGHT ? this.getBlockInt(wx, wy + 1, wz) : BLOCKS.AIR
    if (isSource) {
      targetId = fluidId
      targetLevel = 0
    } else if (aboveId === fluidId) {
      targetId = fluidId
      targetLevel = 8 // Falling column directly under fluid
    } else {
      let minCand = 99
      let sourceNeighborCount = 0
      for (let di = 0; di < 4; di++) {
        const dx = CARDINAL_XZ_DIRS[di][0]
        const dz = CARDINAL_XZ_DIRS[di][1]
        const nx = wx + dx
        const nz = wz + dz
        if (this.getBlockInt(nx, wy, nz) !== fluidId) continue
        const nf = this.getFluidLevelInt(nx, wy, nz)
        if (nf === 0) sourceNeighborCount++

        // Fluid only spreads horizontally once supported from below
        // so falls never fan out in mid-air or across pool surfaces
        if (canFallIntoBelow(nx, wy, nz, nf)) continue

        const effective = nf === 8 ? 0 : nf
        const cand = effective + 1
        if (cand < minCand) minCand = cand
      }

      // Classic Minecraft infinite source rule applies only to water
      if (isWaterFluid && sourceNeighborCount >= 2 && wy > 0) {
        const belowId = this.getBlockInt(wx, wy - 1, wz)
        const belowSolidOrSource =
          belowId === fluidId
            ? this.getFluidLevelInt(wx, wy - 1, wz) === 0
            : Registry.solidFlags[belowId] === 1
        if (belowSolidOrSource) {
          minCand = 0
        }
      }

      if (minCand <= maxFlow) {
        targetId = fluidId
        targetLevel = minCand
      }
    }

    const changed = this.setWaterInternal(wx, wy, wz, targetId, targetLevel)
    if (changed) {
      this.enqueueFluidAndNeighbors(wx, wy, wz, queueSet)
    }

    if (targetId === fluidId) {
      // React immediately if spreading adjacent to opposite fluid
      if (this._tryReactWaterLava(wx, wy, wz)) return

      // Spread downward cleanly
      if (wy > 0) {
        const belowId = this.getBlockInt(wx, wy - 1, wz)
        if (belowId === BLOCKS.AIR || (BLOCKS.WATER && BLOCKS.LAVA && belowId === (isWaterFluid ? BLOCKS.LAVA : BLOCKS.WATER))) {
          queueSet.add(fluidKeyInt(wx, wy - 1, wz))
        }
      }

      // Spread horizontally up to maxFlow ONLY when this cell cannot fall downward
      if (!canFallIntoBelow(wx, wy, wz, targetLevel) && (targetLevel < maxFlow || targetLevel === 8)) {
        const otherFluidId = isWaterFluid ? BLOCKS.LAVA : BLOCKS.WATER
        for (let di = 0; di < FLUID_HORIZ_DIRS.length; di++) {
          const dx = FLUID_HORIZ_DIRS[di][0]
          const dz = FLUID_HORIZ_DIRS[di][1]
          const nx = wx + dx
          const nz = wz + dz
          const nid = this.getBlockInt(nx, wy, nz)
          const nextLvl = targetLevel === 8 ? 1 : targetLevel + 1
          if (nid === BLOCKS.AIR || (nid === fluidId && this.getFluidLevelInt(nx, wy, nz) > nextLvl)) {
            queueSet.add(fluidKeyInt(nx, wy, nz))
          } else if (otherFluidId && nid === otherFluidId) {
            queueSet.add(fluidKeyInt(nx, wy, nz))
          }
        }
      }
    }
  }

  updateFluids(dt, maxUpdatesPerTick = 96) {
    if (this.fluidQueue.size > 0) {
      this.fluidTickAccum += dt
      const STEP_WATER = 0.14
      if (this.fluidTickAccum >= STEP_WATER) {
        this.fluidTickAccum %= STEP_WATER
        this.stepFluidQueue(maxUpdatesPerTick, this.fluidQueue, BLOCKS.WATER)
      }
    }

    if (this.lavaFluidQueue.size > 0 && BLOCKS.LAVA > 0) {
      this.lavaTickAccum += dt
      const lavaDef = Registry.getBlock(BLOCKS.LAVA)
      const STEP_LAVA = typeof lavaDef?.flowInterval === 'number' && lavaDef.flowInterval > 0 ? lavaDef.flowInterval : 0.48
      if (this.lavaTickAccum >= STEP_LAVA) {
        this.lavaTickAccum %= STEP_LAVA
        this.stepFluidQueue(Math.max(16, Math.floor(maxUpdatesPerTick * 0.5)), this.lavaFluidQueue, BLOCKS.LAVA)
      }
    }
  }

  stepFluidQueue(maxUpdates = 128, queueSet = this.fluidQueue, fluidKindId = BLOCKS.WATER) {
    if (queueSet.size === 0 || maxUpdates <= 0) return
    if (this._fluidBatch.length < maxUpdates) {
      this._fluidBatch = new Float64Array(Math.max(maxUpdates, this._fluidBatch.length * 2))
    }
    const batch = this._fluidBatch
    let count = 0
    for (const k of queueSet) {
      batch[count++] = k
      queueSet.delete(k)
      if (count >= maxUpdates) break
    }
    for (let i = 0; i < count; i++) {
      const k = batch[i]
      this.processFluidCell(unpackFluidKeyX(k), unpackFluidKeyY(k), unpackFluidKeyZ(k), fluidKindId)
    }
  }

  // Advances growable blocks (e.g. berry_bush stages 0..3) only inside chunks that contain growables
  updateCrops(dt) {
    this.cropTickAccum += dt
    if (this.cropTickAccum < 1.0) return
    this.cropTickAccum -= 1.0

    if (this.growableChunks.size === 0) return
    const bushId = BLOCKS.BERRY_BUSH
    if (!bushId) return
    const bushDef = Registry.getBlock(bushId)
    const maxStage = bushDef?.maxStage ?? 3

    for (const chunk of this.growableChunks) {
      if (!chunk.growables || chunk.growables.size === 0) {
        this.growableChunks.delete(chunk)
        continue
      }
      let grewAny = false

      for (const idx of chunk.growables) {
        if (chunk.data[idx] !== bushId) {
          chunk.growables.delete(idx)
          continue
        }
        const stage = chunk.meta[idx]
        if (stage < maxStage && Math.random() < 0.032) {
          chunk.meta[idx] = stage + 1
          grewAny = true
        }
      }

      if (chunk.growables.size === 0) {
        this.growableChunks.delete(chunk)
      }

      if (grewAny) {
        chunk.markDirty()
        chunk.modified = true
        this.savedChunkData.set(chunk.key, chunk.data)
        this.savedMetaData.set(chunk.key, chunk.meta)
      }
    }
  }

  rebuildChunkLights(chunk) {
    const lights = []
    const campfireId = BLOCKS.CAMPFIRE
    let hasCampfire = false
    const baseX = chunk.cx * CHUNK_WIDTH
    const baseZ = chunk.cz * CHUNK_DEPTH
    const data = chunk.data
    const maxY = chunk.maxDataY >= 0 ? Math.min(CHUNK_HEIGHT - 1, chunk.maxDataY) : -1

    for (let ly = 0; ly <= maxY; ly++) {
      const yOff = ly * CHUNK_WIDTH * CHUNK_DEPTH
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const zOff = yOff + lz * CHUNK_WIDTH
        for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
          const id = data[zOff + lx]
          if (id === 0) continue
          const def = Registry.getBlock(id)
          const hasLightLevel = typeof def.lightLevel === 'number' && Number.isFinite(def.lightLevel)
          const lightLevel = hasLightLevel ? Math.max(0, Math.min(2.0, def.lightLevel)) : 1.0
          if (!def.forceFullLight && (def.flashing || (def.emissive && (!hasLightLevel || lightLevel > 0)) || (hasLightLevel && lightLevel > 0))) {
            // Emit light only from the upper CRT half of 2-block-tall cabinets (halves flood fills)
            if (def.lightOnlyTopHalf && (chunk.meta[zOff + lx] & 8) === 0) continue
            // Vertical-stacking fixtures (e.g. wooden_lamp_post) emit light only from the topmost block
            if (def.lightTopOnly && ly + 1 < CHUNK_HEIGHT && data[zOff + lx + CHUNK_WIDTH * CHUNK_DEPTH] === id) continue
            // Powered-off fixtures emit no light
            if (typeof def.offBit === 'number' && (chunk.meta[zOff + lx] & def.offBit) !== 0) continue
            // Dimension-specific light allowlist (e.g. Run/Lockdown stay washed in alarm lights; terminals glow red in lockdown)
            const isLockdownRed = this.dimension === 'lockdown' && Array.isArray(def.redLightColor) && def.redLightColor.length === 3
            if (this.allowedLightBlockIds && !this.allowedLightBlockIds.has(id) && !isLockdownRed) continue
            if (campfireId > 0 && id === campfireId) hasCampfire = true
            const wx = baseX + lx
            const wz = baseZ + lz
            const color = isLockdownRed
              ? def.redLightColor
              : (Array.isArray(def.lightColor) && def.lightColor.length === 3
                  ? def.lightColor
                  : [1.0, 1.0, 1.0])
            lights.push({
              id,
              bx: wx,
              by: ly,
              bz: wz,
              x: wx + 0.5,
              y: ly + 0.5,
              z: wz + 0.5,
              flashing: Boolean(def.flashing),
              lightsOutOff: Boolean(def.lightsOutOff || def.flashing),
              color,
              level: lightLevel,
            })
          }
        }
      }
    }

    chunk.lights = lights
    chunk.hasCampfire = hasCampfire
    chunk.lightsDirty = false
    return lights
  }

  getLightsNear(wx, wz, radius, out = []) {
    const minCx = Math.floor((wx - radius) / CHUNK_WIDTH)
    const maxCx = Math.floor((wx + radius) / CHUNK_WIDTH)
    const minCz = Math.floor((wz - radius) / CHUNK_DEPTH)
    const maxCz = Math.floor((wz + radius) / CHUNK_DEPTH)
    out.length = 0

    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const chunk = this.getChunk(cx, cz)
        if (!chunk) continue
        if (chunk.lightsDirty) this.rebuildChunkLights(chunk)
        for (let i = 0; i < chunk.lights.length; i++) {
          out.push(chunk.lights[i])
        }
      }
    }
    return out
  }

  findNearestCampfire(wx, wy, wz, maxRadius = 10) {
    const campfireId = BLOCKS.CAMPFIRE
    if (!campfireId) return null
    const minCx = Math.floor((wx - maxRadius) / CHUNK_WIDTH)
    const maxCx = Math.floor((wx + maxRadius) / CHUNK_WIDTH)
    const minCz = Math.floor((wz - maxRadius) / CHUNK_DEPTH)
    const maxCz = Math.floor((wz + maxRadius) / CHUNK_DEPTH)

    let best = null
    let bestDistSq = maxRadius * maxRadius
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const chunk = this.getChunk(cx, cz)
        if (!chunk) continue
        if (chunk.lightsDirty) this.rebuildChunkLights(chunk)
        if (!chunk.hasCampfire) continue
        const lights = chunk.lights
        for (let i = 0; i < lights.length; i++) {
          const l = lights[i]
          if (l.id !== campfireId) continue
          const dx = l.x - wx
          const dy = l.y - wy
          const dz = l.z - wz
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 <= bestDistSq) {
            bestDistSq = d2
            best = {
              bx: l.bx,
              by: l.by,
              bz: l.bz,
              x: l.x,
              y: l.y,
              z: l.z,
              dist: Math.sqrt(d2),
            }
          }
        }
      }
    }
    return best
  }

  getSurfaceHeight(wx, wz) {
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const maxScanY = (this.isModded || this.dimension === 'prologue') ? CHUNK_HEIGHT - 2 : Math.min(CHUNK_HEIGHT - 2, (this.roofTopY ?? ROOF_TOP_Y) + 2)
    if (this.isModded || this.dimension === 'prologue') {
      let leafSurfaceFallback = -1
      for (let y = maxScanY - 1; y >= 1; y--) {
        if (this.isSolidInt(ix, y, iz) || this.isSolidInt(ix, y + 1, iz)) continue
        if (Registry.fluidFlags[this.getBlockInt(ix, y, iz)] === 1 || Registry.fluidFlags[this.getBlockInt(ix, y + 1, iz)] === 1) continue
        if (!this.isSolidInt(ix, y - 1, iz)) continue
        const floorDef = Registry.getBlock(this.getBlockInt(ix, y - 1, iz))
        if (floorDef && (floorDef.foliage || floorDef.id?.endsWith('_leaves'))) {
          if (leafSurfaceFallback < 0) leafSurfaceFallback = y
          continue
        }
        return y
      }
      if (leafSurfaceFallback > 0) return leafSurfaceFallback
      return (this.floorY ?? FLOOR_Y) + 1
    }
    const waterId = BLOCKS.WATER
    for (let y = 1; y < maxScanY; y++) {
      const b = this.getBlockInt(ix, y, iz)
      const bUp = this.getBlockInt(ix, y + 1, iz)
      const notWater = !waterId || (b !== waterId && bUp !== waterId)
      if (this.isSolidInt(ix, y - 1, iz) && !this.isSolidInt(ix, y, iz) && !this.isSolidInt(ix, y + 1, iz) && notWater) {
        return y
      }
    }
    return (this.floorY ?? FLOOR_Y) + 1
  }

  getBlockInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return BLOCKS.AIR
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return BLOCKS.AIR
    return chunk.data[(ix & 15) + ((iz & 15) << 4) + (iy << 8)]
  }

  getBlockMetaInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return 0
    return chunk.meta[(ix & 15) + ((iz & 15) << 4) + (iy << 8)]
  }

  getFluidLevelInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return 0
    return chunk.fluid[(ix & 15) + ((iz & 15) << 4) + (iy << 8)]
  }

  getBlock(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return BLOCKS.AIR
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return BLOCKS.AIR
    return chunk.data[(ix & 15) + ((iz & 15) << 4) + (iy << 8)]
  }

  getBlockMeta(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return 0
    return chunk.meta[(ix & 15) + ((iz & 15) << 4) + (iy << 8)]
  }

  getFluidLevel(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return 0
    return chunk.fluid[(ix & 15) + ((iz & 15) << 4) + (iy << 8)]
  }

  isFluidBlockId(id) {
    return Registry.isFluidBlockId(id)
  }

  getFluidBlockAt(wx, wy, wz) {
    const id = this.getBlock(wx, wy, wz)
    return Registry.fluidFlags[id] === 1 ? id : 0
  }

  isFluid(wx, wy, wz) {
    return Registry.fluidFlags[this.getBlock(wx, wy, wz)] === 1
  }

  isWater(wx, wy, wz) {
    const waterId = BLOCKS.WATER
    return waterId > 0 && this.getBlock(wx, wy, wz) === waterId
  }

  getFluidTopY(wx, wy, wz) {
    const ix = Math.floor(wx)
    const iy = Math.floor(wy)
    const iz = Math.floor(wz)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return -Infinity
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return -Infinity
    const colBase = (ix & 15) + ((iz & 15) << 4)
    const fluidId = chunk.data[colBase + (iy << 8)]
    if (Registry.fluidFlags[fluidId] !== 1) return -Infinity
    if (iy + 1 < CHUNK_HEIGHT && chunk.data[colBase + ((iy + 1) << 8)] === fluidId) {
      return iy + 1.0
    }
    const level = chunk.fluid[colBase + (iy << 8)]
    if (level === 8) return iy + 1.0
    if (level === 0) return iy + 0.875
    return iy + Math.max(0.11, ((8 - level) / 8) * 0.875)
  }

  getWaterTopY(wx, wy, wz) {
    const ix = Math.floor(wx)
    const iy = Math.floor(wy)
    const iz = Math.floor(wz)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return -Infinity
    const waterId = BLOCKS.WATER
    if (!waterId) return -Infinity
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return -Infinity
    const colBase = (ix & 15) + ((iz & 15) << 4)
    if (chunk.data[colBase + (iy << 8)] !== waterId) return -Infinity
    if (iy + 1 < CHUNK_HEIGHT && chunk.data[colBase + ((iy + 1) << 8)] === waterId) {
      return iy + 1.0
    }
    const level = chunk.fluid[colBase + (iy << 8)]
    if (level === 8) return iy + 1.0
    if (level === 0) return iy + 0.875
    return iy + Math.max(0.11, ((8 - level) / 8) * 0.875)
  }

  getSubmergedFluidId(wx, wy, wz) {
    const topY = this.getFluidTopY(wx, wy, wz)
    if (!(topY > -Infinity) || !(wy < topY)) return null
    const id = this.getFluidBlockAt(wx, wy, wz)
    return id > 0 ? (Registry.getBlock(id)?.id || null) : null
  }

  setBlock(wx, wy, wz, id, fluidLevel = 0, meta = 0, topSlabId = null) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return false

    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    if (!this.isWithinBounds(ix, iz)) return false
    const cx = ix >> 4
    const cz = iz >> 4

    const chunk = this.getChunk(cx, cz)
    if (!chunk) return false

    const lx = ix & 15
    const lz = iz & 15
    const idx = lx + (lz << 4) + (iy << 8)
    const prevId = chunk.data[idx]
    const prevMeta = chunk.meta[idx]
    const prevTopSlab = this.getSlabTopBlock(ix, iy, iz)

    let nextId = id
    let nextMeta = nextId === 0 ? 0 : (meta & 255)
    const selfTransformId = nextId > 0 && nextId < Registry.coveredTransformId.length
      ? Registry.coveredTransformId[nextId]
      : 0
    if (selfTransformId > 0 && iy + 1 < CHUNK_HEIGHT) {
      const aboveIdx = lx + (lz << 4) + ((iy + 1) << 8)
      const aboveId = chunk.data[aboveIdx]
      if (aboveId !== 0 && Registry.isBlockSolid(aboveId, chunk.meta[aboveIdx])) {
        nextId = selfTransformId
        nextMeta = 0
      }
    }

    const nextTopSlab = (
      Registry.isSlabBlock(nextId) &&
      (nextMeta & 3) === 3 &&
      typeof topSlabId === 'string' &&
      topSlabId.length > 0
    )
      ? topSlabId
      : null

    const isFluidBlock = this.isFluidBlockId(nextId)
    if (
      prevId === nextId &&
      prevMeta === nextMeta &&
      prevTopSlab === nextTopSlab &&
      (!isFluidBlock || chunk.fluid[idx] === fluidLevel)
    ) {
      return true
    }

    if (prevId !== nextId) {
      this.clearWallTextsOnBlock(ix, iy, iz)
      this.clearBulletHolesOnBlock(ix, iy, iz)
    } else if (!isFullSolidBulletBlock(nextId, nextMeta)) {
      this.clearBulletHolesOnBlock(ix, iy, iz)
    }

    this._setSlabTopInternal(ix, iy, iz, nextTopSlab)
    chunk.setLocal(lx, iy, lz, nextId)
    chunk.setFluidLocal(lx, iy, lz, isFluidBlock ? fluidLevel : 0)
    chunk.setMetaLocal(lx, iy, lz, nextMeta)
    chunk.modified = true
    this.savedChunkData.set(chunk.key, chunk.data)
    this.savedFluidData.set(chunk.key, chunk.fluid)
    this.savedMetaData.set(chunk.key, chunk.meta)

    // Schedule fluid simulation if water/lava is placed, broken, or an adjacent block changes
    this._enqueueRelevantFluidsAround(ix, iy, iz, nextId, prevId)

    const prevDef = Registry.getBlock(prevId)
    const nextDef = Registry.getBlock(nextId)
    if (prevDef?.multiBlockCollision || nextDef?.multiBlockCollision) {
      const aKey = lightFieldKeyInt(ix, iy, iz)
      if (nextDef?.multiBlockCollision) {
        this._largeColliderAnchors.set(aKey, { x: ix, y: iy, z: iz, id: nextId, meta: nextMeta })
      } else {
        this._largeColliderAnchors.delete(aKey)
      }
    }
    const prevHasLight = Registry.emissiveFlags[prevId] === 1
    const nextHasLight = Registry.emissiveFlags[nextId] === 1
    if (prevHasLight || nextHasLight) {
      chunk.lightsDirty = true
    }
    if ((prevDef?.flashing || nextDef?.flashing) && this._flashAnchorCache.size > 0) {
      this._flashAnchorCache.clear()
      this._flashAnchorGen++
    }

    const prevOpaque = Registry.isBlockOpaque(prevId, prevMeta) ? 1 : 0
    const nextOpaque = Registry.isBlockOpaque(nextId, nextMeta) ? 1 : 0
    const skyAttenChanged = Registry.getSkyAttenuation(prevId, prevMeta) !== Registry.getSkyAttenuation(nextId, nextMeta)
    if (prevHasLight || nextHasLight || prevOpaque !== nextOpaque || skyAttenChanged) {
      // Block changed light emission, wall occlusion, or skylight attenuation: invalidate affected light fields, skylight, and border chunks
      this._invalidateLightingForBlockChange(chunk, ix, iy, iz, prevHasLight, nextHasLight, prevOpaque !== nextOpaque || skyAttenChanged)
    } else {
      // Opacity and light emission unchanged: preserve chunk lightCache and only remesh affected edge neighbors
      this.markMeshDirty(cx, cz)
      const onMinX = lx === 0
      const onMaxX = lx === CHUNK_WIDTH - 1
      const onMinZ = lz === 0
      const onMaxZ = lz === CHUNK_DEPTH - 1
      if (onMinX) this.markMeshDirty(cx - 1, cz)
      else if (onMaxX) this.markMeshDirty(cx + 1, cz)
      if (onMinZ) this.markMeshDirty(cx, cz - 1)
      else if (onMaxZ) this.markMeshDirty(cx, cz + 1)
      if (onMinX && onMinZ) this.markMeshDirty(cx - 1, cz - 1)
      else if (onMinX && onMaxZ) this.markMeshDirty(cx - 1, cz + 1)
      else if (onMaxX && onMinZ) this.markMeshDirty(cx + 1, cz - 1)
      else if (onMaxX && onMaxZ) this.markMeshDirty(cx + 1, cz + 1)
    }

    if (iy > 0 && nextId !== 0 && Registry.isBlockSolid(nextId, nextMeta)) {
      const belowIdx = lx + (lz << 4) + ((iy - 1) << 8)
      const belowTransformId = Registry.coveredTransformId[chunk.data[belowIdx]]
      if (belowTransformId > 0) {
        this.setBlock(ix, iy - 1, iz, belowTransformId, 0, 0)
      }
    }

    return true
  }

  // Lightweight block mutation for ephemeral "run" deterioration: skips light-field clears,
  // save buffers, and 3x3 chunk sweeps so rapid floor collapse runs with minimal frame cost.
  setRunCollapseBlock(wx, wy, wz, id) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return false
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    if (!this.isWithinBounds(ix, iz)) return false
    const cx = ix >> 4
    const cz = iz >> 4
    const chunk = this.getChunk(cx, cz)
    if (!chunk) return false

    const lx = ix & 15
    const lz = iz & 15
    const idx = lx + (lz << 4) + (iy << 8)
    const prevId = chunk.data[idx]
    if (prevId === id && chunk.meta[idx] === 0 && chunk.fluid[idx] === 0) return true

    if (prevId !== id) {
      this.clearBulletHolesOnBlock(ix, iy, iz)
    }

    chunk.setLocal(lx, iy, lz, id)
    chunk.setFluidLocal(lx, iy, lz, 0)
    chunk.setMetaLocal(lx, iy, lz, 0)

    const waterId = BLOCKS.WATER
    if (waterId && (prevId === waterId || id === waterId)) {
      this.enqueueFluidAndNeighbors(ix, iy, iz)
    }

    const prevDef = Registry.getBlock(prevId)
    const nextDef = Registry.getBlock(id)
    if (
      prevDef.emissive || prevDef.flashing || (prevDef.lightLevel ?? 0) > 0 ||
      nextDef.emissive || nextDef.flashing || (nextDef.lightLevel ?? 0) > 0
    ) {
      chunk.lightsDirty = true
    }

    this.markDirty(cx, cz)
    if (lx === 0) this.markDirty(cx - 1, cz)
    else if (lx === 15) this.markDirty(cx + 1, cz)
    if (lz === 0) this.markDirty(cx, cz - 1)
    else if (lz === 15) this.markDirty(cx, cz + 1)
    return true
  }

  isSolidInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return false
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return false
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    const id = chunk.data[idx]
    if (Registry.solidFlags[id] !== 1) return false
    if (Registry.dynamicSolidFlags[id] === 1 && (chunk.meta[idx] & 4) !== 0) return false
    return true
  }

  isSolid(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return false
    return this.isSolidInt(Math.floor(wx), iy, Math.floor(wz))
  }

  getCollisionBoxesInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return EMPTY_BOXES
    if (Number.isFinite(this.halfExtent) && (ix < -this.halfExtent || ix >= this.halfExtent || iz < -this.halfExtent || iz >= this.halfExtent)) {
      return UNIT_BOXES
    }
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return EMPTY_BOXES
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    const id = chunk.data[idx]
    if (id === 0) {
      if (this._largeColliderAnchors && this._largeColliderAnchors.size > 0) {
        return this._appendLargeColliderBoxes(ix, iy, iz, EMPTY_BOXES)
      }
      return EMPTY_BOXES
    }
    const meta = chunk.meta[idx]
    const def = Registry.blocksByNum[id]
    if (def?.fenceConnect) {
      return CONNECTED_FENCE_COL_BOXES[getConnectedFenceMask(this, ix, iy, iz)]
    }
    if (def?.shape === 'stairs') {
      return getStairBoxesFromWorld(this, ix, iy, iz, meta, (nid) => Registry.isStairBlock(nid))
    }
    if (def?.doubleChest && isDoubleChestPaired(this, ix, iy, iz, id, meta)) {
      return Registry.getDoubleChestCollisionBoxes(id, meta & 3, (meta & 8) !== 0)
    }
    const baseBoxes = Registry.getCollisionBoxes(id, meta)
    if (this._largeColliderAnchors && this._largeColliderAnchors.size > 0) {
      return this._appendLargeColliderBoxes(ix, iy, iz, baseBoxes)
    }
    return baseBoxes
  }

  syncChunkLargeColliders(chunk) {
    if (!chunk || !this._largeColliderAnchors) return
    const list = chunk.blockEntities
    if (!list || list.length === 0) {
      chunk._hasLargeBe = false
      return
    }
    let hasLarge = false
    for (let i = 0; i < list.length; i++) {
      const be = list[i]
      const def = Registry.getBlock(be.blockId)
      if (def?.multiBlockCollision) {
        hasLarge = true
        this._largeColliderAnchors.set(lightFieldKeyInt(be.x, be.y, be.z), {
          x: be.x,
          y: be.y,
          z: be.z,
          id: be.blockId,
          meta: be.meta,
        })
      }
    }
    chunk._hasLargeBe = hasLarge
  }

  _appendLargeColliderBoxes(ix, iy, iz, baseBoxes) {
    let extra = null
    for (const anchor of this._largeColliderAnchors.values()) {
      const dx = ix - anchor.x
      const dy = iy - anchor.y
      const dz = iz - anchor.z
      if (dx < -3 || dx > 3 || dz < -3 || dz > 3 || dy < -1 || dy > 2) continue
      const def = Registry.getBlock(anchor.id)
      if (!def || (def.customMesh !== 'classic_car' && def.customMesh !== 'velum_utility_truck' && def.customMesh !== 'mail_truck')) continue
      const carBoxes = def.customMesh === 'velum_utility_truck'
        ? getVelumUtilityTruckCollisionBoxes(anchor.meta & 3)
        : def.customMesh === 'mail_truck'
          ? getMailTruckCollisionBoxes(anchor.meta & 3)
          : getClassicCarCollisionBoxes(anchor.meta & 3, getClassicCarBodyStyle(anchor.meta))
      const ox = anchor.x + 0.5 - ix
      const oy = anchor.y - iy
      const oz = anchor.z + 0.5 - iz
      for (let bi = 0; bi < carBoxes.length; bi++) {
        const b = carBoxes[bi]
        const lx0 = b[0] + ox
        const ly0 = b[1] + oy
        const lz0 = b[2] + oz
        const lx1 = b[3] + ox
        const ly1 = b[4] + oy
        const lz1 = b[5] + oz
        if (lx1 <= 0 || lx0 >= 1 || ly1 <= 0 || ly0 >= 1 || lz1 <= 0 || lz0 >= 1) continue
        if (!extra) extra = baseBoxes.length > 0 ? baseBoxes.slice() : []
        extra.push([
          Math.max(0, lx0),
          Math.max(0, ly0),
          Math.max(0, lz0),
          Math.min(1, lx1),
          Math.min(1, ly1),
          Math.min(1, lz1),
        ])
      }
    }
    return extra || baseBoxes
  }

  getCollisionBoxes(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return EMPTY_BOXES
    return this.getCollisionBoxesInt(Math.floor(wx), iy, Math.floor(wz))
  }

  getSelectionBoxesInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return EMPTY_BOXES
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return EMPTY_BOXES
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    const id = chunk.data[idx]
    if (id === 0) return EMPTY_BOXES
    const meta = chunk.meta[idx]
    const def = Registry.blocksByNum[id]
    if (def?.fenceConnect) {
      return CONNECTED_FENCE_SEL_BOXES[getConnectedFenceMask(this, ix, iy, iz)]
    }
    if (def?.shape === 'stairs') {
      return getStairBoxesFromWorld(this, ix, iy, iz, meta, (nid) => Registry.isStairBlock(nid))
    }
    if (def?.doubleChest && isDoubleChestPaired(this, ix, iy, iz, id, meta)) {
      return Registry.getDoubleChestSelectionBoxes(id, meta & 3, (meta & 8) !== 0)
    }
    return Registry.getSelectionBoxes(id, meta)
  }

  getSelectionBoxes(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return EMPTY_BOXES
    return this.getSelectionBoxesInt(Math.floor(wx), iy, Math.floor(wz))
  }

  getSelectionUnionInt(ix, iy, iz) {
    if (iy < 0 || iy >= CHUNK_HEIGHT) return null
    const chunk = this.getChunkInt(ix >> 4, iz >> 4)
    if (!chunk) return null
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    const id = chunk.data[idx]
    if (id === 0) return null
    const meta = chunk.meta[idx]
    const def = Registry.blocksByNum[id]
    if (def?.fenceConnect) {
      return CONNECTED_FENCE_SEL_UNION[getConnectedFenceMask(this, ix, iy, iz)]
    }
    if (def?.doubleChest && isDoubleChestPaired(this, ix, iy, iz, id, meta)) {
      return Registry.getDoubleChestSelectionUnion(id, meta & 3, (meta & 8) !== 0)
    }
    return Registry.getSelectionUnion(id, meta)
  }

  getSelectionUnion(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return null
    return this.getSelectionUnionInt(Math.floor(wx), iy, Math.floor(wz))
  }

  getBlockHeight(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const chunk = this.getChunk(ix >> 4, iz >> 4)
    if (!chunk) return 0
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    const id = chunk.data[idx]
    if (id === 0) return 0
    return Registry.getCollisionHeight(id, chunk.meta[idx])
  }

  getRaycastHeight(wx, wy, wz) {
    const iy = Math.floor(wy)
    if (iy < 0 || iy >= CHUNK_HEIGHT) return 0
    const ix = Math.floor(wx)
    const iz = Math.floor(wz)
    const chunk = this.getChunk(ix >> 4, iz >> 4)
    if (!chunk) return 0
    const idx = (ix & 15) + ((iz & 15) << 4) + (iy << 8)
    const id = chunk.data[idx]
    if (id === 0) return 0
    return Registry.getRaycastHeight(id, chunk.meta[idx])
  }

  _chunkHasBorderFlashingLight(chunk) {
    const lights = chunk?.lights
    if (!lights || lights.length === 0) return false
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i]
      if (!l.flashing) continue
      const lx = l.bx & 15
      const lz = l.bz & 15
      if (lx === 0 || lx === 15 || lz === 0 || lz === 15) return true
    }
    return false
  }

  _invalidateFlashAnchorCacheForChunk(chunk) {
    const cache = this._flashAnchorCache
    if (!cache || cache.size === 0 || !chunk) return
    const lights = chunk.lights
    if (!lights || lights.length === 0) return

    const affectedAnchors = new Set()
    const keyOf = (bx, by, bz) => (bx + 0x80000) * 0x10000000 + (bz + 0x80000) * 256 + by
    const dxArr = [1, -1, 0, 0, 0, 0]
    const dyArr = [0, 0, 1, -1, 0, 0]
    const dzArr = [0, 0, 0, 0, 1, -1]
    const baseX = chunk.cx * CHUNK_WIDTH
    const baseZ = chunk.cz * CHUNK_DEPTH
    const endX = baseX + CHUNK_WIDTH - 1
    const endZ = baseZ + CHUNK_DEPTH - 1

    let removedAny = false
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i]
      if (!l.flashing) continue
      const lx = l.bx & 15
      const lz = l.bz & 15
      if (lx !== 0 && lx !== 15 && lz !== 0 && lz !== 15) continue
      const selfKey = keyOf(l.bx, l.by, l.bz)
      const hit = cache.get(selfKey)
      if (hit) affectedAnchors.add(hit.key)
      if (cache.delete(selfKey)) removedAny = true
      for (let d = 0; d < 6; d++) {
        const nx = l.bx + dxArr[d]
        const ny = l.by + dyArr[d]
        const nz = l.bz + dzArr[d]
        if (ny < 0 || ny >= CHUNK_HEIGHT) continue
        if (nx >= baseX && nx <= endX && nz >= baseZ && nz <= endZ) continue
        const nKey = keyOf(nx, ny, nz)
        const nHit = cache.get(nKey)
        if (nHit) {
          affectedAnchors.add(nHit.key)
          if (cache.delete(nKey)) removedAny = true
        }
      }
    }

    if (affectedAnchors.size > 0) {
      for (const [k, rec] of cache.entries()) {
        if (rec && affectedAnchors.has(rec.key)) {
          if (cache.delete(k)) removedAny = true
        }
      }
    }
    if (removedAny) this._flashAnchorGen++
  }

  _recycleChunkGLSlot(pool, vao, vbo, ebo, gl, vaoExt) {
    if (!vao && !vbo && !ebo) return
    const slot = { vao: vao || null, vbo: vbo || null, ebo: ebo || null }
    if (pool.length < this._chunkPoolCap) {
      pool.push(slot)
    } else if (gl) {
      this._glDeleteQueue.push(slot)
    }
  }

  drainGLDeleteQueue(gl, maxDeletes = 2) {
    if (!gl || this._glDeleteQueue.length === 0 || maxDeletes <= 0) return 0
    const vaoExt = gl._vaoExt
    let deleted = 0
    while (this._glDeleteQueue.length > 0 && deleted < maxDeletes) {
      const slot = this._glDeleteQueue.pop()
      if (slot.vbo) gl.deleteBuffer(slot.vbo)
      if (slot.ebo) gl.deleteBuffer(slot.ebo)
      if (slot.vao && vaoExt) vaoExt.deleteVertexArrayOES(slot.vao)
      deleted++
    }
    return deleted
  }

  _unloadChunkInstance(intKey, chunk, gl, vaoExt) {
    if (chunk.modified && Registry.allowsChunkPersistence(this.dimension)) {
      this.savedChunkData.set(chunk.key, new Uint16Array(chunk.data))
      this.savedFluidData.set(chunk.key, new Uint8Array(chunk.fluid))
      this.savedMetaData.set(chunk.key, new Uint8Array(chunk.meta))
    }
    if (gl) {
      this._recycleChunkGLSlot(this._glMeshPool, chunk.vao, chunk.vbo, chunk.ebo, gl, vaoExt)
      this._recycleChunkGLSlot(this._glSpecialMeshPool, chunk.specialVao, chunk.specialVbo, chunk.specialEbo, gl, vaoExt)
      this._recycleChunkGLSlot(this._glGrungeMeshPool, chunk.grungeVao, chunk.grungeVbo, chunk.grungeEbo, gl, vaoExt)
      this._recycleChunkGLSlot(this._glGrassMeshPool, chunk.grassVao, chunk.grassVbo, chunk.grassEbo, gl, vaoExt)
      this._recycleChunkGLSlot(this._glWaterMeshPool, chunk.waterVao, chunk.waterVbo, chunk.waterEbo, gl, vaoExt)
      chunk.vao = null
      chunk.vbo = null
      chunk.ebo = null
      chunk.specialVao = null
      chunk.specialVbo = null
      chunk.specialEbo = null
      chunk.grungeVao = null
      chunk.grungeVbo = null
      chunk.grungeEbo = null
      chunk.grassVao = null
      chunk.grassVbo = null
      chunk.grassEbo = null
      chunk.waterVao = null
      chunk.waterVbo = null
      chunk.waterEbo = null
      if (chunk._beStaticBatches) {
        const buckets = chunk._beStaticBatches.buckets
        const beVaoExt = chunk._beStaticBatches.vaoExt || vaoExt
        if (buckets) {
          for (let bi = 0; bi < buckets.length; bi++) {
            const bk = buckets[bi]
            if (bk.vao && beVaoExt) beVaoExt.deleteVertexArrayOES(bk.vao)
            if (bk.vbo) gl.deleteBuffer(bk.vbo)
            if (bk.ebo) gl.deleteBuffer(bk.ebo)
          }
        }
        chunk._beStaticBatches = null
      }
    }
    chunk.lightCache = null
    chunk._prevLightCache = null
    if (this._flashAnchorCache.size > 0 && this._chunkHasBorderFlashingLight(chunk)) {
      this._invalidateFlashAnchorCacheForChunk(chunk)
    }
    if (!Registry.isFranticLightsDimension(this.dimension)) {
      const sx = chunk.cx * CHUNK_WIDTH
      const sz = chunk.cz * CHUNK_DEPTH
      this.invalidateLightFieldsNear(sx, sx + CHUNK_WIDTH - 1, sz, sz + CHUNK_DEPTH - 1)
      this.clearWallTextsForChunk(chunk.cx, chunk.cz)
    }
    this.clearBulletHolesForChunk(chunk.cx, chunk.cz)
    this.dirtyChunks.delete(chunk)
    this.growableChunks.delete(chunk)
    this.chunks.delete(intKey)
    this._pendingGenKeys.delete(chunk.key)
    if (this._workerPool && typeof this._workerPool.invalidateChunk === 'function') {
      this._workerPool.invalidateChunk(this, chunk.cx, chunk.cz)
    }
    if (chunk === this._lastChunk) {
      this._lastCx = NaN
      this._lastCz = NaN
      this._lastChunk = null
    }
  }

  updateAroundPlayer(playerX, playerZ, renderDistance, gl, extraAnchors = null, maxGen = 2, genBudgetMs = Infinity, maxUnloads = 2) {
    if (!Number.isFinite(playerX) || !Number.isFinite(playerZ)) return { generated: 0, unloaded: 0, genMs: 0, unloadMs: 0 }
    const centerCx = Math.floor(playerX / CHUNK_WIDTH)
    const centerCz = Math.floor(playerZ / CHUNK_DEPTH)
    const remoteAnchors = []
    if (Array.isArray(extraAnchors) && extraAnchors.length > 0) {
      for (let i = 0; i < extraAnchors.length; i++) {
        const a = extraAnchors[i]
        if (!a || !Number.isFinite(a[0]) || !Number.isFinite(a[1])) continue
        remoteAnchors.push({
          cx: Math.floor(a[0] / CHUNK_WIDTH),
          cz: Math.floor(a[1] / CHUNK_DEPTH),
        })
      }
    }
    const remoteRange = Math.min(renderDistance, 3) + 1
    // Keep 1-chunk unload hysteresis beyond load distance to avoid boundary thrashing
    const unloadRange = renderDistance + 2
    const centerChanged =
      centerCx !== this._streamCx ||
      centerCz !== this._streamCz ||
      renderDistance !== this._streamRD

    const isChunkInKeepRange = (chunk) => {
      if (
        Math.abs(chunk.cx - centerCx) <= unloadRange &&
        Math.abs(chunk.cz - centerCz) <= unloadRange
      ) {
        return true
      }
      if (remoteAnchors.length > 0) {
        for (let r = 0; r < remoteAnchors.length; r++) {
          const ra = remoteAnchors[r]
          if (Math.abs(chunk.cx - ra.cx) <= remoteRange && Math.abs(chunk.cz - ra.cz) <= remoteRange) {
            return true
          }
        }
      }
      return false
    }

    if (centerChanged) {
      this._streamCx = centerCx
      this._streamCz = centerCz
      this._streamRD = renderDistance
      this._streamIdx = 0
      this._streamDone = false
      this._unloadQueue.length = 0
      for (const [intKey, chunk] of this.chunks.entries()) {
        if (!isChunkInKeepRange(chunk)) {
          this._unloadQueue.push(intKey)
        }
      }
      this._unloadPending = this._unloadQueue.length > 0
    }

    const workStart = performance.now()
    // Drain overflow GL deletes slowly (max 2/frame) so GPU driver never stalls on boundary crossings
    if (gl && this._glDeleteQueue.length > 0) {
      this.drainGLDeleteQueue(gl, 2)
    }

    let generatedThisFrame = 0
    let unloadedThisFrame = 0
    let genMs = 0
    let unloadMs = 0

    // Prioritize generating missing in-range chunks before draining distant unloads, sharing the frame budget
    const workerPool = this._workerPool && typeof this._workerPool.isReady === 'function' && this._workerPool.isReady()
      ? this._workerPool
      : null
    let queuedThisFrame = 0
    if (maxGen > 0 && this._pendingGenKeys.size > 0) {
      const nowMs = performance.now()
      for (const [pk, queuedAt] of this._pendingGenKeys.entries()) {
        if (nowMs - queuedAt > 4000) {
          this._pendingGenKeys.delete(pk)
          this._streamIdx = 0
          this._streamDone = false
        }
      }
    }
    if (maxGen > 0 && !this._streamDone) {
      const genStart = performance.now()
      const offsets = getSpiralOffsets(renderDistance)
      const len = offsets.length
      let i = this._streamIdx
      const queueNowMs = workerPool ? performance.now() : 0
      for (; i < len; i++) {
        const off = offsets[i]
        const cx = centerCx + off[0]
        const cz = centerCz + off[1]
        if (!this.chunks.has(chunkKeyInt(cx, cz))) {
          const genKey = `${cx},${cz}`
          const isPlayerStandChunk = cx === centerCx && cz === centerCz
          if (workerPool && !isPlayerStandChunk && !this.savedChunkData.has(genKey)) {
            if (!this._pendingGenKeys.has(genKey)) {
              if (!workerPool.requestChunkGen(this, cx, cz)) break
              this._pendingGenKeys.set(genKey, queueNowMs)
              queuedThisFrame++
            }
          } else {
            if (generatedThisFrame >= maxGen) break
            if (generatedThisFrame > 0 && genBudgetMs < Infinity && performance.now() - workStart >= genBudgetMs) break
            this.generateChunk(cx, cz)
            generatedThisFrame++
          }
        }
      }
      this._streamIdx = i
      if (i >= len && this._pendingGenKeys.size === 0) this._streamDone = true
      genMs = performance.now() - genStart
    }

    if (maxGen > 0 && remoteAnchors.length > 0 && generatedThisFrame < maxGen) {
      if (generatedThisFrame === 0 || genBudgetMs === Infinity || performance.now() - workStart < genBudgetMs) {
        const genStart = performance.now()
        const rOffsets = getSpiralOffsets(Math.min(renderDistance, 3))
        const queueNowMs = workerPool ? performance.now() : 0
        for (let r = 0; r < remoteAnchors.length && generatedThisFrame < maxGen; r++) {
          const ra = remoteAnchors[r]
          for (let i = 0; i < rOffsets.length; i++) {
            const cx = ra.cx + rOffsets[i][0]
            const cz = ra.cz + rOffsets[i][1]
            if (!this.chunks.has(chunkKeyInt(cx, cz))) {
              const genKey = `${cx},${cz}`
              if (workerPool && !this.savedChunkData.has(genKey)) {
                if (!this._pendingGenKeys.has(genKey)) {
                  if (!workerPool.requestChunkGen(this, cx, cz)) break
                  this._pendingGenKeys.set(genKey, queueNowMs)
                  queuedThisFrame++
                }
              } else {
                if (generatedThisFrame > 0 && genBudgetMs < Infinity && performance.now() - workStart >= genBudgetMs) break
                this.generateChunk(cx, cz)
                generatedThisFrame++
                if (generatedThisFrame >= maxGen) break
              }
            }
          }
        }
        genMs += performance.now() - genStart
      }
    }

    // Only unload when generation did not already consume the frame budget (prevents gen + unload spikes)
    const allowUnload = maxUnloads > 0 && (generatedThisFrame === 0 || genBudgetMs === Infinity || performance.now() - workStart < genBudgetMs * 0.85)
    if (allowUnload && this._unloadPending && this._unloadQueue.length > 0) {
      const unloadStart = performance.now()
      const vaoExt = gl?._vaoExt
      const unloadCap = generatedThisFrame > 0 ? Math.min(1, maxUnloads) : maxUnloads
      while (this._unloadQueue.length > 0 && unloadedThisFrame < unloadCap) {
        if (unloadedThisFrame > 0 && genBudgetMs < Infinity && performance.now() - workStart >= genBudgetMs) break
        const intKey = this._unloadQueue.pop()
        const chunk = this.chunks.get(intKey)
        if (!chunk || isChunkInKeepRange(chunk)) continue
        this._unloadChunkInstance(intKey, chunk, gl, vaoExt)
        unloadedThisFrame++
      }
      if (this._unloadQueue.length === 0) this._unloadPending = false
      unloadMs = performance.now() - unloadStart
    }

    return { generated: generatedThisFrame, queued: queuedThisFrame, unloaded: unloadedThisFrame, genMs, unloadMs }
  }
}
const _WORLD_GEN_DEPS = { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH, CHUNK_VOXEL_COUNT, FLOOR_Y, ROOF_TOP_Y, RAISED_FLOOR_Y, RAISED_ROOF_TOP_Y, CARDINAL_XZ_DIRS, BLOCKS, DEV_SEED, MAX_WAYPOINTS, TECH_INDOOR_BUFFER, TECH_BUCKET_SIZE, SR_CELL, CP_CELL, PR_CELL, SEC_CELL, OVR_CELL, ARMORY_CELL, MAIN_ELEVATOR_CELL, SUBSTRUCTURE_HOTEL_CELL, SUBSTRUCTURE_EXIT_CELL, SUBSTRUCTURE_ARCADE_CELL, SUBSTRUCTURE_OFFICE_CELL, SUBSTRUCTURE_ARMORY_CELL, SUBSTRUCTURE_POWER_ROOM_CELL, SUBSTRUCTURE_SECURITY_CELL, DOUBLE_CHEST_RIGHT_OFFSETS, coordKeyInt, fluidKeyInt, unpackFluidKeyX, unpackFluidKeyY, unpackFluidKeyZ, getConnectedFenceMask, isDoubleChestPaired, resolveContainerCluster }
installBiomeGenerators(VoxelWorld, _WORLD_GEN_DEPS)
installSubstructureWorld(VoxelWorld, _WORLD_GEN_DEPS)
installDreamGenerators(VoxelWorld, _WORLD_GEN_DEPS)
installSubstructureRooms(VoxelWorld, _WORLD_GEN_DEPS)
installPrologueGen(VoxelWorld, _WORLD_GEN_DEPS)
