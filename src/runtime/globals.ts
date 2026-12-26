// Installs lightweight Node-compatible globals required by the shroudOS engine in browsers.

export type BufferLike = Uint8Array & {
  toString(encoding?: string, start?: number, end?: number): string;
  write(str: string, offset?: number, length?: number, encoding?: string): number;
  copy(target: Uint8Array, targetStart?: number, sourceStart?: number, sourceEnd?: number): number;
  equals(other: Uint8Array): boolean;
  readUInt8(offset?: number): number;
  readInt8(offset?: number): number;
  readUInt16LE(offset?: number): number;
  readUInt16BE(offset?: number): number;
  readInt16LE(offset?: number): number;
  readUInt32LE(offset?: number): number;
  readUInt32BE(offset?: number): number;
  readInt32LE(offset?: number): number;
  readFloatLE(offset?: number): number;
  writeUInt8(value: number, offset?: number): number;
  writeInt8(value: number, offset?: number): number;
  writeUInt16LE(value: number, offset?: number): number;
  writeUInt16BE(value: number, offset?: number): number;
  writeInt16LE(value: number, offset?: number): number;
  writeUInt32LE(value: number, offset?: number): number;
  writeUInt32BE(value: number, offset?: number): number;
  writeInt32LE(value: number, offset?: number): number;
  writeFloatLE(value: number, offset?: number): number;
  slice(start?: number, end?: number): BufferLike;
  subarray(start?: number, end?: number): BufferLike;
};

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8');

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function fromBase64(str: string): Uint8Array {
  const clean = str.replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function fromHex(str: string): Uint8Array {
  const len = Math.floor(str.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(str.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function toLatin1(bytes: Uint8Array): string {
  let out = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    out += String.fromCharCode(...slice);
  }
  return out;
}

function fromLatin1(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function getDV(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function wrapBuffer(u8: Uint8Array): BufferLike {
  if ((u8 as unknown as { __isShroudBuf?: boolean }).__isShroudBuf) {
    return u8 as BufferLike;
  }
  Object.defineProperty(u8, '__isShroudBuf', { value: true, enumerable: false });
  const proto = {
    toString(this: Uint8Array, encoding = 'utf8', start = 0, end = this.length): string {
      const view = this.subarray(start, end);
      const enc = String(encoding).toLowerCase();
      if (enc === 'base64') return toBase64(view);
      if (enc === 'hex') return toHex(view);
      if (enc === 'ascii' || enc === 'binary' || enc === 'latin1') return toLatin1(view);
      return utf8Decoder.decode(view);
    },
    write(this: Uint8Array, str: string, offset = 0, length?: number, encoding = 'utf8'): number {
      const encoded =
        encoding === 'base64'
          ? fromBase64(str)
          : encoding === 'hex'
            ? fromHex(str)
            : encoding === 'binary' || encoding === 'latin1' || encoding === 'ascii'
              ? fromLatin1(str)
              : utf8Encoder.encode(str);
      const maxLen = Math.min(encoded.length, length ?? this.length - offset, this.length - offset);
      if (maxLen > 0) this.set(encoded.subarray(0, maxLen), offset);
      return Math.max(0, maxLen);
    },
    copy(this: Uint8Array, target: Uint8Array, targetStart = 0, sourceStart = 0, sourceEnd = this.length): number {
      const src = this.subarray(sourceStart, sourceEnd);
      const count = Math.min(src.length, Math.max(0, target.length - targetStart));
      target.set(src.subarray(0, count), targetStart);
      return count;
    },
    equals(this: Uint8Array, other: Uint8Array): boolean {
      if (this.length !== other.length) return false;
      for (let i = 0; i < this.length; i++) {
        if (this[i] !== other[i]) return false;
      }
      return true;
    },
    readUInt8(this: Uint8Array, offset = 0) {
      return this[offset];
    },
    readInt8(this: Uint8Array, offset = 0) {
      return getDV(this).getInt8(offset);
    },
    readUInt16LE(this: Uint8Array, offset = 0) {
      return getDV(this).getUint16(offset, true);
    },
    readUInt16BE(this: Uint8Array, offset = 0) {
      return getDV(this).getUint16(offset, false);
    },
    readInt16LE(this: Uint8Array, offset = 0) {
      return getDV(this).getInt16(offset, true);
    },
    readUInt32LE(this: Uint8Array, offset = 0) {
      return getDV(this).getUint32(offset, true);
    },
    readUInt32BE(this: Uint8Array, offset = 0) {
      return getDV(this).getUint32(offset, false);
    },
    readInt32LE(this: Uint8Array, offset = 0) {
      return getDV(this).getInt32(offset, true);
    },
    readFloatLE(this: Uint8Array, offset = 0) {
      return getDV(this).getFloat32(offset, true);
    },
    writeUInt8(this: Uint8Array, value: number, offset = 0) {
      this[offset] = value & 0xff;
      return offset + 1;
    },
    writeInt8(this: Uint8Array, value: number, offset = 0) {
      getDV(this).setInt8(offset, value);
      return offset + 1;
    },
    writeUInt16LE(this: Uint8Array, value: number, offset = 0) {
      getDV(this).setUint16(offset, value, true);
      return offset + 2;
    },
    writeUInt16BE(this: Uint8Array, value: number, offset = 0) {
      getDV(this).setUint16(offset, value, false);
      return offset + 2;
    },
    writeInt16LE(this: Uint8Array, value: number, offset = 0) {
      getDV(this).setInt16(offset, value, true);
      return offset + 2;
    },
    writeUInt32LE(this: Uint8Array, value: number, offset = 0) {
      getDV(this).setUint32(offset, value, true);
      return offset + 4;
    },
    writeUInt32BE(this: Uint8Array, value: number, offset = 0) {
      getDV(this).setUint32(offset, value, false);
      return offset + 4;
    },
    writeInt32LE(this: Uint8Array, value: number, offset = 0) {
      getDV(this).setInt32(offset, value, true);
      return offset + 4;
    },
    writeFloatLE(this: Uint8Array, value: number, offset = 0) {
      getDV(this).setFloat32(offset, value, true);
      return offset + 4;
    },
    slice(this: Uint8Array, start?: number, end?: number) {
      return wrapBuffer(Uint8Array.prototype.subarray.call(this, start, end));
    },
    subarray(this: Uint8Array, start?: number, end?: number) {
      return wrapBuffer(Uint8Array.prototype.subarray.call(this, start, end));
    },
  };
  for (const [k, fn] of Object.entries(proto)) {
    Object.defineProperty(u8, k, { value: fn, enumerable: false, configurable: true, writable: true });
  }
  return u8 as BufferLike;
}

export const BrowserBuffer = {
  from(input: string | ArrayBuffer | ArrayBufferView | ArrayLike<number>, encodingOrOffset?: string | number, length?: number): BufferLike {
    if (typeof input === 'string') {
      const enc = String(encodingOrOffset || 'utf8').toLowerCase();
      if (enc === 'base64') return wrapBuffer(fromBase64(input));
      if (enc === 'hex') return wrapBuffer(fromHex(input));
      if (enc === 'ascii' || enc === 'binary' || enc === 'latin1') return wrapBuffer(fromLatin1(input));
      return wrapBuffer(utf8Encoder.encode(input));
    }
    if (input instanceof ArrayBuffer) {
      const off = typeof encodingOrOffset === 'number' ? encodingOrOffset : 0;
      const len = typeof length === 'number' ? length : input.byteLength - off;
      return wrapBuffer(new Uint8Array(input, off, len));
    }
    if (ArrayBuffer.isView(input)) {
      if (typeof encodingOrOffset === 'number') {
        const len = typeof length === 'number' ? length : input.byteLength - encodingOrOffset;
        return wrapBuffer(new Uint8Array(input.buffer, input.byteOffset + encodingOrOffset, len));
      }
      return wrapBuffer(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    }
    return wrapBuffer(Uint8Array.from(input));
  },
  alloc(size: number, fill?: number | string): BufferLike {
    const out = new Uint8Array(Math.max(0, size | 0));
    if (typeof fill === 'number') out.fill(fill & 0xff);
    else if (typeof fill === 'string' && fill.length > 0) {
      const f = utf8Encoder.encode(fill);
      for (let i = 0; i < out.length; i++) out[i] = f[i % f.length];
    }
    return wrapBuffer(out);
  },
  allocUnsafe(size: number): BufferLike {
    return wrapBuffer(new Uint8Array(Math.max(0, size | 0)));
  },
  concat(list: Uint8Array[], totalLength?: number): BufferLike {
    const total = totalLength ?? list.reduce((acc, b) => acc + b.byteLength, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const b of list) {
      if (pos >= total) break;
      const take = Math.min(b.byteLength, total - pos);
      out.set(take === b.byteLength ? b : b.subarray(0, take), pos);
      pos += take;
    }
    return wrapBuffer(out);
  },
  isBuffer(obj: unknown): obj is BufferLike {
    return Boolean(obj && obj instanceof Uint8Array && (obj as unknown as { __isShroudBuf?: boolean }).__isShroudBuf);
  },
  byteLength(input: string | ArrayBufferView | ArrayBuffer): number {
    if (typeof input === 'string') return utf8Encoder.encode(input).byteLength;
    return input.byteLength;
  },
};

export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { maxTouchPoints?: number };
  const hasTouch = (nav.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const mobileUA = /android|iphone|ipad|ipod|mobile/i.test(nav.userAgent || '');
  return Boolean(hasTouch && (coarse || mobileUA));
}

let globalsInstalled = false;

export function installBrowserGlobals(): void {
  if (globalsInstalled) return;
  globalsInstalled = true;

  const g = globalThis as Record<string, unknown>;

  if (!g.Buffer) {
    g.Buffer = BrowserBuffer;
  }

  if (!g.global) {
    g.global = globalThis;
  }

  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  const existingProc = (g.process && typeof g.process === 'object' ? g.process : {}) as Record<string, unknown>;
  const procPatch: Record<string, unknown> = {
    env: existingProc.env && typeof existingProc.env === 'object' ? existingProc.env : {},
    argv: Array.isArray(existingProc.argv) ? existingProc.argv : ['/shroudos'],
    execPath: typeof existingProc.execPath === 'string' ? existingProc.execPath : '/shroudos',
    version: typeof existingProc.version === 'string' ? existingProc.version : 'v22.0.0-web',
    platform: typeof existingProc.platform === 'string' ? existingProc.platform : 'browser',
    arch: typeof existingProc.arch === 'string' ? existingProc.arch : 'wasm',
    pid: typeof existingProc.pid === 'number' ? existingProc.pid : 1,
    cwd: typeof existingProc.cwd === 'function' ? existingProc.cwd : () => '/',
    exit:
      typeof existingProc.exit === 'function'
        ? existingProc.exit
        : (code = 0) => {
            window.dispatchEvent(new CustomEvent('shroudos:exit', { detail: { code } }));
          },
    on:
      typeof existingProc.on === 'function'
        ? existingProc.on
        : (event: string, fn: (...args: unknown[]) => void) => {
            let set = listeners.get(event);
            if (!set) {
              set = new Set();
              listeners.set(event, set);
            }
            set.add(fn);
          },
    off:
      typeof existingProc.off === 'function'
        ? existingProc.off
        : (event: string, fn: (...args: unknown[]) => void) => {
            listeners.get(event)?.delete(fn);
          },
    removeListener:
      typeof existingProc.removeListener === 'function'
        ? existingProc.removeListener
        : (event: string, fn: (...args: unknown[]) => void) => {
            listeners.get(event)?.delete(fn);
          },
    nextTick:
      typeof existingProc.nextTick === 'function'
        ? existingProc.nextTick
        : (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
            queueMicrotask(() => fn(...args));
          },
    stdout: existingProc.stdout ?? { write: () => true, isTTY: false },
    stderr: existingProc.stderr ?? { write: () => true, isTTY: false },
  };
  g.process = Object.assign(existingProc, procPatch);

  // Pace setImmediate via requestAnimationFrame so the engine loop naturally vsyncs cleanly in browsers.
  let nextImmediateId = 1;
  const activeRafs = new Map<number, number>();
  if (!g.setImmediate) {
    g.setImmediate = (fn: (...args: unknown[]) => void, ...args: unknown[]): number => {
      const id = nextImmediateId++;
      const rafId = window.requestAnimationFrame(() => {
        activeRafs.delete(id);
        fn(...args);
      });
      activeRafs.set(id, rafId);
      return id;
    };
  }
  if (!g.clearImmediate) {
    g.clearImmediate = (id: number): void => {
      const rafId = activeRafs.get(id);
      if (rafId !== undefined) {
        window.cancelAnimationFrame(rafId);
        activeRafs.delete(id);
      }
    };
  }

  g.__SHROUD_WEB__ = true;
  if (detectTouchDevice()) {
    g.__IOS_TOUCH_DEFAULT__ = true;
  }
}
