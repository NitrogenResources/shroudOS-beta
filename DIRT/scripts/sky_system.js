import { Registry } from './registry.js'

const PROLOGUE_SUNRISE_TIME = 10
const HORIZON_GRADIENT_T = 0.183
const TWILIGHT_PEAK = 0.85

function readColor3(arr, fallback) {
  return Array.isArray(arr) && arr.length >= 3 ? arr : fallback
}

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v)
}

function writeRgb(target, r, g, b) {
  if (!target) return
  target[0] = r
  target[1] = g
  target[2] = b
}

export function computeDayNightState(ctx, timeSec, outFactor, rainAmount = 0, isDream = false, isLightsOut = false, precomputedBiomeId = null, lightningFlash = 0) {
  const {
    world = null,
    player = null,
    prologueState = null,
    dayCycleSeconds = 600,
    nowSec = 0,
    outFogColor = null,
    outAmbientColor = null,
    outSkyColor = null,
  } = ctx || {}

  const angle = (timeSec / dayCycleSeconds) * Math.PI * 2
  const sx = Math.cos(angle)
  const sy = Math.sin(angle)
  const sz = 0.28
  const sLen = Math.hypot(sx, sy, sz) || 1
  const sunDir = [sx / sLen, sy / sLen, sz / sLen]
  const moonDir = [-sunDir[0], -sunDir[1], -sunDir[2]]

  const daylight = clamp01((sunDir[1] + 0.14) / 0.42)
  const twilight = Math.max(0, 1 - Math.abs(sunDir[1]) / 0.24) * TWILIGHT_PEAK
  const isDaytime = sunDir[1] > -0.02
  const storm = clamp01(rainAmount)

  if (world?.dimension === 'prologue') {
    const dimDef = Registry.getDimensionDef('prologue')
    if (prologueState?.inSubLab) {
      const quarantined = Boolean(prologueState?.quarantined || world?.prologueQuarantined)
      const pulse = quarantined ? 0.25 : (0.5 + 0.5 * Math.sin(nowSec * 4.2))
      const ambR = (quarantined ? 0.14 : 0.22) + pulse * (quarantined ? 0.06 : 0.22)
      const ambG = (quarantined ? 0.08 : 0.05) + pulse * 0.03
      const ambB = (quarantined ? 0.10 : 0.06) + pulse * 0.04
      const fogR = (quarantined ? 0.08 : 0.14) + pulse * (quarantined ? 0.04 : 0.14)
      const fogG = (quarantined ? 0.05 : 0.03) + pulse * 0.02
      const fogB = (quarantined ? 0.06 : 0.04) + pulse * 0.03
      writeRgb(outFogColor, fogR, fogG, fogB)
      writeRgb(outAmbientColor, ambR, ambG, ambB)
      writeRgb(outSkyColor, ambR, ambG, ambB)
      return {
        sunDir,
        moonDir,
        daylight: 0,
        twilight: 0,
        isDaytime: false,
        skyTop: [0.06, 0.01, 0.02],
        skyBottom: [0.16, 0.04, 0.05],
        fogColor: [fogR, fogG, fogB],
        ambientColor: [ambR, ambG, ambB],
        sunColor: [0, 0, 0],
        moonColor: [0, 0, 0],
        starVisibility: 0,
      }
    }
    if (!prologueState?.quarantined && !world?.prologueQuarantined) {
      // Lock outdoor intro prologue to early morning sunrise
      const riseAngle = (PROLOGUE_SUNRISE_TIME / dayCycleSeconds) * Math.PI * 2
      const psx = Math.cos(riseAngle)
      const psy = Math.sin(riseAngle)
      const psz = 0.28
      const psLen = Math.hypot(psx, psy, psz) || 1
      const pSunDir = [psx / psLen, psy / psLen, psz / psLen]
      const pMoonDir = [-pSunDir[0], -pSunDir[1], -pSunDir[2]]
      const top = readColor3(dimDef?.skyTop, [0.16, 0.21, 0.42])
      const bot = readColor3(dimDef?.skyBottom, [0.88, 0.42, 0.18])
      const fog = readColor3(dimDef?.fogColor, [0.72, 0.44, 0.30])
      const amb = readColor3(dimDef?.ambientColor, [0.42, 0.31, 0.26])
      writeRgb(outFogColor, fog[0], fog[1], fog[2])
      writeRgb(outAmbientColor, amb[0], amb[1], amb[2])
      writeRgb(outSkyColor, amb[0], amb[1], amb[2])
      return {
        sunDir: pSunDir,
        moonDir: pMoonDir,
        daylight: 0.48,
        twilight: 0.78,
        isDaytime: true,
        skyTop: [top[0], top[1], top[2]],
        skyBottom: [bot[0], bot[1], bot[2]],
        fogColor: [fog[0], fog[1], fog[2]],
        ambientColor: [amb[0], amb[1], amb[2]],
        sunsetStrength: 0.85,
        sunColor: [1.0, 0.72, 0.42],
        moonColor: [0, 0, 0],
        starVisibility: 0.18,
      }
    }
    // Quarantined Oakridge uses the standard outdoor cycle below
  }

  if (isDream) {
    const dimId = world?.dimension && Registry.isDreamRealm(world.dimension) ? world.dimension : 'dream'
    const dreamDimDef = Registry.getDimensionDef(dimId)
    const dreamBiomeId = precomputedBiomeId || dreamDimDef?.defaultBiome || dimId
    const dreamBiomeDef = Registry.getBiomeDef(dreamBiomeId)
    const dFog = readColor3(dreamBiomeDef?.fogColor, readColor3(dreamDimDef?.fogColor, null))
    const dAmb = readColor3(dreamBiomeDef?.ambientColor, readColor3(dreamDimDef?.ambientColor, null))

    if (dreamDimDef?.outdoor && dreamDimDef?.dynamicDayNight) {
      // Dynamic outdoor dream realms share the standard cycling skybox below
    } else if (dreamDimDef?.outdoor && Array.isArray(dreamDimDef.skyTop) && Array.isArray(dreamDimDef.skyBottom)) {
      const flash = clamp01(lightningFlash)
      let topR = dreamDimDef.skyTop[0]
      let topG = dreamDimDef.skyTop[1]
      let topB = dreamDimDef.skyTop[2]
      let botR = dreamDimDef.skyBottom[0]
      let botG = dreamDimDef.skyBottom[1]
      let botB = dreamDimDef.skyBottom[2]
      if (flash > 0) {
        topR += (0.78 - topR) * flash * 0.72
        topG += (0.88 - topG) * flash * 0.72
        topB += (1.0 - topB) * flash * 0.72
        botR += (0.86 - botR) * flash * 0.76
        botG += (0.93 - botG) * flash * 0.76
        botB += (1.0 - botB) * flash * 0.76
      }
      const skyR = botR + (topR - botR) * HORIZON_GRADIENT_T
      const skyG = botG + (topG - botG) * HORIZON_GRADIENT_T
      const skyB = botB + (topB - botB) * HORIZON_GRADIENT_T
      const inFogR = dFog ? dFog[0] * 0.55 : 0.08
      const inFogG = dFog ? dFog[1] * 0.55 : 0.14
      const inFogB = dFog ? dFog[2] * 0.65 : 0.36
      const fogR = Math.min(1, inFogR + (skyR - inFogR) * outFactor + flash * 0.35)
      const fogG = Math.min(1, inFogG + (skyG - inFogG) * outFactor + flash * 0.40)
      const fogB = Math.min(1, inFogB + (skyB - inFogB) * outFactor + flash * 0.45)

      const ambBaseR = dAmb ? dAmb[0] : 0.24
      const ambBaseG = dAmb ? dAmb[1] : 0.31
      const ambBaseB = dAmb ? dAmb[2] : 0.56
      const ambR = Math.min(1, ambBaseR + (0.92 - ambBaseR) * flash * 0.55)
      const ambG = Math.min(1, ambBaseG + (0.96 - ambBaseG) * flash * 0.55)
      const ambB = Math.min(1, ambBaseB + (1.0 - ambBaseB) * flash * 0.55)
      writeRgb(outFogColor, fogR, fogG, fogB)
      writeRgb(outAmbientColor, ambR, ambG, ambB)
      writeRgb(outSkyColor, ambR, ambG, ambB)

      return {
        sunDir,
        moonDir,
        daylight: 0,
        twilight: 0,
        isDaytime: false,
        skyTop: [topR, topG, topB],
        skyBottom: [botR, botG, botB],
        sunsetStrength: 0,
        hideCelestials: true,
      }
    } else {
      const fogR = dFog ? dFog[0] : 0.72
      const fogG = dFog ? dFog[1] : 0.18
      const fogB = dFog ? dFog[2] : 0.56
      const ambR = dAmb ? dAmb[0] : 0.52
      const ambG = dAmb ? dAmb[1] : 0.28
      const ambB = dAmb ? dAmb[2] : 0.48
      writeRgb(outFogColor, fogR, fogG, fogB)
      writeRgb(outAmbientColor, ambR, ambG, ambB)
      writeRgb(outSkyColor, ambR, ambG, ambB)

      return {
        sunDir,
        moonDir,
        daylight: 0,
        twilight: 0,
        isDaytime: false,
        skyTop: [fogR, fogG, fogB],
        skyBottom: [fogR, fogG, fogB],
        sunsetStrength: 0,
        hideCelestials: true,
      }
    }
  }

  const twilightNorm = clamp01(twilight / TWILIGHT_PEAK)
  let skyTopR = 0.012 + (0.35 - 0.012) * daylight
  let skyTopG = 0.015 + (0.58 - 0.015) * daylight
  let skyTopB = 0.032 + (0.86 - 0.032) * daylight
  skyTopR += (0.15 - skyTopR) * twilightNorm * 0.78
  skyTopG += (0.19 - skyTopG) * twilightNorm * 0.78
  skyTopB += (0.38 - skyTopB) * twilightNorm * 0.78

  let skyBotR = 0.125 + (0.095 - 0.125) * daylight
  let skyBotG = 0.075 + (0.215 - 0.075) * daylight
  let skyBotB = 0.250 + (0.480 - 0.250) * daylight
  skyBotR += (0.88 - skyBotR) * twilightNorm * 0.92
  skyBotG += (0.37 - skyBotG) * twilightNorm * 0.92
  skyBotB += (0.09 - skyBotB) * twilightNorm * 0.92

  const stormTopR = 0.018 + (0.115 - 0.018) * daylight
  const stormTopG = 0.020 + (0.125 - 0.020) * daylight
  const stormTopB = 0.026 + (0.145 - 0.026) * daylight
  skyTopR += (stormTopR - skyTopR) * storm
  skyTopG += (stormTopG - skyTopG) * storm
  skyTopB += (stormTopB - skyTopB) * storm

  const stormBotR = 0.045 + (0.070 - 0.045) * daylight
  const stormBotG = 0.038 + (0.088 - 0.038) * daylight
  const stormBotB = 0.068 + (0.120 - 0.068) * daylight
  skyBotR += (stormBotR - skyBotR) * storm
  skyBotG += (stormBotG - skyBotG) * storm
  skyBotB += (stormBotB - skyBotB) * storm

  const skyR = skyBotR + (skyTopR - skyBotR) * HORIZON_GRADIENT_T
  const skyG = skyBotG + (skyTopG - skyBotG) * HORIZON_GRADIENT_T
  const skyB = skyBotB + (skyTopB - skyBotB) * HORIZON_GRADIENT_T

  let forestAmbR = 0.18 + (0.64 - 0.18) * daylight + twilight * 0.06
  let forestAmbG = 0.20 + (0.66 - 0.20) * daylight + twilight * 0.03
  let forestAmbB = 0.28 + (0.70 - 0.28) * daylight

  const stormAmbR = 0.12 + (0.26 - 0.12) * daylight
  const stormAmbG = 0.13 + (0.28 - 0.13) * daylight
  const stormAmbB = 0.16 + (0.31 - 0.16) * daylight
  forestAmbR += (stormAmbR - forestAmbR) * storm * 0.85
  forestAmbG += (stormAmbG - forestAmbG) * storm * 0.85
  forestAmbB += (stormAmbB - forestAmbB) * storm * 0.85

  const outdoorFlash = clamp01(lightningFlash) * outFactor
  if (outdoorFlash > 0.001) {
    skyTopR += (0.80 - skyTopR) * outdoorFlash * 0.78
    skyTopG += (0.90 - skyTopG) * outdoorFlash * 0.78
    skyTopB += (1.0 - skyTopB) * outdoorFlash * 0.78
    skyBotR += (0.88 - skyBotR) * outdoorFlash * 0.82
    skyBotG += (0.94 - skyBotG) * outdoorFlash * 0.82
    skyBotB += (1.0 - skyBotB) * outdoorFlash * 0.82
    forestAmbR += (0.86 - forestAmbR) * outdoorFlash * 0.45
    forestAmbG += (0.92 - forestAmbG) * outdoorFlash * 0.45
    forestAmbB += (1.0 - forestAmbB) * outdoorFlash * 0.45
  }

  const inFogR = isLightsOut ? 0.008 : 0.02
  const inFogG = isLightsOut ? 0.009 : 0.022
  const inFogB = isLightsOut ? 0.011 : 0.025
  const inAmb = isLightsOut ? 0.04 : 0.16

  const activeDimDef = world?.dimension ? Registry.getDimensionDef(world.dimension) : null
  const activeBiomeId = precomputedBiomeId !== null
    ? precomputedBiomeId
    : (world && player ? world.getBiome(player.position[0], player.position[2]) : null)
  const activeBiomeDef = activeBiomeId ? Registry.getBiomeDef(activeBiomeId) : null
  const customFog = readColor3(activeBiomeDef?.fogColor, readColor3(activeDimDef?.fogColor, null))
  const customAmb = readColor3(activeBiomeDef?.ambientColor, readColor3(activeDimDef?.ambientColor, null))

  const baseFogR = customFog && !isLightsOut ? customFog[0] : inFogR
  const baseFogG = customFog && !isLightsOut ? customFog[1] : inFogG
  const baseFogB = customFog && !isLightsOut ? customFog[2] : inFogB

  const baseAmbR = customAmb && !isLightsOut ? customAmb[0] : inAmb
  const baseAmbG = customAmb && !isLightsOut ? customAmb[1] : inAmb
  const baseAmbB = customAmb && !isLightsOut ? customAmb[2] : inAmb

  writeRgb(
    outFogColor,
    baseFogR + (skyR - baseFogR) * outFactor,
    baseFogG + (skyG - baseFogG) * outFactor,
    baseFogB + (skyB - baseFogB) * outFactor
  )
  writeRgb(outAmbientColor, baseAmbR, baseAmbG, baseAmbB)

  if (world?.dimension === 'hell') {
    writeRgb(
      outSkyColor,
      baseAmbR + (forestAmbR - baseAmbR) * outFactor,
      baseAmbG + (forestAmbG - baseAmbG) * outFactor,
      baseAmbB + (forestAmbB - baseAmbB) * outFactor
    )
  } else {
    writeRgb(
      outSkyColor,
      Math.max(baseAmbR, forestAmbR),
      Math.max(baseAmbG, forestAmbG),
      Math.max(baseAmbB, forestAmbB)
    )
  }

  return {
    sunDir,
    moonDir,
    daylight,
    twilight,
    isDaytime,
    skyTop: [skyTopR, skyTopG, skyTopB],
    skyBottom: [skyBotR, skyBotG, skyBotB],
    sunsetStrength: twilightNorm * (1 - storm),
  }
}
