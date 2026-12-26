import { mat4 } from 'gl-matrix'
import { Registry } from './registry.js'
import { loadBlockModel, extractBlockModelQuads, isSimpleBoxBlockModel } from './blockbench.js'
import { isBoxInFrustum } from './raycast.js'
import { isChestItem, hasChestContents, cloneChestContents, serializeChestContents, getStackExtra } from './inventory.js'
import { createProgram, createIndexedMesh, setFlashlightUniforms, extractCameraPos } from './gl_utils.js'
import { worldGroundHeightAt, worldDepenetrateBox } from './physics.js'
import { evaluateWorldLightInto, evaluateWorldSkyLightAt } from './mesher.js'

const ENTITY_DEPEN_OPTS = Object.freeze({
  maxIter: 1,
  eps: 0.002,
  topEps: 0.001,
  dySmallThresh: 0.35,
  dyHighThresh: 0.35,
  dyHighWeight: 3.5,
  maxCost: 1.5,
  allowPartial: false,
})

const BLOCK_FACES = [
  { key: 'top', shade: 1.0, corners: [[0,1,0,0,0],[0,1,1,0,1],[1,1,1,1,1],[1,1,0,1,0]] },
  { key: 'bottom', shade: 0.55, corners: [[0,0,0,0,1],[1,0,0,1,1],[1,0,1,1,0],[0,0,1,0,0]] },
  { key: 'side', shade: 0.85, corners: [[0,0,1,0,1],[1,0,1,1,1],[1,1,1,1,0],[0,1,1,0,0]] },
  { key: 'side', shade: 0.75, corners: [[1,0,0,0,1],[0,0,0,1,1],[0,1,0,1,0],[1,1,0,0,0]] },
  { key: 'side', shade: 0.80, corners: [[1,0,1,0,1],[1,0,0,1,1],[1,1,0,1,0],[1,1,1,0,0]] },
  { key: 'side', shade: 0.70, corners: [[0,0,0,0,1],[0,0,1,1,1],[0,1,1,1,0],[0,1,0,0,0]] },
]

