import { CHUNK_HEIGHT } from '../world.js'

export const BFS_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]
export const A_STAR_DIRS = [
  [1, 0, 1.0], [-1, 0, 1.0], [0, 1, 1.0], [0, -1, 1.0],
  [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414],
]
export const HUMANOID_DEATH_ENTITY_IDS = new Set(['faceling', 'npc', 'mailman', 'partygoer', 'stalker', 'sentinel'])
export const HUMANOID_SWIM_ENTITY_IDS = new Set(['faceling', 'npc', 'mailman', 'partygoer', 'stalker', 'sentinel'])
export const FOLLOWER_BAG_SLOTS = 8
export const FOLLOWER_MAX_HP = 85
export const HEAD_TURN_LIMIT_RAD = (58 * Math.PI) / 180
export const HEAD_TURN_MAX_TWIST_RAD = (74 * Math.PI) / 180
export const RAGDOLL_DEG = Math.PI / 180
export const FLASHLIGHT_SAMPLE_FRACS = [0.6, 0.86, 0.28]
export const MOB_DEPEN_OPTS = Object.freeze({
  maxIter: 4,
  eps: 0.002,
  topEps: 0.01,
  dySmallThresh: 0.55,
  dyHighThresh: 0.65,
  dyHighWeight: 4.5,
  maxCost: 1.85,
  allowPartial: true,
})

export function resolveMobSoundKey(spec) {
  if (Array.isArray(spec)) {
    if (spec.length === 0) return null
    return spec[Math.floor(Math.random() * spec.length)] || null
  }
  return typeof spec === 'string' && spec.length > 0 ? spec : null
}

export function normalizeAngle(a) {
  let d = a
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}

// Smoothly rotates unit vector `out` toward target unit vector along shortest spherical arc,
// avoiding antipodal cancellation (e.g. ceiling [0,-1,0] -> floor [0,1,0]) by rolling around fb axis.
export function rotateUnitVecToward(out, tgtX, tgtY, tgtZ, alpha, fbX = 0, fbY = 0, fbZ = 1) {
  let cx = out[0], cy = out[1], cz = out[2]
  const cl = Math.hypot(cx, cy, cz)
  if (cl < 1e-6) {
    cx = tgtX; cy = tgtY; cz = tgtZ
  } else {
    cx /= cl; cy /= cl; cz /= cl
  }

  let tx = tgtX, ty = tgtY, tz = tgtZ
  const tl = Math.hypot(tx, ty, tz) || 1
  tx /= tl; ty /= tl; tz /= tl

  const dot = Math.max(-1, Math.min(1, cx * tx + cy * ty + cz * tz))
  if (dot >= 0.99999) {
    out[0] = tx; out[1] = ty; out[2] = tz
    return out
  }

  let ax, ay, az
  if (dot <= -0.9995) {
    // 180-degree opposite normals: roll orthogonally around forward/fallback axis
    const fDot = fbX * cx + fbY * cy + fbZ * cz
    ax = fbX - fDot * cx
    ay = fbY - fDot * cy
    az = fbZ - fDot * cz
    let al = Math.hypot(ax, ay, az)
    if (al < 1e-4) {
      ax = Math.abs(cx) < 0.9 ? 1 : 0
      ay = 0
      az = Math.abs(cx) < 0.9 ? 0 : 1
      const aDot = ax * cx + ay * cy + az * cz
      ax -= aDot * cx; ay -= aDot * cy; az -= aDot * cz
      al = Math.hypot(ax, ay, az) || 1
    }
    ax /= al; ay /= al; az /= al
  } else {
    ax = cy * tz - cz * ty
    ay = cz * tx - cx * tz
    az = cx * ty - cy * tx
    const al = Math.hypot(ax, ay, az) || 1
    ax /= al; ay /= al; az /= al
  }

  const angle = Math.acos(dot) * Math.max(0, Math.min(1, alpha))
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const aDotC = ax * cx + ay * cy + az * cz
  // Rodrigues' rotation formula: v' = v*c + (a x v)*s + a*(a.v)*(1 - c)
  const rx = cx * c + (ay * cz - az * cy) * s + ax * aDotC * (1 - c)
  const ry = cy * c + (az * cx - ax * cz) * s + ay * aDotC * (1 - c)
  const rz = cz * c + (ax * cy - ay * cx) * s + az * aDotC * (1 - c)
  const rl = Math.hypot(rx, ry, rz) || 1
  out[0] = rx / rl
  out[1] = ry / rl
  out[2] = rz / rl
  return out
}

