import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { t, hasLangKey } from './lang.js'
import { getStairBoxes } from './stairs.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.resolve(__dirname, '../data')
const RECIPES_DIR = path.resolve(__dirname, '../recipes')

export const DEFAULT_BREAK_TIME = 2.5

export const EMPTY_BOXES = Object.freeze([])
export const UNIT_BOX = Object.freeze([0, 0, 0, 1, 1, 1])
export const UNIT_BOXES = Object.freeze([UNIT_BOX])

function normalizeSingleBox(raw) {
  if (!raw) return null
  let x0, y0, z0, x1, y1, z1
  if (Array.isArray(raw)) {
    if (raw.length !== 6) return null
    x0 = Number(raw[0]); y0 = Number(raw[1]); z0 = Number(raw[2])
    x1 = Number(raw[3]); y1 = Number(raw[4]); z1 = Number(raw[5])
  } else if (typeof raw === 'object') {
    if (Array.isArray(raw.min) && Array.isArray(raw.max)) {
      x0 = Number(raw.min[0]); y0 = Number(raw.min[1]); z0 = Number(raw.min[2])
      x1 = Number(raw.max[0]); y1 = Number(raw.max[1]); z1 = Number(raw.max[2])
    } else if (Array.isArray(raw.from) && Array.isArray(raw.to)) {
      x0 = Number(raw.from[0]) / 16; y0 = Number(raw.from[1]) / 16; z0 = Number(raw.from[2]) / 16
      x1 = Number(raw.to[0]) / 16; y1 = Number(raw.to[1]) / 16; z1 = Number(raw.to[2]) / 16
    } else {
      return null
    }
  } else {
    return null
  }

  if (
    !Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(z0) ||
    !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(z1)
  ) {
    return null
  }

  const minX = Math.min(x0, x1)
  const minY = Math.min(y0, y1)
  const minZ = Math.min(z0, z1)
  const maxX = Math.max(x0, x1)
  const maxY = Math.max(y0, y1)
  const maxZ = Math.max(z0, z1)
  if (maxX <= minX || maxY <= minY || maxZ <= minZ) return null
  return Object.freeze([minX, minY, minZ, maxX, maxY, maxZ])
}

function normalizeBoxList(raw) {
  if (raw === undefined) return null
  if (raw === null || raw === false) return EMPTY_BOXES
  if (Array.isArray(raw)) {
    if (raw.length === 0) return EMPTY_BOXES
    if (typeof raw[0] === 'number') {
      const b = normalizeSingleBox(raw)
      return b ? Object.freeze([b]) : EMPTY_BOXES
    }
    const list = []
    for (let i = 0; i < raw.length; i++) {
      const b = normalizeSingleBox(raw[i])
      if (b) list.push(b)
    }
    return list.length > 0 ? Object.freeze(list) : EMPTY_BOXES
  }
  const b = normalizeSingleBox(raw)
  return b ? Object.freeze([b]) : EMPTY_BOXES
}

function rotateBoxY(box, facing) {
  const r = facing & 3
  if (r === 0) return box
  const [x0, y0, z0, x1, y1, z1] = box
  if (r === 1) return Object.freeze([1 - z1, y0, x0, 1 - z0, y1, x1])
  if (r === 2) return Object.freeze([1 - x1, y0, 1 - z1, 1 - x0, y1, 1 - z0])
  return Object.freeze([z0, y0, 1 - x1, z1, y1, 1 - x0])
}

function rotateBoxesY(boxes, facing) {
  const r = facing & 3
  if (r === 0 || boxes.length === 0) return boxes
  const out = new Array(boxes.length)
  for (let i = 0; i < boxes.length; i++) {
    out[i] = rotateBoxY(boxes[i], r)
  }
  return Object.freeze(out)
}

function resolveStateEntry(statesSpec, def, meta) {
  if (!statesSpec) return { raw: undefined, matchedFullMeta: false }

  if (Array.isArray(statesSpec)) {
    if (statesSpec.length === 0) return { raw: undefined, matchedFullMeta: false }
    const idx = def.growable
      ? Math.min(statesSpec.length - 1, meta & 3)
      : meta % statesSpec.length
    return { raw: statesSpec[idx], matchedFullMeta: true }
  }

  if (typeof statesSpec === 'object') {
    const exactKey = String(meta)
    if (Object.prototype.hasOwnProperty.call(statesSpec, exactKey)) {
      return { raw: statesSpec[exactKey], matchedFullMeta: true }
    }

    if (def.shape === 'door') {
      const openStr = (meta & 4) !== 0 ? 'open' : 'closed'
      const halfStr = (meta & 8) !== 0 ? 'top' : 'bottom'
      const combined = `${openStr}_${halfStr}`
      if (Object.prototype.hasOwnProperty.call(statesSpec, combined)) {
        return { raw: statesSpec[combined], matchedFullMeta: false }
      }
      if (Object.prototype.hasOwnProperty.call(statesSpec, openStr)) {
        return { raw: statesSpec[openStr], matchedFullMeta: false }
      }
    } else if (def.shape === 'power_box') {
      const key = (meta & 4) !== 0 ? 'on' : 'off'
      if (Object.prototype.hasOwnProperty.call(statesSpec, key)) {
        return { raw: statesSpec[key], matchedFullMeta: false }
      }
    } else if (def.shape === 'cake') {
      const bites = String(Math.min(6, meta & 7))
      if (Object.prototype.hasOwnProperty.call(statesSpec, bites)) {
        return { raw: statesSpec[bites], matchedFullMeta: true }
      }
    } else if (def.shape === 'pipe') {
      const axisKey = String(meta & 3)
      if (Object.prototype.hasOwnProperty.call(statesSpec, axisKey)) {
        return { raw: statesSpec[axisKey], matchedFullMeta: true }
      }
    } else if (def.placement?.allowFlat && (meta & 4) !== 0) {
      const flatKey = (meta & 8) !== 0 ? 'ceiling' : 'flat'
      if (Object.prototype.hasOwnProperty.call(statesSpec, flatKey)) {
        return { raw: statesSpec[flatKey], matchedFullMeta: false }
      }
      if (Object.prototype.hasOwnProperty.call(statesSpec, 'flat')) {
        return { raw: statesSpec.flat, matchedFullMeta: false }
      }
    }

    const lowKey = String(meta & 3)
    if (Object.prototype.hasOwnProperty.call(statesSpec, lowKey)) {
      return { raw: statesSpec[lowKey], matchedFullMeta: false }
    }
    if (Object.prototype.hasOwnProperty.call(statesSpec, 'default')) {
      return { raw: statesSpec.default, matchedFullMeta: false }
    }
  }

  return { raw: undefined, matchedFullMeta: false }
}

function isSingleUnitBox(boxes) {
  if (boxes.length !== 1) return 0
  const b = boxes[0]
  return b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 1 && b[4] === 1 && b[5] === 1 ? 1 : 0
}

function computeBoxStats(boxes) {
  if (boxes.length === 0) return { maxY: 0, union: null }
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]
    if (b[0] < minX) minX = b[0]
    if (b[1] < minY) minY = b[1]
    if (b[2] < minZ) minZ = b[2]
    if (b[3] > maxX) maxX = b[3]
    if (b[4] > maxY) maxY = b[4]
    if (b[5] > maxZ) maxZ = b[5]
  }
  const union = boxes.length === 1
    ? boxes[0]
    : Object.freeze([minX, minY, minZ, maxX, maxY, maxZ])
  return { maxY, union }
}

export const MAX_BLOCK_NUMERIC_ID = 65534
const INITIAL_BLOCK_CAPACITY = 256

class GameRegistry {
  constructor() {
    this.isModded = false
    this.modDirs = []

    this._blockCapacity = INITIAL_BLOCK_CAPACITY
    this.maxBlockNumId = 0
    this.reloadVersion = 0

    this.blocksById = new Map()
    this.blocksByNum = new Array(INITIAL_BLOCK_CAPACITY).fill(null)
    this.itemsById = new Map()
    this.blockIdToItem = new Map()
    this.entitiesById = new Map()
    this.structuresById = new Map()
    this.vhsTapesById = new Map()
    this.lootTablesById = new Map()
    this.particlesById = new Map()
    this.biomesById = new Map()
    this.dimensionsById = new Map()
    this.uiScreensById = new Map()
    this.eventsById = new Map()
    this.wallTexts = { shared: [], inks: [], fonts: [] }
    this.starterKit = []
    this.hostileGraceSeconds = 180
    this.recipes = []
    this._recipesByCategory = new Map()
    this.smeltingRecipes = []
    this._smeltingByIngredient = new Map()
    this.materialItemIds = []
    this._materialItems = []
    this._vendingCatalog = []
    this._allEntities = []
    this._allStructures = []
    this._allParticles = []
    this._allBiomes = []
    this._biomesLowerMap = new Map()
    this._customMainBiomesSorted = []
    this._dreamAmalgamBiomes = []
    this._allDimensions = []
    this._dimensionVariantsByParent = new Map()
    this._allUIScreens = []
    this._uiScreensLowerMap = new Map()
    this._allEvents = []
    this._eventsLowerMap = new Map()
    this.npcTrades = { offersPerNpc: 5, offers: [] }
    this.itemTransforms = {
      rotationOrder: 'YXZ',
      firstPerson: { types: {}, items: {} },
      thirdPerson: { types: {}, items: {} },
    }
    this.ambientBlockFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.lightPassthroughFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.lightPassthroughFlags[0] = 1
    this.solidFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.dynamicSolidFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.fluidFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.opaqueFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.skyAttenFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.emissiveFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.slabFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.stairFlags = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.coveredTransformId = new Uint16Array(INITIAL_BLOCK_CAPACITY)
    this._acousticReflectance = new Float32Array(INITIAL_BLOCK_CAPACITY).fill(0.72)
    this._acousticSemiTransparent = new Uint8Array(INITIAL_BLOCK_CAPACITY)
    this.acousticReflectanceFlags = this._acousticReflectance
    this.acousticSemiTransparentFlags = this._acousticSemiTransparent

    // Precomputed per-(numericId, meta & 15) box caches (zero runtime allocation)
    this._colBoxes = new Array(INITIAL_BLOCK_CAPACITY * 16).fill(EMPTY_BOXES)
    this._colMaxY = new Float32Array(INITIAL_BLOCK_CAPACITY * 16)
    this._colIsUnit = new Uint8Array(INITIAL_BLOCK_CAPACITY * 16)
    this._selBoxes = new Array(INITIAL_BLOCK_CAPACITY * 16).fill(EMPTY_BOXES)
    this._selMaxY = new Float32Array(INITIAL_BLOCK_CAPACITY * 16)
    this._selUnion = new Array(INITIAL_BLOCK_CAPACITY * 16).fill(null)
    this._selIsUnit = new Uint8Array(INITIAL_BLOCK_CAPACITY * 16)
    // Precomputed per-(numericId, isSecondary*4 | facing) seam-extended boxes for doubleChest blocks
    this._doubleColBoxes = new Array(INITIAL_BLOCK_CAPACITY * 8).fill(null)
    this._doubleSelBoxes = new Array(INITIAL_BLOCK_CAPACITY * 8).fill(null)
    this._doubleSelUnion = new Array(INITIAL_BLOCK_CAPACITY * 8).fill(null)

    this.reload({ isModded: false, modDirs: [] })
  }

  _ensureBlockCapacity(minSlots) {
    if (minSlots <= this._blockCapacity) return
    let nextCap = this._blockCapacity
    while (nextCap < minSlots) nextCap *= 2
    nextCap = Math.min(65536, Math.max(nextCap, minSlots))
    const prevCap = this._blockCapacity
    if (nextCap <= prevCap) return

    const growTyped = (oldArr, Ctor, fillVal = 0) => {
      const next = new Ctor(nextCap)
      if (fillVal !== 0) next.fill(fillVal)
      next.set(oldArr)
      return next
    }
    const growArray = (oldArr, mul, fillVal) => {
      const next = new Array(nextCap * mul).fill(fillVal)
      for (let i = 0; i < oldArr.length; i++) next[i] = oldArr[i]
      return next
    }

    this.blocksByNum = growArray(this.blocksByNum, 1, null)
    this.ambientBlockFlags = growTyped(this.ambientBlockFlags, Uint8Array)
    this.lightPassthroughFlags = growTyped(this.lightPassthroughFlags, Uint8Array)
    this.solidFlags = growTyped(this.solidFlags, Uint8Array)
    this.dynamicSolidFlags = growTyped(this.dynamicSolidFlags, Uint8Array)
    this.fluidFlags = growTyped(this.fluidFlags, Uint8Array)
    this.opaqueFlags = growTyped(this.opaqueFlags, Uint8Array)
    this.skyAttenFlags = growTyped(this.skyAttenFlags, Uint8Array)
    this.emissiveFlags = growTyped(this.emissiveFlags, Uint8Array)
    this.slabFlags = growTyped(this.slabFlags, Uint8Array)
    this.stairFlags = growTyped(this.stairFlags, Uint8Array)
    this.coveredTransformId = growTyped(this.coveredTransformId, Uint16Array)
    this._acousticReflectance = growTyped(this._acousticReflectance, Float32Array, 0.72)
    this._acousticSemiTransparent = growTyped(this._acousticSemiTransparent, Uint8Array)
    this.acousticReflectanceFlags = this._acousticReflectance
    this.acousticSemiTransparentFlags = this._acousticSemiTransparent

    this._colBoxes = growArray(this._colBoxes, 16, EMPTY_BOXES)
    this._colMaxY = growTyped(this._colMaxY, Float32Array)
    this._colIsUnit = growTyped(this._colIsUnit, Uint8Array)
    this._selBoxes = growArray(this._selBoxes, 16, EMPTY_BOXES)
    this._selMaxY = growTyped(this._selMaxY, Float32Array)
    this._selUnion = growArray(this._selUnion, 16, null)
    this._selIsUnit = growTyped(this._selIsUnit, Uint8Array)
    this._doubleColBoxes = growArray(this._doubleColBoxes, 8, null)
    this._doubleSelBoxes = growArray(this._doubleSelBoxes, 8, null)
    this._doubleSelUnion = growArray(this._doubleSelUnion, 8, null)

    this._blockCapacity = nextCap
  }

