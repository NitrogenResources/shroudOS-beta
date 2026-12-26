import fs from 'node:fs';
import path from 'node:path';

function normalizeRelPath(raw) {
  return String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

function walkFilesRecursive(baseDir, filterFn, relPrefix = '') {
  if (!baseDir || !fs.existsSync(baseDir)) return [];
  const results = [];
  for (const ent of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    const full = path.join(baseDir, ent.name);
    if (ent.isDirectory()) {
      results.push(...walkFilesRecursive(full, filterFn, rel));
    } else if (ent.isFile() && (!filterFn || filterFn(rel, ent.name))) {
      results.push(rel);
    }
  }
  return results.sort();
}

function findRecursiveMatch(baseDir, filename) {
  const norm = normalizeRelPath(filename);
  if (!norm || norm.split('/').some((seg) => seg === '..')) return null;
  const direct = path.resolve(baseDir, norm);
  const baseResolved = path.resolve(baseDir);
  if (direct.startsWith(baseResolved + path.sep) && fs.existsSync(direct) && fs.statSync(direct).isFile()) {
    return direct;
  }
  const lower = norm.toLowerCase();
  const base = path.posix.basename(norm);
  const baseLower = base.toLowerCase();
  const all = walkFilesRecursive(baseDir);
  const relHit = all.find((r) => r === norm || r.toLowerCase() === lower);
  if (relHit) return path.resolve(baseDir, relHit);
  const baseHit = all.find((r) => path.posix.basename(r) === base || path.posix.basename(r).toLowerCase() === baseLower);
  return baseHit ? path.resolve(baseDir, baseHit) : null;
}

function safeResolveUnder(baseDir, filename, opts = {}) {
  if (!baseDir) return null;
  const { allowSubfolders = false, findExisting = false, preserveExistingSubfolder = false } = opts;
  const norm = normalizeRelPath(filename);
  if (!norm || norm.includes('..')) return null;

  if (findExisting) {
    return findRecursiveMatch(baseDir, norm);
  }

  if (preserveExistingSubfolder && !norm.includes('/')) {
    const existing = findRecursiveMatch(baseDir, norm);
    if (existing) return existing;
  }

  const target = allowSubfolders ? norm : path.posix.basename(norm);
  if (!allowSubfolders && (target.includes('/') || target.includes('\\'))) {
    return null;
  }
  const baseResolved = path.resolve(baseDir);
  const resolved = path.resolve(baseResolved, target);
  if (!resolved.startsWith(baseResolved + path.sep)) return null;
  return resolved;
}

function isValidSlugFilename(filename, ext, allowSubfolders = false) {
  const norm = normalizeRelPath(filename);
  if (!norm.endsWith(ext) || norm.length > 160) return false;
  if (!allowSubfolders && norm.includes('/')) {
    const stem = norm.slice(0, -ext.length);
    return /^[a-zA-Z0-9_.-]+$/.test(stem) && stem.length > 0 && stem.length <= 80;
  }
  const parts = norm.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return false;
  const filePart = parts[parts.length - 1];
  const stem = filePart.slice(0, -ext.length);
  if (!/^[a-zA-Z0-9_.-]+$/.test(stem) || stem.length === 0 || stem.length > 80) return false;
  return parts.slice(0, -1).every((seg) => /^[a-zA-Z0-9_.-]+$/.test(seg));
}

function readJsonSafe(fullPath) {
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  } catch {
    return null;
  }
}

function readJsonDir(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  const entries = [];
  for (const f of fs.readdirSync(dirPath).filter((n) => n.endsWith('.json')).sort()) {
    const data = readJsonSafe(path.join(dirPath, f));
    if (data !== null) {
      entries.push({ file: f, data });
    }
  }
  return entries;
}

