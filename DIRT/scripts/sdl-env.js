import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Imported before @kmamal/sdl so SDL_AUDIODRIVER is applied prior to SDL initialization.
// On Windows, SDL2 defaults to WASAPI which can silently fail on USB audio interfaces
// (e.g. PreSonus AudioBox USB) and virtual audio cables; DirectSound routes cleanly through Windows audio.
if (process.platform === 'win32' && !process.env.SDL_AUDIODRIVER) {
  process.env.SDL_AUDIODRIVER = 'directsound'
}

export const SDL_BENIGN_CRC_REGEX = /SDL silent error:\s*Unexpected controller element crc/i

export function stripSdlControllerCrc(text) {
  if (typeof text !== 'string' || !/crc:/i.test(text)) return text
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!/crc:/i.test(line)) return line
      return line
        .replace(/(?:^|,)crc:[^,\r\n]*/gi, '')
        .replace(/^,+/, '')
        .replace(/,+/g, ',')
    })
    .join('\n')
}

// Strip newer SDL 2.26+ `crc:` mapping fields from SDL_GAMECONTROLLERCONFIG so older SDL2 builds
// bundled by @kmamal/sdl do not emit `SDL silent error: Unexpected controller element crc`.
if (typeof process.env.SDL_GAMECONTROLLERCONFIG === 'string' && /crc:/i.test(process.env.SDL_GAMECONTROLLERCONFIG)) {
  process.env.SDL_GAMECONTROLLERCONFIG = stripSdlControllerCrc(process.env.SDL_GAMECONTROLLERCONFIG)
}

// Also sanitize SDL_GAMECONTROLLERCONFIG_FILE if set (e.g. by Steam or desktop controller DBs)
if (typeof process.env.SDL_GAMECONTROLLERCONFIG_FILE === 'string' && process.env.SDL_GAMECONTROLLERCONFIG_FILE.trim()) {
  try {
    const srcPath = process.env.SDL_GAMECONTROLLERCONFIG_FILE
    if (fs.existsSync(srcPath)) {
      const rawDb = fs.readFileSync(srcPath, 'utf8')
      if (/crc:/i.test(rawDb)) {
        const sanitized = stripSdlControllerCrc(rawDb)
        const tmpDbPath = path.join(os.tmpdir(), 'binary_sdl_gamecontrollerconfig.txt')
        fs.writeFileSync(tmpDbPath, sanitized, 'utf8')
        process.env.SDL_GAMECONTROLLERCONFIG_FILE = tmpDbPath
      }
    }
  } catch {
    // Best-effort sanitization; never block startup if external DB file is unreadable
  }
}

// Suppress benign SDL2.26 `crc:` mapping warnings emitted by @kmamal/sdl's internal controller DB on init/connect
const SDL_CONSOLE_FILTER_MARK = Symbol.for('binary.sdlCrcConsoleFiltered')
if (!console.error?.[SDL_CONSOLE_FILTER_MARK]) {
  const prevError = console.error.bind(console)
  const prevWarn = console.warn.bind(console)
  const isBenignCrcMsg = (args) => {
    if (!args || args.length === 0) return false
    const joined = args.map((a) => (typeof a === 'string' ? a : String(a ?? ''))).join(' ')
    return SDL_BENIGN_CRC_REGEX.test(joined)
  }
  const filteredError = (...args) => {
    if (isBenignCrcMsg(args)) return
    return prevError(...args)
  }
  filteredError[SDL_CONSOLE_FILTER_MARK] = true
  console.error = filteredError

  if (!console.warn?.[SDL_CONSOLE_FILTER_MARK]) {
    const filteredWarn = (...args) => {
      if (isBenignCrcMsg(args)) return
      return prevWarn(...args)
    }
    filteredWarn[SDL_CONSOLE_FILTER_MARK] = true
    console.warn = filteredWarn
  }
}
