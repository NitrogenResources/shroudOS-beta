import { mat4, vec3 } from 'gl-matrix'
import { Registry } from './registry.js'
import {
  loadBlockModel,
  loadAnimationFileOrDefault,
  parseBlockbenchModel,
  parseBlockbenchAnimations,
  evaluateRigPose,
} from './blockbench.js'
import { evaluateBlockLightCell, getConnectedFlashingAnchor } from './mesher.js'
import { isBoxInFrustum } from './raycast.js'
import { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH, DOUBLE_CHEST_RIGHT_OFFSETS, isDoubleChestPaired } from './world.js'
import { growFloat32, growUint32, shadeFromNormal } from './utils.js'
import { createProgram, createIndexedMesh, setFlashlightUniforms, extractCameraPos, doesMeshHaveCutoutAlpha } from './gl_utils.js'
import {
  CLASSIC_CAR_STYLES,
  UTILITY_TRUCK_SPEC,
  MAIL_TRUCK_SPEC,
  buildClassicCarMesh,
  buildClassicCarDriverMesh,
  buildUtilityTruckMesh,
  buildMailTruckMesh,
  getClassicCarBodyStyle,
  getClassicCarColor,
} from './car_mesh.js'

const FACING_OFFSETS = [[0, 1], [-1, 0], [0, -1], [1, 0]]
const BADGE_VERT_FLOATS = 23
const BATCH_VERT_FLOATS = 28

function disposeChunkBeBatches(gl, chunk) {
  const b = chunk?._beStaticBatches
  if (!b) return
  const vaoExt = b.vaoExt || null
  if (gl && b.buckets) {
    for (let i = 0; i < b.buckets.length; i++) {
      const bk = b.buckets[i]
      if (bk.vao && vaoExt) vaoExt.deleteVertexArrayOES(bk.vao)
      if (bk.vbo) gl.deleteBuffer(bk.vbo)
      if (bk.ebo) gl.deleteBuffer(bk.ebo)
    }
  }
  chunk._beStaticBatches = null
}



function blockEntityStateKey(x, y, z) {
  return (x + 0x80000) * 0x4000000 + (z + 0x80000) * 64 + y
}

function createLightCellRecord() {
  return {
    lc: null,
    bx: 0,
    by: -999,
    bz: 0,
    sr: 0,
    sg: 0,
    sb: 0,
    fsr: 0,
    fsg: 0,
    fsb: 0,
    w0: 0,
    p0: -2.0,
    r0: 1.0,
    g0: 1.0,
    b0: 1.0,
    w1: 0,
    p1: -2.0,
    r1: 1.0,
    g1: 1.0,
    b1: 1.0,
    opNx: 0,
    opPx: 0,
    opNy: 0,
    opPy: 0,
    opNz: 0,
    opPz: 0,
    sky: 0,
  }
}

function copyLightCell(dst, src) {
  dst.lc = src.lc
  dst.bx = src.bx
  dst.by = src.by
  dst.bz = src.bz
  dst.sr = src.sr
  dst.sg = src.sg
  dst.sb = src.sb
  dst.fsr = src.fsr
  dst.fsg = src.fsg
  dst.fsb = src.fsb
  dst.w0 = src.w0
  dst.p0 = src.p0
  dst.r0 = src.r0
  dst.g0 = src.g0
  dst.b0 = src.b0
  dst.w1 = src.w1
  dst.p1 = src.p1
  dst.r1 = src.r1
  dst.g1 = src.g1
  dst.b1 = src.b1
  dst.opNx = src.opNx
  dst.opPx = src.opPx
  dst.opNy = src.opNy
  dst.opPy = src.opPy
  dst.opNz = src.opNz
  dst.opPz = src.opPz
  dst.sky = src.sky || 0
}



const COMPUTE_FLASH_STATE_GLSL = `
  float computeFlashState(float phase, float time, float frantic) {
    if (phase < 0.0) return 1.0;
    if (frantic > 0.5) {
      float speed = 0.88 + fract(phase * 13.7) * 0.28;
      float wave = 0.5 + 0.5 * sin((time * speed + phase * 3.17) * 6.2831853);
      return 0.24 + 0.76 * pow(max(wave, 0.0001), 1.45);
    }
    if (phase < 0.44) return 0.0;
    if (phase < 0.70) return 1.0;

    float winLen = 4.2 + fract(phase * 17.3) * 3.8;
    float raw = (time + phase * 37.0) / winLen;
    float slot = floor(raw);
    float lt = fract(raw);

    float trig = fract(sin(slot * 91.7 + phase * 413.1) * 43758.5453);
    float chance = 0.28 + fract(phase * 29.1) * 0.10;
    if (trig >= chance) return 0.0;

    if (lt < 0.14) return lt / 0.14;
    if (lt < 0.36) return 1.0;
    if (lt < 0.44) return 0.25;
    if (lt < 0.62) return 1.0;
    if (lt < 0.78) return max(0.0, 1.0 - (lt - 0.62) / 0.16);
    return 0.0;
  }
`

const BLOCK_ENTITY_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute vec3 aNormal;
  attribute float aEmissive;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  varying vec2 vUV;
  varying float vShade;
  varying float vEmissive;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main() {
    vec4 worldPos = uModel * vec4(aPosition, 1.0);
    vec4 viewPos = uView * worldPos;
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vEmissive = aEmissive;
    vec3 wn = normalize((uModel * vec4(aNormal, 0.0)).xyz);
    vec3 an = abs(wn);
    if (an.y >= an.x && an.y >= an.z) {
      vShade = wn.y >= 0.0 ? 1.0 : 0.80;
    } else if (an.z >= an.x) {
      vShade = wn.z >= 0.0 ? 0.94 : 0.88;
    } else {
      vShade = wn.x >= 0.0 ? 0.91 : 0.85;
    }
    vFogDepth = -viewPos.z;
    vWorldPos = worldPos.xyz;
    vWorldNormal = wn;
  }
`


const BLOCK_ENTITY_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform float uSkyLight0;
  uniform float uSkyLight1;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform float uDynamicMode;
  uniform float uTime;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform float uLightsOut;
  uniform float uFranticFlash;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  uniform vec3 uEntityOrigin;
  uniform vec3 uCell1Axis;
  uniform float uCell1Threshold;
  uniform vec3 uCell0Origin;
  uniform vec3 uCell1Origin;
  uniform vec3 uCell0OpNeg;
  uniform vec3 uCell0OpPos;
  uniform vec3 uCell1OpNeg;
  uniform vec3 uCell1OpPos;
  uniform vec3 uStaticLight0;
  uniform vec3 uStaticFlashLight0;
  uniform vec2 uLight0A;
  uniform vec3 uLight0AColor;
  uniform vec2 uLight0B;
  uniform vec3 uLight0BColor;
  uniform vec3 uStaticLight1;
  uniform vec3 uStaticFlashLight1;
  uniform vec2 uLight1A;
  uniform vec3 uLight1AColor;
  uniform vec2 uLight1B;
  uniform vec3 uLight1BColor;
  uniform vec4 uEmitParams;
  varying vec2 vUV;
  varying float vShade;
  varying float vEmissive;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  ${COMPUTE_FLASH_STATE_GLSL}
  void main() {
    vec4 texOn = texture2D(uTex, vUV);
    if (texOn.a < 0.15) discard;

    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDistSq = dot(toFrag, toFrag);
      if (fDistSq < 484.0 && fDistSq > 0.0001) {
        float invDist = inversesqrt(fDistSq);
        float spotCos = dot(toFrag * invDist, uFlashlightDir);
        if (spotCos > 0.78) {
          float fDist = fDistSq * invDist;
          float cone = smoothstep(0.78, 0.95, spotCos);
          float atten = 1.0 - fDist * 0.045454545;
          flashContrib = cone * atten * atten * 0.92;
        }
      }
    }

    float wormDark = 1.0;
    if (uBlackoutCount > 0) {
      for (int i = 0; i < 4; i++) {
        if (i >= uBlackoutCount) break;
        vec4 bz = uBlackoutZones[i];
        vec3 dVec = vWorldPos - bz.xyz;
        float dSq = dot(dVec, dVec);
        if (dSq < bz.w * bz.w) {
          float zf = smoothstep(bz.w * 0.52, bz.w, sqrt(dSq));
          wormDark = min(wormDark, zf);
        }
      }
    }

    bool useCell1 = dot(vWorldPos - uEntityOrigin, uCell1Axis) >= uCell1Threshold;
    float cellSky = useCell1 ? uSkyLight1 : uSkyLight0;
    vec3 effAmbient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * cellSky;
    vec3 staticLight = useCell1 ? uStaticLight1 : uStaticLight0;
    vec3 staticFlashLight = useCell1 ? uStaticFlashLight1 : uStaticFlashLight0;
    vec2 light0 = useCell1 ? uLight1A : uLight0A;
    vec3 light0Color = useCell1 ? uLight1AColor : uLight0AColor;
    vec2 light1 = useCell1 ? uLight1B : uLight0B;
    vec3 light1Color = useCell1 ? uLight1BColor : uLight0BColor;

    vec3 litColor;
    bool quadEmissive = (vEmissive > 0.5) && (uEmitParams.w > 0.5);
    if (quadEmissive) {
      if (uEmitParams.x < -1.5) {
        gl_FragColor = vec4(texOn.rgb, texOn.a);
        return;
      }
      float selfPhase = uEmitParams.y;
      float emitLevel = clamp(uEmitParams.z, 0.0, 2.0);
      float isFlashingEmit = selfPhase >= -0.5 ? 1.0 : 0.0;
      float isLightOff = (isFlashingEmit > 0.5 && (uLightsOut > 0.5 || wormDark <= 0.02)) ? 1.0 : 0.0;
      float state = isLightOff > 0.5 ? 0.0 : computeFlashState(selfPhase, uTime, uFranticFlash) * (isFlashingEmit > 0.5 ? wormDark : 1.0);
      vec3 offLitColor = texOn.rgb * min(vec3(1.1), effAmbient * 1.15 + staticLight * 0.92 * mix(0.22, 1.0, wormDark) + vec3(flashContrib)) * mix(0.88, 1.0, vShade);
      if (isLightOff > 0.5) {
        litColor = offLitColor;
      } else {
        float glowBase = mix(0.26, 1.08, clamp(emitLevel, 0.0, 1.0));
        float neonBoost = max(0.0, emitLevel - 1.0) * smoothstep(0.24, 0.62, max(texOn.r, max(texOn.g, texOn.b))) * 0.52;
        float glow = mix(0.26, glowBase + neonBoost, state);
        if (uDynamicMode > 0.5) {
          float dynBright = max(texOn.r, max(texOn.g, texOn.b));
          float emitScale = smoothstep(0.18, 1.05, emitLevel);
          float brightMask = smoothstep(0.26, 0.86, dynBright);
          glow *= mix(mix(0.62, 1.0, emitScale), 1.0 + 0.95 * emitScale, brightMask);
        }
        litColor = texOn.rgb * glow * mix(0.88, 1.0, vShade);
        if (isFlashingEmit > 0.5 && wormDark < 0.999) {
          litColor = mix(offLitColor, litColor, wormDark);
        }
      }
    } else {
      vec3 activeOrigin = useCell1 ? uCell1Origin : uCell0Origin;
      vec3 cOpNeg = useCell1 ? uCell1OpNeg : uCell0OpNeg;
      vec3 cOpPos = useCell1 ? uCell1OpPos : uCell0OpPos;
      vec3 pLocal = clamp(vWorldPos - activeOrigin, 0.0, 1.0);
      vec3 absN = abs(normalize(vWorldNormal));
      vec3 occAxis = max((1.0 - pLocal) * cOpNeg, pLocal * cOpPos) * (1.0 - absN);
      float ao = uEmitParams.x < -1.5 ? 1.0 : (1.0 - min(3.0, occAxis.x + occAxis.y + occAxis.z) * 0.14);

      float c0 = 0.0;
      if (uLightsOut < 0.5 && light0.y >= -1.5 && light0.x > 0.001 && wormDark > 0.001) {
        c0 = min(light0.x, 1.0) * computeFlashState(light0.y, uTime, uFranticFlash) * wormDark;
      }
      float c1 = 0.0;
      if (uLightsOut < 0.5 && light1.y >= -1.5 && light1.x > 0.001 && wormDark > 0.001) {
        c1 = min(light1.x, 1.0) * computeFlashState(light1.y, uTime, uFranticFlash) * wormDark;
      }
      vec3 staticSteady = clamp(staticLight, 0.0, 1.0) * mix(0.22, 1.0, wormDark);
      vec3 staticFlash = clamp(staticFlashLight, 0.0, 1.0) * (uLightsOut > 0.5 ? 0.0 : wormDark);
      vec3 lightContrib = 1.0 - (1.0 - staticSteady) * (1.0 - staticFlash);
      if (c0 > 0.001) {
        lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - light0Color * c0);
      }
      if (c1 > 0.001) {
        lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - light1Color * c1);
      }
      vec3 lightFactor = min(vec3(1.28), effAmbient + lightContrib * 0.92 + vec3(flashContrib));
      litColor = texOn.rgb * (vShade * ao) * lightFactor;
    }

    if (uPosterize > 0.5) {
      litColor = floor(litColor * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.0, 1.0);
    vec3 finalColor = mix(uFogColor, litColor, fogFactor);
    gl_FragColor = vec4(finalColor, texOn.a);
  }
`

const DOOR_BADGE_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute float aShade;
  attribute vec3 aStaticLight;
  attribute vec3 aStaticFlashLight;
  attribute vec2 aLight0;
  attribute vec3 aLight0Color;
  attribute vec2 aLight1;
  attribute vec3 aLight1Color;
  attribute float aSkyLight;
  uniform mat4 uProjection;
  uniform mat4 uView;
  varying vec2 vUV;
  varying float vShade;
  varying vec3 vStaticLight;
  varying vec3 vStaticFlashLight;
  varying vec2 vLight0;
  varying vec3 vLight0Color;
  varying vec2 vLight1;
  varying vec3 vLight1Color;
  varying float vSkyLight;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPos = vec4(aPosition, 1.0);
    vec4 viewPos = uView * worldPos;
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vShade = aShade;
    vStaticLight = aStaticLight;
    vStaticFlashLight = aStaticFlashLight;
    vLight0 = aLight0;
    vLight0Color = aLight0Color;
    vLight1 = aLight1;
    vLight1Color = aLight1Color;
    vSkyLight = aSkyLight;
    vFogDepth = -viewPos.z;
    vWorldPos = worldPos.xyz;
  }
`

const DOOR_BADGE_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform float uTime;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform float uLightsOut;
  uniform float uFranticFlash;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  varying vec2 vUV;
  varying float vShade;
  varying vec3 vStaticLight;
  varying vec3 vStaticFlashLight;
  varying vec2 vLight0;
  varying vec3 vLight0Color;
  varying vec2 vLight1;
  varying vec3 vLight1Color;
  varying float vSkyLight;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  ${COMPUTE_FLASH_STATE_GLSL}
  void main() {
    vec4 tex = texture2D(uTex, vUV);
    if (tex.a < 0.15) discard;
    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDistSq = dot(toFrag, toFrag);
      if (fDistSq < 484.0 && fDistSq > 0.0001) {
        float invDist = inversesqrt(fDistSq);
        float spotCos = dot(toFrag * invDist, uFlashlightDir);
        if (spotCos > 0.78) {
          float fDist = fDistSq * invDist;
          float cone = smoothstep(0.78, 0.95, spotCos);
          float atten = 1.0 - fDist * 0.045454545;
          flashContrib = cone * atten * atten * 0.92;
        }
      }
    }
    float wormDark = 1.0;
    if (uBlackoutCount > 0) {
      for (int i = 0; i < 4; i++) {
        if (i >= uBlackoutCount) break;
        vec4 bz = uBlackoutZones[i];
        vec3 dVec = vWorldPos - bz.xyz;
        float dSq = dot(dVec, dVec);
        if (dSq < bz.w * bz.w) {
          float zf = smoothstep(bz.w * 0.52, bz.w, sqrt(dSq));
          wormDark = min(wormDark, zf);
        }
      }
    }
    float c0 = 0.0;
    if (uLightsOut < 0.5 && vLight0.y >= -1.5 && vLight0.x > 0.001 && wormDark > 0.001) {
      c0 = min(vLight0.x, 1.0) * computeFlashState(vLight0.y, uTime, uFranticFlash) * wormDark;
    }
    float c1 = 0.0;
    if (uLightsOut < 0.5 && vLight1.y >= -1.5 && vLight1.x > 0.001 && wormDark > 0.001) {
      c1 = min(vLight1.x, 1.0) * computeFlashState(vLight1.y, uTime, uFranticFlash) * wormDark;
    }
    vec3 staticSteady = clamp(vStaticLight, 0.0, 1.0) * mix(0.22, 1.0, wormDark);
    vec3 staticFlash = clamp(vStaticFlashLight, 0.0, 1.0) * (uLightsOut > 0.5 ? 0.0 : wormDark);
    vec3 lightContrib = 1.0 - (1.0 - staticSteady) * (1.0 - staticFlash);
    if (c0 > 0.001) {
      lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight0Color * c0);
    }
    if (c1 > 0.001) {
      lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight1Color * c1);
    }
    vec3 effAmbient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * vSkyLight;
    vec3 lightFactor = min(vec3(1.28), effAmbient + lightContrib * 0.92 + vec3(flashContrib));
    vec3 lit = tex.rgb * vShade * lightFactor;
    if (uPosterize > 0.5) {
      lit = floor(lit * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.0, 1.0);
    vec3 finalColor = mix(uFogColor, lit, fogFactor);
    gl_FragColor = vec4(finalColor, tex.a);
  }
`

const BE_BATCH_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute float aShade;
  attribute float aAo;
  attribute float aEmissive;
  attribute vec3 aEmitParams;
  attribute vec3 aStaticLight;
  attribute vec3 aStaticFlashLight;
  attribute vec2 aLight0;
  attribute vec3 aLight0Color;
  attribute vec2 aLight1;
  attribute vec3 aLight1Color;
  attribute float aSkyLight;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mediump float uTime;
  uniform mediump float uLightsOut;
  uniform mediump float uFranticFlash;
  varying vec2 vUV;
  varying float vShade;
  varying float vAo;
  varying float vEmissive;
  varying vec2 vEmitParamsXZ;
  varying vec2 vEmitState;
  varying vec3 vStaticLight;
  varying vec3 vStaticFlashLight;
  varying vec2 vLightC;
  varying vec3 vLight0Color;
  varying vec3 vLight1Color;
  varying float vSkyLight;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  ${COMPUTE_FLASH_STATE_GLSL}
  void main() {
    vec4 worldPos = vec4(aPosition, 1.0);
    vec4 viewPos = uView * worldPos;
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vShade = aShade;
    vAo = aAo;
    vEmissive = aEmissive;
    vEmitParamsXZ = vec2(aEmitParams.x, aEmitParams.z);
    if (aEmissive > 0.5) {
      float isFlashingEmit = aEmitParams.y >= -0.5 ? 1.0 : 0.0;
      float st = computeFlashState(aEmitParams.y, uTime, uFranticFlash);
      vEmitState = vec2(isFlashingEmit, st);
      vLightC = vec2(0.0);
    } else {
      vEmitState = vec2(0.0, 1.0);
      float c0 = 0.0;
      float c1 = 0.0;
      if (uLightsOut < 0.5) {
        if (aLight0.y >= -1.5 && aLight0.x > 0.001) {
          c0 = min(aLight0.x, 1.0) * computeFlashState(aLight0.y, uTime, uFranticFlash);
        }
        if (aLight1.y >= -1.5 && aLight1.x > 0.001) {
          c1 = min(aLight1.x, 1.0) * computeFlashState(aLight1.y, uTime, uFranticFlash);
        }
      }
      vLightC = vec2(c0, c1);
    }
    vStaticLight = aStaticLight;
    vStaticFlashLight = aStaticFlashLight * (uLightsOut > 0.5 ? 0.0 : 1.0);
    vLight0Color = aLight0Color;
    vLight1Color = aLight1Color;
    vSkyLight = aSkyLight;
    vFogDepth = -viewPos.z;
    vWorldPos = worldPos.xyz;
  }
`

function buildBeBatchFS(useDiscard) {
  return `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFogColor;
  uniform float uFogFar;
  uniform float uFogInvSpan;
  uniform float uPosterize;
  uniform float uDynamicMode;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform mediump float uLightsOut;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  varying vec2 vUV;
  varying float vShade;
  varying float vAo;
  varying float vEmissive;
  varying vec2 vEmitParamsXZ;
  varying vec2 vEmitState;
  varying vec3 vStaticLight;
  varying vec3 vStaticFlashLight;
  varying vec2 vLightC;
  varying vec3 vLight0Color;
  varying vec3 vLight1Color;
  varying float vSkyLight;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    vec4 texOn = texture2D(uTex, vUV);
    ${useDiscard ? 'if (texOn.a < 0.15) discard;' : ''}

    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDistSq = dot(toFrag, toFrag);
      if (fDistSq < 484.0 && fDistSq > 0.0001) {
        float invDist = inversesqrt(fDistSq);
        float spotCos = dot(toFrag * invDist, uFlashlightDir);
        if (spotCos > 0.78) {
          float fDist = fDistSq * invDist;
          float cone = smoothstep(0.78, 0.95, spotCos);
          float atten = 1.0 - fDist * 0.045454545;
          flashContrib = cone * atten * atten * 0.92;
        }
      }
    }

    float wormDark = 1.0;
    if (uBlackoutCount > 0) {
      for (int i = 0; i < 4; i++) {
        if (i >= uBlackoutCount) break;
        vec4 bz = uBlackoutZones[i];
        vec3 dVec = vWorldPos - bz.xyz;
        float dSq = dot(dVec, dVec);
        if (dSq < bz.w * bz.w) {
          float zf = smoothstep(bz.w * 0.52, bz.w, sqrt(dSq));
          wormDark = min(wormDark, zf);
        }
      }
    }

    vec3 effAmbient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * vSkyLight;
    vec3 litColor;
    if (vEmissive > 0.5) {
      if (vEmitParamsXZ.x < -1.5) {
        gl_FragColor = vec4(texOn.rgb, texOn.a);
        return;
      }
      float emitLevel = clamp(vEmitParamsXZ.y, 0.0, 2.0);
      float isFlashingEmit = vEmitState.x;
      float isLightOff = (isFlashingEmit > 0.5 && (uLightsOut > 0.5 || wormDark <= 0.02)) ? 1.0 : 0.0;
      float state = isLightOff > 0.5 ? 0.0 : clamp(vEmitState.y, 0.0, 1.0) * (isFlashingEmit > 0.5 ? wormDark : 1.0);
      vec3 offLitColor = texOn.rgb * min(vec3(1.1), effAmbient * 1.15 + vStaticLight * 0.92 * mix(0.22, 1.0, wormDark) + vec3(flashContrib)) * mix(0.88, 1.0, vShade);
      if (isLightOff > 0.5) {
        litColor = offLitColor;
      } else {
        float glowBase = mix(0.26, 1.08, clamp(emitLevel, 0.0, 1.0));
        float neonBoost = max(0.0, emitLevel - 1.0) * smoothstep(0.24, 0.62, max(texOn.r, max(texOn.g, texOn.b))) * 0.52;
        float glow = mix(0.26, glowBase + neonBoost, state);
        if (uDynamicMode > 0.5) {
          float dynBright = max(texOn.r, max(texOn.g, texOn.b));
          float emitScale = smoothstep(0.18, 1.05, emitLevel);
          float brightMask = smoothstep(0.26, 0.86, dynBright);
          glow *= mix(mix(0.62, 1.0, emitScale), 1.0 + 0.95 * emitScale, brightMask);
        }
        litColor = texOn.rgb * glow * mix(0.88, 1.0, vShade);
        if (isFlashingEmit > 0.5 && wormDark < 0.999) {
          litColor = mix(offLitColor, litColor, wormDark);
        }
      }
    } else {
      float c0 = vLightC.x * wormDark;
      float c1 = vLightC.y * wormDark;
      vec3 staticSteady = clamp(vStaticLight, 0.0, 1.0) * mix(0.22, 1.0, wormDark);
      vec3 staticFlash = clamp(vStaticFlashLight, 0.0, 1.0) * wormDark;
      vec3 lightContrib = 1.0 - (1.0 - staticSteady) * (1.0 - staticFlash);
      if (c0 > 0.001) {
        lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight0Color * c0);
      }
      if (c1 > 0.001) {
        lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight1Color * c1);
      }
      vec3 lightFactor = min(vec3(1.28), effAmbient + lightContrib * 0.92 + vec3(flashContrib));
      litColor = texOn.rgb * (vShade * vAo) * lightFactor;
    }