  _getDataRoots() {
    if (this.isModded) {
      return this.modDirs
        .map((d) => path.join(d, 'data'))
        .filter((d) => fs.existsSync(d))
    }
    return fs.existsSync(DATA_DIR) ? [DATA_DIR] : []
  }

  _getRecipeRoots() {
    if (this.isModded) {
      return this.modDirs
        .map((d) => path.join(d, 'recipes'))
        .filter((d) => fs.existsSync(d))
    }
    return fs.existsSync(RECIPES_DIR) ? [RECIPES_DIR] : []
  }

  _registerBuiltinPlaceholderBlock() {
    const rawName = 'PLACEHOLDER'
    const nameKey = 'block.placeholder.name'
    let placeholderNumId = 254
    if (this.blocksByNum[placeholderNumId]) {
      placeholderNumId = this._allocateNextFreeBlockNumericId()
      if (!placeholderNumId) return
    }
    this._ensureBlockCapacity(placeholderNumId + 1)
    if (placeholderNumId > this.maxBlockNumId) this.maxBlockNumId = placeholderNumId
    const def = {
      id: 'placeholder',
      numericId: placeholderNumId,
      rawName,
      nameKey,
      name: this._resolveLocalizedName(nameKey, rawName, 'placeholder'),
      solid: true,
      opaque: true,
      shape: 'cube',
      texture: '__placeholder__',
      color: [1, 1, 1],
      maxStack: 64,
      breakTime: 0.6,
    }
    this.blocksById.set(def.id, def)
    this.blocksByNum[def.numericId] = def
    this.precomputeBlockBoxes(def)
    this._syncBlockFlagSlot(def.numericId, def)

    const itemDef = {
      id: def.id,
      rawName,
      nameKey,
      name: def.name,
      category: 'block',
      blockId: def.numericId,
      maxStack: 64,
      color: [1, 1, 1],
      heal: 0,
    }
    this.itemsById.set(itemDef.id, itemDef)
    this.blockIdToItem.set(def.numericId, itemDef)
  }

  reload({ isModded = false, modDirs = [] } = {}) {
    this.isModded = Boolean(isModded)
    this.modDirs = Array.isArray(modDirs)
      ? modDirs.filter((d) => typeof d === 'string' && d)
      : []

    this.blocksById.clear()
    this.blocksByNum.fill(null)
    this.maxBlockNumId = 0
    this.itemsById.clear()
    this.blockIdToItem.clear()
    this.entitiesById.clear()
    this.structuresById.clear()
    this.vhsTapesById.clear()
    this._allVhsTapes = []
    this.lootTablesById.clear()
    this.particlesById.clear()
    this.biomesById.clear()
    this.dimensionsById.clear()
    this.uiScreensById.clear()
    this.eventsById.clear()
    this.wallTexts = { shared: [], inks: [], fonts: [] }
    this.recipes = []
    this._recipesByCategory.clear()
    this.smeltingRecipes = []
    this._smeltingByIngredient.clear()
    this.materialItemIds = []
    this._materialItems = []
    this._vendingCatalog = []
    this._allEntities = []
    this._allStructures = []
    this._allParticles = []
    this._allBiomes = []
    this._biomesLowerMap.clear()
    this._customMainBiomesSorted = []
    this._dreamAmalgamBiomes = []
    this._allDimensions = []
    this._allUIScreens = []
    this._uiScreensLowerMap.clear()
    this._allEvents = []
    this._eventsLowerMap.clear()
    this.npcTrades = { offersPerNpc: 5, offers: [] }
    this.starterKit = []
    this.hostileGraceSeconds = 180
    this.itemTransforms = {
      rotationOrder: 'YXZ',
      firstPerson: { types: {}, items: {} },
      thirdPerson: { types: {}, items: {} },
    }
    this._resetBlockFlags()

    this.blocksByNum[0] = {
      id: 'air',
      numericId: 0,
      nameKey: 'block.air.name',
      rawName: 'AIR',
      name: t('block.air.name', null, 'AIR'),
      solid: false,
      shape: 'none',
    }
    this.precomputeBlockBoxes(this.blocksByNum[0])
    this._syncBlockFlagSlot(0, this.blocksByNum[0])

    this.loadBlocks()
    if (this.isModded && !this.blocksById.has('placeholder')) {
      this._registerBuiltinPlaceholderBlock()
    }
    this.reloadVersion = (this.reloadVersion || 0) + 1
    this.loadItems()
    this.loadEntities()
    this.loadStructures()
    this.loadVhsTapes()
    this.loadLootTables()
    this.loadWallTexts()
    this.loadParticles()
    this.loadRecipes()
    this.loadDimensions()
    this.loadBiomes()
    this.loadUIScreens()
    this.loadEvents()
    this.loadNpcTrades()
    this.loadItemTransforms()
    this.loadStarterKit()
  }

