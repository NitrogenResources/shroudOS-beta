import {
  DEFAULT_CONTROLLER_BINDINGS,
  normalizeControllerInput,
  getControllerBinding,
} from './settings.js'
import { stripSdlControllerCrc } from './sdl-env.js'
import { clamp } from './utils.js'

const SAFE_CLOSE_GUARDED = Symbol.for('binary.safeControllerCloseGuarded')
const ADD_MAPPINGS_GUARDED = Symbol.for('binary.safeAddMappingsGuarded')

export const CONTROLLER_INPUT_IDS = [
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'ls',
  'rs',
  'dpadUp',
  'dpadDown',
  'dpadLeft',
  'dpadRight',
  'start',
  'back',
]

// Binary trigger thresholds: triggers track strictly 2 states (pressed vs unpressed).
// Press 0.65 / release 0.58 handles both 0..1 triggers, -1..1 triggers, and 0.50 midpoint-resting triggers (16384/32767).
export const TRIGGER_THRESHOLD = 0.65
export const TRIGGER_PRESS_THRESHOLD = 0.65
export const TRIGGER_RELEASE_THRESHOLD = 0.58

const STICK_LOOK_BASE_DEG_PER_SEC = 185
const STICK_CURVE_EXPONENT = 1.65

function makeLookupSpec(keys, idx) {
  return {
    keys,
    lowerSet: new Set(keys.map((k) => k.toLowerCase())),
    idx,
  }
}

const AXIS_KEY_SPECS = {
  lx: makeLookupSpec(['leftStickX', 'leftstickx', 'left_stick_x', 'leftx', 'lx'], 0),
  ly: makeLookupSpec(['leftStickY', 'leftsticky', 'left_stick_y', 'lefty', 'ly'], 1),
  rx: makeLookupSpec(['rightStickX', 'rightstickx', 'right_stick_x', 'rightx', 'rx'], 2),
  ry: makeLookupSpec(['rightStickY', 'rightsticky', 'right_stick_y', 'righty', 'ry'], 3),
  lt: makeLookupSpec(['leftTrigger', 'lefttrigger', 'triggerLeft', 'triggerleft', 'left_trigger', 'trigger_left', 'lt', 'l2'], 4),
  rt: makeLookupSpec(['rightTrigger', 'righttrigger', 'triggerRight', 'triggerright', 'right_trigger', 'trigger_right', 'rt', 'r2'], 5),
}

const BUTTON_KEY_SPECS = {
  a: makeLookupSpec(['a', 'south', 'cross'], 0),
  b: makeLookupSpec(['b', 'east', 'circle'], 1),
  x: makeLookupSpec(['x', 'west', 'square'], 2),
  y: makeLookupSpec(['y', 'north', 'triangle'], 3),
  back: makeLookupSpec(['back', 'select', 'view', 'share'], 4),
  start: makeLookupSpec(['start', 'menu', 'options'], 6),
  ls: makeLookupSpec(['leftStick', 'left_stick', 'ls', 'l3'], 7),
  rs: makeLookupSpec(['rightStick', 'right_stick', 'rs', 'r3'], 8),
  lb: makeLookupSpec(['leftShoulder', 'left_shoulder', 'leftBumper', 'lb', 'l1'], 9),
  rb: makeLookupSpec(['rightShoulder', 'right_shoulder', 'rightBumper', 'rb', 'r1'], 10),
  dpadUp: makeLookupSpec(['dpadUp', 'dpad_up', 'dpup', 'up'], 11),
  dpadDown: makeLookupSpec(['dpadDown', 'dpad_down', 'dpdown', 'down'], 12),
  dpadLeft: makeLookupSpec(['dpadLeft', 'dpad_left', 'dpleft', 'left'], 13),
  dpadRight: makeLookupSpec(['dpadRight', 'dpad_right', 'dpright', 'right'], 14),
}



export function normalizeAxisValue(raw) {
  const num = Number(raw)
  if (!Number.isFinite(num)) return 0
  if (Math.abs(num) > 1.5) {
    return clamp(num > 0 ? num / 32767 : num / 32768, -1, 1)
  }
  return clamp(num, -1, 1)
}

export function normalizeTriggerValue(raw) {
  const scaled = normalizeAxisValue(raw)
  if (scaled <= 0) return 0
  return clamp(scaled, 0, 1)
}

