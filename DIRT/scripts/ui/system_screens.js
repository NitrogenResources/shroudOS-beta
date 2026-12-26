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
import { WALL_TEXT_INKS, WALL_TEXT_FONTS, chooseWallSpanForText, buildWallGlyphMetrics, hashWallTextKey } from '../wall_text.js'
import { ARCADE_GAMES, ARCADE_GAME_BY_ID, CRT_W, CRT_H } from '../arcade.js'
import { t, loadCreditsLines } from '../lang.js'
import { describeRecipeSubtitle, getWorkstationRecipesForTab } from '../crafting.js'
import { ModAPI } from '../mod_api.js'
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
  _uiUnlockedPerksScratch,
} from './shared.js'

let _cachedPerkValues = null

export function installSystemScreens(UIRendererClass) {
  class _Methods {
  renderPauseMenu(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, 0.01, 0.03, 0.01, 0.78)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    const achUnlocked = state.achievementSummary?.unlockedCount ?? 0
    const achTotal = state.achievementSummary?.totalCount ?? 0
    const lanMode = state.lanMode || 'offline'
    const menuItems = [
      { label: t('form.ui.pause.resume'), onClick: state.onResume },
    ]
    if (lanMode !== 'client') {
      menuItems.push({ label: t('form.ui.pause.save'), onClick: state.onSave })
      menuItems.push({
        label: lanMode === 'host' ? t('form.ui.pause.close_lan') : t('form.ui.pause.open_lan'),
        onClick: state.onToggleLan,
        active: lanMode === 'host',
      })
    }
    menuItems.push(
      { label: t('form.ui.pause.achievements', { unlocked: achUnlocked, total: achTotal }), onClick: state.onOpenAchievements },
      ...(lanMode !== 'client'
        ? [{ label: t('form.ui.pause.world_settings'), onClick: state.onOpenPauseWorldSettings }]
        : []),
      { label: t('form.ui.pause.settings'), onClick: state.onOpenSettings }
    )
    if (state.canFly) {
      menuItems.push({
        label: t('form.ui.pause.fly_mode', { state: state.flyMode ? t('form.ui.common.on') : t('form.ui.common.off') }),
        onClick: state.onToggleFly,
      })
    }
    if (lanMode !== 'client') {
      menuItems.push({
        label: t('form.ui.pause.save_quit'),
        onClick: state.onSaveAndQuit,
      })
      menuItems.push({
        label: state.confirmQuitNoSave
          ? t('form.ui.pause.quit_no_save_confirm')
          : t('form.ui.pause.quit_no_save'),
        onClick: state.onQuitWithoutSaving,
        danger: true,
        active: Boolean(state.confirmQuitNoSave),
      })
    } else {
      menuItems.push({
        label: t('form.ui.pause.disconnect'),
        onClick: state.onDisconnectLan,
        danger: true,
      })
    }

    const hasLanBanner = lanMode === 'host' || lanMode === 'client'
    const headerExtra = hasLanBanner ? 22 : 0
    const boxW = Math.min(500, width - 24)
    const rowStep = menuItems.length >= 9 ? 43 : (menuItems.length === 8 ? 46 : 50)
    const boxH = Math.min(height - 24, 134 + headerExtra + menuItems.length * rowStep)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.pause.title'), 0.96)

    const worldName = state.worldName || t('form.ui.pause.world_default')
    const autoText = lanMode === 'client'
      ? t('form.ui.pause.remote_world')
      : state.autosaveRemaining !== null
        ? t('form.ui.pause.autosave_in', { time: formatDuration(state.autosaveRemaining) })
        : t('form.ui.pause.autosave_off')
    this.pushTextCenteredFit(verts, t('form.ui.pause.world_info', { world: worldName, auto: autoText }), cx, by + 54, boxW - 36, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

    if (hasLanBanner) {
      const badge = lanMode === 'host'
        ? t('form.ui.pause.lan_hosting', { addr: state.lanAddress || '...', players: state.lanPlayerCount || 1 })
        : t('form.ui.pause.lan_connected', { addr: state.lanAddress || '...', players: state.lanPlayerCount || 1 })
      this.pushTextCenteredFit(verts, badge, cx, by + 74, boxW - 36, 1.5, ...C_GREEN, 1.0, true, 1.0)
    }

    const btnW = Math.min(372, boxW - 48)
    const btnH = Math.min(40, rowStep - 6)
    const btnX = Math.floor(cx - btnW / 2)
    const listStartY = by + 84 + headerExtra
    menuItems.forEach((item, i) => {
      this.drawButton(verts, btnX, listStartY + i * rowStep, btnW, btnH, item.label, item.onClick, {
        danger: item.danger,
        active: item.active,
        textScale: btnH < 38 ? 1.85 : 2,
      })
    })
  }

  // DIEGETIC BIOS WORLD LOAD & SHUTDOWN SCREENS
  drawBiosEmblem(verts, rightX, topY, width, isShutdown = false) {
    const emblemLines = [
      { logo: '    /\\     ', info: 'VELUM SYSTEMS CORP.' },
      { logo: '   /  \\    ', info: 'PROJECT NOCLIP // BIOS v1.4' },
      { logo: '  / /\\ \\   ', info: isShutdown ? 'MODE: ARCHIVE HALT // POST' : 'MODE: SECTOR BOOT // POST' },
      { logo: ' / /__\\ \\  ', info: 'FACILITY: LIMINAL-00' },
      { logo: '/________\\ ', info: '© 1985-1993 VELUM SYSTEMS' },
    ]
    const scale = width >= 1120 ? 1.45 : (width >= 900 ? 1.25 : 1.05)
    const lineStep = Math.ceil(7 * scale) + 6
    let maxLineW = 0
    for (let i = 0; i < emblemLines.length; i++) {
      const logoW = this.measureText(emblemLines[i].logo, scale, { monospace: true })
      const infoW = this.measureText(emblemLines[i].info, scale)
      const w = logoW + 6 * scale + infoW
      if (w > maxLineW) maxLineW = w
    }
    const startX = Math.floor(rightX - maxLineW)
    for (let i = 0; i < emblemLines.length; i++) {
      const row = emblemLines[i]
      const ly = topY + i * lineStep
      const logoW = this.measureText(row.logo, scale, { monospace: true })
      this.pushText(verts, row.logo, startX, ly, scale, ...C_BIOS_GREEN, 1.0, false, { monospace: true })
      const infoCol = i === 0 ? C_BIOS_GREEN : C_BIOS_DIM
      this.pushText(verts, row.info, startX + logoW + 6 * scale, ly, scale, ...infoCol, 1.0, false)
    }
  }

  drawBiosBracketedBar(verts, leftX, barY, totalW, barH, progress, labelText, statusTag, isStalled = false) {
    const p = Math.max(0, Math.min(1, Number(progress) || 0))
    const pct = Math.round(p * 100)
    const bracketW = 14
    const armThick = 4
    const bracketH = barH + 10
    const bracketTop = barY - 5
    const rightBracketX = leftX + totalW - bracketW

    // Left '[' geometric bracket
    this.pushRect(verts, leftX, bracketTop, armThick, bracketH, ...C_BIOS_GREEN, 1.0)
    this.pushRect(verts, leftX, bracketTop, bracketW, armThick, ...C_BIOS_GREEN, 1.0)
    this.pushRect(verts, leftX, bracketTop + bracketH - armThick, bracketW, armThick, ...C_BIOS_GREEN, 1.0)

    // Right ']' geometric bracket
    this.pushRect(verts, rightBracketX + bracketW - armThick, bracketTop, armThick, bracketH, ...C_BIOS_GREEN, 1.0)
    this.pushRect(verts, rightBracketX, bracketTop, bracketW, armThick, ...C_BIOS_GREEN, 1.0)
    this.pushRect(verts, rightBracketX, bracketTop + bracketH - armThick, bracketW, armThick, ...C_BIOS_GREEN, 1.0)

    // Inner bordered rectangular progress box
    const boxX = leftX + bracketW + 14
    const boxW = Math.max(80, totalW - (bracketW + 14) * 2)
    this.pushRect(verts, boxX, barY, boxW, barH, ...C_BIOS_BG, 1.0)
    this.pushOutline(verts, boxX, barY, boxW, barH, 2, ...C_BIOS_GREEN, 1.0)

    const pad = 4
    const innerMaxW = Math.max(0, boxW - pad * 2)
    const fillW = Math.round(innerMaxW * p)
    if (fillW > 0) {
      this.pushRect(verts, boxX + pad, barY + pad, fillW, Math.max(2, barH - pad * 2), ...C_BIOS_GREEN, 1.0)
    }

    const labelY = barY + barH + 26
    const readText = `${labelText} ${pct}%`
    this.pushText(verts, readText, leftX, labelY, 2.2, ...C_BIOS_GREEN, 1.0, false)

    if (statusTag) {
      const tagScale = 1.5
      const tagCol = isStalled ? C_BIOS_BRIGHT : C_BIOS_DIM
      const tagW = this.measureText(statusTag, tagScale)
      const rightEdge = leftX + totalW
      this.pushTextFit(
        verts,
        statusTag,
        Math.max(leftX + this.measureText(readText, 2.2) + 24, rightEdge - tagW),
        labelY + 4,
        Math.max(80, totalW * 0.45),
        tagScale,
        ...tagCol,
        1.0,
        false,
        1.0
      )
    }
  }

  renderWorldBootScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BIOS_BG, 1.0)

    const boot = state.worldBoot
    const maxW = Math.min(1120, width - 84)
    const leftX = Math.floor((width - maxW) / 2)
    const rightX = leftX + maxW
    const topY = Math.max(46, Math.floor(height * 0.09))
    const time = state.time || 0
    const cursorOn = Math.floor(time * 3.5) % 2 === 0

    // Top-right corporate ASCII emblem
    this.drawBiosEmblem(verts, rightX, topY, width, false)

    // Top-left BIOS header + rapid RAM ticker (640K OK... 16384K OK)
    const hdrScale = 1.9
    const hdrStep = 24
    const headerMaxW = Math.max(280, maxW - 360)
    this.pushTextFit(verts, t('form.ui.bios.header_date', null, 'BIOS DATE 01/01/1985 4K-PC'), leftX, topY, headerMaxW, hdrScale, ...C_BIOS_GREEN, 1.0, false, 1.2)
    this.pushTextFit(verts, t('form.ui.bios.header_cpu', null, 'CPU: QUANTUM BIT PROCESSOR @ 3840 THZ'), leftX, topY + hdrStep, headerMaxW, hdrScale, ...C_BIOS_GREEN, 1.0, false, 1.2)

    const ramKb = boot ? Math.max(640, Math.floor(boot.ramKb || 640)) : 16384
    const ramDone = boot ? Boolean(boot.ramDone) : true
    const ramText = ramDone
      ? t('form.ui.bios.mem_test_done', { ram: ramKb }, `MEMORY TEST: 640K OK... ${ramKb}K OK`)
      : t('form.ui.bios.mem_test', { ram: ramKb }, `MEMORY TEST: 640K OK... ${ramKb}K`)
    this.pushTextFit(verts, ramText, leftX, topY + hdrStep * 2, headerMaxW, hdrScale, ...C_BIOS_GREEN, 1.0, false, 1.2)

    const cmdY = topY + hdrStep * 3 + 18
    const worldTag = String(boot?.worldName || state.worldName || 'SECTOR_01').toUpperCase()
    this.pushTextFit(verts, t('form.ui.bios.cmd_boot', { world: worldTag }, `C:\\> INITIATING SYSTEM LOAD... [${worldTag}]`), leftX, cmdY, maxW, 2.0, ...C_BIOS_GREEN, 1.0, false, 1.2)

    // Progress bar geometry anchored cleanly in lower half
    const barH = 34
    const barY = Math.max(cmdY + 180, Math.floor(height * 0.68))

    // Sequential hardware initialization lines
    const lines = Array.isArray(boot?.lines) ? boot.lines : []
    const visCount = Math.min(lines.length, Math.max(0, Number(boot?.visibleCount || 0)))
    const logStartY = cmdY + 38
    const logMaxY = barY - 22
    const logStep = 21
    const maxVisibleRows = Math.max(1, Math.floor((logMaxY - logStartY) / logStep))
    const firstIdx = Math.max(0, visCount - maxVisibleRows)

    for (let idx = firstIdx; idx < visCount; idx++) {
      const entry = lines[idx]
      const rowY = logStartY + (idx - firstIdx) * logStep
      const isLast = idx === visCount - 1
      let lineStr = entry.text || ''
      if (entry.anomaly) {
        if (boot?.anomalyResolved) {
          lineStr += entry.resolve || t('form.ui.bios.default_ignored', null, 'IGNORED')
        } else if (cursorOn) {
          lineStr += '_'
        }
      } else if (isLast && (boot?.progress ?? 0) < 1 && cursorOn) {
        lineStr += '_'
      }
      const col = entry.anomaly
        ? (boot?.anomalyResolved ? C_BIOS_BRIGHT : C_BIOS_GREEN)
        : (isLast ? C_BIOS_GREEN : C_BIOS_DIM)
      this.pushTextFit(verts, lineStr, leftX, rowY, maxW, 1.65, ...col, 1.0, false, 1.1)
    }

    const isStalled = Boolean(boot?.phase === 'stalled')
    const statusTag = isStalled
      ? t('form.ui.bios.status_hold', null, 'HOLD: ANOMALY_SCAN')
      : (boot?.progress ?? 0) >= 0.999
        ? t('form.ui.bios.status_ok', null, 'POST_OK // FADING IN')
        : t('form.ui.bios.status_active', null, 'SECTOR_POST // ACTIVE')
    this.drawBiosBracketedBar(verts, leftX, barY, maxW, barH, boot?.progress ?? 0, t('form.ui.bios.bar_loading', null, 'LOADING...'), statusTag, isStalled)
  }

  renderWorldShutdownScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, ...C_BIOS_BG, 1.0)

    const shut = state.worldShutdown
    const maxW = Math.min(1120, width - 84)
    const leftX = Math.floor((width - maxW) / 2)
    const rightX = leftX + maxW
    const topY = Math.max(46, Math.floor(height * 0.09))
    const time = state.time || 0
    const cursorOn = Math.floor(time * 3.5) % 2 === 0

    // Top-right corporate ASCII emblem
    this.drawBiosEmblem(verts, rightX, topY, width, true)

    // Top-left shutdown diagnostics (Archive, Last Saved, Save-on-Quit vs Quit Without Saving)
    const hdrScale = 1.85
    const hdrStep = 23
    const headerMaxW = Math.max(280, maxW - 360)
    const worldTag = String(shut?.worldName || 'SECTOR_01').toUpperCase()
    const durStr = formatDuration(shut?.sessionSeconds ?? 0)

    this.pushTextFit(verts, t('form.ui.bios.halt_header', null, 'shroudOS // BIOS HALT REV 01/01/1985'), leftX, topY, headerMaxW, hdrScale, ...C_BIOS_GREEN, 1.0, false, 1.15)
    this.pushTextFit(verts, t('form.ui.bios.archive_session', { world: worldTag, dur: durStr }, `ARCHIVE: ${worldTag}   SESSION: ${durStr}`), leftX, topY + hdrStep, headerMaxW, hdrScale, ...C_BIOS_GREEN, 1.0, false, 1.15)

    let lastSavedStr
    if (shut?.isLanClient) {
      lastSavedStr = t('form.ui.bios.last_saved_lan', null, 'LAST SAVED: N/A (REMOTE LAN HOST)')
    } else if (shut?.prevSavedAtMs) {
      const ts = formatClockTimestamp(shut.prevSavedAtMs) || t('form.ui.bios.last_saved_recorded', null, 'RECORDED')
      const ago = formatElapsedAgo(shut.prevSavedAtMs)
      lastSavedStr = ago
        ? t('form.ui.bios.last_saved_ago', { ts, ago }, `LAST SAVED: ${ts} (${ago})`)
        : t('form.ui.bios.last_saved_ts', { ts }, `LAST SAVED: ${ts}`)
    } else {
      lastSavedStr = t('form.ui.bios.last_saved_never', null, 'LAST SAVED: NEVER (UNSAVED SESSION)')
    }
    this.pushTextFit(verts, lastSavedStr, leftX, topY + hdrStep * 2, headerMaxW, hdrScale, ...C_BIOS_GREEN, 1.0, false, 1.1)

    let saveModeStr
    let saveModeCol = C_BIOS_GREEN
    if (shut?.isLanClient) {
      saveModeStr = t('form.ui.bios.exit_lan', null, 'EXIT MODE: QUITTING WITHOUT SAVING [REMOTE SESSION]')
      saveModeCol = C_BIOS_DIM
    } else if (shut?.saveOnQuit) {
      if (shut.saveCompleted && shut.saveSucceeded) {
        const newTs = formatClockTimestamp(shut.newSavedAtMs) || t('form.ui.bios.exit_now', null, 'NOW')
        saveModeStr = t('form.ui.bios.exit_saved', { ts: newTs.slice(11) }, `EXIT MODE: SAVING ON QUIT [COMMITTED ${newTs.slice(11)}]`)
      } else if (shut.saveCompleted && !shut.saveSucceeded) {
        saveModeStr = t('form.ui.bios.exit_err', null, 'EXIT MODE: SAVING ON QUIT [WRITE ERROR]')
        saveModeCol = C_BIOS_WARN
      } else {
        saveModeStr = t('form.ui.bios.exit_saving', null, 'EXIT MODE: SAVING WORLD ON QUIT...')
      }
    } else {
      saveModeStr = t('form.ui.bios.exit_discard', null, 'EXIT MODE: QUITTING WITHOUT SAVING [CHANGES DISCARDED]')
      saveModeCol = C_BIOS_WARN
    }
    this.pushTextFit(verts, saveModeStr, leftX, topY + hdrStep * 3, headerMaxW, hdrScale, ...saveModeCol, 1.0, false, 1.05)

    const cmdY = topY + hdrStep * 4 + 16
    this.pushTextFit(verts, t('form.ui.bios.cmd_halt', null, 'C:\\> INITIATING SYSTEM HALT...'), leftX, cmdY, maxW, 2.0, ...C_BIOS_GREEN, 1.0, false, 1.2)

    const barH = 34
    const barY = Math.max(cmdY + 160, Math.floor(height * 0.68))

    const lines = Array.isArray(shut?.lines) ? shut.lines : []
    const visCount = Math.min(lines.length, Math.max(0, Number(shut?.visibleCount || 0)))
    const logStartY = cmdY + 36
    const logMaxY = barY - 22
    const logStep = 21
    const maxVisibleRows = Math.max(1, Math.floor((logMaxY - logStartY) / logStep))
    const firstIdx = Math.max(0, visCount - maxVisibleRows)

    for (let idx = firstIdx; idx < visCount; idx++) {
      const entry = lines[idx]
      const rowY = logStartY + (idx - firstIdx) * logStep
      const isLast = idx === visCount - 1
      let lineStr = entry.text || ''
      if (entry.anomaly) {
        if (shut?.stallResolved) {
          lineStr += entry.resolve || t('form.ui.bios.default_ignored_bracket', null, '[IGNORED]')
        } else if (cursorOn) {
          lineStr += '_'
        }
      } else if (isLast && (shut?.progress ?? 0) < 1 && cursorOn) {
        lineStr += '_'
      }
      const col = entry.warn
        ? C_BIOS_WARN
        : entry.anomaly
          ? (shut?.stallResolved ? C_BIOS_BRIGHT : C_BIOS_GREEN)
          : (isLast ? C_BIOS_GREEN : C_BIOS_DIM)
      this.pushTextFit(verts, lineStr, leftX, rowY, maxW, 1.65, ...col, 1.0, false, 1.1)
    }

    const isStalled = Boolean(shut?.phase === 'stalled')
    const statusTag = isStalled
      ? t('form.ui.bios.halt_hold', null, 'HALT: CHECK_ANOMALY')
      : shut?.isLanClient
        ? t('form.ui.bios.net_closed', null, 'NET_LINK: CLOSED')
        : shut?.saveOnQuit
          ? (shut.saveCompleted ? t('form.ui.bios.disk_committed', null, 'DISK_SYNC: COMMITTED') : t('form.ui.bios.disk_writing', null, 'DISK_SYNC: WRITING'))
          : t('form.ui.bios.disk_skipped', null, 'DISK_SYNC: SKIPPED')
    this.drawBiosBracketedBar(verts, leftX, barY, maxW, barH, shut?.progress ?? 0, t('form.ui.bios.bar_shutdown', null, 'SHUTTING DOWN...'), statusTag, isStalled)
  }

  // ACHIEVEMENTS
  renderAchievementsScreen(verts, width, height, state) {
    if (!state.hasActiveWorld) {
      this.pushRect(verts, 0, 0, width, height, ...C_BG, 1.0)
    } else {
      this.pushRect(verts, 0, 0, width, height, 0.01, 0.03, 0.01, 0.80)
    }
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(780, width - 24)
    const boxH = Math.min(620, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.achievements.title'), 0.98)

    const allItems = Array.isArray(state.achievementsList) ? state.achievementsList : []
    const totalCount = allItems.length
    const unlockedCount = allItems.filter((a) => a.unlocked).length
    const pct = totalCount > 0 ? Math.round((unlockedCount / totalCount) * 100) : 0

    const padX = bx + 28
    const innerW = boxW - 56

    const compText = t('form.ui.achievements.completion', { unlocked: unlockedCount, total: totalCount, pct })
    if (state.hasActiveWorld && state.achievementsDisabled) {
      const disText = t('form.ui.achievements.world_disabled')
      const disFit = this.fitTextAndTruncate(disText, Math.floor(innerW * 0.48), 1.5, 1.0)
      const disW = this.measureText(disFit.text, disFit.scale)
      this.pushText(verts, disFit.text, padX + innerW - disW, by + 52, disFit.scale, ...C_WARN)
      this.pushTextFit(verts, compText, padX, by + 50, Math.max(140, innerW - disW - 14), 2, ...C_GREEN, 1.0, true, 1.0)
    } else {
      this.pushTextFit(verts, compText, padX, by + 50, innerW, 2, ...C_GREEN, 1.0, true, 1.0)
    }
    const barY = by + 76
    this.pushRect(verts, padX, barY, innerW, 12, ...C_PANEL_IN, 0.95)
    this.pushOutline(verts, padX, barY, innerW, 12, 1, ...C_GREEN_DIM, 1.0)
    if (totalCount > 0 && unlockedCount > 0) {
      const fillW = Math.max(4, Math.floor((innerW - 4) * (unlockedCount / totalCount)))
      this.pushRect(verts, padX + 2, barY + 2, fillW, 8, ...C_GREEN, 0.94)
    }

    const filter = state.achievementFilter || 'all'
    const tabY = by + 98
    const tabGap = 10
    const tabW = Math.floor((innerW - tabGap * 2) / 3)
    this.drawButton(verts, padX, tabY, tabW, 30, t('form.ui.achievements.filter_all', { count: totalCount }), () => state.onSetAchievementFilter?.('all'), {
      active: filter === 'all',
      textScale: 1.5,
    })
    this.drawButton(verts, padX + tabW + tabGap, tabY, tabW, 30, t('form.ui.achievements.filter_unlocked', { count: unlockedCount }), () => state.onSetAchievementFilter?.('unlocked'), {
      active: filter === 'unlocked',
      textScale: 1.5,
    })
    this.drawButton(verts, padX + (tabW + tabGap) * 2, tabY, innerW - (tabW + tabGap) * 2, 30, t('form.ui.achievements.filter_locked', { count: totalCount - unlockedCount }), () => state.onSetAchievementFilter?.('locked'), {
      active: filter === 'locked',
      textScale: 1.5,
    })

    const filtered = allItems.filter((a) => {
      if (filter === 'unlocked') return a.unlocked
      if (filter === 'locked') return !a.unlocked
      return true
    })

    const pageSize = 4
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
    const page = Math.max(0, Math.min(totalPages - 1, state.achievementPage || 0))
    const slice = filtered.slice(page * pageSize, (page + 1) * pageSize)

    const footY = by + boxH - 58
    const listStartY = by + 140
    const availH = Math.max(260, footY - 12 - listStartY)
    const cardGap = 8
    const cardH = Math.floor((availH - (pageSize - 1) * cardGap) / pageSize)

    if (slice.length === 0) {
      this.pushRect(verts, padX, listStartY, innerW, availH, ...C_PANEL_IN, 0.95)
      this.pushOutline(verts, padX, listStartY, innerW, availH, 2, ...C_GREEN_DIM, 1.0)
      this.pushTextCenteredFit(verts, t('form.ui.achievements.empty'), cx, listStartY + Math.floor(availH / 2) - 8, innerW - 32, 2, ...C_GREEN_DIM, 1.0, true, 1.0)
    } else {
      for (let i = 0; i < slice.length; i++) {
        const ach = slice[i]
        const ry = listStartY + i * (cardH + cardGap)
        const bg = ach.unlocked ? [0.02, 0.11, 0.04] : C_PANEL_IN
        const border = ach.unlocked ? C_GREEN : C_GREEN_DIM
        this.pushRect(verts, padX, ry, innerW, cardH, ...bg, 0.96)
        this.pushOutline(verts, padX, ry, innerW, cardH, ach.unlocked ? 2 : 1, ...border, 1.0)

        const statusText = ach.unlocked ? t('form.ui.achievements.status_unlocked') : t('form.ui.achievements.status_locked')
        const statusCol = ach.unlocked ? C_GREEN : C_PACK_BRASS
        const statusW = this.measureText(statusText, 1.5)
        const statusX = padX + innerW - statusW - 14
        this.pushText(verts, statusText, statusX, ry + 12, 1.5, ...statusCol)

        const catTag = `[${ach.category || t('form.ui.achievements.cat_general')}]`
        const catW = this.measureText(catTag, 1.5)
        const titleMaxW = Math.max(120, statusX - (padX + 14) - 16)
        const titleFit = this.fitTextAndTruncate(ach.title, titleMaxW, 2, 1.3)
        const titleCol = ach.unlocked ? C_GREEN : [0.58, 0.72, 0.60]
        this.pushText(verts, titleFit.text, padX + 14, ry + 10, titleFit.scale, ...titleCol)

        const titleRenderedW = this.measureText(titleFit.text, titleFit.scale)
        const catX = padX + 14 + titleRenderedW + 10
        if (catX + catW <= statusX - 10) {
          this.pushText(verts, catTag, catX, ry + 12, 1.5, ...C_GREEN_DIM)
        } else {
          const catFit = this.fitTextAndTruncate(catTag, Math.max(40, statusX - catX - 8), 1.5, 1.0)
          if (statusX - catX >= 56) {
            this.pushText(verts, catFit.text, catX, ry + 12, catFit.scale, ...C_GREEN_DIM)
          }
        }

        const descLines = this.wrapText(String(ach.desc || ''), innerW - 28, 1.5)
        const descCol = ach.unlocked ? [0.82, 0.98, 0.85] : C_GREEN_DIM
        const maxDescLines = cardH >= 92 ? 2 : 1
        for (let dl = 0; dl < Math.min(maxDescLines, descLines.length); dl++) {
          let lineText = descLines[dl]
          if (dl === maxDescLines - 1 && descLines.length > maxDescLines) {
            lineText = this.fitTextAndTruncate(`${lineText} ${descLines.slice(dl + 1).join(' ')}`, innerW - 28, 1.5, 1.5).text
          }
          this.pushText(verts, lineText, padX + 14, ry + 34 + dl * 16, 1.5, ...descCol)
        }

        const metaY = ry + cardH - 18
        if (ach.progress) {
          const progLabel = t('form.ui.achievements.progress', { label: ach.progress.label })
          this.pushTextFit(verts, progLabel, padX + 14, metaY, innerW - 28, 1.5, ...(ach.unlocked ? C_GREEN : C_PACK_BRASS), 1.0, true, 1.0)
        } else if (ach.unlocked && ach.unlockedAt) {
          this.pushTextFit(verts, t('form.ui.achievements.earned', { date: formatDateShort(ach.unlockedAt) }), padX + 14, metaY, innerW - 28, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
        } else {
          this.pushTextFit(verts, t('form.ui.achievements.persists'), padX + 14, metaY, innerW - 28, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
        }
      }
    }

    this.drawButton(verts, padX, footY, 150, 42, t('form.ui.common.back'), state.onBack, { textScale: 2 })
    if (totalPages > 1) {
      this.drawButton(verts, padX + 200, footY, 100, 42, t('form.ui.common.prev'), () => state.onChangeAchievementPage?.(-1), {
        disabled: page === 0,
        textScale: 2,
      })
      this.pushTextCentered(verts, `${page + 1}/${totalPages}`, padX + 355, footY + 14, 2, ...C_GREEN)
      this.drawButton(verts, padX + 410, footY, 100, 42, t('form.ui.common.next'), () => state.onChangeAchievementPage?.(1), {
        disabled: page >= totalPages - 1,
        textScale: 2,
      })
    }
  }

  // DEATH SCREEN
  renderDeathScreen(verts, width, height, state) {
    this.pushRect(verts, 0, 0, width, height, 0.14, 0.01, 0.01, 0.78)
    this.drawScanlines(verts, width, height)

    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const boxW = Math.min(540, width - 24)
    const boxH = 280
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.pushRect(verts, bx, by, boxW, boxH, ...C_PANEL, 0.96)
    this.pushOutline(verts, bx, by, boxW, boxH, 2, ...C_WARN, 1.0)
    this.pushTextCenteredFit(verts, t('form.ui.death.title'), cx, by + 20, boxW - 28, 2, ...C_WARN, 1.0, true, 1.0)
    const deathSubtitle = state.lastDeathWasDrowning ? t('form.ui.death.drowned_subtitle') : t('form.ui.death.subtitle')
    this.pushTextCenteredFit(verts, deathSubtitle, cx, by + 56, boxW - 28, 2, ...C_GREEN_DIM, 1.0, true, 1.0)

    const dropStatus = state.keepInventory
      ? t('form.ui.death.keep_on')
      : state.inDream
        ? t('form.ui.death.dream_lost')
        : state.lastDeathWasVoid
          ? t('form.ui.death.void_lost')
          : t('form.ui.death.keep_off')
    this.pushTextCenteredFit(verts, dropStatus, cx, by + 84, boxW - 28, 1.5, ...(state.keepInventory ? C_GREEN : C_PACK_BRASS), 1.0, true, 1.0)

    const btnW = Math.min(340, boxW - 48)
    const btnH = 44
    const btnX = Math.floor(cx - btnW / 2)
    this.drawButton(verts, btnX, by + 126, btnW, btnH, t('form.ui.death.respawn'), state.onRespawn, { textScale: 2 })
    this.drawButton(verts, btnX, by + 186, btnW, btnH, t('form.ui.death.save_quit'), state.onSaveAndQuit, { danger: true, textScale: 2 })
  }

  // POWER BOX BREAKER PANEL MINIGAME

  renderWallWriteScreen(verts, overlayVerts, width, height, state) {
    const ww = state.wallWrite
    if (!ww) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.02, 0.01, 0.78)
    this.drawScanlines(verts, width, height)

    const fontMode = ww.font || 'scribble'
    const isDraw = fontMode === 'draw'
    const boxW = Math.min(640, width - 24)
    const boxH = isDraw ? Math.min(460, height - 20) : 380
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.wall_write.title'), 0.98)

    const draft = ww.draftText || ''
    const span = chooseWallSpanForText(isDraw ? 'draw' : draft, fontMode)
    const targetTxt = t('form.ui.wall_write.target', {
      x: ww.x,
      y: ww.y,
      z: ww.z,
      span,
    })
    this.pushTextFit(verts, targetTxt, bx + 26, by + 46, boxW - 52, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

    // Style / Font Mode selector tabs at by + 70
    const modeTabs = [
      { id: 'scribble', label: t('form.ui.wall_write.font_scribble', null, 'SCRIBBLE') },
      { id: 'bubble', label: t('form.ui.wall_write.font_bubble', null, 'BUBBLE') },
      { id: 'draw', label: t('form.ui.wall_write.font_draw', null, 'DOODLE') },
    ]
    const modeGap = 10
    const modeBtnW = Math.floor((boxW - 52 - 2 * modeGap) / 3)
    const modeBtnY = by + 70
    for (let i = 0; i < modeTabs.length; i++) {
      const tab = modeTabs[i]
      const tx = bx + 26 + i * (modeBtnW + modeGap)
      const active = fontMode === tab.id
      this.drawButton(
        verts,
        tx,
        modeBtnY,
        modeBtnW,
        34,
        tab.label,
        () => state.onSetWallWriteFont?.(tab.id),
        { active, textScale: 1.5 }
      )
    }

    if (isDraw) {
      // DRAWING DOODLE PAD MODE
      const canvasSize = 192
      const canvasX = Math.floor(cx - canvasSize / 2)
      const canvasY = by + 116
      const cellSize = 8 // 24 * 8 = 192

      // Left panel: Drawing Tools & instructions
      const leftW = canvasX - (bx + 26) - 14
      const leftX = bx + 26
      this.pushTextFit(verts, t('form.ui.wall_write.prompt_draw', null, 'DOODLE PAD:'), leftX, by + 118, leftW, 1.5, ...C_GREEN, 1.0, true, 1.0)

      const toolBtnH = 34
      const drawTool = ww.drawTool || 'pencil'
      this.drawButton(
        verts,
        leftX,
        by + 144,
        leftW,
        toolBtnH,
        t('form.ui.wall_write.tool_pencil', null, 'PENCIL'),
        () => state.onSetWallWriteDrawTool?.('pencil'),
        { active: drawTool === 'pencil', textScale: 1.5 }
      )
      this.drawButton(
        verts,
        leftX,
        by + 184,
        leftW,
        toolBtnH,
        t('form.ui.wall_write.tool_eraser', null, 'ERASER'),
        () => state.onSetWallWriteDrawTool?.('eraser'),
        { active: drawTool === 'eraser', textScale: 1.5 }
      )
      this.drawButton(
        verts,
        leftX,
        by + 224,
        leftW,
        toolBtnH,
        t('form.ui.wall_write.btn_clear', null, 'CLEAR'),
        () => state.onClearWallWriteDraw?.(),
        { danger: true, textScale: 1.5 }
      )
      this.pushTextFit(verts, t('form.ui.wall_write.draw_hint_1', null, 'CLICK & DRAG'), leftX, by + 274, leftW, 1.2, ...C_GREEN_DIM, 1.0, true, 1.0)
      this.pushTextFit(verts, t('form.ui.wall_write.draw_hint_2', null, 'TO DRAW ON WALL'), leftX, by + 290, leftW, 1.2, ...C_GREEN_DIM, 1.0, true, 1.0)

      // Center: Canvas with mid-tone weathered surface backdrop so charcoal, crimson, and chalk are all crisp
      this.pushRect(verts, canvasX, canvasY, canvasSize, canvasSize, 0.42, 0.41, 0.38, 0.98)
      this.pushOutline(verts, canvasX, canvasY, canvasSize, canvasSize, 2, ...C_GREEN, 1.0)

      const inkDef = WALL_TEXT_INKS.find((k) => k.id === ww.ink) || WALL_TEXT_INKS[0]
      const [ir, ig, ib] = inkDef.color
      const grid = ww.drawGrid
      let activePixelCount = 0

      // Render faint grid markers and drawn pixels
      for (let gy = 0; gy < 24; gy++) {
        const py = canvasY + gy * cellSize
        for (let gx = 0; gx < 24; gx++) {
          const px = canvasX + gx * cellSize
          const isFilled = grid && grid[gy * 24 + gx] === 1
          if (isFilled) {
            activePixelCount++
            this.pushRect(overlayVerts, px + 0.5, py + 0.5, cellSize - 1, cellSize - 1, ir, ig, ib, 1.0)
          } else if ((gx % 4 === 0) && (gy % 4 === 0)) {
            this.pushRect(verts, px + 3.5, py + 3.5, 1, 1, 0.25, 0.25, 0.22, 0.65)
          }
        }
      }

      // Hover cell outline preview
      if (this.mouseX >= canvasX && this.mouseX < canvasX + canvasSize && this.mouseY >= canvasY && this.mouseY < canvasY + canvasSize) {
        const hgx = Math.floor((this.mouseX - canvasX) / cellSize)
        const hgy = Math.floor((this.mouseY - canvasY) / cellSize)
        this.pushOutline(overlayVerts, canvasX + hgx * cellSize, canvasY + hgy * cellSize, cellSize, cellSize, 1, ...C_GREEN, 0.85)
      }

      // Register canvas click/drag target (right click erases cleanly, left click uses active drawTool)
      this.clickTargets.push({
        x: canvasX,
        y: canvasY,
        w: canvasSize,
        h: canvasSize,
        onClick: (btn) => {
          const erase = btn === 'right' || drawTool === 'eraser'
          this._wallDrawDrag = {
            x: canvasX,
            y: canvasY,
            size: canvasSize,
            cellSize,
            w: 24,
            h: 24,
            erase,
            lastGx: -1,
            lastGy: -1,
            onPaint: state.onPaintWallWriteCell,
          }
          this._paintWallDrawAt(this.mouseX, this.mouseY)
          return 'silent'
        },
      })

      // Right panel: Ink Tone Selector
      const rightX = canvasX + canvasSize + 14
      const rightW = (bx + boxW - 26) - rightX
      this.pushTextFit(verts, t('form.ui.wall_write.ink_label'), rightX, by + 118, rightW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
      for (let i = 0; i < WALL_TEXT_INKS.length; i++) {
        const ink = WALL_TEXT_INKS[i]
        const iy = by + 144 + i * 40
        const active = ww.ink === ink.id
        this.drawButton(
          verts,
          rightX,
          iy,
          rightW,
          34,
          `  ${t(ink.labelKey, null, ink.fallback)}`,
          () => state.onSetWallWriteInk?.(ink.id),
          { active, textScale: 1.4 }
        )
        const [sr, sg, sb] = ink.color
        this.pushRect(overlayVerts, rightX + 8, iy + 8, 16, 16, sr, sg, sb, 1.0)
        this.pushOutline(overlayVerts, rightX + 8, iy + 8, 16, 16, 1, ...C_GREEN_DIM, 0.9)
      }

      this.pushTextCenteredFit(verts, t('form.ui.wall_write.hint_draw', null, 'CLICK & DRAG TO SKETCH // ESC TO CANCEL'), cx, by + boxH - 74, boxW - 52, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

      const actionW = Math.min(220, Math.floor((boxW - 70) / 2))
      this.drawButton(
        verts,
        bx + 26,
        by + boxH - 52,
        actionW,
        40,
        t('form.ui.wall_write.submit_draw', null, 'DRAW [ENTER]'),
        () => state.onSubmitWallWrite?.(),
        { disabled: activePixelCount === 0, textScale: 2 }
      )
      this.drawButton(
        verts,
        bx + boxW - 26 - actionW,
        by + boxH - 52,
        actionW,
        40,
        t('form.ui.wall_write.cancel'),
        () => state.onCancelWallWrite?.(),
        { danger: true, textScale: 2 }
      )
    } else {
      // TEXT SCRIBBLE / BUBBLE MODE
      const isBubble = fontMode === 'bubble'
      const maxLen = isBubble ? 20 : 64
      const promptTxt = isBubble
        ? t('form.ui.wall_write.prompt_bubble', { len: draft.length }, `BUBBLE GRAFFITI TAG (${draft.length}/${maxLen}):`)
        : t('form.ui.wall_write.prompt_scribble', { len: draft.length }, `SCRIBBLE MESSAGE (${draft.length}/${maxLen}):`)
      this.pushTextFit(verts, promptTxt, bx + 26, by + 118, boxW - 52, 1.5, ...C_GREEN, 1.0, true, 1.0)

      const inputX = bx + 26
      const inputY = by + 142
      const inputW = boxW - 52
      this.pushRect(verts, inputX, inputY, inputW, 46, ...C_PANEL_IN, 0.98)
      this.pushOutline(verts, inputX, inputY, inputW, 46, 2, ...C_GREEN, 1.0)

      if (draft.length > 0) {
        let disp = draft
        const suffix = '_'
        while (disp.length > 0 && this.measureText(disp + suffix, 2) > inputW - 24) {
          disp = disp.slice(1)
        }
        this.pushText(verts, disp + suffix, inputX + 12, inputY + 15, 2, ...C_GREEN)
      } else {
        const ph = isBubble
          ? t('form.ui.wall_write.placeholder_bubble', null, 'TAG BUBBLE LETTERS (MAX 20 CHARS)...')
          : t('form.ui.wall_write.placeholder_scribble', null, 'TYPE HASTY SCRIBBLE MESSAGE...')
        this.pushTextFit(verts, ph, inputX + 12, inputY + 16, inputW - 24, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
      }

      // Ink Tone Selector
      this.pushTextFit(verts, t('form.ui.wall_write.ink_label'), bx + 26, by + 204, 120, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
      const inkBtnGap = 12
      const inkBtnW = Math.floor((inputW - 2 * inkBtnGap) / 3)
      const inkBtnY = by + 224
      for (let i = 0; i < WALL_TEXT_INKS.length; i++) {
        const inkDef = WALL_TEXT_INKS[i]
        const ix = inputX + i * (inkBtnW + inkBtnGap)
        const active = ww.ink === inkDef.id
        this.drawButton(
          verts,
          ix,
          inkBtnY,
          inkBtnW,
          36,
          `   ${t(inkDef.labelKey, null, inkDef.fallback)}`,
          () => state.onSetWallWriteInk?.(inkDef.id),
          { active, textScale: 1.5 }
        )
        const [sr, sg, sb] = inkDef.color
        this.pushRect(overlayVerts, ix + 10, inkBtnY + 9, 18, 18, sr, sg, sb, 1.0)
        this.pushOutline(overlayVerts, ix + 10, inkBtnY + 9, 18, 18, 1, ...C_GREEN_DIM, 0.9)
      }

      const hintTxt = isBubble
        ? t('form.ui.wall_write.hint_bubble', null, 'PRESS ENTER TO TAG WALL // ESC TO CANCEL')
        : t('form.ui.wall_write.hint_scribble', null, 'PRESS ENTER TO SCRIBBLE // ESC TO CANCEL')
      this.pushTextCenteredFit(verts, hintTxt, cx, by + 280, boxW - 52, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

      const actionW = Math.min(220, Math.floor((inputW - 18) / 2))
      const submitLabel = isBubble
        ? t('form.ui.wall_write.submit_tag', null, 'TAG WALL [ENTER]')
        : t('form.ui.wall_write.submit_write', null, 'SCRIBBLE [ENTER]')
      this.drawButton(
        verts,
        inputX,
        by + boxH - 58,
        actionW,
        40,
        submitLabel,
        () => state.onSubmitWallWrite?.(),
        { disabled: draft.trim().length === 0, textScale: 2 }
      )
      this.drawButton(
        verts,
        inputX + inputW - actionW,
        by + boxH - 58,
        actionW,
        40,
        t('form.ui.wall_write.cancel'),
        () => state.onCancelWallWrite?.(),
        { danger: true, textScale: 2 }
      )
    }
  }

  // 1990s HANDHELD CONTROLLER UI (3 SLOTS PER DIMENSION)
  renderControllerScreen(verts, overlayVerts, width, height, state) {
    const ctrl = state.controllerMenu
    if (!ctrl) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.015, 0.012, 0.84)

    const shellW = Math.min(680, width - 24)
    const shellH = Math.min(540, height - 34)
    const sx = Math.floor(cx - shellW / 2)
    const sy = Math.floor(cy - shellH / 2 + 8)

    // Stubby rubberized antenna on top-right of the handheld casing
    const antW = 24
    const antH = Math.min(28, Math.max(12, sy - 4))
    const antX = sx + shellW - 76
    const antY = sy - antH + 2
    if (antH > 10) {
      this.pushRect(verts, antX - 4, antY + antH - 8, antW + 8, 10, 0.09, 0.10, 0.12, 1.0)
      this.pushRect(verts, antX, antY + 7, antW, antH - 7, 0.12, 0.13, 0.15, 1.0)
      this.pushOutline(verts, antX, antY + 7, antW, antH - 7, 2, 0.05, 0.06, 0.07, 1.0)
      // Glowing green signal tip
      this.pushRect(verts, antX + 2, antY, antW - 4, 8, 0.24, 0.96, 0.44, 1.0)
      this.pushRect(verts, antX + 5, antY + 1, antW - 10, 3, 0.72, 1.0, 0.80, 1.0)
    }

    // Drop shadow behind handheld casing
    this.pushRect(verts, sx + 8, sy + 10, shellW, shellH, 0.0, 0.0, 0.0, 0.52)

    // Molded matte 1990s charcoal/slate casing
    this.pushRect(verts, sx, sy, shellW, shellH, 0.16, 0.18, 0.20, 0.99)
    // Top/left molded bevel highlight & bottom/right shadow
    this.pushRect(verts, sx, sy, shellW, 5, 0.28, 0.31, 0.34, 1.0)
    this.pushRect(verts, sx, sy, 5, shellH, 0.24, 0.27, 0.30, 1.0)
    this.pushRect(verts, sx, sy + shellH - 7, shellW, 7, 0.08, 0.09, 0.11, 1.0)
    this.pushRect(verts, sx + shellW - 6, sy, 6, shellH, 0.10, 0.11, 0.13, 1.0)
    this.pushOutline(verts, sx, sy, shellW, shellH, 2, 0.05, 0.06, 0.07, 1.0)

    // Corner recessed screws
    for (const [scx, scy] of [[sx + 16, sy + 16], [sx + shellW - 16, sy + 16], [sx + 16, sy + shellH - 16], [sx + shellW - 16, sy + shellH - 16]]) {
      this.pushRect(verts, scx - 5, scy - 5, 10, 10, 0.08, 0.09, 0.11, 1.0)
      this.pushRect(verts, scx - 3, scy - 3, 6, 6, 0.22, 0.25, 0.28, 1.0)
      this.pushRect(verts, scx - 3, scy, 6, 1, 0.06, 0.07, 0.08, 1.0)
    }

    // Top casing nameplate + glowing green PWR LED + signal bars
    const ledX = sx + 42
    const ledY = sy + 14
    this.pushRect(verts, ledX - 2, ledY - 2, 12, 12, 0.06, 0.08, 0.06, 1.0)
    this.pushRect(verts, ledX, ledY, 8, 8, 0.24, 0.98, 0.44, 1.0)
    this.pushRect(verts, ledX + 1, ledY + 1, 3, 3, 0.78, 1.0, 0.84, 1.0)
    this.pushText(verts, 'PWR', ledX + 14, ledY - 1, 1.5, 0.62, 0.68, 0.72, 1.0)

    this.pushTextCenteredFit(verts, t('form.ui.controller_menu.title'), cx, sy + 12, shellW - 220, 2, 0.78, 0.84, 0.80, 1.0, true, 1.2)
    // Signal strength bars top-right
    for (let bi = 0; bi < 4; bi++) {
      const bh = 4 + bi * 2.5
      this.pushRect(verts, sx + shellW - 76 + bi * 6, sy + 24 - bh, 4, bh, 0.20, 0.88, 0.42, 0.95)
    }

    // Recessed dark bezel surrounding the phosphor CRT/LCD screen
    const bezPadX = 24
    const bezX = sx + bezPadX
    const bezY = sy + 36
    const bezW = shellW - bezPadX * 2
    const deckH = 112
    const bezH = Math.max(250, shellH - 36 - deckH - 12)
    this.pushRect(verts, bezX, bezY, bezW, bezH, 0.06, 0.07, 0.08, 1.0)
    this.pushOutline(verts, bezX, bezY, bezW, bezH, 2, 0.03, 0.04, 0.04, 1.0)

    // Black & green phosphor screen interior
    const scrPad = 10
    const scrX = bezX + scrPad
    const scrY = bezY + scrPad
    const scrW = bezW - scrPad * 2
    const scrH = bezH - scrPad * 2
    this.pushRect(verts, scrX, scrY, scrW, scrH, 0.012, 0.038, 0.018, 1.0)
    // Subtle phosphor scanlines clipped to screen
    for (let sly = scrY; sly < scrY + scrH; sly += 3) {
      this.pushRect(verts, scrX, sly, scrW, 1, 0.0, 0.01, 0.005, 0.34)
    }
    this.pushOutline(verts, scrX, scrY, scrW, scrH, 2, 0.14, 0.56, 0.24, 0.95)
    // Corner phosphor bracket ticks
    const brL = 10
    for (const [bx, by, dx, dy] of [
      [scrX + 4, scrY + 4, 1, 1],
      [scrX + scrW - 4, scrY + 4, -1, 1],
      [scrX + 4, scrY + scrH - 4, 1, -1],
      [scrX + scrW - 4, scrY + scrH - 4, -1, -1],
    ]) {
      this.pushRect(verts, dx > 0 ? bx : bx - brL, by, brL, 2, 0.30, 0.98, 0.48, 0.9)
      this.pushRect(verts, bx - (dx < 0 ? 2 : 0), dy > 0 ? by : by - brL, 2, brL, 0.30, 0.98, 0.48, 0.9)
    }

    const dims = Array.isArray(ctrl.dimensions) && ctrl.dimensions.length > 0
      ? ctrl.dimensions
      : [{ id: 'main', label: t('form.ui.controller_menu.dim_main') }]
    const activeDim = ctrl.activeDim || dims[0].id
    const curDim = ctrl.currentDim || dims[0].id
    const isHere = activeDim === curDim
    const activeDimEntry = dims.find((d) => d.id === activeDim) || dims[0]
    const wps = ctrl.waypoints || []
    const pos = ctrl.playerPos || [0, 4, 0]
    const editingIdx = typeof ctrl.editingIndex === 'number' ? ctrl.editingIndex : null
    const draftName = ctrl.draftName ?? ''
    const maxPerDim = ctrl.maxPerDim || 3

    // Build 3-slot array for active dimension tab
    const dimSlots = new Array(maxPerDim).fill(null)
    let dimCount = 0
    for (let i = 0; i < wps.length; i++) {
      const wp = wps[i]
      if (!wp || (wp.dimension || dims[0].id) !== activeDim) continue
      const s = Number.isInteger(wp.slot) && wp.slot >= 0 && wp.slot < maxPerDim ? wp.slot : -1
      if (s >= 0 && !dimSlots[s]) {
        dimSlots[s] = { wp, index: i }
        dimCount++
      }
    }

    // Phosphor dimension tab switcher bar
    const tabY = scrY + 12
    const tabH = 30
    const navBtnW = 34
    const innerScrX = scrX + 14
    const innerScrW = scrW - 28
    const phGreen = [0.24, 0.96, 0.44]
    const phDim = [0.14, 0.56, 0.26]
    const phDark = [0.02, 0.08, 0.035]
    const phSelBg = [0.18, 0.72, 0.32]

    this.drawButton(verts, innerScrX, tabY, navBtnW, tabH, '<', () => state.onCycleControllerDim?.(-1) || 'silent', { textScale: 2 })
    this.drawButton(verts, innerScrX + innerScrW - navBtnW, tabY, navBtnW, tabH, '>', () => state.onCycleControllerDim?.(1) || 'silent', { textScale: 2 })

    const tabsAreaX = innerScrX + navBtnW + 8
    const tabsAreaW = innerScrW - (navBtnW + 8) * 2
    const tabGap = 6
    const tabW = Math.floor((tabsAreaW - tabGap * Math.max(0, dims.length - 1)) / Math.max(1, dims.length))
    for (let ti = 0; ti < dims.length; ti++) {
      const d = dims[ti]
      const tx = tabsAreaX + ti * (tabW + tabGap)
      const active = d.id === activeDim
      const bg = active ? phSelBg : phDark
      const fg = active ? [0.01, 0.05, 0.02] : phGreen
      this.pushRect(verts, tx, tabY, tabW, tabH, bg[0], bg[1], bg[2], 0.98)
      this.pushOutline(verts, tx, tabY, tabW, tabH, active ? 2 : 1, ...(active ? [0.68, 1.0, 0.76] : phDim), 1.0)
      this.pushTextCenteredFit(verts, d.label, tx + tabW / 2, tabY + 8, tabW - 10, 1.5, fg[0], fg[1], fg[2], 1.0, true, 1.0)
      this.clickTargets.push({ x: tx, y: tabY, w: tabW, h: tabH, onClick: () => state.onSelectControllerDim?.(d.id) || 'silent' })
    }

    // Phosphor telemetry line
    const infoY = tabY + tabH + 10
    const posText = t('form.ui.controller_menu.pos', {
      x: Math.round(pos[0]),
      y: Math.round(pos[1]),
      z: Math.round(pos[2]),
    })
    const tagTxt = isHere ? t('form.ui.controller_menu.here_tag') : t('form.ui.controller_menu.remote_tag')
    const countText = `${tagTxt}  //  ${t('form.ui.controller_menu.count', { count: dimCount, max: maxPerDim })}`
    this.pushTextFit(verts, posText, innerScrX, infoY, Math.floor(innerScrW * 0.48), 1.5, ...phDim, 1.0, true, 1.0)
    const countFit = this.fitTextAndTruncate(countText, Math.floor(innerScrW * 0.48), 1.5, 1.0)
    const countW = this.measureText(countFit.text, countFit.scale)
    this.pushText(verts, countFit.text, innerScrX + innerScrW - countW, infoY, countFit.scale, ...(isHere ? phGreen : [0.95, 0.74, 0.24]))

    // Name input + SET / SAVE / CANCEL row
    const inputY = infoY + 22
    const inputH = 34
    const inputW = editingIdx !== null ? Math.max(160, innerScrW - 216) : Math.max(180, innerScrW - 118)
    this.pushRect(verts, innerScrX, inputY, inputW, inputH, 0.008, 0.025, 0.012, 1.0)
    this.pushOutline(verts, innerScrX, inputY, inputW, inputH, 2, ...(editingIdx !== null ? [0.46, 0.96, 0.98] : phGreen), 0.95)
    this.pushTextFit(verts, `> ${draftName}_`, innerScrX + 10, inputY + 10, inputW - 20, 1.5, ...phGreen, 1.0, true, 1.0)

    if (editingIdx !== null) {
      this.drawButton(verts, innerScrX + inputW + 8, inputY, 100, inputH, t('form.ui.controller_menu.apply_name'), () => state.onApplyRenameWaypoint?.() || 'silent', { textScale: 1.5 })
      this.drawButton(verts, innerScrX + inputW + 116, inputY, 100, inputH, t('form.ui.common.cancel'), () => state.onCancelRenameWaypoint?.() || 'silent', { danger: true, textScale: 1.5 })
    } else {
      const full = dimCount >= maxPerDim
      const canSet = isHere && !full
      this.drawButton(
        verts,
        innerScrX + inputW + 8,
        inputY,
        innerScrW - inputW - 8,
        inputH,
        full ? t('form.ui.controller_menu.slots_full', { count: dimCount, max: maxPerDim }) : t('form.ui.controller_menu.create'),
        () => state.onCreateWaypoint?.() || 'silent',
        { disabled: !canSet, textScale: 1.5 }
      )
    }

    // 3 phosphor waypoint slot cards for the selected dimension
    const listY = inputY + inputH + 12
    const statusBarH = 22
    const availH = Math.max(150, (scrY + scrH - statusBarH - 10) - listY)
    const rowGap = 8
    const rowH = Math.min(68, Math.floor((availH - (maxPerDim - 1) * rowGap) / maxPerDim))

    for (let s = 0; s < maxPerDim; s++) {
      const ry = listY + s * (rowH + rowGap)
      const entry = dimSlots[s]
      const wp = entry?.wp || null
      const wpIdx = entry?.index ?? -1
      const isEditing = wpIdx >= 0 && editingIdx === wpIdx

      this.pushRect(verts, innerScrX, ry, innerScrW, rowH, wp ? 0.025 : 0.014, wp ? 0.09 : 0.042, wp ? 0.04 : 0.02, 0.96)
      this.pushOutline(verts, innerScrX, ry, innerScrW, rowH, isEditing ? 2 : 1, ...(isEditing ? [0.46, 0.96, 0.98] : wp ? phGreen : [0.10, 0.34, 0.16]), 0.95)

      if (!wp) {
        this.pushTextFit(
          verts,
          t('form.ui.controller_menu.empty_slot', { num: s + 1 }),
          innerScrX + 14,
          ry + Math.floor(rowH * 0.36),
          innerScrW - 118,
          1.5,
          ...phDim,
          1.0,
          true,
          1.0
        )
        if (isHere) {
          const btnH = Math.min(32, rowH - 14)
          this.drawButton(
            verts,
            innerScrX + innerScrW - 92,
            ry + Math.floor((rowH - btnH) / 2),
            80,
            btnH,
            t('form.ui.controller_menu.create'),
            () => state.onCreateWaypoint?.(s) || 'silent',
            { textScale: 1.5 }
          )
        }
        continue
      }

      const btnGroupW = 286
      const infoMaxW = Math.max(100, innerScrW - btnGroupW - 22)
      this.pushTextFit(verts, t('form.ui.controller_menu.slot_title', { num: s + 1, name: wp.name }), innerScrX + 12, ry + 8, infoMaxW, 2, ...phGreen, 1.0, true, 1.2)
      this.pushTextFit(
        verts,
        t('form.ui.controller_menu.slot_coords', { x: Math.round(wp.x), y: Math.round(wp.y), z: Math.round(wp.z) }),
        innerScrX + 12,
        ry + Math.max(28, rowH - 22),
        infoMaxW,
        1.5,
        ...phDim,
        1.0,
        true,
        1.0
      )

      const btnH = Math.min(34, rowH - 16)
      const btnTop = ry + Math.floor((rowH - btnH) / 2)
      this.drawButton(verts, innerScrX + innerScrW - 282, btnTop, 74, btnH, t('form.ui.controller_menu.tp'), () => state.onTeleportWaypoint?.(wpIdx) || 'silent', { textScale: 1.5 })
      this.drawButton(verts, innerScrX + innerScrW - 202, btnTop, 64, btnH, t('form.ui.controller_menu.name'), () => state.onStartRenameWaypoint?.(wpIdx) || 'silent', { active: isEditing, textScale: 1.5 })
      this.drawButton(verts, innerScrX + innerScrW - 132, btnTop, 62, btnH, t('form.ui.controller_menu.overwrite'), () => state.onOverwriteWaypoint?.(wpIdx) || 'silent', { disabled: !isHere, textScale: 1.5 })
      this.drawButton(verts, innerScrX + innerScrW - 64, btnTop, 54, btnH, t('form.ui.controller_menu.del'), () => state.onDeleteWaypoint?.(wpIdx) || 'silent', { danger: true, textScale: 1.5 })
    }

    // Phosphor bottom status ticker
    const tickerTxt = isHere
      ? t('form.ui.controller_menu.hint')
      : t('form.ui.controller_menu.remote_hint', { dim: activeDimEntry.label })
    this.pushTextCenteredFit(verts, tickerTxt, cx, scrY + scrH - statusBarH + 2, scrW - 28, 1.5, ...phDim, 1.0, true, 1.0)

    // Physical lower handheld button deck
    const deckY = bezY + bezH + 12
    const deckMidY = deckY + Math.floor((deckH - 12) / 2)

    // Left: chunky 1990s cross D-pad (left/right cycle dimension tabs)
    const dpCx = sx + 82
    const dpCy = deckMidY - 2
    const armL = 74
    const armT = 26
    // Molded recess under D-pad
    this.pushRect(verts, dpCx - armL / 2 - 4, dpCy - armL / 2 - 4, armL + 8, armL + 8, 0.11, 0.12, 0.14, 1.0)
    // Vertical & horizontal D-pad arms
    this.pushRect(verts, dpCx - armT / 2, dpCy - armL / 2, armT, armL, 0.08, 0.09, 0.11, 1.0)
    this.pushRect(verts, dpCx - armL / 2, dpCy - armT / 2, armL, armT, 0.08, 0.09, 0.11, 1.0)
    this.pushOutline(verts, dpCx - armT / 2, dpCy - armL / 2, armT, armL, 1, 0.28, 0.31, 0.34, 0.7)
    this.pushOutline(verts, dpCx - armL / 2, dpCy - armT / 2, armL, armT, 1, 0.28, 0.31, 0.34, 0.7)
    // Center dimple + directional glyphs
    this.pushRect(verts, dpCx - 6, dpCy - 6, 12, 12, 0.13, 0.15, 0.17, 1.0)
    this.pushTextCenteredFit(verts, '<', dpCx - 24, dpCy - 8, 16, 1.5, 0.52, 0.88, 0.62, 0.95, true, 1.0)
    this.pushTextCenteredFit(verts, '>', dpCx + 24, dpCy - 8, 16, 1.5, 0.52, 0.88, 0.62, 0.95, true, 1.0)
    this.clickTargets.push({ x: dpCx - armL / 2, y: dpCy - armT / 2, w: armL / 2 - 4, h: armT, onClick: () => state.onCycleControllerDim?.(-1) || 'silent' })
    this.clickTargets.push({ x: dpCx + 4, y: dpCy - armT / 2, w: armL / 2 - 4, h: armT, onClick: () => state.onCycleControllerDim?.(1) || 'silent' })

    // Center: speaker grille slots + compact CLOSE button
    const spkX = cx - 58
    for (let si = 0; si < 7; si++) {
      this.pushRect(verts, spkX + si * 18, deckY + 6, 6, 20, 0.06, 0.07, 0.08, 1.0)
      this.pushRect(verts, spkX + si * 18 + 6, deckY + 6, 1, 20, 0.24, 0.27, 0.30, 0.55)
    }
    this.drawButton(verts, cx - 80, deckY + 42, 160, 36, t('form.ui.common.close_esc'), state.onCloseController, { danger: true, textScale: 1.5 })

    // Right: physical colored HOME (green, Oakridge) & CLIP (amber, Backrooms spawn) buttons
    const rightBtnW = 108
    const rightBtnH = 44
    const clipX = sx + shellW - 36 - rightBtnW
    const homeX = clipX - rightBtnW - 14
    const actY = deckMidY - Math.floor(rightBtnH / 2) - 4

    // HOME button (Oakridge house spawn)
    this.pushRect(verts, homeX, actY + 4, rightBtnW, rightBtnH, 0.06, 0.28, 0.13, 1.0)
    this.pushRect(verts, homeX, actY, rightBtnW, rightBtnH, 0.16, 0.72, 0.34, 1.0)
    this.pushRect(verts, homeX + 2, actY + 2, rightBtnW - 4, 4, 0.54, 0.98, 0.66, 0.95)
    this.pushOutline(verts, homeX, actY, rightBtnW, rightBtnH, 2, 0.06, 0.24, 0.11, 1.0)
    this.pushTextCenteredFit(verts, t('form.ui.controller_menu.home'), homeX + rightBtnW / 2, actY + 13, rightBtnW - 12, 2, 0.02, 0.10, 0.04, 1.0, true, 1.2)
    this.pushTextCenteredFit(verts, 'OAKRIDGE', homeX + rightBtnW / 2, actY + rightBtnH + 9, rightBtnW, 1.5, 0.56, 0.84, 0.62, 0.9, true, 1.0)
    this.clickTargets.push({ x: homeX, y: actY, w: rightBtnW, h: rightBtnH, onClick: () => state.onTeleportHome?.() || 'silent' })

    // CLIP button (Backrooms default spawnpoint)
    this.pushRect(verts, clipX, actY + 4, rightBtnW, rightBtnH, 0.38, 0.20, 0.04, 1.0)
    this.pushRect(verts, clipX, actY, rightBtnW, rightBtnH, 0.90, 0.58, 0.14, 1.0)
    this.pushRect(verts, clipX + 2, actY + 2, rightBtnW - 4, 4, 1.0, 0.86, 0.48, 0.95)
    this.pushOutline(verts, clipX, actY, rightBtnW, rightBtnH, 2, 0.32, 0.16, 0.03, 1.0)
    this.pushTextCenteredFit(verts, t('form.ui.controller_menu.clip'), clipX + rightBtnW / 2, actY + 13, rightBtnW - 12, 2, 0.14, 0.06, 0.01, 1.0, true, 1.2)
    this.pushTextCenteredFit(verts, 'BACKROOMS', clipX + rightBtnW / 2, actY + rightBtnH + 9, rightBtnW, 1.5, 0.94, 0.72, 0.36, 0.9, true, 1.0)
    this.clickTargets.push({ x: clipX, y: actY, w: rightBtnW, h: rightBtnH, onClick: () => state.onTeleportClip?.() || 'silent' })
  }

  renderJournalScreen(verts, texVerts, overlayVerts, width, height, state) {
    const journal = state.journal
    if (!journal) return
    const cx = Math.floor(width / 2)
    const btnW = 200
    const btnH = 34
    const btnX = cx - Math.floor(btnW / 2)
    const btnY = Math.max(8, height - 46)
    this.drawButton(verts, btnX, btnY, btnW, btnH, t('form.ui.common.close_esc'), state.onCloseJournal, { danger: true, textScale: 2 })
  }

  _getStickyScribbleSheet() {
    const texEntry = this.atlas?.loadUiTexture?.('wall_scribble.png', { filter: this.gl?.LINEAR })
    if (!texEntry || texEntry.isMissing || !texEntry.texture) return null
    const ver = texEntry.buildVersion || 1
    if (this._stickyScribbleSheet && this._stickyScribbleSheet.buildVersion === ver && this._stickyScribbleSheet.texture === texEntry.texture) {
      return this._stickyScribbleSheet
    }
    const built = buildWallGlyphMetrics(texEntry, 'scribble')
    if (built) this._stickyScribbleSheet = built
    return built
  }

  _drawStickyHandwrittenLines(texVerts, overlayVerts, lines, x, y, maxW, maxH, scale, seed = 0) {
    const sheet = this._getStickyScribbleSheet()
    const cleanLines = (Array.isArray(lines) ? lines : []).map((l) => String(l ?? ''))
    if (!sheet || !sheet.glyphs || !texVerts?.uiBuckets) {
      // Safe fallback to regular dark ink font if wall_scribble.png is unavailable
      const ink = [0.14, 0.11, 0.07]
      let ly = y
      const step = Math.round(22 * scale)
      for (let i = 0; i < cleanLines.length; i++) {
        if (cleanLines[i].length > 0) {
          this.pushTextFit(overlayVerts, cleanLines[i], x, ly, maxW, 1.55 * scale, ink[0], ink[1], ink[2], 1.0, false, 0.95)
        }
        ly += step
      }
      return
    }

    let batch = texVerts.uiBuckets.get('wall_scribble.png')
    if (!batch) {
      batch = new FloatBatch(2048)
      texVerts.uiBuckets.set('wall_scribble.png', batch)
    }

    // Deterministic lightweight PRNG matching wall_text.js organic handwriting jitter
    let s = (hashWallTextKey(cleanLines.join('\n'), seed) >>> 0) || 1
    const rand = () => {
      s = (s + 0x6d2b79f5) | 0
      let r = Math.imul(s ^ (s >>> 15), 1 | s)
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296
    }

    const resolveGlyph = (ch) => {
      const g = sheet.glyphs[mapCharToAsciiCell(ch)]
      if (g && !g.isEmpty) return g
      const up = ch.toUpperCase()
      if (up !== ch) {
        const gu = sheet.glyphs[mapCharToAsciiCell(up)]
        if (gu && !gu.isEmpty) return gu
      }
      const q = sheet.glyphs[63]
      return q && !q.isEmpty ? q : null
    }

    const gapRatio = 0.06
    const spaceRatio = 0.36
    // Measure widest line in normalized glyph units so handwriting fills the note cleanly
    let maxUnits = 8
    for (let li = 0; li < cleanLines.length; li++) {
      let units = 0
      const ln = cleanLines[li]
      for (let ci = 0; ci < ln.length; ci++) {
        const ch = ln[ci]
        if (ch === ' ') units += spaceRatio
        else {
          const gm = resolveGlyph(ch)
          units += (gm ? gm.coreRatio : 0.50) + gapRatio
        }
      }
      if (units > maxUnits) maxUnits = units
    }

    const lineCount = Math.max(1, cleanLines.length)
    const sizeByW = maxW / Math.max(1, maxUnits * 1.03)
    const sizeByH = maxH / (lineCount * 1.04)
    const charSize = Math.max(14 * scale, Math.min(28 * scale, sizeByW, sizeByH))
    const lineStep = charSize * 1.06
    const totalH = (lineCount - 1) * lineStep + charSize
    const startY = y + Math.max(0, (maxH - totalH) * 0.42)
    const globalTilt = (rand() - 0.5) * 0.032
    const shade = 0.13 // Dark charcoal marker ink against yellow sticky note

    for (let li = 0; li < cleanLines.length; li++) {
      const ln = cleanLines[li]
      if (!ln.trim()) continue
      const indent = ln.search(/\S/)
      let penX = indent > 0 ? indent * charSize * spaceRatio * 0.9 : 0
      const trimmed = ln.trim()
      const lineY = startY + li * lineStep + (rand() - 0.5) * (2.2 * scale)
      const jitterX = (rand() - 0.5) * (3.0 * scale)

      for (let ci = 0; ci < trimmed.length; ci++) {
        const ch = trimmed[ci]
        if (ch === ' ') {
          penX += charSize * spaceRatio * (0.85 + rand() * 0.25)
          continue
        }
        const gm = resolveGlyph(ch)
        if (!gm) {
          penX += charSize * spaceRatio
          continue
        }
        const sx = charSize * (0.90 + rand() * 0.20)
        const sy = charSize * (0.92 + rand() * 0.18)
        const angle = (rand() - 0.5) * 0.16
        const offY = (rand() - 0.5) * (charSize * 0.10)
        const adv = sx * (gm.coreRatio + gapRatio) * (0.92 + rand() * 0.14)
        const cx = x + jitterX + penX + adv * 0.5 - gm.coreCenterOffset * sx
        const cy = lineY + (cx - (x + maxW * 0.5)) * globalTilt + offY + charSize * 0.5
        const cosA = Math.cos(angle)
        const sinA = Math.sin(angle)
        const hx = sx * 0.5
        const hy = sy * 0.5

        // Screen-space top-left -> bottom-left -> bottom-right -> top-right
        const tlX = cx + (-hx) * cosA - (-hy) * sinA
        const tlY = cy + (-hx) * sinA + (-hy) * cosA
        const blX = cx + (-hx) * cosA - hy * sinA
        const blY = cy + (-hx) * sinA + hy * cosA
        const brX = cx + hx * cosA - hy * sinA
        const brY = cy + hx * sinA + hy * cosA
        const trX = cx + hx * cosA - (-hy) * sinA
        const trY = cy + hx * sinA + (-hy) * cosA

        this.pushTexQuadScalar(batch, tlX, tlY, blX, blY, brX, brY, trX, trY, gm.u0, gm.v0, gm.u1, gm.v1, shade)
        penX += adv
      }
    }
  }

  _joinLoreParagraphs(lines) {
    const out = []
    let cur = ''
    for (let i = 0; i < (Array.isArray(lines) ? lines.length : 0); i++) {
      const ln = String(lines[i] ?? '').trim()
      if (!ln) {
        if (cur) { out.push(cur); cur = '' }
      } else {
        cur = cur ? `${cur} ${ln}` : ln
      }
    }
    if (cur) out.push(cur)
    return out
  }

  _wrapLoreParagraphs(lines, maxW, fontScale) {
    const paras = this._joinLoreParagraphs(lines)
    const wrapped = []
    for (let p = 0; p < paras.length; p++) {
      if (p > 0) wrapped.push('')
      const wl = this.wrapText(paras[p], maxW, fontScale)
      for (let i = 0; i < wl.length; i++) wrapped.push(wl[i])
    }
    return wrapped
  }

  renderLoreNoteScreen(verts, texVerts, overlayVerts, width, height, state) {
    const note = state.loreNote
    if (!note) return
    const docType = note.docType || 'paper_note'
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.015, 0.012, 0.78)

    let docBottomY = cy + 160

    if (docType === 'sticky_note') {
      const s = Math.min(1.0, (width - 40) / 340, (height - 96) / 340)
      const w = Math.round(332 * s)
      const h = Math.round(332 * s)
      const x = Math.floor(cx - w / 2)
      const y = Math.floor(Math.max(18, cy - h / 2 - 22))
      docBottomY = y + h

      this.pushRect(verts, x + Math.round(6 * s), y + Math.round(10 * s), w, h, 0.0, 0.0, 0.0, 0.36)
      this.drawUITextureRect(texVerts, 'sticky_note_gui.png', x, y, w, h, 0, 0, null, null, 1.0, 'bg')

      // Pure handwritten message using wall_scribble.png glyphs (no title bar or divider)
      const padX = Math.round(28 * s)
      const padTop = Math.round(52 * s)
      const padBottom = Math.round(28 * s)
      this._drawStickyHandwrittenLines(
        texVerts,
        overlayVerts,
        Array.isArray(note.lines) ? note.lines : [],
        x + padX,
        y + padTop,
        w - padX * 2,
        h - padTop - padBottom,
        s,
        Number(note.noteId) || 0
      )
    } else if (docType === 'newspaper') {
      const s = Math.min(1.0, (width - 32) / 680, (height - 88) / 440)
      const w = Math.round(680 * s)
      const h = Math.round(440 * s)
      const x = Math.floor(cx - w / 2)
      const y = Math.floor(Math.max(12, cy - h / 2 - 20))
      docBottomY = y + h

      this.pushRect(verts, x + Math.round(8 * s), y + Math.round(10 * s), w, h, 0.0, 0.0, 0.0, 0.44)
      this.drawUITextureRect(texVerts, 'newspaper_gui.png', x, y, w, h, 0, 0, null, null, 1.0, 'bg')

      const ink = [0.10, 0.09, 0.08]
      const inkSoft = [0.22, 0.19, 0.16]
      const marginX = Math.round(24 * s)
      const innerW = w - marginX * 2

      // Aligned strictly inside newspaper_gui.png's baked rules (56-57, 60, 78-79, 418)
      const masthead = String(note.masthead || t('form.ui.lore_note.newspaper_masthead', null, 'THE OAKRIDGE HERALD'))
      this.pushTextCenteredFit(overlayVerts, masthead, cx, y + Math.round(19 * s), innerW, 3.05 * s, ink[0], ink[1], ink[2], 1.0, false, 1.5)
      this.pushTextCenteredFit(overlayVerts, String(note.edition || t('form.ui.lore_note.edition_fallback', null, 'OAKRIDGE ARCHIVE')), cx, y + Math.round(65 * s), innerW, 1.15 * s, inkSoft[0], inkSoft[1], inkSoft[2], 1.0, false, 0.85)

      // Headline & subhead with clean clearance below y=79 baked rule
      this.pushTextCenteredFit(overlayVerts, String(note.headline || ''), cx, y + Math.round(88 * s), innerW, 2.45 * s, ink[0], ink[1], ink[2], 1.0, false, 1.25)
      if (note.subhead) {
        this.pushTextCenteredFit(overlayVerts, String(note.subhead), cx, y + Math.round(113 * s), innerW, 1.32 * s, inkSoft[0], inkSoft[1], inkSoft[2], 1.0, false, 0.92)
      }
      this.pushRect(overlayVerts, x + marginX, y + Math.round(130 * s), innerW, Math.max(1, Math.round(1.5 * s)), ink[0], ink[1], ink[2], 0.72)

      // Balanced two-column body spanning full width down to y=408 (clear of footer line at y=418)
      const bodyTop = y + Math.round(139 * s)
      const textBottom = y + Math.round(408 * s)
      const colGap = Math.round(22 * s)
      const colW = Math.floor((innerW - colGap) / 2)
      const leftX = x + marginX
      const rightX = leftX + colW + colGap

      // Left column: Retro pixelated 4:3 halftone photo + caption
      const imgBoxW = Math.round(220 * s)
      const imgBoxH = Math.round(165 * s)
      const imgX = leftX + Math.floor((colW - imgBoxW) / 2)
      const imgY = bodyTop + Math.round(2 * s)
      if (note.image) {
        this.drawUITextureRect(texVerts, String(note.image), imgX, imgY, imgBoxW, imgBoxH, 0, 0, null, null, 1.0, 'fg')
        this.pushOutline(overlayVerts, imgX - 1, imgY - 1, imgBoxW + 2, imgBoxH + 2, Math.max(1, Math.round(1.5 * s)), ink[0], ink[1], ink[2], 0.85)
      }
      let capEndY = imgY + imgBoxH + Math.round(6 * s)
      if (note.caption) {
        const capLines = this.wrapText(String(note.caption), colW - Math.round(8 * s), 1.12 * s)
        for (let ci = 0; ci < Math.min(2, capLines.length); ci++) {
          this.pushTextCenteredFit(overlayVerts, capLines[ci], leftX + colW / 2, capEndY, colW - 6, 1.1 * s, inkSoft[0], inkSoft[1], inkSoft[2], 1.0, false, 0.85)
          capEndY += Math.round(13 * s)
        }
      }

      // Column divider rule
      const dividerX = leftX + colW + Math.floor(colGap / 2)
      this.pushRect(overlayVerts, dividerX, bodyTop, 1, textBottom - bodyTop, inkSoft[0], inkSoft[1], inkSoft[2], 0.48)

      // Reflow full paragraphs dynamically so both columns fill cleanly with larger crisp text
      let chosenScale = 1.44 * s
      let chosenStep = Math.round(15.6 * s)
      let flowLines = []
      for (const trySc of [1.44, 1.34, 1.24, 1.14]) {
        const sc = trySc * s
        const st = Math.round(Math.max(11.5, trySc * 10.6) * s)
        const lines = [
          ...this._wrapLoreParagraphs(note.leftCol, colW - Math.round(8 * s), sc),
          '',
          ...this._wrapLoreParagraphs(note.rightCol, colW - Math.round(8 * s), sc),
        ].filter((ln, idx, arr) => !(ln === '' && (idx === 0 || arr[idx - 1] === '')))
        const lc = Math.max(1, Math.floor((textBottom - (capEndY + Math.round(8 * s))) / st))
        const rc = Math.max(1, Math.floor((textBottom - bodyTop) / st))
        chosenScale = sc
        chosenStep = st
        flowLines = lines
        if (lines.length <= lc + rc) break
      }

      const finalLeftCap = Math.max(1, Math.floor((textBottom - (capEndY + Math.round(8 * s))) / chosenStep))
      let leftY = capEndY + Math.round(8 * s)
      let cursor = 0
      for (let i = 0; i < finalLeftCap && cursor < flowLines.length; i++, cursor++) {
        const ln = flowLines[cursor]
        if (ln.length > 0) {
          this.pushText(overlayVerts, ln, leftX + 2, leftY, chosenScale, ink[0], ink[1], ink[2], 1.0, false)
        }
        leftY += chosenStep
      }
      // Trim leading blank line at top of right column
      while (cursor < flowLines.length && flowLines[cursor] === '') cursor++
      let rightY = bodyTop + Math.round(2 * s)
      while (cursor < flowLines.length && rightY + chosenStep <= textBottom + 2) {
        const ln = flowLines[cursor++]
        if (ln.length > 0) {
          this.pushText(overlayVerts, ln, rightX + 4, rightY, chosenScale, ink[0], ink[1], ink[2], 1.0, false)
        }
        rightY += chosenStep
      }
    } else {
      // paper_note — handwritten parchment sheet with full-width auto-scaled prose and bottom signature
      const s = Math.min(1.0, (width - 40) / 360, (height - 88) / 410)
      const w = Math.round(356 * s)
      const h = Math.round(406 * s)
      const x = Math.floor(cx - w / 2)
      const y = Math.floor(Math.max(14, cy - h / 2 - 20))
      docBottomY = y + h

      this.pushRect(verts, x + Math.round(7 * s), y + Math.round(9 * s), w, h, 0.0, 0.0, 0.0, 0.40)
      this.drawUITextureRect(texVerts, 'paper_note_gui.png', x, y, w, h, 0, 0, null, null, 1.0, 'bg')

      const padX = Math.round(28 * s)
      const maxTextW = w - padX * 2
      const ink = [0.16, 0.12, 0.08]
      const inkSig = [0.24, 0.18, 0.12]

      // Parse raw lines into structured blocks (preserving blank lines, checklists, ledger rows, salutations, headers)
      const rawLines = Array.isArray(note.lines) ? note.lines.map((l) => String(l ?? '')) : []
      const blocks = []
      let curLines = []
      const flushBlock = () => {
        if (curLines.length === 0) return
        const isStructured = curLines.some((ln) => /^(\s*\[[ xX]\]|\s*\d{2,4}\s*[-:]|\s*\d{2}:\d{2}\s*(AM|PM)?\s*[-:]|\s{2,}\S)/.test(ln))
        if (isStructured) {
          const items = []
          for (const ln of curLines) {
            const trimmed = ln.trim()
            if (!trimmed) continue
            if (/^\s{2,}\S/.test(ln) && items.length > 0) {
              items[items.length - 1] = `${items[items.length - 1]} ${trimmed}`
            } else {
              items.push(trimmed)
            }
          }
          for (const item of items) blocks.push(item)
        } else {
          blocks.push(curLines.map((ln) => ln.trim()).filter(Boolean).join(' '))
        }
        curLines = []
      }
      for (const ln of rawLines) {
        if (ln.trim().length === 0) {
          flushBlock()
          if (blocks.length > 0 && blocks[blocks.length - 1] !== '') blocks.push('')
        } else {
          curLines.push(ln)
        }
      }
      flushBlock()
      while (blocks.length > 0 && blocks[blocks.length - 1] === '') blocks.pop()

      // Derive clean bottom signature from meta (strip date prefix & parenthetical role) if note isn't already signed
      const lastNonEmpty = [...blocks].reverse().find((b) => b.length > 0) || ''
      const alreadySigned = /(^|\s)[-—]\s*[A-Z][a-zA-Z.]*(\s+[A-Z][a-zA-Z.]*)?$/.test(lastNonEmpty)
      let signature = ''
      if (!alreadySigned && note.meta) {
        const rawAuthor = String(note.meta)
          .replace(/^\s*\d{1,2}\/\d{1,2}\/\d{2,4}\s*[-–—]\s*/, '')
          .replace(/\s*\([^)]*\)\s*$/, '')
          .trim()
        if (rawAuthor) signature = `- ${rawAuthor}`
      }

      const bodyTop = y + Math.round(28 * s)
      const bottomLimit = y + h - Math.round(22 * s)
      const usableH = bottomLimit - bodyTop

      // Pick the largest comfortable ink scale that fits every wrapped line + bottom signature inside the parchment
      const scaleCandidates = [1.72, 1.62, 1.54, 1.46, 1.38, 1.30, 1.22, 1.15]
      let chosenScale = 1.15 * s
      let chosenStep = Math.round(14 * s)
      let flowLines = []

      for (const baseScale of scaleCandidates) {
        const sc = baseScale * s
        const step = Math.max(Math.round(11 * s), Math.round(baseScale * 10.6 * s))
        const blankStep = Math.max(Math.round(6 * s), Math.round(step * 0.62))
        const lines = []
        for (const blk of blocks) {
          if (blk === '') {
            lines.push({ text: '', blank: true })
          } else {
            for (const wl of this.wrapText(blk, maxTextW, sc)) {
              lines.push({ text: wl, blank: false })
            }
          }
        }
        let totalH = 0
        for (const item of lines) totalH += item.blank ? blankStep : step
        if (signature) totalH += Math.round(step * 0.55) + step
        chosenScale = sc
        chosenStep = step
        flowLines = lines
        if (totalH <= usableH) break
      }

      const blankStep = Math.max(Math.round(6 * s), Math.round(chosenStep * 0.62))
      let ly = bodyTop
      for (let i = 0; i < flowLines.length; i++) {
        const item = flowLines[i]
        const rowH = item.blank ? blankStep : chosenStep
        if (ly + rowH > (signature ? bottomLimit - chosenStep - Math.round(4 * s) : bottomLimit)) break
        if (!item.blank && item.text.length > 0) {
          this.pushText(overlayVerts, item.text, x + padX, ly, chosenScale, ink[0], ink[1], ink[2], 1.0, false)
        }
        ly += rowH
      }

      if (signature) {
        const sigScale = Math.min(chosenScale * 1.02, 1.68 * s)
        const sigW = this.measureText(signature, sigScale)
        const sigX = Math.max(x + padX, x + w - padX - sigW)
        const sigY = Math.min(bottomLimit - chosenStep + Math.round(2 * s), Math.max(ly + Math.round(chosenStep * 0.4), bodyTop))
        this.pushTextFit(overlayVerts, signature, sigX, sigY, maxTextW, sigScale, inkSig[0], inkSig[1], inkSig[2], 0.96, false, 1.0 * s)
      }
    }

    const btnW = 200
    const btnH = 34
    const btnX = cx - Math.floor(btnW / 2)
    const btnY = Math.max(8, Math.min(height - btnH - 12, docBottomY + 12))
    this.drawButton(overlayVerts, btnX, btnY, btnW, btnH, t('form.ui.lore_note.close', null, 'CLOSE [ESC]'), state.onCloseLoreNote, { danger: true, textScale: 2 })
  }

  renderComputerScreen(verts, texVerts, overlayVerts, width, height, state) {
    const comp = state.computer
    if (!comp) return
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)

    this.pushRect(verts, 0, 0, width, height, 0.01, 0.02, 0.01, 0.84)

    const boxW = Math.min(980, width - 24)
    const boxH = Math.min(600, height - 24)
    const bx = Math.floor(cx - boxW / 2)
    const by = Math.floor(cy - boxH / 2)

    this.drawTerminalBox(verts, bx, by, boxW, boxH, t('form.ui.computer.title'), 0.98)
    this.drawScanlines(verts, width, height)

    const playerStats = {
      health: state.health ?? 20,
      maxHealth: state.maxHealth ?? 20,
      stamina: state.stamina ?? 100,
      unlockedPerks: state.unlockedPerks || [],
      unlockedSysLogs: state.unlockedSysLogs || [],
    }
    const folders = getDesktopFolders(comp.seed ?? 0, playerStats)

    // Top Search Bar + Shutdown button
    const topY = by + 48
    const sideX = bx + 18
    const sideW = 226
    const mainX = sideX + sideW + 14
    const mainW = bx + boxW - 18 - mainX

    this.pushTextFit(verts, t('form.ui.computer.search_label'), sideX, topY + 9, 86, 2, ...C_GREEN_DIM, 1.0, true, 1.0)
    const searchX = sideX + 92
    const searchW = Math.max(120, boxW - 36 - 92 - 208)
    const searchFocused = comp.focusField === 'search'
    this.pushRect(verts, searchX, topY, searchW, 34, ...C_PANEL_IN, 0.96)
    this.pushOutline(verts, searchX, topY, searchW, 34, 2, ...(searchFocused ? C_GREEN : C_GREEN_DIM), 1.0)
    this.clickTargets.push({
      x: searchX,
      y: topY,
      w: searchW,
      h: 34,
      onClick: () => {
        state.onFocusComputerField?.('search')
        return 'slot'
      },
    })
    const queryStr = comp.searchQuery || ''
    if (queryStr.length > 0 || searchFocused) {
      let disp = queryStr
      const suffix = searchFocused ? '_' : ''
      const maxSearchW = searchW - 20
      while (disp.length > 0 && this.measureText(disp + suffix, 2) > maxSearchW) {
        disp = disp.slice(1)
      }
      this.pushText(verts, disp + suffix, searchX + 10, topY + 9, 2, ...C_GREEN)
    } else {
      this.pushTextFit(verts, t('form.ui.computer.search_placeholder'), searchX + 10, topY + 11, searchW - 20, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    }

    if (queryStr.length > 0) {
      this.drawButton(verts, searchX + searchW + 8, topY, 44, 34, t('form.ui.computer.clr'), () => {
        state.onClearComputerSearch?.()
      }, { textScale: 1.5 })
    }
    this.drawButton(verts, bx + boxW - 166, topY, 148, 34, t('form.ui.common.exit_esc'), state.onCloseComputer, { danger: true, textScale: 1.5 })

    // Left Desktop Icons Rail
    const panelY = topY + 46
    const panelH = by + boxH - 18 - panelY
    this.pushRect(verts, sideX, panelY, sideW, panelH, ...C_PANEL_IN, 0.96)
    this.pushOutline(verts, sideX, panelY, sideW, panelH, 2, ...C_GREEN_DIM, 1.0)

    this.pushTextFit(verts, t('form.ui.computer.programs'), sideX + 12, panelY + 12, sideW - 24, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    let iconY = panelY + 34
    for (let i = 0; i < DESKTOP_PROGRAMS.length; i++) {
      const prog = DESKTOP_PROGRAMS[i]
      const active = !queryStr && comp.activeWindow === prog.id
      this.drawButton(
        verts,
        sideX + 10,
        iconY,
        sideW - 20,
        36,
        prog.label,
        () => state.onOpenComputerProgram?.(prog.id),
        { active, textScale: 1.5 }
      )
      iconY += 44
    }

    this.pushTextFit(verts, t('form.ui.computer.folders'), sideX + 12, iconY + 8, sideW - 24, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
    iconY += 30
    for (let i = 0; i < folders.length; i++) {
      const folder = folders[i]
      const active = !queryStr && comp.activeWindow === 'folder' && comp.selectedFolderId === folder.id
      this.drawButton(
        verts,
        sideX + 10,
        iconY,
        sideW - 20,
        36,
        folder.label,
        () => state.onOpenComputerFolder?.(folder.id),
        { active, textScale: 1.5 }
      )
      iconY += 44
    }

    // Main Workspace Pane
    this.pushRect(verts, mainX, panelY, mainW, panelH, ...C_PANEL_IN, 0.97)
    this.pushOutline(verts, mainX, panelY, mainW, panelH, 2, ...C_GREEN_DIM, 1.0)

    const innerX = mainX + 16
    const innerW = mainW - 32

    if (queryStr.trim().length > 0) {
      const results = searchDesktopEntries(comp.seed ?? 0, queryStr, playerStats)
      this.pushTextFit(verts, t('form.ui.computer.search_results', { count: results.length }), innerX, panelY + 14, innerW, 2, ...C_GREEN, 1.0, true, 1.0)
      if (results.length === 0) {
        this.pushTextFit(verts, t('form.ui.computer.search_empty'), innerX, panelY + 56, innerW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
      } else {
        let ry = panelY + 48
        const maxShow = Math.min(results.length, 6)
        for (let i = 0; i < maxShow; i++) {
          const r = results[i]
          const tag = r.kind === 'program'
            ? t('form.ui.computer.tag_exe')
            : r.kind === 'folder'
              ? t('form.ui.computer.tag_dir')
              : t('form.ui.computer.tag_txt')
          const hovered = this.isHovered(innerX, ry, innerW, 52)
          this.pushRect(verts, innerX, ry, innerW, 52, ...(hovered ? C_GREEN_DARK : C_PANEL), 0.95)
          this.pushOutline(verts, innerX, ry, innerW, 52, 1, ...(hovered ? C_GREEN : C_GREEN_DIM), 1.0)
          this.pushTextFit(verts, `${tag} ${r.label}`, innerX + 12, ry + 8, innerW - 24, 2, ...C_GREEN, 1.0, true, 1.2)
          this.pushTextFit(verts, r.subtitle, innerX + 12, ry + 32, innerW - 24, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
          this.clickTargets.push({
            x: innerX,
            y: ry,
            w: innerW,
            h: 52,
            onClick: () => {
              state.onClearComputerSearch?.()
              if (r.kind === 'program') state.onOpenComputerProgram?.(r.id)
              else if (r.kind === 'folder') state.onOpenComputerFolder?.(r.folderId)
              else state.onOpenComputerFolder?.(r.folderId, r.id)
            },
          })
          ry += 60
        }
      }
      return
    }

    if (comp.activeWindow === 'folder') {
      const folder = folders.find((f) => f.id === comp.selectedFolderId) || folders[0]
      const decSuffix = typeof folder.totalUnlockable === 'number'
        ? t('form.ui.computer.dir_decrypted', { unlocked: folder.unlockedCount, total: folder.totalUnlockable })
        : ''
      this.pushTextFit(verts, `${t('form.ui.computer.dir_title', { label: folder.label })}${decSuffix}`, innerX, panelY + 14, innerW, 2, ...C_GREEN, 1.0, true, 1.1)

      const viewY = panelY + 46
      const viewH = panelH - 60
      const listW = 224
      const docX = innerX + listW + 12
      const docW = innerW - listW - 12

      this.pushRect(verts, innerX, viewY, listW, viewH, ...C_PANEL, 0.96)
      this.pushOutline(verts, innerX, viewY, listW, viewH, 1, ...C_GREEN_DIM, 1.0)

      const pageSize = Math.max(4, Math.floor((viewH - 48) / 38))
      const totalPages = Math.max(1, Math.ceil(folder.files.length / pageSize))
      const filePage = Math.max(0, Math.min(totalPages - 1, comp.folderFilePage || 0))
      const startIdx = filePage * pageSize
      const pageFiles = folder.files.slice(startIdx, startIdx + pageSize)
      const selectedId = comp.selectedFileId || folder.files[0]?.id

      for (let i = 0; i < pageFiles.length; i++) {
        const f = pageFiles[i]
        const globalIdx = startIdx + i
        const fActive = selectedId === f.id
        const fy = viewY + 8 + i * 38
        const isLocked = f.unlocked === false
        const btnLabel = isLocked
          ? t('form.ui.computer.locked_slot', { num: String(globalIdx + 1).padStart(2, '0') })
          : f.label
        this.drawButton(
          verts,
          innerX + 8,
          fy,
          listW - 16,
          32,
          btnLabel,
          () => state.onOpenComputerFolder?.(folder.id, f.id),
          { active: fActive, textScale: 1.5, minScale: 1.0 }
        )
      }

      if (totalPages > 1) {
        const pagerY = viewY + viewH - 36
        this.drawButton(verts, innerX + 8, pagerY, 64, 28, t('form.ui.common.prev_short'), () => state.onChangeComputerFilePage?.(-1), {
          disabled: filePage === 0,
          textScale: 1.5,
        })
        this.pushTextCentered(verts, `${filePage + 1}/${totalPages}`, innerX + Math.floor(listW / 2), pagerY + 8, 1.5, ...C_GREEN)
        this.drawButton(verts, innerX + listW - 72, pagerY, 64, 28, t('form.ui.common.next_short'), () => state.onChangeComputerFilePage?.(1), {
          disabled: filePage >= totalPages - 1,
          textScale: 1.5,
        })
      }

      const activeFile = folder.files.find((f) => f.id === selectedId) || folder.files[0]
      this.pushRect(verts, docX, viewY, docW, viewH, ...C_PANEL, 0.96)
      this.pushOutline(verts, docX, viewY, docW, viewH, 1, ...C_GREEN_DIM, 1.0)
      if (activeFile) {
        const isLocked = activeFile.unlocked === false
        const headerTitle = isLocked ? t('form.ui.computer.encrypted_filename') : activeFile.label
        this.pushTextFit(verts, headerTitle, docX + 14, viewY + 12, docW - 28, 2, ...(isLocked ? C_PACK_BRASS : C_GREEN), 1.0, true, 1.2)
        let bodyY = viewY + 42
        if (activeFile.title) {
          const titleLines = this.wrapText(activeFile.title, docW - 28, 1.5)
          for (let tl = 0; tl < Math.min(2, titleLines.length); tl++) {
            this.pushText(verts, titleLines[tl], docX + 14, bodyY, 1.5, ...(isLocked ? C_WARN : C_GREEN_DIM))
            bodyY += 16
          }
          bodyY += 8
        }

        const rawLines = Array.isArray(activeFile.lines) ? activeFile.lines : []
        const wrappedBody = []
        for (const raw of rawLines) {
          if (!String(raw).trim()) {
            wrappedBody.push('')
          } else {
            for (const wl of this.wrapText(raw, docW - 28, 1.5)) {
              wrappedBody.push(wl)
            }
          }
        }
        const lineStep = 18
        const maxBodyLines = Math.max(4, Math.floor((viewY + viewH - 12 - bodyY) / lineStep))
        for (let li = 0; li < wrappedBody.length && li < maxBodyLines; li++) {
          this.pushText(
            verts,
            wrappedBody[li],
            docX + 14,
            bodyY + li * lineStep,
            1.5,
            ...(isLocked ? C_GREEN_DIM : C_GREEN)
          )
        }
      }
      return
    }

    if (comp.activeWindow === 'admin') {
      this.pushTextFit(verts, t('form.ui.computer.admin.header'), innerX, panelY + 14, innerW, 2, ...C_GREEN, 1.0, true, 1.2)
      this.pushTextFit(verts, t('form.ui.computer.admin.prompt'), innerX, panelY + 48, innerW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)

      const inputY = panelY + 70
      const inputW = innerW - 142
      const adminFocused = comp.focusField === 'admin'
      this.pushRect(verts, innerX, inputY, inputW, 42, ...C_PANEL, 0.98)
      this.pushOutline(verts, innerX, inputY, inputW, 42, 2, ...(adminFocused ? C_GREEN : C_GREEN_DIM), 1.0)
      this.clickTargets.push({
        x: innerX,
        y: inputY,
        w: inputW,
        h: 42,
        onClick: () => {
          state.onFocusComputerField?.('admin')
          return 'slot'
        },
      })
      const aStr = comp.adminInput || ''
      if (aStr.length > 0 || adminFocused) {
        let disp = aStr
        const suffix = adminFocused ? '_' : ''
        const maxInputW = inputW - 24
        while (disp.length > 0 && this.measureText(disp + suffix, 2) > maxInputW) {
          disp = disp.slice(1)
        }
        this.pushText(verts, disp + suffix, innerX + 12, inputY + 12, 2, ...C_GREEN)
      } else {
        this.pushTextFit(verts, t('form.ui.computer.admin.placeholder'), innerX + 12, inputY + 14, inputW - 24, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
      }

      this.drawButton(verts, innerX + inputW + 10, inputY, 132, 42, t('form.ui.computer.admin.unlock'), () => {
        state.onSubmitAdminPassword?.()
        return 'silent'
      }, { textScale: 2 })

      if (comp.adminFeedback) {
        const isErr = Boolean(comp.adminFeedbackError)
        this.pushTextFit(verts, comp.adminFeedback, innerX, inputY + 52, innerW, 1.5, ...(isErr ? C_WARN : C_GREEN), 1.0, true, 1.0)
      } else {
        this.pushTextFit(verts, t('form.ui.computer.admin.default_hint'), innerX, inputY + 52, innerW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
      }

      if (!_cachedPerkValues) _cachedPerkValues = Object.values(PERK_DEFS)
      const perks = _cachedPerkValues
      const unlockedSet = _uiUnlockedPerksScratch
      unlockedSet.clear()
      if (playerStats.unlockedPerks) {
        for (const p of playerStats.unlockedPerks) unlockedSet.add(p)
      }
      const cols = 2
      const colGap = 12
      const colW = Math.floor((innerW - colGap) / cols)
      const startY = inputY + 78
      const availPerkH = Math.max(210, panelY + panelH - 12 - startY)
      const rowStep = Math.min(100, Math.floor(availPerkH / 3))
      const cardH = Math.max(64, rowStep - 8)

      for (let i = 0; i < perks.length; i++) {
        const perk = perks[i]
        const col = i % cols
        const row = Math.floor(i / cols)
        const pxCard = innerX + col * (colW + colGap)
        const pyCard = startY + row * rowStep
        const unlocked = unlockedSet.has(perk.id)
        this.pushRect(verts, pxCard, pyCard, colW, cardH, ...(unlocked ? [0.02, 0.11, 0.04] : C_PANEL), 0.96)
        this.pushOutline(verts, pxCard, pyCard, colW, cardH, 2, ...(unlocked ? C_GREEN : C_GREEN_DIM), 1.0)
        this.pushTextFit(verts, perk.name, pxCard + 12, pyCard + 10, colW - 24, 1.5, ...(unlocked ? C_GREEN : C_GREEN_DIM), 1.0, true, 1.0)
        const pDescLines = this.wrapText(perk.desc, colW - 24, 1.5)
        for (let dl = 0; dl < Math.min(2, pDescLines.length); dl++) {
          this.pushText(verts, pDescLines[dl], pxCard + 12, pyCard + 30 + dl * 15, 1.5, ...C_GREEN_DIM)
        }
        const badge = unlocked ? t('form.ui.achievements.status_unlocked') : t('form.ui.achievements.status_locked')
        this.pushText(verts, badge, pxCard + 12, pyCard + cardH - 22, 1.5, ...(unlocked ? C_GREEN : C_WARN))
      }
      return
    }

    if (comp.activeWindow === 'shop') {
      const coins = state.coins ?? 0
      const catalog = Array.isArray(comp.shopCatalog) ? comp.shopCatalog : []
      const cart = comp.cart || {}

      const coinTxt = t('form.ui.computer.shop.coins', { coins })
      const coinW = this.measureText(coinTxt, 2)
      this.pushTextFit(verts, t('form.ui.computer.shop.header'), innerX, panelY + 14, innerW - coinW - 18, 2, ...C_GREEN, 1.0, true, 1.2)
      this.pushText(verts, coinTxt, innerX + innerW - coinW, panelY + 14, 2, ...C_PACK_BRASS)

      const pageSize = 5
      const totalPages = Math.max(1, Math.ceil(catalog.length / pageSize))
      const page = Math.max(0, Math.min(totalPages - 1, comp.shopPage || 0))
      const slice = catalog.slice(page * pageSize, (page + 1) * pageSize)

      let rowY = panelY + 46
      for (let i = 0; i < slice.length; i++) {
        const itemDef = slice[i]
        const regItem = Registry.getItem(itemDef.id)
        const qty = cart[itemDef.id] || 0
        this.pushRect(verts, innerX, rowY, innerW, 54, ...C_PANEL, 0.95)
        this.pushOutline(verts, innerX, rowY, innerW, 54, 1, ...(qty > 0 ? C_GREEN : C_GREEN_DIM), 1.0)

        if (regItem) {
          this.drawItemIcon(texVerts, overlayVerts, { item: regItem, count: 1 }, innerX + 8, rowY + 7, 40)
        }
        const textMaxW = Math.max(120, innerW - 220)
        this.pushTextFit(verts, itemDef.name, innerX + 58, rowY + 10, textMaxW, 2, ...C_GREEN, 1.0, true, 1.2)
        this.pushTextFit(verts, t('form.ui.computer.shop.price', { price: itemDef.price }), innerX + 58, rowY + 34, textMaxW, 1.5, ...C_PACK_BRASS, 1.0, true, 1.0)

        this.drawButton(verts, innerX + innerW - 146, rowY + 11, 34, 32, '-', () => {
          state.onAdjustShopCart?.(itemDef.id, -1)
        }, { disabled: qty <= 0, textScale: 2 })
        this.pushTextCentered(verts, String(qty), innerX + innerW - 88, rowY + 18, 2, ...C_GREEN)
        this.drawButton(verts, innerX + innerW - 64, rowY + 11, 34, 32, '+', () => {
          state.onAdjustShopCart?.(itemDef.id, 1)
        }, { textScale: 2 })

        rowY += 60
      }

      let totalCount = 0
      let totalCost = 0
      for (const itemDef of catalog) {
        const q = cart[itemDef.id] || 0
        if (q > 0) {
          totalCount += q
          totalCost += q * itemDef.price
        }
      }

      const footY = panelY + panelH - 102
      if (totalPages > 1) {
        this.drawButton(verts, innerX, footY, 80, 30, t('form.ui.common.prev'), () => state.onChangeShopPage?.(-1), { disabled: page === 0, textScale: 1.5 })
        this.pushTextCentered(verts, `${page + 1}/${totalPages}`, innerX + 116, footY + 9, 1.5, ...C_GREEN)
        this.drawButton(verts, innerX + 150, footY, 80, 30, t('form.ui.common.next'), () => state.onChangeShopPage?.(1), { disabled: page >= totalPages - 1, textScale: 1.5 })
      }
      const fbX = innerX + (totalPages > 1 ? 244 : 0)
      const fbMaxW = innerX + innerW - fbX
      if (comp.shopFeedback) {
        this.pushTextFit(verts, comp.shopFeedback, fbX, footY + 9, fbMaxW, 1.5, ...(comp.shopFeedbackError ? C_WARN : C_GREEN), 1.0, true, 1.0)
      } else {
        this.pushTextFit(verts, t('form.ui.computer.shop.courier_hint'), fbX, footY + 9, fbMaxW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
      }

      const barY = panelY + panelH - 58
      this.pushRect(verts, innerX, barY, innerW, 44, ...C_PANEL, 0.96)
      this.pushOutline(verts, innerX, barY, innerW, 44, 2, ...C_GREEN_DIM, 1.0)
      const canAfford = totalCount > 0 && coins >= totalCost
      this.pushTextFit(
        verts,
        t('form.ui.computer.shop.cart_summary', { count: totalCount, cost: totalCost }),
        innerX + 12,
        barY + 14,
        innerW - 216,
        2,
        ...(totalCost > coins ? C_WARN : C_GREEN),
        1.0,
        true,
        1.0
      )
      this.drawButton(verts, innerX + innerW - 196, barY + 5, 186, 34, t('form.ui.computer.shop.order_btn'), () => {
        state.onSubmitShopOrder?.()
        return 'silent'
      }, { disabled: !canAfford, textScale: 1.5 })
      return
    }

    if (comp.activeWindow === 'pong') {
      const pong = comp.pong
      this.pushTextFit(verts, t('form.ui.computer.pong.header', { player: pong.playerScore, cpu: pong.cpuScore }), innerX, panelY + 14, innerW - 126, 2, ...C_GREEN, 1.0, true, 1.2)
      this.drawButton(verts, innerX + innerW - 110, panelY + 8, 110, 30, t('form.ui.computer.pong.reset'), () => state.onResetPong?.(), { textScale: 1.5 })

      const cX = innerX
      const cY = panelY + 48
      const cW = innerW
      const cH = panelH - 90
      this.pushRect(verts, cX, cY, cW, cH, 0.01, 0.02, 0.01, 1.0)
      this.pushOutline(verts, cX, cY, cW, cH, 2, ...C_GREEN, 1.0)

      // Center dashed court divider
      const midX = Math.floor(cX + cW * 0.5) - 2
      for (let dy = cY + 10; dy < cY + cH - 16; dy += 24) {
        this.pushRect(verts, midX, dy, 4, 12, ...C_GREEN_DIM, 0.65)
      }

      // Click/drag anywhere inside court to position player paddle
      this.clickTargets.push({
        x: cX,
        y: cY,
        w: cW,
        h: cH,
        onClick: () => {
          const relY = (this.mouseY - cY) / Math.max(1, cH)
          state.onSetPongPaddle?.(relY)
          return 'silent'
        },
      })

      const pH = Math.round(pong.paddleH * cH)
      const pW = 12
      const playerPY = Math.round(cY + Math.max(0, Math.min(1 - pong.paddleH, pong.playerY)) * cH)
      const cpuPY = Math.round(cY + Math.max(0, Math.min(1 - pong.paddleH, pong.cpuY)) * cH)

      this.pushRect(verts, cX + 18, playerPY, pW, pH, ...C_GREEN, 1.0)
      this.pushRect(verts, cX + cW - 30, cpuPY, pW, pH, ...C_GREEN, 0.9)

      const ballSize = 12
      const bxBall = Math.round(cX + pong.ballX * cW - ballSize * 0.5)
      const byBall = Math.round(cY + pong.ballY * cH - ballSize * 0.5)
      this.pushRect(verts, bxBall, byBall, ballSize, ballSize, 1.0, 1.0, 1.0, 1.0)

      const fwdKey = this.getKeyLabel(state, 'moveForward', true)
      const backKey = this.getKeyLabel(state, 'moveBackward', true)
      const pongHint = state?.inputDevice === 'controller'
        ? t('form.ui.computer.pong.hint_controller')
        : t('form.ui.computer.pong.hint', { fwd: fwdKey, back: backKey })
      this.pushTextCenteredFit(verts, pongHint, Math.floor(cX + cW * 0.5), cY + cH + 12, cW, 1.5, ...C_GREEN_DIM, 1.0, true, 1.0)
      return
    }

    if (comp.activeWindow === 'decrypt') {
      const packDisks = Array.isArray(state.inventoryDisks) ? state.inventoryDisks : []
      const decryptState = comp.decrypt || null
      const floppyItem = Registry.getItem('floppy_disk')
      this.pushTextFit(verts, t('form.ui.computer.decrypt.header', null, 'DECRYPT.EXE // FLOPPY SECTOR DECRYPTOR'), innerX, panelY + 14, innerW, 2, ...C_GREEN, 1.0, true, 1.2)

      const viewY = panelY + 46
      const viewH = panelH - 60
      const listW = 248
      const workX = innerX + listW + 14
      const workW = innerW - listW - 14

      // Left rail: Disk inventory & 4 Sector overview
      this.pushRect(verts, innerX, viewY, listW, viewH, ...C_PANEL, 0.96)
      this.pushOutline(verts, innerX, viewY, listW, viewH, 1, ...C_GREEN_DIM, 1.0)
      this.pushTextFit(verts, t('form.ui.computer.decrypt.pack_disks', null, 'DISKS IN PACK:'), innerX + 10, viewY + 10, listW - 20, 1.35, ...C_GREEN_DIM, 1.0, true, 1.0)

      if (packDisks.length === 0) {
        this.pushTextFit(verts, t('form.ui.computer.decrypt.no_disks', null, 'NO FLOPPY DISKS FOUND'), innerX + 10, viewY + 34, listW - 20, 1.25, ...C_PACK_BRASS, 1.0, true, 1.0)
      } else {
        const showMax = Math.min(packDisks.length, 6)
        for (let di = 0; di < showMax; di++) {
          const entry = packDisks[di]
          const isSel = decryptState?.selectedSlotKey === entry.slotKey
          const dy = viewY + 32 + di * 42
          const def = getFloppyDiskDef(entry.diskId)
          const btnText = `#${def.diskId + 1} ${def.sectorKey} [${entry.decrypted ? 'DEC' : 'ENC'}]`
          this.drawButton(
            verts,
            innerX + 8,
            dy,
            listW - 16,
            36,
            btnText,
            () => state.onSelectDecryptDisk?.(entry.slotKey) || 'silent',
            { active: isSel, textScale: 1.25, minScale: 0.95 }
          )
        }
      }

      // Bottom sector matrix summary
      const matrixY = viewY + viewH - 122
      this.pushRect(verts, innerX + 8, matrixY - 4, listW - 16, 1, ...C_GREEN_DIM, 0.5)
      this.pushTextFit(verts, t('form.ui.computer.decrypt.archive_map', null, 'MAIN CONTROL KEYMAP:'), innerX + 10, matrixY + 2, listW - 20, 1.2, ...C_GREEN_DIM, 1.0, true, 1.0)
      for (let i = 0; i < 4; i++) {
        const def = DISK_DEFS[i]
        const decDone = ((state.decryptedDiskMask ?? 0) & (1 << i)) !== 0
        const bayDone = ((state.controlPanelDiskMask ?? 0) & (1 << i)) !== 0
        const lineCol = bayDone || decDone ? C_GREEN : C_GREEN_DIM
        const tag = bayDone ? '[IN BAY]' : decDone ? '[DECRYPTED]' : '[ENCRYPTED]'
        this.pushTextFit(verts, `${def.code} ${tag}`, innerX + 10, matrixY + 22 + i * 22, listW - 20, 1.15, ...lineCol, 1.0, true, 0.95)
      }

      // Right workspace: Bit parity puzzle or already decrypted readout
      this.pushRect(verts, workX, viewY, workW, viewH, ...C_PANEL, 0.96)
      this.pushOutline(verts, workX, viewY, workW, viewH, 1, ...C_GREEN_DIM, 1.0)

      const selectedEntry = packDisks.find((d) => d.slotKey === decryptState?.selectedSlotKey) || packDisks[0] || null
      if (!selectedEntry) {
        this.pushTextCenteredFit(verts, t('form.ui.computer.decrypt.empty_prompt', null, 'INSERT AN ENCRYPTED FLOPPY DISK'), workX + workW / 2, viewY + Math.floor(viewH * 0.42), workW - 36, 1.7, ...C_PACK_BRASS, 1.0, true, 1.1)
        this.pushTextCenteredFit(verts, t('form.ui.computer.decrypt.empty_hint', null, 'SEARCH SECTOR 00 FLOPPY CONSOLES IN HALLWAYS.'), workX + workW / 2, viewY + Math.floor(viewH * 0.52), workW - 36, 1.25, ...C_GREEN_DIM, 1.0, true, 1.0)
      } else {
        const def = getFloppyDiskDef(selectedEntry.diskId)
        if (floppyItem) {
          this.drawItemIcon(texVerts, overlayVerts, { item: floppyItem, count: 1, diskId: selectedEntry.diskId, decrypted: selectedEntry.decrypted }, workX + 14, viewY + 12, 42)
        }
        this.pushTextFit(verts, def.sectorTitle, workX + 66, viewY + 14, workW - 82, 1.65, ...(selectedEntry.decrypted ? C_GREEN : C_PACK_BRASS), 1.0, true, 1.1)
        this.pushTextFit(
          verts,
          selectedEntry.decrypted
            ? t('form.ui.computer.decrypt.status_done', null, 'STATUS: DECRYPTED // KEY SIGNATURE SIGNED')
            : t('form.ui.computer.decrypt.status_locked', null, 'MATCH ALL 4 HEX PARITY REGISTERS USING [8][4][2][1]'),
          workX + 66,
          viewY + 38,
          workW - 82,
          1.2,
          ...(selectedEntry.decrypted ? C_GREEN : C_GREEN_DIM),
          1.0,
          true,
          1.0
        )

        if (selectedEntry.decrypted) {
          const cardY = viewY + 86
          this.pushRect(verts, workX + 20, cardY, workW - 40, 148, 0.02, 0.09, 0.04, 0.96)
          this.pushOutline(verts, workX + 20, cardY, workW - 40, 148, 2, ...C_GREEN, 1.0)
          this.pushTextCenteredFit(verts, t('form.ui.computer.decrypt.verified_banner', null, 'SECTOR KEY READY FOR CONTROL PANEL'), workX + workW / 2, cardY + 26, workW - 64, 1.65, ...C_GREEN, 1.0, true, 1.1)
          this.pushTextCenteredFit(verts, t('form.ui.computer.decrypt.recovered_log', { log: def.unlockLogId }, `RECOVERED LOG: ${def.unlockLogId}`), workX + workW / 2, cardY + 58, workW - 64, 1.35, ...C_PACK_BRASS, 1.0, true, 1.0)
          this.drawButton(
            verts,
            workX + Math.floor(workW / 2) - 125,
            cardY + 92,
            250,
            38,
            t('form.ui.computer.decrypt.open_log', null, 'OPEN IN SYS_LOGS'),
            () => state.onOpenComputerFolder?.('SYS_LOGS', def.unlockLogId),
            { textScale: 1.45 }
          )
        } else if (decryptState?.puzzle) {
          const puzzle = decryptState.puzzle
          const solved = isDecryptPuzzleSolved(puzzle)
          const regY0 = viewY + 72
          const regH = 52
          const regGap = 8
          const weights = [8, 4, 2, 1]
          for (let r = 0; r < 4; r++) {
            const ry = regY0 + r * (regH + regGap)
            const tgt = (puzzle.targets[r] ?? 0) & 0xf
            const cur = (puzzle.current[r] ?? 0) & 0xf
            const match = cur === tgt
            const selReg = (puzzle.selectedReg ?? 0) === r
            this.pushRect(verts, workX + 14, ry, workW - 28, regH, ...(match ? [0.02, 0.10, 0.05] : C_PANEL_IN), 0.96)
            this.pushOutline(verts, workX + 14, ry, workW - 28, regH, selReg ? 2 : 1, ...(match ? C_GREEN : selReg ? C_PACK_BRASS : C_GREEN_DIM), 1.0)

            this.pushTextFit(verts, t('form.ui.computer.decrypt.reg_label', { index: r }, `REG_${r}`), workX + 24, ry + 8, 62, 1.35, ...(match ? C_GREEN : C_GREEN_DIM), 1.0, true, 1.0)
            this.pushTextFit(verts, t('form.ui.computer.decrypt.target_hex', { val: tgt.toString(16).toUpperCase() }, `TGT:0x${tgt.toString(16).toUpperCase()}`), workX + 24, ry + 28, 76, 1.25, ...C_PACK_BRASS, 1.0, true, 1.0)
            this.pushTextFit(verts, t('form.ui.computer.decrypt.current_hex', { val: cur.toString(16).toUpperCase() }, `CUR:0x${cur.toString(16).toUpperCase()}`), workX + 104, ry + 28, 76, 1.25, ...(match ? C_GREEN : C_WARN), 1.0, true, 1.0)

            // 4 clickable bit toggle buttons [8] [4] [2] [1]
            const bitW = Math.min(44, Math.floor((workW - 220) / 4))
            const bitStartX = workX + workW - 24 - 4 * bitW - 3 * 6
            for (let b = 0; b < 4; b++) {
              const maskBit = weights[b]
              const isOn = (cur & maskBit) !== 0
              const bxBit = bitStartX + b * (bitW + 6)
              this.drawButton(
                verts,
                bxBit,
                ry + 9,
                bitW,
                34,
                String(maskBit),
                () => state.onToggleDecryptBit?.(r, maskBit) || 'silent',
                { active: isOn, textScale: 1.4 }
              )
            }
          }

          if (comp.decryptFeedback) {
            this.pushTextCenteredFit(verts, comp.decryptFeedback, workX + workW / 2, viewY + viewH - 72, workW - 28, 1.25, ...(comp.decryptFeedbackError ? C_WARN : C_GREEN), 1.0, true, 1.0)
          }
          this.drawButton(
            verts,
            workX + Math.floor(workW / 2) - 140,
            viewY + viewH - 48,
            280,
            38,
            solved ? t('form.ui.computer.decrypt.commit_ready', null, 'WRITE SIGNATURE [ENTER]') : t('form.ui.computer.decrypt.commit_wait', null, 'MATCH ALL 4 HEX VALUES'),
            () => state.onExecuteDecrypt?.() || 'silent',
            { disabled: !solved, active: solved, textScale: 1.4 }
          )
        }
      }
      return
    }

    // Welcome screen
    this.pushTextFit(verts, t('form.ui.computer.welcome.header'), innerX, panelY + 18, innerW, 2, ...C_GREEN, 1.0, true, 1.2)
    this.pushTextFit(
      verts,
      t('form.ui.computer.welcome.stats', {
        hp: Math.ceil(playerStats.health),
        maxHp: playerStats.maxHealth,
        unlocked: playerStats.unlockedPerks.length,
        total: (_cachedPerkValues || (_cachedPerkValues = Object.values(PERK_DEFS))).length,
      }),
      innerX,
      panelY + 46,
      innerW,
      1.5,
      ...C_GREEN_DIM,
      1.0,
      true,
      1.0
    )
    this.pushTextFit(verts, t('form.ui.computer.welcome.hint'), innerX, panelY + 80, innerW, 1.5, ...C_GREEN, 1.0, true, 1.0)
    for (let pi = 0; pi < DESKTOP_PROGRAMS.length; pi++) {
      const prog = DESKTOP_PROGRAMS[pi]
      this.drawButton(verts, innerX, panelY + 116 + pi * 52, 280, 42, `> ${prog.label}`, () => state.onOpenComputerProgram?.(prog.id), { textScale: 1.45 })
    }
  }


  }
  for (const key of Object.getOwnPropertyNames(_Methods.prototype)) {
    if (key === 'constructor') continue
    Object.defineProperty(UIRendererClass.prototype, key, Object.getOwnPropertyDescriptor(_Methods.prototype, key))
  }
}