`
}

const BE_BATCH_FS_OPAQUE = buildBeBatchFS(false) + `
    if (uPosterize > 0.5) {
      litColor = floor(litColor * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) * uFogInvSpan, 0.0, 1.0);
    gl_FragColor = vec4(mix(uFogColor, litColor, fogFactor), 1.0);
  }
`

const BE_BATCH_FS_CUTOUT = buildBeBatchFS(true) + `
    if (uPosterize > 0.5) {
      litColor = floor(litColor * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) * uFogInvSpan, 0.0, 1.0);
    gl_FragColor = vec4(mix(uFogColor, litColor, fogFactor), texOn.a);
  }
`

const CLASSIC_CAR_VS = `
  attribute vec3 aPosition;
  attribute vec3 aNormal;
  attribute vec2 aUV;
  attribute vec3 aFlags;
  attribute float aWheelTag;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  uniform float uWheelAngle;
  uniform float uWheelR;
  uniform float uWheelZF;
  uniform float uWheelZR;
  uniform float uBodyPivotY;
  uniform float uBodyBounce;
  uniform float uBodyPitch;
  uniform float uBodyRoll;
  varying vec2 vUV;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vFlags;
  varying float vFogDepth;
  void main() {
    vec3 pos = aPosition;
    vec3 nor = aNormal;
    if (aWheelTag > 0.5 && aWheelTag < 2.5) {
      float wz = aWheelTag < 1.5 ? uWheelZF : uWheelZR;
      float cw = cos(uWheelAngle);
      float sw = sin(uWheelAngle);
      float dy = pos.y - uWheelR;
      float dz = pos.z - wz;
      pos.y = uWheelR + dy * cw - dz * sw;
      pos.z = wz + dy * sw + dz * cw;
      float ny = nor.y;
      float nz = nor.z;
      nor.y = ny * cw - nz * sw;
      nor.z = ny * sw + nz * cw;
    } else if (aWheelTag < 0.5) {
      vec3 bp = pos - vec3(0.0, uBodyPivotY, 0.0);
      float cp = cos(uBodyPitch);
      float sp = sin(uBodyPitch);
      float py1 = bp.y * cp - bp.z * sp;
      float pz1 = bp.y * sp + bp.z * cp;
      bp.y = py1;
      bp.z = pz1;
      float npy = nor.y * cp - nor.z * sp;
      float npz = nor.y * sp + nor.z * cp;
      nor.y = npy;
      nor.z = npz;
      float cr = cos(uBodyRoll);
      float sr = sin(uBodyRoll);
      float rx1 = bp.x * cr - bp.y * sr;
      float ry1 = bp.x * sr + bp.y * cr;
      bp.x = rx1;
      bp.y = ry1;
      float nrx = nor.x * cr - nor.y * sr;
      float nry = nor.x * sr + nor.y * cr;
      nor.x = nrx;
      nor.y = nry;
      pos = bp + vec3(0.0, uBodyPivotY + uBodyBounce, 0.0);
    }
    vec4 worldPos = uModel * vec4(pos, 1.0);
    vec4 viewPos = uView * worldPos;
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vWorldNormal = normalize((uModel * vec4(nor, 0.0)).xyz);
    vWorldPos = worldPos.xyz;
    vFlags = aFlags;
    vFogDepth = -viewPos.z;
  }
`

const CLASSIC_CAR_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uPaintColor;
  uniform vec3 uCamPos;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform float uSkyLight;
  uniform vec3 uStaticLight;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform float uLightsOut;
  uniform float uStrobeTime;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  varying vec2 vUV;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vFlags;
  varying float vFogDepth;
  void main() {
    vec4 tex = texture2D(uTex, vUV);
    float paintMask = vFlags.x;
    float isEmit = vFlags.y;
    float isGlass = vFlags.z;

    vec3 baseCol = mix(tex.rgb, tex.rgb * uPaintColor, step(0.5, paintMask));
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(uCamPos - vWorldPos);
    if (dot(N, V) < 0.0) N = -N;

    // Soft sky-hemisphere + key directional sun shading for smooth curved metal & tires
    vec3 keyDir = normalize(vec3(0.42, 0.78, 0.45));
    float ndl = max(0.0, dot(N, keyDir));
    float hemi = 0.5 + 0.5 * N.y;
    float smoothShade = mix(0.66, 1.04, hemi) + ndl * 0.16;

    // Flashlight cone contribution
    float flashContrib = 0.0;
    float flashSpec = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDistSq = dot(toFrag, toFrag);
      if (fDistSq < 484.0 && fDistSq > 0.0001) {
        float invDist = inversesqrt(fDistSq);
        vec3 fDir = toFrag * invDist;
        float spotCos = dot(fDir, uFlashlightDir);
        if (spotCos > 0.78) {
          float fDist = fDistSq * invDist;
          float cone = smoothstep(0.78, 0.95, spotCos);
          float atten = 1.0 - fDist * 0.045454545;
          flashContrib = cone * atten * atten * 1.05;
          vec3 H = normalize(-fDir + V);
          flashSpec = pow(max(0.0, dot(N, H)), 38.0) * cone * atten * 0.42;
        }
      }
    }

    float wormDark = 1.0;
    if (uBlackoutCount > 0) {
      for (int i = 0; i < 4; i++) {
        if (i >= uBlackoutCount) break;
        vec4 bz = uBlackoutZones[i];
        vec3 dVec = vWorldPos - bz.xyz;
        float dSq = dot(dVec, dVec);
        if (dSq < bz.w * bz.w) {
          float zf = smoothstep(bz.w * 0.52, bz.w, sqrt(dSq));
          wormDark = min(wormDark, zf);
        }
      }
    }

    vec3 effAmbient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * uSkyLight;
    vec3 lightFactor = min(vec3(1.32), effAmbient + clamp(uStaticLight, 0.0, 1.0) * 0.95 * mix(0.22, 1.0, wormDark) + vec3(flashContrib));

    vec3 litColor;
    float outAlpha = 1.0;
    if (isEmit > 1.5) {
      // Alternating orange-amber roof utility strobe lightbar (left=2.0, right=3.0)
      float isRight = step(2.5, isEmit);
      float cyc = fract(uStrobeTime * 1.35 + isRight * 0.5);
      float pulseA = smoothstep(0.00, 0.03, cyc) * (1.0 - smoothstep(0.16, 0.21, cyc));
      float pulseB = smoothstep(0.24, 0.27, cyc) * (1.0 - smoothstep(0.40, 0.45, cyc));
      float strobe = max(pulseA, pulseB);
      if (uLightsOut > 0.5 || wormDark <= 0.08) strobe = 0.0;
      vec3 darkAmber = vec3(0.24, 0.09, 0.01) * max(vec3(0.25), lightFactor * smoothShade);
      vec3 brightAmber = vec3(1.85, 0.78, 0.06);
      litColor = mix(darkAmber, brightAmber, strobe);
    } else if (isEmit > 0.5 && uLightsOut < 0.5 && wormDark > 0.08) {
      // Glowing headlights, amber turn signals, ruby taillights & green dash gauges
      litColor = baseCol * 1.08;
    } else if (isGlass > 0.5) {
      // Glossy tinted automotive window glass with Fresnel sky reflection
      float fres = pow(1.0 - max(0.0, dot(N, V)), 3.0);
      vec3 skyRefl = mix(vec3(0.18, 0.24, 0.30), uSkyColor + vec3(0.26, 0.30, 0.36), hemi);
      vec3 glassLit = mix(baseCol * lightFactor * smoothShade, skyRefl, 0.22 + fres * 0.52);
      vec3 H = normalize(keyDir + V);
      float spec = pow(max(0.0, dot(N, H)), 64.0) * 0.55;
      litColor = glassLit + vec3(spec + flashSpec);
      outAlpha = clamp(mix(tex.a, 0.94, fres * 0.72), 0.56, 0.96);
    } else {
      // Clearcoat Blinn-Phong metallic paint sheen & chrome/tire shading
      vec3 H = normalize(keyDir + V);
      float fres = pow(1.0 - max(0.0, dot(N, V)), 3.5);
      float isShiny = step(0.5, paintMask);
      float specPow = mix(18.0, 44.0, isShiny);
      float specStr = mix(0.04, 0.26, isShiny);
      float spec = pow(max(0.0, dot(N, H)), specPow) * specStr;
      vec3 envSheen = (uSkyColor + vec3(0.18)) * fres * mix(0.03, 0.22, isShiny);
      litColor = baseCol * smoothShade * lightFactor + (vec3(spec) + envSheen) * max(0.25, dot(lightFactor, vec3(0.333))) + vec3(flashSpec);
    }

    if (uPosterize > 0.5) {
      litColor = floor(litColor * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / max(0.001, uFogFar - uFogNear), 0.0, 1.0);
    gl_FragColor = vec4(mix(uFogColor, litColor, fogFactor), outAlpha);
  }
`

const STOVE_PAN_VERT_FLOATS = 12

const STOVE_PAN_VS = `
  attribute vec3 aPosition;
  attribute vec3 aColor;
  attribute float aShade;
  attribute float aEmissive;
  attribute vec3 aStaticLight;
  attribute float aSkyLight;
  uniform mat4 uProjection;
  uniform mat4 uView;
  varying vec3 vColor;
  varying float vShade;
  varying float vEmissive;
  varying vec3 vStaticLight;
  varying float vSkyLight;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPos = vec4(aPosition, 1.0);
    vec4 viewPos = uView * worldPos;
    gl_Position = uProjection * viewPos;
    vColor = aColor;
    vShade = aShade;
    vEmissive = aEmissive;
    vStaticLight = aStaticLight;
    vSkyLight = aSkyLight;
    vFogDepth = -viewPos.z;
    vWorldPos = worldPos.xyz;
  }
`

const STOVE_PAN_FS = `
  precision mediump float;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  varying vec3 vColor;
  varying float vShade;
  varying float vEmissive;
  varying vec3 vStaticLight;
  varying float vSkyLight;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDistSq = dot(toFrag, toFrag);
      if (fDistSq < 484.0 && fDistSq > 0.0001) {
        float invDist = inversesqrt(fDistSq);
        float spotCos = dot(toFrag * invDist, uFlashlightDir);
        if (spotCos > 0.78) {
          float fDist = fDistSq * invDist;
          float cone = smoothstep(0.78, 0.95, spotCos);
          float atten = 1.0 - fDist * 0.045454545;
          flashContrib = cone * atten * atten * 0.92;
        }
      }
    }
    float wormDark = 1.0;
    if (uBlackoutCount > 0) {
      for (int i = 0; i < 4; i++) {
        if (i >= uBlackoutCount) break;
        vec4 bz = uBlackoutZones[i];
        vec3 dVec = vWorldPos - bz.xyz;
        float dSq = dot(dVec, dVec);
        if (dSq < bz.w * bz.w) {
          float zf = smoothstep(bz.w * 0.52, bz.w, sqrt(dSq));
          wormDark = min(wormDark, zf);
        }
      }
    }
    vec3 effAmbient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * vSkyLight;
    vec3 lightFactor = min(vec3(1.28), effAmbient + clamp(vStaticLight, 0.0, 1.0) * 0.92 * mix(0.22, 1.0, wormDark) + vec3(flashContrib));
    vec3 lit = vColor * vShade * lightFactor;
    if (vEmissive > 0.01) {
      lit = mix(lit, vColor * (1.0 + 0.35 * vEmissive), clamp(vEmissive, 0.0, 1.0));
    }
    if (uPosterize > 0.5) {
      lit = floor(lit * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / max(0.001, uFogFar - uFogNear), 0.0, 1.0);
    gl_FragColor = vec4(mix(uFogColor, lit, fogFactor), 1.0);
  }
`

const LAMP_BEAM_VERT_FLOATS = 11
const LAMP_BEAM_SEGMENTS = 10
const LAMP_BEAM_SPECS = {
  suburb_lamp_post: { mode: 'cone', offX: 0.0, offY: 0.7156, offZ: 0.625, length: 5.5, rTop: 0.16, rBot: 2.35, baseAlpha: 0.155 },
  red_suburb_lamp_post: { mode: 'cone', offX: 0.0, offY: 0.7156, offZ: 0.625, length: 5.3, rTop: 0.16, rBot: 2.2, baseAlpha: 0.175 },
  wooden_lamp_post: { mode: 'halo', offX: 0.00625, offY: 0.3328125, offZ: 0.56875, radius: 1.9, coreRadius: 0.68, baseAlpha: 0.27 },
}

const LAMP_BEAM_VS = `
  attribute vec3 aPos;
  attribute vec3 aNormal;
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aFrac;
  uniform mat4 uProjection;
  uniform mat4 uView;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vFrac;
  varying float vFogDepth;
  void main() {
    vec4 wp = vec4(aPos, 1.0);
    vec4 vp = uView * wp;
    gl_Position = uProjection * vp;
    vWorldPos = wp.xyz;
    vNormal = aNormal;
    vColor = aColor;
    vAlpha = aAlpha;
    vFrac = aFrac;
    vFogDepth = -vp.z;
  }
`

const LAMP_BEAM_FS = `
  precision mediump float;
  uniform vec3 uCameraPos;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uRainAmount;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vFrac;
  varying float vFogDepth;
  void main() {
    float fogFactor = clamp((uFogFar - vFogDepth) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
    float wormDark = 1.0;
    if (uBlackoutCount > 0) {
      for (int i = 0; i < 4; i++) {
        if (i >= uBlackoutCount) break;
        vec4 bz = uBlackoutZones[i];
        vec3 dVec = vWorldPos - bz.xyz;
        float dSq = dot(dVec, dVec);
        if (dSq < bz.w * bz.w) {
          float zf = smoothstep(bz.w * 0.52, bz.w, sqrt(dSq));
          wormDark = min(wormDark, zf);
        }
      }
    }
    if (vFrac < 0.0) {
      float r = clamp(length(vNormal.xy), 0.0, 1.0);
      if (r >= 1.0) discard;
      float glow = vFrac < -1.5
        ? pow(max(0.0001, 1.0 - r), 3.2)
        : pow(max(0.0001, 1.0 - r), 1.85);
      float hazeBoost = mix(1.0, 1.45, clamp(uRainAmount, 0.0, 1.0));
      float alpha = vAlpha * glow * fogFactor * wormDark * hazeBoost;
      if (alpha < 0.002) discard;
      gl_FragColor = vec4(vColor * alpha, alpha);
      return;
    }
    vec3 N = normalize(vNormal);
    vec3 V = normalize(uCameraPos - vWorldPos);
    float edgeSoft = pow(max(0.0001, abs(dot(N, V))), 1.75);
    float topFade = smoothstep(0.0, 0.07, vFrac);
    float bottomFade = pow(max(0.0001, 1.0 - vFrac), 1.55);
    float hazeBoost = mix(1.0, 1.75, clamp(uRainAmount, 0.0, 1.0));
    float alpha = vAlpha * edgeSoft * topFade * bottomFade * fogFactor * wormDark * hazeBoost;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(vColor * alpha, alpha);
  }
`

export class BlockEntityRenderer {
  constructor(gl, atlas) {
    this.gl = gl
    this.atlas = atlas
    this.assetsByBlockId = new Map()
    this.states = new Map()
    this._lastWorld = null
    this._lastElapsedTime = null
    this._frameCounter = 0
    this._animLayerScratch = [{ anim: null, time: 0, weight: 1.0 }]

    this.modelMatrix = mat4.create()
    this._boneMat = mat4.create()
    this._facingMats = [0, 1, 2, 3].map((f) => {
      const m = mat4.create()
      mat4.rotateY(m, m, -f * (Math.PI * 0.5))
      return m
    })
    this._posScratch = [0, 0, 0]
    this._visibleChunkScratch = []
    this._blackoutUniformData = new Float32Array(16)
    this._assetEpoch = 0
    this._texOrderMap = new Map()
    this._nextTexOrder = 1
    this._vboOrderMap = new Map()
    this._nextVboOrder = 1
    this._dynQueue = []
    this._dynPool = []
    this._dynUsed = 0
    this._batchBucketsScratch = new Map()

    this._doorBadgeQueue = []
    this._doorBadgePool = []
    this._doorBadgeUsedPool = 0
    this._carQueue = []
    this._carAssets = null
    this._carProgram = null
    this._carLocs = null
    this._stovePanProgram = null
    this._stovePanLocs = null
    this._stovePanVbo = null
    this._stovePanEbo = null
    this._stovePanVboCapBytes = 0
    this._stovePanEboCapBytes = 0
    this._stovePanVerts = null
    this._stovePanIdx = null
    this._stoveItemVerts = null
    this._stoveItemIdx = null
    this._stoveCellScratch = createLightCellRecord()
    this._stoveCellAboveScratch = createLightCellRecord()
    this._badgeMatScratch = mat4.create()
    this._badgeCornerScratch = vec3.create()
    this._badgeNormalScratch = vec3.create()
    this._badgeVertScratch = new Float32Array(256 * 4 * BADGE_VERT_FLOATS)
    this._badgeIdxScratch = new Uint32Array(256 * 6)
    this._badgeVbo = gl.createBuffer()
    this._badgeEbo = gl.createBuffer()
    this._badgeVboCapBytes = this._badgeVertScratch.byteLength
    this._badgeEboCapBytes = this._badgeIdxScratch.byteLength
    gl.bindBuffer(gl.ARRAY_BUFFER, this._badgeVbo)
    gl.bufferData(gl.ARRAY_BUFFER, this._badgeVboCapBytes, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._badgeEbo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._badgeEboCapBytes, gl.DYNAMIC_DRAW)

    this.program = createProgram(gl, BLOCK_ENTITY_VS, BLOCK_ENTITY_FS)
    this.aPos = gl.getAttribLocation(this.program, 'aPosition')
    this.aUV = gl.getAttribLocation(this.program, 'aUV')
    this.aNormal = gl.getAttribLocation(this.program, 'aNormal')
    this.aEmissive = gl.getAttribLocation(this.program, 'aEmissive')
    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uView = gl.getUniformLocation(this.program, 'uView')
    this.uModel = gl.getUniformLocation(this.program, 'uModel')
    this.uTex = gl.getUniformLocation(this.program, 'uTex')
    this.uAmbientColor = gl.getUniformLocation(this.program, 'uAmbientColor')
    this.uSkyColor = gl.getUniformLocation(this.program, 'uSkyColor')
    this.uSkyLight0 = gl.getUniformLocation(this.program, 'uSkyLight0')
    this.uSkyLight1 = gl.getUniformLocation(this.program, 'uSkyLight1')
    this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
    this.uFogNear = gl.getUniformLocation(this.program, 'uFogNear')
    this.uFogFar = gl.getUniformLocation(this.program, 'uFogFar')
    this.uPosterize = gl.getUniformLocation(this.program, 'uPosterize')
    this.uDynamicMode = gl.getUniformLocation(this.program, 'uDynamicMode')
    this.uTime = gl.getUniformLocation(this.program, 'uTime')
    this.uFlashlightPos = gl.getUniformLocation(this.program, 'uFlashlightPos')
    this.uFlashlightDir = gl.getUniformLocation(this.program, 'uFlashlightDir')
    this.uFlashlightOn = gl.getUniformLocation(this.program, 'uFlashlightOn')
    this.uLightsOut = gl.getUniformLocation(this.program, 'uLightsOut')
    this.uFranticFlash = gl.getUniformLocation(this.program, 'uFranticFlash')
    this.uBlackoutZones = gl.getUniformLocation(this.program, 'uBlackoutZones')
    this.uBlackoutCount = gl.getUniformLocation(this.program, 'uBlackoutCount')
    this.uEntityOrigin = gl.getUniformLocation(this.program, 'uEntityOrigin')
    this.uCell1Axis = gl.getUniformLocation(this.program, 'uCell1Axis')
    this.uCell1Threshold = gl.getUniformLocation(this.program, 'uCell1Threshold')
    this.uCell0Origin = gl.getUniformLocation(this.program, 'uCell0Origin')
    this.uCell1Origin = gl.getUniformLocation(this.program, 'uCell1Origin')
    this.uCell0OpNeg = gl.getUniformLocation(this.program, 'uCell0OpNeg')
    this.uCell0OpPos = gl.getUniformLocation(this.program, 'uCell0OpPos')
    this.uCell1OpNeg = gl.getUniformLocation(this.program, 'uCell1OpNeg')
    this.uCell1OpPos = gl.getUniformLocation(this.program, 'uCell1OpPos')
    this.uStaticLight0 = gl.getUniformLocation(this.program, 'uStaticLight0')
    this.uStaticFlashLight0 = gl.getUniformLocation(this.program, 'uStaticFlashLight0')
    this.uLight0A = gl.getUniformLocation(this.program, 'uLight0A')
    this.uLight0AColor = gl.getUniformLocation(this.program, 'uLight0AColor')
    this.uLight0B = gl.getUniformLocation(this.program, 'uLight0B')
    this.uLight0BColor = gl.getUniformLocation(this.program, 'uLight0BColor')
    this.uStaticLight1 = gl.getUniformLocation(this.program, 'uStaticLight1')
    this.uStaticFlashLight1 = gl.getUniformLocation(this.program, 'uStaticFlashLight1')
    this.uLight1A = gl.getUniformLocation(this.program, 'uLight1A')
    this.uLight1AColor = gl.getUniformLocation(this.program, 'uLight1AColor')
    this.uLight1B = gl.getUniformLocation(this.program, 'uLight1B')
    this.uLight1BColor = gl.getUniformLocation(this.program, 'uLight1BColor')
    this.uEmitParams = gl.getUniformLocation(this.program, 'uEmitParams')

    this._badgeProgram = createProgram(gl, DOOR_BADGE_VS, DOOR_BADGE_FS)
    this._bPos = gl.getAttribLocation(this._badgeProgram, 'aPosition')
    this._bUV = gl.getAttribLocation(this._badgeProgram, 'aUV')
    this._bShade = gl.getAttribLocation(this._badgeProgram, 'aShade')
    this._bStaticLight = gl.getAttribLocation(this._badgeProgram, 'aStaticLight')
    this._bStaticFlashLight = gl.getAttribLocation(this._badgeProgram, 'aStaticFlashLight')
    this._bLight0 = gl.getAttribLocation(this._badgeProgram, 'aLight0')
    this._bLight0Color = gl.getAttribLocation(this._badgeProgram, 'aLight0Color')
    this._bLight1 = gl.getAttribLocation(this._badgeProgram, 'aLight1')
    this._bLight1Color = gl.getAttribLocation(this._badgeProgram, 'aLight1Color')
    this._bSkyLight = gl.getAttribLocation(this._badgeProgram, 'aSkyLight')
    this._buProjection = gl.getUniformLocation(this._badgeProgram, 'uProjection')
    this._buView = gl.getUniformLocation(this._badgeProgram, 'uView')
    this._buTex = gl.getUniformLocation(this._badgeProgram, 'uTex')
    this._buAmbientColor = gl.getUniformLocation(this._badgeProgram, 'uAmbientColor')
    this._buSkyColor = gl.getUniformLocation(this._badgeProgram, 'uSkyColor')
    this._buFogColor = gl.getUniformLocation(this._badgeProgram, 'uFogColor')
    this._buFogNear = gl.getUniformLocation(this._badgeProgram, 'uFogNear')
    this._buFogFar = gl.getUniformLocation(this._badgeProgram, 'uFogFar')
    this._buPosterize = gl.getUniformLocation(this._badgeProgram, 'uPosterize')
    this._buTime = gl.getUniformLocation(this._badgeProgram, 'uTime')
    this._buFlashlightPos = gl.getUniformLocation(this._badgeProgram, 'uFlashlightPos')
    this._buFlashlightDir = gl.getUniformLocation(this._badgeProgram, 'uFlashlightDir')
    this._buFlashlightOn = gl.getUniformLocation(this._badgeProgram, 'uFlashlightOn')
    this._buLightsOut = gl.getUniformLocation(this._badgeProgram, 'uLightsOut')
    this._buFranticFlash = gl.getUniformLocation(this._badgeProgram, 'uFranticFlash')
    this._buBlackoutZones = gl.getUniformLocation(this._badgeProgram, 'uBlackoutZones')
    this._buBlackoutCount = gl.getUniformLocation(this._badgeProgram, 'uBlackoutCount')

    this._vaoExt = gl.getExtension?.('OES_vertex_array_object') || null
    this._batchProgram = createProgram(gl, BE_BATCH_VS, BE_BATCH_FS_OPAQUE)
    this._batchCutoutProgram = createProgram(gl, BE_BATCH_VS, BE_BATCH_FS_CUTOUT)
    this._batchOpaqueLocs = this._getBatchLocs(gl, this._batchProgram)
    this._batchCutoutLocs = this._getBatchLocs(gl, this._batchCutoutProgram)
    this._batchAttribsMatch = this._doBatchAttribsMatch(this._batchOpaqueLocs, this._batchCutoutLocs)
    // Keep legacy shorthand pointing at opaque locs for clarity
    this._bpPos = this._batchOpaqueLocs.aPos
  }

