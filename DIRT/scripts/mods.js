import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const MODS_DIR = path.resolve(__dirname, '../mods')

let _activeProfile = {
  isModded: false,
  modIds: [],
  modDirs: [],
  activeMods: [],
  missingModIds: [],
}

export function ensureModsDir() {
  if (!fs.existsSync(MODS_DIR)) {
    fs.mkdirSync(MODS_DIR, { recursive: true })
  }
  return MODS_DIR
}

function sanitizeModId(rawId, fallbackDirName) {
  const base = String(rawId || fallbackDirName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return base || String(fallbackDirName || 'mod')
}

function normalizeDependencies(rawDeps) {
  if (!Array.isArray(rawDeps)) return []
  return rawDeps
    .map((d) => (typeof d === 'string' ? d.trim() : (typeof d?.id === 'string' ? d.id.trim() : '')))
    .filter(Boolean)
}

function resolveModEntryPaths(dirPath, rawManifest) {
  const candidates = []
  const pushRaw = (val) => {
    if (typeof val !== 'string') return
    const trimmed = val.trim()
    if (trimmed && !candidates.includes(trimmed)) candidates.push(trimmed)
  }
  pushRaw(rawManifest?.entry)
  pushRaw(rawManifest?.main)
  if (typeof rawManifest?.scripts === 'string') {
    pushRaw(rawManifest.scripts)
  } else if (Array.isArray(rawManifest?.scripts)) {
    for (const s of rawManifest.scripts) pushRaw(s)
  }
  if (candidates.length === 0) {
    const defaultMain = path.join(dirPath, 'scripts', 'main.js')
    if (fs.existsSync(defaultMain)) {
      candidates.push('scripts/main.js')
    }
  }

  const baseDir = path.resolve(dirPath)
  const resolved = []
  for (const rel of candidates) {
    const full = path.resolve(baseDir, rel)
    if (full !== baseDir && !full.startsWith(baseDir + path.sep)) continue
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      resolved.push(full)
    }
  }
  return resolved
}

export function discoverMods() {
  ensureModsDir()
  const entries = fs.readdirSync(MODS_DIR, { withFileTypes: true })
  const mods = []
  const seenIds = new Set()

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue

    const dirPath = path.join(MODS_DIR, entry.name)
    const manifestPath = path.join(dirPath, 'manifest.json')
    if (!fs.existsSync(manifestPath)) continue

    let raw = null
    try {
      let text = fs.readFileSync(manifestPath, 'utf8')
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
      raw = JSON.parse(text)
    } catch (err) {
      console.warn(`[Mods] Failed to parse manifest at "${manifestPath}":`, err.message)
      continue
    }

    if (!raw || typeof raw !== 'object') continue

    let modId = sanitizeModId(raw.id, entry.name)
    if (seenIds.has(modId)) {
      modId = sanitizeModId(entry.name, entry.name)
    }
    if (seenIds.has(modId)) continue
    seenIds.add(modId)

    const loadOrder = Number.isFinite(Number(raw.loadOrder ?? raw.order))
      ? Number(raw.loadOrder ?? raw.order)
      : 0
    const entryPaths = resolveModEntryPaths(dirPath, raw)

    mods.push({
      id: modId,
      dirName: entry.name,
      dirPath,
      manifestPath,
      name: String(raw.name || entry.name).trim() || entry.name,
      version: String(raw.version || '1.0.0').trim() || '1.0.0',
      author: String(raw.author || 'Unknown').trim() || 'Unknown',
      description: String(raw.description || '').trim(),
      loadOrder,
      dependencies: normalizeDependencies(raw.dependencies),
      entryPath: entryPaths[0] || null,
      entryPaths,
      folders: {
        assets: fs.existsSync(path.join(dirPath, 'assets')),
        data: fs.existsSync(path.join(dirPath, 'data')),
        recipes: fs.existsSync(path.join(dirPath, 'recipes')),
        scripts: fs.existsSync(path.join(dirPath, 'scripts')),
        texts: fs.existsSync(path.join(dirPath, 'texts')),
      },
    })
  }

  mods.sort((a, b) => {
    if (a.loadOrder !== b.loadOrder) return a.loadOrder - b.loadOrder
    return a.name.localeCompare(b.name)
  })
  return mods
}

export function resolveEnabledMods(modIds = []) {
  const discovered = discoverMods()
  const byId = new Map()
  const byDir = new Map()
  for (const mod of discovered) {
    byId.set(mod.id, mod)
    byId.set(mod.id.toLowerCase(), mod)
    byDir.set(mod.dirName, mod)
    byDir.set(mod.dirName.toLowerCase(), mod)
  }

  const normalizedIds = []
  const missingModIds = []
  const seen = new Set()

  const rawList = Array.isArray(modIds) ? modIds : []
  for (const rawId of rawList) {
    const key = String(rawId || '').trim()
    if (!key) continue
    const found = byId.get(key) || byId.get(key.toLowerCase()) || byDir.get(key) || byDir.get(key.toLowerCase())
    if (!found) {
      if (!missingModIds.includes(key)) missingModIds.push(key)
      continue
    }
    if (seen.has(found.id)) continue
    seen.add(found.id)
    normalizedIds.push(found.id)
  }

  // Order resolved mods cleanly by loadOrder, respecting listed order on ties
  const listOrder = new Map(normalizedIds.map((id, idx) => [id, idx]))
  const activeMods = normalizedIds
    .map((id) => byId.get(id))
    .filter(Boolean)
    .sort((a, b) => {
      if (a.loadOrder !== b.loadOrder) return a.loadOrder - b.loadOrder
      return (listOrder.get(a.id) ?? 0) - (listOrder.get(b.id) ?? 0)
    })

  return {
    activeMods,
    modIds: activeMods.map((m) => m.id),
    modDirs: activeMods.map((m) => m.dirPath),
    missingModIds,
  }
}

export function setActiveModProfile({ isModded = false, modIds = [] } = {}) {
  const modded = Boolean(isModded)
  if (!modded) {
    _activeProfile = {
      isModded: false,
      modIds: [],
      modDirs: [],
      activeMods: [],
      missingModIds: [],
    }
    return getActiveModProfile()
  }

  const resolved = resolveEnabledMods(modIds)
  _activeProfile = {
    isModded: true,
    modIds: resolved.modIds,
    modDirs: resolved.modDirs,
    activeMods: resolved.activeMods,
    missingModIds: resolved.missingModIds,
  }
  return getActiveModProfile()
}

export function getActiveModProfile() {
  return {
    isModded: _activeProfile.isModded,
    modIds: [..._activeProfile.modIds],
    modDirs: [..._activeProfile.modDirs],
    activeMods: [..._activeProfile.activeMods],
    missingModIds: [..._activeProfile.missingModIds],
  }
}
