import {
  ensureAudioContext,
  getActiveCanvas,
  isPointerLockSuppressed,
  registerResizeHook,
  unlockAudioContext,
} from '../bridge';
import { detectTouchDevice } from '../globals';

type EventHandler = (...args: unknown[]) => void;

const KEY_CODE_MAP: Record<string, string> = {
  Space: 'space',
  Escape: 'escape',
  Enter: 'return',
  NumpadEnter: 'return',
  Backspace: 'backspace',
  Tab: 'tab',
  CapsLock: 'capslock',
  ShiftLeft: 'shift',
  ShiftRight: 'shift',
  ControlLeft: 'ctrl',
  ControlRight: 'ctrl',
  AltLeft: 'alt',
  AltRight: 'alt',
  MetaLeft: 'meta',
  MetaRight: 'meta',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Delete: 'delete',
  Insert: 'insert',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
};

function mapBrowserKey(e: KeyboardEvent): string {
  if (KEY_CODE_MAP[e.code]) return KEY_CODE_MAP[e.code];
  if (e.code.startsWith('Key') && e.code.length === 4) {
    return e.code.slice(3).toLowerCase();
  }
  if (e.code.startsWith('Digit') && e.code.length === 6) {
    return e.code.slice(5);
  }
  if (e.code.startsWith('F') && e.code.length <= 3) {
    return e.code.toLowerCase();
  }
  const k = e.key || '';
  if (k === ' ') return 'space';
  if (k === 'Enter') return 'return';
  if (k === 'ArrowUp') return 'up';
  if (k === 'ArrowDown') return 'down';
  if (k === 'ArrowLeft') return 'left';
  if (k === 'ArrowRight') return 'right';
  if (k === 'Control') return 'ctrl';
  if (k === 'Shift') return 'shift';
  if (k === 'Alt') return 'alt';
  return k.toLowerCase();
}

function mapMouseButton(btn: number): number {
  if (btn === 0) return 1; // left
  if (btn === 1) return 2; // middle
  if (btn === 2) return 3; // right
  return btn + 1;
}

class BrowserAudioDevice {
  name = 'Web Audio Output';
  frequency: number;
  channels = 2;
  format = 'f32sys';
  bytesPerSample = 4;
  preferredTargetQueuedFrames = 8192;
  maxChunksPerUpdate = 8;
  playing = false;

  private ctx: AudioContext;
  private node: ScriptProcessorNode | null = null;
  private ringCap = 65536; // stereo frames
  private ringL: Float32Array;
  private ringR: Float32Array;
  private readPos = 0;
  private writePos = 0;
  private buffered = 0;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.frequency = ctx.sampleRate || 44100;
    this.ringL = new Float32Array(this.ringCap);
    this.ringR = new Float32Array(this.ringCap);
    this._setupNode();
  }

  private _setupNode(): void {
    try {
      const proc = this.ctx.createScriptProcessor(1024, 0, 2);
      proc.onaudioprocess = (ev) => {
        const outL = ev.outputBuffer.getChannelData(0);
        const outR = ev.outputBuffer.getChannelData(1);
        const n = outL.length;
        for (let i = 0; i < n; i++) {
          if (this.buffered > 0) {
            outL[i] = this.ringL[this.readPos];
            outR[i] = this.ringR[this.readPos];
            this.readPos = (this.readPos + 1) % this.ringCap;
            this.buffered--;
          } else {
            outL[i] = 0;
            outR[i] = 0;
          }
        }
      };
      proc.connect(this.ctx.destination);
      this.node = proc;
      this.playing = this.ctx.state === 'running';
    } catch {
      this.node = null;
    }
  }

  get queued(): number {
    return this.buffered * this.channels * this.bytesPerSample;
  }

  enqueueFloat32Stereo(interleaved: Float32Array, frames: number): void {
    const count = Math.min(frames, Math.floor(interleaved.length / 2), this.ringCap - this.buffered);
    for (let i = 0; i < count; i++) {
      this.ringL[this.writePos] = interleaved[i * 2];
      this.ringR[this.writePos] = interleaved[i * 2 + 1];
      this.writePos = (this.writePos + 1) % this.ringCap;
      this.buffered++;
    }
  }

  enqueue(buf: Uint8Array): void {
    const view = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    this.enqueueFloat32Stereo(view, Math.floor(view.length / 2));
  }

  clearQueue(): void {
    this.readPos = 0;
    this.writePos = 0;
    this.buffered = 0;
  }

  play(): void {
    unlockAudioContext();
    this.playing = true;
  }

  pause(): void {
    this.playing = false;
  }

  close(): void {
    this.clearQueue();
    this.playing = false;
    if (this.node) {
      try {
        this.node.disconnect();
      } catch {
        // ignore
      }
      this.node = null;
    }
  }
}

class BrowserWindow {
  x = 0;
  y = 0;
  width = 1280;
  height = 720;
  pixelWidth = 1280;
  pixelHeight = 720;
  native = null;
  destroyed = false;

