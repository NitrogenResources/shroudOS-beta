import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import sdl from '@kmamal/sdl'
import { Registry } from './registry.js'
import { clamp, fastTanh } from './utils.js'
export { fastTanh }
import {
  createDefaultAcoustics,
  probeAcousticSpace,
  computeSoundOcclusion,
  StereoReverbBus,
} from './acoustics.js'
import { loadOggAsMonoFloat, resampleMonoFloat, disposeOggDecoders } from './ogg_decoder.js'

export { loadOggAsMonoFloat }

export const SAMPLE_RATE = 44100

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SOUNDS_DIR = path.resolve(__dirname, '../assets/sounds')

const IS_MOBILE_AUDIO = Boolean(globalThis.__IOS_TOUCH_DEFAULT__)
const DEBUG_AUDIO = process.env.DEBUG_AUDIO === '1'
const CHANNELS = 2
const MAX_ACTIVE_VOICES = IS_MOBILE_AUDIO ? 16 : 32
const CHUNK_FRAMES = 512
const TARGET_QUEUED_FRAMES = 4096

const AMBIENT_DEFAULTS = {
  volume: [0.35, 0.55],
  pitch: [0.94, 1.06],
  pan: 0.35,
  minGap: 6,
  maxGap: 18,
}
const AMBIENT_SWITCH_DELAY = 1.5
const AMBIENT_FADE_SECONDS = 1.2



export function loadWavAsMonoFloat(filePath) {
  const buf = fs.readFileSync(filePath)
  if (buf.length < 44) throw new Error('WAV too short')
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a RIFF/WAVE file')
  }

  let offset = 12
  let audioFormat = 1
  let numChannels = 1
  let sampleRate = SAMPLE_RATE
  let bitsPerSample = 16
  let dataStart = -1
  let dataSize = 0

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4)
    const chunkSize = buf.readUInt32LE(offset + 4)
    const body = offset + 8
    if (chunkId === 'fmt ' && chunkSize >= 16) {
      audioFormat = buf.readUInt16LE(body)
      numChannels = buf.readUInt16LE(body + 2)
      sampleRate = buf.readUInt32LE(body + 4)
      bitsPerSample = buf.readUInt16LE(body + 14)
    } else if (chunkId === 'data') {
      dataStart = body
      dataSize = Math.min(chunkSize, buf.length - body)
      break
    }
    offset = body + chunkSize + (chunkSize & 1)
  }

  if (dataStart < 0 || dataSize <= 0) throw new Error('Missing data chunk')
  if (audioFormat !== 1 && audioFormat !== 3) throw new Error(`Unsupported WAV format ${audioFormat}`)

  const bytesPerSample = Math.max(1, bitsPerSample >> 3)
  const frameSize = bytesPerSample * numChannels
  const srcFrames = Math.floor(dataSize / frameSize)
  const monoSrc = new Float32Array(srcFrames)

  if (audioFormat === 1 && bitsPerSample === 16) {
    const inv32768 = 1 / 32768
    if (numChannels === 1) {
      for (let i = 0, p = dataStart; i < srcFrames; i++, p += 2) {
        const s = ((buf[p] | (buf[p + 1] << 8)) << 16) >> 16
        monoSrc[i] = s * inv32768
      }
    } else if (numChannels === 2) {
      const inv65536 = 1 / 65536
      for (let i = 0, p = dataStart; i < srcFrames; i++, p += 4) {
        const s0 = ((buf[p] | (buf[p + 1] << 8)) << 16) >> 16
        const s1 = ((buf[p + 2] | (buf[p + 3] << 8)) << 16) >> 16
        monoSrc[i] = (s0 + s1) * inv65536
      }
    } else {
      const invCh = inv32768 / numChannels
      for (let i = 0; i < srcFrames; i++) {
        let sum = 0
        let p = dataStart + i * frameSize
        for (let ch = 0; ch < numChannels; ch++, p += 2) {
          sum += ((buf[p] | (buf[p + 1] << 8)) << 16) >> 16
        }
        monoSrc[i] = sum * invCh
      }
    }
  } else {
    for (let i = 0; i < srcFrames; i++) {
      let sum = 0
      for (let ch = 0; ch < numChannels; ch++) {
        const p = dataStart + i * frameSize + ch * bytesPerSample
        let sample = 0
        if (audioFormat === 3 && bitsPerSample === 32) {
          sample = buf.readFloatLE(p)
        } else if (bitsPerSample === 8) {
          sample = (buf[p] - 128) / 128
        } else if (bitsPerSample === 16) {
          sample = (((buf[p] | (buf[p + 1] << 8)) << 16) >> 16) / 32768
        } else if (bitsPerSample === 24) {
          let v = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)
          if (v & 0x800000) v |= ~0xffffff
          sample = v / 8388608
        }
        sum += sample
      }
      monoSrc[i] = sum / numChannels
    }
  }

  return resampleMonoFloat(monoSrc, sampleRate, SAMPLE_RATE)
}

export class AudioEngine {
  constructor(preferredDeviceName = '') {
    this.device = null
    this.deviceName = ''
    this.preferredDeviceName = preferredDeviceName || ''
    this.availableDevices = []
    this.deviceRate = SAMPLE_RATE
    this.deviceChannels = CHANNELS
    this.masterVolume = 0.8
    this.voices = []
    this.clips = new Map()
    this.knownClips = new Set()
    this._loggedAmbients = new Set()
    this.listenerPos = [0, 0, 0]
    this.listenerRight = [1, 0, 0]
    this.chunkBuf = null
    this._f32View = null
    this._i16View = null
    this._writeMode = 0
    this.sampleWriter = null
    this.targetQueuedFrames = TARGET_QUEUED_FRAMES
    this.maxChunksPerUpdate = 8
    this.lastUpdateMs = performance.now()
    this.estQueuedFrames = 0
    this._mixL = new Float32Array(CHUNK_FRAMES)
    this._mixR = new Float32Array(CHUNK_FRAMES)
    this._sendL = new Float32Array(CHUNK_FRAMES)
    this._sendR = new Float32Array(CHUNK_FRAMES)
    this._zeroBuf = new Float32Array(CHUNK_FRAMES)
    this._occScratch = { gainMul: 1, lpfAlpha: 1, reverbBoost: 0, wallUnits: 0 }
    this._warnedUpdateErr = false
    this._loggedFirstEnqueue = false

    this.ambientPools = new Map()
    this.ambientBiome = null
    this.ambientCandidate = null
    this.ambientCandidateTime = 0
    this.ambientTimer = 0
    this.ambientVoice = null
    this.ambientLastKey = null

    this.menuMusicVoice = null
    this.menuMusicKey = null
    this.rainVoice = null
    this.rainCurrentVol = 0
    this.prologueSirenVoice = null
    this.prologueTrafficVoice = null
    this.prologueTrafficCurrentVol = 0
    this.prologueTrafficCurrentPan = 0
    this.prologueTrafficCurrentPitch = 1.0
    this.prologueSirenCurrentVol = 0

    this.spatialAudioEnabled = true
    this.spatialWorld = null
    this.targetAcoustics = createDefaultAcoustics()
    this.curAcoustics = createDefaultAcoustics()
    this._probeTimer = 0
    this._lastProbePos = [NaN, NaN, NaN]
    this.reverbBus = null
    this.reverbTailSamples = 0
    this._disposed = false
    this._isModdedAudio = false
    this._modAudioDirs = []
    this._audioLoadEpoch = 0
    this._worker = null
    this._workerEpoch = 1
    this._workerFailed = false
    this._workerSyncedClips = new Set()
    this._clipKeyMap = new WeakMap()
    this._workerReadyChunks = []
    this._workerInFlightChunks = 0
    this._workerInFlightBatches = 0
    this._reverbEpoch = 1
    this._lastReverbWet = 0
    this._nextVoiceId = 1
    globalThis.__AUDIO_ENGINE__ = this

    this.whenReady = this.loadSoundFiles()
    this.scanAmbientClips()
    this.initDevice()
  }

  _ensureAudioWorker() {
    if (this._disposed || this._workerFailed) return null
    if (this._worker) return this._worker
    try {
      const worker = new Worker(new URL('./audio_worker.js', import.meta.url), {
        workerData: {
          deviceRate: this.deviceRate || SAMPLE_RATE,
          writeMode: this._writeMode || 2,
          enableReverb: !IS_MOBILE_AUDIO,
        },
      })
      worker.unref()
      worker.on('message', (msg) => this._handleWorkerMessage(msg))
      worker.on('error', (err) => {
        if (!this._warnedUpdateErr) {
          this._warnedUpdateErr = true
          console.warn('[Audio] Audio worker error (falling back to sync mix):', err?.message || err)
        }
        this._workerFailed = true
        this._disposeAudioWorker()
      })
      this._worker = worker
      return worker
    } catch {
      this._workerFailed = true
      return null
    }
  }

