// Core WebGL shader sources for world terrain, water, post-processing, and sky domes.
// Extracted from index.js for readability and clean separation of concerns.

export const vsSource = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute vec2 aOffUV;
  attribute float aShade;
  attribute vec3 aStaticLight;
  attribute vec2 aLight0;
  attribute vec3 aLight0Color;
  attribute vec2 aLight1;
  attribute vec3 aLight1Color;
  attribute vec3 aStaticFlashLight;
  attribute float aSkyLight;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mediump float uTime;
  uniform float uFranticFlash;
  varying vec2 vUV;
  varying vec2 vOffUV;
  varying float vShade;
  varying vec3 vStaticLight;
  varying vec2 vLight0;
  varying vec3 vLight0Color;
  varying vec2 vLight1;
  varying vec3 vLight1Color;
  varying vec3 vStaticFlashLight;
  varying float vSkyLight;
  varying float vFogDepth;
  varying vec3 vWorldPos;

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

  void main() {
    vec4 viewPos = uView * vec4(aPosition, 1.0);
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vOffUV = aOffUV;
    vShade = aShade;
    vStaticLight = aStaticLight;
    float fl0 = aLight0.y;
    if (aLight0.x < -0.5) {
      if (fl0 >= 0.0) {
        fl0 = computeFlashState(fl0, uTime, uFranticFlash);
      }
    } else if (fl0 >= -0.5) {
      fl0 = computeFlashState(fl0, uTime, uFranticFlash);
    }
    vLight0 = vec2(aLight0.x, fl0);
    vLight0Color = aLight0Color;
    float fl1 = aLight1.y;
    if (aLight0.x >= -0.5 && fl1 >= -0.5) {
      fl1 = computeFlashState(fl1, uTime, uFranticFlash);
    }
    vLight1 = vec2(aLight1.x, fl1);
    vLight1Color = aLight1Color;
    vStaticFlashLight = aStaticFlashLight;
    vSkyLight = aSkyLight;
    vFogDepth = -viewPos.z;
    vWorldPos = aPosition;
  }
