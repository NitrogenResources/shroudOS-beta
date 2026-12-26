import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { mat4, vec3 } from 'gl-matrix'
import { createTexture2D, compileShader, createProgram } from './gl_utils.js'
import { lerp, distSq3D } from './utils.js'
import { extractVelumGeometry } from './blockbench.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SPACE_DATA_FILE = path.resolve(__dirname, '../data/space_debris.json')
const MODELS_ROOT_DIR = path.resolve(__dirname, '../assets/models')
const TEXTURES_ROOT_DIR = path.resolve(__dirname, '../assets/textures')
const DEG_TO_RAD = Math.PI / 180

// Orbital geometry constants (all comfortably inside the engine's 500.0 far clip plane)
export const EARTH_CENTER = [0.0, -118.0, 0.0]
export const EARTH_RADIUS = 62.0
export const ATMO_SHELL_RADIUS = 71.0
export const ATMO_OUTER_RADIUS = 98.0
export const ATMO_CAPTURE_RADIUS = 83.0
export const ATMO_WAKE_RADIUS = 67.5
export const ORBIT_WARN_RADIUS = 186.0
export const ORBIT_MAX_RADIUS = 204.0

// Sun direction (normalized) illuminating Earth's upper-right hemisphere
const _rawSun = [0.74, 0.42, -0.52]
const _sunLen = Math.hypot(_rawSun[0], _rawSun[1], _rawSun[2])
export const SPACE_SUN_DIR = [_rawSun[0] / _sunLen, _rawSun[1] / _sunLen, _rawSun[2] / _sunLen]

const MOON_ORBIT_RADIUS = 218.0
const MOON_BASE_ANGLE = -2.35
const MOON_ELEVATION_Y = 74.0

// Deterministic 3D hash & smooth value noise for continents, biomes, clouds, craters & debris
function hash3(ix, iy, iz, seed) {
  let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1597334677) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function fade(t) {
  return t * t * (3 - 2 * t)
}



function noise3(x, y, z, seed) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const xf = fade(x - xi)
  const yf = fade(y - yi)
  const zf = fade(z - zi)

  const c000 = hash3(xi, yi, zi, seed)
  const c100 = hash3(xi + 1, yi, zi, seed)
  const c010 = hash3(xi, yi + 1, zi, seed)
  const c110 = hash3(xi + 1, yi + 1, zi, seed)
  const c001 = hash3(xi, yi, zi + 1, seed)
  const c101 = hash3(xi + 1, yi, zi + 1, seed)
  const c011 = hash3(xi, yi + 1, zi + 1, seed)
  const c111 = hash3(xi + 1, yi + 1, zi + 1, seed)

  const x00 = lerp(c000, c100, xf)
  const x10 = lerp(c010, c110, xf)
  const x01 = lerp(c001, c101, xf)
  const x11 = lerp(c011, c111, xf)
  const y0 = lerp(x00, x10, yf)
  const y1 = lerp(x01, x11, yf)
  return lerp(y0, y1, zf) * 2.0 - 1.0
}

function fbm3(x, y, z, seed, octaves = 4) {
  let sum = 0
  let amp = 0.5
  let freq = 1.0
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += noise3(x * freq, y * freq, z * freq, seed + i * 31) * amp
    norm += amp
    amp *= 0.5
    freq *= 2.04
  }
  return sum / norm
}

function seededRng(seed) {
  let s = (seed >>> 0) || 1
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}



// SHADERS

// 1. 360-degree Starfield + Sun + Deep Space Sky Billboards
const SKY_VS = `
  attribute vec3 aPos;
  attribute vec4 aColor;
  attribute float aPhase;
  uniform mat4 uProjection;
  uniform mat4 uViewRot;
  uniform float uTime;
  varying vec4 vColor;
  varying float vTwinkle;
  void main() {
    float tw = aPhase > 0.0
      ? (0.72 + 0.28 * sin(uTime * (1.2 + fract(aPhase) * 2.4) + aPhase * 19.7))
      : 1.0;
    vColor = aColor;
    vTwinkle = tw;
    gl_Position = uProjection * uViewRot * vec4(aPos, 1.0);
  }
`

const SKY_FS = `
  precision mediump float;
  varying vec4 vColor;
  varying float vTwinkle;
  void main() {
    gl_FragColor = vec4(vColor.rgb * vTwinkle, vColor.a * vTwinkle);
  }
`

// 2. Textured Voxel Celestial & Debris Shader (Earth, Clouds, Moon, Blockbench Debris)
// Per-vertex layout (12 floats): pos(3), normal(3), uv(2), color(3), meta(1)
// meta: positive = night-side emissive glow (city lights / satellite beacons),
//       negative (-1.0) = ocean specular flag
const VOXEL_VS = `
  attribute vec3 aPos;
  attribute vec3 aNormal;
  attribute vec2 aUv;
  attribute vec3 aColor;
  attribute float aMeta;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vMeta;
  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(uModel) * aNormal);
    vUv = aUv;
    vColor = aColor;
    vMeta = aMeta;
    gl_Position = uProjection * uView * wp;
  }
`

const VOXEL_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uSunDir;
  uniform vec3 uCamPos;
  uniform vec3 uPlanetCenter;
  uniform float uAlpha;
  uniform float uRimStrength;
  uniform float uAmbientBoost;
  uniform float uEarthBounce;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vMeta;
  void main() {
    vec4 tex = texture2D(uTex, vUv);
    if (tex.a < 0.1) discard;
    vec3 baseCol = tex.rgb * vColor;

    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(uCamPos - vWorldPos);

    // Blend face normal with radial planet normal so voxel blocks feel crisp yet planet-lit
    vec3 radN = normalize(vWorldPos - uPlanetCenter);
    float ndlFace = dot(N, L);
    float ndlRad = dot(radN, L);
    float sunWrap = uRimStrength > 0.01 ? mix(ndlRad, ndlFace, 0.34) : ndlFace;

    float dayFactor = smoothstep(-0.14, 0.28, sunWrap);
    float diff = max(0.0, sunWrap) * 0.92 + dayFactor * 0.16;

    // Warm sunset glow right along Earth's twilight terminator
    float term = exp(-pow((ndlRad - 0.02) * 5.2, 2.0)) * uRimStrength;
    vec3 termColor = vec3(1.0, 0.42, 0.16) * term * 0.24;

    // Subtle deep-space ambient + earthshine on nearby orbital debris
    vec3 ambient = vec3(0.055, 0.075, 0.125) * uAmbientBoost;
    if (uEarthBounce > 0.01) {
      vec3 toEarth = normalize(uPlanetCenter - vWorldPos);
      float bounce = max(0.0, dot(N, toEarth)) * uEarthBounce;
      ambient += vec3(0.11, 0.25, 0.48) * bounce;
    }

    vec3 lit = baseCol * (ambient + vec3(1.0, 0.97, 0.91) * diff) + termColor;

    // Subtle specular sun glint on ocean voxels (vMeta < -0.5)
    if (vMeta < -0.5 && dayFactor > 0.05) {
      vec3 H = normalize(L + V);
      float spec = pow(max(0.0, dot(normalize(mix(radN, N, 0.45)), H)), 26.0) * dayFactor;
      lit += vec3(0.52, 0.72, 0.94) * spec * 0.38;
    }

    // Subtle blue atmospheric edge scatter on sunlit Earth limb
    if (uRimStrength > 0.01) {
      float fres = pow(1.0 - max(0.0, dot(radN, V)), 3.2);
      float sunLimb = smoothstep(-0.25, 0.6, ndlRad);
      lit += vec3(0.24, 0.56, 1.0) * fres * (0.14 + 0.48 * sunLimb) * uRimStrength;
    }

    // Night-side city lights (Earth) or self-lit emissive debris parts (e.g. satellite beacons)
    if (vMeta > 0.05) {
      if (uRimStrength > 0.01) {
        float nightMask = smoothstep(0.12, -0.18, ndlRad);
        float texLuma = dot(tex.rgb, vec3(0.30, 0.59, 0.11));
        float citySpark = smoothstep(0.18, 0.52, texLuma);
        lit += vec3(1.0, 0.78, 0.38) * vMeta * nightMask * (0.45 + 0.85 * citySpark);
      } else {
        lit = max(lit, baseCol * (0.95 + vMeta * 0.55));
      }
    }

    gl_FragColor = vec4(lit, tex.a * uAlpha);
  }
`

// 3. Translucent Glowing Atmosphere Shell Shader
const ATMO_VS = `
  attribute vec3 aPos;
  attribute vec3 aNormal;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(uModel) * aNormal);
    gl_Position = uProjection * uView * wp;
  }