  _disposeAudioWorker() {
    const w = this._worker
    this._worker = null
    this._workerSyncedClips.clear()
    this._workerReadyChunks.length = 0
    this._workerInFlightChunks = 0
    this._workerInFlightBatches = 0
    if (w) {
      w.removeAllListeners()
      w.terminate().catch(() => {})
    }
  }

  _handleWorkerMessage(msg) {
    if (!msg || this._disposed || msg.type !== 'chunks_rendered') return
    if ((msg.epoch | 0) !== this._workerEpoch) return
    this._workerInFlightBatches = Math.max(0, this._workerInFlightBatches - 1)
    if (Array.isArray(msg.finishedIds) && msg.finishedIds.length > 0 && this.voices.length > 0) {
      const doneSet = new Set(msg.finishedIds)
      for (let i = this.voices.length - 1; i >= 0; i--) {
        if (doneSet.has(this.voices[i].id)) {
          this.voices.splice(i, 1)
        }
      }
    }
    if (
      typeof msg.reverbTailSamples === 'number' &&
      this.spatialAudioEnabled &&
      (msg.reverbEpoch === undefined || (msg.reverbEpoch | 0) === this._reverbEpoch)
    ) {
      this.reverbTailSamples = msg.reverbTailSamples
    }
    const bufs = msg.buffers
    const bufCount = Array.isArray(bufs) ? bufs.length : 0
    const released =
      typeof msg.requested === 'number' && Number.isFinite(msg.requested) && msg.requested >= 0
        ? msg.requested
        : bufCount
    this._workerInFlightChunks = Math.max(0, this._workerInFlightChunks - released)
    if (this._workerInFlightBatches === 0) {
      this._workerInFlightChunks = 0
    }
    if (bufCount > 0) {
      for (let i = 0; i < bufCount; i++) {
        if (this._workerReadyChunks.length >= 24) break
        this._workerReadyChunks.push({
          buffer: bufs[i],
          writeMode: msg.writeMode,
        })
      }
    }
  }

  _syncVoiceUpdate(voice) {
    if (!voice || !this._worker || this._workerFailed) return
    this._worker.postMessage({
      type: 'update_voice',
      id: voice.id,
      gainL: voice.gainL,
      gainR: voice.gainR,
      speed: voice.speed,
      fade: voice.fade,
      fadeStep: voice.fadeStep,
    })
  }

  _normalizeClipKey(key) {
    return String(key || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.(wav|ogg)$/i, '').trim()
  }

  _resolveClip(key) {
    if (!key) return null
    const direct = this.clips.get(key)
    if (direct) return direct
    const norm = this._normalizeClipKey(key)
    if (!norm) return null
    return this.clips.get(norm) || this.clips.get(path.posix.basename(norm)) || null
  }

  _isKnownClip(key) {
    if (!key) return false
    if (this.knownClips.has(key)) return true
    const norm = this._normalizeClipKey(key)
    if (!norm) return false
    return this.knownClips.has(norm) || this.knownClips.has(path.posix.basename(norm))
  }

  registerKnownClip(key) {
    if (key) this.knownClips.add(key)
  }

  scanAmbientClips() {
    this.ambientPools.clear()
    const addKey = (key) => {
      const bare = path.posix.basename(this._normalizeClipKey(key))
      const m = /^([a-z0-9]+)_ambient_(\d+)$/i.exec(bare)
      if (!m) return
      const biome = m[1].toLowerCase()
      if (!this.ambientPools.has(biome)) this.ambientPools.set(biome, [])
      const list = this.ambientPools.get(biome)
      if (!list.includes(bare)) list.push(bare)
    }
    for (const key of this.clips.keys()) addKey(key)
    for (const key of this.knownClips) addKey(key)
    for (const [biome, keys] of this.ambientPools) {
      if (!this._loggedAmbients.has(biome)) {
        this._loggedAmbients.add(biome)
        if (DEBUG_AUDIO) console.log(`[Audio] Ambient "${biome}": ${keys.length} variation(s)`)
      }
    }
  }

  _getBiomeAmbientCfg(biome) {
    const def = Registry.getBiomeDef(biome)
    if (!def) return AMBIENT_DEFAULTS
    return {
      volume:
        typeof def.ambientVolMin === 'number' && typeof def.ambientVolMax === 'number'
          ? [def.ambientVolMin, def.ambientVolMax]
          : AMBIENT_DEFAULTS.volume,
      pitch: AMBIENT_DEFAULTS.pitch,
      pan: AMBIENT_DEFAULTS.pan,
      minGap: typeof def.ambientMinGap === 'number' ? def.ambientMinGap : AMBIENT_DEFAULTS.minGap,
      maxGap: typeof def.ambientMaxGap === 'number' ? def.ambientMaxGap : AMBIENT_DEFAULTS.maxGap,
    }
  }

  rollAmbientGap(biome) {
    const cfg = this._getBiomeAmbientCfg(biome)
    return cfg.minGap + Math.random() * Math.max(0.5, cfg.maxGap - cfg.minGap)
  }

  fadeOutAmbient(seconds = AMBIENT_FADE_SECONDS) {
    const v = this.ambientVoice
    this.ambientVoice = null
    if (v && this.voices.includes(v)) {
      v.fadeStep = 1 / Math.max(1, seconds * this.deviceRate)
      this._syncVoiceUpdate(v)
    }
  }

  playAmbient(biome) {
    const custom = Registry.getBiomeDef(biome)
    let pool = this.ambientPools.get(biome)
    if ((!pool || pool.length === 0) && custom?.ambientFallback) {
      pool = this.ambientPools.get(custom.ambientFallback)
    }
    if (!pool || pool.length === 0) return
    const cfg = this._getBiomeAmbientCfg(biome)

    let key = pool[Math.floor(Math.random() * pool.length)]
    if (pool.length > 1) {
      while (key === this.ambientLastKey) key = pool[Math.floor(Math.random() * pool.length)]
    }

    let clip = this._resolveClip(key)
    if (!clip) {
      if (this._isKnownClip(key) && typeof globalThis.__REQUEST_AUDIO_CLIP__ === 'function') {
        globalThis.__REQUEST_AUDIO_CLIP__(key)
        this.ambientTimer = 1.0
        return
      }
      const loadedKey = pool.find((k) => Boolean(this._resolveClip(k)))
      if (!loadedKey) return
      key = loadedKey
      clip = this._resolveClip(key)
    }

    this.ambientLastKey = key

    const volume = cfg.volume[0] + Math.random() * (cfg.volume[1] - cfg.volume[0])
    const pitch = cfg.pitch[0] + Math.random() * (cfg.pitch[1] - cfg.pitch[0])
    const pan = (Math.random() * 2 - 1) * cfg.pan

    this.ambientVoice = this.play(key, { volume, pitch, pan }) || null
    const playSeconds = clip ? clip.length / SAMPLE_RATE / pitch : 0
    this.ambientTimer = playSeconds + this.rollAmbientGap(biome)
  }

  updateAmbient(dt, biome) {
    if (!this.device) return

    if (!biome) {
      if (this.ambientBiome !== null) {
        this.fadeOutAmbient()
        this.ambientBiome = null
        this.ambientCandidate = null
      }
      return
    }

    if (biome !== this.ambientBiome) {
      if (this.ambientBiome === null) {
        this.ambientBiome = biome
        this.ambientCandidate = null
        this.ambientTimer = 1 + Math.random() * 3
      } else {
        if (this.ambientCandidate !== biome) {
          this.ambientCandidate = biome
          this.ambientCandidateTime = 0
        }
        this.ambientCandidateTime += dt
        if (this.ambientCandidateTime >= AMBIENT_SWITCH_DELAY) {
          this.fadeOutAmbient()
          this.ambientBiome = biome
          this.ambientCandidate = null
          this.ambientTimer = 1 + Math.random() * 3
        }
      }
    } else {
      this.ambientCandidate = null
    }

    this.ambientTimer -= dt
    if (this.ambientTimer <= 0) {
      this.playAmbient(this.ambientBiome)
      if (this.ambientTimer <= 0) this.ambientTimer = 5
    }
  }

  fadeOutMenuMusic(seconds = 0.65) {
    const v = this.menuMusicVoice
    this.menuMusicVoice = null
    this.menuMusicKey = null
    if (v && this.voices.includes(v)) {
      v.fadeStep = 1 / Math.max(1, seconds * this.deviceRate)
      this._syncVoiceUpdate(v)
    }
  }