`

export const fsSource = `
  precision mediump float;
  uniform sampler2D uAtlas;
  uniform sampler2D uAsphaltDamageTex;
  uniform sampler2D uWallGrungeDirt;
  uniform sampler2D uWallGrungeRust;
  uniform sampler2D uWallGrungeBlood;
  uniform vec3 uCameraPos;
  uniform vec2 uAtlasTileStep;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform float uDynamicMode;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunStrength;
  uniform float uRainAmount;
  uniform float uTime;
  uniform float uIsWater;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform float uLightsOut;
  uniform float uSecurityFlash;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  varying vec2 vUV;
  varying vec2 vOffUV;
  varying float vShade;
  varying vec3 vStaticLight;
  varying vec2 vLight0;
  varying vec3 vLight0Color;
  varying vec2 vLight1;
  varying vec3 vLight1Color;
  varying vec3 vStaticFlashLight;
  varying float vSkyLight;
  varying float vFogDepth;
  varying vec3 vWorldPos;

  float pHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float pNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(pHash(i), pHash(i + vec2(1.0, 0.0)), u.x),
      mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float samplePuddleMask(vec2 wxz) {
    vec2 q = wxz * 0.19;
    float warp = pNoise(q + vec2(5.2, 1.3)) - 0.5;
    vec2 w = q + vec2(warp * 1.35, -warp * 1.15);
    float n = pNoise(w) * 0.65 + pNoise(w * 2.17 + vec2(11.4, 7.9)) * 0.35;
    return smoothstep(0.50, 0.66, n);
  }

  void main() {
    vec2 sampleUV = vUV;
    bool isAnimAtlas = (vOffUV.x < -1.5 && uAtlasTileStep.x > 0.0 && vOffUV.y >= 0.0);
    if (isAnimAtlas) {
      float packedMeta = floor(-vOffUV.x - 1.5);
      float colsM1 = floor((packedMeta + 0.01) / 64.0);
      float animCols = colsM1 + 1.0;
      float animCount = (packedMeta - colsM1 * 64.0) + 1.0;
      float animSpeed = max(0.0, vOffUV.y);
      float frameIdx = 0.0;
      if (animSpeed > 0.0001) {
        vec3 bIdx = mod(floor(vWorldPos + vec3(0.002)), 64.0);
        float rackSeed = fract(sin(dot(bIdx, vec3(12.9898, 78.233, 37.719))) * 4375.5453);
        float tBurstWin = mod(floor(uTime * animSpeed * (0.45 + rackSeed * 0.4)), 256.0);
        float burst = step(0.65, fract(sin(tBurstWin * 17.3 + rackSeed * 91.7) * 4375.5453));
        float stepRate = mix(1.8 + rackSeed * 1.4, 5.5 + rackSeed * 3.5, burst) * animSpeed;
        float tick = mod(floor(uTime * stepRate + rackSeed * 53.0), 256.0);
        float h = fract(sin(tick * 23.17 + rackSeed * 197.3) * 4375.5453);
        frameIdx = min(animCount - 1.0, floor(h * animCount));
      }
      float gy = floor((frameIdx + 0.01) / animCols);
      float gx = frameIdx - gy * animCols;
      sampleUV = vUV + vec2(gx * uAtlasTileStep.x, gy * uAtlasTileStep.y);
    }
    bool isAsphaltDamage = (vOffUV.x < -1.5 && vOffUV.x > -4.5 && vOffUV.y < -1.0);
    bool isWallGrunge = (vOffUV.x < -4.5 && vOffUV.y < -1.0);
    vec4 texOn;
    if (isWallGrunge) {
      vec4 gTex = vOffUV.x > -5.5
        ? texture2D(uWallGrungeDirt, vUV)
        : (vOffUV.x > -6.5 ? texture2D(uWallGrungeRust, vUV) : texture2D(uWallGrungeBlood, vUV));
      float gOpacity = clamp(-2.0 - vOffUV.y, 0.0, 1.0);
      // Break soft 256x256 clouds into crisp 16-texel/block voxel grime, rust flakes, or blood spatter
      vec2 vCell = floor(vUV * 128.0);
      float gGrain = pHash(vCell);
      float gClump = pNoise(vCell * 0.28 + vec2(3.7, 9.1));
      float gDetail = gGrain * 0.45 + gClump * 0.55;
      float gLayer = vOffUV.x > -5.5 ? 0.0 : (vOffUV.x > -6.5 ? 1.0 : 2.0);
      float gAlphaMask = gLayer < 0.5
        ? smoothstep(0.18, 0.62, gTex.a * (0.62 + 0.78 * gDetail))
        : (gLayer < 1.5
            ? smoothstep(0.24, 0.64, gTex.a * (0.52 + 0.96 * gDetail))
            : smoothstep(0.22, 0.58, gTex.a * (0.60 + 0.85 * gGrain)));
      vec3 gTint = gLayer < 0.5
        ? gTex.rgb * mix(0.68, 1.08, gGrain)
        : (gLayer < 1.5
            ? mix(gTex.rgb * vec3(0.92, 0.70, 0.52), gTex.rgb * vec3(1.12, 0.78, 0.56), gClump)
            : gTex.rgb * mix(0.72, 1.06, gGrain));
      texOn = vec4(gTint, clamp(gAlphaMask * 1.15, 0.0, 0.92) * gOpacity);
    } else {
      texOn = texture2D(uAtlas, sampleUV);
    }
    if (!isAsphaltDamage && uIsWater < 0.5 && texOn.a < (isWallGrunge ? 0.01 : 0.15)) discard;
    vec3 asphaltDmgOverride = vec3(0.0);
    float hasAsphaltOverride = 0.0;
    float asphaltDipFade = 1.0;
    float asphaltDmgMask = 1.0;
    if (isAsphaltDamage) {
      vec2 baseDmgUV = vWorldPos.xz * 0.03125; // 1 / 32 blocks (512px = 32 blocks -> 16 px/block)
      vec4 dmg0 = texture2D(uAsphaltDamageTex, baseDmgUV);
      vec3 viewDir = normalize(uCameraPos - vWorldPos);
      float depth0 = 1.0 - dmg0.r;
      // 1-step parallax recess shift so potholes and cracks visibly sink beneath the road surface
      vec2 pShift = -viewDir.xz * (depth0 * 0.0028 / max(0.32, viewDir.y));
      vec4 dmg = texture2D(uAsphaltDamageTex, baseDmgUV + pShift);
      if (dmg.a < 0.01) discard;

      float dmgMask = dmg.a;
      asphaltDmgMask = dmgMask;
      float hVal = dmg.r;
      float gx = dmg.g * 2.0 - 1.0;
      float gz = dmg.b * 2.0 - 1.0;
      vec3 nrm = normalize(vec3(-gx, 0.72, -gz));

      // Fixed grazing skylight direction so dips, cracks, and pothole rims catch 3D bevels
      vec3 reliefLight = normalize(vec3(0.55, 0.70, 0.45));
      float ndl = dot(nrm, reliefLight);
      float baseNdl = reliefLight.y;
      float bevel = clamp((ndl - baseNdl) * 1.95, -0.58, 0.52);

      // Flashlight grazing boost so headlights/flashlight reveal pothole edges at night
      float flashBevel = 0.0;
      if (uFlashlightOn > 0.5) {
        vec3 toLight = normalize(uFlashlightPos - vWorldPos);
        flashBevel = clamp((dot(nrm, toLight) - toLight.y) * 1.4, -0.25, 0.35);
      }
      float shadeRelief = 1.0 + bevel + flashBevel;

      // Crisp world-space aggregate grain aligned to the 16x16 voxel texel grid
      vec2 pxCell = floor(fract(baseDmgUV + pShift) * 512.0);
      float grain = fract(sin(dot(pxCell, vec2(12.9898, 78.233))) * 43758.5453);
      float grain2 = fract(sin(dot(pxCell + vec2(37.0, 17.0), vec2(41.13, 93.77))) * 24634.6345);

      vec3 col;
      if (dmgMask < 0.25) {
        // Shallow dip / tire wear: softly feathered subtle darkening + rim relief, no hard oval rim
        float dipRaw = clamp(1.0 - hVal, 0.0, 1.0);
        if (dipRaw < 0.015) discard;
        asphaltDipFade = smoothstep(0.015, 0.14, dipRaw);
        float dipAmt = clamp(dipRaw * 3.2, 0.0, 1.0) * asphaltDipFade;
        col = texOn.rgb * (1.0 - dipAmt * 0.09) * (1.0 + (bevel + flashBevel) * 0.65 * asphaltDipFade);
      } else if (dmgMask < 0.50) {
        // Surface chip / spalling: lighter crushed aggregate with crisp micro-shadow rim
        vec3 agg = mix(vec3(0.18, 0.19, 0.20), vec3(0.32, 0.32, 0.31), grain);
        float ao = mix(0.68, 0.96, hVal);
        col = mix(texOn.rgb, agg * ao, 0.78) * shadeRelief;
      } else if (dmgMask < 0.75) {
        // Branching crack / split or steep pothole rim wall: dark recessed fracture with bevel lip
        vec3 fissure = mix(vec3(0.045, 0.047, 0.052), vec3(0.11, 0.115, 0.125), grain * 0.65);
        float ao = mix(0.46, 0.92, hVal);
        col = fissure * ao * (1.0 + max(0.0, bevel + flashBevel) * 1.25 + min(0.0, bevel) * 0.65);
      } else {
        // Deep pothole interior basin: exposed rough gray-brown gravel/earth sub-base with deep AO
        vec3 gravelA = vec3(0.24, 0.23, 0.21);
        vec3 gravelB = vec3(0.36, 0.33, 0.29);
        vec3 dirtSub = vec3(0.22, 0.17, 0.13);
        vec3 subBase = mix(gravelA, gravelB, grain);
        subBase = mix(subBase, dirtSub, smoothstep(0.55, 0.92, grain2) * 0.55);
        float ao = mix(0.36, 0.88, smoothstep(0.08, 0.38, hVal));
        col = subBase * ao * shadeRelief;
      }
      asphaltDmgOverride = clamp(col, 0.0, 1.0);
      hasAsphaltOverride = 1.0;
    }
    vec3 litColor;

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

    if (vLight0.x < -1.5) {
      gl_FragColor = vec4(texOn.rgb, texOn.a);
      return;
    }

    if (vLight0.x < -0.5) {
      // Emissive / ceiling light block face: sample OFF texture only when needed
      float isFlashingEmit = vLight0.y >= -0.5 ? 1.0 : 0.0;
      float isLightOff = (isFlashingEmit > 0.5 && (uLightsOut > 0.5 || wormDark <= 0.02)) ? 1.0 : 0.0;
      float flashState0 = vLight0.y < -0.05 ? 1.0 : clamp(vLight0.y, 0.0, 1.0);
      float state = isLightOff > 0.5 ? 0.0 : flashState0 * (isFlashingEmit > 0.5 ? wormDark : 1.0);
      float emitLevel = clamp(vLight0Color.r, 0.0, 2.0);
      float emitBlend = state * clamp(emitLevel, 0.0, 1.0);
      vec3 offLitColor = vec3(0.0);
      vec4 texOff = vec4(0.0);
      if (isLightOff > 0.5 || (isFlashingEmit > 0.5 && wormDark < 0.999) || emitBlend < 0.999) {
        texOff = texture2D(uAtlas, vOffUV);
        vec3 effAmbientOff = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * clamp(vSkyLight, 0.0, 1.0);
        offLitColor = texOff.rgb * min(vec3(1.1), effAmbientOff * 1.15 + vStaticLight * 0.92 * mix(0.22, 1.0, wormDark) + vec3(flashContrib)) * mix(0.88, 1.0, vShade);
      }
      if (isLightOff > 0.5) {
        litColor = offLitColor;
      } else {
        vec4 emissiveTex = emitBlend < 0.999 ? mix(texOff, texOn, emitBlend) : texOn;
        float screenMode = vLight1.x;
        if (screenMode > 0.5) {
          float bright = max(emissiveTex.r, max(emissiveTex.g, emissiveTex.b));
          bool isRedIndicator = screenMode < 1.5 && emissiveTex.r > emissiveTex.g * 1.35 && emissiveTex.r > emissiveTex.b * 1.35;
          if (!isRedIndicator && (bright > 0.22 || screenMode >= 2.5)) {
            vec2 sp = vLight1Color.z > 0.5
              ? clamp(vLight1Color.xy, 0.0, 1.0)
              : fract(vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y));
            if (screenMode < 1.5) {
              // Television CRT animated glitchy static & scanline noise
              float tStep = floor(uTime * 18.0);
              vec2 cell = floor(sp * 16.0);
              float tearRow = cell.y;
              float glitchBurst = step(0.84, fract(sin(floor(uTime * 3.2) * 37.3 + floor(vWorldPos.x * 0.5)) * 43758.5453));
              float rowShift = glitchBurst * step(0.62, fract(sin(tearRow * 19.1 + tStep) * 1234.5)) * 4.0;
              float noise = fract(sin(dot(vec2(cell.x + rowShift, cell.y), vec2(12.9898, 78.233)) + tStep * 1.37) * 43758.5453);
              float scanBar = 0.78 + 0.30 * sin(sp.y * 28.0 - uTime * 9.0);
              float scanline = 0.85 + 0.15 * sin(sp.y * 96.0);
              vec3 staticCol = mix(vec3(0.14, 0.17, 0.20), vec3(0.88, 0.94, 1.0), noise) * scanBar * scanline;
              if (glitchBurst > 0.5) {
                staticCol = mix(staticCol, vec3(0.95, 0.22, 0.34) * noise + vec3(0.12, 0.90, 0.96) * (1.0 - noise), 0.55);
              }
              emissiveTex.rgb = mix(emissiveTex.rgb, staticCol, 0.88);
            } else if (screenMode < 2.5) {
              // Security Monitor multi-feed CCTV & radar animations
              vec3 bIdx = floor(vWorldPos + vec3(0.01));
              float ch = mod(floor(abs(bIdx.x * 3.0 + bIdx.y * 5.0 + bIdx.z * 7.0)), 4.0);
              float snow = fract(sin(dot(floor(sp * 16.0), vec2(12.9898, 78.233)) + floor(uTime * 12.0)) * 43758.5453);
              float scanWave = 0.84 + 0.16 * sin(sp.y * 18.0 - uTime * 4.5);
              vec3 feedCol = emissiveTex.rgb;
              if (ch < 0.5) {
                // Corridor CCTV perspective feed with blinking REC indicator & moving figure
                float hall = abs(sp.x - 0.5) * 1.4;
                float entityX = 0.5 + 0.16 * sin(uTime * 1.3 + bIdx.x);
                float figure = step(abs(sp.x - entityX), 0.08) * step(0.22, sp.y) * step(sp.y, 0.65);
                float recDot = step(sp.x, 0.30) * step(0.68, sp.y) * step(0.5, fract(uTime * 1.6));
                feedCol = mix(vec3(0.08, 0.22, 0.18), vec3(0.24, 0.65, 0.52), clamp(hall, 0.0, 1.0)) * (0.82 + 0.18 * snow);
                feedCol = mix(feedCol, vec3(0.04, 0.08, 0.06), figure * 0.85);
                feedCol = mix(feedCol, vec3(1.0, 0.20, 0.22), recDot);
              } else if (ch < 1.5) {
                // Oscilloscope waveform feed
                float waveY = 0.5 + 0.18 * sin(sp.x * 16.0 + uTime * 5.2 + bIdx.z);
                float trace = smoothstep(0.09, 0.01, abs(sp.y - waveY));
                feedCol = mix(vec3(0.06, 0.15, 0.20), vec3(0.26, 0.96, 0.68), trace) * scanWave;
              } else if (ch < 2.5) {
                // Sector radar sweep & pulsing anomaly blip
                float sweep = smoothstep(0.10, 0.0, abs(sp.x - fract(uTime * 0.55 + bIdx.x * 0.2)));
                float blip = step(length(sp - vec2(0.56, 0.52)), 0.12) * step(0.45, fract(uTime * 2.1));
                feedCol = vec3(0.06, 0.18, 0.16) + vec3(0.16, 0.72, 0.55) * sweep + vec3(0.98, 0.36, 0.22) * blip;
              } else {
                // Thermal hotel corridor feed + faint static burst
                float glitch = step(0.88, fract(sin(floor(uTime * 4.0) * 19.7) * 43758.5453));
                feedCol = mix(vec3(0.12, 0.20, 0.28), vec3(0.42, 0.78, 0.74), snow * 0.65 + 0.2) * scanWave;
                if (glitch > 0.5) feedCol += vec3(0.35, 0.10, 0.10);
              }
              if (uSecurityFlash > 0.05) {
                feedCol = mix(feedCol, vec3(1.0, 0.14, 0.14), uSecurityFlash * 0.72);
              }
              emissiveTex.rgb = feedCol;
            } else if (screenMode < 3.5) {
              // Security Console (security_panel) upper CRT telemetry sweep & blinking status bar
              float sweep = smoothstep(0.14, 0.0, abs(sp.x - fract(uTime * 0.95)));
              float scanline = 0.86 + 0.14 * sin(sp.y * 72.0 - uTime * 8.0);
              float statusLed = step(0.5, fract(uTime * 2.4 + floor(sp.x * 6.0) * 0.37));
              vec3 consoleCol = emissiveTex.rgb * scanline + vec3(0.10, 0.38, 0.30) * sweep + vec3(0.18, 0.44, 0.28) * statusLed * 0.22;
              if (uSecurityFlash > 0.05) {
                consoleCol = mix(consoleCol, vec3(1.0, 0.18, 0.16), uSecurityFlash * 0.65);
              }
              emissiveTex.rgb = mix(emissiveTex.rgb, consoleCol, 0.78);
            } else {
              // Seamless world-space flowing binary code (screenMode 4.0 = phosphor green, 5.0 = crimson red glitch)
              bool isRedGlitch = screenMode >= 4.5;
              float faceAxis = vLight1Color.x;
              vec2 flowPos;
              if (faceAxis < 0.5) {
                flowPos = vec2(vWorldPos.x, vWorldPos.z);
              } else if (faceAxis < 1.5) {
                flowPos = vec2(vWorldPos.z, vWorldPos.y);
              } else {
                flowPos = vec2(vWorldPos.x, vWorldPos.y);
              }
              // 4 columns x 2 rows of crisp 3x5 pixel-art digits per 1x1 block (aligned to 16x16 voxel grid)
              float colId = floor(flowPos.x * 4.0);
              float rowId = floor(flowPos.y * 2.0);
              vec2 sub = vec2(fract(flowPos.x * 4.0), fract(flowPos.y * 2.0));
              float glitchShift = 0.0;
              float glitchFlash = 0.0;
              if (isRedGlitch) {
                float gTick = floor(uTime * 11.0);
                float gRow = fract(sin(rowId * 41.3 + gTick * 17.7) * 43758.5453);
                glitchFlash = step(0.90, gRow);
                glitchShift = glitchFlash * (step(0.5, fract(gRow * 13.7)) - 0.5) * 0.36;
              }
              float px = floor(fract(sub.x + glitchShift) * 4.0);
              float py = floor(sub.y * 8.0);
              // Per-column continuous rain speed & trail period across connected blocks
              float colHash = fract(sin(colId * 127.1 + faceAxis * 31.7) * 43758.5453);
              float colHash2 = fract(sin(colId * 269.5 + faceAxis * 73.1) * 43758.5453);
              float speed = mix(2.2, 5.4, colHash) * (isRedGlitch ? 1.38 : 1.0);
              float period = mix(9.0, 17.0, colHash2);
              float trailLen = period * mix(0.58, 0.85, colHash);
              // Walls cascade downward (-Y); floors & ceilings stream forward (-Z)
              float headPos = -uTime * speed + colHash * 37.0;
              float distBehind = mod(rowId - headPos, period);
              float trail = clamp(1.0 - distBehind / trailLen, 0.0, 1.0);
              trail = trail * trail;
              float isHead = step(distBehind, 1.05);
              // Crisp 3x5 pixel bitmap '0' or '1' inside each 4x8 subcell
              float flipTick = floor(uTime * mix(1.4, 3.6, colHash2) + colId * 0.73 + rowId * 0.41);
              float bitVal = step(0.5, fract(sin(colId * 19.3 + rowId * 57.7 + flipTick * 13.1) * 43758.5453));
              float inBox = step(0.5, py) * step(py, 5.5) * step(px, 2.5);
              float gZero = inBox * max(
                max(step(px, 0.5), step(1.5, px)),
                max(step(py, 1.5), step(4.5, py))
              );
              float gOne = inBox * max(
                step(abs(px - 1.0), 0.25),
                max(step(py, 1.5), step(px, 0.5) * step(abs(py - 4.0), 0.25))
              );
              float glyph = mix(gZero, gOne, bitVal);
              vec3 darkBase = emissiveTex.rgb * 0.32;
              vec3 bodyCol = isRedGlitch ? vec3(0.98, 0.11, 0.16) : vec3(0.10, 0.94, 0.36);
              vec3 headCol = isRedGlitch ? vec3(1.00, 0.82, 0.78) : vec3(0.76, 1.00, 0.84);
              vec3 digitCol = mix(bodyCol * (0.20 + 0.90 * trail), headCol, isHead);
              if (glitchFlash > 0.5) digitCol = mix(digitCol, vec3(1.0, 0.92, 0.90), 0.45);
              float vis = max(trail * 0.92, isHead);
              emissiveTex.rgb = darkBase + digitCol * glyph * (0.14 + 0.92 * vis);
            }
          }
        }
        float glowBase = mix(0.26, 1.08, clamp(emitLevel, 0.0, 1.0));
        float neonBoost = max(0.0, emitLevel - 1.0) * smoothstep(0.24, 0.62, max(emissiveTex.r, max(emissiveTex.g, emissiveTex.b))) * 0.52;
        float glow = mix(0.26, glowBase + neonBoost, state);
        if (uDynamicMode > 0.5) {
          float dynBright = max(emissiveTex.r, max(emissiveTex.g, emissiveTex.b));
          float emitScale = smoothstep(0.18, 1.05, emitLevel);
          float brightMask = smoothstep(0.26, 0.86, dynBright);
          glow *= mix(mix(0.62, 1.0, emitScale), 1.0 + 0.95 * emitScale, brightMask);
        }
        litColor = emissiveTex.rgb * glow * mix(0.88, 1.0, vShade);
        if (isFlashingEmit > 0.5 && wormDark < 0.999) {
          litColor = mix(offLitColor, litColor, wormDark);
        }
      }
    } else {
      float c0 = 0.0;
      if (uLightsOut < 0.5 && vLight0.y >= -1.5 && vLight0.x > 0.001 && wormDark > 0.001) {
        float fs0 = vLight0.y < -0.05 ? 1.0 : clamp(vLight0.y, 0.0, 1.0);
        c0 = min(vLight0.x, 1.0) * fs0 * wormDark;
      }
      float c1 = 0.0;
      if (uLightsOut < 0.5 && vLight1.y >= -1.5 && vLight1.x > 0.001 && wormDark > 0.001) {
        float fs1 = vLight1.y < -0.05 ? 1.0 : clamp(vLight1.y, 0.0, 1.0);
        c1 = min(vLight1.x, 1.0) * fs1 * wormDark;
      }
      vec3 staticSteady = clamp(vStaticLight, 0.0, 1.0) * mix(0.22, 1.0, wormDark);
      vec3 staticFlash = clamp(vStaticFlashLight, 0.0, 1.0) * (uLightsOut > 0.5 ? 0.0 : wormDark);
      vec3 lightContrib = 1.0 - (1.0 - staticSteady) * (1.0 - staticFlash);
      // Screen blend occluded steady lightmap with top two faulty flashing lights
      if (c0 > 0.001) {
        lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight0Color * c0);
      }
      if (c1 > 0.001) {
        lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight1Color * c1);
      }
      vec3 ambient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * clamp(vSkyLight, 0.0, 1.0);
      vec3 lightFactor = min(vec3(1.28), ambient + lightContrib * 0.92 + vec3(flashContrib));
      vec3 baseRgb = hasAsphaltOverride > 0.5 ? asphaltDmgOverride : texOn.rgb;
      if (uDynamicMode > 0.5) {
        float skyVis = clamp(vSkyLight, 0.0, 1.0);
        vec3 albedo = pow(max(vec3(0.0001), baseRgb), vec3(1.16));
        float ao = pow(max(0.0001, vShade), 1.65);
        // Subtle rain darkening & matching asphalt sheen on road overlays to stay seamless with opaque asphalt
        float aWetAmt = 0.0;
        float aPuddle = 0.0;
        float aPuddleAmt = 0.0;
        if (hasAsphaltOverride > 0.5 && uRainAmount > 0.01 && skyVis > 0.25) {
          aWetAmt = uRainAmount * smoothstep(0.25, 0.85, skyVis);
          aPuddle = samplePuddleMask(vWorldPos.xz);
          aPuddleAmt = aPuddle * aWetAmt;
          albedo *= mix(1.0, mix(0.76, 0.58, aPuddle), aWetAmt);
        }
        vec3 envAmb = ambient * mix(0.46, 0.74, skyVis);
        vec3 localPool = pow(max(vec3(0.0001), lightContrib), vec3(1.22)) * 1.14;
        vec3 flashCol = vec3(1.0, 0.96, 0.88) * (flashContrib * 1.15);
        vec3 sunDir = normalize(uSunDir);
        vec3 N = vec3(0.0, 1.0, 0.0);
        float ndl = max(0.0, dot(N, sunDir));
        float sunMask = smoothstep(0.18, 0.92, skyVis) * uSunStrength;
        float shadowTerm = mix(0.56, 1.08, ndl);
        vec3 dirTint = mix(vec3(0.76, 0.84, 1.02), uSunColor * vec3(1.02, 0.98, 0.92), ndl);
        vec3 skyTerm = envAmb * mix(vec3(1.0), dirTint * shadowTerm * 1.04, sunMask);
        vec3 totalLight = min(vec3(1.18), skyTerm + localPool + flashCol);
        float lumL = dot(totalLight, vec3(0.299, 0.587, 0.114));
        vec3 moodTint = mix(vec3(0.86, 0.91, 1.02), vec3(1.02, 0.99, 0.95), smoothstep(0.12, 0.72, lumL));
        litColor = albedo * ao * (totalLight * moodTint);
        if (hasAsphaltOverride > 0.5) {
          // Match opaqueFsSource asphalt base material (smoothness 2/15, reflectivity 1/7) on chips/edges;
          // deep cracks and gravel potholes stay rough and matte.
          float edgeSheen = asphaltDmgMask < 0.50 ? 1.0 : mix(0.35, 0.0, smoothstep(0.50, 0.80, asphaltDmgMask));
          if (edgeSheen > 0.01) {
            float aSmooth = mix(2.0 / 15.0, max(2.0 / 15.0, mix(0.84, 0.97, aPuddle)), aWetAmt);
            float aRefl = mix(1.0 / 7.0, max(1.0 / 7.0, mix(0.46, 0.88, aPuddle)), aWetAmt);
            vec3 V = normalize(uCameraPos - vWorldPos);
            float ndv = max(0.001, dot(N, V));
            float fresnel = pow(max(0.0001, 1.0 - ndv), 3.8);
            float specExp = mix(12.0, 96.0, aSmooth * aSmooth);
            vec3 specAcc = vec3(0.0);
            if (uSunStrength > 0.01 && skyVis > 0.15) {
              vec3 H = normalize(sunDir + V);
              float spec = pow(max(0.0001, dot(N, H)), specExp) * ndl;
              specAcc += uSunColor * spec * (0.45 + 1.05 * aRefl) * uSunStrength * skyVis;
            }
            if (flashContrib > 0.005) {
              vec3 fDir = normalize(uFlashlightPos - vWorldPos);
              vec3 Hf = normalize(fDir + V);
              float fSpec = pow(max(0.0001, dot(N, Hf)), specExp * 0.72) * max(0.0, dot(N, fDir));
              specAcc += vec3(1.0, 0.96, 0.88) * fSpec * flashContrib * (0.48 + 0.95 * aRefl);
            }
            float localLum = dot(localPool, vec3(0.333));
            if (localLum > 0.04 && aSmooth > 0.32) {
              specAcc += localPool * fresnel * aRefl * 0.42 * aSmooth;
            }
            vec3 envRefl = mix(uFogColor * 0.88, uSkyColor * mix(0.90, 1.08, aPuddleAmt), smoothstep(-0.1, 0.60, reflect(-V, N).y)) * mix(0.20, 0.96, skyVis);
            float reflAmt = aRefl * mix(mix(0.08, 0.24, aPuddleAmt), mix(0.56, 0.82, aPuddleAmt), fresnel) * (0.35 + 0.65 * aSmooth) * mix(0.24, 1.0, skyVis);
            litColor += (envRefl * reflAmt + specAcc * (0.18 + 0.82 * aSmooth)) * edgeSheen;
          }
        }
      } else {
        litColor = baseRgb * vShade * lightFactor;
      }
      if (isAnimAtlas) {
        float chMax = max(texOn.r, max(texOn.g, texOn.b));
        float chMin = min(texOn.r, min(texOn.g, texOn.b));
        float ledMask = smoothstep(0.32, 0.58, chMax) * smoothstep(0.18, 0.45, chMax - chMin);
        if (ledMask > 0.01) {
          vec3 ledGlow = texOn.rgb * 1.15 * mix(0.92, 1.0, vShade);
          litColor = mix(litColor, max(litColor, ledGlow), ledMask);
        }
      }
      if (vOffUV.x >= 0.0) {
        vec4 ovTex = texture2D(uAtlas, vOffUV);
        if (ovTex.a > 0.15) {
          float ovMax = max(ovTex.r, max(ovTex.g, ovTex.b));
          float ovGlow = 1.08 + smoothstep(0.24, 0.62, ovMax) * 0.182;
          vec3 ovColor = ovTex.rgb * ovGlow * mix(0.90, 1.0, vShade);
          litColor = mix(litColor, ovColor, ovTex.a);
        }
      }
      if (uIsWater > 0.5) {
        float ripple = 0.92 + 0.08 * sin(vWorldPos.x * 2.4 + vWorldPos.z * 2.1 + uTime * 2.8);
        litColor *= ripple;
      }
    }

    if (uPosterize > 0.5) {
      litColor = floor(litColor * 32.0 + 0.5) / 32.0;
    }

    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.0, 1.0);
    vec3 finalColor = mix(uFogColor, litColor, fogFactor);
    float outAlpha = uIsWater > 0.5 ? 0.62 : (hasAsphaltOverride > 0.5 ? 1.0 : texOn.a);

    gl_FragColor = vec4(finalColor, outAlpha);
  }
