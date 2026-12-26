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
  _uiCatalogByCodeScratch,
} from './shared.js'

export function installMinigameScreens(UIRendererClass) {
  class _Methods {
  renderPowerBoxScreen(verts, overlayVerts, width, height, state) {
    const pb = state.powerBox
    if (!pb || !Array.isArray(pb.circuits)) return

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const time = pb.animTime || state.time || 0
    const uiS = this.uiScale || 1
    const mx = this.mouseX / uiS
    const my = this.mouseY / uiS

    // Physical Steel Breaker Cabinet Palette (echoes 3D power_box_off/on blocks)
    const CAB_FRAME = [0.16, 0.19, 0.21]
    const CAB_BODY = [0.24, 0.28, 0.30]
    const CAB_LIGHT = [0.43, 0.48, 0.52]
    const CAB_DARK = [0.08, 0.10, 0.11]
    const BAY_BG = [0.10, 0.12, 0.13]
    const BAY_RIB = [0.14, 0.16, 0.18]
    const PLATE_BG = [0.13, 0.15, 0.17]
    const BREAKER_CASE = [0.13, 0.14, 0.16]
    const BREAKER_RIM = [0.28, 0.31, 0.34]
    const SILVER = [0.76, 0.80, 0.84]
    const SILVER_DIM = [0.52, 0.57, 0.61]
    const COPPER = [0.85, 0.52, 0.24]
    const COPPER_HI = [0.98, 0.72, 0.40]
    const BRASS = [0.78, 0.62, 0.26]
    const HAZARD_Y = [0.92, 0.74, 0.14]
    const HAZARD_K = [0.08, 0.09, 0.10]
    const LED_RED = [0.96, 0.22, 0.18]
    const LED_AMBER = [0.96, 0.66, 0.16]
    const LED_GREEN = [0.22, 0.90, 0.42]

    // Subtle dark room backdrop (no CRT scanlines)
    this.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.03, 0.72)

    const boxW = Math.min(668, width - 24)
    const boxH = Math.min(486, height - 20)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    // Cabinet drop shadow
    this.pushRect(verts, bx + 7, by + 9, boxW, boxH, 0.0, 0.0, 0.0, 0.56)

    // Outer painted steel housing bevel
    this.pushRect(verts, bx, by, boxW, boxH, ...CAB_FRAME, 0.99)
    this.pushRect(verts, bx, by, boxW, 3, ...CAB_LIGHT, 0.82)
    this.pushRect(verts, bx, by, 3, boxH, ...CAB_LIGHT, 0.72)
    this.pushRect(verts, bx, by + boxH - 4, boxW, 4, ...CAB_DARK, 0.96)
    this.pushRect(verts, bx + boxW - 4, by, 4, boxH, ...CAB_DARK, 0.96)

    // Hinged door rim on the left + two steel barrel hinges
    const doorW = 14
    this.pushRect(verts, bx + 4, by + 16, doorW, boxH - 32, 0.18, 0.21, 0.23, 0.98)
    this.pushRect(verts, bx + 4 + doorW - 2, by + 16, 2, boxH - 32, ...CAB_DARK, 0.9)
    for (const hy of [by + 88, by + boxH - 116]) {
      this.pushRect(verts, bx + 1, hy, 14, 28, 0.30, 0.34, 0.37, 1.0)
      this.pushOutline(verts, bx + 1, hy, 14, 28, 1, ...CAB_DARK, 0.95)
      this.pushRect(verts, bx + 5, hy + 8, 6, 2, ...CAB_DARK, 0.85)
      this.pushRect(verts, bx + 5, hy + 18, 6, 2, ...CAB_DARK, 0.85)
    }

    // Right side latch clasp
    const latchY = by + Math.floor(boxH * 0.5) - 22
    this.pushRect(verts, bx + boxW - 10, latchY, 10, 44, 0.30, 0.34, 0.38, 1.0)
    this.pushOutline(verts, bx + boxW - 10, latchY, 10, 44, 1, ...CAB_DARK, 0.95)
    this.pushRect(verts, bx + boxW - 6, latchY + 14, 4, 16, ...CAB_DARK, 0.9)

    // Main brushed steel faceplate inset
    const innerX = bx + 20
    const innerY = by + 10
    const innerW = boxW - 34
    const innerH = boxH - 20
    this.pushRect(verts, innerX, innerY, innerW, innerH, ...CAB_BODY, 0.99)
    for (let sy = innerY + 4; sy < innerY + innerH - 4; sy += 10) {
      const bright = ((sy - innerY) / 10) % 2 === 0
      this.pushRect(verts, innerX + 2, sy, innerW - 4, 4, ...(bright ? CAB_LIGHT : CAB_DARK), bright ? 0.06 : 0.09)
    }
    this.pushOutline(verts, innerX, innerY, innerW, innerH, 2, ...CAB_DARK, 0.92)
    this.pushOutline(verts, innerX + 2, innerY + 2, innerW - 4, innerH - 4, 1, ...CAB_LIGHT, 0.22)

    // Corner hex bolts
    const bolts = [
      [innerX + 12, innerY + 12],
      [innerX + innerW - 12, innerY + 12],
      [innerX + 12, innerY + innerH - 12],
      [innerX + innerW - 12, innerY + innerH - 12],
    ]
    for (const [rx, ry] of bolts) {
      this.pushDisc(verts, rx, ry, 6.5, 10, ...CAB_DARK, 0.95)
      this.pushDisc(verts, rx, ry, 4.5, 6, ...CAB_LIGHT, 0.85)
      this.pushLineQuad(verts, rx - 3, ry - 1, rx + 3, ry + 1, 1.5, ...CAB_DARK, 0.85)
    }

    // Count online circuits
    const totalCircuits = pb.circuits.length
    let onlineCount = 0
    for (const c of pb.circuits) {
      if (!c.tripped && !c.cut) onlineCount++
    }
    const allOnline = onlineCount === totalCircuits

    // Stamped steel top header plate + master status pilot lamp (red/green matching 3D block)
    const hdrX = innerX + 24
    const hdrY = innerY + 8
    const hdrW = innerW - 48
    const hdrH = 34
    this.pushRect(verts, hdrX, hdrY, hdrW, hdrH, ...PLATE_BG, 0.98)
    this.pushOutline(verts, hdrX, hdrY, hdrW, hdrH, 2, ...CAB_DARK, 0.95)
    this.pushRect(verts, hdrX + 2, hdrY + 2, hdrW - 4, 2, ...CAB_LIGHT, 0.22)

    const maxTime = Math.max(1, pb.maxTime || 14.0)
    const timeLeft = Math.max(0, pb.timeLeft || 0)
    const ratio = Math.min(1, timeLeft / maxTime)
    const urgent = timeLeft <= 4.5
    const lampPulse = 0.72 + 0.28 * Math.sin(time * (urgent ? 12 : 4))
    const lampCol = allOnline ? LED_GREEN : urgent ? LED_RED : [0.92, 0.20, 0.16]
    const lampX = hdrX + 18
    const lampY = hdrY + 17
    this.pushDisc(verts, lampX, lampY, 10, 14, ...CAB_DARK, 0.95)
    this.pushDisc(verts, lampX, lampY, 7.5, 14, ...lampCol, 0.32 * lampPulse)
    this.pushDisc(verts, lampX, lampY, 5.5, 14, ...lampCol, allOnline ? 1.0 : lampPulse)
    this.pushDisc(verts, lampX - 1.5, lampY - 1.5, 1.8, 8, 1.0, 0.95, 0.90, 0.75)

    this.pushTextCenteredFit(
      verts,
      t('form.ui.power_box.title'),
      hdrX + hdrW * 0.46,
      hdrY + 10,
      hdrW - 180,
      1.75,
      ...SILVER,
      1.0,
      true,
      1.0
    )

    // Right status pill on header plate
    const statTxt = t('form.ui.power_box.status_online', { online: onlineCount, total: totalCircuits })
    const statW = 104
    const statX = hdrX + hdrW - statW - 8
    this.pushRect(verts, statX, hdrY + 6, statW, 22, 0.06, 0.07, 0.08, 0.96)
    this.pushOutline(verts, statX, hdrY + 6, statW, 22, 1, ...(allOnline ? LED_GREEN : LED_AMBER), 0.75)
    this.pushTextCenteredFit(verts, statTxt, statX + statW / 2, hdrY + 11, statW - 10, 1.25, ...(allOnline ? LED_GREEN : LED_AMBER), 1.0, true, 0.9)

    // Recessed industrial timer gauge bar
    const gaugeX = innerX + 24
    const gaugeY = hdrY + hdrH + 8
    const gaugeW = innerW - 48
    const gaugeH = 22
    const timerCol = urgent ? LED_RED : timeLeft <= 8.0 ? LED_AMBER : LED_GREEN
    this.pushRect(verts, gaugeX, gaugeY, gaugeW, gaugeH, 0.06, 0.07, 0.08, 0.98)
    this.pushOutline(verts, gaugeX, gaugeY, gaugeW, gaugeH, 2, ...CAB_DARK, 0.95)
    const fillW = Math.max(0, Math.floor((gaugeW - 4) * ratio))
    if (fillW > 0) {
      const flashA = urgent ? (0.72 + 0.28 * Math.sin(time * 16)) : 0.88
      this.pushRect(verts, gaugeX + 2, gaugeY + 2, fillW, gaugeH - 4, ...timerCol, flashA)
      this.pushRect(verts, gaugeX + 2, gaugeY + 2, fillW, 4, 1.0, 1.0, 1.0, 0.16)
    }
    for (let seg = 1; seg < 10; seg++) {
      const sx = gaugeX + Math.floor((gaugeW * seg) / 10)
      this.pushRect(verts, sx, gaugeY + 2, 1, gaugeH - 4, 0.04, 0.05, 0.06, 0.55)
    }
    this.pushTextCenteredFit(
      verts,
      t('form.ui.power_box.timer', { time: timeLeft.toFixed(1) }),
      gaugeX + gaugeW / 2,
      gaugeY + 5,
      gaugeW - 16,
      1.3,
      0.96, 0.97, 0.98, 1.0,
      true,
      0.95
    )

    // Recessed galvanized wiring interior bay
    const bayX = innerX + 18
    const bayY = gaugeY + gaugeH + 10
    const bayW = innerW - 36
    const bayH = 266
    this.pushRect(verts, bayX, bayY, bayW, bayH, ...BAY_BG, 0.99)
    this.pushOutline(verts, bayX, bayY, bayW, bayH, 2, ...CAB_DARK, 0.98)
    this.pushRect(verts, bayX + 2, bayY + 2, bayW - 4, 2, ...CAB_DARK, 0.85)
    this.pushRect(verts, bayX + 2, bayY + bayH - 3, bayW - 4, 2, ...CAB_LIGHT, 0.18)

    // Vertical ribs + mounting DIN rail on left side
    for (let rx = bayX + 190; rx < bayX + bayW - 92; rx += 54) {
      this.pushRect(verts, rx, bayY + 6, 4, bayH - 12, ...BAY_RIB, 0.72)
    }
    // Horizontal wire channel guides between rows
    const rowStartY = bayY + 14
    const rowH = 54
    const rowGap = 7
    const rowStep = rowH + rowGap

    // Left phenolic breaker rack backing
    const brkX = bayX + 12
    const brkW = 148
    this.pushRect(verts, brkX - 4, bayY + 6, brkW + 8, bayH - 12, 0.08, 0.09, 0.10, 0.95)
    this.pushOutline(verts, brkX - 4, bayY + 6, brkW + 8, bayH - 12, 1, ...CAB_LIGHT, 0.18)

    // Right vertical copper bus bar + porcelain standoffs
    const busBarX = bayX + bayW - 30
    this.pushRect(verts, busBarX - 10, bayY + 10, 26, bayH - 20, 0.07, 0.08, 0.09, 0.94)
    this.pushRect(verts, busBarX + 2, bayY + 12, 10, bayH - 24, ...COPPER, 0.92)
    this.pushRect(verts, busBarX + 3, bayY + 12, 3, bayH - 24, ...COPPER_HI, 0.55)
    for (const sy of [bayY + 16, bayY + bayH - 24]) {
      this.pushRect(verts, busBarX - 1, sy, 16, 8, 0.78, 0.75, 0.68, 0.92)
      this.pushOutline(verts, busBarX - 1, sy, 16, 8, 1, ...CAB_DARK, 0.9)
    }

    const wirePalette = [
      { name: t('form.ui.power_box.wire_r'), rgb: [0.92, 0.22, 0.20] },
      { name: t('form.ui.power_box.wire_b'), rgb: [0.22, 0.56, 0.98] },
      { name: t('form.ui.power_box.wire_y'), rgb: [0.95, 0.80, 0.18] },
      { name: t('form.ui.power_box.wire_m'), rgb: [0.88, 0.30, 0.82] },
    ]

    // Helper for drawing multi-layered insulated wire segments with subtle shadow & sheen
    const drawWireSegment = (targetVerts, x0, y0, x1, y1, rgb, thickness = 9, alpha = 1.0) => {
      this.pushLineQuad(targetVerts, x0, y0 + 2.5, x1, y1 + 2.5, thickness + 3, 0.01, 0.01, 0.02, 0.45 * alpha)
      this.pushLineQuad(targetVerts, x0, y0, x1, y1, thickness + 3, 0.05, 0.05, 0.06, 0.95 * alpha)
      this.pushLineQuad(targetVerts, x0, y0, x1, y1, thickness, rgb[0], rgb[1], rgb[2], alpha)
      this.pushLineQuad(
        targetVerts,
        x0, y0 - thickness * 0.22,
        x1, y1 - thickness * 0.22,
        Math.max(2, thickness * 0.26),
        Math.min(1, rgb[0] + 0.28),
        Math.min(1, rgb[1] + 0.28),
        Math.min(1, rgb[2] + 0.28),
        0.42 * alpha
      )
    }

    // Helper for drawing frayed exposed copper strands at a cut wire end
    const drawFrayedCopper = (targetVerts, x, y, dir, seed) => {
      for (let s = -1; s <= 1; s++) {
        const ang = s * 0.42 + Math.sin(time * 9 + seed + s) * 0.05
        const ex = x + dir * (13 + Math.abs(s) * 2)
        const ey = y + Math.sin(ang) * 10
        this.pushLineQuad(targetVerts, x, y + s * 2, ex, ey, 2.6, ...COPPER, 1.0)
        this.pushRect(targetVerts, ex - 1, ey - 1, 2.5, 2.5, ...COPPER_HI, 0.95)
      }
    }

    const drawSparkBurst = (targetVerts, x, y, phase) => {
      const wave = Math.sin(time * 17.3 + phase * 3.1) * Math.sin(time * 7.1 + phase * 1.7)
      if (wave < 0.48) return
      const intensity = Math.min(1, (wave - 0.48) / 0.45)
      this.pushDisc(targetVerts, x, y, 6 + intensity * 6, 8, 1.0, 0.85, 0.35, 0.35 * intensity)
      this.pushDisc(targetVerts, x, y, 3.2, 8, 1.0, 0.98, 0.88, 0.95 * intensity)
      for (let k = 0; k < 4; k++) {
        const a = time * 12 + phase + k * 1.57
        const len = 6 + ((k * 7 + Math.floor(time * 30)) % 9)
        this.pushLineQuad(targetVerts, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 1.8, 1.0, 0.90, 0.45, 0.9 * intensity)
      }
    }

    const stubLeftStartX = brkX + brkW + 10
    const leftHitW = 54
    const leftStubEndX = stubLeftStartX + 40
    const rightLugX = busBarX - 18
    const rightHitW = 56
    const rightStubEndX = rightLugX - 42

    const leftTipCenters = []
    const rightTipCenters = []

    for (let i = 0; i < totalCircuits; i++) {
      const c = pb.circuits[i]
      const ry = rowStartY + i * rowStep
      const midY = ry + Math.floor(rowH / 2)
      const col = wirePalette[i]
      const circuitLive = !c.tripped && !c.cut
      const lockKick = c.lockedPulse > 0 ? Math.sin(c.lockedPulse * Math.PI * 5) * 2.5 * c.lockedPulse : 0

      // Subtle row recessed track across wiring trough
      this.pushRect(verts, stubLeftStartX - 2, ry + 10, rightLugX - stubLeftStartX + 4, rowH - 20, 0.08, 0.09, 0.10, 0.45)

      // LEFT: MOLDED BREAKER SWITCH
      const swX = brkX + Math.round(lockKick)
      const swHov = this.isHovered(swX, ry, brkW, rowH)
      this.pushRect(verts, swX, ry, brkW, rowH, ...BREAKER_CASE, 0.98)
      const borderCol = c.lockedPulse > 0.05
        ? LED_AMBER
        : c.tripped
          ? (swHov ? [1.0, 0.56, 0.24] : [0.78, 0.30, 0.18])
          : (swHov ? [0.46, 0.54, 0.58] : BREAKER_RIM)
      this.pushOutline(verts, swX, ry, brkW, rowH, c.tripped && swHov ? 2 : 1.5, ...borderCol, 0.95)
      this.pushRect(verts, swX + 2, ry + 2, brkW - 4, 2, ...CAB_LIGHT, 0.18)

      // Color-coded circuit tape strip on left edge of breaker
      this.pushRect(verts, swX + 3, ry + 4, 7, rowH - 8, ...col.rgb, c.tripped ? 0.65 : 0.98)

      // Circuit label (C-01..C-04) + state badge
      this.pushTextFit(verts, c.label, swX + 15, ry + 8, 44, 1.35, ...SILVER, 1.0, true, 0.9)
      const swLedCol = c.tripped ? LED_RED : circuitLive ? LED_GREEN : LED_AMBER
      const swLedX = swX + 22
      const swLedY = ry + 34
      this.pushDisc(verts, swLedX, swLedY, 6, 10, ...swLedCol, 0.24)
      this.pushDisc(verts, swLedX, swLedY, 4, 10, ...swLedCol, c.tripped ? (0.65 + 0.35 * Math.sin(time * 9 + i)) : 0.98)

      const stateTxt = c.tripped
        ? t('form.ui.power_box.switch_trip')
        : (c.lockedPulse > 0.1 ? t('form.ui.power_box.switch_lock') : t('form.ui.power_box.switch_on'))
      this.pushTextFit(
        verts,
        stateTxt,
        swX + 32,
        ry + 29,
        36,
        1.1,
        ...(c.tripped ? LED_RED : c.lockedPulse > 0.1 ? LED_AMBER : LED_GREEN),
        1.0,
        true,
        0.85
      )

      // Toggle switch slot + animated physical lever
      const slotX = swX + 70
      const slotY = ry + 13
      const slotW = 66
      const slotH = 28
      this.pushRect(verts, slotX, slotY, slotW, slotH, 0.05, 0.06, 0.07, 0.99)
      this.pushOutline(verts, slotX, slotY, slotW, slotH, 1, ...CAB_LIGHT, 0.25)
      // OFF / ON markings inside slot track
      this.pushRect(verts, slotX + 7, slotY + 12, 8, 4, LED_RED[0], LED_RED[1], LED_RED[2], c.tripped ? 0.85 : 0.25)
      this.pushRect(verts, slotX + slotW - 15, slotY + 12, 8, 4, LED_GREEN[0], LED_GREEN[1], LED_GREEN[2], !c.tripped ? 0.85 : 0.25)

      const anim = Math.max(0, Math.min(1, Number.isFinite(c.flipAnim) ? c.flipAnim : (c.tripped ? 0 : 1)))
      const knobW = 30
      const knobX = Math.round(slotX + 3 + anim * (slotW - knobW - 6))
      const knobY = slotY + 2
      const knobH = slotH - 4
      const knobCol = c.tripped
        ? [0.46, 0.17, 0.14]
        : [0.22, 0.34, 0.28]
      const knobHi = c.tripped ? [0.78, 0.32, 0.24] : [0.36, 0.62, 0.44]
      this.pushRect(verts, knobX, knobY + 2, knobW, knobH, 0.0, 0.0, 0.0, 0.45)
      this.pushRect(verts, knobX, knobY, knobW, knobH, ...knobCol, 1.0)
      this.pushRect(verts, knobX, knobY, knobW, 3, ...knobHi, 0.95)
      this.pushOutline(verts, knobX, knobY, knobW, knobH, 1, 0.05, 0.06, 0.07, 0.95)
      // Grip ridges on breaker handle
      for (const gx of [knobX + 8, knobX + 14, knobX + 20]) {
        this.pushRect(verts, gx, knobY + 6, 2, knobH - 12, 0.08, 0.09, 0.10, 0.65)
      }

      // Left brass terminal lug coming out of breaker right side
      this.pushRect(verts, brkX + brkW, midY - 8, 11, 16, 0.20, 0.22, 0.24, 1.0)
      this.pushDisc(verts, brkX + brkW + 5, midY, 4.5, 8, ...BRASS, 0.95)
      this.pushLineQuad(verts, brkX + brkW + 2, midY, brkX + brkW + 8, midY, 1.4, ...CAB_DARK, 0.85)

      this.clickTargets.push({
        x: brkX,
        y: ry,
        w: brkW,
        h: rowH,
        onClick: () => {
          state.onFlipBreaker?.(i)
          return 'silent'
        },
      })

      leftTipCenters.push([leftStubEndX, midY])

      // RIGHT: BUS BAR TERMINAL LUG (respects rightOrder for cut wires)
      const rColorIdx = pb.rightOrder?.[i] ?? i
      const rCircuit = pb.circuits[rColorIdx] || c
      const rCol = wirePalette[rColorIdx] || col
      const rIsCut = Boolean(rCircuit.cut)

      this.pushRect(verts, rightLugX, midY - 12, 22, 24, 0.18, 0.20, 0.22, 1.0)
      this.pushOutline(verts, rightLugX, midY - 12, 22, 24, 1, ...CAB_DARK, 0.95)
      this.pushRect(verts, rightLugX + 1, midY - 10, 6, 20, ...rCol.rgb, rIsCut ? 0.82 : 0.96)
      this.pushDisc(verts, rightLugX + 14, midY, 5, 10, ...BRASS, 0.98)
      this.pushLineQuad(verts, rightLugX + 11, midY - 2, rightLugX + 17, midY + 2, 1.5, ...CAB_DARK, 0.85)
      // Connect lug to copper bus bar
      this.pushRect(verts, rightLugX + 20, midY - 4, busBarX - (rightLugX + 20) + 4, 8, ...COPPER, 0.94)

      rightTipCenters.push([rightStubEndX, midY])

      // If this circuit's wire is CUT, draw frayed left stub + clickable hitbox
      if (c.cut) {
        const lSelected = pb.selectedLeft === i
        const lHov = this.isHovered(stubLeftStartX - 4, ry + 6, leftHitW, rowH - 12)
        drawWireSegment(overlayVerts, stubLeftStartX, midY, leftStubEndX, midY, col.rgb, 9, lSelected ? 1.0 : 0.92)
        drawFrayedCopper(overlayVerts, leftStubEndX, midY, 1, c.sparkPhase)
        if (lSelected || lHov) {
          this.pushOutline(
            overlayVerts,
            stubLeftStartX - 2,
            midY - 18,
            leftHitW - 2,
            36,
            lSelected ? 2.5 : 1.5,
            ...(lSelected ? [1.0, 0.95, 0.55] : col.rgb),
            lSelected ? 0.98 : 0.78
          )
        }
        drawSparkBurst(overlayVerts, leftStubEndX + 14, midY, c.sparkPhase)
        this.pushTextCenteredFit(overlayVerts, col.name, stubLeftStartX + 16, midY - 20, 26, 1.1, ...col.rgb, 0.98, true, 0.8)

        this.clickTargets.push({
          x: stubLeftStartX - 4,
          y: ry + 6,
          w: leftHitW,
          h: rowH - 12,
          onClick: () => {
            state.onSelectLeftWire?.(i)
            return 'slot'
          },
        })
      }

      // If the RIGHT lug at row `i` belongs to a CUT circuit, draw frayed right stub + click/drag target
      if (rIsCut) {
        const rHov = this.isHovered(rightStubEndX - 12, ry + 6, rightHitW, rowH - 12)
        drawWireSegment(overlayVerts, rightStubEndX, midY, rightLugX + 2, midY, rCol.rgb, 9, rHov ? 1.0 : 0.92)
        drawFrayedCopper(overlayVerts, rightStubEndX, midY, -1, rCircuit.sparkPhase + 1.4)
        if (rHov && pb.selectedLeft !== null) {
          this.pushOutline(overlayVerts, rightStubEndX - 14, midY - 18, rightHitW, 36, 2.5, 1.0, 0.95, 0.55, 0.95)
        } else if (rHov) {
          this.pushOutline(overlayVerts, rightStubEndX - 14, midY - 18, rightHitW, 36, 1.5, ...rCol.rgb, 0.75)
        }
        drawSparkBurst(overlayVerts, rightStubEndX - 14, midY, rCircuit.sparkPhase + 2.2)
        this.pushTextCenteredFit(overlayVerts, rCol.name, rightLugX - 16, midY - 20, 26, 1.1, ...rCol.rgb, 0.98, true, 0.8)

        this.clickTargets.push({
          x: rightStubEndX - 14,
          y: ry + 6,
          w: rightHitW,
          h: rowH - 12,
          onClick: () => {
            if (pb.selectedLeft !== null) {
              state.onConnectWire?.(pb.selectedLeft, i)
              return 'silent'
            }
            return 'slot'
          },
        })
        this.dragTargets.push({
          x: rightStubEndX - 14,
          y: ry + 6,
          w: rightHitW,
          h: rowH - 12,
          onRelease: () => {
            if (pb.selectedLeft !== null) {
              state.onConnectWire?.(pb.selectedLeft, i)
              return 'silent'
            }
            return null
          },
        })
      }
    }

    // Draw intact and repaired insulated wires across the wiring trough
    for (let i = 0; i < totalCircuits; i++) {
      const c = pb.circuits[i]
      if (c.cut) continue
      const col = wirePalette[i]
      const rightRow = pb.rightOrder ? pb.rightOrder.indexOf(i) : i
      const targetRow = rightRow >= 0 ? rightRow : i
      const y0 = rowStartY + i * rowStep + Math.floor(rowH / 2)
      const y1 = rowStartY + targetRow * rowStep + Math.floor(rowH / 2)
      const x0 = stubLeftStartX
      const x1 = rightLugX + 2
      const alpha = c.tripped ? 0.62 : 1.0

      // Slight cable sag / bend through middle so wires look physical
      const midX = (x0 + x1) * 0.5
      const midY = (y0 + y1) * 0.5 + (c.sagY || 0) * 0.45
      drawWireSegment(overlayVerts, x0, y0, midX, midY, col.rgb, 9, alpha)
      drawWireSegment(overlayVerts, midX, midY, x1, y1, col.rgb, 9, alpha)

      if (c.repaired) {
        // Black electrical-tape splice collar across the mended joint
        this.pushRect(overlayVerts, midX - 14, midY - 7, 28, 14, 0.08, 0.09, 0.10, 0.98)
        this.pushRect(overlayVerts, midX - 10, midY - 7, 4, 14, ...HAZARD_Y, 0.85)
        this.pushRect(overlayVerts, midX + 6, midY - 7, 4, 14, ...HAZARD_Y, 0.85)
        this.pushOutline(overlayVerts, midX - 14, midY - 7, 28, 14, 1, 0.35, 0.38, 0.40, 0.9)
        if (c.spliceFlash > 0.02) {
          this.pushDisc(overlayVerts, midX, midY, 10 + (1 - c.spliceFlash) * 18, 12, ...LED_GREEN, c.spliceFlash * 0.55)
        }
      }
    }

    // Active dragged/selected wire drawn to live pointer position
    if (pb.selectedLeft !== null && leftTipCenters[pb.selectedLeft]) {
      const idx = pb.selectedLeft
      const [x0, y0] = leftTipCenters[idx]
      const col = wirePalette[idx].rgb
      drawWireSegment(overlayVerts, x0, y0, mx, my, col, 9, 0.98)
      this.pushDisc(overlayVerts, mx, my, 5.5, 10, ...COPPER_HI, 0.98)
    }

    // Bottom yellow/black hazard stripe bar (matching 3D power_box block)
    const hazX = innerX + 18
    const hazY = bayY + bayH + 8
    const hazW = innerW - 36
    const hazH = 12
    this.pushRect(verts, hazX, hazY, hazW, hazH, ...HAZARD_K, 0.98)
    const stripeW = 16
    for (let sx = hazX + 2; sx < hazX + hazW - 4; sx += stripeW * 2) {
      const w = Math.min(stripeW, hazX + hazW - sx)
      this.pushRect(verts, sx, hazY + 1, w, hazH - 2, ...HAZARD_Y, 0.95)
    }
    this.pushOutline(verts, hazX, hazY, hazW, hazH, 1, ...CAB_DARK, 0.95)

    // Hint text (switches to brief lockout notice when clicking a healthy breaker)
    let hintText
    let hintCol = SILVER_DIM
    if ((pb.lockedMsgTimer || 0) > 0) {
      hintText = t('form.ui.power_box.locked_msg')
      hintCol = LED_AMBER
    } else if (state?.inputDevice === 'controller') {
      hintText = t('form.ui.power_box.hint_controller', { confirm: this.getKeyLabel(state, 'jump', true) })
    } else {
      hintText = t('form.ui.power_box.hint')
    }
    this.pushTextCenteredFit(verts, hintText, cx, hazY + hazH + 8, innerW - 36, 1.3, ...hintCol, 1.0, true, 0.9)

    // Beveled physical steel ABORT button
    const btnW = 196
    const btnH = 34
    const btnX = cx - Math.floor(btnW / 2)
    const btnY = by + boxH - 50
    const btnHov = this.isHovered(btnX, btnY, btnW, btnH)
    this.pushRect(verts, btnX, btnY, btnW, btnH, ...(btnHov ? [0.40, 0.14, 0.14] : [0.24, 0.10, 0.11]), 0.98)
    this.pushRect(verts, btnX + 1, btnY + 1, btnW - 2, 2, ...(btnHov ? [0.98, 0.50, 0.46] : [0.68, 0.28, 0.26]), 0.65)
    this.pushOutline(verts, btnX, btnY, btnW, btnH, 2, ...(btnHov ? [0.98, 0.42, 0.36] : [0.66, 0.24, 0.22]), 0.96)
    this.pushTextCenteredFit(verts, t('form.ui.common.abort_esc'), cx, btnY + 9, btnW - 18, 1.6, 0.98, 0.80, 0.78, 1.0, true, 1.0)
    this.clickTargets.push({
      x: btnX,
      y: btnY,
      w: btnW,
      h: btnH,
      onClick: state.onCancelPowerBox,
    })
  }

  // POWER GRID CALIBRATION MINIGAME (shroudOS BLACK & GREEN)
  renderPowerCalibrateScreen(verts, overlayVerts, width, height, state) {
    const cal = state.powerCalibrate
    if (!cal) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.02, 0.01, 0.82)
    this.drawScanlines(verts, width, height)

    const boxW = Math.min(680, width - 24)
    const boxH = Math.min(522, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.power_calibrate.title'), 0.98)
    this.pushTextCenteredFit(verts, t('form.ui.power_calibrate.subtitle'), cx, by + 40, boxW - 44, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

    const channels = Array.isArray(cal.channels) ? cal.channels : []
    let alignedCount = 0
    let syncSum = 0
    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i]
      const diff = Math.abs(ch.value - ch.target)
      if (diff <= ch.tolerance) alignedCount++
      syncSum += Math.max(0, 1 - diff / 0.55)
    }
    const allAligned = channels.length > 0 && alignedCount === channels.length
    const syncPct = channels.length > 0 ? (allAligned ? 100 : Math.min(99, Math.round((syncSum / channels.length) * 100))) : 0

    // Grid Sync progress bar
    const syncCol = allAligned ? C_GREEN : C_WARN
    this.drawStatBar(
      verts,
      bx + 28,
      by + 60,
      boxW - 56,
      22,
      syncPct / 100,
      t('form.ui.power_calibrate.sync_readout', { pct: syncPct }),
      syncCol,
      syncCol
    )

    // Oscilloscope waveform display
    const oscX = bx + 28
    const oscY = by + 92
    const oscW = boxW - 56
    const oscH = 104
    const oscMidY = oscY + oscH * 0.5
    this.pushRect(verts, oscX, oscY, oscW, oscH, 0.01, 0.03, 0.01, 0.98)
    this.pushOutline(verts, oscX, oscY, oscW, oscH, 2, ...(allAligned ? C_GREEN : C_GREEN_DIM), 1.0)

    // Oscilloscope reticle grid lines
    for (let gx = 1; gx < 8; gx++) {
      const lx = oscX + (oscW * gx) / 8
      this.pushLineQuad(verts, lx, oscY + 2, lx, oscY + oscH - 2, 1, ...C_GREEN_DARK, 0.45)
    }
    for (let gy = 1; gy < 4; gy++) {
      const ly = oscY + (oscH * gy) / 4
      this.pushLineQuad(verts, oscX + 2, ly, oscX + oscW - 2, ly, gy === 2 ? 1.5 : 1, ...C_GREEN_DARK, gy === 2 ? 0.7 : 0.45)
    }

    // Plot reference harmonic waveform & operator's live harmonic waveform
    const waveSegs = 56
    const nowTime = state.time || 0
    const evalWaveY = (u, chList, useTarget) => {
      let sum = 0
      for (let i = 0; i < chList.length; i++) {
        const v = useTarget ? chList[i].target : chList[i].value
        const freq = (i + 1) * (0.8 + v * 2.4)
        const amp = 0.22 + v * 0.26
        sum += Math.sin(u * Math.PI * 2 * freq + v * 6.283 + nowTime * (1.4 + i * 0.35)) * amp
      }
      const norm = chList.length > 0 ? sum / (chList.length * 0.48) : 0
      return oscMidY - Math.max(-0.92, Math.min(0.92, norm)) * (oscH * 0.42)
    }

    let prevRefX = oscX + 6
    let prevRefY = evalWaveY(0, channels, true)
    let prevCurX = oscX + 6
    let prevCurY = evalWaveY(0, channels, false)
    const spanW = oscW - 12
    const liveCol = allAligned ? [0.22, 0.98, 0.46] : [0.94, 0.80, 0.22]
    for (let s = 1; s <= waveSegs; s++) {
      const u = s / waveSegs
      const px = oscX + 6 + u * spanW
      const rY = evalWaveY(u, channels, true)
      const cY = evalWaveY(u, channels, false)
      this.pushLineQuad(verts, prevRefX, prevRefY, px, rY, 2, 0.14, 0.56, 0.26, 0.75)
      this.pushLineQuad(overlayVerts, prevCurX, prevCurY, px, cY, allAligned ? 3 : 2.5, ...liveCol, 0.95)
      prevRefX = px; prevRefY = rY
      prevCurX = px; prevCurY = cY
    }

    // 4 Interactive Calibration Sliders
    const rowStartY = by + 208
    const rowStep = 50
    const rowH = 44
    const labelW = Math.min(168, Math.floor(boxW * 0.28))
    const stepBtnW = 32
    const trackX = bx + 28 + labelW + 8 + stepBtnW + 8
    const trackW = Math.max(140, bx + boxW - 28 - stepBtnW - 8 - trackX)

    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i]
      const ry = rowStartY + i * rowStep
      const isOk = Math.abs(ch.value - ch.target) <= ch.tolerance
      const isSel = cal.selectedChannel === i
      const rowBorder = isSel ? C_GREEN : isOk ? [0.16, 0.65, 0.28] : C_GREEN_DIM

      this.pushRect(verts, bx + 28, ry, boxW - 56, rowH, ...(isSel ? [0.02, 0.08, 0.03] : C_PANEL_IN), 0.96)
      this.pushOutline(verts, bx + 28, ry, boxW - 56, rowH, isSel ? 2 : 1, ...rowBorder, 1.0)

      const chName = t(`form.ui.power_calibrate.ch_${i}`)
      const statusTag = isOk ? t('form.ui.power_calibrate.channel_ok') : t('form.ui.power_calibrate.channel_tune')
      this.pushTextFit(verts, chName, bx + 38, ry + 7, labelW - 14, 1.5, ...(isSel ? C_GREEN : C_GREEN_DIM), 1.0, true, 1.0)
      this.pushTextFit(verts, `${statusTag} ${Math.round(ch.value * 100)}%`, bx + 38, ry + 23, labelW - 14, 1.5, ...(isOk ? C_GREEN : C_WARN), 1.0, true, 1.0)

      this.clickTargets.push({
        x: bx + 28,
        y: ry,
        w: labelW,
        h: rowH,
        onClick: () => {
          state.onSelectCalibChannel?.(i)
          return 'slot'
        },
      })

      const btnY = ry + 8
      this.drawButton(verts, trackX - stepBtnW - 8, btnY, stepBtnW, 28, '-', () => {
        state.onSelectCalibChannel?.(i)
        state.onStepCalibChannel?.(i, -0.04)
        return 'slot'
      }, { textScale: 2 })

      const trackY = ry + 9
      const trackH = 26
      this.pushRect(verts, trackX, trackY, trackW, trackH, 0.01, 0.02, 0.01, 0.98)
      this.pushOutline(verts, trackX, trackY, trackW, trackH, 1, ...C_GREEN_DIM, 0.95)

      // Shaded green target acceptance band inside slider
      const bandMin = Math.max(0, ch.target - ch.tolerance)
      const bandMax = Math.min(1, ch.target + ch.tolerance)
      const bandPx = trackX + Math.floor(bandMin * trackW)
      const bandPw = Math.max(6, Math.floor((bandMax - bandMin) * trackW))
      this.pushRect(verts, bandPx, trackY + 2, bandPw, trackH - 4, 0.10, 0.44, 0.16, 0.55)
      const targetCenterPx = trackX + Math.floor(ch.target * trackW)
      this.pushRect(verts, targetCenterPx - 1, trackY + 1, 2, trackH - 2, 0.24, 0.96, 0.42, 0.85)

      // Current value fill + draggable needle
      const knobX = trackX + Math.max(3, Math.min(trackW - 5, Math.floor(ch.value * trackW)))
      this.pushRect(overlayVerts, trackX + 2, trackY + 10, Math.max(0, knobX - trackX - 2), 6, ...(isOk ? C_GREEN : C_WARN), 0.72)
      this.pushRect(overlayVerts, knobX - 4, trackY - 2, 8, trackH + 4, ...(isOk ? [0.82, 1.0, 0.86] : [1.0, 0.82, 0.28]), 0.98)
      this.pushOutline(overlayVerts, knobX - 4, trackY - 2, 8, trackH + 4, 1, 0.04, 0.08, 0.04, 1.0)

      this.clickTargets.push({
        x: trackX,
        y: trackY - 4,
        w: trackW,
        h: trackH + 8,
        onClick: () => {
          state.onSelectCalibChannel?.(i)
          const norm = Math.max(0.02, Math.min(0.98, (this.mouseX - trackX) / trackW))
          state.onSetCalibChannel?.(i, norm)
          this._calibDrag = { idx: i, x: trackX, w: trackW, onSet: state.onSetCalibChannel }
          return 'slot'
        },
      })

      this.drawButton(verts, trackX + trackW + 8, btnY, stepBtnW, 28, '+', () => {
        state.onSelectCalibChannel?.(i)
        state.onStepCalibChannel?.(i, 0.04)
        return 'slot'
      }, { textScale: 2 })
    }

    const statusLine = allAligned
      ? t('form.ui.power_calibrate.ready_status')
      : (cal.feedbackText || t('form.ui.power_calibrate.tune_status', { aligned: alignedCount }))
    this.pushTextCenteredFit(verts, statusLine, cx, by + boxH - 102, boxW - 44, 1.5, ...(allAligned ? C_GREEN : C_WARN), 1.0, true, 1.0)

    this.pushTextCenteredFit(verts, t('form.ui.power_calibrate.slider_hint'), cx, by + boxH - 82, boxW - 44, 1.2, ...C_GREEN_DIM, 1.0, true, 1.0)

    const btnY = by + boxH - 54
    const engageW = 228
    const abortW = 176
    this.drawButton(
      verts,
      cx - Math.floor((engageW + abortW + 18) / 2),
      btnY,
      engageW,
      38,
      t('form.ui.power_calibrate.engage'),
      () => {
        state.onEngagePowerBreaker?.()
        return 'silent'
      },
      { disabled: !allAligned, active: allAligned, textScale: 1.8 }
    )
    this.drawButton(
      verts,
      cx - Math.floor((engageW + abortW + 18) / 2) + engageW + 18,
      btnY,
      abortW,
      38,
      t('form.ui.power_calibrate.abort'),
      state.onCancelPowerCalibrate,
      { danger: true, textScale: 1.8 }
    )
  }

  renderSafeCrackScreen(verts, texVerts, overlayVerts, width, height, state) {
    const sc = state.safeCrack
    if (!sc) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    // Physical Safe Door Palette (brushed steel, dark iron, burnished brass)
    const STEEL_FRAME = [0.11, 0.12, 0.14]
    const STEEL_BODY = [0.17, 0.19, 0.22]
    const STEEL_LIGHT = [0.35, 0.39, 0.44]
    const STEEL_DARK = [0.06, 0.07, 0.09]
    const STEEL_WELL = [0.07, 0.08, 0.10]
    const SILVER = [0.76, 0.80, 0.85]
    const SILVER_DIM = [0.52, 0.56, 0.62]
    const BRASS = [0.78, 0.62, 0.26]
    const BRASS_HI = [0.95, 0.81, 0.42]
    const BRASS_DARK = [0.38, 0.29, 0.11]
    const BRASS_PLATE = [0.20, 0.16, 0.09]
    const CRIMSON = [0.90, 0.28, 0.24]
    const AMBER = [0.95, 0.64, 0.20]
    const EMERALD = [0.30, 0.84, 0.50]

    // Subtle dark room backdrop (no CRT scanlines)
    this.pushRect(verts, 0, 0, width, height, 0.02, 0.02, 0.03, 0.74)

    const boxW = Math.min(660, width - 24)
    const boxH = 492
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    // Drop shadow behind heavy vault door panel
    this.pushRect(verts, bx + 7, by + 9, boxW, boxH, 0.0, 0.0, 0.0, 0.55)

    // Outer heavy steel safe door bevel
    this.pushRect(verts, bx, by, boxW, boxH, ...STEEL_FRAME, 0.99)
    this.pushRect(verts, bx, by, boxW, 3, ...STEEL_LIGHT, 0.85)
    this.pushRect(verts, bx, by, 3, boxH, ...STEEL_LIGHT, 0.75)
    this.pushRect(verts, bx, by + boxH - 4, boxW, 4, ...STEEL_DARK, 0.95)
    this.pushRect(verts, bx + boxW - 4, by, 4, boxH, ...STEEL_DARK, 0.95)

    // Brushed gunmetal steel door surface
    const innerX = bx + 10
    const innerY = by + 10
    const innerW = boxW - 20
    const innerH = boxH - 20
    this.pushRect(verts, innerX, innerY, innerW, innerH, ...STEEL_BODY, 0.99)
    for (let sy = innerY + 4; sy < innerY + innerH - 4; sy += 10) {
      const bright = ((sy - innerY) / 10) % 2 === 0
      this.pushRect(verts, innerX + 2, sy, innerW - 4, 4, ...(bright ? STEEL_LIGHT : STEEL_DARK), bright ? 0.06 : 0.11)
    }
    // Recessed vault door seam
    this.pushOutline(verts, innerX, innerY, innerW, innerH, 2, ...STEEL_DARK, 0.92)
    this.pushOutline(verts, innerX + 2, innerY + 2, innerW - 4, innerH - 4, 1, ...STEEL_LIGHT, 0.25)

    // 4 heavy corner hex bolts / rivets
    const boltCoords = [
      [innerX + 16, innerY + 16],
      [innerX + innerW - 16, innerY + 16],
      [innerX + 16, innerY + innerH - 16],
      [innerX + innerW - 16, innerY + innerH - 16],
    ]
    for (const [rx, ry] of boltCoords) {
      this.pushDisc(verts, rx, ry, 10, 12, ...STEEL_DARK, 0.95)
      this.pushDisc(verts, rx, ry, 7, 6, ...STEEL_LIGHT, 0.85)
      this.pushDisc(verts, rx, ry, 5, 6, ...STEEL_BODY, 0.95)
      this.pushLineQuad(verts, rx - 4, ry - 1, rx + 4, ry + 1, 2, ...STEEL_DARK, 0.85)
    }

    // Stamped brass nameplate at top center
    const plateW = Math.min(340, boxW - 110)
    const plateH = 28
    const plateX = cx - Math.floor(plateW / 2)
    const plateY = by + 20
    this.pushRect(verts, plateX, plateY, plateW, plateH, ...BRASS_PLATE, 0.98)
    this.pushOutline(verts, plateX, plateY, plateW, plateH, 2, ...BRASS, 0.95)
    this.pushRect(verts, plateX + 2, plateY + 2, plateW - 4, 2, ...BRASS_HI, 0.45)
    this.pushDisc(verts, plateX + 10, plateY + plateH / 2, 3, 8, ...BRASS_HI, 0.9)
    this.pushDisc(verts, plateX + plateW - 10, plateY + plateH / 2, 3, 8, ...BRASS_HI, 0.9)
    this.pushTextCenteredFit(verts, t('form.ui.safe_crack.title'), cx, plateY + 7, plateW - 36, 1.8, ...BRASS_HI, 1.0, true, 1.2)

    this.pushTextCenteredFit(verts, t('form.ui.safe_crack.subtitle'), cx, by + 54, boxW - 44, 1.35, ...SILVER_DIM, 1.0, true, 1.0)

    // Top Instrument Strip: Left = Real Lockpick Pouch Count, Right = Active Pick Tension/Stress
    const stripY = by + 70
    const stripH = 34
    const badgeW = Math.min(204, Math.floor((boxW - 72) / 2))

    // Left badge: Lockpick icon + live count
    const leftBadgeX = bx + 26
    this.pushRect(verts, leftBadgeX, stripY, badgeW, stripH, ...STEEL_WELL, 0.96)
    this.pushOutline(verts, leftBadgeX, stripY, badgeW, stripH, 2, ...BRASS_DARK, 0.95)
    this.pushRect(verts, leftBadgeX + 2, stripY + 2, badgeW - 4, 1, ...BRASS, 0.35)
    const lockpickItem = Registry.getItem('lockpick')
    if (lockpickItem && texVerts) {
      this.drawItemIcon(texVerts, overlayVerts, { item: lockpickItem, count: 1 }, leftBadgeX + 6, stripY + 3, 28)
    }
    const livePicks = sc.infinitePicks
      ? 999
      : (state.inventory ? state.inventory.countItem('lockpick') : Math.max(0, sc.picksLeft ?? sc.pickHealth ?? 0))
    const picksLabel = sc.infinitePicks
      ? t('form.ui.safe_crack.picks_inf')
      : t('form.ui.safe_crack.picks', { count: livePicks })
    const picksCol = !sc.infinitePicks && livePicks <= 1 ? CRIMSON : BRASS_HI
    this.pushTextFit(verts, picksLabel, leftBadgeX + 38, stripY + 11, badgeW - 46, 1.5, ...picksCol, 1.0, true, 1.0)

    // Right badge: Pick Tension / Strain gauge (0..3 hits before current pick snaps)
    const rightBadgeX = bx + boxW - 26 - badgeW
    this.pushRect(verts, rightBadgeX, stripY, badgeW, stripH, ...STEEL_WELL, 0.96)
    this.pushOutline(verts, rightBadgeX, stripY, badgeW, stripH, 2, ...STEEL_LIGHT, 0.45)
    const maxStress = sc.maxFailHits || 3
    const stressHits = Math.max(0, Math.min(maxStress, sc.failHits || 0))
    this.pushTextFit(verts, t('form.ui.safe_crack.stress'), rightBadgeX + 8, stripY + 11, badgeW - 80, 1.35, ...SILVER, 1.0, true, 0.95)
    for (let i = 0; i < maxStress; i++) {
      const pipX = rightBadgeX + badgeW - 68 + i * 20
      const pipY = stripY + 10
      const active = i < stressHits
      const pipCol = i === maxStress - 1 ? CRIMSON : i === 1 ? AMBER : BRASS_HI
      this.pushRect(verts, pipX, pipY, 15, 14, ...(active ? pipCol : STEEL_FRAME), active ? 0.95 : 0.85)
      this.pushOutline(verts, pipX, pipY, 15, 14, 1, ...(active ? [1, 0.92, 0.7] : STEEL_LIGHT), active ? 0.9 : 0.45)
    }

    // Center Recessed Safe Lock Housing Bay
    const bayW = Math.min(596, boxW - 52)
    const bayX = cx - Math.floor(bayW / 2)
    const bayY = by + 112
    const bayH = 214
    this.pushRect(verts, bayX, bayY, bayW, bayH, ...STEEL_WELL, 0.98)
    this.pushOutline(verts, bayX, bayY, bayW, bayH, 2, ...STEEL_DARK, 1.0)
    this.pushRect(verts, bayX + 2, bayY + 2, bayW - 4, 2, ...STEEL_DARK, 0.9)
    this.pushRect(verts, bayX + 2, bayY + bayH - 3, bayW - 4, 2, ...STEEL_LIGHT, 0.25)

    // Side structural lock-bolt bars peeking inside the recessed bay (left & right of housing)
    for (const side of [-1, 1]) {
      const boltBarX = side < 0 ? bayX + 18 : bayX + bayW - 64
      const boltSlide = Math.round(((sc.cylinderAngle || 0) / 90) * 14) * (side < 0 ? 1 : -1)
      this.pushRect(verts, boltBarX + boltSlide, bayY + 58, 46, 22, ...STEEL_BODY, 0.95)
      this.pushRect(verts, boltBarX + boltSlide, bayY + 60, 46, 5, ...STEEL_LIGHT, 0.55)
      this.pushOutline(verts, boltBarX + boltSlide, bayY + 58, 46, 22, 2, ...STEEL_DARK, 0.95)
      this.pushRect(verts, boltBarX + boltSlide, bayY + 134, 46, 22, ...STEEL_BODY, 0.95)
      this.pushRect(verts, boltBarX + boltSlide, bayY + 136, 46, 5, ...STEEL_LIGHT, 0.55)
      this.pushOutline(verts, boltBarX + boltSlide, bayY + 134, 46, 22, 2, ...STEEL_DARK, 0.95)
    }

    // Mechanical Lock Cylinder Center (with subtle bind shake)
    const shakeX = sc.failShake > 0 ? Math.sin((state.time || 0) * 72) * 3.8 : 0
    const shakeY = sc.failShake > 0 ? Math.cos((state.time || 0) * 61) * 1.4 : 0
    const dialCx = cx + shakeX
    const dialCy = bayY + 108 + shakeY
    const housingR = 98
    const bezelR = 86
    const plugR = 46

    // Interactive click target over lock housing so mouse click aims pick angle smoothly
    this.clickTargets.push({
      x: cx - housingR - 14,
      y: bayY + 4,
      w: (housingR + 14) * 2,
      h: bayH - 8,
      onClick: () => {
        const dx = this.mouseX - cx
        const dy = Math.min(-4, this.mouseY - (bayY + 108))
        const deg = Math.max(-88, Math.min(88, (Math.atan2(dx, -dy) * 180) / Math.PI))
        state.onSetSafeAngle?.(deg)
        return 'silent'
      },
    })

    // Layered circular steel lock collar & machined bezel
    this.pushDisc(verts, dialCx + 3, dialCy + 4, housingR + 2, 36, 0.0, 0.0, 0.0, 0.55)
    this.pushDisc(verts, dialCx, dialCy, housingR, 36, ...STEEL_FRAME, 1.0)
    this.pushRing(verts, dialCx, dialCy, housingR - 3, housingR, 36, ...STEEL_LIGHT, 0.55)
    this.pushRing(verts, dialCx, dialCy, bezelR, housingR - 3, 36, ...STEEL_BODY, 0.98)
    this.pushRing(verts, dialCx, dialCy, bezelR - 2, bezelR, 36, ...STEEL_DARK, 0.95)
    // Recessed dark tumbler chamber cavity
    this.pushDisc(verts, dialCx, dialCy, bezelR - 2, 36, 0.05, 0.06, 0.07, 1.0)
    // Subtle inner brushed steel guide ring
    this.pushRing(verts, dialCx, dialCy, plugR + 4, plugR + 7, 32, ...STEEL_LIGHT, 0.25)

    // 4 tiny brass mounting screws around outer lock collar
    for (const deg of [-135, -45, 45, 135]) {
      const r = (deg * Math.PI) / 180
      const sx = dialCx + Math.cos(r) * (housingR - 6)
      const sy = dialCy + Math.sin(r) * (housingR - 6)
      this.pushDisc(verts, sx, sy, 3.2, 8, ...BRASS_DARK, 0.95)
      this.pushDisc(verts, sx, sy, 2.0, 8, ...BRASS, 0.9)
    }

    // Etched degree scale along upper arc (-90° to +90°)
    for (let deg = -90; deg <= 90; deg += 15) {
      const rad = (deg * Math.PI) / 180
      const isMajor = deg % 45 === 0
      const inner = isMajor ? bezelR - 14 : bezelR - 8
      const x0 = dialCx + Math.sin(rad) * inner
      const y0 = dialCy - Math.cos(rad) * inner
      const x1 = dialCx + Math.sin(rad) * (bezelR - 1)
      const y1 = dialCy - Math.cos(rad) * (bezelR - 1)
      const col = isMajor ? BRASS_HI : SILVER_DIM
      this.pushLineQuad(verts, x0, y0, x1, y1, deg === 0 ? 3.2 : isMajor ? 2.4 : 1.6, ...col, isMajor ? 0.95 : 0.65)
    }
    // Top 12-o'clock brass index marker
    this.pushRect(verts, dialCx - 4, dialCy - housingR + 2, 8, 6, ...BRASS_HI, 0.95)

    // Shear-line ring around rotating brass cylinder plug
    const prog = Math.max(0, Math.min(1, (sc.cylinderAngle || 0) / 90))
    const shearCol = sc.jammed ? CRIMSON : prog > 0.65 ? EMERALD : BRASS_DARK
    this.pushRing(verts, dialCx, dialCy, plugR, plugR + 4, 32, ...shearCol, sc.jammed || prog > 0.65 ? 0.82 : 0.95)

    // Rotating Machined Brass Lock Cylinder Face
    this.pushDisc(verts, dialCx, dialCy, plugR, 32, ...BRASS_DARK, 1.0)
    this.pushDisc(verts, dialCx, dialCy, plugR - 3, 32, ...BRASS, 1.0)
    this.pushDisc(verts, dialCx - 1, dialCy - 2, plugR - 8, 28, ...BRASS_HI, 0.28)
    this.pushRing(verts, dialCx, dialCy, plugR - 12, plugR - 10, 28, ...BRASS_DARK, 0.72)

    const cylRad = ((sc.cylinderAngle || 0) * Math.PI) / 180
    const sinC = Math.sin(cylRad)
    const cosC = Math.cos(cylRad)
    // Perpendicular right vector to cylinder axis
    const rightX = cosC
    const rightY = sinC

    // Pin-tumbler drill cap dots along top side of rotating brass plug
    for (let p = -1; p <= 1; p++) {
      const pxDot = dialCx + sinC * 32 + rightX * (p * 11)
      const pyDot = dialCy - cosC * 32 + rightY * (p * 11)
      this.pushDisc(verts, pxDot, pyDot, 2.5, 8, ...BRASS_DARK, 0.85)
    }

    // Realistic Stepped Keyway Recess (rotates with cylinderAngle)
    const keyTopX = dialCx + sinC * 27
    const keyTopY = dialCy - cosC * 27
    const keyBotX = dialCx - sinC * 27
    const keyBotY = dialCy + cosC * 27
    // Outer brass bevel edge of keyhole
    this.pushLineQuad(verts, keyBotX, keyBotY, keyTopX, keyTopY, 14, ...BRASS_DARK, 0.95)
    // Deep recessed dark keyway channel
    this.pushLineQuad(verts, keyBotX, keyBotY, keyTopX, keyTopY, 9.5, 0.03, 0.03, 0.04, 1.0)
    // Classic side warding teeth inside keyhole
    const ward1X = dialCx + sinC * 9 + rightX * 3.5
    const ward1Y = dialCy - cosC * 9 + rightY * 3.5
    const ward2X = dialCx - sinC * 8 - rightX * 3.5
    const ward2Y = dialCy + cosC * 8 - rightY * 3.5
    this.pushDisc(verts, ward1X, ward1Y, 3.2, 8, ...BRASS_DARK, 0.95)
    this.pushDisc(verts, ward2X, ward2Y, 3.2, 8, ...BRASS_DARK, 0.95)
    // Bright brass specular lip on upper-left rim of keyway
    this.pushLineQuad(verts, keyBotX - rightX * 5.5, keyBotY - rightY * 5.5, keyTopX - rightX * 5.5, keyTopY - rightY * 5.5, 1.5, ...BRASS_HI, 0.72)

    // L-Shaped Steel Tension Wrench inserted into lower keyway (rotates with cylinderAngle)
    const twBaseX = dialCx - sinC * 16
    const twBaseY = dialCy + cosC * 16
    const twKneeX = dialCx - sinC * 54
    const twKneeY = dialCy + cosC * 54
    const twTipX = twKneeX + rightX * 44
    const twTipY = twKneeY + rightY * 44
    // Wrench dark outline + steel body + metallic shine
    this.pushLineQuad(overlayVerts, twBaseX, twBaseY, twKneeX, twKneeY, 9, ...STEEL_DARK, 0.96)
    this.pushLineQuad(overlayVerts, twKneeX, twKneeY, twTipX, twTipY, 9, ...STEEL_DARK, 0.96)
    this.pushLineQuad(overlayVerts, twBaseX, twBaseY, twKneeX, twKneeY, 6, ...SILVER_DIM, 0.98)
    this.pushLineQuad(overlayVerts, twKneeX, twKneeY, twTipX, twTipY, 6, ...SILVER_DIM, 0.98)
    this.pushLineQuad(overlayVerts, twBaseX, twBaseY, twKneeX, twKneeY, 2, ...SILVER, 0.85)
    this.pushLineQuad(overlayVerts, twKneeX, twKneeY, twTipX, twTipY, 2, ...SILVER, 0.85)
    this.pushDisc(overlayVerts, twKneeX, twKneeY, 4.5, 10, ...SILVER_DIM, 1.0)

    // Tapered Spring-Steel Hook Lockpick (aimed along sc.pickAngle, bends slightly on jam)
    const bendDeg = sc.jammed && sc.failShake > 0 ? Math.sin((state.time || 0) * 90) * 2.5 : 0
    const pickRad = (((sc.pickAngle || 0) + bendDeg) * Math.PI) / 180
    const pSin = Math.sin(pickRad)
    const pCos = Math.cos(pickRad)
    const pRightX = pCos
    const pRightY = pSin

    // Hook tip deep inside the upper keyhole
    const tipX = dialCx + pSin * 4 + pRightX * 4
    const tipY = dialCy - pCos * 4 + pRightY * 4
    const neckX = dialCx + pSin * 14
    const neckY = dialCy - pCos * 14
    const shaftEndX = dialCx + pSin * 66
    const shaftEndY = dialCy - pCos * 66
    const gripEndX = dialCx + pSin * 104
    const gripEndY = dialCy - pCos * 104

    const pickShaftCol = sc.jammed ? [0.96, 0.56, 0.36] : [0.84, 0.88, 0.93]
    // Shadow/outline under pick shaft
    this.pushLineQuad(overlayVerts, neckX, neckY, shaftEndX, shaftEndY, 6.5, ...STEEL_DARK, 0.95)
    // Hook tip + tapered steel shaft + specular highlight
    this.pushLineQuad(overlayVerts, tipX, tipY, neckX, neckY, 3.5, ...pickShaftCol, 1.0)
    this.pushLineQuad(overlayVerts, neckX, neckY, shaftEndX, shaftEndY, 4.0, ...pickShaftCol, 1.0)
    this.pushLineQuad(overlayVerts, neckX, neckY, shaftEndX, shaftEndY, 1.4, 1.0, 1.0, 1.0, 0.78)
    // Knurled steel & brass lockpick handle
    this.pushLineQuad(overlayVerts, shaftEndX, shaftEndY, gripEndX, gripEndY, 10.5, ...STEEL_DARK, 0.98)
    this.pushLineQuad(overlayVerts, shaftEndX, shaftEndY, gripEndX, gripEndY, 7.5, 0.24, 0.26, 0.30, 1.0)
    this.pushLineQuad(overlayVerts, shaftEndX + pSin * 4, shaftEndY - pCos * 4, gripEndX - pSin * 4, gripEndY + pCos * 4, 2.5, ...BRASS, 0.85)
    // Brass pommel rivet on pick handle
    this.pushDisc(overlayVerts, gripEndX - pSin * 5, gripEndY + pCos * 5, 2.4, 8, ...BRASS_HI, 0.95)

    // Friction sparks when pick binds hard
    if (sc.jammed && sc.failShake > 0) {
      for (let sp = 0; sp < 4; sp++) {
        const sa = pickRad + (sp - 1.5) * 0.55 + ((state.time || 0) * 14)
        const sd = 12 + ((sp * 7) % 14)
        const sx = dialCx + Math.sin(sa) * sd
        const sy = dialCy - Math.cos(sa) * sd
        this.pushRect(overlayVerts, sx - 2, sy - 2, 4, 4, 1.0, sp % 2 === 0 ? 0.75 : 0.42, 0.14, 0.95)
      }
    }

    // Stamped mechanical angle readout in bottom-right of lock bay
    const angleLabel = t('form.ui.safe_crack.angle', { angle: Math.round(sc.pickAngle) })
    const angBadgeW = 92
    const angBadgeX = bayX + bayW - angBadgeW - 10
    const angBadgeY = bayY + bayH - 28
    this.pushRect(verts, angBadgeX, angBadgeY, angBadgeW, 20, ...STEEL_FRAME, 0.95)
    this.pushOutline(verts, angBadgeX, angBadgeY, angBadgeW, 20, 1, ...BRASS_DARK, 0.9)
    this.pushTextCenteredFit(verts, angleLabel, angBadgeX + angBadgeW / 2, angBadgeY + 5, angBadgeW - 10, 1.35, ...BRASS_HI, 1.0, true, 1.0)

    // Recessed Cylinder Turn Gauge Bar
    const barW = Math.min(510, boxW - 72)
    const barX = Math.floor(cx - barW / 2)
    const barY = by + 334
    this.pushRect(verts, barX, barY, barW, 20, ...STEEL_WELL, 0.98)
    this.pushOutline(verts, barX, barY, barW, 20, 2, ...STEEL_LIGHT, 0.55)
    const fillW = Math.floor((barW - 4) * prog)
    if (fillW > 0) {
      const fillCol = sc.jammed ? CRIMSON : prog > 0.72 ? EMERALD : BRASS
      this.pushRect(verts, barX + 2, barY + 2, fillW, 16, ...fillCol, 0.92)
      this.pushRect(verts, barX + 2, barY + 2, fillW, 4, 1.0, 0.96, 0.85, 0.25)
    }
    this.pushTextCenteredFit(verts, t('form.ui.safe_crack.cylinder', { pct: Math.round(prog * 100) }), cx, barY + 4, barW - 16, 1.45, 0.96, 0.97, 0.99, 1.0, true, 1.0)

    const leftKey = this.getKeyLabel(state, 'moveLeft', true)
    const rightKey = this.getKeyLabel(state, 'moveRight', true)
    const jumpKey = this.getKeyLabel(state, 'jump', true)

    // Status message plaque (wrapped cleanly up to 2 lines)
    const safeHint = state?.inputDevice === 'controller'
      ? t('form.ui.safe_crack.hint_controller', { left: leftKey, right: rightKey, jump: jumpKey })
      : t('form.ui.safe_crack.hint', { left: leftKey, right: rightKey, jump: jumpKey })
    const msg = sc.feedbackText || safeHint
    const msgCol = sc.jammed ? [0.98, 0.52, 0.42] : prog > 0.65 ? EMERALD : BRASS_HI
    const msgLines = this.wrapText(msg, boxW - 56, 1.4)
    if (msgLines.length <= 1) {
      this.pushTextCenteredFit(verts, msg, cx, by + 368, boxW - 56, 1.4, ...msgCol, 1.0, true, 1.0)
    } else {
      this.pushTextCenteredFit(verts, msgLines[0], cx, by + 361, boxW - 56, 1.35, ...msgCol, 1.0, true, 1.0)
      this.pushTextCenteredFit(verts, msgLines.slice(1).join(' '), cx, by + 377, boxW - 56, 1.35, ...msgCol, 1.0, true, 1.0)
    }

    // Helper for beveled physical steel/brass safe buttons
    const drawSafeButton = (x, y, w, h, label, onClick, style = 'steel') => {
      const hov = this.isHovered(x, y, w, h)
      const bg = style === 'brass'
        ? (hov ? [0.40, 0.31, 0.13] : [0.27, 0.21, 0.09])
        : style === 'danger'
          ? (hov ? [0.38, 0.13, 0.13] : [0.23, 0.10, 0.11])
          : (hov ? [0.26, 0.29, 0.34] : [0.16, 0.18, 0.21])
      const border = style === 'brass'
        ? (hov ? BRASS_HI : BRASS)
        : style === 'danger'
          ? (hov ? [0.96, 0.40, 0.36] : [0.64, 0.24, 0.22])
          : (hov ? SILVER : STEEL_LIGHT)
      const txtCol = style === 'brass'
        ? BRASS_HI
        : style === 'danger'
          ? [0.98, 0.78, 0.76]
          : (hov ? [0.96, 0.98, 1.0] : SILVER)
      this.pushRect(verts, x, y, w, h, ...bg, 0.98)
      this.pushRect(verts, x + 2, y + 2, w - 4, 2, ...border, 0.35)
      this.pushOutline(verts, x, y, w, h, 2, ...border, 0.96)
      const textScale = style === 'danger' ? 1.55 : 1.45
      this.pushTextCenteredFit(verts, label, x + w / 2, y + Math.floor((h - 7 * textScale) / 2), w - 16, textScale, ...txtCol, 1.0, true, 1.0)
      this.clickTargets.push({ x, y, w, h, onClick })
    }

    // Tactile metallic control switches
    const btnY = by + 398
    const sideBtnW = 160
    const midBtnW = Math.min(232, boxW - 56 - sideBtnW * 2 - 20)
    drawSafeButton(bx + 28, btnY, sideBtnW, 36, t('form.ui.safe_crack.pick_left', { key: leftKey }), () => { state.onStepSafeAngle?.(-8); return 'silent' }, 'steel')
    drawSafeButton(cx - Math.floor(midBtnW / 2), btnY, midBtnW, 36, t('form.ui.safe_crack.turn_lock', { key: jumpKey }), () => { state.onTrySafeUnlock?.(); return 'silent' }, 'brass')
    drawSafeButton(bx + boxW - 28 - sideBtnW, btnY, sideBtnW, 36, t('form.ui.safe_crack.pick_right', { key: rightKey }), () => { state.onStepSafeAngle?.(8); return 'silent' }, 'steel')

    drawSafeButton(cx - 108, by + 442, 216, 32, t('form.ui.safe_crack.step_back'), state.onCancelSafeCrack, 'danger')
  }

  renderVendingScreen(verts, texVerts, overlayVerts, width, height, state) {
    const vm = state.vending
    if (!vm) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const now = Number.isFinite(state.time) ? state.time : (performance.now() * 0.001)

    // Physical Teal Steel Vending Machine Palette (matching 3D vending_machine block)
    const CAB_FRAME = [0.08, 0.22, 0.26]
    const CAB_BODY = [0.14, 0.37, 0.42]
    const CAB_MID = [0.19, 0.48, 0.54]
    const CAB_LIGHT = [0.30, 0.72, 0.78]
    const CAB_DARK = [0.04, 0.12, 0.14]
    const GLASS_BG = [0.025, 0.055, 0.075]
    const GLASS_CELL = [0.04, 0.085, 0.11]
    const SHELF_METAL = [0.22, 0.28, 0.32]
    const SHELF_HI = [0.46, 0.56, 0.62]
    const COIL_WIRE = [0.56, 0.64, 0.69]
    const COIL_SHADOW = [0.20, 0.25, 0.29]
    const CONSOLE_BG = [0.09, 0.11, 0.13]
    const CONSOLE_WELL = [0.035, 0.05, 0.06]
    const KEY_FACE = [0.16, 0.21, 0.24]
    const KEY_HOV = [0.24, 0.36, 0.41]
    const KEY_PRESS = [0.32, 0.66, 0.72]
    const LED_BG = [0.02, 0.045, 0.038]
    const LED_GREEN = [0.30, 0.94, 0.54]
    const LED_AMBER = [0.96, 0.76, 0.28]
    const LED_RED = [0.94, 0.30, 0.26]
    const GOLD = [0.95, 0.81, 0.42]
    const SILVER = [0.78, 0.84, 0.88]
    const SILVER_DIM = [0.50, 0.56, 0.60]

    // Subtle dark backdrop
    this.pushRect(verts, 0, 0, width, height, 0.01, 0.02, 0.025, 0.76)

    const boxW = Math.min(720, width - 20)
    const boxH = Math.min(520, height - 16)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    // Cabinet drop shadow & outer beveled teal-steel chassis
    this.pushRect(verts, bx + 7, by + 9, boxW, boxH, 0.0, 0.0, 0.0, 0.56)
    this.pushRect(verts, bx, by, boxW, boxH, ...CAB_FRAME, 0.99)
    this.pushRect(verts, bx, by, boxW, 3, ...CAB_LIGHT, 0.85)
    this.pushRect(verts, bx, by, 3, boxH, ...CAB_LIGHT, 0.75)
    this.pushRect(verts, bx, by + boxH - 4, boxW, 4, ...CAB_DARK, 0.95)
    this.pushRect(verts, bx + boxW - 4, by, 4, boxH, ...CAB_DARK, 0.95)

    const innerX = bx + 9
    const innerY = by + 9
    const innerW = boxW - 18
    const innerH = boxH - 18
    this.pushRect(verts, innerX, innerY, innerW, innerH, ...CAB_BODY, 0.99)
    for (let sy = innerY + 4; sy < innerY + innerH - 4; sy += 12) {
      const bright = ((sy - innerY) / 12) % 2 === 0
      this.pushRect(verts, innerX + 2, sy, innerW - 4, 4, ...(bright ? CAB_LIGHT : CAB_DARK), bright ? 0.06 : 0.09)
    }
    this.pushOutline(verts, innerX, innerY, innerW, innerH, 2, ...CAB_DARK, 0.92)
    this.pushOutline(verts, innerX + 2, innerY + 2, innerW - 4, innerH - 4, 1, ...CAB_LIGHT, 0.28)

    // Corner cabinet rivets
    const rivets = [
      [innerX + 11, innerY + 11],
      [innerX + innerW - 11, innerY + 11],
      [innerX + 11, innerY + innerH - 11],
      [innerX + innerW - 11, innerY + innerH - 11],
    ]
    for (const [rx, ry] of rivets) {
      this.pushDisc(verts, rx, ry, 5, 10, ...CAB_DARK, 0.92)
      this.pushDisc(verts, rx, ry, 3, 8, ...CAB_LIGHT, 0.65)
    }

    // Top illuminated Marquee Lightbox
    const marqX = innerX + 22
    const marqY = innerY + 7
    const marqW = innerW - 44
    const marqH = 32
    const marqFlicker = Math.sin(now * 29.0) > 0.96 ? 0.78 : 1.0
    this.pushRect(verts, marqX, marqY, marqW, marqH, 0.05, 0.16, 0.20, 0.98)
    this.pushRect(verts, marqX + 2, marqY + 2, marqW - 4, marqH - 4, 0.09, 0.29, 0.34, 0.88 * marqFlicker)
    this.pushRect(verts, marqX + 4, marqY + 4, marqW - 8, 2, 0.56, 0.94, 0.98, 0.45 * marqFlicker)
    this.pushOutline(verts, marqX, marqY, marqW, marqH, 2, ...CAB_DARK, 0.95)
    this.pushTextCenteredFit(verts, t('form.ui.vending.title'), cx, marqY + 9, marqW - 24, 1.85, 0.92, 0.99, 1.0, 1.0 * marqFlicker, true, 1.1)

    const contentY = marqY + marqH + 10
    const exitZoneH = 38
    const contentH = innerY + innerH - exitZoneH - contentY
    const colGap = 12
    const padX = 12
    const usableW = innerW - padX * 2 - colGap
    const leftW = Math.floor(usableW * 0.59)
    const rightW = usableW - leftW
    const leftX = innerX + padX
    const rightX = leftX + leftW + colGap

    const coins = state.coins ?? 0
    const catalog = state.vendingCatalog || []
    const vendAnim = vm.vendAnim || null
    const isAnimating = Boolean(vendAnim)
    const activeCode = String(vm.codeBuffer || '').trim().toUpperCase()
    const catalogByCode = _uiCatalogByCodeScratch
    catalogByCode.clear()
    for (let i = 0; i < catalog.length; i++) {
      if (catalog[i]?.code) catalogByCode.set(catalog[i].code, catalog[i])
    }

    const cols = 3
    const rows = Math.max(2, Math.min(3, Math.ceil(catalog.length / cols)))
    const isBayBroken = (bayCode) => {
      let hash = vm.machineSeed || 0
      for (let i = 0; i < bayCode.length; i++) {
        hash = (((hash * 31) ^ bayCode.charCodeAt(i)) >>> 0)
      }
      return (hash % 3) !== 0
    }

    // LEFT COLUMN: GLASS SHOWCASE + PICKUP TRAY
    const trayH = Math.min(72, Math.max(60, Math.floor(contentH * 0.18)))
    const trayGap = 10
    const glassX = leftX
    const glassY = contentY
    const glassW = leftW
    const glassH = contentH - trayH - trayGap

    // Recessed glass window frame
    this.pushRect(verts, glassX - 2, glassY - 2, glassW + 4, glassH + 4, ...CAB_DARK, 0.98)
    this.pushRect(verts, glassX, glassY, glassW, glassH, ...GLASS_BG, 0.99)
    this.pushOutline(verts, glassX, glassY, glassW, glassH, 2, ...CAB_MID, 0.92)

    // Cold fluorescent overhead light strip inside glass
    const tubeFlicker = (Math.sin(now * 37.0) * Math.sin(now * 7.3)) > 0.88 ? 0.72 : 1.0
    this.pushRect(verts, glassX + 6, glassY + 4, glassW - 12, 4, 0.65, 0.95, 0.99, 0.80 * tubeFlicker)
    this.pushRect(verts, glassX + 4, glassY + 8, glassW - 8, 12, 0.18, 0.48, 0.56, 0.18 * tubeFlicker)

    const gridPadX = 10
    const gridTop = glassY + 15
    const gridBot = glassY + glassH - 8
    const bayGapX = 8
    const bayGapY = 10
    const bayW = Math.floor((glassW - gridPadX * 2 - bayGapX * (cols - 1)) / cols)
    const bayH = Math.floor((gridBot - gridTop - bayGapY * (rows - 1)) / rows)

    let hoveredBayEntry = null
    let fallingDraw = null

    for (let r = 0; r < rows; r++) {
      const rowLetter = String.fromCharCode(65 + r)
      // Continuous metallic shelf support bar across row
      const rowY = gridTop + r * (bayH + bayGapY)
      const shelfBarY = rowY + bayH - 20
      this.pushRect(verts, glassX + 6, shelfBarY, glassW - 12, 20, ...SHELF_METAL, 0.94)
      this.pushRect(verts, glassX + 6, shelfBarY, glassW - 12, 2, ...SHELF_HI, 0.55)
      this.pushRect(verts, glassX + 6, shelfBarY + 18, glassW - 12, 2, 0.04, 0.06, 0.08, 0.9)

      for (let c = 0; c < cols; c++) {
        const bayCode = `${rowLetter}${c + 1}`
        const slotX = glassX + gridPadX + c * (bayW + bayGapX)
        const slotY = rowY
        const entry = catalogByCode.get(bayCode) || null
        const item = entry ? Registry.getItem(entry.itemId) : null
        const canAfford = entry ? coins >= entry.price : false
        const isSelected = activeCode === bayCode
        const isHovered = !isAnimating && this.isHovered(slotX, slotY, bayW, bayH)
        if (isHovered && entry) hoveredBayEntry = entry

        const isVendingThis = Boolean(vendAnim && vendAnim.slotCode === bayCode)
        const broken = !entry && isBayBroken(bayCode)

        // Recessed bay backing
        this.pushRect(verts, slotX, slotY, bayW, bayH - 20, ...GLASS_CELL, 0.96)
        const bayBorderCol = isVendingThis
          ? LED_GREEN
          : isSelected
            ? [0.40, 0.92, 0.96]
            : isHovered
              ? (entry ? CAB_LIGHT : SILVER_DIM)
              : [0.10, 0.19, 0.23]
        this.pushOutline(verts, slotX, slotY, bayW, bayH - 20, isSelected || isVendingThis ? 2 : 1, ...bayBorderCol, isSelected || isHovered || isVendingThis ? 0.95 : 0.7)

        if (isSelected || isVendingThis) {
          this.pushRect(verts, slotX + 2, slotY + 2, bayW - 4, bayH - 24, 0.14, 0.45, 0.52, isVendingThis ? 0.26 : 0.15)
        }

        // Spiral dispense coil geometry
        const coilCx = Math.floor(slotX + bayW * 0.5)
        const coilCy = Math.floor(slotY + (bayH - 20) * 0.50)
        const coilR = Math.max(12, Math.min(22, Math.floor((bayH - 32) * 0.42)))

        if (broken) {
          // Jammed/bent broken spiral
          this.pushRing(verts, coilCx - 2, coilCy + 2, coilR - 3, coilR, 16, ...COIL_SHADOW, 0.85, 0.4, 5.2)
          this.pushLineQuad(verts, coilCx - coilR + 2, coilCy - 6, coilCx + coilR - 3, coilCy + 8, 2, 0.45, 0.26, 0.22, 0.78)
          const errFlicker = Math.sin(now * 19.0 + r * 3 + c) > -0.25 ? 0.92 : 0.35
          this.pushTextCenteredFit(verts, t('form.ui.vending.bay_err'), coilCx, coilCy - 4, bayW - 14, 1.25, ...LED_RED, errFlicker, true, 0.9)
        } else if (!entry) {
          // Empty wire coil
          this.pushRing(verts, coilCx, coilCy, coilR - 3, coilR, 18, ...COIL_SHADOW, 0.75)
          this.pushRing(verts, coilCx, coilCy, Math.max(4, coilR - 9), Math.max(6, coilR - 7), 14, ...COIL_SHADOW, 0.55)
        } else {
          // Active spiral coil (rotates smoothly during vendAnim)
          const spinRad = isVendingThis ? (vendAnim.elapsed / 0.32) * Math.PI * 2 : (r * 0.7 + c * 1.1)
          this.pushRing(verts, coilCx, coilCy, coilR - 3.5, coilR, 20, ...COIL_SHADOW, 0.9)
          this.pushRing(verts, coilCx, coilCy, coilR - 2.5, coilR, 16, ...COIL_WIRE, 0.92, spinRad, spinRad + Math.PI * 1.35)
          const innerR = Math.max(5, coilR - 8)
          this.pushRing(verts, coilCx, coilCy, innerR - 2, innerR, 14, ...COIL_WIRE, 0.68, -spinRad * 0.8, -spinRad * 0.8 + Math.PI * 1.2)
          const spokeX = coilCx + Math.cos(spinRad) * (coilR - 1)
          const spokeY = coilCy + Math.sin(spinRad) * (coilR - 1)
          this.pushLineQuad(verts, coilCx, coilCy, spokeX, spokeY, 2, ...(isVendingThis ? LED_GREEN : SHELF_HI), isVendingThis ? 0.95 : 0.75)
        }

        // Item sprite sitting inside coil (or animating out & dropping to chute)
        if (item && texVerts) {
          const baseIconSz = Math.max(28, Math.min(44, bayW - 22, bayH - 32))
          if (isVendingThis) {
            const tEl = vendAnim.elapsed
            if (tEl < 0.24) {
              // Phase 1: Coil pushes item forward
              const p = tEl / 0.24
              const grow = Math.round(Math.sin(p * Math.PI) * 5)
              const iconSz = baseIconSz + grow
              const ix = Math.floor(coilCx - iconSz / 2)
              const iy = Math.floor(coilCy - iconSz / 2 - Math.sin(p * Math.PI) * 3)
              this.drawItemIcon(texVerts, overlayVerts, { item, count: 1 }, ix, iy, iconSz)
            } else if (tEl < 0.62) {
              // Phase 2: Item drops smoothly down behind glass into bottom tray
              const p = Math.min(1, (tEl - 0.24) / 0.38)
              const eased = p * p
              const startX = coilCx - baseIconSz / 2
              const startY = coilCy - baseIconSz / 2
              const endX = glassX + Math.floor(glassW * 0.5 - baseIconSz / 2)
              const endY = glassY + glassH + trayGap + Math.floor(trayH * 0.5 - baseIconSz / 2)
              fallingDraw = {
                item,
                x: Math.round(startX + (endX - startX) * (p * 0.65)),
                y: Math.round(startY + (endY - startY) * eased),
                size: baseIconSz,
              }
            }
            // Also draw the next item waiting behind in the coil once the front one starts dropping
            if (tEl >= 0.28) {
              const backAlphaScale = Math.min(1, (tEl - 0.28) / 0.25)
              const backSz = Math.round(baseIconSz * (0.72 + 0.28 * backAlphaScale))
              this.drawItemIcon(
                texVerts,
                overlayVerts,
                { item, count: 1 },
                Math.floor(coilCx - backSz / 2),
                Math.floor(coilCy - backSz / 2),
                backSz
              )
            }
          } else {
            this.drawItemIcon(
              texVerts,
              overlayVerts,
              { item, count: 1 },
              Math.floor(coilCx - baseIconSz / 2),
              Math.floor(coilCy - baseIconSz / 2),
              baseIconSz
            )
          }
        }

        // Shelf label strip under bay: [A1] on left, [3c] or [--] on right
        const tagY = shelfBarY + 3
        const codeTagW = 28
        this.pushRect(verts, slotX + 2, tagY, codeTagW, 14, ...(isSelected ? [0.14, 0.44, 0.50] : [0.06, 0.08, 0.10]), 0.96)
        this.pushOutline(verts, slotX + 2, tagY, codeTagW, 14, 1, ...(isSelected ? [0.46, 0.94, 0.98] : SHELF_HI), 0.7)
        this.pushTextCenteredFit(verts, bayCode, slotX + 2 + codeTagW / 2, tagY + 3, codeTagW - 4, 1.15, ...(isSelected ? [0.96, 1.0, 1.0] : SILVER), 1.0, true, 0.85)

        const priceX = slotX + codeTagW + 5
        const priceW = Math.max(20, bayW - codeTagW - 7)
        const priceLabel = entry
          ? `${entry.price}C`
          : (broken ? t('form.ui.vending.bay_off') : '--')
        const priceCol = entry
          ? (canAfford ? GOLD : LED_RED)
          : (broken ? LED_RED : SILVER_DIM)
        this.pushTextCenteredFit(verts, priceLabel, priceX + priceW / 2, tagY + 3, priceW, 1.15, ...priceCol, 0.95, true, 0.85)

        if (!isAnimating) {
          this.clickTargets.push({
            x: slotX,
            y: slotY,
            w: bayW,
            h: bayH,
            onClick: () => {
              if (entry) state.onSelectVendingSlot?.(bayCode)
              else state.onClickEmptyVendingSlot?.(bayCode, broken)
              return 'silent'
            },
          })
        }
      }
    }

    // Draw falling item icon (if currently dropping from shelf into chute)
    if (fallingDraw && texVerts) {
      this.drawItemIcon(texVerts, overlayVerts, { item: fallingDraw.item, count: 1 }, fallingDraw.x, fallingDraw.y, fallingDraw.size)
    }

    // Subtle glass glare streaks over showcase items (overlayVerts draws after texVerts)
    const glareInset = 8
    const gTop = glassY + glareInset
    const gBot = glassY + glassH - glareInset
    this.pushLineQuad(overlayVerts, glassX + 24, gTop, glassX + Math.min(glassW - 20, 130), gBot, 14, 0.78, 0.96, 1.0, 0.045)
    this.pushLineQuad(overlayVerts, glassX + 54, gTop, glassX + Math.min(glassW - 14, 160), gBot, 6, 0.86, 0.98, 1.0, 0.06)
    this.pushOutline(overlayVerts, glassX + 1, glassY + 1, glassW - 2, glassH - 2, 1, 0.62, 0.94, 0.98, 0.18)

    // BOTTOM PICKUP TRAY ("PUSH" CHUTE)
    const trayX = leftX
    const trayY = glassY + glassH + trayGap
    const trayW = leftW
    const trayFlash = Math.min(1, Math.max(0, (vm.trayFlashTimer || 0) / 0.70))
    const flapOpen = vendAnim && vendAnim.elapsed >= 0.50
      ? Math.min(1, (vendAnim.elapsed - 0.50) / 0.14)
      : trayFlash

    this.pushRect(verts, trayX, trayY, trayW, trayH, ...CAB_DARK, 0.98)
    this.pushOutline(verts, trayX, trayY, trayW, trayH, 2, ...(trayFlash > 0.05 ? LED_GREEN : CAB_MID), 0.95)
    // Dark recessed interior behind flap
    const chuteX = trayX + 10
    const chuteY = trayY + 9
    const chuteW = trayW - 20
    const chuteH = trayH - 18
    this.pushRect(verts, chuteX, chuteY, chuteW, chuteH, 0.02, 0.03, 0.04, 0.99)
    if (trayFlash > 0.02 || flapOpen > 0.05) {
      const glow = Math.max(trayFlash, flapOpen * 0.5)
      this.pushRect(verts, chuteX + 2, chuteY + 2, chuteW - 4, 4, ...LED_GREEN, 0.55 * glow)
      this.pushRect(verts, chuteX + 2, chuteY + 2, chuteW - 4, chuteH - 4, 0.12, 0.42, 0.32, 0.24 * glow)
    }

    // Show dispensed item resting in chute right after landing
    const showTrayItemId = (vendAnim && vendAnim.elapsed >= 0.58)
      ? vendAnim.itemId
      : ((vm.lastVendedTimer || 0) > 0 ? vm.lastVendedItemId : null)
    if (showTrayItemId && texVerts) {
      const trayItem = Registry.getItem(showTrayItemId)
      if (trayItem) {
        const iconSz = Math.min(38, chuteH - 6)
        this.drawItemIcon(
          texVerts,
          overlayVerts,
          { item: trayItem, count: 1 },
          Math.floor(trayX + trayW * 0.5 - iconSz * 0.5),
          Math.floor(chuteY + (chuteH - iconSz) * 0.5),
          iconSz
        )
      }
    }

    // Hinged PUSH flap drawn in overlayVerts (swings up as item lands!)
    const closedFlapH = chuteH - 4
    const visibleFlapH = Math.max(11, Math.round(closedFlapH * (1.0 - flapOpen * 0.72)))
    const flapX = chuteX + 4
    const flapY = chuteY + 2
    const flapW = chuteW - 8
    this.pushRect(overlayVerts, flapX, flapY, flapW, visibleFlapH, 0.12, 0.17, 0.20, 0.94)
    this.pushRect(overlayVerts, flapX, flapY, flapW, 2, ...SHELF_HI, 0.55)
    this.pushRect(overlayVerts, flapX, flapY + visibleFlapH - 3, flapW, 3, 0.03, 0.05, 0.06, 0.95)
    this.pushOutline(overlayVerts, flapX, flapY, flapW, visibleFlapH, 1, ...CAB_LIGHT, 0.35)
    if (visibleFlapH >= 20) {
      this.pushTextCenteredFit(
        overlayVerts,
        t('form.ui.vending.tray_push'),
        flapX + flapW * 0.5,
        flapY + Math.floor((visibleFlapH - 9) * 0.5),
        flapW - 24,
        1.45,
        ...SILVER_DIM,
        0.92,
        true,
        1.0
      )
    } else if (trayFlash > 0.05) {
      this.pushTextCenteredFit(
        overlayVerts,
        t('form.ui.vending.tray_dispensed'),
        flapX + flapW * 0.5,
        flapY + 2,
        flapW - 24,
        1.0,
        ...LED_GREEN,
        0.95,
        true,
        0.9
      )
    }

    // RIGHT COLUMN: CONSOLE, LED, COIN SLOT, PREVIEW & KEYPAD
    this.pushRect(verts, rightX, contentY, rightW, contentH, ...CONSOLE_BG, 0.98)
    this.pushOutline(verts, rightX, contentY, rightW, contentH, 2, ...CAB_DARK, 0.95)
    this.pushOutline(verts, rightX + 2, contentY + 2, rightW - 4, contentH - 4, 1, ...CAB_LIGHT, 0.22)

    const padIn = 10
    const ctrlX = rightX + padIn
    const ctrlW = rightW - padIn * 2
    const compact = contentH < 395
    let curY = contentY + 9

    // 1. Coin Acceptor & Credits Strip
    const coinH = compact ? 30 : 34
    this.pushRect(verts, ctrlX, curY, ctrlW, coinH, ...CONSOLE_WELL, 0.98)
    this.pushOutline(verts, ctrlX, curY, ctrlW, coinH, 1, ...CAB_MID, 0.85)
    const coinItem = Registry.getItem('coin')
    if (coinItem && texVerts) {
      const cSz = coinH - 6
      this.drawItemIcon(texVerts, overlayVerts, { item: coinItem, count: 1 }, ctrlX + 5, curY + 3, cSz)
    }
    // Vertical coin slot graphic on right side of credit bar
    const slotGraphicX = ctrlX + ctrlW - 18
    this.pushRect(verts, slotGraphicX, curY + 5, 10, coinH - 10, 0.16, 0.20, 0.24, 0.98)
    this.pushRect(verts, slotGraphicX + 4, curY + 8, 2, coinH - 16, 0.01, 0.02, 0.02, 0.98)
    this.pushDisc(verts, slotGraphicX - 7, curY + coinH * 0.5, 3, 8, ...(coins > 0 ? LED_GREEN : LED_AMBER), 0.92)
    this.pushTextFit(verts, t('form.ui.vending.credits', { coins }), ctrlX + coinH + 4, curY + Math.floor((coinH - 10) * 0.5), ctrlW - coinH - 34, 1.4, ...GOLD, 1.0, true, 0.95)
    curY += coinH + (compact ? 6 : 8)

    // 2. Digital LED Readout
    const ledH = compact ? 42 : 48
    this.pushRect(verts, ctrlX, curY, ctrlW, ledH, ...LED_BG, 0.99)
    this.pushOutline(verts, ctrlX, curY, ctrlW, ledH, 2, 0.12, 0.22, 0.20, 0.95)
    this.pushRect(verts, ctrlX + 3, curY + 3, ctrlW - 6, 1, 0.22, 0.68, 0.56, 0.25)

    const matchedEntry = activeCode.length === 2 ? (catalogByCode.get(activeCode) || null) : null
    const matchedAffordable = matchedEntry ? coins >= matchedEntry.price : false
    const cursorBlink = Math.floor(now * 2.5) % 2 === 0 ? '_' : ' '
    const dispCode = activeCode.length === 0
      ? '--'
      : activeCode.length === 1
        ? `${activeCode}${cursorBlink}`
        : activeCode

    let ledStatus = vm.statusText
    let ledCol = vm.statusTone === 'err'
      ? LED_RED
      : vm.statusTone === 'warn'
        ? LED_AMBER
        : vm.statusTone === 'ok'
          ? LED_GREEN
          : LED_GREEN
    if (!ledStatus) {
      if (isAnimating) {
        ledStatus = t('form.ui.vending.status_vending')
        ledCol = LED_GREEN
      } else if (matchedEntry) {
        ledStatus = matchedAffordable
          ? t('form.ui.vending.status_press_vend')
          : t('form.ui.vending.status_need_coins', { price: matchedEntry.price })
        ledCol = matchedAffordable ? LED_GREEN : LED_AMBER
      } else if (activeCode.length === 2) {
        ledStatus = t('form.ui.vending.status_invalid_code')
        ledCol = LED_RED
      } else {
        ledStatus = t('form.ui.vending.status_ready')
        ledCol = [0.46, 0.88, 0.72]
      }
    }

    this.pushTextFit(verts, `${t('form.ui.vending.code_label')} ${dispCode}`, ctrlX + 10, curY + 6, ctrlW - 20, 1.65, ...LED_GREEN, 1.0, true, 1.0)
    this.pushTextFit(verts, ledStatus, ctrlX + 10, curY + ledH - 18, ctrlW - 20, 1.2, ...ledCol, 0.98, true, 0.88)
    curY += ledH + (compact ? 6 : 8)

    // 3. Selected / Hovered Item Info Card
    const cardH = compact ? 54 : 62
    const previewEntry = matchedEntry || hoveredBayEntry
    const previewItem = previewEntry ? Registry.getItem(previewEntry.itemId) : null
    const previewAfford = previewEntry ? coins >= previewEntry.price : false
    this.pushRect(verts, ctrlX, curY, ctrlW, cardH, ...CONSOLE_WELL, 0.96)
    this.pushOutline(verts, ctrlX, curY, ctrlW, cardH, 1, ...(previewEntry ? (previewAfford ? CAB_LIGHT : LED_RED) : [0.16, 0.22, 0.25]), 0.85)

    if (previewEntry && previewItem) {
      const pSz = compact ? 32 : 36
      if (texVerts) {
        this.drawItemIcon(texVerts, overlayVerts, { item: previewItem, count: 1 }, ctrlX + 6, curY + Math.floor((cardH - pSz) * 0.5), pSz)
      }
      const txtX = ctrlX + pSz + 12
      const txtW = ctrlW - pSz - 18
      this.pushTextFit(verts, `${previewEntry.code} • ${previewEntry.name}`, txtX, curY + 7, txtW, 1.35, 0.94, 0.98, 1.0, 1.0, true, 0.95)
      const descLines = this.wrapText(String(previewEntry.desc || ''), txtW, 1.05)
      for (let dl = 0; dl < Math.min(2, descLines.length); dl++) {
        this.pushText(verts, descLines[dl], txtX, curY + 23 + dl * 11, 1.05, ...SILVER_DIM)
      }
      this.pushTextFit(
        verts,
        t('form.ui.vending.price', { price: previewEntry.price }),
        txtX,
        curY + cardH - 15,
        txtW,
        1.15,
        ...(previewAfford ? GOLD : LED_RED),
        1.0,
        true,
        0.9
      )
    } else {
      this.pushTextCenteredFit(
        verts,
        t('form.ui.vending.select_prompt'),
        ctrlX + ctrlW * 0.5,
        curY + Math.floor((cardH - 9) * 0.5),
        ctrlW - 18,
        1.2,
        ...SILVER_DIM,
        0.9,
        true,
        0.9
      )
    }
    curY += cardH + (compact ? 6 : 8)

    // 4. Tactile Alphanumeric Keypad + VEND Trigger
    const vendBtnH = compact ? 32 : 36
    const vendGap = compact ? 6 : 8
    const keypadAvailH = contentY + contentH - 8 - vendBtnH - vendGap - curY
    const kpRows = 5
    const kpCols = 3
    const kpGapX = 6
    const kpGapY = compact ? 4 : 5
    const keyW = Math.floor((ctrlW - kpGapX * (kpCols - 1)) / kpCols)
    const keyH = Math.max(22, Math.min(34, Math.floor((keypadAvailH - kpGapY * (kpRows - 1)) / kpRows)))

    const rowLetters = []
    for (let r = 0; r < Math.max(3, rows); r++) {
      rowLetters.push(String.fromCharCode(65 + r))
    }
    const keypadGrid = [
      [rowLetters[0], rowLetters[1], rowLetters[2]],
      ['1', '2', '3'],
      ['4', '5', '6'],
      ['7', '8', '9'],
      ['CLR', '0', 'DEL'],
    ]

    for (let r = 0; r < keypadGrid.length; r++) {
      for (let c = 0; c < kpCols; c++) {
        const keyVal = keypadGrid[r][c]
        const kx = ctrlX + c * (keyW + kpGapX)
        const ky = curY + r * (keyH + kpGapY)
        const isLetter = r === 0
        const isAction = keyVal === 'CLR' || keyVal === 'DEL'
        const flashed = vm.lastPressedKey === keyVal && (vm.keyFlashTimer || 0) > 0
        const hov = !isAnimating && this.isHovered(kx, ky, keyW, keyH)

        const faceCol = flashed
          ? KEY_PRESS
          : hov
            ? (isAction ? [0.32, 0.16, 0.16] : KEY_HOV)
            : (isLetter ? [0.14, 0.28, 0.32] : isAction ? [0.20, 0.12, 0.13] : KEY_FACE)
        const edgeCol = flashed
          ? [0.70, 0.98, 1.0]
          : hov
            ? (isAction ? LED_RED : CAB_LIGHT)
            : (isLetter ? CAB_MID : isAction ? [0.48, 0.24, 0.24] : [0.26, 0.32, 0.36])
        const lblCol = flashed
          ? [1.0, 1.0, 1.0]
          : isAction
            ? [0.98, 0.72, 0.70]
            : isLetter
              ? [0.74, 0.98, 1.0]
              : SILVER

        this.pushRect(verts, kx, ky, keyW, keyH, ...faceCol, 0.98)
        this.pushRect(verts, kx + 2, ky + 2, keyW - 4, 2, ...edgeCol, 0.4)
        this.pushOutline(verts, kx, ky, keyW, keyH, 1, ...edgeCol, 0.92)
        const kScale = isAction ? 1.25 : 1.5
        this.pushTextCenteredFit(
          verts,
          keyVal,
          kx + keyW * 0.5,
          ky + Math.floor((keyH - 7 * kScale) * 0.5) + (flashed ? 1 : 0),
          keyW - 8,
          kScale,
          ...lblCol,
          1.0,
          true,
          0.95
        )
        if (!isAnimating) {
          this.clickTargets.push({
            x: kx,
            y: ky,
            w: keyW,
            h: keyH,
            onClick: () => {
              state.onPressVendingKey?.(keyVal)
              return 'silent'
            },
          })
        }
      }
    }

    // Illuminated VEND button below keypad
    const vendY = curY + kpRows * (keyH + kpGapY) + (vendGap - kpGapY)
    const vendHov = !isAnimating && this.isHovered(ctrlX, vendY, ctrlW, vendBtnH)
    const vendFlash = vm.lastPressedKey === 'VEND' && (vm.keyFlashTimer || 0) > 0
    const vendReady = Boolean(matchedEntry && matchedAffordable && !isAnimating)
    const vendWarn = Boolean(matchedEntry && !matchedAffordable && !isAnimating)

    const vendBg = isAnimating
      ? [0.12, 0.34, 0.24]
      : vendFlash
        ? [0.24, 0.68, 0.42]
        : vendReady
          ? (vendHov ? [0.18, 0.52, 0.32] : [0.12, 0.38, 0.24])
          : vendWarn
            ? (vendHov ? [0.42, 0.16, 0.16] : [0.28, 0.12, 0.12])
            : (vendHov ? [0.20, 0.38, 0.44] : [0.12, 0.24, 0.28])
    const vendBorder = isAnimating || vendReady
      ? LED_GREEN
      : vendWarn
        ? LED_RED
        : (vendHov ? CAB_LIGHT : CAB_MID)
    const vendLabel = isAnimating
      ? t('form.ui.vending.vend_dispensing')
      : matchedEntry
        ? t('form.ui.vending.vend_price', { price: matchedEntry.price })
        : t('form.ui.vending.vend')

    this.pushRect(verts, ctrlX, vendY, ctrlW, vendBtnH, ...vendBg, 0.99)
    this.pushRect(verts, ctrlX + 2, vendY + 2, ctrlW - 4, 2, ...vendBorder, 0.45)
    this.pushOutline(verts, ctrlX, vendY, ctrlW, vendBtnH, 2, ...vendBorder, 0.96)
    this.pushTextCenteredFit(
      verts,
      vendLabel,
      ctrlX + ctrlW * 0.5,
      vendY + Math.floor((vendBtnH - 10) * 0.5),
      ctrlW - 18,
      1.55,
      ...(vendWarn ? [0.98, 0.72, 0.70] : [0.96, 1.0, 0.98]),
      1.0,
      true,
      1.0
    )
    if (!isAnimating) {
      this.clickTargets.push({
        x: ctrlX,
        y: vendY,
        w: ctrlW,
        h: vendBtnH,
        onClick: () => {
          state.onConfirmVending?.()
          return 'silent'
        },
      })
    }

    // Bottom Exit Switch
    const exitW = 196
    const exitH = 28
    const exitX = cx - Math.floor(exitW * 0.5)
    const exitY = by + boxH - exitH - 11
    const exitHov = this.isHovered(exitX, exitY, exitW, exitH)
    this.pushRect(verts, exitX, exitY, exitW, exitH, ...(exitHov ? [0.36, 0.13, 0.13] : [0.21, 0.09, 0.10]), 0.98)
    this.pushOutline(verts, exitX, exitY, exitW, exitH, 2, ...(exitHov ? [0.96, 0.40, 0.36] : [0.62, 0.24, 0.22]), 0.95)
    this.pushTextCenteredFit(verts, t('form.ui.common.exit_esc'), cx, exitY + 8, exitW - 18, 1.45, 0.98, 0.78, 0.76, 1.0, true, 1.0)
    this.clickTargets.push({
      x: exitX,
      y: exitY,
      w: exitW,
      h: exitH,
      onClick: state.onCloseVending,
    })
  }

  // CONTROL PANEL FLOPPY ARRAY UI
  renderControlPanelScreen(verts, texVerts, overlayVerts, width, height, state) {
    const cp = state.controlPanel
    if (!cp) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.02, 0.01, 0.80)
    this.drawScanlines(verts, width, height)

    const boxW = Math.min(640, width - 24)
    const boxH = Math.min(436, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.control_panel.title'), 0.98)

    const inserted = Math.max(0, Math.min(4, cp.inserted ?? 0))
    const diskMask = typeof cp.diskMask === 'number' ? (cp.diskMask & 0xf) : ((1 << inserted) - 1)
    const completed = inserted >= 4 || diskMask === 0xf
    const disksInPack = state.floppyCount ?? 0
    const decryptedInPack = state.decryptedFloppyCount ?? 0
    const encryptedInPack = Math.max(0, disksInPack - decryptedInPack)

    // Sequence Progress Bar
    const ratio = inserted / 4
    const barCol = completed ? [0.22, 0.96, 0.62] : [0.22, 0.86, 0.96]
    this.drawStatBar(verts, bx + 28, by + 54, boxW - 56, 24, ratio, t('form.ui.control_panel.progress', { inserted }), barCol, barCol)

    // 4 Floppy Drive Bays
    const bayGap = 10
    const bayW = Math.min(138, Math.floor((boxW - 52 - 3 * bayGap) / 4))
    const bayH = 156
    const rowW = 4 * bayW + 3 * bayGap
    const startX = Math.floor(cx - rowW / 2)
    const bayY = by + 94
    const floppyItem = Registry.getItem('floppy_disk')
    const wellSize = Math.min(68, bayW - 24)
    const wellOffX = Math.floor((bayW - wellSize) / 2)

    for (let i = 0; i < 4; i++) {
      const slotX = startX + i * (bayW + bayGap)
      const filled = (diskMask & (1 << i)) !== 0
      const def = getFloppyDiskDef(i)
      const borderCol = filled ? C_GREEN : C_GREEN_DIM
      this.pushRect(verts, slotX, bayY, bayW, bayH, ...(filled ? [0.02, 0.08, 0.04] : C_PANEL_IN), 0.96)
      this.pushOutline(verts, slotX, bayY, bayW, bayH, 2, ...borderCol, 1.0)
      this.pushTextCenteredFit(verts, def.bayLabel, slotX + bayW / 2, bayY + 10, bayW - 10, 1.25, ...borderCol, 1.0, true, 0.95)

      // Inner floppy icon well
      this.pushRect(verts, slotX + wellOffX, bayY + 32, wellSize, wellSize, 0.01, 0.02, 0.02, 0.96)
      this.pushOutline(verts, slotX + wellOffX, bayY + 32, wellSize, wellSize, 1, ...borderCol, 0.85)
      if (filled && floppyItem) {
        const iconSize = Math.max(38, wellSize - 8)
        this.drawItemIcon(texVerts, overlayVerts, { item: floppyItem, count: 1, diskId: i, decrypted: true }, slotX + wellOffX + Math.floor((wellSize - iconSize) / 2), bayY + 32 + Math.floor((wellSize - iconSize) / 2), iconSize)
      }
      this.pushTextCenteredFit(
        verts,
        filled ? t('form.ui.control_panel.verified', null, 'VERIFIED') : t('form.ui.control_panel.empty'),
        slotX + bayW / 2,
        bayY + 116,
        bayW - 10,
        1.4,
        ...(filled ? C_GREEN : C_WARN),
        1.0,
        true,
        1.0
      )
      this.pushTextCenteredFit(
        verts,
        filled ? def.code : t('form.ui.control_panel.need_decrypt_tag', null, 'DECRYPT REQ'),
        slotX + bayW / 2,
        bayY + 136,
        bayW - 10,
        1.05,
        ...(filled ? C_GREEN_DIM : C_PACK_BRASS),
        1.0,
        true,
        0.9
      )
    }

    // Status message & Pack readout
    let statusText
    let statusCol
    if (completed) {
      statusText = t('form.ui.control_panel.status_complete')
      statusCol = C_GREEN
    } else if (decryptedInPack > 0) {
      statusText = t('form.ui.control_panel.status_ready', { ready: decryptedInPack, enc: encryptedInPack, need: 4 - inserted }, `DECRYPTED READY: ${decryptedInPack} (${encryptedInPack} ENCRYPTED) // NEED ${4 - inserted} MORE`)
      statusCol = [0.22, 0.90, 0.96]
    } else if (encryptedInPack > 0) {
      statusText = t('form.ui.control_panel.status_encrypted_only', { enc: encryptedInPack }, `${encryptedInPack} ENCRYPTED DISK(S) IN PACK — USE DECRYPT.EXE ON A COMPUTER FIRST`)
      statusCol = C_PACK_BRASS
    } else {
      statusText = t('form.ui.control_panel.status_pending', { count: disksInPack, need: 4 - inserted })
      statusCol = C_PACK_BRASS
    }
    this.pushTextCenteredFit(verts, statusText, cx, by + 270, boxW - 44, 1.45, ...statusCol, 1.0, true, 1.0)

    const canInsert = !completed && (decryptedInPack > 0 || (state.isCreative && disksInPack > 0))
    const btnY = by + 304
    if (!completed) {
      const btnW = Math.min(256, Math.floor((boxW - 96) / 2))
      this.drawButton(
        verts,
        bx + 36,
        btnY,
        btnW,
        44,
        t('form.ui.control_panel.insert_one'),
        () => state.onInsertFloppy?.(1) || 'silent',
        { disabled: !canInsert, textScale: 2 }
      )
      this.drawButton(
        verts,
        bx + boxW - 36 - btnW,
        btnY,
        btnW,
        44,
        t('form.ui.control_panel.insert_all'),
        () => state.onInsertFloppy?.(4) || 'silent',
        { disabled: !canInsert, textScale: 2 }
      )
    } else {
      const badgeW = Math.min(380, boxW - 72)
      const badgeX = Math.floor(cx - badgeW / 2)
      this.pushRect(verts, badgeX, btnY + 4, badgeW, 38, 0.02, 0.08, 0.04, 0.96)
      this.pushOutline(verts, badgeX, btnY + 4, badgeW, 38, 2, ...C_GREEN, 1.0)
      this.pushTextCenteredFit(verts, t('form.ui.control_panel.badge_unlocked'), cx, btnY + 15, badgeW - 24, 1.6, ...C_GREEN, 1.0, true, 1.0)
    }

    this.drawButton(verts, cx - 95, by + boxH - 52, 190, 36, t('form.ui.common.exit_esc'), state.onCloseControlPanel, { danger: true, textScale: 2 })
  }

  // SECURITY PANEL 8-VHS TAPE ARRAY UI
  renderSecurityPanelScreen(verts, texVerts, overlayVerts, width, height, state) {
    const sp = state.securityPanel
    if (!sp) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.015, 0.02, 0.82)
    this.drawScanlines(verts, width, height)

    const boxW = Math.min(736, width - 24)
    const boxH = Math.min(526, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.security_panel.title'), 0.98)

    const inserted = Math.max(0, Math.min(8, sp.inserted ?? 0))
    const tapeMask = typeof sp.tapeMask === 'number' ? (sp.tapeMask & 0xff) : ((1 << inserted) - 1)
    const watchedMask = typeof sp.watchedMask === 'number' ? (sp.watchedMask & 0xff) : 0
    const packMask = typeof sp.packTapeMask === 'number' ? (sp.packTapeMask & 0xff) : 0
    const packWatchedMask = typeof sp.packWatchedMask === 'number' ? (sp.packWatchedMask & 0xff) : 0
    const completed = inserted >= 8 || tapeMask === 0xff || Boolean(state.securityActivated)
    const tapesInPack = state.vhsCount ?? 0
    const watchedInPack = state.watchedVhsCount ?? 0

    // Progress Bar
    const ratio = inserted / 8
    const barCol = completed ? [0.98, 0.28, 0.24] : [0.95, 0.72, 0.22]
    this.drawStatBar(verts, bx + 28, by + 52, boxW - 56, 24, ratio, t('form.ui.security_panel.progress', { inserted }), barCol, barCol)

    // 8 VHS Tape Decks (2 rows x 4 cols)
    const cols = 4
    const bayGapX = 10
    const bayGapY = 10
    const bayW = Math.min(162, Math.floor((boxW - 48 - (cols - 1) * bayGapX) / cols))
    const bayH = 128
    const rowW = cols * bayW + (cols - 1) * bayGapX
    const startX = Math.floor(cx - rowW / 2)
    const startY = by + 88
    const vhsItem = Registry.getItem('vhs_tape')
    const wellSize = Math.min(46, bayW - 36)
    const wellOffX = Math.floor((bayW - wellSize) / 2)

    for (let i = 0; i < 8; i++) {
      const col = i % cols
      const row = Math.floor(i / cols)
      const slotX = startX + col * (bayW + bayGapX)
      const slotY = startY + row * (bayH + bayGapY)
      const def = getVhsTapeDef(i)
      const filled = (tapeMask & (1 << i)) !== 0
      const inPack = (packMask & (1 << i)) !== 0
      const packReady = (packWatchedMask & (1 << i)) !== 0
      const deckWatched = (watchedMask & (1 << i)) !== 0
      const isWatched = filled ? deckWatched : packReady
      const borderCol = filled ? (completed ? C_WARN : (deckWatched ? C_GREEN : C_PACK_BRASS)) : (inPack && packReady ? C_GREEN : C_GREEN_DIM)
      this.pushRect(verts, slotX, slotY, bayW, bayH, ...(filled ? [0.02, 0.08, 0.04] : C_PANEL_IN), 0.96)
      this.pushOutline(verts, slotX, slotY, bayW, bayH, 2, ...borderCol, 1.0)
      this.pushTextCenteredFit(verts, `#0${i + 1} ${t(def.shortKey, null, def.shortFallback)}`, slotX + bayW / 2, slotY + 7, bayW - 10, 1.15, ...borderCol, 1.0, true, 0.9)

      this.pushRect(verts, slotX + wellOffX, slotY + 23, wellSize, wellSize, 0.01, 0.02, 0.02, 0.96)
      this.pushOutline(verts, slotX + wellOffX, slotY + 23, wellSize, wellSize, 1, ...borderCol, 0.85)
      if ((filled || inPack) && vhsItem) {
        const iconSize = Math.max(28, wellSize - 8)
        this.drawItemIcon(texVerts, overlayVerts, { item: vhsItem, count: 1, tapeId: i, watched: isWatched }, slotX + wellOffX + Math.floor((wellSize - iconSize) / 2), slotY + 23 + Math.floor((wellSize - iconSize) / 2), iconSize)
      }

      const bayStateText = filled
        ? (deckWatched ? t('form.ui.security_panel.loaded') : t('form.ui.security_panel.bay_raw', null, 'UNWATCHED'))
        : inPack
          ? (packReady ? t('form.ui.security_panel.bay_ready', null, 'LOCKED') : t('form.ui.security_panel.bay_raw', null, 'UNWATCHED'))
          : t('form.ui.security_panel.empty')
      const bayStateCol = (filled && deckWatched) || (inPack && packReady) ? C_GREEN : (filled || inPack) ? C_PACK_BRASS : C_WARN
      this.pushTextCenteredFit(verts, bayStateText, slotX + bayW / 2, slotY + 73, bayW - 10, 1.15, ...bayStateCol, 1.0, true, 0.95)

      // Only allow watching/rewatching tapes that are physically installed in this security deck (no Creative bypass)
      const canPlayTape = filled
      const playLabel = filled && deckWatched
        ? t('form.ui.security_panel.rewatch_btn', null, 'REWATCH')
        : t('form.ui.security_panel.watch_btn', null, 'WATCH')
      this.drawButton(
        verts,
        slotX + 8,
        slotY + bayH - 30,
        bayW - 16,
        24,
        playLabel,
        () => state.onWatchVhsFromPanel?.(i) || 'silent',
        { disabled: !canPlayTape, active: filled && !deckWatched, textScale: 1.25 }
      )
    }

    const statusY = startY + 2 * bayH + bayGapY + 10
    const rawInPack = Math.max(0, tapesInPack - watchedInPack)
    const statusText = completed
      ? t('form.ui.security_panel.status_complete')
      : watchedInPack > 0
        ? t('form.ui.security_panel.status_ready', { ready: watchedInPack, raw: rawInPack, need: 8 - inserted }, `LOCKED TAPES: ${watchedInPack} (${rawInPack} UNWATCHED) // NEED ${8 - inserted} MORE`)
        : rawInPack > 0
          ? t('form.ui.security_panel.status_raw_only', { raw: rawInPack }, `${rawInPack} UNWATCHED TAPE(S) — WATCH ON A TELEVISION TO LOCK SIGNAL`)
          : t('form.ui.security_panel.status_pending', { count: tapesInPack, need: 8 - inserted })
    this.pushTextCenteredFit(
      verts,
      statusText,
      cx,
      statusY,
      boxW - 44,
      1.4,
      ...(completed ? [0.98, 0.42, 0.32] : watchedInPack > 0 ? C_GREEN : C_PACK_BRASS),
      1.0,
      true,
      1.0
    )

    const canInsert = !completed && watchedInPack > 0
    const btnY = statusY + 24
    if (!completed) {
      const btnW = Math.min(260, Math.floor((boxW - 96) / 2))
      this.drawButton(
        verts,
        bx + 36,
        btnY,
        btnW,
        40,
        t('form.ui.security_panel.insert_one'),
        () => state.onInsertVhs?.(1) || 'silent',
        { disabled: !canInsert, textScale: 1.85 }
      )
      this.drawButton(
        verts,
        bx + boxW - 36 - btnW,
        btnY,
        btnW,
        40,
        t('form.ui.security_panel.insert_all'),
        () => state.onInsertVhs?.(8) || 'silent',
        { disabled: !canInsert, textScale: 1.85 }
      )
    } else {
      const hasDrive = (state.hardDriveCount ?? 0) > 0
      const canClaim = !state.hardDriveInserted && !state.runCompleted && !hasDrive
      this.drawButton(
        verts,
        cx - 160,
        btnY,
        320,
        40,
        canClaim
          ? t('form.ui.security_panel.claim_hard_drive')
          : (state.runCompleted ? t('form.ui.security_panel.override_complete') : t('form.ui.security_panel.hard_drive_issued')),
        () => state.onClaimHardDrive?.() || 'silent',
        { disabled: !canClaim, danger: false, textScale: 1.8 }
      )
    }

    this.drawButton(verts, cx - 95, by + boxH - 48, 190, 34, t('form.ui.common.exit_esc'), state.onCloseSecurityPanel, { danger: true, textScale: 2 })
  }

  // LOCKDOWN OVERRIDE CONSOLE (HARD DRIVE)
  renderOverrideConsoleScreen(verts, texVerts, overlayVerts, width, height, state) {
    const oc = state?.overrideConsole
    if (!oc) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(580, width - 24)
    const boxH = Math.min(390, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.override_console.title'), 0.98)

    const inserted = Boolean(state.hardDriveInserted || oc.inserted)
    const hasDrive = (state.hardDriveCount ?? 0) > 0
    const completed = Boolean(state.runCompleted)
    const hddItem = Registry.getItem('hard_drive')

    const bayW = 148
    const bayH = 128
    const bayX = Math.floor(cx - bayW / 2)
    const bayY = by + 66
    const borderCol = inserted ? [0.98, 0.30, 0.24] : (hasDrive ? [0.95, 0.72, 0.22] : C_GREEN_DIM)
    this.pushRect(verts, bayX, bayY, bayW, bayH, ...(inserted ? [0.10, 0.02, 0.02] : C_PANEL_IN), 0.96)
    this.pushOutline(verts, bayX, bayY, bayW, bayH, 2, ...borderCol, 1.0)
    this.pushTextCenteredFit(verts, t('form.ui.override_console.bay_label'), bayX + bayW / 2, bayY + 10, bayW - 16, 1.45, ...borderCol, 1.0, true, 1.0)

    const wellSize = 62
    const wellX = Math.floor(bayX + (bayW - wellSize) / 2)
    const wellY = bayY + 34
    this.pushRect(verts, wellX, wellY, wellSize, wellSize, 0.015, 0.015, 0.02, 0.96)
    this.pushOutline(verts, wellX, wellY, wellSize, wellSize, 1, ...borderCol, 0.9)
    if (inserted && hddItem) {
      this.drawItemIcon(texVerts, overlayVerts, { item: hddItem, count: 1 }, wellX + 5, wellY + 5, wellSize - 10)
    }
    this.pushTextCenteredFit(
      verts,
      inserted ? t('form.ui.override_console.loaded') : t('form.ui.override_console.empty'),
      bayX + bayW / 2,
      bayY + bayH - 22,
      bayW - 16,
      1.35,
      ...(inserted ? [0.98, 0.34, 0.28] : C_WARN),
      1.0,
      true,
      1.0
    )

    const statusY = bayY + bayH + 22
    const statusText = completed
      ? t('form.ui.override_console.status_complete')
      : inserted
        ? t('form.ui.override_console.status_ready')
        : hasDrive
          ? t('form.ui.override_console.status_has_drive')
          : t('form.ui.override_console.status_missing')
    this.pushTextCenteredFit(
      verts,
      statusText,
      cx,
      statusY,
      boxW - 44,
      1.5,
      ...(inserted ? [0.98, 0.36, 0.28] : hasDrive ? [0.95, 0.72, 0.22] : C_PACK_BRASS),
      1.0,
      true,
      1.0
    )

    const btnY = statusY + 30
    if (!inserted && !completed) {
      this.drawButton(
        verts,
        cx - 160,
        btnY,
        320,
        44,
        t('form.ui.override_console.insert_drive'),
        () => state.onInsertHardDrive?.() || 'silent',
        { disabled: !hasDrive, danger: hasDrive, textScale: 1.95 }
      )
    } else if (!completed) {
      this.drawButton(
        verts,
        cx - 160,
        btnY,
        320,
        44,
        t('form.ui.override_console.enter_run'),
        () => state.onEnterRunFromOverride?.() || 'silent',
        { danger: true, textScale: 1.95 }
      )
    }

    this.drawButton(verts, cx - 95, by + boxH - 50, 190, 36, t('form.ui.common.exit_esc'), state.onCloseOverrideConsole, { danger: true, textScale: 2 })
  }

  // ELEVATOR DESTINATION SELECTOR
  renderElevatorSelectScreen(verts, overlayVerts, width, height, state) {
    const sel = state?.elevatorSelect
    if (!sel) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const options = Array.isArray(sel.options) ? sel.options : []
    const btnH = 54
    const btnGap = 14
    const boxW = Math.min(480, width - 24)
    const boxH = Math.min(180 + options.length * (btnH + btnGap), height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.elevator_select.title'), 0.98)
    this.pushTextCenteredFit(
      verts,
      t('form.ui.elevator_select.subtitle'),
      cx,
      by + 54,
      boxW - 44,
      1.45,
      ...C_PACK_BRASS,
      1.0,
      true,
      1.0
    )

    let rowY = by + 88
    for (let i = 0; i < options.length; i++) {
      const opt = options[i]
      const isDanger = Boolean(opt.danger)
      this.drawButton(
        verts,
        bx + 36,
        rowY,
        boxW - 72,
        btnH,
        opt.label,
        () => state.onChooseElevatorDestination?.(opt.dimension) || 'silent',
        { danger: isDanger, textScale: 2.0 }
      )
      rowY += btnH + btnGap
    }

    this.drawButton(verts, cx - 95, by + boxH - 50, 190, 36, t('form.ui.common.cancel_esc'), state.onCloseElevatorSelect, { textScale: 1.9 })
  }

  // ENDGAME CREDITS SCREEN
  renderCreditsScreen(verts, texVerts, overlayVerts, width, height, state) {
    const cx = Math.floor(width / 2)

    // Floating placeholder game logo centered at the top (no upper/lower black bars)
    const maxLogoW = Math.min(480, Math.max(240, width - 80))
    const logoW = Math.floor(maxLogoW)
    const logoH = Math.floor(logoW * 0.25)
    const logoX = Math.floor(cx - logoW / 2)
    const logoY = Math.max(18, Math.floor(height * 0.032))
    this.drawUITextureRect(texVerts, 'game_logo.png', logoX, logoY, logoW, logoH, 0, 0, null, null, 1.0, 'fg')

    const btnY = height - 58
    const viewY = logoY + logoH + 14
    const viewW = Math.min(1020, Math.max(300, width - 48))
    const viewH = Math.max(120, btnY - 22 - viewY)

    const worldName = String(state.worldName || 'SECTOR_01').toUpperCase()
    const totalSecs = Math.max(0, Math.floor(state.sessionPlayTime ?? 0))
    const mm = String(Math.floor(totalSecs / 60)).padStart(2, '0')
    const ss = String(totalSecs % 60).padStart(2, '0')
    const achUnlocked = state.achievementSummary?.unlockedCount ?? state.achievementSummary?.unlocked ?? 0
    const achTotal = state.achievementSummary?.totalCount ?? state.achievementSummary?.total ?? 0

    // Crisp integer font scales (2.0 / 3.0) with drop shadows for sharp readability over the live vista
    const lines = [
      { text: '===[ SIGNAL TRANSMISSION RECOVERED ]===', col: [0.98, 1.0, 0.96], scale: 2.0 },
      { text: '', col: C_GREEN, scale: 2.0 },
      { text: `OPERATOR: ${String(state.settings?.playerName || 'EXPLORER').toUpperCase()}`, col: [0.98, 0.99, 0.98], scale: 2.0 },
      { text: `SECTOR ARCHIVE: ${worldName}`, col: [0.98, 0.99, 0.98], scale: 2.0 },
      { text: `SURVIVAL TIME: ${mm}:${ss}`, col: [1.0, 0.86, 0.40], scale: 2.0 },
      { text: `ACHIEVEMENTS UNLOCKED: ${achUnlocked} / ${achTotal}`, col: [0.58, 0.98, 0.94], scale: 2.0 },
      { text: '', col: C_GREEN, scale: 2.0 },
    ]

    const extCredits = loadCreditsLines()
    if (extCredits.length > 0) {
      for (let i = 0; i < extCredits.length; i++) {
        const line = extCredits[i]
        if (!line) {
          lines.push({ text: '', col: C_GREEN, scale: 2.0 })
          continue
        }
        const isMajorRule = /^={4,}$/.test(line)
        const isMinorRule = /^-{4,}$/.test(line)
        if (isMajorRule) {
          lines.push({ text: line, col: [0.88, 0.96, 0.90], scale: 2.0 })
        } else if (isMinorRule) {
          lines.push({ text: line, col: [0.76, 0.86, 0.82], scale: 2.0 })
        } else if (i > 0 && /^={4,}$/.test(extCredits[i - 1] || '') && i + 1 < extCredits.length && /^={4,}$/.test(extCredits[i + 1] || '')) {
          lines.push({ text: line, col: [1.0, 1.0, 0.98], scale: 3.0 })
        } else if (line.startsWith('©') || (line.startsWith('"') && line.endsWith('"'))) {
          lines.push({ text: line, col: [0.68, 0.98, 0.94], scale: 2.0 })
        } else if (/[A-Z]/.test(line) && !/[a-z]/.test(line)) {
          const isProdLine = line.includes('PRODUCTION')
          lines.push({
            text: line,
            col: isProdLine ? [0.84, 0.98, 0.88] : [1.0, 0.84, 0.36],
            scale: 2.0,
          })
        } else {
          lines.push({ text: line, col: [0.98, 0.99, 0.98], scale: 2.0 })
        }
      }
    } else {
      lines.push(
        { text: 'THANK YOU FOR PLAYING!', col: [1.0, 0.98, 0.92], scale: 3.0 },
        { text: 'RETURN TO OAKRIDGE TO EXPLORE PROTOCOL BLACKOUT', col: [0.90, 0.95, 0.92], scale: 2.0 }
      )
    }

    const lineStep = 34
    const totalContentH = lines.length * lineStep
    const scrollPx = ((state.creditsScrollY || 0) % (totalContentH + viewH))
    const baseY = viewY + viewH - scrollPx

    for (let i = 0; i < lines.length; i++) {
      const ly = Math.round(baseY + i * lineStep)
      if (ly < viewY + 2 || ly + Math.ceil(lines[i].scale * 7) > viewY + viewH - 2) continue
      const row = lines[i]
      if (!row.text) continue
      // Soft edge fade near logo & bottom buttons
      const topFade = Math.min(1, (ly - viewY) / 42)
      const botFade = Math.min(1, (viewY + viewH - ly) / 42)
      const alpha = Math.max(0.05, Math.min(1, topFade, botFade))
      this.pushTextCenteredFit(overlayVerts, row.text, cx, ly, viewW, row.scale, row.col[0], row.col[1], row.col[2], alpha, true, 1.5)
    }

    const btnW = Math.min(250, Math.floor((Math.min(700, width - 64) - 28) / 2))
    this.drawButton(verts, cx - btnW - 14, btnY, btnW, 40, t('form.ui.credits.return_sector'), () => {
      state.onCloseCredits?.()
      return 'click'
    }, { textScale: 2.0 })
    this.drawButton(verts, cx + 14, btnY, btnW, 40, t('form.ui.credits.main_menu'), () => {
      state.onCreditsMainMenu?.()
      return 'click'
    }, { danger: true, textScale: 2.0 })
  }

  // BINARY SUBSTRATE KERNEL CLI TERMINAL
  renderBinaryTerminalScreen(verts, overlayVerts, width, height, state) {
    const term = state.binaryTerminal
    if (!term) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const isRoot = term.role === 'root'

    // Deep pitch-black backdrop + retro CRT scanlines
    this.pushRect(verts, 0, 0, width, height, 0.005, isRoot ? 0.006 : 0.012, 0.006, 0.86)
    this.drawScanlines(verts, width, height)

    const boxW = Math.min(720, width - 24)
    const boxH = Math.min(468, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    const accent = isRoot ? [0.96, 0.22, 0.26] : [0.16, 0.96, 0.44]
    const accentDim = isRoot ? [0.68, 0.16, 0.20] : [0.10, 0.62, 0.30]
    const borderCol = isRoot ? [0.85, 0.18, 0.22] : [0.14, 0.82, 0.38]

    // Outer matte obsidian terminal frame
    this.pushRect(verts, bx, by, boxW, boxH, 0.012, isRoot ? 0.014 : 0.020, 0.014, 0.98)
    this.pushOutline(verts, bx, by, boxW, boxH, 2, ...borderCol, 0.95)
    this.pushRect(verts, bx + 2, by + 2, boxW - 4, 34, isRoot ? 0.14 : 0.03, isRoot ? 0.025 : 0.12, 0.035, 0.95)
    this.pushRect(verts, bx + 2, by + 35, boxW - 4, 1, ...borderCol, 0.7)

    const title = term.title || 'SYS // KERNEL TERMINAL'
    this.pushTextFit(verts, title, bx + 16, by + 11, boxW - 180, 1.75, ...accent, 1.0, true, 1.1)
    const badge = term.roleLabel || 'KERNEL'
    this.pushTextFit(verts, badge, bx + boxW - 156, by + 13, 142, 1.35, ...accentDim, 1.0, true, 1.0)

    // Scrollback CLI log viewport
    const logX = bx + 16
    const logY = by + 48
    const logW = boxW - 32
    const logH = boxH - 154
    this.pushRect(verts, logX, logY, logW, logH, 0.006, isRoot ? 0.008 : 0.012, 0.008, 0.96)
    this.pushOutline(verts, logX, logY, logW, logH, 1, ...borderCol, 0.45)

    const lines = Array.isArray(term.lines) ? term.lines : []
    const lineStep = 20
    const maxVisible = Math.max(4, Math.floor((logH - 16) / lineStep))
    const startIdx = Math.max(0, lines.length - maxVisible)
    for (let i = startIdx; i < lines.length; i++) {
      const entry = lines[i]
      const text = typeof entry === 'string' ? entry : String(entry?.text || '')
      const kind = typeof entry === 'object' && entry ? entry.kind : 'info'
      let col = accent
      if (kind === 'dim') col = accentDim
      else if (kind === 'err') col = [1.0, 0.30, 0.32]
      else if (kind === 'ok') col = [0.46, 1.0, 0.62]
      else if (kind === 'ping') col = [0.42, 0.95, 1.0]
      else if (kind === 'cmd') col = [0.88, 1.0, 0.90]
      const ly = logY + 10 + (i - startIdx) * lineStep
      this.pushTextFit(verts, text, logX + 12, ly, logW - 24, 1.45, ...col, 1.0, true, 1.0)
    }

    // Command input bar
    const inputY = logY + logH + 12
    const inputH = 36
    this.pushRect(verts, logX, inputY, logW, inputH, 0.01, isRoot ? 0.016 : 0.024, 0.014, 0.98)
    this.pushOutline(verts, logX, inputY, logW, inputH, 2, ...accent, 0.9)
    const blink = Math.floor((state.time || 0) * 2.2) % 2 === 0 ? '_' : ''
    const promptLine = `> ${(term.input || '')}${blink}`
    this.pushTextFit(verts, promptLine, logX + 12, inputY + 11, logW - 24, 1.7, 0.92, 1.0, 0.94, 1.0, true, 1.05)

    // Bottom action buttons row
    const btnY = inputY + inputH + 12
    const btnH = 34
    const btnGap = 8
    const quickBtns = [
      { label: 'EXECUTE', cb: () => state.onSubmitBinaryTerminal?.(), active: true },
      { label: 'HELP', cb: () => state.onQuickBinaryCommand?.('HELP') },
      { label: 'STATUS', cb: () => state.onQuickBinaryCommand?.('STATUS') },
      { label: 'CLEAR', cb: () => state.onQuickBinaryCommand?.('CLEAR') },
    ]
    if (isRoot) {
      quickBtns.push({ label: 'WAKE', cb: () => state.onQuickBinaryCommand?.('WAKE') })
    }
    quickBtns.push({ label: 'CLOSE [ESC]', cb: () => state.onCloseBinaryTerminal?.() })

    const totalGap = (quickBtns.length - 1) * btnGap
    const btnW = Math.floor((logW - totalGap) / quickBtns.length)
    for (let i = 0; i < quickBtns.length; i++) {
      const b = quickBtns[i]
      const x = logX + i * (btnW + btnGap)
      this.drawButton(verts, x, btnY, btnW, btnH, b.label, b.cb, {
        active: Boolean(b.active),
        textScale: 1.35,
      })
    }
  }

  // MARKER WALL INSCRIPTION MODAL

  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(UIRendererClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
