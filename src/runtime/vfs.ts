import { BrowserBuffer, wrapBuffer, type BufferLike } from './globals';

const DB_NAME = 'shroudos-storage';
const DB_VERSION = 1;
const STORE_NAME = 'files';

interface PackIndex {
  version: string;
  fileCount: number;
  totalBytes: number;
  dirs: string[];
  // [path, byteOffset, byteLength, isText]
  files: [string, number, number, number][];
}

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

// Read-only packed game files
const roFiles = new Map<string, Uint8Array>();
const roDirs = new Set<string>(['/', '/assets', '/data', '/recipes', '/texts', '/saves', '/logs', '/mods', '/data/skins']);

// Writable overlay mirrored in memory and persisted to IndexedDB
const rwFiles = new Map<string, Uint8Array>();
const rwDeleted = new Set<string>();
const rwDirs = new Set<string>(['/', '/saves', '/logs', '/data/skins', '/mods']);

let dbPromise: Promise<IDBDatabase | null> | null = null;
const pendingWrites = new Map<string, Uint8Array | null>();
let flushTimer: number | null = null;
let loadedVersion: string | null = null;

export function normalizeVfsPath(raw: string): string {
  if (!raw) return '/';
  let s = String(raw).replace(/\\/g, '/');
  if (s.startsWith('file://')) {
    try {
      s = decodeURIComponent(new URL(s).pathname);
    } catch {
      s = s.replace(/^file:\/\//, '');
    }
  }
  const parts = s.split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      out.pop();
    } else {
      out.push(part);
    }
  }
  return '/' + out.join('/');
}

function parentDir(p: string): string {
  const idx = p.lastIndexOf('/');
  if (idx <= 0) return '/';
  return p.slice(0, idx);
}

function addParentDirs(set: Set<string>, p: string): void {
  let cur = parentDir(p);
  while (cur && cur !== '/') {
    if (set.has(cur)) break;
    set.add(cur);
    cur = parentDir(cur);
  }
}

function isWritablePath(p: string): boolean {
  return (
    p.startsWith('/saves') ||
    p.startsWith('/logs') ||
    p.startsWith('/data/skins') ||
    p === '/data/settings.json' ||
    p === '/data/progress.json'
  );
}

function openDB(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function hydrateWritableFromIDB(): Promise<void> {
  const db = await openDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const key = String(cursor.key);
        const val = cursor.value;
        if (val instanceof Uint8Array) {
          rwFiles.set(key, val);
          rwDeleted.delete(key);
          addParentDirs(rwDirs, key);
        } else if (val instanceof ArrayBuffer) {
          rwFiles.set(key, new Uint8Array(val));
          rwDeleted.delete(key);
          addParentDirs(rwDirs, key);
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushVfsToIDB();
  }, 250);
}

export async function flushVfsToIDB(): Promise<void> {
  if (pendingWrites.size === 0) return;
  const db = await openDB();
  if (!db) {
    pendingWrites.clear();
    return;
  }
  const batch = Array.from(pendingWrites.entries());
  pendingWrites.clear();
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const [k, v] of batch) {
        if (v === null) {
          store.delete(k);
        } else {
          // Copy into a standalone ArrayBuffer so IDB never detaches or holds the whole pack
          store.put(v.slice().buffer, k);
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface LoadGamePackProgress {
  phase: 'index' | 'download' | 'unpack' | 'saves' | 'ready';
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  fileCount: number;
}

export async function loadGamePack(opts: {
  baseUrl?: string;
  onProgress?: (p: LoadGamePackProgress) => void;
} = {}): Promise<{ version: string; fileCount: number; totalBytes: number }> {
  const base = (opts.baseUrl ?? import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/');
  const notify = (phase: LoadGamePackProgress['phase'], loadedBytes: number, totalBytes: number, fileCount: number) => {
    const percent = totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : 0;
    opts.onProgress?.({ phase, loadedBytes, totalBytes, percent, fileCount });
  };

  notify('index', 0, 1, 0);
  const indexRes = await fetch(`${base}game-pack.json`, { cache: 'default' });
  if (!indexRes.ok) {
    throw new Error(`Failed to fetch game index (${indexRes.status})`);
  }
  const packIndex = (await indexRes.json()) as PackIndex;

  if (loadedVersion === packIndex.version && roFiles.size === packIndex.fileCount) {
    await hydrateWritableFromIDB();
    notify('ready', packIndex.totalBytes, packIndex.totalBytes, packIndex.fileCount);
    return { version: packIndex.version, fileCount: packIndex.fileCount, totalBytes: packIndex.totalBytes };
  }

  notify('download', 0, packIndex.totalBytes, packIndex.fileCount);
  const binRes = await fetch(`${base}game-pack.bin`, { cache: 'default' });
  if (!binRes.ok) {
    throw new Error(`Failed to download game assets (${binRes.status})`);
  }

  let packBytes: Uint8Array;
  if (binRes.body && typeof binRes.body.getReader === 'function') {
    const reader = binRes.body.getReader();
    const out = new Uint8Array(packIndex.totalBytes);
    let received = 0;
    let lastEmit = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        if (received + value.byteLength <= out.byteLength) {
          out.set(value, received);
        }
        received += value.byteLength;
        const now = performance.now();
        if (now - lastEmit > 40 || received >= packIndex.totalBytes) {
          lastEmit = now;
          notify('download', received, packIndex.totalBytes, packIndex.fileCount);
        }
      }
    }
    packBytes = out;
  } else {
    const arrBuf = await binRes.arrayBuffer();
    packBytes = new Uint8Array(arrBuf);
    notify('download', packBytes.byteLength, packIndex.totalBytes, packIndex.fileCount);
  }

  notify('unpack', packIndex.totalBytes, packIndex.totalBytes, packIndex.fileCount);
  roFiles.clear();
  for (const d of packIndex.dirs) roDirs.add(d);
  for (const [vfsPath, offset, length] of packIndex.files) {
    roFiles.set(vfsPath, packBytes.subarray(offset, offset + length));
  }
  loadedVersion = packIndex.version;

  notify('saves', packIndex.totalBytes, packIndex.totalBytes, packIndex.fileCount);
  await hydrateWritableFromIDB();

  // Save before unload
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
      void flushVfsToIDB();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void flushVfsToIDB();
      }
    });
  }

  notify('ready', packIndex.totalBytes, packIndex.totalBytes, packIndex.fileCount);
  return { version: packIndex.version, fileCount: packIndex.fileCount, totalBytes: packIndex.totalBytes };
}