  private canvas: HTMLCanvasElement;
  private renderScale = 1.0;
  private listeners = new Map<string, Set<EventHandler>>();
  private relativeMouseMode = false;
  private cleanupFns: Array<() => void> = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this._syncSize(false);
    this._bindEvents();
  }

  private _syncSize(emit = true): void {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.floor(rect.width || window.innerWidth || 1280));
    const cssH = Math.max(1, Math.floor(rect.height || window.innerHeight || 720));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const scale = Math.max(0.5, Math.min(1.5, this.renderScale || 1.0));
    const pxW = Math.max(1, Math.floor(cssW * dpr * scale));
    const pxH = Math.max(1, Math.floor(cssH * dpr * scale));

    const changed = cssW !== this.width || cssH !== this.height || pxW !== this.pixelWidth || pxH !== this.pixelHeight;
    this.width = cssW;
    this.height = cssH;
    this.pixelWidth = pxW;
    this.pixelHeight = pxH;
    if (this.canvas.width !== pxW) this.canvas.width = pxW;
    if (this.canvas.height !== pxH) this.canvas.height = pxH;

    if (emit && changed) {
      this.emit('resize', { width: cssW, height: cssH, pixelWidth: pxW, pixelHeight: pxH });
    }
  }

  setRenderScale(scale: number): void {
    const next = Number(scale);
    if (!Number.isFinite(next)) return;
    this.renderScale = Math.max(0.5, Math.min(1.25, next));
    this._syncSize(true);
  }

  setRelativeMouseMode(enabled: boolean): void {
    this.relativeMouseMode = Boolean(enabled);
    if (detectTouchDevice()) return;
    if (this.relativeMouseMode) {
      if (isPointerLockSuppressed()) return;
      try {
        if (document.pointerLockElement !== this.canvas && typeof this.canvas.requestPointerLock === 'function') {
          const maybePromise = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
          maybePromise?.catch?.(() => {});
        }
      } catch {
        // ignore pointer lock rejections
      }
    } else if (document.pointerLockElement === this.canvas) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }
  }

  setMousePosition(_x: number, _y: number): void {
    // Browsers disallow warping cursor directly; pointer lock handles relative deltas.
  }

  setIcon(): void {}
  show(): void {}
  focus(): void {
    try {
      this.canvas.focus?.();
    } catch {
      // ignore
    }
  }

  on(eventName: string, handler: EventHandler): this {
    let set = this.listeners.get(eventName);
    if (!set) {
      set = new Set();
      this.listeners.set(eventName, set);
    }
    set.add(handler);
    return this;
  }

  off(eventName: string, handler: EventHandler): this {
    this.listeners.get(eventName)?.delete(handler);
    return this;
  }

  emit(eventName: string, payload?: unknown): void {
    const set = this.listeners.get(eventName);
    if (!set) return;
    for (const fn of set) {
      fn(payload);
    }
  }

  private _bindEvents(): void {
    const on = <K extends keyof WindowEventMap>(target: Window | Document | HTMLCanvasElement, evt: K | string, fn: (e: Event) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(evt, fn as EventListener, opts);
      this.cleanupFns.push(() => target.removeEventListener(evt, fn as EventListener, opts));
    };

    const getCanvasCoords = (clientX: number, clientY: number) => {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: clientX - rect.left,
        y: clientY - rect.top,
      };
    };

    on(window, 'resize', () => this._syncSize(true));
    this.cleanupFns.push(registerResizeHook(() => this._syncSize(true)));

    on(window, 'focus', () => this.emit('focus'));
    on(window, 'blur', () => this.emit('blur'));

    on(window, 'keydown', (raw) => {
      const e = raw as KeyboardEvent;
      // Ignore keyboard when user is typing in a DOM modal input if any
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      unlockAudioContext();
      const key = mapBrowserKey(e);
      if (['space', 'up', 'down', 'left', 'right', 'tab', 'backspace'].includes(key)) {
        e.preventDefault();
      }
      this.emit('keyDown', {
        key,
        rawKey: e.key,
        code: e.code,
        repeat: e.repeat,
        shift: e.shiftKey,
        ctrl: e.ctrlKey,
        alt: e.altKey,
        super: e.metaKey,
      });
    });

    on(window, 'keyup', (raw) => {
      const e = raw as KeyboardEvent;
      const key = mapBrowserKey(e);
      this.emit('keyUp', {
        key,
        rawKey: e.key,
        code: e.code,
        shift: e.shiftKey,
        ctrl: e.ctrlKey,
        alt: e.altKey,
        super: e.metaKey,
      });
    });

    on(this.canvas, 'contextmenu', (e) => e.preventDefault());

    on(this.canvas, 'mousedown', (raw) => {
      const e = raw as MouseEvent;
      unlockAudioContext();
      const { x, y } = getCanvasCoords(e.clientX, e.clientY);
      if (this.relativeMouseMode && !isPointerLockSuppressed() && document.pointerLockElement !== this.canvas) {
        try {
          const maybePromise = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
          maybePromise?.catch?.(() => {});
        } catch {
          // ignore
        }
      }
      this.emit('mouseButtonDown', {
        button: mapMouseButton(e.button),
        x,
        y,
        shift: e.shiftKey,
        ctrl: e.ctrlKey,
        alt: e.altKey,
      });
    });

    on(window, 'mouseup', (raw) => {
      const e = raw as MouseEvent;
      const { x, y } = getCanvasCoords(e.clientX, e.clientY);
      this.emit('mouseButtonUp', {
        button: mapMouseButton(e.button),
        x,
        y,
      });
    });

    on(window, 'mousemove', (raw) => {
      const e = raw as MouseEvent;
      const locked = document.pointerLockElement === this.canvas;
      const { x, y } = getCanvasCoords(e.clientX, e.clientY);
      this.emit('mouseMove', {
        x,
        y,
        xrel: locked ? e.movementX : undefined,
        yrel: locked ? e.movementY : undefined,
        dx: locked ? e.movementX : undefined,
        dy: locked ? e.movementY : undefined,
      });
    });

    on(this.canvas, 'wheel', (raw) => {
      const e = raw as WheelEvent;
      e.preventDefault();
      this.emit('mouseWheel', {
        dx: -Math.sign(e.deltaX),
        dy: e.deltaY === 0 ? 0 : e.deltaY > 0 ? -1 : 1,
        wheelY: e.deltaY === 0 ? 0 : e.deltaY > 0 ? -1 : 1,
      });
    }, { passive: false });

    on(this.canvas, 'touchstart', (raw) => {
      const e = raw as TouchEvent;
      e.preventDefault();
      unlockAudioContext();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const { x, y } = getCanvasCoords(t.clientX, t.clientY);
        this.emit('fingerDown', { fingerId: t.identifier, touchId: t.identifier, x, y });
      }
    }, { passive: false });

    on(this.canvas, 'touchmove', (raw) => {
      const e = raw as TouchEvent;
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const { x, y } = getCanvasCoords(t.clientX, t.clientY);
        this.emit('fingerMove', { fingerId: t.identifier, touchId: t.identifier, x, y });
      }
    }, { passive: false });

    on(this.canvas, 'touchend', (raw) => {
      const e = raw as TouchEvent;
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const { x, y } = getCanvasCoords(t.clientX, t.clientY);
        this.emit('fingerUp', { fingerId: t.identifier, touchId: t.identifier, x, y });
      }
    }, { passive: false });

    on(this.canvas, 'touchcancel', (raw) => {
      const e = raw as TouchEvent;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const { x, y } = getCanvasCoords(t.clientX, t.clientY);
        this.emit('fingerUp', { fingerId: t.identifier, touchId: t.identifier, x, y });
      }
    });

    on(document, 'pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (!locked && this.relativeMouseMode) {
        // User pressed Escape to release pointer lock — notify engine cleanly
        this.emit('keyDown', { key: 'escape', rawKey: 'Escape', code: 'Escape', repeat: false });
        this.emit('keyUp', { key: 'escape', rawKey: 'Escape', code: 'Escape' });
      }
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const fn of this.cleanupFns) fn();
    this.cleanupFns.length = 0;
  }
}