`

const ATMO_FS = `
  precision mediump float;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform float uAtmoProgress;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 L = normalize(uSunDir);

    float ndv = abs(dot(N, V));
    // Soft Fresnel halo peaking near limb, thickening slightly as player enters atmosphere
    float rim = pow(clamp(1.0 - ndv, 0.0, 1.0), mix(2.7, 1.5, uAtmoProgress));
    float sunSide = smoothstep(-0.45, 0.55, dot(N, L));
    float term = exp(-pow((dot(N, L) - 0.02) * 3.8, 2.0));

    vec3 dayBlue = vec3(0.24, 0.62, 1.0);
    vec3 paleCyan = vec3(0.55, 0.84, 1.0);
    vec3 sunsetWarm = vec3(0.96, 0.50, 0.24);
    vec3 col = mix(dayBlue, paleCyan, rim * 0.6 + uAtmoProgress * 0.35);
    col = mix(col, sunsetWarm, term * 0.25 * (1.0 - uAtmoProgress * 0.6));

    float alpha = rim * (0.14 + 0.62 * sunSide + uAtmoProgress * 0.35);
    alpha = clamp(alpha, 0.0, 0.82);
    gl_FragColor = vec4(col, alpha);
  }
`

// 4. Atmospheric Re-Entry Screen Haze & Radial Speed-Streak Overlay
const REENTRY_VS = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`

const REENTRY_FS = `
  precision mediump float;
  uniform float uProgress;
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float ang = atan(p.y, p.x);

    // Subtle high-altitude sky wind streaks radiating around the screen edges
    float s1 = sin(ang * 26.0 + uTime * 3.2) * 0.5 + 0.5;
    float s2 = sin(ang * 43.0 - uTime * 4.8 + r * 6.0) * 0.5 + 0.5;
    float streaks = pow(s1 * s2, 2.2) * smoothstep(0.32, 1.15, r);

    // Crisp sky-blue halo tightening into bright cloud-white haze near wake threshold
    float edgeGlow = smoothstep(0.25, 1.25, r) * uProgress * 0.58;
    float cloudVeil = pow(uProgress, 2.1) * 0.72;
    vec3 skyTint = mix(vec3(0.32, 0.68, 1.0), vec3(0.84, 0.94, 1.0), pow(uProgress, 1.35));
    vec3 col = skyTint + vec3(0.18, 0.22, 0.26) * streaks * uProgress;
    float alpha = clamp(edgeGlow + cloudVeil + streaks * uProgress * 0.24, 0.0, 0.92);
    gl_FragColor = vec4(col, alpha);
  }
`

// TEXTURE & BLOCKBENCH ASSET HELPERS

const SURFACE_FALLBACK_COLORS = {
  earth_ocean_deep: [16, 42, 108, 255],
  earth_ocean: [24, 78, 162, 255],
  earth_ocean_shallow: [38, 142, 182, 255],
  earth_beach: [216, 198, 138, 255],
  earth_desert: [206, 166, 94, 255],
  earth_plains: [74, 150, 56, 255],
  earth_forest: [36, 112, 46, 255],
  earth_taiga: [38, 86, 56, 255],
  earth_mountain: [116, 114, 110, 255],
  earth_snow: [232, 240, 248, 255],
  earth_ice: [208, 234, 250, 255],
  moon_surface: [184, 186, 192, 255],
  moon_mare: [126, 128, 136, 255],
  cloud: [242, 244, 248, 255],
}

const DEFAULT_SPACE_MANIFEST = {
  surfaces: {
    earth_ocean_deep: 'space/earth_ocean_deep.png',
    earth_ocean: 'space/earth_ocean.png',
    earth_ocean_shallow: 'space/earth_ocean_shallow.png',
    earth_beach: 'space/earth_beach.png',
    earth_desert: 'space/earth_desert.png',
    earth_plains: 'space/earth_plains.png',
    earth_forest: 'space/earth_forest.png',
    earth_taiga: 'space/earth_taiga.png',
    earth_mountain: 'space/earth_mountain.png',
    earth_snow: 'space/earth_snow.png',
    earth_ice: 'space/earth_ice.png',
    moon_surface: 'space/moon_surface.png',
    moon_mare: 'space/moon_mare.png',
    cloud: 'space/cloud.png',
  },
  debrisCount: 48,
  debris: [
    { id: 'asteroid', model: 'space/asteroid.geo.json', texture: 'space/asteroid.png', weight: 0.40, scaleMin: 0.85, scaleMax: 2.15, modelScale: 1.0 },
    { id: 'concrete_slab', model: 'space/concrete_slab.geo.json', texture: 'space/concrete_slab.png', weight: 0.22, scaleMin: 0.85, scaleMax: 1.95, modelScale: 1.0 },
    { id: 'satellite', model: 'space/satellite.geo.json', texture: 'space/satellite.png', weight: 0.14, scaleMin: 1.05, scaleMax: 1.65, modelScale: 1.0, emissiveIntensity: 1.0 },
    { id: 'ice_comet', model: 'space/ice_comet.geo.json', texture: 'space/ice_comet.png', weight: 0.13, scaleMin: 0.85, scaleMax: 2.0, modelScale: 1.0 },
    { id: 'steel_girder', model: 'space/steel_girder.geo.json', texture: 'space/steel_girder.png', weight: 0.11, scaleMin: 0.85, scaleMax: 1.9, modelScale: 1.0 },
  ],
}

function loadSpaceManifest() {
  try {
    if (fs.existsSync(SPACE_DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SPACE_DATA_FILE, 'utf8'))
      if (parsed && typeof parsed === 'object') {
        return {
          surfaces: { ...DEFAULT_SPACE_MANIFEST.surfaces, ...(parsed.surfaces || {}) },
          debrisCount: Number.isFinite(parsed.debrisCount) ? Math.max(0, Math.min(200, Math.floor(parsed.debrisCount))) : DEFAULT_SPACE_MANIFEST.debrisCount,
          debris: Array.isArray(parsed.debris) && parsed.debris.length > 0 ? parsed.debris : DEFAULT_SPACE_MANIFEST.debris,
        }
      }
    }
  } catch (err) {
    console.warn('[SpaceEarth] Failed to parse data/space_debris.json:', err.message)
  }
  return DEFAULT_SPACE_MANIFEST
}

