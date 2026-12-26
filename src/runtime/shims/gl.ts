import { getActiveCanvas, notifyWebGLContextLost } from '../bridge';

// Drop-in replacement for @kmamal/gl returning the active browser <canvas> WebGL context.
// Prefers WebGL 1.0 first so engine shaders and OES_element_index_uint / OES_vertex_array_object
// match @kmamal/gl behavior identically across desktop and mobile browsers.
export default function createContext(
  _width: number,
  _height: number,
  opts?: { stencil?: boolean; antialias?: boolean; preserveDrawingBuffer?: boolean }
): WebGLRenderingContext {
  const canvas = getActiveCanvas();
  if (!canvas) {
    throw new Error('WebGL canvas is not mounted');
  }

  const attrs: WebGLContextAttributes = {
    alpha: false,
    depth: true,
    stencil: Boolean(opts?.stencil ?? true),
    antialias: Boolean(opts?.antialias ?? false),
    premultipliedAlpha: false,
    preserveDrawingBuffer: Boolean(opts?.preserveDrawingBuffer ?? false),
    powerPreference: 'high-performance',
  };

  const gl =
    canvas.getContext('webgl', attrs) ||
    (canvas.getContext('experimental-webgl', attrs) as WebGLRenderingContext | null);

  if (!gl) {
    throw new Error('WebGL is not supported in this browser or device.');
  }

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    notifyWebGLContextLost(true);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    notifyWebGLContextLost(false);
  });

  // Compatibility no-ops used by @kmamal/gl desktop callers
  const glAny = gl as unknown as Record<string, unknown>;
  if (typeof glAny.swap !== 'function') {
    glAny.swap = () => {};
  }
  if (typeof glAny.destroy !== 'function') {
    glAny.destroy = () => {};
  }
  if (typeof glAny.resize !== 'function') {
    glAny.resize = (w: number, h: number) => {
      if (w > 0 && h > 0) {
        canvas.width = Math.max(1, Math.floor(w));
        canvas.height = Math.max(1, Math.floor(h));
      }
    };
  }

  return gl;
}
