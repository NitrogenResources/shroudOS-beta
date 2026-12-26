import { Registry } from './registry.js'
import { ModAPI } from './mod_api.js'

export const HOTBAR_SLOTS = 9
export const BACKPACK_SLOTS = 12
export const TOTAL_SLOTS = HOTBAR_SLOTS + BACKPACK_SLOTS // 21 total vanilla (0..8 hotbar, 9..20 backpack)
export const CHEST_SLOTS = 8
export const MAX_CONTAINER_SLOTS = 108

export const UTILITY_SLOTS = [
  { id: 'lockpick', itemId: 'lockpick', labelKey: 'form.ui.inventory.slot_pick', maxStack: 999 },
  { id: 'coin', itemId: 'coin', labelKey: 'form.ui.inventory.slot_coin', maxStack: 999 },
]

export function getUtilitySlotIndexForItem(item) {
  if (!item) return -1
  const utilId = item.utilitySlot
  for (let i = 0; i < UTILITY_SLOTS.length; i++) {
    const def = UTILITY_SLOTS[i]
    if ((utilId && def.id === utilId) || def.itemId === item.id) return i
  }
  return -1
}

export function isChestItem(item) {
  if (!item) return false
  if (item.id === 'chest' || item.isContainer) return true
  if (typeof item.blockId === 'number' && item.blockId > 0) {
    return Boolean(Registry.getBlock(item.blockId)?.isContainer)
  }
  return false
}

export function containerRetainsContents(itemOrDef) {
  return Registry.containerRetainsContents(itemOrDef)
}

export function hasChestContents(contents) {
  if (!Array.isArray(contents)) return false
  for (let i = 0; i < contents.length; i++) {
    const s = contents[i]
    if (s && s.count > 0 && (s.item || s.id)) return true
  }
  return false
}

export function isNestableContainerBlocked(item, stack = null) {
  if (!isChestItem(item)) return false
  return containerRetainsContents(item) || hasChestContents(stack?.contents)
}

export function getContainerSlotCount(itemOrDef) {
  if (!itemOrDef) return CHEST_SLOTS
  if (typeof itemOrDef === 'string') {
    const blk = Registry.blocksById.get(itemOrDef)
    if (blk) return getContainerSlotCount(blk)
    const itm = Registry.getItem(itemOrDef)
    return itm ? getContainerSlotCount(itm) : CHEST_SLOTS
  }
  const direct = Number(itemOrDef.slots)
  if (Number.isFinite(direct) && direct > 0) {
    return Math.max(1, Math.min(MAX_CONTAINER_SLOTS, Math.floor(direct)))
  }
  if (typeof itemOrDef.blockId === 'number' && itemOrDef.blockId > 0) {
    const blkSlots = Number(Registry.getBlock(itemOrDef.blockId)?.slots)
    if (Number.isFinite(blkSlots) && blkSlots > 0) {
      return Math.max(1, Math.min(MAX_CONTAINER_SLOTS, Math.floor(blkSlots)))
    }
  }
  return CHEST_SLOTS
}

export function isItemAllowedInContainer(containerDef, item, stack = null) {
  const targetItem = typeof item === 'string' ? Registry.getItem(item) : item
  if (!targetItem || isNestableContainerBlocked(targetItem, stack)) return false
  let resolvedContainer = containerDef
  if (typeof containerDef === 'string') {
    resolvedContainer = Registry.blocksById.get(containerDef) || Registry.getItem(containerDef)
  }
  const allowed =
    (Array.isArray(resolvedContainer?.allowedItems) && resolvedContainer.allowedItems.length > 0)
      ? resolvedContainer.allowedItems
      : (typeof resolvedContainer?.blockId === 'number' && resolvedContainer.blockId > 0
          ? Registry.getBlock(resolvedContainer.blockId)?.allowedItems
          : null)
  if (Array.isArray(allowed) && allowed.length > 0) {
    return allowed.includes(targetItem.id)
  }
  return true
}

export function cloneChestContents(contents, maxSlots = CHEST_SLOTS) {
  const cap = Math.max(1, Math.min(MAX_CONTAINER_SLOTS, Math.floor(maxSlots || CHEST_SLOTS)))
  const out = new Array(cap).fill(null)
  if (!Array.isArray(contents)) return out
  for (let i = 0; i < Math.min(cap, contents.length); i++) {
    const s = contents[i]
    if (!s) continue
    const item = s.item || (s.id ? Registry.getItem(s.id) : null)
    const count = Math.max(0, Math.floor(s.count || 0))
    if (!item || count <= 0 || isNestableContainerBlocked(item, s)) continue
    const cloned = { item, count }
    if (typeof item.maxCharge === 'number' && item.maxCharge > 0) {
      const rawCharge = typeof s.charge === 'number' ? s.charge : item.maxCharge
      cloned.charge = Math.max(0, Math.min(item.maxCharge, rawCharge))
      cloned.active = Boolean(s.active && cloned.charge > 0)
    }
    if (typeof item.maxAmmo === 'number' && item.maxAmmo > 0) {
      const rawAmmo = typeof s.ammo === 'number' ? s.ammo : 0
      cloned.ammo = Math.max(0, Math.min(item.maxAmmo, Math.floor(rawAmmo)))
    }
    if (typeof item.maxDurability === 'number' && item.maxDurability > 0) {
      const rawDur = typeof s.durability === 'number' ? s.durability : item.maxDurability
      cloned.durability = Math.max(0, Math.min(item.maxDurability, Math.floor(rawDur)))
    }
    if (typeof s.noteId === 'number' && Number.isFinite(s.noteId)) {
      cloned.noteId = Math.max(0, Math.floor(s.noteId))
    }
    if (typeof s.diskId === 'number' && Number.isFinite(s.diskId)) {
      cloned.diskId = Math.max(0, Math.min(3, Math.floor(s.diskId)))
    }
    if (typeof s.decrypted === 'boolean') {
      cloned.decrypted = s.decrypted
    }
    if (typeof s.tapeId === 'number' && Number.isFinite(s.tapeId)) {
      cloned.tapeId = Math.max(0, Math.min(7, Math.floor(s.tapeId)))
    }
    if (typeof s.watched === 'boolean') {
      cloned.watched = s.watched
    }
    out[i] = cloned
  }
  return out
}

