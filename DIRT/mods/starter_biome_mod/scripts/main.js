const HUNGER_NS = 'mc_hunger'
const FURNACE_NS = 'mc_furnaces'
const SAPLING_NS = 'mc_saplings'
const UI_SHEET = 'mc_hud.png'

const craftGrid = [null, null, null, null]
const craftTableGrid = new Array(9).fill(null)

let activeFurnaceKey = null
let activeFurnacePos = null
let cactusHitCd = 0
let lavaHitCd = 0
let fluidReactTimer = 0
let saplingCheckTimer = 0
let furnaceEmitTimer = 0
let rainSoundTimer = 0

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

function getHungerState(api, player) {
  const state = api.player.getModData(player, HUNGER_NS, {
    foodLevel: 20,
    saturation: 5.0,
    exhaustion: 0,
    regenTimer: 0,
    starveTimer: 0,
    lastHealth: player?.health ?? 20,
    damageFlashTimer: 0,
    hungerFlashTimer: 0,
  })
  if (typeof state.foodLevel !== 'number' || !Number.isFinite(state.foodLevel)) state.foodLevel = 20
  if (typeof state.saturation !== 'number' || !Number.isFinite(state.saturation)) state.saturation = 5.0
  if (typeof state.exhaustion !== 'number' || !Number.isFinite(state.exhaustion)) state.exhaustion = 0
  if (typeof state.regenTimer !== 'number' || !Number.isFinite(state.regenTimer)) state.regenTimer = 0
  if (typeof state.starveTimer !== 'number' || !Number.isFinite(state.starveTimer)) state.starveTimer = 0
  if (typeof state.damageFlashTimer !== 'number' || !Number.isFinite(state.damageFlashTimer)) state.damageFlashTimer = 0
  if (typeof state.hungerFlashTimer !== 'number' || !Number.isFinite(state.hungerFlashTimer)) state.hungerFlashTimer = 0
  state.foodLevel = clamp(Math.round(state.foodLevel), 0, 20)
  state.saturation = clamp(state.saturation, 0, Math.max(0, state.foodLevel))
  return state
}

function resetHungerState(api, player) {
  const h = getHungerState(api, player)
  h.foodLevel = 20
  h.saturation = 5.0
  h.exhaustion = 0
  h.regenTimer = 0
  h.starveTimer = 0
  h.damageFlashTimer = 0
  h.hungerFlashTimer = 0
  h.lastHealth = player?.health ?? 20
  return h
}

function addExhaustion(api, player, amount) {
  if (!player || player.isCreative || !(amount > 0)) return
  const h = getHungerState(api, player)
  h.exhaustion = Math.min(40, h.exhaustion + amount)
  while (h.exhaustion >= 4.0) {
    h.exhaustion -= 4.0
    if (h.saturation > 0) {
      h.saturation = Math.max(0, h.saturation - 1.0)
    } else if (h.foodLevel > 0) {
      h.foodLevel = Math.max(0, h.foodLevel - 1)
    }
  }
}

function isFoodItem(item) {
  if (!item) return false
  return Boolean(
    item.consumableType === 'food' ||
    item.category === 'food' ||
    (typeof item.food === 'number' && item.food > 0) ||
    (typeof item.hunger === 'number' && item.hunger > 0)
  )
}

// ---------------- SERIALIZABLE SLOT HELPERS (FOR FURNACES) ----------------
function packSlot(api, stack) {
  if (!stack?.item || !(stack.count > 0)) return null
  const extra = api.inventory.getStackExtra(stack)
  return { itemId: stack.item.id, count: stack.count, extra: extra || null }
}

function unpackSlot(api, raw) {
  if (!raw?.itemId || !(raw.count > 0)) return null
  return api.inventory.createStack(raw.itemId, raw.count, raw.extra || null)
}

function getFuelSeconds(itemId) {
  switch (itemId) {
    case 'coal':
    case 'charcoal':
      return 80
    case 'lava_bucket':
      return 1000
    case 'oak_planks':
    case 'pine_planks':
    case 'oak_log':
    case 'pine_log':
    case 'crafting_table':
    case 'chest':
    case 'wooden_door':
    case 'ladder':
      return 15
    case 'stick':
    case 'oak_sapling':
    case 'pine_sapling':
    case 'wood_pickaxe':
    case 'wood_axe':
    case 'wood_shovel':
    case 'wood_sword':
    case 'bow':
      return 10
    default:
      return 0
  }
}

function getFurnaceMap(api) {
  const map = api.world.getModData(FURNACE_NS, {})
  return map && typeof map === 'object' ? map : {}
}

function furnaceKey(dim, x, y, z, fallback = 'overworld') {
  return `${dim || fallback}:${x},${y},${z}`
}

function getOrCreateFurnace(api, dim, x, y, z) {
  const map = getFurnaceMap(api)
  const primaryDim = api?.registry?.getPrimaryDimensionId?.() || 'overworld'
  const key = furnaceKey(dim, x, y, z, primaryDim)
  if (!map[key]) {
    map[key] = {
      x,
      y,
      z,
      dim: dim || primaryDim,
      input: null,
      fuel: null,
      output: null,
      burnTime: 0,
      maxBurnTime: 0,
      cookTime: 0,
      maxCookTime: 8,
    }
  }
  return { key, rec: map[key] }
}

// ---------------- GENERIC EXTERNAL SLOT CLICKING ----------------
function clickExternalArraySlot(api, inventory, slotsArr, idx, button = 'left', opts = null, { outputOnly = false, allowCheck = null } = {}) {
  if (!inventory || idx < 0 || idx >= slotsArr.length) return 'silent'
  const slot = slotsArr[idx]

  if (opts?.shift && (button === 'left' || button === 'right')) {
    if (!slot || slot.count <= 0) return 'silent'
    const moved = inventory.quickMoveExternalStack(slot)
    if (slot.count <= 0) slotsArr[idx] = null
    return moved > 0 ? 'slot' : 'silent'
  }

  if (outputOnly) {
    if (!slot || slot.count <= 0) return 'silent'
    if (!inventory.heldStack) {
      inventory.heldStack = slot
      slotsArr[idx] = null
      return 'equip'
    }
    if (api.inventory.canStacksMerge(inventory.heldStack, slot)) {
      const space = (inventory.heldStack.item.maxStack ?? 64) - inventory.heldStack.count
      const take = Math.min(space, slot.count)
      if (take > 0) {
        inventory.heldStack.count += take
        slot.count -= take
        if (slot.count <= 0) slotsArr[idx] = null
        return 'equip'
      }
    }
    return 'silent'
  }

  if (allowCheck && inventory.heldStack && !allowCheck(inventory.heldStack)) {
    return 'silent'
  }

  if (button === 'right') {
    if (!inventory.heldStack) {
      if (!slot) return 'silent'
      if (slot.count <= 1) {
        inventory.heldStack = slot
        slotsArr[idx] = null
        return 'slot'
      }
      const take = Math.ceil(slot.count / 2)
      slot.count -= take
      inventory.heldStack = api.inventory.createStack(slot.item, take, api.inventory.getStackExtra(slot))
      return 'slot'
    }
    if (!slot) {
      slotsArr[idx] = api.inventory.createStack(
        inventory.heldStack.item,
        1,
        api.inventory.getStackExtra(inventory.heldStack)
      )
      inventory.heldStack.count -= 1
      if (inventory.heldStack.count <= 0) inventory.heldStack = null
      return 'slot'
    }
    if (api.inventory.canStacksMerge(slot, inventory.heldStack) && slot.count < (slot.item.maxStack ?? 64)) {
      slot.count += 1
      inventory.heldStack.count -= 1
      if (inventory.heldStack.count <= 0) inventory.heldStack = null
      return 'slot'
    }
    return 'silent'
  }

  if (!inventory.heldStack) {
    if (!slot) return 'silent'
    inventory.heldStack = slot
    slotsArr[idx] = null
    return 'slot'
  }

  if (!slot) {
    slotsArr[idx] = inventory.heldStack
    inventory.heldStack = null
    return 'slot'
  }

  if (api.inventory.canStacksMerge(slot, inventory.heldStack)) {
    const space = (slot.item.maxStack ?? 64) - slot.count
    const move = Math.min(space, inventory.heldStack.count)
    slot.count += move
    inventory.heldStack.count -= move
    if (inventory.heldStack.count <= 0) inventory.heldStack = null
    return move > 0 ? 'slot' : 'silent'
  }

  slotsArr[idx] = inventory.heldStack
  inventory.heldStack = slot
  return 'slot'
}

// ---------------- MINECRAFT UI DRAWING HELPERS ----------------
function drawBevelPanel(ui, verts, x, y, w, h, fill = [0.776, 0.776, 0.776], b = 3) {
  ui.pushRect(verts, x - 2, y - 2, w + 4, h + 4, 0.08, 0.08, 0.08, 1.0)
  ui.pushRect(verts, x, y, w, h, fill[0], fill[1], fill[2], 1.0)
  ui.pushRect(verts, x, y, w, b, 1.0, 1.0, 1.0, 0.96)
  ui.pushRect(verts, x, y, b, h, 1.0, 1.0, 1.0, 0.96)
  ui.pushRect(verts, x, y + h - b, w, b, 0.33, 0.33, 0.33, 1.0)
  ui.pushRect(verts, x + w - b, y, b, h, 0.33, 0.33, 0.33, 1.0)
}

