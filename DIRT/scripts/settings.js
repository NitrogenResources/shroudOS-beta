import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.resolve(__dirname, '../data')
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json')

export const DEFAULT_CONTROLS = {
  moveForward: 'w',
  moveBackward: 's',
  moveLeft: 'a',
  moveRight: 'd',
  jump: 'space',
  sneak: 'shift',
  sprint: 'ctrl',
  inventory: 'e',
  drop: 'q',
  reload: 'r',
  fly: 'v',
  perspective: 'f',
  chat: 't',
  sensDown: '[',
  sensUp: ']',
}

export const CONTROL_DEFS = [
  { action: 'moveForward', label: 'MOVE FORWARD', labelKey: 'form.ui.controls.action.moveForward' },
  { action: 'moveBackward', label: 'MOVE BACKWARD', labelKey: 'form.ui.controls.action.moveBackward' },
  { action: 'moveLeft', label: 'STRAFE LEFT', labelKey: 'form.ui.controls.action.moveLeft' },
  { action: 'moveRight', label: 'STRAFE RIGHT', labelKey: 'form.ui.controls.action.moveRight' },
  { action: 'jump', label: 'JUMP / FLY UP', labelKey: 'form.ui.controls.action.jump' },
  { action: 'sneak', label: 'SNEAK / DESCEND', labelKey: 'form.ui.controls.action.sneak' },
  { action: 'sprint', label: 'SPRINT', labelKey: 'form.ui.controls.action.sprint' },
  { action: 'inventory', label: 'INVENTORY', labelKey: 'form.ui.controls.action.inventory' },
  { action: 'drop', label: 'DROP ITEM', labelKey: 'form.ui.controls.action.drop' },
  { action: 'reload', label: 'RELOAD', labelKey: 'form.ui.controls.action.reload' },
  { action: 'fly', label: 'TOGGLE FLY', labelKey: 'form.ui.controls.action.fly' },
  { action: 'perspective', label: 'CAMERA VIEW', labelKey: 'form.ui.controls.action.perspective' },
  { action: 'chat', label: 'OPEN CHAT', labelKey: 'form.ui.controls.action.chat' },
  { action: 'sensDown', label: 'SENSITIVITY -', labelKey: 'form.ui.controls.action.sensDown' },
  { action: 'sensUp', label: 'SENSITIVITY +', labelKey: 'form.ui.controls.action.sensUp' },
]

const KEY_ALIASES = {
  ' ': 'space',
  spacebar: 'space',
  lshift: 'shift',
  rshift: 'shift',
  'left shift': 'shift',
  'right shift': 'shift',
  lctrl: 'ctrl',
  rctrl: 'ctrl',
  control: 'ctrl',
  lcontrol: 'ctrl',
  rcontrol: 'ctrl',
  'left ctrl': 'ctrl',
  'right ctrl': 'ctrl',
  lalt: 'alt',
  ralt: 'alt',
  'left alt': 'alt',
  'right alt': 'alt',
  return: 'enter',
  kp_enter: 'enter',
  up: 'arrowup',
  down: 'arrowdown',
  left: 'arrowleft',
  right: 'arrowright',
  minus: '-',
  equals: '=',
  equal: '=',
  leftbracket: '[',
  'left bracket': '[',
  rightbracket: ']',
  'right bracket': ']',
  backslash: '\\',
  semicolon: ';',
  apostrophe: "'",
  quote: "'",
  comma: ',',
  period: '.',
  slash: '/',
  grave: '`',
  backquote: '`',
  lgui: 'meta',
  rgui: 'meta',
  lsuper: 'meta',
  rsuper: 'meta',
  super: 'meta',
  gui: 'meta',
  win: 'meta',
  lwin: 'meta',
  rwin: 'meta',
  windows: 'meta',
  meta: 'meta',
  lmeta: 'meta',
  rmeta: 'meta',
  menu: 'meta',
  application: 'meta',
  app: 'meta',
}

export function normalizeKeyName(rawKey) {
  if (typeof rawKey !== 'string') return ''
  const lower = rawKey.toLowerCase()
  return KEY_ALIASES[lower] || lower.trim()
}

