import { createItemStack } from './inventory.js'
import { Registry } from './registry.js'

function pickSlotById(inventory, itemId, scorer) {
  if (!inventory?.slots) return -1
  let bestIdx = -1
  let bestScore = -Infinity
  for (let i = 0; i < inventory.slots.length; i++) {
    const s = inventory.slots[i]
    if (!s?.item || s.item.id !== itemId || s.count <= 0) continue
    const score = scorer(s, i)
    if (typeof score !== 'number' || !Number.isFinite(score)) continue
    if (score > bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestIdx
}

export function findUpgradeTargetSlot(inventory, recipeId) {
  if (!inventory?.slots) return -1
  const sel = inventory.selectedHotbar
  if (recipeId === 'pistol_flashlight') {
    return pickSlotById(inventory, 'pistol', (s, idx) => {
      const selectedBonus = idx === sel ? 1000 : 0
      const ammoScore = typeof s.ammo === 'number' ? s.ammo : 0
      return selectedBonus + ammoScore
    })
  }
  if (recipeId === 'pistol_flashlight_recharge') {
    const maxC = Registry.getItem('pistol_flashlight')?.maxCharge ?? 120
    return pickSlotById(inventory, 'pistol_flashlight', (s, idx) => {
      const curC = typeof s.charge === 'number' ? s.charge : maxC
      if (curC >= maxC - 0.01) return -Infinity
      const selectedBonus = idx === sel ? 1000 : 0
      return selectedBonus + (maxC - curC)
    })
  }
  return -1
}

export function describeRecipeSubtitle(recipe, evaluation = null) {
  const item = recipe?.result?.item
  if (!item) return ''
  if (recipe.id === 'pistol_flashlight') {
    const ammo = evaluation?.previewExtra?.ammo
    const charge = evaluation?.previewExtra?.charge
    if (typeof ammo === 'number' && typeof charge === 'number') {
      const pct = Math.round((charge / (item.maxCharge || 120)) * 100)
      return `UPGRADES PISTOL // ${ammo}/${item.maxAmmo || 8} AMMO, ${pct}% CELL`
    }
    return 'ATTACH LIGHT TO OWNED PISTOL'
  }
  if (recipe.id === 'pistol_flashlight_recharge') {
    if (evaluation?.statusKey === 'form.ui.crafting.status_full_charge') {
      return 'OWNED LIGHT CELL ALREADY AT 100%'
    }
    return 'SWAPS DEPLETED CELL FOR FULL 120S'
  }
  if (item.toolType === 'gun') {
    if (item.gunKind === 'launcher') {
      return `CONFETTI LAUNCHER // DMG ${item.gunDamage ?? 40} // AMMO: POPPERS`
    }
    return `RANGED // DMG ${item.gunDamage ?? 14} // MAG ${item.maxAmmo ?? 8}`
  }
  if (item.throwable) {
    if (item.explosionKind === 'clatter_can') {
      return `DECOY // LURE RADIUS ${item.explosionRadius ?? 28}M // LOUD RATTLE`
    }
    if (item.explosionKind === 'stone_shard') {
      return `THROWABLE // SHATTERS GLASS // LURE ${item.explosionRadius ?? 14}M`
    }
    return `THROWABLE // CONFETTI DMG ${item.explosionDamage ?? 18} // X${recipe.result.count}`
  }
  if (item.armorSlot !== undefined && item.armorSlot !== null && typeof item.defense === 'number') {
    const slotNames = ['HELMET', 'CHEST', 'LEGS', 'BOOTS']
    const slotLabel = typeof item.armorSlot === 'string'
      ? item.armorSlot.toUpperCase()
      : (slotNames[item.armorSlot] || 'GEAR')
    return `ARMOR // ${slotLabel} // +${item.defense} DEF`
  }
  if (typeof item.toolTier === 'number' && typeof item.miningSpeed === 'number') {
    return `TOOL TIER ${item.toolTier} // SPEED ${item.miningSpeed.toFixed(1)}X`
  }
  if (item.id === 'pistol_ammo') {
    return `MAGAZINE ROUNDS // OUTPUT X${recipe.result.count}`
  }
  if (item.id === 'flashlight') {
    return `PORTABLE BEAM // ${item.maxCharge ?? 120}S CELL`
  }
  if (item.id === 'bed') {
    return 'RESPAWN & REST // 2-BLOCK FURNITURE'
  }
  if (item.id === 'wooden_door') {
    return `HINGED DOOR // OUTPUT X${recipe.result.count}`
  }
  return `OUTPUT X${recipe.result.count}`
}

export function evaluateRecipe(recipe, inventory) {
  if (!recipe?.result?.item || !inventory) return null
  const isUpgrade = recipe.category === 'upgrade'
  const isRecharge = recipe.id === 'pistol_flashlight_recharge'
  const resItem = recipe.result.item
  const resCount = recipe.result.count || 1

  const reqList = Array.isArray(recipe.requirements) ? recipe.requirements : []
  const requirements = reqList.map((req) => {
    const have = inventory.countItem(req.itemId)
    return {
      itemId: req.itemId,
      item: req.item,
      need: req.count,
      have,
      met: have >= req.count,
      isBase: Boolean(recipe.baseItem && req.itemId === recipe.baseItem),
    }
  })

  let hasAllMats = requirements.every((r) => r.met)
  let statusKey = null
  let previewExtra = null

  if (recipe.id === 'pistol_flashlight') {
    const gunIdx = findUpgradeTargetSlot(inventory, 'pistol_flashlight')
    const lightIdx = pickSlotById(inventory, 'flashlight', (s) => {
      return typeof s.charge === 'number' ? s.charge : (s.item.maxCharge ?? 120)
    })
    if (gunIdx >= 0 || lightIdx >= 0) {
      const gunSlot = gunIdx >= 0 ? inventory.slots[gunIdx] : null
      const lightSlot = lightIdx >= 0 ? inventory.slots[lightIdx] : null
      previewExtra = {
        ammo: gunSlot?.ammo ?? 0,
        charge: typeof lightSlot?.charge === 'number' ? lightSlot.charge : (resItem.maxCharge ?? 120),
        active: false,
      }
    }
  } else if (isRecharge) {
    const targetIdx = findUpgradeTargetSlot(inventory, 'pistol_flashlight_recharge')
    const ownedCount = inventory.countItem('pistol_flashlight')
    if (ownedCount > 0 && targetIdx < 0) {
      hasAllMats = false
      statusKey = 'form.ui.crafting.status_full_charge'
    }
    const targetSlot = targetIdx >= 0 ? inventory.slots[targetIdx] : null
    previewExtra = {
      ammo: targetSlot?.ammo ?? 0,
      charge: resItem.maxCharge ?? 120,
      active: false,
    }
  } else if (resItem.maxCharge || resItem.maxAmmo) {
    previewExtra = {}
    if (resItem.maxCharge) {
      previewExtra.charge = resItem.maxCharge
      previewExtra.active = false
    }
    if (resItem.maxAmmo) {
      previewExtra.ammo = 0
    }
  }

  let canFit = true
  if (isUpgrade && recipe.baseItem) {
    // Modifying a non-stackable owned base item keeps it in-place (always fits if base is present)
    canFit = true
  } else {
    canFit = inventory.getAvailableSpace(resItem, previewExtra) >= resCount
  }

  if (hasAllMats && !canFit && !statusKey) {
    statusKey = 'form.ui.crafting.status_no_space'
  }

  return {
    recipe,
    category: recipe.category || 'craft',
    isUpgrade,
    isRecharge,
    requirements,
    hasAllMats,
    canFit,
    canCraft: hasAllMats && canFit,
    statusKey,
    previewExtra,
  }
}

export function getWorkstationRecipesForTab(tab, inventory) {
  const category = tab === 'upgrade' ? 'upgrade' : 'craft'
  const list = Registry.getRecipesByCategory(category)
  return list.map((recipe) => evaluateRecipe(recipe, inventory)).filter(Boolean)
}

export function executeRecipeCraft(recipe, inventory) {
  const evaluation = evaluateRecipe(recipe, inventory)
  if (!evaluation || !evaluation.canCraft) {
    return { ok: false, evaluation }
  }

  const resItem = recipe.result.item
  const resCount = recipe.result.count || 1

  if (recipe.id === 'pistol_flashlight') {
    const gunIdx = findUpgradeTargetSlot(inventory, 'pistol_flashlight')
    const lightIdx = pickSlotById(inventory, 'flashlight', (s) => {
      return typeof s.charge === 'number' ? s.charge : (s.item.maxCharge ?? 120)
    })
    if (gunIdx < 0 || lightIdx < 0) {
      return { ok: false, evaluation }
    }
    const gunSlot = inventory.slots[gunIdx]
    const lightSlot = inventory.slots[lightIdx]
    const extra = {
      ammo: gunSlot?.ammo ?? 0,
      charge: typeof lightSlot?.charge === 'number' ? lightSlot.charge : (resItem.maxCharge ?? 120),
      active: false,
    }
    inventory.slots[gunIdx] = null
    inventory.slots[lightIdx] = null
    const upgraded = createItemStack(resItem, 1, extra)
    if (!inventory.slots[gunIdx]) {
      inventory.slots[gunIdx] = upgraded
    } else {
      inventory.addItemStack(resItem, 1, extra)
    }
    return {
      ok: true,
      item: resItem,
      count: 1,
      stack: upgraded,
      isUpgrade: true,
      isRecharge: false,
    }
  }

  if (recipe.id === 'pistol_flashlight_recharge') {
    const targetIdx = findUpgradeTargetSlot(inventory, 'pistol_flashlight_recharge')
    if (targetIdx < 0) return { ok: false, evaluation }
    const targetSlot = inventory.slots[targetIdx]
    if (!targetSlot) return { ok: false, evaluation }
    const removed = inventory.removeItem('battery', 1)
    if (removed < 1) return { ok: false, evaluation }
    targetSlot.charge = resItem.maxCharge ?? 120
    targetSlot.active = false
    return {
      ok: true,
      item: resItem,
      count: 1,
      stack: targetSlot,
      isUpgrade: true,
      isRecharge: true,
    }
  }

  for (const req of evaluation.requirements) {
    inventory.removeItem(req.itemId, req.need)
  }
  const added = inventory.addItemStack(resItem, resCount, evaluation.previewExtra)
  return {
    ok: added > 0,
    item: resItem,
    count: added,
    stack: createItemStack(resItem, added, evaluation.previewExtra),
    isUpgrade: false,
    isRecharge: false,
  }
}