export function isTriggerPressedRaw(raw, threshold = TRIGGER_PRESS_THRESHOLD) {
  return normalizeAxisValue(raw) >= threshold
}

function writeRadialDeadzone(rawX, rawY, deadzone, out) {
  const dz = clamp(Number(deadzone) || 0.18, 0.02, 0.65)
  const mag = Math.hypot(rawX, rawY)
  if (!Number.isFinite(mag) || mag <= dz) {
    out.x = 0
    out.y = 0
    out.magnitude = 0
    return out
  }
  const scaledMag = clamp((mag - dz) / (1 - dz), 0, 1)
  const scale = scaledMag / mag
  out.x = rawX * scale
  out.y = rawY * scale
  out.magnitude = scaledMag
  return out
}

export function applyRadialDeadzone(rawX, rawY, deadzone = 0.18) {
  return writeRadialDeadzone(rawX, rawY, deadzone, { x: 0, y: 0, magnitude: 0 })
}

function writeResponseCurve(x, y, exponent, out) {
  const mag = Math.hypot(x, y)
  if (mag <= 1e-6) {
    out.x = 0
    out.y = 0
    return out
  }
  const curved = Math.pow(clamp(mag, 0, 1), exponent)
  const scale = curved / mag
  out.x = x * scale
  out.y = y * scale
  return out
}

export function applyResponseCurve(x, y, exponent = STICK_CURVE_EXPONENT) {
  return writeResponseCurve(x, y, exponent, { x: 0, y: 0 })
}

function readNamedOrIndexed(container, spec) {
  if (!container) return undefined
  const idx = spec.idx
  if (Array.isArray(container) || ArrayBuffer.isView(container)) {
    return idx >= 0 && idx < container.length ? container[idx] : undefined
  }
  if (typeof container === 'object') {
    const keys = spec.keys
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]
      if (container[k] !== undefined) return container[k]
    }
    const lowerSet = spec.lowerSet
    for (const ok in container) {
      if (Object.prototype.hasOwnProperty.call(container, ok) && lowerSet.has(ok.toLowerCase()) && container[ok] !== undefined) {
        return container[ok]
      }
    }
    if (idx >= 0 && container[idx] !== undefined) {
      return container[idx]
    }
  }
  return undefined
}

function canonicalAxisName(rawAxis) {
  if (typeof rawAxis === 'number' && Number.isFinite(rawAxis)) {
    switch (rawAxis) {
      case 0: return 'lx'
      case 1: return 'ly'
      case 2: return 'rx'
      case 3: return 'ry'
      case 4: return 'lt'
      case 5: return 'rt'
      default: return ''
    }
  }
  if (typeof rawAxis !== 'string') return ''
  const clean = rawAxis.trim().toLowerCase()
  switch (clean) {
    case 'leftstickx':
    case 'left_stick_x':
    case 'leftx':
    case 'lx':
      return 'lx'
    case 'leftsticky':
    case 'left_stick_y':
    case 'lefty':
    case 'ly':
      return 'ly'
    case 'rightstickx':
    case 'right_stick_x':
    case 'rightx':
    case 'rx':
      return 'rx'
    case 'rightsticky':
    case 'right_stick_y':
    case 'righty':
    case 'ry':
      return 'ry'
    case 'lefttrigger':
    case 'left_trigger':
    case 'triggerleft':
    case 'trigger_left':
    case 'axis4':
    case 'lt':
    case 'l2':
      return 'lt'
    case 'righttrigger':
    case 'right_trigger':
    case 'triggerright':
    case 'trigger_right':
    case 'axis5':
    case 'rt':
    case 'r2':
      return 'rt'
    default:
      return ''
  }
}

function readControllerButtonLive(buttonsObj, canonId) {
  if (!buttonsObj) return false
  const spec = BUTTON_KEY_SPECS[canonId]
  if (!spec) return false
  return Boolean(readNamedOrIndexed(buttonsObj, spec))
}

