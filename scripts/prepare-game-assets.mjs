import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GAME_SRC = path.join(ROOT, 'DIRT');
const PUBLIC_DIR = path.join(ROOT, 'public');
const LEGACY_OUT_DIR = path.join(PUBLIC_DIR, 'game');
const LEGACY_MANIFEST_PATH = path.join(PUBLIC_DIR, 'game-manifest.json');
const PACK_BIN_PATH = path.join(PUBLIC_DIR, 'game-pack.bin');
const PACK_INDEX_PATH = path.join(PUBLIC_DIR, 'game-pack.json');

// Game-only asset folders (explicitly excludes Reality Forge "blockbench clone/", logs, saves, mods)
const INCLUDE_DIRS = ['assets', 'data', 'recipes', 'texts'];

// Exclude user-specific runtime data so every playtester starts clean
const EXCLUDED_REL_PREFIXES = [
  'data/skins/',
  'data/progress.json',
  'data/settings.json',
];

const TEXT_EXTENSIONS = new Set(['.json', '.lang', '.txt', '.md', '.js', '.mjs', '.csv']);

function isExcluded(relPosix) {
  for (const prefix of EXCLUDED_REL_PREFIXES) {
    if (prefix.endsWith('/')) {
      if (relPosix.startsWith(prefix) || `${relPosix}/` === prefix) return true;
    } else if (relPosix === prefix) {
      return true;
    }
  }
  return false;
}

function walkDir(dir, baseRel, out) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    const relPosix = baseRel ? `${baseRel}/${entry.name}` : entry.name;
    if (isExcluded(relPosix)) continue;
    if (entry.isDirectory()) {
      walkDir(fullPath, relPosix, out);
    } else if (entry.isFile()) {
      const stat = fs.statSync(fullPath);
      const ext = path.extname(entry.name).toLowerCase();
      out.push({
        src: fullPath,
        rel: relPosix,
        size: stat.size,
        isText: TEXT_EXTENSIONS.has(ext),
      });
    }
  }
}

export function prepareGameAssets({ quiet = false } = {}) {
  if (!fs.existsSync(GAME_SRC)) {
    throw new Error(`Missing uploaded game directory at ${GAME_SRC}`);
  }

  fs.mkdirSync(PUBLIC_DIR, { recursive: true });

  // Clean up any loose folder from prior runs so Workbox only precaches the single pack
  if (fs.existsSync(LEGACY_OUT_DIR)) fs.rmSync(LEGACY_OUT_DIR, { recursive: true, force: true });
  if (fs.existsSync(LEGACY_MANIFEST_PATH)) fs.rmSync(LEGACY_MANIFEST_PATH, { force: true });

  const files = [];
  for (const dirName of INCLUDE_DIRS) {
    walkDir(path.join(GAME_SRC, dirName), dirName, files);
  }

  const hash = createHash('sha256');
  const fd = fs.openSync(PACK_BIN_PATH, 'w');
  let offset = 0;
  const entries = [];
  const dirs = new Set(['/assets', '/data', '/recipes', '/texts']);

  try {
    for (const file of files) {
      const buf = fs.readFileSync(file.src);
      fs.writeSync(fd, buf, 0, buf.length, offset);
      hash.update(file.rel);
      hash.update(buf);

      const vfsPath = `/${file.rel}`;
      entries.push([vfsPath, offset, buf.length, file.isText ? 1 : 0]);
      offset += buf.length;

      let cur = path.posix.dirname(vfsPath);
      while (cur && cur !== '/') {
        dirs.add(cur);
        const next = path.posix.dirname(cur);
        if (next === cur) break;
        cur = next;
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  const packIndex = {
    version: hash.digest('hex').slice(0, 12),
    fileCount: entries.length,
    totalBytes: offset,
    dirs: Array.from(dirs).sort(),
    // Compact tuple: [path, byteOffset, byteLength, isText]
    files: entries,
  };

  fs.writeFileSync(PACK_INDEX_PATH, JSON.stringify(packIndex), 'utf8');

  if (!quiet) {
    const mb = (offset / (1024 * 1024)).toFixed(2);
    console.log(`[prepare-game-assets] Packed ${entries.length} files (${mb} MB, v${packIndex.version}) -> public/game-pack.bin`);
  }
  return packIndex;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareGameAssets();
}