export function buildGameCatalog(rootDir) {
  if (!rootDir || !fs.existsSync(rootDir)) {
    return {
      modelFiles: [],
      animFiles: [],
      blocks: [],
      entities: [],
      items: [],
      textures: { entities: [], blocks: [], items: [] },
    };
  }

  const modelsDir = path.join(rootDir, 'assets', 'models');
  const animsDir = path.join(rootDir, 'assets', 'animations');
  const blocksDir = path.join(rootDir, 'data', 'blocks');
  const entitiesDir = path.join(rootDir, 'data', 'entities');
  const itemsDir = path.join(rootDir, 'data', 'items');
  const texEntitiesDir = path.join(rootDir, 'assets', 'textures', 'entities');
  const texBlocksDir = path.join(rootDir, 'assets', 'textures', 'blocks');
  const texItemsDir = path.join(rootDir, 'assets', 'textures', 'items');

  const modelFiles = walkFilesRecursive(modelsDir, (rel) => rel.endsWith('.geo.json'));
  const animFiles = walkFilesRecursive(animsDir, (rel) => rel.endsWith('.animation.json'));

  const blocks = [];
  const blockIds = new Set();
  if (fs.existsSync(blocksDir)) {
    for (const f of fs.readdirSync(blocksDir).filter((n) => n.endsWith('.json')).sort()) {
      const data = readJsonSafe(path.join(blocksDir, f));
      if (data && data.id) {
        blocks.push(data);
        blockIds.add(data.id);
      }
    }
  }
  // Declarative variant expansion: mirror scripts/registry.js so slabs/stairs defined inside
  // block JSON (`variants: { slab: true|obj, stairs: true|obj }`) are visible & usable in Reality Forge.
  const parentBlocks = [...blocks];
  for (const parent of parentBlocks) {
    const variants = parent?.variants;
    if (!variants || typeof variants !== 'object') continue;
    const parentName = String(parent.rawName ?? parent.name ?? parent.id.replace(/_/g, ' ').toUpperCase());
    const sharedBase = {
      solid: true,
      opaque: false,
      maxStack: parent.maxStack ?? 64,
      ...(parent.tool !== undefined ? { tool: parent.tool } : {}),
      ...(parent.minToolTier !== undefined ? { minToolTier: parent.minToolTier } : {}),
      ...(parent.breakTime !== undefined ? { breakTime: parent.breakTime } : {}),
      ...(parent.defaultBreakTime !== undefined ? { defaultBreakTime: parent.defaultBreakTime } : {}),
      ...(parent.acousticReflectance !== undefined ? { acousticReflectance: parent.acousticReflectance } : {}),
      ...(parent.faces ? { faces: JSON.parse(JSON.stringify(parent.faces)) } : {}),
      ...(parent.sounds ? { sounds: { ...parent.sounds } } : {}),
      ...(parent.texture ? { texture: parent.texture } : {}),
      ...(parent.color ? { color: [...parent.color] } : {}),
      variantParent: parent.id,
      autoGeneratedVariant: true,
    };
    if (variants.slab) {
      const spec = typeof variants.slab === 'object' ? variants.slab : {};
      const slabId = spec.id || `${parent.id}_slab`;
      if (!blockIds.has(slabId)) {
        blockIds.add(slabId);
        blocks.push({
          ...sharedBase,
          ...spec,
          id: slabId,
          name: spec.name || `${parentName} SLAB`,
          shape: 'slab',
          variantKind: 'slab',
        });
      }
    }
    if (variants.stairs) {
      const spec = typeof variants.stairs === 'object' ? variants.stairs : {};
      const stairsId = spec.id || `${parent.id}_stairs`;
      if (!blockIds.has(stairsId)) {
        blockIds.add(stairsId);
        blocks.push({
          ...sharedBase,
          ...spec,
          id: stairsId,
          name: spec.name || `${parentName} STAIRS`,
          shape: 'stairs',
          directional: true,
          variantKind: 'stairs',
        });
      }
    }
  }

  const entities = [];
  if (fs.existsSync(entitiesDir)) {
    for (const f of fs.readdirSync(entitiesDir).filter((n) => n.endsWith('.json')).sort()) {
      const data = readJsonSafe(path.join(entitiesDir, f));
      if (data && data.id) entities.push(data);
    }
  }

  const items = [];
  const itemFiles = [];
  if (fs.existsSync(itemsDir)) {
    for (const f of fs.readdirSync(itemsDir).filter((n) => n.endsWith('.json')).sort()) {
      const data = readJsonSafe(path.join(itemsDir, f));
      if (Array.isArray(data)) {
        items.push(...data);
        itemFiles.push({ file: f, isArray: true, items: data });
      } else if (data && Array.isArray(data.items)) {
        items.push(...data.items);
        itemFiles.push({ file: f, isArray: false, items: data.items });
      } else if (data && data.id) {
        items.push(data);
        itemFiles.push({ file: f, isArray: false, items: [data] });
      }
    }
  }

  const texParticlesDir = path.join(rootDir, 'assets', 'textures', 'particles');
  const textures = {
    entities: fs.existsSync(texEntitiesDir) ? fs.readdirSync(texEntitiesDir).filter((f) => f.endsWith('.png')).sort() : [],
    blocks: fs.existsSync(texBlocksDir) ? fs.readdirSync(texBlocksDir).filter((f) => f.endsWith('.png')).sort() : [],
    items: fs.existsSync(texItemsDir) ? fs.readdirSync(texItemsDir).filter((f) => f.endsWith('.png')).sort() : [],
    particles: fs.existsSync(texParticlesDir) ? fs.readdirSync(texParticlesDir).filter((f) => f.endsWith('.png')).sort() : [],
  };

  return { modelFiles, animFiles, blocks, entities, items, itemFiles, textures };
}