export class ControllerManager {
  constructor({ sdl = null, onDisconnect = null } = {}) {
    this.sdl = sdl
    this.onDisconnect = typeof onDisconnect === 'function' ? onDisconnect : null

    this._initialized = false
    this._activeDevice = null
    this._activeInstance = null
    this._deviceName = ''
    this._disposed = false

    this._heldInputs = new Set()
    this._nextHeldInputs = new Set()
    this._justPressedInputs = new Set()
    this._justReleasedInputs = new Set()
    this._suppressedUntilRelease = new Set()
    this._pendingTaps = new Set()
    this._eventButtonsDown = new Set()
    this._leftStickScratch = { x: 0, y: 0, magnitude: 0 }
    this._rightStickDeadScratch = { x: 0, y: 0, magnitude: 0 }
    this._rightStickScratch = { x: 0, y: 0 }
    this._eventAxesRaw = {
      lx: null,
      ly: null,
      rx: null,
      ry: null,
      lt: null,
      rt: null,
    }
    this._axisEventDirty = {
      lx: false,
      ly: false,
      rx: false,
      ry: false,
      lt: false,
      rt: false,
    }
    this._lastLiveAxesRaw = {
      lx: null,
      ly: null,
      rx: null,
      ry: null,
      lt: null,
      rt: null,
    }
    this._triggerStates = {
      lt: { pressed: false, value: 0 },
      rt: { pressed: false, value: 0 },
    }

    this._moveX = 0
    this._moveY = 0
    this._lookYawDelta = 0
    this._lookPitchDelta = 0
    this._anyActivity = false
    this._rebindWaitNeutral = false
    this._reopenTimer = null

    this._onDeviceAdd = (ev) => {
      const dev = ev?.device || ev
      if (!dev) return
      if (!this._activeInstance) {
        this._openDevice(dev)
      }
    }

    this._onDeviceRemove = (ev) => {
      const dev = ev?.device || ev
      const removedId = dev?.id ?? dev
      if (this._activeDevice && (dev === this._activeDevice || (removedId != null && removedId === this._activeDevice.id))) {
        this._closeActive({ notify: true, skipInstanceClose: true })
        this._scheduleTryOpenAvailable()
      }
    }
  }

  _scheduleTryOpenAvailable() {
    if (this._disposed || this._reopenTimer) return
    this._reopenTimer = setImmediate(() => {
      this._reopenTimer = null
      if (!this._disposed && !this._activeInstance) {
        this._tryOpenAvailable()
      }
    })
  }

  init() {
    if (this._initialized || this._disposed) return
    this._initialized = true
    const ctrlApi = this.sdl?.controller
    if (!ctrlApi) return
    try {
      if (typeof ctrlApi.addMappings === 'function' && !ctrlApi.addMappings[ADD_MAPPINGS_GUARDED]) {
        const origAddMappings = ctrlApi.addMappings.bind(ctrlApi)
        const wrappedAddMappings = (mappings, ...rest) => {
          const clean = Array.isArray(mappings)
            ? mappings.map((m) => (typeof m === 'string' ? stripSdlControllerCrc(m) : m))
            : (typeof mappings === 'string' ? stripSdlControllerCrc(mappings) : mappings)
          return origAddMappings(clean, ...rest)
        }
        wrappedAddMappings[ADD_MAPPINGS_GUARDED] = true
        ctrlApi.addMappings = wrappedAddMappings
      }
      if (typeof ctrlApi.on === 'function') {
        ctrlApi.on('deviceAdd', this._onDeviceAdd)
        ctrlApi.on('deviceRemove', this._onDeviceRemove)
      }
      this._tryOpenAvailable()
    } catch {
      // Controller enumeration may be unavailable in headless environments
    }
  }

  _tryOpenAvailable() {
    const ctrlApi = this.sdl?.controller
    if (!ctrlApi || this._activeInstance) return false
    const devices = Array.isArray(ctrlApi.devices) ? ctrlApi.devices : []
    for (let i = 0; i < devices.length; i++) {
      if (this._openDevice(devices[i])) return true
    }
    return false
  }

