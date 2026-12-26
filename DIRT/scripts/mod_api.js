import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Registry } from './registry.js'
import {
  createItemStack,
  getStackExtra,
  canStacksMerge,
  transferStackToSlots,
  tryRechargeWithHeld,
  isChestItem,
  hasChestContents,
  containerRetainsContents,
  isNestableContainerBlocked,
} from './inventory.js'
import { resolveContainerCluster } from './world.js'
import { t, resolveText } from './lang.js'

function createDefaultPlayerConfig() {
  return {
    hotbarSlots: 9,
    backpackSlots: 12,
    controllerSlotEnabled: true,
    armorSlots: 4,
    maxHealth: null,
    disableStamina: false,
    disableBloodOverlay: false,
    disableHeartbeat: false,
    starterKit: undefined, // undefined = use vanilla starter kit; array/null = override
    craftGridSize: 0,
  }
}

function deepClonePlain(val) {
  if (val === null || val === undefined) return val
  if (Array.isArray(val)) return val.map(deepClonePlain)
  if (typeof val === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(val)) {
      out[k] = deepClonePlain(v)
    }
    return out
  }
  return val
}

class ModAPIManager {
  constructor() {
    this._loadedMods = []
    this._loadSeq = 0
    this._playerConfig = createDefaultPlayerConfig()
    this._uiOverrides = {
      hud: null,
      crosshair: null,
      screens: new Map(),
    }
    this._eventListeners = new Map()
    this._hooks = new Map()
    this._commands = new Map()
    this._shared = new Map()
    this._host = {}
  }

  bindHost(host = {}) {
    Object.assign(this._host, host)
  }

  getPlayerConfig() {
    return this._playerConfig
  }

  setPlayerConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return this._playerConfig
    const cfg = this._playerConfig
    if (Number.isFinite(Number(patch.hotbarSlots))) {
      cfg.hotbarSlots = Math.max(1, Math.min(12, Math.floor(Number(patch.hotbarSlots))))
    }
    if (Number.isFinite(Number(patch.backpackSlots))) {
      cfg.backpackSlots = Math.max(0, Math.min(54, Math.floor(Number(patch.backpackSlots))))
    }
    if (typeof patch.controllerSlotEnabled === 'boolean') {
      cfg.controllerSlotEnabled = patch.controllerSlotEnabled
    }
    if (Number.isFinite(Number(patch.armorSlots))) {
      cfg.armorSlots = Math.max(0, Math.min(8, Math.floor(Number(patch.armorSlots))))
    }
    if (patch.maxHealth === null) {
      cfg.maxHealth = null
    } else if (Number.isFinite(Number(patch.maxHealth))) {
      cfg.maxHealth = Math.max(1, Math.min(200, Math.floor(Number(patch.maxHealth))))
    }
    if (typeof patch.disableStamina === 'boolean') {
      cfg.disableStamina = patch.disableStamina
    }
    if (typeof patch.disableBloodOverlay === 'boolean') {
      cfg.disableBloodOverlay = patch.disableBloodOverlay
    }
    if (typeof patch.disableHeartbeat === 'boolean') {
      cfg.disableHeartbeat = patch.disableHeartbeat
    }
    if ('starterKit' in patch) {
      cfg.starterKit = patch.starterKit === null
        ? []
        : Array.isArray(patch.starterKit)
          ? deepClonePlain(patch.starterKit)
          : undefined
    }
    if (Number.isFinite(Number(patch.craftGridSize))) {
      cfg.craftGridSize = Math.max(0, Math.min(3, Math.floor(Number(patch.craftGridSize))))
    }
    return cfg
  }

  getModData(target, namespace, defaults = null) {
    if (!target || typeof target !== 'object') return defaults ? deepClonePlain(defaults) : {}
    if (!target.modData || typeof target.modData !== 'object') {
      target.modData = {}
    }
    const ns = String(namespace || 'default')
    if (!target.modData[ns] || typeof target.modData[ns] !== 'object') {
      target.modData[ns] = defaults && typeof defaults === 'object' ? deepClonePlain(defaults) : {}
    } else if (defaults && typeof defaults === 'object') {
      const store = target.modData[ns]
      for (const [k, v] of Object.entries(defaults)) {
        if (store[k] === undefined) {
          store[k] = deepClonePlain(v)
        }
      }
    }
    return target.modData[ns]
  }

  setModData(target, namespace, value) {
    if (!target || typeof target !== 'object') return value
    if (!target.modData || typeof target.modData !== 'object') {
      target.modData = {}
    }
    target.modData[String(namespace || 'default')] = value
    return value
  }

  getHudOverride() {
    return this._uiOverrides.hud
  }

  getCrosshairOverride() {
    return this._uiOverrides.crosshair
  }

  getScreenOverride(screenId) {
    return this._uiOverrides.screens.get(screenId) || null
  }

  getCustomCommands() {
    return this._commands
  }

  getCustomCommand(name) {
    if (!name) return null
    return this._commands.get(String(name).toLowerCase()) || null
  }

  getLoadedMods() {
    return this._loadedMods.map((entry) => entry.mod)
  }

  on(eventName, fn, { modId = 'mod', priority = 0, once = false } = {}) {
    if (!eventName || typeof fn !== 'function') return () => {}
    const key = String(eventName)
    let list = this._eventListeners.get(key)
    if (!list) {
      list = []
      this._eventListeners.set(key, list)
    }
    const rec = { fn, modId, priority: Number(priority) || 0, once: Boolean(once) }
    list.push(rec)
    list.sort((a, b) => b.priority - a.priority)
    return () => this.off(key, fn)
  }

  off(eventName, fn) {
    const list = this._eventListeners.get(String(eventName))
    if (!list) return
    const idx = list.findIndex((r) => r.fn === fn)
    if (idx !== -1) list.splice(idx, 1)
  }

  emit(eventName, payload = {}) {
    const list = this._eventListeners.get(String(eventName))
    if (!list || list.length === 0) return false
    let handled = false
    const snapshot = list.length === 1 ? [list[0]] : list.slice()
    for (let i = 0; i < snapshot.length; i++) {
      const rec = snapshot[i]
      if (rec.once) {
        const rmIdx = list.indexOf(rec)
        if (rmIdx !== -1) list.splice(rmIdx, 1)
      }
      try {
        const res = rec.fn(payload)
        if (res === true || payload?.handled) handled = true
      } catch (err) {
        console.warn(`[ModAPI:${rec.modId}] Event "${eventName}" error:`, err)
      }
    }
    return handled
  }

  registerHook(hookName, fn, { modId = 'mod', priority = 0 } = {}) {
    if (!hookName || typeof fn !== 'function') return () => {}
    const key = String(hookName)
    let list = this._hooks.get(key)
    if (!list) {
      list = []
      this._hooks.set(key, list)
    }
    const rec = { fn, modId, priority: Number(priority) || 0 }
    list.push(rec)
    list.sort((a, b) => b.priority - a.priority)
    return () => {
      const cur = this._hooks.get(key)
      if (!cur) return
      const idx = cur.indexOf(rec)
      if (idx !== -1) cur.splice(idx, 1)
    }
  }

  runHook(hookName, initialValue, payload = {}) {
    const list = this._hooks.get(String(hookName))
    let value = initialValue
    if (!list || list.length === 0) return value
    for (let i = 0; i < list.length; i++) {
      const rec = list[i]
      try {
        const next = rec.fn(value, payload)
        if (next !== undefined) value = next
      } catch (err) {
        console.warn(`[ModAPI:${rec.modId}] Hook "${hookName}" error:`, err)
      }
    }
    return value
  }

  hasHook(hookName) {
    const list = this._hooks.get(String(hookName))
    return Boolean(list && list.length > 0)
  }

  _buildGrid3x3(slotsArray) {
    if (!Array.isArray(slotsArray)) return null
    if (slotsArray.length === 9) return slotsArray
    if (slotsArray.length === 4) {
      return [
        slotsArray[0] || null, slotsArray[1] || null, null,
        slotsArray[2] || null, slotsArray[3] || null, null,
        null, null, null,
      ]
    }
    const size = Math.ceil(Math.sqrt(slotsArray.length))
    const grid = new Array(9).fill(null)
    for (let r = 0; r < Math.min(3, size); r++) {
      for (let c = 0; c < Math.min(3, size); c++) {
        grid[r * 3 + c] = slotsArray[r * size + c] || null
      }
    }
    return grid
  }

  matchCraftingGrid(slotsArray) {
    const grid3x3 = this._buildGrid3x3(slotsArray)
    if (!grid3x3) return null
    const recipe = Registry.matchCraftingRecipe(grid3x3)
    if (!recipe || !recipe.result?.item) return null
    const previewStack = createItemStack(recipe.result.item, recipe.result.count || 1)
    return {
      recipe,
      resultItem: recipe.result.item,
      resultCount: recipe.result.count || 1,
      previewStack,
    }
  }

  craftFromGrid(slotsArray, inventory = null, { craftAll = false } = {}) {
    const matched = this.matchCraftingGrid(slotsArray)
    if (!matched || !matched.previewStack) return null
    const outCount = matched.resultCount
    const outItem = matched.resultItem

    const consumeOneCraft = () => {
      for (let i = 0; i < slotsArray.length; i++) {
        const s = slotsArray[i]
        if (!s || s.count <= 0) continue
        s.count -= 1
        if (s.count <= 0) slotsArray[i] = null
      }
    }

    if (craftAll && inventory) {
      let maxCrafts = Infinity
      for (let i = 0; i < slotsArray.length; i++) {
        const s = slotsArray[i]
        if (s && s.count > 0 && s.count < maxCrafts) {
          maxCrafts = s.count
        }
      }
      if (!Number.isFinite(maxCrafts) || maxCrafts <= 0) return null
      let totalCrafted = 0
      for (let c = 0; c < maxCrafts; c++) {
        if (!this.matchCraftingGrid(slotsArray)) break
        const space = inventory.getAvailableSpace(outItem)
        if (space < outCount) break
        const added = inventory.addItemStack(outItem, outCount)
        if (added < outCount) break
        consumeOneCraft()
        totalCrafted += outCount
      }
      return totalCrafted > 0 ? { craftedCount: totalCrafted, item: outItem } : null
    }

    if (!inventory) {
      consumeOneCraft()
      return { stack: createItemStack(outItem, outCount), item: outItem, count: outCount }
    }

    const held = inventory.heldStack
    if (!held) {
      consumeOneCraft()
      inventory.heldStack = createItemStack(outItem, outCount)
      return { stack: inventory.heldStack, item: outItem, count: outCount }
    }
    const candidate = createItemStack(outItem, outCount)
    if (canStacksMerge(held, candidate) && held.count + outCount <= (held.item.maxStack ?? 64)) {
      consumeOneCraft()
      held.count += outCount
      return { stack: held, item: outItem, count: outCount }
    }
    return null
  }

  createScopedApi(mod) {
    const modId = mod.id
    const self = this
    const cleanups = []

    const resolveSafeModPath = (relPath) => {
      const resolved = path.resolve(mod.dirPath, String(relPath || ''))
      const base = path.resolve(mod.dirPath)
      if (resolved !== base && !resolved.startsWith(base + path.sep)) {
        throw new Error(`[ModAPI:${modId}] Path traversal blocked: ${relPath}`)
      }
      return resolved
    }

    const api = {
      mod: {
        id: mod.id,
        name: mod.name,
        version: mod.version,
        author: mod.author,
        description: mod.description,
        dirPath: mod.dirPath,
        loadOrder: mod.loadOrder,
        resolvePath: resolveSafeModPath,
        fileExists: (rel) => {
          try {
            return fs.existsSync(resolveSafeModPath(rel))
          } catch {
            return false
          }
        },
        readJson: (rel) => {
          const p = resolveSafeModPath(rel)
          if (!fs.existsSync(p)) return null
          let txt = fs.readFileSync(p, 'utf8')
          if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1)
          return JSON.parse(txt)
        },
      },

      player: {
        configure: (opts) => self.setPlayerConfig(opts),
        getConfig: () => ({ ...self._playerConfig }),
        get: () => self._host.getPlayer?.() || null,
        getInventory: () => self._host.getInventory?.() || null,
        getModData: (playerOrNs, maybeNs = null, defaults = null) => {
          if (typeof playerOrNs === 'string') {
            const p = self._host.getPlayer?.()
            return self.getModData(p, playerOrNs, maybeNs)
          }
          return self.getModData(playerOrNs, maybeNs || modId, defaults)
        },
        setModData: (player, ns, val) => self.setModData(player, ns, val),
        applyDamage: (amount, opts = {}) => self._host.applyPlayerDamage?.(amount, opts) ?? 0,
        heal: (amount) => self._host.healPlayer?.(amount) ?? 0,
        setRespawnPoint: (rp) => self._host.setRespawnPoint?.(rp) ?? false,
        clearRespawnPoint: () => self._host.clearRespawnPoint?.() ?? false,
        getEyePos: () => self._host.getEyePos?.() || null,
        getLookDir: () => self._host.getLookDir?.() || [0, 0, -1],
      },

      inventory: {
        createStack: (itemOrId, count = 1, extra = null) => {
          const item = typeof itemOrId === 'string' ? Registry.getItem(itemOrId) : itemOrId
          return createItemStack(item, count, extra)
        },
        getStackExtra,
        canStacksMerge,
        transferToSlots: transferStackToSlots,
        tryRechargeWithHeld,
        isChestItem,
        hasChestContents,
        containerRetainsContents,
        isNestableContainerBlocked,
        getLayoutConfig: () => ({
          hotbarSlots: self._playerConfig.hotbarSlots,
          backpackSlots: self._playerConfig.backpackSlots,
          controllerSlotEnabled: self._playerConfig.controllerSlotEnabled,
          armorSlots: self._playerConfig.armorSlots,
          craftGridSize: self._playerConfig.craftGridSize,
        }),
        dropStack: (stack) => {
          if (!stack?.item || stack.count <= 0) return false
          return Boolean(self._host.dropItemFromPlayer?.(stack.item, stack.count, getStackExtra(stack)))
        },
        damageSelectedTool: (amount = 1) => self._host.getInventory?.()?.damageSelectedTool?.(amount) ?? false,
        damageArmor: (amount = 1) => self._host.getInventory?.()?.damageArmor?.(amount) ?? false,
        getSelectedSlot: () => self._host.getInventory?.()?.getSelectedSlot?.() || null,
        getTotalDefense: () => self._host.getInventory?.()?.getTotalDefense?.() ?? 0,
      },

      registry: {
        getItem: (id) => Registry.getItem(id),
        getBlock: (idOrNum) => typeof idOrNum === 'string'
          ? (Registry.blocksById?.get?.(idOrNum) || Registry.getBlock(0))
          : Registry.getBlock(idOrNum),
        getBlockNum: (id) => Registry.getBlockNum?.(id) ?? 0,
        getItemForBlock: (idOrNum) => Registry.getItemForBlock(idOrNum),
        getBiome: (id) => Registry.getBiomeDef?.(id) || Registry.biomesById?.get?.(id) || null,
        getDimension: (id) => Registry.getDimensionDef?.(id) || null,
        getAllDimensions: () => Registry.getAllDimensions?.() || [],
        getPrimaryDimensionId: () => Registry.getPrimaryDimensionId?.() || 'main',
        getEntity: (id) => Registry.getEntity?.(id) || null,
        getRecipe: (id) => Registry.getRecipe?.(id) || Registry.recipes?.find?.((r) => r.id === id) || null,
        getAllItems: () => Registry.getAllItems?.() || Array.from(Registry.itemsById?.values?.() || []),
        getAllBlocks: () => Registry.getAllBlocks?.() || Array.from(Registry.blocksById?.values?.() || []),
        getAllRecipes: () => Registry.getAllRecipes?.() || [],
        getAllSmeltingRecipes: () => Registry.getAllSmeltingRecipes?.() || [],
        matchSmelting: (itemOrId) => Registry.matchSmeltingRecipe?.(itemOrId) || null,
      },

      crafting: {
        matchGrid: (slotsArray) => self.matchCraftingGrid(slotsArray),
        craftFromGrid: (slotsArray, inv, opts) => self.craftFromGrid(slotsArray, inv, opts),
      },

      world: {
        get: () => self._host.getWorld?.() || null,
        getBlock: (x, y, z) => self._host.getWorld?.()?.getBlock(x, y, z) ?? 0,
        getMeta: (x, y, z) => self._host.getWorld?.()?.getBlockMeta(x, y, z) ?? 0,
        getFluidLevel: (x, y, z) => self._host.getWorld?.()?.getFluidLevel(x, y, z) ?? 0,
        setBlock: (x, y, z, blockId, fluidLevel = 0, meta = 0) =>
          self._host.netSetBlock?.(x, y, z, blockId, fluidLevel, meta) ?? false,
        getContainerSlots: (x, y, z) => {
          if (typeof self._host.getContainerSlots === 'function') return self._host.getContainerSlots(x, y, z)
          return self._host.getWorld?.()?.getContainerSlots?.(x, y, z) || null
        },
        setContainerSlots: (x, y, z, slots, maxSlots = null) => {
          if (typeof self._host.netSyncContainer === 'function') {
            self._host.netSyncContainer(x, y, z, slots, maxSlots)
            return true
          }
          const w = self._host.getWorld?.()
          if (!w) return false
          w.setContainerSlots?.(x, y, z, slots, maxSlots)
          return true
        },
        resolveContainerPair: (x, y, z) => {
          const w = self._host.getWorld?.()
          return w ? resolveContainerCluster(w, x, y, z) : null
        },
        getBiome: (x, z) => self._host.getWorld?.()?.getBiome(x, z) ?? null,
        getBiomeDef: (id) => Registry.getBiomeDef?.(id) || Registry.biomesById?.get?.(id) || null,
        getDimension: () => self._host.getWorld?.()?.dimension || Registry.getPrimaryDimensionId?.() || 'main',
        getDimensionDef: (id = null) => {
          const dId = id || self._host.getWorld?.()?.dimension || Registry.getPrimaryDimensionId?.() || 'main'
          return Registry.getDimensionDef?.(dId) || null
        },
        getDimensionName: (id = null) => {
          const dId = id || self._host.getWorld?.()?.dimension || Registry.getPrimaryDimensionId?.() || 'main'
          const def = Registry.getDimensionDef?.(dId)
          return def ? resolveText(t(`dimension.${dId}.name`, null, def.name || dId), def.name || dId) : dId
        },
        isOutdoor: (biomeId) => Registry.isOutdoorBiome(biomeId),
        getTime: () => self._host.getWorldTime?.() ?? 0,
        setTime: (t) => self._host.setWorldTime?.(t) ?? false,
        getModData: (ns = null, defaults = null) => self.getModData(self._host.getWorld?.(), ns || modId, defaults),
        setModData: (ns, val) => self.setModData(self._host.getWorld?.(), ns || modId, val),
        raycast: (origin, dir, maxDist = 6.0) => self._host.raycastVoxel?.(origin, dir, maxDist) || null,
        explode: (pos, opts = {}) => self._host.explode?.(pos, opts) ?? false,
        spawnItem: (itemOrId, count = 1, pos = [0, 0, 0], vel = [0, 2, 0], pickupDelay = 0.25, extra = null) =>
          self._host.spawnItem?.(itemOrId, count, pos, vel, pickupDelay, extra) || null,
        spawnMob: (id, x, y, z, yaw = null, extra = null) => self._host.spawnMob?.(id, x, y, z, yaw, extra) || null,
        getMobsInRadius: (pos, radius = 8) => self._host.getMobsInRadius?.(pos, radius) || [],
        damageMob: (mob, amount, knockDir = null, isMelee = false) => self._host.damageMob?.(mob, amount, knockDir, isMelee) ?? false,
        spawnParticle: (effectId, pos, opts = {}) => self._host.spawnParticle?.(effectId, pos, opts) ?? false,
        spawnProjectile: (opts = {}) => self._host.spawnProjectile?.(opts) || null,
      },

      events: {
        on: (eventName, fn, opts = {}) => {
          const unsub = self.on(eventName, fn, { ...opts, modId })
          cleanups.push(unsub)
          return unsub
        },
        once: (eventName, fn, opts = {}) => {
          const unsub = self.on(eventName, fn, { ...opts, modId, once: true })
          cleanups.push(unsub)
          return unsub
        },
        off: (eventName, fn) => self.off(eventName, fn),
        emit: (eventName, payload) => self.emit(eventName, payload),
      },

      hooks: {
        register: (hookName, fn, opts = {}) => {
          const unsub = self.registerHook(hookName, fn, { ...opts, modId })
          cleanups.push(unsub)
          return unsub
        },
      },

      ui: {
        registerHudRenderer: (fn) => {
          self._uiOverrides.hud = typeof fn === 'function' ? fn : null
          return () => {
            if (self._uiOverrides.hud === fn) self._uiOverrides.hud = null
          }
        },
        registerCrosshairRenderer: (fn) => {
          self._uiOverrides.crosshair = typeof fn === 'function' ? fn : null
          return () => {
            if (self._uiOverrides.crosshair === fn) self._uiOverrides.crosshair = null
          }
        },
        registerScreenRenderer: (screenId, fn) => {
          const key = String(screenId || '').trim()
          if (!key) return () => {}
          if (typeof fn === 'function') {
            self._uiOverrides.screens.set(key, fn)
          } else {
            self._uiOverrides.screens.delete(key)
          }
          return () => {
            if (self._uiOverrides.screens.get(key) === fn) {
              self._uiOverrides.screens.delete(key)
            }
          }
        },
        closeInventory: () => self._host.closeInventory?.(),
        setMode: (mode) => self._host.setUIMode?.(mode),
        getMode: () => self._host.getUIMode?.() || 'play',
        isOpen: () => (self._host.getUIMode?.() || 'play') !== 'play',
        getKeyLabel: (action, short = false) => self._host.getKeyLabel?.(action, short) ?? '',
      },

      commands: {
        register: (name, optsOrHandler) => {
          const clean = String(name || '').replace(/^\//, '').trim().toLowerCase()
          if (!clean) return () => {}
          const rec = typeof optsOrHandler === 'function'
            ? { name: clean, handler: optsOrHandler, usage: `/${clean}`, description: '', cheatsOnly: false, modId }
            : {
                name: clean,
                handler: optsOrHandler?.handler,
                usage: optsOrHandler?.usage || `/${clean}`,
                description: optsOrHandler?.description || '',
                cheatsOnly: Boolean(optsOrHandler?.cheatsOnly),
                modId,
              }
          if (typeof rec.handler !== 'function') return () => {}
          self._commands.set(clean, rec)
          return () => {
            if (self._commands.get(clean) === rec) self._commands.delete(clean)
          }
        },
      },

      audio: {
        play: (key, opts = {}) => self._host.playSound?.(key, opts),
        play3D: (key, pos, opts = {}) => self._host.playSound3D?.(key, pos, opts),
        playSelfAnd3D: (key, selfOpts, pos, netOpts) =>
          self._host.playSelfAndBroadcast3D?.(key, selfOpts, pos, netOpts),
      },

      shared: {
        set: (key, val) => self._shared.set(String(key), val),
        get: (key) => self._shared.get(String(key)),
        has: (key) => self._shared.has(String(key)),
      },

      toast: (msg, duration = 2.0) => self._host.showToast?.(msg, duration),
      t: (key, params = null, fallback = null) => t(key, params, fallback),
      resolveText: (raw, fallback = '') => resolveText(raw, fallback),
    }

    return { api, cleanups }
  }

  unloadAll() {
    for (let i = this._loadedMods.length - 1; i >= 0; i--) {
      const entry = this._loadedMods[i]
      try {
        if (typeof entry.moduleNs?.onUnload === 'function') {
          entry.moduleNs.onUnload(entry.api)
        }
      } catch (err) {
        console.warn(`[ModAPI:${entry.mod.id}] onUnload error:`, err)
      }
      for (const cleanup of entry.cleanups) {
        try { cleanup() } catch { /* ignore */ }
      }
    }
    this._loadedMods = []
    this._playerConfig = createDefaultPlayerConfig()
    this._uiOverrides.hud = null
    this._uiOverrides.crosshair = null
    this._uiOverrides.screens.clear()
    this._eventListeners.clear()
    this._hooks.clear()
    this._commands.clear()
    this._shared.clear()
  }

  async loadMods(activeMods = []) {
    this.unloadAll()
    if (!Array.isArray(activeMods) || activeMods.length === 0) return []

    for (const mod of activeMods) {
      if (!mod) continue
      const entryList = Array.isArray(mod.entryPaths) && mod.entryPaths.length > 0
        ? mod.entryPaths
        : (mod.entryPath ? [mod.entryPath] : [])
      if (entryList.length === 0) continue

      for (const entryPath of entryList) {
        if (!entryPath || !fs.existsSync(entryPath)) continue
        const { api, cleanups } = this.createScopedApi(mod)
        try {
          const url = `${pathToFileURL(entryPath).href}?v=${++this._loadSeq}`
          const moduleNs = await import(url)
          const initFn =
            typeof moduleNs.onLoad === 'function'
              ? moduleNs.onLoad
              : typeof moduleNs.default === 'function'
                ? moduleNs.default
                : typeof moduleNs.init === 'function'
                  ? moduleNs.init
                  : null
          if (initFn) {
            await initFn(api)
          }
          this._loadedMods.push({ mod, entryPath, moduleNs, api, cleanups })
        } catch (err) {
          for (const fn of cleanups) {
            try { fn() } catch { /* ignore */ }
          }
          console.error(`[ModAPI:${mod.id}] Failed to load script "${entryPath}":`, err)
        }
      }
    }
    return this.getLoadedMods()
  }
}

export const ModAPI = new ModAPIManager()
export default ModAPI