  updateMenuMusic(key) {
    if (!this.device) return

    if (!key) {
      if (this.menuMusicKey !== null || this.menuMusicVoice !== null) this.fadeOutMenuMusic()
      return
    }

    if (key === this.menuMusicKey && this.menuMusicVoice && this.voices.includes(this.menuMusicVoice)) return
    if (this.menuMusicVoice) this.fadeOutMenuMusic(0.35)

    if (!this._resolveClip(key)) {
      if (this._isKnownClip(key) && typeof globalThis.__REQUEST_AUDIO_CLIP__ === 'function') {
        globalThis.__REQUEST_AUDIO_CLIP__(key)
      }
      this.menuMusicKey = null
      this.menuMusicVoice = null
      return
    }

    this.menuMusicKey = key
    this.menuMusicVoice = this.play(key, { volume: 0.55, pitch: 1.0, pan: 0, loop: true }) || null
  }

  fadeOutRain(seconds = 0.8) {
    const v = this.rainVoice
    this.rainVoice = null
    this.rainCurrentVol = 0
    if (v && this.voices.includes(v)) {
      v.fadeStep = 1 / Math.max(1, seconds * this.deviceRate)
      this._syncVoiceUpdate(v)
    }
  }

  updateRain(dt, targetVolume = 0) {
    if (!this.device) return
    const safeDt = Math.min(0.1, Math.max(0, dt || 0.016))
    const clampedTarget = clamp(Number(targetVolume) || 0, 0, 1)
    if (clampedTarget <= 0.005 || this.masterVolume <= 0.001) {
      if (this.rainVoice && this.voices.includes(this.rainVoice)) {
        this.rainCurrentVol += (0 - this.rainCurrentVol) * Math.min(1, safeDt * 4.5)
        if (this.rainCurrentVol <= 0.002) {
          this.fadeOutRain(0.08)
          return
        }
        const stereoGain = Math.SQRT1_2 * this.rainCurrentVol
        const changed =
          Math.abs(stereoGain - this.rainVoice.gainL) > 0.0005 ||
          this.rainVoice.fade !== 1 ||
          this.rainVoice.fadeStep !== 0
        this.rainVoice.gainL = stereoGain
        this.rainVoice.gainR = stereoGain
        this.rainVoice.fade = 1
        this.rainVoice.fadeStep = 0
        if (changed) this._syncVoiceUpdate(this.rainVoice)
      } else {
        this.rainVoice = null
        this.rainCurrentVol = 0
      }
      return
    }

    if (!this.rainVoice || !this.voices.includes(this.rainVoice)) {
      this.rainCurrentVol = 0
      this.rainVoice = this.play('rain_loop', { volume: 0, pitch: 1.0, pan: 0, loop: true }) || null
      if (!this.rainVoice) return
    }

    this.rainCurrentVol += (clampedTarget - this.rainCurrentVol) * Math.min(1, safeDt * 3.0)
    const stereoGain = Math.SQRT1_2 * this.rainCurrentVol
    const changed =
      Math.abs(stereoGain - this.rainVoice.gainL) > 0.0005 ||
      this.rainVoice.fade !== 1 ||
      this.rainVoice.fadeStep !== 0
    this.rainVoice.gainL = stereoGain
    this.rainVoice.gainR = stereoGain
    this.rainVoice.fade = 1
    this.rainVoice.fadeStep = 0
    if (changed) this._syncVoiceUpdate(this.rainVoice)
  }

  fadeOutPrologueSiren(seconds = 0.8) {
    const v = this.prologueSirenVoice
    this.prologueSirenVoice = null
    this.prologueSirenCurrentVol = 0
    if (v && this.voices.includes(v)) {
      v.fadeStep = 1 / Math.max(1, seconds * this.deviceRate)
      this._syncVoiceUpdate(v)
    }
  }

  updatePrologueSiren(dt, targetVolume = 0) {
    if (!this.device) return
    const safeDt = Math.min(0.1, Math.max(0, dt || 0.016))
    const clampedTarget = clamp(Number(targetVolume) || 0, 0, 1)
    if (clampedTarget <= 0.005 || this.masterVolume <= 0.001) {
      if (this.prologueSirenVoice && this.voices.includes(this.prologueSirenVoice)) {
        this.prologueSirenCurrentVol += (0 - this.prologueSirenCurrentVol) * Math.min(1, safeDt * 4.0)
        if (this.prologueSirenCurrentVol <= 0.002) {
          this.fadeOutPrologueSiren(0.12)
          return
        }
        const stereoGain = Math.SQRT1_2 * this.prologueSirenCurrentVol
        const changed =
          Math.abs(stereoGain - this.prologueSirenVoice.gainL) > 0.0005 ||
          this.prologueSirenVoice.fade !== 1 ||
          this.prologueSirenVoice.fadeStep !== 0
        this.prologueSirenVoice.gainL = stereoGain
        this.prologueSirenVoice.gainR = stereoGain
        this.prologueSirenVoice.fade = 1
        this.prologueSirenVoice.fadeStep = 0
        if (changed) this._syncVoiceUpdate(this.prologueSirenVoice)
      } else {
        this.prologueSirenVoice = null
        this.prologueSirenCurrentVol = 0
      }
      return
    }

    if (!this.prologueSirenVoice || !this.voices.includes(this.prologueSirenVoice)) {
      this.prologueSirenCurrentVol = 0
      this.prologueSirenVoice = this.play('prologue_siren', { volume: 0, pitch: 1.0, pan: 0, loop: true }) || null
      if (!this.prologueSirenVoice) return
    }

    this.prologueSirenCurrentVol += (clampedTarget - this.prologueSirenCurrentVol) * Math.min(1, safeDt * 2.2)
    const stereoGain = Math.SQRT1_2 * this.prologueSirenCurrentVol
    const changed =
      Math.abs(stereoGain - this.prologueSirenVoice.gainL) > 0.0005 ||
      this.prologueSirenVoice.fade !== 1 ||
      this.prologueSirenVoice.fadeStep !== 0
    this.prologueSirenVoice.gainL = stereoGain
    this.prologueSirenVoice.gainR = stereoGain
    this.prologueSirenVoice.fade = 1
    this.prologueSirenVoice.fadeStep = 0
    if (changed) this._syncVoiceUpdate(this.prologueSirenVoice)
  }

  fadeOutPrologueTraffic(seconds = 0.6) {
    const v = this.prologueTrafficVoice
    this.prologueTrafficVoice = null
    this.prologueTrafficCurrentVol = 0
    if (v && this.voices.includes(v)) {
      v.fadeStep = 1 / Math.max(1, seconds * this.deviceRate)
      this._syncVoiceUpdate(v)
    }
  }

  updatePrologueTraffic(dt, targetVolume = 0, targetPan = 0, targetPitch = 1.0) {
    if (!this.device) return
    const safeDt = Math.min(0.1, Math.max(0, dt || 0.016))
    const clampedTarget = clamp(Number(targetVolume) || 0, 0, 1)
    const clampedPan = clamp(Number(targetPan) || 0, -1, 1)
    const clampedPitch = clamp(Number(targetPitch) || 1.0, 0.78, 1.24)
    if (clampedTarget <= 0.004 || this.masterVolume <= 0.001) {
      if (this.prologueTrafficVoice && this.voices.includes(this.prologueTrafficVoice)) {
        this.prologueTrafficCurrentVol += (0 - this.prologueTrafficCurrentVol) * Math.min(1, safeDt * 4.5)
        if (this.prologueTrafficCurrentVol <= 0.002) {
          this.fadeOutPrologueTraffic(0.18)
          return
        }
        const angle = (this.prologueTrafficCurrentPan + 1) * Math.PI * 0.25
        const gainL = Math.cos(angle) * this.prologueTrafficCurrentVol
        const gainR = Math.sin(angle) * this.prologueTrafficCurrentVol
        const v = this.prologueTrafficVoice
        v.gainL = gainL
        v.gainR = gainR
        v.fade = 1
        v.fadeStep = 0
        this._syncVoiceUpdate(v)
      } else {
        this.prologueTrafficVoice = null
        this.prologueTrafficCurrentVol = 0
      }
      return
    }

    if (!this.prologueTrafficVoice || !this.voices.includes(this.prologueTrafficVoice)) {
      this.prologueTrafficCurrentVol = 0
      this.prologueTrafficCurrentPan = clampedPan
      this.prologueTrafficCurrentPitch = clampedPitch
      this.prologueTrafficVoice = this.play('car_engine', { volume: 0, pitch: clampedPitch, pan: clampedPan, loop: true }) || null
      if (!this.prologueTrafficVoice) return
    }

    const volRate = Math.min(1, safeDt * 4.2)
    const panRate = Math.min(1, safeDt * 6.5)
    const pitchRate = Math.min(1, safeDt * 3.8)
    this.prologueTrafficCurrentVol += (clampedTarget - this.prologueTrafficCurrentVol) * volRate
    this.prologueTrafficCurrentPan += (clampedPan - this.prologueTrafficCurrentPan) * panRate
    this.prologueTrafficCurrentPitch += (clampedPitch - this.prologueTrafficCurrentPitch) * pitchRate

    const angle = (this.prologueTrafficCurrentPan + 1) * Math.PI * 0.25
    const gainL = Math.cos(angle) * this.prologueTrafficCurrentVol
    const gainR = Math.sin(angle) * this.prologueTrafficCurrentVol
    const v = this.prologueTrafficVoice
    const targetSpeed = clamp(this.prologueTrafficCurrentPitch, 0.78, 1.24) * (SAMPLE_RATE / this.deviceRate)
    const changed =
      Math.abs(gainL - v.gainL) > 0.0005 ||
      Math.abs(gainR - v.gainR) > 0.0005 ||
      Math.abs(targetSpeed - (v.speed || 0)) > 0.002 ||
      v.fade !== 1 ||
      v.fadeStep !== 0
    v.gainL = gainL
    v.gainR = gainR
    v.speed = targetSpeed
    v.fade = 1
    v.fadeStep = 0
    if (changed) this._syncVoiceUpdate(v)
  }

