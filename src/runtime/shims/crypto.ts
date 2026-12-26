import { BrowserBuffer, type BufferLike } from '../globals';

export function randomUUID(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function randomBytes(size: number): BufferLike {
  const out = new Uint8Array(Math.max(0, size | 0));
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(out);
  } else {
    for (let i = 0; i < out.length; i++) out[i] = Math.floor(Math.random() * 256);
  }
  return BrowserBuffer.from(out);
}

// Fast deterministic synchronous hash (used only for non-cryptographic IDs / skin cache keys)
export function createHash(_alg = 'sha256') {
  let h1 = 0xdeadbeef ^ 0x9e3779b9;
  let h2 = 0x41c6ce57 ^ 0x7f4a7c15;
  const mix = (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) {
      const ch = bytes[i];
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
  };
  return {
    update(data: string | Uint8Array) {
      if (typeof data === 'string') mix(new TextEncoder().encode(data));
      else mix(data);
      return this;
    },
    digest(enc?: string) {
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
      const out = new Uint8Array(32);
      const dv = new DataView(out.buffer);
      for (let i = 0; i < 4; i++) {
        dv.setUint32(i * 8, (h1 + Math.imul(i, 0x9e3779b9)) >>> 0, false);
        dv.setUint32(i * 8 + 4, (h2 + Math.imul(i, 0x85ebca6b)) >>> 0, false);
      }
      const buf = BrowserBuffer.from(out);
      return enc ? buf.toString(enc) : buf;
    },
  };
}

export default { randomUUID, randomBytes, createHash };
