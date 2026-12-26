import { Registry, EMPTY_BOXES, UNIT_BOXES } from '../registry.js'
import { chunkKeyInt, distSqXZ, lightFieldKeyInt } from '../utils.js'
import { getClassicCarCollisionBoxes, getClassicCarBodyStyle } from '../car_mesh.js'
import {
  WALL_FACE_DATA,
  isIndoorWallTextBiome,
  isWritableWallBlockDef,
  isProceduralWallBlockDef,
  pickOminousWallMessage,
  chooseWallSpanForText,
  hashWallTextKey,
  sanitizeWallTextInput,
} from '../wall_text.js'
import {
  MAX_BULLET_HOLES_PER_CHUNK,
  isFullSolidBulletBlock,
  normalToBulletFace,
  createBulletHoleEntry,
} from '../bullet_holes.js'
import { getJournalEntryCount } from '../computer.js'

export function installPrologueGen(VoxelWorldClass, deps) {
  const { CHUNK_WIDTH, CHUNK_HEIGHT, CHUNK_DEPTH, BLOCKS } = deps
  class _Methods {
  generatePrologueChunk(chunk, ids) {
    const layout = this.getPrologueLayout()
    const groundY = layout.groundY
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1

    const grassId = ids.grassId || Registry.getBlockNum('grass')
    const dirtId = ids.dirtId || Registry.getBlockNum('dirt')
    const stoneId = ids.stoneId || Registry.getBlockNum('stone')
    const sandId = Registry.getBlockNum('sand') || dirtId
    const gravelId = Registry.getBlockNum('gravel') || stoneId
    const waterId = ids.waterId || Registry.getBlockNum('water') || BLOCKS.WATER
    const forestPathId = Registry.getBlockNum('forest_path') || dirtId
    const asphaltId = Registry.getBlockNum('asphalt') || stoneId
    const sidewalkId = Registry.getBlockNum('sidewalk') || stoneId
    const yellowFloorId = ids.yFloor || Registry.getBlockNum('yellow_floor') || sidewalkId
    const parkingLineId = Registry.getBlockNum('parking_line') || asphaltId
    const pineLogId = ids.pineLogId || Registry.getBlockNum('pine_log')
    const pineLeavesId = ids.pineLeavesId || Registry.getBlockNum('pine_leaves')
    const tallGrassId = ids.tallGrassId || Registry.getBlockNum('tall_grass')
    const forestFernId = ids.forestFernId || Registry.getBlockNum('forest_fern')
    const forestBrushId = ids.forestBrushId || Registry.getBlockNum('forest_brush')
    const berryBushId = ids.berryBushId || Registry.getBlockNum('berry_bush')
    const lampPostId = Registry.getBlockNum('suburb_lamp_post') || ids.woodenLampPostId

    const roadBarricadeId = Registry.getBlockNum('road_barricade')
    const trafficConeId = Registry.getBlockNum('traffic_cone')
    const isQuarantined = Boolean(this.prologueQuarantined)
    const ROAD_END_DIRT = isQuarantined ? 36 : 56

    // Enhanced wilderness terrain (rivers, ponds, lakes, mountains, sand/gravel shores, caves)
    // is enabled strictly for raised permanent quarantined Oakridge so the intro prologue
    // and legacy y=20 saves remain completely untouched.
    const enhancedWilderness = Boolean(isQuarantined && groundY > 20)
    const waterLevel = enhancedWilderness ? (groundY - 2) : -999
    const smoothstep = (e0, e1, x) => {
      if (e0 === e1) return x >= e0 ? 1 : 0
      const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)))
      return t * t * (3 - 2 * t)
    }

    // Distance to any of the 5 visual road exits extending out past townBounds and ending in dirt + forest
    const getRoadExitDist = (wx, wz) => {
      let best = 999
      if (wx <= -51 && wx >= -50 - ROAD_END_DIRT) {
        const dMaple = wz < -13 ? (-13 - wz) : (wz > -9 ? (wz - -9) : 0)
        const dOak = wz < 23 ? (23 - wz) : (wz > 27 ? (wz - 27) : 0)
        best = Math.min(best, dMaple, dOak)
      }
      if (wx >= 50 && wx <= 49 + ROAD_END_DIRT) {
        const dMaple = wz < -13 ? (-13 - wz) : (wz > -9 ? (wz - -9) : 0)
        const dOak = wz < 23 ? (23 - wz) : (wz > 27 ? (wz - 27) : 0)
        best = Math.min(best, dMaple, dOak)
      }
      if (wz >= 56 && wz <= 55 + ROAD_END_DIRT) {
        const dMain = wx < -3 ? (-3 - wx) : (wx > 3 ? (wx - 3) : 0)
        best = Math.min(best, dMain)
      }
      return best
    }

    // Distance to town structure content (inside townBounds, uses BFS townClearDist map)
    const getTownClearDist = (wx, wz) => {
      if (!layout.hasTownStructure || !layout.townBounds || !layout.townClearDist) return 999
      const tb = layout.townBounds
      if (wx < tb.minX || wx > tb.maxX || wz < tb.minZ || wz > tb.maxZ) return 999
      return layout.townClearDist[(wx - tb.minX) + (wz - tb.minZ) * layout.townW]
    }

    const isInsideLotClearance = (wx, wz) => {
      if (layout.hasTownStructure && layout.townBounds) {
        const tb = layout.townBounds
        if (wx >= tb.minX - 2 && wx <= tb.maxX + 2 && wz >= tb.minZ - 2 && wz <= tb.maxZ + 2) return true
      }
      // Main Street + sidewalks + cross street + sidewalks
      if (wx >= -7 && wx <= 6 && wz >= -36 && wz <= 36) return true
      if (wz >= 3 && wz <= 14 && wx >= -34 && wx <= 34) return true
      // Lab front plaza
      if (wx >= -9 && wx <= 9 && wz >= -36 && wz <= -17) return true
      // Building footprints with small yard margin
      for (const b of layout.buildings) {
        if (b.id === 'prologue_sub_lab') continue
        const rw = (b.rot & 1) === 0 ? b.w : b.d
        const rd = (b.rot & 1) === 0 ? b.d : b.w
        if (wx >= b.ax - 2 && wx <= b.ax + rw + 1 && wz >= b.az - 2 && wz <= b.az + rd + 1) return true
      }
      return false
    }

    const getTownEdgeDist = (wx, wz) => {
      if (layout.hasTownStructure && layout.townBounds) {
        const tb = layout.townBounds
        const dx = Math.max(0, (tb.minX - 4) - wx, wx - (tb.maxX + 4))
        const dz = Math.max(0, (tb.minZ - 4) - wz, wz - (tb.maxZ + 4))
        return Math.hypot(dx, dz)
      }
      return Math.max(0, Math.hypot(wx * 0.90, wz * 0.80) - 39)
    }

    // Reusable per-world flat scratch buffers (avoids 256 object allocations per generated chunk)
    const colCount = CHUNK_WIDTH * CHUNK_DEPTH
    if (!this._progColTopY || this._progColTopY.length !== colCount) {
      this._progColTopY = new Int16Array(colCount)
      this._progColWaterKind = new Uint8Array(colCount)
      this._progColTownEdge = new Float32Array(colCount)
      this._progColRoadFlat = new Float32Array(colCount)
    }
    const colTopY = this._progColTopY
    const colWaterKind = this._progColWaterKind
    const colTownEdge = this._progColTownEdge
    const colRoadFlat = this._progColRoadFlat

    const hillStartDist = layout.hasTownStructure ? 64 : 39
    // Sample wilderness column metadata into scratch variables (zero heap allocation)
    let tmpTopY = groundY
    let tmpWaterKind = 0
    let tmpTownEdgeDist = 0
    let tmpRoadFlatT = 1
    const sampleWildernessInto = (wx, wz) => {
      if (!enhancedWilderness) {
        const dist = Math.hypot(wx * 0.90, wz * 0.80)
        let topY = groundY
        if (dist > hillStartDist && !isInsideLotClearance(wx, wz)) {
          const hillT = Math.min(1, (dist - hillStartDist) / 28)
          const n1 = Math.sin(wx * 0.045 + this.seed * 0.13) * Math.cos(wz * 0.041 - this.seed * 0.09)
          const n2 = (this.hash2D(Math.floor(wx / 10), Math.floor(wz / 10), 4411) - 0.5) * 2.0
          const n3 = (this.hash2D(Math.floor(wx / 5), Math.floor(wz / 5), 4423) - 0.5) * 0.8
          const roll = Math.max(-2.5, Math.min(8.5, 2.2 + n1 * 4.2 + n2 * 2.1 + n3))
          topY = Math.max(groundY - 2, Math.min(groundY + 14, Math.round(groundY + hillT * roll)))
          if (layout.hasTownStructure) {
            const roadD = getRoadExitDist(wx, wz)
            if (roadD <= 2) {
              topY = groundY
            } else if (roadD < 11) {
              const rt = (roadD - 2) / 9
              const blend = rt * rt * (3 - 2 * rt)
              topY = Math.round(groundY + (topY - groundY) * blend)
            }
          }
        }
        tmpTopY = topY
        tmpWaterKind = 0
        tmpTownEdgeDist = 0
        tmpRoadFlatT = 1
        return
      }

      if (isInsideLotClearance(wx, wz)) {
        tmpTopY = groundY
        tmpWaterKind = 0
        tmpTownEdgeDist = 0
        tmpRoadFlatT = 0
        return
      }

      const townEdgeDist = getTownEdgeDist(wx, wz)
      let roadFlatT = 1
      if (layout.hasTownStructure) {
        const roadD = getRoadExitDist(wx, wz)
        if (roadD <= 2) roadFlatT = 0
        else if (roadD < 14) roadFlatT = smoothstep(2, 14, roadD)
      }
      // Site B Annex clearing & service trail (quarantined raised Oakridge only)
      // Feather surrounding hills, ridges, rivers, and lakes smoothly down to groundY
      // so the compound and footpath look naturally nestled into the landscape.
      if (enhancedWilderness) {
        const annex = this.getVanceAnnexLayout()
        const adx = Math.max(0, annex.ax - wx, wx - (annex.ax + annex.w - 1))
        const adz = Math.max(0, annex.az - wz, wz - (annex.az + annex.d - 1))
        const annexDist = Math.hypot(adx, adz)
        const annexFlatT = annexDist <= 2.0 ? 0 : (annexDist < 22.0 ? smoothstep(2.0, 22.0, annexDist) : 1)
        const td = this.getVanceTrailDist(wx, wz)
        const trailFlatT = td <= 1.5 ? 0 : (td < 15.0 ? smoothstep(1.5, 15.0, td) : 1)
        const siteBFlatT = Math.min(annexFlatT, trailFlatT)
        if (siteBFlatT <= 0.001) {
          tmpTopY = groundY
          tmpWaterKind = 0
          tmpTownEdgeDist = townEdgeDist
          tmpRoadFlatT = 0
          return
        }
        roadFlatT = Math.min(roadFlatT, siteBFlatT)
      }

      // Keep gentle forest perimeter right outside town; hills ease in gradually
      const wildT = smoothstep(8, 42, townEdgeDist) * roadFlatT
      if (wildT <= 0.001) {
        tmpTopY = groundY
        tmpWaterKind = 0
        tmpTownEdgeDist = townEdgeDist
        tmpRoadFlatT = roadFlatT
        return
      }

      // Domain warp for natural meandering valleys, rivers, and ranges
      const warpX = this.fbm2D(wx, wz, 2, 0.0055, 8111) * 38
      const warpZ = this.fbm2D(wx, wz, 2, 0.0055, 8123) * 38
      const u = wx + warpX
      const v = wz + warpZ

      // 1. Base rolling forest hills
      const baseMacro = this.fbm2D(u, v, 3, 0.0082, 4411)
      const baseDetail = this.fbm2D(wx, wz, 2, 0.026, 4423)
      let hOffset = 2.0 + baseMacro * 7.5 + baseDetail * 2.2

      // 2. Mountains & ridges well outside the Oakridge valley buffer (65..130 blocks beyond town)
      let mtnMask = 0
      if (townEdgeDist > 65) {
        const mtnRegion = this.fbm2D(u, v, 3, 0.0038, 7103) * 0.5 + 0.5
        mtnMask = smoothstep(0.46, 0.78, mtnRegion) * smoothstep(65, 130, townEdgeDist)
        if (mtnMask > 0.001) {
          const ridgeRaw = 1 - Math.abs(this.fbm2D(u * 0.85, v * 0.85, 4, 0.0085, 7211))
          const ridge = ridgeRaw * ridgeRaw
          hOffset += mtnMask * (14 + ridge * 46)
        }
      }

      // 3. Winding river channels pushed farther outside town (48..86 blocks beyond town)
      let riverCarve = 0
      if (townEdgeDist > 48 && roadFlatT > 0.01) {
        const riverFade = smoothstep(48, 86, townEdgeDist) * roadFlatT * (1 - smoothstep(0.35, 0.80, mtnMask))
        if (riverFade > 0.01) {
          const riverNoise = Math.abs(this.fbm2D(u, v, 3, 0.0040, 8209))
          if (riverNoise < 0.088) {
            const rT = 1 - smoothstep(0.012, 0.088, riverNoise)
            riverCarve = rT * rT * (3 - 2 * rT) * riverFade
          }
        }
      }

      // 4. Lakes & ponds pushed farther outside town (52..92 blocks beyond town)
      let lakeCarve = 0
      let pondCarve = 0
      if (townEdgeDist > 52 && roadFlatT > 0.01) {
        const lowLandFade = smoothstep(52, 92, townEdgeDist) * roadFlatT * (1 - smoothstep(0.25, 0.65, mtnMask))
        if (lowLandFade > 0.01) {
          const lakeNoise = this.fbm2D(wx + warpX * 0.35, wz - warpZ * 0.35, 3, 0.0054, 8353)
          if (lakeNoise < -0.22) {
            lakeCarve = smoothstep(-0.22, -0.50, lakeNoise) * lowLandFade
          }
          const pondNoise = this.fbm2D(wx, wz, 2, 0.024, 8419)
          if (pondNoise < -0.38) {
            pondCarve = smoothstep(-0.38, -0.68, pondNoise) * lowLandFade
          }
        }
      }

      let rawH = groundY + wildT * hOffset
      let waterKind = 0

      if (riverCarve > 0.001) {
        const riverBedTarget = waterLevel - 4.2 + baseDetail * 0.8
        rawH = rawH + (riverBedTarget - rawH) * riverCarve
        if (riverCarve > 0.14) waterKind = 1
      }
      if (lakeCarve > 0.001) {
        const lakeBedTarget = waterLevel - 7.0 + baseDetail * 1.1
        rawH = rawH + (lakeBedTarget - rawH) * lakeCarve
        if (lakeCarve > 0.10 && waterKind === 0) waterKind = 2
      }
      if (pondCarve > 0.001) {
        const pondBedTarget = waterLevel - 3.2 + baseDetail * 0.5
        rawH = rawH + (pondBedTarget - rawH) * pondCarve
        if (pondCarve > 0.12 && waterKind === 0) waterKind = 3
      }

      // Clamp comfortably inside CHUNK_HEIGHT = 128 leaving headroom for pine trees & peaks
      tmpTopY = Math.max(8, Math.min(CHUNK_HEIGHT - 12, Math.round(rawH)))
      tmpWaterKind = waterKind
      tmpTownEdgeDist = townEdgeDist
      tmpRoadFlatT = roadFlatT
    }

    const computeTerrainTopY = (wx, wz) => {
      sampleWildernessInto(wx, wz)
      return tmpTopY
    }

    // Precompute column heights & biome tags into flat typed arrays
    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      const wx = startX + lx
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wz = startZ + lz
        const ci = lx + (lz << 4)
        sampleWildernessInto(wx, wz)
        colTopY[ci] = tmpTopY
        colWaterKind[ci] = tmpWaterKind
        colTownEdge[ci] = tmpTownEdgeDist
        colRoadFlat[ci] = tmpRoadFlatT
      }
    }

    const sb = layout.subLabBounds || { minX: -9, maxX: 9, minY: groundY - 16, maxY: groundY - 6, minZ: -63, maxZ: -28 }
    const data = chunk.data
    const fluid = chunk.fluid
    let chunkMaxY = chunk.maxDataY
    let chunkMaxCaveY = -1
    const subLabPadMinX = sb.minX - 16
    const subLabPadMaxX = sb.maxX + 16
    const subLabPadMinZ = sb.minZ - 16
    const subLabPadMaxZ = sb.maxZ + 16

    // 1. Base terrain, water bodies, sand/gravel beds, mountain rock & direct column writes
    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      const wx = startX + lx
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wz = startZ + lz
        const ci = lx + (lz << 4)
        const topY = colTopY[ci]
        const waterKind = colWaterKind[ci]
        const townEdgeDist = colTownEdge[ci]
        const roadFlatT = colRoadFlat[ci]
        const isSubmerged = enhancedWilderness && waterId > 0 && topY < waterLevel
        const isShoreBank = enhancedWilderness && !isSubmerged && topY <= waterLevel + 1 && (waterKind > 0 || townEdgeDist > 46)
        const patchN = enhancedWilderness ? this.fbm2D(wx, wz, 2, 0.085, 9103) : 0
        const detailHash = this.hash2D(wx, wz, 9157)

        // Neighbor slope for exposed mountain cliffs
        let maxSlope = 0
        if (enhancedWilderness && townEdgeDist > 42) {
          const hL = lx > 0 ? colTopY[ci - 1] : computeTerrainTopY(wx - 1, wz)
          const hR = lx < CHUNK_WIDTH - 1 ? colTopY[ci + 1] : computeTerrainTopY(wx + 1, wz)
          const hD = lz > 0 ? colTopY[ci - 16] : computeTerrainTopY(wx, wz - 1)
          const hU = lz < CHUNK_DEPTH - 1 ? colTopY[ci + 16] : computeTerrainTopY(wx, wz + 1)
          maxSlope = Math.max(Math.abs(topY - hL), Math.abs(topY - hR), Math.abs(topY - hD), Math.abs(topY - hU))
        }

        const isMountainPeak = enhancedWilderness && topY >= groundY + 30
        const isRockyCliff = enhancedWilderness && (isMountainPeak || (topY >= groundY + 12 && maxSlope >= 2) || maxSlope >= 3)
        const isGravelTalus = enhancedWilderness && !isSubmerged && topY >= groundY + 20 && topY < groundY + 34 && maxSlope >= 1 && patchN > 0.25

        // Choose surface & subsurface blocks
        let surfaceBlock = grassId
        let subBlock = dirtId
        let subDepth = 2
        if (isSubmerged) {
          // Rivers lean gravel+sand bars; lakes/ponds lean sand with patchy gravel/dirt
          if (waterKind === 1) {
            surfaceBlock = patchN > 0.08 ? gravelId : (patchN > -0.45 ? sandId : dirtId)
            subBlock = surfaceBlock === gravelId ? gravelId : sandId
          } else {
            surfaceBlock = patchN > -0.30 ? sandId : (patchN > -0.62 ? gravelId : dirtId)
            subBlock = surfaceBlock === sandId ? sandId : dirtId
          }
          subDepth = 2
        } else if (isShoreBank && roadFlatT > 0.25 && !isInsideLotClearance(wx, wz)) {
          // Sand & gravel shoreline edges around rivers, ponds, and lakes
          if (waterKind === 1) {
            surfaceBlock = patchN > 0.10 ? gravelId : (patchN > -0.50 ? sandId : grassId)
          } else if (waterKind === 2 || waterKind === 3 || (topY === waterLevel && patchN > -0.25)) {
            surfaceBlock = patchN > 0.35 ? gravelId : (patchN > -0.55 ? sandId : grassId)
          }
          if (surfaceBlock === sandId || surfaceBlock === gravelId) {
            subBlock = surfaceBlock
            subDepth = 2
          }
        } else if (isRockyCliff) {
          surfaceBlock = stoneId
          subBlock = stoneId
          subDepth = 0
        } else if (isGravelTalus) {
          surfaceBlock = gravelId
          subBlock = detailHash > 0.45 ? gravelId : stoneId
          subDepth = 1
        }

        // Direct earth column fill into chunk.data (stone base -> subsurface -> surface)
        const stoneTop = Math.max(0, topY - subDepth - 1)
        data[ci] = stoneId
        for (let y = 1; y <= stoneTop; y++) {
          data[ci + (y << 8)] = stoneId
        }
        for (let y = stoneTop + 1; y < topY; y++) {
          data[ci + (y << 8)] = subBlock
        }
        data[ci + (topY << 8)] = surfaceBlock
        if (topY > chunkMaxY) chunkMaxY = topY

        // Fill rivers, ponds, and lakes with calm source water
        if (isSubmerged) {
          const fillTop = Math.min(CHUNK_HEIGHT - 2, waterLevel)
          for (let y = topY + 1; y <= fillTop; y++) {
            const idx = ci + (y << 8)
            data[idx] = waterId
            fluid[idx] = 0
          }
          if (fillTop > chunkMaxY) chunkMaxY = fillTop
        }

        // Track maximum eligible cave Y for the chunk-wide 4x4x4 trilinear cave pass
        if (enhancedWilderness && townEdgeDist > 36) {
          const nearSubLab = wx >= subLabPadMinX && wx <= subLabPadMaxX && wz >= subLabPadMinZ && wz <= subLabPadMaxZ
          if (!nearSubLab) {
            const allowEntrance = !isSubmerged && topY >= groundY + 5 && townEdgeDist > 56
            const minCover = isSubmerged ? 6 : (allowEntrance ? 0 : 4)
            const maxCY = Math.min(CHUNK_HEIGHT - 8, topY - minCover, groundY + 26)
            if (maxCY >= 2 && maxCY > chunkMaxCaveY) chunkMaxCaveY = maxCY
          }
        }
      }
    }

    // 1b. Optimized 4x4x4 trilinear 1-octave 3D cave pass (skipped completely near town)
    if (enhancedWilderness && chunkMaxCaveY >= 2) {
      const gY = (chunkMaxCaveY >> 2) + 2
      const needed = 25 * gY
      if (!this._progCaveN1 || this._progCaveN1.length < needed) {
        this._progCaveN1 = new Float32Array(needed)
        this._progCaveN2 = new Float32Array(needed)
        this._progCaveCn = new Float32Array(needed)
      }
      const n1Grid = this._progCaveN1
      const n2Grid = this._progCaveN2
      const cnGrid = this._progCaveCn
      const caveFreq = 0.036
      const cavernFreq = 0.036
      const cavernMaxY = groundY - 10
      const cavernMaxGy = Math.min(gY - 1, Math.max(0, (cavernMaxY >> 2) + 1))

      for (let gx = 0; gx < 5; gx++) {
        const wx = startX + (gx << 2)
        const wxf = wx * caveFreq
        const wxc = wx * cavernFreq
        for (let gz = 0; gz < 5; gz++) {
          const wz = startZ + (gz << 2)
          const wzf = wz * caveFreq
          const wzc = wz * cavernFreq
          const base = (gx * 5 + gz) * gY
          for (let gy = 0; gy < gY; gy++) {
            const wy = gy << 2
            const wyf = wy * 1.15 * caveFreq
            n1Grid[base + gy] = this.valueNoise3D(wxf, wyf, wzf, 6101) * 2 - 1
            n2Grid[base + gy] = this.valueNoise3D(wxf, wyf, wzf, 6703) * 2 - 1
          }
          for (let gy = 0; gy <= cavernMaxGy; gy++) {
            const wy = gy << 2
            cnGrid[base + gy] = this.valueNoise3D(wxc, wy * 1.45 * cavernFreq, wzc, 7307) * 2 - 1
          }
        }
      }

      const TUNNEL_THRESH = 0.078
      const CAVERN_THRESH = -0.62
      for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
        const wx = startX + lx
        const gx = lx >> 2
        const tx = (lx & 3) * 0.25
        for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
          const wz = startZ + lz
          const ci = lx + (lz << 4)
          const townEdgeDist = colTownEdge[ci]
          if (townEdgeDist <= 36) continue
          if (wx >= subLabPadMinX && wx <= subLabPadMaxX && wz >= subLabPadMinZ && wz <= subLabPadMaxZ) continue
          if (enhancedWilderness) {
            const annex = this.getVanceAnnexLayout()
            if (wx >= annex.ax - 6 && wx <= annex.ax + annex.w + 5 && wz >= annex.az - 6 && wz <= annex.az + annex.d + 5) continue
          }

          const topY = colTopY[ci]
          const isSubmerged = waterId > 0 && topY < waterLevel
          const allowEntrance = !isSubmerged && topY >= groundY + 5 && townEdgeDist > 56
          const minCover = isSubmerged ? 6 : (allowEntrance ? 0 : 4)
          const maxCaveY = Math.min(CHUNK_HEIGHT - 8, topY - minCover, groundY + 26)
          if (maxCaveY < 2) continue

          const roadFlatT = colRoadFlat[ci]
          const canBreakSurface = allowEntrance && roadFlatT >= 0.9 && Math.abs(this.fbm2D(wx, wz, 2, 0.035, 7417)) >= 0.42
          const gz = lz >> 2
          const tz = (lz & 3) * 0.25
          const b00 = (gx * 5 + gz) * gY
          const b10 = ((gx + 1) * 5 + gz) * gY
          const b01 = (gx * 5 + gz + 1) * gY
          const b11 = ((gx + 1) * 5 + gz + 1) * gY

          for (let y = 2; y <= maxCaveY; y++) {
            if (y >= topY - 2 && !canBreakSurface) continue
            const gy = y >> 2
            const ty = (y & 3) * 0.25

            const c00 = n1Grid[b00 + gy] + (n1Grid[b00 + gy + 1] - n1Grid[b00 + gy]) * ty
            const c10 = n1Grid[b10 + gy] + (n1Grid[b10 + gy + 1] - n1Grid[b10 + gy]) * ty
            const c01 = n1Grid[b01 + gy] + (n1Grid[b01 + gy + 1] - n1Grid[b01 + gy]) * ty
            const c11 = n1Grid[b11 + gy] + (n1Grid[b11 + gy + 1] - n1Grid[b11 + gy]) * ty
            const x0 = c00 + (c10 - c00) * tx
            const x1 = c01 + (c11 - c01) * tx
            const v1 = x0 + (x1 - x0) * tz

            let carve = false
            if (v1 > -TUNNEL_THRESH && v1 < TUNNEL_THRESH) {
              const d00 = n2Grid[b00 + gy] + (n2Grid[b00 + gy + 1] - n2Grid[b00 + gy]) * ty
              const d10 = n2Grid[b10 + gy] + (n2Grid[b10 + gy + 1] - n2Grid[b10 + gy]) * ty
              const d01 = n2Grid[b01 + gy] + (n2Grid[b01 + gy + 1] - n2Grid[b01 + gy]) * ty
              const d11 = n2Grid[b11 + gy] + (n2Grid[b11 + gy + 1] - n2Grid[b11 + gy]) * ty
              const dx0 = d00 + (d10 - d00) * tx
              const dx1 = d01 + (d11 - d01) * tx
              const v2 = dx0 + (dx1 - dx0) * tz
              carve = v2 > -TUNNEL_THRESH && v2 < TUNNEL_THRESH
            }
            if (!carve && y <= cavernMaxY) {
              const e00 = cnGrid[b00 + gy] + (cnGrid[b00 + gy + 1] - cnGrid[b00 + gy]) * ty
              const e10 = cnGrid[b10 + gy] + (cnGrid[b10 + gy + 1] - cnGrid[b10 + gy]) * ty
              const e01 = cnGrid[b01 + gy] + (cnGrid[b01 + gy + 1] - cnGrid[b01 + gy]) * ty
              const e11 = cnGrid[b11 + gy] + (cnGrid[b11 + gy + 1] - cnGrid[b11 + gy]) * ty
              const ex0 = e00 + (e10 - e00) * tx
              const ex1 = e01 + (e11 - e01) * tx
              carve = (ex0 + (ex1 - ex0) * tz) < CAVERN_THRESH
            }
            if (carve) {
              data[ci + (y << 8)] = BLOCKS.AIR
            }
          }
        }
      }
    }

    if (chunkMaxY > chunk.maxDataY) chunk.maxDataY = chunkMaxY

    // 1c. Legacy fallback road grid/sidewalks & woodland undergrowth
    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      const wx = startX + lx
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wz = startZ + lz
        const ci = lx + (lz << 4)
        const topY = colTopY[ci]
        const isSubmerged = enhancedWilderness && waterId > 0 && topY < waterLevel
        const surfaceBlock = data[ci + (topY << 8)]

        // Legacy fallback road grid & sidewalks at groundY (only when unified prologue_town.json is absent)
        if (!layout.hasTownStructure && topY === groundY) {
          const onMainRoad = wx >= -4 && wx <= 3 && wz >= -20 && wz <= 36
          const onCrossRoad = wz >= 6 && wz <= 11 && wx >= -34 && wx <= 34
          if (onMainRoad || onCrossRoad) {
            let block = asphaltId
            const mainStripe = onMainRoad && !onCrossRoad && wx === 0 && ((wz & 3) === 0 || (wz & 3) === 1)
            const crossStripe = onCrossRoad && !onMainRoad && wz === 8 && ((wx & 3) === 0 || (wx & 3) === 1)
            if (mainStripe || crossStripe) {
              block = parkingLineId
              chunk.setMetaLocal(lx, groundY, lz, crossStripe ? 1 : 0)
            }
            data[ci + (groundY << 8)] = block
          } else {
            const onMainWalk = (wx === -6 || wx === -5 || wx === 4 || wx === 5) && wz >= -20 && wz <= 36
            const onCrossWalk = (wz === 4 || wz === 5 || wz === 12 || wz === 13) && wx >= -34 && wx <= 34
            const onLabPlaza = wx >= -8 && wx <= 8 && wz >= -22 && wz <= -17
            const onHouseWalk = wz >= 21 && wz <= 23 && wx >= -9 && wx <= -6
            const onShopWalk = wz >= 21 && wz <= 23 && wx >= 5 && wx <= 9
            if (onMainWalk || onCrossWalk || onLabPlaza || onHouseWalk || onShopWalk) {
              data[ci + (groundY << 8)] = sidewalkId
            } else if (!isInsideLotClearance(wx, wz)) {
              const r = this.hash2D(wx, wz, 5501)
              if (r > 0.90 && berryBushId) {
                chunk.setLocal(lx, groundY + 1, lz, berryBushId)
              } else if (r > 0.78 && forestBrushId) {
                chunk.setLocal(lx, groundY + 1, lz, forestBrushId)
              } else if (r > 0.65 && forestFernId) {
                chunk.setLocal(lx, groundY + 1, lz, forestFernId)
              } else if (r > 0.48 && tallGrassId) {
                chunk.setLocal(lx, groundY + 1, lz, tallGrassId)
              }
            }
          }
        } else if (
          layout.hasTownStructure &&
          !isInsideLotClearance(wx, wz) &&
          getRoadExitDist(wx, wz) > 2 &&
          !isSubmerged &&
          surfaceBlock === grassId
        ) {
          // Woodland undergrowth on dry grass outside townBounds (skips water, shores, cave mouths & bare rock peaks)
          const r = this.hash2D(wx, wz, 5501)
          const wy = topY + 1
          if (wy < CHUNK_HEIGHT - 1) {
            if (r > 0.91 && berryBushId) {
              chunk.setLocal(lx, wy, lz, berryBushId)
            } else if (r > 0.80 && forestBrushId) {
              chunk.setLocal(lx, wy, lz, forestBrushId)
            } else if (r > 0.68 && forestFernId) {
              chunk.setLocal(lx, wy, lz, forestFernId)
            } else if (r > 0.50 && tallGrassId) {
              chunk.setLocal(lx, wy, lz, tallGrassId)
            }
          }
        }
      }
    }

    // 2. Surrounding Pine Forest (clear of town lot, road corridors, water, and alpine peaks)
    if (pineLogId && pineLeavesId) {
      const cellSize = 6
      const minCellX = Math.floor((startX - 4) / cellSize)
      const maxCellX = Math.floor((endX + 4) / cellSize)
      const minCellZ = Math.floor((startZ - 4) / cellSize)
      const maxCellZ = Math.floor((endZ + 4) / cellSize)
      for (let gx = minCellX; gx <= maxCellX; gx++) {
        for (let gz = minCellZ; gz <= maxCellZ; gz++) {
          const tx = gx * cellSize + Math.floor(this.hash2D(gx, gz, 6101) * (cellSize - 1))
          const tz = gz * cellSize + Math.floor(this.hash2D(gx, gz, 6102) * (cellSize - 1))
          const dist = Math.hypot(tx * 0.92, tz * 0.88)
          const density = dist > 32 ? 0.88 : 0.28
          if (this.hash2D(gx, gz, 6103) > density) continue
          if (isInsideLotClearance(tx, tz)) continue
          if (layout.hasTownStructure && getRoadExitDist(tx, tz) <= 4) continue
          if (enhancedWilderness) {
            const annex = this.getVanceAnnexLayout()
            if (tx >= annex.ax - 2 && tx <= annex.ax + annex.w + 1 && tz >= annex.az - 2 && tz <= annex.az + annex.d + 1) continue
            if (this.getVanceTrailDist(tx, tz) <= 1.25) continue
          }
          const inChunkTrunk = tx >= startX && tx <= endX && tz >= startZ && tz <= endZ
          const baseY = inChunkTrunk
            ? colTopY[(tx - startX) + ((tz - startZ) << 4)]
            : computeTerrainTopY(tx, tz)
          // Skip underwater trees, wet shorelines, and rocky mountain timberline
          if (enhancedWilderness) {
            if (baseY <= waterLevel) continue
            if (baseY >= groundY + 26) continue
            if (inChunkTrunk) {
              const surfId = data[(tx - startX) + ((tz - startZ) << 4) + (baseY << 8)]
              if (surfId !== grassId && surfId !== dirtId) continue
            }
          }
          const trunkH = 5 + Math.floor(this.hash2D(gx, gz, 6104) * 4)
          for (let y = 1; y <= trunkH; y++) {
            const wy = baseY + y
            if (tx >= startX && tx <= endX && tz >= startZ && tz <= endZ && wy < CHUNK_HEIGHT - 1) {
              chunk.setLocal(tx - startX, wy, tz - startZ, pineLogId)
            }
          }
          // Layered conical pine canopy
          for (let dy = 2; dy <= trunkH + 2; dy++) {
            const wy = baseY + dy
            if (wy >= CHUNK_HEIGHT - 1) continue
            const layer = trunkH + 2 - dy
            const rad = layer <= 0 ? 0 : (layer <= 2 ? 1 : 2)
            for (let dx = -rad; dx <= rad; dx++) {
              for (let dz = -rad; dz <= rad; dz++) {
                if (rad === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue
                const wx = tx + dx
                const wz = tz + dz
                if (wx < startX || wx > endX || wz < startZ || wz > endZ) continue
                if (dx === 0 && dz === 0 && dy <= trunkH) continue
                if (layout.hasTownStructure && getRoadExitDist(wx, wz) <= 1) continue
                chunk.setLocal(wx - startX, wy, wz - startZ, pineLeavesId)
              }
            }
          }
        }
      }
    }

    // 3. Stamp unified editable prologue_town.json (or fall back to individual building stamps)
    // First auto-carve any underground sub-lab interior column derived from prologue_town.json
    // so Reality Forge edits that drop explicit 'air' entries never refill the lower lab with stone.
    if (layout.subLabCarveCols && layout.subLabCarveCols.size > 0) {
      for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
        const wx = startX + lx
        for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
          const wz = startZ + lz
          const range = layout.subLabCarveCols.get(chunkKeyInt(wx, wz))
          if (!range) continue
          const minY = Math.max(1, range[0] + 1)
          const maxY = Math.min(groundY - 2, range[1] - 1)
          for (let y = minY; y <= maxY; y++) {
            chunk.setLocal(lx, y, lz, BLOCKS.AIR)
            chunk.setMetaLocal(lx, y, lz, 0)
          }
        }
      }
    }
    const townStruct = layout.hasTownStructure ? Registry.getStructure('prologue_town') : null
    if (townStruct) {
      const [ox, oy, oz] = layout.townOrigin
      this.stampStructureInChunk(chunk, townStruct, ox, oy, oz, 0)
    } else {
      for (const b of layout.buildings) {
        const def = Registry.getStructure(b.id)
        if (def) {
          this.stampStructureInChunk(chunk, def, b.ax, b.ay, b.az, b.rot)
        }
      }
      if (lampPostId) {
        for (const [px, pz] of layout.lampPosts) {
          if (px >= startX && px <= endX && pz >= startZ && pz <= endZ) {
            chunk.setLocal(px - startX, groundY + 1, pz - startZ, lampPostId)
          }
        }
      }
    }

    // 3b. Extend all 5 town roads out past townBounds.
    // During the intro prologue, roads continue smoothly out of town with solid asphalt,
    // dashed yellow centerlines, and intact shoulders. Only in post-credits quarantined
    // Oakridge do roads break apart into dirt/forest path and get Type III ROAD CLOSED
    // barricades & cones at the closures.
    if (layout.hasTownStructure) {
      const CLOSURE_DIST = 14
      const ASPHALT_SOLID_END = 18
      const ASPHALT_BREAK_END = 27
      for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
        const wx = startX + lx
        for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
          const wz = startZ + lz
          let onAsphalt = false
          let onStripe = false
          let shoulderRank = 0
          let distOut = 999
          let isBarricadeSpot = false
          let isConeSpot = false
          let isEW = false
          const coneDist = CLOSURE_DIST - 2

          if (wx <= -51 || wx >= 50) {
            const dFromTown = wx <= -51 ? (-50 - wx) : (wx - 49)
            if (dFromTown <= ROAD_END_DIRT) {
              const inMaple = wz >= -13 && wz <= -9
              const inOak = wz >= 23 && wz <= 27
              const mapleS1 = wz === -14 || wz === -8
              const mapleS2 = wz === -15 || wz === -7
              const oakS1 = wz === 22 || wz === 28
              const oakS2 = wz === 21 || wz === 29
              if (inMaple || inOak) {
                onAsphalt = true
                distOut = dFromTown
                isEW = true
                const dash = ((wx & 3) === 0 || (wx & 3) === 1)
                if (dash && (!isQuarantined || dFromTown <= ASPHALT_SOLID_END) && ((inMaple && wz === -11) || (inOak && wz === 25))) onStripe = true
                if (isQuarantined && dFromTown === CLOSURE_DIST) isBarricadeSpot = true
                if (isQuarantined && dFromTown === coneDist && (wz === -13 || wz === -9 || wz === 23 || wz === 27)) isConeSpot = true
              } else if (mapleS1 || oakS1) {
                shoulderRank = 1
                distOut = dFromTown
              } else if (mapleS2 || oakS2) {
                shoulderRank = 2
                distOut = dFromTown
              }
            }
          }
          if (!onAsphalt && wz >= 56) {
            const dFromTown = wz - 55
            if (dFromTown <= ROAD_END_DIRT) {
              if (wx >= -3 && wx <= 3) {
                onAsphalt = true
                distOut = dFromTown
                if (wx === 0 && (!isQuarantined || dFromTown <= ASPHALT_SOLID_END) && ((wz & 3) === 0 || (wz & 3) === 1)) onStripe = true
                if (isQuarantined && dFromTown === CLOSURE_DIST) isBarricadeSpot = true
                if (isQuarantined && dFromTown === coneDist && (wx === -3 || wx === 0 || wx === 3)) isConeSpot = true
              } else if (wx === -4 || wx === 4) {
                shoulderRank = 1
                distOut = dFromTown
              } else if (wx === -5 || wx === 5) {
                shoulderRank = 2
                distOut = dFromTown
              }
            }
          }

          if (onAsphalt) {
            const r = this.hash2D(wx, wz, 7331)
            let surf = onStripe ? parkingLineId : asphaltId
            if (isQuarantined) {
              if (distOut > ASPHALT_BREAK_END) {
                // Fading dirt/forest track disappearing into woodland grass
                const fadeT = (distOut - ASPHALT_BREAK_END) / Math.max(1, ROAD_END_DIRT - ASPHALT_BREAK_END)
                surf = r < fadeT * 0.62 ? grassId : (r < fadeT * 0.85 ? dirtId : forestPathId)
              } else if (distOut > ASPHALT_SOLID_END) {
                // Asphalt breaking apart into gravel, forest path & dirt
                const breakT = (distOut - ASPHALT_SOLID_END) / (ASPHALT_BREAK_END - ASPHALT_SOLID_END)
                if (r < breakT * 0.92) {
                  surf = r < breakT * 0.45 ? dirtId : forestPathId
                } else if (onStripe && r < breakT * 1.15) {
                  surf = asphaltId
                }
              }
            }
            chunk.setLocal(lx, groundY, lz, surf)
            chunk.setMetaLocal(lx, groundY, lz, surf === parkingLineId && isEW ? 1 : 0)
            for (let y = groundY + 1; y <= Math.min(CHUNK_HEIGHT - 2, groundY + 10); y++) {
              chunk.setLocal(lx, y, lz, BLOCKS.AIR)
              chunk.setMetaLocal(lx, y, lz, 0)
            }
            if (isBarricadeSpot && roadBarricadeId && groundY + 1 < CHUNK_HEIGHT - 1) {
              chunk.setLocal(lx, groundY + 1, lz, roadBarricadeId)
              chunk.setMetaLocal(lx, groundY + 1, lz, isEW ? 1 : 0)
            } else if (isConeSpot && trafficConeId && groundY + 1 < CHUNK_HEIGHT - 1) {
              chunk.setLocal(lx, groundY + 1, lz, trafficConeId)
              chunk.setMetaLocal(lx, groundY + 1, lz, 0)
            }
          } else if (shoulderRank > 0) {
            const r = this.hash2D(wx, wz, 7319)
            let surf = grassId
            if (!isQuarantined) {
              surf = distOut <= 2 ? sidewalkId : (shoulderRank === 1 ? (r > 0.25 ? sidewalkId : dirtId) : (r > 0.45 ? grassId : forestPathId))
            } else if (distOut > ASPHALT_BREAK_END) {
              surf = r > 0.72 ? forestPathId : grassId
            } else if (distOut <= 2) {
              surf = sidewalkId
            } else if (distOut <= 4) {
              surf = shoulderRank === 1 ? (r > 0.35 ? forestPathId : sidewalkId) : (r > 0.55 ? forestPathId : (r > 0.2 ? dirtId : grassId))
            } else if (shoulderRank === 1) {
              surf = r > 0.22 ? forestPathId : dirtId
            } else {
              surf = r > 0.58 ? forestPathId : (r > 0.32 ? dirtId : grassId)
            }
            chunk.setLocal(lx, groundY, lz, surf)
            chunk.setMetaLocal(lx, groundY, lz, 0)
            if (groundY + 1 < CHUNK_HEIGHT - 1 && (surf !== grassId || r > 0.35)) {
              chunk.setLocal(lx, groundY + 1, lz, BLOCKS.AIR)
              chunk.setMetaLocal(lx, groundY + 1, lz, 0)
            }
          }
        }
      }

      // 3c. Blend empty outer grass inside townBounds with pine trees & woodland undergrowth
      // strictly respecting townClearDist so buildings, roads, sidewalks, fences & props are never overwritten.
      if (layout.townBounds && layout.townClearDist) {
        const tb = layout.townBounds
        const ovMinX = Math.max(startX, tb.minX)
        const ovMaxX = Math.min(endX, tb.maxX)
        const ovMinZ = Math.max(startZ, tb.minZ)
        const ovMaxZ = Math.min(endZ, tb.maxZ)
        if (ovMinX <= ovMaxX && ovMinZ <= ovMaxZ) {
          // Undergrowth on bare grass with clearance >= 3
          for (let wx = ovMinX; wx <= ovMaxX; wx++) {
            const lx = wx - startX
            for (let wz = ovMinZ; wz <= ovMaxZ; wz++) {
              const cd = getTownClearDist(wx, wz)
              if (cd < 3 || getRoadExitDist(wx, wz) <= 2) continue
              const lz = wz - startZ
              if (chunk.getLocal(lx, groundY, lz) !== grassId) continue
              if (chunk.getLocal(lx, groundY + 1, lz) !== BLOCKS.AIR) continue
              const r = this.hash2D(wx, wz, 5509)
              const edgeBoost = cd >= 5 ? 0.0 : 0.08
              if (r > 0.90 + edgeBoost && berryBushId) {
                chunk.setLocal(lx, groundY + 1, lz, berryBushId)
              } else if (r > 0.78 + edgeBoost && forestBrushId) {
                chunk.setLocal(lx, groundY + 1, lz, forestBrushId)
              } else if (r > 0.65 + edgeBoost && forestFernId) {
                chunk.setLocal(lx, groundY + 1, lz, forestFernId)
              } else if (r > 0.48 + edgeBoost && tallGrassId) {
                chunk.setLocal(lx, groundY + 1, lz, tallGrassId)
              }
            }
          }

          // Pine trees on open outer grass with clearance >= 4 (never overwrites non-air blocks)
          if (pineLogId && pineLeavesId) {
            const cellSize = 6
            const minCellX = Math.floor((ovMinX - 3) / cellSize)
            const maxCellX = Math.floor((ovMaxX + 3) / cellSize)
            const minCellZ = Math.floor((ovMinZ - 3) / cellSize)
            const maxCellZ = Math.floor((ovMaxZ + 3) / cellSize)
            for (let gx = minCellX; gx <= maxCellX; gx++) {
              for (let gz = minCellZ; gz <= maxCellZ; gz++) {
                const tx = gx * cellSize + Math.floor(this.hash2D(gx, gz, 6111) * (cellSize - 1))
                const tz = gz * cellSize + Math.floor(this.hash2D(gx, gz, 6112) * (cellSize - 1))
                if (tx < tb.minX || tx > tb.maxX || tz < tb.minZ || tz > tb.maxZ) continue
                const cd = getTownClearDist(tx, tz)
                if (cd < 4 || getRoadExitDist(tx, tz) <= 4) continue
                const density = cd >= 8 ? 0.84 : (cd >= 6 ? 0.64 : 0.42)
                if (this.hash2D(gx, gz, 6113) > density) continue
                const trunkH = 5 + Math.floor(this.hash2D(gx, gz, 6114) * 4)
                if (tx >= startX && tx <= endX && tz >= startZ && tz <= endZ) {
                  const tlx = tx - startX
                  const tlz = tz - startZ
                  if (chunk.getLocal(tlx, groundY, tlz) !== grassId) continue
                  for (let y = 1; y <= trunkH; y++) {
                    const wy = groundY + y
                    if (wy >= CHUNK_HEIGHT - 1) break
                    const cur = chunk.getLocal(tlx, wy, tlz)
                    if (cur === BLOCKS.AIR || cur === tallGrassId || cur === forestFernId || cur === forestBrushId || cur === berryBushId) {
                      chunk.setLocal(tlx, wy, tlz, pineLogId)
                    }
                  }
                }
                for (let dy = 2; dy <= trunkH + 2; dy++) {
                  const wy = groundY + dy
                  if (wy >= CHUNK_HEIGHT - 1) continue
                  const layer = trunkH + 2 - dy
                  const rad = layer <= 0 ? 0 : (layer <= 2 ? 1 : 2)
                  for (let dx = -rad; dx <= rad; dx++) {
                    for (let dz = -rad; dz <= rad; dz++) {
                      if (rad === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue
                      const wx = tx + dx
                      const wz = tz + dz
                      if (wx < startX || wx > endX || wz < startZ || wz > endZ) continue
                      if (dx === 0 && dz === 0 && dy <= trunkH) continue
                      if (getTownClearDist(wx, wz) < 2 || getRoadExitDist(wx, wz) <= 1) continue
                      const llx = wx - startX
                      const llz = wz - startZ
                      if (chunk.getLocal(llx, wy, llz) === BLOCKS.AIR) {
                        chunk.setLocal(llx, wy, llz, pineLeavesId)
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    // 4. Ensure the active home_phone always spawns ringing (bit 4) during the intro prologue only
    if (!this.prologueQuarantined && layout.phonePos) {
      const { x: px, y: py, z: pz } = layout.phonePos
      if (px >= startX && px <= endX && pz >= startZ && pz <= endZ) {
        const homePhoneId = Registry.getBlockNum('home_phone')
        if (homePhoneId && chunk.getLocal(px - startX, py, pz - startZ) === homePhoneId) {
          const curM = chunk.getMetaLocal(px - startX, py, pz - startZ) & 255
          chunk.setMetaLocal(px - startX, py, pz - startZ, curM | 4)
        }
      }
    }

    // 5. Explicitly seed starter-supply chests (never random loot tables)
    for (const ch of layout.chests) {
      if (ch.x < startX || ch.x > endX || ch.z < startZ || ch.z > endZ) continue
      const flag = `prologue_chest:${ch.key}`
      if (this.populatedOutposts.has(flag)) continue
      this.populatedOutposts.add(flag)
      const slots = new Array(16).fill(null)
      for (let i = 0; i < ch.items.length; i++) {
        slots[i] = { id: ch.items[i].id, count: ch.items[i].count }
      }
      this.setContainerSlots(ch.x, ch.y, ch.z, slots, 16)
    }

    // 6. Emit townspeople & lab staff NPCs (only during the initial intro prologue, never in quarantined post-credits Oakridge)
    if (!this.prologueQuarantined) {
      for (const npc of layout.npcs) {
        const nx = Math.floor(npc.x)
        const nz = Math.floor(npc.z)
        if (nx < startX || nx > endX || nz < startZ || nz > endZ) continue
        const flag = `prologue_npc:${npc.role}`
        if (this.populatedOutposts.has(flag)) continue
        this.populatedOutposts.add(flag)
        this.pendingMobSpawns.push({
          id: 'npc',
          x: npc.x,
        y: npc.y,
        z: npc.z,
          home: npc.home,
          extra: {
            variant: npc.variant,
            prologueRole: npc.role,
            preventDespawn: true,
          },
        })
      }
    }

    // 7. Post-generation lore notes (sticky notes, papers, newspapers) and Dr. Vance's
    // hidden Forest Annex ("Site B") exist strictly in post-credits quarantined Oakridge
    // so prologue_town.json stays untouched for the intro prologue.
    if (isQuarantined) {
      if (enhancedWilderness) {
        this.stampVanceAnnexInChunk(chunk, groundY, dirtId, gravelId, forestPathId, grassId, trafficConeId, lampPostId)
      }
      this.populateQuarantinedOakridgeLore(chunk)
    }
  }

  getVanceAnnexLayout() {
    const g = this.getPrologueLayout().groundY
    return {
      ax: 70,
      ay: g - 5,
      az: -134,
      w: 23,
      h: 21,
      d: 23,
      surfaceY: g + 1,
      bunkerFloorY: g - 4,
      centerX: 81.5,
      centerZ: -122.5,
      chestPos: { x: 85, y: g + 1, z: -125 },
      riftPos: { x: 81, y: g - 4, z: -130 },
      bunkerReturnPos: { x: 81.5, y: g - 4, z: -126.5, yaw: 180 },
      trailWaypoints: [
        [10, -70],
        [18, -76],
        [31, -82],
        [43, -89],
        [52, -98],
        [63, -106],
        [75, -110],
        [77, -114],
      ],
    }
  }

  getVanceTrailDist(wx, wz) {
    const pts = this.getVanceAnnexLayout().trailWaypoints
    let best = 999
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i]
      const [bx, bz] = pts[i + 1]
      const vx = bx - ax
      const vz = bz - az
      const lenSq = vx * vx + vz * vz || 1
      const t = Math.max(0, Math.min(1, ((wx - ax) * vx + (wz - az) * vz) / lenSq))
      const dx = wx - (ax + vx * t)
      const dz = wz - (az + vz * t)
      const d = Math.hypot(dx, dz)
      if (d < best) best = d
    }
    return best
  }

  stampVanceAnnexInChunk(chunk, groundY, dirtId, gravelId, forestPathId, grassId, trafficConeId, _lampPostId) {
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const annex = this.getVanceAnnexLayout()

    // Subtle overgrown boot-and-crate footpath winding deep through the NE pines
    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      const wx = startX + lx
      for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
        const wz = startZ + lz
        const d = this.getVanceTrailDist(wx, wz)
        if (d > 1.35) continue
        const r = this.hash2D(wx, wz, 8821)
        const patch = this.hash2D(Math.floor(wx / 3), Math.floor(wz / 3), 8837)
        // Frequent overgrown grass breaks make the trail feel genuinely hidden
        if (d > 0.72 && r > 0.42) continue
        if (patch > 0.74 && r > 0.32) continue
        const surf = r > 0.68 ? gravelId : (r > 0.28 ? forestPathId : (patch > 0.4 ? dirtId : grassId))
        chunk.setLocal(lx, groundY, lz, surf)
        chunk.setMetaLocal(lx, groundY, lz, 0)
        // Only clear brush at ground level (keep overhanging canopy intact!)
        if (groundY + 1 < CHUNK_HEIGHT - 1) {
          const aboveId = chunk.getLocal(lx, groundY + 1, lz)
          if (aboveId !== BLOCKS.AIR) {
            const aboveDef = Registry.getBlock(aboveId)
            const isTree = aboveDef?.id === 'pine_log' || aboveDef?.id === 'pine_leaves'
            if (!isTree) {
              chunk.setLocal(lx, groundY + 1, lz, BLOCKS.AIR)
              chunk.setMetaLocal(lx, groundY + 1, lz, 0)
            }
          }
        }
      }
    }
    // Just two sparse abandoned trail markers — no glowing lamps giving it away
    const markers = [
      { x: 16, z: -74, kind: 'cone' },
      { x: 54, z: -99, kind: 'cone' },
    ]
    for (const mk of markers) {
      if (mk.x < startX || mk.x > endX || mk.z < startZ || mk.z > endZ) continue
      if (mk.kind === 'cone' && trafficConeId) {
        chunk.setLocal(mk.x - startX, groundY + 1, mk.z - startZ, trafficConeId)
        chunk.setMetaLocal(mk.x - startX, groundY + 1, mk.z - startZ, 0)
      }
    }

    // Stamp redesigned vance_annex.json (forest compound + generator shed + beacon + clean ladder shaft + bunker)
    const struct = Registry.getStructure('vance_annex')
    if (struct && annex.ax + annex.w - 1 >= startX && annex.ax <= endX && annex.az + annex.d - 1 >= startZ && annex.az <= endZ) {
      // Clear full compound & bunker volume to air first, keeping only a dirt pad around the outer edge (never inside the bunker)
      for (let wx = Math.max(startX, annex.ax); wx <= Math.min(endX, annex.ax + annex.w - 1); wx++) {
        const lxLocal = wx - annex.ax
        for (let wz = Math.max(startZ, annex.az); wz <= Math.min(endZ, annex.az + annex.d - 1); wz++) {
          const lzLocal = wz - annex.az
          const isOuterRim = lxLocal <= 1 || lxLocal >= annex.w - 2 || lzLocal <= 1 || lzLocal >= annex.d - 2
          const isOuterEdge = lxLocal === 0 || lxLocal === annex.w - 1 || lzLocal === 0 || lzLocal === annex.d - 1
          const edgeHash = this.hash2D(wx, wz, 8861)
          const rimTopId = isOuterEdge
            ? (edgeHash > 0.42 ? grassId : (edgeHash > 0.16 ? forestPathId : dirtId))
            : (edgeHash > 0.72 ? forestPathId : dirtId)
          for (let wy = annex.ay; wy <= groundY + 15; wy++) {
            if (wy < 1 || wy >= CHUNK_HEIGHT - 1) continue
            const id = (isOuterRim && wy <= groundY) ? (wy === groundY ? rimTopId : dirtId) : BLOCKS.AIR
            chunk.setLocal(wx - startX, wy, wz - startZ, id)
            chunk.setMetaLocal(wx - startX, wy, wz - startZ, 0)
          }
        }
      }
      this.stampStructureInChunk(chunk, struct, annex.ax, annex.ay, annex.az, 0)
    }

    // Seed combat-prep supply chest inside the Site B cabin once
    const ch = annex.chestPos
    if (ch.x >= startX && ch.x <= endX && ch.z >= startZ && ch.z <= endZ) {
      const flag = 'vance_annex_chest_v2'
      if (!this.populatedOutposts.has(flag)) {
        this.populatedOutposts.add(flag)
        const slots = new Array(16).fill(null)
        slots[0] = { id: 'pistol_ammo', count: 16 }
        slots[1] = { id: 'adrenaline_shot', count: 2 }
        slots[2] = { id: 'mre', count: 3 }
        slots[3] = { id: 'battery', count: 2 }
        slots[4] = { id: 'strobe_flare', count: 2 }
        this.setContainerSlots(ch.x, ch.y, ch.z, slots, 16)
      }
    }
  }

  applyQuarantinedVanceAnnex() {
    if (!this.prologueQuarantined || !this.chunks) return
    const layout = this.getPrologueLayout()
    if (!layout || layout.groundY <= 20) return
    const g = layout.groundY
    const dirtId = Registry.getBlockNum('dirt')
    const gravelId = Registry.getBlockNum('gravel') || dirtId
    const forestPathId = Registry.getBlockNum('forest_path') || dirtId
    const grassId = Registry.getBlockNum('grass')
    const trafficConeId = Registry.getBlockNum('traffic_cone')
    const lampPostId = Registry.getBlockNum('suburb_lamp_post')
    const annex = this.getVanceAnnexLayout()
    const flag = 'vance_annex_retro_stamped_v2'
    if (this.populatedOutposts.has(flag)) return
    this.populatedOutposts.add(flag)
    for (const chunk of this.chunks.values()) {
      const startX = chunk.cx * CHUNK_WIDTH
      const startZ = chunk.cz * CHUNK_DEPTH
      const endX = startX + CHUNK_WIDTH - 1
      const endZ = startZ + CHUNK_DEPTH - 1
      const touchesAnnex = annex.ax + annex.w + 2 >= startX && annex.ax - 2 <= endX && annex.az + annex.d + 2 >= startZ && annex.az - 2 <= endZ
      const touchesTrail = endX >= 8 && startX <= 80 && endZ >= -116 && startZ <= -68
      if (!touchesAnnex && !touchesTrail) continue
      this.stampVanceAnnexInChunk(chunk, g, dirtId, gravelId, forestPathId, grassId, trafficConeId, lampPostId)
      if (typeof chunk.markDirty === 'function') chunk.markDirty()
    }
  }

  getQuarantinedOakridgeLorePlacements() {
    const g = this.getPrologueLayout().groundY
    return [
      // 6 Sticky Notes (wall-mounted eye level, wallAttachFlip meta: 0=wall -Z, 1=wall +X, 2=wall +Z, 3=wall -X)
      { blockId: 'sticky_note', docType: 'sticky_note', noteId: 0, x: 9, y: g + 2, z: -4, facing: 0 }, // Diner interior chrome wall (Marge)
      { blockId: 'sticky_note', docType: 'sticky_note', noteId: 1, x: -18, y: g + 2, z: 35, facing: 3 }, // Player's house interior wall
      { blockId: 'sticky_note', docType: 'sticky_note', noteId: 2, x: -23, y: g + 2, z: 1, facing: 3 }, // Video store interior wall
      { blockId: 'sticky_note', docType: 'sticky_note', noteId: 3, x: 9, y: g + 2, z: -22, facing: 3 }, // Velum lab lobby wall (Hal)
      { blockId: 'sticky_note', docType: 'sticky_note', noteId: 4, x: 8, y: g + 2, z: 10, facing: 0 }, // Laundromat interior wall
      { blockId: 'sticky_note', docType: 'sticky_note', noteId: 5, x: 30, y: g + 2, z: -28, facing: 3 }, // Hotel lobby wall
      // 5 Paper Notes (flat on desks, counters, workstations)
      { blockId: 'paper_note', docType: 'paper_note', noteId: 0, x: 16, y: g + 2, z: 1, facing: 0 }, // Diner counter (Marge)
      { blockId: 'paper_note', docType: 'paper_note', noteId: 1, x: -13, y: g + 2, z: 5, facing: 0 }, // Post office desk (Arthur)
      { blockId: 'paper_note', docType: 'paper_note', noteId: 2, x: -14, y: g + 2, z: -28, facing: 0 }, // Lab west wing filing cabinet (Miller)
      { blockId: 'paper_note', docType: 'paper_note', noteId: 3, x: 31, y: g + 2, z: -28, facing: 0 }, // Hotel lobby desk
      { blockId: 'paper_note', docType: 'paper_note', noteId: 4, x: 1, y: g + 2, z: -56, facing: 0 }, // Field camp wooden crate/table
      { blockId: 'paper_note', docType: 'paper_note', noteId: 5, x: -11, y: g + 2, z: -56, facing: 0 }, // Field camp filing cabinet (Site B clue)
      // 4 Newspapers (The Oakridge Herald, flat on floor/desks/counters)
      { blockId: 'newspaper', docType: 'newspaper', noteId: 0, x: -16, y: g + 1, z: 37, facing: 0 }, // Player's house floor (Oct 1991)
      { blockId: 'newspaper', docType: 'newspaper', noteId: 1, x: 42, y: g + 2, z: 3, facing: 0 }, // Gas station desk (Sep 1993)
      { blockId: 'newspaper', docType: 'newspaper', noteId: 2, x: 46, y: g + 2, z: -28, facing: 0 }, // Hotel desk (Nov 11, 1993)
      { blockId: 'newspaper', docType: 'newspaper', noteId: 3, x: 16, y: g + 2, z: 4, facing: 0 }, // Diner counter (Nov 12, 1993 Extra)
    ]
  }

  populateQuarantinedOakridgeLore(chunk) {
    if (!this.prologueQuarantined || !chunk) return
    const startX = chunk.cx * CHUNK_WIDTH
    const startZ = chunk.cz * CHUNK_DEPTH
    const endX = startX + CHUNK_WIDTH - 1
    const endZ = startZ + CHUNK_DEPTH - 1
    const entries = this.getQuarantinedOakridgeLorePlacements()
    let modified = false
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]
      if (e.x < startX || e.x > endX || e.z < startZ || e.z > endZ) continue
      const flag = `oakridge_lore:${e.docType}:${e.noteId}`
      if (this.populatedOutposts.has(flag)) continue
      const blockNum = Registry.getBlockNum(e.blockId)
      if (!blockNum || e.y < 1 || e.y >= CHUNK_HEIGHT - 1) continue
      const lx = e.x - startX
      const lz = e.z - startZ
      if (chunk.getLocal(lx, e.y, lz) !== BLOCKS.AIR) continue
      const meta = (e.facing & 3) | ((e.noteId & 63) << 2)
      chunk.setLocal(lx, e.y, lz, blockNum)
      chunk.setMetaLocal(lx, e.y, lz, meta)
      this.populatedOutposts.add(flag)
      modified = true
    }
    if (modified && typeof chunk.markDirty === 'function') {
      chunk.markDirty()
    }
  }

  ensureQuarantinedOakridgeLoreLoaded() {
    if (!this.prologueQuarantined || !this.chunks) return
    const entries = this.getQuarantinedOakridgeLorePlacements()
    const touchedChunks = new Set()
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]
      const { cx, cz } = this.worldToChunk(e.x, e.z)
      const chunk = this.chunks.get(chunkKeyInt(cx, cz))
      if (chunk && !touchedChunks.has(chunk)) {
        touchedChunks.add(chunk)
        this.populateQuarantinedOakridgeLore(chunk)
      }
    }
  }

  applyQuarantinedRoadClosures() {
    if (!this.prologueQuarantined || !this.chunks) return
    const layout = this.getPrologueLayout()
    if (!layout.hasTownStructure) return
    const groundY = layout.groundY
    const grassId = Registry.getBlockNum('grass')
    const dirtId = Registry.getBlockNum('dirt')
    const forestPathId = Registry.getBlockNum('forest_path') || dirtId
    const asphaltId = Registry.getBlockNum('asphalt')
    const sidewalkId = Registry.getBlockNum('sidewalk')
    const parkingLineId = Registry.getBlockNum('parking_line') || asphaltId
    const roadBarricadeId = Registry.getBlockNum('road_barricade')
    const trafficConeId = Registry.getBlockNum('traffic_cone')
    const CLOSURE_DIST = 14
    const ASPHALT_SOLID_END = 18
    const ASPHALT_BREAK_END = 27
    const ROAD_END_DIRT = 36
    const coneDist = CLOSURE_DIST - 2

    for (const chunk of this.chunks.values()) {
      const startX = chunk.cx * CHUNK_WIDTH
      const startZ = chunk.cz * CHUNK_DEPTH
      let modified = false
      for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
        const wx = startX + lx
        for (let lz = 0; lz < CHUNK_DEPTH; lz++) {
          const wz = startZ + lz
          let onAsphalt = false
          let onStripe = false
          let shoulderRank = 0
          let distOut = 999
          let isBarricadeSpot = false
          let isConeSpot = false
          let isEW = false

          if (wx <= -51 || wx >= 50) {
            const dFromTown = wx <= -51 ? (-50 - wx) : (wx - 49)
            if (dFromTown <= ROAD_END_DIRT) {
              const inMaple = wz >= -13 && wz <= -9
              const inOak = wz >= 23 && wz <= 27
              const mapleS1 = wz === -14 || wz === -8
              const mapleS2 = wz === -15 || wz === -7
              const oakS1 = wz === 22 || wz === 28
              const oakS2 = wz === 21 || wz === 29
              if (inMaple || inOak) {
                onAsphalt = true
                distOut = dFromTown
                isEW = true
                const dash = ((wx & 3) === 0 || (wx & 3) === 1)
                if (dash && dFromTown <= ASPHALT_SOLID_END && ((inMaple && wz === -11) || (inOak && wz === 25))) onStripe = true
                if (dFromTown === CLOSURE_DIST) isBarricadeSpot = true
                if (dFromTown === coneDist && (wz === -13 || wz === -9 || wz === 23 || wz === 27)) isConeSpot = true
              } else if (mapleS1 || oakS1) {
                shoulderRank = 1
                distOut = dFromTown
              } else if (mapleS2 || oakS2) {
                shoulderRank = 2
                distOut = dFromTown
              }
            }
          }
          if (!onAsphalt && wz >= 56) {
            const dFromTown = wz - 55
            if (dFromTown <= ROAD_END_DIRT) {
              if (wx >= -3 && wx <= 3) {
                onAsphalt = true
                distOut = dFromTown
                if (wx === 0 && dFromTown <= ASPHALT_SOLID_END && ((wz & 3) === 0 || (wz & 3) === 1)) onStripe = true
                if (dFromTown === CLOSURE_DIST) isBarricadeSpot = true
                if (dFromTown === coneDist && (wx === -3 || wx === 0 || wx === 3)) isConeSpot = true
              } else if (wx === -4 || wx === 4) {
                shoulderRank = 1
                distOut = dFromTown
              } else if (wx === -5 || wx === 5) {
                shoulderRank = 2
                distOut = dFromTown
              }
            }
          }
          if (!onAsphalt && shoulderRank === 0) continue

          if (onAsphalt) {
            const r = this.hash2D(wx, wz, 7331)
            let surf = onStripe ? parkingLineId : asphaltId
            if (distOut > ASPHALT_BREAK_END) {
              const fadeT = (distOut - ASPHALT_BREAK_END) / Math.max(1, ROAD_END_DIRT - ASPHALT_BREAK_END)
              surf = r < fadeT * 0.62 ? grassId : (r < fadeT * 0.85 ? dirtId : forestPathId)
            } else if (distOut > ASPHALT_SOLID_END) {
              const breakT = (distOut - ASPHALT_SOLID_END) / (ASPHALT_BREAK_END - ASPHALT_SOLID_END)
              if (r < breakT * 0.92) {
                surf = r < breakT * 0.45 ? dirtId : forestPathId
              } else if (onStripe && r < breakT * 1.15) {
                surf = asphaltId
              }
            }
            const nextMeta = surf === parkingLineId && isEW ? 1 : 0
            if (chunk.getLocal(lx, groundY, lz) !== surf || chunk.getMetaLocal(lx, groundY, lz) !== nextMeta) {
              chunk.setLocal(lx, groundY, lz, surf)
              chunk.setMetaLocal(lx, groundY, lz, nextMeta)
              modified = true
            }
            if (isBarricadeSpot && roadBarricadeId && chunk.getLocal(lx, groundY + 1, lz) !== roadBarricadeId) {
              chunk.setLocal(lx, groundY + 1, lz, roadBarricadeId)
              chunk.setMetaLocal(lx, groundY + 1, lz, isEW ? 1 : 0)
              modified = true
            } else if (isConeSpot && trafficConeId && chunk.getLocal(lx, groundY + 1, lz) !== trafficConeId) {
              chunk.setLocal(lx, groundY + 1, lz, trafficConeId)
              chunk.setMetaLocal(lx, groundY + 1, lz, 0)
              modified = true
            }
          } else if (shoulderRank > 0) {
            const r = this.hash2D(wx, wz, 7319)
            let surf = grassId
            if (distOut > ASPHALT_BREAK_END) {
              surf = r > 0.72 ? forestPathId : grassId
            } else if (distOut <= 2) {
              surf = sidewalkId
            } else if (distOut <= 4) {
              surf = shoulderRank === 1 ? (r > 0.35 ? forestPathId : sidewalkId) : (r > 0.55 ? forestPathId : (r > 0.2 ? dirtId : grassId))
            } else if (shoulderRank === 1) {
              surf = r > 0.22 ? forestPathId : dirtId
            } else {
              surf = r > 0.58 ? forestPathId : (r > 0.32 ? dirtId : grassId)
            }
            if (chunk.getLocal(lx, groundY, lz) !== surf) {
              chunk.setLocal(lx, groundY, lz, surf)
              chunk.setMetaLocal(lx, groundY, lz, 0)
              modified = true
            }
          }
        }
      }
      if (modified && typeof chunk.markDirty === 'function') {
        chunk.markDirty()
      }
    }
  }

  // LEVEL "RUN!" ESCAPE DIMENSION

  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(VoxelWorldClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
