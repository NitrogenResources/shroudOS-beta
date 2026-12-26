let _cachedLayout = null
let _cachedW = -1
let _cachedH = -1
let _cachedUserScale = -1
let _cachedMoveStyle = ''
let _cachedHotbarCount = -1
let _cachedCanFly = false
let _cachedFlyMode = false
let _cachedAttackAction = undefined
let _cachedUseAction = undefined
let _cachedCanReload = false
let _cachedIsReloading = false
let _cachedHasHeldItem = false
let _cachedUiScalePref = -1

export const UI_SCALE_STEPS = [0, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5]

export function computeUiScale(width, height, uiScaleSetting = 0) {
  const w = Math.max(1, Number(width) || 1280)
  const h = Math.max(1, Number(height) || 720)
  // Keep at least ~800x600 virtual space so modals/settings never clip off-screen
  const maxSafe = Math.max(0.25, Math.min(3.0, Math.min(w / 800, h / 600)))
  const pref = Number(uiScaleSetting) || 0
  if (pref > 0) {
    return Math.max(0.5, Math.min(maxSafe, pref))
  }
  // Auto scale: responsive 1080x700 baseline (uncapped above 720p so 1080p/1440p/4K look crisp & large)
  const autoScale = Math.min(w / 1080, h / 700)
  return Math.max(0.25, Math.min(maxSafe, autoScale))
}

export function computeVanillaHotbarMetrics(uiW, uiH, hotbarCount = 9, isTouchHud = false, pocketLeftUi = null, pocketRightUi = null) {
  const count = Math.max(1, Number(hotbarCount) || 9)
  const railCount = Math.max(0, count - 1)
  if (isTouchHud) {
    const pLeft = Number.isFinite(pocketLeftUi) ? pocketLeftUi : Math.max(190, Math.round(uiW * 0.175))
    const pRight = Number.isFinite(pocketRightUi) ? pocketRightUi : Math.min(uiW - 150, Math.round(uiW * 0.85))
    const availW = Math.max(280, pRight - pLeft)
    let medR = Math.max(22, Math.min(34, Math.floor(availW * 0.062)))
    let invBtnSize = availW < 360 ? 36 : 42
    const invGap = 8
    const fixedW = (medR + 4) + medR + 8 + 8 + invGap + invBtnSize
    let cellW = railCount > 0 ? Math.max(20, Math.min(38, Math.floor((availW - fixedW) / railCount))) : 0
    const maxTotalW = availW
    const curTotalW = (medR + 4) + (medR + 8 + railCount * cellW + 8) + invGap + invBtnSize
    if (curTotalW > maxTotalW) {
      const trim = Math.ceil((curTotalW - maxTotalW) / 2)
      medR = Math.max(20, medR - trim)
      cellW = railCount > 0
        ? Math.max(19, Math.floor((maxTotalW - ((medR + 4) + medR + 16 + invGap + invBtnSize)) / railCount))
        : 0
    }
    const cellH = Math.max(30, Math.min(42, Math.round((cellW || 32) * 1.08)))
    const headerH = 20
    const dockH = headerH + cellH + 6
    const cellsEndOff = medR + 8 + railCount * cellW + 8
    const totalW = (medR + 4) + cellsEndOff + invGap + invBtnSize
    const pocketCenter = Math.round((pLeft + pRight) * 0.5)
    const minLeft = Math.max(8, pLeft)
    const maxLeft = Math.max(minLeft, pRight - totalW)
    const leftX = Math.max(minLeft, Math.min(maxLeft, Math.round(pocketCenter - totalW * 0.5)))
    const medCx = leftX + medR + 4
    const medCy = uiH - 16 - medR - 3
    const railX = medCx + medR - 8
    const dockY = medCy + medR - dockH - 2
    const cellsX = medCx + medR + 8
    const cellsY = dockY + headerH + 2
    const railW = (cellsX + railCount * cellW + 8) - railX
    const invX = railX + railW + invGap
    const invY = dockY + Math.floor((dockH - invBtnSize) * 0.5)
    const slots = []
    for (let i = 0; i < railCount; i++) {
      slots.push({ index: i, x: cellsX + i * cellW, y: cellsY, w: cellW, h: cellH })
    }
    const topY = Math.min(dockY, medCy - medR - 4)
    const botY = Math.max(dockY + dockH, medCy + medR + 4)
    return {
      isTouchHud: true,
      count,
      railCount,
      medCx,
      medCy,
      medR,
      railX,
      dockY,
      railW,
      dockH,
      headerH,
      cellsX,
      cellsY,
      cellW,
      cellH,
      invX,
      invY,
      invBtnSize,
      slots,
      bounds: { x: medCx - medR - 4, y: topY, w: (railX + railW) - (medCx - medR - 4), h: botY - topY },
    }
  }

  const medR = Math.max(32, Math.min(40, Math.floor(uiW * 0.032)))
  const medCx = 20 + medR + 4
  const medCy = uiH - 18 - medR - 4
  const railX = medCx + medR - 8
  const maxRightX = Math.max(railX + 260, uiW - 220)
  const cellsX = medCx + medR + 10
  const cellW = railCount > 0 ? Math.max(28, Math.min(42, Math.floor((maxRightX - cellsX - 10) / railCount))) : 0
  const cellH = Math.max(36, Math.min(44, Math.round((cellW || 36) * 1.05)))
  const headerH = 22
  const dockH = headerH + cellH + 6
  const dockY = medCy + medR - dockH - 2
  const cellsY = dockY + headerH + 2
  const railW = (cellsX + railCount * cellW + 10) - railX
  const slots = []
  for (let i = 0; i < railCount; i++) {
    slots.push({ index: i, x: cellsX + i * cellW, y: cellsY, w: cellW, h: cellH })
  }
  const topY = Math.min(dockY, medCy - medR - 4)
  const botY = Math.max(dockY + dockH, medCy + medR + 4)
  return {
    isTouchHud: false,
    count,
    railCount,
    medCx,
    medCy,
    medR,
    railX,
    dockY,
    railW,
    dockH,
    headerH,
    cellsX,
    cellsY,
    cellW,
    cellH,
    invX: railX + railW + 8,
    invY: dockY,
    invBtnSize: 44,
    slots,
    bounds: { x: medCx - medR - 4, y: topY, w: (railX + railW) - (medCx - medR - 4), h: botY - topY },
  }
}