export function serializeChestContents(contents, maxSlots = CHEST_SLOTS) {
  if (!hasChestContents(contents)) return null
  const cap = Math.max(1, Math.min(MAX_CONTAINER_SLOTS, Math.floor(maxSlots || CHEST_SLOTS)))
  const out = new Array(cap).fill(null)
  for (let i = 0; i < Math.min(cap, contents.length); i++) {
    const s = contents[i]
    if (!s || s.count <= 0) continue
    const id = s.item?.id || s.id
    if (!id || isNestableContainerBlocked(s.item || Registry.getItem(id), s)) continue
    const entry = { id, count: s.count }
    if (typeof s.charge === 'number') entry.charge = Number(s.charge.toFixed(2))
    if (s.active) entry.active = true
    if (typeof s.ammo === 'number' && Number.isFinite(s.ammo)) entry.ammo = Math.max(0, Math.floor(s.ammo))
    if (typeof s.durability === 'number' && Number.isFinite(s.durability)) entry.durability = Math.max(0, Math.floor(s.durability))
    if (typeof s.noteId === 'number' && Number.isFinite(s.noteId)) entry.noteId = Math.floor(s.noteId)
    if (typeof s.diskId === 'number' && Number.isFinite(s.diskId)) entry.diskId = Math.max(0, Math.min(3, Math.floor(s.diskId)))
    if (typeof s.decrypted === 'boolean') entry.decrypted = s.decrypted
    if (typeof s.tapeId === 'number' && Number.isFinite(s.tapeId)) entry.tapeId = Math.max(0, Math.min(7, Math.floor(s.tapeId)))
    if (typeof s.watched === 'boolean') entry.watched = s.watched
    out[i] = entry
  }
  return out
}

export function deserializeChestContents(raw, maxSlots = CHEST_SLOTS) {
  const cap = Math.max(1, Math.min(MAX_CONTAINER_SLOTS, Math.floor(maxSlots || CHEST_SLOTS)))
  if (!Array.isArray(raw)) return new Array(cap).fill(null)
  return cloneChestContents(raw, cap)
}

export function getStackExtra(stack) {
  if (!stack) return null
  const extra = {}
  let any = false
  if (typeof stack.charge === 'number') {
    extra.charge = stack.charge
    extra.active = Boolean(stack.active)
    any = true
  }
  if (typeof stack.ammo === 'number' && Number.isFinite(stack.ammo)) {
    extra.ammo = Math.max(0, Math.floor(stack.ammo))
    any = true
  }
  if (typeof stack.durability === 'number' && Number.isFinite(stack.durability)) {
    extra.durability = Math.max(0, Math.floor(stack.durability))
    any = true
  }
  if (hasChestContents(stack.contents)) {
    extra.contents = cloneChestContents(stack.contents, getContainerSlotCount(stack.item))
    any = true
  }
  if (typeof stack.noteId === 'number' && Number.isFinite(stack.noteId)) {
    extra.noteId = Math.floor(stack.noteId)
    any = true
  }
  if (typeof stack.diskId === 'number' && Number.isFinite(stack.diskId)) {
    extra.diskId = Math.max(0, Math.min(3, Math.floor(stack.diskId)))
    any = true
  }
  if (typeof stack.decrypted === 'boolean') {
    extra.decrypted = stack.decrypted
    any = true
  }
  if (typeof stack.tapeId === 'number' && Number.isFinite(stack.tapeId)) {
    extra.tapeId = Math.max(0, Math.min(7, Math.floor(stack.tapeId)))
    any = true
  }
  if (typeof stack.watched === 'boolean') {
    extra.watched = stack.watched
    any = true
  }
  return any ? extra : null
}

export function canStacksMerge(a, b) {
  if (!a?.item || !b?.item) return false
  if (a.item.id !== b.item.id) return false
  if ((a.item.maxStack ?? 64) <= 1) return false
  if (hasChestContents(a.contents) || hasChestContents(b.contents)) return false
  if ((a.noteId ?? null) !== (b.noteId ?? null)) return false
  if ((a.diskId ?? null) !== (b.diskId ?? null)) return false
  if ((a.decrypted ?? null) !== (b.decrypted ?? null)) return false
  if ((a.tapeId ?? null) !== (b.tapeId ?? null)) return false
  if ((a.watched ?? null) !== (b.watched ?? null)) return false
  if ((a.durability ?? null) !== (b.durability ?? null)) return false
  return true
}