  _installSafeInstanceClose(instance) {
    if (!instance || typeof instance !== 'object') return
    const proto = Object.getPrototypeOf(instance)
    if (proto && proto !== Object.prototype && typeof proto.close === 'function' && !proto.close[SAFE_CLOSE_GUARDED]) {
      const origProtoClose = proto.close
      const guardedProtoClose = function safeControllerInstanceClose(...args) {
        if (this.closed) return
        try {
          return origProtoClose.apply(this, args)
        } catch (err) {
          try {
            if (!this.closed && '_closed' in this) this._closed = true
          } catch {}
          if (err instanceof TypeError && /reading 'delete'|Cannot read propert/i.test(String(err.message || ''))) {
            return
          }
          throw err
        }
      }
      guardedProtoClose[SAFE_CLOSE_GUARDED] = true
      proto.close = guardedProtoClose
    } else if (typeof instance.close === 'function' && !instance.close[SAFE_CLOSE_GUARDED]) {
      const origInstClose = instance.close
      const guardedInstClose = function safeControllerClose(...args) {
        if (this.closed) return
        try {
          return origInstClose.apply(this, args)
        } catch (err) {
          try {
            if (!this.closed && '_closed' in this) this._closed = true
          } catch {}
          if (err instanceof TypeError && /reading 'delete'|Cannot read propert/i.test(String(err.message || ''))) {
            return
          }
          throw err
        }
      }
      guardedInstClose[SAFE_CLOSE_GUARDED] = true
      instance.close = guardedInstClose
    }
  }

  _openDevice(device) {
    const ctrlApi = this.sdl?.controller
    if (!ctrlApi || !device || typeof ctrlApi.openDevice !== 'function') return false
    try {
      const instance = ctrlApi.openDevice(device)
      if (!instance) return false
      this._installSafeInstanceClose(instance)
      this._closeActive({ notify: false })
      this._activeDevice = device
      this._activeInstance = instance
      this._deviceName = String(device.name || instance.name || 'GAMEPAD').toUpperCase().trim() || 'GAMEPAD'
      this._resetTrackers()

      const onAxis = (ev) => {
        if (this._activeInstance !== instance) return
        const canonAxis = canonicalAxisName(ev?.axis)
        if (!canonAxis) return
        const rawVal = ev?.value
        this._eventAxesRaw[canonAxis] = rawVal
        this._axisEventDirty[canonAxis] = true
        if (canonAxis === 'lt' || canonAxis === 'rt') {
          const threshold = this._heldInputs.has(canonAxis) ? TRIGGER_RELEASE_THRESHOLD : TRIGGER_PRESS_THRESHOLD
          const pressedNow = isTriggerPressedRaw(rawVal, threshold)
          if (pressedNow && !this._heldInputs.has(canonAxis)) {
            this._pendingTaps.add(canonAxis)
          } else if (!pressedNow) {
            this._eventButtonsDown.delete(canonAxis)
          }
        }
      }

      const onBtnDown = (ev) => {
        if (this._activeInstance !== instance) return
        const canonBtn = normalizeControllerInput(ev?.button)
        if (!canonBtn) return
        this._eventButtonsDown.add(canonBtn)
        if (!this._heldInputs.has(canonBtn)) {
          this._pendingTaps.add(canonBtn)
        }
      }

      const onBtnUp = (ev) => {
        if (this._activeInstance !== instance) return
        const canonBtn = normalizeControllerInput(ev?.button)
        if (!canonBtn) return
        this._eventButtonsDown.delete(canonBtn)
      }

      const onClose = () => {
        if (this._activeInstance !== instance) return
        this._closeActive({ notify: true, skipInstanceClose: true })
        this._scheduleTryOpenAvailable()
      }

      this._boundListeners = { instance, onAxis, onBtnDown, onBtnUp, onClose }
      if (typeof instance.on === 'function') {
        instance.on('axisMotion', onAxis)
        instance.on('buttonDown', onBtnDown)
        instance.on('buttonUp', onBtnUp)
        instance.on('close', onClose)
      }

      return true
    } catch {
      return false
    }
  }

  _resetTrackers() {
    this._heldInputs.clear()
    this._justPressedInputs.clear()
    this._justReleasedInputs.clear()
    this._suppressedUntilRelease.clear()
    this._pendingTaps.clear()
    this._eventButtonsDown.clear()
    this._eventAxesRaw = { lx: null, ly: null, rx: null, ry: null, lt: null, rt: null }
    this._axisEventDirty = { lx: false, ly: false, rx: false, ry: false, lt: false, rt: false }
    this._lastLiveAxesRaw = { lx: null, ly: null, rx: null, ry: null, lt: null, rt: null }
    this._triggerStates = {
      lt: { pressed: false, value: 0 },
      rt: { pressed: false, value: 0 },
    }
    this._moveX = 0
    this._moveY = 0
    this._lookYawDelta = 0
    this._lookPitchDelta = 0
    this._anyActivity = false
  }

