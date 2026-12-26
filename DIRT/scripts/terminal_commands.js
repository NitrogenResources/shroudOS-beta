export const BINARY_CMD_SUBSYSTEMS = {
  'POWER.RESTORE': 'env',
  'WEATHER.CLEAR': 'env',
  'WEATHER.STORM': 'env',
  'CLOCK.DAWN': 'env',
  'CLOCK.NIGHT': 'env',
  'ALARM.PURGE': 'env',
  'LOC.PING': 'scan',
  'HOSTILES.PURGE': 'scan',
  'THREAT.MUTE': 'scan',
  'VITAL.PATCH': 'root',
  'CACHE.DROP': 'root',
  'WAKE': 'root',
  'EXIT': 'root',
  'EXIT(0)': 'root',
  'LOGOUT': 'root',
}

const MAX_LOG_LINES = 64
const MAX_HISTORY_ITEMS = 24
const HOSTILE_PURGE_RADIUS = 72
const SAFE_ENTITY_TYPES = new Set(['npc', 'corpse', 'journal', 'balloon', 'mailman'])

const CACHE_DROP_REWARDS = [
  { id: 'lockpick', count: 2 },
  { id: 'battery', count: 1 },
  { id: 'pistol_ammo', count: 8 },
  { id: 'almond_water', count: 1 },
]

export function pushBinaryLog(term, text, kind = 'info') {
  if (!term) return
  term.lines.push({ kind, text: String(text || '') })
  if (term.lines.length > MAX_LOG_LINES) {
    term.lines.splice(0, term.lines.length - MAX_LOG_LINES)
  }
}

