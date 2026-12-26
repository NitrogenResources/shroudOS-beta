import { Registry } from '../registry.js'
import { loadBlockModel, extractBlockModelQuads, isSimpleBoxBlockModel } from '../blockbench.js'
import {
  isChestItem,
  hasChestContents,
  containerRetainsContents,
  isNestableContainerBlocked,
  getContainerSlotCount,
  isItemAllowedInContainer,
} from '../inventory.js'
import {
  CONTROL_DEFS,
  DEFAULT_CONTROLS,
  formatKeyLabel,
  CONTROLLER_ACTION_DEFS,
  DEFAULT_CONTROLLER_BINDINGS,
  formatControllerButtonLabel,
  getControllerBinding,
  normalizeControllerInput,
} from '../settings.js'
import {
  DESKTOP_PROGRAMS,
  PERK_DEFS,
  DISK_DEFS,
  getFloppyDiskDef,
  formatFloppyLabel,
  isDecryptPuzzleSolved,
  getDesktopFolders,
  searchDesktopEntries,
} from '../computer.js'
import {
  VHS_TAPE_DEFS,
  getVhsTapeDef,
  formatVhsTapeLabel,
} from '../vhs_tapes.js'
import { WALL_TEXT_INKS, WALL_TEXT_FONTS, chooseWallSpanForText } from '../wall_text.js'
import { ARCADE_GAMES, ARCADE_GAME_BY_ID, CRT_W, CRT_H } from '../arcade.js'
import { t, loadCreditsLines } from '../lang.js'
import { describeRecipeSubtitle, getWorkstationRecipesForTab } from '../crafting.js'
import { ModAPI } from '../mod_api.js'
import { UI_SCALE_STEPS } from '../touch.js'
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
  formatDuration, formatDateShort, formatClockTimestamp, formatElapsedAgo,
  _uiSelectedModsScratch,
} from './shared.js'