  _closeActive({ notify = false, skipInstanceClose = false } = {}) {
    const hadHeld = this._heldInputs.size > 0
    if (this._boundListeners) {
      const { instance, onAxis, onBtnDown, onBtnUp, onClose } = this._boundListeners
      try {
        instance?.off?.('axisMotion', onAxis)
        instance?.off?.('buttonDown', onBtnDown)
        instance?.off?.('buttonUp', onBtnUp)
        instance?.off?.('close', onClose)
        instance?.removeListener?.('axisMotion', onAxis)
        instance?.removeListener?.('buttonDown', onBtnDown)
        instance?.removeListener?.('buttonUp', onBtnUp)
        instance?.removeListener?.('close', onClose)
      } catch {
        // Ignore cleanup errors
      }
      this._boundListeners = null
    }
    const inst = this._activeInstance
    this._activeInstance = null
    this._activeDevice = null
    this._deviceName = ''
    if (!skipInstanceClose && inst && typeof inst.close === 'function') {
      try {
        if (!inst.closed) inst.close()
      } catch {
        // Ignore close errors
      }
    }
    this._resetTrackers()
    if (notify && this.onDisconnect) {
      try {
        this.onDisconnect({ hadHeld })
      } catch {
        // Ignore disconnect callback errors
      }
    }
  }

  dispose() {
    if (this._disposed) return
    this._disposed = true
    if (this._reopenTimer) {
      clearImmediate(this._reopenTimer)
      this._reopenTimer = null
    }
    const ctrlApi = this.sdl?.controller
    try {
      ctrlApi?.off?.('deviceAdd', this._onDeviceAdd)
      ctrlApi?.off?.('deviceRemove', this._onDeviceRemove)
      ctrlApi?.removeListener?.('deviceAdd', this._onDeviceAdd)
      ctrlApi?.removeListener?.('deviceRemove', this._onDeviceRemove)
    } catch {
      // Ignore cleanup errors
    }
    this._closeActive({ notify: false })
  }

  isConnected() {
    return Boolean(this._activeInstance && !this._activeInstance.closed)
  }

  getDeviceName() {
    return this._deviceName
  }

  releaseAll() {
    this._justPressedInputs.clear()
    this._justReleasedInputs.clear()
    const prevHeld = this._heldInputs
    this._heldInputs = this._justReleasedInputs
    this._justReleasedInputs = prevHeld
    this._heldInputs.clear()
    this._suppressedUntilRelease.clear()
    this._pendingTaps.clear()
    this._eventButtonsDown.clear()
    this._eventAxesRaw.lt = null
    this._eventAxesRaw.rt = null
    this._axisEventDirty.lt = false
    this._axisEventDirty.rt = false
    this._lastLiveAxesRaw.lt = null
    this._lastLiveAxesRaw.rt = null
    this._triggerStates.lt.pressed = false
    this._triggerStates.lt.value = 0
    this._triggerStates.rt.pressed = false
    this._triggerStates.rt.value = 0
    this._moveX = 0
    this._moveY = 0
    this._lookYawDelta = 0
    this._lookPitchDelta = 0
  }

  suppressHeldUntilRelease() {
    for (const id of this._heldInputs) {
      this._suppressedUntilRelease.add(id)
    }
    for (const id of this._justPressedInputs) {
      this._suppressedUntilRelease.add(id)
    }
    this._justPressedInputs.clear()
    this._justReleasedInputs.clear()
    this._pendingTaps.clear()
  }

  startRebindWaitNeutral() {
    this._rebindWaitNeutral = this._heldInputs.size > 0
  }

  cancelRebindWait() {
    this._rebindWaitNeutral = false
  }

