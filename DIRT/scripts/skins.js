import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { createTexture2D } from './gl_utils.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SKINS_DIR = path.resolve(__dirname, '../data/skins')
const SKINS_META_FILE = path.join(SKINS_DIR, 'skins_meta.json')
const DEFAULT_SKIN_FILE = path.resolve(__dirname, '../assets/textures/entities/player.png')
const DEFAULT_FEMALE_SKIN_FILE = path.resolve(__dirname, '../assets/textures/entities/female_player.png')

export function normalizeSkinModel(raw) {
  return raw === 'female' ? 'female' : 'classic'
}

function ensureSkinsDir() {
  if (!fs.existsSync(SKINS_DIR)) fs.mkdirSync(SKINS_DIR, { recursive: true })
}

function encodeRGBAtoPNG(width, height, rgba) {
  return PNG.sync.write({
    width,
    height,
    data: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength),
  })
}

function copyPixelRect(src, srcW, sx, sy, dst, dstW, dx, dy, w, h) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sIdx = ((sy + y) * srcW + (sx + x)) * 4
      const dIdx = ((dy + y) * dstW + (dx + x)) * 4
      dst[dIdx] = src[sIdx]
      dst[dIdx + 1] = src[sIdx + 1]
      dst[dIdx + 2] = src[sIdx + 2]
      dst[dIdx + 3] = src[sIdx + 3]
    }
  }
}

export function validateAndNormalizeSkinPng(rawBuf) {
  let png
  try {
    png = PNG.sync.read(rawBuf)
  } catch (err) {
    return { ok: false, reason: 'invalid_png', message: err.message }
  }

  const w = png.width
  const h = png.height
  if ((w === 64 && h === 64) || (w === 128 && h === 128)) {
    const rgba = new Uint8Array(png.data)
    return { ok: true, width: w, height: h, rgba, pngBuffer: encodeRGBAtoPNG(w, h, rgba) }
  }
  if (w === 64 && h === 32) {
    const rgba = new Uint8Array(64 * 64 * 4)
    rgba.set(png.data.subarray(0, 64 * 32 * 4), 0)
    copyPixelRect(png.data, 64, 0, 16, rgba, 64, 16, 48, 16, 16)
    copyPixelRect(png.data, 64, 40, 16, rgba, 64, 32, 48, 16, 16)
    return { ok: true, width: 64, height: 64, rgba, pngBuffer: encodeRGBAtoPNG(64, 64, rgba) }
  }

  return { ok: false, reason: 'invalid_size', width: w, height: h }
}

export function sanitizeSkinFileName(rawName) {
  const base = path.basename(String(rawName || 'skin'), path.extname(String(rawName || 'skin')))
  return base.replace(/[^A-Za-z0-9 _.-]/g, '_').replace(/\s+/g, '_').slice(0, 28) || 'custom_skin'
}

export function expandUserPath(rawPath) {
  let s = String(rawPath || '').trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim()
  }
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    s = path.join(os.homedir(), s.slice(2))
  }
  return s
}

const MAX_REMOTE_TEXTURES = 32

export class SkinManager {
  constructor() {
    ensureSkinsDir()
    this.skins = []
    this.skinMeta = this._loadSkinMeta()
    this.glTextures = new Map()
    this.remoteTextures = new Map()
    this.worldSkins = new Map()
    this.worldSkinGL = new Map()
    this.base64Cache = new Map()
    this.refresh()
  }

  _loadSkinMeta() {
    try {
      if (!fs.existsSync(SKINS_META_FILE)) return {}
      const raw = JSON.parse(fs.readFileSync(SKINS_META_FILE, 'utf8'))
      if (!raw || typeof raw !== 'object') return {}
      const out = {}
      for (const [k, v] of Object.entries(raw)) {
        if (typeof k !== 'string' || !k || !v || typeof v !== 'object') continue
        out[k] = { model: normalizeSkinModel(v.model) }
      }
      return out
    } catch {
      return {}
    }
  }

  _saveSkinMeta() {
    try {
      ensureSkinsDir()
      fs.writeFileSync(SKINS_META_FILE, JSON.stringify(this.skinMeta, null, 2), 'utf8')
    } catch {}
  }

  getSkinModel(skinId = 'default') {
    const id = skinId || 'default'
    const stored = this.skinMeta?.[id]?.model
    if (stored === 'female' || stored === 'classic') return stored
    if (id === 'female_default') return 'female'
    const entry = this.skins.find((s) => s.id === id)
    if (entry?.defaultModel === 'female') return 'female'
    return 'classic'
  }