export function buildModCatalog(rootDir) {
  if (!rootDir || !fs.existsSync(rootDir)) {
    return {
      structures: [],
      vhsTapes: [],
      biomes: [],
      dimensions: [],
      uiScreens: [],
      events: [],
      particles: [],
      recipes: [],
      sysLogs: null,
      achievements: null,
      sounds: [],
      langFiles: [],
    };
  }

  const soundsDir = path.join(rootDir, 'assets', 'sounds');
  const textsDir = path.join(rootDir, 'texts');
  const sounds = walkFilesRecursive(soundsDir, (rel) => /\.(wav|ogg)$/i.test(rel)).map((file) => {
    let size = 0;
    try {
      size = fs.statSync(path.join(soundsDir, file)).size;
    } catch {
      // ignore
    }
    const base = path.posix.basename(file);
    return {
      file,
      key: base.replace(/\.(wav|ogg)$/i, ''),
      size,
    };
  });

  const langFiles = fs.existsSync(textsDir)
    ? fs.readdirSync(textsDir).filter((f) => f.endsWith('.lang')).sort()
    : [];

  return {
    structures: readJsonDir(path.join(rootDir, 'data', 'structures')),
    vhsTapes: readJsonDir(path.join(rootDir, 'data', 'vhs_tapes')),
    biomes: readJsonDir(path.join(rootDir, 'data', 'biomes')),
    dimensions: readJsonDir(path.join(rootDir, 'data', 'dimensions')),
    uiScreens: readJsonDir(path.join(rootDir, 'data', 'ui')),
    events: readJsonDir(path.join(rootDir, 'data', 'events')),
    particles: readJsonDir(path.join(rootDir, 'data', 'particles')),
    recipes: readJsonDir(path.join(rootDir, 'recipes')),
    sysLogs: readJsonSafe(path.join(rootDir, 'data', 'sys_logs.json')),
    achievements: readJsonSafe(path.join(rootDir, 'data', 'achievements.json')),
    sounds,
    langFiles,
  };
}