  precomputeBlockBoxes(def) {
    if (!def || typeof def.numericId !== 'number') return
    const numId = def.numericId | 0
    if (numId < 0 || numId > MAX_BLOCK_NUMERIC_ID) return
    this._ensureBlockCapacity(numId + 1)
    const baseCol = normalizeBoxList(def.collisionBox)
    const baseSel = normalizeBoxList(def.selectionBox)
    const canRotate = Boolean(def.directional && def.shape !== 'pipe')

    for (let meta = 0; meta < 16; meta++) {
      const slot = (numId << 4) | meta

      // 1. Resolve Collision Boxes
      let colBoxes = null
      let colMatchedFull = false
      if (def.collisionBoxStates) {
        const res = resolveStateEntry(def.collisionBoxStates, def, meta)
        if (res.raw !== undefined) {
          colBoxes = normalizeBoxList(res.raw)
          colMatchedFull = res.matchedFullMeta
        }
      }
      if (colBoxes === null && def.shape === 'slab') {
        if (!def.solid || (def.dynamicSolid && (meta & 4) !== 0)) {
          colBoxes = EMPTY_BOXES
        } else {
          const slabState = meta & 3
          if (slabState === 0) {
            colBoxes = Object.freeze([Object.freeze([0, 0, 0, 1, 0.5, 1])])
          } else if (slabState === 1) {
            colBoxes = Object.freeze([Object.freeze([0, 0.5, 0, 1, 1, 1])])
          } else {
            colBoxes = UNIT_BOXES
          }
          colMatchedFull = true
        }
      }
      if (colBoxes === null && def.shape === 'stairs') {
        colBoxes = (!def.solid || (def.dynamicSolid && (meta & 8) !== 0))
          ? EMPTY_BOXES
          : getStairBoxes(meta, 0)
        colMatchedFull = true
      }
      if (colBoxes === null) {
        colBoxes = baseCol
      }
      if (colBoxes === null) {
        // Backward-compatible fallback to legacy collisionHeight/shape/dynamicSolid
        if (!def.solid || def.shape === 'none' || (def.dynamicSolid && (meta & 4) !== 0)) {
          colBoxes = EMPTY_BOXES
        } else if (def.shape === 'cake') {
          const bites = Math.min(6, meta & 7)
          colBoxes = Object.freeze([
            Object.freeze([(1 + bites * 2) / 16, 0, 1 / 16, 15 / 16, 0.5, 15 / 16]),
          ])
        } else {
          const h = typeof def.collisionHeight === 'number'
            ? def.collisionHeight
            : (def.shape === 'slab' ? 0.5 : 1)
          colBoxes = h <= 0
            ? EMPTY_BOXES
            : (h === 1 ? UNIT_BOXES : Object.freeze([Object.freeze([0, 0, 0, 1, h, 1])]))
        }
      } else if (canRotate && !colMatchedFull && (meta & 3) !== 0) {
        colBoxes = rotateBoxesY(colBoxes, meta & 3)
      }

      if (isSingleUnitBox(colBoxes)) colBoxes = UNIT_BOXES
      const colStats = computeBoxStats(colBoxes)
      this._colBoxes[slot] = colBoxes
      this._colMaxY[slot] = colStats.maxY
      this._colIsUnit[slot] = isSingleUnitBox(colBoxes)

      // 2. Resolve Selection Boxes
      let selBoxes = null
      let selMatchedFull = false
      if (def.selectionBoxStates) {
        const res = resolveStateEntry(def.selectionBoxStates, def, meta)
        if (res.raw !== undefined) {
          selBoxes = normalizeBoxList(res.raw)
          selMatchedFull = res.matchedFullMeta
        }
      }
      if (selBoxes === null && def.shape === 'slab') {
        const slabState = meta & 3
        if (slabState === 0) {
          selBoxes = Object.freeze([Object.freeze([0, 0, 0, 1, 0.5, 1])])
        } else if (slabState === 1) {
          selBoxes = Object.freeze([Object.freeze([0, 0.5, 0, 1, 1, 1])])
        } else {
          selBoxes = UNIT_BOXES
        }
        selMatchedFull = true
      }
      if (selBoxes === null && def.shape === 'stairs') {
        selBoxes = getStairBoxes(meta, 0)
        selMatchedFull = true
      }
      if (selBoxes === null) {
        selBoxes = baseSel
      }
      if (selBoxes === null) {
        // Backward-compatible fallback to selectionHeight / heightVariants / stageHeights / collision
        if (def.shape === 'none' || def.fluid) {
          selBoxes = EMPTY_BOXES
        } else if (def.shape === 'cake') {
          const bites = Math.min(6, meta & 7)
          selBoxes = Object.freeze([
            Object.freeze([(1 + bites * 2) / 16, 0, 1 / 16, 15 / 16, 0.5, 15 / 16]),
          ])
        } else {
          let h
          if (typeof def.selectionHeight === 'number') {
            h = def.selectionHeight
          } else if (def.variableHeight && Array.isArray(def.heightVariants) && def.heightVariants.length > 0) {
            h = Math.min(1, def.heightVariants[meta % def.heightVariants.length] ?? 0.9)
          } else if (def.growable && Array.isArray(def.stageHeights) && def.stageHeights.length > 0) {
            h = def.stageHeights[Math.min(def.stageHeights.length - 1, meta & 3)] ?? 0.9
          } else if (typeof def.collisionHeight === 'number') {
            h = def.collisionHeight
          } else if (def.shape === 'slab') {
            h = 0.5
          } else {
            h = 1
          }
          selBoxes = h <= 0
            ? EMPTY_BOXES
            : (h === 1 ? UNIT_BOXES : Object.freeze([Object.freeze([0, 0, 0, 1, h, 1])]))
        }
      } else if (canRotate && !selMatchedFull && (meta & 3) !== 0) {
        selBoxes = rotateBoxesY(selBoxes, meta & 3)
      }

      if (isSingleUnitBox(selBoxes)) selBoxes = UNIT_BOXES
      const selStats = computeBoxStats(selBoxes)
      this._selBoxes[slot] = selBoxes
      this._selMaxY[slot] = selStats.maxY
      this._selUnion[slot] = selStats.union
      this._selIsUnit[slot] = isSingleUnitBox(selBoxes)
    }

    if (def.doubleChest) {
      const rightOffsets = [[1, 0], [0, 1], [-1, 0], [0, -1]]
      const extendSeamBoxes = (boxes, seamDx, seamDz) => {
        if (!boxes || boxes.length === 0) return boxes
        const out = new Array(boxes.length)
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i]
          let x0 = b[0], y0 = b[1], z0 = b[2], x1 = b[3], y1 = b[4], z1 = b[5]
          if (seamDx > 0) x1 = 1
          else if (seamDx < 0) x0 = 0
          if (seamDz > 0) z1 = 1
          else if (seamDz < 0) z0 = 0
          out[i] = Object.freeze([x0, y0, z0, x1, y1, z1])
        }
        return Object.freeze(out)
      }
      for (let facing = 0; facing < 4; facing++) {
        const ro = rightOffsets[facing]
        const baseSlot = (numId << 4) | facing
        const baseColBoxes = this._colBoxes[baseSlot]
        const baseSelBoxes = this._selBoxes[baseSlot]
        // isSecondary = 0 -> primary half (extends +rightOffset toward secondary)
        const pIdx = (numId << 3) | facing
        this._doubleColBoxes[pIdx] = extendSeamBoxes(baseColBoxes, ro[0], ro[1])
        const pSel = extendSeamBoxes(baseSelBoxes, ro[0], ro[1])
        this._doubleSelBoxes[pIdx] = pSel
        this._doubleSelUnion[pIdx] = computeBoxStats(pSel).union
        // isSecondary = 1 -> secondary half (extends -rightOffset toward primary)
        const sIdx = (numId << 3) | 4 | facing
        this._doubleColBoxes[sIdx] = extendSeamBoxes(baseColBoxes, -ro[0], -ro[1])
        const sSel = extendSeamBoxes(baseSelBoxes, -ro[0], -ro[1])
        this._doubleSelBoxes[sIdx] = sSel
        this._doubleSelUnion[sIdx] = computeBoxStats(sSel).union
      }
    }
  }

  _readJsonFile(fullPath, contextLabel = fullPath) {
    try {
      let raw = fs.readFileSync(fullPath, 'utf8')
      if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1)
      if (!raw.trim()) return null
      return JSON.parse(raw)
    } catch (err) {
      console.warn(`[Registry] Failed to parse ${contextLabel}:`, err.message)
      return null
    }
  }

  readJsonFiles(folderPath) {
    if (!fs.existsSync(folderPath)) return []
    const files = fs.readdirSync(folderPath).filter((f) => f.endsWith('.json')).sort()
    const results = []
    for (const file of files) {
      const fullPath = path.join(folderPath, file)
      const parsed = this._readJsonFile(fullPath, `"${fullPath}"`)
      if (Array.isArray(parsed)) results.push(...parsed)
      else if (parsed && typeof parsed === 'object') results.push(parsed)
    }
    return results
  }

  _resolveLocalizedName(key, rawName, fallbackId) {
    if (hasLangKey(key)) return t(key)
    if (typeof rawName === 'string' && hasLangKey(rawName)) return t(rawName)
    return rawName || String(fallbackId || '').toUpperCase()
  }

  _allocateNextFreeBlockNumericId(reservedSlot = 0) {
    for (let slot = 1; slot <= MAX_BLOCK_NUMERIC_ID; slot++) {
      if (slot === reservedSlot) continue
      if (slot >= this._blockCapacity || !this.blocksByNum[slot]) return slot
    }
    return 0
  }

  _allocateModBlockNumericId(preferredId, existingBlock = null) {
    if (existingBlock && Number.isInteger(existingBlock.numericId) && existingBlock.numericId > 0) {
      return existingBlock.numericId
    }
    const reserved = this.isModded ? 254 : 0
    if (
      Number.isInteger(preferredId) &&
      preferredId >= 1 &&
      preferredId <= MAX_BLOCK_NUMERIC_ID &&
      preferredId !== reserved &&
      (preferredId >= this._blockCapacity || !this.blocksByNum[preferredId])
    ) {
      return preferredId
    }
    return this._allocateNextFreeBlockNumericId(reserved)
  }

  _resetBlockFlags() {
    this.ambientBlockFlags.fill(0)
    this.lightPassthroughFlags.fill(0)
    this.lightPassthroughFlags[0] = 1
    this.solidFlags.fill(0)
    this.dynamicSolidFlags.fill(0)
    this.fluidFlags.fill(0)
    this.opaqueFlags.fill(0)
    this.skyAttenFlags.fill(0)
    this.emissiveFlags.fill(0)
    this.slabFlags.fill(0)
    this.stairFlags.fill(0)
    this.coveredTransformId.fill(0)
    this._acousticReflectance.fill(0.72)
    this._acousticSemiTransparent.fill(0)

    this._colBoxes.fill(EMPTY_BOXES)
    this._colMaxY.fill(0)
    this._colIsUnit.fill(0)
    this._selBoxes.fill(EMPTY_BOXES)
    this._selMaxY.fill(0)
    this._selUnion.fill(null)
    this._selIsUnit.fill(0)
    this._doubleColBoxes.fill(null)
    this._doubleSelBoxes.fill(null)
    this._doubleSelUnion.fill(null)
  }

  _syncBlockFlagSlot(numId, def) {
    const numSlot = numId | 0
    if (numSlot <= 0 || numSlot > MAX_BLOCK_NUMERIC_ID || !def) {
      this.lightPassthroughFlags[0] = 1
      this.solidFlags[0] = 0
      this.dynamicSolidFlags[0] = 0
      this.fluidFlags[0] = 0
      this.opaqueFlags[0] = 0
      this.skyAttenFlags[0] = 0
      this.emissiveFlags[0] = 0
      this.slabFlags[0] = 0
      this.stairFlags[0] = 0
      this.coveredTransformId[0] = 0
      this.ambientBlockFlags[0] = 0
      this._acousticReflectance[0] = 0.72
      this._acousticSemiTransparent[0] = 0
      return
    }
    const passthrough = this.allowsLightPassthrough(def) ? 1 : 0
    this.lightPassthroughFlags[numSlot] = passthrough
    this.opaqueFlags[numSlot] = passthrough ? 0 : 1
    if (passthrough === 0) {
      this.skyAttenFlags[numSlot] = 15
    } else if (typeof def.skyLightAttenuation === 'number' && Number.isFinite(def.skyLightAttenuation)) {
      this.skyAttenFlags[numSlot] = Math.max(0, Math.min(15, Math.floor(def.skyLightAttenuation)))
    } else if (def.fluid && !def.emissive) {
      this.skyAttenFlags[numSlot] = 2
    } else if (def.solid && (def.id?.includes('leaves') || def.id?.includes('leaf'))) {
      this.skyAttenFlags[numSlot] = 2
    } else {
      this.skyAttenFlags[numSlot] = 0
    }
    this.solidFlags[numSlot] = def.solid === true ? 1 : 0
    this.dynamicSolidFlags[numSlot] = def.dynamicSolid ? 1 : 0
    this.fluidFlags[numSlot] = def.fluid === true ? 1 : 0
    this.slabFlags[numSlot] = def.shape === 'slab' ? 1 : 0
    this.stairFlags[numSlot] = def.shape === 'stairs' ? 1 : 0
    const lightLvl = typeof def.lightLevel === 'number' && Number.isFinite(def.lightLevel) ? def.lightLevel : 0
    this.emissiveFlags[numSlot] = (def.emissive || def.flashing || lightLvl > 0) ? 1 : 0

    const refl = Number(def.acousticReflectance)
    this._acousticReflectance[numSlot] = Number.isFinite(refl) ? refl : 0.66
    this._acousticSemiTransparent[numSlot] = def.acousticSemiTransparent !== undefined
      ? (def.acousticSemiTransparent ? 1 : 0)
      : (def.shape === 'slab' || def.shape === 'stairs' ? 1 : 0)

    this.ambientBlockFlags[numSlot] = (
      def.ambient_particle ||
      (Array.isArray(def.ambient_particles) && def.ambient_particles.length > 0) ||
      def.ambient_sound
    )
      ? 1
      : 0
  }

  loadBlocks() {
    this._resetBlockFlags()

    // Collect & merge block definitions across roots (later defs with the same id override earlier ones)
    const collectedById = new Map()
    const roots = this._getDataRoots()
    for (const root of roots) {
      const defs = this.readJsonFiles(path.join(root, 'blocks'))
      for (const rawDef of defs) {
        if (!rawDef?.id || rawDef.id === 'air') continue
        const prev = collectedById.get(rawDef.id)
        const merged = { ...rawDef }
        if (prev && merged.numericId === undefined && prev.numericId !== undefined) {
          merged.numericId = prev.numericId
        }
        collectedById.set(merged.id, merged)
      }
    }

    // Declarative variant expansion: any block with `variants: { slab: true|obj, stairs: true|obj }`
    // auto-generates `<id>_slab` and/or `<id>_stairs` unless a physical block file with that ID already exists.
    const parentSnapshot = Array.from(collectedById.values())
    for (const parent of parentSnapshot) {
      const variants = parent?.variants
      if (!variants || typeof variants !== 'object') continue
      const parentName = String(parent.rawName ?? parent.name ?? parent.id.replace(/_/g, ' ').toUpperCase())
      const sharedBase = {
        solid: true,
        opaque: false,
        maxStack: parent.maxStack ?? 64,
        ...(parent.tool !== undefined ? { tool: parent.tool } : {}),
        ...(parent.minToolTier !== undefined ? { minToolTier: parent.minToolTier } : {}),
        ...(parent.breakTime !== undefined ? { breakTime: parent.breakTime } : {}),
        ...(parent.defaultBreakTime !== undefined ? { defaultBreakTime: parent.defaultBreakTime } : {}),
        ...(parent.acousticReflectance !== undefined ? { acousticReflectance: parent.acousticReflectance } : {}),
        ...(parent.faces ? { faces: JSON.parse(JSON.stringify(parent.faces)) } : {}),
        ...(parent.sounds ? { sounds: { ...parent.sounds } } : {}),
        ...(parent.texture ? { texture: parent.texture } : {}),
        ...(parent.color ? { color: [...parent.color] } : {}),
        variantParent: parent.id,
        autoGeneratedVariant: true,
      }

      if (variants.slab) {
        const spec = typeof variants.slab === 'object' ? variants.slab : {}
        const slabId = spec.id || `${parent.id}_slab`
        if (!collectedById.has(slabId)) {
          collectedById.set(slabId, {
            ...sharedBase,
            ...spec,
            id: slabId,
            name: spec.name || `${parentName} SLAB`,
            shape: 'slab',
            variantKind: 'slab',
          })
        }
      }

      if (variants.stairs) {
        const spec = typeof variants.stairs === 'object' ? variants.stairs : {}
        const stairsId = spec.id || `${parent.id}_stairs`
        if (!collectedById.has(stairsId)) {
          collectedById.set(stairsId, {
            ...sharedBase,
            ...spec,
            id: stairsId,
            name: spec.name || `${parentName} STAIRS`,
            shape: 'stairs',
            directional: true,
            variantKind: 'stairs',
          })
        }
      }
    }

    const usedSlots = new Set()
    const reservedPlaceholderSlot = (this.isModded && !collectedById.has('placeholder')) ? 254 : 0
    const pendingAuto = []

    // Pass 1: Claim all valid explicit numericIds first so existing IDs never shift
    for (const def of collectedById.values()) {
      const rawNum = def.numericId !== undefined && def.numericId !== null && def.numericId !== ''
        ? Number(def.numericId)
        : NaN
      if (
        Number.isInteger(rawNum) &&
        rawNum >= 1 &&
        rawNum <= MAX_BLOCK_NUMERIC_ID &&
        rawNum !== reservedPlaceholderSlot &&
        !usedSlots.has(rawNum)
      ) {
        def.numericId = rawNum
        usedSlots.add(rawNum)
      } else {
        if (Number.isInteger(rawNum) && usedSlots.has(rawNum)) {
          console.warn(`[Registry] Duplicate numericId ${rawNum} on block "${def.id}" — auto-assigning a free ID.`)
        }
        delete def.numericId
        pendingAuto.push(def)
      }
    }

    // Pass 2: Deterministically auto-assign free numericIds (1..65534) to any block without one
    if (pendingAuto.length > 0) {
      pendingAuto.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      let cursor = 1
      for (const def of pendingAuto) {
        while (cursor <= MAX_BLOCK_NUMERIC_ID && (usedSlots.has(cursor) || cursor === reservedPlaceholderSlot)) {
          cursor++
        }
        if (cursor > MAX_BLOCK_NUMERIC_ID) {
          console.warn(`[Registry] Block limit (${MAX_BLOCK_NUMERIC_ID}) reached; skipping "${def.id}".`)
          continue
        }
        def.numericId = cursor
        usedSlots.add(cursor)
        cursor++
      }
    }

    let maxNumId = 0
    for (const def of collectedById.values()) {
      if (Number.isInteger(def.numericId) && def.numericId > maxNumId) {
        maxNumId = def.numericId
      }
    }
    this._ensureBlockCapacity(maxNumId + 1)
    this.maxBlockNumId = maxNumId

    for (const def of collectedById.values()) {
      if (!Number.isInteger(def.numericId) || def.numericId <= 0 || def.numericId > MAX_BLOCK_NUMERIC_ID) continue
      const numSlot = def.numericId

      const rawName = def.rawName ?? def.name
      const blockNameKey = `block.${def.id}.name`
      const blockName = this._resolveLocalizedName(blockNameKey, rawName, def.id)
      def.rawName = rawName
      def.nameKey = blockNameKey
      def.name = blockName

      this.blocksById.set(def.id, def)
      this.blocksByNum[numSlot] = def
      this.precomputeBlockBoxes(def)
      this._syncBlockFlagSlot(numSlot, def)

      if (def.dropSelf === false) continue

      const topOrAll = def.faces?.top || def.faces?.all || (def.texture ? { texture: def.texture, color: def.color } : null)
      const itemNameKey = `item.${def.id}.name`
      const itemName = hasLangKey(itemNameKey) ? t(itemNameKey) : blockName
      const itemDef = {
        id: def.id,
        rawName,
        nameKey: hasLangKey(itemNameKey) ? itemNameKey : blockNameKey,
        name: itemName,
        category: 'block',
        blockId: def.numericId,
        maxStack: def.maxStack ?? 64,
        color: topOrAll?.color || def.color || [1, 1, 1],
        heal: def.heal ?? 0,
        ...(def.itemTexture ? { texture: def.itemTexture } : {}),
        ...(def.useAction ? { useAction: def.useAction } : {}),
        ...(def.hudUseAction ? { hudUseAction: def.hudUseAction } : {}),
        ...(def.components?.lore_note ? { loreDocType: def.interact?.docType || def.components.lore_note } : {}),
        ...(typeof def.armorSlot === 'number' ? { armorSlot: def.armorSlot } : {}),
        ...(typeof def.defense === 'number' ? { defense: def.defense } : {}),
        ...(def.armorModel ? { armorModel: def.armorModel } : {}),
        ...(def.armorFemaleModel ? { armorFemaleModel: def.armorFemaleModel } : {}),
        ...(def.armorTexture ? { armorTexture: def.armorTexture } : {}),
      }
      this.itemsById.set(itemDef.id, itemDef)
      this.blockIdToItem.set(def.numericId, itemDef)
    }

    for (const def of this.blocksById.values()) {
      if (typeof def.convertWhenCoveredBySolid === 'string' && def.convertWhenCoveredBySolid) {
        const target = this.blocksById.get(def.convertWhenCoveredBySolid)
        if (target && Number.isInteger(target.numericId) && target.numericId > 0) {
          this.coveredTransformId[def.numericId] = target.numericId
        }
      }
    }
  }

  exportBlockPalette() {
    const palette = {}
    for (let id = 1; id <= this.maxBlockNumId; id++) {
      const def = this.blocksByNum[id]
      if (def && def.id && def.id !== 'air') {
        palette[String(id)] = def.id
      }
    }
    return palette
  }

  buildBlockIdRemap(savedPalette) {
    if (!savedPalette || typeof savedPalette !== 'object') return null
    const entries = Object.entries(savedPalette)
    if (entries.length === 0) return null

    let maxSavedId = 0
    const parsedPairs = []
    for (const [k, v] of entries) {
      let savedNum = Number(k)
      let blockId = typeof v === 'string' ? v : null
      if (!Number.isInteger(savedNum) && typeof v === 'number' && Number.isInteger(v)) {
        savedNum = v
        blockId = k
      }
      if (!Number.isInteger(savedNum) || savedNum <= 0 || savedNum > 65535 || !blockId) continue
      if (savedNum > maxSavedId) maxSavedId = savedNum
      parsedPairs.push([savedNum, blockId])
    }
    if (parsedPairs.length === 0) return null

    const placeholderNum = this.getBlockNum('placeholder') || 0
    const remap = new Uint16Array(maxSavedId + 1)
    for (let i = 0; i <= maxSavedId; i++) remap[i] = i

    let needsRemap = false
    for (let i = 0; i < parsedPairs.length; i++) {
      const [savedNum, blockId] = parsedPairs[i]
      if (blockId === 'air') {
        remap[savedNum] = 0
        if (savedNum !== 0) needsRemap = true
        continue
      }
      const currentNum = this.getBlockNum(blockId)
      const targetNum = currentNum > 0 ? currentNum : placeholderNum
      remap[savedNum] = targetNum
      if (targetNum !== savedNum) needsRemap = true
    }

    return needsRemap ? remap : null
  }

  loadItems() {
    this.materialItemIds = []
    const vendingEntries = []
    for (const root of this._getDataRoots()) {
      const itemsDir = path.join(root, 'items')
      if (!fs.existsSync(itemsDir)) continue
      const files = fs.readdirSync(itemsDir).filter((f) => f.endsWith('.json')).sort()
      for (const file of files) {
        const parsed = this._readJsonFile(path.join(itemsDir, file), `items/"${file}"`)
        if (!parsed) continue
        const list = Array.isArray(parsed) ? parsed : [parsed]
        for (const def of list) {
          if (!def?.id) continue
          const rawName = def.rawName ?? def.name
          const nameKey = `item.${def.id}.name`
          const localizedName = this._resolveLocalizedName(nameKey, rawName, def.id)
          const itemObj = {
            ...def,
            rawName,
            nameKey,
            name: localizedName,
            texture: def.texture || `${def.id}.png`,
          }
          this.itemsById.set(def.id, itemObj)
          if (file === 'materials.json' && !this.materialItemIds.includes(def.id)) {
            this.materialItemIds.push(def.id)
          }
          if (itemObj.vending && typeof itemObj.vending === 'object') {
            const vSpec = itemObj.vending
            const vNameKey = vSpec.nameKey || `form.ui.vending.item.${itemObj.id}.name`
            const vDescKey = vSpec.descKey || `form.ui.vending.item.${itemObj.id}.desc`
            const explicitCode = typeof vSpec.code === 'string' && /^[a-z0-9]{2}$/i.test(vSpec.code.trim())
              ? vSpec.code.trim().toUpperCase()
              : null
            vendingEntries.push({
              itemId: itemObj.id,
              order: Number(vSpec.order ?? 99),
              price: Math.max(1, Number(vSpec.price) || 1),
              code: explicitCode,
              nameKey: vNameKey,
              descKey: vDescKey,
              get name() { return t(vNameKey, null, itemObj.name) },
              get desc() { return t(vDescKey, null, '') },
            })
          }
        }
      }
    }
    this._materialItems = this.materialItemIds.map((id) => this.itemsById.get(id)).filter(Boolean)
    vendingEntries.sort((a, b) => a.order - b.order)
    const usedCodes = new Set()
    for (const entry of vendingEntries) {
      if (entry.code && !usedCodes.has(entry.code)) {
        usedCodes.add(entry.code)
      } else {
        entry.code = null
      }
    }
    let autoIdx = 0
    for (const entry of vendingEntries) {
      if (entry.code) continue
      while (true) {
        const row = Math.floor(autoIdx / 3)
        const col = (autoIdx % 3) + 1
        autoIdx++
        const rowLetter = String.fromCharCode(65 + Math.min(25, row))
        const candidate = `${rowLetter}${col}`
        if (!usedCodes.has(candidate)) {
          entry.code = candidate
          usedCodes.add(candidate)
          break
        }
      }
    }
    this._vendingCatalog = vendingEntries
  }

  loadEntities() {
    for (const root of this._getDataRoots()) {
      const defs = this.readJsonFiles(path.join(root, 'entities'))
      for (const def of defs) {
        if (!def?.id) continue
        const rawName = def.rawName ?? def.name
        const nameKey = `entity.${def.id}.name`
        def.rawName = rawName
        def.nameKey = nameKey
        def.name = this._resolveLocalizedName(nameKey, rawName, def.id)
        this.entitiesById.set(def.id, def)
      }
    }
    this._allEntities = Array.from(this.entitiesById.values())
  }

  refreshTranslations() {
    if (this.blocksByNum[0]) {
      this.blocksByNum[0].name = this._resolveLocalizedName('block.air.name', this.blocksByNum[0].rawName, 'air')
    }
    for (const def of this.blocksById.values()) {
      def.name = this._resolveLocalizedName(`block.${def.id}.name`, def.rawName, def.id)
    }
    for (const itemDef of this.itemsById.values()) {
      const key = itemDef.category === 'block' && !hasLangKey(`item.${itemDef.id}.name`)
        ? `block.${itemDef.id}.name`
        : `item.${itemDef.id}.name`
      itemDef.name = this._resolveLocalizedName(key, itemDef.rawName, itemDef.id)
    }
    for (const entDef of this.entitiesById.values()) {
      entDef.name = this._resolveLocalizedName(`entity.${entDef.id}.name`, entDef.rawName, entDef.id)
    }
  }

  loadStructures() {
    for (const root of this._getDataRoots()) {
      const defs = this.readJsonFiles(path.join(root, 'structures'))
      for (const def of defs) {
        if (!def?.id) continue
        this.structuresById.set(def.id, def)
      }
    }
    this._allStructures = Array.from(this.structuresById.values())
  }

  loadVhsTapes() {
    this.vhsTapesById.clear()
    for (const root of this._getDataRoots()) {
      const defs = this.readJsonFiles(path.join(root, 'vhs_tapes'))
      for (const def of defs) {
        if (!def || typeof def !== 'object') continue
        const key = typeof def.tapeId === 'number' && Number.isFinite(def.tapeId)
          ? Math.floor(def.tapeId)
          : (def.id || def.code)
        if (key === undefined || key === null || key === '') continue
        this.vhsTapesById.set(String(key), def)
        if (def.id) this.vhsTapesById.set(String(def.id), def)
        if (def.code) this.vhsTapesById.set(String(def.code), def)
      }
    }
    const unique = new Map()
    for (const def of this.vhsTapesById.values()) {
      const uk = typeof def.tapeId === 'number' && Number.isFinite(def.tapeId) ? `id:${Math.floor(def.tapeId)}` : (def.id || def.code)
      if (!unique.has(uk)) unique.set(uk, def)
    }
    this._allVhsTapes = Array.from(unique.values()).sort((a, b) => (a.tapeId ?? 99) - (b.tapeId ?? 99))
  }

  getVhsTape(tapeIdOrKey) {
    return this.vhsTapesById.get(String(tapeIdOrKey)) || null
  }

  getAllVhsTapes() {
    return this._allVhsTapes || []
  }

  loadLootTables() {
    this._loadJsonCategory('loot_tables', this.lootTablesById)
  }

  getLootTable(id) {
    return this.lootTablesById.get(id) || null
  }

  loadStarterKit() {
    let items = null
    let graceSeconds = 180
    for (const root of this._getDataRoots()) {
      const filePath = path.join(root, 'starter_kit.json')
      if (!fs.existsSync(filePath)) continue
      const raw = this._readJsonFile(filePath, 'starter_kit.json')
      if (!raw) continue
      if (Array.isArray(raw)) {
        items = raw
      } else if (typeof raw === 'object') {
        if (Array.isArray(raw.items)) items = raw.items
        if (Number.isFinite(Number(raw.hostileGraceSeconds))) {
          graceSeconds = Math.max(0, Number(raw.hostileGraceSeconds))
        }
      }
    }
    this.starterKit = Array.isArray(items)
      ? items
          .filter((e) => e && typeof (e.itemId || e.id) === 'string')
          .map((e) => {
            const out = {
              id: String(e.itemId || e.id),
              count: Math.max(1, Math.floor(Number(e.count) || 1)),
            }
            if (typeof e.slot === 'number' && Number.isInteger(e.slot) && e.slot >= 0) {
              out.slot = e.slot
            }
            if (e.extra && typeof e.extra === 'object') out.extra = e.extra
            return out
          })
      : [
          { slot: 0, id: 'rusty_knife', count: 1 },
          { slot: 1, id: 'mre', count: 3 },
        ]
    this.hostileGraceSeconds = graceSeconds
  }

  getStarterKit() {
    return Array.isArray(this.starterKit) ? this.starterKit : []
  }

  getHostileGraceSeconds() {
    return typeof this.hostileGraceSeconds === 'number' && Number.isFinite(this.hostileGraceSeconds)
      ? this.hostileGraceSeconds
      : 180
  }

  loadWallTexts() {
    let raw = null
    for (const root of this._getDataRoots()) {
      const filePath = path.join(root, 'wall_texts.json')
      if (!fs.existsSync(filePath)) continue
      const parsed = this._readJsonFile(filePath, 'wall_texts.json')
      if (parsed && typeof parsed === 'object') {
        if (!raw) raw = { shared: [], inks: [], fonts: [] }
        if (Array.isArray(parsed.shared)) raw.shared.push(...parsed.shared.map(String))
        if (Array.isArray(parsed.inks)) raw.inks = parsed.inks
        if (Array.isArray(parsed.fonts)) raw.fonts = parsed.fonts
      }
    }
    this.wallTexts = {
      shared: Array.isArray(raw?.shared) && raw.shared.length > 0 ? raw.shared : (this.isModded ? [] : ['NO EXIT']),
      inks: Array.isArray(raw?.inks) ? raw.inks : [],
      fonts: Array.isArray(raw?.fonts) ? raw.fonts : [],
    }
  }

  getWallTextConfig() {
    return this.wallTexts
  }

  getBlock(numericId) {
    return this.blocksByNum[numericId] || this.blocksByNum[0]
  }

  getBlockNum(stringId) {
    return this.blocksById.get(stringId)?.numericId ?? 0
  }

  isBreakingTool(item) {
    return Boolean(item && item.category === 'tool' && item.breakingTool !== false)
  }

  canBreakInCreative(item) {
    if (!item) return true
    if (item.components && typeof item.components === 'object') {
      if (item.components.can_break_in_creative === false || item.components.canBreakInCreative === false) {
        return false
      }
    }
    if (item.can_break_in_creative === false || item.canBreakInCreative === false) {
      return false
    }
    return true
  }

  toolMatchesBlock(def, heldItem) {
    if (!def?.tool) return this.isBreakingTool(heldItem)
    if (!this.isBreakingTool(heldItem)) return false
    return Array.isArray(def.tool)
      ? def.tool.includes(heldItem.toolType)
      : heldItem.toolType === def.tool
  }

  getRequiredToolTier(numericId) {
    const def = this.getBlock(numericId)
    if (!def || def.shape === 'none' || def.fluid || def.indestructible) return Infinity
    if (typeof def.minToolTier === 'number' && def.minToolTier > 0) return def.minToolTier
    if (typeof def.breakTime === 'number' && def.breakTime >= 999999) return Infinity
    return 0
  }

  canBreakBlock(numericId, heldItem = null) {
    const def = this.getBlock(numericId)
    if (!def || def.shape === 'none' || def.fluid || def.indestructible) return false
    const reqTier = this.getRequiredToolTier(numericId)
    if (reqTier === Infinity) return false
    if (this.isModded) {
      if (reqTier > 0) {
        if (def.tool && !this.toolMatchesBlock(def, heldItem)) return false
        if (!this.isBreakingTool(heldItem)) return false
        if ((Number(heldItem?.toolTier) || 0) < reqTier) return false
      }
      if (def.requiresTool && !this.toolMatchesBlock(def, heldItem)) return false
      return true
    }
    if (reqTier > 0) {
      if (!this.isBreakingTool(heldItem)) return false
      if ((Number(heldItem?.toolTier) || 0) < reqTier) return false
    }
    if (def.requiresTool && !this.isBreakingTool(heldItem)) return false
    return true
  }

  isBlockInteractable(def) {
    return Boolean(def && def.interact)
  }

  getBlockComponent(blockOrId, key) {
    const def = typeof blockOrId === 'object' ? blockOrId : this.getBlock(blockOrId)
    return def?.components ? def.components[key] : undefined
  }

  _getProtectedDimSet(dimension) {
    if (!this._protectedDimCache || this._protectedDimCacheRef !== this.blocksByNum) {
      this._protectedDimCache = new Map()
      this._protectedDimCacheRef = this.blocksByNum
      for (let num = 1; num < this.blocksByNum.length; num++) {
        const def = this.blocksByNum[num]
        const dims = def?.components?.protected_in_dimensions
        if (!Array.isArray(dims)) continue
        for (let i = 0; i < dims.length; i++) {
          const d = dims[i]
          if (!d) continue
          let set = this._protectedDimCache.get(d)
          if (!set) {
            set = new Set()
            this._protectedDimCache.set(d, set)
          }
          set.add(num)
        }
      }
    }
    return this._protectedDimCache.get(dimension) || null
  }

  isProtectedInDimension(blockOrId, dimension) {
    if (!dimension) return false
    if (typeof blockOrId === 'number') {
      const set = this._getProtectedDimSet(dimension)
      return set ? set.has(blockOrId) : false
    }
    const dims = this.getBlockComponent(blockOrId, 'protected_in_dimensions')
    return Array.isArray(dims) && dims.includes(dimension)
  }

  isTallTwoBlock(def) {
    return Boolean(def && (def.shape === 'door' || def.placement?.tallTwoBlock || def.components?.tall_appliance))
  }

  getBreakTime(numericId, heldItem = null) {
    const def = this.getBlock(numericId)
    if (!def || def.shape === 'none' || def.fluid) return 0

    if (!this.isModded) {
      if (!this.canBreakBlock(numericId, heldItem)) return Infinity
      const rawBase = typeof def.breakTime === 'number' ? def.breakTime : DEFAULT_BREAK_TIME
      const baseTime = rawBase >= 999999 ? DEFAULT_BREAK_TIME : rawBase
      if (this.isBreakingTool(heldItem)) {
        return baseTime / Math.max(1, heldItem.miningSpeed || 1)
      }
      return baseTime
    }

    if (def.tool) {
      if (this.toolMatchesBlock(def, heldItem)) {
        const base = typeof def.breakTime === 'number' ? def.breakTime : DEFAULT_BREAK_TIME
        if (this.isModded || def.scaleBreakTimeWithTool) {
          return base / Math.max(1, heldItem?.miningSpeed || 1)
        }
        return base
      }
      return typeof def.defaultBreakTime === 'number' ? def.defaultBreakTime : DEFAULT_BREAK_TIME
    }

    const baseTime = typeof def.breakTime === 'number' ? def.breakTime : DEFAULT_BREAK_TIME
    if (this.isBreakingTool(heldItem)) {
      return baseTime / Math.max(1, heldItem.miningSpeed || 1)
    }
    return baseTime
  }

  canHarvestDrop(numericId, heldItem = null) {
    const def = this.getBlock(numericId)
    if (!def || def.shape === 'none' || def.fluid) return false
    if (!this.isModded) {
      return this.canBreakBlock(numericId, heldItem)
    }
    if (typeof def.minToolTier === 'number' && def.minToolTier > 0) {
      if (def.tool && !this.toolMatchesBlock(def, heldItem)) return false
      if (!this.isBreakingTool(heldItem)) return false
      if ((Number(heldItem?.toolTier) || 0) < def.minToolTier) return false
    }
    if (def.requiresTool) {
      return this.toolMatchesBlock(def, heldItem)
    }
    return true
  }

  getCollisionBoxes(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return EMPTY_BOXES
    return this._colBoxes[(slot << 4) | (meta & 15)]
  }

  isCollisionUnit(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return false
    return this._colIsUnit[(slot << 4) | (meta & 15)] === 1
  }

  getSelectionBoxes(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return EMPTY_BOXES
    return this._selBoxes[(slot << 4) | (meta & 15)]
  }

  getSelectionUnion(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return null
    return this._selUnion[(slot << 4) | (meta & 15)]
  }

  isSelectionUnit(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return false
    return this._selIsUnit[(slot << 4) | (meta & 15)] === 1
  }

  getCollisionHeight(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return 0
    return this._colMaxY[(slot << 4) | (meta & 15)]
  }

  getRaycastHeight(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return 0
    return this._selMaxY[(slot << 4) | (meta & 15)]
  }

  getDoubleChestCollisionBoxes(numericId, facing, isSecondary) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return EMPTY_BOXES
    return this._doubleColBoxes[(slot << 3) | (isSecondary ? 4 : 0) | (facing & 3)] || this.getCollisionBoxes(slot, facing)
  }

  getDoubleChestSelectionBoxes(numericId, facing, isSecondary) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return EMPTY_BOXES
    return this._doubleSelBoxes[(slot << 3) | (isSecondary ? 4 : 0) | (facing & 3)] || this.getSelectionBoxes(slot, facing)
  }

  getDoubleChestSelectionUnion(numericId, facing, isSecondary) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return null
    return this._doubleSelUnion[(slot << 3) | (isSecondary ? 4 : 0) | (facing & 3)] || this.getSelectionUnion(slot, facing)
  }

  isReplaceableBlock(blockIdOrDef) {
    const def = typeof blockIdOrDef === 'number'
      ? this.getBlock(blockIdOrDef)
      : typeof blockIdOrDef === 'string'
        ? (this.blocksById.get(blockIdOrDef) || null)
        : blockIdOrDef
    if (!def) return false
    return def.numericId === 0 || def.id === 'air' || Boolean(def.fluid) || def.replaceable === true
  }

  containerRetainsContents(itemOrBlockOrId) {
    if (!itemOrBlockOrId) return true
    if (typeof itemOrBlockOrId === 'string') {
      const blk = this.blocksById.get(itemOrBlockOrId)
      if (blk) return this.containerRetainsContents(blk)
      const itm = this.getItem(itemOrBlockOrId)
      return itm ? this.containerRetainsContents(itm) : true
    }
    if (typeof itemOrBlockOrId === 'number') {
      return this.containerRetainsContents(this.getBlock(itemOrBlockOrId))
    }
    if (itemOrBlockOrId.dropContentsOnBreak === true || itemOrBlockOrId.retainContents === false) {
      return false
    }
    if (typeof itemOrBlockOrId.blockId === 'number' && itemOrBlockOrId.blockId > 0) {
      const blk = this.getBlock(itemOrBlockOrId.blockId)
      if (blk && (blk.dropContentsOnBreak === true || blk.retainContents === false)) {
        return false
      }
    }
    return true
  }

  getItem(stringId) {
    const direct = this.itemsById.get(stringId)
    if (direct) return direct
    if (this.isModded) return null
    const legacyAliases = {
      iron_helmet: 'scrap_helmet',
      iron_chest: 'scrap_chest',
      iron_legs: 'scrap_legs',
      iron_boots: 'scrap_boots',
      pickaxe: 'hammer',
      sword: 'rusty_knife',
    }
    const aliasId = legacyAliases[stringId]
    return aliasId ? (this.itemsById.get(aliasId) || null) : null
  }

  getItemForBlock(numericId) {
    return this.blockIdToItem.get(numericId) || null
  }

  getMaterialItems() {
    return this._materialItems
  }

  getVendingCatalog() {
    return this._vendingCatalog
  }

  isForbiddenNpcTrade(itemId) {
    return Boolean(this.getItem(itemId)?.excludeFromNpcTrades)
  }

  getAcousticReflectance(numericId) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return 0.72
    return this._acousticReflectance[slot]
  }

  isAcousticSemiTransparent(numericId) {
    const slot = numericId | 0
    if (slot < 0 || slot >= this._blockCapacity) return false
    return this._acousticSemiTransparent[slot] === 1
  }

  isBlockSolid(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot <= 0 || slot >= this._blockCapacity) return false
    if (this.solidFlags[slot] !== 1) return false
    if (this.dynamicSolidFlags[slot] === 1 && (meta & 4) !== 0) return false
    return true
  }

  isFluidBlockId(numericId) {
    const slot = numericId | 0
    if (slot <= 0 || slot >= this._blockCapacity) return false
    return this.fluidFlags[slot] === 1
  }

  isSlabBlock(numericId) {
    const slot = numericId | 0
    if (slot <= 0 || slot >= this._blockCapacity) return false
    return this.slabFlags[slot] === 1
  }

  isStairBlock(numericId) {
    const slot = numericId | 0
    if (slot <= 0 || slot >= this._blockCapacity) return false
    return this.stairFlags[slot] === 1
  }

  isBlockOpaque(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot <= 0 || slot >= this._blockCapacity) return false
    if (this.slabFlags[slot] === 1 && (meta & 3) >= 2) {
      return this.blocksByNum[slot]?.doubleSlabTransparent !== true
    }
    return this.opaqueFlags[slot] === 1
  }

  getSkyAttenuation(numericId, meta = 0) {
    const slot = numericId | 0
    if (slot <= 0 || slot >= this._blockCapacity) return 0
    if (this.slabFlags[slot] === 1 && (meta & 3) >= 2 && this.blocksByNum[slot]?.doubleSlabTransparent !== true) {
      return 15
    }
    return this.skyAttenFlags[slot]
  }

  getEntity(stringId) {
    return this.entitiesById.get(stringId) || null
  }

  getAllEntities() {
    return this._allEntities
  }

  loadRecipes() {
    this.recipes = []
    this._recipesByCategory.clear()
    this.smeltingRecipes = []
    this._smeltingByIngredient.clear()
    const recipeFiles = []
    for (const rDir of this._getRecipeRoots()) {
      const files = fs.readdirSync(rDir).filter((f) => f.endsWith('.json')).sort()
      for (const file of files) {
        recipeFiles.push({ dir: rDir, file })
      }
    }
    if (recipeFiles.length === 0) return
    const stripNs = (rawId) => (typeof rawId === 'string' ? rawId.replace(/^velum:/, '') : '')
    const normalizeChoice = (spec) => {
      if (Array.isArray(spec)) {
        const list = spec.map((s) => stripNs(typeof s === 'string' ? s : (s?.item || s?.id))).filter(Boolean)
        return list.length === 1 ? list[0] : (list.length > 1 ? list : '')
      }
      return stripNs(typeof spec === 'string' ? spec : (spec?.item || spec?.id))
    }
    const buildRequirements = (itemIdList) => {
      const counts = new Map()
      for (const spec of itemIdList) {
        const id = Array.isArray(spec) ? spec[0] : spec
        if (!id) continue
        counts.set(id, (counts.get(id) || 0) + 1)
      }
      const reqs = []
      for (const [itemId, count] of counts.entries()) {
        const item = this.getItem(itemId)
        if (!item) return null
        reqs.push({ itemId, item, count })
      }
      return reqs
    }

    for (const { dir: rDir, file } of recipeFiles) {
      const raw = this._readJsonFile(path.join(rDir, file), `recipe "${file}"`)
      if (!raw) continue
      try {
        const resRaw = raw?.result
        const resId = stripNs(typeof resRaw === 'string' ? resRaw : (resRaw?.item || resRaw?.id))
        const resCount = Math.max(1, Number(resRaw?.count) || 1)
        const resultItem = this.getItem(resId)
        if (!resultItem) continue

        const type = raw.type || 'velum:crafting_shaped'
        if (type === 'smelting' || type === 'velum:smelting') {
          const ingListRaw = Array.isArray(raw.ingredient) ? raw.ingredient : [raw.ingredient]
          const ingIds = ingListRaw
            .map((spec) => stripNs(typeof spec === 'string' ? spec : (spec?.item || spec?.id)))
            .filter((id) => id && this.getItem(id))
          if (ingIds.length === 0) continue
          const primaryIngId = ingIds[0]
          const primaryIngItem = this.getItem(primaryIngId)
          const smeltingRec = {
            id: path.basename(file, '.json'),
            type: 'smelting',
            ingredientId: primaryIngId,
            ingredientIds: ingIds,
            ingredientItem: primaryIngItem,
            cookingTime: Math.max(0.5, Number(raw.cookingTime ?? raw.cookTime ?? 10) || 10),
            experience: Math.max(0, Number(raw.experience ?? 0.1) || 0),
            result: { id: resId, item: resultItem, count: resCount },
          }
          this.smeltingRecipes.push(smeltingRec)
          for (const ingId of ingIds) {
            if (!this._smeltingByIngredient.has(ingId)) {
              this._smeltingByIngredient.set(ingId, smeltingRec)
            }
          }
          continue
        }

        const category = raw.category === 'upgrade' ? 'upgrade' : 'craft'
        const baseItem = raw.baseItem ? stripNs(raw.baseItem) : null

        if (type === 'velum:crafting_shapeless' || type === 'crafting_shapeless') {
          const ingredients = Array.isArray(raw.ingredients)
            ? raw.ingredients.map((ing) => stripNs(typeof ing === 'string' ? ing : (ing?.item || ing?.id))).filter(Boolean)
            : []
          if (ingredients.length === 0) continue
          const requirements = buildRequirements(ingredients)
          if (!requirements) continue
          this.recipes.push({
            id: path.basename(file, '.json'),
            type: 'shapeless',
            category,
            baseItem,
            ingredients,
            sortedIngredients: [...ingredients].sort(),
            requirements,
            result: { id: resId, item: resultItem, count: resCount },
          })
          continue
        }

        // Default: velum:crafting_shaped
        const rawPattern = Array.isArray(raw.pattern) ? raw.pattern.map(String) : []
        const keyMap = new Map()
        if (raw.key && typeof raw.key === 'object') {
          for (const [sym, spec] of Object.entries(raw.key)) {
            const ingChoice = normalizeChoice(spec)
            if (sym.length === 1 && ingChoice && (!Array.isArray(ingChoice) || ingChoice.length > 0)) {
              keyMap.set(sym, ingChoice)
            }
          }
        }
        if (rawPattern.length === 0) continue

        const patH = rawPattern.length
        const patW = Math.max(...rawPattern.map((r) => r.length))
        // Trim outer empty rows & columns of recipe pattern just like Minecraft
        let minR = patH, maxR = -1, minC = patW, maxC = -1
        for (let r = 0; r < patH; r++) {
          for (let c = 0; c < patW; c++) {
            const ch = rawPattern[r][c] || ' '
            if (ch !== ' ' && keyMap.has(ch)) {
              if (r < minR) minR = r
              if (r > maxR) maxR = r
              if (c < minC) minC = c
              if (c > maxC) maxC = c
            }
          }
        }
        if (maxR < minR || maxC < minC) continue
        const w = maxC - minC + 1
        const h = maxR - minR + 1
        const cells = []
        const flatIngredients = []
        for (let r = minR; r <= maxR; r++) {
          const row = []
          for (let c = minC; c <= maxC; c++) {
            const ch = rawPattern[r][c] || ' '
            const cellChoice = ch !== ' ' && keyMap.has(ch) ? keyMap.get(ch) : null
            row.push(cellChoice)
            if (cellChoice) flatIngredients.push(cellChoice)
          }
          cells.push(row)
        }
        const requirements = buildRequirements(flatIngredients)
        if (!requirements) continue

        this.recipes.push({
          id: path.basename(file, '.json'),
          type: 'shaped',
          category,
          baseItem,
          width: w,
          height: h,
          cells,
          pattern: rawPattern,
          key: Object.fromEntries(keyMap),
          requirements,
          result: { id: resId, item: resultItem, count: resCount },
        })
      } catch (err) {
        console.warn(`[Registry] Failed to parse recipe "${file}":`, err.message)
      }
    }
  }

  getAllRecipes() {
    return this.recipes
  }

  getAllSmeltingRecipes() {
    return this.smeltingRecipes
  }

  matchSmeltingRecipe(itemOrId) {
    const id = typeof itemOrId === 'string' ? itemOrId : itemOrId?.id
    if (!id) return null
    return this._smeltingByIngredient.get(id) || null
  }

  getRecipesByCategory(category = null) {
    if (!category) return this.recipes
    let list = this._recipesByCategory.get(category)
    if (!list) {
      list = this.recipes.filter((r) => (r.category || 'craft') === category)
      this._recipesByCategory.set(category, list)
    }
    return list
  }

  matchCraftingRecipe(grid3x3) {
    if (!Array.isArray(grid3x3) || grid3x3.length !== 9) return null

    // Find tight bounding box of non-empty items in the 3x3 grid
    let minR = 3, maxR = -1, minC = 3, maxC = -1
    const gridIds = new Array(9).fill(null)
    const presentIds = []
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const s = grid3x3[r * 3 + c]
        const id = s?.item?.id && s.count > 0 ? s.item.id : null
        gridIds[r * 3 + c] = id
        if (id) {
          presentIds.push(id)
          if (r < minR) minR = r
          if (r > maxR) maxR = r
          if (c < minC) minC = c
          if (c > maxC) maxC = c
        }
      }
    }
    if (presentIds.length === 0) return null

    const gw = maxC - minC + 1
    const gh = maxR - minR + 1

    let sortedHave = null
    for (const recipe of this.recipes) {
      if (recipe.type === 'shaped') {
        if (recipe.width !== gw || recipe.height !== gh) continue
        let matched = true
        for (let r = 0; r < gh && matched; r++) {
          for (let c = 0; c < gw; c++) {
            const have = gridIds[(minR + r) * 3 + (minC + c)]
            const want = recipe.cells[r][c]
            if (Array.isArray(want)) {
              if (!have || !want.includes(have)) {
                matched = false
                break
              }
            } else if (have !== want) {
              matched = false
              break
            }
          }
        }
        if (matched) return recipe
      } else if (recipe.type === 'shapeless') {
        if (presentIds.length !== recipe.ingredients.length) continue
        if (!sortedHave) sortedHave = [...presentIds].sort()
        const sortedWant = recipe.sortedIngredients || recipe.ingredients
        let matched = true
        for (let i = 0; i < sortedHave.length; i++) {
          if (sortedHave[i] !== sortedWant[i]) {
            matched = false
            break
          }
        }
        if (matched) return recipe
      }
    }
    return null
  }

  getStructure(stringId) {
    return this.structuresById.get(stringId) || null
  }

  getAllStructures() {
    return this._allStructures
  }

  loadParticles() {
    this.particlesById.clear()
    for (const root of this._getDataRoots()) {
      const particlesDir = path.join(root, 'particles')
      if (!fs.existsSync(particlesDir)) continue
      const files = fs.readdirSync(particlesDir).filter((f) => f.endsWith('.json')).sort()
      for (const file of files) {
        const raw = this._readJsonFile(path.join(particlesDir, file), `particle "${file}"`)
        const effect = raw?.particle_effect || raw
        if (!effect || typeof effect !== 'object') continue
        const fileId = path.basename(file, '.json')
        const desc = effect.description || {}
        const identifier = typeof desc.identifier === 'string' && desc.identifier ? desc.identifier : fileId
        const shortId = identifier.includes(':') ? identifier.split(':').pop() : identifier
        const renderParams = desc.basic_render_parameters || {}
        const normalized = {
          id: fileId,
          identifier,
          shortId,
          material: renderParams.material || 'particles_alpha',
          texture: renderParams.texture || fileId,
          components: effect.components || {},
          raw,
        }
        this.particlesById.set(fileId, normalized)
        this.particlesById.set(identifier, normalized)
        this.particlesById.set(shortId, normalized)
      }
    }
    this._allParticles = Array.from(new Set(this.particlesById.values()))
  }

  getParticle(id) {
    if (!id) return null
    if (this.particlesById.has(id)) return this.particlesById.get(id)
    const bare = String(id).includes(':') ? String(id).split(':').pop() : String(id)
    return this.particlesById.get(bare) || null
  }

  getAllParticles() {
    return this._allParticles
  }

  hasBlockAmbient(numericId) {
    const slot = numericId | 0
    if (slot <= 0 || slot >= this._blockCapacity) return false
    return this.ambientBlockFlags[slot] === 1
  }

  isDamageBlock(numericId) {
    const slot = numericId | 0
    if (slot <= 0 || slot >= this._blockCapacity) return false
    return Boolean(this.blocksByNum[slot]?.damage_block)
  }

  _loadJsonCategory(subDir, targetMap) {
    targetMap.clear()
    for (const root of this._getDataRoots()) {
      const dir = path.join(root, subDir)
      if (!fs.existsSync(dir)) continue
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
      for (const file of files) {
        const raw = this._readJsonFile(path.join(dir, file), `${subDir}/"${file}"`)
        const id = raw?.id || path.basename(file, '.json')
        if (!id || typeof raw !== 'object') continue
        targetMap.set(id, { ...raw, id })
      }
    }
  }

  loadBiomes() {
    this._loadJsonCategory('biomes', this.biomesById)
    this._allBiomes = Array.from(this.biomesById.values())
    this._biomesLowerMap.clear()
    for (const [k, v] of this.biomesById) {
      this._biomesLowerMap.set(k.toLowerCase(), v)
    }
    this._customMainBiomesSorted = this._allBiomes
      .filter((b) => b && !b.builtin && b.enabled !== false && (!b.dimension || this.isPrimaryDimension(b.dimension)))
      .sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0))
    for (const cb of this._customMainBiomesSorted) {
      let idHash = 0
      for (let k = 0; k < cb.id.length; k++) idHash = (idHash * 31 + cb.id.charCodeAt(k)) | 0
      cb._idHash = idHash
      cb._h1 = ((Math.abs(idHash) % 97) + 1) * 1.37
    }
    const defaultDreamOrder = [
      'default', 'red', 'pool', 'library', 'party', 'power',
      'forest', 'suburb', 'server_room', 'control_panel', 'power_room',
    ]
    const orderIdx = new Map(defaultDreamOrder.map((id, idx) => [id, idx]))
    this._dreamAmalgamBiomes = this._allBiomes
      .filter((b) => b && b.enabled !== false && b.includeInDreamAmalgam)
      .sort((a, b) => (orderIdx.get(a.id) ?? 999) - (orderIdx.get(b.id) ?? 999))
      .map((b) => b.id)
    if (this._dreamAmalgamBiomes.length === 0 && !this.isModded) {
      this._dreamAmalgamBiomes = defaultDreamOrder
    }
  }

  getBiomeDef(id) {
    if (!id) return null
    const clean = String(id).trim().replace(/\.json$/i, '')
    return this.biomesById.get(clean) || this._biomesLowerMap.get(clean.toLowerCase()) || null
  }

  getAllBiomes() {
    return this._allBiomes
  }

  getCustomMainBiomesSorted() {
    return this._customMainBiomesSorted
  }

  getDreamAmalgamBiomes() {
    return this._dreamAmalgamBiomes
  }

  isOutdoorBiome(id) {
    if (id === '__mod_flat__') return true
    return Boolean(this.getBiomeDef(id)?.outdoor)
  }

  isRainEligibleBiome(id) {
    if (id === '__mod_flat__') return false
    const def = this.getBiomeDef(id)
    if (!def || def.rainEligible === false || def.weatherMode === 'none') return false
    return Boolean(def.rainEligible || def.outdoor)
  }

  loadDimensions() {
    this._loadJsonCategory('dimensions', this.dimensionsById)
    this._allDimensions = Array.from(this.dimensionsById.values())
    this._dimensionVariantsByParent.clear()
    let modDefault = null
    let anyDefault = null
    for (let i = 0; i < this._allDimensions.length; i++) {
      const d = this._allDimensions[i]
      if (!d || !d.id) continue
      if (d.isDefault === true || d.default === true) {
        anyDefault = d.id
        if (!d.builtin) modDefault = d.id
      }
      const parentId = typeof d.parentDimension === 'string' && d.parentDimension.length > 0
        ? d.parentDimension
        : (d.id === 'dream' ? 'dream' : null)
      if (parentId) {
        let list = this._dimensionVariantsByParent.get(parentId)
        if (!list) {
          list = []
          this._dimensionVariantsByParent.set(parentId, list)
        }
        list.push(d)
      }
    }
    for (const list of this._dimensionVariantsByParent.values()) {
      list.sort((a, b) => {
        const aDef = a.isDefaultVariant ? 1 : 0
        const bDef = b.isDefaultVariant ? 1 : 0
        if (aDef !== bDef) return aDef - bDef
        return (Number(b.variantPriority) || 0) - (Number(a.variantPriority) || 0)
      })
    }
    this._primaryDimensionId = modDefault || anyDefault || 'main'
  }

  getPrimaryDimensionId() {
    return this._primaryDimensionId || 'main'
  }

  isPrimaryDimension(id) {
    if (!id) return false
    const primary = this.getPrimaryDimensionId()
    if (id === primary || id === 'main') return true
    const def = this.getDimensionDef(id)
    return Boolean(def?.isDefault === true || def?.default === true)
  }

  getDimensionDef(id) {
    return this.dimensionsById.get(id) || null
  }

  getAllDimensions() {
    return this._allDimensions
  }

  getDimensionBaseId(id) {
    if (!id) return null
    const def = this.getDimensionDef(id)
    if (typeof def?.baseDimension === 'string' && def.baseDimension.length > 0) return def.baseDimension
    if (typeof def?.parentDimension === 'string' && def.parentDimension.length > 0) return def.parentDimension
    return id
  }

  isDreamRealm(id) {
    if (!id) return false
    if (id === 'dream' || id === 'limbo') return true
    const def = this.getDimensionDef(id)
    return def?.baseDimension === 'dream' || def?.parentDimension === 'dream'
  }

  isDreamVariant(id) {
    if (!id || id === 'limbo') return false
    if (id === 'dream') return true
    const def = this.getDimensionDef(id)
    return def?.parentDimension === 'dream'
  }

  getDimensionVariants(baseDimensionId = 'dream') {
    return this._dimensionVariantsByParent.get(baseDimensionId) || []
  }

  _matchesDoorNumber(dimDef, doorNumber) {
    if (!dimDef || !Number.isFinite(doorNumber)) return false
    const num = Math.floor(doorNumber)
    if (Array.isArray(dimDef.preferredNumbers)) {
      for (let i = 0; i < dimDef.preferredNumbers.length; i++) {
        if (Math.floor(dimDef.preferredNumbers[i]) === num) return true
      }
    }
    if (Array.isArray(dimDef.doorRanges)) {
      for (let i = 0; i < dimDef.doorRanges.length; i++) {
        const r = dimDef.doorRanges[i]
        if (!r || typeof r !== 'object') continue
        const min = Number.isFinite(r.min) ? Math.floor(r.min) : -Infinity
        const max = Number.isFinite(r.max) ? Math.floor(r.max) : Infinity
        if (num >= min && num <= max) return true
      }
    }
    if (Number.isFinite(dimDef.minDoor) || Number.isFinite(dimDef.maxDoor)) {
      const min = Number.isFinite(dimDef.minDoor) ? Math.floor(dimDef.minDoor) : -Infinity
      const max = Number.isFinite(dimDef.maxDoor) ? Math.floor(dimDef.maxDoor) : Infinity
      if (num >= min && num <= max) return true
    }
    return false
  }

  resolveDimensionVariant(baseDimensionId = 'dream', doorNumber = null) {
    const variants = this.getDimensionVariants(baseDimensionId)
    if (variants.length === 0) return baseDimensionId
    if (Number.isFinite(doorNumber)) {
      // Pass 1: Non-default overrides always take precedence over the default variant
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i]
        if (v.isDefaultVariant) continue
        if (this._matchesDoorNumber(v, doorNumber)) return v.id
      }
      // Pass 2: Explicit range on default variant
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i]
        if (this._matchesDoorNumber(v, doorNumber)) return v.id
      }
    }
    // Pass 3: Fallback to default variant (or baseDimensionId)
    for (let i = 0; i < variants.length; i++) {
      if (variants[i].isDefaultVariant) return variants[i].id
    }
    return this.getDimensionDef(baseDimensionId)?.id || variants[0]?.id || baseDimensionId
  }

  computeDoorBadgeNumber(worldSeed, x, z, minNumber = 1, maxNumber = 999) {
    const seedInt = Number(worldSeed) | 0
    const minVal = Number.isFinite(minNumber) ? Math.floor(minNumber) : 1
    const maxVal = Number.isFinite(maxNumber) ? Math.max(minVal, Math.floor(maxNumber)) : 999
    let h = (seedInt ^ Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263)) >>> 0
    h ^= h >>> 13
    h = Math.imul(h, 1274126177) >>> 0
    h = (h ^ (h >>> 16)) >>> 0
    const span = maxVal - minVal + 1
    return minVal + (h % span)
  }

  isEphemeralDimension(id) {
    const def = this.getDimensionDef(id)
    return Boolean(def?.ephemeral)
  }

  allowsChunkPersistence(id) {
    const def = this.getDimensionDef(id)
    return def ? (def.persistChunks !== false && !def.ephemeral) : (!this.isDreamRealm(id) && id !== 'run' && id !== 'hell')
  }

  allowsWaypoints(id) {
    const def = this.getDimensionDef(id)
    return def ? (def.persistentWaypoints !== false && !def.ephemeral) : (!this.isDreamRealm(id) && id !== 'run' && id !== 'hell')
  }

  allowsProceduralWallText(id) {
    const def = this.getDimensionDef(id)
    return def ? def.allowProceduralWallText !== false : (!this.isDreamRealm(id) && id !== 'run' && id !== 'hell')
  }

  isFranticLightsDimension(id) {
    return Boolean(this.getDimensionDef(id)?.franticLights)
  }

  allowsLightsOut(id) {
    const def = this.getDimensionDef(id)
    return def ? Boolean(def.lightsOutEnabled) : this.isPrimaryDimension(id)
  }

  allowsRain(id) {
    const def = this.getDimensionDef(id)
    return def ? Boolean(def.rainEnabled) : this.isPrimaryDimension(id)
  }

  getCloudConfig(dimId, biomeId = null) {
    const dimDef = this.getDimensionDef(dimId)
    const biomeDef = biomeId ? (this.biomesById?.get?.(biomeId) || null) : null
    const baseCfg = dimDef?.clouds
    const biomeCfg = biomeDef?.clouds
    const raw = (biomeCfg !== undefined && biomeCfg !== null) ? biomeCfg : baseCfg
    if (raw === false || raw === null || raw === undefined) {
      return { enabled: false, height: 108, thickness: 4, speed: 1.2 }
    }
    if (raw === true) {
      return { enabled: true, height: 108, thickness: 4, speed: 1.2 }
    }
    if (typeof raw !== 'object') {
      return { enabled: false, height: 108, thickness: 4, speed: 1.2 }
    }
    const baseObj = (baseCfg && typeof baseCfg === 'object') ? baseCfg : {}
    const enabled = raw.enabled !== undefined ? Boolean(raw.enabled) : Boolean(baseObj.enabled)
    const height = Number.isFinite(Number(raw.height))
      ? Number(raw.height)
      : (Number.isFinite(Number(baseObj.height)) ? Number(baseObj.height) : 108)
    const thickness = Number.isFinite(Number(raw.thickness))
      ? Math.max(0.5, Number(raw.thickness))
      : (Number.isFinite(Number(baseObj.thickness)) ? Math.max(0.5, Number(baseObj.thickness)) : 4)
    const speed = Number.isFinite(Number(raw.speed))
      ? Number(raw.speed)
      : (Number.isFinite(Number(baseObj.speed)) ? Number(baseObj.speed) : 1.2)
    return { enabled, height, thickness, speed }
  }

  loadUIScreens() {
    this._loadJsonCategory('ui', this.uiScreensById)
    this._allUIScreens = Array.from(this.uiScreensById.values())
    this._uiScreensLowerMap.clear()
    for (const [k, v] of this.uiScreensById) {
      this._uiScreensLowerMap.set(k.toLowerCase(), v)
    }
  }

  getUIScreen(id) {
    if (!id) return null
    const clean = String(id).trim().replace(/\.json$/i, '')
    if (!clean) return null
    return this.uiScreensById.get(clean) || this._uiScreensLowerMap.get(clean.toLowerCase()) || null
  }

  getAllUIScreens() {
    return this._allUIScreens
  }

  loadEvents() {
    this._loadJsonCategory('events', this.eventsById)
    this._allEvents = Array.from(this.eventsById.values())
    this._eventsLowerMap.clear()
    for (const [k, v] of this.eventsById) {
      this._eventsLowerMap.set(k.toLowerCase(), v)
    }
  }

  getEventDef(id) {
    if (!id) return null
    const clean = String(id).trim().replace(/\.json$/i, '')
    if (!clean) return null
    return this.eventsById.get(clean) || this._eventsLowerMap.get(clean.toLowerCase()) || null
  }

  getAllEvents() {
    return this._allEvents
  }

  loadNpcTrades() {
    let offersPerNpc = 5
    const rawOffers = []
    for (const root of this._getDataRoots()) {
      const filePath = path.join(root, 'npc_trades.json')
      if (!fs.existsSync(filePath)) continue
      const raw = this._readJsonFile(filePath, 'npc_trades.json')
      if (!raw || typeof raw !== 'object') continue
      if (Number.isFinite(Number(raw.offersPerNpc))) {
        offersPerNpc = Math.max(1, Math.min(8, Math.floor(Number(raw.offersPerNpc))))
      }
      if (Array.isArray(raw.offers)) rawOffers.push(...raw.offers)
    }
    const offers = []
    for (let i = 0; i < rawOffers.length; i++) {
      const entry = rawOffers[i]
      if (!entry || typeof entry !== 'object') continue
      const itemId = String(entry.itemId || '').trim()
      if (!itemId) continue
      const item = this.getItem(itemId)
      if (!item || item.excludeFromNpcTrades) continue
      const minPrice = Math.max(1, Math.floor(Number(entry.minPrice) || 1))
      const maxPrice = Math.max(minPrice, Math.floor(Number(entry.maxPrice) || minPrice))
      const count = Math.max(1, Math.min(item.maxStack ?? 64, Math.floor(Number(entry.count) || 1)))
      const likeGain = Math.max(1, Math.min(100, Math.floor(Number(entry.likeGain) || 15)))
      const weight = Math.max(0.1, Number(entry.weight) || 1)
      offers.push({
        id: String(entry.id || itemId),
        itemId: item.id,
        count,
        minPrice,
        maxPrice,
        likeGain,
        weight,
      })
    }
    this.npcTrades = { offersPerNpc, offers }
  }

  getNpcTradesConfig() {
    return this.npcTrades
  }

  _normalizeItemTransformEntry(raw, fallbackHoldPose = 'hold_item', fallbackHoldWeight = 0.75) {
    if (!raw || typeof raw !== 'object') return null
    const toVec3 = (arr, def) => (
      Array.isArray(arr) && arr.length === 3
        ? Object.freeze([Number(arr[0]) || 0, Number(arr[1]) || 0, Number(arr[2]) || 0])
        : def
    )
    const entry = {
      offset: Array.isArray(raw.offset) && raw.offset.length === 3 ? toVec3(raw.offset, null) : null,
      rotation: Array.isArray(raw.rotation) && raw.rotation.length === 3 ? toVec3(raw.rotation, null) : null,
      scale: Array.isArray(raw.scale) && raw.scale.length === 3 ? toVec3(raw.scale, null) : null,
      postOffset: Array.isArray(raw.postOffset) && raw.postOffset.length === 3 ? toVec3(raw.postOffset, null) : null,
      holdPose: typeof raw.holdPose === 'string' && raw.holdPose ? raw.holdPose : fallbackHoldPose,
      holdWeight: Number.isFinite(Number(raw.holdWeight)) ? Number(raw.holdWeight) : fallbackHoldWeight,
    }
    return Object.freeze(entry)
  }

  loadItemTransforms() {
    let raw = null
    for (const root of this._getDataRoots()) {
      const filePath = path.join(root, 'item_transforms.json')
      if (!fs.existsSync(filePath)) continue
      const parsed = this._readJsonFile(filePath, 'item_transforms.json')
      if (!parsed || typeof parsed !== 'object') continue
      if (!raw) {
        raw = {
          rotationOrder: parsed.rotationOrder,
          firstPerson: {
            types: { ...(parsed.firstPerson?.types || {}) },
            items: { ...(parsed.firstPerson?.items || {}) },
          },
          thirdPerson: {
            types: { ...(parsed.thirdPerson?.types || {}) },
            items: { ...(parsed.thirdPerson?.items || {}) },
          },
        }
      } else {
        if (parsed.rotationOrder) raw.rotationOrder = parsed.rotationOrder
        Object.assign(raw.firstPerson.types, parsed.firstPerson?.types || {})
        Object.assign(raw.firstPerson.items, parsed.firstPerson?.items || {})
        Object.assign(raw.thirdPerson.types, parsed.thirdPerson?.types || {})
        Object.assign(raw.thirdPerson.items, parsed.thirdPerson?.items || {})
      }
    }

    const normalizeSection = (sec, isThirdPerson) => {
      const types = Object.create(null)
      const items = Object.create(null)
      const rawTypes = sec?.types && typeof sec.types === 'object' ? sec.types : {}
      const rawItems = sec?.items && typeof sec.items === 'object' ? sec.items : {}
      for (const [k, v] of Object.entries(rawTypes)) {
        const norm = this._normalizeItemTransformEntry(
          v,
          k === 'gun' ? 'hold_pistol' : (k === 'sword' || k === 'hammer') ? 'hold_sword' : 'hold_item',
          k === 'gun' ? 1.0 : (k === 'sword' || k === 'hammer') ? 0.9 : 0.75
        )
        if (norm) types[k] = norm
      }
      if (!types.default) {
        types.default = this._normalizeItemTransformEntry(
          isThirdPerson
            ? { offset: [0.375, 0.87, -0.15], rotation: [18, 174, 0], scale: [1, 1, 1], holdPose: 'hold_item', holdWeight: 0.75 }
            : { offset: [0.0, 0.18, -0.06], rotation: [0, -40, 0], scale: [1, 1, 1] }
        )
      }
      if (!types.block) {
        types.block = this._normalizeItemTransformEntry(
          isThirdPerson
            ? { offset: [0.375, 0.88, -0.16], rotation: [28, 200, 0], scale: [0.75, 0.75, 0.75], holdPose: 'hold_item', holdWeight: 0.75 }
            : { offset: [0.0, 0.17, -0.06], rotation: [0, -5, 0], scale: [0.85, 0.85, 0.85] }
        )
      }
      if (!types.model3d) {
        types.model3d = this._normalizeItemTransformEntry(
          isThirdPerson
            ? { offset: [0.375, 0.88, -0.15], rotation: [-8, 0, 0], scale: [0.95, 0.95, 0.95], holdPose: 'hold_item', holdWeight: 0.75 }
            : { offset: [-0.06, 0.08, -0.18], rotation: [-6, -1, 0], scale: [1, 1, 1] }
        )
      }
      for (const [k, v] of Object.entries(rawItems)) {
        const itemDef = this.getItem(k)
        const defPose = itemDef?.toolType === 'gun' ? 'hold_pistol' : (itemDef?.toolType === 'sword' || k === 'hammer') ? 'hold_sword' : 'hold_item'
        const defWeight = defPose === 'hold_pistol' ? 1.0 : defPose === 'hold_sword' ? 0.9 : 0.75
        const norm = this._normalizeItemTransformEntry(v, defPose, defWeight)
        if (norm) items[k] = norm
      }
      return { types, items }
    }

    this.itemTransforms = {
      rotationOrder: raw?.rotationOrder === 'XYZ' ? 'XYZ' : 'YXZ',
      firstPerson: normalizeSection(raw?.firstPerson, false),
      thirdPerson: normalizeSection(raw?.thirdPerson, true),
    }
  }

  getItemTransformsConfig() {
    return this.itemTransforms
  }

  resolveItemTransformTypeKey(item, meshFlags = null, perspective = 'thirdPerson') {
    const sec = perspective === 'firstPerson' ? this.itemTransforms?.firstPerson : this.itemTransforms?.thirdPerson
    const types = sec?.types || {}
    if (item?.transformType && types[item.transformType]) {
      return item.transformType
    }
    const isModel3D = meshFlags ? Boolean(meshFlags.isModel3D) : Boolean(item?.model)
    const isBlock = meshFlags ? Boolean(meshFlags.isBlock) : Boolean(item?.category === 'block')
    const hasEntityTex = meshFlags ? Boolean(meshFlags.entityTexture) : Boolean(item?.entityTexture)
    const isTool = meshFlags ? Boolean(meshFlags.isTool) : Boolean(item?.category === 'tool')

    if (perspective === 'firstPerson') {
      if (hasEntityTex && types.entity_block) return 'entity_block'
      if (isModel3D && types.model3d) return 'model3d'
      if (isBlock && types.block) return 'block'
      if (isTool) {
        if (item?.id === 'hammer' && types.hammer) return 'hammer'
        if (item?.toolType === 'sword' && types.sword) return 'sword'
        if (item?.toolType === 'gun' && types.gun) return 'gun'
        if (types.tool) return 'tool'
      }
      return 'default'
    }

    if (isModel3D && isBlock && types.model3d_block) return 'model3d_block'
    if (isModel3D && types.model3d) return 'model3d'
    if (isBlock && types.block) return 'block'
    if (isTool) {
      if (item?.id === 'hammer' && types.hammer) return 'hammer'
      if (item?.toolType === 'sword' && types.sword) return 'sword'
      if (item?.toolType === 'gun' && types.gun) return 'gun'
      if (types.tool) return 'tool'
    }
    return 'default'
  }

  resolveHeldItemTransform(item, meshFlags = null, perspective = 'thirdPerson') {
    const isFp = perspective === 'firstPerson'
    const sec = isFp ? this.itemTransforms?.firstPerson : this.itemTransforms?.thirdPerson
    const types = sec?.types || {}
    const items = sec?.items || {}
    if (item?.id && items[item.id]) {
      return items[item.id]
    }
    const inlineOverride = isFp ? item?.viewmodelTransform : item?.thirdPersonTransform
    if (inlineOverride && typeof inlineOverride === 'object') {
      return this._normalizeItemTransformEntry(inlineOverride) || types.default || null
    }
    const typeKey = this.resolveItemTransformTypeKey(item, meshFlags, perspective)
    return types[typeKey] || types.default || null
  }

  getThirdPersonHoldSpec(item) {
    if (!item) return { holdPose: 'hold_item', holdWeight: 0.75 }
    const tp = this.resolveHeldItemTransform(item, null, 'thirdPerson')
    const defaultPose = item.toolType === 'gun'
      ? 'hold_pistol'
      : (item.toolType === 'sword' || item.id === 'hammer')
        ? 'hold_sword'
        : 'hold_item'
    const defaultWeight = defaultPose === 'hold_pistol' ? 1.0 : defaultPose === 'hold_sword' ? 0.9 : 0.75
    return {
      holdPose: tp?.holdPose || defaultPose,
      holdWeight: Number.isFinite(tp?.holdWeight) ? tp.holdWeight : defaultWeight,
    }
  }

  allowsLightPassthrough(defOrNumId, meta = 0) {
    let def
    if (typeof defOrNumId === 'number') {
      const numSlot = defOrNumId | 0
      if (numSlot <= 0 || numSlot >= this._blockCapacity) return numSlot === 0
      def = this.blocksByNum[numSlot]
    } else if (typeof defOrNumId === 'string') {
      if (defOrNumId === 'air') return true
      def = this.blocksById.get(defOrNumId)
    } else {
      def = defOrNumId
    }
    if (!def) return false
    if (def.numericId === 0 || def.id === 'air') return true
    if (def.shape === 'slab') {
      if ((meta & 3) >= 2 && def.doubleSlabTransparent !== true) return false
      const comp = def.components
      const flag = comp && typeof comp === 'object'
        ? (comp.light_passthrough !== undefined ? comp.light_passthrough : comp.lightPassthrough)
        : undefined
      if (flag === false) return false
      if (typeof flag === 'object' && flag !== null) return flag.enabled !== false
      return true
    }
    if (def.shape === 'stairs') {
      const comp = def.components
      const flag = comp && typeof comp === 'object'
        ? (comp.light_passthrough !== undefined ? comp.light_passthrough : comp.lightPassthrough)
        : undefined
      if (flag === false) return false
      if (typeof flag === 'object' && flag !== null) return flag.enabled !== false
      return true
    }
    const comp = def.components
    if (!comp || typeof comp !== 'object') return false
    const flag = comp.light_passthrough !== undefined ? comp.light_passthrough : comp.lightPassthrough
    if (flag === undefined || flag === null || flag === false) return false
    if (typeof flag === 'object') return flag.enabled !== false
    return Boolean(flag)
  }

  isClimbableBlock(defOrNumId) {
    const def = typeof defOrNumId === 'number' ? this.getBlock(defOrNumId) : defOrNumId
    if (!def) return false
    if (def.climbable || def.ladder) return true
    const comp = def.components
    if (comp && typeof comp === 'object') {
      if (comp.ladder && comp.ladder !== false && comp.ladder?.enabled !== false) return true
      if (comp.climbable && comp.climbable !== false && comp.climbable?.enabled !== false) return true
    }
    return false
  }

  _resolveBlockDef(defOrId) {
    if (!defOrId) return null
    if (typeof defOrId === 'number') return this.getBlock(defOrId)
    if (typeof defOrId === 'string') return this.blocksById.get(defOrId) || null
    return defOrId
  }

  getBlockComponent(defOrId, name) {
    const def = this._resolveBlockDef(defOrId)
    const comp = def?.components
    if (!comp || typeof comp !== 'object' || !name) return undefined
    return comp[name]
  }

  hasBlockComponent(defOrId, name) {
    const val = this.getBlockComponent(defOrId, name)
    if (val === undefined || val === null || val === false) return false
    if (typeof val === 'object') return val.enabled !== false
    return Boolean(val)
  }

  usesCustomBlockModel(defOrId) {
    const def = this._resolveBlockDef(defOrId)
    if (!def) return false
    return def.shape === 'model' || this.hasBlockComponent(def, 'uses_model')
  }

  isConsoleScreenBlock(defOrId) {
    const def = this._resolveBlockDef(defOrId)
    if (!def) return false
    return this.hasBlockComponent(def, 'console_screen')
  }

  usesActiveOnTexture(defOrId) {
    const def = this._resolveBlockDef(defOrId)
    if (!def) return false
    return this.hasBlockComponent(def, 'active_on_texture')
  }

  isTallApplianceBlock(defOrId) {
    const def = this._resolveBlockDef(defOrId)
    if (!def) return false
    return this.hasBlockComponent(def, 'tall_appliance')
  }

  hasProceduralBlockShape(defOrId) {
    const def = this._resolveBlockDef(defOrId)
    if (!def) return false
    return Boolean(def.fenceConnect || def.benchConnect) || this.hasBlockComponent(def, 'procedural_shape')
  }

  usesBoxIconShape(defOrId) {
    const def = this._resolveBlockDef(defOrId)
    if (!def) return false
    return this.hasBlockComponent(def, 'box_icon')
  }

  _resolveEntityDef(defOrId) {
    if (!defOrId) return null
    if (typeof defOrId === 'string') return this.getEntity(defOrId)
    return defOrId
  }

  getEntityComponent(defOrId, name) {
    const def = this._resolveEntityDef(defOrId)
    const comp = def?.components
    if (!comp || typeof comp !== 'object' || !name) return undefined
    return comp[name]
  }

  hasEntityComponent(defOrId, name) {
    const val = this.getEntityComponent(defOrId, name)
    if (val === undefined || val === null || val === false) return false
    if (typeof val === 'object') return val.enabled !== false
    return Boolean(val)
  }

  isPersistentEntity(defOrId) {
    const def = this._resolveEntityDef(defOrId)
    if (!def) return false
    return Boolean(def.persistent) || this.hasEntityComponent(def, 'persistent')
  }

  isDamageImmuneEntity(defOrId) {
    const def = this._resolveEntityDef(defOrId)
    if (!def) return false
    return Boolean(def.damageImmune) || this.hasEntityComponent(def, 'damage_immune')
  }

  getEntityBreedingConfig(defOrId) {
    const cfg = this.getEntityComponent(defOrId, 'breeding')
    if (!cfg || typeof cfg !== 'object' || cfg.enabled === false) return null
    return cfg
  }

  canEntityBreedInDimension(defOrId, dimId, mobState = null) {
    const cfg = this.getEntityBreedingConfig(defOrId)
    if (!cfg) return false
    if (Array.isArray(cfg.blockedDimensions) && dimId && cfg.blockedDimensions.includes(dimId)) {
      return false
    }
    if (mobState && (mobState.prologueRole || mobState.isBaby || mobState.permaHostile || mobState.retaliateTimer > 0)) {
      return false
    }
    return true
  }
}

export const Registry = new GameRegistry()
