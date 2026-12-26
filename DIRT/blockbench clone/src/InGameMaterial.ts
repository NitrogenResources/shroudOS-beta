import * as THREE from 'three';

const IN_GAME_VS = /* glsl */ `
  attribute float aShade;
  attribute float aEmissive;

  varying vec2 vUV;
  varying float vShade;
  varying float vEmissive;
  varying vec3 vWorldPos;

  void main() {
    vec4 localPos = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      localPos = instanceMatrix * localPos;
    #endif
    vec4 worldPos = modelMatrix * localPos;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
    vUV = uv;
    vShade = aShade;
    vEmissive = aEmissive;
    vWorldPos = worldPos.xyz;
  }
`;

const IN_GAME_FS = /* glsl */ `
  uniform sampler2D uTex;
  uniform float uHasTex;
  uniform vec3 uAmbientColor;
  uniform vec3 uWorldLightColor;
  uniform float uEmissiveGlow;
  uniform float uEmissiveAlpha;
  uniform float uEmissiveBoost;
  uniform float uTime;
  uniform vec2 uTexSize;
  uniform vec4 uEmissiveAnim;
  uniform float uLightsOut;
  uniform float uLightsOutOff;
  uniform float uPosterize;
  uniform float uFlashlightOn;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform vec3 uSelectionTint;
  uniform float uSelectionStrength;
  uniform float uDimmed;

  varying vec2 vUV;
  varying float vShade;
  varying float vEmissive;
  varying vec3 vWorldPos;

  void main() {
    vec4 tex = uHasTex > 0.5 ? texture2D(uTex, vUV) : vec4(0.78, 0.80, 0.84, 1.0);
    if (uEmissiveAlpha < 0.5) {
      if (tex.a < 0.12) discard;
    } else if (uEmissiveAlpha > 1.5) {
      if (tex.a < 0.05) discard;
    }

    float flashContrib = 0.0;
    if (uFlashlightOn > 0.5) {
      vec3 toFrag = vWorldPos - uFlashlightPos;
      float fDist = length(toFrag);
      if (fDist < 22.0 && fDist > 0.001) {
        vec3 fDir = toFrag / fDist;
        float spotCos = dot(fDir, normalize(uFlashlightDir));
        float cone = smoothstep(0.78, 0.95, spotCos);
        float atten = max(0.0, 1.0 - fDist / 22.0);
        flashContrib = cone * atten * atten * 1.05;
      }
    }

    bool isGeoEmissive = vEmissive > 0.5;
    bool shutOffByLightsOut = isGeoEmissive && (uLightsOut > 0.5) && (uLightsOutOff > 0.5);
    float geoEmissive = (isGeoEmissive && !shutOffByLightsOut) ? 1.0 : 0.0;
    float texEmissive = uEmissiveAlpha > 0.5 ? clamp((0.98 - tex.a) / 0.46, 0.0, 1.0) : 0.0;
    float emissiveFactor = max(geoEmissive, texEmissive);

    vec3 light = clamp(
      uAmbientColor + uWorldLightColor + vec3(flashContrib),
      uAmbientColor,
      vec3(1.28)
    );
    vec3 normalLit = tex.rgb * vShade * light;
    float glowScale = texEmissive > geoEmissive ? uEmissiveBoost : uEmissiveGlow;
    vec3 emissiveLit = tex.rgb * glowScale * mix(0.90, 1.0, vShade);
    float animEmissive = emissiveFactor;
    if (uEmissiveAnim.x > 0.5 && emissiveFactor > 0.01) {
      float animSpeed = max(0.05, uEmissiveAnim.y);
      float activeChance = clamp(uEmissiveAnim.z, 0.05, 0.98);
      float minBright = clamp(uEmissiveAnim.w, 0.0, 1.0);
      vec2 cell = floor(vUV * max(uTexSize, vec2(1.0)));
      float cellSeed = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
      float clusterSeed = fract(sin(dot(floor(cell * 0.5), vec2(37.719, 19.31))) * 43758.5453);
      float tBurstWin = mod(floor(uTime * animSpeed * (0.45 + clusterSeed * 0.40)), 256.0);
      float burst = step(0.65, fract(sin(tBurstWin * 17.3 + clusterSeed * 91.7) * 43758.5453));
      float stepRate = mix(1.8 + cellSeed * 1.4, 5.5 + cellSeed * 3.5, burst) * animSpeed;
      float tick = mod(floor(uTime * stepRate + cellSeed * 53.0), 256.0);
      float h = fract(sin(tick * 23.17 + cellSeed * 197.3) * 43758.5453);
      float onMask = step(1.0 - activeChance, h);
      animEmissive = emissiveFactor * onMask;
      vec3 darkLedLit = vec3(0.022, 0.025, 0.03) * vShade * light;
      vec3 offLedLit = mix(darkLedLit, normalLit * 0.35, minBright);
      normalLit = mix(normalLit, offLedLit, emissiveFactor * (1.0 - onMask));
    }
    vec3 lit = mix(normalLit, emissiveLit, animEmissive);

    if (uPosterize > 0.5) {
      lit = floor(lit * 32.0 + 0.5) / 32.0;
    }

    if (uDimmed > 0.5) {
      lit *= 0.45;
    }

    if (uSelectionStrength > 0.001) {
      lit = mix(lit, uSelectionTint, uSelectionStrength);
    }

    float outAlpha = uEmissiveAlpha > 0.5 ? 1.0 : tex.a;
    gl_FragColor = vec4(lit, outAlpha);
  }
`;