const KEY_DISPLAY_LABELS = {
  space: 'SPACE',
  shift: 'SHIFT',
  ctrl: 'CTRL',
  alt: 'ALT',
  enter: 'ENTER',
  tab: 'TAB',
  backspace: 'BKSP',
  arrowup: 'UP',
  arrowdown: 'DOWN',
  arrowleft: 'LEFT',
  arrowright: 'RIGHT',
  capslock: 'CAPS',
  meta: 'WIN',
}

const COMPACT_KEY_LABELS = {
  space: 'SPC',
  shift: 'SHFT',
  enter: 'ENT',
  arrowup: 'UP',
  arrowdown: 'DN',
  arrowleft: 'LT',
  arrowright: 'RT',
}

export function formatKeyLabel(boundKey, compact = false) {
  const norm = normalizeKeyName(boundKey)
  if (!norm) return '?'
  if (compact && COMPACT_KEY_LABELS[norm]) return COMPACT_KEY_LABELS[norm]
  return KEY_DISPLAY_LABELS[norm] || norm.toUpperCase()
}

export function matchesControl(normalizedKey, boundKey) {
  if (!normalizedKey || !boundKey) return false
  return normalizeKeyName(normalizedKey) === normalizeKeyName(boundKey)
}

export function isControlPressed(keysSet, boundKey) {
  if (!keysSet || !boundKey) return false
  return keysSet.has(normalizeKeyName(boundKey))
}

export function getControlKey(settings, action) {
  return normalizeKeyName(settings?.controls?.[action] ?? DEFAULT_CONTROLS[action] ?? '')
}

export const DEFAULT_CONTROLLER_BINDINGS = {
  attack: 'rt',
  use: 'lt',
  jump: 'a',
  sneak: 'b',
  sprint: 'ls',
  inventory: 'y',
  drop: 'dpadDown',
  reload: 'x',
  fly: 'rs',
  perspective: 'dpadUp',
  chat: 'dpadRight',
  hotbarPrev: 'lb',
  hotbarNext: 'rb',
  pause: 'start',
}

export const CONTROLLER_ACTION_DEFS = [
  { action: 'attack', label: 'ATTACK / MINE', labelKey: 'form.ui.controller.action.attack' },
  { action: 'use', label: 'USE / PLACE', labelKey: 'form.ui.controller.action.use' },
  { action: 'jump', label: 'JUMP / CONFIRM', labelKey: 'form.ui.controller.action.jump' },
  { action: 'sneak', label: 'SNEAK / BACK', labelKey: 'form.ui.controller.action.sneak' },
  { action: 'sprint', label: 'SPRINT', labelKey: 'form.ui.controller.action.sprint' },
  { action: 'inventory', label: 'INVENTORY', labelKey: 'form.ui.controller.action.inventory' },
  { action: 'drop', label: 'DROP ITEM', labelKey: 'form.ui.controller.action.drop' },
  { action: 'reload', label: 'RELOAD', labelKey: 'form.ui.controller.action.reload' },
  { action: 'fly', label: 'TOGGLE FLY', labelKey: 'form.ui.controller.action.fly' },
  { action: 'perspective', label: 'CAMERA VIEW', labelKey: 'form.ui.controller.action.perspective' },
  { action: 'chat', label: 'OPEN CHAT', labelKey: 'form.ui.controller.action.chat' },
  { action: 'hotbarPrev', label: 'HOTBAR PREV', labelKey: 'form.ui.controller.action.hotbarPrev' },
  { action: 'hotbarNext', label: 'HOTBAR NEXT', labelKey: 'form.ui.controller.action.hotbarNext' },
  { action: 'pause', label: 'PAUSE / MENU', labelKey: 'form.ui.controller.action.pause' },
]