`

export const opaqueVsSource = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute vec4 aStaticLightSky;
  attribute vec4 aStaticFlashShade;
  attribute vec4 aLight0ColorW;
  attribute vec4 aLight1ColorW;
  attribute vec2 aLightPhases;
  attribute vec2 aNormalMat;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mediump float uTime;
  uniform float uFranticFlash;
  uniform float uLightsOut;
  varying vec2 vUV;
  varying vec2 vSkyShade;
  varying vec3 vStaticLight;
  varying vec3 vStaticFlash;
  varying vec2 vLightC;
  varying vec3 vLight0Color;
  varying vec3 vLight1Color;
  varying vec2 vNormalMat;
  varying float vFogDepth;
  varying vec3 vWorldPos;

  float decodePhase(float enc) {
    return enc < 0.002 ? -1.0 : (floor(enc * 255.0 + 0.5) - 1.0) * 0.00390625;
  }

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

  void main() {
    vec4 viewPos = uView * vec4(aPosition, 1.0);
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vSkyShade = vec2(aStaticLightSky.w, aStaticFlashShade.w);
    vStaticLight = aStaticLightSky.xyz;
    float loMult = uLightsOut > 0.5 ? 0.0 : 1.0;
    vStaticFlash = aStaticFlashShade.xyz * loMult;
    float c0 = 0.0;
    float c1 = 0.0;
    if (uLightsOut < 0.5) {
      if (aLight0ColorW.w > 0.001) {
        c0 = aLight0ColorW.w * computeFlashState(decodePhase(aLightPhases.x), uTime, uFranticFlash);
      }
      if (aLight1ColorW.w > 0.001) {
        c1 = aLight1ColorW.w * computeFlashState(decodePhase(aLightPhases.y), uTime, uFranticFlash);
      }
    }
    vLightC = vec2(c0, c1);
    vLight0Color = aLight0ColorW.xyz;
    vLight1Color = aLight1ColorW.xyz;
    vNormalMat = aNormalMat;
    vFogDepth = -viewPos.z;
    vWorldPos = aPosition;
  }
`