  setSkinModel(skinId = 'default', model = 'classic') {
    const id = skinId || 'default'
    const clean = normalizeSkinModel(model)
    this.skinMeta[id] = { ...(this.skinMeta[id] || {}), model: clean }
    this._saveSkinMeta()
    const entry = this.skins.find((s) => s.id === id)
    if (entry) entry.model = clean
    return clean
  }

  getSkinsDir() {
    ensureSkinsDir()
    return SKINS_DIR
  }

  refresh() {
    ensureSkinsDir()
    const list = [
      {
        id: 'default',
        name: 'Default Explorer',
        nameKey: 'form.ui.skins.default_name',
        builtin: true,
        filePath: DEFAULT_SKIN_FILE,
        defaultModel: 'classic',
        model: this.getSkinModel('default'),
      },
      {
        id: 'female_default',
        name: 'Female Explorer',
        nameKey: 'form.ui.skins.female_default_name',
        builtin: true,
        filePath: DEFAULT_FEMALE_SKIN_FILE,
        defaultModel: 'female',
        model: this.getSkinModel('female_default'),
      },
    ]
    let files = []
    try {
      files = fs.readdirSync(SKINS_DIR)
    } catch {
      files = []
    }
    files
      .filter((f) => f.toLowerCase().endsWith('.png'))
      .sort((a, b) => a.localeCompare(b))
      .forEach((f) => {
        const id = `custom:${f}`
        list.push({
          id,
          fileName: f,
          name: f.replace(/\.png$/i, '').replace(/_/g, ' '),
          builtin: false,
          filePath: path.join(SKINS_DIR, f),
          defaultModel: 'classic',
          model: this.getSkinModel(id),
        })
      })
    this.skins = list
    return this.skins
  }

  listSkins() {
    return this.skins
  }

  hasSkin(skinId) {
    if (!skinId || skinId === 'default' || skinId === 'female_default') return true
    return this.skins.some((s) => s.id === skinId)
  }

  resolveSkinEntry(skinId) {
    return this.skins.find((s) => s.id === skinId) || this.skins[0]
  }

  readSkinRGBA(skinId) {
    const entry = this.resolveSkinEntry(skinId)
    if (entry?.filePath && fs.existsSync(entry.filePath)) {
      try {
        const parsed = validateAndNormalizeSkinPng(fs.readFileSync(entry.filePath))
        if (parsed.ok) {
          return { width: parsed.width, height: parsed.height, data: parsed.rgba, pngBuffer: parsed.pngBuffer }
        }
      } catch {}
    }
    const fallback = new Uint8Array(64 * 64 * 4)
    for (let i = 0; i < fallback.length; i += 4) {
      fallback[i] = 190
      fallback[i + 1] = 175
      fallback[i + 2] = 150
      fallback[i + 3] = 255
    }
    return {
      width: 64,
      height: 64,
      data: fallback,
      pngBuffer: encodeRGBAtoPNG(64, 64, fallback),
    }
  }

  getSkinBase64(skinId) {
    const id = this.hasSkin(skinId) ? (skinId || 'default') : 'default'
    if (this.base64Cache.has(id)) return this.base64Cache.get(id)
    const info = this.readSkinRGBA(id)
    const b64 = info.pngBuffer ? info.pngBuffer.toString('base64') : ''
    if (b64) this.base64Cache.set(id, b64)
    return b64
  }

  uploadSkinGL(gl, width, height, rgbaData) {
    return { texture: createTexture2D(gl, width, height, rgbaData), width, height }
  }

  getGLTexture(gl, skinId = 'default') {
    const id = this.hasSkin(skinId) ? (skinId || 'default') : 'default'
    if (this.glTextures.has(id)) return this.glTextures.get(id)
    const rgba = this.readSkinRGBA(id)
    const entry = this.uploadSkinGL(gl, rgba.width, rgba.height, rgba.data)
    this.glTextures.set(id, entry)
    return entry
  }

