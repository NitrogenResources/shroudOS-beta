import { Registry } from '../registry.js'
import { loadBlockModel, extractBlockModelQuads, isSimpleBoxBlockModel } from '../blockbench.js'
import {
  isChestItem,
  hasChestContents,
  containerRetainsContents,
  isNestableContainerBlocked,
  getContainerSlotCount,
  isItemAllowedInContainer,
} from '../inventory.js'
import {
  CONTROL_DEFS,
  DEFAULT_CONTROLS,
  formatKeyLabel,
  CONTROLLER_ACTION_DEFS,
  DEFAULT_CONTROLLER_BINDINGS,
  formatControllerButtonLabel,
  getControllerBinding,
  normalizeControllerInput,
} from '../settings.js'
import {
  DESKTOP_PROGRAMS,
  PERK_DEFS,
  DISK_DEFS,
  getFloppyDiskDef,
  formatFloppyLabel,
  isDecryptPuzzleSolved,
  getDesktopFolders,
  searchDesktopEntries,
} from '../computer.js'
import {
  VHS_TAPE_DEFS,
  getVhsTapeDef,
  formatVhsTapeLabel,
} from '../vhs_tapes.js'
import { WALL_TEXT_INKS, WALL_TEXT_FONTS, chooseWallSpanForText } from '../wall_text.js'
import { ARCADE_GAMES, ARCADE_GAME_BY_ID, CRT_W, CRT_H } from '../arcade.js'
import { t, loadCreditsLines } from '../lang.js'
import { describeRecipeSubtitle, getWorkstationRecipesForTab } from '../crafting.js'
import { ModAPI } from '../mod_api.js'
import {
  FONT_5X7,
  mapCharToAsciiCell,
  buildGlyphFontMetrics,
  BARCODE_PATTERN,
  BARCODE_TOTAL_W,
  FloatBatch,
  C_BG, C_PANEL, C_PANEL_IN, C_GREEN, C_GREEN_DIM, C_GREEN_DARK,
  C_TEXT_DARK, C_WARN, C_PACK_BODY, C_PACK_DARK, C_PACK_FLAP,
  C_PACK_CAVITY, C_PACK_STITCH, C_PACK_BRASS,
  C_BIOS_BG, C_BIOS_GREEN, C_BIOS_DIM, C_BIOS_BRIGHT, C_BIOS_WARN,
  formatDuration, formatDateShort, formatClockTimestamp, formatElapsedAgo,
} from './shared.js'

