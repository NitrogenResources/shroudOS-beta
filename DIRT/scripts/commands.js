import { Registry } from './registry.js'
import { createItemStack } from './inventory.js'
import { getJournalEntryCount } from './computer.js'
import { t } from './lang.js'
import { ModAPI } from './mod_api.js'
import { CHUNK_HEIGHT } from './world.js'

function rollRandomJournalNoteId() {
  const total = Math.max(1, Number(getJournalEntryCount()) || 16)
  return Math.floor(Math.random() * total)
}

function makeCommandDef(name, cheatsOnly, usage, fallbackDesc) {
  return {
    name,
    cheatsOnly,
    usage,
    get desc() {
      return t(`form.ui.command.${name}.desc`, null, fallbackDesc)
    },
  }
}

export const COMMAND_DEFS = [
  makeCommandDef('gamemode', true, '/gamemode <survival|creative>', 'CHANGE GAME MODE (SURVIVAL OR CREATIVE)'),
  makeCommandDef('give', true, '/give <item_id> [count]', 'ADD ITEMS OR BLOCKS TO INVENTORY'),
  makeCommandDef('summon', true, '/summon <entity_id> [x] [y] [z]', 'SPAWN AN ENTITY AT COORDS OR AHEAD'),
  makeCommandDef('tp', true, '/tp <x> <y> <z>', 'TELEPORT TO COORDINATES (~ RELATIVE)'),
  makeCommandDef('time', true, '/time <day|noon|dusk|night|0..600>', 'SET WORLD CYCLE TIME'),
  makeCommandDef('weather', true, '/weather <clear|rain|thunder>', 'SET OUTDOOR WEATHER (CLEAR, RAIN, OR THUNDER)'),
  makeCommandDef('heal', true, '/heal', 'RESTORE FULL HP, STAMINA & CLEAR EFFECTS'),
  makeCommandDef('clear', true, '/clear [item_id]', 'CLEAR INVENTORY OR SPECIFIC ITEM'),
  makeCommandDef('ui', true, '/ui <screen_id>', 'OPEN A CUSTOM DATA/UI OR BUILT-IN SCREEN'),
  makeCommandDef('event', true, '/event <event_id>', 'TRIGGER A CUSTOM OR BUILT-IN GAME EVENT'),
  makeCommandDef('help', false, '/help', 'LIST AVAILABLE CHAT COMMANDS'),
]

const BUILTIN_UI_SCREEN_IDS = [
  'main_menu',
  'paused',
  'settings',
  'world_settings',
  'achievements',
  'inventory',
  'crafting',
  'worlds',
  'new_world',
  'skins',
  'lan_join',
]

const COMMAND_BY_NAME = new Map(COMMAND_DEFS.map((c) => [c.name, c]))

const TIME_PRESETS = {
  day: 90,
  morning: 90,
  noon: 190,
  dusk: 310,
  sunset: 310,
  night: 460,
  midnight: 510,
}

export function tokenizeCommandInput(input) {
  const raw = typeof input === 'string' ? input : ''
  const trimmedLeft = raw.replace(/^\s+/, '')
  const trailingSpace = /\s$/.test(trimmedLeft)
  const parts = trimmedLeft.length > 0 ? trimmedLeft.trim().split(/\s+/) : []
  return { raw, parts, trailingSpace }
}

function rankMatches(candidates, query, getText = (x) => x.insertText) {
  const q = (query || '').toLowerCase()
  if (!q) return candidates
  const prefix = []
  const contains = []
  for (const c of candidates) {
    const label = getText(c).toLowerCase()
    if (label.startsWith(q)) prefix.push(c)
    else if (label.includes(q)) contains.push(c)
  }
  return [...prefix, ...contains]
}