export function createItemStack(item, count = 1, extra = null) {
  if (!item || count <= 0) return null
  const hasContents = isChestItem(item) && hasChestContents(extra?.contents)
  const stack = { item, count: hasContents ? 1 : count }
  if (typeof item.maxCharge === 'number' && item.maxCharge > 0) {
    const rawCharge = extra && typeof extra.charge === 'number' ? extra.charge : item.maxCharge
    stack.charge = Math.max(0, Math.min(item.maxCharge, rawCharge))
    stack.active = Boolean(extra?.active && stack.charge > 0)
  }
  if (typeof item.maxAmmo === 'number' && item.maxAmmo > 0) {
    const rawAmmo = extra && typeof extra.ammo === 'number' ? extra.ammo : 0
    stack.ammo = Math.max(0, Math.min(item.maxAmmo, Math.floor(rawAmmo)))
  }
  if (typeof item.maxDurability === 'number' && item.maxDurability > 0) {
    const rawDur = extra && typeof extra.durability === 'number' ? extra.durability : item.maxDurability
    stack.durability = Math.max(0, Math.min(item.maxDurability, Math.floor(rawDur)))
  }
  if (hasContents) {
    stack.contents = cloneChestContents(extra.contents, getContainerSlotCount(item))
  }
  if (extra && typeof extra.noteId === 'number' && Number.isFinite(extra.noteId)) {
    stack.noteId = Math.max(0, Math.floor(extra.noteId))
  }
  if (extra && typeof extra.diskId === 'number' && Number.isFinite(extra.diskId)) {
    stack.diskId = Math.max(0, Math.min(3, Math.floor(extra.diskId)))
  }
  if (extra && typeof extra.decrypted === 'boolean') {
    stack.decrypted = extra.decrypted
  }
  if (extra && typeof extra.tapeId === 'number' && Number.isFinite(extra.tapeId)) {
    stack.tapeId = Math.max(0, Math.min(7, Math.floor(extra.tapeId)))
  }
  if (extra && typeof extra.watched === 'boolean') {
    stack.watched = extra.watched
  }
  return stack
}

export function transferStackToSlots(
  sourceStack,
  destSlots,
  startIdx = 0,
  endIdx = destSlots?.length ?? 0,
  isAllowedFn = null
) {
  if (!sourceStack?.item || sourceStack.count <= 0 || !Array.isArray(destSlots)) return 0
  if (typeof isAllowedFn === 'function' && !isAllowedFn(sourceStack.item, sourceStack)) return 0
  const lo = Math.max(0, startIdx)
  const hi = Math.min(destSlots.length, endIdx)
  if (lo >= hi) return 0

  const hasContents = isChestItem(sourceStack.item) && hasChestContents(sourceStack.contents)
  const maxStack = hasContents ? 1 : (sourceStack.item.maxStack ?? 64)
  let movedTotal = 0

  if (maxStack > 1) {
    for (let i = lo; i < hi && sourceStack.count > 0; i++) {
      const target = destSlots[i]
      if (!target || !canStacksMerge(target, sourceStack)) continue
      const space = (target.item.maxStack ?? 64) - target.count
      if (space <= 0) continue
      const move = Math.min(space, sourceStack.count)
      target.count += move
      sourceStack.count -= move
      movedTotal += move
    }
  }

  for (let i = lo; i < hi && sourceStack.count > 0; i++) {
    if (destSlots[i]) continue
    const move = Math.min(maxStack, sourceStack.count)
    const created = createItemStack(sourceStack.item, move, getStackExtra(sourceStack))
    if (!created) break
    destSlots[i] = created
    sourceStack.count -= move
    movedTotal += move
  }

  return movedTotal
}

export function tryRechargeWithHeld(heldStack, targetStack) {
  if (!heldStack?.item || !targetStack?.item) return null
  // Clicking recharger item (e.g. battery) onto rechargeable item (e.g. flashlight)
  if (
    heldStack.item.rechargesChargeable &&
    typeof targetStack.item.maxCharge === 'number' &&
    targetStack.item.maxCharge > 0
  ) {
    const maxC = targetStack.item.maxCharge
    const curC = typeof targetStack.charge === 'number' ? targetStack.charge : maxC
    if (curC >= maxC - 0.01) return { status: 'full', heldStack, targetStack }
    targetStack.charge = maxC
    heldStack.count -= 1
    return {
      status: 'recharged',
      heldStack: heldStack.count > 0 ? heldStack : null,
      targetStack,
    }
  }
  // Also allow clicking rechargeable item onto a recharger slot
  if (
    typeof heldStack.item.maxCharge === 'number' &&
    heldStack.item.maxCharge > 0 &&
    targetStack.item.rechargesChargeable
  ) {
    const maxC = heldStack.item.maxCharge
    const curC = typeof heldStack.charge === 'number' ? heldStack.charge : maxC
    if (curC >= maxC - 0.01) return { status: 'full', heldStack, targetStack }
    heldStack.charge = maxC
    targetStack.count -= 1
    return {
      status: 'recharged',
      heldStack,
      targetStack: targetStack.count > 0 ? targetStack : null,
    }
  }
  return null
}

export class Inventory {
  constructor(opts = null) {
    const modCfg = ModAPI.getPlayerConfig?.() || {}
    const hotbarCount = Math.max(1, Math.min(12, Math.floor(opts?.hotbarSlots ?? modCfg.hotbarSlots ?? HOTBAR_SLOTS)))
    const backpackCount = Math.max(0, Math.min(54, Math.floor(opts?.backpackSlots ?? modCfg.backpackSlots ?? BACKPACK_SLOTS)))
    const armorCount = Math.max(0, Math.min(8, Math.floor(opts?.armorSlots ?? modCfg.armorSlots ?? 4)))

    this.hotbarSlots = hotbarCount
    this.backpackSlots = backpackCount
    this.totalSlots = hotbarCount + backpackCount
    this.controllerSlotEnabled = typeof opts?.controllerSlotEnabled === 'boolean'
      ? opts.controllerSlotEnabled
      : modCfg.controllerSlotEnabled !== false

    this.slots = new Array(this.totalSlots).fill(null) // 0..hotbarSlots-1 = Hotbar, hotbarSlots..totalSlots-1 = Backpack
    this.armor = new Array(armorCount).fill(null)       // 0 = Helmet, 1 = Chest, 2 = Legs, 3 = Boots
    this.utilitySlots = UTILITY_SLOTS
    this.utility = new Array(UTILITY_SLOTS.length).fill(null)
    this.utilityFlashAt = new Array(UTILITY_SLOTS.length).fill(0)
    this.selectedHotbar = 0
    this.heldStack = null
    this.controllerUnlocked = false
    this.controllerStack = null

    const starterKit = opts && 'starterKit' in opts ? opts.starterKit : modCfg.starterKit
    this.populateStarterKit(starterKit)
  }