export const opaqueFsSource = `
  precision mediump float;
  uniform sampler2D uAtlas;
  uniform vec2 uAtlasTileStep;
  uniform vec3 uFogColor;
  uniform float uFogFar;
  uniform float uFogInvSpan;
  uniform float uPosterize;
  uniform float uDynamicMode;
  uniform vec3 uCameraPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunStrength;
  uniform float uRainAmount;
  uniform mediump float uTime;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  varying vec2 vUV;
  varying vec2 vSkyShade;
  varying vec3 vStaticLight;
  varying vec3 vStaticFlash;
  varying vec2 vLightC;
  varying vec3 vLight0Color;
  varying vec3 vLight1Color;
  varying vec2 vNormalMat;
  varying float vFogDepth;
  varying vec3 vWorldPos;

  float pHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float pNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(pHash(i), pHash(i + vec2(1.0, 0.0)), u.x),
      mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float samplePuddleMask(vec2 wxz) {
    vec2 q = wxz * 0.19;
    float warp = pNoise(q + vec2(5.2, 1.3)) - 0.5;
    vec2 w = q + vec2(warp * 1.35, -warp * 1.15);
    float n = pNoise(w) * 0.65 + pNoise(w * 2.17 + vec2(11.4, 7.9)) * 0.35;
    return smoothstep(0.50, 0.66, n);
  }

  void main() {
    vec3 texRgb = texture2D(uAtlas, vUV).rgb;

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

    vec3 staticSteady = vStaticLight * mix(0.22, 1.0, wormDark);
    vec3 staticFlash = vStaticFlash * wormDark;
    vec3 lightContrib = 1.0 - (1.0 - staticSteady) * (1.0 - staticFlash);
    float c0 = vLightC.x * wormDark;
    if (c0 > 0.001) {
      lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight0Color * c0);
    }
    float c1 = vLightC.y * wormDark;
    if (c1 > 0.001) {
      lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight1Color * c1);
    }
    vec3 ambient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * vSkyShade.x;
    vec3 lightFactor = min(vec3(1.28), ambient + lightContrib * 0.92 + vec3(flashContrib));
    vec3 litColor;

    if (uDynamicMode > 0.5) {
      float nByte = floor(vNormalMat.x * 255.0 + 0.5);
      float wetFlag = step(7.5, nByte);
      float nId = nByte - wetFlag * 8.0;
      vec3 N = vec3(0.0, 1.0, 0.0);
      if (nId > 0.5 && nId < 1.5) N = vec3(0.0, -1.0, 0.0);
      else if (nId < 2.5 && nId > 1.5) N = vec3(1.0, 0.0, 0.0);
      else if (nId < 3.5 && nId > 2.5) N = vec3(-1.0, 0.0, 0.0);
      else if (nId < 4.5 && nId > 3.5) N = vec3(0.0, 0.0, 1.0);
      else if (nId < 5.5 && nId > 4.5) N = vec3(0.0, 0.0, -1.0);
      else if (nId >= 5.5) N = normalize(vec3(0.15, 0.92, 0.15));

      float mByte = floor(vNormalMat.y * 255.0 + 0.5);
      float isMetal = step(127.5, mByte);
      float mNoMetal = mByte - isMetal * 128.0;
      float reflQ = floor((mNoMetal + 0.01) / 16.0);
      float smoothQ = mNoMetal - reflQ * 16.0;
      float smoothness = clamp(smoothQ / 15.0, 0.0, 1.0);
      float reflectivity = clamp(reflQ / 7.0, 0.0, 1.0);

      float skyVis = clamp(vSkyShade.x, 0.0, 1.0);
      float wetAmt = 0.0;
      float puddleAmt = 0.0;
      if (uRainAmount > 0.01 && wetFlag > 0.5 && skyVis > 0.25) {
        float topBias = clamp(N.y * 0.85 + 0.25, 0.25, 1.0);
        wetAmt = uRainAmount * smoothstep(0.25, 0.85, skyVis) * topBias;
        float puddle = samplePuddleMask(vWorldPos.xz);
        puddleAmt = puddle * wetAmt;
        smoothness = mix(smoothness, max(smoothness, mix(0.84, 0.97, puddle)), wetAmt);
        reflectivity = mix(reflectivity, max(reflectivity, mix(0.46, 0.88, puddle)), wetAmt);
        texRgb *= mix(1.0, mix(0.76, 0.58, puddle), wetAmt);
        if (N.y > 0.5 && wetAmt > 0.15) {
          float rAmp = mix(0.025, 0.075, puddle) * wetAmt;
          float rpl = sin(vWorldPos.x * 5.2 + uTime * 3.1) * cos(vWorldPos.z * 4.8 - uTime * 2.6);
          float rx = rpl * rAmp;
          float rz = -rpl * rAmp;
          if (puddle > 0.18) {
            vec2 rGrid = vWorldPos.xz * 1.45;
            vec2 rCell = floor(rGrid);
            vec2 rLocal = fract(rGrid) - 0.5;
            float rAge = fract(uTime * 1.35 + pHash(rCell));
            float rDist = length(rLocal);
            float rFront = rAge * 0.48;
            float rRing = sin((rDist - rFront) * 42.0) * (1.0 - smoothstep(0.0, 0.16, abs(rDist - rFront))) * (1.0 - rAge) * puddle;
            vec2 rDir = rLocal / max(0.001, rDist);
            rx += rDir.x * rRing * 0.14 * wetAmt;
            rz += rDir.y * rRing * 0.14 * wetAmt;
          }
          N = normalize(vec3(N.x + rx, N.y, N.z + rz));
        }
      }

      // Procedural 1-voxel-texel bump relief & micro-cavity shading from the atlas tile itself
      float cavity = 1.0;
      if (uAtlasTileStep.x > 0.0 && vFogDepth < 56.0) {
        vec2 pxStep = uAtlasTileStep * 0.0625;
        vec2 tileBase = floor(vUV / uAtlasTileStep) * uAtlasTileStep;
        vec2 tileMin = tileBase + pxStep * 0.25;
        vec2 tileMax = tileBase + uAtlasTileStep - pxStep * 0.25;
        float lumC = dot(texRgb, vec3(0.299, 0.587, 0.114));
        float lumR = dot(texture2D(uAtlas, clamp(vUV + vec2(pxStep.x, 0.0), tileMin, tileMax)).rgb, vec3(0.299, 0.587, 0.114));
        float lumD = dot(texture2D(uAtlas, clamp(vUV + vec2(0.0, pxStep.y), tileMin, tileMax)).rgb, vec3(0.299, 0.587, 0.114));
        float distFade = 1.0 - smoothstep(18.0, 56.0, vFogDepth);
        float roughFade = 1.0 - smoothstep(0.62, 0.94, smoothness);
        float bumpStr = distFade * roughFade * (1.0 - wetAmt * 0.45);
        float dHx = lumR - lumC;
        float dHy = lumD - lumC;
        cavity = clamp(1.0 + (lumC - (lumR + lumD) * 0.5) * 0.90 * bumpStr, 0.82, 1.10);
        vec3 T = vec3(1.0, 0.0, 0.0);
        vec3 B = vec3(0.0, 0.0, 1.0);
        if (abs(N.y) < 0.5) {
          T = abs(N.x) > 0.5 ? vec3(0.0, 0.0, N.x > 0.0 ? -1.0 : 1.0) : vec3(N.z > 0.0 ? 1.0 : -1.0, 0.0, 0.0);
          B = vec3(0.0, -1.0, 0.0);
        }
        N = normalize(N - (T * dHx + B * dHy) * (3.2 * bumpStr));
      }

      // Grounded PBR-style albedo & deeper crevice/corner AO for moodier horror environments
      vec3 albedo = pow(max(vec3(0.0001), texRgb), vec3(1.16)) * cavity;
      float ao = pow(max(0.0001, vSkyShade.y), 1.65);

      // Lift enclosed ambient slightly so unlit rooms keep eerie mood without turning pitch black
      vec3 envAmb = ambient * mix(0.46, 0.74, skyVis);
      vec3 localPool = pow(max(vec3(0.0001), lightContrib), vec3(1.22)) * 1.14;
      vec3 flashCol = vec3(1.0, 0.96, 0.88) * (flashContrib * 1.15);

      // Multiplicative directional sun/moon contrast (cool shadows vs restrained sunlit planes)
      vec3 sunDir = normalize(uSunDir);
      float ndl = max(0.0, dot(N, sunDir));
      float sunMask = smoothstep(0.18, 0.92, skyVis) * uSunStrength;
      float shadowTerm = mix(0.56, 1.08, ndl);
      float hemi = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
      vec3 dirTint = mix(vec3(0.76, 0.84, 1.02), uSunColor * vec3(1.02, 0.98, 0.92), ndl);
      vec3 skyTerm = envAmb * mix(vec3(1.0), dirTint * shadowTerm * mix(0.84, 1.06, hemi), sunMask);

      vec3 totalLight = min(vec3(1.18), skyTerm + localPool + flashCol);
      float lumL = dot(totalLight, vec3(0.299, 0.587, 0.114));
      vec3 moodTint = mix(vec3(0.86, 0.91, 1.02), vec3(1.02, 0.99, 0.95), smoothstep(0.12, 0.72, lumL));
      litColor = albedo * ao * (totalLight * moodTint);

      // Specular & Fresnel sky/sun/flashlight reflections on shiny & wet materials
      if (reflectivity > 0.02 || smoothness > 0.20) {
        vec3 V = normalize(uCameraPos - vWorldPos);
        float ndv = max(0.001, dot(N, V));
        float fresnel = pow(max(0.0001, 1.0 - ndv), 3.8);
        float specExp = mix(12.0, 96.0, smoothness * smoothness);

        // Sun / moon specular glint
        vec3 specAcc = vec3(0.0);
        if (uSunStrength > 0.01 && skyVis > 0.15) {
          vec3 H = normalize(sunDir + V);
          float spec = pow(max(0.0001, dot(N, H)), specExp) * ndl;
          specAcc += uSunColor * spec * (0.45 + 1.05 * reflectivity) * uSunStrength * skyVis;
        }
        // Flashlight cone specular glint (wet streets, chrome, diner tiles, bumped brick!)
        if (flashContrib > 0.005) {
          vec3 fDir = normalize(uFlashlightPos - vWorldPos);
          vec3 Hf = normalize(fDir + V);
          float fSpec = pow(max(0.0001, dot(N, Hf)), specExp * 0.72) * max(0.0, dot(N, fDir));
          specAcc += vec3(1.0, 0.96, 0.88) * fSpec * flashContrib * (0.48 + 0.95 * reflectivity);
        }
        // Subtle indoor/outdoor local light sheen on smooth blocks
        float localLum = dot(localPool, vec3(0.333));
        if (localLum > 0.04 && smoothness > 0.32) {
          vec3 sheenCol = mix(localPool, localPool * albedo, isMetal);
          specAcc += sheenCol * fresnel * reflectivity * 0.42 * smoothness;
        }
        // Fresnel sky reflection on glossy/metallic/wet surfaces (stronger crisp mirroring on puddles)
        vec3 envRefl = mix(uFogColor * 0.88, uSkyColor * mix(0.90, 1.08, puddleAmt), smoothstep(-0.1, 0.60, reflect(-V, N).y)) * mix(0.20, 0.96, skyVis);
        vec3 reflCol = mix(envRefl, envRefl * albedo, isMetal);
        float reflAmt = reflectivity * mix(mix(0.08, 0.24, puddleAmt), mix(0.56, 0.82, puddleAmt), fresnel) * (0.35 + 0.65 * smoothness) * mix(0.24, 1.0, skyVis);
        litColor += reflCol * reflAmt + specAcc * mix(vec3(1.0), albedo, isMetal * 0.85) * (0.18 + 0.82 * smoothness);
      }
    } else {
      litColor = texRgb * vSkyShade.y * lightFactor;
      if (uPosterize > 0.5) {
        litColor = floor(litColor * 32.0 + 0.5) / 32.0;
      }
    }

    float fogFactor = clamp((uFogFar - vFogDepth) * uFogInvSpan, 0.0, 1.0);
    gl_FragColor = vec4(mix(uFogColor, litColor, fogFactor), 1.0);
  }
`