export function installMenuScreens(UIRendererClass) {
  class _Methods {
  renderContentWarningScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(820, width - 32)
    const maxBoxH = Math.max(300, height - 28)

    const winTitle = t('form.ui.content_warning.window_title')
    const titleText = t('form.ui.content_warning.title')
    const seizureLabel = t('form.ui.content_warning.seizure_label')
    const seizureBody = t('form.ui.content_warning.seizure_body')
    const horrorLabel = t('form.ui.content_warning.horror_label')
    const horrorBody = t('form.ui.content_warning.horror_body')
    const medicalText = t('form.ui.content_warning.medical')
    const promptText = t('form.ui.content_warning.prompt')

    const inW = boxW - 52
    const padX = 18
    const textMaxW = Math.max(180, inW - padX * 2)

    let bodyScale = 1.65
    let labelScale = 1.85
    let lineH = 19
    let labelH = 22
    let sectionGap = 12
    let cardPadY = 12
    let headerH = 98
    let footerH = 72
    let sLines = []
    let hLines = []
    let mLines = []
    let boxH = 520

    const scales = [1.65, 1.5, 1.35, 1.2, 1.05]
    for (let si = 0; si < scales.length; si++) {
      bodyScale = scales[si]
      labelScale = Math.min(2.0, bodyScale + 0.2)
      lineH = Math.ceil(7 * bodyScale) + 7
      labelH = Math.ceil(7 * labelScale) + 6
      sectionGap = bodyScale >= 1.5 ? 12 : 8
      cardPadY = bodyScale >= 1.5 ? 12 : 8
      headerH = bodyScale >= 1.5 ? 100 : 84
      footerH = bodyScale >= 1.5 ? 74 : 60

      sLines = this.wrapText(seizureBody, textMaxW, bodyScale)
      hLines = this.wrapText(horrorBody, textMaxW, bodyScale)
      mLines = this.wrapText(medicalText, textMaxW, bodyScale)

      const sCardH = cardPadY * 2 + labelH + sLines.length * lineH
      const hCardH = cardPadY * 2 + labelH + hLines.length * lineH
      const mCardH = cardPadY * 2 + mLines.length * lineH
      const neededH = headerH + sCardH + sectionGap + hCardH + sectionGap + mCardH + footerH
      if (neededH <= maxBoxH || si === scales.length - 1) {
        boxH = Math.min(maxBoxH, neededH)
        break
      }
    }

    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)
    const inX = Math.floor(cx - inW / 2)

    // Calm dark CRT frame with hazard amber/crimson title band (no strobing or flashing effects)
    this.drawTerminalBox(verts, bx, by, boxW, boxH, winTitle, 0.98)

    const bannerY = by + 48
    const bannerH = 38
    this.pushRect(verts, inX, bannerY, inW, bannerH, 0.08, 0.02, 0.02, 0.94)
    this.pushOutline(verts, inX, bannerY, inW, bannerH, 2, ...C_WARN, 0.95)
    this.pushRect(verts, inX + 2, bannerY + 2, 8, bannerH - 4, ...C_WARN, 0.95)
    this.pushRect(verts, inX + inW - 10, bannerY + 2, 8, bannerH - 4, ...C_WARN, 0.95)
    this.pushTextCenteredFit(
      verts,
      titleText,
      cx,
      bannerY + Math.floor((bannerH - 14) / 2),
      inW - 36,
      2.1,
      1.0,
      0.78,
      0.30,
      1.0,
      true,
      1.2
    )

    let curY = by + headerH

    // Section 1: Photosensitive Seizure Warning
    const sCardH = cardPadY * 2 + labelH + sLines.length * lineH
    this.pushRect(verts, inX, curY, inW, sCardH, ...C_PANEL_IN, 0.96)
    this.pushOutline(verts, inX, curY, inW, sCardH, 1, 0.92, 0.56, 0.18, 0.85)
    this.pushRect(verts, inX, curY, 4, sCardH, 0.96, 0.66, 0.20, 0.95)
    this.pushTextFit(verts, seizureLabel, inX + padX, curY + cardPadY, textMaxW, labelScale, 0.98, 0.72, 0.24, 1.0, true, 1.0)
    for (let i = 0; i < sLines.length; i++) {
      this.pushText(verts, sLines[i], inX + padX, curY + cardPadY + labelH + i * lineH, bodyScale, 0.88, 0.94, 0.88, 1.0, true)
    }
    curY += sCardH + sectionGap

    // Section 2: Psychological & Horror Content
    const hCardH = cardPadY * 2 + labelH + hLines.length * lineH
    this.pushRect(verts, inX, curY, inW, hCardH, ...C_PANEL_IN, 0.96)
    this.pushOutline(verts, inX, curY, inW, hCardH, 1, 0.92, 0.34, 0.26, 0.85)
    this.pushRect(verts, inX, curY, 4, hCardH, ...C_WARN, 0.95)
    this.pushTextFit(verts, horrorLabel, inX + padX, curY + cardPadY, textMaxW, labelScale, 0.98, 0.44, 0.34, 1.0, true, 1.0)
    for (let i = 0; i < hLines.length; i++) {
      this.pushText(verts, hLines[i], inX + padX, curY + cardPadY + labelH + i * lineH, bodyScale, 0.88, 0.94, 0.88, 1.0, true)
    }
    curY += hCardH + sectionGap

    // Section 3: Medical / Stop Playing Notice
    const mCardH = cardPadY * 2 + mLines.length * lineH
    this.pushRect(verts, inX, curY, inW, mCardH, 0.03, 0.04, 0.02, 0.95)
    this.pushOutline(verts, inX, curY, inW, mCardH, 1, ...C_GREEN_DIM, 0.85)
    for (let i = 0; i < mLines.length; i++) {
      this.pushText(verts, mLines[i], inX + padX, curY + cardPadY + i * lineH, bodyScale, 0.94, 0.92, 0.74, 1.0, true)
    }

    // Acknowledge Prompt / Click Target
    const btnW = Math.min(inW, 600)
    const btnH = bodyScale >= 1.5 ? 42 : 34
    const btnX = Math.floor(cx - btnW / 2)
    const btnY = by + boxH - btnH - 16
    const promptHovered = this.isHovered(btnX, btnY, btnW, btnH)
    if (promptHovered) {
      this.pushRect(verts, btnX, btnY, btnW, btnH, ...C_GREEN, 0.94)
      this.pushOutline(verts, btnX, btnY, btnW, btnH, 2, ...C_GREEN, 1.0)
      this.pushTextCenteredFit(verts, promptText, cx, btnY + Math.floor((btnH - 13) / 2), btnW - 24, 1.85, ...C_TEXT_DARK, 1.0, false, 1.0)
    } else {
      this.pushRect(verts, btnX, btnY, btnW, btnH, ...C_PANEL_IN, 0.96)
      this.pushOutline(verts, btnX, btnY, btnW, btnH, 2, ...C_GREEN_DIM, 0.95)
      this.pushTextCenteredFit(verts, promptText, cx, btnY + Math.floor((btnH - 13) / 2), btnW - 24, 1.85, ...C_GREEN, 1.0, true, 1.0)
    }

    const ackClick = () => {
      state.onAcknowledgeContentWarning?.()
      return 'silent'
    }
    this.clickTargets.push({ x: btnX, y: btnY, w: btnW, h: btnH, onClick: ackClick })
    this.clickTargets.push({ x: 0, y: 0, w: width, h: height, onClick: ackClick })
  }

  // MAIN MENU
  renderMainMenu(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(640, width - 24)
    const boxH = Math.min(586, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.main_menu.title'), 0.98)

    const inW = Math.min(484, boxW - 48)
    const inH = boxH - 170
    const inX = Math.floor(cx - inW / 2)
    const inY = by + 54
    this.pushRect(verts, inX, inY, inW, inH, ...C_PANEL_IN, 0.96)
    this.pushOutline(verts, inX, inY, inW, inH, 2, ...C_GREEN_DIM, 1.0)
    this.pushTextCenteredFit(verts, t('form.ui.main_menu.header'), cx, inY + 12, inW - 24, 2, ...C_GREEN, 1.0, true, 1.0)

    const worldCount = String(state.worldCount ?? 0).padStart(2, '0')
    const achUnlocked = String(state.achievementSummary?.unlockedCount ?? 0).padStart(2, '0')
    const achTotal = String(state.achievementSummary?.totalCount ?? 0).padStart(2, '0')
    this.pushTextFit(verts, t('form.ui.main_menu.sys'), inX + 20, inY + 38, inW - 40, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    this.pushTextFit(verts, t('form.ui.main_menu.worlds', { worldCount, achUnlocked, achTotal }), inX + 20, inY + 54, inW - 40, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    this.pushTextFit(verts, t('form.ui.main_menu.status'), inX + 20, inY + 70, inW - 40, 1.5, ...C_GREEN, 1.0, true, 1.0)

    const btnW = Math.min(368, inW - 40)
    const btnX = Math.floor(cx - btnW / 2)

    // Editable Player Name Row
    const nameY = inY + 92
    const nameActive = state.activeMainField === 'player_name'
    const nameLabelW = 128
    const nameInputX = btnX + nameLabelW
    const nameInputW = btnW - nameLabelW
    this.pushTextFit(verts, t('form.ui.menu.player_name'), btnX, nameY + 11, nameLabelW - 8, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    this.pushRect(verts, nameInputX, nameY, nameInputW, 34, ...C_PANEL, 0.96)
    this.pushOutline(verts, nameInputX, nameY, nameInputW, 34, 2, ...(nameActive ? C_GREEN : C_GREEN_DIM), 1.0)
    this.clickTargets.push({
      x: nameInputX,
      y: nameY,
      w: nameInputW,
      h: 34,
      onClick: () => {
        state.onFocusMainField?.('player_name')
        return 'slot'
      },
    })
    const nameDisp = (state.playerNameInput ?? state.settings?.playerName ?? 'Explorer') + (nameActive ? '_' : '')
    const nameFit = this.fitTextAndTruncate(nameDisp, nameInputW - 18, 2, 1.2)
    this.pushText(verts, nameFit.text, nameInputX + 10, nameY + Math.floor((34 - 7 * nameFit.scale) / 2), nameFit.scale, ...C_GREEN)

    const rowGap = Math.max(46, Math.floor((inH - 134) / 5))
    const btnH = Math.min(40, rowGap - 6)
    const btnTop = inY + 136
    this.drawButton(verts, btnX, btnTop, btnW, btnH, t('form.ui.main_menu.play_worlds'), state.onOpenWorlds, { textScale: 2 })

    const halfGap = 10
    const halfW = Math.floor((btnW - halfGap) / 2)
    this.drawButton(verts, btnX, btnTop + rowGap, halfW, btnH, t('form.ui.menu.join_lan'), state.onOpenLanJoin, { textScale: 2 })
    this.drawButton(verts, btnX + halfW + halfGap, btnTop + rowGap, btnW - halfW - halfGap, btnH, t('form.ui.menu.skins'), state.onOpenSkins, { textScale: 2 })

    this.drawButton(verts, btnX, btnTop + rowGap * 2, btnW, btnH, t('form.ui.main_menu.achievements', { achUnlocked, achTotal }), state.onOpenAchievements, { textScale: 2 })
    this.drawButton(verts, btnX, btnTop + rowGap * 3, btnW, btnH, t('form.ui.main_menu.settings'), state.onOpenSettings, { textScale: 2 })
    this.drawButton(verts, btnX, btnTop + rowGap * 4, btnW, btnH, t('form.ui.main_menu.quit'), state.onQuit, { danger: true, textScale: 2 })

    this.drawBarcode(verts, cx, by + boxH - 104)
    this.pushTextCenteredFit(verts, t('form.ui.main_menu.prompt'), cx, by + boxH - 28, boxW - 36, 2, ...C_GREEN, 1.0, true, 1.0)
  }

  // SKINS MANAGER
  renderSkinsScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(820, width - 24)
    const boxH = Math.min(560, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.skins.title'), 0.98)

    const padX = bx + 26
    const innerY = by + 56
    const footY = by + boxH - 58

    // Left 3D Model Preview Bay
    const prevW = Math.min(246, Math.floor(boxW * 0.33))
    const prevH = Math.max(204, footY - 84 - innerY)
    const prevX = padX
    const prevY = innerY
    this.pushRect(verts, prevX, prevY, prevW, prevH, ...C_PANEL_IN, 0.98)
    this.pushOutline(verts, prevX, prevY, prevW, prevH, 2, ...C_GREEN_DIM, 1.0)
    this.skinPreviewRect = { x: prevX + 4, y: prevY + 4, w: prevW - 8, h: prevH - 8 }

    const skins = Array.isArray(state.skins) ? state.skins : []
    const activeId = state.selectedSkin || 'default'
    const activeSkin = skins.find((s) => s.id === activeId) || skins[0]
    const activeName = activeSkin?.nameKey
      ? t(activeSkin.nameKey)
      : (activeSkin?.builtin ? t('form.ui.skins.default_name') : (activeSkin?.name || t('form.ui.skins.default_name')))
    const activeModel = activeSkin?.model === 'female' ? 'female' : 'classic'
    const activeModelLabel = t(activeModel === 'female' ? 'form.ui.skins.model_female' : 'form.ui.skins.model_classic')
    this.pushTextCenteredFit(verts, activeName, prevX + prevW / 2, prevY + prevH + 8, prevW, 2, ...C_GREEN, 1.0, true, 1.0)
    this.drawButton(
      verts,
      prevX + 14,
      prevY + prevH + 28,
      prevW - 28,
      28,
      t('form.ui.skins.model_badge', { model: activeModelLabel }),
      () => state.onToggleSkinModel?.(activeSkin?.id || activeId),
      { active: activeModel === 'female', textScale: 1.35 }
    )
    this.pushTextCenteredFit(verts, t('form.ui.skins.format_hint'), prevX + prevW / 2, prevY + prevH + 62, prevW, 1, ...C_GREEN_DIM, 1.0, true, 1.0)

    // Right Column: Import Controls + Skin List
    const rightX = prevX + prevW + 20
    const rightW = bx + boxW - 26 - rightX

    this.pushTextFit(verts, t('form.ui.skins.path_label'), rightX, innerY, rightW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    const importModel = state.skinImportModel === 'female' ? 'female' : 'classic'
    const importModelLabel = t(importModel === 'female' ? 'form.ui.skins.model_female' : 'form.ui.skins.model_classic')
    const modelBtnW = 122
    const importW = 82
    const browseW = 104
    const inputW = Math.max(96, rightW - modelBtnW - importW - browseW - 18)
    const inputY = innerY + 18
    const pathFocused = state.activeSkinField === 'path'

    this.pushRect(verts, rightX, inputY, inputW, 36, ...C_PANEL_IN, 0.95)
    this.pushOutline(verts, rightX, inputY, inputW, 36, 2, ...(pathFocused ? C_GREEN : C_GREEN_DIM), 1.0)
    this.clickTargets.push({
      x: rightX,
      y: inputY,
      w: inputW,
      h: 36,
      onClick: () => {
        state.onFocusSkinPath?.()
        return 'slot'
      },
    })
    let dispPath = state.skinImportPath || ''
    if (!dispPath && !pathFocused) {
      this.pushTextFit(verts, t('form.ui.skins.path_placeholder'), rightX + 8, inputY + 12, inputW - 16, 1.4, ...C_GREEN_DIM, 0.75, true, 1.0)
    } else {
      const suffix = pathFocused ? '_' : ''
      while (dispPath.length > 0 && this.measureText(dispPath + suffix, 1.4) > inputW - 18) {
        dispPath = dispPath.slice(1)
      }
      this.pushText(verts, dispPath + suffix, rightX + 8, inputY + 12, 1.4, ...C_GREEN)
    }

    this.drawButton(
      verts,
      rightX + inputW + 6,
      inputY,
      modelBtnW,
      36,
      t('form.ui.skins.import_model', { model: importModelLabel }),
      state.onToggleImportModel,
      { active: importModel === 'female', textScale: 1.3 }
    )
    this.drawButton(verts, rightX + inputW + modelBtnW + 12, inputY, importW, 36, t('form.ui.skins.import'), state.onImportSkinPath, { textScale: 1.45 })
    this.drawButton(verts, rightX + inputW + modelBtnW + importW + 18, inputY, browseW, 36, t('form.ui.skins.browse'), state.onBrowseSkin, { textScale: 1.45 })

    if (state.skinStatusMsg) {
      const msgCol = state.skinStatusError ? C_WARN : C_GREEN
      this.pushTextFit(verts, state.skinStatusMsg, rightX, inputY + 44, rightW, 1.5, ...msgCol, 1.0, true, 1.0)
    }

    // Skin List
    const listTop = inputY + 68
    const listAvailH = Math.max(120, footY - 12 - listTop)
    const pageSize = 4
    const totalPages = Math.max(1, Math.ceil(skins.length / pageSize))
    const page = Math.max(0, Math.min(totalPages - 1, state.skinPage || 0))
    const slice = skins.slice(page * pageSize, (page + 1) * pageSize)
    const rowGap = 8
    const rowH = Math.min(62, Math.floor((listAvailH - (pageSize - 1) * rowGap) / pageSize))

    for (let i = 0; i < slice.length; i++) {
      const sk = slice[i]
      const ry = listTop + i * (rowH + rowGap)
      const isSelected = sk.id === activeId
      this.pushRect(verts, rightX, ry, rightW, rowH, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, rightX, ry, rightW, rowH, isSelected ? 2 : 1, ...(isSelected ? C_GREEN : C_GREEN_DIM), 1.0)

      const skLabel = sk.nameKey ? t(sk.nameKey) : (sk.builtin ? t('form.ui.skins.default_name') : sk.name)
      const modW = 76
      const selW = 90
      const delW = 58
      const btnAreaW = sk.builtin ? (modW + selW + 16) : (modW + selW + delW + 22)
      const nameMaxW = Math.max(96, rightW - btnAreaW - 20)
      const nameFit = this.fitTextAndTruncate(skLabel, nameMaxW, 1.9, 1.15)
      this.pushText(verts, nameFit.text, rightX + 12, ry + Math.floor((rowH - 7 * nameFit.scale) / 2), nameFit.scale, ...C_GREEN)

      const skModel = sk.model === 'female' ? 'female' : 'classic'
      const skModelLabel = t(skModel === 'female' ? 'form.ui.skins.model_female' : 'form.ui.skins.model_classic')
      const rightEdge = rightX + rightW - 10
      const delX = rightEdge - delW
      const selX = sk.builtin ? (rightEdge - selW) : (delX - 6 - selW)
      const modX = selX - 6 - modW
      const btnY = ry + Math.floor((rowH - 34) / 2)

      this.drawButton(
        verts,
        modX,
        btnY,
        modW,
        34,
        skModelLabel,
        () => state.onToggleSkinModel?.(sk.id),
        { active: skModel === 'female', textScale: 1.3 }
      )
      this.drawButton(
        verts,
        selX,
        btnY,
        selW,
        34,
        isSelected ? t('form.ui.skins.active') : t('form.ui.skins.select'),
        () => state.onSelectSkin?.(sk.id),
        { active: isSelected, textScale: 1.45 }
      )
      if (!sk.builtin) {
        this.drawButton(
          verts,
          delX,
          btnY,
          delW,
          34,
          t('form.ui.worlds.del'),
          () => state.onDeleteSkin?.(sk.id),
          { danger: true, textScale: 1.45 }
        )
      }
    }

    this.drawButton(verts, padX, footY, 130, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })
    if (totalPages > 1) {
      this.drawButton(verts, rightX, footY, 96, 42, t('form.ui.common.prev'), () => state.onChangeSkinPage?.(-1), { disabled: page === 0, textScale: 2 })
      this.pushTextCentered(verts, `${page + 1}/${totalPages}`, rightX + 134, footY + 14, 2, ...C_GREEN)
      this.drawButton(verts, rightX + 172, footY, 96, 42, t('form.ui.common.next'), () => state.onChangeSkinPage?.(1), { disabled: page >= totalPages - 1, textScale: 2 })
    }
  }

  // JOIN LAN MULTIPLAYER
  renderLanJoinScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(760, width - 24)
    const boxH = Math.min(540, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.lan.title'), 0.98)

    const padX = bx + 28
    const innerW = boxW - 56
    const addrY = by + 76
    const connW = 148
    const addrW = innerW - connW - 10
    const addrFocused = state.activeLanField === 'addr'

    this.pushTextFit(verts, t('form.ui.lan.address_label'), padX, by + 56, innerW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    this.pushRect(verts, padX, addrY, addrW, 40, ...C_PANEL_IN, 0.96)
    this.pushOutline(verts, padX, addrY, addrW, 40, 2, ...(addrFocused ? C_GREEN : C_GREEN_DIM), 1.0)
    this.clickTargets.push({
      x: padX,
      y: addrY,
      w: addrW,
      h: 40,
      onClick: () => {
        state.onFocusLanAddr?.()
        return 'slot'
      },
    })
    const addrText = (state.lanAddressInput || '') + (addrFocused ? '_' : '')
    const addrFit = this.fitTextAndTruncate(addrText, addrW - 20, 2, 1.2)
    this.pushText(verts, addrFit.text, padX + 10, addrY + Math.floor((40 - 7 * addrFit.scale) / 2), addrFit.scale, ...C_GREEN)

    this.drawButton(verts, padX + addrW + 10, addrY, connW, 40, t('form.ui.lan.connect'), state.onConnectLanManual, { textScale: 2 })

    if (state.lanStatusMsg) {
      const col = state.lanStatusError ? C_WARN : C_GREEN
      this.pushTextFit(verts, state.lanStatusMsg, padX, addrY + 48, innerW, 1.5, ...col, 1.0, true, 1.0)
    }

    const listLabelY = addrY + 70
    this.pushTextFit(verts, t('form.ui.lan.discovered'), padX, listLabelY, innerW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

    const footY = by + boxH - 60
    const listY = listLabelY + 20
    const listH = Math.max(150, footY - 12 - listY)
    const servers = Array.isArray(state.lanServers) ? state.lanServers : []

    if (servers.length === 0) {
      this.pushRect(verts, padX, listY, innerW, listH, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, padX, listY, innerW, listH, 2, ...C_GREEN_DIM, 1.0)
      this.pushTextCenteredFit(verts, t('form.ui.lan.scanning'), cx, listY + Math.floor(listH / 2) - 18, innerW - 32, 2, ...C_GREEN, 1.0, true, 1.2)
      this.pushTextCenteredFit(verts, t('form.ui.lan.scanning_hint'), cx, listY + Math.floor(listH / 2) + 12, innerW - 32, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    } else {
      const rowH = 68
      const maxRows = Math.max(1, Math.floor((listH + 8) / (rowH + 8)))
      const shown = servers.slice(0, maxRows)
      for (let i = 0; i < shown.length; i++) {
        const srv = shown[i]
        const ry = listY + i * (rowH + 8)
        this.pushRect(verts, padX, ry, innerW, rowH, ...C_PANEL_IN, 0.96)
        this.pushOutline(verts, padX, ry, innerW, rowH, 2, ...C_GREEN_DIM, 1.0)

        const textMaxW = Math.max(120, innerW - 148)
        const titleStr = `${srv.worldName}  [${srv.hostName}]`
        const titleFit = this.fitTextAndTruncate(titleStr, textMaxW, 2, 1.2)
        this.pushText(verts, titleFit.text, padX + 14, ry + 12, titleFit.scale, ...C_GREEN)

        const metaStr = t('form.ui.lan.server_meta', {
          addr: srv.address,
          players: srv.players,
          max: srv.maxPlayers,
        })
        this.pushTextFit(verts, metaStr, padX + 14, ry + 40, textMaxW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

        this.drawButton(verts, padX + innerW - 122, ry + 14, 108, 40, t('form.ui.lan.join'), () => state.onJoinLanServer?.(srv), { textScale: 2 })
      }
    }

    this.drawButton(verts, padX, footY, 130, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })
    this.drawButton(verts, padX + innerW - 170, footY, 170, 42, t('form.ui.lan.refresh'), state.onRefreshLan, { textScale: 2 })
  }

  // SAVED WORLDS
  renderWorldsScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(760, width - 24)
    const boxH = Math.min(520, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.worlds.title'), 0.98)

    const worlds = state.worlds || []
    const pageSize = 4
    const totalPages = Math.max(1, Math.ceil(worlds.length / pageSize))
    const page = Math.max(0, Math.min(totalPages - 1, state.worldPage || 0))
    const startIdx = page * pageSize
    const slice = worlds.slice(startIdx, startIdx + pageSize)

    const listX = bx + 28
    const listW = boxW - 56
    const rowH = 74
    const listStartY = by + 64

    if (worlds.length === 0) {
      this.pushRect(verts, listX, listStartY, listW, 290, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, listX, listStartY, listW, 290, 2, ...C_GREEN_DIM, 1.0)
      this.pushTextCenteredFit(verts, t('form.ui.worlds.empty_title'), cx, listStartY + 115, listW - 32, 2.5, ...C_GREEN, 1.0, true, 1.2)
      this.pushTextCenteredFit(verts, t('form.ui.worlds.empty_hint'), cx, listStartY + 150, listW - 32, 2, ...C_GREEN_DIM, 1.0, true, 1.0)
    } else {
      slice.forEach((w, idx) => {
        const ry = listStartY + idx * (rowH + 10)
        this.pushRect(verts, listX, ry, listW, rowH, ...C_PANEL_IN, 0.95)
        this.pushOutline(verts, listX, ry, listW, rowH, 2, ...C_GREEN_DIM, 1.0)

        const textMaxW = Math.max(120, listW - 316)
        const nameFit = this.fitTextAndTruncate(w.name || t('form.ui.worlds.untitled'), textMaxW, 2.5, 1.4)
        this.pushText(verts, nameFit.text, listX + 16, ry + 14, nameFit.scale, ...C_GREEN)
        const modCount = Array.isArray(w.mods) ? w.mods.length : 0
        const subBase = t('form.ui.worlds.meta', {
          last: formatDateShort(w.lastPlayed),
          time: formatDuration(w.playTimeSeconds),
          seed: w.seed,
        })
        const sub = w.isModded
          ? `${subBase}  ${t('form.ui.worlds.modded_tag', { count: modCount })}`
          : subBase
        const subFit = this.fitTextAndTruncate(sub, textMaxW, 1.5, 1.0)
        this.pushText(verts, subFit.text, listX + 16, ry + 44, subFit.scale, ...(w.isModded ? C_PACK_BRASS : C_GREEN_DIM))

        this.drawButton(verts, listX + listW - 300, ry + 16, 88, 42, t('form.ui.worlds.load'), () => state.onLoadWorld(w), { textScale: 2 })
        this.drawButton(verts, listX + listW - 204, ry + 16, 112, 42, t('form.ui.worlds.settings'), () => state.onOpenWorldSettings?.(w), { textScale: 1.5 })
        const confirming = state.confirmDeleteId === w.id
        this.drawButton(
          verts,
          listX + listW - 84,
          ry + 16,
          72,
          42,
          confirming ? t('form.ui.worlds.sure') : t('form.ui.worlds.del'),
          () => state.onDeleteWorld(w.id),
          { danger: true, active: confirming, textScale: 2 }
        )
      })
    }

    const footY = by + boxH - 64
    this.drawButton(verts, listX, footY, 130, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })

    if (totalPages > 1) {
      this.drawButton(verts, listX + 146, footY, 94, 42, t('form.ui.common.prev'), () => state.onChangePage(-1), { disabled: page === 0, textScale: 2 })
      this.pushTextCentered(verts, `${page + 1}/${totalPages}`, listX + 275, footY + 14, 2, ...C_GREEN)
      this.drawButton(verts, listX + 310, footY, 94, 42, t('form.ui.common.next'), () => state.onChangePage(1), { disabled: page >= totalPages - 1, textScale: 2 })
    }

    this.drawButton(verts, listX + listW - 220, footY, 220, 42, t('form.ui.worlds.new_world'), state.onOpenNewWorld, { textScale: 2 })
  }

  // NEW WORLD
  renderNewWorldScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(640, width - 24)
    const boxH = Math.min(540, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.new_world.title'), 0.98)

    const fieldX = bx + 36
    const fieldW = boxW - 72

    const nameActive = state.activeField === 'name'
    this.pushTextFit(verts, t('form.ui.new_world.name_label'), fieldX, by + 62, fieldW, 2, ...C_GREEN_DIM, 1.0, true, 1.0)
    this.pushRect(verts, fieldX, by + 84, fieldW, 42, ...C_PANEL_IN, 0.95)
    this.pushOutline(verts, fieldX, by + 84, fieldW, 42, 2, ...(nameActive ? C_GREEN : C_GREEN_DIM), 1.0)
    this.clickTargets.push({ x: fieldX, y: by + 84, w: fieldW, h: 42, onClick: () => state.onFocusField('name') })
    const nameLabel = (state.draftName || '') + (nameActive ? '_' : '')
    const nameFit = this.fitTextAndTruncate(nameLabel, fieldW - 28, 2.5, 1.4)
    this.pushText(verts, nameFit.text, fieldX + 14, by + 84 + Math.floor((42 - 7 * nameFit.scale) / 2), nameFit.scale, ...C_GREEN)

    const seedActive = state.activeField === 'seed'
    this.pushTextFit(verts, t('form.ui.new_world.seed_label'), fieldX, by + 142, fieldW, 2, ...C_GREEN_DIM, 1.0, true, 1.0)
    const seedBoxW = fieldW - 134
    this.pushRect(verts, fieldX, by + 164, seedBoxW, 42, ...C_PANEL_IN, 0.95)
    this.pushOutline(verts, fieldX, by + 164, seedBoxW, 42, 2, ...(seedActive ? C_GREEN : C_GREEN_DIM), 1.0)
    this.clickTargets.push({ x: fieldX, y: by + 164, w: seedBoxW, h: 42, onClick: () => state.onFocusField('seed') })
    const seedLabel = (state.draftSeed || '') + (seedActive ? '_' : '')
    const seedFit = this.fitTextAndTruncate(seedLabel, seedBoxW - 28, 2.5, 1.4)
    this.pushText(verts, seedFit.text, fieldX + 14, by + 164 + Math.floor((42 - 7 * seedFit.scale) / 2), seedFit.scale, ...C_GREEN)

    this.drawButton(verts, fieldX + fieldW - 122, by + 164, 122, 42, t('form.ui.new_world.rnd_seed'), state.onRandomSeed, { textScale: 2 })

    // Modded World toggle + Mod Selector card
    const isModded = Boolean(state.draftIsModded)
    const selectedModCount = Array.isArray(state.draftSelectedModIds) ? state.draftSelectedModIds.length : 0
    const modBoxY = by + 224
    const modBoxH = 74
    this.pushRect(verts, fieldX, modBoxY, fieldW, modBoxH, ...C_PANEL_IN, 0.95)
    this.pushOutline(verts, fieldX, modBoxY, fieldW, modBoxH, 1, ...(isModded ? C_GREEN : C_GREEN_DIM), 1.0)

    const typeBtnW = Math.min(220, Math.floor(fieldW * 0.42))
    this.drawButton(
      verts,
      fieldX + 12,
      modBoxY + 15,
      typeBtnW,
      44,
      isModded ? t('form.ui.new_world.type_modded') : t('form.ui.new_world.type_standard'),
      state.onToggleNewWorldModded,
      { active: isModded, textScale: 1.5 }
    )

    const modRightX = fieldX + typeBtnW + 24
    const modRightW = Math.max(120, fieldW - typeBtnW - 36)
    if (isModded) {
      this.drawButton(
        verts,
        modRightX,
        modBoxY + 10,
        modRightW,
        36,
        t('form.ui.new_world.select_mods', { count: selectedModCount }),
        state.onOpenModSelector,
        { active: selectedModCount > 0, textScale: 1.5 }
      )
      const modHint = selectedModCount > 0
        ? t('form.ui.new_world.mods_count', { count: selectedModCount })
        : t('form.ui.new_world.mods_empty')
      this.pushTextFit(
        verts,
        modHint,
        modRightX,
        modBoxY + 53,
        modRightW,
        1.2,
        ...(selectedModCount > 0 ? C_GREEN : C_PACK_BRASS),
        1.0,
        true,
        0.9
      )
    } else {
      this.pushTextFit(
        verts,
        t('form.ui.new_world.type_standard_hint'),
        modRightX,
        modBoxY + 31,
        modRightW,
        1.3,
        ...C_GREEN_DIM,
        1.0,
        true,
        0.95
      )
    }

    // World Settings preview card + open button
    const ws = state.draftWorldSettings || {}
    const wsBoxY = by + 312
    const wsBoxH = 104
    this.pushRect(verts, fieldX, wsBoxY, fieldW, wsBoxH, ...C_PANEL_IN, 0.95)
    this.pushOutline(verts, fieldX, wsBoxY, fieldW, wsBoxH, 1, ...C_GREEN_DIM, 1.0)

    const wsBtnW = Math.min(220, Math.floor(fieldW * 0.42))
    this.drawButton(verts, fieldX + 12, wsBoxY + 30, wsBtnW, 44, t('form.ui.new_world.world_settings'), state.onOpenNewWorldSettings, { textScale: 1.5 })

    const sumX = fieldX + wsBtnW + 24
    const sumW = Math.max(120, fieldW - wsBtnW - 36)
    const modeLabel = ws.gameMode === 'creative' ? t('form.ui.settings.creative') : t('form.ui.settings.survival')
    const cheatsLabel = ws.cheatsEnabled ? t('form.ui.common.on') : t('form.ui.common.off')
    const keepLabel = ws.keepInventory ? t('form.ui.common.on') : t('form.ui.common.off')
    const coordsLabel = ws.showCoordinates ? t('form.ui.common.on') : t('form.ui.common.off')
    const achDisabled = Boolean(ws.cheatsEnabled || ws.gameMode === 'creative' || ws.achievementsDisabled || isModded)

    this.pushTextFit(
      verts,
      t('form.ui.new_world.summary_top', { mode: modeLabel, cheats: cheatsLabel }),
      sumX,
      wsBoxY + 16,
      sumW,
      1.5,
      ...C_GREEN,
      1.0,
      true,
      1.0
    )
    this.pushTextFit(
      verts,
      t('form.ui.new_world.summary_mid', { keep: keepLabel, coords: coordsLabel }),
      sumX,
      wsBoxY + 42,
      sumW,
      1.5,
      ...C_GREEN_DIM,
      1.0,
      true,
      1.0
    )
    this.pushTextFit(
      verts,
      achDisabled ? t('form.ui.new_world.ach_off') : t('form.ui.new_world.ach_on'),
      sumX,
      wsBoxY + 70,
      sumW,
      1.5,
      ...(achDisabled ? C_WARN : C_GREEN),
      1.0,
      true,
      1.0
    )

    const footY = by + boxH - 64
    this.drawButton(verts, fieldX, footY, 160, 46, t('form.ui.common.cancel'), state.onCancel, { textScale: 2 })
    this.drawButton(verts, fieldX + fieldW - 260, footY, 260, 46, t('form.ui.new_world.create'), state.onCreateWorld, { textScale: 2 })
  }

  // MOD SELECTOR
  renderModsSelectScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(780, width - 24)
    const boxH = Math.min(540, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.mods.title'), 0.98)

    const mods = Array.isArray(state.availableMods) ? state.availableMods : []
    const selectedSet = _uiSelectedModsScratch
    selectedSet.clear()
    if (Array.isArray(state.draftSelectedModIds)) {
      for (let i = 0; i < state.draftSelectedModIds.length; i++) selectedSet.add(state.draftSelectedModIds[i])
    }
    const listX = bx + 28
    const listW = boxW - 56

    this.pushTextCenteredFit(
      verts,
      t('form.ui.mods.subtitle', { count: selectedSet.size }),
      cx,
      by + 48,
      listW,
      1.4,
      ...C_GREEN_DIM,
      1.0,
      true,
      1.0
    )

    const pageSize = 4
    const totalPages = Math.max(1, Math.ceil(mods.length / pageSize))
    if (!Number.isFinite(this._modsPage)) this._modsPage = 0
    this._modsPage = Math.max(0, Math.min(totalPages - 1, this._modsPage))
    const page = this._modsPage
    const slice = mods.slice(page * pageSize, page * pageSize + pageSize)
    const rowH = 78
    const listStartY = by + 76

    if (mods.length === 0) {
      this.pushRect(verts, listX, listStartY, listW, 310, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, listX, listStartY, listW, 310, 2, ...C_GREEN_DIM, 1.0)
      this.pushTextCenteredFit(verts, t('form.ui.mods.empty_title'), cx, listStartY + 122, listW - 32, 2.2, ...C_GREEN, 1.0, true, 1.1)
      this.pushTextCenteredFit(verts, t('form.ui.mods.empty_hint'), cx, listStartY + 158, listW - 32, 1.6, ...C_GREEN_DIM, 1.0, true, 1.0)
    } else {
      slice.forEach((mod, idx) => {
        const ry = listStartY + idx * (rowH + 10)
        const enabled = selectedSet.has(mod.id)
        this.pushRect(verts, listX, ry, listW, rowH, ...C_PANEL_IN, 0.95)
        this.pushOutline(verts, listX, ry, listW, rowH, enabled ? 2 : 1, ...(enabled ? C_GREEN : C_GREEN_DIM), 1.0)

        const textMaxW = Math.max(160, listW - 188)
        const titleStr = `${mod.name}  v${mod.version || '1.0.0'}`
        const titleFit = this.fitTextAndTruncate(titleStr, textMaxW, 2.0, 1.2)
        this.pushText(verts, titleFit.text, listX + 16, ry + 13, titleFit.scale, ...(enabled ? C_GREEN : C_GREEN_DIM))

        const metaStr = mod.description
          ? `${mod.author || 'Unknown'} - ${mod.description}`
          : `${mod.author || 'Unknown'} (${mod.id})`
        const metaFit = this.fitTextAndTruncate(metaStr, textMaxW, 1.35, 0.95)
        this.pushText(verts, metaFit.text, listX + 16, ry + 45, metaFit.scale, ...C_GREEN_DIM)

        this.drawButton(
          verts,
          listX + listW - 156,
          ry + 18,
          140,
          42,
          enabled ? t('form.ui.mods.enabled') : t('form.ui.mods.disabled'),
          () => state.onToggleDraftMod?.(mod.id),
          { active: enabled, textScale: 1.6 }
        )
      })
    }

    const footY = by + boxH - 64
    this.drawButton(verts, listX, footY, 120, 42, t('form.ui.mods.all_on'), state.onSelectAllDraftMods, {
      disabled: mods.length === 0,
      textScale: 1.6,
    })
    this.drawButton(verts, listX + 132, footY, 120, 42, t('form.ui.mods.clear'), state.onClearAllDraftMods, {
      disabled: selectedSet.size === 0,
      textScale: 1.6,
    })

    if (totalPages > 1) {
      this.drawButton(verts, listX + 266, footY, 84, 42, t('form.ui.common.prev'), () => {
        this._modsPage = Math.max(0, this._modsPage - 1)
      }, { disabled: page === 0, textScale: 1.6 })
      this.pushTextCentered(verts, `${page + 1}/${totalPages}`, listX + 382, footY + 14, 1.8, ...C_GREEN)
      this.drawButton(verts, listX + 414, footY, 84, 42, t('form.ui.common.next'), () => {
        this._modsPage = Math.min(totalPages - 1, this._modsPage + 1)
      }, { disabled: page >= totalPages - 1, textScale: 1.6 })
    }

    this.drawButton(verts, listX + listW - 160, footY, 160, 42, t('form.ui.mods.done'), state.onCloseModSelector, { textScale: 2 })
  }

  // WORLD SETTINGS
  renderWorldSettingsScreen(verts, width, height, state) {
    if (!state.hasActiveWorld) {
      this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    } else {
      this.pushRect(verts, 0, 0, width, height, 0.01, 0.03, 0.01, 0.80)
    }
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(760, width - 24)
    const boxH = Math.min(560, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.world_settings.title'), 0.98)

    const rowX = bx + 28
    const rowW = boxW - 56
    const ws = state.worldSettings || {}
    const isDraft = Boolean(state.worldSettingsIsDraft)
    const isCreative = ws.gameMode === 'creative'
    const cheatsOn = Boolean(ws.cheatsEnabled)
    const keepOn = Boolean(ws.keepInventory)
    const coordsOn = Boolean(ws.showCoordinates)
    const achDisabled = Boolean(ws.achievementsDisabled || cheatsOn || isCreative)
    const lockedByPast = Boolean(!isDraft && ws.achievementsDisabled && !cheatsOn && !isCreative)

    const targetLabel = t('form.ui.world_settings.target', {
      name: state.worldSettingsTargetName || t('form.ui.pause.world_default'),
    })
    this.pushTextCenteredFit(verts, targetLabel, cx, by + 48, rowW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

    // Achievements warning / status banner
    const banY = by + 68
    const banH = 54
    const banBg = achDisabled ? [0.09, 0.02, 0.02] : C_PANEL_IN
    const banBorder = achDisabled ? C_WARN : C_GREEN
    this.pushRect(verts, rowX, banY, rowW, banH, ...banBg, 0.96)
    this.pushOutline(verts, rowX, banY, rowW, banH, 2, ...banBorder, 1.0)
    const banTitle = achDisabled
      ? t('form.ui.world_settings.ach_disabled_title')
      : t('form.ui.world_settings.ach_enabled_title')
    const banDesc = achDisabled
      ? (lockedByPast
          ? t('form.ui.world_settings.ach_disabled_locked_desc')
          : t('form.ui.world_settings.ach_disabled_desc'))
      : t('form.ui.world_settings.ach_enabled_desc')
    this.pushTextCenteredFit(verts, banTitle, cx, banY + 10, rowW - 24, 2, ...(achDisabled ? C_WARN : C_GREEN), 1.0, true, 1.0)
    this.pushTextCenteredFit(verts, banDesc, cx, banY + 33, rowW - 24, 1.2, ...(achDisabled ? C_PACK_BRASS : C_GREEN_DIM), 1.0, true, 1.0)

    const rows = [
      {
        label: t('form.ui.world_settings.game_mode'),
        desc: t('form.ui.world_settings.game_mode_desc'),
        warn: true,
        value: isCreative ? t('form.ui.settings.creative') : t('form.ui.settings.survival'),
        active: isCreative,
        toggle: () => state.onUpdateWorldSetting?.('gameMode', isCreative ? 'survival' : 'creative'),
      },
      {
        label: t('form.ui.world_settings.cheats'),
        desc: t('form.ui.world_settings.cheats_desc'),
        warn: true,
        value: cheatsOn ? t('form.ui.common.on') : t('form.ui.common.off'),
        active: cheatsOn,
        toggle: () => state.onUpdateWorldSetting?.('cheatsEnabled', !cheatsOn),
      },
      {
        label: t('form.ui.world_settings.keep_inventory'),
        desc: t('form.ui.world_settings.keep_inventory_desc'),
        warn: false,
        value: keepOn ? t('form.ui.common.on') : t('form.ui.common.off'),
        active: keepOn,
        toggle: () => state.onUpdateWorldSetting?.('keepInventory', !keepOn),
      },
      {
        label: t('form.ui.world_settings.show_coords'),
        desc: t('form.ui.world_settings.show_coords_desc'),
        warn: false,
        value: coordsOn ? t('form.ui.common.on') : t('form.ui.common.off'),
        active: coordsOn,
        toggle: () => state.onUpdateWorldSetting?.('showCoordinates', !coordsOn),
      },
    ]

    const footY = by + boxH - 62
    const startY = banY + banH + 14
    const availH = Math.max(220, footY - 12 - startY)
    const rowStep = Math.min(76, Math.floor(availH / rows.length))
    const rowH = Math.max(52, rowStep - 8)
    const btnH = Math.min(40, rowH - 12)

    rows.forEach((r, i) => {
      const ry = startY + i * rowStep
      this.pushRect(verts, rowX, ry, rowW, rowH, ...C_PANEL_IN, 0.94)
      this.pushOutline(verts, rowX, ry, rowW, rowH, 1, ...C_GREEN_DIM, 1.0)

      const labelMaxW = Math.max(160, rowW - 188)
      const labelFit = this.fitTextAndTruncate(r.label, labelMaxW, 2, 1.0)
      this.pushText(verts, labelFit.text, rowX + 16, ry + 10, labelFit.scale, ...C_GREEN)

      const descCol = r.warn && !isDraft && !ws.achievementsDisabled && !r.active ? C_PACK_BRASS : C_GREEN_DIM
      this.pushTextFit(verts, r.desc, rowX + 16, ry + rowH - 20, labelMaxW, 1.2, ...descCol, 1.0, true, 1.0)

      const btnY = ry + Math.floor((rowH - btnH) / 2)
      this.drawButton(verts, rowX + rowW - 154, btnY, 138, btnH, r.value, r.toggle, {
        active: r.active,
        textScale: 2,
      })
    })

    this.drawButton(verts, cx - 95, footY, 190, 42, t('form.ui.world_settings.done'), state.onCloseWorldSettings, { textScale: 2 })
  }

  // SETTINGS
  getKeyLabel(state, action, compact = false) {
    if (state?.inputDevice === 'controller') {
      if (DEFAULT_CONTROLLER_BINDINGS[action] !== undefined) {
        return formatControllerButtonLabel(getControllerBinding(state?.settings, action), compact)
      }
      if (action === 'moveForward' || action === 'moveBackward' || action === 'moveLeft' || action === 'moveRight') {
        return 'L-STK'
      }
    }
    const raw = state?.settings?.controls?.[action] ?? DEFAULT_CONTROLS[action]
    return formatKeyLabel(raw, compact)
  }

  renderSettingsScreen(verts, width, height, state) {
    if (!state.hasActiveWorld) {
      this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    } else {
      this.pushRect(verts, 0, 0, width, height, 0.01, 0.03, 0.01, 0.80)
    }
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(780, width - 24)
    const boxH = Math.min(684, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.settings.title'), 0.98)

    const rowX = bx + 28
    const rowW = boxW - 56
    const activeTab = state.settingsTab === 'performance'
      ? 'performance'
      : state.settingsTab === 'controls'
        ? 'controls'
        : state.settingsTab === 'controller'
          ? 'controller'
          : state.settingsTab === 'touch'
            ? 'touch'
            : 'general'

    // Settings Category Tabs
    const tabY = by + 48
    const tabGap = 6
    const tabW = Math.floor((rowW - tabGap * 4) / 5)
    const tab2X = rowX + tabW + tabGap
    const tab3X = rowX + (tabW + tabGap) * 2
    const tab4X = rowX + (tabW + tabGap) * 3
    const tab5X = rowX + (tabW + tabGap) * 4
    const tab5W = rowX + rowW - tab5X
    this.drawButton(verts, rowX, tabY, tabW, 34, t('form.ui.settings.tab_general'), () => state.onSetSettingsTab?.('general'), {
      active: activeTab === 'general',
      textScale: 1.5,
    })
    this.drawButton(verts, tab2X, tabY, tabW, 34, t('form.ui.settings.tab_performance'), () => state.onSetSettingsTab?.('performance'), {
      active: activeTab === 'performance',
      textScale: 1.5,
    })
    this.drawButton(verts, tab3X, tabY, tabW, 34, t('form.ui.settings.tab_controls'), () => state.onSetSettingsTab?.('controls'), {
      active: activeTab === 'controls',
      textScale: 1.5,
    })
    this.drawButton(verts, tab4X, tabY, tabW, 34, t('form.ui.settings.tab_controller'), () => state.onSetSettingsTab?.('controller'), {
      active: activeTab === 'controller',
      textScale: 1.5,
    })
    this.drawButton(verts, tab5X, tabY, tab5W, 34, t('form.ui.settings.tab_touch'), () => state.onSetSettingsTab?.('touch'), {
      active: activeTab === 'touch',
      textScale: 1.5,
    })

    const footY = by + boxH - 58

    if (activeTab === 'performance') {
      const s = state.settings || {}
      const fpsSteps = [0, 30, 60, 120]
      const curFpsLim = fpsSteps.includes(s.fpsLimit) ? s.fpsLimit : 0
      const stepFpsLimit = (delta) => {
        const idx = Math.max(0, fpsSteps.indexOf(curFpsLim))
        const next = fpsSteps[(idx + delta + fpsSteps.length) % fpsSteps.length]
        state.onUpdateSetting?.('fpsLimit', next)
      }

      const entSteps = [0.5, 0.75, 1.0]
      const curEntDist = Number(s.entityDistance) <= 0.62 ? 0.5 : (Number(s.entityDistance) <= 0.87 ? 0.75 : 1.0)
      const stepEntDist = (delta) => {
        const idx = Math.max(0, entSteps.indexOf(curEntDist))
        const next = entSteps[(idx + delta + entSteps.length) % entSteps.length]
        state.onUpdateSetting?.('entityDistance', next)
      }

      const particleOrder = ['off', 'low', 'medium', 'high']
      const curParticle = particleOrder.includes(s.particleQuality) ? s.particleQuality : 'high'
      const stepParticles = (delta) => {
        const idx = Math.max(0, particleOrder.indexOf(curParticle))
        const next = particleOrder[(idx + delta + particleOrder.length) % particleOrder.length]
        state.onUpdateSetting?.('particleQuality', next)
      }

      const grassOrder = ['off', 'low', 'high']
      const curGrass = grassOrder.includes(s.grassQuality) ? s.grassQuality : 'high'
      const stepGrass = (delta) => {
        const idx = Math.max(0, grassOrder.indexOf(curGrass))
        const next = grassOrder[(idx + delta + grassOrder.length) % grassOrder.length]
        state.onUpdateSetting?.('grassQuality', next)
      }

      const dynamicQualOrder = ['low', 'high']
      const curDynamicQual = dynamicQualOrder.includes(s.dynamicQuality) ? s.dynamicQuality : 'high'
      const stepDynamicQual = (delta) => {
        const idx = Math.max(0, dynamicQualOrder.indexOf(curDynamicQual))
        const next = dynamicQualOrder[(idx + delta + dynamicQualOrder.length) % dynamicQualOrder.length]
        state.onUpdateSetting?.('dynamicQuality', next)
      }

      const shadowOrder = ['off', 'basic', 'high']
      const curShadow = shadowOrder.includes(s.entityShadows) ? s.entityShadows : 'high'
      const stepShadows = (delta) => {
        const idx = Math.max(0, shadowOrder.indexOf(curShadow))
        const next = shadowOrder[(idx + delta + shadowOrder.length) % shadowOrder.length]
        state.onUpdateSetting?.('entityShadows', next)
      }

      const streamOrder = ['eco', 'balanced', 'fast']
      const curStream = streamOrder.includes(s.chunkStreaming) ? s.chunkStreaming : 'balanced'
      const stepStreaming = (delta) => {
        const idx = Math.max(0, streamOrder.indexOf(curStream))
        const next = streamOrder[(idx + delta + streamOrder.length) % streamOrder.length]
        state.onUpdateSetting?.('chunkStreaming', next)
      }

      const perfRows = [
        {
          label: t('form.ui.settings.fps_limit'),
          value: curFpsLim === 0 ? t('form.ui.settings.fps_unlimited') : t('form.ui.settings.fps_value', { value: curFpsLim }),
          onMinus: () => stepFpsLimit(-1),
          onPlus: () => stepFpsLimit(1),
        },
        {
          label: t('form.ui.settings.show_fps'),
          value: s.showFps ? t('form.ui.common.on') : t('form.ui.common.off'),
          toggle: () => state.onUpdateSetting?.('showFps', !s.showFps),
          active: Boolean(s.showFps),
        },
        {
          label: t('form.ui.settings.entity_distance'),
          value: t('form.ui.settings.pct_value', { value: Math.round(curEntDist * 100) }),
          onMinus: () => stepEntDist(-1),
          onPlus: () => stepEntDist(1),
        },
        {
          label: t('form.ui.settings.entity_shadows'),
          value: t(`form.ui.settings.quality_${curShadow}`),
          onMinus: () => stepShadows(-1),
          onPlus: () => stepShadows(1),
        },
        {
          label: t('form.ui.settings.particle_quality'),
          value: t(`form.ui.settings.quality_${curParticle}`),
          onMinus: () => stepParticles(-1),
          onPlus: () => stepParticles(1),
        },
        {
          label: t('form.ui.settings.grass_quality'),
          value: t(`form.ui.settings.quality_${curGrass}`),
          onMinus: () => stepGrass(-1),
          onPlus: () => stepGrass(1),
        },
        {
          label: t('form.ui.settings.dynamic_quality'),
          value: t(`form.ui.settings.quality_${curDynamicQual}`),
          onMinus: () => stepDynamicQual(-1),
          onPlus: () => stepDynamicQual(1),
        },
        {
          label: t('form.ui.settings.chunk_streaming'),
          value: t(`form.ui.settings.stream_${curStream}`),
          onMinus: () => stepStreaming(-1),
          onPlus: () => stepStreaming(1),
        },
        {
          label: t('form.ui.settings.frustum_culling'),
          value: s.frustumCulling !== false ? t('form.ui.common.on') : t('form.ui.common.off'),
          toggle: () => state.onUpdateSetting?.('frustumCulling', !(s.frustumCulling !== false)),
          active: s.frustumCulling !== false,
        },
      ]

      const pStartY = by + 98
      const pAvailH = Math.max(260, footY - 12 - pStartY)
      const pRowStep = Math.min(54, Math.floor(pAvailH / perfRows.length))
      const pRowH = Math.max(32, pRowStep - 6)
      const pBtnH = Math.min(34, pRowH - 6)
      perfRows.forEach((r, i) => {
        const ry = pStartY + i * pRowStep
        this.pushRect(verts, rowX, ry, rowW, pRowH, ...C_PANEL_IN, 0.94)
        this.pushOutline(verts, rowX, ry, rowW, pRowH, 1, ...C_GREEN_DIM, 1.0)
        const labelFit = this.fitTextAndTruncate(r.label, Math.max(120, rowW - 236), 2, 1.0)
        this.pushText(verts, labelFit.text, rowX + 16, ry + Math.floor((pRowH - 7 * labelFit.scale) / 2), labelFit.scale, ...C_GREEN)

        const btnY = ry + Math.floor((pRowH - pBtnH) / 2)
        if (r.toggle) {
          this.drawButton(verts, rowX + rowW - 150, btnY, 134, pBtnH, r.value, r.toggle, { active: r.active, textScale: 2 })
        } else {
          this.drawButton(verts, rowX + rowW - 210, btnY, 40, pBtnH, '-', r.onMinus, { textScale: 2 })
          const valFit = this.fitTextAndTruncate(r.value, 102, 2, 1.0)
          this.pushTextCentered(verts, valFit.text, rowX + rowW - 115, ry + Math.floor((pRowH - 7 * valFit.scale) / 2), valFit.scale, ...C_GREEN)
          this.drawButton(verts, rowX + rowW - 56, btnY, 40, pBtnH, '+', r.onPlus, { textScale: 2 })
        }
      })

      this.drawButton(verts, rowX, footY, 210, 42, t('form.ui.settings.reset_defaults'), state.onResetPerformanceSettings, { danger: true, textScale: 2 })
      this.drawButton(verts, rowX + rowW - 150, footY, 150, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })
      return
    }

    if (activeTab === 'touch') {
      const s = state.settings || {}
      const modeVal = s.touchHudMode === 'on'
        ? t('form.ui.touch.mode_on')
        : s.touchHudMode === 'off'
          ? t('form.ui.touch.mode_off')
          : t('form.ui.touch.mode_auto')
      const styleVal = s.touchMoveStyle === 'stick'
        ? t('form.ui.touch.style_stick')
        : t('form.ui.touch.style_dpad')
      const tSens = Number(s.touchSensitivity ?? 1.0)
      const tScale = Number(s.touchButtonScale ?? 1.0)
      const modeOrder = ['auto', 'on', 'off']
      const stepMode = (delta) => {
        const idx = Math.max(0, modeOrder.indexOf(s.touchHudMode || 'auto'))
        const next = modeOrder[(idx + delta + modeOrder.length) % modeOrder.length]
        state.onUpdateSetting?.('touchHudMode', next)
      }

      const touchRows = [
        {
          label: t('form.ui.touch.ui_mode'),
          value: modeVal,
          onMinus: () => stepMode(-1),
          onPlus: () => stepMode(1),
        },
        {
          label: t('form.ui.touch.move_style'),
          value: styleVal,
          toggle: () => state.onUpdateSetting?.('touchMoveStyle', s.touchMoveStyle === 'stick' ? 'dpad' : 'stick'),
          active: s.touchMoveStyle === 'stick',
        },
        {
          label: t('form.ui.touch.sensitivity'),
          value: `${tSens.toFixed(1)}X`,
          onMinus: () => state.onUpdateSetting?.('touchSensitivity', Number((tSens - 0.1).toFixed(2))),
          onPlus: () => state.onUpdateSetting?.('touchSensitivity', Number((tSens + 0.1).toFixed(2))),
        },
        {
          label: t('form.ui.touch.button_scale'),
          value: `${Math.round(tScale * 100)}%`,
          onMinus: () => state.onUpdateSetting?.('touchButtonScale', Number((tScale - 0.1).toFixed(2))),
          onPlus: () => state.onUpdateSetting?.('touchButtonScale', Number((tScale + 0.1).toFixed(2))),
        },
      ]

      const tStartY = by + 104
      const tRowStep = 56
      const tRowH = 46
      const tBtnH = 34
      touchRows.forEach((r, i) => {
        const ry = tStartY + i * tRowStep
        this.pushRect(verts, rowX, ry, rowW, tRowH, ...C_PANEL_IN, 0.94)
        this.pushOutline(verts, rowX, ry, rowW, tRowH, 1, ...C_GREEN_DIM, 1.0)
        const labelFit = this.fitTextAndTruncate(r.label, Math.max(120, rowW - 236), 2, 1.0)
        this.pushText(verts, labelFit.text, rowX + 16, ry + Math.floor((tRowH - 7 * labelFit.scale) / 2), labelFit.scale, ...C_GREEN)

        const btnY = ry + Math.floor((tRowH - tBtnH) / 2)
        if (r.toggle) {
          this.drawButton(verts, rowX + rowW - 150, btnY, 134, tBtnH, r.value, r.toggle, { active: r.active, textScale: 2 })
        } else {
          this.drawButton(verts, rowX + rowW - 210, btnY, 40, tBtnH, '-', r.onMinus, { textScale: 2 })
          const valFit = this.fitTextAndTruncate(r.value, 102, 2, 1.0)
          this.pushTextCentered(verts, valFit.text, rowX + rowW - 115, ry + Math.floor((tRowH - 7 * valFit.scale) / 2), valFit.scale, ...C_GREEN)
          this.drawButton(verts, rowX + rowW - 56, btnY, 40, tBtnH, '+', r.onPlus, { textScale: 2 })
        }
      })

      this.drawButton(verts, rowX, footY, 210, 42, t('form.ui.settings.reset_defaults'), state.onResetTouchSettings, { danger: true, textScale: 2 })
      this.drawButton(verts, rowX + rowW - 150, footY, 150, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })
      return
    }

    if (activeTab === 'controls') {
      const rebindTarget = state.rebindingAction || null
      const activeDef = rebindTarget ? CONTROL_DEFS.find((d) => d.action === rebindTarget) : null
      const activeLabel = activeDef ? t(activeDef.labelKey || `form.ui.controls.action.${activeDef.action}`, null, activeDef.label) : ''
      const hintText = activeDef
        ? t('form.ui.controls.hint_rebind', { label: activeLabel })
        : t('form.ui.controls.hint_default')
      this.pushTextCenteredFit(
        verts,
        hintText,
        cx,
        by + 96,
        rowW,
        1.5,
        ...(activeDef ? C_GREEN : C_GREEN_DIM),
        1.0,
        true,
        1.0
      )

      const colGap = 14
      const colW = Math.floor((rowW - colGap) / 2)
      const s = state.settings || {}

      // Toggle Sneak & Toggle Sprint options row
      const toggleY = by + 118
      const toggleH = 34
      const toggleSneakOn = s.toggleSneak !== false
      const toggleSprintOn = s.toggleSprint !== false
      const toggleItems = [
        {
          x: rowX,
          label: t('form.ui.controls.toggle_sneak'),
          active: toggleSneakOn,
          onClick: () => state.onUpdateSetting?.('toggleSneak', !toggleSneakOn),
        },
        {
          x: rowX + colW + colGap,
          label: t('form.ui.controls.toggle_sprint'),
          active: toggleSprintOn,
          onClick: () => state.onUpdateSetting?.('toggleSprint', !toggleSprintOn),
        },
      ]
      for (const item of toggleItems) {
        this.pushRect(verts, item.x, toggleY, colW, toggleH, ...C_PANEL_IN, 0.95)
        this.pushOutline(verts, item.x, toggleY, colW, toggleH, 1, ...C_GREEN_DIM, 1.0)
        const lblFit = this.fitTextAndTruncate(item.label, Math.max(80, colW - 122), 1.5, 1.0)
        this.pushText(verts, lblFit.text, item.x + 12, toggleY + Math.floor((toggleH - 7 * lblFit.scale) / 2), lblFit.scale, ...C_GREEN)
        this.drawButton(
          verts,
          item.x + colW - 98,
          toggleY + 4,
          88,
          toggleH - 8,
          item.active ? t('form.ui.common.on') : t('form.ui.common.off'),
          item.onClick,
          { active: item.active, textScale: 1.5 }
        )
      }

      const startY = by + 160
      const availH = Math.max(220, footY - 12 - startY)
      const rowsPerCol = Math.max(7, Math.ceil(CONTROL_DEFS.length / 2))
      const rowStep = Math.min(56, Math.floor(availH / rowsPerCol))
      const rowH = Math.max(28, rowStep - 6)

      for (let i = 0; i < CONTROL_DEFS.length; i++) {
        const def = CONTROL_DEFS[i]
        const col = Math.floor(i / rowsPerCol)
        const row = i % rowsPerCol
        const rx = rowX + col * (colW + colGap)
        const ry = startY + row * rowStep
        const isRebinding = rebindTarget === def.action
        const defLabel = t(def.labelKey || `form.ui.controls.action.${def.action}`, null, def.label)

        this.pushRect(verts, rx, ry, colW, rowH, ...C_PANEL_IN, 0.95)
        this.pushOutline(verts, rx, ry, colW, rowH, isRebinding ? 2 : 1, ...(isRebinding ? C_GREEN : C_GREEN_DIM), 1.0)
        const labelFit = this.fitTextAndTruncate(defLabel, Math.max(80, colW - 136), 1.5, 1.0)
        this.pushText(verts, labelFit.text, rx + 12, ry + Math.floor((rowH - 7 * labelFit.scale) / 2), labelFit.scale, ...C_GREEN)

        const boundKey = state.settings?.controls?.[def.action] ?? DEFAULT_CONTROLS[def.action]
        const btnLabel = isRebinding
          ? t('form.ui.controls.press')
          : t('form.ui.controls.bound_key', { key: formatKeyLabel(boundKey) })
        const btnH = Math.min(34, rowH - 6)
        this.drawButton(
          verts,
          rx + colW - 116,
          ry + Math.floor((rowH - btnH) / 2),
          104,
          btnH,
          btnLabel,
          () => state.onStartRebind?.(def.action),
          { active: isRebinding, textScale: 1.5 }
        )
      }

      this.drawButton(verts, rowX, footY, 210, 42, t('form.ui.settings.reset_binds'), state.onResetControls, { danger: true, textScale: 2 })
      this.drawButton(verts, rowX + rowW - 150, footY, 150, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })
      return
    }

    if (activeTab === 'controller') {
      const s = state.settings || {}
      const connected = Boolean(state.controllerConnected)
      const statusStr = connected
        ? t('form.ui.controller.status_connected', { name: state.controllerName || 'GAMEPAD' })
        : t('form.ui.controller.status_none')
      this.pushRect(verts, rowX, by + 90, rowW, 24, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, rowX, by + 90, rowW, 24, 1, ...(connected ? C_GREEN : C_GREEN_DIM), 0.9)
      this.pushTextCenteredFit(
        verts,
        statusStr,
        cx,
        by + 97,
        rowW - 20,
        1.5,
        ...(connected ? C_GREEN : C_PACK_BRASS),
        1.0,
        true,
        1.0
      )

      // Stick Sensitivity & Deadzone side-by-side cards
      const colGap = 14
      const colW = Math.floor((rowW - colGap) / 2)
      const tuneY = by + 122
      const tuneH = 38
      const ctrlSens = s.controllerSensitivity ?? 1.0
      const ctrlDz = s.controllerDeadzone ?? 0.18

      this.pushRect(verts, rowX, tuneY, colW, tuneH, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, rowX, tuneY, colW, tuneH, 1, ...C_GREEN_DIM, 1.0)
      const sensLabelFit = this.fitTextAndTruncate(t('form.ui.controller.sensitivity'), Math.max(70, colW - 154), 1.5, 1.0)
      this.pushText(verts, sensLabelFit.text, rowX + 10, tuneY + Math.floor((tuneH - 7 * sensLabelFit.scale) / 2), sensLabelFit.scale, ...C_GREEN)
      this.drawButton(verts, rowX + colW - 138, tuneY + 5, 30, 28, '-', () => state.onUpdateSetting?.('controllerSensitivity', Number((ctrlSens - 0.1).toFixed(2))), { textScale: 1.5 })
      this.pushTextCentered(verts, `${ctrlSens.toFixed(1)}X`, rowX + colW - 73, tuneY + 13, 1.5, ...C_GREEN)
      this.drawButton(verts, rowX + colW - 38, tuneY + 5, 30, 28, '+', () => state.onUpdateSetting?.('controllerSensitivity', Number((ctrlSens + 0.1).toFixed(2))), { textScale: 1.5 })

      const rx2 = rowX + colW + colGap
      this.pushRect(verts, rx2, tuneY, colW, tuneH, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, rx2, tuneY, colW, tuneH, 1, ...C_GREEN_DIM, 1.0)
      const dzLabelFit = this.fitTextAndTruncate(t('form.ui.controller.deadzone'), Math.max(70, colW - 154), 1.5, 1.0)
      this.pushText(verts, dzLabelFit.text, rx2 + 10, tuneY + Math.floor((tuneH - 7 * dzLabelFit.scale) / 2), dzLabelFit.scale, ...C_GREEN)
      this.drawButton(verts, rx2 + colW - 138, tuneY + 5, 30, 28, '-', () => state.onUpdateSetting?.('controllerDeadzone', Number((ctrlDz - 0.02).toFixed(2))), { textScale: 1.5 })
      this.pushTextCentered(verts, `${Math.round(ctrlDz * 100)}%`, rx2 + colW - 73, tuneY + 13, 1.5, ...C_GREEN)
      this.drawButton(verts, rx2 + colW - 38, tuneY + 5, 30, 28, '+', () => state.onUpdateSetting?.('controllerDeadzone', Number((ctrlDz + 0.02).toFixed(2))), { textScale: 1.5 })

      const rebindTarget = state.rebindingControllerAction || null
      const activeDef = rebindTarget ? CONTROLLER_ACTION_DEFS.find((d) => d.action === rebindTarget) : null
      const activeLabel = activeDef ? t(activeDef.labelKey || `form.ui.controller.action.${activeDef.action}`, null, activeDef.label) : ''
      const hintText = activeDef
        ? t('form.ui.controller.hint_rebind', { label: activeLabel })
        : t('form.ui.controller.hint_default')
      this.pushTextCenteredFit(
        verts,
        hintText,
        cx,
        by + 168,
        rowW,
        1.5,
        ...(activeDef ? C_GREEN : C_GREEN_DIM),
        1.0,
        true,
        1.0
      )

      const startY = by + 190
      const availH = Math.max(220, footY - 12 - startY)
      const rowsPerCol = Math.max(7, Math.ceil(CONTROLLER_ACTION_DEFS.length / 2))
      const rowStep = Math.min(54, Math.floor(availH / rowsPerCol))
      const rowH = Math.max(28, rowStep - 6)

      for (let i = 0; i < CONTROLLER_ACTION_DEFS.length; i++) {
        const def = CONTROLLER_ACTION_DEFS[i]
        const col = Math.floor(i / rowsPerCol)
        const row = i % rowsPerCol
        const rx = rowX + col * (colW + colGap)
        const ry = startY + row * rowStep
        const isRebinding = rebindTarget === def.action
        const defLabel = t(def.labelKey || `form.ui.controller.action.${def.action}`, null, def.label)

        this.pushRect(verts, rx, ry, colW, rowH, ...C_PANEL_IN, 0.95)
        this.pushOutline(verts, rx, ry, colW, rowH, isRebinding ? 2 : 1, ...(isRebinding ? C_GREEN : C_GREEN_DIM), 1.0)
        const labelFit = this.fitTextAndTruncate(defLabel, Math.max(80, colW - 140), 1.5, 1.0)
        this.pushText(verts, labelFit.text, rx + 10, ry + Math.floor((rowH - 7 * labelFit.scale) / 2), labelFit.scale, ...C_GREEN)

        const boundBtn = s.controllerBindings?.[def.action] ?? DEFAULT_CONTROLLER_BINDINGS[def.action]
        const btnLabel = isRebinding
          ? t('form.ui.controller.press')
          : t('form.ui.controller.bound_btn', { btn: formatControllerButtonLabel(boundBtn) })
        const btnH = Math.min(34, rowH - 6)
        this.drawButton(
          verts,
          rx + colW - 122,
          ry + Math.floor((rowH - btnH) / 2),
          112,
          btnH,
          btnLabel,
          () => state.onStartControllerRebind?.(def.action),
          { active: isRebinding, textScale: 1.5 }
        )
      }

      this.drawButton(verts, rowX, footY, 210, 42, t('form.ui.settings.reset_binds'), state.onResetControllerBindings, { danger: true, textScale: 2 })
      this.drawButton(verts, rowX + rowW - 150, footY, 150, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })
      return
    }

    const s = state.settings
    const sysDefLabel = t('form.ui.settings.system_default')
    const rawDev = s.audioDevice || state.activeAudioDevice || sysDefLabel
    const cleanDev = String(rawDev).replace(/^Speakers\s*\((.+)\)$/i, '$1')

    const rows = [
      {
        label: t('form.ui.settings.master_volume'),
        value: s.masterVolume <= 0.01 ? t('form.ui.settings.mute') : `${Math.round(s.masterVolume * 100)}%`,
        onMinus: () => state.onUpdateSetting('masterVolume', Number((s.masterVolume - 0.1).toFixed(2))),
        onPlus: () => state.onUpdateSetting('masterVolume', Number((s.masterVolume + 0.1).toFixed(2))),
      },
      {
        label: t('form.ui.settings.audio_output'),
        wide: true,
        value: s.audioDevice ? cleanDev : sysDefLabel,
        onMinus: () => {
          state.onStepAudioDevice?.(-1)
          return 'silent'
        },
        onPlus: () => {
          state.onStepAudioDevice?.(1)
          return 'silent'
        },
      },
      {
        label: t('form.ui.settings.spatial_audio'),
        value: s.spatialAudio !== false ? t('form.ui.common.on') : t('form.ui.common.off'),
        toggle: () => state.onUpdateSetting('spatialAudio', !(s.spatialAudio !== false)),
        active: s.spatialAudio !== false,
      },
      {
        label: t('form.ui.settings.render_distance'),
        value: t('form.ui.settings.chunks_value', { value: s.renderDistance }),
        onMinus: () => state.onUpdateSetting('renderDistance', s.renderDistance - 1),
        onPlus: () => state.onUpdateSetting('renderDistance', s.renderDistance + 1),
      },
      ...(state.canRenderScale ? [{
        label: t('form.ui.settings.render_scale'),
        value: t('form.ui.settings.pct_value', { value: Math.round((s.renderScale ?? 1.0) * 100) }),
        onMinus: () => state.onUpdateSetting('renderScale', Number(((s.renderScale ?? 1.0) - 0.1).toFixed(2))),
        onPlus: () => state.onUpdateSetting('renderScale', Number(((s.renderScale ?? 1.0) + 0.1).toFixed(2))),
      }] : []),
      {
        label: t('form.ui.settings.ui_scale'),
        value: (Number(s.uiScale) || 0) <= 0
          ? t('form.ui.settings.ui_scale_auto')
          : t('form.ui.settings.pct_value', { value: Math.round(Number(s.uiScale) * 100) }),
        onMinus: () => {
          const cur = Number(s.uiScale) || 0
          const idx = Math.max(0, UI_SCALE_STEPS.indexOf(cur))
          const next = UI_SCALE_STEPS[(idx - 1 + UI_SCALE_STEPS.length) % UI_SCALE_STEPS.length]
          state.onUpdateSetting('uiScale', next)
        },
        onPlus: () => {
          const cur = Number(s.uiScale) || 0
          const idx = Math.max(0, UI_SCALE_STEPS.indexOf(cur))
          const next = UI_SCALE_STEPS[(idx + 1) % UI_SCALE_STEPS.length]
          state.onUpdateSetting('uiScale', next)
        },
      },
      {
        label: t('form.ui.settings.fov'),
        value: t('form.ui.settings.deg_value', { value: s.fov }),
        onMinus: () => state.onUpdateSetting('fov', s.fov - 5),
        onPlus: () => state.onUpdateSetting('fov', s.fov + 5),
      },
      {
        label: t('form.ui.settings.sensitivity'),
        value: s.sensitivity.toFixed(2),
        onMinus: () => state.onUpdateSetting('sensitivity', Number((s.sensitivity - 0.02).toFixed(2))),
        onPlus: () => state.onUpdateSetting('sensitivity', Number((s.sensitivity + 0.02).toFixed(2))),
      },
      {
        label: t('form.ui.settings.invert_y'),
        value: s.invertY ? t('form.ui.common.on') : t('form.ui.common.off'),
        toggle: () => state.onUpdateSetting('invertY', !s.invertY),
        active: s.invertY,
      },
      {
        label: t('form.ui.settings.autosave'),
        value: s.autosaveMinutes === 0 ? t('form.ui.common.off') : t('form.ui.settings.min_value', { value: s.autosaveMinutes }),
        onMinus: () => state.onStepAutosave(-1),
        onPlus: () => state.onStepAutosave(1),
      },
      {
        label: t('form.ui.settings.shader_mode'),
        value: t(`form.ui.settings.shader_${s.shaderMode === 'default' || s.shaderMode === 'dynamic' ? s.shaderMode : (s.retroShader === false ? 'default' : 'retro')}`),
        onMinus: () => {
          const order = ['default', 'retro', 'dynamic']
          const cur = order.includes(s.shaderMode) ? s.shaderMode : (s.retroShader === false ? 'default' : 'retro')
          const next = order[(order.indexOf(cur) - 1 + order.length) % order.length]
          state.onUpdateSetting('shaderMode', next)
        },
        onPlus: () => {
          const order = ['default', 'retro', 'dynamic']
          const cur = order.includes(s.shaderMode) ? s.shaderMode : (s.retroShader === false ? 'default' : 'retro')
          const next = order[(order.indexOf(cur) + 1) % order.length]
          state.onUpdateSetting('shaderMode', next)
        },
      },
    ]

    const startY = by + 94
    const availH = Math.max(320, footY - 12 - startY)
    const rowStep = Math.min(48, Math.floor(availH / rows.length))
    const rowH = Math.max(28, rowStep - 6)
    const btnH = Math.min(34, rowH - 6)

    rows.forEach((r, i) => {
      const ry = startY + i * rowStep
      this.pushRect(verts, rowX, ry, rowW, rowH, ...C_PANEL_IN, 0.94)
      this.pushOutline(verts, rowX, ry, rowW, rowH, 1, ...C_GREEN_DIM, 1.0)
      const labelMaxW = Math.max(120, rowW - (r.wide ? 336 : 236))
      const labelFit = this.fitTextAndTruncate(r.label, labelMaxW, 2, 1.0)
      this.pushText(verts, labelFit.text, rowX + 16, ry + Math.floor((rowH - 7 * labelFit.scale) / 2), labelFit.scale, ...C_GREEN)

      const btnY = ry + Math.floor((rowH - btnH) / 2)
      if (r.toggle) {
        this.drawButton(verts, rowX + rowW - 150, btnY, 134, btnH, r.value, r.toggle, { active: r.active, textScale: 2 })
      } else if (r.wide) {
        this.drawButton(verts, rowX + rowW - 310, btnY, 36, btnH, '<', r.onMinus, { textScale: 2 })
        const valFit = this.fitTextAndTruncate(r.value, 206, 1.5, 1.0)
        this.pushTextCentered(verts, valFit.text, rowX + rowW - 163, ry + Math.floor((rowH - 7 * valFit.scale) / 2), valFit.scale, ...C_GREEN)
        this.drawButton(verts, rowX + rowW - 52, btnY, 36, btnH, '>', r.onPlus, { textScale: 2 })
      } else {
        this.drawButton(verts, rowX + rowW - 210, btnY, 40, btnH, '-', r.onMinus, { textScale: 2 })
        const valFit = this.fitTextAndTruncate(r.value, 102, 2, 1.0)
        this.pushTextCentered(verts, valFit.text, rowX + rowW - 115, ry + Math.floor((rowH - 7 * valFit.scale) / 2), valFit.scale, ...C_GREEN)
        this.drawButton(verts, rowX + rowW - 56, btnY, 40, btnH, '+', r.onPlus, { textScale: 2 })
      }
    })

    this.drawButton(verts, rowX, footY, 210, 42, t('form.ui.settings.reset_defaults'), state.onResetSettings, { danger: true, textScale: 2 })
    this.drawButton(verts, rowX + rowW - 150, footY, 150, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })
  }

  // 3D ISOMETRIC BLOCKS & 2D SPRITE ITEMS

  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(UIRendererClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