const CONTROLLER_INPUT_ALIASES = {
  a: 'a',
  south: 'a',
  cross: 'a',
  0: 'a',
  b: 'b',
  east: 'b',
  circle: 'b',
  1: 'b',
  x: 'x',
  west: 'x',
  square: 'x',
  2: 'x',
  y: 'y',
  north: 'y',
  triangle: 'y',
  3: 'y',
  back: 'back',
  select: 'back',
  view: 'back',
  share: 'back',
  minus: 'back',
  4: 'back',
  start: 'start',
  menu: 'start',
  options: 'start',
  plus: 'start',
  6: 'start',
  ls: 'ls',
  l3: 'ls',
  leftstick: 'ls',
  left_stick: 'ls',
  leftthumb: 'ls',
  'left stick': 'ls',
  7: 'ls',
  rs: 'rs',
  r3: 'rs',
  rightstick: 'rs',
  right_stick: 'rs',
  rightthumb: 'rs',
  'right stick': 'rs',
  8: 'rs',
  lb: 'lb',
  l1: 'lb',
  leftshoulder: 'lb',
  left_shoulder: 'lb',
  leftbumper: 'lb',
  left_bumper: 'lb',
  'left shoulder': 'lb',
  9: 'lb',
  rb: 'rb',
  r1: 'rb',
  rightshoulder: 'rb',
  right_shoulder: 'rb',
  rightbumper: 'rb',
  right_bumper: 'rb',
  'right shoulder': 'rb',
  10: 'rb',
  lt: 'lt',
  l2: 'lt',
  lefttrigger: 'lt',
  left_trigger: 'lt',
  triggerleft: 'lt',
  trigger_left: 'lt',
  'left trigger': 'lt',
  axis4: 'lt',
  rt: 'rt',
  r2: 'rt',
  righttrigger: 'rt',
  right_trigger: 'rt',
  triggerright: 'rt',
  trigger_right: 'rt',
  'right trigger': 'rt',
  axis5: 'rt',
  dpadup: 'dpadUp',
  dpad_up: 'dpadUp',
  dpup: 'dpadUp',
  up: 'dpadUp',
  'd-up': 'dpadUp',
  11: 'dpadUp',
  dpaddown: 'dpadDown',
  dpad_down: 'dpadDown',
  dpdown: 'dpadDown',
  down: 'dpadDown',
  'd-down': 'dpadDown',
  12: 'dpadDown',
  dpadleft: 'dpadLeft',
  dpad_left: 'dpadLeft',
  dpleft: 'dpadLeft',
  left: 'dpadLeft',
  'd-left': 'dpadLeft',
  13: 'dpadLeft',
  dpadright: 'dpadRight',
  dpad_right: 'dpadRight',
  dpright: 'dpadRight',
  right: 'dpadRight',
  'd-right': 'dpadRight',
  14: 'dpadRight',
}

export function normalizeControllerInput(rawInput) {
  if (typeof rawInput === 'number' && Number.isFinite(rawInput)) {
    return CONTROLLER_INPUT_ALIASES[String(rawInput)] || ''
  }
  if (typeof rawInput !== 'string') return ''
  const clean = rawInput.trim().toLowerCase()
  return CONTROLLER_INPUT_ALIASES[clean] || ''
}

const CONTROLLER_DISPLAY_LABELS = {
  a: 'A / X',
  b: 'B / O',
  x: 'X / SQ',
  y: 'Y / TRI',
  lb: 'L1 / LB',
  rb: 'R1 / RB',
  lt: 'L2 / LT',
  rt: 'R2 / RT',
  ls: 'L3',
  rs: 'R3',
  dpadUp: 'D-UP',
  dpadDown: 'D-DOWN',
  dpadLeft: 'D-LEFT',
  dpadRight: 'D-RIGHT',
  start: 'START',
  back: 'BACK',
}

const CONTROLLER_COMPACT_LABELS = {
  a: 'A',
  b: 'B',
  x: 'X',
  y: 'Y',
  lb: 'L1',
  rb: 'R1',
  lt: 'L2',
  rt: 'R2',
  ls: 'L3',
  rs: 'R3',
  dpadUp: 'D-UP',
  dpadDown: 'D-DN',
  dpadLeft: 'D-LT',
  dpadRight: 'D-RT',
  start: 'STRT',
  back: 'BACK',
}

export function formatControllerButtonLabel(boundInput, compact = false) {
  const norm = normalizeControllerInput(boundInput)
  if (!norm) return '?'
  if (compact && CONTROLLER_COMPACT_LABELS[norm]) return CONTROLLER_COMPACT_LABELS[norm]
  return CONTROLLER_DISPLAY_LABELS[norm] || norm.toUpperCase()
}

export function getControllerBinding(settings, action) {
  return normalizeControllerInput(settings?.controllerBindings?.[action] ?? DEFAULT_CONTROLLER_BINDINGS[action] ?? '')
}