export function computeTouchLayout(width, height, settings = null, context = {}) {
  const w = Math.max(320, Number(width) || 1280)
  const h = Math.max(240, Number(height) || 720)
  const userScale = Math.max(0.7, Math.min(1.5, Number(settings?.touchButtonScale) || 1.0))
  const moveStyle = settings?.touchMoveStyle === 'stick' ? 'stick' : 'dpad'
  const hotbarCount = Math.max(1, Number(context.hotbarCount) || 9)
  const canFly = Boolean(context.canFly)
  const flyMode = Boolean(context.flyMode)
  const attackAction = context.attackAction
  const useAction = context.useAction
  const canReload = Boolean(context.canReload)
  const isReloading = Boolean(context.isReloading)
  const hasHeldItem = Boolean(context.hasHeldItem)
  const uiScalePref = Number(settings?.uiScale) || 0

  if (
    _cachedLayout &&
    w === _cachedW &&
    h === _cachedH &&
    userScale === _cachedUserScale &&
    moveStyle === _cachedMoveStyle &&
    hotbarCount === _cachedHotbarCount &&
    canFly === _cachedCanFly &&
    flyMode === _cachedFlyMode &&
    attackAction === _cachedAttackAction &&
    useAction === _cachedUseAction &&
    canReload === _cachedCanReload &&
    isReloading === _cachedIsReloading &&
    hasHeldItem === _cachedHasHeldItem &&
    uiScalePref === _cachedUiScalePref
  ) {
    return _cachedLayout
  }

  const autoScale = Math.max(0.76, Math.min(1.18, Math.min(w / 960, h / 540)))
  const scale = userScale * autoScale

  const btn = Math.round(48 * scale)
  const gap = Math.max(4, Math.round(5 * scale))
  const dpadTotal = btn * 3 + gap * 2

  // Compute Option C Split Loadout Medallion pocket in virtual UI space (uiW x uiH)
  const uiScale = computeUiScale(w, h, uiScalePref)
  const uiW = w / uiScale
  const uiH = h / uiScale

  const marginX = Math.max(14, Math.round(18 * scale))
  const marginY = Math.max(14, Math.round(18 * scale))

  const dpadOriginX = marginX
  const dpadOriginY = h - marginY - dpadTotal

  const controls = []

  if (moveStyle === 'stick') {
    const stickR = Math.round(64 * scale)
    const stickCx = marginX + stickR + Math.round(6 * scale)
    const stickCy = h - marginY - stickR - Math.round(6 * scale)
    controls.push({
      id: 'stick',
      kind: 'stick',
      x: stickCx - stickR,
      y: stickCy - stickR,
      w: stickR * 2,
      h: stickR * 2,
      cx: stickCx,
      cy: stickCy,
      radius: stickR,
    })
    controls.push({
      id: 'sneak',
      kind: 'button',
      toggle: true,
      x: stickCx + stickR + Math.round(10 * scale),
      y: stickCy - Math.round(btn * 0.45),
      w: Math.round(btn * 0.9),
      h: Math.round(btn * 0.9),
      label: 'SNK',
    })
    if (context.canFly) {
      controls.push({
        id: 'fly',
        kind: 'button',
        x: marginX,
        y: stickCy - stickR - Math.round(34 * scale),
        w: Math.round(54 * scale),
        h: Math.round(28 * scale),
        label: context.flyMode ? 'FLY ON' : 'FLY',
        active: Boolean(context.flyMode),
      })
    }
    controls.push({
      id: 'sprint',
      kind: 'button',
      toggle: true,
      x: marginX + (context.canFly ? Math.round(60 * scale) : 0),
      y: stickCy - stickR - Math.round(34 * scale),
      w: Math.round(58 * scale),
      h: Math.round(28 * scale),
      label: 'RUN',
    })
  } else {
    const cx = dpadOriginX + btn + gap
    const cy = dpadOriginY + btn + gap
    controls.push({
      id: 'dpadZone',
      kind: 'dpadZone',
      x: dpadOriginX - Math.round(6 * scale),
      y: dpadOriginY - Math.round(6 * scale),
      w: dpadTotal + Math.round(12 * scale),
      h: dpadTotal + Math.round(12 * scale),
      cx: dpadOriginX + dpadTotal * 0.5,
      cy: dpadOriginY + dpadTotal * 0.5,
      btn,
      gap,
    })
    controls.push({ id: 'dpadUp', kind: 'dpad', x: cx, y: dpadOriginY, w: btn, h: btn, label: '^' })
    controls.push({ id: 'dpadDown', kind: 'dpad', x: cx, y: dpadOriginY + (btn + gap) * 2, w: btn, h: btn, label: 'v' })
    controls.push({ id: 'dpadLeft', kind: 'dpad', x: dpadOriginX, y: cy, w: btn, h: btn, label: '<' })
    controls.push({ id: 'dpadRight', kind: 'dpad', x: dpadOriginX + (btn + gap) * 2, y: cy, w: btn, h: btn, label: '>' })
    controls.push({ id: 'sneak', kind: 'button', toggle: true, x: cx, y: cy, w: btn, h: btn, label: 'SNK' })

    const pillH = Math.round(28 * scale)
    const pillY = dpadOriginY - pillH - Math.round(8 * scale)
    controls.push({
      id: 'sprint',
      kind: 'button',
      toggle: true,
      x: dpadOriginX,
      y: pillY,
      w: Math.round(58 * scale),
      h: pillH,
      label: 'RUN',
    })
    if (context.canFly) {
      controls.push({
        id: 'fly',
        kind: 'button',
        x: dpadOriginX + Math.round(64 * scale),
        y: pillY,
        w: Math.round(56 * scale),
        h: pillH,
        label: context.flyMode ? 'FLY*' : 'FLY',
        active: Boolean(context.flyMode),
      })
    }
  }

  // Right-side Pocket Edition action cluster
  const actBtn = Math.round(54 * scale)
  const smallBtn = Math.round(44 * scale)
  const rightEdge = w - marginX
  const bottomEdge = h - marginY

  if (context.flyMode) {
    controls.push({
      id: 'jump',
      kind: 'button',
      x: rightEdge - actBtn,
      y: bottomEdge - actBtn * 2 - gap - Math.round(6 * scale),
      w: actBtn,
      h: actBtn,
      label: 'UP',
    })
    controls.push({
      id: 'flyDown',
      kind: 'button',
      x: rightEdge - actBtn,
      y: bottomEdge - actBtn,
      w: actBtn,
      h: actBtn,
      label: 'DN',
    })
  } else {
    controls.push({
      id: 'jump',
      kind: 'button',
      x: rightEdge - actBtn,
      y: bottomEdge - actBtn - Math.round(8 * scale),
      w: actBtn,
      h: actBtn,
      label: 'JMP',
    })
  }

  const atkLabel = context.attackAction === 'shoot'
    ? 'FIRE'
    : context.attackAction === 'attack'
      ? 'ATK'
      : 'MINE'
  controls.push({
    id: 'attack',
    kind: 'button',
    x: rightEdge - actBtn * 2 - gap * 2 - Math.round(4 * scale),
    y: bottomEdge - actBtn - Math.round(8 * scale),
    w: actBtn,
    h: actBtn,
    label: atkLabel,
  })

  const useLabel = context.useAction === 'light_on' || context.useAction === 'light_off'
    ? 'LGT'
    : context.useAction === 'pickup'
      ? 'PCK'
      : context.useAction === 'open'
      ? 'OPN'
      : context.useAction === 'eat'
        ? 'EAT'
        : context.useAction === 'drink'
          ? 'DRK'
          : context.useAction === 'read'
            ? 'READ'
            : context.useAction === 'write'
              ? 'WRT'
              : context.useAction === 'throw'
                ? 'THRW'
                : context.useAction === 'place'
                  ? 'PLC'
                  : context.useAction === 'stand'
                    ? 'STD'
                    : 'USE'

  controls.push({
    id: 'use',
    kind: 'button',
    x: rightEdge - actBtn * 2 - gap * 2 - Math.round(4 * scale),
    y: bottomEdge - actBtn * 2 - gap * 2 - Math.round(8 * scale),
    w: actBtn,
    h: actBtn,
    label: useLabel,
  })

  if (context.canReload || context.isReloading) {
    controls.push({
      id: 'reload',
      kind: 'button',
      x: rightEdge - actBtn,
      y: bottomEdge - actBtn * 2 - gap * 2 - (context.flyMode ? actBtn + gap : Math.round(8 * scale)),
      w: actBtn,
      h: smallBtn,
      label: context.isReloading ? '...' : 'RLD',
      active: Boolean(context.isReloading),
    })
  }

  if (context.hasHeldItem) {
    controls.push({
      id: 'drop',
      kind: 'button',
      x: rightEdge - smallBtn,
      y: Math.max(14, Math.round(14 * scale)),
      w: smallBtn,
      h: Math.round(30 * scale),
      label: 'DRP',
    })
  }

  // Top-center classic Pocket Edition Pause & Chat buttons
  const topBtnH = Math.round(28 * scale)
  const topBtnW = Math.round(36 * scale)
  const topY = Math.max(10, Math.round(12 * scale))
  controls.push({
    id: 'pause',
    kind: 'button',
    x: Math.floor(w / 2 - topBtnW - 4),
    y: topY,
    w: topBtnW,
    h: topBtnH,
    label: '||',
  })
  controls.push({
    id: 'chat',
    kind: 'button',
    x: Math.floor(w / 2 + 4),
    y: topY,
    w: Math.round(48 * scale),
    h: topBtnH,
    label: 'MSG',
  })

  // Hotbar slot tap areas + classic PE [...] inventory button synced 1:1 with Option C dock
  const leftClearPx = moveStyle === 'stick'
    ? marginX + Math.round(64 * scale) * 2 + Math.round(6 * scale) + Math.round(10 * scale) + Math.round(btn * 0.9) + Math.round(8 * scale)
    : dpadOriginX + dpadTotal + Math.round(8 * scale)
  const rightClearPx = (rightEdge - actBtn * 2 - gap * 2 - Math.round(4 * scale)) - Math.round(8 * scale)
  const hotbarMetricsUi = computeVanillaHotbarMetrics(
    uiW,
    uiH,
    hotbarCount,
    true,
    leftClearPx / uiScale,
    rightClearPx / uiScale
  )
  const invBtnSize = Math.max(24, Math.round(hotbarMetricsUi.invBtnSize * uiScale))
  const invX = Math.min(w - invBtnSize - 6, Math.round(hotbarMetricsUi.invX * uiScale))
  const invY = Math.round(hotbarMetricsUi.invY * uiScale)
  controls.push({
    id: 'inventory',
    kind: 'button',
    x: invX,
    y: invY,
    w: invBtnSize,
    h: invBtnSize,
    label: '...',
  })

  const hotbarSlots = []
  for (let i = 0; i < hotbarMetricsUi.slots.length; i++) {
    const vs = hotbarMetricsUi.slots[i]
    hotbarSlots.push({
      index: vs.index,
      x: vs.x * uiScale,
      y: vs.y * uiScale,
      w: vs.w * uiScale,
      h: vs.h * uiScale,
    })
  }

  _cachedLayout = {
    width: w,
    height: h,
    scale,
    moveStyle,
    controls,
    hotbarSlots,
    hotbarMetricsUi,
    hotbarRect: {
      x: hotbarMetricsUi.bounds.x * uiScale,
      y: hotbarMetricsUi.bounds.y * uiScale,
      w: hotbarMetricsUi.bounds.w * uiScale,
      h: hotbarMetricsUi.bounds.h * uiScale,
    },
  }
  _cachedW = w
  _cachedH = h
  _cachedUserScale = userScale
  _cachedMoveStyle = moveStyle
  _cachedHotbarCount = hotbarCount
  _cachedCanFly = canFly
  _cachedFlyMode = flyMode
  _cachedAttackAction = attackAction
  _cachedUseAction = useAction
  _cachedCanReload = canReload
  _cachedIsReloading = isReloading
  _cachedHasHeldItem = hasHeldItem
  _cachedUiScalePref = uiScalePref
  return _cachedLayout
}