  _ensureControllerStack() {
    if (!this.controllerSlotEnabled || !this.controllerUnlocked) {
      this.controllerStack = null
      return null
    }
    if (!this.controllerStack) {
      const ctrlItem = Registry.getItem('controller')
      if (ctrlItem) {
        this.controllerStack = createItemStack(ctrlItem, 1)
      }
    }
    return this.controllerStack
  }

  unlockController() {
    if (!this.controllerSlotEnabled) return false
    const wasUnlocked = this.controllerUnlocked
    this.controllerUnlocked = true
    this._ensureControllerStack()
    return !wasUnlocked
  }

  getHotbarCount() {
    return (this.controllerSlotEnabled && this.controllerUnlocked) ? this.hotbarSlots + 1 : this.hotbarSlots
  }

  getHotbarStack(index) {
    if (index === this.hotbarSlots) {
      return (this.controllerSlotEnabled && this.controllerUnlocked) ? this._ensureControllerStack() : null
    }
    if (index < 0 || index >= this.hotbarSlots) return null
    return this.slots[index]
  }

  setSlot(index, item, count = 1, extra = null) {
    if (!item || index < 0 || index >= this.slots.length) return
    this.slots[index] = createItemStack(item, count, extra)
  }

  populateStarterKit(customKit = undefined) {
    if (Array.isArray(customKit)) {
      for (const entry of customKit) {
        if (!entry) continue
        const itemId = entry.itemId || entry.id
        const item = typeof itemId === 'string' ? Registry.getItem(itemId) : entry.item
        if (!item) continue
        const count = Math.max(1, Math.floor(Number(entry.count) || 1))
        const extra = entry.extra && typeof entry.extra === 'object' ? entry.extra : null
        if (typeof entry.slot === 'number' && Number.isInteger(entry.slot) && entry.slot >= 0 && entry.slot < this.slots.length) {
          this.setSlot(entry.slot, item, count, extra)
        } else {
          this.addItemStack(item, count, extra)
        }
      }
      return
    }
    if (customKit === null) {
      return
    }
    const kit = Registry.getStarterKit()
    const entries = Array.isArray(kit) && kit.length > 0
      ? kit
      : [
          { slot: 0, id: 'rusty_knife', count: 1 },
          { slot: 1, id: 'mre', count: 3 },
        ]
    for (const entry of entries) {
      if (!entry) continue
      const itemId = entry.itemId || entry.id
      const item = typeof itemId === 'string' ? Registry.getItem(itemId) : null
      if (!item) continue
      const count = Math.max(1, Math.floor(Number(entry.count) || 1))
      const extra = entry.extra && typeof entry.extra === 'object' ? entry.extra : null
      if (typeof entry.slot === 'number' && Number.isInteger(entry.slot) && entry.slot >= 0 && entry.slot < this.slots.length) {
        this.setSlot(entry.slot, item, count, extra)
      } else {
        this.addItemStack(item, count, extra)
      }
    }
  }

  serialize() {
    const ser = (s) => {
      if (!s?.item) return null
      const out = { id: s.item.id, count: s.count }
      if (typeof s.charge === 'number') out.charge = Number(s.charge.toFixed(2))
      if (s.active) out.active = true
      if (typeof s.ammo === 'number' && Number.isFinite(s.ammo)) out.ammo = Math.max(0, Math.floor(s.ammo))
      if (typeof s.durability === 'number' && Number.isFinite(s.durability)) out.durability = Math.max(0, Math.floor(s.durability))
      if (hasChestContents(s.contents)) {
        out.contents = serializeChestContents(s.contents)
      }
      if (typeof s.noteId === 'number' && Number.isFinite(s.noteId)) {
        out.noteId = Math.floor(s.noteId)
      }
      if (typeof s.diskId === 'number' && Number.isFinite(s.diskId)) {
        out.diskId = Math.max(0, Math.min(3, Math.floor(s.diskId)))
      }
      if (typeof s.decrypted === 'boolean') {
        out.decrypted = s.decrypted
      }
      if (typeof s.tapeId === 'number' && Number.isFinite(s.tapeId)) {
        out.tapeId = Math.max(0, Math.min(7, Math.floor(s.tapeId)))
      }
      if (typeof s.watched === 'boolean') {
        out.watched = s.watched
      }
      return out
    }
    return {
      selectedHotbar: this.selectedHotbar,
      controllerUnlocked: Boolean(this.controllerSlotEnabled && this.controllerUnlocked),
      slots: this.slots.map(ser),
      armor: this.armor.map(ser),
      utility: this.utility.map(ser),
    }
  }