// Shared gap-free 3D mesh builder for both ViewModel and dropped Item Entities
export function buildItemMeshData(item, atlas, spriteScale = 0.42, blockScale = 0.34, options = {}) {
  const verts = []
  const indices = []
  let vCount = 0
  const isBlock = item.category === 'block' && !item.texture
  let isModel3D = false

  if (isBlock) {
    const def = Registry.getBlock(item.blockId)
    const rawModel = def?.model ? loadBlockModel(def.model) : null
    if (def?.entityRender && rawModel) {
      const entityIconFacing = typeof def.iconFacing === 'number' ? def.iconFacing : 0
      const modelQuads = extractBlockModelQuads(rawModel, entityIconFacing)
      if (modelQuads.length > 0) {
        let minX = Infinity, minY = Infinity, minZ = Infinity
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
        for (const q of modelQuads) {
          for (const c of q.corners) {
            if (c[0] < minX) minX = c[0]
            if (c[1] < minY) minY = c[1]
            if (c[2] < minZ) minZ = c[2]
            if (c[0] > maxX) maxX = c[0]
            if (c[1] > maxY) maxY = c[1]
            if (c[2] > maxZ) maxZ = c[2]
          }
        }
        const cxMid = (minX + maxX) * 0.5
        const cyMid = (minY + maxY) * 0.5
        const czMid = (minZ + maxZ) * 0.5
        const span = Math.max(1.0, maxX - minX, maxY - minY, maxZ - minZ)
        const fitScale = (blockScale * 1.15) / span
        for (const q of modelQuads) {
          const shade = q.emissive ? 1.15 : q.shade
          for (const [cx, cy, cz, lu, lv] of q.corners) {
            verts.push(
              (cx - cxMid) * fitScale,
              (cy - cyMid) * fitScale,
              (cz - czMid) * fitScale,
              lu,
              lv,
              shade
            )
          }
          indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
          vCount += 4
        }
        return {
          vertices: new Float32Array(verts),
          indices: new Uint32Array(indices),
          isBlock,
          isModel3D: true,
          entityTexture: def.entityTexture || `${def.id}.png`,
        }
      }
    }

    const useModelMesh =
      rawModel &&
      (Registry.usesCustomBlockModel(def) ||
        ((!def.shape || def.shape === 'cube') && !isSimpleBoxBlockModel(rawModel, 16)))
    if (useModelMesh) {
      const modelIconFacing = typeof def.iconFacing === 'number' ? def.iconFacing : 2
      const modelQuads = extractBlockModelQuads(rawModel, modelIconFacing)
      if (modelQuads.length > 0) {
        for (const q of modelQuads) {
          if (q.invertWinding || q.state === 'has_blade' || q.state === 'open' || q.state === 'top' || q.state === 'foot') continue
          const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
          let spec = null
          if (def.shape === 'painting' && q.face === 'variant') spec = def.faces?.variant || def.faces?.variant0
          if (!spec && q.face && def.faces?.[q.face]) spec = def.faces[q.face]
          if (!spec && q.dirKey && def.faces?.[q.dirKey]) spec = def.faces[q.dirKey]
          if (!spec) spec = def.faces?.all || def.faces?.side || def.faces?.top || (def.faces ? Object.values(def.faces)[0] : null) || (defaultTex ? { texture: defaultTex } : {})
          const uv = atlas.getUV(spec.atlas || spec.texture || defaultTex)
          const uSpan = uv.u1 - uv.u0
          const vSpan = uv.v1 - uv.v0
          for (const [cx, cy, cz, lu, lv] of q.corners) {
            verts.push(
              (cx - 0.5) * blockScale,
              (cy - 0.5) * blockScale,
              (cz - 0.5) * blockScale,
              uv.u0 + lu * uSpan,
              uv.v0 + lv * vSpan,
              q.shade
            )
          }
          indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
          vCount += 4
        }
        if (vCount > 0) {
          return {
            vertices: new Float32Array(verts),
            indices: new Uint32Array(indices),
            isBlock,
          }
        }
      }
    }

    if (def?.shape === 'cross') {
      const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
      const spec = def.faces?.all || def.faces?.side || def.faces?.top || (def.faces ? Object.values(def.faces)[0] : null) || (defaultTex ? { texture: defaultTex } : {})
      const uv = atlas.getUV(spec.texture || defaultTex)
      const s = blockScale * 0.5
      verts.push(
        -s, -s, 0, uv.u0, uv.v1, 1.0,
         s, -s, 0, uv.u1, uv.v1, 1.0,
         s,  s, 0, uv.u1, uv.v0, 1.0,
        -s,  s, 0, uv.u0, uv.v0, 1.0,
         s, -s, 0, uv.u1, uv.v1, 0.9,
        -s, -s, 0, uv.u0, uv.v1, 0.9,
        -s,  s, 0, uv.u0, uv.v0, 0.9,
         s,  s, 0, uv.u1, uv.v0, 0.9
      )
      indices.push(0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7)
      return {
        vertices: new Float32Array(verts),
        indices: new Uint32Array(indices),
        isBlock,
      }
    }

    if (def?.shape === 'pipe') {
      const uv = atlas.getUV((def.faces?.all || {}).texture || def.texture)
      const uSpan = uv.u1 - uv.u0
      const vSpan = uv.v1 - uv.v0
      const pushPipeBox = (x0, y0, z0, x1, y1, z1, su0, sv0, su1, sv1) => {
        const u0 = uv.u0 + su0 * uSpan
        const u1 = uv.u0 + su1 * uSpan
        const v0 = uv.v0 + sv0 * vSpan
        const v1 = uv.v0 + sv1 * vSpan
        for (const face of BLOCK_FACES) {
          for (const [cx, cy, cz, cu, cv] of face.corners) {
            const x = ((cx ? x1 : x0) - 0.5) * blockScale
            const y = ((cy ? y1 : y0) - 0.5) * blockScale
            const z = ((cz ? z1 : z0) - 0.5) * blockScale
            verts.push(x, y, z, cu ? u1 : u0, cv ? v1 : v0, face.shade)
          }
          indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
          vCount += 4
        }
      }
      // Horizontal steel pipe + vertical T stem + brass collar + red valve wheel
      pushPipeBox(0.05, 0.34, 0.34, 0.95, 0.66, 0.66, 0.02, 0.02, 0.48, 0.98)
      pushPipeBox(0.34, 0.46, 0.34, 0.66, 0.96, 0.66, 0.02, 0.02, 0.48, 0.98)
      pushPipeBox(0.26, 0.26, 0.26, 0.74, 0.74, 0.74, 0.52, 0.02, 0.98, 0.48)
      pushPipeBox(0.36, 0.36, 0.74, 0.64, 0.64, 0.92, 0.52, 0.52, 0.98, 0.98)
      return {
        vertices: new Float32Array(verts),
        indices: new Uint32Array(indices),
        isBlock,
      }
    }

    if (def?.shape === 'door') {
      const frameUV = atlas.getUV(def.faces?.frame?.texture || def.faces?.all?.texture || def.texture)
      const topUV = atlas.getUV(def.faces?.top?.texture || def.faces?.all?.texture || def.texture)
      const botUV = atlas.getUV(def.faces?.bottom?.texture || def.faces?.all?.texture || def.texture)
      const pushDoorBox = (x0, y0, z0, x1, y1, z1, uv) => {
        for (const face of BLOCK_FACES) {
          for (const [cx, cy, cz, cu, cv] of face.corners) {
            verts.push(
              ((cx ? x1 : x0) - 0.5) * blockScale,
              ((cy ? y1 : y0) - 0.5) * blockScale,
              ((cz ? z1 : z0) - 0.5) * blockScale,
              cu ? uv.u1 : uv.u0,
              cv ? uv.v1 : uv.v0,
              face.shade
            )
          }
          indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
          vCount += 4
        }
      }
      pushDoorBox(0.18, 0.0, 0.38, 0.27, 1.38, 0.62, frameUV)
      pushDoorBox(0.73, 0.0, 0.38, 0.82, 1.38, 0.62, frameUV)
      pushDoorBox(0.27, 1.28, 0.38, 0.73, 1.38, 0.62, frameUV)
      pushDoorBox(0.27, 0.64, 0.42, 0.73, 1.28, 0.58, topUV)
      pushDoorBox(0.27, 0.0, 0.42, 0.73, 0.64, 0.58, botUV)
      return {
        vertices: new Float32Array(verts),
        indices: new Uint32Array(indices),
        isBlock,
      }
    }

    if (def?.shape === 'bed') {
      const frameUV = atlas.getUV(def.faces?.frame?.texture || def.faces?.bottom?.texture || def.texture || 'oak_planks.png')
      const footSideUV = atlas.getUV(def.faces?.foot_side?.texture || def.faces?.side?.texture || def.faces?.all?.texture || def.texture)
      const headSideUV = atlas.getUV(def.faces?.head_side?.texture || def.faces?.side?.texture || def.faces?.all?.texture || def.texture)
      const footTopUV = atlas.getUV(def.faces?.foot_top?.texture || def.faces?.all?.texture || def.texture)
      const headTopUV = atlas.getUV(def.faces?.head_top?.texture || def.faces?.all?.texture || def.texture)
      const pillowUV = atlas.getUV(def.faces?.pillow?.texture || def.faces?.head_top?.texture || def.faces?.all?.texture || def.texture)
      const pushBedBox = (x0, y0, z0, x1, y1, z1, topUV, sideUV) => {
        for (let fi = 0; fi < BLOCK_FACES.length; fi++) {
          const face = BLOCK_FACES[fi]
          const uv = fi === 0 ? topUV : fi === 1 ? frameUV : sideUV
          for (const [cx, cy, cz, cu, cv] of face.corners) {
            verts.push(
              ((cx ? x1 : x0) - 0.5) * blockScale,
              ((cy ? y1 : y0) - 0.35) * blockScale,
              ((cz ? z1 : z0) - 0.5) * blockScale,
              cu ? uv.u1 : uv.u0,
              cv ? uv.v1 : uv.v0,
              face.shade
            )
          }
          indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
          vCount += 4
        }
      }
      pushBedBox(0.08, 0.14, -0.15, 0.92, 0.28, 1.15, frameUV, frameUV)
      pushBedBox(0.08, 0.28, -0.15, 0.92, 0.48, 0.50, footTopUV, footSideUV)
      pushBedBox(0.08, 0.28, 0.50, 0.92, 0.48, 1.15, headTopUV, headSideUV)
      pushBedBox(0.18, 0.48, 0.78, 0.82, 0.60, 1.06, pillowUV, pillowUV)
      return {
        vertices: new Float32Array(verts),
        indices: new Uint32Array(indices),
        isBlock,
      }
    }

    if (def?.shape === 'candelabra') {
      const cUV = atlas.getUV(def.faces?.all?.texture || def.texture || 'candelabra.png')
      const pushCBox = (x0, y0, z0, x1, y1, z1) => {
        for (const face of BLOCK_FACES) {
          for (const [cx, cy, cz, cu, cv] of face.corners) {
            verts.push(
              ((cx ? x1 : x0) - 0.5) * blockScale,
              ((cy ? y1 : y0) - 0.5) * blockScale,
              ((cz ? z1 : z0) - 0.5) * blockScale,
              cu ? cUV.u1 : cUV.u0,
              cv ? cUV.v1 : cUV.v0,
              face.shade
            )
          }
          indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
          vCount += 4
        }
      }
      pushCBox(0.34, 0.0, 0.34, 0.66, 0.10, 0.66)
      pushCBox(0.45, 0.10, 0.45, 0.55, 0.45, 0.55)
      pushCBox(0.22, 0.36, 0.46, 0.78, 0.44, 0.54)
      pushCBox(0.46, 0.45, 0.46, 0.54, 0.82, 0.54)
      pushCBox(0.23, 0.44, 0.46, 0.31, 0.76, 0.54)
      pushCBox(0.69, 0.44, 0.46, 0.77, 0.76, 0.54)
      return { vertices: new Float32Array(verts), indices: new Uint32Array(indices), isBlock }
    }

    if (def?.shape === 'painting') {
      const artUV = atlas.getUV(def.faces?.variant?.atlas || def.faces?.variant0?.texture || def.faces?.all?.texture || def.texture || 'paintings.png')
      for (const face of BLOCK_FACES) {
        for (const [cx, cy, cz, cu, cv] of face.corners) {
          verts.push(
            ((cx ? 0.92 : 0.08) - 0.5) * blockScale,
            ((cy ? 0.90 : 0.10) - 0.5) * blockScale,
            ((cz ? 0.56 : 0.44) - 0.5) * blockScale,
            cu ? artUV.u1 : artUV.u0,
            cv ? artUV.v1 : artUV.v0,
            face.shade
          )
        }
        indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
        vCount += 4
      }
      return { vertices: new Float32Array(verts), indices: new Uint32Array(indices), isBlock }
    }

    if (def.shape === 'stairs') {
      const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
      const stairBoxes = [
        [0, 0, 0, 1, 0.5, 1],
        [0, 0.5, 0.5, 1, 1, 1],
      ]
      for (const [bx0, by0, bz0, bx1, by1, bz1] of stairBoxes) {
        for (let fIdx = 0; fIdx < BLOCK_FACES.length; fIdx++) {
          const face = BLOCK_FACES[fIdx]
          const spec = def.faces?.[face.key] || def.faces?.all || (defaultTex ? { texture: defaultTex } : {})
          const uv = atlas.getUV(spec.texture || defaultTex)
          const uSpan = uv.u1 - uv.u0
          const vSpan = uv.v1 - uv.v0
          for (const [cx, cy, cz] of face.corners) {
            const lx = cx ? bx1 : bx0
            const ly = cy ? by1 : by0
            const lz = cz ? bz1 : bz0
            const uF = face.key === 'top' || face.key === 'bottom' ? lx : (fIdx === 2 || fIdx === 3 ? lx : lz)
            const vF = face.key === 'top' || face.key === 'bottom' ? lz : (1 - ly)
            verts.push(
              (lx - 0.5) * blockScale,
              (ly - 0.5) * blockScale,
              (lz - 0.5) * blockScale,
              uv.u0 + uF * uSpan,
              uv.v0 + vF * vSpan,
              face.shade
            )
          }
          indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
          vCount += 4
        }
      }
      return { vertices: new Float32Array(verts), indices: new Uint32Array(indices), isBlock }
    }

    const isTrueSlab = def.shape === 'slab'
    const isSlab = isTrueSlab || def.shape === 'sword_pedestal'
    const isCake = def.shape === 'cake'
    const isPowerBox = def.shape === 'power_box'
    const isSafe = def.shape === 'safe'
    const isChest = def.shape === 'chest'
    const isVending = Registry.isTallApplianceBlock(def)
    const isServerRack = def.shape === 'server_rack'
    const isTv = def.shape === 'tv'
    const isConsole = Registry.isConsoleScreenBlock(def) && !isServerRack && !isTv
    const yScale = isSlab || isCake ? 0.5 : isPowerBox ? 0.88 : isSafe ? 0.86 : isChest ? 0.875 : isVending ? 1.25 : isTv ? 0.78 : isConsole ? 0.92 : 1.0
    const xScale = isCake ? 14 / 16 : isPowerBox ? 0.72 : isSafe ? 0.82 : isChest ? 0.875 : isVending ? 0.84 : isServerRack ? 0.84 : isTv ? 0.76 : isConsole ? 0.88 : 1.0
    const zScale = isCake ? 14 / 16 : isPowerBox ? 0.36 : isSafe ? 0.82 : isChest ? 0.875 : isVending ? 0.76 : isServerRack ? 0.84 : isTv ? 0.72 : isConsole ? 0.82 : 1.0

    const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
    for (let fIdx = 0; fIdx < BLOCK_FACES.length; fIdx++) {
      const face = BLOCK_FACES[fIdx]
      let spec = def.faces?.[face.key] || def.faces?.all || (defaultTex ? { texture: defaultTex } : {})
      if ((isSafe || isChest || isServerRack || isConsole || isTv) && fIdx === 2) {
        spec = def.faces?.front || spec
      } else if (isVending && fIdx === 2) {
        spec = def.faces?.top_front || def.faces?.bottom_front || spec
      }
      const uv = atlas.getUV(spec.texture || defaultTex)
      const midV = (uv.v0 + uv.v1) * 0.5
      const vMin = isTrueSlab && face.key === 'side' ? midV : uv.v0
      const vMax = !isTrueSlab && isSlab && face.key === 'side' ? midV : uv.v1

      for (const [cx, cy, cz, cu, cv] of face.corners) {
        const x = (cx - 0.5) * blockScale * xScale
        const y = (cy * yScale - 0.5 * yScale) * blockScale
        const z = (cz - 0.5) * blockScale * zScale
        const u = cu === 0 ? uv.u0 : uv.u1
        const v = cv === 0 ? vMin : vMax
        verts.push(x, y, z, u, v, face.shade)
      }
      indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
      vCount += 4
    }
  } else if (item.model) {
    const rawModel = loadBlockModel(item.model)
    const modelQuads = extractBlockModelQuads(rawModel, 0)
    if (modelQuads.length > 0) {
      isModel3D = true
      const uv = atlas.getItemModelUV(item)
      const uSpan = uv.u1 - uv.u0
      const vSpan = uv.v1 - uv.v0
      const modelScale = spriteScale * 1.12
      const emissiveShade = options.emissiveOn ? 1.65 : 0.42
      for (const q of modelQuads) {
        const shade = q.emissive ? emissiveShade : q.shade
        for (const [cx, cy, cz, lu, lv] of q.corners) {
          verts.push(
            (cx - 0.5) * modelScale,
            (cy - 0.5) * modelScale,
            (cz - 0.5) * modelScale,
            uv.u0 + lu * uSpan,
            uv.v0 + lv * vSpan,
            shade
          )
        }
        indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
        vCount += 4
      }
      return {
        vertices: new Float32Array(verts),
        indices: new Uint32Array(indices),
        isBlock,
        isModel3D,
      }
    }
    const uv = atlas.getItemUV(item)
    const s = spriteScale * 0.5
    verts.push(
      -s, -s, 0, uv.u0, uv.v1, 1.0,
       s, -s, 0, uv.u1, uv.v1, 1.0,
       s,  s, 0, uv.u1, uv.v0, 1.0,
      -s,  s, 0, uv.u0, uv.v0, 1.0,
       s, -s, 0, uv.u1, uv.v1, 0.9,
      -s, -s, 0, uv.u0, uv.v1, 0.9,
      -s,  s, 0, uv.u0, uv.v0, 0.9,
       s,  s, 0, uv.u1, uv.v0, 0.9
    )
    indices.push(0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7)
  } else {
    const pixels = atlas.getItemPixels(item)
    const uv = atlas.getItemUV(item)

    if (pixels) {
      const pxSize = spriteScale / 16
      const halfD = pxSize * 0.75
      const du = (uv.u1 - uv.u0) / 16
      const dv = (uv.v1 - uv.v0) / 16
      const epsU = du * 0.08
      const epsV = dv * 0.08

      const isOpaque = (x, y) => x >= 0 && x < 16 && y >= 0 && y < 16 && pixels[(y * 16 + x) * 4 + 3] > 32

      const pushQuad = (p0, p1, p2, p3, u0, v0, u1, v1, shade) => {
        verts.push(
          p0[0], p0[1], p0[2], u0, v1, shade,
          p1[0], p1[1], p1[2], u1, v1, shade,
          p2[0], p2[1], p2[2], u1, v0, shade,
          p3[0], p3[1], p3[2], u0, v0, shade
        )
        indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3)
        vCount += 4
      }

      for (let py = 0; py < 16; py++) {
        for (let px = 0; px < 16; px++) {
          if (!isOpaque(px, py)) continue

          // Exact shared grid coordinates prevent floating-point T-junction cracks
          const x0 = (px - 8) * pxSize
          const x1 = (px + 1 - 8) * pxSize
          const y1 = (8 - py) * pxSize
          const y0 = (8 - (py + 1)) * pxSize

          // Inset UVs slightly toward texel center so NEAREST never samples transparent neighbors
          const u0 = uv.u0 + px * du + epsU
          const u1 = uv.u0 + (px + 1) * du - epsU
          const v0 = uv.v0 + py * dv + epsV
          const v1 = uv.v0 + (py + 1) * dv - epsV

          pushQuad([x0, y0,  halfD], [x1, y0,  halfD], [x1, y1,  halfD], [x0, y1,  halfD], u0, v0, u1, v1, 1.0)
          pushQuad([x1, y0, -halfD], [x0, y0, -halfD], [x0, y1, -halfD], [x1, y1, -halfD], u0, v0, u1, v1, 0.85)

          if (!isOpaque(px - 1, py)) {
            pushQuad([x0, y0, -halfD], [x0, y0,  halfD], [x0, y1,  halfD], [x0, y1, -halfD], u0, v0, u1, v1, 0.72)
          }
          if (!isOpaque(px + 1, py)) {
            pushQuad([x1, y0,  halfD], [x1, y0, -halfD], [x1, y1, -halfD], [x1, y1,  halfD], u0, v0, u1, v1, 0.80)
          }
          if (!isOpaque(px, py - 1)) {
            pushQuad([x0, y1,  halfD], [x1, y1,  halfD], [x1, y1, -halfD], [x0, y1, -halfD], u0, v0, u1, v1, 0.95)
          }
          if (!isOpaque(px, py + 1)) {
            pushQuad([x0, y0, -halfD], [x1, y0, -halfD], [x1, y0,  halfD], [x0, y0,  halfD], u0, v0, u1, v1, 0.60)
          }
        }
      }
    } else {
      const s = spriteScale * 0.5
      verts.push(
        -s, -s, 0, uv.u0, uv.v1, 1.0,
         s, -s, 0, uv.u1, uv.v1, 1.0,
         s,  s, 0, uv.u1, uv.v0, 1.0,
        -s,  s, 0, uv.u0, uv.v0, 1.0,
         s, -s, 0, uv.u1, uv.v1, 0.9,
        -s, -s, 0, uv.u0, uv.v1, 0.9,
        -s,  s, 0, uv.u0, uv.v0, 0.9,
         s,  s, 0, uv.u1, uv.v0, 0.9
      )
      indices.push(0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7)
    }
  }

  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
    isBlock,
    isModel3D,
  }
}

