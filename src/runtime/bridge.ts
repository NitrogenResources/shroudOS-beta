// Shared runtime bridge connecting the React PWA shell with the browser SDL/GL shims.

export type ContextHealthListener = (lost: boolean) => void;
export type ResizeCallback = () => void;

const contextListeners = new Set<ContextHealthListener>();
const resizeHooks = new Set<ResizeCallback>();

let activeCanvas: HTMLCanvasElement | null = null;
let sharedAudioContext: AudioContext | null = null;
let isContextLost = false;
let shouldSuppressPointerLock = false;

export function setActiveCanvas(canvas: HTMLCanvasElement | null): void {
  activeCanvas = canvas;
}

export function getActiveCanvas(): HTMLCanvasElement | null {
  return activeCanvas;
}

export function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!sharedAudioContext) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      sharedAudioContext = new AudioCtx({ latencyHint: 'interactive' });
    } catch {
      try {
        sharedAudioContext = new AudioCtx();
      } catch {
        return null;
      }
    }
  }
  return sharedAudioContext;
}

export function unlockAudioContext(): void {
  const ctx = ensureAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function notifyWebGLContextLost(lost: boolean): void {
  isContextLost = lost;
  for (const fn of contextListeners) fn(lost);
}

export function subscribeWebGLContext(fn: ContextHealthListener): () => void {
  contextListeners.add(fn);
  fn(isContextLost);
  return () => {
    contextListeners.delete(fn);
  };
}

export function registerResizeHook(fn: ResizeCallback): () => void {
  resizeHooks.add(fn);
  return () => {
    resizeHooks.delete(fn);
  };
}

export function triggerGameResize(): void {
  for (const fn of resizeHooks) fn();
}

export function setPointerLockSuppressed(suppressed: boolean): void {
  shouldSuppressPointerLock = suppressed;
  if (suppressed && typeof document !== 'undefined' && document.pointerLockElement) {
    try {
      document.exitPointerLock?.();
    } catch {
      // ignore
    }
  }
}

export function isPointerLockSuppressed(): boolean {
  return shouldSuppressPointerLock;
}