export class TouchManager {
  constructor() {
    this._fingers = new Map() // fingerId -> finger record
    this._heldButtons = new Set()
    this._nextHeldButtons = new Set()
    this._justPressedButtons = new Set()
    this._justReleasedButtons = new Set()
    this._pendingPresses = new Set()
    this._pendingHotbarIndex = -1
    this._pendingTapUse = false

    this._sneakLatched = false
    this._sprintLatched = false

    this._stickFingerId = null
    this._stickMoveX = 0
    this._stickMoveY = 0
    this._dpadMoveX = 0
    this._dpadMoveY = 0

    this._lookFingerId = null
    this._lookYawDelta = 0
    this._lookPitchDelta = 0
    this._holdMiningActive = false

    this._uiFingerId = null
    this._uiCallbacks = null

    this._lastLayout = null
    this._lastTouchMs = 0

    this._screenCoordScratch = { x: 0, y: 0 }
    this._hotbarHitScratch = { kind: 'hotbar', index: 0 }
    this._overlayActiveIds = new Set()
    this._overlayStickOffset = { x: 0, y: 0 }
    this._overlayState = {
      activeIds: this._overlayActiveIds,
      stickOffset: this._overlayStickOffset,
    }
  }

  reset() {
    this._fingers.clear()
    this._heldButtons.clear()
    this._nextHeldButtons.clear()
    this._justPressedButtons.clear()
    this._justReleasedButtons.clear()
    this._pendingPresses.clear()
    this._pendingHotbarIndex = -1
    this._pendingTapUse = false
    this._stickFingerId = null
    this._stickMoveX = 0
    this._stickMoveY = 0
    this._dpadMoveX = 0
    this._dpadMoveY = 0
    this._lookFingerId = null
    this._lookYawDelta = 0
    this._lookPitchDelta = 0
    this._holdMiningActive = false
    this._uiFingerId = null
  }