  _readAxis(canonAxis, spec) {
    const axes = this._activeInstance?.axes
    const rawLive = readNamedOrIndexed(axes, spec)
    const hasLive = rawLive !== undefined && rawLive !== null && Number.isFinite(Number(rawLive))
    const evRaw = this._eventAxesRaw[canonAxis]
    const hasEv = evRaw !== null && evRaw !== undefined && Number.isFinite(Number(evRaw))

    if (hasLive) {
      const liveVal = Number(rawLive)
      const prevLive = this._lastLiveAxesRaw[canonAxis]
      if (this._axisEventDirty[canonAxis] && hasEv) {
        const evVal = Number(evRaw)
        if ((prevLive === null || liveVal === prevLive) && evVal !== liveVal) {
          if (prevLive === null) this._lastLiveAxesRaw[canonAxis] = liveVal
          return evVal
        }
        this._axisEventDirty[canonAxis] = false
      }
      this._lastLiveAxesRaw[canonAxis] = liveVal
      return liveVal
    }

    this._axisEventDirty[canonAxis] = false
    if (hasEv) {
      return Number(evRaw)
    }
    return undefined
  }

  _evaluateTriggerPressed(canonTrigger, spec) {
    const state = this._triggerStates[canonTrigger]
    const raw = this._readAxis(canonTrigger, spec)
    const wasHeld = this._heldInputs.has(canonTrigger)
    const threshold = wasHeld ? TRIGGER_RELEASE_THRESHOLD : TRIGGER_PRESS_THRESHOLD

    if (raw !== undefined) {
      const pressed = isTriggerPressedRaw(raw, threshold) || (!wasHeld && this._pendingTaps.has(canonTrigger))
      state.pressed = pressed
      state.value = pressed ? 1 : 0
      return pressed
    }

    const liveBtn = Boolean(readNamedOrIndexed(this._activeInstance?.buttons, spec))
    if (liveBtn || this._eventButtonsDown.has(canonTrigger) || (!wasHeld && this._pendingTaps.has(canonTrigger))) {
      state.pressed = true
      state.value = 1
      return true
    }

    state.pressed = false
    state.value = 0
    return false
  }

  update(dt, settings = null) {
    this._justPressedInputs.clear()
    this._justReleasedInputs.clear()
    this._moveX = 0
    this._moveY = 0
    this._lookYawDelta = 0
    this._lookPitchDelta = 0
    this._anyActivity = false

    const inst = this._activeInstance
    if (!inst || inst.closed) {
      if (inst?.closed) {
        this._closeActive({ notify: true, skipInstanceClose: true })
        this._tryOpenAvailable()
      }
      return
    }

    const deadzone = settings?.controllerDeadzone ?? 0.18
    const sens = settings?.controllerSensitivity ?? 1.0
    const invertY = Boolean(settings?.invertY)

    // 1. Read analog thumbsticks with radial deadzone + look response curve
    const rawLx = normalizeAxisValue(this._readAxis('lx', AXIS_KEY_SPECS.lx) ?? 0)
    const rawLy = normalizeAxisValue(this._readAxis('ly', AXIS_KEY_SPECS.ly) ?? 0)
    const rawRx = normalizeAxisValue(this._readAxis('rx', AXIS_KEY_SPECS.rx) ?? 0)
    const rawRy = normalizeAxisValue(this._readAxis('ry', AXIS_KEY_SPECS.ry) ?? 0)

    const leftStick = writeRadialDeadzone(rawLx, rawLy, deadzone, this._leftStickScratch)
    const rightStickDead = writeRadialDeadzone(rawRx, rawRy, deadzone, this._rightStickDeadScratch)
    const rightStick = writeResponseCurve(rightStickDead.x, rightStickDead.y, STICK_CURVE_EXPONENT, this._rightStickScratch)

    this._moveX = leftStick.x
    this._moveY = leftStick.y

    const safeDt = Math.max(0, Math.min(0.05, Number(dt) || 0))
    const lookSpeed = STICK_LOOK_BASE_DEG_PER_SEC * sens * safeDt
    this._lookYawDelta = rightStick.x * lookSpeed
    // Pitch: stick up (negative Y) looks up (positive pitch unless invertY)
    this._lookPitchDelta = (invertY ? 1 : -1) * rightStick.y * lookSpeed

    if (leftStick.magnitude > 0.01 || rightStickDead.magnitude > 0.01) {
      this._anyActivity = true
    }

    // 2. Sample all digital buttons + binary 2-state triggers
    const nextHeld = this._nextHeldInputs
    nextHeld.clear()
    const liveButtons = inst.buttons

    for (let i = 0; i < CONTROLLER_INPUT_IDS.length; i++) {
      const id = CONTROLLER_INPUT_IDS[i]
      if (id === 'lt') {
        if (this._evaluateTriggerPressed('lt', AXIS_KEY_SPECS.lt)) {
          nextHeld.add('lt')
        }
      } else if (id === 'rt') {
        if (this._evaluateTriggerPressed('rt', AXIS_KEY_SPECS.rt)) {
          nextHeld.add('rt')
        }
      } else {
        const liveDown = liveButtons !== undefined && liveButtons !== null
          ? readControllerButtonLive(liveButtons, id)
          : this._eventButtonsDown.has(id)
        const wasHeld = this._heldInputs.has(id)
        if (liveDown || (!wasHeld && this._pendingTaps.has(id))) {
          nextHeld.add(id)
        }
      }
    }

    // 3. Compute strict rising & falling edge transitions (suppressing inputs held across UI switches)
    for (const id of nextHeld) {
      if (!this._heldInputs.has(id) && !this._suppressedUntilRelease.has(id)) {
        this._justPressedInputs.add(id)
        this._anyActivity = true
      }
    }
    for (const id of this._heldInputs) {
      if (!nextHeld.has(id) && !this._suppressedUntilRelease.has(id)) {
        this._justReleasedInputs.add(id)
      }
    }
    for (const id of this._suppressedUntilRelease) {
      if (!nextHeld.has(id)) {
        this._suppressedUntilRelease.delete(id)
      }
    }

    this._nextHeldInputs = this._heldInputs
    this._heldInputs = nextHeld
    this._pendingTaps.clear()

    if (this._rebindWaitNeutral && this._heldInputs.size === 0) {
      this._rebindWaitNeutral = false
    }
  }