export function createApiMiddleware(rootDirOrOpts) {
  const opts =
    typeof rootDirOrOpts === 'string'
      ? { getRootDir: () => rootDirOrOpts }
      : typeof rootDirOrOpts === 'function'
        ? { getRootDir: rootDirOrOpts }
        : rootDirOrOpts;

  const resolveRoot = () => opts.getRootDir() || '';

  const sendJson = (res, status, data) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.end(JSON.stringify(data));
  };

  const readBody = (req, maxBytes = 25 * 1024 * 1024) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) {
          reject(new Error('Payload too large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', reject);
    });

  return async function apiMiddleware(req, res, next) {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;
    const rootDir = resolveRoot();
    const modelsDir = rootDir ? path.join(rootDir, 'assets', 'models') : '';
    const animsDir = rootDir ? path.join(rootDir, 'assets', 'animations') : '';
    const soundsDir = rootDir ? path.join(rootDir, 'assets', 'sounds') : '';
    const textsDir = rootDir ? path.join(rootDir, 'texts') : '';

    if (pathname === '/api/config' && req.method === 'GET') {
      return sendJson(res, 200, {
        gameRoot: rootDir,
        hasModels: Boolean(modelsDir && fs.existsSync(modelsDir)),
        canSwitchRoot: typeof opts.setRootDir === 'function',
        canBrowseNative: typeof opts.selectFolderDialog === 'function',
        recentRoots: typeof opts.getRecentRoots === 'function' ? opts.getRecentRoots() : [],
      });
    }

    if (pathname === '/api/config' && req.method === 'POST') {
      if (typeof opts.setRootDir !== 'function') {
        return sendJson(res, 400, { error: 'Game folder switching is only available in standalone mode' });
      }
      try {
        const body = await readBody(req);
        if (body?.clear) {
          await opts.setRootDir('');
          return sendJson(res, 200, {
            ok: true,
            gameRoot: '',
            hasModels: false,
            recentRoots: typeof opts.getRecentRoots === 'function' ? opts.getRecentRoots() : [],
          });
        }
        let candidate = body?.gameRoot ? String(body.gameRoot).trim() : '';
        if (body?.browse && typeof opts.selectFolderDialog === 'function') {
          const picked = await opts.selectFolderDialog();
          if (!picked) {
            return sendJson(res, 200, { cancelled: true, gameRoot: resolveRoot() });
          }
          candidate = picked;
        }
        if (!candidate) {
          return sendJson(res, 400, { error: 'Missing game folder path' });
        }
        const resolved = path.resolve(candidate);
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
          return sendJson(res, 400, { error: `Directory not found: ${resolved}` });
        }
        const updated = await opts.setRootDir(resolved);
        const finalRoot = updated || resolved;
        return sendJson(res, 200, {
          ok: true,
          gameRoot: finalRoot,
          hasModels: fs.existsSync(path.join(finalRoot, 'assets', 'models')),
          recentRoots: typeof opts.getRecentRoots === 'function' ? opts.getRecentRoots() : [],
        });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Failed to update game folder' });
      }
    }

    if (pathname === '/api/catalog' && req.method === 'GET') {
      return sendJson(res, 200, buildGameCatalog(rootDir));
    }

    if (pathname === '/api/mod-catalog' && req.method === 'GET') {
      return sendJson(res, 200, buildModCatalog(rootDir));
    }

    if (pathname === '/api/model' && req.method === 'GET') {
      const file = urlObj.searchParams.get('file');
      const fullPath = safeResolveUnder(modelsDir, file, { allowSubfolders: true, findExisting: true });
      if (!fullPath || !fs.existsSync(fullPath)) {
        return sendJson(res, 404, { error: 'Model not found' });
      }
      const data = readJsonSafe(fullPath);
      if (!data) return sendJson(res, 500, { error: 'Invalid model JSON' });
      const rel = path.relative(modelsDir, fullPath).replace(/\\/g, '/');
      return sendJson(res, 200, { file: rel, data });
    }

    if (pathname === '/api/animation' && req.method === 'GET') {
      const file = urlObj.searchParams.get('file');
      const fullPath = safeResolveUnder(animsDir, file, { allowSubfolders: true, findExisting: true });
      if (!fullPath || !fs.existsSync(fullPath)) {
        return sendJson(res, 404, { error: 'Animation not found' });
      }
      const data = readJsonSafe(fullPath);
      if (!data) return sendJson(res, 500, { error: 'Invalid animation JSON' });
      const rel = path.relative(animsDir, fullPath).replace(/\\/g, '/');
      return sendJson(res, 200, { file: rel, data });
    }

    if (pathname === '/api/save-model' && req.method === 'POST') {
      if (!rootDir) return sendJson(res, 400, { error: 'No game folder linked' });
      try {
        const body = await readBody(req);
        const filename = String(body?.file || '').trim();
        if (!isValidSlugFilename(filename, '.geo.json', true)) {
          return sendJson(res, 400, { error: 'Filename must be valid and end with .geo.json' });
        }
        const fullPath = safeResolveUnder(modelsDir, filename, {
          allowSubfolders: true,
          preserveExistingSubfolder: true,
        });
        if (!fullPath) return sendJson(res, 400, { error: 'Invalid filename' });
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, JSON.stringify(body.data, null, 2) + '\n', 'utf8');
        const rel = path.relative(modelsDir, fullPath).replace(/\\/g, '/');
        return sendJson(res, 200, { ok: true, file: rel });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Failed to save model' });
      }
    }

    if (pathname === '/api/save-animation' && req.method === 'POST') {
      if (!rootDir) return sendJson(res, 400, { error: 'No game folder linked' });
      try {
        const body = await readBody(req);
        const filename = String(body?.file || '').trim();
        if (!isValidSlugFilename(filename, '.animation.json', true)) {
          return sendJson(res, 400, { error: 'Filename must be valid and end with .animation.json' });
        }
        const fullPath = safeResolveUnder(animsDir, filename, {
          allowSubfolders: true,
          preserveExistingSubfolder: true,
        });
        if (!fullPath) return sendJson(res, 400, { error: 'Invalid filename' });
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, JSON.stringify(body.data, null, 2) + '\n', 'utf8');
        const rel = path.relative(animsDir, fullPath).replace(/\\/g, '/');
        return sendJson(res, 200, { ok: true, file: rel });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Failed to save animation' });
      }
    }

    if (pathname === '/api/save-data' && req.method === 'POST') {
      if (!rootDir) return sendJson(res, 400, { error: 'No game folder linked' });
      try {
        const body = await readBody(req);
        const category = String(body?.category || '').trim();
        const filename = String(body?.file || '').trim();
        const data = body?.data;
        if (data === undefined) {
          return sendJson(res, 400, { error: 'Missing data payload' });
        }

        const dirMap = {
          structure: path.join(rootDir, 'data', 'structures'),
          vhs_tape: path.join(rootDir, 'data', 'vhs_tapes'),
          biome: path.join(rootDir, 'data', 'biomes'),
          dimension: path.join(rootDir, 'data', 'dimensions'),
          ui: path.join(rootDir, 'data', 'ui'),
          event: path.join(rootDir, 'data', 'events'),
          block: path.join(rootDir, 'data', 'blocks'),
          entity: path.join(rootDir, 'data', 'entities'),
          particle: path.join(rootDir, 'data', 'particles'),
          recipe: path.join(rootDir, 'recipes'),
        };

        if (category === 'sys_logs') {
          const target = path.join(rootDir, 'data', 'sys_logs.json');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, JSON.stringify(data, null, 2) + '\n', 'utf8');
          return sendJson(res, 200, { ok: true, file: 'sys_logs.json' });
        }
        if (category === 'achievements') {
          const target = path.join(rootDir, 'data', 'achievements.json');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, JSON.stringify(data, null, 2) + '\n', 'utf8');
          return sendJson(res, 200, { ok: true, file: 'achievements.json' });
        }

        if (category === 'item') {
          const itemsDir = path.join(rootDir, 'data', 'items');
          if (!isValidSlugFilename(filename, '.json')) {
            return sendJson(res, 400, { error: 'Item filename must end with .json' });
          }
          const fullPath = safeResolveUnder(itemsDir, filename);
          if (!fullPath) return sendJson(res, 400, { error: 'Invalid filename' });
          fs.mkdirSync(itemsDir, { recursive: true });
          const itemId = body?.itemId ? String(body.itemId).trim() : '';
          if (itemId && data && !Array.isArray(data)) {
            const existing = fs.existsSync(fullPath) ? readJsonSafe(fullPath) : [];
            const list = Array.isArray(existing) ? [...existing] : [];
            const idx = list.findIndex((entry) => entry && entry.id === itemId);
            if (idx >= 0) list[idx] = data;
            else list.push(data);
            fs.writeFileSync(fullPath, JSON.stringify(list, null, 2) + '\n', 'utf8');
          } else {
            fs.writeFileSync(fullPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
          }
          return sendJson(res, 200, { ok: true, category, file: path.basename(fullPath) });
        }

        const targetDir = dirMap[category];
        if (!targetDir) {
          return sendJson(res, 400, { error: `Unsupported data category: ${category}` });
        }
        if (!isValidSlugFilename(filename, '.json')) {
          return sendJson(res, 400, { error: 'Filename must be valid alphanumeric/underscore and end with .json' });
        }
        const fullPath = safeResolveUnder(targetDir, filename);
        if (!fullPath) return sendJson(res, 400, { error: 'Invalid filename' });

        fs.mkdirSync(targetDir, { recursive: true });
        fs.writeFileSync(fullPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
        return sendJson(res, 200, { ok: true, category, file: path.basename(fullPath) });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Failed to save data' });
      }
    }

    if (pathname === '/api/item-transforms' && req.method === 'GET') {
      if (!rootDir) return sendJson(res, 200, { exists: false, data: null });
      const target = path.join(rootDir, 'data', 'item_transforms.json');
      if (!fs.existsSync(target)) {
        return sendJson(res, 200, { exists: false, data: null });
      }
      const data = readJsonSafe(target);
      if (!data || typeof data !== 'object') {
        return sendJson(res, 500, { error: 'Invalid item_transforms.json' });
      }
      return sendJson(res, 200, { exists: true, file: 'data/item_transforms.json', data });
    }

    if (pathname === '/api/save-item-transforms' && req.method === 'POST') {
      if (!rootDir) return sendJson(res, 400, { error: 'No game folder linked' });
      try {
        const body = await readBody(req);
        const data = body?.data;
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          return sendJson(res, 400, { error: 'Invalid item_transforms payload' });
        }
        const target = path.join(rootDir, 'data', 'item_transforms.json');
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify(data, null, 2) + '\n', 'utf8');
        return sendJson(res, 200, { ok: true, file: 'data/item_transforms.json' });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Failed to save item_transforms.json' });
      }
    }

    if (pathname === '/api/delete-data' && req.method === 'POST') {
      if (!rootDir) return sendJson(res, 400, { error: 'No game folder linked' });
      try {
        const body = await readBody(req);
        const category = String(body?.category || '').trim();
        const filename = String(body?.file || '').trim();
        if (category === 'item' && body?.itemId) {
          const itemsDir = path.join(rootDir, 'data', 'items');
          if (!isValidSlugFilename(filename, '.json')) {
            return sendJson(res, 400, { error: 'Filename must end with .json' });
          }
          const fullPath = safeResolveUnder(itemsDir, filename);
          if (!fullPath || !fs.existsSync(fullPath)) {
            return sendJson(res, 404, { error: 'File not found' });
          }
          const existing = readJsonSafe(fullPath);
          if (Array.isArray(existing)) {
            const nextList = existing.filter((entry) => !entry || entry.id !== String(body.itemId));
            fs.writeFileSync(fullPath, JSON.stringify(nextList, null, 2) + '\n', 'utf8');
            return sendJson(res, 200, { ok: true, file: path.basename(fullPath) });
          }
          fs.unlinkSync(fullPath);
          return sendJson(res, 200, { ok: true, file: path.basename(fullPath) });
        }

        const dirMap = {
          structure: path.join(rootDir, 'data', 'structures'),
          vhs_tape: path.join(rootDir, 'data', 'vhs_tapes'),
          biome: path.join(rootDir, 'data', 'biomes'),
          dimension: path.join(rootDir, 'data', 'dimensions'),
          ui: path.join(rootDir, 'data', 'ui'),
          event: path.join(rootDir, 'data', 'events'),
          block: path.join(rootDir, 'data', 'blocks'),
          entity: path.join(rootDir, 'data', 'entities'),
          item: path.join(rootDir, 'data', 'items'),
          particle: path.join(rootDir, 'data', 'particles'),
          recipe: path.join(rootDir, 'recipes'),
          sound: soundsDir,
        };
        const targetDir = dirMap[category];
        if (!targetDir) {
          return sendJson(res, 400, { error: `Deletion not permitted for category: ${category}` });
        }
        const isSound = category === 'sound';
        const validName = isSound
          ? (isValidSlugFilename(filename, '.wav', true) || isValidSlugFilename(filename, '.ogg', true))
          : isValidSlugFilename(filename, '.json', false);
        if (!validName) {
          return sendJson(res, 400, { error: isSound ? 'Filename must end with .wav or .ogg' : 'Filename must end with .json' });
        }
        const fullPath = safeResolveUnder(targetDir, filename, {
          allowSubfolders: isSound,
          findExisting: isSound,
        });
        if (!fullPath || !fs.existsSync(fullPath)) {
          return sendJson(res, 404, { error: 'File not found' });
        }
        fs.unlinkSync(fullPath);
        const relOut = isSound ? path.relative(soundsDir, fullPath).replace(/\\/g, '/') : path.basename(fullPath);
        return sendJson(res, 200, { ok: true, file: relOut });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Failed to delete file' });
      }
    }

    if (pathname === '/api/save-sound' && req.method === 'POST') {
      if (!rootDir) return sendJson(res, 400, { error: 'No game folder linked' });
      try {
        const body = await readBody(req, 30 * 1024 * 1024);
        const filename = String(body?.file || '').trim();
        const b64 = String(body?.audioBase64 || body?.wavBase64 || '').trim();
        const isWav = isValidSlugFilename(filename, '.wav', true);
        const isOgg = isValidSlugFilename(filename, '.ogg', true);
        if (!isWav && !isOgg) {
          return sendJson(res, 400, { error: 'Sound filename must be valid and end with .wav or .ogg' });
        }
        if (!b64) {
          return sendJson(res, 400, { error: 'Missing audio payload' });
        }
        const buf = Buffer.from(b64, 'base64');
        if (isWav) {
          if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
            return sendJson(res, 400, { error: 'Invalid RIFF/WAVE audio buffer' });
          }
        } else if (isOgg) {
          if (buf.length < 28 || buf.toString('ascii', 0, 4) !== 'OggS') {
            return sendJson(res, 400, { error: 'Invalid Ogg audio buffer' });
          }
        }
        const fullPath = safeResolveUnder(soundsDir, filename, {
          allowSubfolders: true,
          preserveExistingSubfolder: true,
        });
        if (!fullPath) return sendJson(res, 400, { error: 'Invalid sound filename' });
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, buf);
        const relOut = path.relative(soundsDir, fullPath).replace(/\\/g, '/');
        return sendJson(res, 200, { ok: true, file: relOut, size: buf.length });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Failed to save sound' });
      }
    }

    if (pathname === '/api/lang' && req.method === 'GET') {
      const file = urlObj.searchParams.get('file') || 'en_US.lang';
      if (!isValidSlugFilename(file, '.lang')) {
        return sendJson(res, 400, { error: 'Invalid .lang filename' });
      }
      const fullPath = safeResolveUnder(textsDir, file);
      if (!fullPath || !fs.existsSync(fullPath)) {
        return sendJson(res, 404, { error: 'Lang file not found' });
      }
      const raw = fs.readFileSync(fullPath, 'utf8');
      return sendJson(res, 200, { file: path.basename(fullPath), content: raw });
    }

    if (pathname === '/api/save-lang' && req.method === 'POST') {
      if (!rootDir) return sendJson(res, 400, { error: 'No game folder linked' });
      try {
        const body = await readBody(req);
        const file = String(body?.file || 'en_US.lang').trim();
        const updates = body?.updates;
        const rawContent = body?.content;
        if (!isValidSlugFilename(file, '.lang')) {
          return sendJson(res, 400, { error: 'Invalid .lang filename' });
        }
        const fullPath = safeResolveUnder(textsDir, file);
        if (!fullPath) return sendJson(res, 400, { error: 'Invalid path' });
        fs.mkdirSync(textsDir, { recursive: true });

        if (typeof rawContent === 'string') {
          fs.writeFileSync(fullPath, rawContent, 'utf8');
          return sendJson(res, 200, { ok: true, file: path.basename(fullPath) });
        }

        if (updates && typeof updates === 'object') {
          const existing = fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf8') : '';
          const lines = existing ? existing.split(/\r?\n/) : [];
          const remaining = { ...updates };
          const outLines = lines.map((line) => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return line;
            const eq = line.indexOf('=');
            if (eq <= 0) return line;
            const k = line.slice(0, eq).trim();
            if (Object.prototype.hasOwnProperty.call(remaining, k)) {
              const val = String(remaining[k]).replace(/\r?\n/g, '\\n');
              delete remaining[k];
              return `${k}=${val}`;
            }
            return line;
          });
          const extraKeys = Object.keys(remaining);
          if (extraKeys.length > 0) {
            outLines.push('');
            outLines.push('# ---------------- CUSTOM / MODDED KEYS ----------------');
            for (const k of extraKeys) {
              const val = String(remaining[k]).replace(/\r?\n/g, '\\n');
              outLines.push(`${k}=${val}`);
            }
          }
          fs.writeFileSync(fullPath, outLines.join('\n') + '\n', 'utf8');
          return sendJson(res, 200, { ok: true, file: path.basename(fullPath), added: extraKeys.length });
        }

        return sendJson(res, 400, { error: 'Provide either updates object or content string' });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Failed to save .lang file' });
      }
    }

    if (pathname.startsWith('/assets/') && req.method === 'GET' && rootDir) {
      const relPath = decodeURIComponent(pathname.slice(1));
      const resolved = path.resolve(rootDir, relPath);
      const assetsRoot = path.resolve(rootDir, 'assets') + path.sep;
      if (resolved.startsWith(assetsRoot) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const ext = path.extname(resolved).toLowerCase();
        const mime =
          ext === '.png' ? 'image/png' :
          ext === '.wav' ? 'audio/wav' :
          ext === '.ogg' ? 'audio/ogg' :
          ext === '.json' ? 'application/json; charset=utf-8' :
          'application/octet-stream';
        res.statusCode = 200;
        res.setHeader('Content-Type', mime);
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        fs.createReadStream(resolved).pipe(res);
        return;
      }
    }

    if (typeof next === 'function') next();
  };
}