export function getCommandSuggestions(inputText, context = {}) {
  const text = typeof inputText === 'string' ? inputText : ''
  if (!text.startsWith('/')) {
    return { visible: false, header: '', items: [], activeTokenIndex: 0 }
  }

  const cheatsEnabled = Boolean(context.cheatsEnabled)
  const { parts, trailingSpace } = tokenizeCommandInput(text)
  const rawCmdToken = parts[0] ? parts[0].slice(1).toLowerCase() : ''

  // Active token index: 0 = command name, 1+ = arguments
  const activeTokenIndex = trailingSpace ? parts.length : Math.max(0, parts.length - 1)
  const currentQuery = trailingSpace ? '' : (parts[activeTokenIndex] || '')

  if (activeTokenIndex === 0) {
    const cheatsTag = t('form.ui.command.cheats_tag', null, 'CHEATS')
    const cmdCandidates = COMMAND_DEFS.map((c) => ({
      insertText: `/${c.name}`,
      label: `/${c.name}`,
      hint: c.cheatsOnly && !cheatsEnabled ? `${c.usage} [${cheatsTag}]` : c.usage,
      appendSpace: c.name !== 'help' && c.name !== 'heal',
    }))
    const customCmds = ModAPI.getCustomCommands?.()
    if (customCmds) {
      for (const rec of customCmds.values()) {
        if (COMMAND_BY_NAME.has(rec.name)) continue
        cmdCandidates.push({
          insertText: `/${rec.name}`,
          label: `/${rec.name}`,
          hint: rec.cheatsOnly && !cheatsEnabled ? `${rec.usage} [${cheatsTag}]` : rec.usage,
          appendSpace: true,
        })
      }
    }
    const filtered = rankMatches(cmdCandidates, `/${rawCmdToken}`)
    return {
      visible: filtered.length > 0,
      header: cheatsEnabled ? t('form.ui.command.header_cheats') : t('form.ui.command.header_locked'),
      items: filtered,
      activeTokenIndex: 0,
    }
  }

  const cmdDef = COMMAND_BY_NAME.get(rawCmdToken)
  if (!cmdDef) {
    const customCmd = ModAPI.getCustomCommand?.(rawCmdToken)
    if (customCmd && typeof customCmd.suggest === 'function') {
      const customItems = customCmd.suggest(activeTokenIndex, currentQuery, context) || []
      return {
        visible: customItems.length > 0,
        header: customCmd.usage || `/${customCmd.name}`,
        items: rankMatches(customItems, currentQuery),
        activeTokenIndex,
      }
    }
    return { visible: false, header: '', items: [], activeTokenIndex }
  }

  let items = []
  const pos = context.playerPos || [0, 4, 0]

  if (cmdDef.name === 'give' || cmdDef.name === 'clear') {
    if (activeTokenIndex === 1) {
      const catDefault = t('form.ui.command.item_category_default')
      const allItems = Array.from(Registry.itemsById.values())
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((it) => ({
          insertText: it.id,
          label: it.id,
          hint: t('form.ui.command.hint_item', {
            category: it.category?.toUpperCase() || catDefault,
            name: it.name,
          }),
          appendSpace: cmdDef.name === 'give',
        }))
      items = rankMatches(allItems, currentQuery)
    } else if (cmdDef.name === 'give' && activeTokenIndex === 2) {
      const counts = ['1', '16', '32', '64'].map((n) => ({
        insertText: n,
        label: n,
        hint: t('form.ui.command.hint_give_count', { n }),
        appendSpace: false,
      }))
      items = rankMatches(counts, currentQuery)
    }
  } else if (cmdDef.name === 'summon') {
    if (activeTokenIndex === 1) {
      const allEntities = Registry.getAllEntities()
        .filter((ent) => ent && !ent.projectile)
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((ent) => ({
          insertText: ent.id,
          label: ent.id,
          hint: ent.lightningEntity
            ? `${ent.name || 'LIGHTNING'} // STRIKE`
            : t('form.ui.command.hint_entity', {
                name: ent.name || ent.id.toUpperCase(),
                hp: ent.maxHealth ?? 20,
              }),
          appendSpace: true,
        }))
      items = rankMatches(allEntities, currentQuery)
    } else if (activeTokenIndex >= 2 && activeTokenIndex <= 4) {
      const axisIdx = activeTokenIndex - 2
      const axisName = ['X', 'Y', 'Z'][axisIdx]
      const curCoord = String(Math.floor(pos[axisIdx] ?? 0))
      const coordOpts = [
        {
          insertText: '~',
          label: '~',
          hint: t('form.ui.command.hint_relative', { axis: axisName, cur: curCoord }),
          appendSpace: activeTokenIndex < 4,
        },
        {
          insertText: curCoord,
          label: curCoord,
          hint: t('form.ui.command.hint_player_axis', { axis: axisName }),
          appendSpace: activeTokenIndex < 4,
        },
        {
          insertText: '~1',
          label: '~1',
          hint: t('form.ui.command.hint_player_plus', { axis: axisName, offset: 1 }),
          appendSpace: activeTokenIndex < 4,
        },
      ]
      items = rankMatches(coordOpts, currentQuery)
    }
  } else if (cmdDef.name === 'tp') {
    if (activeTokenIndex >= 1 && activeTokenIndex <= 3) {
      const axisIdx = activeTokenIndex - 1
      const axisName = ['X', 'Y', 'Z'][axisIdx]
      const curCoord = String(Math.floor(pos[axisIdx] ?? 0))
      const coordOpts = [
        {
          insertText: '~',
          label: '~',
          hint: t('form.ui.command.hint_relative', { axis: axisName, cur: curCoord }),
          appendSpace: activeTokenIndex < 3,
        },
        {
          insertText: curCoord,
          label: curCoord,
          hint: t('form.ui.command.hint_current_axis', { axis: axisName }),
          appendSpace: activeTokenIndex < 3,
        },
        {
          insertText: '~5',
          label: '~5',
          hint: t('form.ui.command.hint_player_plus', { axis: axisName, offset: 5 }),
          appendSpace: activeTokenIndex < 3,
        },
      ]
      items = rankMatches(coordOpts, currentQuery)
    }
  } else if (cmdDef.name === 'time' && activeTokenIndex === 1) {
    const timeOpts = [
      { insertText: 'day', label: 'day', hint: t('form.ui.command.time_day'), appendSpace: false },
      { insertText: 'noon', label: 'noon', hint: t('form.ui.command.time_noon'), appendSpace: false },
      { insertText: 'dusk', label: 'dusk', hint: t('form.ui.command.time_dusk'), appendSpace: false },
      { insertText: 'night', label: 'night', hint: t('form.ui.command.time_night'), appendSpace: false },
    ]
    items = rankMatches(timeOpts, currentQuery)
  } else if (cmdDef.name === 'weather' && activeTokenIndex === 1) {
    const weatherOpts = [
      { insertText: 'clear', label: 'clear', hint: t('form.ui.command.weather_clear'), appendSpace: false },
      { insertText: 'rain', label: 'rain', hint: t('form.ui.command.weather_rain'), appendSpace: false },
      { insertText: 'thunder', label: 'thunder', hint: t('form.ui.command.weather_thunder', null, 'START THUNDERSTORM'), appendSpace: false },
    ]
    items = rankMatches(weatherOpts, currentQuery)
  } else if (cmdDef.name === 'ui' && activeTokenIndex === 1) {
    const customScreens = Registry.getAllUIScreens().map((s) => ({
      insertText: s.id,
      label: s.id,
      hint: `CUSTOM // ${s.title || s.id}`,
      appendSpace: false,
    }))
    const customIds = new Set(customScreens.map((s) => s.insertText.toLowerCase()))
    const builtinScreens = BUILTIN_UI_SCREEN_IDS
      .filter((id) => !customIds.has(id))
      .map((id) => ({
        insertText: id,
        label: id,
        hint: `BUILT-IN // ${id.toUpperCase()}`,
        appendSpace: false,
      }))
    items = rankMatches([...customScreens, ...builtinScreens], currentQuery)
  } else if (cmdDef.name === 'gamemode' && activeTokenIndex === 1) {
    const modeOpts = [
      { insertText: 'survival', label: 'survival', hint: t('form.ui.command.gamemode_survival'), appendSpace: false },
      { insertText: 'creative', label: 'creative', hint: t('form.ui.command.gamemode_creative'), appendSpace: false },
    ]
    items = rankMatches(modeOpts, currentQuery)
  } else if (cmdDef.name === 'event' && activeTokenIndex === 1) {
    const customEvents = Registry.getAllEvents().map((ev) => ({
      insertText: ev.id,
      label: ev.id,
      hint: `CUSTOM // ${ev.name || ev.id}`,
      appendSpace: false,
    }))
    const builtinEvents = [
      { insertText: 'lights_out', label: 'lights_out', hint: 'BUILT-IN // LIGHTS OUT', appendSpace: false },
      { insertText: 'toxic_rain', label: 'toxic_rain', hint: 'BUILT-IN // TOXIC RAIN', appendSpace: false },
    ]
    items = rankMatches([...customEvents, ...builtinEvents], currentQuery)
  }

  return {
    visible: items.length > 0,
    header: cmdDef.usage,
    items,
    activeTokenIndex,
  }
}