  deserialize(data) {
    if (!data) return
    this.heldStack = null
    this.controllerUnlocked = Boolean(this.controllerSlotEnabled && data.controllerUnlocked)
    this.controllerStack = null
    this._ensureControllerStack()
    const maxHotbarIdx = Math.max(0, this.getHotbarCount() - 1)
    this.selectedHotbar = Math.max(0, Math.min(maxHotbarIdx, Number(data.selectedHotbar) || 0))

    this.utility = new Array(UTILITY_SLOTS.length).fill(null)
    if (Array.isArray(data.utility)) {
      for (let i = 0; i < data.utility.length; i++) {
        const entry = data.utility[i]
        if (!entry) continue
        const item = Registry.getItem(entry.id)
        if (!item) continue
        const uIdx = getUtilitySlotIndexForItem(item)
        if (uIdx < 0) continue
        const maxStack = UTILITY_SLOTS[uIdx].maxStack ?? item.maxStack ?? 999
        const count = Math.max(1, Math.min(maxStack, Math.floor(entry.count || 1)))
        this._addToUtilitySlot(uIdx, item, count, null)
      }
    }

    const targetLen = this.slots.length
    this.slots = new Array(targetLen).fill(null)
    const overflow = []
    if (Array.isArray(data.slots)) {
      for (let i = 0; i < data.slots.length; i++) {
        const entry = data.slots[i]
        if (!entry) continue
        const item = Registry.getItem(entry.id)
        if (!item) continue
        const count = Math.max(1, entry.count || 1)
        const uIdx = getUtilitySlotIndexForItem(item)
        if (uIdx >= 0) {
          this._addToUtilitySlot(uIdx, item, count, null)
          continue
        }
        const extra = {}
        let hasExtra = false
        if (typeof entry.charge === 'number') {
          extra.charge = entry.charge
          extra.active = Boolean(entry.active)
          hasExtra = true
        }
        if (typeof entry.ammo === 'number' && Number.isFinite(entry.ammo)) {
          extra.ammo = Math.max(0, Math.floor(entry.ammo))
          hasExtra = true
        }
        if (typeof entry.durability === 'number' && Number.isFinite(entry.durability)) {
          extra.durability = Math.max(0, Math.floor(entry.durability))
          hasExtra = true
        }
        if (Array.isArray(entry.contents) && hasChestContents(entry.contents)) {
          extra.contents = cloneChestContents(entry.contents)
          hasExtra = true
        }
        if (typeof entry.noteId === 'number' && Number.isFinite(entry.noteId)) {
          extra.noteId = Math.floor(entry.noteId)
          hasExtra = true
        }
        if (typeof entry.diskId === 'number' && Number.isFinite(entry.diskId)) {
          extra.diskId = Math.max(0, Math.min(3, Math.floor(entry.diskId)))
          hasExtra = true
        }
        if (typeof entry.decrypted === 'boolean') {
          extra.decrypted = entry.decrypted
          hasExtra = true
        }
        if (typeof entry.tapeId === 'number' && Number.isFinite(entry.tapeId)) {
          extra.tapeId = Math.max(0, Math.min(7, Math.floor(entry.tapeId)))
          hasExtra = true
        }
        if (typeof entry.watched === 'boolean') {
          extra.watched = entry.watched
          hasExtra = true
        }
        const finalExtra = hasExtra ? extra : null
        if (i < targetLen) {
          this.slots[i] = createItemStack(item, count, finalExtra)
        } else {
          overflow.push({ item, count, extra: finalExtra })
        }
      }
      for (const extraItem of overflow) {
        this.addItemStack(extraItem.item, extraItem.count, extraItem.extra)
      }
    }

    const armorLen = this.armor.length
    this.armor = new Array(armorLen).fill(null)
    if (Array.isArray(data.armor)) {
      for (let i = 0; i < Math.min(armorLen, data.armor.length); i++) {
        const entry = data.armor[i]
        if (!entry) continue
        const item = Registry.getItem(entry.id)
        if (item) {
          const armorExtra = typeof entry.durability === 'number' && Number.isFinite(entry.durability)
            ? { durability: Math.max(0, Math.floor(entry.durability)) }
            : null
          this.armor[i] = createItemStack(item, Math.max(1, entry.count || 1), armorExtra)
        }
      }
    }
  }

  _addToUtilitySlot(uIdx, item, count = 1, extra = null) {
    if (uIdx < 0 || uIdx >= UTILITY_SLOTS.length || !item || count <= 0) return 0
    const maxStack = UTILITY_SLOTS[uIdx].maxStack ?? item.maxStack ?? 999
    const existing = this.utility[uIdx]
    if (existing) {
      if (existing.item.id !== item.id) return 0
      const space = Math.max(0, maxStack - existing.count)
      if (space <= 0) return 0
      const add = Math.min(count, space)
      existing.count += add
      if (this.utilityFlashAt) this.utilityFlashAt[uIdx] = Date.now()
      return add
    }
    const add = Math.min(count, maxStack)
    this.utility[uIdx] = createItemStack(item, add, extra)
    if (this.utilityFlashAt) this.utilityFlashAt[uIdx] = Date.now()
    return add
  }

  getUtilityStack(idOrIndex) {
    if (typeof idOrIndex === 'number') {
      return (idOrIndex >= 0 && idOrIndex < this.utility.length) ? this.utility[idOrIndex] : null
    }
    for (let i = 0; i < UTILITY_SLOTS.length; i++) {
      if (UTILITY_SLOTS[i].id === idOrIndex || UTILITY_SLOTS[i].itemId === idOrIndex) {
        return this.utility[i]
      }
    }
    return null
  }

  getSelectedSlot() {
    return this.getHotbarStack(this.selectedHotbar)
  }

  selectHotbar(index) {
    if (index >= 0 && index < this.getHotbarCount()) {
      this.selectedHotbar = index
    }
  }

  getTotalDefense() {
    let total = 0
    for (const piece of this.armor) {
      if (piece) total += piece.item.defense || 0
    }
    return total
  }

  damageSlot(slotIndex, amount = 1) {
    if (slotIndex < 0 || slotIndex >= this.slots.length) return { damaged: false, broken: false }
    const s = this.slots[slotIndex]
    if (!s?.item || typeof s.item.maxDurability !== 'number' || s.item.maxDurability <= 0) {
      return { damaged: false, broken: false }
    }
    const amt = Math.max(1, Math.floor(Number(amount) || 1))
    const cur = typeof s.durability === 'number' ? s.durability : s.item.maxDurability
    const next = cur - amt
    if (next <= 0) {
      this.slots[slotIndex] = null
      return { damaged: true, broken: true, item: s.item }
    }
    s.durability = next
    return { damaged: true, broken: false, item: s.item, durability: next }
  }

