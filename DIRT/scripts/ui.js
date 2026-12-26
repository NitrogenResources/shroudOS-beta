import {
  FONT_5X7,
  mapCharToAsciiCell,
  buildGlyphFontMetrics,
  BARCODE_PATTERN,
  BARCODE_TOTAL_W,
  FloatBatch,
  C_BG, C_PANEL, C_PANEL_IN, C_GREEN, C_GREEN_DIM, C_GREEN_DARK,
  C_TEXT_DARK, C_WARN, C_PACK_BODY, C_PACK_DARK, C_PACK_FLAP,
  C_PACK_CAVITY, C_PACK_STITCH, C_PACK_BRASS,
  C_BIOS_BG, C_BIOS_GREEN, C_BIOS_DIM, C_BIOS_BRIGHT, C_BIOS_WARN,
  UI_VS, UI_FS, TEX_UI_VS, TEX_UI_FS, GLYPH_UI_VS, GLYPH_UI_FS,
  BLOOD_VS, BLOOD_FS, UNDERWATER_FS,
  formatDuration, formatDateShort, formatClockTimestamp, formatElapsedAgo,
  FONT_GLYPHS, FONT_EXTRA_GLYPHS, _EMPTY_SET, _ZERO_STICK, _uiActiveTabsScratch,
} from './ui/shared.js'
import { installMenuScreens } from './ui/menu_screens.js'
import { installInventoryScreens } from './ui/inventory_screens.js'
import { installMinigameScreens } from './ui/minigame_screens.js'
import { installSystemScreens } from './ui/system_screens.js'
export { FONT_5X7, mapCharToAsciiCell, buildGlyphFontMetrics }
import { Registry } from './registry.js'
import { loadBlockModel, extractBlockModelQuads, isSimpleBoxBlockModel } from './blockbench.js'
import {
  isChestItem,
  hasChestContents,
  containerRetainsContents,
  isNestableContainerBlocked,
  getContainerSlotCount,
  isItemAllowedInContainer,
} from './inventory.js'
import {
  CONTROL_DEFS,
  DEFAULT_CONTROLS,
  formatKeyLabel,
  CONTROLLER_ACTION_DEFS,
  DEFAULT_CONTROLLER_BINDINGS,
  formatControllerButtonLabel,
  getControllerBinding,
  normalizeControllerInput,
} from './settings.js'
import {
  DESKTOP_PROGRAMS,
  PERK_DEFS,
  DISK_DEFS,
  getFloppyDiskDef,
  formatFloppyLabel,
  isDecryptPuzzleSolved,
  getDesktopFolders,
  searchDesktopEntries,
} from './computer.js'
import {
  VHS_TAPE_DEFS,
  getVhsTapeDef,
  formatVhsTapeLabel,
} from './vhs_tapes.js'
import { WALL_TEXT_INKS, WALL_TEXT_FONTS, chooseWallSpanForText } from './wall_text.js'
import { ARCADE_GAMES, ARCADE_GAME_BY_ID, CRT_W, CRT_H } from './arcade.js'
import { t, loadCreditsLines } from './lang.js'
import { createProgram } from './gl_utils.js'
import { describeRecipeSubtitle, getWorkstationRecipesForTab } from './crafting.js'
import { ModAPI } from './mod_api.js'
import { computeVanillaHotbarMetrics, computeUiScale, UI_SCALE_STEPS } from './touch.js'
export { computeUiScale, UI_SCALE_STEPS }