export const waterFsSource = `
  precision mediump float;
  uniform sampler2D uAtlas;
  uniform vec3 uFogColor;
  uniform float uFogFar;
  uniform float uFogInvSpan;
  uniform float uPosterize;
  uniform float uDynamicMode;
  uniform vec3 uCameraPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunStrength;
  uniform float uRainAmount;
  uniform mediump float uTime;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  uniform vec4 uBlackoutZones[4];
  uniform int uBlackoutCount;
  varying vec2 vUV;
  varying vec2 vSkyShade;
  varying vec3 vStaticLight;
  varying vec3 vStaticFlash;
  varying vec2 vLightC;
  varying vec3 vLight0Color;
  varying vec3 vLight1Color;
  varying vec2 vNormalMat;
  varying float vFogDepth;
  varying vec3 vWorldPos;

  void main() {
    vec3 texRgb = texture2D(uAtlas, vUV).rgb;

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

    vec3 staticSteady = vStaticLight * mix(0.22, 1.0, wormDark);
    vec3 staticFlash = vStaticFlash * wormDark;
    vec3 lightContrib = 1.0 - (1.0 - staticSteady) * (1.0 - staticFlash);
    float c0 = vLightC.x * wormDark;
    if (c0 > 0.001) {
      lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight0Color * c0);
    }
    float c1 = vLightC.y * wormDark;
    if (c1 > 0.001) {
      lightContrib = 1.0 - (1.0 - lightContrib) * (1.0 - vLight1Color * c1);
    }
    vec3 ambient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * vSkyShade.x;
    vec3 lightFactor = min(vec3(1.28), ambient + lightContrib * 0.92 + vec3(flashContrib));
    float ripple = 0.92 + 0.08 * sin(vWorldPos.x * 2.4 + vWorldPos.z * 2.1 + uTime * 2.8);
    vec3 litColor = texRgb * vSkyShade.y * lightFactor * ripple;
    float outAlpha = 0.62;

    if (uDynamicMode > 0.5) {
      float nId = mod(floor(vNormalMat.x * 255.0 + 0.5), 8.0);
      vec3 N = vec3(0.0, 1.0, 0.0);
      if (nId > 0.5 && nId < 1.5) N = vec3(0.0, -1.0, 0.0);
      else if (nId < 2.5 && nId > 1.5) N = vec3(1.0, 0.0, 0.0);
      else if (nId < 3.5 && nId > 2.5) N = vec3(-1.0, 0.0, 0.0);
      else if (nId < 4.5 && nId > 3.5) N = vec3(0.0, 0.0, 1.0);
      else if (nId < 5.5 && nId > 4.5) N = vec3(0.0, 0.0, -1.0);

      if (abs(N.y) > 0.5) {
        float w1 = sin(vWorldPos.x * 2.1 + vWorldPos.z * 1.6 + uTime * 2.2);
        float w2 = cos(vWorldPos.x * 3.5 - vWorldPos.z * 2.9 - uTime * 1.7);
        float w3 = sin((vWorldPos.x - vWorldPos.z) * 5.1 + uTime * 3.2);
        float rainAmp = 0.06 + uRainAmount * 0.09;
        N = normalize(vec3((w1 * 0.5 + w2 * 0.35 + w3 * 0.25) * rainAmp, N.y, (w2 * 0.5 - w1 * 0.35 + w3 * 0.25) * rainAmp));
      }

      vec3 V = normalize(uCameraPos - vWorldPos);
      float ndv = max(0.001, abs(dot(N, V)));
      float fresnel = clamp(0.04 + 0.96 * pow(max(0.0001, 1.0 - ndv), 3.6), 0.0, 1.0);
      vec3 R = reflect(-V, N);
      float skyVis = clamp(vSkyShade.x, 0.0, 1.0);
      vec3 envRefl = mix(uFogColor * 0.82, uSkyColor * 0.96, smoothstep(-0.08, 0.58, R.y));
      vec3 waterEnv = ambient * mix(0.46, 0.78, skyVis) + pow(max(vec3(0.0001), lightContrib), vec3(1.22)) * 1.08 + vec3(flashContrib);
      vec3 murkyTint = mix(pow(max(vec3(0.0001), texRgb), vec3(1.30)) * vec3(0.26, 0.44, 0.62), vec3(0.035, 0.11, 0.21), 0.52);
      vec3 waterDeep = murkyTint * pow(max(0.0001, vSkyShade.y), 1.45) * min(vec3(1.08), waterEnv);
      vec3 reflMix = mix(lightContrib * 0.45 + envRefl * 0.22, envRefl, skyVis);
      litColor = mix(waterDeep, reflMix, fresnel * 0.76);

      // Sun / moon crisp specular sparkle on water ripples
      vec3 sunDir = normalize(uSunDir);
      if (uSunStrength > 0.01 && skyVis > 0.1) {
        vec3 H = normalize(sunDir + V);
        float specSharp = pow(max(0.0001, dot(N, H)), 140.0) * 1.55;
        float specBroad = pow(max(0.0001, dot(N, H)), 24.0) * 0.18;
        litColor += uSunColor * (specSharp + specBroad) * uSunStrength * skyVis;
      }
      if (flashContrib > 0.005) {
        vec3 fDir = normalize(uFlashlightPos - vWorldPos);
        vec3 Hf = normalize(fDir + V);
        litColor += vec3(1.0, 0.97, 0.90) * pow(max(0.0001, dot(N, Hf)), 64.0) * flashContrib * 0.90;
      }
      outAlpha = mix(0.72, 0.95, fresnel);
    } else if (uPosterize > 0.5) {
      litColor = floor(litColor * 32.0 + 0.5) / 32.0;
    }

    float fogFactor = clamp((uFogFar - vFogDepth) * uFogInvSpan, 0.0, 1.0);
    gl_FragColor = vec4(mix(uFogColor, litColor, fogFactor), outAlpha);
  }
`

