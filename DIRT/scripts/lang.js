import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const TEXTS_DIR = path.resolve(__dirname, '../texts')
const DATA_CREDITS_PATH = path.resolve(__dirname, '../data/credits.txt')
const TEXT_CREDITS_PATH = path.join(TEXTS_DIR, 'credits.txt')
const DEFAULT_LOCALE = 'en_US'

const localeMaps = new Map()
let currentLocale = DEFAULT_LOCALE
let cachedCreditsPath = ''
let cachedCreditsMtime = -1
let cachedCreditsLines = []
let _modLangState = { isModded: false, modDirs: [] }

const VANILLA_CONTENT_KEY_PREFIXES = [
  'block.',
  'item.',
  'entity.',
  'biome.',
  'achievement.',
  'perk.',
  'credit.',
  'syslog.',
  'form.ui.vending.item.',
  'form.ui.journal.',
  'form.ui.computer.syslog.',
]

function isVanillaContentKey(key) {
  for (let i = 0; i < VANILLA_CONTENT_KEY_PREFIXES.length; i++) {
    if (key.startsWith(VANILLA_CONTENT_KEY_PREFIXES[i])) return true
  }
  return false
}

function parseLangFile(rawText) {
  const map = new Map()
  const lines = String(rawText || '').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue
    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue
    const key = line.slice(0, eqIdx).trim()
    let val = line.slice(eqIdx + 1)
    if (val.endsWith('\r')) val = val.slice(0, -1)
    // Support inline comments only if preceded by tab/comment marker? Keep literal text, unescape \n and \t
    val = val.replace(/\\n/g, '\n').replace(/\\t/g, '\t')
    if (key) map.set(key, val)
  }
  return map
}

export function loadLang(locale = DEFAULT_LOCALE, forceReload = false) {
  const cleanLocale = String(locale || DEFAULT_LOCALE).replace(/[^a-zA-Z0-9_-]/g, '') || DEFAULT_LOCALE
  if (!forceReload && localeMaps.has(cleanLocale)) {
    return localeMaps.get(cleanLocale)
  }
  const filePath = path.join(TEXTS_DIR, `${cleanLocale}.lang`)
  let map = new Map()
  try {
    if (fs.existsSync(filePath)) {
      map = parseLangFile(fs.readFileSync(filePath, 'utf8'))
    }
  } catch {
    map = new Map()
  }

  if (_modLangState.isModded) {
    for (const key of Array.from(map.keys())) {
      if (isVanillaContentKey(key)) {
        map.delete(key)
      }
    }
    for (const modDir of _modLangState.modDirs) {
      const modLangPath = path.join(modDir, 'texts', `${cleanLocale}.lang`)
      if (!fs.existsSync(modLangPath)) continue
      try {
        const modMap = parseLangFile(fs.readFileSync(modLangPath, 'utf8'))
        for (const [k, v] of modMap.entries()) {
          map.set(k, v)
        }
      } catch {
        // Skip invalid mod localization file
      }
    }
  }

  localeMaps.set(cleanLocale, map)
  return map
}

export function setModLangProfile({ isModded = false, modDirs = [] } = {}) {
  _modLangState = {
    isModded: Boolean(isModded),
    modDirs: Array.isArray(modDirs) ? modDirs.filter((d) => typeof d === 'string' && d) : [],
  }
  localeMaps.clear()
  cachedCreditsPath = ''
  cachedCreditsMtime = -1
  cachedCreditsLines = []
  loadLang(DEFAULT_LOCALE, true)
  if (currentLocale !== DEFAULT_LOCALE) {
    loadLang(currentLocale, true)
  }
}

export function getAvailableLocales() {
  try {
    if (!fs.existsSync(TEXTS_DIR)) return [DEFAULT_LOCALE]
    const list = fs
      .readdirSync(TEXTS_DIR)
      .filter((f) => f.endsWith('.lang'))
      .map((f) => path.basename(f, '.lang'))
      .sort()
    return list.length > 0 ? list : [DEFAULT_LOCALE]
  } catch {
    return [DEFAULT_LOCALE]
  }
}

export function setLocale(locale = DEFAULT_LOCALE) {
  const clean = String(locale || DEFAULT_LOCALE).replace(/[^a-zA-Z0-9_-]/g, '') || DEFAULT_LOCALE
  loadLang(DEFAULT_LOCALE)
  loadLang(clean)
  currentLocale = clean
  return currentLocale
}

export function getCurrentLocale() {
  return currentLocale
}

export function hasLangKey(key) {
  if (typeof key !== 'string' || !key) return false
  const activeMap = loadLang(currentLocale)
  if (activeMap.has(key)) return true
  if (currentLocale !== DEFAULT_LOCALE) {
    return loadLang(DEFAULT_LOCALE).has(key)
  }
  return false
}