export function createMissingCheckerTexture(): THREE.DataTexture {
  const size = 16;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const mag = ((x >> 2) + (y >> 2)) % 2 === 0;
      data[i] = mag ? 235 : 32;
      data[i + 1] = mag ? 48 : 32;
      data[i + 2] = mag ? 235 : 32;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

export interface InGameMaterialUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTex: THREE.IUniform<THREE.Texture>;
  uHasTex: THREE.IUniform<number>;
  uAmbientColor: THREE.IUniform<THREE.Vector3>;
  uWorldLightColor: THREE.IUniform<THREE.Vector3>;
  uEmissiveGlow: THREE.IUniform<number>;
  uEmissiveAlpha: THREE.IUniform<number>;
  uEmissiveBoost: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uTexSize: THREE.IUniform<THREE.Vector2>;
  uEmissiveAnim: THREE.IUniform<THREE.Vector4>;
  uLightsOut: THREE.IUniform<number>;
  uLightsOutOff: THREE.IUniform<number>;
  uPosterize: THREE.IUniform<number>;
  uFlashlightOn: THREE.IUniform<number>;
  uFlashlightPos: THREE.IUniform<THREE.Vector3>;
  uFlashlightDir: THREE.IUniform<THREE.Vector3>;
  uSelectionTint: THREE.IUniform<THREE.Vector3>;
  uSelectionStrength: THREE.IUniform<number>;
  uDimmed: THREE.IUniform<number>;
}

export function createInGameMaterial(fallbackTex: THREE.Texture): THREE.ShaderMaterial {
  const uniforms: InGameMaterialUniforms = {
    uTex: { value: fallbackTex },
    uHasTex: { value: 1.0 },
    uAmbientColor: { value: new THREE.Vector3(0.75, 0.75, 0.78) },
    uWorldLightColor: { value: new THREE.Vector3(0.35, 0.35, 0.35) },
    uEmissiveGlow: { value: 1.08 },
    uEmissiveAlpha: { value: 0.0 },
    uEmissiveBoost: { value: 1.15 },
    uTime: { value: 0.0 },
    uTexSize: { value: new THREE.Vector2(64, 64) },
    uEmissiveAnim: { value: new THREE.Vector4(0, 0, 0, 0) },
    uLightsOut: { value: 0.0 },
    uLightsOutOff: { value: 0.0 },
    uPosterize: { value: 0.0 },
    uFlashlightOn: { value: 0.0 },
    uFlashlightPos: { value: new THREE.Vector3(0, 1.5, 3) },
    uFlashlightDir: { value: new THREE.Vector3(0, -0.25, -1) },
    uSelectionTint: { value: new THREE.Vector3(0.96, 0.62, 0.04) },
    uSelectionStrength: { value: 0.0 },
    uDimmed: { value: 0.0 },
  };

  return new THREE.ShaderMaterial({
    vertexShader: IN_GAME_VS,
    fragmentShader: IN_GAME_FS,
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
  });
}