export function bfsCellKey(x, y, z) {
  return ((x + 32768) * 65536 + (z + 32768)) * CHUNK_HEIGHT + (y & (CHUNK_HEIGHT - 1))
}

export function mobChunkKeyInt(cx, cz) {
  return (cx + 0x800000) * 0x1000000 + (cz + 0x800000)
}

export const MOB_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute float aShade;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  uniform mediump float uTime;
  uniform mediump float uEntitySeed;
  uniform mediump float uStaticIntensity;
  varying vec2 vUV;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  varying float vStaticTear;
  float staticHash11(float p) {
    return fract(sin(p * 127.1 + 311.7) * 43758.5453123);
  }
  void main() {
    vec4 worldPos = uModel * vec4(aPosition, 1.0);
    float tearAmt = 0.0;
    if (uStaticIntensity > 0.005) {
      float s = clamp(uStaticIntensity, 0.0, 1.65);
      float gTick = mod(floor(uTime * mix(16.0, 28.0, min(1.0, s)) + uEntitySeed * 23.0), 512.0);
      float bandWide = floor(worldPos.y * 7.5 + sin(gTick * 0.73 + uEntitySeed) * 2.5);
      float bandFine = floor(worldPos.y * 22.0 + cos(gTick * 1.37) * 3.0);
      float rWide = staticHash11(bandWide * 19.3 + gTick * 37.1 + uEntitySeed * 13.7);
      float rFine = staticHash11(bandFine * 41.7 + gTick * 71.3 + uEntitySeed * 5.9);
      float burstGate = step(mix(0.84, 0.24, min(1.2, s) / 1.2), rWide);
      float fineGate = step(mix(0.92, 0.42, min(1.2, s) / 1.2), rFine);
      float dirSign = step(0.5, fract(rWide * 7.13 + rFine * 3.71)) * 2.0 - 1.0;
      float shear = (burstGate * (0.045 + 0.16 * s) + fineGate * (0.02 + 0.07 * s)) * dirSign;
      float zShear = (staticHash11(bandWide * 11.7 + gTick * 13.3) - 0.5) * (burstGate * 0.14 * s);
      float yTwitch = (staticHash11(bandFine * 29.1 + gTick * 17.9) - 0.5) * fineGate * 0.06 * s;
      float wholeJolt = (staticHash11(gTick * 9.7 + uEntitySeed * 31.1) - 0.5) * max(0.0, s - 0.32) * 0.085;
      worldPos.x += shear + wholeJolt;
      worldPos.z += zShear - wholeJolt * 0.7;
      worldPos.y += yTwitch;
      tearAmt = clamp(abs(shear) * 4.5 + fineGate * 0.35 * s, 0.0, 1.5);
    }
    vec4 viewPos = uView * worldPos;
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vShade = aShade;
    vFogDepth = -viewPos.z;
    vWorldPos = worldPos.xyz;
    vStaticTear = tearAmt;
  }