function drawMcSlot(ui, verts, texVerts, overlayVerts, x, y, size, stack, hovered, { selected = false, placeholder = '' } = {}) {
  ui.pushRect(verts, x, y, size, size, 0.545, 0.545, 0.545, 1.0)
  ui.pushRect(verts, x, y, size, 2, 0.215, 0.215, 0.215, 1.0)
  ui.pushRect(verts, x, y, 2, size, 0.215, 0.215, 0.215, 1.0)
  ui.pushRect(verts, x, y + size - 2, size, 2, 0.96, 0.96, 0.96, 1.0)
  ui.pushRect(verts, x + size - 2, y, 2, size, 0.96, 0.96, 0.96, 1.0)

  if (selected) {
    ui.pushOutline(verts, x - 2, y - 2, size + 4, size + 4, 3, 1.0, 1.0, 1.0, 0.98)
  }

  if (stack) {
    ui.drawItemIcon(texVerts, overlayVerts, stack, x + 2, y + 2, size - 4)
  } else if (placeholder) {
    ui.pushTextCenteredFit(overlayVerts, placeholder, x + size / 2, y + size / 2 - 4, size - 6, 1.2, 0.28, 0.28, 0.28, 0.85, false, 1.0)
  }

  if (hovered) {
    ui.pushRect(overlayVerts, x + 2, y + 2, size - 4, size - 4, 1.0, 1.0, 1.0, 0.34)
  }
}

function drawMcTooltipAndHeld(api, ui, width, height, overlayVerts, cursorTexVerts, cursorOverlayVerts, inventory, hoveredStack, hoveredLabel, slotSize) {
  const s = ui.uiScale || 1
  const mx = ui.mouseX / s
  const my = ui.mouseY / s

  if (inventory.heldStack) {
    ui.drawItemIcon(cursorTexVerts, cursorOverlayVerts, inventory.heldStack, mx - (slotSize - 4) / 2, my - (slotSize - 4) / 2, slotSize - 4)
  } else if (
    hoveredStack &&
    api.inventory.isChestItem(hoveredStack.item) &&
    (api.inventory.containerRetainsContents(hoveredStack.item) || api.inventory.hasChestContents(hoveredStack.contents))
  ) {
    const { w: tipW, h: tipH } = ui.getChestPreviewSize(hoveredStack)
    const tipX = Math.max(8, Math.min(width - tipW - 8, mx + 14))
    const tipY = Math.max(8, Math.min(height - tipH - 8, my - Math.floor(tipH / 2)))
    ui.drawChestContentsPreview(overlayVerts, cursorTexVerts, cursorOverlayVerts, hoveredStack, tipX, tipY)
  } else if (hoveredLabel) {
    const sc = 1.4
    const tw = Math.ceil(ui.measureText(hoveredLabel, sc)) + 14
    const th = 22
    const tipX = Math.max(8, Math.min(width - tw - 8, mx + 12))
    const tipY = Math.max(8, Math.min(height - th - 8, my - 24))
    ui.pushRect(cursorOverlayVerts, tipX, tipY, tw, th, 0.06, 0.00, 0.07, 0.94)
    ui.pushOutline(cursorOverlayVerts, tipX, tipY, tw, th, 2, 0.32, 0.00, 0.85, 0.95)
    ui.pushText(cursorOverlayVerts, hoveredLabel, tipX + 7, tipY + 6, sc, 1.0, 1.0, 1.0, 1.0, true)
  }
}

function drawPlayerMainAndHotbar(ui, verts, texVerts, overlayVerts, inventory, startX, mainY, hotbarY, slotSize, gap, state) {
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 9; col++) {
      const slotIndex = 9 + row * 9 + col
      const sx = startX + col * (slotSize + gap)
      const sy = mainY + row * (slotSize + gap)
      const stack = inventory.slots[slotIndex] || null
      const hovered = ui.isHovered(sx, sy, slotSize, slotSize)
      if (hovered && stack) {
        state.hoveredStack = stack
        state.hoveredLabel = stack.item.name
      }
      drawMcSlot(ui, verts, texVerts, overlayVerts, sx, sy, slotSize, stack, hovered)
      ui.clickTargets.push({
        x: sx,
        y: sy,
        w: slotSize,
        h: slotSize,
        onClick: (btn, opts) => inventory.clickSlot(slotIndex, btn, opts),
      })
    }
  }

  for (let col = 0; col < 9; col++) {
    const sx = startX + col * (slotSize + gap)
    const stack = inventory.slots[col] || null
    const hovered = ui.isHovered(sx, hotbarY, slotSize, slotSize)
    if (hovered && stack) {
      state.hoveredStack = stack
      state.hoveredLabel = stack.item.name
    }
    drawMcSlot(ui, verts, texVerts, overlayVerts, sx, hotbarY, slotSize, stack, hovered, {
      selected: col === inventory.selectedHotbar,
    })
    ui.clickTargets.push({
      x: sx,
      y: hotbarY,
      w: slotSize,
      h: slotSize,
      onClick: (btn, opts) => inventory.clickSlot(col, btn, opts),
    })
  }
}

function drawPixelPlayerPreview(ui, verts, x, y, w, h, inventory) {
  ui.pushRect(verts, x, y, w, h, 0.03, 0.03, 0.04, 1.0)
  ui.pushRect(verts, x, y, w, 2, 0.215, 0.215, 0.215, 1.0)
  ui.pushRect(verts, x, y, 2, h, 0.215, 0.215, 0.215, 1.0)
  ui.pushRect(verts, x, y + h - 2, w, 2, 0.96, 0.96, 0.96, 1.0)
  ui.pushRect(verts, x + w - 2, y, 2, h, 0.96, 0.96, 0.96, 1.0)

  const u = Math.max(2, Math.floor(Math.min(w / 14, h / 24)))
  const cx = Math.floor(x + w / 2)
  const top = Math.floor(y + Math.max(8, (h - u * 16) / 2))

  const hasHelm = Boolean(inventory?.armor?.[0])
  const hasChest = Boolean(inventory?.armor?.[1])
  const hasLegs = Boolean(inventory?.armor?.[2])
  const hasBoots = Boolean(inventory?.armor?.[3])

  const armorTint = (stack) => {
    const c = stack?.item?.color
    return Array.isArray(c) && c.length >= 3 ? [c[0], c[1], c[2]] : [0.72, 0.78, 0.86]
  }

  const headSize = u * 4
  ui.pushRect(verts, cx - headSize / 2, top, headSize, headSize, 0.86, 0.68, 0.54, 1.0)
  ui.pushRect(verts, cx - headSize / 2, top, headSize, Math.max(2, u), 0.28, 0.19, 0.12, 1.0)
  ui.pushRect(verts, cx - u, top + u * 2, Math.max(2, u), Math.max(2, Math.floor(u * 0.7)), 0.18, 0.32, 0.55, 1.0)
  ui.pushRect(verts, cx + Math.max(1, u * 0.3), top + u * 2, Math.max(2, u), Math.max(2, Math.floor(u * 0.7)), 0.18, 0.32, 0.55, 1.0)
  if (hasHelm) {
    const hc = armorTint(inventory.armor[0])
    ui.pushOutline(verts, cx - headSize / 2 - 1, top - 1, headSize + 2, headSize + 2, 2, hc[0], hc[1], hc[2], 1.0)
  }

  const torsoW = u * 4
  const torsoH = u * 6
  const torsoY = top + headSize + 1
  const torsoCol = hasChest ? armorTint(inventory.armor[1]) : [0.09, 0.64, 0.66]
  ui.pushRect(verts, cx - torsoW / 2, torsoY, torsoW, torsoH, torsoCol[0], torsoCol[1], torsoCol[2], 1.0)

  const armW = u * 2
  const armH = u * 6
  ui.pushRect(verts, cx - torsoW / 2 - armW - 1, torsoY, armW, armH, 0.86, 0.68, 0.54, 1.0)
  ui.pushRect(verts, cx + torsoW / 2 + 1, torsoY, armW, armH, 0.86, 0.68, 0.54, 1.0)
  ui.pushRect(verts, cx - torsoW / 2 - armW - 1, torsoY, armW, u * 2, torsoCol[0], torsoCol[1], torsoCol[2], 1.0)
  ui.pushRect(verts, cx + torsoW / 2 + 1, torsoY, armW, u * 2, torsoCol[0], torsoCol[1], torsoCol[2], 1.0)

  const legW = u * 2 - 1
  const legH = u * 5
  const legY = torsoY + torsoH + 1
  const legCol = hasLegs ? armorTint(inventory.armor[2]) : [0.22, 0.24, 0.54]
  ui.pushRect(verts, cx - torsoW / 2, legY, legW, legH, legCol[0], legCol[1], legCol[2], 1.0)
  ui.pushRect(verts, cx + 1, legY, legW, legH, legCol[0], legCol[1], legCol[2], 1.0)
  if (hasBoots) {
    const bc = armorTint(inventory.armor[3])
    const bootH = Math.max(3, u * 2)
    ui.pushRect(verts, cx - torsoW / 2, legY + legH - bootH, legW, bootH, bc[0], bc[1], bc[2], 1.0)
    ui.pushRect(verts, cx + 1, legY + legH - bootH, legW, bootH, bc[0], bc[1], bc[2], 1.0)
  }
}