function formatTemplate(template, params) {
  let out = String(template ?? '')
  if (params === null || params === undefined) return out

  if (Array.isArray(params)) {
    let seq = 0
    out = out.replace(/%s/g, () => {
      const val = seq < params.length ? params[seq] : ''
      seq++
      return String(val ?? '')
    })
    out = out.replace(/\{(\d+)\}/g, (m, idxStr) => {
      const idx = Number(idxStr)
      return idx >= 0 && idx < params.length ? String(params[idx] ?? '') : m
    })
    return out
  }

  if (typeof params === 'object') {
    out = out.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, name) => {
      if (Object.prototype.hasOwnProperty.call(params, name)) {
        return String(params[name] ?? '')
      }
      return m
    })
    return out
  }

  return out.replace(/%s|\{0\}/g, String(params))
}

export function t(key, params = null, fallback = null) {
  if (typeof key !== 'string' || !key) return fallback !== null ? String(fallback) : ''
  const activeMap = loadLang(currentLocale)
  let template
  if (activeMap.has(key)) {
    template = activeMap.get(key)
  } else {
    const baseMap = loadLang(DEFAULT_LOCALE)
    if (baseMap.has(key)) {
      template = baseMap.get(key)
    } else {
      template = fallback !== null && fallback !== undefined ? fallback : key
    }
  }
  return formatTemplate(template, params)
}

export function resolveText(textOrKey, params = null, fallback = null) {
  if (typeof textOrKey !== 'string') {
    return fallback !== null ? formatTemplate(fallback, params) : ''
  }
  if (hasLangKey(textOrKey)) {
    return t(textOrKey, params, fallback)
  }
  return formatTemplate(textOrKey, params)
}

export function getAllLangEntries(locale = currentLocale) {
  const base = Object.fromEntries(loadLang(DEFAULT_LOCALE).entries())
  if (locale === DEFAULT_LOCALE) return base
  const active = Object.fromEntries(loadLang(locale).entries())
  return { ...base, ...active }
}

export function parseCreditsText(rawText) {
  const normalized = String(rawText ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, '-')
  const rawLines = normalized.split(/\r?\n/)
  const out = []
  let inBlockComment = false
  let prevBlank = true

  for (let li = 0; li < rawLines.length; li++) {
    const src = rawLines[li]
    let clean = ''
    let hadComment = false

    for (let ci = 0; ci < src.length; ci++) {
      if (inBlockComment) {
        hadComment = true
        if (src[ci] === '*' && src[ci + 1] === '/') {
          inBlockComment = false
          ci++
        }
        continue
      }

      if (src[ci] === '/' && src[ci + 1] === '*') {
        hadComment = true
        inBlockComment = true
        ci++
        continue
      }

      const prevIsSpaceOrStart = ci === 0 || /\s/.test(src[ci - 1])
      if (prevIsSpaceOrStart && (src[ci] === '#' || src[ci] === ';' || (src[ci] === '/' && src[ci + 1] === '/'))) {
        hadComment = true
        break
      }

      clean += src[ci]
    }

    const trimmed = clean.trim()
    if (!trimmed) {
      if (!hadComment && !prevBlank) {
        out.push('')
        prevBlank = true
      }
      continue
    }

    out.push(trimmed)
    prevBlank = false
  }

  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop()
  }
  return out
}

export function loadCreditsLines(forceReload = false) {
  let targetPath = null
  if (_modLangState.isModded) {
    for (let i = _modLangState.modDirs.length - 1; i >= 0; i--) {
      const modData = path.join(_modLangState.modDirs[i], 'data', 'credits.txt')
      const modText = path.join(_modLangState.modDirs[i], 'texts', 'credits.txt')
      if (fs.existsSync(modData)) {
        targetPath = modData
        break
      }
      if (fs.existsSync(modText)) {
        targetPath = modText
        break
      }
    }
  } else {
    targetPath = fs.existsSync(DATA_CREDITS_PATH)
      ? DATA_CREDITS_PATH
      : (fs.existsSync(TEXT_CREDITS_PATH) ? TEXT_CREDITS_PATH : null)
  }

  if (!targetPath) {
    cachedCreditsPath = ''
    cachedCreditsMtime = -1
    cachedCreditsLines = []
    return cachedCreditsLines
  }

  try {
    const stat = fs.statSync(targetPath)
    if (!forceReload && targetPath === cachedCreditsPath && stat.mtimeMs === cachedCreditsMtime) {
      return cachedCreditsLines
    }
    const raw = fs.readFileSync(targetPath, 'utf8')
    cachedCreditsPath = targetPath
    cachedCreditsMtime = stat.mtimeMs
    cachedCreditsLines = parseCreditsText(raw)
  } catch {
    if (forceReload) {
      cachedCreditsLines = []
    }
  }
  return cachedCreditsLines
}

// Preload default en_US dictionary at import time
loadLang(DEFAULT_LOCALE)
