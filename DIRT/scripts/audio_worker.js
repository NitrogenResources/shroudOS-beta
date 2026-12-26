import { parentPort, workerData } from 'node:worker_threads'
import { StereoReverbBus } from './acoustics.js'
import { clamp, fastTanh } from './utils.js'

const SAMPLE_RATE = 44100
const CHUNK_FRAMES = 512



let deviceRate = Math.max(8000, Number(workerData?.deviceRate) || SAMPLE_RATE)
let outputMode = workerData?.writeMode === 1 ? 1 : 2 // 1 = f32 stereo, 2 = s16 stereo
let reverbBus = workerData?.enableReverb ? new StereoReverbBus(deviceRate) : null

const clips = new Map()
const voices = []
const finishedIds = []
let reverbTailSamples = 0
let lastReverbWet = 0
let masterVolume = 0.8
let spatialAudioEnabled = true
let acoustics = {
  wet: 0.05,
  rt60: 0.18,
  earlyDelayMs: 20,
  earlyGain: 0.06,
  hallSlapMs: 48,
  hallSlapGain: 0,
  hallPan: 0,
  damping: 0.72,
  hallwayFactor: 0,
}

const mixL = new Float32Array(CHUNK_FRAMES)
const mixR = new Float32Array(CHUNK_FRAMES)
const sendL = new Float32Array(CHUNK_FRAMES)
const sendR = new Float32Array(CHUNK_FRAMES)
const zeroBuf = new Float32Array(CHUNK_FRAMES)