const ITEM_VS = `
  attribute vec3 aPosition;
  attribute vec2 aUV;
  attribute float aShade;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  varying vec2 vUV;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPos = uModel * vec4(aPosition, 1.0);
    vec4 viewPos = uView * worldPos;
    gl_Position = uProjection * viewPos;
    vUV = aUV;
    vShade = aShade;
    vFogDepth = -viewPos.z;
    vWorldPos = worldPos.xyz;
  }
`

const ITEM_FS = `
  precision mediump float;
  uniform sampler2D uAtlas;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uPosterize;
  uniform vec3 uAmbientColor;
  uniform vec3 uSkyColor;
  uniform float uSkyLight;
  uniform vec3 uLightColor;
  uniform vec3 uFlashlightPos;
  uniform vec3 uFlashlightDir;
  uniform float uFlashlightOn;
  varying vec2 vUV;
  varying float vShade;
  varying float vFogDepth;
  varying vec3 vWorldPos;
  void main() {
    vec4 tex = texture2D(uAtlas, vUV);
    if (tex.a < 0.1) discard;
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
          flashContrib = cone * atten * atten * 0.95;
        }
      }
    }
    vec3 effAmbient = uAmbientColor + max(vec3(0.0), uSkyColor - uAmbientColor) * uSkyLight;
    vec3 baseAmb = max(effAmbient * 1.35, vec3(0.14));
    vec3 light = clamp(baseAmb + uLightColor * 0.92 + vec3(flashContrib), baseAmb, vec3(1.28));
    vec3 litColor = tex.rgb * vShade * light;
    if (uPosterize > 0.5) {
      litColor = floor(litColor * 32.0 + 0.5) / 32.0;
    }
    float fogFactor = clamp((uFogFar - vFogDepth) / (uFogFar - uFogNear), 0.0, 1.0);
    vec3 finalColor = mix(uFogColor, litColor, fogFactor);
    gl_FragColor = vec4(finalColor, tex.a);
  }
`