export function applyCommandSuggestion(inputText, suggestion, activeTokenIndex) {
  if (!suggestion) return inputText
  const text = typeof inputText === 'string' ? inputText : ''
  const { parts, trailingSpace } = tokenizeCommandInput(text)
  const nextParts = parts.slice()

  if (activeTokenIndex === 0) {
    nextParts[0] = suggestion.insertText
  } else if (trailingSpace || activeTokenIndex >= nextParts.length) {
    nextParts[activeTokenIndex] = suggestion.insertText
  } else {
    nextParts[activeTokenIndex] = suggestion.insertText
  }

  let result = nextParts.join(' ')
  if (suggestion.appendSpace) result += ' '
  return result
}

export function parseRelativeCoord(token, currentVal) {
  if (typeof token !== 'string' || token.length === 0) return null
  if (token === '~') return currentVal
  if (token.startsWith('~')) {
    const offStr = token.slice(1)
    const offset = Number(offStr)
    if (!Number.isFinite(offset)) return null
    return currentVal + offset
  }
  const abs = Number(token)
  return Number.isFinite(abs) ? abs : null
}

export function executeCommand(rawInput, ctx) {
  const { parts } = tokenizeCommandInput(rawInput)
  if (parts.length === 0 || !parts[0].startsWith('/')) {
    return [{ text: t('form.ui.command.invalid'), error: true }]
  }

  const cmdName = parts[0].slice(1).toLowerCase()
  const cmdDef = COMMAND_BY_NAME.get(cmdName)
  const customCmd = !cmdDef ? ModAPI.getCustomCommand?.(cmdName) : null
  if (!cmdDef && !customCmd) {
    return [{ text: t('form.ui.command.unknown', { cmd: cmdName }), error: true }]
  }

  const cheatsEnabled = Boolean(ctx?.cheatsEnabled)
  if ((cmdDef?.cheatsOnly || customCmd?.cheatsOnly) && !cheatsEnabled) {
    return [{ text: t('form.ui.command.requires_cheats'), error: true }]
  }

  if (customCmd) {
    try {
      const res = customCmd.handler(parts.slice(1), ctx)
      if (Array.isArray(res)) return res
      if (typeof res === 'string') return [{ text: res, error: false }]
      if (res && typeof res === 'object' && 'text' in res) return [res]
      return [{ text: `> EXECUTED /${customCmd.name}`, error: false }]
    } catch (err) {
      return [{ text: `> COMMAND ERROR: ${err?.message || err}`, error: true }]
    }
  }

  if (cmdName === 'gamemode') {
    const arg = (parts[1] || '').toLowerCase()
    let targetMode = null
    if (arg === 'survival' || arg === 's' || arg === '0') targetMode = 'survival'
    else if (arg === 'creative' || arg === 'c' || arg === '1') targetMode = 'creative'
    if (!targetMode) {
      return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
    }
    ctx.setGameMode?.(targetMode)
    const modeLabel = targetMode === 'creative' ? t('form.ui.settings.creative') : t('form.ui.settings.survival')
    return [{ text: t('form.ui.command.gamemode_set', { mode: modeLabel }), error: false }]
  }

  if (cmdName === 'help') {
    const lines = [
      { text: t('form.ui.command.help_header'), error: false },
      ...COMMAND_DEFS.map((c) => ({
        text: t('form.ui.command.help_line', { usage: c.usage, desc: c.desc }),
        error: false,
      })),
    ]
    const customCmds = ModAPI.getCustomCommands?.()
    if (customCmds) {
      for (const rec of customCmds.values()) {
        if (COMMAND_BY_NAME.has(rec.name)) continue
        lines.push({
          text: t('form.ui.command.help_line', { usage: rec.usage, desc: rec.description || rec.name.toUpperCase() }),
          error: false,
        })
      }
    }
    return lines
  }

  if (cmdName === 'give') {
    const itemId = (parts[1] || '').toLowerCase()
    if (!itemId) {
      return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
    }
    const item = Registry.getItem(itemId)
    if (!item) {
      return [{ text: t('form.ui.command.unknown_item', { id: itemId.toUpperCase() }), error: true }]
    }
    let count = 1
    if (parts[2] !== undefined) {
      const parsed = Math.floor(Number(parts[2]))
      if (!Number.isFinite(parsed) || parsed < 1) {
        return [{ text: t('form.ui.command.invalid_count'), error: true }]
      }
      count = Math.min(999, parsed)
    }

    const isJournal = item.id === 'journal'
    const extra = typeof item.maxCharge === 'number' && item.maxCharge > 0
      ? { charge: item.maxCharge, active: false }
      : null
    let added = 0
    let dropped = 0
    if (isJournal) {
      for (let i = 0; i < count; i++) {
        const jExtra = { noteId: rollRandomJournalNoteId() }
        const oneAdded = ctx.inventory ? ctx.inventory.addItemStack(item, 1, jExtra) : 0
        if (oneAdded > 0) {
          added += oneAdded
        } else if (ctx.dropItemFromPlayer) {
          ctx.dropItemFromPlayer(item, 1, jExtra)
          dropped += 1
        }
      }
    } else {
      if (ctx.inventory) {
        added = ctx.inventory.addItemStack(item, count, extra)
      }
      const overflow = count - added
      if (overflow > 0 && ctx.dropItemFromPlayer) {
        const maxS = Math.max(1, item.maxStack ?? 64)
        let rem = overflow
        while (rem > 0) {
          const dropChunk = Math.min(rem, maxS)
          ctx.dropItemFromPlayer(item, dropChunk, extra)
          rem -= dropChunk
        }
        dropped = overflow
      }
    }
    ctx.audio?.play('item_pickup', { volume: 0.6, pitchMin: 0.96, pitchMax: 1.06 })
    if (dropped > 0) {
      return [{
        text: t('form.ui.command.gave_overflow', { count, name: item.name, added, dropped }),
        error: false,
      }]
    }
    return [{ text: t('form.ui.command.gave', { count, name: item.name }), error: false }]
  }

  if (cmdName === 'summon') {
    const entityId = (parts[1] || '').toLowerCase()
    if (!entityId) {
      return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
    }
    const entDef = Registry.getEntity(entityId)
    if (!entDef || entDef.projectile) {
      return [{ text: t('form.ui.command.unknown_entity', { id: entityId.toUpperCase() }), error: true }]
    }

    const [px, py, pz] = ctx.player.position
    let sx
    let sy
    let sz

    if (entDef.lightningEntity) {
      if (parts.length >= 5) {
        sx = parseRelativeCoord(parts[2], px)
        sy = parseRelativeCoord(parts[3], py)
        sz = parseRelativeCoord(parts[4], pz)
        if (sx === null || sy === null || sz === null) {
          return [{ text: t('form.ui.command.invalid_coords', { usage: cmdDef.usage }), error: true }]
        }
      } else if (parts.length === 2) {
        const dir = ctx.flatForward || [0, 0, -1]
        sx = px + dir[0] * 8.0
        sz = pz + dir[2] * 8.0
        sy = ctx.world?.getSurfaceHeight?.(Math.floor(sx), Math.floor(sz)) ?? py
      } else {
        return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
      }
      sy = Math.max(1, Math.min(CHUNK_HEIGHT - 2, sy))
      if (Number.isFinite(ctx.world?.halfExtent)) {
        const bound = ctx.world.halfExtent - 1
        sx = Math.max(-bound, Math.min(bound, sx))
        sz = Math.max(-bound, Math.min(bound, sz))
      }
      if (typeof ctx.spawnLightning !== 'function') {
        return [{ text: t('form.ui.command.summon_failed', { id: entityId.toUpperCase() }), error: true }]
      }
      ctx.spawnLightning(sx, sy, sz)
      return [{
        text: t('form.ui.command.summoned', {
          name: entDef.name || entityId.toUpperCase(),
          x: sx.toFixed(1),
          y: sy.toFixed(1),
          z: sz.toFixed(1),
        }),
        error: false,
      }]
    }

    if (parts.length >= 5) {
      sx = parseRelativeCoord(parts[2], px)
      sy = parseRelativeCoord(parts[3], py)
      sz = parseRelativeCoord(parts[4], pz)
      if (sx === null || sy === null || sz === null) {
        return [{ text: t('form.ui.command.invalid_coords', { usage: cmdDef.usage }), error: true }]
      }
    } else if (parts.length === 2) {
      const dir = ctx.flatForward || [0, 0, -1]
      const targetX = px + dir[0] * 3.0
      const targetZ = pz + dir[2] * 3.0
      if (ctx.mobs && ctx.world) {
        const safePos = ctx.mobs.findReachableSpawnNearPlayer(ctx.world, targetX, py, targetZ, entityId, {
          minDist: 0,
          idealDist: 0.5,
          maxDist: 4,
          maxNodes: 160,
        })
        sx = safePos[0]
        sy = safePos[1]
        sz = safePos[2]
      } else {
        sx = targetX
        sy = py
        sz = targetZ
      }
    } else {
      return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
    }

    const allowFullHeight = Boolean(
      ctx.world?.isModded ||
      (ctx.world?.dimension === 'prologue' && (ctx.world?.prologueGroundY ?? 20) > 20)
    )
    const maxSummonY = allowFullHeight ? CHUNK_HEIGHT - 2 : 30
    sy = Math.max(1, Math.min(maxSummonY, sy))
    if (Number.isFinite(ctx.world?.halfExtent)) {
      const bound = ctx.world.halfExtent - 1
      sx = Math.max(-bound, Math.min(bound, sx))
      sz = Math.max(-bound, Math.min(bound, sz))
    }
    const baseExtra = entityId === 'npc'
      ? { home: [sx, sy, sz] }
      : entityId === 'journal'
        ? { noteId: rollRandomJournalNoteId(), yaw: Math.random() * Math.PI * 2 }
        : null
    const extra = { ...(baseExtra || {}), preventDespawn: true }
    const spawned = ctx.mobs?.spawnMob(entityId, sx, sy, sz, null, extra)
    if (!spawned) {
      return [{ text: t('form.ui.command.summon_failed', { id: entityId.toUpperCase() }), error: true }]
    }
    if (ctx.particles) {
      ctx.particles.spawnEffect('smoke_puff', [sx, sy + 0.5, sz])
    }
    ctx.audio?.play('ui_equip', { volume: 0.55, pitchMin: 0.94, pitchMax: 1.06 })
    return [{
      text: t('form.ui.command.summoned', {
        name: entDef.name || entityId.toUpperCase(),
        x: sx.toFixed(1),
        y: sy.toFixed(1),
        z: sz.toFixed(1),
      }),
      error: false,
    }]
  }

  if (cmdName === 'tp') {
    if (parts.length < 4) {
      return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
    }
    const [px, py, pz] = ctx.player.position
    const tx = parseRelativeCoord(parts[1], px)
    const ty = parseRelativeCoord(parts[2], py)
    const tz = parseRelativeCoord(parts[3], pz)
    if (tx === null || ty === null || tz === null) {
      return [{ text: t('form.ui.command.invalid_coords', { usage: cmdDef.usage }), error: true }]
    }
    const bound = Number.isFinite(ctx.world?.halfExtent) ? ctx.world.halfExtent - 1 : Infinity
    const clampedX = Number.isFinite(bound) ? Math.max(-bound, Math.min(bound, tx)) : tx
    const clampedZ = Number.isFinite(bound) ? Math.max(-bound, Math.min(bound, tz)) : tz
    const allowFullHeight = Boolean(
      ctx.world?.isModded ||
      (ctx.world?.dimension === 'prologue' && (ctx.world?.prologueGroundY ?? 20) > 20)
    )
    const clampedY = Math.max(1, Math.min(allowFullHeight ? CHUNK_HEIGHT - 2 : 30, ty))
    ctx.player.position[0] = clampedX
    ctx.player.position[1] = clampedY
    ctx.player.position[2] = clampedZ
    ctx.player.velocity[0] = 0
    ctx.player.velocity[1] = 0
    ctx.player.velocity[2] = 0
    ctx.player.fallPeakY = clampedY
    if (ctx.world && typeof ctx.onTeleport === 'function') {
      ctx.onTeleport(clampedX, clampedY, clampedZ)
    }
    return [{
      text: t('form.ui.command.teleported', {
        x: clampedX.toFixed(1),
        y: clampedY.toFixed(1),
        z: clampedZ.toFixed(1),
      }),
      error: false,
    }]
  }

  if (cmdName === 'time') {
    const arg = (parts[1] || '').toLowerCase()
    if (!arg) {
      return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
    }
    let nextTime = TIME_PRESETS[arg]
    if (nextTime === undefined) {
      const num = Number(arg)
      if (!Number.isFinite(num) || num < 0) {
        return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
      }
      nextTime = num % 600
    }
    ctx.setWorldTime?.(nextTime)
    return [{ text: t('form.ui.command.time_set', { time: Math.round(nextTime) }), error: false }]
  }

  if (cmdName === 'weather') {
    const arg = (parts[1] || '').toLowerCase()
    if (arg !== 'clear' && arg !== 'rain' && arg !== 'thunder') {
      return [{ text: t('form.ui.command.usage', { usage: cmdDef.usage }), error: true }]
    }
    ctx.setWeather?.(arg)
    const label = t(`form.ui.weather.${arg}`, null, arg.toUpperCase())
    return [{ text: t('form.ui.command.weather_set', { weather: label }), error: false }]
  }

  if (cmdName === 'heal') {
    ctx.player.maxHealth = ctx.player.getEffectiveMaxHealth()
    ctx.player.health = ctx.player.maxHealth
    ctx.player.stamina = ctx.player.maxStamina ?? 100
    ctx.player.rest = ctx.player.maxRest ?? 100
    ctx.player.effects?.clearNegative?.()
    ctx.player.maxHealth = ctx.player.getEffectiveMaxHealth()
    ctx.player.health = ctx.player.maxHealth
    ModAPI.emit('playerHeal', { player: ctx.player, source: 'command', ctx })
    return [{ text: t('form.ui.command.healed'), error: false }]
  }

  if (cmdName === 'clear') {
    if (!ctx.inventory) return [{ text: t('form.ui.command.no_inventory'), error: true }]
    const targetId = (parts[1] || '').toLowerCase()
    if (targetId) {
      const item = Registry.getItem(targetId)
      if (!item) {
        return [{ text: t('form.ui.command.unknown_item', { id: targetId.toUpperCase() }), error: true }]
      }
      const have = ctx.inventory.countItem(targetId)
      const removed = have > 0 ? ctx.inventory.removeItem(targetId, have) : 0
      return [{ text: t('form.ui.command.cleared_item', { count: removed, name: item.name }), error: false }]
    }
    let removedTotal = 0
    for (let i = 0; i < ctx.inventory.slots.length; i++) {
      if (ctx.inventory.slots[i]) {
        removedTotal += ctx.inventory.slots[i].count || 1
        ctx.inventory.slots[i] = null
      }
    }
    ctx.inventory.heldStack = null
    return [{ text: t('form.ui.command.cleared_all', { count: removedTotal }), error: false }]
  }

  if (cmdName === 'ui') {
    const rawArg = parts.slice(1).join('_').trim().replace(/\.json$/i, '')
    if (!rawArg) {
      const customIds = Registry.getAllUIScreens().map((s) => s.id)
      const list = [...customIds, ...BUILTIN_UI_SCREEN_IDS].slice(0, 12).join(', ')
      return [{ text: `> USAGE: ${cmdDef.usage} (${list})`, error: true }]
    }
    const opened = ctx.openCustomUI?.(rawArg)
    if (!opened) {
      const customIds = Registry.getAllUIScreens().map((s) => s.id)
      const avail = [...customIds, ...BUILTIN_UI_SCREEN_IDS].slice(0, 8).join(', ')
      return [{ text: `> UNKNOWN UI SCREEN: ${rawArg} (TRY: ${avail})`, error: true }]
    }
    return [{ text: `> OPENED UI SCREEN: ${rawArg.toUpperCase()}`, error: false }]
  }

  if (cmdName === 'event') {
    const id = (parts[1] || '').trim()
    if (!id) return [{ text: `> USAGE: ${cmdDef.usage}`, error: true }]
    const ok = ctx.triggerGameEvent?.(id)
    if (!ok) return [{ text: `> UNKNOWN EVENT ID: ${id}`, error: true }]
    return [{ text: `> TRIGGERED EVENT: ${id.toUpperCase()}`, error: false }]
  }

  return [{ text: t('form.ui.command.unknown', { cmd: cmdName }), error: true }]
}

export function createGivenStack(item, count) {
  let extra = typeof item?.maxCharge === 'number' && item.maxCharge > 0
    ? { charge: item.maxCharge, active: false }
    : null
  if (item?.id === 'journal') {
    extra = { ...(extra || {}), noteId: rollRandomJournalNoteId() }
  }
  return createItemStack(item, count, extra)
}