`

export const MOB_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uLightColor;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform float uSkyLight;
  uniform float uEmissiveAlpha;
  uniform float uEmissiveBoost;
  uniform float uTime;
  uniform vec2 uTexSize;
  uniform float uEntitySeed;
  uniform vec4 uEmissiveAnim;
  uniform float uStaticIntensity;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform float uDynamicMode;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform float uAlphaMode;
  varying vec2 vUV;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  varying float vStaticTear;
  float mobHash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  void main() {
    vec4 baseTex = texture2D(uTex, vUV);
    vec2 effUV = vUV;
    float s = clamp(uStaticIntensity, 0.0, 1.65);
    float gTick = 0.0;
    float barTick = 0.0;
    float scanBand = 0.0;
    float rowRand = 0.0;
    bool holeDiscard = false;
    if (s > 0.005) {
      gTick = mod(floor(uTime * mix(18.0, 32.0, min(1.0, s)) + uEntitySeed * 29.0), 512.0);
      barTick = mod(floor(uTime * 11.0 + uEntitySeed * 17.0), 256.0);
      scanBand = floor(vWorldPos.y * 28.0 + sin(barTick * 0.8) * 3.0);
      rowRand = mobHash21(vec2(scanBand + uEntitySeed * 7.0, gTick));
      float rowShiftGate = step(mix(0.80, 0.25, min(1.25, s) / 1.25), rowRand);
      float uvShiftX = (rowRand - 0.5) * (0.025 + 0.11 * s) * rowShiftGate;
      float uvShiftY = (mobHash21(vec2(scanBand * 3.1, gTick + 5.0)) - 0.5) * 0.015 * s * rowShiftGate;
      effUV = clamp(vUV + vec2(uvShiftX, uvShiftY), vec2(0.001), vec2(0.999));
      if (s > 0.88) {
        vec2 blockCell = floor(vUV * max(uTexSize, vec2(32.0)) * 0.5);
        float holeRand = mobHash21(blockCell + vec2(gTick * 1.7, uEntitySeed * 11.3));
        float holeProb = clamp((s - 0.88) * 0.92, 0.0, 0.62);
        holeDiscard = holeRand < holeProb;
      }
    }
    vec4 tex = baseTex;
    vec3 sampleRgb = baseTex.rgb;
    float sampleAlpha = baseTex.a;
    if (s > 0.005) {
      tex = texture2D(uTex, effUV);
      sampleRgb = tex.rgb;
      sampleAlpha = mix(baseTex.a, tex.a, min(1.0, s * 0.65));
      vec2 chrOff = vec2((0.002 + 0.011 * s) * (0.45 + vStaticTear), 0.0);
      float chrR = texture2D(uTex, clamp(effUV + chrOff, vec2(0.001), vec2(0.999))).r;
      float chrB = texture2D(uTex, clamp(effUV - chrOff, vec2(0.001), vec2(0.999))).b;
      sampleRgb = mix(sampleRgb, vec3(chrR, tex.g, chrB), clamp(s * 0.85, 0.0, 1.0));
      if (tex.a < 0.15) {
        sampleRgb = vec3(0.45);
      }
    }
    if (holeDiscard) discard;
    if (uAlphaMode > 0.5) {
      if (baseTex.a < 0.02 || baseTex.a >= 0.98) discard;
    } else if (uAlphaMode > -0.5) {
      if (baseTex.a < 0.98) discard;
    } else if (uEmissiveAlpha < 0.5) {
      if (baseTex.a < 0.1) discard;
    } else if (uEmissiveAlpha > 1.5) {
      if (baseTex.a < 0.05) discard;
    }
    float geoEmissive = vShade < 0.0 ? 1.0 : 0.0;
    float shade = abs(vShade);
    float texEmissive = 0.0;
    if (uEmissiveAlpha > 0.5) {
      texEmissive = clamp((0.98 - sampleAlpha) / 0.46, 0.0, 1.0);
    }
    float emissiveFactor = max(geoEmissive, texEmissive);
    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDistSq = dot(toFrag, toFrag);
      if (fDistSq < 484.0) {
        float invDist = inversesqrt(max(fDistSq, 0.000001));
        float spotCos = dot(toFrag * invDist, uFlashlightDir);
        if (spotCos > 0.78) {
          float fDist = fDistSq * invDist;
          float cone = smoothstep(0.78, 0.95, spotCos);
          float atten = max(0.0, 1.0 - fDist * 0.045454545);
          flashContrib = cone * atten * atten * 1.05;
        }
      }
    }
    vec3 effAmbient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * uSkyLight;
    vec3 light = clamp(effAmbient + uLightColor * 0.92 + vec3(flashContrib), effAmbient, vec3(1.28));
    vec3 normalLit = sampleRgb * shade * light;
    vec3 emissiveLit = sampleRgb * mix(0.92, 1.0, shade) * uEmissiveBoost;
    if (uDynamicMode > 0.5) {
      float emNorm = clamp((uEmissiveBoost - 0.5) / 1.0, 0.0, 1.0);
      float emBright = max(sampleRgb.r, max(sampleRgb.g, sampleRgb.b));
      float emMask = smoothstep(0.28, 0.86, emBright);
      emissiveLit *= mix(mix(0.75, 1.0, emNorm), 1.0 + 0.90 * emNorm, emMask);
    }
    float animEmissive = emissiveFactor;
    if (uEmissiveAnim.x > 0.5 && emissiveFactor > 0.01) {
      float animSpeed = max(0.05, uEmissiveAnim.y);
      float activeChance = clamp(uEmissiveAnim.z, 0.05, 0.98);
      float minBright = clamp(uEmissiveAnim.w, 0.0, 1.0);
      vec2 cell = floor(vUV * max(uTexSize, vec2(1.0)));
      float cellSeed = fract(sin(dot(cell + vec2(uEntitySeed * 7.13, uEntitySeed * 13.71), vec2(12.9898, 78.233))) * 43758.5453);
      float clusterSeed = fract(sin(dot(floor(cell * 0.5) + vec2(uEntitySeed * 3.7, uEntitySeed * 5.3), vec2(37.719, 19.31))) * 43758.5453);
      float tBurstWin = mod(floor(uTime * animSpeed * (0.45 + clusterSeed * 0.40)), 256.0);
      float burst = step(0.65, fract(sin(tBurstWin * 17.3 + clusterSeed * 91.7) * 43758.5453));
      float stepRate = mix(1.8 + cellSeed * 1.4, 5.5 + cellSeed * 3.5, burst) * animSpeed;
      float tick = mod(floor(uTime * stepRate + cellSeed * 53.0), 256.0);
      float h = fract(sin(tick * 23.17 + cellSeed * 197.3) * 43758.5453);
      float onMask = step(1.0 - activeChance, h);
      animEmissive = emissiveFactor * onMask;
      vec3 darkLedLit = vec3(0.022, 0.025, 0.03) * shade * light;
      vec3 offLedLit = mix(darkLedLit, normalLit * 0.35, minBright);
      normalLit = mix(normalLit, offLedLit, emissiveFactor * (1.0 - onMask));
    }
    vec3 lit = mix(normalLit, emissiveLit, animEmissive);
    if (s > 0.005) {
      vec2 pxCell = floor(vUV * max(uTexSize, vec2(64.0)) * 2.0 + vec2(vWorldPos.x * 16.0, vWorldPos.z * 16.0));
      float snow = mobHash21(pxCell + vec2(gTick * 13.7, barTick * 5.3));
      float scanDrop = mobHash21(vec2(floor(vWorldPos.y * 18.0 + gTick * 0.65), barTick));
      float scanBar = step(mix(0.90, 0.54, min(1.3, s) / 1.3), scanDrop);
      float snowLum = mix(0.06, 0.96, step(0.42, snow) * snow);
      vec3 staticCol = vec3(snowLum);
      if (scanBar > 0.5) {
        staticCol = mix(staticCol, vec3(0.72, 0.92, 1.0), 0.25 * min(1.0, s));
      }
      float staticMix = clamp((0.18 + snow * 0.42) * min(1.35, s) + scanBar * 0.48 * min(1.0, s) + vStaticTear * 0.22, 0.0, 0.88);
      vec3 selfLitStatic = staticCol * mix(0.45, 1.15, clamp(s, 0.0, 1.0));
      vec3 staticLit = mix(staticCol * max(vec3(0.28), light + vec3(0.25)), selfLitStatic, 0.55);
      lit = mix(lit, staticLit, staticMix);
      if (animEmissive > 0.1) {
        lit = mix(lit, emissiveLit, 0.42 * (1.0 - min(0.85, s * 0.55)));
      }
    }
    if (uPosterize > 0.5) {
      lit = floor(lit * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.0, 1.0);
    float effectiveFog = mix(fogFactor, sqrt(fogFactor), animEmissive * 0.65);
    vec3 finalColor = mix(uFogColor, lit, effectiveFog);
    float outAlpha = uEmissiveAlpha > 0.5 ? 1.0 : baseTex.a;
    gl_FragColor = vec4(finalColor, outAlpha);
  }
`