  _getBatchLocs(gl, prog) {
    return {
      aPos: gl.getAttribLocation(prog, 'aPosition'),
      aUV: gl.getAttribLocation(prog, 'aUV'),
      aShade: gl.getAttribLocation(prog, 'aShade'),
      aAo: gl.getAttribLocation(prog, 'aAo'),
      aEmissive: gl.getAttribLocation(prog, 'aEmissive'),
      aEmitParams: gl.getAttribLocation(prog, 'aEmitParams'),
      aStaticLight: gl.getAttribLocation(prog, 'aStaticLight'),
      aStaticFlashLight: gl.getAttribLocation(prog, 'aStaticFlashLight'),
      aLight0: gl.getAttribLocation(prog, 'aLight0'),
      aLight0Color: gl.getAttribLocation(prog, 'aLight0Color'),
      aLight1: gl.getAttribLocation(prog, 'aLight1'),
      aLight1Color: gl.getAttribLocation(prog, 'aLight1Color'),
      aSkyLight: gl.getAttribLocation(prog, 'aSkyLight'),
      uProjection: gl.getUniformLocation(prog, 'uProjection'),
      uView: gl.getUniformLocation(prog, 'uView'),
      uTex: gl.getUniformLocation(prog, 'uTex'),
      uAmbientColor: gl.getUniformLocation(prog, 'uAmbientColor'),
      uSkyColor: gl.getUniformLocation(prog, 'uSkyColor'),
      uFogColor: gl.getUniformLocation(prog, 'uFogColor'),
      uFogFar: gl.getUniformLocation(prog, 'uFogFar'),
      uFogInvSpan: gl.getUniformLocation(prog, 'uFogInvSpan'),
      uPosterize: gl.getUniformLocation(prog, 'uPosterize'),
      uDynamicMode: gl.getUniformLocation(prog, 'uDynamicMode'),
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uFlashlightPos: gl.getUniformLocation(prog, 'uFlashlightPos'),
      uFlashlightDir: gl.getUniformLocation(prog, 'uFlashlightDir'),
      uFlashlightOn: gl.getUniformLocation(prog, 'uFlashlightOn'),
      uLightsOut: gl.getUniformLocation(prog, 'uLightsOut'),
      uFranticFlash: gl.getUniformLocation(prog, 'uFranticFlash'),
      uBlackoutZones: gl.getUniformLocation(prog, 'uBlackoutZones'),
      uBlackoutCount: gl.getUniformLocation(prog, 'uBlackoutCount'),
    }
  }

  _doBatchAttribsMatch(a, b) {
    return (
      a.aPos === b.aPos &&
      a.aUV === b.aUV &&
      a.aShade === b.aShade &&
      a.aAo === b.aAo &&
      a.aEmissive === b.aEmissive &&
      a.aEmitParams === b.aEmitParams &&
      a.aStaticLight === b.aStaticLight &&
      a.aStaticFlashLight === b.aStaticFlashLight &&
      a.aLight0 === b.aLight0 &&
      a.aLight0Color === b.aLight0Color &&
      a.aLight1 === b.aLight1 &&
      a.aLight1Color === b.aLight1Color &&
      a.aSkyLight === b.aSkyLight
    )
  }

  _enableBatchAttribs(gl, locs) {
    gl.enableVertexAttribArray(locs.aPos)
    gl.enableVertexAttribArray(locs.aUV)
    gl.enableVertexAttribArray(locs.aShade)
    gl.enableVertexAttribArray(locs.aAo)
    gl.enableVertexAttribArray(locs.aEmissive)
    gl.enableVertexAttribArray(locs.aEmitParams)
    gl.enableVertexAttribArray(locs.aStaticLight)
    gl.enableVertexAttribArray(locs.aStaticFlashLight)
    gl.enableVertexAttribArray(locs.aLight0)
    gl.enableVertexAttribArray(locs.aLight0Color)
    gl.enableVertexAttribArray(locs.aLight1)
    gl.enableVertexAttribArray(locs.aLight1Color)
    gl.enableVertexAttribArray(locs.aSkyLight)
  }

  _disableBatchAttribs(gl, locs) {
    gl.disableVertexAttribArray(locs.aPos)
    gl.disableVertexAttribArray(locs.aUV)
    gl.disableVertexAttribArray(locs.aShade)
    gl.disableVertexAttribArray(locs.aAo)
    gl.disableVertexAttribArray(locs.aEmissive)
    gl.disableVertexAttribArray(locs.aEmitParams)
    gl.disableVertexAttribArray(locs.aStaticLight)
    gl.disableVertexAttribArray(locs.aStaticFlashLight)
    gl.disableVertexAttribArray(locs.aLight0)
    gl.disableVertexAttribArray(locs.aLight0Color)
    gl.disableVertexAttribArray(locs.aLight1)
    gl.disableVertexAttribArray(locs.aLight1Color)
    gl.disableVertexAttribArray(locs.aSkyLight)
  }

  _pointerBatchAttribs(gl, locs, batchStride) {
    gl.vertexAttribPointer(locs.aPos, 3, gl.FLOAT, false, batchStride, 0)
    gl.vertexAttribPointer(locs.aUV, 2, gl.FLOAT, false, batchStride, 12)
    gl.vertexAttribPointer(locs.aShade, 1, gl.FLOAT, false, batchStride, 20)
    gl.vertexAttribPointer(locs.aAo, 1, gl.FLOAT, false, batchStride, 24)
    gl.vertexAttribPointer(locs.aEmissive, 1, gl.FLOAT, false, batchStride, 28)
    gl.vertexAttribPointer(locs.aEmitParams, 3, gl.FLOAT, false, batchStride, 32)
    gl.vertexAttribPointer(locs.aStaticLight, 3, gl.FLOAT, false, batchStride, 44)
    gl.vertexAttribPointer(locs.aStaticFlashLight, 3, gl.FLOAT, false, batchStride, 56)
    gl.vertexAttribPointer(locs.aLight0, 2, gl.FLOAT, false, batchStride, 68)
    gl.vertexAttribPointer(locs.aLight0Color, 3, gl.FLOAT, false, batchStride, 76)
    gl.vertexAttribPointer(locs.aLight1, 2, gl.FLOAT, false, batchStride, 88)
    gl.vertexAttribPointer(locs.aLight1Color, 3, gl.FLOAT, false, batchStride, 96)
    gl.vertexAttribPointer(locs.aSkyLight, 1, gl.FLOAT, false, batchStride, 108)
  }

  _buildModelBuffers(rawGeo, blockWholeEmissive) {
    const rig = parseBlockbenchModel(rawGeo, { u0: 0, v0: 0, u1: 1, v1: 1 }, {
      bedrock: false,
      encodeEmissive: true,
    })
    const identityRoot = mat4.create()
    evaluateRigPose(rig, identityRoot, [])

    let hasTaggedEmissive = false
    for (let bi = 0; bi < rig.boneList.length && !hasTaggedEmissive; bi++) {
      const srcV = rig.boneList[bi].vertices
      for (let vi = 5; vi < srcV.length; vi += 6) {
        if (srcV[vi] < 0) {
          hasTaggedEmissive = true
          break
        }
      }
    }
    const wholeEmissive = !hasTaggedEmissive && blockWholeEmissive

    const boneBufferByName = new Map()
    const gl = this.gl
    const boneBuffers = []
    let totalMergedVertFloats = 0
    let totalMergedIndices = 0

    for (const bone of rig.boneList) {
      if (bone.indices.length === 0) continue
      const srcV = bone.vertices
      const vCount = (srcV.length / 6) | 0
      const gpuVerts = new Float32Array(vCount * 9)

      for (let qBase = 0; qBase < vCount; qBase += 4) {
        const i0 = qBase * 6
        const i1 = (qBase + 1) * 6
        const i2 = (qBase + 2) * 6
        const e1x = srcV[i1] - srcV[i0]
        const e1y = srcV[i1 + 1] - srcV[i0 + 1]
        const e1z = srcV[i1 + 2] - srcV[i0 + 2]
        const e2x = srcV[i2] - srcV[i0]
        const e2y = srcV[i2 + 1] - srcV[i0 + 1]
        const e2z = srcV[i2 + 2] - srcV[i0 + 2]
        let nx = e1y * e2z - e1z * e2y
        let ny = e1z * e2x - e1x * e2z
        let nz = e1x * e2y - e1y * e2x
        const nLen = Math.hypot(nx, ny, nz)
        if (nLen > 1e-6) {
          nx /= nLen
          ny /= nLen
          nz /= nLen
        } else {
          nx = 0
          ny = 1
          nz = 0
        }

        const qEnd = Math.min(vCount, qBase + 4)
        for (let vi = qBase; vi < qEnd; vi++) {
          const sOff = vi * 6
          const dOff = vi * 9
          gpuVerts[dOff] = srcV[sOff]
          gpuVerts[dOff + 1] = srcV[sOff + 1]
          gpuVerts[dOff + 2] = srcV[sOff + 2]
          gpuVerts[dOff + 3] = srcV[sOff + 3]
          gpuVerts[dOff + 4] = srcV[sOff + 4]
          gpuVerts[dOff + 5] = nx
          gpuVerts[dOff + 6] = ny
          gpuVerts[dOff + 7] = nz
          gpuVerts[dOff + 8] = (hasTaggedEmissive ? srcV[sOff + 5] < 0 : wholeEmissive) ? 1.0 : 0.0
        }
      }

      const { vbo, ebo, indexCount } = createIndexedMesh(gl, gpuVerts, bone.indices)
      const bb = { bone, gpuVerts, vbo, ebo, indexCount, localWorld: mat4.clone(bone.worldMatrix) }
      boneBuffers.push(bb)
      boneBufferByName.set(bone.name, bb)
      totalMergedVertFloats += gpuVerts.length
      totalMergedIndices += bone.indices.length
    }

    // Bake resting bind-pose bone hierarchy into 1 combined VBO/EBO so static entities & closed doors draw in 1 GL call
    let staticMerged = null
    if (totalMergedIndices > 0 && boneBuffers.length > 0) {
      const mergedVerts = new Float32Array(totalMergedVertFloats)
      const mergedIndices = new Uint32Array(totalMergedIndices)
      const tmpV = vec3.create()
      let vWrite = 0
      let iWrite = 0
      let vBase = 0

      for (let b = 0; b < boneBuffers.length; b++) {
        const bb = boneBuffers[b]
        const srcV = bb.gpuVerts
        const srcI = bb.bone.indices
        const lw = bb.localWorld
        const vCount = (srcV.length / 9) | 0

        for (let vi = 0; vi < vCount; vi++) {
          const sOff = vi * 9
          vec3.set(tmpV, srcV[sOff], srcV[sOff + 1], srcV[sOff + 2])
          vec3.transformMat4(tmpV, tmpV, lw)
          mergedVerts[vWrite++] = tmpV[0]
          mergedVerts[vWrite++] = tmpV[1]
          mergedVerts[vWrite++] = tmpV[2]
          mergedVerts[vWrite++] = srcV[sOff + 3]
          mergedVerts[vWrite++] = srcV[sOff + 4]

          const lx = srcV[sOff + 5]
          const ly = srcV[sOff + 6]
          const lz = srcV[sOff + 7]
          let wnx = lw[0] * lx + lw[4] * ly + lw[8] * lz
          let wny = lw[1] * lx + lw[5] * ly + lw[9] * lz
          let wnz = lw[2] * lx + lw[6] * ly + lw[10] * lz
          const wnLen = Math.hypot(wnx, wny, wnz) || 1
          mergedVerts[vWrite++] = wnx / wnLen
          mergedVerts[vWrite++] = wny / wnLen
          mergedVerts[vWrite++] = wnz / wnLen
          mergedVerts[vWrite++] = srcV[sOff + 8]
        }

        for (let ii = 0; ii < srcI.length; ii++) {
          mergedIndices[iWrite++] = srcI[ii] + vBase
        }
        vBase += vCount
      }

      staticMerged = createIndexedMesh(gl, mergedVerts, mergedIndices)
      staticMerged.srcVerts = mergedVerts
      staticMerged.srcIndices = mergedIndices
    }

    return { rig, boneBuffers, boneBufferByName, staticMerged }
  }

  getBlockAssets(def) {
    if (!def) return null
    if (this.assetsByBlockId.has(def.numericId)) {
      return this.assetsByBlockId.get(def.numericId)
    }

    const rawGeo = def.model ? loadBlockModel(def.model) : null
    if (!rawGeo) {
      this.assetsByBlockId.set(def.numericId, null)
      return null
    }

    const texEntry = this.atlas.loadEntityTexture(def.entityTexture || `${def.id}.png`)
    const offTexEntry = def.offEntityTexture ? this.atlas.loadEntityTexture(def.offEntityTexture) : null
    const variantTexEntries = Array.isArray(def.entityTextures) && def.entityTextures.length > 0
      ? def.entityTextures.map((texName) => this.atlas.loadEntityTexture(texName))
      : null
    const variantTextures = variantTexEntries ? variantTexEntries.map((e) => e.texture) : null
    const offVariantTexEntries = Array.isArray(def.offEntityTextures) && def.offEntityTextures.length > 0
      ? def.offEntityTextures.map((texName) => this.atlas.loadEntityTexture(texName))
      : null
    const offVariantTextures = offVariantTexEntries ? offVariantTexEntries.map((e) => e.texture) : null
    const wholeEmissive = Boolean(def.emissive || def.forceFullLight)
    const primary = this._buildModelBuffers(rawGeo, wholeEmissive)

    let doubleAssets = null
    if (def.doubleModel) {
      const rawDoubleGeo = loadBlockModel(def.doubleModel)
      if (rawDoubleGeo) {
        doubleAssets = this._buildModelBuffers(rawDoubleGeo, wholeEmissive)
      }
    }
    const doubleTexEntry = def.doubleEntityTexture
      ? this.atlas.loadEntityTexture(def.doubleEntityTexture)
      : texEntry
    const doubleTexture = doubleTexEntry.texture

    let openAnim = null
    let closeAnim = null
    let idleAnim = null
    if (def.animation) {
      const rawAnim = loadAnimationFileOrDefault(def.animation, null)
      if (rawAnim) {
        const parsedAnims = parseBlockbenchAnimations(rawAnim)
        openAnim = parsedAnims.get(`animation.${def.id}.open`) || parsedAnims.get('open') || null
        closeAnim = parsedAnims.get(`animation.${def.id}.close`) || parsedAnims.get('close') || null
        idleAnim =
          parsedAnims.get(`animation.${def.id}.idle`) ||
          parsedAnims.get('idle') ||
          parsedAnims.get(`animation.${def.id}.sway`) ||
          null
        if (!openAnim || !closeAnim || !idleAnim) {
          for (const [k, v] of parsedAnims.entries()) {
            if (!openAnim && k.endsWith('.open')) openAnim = v
            if (!closeAnim && k.endsWith('.close')) closeAnim = v
            if (!idleAnim && (k.endsWith('.idle') || k.endsWith('.sway'))) idleAnim = v
          }
        }
      }
    }

    let badge = null
    if (def.doorBadge && def.doorBadge.glyphTexture) {
      const cfg = def.doorBadge
      const glyphTexEntry = this.atlas.loadEntityTexture(cfg.glyphTexture)
      const glyphChars = String(cfg.glyphChars || '0123456789')
      const charColMap = new Map()
      for (let ci = 0; ci < glyphChars.length; ci++) {
        charColMap.set(glyphChars[ci], ci)
      }
      const glyphCols = Math.max(1, Number(cfg.glyphCols) || glyphChars.length || 10)
      const digitWidth = Number(cfg.digitWidth) || 0.088
      const digitHeight = Number(cfg.digitHeight) || 0.165
      const digitGap = Number.isFinite(Number(cfg.digitGap)) ? Number(cfg.digitGap) : 0.012
      const charGlyphs = new Map()

      const texW = glyphTexEntry.width || 0
      const texH = glyphTexEntry.height || 0
      const px = glyphTexEntry.pixels
      if (px && texW >= glyphCols && texH >= 1 && px.length >= texW * texH * 4) {
        const cellW = texW / glyphCols
        const colBounds = new Array(glyphCols)
        let globalMinY = texH
        let globalMaxY = -1
        let maxGlyphPxW = 1

        for (let ci = 0; ci < glyphCols; ci++) {
          const xStart = Math.floor(ci * cellW)
          const xEnd = Math.min(texW - 1, Math.floor((ci + 1) * cellW) - 1)
          let minX = texW
          let maxX = -1
          for (let y = 0; y < texH; y++) {
            const rowOff = y * texW
            for (let x = xStart; x <= xEnd; x++) {
              if (px[(rowOff + x) * 4 + 3] >= 26) {
                if (x < minX) minX = x
                if (x > maxX) maxX = x
                if (y < globalMinY) globalMinY = y
                if (y > globalMaxY) globalMaxY = y
              }
            }
          }
          colBounds[ci] = { minX, maxX }
          if (maxX >= minX) {
            const gw = maxX - minX + 1
            if (gw > maxGlyphPxW) maxGlyphPxW = gw
          }
        }

        const v0 = globalMaxY >= globalMinY ? (globalMinY + 0.05) / texH : 0.02
        const v1 = globalMaxY >= globalMinY ? (globalMaxY + 1 - 0.05) / texH : 0.98
        for (let ci = 0; ci < glyphChars.length; ci++) {
          const bnd = ci < glyphCols ? colBounds[ci] : null
          if (bnd && bnd.maxX >= bnd.minX) {
            const pxW = bnd.maxX - bnd.minX + 1
            charGlyphs.set(glyphChars[ci], {
              u0: (bnd.minX + 0.05) / texW,
              u1: (bnd.maxX + 1 - 0.05) / texW,
              v0,
              v1,
              width: (pxW / maxGlyphPxW) * digitWidth,
            })
          } else {
            charGlyphs.set(glyphChars[ci], {
              u0: (ci + 0.02) / glyphCols,
              u1: (ci + 0.98) / glyphCols,
              v0: 0.02,
              v1: 0.98,
              width: digitWidth * 0.6,
            })
          }
        }
      } else {
        for (let ci = 0; ci < glyphChars.length; ci++) {
          charGlyphs.set(glyphChars[ci], {
            u0: (ci + 0.02) / glyphCols,
            u1: (ci + 0.98) / glyphCols,
            v0: 0.02,
            v1: 0.98,
            width: digitWidth,
          })
        }
      }

      const minNumber = Math.max(0, Math.floor(Number(cfg.minNumber) ?? 1))
      const maxNumber = Math.max(minNumber, Math.floor(Number(cfg.maxNumber) ?? 999))
      const maxDist = Math.max(8, Number(cfg.maxDistance) || 36)
      badge = {
        texture: glyphTexEntry.texture,
        glyphCols,
        charColMap,
        charGlyphs,
        minNumber,
        maxNumber,
        boneName: String(cfg.bone || 'door_panel'),
        centerX: Number(cfg.centerX) || 0,
        centerY: Number.isFinite(Number(cfg.centerY)) ? Number(cfg.centerY) : 1.41,
        zOffset: Number.isFinite(Number(cfg.zOffset)) ? Number(cfg.zOffset) : 0.0655,
        digitWidth,
        digitHeight,
        digitGap,
        maxDistSq: maxDist * maxDist,
      }
    }

    let hasCutoutAlpha = false
    if (primary.staticMerged?.srcVerts) {
      hasCutoutAlpha = doesMeshHaveCutoutAlpha(primary.staticMerged.srcVerts, 9, 3, texEntry)
      if (!hasCutoutAlpha && variantTexEntries) {
        for (let vi = 0; vi < variantTexEntries.length; vi++) {
          if (doesMeshHaveCutoutAlpha(primary.staticMerged.srcVerts, 9, 3, variantTexEntries[vi])) {
            hasCutoutAlpha = true
            break
          }
        }
      }
    }
    if (!hasCutoutAlpha && doubleAssets?.staticMerged?.srcVerts && doubleTexEntry) {
      hasCutoutAlpha = doesMeshHaveCutoutAlpha(doubleAssets.staticMerged.srcVerts, 9, 3, doubleTexEntry)
    }

    const entry = {
      rig: primary.rig,
      boneBuffers: primary.boneBuffers,
      boneBufferByName: primary.boneBufferByName,
      staticMerged: primary.staticMerged,
      doubleRig: doubleAssets?.rig || null,
      doubleBoneBuffers: doubleAssets?.boneBuffers || null,
      doubleBoneBufferByName: doubleAssets?.boneBufferByName || null,
      doubleStaticMerged: doubleAssets?.staticMerged || null,
      doubleTexture,
      texture: texEntry.texture,
      offTexture: offTexEntry ? offTexEntry.texture : null,
      variantTextures,
      offVariantTextures,
      openAnim,
      closeAnim,
      idleAnim,
      hasStateAnimations: Boolean(openAnim || closeAnim),
      hasAnimations: Boolean(openAnim || closeAnim || idleAnim),
      hasCutoutAlpha,
      badge,
    }
    this.assetsByBlockId.set(def.numericId, entry)
    return entry
  }

  _getDoorBadgeText(worldSeed, be, badge) {
    const seedInt = Number(worldSeed) | 0
    if (
      be._doorBadgeText !== undefined &&
      be._doorBadgeSeed === seedInt &&
      be._doorBadgeMin === badge.minNumber &&
      be._doorBadgeMax === badge.maxNumber
    ) {
      return be._doorBadgeText
    }
    const text = String(Registry.computeDoorBadgeNumber(seedInt, be.x, be.z, badge.minNumber, badge.maxNumber))
    be._doorBadgeText = text
    be._doorBadgeSeed = seedInt
    be._doorBadgeMin = badge.minNumber
    be._doorBadgeMax = badge.maxNumber
    return text
  }

  _syncEntityState(be, assets, dt, isChunkInitialSync = false) {
    if (!assets?.hasAnimations) return null
    const key = blockEntityStateKey(be.x, be.y, be.z)
    const nowOpen = (be.meta & 4) !== 0
    let st = this.states.get(key)

    const openAnim = assets.openAnim
    const closeAnim = assets.closeAnim
    const openLen = openAnim?.length || 0.35
    const closeLen = closeAnim?.length || 0.35

    // Closed resting doors don't need state map allocations until actually opened
    if (!st || st.blockId !== be.blockId) {
      if (!nowOpen) {
        if (st) this.states.delete(key)
        return null
      }
      st = {
        blockId: be.blockId,
        isOpen: true,
        animMode: openAnim ? 'open' : null,
        animTime: openAnim ? (isChunkInitialSync ? openLen : 0) : 0,
        lastSeenFrame: this._frameCounter,
      }
      this.states.set(key, st)
      return st
    }

    if (nowOpen !== st.isOpen) {
      if (nowOpen) {
        const progress = st.animMode === 'close' && closeLen > 1e-4
          ? Math.max(0, 1 - st.animTime / closeLen)
          : 0
        st.animMode = openAnim ? 'open' : null
        st.animTime = progress * openLen
      } else {
        const progress = st.animMode === 'open' && openLen > 1e-4
          ? Math.min(1, st.animTime / openLen)
          : 1
        st.animMode = closeAnim ? 'close' : null
        st.animTime = (1 - progress) * closeLen
        if (!st.animMode) {
          this.states.delete(key)
          return null
        }
      }
      st.isOpen = nowOpen
    } else if (dt > 0 && st.lastSeenFrame !== this._frameCounter) {
      if (st.animMode === 'open') {
        st.animTime = Math.min(openLen, st.animTime + dt)
      } else if (st.animMode === 'close') {
        st.animTime += dt
        if (st.animTime >= closeLen) {
          this.states.delete(key)
          return null
        }
      }
    }

    st.lastSeenFrame = this._frameCounter
    return st
  }