export const DEFAULT_SETTINGS = {
  renderDistance: globalThis.__IOS_TOUCH_DEFAULT__ ? 3 : 4,
  renderScale: globalThis.__IOS_TOUCH_DEFAULT__ ? 0.7 : 1.0,
  uiScale: 0, // 0 (Auto) | 1.0 | 1.25 | 1.5 | 1.75 | 2.0 | 2.25 | 2.5
  fov: 70,
  sensitivity: 0.12,
  invertY: false,
  autosaveMinutes: 5,
  shaderMode: 'retro', // 'default' | 'retro' | 'dynamic'
  dynamicQuality: globalThis.__IOS_TOUCH_DEFAULT__ ? 'low' : 'high', // 'low' | 'high'
  retroShader: true,
  masterVolume: 0.8,
  audioDevice: '',
  spatialAudio: true,
  controls: { ...DEFAULT_CONTROLS },
  toggleSneak: true,
  toggleSprint: true,
  controllerSensitivity: 1.0,
  controllerDeadzone: 0.18,
  controllerBindings: { ...DEFAULT_CONTROLLER_BINDINGS },
  touchHudMode: 'auto', // 'auto' | 'on' | 'off'
  touchMoveStyle: 'dpad', // 'dpad' | 'stick'
  touchSensitivity: 1.0,
  touchButtonScale: 1.0,
  playerName: 'Explorer',
  selectedSkin: 'default',
  fpsLimit: 0, // 0 (Unlimited/VSync), 30, 60, 120
  showFps: false,
  entityDistance: 1.0, // 0.5 | 0.75 | 1.0
  entityShadows: 'high', // 'off' | 'basic' | 'high'
  particleQuality: 'high', // 'high' | 'medium' | 'low' | 'off'
  grassQuality: 'high', // 'off' | 'low' | 'high'
  chunkStreaming: 'balanced', // 'eco' | 'balanced' | 'fast'
  frustumCulling: true,
  contentWarningAcknowledged: false,
}

export function sanitizePlayerName(rawName) {
  if (typeof rawName !== 'string') return 'Explorer'
  return rawName.replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 16) || 'Explorer'
}

function clampControls(rawControls) {
  const out = { ...DEFAULT_CONTROLS }
  const hasExplicitPerspective = Boolean(rawControls && typeof rawControls === 'object' && 'perspective' in rawControls)
  if (rawControls && typeof rawControls === 'object') {
    for (const action of Object.keys(DEFAULT_CONTROLS)) {
      const candidate = normalizeKeyName(rawControls[action])
      if (candidate && candidate !== 'escape' && candidate !== 'unknown' && candidate !== 'meta') {
        out[action] = candidate
      }
    }
  }
  if (!hasExplicitPerspective && out.fly === out.perspective) {
    out.fly = DEFAULT_CONTROLS.fly
  }
  return out
}

function clampControllerBindings(rawBindings) {
  const out = { ...DEFAULT_CONTROLLER_BINDINGS }
  const hasExplicitPerspective = Boolean(rawBindings && typeof rawBindings === 'object' && 'perspective' in rawBindings)
  if (rawBindings && typeof rawBindings === 'object') {
    for (const action of Object.keys(DEFAULT_CONTROLLER_BINDINGS)) {
      const candidate = normalizeControllerInput(rawBindings[action])
      if (candidate) {
        out[action] = candidate
      }
    }
  }
  if (!hasExplicitPerspective) {
    const usedByOther = new Set()
    for (const [action, btn] of Object.entries(out)) {
      if (action !== 'perspective' && btn) usedByOther.add(btn)
    }
    if (usedByOther.has(out.perspective)) {
      const fallbacks = ['dpadLeft', 'dpadUp', 'back']
      for (const fb of fallbacks) {
        if (!usedByOther.has(fb)) {
          out.perspective = fb
          break
        }
      }
    }
  }
  return out
}

