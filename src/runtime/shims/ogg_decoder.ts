import { vfs } from '../vfs';
import { ensureAudioContext } from '../bridge';

// Fast browser-native OGG decoder replacing Node vm/WASM cjs loaders.
// Decodes via AudioContext.decodeAudioData and mixes down to resampled mono Float32Array.

function resampleMono(samples: Float32Array, srcRate: number, dstRate: number): Float32Array {
  if (!samples || samples.length === 0 || srcRate === dstRate) return samples;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[idx] ?? 0;
    const b = samples[Math.min(samples.length - 1, idx + 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

export async function decodeOggBufferAsMonoFloat(buf: Uint8Array, targetSampleRate = 44100): Promise<Float32Array> {
  const ctx = ensureAudioContext();
  if (!ctx || typeof ctx.decodeAudioData !== 'function') {
    return new Float32Array(0);
  }
  try {
    // Copy into a standalone ArrayBuffer because decodeAudioData detaches the buffer
    const copy = buf.slice().buffer;
    const audioBuf = await ctx.decodeAudioData(copy);
    const len = audioBuf.length;
    const chCount = audioBuf.numberOfChannels;
    let mono: Float32Array;
    if (chCount <= 1) {
      mono = new Float32Array(audioBuf.getChannelData(0));
    } else {
      mono = new Float32Array(len);
      const inv = 1 / chCount;
      for (let c = 0; c < chCount; c++) {
        const ch = audioBuf.getChannelData(c);
        for (let i = 0; i < len; i++) mono[i] += ch[i] * inv;
      }
    }
    return resampleMono(mono, audioBuf.sampleRate || targetSampleRate, targetSampleRate);
  } catch {
    // Unsupported codec (e.g. older iOS Safari Ogg Vorbis) degrades quietly to silence instead of crashing boot
    return new Float32Array(0);
  }
}

export function detectOggCodec(_buf: Uint8Array): 'vorbis' | 'opus' | 'unknown' {
  return 'vorbis';
}

export function resampleMonoFloat(samples: Float32Array, srcRate: number, dstRate: number): Float32Array {
  return resampleMono(samples, srcRate, dstRate);
}

export async function loadOggAsMonoFloat(filePath: string, targetSampleRate = 44100): Promise<Float32Array> {
  const buf = vfs.readFileSync(filePath) as Uint8Array;
  return decodeOggBufferAsMonoFloat(buf, targetSampleRate);
}

export async function disposeOggDecoders(): Promise<void> {}