  clearStates() {
    this.states.clear()
    this._lastWorld = null
    this._lastElapsedTime = null
  }

  clearAssetCaches() {
    const gl = this.gl
    if (gl) {
      for (const entry of this.assetsByBlockId.values()) {
        if (!entry) continue
        if (entry.staticMerged) {
          if (entry.staticMerged.vbo) gl.deleteBuffer(entry.staticMerged.vbo)
          if (entry.staticMerged.ebo) gl.deleteBuffer(entry.staticMerged.ebo)
        }
        if (entry.doubleStaticMerged) {
          if (entry.doubleStaticMerged.vbo) gl.deleteBuffer(entry.doubleStaticMerged.vbo)
          if (entry.doubleStaticMerged.ebo) gl.deleteBuffer(entry.doubleStaticMerged.ebo)
        }
        if (entry.boneBuffers) {
          for (const bb of entry.boneBuffers) {
            if (!bb) continue
            if (bb.vbo) gl.deleteBuffer(bb.vbo)
            if (bb.ebo) gl.deleteBuffer(bb.ebo)
          }
        }
        if (entry.doubleBoneBuffers) {
          for (const bb of entry.doubleBoneBuffers) {
            if (!bb) continue
            if (bb.vbo) gl.deleteBuffer(bb.vbo)
            if (bb.ebo) gl.deleteBuffer(bb.ebo)
          }
        }
      }
    }
    this._doorBadgeQueue.length = 0
    this._doorBadgePool.length = 0
    this._dynQueue.length = 0
    this._dynPool.length = 0
    this._texOrderMap.clear()
    this._nextTexOrder = 1
    this._vboOrderMap.clear()
    this._nextVboOrder = 1
    this._assetEpoch++
    this.assetsByBlockId.clear()
    this.clearStates()
  }

  dispose() {
    this.clearAssetCaches()
    const gl = this.gl
    if (gl) {
      if (this.program) {
        gl.deleteProgram(this.program)
        this.program = null
      }
      if (this._badgeProgram) {
        gl.deleteProgram(this._badgeProgram)
        this._badgeProgram = null
      }
      if (this._batchProgram) {
        gl.deleteProgram(this._batchProgram)
        this._batchProgram = null
      }
      if (this._batchCutoutProgram) {
        gl.deleteProgram(this._batchCutoutProgram)
        this._batchCutoutProgram = null
      }
      if (this._badgeVbo) {
        gl.deleteBuffer(this._badgeVbo)
        this._badgeVbo = null
      }
      if (this._badgeEbo) {
        gl.deleteBuffer(this._badgeEbo)
        this._badgeEbo = null
      }
      if (this._lampBeamProgram) {
        gl.deleteProgram(this._lampBeamProgram)
        this._lampBeamProgram = null
      }
      if (this._lampBeamVbo) {
        gl.deleteBuffer(this._lampBeamVbo)
        this._lampBeamVbo = null
      }
      if (this._lampBeamEbo) {
        gl.deleteBuffer(this._lampBeamEbo)
        this._lampBeamEbo = null
      }
      if (this._carAssets) {
        if (this._carAssets.vbo) gl.deleteBuffer(this._carAssets.vbo)
        if (this._carAssets.opaqueEbo) gl.deleteBuffer(this._carAssets.opaqueEbo)
        if (this._carAssets.glassEbo) gl.deleteBuffer(this._carAssets.glassEbo)
        this._carAssets = null
      }
      if (this._carProgram) {
        gl.deleteProgram(this._carProgram)
        this._carProgram = null
        this._carLocs = null
      }
    }
  }

  _getBlockCellLighting(world, bx, by, bz, cache) {
    if (by < 0 || by >= CHUNK_HEIGHT) return false
    const chunk = world.getChunk(bx >> 4, bz >> 4)
    if (!chunk) return false
    if (
      cache.lc === chunk.lightCache &&
      cache.lc !== null &&
      cache.bx === bx &&
      cache.by === by &&
      cache.bz === bz
    ) {
      return true
    }
    if (evaluateBlockLightCell(world, bx, by, bz, cache)) {
      cache.bx = bx
      cache.by = by
      cache.bz = bz
      return true
    }
    return Boolean(cache.lc)
  }

  _getTexOrder(tex) {
    let o = this._texOrderMap.get(tex)
    if (o === undefined) {
      o = this._nextTexOrder++
      this._texOrderMap.set(tex, o)
    }
    return o
  }

  _getVboOrder(vbo) {
    let o = this._vboOrderMap.get(vbo)
    if (o === undefined) {
      o = this._nextVboOrder++
      this._vboOrderMap.set(vbo, o)
    }
    return o
  }

  _getSelfPhase(world, be, def) {
    const isForceFullLight = Boolean(def?.forceFullLight)
    const isFlashing = !isForceFullLight && Boolean(def?.flashing)
    const isLightsOutOff = !isForceFullLight && (isFlashing || Boolean(def?.lightsOutOff))
    const isBlockEmissive = isForceFullLight || Boolean(def?.emissive)
    if (!isBlockEmissive && !isLightsOutOff) return -1.0
    if (isFlashing) {
      const gen = world?._flashAnchorGen || 0
      if (be._cachedFlashWorld !== world || be._cachedFlashBlockId !== be.blockId || be._cachedFlashGen !== gen) {
        be._cachedFlashPhase = getConnectedFlashingAnchor(world, be.x, be.y, be.z, be.blockId).phase
        be._cachedFlashWorld = world
        be._cachedFlashBlockId = be.blockId
        be._cachedFlashGen = gen
      }
      return be._cachedFlashPhase
    }
    if (isLightsOutOff) return -0.25
    if (isForceFullLight) return -2.0
    return -1.0
  }

  _computePairedSig(world, list) {
    let sig = 0
    let bit = 1
    for (let i = 0; i < list.length; i++) {
      const be = list[i]
      const def = Registry.getBlock(be.blockId)
      if (!def?.doubleChest) continue
      const paired = (be.meta & 8) === 0 && isDoubleChestPaired(world, be.x, be.y, be.z, be.blockId, be.meta)
      if (paired) sig = (sig + bit) | 0
      bit = (bit * 31) | 0
    }
    return sig
  }

