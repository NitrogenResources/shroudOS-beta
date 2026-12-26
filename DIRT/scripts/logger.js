import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_LOG_DIR = path.resolve(__dirname, '..', 'logs')

function pad2(n) {
  return String(n).padStart(2, '0')
}

function formatTimestamp(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

function formatFileStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}`
}

function serializeArg(arg) {
  if (arg instanceof Error) {
    return arg.stack || `${arg.name}: ${arg.message}`
  }
  if (typeof arg === 'string') return arg
  if (arg === undefined) return 'undefined'
  if (arg === null) return 'null'
  try {
    return JSON.stringify(arg)
  } catch {
    return String(arg)
  }
}

function normalizeError(errOrMsg) {
  if (errOrMsg instanceof Error) {
    const stackLines = (errOrMsg.stack || `${errOrMsg.name}: ${errOrMsg.message}`).split('\n')
    return {
      summary: `${errOrMsg.name || 'Error'}: ${errOrMsg.message || String(errOrMsg)}`,
      detail: errOrMsg.stack || `${errOrMsg.name}: ${errOrMsg.message}`,
      topFrame: (stackLines[1] || '').trim(),
    }
  }
  const msg = serializeArg(errOrMsg)
  return {
    summary: msg,
    detail: msg,
    topFrame: '',
  }
}

class GameLogger {
  constructor() {
    this.logDir = DEFAULT_LOG_DIR
    this.latestPath = path.join(DEFAULT_LOG_DIR, 'latest.log')
    this.maxSessionFiles = 10
    this.maxBytes = 5 * 1024 * 1024
    this.bytesWritten = 0
    this.capped = false
    this.initialized = false
    this.closed = false
    this.inWrite = false

    this._contextProvider = null
    this._onError = null
    this._origConsole = {
      log: console.log.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
    }
    this._consoleMirrored = false
    this._globalHandlersInstalled = false

    // Error deduplication so a repeating error in frame()/input does not flood disk or terminal
    this._dedup = new Map()
    this._dedupFlushIntervalMs = 15000
    this._lastDedupFlushMs = Date.now()
    this._uncaughtTimes = []
    this._fatalTriggered = false
  }

  init({ logDir = DEFAULT_LOG_DIR, maxSessionFiles = 10, maxBytes = 5 * 1024 * 1024 } = {}) {
    if (this.initialized) return this
    this.logDir = logDir
    this.latestPath = path.join(logDir, 'latest.log')
    this.maxSessionFiles = maxSessionFiles
    this.maxBytes = maxBytes
    this.bytesWritten = 0
    this.capped = false
    this.closed = false

    try {
      fs.mkdirSync(this.logDir, { recursive: true })
      this._rotatePreviousLatest()
      const header = [
        '================================================================',
        `shroudOS / PROJECT NOCLIP SESSION LOG`,
        `Started  : ${formatTimestamp()}`,
        `Node     : ${process.version} (${process.platform}/${process.arch})`,
        `PID      : ${process.pid}`,
        `CWD      : ${process.cwd()}`,
        `LogFile  : ${this.latestPath}`,
        '================================================================',
        '',
      ].join('\n')
      fs.writeFileSync(this.latestPath, header, 'utf8')
      this.bytesWritten = Buffer.byteLength(header, 'utf8')
    } catch (err) {
      this._origConsole.error('[logger] Failed to initialize log file:', err?.message || err)
    }

    this.initialized = true
    return this
  }

  _rotatePreviousLatest() {
    try {
      if (!fs.existsSync(this.latestPath)) return
      const stat = fs.statSync(this.latestPath)
      if (stat.size === 0) return
      const stamp = formatFileStamp(stat.mtime || new Date())
      let archivePath = path.join(this.logDir, `session_${stamp}.log`)
      let suffix = 1
      while (fs.existsSync(archivePath) && suffix < 50) {
        archivePath = path.join(this.logDir, `session_${stamp}_${suffix}.log`)
        suffix++
      }
      fs.renameSync(this.latestPath, archivePath)

      const files = fs
        .readdirSync(this.logDir)
        .filter((f) => f.startsWith('session_') && f.endsWith('.log'))
        .map((f) => {
          const full = path.join(this.logDir, f)
          let mtime = 0
          try {
            mtime = fs.statSync(full).mtimeMs
          } catch {}
          return { full, mtime }
        })
        .sort((a, b) => b.mtime - a.mtime)

      for (let i = this.maxSessionFiles; i < files.length; i++) {
        try {
          fs.unlinkSync(files[i].full)
        } catch {}
      }
    } catch {}
  }

  setContextProvider(fn) {
    this._contextProvider = typeof fn === 'function' ? fn : null
  }

  setOnError(fn) {
    this._onError = typeof fn === 'function' ? fn : null
  }

  _getContextSuffix() {
    if (!this._contextProvider) return ''
    try {
      const ctx = this._contextProvider()
      if (!ctx || typeof ctx !== 'object') return ''
      const parts = []
      if (ctx.mode) parts.push(`mode=${ctx.mode}`)
      if (ctx.dim) parts.push(`dim=${ctx.dim}`)
      if (ctx.world) parts.push(`world=${ctx.world}`)
      if (ctx.lan) parts.push(`lan=${ctx.lan}`)
      if (Array.isArray(ctx.pos) && ctx.pos.length === 3) {
        const px = Number.isFinite(ctx.pos[0]) ? ctx.pos[0].toFixed(1) : '?'
        const py = Number.isFinite(ctx.pos[1]) ? ctx.pos[1].toFixed(1) : '?'
        const pz = Number.isFinite(ctx.pos[2]) ? ctx.pos[2].toFixed(1) : '?'
        parts.push(`pos=${px},${py},${pz}`)
      }
      return parts.length > 0 ? ` [${parts.join(' ')}]` : ''
    } catch {
      return ''
    }
  }

  _appendRaw(line) {
    if (!this.initialized) this.init()
    if (this.capped || this.inWrite) return
    this.inWrite = true
    try {
      const text = line.endsWith('\n') ? line : `${line}\n`
      const byteLen = Buffer.byteLength(text, 'utf8')
      if (this.bytesWritten + byteLen > this.maxBytes) {
        const notice = `[${formatTimestamp()}] [WARN] [logger] Log size limit (${this.maxBytes} bytes) reached; further file entries suppressed for this session.\n`
        fs.appendFileSync(this.latestPath, notice, 'utf8')
        this.capped = true
        return
      }
      fs.appendFileSync(this.latestPath, text, 'utf8')
      this.bytesWritten += byteLen
    } catch {
      // Never let logging failures throw back into gameplay
    } finally {
      this.inWrite = false
    }
  }

  _writeEntry(level, source, message, extra = null, { echo = true, includeContext = false } = {}) {
    const ts = formatTimestamp()
    const ctxSuffix = includeContext ? this._getContextSuffix() : ''
    const extraStr = extra ? ` | ${serializeArg(extra)}` : ''
    const line = `[${ts}] [${level}] [${source}]${ctxSuffix} ${message}${extraStr}`
    this._appendRaw(line)
    if (echo) {
      try {
        if (level === 'ERROR') this._origConsole.error(line)
        else if (level === 'WARN') this._origConsole.warn(line)
        else this._origConsole.log(line)
      } catch {}
    }
  }

  info(source, message, extra = null) {
    this._writeEntry('INFO', source, serializeArg(message), extra, { echo: true, includeContext: false })
  }

  event(source, message, extra = null) {
    this._writeEntry('EVENT', source, serializeArg(message), extra, { echo: false, includeContext: true })
  }

  warn(source, message, extra = null) {
    this._writeEntry('WARN', source, serializeArg(message), extra, { echo: true, includeContext: true })
  }

  error(source, errOrMsg, extra = null) {
    const norm = normalizeError(errOrMsg)
    const now = Date.now()
    const dedupKey = `${source}|${norm.summary}|${norm.topFrame}`

    if (now - this._lastDedupFlushMs >= this._dedupFlushIntervalMs) {
      this.flushDedupSummary()
    }

    const existing = this._dedup.get(dedupKey)
    if (existing) {
      existing.count++
      existing.lastMs = now
      // Keep error callback gently throttled even on repeated errors
      if (this._onError && now - existing.lastToastMs >= 5000) {
        existing.lastToastMs = now
        try {
          this._onError(source, norm.summary, existing.count)
        } catch {}
      }
      return
    }

    this._dedup.set(dedupKey, {
      source,
      summary: norm.summary,
      count: 0,
      firstMs: now,
      lastMs: now,
      lastToastMs: now,
    })

    // Prune dedup table if lots of unique errors occur
    if (this._dedup.size > 128) {
      this.flushDedupSummary()
      this._dedup.clear()
    }

    this._writeEntry('ERROR', source, norm.detail, extra, { echo: true, includeContext: true })
    if (this._onError) {
      try {
        this._onError(source, norm.summary, 1)
      } catch {}
    }
  }

  flushDedupSummary() {
    this._lastDedupFlushMs = Date.now()
    for (const [key, entry] of this._dedup.entries()) {
      if (entry.count > 0) {
        this._writeEntry(
          'WARN',
          entry.source,
          `Previous error repeated ${entry.count} more time(s): ${entry.summary}`,
          null,
          { echo: true, includeContext: false }
        )
        entry.count = 0
      } else if (this._lastDedupFlushMs - entry.lastMs > 60000) {
        this._dedup.delete(key)
      }
    }
  }

  installConsoleMirror() {
    if (this._consoleMirrored) return
    this._consoleMirrored = true

    const wrap = (level, origFn) => (...args) => {
      try {
        origFn(...args)
      } catch {}
      if (this.inWrite) return
      const msg = args.map(serializeArg).join(' ')
      if (/SDL silent error:\s*Unexpected controller element crc/i.test(msg)) return
      this._writeEntry(level, 'console', msg, null, { echo: false, includeContext: level === 'ERROR' })
    }

    console.log = wrap('INFO', this._origConsole.log)
    console.warn = wrap('WARN', this._origConsole.warn)
    console.error = wrap('ERROR', this._origConsole.error)
  }

  installGlobalHandlers({ onFatal = null } = {}) {
    if (this._globalHandlersInstalled) return
    this._globalHandlersInstalled = true

    process.on('uncaughtException', (err, origin) => {
      this.error(`uncaught:${origin || 'exception'}`, err)
      const now = Date.now()
      this._uncaughtTimes.push(now)
      while (this._uncaughtTimes.length > 0 && now - this._uncaughtTimes[0] > 2000) {
        this._uncaughtTimes.shift()
      }
      if (!this._fatalTriggered && this._uncaughtTimes.length >= 12) {
        this._fatalTriggered = true
        this._writeEntry('ERROR', 'logger', 'Crash storm detected (12+ uncaught errors in 2s). Running emergency shutdown.', null, { echo: true, includeContext: true })
        this.flushDedupSummary()
        try {
          onFatal?.(err)
        } catch {}
      }
    })

    process.on('unhandledRejection', (reason) => {
      this.error('unhandledRejection', reason)
    })

    process.on('exit', (code) => {
      if (!this.closed) {
        this.flushDedupSummary()
        this._writeEntry('EVENT', 'engine', `Process exiting with code ${code}`, null, { echo: false, includeContext: false })
        this.closed = true
      }
    })
  }

  runSafe(source, fn, fallback = undefined) {
    try {
      return fn()
    } catch (err) {
      this.error(source, err)
      return fallback
    }
  }

  wrapEventHandler(source, fn) {
    return (...args) => {
      try {
        return fn(...args)
      } catch (err) {
        this.error(source, err)
        return undefined
      }
    }
  }

  close(reason = 'normal') {
    if (this.closed) return
    this.flushDedupSummary()
    this._writeEntry('EVENT', 'engine', `Session closed (${reason})`, null, { echo: false, includeContext: false })
    this.closed = true
  }
}

export const logger = new GameLogger()
export { GameLogger }