  fadeOutStoveSizzle(seconds = 0.25) {
    const v = this.stoveSizzleVoice
    this.stoveSizzleVoice = null
    this.stoveSizzleCurrentVol = 0
    if (v && this.voices.includes(v)) {
      v.fadeStep = 1 / Math.max(1, seconds * this.deviceRate)
      this._syncVoiceUpdate(v)
    }
  }

  updateStoveSizzle(dt, targetVolume = 0, targetPan = 0) {
    if (!this.device) return
    const safeDt = Math.min(0.1, Math.max(0, dt || 0.016))
    const clampedTarget = clamp(Number(targetVolume) || 0, 0, 1)
    const clampedPan = clamp(Number(targetPan) || 0, -1, 1)
    if (clampedTarget <= 0.004 || this.masterVolume <= 0.001) {
      if (this.stoveSizzleVoice && this.voices.includes(this.stoveSizzleVoice)) {
        this.stoveSizzleCurrentVol = (this.stoveSizzleCurrentVol || 0) + (0 - (this.stoveSizzleCurrentVol || 0)) * Math.min(1, safeDt * 7.0)
        if (this.stoveSizzleCurrentVol <= 0.002) {
          this.fadeOutStoveSizzle(0.14)
          return
        }
        const angle = (clampedPan + 1) * Math.PI * 0.25
        const v = this.stoveSizzleVoice
        v.gainL = Math.cos(angle) * this.stoveSizzleCurrentVol
        v.gainR = Math.sin(angle) * this.stoveSizzleCurrentVol
        v.fade = 1
        v.fadeStep = 0
        this._syncVoiceUpdate(v)
      } else {
        this.stoveSizzleVoice = null
        this.stoveSizzleCurrentVol = 0
      }
      return
    }

    if (!this.stoveSizzleVoice || !this.voices.includes(this.stoveSizzleVoice)) {
      this.stoveSizzleCurrentVol = 0
      this.stoveSizzleVoice = this.play('stove_sizzle', { volume: 0, pitch: 1.0, pan: clampedPan, loop: true }) || null
      if (!this.stoveSizzleVoice) return
    }

    this.stoveSizzleCurrentVol = (this.stoveSizzleCurrentVol || 0) + (clampedTarget - (this.stoveSizzleCurrentVol || 0)) * Math.min(1, safeDt * 6.0)
    const angle = (clampedPan + 1) * Math.PI * 0.25
    const gainL = Math.cos(angle) * this.stoveSizzleCurrentVol
    const gainR = Math.sin(angle) * this.stoveSizzleCurrentVol
    const v = this.stoveSizzleVoice
    const changed = Math.abs(gainL - v.gainL) > 0.0005 || Math.abs(gainR - v.gainR) > 0.0005 || v.fade !== 1 || v.fadeStep !== 0
    v.gainL = gainL
    v.gainR = gainR
    v.fade = 1
    v.fadeStep = 0
    if (changed) this._syncVoiceUpdate(v)
  }