const sdl = {
  isTouchDevice: detectTouchDevice(),
  video: {
    createWindow(_opts?: unknown): BrowserWindow {
      const canvas = getActiveCanvas();
      if (!canvas) {
        throw new Error('Cannot initialize game window: canvas not mounted.');
      }
      return new BrowserWindow(canvas);
    },
  },
  mouse: {
    capture(_on: boolean) {},
    setRelativeMouseMode(_on: boolean) {},
    showCursor() {
      const canvas = getActiveCanvas();
      if (canvas) canvas.style.cursor = 'default';
    },
    hideCursor() {
      const canvas = getActiveCanvas();
      if (canvas) canvas.style.cursor = 'none';
    },
    show(visible: boolean) {
      const canvas = getActiveCanvas();
      if (canvas) canvas.style.cursor = visible ? 'default' : 'none';
    },
    setCursor(name: string) {
      const canvas = getActiveCanvas();
      if (canvas) canvas.style.cursor = name === 'none' ? 'none' : 'default';
    },
    setPosition() {},
  },
  audio: {
    devices: [{ name: 'Web Audio Output', type: 'playback' }],
    bytesPerSample(fmt: string) {
      if (String(fmt).includes('16')) return 2;
      if (String(fmt).includes('8')) return 1;
      return 4;
    },
    openDevice(_dev: unknown, _opts?: unknown) {
      const ctx = ensureAudioContext();
      if (!ctx) return null;
      return new BrowserAudioDevice(ctx);
    },
  },
  controller: {
    devices: [] as unknown[],
    on() {},
    off() {},
    addMappings() {},
    openDevice() {
      return null;
    },
  },
};

export default sdl;