function clampSettings(raw) {
  const r = raw || {}
  const validAutosave = [0, 1, 3, 5, 10]
  const rawVol = r.masterVolume !== undefined ? Number(r.masterVolume) : 0.8
  const rawCtrlSens = r.controllerSensitivity !== undefined ? Number(r.controllerSensitivity) : 1.0
  const rawCtrlDz = r.controllerDeadzone !== undefined ? Number(r.controllerDeadzone) : 0.18
  const rawTouchSens = r.touchSensitivity !== undefined ? Number(r.touchSensitivity) : 1.0
  const rawTouchScale = r.touchButtonScale !== undefined ? Number(r.touchButtonScale) : 1.0
  const touchHudMode = r.touchHudMode === 'on' || r.touchHudMode === 'off' ? r.touchHudMode : 'auto'
  const touchMoveStyle = r.touchMoveStyle === 'stick' ? 'stick' : 'dpad'
  const rawScale = r.renderScale !== undefined ? Number(r.renderScale) : DEFAULT_SETTINGS.renderScale
  const rawUiScale = r.uiScale !== undefined ? Number(r.uiScale) : DEFAULT_SETTINGS.uiScale
  const validUiScales = [0, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5]
  const uiScale = validUiScales.includes(rawUiScale)
    ? rawUiScale
    : (Number.isFinite(rawUiScale) && rawUiScale > 0
        ? Math.max(0.75, Math.min(2.5, Math.round(rawUiScale * 4) / 4))
        : 0)
  const rawFpsLimit = r.fpsLimit !== undefined ? Number(r.fpsLimit) : DEFAULT_SETTINGS.fpsLimit
  const fpsLimit = rawFpsLimit === 30 || rawFpsLimit === 60 || rawFpsLimit === 120 ? rawFpsLimit : 0
  const rawEntDist = r.entityDistance !== undefined ? Number(r.entityDistance) : DEFAULT_SETTINGS.entityDistance
  const entityDistance = rawEntDist <= 0.62 ? 0.5 : (rawEntDist <= 0.87 ? 0.75 : 1.0)
  const entityShadows =
    r.entityShadows === 'basic' || r.entityShadows === 'low'
      ? 'basic'
      : (r.entityShadows === 'off' || r.entityShadows === false ? 'off' : 'high')
  const particleQuality =
    r.particleQuality === 'medium' || r.particleQuality === 'low' || r.particleQuality === 'off'
      ? r.particleQuality
      : 'high'
  const grassQuality =
    r.grassQuality === 'off' || r.grassQuality === 'low'
      ? r.grassQuality
      : 'high'
  const chunkStreaming =
    r.chunkStreaming === 'eco' || r.chunkStreaming === 'fast'
      ? r.chunkStreaming
      : 'balanced'
  const validShaderModes = ['default', 'retro', 'dynamic']
  const shaderMode = validShaderModes.includes(r.shaderMode)
    ? r.shaderMode
    : (r.retroShader !== undefined ? (Boolean(r.retroShader) ? 'retro' : 'default') : DEFAULT_SETTINGS.shaderMode)
  const dynamicQuality = r.dynamicQuality === 'low' || r.dynamicQuality === 'high'
    ? r.dynamicQuality
    : DEFAULT_SETTINGS.dynamicQuality
  return {
    renderDistance: Math.max(2, Math.min(8, Math.round(Number(r.renderDistance) || DEFAULT_SETTINGS.renderDistance))),
    renderScale: Number.isFinite(rawScale) ? Math.max(0.5, Math.min(1.0, Number((Math.round(rawScale * 20) / 20).toFixed(2)))) : DEFAULT_SETTINGS.renderScale,
    uiScale,
    fov: Math.max(60, Math.min(100, Math.round((Number(r.fov) || 70) / 5) * 5)),
    sensitivity: Math.max(0.02, Math.min(0.30, Number((Number(r.sensitivity) || 0.12).toFixed(2)))),
    invertY: Boolean(r.invertY),
    autosaveMinutes: validAutosave.includes(Number(r.autosaveMinutes)) ? Number(r.autosaveMinutes) : 5,
    shaderMode,
    dynamicQuality,
    retroShader: shaderMode === 'retro',
    masterVolume: Number.isFinite(rawVol) ? Math.max(0, Math.min(1, Number(rawVol.toFixed(2)))) : 0.8,
    audioDevice: typeof r.audioDevice === 'string' ? r.audioDevice : '',
    spatialAudio: r.spatialAudio !== undefined ? Boolean(r.spatialAudio) : true,
    controls: clampControls(r.controls),
    toggleSneak: r.toggleSneak !== undefined ? Boolean(r.toggleSneak) : true,
    toggleSprint: r.toggleSprint !== undefined ? Boolean(r.toggleSprint) : true,
    controllerSensitivity: Number.isFinite(rawCtrlSens) ? Math.max(0.2, Math.min(2.5, Number(rawCtrlSens.toFixed(2)))) : 1.0,
    controllerDeadzone: Number.isFinite(rawCtrlDz) ? Math.max(0.05, Math.min(0.40, Number(rawCtrlDz.toFixed(2)))) : 0.18,
    controllerBindings: clampControllerBindings(r.controllerBindings),
    touchHudMode,
    touchMoveStyle,
    touchSensitivity: Number.isFinite(rawTouchSens) ? Math.max(0.3, Math.min(2.5, Number(rawTouchSens.toFixed(2)))) : 1.0,
    touchButtonScale: Number.isFinite(rawTouchScale) ? Math.max(0.7, Math.min(1.5, Number(rawTouchScale.toFixed(2)))) : 1.0,
    playerName: sanitizePlayerName(r.playerName),
    selectedSkin: typeof r.selectedSkin === 'string' && r.selectedSkin.trim() ? r.selectedSkin.trim() : 'default',
    fpsLimit,
    showFps: Boolean(r.showFps),
    entityDistance,
    entityShadows,
    particleQuality,
    grassQuality,
    chunkStreaming,
    frustumCulling: r.frustumCulling !== undefined ? Boolean(r.frustumCulling) : true,
    contentWarningAcknowledged: Boolean(r.contentWarningAcknowledged),
  }
}