  _makeSeamlessLoopClip(mono) {
    if (!mono || mono.length < SAMPLE_RATE) return mono
    const len = mono.length
    const seamJump = Math.abs(mono[0] - mono[len - 1])
    if (seamJump <= 0.005) return mono
    const fadeLen = Math.min(Math.floor(SAMPLE_RATE * 0.2), Math.floor(len * 0.2))
    if (fadeLen < 64) return mono
    const outLen = len - fadeLen
    const out = new Float32Array(outLen)
    out.set(mono.subarray(0, outLen))
    const halfPi = Math.PI * 0.5
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen
      out[i] = mono[i] * Math.sin(t * halfPi) + mono[outLen + i] * Math.cos(t * halfPi)
    }
    return out
  }

  _registerLoadedClip(relKey, mono, overwriteBase = false) {
    const baseKey = path.posix.basename(relKey)
    const prepared = baseKey === 'rain_loop' ? this._makeSeamlessLoopClip(mono) : mono
    this.clips.set(relKey, prepared)
    this._clipKeyMap.set(prepared, relKey)
    if (overwriteBase || !this.clips.has(baseKey)) {
      this.clips.set(baseKey, prepared)
    }
  }

  loadWavFiles() {
    return this.loadSoundFiles()
  }

  _isAllowedModdedCoreSound(relKey) {
    const clean = this._normalizeClipKey(relKey).toLowerCase()
    if (!clean) return false
    if (clean.startsWith('ui/') || clean.startsWith('player/')) return true
    if (clean.startsWith('ambient/') || clean.startsWith('entities/') || clean.startsWith('music/') || clean.startsWith('effects/')) {
      return false
    }
    const base = path.posix.basename(clean)
    return /^(grass_|dirt_|stone_|wood_|gravel_|sand_|brick_|cloth_|glass_|metal_|door_|chest_|item_pickup|block_crumble|fizz|stove_)/.test(base)
  }

  reloadSounds({ isModded = false, modDirs = [] } = {}) {
    this._isModdedAudio = Boolean(isModded)
    this._modAudioDirs = Array.isArray(modDirs)
      ? modDirs.filter((d) => typeof d === 'string' && d)
      : []
    this._audioLoadEpoch++

    this.voices = []
    this.ambientVoice = null
    this.menuMusicVoice = null
    this.menuMusicKey = null
    this.rainVoice = null
    this.rainCurrentVol = 0
    this.prologueSirenVoice = null
    this.prologueTrafficVoice = null
    this.prologueTrafficCurrentVol = 0
    this.prologueSirenCurrentVol = 0
    this.ambientBiome = null
    this.ambientCandidate = null
    this.ambientCandidateTime = 0
    this.ambientTimer = 0
    this.ambientLastKey = null

    this.clips.clear()
    this.knownClips.clear()
    this.ambientPools.clear()
    this._loggedAmbients.clear()
    this._workerEpoch++
    this._reverbEpoch++
    this._lastReverbWet = 0
    this._workerSyncedClips.clear()
    this._workerReadyChunks.length = 0
    this._workerInFlightChunks = 0
    this._workerInFlightBatches = 0
    if (this._worker) {
      this._worker.postMessage({ type: 'clear_clips' })
    }

    this.whenReady = this.loadSoundFiles()
    this.scanAmbientClips()
    return this.whenReady
  }

  loadSoundFiles() {
    const epoch = this._audioLoadEpoch
    const isModded = this._isModdedAudio
    const modDirs = this._modAudioDirs

    let wavCount = 0
    const pendingOgg = []
    const baseOwners = new Map()

    const scanRoot = (rootDir, filterVanillaCore = false, isModRoot = false) => {
      if (!rootDir || !fs.existsSync(rootDir)) return
      const walk = (dir, relPrefix = '') => {
        const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
        for (const ent of entries) {
          if (ent.name.startsWith('.')) continue
          const fullPath = path.join(dir, ent.name)
          const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name
          if (ent.isDirectory()) {
            walk(fullPath, rel)
            continue
          }
          if (!ent.isFile()) continue
          const lower = ent.name.toLowerCase()
          if (!lower.endsWith('.wav') && !lower.endsWith('.ogg')) continue
          const relKey = rel.slice(0, -4)
          if (filterVanillaCore && !this._isAllowedModdedCoreSound(relKey)) continue
          const baseKey = path.posix.basename(relKey)

          if (lower.endsWith('.wav')) {
            try {
              const mono = loadWavAsMonoFloat(fullPath)
              if (!baseOwners.has(baseKey) || isModRoot) baseOwners.set(baseKey, relKey)
              this._registerLoadedClip(relKey, mono, isModRoot)
              wavCount++
            } catch (err) {
              console.warn(`[Audio] Failed to load "${rel}":`, err.message)
            }
          } else {
            if (!baseOwners.has(baseKey) || isModRoot) baseOwners.set(baseKey, relKey)
            this.knownClips.add(relKey)
            this.knownClips.add(baseKey)
            pendingOgg.push({
              fullPath,
              rel,
              relKey,
              isModRoot,
              ownsBase: isModRoot || baseOwners.get(baseKey) === relKey,
            })
          }
        }
      }
      walk(rootDir)
    }

    if (isModded) {
      scanRoot(SOUNDS_DIR, true, false)
      for (const modDir of modDirs) {
        scanRoot(path.join(modDir, 'assets', 'sounds'), false, true)
      }
    } else {
      scanRoot(SOUNDS_DIR, false, false)
    }

    if (DEBUG_AUDIO && (wavCount > 0 || pendingOgg.length === 0)) {
      console.log(`[Audio] Loaded ${wavCount} WAV clip(s)${isModded ? ' (modded)' : ''}`)
    }
    if (pendingOgg.length === 0) return Promise.resolve()
    return this._loadQueuedOggFiles(pendingOgg, epoch)
  }

  async _loadQueuedOggFiles(pendingOgg, epoch = this._audioLoadEpoch) {
    let oggCount = 0
    try {
      for (const item of pendingOgg) {
        if (this._disposed || epoch !== this._audioLoadEpoch) break
        try {
          const mono = await loadOggAsMonoFloat(item.fullPath, SAMPLE_RATE)
          if (this._disposed || epoch !== this._audioLoadEpoch) break
          this._registerLoadedClip(item.relKey, mono, item.ownsBase)
          oggCount++
        } catch (err) {
          console.warn(`[Audio] Failed to load "${item.rel}":`, err.message)
        }
      }
    } finally {
      await disposeOggDecoders()
    }
    if (!this._disposed && epoch === this._audioLoadEpoch) {
      this.scanAmbientClips()
      if (DEBUG_AUDIO) console.log(`[Audio] Loaded ${oggCount} OGG clip(s)${this._isModdedAudio ? ' (modded)' : ''}`)
    }
  }

  getDeviceOptions() {
    return ['', ...this.availableDevices]
  }

  setOutputDevice(deviceName) {
    const next = typeof deviceName === 'string' ? deviceName : ''
    if (next === this.preferredDeviceName && this.device) return
    this.preferredDeviceName = next
    this.voices = []
    this.ambientVoice = null
    this.menuMusicVoice = null
    this.menuMusicKey = null
    this.rainVoice = null
    this.rainCurrentVol = 0
    this.prologueSirenVoice = null
    this.prologueTrafficVoice = null
    this.prologueTrafficCurrentVol = 0
    this.prologueSirenCurrentVol = 0
    this.estQueuedFrames = 0
    this.reverbTailSamples = 0
    this._reverbEpoch++
    this._lastReverbWet = 0
    this.reverbBus = null
    this._workerEpoch++
    this._workerReadyChunks.length = 0
    this._workerInFlightChunks = 0
    this._workerInFlightBatches = 0
    this._loggedFirstEnqueue = false
    this._warnedUpdateErr = false
    if (this.device?.close) {
      try { this.device.close() } catch {}
    }
    this.device = null
    this.initDevice()
    this.play('item_pickup', { volume: 0.65 })
  }

  initDevice() {
    if (!sdl?.audio?.openDevice) return

    const devices = Array.isArray(sdl.audio.devices) ? sdl.audio.devices : []
    const playbackDevices = devices.filter((d) => d.type === 'playback')

    const seen = new Set()
    this.availableDevices = []
    for (const d of playbackDevices) {
      if (d?.name && !seen.has(d.name)) {
        seen.add(d.name)
        this.availableDevices.push(d.name)
      }
    }

    const candidates = []
    if (this.preferredDeviceName) {
      const match =
        playbackDevices.find((d) => d.name === this.preferredDeviceName) ||
        playbackDevices.find((d) => d.name?.toLowerCase().includes(this.preferredDeviceName.toLowerCase()))
      if (match) candidates.push(match)
    }
    candidates.push(null)
    for (const d of playbackDevices) {
      if (!candidates.includes(d)) candidates.push(d)
    }

    const formatsToTry = ['s16sys', 's16lsb', 'f32sys', 'f32lsb', undefined]
    let openedName = 'System Default'

    outer: for (const dev of candidates) {
      for (const buffered of [2048, undefined]) {
        for (const fmt of formatsToTry) {
          try {
            const opts = { frequency: SAMPLE_RATE, channels: CHANNELS }
            if (!dev) opts.type = 'playback'
            if (buffered) opts.buffered = buffered
            if (fmt) opts.format = fmt
            this.device = sdl.audio.openDevice(dev, opts)
            if (this.device) {
              openedName = this.device.name || dev?.name || 'System Default'
              break outer
            }
          } catch {
            this.device = null
          }
        }
      }
    }

    if (!this.device) {
      console.warn('[Audio] No playback device available (running muted)')
      return
    }

    this.deviceName = openedName
    this.deviceRate = this.device.frequency || SAMPLE_RATE
    this.deviceChannels = this.device.channels || CHANNELS
    const fmtStr = String(this.device.format || '')
    const bps =
      (typeof sdl.audio.bytesPerSample === 'function' ? sdl.audio.bytesPerSample(this.device.format) : 0) ||
      this.device.bytesPerSample ||
      (fmtStr.includes('16') ? 2 : fmtStr.includes('8') ? 1 : 4)

    this.bps = bps
    this.frameBytes = this.deviceChannels * bps
    this.chunkBuf = Buffer.alloc(CHUNK_FRAMES * this.frameBytes)
    this.targetQueuedFrames = this.device.preferredTargetQueuedFrames || TARGET_QUEUED_FRAMES
    this.maxChunksPerUpdate = this.device.maxChunksPerUpdate || 8
    this._f32View = null
    this._i16View = null
    this._writeMode = 0
    this.reverbBus = IS_MOBILE_AUDIO ? null : new StereoReverbBus(this.deviceRate)
    this.reverbTailSamples = 0
    this._reverbEpoch++
    this._lastReverbWet = 0

    const isBE = fmtStr.endsWith('msb') || fmtStr.endsWith('be')
    const isLE = !isBE && (fmtStr.endsWith('lsb') || fmtStr.endsWith('le') || os.endianness() === 'LE')

    if (fmtStr.startsWith('s16') && isLE) {
      this.sampleWriter = (buf, val, off) => buf.writeInt16LE(Math.round(clamp(val, -1, 1) * 32767), off)
      if ((this.chunkBuf.byteOffset & 1) === 0 && this.deviceChannels === 2) {
        this._i16View = new Int16Array(this.chunkBuf.buffer, this.chunkBuf.byteOffset, CHUNK_FRAMES * 2)
        this._writeMode = 2
      }
    } else if (fmtStr.startsWith('f32') && isLE) {
      this.sampleWriter = (buf, val, off) => buf.writeFloatLE(val, off)
      if ((this.chunkBuf.byteOffset & 3) === 0 && this.deviceChannels === 2) {
        this._f32View = new Float32Array(this.chunkBuf.buffer, this.chunkBuf.byteOffset, CHUNK_FRAMES * 2)
        this._writeMode = 1
      }
    } else if (fmtStr.startsWith('s32') && isLE) {
      this.sampleWriter = (buf, val, off) => buf.writeInt32LE(Math.round(clamp(val, -1, 1) * 2147483647), off)
    } else if (fmtStr.startsWith('u8')) {
      this.sampleWriter = (buf, val, off) => buf.writeUInt8(Math.round((clamp(val, -1, 1) * 0.5 + 0.5) * 255), off)
    } else if (fmtStr.startsWith('s8')) {
      this.sampleWriter = (buf, val, off) => buf.writeInt8(Math.round(clamp(val, -1, 1) * 127), off)
    } else if (typeof sdl.audio.writeSample === 'function' || typeof this.device.writeSample === 'function') {
      const useSdl = typeof sdl.audio.writeSample === 'function'
      const minV = this.device.minSampleValue ?? (useSdl ? sdl.audio.minSampleValue?.(this.device.format) : null) ?? -1
      const maxV = this.device.maxSampleValue ?? (useSdl ? sdl.audio.maxSampleValue?.(this.device.format) : null) ?? 1
      const zeroV = this.device.zeroSampleValue ?? (useSdl ? sdl.audio.zeroSampleValue?.(this.device.format) : null) ?? 0
      this.sampleWriter = (buf, val, off) => {
        const c = clamp(val, -1, 1)
        const scaled = c >= 0 ? zeroV + c * (maxV - zeroV) : zeroV + c * (zeroV - minV)
        if (useSdl) sdl.audio.writeSample(this.device.format, buf, scaled, off)
        else this.device.writeSample(buf, scaled, off)
      }
    } else if (bps === 2) {
      this.sampleWriter = (buf, val, off) => buf.writeInt16LE(Math.round(clamp(val, -1, 1) * 32767), off)
      if ((this.chunkBuf.byteOffset & 1) === 0 && this.deviceChannels === 2) {
        this._i16View = new Int16Array(this.chunkBuf.buffer, this.chunkBuf.byteOffset, CHUNK_FRAMES * 2)
        this._writeMode = 2
      }
    } else {
      this.sampleWriter = (buf, val, off) => buf.writeFloatLE(val, off)
      if ((this.chunkBuf.byteOffset & 3) === 0 && this.deviceChannels === 2) {
        this._f32View = new Float32Array(this.chunkBuf.buffer, this.chunkBuf.byteOffset, CHUNK_FRAMES * 2)
        this._writeMode = 1
      }
    }

    if (typeof this.device.play === 'function') {
      this.device.play()
      if (this.device.playing === false) this.device.play(true)
    }
    if (this._writeMode === 1 || this._writeMode === 2) {
      const worker = this._ensureAudioWorker()
      if (worker) {
        this._workerEpoch++
        this._workerReadyChunks.length = 0
        this._workerInFlightChunks = 0
        this._workerInFlightBatches = 0
        worker.postMessage({
          type: 'init_device',
          deviceRate: this.deviceRate,
          writeMode: this._writeMode,
          enableReverb: !IS_MOBILE_AUDIO,
        })
      }
    }
    if (DEBUG_AUDIO) console.log(`[Audio] Initialized playback: ${openedName} (${this.deviceRate}Hz, ${this.deviceChannels}ch, ${this.device.format})`)
  }

  setMasterVolume(vol) {
    this.masterVolume = clamp(Number(vol) ?? 0.8, 0, 1)
  }

  setSpatialAudioEnabled(enabled) {
    const next = Boolean(enabled)
    if (next === this.spatialAudioEnabled) return
    this.spatialAudioEnabled = next
    if (!next) {
      this._reverbEpoch++
      this.reverbTailSamples = 0
      this._lastReverbWet = 0
      this.reverbBus?.clear()
      if (this._worker) this._worker.postMessage({ type: 'clear_reverb' })
    }
  }

  setWorld(world) {
    if (this.spatialWorld === world) return
    this.spatialWorld = world || null
    if (!this.spatialWorld) {
      this.resetAcoustics()
    } else {
      this._probeTimer = 0
      this._lastProbePos[0] = NaN
    }
  }

  resetAcoustics() {
    this.targetAcoustics = createDefaultAcoustics()
    this.curAcoustics = createDefaultAcoustics()
    this._probeTimer = 0
    this._lastProbePos[0] = NaN
    this._reverbEpoch++
    this.reverbTailSamples = 0
    this._lastReverbWet = 0
    this.reverbBus?.clear()
    if (this._worker) this._worker.postMessage({ type: 'clear_reverb' })
  }

  updateSpatialEnvironment(dt, world = this.spatialWorld, eyePos = this.listenerPos) {
    this.spatialWorld = world || null
    if (!this.spatialAudioEnabled || !world || !eyePos) {
      const safeDt = Math.min(0.1, Math.max(0, dt || 0.016))
      const fade = dt >= 1 ? 1 : Math.min(1, safeDt * 8)
      this.curAcoustics.wet += (0 - this.curAcoustics.wet) * fade
      this.curAcoustics.earlyGain += (0 - this.curAcoustics.earlyGain) * fade
      this.curAcoustics.hallSlapGain += (0 - this.curAcoustics.hallSlapGain) * fade
      if (this.curAcoustics.wet <= 0.002) {
        this.curAcoustics.wet = 0
        this.curAcoustics.earlyGain = 0
        this.curAcoustics.hallSlapGain = 0
      }
      return
    }

    const safeDt = Math.min(0.1, Math.max(0, dt || 0.016))
    this._probeTimer -= safeDt
    const movedSq = Number.isFinite(this._lastProbePos[0])
      ? (eyePos[0] - this._lastProbePos[0]) ** 2 +
        (eyePos[1] - this._lastProbePos[1]) ** 2 +
        (eyePos[2] - this._lastProbePos[2]) ** 2
      : Infinity

    const probeThresholdSq = IS_MOBILE_AUDIO ? 0.64 : 0.2025
    if (this._probeTimer <= 0 || movedSq >= probeThresholdSq) {
      this.targetAcoustics = probeAcousticSpace(world, eyePos, this.listenerRight, this.targetAcoustics)
      this._lastProbePos[0] = eyePos[0]
      this._lastProbePos[1] = eyePos[1]
      this._lastProbePos[2] = eyePos[2]
      this._probeTimer = IS_MOBILE_AUDIO ? 0.25 : 0.09
    }

    const t = Math.min(1, safeDt * 6.5)
    const cur = this.curAcoustics
    const dst = this.targetAcoustics
    cur.envName = dst.envName
    cur.wet += (dst.wet - cur.wet) * t
    cur.rt60 += (dst.rt60 - cur.rt60) * t
    cur.earlyDelayMs += (dst.earlyDelayMs - cur.earlyDelayMs) * t
    cur.earlyGain += (dst.earlyGain - cur.earlyGain) * t
    cur.hallSlapMs += (dst.hallSlapMs - cur.hallSlapMs) * t
    cur.hallSlapGain += (dst.hallSlapGain - cur.hallSlapGain) * t
    cur.hallPan += (dst.hallPan - cur.hallPan) * t
    cur.damping += (dst.damping - cur.damping) * t
    cur.outdoorFactor += (dst.outdoorFactor - cur.outdoorFactor) * t
    cur.enclosedRatio += (dst.enclosedRatio - cur.enclosedRatio) * t
    cur.hallwayFactor += (dst.hallwayFactor - cur.hallwayFactor) * t
    cur.roomSize += (dst.roomSize - cur.roomSize) * t
  }

  setListener(eyePos, yawDeg) {
    if (!eyePos) return
    this.listenerPos[0] = eyePos[0]
    this.listenerPos[1] = eyePos[1]
    this.listenerPos[2] = eyePos[2]
    const rad = (yawDeg * Math.PI) / 180
    this.listenerRight[0] = -Math.sin(rad)
    this.listenerRight[1] = 0
    this.listenerRight[2] = Math.cos(rad)
  }

  play(
    key,
    { volume = 0.7, pitch = 1.0, pitchMin = null, pitchMax = null, pan = 0, loop = false, reverb = 0, lpfAlpha = 1.0 } = {}
  ) {
    if (!this.device || !key || (!loop && this.masterVolume <= 0.001)) return
    const clip = this._resolveClip(key)
    if (!clip) {
      if (this._isKnownClip(key) && typeof globalThis.__REQUEST_AUDIO_CLIP__ === 'function') {
        globalThis.__REQUEST_AUDIO_CLIP__(key)
      }
      return
    }

    const finalPitch = pitchMin !== null && pitchMax !== null
      ? pitchMin + Math.random() * (pitchMax - pitchMin)
      : pitch
    const angle = (clamp(pan, -1, 1) + 1) * 0.25 * Math.PI

    if (this.voices.length >= MAX_ACTIVE_VOICES) {
      const evictIdx = this.voices.findIndex((v) => !v.loop)
      if (evictIdx >= 0) this.voices.splice(evictIdx, 1)
      else this.voices.shift()
    }

    const reverbSend = loop ? 0 : clamp(Number(reverb) || 0, 0, 1.35)
    const wasIdle = this.voices.length === 0 && this.reverbTailSamples <= 0
    const voice = {
      id: this._nextVoiceId++,
      clip,
      pos: 0,
      speed: clamp(finalPitch, 0.35, 2.5) * (SAMPLE_RATE / this.deviceRate),
      gainL: Math.cos(angle) * volume,
      gainR: Math.sin(angle) * volume,
      curGainL: Math.cos(angle) * volume,
      curGainR: Math.sin(angle) * volume,
      loop: Boolean(loop),
      fade: 1,
      fadeStep: 0,
      lpfAlpha: clamp(Number(lpfAlpha) || 1.0, 0.08, 1.0),
      lpfState: 0,
      reverbSend,
    }
    this.voices.push(voice)
    if (
      this.reverbBus &&
      this.spatialAudioEnabled &&
      reverbSend > 0.001 &&
      ((this.targetAcoustics?.wet || 0) > 0.002 || (this.curAcoustics?.wet || 0) > 0.002)
    ) {
      const tailSec = clamp((this.targetAcoustics?.rt60 || 0.25) * 1.25, 0.25, 2.3)
      this.reverbTailSamples = Math.max(this.reverbTailSamples, Math.ceil(this.deviceRate * tailSec))
    }

    if (this._worker && !this._workerFailed && (this._writeMode === 1 || this._writeMode === 2)) {
      const clipKey = this._clipKeyMap.get(clip) || this._normalizeClipKey(key) || String(key)
      if (!this._workerSyncedClips.has(clipKey)) {
        this._workerSyncedClips.add(clipKey)
        const copy = new Float32Array(clip)
        this._worker.postMessage({ type: 'register_clip', key: clipKey, buffer: copy.buffer }, [copy.buffer])
      }
      this._worker.postMessage({
        type: 'start_voice',
        maxActiveVoices: MAX_ACTIVE_VOICES,
        reverbTailSamples: this.reverbTailSamples,
        voice: {
          id: voice.id,
          clipKey,
          speed: voice.speed,
          gainL: voice.gainL,
          gainR: voice.gainR,
          loop: voice.loop,
          fade: voice.fade,
          fadeStep: voice.fadeStep,
          lpfAlpha: voice.lpfAlpha,
          reverbSend: voice.reverbSend,
        },
      })
    }

    if (wasIdle) this.update(2)
    return voice
  }

  play3D(key, worldPos, { volume = 0.8, pitch = 1.0, pitchMin = 0.94, pitchMax = 1.06, maxDistance = 28, rolloff = 1.55, reverb = null, occlude = true } = {}) {
    if (!this.device || !key || !worldPos || this.masterVolume <= 0.001) return
    const dx = worldPos[0] - this.listenerPos[0]
    const dy = worldPos[1] - this.listenerPos[1]
    const dz = worldPos[2] - this.listenerPos[2]
    const dist = Math.hypot(dx, dy, dz)
    if (dist >= maxDistance) return

    const safeRolloff = clamp(Number(rolloff) || 1.55, 0.5, 4.0)
    const atten = Math.pow(1 - dist / maxDistance, safeRolloff)
    const pan = dist > 0.25
      ? clamp((dx * this.listenerRight[0] + dz * this.listenerRight[2]) / dist, -1, 1)
      : 0

    let gainMul = 1
    let lpfAlpha = 1
    let finalReverb = reverb === null ? 0.85 : Number(reverb) || 0
    if (this.spatialAudioEnabled) {
      if (this.spatialWorld && occlude) {
        const occ = computeSoundOcclusion(this.spatialWorld, this.listenerPos, worldPos, this._occScratch)
        gainMul = safeRolloff < 1.35 ? Math.max(occ.gainMul, 0.34) : occ.gainMul
        lpfAlpha = occ.lpfAlpha
        if (finalReverb > 0) {
          finalReverb = clamp(finalReverb + (dist / maxDistance) * 0.42 + occ.reverbBoost, 0, 1.35)
        }
      } else if (finalReverb > 0) {
        finalReverb = clamp(finalReverb + (dist / maxDistance) * 0.35, 0, 1.35)
      }
    } else {
      finalReverb = 0
    }

    this.play(key, {
      volume: volume * atten * gainMul,
      pitch,
      pitchMin,
      pitchMax,
      pan,
      reverb: finalReverb,
      lpfAlpha,
    })
  }

  update(maxChunksOverride = 0) {
    if (!this.device || !this.chunkBuf) return
    if (this.device.isSuspended) {
      this.estQueuedFrames = 0
      return
    }
    try {
      const now = performance.now()
      const dtSec = Math.min(0.25, Math.max(0, (now - this.lastUpdateMs) / 1000))
      this.lastUpdateMs = now
      this.estQueuedFrames = Math.max(0, this.estQueuedFrames - dtSec * this.deviceRate)

      const hasNativeQueued = typeof this.device.queued === 'number' && Number.isFinite(this.device.queued)
      if (hasNativeQueued && this.frameBytes > 0) {
        this.estQueuedFrames = Math.min(this.estQueuedFrames, Math.ceil(this.device.queued / this.frameBytes))
      }

      const targetFrames = this.targetQueuedFrames || TARGET_QUEUED_FRAMES
      const targetBytes = targetFrames * this.frameBytes
      const baseMaxIter = this.maxChunksPerUpdate || 8
      const maxIter = maxChunksOverride > 0 ? Math.min(baseMaxIter, maxChunksOverride) : baseMaxIter
      const hasDirectStereo = this._writeMode === 1 && typeof this.device.enqueueFloat32Stereo === 'function'

      if (this._worker && !this._workerFailed && (this._writeMode === 1 || this._writeMode === 2)) {
        let drained = 0
        while (
          this._workerReadyChunks.length > 0 &&
          this.estQueuedFrames < targetFrames &&
          (!hasNativeQueued || this.device.queued < targetBytes) &&
          drained < maxIter
        ) {
          drained++
          const item = this._workerReadyChunks.shift()
          if (item.writeMode === 1 && hasDirectStereo) {
            this.device.enqueueFloat32Stereo(new Float32Array(item.buffer), CHUNK_FRAMES)
          } else {
            this.device.enqueue(Buffer.from(item.buffer))
          }
          this.estQueuedFrames += CHUNK_FRAMES
        }

        const hasAudioWork = this.voices.length > 0 || (this.spatialAudioEnabled && this.reverbTailSamples > 0)
        if (hasAudioWork && this._workerInFlightBatches < 3) {
          const desiredAhead = Math.max(maxIter, Math.ceil(Math.max(0, targetFrames - this.estQueuedFrames) / CHUNK_FRAMES) + 2)
          const pending = this._workerReadyChunks.length + this._workerInFlightChunks
          const toRequest = Math.min(8, Math.max(0, desiredAhead - pending))
          if (toRequest > 0) {
            this._workerInFlightChunks += toRequest
            this._workerInFlightBatches++
            this._worker.postMessage({
              type: 'render_chunks',
              epoch: this._workerEpoch,
              reverbEpoch: this._reverbEpoch,
              count: toRequest,
              writeMode: this._writeMode,
              masterVolume: this.masterVolume,
              spatialAudioEnabled: this.spatialAudioEnabled,
              acoustics: this.curAcoustics,
            })
          }
        }

        if (this.device.playing === false && typeof this.device.play === 'function') {
          this.device.play()
          if (this.device.playing === false) this.device.play(true)
        }
        return
      }

      const hasAudioWork = this.voices.length > 0 || (this.spatialAudioEnabled && this.reverbTailSamples > 0)
      if (!hasAudioWork) return

      let safety = 0
      while (
        (this.voices.length > 0 || (this.spatialAudioEnabled && this.reverbTailSamples > 0)) &&
        this.estQueuedFrames < targetFrames &&
        (!hasNativeQueued || this.device.queued < targetBytes) &&
        safety < maxIter
      ) {
        safety++
        this.mixChunk()
        if (hasDirectStereo) {
          this.device.enqueueFloat32Stereo(this._f32View, CHUNK_FRAMES)
        } else {
          this.device.enqueue(this.chunkBuf)
        }
        this.estQueuedFrames += CHUNK_FRAMES
      }

      if (this.voices.length === 0 && this.reverbTailSamples <= 0) {
        this.reverbBus?.clear()
      }

      if (this.device.playing === false && typeof this.device.play === 'function') {
        this.device.play()
        if (this.device.playing === false) this.device.play(true)
      }
    } catch (err) {
      if (!this._warnedUpdateErr) {
        this._warnedUpdateErr = true
        console.warn('[Audio] Playback update error:', err?.message || err)
      }
    }
  }

  mixChunk() {
    const master = this.masterVolume
    const ch = this.deviceChannels
    const bps = this.bps || 2
    const buf = this.chunkBuf
    const write = this.sampleWriter
    const writeMode = this._writeMode
    const f32Out = this._f32View
    const i16Out = this._i16View
    const mixL = this._mixL
    const mixR = this._mixR
    const sendL = this._sendL
    const sendR = this._sendR
    const reverbBus = this.reverbBus
    const ac = this.curAcoustics
    const targetWet = Math.max(0, Number(ac?.wet) || 0)
    const reverbPossible = Boolean(this.spatialAudioEnabled && reverbBus && targetWet > 0.002)
    const reverbRampingOut = Boolean(this.spatialAudioEnabled && reverbBus && !reverbPossible && this._lastReverbWet > 0.002)
    let hasSend = false

    mixL.fill(0)
    mixR.fill(0)

    const voices = this.voices
    for (let v = voices.length - 1; v >= 0; v--) {
      const voice = voices[v]
      const clip = voice.clip
      const len = clip.length
      if (len === 0) {
        voices.splice(v, 1)
        continue
      }

      let pos = voice.pos
      const loop = voice.loop
      if (pos >= len) {
        if (loop) {
          pos %= len
        } else {
          voices.splice(v, 1)
          continue
        }
      }

      const speed = voice.speed
      const targetGainL = voice.gainL
      const targetGainR = voice.gainR
      let curGainL = typeof voice.curGainL === 'number' ? voice.curGainL : targetGainL
      let curGainR = typeof voice.curGainR === 'number' ? voice.curGainR : targetGainR
      const rampGain = Math.abs(targetGainL - curGainL) > 1e-4 || Math.abs(targetGainR - curGainR) > 1e-4
      const gainStepL = rampGain ? (targetGainL - curGainL) / CHUNK_FRAMES : 0
      const gainStepR = rampGain ? (targetGainR - curGainR) / CHUNK_FRAMES : 0
      const lpfAlpha = voice.lpfAlpha
      const fadeStep = voice.fadeStep
      const reverbSend = voice.reverbSend
      const useLpf = lpfAlpha < 0.999
      const useFade = fadeStep > 0
      const useSend = reverbPossible && reverbSend > 0.001

      if (!useLpf && !useFade && !useSend && !rampGain && speed === 1) {
        let idx = pos | 0
        if (!loop) {
          const remaining = len - idx
          const count = remaining < CHUNK_FRAMES ? remaining : CHUNK_FRAMES
          for (let i = 0; i < count; i++) {
            const s = clip[idx + i]
            mixL[i] += s * targetGainL
            mixR[i] += s * targetGainR
          }
          idx += count
          if (idx >= len) {
            voices.splice(v, 1)
          } else {
            voice.pos = idx
          }
          continue
        }

        for (let i = 0; i < CHUNK_FRAMES; i++) {
          const s = clip[idx]
          mixL[i] += s * targetGainL
          mixR[i] += s * targetGainR
          if (++idx >= len) idx = 0
        }
        voice.pos = idx
        continue
      }

      let lpfState = voice.lpfState
      let fade = voice.fade
      let finished = false
      const lastIdx = len - 1

      if (useSend) {
        if (!hasSend) {
          sendL.fill(0)
          sendR.fill(0)
          hasSend = true
        }
        let gL = curGainL
        let gR = curGainR
        for (let i = 0; i < CHUNK_FRAMES; i++) {
          let idx = pos | 0
          if (idx >= len) {
            if (loop) {
              pos %= len
              idx = pos | 0
            } else {
              finished = true
              break
            }
          }
          const nextIdx = idx < lastIdx ? idx + 1 : loop ? 0 : idx
          const s0 = clip[idx]
          let sample = s0 + (clip[nextIdx] - s0) * (pos - idx)
          if (useLpf) {
            lpfState += lpfAlpha * (sample - lpfState)
            sample = lpfState
          }
          if (useFade) {
            fade -= fadeStep
            if (fade <= 0) {
              finished = true
              break
            }
            sample *= fade
          }
          const outSampleL = sample * gL
          const outSampleR = sample * gR
          mixL[i] += outSampleL
          mixR[i] += outSampleR
          sendL[i] += outSampleL * reverbSend
          sendR[i] += outSampleR * reverbSend
          if (rampGain) {
            gL += gainStepL
            gR += gainStepR
          }
          pos += speed
          if (loop && pos >= len) pos %= len
        }
        curGainL = rampGain ? (finished ? gL : targetGainL) : targetGainL
        curGainR = rampGain ? (finished ? gR : targetGainR) : targetGainR
      } else {
        let gL = curGainL
        let gR = curGainR
        for (let i = 0; i < CHUNK_FRAMES; i++) {
          let idx = pos | 0
          if (idx >= len) {
            if (loop) {
              pos %= len
              idx = pos | 0
            } else {
              finished = true
              break
            }
          }
          const nextIdx = idx < lastIdx ? idx + 1 : loop ? 0 : idx
          const s0 = clip[idx]
          let sample = s0 + (clip[nextIdx] - s0) * (pos - idx)
          if (useLpf) {
            lpfState += lpfAlpha * (sample - lpfState)
            sample = lpfState
          }
          if (useFade) {
            fade -= fadeStep
            if (fade <= 0) {
              finished = true
              break
            }
            sample *= fade
          }
          mixL[i] += sample * gL
          mixR[i] += sample * gR
          if (rampGain) {
            gL += gainStepL
            gR += gainStepR
          }
          pos += speed
          if (loop && pos >= len) pos %= len
        }
        curGainL = rampGain ? (finished ? gL : targetGainL) : targetGainL
        curGainR = rampGain ? (finished ? gR : targetGainR) : targetGainR
      }

      if (finished) {
        voices.splice(v, 1)
      } else {
        voice.pos = pos
        voice.lpfState = lpfState
        voice.fade = fade
        voice.curGainL = curGainL
        voice.curGainR = curGainR
      }
    }

    if (reverbPossible && (hasSend || this.reverbTailSamples > 0)) {
      reverbBus.prepareBlock(ac)
      const rInL = hasSend ? sendL : this._zeroBuf
      const rInR = hasSend ? sendR : this._zeroBuf
      reverbBus.processBlock(rInL, rInR, mixL, mixR, targetWet, CHUNK_FRAMES, this._lastReverbWet)
      this._lastReverbWet = targetWet
    } else if (reverbRampingOut) {
      reverbBus.processBlock(this._zeroBuf, this._zeroBuf, mixL, mixR, 0, CHUNK_FRAMES, this._lastReverbWet)
      this._lastReverbWet = 0
    }

    if (writeMode === 1) {
      for (let i = 0, p = 0; i < CHUNK_FRAMES; i++, p += 2) {
        f32Out[p] = fastTanh(mixL[i] * master)
        f32Out[p + 1] = fastTanh(mixR[i] * master)
      }
    } else if (writeMode === 2) {
      for (let i = 0, p = 0; i < CHUNK_FRAMES; i++, p += 2) {
        i16Out[p] = (fastTanh(mixL[i] * master) * 32767) | 0
        i16Out[p + 1] = (fastTanh(mixR[i] * master) * 32767) | 0
      }
    } else {
      const frameBytes = this.frameBytes
      for (let i = 0, frameOff = 0; i < CHUNK_FRAMES; i++, frameOff += frameBytes) {
        const outL = fastTanh(mixL[i] * master)
        const outR = fastTanh(mixR[i] * master)
        if (ch === 1) {
          write(buf, (outL + outR) * 0.5, frameOff)
        } else {
          write(buf, outL, frameOff)
          write(buf, outR, frameOff + bps)
          for (let c = 2; c < ch; c++) write(buf, 0, frameOff + c * bps)
        }
      }
    }

    if (this.reverbTailSamples > 0) {
      this.reverbTailSamples = Math.max(0, this.reverbTailSamples - CHUNK_FRAMES)
    }
    if (!hasSend && targetWet <= 0.002 && this._lastReverbWet <= 0.002) {
      this.reverbTailSamples = 0
      this._lastReverbWet = 0
      reverbBus?.clear()
    } else if (this.voices.length === 0 && this.reverbTailSamples <= 0) {
      this._lastReverbWet = 0
      reverbBus?.clear()
    }
  }

  dispose() {
    this._disposed = true
    this._disposeAudioWorker()
    this.voices = []
    this.ambientVoice = null
    this.menuMusicVoice = null
    this.menuMusicKey = null
    this.rainVoice = null
    this.rainCurrentVol = 0
    this.prologueSirenVoice = null
    this.prologueTrafficVoice = null
    this.prologueTrafficCurrentVol = 0
    this.prologueSirenCurrentVol = 0
    this.reverbTailSamples = 0
    this.reverbBus?.clear()
    this.spatialWorld = null
    if (this.device?.close) {
      try { this.device.close() } catch {}
    }
    this.device = null
  }
}