export class ItemEntityManager {
  constructor(gl, atlas) {
    this.gl = gl
    this.atlas = atlas
    this.entities = []
    this.nextEntityUid = 1
    this.meshCache = new Map()
    this.modelMatrix = mat4.create()
    this._posScratch = [0, 0, 0]
    this._lightColorScratch = [0, 0, 0]

    this.program = createProgram(gl, ITEM_VS, ITEM_FS)
    this.aPos = gl.getAttribLocation(this.program, 'aPosition')
    this.aUV = gl.getAttribLocation(this.program, 'aUV')
    this.aShade = gl.getAttribLocation(this.program, 'aShade')
    this.uProjection = gl.getUniformLocation(this.program, 'uProjection')
    this.uView = gl.getUniformLocation(this.program, 'uView')
    this.uModel = gl.getUniformLocation(this.program, 'uModel')
    this.uAtlas = gl.getUniformLocation(this.program, 'uAtlas')
    this.uFogColor = gl.getUniformLocation(this.program, 'uFogColor')
    this.uFogNear = gl.getUniformLocation(this.program, 'uFogNear')
    this.uFogFar = gl.getUniformLocation(this.program, 'uFogFar')
    this.uPosterize = gl.getUniformLocation(this.program, 'uPosterize')
    this.uAmbientColor = gl.getUniformLocation(this.program, 'uAmbientColor')
    this.uSkyColor = gl.getUniformLocation(this.program, 'uSkyColor')
    this.uSkyLight = gl.getUniformLocation(this.program, 'uSkyLight')
    this.uLightColor = gl.getUniformLocation(this.program, 'uLightColor')
    this.uFlashlightPos = gl.getUniformLocation(this.program, 'uFlashlightPos')
    this.uFlashlightDir = gl.getUniformLocation(this.program, 'uFlashlightDir')
    this.uFlashlightOn = gl.getUniformLocation(this.program, 'uFlashlightOn')
  }