// ---------------- TREE GROWER FOR SAPLINGS ----------------
function growSaplingTree(api, x, y, z, kind = 'oak') {
  const logId = api.registry.getBlockNum(kind === 'pine' ? 'pine_log' : 'oak_log')
  const leafId = api.registry.getBlockNum(kind === 'pine' ? 'pine_leaves' : 'oak_leaves')
  const airId = api.registry.getBlockNum('air') || 0
  if (!logId || !leafId) return false

  const h = kind === 'pine' ? (6 + Math.floor(Math.random() * 4)) : (4 + Math.floor(Math.random() * 3))
  for (let dy = 1; dy <= h + 1; dy++) {
    const b = api.world.getBlock(x, y + dy, z)
    if (b !== airId && b !== leafId) return false
  }

  api.world.setBlock(x, y, z, airId, 0, 0)
  if (kind === 'pine') {
    for (let dy = 0; dy < h; dy++) api.world.setBlock(x, y + dy, z, logId, 0, 0)
    for (let dy = 2; dy <= h + 1; dy++) {
      const t = (dy - 2) / Math.max(1, h - 1)
      const rad = t > 0.85 ? 0 : (t > 0.45 ? 1 : 2)
      for (let dx = -rad; dx <= rad; dx++) {
        for (let dz = -rad; dz <= rad; dz++) {
          if (Math.abs(dx) === rad && Math.abs(dz) === rad && rad >= 2) continue
          if (dx === 0 && dz === 0 && dy < h) continue
          if (api.world.getBlock(x + dx, y + dy, z + dz) === airId) {
            api.world.setBlock(x + dx, y + dy, z + dz, leafId, 0, 0)
          }
        }
      }
    }
    api.world.setBlock(x, y + h, z, leafId, 0, 0)
    return true
  }

  for (let dy = 0; dy < h; dy++) api.world.setBlock(x, y + dy, z, logId, 0, 0)
  for (let dy = h - 2; dy <= h + 1; dy++) {
    const rad = dy >= h ? 1 : 2
    for (let dx = -rad; dx <= rad; dx++) {
      for (let dz = -rad; dz <= rad; dz++) {
        if (Math.abs(dx) === rad && Math.abs(dz) === rad && (dy === h + 1 || Math.random() < 0.45)) continue
        if (dx === 0 && dz === 0 && dy < h) continue
        if (api.world.getBlock(x + dx, y + dy, z + dz) === airId) {
          api.world.setBlock(x + dx, y + dy, z + dz, leafId, 0, 0)
        }
      }
    }
  }
  return true
}

function resolveFluidReactionAt(api, x, y, z) {
  const waterId = api.registry.getBlockNum('water')
  const lavaId = api.registry.getBlockNum('lava')
  const cobbleId = api.registry.getBlockNum('cobblestone')
  const obbyId = api.registry.getBlockNum('obsidian')
  if (!waterId || !lavaId || !cobbleId || !obbyId) return false

  let changed = false
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
  for (const [ox, oy, oz] of [[0, 0, 0], ...dirs]) {
    const cx = x + ox
    const cy = y + oy
    const cz = z + oz
    const b = api.world.getBlock(cx, cy, cz)
    if (b !== lavaId) continue
    for (const [dx, dy, dz] of dirs) {
      if (api.world.getBlock(cx + dx, cy + dy, cz + dz) === waterId) {
        const isSource = api.world.getFluidLevel(cx, cy, cz) === 0
        api.world.setBlock(cx, cy, cz, isSource ? obbyId : cobbleId, 0, 0)
        api.world.spawnParticle('mc_smoke', [cx + 0.5, cy + 0.8, cz + 0.5], { count: 4 })
        api.audio.play3D('lava_pop', [cx + 0.5, cy + 0.5, cz + 0.5], { volume: 0.6 })
        changed = true
        break
      }
    }
  }
  return changed
}