function mixSingleChunk(mode) {
  const master = masterVolume
  const ac = acoustics
  const targetWet = Math.max(0, Number(ac?.wet) || 0)
  const reverbPossible = Boolean(spatialAudioEnabled && reverbBus && targetWet > 0.002)
  const reverbRampingOut = Boolean(spatialAudioEnabled && reverbBus && !reverbPossible && lastReverbWet > 0.002)
  let hasSend = false

  mixL.fill(0)
  mixR.fill(0)

  for (let v = voices.length - 1; v >= 0; v--) {
    const voice = voices[v]
    const clip = voice.clip
    const len = clip ? clip.length : 0
    if (len === 0) {
      voices.splice(v, 1)
      finishedIds.push(voice.id)
      continue
    }

    let pos = voice.pos
    const loop = voice.loop
    if (pos >= len) {
      if (loop) {
        pos %= len
      } else {
        voices.splice(v, 1)
        finishedIds.push(voice.id)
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
          finishedIds.push(voice.id)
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
      finishedIds.push(voice.id)
    } else {
      voice.pos = pos
      voice.lpfState = lpfState
      voice.fade = fade
      voice.curGainL = curGainL
      voice.curGainR = curGainR
    }
  }

  if (reverbPossible && (hasSend || reverbTailSamples > 0)) {
    reverbBus.prepareBlock(ac)
    const rInL = hasSend ? sendL : zeroBuf
    const rInR = hasSend ? sendR : zeroBuf
    reverbBus.processBlock(rInL, rInR, mixL, mixR, targetWet, CHUNK_FRAMES, lastReverbWet)
    lastReverbWet = targetWet
  } else if (reverbRampingOut) {
    reverbBus.processBlock(zeroBuf, zeroBuf, mixL, mixR, 0, CHUNK_FRAMES, lastReverbWet)
    lastReverbWet = 0
  }

  if (reverbTailSamples > 0) {
    reverbTailSamples = Math.max(0, reverbTailSamples - CHUNK_FRAMES)
  }
  if (!hasSend && targetWet <= 0.002 && lastReverbWet <= 0.002) {
    reverbTailSamples = 0
    lastReverbWet = 0
    reverbBus?.clear()
  } else if (voices.length === 0 && reverbTailSamples <= 0) {
    lastReverbWet = 0
    reverbBus?.clear()
  }

  if (mode === 1) {
    const out = new Float32Array(CHUNK_FRAMES * 2)
    for (let i = 0, p = 0; i < CHUNK_FRAMES; i++, p += 2) {
      out[p] = fastTanh(mixL[i] * master)
      out[p + 1] = fastTanh(mixR[i] * master)
    }
    return out.buffer
  }

  const out = new Int16Array(CHUNK_FRAMES * 2)
  for (let i = 0, p = 0; i < CHUNK_FRAMES; i++, p += 2) {
    out[p] = (fastTanh(mixL[i] * master) * 32767) | 0
    out[p + 1] = (fastTanh(mixR[i] * master) * 32767) | 0
  }
  return out.buffer
}

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return

  switch (msg.type) {
    case 'init_device': {
      deviceRate = Math.max(8000, Number(msg.deviceRate) || SAMPLE_RATE)
      outputMode = msg.writeMode === 1 ? 1 : 2
      voices.length = 0
      reverbTailSamples = 0
      lastReverbWet = 0
      reverbBus = msg.enableReverb ? new StereoReverbBus(deviceRate) : null
      break
    }

    case 'register_clip': {
      if (msg.key && msg.buffer) {
        clips.set(msg.key, new Float32Array(msg.buffer))
      }
      break
    }

    case 'clear_clips': {
      clips.clear()
      voices.length = 0
      reverbTailSamples = 0
      lastReverbWet = 0
      reverbBus?.clear()
      break
    }

    case 'clear_reverb': {
      reverbTailSamples = 0
      lastReverbWet = 0
      reverbBus?.clear()
      break
    }

    case 'reset_voices': {
      voices.length = 0
      reverbTailSamples = 0
      lastReverbWet = 0
      reverbBus?.clear()
      break
    }

    case 'start_voice': {
      const v = msg.voice
      if (!v) break
      const clip = clips.get(v.clipKey)
      if (!clip) {
        finishedIds.push(v.id)
        break
      }
      const maxActive = msg.maxActiveVoices || 32
      if (voices.length >= maxActive) {
        const evictIdx = voices.findIndex((item) => !item.loop)
        if (evictIdx >= 0) {
          voices.splice(evictIdx, 1)
        } else {
          voices.shift()
        }
      }
      voices.push({
        id: v.id,
        clip,
        pos: 0,
        speed: v.speed,
        gainL: v.gainL,
        gainR: v.gainR,
        curGainL: v.gainL,
        curGainR: v.gainR,
        loop: Boolean(v.loop),
        fade: clamp(v.fade ?? 1, 0, 1),
        fadeStep: Math.max(0, Number(v.fadeStep) || 0),
        lpfAlpha: clamp(v.lpfAlpha ?? 1, 0.08, 1),
        lpfState: 0,
        reverbSend: v.reverbSend || 0,
      })
      if (typeof msg.reverbTailSamples === 'number' && msg.reverbTailSamples > reverbTailSamples) {
        reverbTailSamples = msg.reverbTailSamples
      }
      break
    }

    case 'update_voice': {
      const id = msg.id
      for (let i = 0; i < voices.length; i++) {
        if (voices[i].id === id) {
          const voice = voices[i]
          if (typeof msg.gainL === 'number') voice.gainL = msg.gainL
          if (typeof msg.gainR === 'number') voice.gainR = msg.gainR
          if (typeof msg.speed === 'number' && msg.speed > 0) voice.speed = msg.speed
          if (typeof msg.fade === 'number') voice.fade = msg.fade
          if (typeof msg.fadeStep === 'number') voice.fadeStep = msg.fadeStep
          break
        }
      }
      break
    }

    case 'render_chunks': {
      if (typeof msg.masterVolume === 'number') masterVolume = msg.masterVolume
      if (typeof msg.spatialAudioEnabled === 'boolean') spatialAudioEnabled = msg.spatialAudioEnabled
      if (msg.acoustics) acoustics = msg.acoustics

      const count = Math.max(0, Math.min(16, msg.count | 0))
      const mode = msg.writeMode === 1 ? 1 : (msg.writeMode === 2 ? 2 : outputMode)
      const buffers = []
      const transfer = []
      finishedIds.length = 0

      for (let k = 0; k < count; k++) {
        if (voices.length === 0 && (!spatialAudioEnabled || reverbTailSamples <= 0)) {
          break
        }
        const buf = mixSingleChunk(mode)
        buffers.push(buf)
        transfer.push(buf)
      }

      parentPort.postMessage(
        {
          type: 'chunks_rendered',
          epoch: msg.epoch | 0,
          reverbEpoch: msg.reverbEpoch | 0,
          requested: count,
          writeMode: mode,
          buffers,
          finishedIds: finishedIds.length > 0 ? finishedIds.slice() : null,
          reverbTailSamples,
          activeCount: voices.length,
        },
        transfer
      )
      finishedIds.length = 0
      break
    }
  }
})