  resetLatches() {
    this._sneakLatched = false
    this._sprintLatched = false
  }

  getLastTouchMs() {
    return this._lastTouchMs
  }

  hasActiveTouches() {
    return this._fingers.size > 0
  }

  _toScreenCoords(normOrPxX, normOrPxY, layout) {
    const w = layout?.width || 1280
    const h = layout?.height || 720
    let x = Number(normOrPxX) || 0
    let y = Number(normOrPxY) || 0
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
      x *= w
      y *= h
    }
    this._screenCoordScratch.x = x
    this._screenCoordScratch.y = y
    return this._screenCoordScratch
  }

  _hitTestControl(x, y, layout) {
    if (!layout) return null
    const hotbarSlots = layout.hotbarSlots
    for (let i = 0; i < hotbarSlots.length; i++) {
      const s = hotbarSlots[i]
      if (x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) {
        this._hotbarHitScratch.index = s.index
        return this._hotbarHitScratch
      }
    }
    // Check specific buttons before broader dpadZone
    const controls = layout.controls
    for (let i = 0; i < controls.length; i++) {
      const c = controls[i]
      if (c.kind === 'dpadZone') continue
      if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) {
        return c
      }
    }
    for (let i = 0; i < controls.length; i++) {
      const c = controls[i]
      if (c.kind !== 'dpadZone') continue
      if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) {
        return c
      }
    }
    return null
  }

  handleFingerDown(fingerId, rawX, rawY, { uiMode = 'play', layout = null, uiCallbacks = null } = {}) {
    this._lastTouchMs = performance.now()
    const activeLayout = layout || this._lastLayout
    if (layout) this._lastLayout = layout
    if (uiCallbacks) this._uiCallbacks = uiCallbacks

    const { x, y } = this._toScreenCoords(rawX, rawY, activeLayout)

    if (uiMode !== 'play') {
      this._uiFingerId = fingerId
      this._fingers.set(fingerId, { id: fingerId, role: 'ui', startX: x, startY: y, x, y, downMs: performance.now(), totalMove: 0 })
      this._uiCallbacks?.onDown?.(x, y)
      return
    }

    const hit = this._hitTestControl(x, y, activeLayout)
    if (hit?.kind === 'hotbar') {
      this._pendingHotbarIndex = hit.index
      this._fingers.set(fingerId, { id: fingerId, role: 'hotbar', startX: x, startY: y, x, y, downMs: performance.now(), totalMove: 0 })
      return
    }

    if (hit?.kind === 'stick') {
      this._stickFingerId = fingerId
      this._fingers.set(fingerId, { id: fingerId, role: 'stick', control: hit, startX: x, startY: y, x, y, downMs: performance.now(), totalMove: 0 })
      this._updateStickFromPoint(hit, x, y)
      return
    }

    if (hit?.kind === 'dpad' || hit?.kind === 'dpadZone') {
      this._fingers.set(fingerId, { id: fingerId, role: 'dpad', control: hit, startX: x, startY: y, x, y, downMs: performance.now(), totalMove: 0 })
      this._recomputeDpad(activeLayout)
      return
    }

    if (hit?.kind === 'button') {
      if (hit.toggle) {
        if (hit.id === 'sneak') this._sneakLatched = !this._sneakLatched
        else if (hit.id === 'sprint') this._sprintLatched = !this._sprintLatched
      } else {
        this._pendingPresses.add(hit.id)
      }
      this._fingers.set(fingerId, {
        id: fingerId,
        role: 'button',
        buttonId: hit.id,
        toggle: Boolean(hit.toggle),
        startX: x,
        startY: y,
        x,
        y,
        downMs: performance.now(),
        totalMove: 0,
      })
      return
    }

    // Free area: camera look + tap-use / hold-mine
    this._lookFingerId = fingerId
    this._fingers.set(fingerId, {
      id: fingerId,
      role: 'look',
      startX: x,
      startY: y,
      x,
      y,
      downMs: performance.now(),
      totalMove: 0,
      triggeredHoldMine: false,
    })
  }

  handleFingerMove(fingerId, rawX, rawY, { uiMode = 'play', layout = null, settings = null } = {}) {
    this._lastTouchMs = performance.now()
    const activeLayout = layout || this._lastLayout
    if (layout) this._lastLayout = layout

    const { x, y } = this._toScreenCoords(rawX, rawY, activeLayout)
    const rec = this._fingers.get(fingerId)
    if (!rec) return

    const dx = x - rec.x
    const dy = y - rec.y
    rec.x = x
    rec.y = y
    rec.totalMove += Math.hypot(dx, dy)

    if (rec.role === 'ui' || uiMode !== 'play') {
      this._uiCallbacks?.onMove?.(x, y)
      return
    }

    if (rec.role === 'stick') {
      this._updateStickFromPoint(rec.control, x, y)
      return
    }

    if (rec.role === 'dpad') {
      this._recomputeDpad(activeLayout)
      return
    }

    if (rec.role === 'look') {
      const sens = Math.max(0.3, Math.min(2.5, Number(settings?.touchSensitivity) || 1.0))
      const lookScale = 0.24 * sens
      this._lookYawDelta += dx * lookScale
      this._lookPitchDelta += (settings?.invertY ? 1 : -1) * dy * lookScale
    }
  }

  handleFingerUp(fingerId, rawX, rawY, { uiMode = 'play', layout = null } = {}) {
    this._lastTouchMs = performance.now()
    const activeLayout = layout || this._lastLayout
    if (layout) this._lastLayout = layout

    const { x, y } = this._toScreenCoords(rawX, rawY, activeLayout)
    const rec = this._fingers.get(fingerId)
    this._fingers.delete(fingerId)

    if (!rec) return

    if (rec.role === 'ui' || uiMode !== 'play') {
      if (this._uiFingerId === fingerId) this._uiFingerId = null
      this._uiCallbacks?.onUp?.(x, y)
      return
    }

    if (rec.role === 'stick') {
      if (this._stickFingerId === fingerId) {
        this._stickFingerId = null
        this._stickMoveX = 0
        this._stickMoveY = 0
      }
      return
    }

    if (rec.role === 'dpad') {
      this._recomputeDpad(activeLayout)
      return
    }

    if (rec.role === 'look') {
      if (this._lookFingerId === fingerId) {
        this._lookFingerId = null
      }
      const heldMs = performance.now() - rec.downMs
      if (!rec.triggeredHoldMine && rec.totalMove < 14 && heldMs < 260) {
        this._pendingTapUse = true
      }
      if (rec.triggeredHoldMine) {
        this._holdMiningActive = false
      }
    }
  }

  _updateStickFromPoint(ctrl, x, y) {
    if (!ctrl) return
    const maxR = Math.max(18, (ctrl.radius || 56) * 0.78)
    const dx = x - ctrl.cx
    const dy = y - ctrl.cy
    const dist = Math.hypot(dx, dy)
    if (dist < 6) {
      this._stickMoveX = 0
      this._stickMoveY = 0
      return
    }
    const mag = Math.min(1, dist / maxR)
    this._stickMoveX = (dx / dist) * mag
    this._stickMoveY = (dy / dist) * mag
  }

  _recomputeDpad(layout) {
    let mx = 0
    let my = 0
    let zone = null
    const controls = layout?.controls
    if (controls) {
      for (let i = 0; i < controls.length; i++) {
        if (controls[i].kind === 'dpadZone') {
          zone = controls[i]
          break
        }
      }
    }
    for (const rec of this._fingers.values()) {
      if (rec.role !== 'dpad') continue
      if (zone) {
        const dx = rec.x - zone.cx
        const dy = rec.y - zone.cy
        const dead = (zone.btn || 44) * 0.36
        if (Math.abs(dx) > dead) mx += dx > 0 ? 1 : -1
        if (Math.abs(dy) > dead) my += dy > 0 ? 1 : -1
      }
    }
    const len = Math.hypot(mx, my)
    if (len > 1) {
      mx /= len
      my /= len
    }
    this._dpadMoveX = mx
    this._dpadMoveY = my
  }

  update(dt, settings = null, { uiMode = 'play', layout = null } = {}) {
    if (layout) this._lastLayout = layout
    this._justPressedButtons.clear()
    this._justReleasedButtons.clear()

    if (uiMode !== 'play') {
      this._holdMiningActive = false
      this._pendingTapUse = false
      this._lookYawDelta = 0
      this._lookPitchDelta = 0
      this._heldButtons.clear()
      this._pendingPresses.clear()
      return
    }

    const nextHeld = this._nextHeldButtons
    nextHeld.clear()
    for (const rec of this._fingers.values()) {
      if (rec.role === 'button' && !rec.toggle && rec.buttonId) {
        nextHeld.add(rec.buttonId)
      }
    }
    for (const btnId of this._pendingPresses) {
      if (!this._heldButtons.has(btnId)) {
        this._justPressedButtons.add(btnId)
      }
    }
    for (const btnId of nextHeld) {
      if (!this._heldButtons.has(btnId)) {
        this._justPressedButtons.add(btnId)
      }
    }
    for (const btnId of this._heldButtons) {
      if (!nextHeld.has(btnId) && !this._pendingPresses.has(btnId)) {
        this._justReleasedButtons.add(btnId)
      }
    }
    this._nextHeldButtons = this._heldButtons
    this._heldButtons = nextHeld
    this._pendingPresses.clear()

    // Check hold-to-mine on look finger (Minecraft PE behavior: stationary hold >= 260ms starts mining)
    this._holdMiningActive = false
    if (this._lookFingerId !== null) {
      const lookRec = this._fingers.get(this._lookFingerId)
      if (lookRec && lookRec.role === 'look') {
        const heldMs = performance.now() - lookRec.downMs
        if (lookRec.triggeredHoldMine || (lookRec.totalMove < 14 && heldMs >= 260)) {
          lookRec.triggeredHoldMine = true
          this._holdMiningActive = true
        }
      }
    }

    // Recompute dpad continuously in case layout scaled
    if (this._fingers.size > 0 && settings?.touchMoveStyle !== 'stick') {
      this._recomputeDpad(this._lastLayout)
    }
  }

  consumeLookDelta() {
    const yawDelta = this._lookYawDelta
    const pitchDelta = this._lookPitchDelta
    this._lookYawDelta = 0
    this._lookPitchDelta = 0
    return { yawDelta, pitchDelta }
  }

  consumeHotbarSelection() {
    const idx = this._pendingHotbarIndex
    this._pendingHotbarIndex = -1
    return idx
  }

  consumeTapUse() {
    const v = this._pendingTapUse
    this._pendingTapUse = false
    return v
  }

  getMoveAxes() {
    if (this._stickFingerId !== null) {
      return { x: this._stickMoveX, y: this._stickMoveY }
    }
    return { x: this._dpadMoveX, y: this._dpadMoveY }
  }

  isSneakActive() {
    return this._sneakLatched || this.isPressed('flyDown')
  }

  isSprintActive() {
    return this._sprintLatched
  }

  isHoldMining() {
    return this._holdMiningActive
  }

  isPressed(buttonId) {
    return this._heldButtons.has(buttonId)
  }

  isJustPressed(buttonId) {
    return this._justPressedButtons.has(buttonId)
  }

  isJustReleased(buttonId) {
    return this._justReleasedButtons.has(buttonId)
  }

  getOverlayState() {
    const activeIds = this._overlayActiveIds
    activeIds.clear()
    for (const id of this._heldButtons) activeIds.add(id)
    if (this._dpadMoveY < -0.25) activeIds.add('dpadUp')
    if (this._dpadMoveY > 0.25) activeIds.add('dpadDown')
    if (this._dpadMoveX < -0.25) activeIds.add('dpadLeft')
    if (this._dpadMoveX > 0.25) activeIds.add('dpadRight')
    if (this._sneakLatched) activeIds.add('sneak')
    if (this._sprintLatched) activeIds.add('sprint')
    this._overlayStickOffset.x = this._stickMoveX
    this._overlayStickOffset.y = this._stickMoveY
    return this._overlayState
  }
}