  clear() {
    this.entities = []
  }

  clearAssetCaches() {
    const gl = this.gl
    if (gl) {
      for (const entry of this.meshCache.values()) {
        if (entry?.vbo) gl.deleteBuffer(entry.vbo)
        if (entry?.ebo) gl.deleteBuffer(entry.ebo)
      }
    }
    this.meshCache.clear()
  }

  dispose() {
    this.clearAssetCaches()
    const gl = this.gl
    if (gl && this.program) {
      gl.deleteProgram(this.program)
      this.program = null
    }
    this.entities = []
  }

  spawn(item, count, position, velocity = [0, 0, 0], pickupDelay = 0.25, extra = null) {
    if (!item || count <= 0) return null
    const hasContents = isChestItem(item) && hasChestContents(extra?.contents)
    const isPersistent = Boolean(extra?.persistent)
    let uid
    if (typeof extra?.uid === 'number' && Number.isFinite(extra.uid)) {
      uid = Math.floor(extra.uid)
      if (uid >= this.nextEntityUid) this.nextEntityUid = uid + 1
    } else {
      uid = this.nextEntityUid++
    }
    const entity = {
      uid,
      item,
      count: hasContents ? 1 : count,
      position: [position[0], position[1], position[2]],
      velocity: [velocity[0], velocity[1], velocity[2]],
      netTargetPos: [position[0], position[1], position[2]],
      netVel: [velocity[0], velocity[1], velocity[2]],
      netUpdateAge: 0,
      localPickupPendingUntil: 0,
      age: Math.random() * 3.0,
      pickupDelay: Math.max(0, Number(pickupDelay) || 0),
      onGround: false,
      persistent: isPersistent,
      ttl: isPersistent ? Infinity : 300,
    }
    if (typeof extra?.charge === 'number') {
      entity.charge = extra.charge
    }
    if (typeof item?.maxAmmo === 'number' && item.maxAmmo > 0) {
      const rawAmmo = typeof extra?.ammo === 'number' ? extra.ammo : 0
      entity.ammo = Math.max(0, Math.min(item.maxAmmo, Math.floor(rawAmmo)))
    }
    if (hasContents) {
      entity.contents = cloneChestContents(extra.contents)
    }
    if (typeof extra?.noteId === 'number' && Number.isFinite(extra.noteId)) {
      entity.noteId = Math.max(0, Math.floor(extra.noteId))
    }
    if (typeof extra?.diskId === 'number' && Number.isFinite(extra.diskId)) {
      entity.diskId = Math.max(0, Math.min(3, Math.floor(extra.diskId)))
    }
    if (typeof extra?.decrypted === 'boolean') {
      entity.decrypted = extra.decrypted
    }
    if (typeof extra?.tapeId === 'number' && Number.isFinite(extra.tapeId)) {
      entity.tapeId = Math.max(0, Math.min(7, Math.floor(extra.tapeId)))
    }
    if (typeof extra?.watched === 'boolean') {
      entity.watched = extra.watched
    }
    this.entities.push(entity)
    return entity
  }

  getOrBuildMesh(item) {
    if (this.meshCache.has(item.id)) return this.meshCache.get(item.id)
    const data = buildItemMeshData(item, this.atlas, 0.38, 0.26)
    const { vbo, ebo, indexCount } = createIndexedMesh(this.gl, data.vertices, data.indices)

    const entry = {
      vbo,
      ebo,
      indexCount,
      entityTexture: data.entityTexture || null,
    }
    this.meshCache.set(item.id, entry)
    return entry
  }

  collidesAt(world, x, y, z, r = 0.14, maxTop = Infinity) {
    if (!world) return null
    const top = worldGroundHeightAt(world, x, y, z, r, 0.25, maxTop, 0.001)
    return top > -Infinity ? top : null
  }

  depenetrateEntity(world, e, r = 0.14) {
    if (!world || !e) return false
    return (worldDepenetrateBox(world, e.position, null, r, 0.25, ENTITY_DEPEN_OPTS) & 1) !== 0
  }