function getFileBytes(p: string): Uint8Array | undefined {
  if (rwDeleted.has(p)) return undefined;
  const rw = rwFiles.get(p);
  if (rw !== undefined) return rw;
  return roFiles.get(p);
}

function dirExists(p: string): boolean {
  if (rwDirs.has(p) || roDirs.has(p)) return true;
  const prefix = p === '/' ? '/' : `${p}/`;
  for (const k of rwFiles.keys()) {
    if (!rwDeleted.has(k) && k.startsWith(prefix)) return true;
  }
  for (const k of roFiles.keys()) {
    if (!rwDeleted.has(k) && k.startsWith(prefix)) return true;
  }
  return false;
}

class VfsDirent {
  name: string;
  private _isDir: boolean;
  constructor(name: string, isDir: boolean) {
    this.name = name;
    this._isDir = isDir;
  }
  isDirectory() {
    return this._isDir;
  }
  isFile() {
    return !this._isDir;
  }
  isSymbolicLink() {
    return false;
  }
}

class VfsStat {
  size: number;
  mtimeMs: number;
  private _isDir: boolean;
  constructor(isDir: boolean, size: number) {
    this._isDir = isDir;
    this.size = size;
    this.mtimeMs = Date.now();
  }
  isDirectory() {
    return this._isDir;
  }
  isFile() {
    return !this._isDir;
  }
  isSymbolicLink() {
    return false;
  }
}