  getMoveAxes() {
    return { x: this._moveX, y: this._moveY }
  }

  getLookDelta() {
    return { yawDelta: this._lookYawDelta, pitchDelta: this._lookPitchDelta }
  }

  getTriggerValues() {
    return {
      lt: this._triggerStates.lt.value,
      rt: this._triggerStates.rt.value,
    }
  }

  hasAnyActivity() {
    return this._anyActivity || this._heldInputs.size > 0
  }

  hasAnyJustPressed() {
    for (const id of this._justPressedInputs) {
      if (!this._suppressedUntilRelease.has(id)) return true
    }
    return false
  }

  isPressed(inputId) {
    const norm = normalizeControllerInput(inputId)
    return Boolean(norm && this._heldInputs.has(norm) && !this._suppressedUntilRelease.has(norm))
  }

  isJustPressed(inputId) {
    const norm = normalizeControllerInput(inputId)
    return Boolean(norm && this._justPressedInputs.has(norm) && !this._suppressedUntilRelease.has(norm))
  }

  isJustReleased(inputId) {
    const norm = normalizeControllerInput(inputId)
    return Boolean(norm && this._justReleasedInputs.has(norm) && !this._suppressedUntilRelease.has(norm))
  }

  isActionPressed(action, settings) {
    const bound = getControllerBinding(settings, action) || DEFAULT_CONTROLLER_BINDINGS[action]
    return Boolean(bound && this._heldInputs.has(bound) && !this._suppressedUntilRelease.has(bound))
  }

  isActionJustPressed(action, settings) {
    const bound = getControllerBinding(settings, action) || DEFAULT_CONTROLLER_BINDINGS[action]
    return Boolean(bound && this._justPressedInputs.has(bound) && !this._suppressedUntilRelease.has(bound))
  }

  isActionJustReleased(action, settings) {
    const bound = getControllerBinding(settings, action) || DEFAULT_CONTROLLER_BINDINGS[action]
    return Boolean(bound && this._justReleasedInputs.has(bound) && !this._suppressedUntilRelease.has(bound))
  }

  consumeRebindInput() {
    if (this._rebindWaitNeutral) return null
    for (let i = 0; i < CONTROLLER_INPUT_IDS.length; i++) {
      const id = CONTROLLER_INPUT_IDS[i]
      if (this._justPressedInputs.has(id)) {
        return id
      }
    }
    return null
  }
}