export const POST_VS = `
  attribute vec2 aPos;
  varying vec2 vUV;
  void main() {
    vUV = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`

export const POST_BLOOM_EXTRACT_FS = `
  precision mediump float;
  uniform sampler2D uScene;
  uniform float uThreshold;
  uniform float uSoftKnee;
  varying vec2 vUV;
  void main() {
    vec3 col = texture2D(uScene, clamp(vUV, vec2(0.001), vec2(0.999))).rgb;
    float br = max(col.r, max(col.g, col.b));
    float knee = max(0.001, uThreshold * uSoftKnee);
    float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
    soft = (soft * soft) / (4.0 * knee + 0.0001);
    float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
    gl_FragColor = vec4(col * max(0.0, contrib), 1.0);
  }
`

export const POST_BLUR_FS = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec2 uDir;
  varying vec2 vUV;
  void main() {
    vec3 c = texture2D(uTex, vUV).rgb * 0.227027;
    vec2 d1 = uDir * 1.384615;
    vec2 d2 = uDir * 3.230769;
    c += texture2D(uTex, clamp(vUV + d1, vec2(0.001), vec2(0.999))).rgb * 0.316216;
    c += texture2D(uTex, clamp(vUV - d1, vec2(0.001), vec2(0.999))).rgb * 0.316216;
    c += texture2D(uTex, clamp(vUV + d2, vec2(0.001), vec2(0.999))).rgb * 0.070270;
    c += texture2D(uTex, clamp(vUV - d2, vec2(0.001), vec2(0.999))).rgb * 0.070270;
    gl_FragColor = vec4(c, 1.0);
  }