export const vfs = {
  existsSync(rawPath: string): boolean {
    const p = normalizeVfsPath(rawPath);
    if (getFileBytes(p) !== undefined) return true;
    return dirExists(p);
  },

  readFileSync(rawPath: string, opts?: string | { encoding?: string | null }): string | BufferLike {
    const p = normalizeVfsPath(rawPath);
    const bytes = getFileBytes(p);
    if (bytes === undefined) {
      const err = new Error(`ENOENT: no such file or directory, open '${p}'`) as Error & { code?: string };
      err.code = 'ENOENT';
      throw err;
    }
    const encoding = typeof opts === 'string' ? opts : opts?.encoding;
    if (encoding) {
      const enc = String(encoding).toLowerCase();
      if (enc === 'utf8' || enc === 'utf-8') return textDecoder.decode(bytes);
      return wrapBuffer(bytes).toString(enc);
    }
    return wrapBuffer(bytes);
  },

  writeFileSync(rawPath: string, data: string | Uint8Array | ArrayBufferView, _opts?: unknown): void {
    const p = normalizeVfsPath(rawPath);
    let bytes: Uint8Array;
    if (typeof data === 'string') {
      bytes = textEncoder.encode(data);
    } else if (data instanceof Uint8Array) {
      bytes = data.slice();
    } else if (ArrayBuffer.isView(data)) {
      bytes = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    } else {
      bytes = BrowserBuffer.from(String(data));
    }
    rwFiles.set(p, bytes);
    rwDeleted.delete(p);
    addParentDirs(rwDirs, p);
    if (isWritablePath(p)) {
      pendingWrites.set(p, bytes);
      scheduleFlush();
    }
  },

  appendFileSync(rawPath: string, data: string | Uint8Array): void {
    const p = normalizeVfsPath(rawPath);
    const existing = getFileBytes(p);
    const addBytes = typeof data === 'string' ? textEncoder.encode(data) : data;
    // Cap log file growth in memory/IDB so playtest logs never bloat
    if (p.startsWith('/logs/') && existing && existing.byteLength > 256 * 1024) {
      return;
    }
    const combined = new Uint8Array((existing?.byteLength ?? 0) + addBytes.byteLength);
    if (existing) combined.set(existing, 0);
    combined.set(addBytes, existing?.byteLength ?? 0);
    rwFiles.set(p, combined);
    rwDeleted.delete(p);
    addParentDirs(rwDirs, p);
    if (isWritablePath(p) && !p.startsWith('/logs/')) {
      pendingWrites.set(p, combined);
      scheduleFlush();
    }
  },

  mkdirSync(rawPath: string, _opts?: unknown): void {
    const p = normalizeVfsPath(rawPath);
    rwDirs.add(p);
    addParentDirs(rwDirs, p);
  },

  readdirSync(rawPath: string, opts?: { withFileTypes?: boolean }): Array<string | VfsDirent> {
    const p = normalizeVfsPath(rawPath);
    if (!dirExists(p)) {
      const err = new Error(`ENOENT: no such file or directory, scandir '${p}'`) as Error & { code?: string };
      err.code = 'ENOENT';
      throw err;
    }
    const prefix = p === '/' ? '/' : `${p}/`;
    const childMap = new Map<string, boolean>(); // name -> isDir

    const scanDirs = (set: Set<string>) => {
      for (const d of set) {
        if (!d.startsWith(prefix) || d === p) continue;
        const rest = d.slice(prefix.length);
        const slash = rest.indexOf('/');
        const name = slash === -1 ? rest : rest.slice(0, slash);
        if (name) childMap.set(name, true);
      }
    };
    const scanFiles = (map: Map<string, Uint8Array>) => {
      for (const k of map.keys()) {
        if (rwDeleted.has(k) || !k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash === -1) {
          if (rest && !childMap.has(rest)) childMap.set(rest, false);
        } else {
          const name = rest.slice(0, slash);
          if (name) childMap.set(name, true);
        }
      }
    };

    scanDirs(roDirs);
    scanDirs(rwDirs);
    scanFiles(roFiles);
    scanFiles(rwFiles);

    const names = Array.from(childMap.keys()).sort();
    if (opts?.withFileTypes) {
      return names.map((name) => new VfsDirent(name, Boolean(childMap.get(name))));
    }
    return names;
  },

  statSync(rawPath: string): VfsStat {
    const p = normalizeVfsPath(rawPath);
    const bytes = getFileBytes(p);
    if (bytes !== undefined) return new VfsStat(false, bytes.byteLength);
    if (dirExists(p)) return new VfsStat(true, 0);
    const err = new Error(`ENOENT: no such file or directory, stat '${p}'`) as Error & { code?: string };
    err.code = 'ENOENT';
    throw err;
  },

  unlinkSync(rawPath: string): void {
    const p = normalizeVfsPath(rawPath);
    rwFiles.delete(p);
    if (roFiles.has(p)) rwDeleted.add(p);
    if (isWritablePath(p)) {
      pendingWrites.set(p, null);
      scheduleFlush();
    }
  },

  renameSync(oldPath: string, newPath: string): void {
    const src = normalizeVfsPath(oldPath);
    const dst = normalizeVfsPath(newPath);
    const bytes = getFileBytes(src);
    if (bytes !== undefined) {
      rwFiles.set(dst, bytes);
      rwDeleted.delete(dst);
      addParentDirs(rwDirs, dst);
      rwFiles.delete(src);
      if (roFiles.has(src)) rwDeleted.add(src);
      if (isWritablePath(src)) pendingWrites.set(src, null);
      if (isWritablePath(dst)) pendingWrites.set(dst, bytes);
      scheduleFlush();
    }
  },

  rmSync(rawPath: string, opts?: { recursive?: boolean; force?: boolean }): void {
    const p = normalizeVfsPath(rawPath);
    if (getFileBytes(p) !== undefined) {
      vfs.unlinkSync(p);
      return;
    }
    if (opts?.recursive) {
      const prefix = p === '/' ? '/' : `${p}/`;
      for (const k of Array.from(rwFiles.keys())) {
        if (k.startsWith(prefix)) {
          rwFiles.delete(k);
          if (isWritablePath(k)) pendingWrites.set(k, null);
        }
      }
      for (const k of Array.from(roFiles.keys())) {
        if (k.startsWith(prefix)) rwDeleted.add(k);
      }
      for (const d of Array.from(rwDirs)) {
        if (d === p || d.startsWith(prefix)) rwDirs.delete(d);
      }
      scheduleFlush();
      return;
    }
    if (!opts?.force && !dirExists(p)) {
      throw new Error(`ENOENT: no such file or directory, rm '${p}'`);
    }
  },

  promises: {
    async readFile(rawPath: string, opts?: string | { encoding?: string | null }) {
      return vfs.readFileSync(rawPath, opts);
    },
    async writeFile(rawPath: string, data: string | Uint8Array) {
      vfs.writeFileSync(rawPath, data);
      await flushVfsToIDB();
    },
    async mkdir(rawPath: string, opts?: unknown) {
      vfs.mkdirSync(rawPath, opts);
    },
    async rm(rawPath: string, opts?: { recursive?: boolean; force?: boolean }) {
      vfs.rmSync(rawPath, opts);
      await flushVfsToIDB();
    },
  },
};