  update(dt, world, player, inventory, audio = null, onPickup = null) {
    if (!world) return

    const hasLocalPlayer = Boolean(player && inventory)
    const px = hasLocalPlayer ? player.position[0] : 0
    const py = hasLocalPlayer ? player.position[1] + 0.85 : 0
    const pz = hasLocalPlayer ? player.position[2] : 0

    for (let i = this.entities.length - 1; i >= 0; i--) {
      const e = this.entities[i]
      e.age += dt
      if (e.ttl !== Infinity) e.ttl -= dt
      if (e.pickupDelay > 0) e.pickupDelay = Math.max(0, e.pickupDelay - dt)
      if (e.ttl <= 0 || e.position[1] < -10) {
        this.entities.splice(i, 1)
        continue
      }

      const chunkX = Math.floor(e.position[0]) >> 4
      const chunkZ = Math.floor(e.position[2]) >> 4
      if (!world.getChunk(chunkX, chunkZ)) {
        continue
      }

      this.depenetrateEntity(world, e)

      // Gravity & friction
      e.velocity[1] -= 22.0 * dt
      const drag = e.onGround ? Math.exp(-8 * dt) : Math.exp(-1.5 * dt)
      e.velocity[0] *= drag
      e.velocity[2] *= drag

      // Y movement
      const prevY = e.position[1]
      const nextY = prevY + e.velocity[1] * dt
      const hitTop = this.collidesAt(world, e.position[0], nextY, e.position[2], 0.14, Math.max(prevY, nextY) + 0.35)
      if (hitTop !== null && e.velocity[1] <= 0) {
        e.position[1] = hitTop
        e.velocity[1] = Math.abs(e.velocity[1]) > 3.5 ? -e.velocity[1] * 0.25 : 0
        e.onGround = true
      } else if (hitTop !== null && e.velocity[1] > 0) {
        e.velocity[1] = 0
      } else {
        e.position[1] = nextY
        e.onGround = false
      }

      // X movement
      const nextX = e.position[0] + e.velocity[0] * dt
      if (this.collidesAt(world, nextX, e.position[1] + 0.05, e.position[2]) === null) {
        e.position[0] = nextX
      } else {
        e.velocity[0] = -e.velocity[0] * 0.3
      }

      // Z movement
      const nextZ = e.position[2] + e.velocity[2] * dt
      if (this.collidesAt(world, e.position[0], e.position[1] + 0.05, nextZ) === null) {
        e.position[2] = nextZ
      } else {
        e.velocity[2] = -e.velocity[2] * 0.3
      }

      this.depenetrateEntity(world, e)

      // Magnet pull & pickup only if inventory has an open slot or mergeable stack
      if (hasLocalPlayer) {
        const pickupExtra = getStackExtra(e)
        if (e.pickupDelay <= 0 && inventory.canAccept(e.item, e.count, pickupExtra)) {
          const dx = px - e.position[0]
          const dy = py - e.position[1]
          const dz = pz - e.position[2]
          const dist = Math.hypot(dx, dy, dz)

          if (dist < 1.8 && dist > 0.001) {
            const pull = 10.0 * dt
            e.position[0] += (dx / dist) * pull
            e.position[1] += (dy / dist) * pull
            e.position[2] += (dz / dist) * pull
          }

          if (dist < 0.95) {
            const added = inventory.addItemStack(e.item, e.count, pickupExtra)
            if (added > 0) {
              if (audio) {
                audio.play('item_pickup', { volume: 0.6, pitchMin: 0.96, pitchMax: 1.08 })
              }
              if (onPickup) onPickup(e.item, added)
              e.count -= added
              if (e.count <= 0) {
                this.entities.splice(i, 1)
                continue
              }
            }
          }
        }
      }
    }

    // Merge nearby matching stacks on the ground (never merge chests carrying contents)
    for (let i = 0; i < this.entities.length; i++) {
      const a = this.entities[i]
      const maxStack = a.item.maxStack ?? 64
      if (maxStack <= 1 || a.count >= maxStack || hasChestContents(a.contents)) continue

      for (let j = this.entities.length - 1; j > i; j--) {
        const b = this.entities[j]
        if (a.item.id !== b.item.id || b.count >= maxStack || hasChestContents(b.contents)) continue
        const dx = a.position[0] - b.position[0]
        const dy = a.position[1] - b.position[1]
        const dz = a.position[2] - b.position[2]
        if (dx * dx + dy * dy + dz * dz < 0.85 * 0.85) {
          const move = Math.min(b.count, maxStack - a.count)
          a.count += move
          b.count -= move
          if (b.count <= 0) this.entities.splice(j, 1)
        }
      }
    }
  }

  updateClient(dt, world, player, inventory) {
    const pickupRequests = []
    const alpha = 1 - Math.exp(-18 * dt)
    const hasPlayer = Boolean(player && inventory)
    const px = hasPlayer ? player.position[0] : 0
    const py = hasPlayer ? player.position[1] + 0.85 : 0
    const pz = hasPlayer ? player.position[2] : 0

    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i]
      e.age += dt
      if (e.pickupDelay > 0) e.pickupDelay = Math.max(0, e.pickupDelay - dt)
      if (e.localPickupPendingUntil > 0) {
        e.localPickupPendingUntil = Math.max(0, e.localPickupPendingUntil - dt)
      }

      if (e.netTargetPos) {
        if (e.netUpdateAge < 0.14 && e.netVel) {
          e.netUpdateAge += dt
          const nx = e.netTargetPos[0] + e.netVel[0] * dt
          const nz = e.netTargetPos[2] + e.netVel[2] * dt
          if (!world || this.collidesAt(world, nx, e.netTargetPos[1] + 0.05, nz) === null) {
            e.netTargetPos[0] = nx
            e.netTargetPos[2] = nz
          }
          if (Math.abs(e.netVel[1]) > 0.2) {
            const ny = e.netTargetPos[1] + e.netVel[1] * dt
            if (!world || this.collidesAt(world, e.netTargetPos[0], ny, e.netTargetPos[2]) === null) {
              e.netTargetPos[1] = ny
            }
          }
        }
        e.position[0] += (e.netTargetPos[0] - e.position[0]) * alpha
        e.position[1] += (e.netTargetPos[1] - e.position[1]) * alpha
        e.position[2] += (e.netTargetPos[2] - e.position[2]) * alpha
      }