function readPngAsset(relPath) {
  if (!relPath || typeof relPath !== 'string') return null
  const normalized = relPath.replace(/^assets\/textures\//, '').replace(/^\/+/, '')
  const fullPath = path.resolve(TEXTURES_ROOT_DIR, normalized)
  if (!fs.existsSync(fullPath)) return null
  try {
    const png = PNG.sync.read(fs.readFileSync(fullPath))
    if (png && png.width >= 1 && png.height >= 1) {
      return { width: png.width, height: png.height, pixels: new Uint8Array(png.data) }
    }
  } catch (err) {
    console.warn(`[SpaceEarth] Failed to read texture "${relPath}":`, err.message)
  }
  return null
}

function createSolidFallbackTexture(gl, rgba = [180, 180, 180, 255]) {
  const data = new Uint8Array(rgba)
  return createTexture2D(gl, 1, 1, data, { filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE })
}

// Pack all editable Earth/Moon/Cloud surface PNGs into a single padded NEAREST GPU atlas
function buildSpaceSurfaceAtlas(gl, surfacePaths) {
  const keys = Object.keys(SURFACE_FALLBACK_COLORS)
  const loaded = new Map()
  let tileSize = 16

  for (const key of keys) {
    const rel = surfacePaths?.[key] || DEFAULT_SPACE_MANIFEST.surfaces[key]
    const png = readPngAsset(rel)
    if (png) {
      loaded.set(key, png)
      tileSize = Math.max(tileSize, Math.min(64, Math.max(png.width, png.height)))
    }
  }

  const cols = 4
  const rows = Math.ceil(keys.length / cols)
  const pad = 1
  const cell = tileSize + pad * 2
  const atlasW = cols * cell
  const atlasH = rows * cell
  const pixels = new Uint8Array(atlasW * atlasH * 4)
  const uvs = {}

  const writePixel = (ax, ay, r, g, b, a) => {
    const o = (ay * atlasW + ax) * 4
    pixels[o] = r
    pixels[o + 1] = g
    pixels[o + 2] = b
    pixels[o + 3] = a
  }

  keys.forEach((key, idx) => {
    const col = idx % cols
    const row = Math.floor(idx / cols)
    const ox = col * cell + pad
    const oy = row * cell + pad
    const src = loaded.get(key)
    const fb = SURFACE_FALLBACK_COLORS[key] || [200, 200, 200, 255]

    for (let y = -pad; y < tileSize + pad; y++) {
      const cy = Math.max(0, Math.min(tileSize - 1, y))
      for (let x = -pad; x < tileSize + pad; x++) {
        const cx = Math.max(0, Math.min(tileSize - 1, x))
        if (src) {
          const sx = Math.min(src.width - 1, Math.floor((cx * src.width) / tileSize))
          const sy = Math.min(src.height - 1, Math.floor((cy * src.height) / tileSize))
          const so = (sy * src.width + sx) * 4
          writePixel(ox + x, oy + y, src.pixels[so], src.pixels[so + 1], src.pixels[so + 2], src.pixels[so + 3])
        } else {
          writePixel(ox + x, oy + y, fb[0], fb[1], fb[2], fb[3])
        }
      }
    }

    const epsU = 0.02 / atlasW
    const epsV = 0.02 / atlasH
    uvs[key] = [
      ox / atlasW + epsU,
      oy / atlasH + epsV,
      (ox + tileSize) / atlasW - epsU,
      (oy + tileSize) / atlasH - epsV,
    ]
  })

  const texture = createTexture2D(gl, atlasW, atlasH, pixels, { filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE })
  return { texture, uvs }
}

// VOXEL MESH BUILDER HELPERS

const FACE_DIRS = [
  { dx: 1, dy: 0, dz: 0, n: [1, 0, 0], shade: 0.94, v: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
  { dx: -1, dy: 0, dz: 0, n: [-1, 0, 0], shade: 0.90, v: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
  { dx: 0, dy: 1, dz: 0, n: [0, 1, 0], shade: 1.00, v: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
  { dx: 0, dy: -1, dz: 0, n: [0, -1, 0], shade: 0.84, v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
  { dx: 0, dy: 0, dz: 1, n: [0, 0, 1], shade: 0.96, v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
  { dx: 0, dy: 0, dz: -1, n: [0, 0, -1], shade: 0.88, v: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
]

const VERT_FLOATS = 12

function uploadVoxelMesh(gl, vertsArr, indicesArr, texture = null) {
  const vbo = gl.createBuffer()
  const ebo = gl.createBuffer()
  const vData = new Float32Array(vertsArr)
  const vertCount = vData.length / VERT_FLOATS
  const useUint32 = vertCount > 65535
  const iData = useUint32 ? new Uint32Array(indicesArr) : new Uint16Array(indicesArr)

  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, vData, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, iData, gl.STATIC_DRAW)

  return {
    vbo,
    ebo,
    indexCount: iData.length,
    indexType: useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
    texture,
  }
}

function pushVoxelBoxFaces(verts, indices, x0, y0, z0, sx, sy, sz, color, meta, mask = 63, uvRect = null) {
  let baseVert = verts.length / VERT_FLOATS
  const u0 = uvRect ? uvRect[0] : 0
  const v0 = uvRect ? uvRect[1] : 0
  const u1 = uvRect ? uvRect[2] : 1
  const v1 = uvRect ? uvRect[3] : 1

  for (let fi = 0; fi < 6; fi++) {
    if ((mask & (1 << fi)) === 0) continue
    const fd = FACE_DIRS[fi]
    const sh = fd.shade
    const r = color[0] * sh
    const g = color[1] * sh
    const b = color[2] * sh
    for (let k = 0; k < 4; k++) {
      const c = fd.v[k]
      const uv = fd.uv[k]
      verts.push(
        x0 + c[0] * sx,
        y0 + c[1] * sy,
        z0 + c[2] * sz,
        fd.n[0],
        fd.n[1],
        fd.n[2],
        uv[0] === 0 ? u0 : u1,
        uv[1] === 0 ? v0 : v1,
        r,
        g,
        b,
        meta
      )
    }
    indices.push(baseVert, baseVert + 1, baseVert + 2, baseVert, baseVert + 2, baseVert + 3)
    baseVert += 4
  }
}

// Build a culled, pixel-textured 3D voxel Earth mesh (radius ~62 world units)
const EARTH_TILE_KEYS = [
  'earth_ocean_deep',    // 0
  'earth_ocean',         // 1
  'earth_ocean_shallow', // 2
  'earth_beach',         // 3
  'earth_desert',        // 4
  'earth_plains',        // 5
  'earth_forest',        // 6
  'earth_taiga',         // 7
  'earth_mountain',      // 8
  'earth_snow',          // 9
  'earth_ice',           // 10
]

function buildVoxelEarthMesh(gl, surfaceAtlas) {
  const R = 25
  const VOX = EARTH_RADIUS / R // 2.48 world units per voxel block
  const PAD = 2
  const DIM = (R + PAD) * 2 + 1
  const OFF = R + PAD
  const total = DIM * DIM * DIM

  const solid = new Uint8Array(total)
  const tileIdxArr = new Uint8Array(total)
  const tintArr = new Float32Array(total)
  const metaArr = new Float32Array(total)

  const idxOf = (x, y, z) => (x + OFF) + (z + OFF) * DIM + (y + OFF) * DIM * DIM

  for (let y = -R - 1; y <= R + 1; y++) {
    for (let z = -R - 1; z <= R + 1; z++) {
      for (let x = -R - 1; x <= R + 1; x++) {
        const dist = Math.hypot(x, y, z)
        if (dist > R + 1.45 || dist < R - 2.6) continue

        const nx = x / Math.max(0.001, dist)
        const ny = y / Math.max(0.001, dist)
        const nz = z / Math.max(0.001, dist)

        const cont = fbm3(nx * 2.15 + 3.1, ny * 2.15 - 1.4, nz * 2.15 + 5.7, 101, 4)
        const detail = fbm3(nx * 5.2 - 2.3, ny * 5.2 + 4.1, nz * 5.2 - 1.9, 307, 3)
        const elev = cont * 0.82 + detail * 0.24
        const absLat = Math.abs(ny)
        const polarLine = 0.77 + detail * 0.08
        const isPolar = absLat > polarLine

        let targetR = R
        if (isPolar) {
          targetR = R + (elev > 0.14 ? 0.55 : 0.15)
        } else if (elev > 0.34) {
          targetR = R + 1.15
        } else if (elev > 0.12) {
          targetR = R + 0.52
        }

        if (dist > targetR) continue

        const i = idxOf(x, y, z)
        solid[i] = 1

        const moisture = fbm3(nx * 3.1 + 9.4, ny * 3.1 + 2.2, nz * 3.1 - 6.8, 557, 3)
        const jitter = (hash3(x, y, z, 919) - 0.5) * 0.08

        let tileIdx = 1
        let meta = 0.0

        if (isPolar) {
          tileIdx = detail < -0.10 ? 10 : 9
        } else if (elev < 0.05) {
          meta = -1.0 // Ocean specular flag
          if (elev < -0.14) tileIdx = 0
          else if (elev < -0.02) tileIdx = 1
          else tileIdx = 2
        } else {
          if (elev > 0.37 || (elev > 0.28 && absLat > 0.52)) tileIdx = 9
          else if (elev > 0.26) tileIdx = 8
          else if (elev < 0.075 && absLat < 0.55) tileIdx = 3
          else if (absLat < 0.36 && moisture < -0.06) tileIdx = 4
          else if (absLat > 0.56) tileIdx = 7
          else if (moisture > 0.12) tileIdx = 6
          else tileIdx = 5

          if (elev >= 0.06 && elev <= 0.21 && absLat < 0.58) {
            const cityRoll = hash3(x, y, z, 773)
            const cluster = fbm3(nx * 7.5 + 1.2, ny * 7.5 - 3.3, nz * 7.5 + 2.8, 881, 2)
            if (cluster > 0.24 && cityRoll > 0.68) {
              meta = 0.52 + (cityRoll - 0.68) * 1.3
            }
          }
        }

        tileIdxArr[i] = tileIdx
        tintArr[i] = Math.max(0.88, Math.min(1.10, 1.0 + jitter))
        metaArr[i] = meta
      }
    }
  }

  const verts = []
  const indices = []

  for (let y = -R - 1; y <= R + 1; y++) {
    for (let z = -R - 1; z <= R + 1; z++) {
      for (let x = -R - 1; x <= R + 1; x++) {
        const i = idxOf(x, y, z)
        if (!solid[i]) continue

        let mask = 0
        for (let fi = 0; fi < 6; fi++) {
          const fd = FACE_DIRS[fi]
          const nx = x + fd.dx
          const ny = y + fd.dy
          const nz = z + fd.dz
          if (nx * nx + ny * ny + nz * nz < (R - 2.4) * (R - 2.4)) continue
          const ni = idxOf(nx, ny, nz)
          if (!solid[ni]) mask |= (1 << fi)
        }
        if (mask === 0) continue

        const uvRect = surfaceAtlas.uvs[EARTH_TILE_KEYS[tileIdxArr[i]]] || surfaceAtlas.uvs.earth_ocean
        const t = tintArr[i]
        pushVoxelBoxFaces(
          verts,
          indices,
          (x - 0.5) * VOX,
          (y - 0.5) * VOX,
          (z - 0.5) * VOX,
          VOX,
          VOX,
          VOX,
          [t, t, t],
          metaArr[i],
          mask,
          uvRect
        )
      }
    }
  }

  return uploadVoxelMesh(gl, verts, indices, surfaceAtlas.texture)
}

// Build a drifting blocky voxel cloud shell hovering slightly above Earth
function buildVoxelCloudMesh(gl, surfaceAtlas) {
  const R = 26.8
  const VOX = 2.48
  const LIMIT = 28
  const DIM = LIMIT * 2 + 1
  const OFF = LIMIT
  const solid = new Uint8Array(DIM * DIM * DIM)
  const idxOf = (x, y, z) => (x + OFF) + (z + OFF) * DIM + (y + OFF) * DIM * DIM

  for (let y = -LIMIT; y <= LIMIT; y++) {
    for (let z = -LIMIT; z <= LIMIT; z++) {
      for (let x = -LIMIT; x <= LIMIT; x++) {
        const dist = Math.hypot(x, y, z)
        if (dist < R - 0.52 || dist > R + 0.52) continue
        const nx = x / dist
        const ny = y / dist
        const nz = z / dist
        const c1 = fbm3(nx * 2.8 + 4.0, ny * 4.4 - 1.2, nz * 2.8 + 2.5, 419, 3)
        const c2 = noise3(nx * 6.5 - 3.1, ny * 6.5 + 2.0, nz * 6.5, 613)
        if (c1 * 0.78 + c2 * 0.22 > 0.25) {
          solid[idxOf(x, y, z)] = 1
        }
      }
    }
  }

  const verts = []
  const indices = []
  const cloudUv = surfaceAtlas.uvs.cloud
  for (let y = -LIMIT + 1; y <= LIMIT - 1; y++) {
    for (let z = -LIMIT + 1; z <= LIMIT - 1; z++) {
      for (let x = -LIMIT + 1; x <= LIMIT - 1; x++) {
        if (!solid[idxOf(x, y, z)]) continue
        let mask = 0
        for (let fi = 0; fi < 6; fi++) {
          const fd = FACE_DIRS[fi]
          if (!solid[idxOf(x + fd.dx, y + fd.dy, z + fd.dz)]) mask |= (1 << fi)
        }
        if (mask === 0) continue
        const shade = 0.96 + (hash3(x, y, z, 223) - 0.5) * 0.06
        pushVoxelBoxFaces(
          verts,
          indices,
          (x - 0.5) * VOX,
          (y - 0.5) * VOX,
          (z - 0.5) * VOX,
          VOX,
          VOX,
          VOX,
          [shade, shade, Math.min(1, shade + 0.02)],
          0.0,
          mask,
          cloudUv
        )
      }
    }
  }

  return uploadVoxelMesh(gl, verts, indices, surfaceAtlas.texture)
}

// Build a chunky cratered 3D Voxel Moon mesh with editable lunar surface PNGs
function buildVoxelMoonMesh(gl, surfaceAtlas) {
  const R = 9
  const VOX = 1.85
  const LIMIT = R + 2
  const DIM = LIMIT * 2 + 1
  const OFF = LIMIT
  const solid = new Uint8Array(DIM * DIM * DIM)
  const isMare = new Uint8Array(DIM * DIM * DIM)
  const shadeArr = new Float32Array(DIM * DIM * DIM)
  const idxOf = (x, y, z) => (x + OFF) + (z + OFF) * DIM + (y + OFF) * DIM * DIM

  const craters = [
    [0.65, 0.32, 0.68, 0.42],
    [-0.55, 0.52, -0.65, 0.46],
    [0.25, -0.70, 0.66, 0.36],
    [-0.78, -0.25, 0.57, 0.38],
    [0.12, 0.85, -0.51, 0.30],
    [-0.22, -0.45, -0.86, 0.44],
  ]

  for (let y = -R - 1; y <= R + 1; y++) {
    for (let z = -R - 1; z <= R + 1; z++) {
      for (let x = -R - 1; x <= R + 1; x++) {
        const dist = Math.hypot(x, y, z)
        if (dist > R + 0.7 || dist < R - 2.3) continue
        const nx = x / Math.max(0.001, dist)
        const ny = y / Math.max(0.001, dist)
        const nz = z / Math.max(0.001, dist)

        let craterDepth = 0
        let mareDark = 0
        for (const c of craters) {
          const d = Math.hypot(nx - c[0], ny - c[1], nz - c[2])
          if (d < c[3]) {
            const k = 1 - d / c[3]
            craterDepth = Math.max(craterDepth, k * 0.95)
            mareDark = Math.max(mareDark, k * 0.22)
          }
        }
        const maria = fbm3(nx * 2.4 + 1.5, ny * 2.4 - 2.1, nz * 2.4 + 0.8, 641, 3)
        const targetR = R + (maria > 0.15 ? 0.35 : 0.0) - craterDepth * 0.72
        if (dist > targetR) continue

        const i = idxOf(x, y, z)
        solid[i] = 1
        isMare[i] = (maria < -0.10 || craterDepth > 0.42) ? 1 : 0
        const speck = (hash3(x, y, z, 311) - 0.5) * 0.08
        shadeArr[i] = Math.max(0.76, Math.min(1.08, 1.0 - mareDark * 0.55 + speck))
      }
    }
  }

  const verts = []
  const indices = []
  for (let y = -R - 1; y <= R + 1; y++) {
    for (let z = -R - 1; z <= R + 1; z++) {
      for (let x = -R - 1; x <= R + 1; x++) {
        const i = idxOf(x, y, z)
        if (!solid[i]) continue
        let mask = 0
        for (let fi = 0; fi < 6; fi++) {
          const fd = FACE_DIRS[fi]
          const nx = x + fd.dx
          const ny = y + fd.dy
          const nz = z + fd.dz
          if (nx * nx + ny * ny + nz * nz < (R - 2.2) * (R - 2.2)) continue
          if (!solid[idxOf(nx, ny, nz)]) mask |= (1 << fi)
        }
        if (mask === 0) continue
        const s = shadeArr[i]
        const uvRect = isMare[i] ? surfaceAtlas.uvs.moon_mare : surfaceAtlas.uvs.moon_surface
        pushVoxelBoxFaces(
          verts,
          indices,
          (x - 0.5) * VOX,
          (y - 0.5) * VOX,
          (z - 0.5) * VOX,
          VOX,
          VOX,
          VOX,
          [s, s, s],
          0.0,
          mask,
          uvRect
        )
      }
    }
  }

  return uploadVoxelMesh(gl, verts, indices, surfaceAtlas.texture)
}

// BLOCKBENCH .GEO.JSON DEBRIS LOADER

const BB_FACE_DEFS = [
  { name: 'up',    n: [0, 1, 0],  shade: 1.00, corners: [[0, 1, 0, 0, 0], [0, 1, 1, 0, 1], [1, 1, 1, 1, 1], [1, 1, 0, 1, 0]] },
  { name: 'down',  n: [0, -1, 0], shade: 0.82, corners: [[0, 0, 0, 0, 1], [1, 0, 0, 1, 1], [1, 0, 1, 1, 0], [0, 0, 1, 0, 0]] },
  { name: 'south', n: [0, 0, 1],  shade: 0.96, corners: [[0, 0, 1, 0, 1], [1, 0, 1, 1, 1], [1, 1, 1, 1, 0], [0, 1, 1, 0, 0]] },
  { name: 'north', n: [0, 0, -1], shade: 0.88, corners: [[1, 0, 0, 0, 1], [0, 0, 0, 1, 1], [0, 1, 0, 1, 0], [1, 1, 0, 0, 0]] },
  { name: 'east',  n: [1, 0, 0],  shade: 0.94, corners: [[1, 0, 1, 0, 1], [1, 0, 0, 1, 1], [1, 1, 0, 1, 0], [1, 1, 1, 0, 0]] },
  { name: 'west',  n: [-1, 0, 0], shade: 0.90, corners: [[0, 0, 0, 0, 1], [0, 0, 1, 1, 1], [0, 1, 1, 1, 0], [0, 1, 0, 0, 0]] },
]

function getBedrockGeo(rawJson) {
  return extractVelumGeometry(rawJson)
}

function getBbFaceUvRect(cube, faceName, texW, texH) {
  const [w, h, d] = cube.size || [1, 1, 1]
  if (Array.isArray(cube.uv)) {
    const [u, v] = cube.uv
    const mirror = Boolean(cube.mirror)
    const bw = Math.floor(Math.max(0, w))
    const bh = Math.floor(Math.max(0, h))
    const bd = Math.floor(Math.max(0, d))
    const rects = {
      up:    [u + bd,           v,      bw, bd],
      down:  [u + bd + bw,      v,      bw, bd],
      east:  mirror ? [u + bd + bw, v + bd, bd, bh] : [u,           v + bd, bd, bh],
      north: [u + bd,           v + bd, bw, bh],
      west:  mirror ? [u,           v + bd, bd, bh] : [u + bd + bw, v + bd, bd, bh],
      south: [u + bd + bw + bd, v + bd, bw, bh],
    }
    const r = rects[faceName] || [0, 0, texW, texH]
    return mirror ? [r[0] + r[2], r[1], -r[2], r[3]] : r
  }
  if (cube.uv && typeof cube.uv === 'object') {
    const lookupName = faceName === 'east' ? 'west' : (faceName === 'west' ? 'east' : faceName)
    const f = cube.uv[lookupName]
    if (f) {
      const [fu, fv] = f.uv || [0, 0]
      const [fw, fh] = f.uv_size || [w, h]
      return [fu + fw, fv, -fw, fh]
    }
  }
  return [0, 0, texW, texH]
}

function applyBbUvRot(cu, cv, rawRot) {
  const rot = ((Math.round((Number(rawRot) || 0) / 90) * 90) % 360 + 360) % 360
  if (rot === 90) return [1 - cv, cu]
  if (rot === 180) return [1 - cu, 1 - cv]
  if (rot === 270) return [cv, 1 - cu]
  return [cu, cv]
}

function buildSpaceDebrisMeshFromGeo(gl, rawJson, texture, modelScale = 1.0, emissiveIntensity = 1.0) {
  const geo = getBedrockGeo(rawJson)
  if (!geo || !Array.isArray(geo.bones)) return null

  const desc = geo.description || {}
  const texW = Number(desc.texture_width || geo.texturewidth || 32)
  const texH = Number(desc.texture_height || geo.textureheight || 32)
  const scale = (Number.isFinite(modelScale) ? modelScale : 1.0) / 16

  // Resolve static bone hierarchy world matrices
  const bonesByName = new Map()
  for (const b of geo.bones) {
    if (b && b.name) bonesByName.set(b.name, b)
  }
  const boneWorldMats = new Map()
  const computeBoneMat = (bone) => {
    if (!bone) return mat4.create()
    if (boneWorldMats.has(bone.name)) return boneWorldMats.get(bone.name)
    const parentMat = bone.parent && bonesByName.has(bone.parent)
      ? computeBoneMat(bonesByName.get(bone.parent))
      : null
    const local = mat4.create()
    if (Array.isArray(bone.rotation) && (bone.rotation[0] || bone.rotation[1] || bone.rotation[2])) {
      const p = bone.pivot || [0, 0, 0]
      const px = -p[0] * scale
      const py = p[1] * scale
      const pz = p[2] * scale
      mat4.translate(local, local, [px, py, pz])
      mat4.rotateZ(local, local, -(bone.rotation[2] || 0) * DEG_TO_RAD)
      mat4.rotateY(local, local, -(bone.rotation[1] || 0) * DEG_TO_RAD)
      mat4.rotateX(local, local, -(bone.rotation[0] || 0) * DEG_TO_RAD)
      mat4.translate(local, local, [-px, -py, -pz])
    }
    const worldM = mat4.create()
    if (parentMat) mat4.multiply(worldM, parentMat, local)
    else mat4.copy(worldM, local)
    boneWorldMats.set(bone.name, worldM)
    return worldM
  }

  const verts = []
  const indices = []
  let baseVert = 0
  const posTmp = vec3.create()
  const normTmp = vec3.create()
  const combMat = mat4.create()

  for (const bone of geo.bones) {
    if (!bone || !Array.isArray(bone.cubes)) continue
    const boneMat = computeBoneMat(bone)
    for (const cube of bone.cubes) {
      const inf = Number(cube.inflate) || 0
      const [rawOx, rawOy, rawOz] = cube.origin || [0, 0, 0]
      const [rawSx, rawSy, rawSz] = cube.size || [1, 1, 1]
      const ox = -(rawOx + rawSx) - inf
      const oy = rawOy - inf
      const oz = rawOz - inf
      const sx = rawSx + inf * 2
      const sy = rawSy + inf * 2
      const sz = rawSz + inf * 2

      mat4.copy(combMat, boneMat)
      if (Array.isArray(cube.rotation) && (cube.rotation[0] || cube.rotation[1] || cube.rotation[2])) {
        const rawCp = cube.pivot
        const cp = rawCp
          ? [-rawCp[0] * scale, rawCp[1] * scale, rawCp[2] * scale]
          : [(ox + sx * 0.5) * scale, (oy + sy * 0.5) * scale, (oz + sz * 0.5) * scale]
        mat4.translate(combMat, combMat, cp)
        mat4.rotateZ(combMat, combMat, -(cube.rotation[2] || 0) * DEG_TO_RAD)
        mat4.rotateY(combMat, combMat, -(cube.rotation[1] || 0) * DEG_TO_RAD)
        mat4.rotateX(combMat, combMat, -(cube.rotation[0] || 0) * DEG_TO_RAD)
        mat4.translate(combMat, combMat, [-cp[0], -cp[1], -cp[2]])
      }

      const isCubeEmissive = Boolean(cube.emissive)
      for (const face of BB_FACE_DEFS) {
        if ((face.name === 'up' || face.name === 'down') && (Math.abs(sx) < 1e-5 || Math.abs(sz) < 1e-5)) continue
        if ((face.name === 'north' || face.name === 'south') && (Math.abs(sx) < 1e-5 || Math.abs(sy) < 1e-5)) continue
        if ((face.name === 'east' || face.name === 'west') && (Math.abs(sy) < 1e-5 || Math.abs(sz) < 1e-5)) continue

        let faceEmissive = isCubeEmissive
        let uvRot = 0
        if (cube.uv && typeof cube.uv === 'object' && !Array.isArray(cube.uv)) {
          const lookup = face.name === 'east' ? 'west' : (face.name === 'west' ? 'east' : face.name)
          const fSpec = cube.uv[lookup]
          if (!fSpec) continue
          if (fSpec.emissive) faceEmissive = true
          uvRot = fSpec.uv_rotation || 0
        }

        const [px, py, pw, ph] = getBbFaceUvRect(cube, face.name, texW, texH)
        const epsU = Math.abs(pw) > 1e-4 ? Math.min(0.003, Math.abs(pw) * 0.005) * (pw >= 0 ? 1 : -1) : 0
        const epsV = Math.abs(ph) > 1e-4 ? Math.min(0.003, Math.abs(ph) * 0.005) * (ph >= 0 ? 1 : -1) : 0
        const u0 = (px + epsU) / texW
        const u1 = (px + pw - epsU) / texW
        const v0 = (py + epsV) / texH
        const v1 = (py + ph - epsV) / texH

        // Transform face normal by upper-left 3x3 of combMat (pure rotation)
        const nx = combMat[0] * face.n[0] + combMat[4] * face.n[1] + combMat[8] * face.n[2]
        const ny = combMat[1] * face.n[0] + combMat[5] * face.n[1] + combMat[9] * face.n[2]
        const nz = combMat[2] * face.n[0] + combMat[6] * face.n[1] + combMat[10] * face.n[2]
        const nLen = Math.hypot(nx, ny, nz) || 1
        vec3.set(normTmp, nx / nLen, ny / nLen, nz / nLen)

        const sh = faceEmissive ? 1.0 : face.shade
        const meta = faceEmissive ? Math.max(0.2, Number(emissiveIntensity) || 1.0) : 0.0

        for (const [cx, cy, cz, cu, cv] of face.corners) {
          vec3.set(posTmp, (ox + cx * sx) * scale, (oy + cy * sy) * scale, (oz + cz * sz) * scale)
          vec3.transformMat4(posTmp, posTmp, combMat)
          const [ru, rv] = applyBbUvRot(cu, cv, uvRot)
          verts.push(
            posTmp[0],
            posTmp[1],
            posTmp[2],
            normTmp[0],
            normTmp[1],
            normTmp[2],
            ru === 0 ? u0 : u1,
            rv === 0 ? v0 : v1,
            sh,
            sh,
            sh,
            meta
          )
        }
        indices.push(baseVert, baseVert + 1, baseVert + 2, baseVert, baseVert + 2, baseVert + 3)
        baseVert += 4
      }
    }
  }

  if (verts.length === 0) return null
  return uploadVoxelMesh(gl, verts, indices, texture)
}

function loadDebrisArchetypes(gl, manifest, ownedTextures) {
  const archetypes = []
  const entries = Array.isArray(manifest?.debris) ? manifest.debris : DEFAULT_SPACE_MANIFEST.debris

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue

    // Load editable PNG texture
    const png = readPngAsset(entry.texture)
    const tex = png
      ? createTexture2D(gl, png.width, png.height, png.pixels, { filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE })
      : createSolidFallbackTexture(gl, [150, 150, 155, 255])
    ownedTextures.push(tex)

    // Load editable Blockbench .geo.json model
    let mesh = null
    if (typeof entry.model === 'string' && entry.model.trim()) {
      const normModel = entry.model.replace(/^assets\/models\//, '').replace(/^\/+/, '')
      const fullModelPath = path.resolve(MODELS_ROOT_DIR, normModel)
      if (fs.existsSync(fullModelPath)) {
        try {
          const rawGeo = JSON.parse(fs.readFileSync(fullModelPath, 'utf8'))
          mesh = buildSpaceDebrisMeshFromGeo(gl, rawGeo, tex, entry.modelScale ?? 1.0, entry.emissiveIntensity ?? 1.0)
        } catch (err) {
          console.warn(`[SpaceEarth] Failed to parse debris model "${entry.model}":`, err.message)
        }
      } else {
        console.warn(`[SpaceEarth] Missing debris model "${entry.model}"`)
      }
    }

    // Fallback box if model file was deleted or invalid while user is editing
    if (!mesh) {
      const v = []
      const idx = []
      pushVoxelBoxFaces(v, idx, -0.6, -0.6, -0.6, 1.2, 1.2, 1.2, [1, 1, 1], 0.0)
      mesh = uploadVoxelMesh(gl, v, idx, tex)
    }

    archetypes.push({
      id: String(entry.id || `debris_${archetypes.length}`),
      mesh,
      weight: Math.max(0.01, Number(entry.weight) || 0.2),
      scaleMin: Math.max(0.1, Number(entry.scaleMin) || 0.85),
      scaleMax: Math.max(0.1, Number(entry.scaleMax) || 1.9),
    })
  }

  return archetypes
}

// Build smooth UV sphere for translucent atmospheric Fresnel shell
function buildAtmosphereSphere(gl, radius, stacks = 24, slices = 36) {
  const verts = []
  const indices = []

  for (let i = 0; i <= stacks; i++) {
    const phi = (i / stacks) * Math.PI
    const sp = Math.sin(phi)
    const cp = Math.cos(phi)
    for (let j = 0; j <= slices; j++) {
      const theta = (j / slices) * Math.PI * 2
      const nx = sp * Math.cos(theta)
      const ny = cp
      const nz = sp * Math.sin(theta)
      verts.push(nx * radius, ny * radius, nz * radius, nx, ny, nz)
    }
  }

  const stride = slices + 1
  for (let i = 0; i < stacks; i++) {
    for (let j = 0; j < slices; j++) {
      const a = i * stride + j
      const b = a + stride
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }

  const vbo = gl.createBuffer()
  const ebo = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW)

  return { vbo, ebo, indexCount: indices.length }
}

// Build 360-degree starfield + radiant space Sun quads
function buildSpaceSkyMesh(gl) {
  const verts = [] // 8 floats per vert: pos(3), rgba(4), phase(1)
  const indices = []
  let base = 0

  const addBillboard = (dirX, dirY, dirZ, dist, halfSize, rgba, phase) => {
    const len = Math.hypot(dirX, dirY, dirZ) || 1
    const dx = dirX / len
    const dy = dirY / len
    const dz = dirZ / len

    // Build orthonormal tangent basis perpendicular to direction
    const upX = Math.abs(dy) > 0.92 ? 1 : 0
    const upY = Math.abs(dy) > 0.92 ? 0 : 1
    const upZ = 0
    let rx = dy * upZ - dz * upY
    let ry = dz * upX - dx * upZ
    let rz = dx * upY - dy * upX
    const rLen = Math.hypot(rx, ry, rz) || 1
    rx /= rLen
    ry /= rLen
    rz /= rLen
    const ux = ry * dz - rz * dy
    const uy = rz * dx - rx * dz
    const uz = rx * dy - ry * dx

    const cx = dx * dist
    const cy = dy * dist
    const cz = dz * dist

    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]
    for (const c of corners) {
      verts.push(
        cx + (rx * c[0] + ux * c[1]) * halfSize,
        cy + (ry * c[0] + uy * c[1]) * halfSize,
        cz + (rz * c[0] + uz * c[1]) * halfSize,
        rgba[0],
        rgba[1],
        rgba[2],
        rgba[3],
        phase
      )
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    base += 4
  }

  // 1. 540 full-sphere stars (Fibonacci sphere + deterministic jitter, above AND below!)
  const rng = seededRng(20260301)
  const starCount = 540
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  const starPalette = [
    [1.0, 1.0, 1.0],
    [0.82, 0.90, 1.0],
    [1.0, 0.95, 0.80],
    [0.74, 0.84, 1.0],
    [1.0, 0.84, 0.68],
  ]

  for (let i = 0; i < starCount; i++) {
    const t = (i + 0.5) / starCount
    const y = 1 - 2 * t + (rng() - 0.5) * 0.04
    const rad = Math.sqrt(Math.max(0, 1 - y * y))
    const theta = goldenAngle * i + (rng() - 0.5) * 0.35
    const x = Math.cos(theta) * rad
    const z = Math.sin(theta) * rad

    const bright = 0.45 + Math.pow(rng(), 1.8) * 0.55
    const size = 0.34 + Math.pow(rng(), 2.6) * 0.82
    const pal = starPalette[Math.floor(rng() * starPalette.length)]
    const phase = 1.0 + rng() * 14.0
    addBillboard(x, y, z, 190.0, size, [pal[0] * bright, pal[1] * bright, pal[2] * bright, 0.96], phase)
  }

  // 2. Subtle Milky Way galactic band of dimmer dust stars wrapping 360°
  for (let i = 0; i < 160; i++) {
    const ang = rng() * Math.PI * 2
    const spread = (rng() - 0.5) * 0.30
    // Tilted plane in space
    const bx = Math.cos(ang)
    const by = spread
    const bz = Math.sin(ang)
    const tilt = 0.68
    const tx = bx
    const ty = by * Math.cos(tilt) - bz * Math.sin(tilt)
    const tz = by * Math.sin(tilt) + bz * Math.cos(tilt)
    const b = 0.26 + rng() * 0.34
    addBillboard(tx, ty, tz, 192.0, 0.28 + rng() * 0.34, [0.76 * b, 0.84 * b, 1.0 * b, 0.85], 1.5 + rng() * 12.0)
  }

  // 3. Radiant layered Space Sun (outer corona -> warm glow -> bright voxel core)
  const [sx, sy, sz] = SPACE_SUN_DIR
  addBillboard(sx, sy, sz, 184.0, 24.0, [1.0, 0.72, 0.34, 0.14], 0.0)
  addBillboard(sx, sy, sz, 183.0, 14.5, [1.0, 0.86, 0.56, 0.30], 0.0)
  addBillboard(sx, sy, sz, 182.0, 8.6, [1.0, 0.96, 0.82, 0.92], 0.0)
  addBillboard(sx, sy, sz, 181.5, 5.8, [1.0, 1.0, 0.96, 1.0], 0.0)

  const vbo = gl.createBuffer()
  const ebo = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW)

  return { vbo, ebo, indexCount: indices.length }
}

// Generate deterministic orbital debris instances floating safely in orbit around Earth
function generateDebrisInstances(seed = 301400, archetypes = [], count = 48) {
  const rng = seededRng(seed)
  const list = []
  if (!Array.isArray(archetypes) || archetypes.length === 0 || count <= 0) return list

  let totalWeight = 0
  for (const a of archetypes) totalWeight += Math.max(0.01, a.weight || 0.2)

  for (let i = 0; i < count; i++) {
    const bandRoll = rng()
    let theta = rng() * Math.PI * 2
    let phi
    let orbitR
    if (bandRoll < 0.55) {
      phi = 0.24 + rng() * 0.68
      orbitR = 114 + rng() * 68
    } else {
      phi = Math.acos(1 - 2 * rng())
      orbitR = 104 + rng() * 78
    }

    const lx = Math.sin(phi) * Math.cos(theta) * orbitR
    const ly = Math.cos(phi) * orbitR
    const lz = Math.sin(phi) * Math.sin(theta) * orbitR
    const wx = EARTH_CENTER[0] + lx
    const wy = EARTH_CENTER[1] + ly
    const wz = EARTH_CENTER[2] + lz
    if (distSq3D(wx, wy, wz, 0.5, 32.0, 0.5) < 144) {
      theta += 0.45
    }

    let pick = rng() * totalWeight
    let archetype = 0
    for (let a = 0; a < archetypes.length; a++) {
      pick -= Math.max(0.01, archetypes[a].weight || 0.2)
      if (pick <= 0) {
        archetype = a
        break
      }
    }
    const spec = archetypes[archetype]
    const scale = spec.scaleMin + rng() * Math.max(0, spec.scaleMax - spec.scaleMin)

    list.push({
      archetype,
      orbitR,
      phi,
      theta,
      orbitSpeed: (rng() < 0.5 ? 1 : -1) * (0.004 + rng() * 0.011),
      bobPhase: rng() * Math.PI * 2,
      bobAmp: 0.8 + rng() * 1.8,
      scale,
      rotX0: rng() * Math.PI * 2,
      rotY0: rng() * Math.PI * 2,
      rotZ0: rng() * Math.PI * 2,
      spinX: (rng() - 0.5) * 0.34,
      spinY: (rng() - 0.5) * 0.38,
      spinZ: (rng() - 0.5) * 0.28,
    })
  }
  return list
}

export class SpaceEarthRenderer {
  constructor(gl) {
    this.gl = gl
    this.disposed = false
    this._ownedTextures = []

    // Compile dedicated lightweight programs
    this.skyProgram = createProgram(gl, SKY_VS, SKY_FS)
    this.skyLocs = {
      aPos: gl.getAttribLocation(this.skyProgram, 'aPos'),
      aColor: gl.getAttribLocation(this.skyProgram, 'aColor'),
      aPhase: gl.getAttribLocation(this.skyProgram, 'aPhase'),
      uProjection: gl.getUniformLocation(this.skyProgram, 'uProjection'),
      uViewRot: gl.getUniformLocation(this.skyProgram, 'uViewRot'),
      uTime: gl.getUniformLocation(this.skyProgram, 'uTime'),
    }

    this.voxelProgram = createProgram(gl, VOXEL_VS, VOXEL_FS)
    this.voxelLocs = {
      aPos: gl.getAttribLocation(this.voxelProgram, 'aPos'),
      aNormal: gl.getAttribLocation(this.voxelProgram, 'aNormal'),
      aUv: gl.getAttribLocation(this.voxelProgram, 'aUv'),
      aColor: gl.getAttribLocation(this.voxelProgram, 'aColor'),
      aMeta: gl.getAttribLocation(this.voxelProgram, 'aMeta'),
      uTex: gl.getUniformLocation(this.voxelProgram, 'uTex'),
      uProjection: gl.getUniformLocation(this.voxelProgram, 'uProjection'),
      uView: gl.getUniformLocation(this.voxelProgram, 'uView'),
      uModel: gl.getUniformLocation(this.voxelProgram, 'uModel'),
      uSunDir: gl.getUniformLocation(this.voxelProgram, 'uSunDir'),
      uCamPos: gl.getUniformLocation(this.voxelProgram, 'uCamPos'),
      uPlanetCenter: gl.getUniformLocation(this.voxelProgram, 'uPlanetCenter'),
      uAlpha: gl.getUniformLocation(this.voxelProgram, 'uAlpha'),
      uRimStrength: gl.getUniformLocation(this.voxelProgram, 'uRimStrength'),
      uAmbientBoost: gl.getUniformLocation(this.voxelProgram, 'uAmbientBoost'),
      uEarthBounce: gl.getUniformLocation(this.voxelProgram, 'uEarthBounce'),
    }

    this.atmoProgram = createProgram(gl, ATMO_VS, ATMO_FS)
    this.atmoLocs = {
      aPos: gl.getAttribLocation(this.atmoProgram, 'aPos'),
      aNormal: gl.getAttribLocation(this.atmoProgram, 'aNormal'),
      uProjection: gl.getUniformLocation(this.atmoProgram, 'uProjection'),
      uView: gl.getUniformLocation(this.atmoProgram, 'uView'),
      uModel: gl.getUniformLocation(this.atmoProgram, 'uModel'),
      uCamPos: gl.getUniformLocation(this.atmoProgram, 'uCamPos'),
      uSunDir: gl.getUniformLocation(this.atmoProgram, 'uSunDir'),
      uAtmoProgress: gl.getUniformLocation(this.atmoProgram, 'uAtmoProgress'),
    }

    this.reentryProgram = createProgram(gl, REENTRY_VS, REENTRY_FS)
    this.reentryLocs = {
      aPos: gl.getAttribLocation(this.reentryProgram, 'aPos'),
      uProgress: gl.getUniformLocation(this.reentryProgram, 'uProgress'),
      uTime: gl.getUniformLocation(this.reentryProgram, 'uTime'),
    }

    // Load editable textures & Blockbench models from data/space_debris.json
    const manifest = loadSpaceManifest()
    this.surfaceAtlas = buildSpaceSurfaceAtlas(gl, manifest.surfaces)
    this._ownedTextures.push(this.surfaceAtlas.texture)

    // Build static geometry buffers once
    this.skyMesh = buildSpaceSkyMesh(gl)
    this.earthMesh = buildVoxelEarthMesh(gl, this.surfaceAtlas)
    this.cloudMesh = buildVoxelCloudMesh(gl, this.surfaceAtlas)
    this.moonMesh = buildVoxelMoonMesh(gl, this.surfaceAtlas)
    this.debrisArchetypes = loadDebrisArchetypes(gl, manifest, this._ownedTextures)
    this.debrisMeshes = this.debrisArchetypes.map((a) => a.mesh)
    this.debrisInstances = generateDebrisInstances(301400, this.debrisArchetypes, manifest.debrisCount)
    this.atmoMesh = buildAtmosphereSphere(gl, ATMO_SHELL_RADIUS, 24, 36)

    // Fullscreen quad for atmospheric re-entry overlay
    this.quadVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    )

    // Reusable scratch matrices (zero per-frame allocations)
    this._viewRot = mat4.create()
    this._model = mat4.create()
    this._moonPos = vec3.create()
    this._debrisPos = vec3.create()
    this._debrisScale = vec3.create()
  }

  _bindVoxelMesh(mesh) {
    const gl = this.gl
    const locs = this.voxelLocs
    const stride = VERT_FLOATS * 4
    if (mesh.texture) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, mesh.texture)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ebo)
    gl.enableVertexAttribArray(locs.aPos)
    gl.vertexAttribPointer(locs.aPos, 3, gl.FLOAT, false, stride, 0)
    gl.enableVertexAttribArray(locs.aNormal)
    gl.vertexAttribPointer(locs.aNormal, 3, gl.FLOAT, false, stride, 3 * 4)
    gl.enableVertexAttribArray(locs.aUv)
    gl.vertexAttribPointer(locs.aUv, 2, gl.FLOAT, false, stride, 6 * 4)
    gl.enableVertexAttribArray(locs.aColor)
    gl.vertexAttribPointer(locs.aColor, 3, gl.FLOAT, false, stride, 8 * 4)
    gl.enableVertexAttribArray(locs.aMeta)
    gl.vertexAttribPointer(locs.aMeta, 1, gl.FLOAT, false, stride, 11 * 4)
  }

  _unbindVoxelAttribs() {
    const gl = this.gl
    const locs = this.voxelLocs
    gl.disableVertexAttribArray(locs.aPos)
    gl.disableVertexAttribArray(locs.aNormal)
    gl.disableVertexAttribArray(locs.aUv)
    gl.disableVertexAttribArray(locs.aColor)
    gl.disableVertexAttribArray(locs.aMeta)
  }

  renderSky(projMat, viewMat, timeSec) {
    if (this.disposed) return
    const gl = this.gl
    const locs = this.skyLocs

    // Copy pure rotation portion of view matrix so starfield & Sun stay infinitely distant
    mat4.copy(this._viewRot, viewMat)
    this._viewRot[12] = 0
    this._viewRot[13] = 0
    this._viewRot[14] = 0

    gl.disable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

    gl.useProgram(this.skyProgram)
    gl.uniformMatrix4fv(locs.uProjection, false, projMat)
    gl.uniformMatrix4fv(locs.uViewRot, false, this._viewRot)
    gl.uniform1f(locs.uTime, timeSec)

    const stride = 8 * 4
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyMesh.vbo)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.skyMesh.ebo)
    gl.enableVertexAttribArray(locs.aPos)
    gl.vertexAttribPointer(locs.aPos, 3, gl.FLOAT, false, stride, 0)
    gl.enableVertexAttribArray(locs.aColor)
    gl.vertexAttribPointer(locs.aColor, 4, gl.FLOAT, false, stride, 3 * 4)
    gl.enableVertexAttribArray(locs.aPhase)
    gl.vertexAttribPointer(locs.aPhase, 1, gl.FLOAT, false, stride, 7 * 4)

    gl.drawElements(gl.TRIANGLES, this.skyMesh.indexCount, gl.UNSIGNED_SHORT, 0)

    gl.disableVertexAttribArray(locs.aPos)
    gl.disableVertexAttribArray(locs.aColor)
    gl.disableVertexAttribArray(locs.aPhase)
    gl.disable(gl.BLEND)
    gl.depthMask(true)
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE)
  }

  renderWorld(projMat, viewMat, camPos, timeSec, atmoProgress = 0) {
    if (this.disposed) return
    const gl = this.gl
    const locs = this.voxelLocs

    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.disable(gl.BLEND)

    gl.useProgram(this.voxelProgram)
    gl.uniform1i(locs.uTex, 0)
    gl.uniformMatrix4fv(locs.uProjection, false, projMat)
    gl.uniformMatrix4fv(locs.uView, false, viewMat)
    gl.uniform3f(locs.uSunDir, SPACE_SUN_DIR[0], SPACE_SUN_DIR[1], SPACE_SUN_DIR[2])
    gl.uniform3f(locs.uCamPos, camPos[0], camPos[1], camPos[2])

    // 1. Giant Rotating Voxel Earth
    mat4.identity(this._model)
    mat4.translate(this._model, this._model, EARTH_CENTER)
    mat4.rotateZ(this._model, this._model, 0.22) // subtle axial tilt
    mat4.rotateY(this._model, this._model, timeSec * 0.011)
    gl.uniformMatrix4fv(locs.uModel, false, this._model)
    gl.uniform3f(locs.uPlanetCenter, EARTH_CENTER[0], EARTH_CENTER[1], EARTH_CENTER[2])
    gl.uniform1f(locs.uAlpha, 1.0)
    gl.uniform1f(locs.uRimStrength, 1.0)
    gl.uniform1f(locs.uAmbientBoost, 1.0)
    gl.uniform1f(locs.uEarthBounce, 0.0)
    this._bindVoxelMesh(this.earthMesh)
    gl.drawElements(gl.TRIANGLES, this.earthMesh.indexCount, this.earthMesh.indexType, 0)

    // 2. 3D Cratered Voxel Moon orbiting off to one side
    const moonAng = MOON_BASE_ANGLE + timeSec * 0.0022
    this._moonPos[0] = EARTH_CENTER[0] + Math.cos(moonAng) * MOON_ORBIT_RADIUS
    this._moonPos[1] = EARTH_CENTER[1] + MOON_ELEVATION_Y + Math.sin(moonAng * 0.7) * 14.0
    this._moonPos[2] = EARTH_CENTER[2] + Math.sin(moonAng) * MOON_ORBIT_RADIUS
    mat4.identity(this._model)
    mat4.translate(this._model, this._model, this._moonPos)
    mat4.rotateY(this._model, this._model, -moonAng + 0.5)
    gl.uniformMatrix4fv(locs.uModel, false, this._model)
    gl.uniform3f(locs.uPlanetCenter, this._moonPos[0], this._moonPos[1], this._moonPos[2])
    gl.uniform1f(locs.uRimStrength, 0.0)
    gl.uniform1f(locs.uAmbientBoost, 1.15)
    gl.uniform1f(locs.uEarthBounce, 0.0)
    this._bindVoxelMesh(this.moonMesh)
    gl.drawElements(gl.TRIANGLES, this.moonMesh.indexCount, this.moonMesh.indexType, 0)

    // 3. Tumbling Floating Blockbench Space Debris
    gl.uniform3f(locs.uPlanetCenter, EARTH_CENTER[0], EARTH_CENTER[1], EARTH_CENTER[2])
    gl.uniform1f(locs.uRimStrength, 0.0)
    gl.uniform1f(locs.uAmbientBoost, 1.65)
    gl.uniform1f(locs.uEarthBounce, 0.75)

    // Batch by archetype so we only bind each VBO & texture once
    for (let a = 0; a < this.debrisMeshes.length; a++) {
      const mesh = this.debrisMeshes[a]
      this._bindVoxelMesh(mesh)
      for (let i = 0; i < this.debrisInstances.length; i++) {
        const d = this.debrisInstances[i]
        if (d.archetype !== a) continue
        const th = d.theta + timeSec * d.orbitSpeed
        const sp = Math.sin(d.phi)
        const cp = Math.cos(d.phi)
        const r = d.orbitR + Math.sin(timeSec * 0.35 + d.bobPhase) * d.bobAmp
        this._debrisPos[0] = EARTH_CENTER[0] + sp * Math.cos(th) * r
        this._debrisPos[1] = EARTH_CENTER[1] + cp * r
        this._debrisPos[2] = EARTH_CENTER[2] + sp * Math.sin(th) * r
        this._debrisScale[0] = d.scale
        this._debrisScale[1] = d.scale
        this._debrisScale[2] = d.scale

        mat4.identity(this._model)
        mat4.translate(this._model, this._model, this._debrisPos)
        mat4.rotateX(this._model, this._model, d.rotX0 + timeSec * d.spinX)
        mat4.rotateY(this._model, this._model, d.rotY0 + timeSec * d.spinY)
        mat4.rotateZ(this._model, this._model, d.rotZ0 + timeSec * d.spinZ)
        mat4.scale(this._model, this._model, this._debrisScale)

        gl.uniformMatrix4fv(locs.uModel, false, this._model)
        gl.drawElements(gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0)
      }
    }

    // 4. Drifting Blocky Voxel Cloud Deck (translucent)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    mat4.identity(this._model)
    mat4.translate(this._model, this._model, EARTH_CENTER)
    mat4.rotateZ(this._model, this._model, 0.22)
    mat4.rotateY(this._model, this._model, timeSec * 0.0175)
    gl.uniformMatrix4fv(locs.uModel, false, this._model)
    gl.uniform3f(locs.uPlanetCenter, EARTH_CENTER[0], EARTH_CENTER[1], EARTH_CENTER[2])
    gl.uniform1f(locs.uAlpha, 0.78)
    gl.uniform1f(locs.uRimStrength, 0.45)
    gl.uniform1f(locs.uAmbientBoost, 1.15)
    gl.uniform1f(locs.uEarthBounce, 0.0)
    this._bindVoxelMesh(this.cloudMesh)
    gl.drawElements(gl.TRIANGLES, this.cloudMesh.indexCount, this.cloudMesh.indexType, 0)
    this._unbindVoxelAttribs()

    // 5. Glowing Blue Atmosphere Fresnel Halo Shell
    gl.useProgram(this.atmoProgram)
    const aLocs = this.atmoLocs
    mat4.identity(this._model)
    mat4.translate(this._model, this._model, EARTH_CENTER)
    gl.uniformMatrix4fv(aLocs.uProjection, false, projMat)
    gl.uniformMatrix4fv(aLocs.uView, false, viewMat)
    gl.uniformMatrix4fv(aLocs.uModel, false, this._model)
    gl.uniform3f(aLocs.uCamPos, camPos[0], camPos[1], camPos[2])
    gl.uniform3f(aLocs.uSunDir, SPACE_SUN_DIR[0], SPACE_SUN_DIR[1], SPACE_SUN_DIR[2])
    gl.uniform1f(aLocs.uAtmoProgress, atmoProgress)

    gl.disable(gl.CULL_FACE)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.atmoMesh.vbo)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.atmoMesh.ebo)
    gl.enableVertexAttribArray(aLocs.aPos)
    gl.vertexAttribPointer(aLocs.aPos, 3, gl.FLOAT, false, 6 * 4, 0)
    gl.enableVertexAttribArray(aLocs.aNormal)
    gl.vertexAttribPointer(aLocs.aNormal, 3, gl.FLOAT, false, 6 * 4, 3 * 4)
    gl.drawElements(gl.TRIANGLES, this.atmoMesh.indexCount, gl.UNSIGNED_SHORT, 0)
    gl.disableVertexAttribArray(aLocs.aPos)
    gl.disableVertexAttribArray(aLocs.aNormal)

    // Restore standard world GL state
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }

  renderReentryOverlay(atmoProgress, timeSec) {
    if (this.disposed || atmoProgress <= 0.01) return
    const gl = this.gl
    const locs = this.reentryLocs

    gl.disable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

    gl.useProgram(this.reentryProgram)
    gl.uniform1f(locs.uProgress, Math.max(0, Math.min(1, atmoProgress)))
    gl.uniform1f(locs.uTime, timeSec)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo)
    gl.enableVertexAttribArray(locs.aPos)
    gl.vertexAttribPointer(locs.aPos, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.disableVertexAttribArray(locs.aPos)

    gl.disable(gl.BLEND)
    gl.depthMask(true)
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    const gl = this.gl
    const delMesh = (m) => {
      if (!m) return
      if (m.vbo) gl.deleteBuffer(m.vbo)
      if (m.ebo) gl.deleteBuffer(m.ebo)
    }
    delMesh(this.skyMesh)
    delMesh(this.earthMesh)
    delMesh(this.cloudMesh)
    delMesh(this.moonMesh)
    delMesh(this.atmoMesh)
    if (this.debrisMeshes) {
      for (const dm of this.debrisMeshes) delMesh(dm)
    }
    if (this._ownedTextures) {
      for (const tex of this._ownedTextures) {
        if (tex) gl.deleteTexture(tex)
      }
      this._ownedTextures.length = 0
    }
    if (this.quadVbo) gl.deleteBuffer(this.quadVbo)
    if (this.skyProgram) gl.deleteProgram(this.skyProgram)
    if (this.voxelProgram) gl.deleteProgram(this.voxelProgram)
    if (this.atmoProgram) gl.deleteProgram(this.atmoProgram)
    if (this.reentryProgram) gl.deleteProgram(this.reentryProgram)
  }
}