export function installInventoryScreens(UIRendererClass) {
  class _Methods {
  renderInventoryScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, inventory, extraDefense = 0, state = null) {
    const invOverride = ModAPI.getScreenOverride('inventory')
    if (invOverride) {
      const handled = invOverride({
        ui: this,
        verts,
        texVerts,
        overlayVerts,
        cursorTexVerts,
        cursorOverlayVerts,
        width,
        height,
        inventory,
        extraDefense,
        state,
      })
      if (handled !== false) return
    }
    const showCreativeToggle = Boolean(state?.isCreative && state?.creativeCatalog)
    const catalogOpen = Boolean(showCreativeToggle && state.creativeCatalog.open)
    const slotSize = 52
    const gap = 6
    const hotbarCount = typeof inventory.getHotbarCount === 'function' ? inventory.getHotbarCount() : 9
    const packW = 564
    const flapW = 508
    const beltW = Math.min(width - 24, Math.max(584, hotbarCount * slotSize + (hotbarCount - 1) * gap + 56))
    const packOuterHalf = Math.max(packW / 2, beltW / 2)

    const sideCols = 5
    const sideRows = 5
    const sideGap = 6
    const sidePadX = 14
    const sideGapBetween = Math.max(10, Math.min(18, width - (packOuterHalf * 2 + 308 + 24)))
    const maxAvailSideW = width - 24 - packOuterHalf * 2 - sideGapBetween
    const sideSlot = catalogOpen
      ? Math.max(32, Math.min(46, Math.floor((Math.max(204, maxAvailSideW) - sidePadX * 2 - (sideCols - 1) * sideGap) / sideCols)))
      : 46
    const sideGridW = sideCols * sideSlot + (sideCols - 1) * sideGap
    const sideW = Math.min(Math.max(sideGridW + sidePadX * 2, 308), Math.max(sideGridW + sidePadX * 2, maxAvailSideW))
    const combinedW = catalogOpen ? packOuterHalf * 2 + sideGapBetween + sideW : packOuterHalf * 2
    const cx = catalogOpen
      ? Math.max(Math.ceil(packOuterHalf + 8), Math.floor((width - combinedW) / 2 + packOuterHalf))
      : Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const uiS = this.uiScale || 1
    const mx = this.mouseX / uiS
    const my = this.mouseY / uiS

    // Tactile Olive-Drab Waxed Canvas, Saddle-Brown Leather & Burnished Brass Palette
    const CANVAS_MAIN   = [0.27, 0.32, 0.20]
    const CANVAS_LIGHT  = [0.39, 0.45, 0.29]
    const CANVAS_DARK   = [0.17, 0.21, 0.13]
    const CANVAS_FLAP   = [0.32, 0.37, 0.23]
    const CANVAS_POCKET = [0.21, 0.25, 0.16]
    const CANVAS_WELL   = [0.10, 0.12, 0.07]
    const SLOT_BG       = [0.13, 0.15, 0.10]
    const SLOT_HOV      = [0.22, 0.26, 0.17]
    const SLOT_SEL      = [0.26, 0.24, 0.13]
    const LEATHER_MAIN  = [0.41, 0.25, 0.13]
    const LEATHER_LIGHT = [0.57, 0.37, 0.21]
    const LEATHER_DARK  = [0.21, 0.12, 0.06]
    const BRASS         = [0.80, 0.64, 0.28]
    const BRASS_HI      = [0.96, 0.83, 0.46]
    const BRASS_DARK    = [0.38, 0.28, 0.11]
    const STITCH        = [0.76, 0.68, 0.47]
    const INK_LIGHT     = [0.95, 0.91, 0.81]
    const INK_DIM       = [0.72, 0.68, 0.56]
    const AMBER         = [0.94, 0.68, 0.22]
    const EMERALD       = [0.36, 0.84, 0.48]
    const CRIMSON       = [0.90, 0.28, 0.22]

    // Helper: tiny circular brass rivet
    const drawRivet = (target, rx, ry, r = 3.0) => {
      this.pushDisc(target, rx, ry + 0.8, r + 0.8, 8, ...LEATHER_DARK, 0.85)
      this.pushDisc(target, rx, ry, r, 8, ...BRASS, 0.98)
      this.pushDisc(target, rx - r * 0.28, ry - r * 0.28, Math.max(1, r * 0.38), 6, ...BRASS_HI, 0.9)
    }

    // Helper: recessed canvas pocket slot (local to backpack so other screens stay untouched)
    const drawPackSlot = (x, y, size, stack, isSelected, hovered, placeholder = '') => {
      // Recessed outer stitch / rim
      const rimCol = isSelected ? BRASS_HI : hovered ? BRASS : [0.10, 0.12, 0.08]
      const rimSize = isSelected ? 2.5 : 2
      this.pushRect(verts, x - rimSize, y - rimSize, size + rimSize * 2, size + rimSize * 2, ...rimCol, 0.98)
      // Slot cavity background + inner top/left shadow
      const bg = isSelected ? SLOT_SEL : hovered ? SLOT_HOV : SLOT_BG
      this.pushRect(verts, x, y, size, size, ...bg, 0.97)
      this.pushRect(verts, x, y, size, 3, 0.03, 0.04, 0.02, 0.65)
      this.pushRect(verts, x, y, 2, size, 0.03, 0.04, 0.02, 0.50)
      this.pushRect(verts, x, y + size - 1, size, 1, ...CANVAS_LIGHT, hovered || isSelected ? 0.35 : 0.16)

      if (stack) {
        this.drawItemIcon(texVerts, overlayVerts, stack, x, y, size)
        const hasCharge = typeof stack.item?.maxCharge === 'number' && stack.item.maxCharge > 0
        const hasAmmo = typeof stack.item?.maxAmmo === 'number' && stack.item.maxAmmo > 0
        if (hasCharge && hasAmmo) {
          const curCharge = typeof stack.charge === 'number' ? stack.charge : stack.item.maxCharge
          const cRatio = Math.max(0, Math.min(1, curCharge / stack.item.maxCharge))
          const barW = size - 8
          const bx = x + 4
          const cby = y + size - 6
          this.pushRect(overlayVerts, bx, cby, barW, 3, 0.04, 0.05, 0.03, 0.95)
          const cFillW = Math.round(barW * cRatio)
          if (cFillW > 0) {
            const cFillCol = cRatio > 0.4 ? EMERALD : cRatio > 0.15 ? AMBER : CRIMSON
            this.pushRect(overlayVerts, bx, cby, cFillW, 3, ...cFillCol, 0.98)
          }
          if (stack.active && curCharge > 0) {
            this.pushText(overlayVerts, t('form.ui.hud.slot_on'), x + size - 16, y + 4, 1, ...EMERALD)
          }
          const curAmmo = typeof stack.ammo === 'number' ? Math.max(0, Math.min(stack.item.maxAmmo, stack.ammo)) : 0
          const aRatio = curAmmo / stack.item.maxAmmo
          const aby = y + size - 10
          this.pushRect(overlayVerts, bx, aby, barW, 3, 0.04, 0.05, 0.03, 0.95)
          const aFillW = Math.round(barW * aRatio)
          if (aFillW > 0) {
            const aFillCol = aRatio > 0.35 ? BRASS_HI : CRIMSON
            this.pushRect(overlayVerts, bx, aby, aFillW, 3, ...aFillCol, 0.98)
          }
          const ammoCol = curAmmo > 0 ? BRASS_HI : CRIMSON
          this.pushText(overlayVerts, String(curAmmo), x + size - (curAmmo >= 10 ? 18 : 11), y + size - 22, 1.2, ...ammoCol)
        } else if (hasCharge) {
          const curCharge = typeof stack.charge === 'number' ? stack.charge : stack.item.maxCharge
          const ratio = Math.max(0, Math.min(1, curCharge / stack.item.maxCharge))
          const barW = size - 8
          const bx = x + 4
          const by = y + size - 7
          this.pushRect(overlayVerts, bx, by, barW, 4, 0.04, 0.05, 0.03, 0.95)
          const fillW = Math.round(barW * ratio)
          if (fillW > 0) {
            const fillCol = ratio > 0.4 ? EMERALD : ratio > 0.15 ? AMBER : CRIMSON
            this.pushRect(overlayVerts, bx, by, fillW, 4, ...fillCol, 0.98)
          }
          if (stack.active && curCharge > 0) {
            this.pushText(overlayVerts, t('form.ui.hud.slot_on'), x + size - 16, y + 4, 1, ...EMERALD)
          }
        } else if (hasAmmo) {
          const curAmmo = typeof stack.ammo === 'number' ? Math.max(0, Math.min(stack.item.maxAmmo, stack.ammo)) : 0
          const ratio = curAmmo / stack.item.maxAmmo
          const barW = size - 8
          const bx = x + 4
          const by = y + size - 7
          this.pushRect(overlayVerts, bx, by, barW, 4, 0.04, 0.05, 0.03, 0.95)
          const fillW = Math.round(barW * ratio)
          if (fillW > 0) {
            const fillCol = ratio > 0.35 ? BRASS_HI : CRIMSON
            this.pushRect(overlayVerts, bx, by, fillW, 4, ...fillCol, 0.98)
          }
          const ammoCol = curAmmo > 0 ? BRASS_HI : CRIMSON
          this.pushText(overlayVerts, String(curAmmo), x + size - (curAmmo >= 10 ? 18 : 11), y + size - 19, 1.2, ...ammoCol)
        } else if (stack.item?.id === 'floppy_disk') {
          const isDec = Boolean(stack.decrypted)
          const tag = isDec ? 'D' : 'E'
          const col = isDec ? EMERALD : BRASS_HI
          this.pushRect(overlayVerts, x + size - 14, y + 3, 11, 11, 0.06, 0.07, 0.04, 0.92)
          this.pushText(overlayVerts, tag, x + size - 11, y + 5, 1.0, ...col)
          if (typeof stack.diskId === 'number') {
            this.pushText(overlayVerts, `#${stack.diskId + 1}`, x + 3, y + 4, 1.0, ...col)
          }
        } else if (stack.item?.id === 'vhs_tape') {
          const isWatched = Boolean(stack.watched)
          const tag = isWatched ? 'L' : 'U'
          const col = isWatched ? EMERALD : AMBER
          this.pushRect(overlayVerts, x + size - 14, y + 3, 11, 11, 0.06, 0.07, 0.04, 0.92)
          this.pushText(overlayVerts, tag, x + size - 11, y + 5, 1.0, ...col)
          if (typeof stack.tapeId === 'number') {
            this.pushText(overlayVerts, `T${stack.tapeId + 1}`, x + 3, y + 4, 1.0, ...col)
          }
        }
      } else if (placeholder) {
        this.pushTextCenteredFit(overlayVerts, placeholder, x + size / 2, y + size / 2 - 5, size - 6, 1.35, ...INK_DIM, 0.72, true, 0.9)
      }
    }

    // Subtle dark backdrop (no CRT scanlines)
    this.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.02, 0.72)

    const handleH = 22
    const flapH = 52
    const bodyH = 248
    const strapGap = 18
    const beltH = 84
    const totalH = handleH + flapH + bodyH + strapGap + beltH

    const topY = Math.max(14, Math.floor(cy - totalH / 2))
    const px = Math.floor(cx - packW / 2)
    const flapX = Math.floor(cx - flapW / 2)
    const flapY = topY + handleH
    const bodyY = flapY + flapH
    const beltX = Math.floor(cx - beltW / 2)
    const beltY = bodyY + bodyH + strapGap

    const sideX = Math.min(width - sideW - 8, Math.floor(cx + packOuterHalf + sideGapBetween))
    const sideY = topY
    const sideH = beltY + beltH - topY

    this.inventoryBounds = catalogOpen
      ? {
          x: Math.min(beltX, sideX),
          y: topY,
          w: Math.max(beltX + beltW, sideX + sideW) - Math.min(beltX, sideX),
          h: sideH,
        }
      : { x: beltX, y: topY, w: beltW, h: sideH }
    this._creativeSearchBounds = null

    // Track hovered item details for popup tooltip & chest contents preview
    let hoveredStack = null
    let hoveredEmptyLabel = null
    let hoveredEmptyHint = null
    let hoveredChestStack = null

    // 1. Top Leather Carry Handle & Padded Shoulder Strap Anchors
    const handleW = 122
    const handleX = Math.floor(cx - handleW / 2)
    // Soft drop shadow behind handle
    this.pushRect(verts, handleX + 4, topY + 4, handleW, handleH, 0.0, 0.0, 0.0, 0.42)
    // Outer leather arch bar
    this.pushRect(verts, handleX, topY, handleW, handleH, ...LEATHER_MAIN, 0.99)
    this.pushRect(verts, handleX, topY, handleW, 3, ...LEATHER_LIGHT, 0.8)
    this.pushOutline(verts, handleX, topY, handleW, handleH, 2, ...LEATHER_DARK, 0.96)
    // Handle cutout opening
    this.pushRect(verts, handleX + 20, topY + 8, handleW - 40, handleH - 8, 0.03, 0.03, 0.02, 0.92)
    this.pushOutline(verts, handleX + 20, topY + 8, handleW - 40, handleH - 8, 1, ...LEATHER_DARK, 0.95)
    // Rivets at handle mounts
    drawRivet(verts, handleX + 10, topY + 11, 2.8)
    drawRivet(verts, handleX + handleW - 10, topY + 11, 2.8)

    // Twin padded shoulder strap anchors with brass D-ring bars
    for (const sx of [cx - 216, cx + 158]) {
      this.pushRect(verts, sx + 3, topY + 5, 58, handleH - 3, 0.0, 0.0, 0.0, 0.4)
      this.pushRect(verts, sx, topY + 2, 58, handleH - 2, ...LEATHER_MAIN, 0.99)
      this.pushRect(verts, sx, topY + 2, 58, 3, ...LEATHER_LIGHT, 0.72)
      this.pushOutline(verts, sx, topY + 2, 58, handleH - 2, 2, ...LEATHER_DARK, 0.95)
      // Brass buckle bar
      this.pushRect(verts, sx + 10, topY + 8, 38, 7, ...BRASS_DARK, 0.96)
      this.pushRect(verts, sx + 12, topY + 9, 34, 4, ...BRASS, 0.98)
      this.pushRect(verts, sx + 12, topY + 9, 34, 1.5, ...BRASS_HI, 0.85)
    }

    // 2. Main Canvas Backpack Body Shadow + Side Expansion Gussets + Compression Straps
    this.pushRect(verts, px + 7, bodyY + 8, packW, bodyH, 0.0, 0.0, 0.0, 0.50)
    for (const isRight of [false, true]) {
      const gx = isRight ? px + packW - 3 : px - 11
      this.pushRect(verts, gx, bodyY + 22, 14, bodyH - 42, ...CANVAS_DARK, 0.98)
      this.pushOutline(verts, gx, bodyY + 22, 14, bodyH - 42, 2, 0.07, 0.08, 0.05, 0.95)
      // Leather side compression straps with brass keepers
      for (const sy of [bodyY + 66, bodyY + bodyH - 86]) {
        this.pushRect(verts, gx - 2, sy, 18, 14, ...LEATHER_MAIN, 0.99)
        this.pushOutline(verts, gx - 2, sy, 18, 14, 1, ...LEATHER_DARK, 0.95)
        this.pushRect(verts, gx + (isRight ? 6 : 3), sy + 2, 6, 10, ...BRASS, 0.95)
      }
    }

    // 3. Opened Top Flap (flipped back olive canvas lid)
    this.pushRect(verts, flapX + 5, flapY + 6, flapW, flapH, 0.0, 0.0, 0.0, 0.44)
    this.pushRect(verts, flapX, flapY, flapW, flapH, ...CANVAS_FLAP, 0.99)
    // Subtle woven canvas texture bands across lid
    for (let fy = flapY + 4; fy < flapY + flapH - 4; fy += 8) {
      const hi = ((fy - flapY) / 8) % 2 === 0
      this.pushRect(verts, flapX + 2, fy, flapW - 4, 3, ...(hi ? CANVAS_LIGHT : CANVAS_DARK), hi ? 0.14 : 0.14)
    }
    this.pushRect(verts, flapX, flapY, flapW, 3, ...CANVAS_LIGHT, 0.72)
    this.pushOutline(verts, flapX, flapY, flapW, flapH, 2, ...CANVAS_DARK, 0.96)
    // Saddle-stitched seam around opened flap
    for (let sx = flapX + 12; sx < flapX + flapW - 14; sx += 12) {
      this.pushRect(verts, sx, flapY + 5, 6, 1.5, ...STITCH, 0.75)
    }

    // Embossed leather brand patch centered on flap
    const patchW = 204
    const patchH = 26
    const patchX = cx - Math.floor(patchW / 2)
    const patchY = flapY + 6
    this.pushRect(verts, patchX, patchY, patchW, patchH, ...LEATHER_DARK, 0.98)
    this.pushRect(verts, patchX + 1, patchY + 1, patchW - 2, patchH - 2, ...LEATHER_MAIN, 0.99)
    this.pushRect(verts, patchX + 2, patchY + 2, patchW - 4, 2, ...LEATHER_LIGHT, 0.55)
    this.pushOutline(verts, patchX, patchY, patchW, patchH, 1.5, ...LEATHER_DARK, 0.98)
    drawRivet(verts, patchX + 9, patchY + 13, 2.3)
    drawRivet(verts, patchX + patchW - 9, patchY + 13, 2.3)
    this.pushTextCenteredFit(verts, t('form.ui.inventory.title'), cx, patchY + 7, patchW - 36, 1.7, ...INK_LIGHT, 1.0, true, 1.0)

    // Creative-only riveted leather & brass toggle button on right flap
    if (showCreativeToggle) {
      const catBtnW = 104
      const catBtnH = 24
      const catBtnX = flapX + flapW - catBtnW - 14
      const catBtnY = flapY + 7
      const catBtnHov = this.isHovered(catBtnX, catBtnY, catBtnW, catBtnH)
      this.pushRect(verts, catBtnX + 2, catBtnY + 2, catBtnW, catBtnH, 0.0, 0.0, 0.0, 0.36)
      this.pushRect(
        verts,
        catBtnX,
        catBtnY,
        catBtnW,
        catBtnH,
        ...(catalogOpen ? [0.56, 0.41, 0.16] : catBtnHov ? LEATHER_LIGHT : LEATHER_MAIN),
        0.99
      )
      this.pushRect(verts, catBtnX + 1, catBtnY + 1, catBtnW - 2, 2, ...(catalogOpen ? BRASS_HI : LEATHER_LIGHT), 0.65)
      this.pushOutline(verts, catBtnX, catBtnY, catBtnW, catBtnH, 1.5, ...(catalogOpen || catBtnHov ? BRASS_HI : BRASS), 0.98)
      drawRivet(verts, catBtnX + 7, catBtnY + 12, 1.8)
      drawRivet(verts, catBtnX + catBtnW - 7, catBtnY + 12, 1.8)
      const btnLabel = catalogOpen ? t('form.ui.creative.toggle_close') : t('form.ui.creative.toggle_open')
      this.pushTextCenteredFit(verts, btnLabel, catBtnX + catBtnW / 2, catBtnY + 7, catBtnW - 22, 1.2, ...(catalogOpen ? INK_LIGHT : BRASS_HI), 1.0, true, 0.95)
      this.clickTargets.push({
        x: catBtnX,
        y: catBtnY,
        w: catBtnW,
        h: catBtnH,
        onClick: () => state.onToggleCreativeCatalog?.(),
      })
    }

    // Subtle hint line under the leather patch
    const invKey = this.getKeyLabel(state, 'inventory', true)
    const invBackKey = this.getKeyLabel(state, 'sneak', true)
    const invAltKey = this.getKeyLabel(state, 'use', true)
    const flapHint = inventory.heldStack
      ? inventory.heldStack.item.id === 'battery'
        ? t('form.ui.inventory.held_battery', { count: inventory.heldStack.count })
        : t('form.ui.inventory.held_item', { name: this.getStackDisplayName(inventory.heldStack), count: inventory.heldStack.count })
      : state?.inputDevice === 'controller'
        ? t('form.ui.inventory.hint_controller', { key: invKey, back: invBackKey, alt: invAltKey })
        : t('form.ui.inventory.hint', { key: invKey })
    this.pushTextCenteredFit(
      verts,
      flapHint,
      cx,
      flapY + 35,
      flapW - 140,
      1.2,
      ...(inventory.heldStack ? BRASS_HI : INK_DIM),
      0.95,
      true,
      0.9
    )

    // 4. Main Olive-Drab Waxed Canvas Body
    this.pushRect(verts, px, bodyY, packW, bodyH, ...CANVAS_MAIN, 0.99)
    // Subtle cross-weave canvas grain bands
    for (let gy = bodyY + 4; gy < bodyY + bodyH - 4; gy += 10) {
      const hi = ((gy - bodyY) / 10) % 2 === 0
      this.pushRect(verts, px + 3, gy, packW - 6, 4, ...(hi ? CANVAS_LIGHT : CANVAS_DARK), hi ? 0.08 : 0.12)
    }
    this.pushRect(verts, px, bodyY, packW, 3, ...CANVAS_LIGHT, 0.52)
    this.pushRect(verts, px, bodyY + bodyH - 4, packW, 4, ...CANVAS_DARK, 0.94)
    this.pushOutline(verts, px, bodyY, packW, bodyH, 2.5, 0.07, 0.09, 0.05, 0.98)
    // Warm saddle-stitch border around pack face
    for (let sx = px + 14; sx < px + packW - 16; sx += 14) {
      this.pushRect(verts, sx, bodyY + 6, 7, 1.5, ...STITCH, 0.68)
      this.pushRect(verts, sx, bodyY + bodyH - 8, 7, 1.5, ...STITCH, 0.68)
    }

    // Twin unclipped leather lid straps draping over top edge of body with brass buckles
    for (const bx of [flapX + 26, flapX + flapW - 52]) {
      this.pushRect(verts, bx + 2, flapY + flapH - 12, 26, 26, 0.0, 0.0, 0.0, 0.35)
      this.pushRect(verts, bx, flapY + flapH - 14, 26, 26, ...LEATHER_MAIN, 0.99)
      this.pushOutline(verts, bx, flapY + flapH - 14, 26, 26, 1.5, ...LEATHER_DARK, 0.96)
      // Brass buckle frame
      this.pushRect(verts, bx + 3, flapY + flapH - 4, 20, 12, ...BRASS_DARK, 0.98)
      this.pushOutline(verts, bx + 3, flapY + flapH - 4, 20, 12, 2, ...BRASS, 0.98)
      this.pushRect(verts, bx + 12, flapY + flapH - 3, 2, 10, ...BRASS_HI, 0.95)
      drawRivet(verts, bx + 13, flapY + flapH - 9, 2.1)
    }

    // 4A. Left Side Armor Pouch (2x2 Armor + Brass-Bezel Defense Meter)
    const lpX = px + 16
    const lpY = bodyY + 14
    const lpW = 136
    const lpH = bodyH - 28
    this.pushRect(verts, lpX + 2, lpY + 3, lpW, lpH, 0.0, 0.0, 0.0, 0.32)
    this.pushRect(verts, lpX, lpY, lpW, lpH, ...CANVAS_POCKET, 0.98)
    this.pushOutline(verts, lpX, lpY, lpW, lpH, 2, ...CANVAS_DARK, 0.96)
    // Leather header strip on armor pouch
    this.pushRect(verts, lpX + 2, lpY + 2, lpW - 4, 24, ...LEATHER_DARK, 0.98)
    this.pushRect(verts, lpX + 3, lpY + 3, lpW - 6, 21, ...LEATHER_MAIN, 0.98)
    this.pushRect(verts, lpX + 3, lpY + 3, lpW - 6, 2, ...LEATHER_LIGHT, 0.45)
    this.pushTextCenteredFit(verts, t('form.ui.inventory.armor'), lpX + lpW / 2, lpY + 8, lpW - 18, 1.5, ...INK_LIGHT, 1.0, true, 0.95)
    drawRivet(verts, lpX + 9, lpY + 13, 2.0)
    drawRivet(verts, lpX + lpW - 9, lpY + 13, 2.0)

    const armorLabels = [
      t('form.ui.inventory.slot_helm'),
      t('form.ui.inventory.slot_chest'),
      t('form.ui.inventory.slot_legs'),
      t('form.ui.inventory.slot_boot'),
    ]
    const armorGridX = lpX + 13
    const armorGridY = lpY + 36
    for (let a = 0; a < 4; a++) {
      const col = a % 2
      const row = Math.floor(a / 2)
      const ax = armorGridX + col * (slotSize + gap)
      const ay = armorGridY + row * (slotSize + gap)
      const hovered = this.isHovered(ax, ay, slotSize, slotSize)
      const stack = inventory.armor[a]
      if (hovered && stack) hoveredStack = stack
      drawPackSlot(ax, ay, slotSize, stack, false, hovered, armorLabels[a])
      this.clickTargets.push({ x: ax, y: ay, w: slotSize, h: slotSize, onClick: (btn, opts) => inventory.clickArmorSlot(a, btn, opts) })
    }

    const defense = Math.min(20, inventory.getTotalDefense() + extraDefense)
    this.pushTextCenteredFit(verts, t('form.ui.inventory.def', { defense }), lpX + lpW / 2, lpY + 162, lpW - 16, 1.35, ...INK_LIGHT, 1.0, true, 0.9)
    const meterW = 108
    const meterX = lpX + Math.floor((lpW - meterW) / 2)
    const meterY = lpY + 182
    this.pushRect(verts, meterX, meterY, meterW, 13, ...CANVAS_WELL, 0.98)
    this.pushOutline(verts, meterX, meterY, meterW, 13, 1.5, ...BRASS_DARK, 0.95)
    const defFillW = Math.floor(((meterW - 4) * Math.min(20, defense)) / 20)
    if (defFillW > 0) {
      const defCol = defense >= 14 ? EMERALD : defense >= 7 ? BRASS : [0.64, 0.72, 0.44]
      this.pushRect(verts, meterX + 2, meterY + 2, defFillW, 9, ...defCol, 0.94)
      this.pushRect(verts, meterX + 2, meterY + 2, defFillW, 3, 1.0, 1.0, 1.0, 0.2)
    }
    for (let seg = 1; seg < 4; seg++) {
      this.pushRect(verts, meterX + Math.floor((meterW * seg) / 4), meterY + 2, 1, 9, 0.05, 0.06, 0.04, 0.6)
    }

    // 4B. Center Unzipped Main Compartment (4x3 = 12 Slots)
    const compX = px + 164
    const compY = bodyY + 14
    const compW = 276
    const compH = bodyH - 28
    this.pushRect(verts, compX, compY, compW, compH, ...CANVAS_POCKET, 0.98)
    this.pushOutline(verts, compX, compY, compW, compH, 2, ...CANVAS_DARK, 0.96)

    const usedSlots = inventory.getBackpackUsedCount()
    const totalBackpack = inventory.slots.length - 9
    const countCol = usedSlots >= totalBackpack ? CRIMSON : usedSlots >= totalBackpack - 2 ? AMBER : INK_LIGHT
    this.pushTextFit(verts, t('form.ui.inventory.main_pack'), compX + 12, compY + 8, compW - 84, 1.45, ...INK_LIGHT, 1.0, true, 0.95)
    // Recessed brass count badge
    this.pushRect(verts, compX + compW - 62, compY + 5, 52, 17, ...CANVAS_WELL, 0.95)
    this.pushOutline(verts, compX + compW - 62, compY + 5, 52, 17, 1, ...BRASS_DARK, 0.9)
    this.pushTextCenteredFit(verts, `${String(usedSlots).padStart(2, '0')}/${totalBackpack}`, compX + compW - 36, compY + 8, 44, 1.25, ...countCol, 1.0, true, 0.9)

    const cavX = compX + 11
    const cavY = compY + 27
    const cavW = 254
    const cavH = 182
    this.pushRect(verts, cavX, cavY, cavW, cavH, ...CANVAS_WELL, 0.99)
    // Subtle dark lining shadow inside open compartment
    this.pushRect(verts, cavX + 2, cavY + 2, cavW - 4, 5, 0.02, 0.03, 0.01, 0.6)
    this.pushRect(verts, cavX + 2, cavY + 2, 4, cavH - 4, 0.02, 0.03, 0.01, 0.45)
    this.pushOutline(verts, cavX, cavY, cavW, cavH, 2, ...LEATHER_DARK, 0.95)

    // Interlocking brass zipper teeth lining top, left, and right of compartment opening
    for (let zx = cavX + 6; zx < cavX + cavW - 6; zx += 8) {
      this.pushRect(verts, zx, cavY - 2, 4, 3, ...BRASS, 0.88)
      this.pushRect(verts, zx + 4, cavY, 3, 2, ...BRASS_DARK, 0.88)
    }
    for (let zy = cavY + 6; zy < cavY + cavH - 8; zy += 8) {
      this.pushRect(verts, cavX - 2, zy, 3, 4, ...BRASS, 0.85)
      this.pushRect(verts, cavX + cavW - 1, zy, 3, 4, ...BRASS, 0.85)
    }
    // Brass zipper slider + saddle-leather pull tab at bottom-right
    this.pushRect(verts, cavX + cavW - 16, cavY + cavH - 6, 13, 8, ...BRASS, 0.98)
    this.pushRect(verts, cavX + cavW - 15, cavY + cavH - 5, 11, 2, ...BRASS_HI, 0.85)
    this.pushRect(verts, cavX + cavW - 13, cavY + cavH + 2, 7, 10, ...LEATHER_MAIN, 0.98)
    this.pushOutline(verts, cavX + cavW - 13, cavY + cavH + 2, 7, 10, 1, ...LEATHER_DARK, 0.95)

    const gridW = 4 * slotSize + 3 * gap
    const gridH = 3 * slotSize + 2 * gap
    const gridStartX = cavX + Math.floor((cavW - gridW) / 2)
    const gridStartY = cavY + Math.floor((cavH - gridH) / 2)

    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 4; col++) {
        const slotIndex = 9 + row * 4 + col
        const sx = gridStartX + col * (slotSize + gap)
        const sy = gridStartY + row * (slotSize + gap)
        const hovered = this.isHovered(sx, sy, slotSize, slotSize)
        const stack = inventory.slots[slotIndex]
        if (hovered && stack) {
          hoveredStack = stack
          if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
        }

        drawPackSlot(sx, sy, slotSize, stack, false, hovered)
        this.clickTargets.push({ x: sx, y: sy, w: slotSize, h: slotSize, onClick: (btn, opts) => inventory.clickSlot(slotIndex, btn, opts) })
      }
    }

    // 4C. Right Utility Pouch (Extensible Special Item Slots) & Capacity Readouts
    const rpX = px + 452
    const rpY = bodyY + 14
    const rpW = 96
    const rpH = bodyH - 28
    this.pushRect(verts, rpX + 2, rpY + 3, rpW, rpH, 0.0, 0.0, 0.0, 0.32)
    this.pushRect(verts, rpX, rpY, rpW, rpH, ...CANVAS_POCKET, 0.98)
    this.pushOutline(verts, rpX, rpY, rpW, rpH, 2, ...CANVAS_DARK, 0.96)
    // Leather top trim band on utility pouch
    this.pushRect(verts, rpX + 2, rpY + 2, rpW - 4, 24, ...LEATHER_DARK, 0.98)
    this.pushRect(verts, rpX + 3, rpY + 3, rpW - 6, 21, ...LEATHER_MAIN, 0.98)
    this.pushRect(verts, rpX + 3, rpY + 3, rpW - 6, 2, ...LEATHER_LIGHT, 0.45)
    this.pushTextCenteredFit(verts, t('form.ui.inventory.utility'), rpX + rpW / 2, rpY + 8, rpW - 14, 1.35, ...BRASS_HI, 1.0, true, 0.95)

    const uDefs = Array.isArray(inventory.utilitySlots) ? inventory.utilitySlots : []
    const uCount = uDefs.length
    if (uCount <= 1) {
      for (let u = 0; u < uCount; u++) {
        const uDef = uDefs[u]
        const ux = rpX + Math.floor((rpW - slotSize) / 2)
        const uy = rpY + 34
        const hovered = this.isHovered(ux, uy, slotSize, slotSize)
        const uStack = inventory.utility?.[u] || null
        if (hovered) {
          if (uStack) hoveredStack = uStack
          else {
            const expectedItem = Registry.getItem(uDef.itemId)
            hoveredEmptyLabel = expectedItem ? expectedItem.name : t(uDef.labelKey)
            hoveredEmptyHint = t('form.ui.inventory.utility_empty_hint')
          }
        }
        drawPackSlot(ux, uy, slotSize, uStack, false, hovered, t(uDef.labelKey))
        drawRivet(verts, ux - 2, uy - 2, 2.5)
        drawRivet(verts, ux + slotSize + 2, uy - 2, 2.5)
        drawRivet(verts, ux - 2, uy + slotSize + 2, 2.5)
        drawRivet(verts, ux + slotSize + 2, uy + slotSize + 2, 2.5)
        this.clickTargets.push({ x: ux, y: uy, w: slotSize, h: slotSize, onClick: (btn, opts) => inventory.clickUtilitySlot(u, btn, opts) })
      }
      // Leather MOLLE webbing strap below single utility slot
      const my2 = rpY + 98
      this.pushRect(verts, rpX + 10, my2, rpW - 20, 14, ...LEATHER_MAIN, 0.98)
      this.pushOutline(verts, rpX + 10, my2, rpW - 20, 14, 1, ...LEATHER_DARK, 0.95)
      this.pushRect(verts, rpX + Math.floor(rpW / 2) - 1, my2 + 2, 2, 10, ...BRASS, 0.9)
      drawRivet(verts, rpX + 16, my2 + 7, 1.8)
      drawRivet(verts, rpX + rpW - 16, my2 + 7, 1.8)
    } else {
      const cols = uCount >= 3 ? 2 : 1
      const uSlotSize = cols === 2 ? 34 : 40
      const uGap = cols === 2 ? 6 : 8
      const totalW = cols * uSlotSize + (cols - 1) * uGap
      const startX = rpX + Math.floor((rpW - totalW) / 2)
      const startY = rpY + 30
      for (let u = 0; u < uCount; u++) {
        const uDef = uDefs[u]
        const col = u % cols
        const row = Math.floor(u / cols)
        const ux = startX + col * (uSlotSize + uGap)
        const uy = startY + row * (uSlotSize + uGap)
        const hovered = this.isHovered(ux, uy, uSlotSize, uSlotSize)
        const uStack = inventory.utility?.[u] || null
        if (hovered) {
          if (uStack) hoveredStack = uStack
          else {
            const expectedItem = Registry.getItem(uDef.itemId)
            hoveredEmptyLabel = expectedItem ? expectedItem.name : t(uDef.labelKey)
            hoveredEmptyHint = t('form.ui.inventory.utility_empty_hint')
          }
        }
        drawPackSlot(ux, uy, uSlotSize, uStack, false, hovered, t(uDef.labelKey))
        drawRivet(verts, ux - 1.5, uy - 1.5, 2.0)
        drawRivet(verts, ux + uSlotSize + 1.5, uy - 1.5, 2.0)
        drawRivet(verts, ux - 1.5, uy + uSlotSize + 1.5, 2.0)
        drawRivet(verts, ux + uSlotSize + 1.5, uy + uSlotSize + 1.5, 2.0)
        this.clickTargets.push({ x: ux, y: uy, w: uSlotSize, h: uSlotSize, onClick: (btn, opts) => inventory.clickUtilitySlot(u, btn, opts) })
      }
    }

    // Stitched divider line + embossed pack capacity readouts
    this.pushRect(verts, rpX + 10, rpY + 125, rpW - 20, 2, ...STITCH, 0.45)
    this.pushTextFit(verts, t('form.ui.inventory.pack_count', { count: totalBackpack }), rpX + 10, rpY + 138, rpW - 18, 1.35, ...INK_DIM, 1.0, true, 0.9)
    this.pushTextFit(verts, t('form.ui.inventory.belt_count', { count: String(hotbarCount).padStart(2, '0') }), rpX + 10, rpY + 158, rpW - 18, 1.35, ...INK_DIM, 1.0, true, 0.9)
    const freeSlots = Math.max(0, totalBackpack - usedSlots)
    this.pushTextFit(
      verts,
      freeSlots === 0 ? t('form.ui.inventory.full') : t('form.ui.inventory.free', { count: String(freeSlots).padStart(2, '0') }),
      rpX + 10,
      rpY + 178,
      rpW - 18,
      1.35,
      ...(freeSlots === 0 ? CRIMSON : EMERALD),
      1.0,
      true,
      0.9
    )

    // 5. Twin Saddle-Leather Belt-Loop Straps connecting Pack to Waist Belt
    for (const sx of [cx - 166, cx + 140]) {
      this.pushRect(verts, sx + 2, bodyY + bodyH - 2, 26, strapGap + 4, 0.0, 0.0, 0.0, 0.36)
      this.pushRect(verts, sx, bodyY + bodyH - 2, 26, strapGap + 4, ...LEATHER_MAIN, 0.99)
      this.pushOutline(verts, sx, bodyY + bodyH - 2, 26, strapGap + 4, 1.5, ...LEATHER_DARK, 0.96)
      this.pushRect(verts, sx + 4, bodyY + bodyH + 6, 18, 4, ...BRASS, 0.94)
      drawRivet(verts, sx + 13, bodyY + bodyH + 1, 1.9)
      drawRivet(verts, sx + 13, bodyY + bodyH + strapGap - 1, 1.9)
    }

    // 6. Waist Belt / Hotbar Dock (9 Slots or 10 Slots with Controller)
    this.pushRect(verts, beltX + 6, beltY + 7, beltW, beltH, 0.0, 0.0, 0.0, 0.48)
    this.pushRect(verts, beltX, beltY, beltW, beltH, ...CANVAS_MAIN, 0.99)
    // Heavy webbed canvas belt horizontal stripes
    this.pushRect(verts, beltX + 2, beltY + 2, beltW - 4, 18, ...CANVAS_DARK, 0.55)
    this.pushRect(verts, beltX + 2, beltY + beltH - 4, beltW - 4, 3, ...CANVAS_DARK, 0.85)
    this.pushRect(verts, beltX, beltY, beltW, 2, ...CANVAS_LIGHT, 0.55)
    this.pushOutline(verts, beltX, beltY, beltW, beltH, 2.5, 0.07, 0.09, 0.05, 0.98)

    // Leather buckle end-caps with brass keepers
    for (const capX of [beltX + 5, beltX + beltW - 21]) {
      this.pushRect(verts, capX, beltY + 18, 16, beltH - 36, ...LEATHER_MAIN, 0.99)
      this.pushOutline(verts, capX, beltY + 18, 16, beltH - 36, 1.5, ...LEATHER_DARK, 0.95)
      this.pushRect(verts, capX + 3, beltY + 26, 10, beltH - 52, ...BRASS_DARK, 0.95)
      this.pushOutline(verts, capX + 3, beltY + 26, 10, beltH - 52, 1.5, ...BRASS, 0.95)
    }

    const beltSlotSize = hotbarCount > 9 ? Math.min(slotSize, Math.floor((beltW - 64 - (hotbarCount - 1) * gap) / hotbarCount)) : slotSize
    const barW = hotbarCount * beltSlotSize + (hotbarCount - 1) * gap
    const barX = Math.floor(cx - barW / 2)
    const barY = beltY + 24
    const beltTitleKey = hotbarCount > 9 ? 'form.ui.inventory.waist_belt_ctrl' : 'form.ui.inventory.waist_belt'
    this.pushTextFit(verts, t(beltTitleKey), barX, beltY + 6, barW, 1.25, ...INK_DIM, 1.0, true, 0.9)

    for (let col = 0; col < hotbarCount; col++) {
      const sx = barX + col * (beltSlotSize + gap)
      const isCtrlSlot = col === 9
      const hovered = this.isHovered(sx, barY, beltSlotSize, beltSlotSize)
      const stack = typeof inventory.getHotbarStack === 'function' ? inventory.getHotbarStack(col) : inventory.slots[col]
      if (hovered && stack) {
        hoveredStack = stack
        if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
      }

      if (isCtrlSlot) {
        this.pushRect(verts, sx - 2, barY - 2, beltSlotSize + 4, beltSlotSize + 4, 0.14, 0.28, 0.30, 0.95)
      }
      drawPackSlot(sx, barY, beltSlotSize, stack, col === inventory.selectedHotbar, hovered)
      this.pushText(
        overlayVerts,
        isCtrlSlot ? '0' : String(col + 1),
        sx + 4,
        barY + 4,
        1,
        ...(isCtrlSlot ? [0.46, 0.92, 0.88] : col === inventory.selectedHotbar ? BRASS_HI : INK_DIM)
      )
      if (!isCtrlSlot) {
        this.clickTargets.push({ x: sx, y: barY, w: beltSlotSize, h: beltSlotSize, onClick: (btn, opts) => inventory.clickSlot(col, btn, opts) })
      }
    }

    // 6B. Creative-Only Side Panel Catalog (Matching Olive-Drab Canvas, Leather & Brass)
    if (catalogOpen) {
      const catState = state.creativeCatalog
      const catData = state.creativeCatalogData || { byCategory: { blocks: [], props: [], gear: [], items: [], unbreak: [] }, all: [] }
      const rawQuery = String(catState.searchQuery || '').trim().toLowerCase()
      const isSearching = rawQuery.length > 0
      const activeCat = (catState.category === 'props' || catState.category === 'gear' || catState.category === 'items' || catState.category === 'unbreak')
        ? catState.category
        : 'blocks'
      const sourceList = isSearching
        ? catData.all.filter((e) => e.searchKey.includes(rawQuery))
        : (catData.byCategory[activeCat] || [])
      const perPage = sideCols * sideRows
      const totalPages = Math.max(1, Math.ceil(sourceList.length / perPage))
      const maxPage = totalPages - 1
      catState.maxPage = maxPage
      if (catState.page > maxPage) catState.page = maxPage
      if (catState.page < 0) catState.page = 0
      const curPage = catState.page
      const pageEntries = sourceList.slice(curPage * perPage, (curPage + 1) * perPage)

      // Outer drop shadow + canvas panel body
      this.pushRect(verts, sideX + 6, sideY + 7, sideW, sideH, 0.0, 0.0, 0.0, 0.50)
      this.pushRect(verts, sideX, sideY, sideW, sideH, ...CANVAS_MAIN, 0.99)
      for (let gy = sideY + 4; gy < sideY + sideH - 4; gy += 10) {
        const hi = ((gy - sideY) / 10) % 2 === 0
        this.pushRect(verts, sideX + 3, gy, sideW - 6, 4, ...(hi ? CANVAS_LIGHT : CANVAS_DARK), hi ? 0.08 : 0.12)
      }
      this.pushRect(verts, sideX, sideY, sideW, 3, ...CANVAS_LIGHT, 0.62)
      this.pushRect(verts, sideX, sideY + sideH - 4, sideW, 4, ...CANVAS_DARK, 0.94)
      this.pushOutline(verts, sideX, sideY, sideW, sideH, 2.5, 0.07, 0.09, 0.05, 0.98)
      for (let sx = sideX + 14; sx < sideX + sideW - 16; sx += 14) {
        this.pushRect(verts, sx, sideY + 6, 7, 1.5, ...STITCH, 0.62)
        this.pushRect(verts, sx, sideY + sideH - 8, 7, 1.5, ...STITCH, 0.62)
      }

      // Leather header nameplate + item count badge
      const shX = sideX + sidePadX
      const shW = sideW - sidePadX * 2
      const shY = sideY + 12
      const shH = 26
      this.pushRect(verts, shX, shY, shW, shH, ...LEATHER_DARK, 0.98)
      this.pushRect(verts, shX + 1, shY + 1, shW - 2, shH - 2, ...LEATHER_MAIN, 0.99)
      this.pushRect(verts, shX + 2, shY + 2, shW - 4, 2, ...LEATHER_LIGHT, 0.55)
      this.pushOutline(verts, shX, shY, shW, shH, 1.5, ...LEATHER_DARK, 0.98)
      drawRivet(verts, shX + 8, shY + 13, 2.0)
      drawRivet(verts, shX + shW - 8, shY + 13, 2.0)
      this.pushTextFit(verts, t('form.ui.creative.title'), shX + 17, shY + 8, shW - 72, 1.25, ...INK_LIGHT, 1.0, true, 0.95)
      this.pushRect(verts, shX + shW - 49, shY + 4, 34, 18, ...CANVAS_WELL, 0.96)
      this.pushOutline(verts, shX + shW - 49, shY + 4, 34, 18, 1, ...BRASS_DARK, 0.9)
      this.pushTextCenteredFit(verts, String(sourceList.length), shX + shW - 32, shY + 8, 28, 1.15, ...BRASS_HI, 1.0, true, 0.9)

      // 5 Category Tabs: BLOCKS, PROPS, GEAR, ITEMS, UNBREAK
      const tabs = [
        { id: 'blocks', label: t('form.ui.creative.tab_blocks') },
        { id: 'props', label: t('form.ui.creative.tab_props') },
        { id: 'gear', label: t('form.ui.creative.tab_gear') },
        { id: 'items', label: t('form.ui.creative.tab_items') },
        { id: 'unbreak', label: t('form.ui.creative.tab_unbreak') },
      ]
      const tabY = shY + shH + 7
      const tabH = 24
      const tabGap = 3
      const tabW = Math.floor((shW - tabGap * (tabs.length - 1)) / tabs.length)
      for (let ti = 0; ti < tabs.length; ti++) {
        const tab = tabs[ti]
        const tx = shX + ti * (tabW + tabGap)
        const isActive = !isSearching && activeCat === tab.id
        const tabHov = this.isHovered(tx, tabY, tabW, tabH)
        this.pushRect(
          verts,
          tx,
          tabY,
          tabW,
          tabH,
          ...(isActive ? [0.52, 0.36, 0.16] : tabHov ? CANVAS_FLAP : CANVAS_POCKET),
          0.99
        )
        this.pushOutline(
          verts,
          tx,
          tabY,
          tabW,
          tabH,
          isActive ? 2 : 1,
          ...(isActive ? BRASS_HI : tabHov ? BRASS : CANVAS_DARK),
          0.96
        )
        const tabCol = isActive ? BRASS_HI : isSearching ? [0.56, 0.54, 0.46] : tabHov ? INK_LIGHT : INK_DIM
        this.pushTextCenteredFit(verts, tab.label, tx + tabW / 2, tabY + 7, tabW - 6, 1.05, ...tabCol, 1.0, true, 0.92)
        this.clickTargets.push({
          x: tx,
          y: tabY,
          w: tabW,
          h: tabH,
          onClick: () => state.onSelectCreativeCategory?.(tab.id),
        })
      }

      // Search bar + clear X button
      const searchY = tabY + tabH + 6
      const searchH = 24
      const clearBtnW = 24
      const searchBoxW = isSearching ? shW - clearBtnW - 4 : shW
      const searchFocused = Boolean(catState.searchFocused)
      const searchHov = this.isHovered(shX, searchY, searchBoxW, searchH)
      this._creativeSearchBounds = { x: shX, y: searchY, w: shW, h: searchH }
      this.pushRect(verts, shX, searchY, searchBoxW, searchH, ...CANVAS_WELL, 0.99)
      this.pushRect(verts, shX, searchY, searchBoxW, 2, 0.02, 0.03, 0.01, 0.7)
      this.pushOutline(
        verts,
        shX,
        searchY,
        searchBoxW,
        searchH,
        searchFocused ? 2 : 1.5,
        ...(searchFocused ? AMBER : searchHov ? BRASS : BRASS_DARK),
        0.96
      )
      const blinkOn = Math.floor((state.time || 0) * 2.2) % 2 === 0
      const rawText = String(catState.searchQuery || '')
      if (rawText.length > 0) {
        const display = searchFocused && blinkOn ? `${rawText}_` : rawText
        this.pushTextFit(verts, display, shX + 7, searchY + 7, searchBoxW - 14, 1.15, ...INK_LIGHT, 1.0, true, 0.92)
      } else {
        const ph = searchFocused && blinkOn ? '_' : t('form.ui.creative.search_placeholder')
        this.pushTextFit(verts, ph, shX + 7, searchY + 7, searchBoxW - 14, 1.1, ...(searchFocused ? BRASS_HI : INK_DIM), searchFocused ? 0.95 : 0.72, true, 0.9)
      }
      this.clickTargets.push({
        x: shX,
        y: searchY,
        w: searchBoxW,
        h: searchH,
        onClick: () => state.onFocusCreativeSearch?.(true),
      })
      if (isSearching) {
        const clrX = shX + searchBoxW + 4
        const clrHov = this.isHovered(clrX, searchY, clearBtnW, searchH)
        this.pushRect(verts, clrX, searchY, clearBtnW, searchH, ...(clrHov ? [0.52, 0.18, 0.15] : LEATHER_DARK), 0.98)
        this.pushOutline(verts, clrX, searchY, clearBtnW, searchH, 1.5, ...(clrHov ? CRIMSON : BRASS_DARK), 0.95)
        this.pushTextCenteredFit(verts, 'X', clrX + clearBtnW / 2, searchY + 7, clearBtnW - 6, 1.15, ...INK_LIGHT, 1.0, true, 0.95)
        this.clickTargets.push({
          x: clrX,
          y: searchY,
          w: clearBtnW,
          h: searchH,
          onClick: () => state.onClearCreativeSearch?.(),
        })
      }

      // Recessed dark canvas well for 5x5 item grid
      const cWellY = searchY + searchH + 7
      const cWellH = sideRows * sideSlot + (sideRows - 1) * sideGap + 12
      const cWellX = shX
      const cWellW = shW
      this.pushRect(verts, cWellX, cWellY, cWellW, cWellH, ...CANVAS_WELL, 0.99)
      this.pushRect(verts, cWellX + 2, cWellY + 2, cWellW - 4, 4, 0.02, 0.03, 0.01, 0.65)
      this.pushOutline(verts, cWellX, cWellY, cWellW, cWellH, 2, ...LEATHER_DARK, 0.96)

      const cgX = cWellX + Math.floor((cWellW - sideGridW) / 2)
      const cgY = cWellY + 6
      if (sourceList.length === 0) {
        this.pushTextCenteredFit(
          overlayVerts,
          t('form.ui.creative.empty_search'),
          cWellX + cWellW / 2,
          cWellY + Math.floor(cWellH / 2) - 6,
          cWellW - 24,
          1.2,
          ...INK_DIM,
          0.85,
          true,
          0.95
        )
      } else {
        for (let r = 0; r < sideRows; r++) {
          for (let c = 0; c < sideCols; c++) {
            const idx = r * sideCols + c
            const sx = cgX + c * (sideSlot + sideGap)
            const sy = cgY + r * (sideSlot + sideGap)
            const entry = pageEntries[idx] || null
            const hovered = Boolean(entry) && this.isHovered(sx, sy, sideSlot, sideSlot)
            const displayStack = entry
              ? {
                  item: entry.item,
                  count: 1,
                  ...(typeof entry.item.maxAmmo === 'number' && entry.item.maxAmmo > 0 ? { ammo: entry.item.maxAmmo } : {}),
                }
              : null
            if (hovered && displayStack) {
              hoveredStack = displayStack
            }
            this.drawStyledSlot(verts, texVerts, overlayVerts, sx, sy, sideSlot, displayStack, false, hovered)
            if (entry?.unbreakable) {
              // Subtle crimson/brass padlock badge marking unbreakable blocks
              const bx = sx + sideSlot - 11
              const by = sy + 2
              this.pushRect(overlayVerts, bx - 1, by - 1, 10, 11, 0.08, 0.05, 0.04, 0.92)
              this.pushRect(overlayVerts, bx + 1, by, 6, 4, ...BRASS_HI, 0.95)
              this.pushRect(overlayVerts, bx + 2, by + 1, 4, 3, 0.08, 0.05, 0.04, 0.95)
              this.pushRect(overlayVerts, bx, by + 3, 8, 6, ...CRIMSON, 0.98)
              this.pushRect(overlayVerts, bx + 3, by + 5, 2, 2, 0.08, 0.05, 0.04, 0.95)
            }
            if (entry) {
              const targetId = entry.id
              this.clickTargets.push({
                x: sx,
                y: sy,
                w: sideSlot,
                h: sideSlot,
                onClick: (btn, opts) => state.onClickCreativeItem?.(targetId, btn, opts),
              })
            }
          }
        }
      }

      // Footer controls: PREV / PAGE / NEXT + Trash slot
      const footY = cWellY + cWellH + 6
      const footH = Math.max(24, sideY + sideH - footY - 12)
      const trashW = 54
      const navW = shW - trashW - 8
      const prevW = 30
      const nextW = 30
      const prevDisabled = curPage <= 0
      const nextDisabled = curPage >= maxPage
      const prevHov = !prevDisabled && this.isHovered(shX, footY, prevW, footH)
      this.pushRect(verts, shX, footY, prevW, footH, ...(prevDisabled ? CANVAS_DARK : prevHov ? LEATHER_LIGHT : LEATHER_MAIN), 0.98)
      this.pushOutline(verts, shX, footY, prevW, footH, 1.5, ...(prevDisabled ? [0.22, 0.24, 0.18] : prevHov ? BRASS_HI : BRASS_DARK), 0.95)
      this.pushTextCenteredFit(verts, '<', shX + prevW / 2, footY + Math.floor((footH - 10) / 2), prevW - 6, 1.35, ...(prevDisabled ? INK_DIM : INK_LIGHT), prevDisabled ? 0.45 : 1.0, true, 0.95)
      if (!prevDisabled) {
        this.clickTargets.push({ x: shX, y: footY, w: prevW, h: footH, onClick: () => state.onPageCreativeCatalog?.(-1) })
      }

      const pgX = shX + prevW + 4
      const pgW = navW - prevW - nextW - 8
      this.pushRect(verts, pgX, footY, pgW, footH, ...CANVAS_WELL, 0.96)
      this.pushOutline(verts, pgX, footY, pgW, footH, 1, ...BRASS_DARK, 0.9)
      this.pushTextCenteredFit(
        verts,
        t('form.ui.creative.page', { cur: curPage + 1, total: totalPages }),
        pgX + pgW / 2,
        footY + Math.floor((footH - 9) / 2),
        pgW - 8,
        1.15,
        ...BRASS_HI,
        1.0,
        true,
        0.92
      )

      const nextX = shX + navW - nextW
      const nextHov = !nextDisabled && this.isHovered(nextX, footY, nextW, footH)
      this.pushRect(verts, nextX, footY, nextW, footH, ...(nextDisabled ? CANVAS_DARK : nextHov ? LEATHER_LIGHT : LEATHER_MAIN), 0.98)
      this.pushOutline(verts, nextX, footY, nextW, footH, 1.5, ...(nextDisabled ? [0.22, 0.24, 0.18] : nextHov ? BRASS_HI : BRASS_DARK), 0.95)
      this.pushTextCenteredFit(verts, '>', nextX + nextW / 2, footY + Math.floor((footH - 10) / 2), nextW - 6, 1.35, ...(nextDisabled ? INK_DIM : INK_LIGHT), nextDisabled ? 0.45 : 1.0, true, 0.95)
      if (!nextDisabled) {
        this.clickTargets.push({ x: nextX, y: footY, w: nextW, h: footH, onClick: () => state.onPageCreativeCatalog?.(1) })
      }

      // Crimson-trimmed TRASH slot (discard held stack)
      const trX = shX + navW + 8
      const trHov = this.isHovered(trX, footY, trashW, footH)
      const holding = Boolean(inventory.heldStack)
      this.pushRect(verts, trX, footY, trashW, footH, ...(trHov && holding ? [0.56, 0.16, 0.13] : trHov ? [0.34, 0.14, 0.12] : [0.24, 0.11, 0.09]), 0.98)
      this.pushOutline(verts, trX, footY, trashW, footH, 1.5, ...(trHov ? CRIMSON : holding ? [0.80, 0.34, 0.24] : [0.45, 0.20, 0.17]), 0.96)
      this.pushTextCenteredFit(verts, t('form.ui.creative.trash'), trX + trashW / 2, footY + Math.floor((footH - 9) / 2), trashW - 8, 1.05, ...(holding || trHov ? INK_LIGHT : INK_DIM), 1.0, true, 0.92)
      if (trHov && !holding) {
        hoveredEmptyLabel = t('form.ui.creative.trash')
        hoveredEmptyHint = t('form.ui.creative.trash_hint')
      }
      this.clickTargets.push({
        x: trX,
        y: footY,
        w: trashW,
        h: footH,
        onClick: () => state.onClickCreativeTrash?.(),
      })
    }

    // 7. Held Item Icon OR Styled Hover Box Popup
    if (inventory.heldStack) {
      this.drawItemIcon(
        cursorTexVerts,
        cursorOverlayVerts,
        inventory.heldStack,
        mx - slotSize / 2,
        my - slotSize / 2,
        slotSize
      )
    } else if (hoveredChestStack) {
      const { w: tipW, h: tipH } = this.getChestPreviewSize(hoveredChestStack)
      const tipX = Math.max(8, Math.min(width - tipW - 8, mx + 18))
      const tipY = Math.max(8, Math.min(height - tipH - 8, my - Math.floor(tipH / 2)))
      const isAmmoBox = hoveredChestStack.item?.id === 'ammo_box'
      const nonEmpty = hasChestContents(hoveredChestStack.contents)
      const title = isAmmoBox
        ? (nonEmpty ? t('form.ui.hud.ammo_box_contents') : t('form.ui.hud.ammo_box_empty'))
        : (nonEmpty ? t('form.ui.hud.chest_contents') : t('form.ui.hud.chest_empty'))
      this.drawChestContentsPreview(overlayVerts, cursorTexVerts, cursorOverlayVerts, hoveredChestStack, tipX, tipY, title)
    } else if (hoveredStack || hoveredEmptyLabel) {
      // Build concise real item details for the hover popup card
      const tipTitle = hoveredStack ? this.getStackDisplayName(hoveredStack) : hoveredEmptyLabel
      const tipLines = []
      if (hoveredStack && hoveredStack.item) {
        const it = hoveredStack.item
        const tags = []
        if (it.category) tags.push(String(it.category).toUpperCase())
        if ((hoveredStack.count || 1) > 1) tags.push(t('form.ui.inventory.tip_qty', { count: hoveredStack.count }))
        if (tags.length > 0) tipLines.push({ text: tags.join(' // '), color: INK_DIM, scale: 1.05 })

        const stats = []
        if (typeof it.defense === 'number' && it.defense > 0) {
          const slotNames = [
            t('form.ui.inventory.slot_helm'),
            t('form.ui.inventory.slot_chest'),
            t('form.ui.inventory.slot_legs'),
            t('form.ui.inventory.slot_boot'),
          ]
          const slotTag = typeof it.armorSlot === 'number' && slotNames[it.armorSlot] ? ` (${slotNames[it.armorSlot]})` : ''
          stats.push({ text: t('form.ui.inventory.tip_def', { value: it.defense }) + slotTag, color: EMERALD })
        }
        if (typeof it.gunDamage === 'number' && it.gunDamage > 0) {
          stats.push({ text: t('form.ui.inventory.tip_dmg', { value: it.gunDamage }), color: BRASS_HI })
        } else if (typeof it.damage === 'number' && it.damage > 0) {
          stats.push({ text: t('form.ui.inventory.tip_dmg', { value: it.damage }), color: BRASS_HI })
        }
        if (typeof it.toolTier === 'number' && it.toolTier > 0) {
          stats.push({ text: t('form.ui.inventory.tip_tier', { value: it.toolTier }), color: INK_LIGHT })
        }
        if (typeof it.maxAmmo === 'number' && it.maxAmmo > 0) {
          const curAmmo = typeof hoveredStack.ammo === 'number' ? Math.max(0, Math.min(it.maxAmmo, hoveredStack.ammo)) : 0
          stats.push({ text: t('form.ui.inventory.tip_ammo', { cur: curAmmo, max: it.maxAmmo }), color: curAmmo > 0 ? BRASS_HI : CRIMSON })
        }
        if (typeof it.maxCharge === 'number' && it.maxCharge > 0) {
          const curCharge = typeof hoveredStack.charge === 'number' ? hoveredStack.charge : it.maxCharge
          const pct = Math.max(0, Math.min(100, Math.round((curCharge / it.maxCharge) * 100)))
          const activeTag = hoveredStack.active && curCharge > 0 ? ' [ON]' : ''
          stats.push({ text: t('form.ui.inventory.tip_charge', { pct }) + activeTag, color: pct > 40 ? EMERALD : pct > 15 ? AMBER : CRIMSON })
        }
        if (typeof it.heal === 'number' && it.heal > 0) {
          stats.push({ text: t('form.ui.inventory.tip_heal', { value: it.heal }), color: EMERALD })
        }
        if (typeof it.restRestore === 'number' && it.restRestore > 0) {
          stats.push({ text: t('form.ui.inventory.tip_rest', { value: it.restRestore }), color: [0.60, 0.86, 0.94] })
        }
        if (it.clearsNegativeEffects) {
          stats.push({ text: t('form.ui.inventory.tip_clears'), color: EMERALD })
        }
        if (it.id === 'floppy_disk') {
          stats.push({
            text: hoveredStack.decrypted ? t('form.ui.inventory.tip_decrypted') : t('form.ui.inventory.tip_encrypted'),
            color: hoveredStack.decrypted ? EMERALD : AMBER,
          })
        } else if (it.id === 'vhs_tape') {
          stats.push({
            text: hoveredStack.watched ? t('form.ui.inventory.tip_watched') : t('form.ui.inventory.tip_unwatched'),
            color: hoveredStack.watched ? EMERALD : AMBER,
          })
        } else if (it.id === 'battery') {
          stats.push({ text: t('form.ui.inventory.tip_battery'), color: BRASS_HI })
        }
        const hoveredBlockDef = it.blockId ? Registry.getBlock(it.blockId) : null
        if (hoveredBlockDef && (hoveredBlockDef.indestructible === true || (typeof hoveredBlockDef.breakTime === 'number' && hoveredBlockDef.breakTime >= 999999))) {
          stats.push({ text: t('form.ui.inventory.tip_unbreakable'), color: CRIMSON })
        }
        if (it.keepOnDeath) {
          stats.push({ text: t('form.ui.inventory.tip_keep'), color: AMBER })
        }

        for (const s of stats) {
          tipLines.push({ text: s.text, color: s.color, scale: 1.15 })
        }
      } else if (hoveredEmptyHint) {
        tipLines.push({ text: hoveredEmptyHint, color: INK_DIM, scale: 1.05 })
      }

      const titleScale = 1.45
      let maxTextW = this.measureText(tipTitle, titleScale)
      for (const ln of tipLines) {
        maxTextW = Math.max(maxTextW, this.measureText(ln.text, ln.scale))
      }
      const padX = 12
      const tipW = Math.max(132, Math.min(280, Math.ceil(maxTextW) + padX * 2))
      const headerH = 26
      const bodyPad = tipLines.length > 0 ? 8 : 0
      const lineStep = 15
      const tipH = headerH + bodyPad + tipLines.length * lineStep + (tipLines.length > 0 ? 4 : 2)

      let tipX = Math.round(mx + 16)
      let tipY = Math.round(my - Math.floor(tipH * 0.45))
      if (tipX + tipW + 8 > width) tipX = Math.round(mx - tipW - 14)
      tipX = Math.max(8, Math.min(width - tipW - 8, tipX))
      tipY = Math.max(8, Math.min(height - tipH - 8, tipY))

      // Drop shadow + canvas/leather hover card
      this.pushRect(cursorOverlayVerts, tipX + 4, tipY + 5, tipW, tipH, 0.0, 0.0, 0.0, 0.56)
      this.pushRect(cursorOverlayVerts, tipX, tipY, tipW, tipH, 0.14, 0.16, 0.11, 0.97)
      this.pushRect(cursorOverlayVerts, tipX, tipY, tipW, headerH, ...LEATHER_MAIN, 0.99)
      this.pushRect(cursorOverlayVerts, tipX + 1, tipY + 1, tipW - 2, 2, ...LEATHER_LIGHT, 0.55)
      this.pushRect(cursorOverlayVerts, tipX, tipY + headerH - 1, tipW, 1, ...BRASS_DARK, 0.95)
      this.pushOutline(cursorOverlayVerts, tipX, tipY, tipW, tipH, 2, ...BRASS, 0.95)
      this.pushOutline(cursorOverlayVerts, tipX + 2, tipY + 2, tipW - 4, tipH - 4, 1, ...LEATHER_DARK, 0.65)
      drawRivet(cursorOverlayVerts, tipX + 6, tipY + headerH * 0.5, 1.7)
      drawRivet(cursorOverlayVerts, tipX + tipW - 6, tipY + headerH * 0.5, 1.7)

      this.pushTextCenteredFit(cursorOverlayVerts, tipTitle, tipX + tipW / 2, tipY + 6, tipW - 26, titleScale, ...INK_LIGHT, 1.0, true, 0.95)
      let ly = tipY + headerH + 6
      for (const ln of tipLines) {
        this.pushTextFit(cursorOverlayVerts, ln.text, tipX + padX, ly, tipW - padX * 2, ln.scale, ...ln.color, 1.0, true, 0.9)
        ly += lineStep
      }
    }
  }

  // WORKSTATION FABRICATOR TERMINAL (90s OS UI)
  renderCraftingScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, state) {
    const modScreen = ModAPI.getScreenOverride('crafting')
    if (modScreen) {
      const handled = modScreen({ ui: this, verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, mode: 'crafting', state })
      if (handled !== false) return
    }
    const inventory = state.inventory
    const activeTab = state.craftingTab === 'upgrade' ? 'upgrade' : 'craft'
    const craftEvals = getWorkstationRecipesForTab('craft', inventory)
    const upgradeEvals = getWorkstationRecipesForTab('upgrade', inventory)
    const craftReady = craftEvals.filter((e) => e.canCraft).length
    const upgradeReady = upgradeEvals.filter((e) => e.canCraft).length
    const listEvals = activeTab === 'upgrade' ? upgradeEvals : craftEvals

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.02, 0.01, 0.78)
    this.drawScanlines(verts, width, height)

    const hotbarBase = inventory.hotbarSlots ?? 9
    const totalBackpack = Math.max(0, inventory.slots.length - hotbarBase)
    const bpCols = totalBackpack > 12 ? 9 : 6
    const bpRows = Math.max(1, Math.ceil(totalBackpack / bpCols))
    const invSlotSize = totalBackpack > 12 ? 38 : 44
    const invGap = totalBackpack > 12 ? 5 : 6
    const packGridH = bpRows * invSlotSize + Math.max(0, bpRows - 1) * invGap
    const hotbarCount = typeof inventory.getHotbarCount === 'function' ? inventory.getHotbarCount() : 9
    const beltSlotSize = hotbarCount > 9 ? Math.min(invSlotSize, Math.floor((Math.min(780, width - 24) - 56 - (hotbarCount - 1) * invGap) / hotbarCount)) : invSlotSize
    const drawerPadH = 14 + 14 + packGridH + 9 + 14 + beltSlotSize + 10

    const boxW = Math.min(780, width - 24)
    const maxBayH = Math.max(198, height - 16 - 48 - 28 - 10 - 12 - drawerPadH - 26)
    const bayH = Math.min(268, maxBayH)
    const boxH = Math.min(height - 16, 48 + 28 + 10 + bayH + 12 + drawerPadH + 26)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)
    this.inventoryBounds = { x: bx, y: by, w: boxW, h: boxH }

    // Theme A Palette: Oiled Oak Workbench + Dark Steel Brackets + Mounted Green CRT
    const WB_WOOD_OUTER = [0.16, 0.10, 0.06]
    const WB_WOOD_BODY = [0.35, 0.24, 0.14]
    const WB_WOOD_PLANK = [0.31, 0.21, 0.12]
    const WB_WOOD_LIGHT = [0.50, 0.35, 0.21]
    const WB_WOOD_DARK = [0.13, 0.08, 0.04]
    const WB_STEEL = [0.24, 0.27, 0.28]
    const WB_STEEL_HI = [0.45, 0.49, 0.50]
    const WB_STEEL_DARK = [0.09, 0.10, 0.11]
    const WB_BRASS = [0.80, 0.64, 0.25]
    const WB_PEG_BG = [0.14, 0.10, 0.07]
    const WB_PEG_HOLE = [0.05, 0.03, 0.02]
    const WB_TILE_BG = [0.21, 0.16, 0.11]
    const WB_TILE_HOVER = [0.30, 0.23, 0.15]
    const WB_TILE_READY = [0.12, 0.23, 0.14]
    const WB_TILE_SEL = [0.15, 0.30, 0.16]
    const CRT_BEZEL = [0.17, 0.19, 0.18]
    const CRT_BEZEL_HI = [0.31, 0.34, 0.32]
    const CRT_SCREEN = [0.02, 0.06, 0.03]
    const CRT_GRID = [0.06, 0.17, 0.08]

    // Subtle workbench drop shadow
    this.pushRect(verts, bx + 5, by + 6, boxW, boxH, 0.01, 0.01, 0.01, 0.55)
    // Outer oak chassis
    this.pushRect(verts, bx, by, boxW, boxH, ...WB_WOOD_OUTER, 0.99)
    this.pushRect(verts, bx + 3, by + 3, boxW - 6, boxH - 6, ...WB_WOOD_BODY, 0.99)
    // Horizontal oiled-plank grain stripes
    for (let py = by + 40; py < by + boxH - 8; py += 26) {
      const sh = Math.min(12, by + boxH - 8 - py)
      this.pushRect(verts, bx + 5, py, boxW - 10, sh, ...WB_WOOD_PLANK, 0.62)
      this.pushRect(verts, bx + 5, py, boxW - 10, 1, ...WB_WOOD_DARK, 0.55)
    }
    // Top lit edge bevel & bottom shadow bevel
    this.pushRect(verts, bx + 3, by + 3, boxW - 6, 3, ...WB_WOOD_LIGHT, 0.72)
    this.pushRect(verts, bx + 3, by + boxH - 6, boxW - 6, 3, ...WB_WOOD_DARK, 0.75)

    // Header backboard rail with nameplate
    const headerH = 38
    this.pushRect(verts, bx + 3, by + 3, boxW - 6, headerH, ...WB_WOOD_DARK, 0.85)
    this.pushRect(verts, bx + 3, by + 3 + headerH, boxW - 6, 2, ...WB_WOOD_LIGHT, 0.55)
    this.pushRect(verts, bx + 3, by + 5 + headerH, boxW - 6, 2, ...WB_WOOD_OUTER, 0.9)

    // Engraved steel nameplate
    const plateW = Math.min(280, boxW - 140)
    const plateX = bx + 18
    const plateY = by + 9
    this.pushRect(verts, plateX, plateY, plateW, 24, ...WB_STEEL_DARK, 0.96)
    this.pushOutline(verts, plateX, plateY, plateW, 24, 1, ...WB_STEEL_HI, 0.8)
    this.pushRect(verts, plateX + 4, plateY + 10, 3, 3, ...WB_BRASS, 0.9)
    this.pushRect(verts, plateX + plateW - 7, plateY + 10, 3, 3, ...WB_BRASS, 0.9)
    this.pushTextFit(verts, t('form.ui.crafting.title'), plateX + 14, plateY + 6, plateW - 28, 1.75, 0.95, 0.84, 0.58, 1.0, true, 1.0)

    // Decorative corner steel brackets + rivets (oriented per corner: TL, TR, BL, BR)
    const brkLen = 16
    const brkThk = 4
    const corners = [
      { x: bx + 2, y: by + 2, right: false, bottom: false },
      { x: bx + boxW - 2, y: by + 2, right: true, bottom: false },
      { x: bx + 2, y: by + boxH - 2, right: false, bottom: true },
      { x: bx + boxW - 2, y: by + boxH - 2, right: true, bottom: true },
    ]
    for (const c of corners) {
      const hx = c.right ? c.x - brkLen : c.x
      const hy = c.bottom ? c.y - brkThk : c.y
      const vx = c.right ? c.x - brkThk : c.x
      const vy = c.bottom ? c.y - brkLen : c.y
      // Horizontal & vertical steel arms
      this.pushRect(verts, hx, hy, brkLen, brkThk, ...WB_STEEL, 0.98)
      this.pushRect(verts, vx, vy, brkThk, brkLen, ...WB_STEEL, 0.98)
      // Specular edge highlight oriented along the top/outer arm edge
      this.pushRect(verts, hx + 1, c.bottom ? hy + brkThk - 2 : hy + 1, brkLen - 2, 1, ...WB_STEEL_HI, c.bottom ? 0.45 : 0.78)
      this.pushRect(verts, c.right ? vx + brkThk - 2 : vx + 1, vy + 1, 1, brkLen - 2, ...WB_STEEL_HI, c.right ? 0.45 : 0.72)
      // Brass rivet tucked into the corner joint
      const rx = c.right ? c.x - 5 : c.x + 2
      const ry = c.bottom ? c.y - 5 : c.y + 2
      this.pushRect(verts, rx, ry, 3, 3, ...WB_BRASS, 0.92)
    }

    // Close [X] metal button top-right
    const closeSz = 22
    const closeX = bx + boxW - closeSz - 16
    const closeY = by + 10
    const closeHov = this.isHovered(closeX, closeY, closeSz, closeSz)
    this.pushRect(verts, closeX, closeY, closeSz, closeSz, ...(closeHov ? [0.62, 0.18, 0.14] : WB_STEEL), 0.98)
    this.pushOutline(verts, closeX, closeY, closeSz, closeSz, 1, ...(closeHov ? [0.95, 0.52, 0.44] : WB_STEEL_HI), 0.95)
    this.pushTextCentered(verts, 'X', closeX + closeSz / 2, closeY + 5, 1.5, ...(closeHov ? [1, 0.94, 0.9] : [0.85, 0.85, 0.82]))
    this.clickTargets.push({ x: closeX, y: closeY, w: closeSz, h: closeSz, onClick: () => state.onCloseCrafting?.() || 'click' })

    // Tiny status label next to close button
    const statusTxt = `${craftReady + upgradeReady} READY`
    const statusTxtCol = (craftReady + upgradeReady) > 0 ? C_GREEN : [0.65, 0.58, 0.46]
    const stW = this.measureText(statusTxt, 1.4)
    this.pushRect(verts, closeX - stW - 22, closeY + 7, 7, 7, ...(craftReady + upgradeReady > 0 ? C_GREEN : [0.42, 0.36, 0.28]), 0.95)
    this.pushText(verts, statusTxt, closeX - stW - 10, closeY + 6, 1.4, ...statusTxtCol)

    let hoveredLabel = null
    let hoveredChestStack = null

    // Top Mode Tabs: Physical workbench metal toggle tabs [ CRAFT ] vs [ UPGRADES ]
    const innerPad = 16
    const innerW = boxW - innerPad * 2
    const tabX = bx + innerPad
    const tabY = by + 48
    const tabH = 26
    const tabGap = 8
    const tabW = Math.floor((innerW - tabGap) / 2)

    const drawBenchTab = (tx, ty, tw, th, label, isActive, accentCol, onClick) => {
      const hov = this.isHovered(tx, ty, tw, th)
      if (isActive) {
        this.pushRect(verts, tx, ty, tw, th, ...WB_STEEL_DARK, 0.98)
        this.pushRect(verts, tx + 2, ty + 2, tw - 4, th - 4, accentCol[0] * 0.24, accentCol[1] * 0.24, accentCol[2] * 0.24, 0.96)
        this.pushRect(verts, tx, ty, tw, 3, ...accentCol, 1.0)
        this.pushOutline(verts, tx, ty, tw, th, 1, ...accentCol, 0.95)
        this.pushTextCenteredFit(verts, label, tx + Math.floor(tw / 2), ty + 8, tw - 16, 1.5, ...accentCol, 1.0, true, 1.0)
      } else {
        this.pushRect(verts, tx, ty, tw, th, ...(hov ? WB_STEEL : WB_WOOD_OUTER), 0.96)
        this.pushRect(verts, tx + 2, ty + 2, tw - 4, 2, ...WB_STEEL_HI, hov ? 0.55 : 0.22)
        this.pushOutline(verts, tx, ty, tw, th, 1, ...(hov ? WB_STEEL_HI : WB_STEEL), 0.9)
        this.pushTextCenteredFit(verts, label, tx + Math.floor(tw / 2), ty + 8, tw - 16, 1.5, ...(hov ? [0.95, 0.9, 0.78] : [0.72, 0.64, 0.52]), 1.0, true, 1.0)
      }
      this.clickTargets.push({ x: tx, y: ty, w: tw, h: th, onClick })
    }

    drawBenchTab(
      tabX,
      tabY,
      tabW,
      tabH,
      t('form.ui.crafting.tab_craft', { ready: craftReady, total: craftEvals.length }),
      activeTab === 'craft',
      C_GREEN,
      () => state.onSetCraftingTab?.('craft') || 'click'
    )
    drawBenchTab(
      tabX + tabW + tabGap,
      tabY,
      innerW - tabW - tabGap,
      tabH,
      t('form.ui.crafting.tab_upgrade', { ready: upgradeReady, total: upgradeEvals.length }),
      activeTab === 'upgrade',
      WB_BRASS,
      () => state.onSetCraftingTab?.('upgrade') || 'click'
    )

    // Upper Fabrication Bay (Left: Recessed Pegboard Recipe Tray, Right: Mounted Green CRT Monitor)
    const bayX = tabX
    const bayY = tabY + tabH + 8
    const bayW = innerW
    const paneGap = 12
    const catW = Math.floor((bayW - paneGap) * 0.50)
    const inspX = bayX + catW + paneGap
    const inspW = bayW - catW - paneGap

    // LEFT BAY: RECESSED PEGBOARD / TOOL TRAY
    this.pushRect(verts, bayX, bayY, catW, bayH, ...WB_WOOD_DARK, 0.98)
    this.pushRect(verts, bayX + 3, bayY + 3, catW - 6, bayH - 6, ...WB_PEG_BG, 0.98)
    this.pushOutline(verts, bayX, bayY, catW, bayH, 2, ...WB_WOOD_LIGHT, 0.55)
    this.pushOutline(verts, bayX + 2, bayY + 2, catW - 4, bayH - 4, 1, 0.04, 0.02, 0.01, 0.95)

    // Subtle pegboard holes across tray background
    for (let hy = bayY + 34; hy < bayY + bayH - 26; hy += 12) {
      for (let hx = bayX + 12; hx < bayX + catW - 24; hx += 12) {
        this.pushRect(verts, hx, hy, 2, 2, ...WB_PEG_HOLE, 0.85)
      }
    }

    // Tray header strip
    this.pushRect(verts, bayX + 3, bayY + 3, catW - 6, 22, ...WB_STEEL_DARK, 0.88)
    this.pushRect(verts, bayX + 3, bayY + 25, catW - 6, 1, ...WB_WOOD_LIGHT, 0.4)
    const catTitleKey = activeTab === 'upgrade' ? 'form.ui.crafting.catalog_upgrade' : 'form.ui.crafting.catalog_craft'
    const catAccent = activeTab === 'upgrade' ? WB_BRASS : [0.88, 0.78, 0.58]
    this.pushTextFit(verts, t(catTitleKey), bayX + 10, bayY + 9, catW - 104, 1.35, ...catAccent, 1.0, true, 1.0)
    const readyInTab = activeTab === 'upgrade' ? upgradeReady : craftReady
    const readyTag = `${readyInTab}/${listEvals.length} READY`
    const rtW = this.measureText(readyTag, 1.2)
    this.pushText(verts, readyTag, bayX + catW - 10 - rtW, bayY + 10, 1.2, ...(readyInTab > 0 ? C_GREEN : [0.58, 0.52, 0.42]))

    // Compact scrollable icon tile grid
    const sbWidth = 14
    const sbPadRight = 8
    const gridAreaX = bayX + 10
    const gridAreaY = bayY + 32
    const gridAreaW = catW - 20 - sbWidth - 6
    const gridAreaH = bayH - 32 - 24

    const rSlot = 48
    const rGap = 9
    const cols = Math.max(3, Math.floor((gridAreaW + rGap) / (rSlot + rGap)))
    const visibleRows = Math.max(2, Math.floor((gridAreaH + rGap) / (rSlot + rGap)))
    const totalRows = Math.max(1, Math.ceil(listEvals.length / cols))
    const maxScrollRow = Math.max(0, totalRows - visibleRows)
    this._craftMaxScrollRow = maxScrollRow
    const scrollRow = Math.max(0, Math.min(maxScrollRow, state.craftingScrollRow || 0))
    const startIdx = scrollRow * cols
    const endIdx = Math.min(listEvals.length, startIdx + visibleRows * cols)
    const pageItems = listEvals.slice(startIdx, endIdx)

    const rGridW = cols * rSlot + (cols - 1) * rGap
    const rGridX = gridAreaX + Math.floor((gridAreaW - rGridW) / 2)
    const rGridH = visibleRows * rSlot + (visibleRows - 1) * rGap
    const rGridY = gridAreaY + Math.max(0, Math.floor((gridAreaH - rGridH) / 2))

    let selectedEval = listEvals.find((e) => e.recipe.id === state.selectedRecipeId) || listEvals[0] || null

    if (listEvals.length === 0) {
      this.pushTextCenteredFit(verts, t('form.ui.crafting.no_recipes'), gridAreaX + Math.floor(gridAreaW / 2), gridAreaY + Math.floor(gridAreaH / 2) - 6, gridAreaW - 12, 1.5, [0.65, 0.56, 0.44], 1.0, true, 1.0)
    } else {
      for (let i = 0; i < pageItems.length; i++) {
        const ev = pageItems[i]
        const col = i % cols
        const row = Math.floor(i / cols)
        const rx = rGridX + col * (rSlot + rGap)
        const ry = rGridY + row * (rSlot + rGap)
        const isSelected = selectedEval && ev.recipe.id === selectedEval.recipe.id
        const hovered = this.isHovered(rx, ry, rSlot, rSlot)
        const previewStack = {
          item: ev.recipe.result.item,
          count: ev.recipe.result.count,
          ...(ev.previewExtra || {}),
        }
        if (hovered) {
          hoveredLabel = ev.recipe.result.count > 1
            ? `${ev.recipe.result.item.name} X${ev.recipe.result.count}`
            : ev.recipe.result.item.name
        }

        const selAccent = activeTab === 'upgrade' ? WB_BRASS : C_GREEN
        const borderCol = isSelected
          ? selAccent
          : ev.canCraft
            ? [0.24, 0.78, 0.36]
            : hovered
              ? [0.85, 0.75, 0.55]
              : [0.34, 0.27, 0.19]
        const borderSize = isSelected ? 2 : 1
        // Drop shadow resting on pegboard
        this.pushRect(verts, rx + 2, ry + 2, rSlot, rSlot, 0.02, 0.01, 0.01, 0.7)
        this.pushRect(verts, rx - borderSize, ry - borderSize, rSlot + borderSize * 2, rSlot + borderSize * 2, borderCol[0], borderCol[1], borderCol[2], 1.0)
        const bgCol = isSelected
          ? WB_TILE_SEL
          : hovered
            ? WB_TILE_HOVER
            : ev.canCraft
              ? WB_TILE_READY
              : WB_TILE_BG
        this.pushRect(verts, rx, ry, rSlot, rSlot, bgCol[0], bgCol[1], bgCol[2], 0.96)
        // Top highlight lip on tile
        this.pushRect(verts, rx, ry, rSlot, 1, 1.0, 0.94, 0.80, isSelected ? 0.35 : 0.14)

        this.drawItemIcon(texVerts, overlayVerts, previewStack, rx, ry, rSlot)

        // Corner status pip (green ready / amber missing)
        if (ev.canCraft) {
          this.pushRect(overlayVerts, rx + 3, ry + 3, 6, 6, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.96)
        } else if (!ev.hasAllMats) {
          this.pushRect(overlayVerts, rx + 3, ry + 3, 5, 5, 0.82, 0.42, 0.18, 0.78)
        }

        this.clickTargets.push({
          x: rx,
          y: ry,
          w: rSlot,
          h: rSlot,
          onClick: () => state.onSelectCraftingRecipe?.(ev.recipe.id) || 'slot',
        })
      }
    }

    // Physical Scrollbar Track + Buttons + Draggable Thumb on right edge of pegboard
    const sbX = bayX + catW - sbPadRight - sbWidth
    const sbTopY = bayY + 30
    const sbH = bayH - 30 - 24
    const sbBtnH = 14
    const trackY = sbTopY + sbBtnH + 2
    const trackH = Math.max(24, sbH - sbBtnH * 2 - 4)
    const canScrollUp = scrollRow > 0
    const canScrollDown = scrollRow < maxScrollRow

    // Up arrow button
    const upHov = this.isHovered(sbX, sbTopY, sbWidth, sbBtnH) && canScrollUp
    this.pushRect(verts, sbX, sbTopY, sbWidth, sbBtnH, ...(upHov ? WB_STEEL_HI : WB_STEEL), canScrollUp ? 0.95 : 0.45)
    this.pushOutline(verts, sbX, sbTopY, sbWidth, sbBtnH, 1, ...WB_STEEL_DARK, 0.9)
    this.pushTextCentered(verts, '^', sbX + sbWidth / 2, sbTopY + 3, 1.15, ...(canScrollUp ? [0.95, 0.92, 0.82] : [0.45, 0.42, 0.38]))
    if (canScrollUp) {
      this.clickTargets.push({ x: sbX, y: sbTopY, w: sbWidth, h: sbBtnH, onClick: () => state.onScrollCrafting?.(-1) || 'click' })
    }

    // Down arrow button
    const dnY = trackY + trackH + 2
    const dnHov = this.isHovered(sbX, dnY, sbWidth, sbBtnH) && canScrollDown
    this.pushRect(verts, sbX, dnY, sbWidth, sbBtnH, ...(dnHov ? WB_STEEL_HI : WB_STEEL), canScrollDown ? 0.95 : 0.45)
    this.pushOutline(verts, sbX, dnY, sbWidth, sbBtnH, 1, ...WB_STEEL_DARK, 0.9)
    this.pushTextCentered(verts, 'v', sbX + sbWidth / 2, dnY + 3, 1.15, ...(canScrollDown ? [0.95, 0.92, 0.82] : [0.45, 0.42, 0.38]))
    if (canScrollDown) {
      this.clickTargets.push({ x: sbX, y: dnY, w: sbWidth, h: sbBtnH, onClick: () => state.onScrollCrafting?.(1) || 'click' })
    }

    // Track
    this.pushRect(verts, sbX, trackY, sbWidth, trackH, ...WB_STEEL_DARK, 0.95)
    this.pushOutline(verts, sbX, trackY, sbWidth, trackH, 1, 0.04, 0.04, 0.04, 0.9)
    if (maxScrollRow > 0) {
      const thumbH = Math.max(22, Math.round(trackH * (visibleRows / totalRows)))
      const thumbTravel = Math.max(1, trackH - thumbH)
      const thumbY = trackY + Math.round((scrollRow / maxScrollRow) * thumbTravel)
      const thumbHov = this.isHovered(sbX, thumbY, sbWidth, thumbH)
      this.pushRect(verts, sbX + 1, thumbY, sbWidth - 2, thumbH, ...(thumbHov || this._craftScrollDrag ? WB_BRASS : WB_STEEL_HI), 0.98)
      // Grip lines on thumb
      const midY = thumbY + Math.floor(thumbH / 2)
      this.pushRect(verts, sbX + 3, midY - 2, sbWidth - 6, 1, ...WB_STEEL_DARK, 0.8)
      this.pushRect(verts, sbX + 3, midY + 1, sbWidth - 6, 1, ...WB_STEEL_DARK, 0.8)
      this.clickTargets.push({
        x: sbX - 2,
        y: trackY,
        w: sbWidth + 4,
        h: trackH,
        onClick: () => {
          const vy = (this.mouseY || 0) / (this.uiScale || 1)
          const norm = Math.max(0, Math.min(1, (vy - trackY - thumbH * 0.5) / thumbTravel))
          const targetRow = Math.round(norm * maxScrollRow)
          state.onSetCraftingScrollRow?.(targetRow)
          this._craftScrollDrag = {
            trackY,
            trackH,
            thumbH,
            maxRow: maxScrollRow,
            onSetRow: (r) => state.onSetCraftingScrollRow?.(r),
          }
          return 'silent'
        },
      })
    } else {
      // Inactive rail fill when all recipes fit
      this.pushRect(verts, sbX + 3, trackY + 4, sbWidth - 6, Math.max(8, trackH - 8), ...WB_STEEL, 0.35)
    }

    // Pegboard footer line
    const showFrom = listEvals.length > 0 ? startIdx + 1 : 0
    const footText = maxScrollRow > 0
      ? `${showFrom}-${endIdx} OF ${listEvals.length}  [WHEEL]`
      : `${listEvals.length} BLUEPRINTS`
    this.pushTextFit(verts, footText, bayX + 10, bayY + bayH - 18, catW - 20, 1.15, 0.65, 0.56, 0.44, 1.0, true, 1.0)

    // RIGHT BAY: MOUNTED GREEN CRT BLUEPRINT MONITOR
    // Molded CRT housing bezel
    this.pushRect(verts, inspX, bayY, inspW, bayH, ...CRT_BEZEL, 0.99)
    this.pushRect(verts, inspX + 2, bayY + 2, inspW - 4, 2, ...CRT_BEZEL_HI, 0.72)
    this.pushOutline(verts, inspX, bayY, inspW, bayH, 2, ...WB_STEEL_DARK, 0.98)
    // Corner housing screws
    this.pushRect(verts, inspX + 4, bayY + 4, 3, 3, ...WB_STEEL_DARK, 0.95)
    this.pushRect(verts, inspX + inspW - 7, bayY + 4, 3, 3, ...WB_STEEL_DARK, 0.95)

    // Recessed phosphor CRT screen
    const scrX = inspX + 8
    const scrY = bayY + 9
    const scrW = inspW - 16
    const scrH = bayH - 52
    this.pushRect(verts, scrX - 2, scrY - 2, scrW + 4, scrH + 4, 0.04, 0.05, 0.04, 0.98)
    this.pushRect(verts, scrX, scrY, scrW, scrH, ...CRT_SCREEN, 0.98)

    // Faint blueprint drafting grid inside CRT screen
    for (let gx = scrX + 18; gx < scrX + scrW; gx += 18) {
      this.pushRect(verts, gx, scrY, 1, scrH, ...CRT_GRID, 0.45)
    }
    for (let gy = scrY + 18; gy < scrY + scrH; gy += 18) {
      this.pushRect(verts, scrX, gy, scrW, 1, ...CRT_GRID, 0.45)
    }
    // Subtle phosphor sheen top edge
    this.pushRect(verts, scrX + 2, scrY + 1, scrW - 4, 2, 0.35, 0.95, 0.48, 0.08)

    if (!selectedEval) {
      this.pushTextCenteredFit(verts, t('form.ui.crafting.select_prompt'), scrX + Math.floor(scrW / 2), scrY + Math.floor(scrH / 2) - 6, scrW - 20, 1.45, ...C_GREEN_DIM, 1.0, true, 1.0)
    } else {
      const prevSize = 46
      const prevX = scrX + 8
      const prevY = scrY + 8
      const previewStack = {
        item: selectedEval.recipe.result.item,
        count: selectedEval.recipe.result.count,
        ...(selectedEval.previewExtra || {}),
      }
      const prevHovered = this.isHovered(prevX, prevY, prevSize, prevSize)
      if (prevHovered) {
        hoveredLabel = selectedEval.recipe.result.item.name
      }
      this.drawSlot(verts, texVerts, overlayVerts, prevX, prevY, prevSize, previewStack, selectedEval.canCraft, prevHovered)

      const titleX = prevX + prevSize + 10
      const titleMaxW = scrX + scrW - titleX - 8
      this.pushTextFit(verts, selectedEval.recipe.result.item.name, titleX, scrY + 11, titleMaxW, 1.9, ...C_GREEN, 1.0, true, 1.0)
      const subText = describeRecipeSubtitle(selectedEval.recipe, selectedEval)
      const subCol = selectedEval.statusKey || selectedEval.isUpgrade ? WB_BRASS : C_GREEN_DIM
      this.pushTextFit(verts, subText, titleX, scrY + 32, titleMaxW, 1.15, ...subCol, 1.0, true, 1.0)

      // Blueprint Divider
      const divY = scrY + 60
      this.pushRect(verts, scrX + 6, divY, scrW - 12, 1, ...C_GREEN_DIM, 0.72)

      const reqTitleKey = selectedEval.isUpgrade ? 'form.ui.crafting.req_upgrade' : 'form.ui.crafting.req_craft'
      this.pushTextFit(verts, t(reqTitleKey), scrX + 8, divY + 5, scrW - 16, 1.15, ...C_GREEN_DIM, 1.0, true, 1.0)

      const reqs = selectedEval.requirements
      const reqStartY = divY + 20
      const reqAvailH = scrY + scrH - reqStartY - 4
      const reqRowH = reqs.length > 0 ? Math.min(22, Math.max(16, Math.floor(reqAvailH / reqs.length))) : 20
      const iconSz = Math.min(20, reqRowH)
      for (let i = 0; i < reqs.length; i++) {
        const req = reqs[i]
        const ry = reqStartY + i * reqRowH
        if (ry + reqRowH > scrY + scrH + 1) break
        const rowHovered = this.isHovered(scrX + 6, ry, scrW - 12, reqRowH)
        if (rowHovered) {
          hoveredLabel = req.item.name
          this.pushRect(verts, scrX + 6, ry, scrW - 12, reqRowH, C_GREEN_DARK[0], C_GREEN_DARK[1], C_GREEN_DARK[2], 0.55)
        }
        this.drawItemIcon(texVerts, overlayVerts, { item: req.item, count: 1 }, scrX + 8, ry + Math.floor((reqRowH - iconSz) / 2), iconSz)

        const countText = `${req.have}/${req.need}`
        const countW = this.measureText(countText, 1.35)
        const nameMaxW = Math.max(40, scrW - 10 - iconSz - 24 - countW - 8)
        const nameCol = req.met ? C_GREEN : [0.95, 0.45, 0.25]
        const ty = ry + Math.floor((reqRowH - 9) / 2)
        // Tiny check/cross dot
        this.pushRect(verts, scrX + scrW - 14 - countW - 8, ty + 2, 5, 5, ...nameCol, 0.9)
        this.pushTextFit(verts, req.item.name, scrX + 12 + iconSz, ty, nameMaxW, 1.3, ...nameCol, 1.0, true, 1.0)
        this.pushText(verts, countText, scrX + scrW - 10 - countW, ty, 1.35, ...nameCol)
      }
    }

    // Monitor lower bezel strip with tactile action switch & LED
    let btnLabel = t('form.ui.crafting.btn_craft')
    const canCraftNow = Boolean(selectedEval?.canCraft)
    if (selectedEval) {
      if (selectedEval.canCraft) {
        if (selectedEval.isRecharge) btnLabel = t('form.ui.crafting.btn_recharge')
        else if (selectedEval.isUpgrade) btnLabel = t('form.ui.crafting.btn_upgrade')
        else if (selectedEval.recipe.result.count > 1) btnLabel = t('form.ui.crafting.btn_craft_count', { count: selectedEval.recipe.result.count })
        else btnLabel = t('form.ui.crafting.btn_craft')
      } else if (selectedEval.statusKey === 'form.ui.crafting.status_full_charge') {
        btnLabel = t('form.ui.crafting.btn_full_charge')
      } else if (selectedEval.statusKey === 'form.ui.crafting.status_no_space' || !selectedEval.canFit) {
        btnLabel = t('form.ui.crafting.btn_no_space')
      } else {
        btnLabel = t('form.ui.crafting.btn_missing')
      }
    }

    const actBtnY = bayY + bayH - 35
    const actBtnX = inspX + 10
    const actBtnW = inspW - 36
    const actBtnH = 26
    const actHov = canCraftNow && this.isHovered(actBtnX, actBtnY, actBtnW, actBtnH)
    const btnAccent = selectedEval?.isUpgrade ? WB_BRASS : C_GREEN
    if (canCraftNow) {
      this.pushRect(verts, actBtnX, actBtnY + 2, actBtnW, actBtnH, 0.04, 0.05, 0.04, 0.9)
      this.pushRect(verts, actBtnX, actBtnY, actBtnW, actBtnH, ...(actHov ? btnAccent : [btnAccent[0] * 0.65, btnAccent[1] * 0.65, btnAccent[2] * 0.65]), 0.98)
      this.pushRect(verts, actBtnX + 2, actBtnY + 2, actBtnW - 4, 2, 1.0, 1.0, 0.9, 0.35)
      this.pushOutline(verts, actBtnX, actBtnY, actBtnW, actBtnH, 1, ...btnAccent, 1.0)
      this.pushTextCenteredFit(verts, btnLabel, actBtnX + actBtnW / 2, actBtnY + 7, actBtnW - 14, 1.65, 0.04, 0.08, 0.04, 1.0, true, 1.0)
    } else {
      this.pushRect(verts, actBtnX, actBtnY, actBtnW, actBtnH, ...WB_STEEL_DARK, 0.95)
      this.pushOutline(verts, actBtnX, actBtnY, actBtnW, actBtnH, 1, 0.30, 0.32, 0.30, 0.85)
      this.pushTextCenteredFit(verts, btnLabel, actBtnX + actBtnW / 2, actBtnY + 8, actBtnW - 14, 1.45, 0.56, 0.54, 0.48, 1.0, true, 1.0)
    }
    if (selectedEval && canCraftNow) {
      this.clickTargets.push({
        x: actBtnX,
        y: actBtnY,
        w: actBtnW,
        h: actBtnH,
        onClick: () => state.onCraftSelectedRecipe?.(selectedEval.recipe.id) || 'silent',
      })
    }
    // Monitor power LED indicator
    const ledX = inspX + inspW - 18
    const ledY = actBtnY + 9
    this.pushRect(verts, ledX - 1, ledY - 1, 10, 10, 0.04, 0.05, 0.04, 0.95)
    this.pushRect(verts, ledX, ledY, 8, 8, ...(canCraftNow ? btnAccent : [0.78, 0.34, 0.14]), 0.95)
    this.pushRect(verts, ledX + 1, ledY + 1, 2, 2, 1.0, 1.0, 0.95, 0.55)

    // UNDER-BENCH TOOL DRAWER (Field Pack + Waist Belt)
    const drawerX = bayX
    const drawerY = bayY + bayH + 12
    const drawerW = bayW
    const drawerH = drawerPadH
    this.pushRect(verts, drawerX, drawerY, drawerW, drawerH, ...WB_WOOD_DARK, 0.96)
    this.pushRect(verts, drawerX + 2, drawerY + 2, drawerW - 4, drawerH - 4, 0.17, 0.12, 0.08, 0.96)
    this.pushOutline(verts, drawerX, drawerY, drawerW, drawerH, 1, ...WB_WOOD_LIGHT, 0.48)
    // Centered brass drawer pull tab along top rim
    const pullW = 72
    const pullX = Math.floor(cx - pullW / 2)
    this.pushRect(verts, pullX, drawerY - 3, pullW, 6, ...WB_STEEL_DARK, 0.96)
    this.pushRect(verts, pullX + 6, drawerY - 2, pullW - 12, 4, ...WB_BRASS, 0.88)

    // Field Pack (dynamic grid: 6x2 for 12 slots, 9x3 for 27 slots)
    const packGridW = bpCols * invSlotSize + (bpCols - 1) * invGap
    const packGridX = cx - Math.floor(packGridW / 2)
    const packLabelY = drawerY + 10
    const packGridY = packLabelY + 14
    this.pushTextFit(verts, t('form.ui.crafting.field_pack'), packGridX, packLabelY, packGridW, 1.35, 0.82, 0.72, 0.55, 1.0, true, 1.0)

    for (let row = 0; row < bpRows; row++) {
      for (let col = 0; col < bpCols; col++) {
        const slotIndex = hotbarBase + row * bpCols + col
        if (slotIndex >= inventory.slots.length) continue
        const sx = packGridX + col * (invSlotSize + invGap)
        const sy = packGridY + row * (invSlotSize + invGap)
        const hovered = this.isHovered(sx, sy, invSlotSize, invSlotSize)
        const stack = inventory.slots[slotIndex]
        if (hovered && stack) {
          hoveredLabel = this.getStackDisplayName(stack)
          if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
        }
        this.drawSlot(verts, texVerts, overlayVerts, sx, sy, invSlotSize, stack, false, hovered)
        this.clickTargets.push({ x: sx, y: sy, w: invSlotSize, h: invSlotSize, onClick: (btn, opts) => inventory.clickSlot(slotIndex, btn, opts) })
      }
    }

    // Waist Belt / Hotbar (9 or 10 slots)
    const beltW = hotbarCount * beltSlotSize + (hotbarCount - 1) * invGap
    const beltX = cx - Math.floor(beltW / 2)
    const beltLabelY = packGridY + packGridH + 9
    const beltY = beltLabelY + 14
    const beltTitleKey = hotbarCount > 9 ? 'form.ui.inventory.waist_belt_ctrl' : 'form.ui.inventory.waist_belt'
    this.pushTextFit(verts, t(beltTitleKey), beltX, beltLabelY, beltW, 1.35, 0.82, 0.72, 0.55, 1.0, true, 1.0)

    for (let col = 0; col < hotbarCount; col++) {
      const sx = beltX + col * (beltSlotSize + invGap)
      const isCtrlSlot = col === 9
      const hovered = this.isHovered(sx, beltY, beltSlotSize, beltSlotSize)
      const stack = typeof inventory.getHotbarStack === 'function' ? inventory.getHotbarStack(col) : inventory.slots[col]
      if (hovered && stack) {
        hoveredLabel = this.getStackDisplayName(stack)
        if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
      }
      if (isCtrlSlot) {
        this.pushRect(verts, sx - 2, beltY - 2, beltSlotSize + 4, beltSlotSize + 4, 0.02, 0.12, 0.14, 0.95)
      }
      this.drawSlot(verts, texVerts, overlayVerts, sx, beltY, beltSlotSize, stack, col === inventory.selectedHotbar, hovered)
      this.pushText(overlayVerts, isCtrlSlot ? '0' : String(col + 1), sx + 4, beltY + 4, 1, ...(isCtrlSlot ? [0.28, 0.96, 0.88] : col === inventory.selectedHotbar ? C_GREEN : C_GREEN_DIM))
      if (!isCtrlSlot) {
        this.clickTargets.push({ x: sx, y: beltY, w: beltSlotSize, h: beltSlotSize, onClick: (btn, opts) => inventory.clickSlot(col, btn, opts) })
      }
    }

    const invKey = this.getKeyLabel(state, 'inventory', true)
    const craftBackKey = this.getKeyLabel(state, 'sneak', true)
    const craftConfirmKey = this.getKeyLabel(state, 'jump', true)
    const statusLine = inventory.heldStack
      ? t('form.ui.inventory.held_item', { name: this.getStackDisplayName(inventory.heldStack), count: inventory.heldStack.count })
      : hoveredLabel
        ? t('form.ui.crafting.target', { name: hoveredLabel })
        : state?.inputDevice === 'controller'
          ? t('form.ui.crafting.hint_controller', { key: invKey, back: craftBackKey, confirm: craftConfirmKey })
          : t('form.ui.crafting.hint', { key: invKey })
    this.pushTextCenteredFit(verts, statusLine, cx, by + boxH - 19, boxW - 44, 1.35, ...(hoveredLabel || inventory.heldStack ? [0.98, 0.90, 0.62] : [0.74, 0.66, 0.52]), 1.0, true, 1.0)

    if (inventory.heldStack) {
      this.drawItemIcon(
        cursorTexVerts,
        cursorOverlayVerts,
        inventory.heldStack,
        this.mouseX - invSlotSize / 2,
        this.mouseY - invSlotSize / 2,
        invSlotSize
      )
    } else if (hoveredChestStack) {
      const { w: tipW, h: tipH } = this.getChestPreviewSize(hoveredChestStack)
      const tipX = Math.max(8, Math.min(width - tipW - 8, this.mouseX + 18))
      const tipY = Math.max(8, Math.min(height - tipH - 8, this.mouseY - Math.floor(tipH / 2)))
      const isAmmoBox = hoveredChestStack.item?.id === 'ammo_box'
      const nonEmpty = hasChestContents(hoveredChestStack.contents)
      const title = isAmmoBox
        ? (nonEmpty ? t('form.ui.hud.ammo_box_contents') : t('form.ui.hud.ammo_box_empty'))
        : (nonEmpty ? t('form.ui.hud.chest_contents') : t('form.ui.hud.chest_empty'))
      this.drawChestContentsPreview(overlayVerts, cursorTexVerts, cursorOverlayVerts, hoveredChestStack, tipX, tipY, title)
    }
  }

  // SHARED DIEGETIC SLOT & HOVER CARD HELPERS
  drawStyledSlot(verts, texVerts, overlayVerts, x, y, size, stack, isSelected, hovered, placeholder = '', theme = null) {
    const rimIdle = theme?.rimIdle || [0.10, 0.12, 0.08]
    const rimHov  = theme?.rimHov  || [0.80, 0.64, 0.28]
    const rimSel  = theme?.rimSel  || [0.96, 0.83, 0.46]
    const bgIdle  = theme?.slotBg  || [0.13, 0.15, 0.10]
    const bgHov   = theme?.slotHov || [0.22, 0.26, 0.17]
    const bgSel   = theme?.slotSel || [0.26, 0.24, 0.13]
    const rimHi   = theme?.slotHi  || [0.39, 0.45, 0.29]
    const inkDim  = theme?.inkDim  || [0.72, 0.68, 0.56]
    const emerald = [0.36, 0.84, 0.48]
    const amber   = [0.94, 0.68, 0.22]
    const crimson = [0.90, 0.28, 0.22]
    const brassHi = [0.96, 0.83, 0.46]

    const rimCol = isSelected ? rimSel : hovered ? rimHov : rimIdle
    const rimSize = isSelected ? 2.5 : 2
    this.pushRect(verts, x - rimSize, y - rimSize, size + rimSize * 2, size + rimSize * 2, ...rimCol, 0.98)
    const bg = isSelected ? bgSel : hovered ? bgHov : bgIdle
    this.pushRect(verts, x, y, size, size, ...bg, 0.97)
    this.pushRect(verts, x, y, size, 3, 0.02, 0.03, 0.02, 0.62)
    this.pushRect(verts, x, y, 2, size, 0.02, 0.03, 0.02, 0.48)
    this.pushRect(verts, x, y + size - 1, size, 1, ...rimHi, hovered || isSelected ? 0.36 : 0.16)

    if (stack) {
      this.drawItemIcon(texVerts, overlayVerts, stack, x, y, size)
      const hasCharge = typeof stack.item?.maxCharge === 'number' && stack.item.maxCharge > 0
      const hasAmmo = typeof stack.item?.maxAmmo === 'number' && stack.item.maxAmmo > 0
      if (hasCharge && hasAmmo) {
        const curCharge = typeof stack.charge === 'number' ? stack.charge : stack.item.maxCharge
        const cRatio = Math.max(0, Math.min(1, curCharge / stack.item.maxCharge))
        const barW = size - 8
        const bx = x + 4
        const cby = y + size - 6
        this.pushRect(overlayVerts, bx, cby, barW, 3, 0.04, 0.05, 0.03, 0.95)
        const cFillW = Math.round(barW * cRatio)
        if (cFillW > 0) {
          this.pushRect(overlayVerts, bx, cby, cFillW, 3, ...(cRatio > 0.4 ? emerald : cRatio > 0.15 ? amber : crimson), 0.98)
        }
        if (stack.active && curCharge > 0) {
          this.pushText(overlayVerts, t('form.ui.hud.slot_on'), x + size - 16, y + 4, 1, ...emerald)
        }
        const curAmmo = typeof stack.ammo === 'number' ? Math.max(0, Math.min(stack.item.maxAmmo, stack.ammo)) : 0
        const aRatio = curAmmo / stack.item.maxAmmo
        const aby = y + size - 10
        this.pushRect(overlayVerts, bx, aby, barW, 3, 0.04, 0.05, 0.03, 0.95)
        const aFillW = Math.round(barW * aRatio)
        if (aFillW > 0) {
          this.pushRect(overlayVerts, bx, aby, aFillW, 3, ...(aRatio > 0.35 ? brassHi : crimson), 0.98)
        }
        this.pushText(overlayVerts, String(curAmmo), x + size - (curAmmo >= 10 ? 18 : 11), y + size - 22, 1.2, ...(curAmmo > 0 ? brassHi : crimson))
      } else if (hasCharge) {
        const curCharge = typeof stack.charge === 'number' ? stack.charge : stack.item.maxCharge
        const ratio = Math.max(0, Math.min(1, curCharge / stack.item.maxCharge))
        const barW = size - 8
        const bx = x + 4
        const by = y + size - 7
        this.pushRect(overlayVerts, bx, by, barW, 4, 0.04, 0.05, 0.03, 0.95)
        const fillW = Math.round(barW * ratio)
        if (fillW > 0) {
          this.pushRect(overlayVerts, bx, by, fillW, 4, ...(ratio > 0.4 ? emerald : ratio > 0.15 ? amber : crimson), 0.98)
        }
        if (stack.active && curCharge > 0) {
          this.pushText(overlayVerts, t('form.ui.hud.slot_on'), x + size - 16, y + 4, 1, ...emerald)
        }
      } else if (hasAmmo) {
        const curAmmo = typeof stack.ammo === 'number' ? Math.max(0, Math.min(stack.item.maxAmmo, stack.ammo)) : 0
        const ratio = curAmmo / stack.item.maxAmmo
        const barW = size - 8
        const bx = x + 4
        const by = y + size - 7
        this.pushRect(overlayVerts, bx, by, barW, 4, 0.04, 0.05, 0.03, 0.95)
        const fillW = Math.round(barW * ratio)
        if (fillW > 0) {
          this.pushRect(overlayVerts, bx, by, fillW, 4, ...(ratio > 0.35 ? brassHi : crimson), 0.98)
        }
        this.pushText(overlayVerts, String(curAmmo), x + size - (curAmmo >= 10 ? 18 : 11), y + size - 19, 1.2, ...(curAmmo > 0 ? brassHi : crimson))
      } else if (stack.item?.id === 'floppy_disk') {
        const isDec = Boolean(stack.decrypted)
        const col = isDec ? emerald : brassHi
        this.pushRect(overlayVerts, x + size - 14, y + 3, 11, 11, 0.06, 0.07, 0.04, 0.92)
        this.pushText(overlayVerts, isDec ? 'D' : 'E', x + size - 11, y + 5, 1.0, ...col)
        if (typeof stack.diskId === 'number') {
          this.pushText(overlayVerts, `#${stack.diskId + 1}`, x + 3, y + 4, 1.0, ...col)
        }
      } else if (stack.item?.id === 'vhs_tape') {
        const isWatched = Boolean(stack.watched)
        const col = isWatched ? emerald : amber
        this.pushRect(overlayVerts, x + size - 14, y + 3, 11, 11, 0.06, 0.07, 0.04, 0.92)
        this.pushText(overlayVerts, isWatched ? 'L' : 'U', x + size - 11, y + 5, 1.0, ...col)
        if (typeof stack.tapeId === 'number') {
          this.pushText(overlayVerts, `T${stack.tapeId + 1}`, x + 3, y + 4, 1.0, ...col)
        }
      }
    } else if (placeholder) {
      this.pushTextCenteredFit(overlayVerts, placeholder, x + size / 2, y + size / 2 - 5, size - 6, 1.35, ...inkDim, 0.72, true, 0.9)
    }
  }

  drawItemHoverCard(cursorOverlayVerts, width, height, mx, my, hoveredStack, hoveredEmptyLabel = null, hoveredEmptyHint = null) {
    if (!hoveredStack && !hoveredEmptyLabel) return
    const LEATHER_MAIN  = [0.41, 0.25, 0.13]
    const LEATHER_LIGHT = [0.57, 0.37, 0.21]
    const LEATHER_DARK  = [0.21, 0.12, 0.06]
    const BRASS         = [0.80, 0.64, 0.28]
    const BRASS_HI      = [0.96, 0.83, 0.46]
    const BRASS_DARK    = [0.38, 0.28, 0.11]
    const INK_LIGHT     = [0.95, 0.91, 0.81]
    const INK_DIM       = [0.72, 0.68, 0.56]
    const AMBER         = [0.94, 0.68, 0.22]
    const EMERALD       = [0.36, 0.84, 0.48]
    const CRIMSON       = [0.90, 0.28, 0.22]

    const tipTitle = hoveredStack ? this.getStackDisplayName(hoveredStack) : hoveredEmptyLabel
    const tipLines = []
    if (hoveredStack && hoveredStack.item) {
      const it = hoveredStack.item
      const tags = []
      if (it.category) tags.push(String(it.category).toUpperCase())
      if ((hoveredStack.count || 1) > 1) tags.push(t('form.ui.inventory.tip_qty', { count: hoveredStack.count }))
      if (tags.length > 0) tipLines.push({ text: tags.join(' // '), color: INK_DIM, scale: 1.05 })

      const stats = []
      if (typeof it.defense === 'number' && it.defense > 0) {
        const slotNames = [
          t('form.ui.inventory.slot_helm'),
          t('form.ui.inventory.slot_chest'),
          t('form.ui.inventory.slot_legs'),
          t('form.ui.inventory.slot_boot'),
        ]
        const slotTag = typeof it.armorSlot === 'number' && slotNames[it.armorSlot] ? ` (${slotNames[it.armorSlot]})` : ''
        stats.push({ text: t('form.ui.inventory.tip_def', { value: it.defense }) + slotTag, color: EMERALD })
      }
      if (typeof it.gunDamage === 'number' && it.gunDamage > 0) {
        stats.push({ text: t('form.ui.inventory.tip_dmg', { value: it.gunDamage }), color: BRASS_HI })
      } else if (typeof it.damage === 'number' && it.damage > 0) {
        stats.push({ text: t('form.ui.inventory.tip_dmg', { value: it.damage }), color: BRASS_HI })
      }
      if (typeof it.toolTier === 'number' && it.toolTier > 0) {
        stats.push({ text: t('form.ui.inventory.tip_tier', { value: it.toolTier }), color: INK_LIGHT })
      }
      if (typeof it.maxAmmo === 'number' && it.maxAmmo > 0) {
        const curAmmo = typeof hoveredStack.ammo === 'number' ? Math.max(0, Math.min(it.maxAmmo, hoveredStack.ammo)) : 0
        stats.push({ text: t('form.ui.inventory.tip_ammo', { cur: curAmmo, max: it.maxAmmo }), color: curAmmo > 0 ? BRASS_HI : CRIMSON })
      }
      if (typeof it.maxCharge === 'number' && it.maxCharge > 0) {
        const curCharge = typeof hoveredStack.charge === 'number' ? hoveredStack.charge : it.maxCharge
        const pct = Math.max(0, Math.min(100, Math.round((curCharge / it.maxCharge) * 100)))
        const activeTag = hoveredStack.active && curCharge > 0 ? ' [ON]' : ''
        stats.push({ text: t('form.ui.inventory.tip_charge', { pct }) + activeTag, color: pct > 40 ? EMERALD : pct > 15 ? AMBER : CRIMSON })
      }
      if (typeof it.heal === 'number' && it.heal > 0) {
        stats.push({ text: t('form.ui.inventory.tip_heal', { value: it.heal }), color: EMERALD })
      }
      if (typeof it.restRestore === 'number' && it.restRestore > 0) {
        stats.push({ text: t('form.ui.inventory.tip_rest', { value: it.restRestore }), color: [0.60, 0.86, 0.94] })
      }
      if (it.clearsNegativeEffects) {
        stats.push({ text: t('form.ui.inventory.tip_clears'), color: EMERALD })
      }
      if (it.id === 'floppy_disk') {
        stats.push({
          text: hoveredStack.decrypted ? t('form.ui.inventory.tip_decrypted') : t('form.ui.inventory.tip_encrypted'),
          color: hoveredStack.decrypted ? EMERALD : AMBER,
        })
      } else if (it.id === 'vhs_tape') {
        stats.push({
          text: hoveredStack.watched ? t('form.ui.inventory.tip_watched') : t('form.ui.inventory.tip_unwatched'),
          color: hoveredStack.watched ? EMERALD : AMBER,
        })
      } else if (it.id === 'battery') {
        stats.push({ text: t('form.ui.inventory.tip_battery'), color: BRASS_HI })
      }
      const hoveredBlockDef = it.blockId ? Registry.getBlock(it.blockId) : null
      if (hoveredBlockDef && (hoveredBlockDef.indestructible === true || (typeof hoveredBlockDef.breakTime === 'number' && hoveredBlockDef.breakTime >= 999999))) {
        stats.push({ text: t('form.ui.inventory.tip_unbreakable'), color: CRIMSON })
      }
      if (it.keepOnDeath) {
        stats.push({ text: t('form.ui.inventory.tip_keep'), color: AMBER })
      }
      for (const s of stats) {
        tipLines.push({ text: s.text, color: s.color, scale: 1.15 })
      }
    } else if (hoveredEmptyHint) {
      tipLines.push({ text: hoveredEmptyHint, color: INK_DIM, scale: 1.05 })
    }

    const titleScale = 1.45
    let maxTextW = this.measureText(tipTitle, titleScale)
    for (const ln of tipLines) {
      maxTextW = Math.max(maxTextW, this.measureText(ln.text, ln.scale))
    }
    const padX = 12
    const tipW = Math.max(132, Math.min(280, Math.ceil(maxTextW) + padX * 2))
    const headerH = 26
    const bodyPad = tipLines.length > 0 ? 8 : 0
    const lineStep = 15
    const tipH = headerH + bodyPad + tipLines.length * lineStep + (tipLines.length > 0 ? 4 : 2)

    let tipX = Math.round(mx + 16)
    let tipY = Math.round(my - Math.floor(tipH * 0.45))
    if (tipX + tipW + 8 > width) tipX = Math.round(mx - tipW - 14)
    tipX = Math.max(8, Math.min(width - tipW - 8, tipX))
    tipY = Math.max(8, Math.min(height - tipH - 8, tipY))

    this.pushRect(cursorOverlayVerts, tipX + 4, tipY + 5, tipW, tipH, 0.0, 0.0, 0.0, 0.56)
    this.pushRect(cursorOverlayVerts, tipX, tipY, tipW, tipH, 0.14, 0.16, 0.11, 0.97)
    this.pushRect(cursorOverlayVerts, tipX, tipY, tipW, headerH, ...LEATHER_MAIN, 0.99)
    this.pushRect(cursorOverlayVerts, tipX + 1, tipY + 1, tipW - 2, 2, ...LEATHER_LIGHT, 0.55)
    this.pushRect(cursorOverlayVerts, tipX, tipY + headerH - 1, tipW, 1, ...BRASS_DARK, 0.95)
    this.pushOutline(cursorOverlayVerts, tipX, tipY, tipW, tipH, 2, ...BRASS, 0.95)
    this.pushOutline(cursorOverlayVerts, tipX + 2, tipY + 2, tipW - 4, tipH - 4, 1, ...LEATHER_DARK, 0.65)
    for (const rx of [tipX + 6, tipX + tipW - 6]) {
      this.pushDisc(cursorOverlayVerts, rx, tipY + headerH * 0.5, 1.8, 8, ...BRASS, 0.98)
    }

    this.pushTextCenteredFit(cursorOverlayVerts, tipTitle, tipX + tipW / 2, tipY + 6, tipW - 26, titleScale, ...INK_LIGHT, 1.0, true, 0.95)
    let ly = tipY + headerH + 6
    for (const ln of tipLines) {
      this.pushTextFit(cursorOverlayVerts, ln.text, tipX + padX, ly, tipW - padX * 2, ln.scale, ...ln.color, 1.0, true, 0.9)
      ly += lineStep
    }
  }

  // CHEST / AMMO BOX / TRIAGE CABINET STORAGE SCREEN
  drawContainerUtilityPouch(verts, texVerts, overlayVerts, inventory, pouchX, pouchY, pouchW, pouchH, slotSize, gap = 6, opts = null) {
    const uDefs = Array.isArray(inventory?.utilitySlots) ? inventory.utilitySlots : []
    if (uDefs.length === 0) return opts?.detailed ? null : null
    const styled = Boolean(opts?.styled)
    if (styled) {
      this.pushRect(verts, pouchX + 2, pouchY + 3, pouchW, pouchH, 0.0, 0.0, 0.0, 0.30)
      this.pushRect(verts, pouchX, pouchY, pouchW, pouchH, 0.21, 0.25, 0.16, 0.98)
      this.pushOutline(verts, pouchX, pouchY, pouchW, pouchH, 2, 0.17, 0.21, 0.13, 0.96)
      this.pushRect(verts, pouchX + 2, pouchY + 2, pouchW - 4, 20, 0.21, 0.12, 0.06, 0.98)
      this.pushRect(verts, pouchX + 3, pouchY + 3, pouchW - 6, 17, 0.41, 0.25, 0.13, 0.98)
      this.pushTextCenteredFit(verts, t('form.ui.inventory.utility'), pouchX + pouchW / 2, pouchY + 7, pouchW - 10, 1.2, 0.96, 0.83, 0.46, 1.0, true, 0.95)
    } else {
      this.pushRect(verts, pouchX, pouchY, pouchW, pouchH, ...C_PACK_DARK, 0.96)
      this.pushOutline(verts, pouchX, pouchY, pouchW, pouchH, 2, ...C_GREEN_DIM, 1.0)
      this.pushTextCenteredFit(verts, t('form.ui.inventory.utility'), pouchX + pouchW / 2, pouchY + 8, pouchW - 10, 1.35, ...C_PACK_BRASS, 1.0, true, 1.0)
    }

    const cols = uDefs.length >= 2 ? 2 : 1
    const rows = Math.ceil(uDefs.length / cols)
    const maxSlotW = Math.floor((pouchW - 16 - Math.max(0, cols - 1) * gap) / cols)
    const maxSlotH = Math.floor((pouchH - 30 - Math.max(0, rows - 1) * gap) / rows)
    const uSlotSize = Math.max(30, Math.min(slotSize, maxSlotW, maxSlotH))
    const gridW = cols * uSlotSize + (cols - 1) * gap
    const gridH = rows * uSlotSize + (rows - 1) * gap
    const startX = pouchX + Math.floor((pouchW - gridW) / 2)
    const startY = pouchY + 24 + Math.max(0, Math.floor((pouchH - 30 - gridH) / 2))
    const nowMs = Date.now()
    let hoveredLabel = null
    let hoveredStack = null
    let hoveredEmptyLabel = null

    for (let u = 0; u < uDefs.length; u++) {
      const uDef = uDefs[u]
      const col = u % cols
      const row = Math.floor(u / cols)
      const ux = startX + col * (uSlotSize + gap)
      const uy = startY + row * (uSlotSize + gap)
      const hovered = this.isHovered(ux, uy, uSlotSize, uSlotSize)
      const uStack = inventory.utility?.[u] || null
      if (hovered) {
        if (uStack) {
          hoveredLabel = this.getStackDisplayName(uStack)
          hoveredStack = uStack
        } else {
          const expectedItem = Registry.getItem(uDef.itemId)
          if (expectedItem) {
            hoveredLabel = expectedItem.name
            hoveredEmptyLabel = expectedItem.name
          } else {
            hoveredEmptyLabel = t(uDef.labelKey)
          }
        }
      }
      const flashAt = inventory.utilityFlashAt?.[u] || 0
      const flashAge = nowMs - flashAt
      if (flashAt > 0 && flashAge >= 0 && flashAge < 950) {
        const pulse = (1 - flashAge / 950) * (0.65 + 0.35 * Math.sin(flashAge * 0.025))
        this.pushRect(verts, ux - 3, uy - 3, uSlotSize + 6, uSlotSize + 6, ...C_PACK_BRASS, 0.28 * pulse)
        this.pushOutline(verts, ux - 3, uy - 3, uSlotSize + 6, uSlotSize + 6, 2, ...C_PACK_BRASS, Math.min(1.0, 0.45 + 0.55 * pulse))
      }
      if (styled) {
        this.drawStyledSlot(verts, texVerts, overlayVerts, ux, uy, uSlotSize, uStack, false, hovered, t(uDef.labelKey))
        for (const [rx, ry] of [[ux - 1.5, uy - 1.5], [ux + uSlotSize + 1.5, uy - 1.5], [ux - 1.5, uy + uSlotSize + 1.5], [ux + uSlotSize + 1.5, uy + uSlotSize + 1.5]]) {
          this.pushDisc(verts, rx, ry, 2.0, 8, 0.80, 0.64, 0.28, 0.96)
        }
      } else {
        this.drawSlot(verts, texVerts, overlayVerts, ux, uy, uSlotSize, uStack, false, hovered, t(uDef.labelKey))
        this.pushRect(verts, ux - 2, uy - 2, 4, 4, ...C_PACK_BRASS, 0.9)
        this.pushRect(verts, ux + uSlotSize - 2, uy - 2, 4, 4, ...C_PACK_BRASS, 0.9)
        this.pushRect(verts, ux - 2, uy + uSlotSize - 2, 4, 4, ...C_PACK_BRASS, 0.9)
        this.pushRect(verts, ux + uSlotSize - 2, uy + uSlotSize - 2, 4, 4, ...C_PACK_BRASS, 0.9)
      }
      this.clickTargets.push({ x: ux, y: uy, w: uSlotSize, h: uSlotSize, onClick: (btn, opts2) => inventory.clickUtilitySlot(u, btn, opts2) })
    }
    if (opts?.detailed) {
      return { hoveredLabel, hoveredStack, hoveredEmptyLabel }
    }
    return hoveredLabel
  }

  renderChestScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, state) {
    const modScreen = ModAPI.getScreenOverride('chest')
    if (modScreen) {
      const handled = modScreen({ ui: this, verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, mode: 'chest', state })
      if (handled !== false) return
    }
    const inventory = state.inventory
    const chestSlots = state.chest?.slots || []
    const containerDef = state.chest?.blockId ? Registry.getBlock(state.chest.blockId) : null
    const blockId = containerDef?.id || state.chest?.blockId || 'chest'
    const maxSlots = state.chest?.maxSlots || getContainerSlotCount(containerDef)
    const isDouble = Boolean(state.chest?.isDouble) || (blockId === 'chest' && maxSlots > 8)
    const isAmmoBox = blockId === 'ammo_box' || (Array.isArray(state.chest?.allowedItems) && state.chest.allowedItems.length > 0)
    const isTriage = blockId === 'triage_cabinet'
    const isWoodChest = blockId === 'chest' && !isAmmoBox

    const containerCols = maxSlots > 8 ? 9 : 4
    const containerRows = maxSlots <= 4 ? 1 : Math.ceil(maxSlots / containerCols)
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const uiS = this.uiScale || 1
    const mx = this.mouseX / uiS
    const my = this.mouseY / uiS

    // Olive-Drab Field Pack Palette (matches redesigned inventory)
    const CANVAS_MAIN   = [0.27, 0.32, 0.20]
    const CANVAS_LIGHT  = [0.39, 0.45, 0.29]
    const CANVAS_DARK   = [0.17, 0.21, 0.13]
    const CANVAS_POCKET = [0.21, 0.25, 0.16]
    const CANVAS_WELL   = [0.10, 0.12, 0.07]
    const LEATHER_MAIN  = [0.41, 0.25, 0.13]
    const LEATHER_LIGHT = [0.57, 0.37, 0.21]
    const LEATHER_DARK  = [0.21, 0.12, 0.06]
    const BRASS         = [0.80, 0.64, 0.28]
    const BRASS_HI      = [0.96, 0.83, 0.46]
    const BRASS_DARK    = [0.38, 0.28, 0.11]
    const STITCH        = [0.76, 0.68, 0.47]
    const INK_LIGHT     = [0.95, 0.91, 0.81]
    const INK_DIM       = [0.72, 0.68, 0.56]
    const AMBER         = [0.94, 0.68, 0.22]
    const CRIMSON       = [0.90, 0.28, 0.22]

    // Dynamic theme configuration for the upper container housing
    let theme
    if (isAmmoBox) {
      theme = {
        kind: 'ammo',
        title: t('form.ui.chest.ammo_box_title'),
        subtitle: t('form.ui.chest.ammo_box_subtitle'),
        body: [0.23, 0.29, 0.19],
        lid: [0.28, 0.35, 0.22],
        light: [0.39, 0.47, 0.31],
        dark: [0.10, 0.13, 0.08],
        well: [0.09, 0.11, 0.08],
        accent: [0.92, 0.74, 0.20],
        titleCol: [0.95, 0.84, 0.36],
        subCol: [0.78, 0.80, 0.58],
        slotTheme: {
          slotBg: [0.12, 0.14, 0.10],
          slotHov: [0.21, 0.25, 0.16],
          slotSel: [0.27, 0.24, 0.12],
          rimIdle: [0.08, 0.10, 0.06],
          rimHov: [0.92, 0.74, 0.20],
          rimSel: [0.98, 0.86, 0.42],
          slotHi: [0.40, 0.48, 0.30],
          inkDim: [0.76, 0.74, 0.56],
        },
      }
    } else if (isTriage) {
      theme = {
        kind: 'triage',
        title: t(isDouble ? 'form.ui.chest.triage_double_title' : 'form.ui.chest.triage_title', null, isDouble ? `DOUBLE TRIAGE CABINET // ${maxSlots} SLOTS` : 'TRIAGE CABINET // MEDICAL'),
        subtitle: t('form.ui.chest.triage_subtitle', { slots: maxSlots }, `MEDICAL BAY [${maxSlots} SLOTS]`),
        body: [0.54, 0.57, 0.60],
        lid: [0.68, 0.71, 0.74],
        light: [0.84, 0.86, 0.88],
        dark: [0.18, 0.20, 0.23],
        well: [0.16, 0.19, 0.22],
        accent: [0.86, 0.18, 0.18],
        titleCol: [0.16, 0.18, 0.20],
        subCol: [0.76, 0.82, 0.86],
        slotTheme: {
          slotBg: [0.13, 0.16, 0.19],
          slotHov: [0.21, 0.26, 0.30],
          slotSel: [0.28, 0.22, 0.22],
          rimIdle: [0.09, 0.11, 0.13],
          rimHov: [0.88, 0.30, 0.28],
          rimSel: [0.96, 0.48, 0.44],
          slotHi: [0.42, 0.48, 0.54],
          inkDim: [0.72, 0.77, 0.82],
        },
      }
    } else if (isWoodChest) {
      theme = {
        kind: 'wood',
        title: t(isDouble ? 'form.ui.chest.double_title' : 'form.ui.chest.title', { slots: maxSlots }, isDouble ? `DOUBLE CHEST // ${maxSlots} SLOTS` : 'WOODEN CHEST'),
        subtitle: t(isDouble ? 'form.ui.chest.double_subtitle' : 'form.ui.chest.subtitle', { slots: maxSlots, cols: containerCols, rows: containerRows }, `STORAGE [${containerCols} X ${containerRows}] // NO NESTED CHESTS`),
        body: [0.43, 0.28, 0.15],
        lid: [0.52, 0.35, 0.19],
        light: [0.64, 0.45, 0.26],
        dark: [0.19, 0.11, 0.05],
        well: [0.13, 0.08, 0.04],
        accent: [0.84, 0.66, 0.26],
        titleCol: [0.96, 0.90, 0.76],
        subCol: [0.82, 0.72, 0.54],
        slotTheme: {
          slotBg: [0.16, 0.10, 0.06],
          slotHov: [0.27, 0.18, 0.10],
          slotSel: [0.34, 0.24, 0.11],
          rimIdle: [0.11, 0.07, 0.03],
          rimHov: [0.86, 0.68, 0.28],
          rimSel: [0.98, 0.84, 0.46],
          slotHi: [0.50, 0.34, 0.18],
          inkDim: [0.78, 0.68, 0.52],
        },
      }
    } else {
      const defName = String(containerDef?.name || 'STORAGE CRATE').toUpperCase()
      theme = {
        kind: 'generic',
        title: `${defName} // ${maxSlots} SLOTS`,
        subtitle: t('form.ui.chest.generic_subtitle', { cols: containerCols, rows: containerRows }, `STORAGE [${containerCols} X ${containerRows}]`),
        body: [0.24, 0.27, 0.30],
        lid: [0.30, 0.34, 0.37],
        light: [0.46, 0.50, 0.54],
        dark: [0.10, 0.12, 0.13],
        well: [0.11, 0.13, 0.15],
        accent: [0.78, 0.64, 0.30],
        titleCol: [0.92, 0.94, 0.96],
        subCol: [0.70, 0.74, 0.78],
        slotTheme: {
          slotBg: [0.12, 0.14, 0.16],
          slotHov: [0.21, 0.24, 0.28],
          slotSel: [0.28, 0.25, 0.14],
          rimIdle: [0.08, 0.09, 0.11],
          rimHov: [0.82, 0.68, 0.34],
          rimSel: [0.96, 0.84, 0.48],
          slotHi: [0.42, 0.46, 0.50],
          inkDim: [0.72, 0.76, 0.80],
        },
      }
    }

    const drawRivet = (target, rx, ry, r = 2.6, col = BRASS, hi = BRASS_HI) => {
      this.pushDisc(target, rx, ry + 0.7, r + 0.6, 8, 0.04, 0.04, 0.04, 0.75)
      this.pushDisc(target, rx, ry, r, 8, ...col, 0.98)
      this.pushDisc(target, rx - r * 0.28, ry - r * 0.28, Math.max(1, r * 0.36), 6, ...hi, 0.85)
    }

    // Subtle dark backdrop (no CRT scanlines)
    this.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.02, 0.72)

    const hotbarBase = inventory.hotbarSlots ?? 9
    const totalBackpack = Math.max(0, inventory.slots.length - hotbarBase)
    const bpCols = totalBackpack > 12 ? 9 : 6
    const bpRows = Math.max(1, Math.ceil(totalBackpack / bpCols))
    const gap = (totalBackpack > 12 || maxSlots > 8) ? 5 : 6
    let slotSize = totalBackpack > 12 ? 42 : 48
    const lidH = 42
    const seamGap = 14
    const statusH = 26

    if (containerRows > 2) {
      const maxAvailH = Math.max(300, height - 18 - lidH - 26 - 14 - seamGap - 28 - 10 - 20 - statusH - (containerRows + bpRows + 1) * gap)
      const fitSlot = Math.floor(maxAvailH / (containerRows + bpRows + 1))
      slotSize = Math.max(28, Math.min(slotSize, fitSlot))
    }

    const topBayH = 24 + containerRows * slotSize + Math.max(0, containerRows - 1) * gap + 18
    const topBoxH = lidH + topBayH + 14

    const hotbarCount = typeof inventory.getHotbarCount === 'function' ? inventory.getHotbarCount() : 9
    const uCount = Array.isArray(inventory.utilitySlots) ? inventory.utilitySlots.length : 0
    const utilGap = uCount > 0 ? 12 : 0
    const utilPanelW = uCount > 0 ? (uCount >= 2 ? 108 : 68) : 0
    const packGridW = bpCols * slotSize + Math.max(0, bpCols - 1) * gap
    const packGridH = bpRows * slotSize + Math.max(0, bpRows - 1) * gap
    const combinedPackW = packGridW + (uCount > 0 ? utilGap + utilPanelW : 0)

    const containerGridW = containerCols * slotSize + Math.max(0, containerCols - 1) * gap
    const beltSlotSize = hotbarCount > 9
      ? Math.min(slotSize, Math.floor((Math.min(width - 64, Math.max(560, Math.max(containerGridW, combinedPackW) + 52)) - 48 - (hotbarCount - 1) * gap) / hotbarCount))
      : slotSize
    const beltW = hotbarCount * beltSlotSize + (hotbarCount - 1) * gap

    const boxW = Math.min(width - 24, Math.max(568, Math.max(containerGridW, combinedPackW, beltW) + 56))
    const packBoxH = 26 + packGridH + 12 + 16 + beltSlotSize + 14 + statusH
    const totalH = topBoxH + seamGap + packBoxH
    const topY = Math.max(10, Math.floor(cy - totalH / 2))
    const bx = Math.floor(cx - boxW / 2)
    this.inventoryBounds = { x: bx, y: topY, w: boxW, h: totalH }

    let hoveredLabel = null
    let hoveredStack = null
    let hoveredEmptyLabel = null
    let hoveredEmptyHint = null
    let hoveredChestStack = null

    // 1. DYNAMIC TOP CONTAINER HOUSING
    this.pushRect(verts, bx + 6, topY + 7, boxW, topBoxH, 0.0, 0.0, 0.0, 0.50)
    // Main container shell
    this.pushRect(verts, bx, topY, boxW, topBoxH, ...theme.body, 0.99)
    // Raised lid band across top
    this.pushRect(verts, bx + 2, topY + 2, boxW - 4, lidH, ...theme.lid, 0.99)

    // Container-specific exterior detailing
    if (theme.kind === 'wood') {
      // Wood plank grain bands on lid and lower body
      for (let py = topY + 8; py < topY + topBoxH - 6; py += 12) {
        const hi = ((py - topY) / 12) % 2 === 0
        this.pushRect(verts, bx + 4, py, boxW - 8, 5, ...(hi ? theme.light : theme.dark), hi ? 0.14 : 0.16)
      }
      // Dark iron perimeter frame + vertical plank seam for double chest
      this.pushRect(verts, bx, topY + lidH, boxW, 6, ...theme.dark, 0.96)
      this.pushRect(verts, bx, topY + lidH + 2, boxW, 1.5, 0.36, 0.39, 0.42, 0.45)
      this.pushOutline(verts, bx, topY, boxW, topBoxH, 3, ...theme.dark, 0.98)
      this.pushOutline(verts, bx + 3, topY + 3, boxW - 6, topBoxH - 6, 1, ...theme.light, 0.28)
      // Iron corner brackets + steel rivets
      const strapCol = [0.24, 0.26, 0.28]
      for (const [cxB, cyB] of [[bx + 2, topY + 2], [bx + boxW - 24, topY + 2], [bx + 2, topY + topBoxH - 18], [bx + boxW - 24, topY + topBoxH - 18]]) {
        this.pushRect(verts, cxB, cyB, 22, 16, ...strapCol, 0.92)
        this.pushOutline(verts, cxB, cyB, 22, 16, 1, 0.08, 0.09, 0.10, 0.9)
        drawRivet(verts, cxB + 6, cyB + 8, 2.2, [0.56, 0.60, 0.64], [0.85, 0.88, 0.92])
        drawRivet(verts, cxB + 16, cyB + 8, 2.2, [0.56, 0.60, 0.64], [0.85, 0.88, 0.92])
      }
      if (isDouble) {
        this.pushRect(verts, cx - 2, topY + 4, 4, lidH - 4, ...theme.dark, 0.72)
      }
      // Single brass clasp or twin clasps for double chest
      const claspXs = isDouble ? [cx - Math.floor(boxW * 0.24), cx + Math.floor(boxW * 0.24)] : [cx]
      for (const lx of claspXs) {
        this.pushRect(verts, lx - 12, topY + lidH - 6, 24, 20, ...BRASS_DARK, 0.98)
        this.pushRect(verts, lx - 10, topY + lidH - 4, 20, 16, ...BRASS, 0.98)
        this.pushRect(verts, lx - 9, topY + lidH - 3, 18, 3, ...BRASS_HI, 0.85)
        this.pushRect(verts, lx - 2, topY + lidH + 3, 4, 5, 0.10, 0.07, 0.04, 0.95)
      }
    } else if (theme.kind === 'ammo') {
      // Stamped military steel ribs & olive lid seam
      for (let rx = bx + 28; rx < bx + boxW - 28; rx += 54) {
        this.pushRect(verts, rx, topY + 5, 8, lidH - 8, ...theme.light, 0.12)
      }
      this.pushRect(verts, bx, topY + lidH, boxW, 6, ...theme.dark, 0.98)
      this.pushRect(verts, bx + 2, topY + 2, boxW - 4, 2, ...theme.light, 0.55)
      this.pushOutline(verts, bx, topY, boxW, topBoxH, 2.5, ...theme.dark, 0.98)
      // Stenciled brass bullet icons flanking header (echoes ammo_box_front.png)
      for (const groupX of [bx + 36, bx + boxW - 64]) {
        for (let b = 0; b < 3; b++) {
          const ex = groupX + b * 10
          const ey = topY + 14
          this.pushRect(verts, ex, ey + 5, 6, 12, ...BRASS, 0.92)
          this.pushRect(verts, ex + 1, ey + 1, 4, 5, ...BRASS_HI, 0.95)
          this.pushRect(verts, ex, ey + 15, 6, 2, ...BRASS_DARK, 0.95)
        }
      }
      // Heavy hinged toggle clasp latch centered on lid rim
      this.pushRect(verts, cx - 18, topY + lidH - 8, 36, 20, 0.14, 0.16, 0.12, 0.98)
      this.pushOutline(verts, cx - 18, topY + lidH - 8, 36, 20, 1.5, ...theme.dark, 0.98)
      this.pushRect(verts, cx - 12, topY + lidH - 3, 24, 9, ...BRASS, 0.92)
      this.pushRect(verts, cx - 10, topY + lidH - 2, 20, 2, ...BRASS_HI, 0.85)
      for (const [rx, ry] of [[bx + 14, topY + 14], [bx + boxW - 14, topY + 14], [bx + 14, topY + topBoxH - 12], [bx + boxW - 14, topY + topBoxH - 12]]) {
        drawRivet(verts, rx, ry, 2.6, [0.42, 0.46, 0.36], [0.68, 0.72, 0.60])
      }
    } else if (theme.kind === 'triage') {
      // Clean brushed grey-white medical cabinet with rubber gasket seam & chrome clasps
      for (let sy = topY + 6; sy < topY + lidH - 2; sy += 6) {
        this.pushRect(verts, bx + 4, sy, boxW - 8, 2, 1.0, 1.0, 1.0, 0.08)
      }
      // Dark rubber gasket seal
      this.pushRect(verts, bx, topY + lidH, boxW, 6, ...theme.dark, 0.96)
      this.pushRect(verts, bx + 2, topY + 2, boxW - 4, 2, 1.0, 1.0, 1.0, 0.62)
      this.pushOutline(verts, bx, topY, boxW, topBoxH, 2.5, ...theme.dark, 0.96)
      // Red medical cross badges flanking title
      for (const mxB of [bx + 26, bx + boxW - 50]) {
        const myB = topY + 10
        this.pushRect(verts, mxB, myB, 24, 24, 0.92, 0.94, 0.95, 0.98)
        this.pushOutline(verts, mxB, myB, 24, 24, 1.5, ...theme.dark, 0.85)
        this.pushRect(verts, mxB + 9, myB + 4, 6, 16, ...theme.accent, 0.98)
        this.pushRect(verts, mxB + 4, myB + 9, 16, 6, ...theme.accent, 0.98)
      }
      // Chrome handle clasp(s)
      const latchXs = isDouble ? [cx - Math.floor(boxW * 0.24), cx + Math.floor(boxW * 0.24)] : [cx]
      for (const lx of latchXs) {
        this.pushRect(verts, lx - 16, topY + lidH - 5, 32, 14, 0.72, 0.76, 0.80, 0.98)
        this.pushRect(verts, lx - 14, topY + lidH - 3, 28, 3, 0.95, 0.98, 1.0, 0.9)
        this.pushOutline(verts, lx - 16, topY + lidH - 5, 32, 14, 1.5, ...theme.dark, 0.9)
      }
    } else {
      // Generic industrial riveted crate
      this.pushRect(verts, bx, topY + lidH, boxW, 5, ...theme.dark, 0.96)
      this.pushRect(verts, bx + 2, topY + 2, boxW - 4, 2, ...theme.light, 0.45)
      this.pushOutline(verts, bx, topY, boxW, topBoxH, 2.5, ...theme.dark, 0.98)
      for (const [rx, ry] of [[bx + 14, topY + 14], [bx + boxW - 14, topY + 14], [bx + 14, topY + topBoxH - 12], [bx + boxW - 14, topY + topBoxH - 12]]) {
        drawRivet(verts, rx, ry, 2.6, [0.58, 0.62, 0.66], [0.88, 0.92, 0.96])
      }
    }

    // Header title on lid (shadow off on bright triage steel lid)
    this.pushTextCenteredFit(
      verts,
      theme.title,
      cx,
      topY + 12,
      boxW - 164,
      1.75,
      ...theme.titleCol,
      1.0,
      theme.kind !== 'triage',
      1.0
    )

    // Recessed Upper Container Slot Tray
    const bayX = bx + 18
    const bayY = topY + lidH + 10
    const bayW = boxW - 36
    const bayH = topBayH - 10
    this.pushRect(verts, bayX, bayY, bayW, bayH, ...theme.well, 0.98)
    this.pushRect(verts, bayX + 2, bayY + 2, bayW - 4, 4, 0.02, 0.02, 0.02, 0.55)
    this.pushOutline(verts, bayX, bayY, bayW, bayH, 2, ...theme.dark, 0.95)
    this.pushTextCenteredFit(verts, theme.subtitle, cx, bayY + 7, bayW - 24, 1.2, ...theme.subCol, 0.95, true, 0.9)

    const chestGridX = cx - Math.floor(containerGridW / 2)
    const chestGridY = bayY + 24
    for (let row = 0; row < containerRows; row++) {
      for (let col = 0; col < containerCols; col++) {
        const idx = row * containerCols + col
        if (idx >= maxSlots) continue
        const sx = chestGridX + col * (slotSize + gap)
        const sy = chestGridY + row * (slotSize + gap)
        const hovered = this.isHovered(sx, sy, slotSize, slotSize)
        const stack = chestSlots[idx] || null
        if (hovered && stack) {
          hoveredLabel = this.getStackDisplayName(stack)
          hoveredStack = stack
        }
        this.drawStyledSlot(verts, texVerts, overlayVerts, sx, sy, slotSize, stack, false, hovered, '', theme.slotTheme)
        this.clickTargets.push({
          x: sx,
          y: sy,
          w: slotSize,
          h: slotSize,
          onClick: (btn, opts) => state.onClickChestSlot?.(idx, btn, opts) || 'silent',
        })
      }
    }

    // 2. MATCHING BOTTOM OLIVE-DRAB FIELD PACK
    const packY = topY + topBoxH + seamGap
    // Subtle connecting saddle-leather strap tabs behind gap
    for (const sx of [cx - 170, cx + 146]) {
      this.pushRect(verts, sx, topY + topBoxH - 2, 24, seamGap + 4, ...LEATHER_MAIN, 0.96)
      this.pushOutline(verts, sx, topY + topBoxH - 2, 24, seamGap + 4, 1, ...LEATHER_DARK, 0.92)
    }

    this.pushRect(verts, bx + 6, packY + 7, boxW, packBoxH, 0.0, 0.0, 0.0, 0.48)
    this.pushRect(verts, bx, packY, boxW, packBoxH, ...CANVAS_MAIN, 0.99)
    for (let gy = packY + 4; gy < packY + packBoxH - 4; gy += 10) {
      const hi = ((gy - packY) / 10) % 2 === 0
      this.pushRect(verts, bx + 3, gy, boxW - 6, 4, ...(hi ? CANVAS_LIGHT : CANVAS_DARK), hi ? 0.08 : 0.12)
    }
    this.pushRect(verts, bx, packY, boxW, 3, ...CANVAS_LIGHT, 0.52)
    this.pushOutline(verts, bx, packY, boxW, packBoxH, 2.5, 0.07, 0.09, 0.05, 0.98)
    for (let sx = bx + 14; sx < bx + boxW - 16; sx += 14) {
      this.pushRect(verts, sx, packY + 6, 7, 1.5, ...STITCH, 0.62)
      this.pushRect(verts, sx, packY + packBoxH - 7, 7, 1.5, ...STITCH, 0.62)
    }

    const packGridX = cx - Math.floor(combinedPackW / 2)
    const packLabelY = packY + 11
    const packGridY = packLabelY + 15
    this.pushTextFit(verts, t('form.ui.crafting.field_pack'), packGridX, packLabelY, packGridW, 1.3, ...INK_LIGHT, 0.95, true, 0.9)

    for (let row = 0; row < bpRows; row++) {
      for (let col = 0; col < bpCols; col++) {
        const slotIndex = hotbarBase + row * bpCols + col
        if (slotIndex >= inventory.slots.length) continue
        const sx = packGridX + col * (slotSize + gap)
        const sy = packGridY + row * (slotSize + gap)
        const hovered = this.isHovered(sx, sy, slotSize, slotSize)
        const stack = inventory.slots[slotIndex]
        if (hovered && stack) {
          hoveredLabel = this.getStackDisplayName(stack)
          hoveredStack = stack
          if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
        }
        this.drawStyledSlot(verts, texVerts, overlayVerts, sx, sy, slotSize, stack, false, hovered)
        this.clickTargets.push({
          x: sx,
          y: sy,
          w: slotSize,
          h: slotSize,
          onClick: (btn, opts) => (state.onClickChestPlayerSlot ? state.onClickChestPlayerSlot(slotIndex, btn, opts) : inventory.clickSlot(slotIndex, btn, opts)),
        })
      }
    }

    if (uCount > 0) {
      const utilX = packGridX + packGridW + utilGap
      const utilHov = this.drawContainerUtilityPouch(verts, texVerts, overlayVerts, inventory, utilX, packGridY, utilPanelW, packGridH, Math.min(42, slotSize), 6, { styled: true, detailed: true })
      if (utilHov) {
        if (utilHov.hoveredLabel) hoveredLabel = utilHov.hoveredLabel
        if (utilHov.hoveredStack) hoveredStack = utilHov.hoveredStack
        else if (utilHov.hoveredEmptyLabel) {
          hoveredEmptyLabel = utilHov.hoveredEmptyLabel
          hoveredEmptyHint = t('form.ui.inventory.utility_empty_hint')
        }
      }
    }

    // Waist Belt / Hotbar (9 or 10 slots)
    const beltX = cx - Math.floor(beltW / 2)
    const beltLabelY = packGridY + packGridH + 10
    const beltY = beltLabelY + 15
    const beltTitleKey = hotbarCount > 9 ? 'form.ui.inventory.waist_belt_ctrl' : 'form.ui.inventory.waist_belt'
    this.pushTextFit(verts, t(beltTitleKey), beltX, beltLabelY, beltW, 1.25, ...INK_DIM, 0.95, true, 0.9)

    for (let col = 0; col < hotbarCount; col++) {
      const sx = beltX + col * (beltSlotSize + gap)
      const isCtrlSlot = col === 9
      const hovered = this.isHovered(sx, beltY, beltSlotSize, beltSlotSize)
      const stack = typeof inventory.getHotbarStack === 'function' ? inventory.getHotbarStack(col) : inventory.slots[col]
      if (hovered && stack) {
        hoveredLabel = this.getStackDisplayName(stack)
        hoveredStack = stack
        if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
      }
      if (isCtrlSlot) {
        this.pushRect(verts, sx - 2, beltY - 2, beltSlotSize + 4, beltSlotSize + 4, 0.14, 0.28, 0.30, 0.95)
      }
      this.drawStyledSlot(verts, texVerts, overlayVerts, sx, beltY, beltSlotSize, stack, col === inventory.selectedHotbar, hovered)
      this.pushText(
        overlayVerts,
        isCtrlSlot ? '0' : String(col + 1),
        sx + 4,
        beltY + 4,
        1,
        ...(isCtrlSlot ? [0.46, 0.92, 0.88] : col === inventory.selectedHotbar ? BRASS_HI : INK_DIM)
      )
      if (!isCtrlSlot) {
        this.clickTargets.push({
          x: sx,
          y: beltY,
          w: beltSlotSize,
          h: beltSlotSize,
          onClick: (btn, opts) => (state.onClickChestPlayerSlot ? state.onClickChestPlayerSlot(col, btn, opts) : inventory.clickSlot(col, btn, opts)),
        })
      }
    }

    // Bottom Status / Restriction Hint Bar
    const invKey = this.getKeyLabel(state, 'inventory', true)
    const chestBackKey = this.getKeyLabel(state, 'sneak', true)
    const chestAltKey = this.getKeyLabel(state, 'use', true)
    const blockedNested = inventory.heldStack && isNestableContainerBlocked(inventory.heldStack.item, inventory.heldStack)
    const blockedAmmo = inventory.heldStack && isAmmoBox && !isItemAllowedInContainer(containerDef || state.chest, inventory.heldStack.item)
    const statusLine = inventory.heldStack
      ? blockedNested
        ? t('form.ui.chest.no_nested')
        : blockedAmmo
          ? t('form.ui.chest.ammo_box_only')
          : t('form.ui.inventory.held_item', { name: this.getStackDisplayName(inventory.heldStack), count: inventory.heldStack.count })
      : hoveredLabel
        ? t('form.ui.inventory.hovered_item', { name: hoveredLabel })
        : state?.inputDevice === 'controller'
          ? t('form.ui.chest.hint_controller', { key: invKey, back: chestBackKey, alt: chestAltKey })
          : t('form.ui.chest.hint', { key: invKey })
    const statusCol = (blockedNested || blockedAmmo) ? CRIMSON : (hoveredLabel || inventory.heldStack) ? BRASS_HI : INK_DIM
    this.pushRect(verts, bx + 16, packY + packBoxH - statusH + 2, boxW - 32, statusH - 8, ...CANVAS_WELL, 0.86)
    this.pushOutline(verts, bx + 16, packY + packBoxH - statusH + 2, boxW - 32, statusH - 8, 1, ...LEATHER_DARK, 0.85)
    this.pushTextCenteredFit(verts, statusLine, cx, packY + packBoxH - statusH + 6, boxW - 44, 1.2, ...statusCol, 1.0, true, 0.9)

    // Held Item Icon OR Container Preview OR Leather/Brass Item Hover Box
    if (inventory.heldStack) {
      this.drawItemIcon(
        cursorTexVerts,
        cursorOverlayVerts,
        inventory.heldStack,
        mx - slotSize / 2,
        my - slotSize / 2,
        slotSize
      )
    } else if (hoveredChestStack) {
      const { w: tipW, h: tipH } = this.getChestPreviewSize(hoveredChestStack)
      const tipX = Math.max(8, Math.min(width - tipW - 8, mx + 18))
      const tipY = Math.max(8, Math.min(height - tipH - 8, my - Math.floor(tipH / 2)))
      const hoverIsAmmo = hoveredChestStack.item?.id === 'ammo_box'
      const nonEmpty = hasChestContents(hoveredChestStack.contents)
      const title = hoverIsAmmo
        ? (nonEmpty ? t('form.ui.hud.ammo_box_contents') : t('form.ui.hud.ammo_box_empty'))
        : (nonEmpty ? t('form.ui.hud.chest_contents') : t('form.ui.hud.chest_empty'))
      this.drawChestContentsPreview(overlayVerts, cursorTexVerts, cursorOverlayVerts, hoveredChestStack, tipX, tipY, title)
    } else if (hoveredStack || hoveredEmptyLabel) {
      this.drawItemHoverCard(cursorOverlayVerts, width, height, mx, my, hoveredStack, hoveredEmptyLabel, hoveredEmptyHint)
    }
  }

  // 1-BURNER GAS SKILLET STOVE SCREEN
  renderStoveScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, state) {
    const inventory = state.inventory
    const stove = state.stove
    if (!inventory || !stove) return

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const uiS = this.uiScale || 1
    const mx = this.mouseX / uiS
    const my = this.mouseY / uiS
    const animTime = Number.isFinite(state.time) ? state.time : (performance.now() * 0.001)

    // Field Pack Palette (matches inventory & chest screens)
    const CANVAS_MAIN   = [0.27, 0.32, 0.20]
    const CANVAS_LIGHT  = [0.39, 0.45, 0.29]
    const CANVAS_DARK   = [0.17, 0.21, 0.13]
    const CANVAS_WELL   = [0.10, 0.12, 0.07]
    const LEATHER_MAIN  = [0.41, 0.25, 0.13]
    const LEATHER_DARK  = [0.21, 0.12, 0.06]
    const BRASS_HI      = [0.96, 0.83, 0.46]
    const STITCH        = [0.76, 0.68, 0.47]
    const INK_LIGHT     = [0.96, 0.93, 0.84]
    const INK_DIM       = [0.76, 0.72, 0.60]

    // Retro 1950s Diner Steel & Cherry-Enamel Stove Palette
    const ENAMEL_RED    = [0.60, 0.16, 0.14]
    const ENAMEL_DARK   = [0.28, 0.07, 0.07]
    const ENAMEL_HI     = [0.84, 0.32, 0.27]
    const STEEL_BODY    = [0.66, 0.68, 0.70]
    const STEEL_LIGHT   = [0.84, 0.86, 0.88]
    const STEEL_DARK    = [0.32, 0.34, 0.37]
    const BADGE_BG      = [0.14, 0.15, 0.17]
    const WELL_DARK     = [0.10, 0.11, 0.12]
    const IRON_DARK     = [0.13, 0.13, 0.14]
    const IRON_MID      = [0.22, 0.22, 0.24]
    const IRON_RIM      = [0.38, 0.37, 0.39]
    const PLATE_CREAM   = [0.93, 0.90, 0.83]
    const PLATE_SHADOW  = [0.74, 0.70, 0.63]
    const PLATE_STRIPE  = [0.76, 0.20, 0.16]
    const FLAME_BLUE    = [0.16, 0.56, 1.00]
    const FLAME_CYAN    = [0.46, 0.88, 1.00]
    const FLAME_CORE    = [0.90, 0.98, 1.00]

    const panSlotTheme = {
      slotBg: [0.11, 0.10, 0.10],
      slotHov: [0.22, 0.19, 0.17],
      slotSel: [0.28, 0.22, 0.14],
      rimIdle: [0.06, 0.06, 0.07],
      rimHov: [0.98, 0.66, 0.26],
      rimSel: [1.00, 0.82, 0.42],
      slotHi: [0.40, 0.37, 0.35],
      inkDim: [0.84, 0.80, 0.72],
    }

    const plateSlotTheme = {
      slotBg: [0.82, 0.79, 0.72],
      slotHov: [0.93, 0.90, 0.83],
      slotSel: [0.95, 0.87, 0.68],
      rimIdle: [0.54, 0.50, 0.44],
      rimHov: [0.78, 0.22, 0.18],
      rimSel: [0.92, 0.44, 0.18],
      slotHi: [0.99, 0.97, 0.93],
      inkDim: [0.28, 0.24, 0.20],
    }

    // Backdrop dim + scanlines
    this.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.03, 0.78)
    this.drawScanlines(verts, width, height)

    // Generous, chunky layout metrics scaled to viewport height
    const hotbarBase = inventory.hotbarSlots ?? 9
    const totalBackpack = Math.max(0, inventory.slots.length - hotbarBase)
    const bpCols = totalBackpack > 12 ? 9 : 6
    const bpRows = Math.max(1, Math.ceil(totalBackpack / bpCols))
    const uCount = inventory.utilityDefs?.length || 0
    const uCols = uCount > 0 ? Math.min(2, uCount) : 0
    const hotbarCount = typeof inventory.getHotbarCount === 'function' ? inventory.getHotbarCount() : hotbarBase

    const compact = height < 650
    const slotSize = Math.max(40, Math.min(54, Math.floor((height - (compact ? 290 : 340)) / Math.max(4, bpRows + 1))))
    const gap = 7
    const packGridW = bpCols * slotSize + (bpCols - 1) * gap
    const packGridH = bpRows * slotSize + (bpRows - 1) * gap
    const utilGap = uCount > 0 ? 18 : 0
    const utilPanelW = uCount > 0 ? uCols * Math.min(46, slotSize) + (uCols - 1) * 6 + 24 : 0
    const combinedPackW = packGridW + utilGap + utilPanelW
    const beltSlotSize = Math.min(slotSize, Math.max(36, Math.floor((combinedPackW - (hotbarCount - 1) * gap) / hotbarCount)))
    const beltW = hotbarCount * beltSlotSize + (hotbarCount - 1) * gap

    const boxW = Math.min(width - 28, Math.max(660, combinedPackW + 64, beltW + 64))
    const headerH = compact ? 48 : 56
    const deckPadY = compact ? 8 : 10
    const deckH = compact ? 168 : 196
    const topBoxH = headerH + deckH + deckPadY * 2 + 4
    const seamGap = 14
    const statusH = 34
    const packBoxH = 34 + packGridH + 30 + beltSlotSize + 18 + statusH
    const totalH = topBoxH + seamGap + packBoxH
    const bx = cx - Math.floor(boxW / 2)
    const topY = Math.max(10, cy - Math.floor(totalH / 2))

    this.inventoryBounds = { x: bx, y: topY, w: boxW, h: totalH }

    let hoveredLabel = null
    let hoveredStack = null
    let hoveredChestStack = null
    let hoveredEmptyLabel = null
    let hoveredEmptyHint = null

    const isLit = Boolean(stove.isLit)
    const cookTime = stove.cookTime > 0 ? stove.cookTime : 0
    const progressRatio = cookTime > 0 ? Math.max(0, Math.min(1, (stove.progress || 0) / cookTime)) : 0
    const hasOutput = Boolean(stove.output && stove.output.count > 0)

    // 1. CHUNKY RETRO 1-BURNER GAS RANGE
    this.pushRect(verts, bx + 7, topY + 8, boxW, topBoxH, 0.0, 0.0, 0.0, 0.54)
    this.pushRect(verts, bx, topY, boxW, topBoxH, ...ENAMEL_RED, 0.99)
    this.pushRect(verts, bx, topY, boxW, 6, ...ENAMEL_HI, 0.88)
    this.pushRect(verts, bx, topY + topBoxH - 6, boxW, 6, ...ENAMEL_DARK, 0.94)
    this.pushOutline(verts, bx, topY, boxW, topBoxH, 3, 0.08, 0.04, 0.04, 0.98)

    // Header bar with big, crisp title & subtitle
    this.pushRect(verts, bx + 4, topY + 4, boxW - 8, headerH - 4, ...ENAMEL_DARK, 0.97)
    this.pushRect(verts, bx + 4, topY + headerH - 3, boxW - 8, 3, ...STEEL_LIGHT, 0.78)
    this.pushTextCenteredFit(verts, t('form.ui.stove.title'), cx, topY + (compact ? 7 : 10), boxW - 56, compact ? 1.85 : 2.1, ...INK_LIGHT, 1.0, true, 1.15)
    this.pushTextCenteredFit(verts, t('form.ui.stove.subtitle'), cx, topY + (compact ? 29 : 34), boxW - 56, compact ? 1.1 : 1.25, 0.96, 0.88, 0.72, 0.95, true, 0.95)

    // Corner steel rivets
    for (const [rx, ry] of [
      [bx + 11, topY + 11],
      [bx + boxW - 17, topY + 11],
      [bx + 11, topY + topBoxH - 17],
      [bx + boxW - 17, topY + topBoxH - 17],
    ]) {
      this.pushRect(verts, rx, ry, 6, 6, ...STEEL_LIGHT, 0.92)
      this.pushRect(verts, rx + 2, ry + 2, 3, 3, ...STEEL_DARK, 0.82)
    }

    // Brushed stainless-steel cooktop deck
    const deckX = bx + 16
    const deckY = topY + headerH + deckPadY
    const deckW = boxW - 32
    this.pushRect(verts, deckX, deckY, deckW, deckH, ...STEEL_BODY, 0.98)
    for (let gy = deckY + 4; gy < deckY + deckH - 4; gy += 6) {
      const hi = ((gy - deckY) / 6) % 2 === 0
      this.pushRect(verts, deckX + 2, gy, deckW - 4, 2, ...(hi ? STEEL_LIGHT : STEEL_DARK), hi ? 0.22 : 0.14)
    }
    this.pushRect(verts, deckX, deckY, deckW, 4, ...STEEL_LIGHT, 0.68)
    this.pushOutline(verts, deckX, deckY, deckW, deckH, 2.5, ...STEEL_DARK, 0.96)

    // Dedicated bottom lane for crisp high-contrast nameplate badges (zero overlap with burner/handle/plate!)
    const badgeH = 24
    const badgeY = deckY + deckH - badgeH - 7
    const drawNameBadge = (label, centerX, badgeW, active = false) => {
      const lx = centerX - Math.floor(badgeW / 2)
      this.pushRect(verts, lx, badgeY, badgeW, badgeH, ...BADGE_BG, 0.96)
      this.pushOutline(verts, lx, badgeY, badgeW, badgeH, 1.5, ...(active ? [0.46, 0.88, 1.00] : STEEL_LIGHT), active ? 0.92 : 0.65)
      this.pushTextCenteredFit(verts, label, centerX, badgeY + 6, badgeW - 10, compact ? 1.15 : 1.32, ...(active ? [0.68, 0.95, 1.00] : INK_LIGHT), 1.0, true, 0.95)
    }

    // Center row for knob / burner / progress / plate (clear space above badges!)
    const availAboveBadge = badgeY - deckY - 6
    const elemCy = deckY + Math.floor(availAboveBadge / 2) + 2
    const wellR = compact ? 54 : 62
    const panOuter = compact ? 42 : 48
    const panInner = compact ? 35 : 40
    const stoveSlotSize = compact ? 50 : 58
    const plateR = compact ? 40 : 46

    // Horizontal layout coordinates anchored across deckW
    const knobCx = deckX + 74
    const panCx = cx - Math.floor(deckW * 0.11)
    const progW = Math.max(96, Math.min(132, Math.floor(deckW * 0.20)))
    const progH = 22
    const progX = panCx + wellR + 24
    const plateCx = progX + progW + 24 + plateR

    // LEFT GAS CONTROL KNOB
    const knobBezel = compact ? 54 : 62
    const knobDial = compact ? 38 : 44
    this.pushRect(verts, knobCx - knobBezel / 2, elemCy - knobBezel / 2, knobBezel, knobBezel, ...STEEL_DARK, 0.96)
    this.pushOutline(verts, knobCx - knobBezel / 2, elemCy - knobBezel / 2, knobBezel, knobBezel, 2.5, 0.08, 0.09, 0.10, 0.96)
    this.pushRect(verts, knobCx - knobDial / 2, elemCy - knobDial / 2, knobDial, knobDial, 0.11, 0.11, 0.13, 0.99)
    this.pushOutline(verts, knobCx - knobDial / 2, elemCy - knobDial / 2, knobDial, knobDial, 2, ...STEEL_LIGHT, 0.72)
    if (isLit) {
      this.pushRect(verts, knobCx - 2, elemCy - 5, 22, 10, ...ENAMEL_HI, 0.98)
      this.pushRect(verts, knobCx + 10, elemCy - 3, 8, 6, 1.0, 0.95, 0.82, 0.99)
    } else {
      this.pushRect(verts, knobCx - 5, elemCy - 20, 10, 22, ...STEEL_LIGHT, 0.96)
      this.pushRect(verts, knobCx - 3, elemCy - 18, 6, 8, ...ENAMEL_HI, 0.96)
    }
    const ledPulse = isLit ? (0.76 + 0.24 * Math.sin(animTime * 8.5)) : 0.65
    const ledCol = isLit ? [0.28, 0.88, 1.00] : [0.34, 0.82, 0.44]
    this.pushRect(verts, knobCx - 8, elemCy + knobBezel / 2 + 6, 16, 8, ...ledCol, ledPulse)
    this.pushOutline(verts, knobCx - 8, elemCy + knobBezel / 2 + 6, 16, 8, 1.5, 0.08, 0.08, 0.09, 0.96)
    drawNameBadge(isLit ? 'GAS ON' : 'AUTO', knobCx, 96, isLit)

    // SINGLE GAS BURNER & CAST-IRON SKILLET
    this.pushRect(verts, panCx - wellR, elemCy - wellR, wellR * 2, wellR * 2, ...WELL_DARK, 0.98)
    this.pushRect(verts, panCx - wellR + 6, elemCy - wellR + 6, wellR * 2 - 12, wellR * 2 - 12, 0.06, 0.07, 0.08, 0.98)
    this.pushOutline(verts, panCx - wellR, elemCy - wellR, wellR * 2, wellR * 2, 2.5, ...STEEL_DARK, 0.96)

    // Heavy cast-iron grate bars
    this.pushRect(verts, panCx - wellR + 3, elemCy - 5, wellR * 2 - 6, 10, ...IRON_MID, 0.97)
    this.pushRect(verts, panCx - 5, elemCy - wellR + 3, 10, wellR * 2 - 6, ...IRON_MID, 0.97)
    for (let i = -3; i <= 3; i++) {
      if (Math.abs(i) < 2) continue
      const ox = i * Math.round(wellR * 0.25)
      this.pushRect(verts, panCx + ox - 4, elemCy + ox - 4, 8, 8, ...IRON_MID, 0.94)
      this.pushRect(verts, panCx + ox - 4, elemCy - ox - 4, 8, 8, ...IRON_MID, 0.94)
    }

    // Animated Blue/Cyan Gas Flame Ring around burner when cooking
    if (isLit) {
      const flameCount = 14
      const ringR = wellR - 9
      for (let i = 0; i < flameCount; i++) {
        const ang = (i / flameCount) * Math.PI * 2 + Math.sin(animTime * 6.5 + i * 1.3) * 0.08
        const flick = 0.72 + 0.28 * Math.sin(animTime * 15 + i * 2.1)
        const fx = panCx + Math.cos(ang) * ringR
        const fy = elemCy + Math.sin(ang) * ringR
        const fw = Math.round(11 + flick * 5)
        const fh = Math.round(11 + flick * 6)
        this.pushRect(verts, fx - fw / 2, fy - fh / 2, fw, fh, ...FLAME_BLUE, 0.70 * flick)
        this.pushRect(verts, fx - fw * 0.34, fy - fh * 0.34, fw * 0.68, fh * 0.68, ...FLAME_CYAN, 0.88 * flick)
        this.pushRect(verts, fx - fw * 0.16, fy - fh * 0.16, fw * 0.32, fh * 0.32, ...FLAME_CORE, 0.94 * flick)
      }
      this.pushRect(verts, panCx - panOuter - 4, elemCy - panOuter - 4, (panOuter + 4) * 2, (panOuter + 4) * 2, ...FLAME_CYAN, 0.11 + 0.04 * Math.sin(animTime * 10))
    }

    // Cast-iron skillet handle extending horizontally to the left (stays completely clear of SKILLET badge)
    const hLen = Math.max(36, Math.min(64, panCx - knobCx - panOuter - 28))
    if (hLen > 18) {
      const hx = panCx - panOuter - hLen + 6
      const hy = elemCy - 8
      this.pushRect(verts, hx, hy + 2, hLen, 16, 0.0, 0.0, 0.0, 0.38)
      this.pushRect(verts, hx, hy, hLen, 14, ...IRON_DARK, 0.99)
      this.pushRect(verts, hx + 2, hy + 2, hLen - 4, 4, ...IRON_RIM, 0.72)
      this.pushRect(verts, hx + 5, hy + 5, 6, 4, ...STEEL_BODY, 0.75) // hanging hole
      // Rivets at skillet collar
      this.pushRect(verts, panCx - panOuter - 2, hy + 3, 3, 3, ...STEEL_LIGHT, 0.9)
      this.pushRect(verts, panCx - panOuter - 2, hy + 9, 3, 3, ...STEEL_LIGHT, 0.9)
    }

    // Cast-iron skillet body
    this.pushRect(verts, panCx - panOuter + 5, elemCy - panOuter + 6, panOuter * 2, panOuter * 2, 0.0, 0.0, 0.0, 0.48)
    this.pushRect(verts, panCx - panOuter, elemCy - panOuter + 9, panOuter * 2, panOuter * 2 - 18, ...IRON_DARK, 0.99)
    this.pushRect(verts, panCx - panOuter + 9, elemCy - panOuter, panOuter * 2 - 18, panOuter * 2, ...IRON_DARK, 0.99)
    this.pushRect(verts, panCx - panOuter + 3, elemCy - panOuter + 3, panOuter * 2 - 6, panOuter * 2 - 6, ...IRON_RIM, 0.90)
    this.pushRect(verts, panCx - panInner, elemCy - panInner, panInner * 2, panInner * 2, 0.09, 0.09, 0.10, 0.99)
    this.pushOutline(verts, panCx - panInner, elemCy - panInner, panInner * 2, panInner * 2, 2, 0.30, 0.29, 0.31, 0.88)

    // Interactive PAN Input Slot centered in skillet
    const panSlotX = panCx - Math.floor(stoveSlotSize / 2)
    const panSlotY = elemCy - Math.floor(stoveSlotSize / 2)
    const panHovered = this.isHovered(panSlotX - 6, panSlotY - 6, stoveSlotSize + 12, stoveSlotSize + 12)
    if (panHovered) {
      if (stove.input) {
        hoveredLabel = this.getStackDisplayName(stove.input)
        hoveredStack = stove.input
      } else {
        hoveredEmptyLabel = 'SKILLET PAN'
        hoveredEmptyHint = t('form.ui.stove.empty_hint')
      }
    }
    this.drawStyledSlot(verts, texVerts, overlayVerts, panSlotX, panSlotY, stoveSlotSize, stove.input || null, isLit, panHovered, 'RAW', panSlotTheme)
    this.clickTargets.push({
      x: panSlotX - 6,
      y: panSlotY - 6,
      w: stoveSlotSize + 12,
      h: stoveSlotSize + 12,
      onClick: (btn, opts) => state.onClickStovePan?.(btn, opts) || 'silent',
    })

    // Rising steam wisps above skillet when lit
    if (isLit) {
      for (let i = 0; i < 5; i++) {
        const phase = (animTime * 0.88 + i * 0.20) % 1
        const sx = panCx - 24 + i * 12 + Math.sin(animTime * 3.4 + i * 2.0) * 6
        const sy = elemCy - 28 - phase * 34
        const alpha = (1 - phase) * 0.48
        const sz = 5 + Math.round(phase * 5)
        this.pushRect(overlayVerts, sx, sy, sz, sz + 3, 0.96, 0.98, 1.0, alpha)
      }
    }

    drawNameBadge('SKILLET', panCx, 112, isLit)

    // CHUNKY PROGRESS BAR
    const progY = elemCy - Math.floor(progH / 2)
    this.pushRect(verts, progX, progY, progW, progH, 0.11, 0.11, 0.13, 0.98)
    this.pushOutline(verts, progX, progY, progW, progH, 2, 0.24, 0.24, 0.26, 0.96)
    if (progressRatio > 0) {
      const fillW = Math.max(3, Math.round((progW - 6) * progressRatio))
      this.pushRect(verts, progX + 3, progY + 3, fillW, progH - 6, 0.98, 0.56, 0.12, 0.99)
      this.pushRect(verts, progX + 3, progY + 3, fillW, 5, 1.0, 0.86, 0.38, 0.92)
    }
    // Arrow head right of bar
    this.pushRect(verts, progX + progW + 2, progY + 3, 5, progH - 6, progressRatio > 0.85 ? 1.0 : 0.36, progressRatio > 0.85 ? 0.72 : 0.36, progressRatio > 0.85 ? 0.20 : 0.38, 0.96)
    this.pushRect(verts, progX + progW + 7, progY + 6, 4, progH - 12, progressRatio > 0.95 ? 1.0 : 0.36, progressRatio > 0.95 ? 0.72 : 0.36, progressRatio > 0.95 ? 0.20 : 0.38, 0.96)

    const pct = Math.round(progressRatio * 100)
    const statusText = isLit
      ? `${t('form.ui.stove.cooking')} ${pct}%`
      : hasOutput
        ? t('form.ui.stove.done')
        : t('form.ui.stove.ready')
    const statusBadgeW = progW + 20
    const statusBadgeX = progX + Math.floor(progW / 2) - Math.floor(statusBadgeW / 2)
    const statusTextCol = isLit ? [1.0, 0.76, 0.30] : hasOutput ? [0.46, 0.92, 0.52] : INK_LIGHT
    this.pushRect(verts, statusBadgeX, progY - 30, statusBadgeW, 24, ...BADGE_BG, 0.95)
    this.pushOutline(verts, statusBadgeX, progY - 30, statusBadgeW, 24, 1.5, ...(isLit ? [0.98, 0.58, 0.16] : hasOutput ? [0.34, 0.80, 0.42] : STEEL_DARK), 0.9)
    this.pushTextCenteredFit(verts, statusText, progX + Math.floor(progW / 2), progY - 24, statusBadgeW - 10, compact ? 1.15 : 1.30, ...statusTextCol, 1.0, true, 0.95)

    // OUTPUT CERAMIC DINER PLATE
    this.pushRect(verts, plateCx - plateR + 5, elemCy - plateR + 6, plateR * 2, plateR * 2, 0.0, 0.0, 0.0, 0.38)
    this.pushRect(verts, plateCx - plateR, elemCy - plateR + 8, plateR * 2, plateR * 2 - 16, ...PLATE_CREAM, 0.99)
    this.pushRect(verts, plateCx - plateR + 8, elemCy - plateR, plateR * 2 - 16, plateR * 2, ...PLATE_CREAM, 0.99)
    this.pushOutline(verts, plateCx - plateR + 6, elemCy - plateR + 6, plateR * 2 - 12, plateR * 2 - 12, 2.5, ...PLATE_STRIPE, 0.90)
    this.pushRect(verts, plateCx - plateR + 12, elemCy - plateR + 12, plateR * 2 - 24, plateR * 2 - 24, ...PLATE_SHADOW, 0.38)

    const outSlotX = plateCx - Math.floor(stoveSlotSize / 2)
    const outSlotY = elemCy - Math.floor(stoveSlotSize / 2)
    const outHovered = this.isHovered(outSlotX - 6, outSlotY - 6, stoveSlotSize + 12, stoveSlotSize + 12)
    if (outHovered) {
      if (stove.output) {
        hoveredLabel = this.getStackDisplayName(stove.output)
        hoveredStack = stove.output
      } else {
        hoveredEmptyLabel = 'SERVING PLATE'
        hoveredEmptyHint = t('form.ui.stove.output_hint')
      }
    }
    this.drawStyledSlot(verts, texVerts, overlayVerts, outSlotX, outSlotY, stoveSlotSize, stove.output || null, hasOutput, outHovered, '', plateSlotTheme)
    this.clickTargets.push({
      x: outSlotX - 6,
      y: outSlotY - 6,
      w: stoveSlotSize + 12,
      h: stoveSlotSize + 12,
      onClick: (btn, opts) => state.onClickStoveOutput?.(btn, opts) || 'silent',
    })

    drawNameBadge('PLATE', plateCx, 102, hasOutput)

    // 2. MATCHING BOTTOM OLIVE-DRAB FIELD PACK
    const packY = topY + topBoxH + seamGap
    for (const sx of [cx - 190, cx + 162]) {
      this.pushRect(verts, sx, topY + topBoxH - 2, 28, seamGap + 4, ...LEATHER_MAIN, 0.96)
      this.pushOutline(verts, sx, topY + topBoxH - 2, 28, seamGap + 4, 1.5, ...LEATHER_DARK, 0.92)
    }

    this.pushRect(verts, bx + 7, packY + 8, boxW, packBoxH, 0.0, 0.0, 0.0, 0.50)
    this.pushRect(verts, bx, packY, boxW, packBoxH, ...CANVAS_MAIN, 0.99)
    for (let gy = packY + 4; gy < packY + packBoxH - 4; gy += 10) {
      const hi = ((gy - packY) / 10) % 2 === 0
      this.pushRect(verts, bx + 3, gy, boxW - 6, 4, ...(hi ? CANVAS_LIGHT : CANVAS_DARK), hi ? 0.08 : 0.12)
    }
    this.pushRect(verts, bx, packY, boxW, 4, ...CANVAS_LIGHT, 0.54)
    this.pushOutline(verts, bx, packY, boxW, packBoxH, 2.5, 0.07, 0.09, 0.05, 0.98)
    for (let sx = bx + 14; sx < bx + boxW - 16; sx += 14) {
      this.pushRect(verts, sx, packY + 6, 7, 1.5, ...STITCH, 0.62)
      this.pushRect(verts, sx, packY + packBoxH - 7, 7, 1.5, ...STITCH, 0.62)
    }

    const packGridX = cx - Math.floor(combinedPackW / 2)
    const packLabelY = packY + 12
    const packGridY = packLabelY + 20
    this.pushTextFit(verts, t('form.ui.stove.pack'), packGridX, packLabelY, packGridW, 1.5, ...INK_LIGHT, 0.98, true, 1.05)

    for (let row = 0; row < bpRows; row++) {
      for (let col = 0; col < bpCols; col++) {
        const slotIndex = hotbarBase + row * bpCols + col
        if (slotIndex >= inventory.slots.length) continue
        const sx = packGridX + col * (slotSize + gap)
        const sy = packGridY + row * (slotSize + gap)
        const hovered = this.isHovered(sx, sy, slotSize, slotSize)
        const stack = inventory.slots[slotIndex]
        if (hovered && stack) {
          hoveredLabel = this.getStackDisplayName(stack)
          hoveredStack = stack
          if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
        }
        this.drawStyledSlot(verts, texVerts, overlayVerts, sx, sy, slotSize, stack, false, hovered)
        this.clickTargets.push({
          x: sx,
          y: sy,
          w: slotSize,
          h: slotSize,
          onClick: (btn, opts) => (state.onClickStovePlayerSlot ? state.onClickStovePlayerSlot(slotIndex, btn, opts) : inventory.clickSlot(slotIndex, btn, opts)),
        })
      }
    }

    if (uCount > 0) {
      const utilX = packGridX + packGridW + utilGap
      const utilHov = this.drawContainerUtilityPouch(verts, texVerts, overlayVerts, inventory, utilX, packGridY, utilPanelW, packGridH, Math.min(46, slotSize), 6, { styled: true, detailed: true })
      if (utilHov) {
        if (utilHov.hoveredLabel) hoveredLabel = utilHov.hoveredLabel
        if (utilHov.hoveredStack) hoveredStack = utilHov.hoveredStack
        else if (utilHov.hoveredEmptyLabel) {
          hoveredEmptyLabel = utilHov.hoveredEmptyLabel
          hoveredEmptyHint = t('form.ui.inventory.utility_empty_hint')
        }
      }
    }

    const beltX = cx - Math.floor(beltW / 2)
    const beltLabelY = packGridY + packGridH + 12
    const beltY = beltLabelY + 18
    this.pushTextFit(verts, t('form.ui.stove.belt'), beltX, beltLabelY, beltW, 1.45, ...INK_DIM, 0.98, true, 1.05)

    for (let col = 0; col < hotbarCount; col++) {
      const sx = beltX + col * (beltSlotSize + gap)
      const isCtrlSlot = col === 9
      const hovered = this.isHovered(sx, beltY, beltSlotSize, beltSlotSize)
      const stack = typeof inventory.getHotbarStack === 'function' ? inventory.getHotbarStack(col) : inventory.slots[col]
      if (hovered && stack) {
        hoveredLabel = this.getStackDisplayName(stack)
        hoveredStack = stack
        if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
      }
      if (isCtrlSlot) {
        this.pushRect(verts, sx - 2, beltY - 2, beltSlotSize + 4, beltSlotSize + 4, 0.14, 0.28, 0.30, 0.95)
      }
      this.drawStyledSlot(verts, texVerts, overlayVerts, sx, beltY, beltSlotSize, stack, col === inventory.selectedHotbar, hovered)
      this.pushText(
        overlayVerts,
        isCtrlSlot ? '0' : String(col + 1),
        sx + 4,
        beltY + 4,
        1.15,
        ...(isCtrlSlot ? [0.46, 0.92, 0.88] : col === inventory.selectedHotbar ? BRASS_HI : INK_DIM)
      )
      if (!isCtrlSlot) {
        this.clickTargets.push({
          x: sx,
          y: beltY,
          w: beltSlotSize,
          h: beltSlotSize,
          onClick: (btn, opts) => (state.onClickStovePlayerSlot ? state.onClickStovePlayerSlot(col, btn, opts) : inventory.clickSlot(col, btn, opts)),
        })
      }
    }

    const statusLine = inventory.heldStack
      ? t('form.ui.inventory.held_item', { name: this.getStackDisplayName(inventory.heldStack), count: inventory.heldStack.count })
      : hoveredLabel
        ? t('form.ui.inventory.hovered_item', { name: hoveredLabel })
        : t('form.ui.stove.close_hint')
    const statusCol = (hoveredLabel || inventory.heldStack) ? BRASS_HI : INK_DIM
    this.pushRect(verts, bx + 18, packY + packBoxH - statusH + 2, boxW - 36, statusH - 8, ...CANVAS_WELL, 0.90)
    this.pushOutline(verts, bx + 18, packY + packBoxH - statusH + 2, boxW - 36, statusH - 8, 1.5, ...LEATHER_DARK, 0.88)
    this.pushTextCenteredFit(verts, statusLine, cx, packY + packBoxH - statusH + 8, boxW - 52, 1.38, ...statusCol, 1.0, true, 1.05)

    if (inventory.heldStack) {
      this.drawItemIcon(
        cursorTexVerts,
        cursorOverlayVerts,
        inventory.heldStack,
        mx - slotSize / 2,
        my - slotSize / 2,
        slotSize
      )
    } else if (hoveredChestStack) {
      const { w: tipW, h: tipH } = this.getChestPreviewSize(hoveredChestStack)
      const tipX = Math.max(8, Math.min(width - tipW - 8, mx + 18))
      const tipY = Math.max(8, Math.min(height - tipH - 8, my - Math.floor(tipH / 2)))
      const hoverIsAmmo = hoveredChestStack.item?.id === 'ammo_box'
      const nonEmpty = hasChestContents(hoveredChestStack.contents)
      const title = hoverIsAmmo
        ? (nonEmpty ? t('form.ui.hud.ammo_box_contents') : t('form.ui.hud.ammo_box_empty'))
        : (nonEmpty ? t('form.ui.hud.chest_contents') : t('form.ui.hud.chest_empty'))
      this.drawChestContentsPreview(overlayVerts, cursorTexVerts, cursorOverlayVerts, hoveredChestStack, tipX, tipY, title)
    } else if (hoveredStack || hoveredEmptyLabel) {
      this.drawItemHoverCard(cursorOverlayVerts, width, height, mx, my, hoveredStack, hoveredEmptyLabel, hoveredEmptyHint)
    }
  }

  // CORPSE GEAR RECOVERY SCREEN (27 SLOTS, 9 X 3)
  renderCorpseScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, state) {
    const inventory = state.inventory
    const corpse = state.corpse
    if (!corpse || !inventory) return

    const corpseSlots = Array.isArray(corpse.slots) ? corpse.slots : []
    const maxSlots = corpseSlots.length > 0 ? corpseSlots.length : 27
    const cols = 9
    const rows = Math.max(1, Math.ceil(maxSlots / cols))
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.02, 0.01, 0.78)
    this.drawScanlines(verts, width, height)

    const hotbarBase = inventory.hotbarSlots ?? 9
    const totalBackpack = Math.max(0, inventory.slots.length - hotbarBase)
    const bpCols = totalBackpack > 12 ? 9 : 6
    const bpRows = Math.max(1, Math.ceil(totalBackpack / bpCols))
    const slotSize = totalBackpack > 12 ? 40 : 46
    const gap = 5
    const gridW = cols * slotSize + (cols - 1) * gap
    const gridH = rows * slotSize + (rows - 1) * gap
    const bayH = 34 + gridH + 10
    const uCount = Array.isArray(inventory.utilitySlots) ? inventory.utilitySlots.length : 0
    const utilGap = uCount > 0 ? 12 : 0
    const utilPanelW = uCount > 0 ? (uCount >= 2 ? 102 : 64) : 0
    const packRowNeededW = bpCols * slotSize + Math.max(0, bpCols - 1) * gap + utilGap + utilPanelW
    const boxW = Math.min(Math.max(540, gridW + 36, packRowNeededW + 36), width - 24)
    const boxH = Math.min(height - 16, 54 + bayH + 10 + 15 + (bpRows * slotSize + Math.max(0, bpRows - 1) * gap) + 8 + 15 + slotSize + 34)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)
    this.inventoryBounds = { x: bx, y: by, w: boxW, h: boxH }

    const ownerName = corpse.ownerName ? String(corpse.ownerName).trim().slice(0, 16) : ''
    const title = ownerName
      ? t('form.ui.corpse.title_owner', { name: ownerName })
      : t('form.ui.corpse.title')
    this.drawTerminalBox(verts, bx, by, boxW, boxH, title, 0.97)

    let hoveredLabel = null
    let hoveredChestStack = null

    const bayX = bx + 18
    const bayY = by + 54
    const bayW = boxW - 36
    this.pushRect(verts, bayX, bayY, bayW, bayH, ...C_PANEL_IN, 0.95)
    this.pushOutline(verts, bayX, bayY, bayW, bayH, 2, ...C_GREEN_DIM, 1.0)

    const btnH = 20
    const closeBtnW = 92
    const lootBtnW = 92
    const closeBtnX = bayX + bayW - 10 - closeBtnW
    const lootBtnX = closeBtnX - 6 - lootBtnW
    const btnY = bayY + 7
    const subtitleMaxW = Math.max(80, lootBtnX - (bayX + 12) - 8)
    this.pushTextFit(verts, t('form.ui.corpse.subtitle'), bayX + 12, bayY + 11, subtitleMaxW, 1.4, ...C_GREEN_DIM, 1.0, true, 1.0)

    const hasAnyItems = corpseSlots.some((s) => s && s.count > 0)
    const lootHov = hasAnyItems && this.isHovered(lootBtnX, btnY, lootBtnW, btnH)
    this.pushRect(verts, lootBtnX, btnY, lootBtnW, btnH, ...(lootHov ? C_GREEN_DARK : C_PANEL), 1.0)
    this.pushOutline(verts, lootBtnX, btnY, lootBtnW, btnH, 1, ...(hasAnyItems ? (lootHov ? C_GREEN : C_GREEN_DIM) : [0.22, 0.28, 0.24]), 1.0)
    this.pushTextCenteredFit(
      verts,
      t('form.ui.corpse.loot_all'),
      lootBtnX + Math.floor(lootBtnW / 2),
      btnY + 5,
      lootBtnW - 10,
      1.3,
      ...(hasAnyItems ? C_GREEN : C_GREEN_DIM),
      1.0,
      true,
      1.0
    )
    if (hasAnyItems) {
      this.clickTargets.push({
        x: lootBtnX,
        y: btnY,
        w: lootBtnW,
        h: btnH,
        onClick: () => state.onLootAllCorpse?.() || 'equip',
      })
    }

    const closeHov = this.isHovered(closeBtnX, btnY, closeBtnW, btnH)
    this.pushRect(verts, closeBtnX, btnY, closeBtnW, btnH, ...(closeHov ? C_GREEN_DARK : C_PANEL), 1.0)
    this.pushOutline(verts, closeBtnX, btnY, closeBtnW, btnH, 1, ...(closeHov ? C_GREEN : C_GREEN_DIM), 1.0)
    this.pushTextCenteredFit(
      verts,
      t('form.ui.corpse.close'),
      closeBtnX + Math.floor(closeBtnW / 2),
      btnY + 5,
      closeBtnW - 10,
      1.3,
      ...C_GREEN,
      1.0,
      true,
      1.0
    )
    this.clickTargets.push({
      x: closeBtnX,
      y: btnY,
      w: closeBtnW,
      h: btnH,
      onClick: () => state.onCloseCorpse?.() || 'click',
    })

    const gridX = cx - Math.floor(gridW / 2)
    const gridY = bayY + 34
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const idx = row * cols + col
        if (idx >= maxSlots) continue
        const sx = gridX + col * (slotSize + gap)
        const sy = gridY + row * (slotSize + gap)
        const hovered = this.isHovered(sx, sy, slotSize, slotSize)
        const stack = corpseSlots[idx] || null
        if (hovered && stack) {
          hoveredLabel = this.getStackDisplayName(stack)
          if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
        }
        this.drawSlot(verts, texVerts, overlayVerts, sx, sy, slotSize, stack, false, hovered)
        this.clickTargets.push({
          x: sx,
          y: sy,
          w: slotSize,
          h: slotSize,
          onClick: (btn, opts) => state.onClickCorpseSlot?.(idx, btn, opts) || 'silent',
        })
      }
    }

    // Field Pack (dynamic grid) + Utility Pouch (coins & lockpicks)
    const packGridW = bpCols * slotSize + (bpCols - 1) * gap
    const packGridH = bpRows * slotSize + Math.max(0, bpRows - 1) * gap
    const combinedPackW = packGridW + (uCount > 0 ? utilGap + utilPanelW : 0)
    const packGridX = cx - Math.floor(combinedPackW / 2)
    const packLabelY = bayY + bayH + 10
    const packGridY = packLabelY + 15
    this.pushTextFit(verts, t('form.ui.crafting.field_pack'), packGridX, packLabelY, packGridW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

    if (uCount > 0) {
      const utilX = packGridX + packGridW + utilGap
      const utilHov = this.drawContainerUtilityPouch(verts, texVerts, overlayVerts, inventory, utilX, packGridY, utilPanelW, packGridH, Math.min(40, slotSize), 6)
      if (utilHov) hoveredLabel = utilHov
    }

    for (let row = 0; row < bpRows; row++) {
      for (let col = 0; col < bpCols; col++) {
        const slotIndex = hotbarBase + row * bpCols + col
        if (slotIndex >= inventory.slots.length) continue
        const sx = packGridX + col * (slotSize + gap)
        const sy = packGridY + row * (slotSize + gap)
        const hovered = this.isHovered(sx, sy, slotSize, slotSize)
        const stack = inventory.slots[slotIndex]
        if (hovered && stack) {
          hoveredLabel = this.getStackDisplayName(stack)
          if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
        }
        this.drawSlot(verts, texVerts, overlayVerts, sx, sy, slotSize, stack, false, hovered)
        this.clickTargets.push({
          x: sx,
          y: sy,
          w: slotSize,
          h: slotSize,
          onClick: (btn, opts) => (state.onClickCorpsePlayerSlot ? state.onClickCorpsePlayerSlot(slotIndex, btn, opts) : inventory.clickSlot(slotIndex, btn, opts)),
        })
      }
    }

    // Waist Belt / Hotbar (9 or 10 slots)
    const hotbarCount = typeof inventory.getHotbarCount === 'function' ? inventory.getHotbarCount() : 9
    const beltSlotSize = hotbarCount > 9 ? Math.min(slotSize, Math.floor((boxW - 40 - (hotbarCount - 1) * gap) / hotbarCount)) : slotSize
    const beltW = hotbarCount * beltSlotSize + (hotbarCount - 1) * gap
    const beltX = cx - Math.floor(beltW / 2)
    const beltLabelY = packGridY + bpRows * slotSize + Math.max(0, bpRows - 1) * gap + 8
    const beltY = beltLabelY + 15
    const beltTitleKey = hotbarCount > 9 ? 'form.ui.inventory.waist_belt_ctrl' : 'form.ui.inventory.waist_belt'
    this.pushTextFit(verts, t(beltTitleKey), beltX, beltLabelY, beltW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

    for (let col = 0; col < hotbarCount; col++) {
      const sx = beltX + col * (beltSlotSize + gap)
      const isCtrlSlot = col === 9
      const hovered = this.isHovered(sx, beltY, beltSlotSize, beltSlotSize)
      const stack = typeof inventory.getHotbarStack === 'function' ? inventory.getHotbarStack(col) : inventory.slots[col]
      if (hovered && stack) {
        hoveredLabel = this.getStackDisplayName(stack)
        if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
      }
      if (isCtrlSlot) {
        this.pushRect(verts, sx - 2, beltY - 2, beltSlotSize + 4, beltSlotSize + 4, 0.02, 0.12, 0.14, 0.95)
      }
      this.drawSlot(verts, texVerts, overlayVerts, sx, beltY, beltSlotSize, stack, col === inventory.selectedHotbar, hovered)
      this.pushText(overlayVerts, isCtrlSlot ? '0' : String(col + 1), sx + 4, beltY + 4, 1, ...(isCtrlSlot ? [0.28, 0.96, 0.88] : col === inventory.selectedHotbar ? C_GREEN : C_GREEN_DIM))
      if (!isCtrlSlot) {
        this.clickTargets.push({
          x: sx,
          y: beltY,
          w: beltSlotSize,
          h: beltSlotSize,
          onClick: (btn, opts) => (state.onClickCorpsePlayerSlot ? state.onClickCorpsePlayerSlot(col, btn, opts) : inventory.clickSlot(col, btn, opts)),
        })
      }
    }

    const invKey = this.getKeyLabel(state, 'inventory', true)
    const corpseBackKey = this.getKeyLabel(state, 'sneak', true)
    const corpseAltKey = this.getKeyLabel(state, 'use', true)
    const statusLine = inventory.heldStack
      ? t('form.ui.inventory.held_item', { name: this.getStackDisplayName(inventory.heldStack), count: inventory.heldStack.count })
      : hoveredLabel
        ? t('form.ui.inventory.hovered_item', { name: hoveredLabel })
        : state?.inputDevice === 'controller'
          ? t('form.ui.corpse.hint_controller', { key: invKey, back: corpseBackKey, alt: corpseAltKey })
          : state?.showTouchHud
            ? t('form.ui.corpse.hint_touch')
            : t('form.ui.corpse.hint', { key: invKey })
    this.pushTextCenteredFit(verts, statusLine, cx, by + boxH - 22, boxW - 36, 1.5, ...(hoveredLabel || inventory.heldStack ? C_GREEN : C_GREEN_DIM), 1.0, true, 1.0)

    if (inventory.heldStack) {
      this.drawItemIcon(
        cursorTexVerts,
        cursorOverlayVerts,
        inventory.heldStack,
        this.mouseX - slotSize / 2,
        this.mouseY - slotSize / 2,
        slotSize
      )
    } else if (hoveredChestStack) {
      const { w: tipW, h: tipH } = this.getChestPreviewSize(hoveredChestStack)
      const tipX = Math.max(8, Math.min(width - tipW - 8, this.mouseX + 18))
      const tipY = Math.max(8, Math.min(height - tipH - 8, this.mouseY - Math.floor(tipH / 2)))
      const hoverIsAmmo = hoveredChestStack.item?.id === 'ammo_box'
      const nonEmpty = hasChestContents(hoveredChestStack.contents)
      const tipTitle = hoverIsAmmo
        ? (nonEmpty ? t('form.ui.hud.ammo_box_contents') : t('form.ui.hud.ammo_box_empty'))
        : (nonEmpty ? t('form.ui.hud.chest_contents') : t('form.ui.hud.chest_empty'))
      this.drawChestContentsPreview(overlayVerts, cursorTexVerts, cursorOverlayVerts, hoveredChestStack, tipX, tipY, tipTitle)
    }
  }

  // NPC TRADE & COMPANION SCREEN
  renderNpcScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width, height, state) {
    const inventory = state.inventory
    const npc = state.npc
    if (!npc || !inventory) return

    const npcTab = state.npcTab === 'gear' ? 'gear' : 'trade'
    const isFollower = Boolean(npc.isFollower)
    const followerMode = npc.followerMode || 'follow'
    const npcLike = Math.max(0, Math.min(100, Math.round(npc.npcLike ?? 0)))
    const npcHp = Math.max(0, Math.round(npc.hp ?? 0))
    const npcMaxHp = Math.max(1, Math.round(npc.maxHp ?? 48))
    const coins = Math.max(0, Math.round(state.coins ?? 0))
    const trades = Array.isArray(npc.npcTrades) ? npc.npcTrades : []

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.02, 0.01, 0.78)
    this.drawScanlines(verts, width, height)

    const boxW = Math.min(680, width - 24)
    const boxH = Math.min(542, height - 16)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)
    this.inventoryBounds = { x: bx, y: by, w: boxW, h: boxH }

    this.drawTerminalBox(
      verts,
      bx,
      by,
      boxW,
      boxH,
      t(isFollower ? 'form.ui.npc.follower_title' : 'form.ui.npc.title'),
      0.97
    )

    let hoveredLabel = null
    let hoveredChestStack = null

    // Top Summary Strip: HP, Trust meter, Status, Coins & Recruitment/Command Actions
    const sumX = bx + 18
    const sumY = by + 48
    const sumW = boxW - 36
    const sumH = 54
    this.pushRect(verts, sumX, sumY, sumW, sumH, ...C_PANEL_IN, 0.96)
    this.pushOutline(verts, sumX, sumY, sumW, sumH, 2, ...C_GREEN_DIM, 1.0)

    const statusKey = !isFollower
      ? 'form.ui.npc.status_resident'
      : followerMode === 'stay'
        ? 'form.ui.npc.status_stay'
        : followerMode === 'camp'
          ? 'form.ui.npc.status_camp'
          : 'form.ui.npc.status_follow'
    const statusCol = !isFollower
      ? C_GREEN_DIM
      : followerMode === 'follow'
        ? C_GREEN
        : C_PACK_BRASS

    const rightPanelW = isFollower ? 246 : 168
    const leftInfoW = Math.max(180, sumW - rightPanelW - 22)
    this.pushTextFit(verts, t(statusKey), sumX + 10, sumY + 6, Math.floor(leftInfoW * 0.55), 1.5, ...statusCol, 1.0, true, 1.0)
    this.pushTextFit(verts, t('form.ui.npc.coins', { coins }), sumX + 10 + Math.floor(leftInfoW * 0.55), sumY + 6, Math.floor(leftInfoW * 0.45), 1.5, ...C_PACK_BRASS, 1.0, true, 1.0)

    // HP Bar
    const barW = Math.floor((leftInfoW - 14) / 2)
    const barY = sumY + 28
    const barH = 16
    const hpRatio = Math.max(0, Math.min(1, npcHp / npcMaxHp))
    this.pushRect(verts, sumX + 10, barY, barW, barH, 0.02, 0.04, 0.02, 0.95)
    this.pushOutline(verts, sumX + 10, barY, barW, barH, 1, ...C_GREEN_DIM, 0.9)
    if (hpRatio > 0) {
      this.pushRect(verts, sumX + 12, barY + 2, Math.max(2, Math.round((barW - 4) * hpRatio)), barH - 4, ...(hpRatio > 0.35 ? C_GREEN : C_WARN), 0.92)
    }
    this.pushTextCenteredFit(verts, t('form.ui.npc.hp', { hp: npcHp, max: npcMaxHp }), sumX + 10 + Math.floor(barW / 2), barY + 3, barW - 8, 1.25, 0.92, 1.0, 0.92, 1.0, true, 1.0)

    // Trust / Like Bar
    const likeX = sumX + 10 + barW + 12
    const likeRatio = Math.max(0, Math.min(1, npcLike / 100))
    this.pushRect(verts, likeX, barY, barW, barH, 0.02, 0.04, 0.02, 0.95)
    this.pushOutline(verts, likeX, barY, barW, barH, 1, ...(npcLike >= 100 ? C_GREEN : C_PACK_BRASS), 0.9)
    if (likeRatio > 0) {
      this.pushRect(verts, likeX + 2, barY + 2, Math.max(2, Math.round((barW - 4) * likeRatio)), barH - 4, ...(npcLike >= 100 ? C_GREEN : C_PACK_BRASS), 0.92)
    }
    this.pushTextCenteredFit(verts, t('form.ui.npc.like_meter', { like: npcLike }), likeX + Math.floor(barW / 2), barY + 3, barW - 8, 1.25, 0.95, 0.98, 0.90, 1.0, true, 1.0)

    // Action Buttons on Right of Summary Strip
    const actX = sumX + sumW - rightPanelW - 10
    const actY = sumY + 10
    const actH = 34
    if (!isFollower) {
      const hasOtherFollower = Boolean(state.hasOtherFollower)
      const canRecruit = npcLike >= 100 && !hasOtherFollower
      const recruitLabel = hasOtherFollower
        ? t('form.ui.npc.ask_follow_limit')
        : canRecruit
          ? t('form.ui.npc.ask_follow')
          : t('form.ui.npc.ask_follow_locked', { like: npcLike })
      this.drawButton(
        verts,
        actX,
        actY,
        rightPanelW,
        actH,
        recruitLabel,
        () => state.onRecruitNpc?.() || 'silent',
        { active: canRecruit, disabled: !canRecruit && false, textScale: 1.5, minScale: 1.0 }
      )
    } else {
      const cmdGap = 6
      const cmdW = Math.floor((rightPanelW - cmdGap * 2) / 3)
      this.drawButton(verts, actX, actY, cmdW, actH, t('form.ui.npc.cmd_follow'), () => state.onCommandNpc?.('follow') || 'silent', {
        active: followerMode === 'follow',
        textScale: 1.5,
        minScale: 1.0,
      })
      this.drawButton(verts, actX + cmdW + cmdGap, actY, cmdW, actH, t('form.ui.npc.cmd_stay'), () => state.onCommandNpc?.('stay') || 'silent', {
        active: followerMode === 'stay',
        textScale: 1.5,
        minScale: 1.0,
      })
      this.drawButton(verts, actX + (cmdW + cmdGap) * 2, actY, rightPanelW - (cmdW + cmdGap) * 2, actH, t('form.ui.npc.cmd_camp'), () => state.onCommandNpc?.('camp') || 'silent', {
        active: followerMode === 'camp',
        textScale: 1.5,
        minScale: 1.0,
      })
    }

    // Tabs + Close Button Row
    const tabY = sumY + sumH + 8
    const tabH = 28
    const tabW = 166
    const closeW = 124
    this.drawButton(verts, sumX, tabY, tabW, tabH, t('form.ui.npc.tab_trade', { count: trades.length }), () => state.onSelectNpcTab?.('trade') || 'click', {
      active: npcTab === 'trade',
      textScale: 1.5,
      minScale: 1.0,
    })
    this.drawButton(verts, sumX + tabW + 8, tabY, tabW, tabH, t('form.ui.npc.tab_gear'), () => state.onSelectNpcTab?.('gear') || 'click', {
      active: npcTab === 'gear',
      textScale: 1.5,
      minScale: 1.0,
    })
    this.drawButton(verts, sumX + sumW - closeW, tabY, closeW, tabH, t('form.ui.npc.close'), () => state.onCloseNpc?.() || 'click', {
      danger: true,
      textScale: 1.5,
      minScale: 1.0,
    })

    const bodyY = tabY + tabH + 8
    const bodyH = by + boxH - 28 - bodyY

    if (npcTab === 'trade') {
      this.pushRect(verts, sumX, bodyY, sumW, bodyH, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, sumX, bodyY, sumW, bodyH, 2, ...C_GREEN_DIM, 1.0)

      if (trades.length === 0) {
        this.pushTextCenteredFit(verts, t('form.ui.npc.no_trades'), cx, bodyY + Math.floor(bodyH / 2) - 6, sumW - 24, 1.75, ...C_GREEN_DIM, 1.0, true, 1.0)
      } else {
        const rowPad = 10
        const rowGap = 7
        const availH = bodyH - rowPad * 2 - rowGap * Math.max(0, trades.length - 1)
        const rowH = Math.max(42, Math.min(62, Math.floor(availH / Math.max(1, trades.length))))
        const rowW = sumW - rowPad * 2
        const buyBtnW = 92
        const priceW = 106

        for (let i = 0; i < trades.length; i++) {
          const offer = trades[i]
          const itemDef = Registry.getItem(offer.itemId)
          if (!itemDef) continue
          const ry = bodyY + rowPad + i * (rowH + rowGap)
          const rx = sumX + rowPad
          const rowHover = this.isHovered(rx, ry, rowW, rowH)
          const affordable = coins >= offer.price

          this.pushRect(verts, rx, ry, rowW, rowH, ...(rowHover ? [0.03, 0.08, 0.03] : C_PANEL), 0.96)
          this.pushOutline(verts, rx, ry, rowW, rowH, 1.5, ...(rowHover ? C_GREEN : C_GREEN_DIM), 0.95)

          const iconSize = Math.min(36, rowH - 8)
          const ix = rx + 8
          const iy = ry + Math.floor((rowH - iconSize) / 2)
          this.drawSlot(verts, texVerts, overlayVerts, ix, iy, iconSize, { item: itemDef, count: offer.count || 1 }, false, rowHover)

          const textX = ix + iconSize + 12
          const textMaxW = Math.max(80, rowW - (textX - rx) - buyBtnW - priceW - 18)
          const itemTitle = (offer.count || 1) > 1 ? `${itemDef.name} X${offer.count}` : itemDef.name
          this.pushTextFit(verts, itemTitle, textX, ry + 8, textMaxW, 1.75, ...C_GREEN, 1.0, true, 1.0)
          this.pushTextFit(verts, t('form.ui.npc.like_gain', { like: offer.likeGain ?? 20 }), textX, ry + rowH - 18, textMaxW, 1.25, ...C_PACK_BRASS, 1.0, true, 1.0)

          const priceX = rx + rowW - buyBtnW - priceW - 12
          this.pushTextCenteredFit(
            verts,
            t('form.ui.npc.price', { price: offer.price }),
            priceX + Math.floor(priceW / 2),
            ry + Math.floor((rowH - 10) / 2),
            priceW - 6,
            1.5,
            ...(affordable ? C_PACK_BRASS : C_WARN),
            1.0,
            true,
            1.0
          )

          this.drawButton(
            verts,
            rx + rowW - buyBtnW - 8,
            ry + Math.floor((rowH - 32) / 2),
            buyBtnW,
            32,
            t('form.ui.npc.buy'),
            () => state.onBuyNpcTrade?.(i) || 'silent',
            { disabled: !affordable, textScale: 1.5, minScale: 1.0 }
          )
          if (rowHover) hoveredLabel = itemTitle
        }
      }
    } else {
      // GEAR & BAG TAB: Follower Weapon + 4x2 Bag + Player Field Pack + Waist Belt
      const bayH = Math.min(136, Math.max(114, bodyH - 178))
      this.pushRect(verts, sumX, bodyY, sumW, bayH, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, sumX, bodyY, sumW, bayH, 2, ...C_GREEN_DIM, 1.0)

      const slotSize = Math.min(44, Math.floor((bayH - 34) / 2))
      const gap = 6
      if (!isFollower) {
        this.pushTextCenteredFit(verts, t('form.ui.npc.bag_locked'), cx, bodyY + Math.floor(bayH / 2) - 6, sumW - 32, 1.5, ...C_PACK_BRASS, 1.0, true, 1.0)
      } else {
        // Left side: Weapon slot + Gun Mag / Hint
        const wBoxX = sumX + 16
        this.pushTextFit(verts, t('form.ui.npc.weapon_slot'), wBoxX, bodyY + 8, 160, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
        const wSlotSize = 48
        const wSlotX = wBoxX
        const wSlotY = bodyY + 28
        const wHover = this.isHovered(wSlotX, wSlotY, wSlotSize, wSlotSize)
        const weaponStack = npc.equippedWeapon || null
        if (wHover && weaponStack) hoveredLabel = weaponStack.item.name
        this.drawSlot(verts, texVerts, overlayVerts, wSlotX, wSlotY, wSlotSize, weaponStack, true, wHover)
        this.clickTargets.push({
          x: wSlotX,
          y: wSlotY,
          w: wSlotSize,
          h: wSlotSize,
          onClick: (btn, opts) => state.onClickNpcWeaponSlot?.(btn, opts) || 'silent',
        })

        const infoX = wSlotX + wSlotSize + 10
        const infoW = Math.max(90, Math.floor(sumW * 0.42) - (wSlotSize + 24))
        if (weaponStack?.item?.toolType === 'gun') {
          const maxMag = weaponStack.item.maxAmmo ?? 8
          const curMag = Math.max(0, Math.min(maxMag, npc.gunAmmo ?? maxMag))
          const gunLine = (npc.gunReloadTimer ?? 0) > 0
            ? t('form.ui.npc.weapon_gun_reloading')
            : t('form.ui.npc.weapon_gun_ammo', { ammo: curMag, max: maxMag })
          this.pushTextFit(verts, weaponStack.item.name, infoX, wSlotY + 6, infoW, 1.25, ...C_GREEN, 1.0, true, 1.0)
          this.pushTextFit(verts, gunLine, infoX, wSlotY + 24, infoW, 1.15, ...((npc.gunReloadTimer ?? 0) > 0 ? C_PACK_BRASS : C_GREEN_DIM), 1.0, true, 1.0)
        } else if (weaponStack?.item) {
          this.pushTextFit(verts, weaponStack.item.name, infoX, wSlotY + 14, infoW, 1.25, ...C_GREEN, 1.0, true, 1.0)
        } else {
          const hintLines = this.wrapText(t('form.ui.npc.weapon_hint'), infoW, 1.15)
          for (let li = 0; li < Math.min(3, hintLines.length); li++) {
            this.pushTextFit(verts, hintLines[li], infoX, wSlotY + 6 + li * 13, infoW, 1.15, ...C_GREEN_DIM, 1.0, true, 1.0)
          }
        }

        // Right side: 4x2 Follower Bag
        const bagGridW = 4 * slotSize + 3 * gap
        const bagGridX = sumX + sumW - bagGridW - 18
        const bagGridY = bodyY + 26
        this.pushTextFit(verts, t('form.ui.npc.bag_title'), bagGridX, bodyY + 8, bagGridW + 8, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
        const bagSlots = Array.isArray(npc.followerBag) ? npc.followerBag : []
        for (let row = 0; row < 2; row++) {
          for (let col = 0; col < 4; col++) {
            const idx = row * 4 + col
            const sx = bagGridX + col * (slotSize + gap)
            const sy = bagGridY + row * (slotSize + gap)
            const hovered = this.isHovered(sx, sy, slotSize, slotSize)
            const stack = bagSlots[idx] || null
            if (hovered && stack) hoveredLabel = this.getStackDisplayName(stack)
            this.drawSlot(verts, texVerts, overlayVerts, sx, sy, slotSize, stack, false, hovered)
            this.clickTargets.push({
              x: sx,
              y: sy,
              w: slotSize,
              h: slotSize,
              onClick: (btn, opts) => state.onClickNpcBagSlot?.(idx, btn, opts) || 'silent',
            })
          }
        }
      }

      // Player Field Pack (dynamic grid) + Waist Belt below
      const hotbarBase = inventory.hotbarSlots ?? 9
      const totalBackpack = Math.max(0, inventory.slots.length - hotbarBase)
      const bpCols = totalBackpack > 12 ? 9 : 6
      const bpRows = Math.max(1, Math.ceil(totalBackpack / bpCols))
      const pGap = 5
      const pSlotSize = Math.min(44, Math.floor((bodyH - bayH - 46 - Math.max(0, bpRows - 1) * pGap) / (bpRows + 1)))
      const packGridW = bpCols * pSlotSize + (bpCols - 1) * pGap
      const packGridX = cx - Math.floor(packGridW / 2)
      const packLabelY = bodyY + bayH + 8
      const packGridY = packLabelY + 14
      this.pushTextFit(verts, t('form.ui.crafting.field_pack'), packGridX, packLabelY, packGridW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

      for (let row = 0; row < bpRows; row++) {
        for (let col = 0; col < bpCols; col++) {
          const slotIndex = hotbarBase + row * bpCols + col
          if (slotIndex >= inventory.slots.length) continue
          const sx = packGridX + col * (pSlotSize + pGap)
          const sy = packGridY + row * (pSlotSize + pGap)
          const hovered = this.isHovered(sx, sy, pSlotSize, pSlotSize)
          const stack = inventory.slots[slotIndex]
          if (hovered && stack) {
            hoveredLabel = this.getStackDisplayName(stack)
            if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
          }
          this.drawSlot(verts, texVerts, overlayVerts, sx, sy, pSlotSize, stack, false, hovered)
          this.clickTargets.push({
            x: sx,
            y: sy,
            w: pSlotSize,
            h: pSlotSize,
            onClick: (btn, opts) => (state.onClickNpcPlayerSlot ? state.onClickNpcPlayerSlot(slotIndex, btn, opts) : inventory.clickSlot(slotIndex, btn, opts)),
          })
        }
      }

      const hotbarCount = typeof inventory.getHotbarCount === 'function' ? inventory.getHotbarCount() : 9
      const beltSlotSize = hotbarCount > 9 ? Math.min(pSlotSize, Math.floor((boxW - 40 - (hotbarCount - 1) * pGap) / hotbarCount)) : pSlotSize
      const beltW = hotbarCount * beltSlotSize + (hotbarCount - 1) * pGap
      const beltX = cx - Math.floor(beltW / 2)
      const beltLabelY = packGridY + bpRows * pSlotSize + Math.max(0, bpRows - 1) * pGap + 8
      const beltY = beltLabelY + 14
      const beltTitleKey = hotbarCount > 9 ? 'form.ui.inventory.waist_belt_ctrl' : 'form.ui.inventory.waist_belt'
      this.pushTextFit(verts, t(beltTitleKey), beltX, beltLabelY, beltW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

      for (let col = 0; col < hotbarCount; col++) {
        const sx = beltX + col * (beltSlotSize + pGap)
        const isCtrlSlot = col === 9
        const hovered = this.isHovered(sx, beltY, beltSlotSize, beltSlotSize)
        const stack = typeof inventory.getHotbarStack === 'function' ? inventory.getHotbarStack(col) : inventory.slots[col]
        if (hovered && stack) {
          hoveredLabel = this.getStackDisplayName(stack)
          if (this.shouldPreviewContainerStack(stack)) hoveredChestStack = stack
        }
        if (isCtrlSlot) {
          this.pushRect(verts, sx - 2, beltY - 2, beltSlotSize + 4, beltSlotSize + 4, 0.02, 0.12, 0.14, 0.95)
        }
        this.drawSlot(verts, texVerts, overlayVerts, sx, beltY, beltSlotSize, stack, col === inventory.selectedHotbar, hovered)
        this.pushText(overlayVerts, isCtrlSlot ? '0' : String(col + 1), sx + 4, beltY + 4, 1, ...(isCtrlSlot ? [0.28, 0.96, 0.88] : col === inventory.selectedHotbar ? C_GREEN : C_GREEN_DIM))
        if (!isCtrlSlot) {
          this.clickTargets.push({
            x: sx,
            y: beltY,
            w: beltSlotSize,
            h: beltSlotSize,
            onClick: (btn, opts) => (state.onClickNpcPlayerSlot ? state.onClickNpcPlayerSlot(col, btn, opts) : inventory.clickSlot(col, btn, opts)),
          })
        }
      }
    }

    const invKey = this.getKeyLabel(state, 'inventory', true)
    const backKey = this.getKeyLabel(state, 'sneak', true)
    const altKey = this.getKeyLabel(state, 'use', true)
    const statusLine = inventory.heldStack
      ? isNestableContainerBlocked(inventory.heldStack.item, inventory.heldStack)
        ? t('form.ui.chest.no_nested')
        : t('form.ui.inventory.held_item', { name: this.getStackDisplayName(inventory.heldStack), count: inventory.heldStack.count })
      : hoveredLabel
        ? t('form.ui.inventory.hovered_item', { name: hoveredLabel })
        : state?.inputDevice === 'controller'
          ? t('form.ui.npc.hint_controller', { key: invKey, back: backKey, alt: altKey })
          : state?.showTouchHud
            ? t('form.ui.npc.hint_touch')
            : t(isFollower ? 'form.ui.npc.hint_follower' : 'form.ui.npc.hint', { key: invKey })
    this.pushTextCenteredFit(verts, statusLine, cx, by + boxH - 20, boxW - 36, 1.5, ...(hoveredLabel || inventory.heldStack ? C_GREEN : C_GREEN_DIM), 1.0, true, 1.0)

    if (inventory.heldStack) {
      this.drawItemIcon(
        cursorTexVerts,
        cursorOverlayVerts,
        inventory.heldStack,
        this.mouseX - 22,
        this.mouseY - 22,
        44
      )
    } else if (hoveredChestStack) {
      const { w: tipW, h: tipH } = this.getChestPreviewSize(hoveredChestStack)
      const tipX = Math.max(8, Math.min(width - tipW - 8, this.mouseX + 18))
      const tipY = Math.max(8, Math.min(height - tipH - 8, this.mouseY - Math.floor(tipH / 2)))
      const hoverIsAmmo = hoveredChestStack.item?.id === 'ammo_box'
      const nonEmpty = hasChestContents(hoveredChestStack.contents)
      const title = hoverIsAmmo
        ? (nonEmpty ? t('form.ui.hud.ammo_box_contents') : t('form.ui.hud.ammo_box_empty'))
        : (nonEmpty ? t('form.ui.hud.chest_contents') : t('form.ui.hud.chest_empty'))
      this.drawChestContentsPreview(overlayVerts, cursorTexVerts, cursorOverlayVerts, hoveredChestStack, tipX, tipY, title)
    }
  }

  // PAUSE MENU

  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(UIRendererClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