export function loadSettings() {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      const defaults = clampSettings(DEFAULT_SETTINGS)
      saveSettings(defaults)
      return defaults
    }
    return clampSettings(JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')))
  } catch {
    return clampSettings(DEFAULT_SETTINGS)
  }
}

export function saveSettings(settings) {
  const clean = clampSettings(settings)
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(clean, null, 2), 'utf8')
  return clean
}

export function resetSettings(currentSettings = null) {
  let acknowledged = Boolean(currentSettings?.contentWarningAcknowledged)
  if (!currentSettings) {
    try {
      if (fs.existsSync(SETTINGS_PATH)) {
        const existing = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'))
        acknowledged = Boolean(existing?.contentWarningAcknowledged)
      }
    } catch {
      // Ignore read failure and fall back to default
    }
  }
  return saveSettings({
    ...DEFAULT_SETTINGS,
    contentWarningAcknowledged: acknowledged,
    controls: { ...DEFAULT_CONTROLS },
    controllerBindings: { ...DEFAULT_CONTROLLER_BINDINGS },
  })
}

export function resetControls(currentSettings) {
  return saveSettings({
    ...(currentSettings || DEFAULT_SETTINGS),
    controls: { ...DEFAULT_CONTROLS },
    toggleSneak: DEFAULT_SETTINGS.toggleSneak,
    toggleSprint: DEFAULT_SETTINGS.toggleSprint,
  })
}

export function resetControllerBindings(currentSettings) {
  return saveSettings({
    ...(currentSettings || DEFAULT_SETTINGS),
    controllerSensitivity: DEFAULT_SETTINGS.controllerSensitivity,
    controllerDeadzone: DEFAULT_SETTINGS.controllerDeadzone,
    controllerBindings: { ...DEFAULT_CONTROLLER_BINDINGS },
  })
}

export function resetTouchSettings(currentSettings) {
  return saveSettings({
    ...(currentSettings || DEFAULT_SETTINGS),
    touchHudMode: DEFAULT_SETTINGS.touchHudMode,
    touchMoveStyle: DEFAULT_SETTINGS.touchMoveStyle,
    touchSensitivity: DEFAULT_SETTINGS.touchSensitivity,
    touchButtonScale: DEFAULT_SETTINGS.touchButtonScale,
  })
}

export function resetPerformanceSettings(currentSettings) {
  return saveSettings({
    ...(currentSettings || DEFAULT_SETTINGS),
    fpsLimit: DEFAULT_SETTINGS.fpsLimit,
    showFps: DEFAULT_SETTINGS.showFps,
    entityDistance: DEFAULT_SETTINGS.entityDistance,
    entityShadows: DEFAULT_SETTINGS.entityShadows,
    particleQuality: DEFAULT_SETTINGS.particleQuality,
    grassQuality: DEFAULT_SETTINGS.grassQuality,
    dynamicQuality: DEFAULT_SETTINGS.dynamicQuality,
    chunkStreaming: DEFAULT_SETTINGS.chunkStreaming,
    frustumCulling: DEFAULT_SETTINGS.frustumCulling,
  })
}