  damageSelectedTool(amount = 1) {
    if (this.selectedHotbar === this.hotbarSlots) return { damaged: false, broken: false }
    return this.damageSlot(this.selectedHotbar, amount)
  }

  damageArmor(amount = 1) {
    const amt = Math.max(1, Math.floor(Number(amount) || 1))
    let anyBroken = false
    for (let i = 0; i < this.armor.length; i++) {
      const piece = this.armor[i]
      if (!piece?.item || typeof piece.item.maxDurability !== 'number' || piece.item.maxDurability <= 0) continue
      const cur = typeof piece.durability === 'number' ? piece.durability : piece.item.maxDurability
      const next = cur - amt
      if (next <= 0) {
        this.armor[i] = null
        anyBroken = true
      } else {
        piece.durability = next
      }
    }
    return anyBroken
  }

  getBackpackUsedCount() {
    let used = 0
    for (let i = this.hotbarSlots; i < this.slots.length; i++) {
      if (this.slots[i]) used++
    }
    return used
  }

  drainAll() {
    const items = []
    const pushStack = (s) => {
      if (!s || !s.item || s.count <= 0) return
      const entry = { id: s.item.id, item: s.item, count: s.count }
      if (typeof s.charge === 'number') entry.charge = Number(s.charge.toFixed(2))
      if (typeof s.ammo === 'number' && Number.isFinite(s.ammo)) entry.ammo = Math.max(0, Math.floor(s.ammo))
      if (typeof s.durability === 'number' && Number.isFinite(s.durability)) entry.durability = Math.max(0, Math.floor(s.durability))
      if (hasChestContents(s.contents)) entry.contents = cloneChestContents(s.contents)
      if (typeof s.noteId === 'number' && Number.isFinite(s.noteId)) entry.noteId = Math.floor(s.noteId)
      if (typeof s.diskId === 'number' && Number.isFinite(s.diskId)) entry.diskId = Math.max(0, Math.min(3, Math.floor(s.diskId)))
      if (typeof s.decrypted === 'boolean') entry.decrypted = s.decrypted
      if (typeof s.tapeId === 'number' && Number.isFinite(s.tapeId)) entry.tapeId = Math.max(0, Math.min(7, Math.floor(s.tapeId)))
      if (typeof s.watched === 'boolean') entry.watched = s.watched
      items.push(entry)
    }
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]
      if (s?.item?.keepOnDeath) continue
      pushStack(s)
      this.slots[i] = null
    }
    for (let i = 0; i < this.armor.length; i++) {
      const s = this.armor[i]
      if (s?.item?.keepOnDeath) continue
      pushStack(s)
      this.armor[i] = null
    }
    for (let i = 0; i < this.utility.length; i++) {
      const s = this.utility[i]
      if (s?.item?.keepOnDeath) continue
      pushStack(s)
      this.utility[i] = null
    }
    const held = this.heldStack
    this.heldStack = null
    if (held?.item?.keepOnDeath) {
      this.addItemStack(held.item, held.count, getStackExtra(held))
    } else {
      pushStack(held)
    }
    return items
  }

  // Returns how many units of `item` can currently fit (merging with partial stacks or open slots)
  getAvailableSpace(item, extra = null) {
    if (!item) return 0
    const uIdx = getUtilitySlotIndexForItem(item)
    if (uIdx >= 0) {
      const maxStack = UTILITY_SLOTS[uIdx].maxStack ?? item.maxStack ?? 999
      const existing = this.utility[uIdx]
      if (!existing) return maxStack
      if (existing.item.id !== item.id) return 0
      return Math.max(0, maxStack - existing.count)
    }
    const hasContents = hasChestContents(extra?.contents)
    const maxStack = hasContents ? 1 : (item.maxStack ?? 64)
    const candidate = extra ? { item, ...extra } : { item }
    let space = 0

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      if (!slot) {
        space += maxStack
      } else if (
        maxStack > 1 &&
        canStacksMerge(slot, candidate) &&
        slot.count < maxStack
      ) {
        space += maxStack - slot.count
      }
    }
    return space
  }

  canAccept(item, count = 1, extra = null) {
    if (!item || count <= 0) return false
    return this.getAvailableSpace(item, extra) > 0
  }

  addItemStack(item, count = 1, extra = null) {
    if (!item || count <= 0) return 0
    const uIdx = getUtilitySlotIndexForItem(item)
    if (uIdx >= 0) {
      return this._addToUtilitySlot(uIdx, item, count, extra)
    }
    const hasContents = isChestItem(item) && hasChestContents(extra?.contents)
    let remaining = hasContents ? 1 : count
    const maxStack = hasContents ? 1 : (item.maxStack ?? 64)
    const candidate = extra ? { item, ...extra } : { item }

    if (maxStack > 1) {
      for (let i = 0; i < this.slots.length && remaining > 0; i++) {
        const slot = this.slots[i]
        if (
          slot &&
          canStacksMerge(slot, candidate) &&
          slot.count < maxStack
        ) {
          const add = Math.min(remaining, maxStack - slot.count)
          slot.count += add
          remaining -= add
        }
      }
    }

    for (let i = 0; i < this.slots.length && remaining > 0; i++) {
      if (!this.slots[i]) {
        const add = Math.min(remaining, maxStack)
        this.slots[i] = createItemStack(item, add, extra)
        remaining -= add
      }
    }

    return (hasContents ? 1 : count) - remaining
  }

  addBlockById(blockId) {
    const item = Registry.getItemForBlock(blockId)
    if (!item) return false
    return this.addItemStack(item, 1) > 0
  }

  consumeSelected() {
    if (this.selectedHotbar === this.hotbarSlots) return
    const slot = this.getSelectedSlot()
    if (!slot) return
    slot.count--
    if (slot.count <= 0) {
      this.slots[this.selectedHotbar] = null
    }
  }

  countItem(itemId) {
    if (!itemId) return 0
    let total = 0
    for (let i = 0; i < this.utility.length; i++) {
      const s = this.utility[i]
      if (s?.item?.id === itemId && s.count > 0) {
        total += s.count
      }
    }
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]
      if (s?.item?.id === itemId && s.count > 0) {
        total += s.count
      }
    }
    return total
  }

  countMatchingItem(itemId, predicate = null) {
    if (!itemId) return 0
    let total = 0
    for (let i = 0; i < this.utility.length; i++) {
      const s = this.utility[i]
      if (s?.item?.id === itemId && s.count > 0 && (!predicate || predicate(s, i))) {
        total += s.count
      }
    }
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]
      if (s?.item?.id === itemId && s.count > 0 && (!predicate || predicate(s, i))) {
        total += s.count
      }
    }
    return total
  }

  findMatchingSlots(itemId, predicate = null) {
    const matches = []
    if (!itemId) return matches
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]
      if (s?.item?.id === itemId && s.count > 0 && (!predicate || predicate(s, i))) {
        matches.push({ index: i, stack: s })
      }
    }
    return matches
  }

  removeMatchingItem(itemId, predicate = null, count = 1) {
    if (!itemId || count <= 0) return 0
    let remaining = count
    for (let i = this.slots.length - 1; i >= 0 && remaining > 0; i--) {
      const s = this.slots[i]
      if (s?.item?.id === itemId && s.count > 0 && (!predicate || predicate(s, i))) {
        const take = Math.min(remaining, s.count)
        s.count -= take
        remaining -= take
        if (s.count <= 0) {
          this.slots[i] = null
        }
      }
    }
    return count - remaining
  }

  removeItem(itemId, count = 1) {
    if (!itemId || count <= 0) return 0
    let remaining = count
    for (let i = 0; i < this.utility.length && remaining > 0; i++) {
      const s = this.utility[i]
      if (s?.item?.id === itemId && s.count > 0) {
        const take = Math.min(remaining, s.count)
        s.count -= take
        remaining -= take
        if (s.count <= 0) {
          this.utility[i] = null
        }
      }
    }
    for (let i = this.slots.length - 1; i >= 0 && remaining > 0; i--) {
      const s = this.slots[i]
      if (s?.item?.id === itemId && s.count > 0) {
        const take = Math.min(remaining, s.count)
        s.count -= take
        remaining -= take
        if (s.count <= 0) {
          this.slots[i] = null
        }
      }
    }
    return count - remaining
  }

  quickMoveSlot(index) {
    if (index < 0 || index >= this.slots.length) return 'silent'
    const slot = this.slots[index]
    if (!slot || slot.count <= 0) return 'silent'

    const uIdx = getUtilitySlotIndexForItem(slot.item)
    if (uIdx >= 0) {
      const moved = this._addToUtilitySlot(uIdx, slot.item, slot.count, getStackExtra(slot))
      if (moved <= 0) return 'silent'
      slot.count -= moved
      if (slot.count <= 0) this.slots[index] = null
      return 'equip'
    }

    const isWearable = slot.item.category === 'armor' || Boolean(slot.item.armorModel || slot.item.armorTexture || (slot.item.defense || 0) > 0)
    if (isWearable && typeof slot.item.armorSlot === 'number') {
      const aIdx = slot.item.armorSlot
      if (aIdx >= 0 && aIdx < this.armor.length && !this.armor[aIdx]) {
        this.armor[aIdx] = createItemStack(slot.item, 1, getStackExtra(slot))
        slot.count -= 1
        if (slot.count <= 0) this.slots[index] = null
        return 'equip'
      }
    }

    const fromHotbar = index < this.hotbarSlots
    const destStart = fromHotbar ? this.hotbarSlots : 0
    const destEnd = fromHotbar ? this.slots.length : this.hotbarSlots
    const moved = transferStackToSlots(slot, this.slots, destStart, destEnd)
    if (moved <= 0) return 'silent'
    if (slot.count <= 0) this.slots[index] = null
    return 'slot'
  }

  quickMoveExternalStack(sourceStack) {
    if (!sourceStack?.item || sourceStack.count <= 0) return 0
    const uIdx = getUtilitySlotIndexForItem(sourceStack.item)
    if (uIdx >= 0) {
      const moved = this._addToUtilitySlot(uIdx, sourceStack.item, sourceStack.count, getStackExtra(sourceStack))
      sourceStack.count -= moved
      return moved
    }
    const startCount = sourceStack.count
    const maxStack = (isChestItem(sourceStack.item) && hasChestContents(sourceStack.contents))
      ? 1
      : (sourceStack.item.maxStack ?? 64)

    if (maxStack > 1) {
      for (let i = 0; i < this.slots.length && sourceStack.count > 0; i++) {
        const target = this.slots[i]
        if (!target || !canStacksMerge(target, sourceStack)) continue
        const space = (target.item.maxStack ?? 64) - target.count
        if (space <= 0) continue
        const move = Math.min(space, sourceStack.count)
        target.count += move
        sourceStack.count -= move
      }
    }

    for (let i = 0; i < this.slots.length && sourceStack.count > 0; i++) {
      if (this.slots[i]) continue
      const move = Math.min(maxStack, sourceStack.count)
      const created = createItemStack(sourceStack.item, move, getStackExtra(sourceStack))
      if (!created) break
      this.slots[i] = created
      sourceStack.count -= move
    }

    return startCount - sourceStack.count
  }

  clickSlot(index, button = 'left', opts = null) {
    if (index < 0 || index >= this.slots.length) return 'silent'
    if (opts?.shift && (button === 'left' || button === 'right')) {
      return this.quickMoveSlot(index)
    }

    // Utility items (e.g. lockpicks) automatically route to their utility slot instead of taking a regular slot
    if (this.heldStack?.item) {
      const uIdx = getUtilitySlotIndexForItem(this.heldStack.item)
      if (uIdx >= 0) {
        const want = button === 'right' ? 1 : this.heldStack.count
        const moved = this._addToUtilitySlot(uIdx, this.heldStack.item, want, getStackExtra(this.heldStack))
        if (moved > 0) {
          this.heldStack.count -= moved
          if (this.heldStack.count <= 0) this.heldStack = null
          return 'equip'
        }
        return 'silent'
      }
    }

    const slot = this.slots[index]

    if (button === 'right') {
      if (!this.heldStack) {
        if (!slot) return 'silent'
        if (slot.count <= 1) {
          this.heldStack = slot
          this.slots[index] = null
          return 'slot'
        }
        const take = Math.ceil(slot.count / 2)
        slot.count -= take
        this.heldStack = createItemStack(slot.item, take, getStackExtra(slot))
        return 'slot'
      }
      if (!slot) {
        this.slots[index] = createItemStack(
          this.heldStack.item,
          1,
          getStackExtra(this.heldStack)
        )
        this.heldStack.count -= 1
        if (this.heldStack.count <= 0) this.heldStack = null
        return 'slot'
      }
      if (canStacksMerge(slot, this.heldStack) && slot.count < (slot.item.maxStack ?? 64)) {
        slot.count += 1
        this.heldStack.count -= 1
        if (this.heldStack.count <= 0) this.heldStack = null
        return 'slot'
      }
    }

    if (!this.heldStack) {
      if (slot) {
        this.heldStack = slot
        this.slots[index] = null
        return 'slot'
      }
      return 'silent'
    }

    if (!slot) {
      this.slots[index] = this.heldStack
      this.heldStack = null
      return 'slot'
    }

    const recharge = tryRechargeWithHeld(this.heldStack, slot)
    if (recharge) {
      if (recharge.status === 'recharged') {
        this.heldStack = recharge.heldStack
        this.slots[index] = recharge.targetStack
        return 'equip'
      }
      return 'silent'
    }

    if (canStacksMerge(slot, this.heldStack)) {
      const space = (slot.item.maxStack ?? 64) - slot.count
      const move = Math.min(space, this.heldStack.count)
      slot.count += move
      this.heldStack.count -= move
      if (this.heldStack.count <= 0) this.heldStack = null
      return move > 0 ? 'slot' : 'silent'
    }

    this.slots[index] = this.heldStack
    this.heldStack = slot
    return 'slot'
  }

  clickUtilitySlot(utilIndex, button = 'left', opts = null) {
    if (utilIndex < 0 || utilIndex >= UTILITY_SLOTS.length) return 'silent'
    const stored = this.utility[utilIndex]

    if (!this.heldStack) {
      if (!stored || stored.count <= 0) return 'silent'
      if (button === 'right' && stored.count > 1) {
        const take = Math.ceil(stored.count / 2)
        stored.count -= take
        this.heldStack = createItemStack(stored.item, take, getStackExtra(stored))
        return 'slot'
      }
      this.heldStack = stored
      this.utility[utilIndex] = null
      return 'slot'
    }

    const matchIdx = getUtilitySlotIndexForItem(this.heldStack.item)
    if (matchIdx !== utilIndex) return 'silent'

    const want = button === 'right' ? 1 : this.heldStack.count
    const moved = this._addToUtilitySlot(utilIndex, this.heldStack.item, want, getStackExtra(this.heldStack))
    if (moved > 0) {
      this.heldStack.count -= moved
      if (this.heldStack.count <= 0) this.heldStack = null
      return 'equip'
    }
    return 'silent'
  }

  clickArmorSlot(armorIndex, button = 'left', opts = null) {
    if (armorIndex < 0 || armorIndex >= this.armor.length) return 'silent'
    const equipped = this.armor[armorIndex]
    if (opts?.shift && (button === 'left' || button === 'right')) {
      if (!equipped || equipped.count <= 0) return 'silent'
      let moved = transferStackToSlots(equipped, this.slots, this.hotbarSlots, this.slots.length)
      if (moved <= 0) {
        moved = transferStackToSlots(equipped, this.slots, 0, this.hotbarSlots)
      }
      if (moved > 0 && equipped.count <= 0) {
        this.armor[armorIndex] = null
        return 'equip'
      }
      return 'silent'
    }

    if (!this.heldStack) {
      if (equipped) {
        this.heldStack = equipped
        this.armor[armorIndex] = null
        return 'slot'
      }
      return 'silent'
    }

    const heldItem = this.heldStack.item
    const isWearable = heldItem.category === 'armor' || Boolean(heldItem.armorModel || heldItem.armorTexture || (heldItem.defense || 0) > 0)
    if (isWearable && heldItem.armorSlot === armorIndex) {
      if (this.heldStack.count > 1) {
        if (!equipped) {
          this.armor[armorIndex] = createItemStack(heldItem, 1, getStackExtra(this.heldStack))
          this.heldStack.count -= 1
          return 'equip'
        }
        return 'silent'
      }
      this.armor[armorIndex] = this.heldStack
      this.heldStack = equipped || null
      return 'equip'
    }
    return 'silent'
  }
}