export class UIRenderer {
  constructor(gl, atlas, audio = null) {
    this.gl = gl
    this.atlas = atlas
    this.audio = audio

    this.program = createProgram(gl, UI_VS, UI_FS)
    this.aPos = gl.getAttribLocation(this.program, 'aPos')
    this.aColor = gl.getAttribLocation(this.program, 'aColor')
    this.uResolution = gl.getUniformLocation(this.program, 'uResolution')
    this._colorVboRing = [gl.createBuffer(), gl.createBuffer()]
    this._colorVboCaps = [0, 0]
    this._colorWriteVert = 0

    this.texProgram = createProgram(gl, TEX_UI_VS, TEX_UI_FS)
    this.tPos = gl.getAttribLocation(this.texProgram, 'aPos')
    this.tUV = gl.getAttribLocation(this.texProgram, 'aUV')
    this.tShade = gl.getAttribLocation(this.texProgram, 'aShade')
    this.tResolution = gl.getUniformLocation(this.texProgram, 'uResolution')
    this.tAtlas = gl.getUniformLocation(this.texProgram, 'uAtlas')
    this._texVboRing = [gl.createBuffer(), gl.createBuffer()]
    this._texVboCaps = [0, 0]
    this._texWriteVert = 0
    this._ringIdx = 0
    this._texPackBuf = new Float32Array(0)
    this._texSlices = []

    this.glyphProgram = createProgram(gl, GLYPH_UI_VS, GLYPH_UI_FS)
    this.gPos = gl.getAttribLocation(this.glyphProgram, 'aPos')
    this.gUV = gl.getAttribLocation(this.glyphProgram, 'aUV')
    this.gColor = gl.getAttribLocation(this.glyphProgram, 'aColor')
    this.gResolution = gl.getUniformLocation(this.glyphProgram, 'uResolution')
    this.gAtlas = gl.getUniformLocation(this.glyphProgram, 'uAtlas')
    this._glyphVboRing = [gl.createBuffer(), gl.createBuffer()]
    this._glyphVboCaps = [0, 0]
    this._glyphWriteVert = 0
    this._fontCache = null
    this._fontBuildVersion = -1
    this._arrayGlyphStates = new WeakMap()

    this.bloodProgram = createProgram(gl, BLOOD_VS, BLOOD_FS)
    this.bPos = gl.getAttribLocation(this.bloodProgram, 'aPos')
    this.bSeverity = gl.getUniformLocation(this.bloodProgram, 'uSeverity')
    this.bHurtFlash = gl.getUniformLocation(this.bloodProgram, 'uHurtFlash')
    this.bTime = gl.getUniformLocation(this.bloodProgram, 'uTime')
    this.bAspect = gl.getUniformLocation(this.bloodProgram, 'uAspect')
    this.bloodVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bloodVbo)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, -1, 1, 1, 1, -1, -1, 1, 1, 1, -1]),
      gl.STATIC_DRAW
    )

    this.underwaterProgram = createProgram(gl, BLOOD_VS, UNDERWATER_FS)
    this.uwPos = gl.getAttribLocation(this.underwaterProgram, 'aPos')
    this.uwTime = gl.getUniformLocation(this.underwaterProgram, 'uTime')
    this.uwAspect = gl.getUniformLocation(this.underwaterProgram, 'uAspect')
    this.uwDeepColor = gl.getUniformLocation(this.underwaterProgram, 'uDeepColor')
    this.uwShallowColor = gl.getUniformLocation(this.underwaterProgram, 'uShallowColor')
    this.uwAlphaMin = gl.getUniformLocation(this.underwaterProgram, 'uAlphaMin')
    this.uwAlphaMax = gl.getUniformLocation(this.underwaterProgram, 'uAlphaMax')

    this.mouseX = 0
    this.mouseY = 0
    this.uiScale = 1
    this.clickTargets = []
    this.dragTargets = []
    this.inventoryBounds = null
    this._calibDrag = null
    this._wallDrawDrag = null
    this._arcadeHold = null
    this._arcadeReleaseCb = null
    this._hotbarLastSel = -1
    this._hotbarLastCount = 0
    this._hotbarSlideOffset = 0
    this._hotbarMedPop = 0
    this._hotbarLastTime = null

    this._iconCache = new Map()
    this._verts = new FloatBatch(16384)
    this._texVerts = new FloatBatch(4096)
    this._texVerts.entityBuckets = new Map()
    this._texVerts.uiBuckets = new Map()
    this._texVerts.bgUiBuckets = new Map()
    this._overlayVerts = new FloatBatch(4096)
    this._cursorTexVerts = new FloatBatch(512)
    this._cursorTexVerts.entityBuckets = new Map()
    this._cursorTexVerts.uiBuckets = new Map()
    this._cursorTexVerts.bgUiBuckets = new Map()
    this._cursorOverlayVerts = new FloatBatch(512)
    this._touchVerts = new FloatBatch(2048)
  }

  dispose() {
    const gl = this.gl
    if (gl) {
      if (this.program) gl.deleteProgram(this.program)
      if (this.texProgram) gl.deleteProgram(this.texProgram)
      if (this.glyphProgram) gl.deleteProgram(this.glyphProgram)
      if (this.bloodProgram) gl.deleteProgram(this.bloodProgram)
      if (this.underwaterProgram) gl.deleteProgram(this.underwaterProgram)
      if (this._colorVboRing) {
        if (this._colorVboRing[0]) gl.deleteBuffer(this._colorVboRing[0])
        if (this._colorVboRing[1]) gl.deleteBuffer(this._colorVboRing[1])
      }
      if (this._texVboRing) {
        if (this._texVboRing[0]) gl.deleteBuffer(this._texVboRing[0])
        if (this._texVboRing[1]) gl.deleteBuffer(this._texVboRing[1])
      }
      if (this._glyphVboRing) {
        if (this._glyphVboRing[0]) gl.deleteBuffer(this._glyphVboRing[0])
        if (this._glyphVboRing[1]) gl.deleteBuffer(this._glyphVboRing[1])
      }
      if (this.bloodVbo) gl.deleteBuffer(this.bloodVbo)
    }
    this.program = null
    this.texProgram = null
    this.glyphProgram = null
    this.bloodProgram = null
    this.underwaterProgram = null
    this._colorVboRing = [null, null]
    this._texVboRing = [null, null]
    this._glyphVboRing = [null, null]
    this._fontCache = null
    this._fontBuildVersion = -1
    this.bloodVbo = null
    this._iconCache.clear()
    this._texVerts.entityBuckets.clear()
    this._texVerts.uiBuckets.clear()
    this._texVerts.bgUiBuckets.clear()
    this._cursorTexVerts.entityBuckets.clear()
    this._cursorTexVerts.uiBuckets.clear()
    this._cursorTexVerts.bgUiBuckets.clear()
    this._verts.reset()
    this._texVerts.reset()
    this._overlayVerts.reset()
    this._cursorTexVerts.reset()
    this._cursorOverlayVerts.reset()
    this._touchVerts.reset()
    this.clickTargets.length = 0
    this.dragTargets.length = 0
    this._arcadeReleaseCb = null
  }

  clearAssetCaches() {
    this._iconCache.clear()
    this._fontCache = null
    this._fontBuildVersion = -1
  }

  _ensureFont() {
    const ver = this.atlas?.buildVersion || 1
    if (this._fontCache && this._fontBuildVersion === ver) {
      return this._fontCache
    }
    const texEntry = this.atlas?.loadUiTexture?.('ascii.png')
    const built = buildGlyphFontMetrics(texEntry)
    this._fontBuildVersion = ver
    this._fontCache = built
    return built
  }

  _getLayerGlyphState(verts) {
    if (verts && verts.data !== undefined) {
      if (!verts._glyphBatch) verts._glyphBatch = new FloatBatch(4096)
      if (!verts._runs) verts._runs = []
      return {
        isBatch: true,
        glyphBatch: verts._glyphBatch,
        runs: verts._runs,
        getAccounted: () => verts._colorVertsAccounted || 0,
        setAccounted: (v) => { verts._colorVertsAccounted = v },
      }
    }
    let st = this._arrayGlyphStates.get(verts)
    if (!st) {
      st = {
        glyphBatch: new FloatBatch(1024),
        runs: [],
        accounted: 0,
      }
      this._arrayGlyphStates.set(verts, st)
    }
    return {
      isBatch: false,
      glyphBatch: st.glyphBatch,
      runs: st.runs,
      getAccounted: () => st.accounted,
      setAccounted: (v) => { st.accounted = v },
    }
  }

  _syncColorRun(verts, state = null) {
    if (!verts) return
    const isBatch = verts.data !== undefined
    const vertCount = ((isBatch ? verts.len : verts.length) / 6) | 0
    const st = state || (isBatch
      ? (verts._runs ? { runs: verts._runs, getAccounted: () => verts._colorVertsAccounted || 0, setAccounted: (v) => { verts._colorVertsAccounted = v } } : null)
      : this._arrayGlyphStates.get(verts))
    if (!st) return
    const accounted = st.getAccounted ? st.getAccounted() : st.accounted
    if (vertCount > accounted) {
      const count = vertCount - accounted
      const runs = st.runs
      const last = runs[runs.length - 1]
      if (last && !last.isGlyph && last.start + last.count === accounted) {
        last.count += count
      } else {
        runs.push({ isGlyph: false, start: accounted, count })
      }
      if (st.setAccounted) st.setAccounted(vertCount)
      else st.accounted = vertCount
    }
  }

  getUiScale() {
    return this.uiScale || 1
  }

  isHovered(x, y, w, h) {
    const s = this.uiScale || 1
    const mx = this.mouseX / s
    const my = this.mouseY / s
    return mx >= x && mx <= x + w && my >= y && my <= y + h
  }

  isInsideInventory(x, y) {
    const b = this.inventoryBounds
    if (!b) return false
    const s = this.uiScale || 1
    const vx = x / s
    const vy = y / s
    return vx >= b.x && vx <= b.x + b.w && vy >= b.y && vy <= b.y + b.h
  }

  pushRect(verts, x, y, w, h, r, g, b, a) {
    const x2 = x + w
    const y2 = y + h
    if (verts.data !== undefined) {
      verts.ensure(36)
      const d = verts.data
      let i = verts.len
      d[i++] = x;  d[i++] = y;  d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x;  d[i++] = y2; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x2; d[i++] = y2; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x;  d[i++] = y;  d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x2; d[i++] = y2; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x2; d[i++] = y;  d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      verts.len = i
    } else {
      verts.push(
        x,  y,  r, g, b, a,
        x,  y2, r, g, b, a,
        x2, y2, r, g, b, a,
        x,  y,  r, g, b, a,
        x2, y2, r, g, b, a,
        x2, y,  r, g, b, a
      )
    }
  }

  pushTexQuadScalar(texVerts, x0, y0, x1, y1, x2, y2, x3, y3, u0, v0, u1, v1, shade = 1.0) {
    if (texVerts.data !== undefined) {
      texVerts.ensure(30)
      const d = texVerts.data
      let i = texVerts.len
      d[i++] = x0; d[i++] = y0; d[i++] = u0; d[i++] = v0; d[i++] = shade
      d[i++] = x1; d[i++] = y1; d[i++] = u0; d[i++] = v1; d[i++] = shade
      d[i++] = x2; d[i++] = y2; d[i++] = u1; d[i++] = v1; d[i++] = shade
      d[i++] = x0; d[i++] = y0; d[i++] = u0; d[i++] = v0; d[i++] = shade
      d[i++] = x2; d[i++] = y2; d[i++] = u1; d[i++] = v1; d[i++] = shade
      d[i++] = x3; d[i++] = y3; d[i++] = u1; d[i++] = v0; d[i++] = shade
      texVerts.len = i
    } else {
      texVerts.push(
        x0, y0, u0, v0, shade,
        x1, y1, u0, v1, shade,
        x2, y2, u1, v1, shade,
        x0, y0, u0, v0, shade,
        x2, y2, u1, v1, shade,
        x3, y3, u1, v0, shade
      )
    }
  }

  pushTexQuad(texVerts, p0, p1, p2, p3, u0, v0, u1, v1, shade = 1.0) {
    this.pushTexQuadScalar(texVerts, p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1], u0, v0, u1, v1, shade)
  }

  drawUITextureRect(texVerts, filename, dx, dy, dw, dh, sx = 0, sy = 0, sw = null, sh = null, shade = 1.0, layer = 'fg') {
    if (!texVerts || !filename || !this.atlas?.loadUiTexture) return
    const texEntry = this.atlas.loadUiTexture(filename)
    if (!texEntry || texEntry.width <= 0 || texEntry.height <= 0) return
    const buckets = layer === 'bg' ? texVerts.bgUiBuckets : texVerts.uiBuckets
    if (!buckets) return
    let batch = buckets.get(filename)
    if (!batch) {
      batch = new FloatBatch(1024)
      buckets.set(filename, batch)
    }
    const tw = texEntry.width
    const th = texEntry.height
    const srcW = sw !== null && sw !== undefined ? sw : tw
    const srcH = sh !== null && sh !== undefined ? sh : th
    const u0 = sx / tw
    const v0 = sy / th
    const u1 = (sx + srcW) / tw
    const v1 = (sy + srcH) / th
    this.pushTexQuadScalar(batch, dx, dy, dx, dy + dh, dx + dw, dy + dh, dx + dw, dy, u0, v0, u1, v1, shade)
  }

  pushOutline(verts, x, y, w, h, thickness, r, g, b, a = 1.0) {
    this.pushRect(verts, x, y, w, thickness, r, g, b, a)
    this.pushRect(verts, x, y + h - thickness, w, thickness, r, g, b, a)
    this.pushRect(verts, x, y, thickness, h, r, g, b, a)
    this.pushRect(verts, x + w - thickness, y, thickness, h, r, g, b, a)
  }

  pushLineQuad(verts, x0, y0, x1, y1, thickness, r, g, b, a = 1.0) {
    const dx = x1 - x0
    const dy = y1 - y0
    const len = Math.hypot(dx, dy)
    if (len < 0.001) return
    const nx = (-dy / len) * (thickness * 0.5)
    const ny = (dx / len) * (thickness * 0.5)
    if (verts.data !== undefined) {
      verts.ensure(36)
      const d = verts.data
      let i = verts.len
      d[i++] = x0 + nx; d[i++] = y0 + ny; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x0 - nx; d[i++] = y0 - ny; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x1 - nx; d[i++] = y1 - ny; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x0 + nx; d[i++] = y0 + ny; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x1 - nx; d[i++] = y1 - ny; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      d[i++] = x1 + nx; d[i++] = y1 + ny; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
      verts.len = i
    } else {
      verts.push(
        x0 + nx, y0 + ny, r, g, b, a,
        x0 - nx, y0 - ny, r, g, b, a,
        x1 - nx, y1 - ny, r, g, b, a,
        x0 + nx, y0 + ny, r, g, b, a,
        x1 - nx, y1 - ny, r, g, b, a,
        x1 + nx, y1 + ny, r, g, b, a
      )
    }
  }

  pushDisc(verts, cx, cy, r, segments, cr, cg, cb, ca = 1.0) {
    const segs = Math.max(6, segments | 0)
    const step = (Math.PI * 2) / segs
    if (verts.data !== undefined) {
      verts.ensure(segs * 18)
      const d = verts.data
      let idx = verts.len
      for (let s = 0; s < segs; s++) {
        const a0 = s * step
        const a1 = (s + 1) * step
        const x1 = cx + Math.cos(a0) * r
        const y1 = cy + Math.sin(a0) * r
        const x2 = cx + Math.cos(a1) * r
        const y2 = cy + Math.sin(a1) * r
        d[idx++] = cx; d[idx++] = cy; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
        d[idx++] = x1; d[idx++] = y1; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
        d[idx++] = x2; d[idx++] = y2; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
      }
      verts.len = idx
    } else {
      for (let s = 0; s < segs; s++) {
        const a0 = s * step
        const a1 = (s + 1) * step
        const x1 = cx + Math.cos(a0) * r
        const y1 = cy + Math.sin(a0) * r
        const x2 = cx + Math.cos(a1) * r
        const y2 = cy + Math.sin(a1) * r
        verts.push(cx, cy, cr, cg, cb, ca, x1, y1, cr, cg, cb, ca, x2, y2, cr, cg, cb, ca)
      }
    }
  }

  pushRing(verts, cx, cy, rInner, rOuter, segments, cr, cg, cb, ca = 1.0, startRad = 0, endRad = Math.PI * 2) {
    const segs = Math.max(4, segments | 0)
    const span = endRad - startRad
    if (verts.data !== undefined) {
      verts.ensure(segs * 36)
      const d = verts.data
      let idx = verts.len
      for (let s = 0; s < segs; s++) {
        const a0 = startRad + (s / segs) * span
        const a1 = startRad + ((s + 1) / segs) * span
        const c0 = Math.cos(a0), s0 = Math.sin(a0)
        const c1 = Math.cos(a1), s1 = Math.sin(a1)
        const ix0 = cx + c0 * rInner, iy0 = cy + s0 * rInner
        const ox0 = cx + c0 * rOuter, oy0 = cy + s0 * rOuter
        const ix1 = cx + c1 * rInner, iy1 = cy + s1 * rInner
        const ox1 = cx + c1 * rOuter, oy1 = cy + s1 * rOuter
        d[idx++] = ix0; d[idx++] = iy0; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
        d[idx++] = ox0; d[idx++] = oy0; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
        d[idx++] = ox1; d[idx++] = oy1; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
        d[idx++] = ix0; d[idx++] = iy0; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
        d[idx++] = ox1; d[idx++] = oy1; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
        d[idx++] = ix1; d[idx++] = iy1; d[idx++] = cr; d[idx++] = cg; d[idx++] = cb; d[idx++] = ca
      }
      verts.len = idx
    } else {
      for (let s = 0; s < segs; s++) {
        const a0 = startRad + (s / segs) * span
        const a1 = startRad + ((s + 1) / segs) * span
        const c0 = Math.cos(a0), s0 = Math.sin(a0)
        const c1 = Math.cos(a1), s1 = Math.sin(a1)
        const ix0 = cx + c0 * rInner, iy0 = cy + s0 * rInner
        const ox0 = cx + c0 * rOuter, oy0 = cy + s0 * rOuter
        const ix1 = cx + c1 * rInner, iy1 = cy + s1 * rInner
        const ox1 = cx + c1 * rOuter, oy1 = cy + s1 * rOuter
        verts.push(
          ix0, iy0, cr, cg, cb, ca,
          ox0, oy0, cr, cg, cb, ca,
          ox1, oy1, cr, cg, cb, ca,
          ix0, iy0, cr, cg, cb, ca,
          ox1, oy1, cr, cg, cb, ca,
          ix1, iy1, cr, cg, cb, ca
        )
      }
    }
  }

  pushText(verts, text, leftX, topY, scale, r, g, b, a = 1.0, shadow = true, opts = null) {
    const str = String(text ?? '')
    if (!str) return
    const font = this._ensureFont()
    const monospace = Boolean(opts?.monospace)
    let cursorX = Math.floor(leftX)
    const shA = a * 0.85

    if (font) {
      const layerState = this._getLayerGlyphState(verts)
      this._syncColorRun(verts, layerState)
      const gb = layerState.glyphBatch
      const startVert = (gb.len / 8) | 0
      const s = this.uiScale || 1
      const shOff = Math.max(1 / s, Math.round(scale * 0.65 * s) / s)
      const drawH = Math.max(1 / s, Math.round(8 * scale * s) / s)
      const y0 = Math.round(topY * s) / s
      const y1 = y0 + drawH

      for (let ci = 0; ci < str.length; ci++) {
        const code = mapCharToAsciiCell(str.charCodeAt(ci))
        const gm = font.glyphs[code] || font.glyphs[63]
        if (!gm || gm.isEmpty) {
          cursorX += (monospace ? (gm?.monoAdvance ?? 6) : (gm?.advance ?? 4)) * scale
          continue
        }
        const drawW = Math.max(1 / s, Math.round(gm.glyphW * scale * s) / s)
        const drawX = monospace
          ? cursorX + Math.max(0, (5 - gm.glyphW) * 0.5) * scale
          : cursorX
        const x0 = Math.round(drawX * s) / s
        const x1 = x0 + drawW
        const { u0, v0, u1, v1 } = gm

        gb.ensure(shadow ? 96 : 48)
        const d = gb.data
        let i = gb.len
        if (shadow) {
          const sx0 = x0 + shOff
          const sy0 = y0 + shOff
          const sx1 = x1 + shOff
          const sy1 = y1 + shOff
          d[i++] = sx0; d[i++] = sy0; d[i++] = u0; d[i++] = v0; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
          d[i++] = sx0; d[i++] = sy1; d[i++] = u0; d[i++] = v1; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
          d[i++] = sx1; d[i++] = sy1; d[i++] = u1; d[i++] = v1; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
          d[i++] = sx0; d[i++] = sy0; d[i++] = u0; d[i++] = v0; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
          d[i++] = sx1; d[i++] = sy1; d[i++] = u1; d[i++] = v1; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
          d[i++] = sx1; d[i++] = sy0; d[i++] = u1; d[i++] = v0; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
        }
        d[i++] = x0; d[i++] = y0; d[i++] = u0; d[i++] = v0; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
        d[i++] = x0; d[i++] = y1; d[i++] = u0; d[i++] = v1; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
        d[i++] = x1; d[i++] = y1; d[i++] = u1; d[i++] = v1; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
        d[i++] = x0; d[i++] = y0; d[i++] = u0; d[i++] = v0; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
        d[i++] = x1; d[i++] = y1; d[i++] = u1; d[i++] = v1; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
        d[i++] = x1; d[i++] = y0; d[i++] = u1; d[i++] = v0; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
        gb.len = i

        cursorX += (monospace ? gm.monoAdvance : gm.advance) * scale
      }

      const endVert = (gb.len / 8) | 0
      const added = endVert - startVert
      if (added > 0) {
        const runs = layerState.runs
        const last = runs[runs.length - 1]
        if (last && last.isGlyph && last.start + last.count === startVert) {
          last.count += added
        } else {
          runs.push({ isGlyph: true, start: startVert, count: added })
        }
      }
      return
    }

    // Fallback: FONT_5X7 solid-rect rendering if ascii.png cannot be loaded
    const charStep = 6 * scale
    const isBatch = verts.data !== undefined
    for (let ci = 0; ci < str.length; ci++) {
      const cc = str.charCodeAt(ci)
      const glyph = cc < 128 ? FONT_GLYPHS[cc] : (FONT_EXTRA_GLYPHS.get(cc) || null)
      if (glyph && glyph.length > 0) {
        const pixCount = glyph.length >> 1
        if (isBatch) {
          verts.ensure(pixCount * (shadow ? 72 : 36))
          const d = verts.data
          let i = verts.len
          for (let p = 0; p < glyph.length; p += 2) {
            const px = cursorX + glyph[p] * scale
            const py = topY + glyph[p + 1] * scale
            const px2 = px + scale
            const py2 = py + scale
            if (shadow) {
              const sx = px + 1
              const sy = py + 1
              const sx2 = sx + scale
              const sy2 = sy + scale
              d[i++] = sx;  d[i++] = sy;  d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
              d[i++] = sx;  d[i++] = sy2; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
              d[i++] = sx2; d[i++] = sy2; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
              d[i++] = sx;  d[i++] = sy;  d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
              d[i++] = sx2; d[i++] = sy2; d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
              d[i++] = sx2; d[i++] = sy;  d[i++] = 0.01; d[i++] = 0.03; d[i++] = 0.01; d[i++] = shA
            }
            d[i++] = px;  d[i++] = py;  d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
            d[i++] = px;  d[i++] = py2; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
            d[i++] = px2; d[i++] = py2; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
            d[i++] = px;  d[i++] = py;  d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
            d[i++] = px2; d[i++] = py2; d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
            d[i++] = px2; d[i++] = py;  d[i++] = r; d[i++] = g; d[i++] = b; d[i++] = a
          }
          verts.len = i
        } else {
          for (let p = 0; p < glyph.length; p += 2) {
            const px = cursorX + glyph[p] * scale
            const py = topY + glyph[p + 1] * scale
            if (shadow) {
              this.pushRect(verts, px + 1, py + 1, scale, scale, 0.01, 0.03, 0.01, shA)
            }
            this.pushRect(verts, px, py, scale, scale, r, g, b, a)
          }
        }
      }
      cursorX += charStep
    }
  }

  pushTextCentered(verts, text, centerX, topY, scale, r, g, b, a = 1.0, shadow = true, opts = null) {
    const str = String(text ?? '')
    const totalW = this.measureText(str, scale, opts)
    this.pushText(verts, str, centerX - totalW / 2, topY, scale, r, g, b, a, shadow, opts)
  }

  measureText(text, scale = 1, opts = null) {
    const str = String(text ?? '')
    if (str.length === 0) return 0
    const font = this._ensureFont()
    if (!font) {
      return str.length * 6 * scale - scale
    }
    const monospace = Boolean(opts?.monospace)
    let w = 0
    let lastHadTrailingGap = false
    for (let i = 0; i < str.length; i++) {
      const code = mapCharToAsciiCell(str.charCodeAt(i))
      const gm = font.glyphs[code] || font.glyphs[63]
      if (!gm || gm.isEmpty) {
        w += (monospace ? (gm?.monoAdvance ?? 6) : (gm?.advance ?? 4)) * scale
        lastHadTrailingGap = false
      } else {
        w += (monospace ? gm.monoAdvance : gm.advance) * scale
        lastHadTrailingGap = true
      }
    }
    if (lastHadTrailingGap) {
      w = Math.max(0, w - scale)
    }
    return w
  }

  fitTextScale(text, maxWidth, preferredScale = 2, minScale = 1.0, opts = null) {
    const str = String(text ?? '')
    if (!str || maxWidth <= 0) return preferredScale
    if (this.measureText(str, preferredScale, opts) <= maxWidth) return preferredScale
    for (let s = preferredScale - 0.25; s >= minScale; s -= 0.25) {
      const snapped = Math.round(s * 100) / 100
      if (this.measureText(str, snapped, opts) <= maxWidth) return snapped
    }
    return minScale
  }

  fitTextAndTruncate(text, maxWidth, preferredScale = 2, minScale = 1.0, opts = null) {
    const str = String(text ?? '')
    const scale = this.fitTextScale(str, maxWidth, preferredScale, minScale, opts)
    if (this.measureText(str, scale, opts) <= maxWidth) {
      return { text: str, scale }
    }
    let lo = 0
    let hi = str.length
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      const cand = mid >= 3 ? `${str.slice(0, mid - 2)}..` : str.slice(0, mid)
      if (this.measureText(cand, scale, opts) <= maxWidth) {
        lo = mid
      } else {
        hi = mid - 1
      }
    }
    const keep = Math.max(1, lo)
    const sliced = keep >= 3 ? `${str.slice(0, keep - 2)}..` : str.slice(0, keep)
    return { text: sliced, scale }
  }

  wrapText(text, maxWidth, scale = 1.5, opts = null) {
    const raw = String(text ?? '')
    if (!raw) return ['']
    const paragraphs = raw.split('\n')
    const out = []
    for (const para of paragraphs) {
      if (para === '') {
        out.push('')
        continue
      }
      const words = para.split(' ')
      let current = ''
      for (let wi = 0; wi < words.length; wi++) {
        let word = words[wi]
        while (this.measureText(word, scale, opts) > maxWidth && word.length > 1) {
          if (current) {
            out.push(current)
            current = ''
          }
          let fitLen = 1
          while (fitLen < word.length && this.measureText(word.slice(0, fitLen + 1), scale, opts) <= maxWidth) {
            fitLen++
          }
          out.push(word.slice(0, fitLen))
          word = word.slice(fitLen)
        }
        if (!current) {
          current = word
        } else {
          const test = `${current} ${word}`
          if (this.measureText(test, scale, opts) <= maxWidth) {
            current = test
          } else {
            out.push(current)
            current = word
          }
        }
      }
      if (current) out.push(current)
    }
    return out.length > 0 ? out : ['']
  }

  pushTextFit(verts, text, leftX, topY, maxWidth, preferredScale, r, g, b, a = 1.0, shadow = true, minScale = 1.0, opts = null) {
    const fitted = this.fitTextAndTruncate(text, maxWidth, preferredScale, minScale, opts)
    const yOff = Math.floor((7 * (preferredScale - fitted.scale)) / 2)
    this.pushText(verts, fitted.text, leftX, topY + yOff, fitted.scale, r, g, b, a, shadow, opts)
    return fitted
  }

  pushTextCenteredFit(verts, text, centerX, topY, maxWidth, preferredScale, r, g, b, a = 1.0, shadow = true, minScale = 1.0, opts = null) {
    const fitted = this.fitTextAndTruncate(text, maxWidth, preferredScale, minScale, opts)
    const yOff = Math.floor((7 * (preferredScale - fitted.scale)) / 2)
    this.pushTextCentered(verts, fitted.text, centerX, topY + yOff, fitted.scale, r, g, b, a, shadow, opts)
    return fitted
  }

  drawScanlines(verts, width, height) {
    const step = globalThis.__IOS_TOUCH_DEFAULT__ ? 12 : 6
    for (let y = 0; y < height; y += step) {
      this.pushRect(verts, 0, y, width, 2, 0.08, 0.90, 0.25, 0.035)
    }
  }

  drawTerminalBox(verts, x, y, w, h, title, bgAlpha = 0.96) {
    this.pushRect(verts, x, y, w, h, C_PANEL[0], C_PANEL[1], C_PANEL[2], bgAlpha)
    this.pushOutline(verts, x, y, w, h, 2, C_GREEN[0], C_GREEN[1], C_GREEN[2], 1.0)
    if (title) {
      const maxW = Math.max(80, w - 24)
      let header = `[==========[ ${title} ]==========]`
      if (this.measureText(header, 2) > maxW) {
        const compact = `[====[ ${title} ]====]`
        if (this.measureText(compact, 2) <= maxW) {
          header = compact
        } else {
          header = `[ ${title} ]`
        }
      }
      this.pushTextCenteredFit(verts, header, x + w / 2, y + 18, maxW, 2, C_GREEN[0], C_GREEN[1], C_GREEN[2], 1.0, true, 1.0)
    }
  }

  drawBarcode(verts, centerX, topY) {
    let cx = Math.floor(centerX - BARCODE_TOTAL_W / 2)
    for (let i = 0; i < BARCODE_PATTERN.length; i++) {
      const barW = BARCODE_PATTERN[i] * 2
      this.pushRect(verts, cx, topY, barW, 22, C_GREEN[0], C_GREEN[1], C_GREEN[2], i % 2 === 0 ? 0.85 : 0.45)
      cx += barW + 3
    }
    this.pushTextCentered(verts, t('form.ui.common.barcode'), centerX, topY + 28, 1.5, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2])
  }

  drawButton(verts, x, y, w, h, label, onClick, opts = {}) {
    const hovered = !opts.disabled && this.isHovered(x, y, w, h)
    const active = Boolean(opts.active)
    const danger = Boolean(opts.danger)
    const accent = danger ? C_WARN : C_GREEN
    const prefScale = opts.textScale ?? 2.5
    const minScale = opts.minScale ?? 1.0
    const fitted = this.fitTextAndTruncate(label, Math.max(20, w - 14), prefScale, minScale)

    if (!opts.disabled && onClick) {
      this.clickTargets.push({ x, y, w, h, onClick })
    }

    if (hovered || active) {
      this.pushRect(verts, x, y, w, h, accent[0], accent[1], accent[2], 0.95)
      this.pushOutline(verts, x, y, w, h, 2, accent[0], accent[1], accent[2], 1.0)
      this.pushTextCentered(verts, fitted.text, x + w / 2, y + Math.floor((h - 7 * fitted.scale) / 2), fitted.scale, C_TEXT_DARK[0], C_TEXT_DARK[1], C_TEXT_DARK[2], 1.0, false)
    } else {
      const border = opts.disabled ? C_GREEN_DARK : danger ? C_WARN : C_GREEN_DIM
      const txtCol = opts.disabled ? C_GREEN_DARK : danger ? C_WARN : C_GREEN
      this.pushRect(verts, x, y, w, h, C_PANEL_IN[0], C_PANEL_IN[1], C_PANEL_IN[2], 0.94)
      this.pushOutline(verts, x, y, w, h, 2, border[0], border[1], border[2], 1.0)
      this.pushTextCentered(verts, fitted.text, x + w / 2, y + Math.floor((h - 7 * fitted.scale) / 2), fitted.scale, txtCol[0], txtCol[1], txtCol[2])
    }
  }

  handleClick(x, y, button = 'left', opts = null) {
    const s = this.uiScale || 1
    const vx = x / s
    const vy = y / s
    for (const target of this.clickTargets) {
      if (vx >= target.x && vx <= target.x + target.w && vy >= target.y && vy <= target.y + target.h) {
        const cue = target.onClick(button, opts)
        if (this.audio) {
          if (cue === 'equip') {
            this.audio.play('ui_equip', { volume: 0.65, pitchMin: 0.96, pitchMax: 1.04 })
          } else if (cue === 'slot') {
            this.audio.play('ui_slot', { volume: 0.55, pitchMin: 0.95, pitchMax: 1.05 })
          } else if (cue !== 'silent') {
            this.audio.play('ui_click', { volume: 0.55, pitchMin: 0.96, pitchMax: 1.04 })
          }
        }
        return true
      }
    }
    return false
  }

  handleRelease(x, y) {
    const s = this.uiScale || 1
    const vx = x / s
    const vy = y / s
    this._calibDrag = null
    this._wallDrawDrag = null
    this._craftScrollDrag = null
    if (this._arcadeHold) {
      this._arcadeHold = null
      this._arcadeReleaseCb?.()
    }
    for (const target of this.dragTargets) {
      if (vx >= target.x && vx <= target.x + target.w && vy >= target.y && vy <= target.y + target.h) {
        const cue = target.onRelease()
        if (this.audio && cue && cue !== 'silent') {
          if (cue === 'slot') {
            this.audio.play('ui_slot', { volume: 0.55, pitchMin: 0.95, pitchMax: 1.05 })
          } else {
            this.audio.play('ui_click', { volume: 0.55, pitchMin: 0.96, pitchMax: 1.04 })
          }
        }
        return true
      }
    }
    return false
  }

  _paintWallDrawAt(mx, my) {
    const drag = this._wallDrawDrag
    if (!drag || typeof drag.onPaint !== 'function') return false
    const gx = Math.max(0, Math.min(drag.w - 1, Math.floor((mx - drag.x) / drag.cellSize)))
    const gy = Math.max(0, Math.min(drag.h - 1, Math.floor((my - drag.y) / drag.cellSize)))
    const val = drag.erase ? 0 : 1
    if (drag.lastGx < 0 || drag.lastGy < 0) {
      drag.onPaint(gx, gy, val)
    } else {
      // Bresenham line between previous cell and current cell so fast drags don't skip pixels
      let x0 = drag.lastGx
      let y0 = drag.lastGy
      const dx = Math.abs(gx - x0)
      const dy = Math.abs(gy - y0)
      const sx = x0 < gx ? 1 : -1
      const sy = y0 < gy ? 1 : -1
      let err = dx - dy
      while (true) {
        drag.onPaint(x0, y0, val)
        if (x0 === gx && y0 === gy) break
        const e2 = 2 * err
        if (e2 > -dy) {
          err -= dy
          x0 += sx
        }
        if (e2 < dx) {
          err += dx
          y0 += sy
        }
      }
    }
    drag.lastGx = gx
    drag.lastGy = gy
    return true
  }

  handleDragMove(x, y = this.mouseY) {
    const s = this.uiScale || 1
    const vx = x / s
    const vy = y / s
    if (this._wallDrawDrag) {
      return this._paintWallDrawAt(vx, vy)
    }
    if (this._craftScrollDrag && typeof this._craftScrollDrag.onSetRow === 'function') {
      const { trackY, trackH, thumbH, maxRow, onSetRow } = this._craftScrollDrag
      const travel = Math.max(1, trackH - thumbH)
      const norm = Math.max(0, Math.min(1, (vy - trackY - thumbH * 0.5) / travel))
      const nextRow = Math.round(norm * maxRow)
      onSetRow(nextRow)
      return true
    }
    if (!this._calibDrag || typeof this._calibDrag.onSet !== 'function') return false
    const { idx, x: tx, w: tw, onSet } = this._calibDrag
    if (tw <= 0) return false
    const norm = Math.max(0.02, Math.min(0.98, (vx - tx) / tw))
    onSet(idx, norm)
    return true
  }

  // FIRST-BOOT CONTENT & HEALTH WARNING
  _buildIconData(item, size) {
    const tmp = []
    if (item.category === 'block' && !item.texture && this.atlas) {
      const def = Registry.getBlock(item.blockId)
      const cx = size * 0.5
      const r = size * 0.36
      const dx = 0.866 * r
      const dy = 0.5 * r

      const rawIconModel = def?.model ? loadBlockModel(def.model) : null
      if (def?.entityRender && rawIconModel) {
        const iconFacing = typeof def.iconFacing === 'number' ? (def.iconFacing & 3) : 0
        const modelQuads = extractBlockModelQuads(rawIconModel, iconFacing)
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
          const span = Math.max(1e-4, maxX - minX, maxY - minY, maxZ - minZ)
          const invSpan = 1 / span
          const normCorner = (c) => [
            0.5 + (c[0] - cxMid) * invSpan,
            0.5 + (c[1] - cyMid) * invSpan,
            0.5 + (c[2] - czMid) * invSpan,
            c[3],
            c[4],
          ]

          const visible = []
          for (const q of modelQuads) {
            if (q.normal[0] + q.normal[1] + q.normal[2] <= 0.01) continue
            const nc = q.corners.map(normCorner)
            const depth = (nc[0][0] + nc[0][1] + nc[0][2] + nc[1][0] + nc[1][1] + nc[1][2] + nc[2][0] + nc[2][1] + nc[2][2] + nc[3][0] + nc[3][1] + nc[3][2]) * 0.25
            visible.push({ q, nc, depth })
          }
          visible.sort((a, b) => a.depth - b.depth)

          const er = size * 0.40
          const edx = 0.866 * er
          const edy = 0.5 * er
          const topY = size * 0.5
          for (const { q, nc } of visible) {
            const c0 = nc[0], c1 = nc[1], c2 = nc[2], c3 = nc[3]
            const x0 = cx + (c0[0] - c0[2]) * edx, y0 = topY - er + (c0[0] + c0[2]) * edy + (1 - c0[1]) * er
            const x1 = cx + (c1[0] - c1[2]) * edx, y1 = topY - er + (c1[0] + c1[2]) * edy + (1 - c1[1]) * er
            const x2 = cx + (c2[0] - c2[2]) * edx, y2 = topY - er + (c2[0] + c2[2]) * edy + (1 - c2[1]) * er
            const x3 = cx + (c3[0] - c3[2]) * edx, y3 = topY - er + (c3[0] + c3[2]) * edy + (1 - c3[1]) * er
            const sh = q.emissive ? 1.12 : q.shade
            tmp.push(
              x0, y0, c0[3], c0[4], sh,
              x1, y1, c1[3], c1[4], sh,
              x2, y2, c2[3], c2[4], sh,
              x0, y0, c0[3], c0[4], sh,
              x2, y2, c2[3], c2[4], sh,
              x3, y3, c3[3], c3[4], sh
            )
          }
          if (tmp.length > 0) {
            return {
              verts: new Float32Array(tmp),
              entityTexture: def.entityTexture || `${def.id}.png`,
            }
          }
        }
      }

      const useIconModel =
        rawIconModel &&
        (Registry.usesCustomBlockModel(def) ||
          ((!def.shape || def.shape === 'cube') && !isSimpleBoxBlockModel(rawIconModel, 16)))
      if (useIconModel) {
        const iconFacing = typeof def.iconFacing === 'number' ? (def.iconFacing & 3) : 2
        const modelQuads = extractBlockModelQuads(rawIconModel, iconFacing)
        if (modelQuads.length > 0) {
          const topY = size * 0.5

          const visible = []
          for (const q of modelQuads) {
            if (q.invertWinding || q.state === 'has_blade' || q.state === 'open' || q.state === 'top' || q.state === 'foot') continue
            if (q.normal[0] + q.normal[1] + q.normal[2] <= 0.01) continue
            let sumDepth = 0
            for (const c of q.corners) sumDepth += c[0] + c[1] + c[2]
            visible.push({ q, depth: sumDepth * 0.25 })
          }
          visible.sort((a, b) => a.depth - b.depth)

          for (const { q } of visible) {
            const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
            let spec = null
            if (def.shape === 'painting' && q.face === 'variant') spec = def.faces?.variant || def.faces?.variant0
            if (!spec && q.face && def.faces?.[q.face]) spec = def.faces[q.face]
            if (!spec && q.isAutoFront && def.faces?.front) spec = def.faces.front
            if (!spec && q.dirKey && def.faces?.[q.dirKey]) spec = def.faces[q.dirKey]
            if (!spec) spec = def.faces?.all || def.faces?.side || def.faces?.top || (def.faces ? Object.values(def.faces)[0] : null) || (defaultTex ? { texture: defaultTex } : {})
            const tileUV = this.atlas.getUV(spec.atlas || spec.texture || defaultTex)
            const uSpan = tileUV.u1 - tileUV.u0
            const vSpan = tileUV.v1 - tileUV.v0

            const c0 = q.corners[0], c1 = q.corners[1], c2 = q.corners[2], c3 = q.corners[3]
            const x0 = cx + (c0[0] - c0[2]) * dx, y0 = topY - r + (c0[0] + c0[2]) * dy + (1 - c0[1]) * r
            const x1 = cx + (c1[0] - c1[2]) * dx, y1 = topY - r + (c1[0] + c1[2]) * dy + (1 - c1[1]) * r
            const x2 = cx + (c2[0] - c2[2]) * dx, y2 = topY - r + (c2[0] + c2[2]) * dy + (1 - c2[1]) * r
            const x3 = cx + (c3[0] - c3[2]) * dx, y3 = topY - r + (c3[0] + c3[2]) * dy + (1 - c3[1]) * r
            const u0 = tileUV.u0 + c0[3] * uSpan, v0 = tileUV.v0 + c0[4] * vSpan
            const u1 = tileUV.u0 + c1[3] * uSpan, v1 = tileUV.v0 + c1[4] * vSpan
            const u2 = tileUV.u0 + c2[3] * uSpan, v2 = tileUV.v0 + c2[4] * vSpan
            const u3 = tileUV.u0 + c3[3] * uSpan, v3 = tileUV.v0 + c3[4] * vSpan
            const sh = q.emissive ? 1.05 : q.shade
            tmp.push(
              x0, y0, u0, v0, sh,
              x1, y1, u1, v1, sh,
              x2, y2, u2, v2, sh,
              x0, y0, u0, v0, sh,
              x2, y2, u2, v2, sh,
              x3, y3, u3, v3, sh
            )
          }
          if (tmp.length > 0) return new Float32Array(tmp)
        }
      }

      if (def?.shape === 'cross') {
        const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
        const spec = def.faces?.all || def.faces?.side || def.faces?.top || (def.faces ? Object.values(def.faces)[0] : null) || (defaultTex ? { texture: defaultTex } : {})
        const uv = this.atlas.getUV(spec.texture || defaultTex)
        const pad = size < 34 ? Math.max(2, Math.round(size * 0.14)) : 7
        const x0 = pad, y0 = pad, x1 = size - pad, y1 = size - pad
        this.pushTexQuadScalar(tmp, x0, y0, x0, y1, x1, y1, x1, y0, uv.u0, uv.v0, uv.u1, uv.v1, 1.0)
        return new Float32Array(tmp)
      }

      if (def?.shape === 'pipe') {
        const uv = this.atlas.getUV((def.faces?.all || {}).texture || def.texture)
        const uSpan = uv.u1 - uv.u0
        const vSpan = uv.v1 - uv.v0
        const su0 = uv.u0 + 0.04 * uSpan
        const su1 = uv.u0 + 0.46 * uSpan
        const bu0 = uv.u0 + 0.54 * uSpan
        const bu1 = uv.u0 + 0.96 * uSpan
        const bv0 = uv.v0 + 0.04 * vSpan
        const bv1 = uv.v0 + 0.46 * vSpan
        const vu0 = uv.u0 + 0.54 * uSpan
        const vu1 = uv.u0 + 0.96 * uSpan
        const vv0 = uv.v0 + 0.54 * vSpan
        const vv1 = uv.v0 + 0.96 * vSpan
        const pad = size < 34 ? Math.max(2, Math.round(size * 0.16)) : 8
        const s = size - pad * 2
        const ox = pad
        const oy = pad
        this.pushTexQuadScalar(tmp, ox, oy + s * 0.36, ox, oy + s * 0.66, ox + s, oy + s * 0.66, ox + s, oy + s * 0.36, su0, uv.v0, su1, uv.v1, 0.96)
        this.pushTexQuadScalar(tmp, ox + s * 0.34, oy + s * 0.04, ox + s * 0.34, oy + s * 0.52, ox + s * 0.66, oy + s * 0.52, ox + s * 0.66, oy + s * 0.04, su0, uv.v0, su1, uv.v1, 0.90)
        this.pushTexQuadScalar(tmp, ox + s * 0.24, oy + s * 0.28, ox + s * 0.24, oy + s * 0.72, ox + s * 0.76, oy + s * 0.72, ox + s * 0.76, oy + s * 0.28, bu0, bv0, bu1, bv1, 1.0)
        this.pushTexQuadScalar(tmp, ox + s * 0.34, oy + s * 0.36, ox + s * 0.34, oy + s * 0.66, ox + s * 0.66, oy + s * 0.66, ox + s * 0.66, oy + s * 0.36, vu0, vv0, vu1, vv1, 1.0)
        return new Float32Array(tmp)
      }

      if (def?.shape === 'door') {
        const frameTex = def.faces?.frame?.texture || def.faces?.all?.texture || def.faces?.open?.texture || def.texture
        const topTex = def.faces?.top?.texture || def.faces?.open?.texture || frameTex
        const botTex = def.faces?.bottom?.texture || def.faces?.open?.texture || frameTex
        const frameUV = this.atlas.getUV(frameTex)
        const topUV = this.atlas.getUV(topTex)
        const botUV = this.atlas.getUV(botTex)
        const padX = Math.max(4, Math.round(size * 0.24))
        const padY = Math.max(2, Math.round(size * 0.12))
        const x0 = padX, y0 = padY, x1 = size - padX, y1 = size - padY
        const trim = Math.max(1, Math.round(size * 0.06))
        const midY = Math.round((y0 + y1) * 0.5)
        this.pushTexQuadScalar(tmp, x0, y0, x0, y1, x1, y1, x1, y0, frameUV.u0, frameUV.v0, frameUV.u1, frameUV.v1, 0.85)
        this.pushTexQuadScalar(tmp, x0 + trim, y0 + trim, x0 + trim, midY, x1 - trim, midY, x1 - trim, y0 + trim, topUV.u0, topUV.v0, topUV.u1, topUV.v1, 1.0)
        this.pushTexQuadScalar(tmp, x0 + trim, midY, x0 + trim, y1 - trim, x1 - trim, y1 - trim, x1 - trim, midY, botUV.u0, botUV.v0, botUV.u1, botUV.v1, 0.94)
        return new Float32Array(tmp)
      }

      if (def?.shape === 'power_box') {
        const spec = def.faces?.all || {}
        const uv = this.atlas.getUV(spec.texture || def.texture)
        const padX = 10
        const padY = 8
        const x0 = padX, y0 = padY, x1 = size - padX, y1 = size - padY
        this.pushTexQuadScalar(tmp, x0, y0, x0, y1, x1, y1, x1, y0, uv.u0, uv.v0, uv.u1, uv.v1, 1.0)
        return new Float32Array(tmp)
      }

      if (Registry.isTallApplianceBlock(def)) {
        const topUV = this.atlas.getUV(def.faces?.top_front?.texture || def.faces?.all?.texture || def.texture)
        const botUV = this.atlas.getUV(def.faces?.bottom_front?.texture || def.faces?.all?.texture || def.texture)
        const padX = Math.round(size * 0.24)
        const padY = Math.round(size * 0.08)
        const x0 = padX, x1 = size - padX
        const y0 = padY, y1 = size - padY
        const midY = Math.round((y0 + y1) * 0.54)
        this.pushTexQuadScalar(tmp, x0, y0, x0, midY, x1, midY, x1, y0, topUV.u0, topUV.v0, topUV.u1, topUV.v1, 1.0)
        this.pushTexQuadScalar(tmp, x0, midY, x0, y1, x1, y1, x1, midY, botUV.u0, botUV.v0, botUV.u1, botUV.v1, 0.92)
        return new Float32Array(tmp)
      }

      if (def?.shape === 'bed') {
        const headUV = this.atlas.getUV(def.faces?.head_top?.texture || def.faces?.all?.texture || def.texture)
        const footUV = this.atlas.getUV(def.faces?.foot_top?.texture || def.faces?.all?.texture || def.texture)
        const frameUV = this.atlas.getUV(def.faces?.frame?.texture || def.faces?.all?.texture || def.texture)
        const padX = Math.round(size * 0.12)
        const padY = Math.round(size * 0.24)
        const x0 = padX, x1 = size - padX
        const y0 = padY, y1 = size - padY
        const midX = Math.round((x0 + x1) * 0.5)
        const bedBot = y1 - 5
        this.pushTexQuadScalar(tmp, x0, y0, x0, bedBot, midX, bedBot, midX, y0, headUV.u0, headUV.v0, headUV.u1, headUV.v1, 1.0)
        this.pushTexQuadScalar(tmp, midX, y0, midX, bedBot, x1, bedBot, x1, y0, footUV.u0, footUV.v0, footUV.u1, footUV.v1, 0.94)
        this.pushTexQuadScalar(tmp, x0, bedBot, x0, y1, x1, y1, x1, bedBot, frameUV.u0, frameUV.v0, frameUV.u1, frameUV.v1, 0.85)
        return new Float32Array(tmp)
      }

      if (Registry.usesBoxIconShape(def)) {
        const uvTop = this.atlas.getUV(def.faces?.top?.texture || def.faces?.all?.texture || def.texture)
        const uvSide = this.atlas.getUV(def.faces?.all?.texture || def.texture)
        const uvFront = this.atlas.getUV(def.faces?.front?.texture || def.faces?.all?.texture || def.texture)
        const topY = size * 0.5
        const t0x = cx,      t0y = topY - r
        const t1x = cx + dx, t1y = topY - dy
        const t2x = cx,      t2y = topY
        const t3x = cx - dx, t3y = topY - dy
        const b1y = t1y + r
        const b2y = t2y + r
        const b3y = t3y + r
        this.pushTexQuadScalar(tmp, t0x, t0y, t3x, t3y, t2x, t2y, t1x, t1y, uvTop.u0, uvTop.v0, uvTop.u1, uvTop.v1, 1.0)
        this.pushTexQuadScalar(tmp, t3x, t3y, t3x, b3y, t2x, b2y, t2x, t2y, uvSide.u0, uvSide.v0, uvSide.u1, uvSide.v1, 0.82)
        this.pushTexQuadScalar(tmp, t2x, t2y, t2x, b2y, t1x, b1y, t1x, t1y, uvFront.u0, uvFront.v0, uvFront.u1, uvFront.v1, 0.96)
        return new Float32Array(tmp)
      }

      if (def.shape === 'stairs') {
        const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
        const uvTop = this.atlas.getUV((def.faces?.top || def.faces?.all || {}).texture || defaultTex)
        const uvSide = this.atlas.getUV((def.faces?.side || def.faces?.all || {}).texture || defaultTex)
        const proj = (px, py, pz) => [
          cx + (px - pz) * dx,
          size * 0.5 + (px + pz - 1) * dy + (0.5 - py) * r,
        ]
        const emitIsoBox = (x0, y0, z0, x1, y1, z1) => {
          const [t0x, t0y] = proj(x0, y1, z0)
          const [t1x, t1y] = proj(x1, y1, z0)
          const [t2x, t2y] = proj(x1, y1, z1)
          const [t3x, t3y] = proj(x0, y1, z1)
          const [, b1y] = proj(x1, y0, z0)
          const [, b2y] = proj(x1, y0, z1)
          const [, b3y] = proj(x0, y0, z1)
          const uT = uvTop.u0 + (uvTop.u1 - uvTop.u0) * 0.5
          const vT = uvTop.v0 + (uvTop.v1 - uvTop.v0) * 0.5
          const vS = (uvSide.v0 + uvSide.v1) * 0.5
          this.pushTexQuadScalar(tmp, t0x, t0y, t3x, t3y, t2x, t2y, t1x, t1y, uvTop.u0, uvTop.v0, uvTop.u1, vT, 1.0)
          this.pushTexQuadScalar(tmp, t3x, t3y, t3x, b3y, t2x, b2y, t2x, t2y, uvSide.u0, vS, uvSide.u1, uvSide.v1, 0.84)
          this.pushTexQuadScalar(tmp, t2x, t2y, t2x, b2y, t1x, b1y, t1x, t1y, uT, vS, uvSide.u1, uvSide.v1, 0.68)
        }
        emitIsoBox(0, 0, 0, 1, 0.5, 1)
        emitIsoBox(0, 0.5, 0, 1, 1, 0.5)
        return new Float32Array(tmp)
      }

      const isSlab = def.shape === 'slab'
      const isCake = def.shape === 'cake'
      const isFluid = def.shape === 'fluid'
      const h = isSlab || isCake ? 0.5 : isFluid ? 0.85 : 1.0

      const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined)
      const topSpec = def.faces?.top || def.faces?.all || (defaultTex ? { texture: defaultTex } : {})
      const sideSpec = def.faces?.side || def.faces?.all || (defaultTex ? { texture: defaultTex } : {})
      const uvTop = this.atlas.getUV(topSpec.texture || defaultTex)
      const uvSide = this.atlas.getUV(sideSpec.texture || defaultTex)
      const sideV0 = isSlab && !isCake ? (uvSide.v0 + uvSide.v1) * 0.5 : uvSide.v0
      const sideV1 = uvSide.v1

      const topY = size * 0.5 + (isSlab || isCake ? r * 0.25 : 0)

      const t0x = cx,      t0y = topY - r
      const t1x = cx + dx, t1y = topY - dy
      const t2x = cx,      t2y = topY
      const t3x = cx - dx, t3y = topY - dy

      const hr = h * r
      const b1y = t1y + hr
      const b2y = t2y + hr
      const b3y = t3y + hr

      this.pushTexQuadScalar(tmp, t0x, t0y, t3x, t3y, t2x, t2y, t1x, t1y, uvTop.u0, uvTop.v0, uvTop.u1, uvTop.v1, 1.0)
      this.pushTexQuadScalar(tmp, t3x, t3y, t3x, b3y, t2x, b2y, t2x, t2y, uvSide.u0, sideV0, uvSide.u1, sideV1, 0.84)
      this.pushTexQuadScalar(tmp, t2x, t2y, t2x, b2y, t1x, b1y, t1x, t1y, uvSide.u0, sideV0, uvSide.u1, sideV1, 0.68)
    } else if (this.atlas) {
      const uv = this.atlas.getItemUV(item)
      const pad = size < 34 ? Math.max(2, Math.round(size * 0.14)) : 7
      const x0 = pad, y0 = pad, x1 = size - pad, y1 = size - pad
      this.pushTexQuadScalar(tmp, x0, y0, x0, y1, x1, y1, x1, y0, uv.u0, uv.v0, uv.u1, uv.v1, 1.0)
    }
    return new Float32Array(tmp)
  }

  drawItemIcon(texVerts, overlayVerts, stack, x, y, size) {
    if (!stack) return
    const item = stack.item

    if (this.atlas) {
      const key = `${item.id}_${size}`
      let cached = this._iconCache.get(key)
      if (!cached) {
        cached = this._buildIconData(item, size)
        this._iconCache.set(key, cached)
      }
      const iconVerts = cached?.entityTexture ? cached.verts : cached
      const entityTex = cached?.entityTexture || null
      const n = iconVerts ? iconVerts.length : 0
      if (n > 0) {
        if (entityTex && texVerts?.entityBuckets) {
          let batch = texVerts.entityBuckets.get(entityTex)
          if (!batch) {
            batch = new FloatBatch(1024)
            texVerts.entityBuckets.set(entityTex, batch)
          }
          batch.ensure(n)
          const d = batch.data
          let dst = batch.len
          for (let i = 0; i < n; i += 5) {
            d[dst++] = x + iconVerts[i]
            d[dst++] = y + iconVerts[i + 1]
            d[dst++] = iconVerts[i + 2]
            d[dst++] = iconVerts[i + 3]
            d[dst++] = iconVerts[i + 4]
          }
          batch.len = dst
        } else if (texVerts.data !== undefined) {
          texVerts.ensure(n)
          const d = texVerts.data
          let dst = texVerts.len
          for (let i = 0; i < n; i += 5) {
            d[dst++] = x + iconVerts[i]
            d[dst++] = y + iconVerts[i + 1]
            d[dst++] = iconVerts[i + 2]
            d[dst++] = iconVerts[i + 3]
            d[dst++] = iconVerts[i + 4]
          }
          texVerts.len = dst
        } else {
          for (let i = 0; i < n; i += 5) {
            texVerts.push(x + iconVerts[i], y + iconVerts[i + 1], iconVerts[i + 2], iconVerts[i + 3], iconVerts[i + 4])
          }
        }
      }
    }

    if (
      size >= 22 &&
      typeof stack.durability === 'number' &&
      typeof item?.maxDurability === 'number' &&
      item.maxDurability > 0 &&
      stack.durability < item.maxDurability
    ) {
      const frac = Math.max(0, Math.min(1, stack.durability / item.maxDurability))
      const barW = Math.max(8, size - 8)
      const barX = x + Math.floor((size - barW) / 2)
      const barY = y + size - 5
      this.pushRect(overlayVerts, barX, barY, barW, 3, 0.04, 0.04, 0.04, 0.94)
      const fillW = Math.max(1, Math.round(barW * frac))
      const dr = frac > 0.5 ? Math.min(1, (1 - frac) * 2) * 0.92 : 0.94
      const dg = frac > 0.5 ? 0.92 : Math.max(0.12, frac * 2 * 0.92)
      const db = 0.12
      this.pushRect(overlayVerts, barX, barY, fillW, 2, dr, dg, db, 1.0)
    }

    if (stack.count > 1) {
      const countStr = String(stack.count)
      if (size < 42) {
        const sc = countStr.length >= 3 ? 1.2 : 1.5
        const tw = countStr.length * 6 * sc
        this.pushText(overlayVerts, countStr, x + size - tw - 1, y + size - (sc < 1.5 ? 10 : 12), sc, 1, 1, 1)
      } else {
        const sc = countStr.length >= 3 ? 1.5 : 2
        const tw = countStr.length * 6 * sc
        this.pushText(overlayVerts, countStr, x + size - tw - 2, y + size - (sc < 2 ? 13 : 16), sc, 1, 1, 1)
      }
    }
  }

  shouldPreviewContainerStack(stack) {
    return Boolean(stack && isChestItem(stack.item) && (containerRetainsContents(stack.item) || hasChestContents(stack.contents)))
  }

  getChestPreviewSize(stack = null) {
    const slotCount = getContainerSlotCount(stack?.item)
    const cols = slotCount > 8 ? 9 : 4
    const rows = slotCount <= 4 ? 1 : Math.ceil(slotCount / cols)
    const cellSize = slotCount > 8 ? 30 : 36
    const cellGap = 4
    const pad = 8
    const headerH = 22
    const w = pad * 2 + cols * cellSize + (cols - 1) * cellGap
    const h = headerH + rows * cellSize + (rows - 1) * cellGap + pad
    return { w, h, cellSize, cellGap, pad, headerH, slotCount, cols, rows }
  }

  drawChestContentsPreview(bgVerts, texVerts, fgVerts, stack, x, y, title = null) {
    const { w, h, cellSize, cellGap, pad, headerH, slotCount, cols, rows } = this.getChestPreviewSize(stack)
    const contents = Array.isArray(stack?.contents) ? stack.contents : []
    const nonEmpty = hasChestContents(contents)
    const isAmmoBox = stack?.item?.id === 'ammo_box'
    const label = title || (isAmmoBox
      ? (nonEmpty ? t('form.ui.hud.ammo_box_contents') : t('form.ui.hud.ammo_box_empty'))
      : (nonEmpty ? t('form.ui.hud.chest_contents') : t('form.ui.hud.chest_empty')))

    this.pushRect(bgVerts, x, y, w, h, C_BG[0], C_BG[1], C_BG[2], 0.95)
    this.pushOutline(bgVerts, x, y, w, h, 2, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.95)
    this.pushRect(bgVerts, x + 2, y + 2, w - 4, 18, C_GREEN_DARK[0], C_GREEN_DARK[1], C_GREEN_DARK[2], 0.9)
    this.pushTextFit(bgVerts, label, x + pad, y + 6, w - pad * 2, 1.5, C_GREEN[0], C_GREEN[1], C_GREEN[2], 1.0, true, 1.0)

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const idx = row * cols + col
        if (idx >= slotCount) continue
        const sx = x + pad + col * (cellSize + cellGap)
        const sy = y + headerH + row * (cellSize + cellGap)
        const slotStack = contents[idx] || null
        this.pushRect(bgVerts, sx, sy, cellSize, cellSize, C_PANEL_IN[0], C_PANEL_IN[1], C_PANEL_IN[2], 0.95)
        this.pushOutline(bgVerts, sx, sy, cellSize, cellSize, 1, ...(slotStack ? C_GREEN : C_GREEN_DIM), 0.9)
        if (slotStack?.item) {
          this.drawItemIcon(texVerts, fgVerts, slotStack, sx, sy, cellSize)
        }
      }
    }
  }

  drawSlot(verts, texVerts, overlayVerts, x, y, size, stack, isSelected, hovered, placeholder = '') {
    const borderCol = isSelected || hovered ? C_GREEN : C_GREEN_DIM
    const borderSize = isSelected ? 3 : 2
    this.pushRect(verts, x - borderSize, y - borderSize, size + borderSize * 2, size + borderSize * 2, borderCol[0], borderCol[1], borderCol[2], 1.0)

    const bgCol = hovered ? C_GREEN_DARK : C_PANEL_IN
    this.pushRect(verts, x, y, size, size, bgCol[0], bgCol[1], bgCol[2], 0.92)

    if (stack) {
      this.drawItemIcon(texVerts, overlayVerts, stack, x, y, size)
      const hasCharge = typeof stack.item?.maxCharge === 'number' && stack.item.maxCharge > 0
      const hasAmmo = typeof stack.item?.maxAmmo === 'number' && stack.item.maxAmmo > 0
      if (hasCharge && hasAmmo) {
        const curCharge = typeof stack.charge === 'number' ? stack.charge : stack.item.maxCharge
        const cRatio = Math.max(0, Math.min(1, curCharge / stack.item.maxCharge))
        const barW = size - 8
        const bx = x + 4
        const cby = y + size - 6
        this.pushRect(overlayVerts, bx, cby, barW, 3, 0.02, 0.03, 0.02, 0.95)
        const cFillW = Math.round(barW * cRatio)
        if (cFillW > 0) {
          const cFillCol = cRatio > 0.4 ? C_GREEN : cRatio > 0.15 ? C_PACK_BRASS : C_WARN
          this.pushRect(overlayVerts, bx, cby, cFillW, 3, cFillCol[0], cFillCol[1], cFillCol[2], 0.98)
        }
        if (stack.active && curCharge > 0) {
          this.pushText(overlayVerts, t('form.ui.hud.slot_on'), x + size - 16, y + 4, 1, C_GREEN[0], C_GREEN[1], C_GREEN[2])
        }

        const curAmmo = typeof stack.ammo === 'number' ? Math.max(0, Math.min(stack.item.maxAmmo, stack.ammo)) : 0
        const aRatio = curAmmo / stack.item.maxAmmo
        const aby = y + size - 10
        this.pushRect(overlayVerts, bx, aby, barW, 3, 0.02, 0.03, 0.02, 0.95)
        const aFillW = Math.round(barW * aRatio)
        if (aFillW > 0) {
          const aFillCol = aRatio > 0.35 ? C_PACK_BRASS : C_WARN
          this.pushRect(overlayVerts, bx, aby, aFillW, 3, aFillCol[0], aFillCol[1], aFillCol[2], 0.98)
        }
        const ammoCol = curAmmo > 0 ? C_PACK_BRASS : C_WARN
        this.pushText(overlayVerts, String(curAmmo), x + size - (curAmmo >= 10 ? 18 : 11), y + size - 22, 1.2, ammoCol[0], ammoCol[1], ammoCol[2])
      } else if (hasCharge) {
        const curCharge = typeof stack.charge === 'number' ? stack.charge : stack.item.maxCharge
        const ratio = Math.max(0, Math.min(1, curCharge / stack.item.maxCharge))
        const barW = size - 8
        const bx = x + 4
        const by = y + size - 7
        this.pushRect(overlayVerts, bx, by, barW, 4, 0.02, 0.03, 0.02, 0.95)
        const fillW = Math.round(barW * ratio)
        if (fillW > 0) {
          const fillCol = ratio > 0.4 ? C_GREEN : ratio > 0.15 ? C_PACK_BRASS : C_WARN
          this.pushRect(overlayVerts, bx, by, fillW, 4, fillCol[0], fillCol[1], fillCol[2], 0.98)
        }
        if (stack.active && curCharge > 0) {
          this.pushText(overlayVerts, t('form.ui.hud.slot_on'), x + size - 16, y + 4, 1, C_GREEN[0], C_GREEN[1], C_GREEN[2])
        }
      } else if (hasAmmo) {
        const curAmmo = typeof stack.ammo === 'number' ? Math.max(0, Math.min(stack.item.maxAmmo, stack.ammo)) : 0
        const ratio = curAmmo / stack.item.maxAmmo
        const barW = size - 8
        const bx = x + 4
        const by = y + size - 7
        this.pushRect(overlayVerts, bx, by, barW, 4, 0.02, 0.03, 0.02, 0.95)
        const fillW = Math.round(barW * ratio)
        if (fillW > 0) {
          const fillCol = ratio > 0.35 ? C_PACK_BRASS : C_WARN
          this.pushRect(overlayVerts, bx, by, fillW, 4, fillCol[0], fillCol[1], fillCol[2], 0.98)
        }
        const ammoCol = curAmmo > 0 ? C_PACK_BRASS : C_WARN
        this.pushText(overlayVerts, String(curAmmo), x + size - (curAmmo >= 10 ? 18 : 11), y + size - 19, 1.2, ammoCol[0], ammoCol[1], ammoCol[2])
      } else if (stack.item?.id === 'floppy_disk') {
        const isDec = Boolean(stack.decrypted)
        const tag = isDec ? 'D' : 'E'
        const col = isDec ? C_GREEN : C_PACK_BRASS
        this.pushRect(overlayVerts, x + size - 14, y + 3, 11, 11, 0.01, 0.03, 0.02, 0.92)
        this.pushText(overlayVerts, tag, x + size - 11, y + 5, 1.0, col[0], col[1], col[2])
        if (typeof stack.diskId === 'number') {
          this.pushText(overlayVerts, `#${stack.diskId + 1}`, x + 3, y + 4, 1.0, col[0], col[1], col[2])
        }
      } else if (stack.item?.id === 'vhs_tape') {
        const isWatched = Boolean(stack.watched)
        const tag = isWatched ? 'L' : 'U'
        const col = isWatched ? C_GREEN : [0.95, 0.72, 0.22]
        this.pushRect(overlayVerts, x + size - 14, y + 3, 11, 11, 0.01, 0.03, 0.02, 0.92)
        this.pushText(overlayVerts, tag, x + size - 11, y + 5, 1.0, col[0], col[1], col[2])
        if (typeof stack.tapeId === 'number') {
          this.pushText(overlayVerts, `T${stack.tapeId + 1}`, x + 3, y + 4, 1.0, col[0], col[1], col[2])
        }
      }
    } else if (placeholder) {
      this.pushTextCenteredFit(overlayVerts, placeholder, x + size / 2, y + size / 2 - 5, size - 6, 1.5, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2], 1.0, true, 1.0)
    }
  }

  getStackDisplayName(stack) {
    if (!stack || !stack.item) return ''
    if (stack.item.id === 'journal') {
      return t('form.ui.hud.journal_num', { num: (stack.noteId ?? 0) + 1 })
    }
    if (stack.item.id === 'floppy_disk') {
      return formatFloppyLabel(stack, false)
    }
    if (stack.item.id === 'vhs_tape') {
      return formatVhsTapeLabel(stack, false)
    }
    return stack.item.name
  }

  drawStatBar(verts, x, y, w, h, ratio, label, fillCol, borderCol = C_GREEN_DIM) {
    const clamped = Math.max(0, Math.min(1, ratio))
    this.pushRect(verts, x, y, w, h, C_PANEL_IN[0], C_PANEL_IN[1], C_PANEL_IN[2], 0.90)
    this.pushOutline(verts, x, y, w, h, 2, borderCol[0], borderCol[1], borderCol[2], 1.0)
    const innerW = Math.floor((w - 4) * clamped)
    if (innerW > 0) {
      this.pushRect(verts, x + 2, y + 2, innerW, h - 4, fillCol[0], fillCol[1], fillCol[2], 0.88)
    }
    this.pushTextFit(verts, label, x + 6, y + 3, w - 12, 1.5, 1.0, 1.0, 1.0, 1.0, true, 1.0)
  }

  drawHudGaugeIcon(verts, cx, cy, iconType, col, pulse = 1.0, pxScale = 3) {
    const px = Math.max(2, Math.round(pxScale))
    const r = Math.min(1, col[0] * pulse)
    const g = Math.min(1, col[1] * pulse)
    const b = Math.min(1, col[2] * pulse)
    const a = col[3] ?? 1.0
    if (iconType === 'health') {
      const ox = Math.round(cx - px * 3.5)
      const oy = Math.round(cy - px * 3.0)
      this.pushRect(verts, ox + px * 1, oy + px * 0, px * 2, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 4, oy + px * 0, px * 2, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 0, oy + px * 1, px * 7, px * 2, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 3, px * 5, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 2, oy + px * 4, px * 3, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 3, oy + px * 5, px * 1, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 1, px * 1, px * 1, 1.0, 0.88, 0.90, 0.78 * a)
    } else if (iconType === 'armor') {
      const ox = Math.round(cx - px * 3.0)
      const oy = Math.round(cy - px * 3.0)
      this.pushRect(verts, ox + px * 0, oy + px * 0, px * 6, px * 3, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 3, px * 4, px * 2, r, g, b, a)
      this.pushRect(verts, ox + px * 2, oy + px * 5, px * 2, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 1, px * 1, px * 2, 0.90, 0.99, 1.0, 0.72 * a)
    } else if (iconType === 'stamina') {
      const ox = Math.round(cx - px * 2.5)
      const oy = Math.round(cy - px * 3.5)
      this.pushRect(verts, ox + px * 2, oy + px * 0, px * 2, px * 2, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 2, px * 2, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 0, oy + px * 3, px * 5, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 2, oy + px * 4, px * 2, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 5, px * 2, px * 2, r, g, b, a)
      this.pushRect(verts, ox + px * 2, oy + px * 3, px * 1, px * 1, 0.95, 1.0, 0.96, 0.65 * a)
    } else if (iconType === 'rest') {
      const ox = Math.round(cx - px * 3.0)
      const oy = Math.round(cy - px * 3.5)
      this.pushRect(verts, ox + px * 2, oy + px * 0, px * 3, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 1, px * 2, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 0, oy + px * 2, px * 2, px * 3, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 5, px * 2, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 2, oy + px * 6, px * 3, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 2, px * 1, px * 2, 0.94, 0.96, 1.0, 0.65 * a)
      this.pushRect(verts, ox + px * 5, oy + px * 2, px * 1, px * 1, 1.0, 0.96, 0.80, 0.92 * a)
    } else if (iconType === 'oxygen') {
      const ox = Math.round(cx - px * 2.5)
      const oy = Math.round(cy - px * 3.5)
      this.pushRect(verts, ox + px * 2, oy + px * 0, px * 1, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 1, px * 3, px * 2, r, g, b, a)
      this.pushRect(verts, ox + px * 0, oy + px * 3, px * 5, px * 3, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 6, px * 3, px * 1, r, g, b, a)
      this.pushRect(verts, ox + px * 1, oy + px * 3, px * 1, px * 2, 0.90, 0.99, 1.0, 0.78 * a)
    }
  }

  drawCircularStatGauge(verts, cx, cy, rOuter, ratio, fillCol, iconType, iconCol, valueText = '', pulse = 1.0, maxCapRatio = 1.0) {
    const gcx = Math.round(cx)
    const gcy = Math.round(cy)
    const r = Math.max(0, Math.min(1, ratio))
    const cap = Math.max(0, Math.min(1, maxCapRatio))
    const ringThick = Math.max(8, Math.round(rOuter * 0.36))
    const rInner = Math.max(10, rOuter - ringThick)

    // Mario 64 style chunky dark bezel disc & rim
    this.pushDisc(verts, gcx, gcy, rOuter + 4, 48, 0.02, 0.03, 0.04, 0.92)
    this.pushRing(verts, gcx, gcy, rOuter + 1.5, rOuter + 4.0, 48, 0.28, 0.35, 0.40, 0.95)
    // Recessed circular track
    this.pushRing(verts, gcx, gcy, rInner, rOuter, 48, 0.08, 0.10, 0.15, 0.96)

    const startRad = -Math.PI * 0.5
    if (cap < 0.995) {
      const capRad = startRad + Math.PI * 2 * cap
      const fullRad = startRad + Math.PI * 2
      const blockedSegs = Math.max(4, Math.round(48 * (1 - cap)))
      this.pushRing(verts, gcx, gcy, rInner, rOuter, blockedSegs, 0.22, 0.07, 0.09, 0.88, capRad, fullRad)
    }

    if (r > 0.004) {
      const endRad = startRad + Math.PI * 2 * r
      const segs = Math.max(6, Math.round(48 * r))
      const fr = Math.min(1, fillCol[0] * pulse)
      const fg = Math.min(1, fillCol[1] * pulse)
      const fb = Math.min(1, fillCol[2] * pulse)
      this.pushRing(verts, gcx, gcy, rInner, rOuter, segs, fr, fg, fb, 0.98, startRad, endRad)
      this.pushRing(
        verts,
        gcx,
        gcy,
        rInner + 1.0,
        rInner + Math.max(2.5, Math.round(ringThick * 0.32)),
        segs,
        Math.min(1, fr * 0.60 + 0.40),
        Math.min(1, fg * 0.60 + 0.40),
        Math.min(1, fb * 0.60 + 0.40),
        0.58,
        startRad,
        endRad
      )
    }

    // 8 radial Mario-64 power-meter wedge dividers
    for (let k = 0; k < 8; k++) {
      const ang = -Math.PI * 0.5 + k * (Math.PI * 0.25)
      const ca = Math.cos(ang)
      const sa = Math.sin(ang)
      this.pushLineQuad(
        verts,
        gcx + ca * (rInner - 0.5),
        gcy + sa * (rInner - 0.5),
        gcx + ca * (rOuter + 0.5),
        gcy + sa * (rOuter + 0.5),
        2.0,
        0.02,
        0.03,
        0.04,
        0.92
      )
    }

    if (cap > 0.02 && cap < 0.995) {
      const capAng = startRad + Math.PI * 2 * cap
      const cca = Math.cos(capAng)
      const csa = Math.sin(capAng)
      this.pushLineQuad(
        verts,
        gcx + cca * (rInner - 1),
        gcy + csa * (rInner - 1),
        gcx + cca * (rOuter + 1.5),
        gcy + csa * (rOuter + 1.5),
        2.4,
        0.98,
        0.26,
        0.28,
        0.96
      )
    }

    // Center badge disc & icon
    this.pushDisc(verts, gcx, gcy, rInner - 1.5, 36, 0.04, 0.05, 0.08, 0.98)
    this.pushRing(verts, gcx, gcy, rInner - 2.4, rInner - 0.6, 36, 0.18, 0.22, 0.27, 0.95)
    const iconPx = rOuter >= 25 ? 3 : 2
    this.drawHudGaugeIcon(verts, gcx, gcy, iconType, iconCol, pulse, iconPx)

    if (valueText) {
      const textScale = rOuter >= 25 ? 1.4 : 1.15
      const tw = Math.ceil(this.measureText(valueText, textScale))
      const th = Math.ceil(7 * textScale)
      const tx = Math.round(gcx - rOuter - 10 - tw)
      const ty = Math.round(gcy - th * 0.5)
      this.pushRect(verts, tx - 5, ty - 3, tw + 10, th + 6, 0.02, 0.03, 0.05, 0.80)
      this.pushOutline(verts, tx - 5, ty - 3, tw + 10, th + 6, 1, 0.20, 0.25, 0.30, 0.85)
      this.pushText(verts, valueText, tx, ty, textScale, fillCol[0], fillCol[1], fillCol[2], 0.98)
    }
  }

  renderHotbarAndStats(verts, texVerts, overlayVerts, width, height, mode, state) {
    const hudOverride = ModAPI.getHudOverride()
    if (hudOverride) {
      const handled = hudOverride({
        ui: this,
        verts,
        texVerts,
        overlayVerts,
        cursorTexVerts: this._cursorTexVerts,
        cursorOverlayVerts: this._cursorOverlayVerts,
        width,
        height,
        mode,
        state,
      })
      if (handled !== false) return null
    }
    const inventory = state.inventory
    const cx = Math.floor(width / 2)
    const hotbarCount = typeof inventory.getHotbarCount === 'function' ? inventory.getHotbarCount() : 9
    const touchUiMetrics = state.showTouchHud && state.touchLayout?.hotbarMetricsUi?.count === hotbarCount
      ? state.touchLayout.hotbarMetricsUi
      : null
    const dock = touchUiMetrics || computeVanillaHotbarMetrics(width, height, hotbarCount, Boolean(state.showTouchHud))

    const passiveDefense = Array.isArray(state.unlockedPerks) && state.unlockedPerks.includes('natural_armor') ? 2 : 0
    const defense = Math.min(20, inventory.getTotalDefense() + passiveDefense)

    if (state.isCreative) {
      const flyKey = this.getKeyLabel(state, 'fly')
      const flyState = state.flyMode ? t('form.ui.common.on') : t('form.ui.common.off')
      const flyLabel = t('form.ui.hud.creative_fly', { state: flyState, key: flyKey })
      const flyAnchorY = Math.max(16, dock.bounds.y - 22)
      this.pushTextFit(verts, flyLabel, dock.bounds.x, flyAnchorY, Math.max(260, dock.bounds.w), 1.6, C_GREEN[0], C_GREEN[1], C_GREEN[2], 1.0, true, 1.1)
    } else if (mode === 'play') {
      const nowSec = Number.isFinite(state.time) ? state.time : 0
      const hp = Math.ceil(state.health ?? 20)
      const maxHp = state.maxHealth ?? 20
      const hpRatio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)))
      const hpCol = hp <= Math.max(5, maxHp * 0.25)
        ? [0.98, 0.24, 0.24]
        : hp <= maxHp * 0.5
          ? [0.98, 0.76, 0.18]
          : [0.22, 0.94, 0.42]
      const hpPulse = hpRatio <= 0.25 ? (0.86 + 0.14 * Math.sin(nowSec * 9.0)) : 1.0

      const armorRatio = Math.max(0, Math.min(1, defense / 20))
      const armorCol = defense > 0 ? [0.38, 0.84, 0.98] : [0.36, 0.44, 0.50]

      const stm = Math.round(state.stamina ?? 100)
      const maxStm = state.maxStamina ?? 100
      const stmRatio = Math.max(0, Math.min(1, stm / Math.max(1, maxStm)))
      const hasInfStm = Boolean(state.hasInfiniteStamina)
      const stmCapVal = hasInfStm ? maxStm : (state.staminaRegenCap ?? maxStm)
      const stmCapRatio = Math.max(0, Math.min(1, stmCapVal / Math.max(1, maxStm)))
      const stmCol = hasInfStm
        ? [0.26, 0.98, 0.52]
        : state.sprintExhausted || stmCapRatio <= 0.01
          ? [0.92, 0.56, 0.16]
          : stmRatio <= 0.25
            ? [0.96, 0.72, 0.18]
            : [0.18, 0.88, 0.78]

      const restVal = Math.round(state.rest ?? 100)
      const maxRest = state.maxRest ?? 100
      const restRatio = Math.max(0, Math.min(1, restVal / Math.max(1, maxRest)))
      const hasCrash = Array.isArray(state.effects) && state.effects.some((e) => e.id === 'crash')
      const restCol = restVal < 30
        ? [0.96, 0.26, 0.34]
        : hasCrash
          ? [0.76, 0.42, 0.98]
          : restVal < 70
            ? [0.96, 0.72, 0.24]
            : [0.56, 0.68, 1.0]
      const restPulse = restVal < 30 ? (0.84 + 0.16 * Math.sin(nowSec * 5.2)) : 1.0

      const oxyMax = Math.max(1, state.maxOxygen ?? 15)
      const oxyVal = Math.max(0, Math.min(oxyMax, state.oxygen ?? oxyMax))
      const oxyCeil = Math.ceil(oxyVal)
      const oxyRatio = Math.max(0, Math.min(1, oxyVal / oxyMax))
      const showOxygenGauge = Boolean(state.isUnderwater || oxyVal < oxyMax - 0.05)
      const oxyCol = oxyVal <= 0
        ? [0.98, 0.24, 0.24]
        : oxyRatio <= 0.34
          ? [0.98, 0.68, 0.18]
          : [0.22, 0.88, 0.98]
      const oxyPulse = oxyRatio <= 0.25 ? (0.82 + 0.18 * Math.sin(nowSec * 10.0)) : 1.0

      const effectsCount = Array.isArray(state.effects) ? Math.min(4, state.effects.length) : 0
      const bannerH = this.getAchievementBannerHeight(width, state.achievementBanner)
      const topOccupied = (bannerH > 0 ? 18 + bannerH + 10 : 18) + effectsCount * 42 + 14
      let bottomLimit = height - 92
      if (state.showTouchHud && Array.isArray(state.touchLayout?.controls)) {
        for (let i = 0; i < state.touchLayout.controls.length; i++) {
          const ctrl = state.touchLayout.controls[i]
          if (ctrl && ctrl.x > width * 0.52 && Number.isFinite(ctrl.y)) {
            bottomLimit = Math.min(bottomLimit, ctrl.y - 14)
          }
        }
      }
      const gaugeCount = showOxygenGauge ? 5 : 4
      const availH = Math.max(196, bottomLimit - topOccupied)
      const gaugeGap = availH >= 320 ? 12 : availH >= 250 ? 9 : 7
      const gaugeOuterR = Math.max(17, Math.min(28, Math.floor((availH - (gaugeCount - 1) * gaugeGap - 8) / (gaugeCount * 2))))
      const totalStackH = gaugeCount * (gaugeOuterR * 2) + (gaugeCount - 1) * gaugeGap
      const gaugeCx = Math.round(width - 18 - gaugeOuterR - 4)
      const minStartCy = topOccupied + gaugeOuterR + 4
      const maxStartCy = Math.max(minStartCy, bottomLimit - totalStackH + gaugeOuterR)
      const desiredCenterCy = Math.round(height * 0.5 - totalStackH * 0.5 + gaugeOuterR)
      const startCy = Math.max(minStartCy, Math.min(maxStartCy, desiredCenterCy))
      const stepY = gaugeOuterR * 2 + gaugeGap

      this.drawCircularStatGauge(verts, gaugeCx, startCy, gaugeOuterR, hpRatio, hpCol, 'health', [0.98, 0.28, 0.34], `${hp}`, hpPulse)
      this.drawCircularStatGauge(verts, gaugeCx, startCy + stepY, gaugeOuterR, armorRatio, armorCol, 'armor', armorCol, `${defense}`)
      this.drawCircularStatGauge(verts, gaugeCx, startCy + stepY * 2, gaugeOuterR, stmRatio, stmCol, 'stamina', stmCol, hasInfStm ? 'INF' : `${stm}`, 1.0, stmCapRatio)
      this.drawCircularStatGauge(verts, gaugeCx, startCy + stepY * 3, gaugeOuterR, restRatio, restCol, 'rest', restCol, `${restVal}%`, restPulse)
      if (showOxygenGauge) {
        this.drawCircularStatGauge(verts, gaugeCx, startCy + stepY * 4, gaugeOuterR, oxyRatio, oxyCol, 'oxygen', oxyCol, `${oxyCeil}S`, oxyPulse)
      }
    }

    const activeStack = inventory.getSelectedSlot()
    const isCtrlSelected = inventory.selectedHotbar === 9
    let activeNameLabel = 'EMPTY'
    let activeLabelCol = C_GREEN_DIM
    if (activeStack) {
      activeNameLabel = this.getStackDisplayName(activeStack)
      activeLabelCol = C_GREEN
      const hasCharge = typeof activeStack.item.maxCharge === 'number' && activeStack.item.maxCharge > 0
      const hasAmmo = typeof activeStack.item.maxAmmo === 'number' && activeStack.item.maxAmmo > 0
      if (hasCharge && hasAmmo) {
        const curAmmo = Math.max(0, Math.min(activeStack.item.maxAmmo, activeStack.ammo ?? 0))
        const pct = Math.round(((activeStack.charge ?? 0) / activeStack.item.maxCharge) * 100)
        if (state.isReloadingPistol) {
          activeNameLabel = `${t('form.ui.hud.ammo_reloading', { name: activeNameLabel })} [${pct <= 0 ? 'DEAD' : activeStack.active ? `ON ${pct}%` : `${pct}%`}]`
          activeLabelCol = C_PACK_BRASS
        } else if (pct <= 0) {
          activeNameLabel = t('form.ui.hud.ammo_light_dead', { name: activeNameLabel, ammo: curAmmo, max: activeStack.item.maxAmmo })
          activeLabelCol = curAmmo <= 0 ? C_WARN : C_PACK_BRASS
        } else if (activeStack.active) {
          activeNameLabel = t('form.ui.hud.ammo_light_on', { name: activeNameLabel, ammo: curAmmo, max: activeStack.item.maxAmmo, pct })
          activeLabelCol = curAmmo <= 0 ? C_WARN : C_GREEN
        } else {
          activeNameLabel = t('form.ui.hud.ammo_light_pct', { name: activeNameLabel, ammo: curAmmo, max: activeStack.item.maxAmmo, pct })
          activeLabelCol = curAmmo <= 0 ? C_WARN : C_GREEN
        }
      } else if (hasCharge) {
        const pct = Math.round(((activeStack.charge ?? 0) / activeStack.item.maxCharge) * 100)
        activeNameLabel = pct <= 0
          ? t('form.ui.hud.charge_dead', { name: activeNameLabel })
          : activeStack.active
            ? t('form.ui.hud.charge_on', { name: activeNameLabel, pct })
            : t('form.ui.hud.charge_pct', { name: activeNameLabel, pct })
      } else if (hasAmmo) {
        const curAmmo = Math.max(0, Math.min(activeStack.item.maxAmmo, activeStack.ammo ?? 0))
        if (state.isReloadingPistol) {
          activeNameLabel = t('form.ui.hud.ammo_reloading', { name: activeNameLabel })
          activeLabelCol = C_PACK_BRASS
        } else if (curAmmo <= 0) {
          activeNameLabel = t('form.ui.hud.ammo_empty', { name: activeNameLabel, max: activeStack.item.maxAmmo })
          activeLabelCol = C_WARN
        } else {
          activeNameLabel = t('form.ui.hud.ammo_count', { name: activeNameLabel, ammo: curAmmo, max: activeStack.item.maxAmmo })
        }
      }

      if (mode === 'play' && this.shouldPreviewContainerStack(activeStack)) {
        const { w: previewW, h: previewH } = this.getChestPreviewSize(activeStack)
        const winX = Math.max(16, Math.min(width - previewW - 14, dock.railX + 10))
        const previewBaseY = state.isCreative ? (dock.bounds.y - 28) : dock.bounds.y
        const winY = Math.max(16, previewBaseY - 12 - previewH)
        const isAmmoBox = activeStack.item?.id === 'ammo_box'
        const nonEmpty = hasChestContents(activeStack.contents)
        const title = isAmmoBox
          ? (nonEmpty ? t('form.ui.hud.ammo_box_contents') : t('form.ui.hud.ammo_box_empty'))
          : (nonEmpty ? t('form.ui.hud.chest_contents') : t('form.ui.hud.chest_empty'))
        this.drawChestContentsPreview(verts, texVerts, overlayVerts, activeStack, winX, winY, title)
      }
    }

    const promptAnchorY = Math.min(height - 92, dock.bounds.y - 36)
    if (mode === 'play' && state.lyingInBed) {
      const jumpKey = this.getKeyLabel(state, 'jump')
      const promptKey = state.inDream
        ? t('form.ui.hud.bed_waking')
        : state.bedDrowsiness > 0.08
          ? t('form.ui.hud.bed_sleepy', { key: jumpKey })
          : t('form.ui.hud.bed_prompt', { key: jumpKey })
      this.pushTextCenteredFit(
        verts,
        promptKey,
        cx,
        promptAnchorY,
        Math.max(260, width - 36),
        1.5,
        ...(state.bedDrowsiness > 0.08 || state.inDream ? [0.76, 0.56, 0.98] : C_GREEN),
        1.0,
        true,
        1.0
      )
    } else if (mode === 'play' && state.sittingInChair) {
      const jumpKey = this.getKeyLabel(state, 'jump')
      this.pushTextCenteredFit(
        verts,
        t('form.ui.hud.chair_prompt', { key: jumpKey }),
        cx,
        promptAnchorY,
        Math.max(260, width - 36),
        1.5,
        ...C_GREEN,
        1.0,
        true,
        1.0
      )
    }

    // Active Status Effects readout (top-right stack, offset below any achievement banner)
    if (mode === 'play' && Array.isArray(state.effects) && state.effects.length > 0) {
      const cardW = 220
      const cardH = 34
      const rx = width - cardW - 18
      const bannerH = this.getAchievementBannerHeight(width, state.achievementBanner)
      const startY = bannerH > 0 ? 18 + bannerH + 10 : 18
      for (let ei = 0; ei < state.effects.length; ei++) {
        const eff = state.effects[ei]
        const ry = startY + ei * (cardH + 8)
        if (ry + cardH > height - 90) break
        const col = eff.negative ? C_WARN : (eff.color || C_GREEN)
        const rem = Number.isFinite(eff.remaining) ? eff.remaining : (Number(eff.duration) || 0)
        const total = Number.isFinite(eff.maxDuration) && eff.maxDuration > 0
          ? eff.maxDuration
          : (Number.isFinite(eff.duration) && eff.duration > 0 ? eff.duration : rem)
        const secs = Math.max(0, Math.ceil(rem))
        const mm = String(Math.floor(secs / 60)).padStart(2, '0')
        const ss = String(secs % 60).padStart(2, '0')
        this.pushRect(verts, rx, ry, cardW, cardH, C_PANEL[0], C_PANEL[1], C_PANEL[2], 0.92)
        this.pushOutline(verts, rx, ry, cardW, cardH, 2, col[0], col[1], col[2], 0.95)
        const effFit = this.fitTextAndTruncate(eff.name || eff.id, cardW - 68, 1.5, 1.0)
        this.pushText(verts, effFit.text, rx + 8, ry + 7, effFit.scale, col[0], col[1], col[2])
        this.pushText(verts, `${mm}:${ss}`, rx + cardW - 52, ry + 7, 1.5, 1, 1, 1)
        const ratio = total > 0 ? Math.max(0, Math.min(1, rem / total)) : 1
        this.pushRect(verts, rx + 6, ry + cardH - 7, Math.floor((cardW - 12) * ratio), 3, col[0], col[1], col[2], 0.95)
      }
    }

    const drawWaypointBeacon = (wp, label, beaconCol, bgCol) => {
      if (!wp?.active) return
      const s = this.uiScale || 1
      const mx = Math.round(Math.max(54, Math.min(width - 54, wp.sx / s)))
      const my = Math.round(Math.max(54, Math.min(height - 96, wp.sy / s)))
      this.pushRect(overlayVerts, mx - 10, my - 10, 20, 20, ...bgCol)
      this.pushOutline(overlayVerts, mx - 10, my - 10, 20, 20, 2, ...beaconCol, 0.98)
      this.pushRect(overlayVerts, mx - 3, my - 3, 6, 6, ...beaconCol, 1.0)
      if (!wp.onScreen && typeof wp.angle === 'number') {
        const ax = mx + Math.cos(wp.angle) * 18
        const ay = my + Math.sin(wp.angle) * 18
        this.pushLineQuad(overlayVerts, mx + Math.cos(wp.angle) * 10, my + Math.sin(wp.angle) * 10, ax, ay, 3, ...beaconCol, 0.95)
      }
      this.pushTextCenteredFit(overlayVerts, label, mx, my + 14, 108, 1.5, ...beaconCol, 1.0, true, 1.0)
      this.pushTextCenteredFit(overlayVerts, t('form.ui.hud.waypoint_dist', { dist: Math.round(wp.dist || 0) }), mx, my + 27, 92, 1.5, 0.96, 0.98, 1.0, 1.0, true, 1.0)
    }

    // HUD Beacon Waypoints (per-player: crimson last death, violet dream castle bed, orange floppy console, cyan control panel)
    if (mode === 'play') {
      drawWaypointBeacon(
        state.lastDeathWaypoint,
        t(state.lastDeathWaypoint?.viaElevator ? 'form.ui.hud.waypoint_last_death_elev' : 'form.ui.hud.waypoint_last_death'),
        [0.96, 0.24, 0.28],
        [0.06, 0.01, 0.02, 0.84]
      )
      drawWaypointBeacon(state.dreamBedWaypoint, t('form.ui.hud.waypoint_dream_bed'), [0.78, 0.48, 0.98], [0.04, 0.01, 0.06, 0.86])
      if (state.prologueWaypoint) {
        const pwLabel = state.prologueWaypoint.labelKey ? t(state.prologueWaypoint.labelKey) : (state.prologueWaypoint.label || 'LAB')
        const pwColor = Array.isArray(state.prologueWaypoint.color) ? state.prologueWaypoint.color : [0.98, 0.72, 0.24]
        drawWaypointBeacon(state.prologueWaypoint, pwLabel, pwColor, [0.05, 0.03, 0.02, 0.86])
      }
      drawWaypointBeacon(state.floppyConsoleWaypoint, t('form.ui.hud.waypoint_floppy_disk'), [0.98, 0.56, 0.14], [0.06, 0.03, 0.01, 0.84])
      drawWaypointBeacon(state.controlPanelWaypoint, t('form.ui.hud.waypoint_ctrl_panel'), [0.22, 0.94, 0.90], [0.01, 0.04, 0.05, 0.82])
      drawWaypointBeacon(state.powerRoomWaypoint, t('form.ui.hud.waypoint_power_room'), [0.24, 0.96, 0.36], [0.01, 0.05, 0.02, 0.86])
      drawWaypointBeacon(state.securityRoomWaypoint, t('form.ui.hud.waypoint_security_room'), [0.95, 0.72, 0.22], [0.06, 0.04, 0.01, 0.86])
      drawWaypointBeacon(state.overrideRoomWaypoint, t('form.ui.hud.waypoint_override_room'), [0.98, 0.24, 0.22], [0.08, 0.01, 0.01, 0.88])
      drawWaypointBeacon(state.returnElevatorWaypoint, t('form.ui.hud.waypoint_elevator'), [0.95, 0.72, 0.22], [0.06, 0.04, 0.01, 0.86])
      drawWaypointBeacon(state.runWaypoint, t('form.ui.hud.waypoint_run'), [1.0, 0.22, 0.24], [0.08, 0.01, 0.01, 0.88])
      drawWaypointBeacon(state.hellEscapeWaypoint, t('form.ui.hud.waypoint_escape'), [0.98, 0.98, 1.0], [0.06, 0.06, 0.08, 0.88])
      drawWaypointBeacon(state.followerWaypoint, t('form.ui.hud.waypoint_follower'), [0.38, 0.78, 1.0], [0.01, 0.04, 0.07, 0.86])
    }

    // Option C: Split Loadout Medallion — circular active slot + carousel-wrapped shroudOS bay rail
    const { medCx, medCy, medR, railX, dockY, railW, dockH, headerH, cellsX, cellsY, cellW, cellH, slots } = dock
    const railCount = Math.max(0, Math.min(slots.length, hotbarCount - 1))
    const selectedIdx = Math.max(0, Math.min(hotbarCount - 1, inventory.selectedHotbar ?? 0))
    const ctrlAccent = [0.28, 0.96, 0.88]

    // Carousel slide & medallion pop animation state (frame-rate independent exponential decay)
    const animNow = Number.isFinite(state.time) ? state.time : (performance.now() * 0.001)
    const animDt = this._hotbarLastTime === null
      ? 0
      : Math.max(0, Math.min(0.08, animNow - this._hotbarLastTime))
    this._hotbarLastTime = animNow
    if (this._hotbarLastCount !== hotbarCount || this._hotbarLastSel < 0) {
      this._hotbarLastSel = selectedIdx
      this._hotbarLastCount = hotbarCount
      this._hotbarSlideOffset = 0
      this._hotbarMedPop = 0
    } else if (this._hotbarLastSel !== selectedIdx) {
      let delta = selectedIdx - this._hotbarLastSel
      const half = hotbarCount * 0.5
      if (delta > half) delta -= hotbarCount
      else if (delta < -half) delta += hotbarCount
      this._hotbarSlideOffset = Math.max(-2.2, Math.min(2.2, this._hotbarSlideOffset + delta))
      this._hotbarMedPop = 1.0
      this._hotbarLastSel = selectedIdx
    }
    if (animDt > 0) {
      this._hotbarSlideOffset *= Math.exp(-16 * animDt)
      if (Math.abs(this._hotbarSlideOffset) < 0.008) this._hotbarSlideOffset = 0
      this._hotbarMedPop *= Math.exp(-14 * animDt)
      if (this._hotbarMedPop < 0.01) this._hotbarMedPop = 0
    }
    const slideOffset = this._hotbarSlideOffset
    const medPop = this._hotbarMedPop

    // 1. Unified dark shroudOS dock housing behind the right half of the medallion
    this.pushRect(verts, railX, dockY, railW, dockH, 0.015, 0.032, 0.022, 0.90)
    this.pushOutline(verts, railX, dockY, railW, dockH, 1, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2], 0.95)
    // Header strip & technical separator line
    this.pushRect(verts, railX + 1, dockY + 1, railW - 2, headerH - 1, 0.02, 0.055, 0.03, 0.92)
    this.pushRect(verts, cellsX, dockY + headerH, railW - (cellsX - railX) - 6, 1, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2], 0.78)
    // Crisp CRT corner bracket ticks on the right corners of the rail
    this.pushRect(verts, railX + railW - 9, dockY, 9, 2, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.95)
    this.pushRect(verts, railX + railW - 2, dockY, 2, 9, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.95)
    this.pushRect(verts, railX + railW - 9, dockY + dockH - 2, 9, 2, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.95)
    this.pushRect(verts, railX + railW - 2, dockY + dockH - 9, 2, 9, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.95)

    // Header text: active item readout on left, shroudOS tag on right
    const brandTag = 'shroudOS'
    const brandScale = dock.isTouchHud ? 1.0 : 1.15
    const brandW = Math.ceil(this.measureText(brandTag, brandScale))
    const brandX = railX + railW - 10 - brandW
    const headerTextY = dockY + Math.floor((headerH - 7 * 1.25) * 0.5)
    this.pushText(verts, brandTag, brandX, dockY + Math.floor((headerH - 7 * brandScale) * 0.5), brandScale, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2], 0.92)
    const headerNameX = medCx + medR + 10
    const maxHeaderW = Math.max(80, brandX - headerNameX - 10)
    if (activeStack) {
      this.pushTextFit(verts, activeNameLabel, headerNameX, headerTextY, maxHeaderW, 1.35, activeLabelCol[0], activeLabelCol[1], activeLabelCol[2], 1.0, true, 1.0)
    } else {
      const slotTag = isCtrlSelected ? '0' : String(selectedIdx + 1)
      this.pushTextFit(verts, t('form.ui.hud.bay_slot', { slot: slotTag }, `BAY ${slotTag}`), headerNameX, headerTextY, maxHeaderW, 1.25, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2], 0.85, true, 1.0)
    }

    // 2. Chunky N64-style beveled circular Medallion (IS the active slot)
    const medRingThick = Math.max(6, Math.round(medR * 0.21))
    const medInnerR = Math.max(14, medR - medRingThick)
    let ringFillCol = activeStack ? C_GREEN : C_GREEN_DIM
    let arcRatio = 0
    let arcCol = C_GREEN
    if (isCtrlSelected) {
      ringFillCol = ctrlAccent
    } else if (state.isReloadingPistol) {
      ringFillCol = C_PACK_BRASS
      arcRatio = Math.max(0.05, Math.min(1, state.reloadProgress ?? 0))
      arcCol = C_PACK_BRASS
    } else if (activeStack) {
      const hasCharge = typeof activeStack.item?.maxCharge === 'number' && activeStack.item.maxCharge > 0
      const hasAmmo = typeof activeStack.item?.maxAmmo === 'number' && activeStack.item.maxAmmo > 0
      if (hasAmmo) {
        const curAmmo = Math.max(0, Math.min(activeStack.item.maxAmmo, activeStack.ammo ?? 0))
        arcRatio = curAmmo / activeStack.item.maxAmmo
        arcCol = arcRatio > 0.35 ? C_PACK_BRASS : C_WARN
        ringFillCol = curAmmo > 0 ? C_GREEN : C_WARN
      } else if (hasCharge) {
        const curCharge = typeof activeStack.charge === 'number' ? activeStack.charge : activeStack.item.maxCharge
        arcRatio = Math.max(0, Math.min(1, curCharge / activeStack.item.maxCharge))
        arcCol = arcRatio > 0.4 ? C_GREEN : arcRatio > 0.15 ? C_PACK_BRASS : C_WARN
        ringFillCol = arcCol
      }
    }

    const medHovered = mode === 'inventory' && ((this.mouseX - medCx) * (this.mouseX - medCx) + (this.mouseY - medCy) * (this.mouseY - medCy)) <= (medR + 4) * (medR + 4)
    let hoveredHotbarChest = medHovered && this.shouldPreviewContainerStack(activeStack) ? activeStack : null

    this.pushDisc(verts, medCx, medCy, medR + 4, 48, 0.015, 0.025, 0.02, 0.96)
    this.pushRing(verts, medCx, medCy, medR + 1.5, medR + 4.0, 48, 0.24, 0.32, 0.28, 0.96)
    this.pushRing(verts, medCx, medCy, medInnerR, medR, 48, 0.04, 0.08, 0.05, 0.98)
    // Primary glowing selection/status ring (subtle pulse on slot cycle)
    const ringAlpha = Math.min(1, (activeStack ? 0.85 : 0.45) + medPop * 0.22 + (medHovered ? 0.12 : 0))
    this.pushRing(verts, medCx, medCy, medInnerR + 1.5, medR - 1.5, 48, ringFillCol[0], ringFillCol[1], ringFillCol[2], ringAlpha)
    // Optional ammo/charge/reload arc inside the ring
    if (arcRatio > 0.01) {
      const startRad = -Math.PI * 0.5
      const endRad = startRad + Math.PI * 2 * arcRatio
      this.pushRing(verts, medCx, medCy, medInnerR + 0.5, medR - 0.5, Math.max(6, Math.round(48 * arcRatio)), arcCol[0], arcCol[1], arcCol[2], 0.98, startRad, endRad)
    }
    this.pushDisc(verts, medCx, medCy, medInnerR - 1.0, 40, 0.02, 0.04, 0.028, 0.98)
    this.pushRing(verts, medCx, medCy, medInnerR - 2.2, medInnerR - 0.6, 40, 0.12, 0.28, 0.16, 0.92)

    const medNudgeX = Math.max(-10, Math.min(10, Math.round(slideOffset * 5)))
    const activeSlotKey = isCtrlSelected ? '0' : String(selectedIdx + 1)
    if (activeStack) {
      const baseMedIconSz = Math.max(26, Math.round(medInnerR * 1.48))
      const medIconSz = Math.round(baseMedIconSz * (1 + medPop * 0.14))
      const mix = Math.round(medCx - medIconSz * 0.5 + medNudgeX)
      const miy = Math.round(medCy - medIconSz * 0.5)
      this.drawItemIcon(texVerts, overlayVerts, activeStack, mix, miy, medIconSz)
      if (activeStack.active && typeof activeStack.item?.maxCharge === 'number' && (activeStack.charge ?? 0) > 0) {
        this.pushText(overlayVerts, t('form.ui.hud.slot_on'), medCx - 8, medCy - medInnerR + 5, 1.0, C_GREEN[0], C_GREEN[1], C_GREEN[2])
      }
      if (typeof activeStack.item?.maxAmmo === 'number' && activeStack.item.maxAmmo > 0) {
        const curAmmo = Math.max(0, Math.min(activeStack.item.maxAmmo, activeStack.ammo ?? 0))
        const badgeCol = curAmmo > 0 ? C_PACK_BRASS : C_WARN
        const bx = Math.round(medCx + medR * 0.56)
        const by = Math.round(medCy - medR * 0.88)
        const bText = String(curAmmo)
        const bw = Math.max(18, bText.length * 7 + 8)
        this.pushRect(overlayVerts, bx, by, bw, 14, 0.02, 0.03, 0.02, 0.94)
        this.pushOutline(overlayVerts, bx, by, bw, 14, 1, badgeCol[0], badgeCol[1], badgeCol[2], 0.95)
        this.pushTextCentered(overlayVerts, bText, bx + bw * 0.5, by + 3, 1.15, badgeCol[0], badgeCol[1], badgeCol[2])
      }
    } else {
      this.pushTextCentered(overlayVerts, activeSlotKey, medCx + medNudgeX, medCy - 6, 1.8, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2])
    }

    // Small active slot key badge anchored on the bottom-left rim of the medallion
    {
      const keyBadgeCol = isCtrlSelected ? ctrlAccent : C_GREEN
      const kbw = 16
      const kbh = 14
      const kbx = Math.round(medCx - medR * 0.82 - 4)
      const kby = Math.round(medCy + medR * 0.56 - 2)
      this.pushRect(overlayVerts, kbx, kby, kbw, kbh, 0.015, 0.035, 0.022, 0.96)
      this.pushOutline(overlayVerts, kbx, kby, kbw, kbh, 1, keyBadgeCol[0], keyBadgeCol[1], keyBadgeCol[2], 0.95)
      this.pushTextCentered(overlayVerts, activeSlotKey, kbx + kbw * 0.5, kby + 3, 1.05, keyBadgeCol[0], keyBadgeCol[1], keyBadgeCol[2])
    }

    if (mode === 'inventory' && !isCtrlSelected) {
      this.clickTargets.push({ x: medCx - medR, y: medCy - medR, w: medR * 2, h: medR * 2, onClick: (btn) => inventory.clickSlot(selectedIdx, btn) })
    }

    // 3. Dynamic carousel bay rail: wraps remaining N - 1 slots starting right after the active medallion slot
    const bayIconSize = Math.max(22, Math.min(32, cellW - 8))
    const cellsRight = cellsX + railCount * cellW
    const slidePx = slideOffset * cellW
    for (let pos = 0; pos < railCount; pos++) {
      const bay = slots[pos]
      const slotIdx = (selectedIdx + 1 + pos) % hotbarCount
      const sx = bay.x
      const sy = bay.y
      const sw = bay.w
      const sh = bay.h
      const isCtrlSlot = slotIdx === 9
      const hovered = mode === 'inventory' && this.isHovered(sx, sy, sw, sh)
      const stack = typeof inventory.getHotbarStack === 'function' ? inventory.getHotbarStack(slotIdx) : inventory.slots[slotIdx]
      if (hovered && this.shouldPreviewContainerStack(stack)) hoveredHotbarChest = stack

      if (pos > 0) {
        this.pushRect(verts, sx, sy + 4, 1, sh - 8, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2], 0.45)
      }
      if (isCtrlSlot) {
        this.pushRect(verts, sx + 1, sy + 1, sw - 2, sh - 2, 0.015, 0.09, 0.10, 0.55)
      }
      if (hovered) {
        const hiCol = isCtrlSlot ? ctrlAccent : C_GREEN
        this.pushRect(verts, sx + 1, sy + 1, sw - 2, sh - 2, hiCol[0] * 0.14, hiCol[1] * 0.18, hiCol[2] * 0.14, 0.85)
        this.pushOutline(overlayVerts, sx + 1, sy + 1, sw - 2, sh - 2, 1, hiCol[0], hiCol[1], hiCol[2], 0.78)
      }

      // Smoothly slide bay content horizontally, tucking & shrinking cleanly inside the rail bounds at edges
      const targetCenterX = sx + sw * 0.5 + slidePx
      const overLeft = (cellsX + 4) - targetCenterX
      const overRight = targetCenterX - (cellsRight - 4)
      const edgeOvershoot = Math.max(0, overLeft, overRight)
      const edgeFade = edgeOvershoot > 0 ? Math.max(0, 1 - edgeOvershoot / (sw * 0.7)) : 1
      const clampedCenterX = Math.max(cellsX + sw * 0.25, Math.min(cellsRight - sw * 0.25, targetCenterX))

      const idxStr = isCtrlSlot ? '0' : String(slotIdx + 1)
      const idxCol = isCtrlSlot ? ctrlAccent : C_GREEN_DIM
      if (edgeFade > 0.12) {
        const labelX = Math.max(cellsX + 3, Math.min(cellsRight - 10, Math.round(clampedCenterX - sw * 0.5 + 4)))
        this.pushText(overlayVerts, idxStr, labelX, sy + 3, 1.0, idxCol[0], idxCol[1], idxCol[2], edgeFade)
      }

      if (stack && edgeFade > 0.14) {
        const drawSz = Math.max(10, Math.round(bayIconSize * (0.45 + 0.55 * edgeFade)))
        const ix = Math.max(cellsX + 2, Math.min(cellsRight - drawSz - 2, Math.round(clampedCenterX - drawSz * 0.5)))
        const iy = Math.round(sy + Math.max(8, sh - bayIconSize - 4) + (bayIconSize - drawSz) * 0.5)
        this.drawItemIcon(texVerts, overlayVerts, stack, ix, iy, drawSz)

        if (edgeFade > 0.45) {
          const hasCharge = typeof stack.item?.maxCharge === 'number' && stack.item.maxCharge > 0
          const hasAmmo = typeof stack.item?.maxAmmo === 'number' && stack.item.maxAmmo > 0
          if (hasCharge || hasAmmo) {
            const barW = Math.max(10, Math.round((sw - 8) * edgeFade))
            const bx = Math.max(cellsX + 2, Math.min(cellsRight - barW - 2, Math.round(clampedCenterX - barW * 0.5)))
            if (hasCharge) {
              const curCharge = typeof stack.charge === 'number' ? stack.charge : stack.item.maxCharge
              const cRatio = Math.max(0, Math.min(1, curCharge / stack.item.maxCharge))
              const cby = sy + sh - 4
              this.pushRect(overlayVerts, bx, cby, barW, 2, 0.02, 0.03, 0.02, 0.92)
              const cFillW = Math.round(barW * cRatio)
              if (cFillW > 0) {
                const cCol = cRatio > 0.4 ? C_GREEN : cRatio > 0.15 ? C_PACK_BRASS : C_WARN
                this.pushRect(overlayVerts, bx, cby, cFillW, 2, cCol[0], cCol[1], cCol[2], 0.98)
              }
            }
            if (hasAmmo) {
              const curAmmo = typeof stack.ammo === 'number' ? Math.max(0, Math.min(stack.item.maxAmmo, stack.ammo)) : 0
              const aRatio = curAmmo / stack.item.maxAmmo
              const aby = hasCharge ? sy + sh - 7 : sy + sh - 4
              this.pushRect(overlayVerts, bx, aby, barW, 2, 0.02, 0.03, 0.02, 0.92)
              const aFillW = Math.round(barW * aRatio)
              if (aFillW > 0) {
                const aCol = aRatio > 0.35 ? C_PACK_BRASS : C_WARN
                this.pushRect(overlayVerts, bx, aby, aFillW, 2, aCol[0], aCol[1], aCol[2], 0.98)
              }
            }
          }
        }
      }

      if (mode === 'inventory' && !isCtrlSlot) {
        this.clickTargets.push({ x: sx, y: sy, w: sw, h: sh, onClick: (btn) => inventory.clickSlot(slotIdx, btn) })
      }
    }
    return hoveredHotbarChest
  }

  renderVhsPlaybackOverlay(verts, overlayVerts, width, height, state) {
    const vp = state.vhsPlayback
    if (!vp) return
    const def = getVhsTapeDef(vp.tapeId ?? 0)
    const cx = Math.floor(width / 2)
    const curSec = Math.max(0, Number(vp.time) || 0)
    const totalSec = Math.max(1, Number(vp.duration) || def.duration || 20)
    const lockSec = Math.max(1, Number(vp.lockTime) || def.lockTime || 15)
    const locked = Boolean(vp.locked)
    const rewatch = Boolean(vp.rewatch)
    const paused = Boolean(vp.paused)
    const speed = Number(vp.speed ?? 1)

    // CRT overscan edge frame + slight camcorder letterbox
    this.pushRect(verts, 0, 0, width, 44, 0.01, 0.015, 0.015, 0.62)
    this.pushRect(verts, 0, height - 76, width, 76, 0.01, 0.015, 0.015, 0.68)
    this.pushOutline(verts, 8, 8, width - 16, height - 16, 1, 0.35, 0.72, 0.45, 0.38)

    // Top-left: REC indicator + Channel + Transport mode
    const recBlink = !paused && Math.floor((state.time || 0) * 2) % 2 === 0
    if (recBlink || speed !== 1) {
      this.pushRect(overlayVerts, 22, 16, 10, 10, ...(paused ? C_PACK_BRASS : [0.95, 0.18, 0.18]), 0.96)
    }
    const modeTag = paused
      ? t('form.ui.vhs.mode_paused', null, 'PAUSED')
      : speed < 0
        ? t('form.ui.vhs.mode_rw', { speed: Math.abs(speed).toFixed(1) }, `<< RW x${Math.abs(speed).toFixed(1)}`)
        : speed > 1.2
          ? t('form.ui.vhs.mode_ff', { speed: speed.toFixed(0) }, `FF >> x${speed.toFixed(0)}`)
          : t('form.ui.vhs.mode_play', null, 'PLAY')
    const camTag = vp.camLabel ? `  //  ${vp.camLabel}` : ''
    this.pushTextFit(overlayVerts, `${modeTag}  //  ${def.channel}${camTag}`, 40, 14, Math.floor(width * 0.54), 1.45, 0.94, 0.98, 0.94, 0.98, true, 1.0)
    this.pushTextFit(overlayVerts, def.dateStamp, 40, 30, 220, 1.15, 0.65, 0.85, 0.70, 0.9, true, 0.9)

    // Top-right: Timecode + Signal Lock status + progress bar
    const fmt = (s) => {
      const n = Math.max(0, Math.floor(s))
      return `00:${String(n).padStart(2, '0')}`
    }
    const sigRatio = locked ? 1 : Math.max(0, Math.min(1, curSec / lockSec))
    const sigLabel = locked
      ? (rewatch ? t('form.ui.vhs.signal_locked_rewatch', null, 'SIGNAL LOCKED [REWATCH]') : t('form.ui.vhs.signal_locked', null, 'SIGNAL LOCKED // VERIFIED'))
      : t('form.ui.vhs.signal_acquiring', { pct: Math.round(sigRatio * 100) }, `ACQUIRING SIGNAL... ${Math.round(sigRatio * 100)}%`)
    const sigCol = locked ? C_GREEN : C_PACK_BRASS
    const rightX = width - 250
    this.pushTextFit(overlayVerts, `${fmt(curSec)} / ${fmt(totalSec)}`, rightX, 11, 228, 1.4, 0.96, 0.98, 0.96, 0.98, true, 1.0)
    this.drawStatBar(verts, rightX, 26, 228, 14, sigRatio, sigLabel, sigCol, sigCol)

    // Prominent unlock banner when anomaly signal is captured
    const flashSec = Number(vp.signalLockFlash) || 0
    if (flashSec > 0) {
      const fadeAlpha = Math.min(1, flashSec / 0.65)
      const pulse = 0.78 + 0.22 * Math.sin((state.time || 0) * 14)
      const bW = Math.min(width - 48, 460)
      const bH = 44
      const bx = cx - Math.floor(bW / 2)
      const by = 54
      this.pushRect(verts, bx, by, bW, bH, 0.02, 0.09, 0.04, 0.90 * fadeAlpha)
      this.pushOutline(verts, bx, by, bW, bH, 2, ...C_GREEN, fadeAlpha * pulse)
      const bannerTitle = t(
        'form.ui.vhs.anomaly_captured_title',
        { num: String(def.tapeId + 1).padStart(2, '0'), name: t(def.shortKey, null, def.shortFallback) },
        `ANOMALY CAPTURED // TAPE #${String(def.tapeId + 1).padStart(2, '0')} SIGNAL LOCKED`
      )
      const bannerSub = t('form.ui.vhs.anomaly_captured_sub', null, 'TAPE VERIFIED FOR SUBSTRUCTURE SECURITY PANEL')
      this.pushTextCenteredFit(overlayVerts, bannerTitle, cx, by + 7, bW - 24, 1.45, ...C_GREEN, fadeAlpha, true, 1.0)
      this.pushTextCenteredFit(overlayVerts, bannerSub, cx, by + 25, bW - 24, 1.1, 0.80, 0.96, 0.84, 0.92 * fadeAlpha, true, 0.95)
    }

    // Protected telemetry badge
    this.pushTextFit(overlayVerts, t('form.ui.vhs.protected_badge', null, 'PLAYBACK SAFE // BODY SHIELDED'), 22, height - 92, 320, 1.1, ...C_GREEN, 0.88, true, 0.95)

    // Cue subtitles right above the bottom transport bar
    if (vp.cue) {
      const subW = Math.min(width - 48, 760)
      const subX = cx - Math.floor(subW / 2)
      const subY = height - 120
      this.pushRect(verts, subX, subY, subW, 28, 0.01, 0.02, 0.02, 0.82)
      this.pushOutline(verts, subX, subY, subW, 28, 1, ...(locked ? C_GREEN : C_PACK_BRASS), 0.72)
      this.pushTextCenteredFit(overlayVerts, vp.cue, cx, subY + 8, subW - 24, 1.35, 0.98, 0.99, 0.98, 0.98, true, 1.0)
    }

    // Bottom VCR Transport Bar
    const timelineRatio = Math.max(0, Math.min(1, curSec / totalSec))
    const barW = Math.min(width - 48, 620)
    const barX = cx - Math.floor(barW / 2)
    this.pushRect(verts, barX, height - 66, barW, 8, ...C_PANEL_IN, 0.95)
    this.pushOutline(verts, barX, height - 66, barW, 8, 1, ...C_GREEN_DIM, 0.9)
    const fillW = Math.round((barW - 2) * timelineRatio)
    if (fillW > 0) {
      this.pushRect(verts, barX + 1, height - 65, fillW, 6, ...(locked ? C_GREEN : C_PACK_BRASS), 0.95)
    }
    const lockTickX = barX + Math.round((barW - 2) * Math.min(1, lockSec / totalSec))
    this.pushRect(verts, lockTickX, height - 68, 2, 12, ...C_GREEN, 0.95)

    const btnY = height - 48
    const btnGap = 10
    const bW = 112
    const eW = 132
    const totalRowW = 4 * bW + eW + 4 * btnGap
    const bx0 = cx - Math.floor(totalRowW / 2)
    this.drawButton(verts, bx0, btnY, bW, 34, t('form.ui.vhs.btn_rw', null, '<< RW'), () => state.onSetVhsSpeed?.(-2.0) || 'silent', { active: !paused && speed < 0, textScale: 1.35 })
    this.drawButton(verts, bx0 + (bW + btnGap), btnY, bW, 34, paused ? t('form.ui.vhs.btn_play', null, 'PLAY') : t('form.ui.vhs.btn_pause', null, 'PAUSE'), () => state.onToggleVhsPause?.() || 'silent', { active: !paused && speed === 1, textScale: 1.35 })
    this.drawButton(verts, bx0 + 2 * (bW + btnGap), btnY, bW, 34, t('form.ui.vhs.btn_ff', null, 'FF >>'), () => state.onSetVhsSpeed?.(3.0) || 'silent', { active: !paused && speed > 1.5, textScale: 1.35 })
    this.drawButton(verts, bx0 + 3 * (bW + btnGap), btnY, bW, 34, t('form.ui.vhs.btn_restart', null, 'RESTART'), () => state.onRestartVhs?.() || 'silent', { textScale: 1.35 })
    this.drawButton(verts, bx0 + 4 * (bW + btnGap), btnY, eW, 34, t('form.ui.vhs.btn_eject', null, 'EJECT [ESC]'), () => state.onEjectVhs?.() || 'silent', { danger: true, textScale: 1.35 })
  }

  renderChatOverlay(verts, overlayVerts, width, height, mode, state) {
    const messages = Array.isArray(state.chatMessages) ? state.chatMessages : []
    const now = state.time ?? 0
    const isOpen = mode === 'chat'
    const panelX = 18
    const panelW = Math.min(700, width - 36)
    const inputH = 34
    const inputY = height - 156

    // In play mode, show only recent non-expired messages unobtrusively
    const visibleMsgs = isOpen
      ? messages.slice(-10)
      : messages.filter((m) => now - (m.time ?? 0) <= 9.5).slice(-5)

    // Wrap visible messages cleanly so long messages never clip
    const displayLines = []
    for (const msg of visibleMsgs) {
      const col = msg.error ? C_WARN : (msg.system ? C_GREEN : [0.88, 0.98, 0.88])
      for (const wl of this.wrapText(String(msg.text || ''), panelW - 20, 1.5)) {
        displayLines.push({ text: wl, col })
      }
    }
    const maxDisplayLines = isOpen ? 10 : 6
    const shownLines = displayLines.slice(-maxDisplayLines)

    const lineH = 19
    const logBottomY = isOpen ? inputY - 8 : height - 128
    let logH = 0
    let logTopY = logBottomY
    if (shownLines.length > 0) {
      logH = shownLines.length * lineH + 12
      logTopY = Math.max(18, logBottomY - logH)
      this.pushRect(verts, panelX, logTopY, panelW, logH, 0.01, 0.02, 0.01, isOpen ? 0.84 : 0.56)
      if (isOpen) {
        this.pushOutline(verts, panelX, logTopY, panelW, logH, 1, ...C_GREEN_DIM, 0.9)
      }
      for (let i = 0; i < shownLines.length; i++) {
        const entry = shownLines[i]
        const ly = logTopY + 7 + i * lineH
        this.pushText(verts, entry.text, panelX + 10, ly, 1.5, ...entry.col)
      }
    }

    if (!isOpen) return

    // Active Chat Input Bar
    this.pushRect(verts, panelX, inputY, panelW, inputH, ...C_PANEL_IN, 0.94)
    this.pushOutline(verts, panelX, inputY, panelW, inputH, 2, ...C_GREEN, 1.0)

    const inputStr = state.chatInput || ''
    const modeTag = inputStr.startsWith('/')
      ? (state.cheatsEnabled ? t('form.ui.chat.cmd_cheats') : t('form.ui.chat.cmd_locked'))
      : t('form.ui.chat.tag')
    const tagCol = inputStr.startsWith('/') && !state.cheatsEnabled ? C_WARN : C_GREEN_DIM
    const tagFit = this.fitTextAndTruncate(modeTag, 160, 1.5, 1.0)
    const tagW = this.measureText(tagFit.text, tagFit.scale)
    const tagX = panelX + panelW - tagW - 10
    this.pushText(verts, tagFit.text, tagX, inputY + 11, tagFit.scale, ...tagCol)

    let dispInput = inputStr
    const maxInputW = Math.max(120, tagX - (panelX + 10) - 24)
    while (dispInput.length > 0 && this.measureText(`> ${dispInput}_`, 1.5) > maxInputW) {
      dispInput = dispInput.slice(1)
    }
    this.pushText(verts, `> ${dispInput}_`, panelX + 10, inputY + 11, 1.5, ...C_GREEN)

    // Command Parameter Autofill Dropdown (anchored cleanly above chat log / input)
    const sug = state.chatSuggestions
    if (sug && sug.visible && Array.isArray(sug.items) && sug.items.length > 0) {
      const rowH = 24
      const headerH = 24
      const footerH = 20
      const availAbove = Math.max(96, logTopY - 22)
      const maxFitRows = Math.max(2, Math.floor((availAbove - headerH - footerH - 6) / rowH))
      const maxShow = Math.min(7, maxFitRows, sug.items.length)
      const selIdx = Math.max(0, Math.min(sug.items.length - 1, state.chatSuggestionIndex ?? 0))
      const halfWin = Math.floor(maxShow / 2)
      let startIdx = Math.max(0, selIdx - halfWin)
      if (startIdx + maxShow > sug.items.length) {
        startIdx = Math.max(0, sug.items.length - maxShow)
      }

      const boxH = headerH + maxShow * rowH + footerH + 6
      const boxY = Math.max(14, logTopY - 8 - boxH)
      const boxW = panelW

      this.pushRect(overlayVerts, panelX, boxY, boxW, boxH, ...C_PANEL, 0.96)
      this.pushOutline(overlayVerts, panelX, boxY, boxW, boxH, 2, ...C_GREEN, 1.0)
      this.pushTextFit(overlayVerts, sug.header || t('form.ui.chat.autofill'), panelX + 10, boxY + 6, boxW - 20, 1.5, ...C_GREEN, 1.0, true, 1.0)

      const hintColW = Math.min(260, Math.floor(boxW * 0.42))
      const labelMaxW = Math.max(120, boxW - 24 - hintColW - 14)

      for (let vi = 0; vi < maxShow; vi++) {
        const idx = startIdx + vi
        const item = sug.items[idx]
        const ry = boxY + headerH + vi * rowH
        const isSel = idx === selIdx
        const hovered = this.isHovered(panelX + 4, ry, boxW - 8, rowH)

        if (isSel || hovered) {
          this.pushRect(overlayVerts, panelX + 4, ry, boxW - 8, rowH - 2, ...(isSel ? C_GREEN_DARK : [0.02, 0.10, 0.04]), 0.95)
          this.pushOutline(overlayVerts, panelX + 4, ry, boxW - 8, rowH - 2, 1, ...C_GREEN, 0.85)
        }
        const labelStr = String(item.label || item.insertText || '')
        const hintStr = String(item.hint || '')
        if (hintStr) {
          this.pushTextFit(overlayVerts, labelStr, panelX + 12, ry + 6, labelMaxW, 1.5, ...(isSel ? C_GREEN : [0.82, 0.95, 0.82]), 1.0, true, 1.0)
          const hintFit = this.fitTextAndTruncate(hintStr, hintColW, 1.5, 1.0)
          const hintW = this.measureText(hintFit.text, hintFit.scale)
          this.pushText(overlayVerts, hintFit.text, panelX + boxW - 12 - hintW, ry + 6, hintFit.scale, ...C_GREEN_DIM)
        } else {
          this.pushTextFit(overlayVerts, labelStr, panelX + 12, ry + 6, boxW - 24, 1.5, ...(isSel ? C_GREEN : [0.82, 0.95, 0.82]), 1.0, true, 1.0)
        }
        this.clickTargets.push({
          x: panelX + 4,
          y: ry,
          w: boxW - 8,
          h: rowH,
          onClick: () => {
            state.onSelectChatSuggestion?.(idx)
            return 'slot'
          },
        })
      }

      const footText = t('form.ui.chat.autofill_foot', { idx: selIdx + 1, total: sug.items.length })
      this.pushTextFit(overlayVerts, footText, panelX + 10, boxY + boxH - 16, boxW - 20, 1, ...C_GREEN_DIM, 1.0, true, 1.0)
    } else {
      const chatKey = this.getKeyLabel(state, 'chat', true)
      const hint = state?.inputDevice === 'controller'
        ? t('form.ui.chat.hint_controller', {
            confirm: this.getKeyLabel(state, 'jump', true),
            back: this.getKeyLabel(state, 'sneak', true),
            key: chatKey,
          })
        : t('form.ui.chat.hint', { key: chatKey })
      this.pushTextFit(verts, hint, panelX + 4, inputY + inputH + 6, panelW - 8, 1, ...C_GREEN_DIM, 1.0, true, 1.0)
    }
  }

  getAchievementBannerHeight(width, banner) {
    if (!banner) return 0
    const boxW = Math.min(460, Math.max(300, width - 36))
    const descLines = this.wrapText(String(banner.desc || ''), boxW - 24, 1.5)
    const shownLines = Math.max(1, Math.min(3, descLines.length))
    return 48 + shownLines * 16 + 10
  }

  getToastHeight(width, toastText) {
    if (!toastText) return 0
    const text = String(toastText)
    const maxW = Math.min(580, Math.max(240, width - 36))
    const fullW = this.measureText(text, 2)
    if (fullW + 28 <= maxW) {
      return 36
    }
    const lines = this.wrapText(text, maxW - 24, 1.5).slice(0, 3)
    return 16 + lines.length * 16 + 8
  }

  isCoordinatesHudVisible(mode, state) {
    return Boolean(
      state &&
      !state.cutsceneHideHud &&
      (mode === 'play' || mode === 'chat') &&
      state.showCoordinates &&
      state.playerPos &&
      typeof state.playerPos.length === 'number' &&
      state.playerPos.length >= 3
    )
  }

  renderCoordinatesHud(verts, width, mode, state) {
    if (!this.isCoordinatesHudVisible(mode, state)) return
    const px = Math.floor(Number(state.playerPos[0]) || 0)
    const py = Math.floor(Number(state.playerPos[1]) || 0)
    const pz = Math.floor(Number(state.playerPos[2]) || 0)
    const label = t('form.ui.hud.coords', { x: px, y: py, z: pz })
    const maxW = Math.max(180, width - 36)
    const fitted = this.fitTextAndTruncate(label, maxW - 20, 1.5, 1.0)
    const tw = this.measureText(fitted.text, fitted.scale)
    const w = Math.max(150, tw + 20)
    const h = 26
    const x = 18
    const y = 18
    this.pushRect(verts, x, y, w, h, ...C_PANEL, 0.86)
    this.pushOutline(verts, x, y, w, h, 1, ...C_GREEN_DIM, 0.95)
    this.pushText(verts, fitted.text, x + 10, y + Math.floor((h - 7 * fitted.scale) / 2), fitted.scale, ...C_GREEN)
  }

  isFpsHudVisible(mode, state) {
    return Boolean(
      state &&
      !state.cutsceneHideHud &&
      state.showFps &&
      (mode === 'play' || mode === 'chat')
    )
  }

  renderFpsHud(verts, width, mode, state) {
    if (!this.isFpsHudVisible(mode, state)) return
    const fps = Math.max(0, Math.round(Number(state.fps) || 0))
    const label = t('form.ui.hud.fps', { fps })
    const maxW = Math.max(110, width - 36)
    const fitted = this.fitTextAndTruncate(label, maxW - 20, 1.5, 1.0)
    const tw = this.measureText(fitted.text, fitted.scale)
    const w = Math.max(96, tw + 20)
    const h = 24
    const x = 18
    const y = this.isCoordinatesHudVisible(mode, state) ? 18 + 26 + 6 : 18
    this.pushRect(verts, x, y, w, h, ...C_PANEL, 0.86)
    this.pushOutline(verts, x, y, w, h, 1, ...C_GREEN_DIM, 0.95)
    this.pushText(verts, fitted.text, x + 10, y + Math.floor((h - 7 * fitted.scale) / 2), fitted.scale, ...C_GREEN)
  }

  isRedHeatHudVisible(mode, state) {
    return Boolean(
      state &&
      !state.cutsceneHideHud &&
      !state.isCreative &&
      (mode === 'play' || mode === 'chat') &&
      (state.redInSector || (state.redAlarmHeat ?? 0) > 5)
    )
  }

  renderRedHeatHud(verts, width, mode, state) {
    if (!this.isRedHeatHudVisible(mode, state)) return
    const heat = Math.max(0, Math.min(100, Number(state.redAlarmHeat) || 0))
    const pct = Math.round(heat)
    const blackout = Boolean(state.redBlackoutActive)
    const label = blackout
      ? t('form.ui.hud.red_heat_blackout', { pct })
      : t('form.ui.hud.red_heat', { pct })
    const col = heat >= 70
      ? [0.98, 0.20, 0.22]
      : heat >= 35
        ? [0.96, 0.62, 0.16]
        : [0.36, 0.88, 0.44]
    const w = Math.min(264, Math.max(180, width - 36))
    const h = 24
    const x = 18
    let y = 18
    if (this.isCoordinatesHudVisible(mode, state)) y += 26 + 6
    if (this.isFpsHudVisible(mode, state)) y += 24 + 6
    this.drawStatBar(verts, x, y, w, h, heat / 100, label, col, col)
  }

  renderToast(verts, width, toastText, topOffsetY = 18) {
    if (!toastText) return
    const text = String(toastText)
    const startY = Number.isFinite(topOffsetY) ? topOffsetY : 18
    const maxW = Math.min(580, Math.max(240, width - 36))
    const fullW = this.measureText(text, 2)
    if (fullW + 28 <= maxW) {
      const w = Math.max(240, fullW + 28)
      this.pushRect(verts, 18, startY, w, 36, ...C_PANEL, 0.94)
      this.pushOutline(verts, 18, startY, w, 36, 2, ...C_GREEN, 1.0)
      this.pushText(verts, text, 32, startY + 11, 2, ...C_GREEN)
      return
    }
    const lines = this.wrapText(text, maxW - 24, 1.5).slice(0, 3)
    let widest = 220
    for (const ln of lines) {
      widest = Math.max(widest, this.measureText(ln, 1.5))
    }
    const w = Math.min(maxW, widest + 28)
    const h = 16 + lines.length * 16 + 8
    this.pushRect(verts, 18, startY, w, h, ...C_PANEL, 0.94)
    this.pushOutline(verts, 18, startY, w, h, 2, ...C_GREEN, 1.0)
    for (let i = 0; i < lines.length; i++) {
      this.pushText(verts, lines[i], 30, startY + 8 + i * 16, 1.5, ...C_GREEN)
    }
  }

  renderAchievementBanner(verts, width, banner) {
    if (!banner) return
    const header = t('form.ui.achievements.banner_header')
    const title = String(banner.title || '')
    const desc = String(banner.desc || '')
    const maxBoxW = Math.min(460, Math.max(300, width - 36))
    const neededW = Math.max(this.measureText(header, 1.5), this.measureText(title, 2), this.measureText(desc, 1.5)) + 28
    const boxW = Math.max(300, Math.min(maxBoxW, neededW))
    const descLines = this.wrapText(desc, boxW - 24, 1.5).slice(0, 3)
    const shownLines = Math.max(1, descLines.length)
    const boxH = 48 + shownLines * 16 + 10
    const bx = Math.max(18, width - boxW - 18)
    const by = 18
    this.pushRect(verts, bx, by, boxW, boxH, 0.02, 0.09, 0.04, 0.95)
    this.pushOutline(verts, bx, by, boxW, boxH, 2, ...C_PACK_BRASS, 1.0)
    this.pushTextFit(verts, header, bx + 12, by + 8, boxW - 24, 1.5, ...C_PACK_BRASS, 1.0, true, 1.0)
    this.pushTextFit(verts, title, bx + 12, by + 26, boxW - 24, 2, ...C_GREEN, 1.0, true, 1.1)
    for (let i = 0; i < descLines.length; i++) {
      this.pushText(verts, descLines[i], bx + 12, by + 48 + i * 16, 1.5, 0.82, 0.96, 0.84)
    }
  }

  drawColorBatch(verts, width, height) {
    if (!verts) return
    const isBatch = verts.data !== undefined
    const colorLen = isBatch ? verts.len : verts.length
    const arrayState = isBatch ? null : this._arrayGlyphStates.get(verts)
    const glyphBatch = isBatch ? verts._glyphBatch : arrayState?.glyphBatch
    const glyphLen = glyphBatch ? glyphBatch.len : 0
    if (colorLen === 0 && glyphLen === 0) return

    const gl = this.gl
    const ri = this._ringIdx

    if (glyphLen === 0) {
      const vertCount = colorLen / 6
      const vbo = this._colorVboRing[ri]
      if (!vbo) return
      gl.useProgram(this.program)
      gl.uniform2f(this.uResolution, width, height)

      const data = isBatch ? verts.data.subarray(0, colorLen) : new Float32Array(verts)
      const stride = 6 * Float32Array.BYTES_PER_ELEMENT
      let baseVert = this._colorWriteVert
      let byteOffset = baseVert * stride
      let capBytes = this._colorVboCaps[ri]
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      if (byteOffset + data.byteLength > capBytes) {
        baseVert = 0
        byteOffset = 0
        capBytes = Math.max(data.byteLength * 2, capBytes * 2, 65536)
        this._colorVboCaps[ri] = capBytes
        gl.bufferData(gl.ARRAY_BUFFER, capBytes, gl.DYNAMIC_DRAW)
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, byteOffset, data)

      gl.enableVertexAttribArray(this.aPos)
      gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(this.aColor)
      gl.vertexAttribPointer(this.aColor, 4, gl.FLOAT, false, stride, 2 * Float32Array.BYTES_PER_ELEMENT)
      gl.drawArrays(gl.TRIANGLES, baseVert, vertCount)
      gl.disableVertexAttribArray(this.aPos)
      gl.disableVertexAttribArray(this.aColor)
      this._colorWriteVert = baseVert + vertCount
      return
    }

    // Interleaved solid-color & textured-glyph run rendering (preserves exact z-order within layer)
    this._syncColorRun(verts, isBatch ? null : arrayState)
    const runs = isBatch ? (verts._runs || []) : arrayState.runs

    let colorBaseVert = this._colorWriteVert
    const colorVbo = this._colorVboRing[ri]
    const colorStride = 6 * Float32Array.BYTES_PER_ELEMENT
    if (colorLen > 0 && colorVbo) {
      let data
      if (isBatch) {
        data = verts.data.subarray(0, colorLen)
      } else {
        if (!this._nonBatchColorBuf || this._nonBatchColorBuf.length < colorLen) {
          this._nonBatchColorBuf = new Float32Array(Math.max(256, colorLen * 2))
        }
        this._nonBatchColorBuf.set(verts)
        data = this._nonBatchColorBuf.subarray(0, colorLen)
      }
      let byteOffset = colorBaseVert * colorStride
      let capBytes = this._colorVboCaps[ri]
      gl.bindBuffer(gl.ARRAY_BUFFER, colorVbo)
      if (byteOffset + data.byteLength > capBytes) {
        colorBaseVert = 0
        byteOffset = 0
        capBytes = Math.max(data.byteLength * 2, capBytes * 2, 65536)
        this._colorVboCaps[ri] = capBytes
        gl.bufferData(gl.ARRAY_BUFFER, capBytes, gl.DYNAMIC_DRAW)
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, byteOffset, data)
      this._colorWriteVert = colorBaseVert + ((colorLen / 6) | 0)
    }

    let glyphBaseVert = this._glyphWriteVert
    const glyphVbo = this._glyphVboRing[ri]
    const glyphStride = 8 * Float32Array.BYTES_PER_ELEMENT
    if (glyphLen > 0 && glyphVbo) {
      const gData = glyphBatch.data.subarray(0, glyphLen)
      let byteOffset = glyphBaseVert * glyphStride
      let capBytes = this._glyphVboCaps[ri]
      gl.bindBuffer(gl.ARRAY_BUFFER, glyphVbo)
      if (byteOffset + gData.byteLength > capBytes) {
        glyphBaseVert = 0
        byteOffset = 0
        capBytes = Math.max(gData.byteLength * 2, capBytes * 2, 65536)
        this._glyphVboCaps[ri] = capBytes
        gl.bufferData(gl.ARRAY_BUFFER, capBytes, gl.DYNAMIC_DRAW)
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, byteOffset, gData)
      this._glyphWriteVert = glyphBaseVert + ((glyphLen / 8) | 0)
    }

    const font = this._ensureFont()
    let activeMode = -1 // 0 = color, 1 = glyph

    const bindColor = () => {
      if (activeMode === 0) return
      if (activeMode === 1) {
        gl.disableVertexAttribArray(this.gPos)
        gl.disableVertexAttribArray(this.gUV)
        gl.disableVertexAttribArray(this.gColor)
      }
      gl.useProgram(this.program)
      gl.uniform2f(this.uResolution, width, height)
      gl.bindBuffer(gl.ARRAY_BUFFER, colorVbo)
      gl.enableVertexAttribArray(this.aPos)
      gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, colorStride, 0)
      gl.enableVertexAttribArray(this.aColor)
      gl.vertexAttribPointer(this.aColor, 4, gl.FLOAT, false, colorStride, 2 * Float32Array.BYTES_PER_ELEMENT)
      activeMode = 0
    }

    const bindGlyph = () => {
      if (activeMode === 1) return
      if (activeMode === 0) {
        gl.disableVertexAttribArray(this.aPos)
        gl.disableVertexAttribArray(this.aColor)
      }
      gl.useProgram(this.glyphProgram)
      gl.uniform2f(this.gResolution, width, height)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, font?.texture || null)
      gl.uniform1i(this.gAtlas, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, glyphVbo)
      gl.enableVertexAttribArray(this.gPos)
      gl.vertexAttribPointer(this.gPos, 2, gl.FLOAT, false, glyphStride, 0)
      gl.enableVertexAttribArray(this.gUV)
      gl.vertexAttribPointer(this.gUV, 2, gl.FLOAT, false, glyphStride, 2 * Float32Array.BYTES_PER_ELEMENT)
      gl.enableVertexAttribArray(this.gColor)
      gl.vertexAttribPointer(this.gColor, 4, gl.FLOAT, false, glyphStride, 4 * Float32Array.BYTES_PER_ELEMENT)
      activeMode = 1
    }

    for (let rIdx = 0; rIdx < runs.length; rIdx++) {
      const run = runs[rIdx]
      if (!run || run.count <= 0) continue
      if (run.isGlyph) {
        if (!font?.texture || !glyphVbo) continue
        bindGlyph()
        gl.drawArrays(gl.TRIANGLES, glyphBaseVert + run.start, run.count)
      } else {
        if (!colorVbo) continue
        bindColor()
        gl.drawArrays(gl.TRIANGLES, colorBaseVert + run.start, run.count)
      }
    }

    if (activeMode === 0) {
      gl.disableVertexAttribArray(this.aPos)
      gl.disableVertexAttribArray(this.aColor)
    } else if (activeMode === 1) {
      gl.disableVertexAttribArray(this.gPos)
      gl.disableVertexAttribArray(this.gUV)
      gl.disableVertexAttribArray(this.gColor)
    }

    if (!isBatch && arrayState) {
      arrayState.glyphBatch.reset()
      arrayState.runs.length = 0
      arrayState.accounted = 0
    }
  }

  drawTexBatch(texVerts, width, height) {
    if (!this.atlas || !texVerts) return
    const isBatch = texVerts.data !== undefined
    const len = isBatch ? texVerts.len : texVerts.length
    const buckets = texVerts.entityBuckets
    const uiBuckets = texVerts.uiBuckets
    const bgUiBuckets = texVerts.bgUiBuckets

    const slices = this._texSlices
    let sliceCount = 0
    let totalFloats = 0
    const pushSlice = (texture, srcData, srcLen) => {
      if (!texture || srcLen === 0) return
      let slot = slices[sliceCount]
      if (!slot) {
        slot = { texture: null, data: null, len: 0, first: 0, count: 0 }
        slices[sliceCount] = slot
      }
      slot.texture = texture
      slot.data = srcData
      slot.len = srcLen
      slot.first = totalFloats / 5
      slot.count = srcLen / 5
      totalFloats += srcLen
      sliceCount++
    }

    if (bgUiBuckets && bgUiBuckets.size > 0) {
      for (const [texName, batch] of bgUiBuckets.entries()) {
        if (!batch || batch.len === 0) continue
        const uiTex = this.atlas.loadUiTexture(texName)
        if (uiTex?.texture) pushSlice(uiTex.texture, batch.data, batch.len)
      }
    }
    if (len > 0) {
      const mainData = isBatch ? texVerts.data : new Float32Array(texVerts)
      pushSlice(this.atlas.texture, mainData, len)
    }
    if (buckets && buckets.size > 0) {
      for (const [texName, batch] of buckets.entries()) {
        if (!batch || batch.len === 0) continue
        const entTex = this.atlas.loadEntityTexture(texName)
        if (entTex?.texture) pushSlice(entTex.texture, batch.data, batch.len)
      }
    }
    if (uiBuckets && uiBuckets.size > 0) {
      for (const [texName, batch] of uiBuckets.entries()) {
        if (!batch || batch.len === 0) continue
        const uiTex = this.atlas.loadUiTexture(texName)
        if (uiTex?.texture) pushSlice(uiTex.texture, batch.data, batch.len)
      }
    }
    if (sliceCount === 0 || totalFloats === 0) return

    const gl = this.gl
    const ri = this._ringIdx
    const texVbo = this._texVboRing[ri]
    if (!texVbo) return

    // Pack all texture slices sequentially so we perform a single non-stalling upload per call
    let pack = this._texPackBuf
    if (totalFloats > pack.length) {
      pack = new Float32Array(Math.max(totalFloats, pack.length * 2, 16384))
      this._texPackBuf = pack
    }
    let writeOff = 0
    for (let i = 0; i < sliceCount; i++) {
      const s = slices[i]
      pack.set(s.data.subarray(0, s.len), writeOff)
      writeOff += s.len
    }

    const stride = 5 * Float32Array.BYTES_PER_ELEMENT
    const dataByteLen = totalFloats * Float32Array.BYTES_PER_ELEMENT
    let baseVert = this._texWriteVert
    let byteOffset = baseVert * stride
    let capBytes = this._texVboCaps[ri]
    gl.bindBuffer(gl.ARRAY_BUFFER, texVbo)
    if (byteOffset + dataByteLen > capBytes) {
      baseVert = 0
      byteOffset = 0
      capBytes = Math.max(dataByteLen * 2, capBytes * 2, 65536)
      this._texVboCaps[ri] = capBytes
      gl.bufferData(gl.ARRAY_BUFFER, capBytes, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, byteOffset, pack.subarray(0, totalFloats))

    gl.useProgram(this.texProgram)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform1i(this.tAtlas, 0)
    gl.uniform2f(this.tResolution, width, height)

    gl.enableVertexAttribArray(this.tPos)
    gl.enableVertexAttribArray(this.tUV)
    gl.enableVertexAttribArray(this.tShade)
    gl.vertexAttribPointer(this.tPos, 2, gl.FLOAT, false, stride, 0)
    gl.vertexAttribPointer(this.tUV, 2, gl.FLOAT, false, stride, 2 * Float32Array.BYTES_PER_ELEMENT)
    gl.vertexAttribPointer(this.tShade, 1, gl.FLOAT, false, stride, 4 * Float32Array.BYTES_PER_ELEMENT)

    let boundTex = null
    for (let i = 0; i < sliceCount; i++) {
      const s = slices[i]
      if (s.texture !== boundTex) {
        boundTex = s.texture
        gl.bindTexture(gl.TEXTURE_2D, boundTex)
      }
      gl.drawArrays(gl.TRIANGLES, baseVert + s.first, s.count)
    }

    gl.disableVertexAttribArray(this.tPos)
    gl.disableVertexAttribArray(this.tUV)
    gl.disableVertexAttribArray(this.tShade)
    this._texWriteVert = baseVert + totalFloats / 5
  }

  drawBloodOverlay(width, height, severity, hurtFlash, time) {
    if (severity <= 0.001 && hurtFlash <= 0.001) return
    const gl = this.gl
    gl.useProgram(this.bloodProgram)
    gl.uniform1f(this.bSeverity, severity)
    gl.uniform1f(this.bHurtFlash, hurtFlash)
    gl.uniform1f(this.bTime, time)
    gl.uniform1f(this.bAspect, height > 0 ? width / height : 1.0)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bloodVbo)
    gl.enableVertexAttribArray(this.bPos)
    gl.vertexAttribPointer(this.bPos, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.disableVertexAttribArray(this.bPos)
  }

  drawUnderwaterOverlay(width, height, time, submergedFluidId = null) {
    const gl = this.gl
    const isLava = submergedFluidId === 'lava'
    gl.useProgram(this.underwaterProgram)
    gl.uniform1f(this.uwTime, time)
    gl.uniform1f(this.uwAspect, height > 0 ? width / height : 1.0)
    if (isLava) {
      gl.uniform3f(this.uwDeepColor, 0.66, 0.14, 0.01)
      gl.uniform3f(this.uwShallowColor, 0.98, 0.44, 0.05)
      gl.uniform1f(this.uwAlphaMin, 0.72)
      gl.uniform1f(this.uwAlphaMax, 0.90)
    } else {
      gl.uniform3f(this.uwDeepColor, 0.04, 0.24, 0.42)
      gl.uniform3f(this.uwShallowColor, 0.12, 0.52, 0.72)
      gl.uniform1f(this.uwAlphaMin, 0.38)
      gl.uniform1f(this.uwAlphaMax, 0.62)
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bloodVbo)
    gl.enableVertexAttribArray(this.uwPos)
    gl.vertexAttribPointer(this.uwPos, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.disableVertexAttribArray(this.uwPos)
  }

  renderNametags(verts, width, height, nametags) {
    if (!Array.isArray(nametags) || nametags.length === 0) return
    const uiScale = this.uiScale || 1
    for (let i = 0; i < nametags.length; i++) {
      const tag = nametags[i]
      if (!tag?.name) continue
      const scale = tag.dist < 14 ? 1.5 : 1.25
      const tw = this.measureText(tag.name, scale)
      const padX = 7
      const boxW = tw + padX * 2
      const boxH = Math.ceil(7 * scale + 8)
      const rx = Math.round(tag.x / uiScale - boxW * 0.5)
      const ry = Math.round(tag.y / uiScale - boxH)
      if (rx + boxW < 0 || rx > width || ry + boxH < 0 || ry > height) continue
      this.pushRect(verts, rx, ry, boxW, boxH, 0.01, 0.03, 0.02, 0.72)
      this.pushOutline(verts, rx, ry, boxW, boxH, 1, C_GREEN_DIM[0], C_GREEN_DIM[1], C_GREEN_DIM[2], 0.85)
      this.pushText(verts, tag.name, rx + padX, ry + 4, scale, 0.96, 1.0, 0.96, 0.98)
    }
  }

  renderPrologueOverlays(verts, overlayVerts, width, height, state) {
    // 1. Subtle wake-up eyelid fade in player's bedroom
    const wakeFade = Math.max(0, Math.min(1, Number(state?.prologueWakeFade) || 0))
    if (wakeFade > 0.01) {
      this.pushRect(overlayVerts, 0, 0, width, height, 0.02, 0.02, 0.03, wakeFade)
    }

    // 2. Reality-tear breach transition cutscene overlay
    const tear = state?.realityTearOverlay
    if (tear && tear.active) {
      const p = Math.max(0, Math.min(1, Number(tear.progress) || 0))
      const elapsed = Number(tear.elapsed) || 0
      // Escalating electric cyan/white flash + horizontal tear scanlines + falling blackout
      if (p < 0.72) {
        const surge = Math.sin(elapsed * 38.0) * 0.5 + 0.5
        const flashAlpha = Math.min(0.92, p * 0.9 + surge * 0.25)
        this.pushRect(overlayVerts, 0, 0, width, height, 0.78, 0.93, 1.0, flashAlpha * 0.65)
        // Jagged chromatic tear bands
        const bandCount = 14
        for (let i = 0; i < bandCount; i++) {
          const seed = Math.sin(elapsed * 51.3 + i * 7.13)
          const by = Math.floor(((i + 0.5 + seed * 0.4) / bandCount) * height)
          const bh = 2 + Math.floor((Math.abs(Math.cos(elapsed * 29 + i * 3.7))) * (10 + p * 22))
          const isCyan = (i & 1) === 0
          const alpha = (0.25 + p * 0.55) * (0.45 + Math.abs(seed) * 0.55)
          if (isCyan) {
            this.pushRect(overlayVerts, 0, by, width, bh, 0.20, 0.92, 1.0, alpha)
          } else {
            this.pushRect(overlayVerts, 0, by, width, bh, 1.0, 0.22, 0.34, alpha * 0.85)
          }
        }
        // Central vertical rift widening across the screen
        const riftW = Math.max(2, Math.floor(Math.pow(p / 0.72, 1.7) * width * 0.85))
        const riftX = Math.floor((width - riftW) * 0.5)
        this.pushRect(overlayVerts, riftX, 0, riftW, height, 0.98, 0.99, 1.0, Math.min(0.95, 0.35 + p * 0.8))
      } else {
        // Hard tumble into darkness before waking in the Backrooms starting room
        const tOut = (p - 0.72) / 0.28
        const blackout = Math.min(1, 0.85 + tOut * 0.25)
        this.pushRect(overlayVerts, 0, 0, width, height, 0.01, 0.01, 0.02, blackout)
      }
    }

    // 3. Discreet bottom-right Hold-to-Skip progress bar (ONLY after prologueCompleted === true)
    const skip = state?.prologueSkipState
    if (skip && skip.canSkip) {
      const label = t('form.ui.prologue.hold_skip')
      const scale = Math.max(1.25, Math.min(2.0, width / 640))
      const textW = this.measureText(label, scale)
      const padX = 12
      const boxW = Math.max(190, Math.ceil(textW + padX * 2))
      const boxH = Math.ceil(16 * scale + 18)
      const bx = width - boxW - 22
      const by = 22
      this.pushRect(overlayVerts, bx, by, boxW, boxH, 0.03, 0.04, 0.06, 0.72)
      this.pushRect(overlayVerts, bx, by, boxW, 2, 0.82, 0.72, 0.40, 0.82)
      this.pushText(overlayVerts, label, bx + Math.floor((boxW - textW) * 0.5), by + 8, scale, 0.92, 0.88, 0.72, 0.94, true)
      const barX = bx + 10
      const barY = by + boxH - 10
      const barW = boxW - 20
      const barH = 4
      this.pushRect(overlayVerts, barX, barY, barW, barH, 0.16, 0.18, 0.22, 0.88)
      const prog = Math.max(0, Math.min(1, Number(skip.progress) || 0))
      if (prog > 0.005) {
        this.pushRect(overlayVerts, barX, barY, Math.ceil(barW * prog), barH, 0.96, 0.78, 0.28, 0.98)
      }
    }

    // 4. Crisp bottom-center Subtitle Bar (used by ringing home phone call & town/lab NPCs)
    const sub = state?.activeSubtitle
    if (sub && sub.text) {
      const alpha = Math.max(0, Math.min(1, Number(sub.alpha) || 1))
      const scale = Math.max(1.5, Math.min(2.3, width / 560))
      const speakerScale = scale * 0.82
      const maxTextW = Math.min(width - 96, 760)
      const rawSpeaker = sub.speaker ? String(sub.speaker) : ''
      const line = String(sub.text)
      // Wrap to at most 2 lines for clean legibility
      const words = line.split(' ')
      const lines = []
      let cur = ''
      for (const w of words) {
        const cand = cur ? `${cur} ${w}` : w
        if (this.measureText(cand, scale) <= maxTextW) {
          cur = cand
        } else {
          if (cur) lines.push(cur)
          cur = w
        }
      }
      if (cur) lines.push(cur)
      let widest = rawSpeaker ? this.measureText(rawSpeaker, speakerScale) : 0
      for (const ln of lines) widest = Math.max(widest, this.measureText(ln, scale))
      const lineH = Math.ceil(11 * scale + 5)
      const speakerH = rawSpeaker ? Math.ceil(11 * speakerScale + 6) : 0
      const boxW = Math.ceil(Math.min(width - 48, widest + 38))
      const boxH = Math.ceil(16 + speakerH + lines.length * lineH)
      const bx = Math.floor((width - boxW) * 0.5)
      const by = Math.floor(height - boxH - Math.max(106, Math.floor(height * 0.145)))
      this.pushRect(overlayVerts, bx, by, boxW, boxH, 0.02, 0.03, 0.05, 0.78 * alpha)
      this.pushRect(overlayVerts, bx, by, 3, boxH, 0.94, 0.74, 0.30, 0.90 * alpha)
      let ty = by + 8
      if (rawSpeaker) {
        const sw = this.measureText(rawSpeaker, speakerScale)
        this.pushText(overlayVerts, rawSpeaker, bx + Math.floor((boxW - sw) * 0.5), ty, speakerScale, 0.98, 0.80, 0.36, 0.98 * alpha, true)
        ty += speakerH
      }
      for (const ln of lines) {
        const lw = this.measureText(ln, scale)
        this.pushText(overlayVerts, ln, bx + Math.floor((boxW - lw) * 0.5), ty, scale, 0.96, 0.97, 0.99, 0.98 * alpha, true)
        ty += lineH
      }
    }
  }

  renderElevatorOverlay(verts, overlayVerts, width, height, state) {
    const cut = state?.elevatorCutscene
    if (!cut) return

    const phase = cut.phase || 'move'
    const p = Math.max(0, Math.min(1, Number(cut.progress) || 0))
    const elapsed = Number(cut.elapsedTotal) || 0
    const isDown = cut.direction !== 'up'

    let closedRatio = 1
    if (phase === 'close') {
      closedRatio = 1 - Math.pow(1 - p, 2.2)
    } else if (phase === 'arrive') {
      closedRatio = Math.pow(1 - p, 2.0)
    }
    closedRatio = Math.max(0, Math.min(1, closedRatio))
    if (closedRatio <= 0.004) return

    const panelW = Math.ceil(width * 0.5 * closedRatio) + 4
    const leftX = 0
    const rightX = width - panelW

    // Slight cabin shudder during high-speed travel
    const shakeY = phase === 'move' ? Math.round(Math.sin(elapsed * 42.0) * 1.5 + Math.cos(elapsed * 27.0) * 1.0) : 0

    // Outer steel brushed door leaves
    const drawDoorLeaf = (x, w, isLeft) => {
      if (w <= 0) return
      this.pushRect(overlayVerts, x, 0, w, height, 0.12, 0.14, 0.16, 0.99)
      // Subtle metallic horizontal brush bands
      const bandStep = 36
      for (let by = (shakeY % bandStep) - bandStep; by < height; by += bandStep) {
        this.pushRect(overlayVerts, x, by, w, 12, 0.145, 0.165, 0.19, 0.55)
      }
      // Vertical recessed structural groove
      const grooveX = isLeft ? Math.max(x + 12, x + w - 42) : Math.min(x + w - 24, x + 30)
      if (w > 56) {
        this.pushRect(overlayVerts, grooveX, 0, 12, height, 0.09, 0.105, 0.12, 0.9)
      }
      // Inner rubber bumper seal & specular edge at meeting seam
      const seamX = isLeft ? x + w - 10 : x
      this.pushRect(overlayVerts, seamX, 0, 10, height, 0.05, 0.055, 0.06, 0.98)
      const trimX = isLeft ? x + w - 13 : x + 10
      this.pushRect(overlayVerts, trimX, 0, 3, height, 0.34, 0.38, 0.42, 0.85)
    }

    drawDoorLeaf(leftX, panelW, true)
    drawDoorLeaf(rightX, panelW, false)

    // Side shaft observation windows + scrolling shaft light bars when nearly/fully closed
    if (closedRatio > 0.72) {
      const slitAlpha = Math.min(1, (closedRatio - 0.72) / 0.28)
      const slitW = Math.max(22, Math.min(44, Math.floor(width * 0.032)))
      const slitH = Math.max(200, Math.floor(height * 0.56))
      const slitY = Math.floor((height - slitH) * 0.5) + shakeY
      const slitXs = [
        Math.floor(width * 0.14 - slitW * 0.5),
        Math.floor(width * 0.86 - slitW * 0.5),
      ]
      const speedPx = phase === 'move' ? 560 : (phase === 'close' ? 90 : 120)
      const scrollDir = isDown ? -1 : 1
      const barPeriod = 110
      const scrollOffset = ((elapsed * speedPx * scrollDir) % barPeriod + barPeriod) % barPeriod

      for (const sx of slitXs) {
        this.pushRect(overlayVerts, sx - 6, slitY - 6, slitW + 12, slitH + 12, 0.07, 0.08, 0.09, 0.96 * slitAlpha)
        this.pushRect(overlayVerts, sx, slitY, slitW, slitH, 0.015, 0.018, 0.025, 0.99 * slitAlpha)
        for (let ly = slitY - barPeriod + scrollOffset; ly < slitY + slitH; ly += barPeriod) {
          const y0 = Math.max(slitY + 2, Math.floor(ly))
          const y1 = Math.min(slitY + slitH - 2, Math.floor(ly + 24))
          if (y1 <= y0) continue
          const isLockdown = cut.targetDimension === 'lockdown'
          const lCol = isLockdown ? [0.98, 0.22, 0.20] : (isDown ? [0.95, 0.68, 0.26] : [0.34, 0.92, 0.78])
          this.pushRect(overlayVerts, sx + 4, y0, slitW - 8, y1 - y0, lCol[0], lCol[1], lCol[2], 0.82 * slitAlpha)
        }
        this.pushOutline(overlayVerts, sx, slitY, slitW, slitH, 2, 0.26, 0.30, 0.34, 0.9 * slitAlpha)
      }
    }

    // Center digital elevator car console
    const cardAlpha = Math.min(1, closedRatio * 1.25)
    const cardW = Math.min(width - 48, 440)
    const cardH = 164
    const cardX = Math.floor((width - cardW) * 0.5)
    const cardY = Math.floor((height - cardH) * 0.5) + shakeY
    const accent = isDown ? [0.94, 0.68, 0.24] : [0.28, 0.92, 0.62]
    const dimAccent = isDown ? [0.46, 0.33, 0.12] : [0.14, 0.45, 0.30]

    this.pushRect(overlayVerts, cardX, cardY, cardW, cardH, 0.03, 0.035, 0.045, 0.94 * cardAlpha)
    this.pushOutline(overlayVerts, cardX, cardY, cardW, cardH, 2, accent[0], accent[1], accent[2], 0.92 * cardAlpha)
    this.pushOutline(overlayVerts, cardX + 5, cardY + 5, cardW - 10, cardH - 10, 1, dimAccent[0], dimAccent[1], dimAccent[2], 0.8 * cardAlpha)

    const statusText = phase === 'close'
      ? t('form.ui.elevator.doors_closing')
      : phase === 'arrive'
        ? t('form.ui.elevator.doors_opening')
        : isDown
          ? t('form.ui.elevator.transit_down')
          : t('form.ui.elevator.transit_up')
    this.pushTextCenteredFit(overlayVerts, statusText, width * 0.5, cardY + 18, cardW - 36, 1.5, dimAccent[0] * 1.6, dimAccent[1] * 1.6, dimAccent[2] * 1.6, cardAlpha, true, 1.0)

    const floorLabel = t('form.ui.elevator.floor_label', { floor: cut.floorLabel || '00' })
    this.pushTextCenteredFit(overlayVerts, floorLabel, width * 0.5, cardY + 46, cardW - 40, 3.0, accent[0], accent[1], accent[2], cardAlpha, true, 1.4)

    // Animated directional chevrons on left & right of console
    const chevronCount = 3
    const activeChev = Math.floor(elapsed * 6) % chevronCount
    const chevGlyph = isDown ? 'V' : '^'
    for (let ci = 0; ci < chevronCount; ci++) {
      const litIdx = isDown ? ci : (chevronCount - 1 - ci)
      const isLit = phase === 'move' && litIdx === activeChev
      const col = isLit ? accent : dimAccent
      const cy = cardY + 42 + ci * 16
      this.pushTextCentered(overlayVerts, chevGlyph, cardX + 26, cy, 1.6, col[0], col[1], col[2], cardAlpha)
      this.pushTextCentered(overlayVerts, chevGlyph, cardX + cardW - 26, cy, 1.6, col[0], col[1], col[2], cardAlpha)
    }

    const destText = isDown ? t('form.ui.elevator.dest_hotel') : t('form.ui.elevator.dest_main')
    this.pushTextCenteredFit(overlayVerts, destText, width * 0.5, cardY + 96, cardW - 36, 1.5, 0.86, 0.90, 0.94, cardAlpha, true, 1.0)

    // Progress bar along bottom of card
    const barW = cardW - 56
    const barH = 10
    const barX = cardX + 28
    const barY = cardY + cardH - 28
    const overallProgress = phase === 'close'
      ? p * 0.18
      : phase === 'move'
        ? 0.18 + p * 0.64
        : 0.82 + p * 0.18
    this.pushRect(overlayVerts, barX, barY, barW, barH, 0.06, 0.07, 0.09, 0.96 * cardAlpha)
    this.pushOutline(overlayVerts, barX, barY, barW, barH, 1, dimAccent[0], dimAccent[1], dimAccent[2], 0.9 * cardAlpha)
    const fillW = Math.max(0, Math.round((barW - 4) * Math.max(0, Math.min(1, overallProgress))))
    if (fillW > 0) {
      this.pushRect(overlayVerts, barX + 2, barY + 2, fillW, barH - 4, accent[0], accent[1], accent[2], 0.95 * cardAlpha)
    }
  }

  // ARCADE CABINET CRT SCREEN
  renderArcadeScreen(verts, overlayVerts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, 0, 0, 0, 0.72)

    const arc = state.arcade
    if (!arc) return
    const game = ARCADE_GAME_BY_ID.get(arc.gameId) || ARCADE_GAMES[0]
    const scoresMap = state.arcadeHighScores || {}
    const board = Array.isArray(scoresMap[game.id]) ? scoresMap[game.id] : game.defaultHighScores
    const topScore = Math.max(board[0]?.score || 0, arc.score || 0)
    const nowTime = state.time || 0

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(920, width - 24)
    const boxH = Math.min(586, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.arcade.title'), 0.98)

    const padX = bx + 20
    const innerW = boxW - 40

    // Single-Game Cabinet Marquee Header
    const tabY = by + 48
    const tabH = 30
    this.pushRect(verts, padX, tabY, innerW, tabH, 0.02, 0.06, 0.03, 0.96)
    this.pushOutline(verts, padX, tabY, innerW, tabH, 1, ...C_GREEN, 0.95)
    this.pushTextCenteredFit(
      verts,
      `${game.title}  //  ${game.tagline}`,
      cx,
      tabY + 8,
      innerW - 24,
      1.7,
      ...C_GREEN,
      1.0,
      true,
      1.1
    )

    const contentY = tabY + tabH + 12
    const footH = 40
    const contentH = by + boxH - footH - contentY

    const sideW = Math.max(246, Math.min(286, Math.floor(innerW * 0.31)))
    const crtBayW = innerW - sideW - 14
    const crtBayX = padX
    const sideX = crtBayX + crtBayW + 14

    // Left / Center CRT Monitor Bezel
    this.pushRect(verts, crtBayX, contentY, crtBayW, contentH, 0.015, 0.03, 0.02, 0.98)
    this.pushOutline(verts, crtBayX, contentY, crtBayW, contentH, 2, ...C_GREEN, 1.0)

    const scaleX = (crtBayW - 16) / CRT_W
    const scaleY = (contentH - 16) / CRT_H
    const scale = Math.max(1.0, Math.min(scaleX, scaleY))
    const dispW = Math.round(CRT_W * scale)
    const dispH = Math.round(CRT_H * scale)
    const sx0 = Math.floor(crtBayX + (crtBayW - dispW) * 0.5)
    const sy0 = Math.floor(contentY + (contentH - dispH) * 0.5)

    // CRT Phosphor Glass Backdrop
    this.pushRect(verts, sx0, sy0, dispW, dispH, 0.01, 0.035, 0.018, 1.0)
    this.pushOutline(verts, sx0 - 1, sy0 - 1, dispW + 2, dispH + 2, 1, ...C_GREEN_DIM, 0.95)
    for (let sy = 4; sy < dispH; sy += 6) {
      this.pushRect(verts, sx0, sy0 + sy, dispW, 1, 0.0, 0.0, 0.0, 0.28)
    }

    // Top CRT Telemetry Strip
    const gx = (v) => sx0 + v * scale
    const gy = (v) => sy0 + v * scale
    const gw = (v) => Math.max(1, v * scale)
    const gh = (v) => Math.max(1, v * scale)

    const hudScale = Math.max(1.0, Math.min(1.6, scale * 0.62))
    this.pushText(overlayVerts, t('form.ui.arcade.score', { score: String(arc.score).padStart(4, '0') }), gx(6), gy(4), hudScale, ...C_GREEN)
    this.pushTextCentered(overlayVerts, t('form.ui.arcade.top_score', { score: String(topScore).padStart(4, '0') }), gx(CRT_W * 0.5), gy(4), hudScale, 0.96, 0.88, 0.34)
    this.pushText(overlayVerts, `${t('form.ui.arcade.wave', { wave: arc.wave })}  ${t('form.ui.arcade.lives', { lives: arc.lives })}`, gx(CRT_W - 86), gy(4), hudScale, ...C_GREEN_DIM)
    this.pushRect(verts, gx(4), gy(15), gw(CRT_W - 8), 1, ...C_GREEN_DARK, 0.95)

    const st = arc.state
    if (st) {
      if (arc.gameId === 'astro_blitz') {
        // Shield Bunkers
        for (const sh of st.shields || []) {
          if (sh.hp <= 0) continue
          const ratio = sh.hp / 4
          this.pushRect(overlayVerts, gx(sh.x), gy(sh.y), gw(22), gh(8 * ratio + 2), 0.14, 0.58 + 0.38 * ratio, 0.24, 0.96)
        }
        // UFO Bonus Saucer
        if (st.ufo) {
          this.pushRect(overlayVerts, gx(st.ufo.x), gy(st.ufo.y + 2), gw(16), gh(5), 0.98, 0.28, 0.42, 1.0)
          this.pushRect(overlayVerts, gx(st.ufo.x + 4), gy(st.ufo.y), gw(8), gh(3), 0.98, 0.72, 0.78, 1.0)
        }
        // Alien Invaders
        const rowCols = [
          [0.96, 0.36, 0.78],
          [0.24, 0.92, 0.92],
          [0.34, 0.98, 0.42],
        ]
        for (const al of st.aliens || []) {
          if (!al.alive) continue
          const c = rowCols[al.row % rowCols.length]
          this.pushRect(overlayVerts, gx(al.x + 1), gy(al.y + 1), gw(10), gh(6), c[0], c[1], c[2], 1.0)
          this.pushRect(overlayVerts, gx(al.x + 3), gy(al.y + 3), gw(2), gh(2), 0.02, 0.05, 0.03, 1.0)
          this.pushRect(overlayVerts, gx(al.x + 7), gy(al.y + 3), gw(2), gh(2), 0.02, 0.05, 0.03, 1.0)
          this.pushRect(overlayVerts, gx(al.x), gy(al.y + 7), gw(3), gh(2), c[0], c[1], c[2], 1.0)
          this.pushRect(overlayVerts, gx(al.x + 9), gy(al.y + 7), gw(3), gh(2), c[0], c[1], c[2], 1.0)
        }
        // Shots
        for (const s of st.shots || []) {
          this.pushRect(overlayVerts, gx(s.x - 1), gy(s.y - 4), gw(2.5), gh(7), 0.72, 1.0, 0.56, 1.0)
        }
        for (const es of st.enemyShots || []) {
          this.pushRect(overlayVerts, gx(es.x - 1), gy(es.y - 3), gw(2.5), gh(7), 0.98, 0.32, 0.28, 1.0)
        }
        // Player Cannon
        const blink = st.invulnTimer > 0 && Math.floor(nowTime * 16) % 2 === 0
        if (!blink) {
          this.pushRect(overlayVerts, gx(st.playerX), gy(161), gw(st.playerW), gh(6), ...C_GREEN, 1.0)
          this.pushRect(overlayVerts, gx(st.playerX + st.playerW * 0.5 - 2), gy(156), gw(4), gh(5), 0.72, 1.0, 0.72, 1.0)
        }
      } else if (arc.gameId === 'brick_smash') {
        for (const br of st.bricks || []) {
          if (!br.alive) continue
          const c = br.color || C_GREEN
          this.pushRect(overlayVerts, gx(br.x), gy(br.y), gw(br.w), gh(br.h), c[0], c[1], c[2], 0.96)
          this.pushRect(overlayVerts, gx(br.x + 1), gy(br.y + 1), gw(br.w - 2), gh(2), Math.min(1, c[0] + 0.22), Math.min(1, c[1] + 0.22), Math.min(1, c[2] + 0.22), 0.95)
        }
        this.pushRect(overlayVerts, gx(st.paddleX), gy(161), gw(st.paddleW), gh(6), ...C_GREEN, 1.0)
        this.pushRect(overlayVerts, gx(st.paddleX + 4), gy(162), gw(st.paddleW - 8), gh(2), 0.76, 1.0, 0.78, 1.0)
        this.pushRect(overlayVerts, gx(st.ballX - 2.5), gy(st.ballY - 2.5), gw(5), gh(5), 0.98, 0.96, 0.55, 1.0)
      } else if (arc.gameId === 'neon_viper') {
        const cellW = CRT_W / (st.cols || 24)
        const cellH = (CRT_H - 18) / (st.rows || 15)
        const topOff = 18
        // Faint grid dots
        for (let gyi = 0; gyi < st.rows; gyi++) {
          for (let gxi = 0; gxi < st.cols; gxi++) {
            if ((gxi + gyi) % 2 === 0) {
              this.pushRect(verts, gx(gxi * cellW + cellW * 0.45), gy(topOff + gyi * cellH + cellH * 0.45), gw(1), gh(1), 0.08, 0.24, 0.12, 0.55)
            }
          }
        }
        if (st.food) {
          this.pushRect(overlayVerts, gx(st.food.x * cellW + 1.5), gy(topOff + st.food.y * cellH + 1.5), gw(cellW - 3), gh(cellH - 3), 0.96, 0.28, 0.34, 1.0)
        }
        if (st.bonusFood && Math.floor(nowTime * 10) % 2 === 0) {
          this.pushRect(overlayVerts, gx(st.bonusFood.x * cellW + 1), gy(topOff + st.bonusFood.y * cellH + 1), gw(cellW - 2), gh(cellH - 2), 0.98, 0.88, 0.24, 1.0)
        }
        const snake = st.snake || []
        for (let si = snake.length - 1; si >= 0; si--) {
          const seg = snake[si]
          const isHead = si === 0
          const col = isHead ? [0.68, 1.0, 0.62] : [0.16, 0.84, 0.36]
          this.pushRect(overlayVerts, gx(seg.x * cellW + 1), gy(topOff + seg.y * cellH + 1), gw(cellW - 2), gh(cellH - 2), col[0], col[1], col[2], 1.0)
        }
      } else if (arc.gameId === 'bit_chomp') {
        const cols = st.cols || 19
        const rows = st.rows || 15
        const tileW = (CRT_W - 16) / cols
        const tileH = (CRT_H - 22) / rows
        const offX = 8
        const offY = 18
        for (let my = 0; my < rows; my++) {
          const row = st.maze?.[my]
          if (!row) continue
          for (let mx = 0; mx < cols; mx++) {
            const ch = row[mx]
            const cxTile = offX + mx * tileW
            const cyTile = offY + my * tileH
            if (ch === '#') {
              this.pushRect(verts, gx(cxTile + 0.5), gy(cyTile + 0.5), gw(tileW - 1), gh(tileH - 1), 0.08, 0.36, 0.42, 0.92)
              this.pushOutline(verts, gx(cxTile + 0.5), gy(cyTile + 0.5), gw(tileW - 1), gh(tileH - 1), 1, 0.16, 0.78, 0.64, 0.65)
            } else if (ch === '.') {
              this.pushRect(overlayVerts, gx(cxTile + tileW * 0.4), gy(cyTile + tileH * 0.4), gw(2.2), gh(2.2), 0.96, 0.94, 0.66, 0.95)
            } else if (ch === 'o' && Math.floor(nowTime * 6) % 2 === 0) {
              this.pushRect(overlayVerts, gx(cxTile + tileW * 0.25), gy(cyTile + tileH * 0.25), gw(tileW * 0.5), gh(tileH * 0.5), 0.98, 0.88, 0.34, 1.0)
            }
          }
        }
        // Ghosts
        for (const g of st.ghosts || []) {
          const gxPos = offX + g.x * tileW + 1.5
          const gyPos = offY + g.y * tileH + 1.5
          const scared = st.frightTimer > 0
          const flashWhite = scared && st.frightTimer < 2.0 && Math.floor(nowTime * 10) % 2 === 0
          const gc = flashWhite ? [0.92, 0.96, 1.0] : scared ? [0.22, 0.42, 0.98] : (g.color || [0.98, 0.32, 0.36])
          this.pushRect(overlayVerts, gx(gxPos), gy(gyPos), gw(tileW - 3), gh(tileH - 3), gc[0], gc[1], gc[2], 1.0)
          this.pushRect(overlayVerts, gx(gxPos + 2), gy(gyPos + 2), gw(2), gh(2), 0.98, 0.98, 0.98, 1.0)
          this.pushRect(overlayVerts, gx(gxPos + tileW - 7), gy(gyPos + 2), gw(2), gh(2), 0.98, 0.98, 0.98, 1.0)
        }
        // Pac Runner
        const pac = st.pac
        const pacHide = st.invulnTimer > 0 && Math.floor(nowTime * 14) % 2 === 0
        if (pac && !pacHide) {
          const pxPos = offX + pac.x * tileW + 1.5
          const pyPos = offY + pac.y * tileH + 1.5
          this.pushRect(overlayVerts, gx(pxPos), gy(pyPos), gw(tileW - 3), gh(tileH - 3), 0.98, 0.90, 0.16, 1.0)
          if (Math.sin(pac.mouth || 0) > 0) {
            const mdx = pac.dx || 1
            const mdy = pac.dy || 0
            const mxCut = mdx > 0 ? pxPos + tileW - 6.5 : mdx < 0 ? pxPos : pxPos + (tileW - 3) * 0.3
            const myCut = mdy > 0 ? pyPos + tileH - 6.5 : mdy < 0 ? pyPos : pyPos + (tileH - 3) * 0.3
            this.pushRect(overlayVerts, gx(mxCut), gy(myCut), gw(3.5), gh(3.5), 0.01, 0.035, 0.018, 1.0)
          }
        }
      }
    }

    // Attract / GameOver / Initials Modal Overlay on CRT
    if (arc.phase !== 'playing') {
      const mW = Math.min(dispW - 28, 410)
      const mH = arc.phase === 'initials' ? 214 : 154
      const mx = Math.floor(sx0 + (dispW - mW) * 0.5)
      const my = Math.floor(sy0 + (dispH - mH) * 0.5)
      this.pushRect(overlayVerts, mx, my, mW, mH, 0.01, 0.03, 0.015, 0.94)
      this.pushOutline(overlayVerts, mx, my, mW, mH, 2, ...C_GREEN, 1.0)

      if (arc.phase === 'attract') {
        this.pushTextCenteredFit(overlayVerts, game.title, mx + mW * 0.5, my + 16, mW - 24, 2.5, ...C_GREEN, 1.0, true, 1.2)
        this.pushTextCenteredFit(overlayVerts, game.tagline, mx + mW * 0.5, my + 46, mW - 24, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
        this.pushTextCenteredFit(overlayVerts, t('form.ui.arcade.press_start'), mx + mW * 0.5, my + 72, mW - 24, 1.4, 0.96, 0.90, 0.34, 1.0, true, 1.0)
        this.drawButton(overlayVerts, Math.floor(mx + (mW - 180) * 0.5), my + mH - 48, 180, 34, t('form.ui.arcade.start_game'), () => {
          state.onStartArcade?.()
          return 'equip'
        }, { textScale: 1.8 })
      } else if (arc.phase === 'gameover') {
        this.pushTextCenteredFit(overlayVerts, t('form.ui.arcade.game_over', { score: arc.score }), mx + mW * 0.5, my + 18, mW - 24, 2.0, 0.98, 0.40, 0.36, 1.0, true, 1.1)
        const rankMsg = arc.lastSubmittedRank > 0
          ? (arc.lastWasNewTop
            ? t('form.ui.toast.arcade_record_beaten', { score: arc.score, game: game.title })
            : t('form.ui.toast.arcade_new_high_score', { rank: arc.lastSubmittedRank, score: arc.score, game: game.title }))
          : game.tagline
        this.pushTextCenteredFit(overlayVerts, rankMsg, mx + mW * 0.5, my + 54, mW - 24, 1.5, ...(arc.lastSubmittedRank > 0 ? C_GREEN : C_GREEN_DIM), 1.0, true, 1.0)
        this.drawButton(overlayVerts, Math.floor(mx + (mW - 180) * 0.5), my + mH - 48, 180, 34, t('form.ui.arcade.restart'), () => {
          state.onStartArcade?.()
          return 'equip'
        }, { textScale: 1.8 })
      } else if (arc.phase === 'initials') {
        this.pushTextCenteredFit(overlayVerts, t('form.ui.arcade.enter_initials'), mx + mW * 0.5, my + 14, mW - 24, 1.7, 0.98, 0.90, 0.32, 1.0, true, 1.1)
        this.pushTextCenteredFit(overlayVerts, t('form.ui.arcade.score', { score: arc.score }), mx + mW * 0.5, my + 38, mW - 24, 1.5, ...C_GREEN, 1.0, true, 1.0)

        const chars = String(arc.initials || 'AAA').padEnd(3, 'A').slice(0, 3).split('')
        const slotW = 46
        const slotGap = 14
        const groupW = slotW * 3 + slotGap * 2
        const gx0 = Math.floor(mx + (mW - groupW) * 0.5)
        const upY = my + 62
        const chY = upY + 28
        const dnY = chY + 42

        for (let ci = 0; ci < 3; ci++) {
          const cxSlot = gx0 + ci * (slotW + slotGap)
          const selected = (arc.initialsPos || 0) === ci
          this.drawButton(overlayVerts, cxSlot, upY, slotW, 24, '^', () => {
            state.onAdjustArcadeInitial?.(ci, 1)
            return 'slot'
          }, { textScale: 1.5 })
          this.pushRect(overlayVerts, cxSlot, chY, slotW, 38, ...C_PANEL_IN, 0.98)
          this.pushOutline(overlayVerts, cxSlot, chY, slotW, 38, 2, ...(selected ? C_GREEN : C_GREEN_DIM), 1.0)
          this.pushTextCentered(overlayVerts, chars[ci], cxSlot + slotW * 0.5, chY + 9, 2.8, ...C_GREEN)
          this.clickTargets.push({
            x: cxSlot,
            y: chY,
            w: slotW,
            h: 38,
            onClick: () => {
              state.onSelectArcadeInitialPos?.(ci)
              return 'slot'
            },
          })
          this.drawButton(overlayVerts, cxSlot, dnY, slotW, 24, 'v', () => {
            state.onAdjustArcadeInitial?.(ci, -1)
            return 'slot'
          }, { textScale: 1.5 })
        }

        this.drawButton(overlayVerts, Math.floor(mx + (mW - 208) * 0.5), my + mH - 42, 208, 32, t('form.ui.arcade.save_score'), () => {
          state.onSubmitArcadeInitials?.()
          return 'equip'
        }, { textScale: 1.7 })
      }
    }

    // Right Sidebar: High Score Leaderboard & Virtual Controls
    this.pushRect(verts, sideX, contentY, sideW, contentH, ...C_PANEL_IN, 0.96)
    this.pushOutline(verts, sideX, contentY, sideW, contentH, 2, ...C_GREEN_DIM, 1.0)

    this.pushTextCenteredFit(verts, t('form.ui.arcade.high_scores'), sideX + sideW * 0.5, contentY + 12, sideW - 18, 1.6, ...C_GREEN, 1.0, true, 1.0)
    this.pushTextCenteredFit(verts, game.title, sideX + sideW * 0.5, contentY + 32, sideW - 18, 1.4, ...C_GREEN_DIM, 1.0, true, 1.0)

    const rowY0 = contentY + 56
    for (let i = 0; i < 5; i++) {
      const entry = board[i] || { initials: '---', score: 0 }
      const ry = rowY0 + i * 28
      const isTop = i === 0
      this.pushRect(verts, sideX + 10, ry, sideW - 20, 24, ...(isTop ? [0.04, 0.14, 0.05] : C_PANEL), 0.94)
      this.pushOutline(verts, sideX + 10, ry, sideW - 20, 24, 1, ...(isTop ? [0.96, 0.88, 0.28] : C_GREEN_DARK), 0.95)
      const col = isTop ? [0.98, 0.90, 0.30] : C_GREEN
      this.pushText(verts, `#${i + 1}  ${entry.initials}`, sideX + 18, ry + 6, 1.5, ...col)
      const scStr = String(entry.score).padStart(5, ' ')
      this.pushText(verts, scStr, sideX + sideW - 18 - this.measureText(scStr, 1.5), ry + 6, 1.5, ...col)
    }

    // Virtual Arcade Pad (Click/Hold for mouse/touch play)
    const padTitleY = rowY0 + 5 * 28 + 14
    this.pushTextCenteredFit(verts, t('form.ui.arcade.free_play'), sideX + sideW * 0.5, padTitleY, sideW - 16, 1.3, ...C_GREEN_DIM, 1.0, true, 1.0)

    const dSize = 36
    const dGap = 4
    const dOriginX = sideX + 18
    const dOriginY = padTitleY + 24
    const drawHoldBtn = (x, y, w, h, label, holdKey, opts = {}) => {
      this.drawButton(verts, x, y, w, h, label, () => {
        this._arcadeHold = holdKey
        this._arcadeReleaseCb = () => state.onArcadeHoldInput?.(null)
        state.onArcadeHoldInput?.(holdKey)
        return 'silent'
      }, { active: this._arcadeHold === holdKey, textScale: opts.textScale ?? 1.6 })
      this.dragTargets.push({
        x: 0,
        y: 0,
        w: width,
        h: height,
        onRelease: () => {
          this._arcadeHold = null
          state.onArcadeHoldInput?.(null)
          return 'silent'
        },
      })
    }

    drawHoldBtn(dOriginX + dSize + dGap, dOriginY, dSize, dSize, '^', 'up')
    drawHoldBtn(dOriginX, dOriginY + dSize + dGap, dSize, dSize, '<', 'left')
    drawHoldBtn(dOriginX + dSize + dGap, dOriginY + dSize + dGap, dSize, dSize, 'v', 'down')
    drawHoldBtn(dOriginX + (dSize + dGap) * 2, dOriginY + dSize + dGap, dSize, dSize, '>', 'right')

    const actX = dOriginX + dSize * 3 + dGap * 2 + 12
    const actW = Math.max(72, sideX + sideW - 14 - actX)
    const actionBtnLabel = arc.gameId === 'astro_blitz'
      ? 'FIRE'
      : arc.gameId === 'brick_smash'
        ? 'LAUNCH'
        : arc.gameId === 'neon_viper'
          ? 'BOOST'
          : 'ACTION'
    drawHoldBtn(actX, dOriginY, actW, dSize, actionBtnLabel, 'action', { textScale: 1.5 })
    this.drawButton(verts, actX, dOriginY + dSize + dGap, actW, dSize, arc.phase === 'playing' ? 'RESET' : 'START', () => {
      state.onStartArcade?.()
      return 'equip'
    }, { textScale: 1.4 })

    // Exit Cabinet Button
    const exitBtnY = contentY + contentH - 44
    this.drawButton(verts, sideX + 12, exitBtnY, sideW - 24, 34, t('form.ui.common.exit_esc'), () => {
      state.onCloseArcade?.()
      return 'click'
    }, { danger: true, textScale: 1.8 })

    // Footer Controls Hint
    this.pushTextCenteredFit(verts, t('form.ui.arcade.controls_hint'), cx, by + boxH - 28, innerW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
  }

  renderCustomScreen(verts, width, height, def, state) {
    const theme = def?.theme || 'terminal'
    const isHud = theme === 'hud'
    const isDanger = theme === 'danger'
    const isBackpack = theme === 'backpack'
    const accent = isDanger ? C_WARN : C_GREEN
    const accentDim = isDanger ? [0.55, 0.16, 0.12] : C_GREEN_DIM

    if (!isHud) {
      this.pushRect(verts, 0, 0, width, height, 0.0, 0.015, 0.01, 0.72)
      this.drawScanlines(verts, width, height)
    }

    const rawW = Math.max(240, Number(def?.width) || 640)
    const rawH = Math.max(180, Number(def?.height) || 440)
    const boxW = Math.min(width - 24, rawW)
    const boxH = Math.min(height - 24, rawH)
    const scaleX = boxW / rawW
    const scaleY = boxH / rawH
    const bx = Math.floor((width - boxW) * 0.5)
    const by = Math.floor((height - boxH) * 0.5)

    if (!isHud) {
      if (isBackpack) {
        this.pushRect(verts, bx, by, boxW, boxH, ...C_PACK_BODY, 0.97)
        this.pushRect(verts, bx, by, boxW, Math.round(62 * scaleY), ...C_PACK_FLAP, 0.98)
        this.pushOutline(verts, bx, by, boxW, boxH, 2, ...C_GREEN_DIM, 0.96)
        this.pushTextCenteredFit(verts, String(def?.title || def?.id || t('form.ui.custom_screen.default_title', null, 'CUSTOM SCREEN')).toUpperCase(), bx + boxW * 0.5, by + 16, boxW - 40, 2.0, ...C_GREEN, 1.0, true, 1.0)
      } else if (isDanger) {
        this.pushRect(verts, bx, by, boxW, boxH, 0.07, 0.02, 0.02, 0.96)
        this.pushOutline(verts, bx, by, boxW, boxH, 2, ...C_WARN, 0.98)
        this.pushTextCenteredFit(verts, `[==[ ${String(def?.title || def?.id || t('form.ui.custom_screen.default_alert', null, 'ALERT')).toUpperCase()} ]==]`, bx + boxW * 0.5, by + 16, boxW - 40, 2.0, ...C_WARN, 1.0, true, 1.0)
      } else {
        this.drawTerminalBox(verts, bx, by, boxW, boxH, String(def?.title || def?.id || t('form.ui.custom_screen.default_title', null, 'CUSTOM SCREEN')).toUpperCase(), 0.96)
      }
      if (def?.subtitle) {
        this.pushTextCenteredFit(verts, String(def.subtitle).toUpperCase(), bx + boxW * 0.5, by + 48, boxW - 40, 1.35, accentDim[0], accentDim[1], accentDim[2], 1.0, true, 1.0)
      }
    }

    const csState = state.customScreenState || { tabs: {}, inputs: {}, vars: {}, focusedInputId: null, selectedSlotId: null }
    const activeTabsSet = _uiActiveTabsScratch
    activeTabsSet.clear()
    const elements = Array.isArray(def?.elements) ? def.elements : []
    for (const el of elements) {
      if (el?.type === 'tabs') {
        const list = Array.isArray(el.tabs) && el.tabs.length > 0
          ? el.tabs
          : String(el.text || '').split('|').map((t) => t.trim()).filter(Boolean)
        const curTab = csState.tabs?.[el.id] || list[0]
        if (curTab) activeTabsSet.add(curTab.toLowerCase())
      }
    }

    const interpText = (str) => {
      let out = String(str ?? '')
      if (csState.vars && typeof csState.vars === 'object') {
        for (const [k, v] of Object.entries(csState.vars)) {
          out = out.replaceAll(`{${k}}`, String(v))
        }
      }
      if (state.health !== undefined) {
        const hpPct = Math.round((Math.max(0, state.health) / Math.max(1, state.maxHealth || 20)) * 100)
        out = out.replaceAll('{hp}', `${hpPct}%`)
      }
      return out.toUpperCase()
    }

    let hasExplicitClose = false
    for (const el of elements) {
      if (!el || typeof el !== 'object') continue
      if (el.visibleTab && activeTabsSet.size > 0 && !activeTabsSet.has(String(el.visibleTab).trim().toLowerCase())) {
        continue
      }
      if (el.type === 'button' && (el.action === 'close' || el.action === 'back')) {
        hasExplicitClose = true
      }

      const ex = bx + Math.round((Number(el.x) || 24) * scaleX)
      const ey = by + Math.round((Number(el.y) || 74) * scaleY)
      const ew = Math.max(20, Math.round((Number(el.w) || 180) * scaleX))
      const eh = Math.max(16, Math.round((Number(el.h) || 34) * scaleY))
      const baseColor = Array.isArray(el.color) && el.color.length >= 3
        ? el.color
        : (el.danger ? C_WARN : accent)
      const label = interpText(el.text || el.label || '')

      if (el.type === 'panel') {
        this.pushRect(verts, ex, ey, ew, eh, el.active ? 0.03 : C_PANEL_IN[0], el.active ? 0.10 : C_PANEL_IN[1], el.active ? 0.04 : C_PANEL_IN[2], 0.94)
        this.pushOutline(verts, ex, ey, ew, eh, 1, baseColor[0], baseColor[1], baseColor[2], el.active ? 0.98 : 0.72)
        if (label || el.badge) {
          this.pushLine(verts, ex, ey + 24, ex + ew, ey + 24, 1, accentDim[0], accentDim[1], accentDim[2], 0.65)
          if (label) {
            this.pushTextFit(verts, label, ex + 8, ey + 6, Math.max(20, ew - (el.badge ? 70 : 16)), 1.3, baseColor[0], baseColor[1], baseColor[2], 1.0, true, 1.0)
          }
          if (el.badge) {
            this.pushTextFit(verts, String(el.badge).toUpperCase(), ex + ew - 60, ey + 7, 54, 1.1, baseColor[0], baseColor[1], baseColor[2], 0.88, true, 1.0)
          }
        }
        if (el.subText) {
          this.pushTextFit(verts, interpText(el.subText), ex + 8, ey + 30, Math.max(20, ew - 16), 1.15, accentDim[0], accentDim[1], accentDim[2], 0.95, true, 1.0)
        }
      } else if (el.type === 'label') {
        const scale = Number(el.scale) || 1.4
        if (el.align === 'center') {
          this.pushTextCenteredFit(verts, label, ex + ew * 0.5, ey + Math.max(2, Math.floor((eh - 10) * 0.5)), ew, scale, baseColor[0], baseColor[1], baseColor[2], 1.0, true, 1.0)
        } else {
          this.pushTextFit(verts, label, ex + 2, ey + Math.max(2, Math.floor((eh - 10) * 0.5)), ew - 4, scale, baseColor[0], baseColor[1], baseColor[2], 1.0, true, 1.0)
        }
      } else if (el.type === 'bar') {
        const dynVal = el.varKey && csState.vars?.[el.varKey] !== undefined ? Number(csState.vars[el.varKey]) : Number(el.value ?? 0.65)
        const pct = Math.max(0, Math.min(1, Number.isFinite(dynVal) ? dynVal : 0.65))
        this.pushRect(verts, ex, ey, ew, eh, C_PANEL_IN[0], C_PANEL_IN[1], C_PANEL_IN[2], 0.95)
        this.pushOutline(verts, ex, ey, ew, eh, 1, baseColor[0], baseColor[1], baseColor[2], 0.85)
        const fillW = Math.max(0, Math.round((ew - 4) * pct))
        if (fillW > 0) this.pushRect(verts, ex + 2, ey + 2, fillW, eh - 4, baseColor[0], baseColor[1], baseColor[2], 0.42)
        if (fillW > 0) this.pushRect(verts, ex + 2, ey + eh - 5, fillW, 3, baseColor[0], baseColor[1], baseColor[2], 0.96)
        if (label) {
          this.pushTextFit(verts, label, ex + 8, ey + Math.max(2, Math.floor((eh - 9) * 0.5)), Math.max(20, ew - 64), 1.25, baseColor[0], baseColor[1], baseColor[2], 1.0, true, 1.0)
        }
        if (el.subText) {
          this.pushTextFit(verts, interpText(el.subText), ex + ew - 54, ey + Math.max(2, Math.floor((eh - 9) * 0.5)), 48, 1.15, baseColor[0], baseColor[1], baseColor[2], 0.9, true, 1.0)
        }
      } else if (el.type === 'slot') {
        const isSel = csState.selectedSlotId ? csState.selectedSlotId === el.id : Boolean(el.active)
        const border = isSel ? C_GREEN : (el.danger ? C_WARN : C_GREEN_DIM)
        this.pushRect(verts, ex, ey, ew, eh, isSel ? 0.04 : 0.015, isSel ? 0.16 : 0.04, isSel ? 0.06 : 0.02, 0.95)
        this.pushOutline(verts, ex, ey, ew, eh, isSel ? 2 : 1, border[0], border[1], border[2], 0.96)
        if (el.badge) this.pushTextFit(verts, String(el.badge).toUpperCase(), ex + 4, ey + 3, ew - 8, 1.0, ...C_GREEN_DIM, 0.95, true, 1.0)
        const slotTxt = String(el.slotLabel || el.text || '').toUpperCase()
        if (slotTxt) this.pushTextCenteredFit(verts, slotTxt, ex + ew * 0.5, ey + Math.floor(eh * 0.42), ew - 6, 1.15, ...accent, 1.0, true, 1.0)
        if (el.subText) this.pushTextFit(verts, String(el.subText).toUpperCase(), ex + Math.max(4, ew - 24), ey + eh - 12, 22, 1.0, ...accent, 0.9, true, 1.0)
        this.clickTargets.push({
          x: ex, y: ey, w: ew, h: eh,
          onClick: () => {
            state.onCustomScreenAction?.(def, { ...el, action: 'select_slot' })
            return 'slot'
          },
        })
      } else if (el.type === 'input') {
        const focused = csState.focusedInputId === el.id
        const curText = String(csState.inputs?.[el.id] ?? el.text ?? '').toUpperCase()
        this.pushRect(verts, ex, ey, ew, eh, 0.01, 0.03, 0.01, 0.96)
        this.pushOutline(verts, ex, ey, ew, eh, focused ? 2 : 1, ...(focused ? C_GREEN : C_GREEN_DIM), 0.96)
        this.pushTextFit(verts, curText + (focused ? '_' : ''), ex + 8, ey + Math.max(4, Math.floor((eh - 10) * 0.5)), ew - 16, 1.35, ...accent, 1.0, true, 1.0)
        this.clickTargets.push({
          x: ex, y: ey, w: ew, h: eh,
          onClick: () => {
            state.onCustomScreenAction?.(def, { ...el, action: 'focus_input' })
            return 'slot'
          },
        })
      } else if (el.type === 'tabs') {
        const tabList = Array.isArray(el.tabs) && el.tabs.length > 0
          ? el.tabs
          : String(el.text || '').split('|').map((t) => t.trim()).filter(Boolean)
        const activeTab = csState.tabs?.[el.id] || tabList[0] || ''
        const cnt = Math.max(1, tabList.length)
        const gap = 4
        const tw = Math.floor((ew - gap * (cnt - 1)) / cnt)
        for (let i = 0; i < tabList.length; i++) {
          const tx = ex + i * (tw + gap)
          const tName = tabList[i]
          const isCur = tName === activeTab
          this.drawButton(verts, tx, ey, tw, eh, String(tName).toUpperCase(), () => {
            state.onCustomScreenAction?.(def, { ...el, action: 'switch_tab', actionArg: tName })
            return 'slot'
          }, { active: isCur, textScale: 1.35 })
        }
      } else if (el.type === 'barcode') {
        this.pushRect(verts, ex, ey, ew, eh, 0.01, 0.025, 0.01, 0.95)
        this.pushOutline(verts, ex, ey, ew, eh, 1, ...C_GREEN_DIM, 0.85)
        this.drawBarcode(verts, ex + 6, ey + 4, ew - 12, Math.max(10, eh - 18), ...accent)
        if (label) {
          this.pushTextCenteredFit(verts, label, ex + ew * 0.5, ey + eh - 12, ew - 12, 1.0, ...accent, 0.85, true, 1.0)
        }
      } else if (el.type === 'oscilloscope') {
        this.pushRect(verts, ex, ey, ew, eh, 0.01, 0.03, 0.01, 0.95)
        this.pushOutline(verts, ex, ey, ew, eh, 1, ...accent, 0.85)
        this.pushLine(verts, ex + 4, ey + eh * 0.5, ex + ew - 4, ey + eh * 0.5, 1, ...C_GREEN_DIM, 0.55)
        const waveAmp = Math.max(6, eh * 0.28)
        const phase = (state.time || 0) * 3.0
        for (let sx = 4; sx < ew - 8; sx += 8) {
          const y1 = ey + eh * 0.5 + Math.sin(sx * 0.08 + phase) * waveAmp
          const y2 = ey + eh * 0.5 + Math.sin((sx + 8) * 0.08 + phase) * waveAmp
          this.pushLine(verts, ex + sx, y1, ex + sx + 8, y2, 2, ...accent, 0.95)
        }
        if (label) this.pushTextFit(verts, label, ex + 6, ey + 5, ew - 12, 1.05, ...accent, 0.85, true, 1.0)
      } else if (el.type === 'button') {
        this.drawButton(verts, ex, ey, ew, eh, label || 'ACTION', () => {
          state.onCustomScreenAction?.(def, el)
          return 'equip'
        }, { active: Boolean(el.active), danger: Boolean(el.danger), textScale: Number(el.scale) || 1.6 })
      }
    }

    if (!hasExplicitClose && !isHud) {
      this.drawButton(verts, bx + Math.floor((boxW - 180) * 0.5), by + boxH - 46, 180, 32, t('form.ui.common.close_esc'), () => {
        state.onCloseCustomScreen?.()
        return 'click'
      }, { danger: true, textScale: 1.6 })
    }
  }

  render(width, height, mode, state) {
    const gl = this.gl
    this._ringIdx = (this._ringIdx + 1) & 1
    this._colorWriteVert = 0
    this._texWriteVert = 0
    this._glyphWriteVert = 0
    const uiScale = computeUiScale(width, height, state?.settings?.uiScale)
    this.uiScale = uiScale
    const uiW = width / uiScale
    const uiH = height / uiScale

    const verts = this._verts
    const texVerts = this._texVerts
    const overlayVerts = this._overlayVerts
    const cursorTexVerts = this._cursorTexVerts
    const cursorOverlayVerts = this._cursorOverlayVerts
    const touchVerts = this._touchVerts
    verts.reset()
    texVerts.reset()
    if (texVerts.entityBuckets) {
      for (const b of texVerts.entityBuckets.values()) b.reset()
    }
    if (texVerts.uiBuckets) {
      for (const b of texVerts.uiBuckets.values()) b.reset()
    }
    if (texVerts.bgUiBuckets) {
      for (const b of texVerts.bgUiBuckets.values()) b.reset()
    }
    overlayVerts.reset()
    cursorTexVerts.reset()
    if (cursorTexVerts.entityBuckets) {
      for (const b of cursorTexVerts.entityBuckets.values()) b.reset()
    }
    if (cursorTexVerts.uiBuckets) {
      for (const b of cursorTexVerts.uiBuckets.values()) b.reset()
    }
    if (cursorTexVerts.bgUiBuckets) {
      for (const b of cursorTexVerts.bgUiBuckets.values()) b.reset()
    }
    cursorOverlayVerts.reset()
    touchVerts.reset()
    this.clickTargets.length = 0
    this.dragTargets.length = 0
    this.inventoryBounds = null
    this.skinPreviewRect = null

    if (mode === 'content_warning') {
      this.renderContentWarningScreen(verts, uiW, uiH, state)
    } else if (mode === 'main_menu') {
      this.renderMainMenu(verts, uiW, uiH, state)
    } else if (mode === 'worlds') {
      this.renderWorldsScreen(verts, uiW, uiH, state)
    } else if (mode === 'new_world') {
      this.renderNewWorldScreen(verts, uiW, uiH, state)
    } else if (mode === 'mods_select') {
      this.renderModsSelectScreen(verts, uiW, uiH, state)
    } else if (mode === 'world_settings') {
      this.renderWorldSettingsScreen(verts, uiW, uiH, state)
    } else if (mode === 'skins') {
      this.renderSkinsScreen(verts, uiW, uiH, state)
    } else if (mode === 'lan_join') {
      this.renderLanJoinScreen(verts, uiW, uiH, state)
    } else if (mode === 'settings') {
      this.renderSettingsScreen(verts, uiW, uiH, state)
    } else if (mode === 'achievements') {
      this.renderAchievementsScreen(verts, uiW, uiH, state)
    } else if (mode === 'world_loading') {
      this.renderWorldBootScreen(verts, uiW, uiH, state)
    } else if (mode === 'world_closing') {
      this.renderWorldShutdownScreen(verts, uiW, uiH, state)
    } else {
      if (!state.cutsceneHideHud && (state.strobeFlashAlpha ?? 0) > 0.005) {
        const w = Math.max(0, Math.min(1, state.strobeFlashWarmth ?? 0))
        const fr = 1.0
        const fg = 0.42 + 0.56 * w
        const fb = 0.42 + 0.56 * w
        this.pushRect(verts, 0, 0, uiW, uiH, fr, fg, fb, Math.min(0.84, state.strobeFlashAlpha))
      }

      if (!state.cutsceneHideHud && (mode === 'play' || mode === 'chat') && Array.isArray(state.nametags) && state.nametags.length > 0) {
        this.renderNametags(verts, uiW, uiH, state.nametags)
      }

      if (!state.cutsceneHideHud && (mode === 'play' || mode === 'chat') && state.inventory) {
        this.renderHotbarAndStats(verts, texVerts, overlayVerts, uiW, uiH, mode, state)
      }

      if (!state.cutsceneHideHud && (mode === 'play' || mode === 'chat')) {
        this.renderCoordinatesHud(cursorOverlayVerts, uiW, mode, state)
        this.renderFpsHud(cursorOverlayVerts, uiW, mode, state)
        this.renderRedHeatHud(cursorOverlayVerts, uiW, mode, state)
        this.renderChatOverlay(verts, cursorOverlayVerts, uiW, uiH, mode, state)
      }

      if (mode === 'play') {
        if (!state.cutsceneHideHud && state.cameraPerspective !== 'third_front') {
          const cx = Math.floor(uiW / 2)
          const cy = Math.floor(uiH / 2)
          const crosshairOverride = ModAPI.getCrosshairOverride()
          const crosshairHandled = crosshairOverride
            ? crosshairOverride({ ui: this, verts, texVerts, overlayVerts, cx, cy, width: uiW, height: uiH, state }) !== false
            : false
          if (!crosshairHandled) {
            this.pushRect(verts, cx - 9, cy - 1, 18, 2, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.9)
            this.pushRect(verts, cx - 1, cy - 9, 2, 18, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.9)
          }

          let barOffsetY = cy + 16
          const mineP = state.miningProgress ?? 0
          if (mineP > 0.01) {
            const bw = 34
            const bh = 5
            const bx = cx - Math.floor(bw / 2)
            this.pushRect(verts, bx - 1, barOffsetY - 1, bw + 2, bh + 2, 0.02, 0.04, 0.02, 0.85)
            const fillW = Math.max(1, Math.round(bw * Math.min(1, mineP)))
            this.pushRect(verts, bx, barOffsetY, fillW, bh, C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.95)
            barOffsetY += 8
          }

          const atkRatio = state.attackCooldownRatio ?? 0
          if (state.isReloadingPistol && (state.reloadProgress ?? 0) > 0.001) {
            const bw = 38
            const bh = 4
            const bx = cx - Math.floor(bw / 2)
            const prog = Math.max(0, Math.min(1, state.reloadProgress))
            this.pushRect(verts, bx - 1, barOffsetY - 1, bw + 2, bh + 2, 0.02, 0.04, 0.02, 0.85)
            const fillW = Math.max(1, Math.round(bw * prog))
            this.pushRect(verts, bx, barOffsetY, fillW, bh, C_PACK_BRASS[0], C_PACK_BRASS[1], C_PACK_BRASS[2], 0.96)
          } else if (atkRatio > 0.01) {
            const bw = 28
            const bh = 4
            const bx = cx - Math.floor(bw / 2)
            const charge = Math.max(0, Math.min(1, 1 - atkRatio))
            this.pushRect(verts, bx - 1, barOffsetY - 1, bw + 2, bh + 2, 0.02, 0.04, 0.02, 0.85)
            const fillW = Math.round(bw * charge)
            if (fillW > 0) {
              this.pushRect(verts, bx, barOffsetY, fillW, bh, 0.96, 0.72, 0.18, 0.95)
            }
          }
        }
        if (state.elevatorCutscene) {
          this.renderElevatorOverlay(verts, overlayVerts, uiW, uiH, state)
        }
        if (state.activeSubtitle || state.prologueSkipState?.canSkip || state.realityTearOverlay?.active || (state.prologueWakeFade || 0) > 0.01) {
          this.renderPrologueOverlays(verts, overlayVerts, uiW, uiH, state)
        }
        if (state.vanceBoss) {
          const vb = state.vanceBoss
          const barW = Math.min(uiW - 64, 420)
          const barH = 14
          const bx = Math.floor((uiW - barW) * 0.5)
          const jitter = vb.phase >= 2 && Math.sin((state.time || 0) * (vb.phase === 3 ? 41 : 19)) > 0.86
            ? Math.round((vb.phase === 3 ? 3 : 1.5) * Math.sin((state.time || 0) * 97))
            : 0
          const by = 26 + jitter
          const ratio = Math.max(0, Math.min(1, vb.hp / Math.max(1, vb.maxHp)))
          // Dark containment backing
          this.pushRect(overlayVerts, bx - 6, by - 22, barW + 12, barH + 30, 0.03, 0.01, 0.02, 0.82)
          this.pushOutline(overlayVerts, bx - 6, by - 22, barW + 12, barH + 30, 1, 0.82, 0.24, 0.18, vb.phase === 3 ? 0.96 : 0.72)
          // Boss name + phase badge
          const labelScale = Math.max(1.2, Math.min(1.55, uiW / 680))
          this.pushTextFit(overlayVerts, vb.name, bx, by - 17, barW - 84, labelScale, 0.98, 0.86, 0.76, 0.98, true, 0.9)
          const phaseW = this.measureText(vb.phaseLabel, labelScale * 0.82)
          this.pushText(overlayVerts, vb.phaseLabel, bx + barW - phaseW, by - 15, labelScale * 0.82, 0.98, vb.phase === 3 ? 0.34 : 0.62, 0.26, 0.96, true)
          // Health bar track + fill
          this.pushRect(overlayVerts, bx, by, barW, barH, 0.12, 0.04, 0.05, 0.96)
          const fillW = Math.round(barW * ratio)
          if (fillW > 0) {
            const fr = vb.phase === 3 ? 1.0 : (vb.phase === 2 ? 0.96 : 0.86)
            const fg = vb.phase === 3 ? 0.24 : (vb.phase === 2 ? 0.34 : 0.22)
            const fb = vb.phase === 3 ? 0.20 : 0.16
            this.pushRect(overlayVerts, bx, by, fillW, barH, fr, fg, fb, 0.98)
            this.pushRect(overlayVerts, bx, by, fillW, 3, 1.0, 0.74, 0.56, 0.45)
          }
          // Phase threshold notches (66% and 33%)
          const p1x = bx + Math.round(barW * 0.66)
          const p2x = bx + Math.round(barW * 0.33)
          this.pushRect(overlayVerts, p1x, by - 1, 2, barH + 2, 0.04, 0.02, 0.02, 0.92)
          this.pushRect(overlayVerts, p2x, by - 1, 2, barH + 2, 0.04, 0.02, 0.02, 0.92)
        }
      } else if (mode === 'inventory' && state.inventory) {
        const extraDef = Array.isArray(state.unlockedPerks) && state.unlockedPerks.includes('natural_armor') ? 2 : 0
        this.renderInventoryScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, uiW, uiH, state.inventory, extraDef, state)
      } else if (mode === 'crafting' && state.inventory) {
        this.renderCraftingScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, uiW, uiH, state)
      } else if (mode === 'chest' && state.inventory) {
        this.renderChestScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, uiW, uiH, state)
      } else if (mode === 'stove' && state.inventory && state.stove) {
        this.renderStoveScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, uiW, uiH, state)
      } else if (mode === 'corpse' && state.inventory && state.corpse) {
        this.renderCorpseScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, uiW, uiH, state)
      } else if (mode === 'npc' && state.inventory && state.npc) {
        this.renderNpcScreen(verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, uiW, uiH, state)
      } else if (mode === 'power_box') {
        this.renderPowerBoxScreen(verts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'power_calibrate') {
        this.renderPowerCalibrateScreen(verts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'safe_crack') {
        this.renderSafeCrackScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'vending') {
        this.renderVendingScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'arcade') {
        this.renderArcadeScreen(verts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'control_panel') {
        this.renderControlPanelScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'security_panel') {
        this.renderSecurityPanelScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'override_console') {
        this.renderOverrideConsoleScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'elevator_select') {
        this.renderElevatorSelectScreen(verts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'credits') {
        this.renderCreditsScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'controller') {
        this.renderControllerScreen(verts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'computer') {
        this.renderComputerScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'journal') {
        this.renderJournalScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'lore_note') {
        this.renderLoreNoteScreen(verts, texVerts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'wall_write') {
        this.renderWallWriteScreen(verts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'binary_terminal') {
        this.renderBinaryTerminalScreen(verts, overlayVerts, uiW, uiH, state)
      } else if (mode === 'vhs_playback') {
        this.renderVhsPlaybackOverlay(verts, cursorOverlayVerts, uiW, uiH, state)
      } else if (mode === 'paused') {
        this.renderPauseMenu(verts, uiW, uiH, state)
      } else if (mode === 'dead') {
        this.renderDeathScreen(verts, uiW, uiH, state)
      } else if (typeof mode === 'string' && mode.startsWith('custom:') && state.customScreenDef) {
        this.renderCustomScreen(verts, uiW, uiH, state.customScreenDef, state)
      } else {
        const modScreen = ModAPI.getScreenOverride(mode)
        if (modScreen) {
          modScreen({ ui: this, verts, texVerts, overlayVerts, cursorTexVerts, cursorOverlayVerts, width: uiW, height: uiH, mode, state })
        }
      }
    }

    if (mode === 'play' && state.showTouchHud && state.touchLayout && !state.cutsceneHideHud) {
      this.renderTouchOverlay(touchVerts, state)
    } else if (state.showControllerCursor && !state.cutsceneHideHud && mode !== 'world_loading' && mode !== 'world_closing') {
      this.renderControllerHudPrompts(cursorOverlayVerts, uiW, uiH, mode, state)
    }

    if (mode === 'play' && (state.worldFadeInAlpha ?? 0) > 0.005) {
      this.pushRect(cursorOverlayVerts, 0, 0, uiW, uiH, 0.0, 0.0, 0.0, Math.min(1.0, state.worldFadeInAlpha))
    }

    if (state.toastText && mode !== 'world_loading' && mode !== 'world_closing') {
      const vhsFlashShowing = mode === 'vhs_playback' && (state.vhsPlayback?.signalLockFlash || 0) > 0
      if (!vhsFlashShowing) {
        let toastTopY = mode === 'vhs_playback' ? 54 : 18
        if (this.isCoordinatesHudVisible(mode, state)) toastTopY += 26 + 8
        if (this.isFpsHudVisible(mode, state)) toastTopY += 24 + 6
        if (this.isRedHeatHudVisible(mode, state)) toastTopY += 24 + 6
        this.renderToast(cursorOverlayVerts, uiW, state.toastText, toastTopY)
      }
    }
    if (state.achievementBanner && mode !== 'world_loading' && mode !== 'world_closing') {
      this.renderAchievementBanner(cursorOverlayVerts, uiW, state.achievementBanner)
    }
    if (mode !== 'play' && mode !== 'world_loading' && mode !== 'world_closing' && state.showControllerCursor) {
      const mx = Math.round(this.mouseX / uiScale)
      const my = Math.round(this.mouseY / uiScale)
      this.pushRect(cursorOverlayVerts, mx - 8, my - 2, 16, 4, 0.01, 0.03, 0.01, 0.92)
      this.pushRect(cursorOverlayVerts, mx - 2, my - 8, 4, 16, 0.01, 0.03, 0.01, 0.92)
      this.pushRect(cursorOverlayVerts, mx - 6, my - 1, 12, 2, ...C_GREEN, 1.0)
      this.pushRect(cursorOverlayVerts, mx - 1, my - 6, 2, 12, ...C_GREEN, 1.0)
    }

    if (this.skinPreviewRect && uiScale !== 1) {
      this.skinPreviewRect = {
        x: this.skinPreviewRect.x * uiScale,
        y: this.skinPreviewRect.y * uiScale,
        w: this.skinPreviewRect.w * uiScale,
        h: this.skinPreviewRect.h * uiScale,
      }
    }

    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

    if (!state.cutsceneHideHud && state.isUnderwater && (mode === 'play' || mode === 'chat' || mode === 'inventory' || mode === 'paused' || mode === 'dead' || mode === 'crafting' || mode === 'chest' || mode?.startsWith?.('mc_') || mode?.startsWith?.('custom:'))) {
      this.drawUnderwaterOverlay(width, height, state.time || 0, state.submergedFluidId || null)
    }

    if (!ModAPI.getPlayerConfig().disableBloodOverlay && !state.cutsceneHideHud && (mode === 'play' || mode === 'chat' || mode === 'inventory') && !state.isCreative) {
      const maxHp = Math.max(1, state.maxHealth ?? 20)
      const hp = Math.max(0, Math.min(maxHp, state.health ?? maxHp))
      const missingRatio = (maxHp - hp) / maxHp
      const hurtFlash = state.hurtTimer > 0 ? Math.min(1.0, state.hurtTimer / 0.35) : 0
      const redHeatRatio = (state.redInSector && (state.redAlarmHeat ?? 0) >= 30)
        ? Math.min(1.0, ((state.redAlarmHeat ?? 0) - 30) / 70)
        : 0
      const bloodSeverity = Math.min(1.0, Math.max(missingRatio, redHeatRatio * 0.45))
      if (bloodSeverity > 0.001 || hurtFlash > 0.001) {
        this.drawBloodOverlay(width, height, bloodSeverity, hurtFlash, state.time || 0)
      }
    }

    this.drawColorBatch(verts, uiW, uiH)
    this.drawTexBatch(texVerts, uiW, uiH)
    this.drawColorBatch(overlayVerts, uiW, uiH)
    this.drawTexBatch(cursorTexVerts, uiW, uiH)
    this.drawColorBatch(cursorOverlayVerts, uiW, uiH)
    this.drawColorBatch(touchVerts, width, height)

    gl.disable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE)
  }

  getControllerBadgeStyle(rawInput) {
    const norm = normalizeControllerInput(rawInput)
    if (norm === 'a') {
      return { fill: [0.16, 0.72, 0.30], border: [0.46, 0.96, 0.58], text: [1.0, 1.0, 1.0] }
    }
    if (norm === 'b') {
      return { fill: [0.80, 0.18, 0.20], border: [0.98, 0.46, 0.46], text: [1.0, 1.0, 1.0] }
    }
    if (norm === 'x') {
      return { fill: [0.16, 0.50, 0.88], border: [0.44, 0.78, 1.0], text: [1.0, 1.0, 1.0] }
    }
    if (norm === 'y') {
      return { fill: [0.88, 0.66, 0.12], border: [1.0, 0.88, 0.40], text: [0.05, 0.06, 0.03] }
    }
    if (norm === 'lt' || norm === 'rt' || norm === 'lb' || norm === 'rb') {
      return { fill: [0.08, 0.15, 0.10], border: [0.44, 0.88, 0.54], text: [0.94, 1.0, 0.95] }
    }
    return { fill: [0.07, 0.11, 0.08], border: [0.56, 0.78, 0.62], text: [0.92, 0.98, 0.93] }
  }

  measureControllerPromptRow(prompt) {
    const badgeScale = 1.2
    const labelScale = 1.35
    const badgeText = Array.isArray(prompt.dualInput)
      ? `${formatControllerButtonLabel(prompt.dualInput[0], true)}/${formatControllerButtonLabel(prompt.dualInput[1], true)}`
      : formatControllerButtonLabel(prompt.input, true)
    const badgeW = Math.max(20, Math.ceil(this.measureText(badgeText, badgeScale)) + 8)
    const labelW = Math.ceil(this.measureText(prompt.label, labelScale))
    const rowH = 22
    const pillW = badgeW + 8 + labelW + 10
    return { pillW, rowH, badgeW, badgeText, badgeScale, labelScale, labelW }
  }

  drawControllerPromptRow(verts, x, y, prompt, { alignRight = false } = {}) {
    const m = this.measureControllerPromptRow(prompt)
    const rx = alignRight ? x - m.pillW : x
    const ry = y
    const badgeH = 16
    const by = ry + Math.floor((m.rowH - badgeH) / 2)
    const bx = alignRight ? rx + m.pillW - m.badgeW - 4 : rx + 4
    const tx = alignRight ? rx + 6 : bx + m.badgeW + 7
    const ty = ry + Math.floor((m.rowH - 7 * m.labelScale) / 2)
    const style = this.getControllerBadgeStyle(Array.isArray(prompt.dualInput) ? prompt.dualInput[0] : prompt.input)

    this.pushRect(verts, rx, ry, m.pillW, m.rowH, 0.01, 0.025, 0.015, 0.72)
    this.pushOutline(verts, rx, ry, m.pillW, m.rowH, 1, 0.16, 0.34, 0.20, 0.78)
    this.pushRect(verts, bx, by, m.badgeW, badgeH, style.fill[0], style.fill[1], style.fill[2], 0.98)
    this.pushOutline(verts, bx, by, m.badgeW, badgeH, 1, style.border[0], style.border[1], style.border[2], 0.96)
    this.pushTextCentered(verts, m.badgeText, bx + m.badgeW / 2, by + Math.floor((badgeH - 7 * m.badgeScale) / 2), m.badgeScale, style.text[0], style.text[1], style.text[2])

    const textCol = prompt.accentCol || [0.92, 0.98, 0.92]
    this.pushText(verts, prompt.label, tx, ty, m.labelScale, textCol[0], textCol[1], textCol[2])
    return m
  }

  renderControllerHudPrompts(verts, width, height, mode, state) {
    const s = state.settings || {}

    if (mode === 'play') {
      const ctx = state.controllerHudContext || {}
      const leftPrompts = [
        { input: getControllerBinding(s, 'inventory'), label: t('form.ui.hud.ctrl_inventory') },
        {
          input: getControllerBinding(s, 'jump'),
          label: state.flyMode ? t('form.ui.hud.ctrl_ascend') : t('form.ui.hud.ctrl_jump'),
        },
        {
          input: getControllerBinding(s, 'sneak'),
          label: state.flyMode ? t('form.ui.hud.ctrl_descend') : t('form.ui.hud.ctrl_sneak'),
        },
        {
          dualInput: [getControllerBinding(s, 'hotbarPrev'), getControllerBinding(s, 'hotbarNext')],
          label: t('form.ui.hud.ctrl_hotbar'),
        },
      ]

      const rightPrompts = []
      if (ctx.attackAction === 'shoot') {
        rightPrompts.push({ input: getControllerBinding(s, 'attack'), label: t('form.ui.hud.ctrl_shoot') })
      } else if (ctx.attackAction === 'attack') {
        rightPrompts.push({ input: getControllerBinding(s, 'attack'), label: t('form.ui.hud.ctrl_attack') })
      } else if (ctx.attackAction === 'mine') {
        rightPrompts.push({ input: getControllerBinding(s, 'attack'), label: t('form.ui.hud.ctrl_mine') })
      }

      if (ctx.useAction === 'pickup') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_pickup') })
      } else if (ctx.useAction === 'open') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_open') })
      } else if (ctx.useAction === 'eat') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_eat') })
      } else if (ctx.useAction === 'drink') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_drink') })
      } else if (ctx.useAction === 'read') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_read') })
      } else if (ctx.useAction === 'watch') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_watch') })
      } else if (ctx.useAction === 'write') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_write') })
      } else if (ctx.useAction === 'throw') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_throw') })
      } else if (ctx.useAction === 'place') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_place') })
      } else if (ctx.useAction === 'light_on') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_light_on'), accentCol: C_GREEN })
      } else if (ctx.useAction === 'light_off') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_light_off'), accentCol: C_PACK_BRASS })
      } else if (ctx.useAction === 'stand') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_stand') })
      } else if (ctx.useAction === 'use') {
        rightPrompts.push({ input: getControllerBinding(s, 'use'), label: t('form.ui.hud.ctrl_use') })
      }

      if (ctx.isReloading) {
        rightPrompts.push({ input: getControllerBinding(s, 'reload'), label: t('form.ui.hud.ctrl_reloading'), accentCol: C_PACK_BRASS })
      } else if (ctx.canReload) {
        rightPrompts.push({ input: getControllerBinding(s, 'reload'), label: t('form.ui.hud.ctrl_reload'), accentCol: C_PACK_BRASS })
      }

      if (state.canFly && rightPrompts.length < 4) {
        rightPrompts.push({
          input: getControllerBinding(s, 'fly'),
          label: t('form.ui.hud.ctrl_fly'),
          accentCol: state.flyMode ? C_GREEN : null,
        })
      }
      if (rightPrompts.length < 3) {
        rightPrompts.push({ input: getControllerBinding(s, 'drop'), label: t('form.ui.hud.ctrl_drop') })
      }
      if (rightPrompts.length < 3) {
        rightPrompts.push({ input: getControllerBinding(s, 'pause'), label: t('form.ui.hud.ctrl_pause') })
      }

      const inv = state.inventory
      const hotbarCount = typeof inv?.getHotbarCount === 'function' ? inv.getHotbarCount() : 9
      const hudOverrideActive = Boolean(ModAPI.getHudOverride())
      const stepY = 25
      if (hudOverrideActive) {
        const gap = 6
        const maxAvailBarW = Math.max(360, width - 36)
        const slotSize = Math.min(52, Math.floor((maxAvailBarW - (hotbarCount - 1) * gap) / hotbarCount))
        const barW = hotbarCount * slotSize + (hotbarCount - 1) * gap
        const barX = Math.floor(width / 2 - barW / 2)
        const narrowWindow = barX < 200
        if (narrowWindow) {
          for (let i = 0; i < leftPrompts.length; i++) {
            this.drawControllerPromptRow(verts, 14, 14 + i * stepY, leftPrompts[i], { alignRight: false })
          }
          const barY = height - slotSize - 18
          const rightBaseY = Math.max(18, barY - 76)
          for (let i = 0; i < rightPrompts.length; i++) {
            const idx = rightPrompts.length - 1 - i
            this.drawControllerPromptRow(verts, width - 14, rightBaseY - idx * stepY, rightPrompts[i], { alignRight: true })
          }
        } else {
          const bottomEdge = height - 18
          for (let i = 0; i < leftPrompts.length; i++) {
            const rowFromBottom = leftPrompts.length - 1 - i
            this.drawControllerPromptRow(verts, 18, bottomEdge - 22 - rowFromBottom * stepY, leftPrompts[i], { alignRight: false })
          }
          for (let i = 0; i < rightPrompts.length; i++) {
            const rowFromBottom = rightPrompts.length - 1 - i
            this.drawControllerPromptRow(verts, width - 18, bottomEdge - 22 - rowFromBottom * stepY, rightPrompts[i], { alignRight: true })
          }
        }
      } else {
        const dock = computeVanillaHotbarMetrics(width, height, hotbarCount, false)
        const dockRight = dock.bounds.x + dock.bounds.w
        const leftBaseY = Math.max(18, dock.bounds.y - 28)
        for (let i = 0; i < leftPrompts.length; i++) {
          const rowFromBottom = leftPrompts.length - 1 - i
          this.drawControllerPromptRow(verts, 18, leftBaseY - rowFromBottom * stepY, leftPrompts[i], { alignRight: false })
        }
        const rightBottomEdge = dockRight > width - 260 ? Math.max(96, dock.bounds.y - 6) : height - 18
        for (let i = 0; i < rightPrompts.length; i++) {
          const rowFromBottom = rightPrompts.length - 1 - i
          this.drawControllerPromptRow(verts, width - 18, rightBottomEdge - 22 - rowFromBottom * stepY, rightPrompts[i], { alignRight: true })
        }
      }
      return
    }

    if (mode === 'chat') return

    const menuPrompts = []
    if (mode === 'settings' || mode === 'crafting') {
      menuPrompts.push({
        dualInput: [getControllerBinding(s, 'hotbarPrev'), getControllerBinding(s, 'hotbarNext')],
        label: t('form.ui.hud.ctrl_tab'),
      })
    } else if (mode === 'worlds' || mode === 'achievements' || mode === 'skins') {
      menuPrompts.push({
        dualInput: [getControllerBinding(s, 'hotbarPrev'), getControllerBinding(s, 'hotbarNext')],
        label: t('form.ui.hud.ctrl_page'),
      })
    } else if (mode === 'arcade') {
      menuPrompts.push({
        dualInput: [getControllerBinding(s, 'hotbarPrev'), getControllerBinding(s, 'hotbarNext')],
        label: t('form.ui.hud.ctrl_hotbar'),
      })
    }

    menuPrompts.push({ input: getControllerBinding(s, 'jump'), label: t('form.ui.hud.ctrl_select') })
    if (mode !== 'dead') {
      menuPrompts.push({
        input: getControllerBinding(s, 'sneak'),
        label: mode === 'arcade' ? t('form.ui.hud.ctrl_exit') : t('form.ui.hud.ctrl_back'),
      })
    }

    let cursorX = width - 14
    const menuY = height - 30
    for (let i = menuPrompts.length - 1; i >= 0; i--) {
      const m = this.drawControllerPromptRow(verts, cursorX, menuY, menuPrompts[i], { alignRight: true })
      cursorX -= m.pillW + 8
      if (cursorX < 120) break
    }
  }

  renderTouchOverlay(verts, state) {
    const layout = state.touchLayout
    if (!layout || !Array.isArray(layout.controls)) return
    const touchState = state.touchOverlayState || {}
    const activeIds = touchState.activeIds instanceof Set ? touchState.activeIds : _EMPTY_SET
    const stickOffset = touchState.stickOffset || _ZERO_STICK

    for (let i = 0; i < layout.controls.length; i++) {
      const ctrl = layout.controls[i]
      if (ctrl.kind === 'dpadZone') continue

      if (ctrl.kind === 'stick') {
        const cx = ctrl.cx
        const cy = ctrl.cy
        const r = ctrl.radius
        this.pushRect(verts, ctrl.x, ctrl.y, ctrl.w, ctrl.h, 0.04, 0.08, 0.05, 0.24)
        this.pushOutline(verts, ctrl.x, ctrl.y, ctrl.w, ctrl.h, 2, 0.45, 0.72, 0.50, 0.55)
        const knobSize = Math.round(r * 0.72)
        const maxShift = Math.max(10, r * 0.52)
        const kx = Math.round(cx + stickOffset.x * maxShift - knobSize / 2)
        const ky = Math.round(cy + stickOffset.y * maxShift - knobSize / 2)
        const moving = (stickOffset.x * stickOffset.x + stickOffset.y * stickOffset.y) > 0.0025
        const bgCol = moving ? [0.16, 0.46, 0.22] : [0.10, 0.18, 0.12]
        const bdCol = moving ? C_GREEN : [0.55, 0.78, 0.60]
        this.pushRect(verts, kx, ky, knobSize, knobSize, bgCol[0], bgCol[1], bgCol[2], moving ? 0.65 : 0.48)
        this.pushOutline(verts, kx, ky, knobSize, knobSize, 2, bdCol[0], bdCol[1], bdCol[2], 0.85)
        continue
      }

      const isActive = activeIds.has(ctrl.id) || Boolean(ctrl.active)
      const isDpad = ctrl.kind === 'dpad'
      const fill = isActive
        ? [0.16, 0.50, 0.24, 0.62]
        : isDpad
          ? [0.06, 0.10, 0.07, 0.40]
          : [0.05, 0.09, 0.06, 0.42]
      const border = isActive
        ? [C_GREEN[0], C_GREEN[1], C_GREEN[2], 0.92]
        : [0.58, 0.78, 0.62, 0.58]

      this.pushRect(verts, ctrl.x, ctrl.y, ctrl.w, ctrl.h, fill[0], fill[1], fill[2], fill[3])
      this.pushOutline(verts, ctrl.x, ctrl.y, ctrl.w, ctrl.h, isActive ? 2 : 1, border[0], border[1], border[2], border[3])

      const label = String(ctrl.label || '')
      if (label) {
        const textScale = ctrl.h <= 32 ? 1.3 : label.length >= 4 ? 1.35 : 1.65
        const textCol = isActive ? [0.96, 1.0, 0.96] : [0.82, 0.94, 0.84]
        this.pushTextCentered(
          verts,
          label,
          ctrl.x + ctrl.w * 0.5,
          ctrl.y + Math.floor((ctrl.h - 7 * textScale) / 2),
          textScale,
          textCol[0],
          textCol[1],
          textCol[2]
        )
      }
    }
  }
}
installMenuScreens(UIRenderer)
installInventoryScreens(UIRenderer)
installMinigameScreens(UIRenderer)
installSystemScreens(UIRenderer)