export function executeBinaryTerminalCommand(rawCmd, ctx) {
  const term = ctx?.term
  if (!term) return
  const trimmed = String(rawCmd || '').trim()
  if (!trimmed) return

  const upper = trimmed.toUpperCase()
  pushBinaryLog(term, `> ${upper}`, 'cmd')
  if (term.history[term.history.length - 1] !== upper) {
    term.history.push(upper)
    if (term.history.length > MAX_HISTORY_ITEMS) term.history.shift()
  }
  term.historyIdx = -1

  // Strip optional leading ">" or "/" copied from wall graffiti
  const cmd = trimmed.replace(/^[>/\s]+/, '').toUpperCase().replace(/\s+/g, '.')
  const { session, targetWorld, targetMobs, returnPos } = ctx.getRealityContext()
  const { audio, Registry, dayCycleSeconds, player, inventory, entities } = ctx

  const ensureOverrides = () => {
    if (!session) return null
    if (!session.binaryOverrides) session.binaryOverrides = {}
    return session.binaryOverrides
  }

  if (cmd === 'CLEAR' || cmd === 'CLS') {
    term.lines.length = 0
    pushBinaryLog(term, `${term.title} // BUFFER CLEARED`, 'dim')
    audio.play('ui_click', { volume: 0.35 })
    return
  }

  if (cmd === 'HELP') {
    pushBinaryLog(term, 'BUILTIN: HELP, STATUS, CLEAR' + (term.role === 'root' ? ', WAKE' : ''), 'info')
    pushBinaryLog(term, '[UNLISTED KERNEL COMMANDS ACTIVE — CHECK PHYSICAL SECTOR WALLS]', 'dim')
    audio.play('ui_click', { volume: 0.35 })
    return
  }

  if (cmd === 'STATUS') {
    const dimName = (targetWorld?.dimension || 'main').toUpperCase()
    const loActive = Boolean(session ? (targetWorld?.lightsOutActive || session.lightsOutActive) : ctx.getLightsOut())
    const rActive = Boolean(session ? session.rainActive : ctx.getRainActive())
    const wt = Math.round(session ? (session.worldTime ?? ctx.getWorldTime()) : ctx.getWorldTime())
    const ov = session?.binaryOverrides || {}
    pushBinaryLog(term, `TARGET REALITY: ${dimName} // CLOCK: ${wt}s / ${dayCycleSeconds}s`, 'info')
    pushBinaryLog(term, `POWER GRID: ${loActive ? 'OUTAGE (LIGHTS OUT)' : 'ONLINE'} // WEATHER: ${rActive ? 'TOXIC RAIN' : 'CLEAR'}`, loActive ? 'err' : 'ok')
    const queued = []
    if (ov.purgeAlarm) queued.push('ALARM.PURGE')
    if (ov.threatMuteSec > 0) queued.push(`THREAT.MUTE(${ov.threatMuteSec}s)`)
    if (ov.vitalPatch) queued.push('VITAL.PATCH')
    if (session?.binaryCacheClaimed) queued.push('CACHE:CLAIMED')
    pushBinaryLog(term, `QUEUED OVERRIDES: ${queued.length > 0 ? queued.join(', ') : 'NONE'}`, 'dim')
    audio.play('ui_click', { volume: 0.35 })
    return
  }

  const requiredRole = BINARY_CMD_SUBSYSTEMS[cmd]
  if (!requiredRole) {
    pushBinaryLog(term, `ERR: UNKNOWN COMMAND "${cmd}" — TYPE "HELP"`, 'err')
    audio.play('safe_fail', { volume: 0.38 })
    return
  }

  if (requiredRole !== term.role) {
    const destName = requiredRole === 'env'
      ? 'ENV_TERM (WEST WING)'
      : (requiredRole === 'scan' ? 'SCAN_TERM (EAST WING)' : 'ROOT_TERM (NORTH SANCTUM)')
    pushBinaryLog(term, `ERR: SUBSYSTEM MISMATCH — ROUTE "${cmd}" TO ${destName}`, 'err')
    audio.play('safe_fail', { volume: 0.38 })
    return
  }

  switch (cmd) {
    case 'POWER.RESTORE':
      if (session) {
        session.lightsOutActive = false
        session.lightsOutCooldown = Math.max(session.lightsOutCooldown || 0, 480)
      }
      ctx.restorePower(targetWorld)
      pushBinaryLog(term, 'OK: REALITY POWER GRID RESTORED // BALLAST STABILIZED (480s).', 'ok')
      audio.play('power_restore', { volume: 0.55 })
      return

    case 'WEATHER.CLEAR':
      if (session) {
        session.rainActive = false
        session.rainTimer = 0
        session.rainCooldown = 420
      } else {
        ctx.setWeather(false, 0, 420)
      }
      pushBinaryLog(term, 'OK: ATMOSPHERIC PRECIPITATION FLUSHED // SKY CLEAR ON WAKE.', 'ok')
      audio.play('ui_equip', { volume: 0.45 })
      return

    case 'WEATHER.STORM':
      if (session) {
        session.rainActive = true
        session.rainTimer = 180
      } else {
        ctx.setWeather(true, 180, null)
      }
      pushBinaryLog(term, 'OK: STORM FRONT SEEDED // RAIN ACTIVE ON WAKE (180s).', 'ok')
      audio.play('ui_equip', { volume: 0.45 })
      return

    case 'CLOCK.DAWN':
      if (session) session.worldTime = 90
      else ctx.setWorldTime(90)
      pushBinaryLog(term, 'OK: REALITY CYCLE SYNCED TO DAWN (090s).', 'ok')
      audio.play('ui_equip', { volume: 0.45 })
      return

    case 'CLOCK.NIGHT':
      if (session) session.worldTime = 510
      else ctx.setWorldTime(510)
      pushBinaryLog(term, 'OK: REALITY CYCLE SYNCED TO MIDNIGHT (510s).', 'ok')
      audio.play('ui_equip', { volume: 0.45 })
      return

    case 'ALARM.PURGE': {
      const ov = ensureOverrides()
      if (ov) ov.purgeAlarm = true
      ctx.purgeAlarm(targetMobs)
      pushBinaryLog(term, 'OK: SECTOR ! QUARANTINE ALARM HEAT PURGED TO 0%.', 'ok')
      audio.play('ui_equip', { volume: 0.48 })
      return
    }

    case 'LOC.PING': {
      const rx = Math.floor(returnPos[0] || 0)
      const rz = Math.floor(returnPos[2] || 0)
      pushBinaryLog(term, `PING ORIGIN (REALITY RETURN): X=${rx}, Z=${rz}`, 'dim')
      let foundAny = false
      const reportSite = (label, site) => {
        if (!site) return
        const sx = Math.round(site.x ?? site.cx ?? site.consoleX ?? 0)
        const sz = Math.round(site.z ?? site.cz ?? site.consoleZ ?? 0)
        const dist = Math.round(Math.hypot(sx - rx, sz - rz))
        pushBinaryLog(term, `  ${label}: X=${sx}, Z=${sz} (${dist}m)`, 'ping')
        foundAny = true
      }
      if (targetWorld) {
        if (typeof targetWorld.getClosestControlPanel === 'function') reportSite('CONTROL PANEL', targetWorld.getClosestControlPanel(rx, rz))
        if (typeof targetWorld.getClosestPowerRoom === 'function') reportSite('POWER ROOM   ', targetWorld.getClosestPowerRoom(rx, rz))
        if (typeof targetWorld.getClosestMainElevator === 'function') reportSite('ELEVATOR     ', targetWorld.getClosestMainElevator(rx, rz))
        if (targetWorld.dimension === 'substructure' && typeof targetWorld.getClosestSecurityRoom === 'function') {
          reportSite('SECURITY ROOM', targetWorld.getClosestSecurityRoom(rx, rz))
        }
        if (typeof targetWorld.getClosestUncollectedFloppyConsole === 'function') {
          reportSite('SERVER CONSOLE', targetWorld.getClosestUncollectedFloppyConsole(rx, returnPos[1] || 4, rz, 260))
        }
      }
      if (!foundAny) pushBinaryLog(term, '  NO ACTIVE LANDMARK SIGNALS IN RANGE.', 'dim')
      audio.play('arcade_bleep', { volume: 0.42 })
      return
    }

    case 'HOSTILES.PURGE': {
      let purged = 0
      if (targetMobs && Array.isArray(targetMobs.mobs)) {
        const rx = returnPos[0] || 0
        const rz = returnPos[2] || 0
        const maxDistSq = HOSTILE_PURGE_RADIUS * HOSTILE_PURGE_RADIUS
        for (let i = targetMobs.mobs.length - 1; i >= 0; i--) {
          const m = targetMobs.mobs[i]
          if (!m || SAFE_ENTITY_TYPES.has(m.type) || m.isFollower) continue
          const dx = (m.position?.[0] || 0) - rx
          const dz = (m.position?.[2] || 0) - rz
          if (dx * dx + dz * dz <= maxDistSq) {
            targetMobs.mobs.splice(i, 1)
            purged++
          }
        }
      }
      pushBinaryLog(term, `OK: PURGED ${purged} ACTIVE HOSTILE(S) WITHIN ${HOSTILE_PURGE_RADIUS}m OF RETURN POINT.`, 'ok')
      audio.play('power_restore', { volume: 0.46 })
      return
    }

    case 'THREAT.MUTE': {
      const ov = ensureOverrides()
      if (ov) ov.threatMuteSec = 180
      else ctx.muteThreats(180)
      pushBinaryLog(term, 'OK: HOSTILE SPAWN DAEMON MUTED FOR 180s UPON WAKING.', 'ok')
      audio.play('ui_equip', { volume: 0.48 })
      return
    }

    case 'VITAL.PATCH': {
      const ov = ensureOverrides()
      if (ov) ov.vitalPatch = true
      if (player) {
        player.health = player.maxHealth
        player.stamina = player.maxStamina
        player.effects?.remove?.('poisoning')
      }
      pushBinaryLog(term, 'OK: BIOMETRIC KERNEL PATCHED // FULL HP, STAMINA + 60s ENERGY ON WAKE.', 'ok')
      audio.play('ui_equip', { volume: 0.52 })
      return
    }

    case 'CACHE.DROP': {
      if (session?.binaryCacheClaimed) {
        pushBinaryLog(term, 'ERR: EMERGENCY SUPPLY BUFFER ALREADY DISPENSED THIS VISIT.', 'err')
        audio.play('safe_fail', { volume: 0.38 })
        return
      }
      if (session) session.binaryCacheClaimed = true
      const granted = []
      for (const r of CACHE_DROP_REWARDS) {
        const itemDef = Registry.getItem(r.id)
        if (!itemDef) continue
        const added = inventory ? inventory.addItemStack(itemDef, r.count) : 0
        const rem = r.count - added
        if (rem > 0 && entities && player) {
          entities.spawn(itemDef, rem, [player.position[0], player.position[1] + 0.7, player.position[2]])
        }
        granted.push(`${r.count}x ${r.id.toUpperCase()}`)
      }
      pushBinaryLog(term, `OK: DISPENSED CACHE // ${granted.join(', ')}`, 'ok')
      audio.play('item_pickup', { volume: 0.55 })
      return
    }

    case 'WAKE':
    case 'EXIT':
    case 'EXIT(0)':
    case 'LOGOUT':
      ctx.closeAndWake()
      return
  }
}