  _buildChunkStaticBatch(world, chunk, list) {
    const gl = this.gl
    const bucketsMap = this._batchBucketsScratch
    bucketsMap.clear()
    const staticBeSet = new Set()
    const dynamicList = []
    const badgeItems = []
    let hasDoubleChest = false
    let pairedSig = 0
    let pairBit = 1

    for (let i = 0; i < list.length; i++) {
      const be = list[i]
      const def = Registry.getBlock(be.blockId)
      if (def?.customMesh === 'classic_car' || def?.customMesh === 'velum_utility_truck' || def?.customMesh === 'mail_truck') {
        dynamicList.push(be)
        continue
      }
      const assets = this.getBlockAssets(def)
      if (!assets || assets.boneBuffers.length === 0) continue

      const isDouble = Boolean(def?.doubleChest)
      if (isDouble) hasDoubleChest = true
      const isPairedDouble = Boolean(
        isDouble &&
        assets.doubleBoneBuffers &&
        (be.meta & 8) === 0 &&
        isDoubleChestPaired(world, be.x, be.y, be.z, be.blockId, be.meta)
      )
      if (isDouble) {
        if (isPairedDouble) pairedSig = (pairedSig + pairBit) | 0
        pairBit = (pairBit * 31) | 0
      }

      if (assets.idleAnim) {
        dynamicList.push(be)
        continue
      }
      if (assets.hasStateAnimations) {
        const key = blockEntityStateKey(be.x, be.y, be.z)
        if ((be.meta & 4) !== 0 || this.states.has(key)) {
          dynamicList.push(be)
          continue
        }
      }

      const activeStaticMerged = isPairedDouble ? assets.doubleStaticMerged : assets.staticMerged
      if (!activeStaticMerged || !activeStaticMerged.srcVerts || activeStaticMerged.srcIndices.length === 0) {
        dynamicList.push(be)
        continue
      }

      let cell0 = be._lc0
      if (!cell0) {
        cell0 = createLightCellRecord()
        be._lc0 = cell0
      }
      this._getBlockCellLighting(world, be.x, be.y, be.z, cell0)

      const isTall = Boolean(def?.placement?.tallTwoBlock || def?.shape === 'door' || def?.shape === 'vending_machine' || def?.shape === 'arcade_machine')
      const isBed = Boolean(def?.placement?.horizontalPair || def?.shape === 'bed')
      let cell1 = cell0
      let cell1X = be.x, cell1Y = be.y, cell1Z = be.z
      let axisX = 0, axisY = 0, axisZ = 0, splitThresh = 1.0
      const hasCell1 = isTall || isBed || isPairedDouble
      if (hasCell1) {
        let c1 = be._lc1
        if (!c1) {
          c1 = createLightCellRecord()
          be._lc1 = c1
        }
        let x1 = be.x, y1 = be.y, z1 = be.z
        if (isTall) {
          y1 = be.y + 1; axisY = 1.0; splitThresh = 1.0
        } else if (isPairedDouble) {
          const off = DOUBLE_CHEST_RIGHT_OFFSETS[be.meta & 3] || DOUBLE_CHEST_RIGHT_OFFSETS[0]
          x1 = be.x + off[0]; z1 = be.z + off[1]; axisX = off[0]; axisZ = off[1]; splitThresh = 0.5
        } else {
          const off = FACING_OFFSETS[be.meta & 3] || FACING_OFFSETS[0]
          x1 = be.x + off[0]; z1 = be.z + off[1]; axisX = off[0]; axisZ = off[1]; splitThresh = 0.5
        }
        if (!this._getBlockCellLighting(world, x1, y1, z1, c1)) {
          copyLightCell(c1, cell0)
        } else {
          cell1X = x1; cell1Y = y1; cell1Z = z1
        }
        cell1 = c1
      }

      const vCountAssets = assets.variantTextures ? assets.variantTextures.length : 0
      const vIdx = vCountAssets > 0 ? (((be.meta >> 4) & 3) % vCountAssets) : -1
      const targetTex = vIdx >= 0
        ? assets.variantTextures[vIdx]
        : (isPairedDouble && assets.doubleTexture ? assets.doubleTexture : assets.texture)
      const isLightsOutOffDef = !def?.forceFullLight && Boolean(def?.lightsOutOff || def?.flashing)
      const isOffBitSet = typeof def?.offBit === 'number' && (be.meta & def.offBit) !== 0
      const activeTargetTex = isOffBitSet
        ? ((vIdx >= 0 && assets.offVariantTextures && assets.offVariantTextures[vIdx])
            ? assets.offVariantTextures[vIdx]
            : (assets.offTexture || targetTex))
        : targetTex
      const offTex = (isLightsOutOffDef && !isOffBitSet)
        ? (vIdx >= 0 && assets.offVariantTextures && assets.offVariantTextures[vIdx]
            ? assets.offVariantTextures[vIdx]
            : (assets.offTexture || null))
        : null
      const bucketKey = offTex
        ? `${this._getTexOrder(activeTargetTex)}:${this._getTexOrder(offTex)}`
        : activeTargetTex

      let bk = bucketsMap.get(bucketKey)
      if (!bk) {
        bk = {
          tex: activeTargetTex,
          offTex,
          cullFace: true,
          verts: new Float32Array(256 * BATCH_VERT_FLOATS),
          vLen: 0,
          idx: new Uint32Array(384),
          iLen: 0,
          vBase: 0,
        }
        bucketsMap.set(bucketKey, bk)
      }
      if (assets.hasCutoutAlpha) bk.cullFace = false

      const srcV = activeStaticMerged.srcVerts
      const srcI = activeStaticMerged.srcIndices
      const vCount = (srcV.length / 9) | 0
      const needV = bk.vLen + vCount * BATCH_VERT_FLOATS
      const needI = bk.iLen + srcI.length
      if (needV > bk.verts.length) bk.verts = growFloat32(bk.verts, needV)
      if (needI > bk.idx.length) bk.idx = growUint32(bk.idx, needI)

      const dstV = bk.verts
      const dstI = bk.idx
      let vOff = bk.vLen
      const facing = be.meta & 3
      const originX = be.x + 0.5
      const originY = be.y
      const originZ = be.z + 0.5

      const isForceFullLight = Boolean(def?.forceFullLight)
      const isFlashing = !isForceFullLight && Boolean(def?.flashing)
      const isBlockEmissive = isForceFullLight || Boolean(def?.emissive)
      const selfPhase = this._getSelfPhase(world, be, def)
      const baseLightLevel = typeof def?.lightLevel === 'number' && Number.isFinite(def.lightLevel)
        ? Math.max(0, Math.min(2.0, def.lightLevel))
        : 1.0
      const selfLevel = isForceFullLight
        ? 1.0
        : typeof def?.emissiveLevel === 'number' && Number.isFinite(def.emissiveLevel)
          ? Math.max(0, Math.min(2.0, def.emissiveLevel))
          : (!isFlashing && isBlockEmissive ? Math.max(0.95, baseLightLevel) : baseLightLevel)
      const emitLevel = !isBlockEmissive
        ? (typeof def?.lightLevel === 'number' && Number.isFinite(def.lightLevel) ? Math.max(0.15, Math.min(2.0, def.lightLevel)) : 0.85)
        : Math.max(0.15, selfLevel)
      const allowEmissive = (typeof def?.offBit === 'number' && (be.meta & def.offBit) !== 0) ? 0.0 : 1.0
      const ep0 = isForceFullLight ? -2.0 : -1.0

      for (let vi = 0; vi < vCount; vi++) {
        const sOff = vi * 9
        const lx = srcV[sOff]
        const ly = srcV[sOff + 1]
        const lz = srcV[sOff + 2]
        const nx = srcV[sOff + 5]
        const ny = srcV[sOff + 6]
        const nz = srcV[sOff + 7]

        let rx, rz, rnx, rnz
        if (facing === 0) {
          rx = lx; rz = lz; rnx = nx; rnz = nz
        } else if (facing === 1) {
          rx = -lz; rz = lx; rnx = -nz; rnz = nx
        } else if (facing === 2) {
          rx = -lx; rz = -lz; rnx = -nx; rnz = -nz
        } else {
          rx = lz; rz = -lx; rnx = nz; rnz = -nx
        }

        const wx = originX + rx
        const wy = originY + ly
        const wz = originZ + rz
        const shade = shadeFromNormal(rnx, ny, rnz)

        const useC1 = hasCell1 && (rx * axisX + ly * axisY + rz * axisZ) >= splitThresh
        const c = useC1 ? cell1 : cell0
        const coX = useC1 ? cell1X : be.x
        const coY = useC1 ? cell1Y : be.y
        const coZ = useC1 ? cell1Z : be.z

        let ao = 1.0
        if (!isForceFullLight) {
          let px = wx - coX; if (px < 0) px = 0; else if (px > 1) px = 1
          let py = wy - coY; if (py < 0) py = 0; else if (py > 1) py = 1
          let pz = wz - coZ; if (pz < 0) pz = 0; else if (pz > 1) pz = 1
          const ax = Math.abs(rnx)
          const ay = Math.abs(ny)
          const az = Math.abs(nz)
          const occX = Math.max((1 - px) * c.opNx, px * c.opPx) * (1 - ax)
          const occY = Math.max((1 - py) * c.opNy, py * c.opPy) * (1 - ay)
          const occZ = Math.max((1 - pz) * c.opNz, pz * c.opPz) * (1 - az)
          ao = 1.0 - Math.min(3.0, occX + occY + occZ) * 0.14
        }

        const em = (srcV[sOff + 8] > 0.5 && allowEmissive > 0.5) ? 1.0 : 0.0

        dstV[vOff++] = wx; dstV[vOff++] = wy; dstV[vOff++] = wz
        dstV[vOff++] = srcV[sOff + 3]; dstV[vOff++] = srcV[sOff + 4]
        dstV[vOff++] = shade
        dstV[vOff++] = ao
        dstV[vOff++] = em
        dstV[vOff++] = ep0; dstV[vOff++] = selfPhase; dstV[vOff++] = emitLevel
        dstV[vOff++] = c.sr; dstV[vOff++] = c.sg; dstV[vOff++] = c.sb
        dstV[vOff++] = c.fsr; dstV[vOff++] = c.fsg; dstV[vOff++] = c.fsb
        dstV[vOff++] = c.w0; dstV[vOff++] = c.p0
        dstV[vOff++] = c.r0; dstV[vOff++] = c.g0; dstV[vOff++] = c.b0
        dstV[vOff++] = c.w1; dstV[vOff++] = c.p1
        dstV[vOff++] = c.r1; dstV[vOff++] = c.g1; dstV[vOff++] = c.b1
        dstV[vOff++] = c.sky || 0
      }

      const vBase = bk.vBase
      let iOff = bk.iLen
      for (let ii = 0; ii < srcI.length; ii++) {
        dstI[iOff++] = srcI[ii] + vBase
      }
      bk.vLen = vOff
      bk.iLen = iOff
      bk.vBase = vBase + vCount
      staticBeSet.add(be)

      if (assets.badge) {
        const activeBoneBufferByName = isPairedDouble ? assets.doubleBoneBufferByName : assets.boneBufferByName
        const bb = activeBoneBufferByName.get(assets.badge.boneName)
        const baseMat = this._facingMats[facing]
        baseMat[12] = originX
        baseMat[13] = originY
        baseMat[14] = originZ
        const m = mat4.create()
        if (bb) mat4.multiply(m, baseMat, bb.localWorld)
        else mat4.copy(m, baseMat)
        badgeItems.push({
          x: be.x,
          z: be.z,
          badge: assets.badge,
          matrix: m,
          text: this._getDoorBadgeText(world.seed, be, assets.badge),
          light: (isTall && assets.badge.centerY >= 1.0) ? cell1 : cell0,
        })
      }
    }

    const buckets = []
    const vaoExt = this._vaoExt
    if (vaoExt) vaoExt.bindVertexArrayOES(null)
    const batchStride = BATCH_VERT_FLOATS * Float32Array.BYTES_PER_ELEMENT
    for (const bk of bucketsMap.values()) {
      if (bk.iLen <= 0) continue
      const mesh = createIndexedMesh(gl, bk.verts.subarray(0, bk.vLen), bk.idx.subarray(0, bk.iLen), gl.STATIC_DRAW, { allowUint16: true })
      let vao = null
      if (vaoExt && this._batchAttribsMatch) {
        vao = vaoExt.createVertexArrayOES()
        vaoExt.bindVertexArrayOES(vao)
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo)
        const locs = bk.cullFace ? this._batchOpaqueLocs : this._batchCutoutLocs
        this._enableBatchAttribs(gl, locs)
        this._pointerBatchAttribs(gl, locs, batchStride)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ebo)
        vaoExt.bindVertexArrayOES(null)
      }
      buckets.push({
        tex: bk.tex,
        offTex: bk.offTex || null,
        cullFace: bk.cullFace,
        vbo: mesh.vbo,
        ebo: mesh.ebo,
        vao,
        indexCount: mesh.indexCount,
        indexType16: mesh.indexType16,
      })
    }
    bucketsMap.clear()

    return {
      epoch: this._assetEpoch,
      beRef: list,
      lightCache: chunk.lightCache || null,
      hasDoubleChest,
      pairedSig,
      vaoExt,
      buckets,
      staticBeSet,
      dynamicList,
      badgeItems,
    }
  }

  render(world, projection, view, settings, frustumPlanes = null, flashlight = null, ambientColor = null, fogColor = null, elapsedTime = 0, cameraPos = null, lightOpts = null, skyColor = null) {
    if (!world?.chunks) return

    if (this._lastWorld !== world) {
      this.states.clear()
      this._lastWorld = world
      this._lastElapsedTime = elapsedTime
    }

    let dt = 0
    if (this._lastElapsedTime !== null) {
      dt = Math.max(0, Math.min(0.1, elapsedTime - this._lastElapsedTime))
    }
    this._lastElapsedTime = elapsedTime
    this._frameCounter++

    const [camX, camY, camZ] = extractCameraPos(view, cameraPos, flashlight)
    const gl = this.gl
    const far = Math.max(24, settings.renderDistance * 16 - 2)
    const near = Math.max(10, far - 34)
    const dimDef = Registry.getDimensionDef(world.dimension)
    const dimMaxDist = typeof dimDef?.maxBlockEntityDist === 'number' && dimDef.maxBlockEntityDist > 0
      ? dimDef.maxBlockEntityDist
      : Infinity
    const entDistMult = Math.max(0.5, Math.min(1.0, Number(settings?.entityDistance) || 1.0))
    const maxEntityDist = Math.min(Math.max(18, far * entDistMult) + 2, dimMaxDist)
    const maxEntityDistSq = maxEntityDist * maxEntityDist
    const chunkMaxDistSq = (maxEntityDist + 14) * (maxEntityDist + 14)
    const visibleChunks = this._visibleChunkScratch
    visibleChunks.length = 0

    for (const chunk of world.chunks.values()) {
      const list = chunk.blockEntities
      if (!list) continue
      if (list.length === 0) {
        if (!chunk._beSyncedOnce) {
          chunk._beSyncedList = list
          chunk._beSyncedOnce = true
          chunk._beHasAnimated = false
        }
        continue
      }

      const cMinX = chunk.cx * CHUNK_WIDTH
      const cMinZ = chunk.cz * CHUNK_DEPTH
      const cdx = cMinX + 8 - camX
      const cdz = cMinZ + 8 - camZ
      if (cdx * cdx + cdz * cdz > chunkMaxDistSq) continue

      const padXZ = chunk._hasLargeBe ? 4 : 1
      if (
        !frustumPlanes ||
        isBoxInFrustum(frustumPlanes, cMinX - padXZ, -1, cMinZ - padXZ, cMinX + CHUNK_WIDTH + padXZ, CHUNK_HEIGHT + 2, cMinZ + CHUNK_DEPTH + padXZ)
      ) {
        visibleChunks.push(chunk)
      }

      if (chunk._beSyncedList !== list) {
        chunk._beSyncedList = list
        chunk._beHasAnimated = true
      }
      if (chunk._beHasAnimated === false && chunk._beSyncedOnce) continue
      const isInitialSync = !chunk._beSyncedOnce
      let foundAnimated = false
      // Only track open / transitioning animated block entities across loaded chunks
      for (let i = 0; i < list.length; i++) {
        const be = list[i]
        const def = Registry.getBlock(be.blockId)
        const assets = this.getBlockAssets(def)
        if (assets?.hasStateAnimations) {
          foundAnimated = true
          if (isInitialSync && (be.meta & 4) === 0) continue
          this._syncEntityState(be, assets, dt, isInitialSync)
        }
      }
      if (isInitialSync) {
        chunk._beSyncedOnce = true
        chunk._beHasAnimated = foundAnimated
      }
    }

    if (this.states.size > 0 && (this._frameCounter & 15) === 0) {
      for (const [key, st] of this.states.entries()) {
        if (st.lastSeenFrame !== this._frameCounter) {
          this.states.delete(key)
        }
      }
    }

    const hasActiveStoves = Boolean(world.stoveStates && world.stoveStates.size > 0 && this.atlas?.texture)
    if (visibleChunks.length === 0 && !hasActiveStoves) return

    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = skyColor || amb
    const fc = fogColor || [0.02, 0.022, 0.025]
    const lightsOutFlag = lightOpts && lightOpts.lightsOut !== undefined
      ? Boolean(lightOpts.lightsOut)
      : Boolean(Registry.allowsLightsOut(world?.dimension) && world.lightsOutActive)
    const franticFlag = lightOpts && lightOpts.franticFlash !== undefined
      ? Boolean(lightOpts.franticFlash)
      : Registry.isFranticLightsDimension(world?.dimension)
    const bzArr = Array.isArray(lightOpts?.blackoutZones) ? lightOpts.blackoutZones : null
    const bzCount = bzArr ? Math.min(4, bzArr.length) : 0
    if (bzCount > 0) {
      this._blackoutUniformData.fill(0)
      for (let bi = 0; bi < bzCount; bi++) {
        const z = bzArr[bi]
        if (!z) continue
        this._blackoutUniformData[bi * 4 + 0] = z[0]
        this._blackoutUniformData[bi * 4 + 1] = z[1]
        this._blackoutUniformData[bi * 4 + 2] = z[2]
        this._blackoutUniformData[bi * 4 + 3] = z[3]
      }
    }

    const badgeQueue = this._doorBadgeQueue
    badgeQueue.length = 0
    this._doorBadgeUsedPool = 0

    const dynQueue = this._dynQueue
    dynQueue.length = 0
    this._dynUsed = 0

    const carQueue = this._carQueue
    carQueue.length = 0

    let batchBuildsLeft = typeof lightOpts?.maxBatchBuilds === 'number'
      ? Math.max(0, lightOpts.maxBatchBuilds | 0)
      : 2
    let batchProgramBound = false
    let batchBoundTex = null
    const batchStride = BATCH_VERT_FLOATS * Float32Array.BYTES_PER_ELEMENT
    const hasActiveStates = this.states.size > 0

    const pushDynamicBe = (be) => {
      const edx = be.x + 0.5 - camX
      const edz = be.z + 0.5 - camZ
      const distSq = edx * edx + edz * edz
      if (distSq > maxEntityDistSq) return
      const def = Registry.getBlock(be.blockId)
      if (def?.customMesh === 'classic_car' || def?.customMesh === 'velum_utility_truck' || def?.customMesh === 'mail_truck') {
        const rb = Array.isArray(def.renderBounds) ? def.renderBounds : [-2.6, 0, -2.6, 2.6, 2.1, 2.6]
        const rad = Math.max(Math.abs(rb[0]), Math.abs(rb[2]), Math.abs(rb[3]), Math.abs(rb[5])) + 0.2
        if (
          frustumPlanes &&
          !isBoxInFrustum(frustumPlanes, be.x + 0.5 - rad, be.y - 0.1, be.z + 0.5 - rad, be.x + 0.5 + rad, be.y + Math.max(1.8, rb[4] + 0.1), be.z + 0.5 + rad)
        ) {
          return
        }
        carQueue.push(be)
        return
      }
      if (
        frustumPlanes &&
        !isBoxInFrustum(frustumPlanes, be.x - 1, be.y - 0.1, be.z - 1, be.x + 2, be.y + 2.2, be.z + 2)
      ) {
        return
      }
      const assets = this.getBlockAssets(def)
      if (!assets || assets.boneBuffers.length === 0) return

      const isPairedDouble = Boolean(
        def?.doubleChest &&
        assets.doubleBoneBuffers &&
        (be.meta & 8) === 0 &&
        isDoubleChestPaired(world, be.x, be.y, be.z, be.blockId, be.meta)
      )
      const vCount = assets.variantTextures ? assets.variantTextures.length : 0
      const vIdx = vCount > 0 ? (((be.meta >> 4) & 3) % vCount) : -1
      const isLightsOutOffDef = !def?.forceFullLight && Boolean(def?.lightsOutOff || def?.flashing)
      const isOffBitSet = typeof def?.offBit === 'number' && (be.meta & def.offBit) !== 0
      const useOffTex = isOffBitSet || (lightsOutFlag && isLightsOutOffDef)
      const offTex = useOffTex
        ? (vIdx >= 0 && assets.offVariantTextures && assets.offVariantTextures[vIdx]
            ? assets.offVariantTextures[vIdx]
            : (assets.offTexture || null))
        : null
      const targetTex = offTex || (vIdx >= 0
        ? assets.variantTextures[vIdx]
        : (isPairedDouble && assets.doubleTexture ? assets.doubleTexture : assets.texture))
      const activeStaticMerged = isPairedDouble ? assets.doubleStaticMerged : assets.staticMerged
      const sortVbo = activeStaticMerged?.vbo || assets.boneBuffers[0].vbo
      const sortKey = this._getTexOrder(targetTex) * 65536 + (this._getVboOrder(sortVbo) & 0xffff)

      let item = this._dynPool[this._dynUsed]
      if (!item) {
        item = { be: null, def: null, assets: null, targetTex: null, isPairedDouble: false, distSq: 0, sortKey: 0 }
        this._dynPool.push(item)
      }
      this._dynUsed++
      item.be = be
      item.def = def
      item.assets = assets
      item.targetTex = targetTex
      item.isPairedDouble = isPairedDouble
      item.distSq = distSq
      item.sortKey = sortKey
      dynQueue.push(item)
    }

    let cullEnabled = true
    gl.enable(gl.CULL_FACE)
    const fogInvSpan = 1.0 / Math.max(1.0, far - near)
    let activeBatchProg = 0 // 0 = none, 1 = opaque, 2 = cutout
    let activeBatchLocs = null
    const vaoExt = this._vaoExt
    const bindBatchProgram = (isOpaque) => {
      const wantId = isOpaque ? 1 : 2
      if (activeBatchProg === wantId) return
      if (activeBatchLocs && !(vaoExt && this._batchAttribsMatch)) {
        this._disableBatchAttribs(gl, activeBatchLocs)
      }
      activeBatchProg = wantId
      batchProgramBound = true
      const prog = isOpaque ? this._batchProgram : this._batchCutoutProgram
      const locs = isOpaque ? this._batchOpaqueLocs : this._batchCutoutLocs
      activeBatchLocs = locs
      gl.useProgram(prog)
      gl.uniformMatrix4fv(locs.uProjection, false, projection)
      gl.uniformMatrix4fv(locs.uView, false, view)
      gl.uniform3f(locs.uFogColor, fc[0], fc[1], fc[2])
      gl.uniform1f(locs.uFogFar, far)
      gl.uniform1f(locs.uFogInvSpan, fogInvSpan)
      gl.uniform1f(locs.uPosterize, settings.retroShader ? 1.0 : 0.0)
      if (locs.uDynamicMode) gl.uniform1f(locs.uDynamicMode, isDynamicMode ? 1.0 : 0.0)
      gl.uniform1f(locs.uTime, elapsedTime)
      gl.uniform3f(locs.uAmbientColor, amb[0], amb[1], amb[2])
      gl.uniform3f(locs.uSkyColor, sky[0], sky[1], sky[2])
      setFlashlightUniforms(gl, locs, flashlight)
      gl.uniform1f(locs.uLightsOut, lightsOutFlag ? 1.0 : 0.0)
      gl.uniform1f(locs.uFranticFlash, franticFlag ? 1.0 : 0.0)
      gl.uniform1i(locs.uBlackoutCount, bzCount)
      if (bzCount > 0) gl.uniform4fv(locs.uBlackoutZones, this._blackoutUniformData)
      if (!(vaoExt && this._batchAttribsMatch)) {
        this._enableBatchAttribs(gl, locs)
      }
      gl.activeTexture(gl.TEXTURE0)
      gl.uniform1i(locs.uTex, 0)
      batchBoundTex = null
    }
    const drawBucket = (bk) => {
      const wantCull = bk.cullFace !== false
      if (wantCull !== cullEnabled) {
        cullEnabled = wantCull
        if (wantCull) gl.enable(gl.CULL_FACE)
        else gl.disable(gl.CULL_FACE)
      }
      const drawTex = lightsOutFlag && bk.offTex ? bk.offTex : bk.tex
      if (drawTex !== batchBoundTex) {
        batchBoundTex = drawTex
        gl.bindTexture(gl.TEXTURE_2D, drawTex)
      }
      if (vaoExt && bk.vao && this._batchAttribsMatch) {
        vaoExt.bindVertexArrayOES(bk.vao)
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, bk.vbo)
        this._pointerBatchAttribs(gl, activeBatchLocs, batchStride)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bk.ebo)
      }
      gl.drawElements(gl.TRIANGLES, bk.indexCount, bk.indexType16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0)
    }
    const cutoutBuckets = this._cutoutBucketScratch || (this._cutoutBucketScratch = [])
    cutoutBuckets.length = 0

    const isDynamicMode = settings.shaderMode === 'dynamic'
    const lampBeamQueue = this._lampBeamQueue || (this._lampBeamQueue = [])
    lampBeamQueue.length = 0
    const collectLampBeams = isDynamicMode && !lightsOutFlag
    const beamMaxDistSq = Math.min(maxEntityDistSq, 72 * 72)

    for (let cIdx = 0; cIdx < visibleChunks.length; cIdx++) {
      const chunk = visibleChunks[cIdx]
      const list = chunk.blockEntities
      if (!list || list.length === 0) continue

      if (collectLampBeams) {
        for (let li = 0; li < list.length; li++) {
          const be = list[li]
          const def = Registry.getBlock(be.blockId)
          const spec = def ? LAMP_BEAM_SPECS[def.id] : null
          if (!spec) continue
          if (typeof def.offBit === 'number' && (be.meta & def.offBit) !== 0) continue
          const dx = be.x + 0.5 - camX
          const dz = be.z + 0.5 - camZ
          if (dx * dx + dz * dz > beamMaxDistSq) continue
          if (frustumPlanes) {
            const inFrustum = spec.mode === 'halo'
              ? isBoxInFrustum(
                  frustumPlanes,
                  be.x + 0.5 + spec.offX - spec.radius,
                  be.y + spec.offY - spec.radius,
                  be.z + 0.5 + spec.offZ - spec.radius,
                  be.x + 0.5 + spec.offX + spec.radius,
                  be.y + spec.offY + spec.radius,
                  be.z + 0.5 + spec.offZ + spec.radius
                )
              : isBoxInFrustum(frustumPlanes, be.x - 2.4, be.y - spec.length, be.z - 2.4, be.x + 3.4, be.y + 1.2, be.z + 3.4)
            if (!inFrustum) continue
          }
          lampBeamQueue.push({ be, def, spec })
        }
      }

      let batch = chunk._beStaticBatches
      if (batch) {
        let invalid = batch.epoch !== this._assetEpoch || batch.beRef !== list
        if (!invalid && batch.hasDoubleChest && batch.pairedSig !== this._computePairedSig(world, list)) {
          invalid = true
        }
        if (!invalid && hasActiveStates && batch.staticBeSet.size > 0) {
          for (const sbe of batch.staticBeSet) {
            if (this.states.has(blockEntityStateKey(sbe.x, sbe.y, sbe.z))) {
              invalid = true
              break
            }
          }
        }
        if (invalid) {
          if (vaoExt) vaoExt.bindVertexArrayOES(null)
          disposeChunkBeBatches(gl, chunk)
          batch = null
        } else if (batch.lightCache !== chunk.lightCache && chunk.lightCache && batchBuildsLeft > 0) {
          if (vaoExt) vaoExt.bindVertexArrayOES(null)
          disposeChunkBeBatches(gl, chunk)
          batch = this._buildChunkStaticBatch(world, chunk, list)
          chunk._beStaticBatches = batch
          batchBuildsLeft--
        }
      }

      if (!batch && batchBuildsLeft > 0 && chunk.lightCache) {
        if (vaoExt) vaoExt.bindVertexArrayOES(null)
        batch = this._buildChunkStaticBatch(world, chunk, list)
        chunk._beStaticBatches = batch
        batchBuildsLeft--
      }

      if (batch) {
        const buckets = batch.buckets
        for (let bi = 0; bi < buckets.length; bi++) {
          const bk = buckets[bi]
          if (bk.cullFace !== false) {
            bindBatchProgram(true)
            drawBucket(bk)
          } else {
            cutoutBuckets.push(bk)
          }
        }

        const badgeItems = batch.badgeItems
        for (let bi = 0; bi < badgeItems.length; bi++) {
          const bItem = badgeItems[bi]
          const bdx = bItem.x + 0.5 - camX
          const bdz = bItem.z + 0.5 - camZ
          if (bdx * bdx + bdz * bdz > bItem.badge.maxDistSq) continue
          let qItem = this._doorBadgePool[this._doorBadgeUsedPool]
          if (!qItem) {
            qItem = { badge: null, matrix: mat4.create(), text: '', light: null, drawn: false }
            this._doorBadgePool.push(qItem)
          }
          this._doorBadgeUsedPool++
          qItem.badge = bItem.badge
          mat4.copy(qItem.matrix, bItem.matrix)
          qItem.text = bItem.text
          qItem.light = bItem.light
          qItem.drawn = false
          badgeQueue.push(qItem)
        }

        const dList = batch.dynamicList
        for (let i = 0; i < dList.length; i++) {
          pushDynamicBe(dList[i])
        }
      } else {
        for (let i = 0; i < list.length; i++) {
          pushDynamicBe(list[i])
        }
      }
    }

    if (cutoutBuckets.length > 0) {
      bindBatchProgram(false)
      for (let i = 0; i < cutoutBuckets.length; i++) {
        drawBucket(cutoutBuckets[i])
      }
      cutoutBuckets.length = 0
    }

    if (batchProgramBound) {
      if (vaoExt && this._batchAttribsMatch) {
        vaoExt.bindVertexArrayOES(null)
      } else if (activeBatchLocs) {
        this._disableBatchAttribs(gl, activeBatchLocs)
      }
    }

    if (dynQueue.length > 0) {
      if (dynQueue.length > 1) {
        dynQueue.sort((a, b) => a.sortKey - b.sortKey)
      }

      gl.useProgram(this.program)
      gl.uniformMatrix4fv(this.uProjection, false, projection)
      gl.uniformMatrix4fv(this.uView, false, view)
      gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
      gl.uniform1f(this.uFogNear, near)
      gl.uniform1f(this.uFogFar, far)
      gl.uniform1f(this.uPosterize, settings.retroShader ? 1.0 : 0.0)
      if (this.uDynamicMode) gl.uniform1f(this.uDynamicMode, isDynamicMode ? 1.0 : 0.0)
      gl.uniform1f(this.uTime, elapsedTime)
      gl.uniform3f(this.uAmbientColor, amb[0], amb[1], amb[2])
      gl.uniform3f(this.uSkyColor, sky[0], sky[1], sky[2])
      setFlashlightUniforms(gl, this, flashlight)
      gl.uniform1f(this.uLightsOut, lightsOutFlag ? 1.0 : 0.0)
      gl.uniform1f(this.uFranticFlash, franticFlag ? 1.0 : 0.0)
      gl.uniform1i(this.uBlackoutCount, bzCount)
      if (bzCount > 0) {
        gl.uniform4fv(this.uBlackoutZones, this._blackoutUniformData)
      }

      gl.enableVertexAttribArray(this.aPos)
      gl.enableVertexAttribArray(this.aUV)
      gl.enableVertexAttribArray(this.aNormal)
      gl.enableVertexAttribArray(this.aEmissive)

      const stride = 9 * Float32Array.BYTES_PER_ELEMENT
      const boneMat = this._boneMat
      const animLayer = this._animLayerScratch
      let boundTex = null
      let boundVbo = null
      let lastAx = NaN, lastAy = NaN, lastAz = NaN, lastThresh = NaN
      let lastEp0 = NaN, lastEp1 = NaN, lastEp2 = NaN, lastEp3 = NaN

      gl.activeTexture(gl.TEXTURE0)
      gl.uniform1i(this.uTex, 0)

      for (let qi = 0; qi < dynQueue.length; qi++) {
        const entry = dynQueue[qi]
        const be = entry.be
        const def = entry.def
        const assets = entry.assets
        const isPairedDouble = entry.isPairedDouble
        const targetTex = entry.targetTex
        const distSq = entry.distSq

        const wantCull = !assets.hasCutoutAlpha
        if (wantCull !== cullEnabled) {
          cullEnabled = wantCull
          if (wantCull) gl.enable(gl.CULL_FACE)
          else gl.disable(gl.CULL_FACE)
        }
        if (targetTex !== boundTex) {
          boundTex = targetTex
          gl.bindTexture(gl.TEXTURE_2D, boundTex)
        }

        let cell0 = be._lc0
        if (!cell0) {
          cell0 = createLightCellRecord()
          be._lc0 = cell0
        }
        this._getBlockCellLighting(world, be.x, be.y, be.z, cell0)

        const isTall = Boolean(def?.placement?.tallTwoBlock || def?.shape === 'door' || def?.shape === 'vending_machine' || def?.shape === 'arcade_machine')
        const isBed = Boolean(def?.placement?.horizontalPair || def?.shape === 'bed')
        let cell1 = cell0
        let cell1X = be.x, cell1Y = be.y, cell1Z = be.z
        let axisX = 0, axisY = 0, axisZ = 0, splitThresh = 1.0
        if (isTall || isBed || isPairedDouble) {
          let c1 = be._lc1
          if (!c1) {
            c1 = createLightCellRecord()
            be._lc1 = c1
          }
          let x1 = be.x, y1 = be.y, z1 = be.z
          if (isTall) {
            y1 = be.y + 1; axisY = 1.0; splitThresh = 1.0
          } else if (isPairedDouble) {
            const off = DOUBLE_CHEST_RIGHT_OFFSETS[be.meta & 3] || DOUBLE_CHEST_RIGHT_OFFSETS[0]
            x1 = be.x + off[0]; z1 = be.z + off[1]; axisX = off[0]; axisZ = off[1]; splitThresh = 0.5
          } else {
            const off = FACING_OFFSETS[be.meta & 3] || FACING_OFFSETS[0]
            x1 = be.x + off[0]; z1 = be.z + off[1]; axisX = off[0]; axisZ = off[1]; splitThresh = 0.5
          }
          if (!this._getBlockCellLighting(world, x1, y1, z1, c1)) {
            copyLightCell(c1, cell0)
          } else {
            cell1X = x1; cell1Y = y1; cell1Z = z1
          }
          cell1 = c1
        }

        const isForceFullLight = Boolean(def?.forceFullLight)
        const isFlashing = !isForceFullLight && Boolean(def?.flashing)
        const isBlockEmissive = isForceFullLight || Boolean(def?.emissive)
        const selfPhase = this._getSelfPhase(world, be, def)
        const baseLightLevel = typeof def?.lightLevel === 'number' && Number.isFinite(def.lightLevel)
          ? Math.max(0, Math.min(2.0, def.lightLevel))
          : 1.0
        const selfLevel = isForceFullLight
          ? 1.0
          : typeof def?.emissiveLevel === 'number' && Number.isFinite(def.emissiveLevel)
            ? Math.max(0, Math.min(2.0, def.emissiveLevel))
            : (!isFlashing && isBlockEmissive ? Math.max(0.95, baseLightLevel) : baseLightLevel)
        const emitLevel = !isBlockEmissive
          ? (typeof def?.lightLevel === 'number' && Number.isFinite(def.lightLevel) ? Math.max(0.15, Math.min(2.0, def.lightLevel)) : 0.85)
          : Math.max(0.15, selfLevel)
        const allowEmissive = (typeof def?.offBit === 'number' && (be.meta & def.offBit) !== 0) ? 0.0 : 1.0
        const ep0 = isForceFullLight ? -2.0 : -1.0

        gl.uniform3f(this.uEntityOrigin, be.x + 0.5, be.y, be.z + 0.5)
        if (axisX !== lastAx || axisY !== lastAy || axisZ !== lastAz) {
          lastAx = axisX; lastAy = axisY; lastAz = axisZ
          gl.uniform3f(this.uCell1Axis, axisX, axisY, axisZ)
        }
        if (splitThresh !== lastThresh) {
          lastThresh = splitThresh
          gl.uniform1f(this.uCell1Threshold, splitThresh)
        }
        gl.uniform3f(this.uCell0Origin, be.x, be.y, be.z)
        gl.uniform3f(this.uCell1Origin, cell1X, cell1Y, cell1Z)
        gl.uniform3f(this.uCell0OpNeg, cell0.opNx, cell0.opNy, cell0.opNz)
        gl.uniform3f(this.uCell0OpPos, cell0.opPx, cell0.opPy, cell0.opPz)
        gl.uniform3f(this.uCell1OpNeg, cell1.opNx, cell1.opNy, cell1.opNz)
        gl.uniform3f(this.uCell1OpPos, cell1.opPx, cell1.opPy, cell1.opPz)
        gl.uniform3f(this.uStaticLight0, cell0.sr, cell0.sg, cell0.sb)
        gl.uniform3f(this.uStaticFlashLight0, cell0.fsr, cell0.fsg, cell0.fsb)
        gl.uniform2f(this.uLight0A, cell0.w0, cell0.p0)
        gl.uniform3f(this.uLight0AColor, cell0.r0, cell0.g0, cell0.b0)
        gl.uniform2f(this.uLight0B, cell0.w1, cell0.p1)
        gl.uniform3f(this.uLight0BColor, cell0.r1, cell0.g1, cell0.b1)
        gl.uniform3f(this.uStaticLight1, cell1.sr, cell1.sg, cell1.sb)
        gl.uniform3f(this.uStaticFlashLight1, cell1.fsr, cell1.fsg, cell1.fsb)
        gl.uniform2f(this.uLight1A, cell1.w0, cell1.p0)
        gl.uniform3f(this.uLight1AColor, cell1.r0, cell1.g0, cell1.b0)
        gl.uniform2f(this.uLight1B, cell1.w1, cell1.p1)
        gl.uniform3f(this.uLight1BColor, cell1.r1, cell1.g1, cell1.b1)
        gl.uniform1f(this.uSkyLight0, cell0.sky || 0)
        gl.uniform1f(this.uSkyLight1, cell1.sky || 0)
        if (ep0 !== lastEp0 || selfPhase !== lastEp1 || emitLevel !== lastEp2 || allowEmissive !== lastEp3) {
          lastEp0 = ep0; lastEp1 = selfPhase; lastEp2 = emitLevel; lastEp3 = allowEmissive
          gl.uniform4f(this.uEmitParams, ep0, selfPhase, emitLevel, allowEmissive)
        }

        const baseMat = this._facingMats[be.meta & 3]
        baseMat[12] = be.x + 0.5
        baseMat[13] = be.y
        baseMat[14] = be.z + 0.5
        mat4.copy(this.modelMatrix, baseMat)

        const st = assets.hasStateAnimations && hasActiveStates
          ? this.states.get(blockEntityStateKey(be.x, be.y, be.z))
          : null
        let activeAnim = st?.animMode === 'open' ? assets.openAnim : st?.animMode === 'close' ? assets.closeAnim : null
        let activeTime = st ? st.animTime : 0
        if (!activeAnim && assets.idleAnim) {
          activeAnim = assets.idleAnim
          const len = activeAnim.length > 0 ? activeAnim.length : 1.0
          const h = Math.sin(be.x * 12.9898 + be.y * 78.233 + be.z * 37.719) * 43758.5453
          const phase = (h - Math.floor(h)) * len
          activeTime = (elapsedTime + phase) % len
        }

        const activeRig = isPairedDouble ? assets.doubleRig : assets.rig
        const activeBoneBuffers = isPairedDouble ? assets.doubleBoneBuffers : assets.boneBuffers
        const activeStaticMerged = isPairedDouble ? assets.doubleStaticMerged : assets.staticMerged
        const activeBoneBufferByName = isPairedDouble ? assets.doubleBoneBufferByName : assets.boneBufferByName

        if (activeAnim) {
          animLayer[0].anim = activeAnim
          animLayer[0].time = activeTime
          animLayer[0].weight = 1.0
          evaluateRigPose(activeRig, this.modelMatrix, animLayer)

          for (let b = 0; b < activeBoneBuffers.length; b++) {
            const bb = activeBoneBuffers[b]
            if (!bb || bb.indexCount <= 0) continue
            gl.uniformMatrix4fv(this.uModel, false, bb.bone.worldMatrix)
            if (boundVbo !== bb.vbo) {
              boundVbo = bb.vbo
              gl.bindBuffer(gl.ARRAY_BUFFER, bb.vbo)
              gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
              gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
              gl.vertexAttribPointer(this.aNormal, 3, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
              gl.vertexAttribPointer(this.aEmissive, 1, gl.FLOAT, false, stride, 8 * Float32Array.BYTES_PER_ELEMENT)
              gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bb.ebo)
            }
            gl.drawElements(gl.TRIANGLES, bb.indexCount, gl.UNSIGNED_INT, 0)
          }
        } else if (activeStaticMerged) {
          const sm = activeStaticMerged
          gl.uniformMatrix4fv(this.uModel, false, this.modelMatrix)
          if (boundVbo !== sm.vbo) {
            boundVbo = sm.vbo
            gl.bindBuffer(gl.ARRAY_BUFFER, sm.vbo)
            gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
            gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
            gl.vertexAttribPointer(this.aNormal, 3, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
            gl.vertexAttribPointer(this.aEmissive, 1, gl.FLOAT, false, stride, 8 * Float32Array.BYTES_PER_ELEMENT)
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sm.ebo)
          }
          gl.drawElements(gl.TRIANGLES, sm.indexCount, gl.UNSIGNED_INT, 0)
        } else {
          for (let b = 0; b < activeBoneBuffers.length; b++) {
            const bb = activeBoneBuffers[b]
            if (!bb || bb.indexCount <= 0) continue
            mat4.multiply(boneMat, this.modelMatrix, bb.localWorld)
            gl.uniformMatrix4fv(this.uModel, false, boneMat)
            if (boundVbo !== bb.vbo) {
              boundVbo = bb.vbo
              gl.bindBuffer(gl.ARRAY_BUFFER, bb.vbo)
              gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
              gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
              gl.vertexAttribPointer(this.aNormal, 3, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
              gl.vertexAttribPointer(this.aEmissive, 1, gl.FLOAT, false, stride, 8 * Float32Array.BYTES_PER_ELEMENT)
              gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bb.ebo)
            }
            gl.drawElements(gl.TRIANGLES, bb.indexCount, gl.UNSIGNED_INT, 0)
          }
        }

        if (assets.badge && distSq <= assets.badge.maxDistSq) {
          const badge = assets.badge
          const bb = activeBoneBufferByName.get(badge.boneName)
          let srcMat = this.modelMatrix
          if (activeAnim) {
            if (bb) srcMat = bb.bone.worldMatrix
          } else if (bb) {
            mat4.multiply(this._badgeMatScratch, this.modelMatrix, bb.localWorld)
            srcMat = this._badgeMatScratch
          }
          let qItem = this._doorBadgePool[this._doorBadgeUsedPool]
          if (!qItem) {
            qItem = { badge: null, matrix: mat4.create(), text: '', light: null, drawn: false }
            this._doorBadgePool.push(qItem)
          }
          this._doorBadgeUsedPool++
          qItem.badge = badge
          mat4.copy(qItem.matrix, srcMat)
          qItem.text = this._getDoorBadgeText(world.seed, be, badge)
          qItem.light = (isTall && badge.centerY >= 1.0) ? cell1 : cell0
          qItem.drawn = false
          badgeQueue.push(qItem)
        }
      }

      gl.disableVertexAttribArray(this.aPos)
      gl.disableVertexAttribArray(this.aUV)
      gl.disableVertexAttribArray(this.aNormal)
      gl.disableVertexAttribArray(this.aEmissive)
    }

    const ambientCars = Array.isArray(lightOpts?.ambientCars) && lightOpts.ambientCars.length > 0
      ? lightOpts.ambientCars
      : null
    if (carQueue.length > 0 || ambientCars) {
      this._renderClassicCars(carQueue, world, projection, view, camX, camY, camZ, settings, flashlight, amb, sky, fc, near, far, lightsOutFlag, bzCount, ambientCars, elapsedTime)
    }

    if (badgeQueue.length > 0 && this._badgeProgram) {
      if (cullEnabled) {
        cullEnabled = false
        gl.disable(gl.CULL_FACE)
      }
      this._renderDoorBadges(badgeQueue, projection, view, settings, flashlight, amb, sky, fc, near, far, elapsedTime, lightsOutFlag, franticFlag, bzCount)
    }

    if (hasActiveStoves) {
      if (cullEnabled) {
        cullEnabled = false
        gl.disable(gl.CULL_FACE)
      }
      this._renderActiveStoves(world, projection, view, camX, camY, camZ, settings, frustumPlanes, flashlight, amb, sky, fc, near, far, elapsedTime, lightsOutFlag, franticFlag, bzCount, maxEntityDistSq)
    }

    if (lampBeamQueue.length > 0) {
      this._renderLampBeams(lampBeamQueue, projection, view, camX, camY, camZ, near, far, bzCount, Number(lightOpts?.rainAmount) || 0.0)
      cullEnabled = true
    }

    if (!cullEnabled) gl.enable(gl.CULL_FACE)
  }

  _renderLampBeams(queue, projection, view, camX, camY, camZ, near, far, bzCount, rainAmount) {
    const gl = this.gl
    if (!this._lampBeamProgram) {
      const prog = createProgram(gl, LAMP_BEAM_VS, LAMP_BEAM_FS)
      this._lampBeamProgram = prog
      this._lampBeamLocs = {
        aPos: gl.getAttribLocation(prog, 'aPos'),
        aNormal: gl.getAttribLocation(prog, 'aNormal'),
        aColor: gl.getAttribLocation(prog, 'aColor'),
        aAlpha: gl.getAttribLocation(prog, 'aAlpha'),
        aFrac: gl.getAttribLocation(prog, 'aFrac'),
        uProjection: gl.getUniformLocation(prog, 'uProjection'),
        uView: gl.getUniformLocation(prog, 'uView'),
        uCameraPos: gl.getUniformLocation(prog, 'uCameraPos'),
        uFogNear: gl.getUniformLocation(prog, 'uFogNear'),
        uFogFar: gl.getUniformLocation(prog, 'uFogFar'),
        uRainAmount: gl.getUniformLocation(prog, 'uRainAmount'),
        uBlackoutZones: gl.getUniformLocation(prog, 'uBlackoutZones'),
        uBlackoutCount: gl.getUniformLocation(prog, 'uBlackoutCount'),
      }
      this._lampBeamVbo = gl.createBuffer()
      this._lampBeamEbo = gl.createBuffer()
      this._lampBeamVerts = new Float32Array(32 * 2 * (LAMP_BEAM_SEGMENTS + 1) * 2 * LAMP_BEAM_VERT_FLOATS)
      this._lampBeamIdx = new Uint32Array(32 * 2 * LAMP_BEAM_SEGMENTS * 6)
      this._lampBeamVboCap = 0
      this._lampBeamEboCap = 0
    }

    const segs = LAMP_BEAM_SEGMENTS
    const shellsPerLamp = 2
    const vertsPerLamp = shellsPerLamp * (segs + 1) * 2
    const idxPerLamp = shellsPerLamp * segs * 6
    const needVerts = queue.length * vertsPerLamp * LAMP_BEAM_VERT_FLOATS
    const needIdx = queue.length * idxPerLamp
    if (needVerts > this._lampBeamVerts.length) this._lampBeamVerts = growFloat32(this._lampBeamVerts, needVerts)
    if (needIdx > this._lampBeamIdx.length) this._lampBeamIdx = growUint32(this._lampBeamIdx, needIdx)

    const vBuf = this._lampBeamVerts
    const iBuf = this._lampBeamIdx
    let vOff = 0
    let vCount = 0
    let iOff = 0
    const step = (Math.PI * 2) / segs
    const camRX = view[0], camRY = view[4], camRZ = view[8]
    const camUX = view[1], camUY = view[5], camUZ = view[9]
    const camTX = view[2], camTY = view[6], camTZ = view[10]

    for (let q = 0; q < queue.length; q++) {
      const { be, def, spec } = queue[q]
      const facing = be.meta & 3
      let ox = spec.offX
      let oz = spec.offZ
      if (facing === 1) {
        const tx = -oz; oz = ox; ox = tx
      } else if (facing === 2) {
        ox = -ox; oz = -oz
      } else if (facing === 3) {
        const tx = oz; oz = -ox; ox = tx
      }
      const bx = be.x + 0.5 + ox
      const by = be.y + spec.offY
      const bz = be.z + 0.5 + oz
      const col = Array.isArray(def.lightColor) ? def.lightColor : [1.0, 0.82, 0.52]
      const cr = col[0], cg = col[1], cb = col[2]
      const lvl = typeof def.lightLevel === 'number' && Number.isFinite(def.lightLevel)
        ? Math.max(0.15, Math.min(1.6, def.lightLevel))
        : 0.9

      if (spec.mode === 'halo') {
        // Nudge toward camera slightly so the hanging lantern glass doesn't slice the halo quad
        const hx = bx + camTX * 0.18
        const hy = by + camTY * 0.18
        const hz = bz + camTZ * 0.18
        for (let sh = 0; sh < 2; sh++) {
          const isInner = sh === 1
          const rad = isInner ? spec.coreRadius : spec.radius
          const alpha = spec.baseAlpha * lvl * (isInner ? 1.05 : 0.72)
          const fracTag = isInner ? -2.0 : -1.0
          const baseV = vCount

          for (let ci = 0; ci < 4; ci++) {
            const dx = (ci === 1 || ci === 2) ? 1.0 : -1.0
            const dy = ci >= 2 ? 1.0 : -1.0
            vBuf[vOff++] = hx + (camRX * dx + camUX * dy) * rad
            vBuf[vOff++] = hy + (camRY * dx + camUY * dy) * rad
            vBuf[vOff++] = hz + (camRZ * dx + camUZ * dy) * rad
            vBuf[vOff++] = dx; vBuf[vOff++] = dy; vBuf[vOff++] = 0.0
            vBuf[vOff++] = cr; vBuf[vOff++] = cg; vBuf[vOff++] = cb
            vBuf[vOff++] = alpha; vBuf[vOff++] = fracTag
            vCount++
          }
          iBuf[iOff++] = baseV;     iBuf[iOff++] = baseV + 1; iBuf[iOff++] = baseV + 2
          iBuf[iOff++] = baseV;     iBuf[iOff++] = baseV + 2; iBuf[iOff++] = baseV + 3
        }
        continue
      }

      for (let sh = 0; sh < 2; sh++) {
        const isInner = sh === 1
        const rT = isInner ? spec.rTop * 0.55 : spec.rTop
        const rB = isInner ? spec.rBot * 0.42 : spec.rBot
        const len = isInner ? spec.length * 0.62 : spec.length
        const alpha = spec.baseAlpha * lvl * (isInner ? 0.68 : 1.0)
        const ny = (rB - rT) / len
        const invN = 1.0 / Math.hypot(1.0, ny)
        const nRad = invN
        const nYNorm = ny * invN
        const baseV = vCount

        for (let s = 0; s <= segs; s++) {
          const ang = s * step
          const ca = Math.cos(ang)
          const sa = Math.sin(ang)
          const nx = ca * nRad
          const nz = sa * nRad

          vBuf[vOff++] = bx + ca * rT; vBuf[vOff++] = by;       vBuf[vOff++] = bz + sa * rT
          vBuf[vOff++] = nx;           vBuf[vOff++] = nYNorm;   vBuf[vOff++] = nz
          vBuf[vOff++] = cr;           vBuf[vOff++] = cg;       vBuf[vOff++] = cb
          vBuf[vOff++] = alpha;        vBuf[vOff++] = 0.0

          vBuf[vOff++] = bx + ca * rB; vBuf[vOff++] = by - len; vBuf[vOff++] = bz + sa * rB
          vBuf[vOff++] = nx;           vBuf[vOff++] = nYNorm;   vBuf[vOff++] = nz
          vBuf[vOff++] = cr;           vBuf[vOff++] = cg;       vBuf[vOff++] = cb
          vBuf[vOff++] = alpha;        vBuf[vOff++] = 1.0

          vCount += 2
        }
        for (let s = 0; s < segs; s++) {
          const i0 = baseV + s * 2
          iBuf[iOff++] = i0;     iBuf[iOff++] = i0 + 1; iBuf[iOff++] = i0 + 2
          iBuf[iOff++] = i0 + 2; iBuf[iOff++] = i0 + 1; iBuf[iOff++] = i0 + 3
        }
      }
    }

    const L = this._lampBeamLocs
    gl.useProgram(this._lampBeamProgram)
    gl.uniformMatrix4fv(L.uProjection, false, projection)
    gl.uniformMatrix4fv(L.uView, false, view)
    gl.uniform3f(L.uCameraPos, camX, camY, camZ)
    gl.uniform1f(L.uFogNear, near)
    gl.uniform1f(L.uFogFar, far)
    gl.uniform1f(L.uRainAmount, rainAmount)
    gl.uniform1i(L.uBlackoutCount, bzCount)
    if (bzCount > 0) gl.uniform4fv(L.uBlackoutZones, this._blackoutUniformData)

    const vBytes = vOff * 4
    const iBytes = iOff * 4
    gl.bindBuffer(gl.ARRAY_BUFFER, this._lampBeamVbo)
    if (vBytes > this._lampBeamVboCap) {
      this._lampBeamVboCap = Math.max(vBytes, this._lampBeamVboCap * 2, 16384)
      gl.bufferData(gl.ARRAY_BUFFER, this._lampBeamVboCap, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vBuf.subarray(0, vOff))

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._lampBeamEbo)
    if (iBytes > this._lampBeamEboCap) {
      this._lampBeamEboCap = Math.max(iBytes, this._lampBeamEboCap * 2, 4096)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._lampBeamEboCap, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, iBuf.subarray(0, iOff))

    const stride = LAMP_BEAM_VERT_FLOATS * 4
    gl.enableVertexAttribArray(L.aPos)
    gl.enableVertexAttribArray(L.aNormal)
    gl.enableVertexAttribArray(L.aColor)
    gl.enableVertexAttribArray(L.aAlpha)
    gl.enableVertexAttribArray(L.aFrac)
    gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, stride, 0)
    gl.vertexAttribPointer(L.aNormal, 3, gl.FLOAT, false, stride, 12)
    gl.vertexAttribPointer(L.aColor, 3, gl.FLOAT, false, stride, 24)
    gl.vertexAttribPointer(L.aAlpha, 1, gl.FLOAT, false, stride, 36)
    gl.vertexAttribPointer(L.aFrac, 1, gl.FLOAT, false, stride, 40)

    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
    gl.depthMask(false)
    gl.drawElements(gl.TRIANGLES, iOff, gl.UNSIGNED_INT, 0)
    gl.depthMask(true)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.disable(gl.BLEND)
    gl.enable(gl.CULL_FACE)

    gl.disableVertexAttribArray(L.aPos)
    gl.disableVertexAttribArray(L.aNormal)
    gl.disableVertexAttribArray(L.aColor)
    gl.disableVertexAttribArray(L.aAlpha)
    gl.disableVertexAttribArray(L.aFrac)
  }

  _ensureClassicCarAssets() {
    if (this._carAssets && this._carProgram) return this._carAssets
    const gl = this.gl
    if (!this._carProgram) {
      const prog = createProgram(gl, CLASSIC_CAR_VS, CLASSIC_CAR_FS)
      this._carProgram = prog
      this._carLocs = {
        aPos: gl.getAttribLocation(prog, 'aPosition'),
        aNormal: gl.getAttribLocation(prog, 'aNormal'),
        aUV: gl.getAttribLocation(prog, 'aUV'),
        aFlags: gl.getAttribLocation(prog, 'aFlags'),
        aWheelTag: gl.getAttribLocation(prog, 'aWheelTag'),
        uProjection: gl.getUniformLocation(prog, 'uProjection'),
        uView: gl.getUniformLocation(prog, 'uView'),
        uModel: gl.getUniformLocation(prog, 'uModel'),
        uWheelAngle: gl.getUniformLocation(prog, 'uWheelAngle'),
        uWheelR: gl.getUniformLocation(prog, 'uWheelR'),
        uWheelZF: gl.getUniformLocation(prog, 'uWheelZF'),
        uWheelZR: gl.getUniformLocation(prog, 'uWheelZR'),
        uBodyPivotY: gl.getUniformLocation(prog, 'uBodyPivotY'),
        uBodyBounce: gl.getUniformLocation(prog, 'uBodyBounce'),
        uBodyPitch: gl.getUniformLocation(prog, 'uBodyPitch'),
        uBodyRoll: gl.getUniformLocation(prog, 'uBodyRoll'),
        uTex: gl.getUniformLocation(prog, 'uTex'),
        uPaintColor: gl.getUniformLocation(prog, 'uPaintColor'),
        uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
        uAmbientColor: gl.getUniformLocation(prog, 'uAmbientColor'),
        uSkyColor: gl.getUniformLocation(prog, 'uSkyColor'),
        uSkyLight: gl.getUniformLocation(prog, 'uSkyLight'),
        uStaticLight: gl.getUniformLocation(prog, 'uStaticLight'),
        uFogColor: gl.getUniformLocation(prog, 'uFogColor'),
        uFogNear: gl.getUniformLocation(prog, 'uFogNear'),
        uFogFar: gl.getUniformLocation(prog, 'uFogFar'),
        uPosterize: gl.getUniformLocation(prog, 'uPosterize'),
        uFlashlightPos: gl.getUniformLocation(prog, 'uFlashlightPos'),
        uFlashlightDir: gl.getUniformLocation(prog, 'uFlashlightDir'),
        uFlashlightOn: gl.getUniformLocation(prog, 'uFlashlightOn'),
        uLightsOut: gl.getUniformLocation(prog, 'uLightsOut'),
        uStrobeTime: gl.getUniformLocation(prog, 'uStrobeTime'),
        uBlackoutZones: gl.getUniformLocation(prog, 'uBlackoutZones'),
        uBlackoutCount: gl.getUniformLocation(prog, 'uBlackoutCount'),
      }
    }
    if (!this._carAssets) {
      const packVerts = (m) => {
        const vCount = m.vertexCount
        const packed = new Float32Array(vCount * 12)
        for (let i = 0; i < vCount; i++) {
          const o = i * 12
          packed[o + 0] = m.positions[i * 3 + 0]
          packed[o + 1] = m.positions[i * 3 + 1]
          packed[o + 2] = m.positions[i * 3 + 2]
          packed[o + 3] = m.normals[i * 3 + 0]
          packed[o + 4] = m.normals[i * 3 + 1]
          packed[o + 5] = m.normals[i * 3 + 2]
          packed[o + 6] = m.uvs[i * 2 + 0]
          packed[o + 7] = m.uvs[i * 2 + 1]
          packed[o + 8] = m.flags[i * 3 + 0]
          packed[o + 9] = m.flags[i * 3 + 1]
          packed[o + 10] = m.flags[i * 3 + 2]
          packed[o + 11] = m.wheelTags ? m.wheelTags[i] : 0
        }
        return packed
      }

      const styles = CLASSIC_CAR_STYLES.map((spec, si) => {
        const m = buildClassicCarMesh(si)
        const opIdx = []
        const glIdx = []
        for (let i = 0; i < m.indexCount; i += 3) {
          const a = m.indices[i], b = m.indices[i + 1], c = m.indices[i + 2]
          if (m.flags[a * 3 + 2] > 0.5 || m.flags[b * 3 + 2] > 0.5 || m.flags[c * 3 + 2] > 0.5) {
            glIdx.push(a, b, c)
          } else {
            opIdx.push(a, b, c)
          }
        }
        const vbo = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
        gl.bufferData(gl.ARRAY_BUFFER, packVerts(m), gl.STATIC_DRAW)

        const opaqueEbo = gl.createBuffer()
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, opaqueEbo)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(opIdx), gl.STATIC_DRAW)

        const glassEbo = gl.createBuffer()
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glassEbo)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(glIdx), gl.STATIC_DRAW)

        const dm = buildClassicCarDriverMesh(si)
        const driverVbo = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, driverVbo)
        gl.bufferData(gl.ARRAY_BUFFER, packVerts(dm), gl.STATIC_DRAW)

        const driverEbo = gl.createBuffer()
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, driverEbo)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, dm.indices, gl.STATIC_DRAW)

        return {
          spec,
          vbo,
          opaqueEbo,
          opaqueCount: opIdx.length,
          glassEbo,
          glassCount: glIdx.length,
          driverVbo,
          driverEbo,
          driverCount: dm.indexCount,
        }
      })

      const um = buildUtilityTruckMesh()
      const uOpIdx = []
      const uGlIdx = []
      for (let i = 0; i < um.indexCount; i += 3) {
        const a = um.indices[i], b = um.indices[i + 1], c = um.indices[i + 2]
        if (um.flags[a * 3 + 2] > 0.5 || um.flags[b * 3 + 2] > 0.5 || um.flags[c * 3 + 2] > 0.5) {
          uGlIdx.push(a, b, c)
        } else {
          uOpIdx.push(a, b, c)
        }
      }
      const uVbo = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, uVbo)
      gl.bufferData(gl.ARRAY_BUFFER, packVerts(um), gl.STATIC_DRAW)

      const uOpaqueEbo = gl.createBuffer()
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, uOpaqueEbo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(uOpIdx), gl.STATIC_DRAW)

      const uGlassEbo = gl.createBuffer()
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, uGlassEbo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(uGlIdx), gl.STATIC_DRAW)

      const pickupStyle = styles[3] || styles[styles.length - 1]
      const utilityTruck = {
        spec: UTILITY_TRUCK_SPEC,
        vbo: uVbo,
        opaqueEbo: uOpaqueEbo,
        opaqueCount: uOpIdx.length,
        glassEbo: uGlassEbo,
        glassCount: uGlIdx.length,
        driverVbo: pickupStyle.driverVbo,
        driverEbo: pickupStyle.driverEbo,
        driverCount: pickupStyle.driverCount,
      }

      const mm = buildMailTruckMesh()
      const mOpIdx = []
      const mGlIdx = []
      for (let i = 0; i < mm.indices.length; i += 3) {
        const a = mm.indices[i], b = mm.indices[i + 1], c = mm.indices[i + 2]
        if (mm.flags[a * 3 + 2] > 0.5) {
          mGlIdx.push(a, b, c)
        } else {
          mOpIdx.push(a, b, c)
        }
      }
      const mVbo = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, mVbo)
      gl.bufferData(gl.ARRAY_BUFFER, packVerts(mm), gl.STATIC_DRAW)

      const mOpaqueEbo = gl.createBuffer()
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mOpaqueEbo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(mOpIdx), gl.STATIC_DRAW)

      const mGlassEbo = gl.createBuffer()
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mGlassEbo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(mGlIdx), gl.STATIC_DRAW)

      const mailTruck = {
        spec: MAIL_TRUCK_SPEC,
        vbo: mVbo,
        opaqueEbo: mOpaqueEbo,
        opaqueCount: mOpIdx.length,
        glassEbo: mGlassEbo,
        glassCount: mGlIdx.length,
        driverVbo: null,
        driverEbo: null,
        driverCount: 0,
      }

      const texEntry = this.atlas.loadEntityTexture('classic_car.png')
      const utilityTexEntry = this.atlas.loadEntityTexture('velum_utility_truck.png')
      const mailTexEntry = this.atlas.loadEntityTexture('mail_truck.png')
      this._carAssets = {
        styles,
        utilityTruck,
        mailTruck,
        texture: texEntry?.texture || null,
        utilityTexEntry,
        utilityTexture: utilityTexEntry?.texture || null,
        mailTexEntry,
        mailTexture: mailTexEntry?.texture || null,
      }
    }
    return this._carAssets
  }

  _renderClassicCars(queue, world, projection, view, camX, camY, camZ, settings, flashlight, amb, sky, fc, near, far, lightsOutFlag, bzCount, ambientCars = null, elapsedTime = 0) {
    const gl = this.gl
    const assets = this._ensureClassicCarAssets()
    if (!assets || !assets.texture) return
    const utilityTex = assets.utilityTexEntry?.texture || assets.utilityTexture || assets.texture
    assets.utilityTexture = utilityTex
    const mailTex = assets.mailTexEntry?.texture || assets.mailTexture || assets.texture
    assets.mailTexture = mailTex
    const L = this._carLocs
    const stride = 12 * Float32Array.BYTES_PER_ELEMENT

    gl.useProgram(this._carProgram)
    gl.uniformMatrix4fv(L.uProjection, false, projection)
    gl.uniformMatrix4fv(L.uView, false, view)
    gl.uniform3f(L.uCamPos, camX, camY, camZ)
    gl.uniform3f(L.uAmbientColor, amb[0], amb[1], amb[2])
    gl.uniform3f(L.uSkyColor, sky[0], sky[1], sky[2])
    gl.uniform3f(L.uFogColor, fc[0], fc[1], fc[2])
    gl.uniform1f(L.uFogNear, near)
    gl.uniform1f(L.uFogFar, far)
    gl.uniform1f(L.uPosterize, settings.retroShader ? 1.0 : 0.0)
    gl.uniform1f(L.uLightsOut, lightsOutFlag ? 1.0 : 0.0)
    gl.uniform1f(L.uStrobeTime, elapsedTime || performance.now() * 0.001)
    gl.uniform1i(L.uBlackoutCount, bzCount)
    if (bzCount > 0) gl.uniform4fv(L.uBlackoutZones, this._blackoutUniformData)
    setFlashlightUniforms(gl, {
      uFlashlightPos: L.uFlashlightPos,
      uFlashlightDir: L.uFlashlightDir,
      uFlashlightOn: L.uFlashlightOn,
    }, flashlight)

    gl.activeTexture(gl.TEXTURE0)
    let boundTex = assets.texture
    gl.bindTexture(gl.TEXTURE_2D, boundTex)
    gl.uniform1i(L.uTex, 0)
    const bindCarTex = (tex) => {
      if (boundTex === tex || !tex) return
      boundTex = tex
      gl.bindTexture(gl.TEXTURE_2D, tex)
    }

    gl.enableVertexAttribArray(L.aPos)
    gl.enableVertexAttribArray(L.aNormal)
    gl.enableVertexAttribArray(L.aUV)
    gl.enableVertexAttribArray(L.aFlags)
    gl.enableVertexAttribArray(L.aWheelTag)

    let boundVbo = null
    const bindCarVbo = (vbo) => {
      if (boundVbo === vbo) return
      boundVbo = vbo
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(L.aNormal, 3, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(L.aUV, 2, gl.FLOAT, false, stride, 6 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(L.aFlags, 3, gl.FLOAT, false, stride, 8 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(L.aWheelTag, 1, gl.FLOAT, false, stride, 11 * Float32Array.BYTES_PER_ELEMENT)
    }

    gl.disable(gl.CULL_FACE)
    const cell = this._carCellScratch || (this._carCellScratch = createLightCellRecord())
    const dynMat = this._carDynMatScratch || (this._carDynMatScratch = mat4.create())
    const fillAmbientMat = (car) => {
      const cy = Math.cos(car.yaw || 0)
      const sy = Math.sin(car.yaw || 0)
      dynMat[0] = cy;  dynMat[1] = 0; dynMat[2] = -sy; dynMat[3] = 0
      dynMat[4] = 0;   dynMat[5] = 1; dynMat[6] = 0;   dynMat[7] = 0
      dynMat[8] = sy;  dynMat[9] = 0; dynMat[10] = cy; dynMat[11] = 0
      dynMat[12] = car.x; dynMat[13] = car.y; dynMat[14] = car.z; dynMat[15] = 1
      return dynMat
    }
    const setStyleUniforms = (spec) => {
      gl.uniform1f(L.uWheelR, spec.wheelR)
      gl.uniform1f(L.uWheelZF, spec.wheelZF)
      gl.uniform1f(L.uWheelZR, spec.wheelZR)
      gl.uniform1f(L.uBodyPivotY, spec.bodyPivotY)
    }
    const styleCount = assets.styles.length
    const isUtilityBe = (be) => Registry.getBlock(be.blockId)?.customMesh === 'velum_utility_truck'
    const isMailBe = (be) => Registry.getBlock(be.blockId)?.customMesh === 'mail_truck'

    // Pass 1: Opaque body, chrome, wheels, interior, lights (+ seated driver ONLY on ambientCars)
    gl.uniform1f(L.uWheelAngle, 0)
    gl.uniform1f(L.uBodyBounce, 0)
    gl.uniform1f(L.uBodyPitch, 0)
    gl.uniform1f(L.uBodyRoll, 0)
    for (let i = 0; i < queue.length; i++) {
      const be = queue[i]
      const isUtil = isUtilityBe(be)
      const isMail = !isUtil && isMailBe(be)
      const st = isUtil ? assets.utilityTruck : (isMail ? assets.mailTruck : assets.styles[getClassicCarBodyStyle(be.meta) % styleCount])
      const rgb = isUtil ? UTILITY_TRUCK_SPEC.paintRgb : (isMail ? MAIL_TRUCK_SPEC.paintRgb : getClassicCarColor(be.meta).rgb)
      bindCarTex(isUtil ? utilityTex : (isMail ? mailTex : assets.texture))
      this._getBlockCellLighting(world, be.x, be.y, be.z, cell)
      const baseMat = this._facingMats[be.meta & 3]
      baseMat[12] = be.x + 0.5
      baseMat[13] = be.y
      baseMat[14] = be.z + 0.5
      bindCarVbo(st.vbo)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, st.opaqueEbo)
      setStyleUniforms(st.spec)
      gl.uniformMatrix4fv(L.uModel, false, baseMat)
      gl.uniform3f(L.uPaintColor, rgb[0], rgb[1], rgb[2])
      gl.uniform1f(L.uSkyLight, cell.sky || 0)
      gl.uniform3f(L.uStaticLight, cell.sr + cell.fsr * 0.5, cell.sg + cell.fsg * 0.5, cell.sb + cell.fsb * 0.5)
      gl.drawElements(gl.TRIANGLES, st.opaqueCount, gl.UNSIGNED_INT, 0)
    }
    if (ambientCars) {
      for (let i = 0; i < ambientCars.length; i++) {
        const car = ambientCars[i]
        const isUtil = Boolean(car.isUtilityTruck)
        const st = isUtil ? assets.utilityTruck : assets.styles[((car.styleIdx | 0) % styleCount + styleCount) % styleCount]
        const rgb = isUtil ? UTILITY_TRUCK_SPEC.paintRgb : getClassicCarColor((car.colorIdx & 15) << 4).rgb
        bindCarTex(isUtil ? utilityTex : assets.texture)
        this._getBlockCellLighting(world, Math.floor(car.x), Math.floor(car.y), Math.floor(car.z), cell)
        const skyLight = (world?.dimension === 'prologue' && (Math.abs(car.x) > 50 || Math.abs(car.z) > 56)) ? Math.max(cell.sky || 0, 0.92) : (cell.sky || 0)
        const mMat = fillAmbientMat(car)
        const staticR = cell.sr + cell.fsr * 0.5
        const staticG = cell.sg + cell.fsg * 0.5
        const staticB = cell.sb + cell.fsb * 0.5
        setStyleUniforms(st.spec)
        gl.uniform1f(L.uWheelAngle, car.wheelAngle || 0)
        gl.uniform1f(L.uBodyBounce, car.bodyBounce || 0)
        gl.uniform1f(L.uBodyPitch, car.bodyPitch || 0)
        gl.uniform1f(L.uBodyRoll, car.bodyRoll || 0)
        gl.uniformMatrix4fv(L.uModel, false, mMat)
        gl.uniform3f(L.uPaintColor, rgb[0], rgb[1], rgb[2])
        gl.uniform1f(L.uSkyLight, skyLight)
        gl.uniform3f(L.uStaticLight, staticR, staticG, staticB)
        bindCarVbo(st.vbo)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, st.opaqueEbo)
        gl.drawElements(gl.TRIANGLES, st.opaqueCount, gl.UNSIGNED_INT, 0)
        // Seated driver silhouette inside driving cars (hidden on empty ghost cars in B1 garage)
        if (!car.driverless && st.driverCount > 0) {
          bindCarTex(assets.texture)
          bindCarVbo(st.driverVbo)
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, st.driverEbo)
          gl.drawElements(gl.TRIANGLES, st.driverCount, gl.UNSIGNED_INT, 0)
        }
      }
    }

    // Pass 2: Translucent tinted glass windows (interior & driver silhouette visible through!)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    gl.uniform1f(L.uWheelAngle, 0)
    gl.uniform1f(L.uBodyBounce, 0)
    gl.uniform1f(L.uBodyPitch, 0)
    gl.uniform1f(L.uBodyRoll, 0)
    for (let i = 0; i < queue.length; i++) {
      const be = queue[i]
      const isUtil = isUtilityBe(be)
      const isMail = !isUtil && isMailBe(be)
      const st = isUtil ? assets.utilityTruck : (isMail ? assets.mailTruck : assets.styles[getClassicCarBodyStyle(be.meta) % styleCount])
      if (st.glassCount <= 0) continue
      const rgb = isUtil ? UTILITY_TRUCK_SPEC.paintRgb : (isMail ? MAIL_TRUCK_SPEC.paintRgb : getClassicCarColor(be.meta).rgb)
      bindCarTex(isUtil ? utilityTex : (isMail ? mailTex : assets.texture))
      this._getBlockCellLighting(world, be.x, be.y, be.z, cell)
      const baseMat = this._facingMats[be.meta & 3]
      baseMat[12] = be.x + 0.5
      baseMat[13] = be.y
      baseMat[14] = be.z + 0.5
      bindCarVbo(st.vbo)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, st.glassEbo)
      setStyleUniforms(st.spec)
      gl.uniformMatrix4fv(L.uModel, false, baseMat)
      gl.uniform3f(L.uPaintColor, rgb[0], rgb[1], rgb[2])
      gl.uniform1f(L.uSkyLight, cell.sky || 0)
      gl.uniform3f(L.uStaticLight, cell.sr + cell.fsr * 0.5, cell.sg + cell.fsg * 0.5, cell.sb + cell.fsb * 0.5)
      gl.drawElements(gl.TRIANGLES, st.glassCount, gl.UNSIGNED_INT, 0)
    }
    if (ambientCars) {
      for (let i = 0; i < ambientCars.length; i++) {
        const car = ambientCars[i]
        const isUtil = Boolean(car.isUtilityTruck)
        const st = isUtil ? assets.utilityTruck : assets.styles[((car.styleIdx | 0) % styleCount + styleCount) % styleCount]
        if (st.glassCount <= 0) continue
        const rgb = isUtil ? UTILITY_TRUCK_SPEC.paintRgb : getClassicCarColor((car.colorIdx & 15) << 4).rgb
        bindCarTex(isUtil ? utilityTex : assets.texture)
        this._getBlockCellLighting(world, Math.floor(car.x), Math.floor(car.y), Math.floor(car.z), cell)
        const skyLight = (world?.dimension === 'prologue' && (Math.abs(car.x) > 50 || Math.abs(car.z) > 56)) ? Math.max(cell.sky || 0, 0.92) : (cell.sky || 0)
        bindCarVbo(st.vbo)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, st.glassEbo)
        setStyleUniforms(st.spec)
        gl.uniform1f(L.uWheelAngle, car.wheelAngle || 0)
        gl.uniform1f(L.uBodyBounce, car.bodyBounce || 0)
        gl.uniform1f(L.uBodyPitch, car.bodyPitch || 0)
        gl.uniform1f(L.uBodyRoll, car.bodyRoll || 0)
        gl.uniformMatrix4fv(L.uModel, false, fillAmbientMat(car))
        gl.uniform3f(L.uPaintColor, rgb[0], rgb[1], rgb[2])
        gl.uniform1f(L.uSkyLight, skyLight)
        gl.uniform3f(L.uStaticLight, cell.sr + cell.fsr * 0.5, cell.sg + cell.fsg * 0.5, cell.sb + cell.fsb * 0.5)
        gl.drawElements(gl.TRIANGLES, st.glassCount, gl.UNSIGNED_INT, 0)
      }
    }
    gl.depthMask(true)
    gl.disable(gl.BLEND)

    gl.disableVertexAttribArray(L.aPos)
    gl.disableVertexAttribArray(L.aNormal)
    gl.disableVertexAttribArray(L.aUV)
    gl.disableVertexAttribArray(L.aFlags)
    gl.disableVertexAttribArray(L.aWheelTag)
    gl.enable(gl.CULL_FACE)
  }

  _renderDoorBadges(queue, projection, view, settings, flashlight, amb, sky, fc, near, far, elapsedTime, lightsOutFlag, franticFlag, bzCount) {
    const gl = this.gl
    let totalDigits = 0
    for (let i = 0; i < queue.length; i++) {
      totalDigits += queue[i].text.length
    }
    if (totalDigits === 0) return

    const maxQuads = totalDigits * 2
    const needVertFloats = maxQuads * 4 * BADGE_VERT_FLOATS
    const needIdxCount = maxQuads * 6
    if (this._badgeVertScratch.length < needVertFloats) {
      this._badgeVertScratch = new Float32Array(Math.max(needVertFloats, this._badgeVertScratch.length * 2))
    }
    if (this._badgeIdxScratch.length < needIdxCount) {
      this._badgeIdxScratch = new Uint32Array(Math.max(needIdxCount, this._badgeIdxScratch.length * 2))
    }

    const verts = this._badgeVertScratch
    const indices = this._badgeIdxScratch
    const corner = this._badgeCornerScratch

    let passStart = 0
    while (passStart < queue.length) {
      while (passStart < queue.length && queue[passStart].drawn) passStart++
      if (passStart >= queue.length) break
      const batchTex = queue[passStart].badge.texture
      let vOff = 0
      let iOff = 0
      let vBase = 0
      let nextStart = queue.length

      for (let qi = passStart; qi < queue.length; qi++) {
        const item = queue[qi]
        if (item.drawn) continue
        if (item.badge.texture !== batchTex) {
          if (nextStart === queue.length) nextStart = qi
          continue
        }
        item.drawn = true
        const b = item.badge
        const m = item.matrix
        const txt = item.text
        const lc = item.light
        const n = txt.length
        const charGlyphs = b.charGlyphs
        let totalW = 0
        let validCount = 0
        for (let di = 0; di < n; di++) {
          const g = charGlyphs.get(txt[di])
          if (!g) continue
          if (validCount > 0) totalW += b.digitGap
          totalW += g.width
          validCount++
        }
        if (validCount === 0) continue

        // World-space normal of the panel +Z face -> exact normal-block directional shade
        const fnx = m[8]
        const fny = m[9]
        const fnz = m[10]
        const frontShade = shadeFromNormal(fnx, fny, fnz)
        const backShade = shadeFromNormal(-fnx, -fny, -fnz)

        const sr = lc.sr, sg = lc.sg, sb = lc.sb
        const fsr = lc.fsr, fsg = lc.fsg, fsb = lc.fsb
        const w0 = lc.w0, p0 = lc.p0, r0 = lc.r0, g0 = lc.g0, b0 = lc.b0
        const w1 = lc.w1, p1 = lc.p1, r1 = lc.r1, g1 = lc.g1, b1 = lc.b1
        const skyLightVal = lc.sky || 0

        const halfH = b.digitHeight * 0.5
        const yB = b.centerY - halfH
        const yT = b.centerY + halfH
        const zFront = b.zOffset
        const zBack = -b.zOffset
        let cursor = -totalW * 0.5

        const emitBadgeVert = (lx, ly, lz, u, v, shade) => {
          vec3.set(corner, lx, ly, lz)
          vec3.transformMat4(corner, corner, m)
          verts[vOff++] = corner[0]; verts[vOff++] = corner[1]; verts[vOff++] = corner[2]
          verts[vOff++] = u; verts[vOff++] = v; verts[vOff++] = shade
          verts[vOff++] = sr; verts[vOff++] = sg; verts[vOff++] = sb
          verts[vOff++] = fsr; verts[vOff++] = fsg; verts[vOff++] = fsb
          verts[vOff++] = w0; verts[vOff++] = p0; verts[vOff++] = r0; verts[vOff++] = g0; verts[vOff++] = b0
          verts[vOff++] = w1; verts[vOff++] = p1; verts[vOff++] = r1; verts[vOff++] = g1; verts[vOff++] = b1
          verts[vOff++] = skyLightVal
        }

        for (let di = 0; di < n; di++) {
          const g = charGlyphs.get(txt[di])
          if (!g) continue
          const w = g.width
          const u0 = g.u0
          const u1 = g.u1
          const v0 = g.v0
          const v1 = g.v1

          // Front (+Z) face
          const fxL = b.centerX + cursor
          const fxR = fxL + w
          emitBadgeVert(fxL, yB, zFront, u0, v1, frontShade)
          emitBadgeVert(fxR, yB, zFront, u1, v1, frontShade)
          emitBadgeVert(fxR, yT, zFront, u1, v0, frontShade)
          emitBadgeVert(fxL, yT, zFront, u0, v0, frontShade)
          indices[iOff++] = vBase; indices[iOff++] = vBase + 1; indices[iOff++] = vBase + 2
          indices[iOff++] = vBase; indices[iOff++] = vBase + 2; indices[iOff++] = vBase + 3
          vBase += 4

          // Back (-Z) face (mirrored X so numerals read left-to-right from hallway/room side)
          const bxL = b.centerX - cursor
          const bxR = bxL - w
          emitBadgeVert(bxL, yB, zBack, u0, v1, backShade)
          emitBadgeVert(bxR, yB, zBack, u1, v1, backShade)
          emitBadgeVert(bxR, yT, zBack, u1, v0, backShade)
          emitBadgeVert(bxL, yT, zBack, u0, v0, backShade)
          indices[iOff++] = vBase; indices[iOff++] = vBase + 1; indices[iOff++] = vBase + 2
          indices[iOff++] = vBase; indices[iOff++] = vBase + 2; indices[iOff++] = vBase + 3
          vBase += 4

          cursor += w + b.digitGap
        }
      }

      if (iOff > 0) {
        gl.useProgram(this._badgeProgram)
        gl.uniformMatrix4fv(this._buProjection, false, projection)
        gl.uniformMatrix4fv(this._buView, false, view)
        gl.uniform3f(this._buAmbientColor, amb[0], amb[1], amb[2])
        gl.uniform3f(this._buSkyColor, sky[0], sky[1], sky[2])
        gl.uniform3f(this._buFogColor, fc[0], fc[1], fc[2])
        gl.uniform1f(this._buFogNear, near)
        gl.uniform1f(this._buFogFar, far)
        gl.uniform1f(this._buPosterize, settings.retroShader ? 1.0 : 0.0)
        gl.uniform1f(this._buTime, elapsedTime)
        setFlashlightUniforms(gl, {
          uFlashlightPos: this._buFlashlightPos,
          uFlashlightDir: this._buFlashlightDir,
          uFlashlightOn: this._buFlashlightOn,
        }, flashlight)
        gl.uniform1f(this._buLightsOut, lightsOutFlag ? 1.0 : 0.0)
        gl.uniform1f(this._buFranticFlash, franticFlag ? 1.0 : 0.0)
        gl.uniform1i(this._buBlackoutCount, bzCount)
        if (bzCount > 0) {
          gl.uniform4fv(this._buBlackoutZones, this._blackoutUniformData)
        }

        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, batchTex)
        gl.uniform1i(this._buTex, 0)

        const stride = BADGE_VERT_FLOATS * Float32Array.BYTES_PER_ELEMENT
        const vView = verts.subarray(0, vOff)
        gl.bindBuffer(gl.ARRAY_BUFFER, this._badgeVbo)
        if (vView.byteLength > this._badgeVboCapBytes) {
          this._badgeVboCapBytes = Math.max(vView.byteLength, verts.byteLength)
          gl.bufferData(gl.ARRAY_BUFFER, this._badgeVboCapBytes, gl.DYNAMIC_DRAW)
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, vView)

        gl.enableVertexAttribArray(this._bPos)
        gl.enableVertexAttribArray(this._bUV)
        gl.enableVertexAttribArray(this._bShade)
        gl.enableVertexAttribArray(this._bStaticLight)
        gl.enableVertexAttribArray(this._bStaticFlashLight)
        gl.enableVertexAttribArray(this._bLight0)
        gl.enableVertexAttribArray(this._bLight0Color)
        gl.enableVertexAttribArray(this._bLight1)
        gl.enableVertexAttribArray(this._bLight1Color)
        gl.enableVertexAttribArray(this._bSkyLight)
        gl.vertexAttribPointer(this._bPos, 3, gl.FLOAT, false, stride, 0)
        gl.vertexAttribPointer(this._bUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this._bShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this._bStaticLight, 3, gl.FLOAT, false, stride, 6 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this._bStaticFlashLight, 3, gl.FLOAT, false, stride, 9 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this._bLight0, 2, gl.FLOAT, false, stride, 12 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this._bLight0Color, 3, gl.FLOAT, false, stride, 14 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this._bLight1, 2, gl.FLOAT, false, stride, 17 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this._bLight1Color, 3, gl.FLOAT, false, stride, 19 * Float32Array.BYTES_PER_ELEMENT)
        gl.vertexAttribPointer(this._bSkyLight, 1, gl.FLOAT, false, stride, 22 * Float32Array.BYTES_PER_ELEMENT)

        const iView = indices.subarray(0, iOff)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._badgeEbo)
        if (iView.byteLength > this._badgeEboCapBytes) {
          this._badgeEboCapBytes = Math.max(iView.byteLength, indices.byteLength)
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._badgeEboCapBytes, gl.DYNAMIC_DRAW)
        }
        gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, iView)

        gl.drawElements(gl.TRIANGLES, iOff, gl.UNSIGNED_INT, 0)

        gl.disableVertexAttribArray(this._bPos)
        gl.disableVertexAttribArray(this._bUV)
        gl.disableVertexAttribArray(this._bShade)
        gl.disableVertexAttribArray(this._bStaticLight)
        gl.disableVertexAttribArray(this._bStaticFlashLight)
        gl.disableVertexAttribArray(this._bLight0)
        gl.disableVertexAttribArray(this._bLight0Color)
        gl.disableVertexAttribArray(this._bLight1)
        gl.disableVertexAttribArray(this._bLight1Color)
        gl.disableVertexAttribArray(this._bSkyLight)
      }

      if (nextStart >= queue.length) break
      passStart = nextStart
    }
  }

  _ensureStovePanResources() {
    if (this._stovePanProgram) return
    const gl = this.gl
    const prog = createProgram(gl, STOVE_PAN_VS, STOVE_PAN_FS)
    this._stovePanProgram = prog
    this._stovePanLocs = {
      aPos: gl.getAttribLocation(prog, 'aPosition'),
      aColor: gl.getAttribLocation(prog, 'aColor'),
      aShade: gl.getAttribLocation(prog, 'aShade'),
      aEmissive: gl.getAttribLocation(prog, 'aEmissive'),
      aStaticLight: gl.getAttribLocation(prog, 'aStaticLight'),
      aSkyLight: gl.getAttribLocation(prog, 'aSkyLight'),
      uProjection: gl.getUniformLocation(prog, 'uProjection'),
      uView: gl.getUniformLocation(prog, 'uView'),
      uAmbientColor: gl.getUniformLocation(prog, 'uAmbientColor'),
      uSkyColor: gl.getUniformLocation(prog, 'uSkyColor'),
      uFogColor: gl.getUniformLocation(prog, 'uFogColor'),
      uFogNear: gl.getUniformLocation(prog, 'uFogNear'),
      uFogFar: gl.getUniformLocation(prog, 'uFogFar'),
      uPosterize: gl.getUniformLocation(prog, 'uPosterize'),
      uFlashlightPos: gl.getUniformLocation(prog, 'uFlashlightPos'),
      uFlashlightDir: gl.getUniformLocation(prog, 'uFlashlightDir'),
      uFlashlightOn: gl.getUniformLocation(prog, 'uFlashlightOn'),
      uBlackoutZones: gl.getUniformLocation(prog, 'uBlackoutZones'),
      uBlackoutCount: gl.getUniformLocation(prog, 'uBlackoutCount'),
    }
    this._stovePanVerts = new Float32Array(256 * STOVE_PAN_VERT_FLOATS)
    this._stovePanIdx = new Uint32Array(512 * 3)
    this._stovePanVbo = gl.createBuffer()
    this._stovePanEbo = gl.createBuffer()
    this._stovePanVboCapBytes = this._stovePanVerts.byteLength
    this._stovePanEboCapBytes = this._stovePanIdx.byteLength
    gl.bindBuffer(gl.ARRAY_BUFFER, this._stovePanVbo)
    gl.bufferData(gl.ARRAY_BUFFER, this._stovePanVboCapBytes, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._stovePanEbo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._stovePanEboCapBytes, gl.DYNAMIC_DRAW)
    this._stoveItemVerts = new Float32Array(128 * BADGE_VERT_FLOATS)
    this._stoveItemIdx = new Uint32Array(64 * 6)
  }

  _renderActiveStoves(world, projection, view, camX, camY, camZ, settings, frustumPlanes, flashlight, amb, sky, fc, near, far, elapsedTime, lightsOutFlag, franticFlag, bzCount, maxEntityDistSq) {
    const stoveStates = world?.stoveStates
    if (!stoveStates || stoveStates.size === 0 || !this.atlas?.texture) return
    const gl = this.gl
    const maxDistSq = Math.min(maxEntityDistSq, 48 * 48)
    const S = 1 / 16
    const PAN_SEGMENTS = 12

    // Gather visible stoves that hold an active input (cooking) or waiting output item
    let activeList = null
    for (const [key, st] of stoveStates.entries()) {
      if (!st) continue
      const displayEntry = st.input || st.output
      if (!displayEntry || !displayEntry.id) continue
      const parts = key.split(',')
      if (parts.length !== 3) continue
      const bx = parts[0] | 0
      const by = parts[1] | 0
      const bz = parts[2] | 0
      const dx = bx + 0.5 - camX
      const dy = by + 1.0 - camY
      const dz = bz + 0.5 - camZ
      if (dx * dx + dy * dy + dz * dz > maxDistSq) continue
      if (frustumPlanes && !isBoxInFrustum(frustumPlanes, bx - 0.3, by + 0.6, bz - 0.3, bx + 1.3, by + 1.35, bz + 1.3)) continue
      const blockId = world.getBlock(bx, by, bz)
      if (!blockId) continue
      const bDef = Registry.getBlock(blockId)
      if (bDef?.interact?.ui !== 'stove') continue
      const meta = world.getBlockMeta(bx, by, bz)
      if (!activeList) activeList = []
      activeList.push({ bx, by, bz, facing: meta & 3, isCooking: Boolean(st.input), displayId: displayEntry.id })
    }
    if (!activeList || activeList.length === 0) return

    this._ensureStovePanResources()

    // Exact max geometry per stove: 238 pan+flame vertices, 390 indices; 2 item quads (8 verts, 12 indices)
    const needPanVerts = activeList.length * 260 * STOVE_PAN_VERT_FLOATS
    const needPanIdx = activeList.length * 420
    if (this._stovePanVerts.length < needPanVerts) {
      this._stovePanVerts = new Float32Array(Math.max(needPanVerts, this._stovePanVerts.length * 2))
    }
    if (this._stovePanIdx.length < needPanIdx) {
      this._stovePanIdx = new Uint32Array(Math.max(needPanIdx, this._stovePanIdx.length * 2))
    }
    const needItemVerts = activeList.length * 8 * BADGE_VERT_FLOATS
    const needItemIdx = activeList.length * 12
    if (this._stoveItemVerts.length < needItemVerts) {
      this._stoveItemVerts = new Float32Array(Math.max(needItemVerts, this._stoveItemVerts.length * 2))
    }
    if (this._stoveItemIdx.length < needItemIdx) {
      this._stoveItemIdx = new Uint32Array(Math.max(needItemIdx, this._stoveItemIdx.length * 2))
    }

    const pVerts = this._stovePanVerts
    const pIdx = this._stovePanIdx
    let pvOff = 0
    let piOff = 0
    let pvBase = 0

    const iVerts = this._stoveItemVerts
    const iIdx = this._stoveItemIdx
    let ivOff = 0
    let iiOff = 0
    let ivBase = 0

    const cell = this._stoveCellScratch
    const cellAbove = this._stoveCellAboveScratch

    // Matches blockbench.js rotatePointFacing() around stove block center (0.5, y, 0.5)
    const toWorldXZ = (bx, bz, lxPx, lzPx, facing) => {
      const dx = lxPx * S
      const dz = lzPx * S
      switch (facing) {
        case 1: return [bx + 0.5 - dz, bz + 0.5 + dx]
        case 2: return [bx + 0.5 - dx, bz + 0.5 - dz]
        case 3: return [bx + 0.5 + dz, bz + 0.5 - dx]
        default: return [bx + 0.5 + dx, bz + 0.5 + dz]
      }
    }

    const resolveDisplayUV = (id) => {
      const itemDef = Registry.getItem(id)
      if (itemDef) {
        if (itemDef.blockId) {
          const bDef = Registry.getBlock(itemDef.blockId)
          const tex = (bDef?.faces?.top || bDef?.faces?.all || {}).texture || bDef?.texture || itemDef.texture
          if (tex) {
            const uv = this.atlas.getUV(tex)
            if (uv && uv.u1 > uv.u0) return uv
          }
        }
        const uv = this.atlas.getItemUV(itemDef)
        if (uv && uv.u1 > uv.u0) return uv
      }
      const numId = Registry.getBlockNum(id)
      if (numId) {
        const bDef = Registry.getBlock(numId)
        const tex = (bDef?.faces?.top || bDef?.faces?.all || {}).texture || bDef?.texture
        if (tex) {
          const uv = this.atlas.getUV(tex)
          if (uv && uv.u1 > uv.u0) return uv
        }
      }
      return null
    }

    for (let si = 0; si < activeList.length; si++) {
      const item = activeList[si]
      const { bx, by, bz, facing, isCooking, displayId } = item

      // Sample room light at stove block and block directly above cooktop; keep the brighter cell
      const hasC0 = this._getBlockCellLighting(world, bx, by, bz, cell)
      const hasC1 = this._getBlockCellLighting(world, bx, by + 1, bz, cellAbove)
      let lc = cell
      if (hasC1) {
        const l0 = hasC0 ? (cell.sr + cell.sg + cell.sb + cell.sky * 2) : -1
        const l1 = cellAbove.sr + cellAbove.sg + cellAbove.sb + cellAbove.sky * 2
        if (l1 >= l0) lc = cellAbove
      } else if (!hasC0) {
        lc.sr = 0.4; lc.sg = 0.4; lc.sb = 0.4; lc.fsr = 0; lc.fsg = 0; lc.fsb = 0
        lc.w0 = 0; lc.p0 = -2; lc.r0 = 1; lc.g0 = 1; lc.b0 = 1
        lc.w1 = 0; lc.p1 = -2; lc.r1 = 1; lc.g1 = 1; lc.b1 = 1
        lc.sky = 0
      }
      const slR = lc.sr + lc.fsr * (lightsOutFlag ? 0 : 0.7)
      const slG = lc.sg + lc.fsg * (lightsOutFlag ? 0 : 0.7)
      const slB = lc.sb + lc.fsb * (lightsOutFlag ? 0 : 0.7)
      const skyL = lc.sky || 0

      // Burner center on grate_fl (diner_stove.geo.json: x[-6,-1.4], z[-5.6,-1.0], top y=14.55)
      const cx = -3.7
      const cz = -3.3

      const pushPanVert = (lxPx, lyPx, lzPx, r, g, b, shade, emissive = 0.0) => {
        const [wx, wz] = toWorldXZ(bx, bz, lxPx, lzPx, facing)
        pVerts[pvOff++] = wx
        pVerts[pvOff++] = by + lyPx * S
        pVerts[pvOff++] = wz
        pVerts[pvOff++] = r
        pVerts[pvOff++] = g
        pVerts[pvOff++] = b
        pVerts[pvOff++] = shade
        pVerts[pvOff++] = emissive
        pVerts[pvOff++] = slR
        pVerts[pvOff++] = slG
        pVerts[pvOff++] = slB
        pVerts[pvOff++] = skyL
        return pvBase++
      }

      const pushPanQuad = (p0, p1, p2, p3, r, g, b, shade, emissive = 0.0) => {
        const i0 = pushPanVert(p0[0], p0[1], p0[2], r, g, b, shade, emissive)
        const i1 = pushPanVert(p1[0], p1[1], p1[2], r, g, b, shade, emissive)
        const i2 = pushPanVert(p2[0], p2[1], p2[2], r, g, b, shade, emissive)
        const i3 = pushPanVert(p3[0], p3[1], p3[2], r, g, b, shade, emissive)
        pIdx[piOff++] = i0; pIdx[piOff++] = i1; pIdx[piOff++] = i2
        pIdx[piOff++] = i0; pIdx[piOff++] = i2; pIdx[piOff++] = i3
      }

      // Active blue gas flame ring tucked cleanly beneath the skillet (zero grate z-fighting)
      if (isCooking) {
        const flick = 0.82 + 0.18 * Math.sin(elapsedTime * 21.0 + bx * 3.7 + bz * 5.3)
        const frIn = 1.95
        const frOut = 2.68 + 0.10 * Math.sin(elapsedTime * 15.0 + bx * 1.9)
        const fy = 14.59
        const fyTip = 14.63 + 0.03 * flick
        for (let seg = 0; seg < PAN_SEGMENTS; seg++) {
          const a0 = (seg / PAN_SEGMENTS) * Math.PI * 2
          const a1 = ((seg + 1) / PAN_SEGMENTS) * Math.PI * 2
          const c0 = Math.cos(a0), s0 = Math.sin(a0)
          const c1 = Math.cos(a1), s1 = Math.sin(a1)
          const alt = (seg & 1) ? 0.08 : 0.0
          pushPanQuad(
            [cx + c0 * frIn, fy, cz + s0 * frIn],
            [cx + c1 * frIn, fy, cz + s1 * frIn],
            [cx + c1 * frOut, fyTip, cz + s1 * frOut],
            [cx + c0 * frOut, fyTip, cz + s0 * frOut],
            0.18 + alt, 0.62 * flick + alt, 1.0, 1.0, 0.92
          )
        }
      }

      // Cast-iron skillet body (12-sided tapered walls, rim lip, oiled inner floor)
      const yBot = 14.68
      const yFloor = 14.90
      const yRim = 16.06
      const rBotOut = 2.95
      const rRimOut = 3.30
      const rRimIn = 2.86
      const rFloor = 2.58

      const floorR = isCooking ? 0.155 : 0.10
      const floorG = isCooking ? 0.135 : 0.10
      const floorB = isCooking ? 0.125 : 0.115

      // Center vertex for bottom cap and inner floor fan
      const centerBot = pushPanVert(cx, yBot, cz, 0.09, 0.09, 0.10, 0.78)
      const centerFloor = pushPanVert(cx, yFloor, cz, floorR, floorG, floorB, 1.0)
      let prevBot = -1, prevFloor = -1
      let firstBot = -1, firstFloor = -1

      for (let seg = 0; seg < PAN_SEGMENTS; seg++) {
        const a0 = (seg / PAN_SEGMENTS) * Math.PI * 2
        const a1 = ((seg + 1) / PAN_SEGMENTS) * Math.PI * 2
        const c0 = Math.cos(a0), s0 = Math.sin(a0)
        const c1 = Math.cos(a1), s1 = Math.sin(a1)
        const dirShade = 0.84 + 0.16 * ((c0 + s0) * 0.5 + 0.5)

        // Outer wall
        pushPanQuad(
          [cx + c0 * rBotOut, yBot, cz + s0 * rBotOut],
          [cx + c1 * rBotOut, yBot, cz + s1 * rBotOut],
          [cx + c1 * rRimOut, yRim, cz + s1 * rRimOut],
          [cx + c0 * rRimOut, yRim, cz + s0 * rRimOut],
          0.145, 0.145, 0.165, dirShade
        )
        // Top rim lip bevel
        pushPanQuad(
          [cx + c0 * rRimOut, yRim, cz + s0 * rRimOut],
          [cx + c1 * rRimOut, yRim, cz + s1 * rRimOut],
          [cx + c1 * rRimIn, yRim, cz + s1 * rRimIn],
          [cx + c0 * rRimIn, yRim, cz + s0 * rRimIn],
          0.255, 0.255, 0.285, 1.0
        )
        // Inner wall
        pushPanQuad(
          [cx + c0 * rRimIn, yRim, cz + s0 * rRimIn],
          [cx + c1 * rRimIn, yRim, cz + s1 * rRimIn],
          [cx + c1 * rFloor, yFloor, cz + s1 * rFloor],
          [cx + c0 * rFloor, yFloor, cz + s0 * rFloor],
          0.11, 0.105, 0.12, 0.88 + 0.12 * (1.0 - dirShade)
        )

        const botV = pushPanVert(cx + c0 * rBotOut, yBot, cz + s0 * rBotOut, 0.09, 0.09, 0.10, 0.78)
        const flrV = pushPanVert(cx + c0 * rFloor, yFloor, cz + s0 * rFloor, floorR, floorG, floorB, 1.0)
        if (firstBot === -1) {
          firstBot = botV
          firstFloor = flrV
        } else {
          pIdx[piOff++] = centerBot; pIdx[piOff++] = prevBot; pIdx[piOff++] = botV
          pIdx[piOff++] = centerFloor; pIdx[piOff++] = prevFloor; pIdx[piOff++] = flrV
        }
        prevBot = botV
        prevFloor = flrV
      }
      pIdx[piOff++] = centerBot; pIdx[piOff++] = prevBot; pIdx[piOff++] = firstBot
      pIdx[piOff++] = centerFloor; pIdx[piOff++] = prevFloor; pIdx[piOff++] = firstFloor

      // Cast-iron skillet handle angled toward front edge (clears neighboring grates & adjacent blocks)
      const hDirX = -0.34, hDirZ = -0.94
      const hPerpX = 0.94, hPerpZ = -0.34
      const hStart = 3.02
      const hEnd = 7.05
      const hHalfW0 = 0.48
      const hHalfW1 = 0.56
      const hy0B = 15.60, hy0T = 16.02
      const hy1B = 16.22, hy1T = 16.64

      const sL0 = [cx + hDirX * hStart - hPerpX * hHalfW0, hy0B, cz + hDirZ * hStart - hPerpZ * hHalfW0]
      const sR0 = [cx + hDirX * hStart + hPerpX * hHalfW0, hy0B, cz + hDirZ * hStart + hPerpZ * hHalfW0]
      const sL1 = [cx + hDirX * hStart - hPerpX * hHalfW0, hy0T, cz + hDirZ * hStart - hPerpZ * hHalfW0]
      const sR1 = [cx + hDirX * hStart + hPerpX * hHalfW0, hy0T, cz + hDirZ * hStart + hPerpZ * hHalfW0]
      const eL0 = [cx + hDirX * hEnd - hPerpX * hHalfW1, hy1B, cz + hDirZ * hEnd - hPerpZ * hHalfW1]
      const eR0 = [cx + hDirX * hEnd + hPerpX * hHalfW1, hy1B, cz + hDirZ * hEnd + hPerpZ * hHalfW1]
      const eL1 = [cx + hDirX * hEnd - hPerpX * hHalfW1, hy1T, cz + hDirZ * hEnd - hPerpZ * hHalfW1]
      const eR1 = [cx + hDirX * hEnd + hPerpX * hHalfW1, hy1T, cz + hDirZ * hEnd + hPerpZ * hHalfW1]

      pushPanQuad(sL1, sR1, eR1, eL1, 0.22, 0.21, 0.23, 1.0)  // top
      pushPanQuad(sL0, sR0, eR0, eL0, 0.10, 0.10, 0.115, 0.78) // bottom
      pushPanQuad(sL0, eL0, eL1, sL1, 0.15, 0.15, 0.17, 0.88)  // side L
      pushPanQuad(sR0, eR0, eR1, sR1, 0.15, 0.15, 0.17, 0.92)  // side R
      pushPanQuad(eL0, eR0, eR1, eL1, 0.19, 0.18, 0.20, 0.94)  // end cap

      // Item icon resting inside the skillet (subtle sizzle tremor when actively cooking)
      const uv = resolveDisplayUV(displayId)
      if (uv) {
        const halfIcon = 2.15
        const rot = 0.22
        const cr = Math.cos(rot)
        const srRot = Math.sin(rot)
        const sizzleY = isCooking ? Math.sin(elapsedTime * 28.0 + bx * 7.3 + bz * 4.1) * 0.025 : 0.0
        const pushItemVert = (lxPx, lyPx, lzPx, u, v, shade) => {
          const [wx, wz] = toWorldXZ(bx, bz, lxPx, lzPx, facing)
          iVerts[ivOff++] = wx
          iVerts[ivOff++] = by + lyPx * S
          iVerts[ivOff++] = wz
          iVerts[ivOff++] = u
          iVerts[ivOff++] = v
          iVerts[ivOff++] = shade
          iVerts[ivOff++] = lc.sr; iVerts[ivOff++] = lc.sg; iVerts[ivOff++] = lc.sb
          iVerts[ivOff++] = lc.fsr; iVerts[ivOff++] = lc.fsg; iVerts[ivOff++] = lc.fsb
          iVerts[ivOff++] = lc.w0; iVerts[ivOff++] = lc.p0; iVerts[ivOff++] = lc.r0; iVerts[ivOff++] = lc.g0; iVerts[ivOff++] = lc.b0
          iVerts[ivOff++] = lc.w1; iVerts[ivOff++] = lc.p1; iVerts[ivOff++] = lc.r1; iVerts[ivOff++] = lc.g1; iVerts[ivOff++] = lc.b1
          iVerts[ivOff++] = skyL
        }
        const emitIconSlice = (lyPx, shade) => {
          const corners = [
            [halfIcon, -halfIcon, uv.u0, uv.v1],
            [-halfIcon, -halfIcon, uv.u1, uv.v1],
            [-halfIcon, halfIcon, uv.u1, uv.v0],
            [halfIcon, halfIcon, uv.u0, uv.v0],
          ]
          for (let ci = 0; ci < 4; ci++) {
            const ox = corners[ci][0]
            const oz = corners[ci][1]
            const rx = cx + ox * cr - oz * srRot
            const rz = cz + ox * srRot + oz * cr
            pushItemVert(rx, lyPx, rz, corners[ci][2], corners[ci][3], shade)
          }
          iIdx[iiOff++] = ivBase; iIdx[iiOff++] = ivBase + 1; iIdx[iiOff++] = ivBase + 2
          iIdx[iiOff++] = ivBase; iIdx[iiOff++] = ivBase + 2; iIdx[iiOff++] = ivBase + 3
          ivBase += 4
        }
        // Lower thickness layer + crisp top item icon (strictly above pan floor y=14.90)
        emitIconSlice(15.05 + sizzleY, 0.72)
        emitIconSlice(15.16 + sizzleY, 1.0)
      }
    }

    // Pass 1: Draw all cast-iron skillets & active blue gas flame rings
    if (piOff > 0) {
      const L = this._stovePanLocs
      gl.useProgram(this._stovePanProgram)
      gl.uniformMatrix4fv(L.uProjection, false, projection)
      gl.uniformMatrix4fv(L.uView, false, view)
      gl.uniform3f(L.uAmbientColor, amb[0], amb[1], amb[2])
      gl.uniform3f(L.uSkyColor, sky[0], sky[1], sky[2])
      gl.uniform3f(L.uFogColor, fc[0], fc[1], fc[2])
      gl.uniform1f(L.uFogNear, near)
      gl.uniform1f(L.uFogFar, far)
      gl.uniform1f(L.uPosterize, settings.retroShader ? 1.0 : 0.0)
      setFlashlightUniforms(gl, L, flashlight)
      gl.uniform1i(L.uBlackoutCount, bzCount)
      if (bzCount > 0) {
        gl.uniform4fv(L.uBlackoutZones, this._blackoutUniformData)
      }

      const stride = STOVE_PAN_VERT_FLOATS * Float32Array.BYTES_PER_ELEMENT
      const vView = pVerts.subarray(0, pvOff)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._stovePanVbo)
      if (vView.byteLength > this._stovePanVboCapBytes) {
        this._stovePanVboCapBytes = Math.max(vView.byteLength, pVerts.byteLength)
        gl.bufferData(gl.ARRAY_BUFFER, this._stovePanVboCapBytes, gl.DYNAMIC_DRAW)
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vView)

      gl.enableVertexAttribArray(L.aPos)
      gl.enableVertexAttribArray(L.aColor)
      gl.enableVertexAttribArray(L.aShade)
      gl.enableVertexAttribArray(L.aEmissive)
      gl.enableVertexAttribArray(L.aStaticLight)
      gl.enableVertexAttribArray(L.aSkyLight)
      gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(L.aColor, 3, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(L.aShade, 1, gl.FLOAT, false, stride, 6 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(L.aEmissive, 1, gl.FLOAT, false, stride, 7 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(L.aStaticLight, 3, gl.FLOAT, false, stride, 8 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(L.aSkyLight, 1, gl.FLOAT, false, stride, 11 * Float32Array.BYTES_PER_ELEMENT)

      const iView = pIdx.subarray(0, piOff)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._stovePanEbo)
      if (iView.byteLength > this._stovePanEboCapBytes) {
        this._stovePanEboCapBytes = Math.max(iView.byteLength, pIdx.byteLength)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._stovePanEboCapBytes, gl.DYNAMIC_DRAW)
      }
      gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, iView)

      gl.drawElements(gl.TRIANGLES, piOff, gl.UNSIGNED_INT, 0)

      gl.disableVertexAttribArray(L.aPos)
      gl.disableVertexAttribArray(L.aColor)
      gl.disableVertexAttribArray(L.aShade)
      gl.disableVertexAttribArray(L.aEmissive)
      gl.disableVertexAttribArray(L.aStaticLight)
      gl.disableVertexAttribArray(L.aSkyLight)
    }

    // Pass 2: Draw crisp item icons inside the skillets using the existing atlas-lit badge shader
    if (iiOff > 0 && this._badgeProgram) {
      gl.useProgram(this._badgeProgram)
      gl.uniformMatrix4fv(this._buProjection, false, projection)
      gl.uniformMatrix4fv(this._buView, false, view)
      gl.uniform3f(this._buAmbientColor, amb[0], amb[1], amb[2])
      gl.uniform3f(this._buSkyColor, sky[0], sky[1], sky[2])
      gl.uniform3f(this._buFogColor, fc[0], fc[1], fc[2])
      gl.uniform1f(this._buFogNear, near)
      gl.uniform1f(this._buFogFar, far)
      gl.uniform1f(this._buPosterize, settings.retroShader ? 1.0 : 0.0)
      gl.uniform1f(this._buTime, elapsedTime)
      setFlashlightUniforms(gl, {
        uFlashlightPos: this._buFlashlightPos,
        uFlashlightDir: this._buFlashlightDir,
        uFlashlightOn: this._buFlashlightOn,
      }, flashlight)
      gl.uniform1f(this._buLightsOut, lightsOutFlag ? 1.0 : 0.0)
      gl.uniform1f(this._buFranticFlash, franticFlag ? 1.0 : 0.0)
      gl.uniform1i(this._buBlackoutCount, bzCount)
      if (bzCount > 0) {
        gl.uniform4fv(this._buBlackoutZones, this._blackoutUniformData)
      }

      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.atlas.texture)
      gl.uniform1i(this._buTex, 0)

      const stride = BADGE_VERT_FLOATS * Float32Array.BYTES_PER_ELEMENT
      const vView = iVerts.subarray(0, ivOff)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._badgeVbo)
      if (vView.byteLength > this._badgeVboCapBytes) {
        this._badgeVboCapBytes = Math.max(vView.byteLength, iVerts.byteLength)
        gl.bufferData(gl.ARRAY_BUFFER, this._badgeVboCapBytes, gl.DYNAMIC_DRAW)
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vView)

      gl.enableVertexAttribArray(this._bPos)
      gl.enableVertexAttribArray(this._bUV)
      gl.enableVertexAttribArray(this._bShade)
      gl.enableVertexAttribArray(this._bStaticLight)
      gl.enableVertexAttribArray(this._bStaticFlashLight)
      gl.enableVertexAttribArray(this._bLight0)
      gl.enableVertexAttribArray(this._bLight0Color)
      gl.enableVertexAttribArray(this._bLight1)
      gl.enableVertexAttribArray(this._bLight1Color)
      gl.enableVertexAttribArray(this._bSkyLight)
      gl.vertexAttribPointer(this._bPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(this._bUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this._bShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this._bStaticLight, 3, gl.FLOAT, false, stride, 6 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this._bStaticFlashLight, 3, gl.FLOAT, false, stride, 9 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this._bLight0, 2, gl.FLOAT, false, stride, 12 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this._bLight0Color, 3, gl.FLOAT, false, stride, 14 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this._bLight1, 2, gl.FLOAT, false, stride, 17 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this._bLight1Color, 3, gl.FLOAT, false, stride, 19 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this._bSkyLight, 1, gl.FLOAT, false, stride, 22 * Float32Array.BYTES_PER_ELEMENT)

      const iView = iIdx.subarray(0, iiOff)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._badgeEbo)
      if (iView.byteLength > this._badgeEboCapBytes) {
        this._badgeEboCapBytes = Math.max(iView.byteLength, iIdx.byteLength)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._badgeEboCapBytes, gl.DYNAMIC_DRAW)
      }
      gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, iView)

      gl.drawElements(gl.TRIANGLES, iiOff, gl.UNSIGNED_INT, 0)

      gl.disableVertexAttribArray(this._bPos)
      gl.disableVertexAttribArray(this._bUV)
      gl.disableVertexAttribArray(this._bShade)
      gl.disableVertexAttribArray(this._bStaticLight)
      gl.disableVertexAttribArray(this._bStaticFlashLight)
      gl.disableVertexAttribArray(this._bLight0)
      gl.disableVertexAttribArray(this._bLight0Color)
      gl.disableVertexAttribArray(this._bLight1)
      gl.disableVertexAttribArray(this._bLight1Color)
      gl.disableVertexAttribArray(this._bSkyLight)
    }
  }
}