  getRemoteGLTexture(gl, cacheKey, base64Png) {
    if (!base64Png) return this.getGLTexture(gl, 'default')
    const key = `${cacheKey}:${base64Png.length}:${base64Png.slice(0, 24)}`
    if (this.remoteTextures.has(key)) {
      const existing = this.remoteTextures.get(key)
      this.remoteTextures.delete(key)
      this.remoteTextures.set(key, existing)
      return existing
    }
    try {
      const parsed = validateAndNormalizeSkinPng(Buffer.from(base64Png, 'base64'))
      if (parsed.ok) {
        while (this.remoteTextures.size >= MAX_REMOTE_TEXTURES) {
          const oldestKey = this.remoteTextures.keys().next().value
          const oldest = this.remoteTextures.get(oldestKey)
          if (gl && oldest?.texture) gl.deleteTexture(oldest.texture)
          this.remoteTextures.delete(oldestKey)
        }
        const entry = this.uploadSkinGL(gl, parsed.width, parsed.height, parsed.rgba)
        this.remoteTextures.set(key, entry)
        return entry
      }
    } catch {}
    return this.getGLTexture(gl, 'default')
  }

  evictRemoteSkins(cacheKeyPrefix, gl = null) {
    if (!cacheKeyPrefix) return
    const matchPrefix = `${cacheKeyPrefix}:`
    for (const [key, entry] of this.remoteTextures.entries()) {
      if (key.startsWith(matchPrefix)) {
        if (gl && entry?.texture) gl.deleteTexture(entry.texture)
        this.remoteTextures.delete(key)
      }
    }
  }

  computeSkinKey(base64Png) {
    const hash = crypto
      .createHash('sha256')
      .update(String(base64Png || ''), 'utf8')
      .digest('hex')
      .slice(0, 16)
    return `skin_${hash}`
  }

  cacheWorldSkin(base64Png, preferredKey = null, gl = null) {
    if (!base64Png || typeof base64Png !== 'string') return null
    try {
      const parsed = validateAndNormalizeSkinPng(Buffer.from(base64Png, 'base64'))
      if (!parsed.ok || !parsed.pngBuffer) return null
      const cleanB64 = parsed.pngBuffer.toString('base64')
      const validPref = typeof preferredKey === 'string' && /^skin_[a-f0-9]{8,40}$/i.test(preferredKey)
        ? preferredKey
        : null
      const key = validPref || this.computeSkinKey(cleanB64)
      const prev = this.worldSkins.get(key)
      if (prev !== cleanB64) {
        this.worldSkins.set(key, cleanB64)
        if (this.worldSkinGL.has(key)) {
          const oldEntry = this.worldSkinGL.get(key)
          if (gl && oldEntry?.texture) gl.deleteTexture(oldEntry.texture)
          this.worldSkinGL.delete(key)
        }
      }
      return key
    } catch {
      return null
    }
  }

  hasWorldSkin(skinKey) {
    return Boolean(typeof skinKey === 'string' && skinKey && this.worldSkins.has(skinKey))
  }

  getWorldSkinBase64(skinKey) {
    if (typeof skinKey !== 'string' || !skinKey) return null
    return this.worldSkins.get(skinKey) || null
  }

  getWorldSkinGLTexture(gl, skinKey) {
    if (!gl || typeof skinKey !== 'string' || !skinKey) {
      return this.getGLTexture(gl, 'default')
    }
    if (this.worldSkinGL.has(skinKey)) return this.worldSkinGL.get(skinKey)
    const base64Png = this.worldSkins.get(skinKey)
    if (!base64Png) return this.getGLTexture(gl, 'default')
    try {
      const parsed = validateAndNormalizeSkinPng(Buffer.from(base64Png, 'base64'))
      if (parsed.ok) {
        const entry = this.uploadSkinGL(gl, parsed.width, parsed.height, parsed.rgba)
        this.worldSkinGL.set(skinKey, entry)
        return entry
      }
    } catch {}
    return this.getGLTexture(gl, 'default')
  }

  exportWorldSkins(referencedKeys = null) {
    const out = {}
    const filterSet = referencedKeys
      ? (referencedKeys instanceof Set ? referencedKeys : new Set(referencedKeys))
      : null
    for (const [key, b64] of this.worldSkins.entries()) {
      if (filterSet && !filterSet.has(key)) continue
      if (typeof b64 === 'string' && b64.length > 0) {
        out[key] = b64
      }
    }
    return out
  }

  importWorldSkins(mapObj, gl = null) {
    if (!mapObj || typeof mapObj !== 'object') return 0
    let count = 0
    for (const [key, b64] of Object.entries(mapObj)) {
      if (typeof b64 !== 'string' || b64.length === 0) continue
      if (this.cacheWorldSkin(b64, key, gl)) count++
    }
    return count
  }