      if (hasPlayer && e.pickupDelay <= 0) {
        const pickupExtra = getStackExtra(e)
        if (inventory.canAccept(e.item, e.count, pickupExtra)) {
          const dx = px - e.position[0]
          const dy = py - e.position[1]
          const dz = pz - e.position[2]
          const dist = Math.hypot(dx, dy, dz)

          if (dist < 1.8 && dist > 0.001) {
            const pull = 10.0 * dt
            e.position[0] += (dx / dist) * pull
            e.position[1] += (dy / dist) * pull
            e.position[2] += (dz / dist) * pull
          }

          if (dist < 1.05 && (e.localPickupPendingUntil || 0) <= 0) {
            e.localPickupPendingUntil = 0.22
            pickupRequests.push({
              uid: e.uid,
              idx: i,
              itemId: e.item.id,
              pos: [px, py, pz],
            })
          }
        }
      }
    }
    return pickupRequests
  }

  render(projection, view, settings, frustumPlanes = null, flashlight = null, ambientColor = null, fogColor = null, shadowCtx = null, skyColor = null, elapsedTime = 0) {
    if (this.entities.length === 0) return
    const gl = this.gl

    const far = Math.max(24, settings.renderDistance * 16 - 2)
    const near = Math.max(10, far - 34)
    const amb = ambientColor || [0.16, 0.16, 0.16]
    const sky = skyColor || amb
    const fc = fogColor || [0.02, 0.022, 0.025]

    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.texture)
    gl.uniform1i(this.uAtlas, 0)
    gl.uniformMatrix4fv(this.uProjection, false, projection)
    gl.uniformMatrix4fv(this.uView, false, view)
    gl.uniform3f(this.uFogColor, fc[0], fc[1], fc[2])
    gl.uniform1f(this.uFogNear, near)
    gl.uniform1f(this.uFogFar, far)
    gl.uniform1f(this.uPosterize, settings.retroShader ? 1.0 : 0.0)
    gl.uniform3f(this.uAmbientColor, amb[0], amb[1], amb[2])
    gl.uniform3f(this.uSkyColor, sky[0], sky[1], sky[2])
    setFlashlightUniforms(gl, this, flashlight)

    gl.enableVertexAttribArray(this.aPos)
    gl.enableVertexAttribArray(this.aUV)
    gl.enableVertexAttribArray(this.aShade)

    const stride = 6 * Float32Array.BYTES_PER_ELEMENT
    const pos = this._posScratch
    const camPos = extractCameraPos(view, null, flashlight)
    const camX = camPos[0]
    const camZ = camPos[2]
    const entDistMult = Math.max(0.5, Math.min(1.0, Number(settings?.entityDistance) || 1.0))
    const entFar = Math.max(16, far * entDistMult)
    const maxDistSq = (entFar + 2) * (entFar + 2)
    const useShadows = Boolean(shadowCtx?.renderer && shadowCtx.world && shadowCtx.quality && shadowCtx.quality !== 'off')
    let boundTex = this.atlas.texture
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i]
      const ex = e.position[0]
      const ey = e.position[1]
      const ez = e.position[2]
      if (!Number.isFinite(ex) || !Number.isFinite(ey) || !Number.isFinite(ez)) continue
      const dx = ex - camX
      const dz = ez - camZ
      if (dx * dx + dz * dz > maxDistSq) continue
      if (frustumPlanes && !isBoxInFrustum(frustumPlanes, ex - 0.3, ey, ez - 0.3, ex + 0.3, ey + 0.6, ez + 0.3)) {
        continue
      }
      const mesh = this.getOrBuildMesh(e.item)
      if (!mesh || mesh.indexCount <= 0) continue
      const wantTex = mesh.entityTexture
        ? this.atlas.loadEntityTexture(mesh.entityTexture).texture
        : this.atlas.texture
      if (wantTex !== boundTex) {
        boundTex = wantTex
        gl.bindTexture(gl.TEXTURE_2D, boundTex)
      }
      const bob = Math.sin(e.age * 3.2) * 0.06
      pos[0] = ex
      pos[1] = ey + 0.22 + bob
      pos[2] = ez
      mat4.identity(this.modelMatrix)
      mat4.translate(this.modelMatrix, this.modelMatrix, pos)
      mat4.rotateY(this.modelMatrix, this.modelMatrix, e.age * 1.8)

      if (useShadows) {
        shadowCtx.renderer.renderMeshShadow({
          quality: shadowCtx.quality,
          world: shadowCtx.world,
          projection,
          view,
          x: ex,
          feetY: ey,
          z: ez,
          sampleHw: 0.18,
          near,
          far,
          mesh,
          modelMatrix: this.modelMatrix,
          texture: boundTex,
          basicRadiusX: 0.24,
          basicRadiusZ: 0.24,
          inWater: Boolean(e.inWater),
          baseAlpha: shadowCtx.quality === 'basic' ? 0.34 : 0.32,
          shadowCtx,
          restore: {
            program: this.program,
            attribs: [this.aPos, this.aUV, this.aShade],
            texture: boundTex,
            cullFace: true,
          },
        })
      }

      let skyW = 0.0
      let lc = e._cachedLightRGB
      if (shadowCtx?.world) {
        const lcx = Math.floor(ex)
        const lcy = Math.floor(ey)
        const lcz = Math.floor(ez)
        const movedCell = lcx !== e._lightCellX || lcy !== e._lightCellY || lcz !== e._lightCellZ
        const nextAt = e._lightNextAt ?? -1
        if (!lc || movedCell || elapsedTime >= nextAt) {
          if (!lc) {
            lc = [0, 0, 0]
            e._cachedLightRGB = lc
          }
          evaluateWorldLightInto(shadowCtx.world, ex, ey, ez, elapsedTime, lc)
          e._cachedSkyLight = evaluateWorldSkyLightAt(shadowCtx.world, ex, ey, ez)
          e._lightCellX = lcx
          e._lightCellY = lcy
          e._lightCellZ = lcz
          // Stagger refreshes across items (~8 Hz) using uid hash
          e._lightNextAt = elapsedTime + 0.11 + ((e.uid || i) & 7) * 0.015
        }
        skyW = e._cachedSkyLight || 0.0
      } else {
        lc = this._lightColorScratch
        lc[0] = 0; lc[1] = 0; lc[2] = 0
      }
      gl.uniform1f(this.uSkyLight, skyW)
      gl.uniform3f(this.uLightColor, lc[0], lc[1], lc[2])
      gl.uniformMatrix4fv(this.uModel, false, this.modelMatrix)
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo)
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0)
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT)
      gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, stride, 5 * Float32Array.BYTES_PER_ELEMENT)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ebo)
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0)
    }

    gl.disableVertexAttribArray(this.aPos)
    gl.disableVertexAttribArray(this.aUV)
    gl.disableVertexAttribArray(this.aShade)
  }

  serialize() {
    return this.entities.map((e) => {
      const out = {
        uid: e.uid,
        id: e.item.id,
        count: e.count,
        position: e.position.map((n) => Number(n.toFixed(3))),
        velocity: e.velocity.map((n) => Number(n.toFixed(3))),
        pickupDelay: e.pickupDelay > 0 ? Number(e.pickupDelay.toFixed(2)) : 0,
      }
      if (typeof e.charge === 'number') out.charge = Number(e.charge.toFixed(2))
      if (typeof e.ammo === 'number' && Number.isFinite(e.ammo)) out.ammo = Math.max(0, Math.floor(e.ammo))
      if (hasChestContents(e.contents)) out.contents = serializeChestContents(e.contents)
      if (typeof e.noteId === 'number' && Number.isFinite(e.noteId)) out.noteId = Math.floor(e.noteId)
      if (typeof e.diskId === 'number' && Number.isFinite(e.diskId)) out.diskId = Math.max(0, Math.min(3, Math.floor(e.diskId)))
      if (typeof e.decrypted === 'boolean') out.decrypted = e.decrypted
      if (typeof e.tapeId === 'number' && Number.isFinite(e.tapeId)) out.tapeId = Math.max(0, Math.min(7, Math.floor(e.tapeId)))
      if (typeof e.watched === 'boolean') out.watched = e.watched
      if (e.persistent) out.persistent = true
      return out
    })
  }

  serializeNet() {
    return this.entities.map((e) => {
      const out = {
        uid: e.uid,
        id: e.item.id,
        count: e.count,
        p: [Number(e.position[0].toFixed(3)), Number(e.position[1].toFixed(3)), Number(e.position[2].toFixed(3))],
        v: [Number(e.velocity[0].toFixed(2)), Number(e.velocity[1].toFixed(2)), Number(e.velocity[2].toFixed(2))],
      }
      if (e.pickupDelay > 0.01) out.pd = Number(e.pickupDelay.toFixed(2))
      if (typeof e.charge === 'number') out.charge = Number(e.charge.toFixed(2))
      if (typeof e.ammo === 'number' && Number.isFinite(e.ammo)) out.ammo = Math.max(0, Math.floor(e.ammo))
      if (hasChestContents(e.contents)) out.contents = serializeChestContents(e.contents)
      if (typeof e.noteId === 'number' && Number.isFinite(e.noteId)) out.noteId = Math.floor(e.noteId)
      if (typeof e.diskId === 'number' && Number.isFinite(e.diskId)) out.diskId = Math.max(0, Math.min(3, Math.floor(e.diskId)))
      if (typeof e.decrypted === 'boolean') out.decrypted = e.decrypted
      if (typeof e.tapeId === 'number' && Number.isFinite(e.tapeId)) out.tapeId = Math.max(0, Math.min(7, Math.floor(e.tapeId)))
      if (typeof e.watched === 'boolean') out.watched = e.watched
      if (e.persistent) out.persistent = true
      return out
    })
  }

  deserialize(list) {
    this.clear()
    if (!Array.isArray(list)) return
    for (const entry of list) {
      const item = Registry.getItem(entry.id)
      if (!item) continue
      const extra = {}
      if (typeof entry.uid === 'number' && Number.isFinite(entry.uid)) {
        extra.uid = entry.uid
      }
      if (typeof entry.charge === 'number') {
        extra.charge = entry.charge
      }
      if (typeof entry.ammo === 'number' && Number.isFinite(entry.ammo)) {
        extra.ammo = Math.max(0, Math.floor(entry.ammo))
      }
      if (Array.isArray(entry.contents) && hasChestContents(entry.contents)) {
        extra.contents = cloneChestContents(entry.contents)
      }
      if (typeof entry.noteId === 'number' && Number.isFinite(entry.noteId)) {
        extra.noteId = Math.floor(entry.noteId)
      }
      if (typeof entry.diskId === 'number' && Number.isFinite(entry.diskId)) {
        extra.diskId = Math.max(0, Math.min(3, Math.floor(entry.diskId)))
      }
      if (typeof entry.decrypted === 'boolean') {
        extra.decrypted = entry.decrypted
      }
      if (typeof entry.tapeId === 'number' && Number.isFinite(entry.tapeId)) {
        extra.tapeId = Math.max(0, Math.min(7, Math.floor(entry.tapeId)))
      }
      if (typeof entry.watched === 'boolean') {
        extra.watched = entry.watched
      }
      if (entry.persistent) {
        extra.persistent = true
      }
      const pos = entry.position || entry.p || [8, 24, 8]
      const vel = entry.velocity || entry.v || [0, 0, 0]
      const pd = typeof entry.pickupDelay === 'number'
        ? entry.pickupDelay
        : (typeof entry.pd === 'number' ? entry.pd : 0.25)
      this.spawn(
        item,
        Math.max(1, entry.count || 1),
        pos,
        vel,
        pd,
        Object.keys(extra).length > 0 ? extra : null
      )
    }
  }

  applyNetworkSnapshot(list) {
    if (!Array.isArray(list)) return
    const byUid = new Map()
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i]
      if (typeof e.uid === 'number') byUid.set(e.uid, e)
    }

    const nextList = []
    for (let i = 0; i < list.length; i++) {
      const entry = list[i]
      if (!entry || !entry.id) continue
      const item = Registry.getItem(entry.id)
      if (!item) continue

      const pos = entry.p || entry.position || [8, 24, 8]
      const vel = entry.v || entry.velocity || [0, 0, 0]
      const px = Number.isFinite(pos[0]) ? pos[0] : 8
      const py = Number.isFinite(pos[1]) ? pos[1] : 24
      const pz = Number.isFinite(pos[2]) ? pos[2] : 8
      const vx = Number.isFinite(vel[0]) ? vel[0] : 0
      const vy = Number.isFinite(vel[1]) ? vel[1] : 0
      const vz = Number.isFinite(vel[2]) ? vel[2] : 0
      const pd = typeof entry.pd === 'number'
        ? entry.pd
        : (typeof entry.pickupDelay === 'number' ? entry.pickupDelay : 0)

      const existing = typeof entry.uid === 'number' ? byUid.get(entry.uid) : null
      if (existing && existing.item.id === item.id) {
        existing.count = Math.max(1, entry.count || 1)
        const distSq =
          (px - existing.position[0]) ** 2 +
          (py - existing.position[1]) ** 2 +
          (pz - existing.position[2]) ** 2
        if (distSq > 36) {
          existing.position[0] = px
          existing.position[1] = py
          existing.position[2] = pz
        }
        existing.netTargetPos[0] = px
        existing.netTargetPos[1] = py
        existing.netTargetPos[2] = pz
        existing.velocity[0] = vx
        existing.velocity[1] = vy
        existing.velocity[2] = vz
        existing.netVel[0] = vx
        existing.netVel[1] = vy
        existing.netVel[2] = vz
        existing.netUpdateAge = 0
        existing.pickupDelay = Math.min(existing.pickupDelay, Math.max(0, pd))
        if (typeof entry.charge === 'number') existing.charge = entry.charge
        if (typeof entry.ammo === 'number' && Number.isFinite(entry.ammo)) existing.ammo = Math.max(0, Math.floor(entry.ammo))
        nextList.push(existing)
      } else {
        const extra = {}
        if (typeof entry.uid === 'number' && Number.isFinite(entry.uid)) extra.uid = entry.uid
        if (typeof entry.charge === 'number') extra.charge = entry.charge
        if (typeof entry.ammo === 'number' && Number.isFinite(entry.ammo)) extra.ammo = Math.max(0, Math.floor(entry.ammo))
        if (Array.isArray(entry.contents) && hasChestContents(entry.contents)) {
          extra.contents = cloneChestContents(entry.contents)
        }
        if (typeof entry.noteId === 'number' && Number.isFinite(entry.noteId)) {
          extra.noteId = Math.floor(entry.noteId)
        }
        if (typeof entry.diskId === 'number' && Number.isFinite(entry.diskId)) {
          extra.diskId = Math.max(0, Math.min(3, Math.floor(entry.diskId)))
        }
        if (typeof entry.decrypted === 'boolean') {
          extra.decrypted = entry.decrypted
        }
        if (typeof entry.tapeId === 'number' && Number.isFinite(entry.tapeId)) {
          extra.tapeId = Math.max(0, Math.min(7, Math.floor(entry.tapeId)))
        }
        if (typeof entry.watched === 'boolean') {
          extra.watched = entry.watched
        }
        if (entry.persistent) extra.persistent = true
        const created = this.spawn(
          item,
          Math.max(1, entry.count || 1),
          [px, py, pz],
          [vx, vy, vz],
          pd,
          Object.keys(extra).length > 0 ? extra : null
        )
        if (created) nextList.push(created)
      }
    }
    this.entities = nextList
  }
}