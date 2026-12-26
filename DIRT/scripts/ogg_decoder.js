import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const VENDOR_DIR = path.join(__dirname, 'vendor')

const VORBIS_HEADER = Buffer.from([0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]) // \x01vorbis
const OPUS_HEADER = Buffer.from('OpusHead', 'ascii')
const OGG_MAGIC = Buffer.from('OggS', 'ascii')

function loadDecoderBundle(cjsFile) {
  const code = fs.readFileSync(cjsFile, 'utf8')
  const mod = { exports: {} }
  const ctx = {
    module: mod,
    exports: mod.exports,
    console,
    Worker: class {},
    TextDecoder,
    TextEncoder,
    Uint8Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    BigInt64Array,
    BigUint64Array,
    ArrayBuffer,
    DataView,
    WebAssembly,
    Math,
    Promise,
    setTimeout,
    clearTimeout,
    document: {
      currentScript: { tagName: 'SCRIPT', src: 'https://local/ogg-decoder.js' },
      getElementsByTagName: () => [],
    },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    require: () => class {},
  }
  ctx.self = ctx
  ctx.globalThis = ctx
  const ret = vm.runInNewContext(code, ctx)
  return Object.keys(mod.exports).length ? mod.exports : ret
}

function createSerializedDecoder(bundleName, exportName) {
  let instancePromise = null
  let queue = Promise.resolve()

  const ensureInstance = async () => {
    if (!instancePromise) {
      instancePromise = (async () => {
        const exportsObj = loadDecoderBundle(path.join(VENDOR_DIR, bundleName))
        const DecoderClass = exportsObj?.[exportName]
        if (typeof DecoderClass !== 'function') {
          throw new Error(`Failed to load ${exportName} from ${bundleName}`)
        }
        const dec = new DecoderClass()
        await dec.ready
        return dec
      })()
    }
    return instancePromise
  }

  return {
    decode(bytes) {
      const task = queue.then(async () => {
        const dec = await ensureInstance()
        return dec.decodeFile(bytes)
      })
      queue = task.catch(() => {})
      return task
    },
    async dispose() {
      const pending = queue
      queue = Promise.resolve()
      await pending.catch(() => {})
      if (instancePromise) {
        const p = instancePromise
        instancePromise = null
        try {
          const dec = await p
          dec?.free?.()
        } catch {
          // ignore
        }
      }
    },
  }
}

const vorbisRunner = createSerializedDecoder('ogg-vorbis-decoder.min.cjs', 'OggVorbisDecoder')
const opusRunner = createSerializedDecoder('ogg-opus-decoder.min.cjs', 'OggOpusDecoder')

export function resampleMonoFloat(monoSrc, srcRate, targetRate = 44100) {
  if (!srcRate || srcRate === targetRate || monoSrc.length === 0) return monoSrc
  const srcFrames = monoSrc.length
  const dstFrames = Math.max(1, Math.round((srcFrames * targetRate) / srcRate))
  const resampled = new Float32Array(dstFrames)
  const ratio = srcFrames / dstFrames
  for (let i = 0; i < dstFrames; i++) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const a = monoSrc[idx] ?? 0
    const b = monoSrc[Math.min(srcFrames - 1, idx + 1)] ?? a
    resampled[i] = a + (b - a) * frac
  }
  return resampled
}

export function detectOggCodec(buf) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)
  if (bytes.length < 28 || bytes.indexOf(OGG_MAGIC) !== 0) {
    throw new Error('Not an Ogg container file (missing OggS header)')
  }
  const probe = bytes.subarray(0, Math.min(bytes.length, 512))
  if (probe.includes(OPUS_HEADER)) return 'opus'
  if (probe.includes(VORBIS_HEADER)) return 'vorbis'
  return 'unknown'
}

function mixDecodedToMono(decoded, targetSampleRate) {
  const channels = Array.isArray(decoded?.channelData) ? decoded.channelData : []
  const samplesDecoded = decoded?.samplesDecoded || channels[0]?.length || 0
  if (channels.length === 0 || samplesDecoded <= 0) {
    const errMsg = decoded?.errors?.[0]?.message || 'Ogg stream produced no audio samples'
    throw new Error(errMsg)
  }

  let mono
  if (channels.length === 1) {
    const ch0 = channels[0]
    mono = ch0.length === samplesDecoded ? new Float32Array(ch0) : new Float32Array(ch0.subarray(0, samplesDecoded))
  } else {
    mono = new Float32Array(samplesDecoded)
    const invCh = 1 / channels.length
    for (let i = 0; i < samplesDecoded; i++) {
      let sum = 0
      for (let c = 0; c < channels.length; c++) {
        sum += channels[c][i] || 0
      }
      mono[i] = sum * invCh
    }
  }

  return resampleMonoFloat(mono, decoded.sampleRate || targetSampleRate, targetSampleRate)
}

export async function decodeOggBufferAsMonoFloat(buf, targetSampleRate = 44100) {
  const u8 = buf instanceof Uint8Array
    ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    : new Uint8Array(buf)
  const codec = detectOggCodec(u8)

  if (codec === 'opus') {
    const decoded = await opusRunner.decode(u8)
    return mixDecodedToMono(decoded, targetSampleRate)
  }
  if (codec === 'vorbis') {
    const decoded = await vorbisRunner.decode(u8)
    return mixDecodedToMono(decoded, targetSampleRate)
  }

  try {
    const decoded = await vorbisRunner.decode(u8)
    return mixDecodedToMono(decoded, targetSampleRate)
  } catch {
    const decoded = await opusRunner.decode(u8)
    return mixDecodedToMono(decoded, targetSampleRate)
  }
}

export async function loadOggAsMonoFloat(filePath, targetSampleRate = 44100) {
  const buf = fs.readFileSync(filePath)
  return decodeOggBufferAsMonoFloat(buf, targetSampleRate)
}

export async function disposeOggDecoders() {
  await Promise.all([vorbisRunner.dispose(), opusRunner.dispose()])
}