  clearWorldSkins(gl = null) {
    if (gl) {
      for (const e of this.worldSkinGL.values()) {
        if (e?.texture) gl.deleteTexture(e.texture)
      }
    }
    this.worldSkinGL.clear()
    this.worldSkins.clear()
  }

  importSkinFromPath(rawPath, gl = null, model = 'classic') {
    ensureSkinsDir()
    const expanded = expandUserPath(rawPath)
    if (!expanded || !fs.existsSync(expanded)) return { ok: false, reason: 'not_found' }
    let stat
    try {
      stat = fs.statSync(expanded)
    } catch {
      return { ok: false, reason: 'not_found' }
    }
    if (!stat.isFile()) return { ok: false, reason: 'not_found' }
    if (stat.size > 1024 * 1024) return { ok: false, reason: 'too_large' }

    let raw
    try {
      raw = fs.readFileSync(expanded)
    } catch (err) {
      return { ok: false, reason: 'read_failed', message: err.message }
    }

    const parsed = validateAndNormalizeSkinPng(raw)
    if (!parsed.ok) return parsed

    const base = sanitizeSkinFileName(path.basename(expanded))
    let targetName = `${base}.png`
    let idx = 1
    while (fs.existsSync(path.join(SKINS_DIR, targetName))) {
      targetName = `${base}_${idx}.png`
      idx++
    }

    fs.writeFileSync(path.join(SKINS_DIR, targetName), parsed.pngBuffer)
    const id = `custom:${targetName}`
    this.setSkinModel(id, model)
    this.base64Cache.delete(id)
    if (gl && this.glTextures.has(id)) {
      const old = this.glTextures.get(id)
      if (old?.texture) gl.deleteTexture(old.texture)
      this.glTextures.delete(id)
    }
    this.refresh()
    return { ok: true, skin: this.resolveSkinEntry(id) }
  }

  deleteSkin(skinId, gl = null) {
    if (!skinId || skinId === 'default' || skinId === 'female_default') return false
    const entry = this.resolveSkinEntry(skinId)
    if (!entry || entry.builtin || !entry.filePath) return false
    try {
      if (fs.existsSync(entry.filePath)) fs.unlinkSync(entry.filePath)
    } catch {
      return false
    }
    if (this.skinMeta?.[skinId]) {
      delete this.skinMeta[skinId]
      this._saveSkinMeta()
    }
    this.base64Cache.delete(skinId)
    if (gl && this.glTextures.has(skinId)) {
      const old = this.glTextures.get(skinId)
      if (old?.texture) gl.deleteTexture(old.texture)
      this.glTextures.delete(skinId)
    }
    this.refresh()
    return true
  }

  pickSkinFileNative() {
    return new Promise((resolve) => {
      const platform = process.platform
      let cmd
      let args

      if (platform === 'win32') {
        cmd = 'powershell.exe'
        args = [
          '-NoProfile',
          '-STA',
          '-Command',
          'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = "PNG Skins (*.png)|*.png"; $d.Title = "Select Player Skin PNG"; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }',
        ]
      } else if (platform === 'darwin') {
        cmd = 'osascript'
        args = ['-e', 'POSIX path of (choose file of type {"public.png"} with prompt "Select Player Skin PNG")']
      } else {
        cmd = 'zenity'
        args = ['--file-selection', '--title=Select Player Skin PNG', '--file-filter=PNG Skins (*.png) | *.png']
      }

      try {
        const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
        let stdout = ''
        child.stdout.on('data', (d) => { stdout += d.toString() })
        child.on('error', (err) => resolve({ ok: false, unsupported: true, reason: 'picker_unavailable', message: err.message }))
        child.on('close', (code) => {
          const picked = stdout.trim()
          resolve(code === 0 && picked ? { ok: true, filePath: picked } : { ok: false, canceled: true })
        })
      } catch (err) {
        resolve({ ok: false, unsupported: true, reason: 'picker_unavailable', message: err.message })
      }
    })
  }

  dispose(gl) {
    if (gl) {
      for (const e of this.glTextures.values()) if (e?.texture) gl.deleteTexture(e.texture)
      for (const e of this.remoteTextures.values()) if (e?.texture) gl.deleteTexture(e.texture)
      for (const e of this.worldSkinGL.values()) if (e?.texture) gl.deleteTexture(e.texture)
    }
    this.glTextures.clear()
    this.remoteTextures.clear()
    this.worldSkinGL.clear()
    this.worldSkins.clear()
    this.base64Cache.clear()
  }
}