// ---------------- MOD ENTRYPOINT ----------------
export function onLoad(api) {
  api.player.configure({
    hotbarSlots: 9,
    backpackSlots: 27,
    armorSlots: 4,
    controllerSlotEnabled: false,
    maxHealth: 20,
    disableStamina: true,
    disableBloodOverlay: true,
    disableHeartbeat: true,
    craftGridSize: 2,
    starterKit: [],
  })

  api.events.on('worldReady', ({ player }) => {
    if (player) getHungerState(api, player)
  })

  api.events.on('playerMove', ({ player, horizDist, sprinting, inWater }) => {
    if (!player || player.isCreative || !(horizDist > 0)) return
    if (sprinting) {
      addExhaustion(api, player, 0.1 * horizDist)
    } else if (inWater) {
      addExhaustion(api, player, 0.01 * horizDist)
    }
  })

  api.events.on('playerJump', ({ player, sprinting }) => {
    if (!player || player.isCreative) return
    addExhaustion(api, player, sprinting ? 0.2 : 0.05)
  })

  api.events.on('playerHurt', ({ player }) => {
    if (!player) return
    const h = getHungerState(api, player)
    h.damageFlashTimer = 0.65
    if (!player.isCreative) addExhaustion(api, player, 0.1)
  })

  api.events.on('playerRespawn', ({ player }) => {
    if (player) resetHungerState(api, player)
  })

  api.events.on('playerHeal', ({ player }) => {
    if (player) resetHungerState(api, player)
  })

  // ---------------- TOOL DURABILITY & DROP OVERRIDES ----------------
  api.hooks.register('getBlockDrops', (drops, { blockDef, heldItem, x, y, z, world }) => {
    const id = blockDef?.id
    if (!id) return drops

    if (id === 'stone') {
      const cob = api.registry.getItem('cobblestone')
      return cob ? [{ item: cob, count: 1 }] : drops
    }
    if (id === 'coal_ore') {
      const coal = api.registry.getItem('coal')
      return coal ? [{ item: coal, count: 1 }] : drops
    }
    if (id === 'diamond_ore') {
      const diam = api.registry.getItem('diamond')
      return diam ? [{ item: diam, count: 1 }] : drops
    }
    if (id === 'gravel') {
      const item = Math.random() < 0.10 ? api.registry.getItem('flint') : api.registry.getItem('gravel')
      return item ? [{ item, count: 1 }] : drops
    }
    if (id === 'glass') {
      return []
    }
    if (id === 'tall_grass') {
      if (Math.random() < 0.14) {
        const w = api.registry.getItem('wheat')
        if (w) return [{ item: w, count: 1 }]
      }
      return []
    }
    if (id === 'oak_leaves') {
      if (heldItem?.toolType === 'shears') {
        const leaf = api.registry.getItem('oak_leaves')
        return leaf ? [{ item: leaf, count: 1 }] : []
      }
      const out = []
      if (Math.random() < 0.07) {
        const sap = api.registry.getItem('oak_sapling')
        if (sap) out.push({ item: sap, count: 1 })
      }
      if (Math.random() < 0.015) {
        const ap = api.registry.getItem('apple')
        if (ap) out.push({ item: ap, count: 1 })
      }
      return out
    }
    if (id === 'pine_leaves') {
      if (heldItem?.toolType === 'shears') {
        const leaf = api.registry.getItem('pine_leaves')
        return leaf ? [{ item: leaf, count: 1 }] : []
      }
      if (Math.random() < 0.07) {
        const sap = api.registry.getItem('pine_sapling')
        if (sap) return [{ item: sap, count: 1 }]
      }
      return []
    }
    return drops
  })

  api.events.on('beforeBlockPlace', (ev) => {
    const id = ev?.blockDef?.id
    if (id === 'torch') {
      const below = api.world.getBlock(ev.x, ev.y - 1, ev.z)
      const belowDef = api.registry.getBlock(below)
      if (!belowDef?.solid) {
        ev.cancel = true
        return
      }
    }
    if (id === 'cactus') {
      const below = api.world.getBlock(ev.x, ev.y - 1, ev.z)
      const belowId = api.registry.getBlock(below)?.id
      if (belowId !== 'sand' && belowId !== 'cactus') {
        ev.cancel = true
      }
    }
  })

  api.events.on('blockPlace', ({ x, y, z, blockDef }) => {
    const id = blockDef?.id
    if (id === 'oak_sapling' || id === 'pine_sapling') {
      const saps = api.world.getModData(SAPLING_NS, {})
      const dim = api.world.getDimension()
      const k = `${dim}:${x},${y},${z}`
      saps[k] = { x, y, z, dim, kind: id === 'pine_sapling' ? 'pine' : 'oak', plantedAt: api.world.getTime(), timer: 0 }
    }
    resolveFluidReactionAt(api, x, y, z)
  })

  api.events.on('blockBreak', ({ x, y, z, blockDef, player }) => {
    if (player && !player.isCreative) {
      addExhaustion(api, player, 0.005)
      const sel = api.inventory.getSelectedSlot()
      if (sel?.item?.maxDurability && sel.item.breakingTool !== false) {
        api.inventory.damageSelectedTool(1)
      }
    }

    const dim = api.world.getDimension()
    if (blockDef?.id === 'furnace') {
      const map = getFurnaceMap(api)
      const key = furnaceKey(dim, x, y, z)
      const rec = map[key]
      if (rec) {
        for (const raw of [rec.input, rec.fuel, rec.output]) {
          const st = unpackSlot(api, raw)
          if (st) {
            api.world.spawnItem(st.item, st.count, [x + 0.5, y + 0.5, z + 0.5], [(Math.random() - 0.5) * 2, 2.5, (Math.random() - 0.5) * 2], 0.2, api.inventory.getStackExtra(st))
          }
        }
        delete map[key]
        if (activeFurnaceKey === key) {
          activeFurnaceKey = null
          activeFurnacePos = null
          if (api.ui.getMode() === 'mc_furnace') api.ui.setMode('play')
        }
      }
    }

    if (blockDef?.id === 'oak_sapling' || blockDef?.id === 'pine_sapling') {
      const saps = api.world.getModData(SAPLING_NS, {})
      delete saps[`${dim}:${x},${y},${z}`]
    }

    // Pop unsupported torch above broken block
    const aboveId = api.world.getBlock(x, y + 1, z)
    if (aboveId > 0 && api.registry.getBlock(aboveId)?.id === 'torch') {
      api.world.setBlock(x, y + 1, z, 0, 0, 0)
      const torchItem = api.registry.getItem('torch')
      if (torchItem) api.world.spawnItem(torchItem, 1, [x + 0.5, y + 1.3, z + 0.5], [0, 2.2, 0], 0.2)
    }

    // Liquid neighbors may meet newly exposed block space
    resolveFluidReactionAt(api, x, y, z)
  })

  api.events.on('playerAttackMob', ({ player }) => {
    if (!player || player.isCreative) return
    const sel = api.inventory.getSelectedSlot()
    if (sel?.item?.maxDurability && (sel.item.toolType === 'sword' || sel.item.breakingTool)) {
      api.inventory.damageSelectedTool(sel.item.toolType === 'sword' ? 1 : 2)
    }
  })

  // ---------------- INTERACTIONS (CRAFTING TABLE, FURNACE, BED, SHEARS, FLINT+STEEL) ----------------
  api.events.on('blockInteract', (ev) => {
    const id = ev?.blockDef?.id
    if (!id) return

    if (id === 'crafting_table') {
      ev.handled = true
      api.ui.setMode('mc_crafting')
      api.audio.play('ui_click', { volume: 0.45 })
      return
    }

    if (id === 'furnace') {
      ev.handled = true
      const dim = api.world.getDimension()
      const { key } = getOrCreateFurnace(api, dim, ev.x, ev.y, ev.z)
      activeFurnaceKey = key
      activeFurnacePos = { x: ev.x, y: ev.y, z: ev.z, dim }
      api.ui.setMode('mc_furnace')
      api.audio.play('ui_click', { volume: 0.45 })
      return
    }

    if (id === 'bed') {
      const m = ev.meta || 0
      const facing = m & 3
      const offs = [[0, 1], [-1, 0], [0, -1], [1, 0]]
      const off = offs[facing] || [0, 1]
      const isHead = (m & 8) !== 0
      const footX = isHead ? ev.x - off[0] : ev.x
      const footZ = isHead ? ev.z - off[1] : ev.z
      const headX = isHead ? ev.x : ev.x + off[0]
      const headZ = isHead ? ev.z : ev.z + off[1]
      api.player.setRespawnPoint({
        x: footX + 0.5,
        y: ev.y + 1,
        z: footZ + 0.5,
        bedFootX: footX,
        bedFootZ: footZ,
        bedHeadX: headX,
        bedHeadZ: headZ,
        bedBy: ev.y,
        dimension: api.world.getDimension(),
      })
      const t = api.world.getTime() % 600
      const isNight = t > 285 && t < 580
      if (isNight) {
        api.world.setTime(25)
        if (ev.player) ev.player.health = ev.player.maxHealth ?? 20
        api.toast('SLEPT UNTIL DAWN - RESPAWN POINT SET', 2.4)
      } else {
        api.toast('RESPAWN POINT SET', 2.0)
      }
      api.audio.play3D('cloth_step', [ev.x + 0.5, ev.y + 0.5, ev.z + 0.5], { volume: 0.5 })
      ev.handled = true
    }
  })

  api.events.on('mobInteract', (ev) => {
    const mob = ev?.mob
    const item = ev?.heldItem
    if (!mob || !item) return

    if (item.id === 'shears' && mob.id === 'sheep') {
      ev.handled = true
      const now = api.world.getTime()
      if (mob._shearedUntil && now < mob._shearedUntil) {
        api.toast('SHEEP WOOL REGROWING', 1.2)
        return
      }
      mob._shearedUntil = now + 45
      const count = 1 + Math.floor(Math.random() * 3)
      const wool = api.registry.getItem('wool_white')
      if (wool) {
        api.world.spawnItem(wool, count, [mob.position[0], mob.position[1] + 0.8, mob.position[2]], [(Math.random() - 0.5) * 2.5, 3.0, (Math.random() - 0.5) * 2.5], 0.15)
      }
      api.audio.play3D('shears', mob.position, { volume: 0.75 })
      api.audio.play3D('sheep_idle', mob.position, { volume: 0.65 })
      if (!ev.player?.isCreative) api.inventory.damageSelectedTool(1)
      return
    }

    if (item.id === 'flint_and_steel' && mob.id === 'creeper') {
      ev.handled = true
      if (!mob.creeperIgnited) {
        mob.creeperIgnited = true
        api.audio.play3D('flint_steel', mob.position, { volume: 0.75 })
        api.audio.play3D('creeper_fuse', mob.position, { volume: 0.9 })
        if (!ev.player?.isCreative) api.inventory.damageSelectedTool(1)
      }
    }
  })

  // ---------------- ITEM USE: BOW, BUCKETS, FLINT & STEEL ----------------
  api.events.on('useItem', (ev) => {
    const item = ev?.item
    const stack = ev?.stack
    const player = ev?.player
    const inv = api.player.getInventory()
    if (!item || !player || !inv) return

    if (item.id === 'bow') {
      ev.handled = true
      const arrowItem = api.registry.getItem('arrow')
      if (!arrowItem) return
      if (!player.isCreative) {
        const count = inv.getItemCount('arrow')
        if (count < 1) {
          api.toast('NO ARROWS', 1.1)
          return
        }
        inv.consumeItem('arrow', 1)
        api.inventory.damageSelectedTool(1)
      }
      const eye = api.player.getEyePos() || [player.position[0], player.position[1] + 1.5, player.position[2]]
      const dir = api.player.getLookDir() || [0, 0, -1]
      const startPos = [eye[0] + dir[0] * 0.55, eye[1] + dir[1] * 0.55, eye[2] + dir[2] * 0.55]
      api.world.spawnProjectile({
        pos: startPos,
        vel: [dir[0] * 32, dir[1] * 32 + 1.2, dir[2] * 32],
        damage: 7,
        sourceType: 'player',
        modelFile: 'entities/arrow.geo.json',
        entityTexture: 'entity/arrow.png',
        gravity: 18.0,
        pickupItem: 'arrow',
      })
      api.audio.playSelfAnd3D('bow_shoot', { volume: 0.72 }, startPos, { volume: 0.72, maxDistance: 24 })
      return
    }

    if (item.id === 'bucket') {
      const eye = api.player.getEyePos()
      const dir = api.player.getLookDir()
      if (!eye || !dir) return
      const waterNum = api.registry.getBlockNum('water')
      const lavaNum = api.registry.getBlockNum('lava')
      for (let t = 0.35; t <= 5.2; t += 0.2) {
        const bx = Math.floor(eye[0] + dir[0] * t)
        const by = Math.floor(eye[1] + dir[1] * t)
        const bz = Math.floor(eye[2] + dir[2] * t)
        const b = api.world.getBlock(bx, by, bz)
        if (b === waterNum && api.world.getFluidLevel(bx, by, bz) === 0) {
          ev.handled = true
          api.world.setBlock(bx, by, bz, 0, 0, 0)
          api.audio.play3D('splash', [bx + 0.5, by + 0.5, bz + 0.5], { volume: 0.7 })
          if (!player.isCreative) {
            const wb = api.registry.getItem('water_bucket')
            if (stack.count <= 1) {
              inv.slots[inv.selectedHotbar] = api.inventory.createStack(wb, 1)
            } else {
              stack.count -= 1
              if (inv.addItemStack(wb, 1) < 1) api.inventory.dropStack(api.inventory.createStack(wb, 1))
            }
          }
          return
        }
        if (b === lavaNum && api.world.getFluidLevel(bx, by, bz) === 0) {
          ev.handled = true
          api.world.setBlock(bx, by, bz, 0, 0, 0)
          api.audio.play3D('lava_pop', [bx + 0.5, by + 0.5, bz + 0.5], { volume: 0.7 })
          if (!player.isCreative) {
            const lb = api.registry.getItem('lava_bucket')
            if (stack.count <= 1) {
              inv.slots[inv.selectedHotbar] = api.inventory.createStack(lb, 1)
            } else {
              stack.count -= 1
              if (inv.addItemStack(lb, 1) < 1) api.inventory.dropStack(api.inventory.createStack(lb, 1))
            }
          }
          return
        }
        if (b !== 0 && api.registry.getBlock(b)?.solid) break
      }
      return
    }

    if (item.id === 'water_bucket' || item.id === 'lava_bucket') {
      const target = ev.target
      if (!target?.placePos) return
      ev.handled = true
      const { x, y, z } = target.placePos
      const isWater = item.id === 'water_bucket'
      const fluidId = api.registry.getBlockNum(isWater ? 'water' : 'lava')
      if (!fluidId) return
      api.world.setBlock(x, y, z, fluidId, 0, 0)
      resolveFluidReactionAt(api, x, y, z)
      api.audio.play3D(isWater ? 'splash' : 'lava_pop', [x + 0.5, y + 0.5, z + 0.5], { volume: 0.72 })
      if (!player.isCreative) {
        const emptyBucket = api.registry.getItem('bucket')
        inv.slots[inv.selectedHotbar] = api.inventory.createStack(emptyBucket, 1)
      }
      return
    }

    if (item.id === 'flint_and_steel' && ev.target?.placePos) {
      ev.handled = true
      const p = ev.target.placePos
      api.world.spawnParticle('mc_flame', [p.x + 0.5, p.y + 0.3, p.z + 0.5], { count: 6 })
      api.audio.play3D('flint_steel', [p.x + 0.5, p.y + 0.5, p.z + 0.5], { volume: 0.72 })
      // Ignite creeper near target if hit
      const mobs = api.world.getMobsInRadius([p.x + 0.5, p.y + 0.5, p.z + 0.5], 1.6)
      for (const m of mobs) {
        if (m.id === 'creeper' && !m.creeperIgnited) {
          m.creeperIgnited = true
          api.audio.play3D('creeper_fuse', m.position, { volume: 0.9 })
        }
      }
      if (!player.isCreative) api.inventory.damageSelectedTool(1)
    }
  })

  // ---------------- SURVIVAL TICKS (HUNGER, LAVA, CACTUS, FURNACES, SAPLINGS) ----------------
  api.events.on('playerTick', ({ player, dt }) => {
    if (!player || player.dead || !(dt > 0)) return
    const h = getHungerState(api, player)
    if (h.damageFlashTimer > 0) h.damageFlashTimer = Math.max(0, h.damageFlashTimer - dt)
    if (h.hungerFlashTimer > 0) h.hungerFlashTimer = Math.max(0, h.hungerFlashTimer - dt)

    if (player.health < h.lastHealth) {
      h.damageFlashTimer = Math.max(h.damageFlashTimer, 0.55)
    }
    h.lastHealth = player.health

    if (cactusHitCd > 0) cactusHitCd = Math.max(0, cactusHitCd - dt)
    if (lavaHitCd > 0) lavaHitCd = Math.max(0, lavaHitCd - dt)

    if (!player.isCreative) {
      const px = player.position[0]
      const py = player.position[1]
      const pz = player.position[2]
      const lavaNum = api.registry.getBlockNum('lava')
      const cactusNum = api.registry.getBlockNum('cactus')

      if (lavaNum > 0 && lavaHitCd <= 0) {
        const feetB = api.world.getBlock(Math.floor(px), Math.floor(py + 0.2), Math.floor(pz))
        const bodyB = api.world.getBlock(Math.floor(px), Math.floor(py + 0.9), Math.floor(pz))
        if (feetB === lavaNum || bodyB === lavaNum) {
          lavaHitCd = 0.5
          api.player.applyDamage(4, { bypassArmor: false, playHurtSound: true })
          api.world.spawnParticle('mc_flame', [px, py + 0.7, pz], { count: 4 })
        }
      }

      if (cactusNum > 0 && cactusHitCd <= 0) {
        const r = 0.42
        let touched = false
        for (const [ox, oz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
          const b0 = api.world.getBlock(Math.floor(px + ox), Math.floor(py + 0.35), Math.floor(pz + oz))
          const b1 = api.world.getBlock(Math.floor(px + ox), Math.floor(py + 1.15), Math.floor(pz + oz))
          if (b0 === cactusNum || b1 === cactusNum) {
            touched = true
            break
          }
        }
        if (touched) {
          cactusHitCd = 0.55
          api.player.applyDamage(1, { bypassArmor: false, playHurtSound: true })
        }
      }

      const maxHp = Math.max(1, player.maxHealth ?? 20)
      if (h.foodLevel >= 20 && h.saturation > 0 && player.health > 0 && player.health < maxHp) {
        h.regenTimer += dt
        h.starveTimer = 0
        if (h.regenTimer >= 0.5) {
          h.regenTimer = 0
          player.health = Math.min(maxHp, player.health + 1)
          h.lastHealth = player.health
          addExhaustion(api, player, 6.0)
        }
      } else if (h.foodLevel >= 18 && player.health > 0 && player.health < maxHp) {
        h.regenTimer += dt
        h.starveTimer = 0
        if (h.regenTimer >= 4.0) {
          h.regenTimer = 0
          player.health = Math.min(maxHp, player.health + 1)
          h.lastHealth = player.health
          addExhaustion(api, player, 6.0)
        }
      } else {
        h.regenTimer = 0
      }

      if (h.foodLevel <= 0) {
        h.starveTimer += dt
        if (h.starveTimer >= 4.0) {
          h.starveTimer = 0
          if (player.health > 1) {
            api.player.applyDamage(1, { bypassArmor: true, playHurtSound: true })
            h.damageFlashTimer = 0.5
          }
        }
      } else {
        h.starveTimer = 0
      }
    }
  })

  api.events.on('worldTick', ({ dt, world }) => {
    if (!world || !(dt > 0)) return
    const curDim = api.world.getDimension()
    const furnaceNum = api.registry.getBlockNum('furnace')
    const map = getFurnaceMap(api)

    furnaceEmitTimer += dt
    const emitFurnaceFx = furnaceEmitTimer >= 0.45
    if (emitFurnaceFx) furnaceEmitTimer = 0

    for (const [key, rec] of Object.entries(map)) {
      if (!rec || rec.dim !== curDim) continue
      const inId = rec.input?.itemId
      const smeltRec = inId ? api.registry.matchSmelting(inId) : null
      const outItem = smeltRec?.result?.item || null
      const outCount = smeltRec?.result?.count || 1
      const canPlaceOutput = Boolean(
        outItem &&
        (
          !rec.output ||
          (rec.output.itemId === outItem.id && rec.output.count + outCount <= (outItem.maxStack ?? 64))
        )
      )

      const wasLit = rec.burnTime > 0
      if (rec.burnTime > 0) {
        rec.burnTime = Math.max(0, rec.burnTime - dt)
      }

      if (smeltRec && canPlaceOutput) {
        if (rec.burnTime <= 0 && rec.fuel && rec.fuel.count > 0) {
          const fuelSec = getFuelSeconds(rec.fuel.itemId)
          if (fuelSec > 0) {
            rec.burnTime = fuelSec
            rec.maxBurnTime = fuelSec
            if (rec.fuel.itemId === 'lava_bucket') {
              rec.fuel = { itemId: 'bucket', count: 1, extra: null }
            } else {
              rec.fuel.count -= 1
              if (rec.fuel.count <= 0) rec.fuel = null
            }
          }
        }

        if (rec.burnTime > 0) {
          rec.maxCookTime = Math.max(0.5, smeltRec.cookingTime || 8)
          rec.cookTime += dt
          if (rec.cookTime >= rec.maxCookTime) {
            rec.cookTime = 0
            rec.input.count -= 1
            if (rec.input.count <= 0) rec.input = null
            if (!rec.output) {
              rec.output = { itemId: outItem.id, count: outCount, extra: null }
            } else {
              rec.output.count += outCount
            }
          }
        } else {
          rec.cookTime = Math.max(0, rec.cookTime - dt * 2)
        }
      } else {
        rec.cookTime = 0
      }

      const isLit = rec.burnTime > 0
      if (furnaceNum > 0 && api.world.getBlock(rec.x, rec.y, rec.z) === furnaceNum) {
        if (wasLit !== isLit) {
          const meta = api.world.getMeta(rec.x, rec.y, rec.z)
          const nextMeta = isLit ? (meta | 4) : (meta & ~4)
          if (meta !== nextMeta) {
            api.world.setBlock(rec.x, rec.y, rec.z, furnaceNum, 0, nextMeta)
          }
        }
        if (isLit && emitFurnaceFx) {
          api.world.spawnParticle('mc_flame', [rec.x + 0.5, rec.y + 0.35, rec.z + 0.5], { count: 1 })
        }
      } else if (furnaceNum > 0 && api.world.getBlock(rec.x, rec.y, rec.z) !== 0) {
        // Chunk unloaded or furnace replaced
        if (api.world.getBlock(rec.x, rec.y, rec.z) !== furnaceNum) {
          delete map[key]
        }
      }
    }

    // Check periodic sapling growth + water/lava adjacency reactions
    saplingCheckTimer += dt
    if (saplingCheckTimer >= 2.0) {
      saplingCheckTimer = 0
      const saps = api.world.getModData(SAPLING_NS, {})
      const oakSapNum = api.registry.getBlockNum('oak_sapling')
      const pineSapNum = api.registry.getBlockNum('pine_sapling')
      for (const [sk, s] of Object.entries(saps)) {
        if (!s || s.dim !== curDim) continue
        const curB = api.world.getBlock(s.x, s.y, s.z)
        if (curB !== oakSapNum && curB !== pineSapNum) {
          delete saps[sk]
          continue
        }
        s.timer = (s.timer || 0) + 2.0
        if (s.timer >= 36 && Math.random() < 0.35) {
          if (growSaplingTree(api, s.x, s.y, s.z, s.kind)) {
            delete saps[sk]
          }
        }
      }
    }

    fluidReactTimer += dt
    if (fluidReactTimer >= 0.65) {
      fluidReactTimer = 0
      const p = api.player.get()
      if (p) {
        resolveFluidReactionAt(api, Math.floor(p.position[0]), Math.floor(p.position[1]), Math.floor(p.position[2]))
      }
    }

    rainSoundTimer += dt
    if (rainSoundTimer >= 1.7) {
      rainSoundTimer = 0
    }
  })

  api.hooks.register('canSprint', (canSprint, { player }) => {
    if (!canSprint || !player) return canSprint
    if (player.isCreative) return true
    const h = getHungerState(api, player)
    return h.foodLevel > 6
  })

  api.hooks.register('canConsumeItem', (baseCan, { item, player }) => {
    if (!item || !player) return baseCan
    if (!isFoodItem(item)) return baseCan
    if (player.isCreative || item.alwaysConsumable) return true
    const h = getHungerState(api, player)
    if (h.foodLevel < 20) return true
    if ((item.heal ?? 0) > 0 && player.health < player.maxHealth) return true
    if (item.clearsNegativeEffects && player.effects?.getList?.().some((e) => e.negative)) return true
    return false
  })

  api.hooks.register('consumeBlockedMessage', (msg, { item }) => {
    if (isFoodItem(item)) return 'HUNGER FULL'
    return msg
  })

  api.events.on('consumeItem', ({ item, player, notes }) => {
    if (!item || !player) return
    if (!isFoodItem(item)) return
    const h = getHungerState(api, player)
    const rawFood = Number(item.food ?? item.hunger ?? 2)
    const foodGain = Number.isFinite(rawFood) && rawFood > 0 ? rawFood : 2
    const rawSat = Number(item.saturation ?? foodGain * 0.6)
    const satGain = Number.isFinite(rawSat) && rawSat >= 0 ? rawSat : foodGain * 0.6
    h.foodLevel = clamp(h.foodLevel + foodGain, 0, 20)
    h.saturation = clamp(h.saturation + satGain, 0, h.foodLevel)
    h.hungerFlashTimer = 0.4
    if (Array.isArray(notes)) {
      notes.push(`+${foodGain} HUNGER`)
    }
  })

  const returnGridToInventory = (gridArr, inventory) => {
    for (let i = 0; i < gridArr.length; i++) {
      const s = gridArr[i]
      if (!s || s.count <= 0) {
        gridArr[i] = null
        continue
      }
      if (inventory) inventory.quickMoveExternalStack(s)
      if (s.count > 0) api.inventory.dropStack(s)
      gridArr[i] = null
    }
  }

  api.events.on('inventoryClose', ({ inventory }) => {
    returnGridToInventory(craftGrid, inventory)
    returnGridToInventory(craftTableGrid, inventory)
  })

  api.events.on('screenClose', ({ mode }) => {
    const inv = api.player.getInventory()
    if (mode === 'mc_crafting') {
      returnGridToInventory(craftTableGrid, inv)
    }
    if (inv?.heldStack) {
      const held = inv.heldStack
      inv.heldStack = null
      const extra = api.inventory.getStackExtra(held)
      if (inv.addItemStack(held.item, held.count, extra) < held.count) {
        api.inventory.dropStack(held)
      }
    }
  })

  api.events.on('worldUnload', () => {
    for (let i = 0; i < craftGrid.length; i++) craftGrid[i] = null
    for (let i = 0; i < craftTableGrid.length; i++) craftTableGrid[i] = null
    activeFurnaceKey = null
    activeFurnacePos = null
  })

  api.commands.register('hunger', {
    usage: '/hunger <0-20>',
    description: 'Set hunger food level (0-20)',
    cheatsOnly: true,
    handler: (args, ctx) => {
      const player = ctx?.player || api.player.get()
      if (!player) return { text: '> NO ACTIVE PLAYER', error: true }
      const val = Number(args?.[0])
      if (!Number.isFinite(val) || val < 0 || val > 20) {
        return { text: '> USAGE: /hunger <0-20>', error: true }
      }
      const h = getHungerState(api, player)
      h.foodLevel = Math.round(val)
      h.saturation = Math.min(h.saturation, h.foodLevel)
      if (h.foodLevel === 20) h.saturation = Math.max(h.saturation, 5.0)
      return { text: `> HUNGER SET TO ${h.foodLevel}/20`, error: false }
    },
  })

  // ---------------- MINECRAFT CROSSHAIR ----------------
  api.ui.registerCrosshairRenderer(({ ui, verts, cx, cy }) => {
    ui.pushRect(verts, cx - 8, cy - 1, 16, 2, 0.08, 0.08, 0.08, 0.55)
    ui.pushRect(verts, cx - 1, cy - 8, 2, 16, 0.08, 0.08, 0.08, 0.55)
    ui.pushRect(verts, cx - 7, cy - 1, 14, 2, 0.96, 0.96, 0.96, 0.92)
    ui.pushRect(verts, cx - 1, cy - 7, 2, 14, 0.96, 0.96, 0.96, 0.92)
    return true
  })

  // ---------------- MINECRAFT HUD ----------------
  api.ui.registerHudRenderer(({ ui, verts, texVerts, overlayVerts, width, height, mode, state }) => {
    const inventory = state.inventory
    if (!inventory) return false

    const cx = Math.floor(width / 2)
    const hotbarCount = typeof inventory.getHotbarCount === 'function' ? inventory.getHotbarCount() : 9
    const slotSize = Math.min(46, Math.floor((Math.max(320, width - 36) - 8) / hotbarCount))
    const gap = 2
    const barW = hotbarCount * slotSize + (hotbarCount - 1) * gap + 8
    const barH = slotSize + 8
    const barX = Math.floor(cx - barW / 2)
    const barY = height - barH - 12

    ui.pushRect(verts, barX - 2, barY - 2, barW + 4, barH + 4, 0.08, 0.08, 0.08, 0.92)
    ui.pushRect(verts, barX, barY, barW, barH, 0.14, 0.14, 0.14, 0.78)
    ui.pushOutline(verts, barX, barY, barW, barH, 2, 0.34, 0.34, 0.34, 0.95)

    let hoveredHotbarChest = null
    for (let i = 0; i < hotbarCount; i++) {
      const sx = barX + 4 + i * (slotSize + gap)
      const sy = barY + 4
      const stack = typeof inventory.getHotbarStack === 'function' ? inventory.getHotbarStack(i) : inventory.slots[i]
      const isSelected = i === inventory.selectedHotbar
      const hovered = mode === 'inventory' && ui.isHovered(sx, sy, slotSize, slotSize)
      if (
        hovered &&
        stack &&
        api.inventory.isChestItem(stack.item) &&
        (api.inventory.containerRetainsContents(stack.item) || api.inventory.hasChestContents(stack.contents))
      ) {
        hoveredHotbarChest = stack
      }

      ui.pushRect(verts, sx, sy, slotSize, slotSize, 0.24, 0.24, 0.24, 0.72)
      ui.pushOutline(verts, sx, sy, slotSize, slotSize, 1, 0.42, 0.42, 0.42, 0.85)
      if (isSelected) {
        ui.pushOutline(verts, sx - 2, sy - 2, slotSize + 4, slotSize + 4, 3, 0.95, 0.95, 0.95, 0.98)
        ui.pushOutline(verts, sx - 3, sy - 3, slotSize + 6, slotSize + 6, 1, 0.12, 0.12, 0.12, 0.95)
      }
      if (stack) {
        ui.drawItemIcon(texVerts, overlayVerts, stack, sx + 2, sy + 2, slotSize - 4)
      }
      if (mode === 'inventory') {
        ui.clickTargets.push({ x: sx, y: sy, w: slotSize, h: slotSize, onClick: (btn, opts) => inventory.clickSlot(i, btn, opts) })
      }
    }

    const selectedStack = typeof inventory.getSelectedSlot === 'function' ? inventory.getSelectedSlot() : inventory.slots[inventory.selectedHotbar]
    const labelOffset = state.isCreative ? 26 : 54
    if (selectedStack?.item?.name) {
      ui.pushTextCenteredFit(overlayVerts, selectedStack.item.name, cx, barY - labelOffset, barW + 60, 1.5, 1.0, 1.0, 1.0, 0.92, true, 1.0)
    }

    if (state.isCreative) {
      const flyKey = ui.getKeyLabel(state, 'fly')
      const flyState = state.flyMode ? 'ON' : 'OFF'
      ui.pushTextCenteredFit(verts, `FLY: ${flyState} [${flyKey}]`, cx, barY - 22, barW, 1.5, 0.95, 0.95, 0.95, 0.92, true, 1.0)
      return hoveredHotbarChest
    }

    const player = api.player.get()
    const hunger = getHungerState(api, player)
    const hp = clamp(Math.ceil(state.health ?? 20), 0, 20)
    const food = clamp(Math.round(hunger.foodLevel ?? 20), 0, 20)
    const defense = clamp(Math.round(state.armorDefense ?? inventory.getTotalDefense() ?? 0), 0, 20)

    const iconSize = barW >= 360 ? 18 : 14
    const step = barW >= 360 ? 16 : 12
    const statusY = barY - iconSize - 7
    const tSec = Number(state.time || 0)

    const flashHearts = hunger.damageFlashTimer > 0 && Math.floor(tSec * 16) % 2 === 0
    const flashFood = hunger.hungerFlashTimer > 0 && Math.floor(tSec * 14) % 2 === 0

    for (let i = 0; i < 10; i++) {
      const jitter = hp <= 4 ? Math.round(Math.sin(tSec * 36 + i * 2.3)) : 0
      const hx = barX + i * step
      const hy = statusY + jitter

      ui.drawUITextureRect(texVerts, UI_SHEET, hx, hy, iconSize, iconSize, flashHearts ? 9 : 0, 0, 9, 9)
      if (hp >= (i + 1) * 2) {
        ui.drawUITextureRect(texVerts, UI_SHEET, hx, hy, iconSize, iconSize, flashHearts ? 36 : 18, 0, 9, 9)
      } else if (hp === i * 2 + 1) {
        ui.drawUITextureRect(texVerts, UI_SHEET, hx, hy, iconSize, iconSize, flashHearts ? 45 : 27, 0, 9, 9)
      }
    }

    if (defense > 0) {
      const armorY = statusY - iconSize - 3
      for (let i = 0; i < 10; i++) {
        const ax = barX + i * step
        ui.drawUITextureRect(texVerts, UI_SHEET, ax, armorY, iconSize, iconSize, 0, 20, 9, 9)
        if (defense >= (i + 1) * 2) {
          ui.drawUITextureRect(texVerts, UI_SHEET, ax, armorY, iconSize, iconSize, 9, 20, 9, 9)
        } else if (defense === i * 2 + 1) {
          ui.drawUITextureRect(texVerts, UI_SHEET, ax, armorY, iconSize, iconSize, 18, 20, 9, 9)
        }
      }
    }

    const rightStart = barX + barW - iconSize
    for (let i = 0; i < 10; i++) {
      const jitter = (food <= 6 && hunger.saturation <= 0) ? Math.round(Math.cos(tSec * 32 + i * 1.9)) : 0
      const fx = rightStart - i * step
      const fy = statusY + jitter

      ui.drawUITextureRect(texVerts, UI_SHEET, fx, fy, iconSize, iconSize, flashFood ? 27 : 0, 10, 9, 9)
      if (food >= (i + 1) * 2) {
        ui.drawUITextureRect(texVerts, UI_SHEET, fx, fy, iconSize, iconSize, 9, 10, 9, 9)
      } else if (food === i * 2 + 1) {
        ui.drawUITextureRect(texVerts, UI_SHEET, fx, fy, iconSize, iconSize, 18, 10, 9, 9)
      }
    }

    return hoveredHotbarChest
  })

  // ---------------- 2x2 SURVIVAL INVENTORY SCREEN ----------------
  api.ui.registerScreenRenderer('inventory', ({ ui, verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, inventory, extraDefense = 0 }) => {
    if (!inventory) return false

    ui.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.02, 0.68)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const slotSize = Math.min(46, Math.floor((Math.min(width - 40, 560) - 48) / 9))
    const gap = 4
    const gridW = 9 * slotSize + 8 * gap
    const padX = 18
    const guiW = gridW + padX * 2

    const topSectionH = 4 * slotSize + 3 * gap + 12
    const mainRowsH = 3 * slotSize + 2 * gap
    const guiH = 22 + topSectionH + 14 + mainRowsH + 12 + slotSize + 18

    const guiX = Math.floor(cx - guiW / 2)
    const guiY = Math.max(12, Math.floor(cy - guiH / 2))
    ui.inventoryBounds = { x: guiX, y: guiY, w: guiW, h: guiH }

    drawBevelPanel(ui, verts, guiX, guiY, guiW, guiH, [0.776, 0.776, 0.776], 3)

    const hoverState = { hoveredStack: null, hoveredLabel: null }
    const topY = guiY + 18
    const armorX = guiX + padX
    const armorPlaceholders = ['HELM', 'CHEST', 'LEGS', 'BOOT']

    for (let a = 0; a < 4; a++) {
      const ay = topY + a * (slotSize + gap)
      const stack = inventory.armor[a]
      const hovered = ui.isHovered(armorX, ay, slotSize, slotSize)
      if (hovered && stack) {
        hoverState.hoveredStack = stack
        hoverState.hoveredLabel = stack.item.name
      }
      drawMcSlot(ui, verts, texVerts, overlayVerts, armorX, ay, slotSize, stack, hovered, { placeholder: armorPlaceholders[a] })
      ui.clickTargets.push({
        x: armorX,
        y: ay,
        w: slotSize,
        h: slotSize,
        onClick: (btn, opts) => inventory.clickArmorSlot(a, btn, opts),
      })
    }

    const previewX = armorX + slotSize + 10
    const previewW = Math.max(82, Math.floor(gridW * 0.27))
    const previewH = 4 * slotSize + 3 * gap
    drawPixelPlayerPreview(ui, verts, previewX, topY, previewW, previewH, inventory)

    const defense = Math.min(20, inventory.getTotalDefense() + extraDefense)
    if (defense > 0) {
      ui.pushTextCenteredFit(verts, `DEF ${defense}`, previewX + previewW / 2, topY + previewH - 14, previewW - 8, 1.1, 0.86, 0.90, 0.96, 1.0, true, 1.0)
    }

    const craftAreaX = previewX + previewW + 18
    ui.pushTextFit(verts, 'Crafting', craftAreaX, topY + 6, 140, 1.5, 0.25, 0.25, 0.25, 1.0, false, 1.0)

    const craftY = topY + Math.floor((previewH - (2 * slotSize + gap)) / 2) + 8
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        const idx = r * 2 + c
        const sx = craftAreaX + c * (slotSize + gap)
        const sy = craftY + r * (slotSize + gap)
        const stack = craftGrid[idx]
        const hovered = ui.isHovered(sx, sy, slotSize, slotSize)
        if (hovered && stack) {
          hoverState.hoveredStack = stack
          hoverState.hoveredLabel = stack.item.name
        }
        drawMcSlot(ui, verts, texVerts, overlayVerts, sx, sy, slotSize, stack, hovered)
        ui.clickTargets.push({
          x: sx,
          y: sy,
          w: slotSize,
          h: slotSize,
          onClick: (btn, opts) => clickExternalArraySlot(api, inventory, craftGrid, idx, btn, opts),
        })
      }
    }

    const arrowX = craftAreaX + 2 * slotSize + gap + 12
    const arrowY = craftY + slotSize - 6
    ui.pushRect(verts, arrowX, arrowY + 4, 16, 6, 0.42, 0.42, 0.42, 1.0)
    ui.pushRect(verts, arrowX + 12, arrowY, 4, 14, 0.42, 0.42, 0.42, 1.0)
    ui.pushRect(verts, arrowX + 16, arrowY + 2, 4, 10, 0.42, 0.42, 0.42, 1.0)
    ui.pushRect(verts, arrowX + 20, arrowY + 5, 4, 4, 0.42, 0.42, 0.42, 1.0)

    const match = api.crafting.matchGrid(craftGrid)
    const outX = arrowX + 32
    const outY = craftY + Math.floor(slotSize / 2)
    const outStack = match?.previewStack || null
    const outHover = ui.isHovered(outX, outY, slotSize, slotSize)
    if (outHover && outStack) {
      hoverState.hoveredStack = outStack
      hoverState.hoveredLabel = outStack.item.name
    }
    drawMcSlot(ui, verts, texVerts, overlayVerts, outX, outY, slotSize, outStack, outHover)
    ui.clickTargets.push({
      x: outX,
      y: outY,
      w: slotSize,
      h: slotSize,
      onClick: (_btn, opts) => {
        const res = api.crafting.craftFromGrid(craftGrid, inventory, { craftAll: Boolean(opts?.shift) })
        return res ? 'equip' : 'silent'
      },
    })

    const mainX = guiX + padX
    const mainY = topY + topSectionH + 12
    const hotbarY = mainY + mainRowsH + 12
    drawPlayerMainAndHotbar(ui, verts, texVerts, overlayVerts, inventory, mainX, mainY, hotbarY, slotSize, gap, hoverState)
    drawMcTooltipAndHeld(api, ui, width, height, overlayVerts, cursorTexVerts, cursorOverlayVerts, inventory, hoverState.hoveredStack, hoverState.hoveredLabel, slotSize)
    return true
  })

  // ---------------- 3x3 CRAFTING TABLE SCREEN ----------------
  api.ui.registerScreenRenderer('mc_crafting', ({ ui, verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, state }) => {
    const inventory = state.inventory
    if (!inventory) return false

    ui.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.02, 0.68)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const slotSize = Math.min(46, Math.floor((Math.min(width - 40, 560) - 48) / 9))
    const gap = 4
    const gridW = 9 * slotSize + 8 * gap
    const padX = 18
    const guiW = gridW + padX * 2

    const topSectionH = 3 * slotSize + 2 * gap + 24
    const mainRowsH = 3 * slotSize + 2 * gap
    const guiH = 22 + topSectionH + 16 + mainRowsH + 12 + slotSize + 18

    const guiX = Math.floor(cx - guiW / 2)
    const guiY = Math.max(12, Math.floor(cy - guiH / 2))
    ui.inventoryBounds = { x: guiX, y: guiY, w: guiW, h: guiH }

    drawBevelPanel(ui, verts, guiX, guiY, guiW, guiH, [0.776, 0.776, 0.776], 3)

    const hoverState = { hoveredStack: null, hoveredLabel: null }
    const startX = guiX + padX
    const titleY = guiY + 14
    ui.pushTextFit(verts, 'Crafting', startX, titleY, 160, 1.5, 0.25, 0.25, 0.25, 1.0, false, 1.0)

    const gridStartX = startX + slotSize + gap
    const gridStartY = titleY + 20

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const idx = r * 3 + c
        const sx = gridStartX + c * (slotSize + gap)
        const sy = gridStartY + r * (slotSize + gap)
        const stack = craftTableGrid[idx]
        const hovered = ui.isHovered(sx, sy, slotSize, slotSize)
        if (hovered && stack) {
          hoverState.hoveredStack = stack
          hoverState.hoveredLabel = stack.item.name
        }
        drawMcSlot(ui, verts, texVerts, overlayVerts, sx, sy, slotSize, stack, hovered)
        ui.clickTargets.push({
          x: sx,
          y: sy,
          w: slotSize,
          h: slotSize,
          onClick: (btn, opts) => clickExternalArraySlot(api, inventory, craftTableGrid, idx, btn, opts),
        })
      }
    }

    const arrowX = gridStartX + 3 * (slotSize + gap) + 18
    const arrowY = gridStartY + slotSize + gap + Math.floor(slotSize / 2) - 7
    ui.pushRect(verts, arrowX, arrowY + 4, 20, 6, 0.42, 0.42, 0.42, 1.0)
    ui.pushRect(verts, arrowX + 16, arrowY, 4, 14, 0.42, 0.42, 0.42, 1.0)
    ui.pushRect(verts, arrowX + 20, arrowY + 2, 4, 10, 0.42, 0.42, 0.42, 1.0)
    ui.pushRect(verts, arrowX + 24, arrowY + 5, 4, 4, 0.42, 0.42, 0.42, 1.0)

    const match = api.crafting.matchGrid(craftTableGrid)
    const outSize = slotSize + 4
    const outX = arrowX + 42
    const outY = gridStartY + slotSize + gap - 2
    const outStack = match?.previewStack || null
    const outHover = ui.isHovered(outX, outY, outSize, outSize)
    if (outHover && outStack) {
      hoverState.hoveredStack = outStack
      hoverState.hoveredLabel = outStack.item.name
    }
    drawMcSlot(ui, verts, texVerts, overlayVerts, outX, outY, outSize, outStack, outHover)
    ui.clickTargets.push({
      x: outX,
      y: outY,
      w: outSize,
      h: outSize,
      onClick: (_btn, opts) => {
        const res = api.crafting.craftFromGrid(craftTableGrid, inventory, { craftAll: Boolean(opts?.shift) })
        return res ? 'equip' : 'silent'
      },
    })

    const mainY = titleY + topSectionH + 14
    ui.pushTextFit(verts, 'Inventory', startX, mainY - 16, 160, 1.35, 0.25, 0.25, 0.25, 1.0, false, 1.0)
    const hotbarY = mainY + mainRowsH + 12
    drawPlayerMainAndHotbar(ui, verts, texVerts, overlayVerts, inventory, startX, mainY, hotbarY, slotSize, gap, hoverState)
    drawMcTooltipAndHeld(api, ui, width, height, overlayVerts, cursorTexVerts, cursorOverlayVerts, inventory, hoverState.hoveredStack, hoverState.hoveredLabel, slotSize)
    return true
  })

  // ---------------- FURNACE SCREEN ----------------
  api.ui.registerScreenRenderer('mc_furnace', ({ ui, verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, state }) => {
    const inventory = state.inventory
    if (!inventory || !activeFurnacePos) return false

    const map = getFurnaceMap(api)
    const rec = map[activeFurnaceKey]
    if (!rec) {
      api.ui.setMode('play')
      return true
    }

    ui.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.02, 0.68)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const slotSize = Math.min(46, Math.floor((Math.min(width - 40, 560) - 48) / 9))
    const gap = 4
    const gridW = 9 * slotSize + 8 * gap
    const padX = 18
    const guiW = gridW + padX * 2

    const topSectionH = 3 * slotSize + 2 * gap + 24
    const mainRowsH = 3 * slotSize + 2 * gap
    const guiH = 22 + topSectionH + 16 + mainRowsH + 12 + slotSize + 18

    const guiX = Math.floor(cx - guiW / 2)
    const guiY = Math.max(12, Math.floor(cy - guiH / 2))
    ui.inventoryBounds = { x: guiX, y: guiY, w: guiW, h: guiH }

    drawBevelPanel(ui, verts, guiX, guiY, guiW, guiH, [0.776, 0.776, 0.776], 3)

    const hoverState = { hoveredStack: null, hoveredLabel: null }
    const startX = guiX + padX
    const titleY = guiY + 14
    ui.pushTextCenteredFit(verts, 'Furnace', cx, titleY, 180, 1.5, 0.25, 0.25, 0.25, 1.0, false, 1.0)

    const slotsArr = [
      unpackSlot(api, rec.input),
      unpackSlot(api, rec.fuel),
      unpackSlot(api, rec.output),
    ]

    const topY = titleY + 22
    const leftColX = cx - slotSize - 46
    const inX = leftColX
    const inY = topY
    const fuelX = leftColX
    const fuelY = topY + slotSize + gap + 28
    const outX = cx + 44
    const outY = topY + Math.floor((fuelY - inY) / 2)

    const drawFSlot = (idx, sx, sy, placeholder, optsArg = {}) => {
      const st = slotsArr[idx]
      const hov = ui.isHovered(sx, sy, slotSize, slotSize)
      if (hov && st) {
        hoverState.hoveredStack = st
        hoverState.hoveredLabel = st.item.name
      }
      drawMcSlot(ui, verts, texVerts, overlayVerts, sx, sy, slotSize, st, hov, { placeholder })
      ui.clickTargets.push({
        x: sx,
        y: sy,
        w: slotSize,
        h: slotSize,
        onClick: (btn, clickOpts) => {
          const r = clickExternalArraySlot(api, inventory, slotsArr, idx, btn, clickOpts, optsArg)
          rec.input = packSlot(api, slotsArr[0])
          rec.fuel = packSlot(api, slotsArr[1])
          rec.output = packSlot(api, slotsArr[2])
          return r
        },
      })
    }

    drawFSlot(0, inX, inY, 'ORE')
    drawFSlot(1, fuelX, fuelY, 'FUEL')
    drawFSlot(2, outX, outY, '', { outputOnly: true })

    // Burn flame bar between Input and Fuel
    const flameX = leftColX + Math.floor((slotSize - 18) / 2)
    const flameY = inY + slotSize + 6
    ui.pushRect(verts, flameX, flameY, 18, 20, 0.34, 0.34, 0.34, 1.0)
    if (rec.burnTime > 0 && rec.maxBurnTime > 0) {
      const frac = clamp(rec.burnTime / rec.maxBurnTime, 0, 1)
      const fh = Math.max(2, Math.round(20 * frac))
      ui.pushRect(verts, flameX, flameY + (20 - fh), 18, fh, 0.98, 0.56, 0.12, 1.0)
      ui.pushRect(verts, flameX + 4, flameY + (20 - Math.max(2, fh - 4)), 10, Math.max(2, fh - 4), 1.0, 0.88, 0.28, 1.0)
    }

    // Cook progress arrow
    const arrowX = cx - 22
    const arrowY = outY + Math.floor((slotSize - 12) / 2)
    ui.pushRect(verts, arrowX, arrowY, 44, 12, 0.42, 0.42, 0.42, 1.0)
    if (rec.cookTime > 0 && rec.maxCookTime > 0) {
      const cw = Math.max(1, Math.round(44 * clamp(rec.cookTime / rec.maxCookTime, 0, 1)))
      ui.pushRect(verts, arrowX, arrowY, cw, 12, 0.94, 0.94, 0.94, 1.0)
    }

    const mainY = titleY + topSectionH + 14
    ui.pushTextFit(verts, 'Inventory', startX, mainY - 16, 160, 1.35, 0.25, 0.25, 0.25, 1.0, false, 1.0)
    const hotbarY = mainY + mainRowsH + 12
    drawPlayerMainAndHotbar(ui, verts, texVerts, overlayVerts, inventory, startX, mainY, hotbarY, slotSize, gap, hoverState)
    drawMcTooltipAndHeld(api, ui, width, height, overlayVerts, cursorTexVerts, cursorOverlayVerts, inventory, hoverState.hoveredStack, hoverState.hoveredLabel, slotSize)
    return true
  })

  // ---------------- 27 / 54-SLOT CHEST SCREEN ----------------
  api.ui.registerScreenRenderer('chest', ({ ui, verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, state }) => {
    const inventory = state.inventory
    const chestSlots = state.chest?.slots
    if (!inventory || !Array.isArray(chestSlots)) return false

    ui.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.02, 0.68)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const maxSlots = Math.max(9, state.chest?.maxSlots || chestSlots.length || 27)
    const chestRows = Math.max(1, Math.ceil(maxSlots / 9))
    const gap = 4
    const maxSlotByWidth = Math.floor((Math.min(width - 40, 560) - 48) / 9)
    const maxSlotByHeight = Math.floor((height - 24 - 90 - (chestRows + 1) * gap) / (chestRows + 4))
    const slotSize = Math.max(24, Math.min(46, maxSlotByWidth, maxSlotByHeight))
    const gridW = 9 * slotSize + 8 * gap
    const padX = 18
    const guiW = gridW + padX * 2

    const chestRowsH = chestRows * slotSize + Math.max(0, chestRows - 1) * gap
    const mainRowsH = 3 * slotSize + 2 * gap
    const guiH = 36 + chestRowsH + 24 + mainRowsH + 12 + slotSize + 18

    const guiX = Math.floor(cx - guiW / 2)
    const guiY = Math.max(12, Math.floor(cy - guiH / 2))
    ui.inventoryBounds = { x: guiX, y: guiY, w: guiW, h: guiH }

    drawBevelPanel(ui, verts, guiX, guiY, guiW, guiH, [0.776, 0.776, 0.776], 3)

    const hoverState = { hoveredStack: null, hoveredLabel: null }
    const startX = guiX + padX
    const titleY = guiY + 12
    const title = (state.chest?.isDouble || maxSlots > 27) ? 'Large Chest' : 'Chest'
    ui.pushTextFit(verts, title, startX, titleY, 200, 1.5, 0.25, 0.25, 0.25, 1.0, false, 1.0)

    const chestY = titleY + 20
    for (let row = 0; row < chestRows; row++) {
      for (let col = 0; col < 9; col++) {
        const idx = row * 9 + col
        if (idx >= maxSlots) continue
        const sx = startX + col * (slotSize + gap)
        const sy = chestY + row * (slotSize + gap)
        const stack = chestSlots[idx] || null
        const hovered = ui.isHovered(sx, sy, slotSize, slotSize)
        if (hovered && stack) {
          hoverState.hoveredStack = stack
          hoverState.hoveredLabel = stack.item.name
        }
        drawMcSlot(ui, verts, texVerts, overlayVerts, sx, sy, slotSize, stack, hovered)
        ui.clickTargets.push({
          x: sx,
          y: sy,
          w: slotSize,
          h: slotSize,
          onClick: (btn, opts) => state.onClickChestSlot?.(idx, btn, opts) || 'silent',
        })
      }
    }

    const mainY = chestY + chestRowsH + 22
    ui.pushTextFit(verts, 'Inventory', startX, mainY - 16, 160, 1.35, 0.25, 0.25, 0.25, 1.0, false, 1.0)
    const hotbarY = mainY + mainRowsH + 12
    drawPlayerMainAndHotbar(ui, verts, texVerts, overlayVerts, inventory, startX, mainY, hotbarY, slotSize, gap, hoverState)
    drawMcTooltipAndHeld(api, ui, width, height, overlayVerts, cursorTexVerts, cursorOverlayVerts, inventory, hoverState.hoveredStack, hoverState.hoveredLabel, slotSize)
    return true
  })
}
