import { decode, encode } from 'fast-png';
import { wrapBuffer, type BufferLike } from '../globals';

function expandToRGBA(decoded: ReturnType<typeof decode>): Uint8Array {
  const { width, height, channels, data, depth } = decoded;
  const pixelCount = width * height;
  const rgba = new Uint8Array(pixelCount * 4);
  const scale = depth === 16 ? 1 / 257 : 1;

  if (channels === 4) {
    if (depth === 8 && data instanceof Uint8Array && data.byteLength === pixelCount * 4) {
      return data;
    }
    for (let i = 0; i < pixelCount * 4; i++) {
      rgba[i] = Math.round((data[i] || 0) * scale);
    }
    return rgba;
  }

  if (channels === 3) {
    for (let i = 0; i < pixelCount; i++) {
      const s = i * 3;
      const d = i * 4;
      rgba[d] = Math.round((data[s] || 0) * scale);
      rgba[d + 1] = Math.round((data[s + 1] || 0) * scale);
      rgba[d + 2] = Math.round((data[s + 2] || 0) * scale);
      rgba[d + 3] = 255;
    }
    return rgba;
  }

  if (channels === 2) {
    for (let i = 0; i < pixelCount; i++) {
      const v = Math.round((data[i * 2] || 0) * scale);
      const a = Math.round((data[i * 2 + 1] || 0) * scale);
      const d = i * 4;
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = a;
    }
    return rgba;
  }

  // Grayscale (1 channel)
  for (let i = 0; i < pixelCount; i++) {
    const v = Math.round((data[i] || 0) * scale);
    const d = i * 4;
    rgba[d] = v;
    rgba[d + 1] = v;
    rgba[d + 2] = v;
    rgba[d + 3] = 255;
  }
  return rgba;
}

export const PNG = {
  sync: {
    read(buf: Uint8Array | ArrayBuffer): { width: number; height: number; data: BufferLike } {
      const input = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      const decoded = decode(input);
      const rgba = expandToRGBA(decoded);
      return {
        width: decoded.width,
        height: decoded.height,
        data: wrapBuffer(rgba),
      };
    },
    write(png: { width: number; height: number; data: Uint8Array }): BufferLike {
      const out = encode({
        width: png.width,
        height: png.height,
        data: png.data,
        channels: 4,
        depth: 8,
      });
      return wrapBuffer(out);
    },
  },
};

export default { PNG };