`

export const POST_FS = `
  precision mediump float;
  uniform sampler2D uScene;
  uniform sampler2D uBloomTex;
  uniform vec2 uTexelSize;
  uniform float uBlurAmount;
  uniform float uGlitchAmount;
  uniform float uGlitchSeed;
  uniform float uEyelidClose;
  uniform float uTime;
  uniform float uDinerCrt;
  uniform float uDinerCrimson;
  uniform float uVanceCrimson;
  uniform float uRestFatigue;
  uniform float uVhsReplay;
  uniform float uDynamicMode;
  uniform float uBloomStrength;
  uniform vec2 uSunScreenPos;
  uniform float uSunShaftStrength;
  uniform vec3 uSunShaftColor;
  uniform float uDynamicHigh;
  uniform float uDynamicIndoor;
  varying vec2 vUV;

  vec3 acesFilm(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 sampleScene(vec2 uv) {
    return texture2D(uScene, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
  }

  void main() {
    float g = clamp(uGlitchAmount, 0.0, 1.0);
    float b = clamp(uBlurAmount, 0.0, 1.0);
    vec2 uv = vUV;
    float tearMask = 0.0;
    float invertCell = 0.0;
    float voidDropout = 0.0;
    float tintCell = 0.0;
    float fineNoise = 0.0;

    if (g > 0.001) {
      // Quantized stutter clock (~12Hz) so tears read cleanly without rapid strobing
      float stepFast = floor(uTime * 12.0);
      float stepSlow = floor(uTime * 7.5);
      float seedBase = uGlitchSeed + stepFast * 1.73;

      // 1. Horizontal scanline/band shearing across the viewport
      float bandCoarse = floor(uv.y * 16.0 + hash12(vec2(stepSlow, uGlitchSeed)) * 4.0);
      float bandFine = floor(uv.y * 84.0);
      float rCoarse = hash12(vec2(bandCoarse, seedBase));
      float rFine = hash12(vec2(bandFine, seedBase + 17.3));

      float coarseActive = step(0.65 - g * 0.22, rCoarse);
      float fineActive = step(0.78 - g * 0.16, rFine);
      float coarseDir = (hash12(vec2(bandCoarse + 9.1, seedBase)) - 0.5) * 2.0;
      float fineDir = (hash12(vec2(bandFine + 3.7, seedBase)) - 0.5) * 2.0;

      float tearOffset = coarseActive * coarseDir * (0.040 * g) + fineActive * fineDir * (0.014 * g);
      tearMask = clamp(coarseActive + fineActive * 0.6, 0.0, 1.0);

      // 2. Displaced rectangular reality-fracture cells
      vec2 cellGridA = floor(uv * vec2(12.0, 18.0));
      vec2 cellGridB = floor(uv * vec2(26.0, 36.0));
      float rCellA = hash12(cellGridA + vec2(seedBase * 0.37, uGlitchSeed));
      float rCellB = hash12(cellGridB + vec2(seedBase * 0.71, uGlitchSeed + 5.2));

      float cellShiftActive = step(0.86 - g * 0.14, rCellA);
      vec2 cellOffset = vec2(
        (hash12(cellGridA + vec2(13.1, seedBase)) - 0.5) * 0.075,
        (hash12(cellGridA + vec2(29.4, seedBase)) - 0.5) * 0.04
      ) * cellShiftActive * g;

      // Brief vertical sync shudder
      float syncJitter = (hash12(vec2(stepFast, 91.7)) - 0.5) * 0.008 * g * step(0.6, hash12(vec2(stepFast, 4.2)));

      uv = clamp(uv + vec2(tearOffset + cellOffset.x, cellOffset.y + syncJitter), vec2(0.001), vec2(0.999));

      voidDropout = step(0.972 - g * 0.035, rCellB) * g;
      invertCell = step(0.958 - g * 0.042, rCellA) * step(0.32, g);
      tintCell = step(0.90 - g * 0.07, rCellB) * g;
      fineNoise = hash12(floor(uv * vec2(320.0, 200.0)) + vec2(stepFast * 7.3, uGlitchSeed));
    }

    vec3 rgb;
    if (b > 0.01) {
      float radius = 2.6 * b;
      vec2 wobble = vec2(
        sin(uTime * 2.2 + uv.y * 8.0),
        cos(uTime * 1.8 + uv.x * 8.0)
      ) * uTexelSize * (1.2 * b);
      vec2 buv = clamp(uv + wobble, vec2(0.002), vec2(0.998));

      vec2 t = uTexelSize * radius;
      vec3 col = sampleScene(buv) * 0.24;
      col += sampleScene(buv + vec2( t.x,  0.0)) * 0.12;
      col += sampleScene(buv + vec2(-t.x,  0.0)) * 0.12;
      col += sampleScene(buv + vec2( 0.0,  t.y)) * 0.12;
      col += sampleScene(buv + vec2( 0.0, -t.y)) * 0.12;
      col += sampleScene(buv + vec2( t.x * 1.4,  t.y * 1.4)) * 0.07;
      col += sampleScene(buv + vec2(-t.x * 1.4,  t.y * 1.4)) * 0.07;
      col += sampleScene(buv + vec2( t.x * 1.4, -t.y * 1.4)) * 0.07;
      col += sampleScene(buv + vec2(-t.x * 1.4, -t.y * 1.4)) * 0.07;

      float edge = length(vUV - 0.5) * 1.4;
      vec3 toxicTint = vec3(0.45, 0.72, 0.34);
      rgb = mix(col, col * toxicTint, clamp(edge * 0.38 * b, 0.0, 0.35));
    } else {
      rgb = sampleScene(uv);
    }

    if (g > 0.001) {
      // 3. Chromatic aberration (RGB channel desync amplified across torn seams)
      float caShift = 0.003 + 0.011 * g + 0.012 * tearMask * g;
      float caVert = (0.002 * g) * (hash12(vec2(floor(vUV.y * 24.0), floor(uTime * 12.0))) - 0.5);
      float rCh = sampleScene(uv + vec2(caShift, caVert)).r;
      float bCh = sampleScene(uv - vec2(caShift, caVert)).b;
      vec3 splitCol = vec3(rCh, rgb.g, bCh);
      rgb = mix(rgb, splitCol, clamp(0.42 + g * 0.48, 0.0, 1.0));

      // 4. Rolling sync tear, seam static & softened phosphor/void dropouts
      float scanRoll = smoothstep(0.75, 1.0, sin(vUV.y * 14.0 - uTime * 22.0));
      float staticMix = clamp((tearMask * 0.20 + scanRoll * 0.10) * g, 0.0, 0.28);
      vec3 staticCol = mix(vec3(0.06, 0.18, 0.10), vec3(0.85, 0.98, 0.92), step(0.58, fineNoise));
      rgb = mix(rgb, staticCol, staticMix * step(0.45, fineNoise));

      float scanDim = 1.0 - 0.10 * g * (0.5 + 0.5 * sin(vUV.y * 260.0));
      rgb *= scanDim;

      vec3 fractureHue = mix(vec3(0.12, 0.95, 0.42), vec3(0.18, 0.88, 1.0), step(0.5, fineNoise));
      rgb = mix(rgb, rgb * 0.55 + fractureHue * 0.45, tintCell * 0.28);
      if (invertCell > 0.5) {
        rgb = mix(rgb, vec3(1.0) - rgb, 0.28 * g);
      }
      rgb = mix(rgb, vec3(0.01, 0.02, 0.015), voidDropout * 0.45);
    }

    float crt = clamp(uDinerCrt, 0.0, 1.0);
    if (crt > 0.001) {
      float crim = clamp(uDinerCrimson, 0.0, 1.0);
      // Strict monochrome grayscale base with crisp contrast
      float lum = dot(rgb, vec3(0.299, 0.587, 0.114));
      float contrast = smoothstep(0.04, 0.94, lum);
      vec3 monoCol = vec3(contrast);
      // High-contrast harsh crimson shift when jukebox triggers
      vec3 crimCol = vec3(pow(contrast, 0.85) * 1.18, pow(contrast, 2.2) * 0.14, pow(contrast, 2.4) * 0.15);
      vec3 targetDiner = mix(monoCol, crimCol, crim);
      // Subtle horizontal CRT scanlines
      float scan = 1.0 - (0.09 + 0.06 * crim) * (0.5 + 0.5 * sin(vUV.y * 540.0 + uTime * 2.0));
      // Faint VHS tracking static & paused-tape flicker
      float staticNoise = (hash12(floor(vUV * vec2(320.0, 220.0)) + floor(uTime * 18.0)) - 0.5) * (0.055 + 0.05 * crim);
      float barY = fract(uTime * 0.11);
      float vhsBand = smoothstep(0.02, 0.0, abs(vUV.y - barY)) * (0.04 + 0.05 * crim);
      // Soft CRT edge vignette
      vec2 vc = vUV - 0.5;
      float vig = 1.0 - clamp(dot(vc, vc) * (0.78 + 0.55 * crim), 0.0, 0.55);
      targetDiner = clamp((targetDiner * scan + staticNoise + vhsBand) * vig, 0.0, 1.0);
      rgb = mix(rgb, targetDiner, crt);
    }

    float vCrim = clamp(uVanceCrimson, 0.0, 1.0);
    if (vCrim > 0.002) {
      float vPulse = 0.5 + 0.5 * sin(uTime * (2.6 + vCrim * 2.8));
      vec2 vUv = vUV - 0.5;
      float vDist2 = dot(vUv, vUv);
      float vVig = smoothstep(0.10, 0.62, vDist2);
      vec3 redGrade = vec3(
        rgb.r * (1.0 + 0.42 * vCrim) + (0.09 + 0.05 * vPulse) * vCrim,
        rgb.g * (1.0 - 0.46 * vCrim),
        rgb.b * (1.0 - 0.50 * vCrim)
      );
      float redMix = clamp(vCrim * (0.62 + 0.14 * vPulse), 0.0, 0.82);
      rgb = mix(rgb, redGrade, redMix);
      vec3 edgeCrimson = vec3(0.42 + 0.14 * vPulse, 0.02, 0.03);
      rgb = mix(rgb, rgb * 0.48 + edgeCrimson * 0.52, vVig * vCrim * 0.62);
      rgb = clamp(rgb, 0.0, 1.0);
    }

    float lid = clamp(uEyelidClose, 0.0, 1.0);
    if (lid > 0.001) {
      float dx = vUV.x - 0.5;
      float arch = dx * dx * 0.18 * (1.0 - lid * 0.72);
      float halfGap = max(0.0, 0.52 * (1.0 - lid) + 0.015 * (1.0 - lid));
      float dy = abs(vUV.y - 0.5) + arch;
      float openMask = 1.0 - smoothstep(max(0.0, halfGap - 0.065), halfGap + 0.02, dy);
      rgb *= mix(0.28, 1.0, 1.0 - lid * 0.78);
      rgb = mix(vec3(0.0), rgb, openMask * (1.0 - smoothstep(0.86, 0.98, lid)));
      if (lid >= 0.98) {
        rgb = vec3(0.0);
      }
    }

    float fatigue = clamp(uRestFatigue, 0.0, 1.0);
    if (fatigue > 0.005) {
      float sway = sin(uTime * 1.9 + vUV.y * 5.0) * 0.0022 * fatigue;
      vec2 fUv = clamp(vUV + vec2(sway, 0.0), vec2(0.001), vec2(0.999));
      float ca = 0.0025 * fatigue;
      vec3 fSplit = vec3(
        sampleScene(fUv + vec2(ca, 0.0)).r,
        rgb.g,
        sampleScene(fUv - vec2(ca, 0.0)).b
      );
      rgb = mix(rgb, fSplit, 0.45 * fatigue);
      float fLum = dot(rgb, vec3(0.299, 0.587, 0.114));
      vec3 fDesat = mix(rgb, vec3(fLum) * vec3(0.86, 0.84, 1.04), 0.36 * fatigue);
      vec2 vc = vUV - 0.5;
      float fVig = 1.0 - clamp(dot(vc, vc) * (1.25 + 1.15 * fatigue) * fatigue, 0.0, 0.78);
      rgb = fDesat * fVig;
    }

    float vhs = clamp(uVhsReplay, 0.0, 1.0);
    if (vhs > 0.001) {
      vec2 vc = vUV - 0.5;
      float r2 = dot(vc, vc);
      vec2 cUv = vUV + vc * (r2 * 0.14);
      if (cUv.x < 0.002 || cUv.x > 0.998 || cUv.y < 0.002 || cUv.y > 0.998) {
        rgb = mix(rgb, vec3(0.01, 0.012, 0.012), vhs);
      } else {
        float barPos = fract(uTime * 0.14);
        float barBand = smoothstep(0.05, 0.0, abs(cUv.y - barPos));
        float rowNoise = hash12(vec2(floor(cUv.y * 180.0), floor(uTime * 24.0))) - 0.5;
        float switchStrip = step(0.945, cUv.y);
        float horizWarp = (barBand * 0.016 + switchStrip * 0.025) * rowNoise * vhs;
        vec2 tUv = clamp(cUv + vec2(horizWarp, 0.0), vec2(0.002), vec2(0.998));

        float chBleed = 0.0028 + 0.0045 * barBand;
        float vr = sampleScene(tUv + vec2(chBleed, 0.0)).r;
        float vg = sampleScene(tUv).g;
        float vb = sampleScene(tUv - vec2(chBleed, 0.0)).b;
        vec3 vhsCol = vec3(vr, vg, vb);

        float scanLine = 1.0 - 0.14 * (0.5 + 0.5 * sin(cUv.y * 460.0));
        float grain = (hash12(floor(cUv * vec2(320.0, 210.0)) + floor(uTime * 24.0)) - 0.5) * 0.085;
        float trackStatic = (barBand * 0.24 + switchStrip * 0.36) * abs(rowNoise);
        float vVig = 1.0 - clamp(r2 * 0.72, 0.0, 0.52);

        vhsCol = vhsCol * scanLine + vec3(grain + trackStatic);
        vhsCol = clamp(vhsCol * vVig, 0.0, 1.0);
        rgb = mix(rgb, vhsCol, vhs);
      }
    }

    if (uDynamicMode > 0.5) {
      // Soft half/quarter-res bloom from emissive lights, neon, screens & bright sky
      vec3 bloom = texture2D(uBloomTex, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
      rgb += bloom * uBloomStrength;

      // Screen-space radial light rays (god rays) streaming from the sun outdoors
      if (uSunShaftStrength > 0.004) {
        vec2 delta = (uv - uSunScreenPos) * (0.86 / (uDynamicHigh > 0.5 ? 12.0 : 8.0));
        vec2 rUv = uv;
        float decay = 1.0;
        vec3 shaftAcc = vec3(0.0);
        float dither = hash12(gl_FragCoord.xy + vec2(fract(uTime) * 7.1, 3.7)) - 0.5;
        rUv += delta * dither * 0.5;
        for (int i = 0; i < 12; i++) {
          if (uDynamicHigh < 0.5 && i >= 8) break;
          rUv -= delta;
          vec3 sCol = texture2D(uBloomTex, clamp(rUv, vec2(0.002), vec2(0.998))).rgb;
          float sLuma = dot(sCol, vec3(0.299, 0.587, 0.114));
          shaftAcc += sCol * smoothstep(0.42, 0.92, sLuma) * decay;
          decay *= (uDynamicHigh > 0.5 ? 0.91 : 0.87);
        }
        float normScale = uDynamicHigh > 0.5 ? 0.085 : 0.12;
        rgb += shaftAcc * normScale * uSunShaftStrength * uSunShaftColor;
      }

      // Grounded dark cinematic ACES filmic tone map + subtle contrast toe + moody vignette
      rgb = acesFilm(rgb * 0.88);
      rgb = pow(max(vec3(0.0001), rgb), vec3(1.16));
      float lumD = dot(rgb, vec3(0.299, 0.587, 0.114));
      rgb = clamp(mix(vec3(lumD), rgb, 0.96), 0.0, 1.0);
      vec2 vcD = vUV - 0.5;
      float vigStr = mix(0.36, 0.62, clamp(uDynamicIndoor, 0.0, 1.0));
      float vigMax = mix(0.18, 0.30, clamp(uDynamicIndoor, 0.0, 1.0));
      float vigD = 1.0 - clamp(dot(vcD, vcD) * vigStr, 0.0, vigMax);
      rgb *= vigD;
    }

    gl_FragColor = vec4(rgb, 1.0);
  }
`

export const SKY_GRAD_VS = `
  attribute vec3 aPos;
  uniform mat4 uProjection;
  uniform mat4 uViewRot;
  varying vec3 vDir;
  void main() {
    gl_Position = uProjection * uViewRot * vec4(aPos, 1.0);
    vDir = aPos;
  }
`

export const SKY_GRAD_FS = `
  precision mediump float;
  uniform vec3 uTopColor;
  uniform vec3 uBottomColor;
  uniform vec3 uSunDir;
  uniform float uSunsetStrength;
  uniform float uSkyAlpha;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float grad = smoothstep(-0.18, 0.48, d.y);
    vec3 col = mix(uBottomColor, uTopColor, grad);
    if (uSunsetStrength > 0.001) {
      float sunAlign = max(0.0, dot(d, uSunDir));
      float horizonBand = 1.0 - smoothstep(-0.18, 0.42, d.y);
      col += vec3(0.16, 0.09, 0.02) * pow(sunAlign, 4.0) * horizonBand * uSunsetStrength;
    }
    float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    gl_FragColor = vec4(clamp(col + vec3(dither), 0.0, 1.0), uSkyAlpha);
  }
`

export const SKY_VS = `
  attribute vec3 aPos;
  attribute vec4 aColor;
  uniform mat4 uProjection;
  uniform mat4 uViewRot;
  varying vec4 vColor;
  void main() {
    gl_Position = uProjection * uViewRot * vec4(aPos, 1.0);
    vColor = aColor;
  }
`

export const SKY_FS = `
  precision mediump float;
  varying vec4 vColor;
  void main() {
    gl_FragColor = vColor;
  }
`

