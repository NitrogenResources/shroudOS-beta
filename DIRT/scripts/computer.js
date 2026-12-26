import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Registry } from './registry.js'
import { t, hasLangKey } from './lang.js'
import { createMulberry32Rng } from './utils.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SYS_LOGS_PATH = path.resolve(__dirname, '../data/sys_logs.json')
let _sysLogsCache = null
let _sysLogsMtime = -1
let _modSysLogsState = { isModded: false, modDirs: [] }

export function setModSysLogsRoots({ isModded = false, modDirs = [] } = {}) {
  _modSysLogsState = {
    isModded: Boolean(isModded),
    modDirs: Array.isArray(modDirs) ? modDirs.filter((d) => typeof d === 'string' && d) : [],
  }
  _sysLogsCache = null
  _sysLogsMtime = -1
}

export function getSysLogsCatalog(reload = false) {
  if (_modSysLogsState.isModded) {
    if (_sysLogsCache && !reload) return _sysLogsCache
    const dimMap = new Map()
    const logMap = new Map()
    for (const modDir of _modSysLogsState.modDirs) {
      const modPath = path.join(modDir, 'data', 'sys_logs.json')
      if (!fs.existsSync(modPath)) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(modPath, 'utf8'))
        const dims = Array.isArray(parsed?.dimensions) ? parsed.dimensions : []
        for (const d of dims) {
          if (d && typeof d.id === 'string') dimMap.set(d.id, d)
        }
        const logs = Array.isArray(parsed?.logs) ? parsed.logs.filter((l) => l && typeof l.id === 'string') : []
        for (const l of logs) logMap.set(l.id, l)
      } catch {
        // Ignore broken mod sys_logs.json
      }
    }
    const logs = Array.from(logMap.values())
    _sysLogsCache = {
      dimensions: Array.from(dimMap.values()),
      logs,
      unlockableLogIds: logs.filter((l) => !l.alwaysUnlocked).map((l) => l.id),
    }
    return _sysLogsCache
  }

  try {
    if (fs.existsSync(SYS_LOGS_PATH)) {
      const stat = fs.statSync(SYS_LOGS_PATH)
      if (_sysLogsCache && !reload && stat.mtimeMs === _sysLogsMtime) {
        return _sysLogsCache
      }
      const parsed = JSON.parse(fs.readFileSync(SYS_LOGS_PATH, 'utf8'))
      const dimensions = Array.isArray(parsed?.dimensions) ? parsed.dimensions : []
      const logs = Array.isArray(parsed?.logs) ? parsed.logs.filter((l) => l && typeof l.id === 'string') : []
      const unlockableLogIds = logs.filter((l) => !l.alwaysUnlocked).map((l) => l.id)
      _sysLogsMtime = stat.mtimeMs
      _sysLogsCache = { dimensions, logs, unlockableLogIds }
      return _sysLogsCache
    }
  } catch {
    if (_sysLogsCache) return _sysLogsCache
  }
  _sysLogsCache = {
    dimensions: [{ id: 'backrooms', name: 'MAIN SECTOR // BACKROOMS' }],
    logs: [
      {
        id: 'SIGNAL_STATUS.LOG',
        label: 'SIGNAL_STATUS.LOG',
        alwaysUnlocked: true,
        dimension: 'backrooms',
        kind: 'system',
        title: 'shroudOS // DIAGNOSTIC STREAM',
        lines: [
          'TERMINAL ID : {sectorTag}',
          'OS BUILD    : shroudOS v2.4',
          'BIOMETRICS  : HP {hpText}  STM {stmText}',
          'ADMIN MODS  : {unlockedMods}/{totalMods} INSTALLED',
          'SYS_LOGS    : {unlockedLogs}/{totalLogs} DECRYPTED',
        ],
      },
    ],
    unlockableLogIds: [],
  }
  return _sysLogsCache
}

function normSysDim(dim) {
  const s = String(dim || '').toLowerCase()
  return s === 'main' ? 'backrooms' : s
}

export function evaluateSysLogUnlocks(unlockedInput, event = {}) {
  const { logs } = getSysLogsCatalog()
  const unlockedSet = unlockedInput instanceof Set ? unlockedInput : new Set(Array.isArray(unlockedInput) ? unlockedInput : [])
  const biome = event.biome || null
  const dimension = normSysDim(event.dimension || 'backrooms')
  const feature = event.feature || null
  const item = event.item || null
  const eventName = event.event || null
  const note = event.note && typeof event.note === 'object' ? event.note : null
  const newlyUnlocked = []

  for (const entry of logs) {
    if (unlockedSet.has(entry.id)) continue
    if (entry.alwaysUnlocked) {
      newlyUnlocked.push(entry)
      continue
    }
    const rule = entry.unlock
    if (!rule || typeof rule !== 'object') continue

    if (rule.type === 'note') {
      if (!note) continue
      const matchType = !rule.docType || rule.docType === note.docType
      const matchId = rule.noteId === undefined || Number(rule.noteId) === Number(note.noteId)
      if (matchType && matchId) newlyUnlocked.push(entry)
      continue
    }

    if (rule.type === 'item') {
      const matchItem =
        (rule.item && rule.item === item) ||
        (Array.isArray(rule.items) && item && rule.items.includes(item))
      if (matchItem) newlyUnlocked.push(entry)
      continue
    }

    if (rule.dimension && normSysDim(rule.dimension) !== dimension) continue

    if (rule.type === 'biome') {
      const matchBiome =
        (rule.biome && rule.biome === biome) ||
        (Array.isArray(rule.biomes) && biome && rule.biomes.includes(biome))
      if (matchBiome) newlyUnlocked.push(entry)
    } else if (rule.type === 'feature') {
      if (!feature || rule.feature !== feature) continue
      const hasBiomeFilter = Boolean(rule.biome || (Array.isArray(rule.biomes) && rule.biomes.length > 0))
      if (!hasBiomeFilter) {
        newlyUnlocked.push(entry)
      } else {
        const matchBiome =
          (rule.biome && rule.biome === biome) ||
          (Array.isArray(rule.biomes) && biome && rule.biomes.includes(biome))
        if (matchBiome) newlyUnlocked.push(entry)
      }
    } else if (rule.type === 'event') {
      if (rule.event && rule.event === eventName) newlyUnlocked.push(entry)
    } else if (rule.type === 'dimension') {
      if (!rule.dimension || normSysDim(rule.dimension) === dimension) {
        newlyUnlocked.push(entry)
      }
    }
  }

  return newlyUnlocked
}

// Keyword banks strictly use FONT_5X7-supported uppercase characters
const WORDS_PREFIX = [
  'ALMOND',
  'FLUOR',
  'YELLOW',
  'STATIC',
  'LIMINAL',
  'DRIFT',
  'SIGNAL',
  'ARCHIVE',
  'VECTOR',
  'HAZARD',
  'SILENT',
  'HOLLOW',
  'SUBURB',
  'NEON',
  'PHASE',
  'ECHO',
]

const WORDS_SUFFIX = [
  'CARPET',
  'BALLAST',
  'HUM',
  'CORRIDOR',
  'VOID',
  'CELL',
  'CIRCUIT',
  'RELAY',
  'TUNNEL',
  'BASIN',
  'POWER',
  'CIPHER',
  'OUTPOST',
  'VENT',
  'GRID',
  'VAULT',
]

function makePerkDef(id, fallbackName, fallbackDesc, fallbackSummary) {
  return {
    id,
    get name() {
      return t(`perk.${id}.name`, null, fallbackName)
    },
    get desc() {
      return t(`perk.${id}.desc`, null, fallbackDesc)
    },
    get summary() {
      return t(`perk.${id}.summary`, null, fallbackSummary)
    },
  }
}

export const PERK_DEFS = {
  health_boost: makePerkDef('health_boost', 'VITALITY UPGRADE', 'PERMANENT MAX HP 20 -> 30', '+10 PERMANENT MAX HP'),
  stamina_efficiency: makePerkDef('stamina_efficiency', 'ENDURANCE MODULE', '-45% SPRINT STAMINA DRAIN', '-45% STAMINA DRAIN'),
  sprint_boost: makePerkDef('sprint_boost', 'KINETIC SERVOS', '+15% SPRINT MOVEMENT SPEED', '+15% SPRINT SPEED'),
  natural_armor: makePerkDef('natural_armor', 'SUBDERMAL PLATING', '+2 PASSIVE ARMOR DEFENSE', '+2 PASSIVE ARMOR'),
  battery_efficiency: makePerkDef('battery_efficiency', 'HIGH-CAPACITY CELL', '-50% FLASHLIGHT DRAIN', '-50% BATTERY DRAIN'),
  melee_boost: makePerkDef('melee_boost', 'HEAVY STRIKE', '+2 MELEE ATTACK DAMAGE', '+2 MELEE DAMAGE'),
}

export function hashSeed(seed, salt = 0) {
  let h = (Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(salt | 0, 0xc2b2ae35)) >>> 0
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d) >>> 0
  h ^= h >>> 12
  return h >>> 0
}

export function createSeededRng(seed, salt = 0) {
  return createMulberry32Rng(hashSeed(seed, salt))
}

export function getWorldPasswords(seed = 0) {
  const rng = createSeededRng(seed, 90210)
  const perkIds = Object.keys(PERK_DEFS)
  const result = {}
  const byCode = {}
  const usedCodes = new Set()

  for (const perkId of perkIds) {
    let code = ''
    for (let attempt = 0; attempt < 64; attempt++) {
      const iA = Math.floor(rng() * WORDS_PREFIX.length)
      const iB = Math.floor(rng() * WORDS_SUFFIX.length)
      const num = 10 + Math.floor(rng() * 90)
      const candidate = `${WORDS_PREFIX[iA]}-${WORDS_SUFFIX[iB]}-${num}`
      if (!usedCodes.has(candidate)) {
        code = candidate
        break
      }
    }
    if (!code) {
      code = `${WORDS_PREFIX[0]}-${WORDS_SUFFIX[0]}-${10 + usedCodes.size}`
    }
    usedCodes.add(code)
    result[perkId] = code
    byCode[code] = perkId
  }

  return {
    ...result,
    byCode,
  }
}

export const DISK_DEFS = Object.freeze([
  {
    diskId: 0,
    code: 'DISK_01',
    sectorKey: 'BALLAST_NODE',
    sectorTitle: 'SECTOR 00 // BALLAST NODE',
    bayLabel: '#1 BALLAST_NODE',
    unlockLogId: 'DISK_SECTOR_00.LOG',
  },
  {
    diskId: 1,
    code: 'DISK_02',
    sectorKey: 'TRIAGE_KEY',
    sectorTitle: 'SECTOR 01 // TRIAGE KEY',
    bayLabel: '#2 TRIAGE_KEY',
    unlockLogId: 'DISK_RED_TRIAGE.LOG',
  },
  {
    diskId: 2,
    code: 'DISK_03',
    sectorKey: 'PUMP_GRID',
    sectorTitle: 'SECTOR 05 // PUMP GRID',
    bayLabel: '#3 PUMP_GRID',
    unlockLogId: 'DISK_POOL_PUMP.LOG',
  },
  {
    diskId: 3,
    code: 'DISK_04',
    sectorKey: 'ELEVATOR_SIG',
    sectorTitle: 'SECTOR 02 // ELEVATOR SIG',
    bayLabel: '#4 ELEVATOR_SIG',
    unlockLogId: 'DISK_ARCHIVE_SIG.LOG',
  },
])

export function getFloppyDiskDef(diskId = 0) {
  const n = typeof diskId === 'number' && Number.isFinite(diskId) ? Math.floor(diskId) : 0
  return DISK_DEFS[((n % DISK_DEFS.length) + DISK_DEFS.length) % DISK_DEFS.length]
}

export function formatFloppyLabel(stack, short = false) {
  if (!stack) return ''
  const isDec = Boolean(stack.decrypted)
  if (typeof stack.diskId === 'number' && Number.isFinite(stack.diskId)) {
    const def = getFloppyDiskDef(stack.diskId)
    if (short) {
      return `${def.sectorKey} [${isDec ? 'DEC' : 'ENC'}]`
    }
    return t(
      isDec ? 'form.ui.floppy.label_dec' : 'form.ui.floppy.label_enc',
      { num: def.diskId + 1, name: def.sectorKey },
      `FLOPPY #${def.diskId + 1} ${def.sectorKey} [${isDec ? 'DECRYPTED' : 'ENCRYPTED'}]`
    )
  }
  return t(
    isDec ? 'form.ui.floppy.legacy_dec' : 'form.ui.floppy.legacy_enc',
    null,
    isDec ? 'FLOPPY DISK [DECRYPTED]' : 'FLOPPY DISK'
  )
}

export function createDecryptPuzzle(seed = 0, diskId = 0) {
  const id = Math.max(0, Math.min(DISK_DEFS.length - 1, Math.floor(Number(diskId) || 0)))
  const rng = createSeededRng(seed, 44100 + id * 97)
  // Pick non-trivial 4-bit nibbles (at least 2 bits set) so every register takes real bit assembly
  const pool = [3, 5, 6, 7, 9, 10, 11, 12, 13, 14]
  const targets = []
  for (let i = 0; i < 4; i++) {
    targets.push(pool[Math.floor(rng() * pool.length)])
  }
  return {
    diskId: id,
    targets,
    current: [0, 0, 0, 0],
    selectedReg: 0,
    solved: false,
  }
}

export function isDecryptPuzzleSolved(puzzle) {
  if (!puzzle || !Array.isArray(puzzle.targets) || !Array.isArray(puzzle.current)) return false
  for (let i = 0; i < 4; i++) {
    if ((puzzle.current[i] & 0xf) !== (puzzle.targets[i] & 0xf)) return false
  }
  return true
}

const JOURNAL_FALLBACKS = [
  {
    perkId: 'stamina_efficiency',
    title: 'Maintenance Memo',
    sector: '08/14/93 - Tech. Miller',
    leftLines: [
      'Do not pace yourself if',
      'something is behind you',
      'in the Yellow Halls.',
      '',
      'My legs gave out twice',
      'past the wet carpet',
      'before I tweaked the',
      'stamina limiter.',
    ],
    rightLines: [
      'Left a low-drain bypass',
      'on shroudOS so a sprint',
      'holds almost twice as',
      'long.',
      '',
      'Keep this dry. If Vance',
      'finds out I messed with',
      'baseline, I am done.',
    ],
  },
  {
    perkId: 'battery_efficiency',
    title: 'Cartographer Field Note',
    sector: '09/02/93 - E. Rostova',
    leftLines: [
      'Third flashlight this',
      'week. I swear these',
      'cells die faster every',
      'time we go back in.',
      '',
      'Miller helped me wire a',
      'low-draw loop into the',
      'shroudOS grid.',
    ],
    rightLines: [
      'Cuts battery drain',
      'roughly in half.',
      '',
      'Vance called it tampering,',
      'so I left it out of the',
      'main binder. Tuck this',
      'inside your pack.',
    ],
  },
  {
    perkId: 'health_boost',
    title: 'Triage Note',
    sector: '09/19/93 - Dr. Aris Thorne',
    leftLines: [
      'Pulled D-14 out of the',
      'red halls barely alive.',
      'He kept begging me not',
      'to tell Vance he cried.',
      '',
      'Pushed a vitality boost',
      'onto the Triage line.',
    ],
    rightLines: [
      'Helps a body take hits',
      'that should drop it.',
      '',
      'Vance buried the injury',
      'file before the ink',
      'dried. God, I hate him.',
      'Keep this past Sector 00.',
    ],
  },
  {
    perkId: 'natural_armor',
    title: 'Security Shift Log',
    sector: '10/04/93 - Officer Barnes',
    leftLines: [
      'Whatever came around',
      'that corner tore through',
      'my patrol vest like wet',
      'cardboard.',
      '',
      'Quartermaster keeps',
      'saying new plates are',
      'on backorder.',
    ],
    rightLines: [
      'Shop guys flashed a',
      'plating profile onto the',
      'rig line. Layers right',
      'under scrap armor and',
      'blunts whatever comes',
      'swinging out of the dark.',
      'Grabbed this before they',
      'pulled my badge.',
    ],
  },
  {
    perkId: 'melee_boost',
    title: 'Substructure Lift Note',
    sector: '10/28/93 - E. Rostova',
    leftLines: [
      'Nearly froze up by the',
      'Hotel lift last night.',
      '',
      'Swung the crowbar as',
      'hard as I could and it',
      'barely slowed the thing',
      'down.',
    ],
    rightLines: [
      'Spent an hour at the',
      'shroudOS terminal tuning',
      'a heavy-strike profile.',
      'Puts real weight behind',
      'every swing.',
      '',
      'Hide this from Vance\'s',
      'sweep crew.',
    ],
  },
  {
    perkId: 'sprint_boost',
    title: 'Folded Slip',
    sector: '11/11/93 - Unknown',
    leftLines: [
      'If Vance hits lockdown,',
      'you will not have time',
      'to stop and fight in',
      'those hallways.',
      '',
      'Hotwired extra juice',
      'straight into the suit\'s',
      'stride limiter.',
    ],
    rightLines: [
      'You will clear a hall',
      'faster than the stock',
      'rig lets you.',
      '',
      'Once the red lights',
      'start cycling, do not',
      'look back. Just run.',
    ],
  },
  {
    perkId: null,
    title: 'Torn Memo',
    sector: '03/12/91 - Velum Internal',
    leftLines: [
      'Quick reminder for the',
      'night crew:',
      '',
      'If folks at the diner',
      'ask about the cooling',
      'towers, it is tape',
      'storage for the Pentagon.',
    ],
    rightLines: [
      'Smile and keep walking.',
      '',
      'Do NOT mention Utah \'88',
      'or the sealed desert',
      'site. Oakridge does not',
      'need to know what sits',
      'under Main St.',
    ],
  },
  {
    perkId: null,
    title: 'Cartographer Log #04',
    sector: '06/22/93 - D-09 (K. Mercer)',
    leftLines: [
      'Five years off my',
      'sentence. That was the',
      'deal. Walk in with a',
      'camcorder, walk out',
      'before my daughter turns',
      'nine.',
      '',
      'Wet carpet. Hot copper.',
    ],
    rightLines: [
      'Worst part? Every',
      'hallway looks like the',
      'office park where I got',
      'laid off in \'84.',
      '',
      'Radio died at noon.',
      'Nobody is coming back',
      'for us.',
    ],
  },
  {
    perkId: null,
    title: 'Dr. Vance\'s Personal Note',
    sector: '07/30/93 - Dr. J. Vance',
    leftLines: [
      'Washington still thinks',
      'they are buying a vault',
      'for magnetic tape.',
      '',
      'They shut down Utah in',
      '\'88 over three lost',
      'techs. Cowards.',
    ],
    rightLines: [
      'Once the anchor beacons',
      'hold, we are not moving',
      'files through the Rift.',
      '',
      'We are moving entire',
      'platoons out of Oakridge',
      'before sunrise. Let the',
      'Board argue with that.',
    ],
  },
  {
    perkId: null,
    title: 'Psych Evaluation #19',
    sector: '08/25/93 - Dr. Aris Thorne',
    leftLines: [
      'We broke him. Two days',
      'locked in pitch dark',
      'before the drop—just to',
      '\'measure stress.\'',
      '',
      'When Subject 19 walked',
      'in, the halls collapsed',
      'black and coffin-tight.',
    ],
    rightLines: [
      'He was scratching at',
      'drywall screaming his',
      'mother\'s name.',
      '',
      'I demanded Vance halt',
      'trials tonight. He',
      'crossed out my name and',
      'wrote DENIED.',
    ],
  },
  {
    perkId: null,
    title: 'Canteen Napkin',
    sector: '09/14/93 - Unsigned',
    leftLines: [
      'You hear those sirens',
      'around two last night?',
      '',
      'My brother does plumbing',
      'out by the Velum fence.',
      'Came home shaking so bad',
      'he spilled cold coffee.',
    ],
    rightLines: [
      'Swears he saw two men',
      'in yellow suits hauling',
      'a stretcher out of bare',
      'pines - no door there.',
      '',
      'Hand hanging off it',
      'was wearing a wedding',
      'ring. I didn\'t sleep.',
    ],
  },
  {
    perkId: null,
    title: 'Research Log: Entities',
    sector: '10/01/93 - E. Rostova',
    leftLines: [
      'I am shaking too hard',
      'to type straight.',
      '',
      'Held my beam on one of',
      'those things past',
      'Sector 00 long enough to',
      'see torn gray cloth',
    ],
    rightLines: [
      'fused to its ribs - OUR',
      'own serial stamps from',
      'the first Cartographers.',
      '',
      'Vance told their wives',
      'they quit. They didn\'t',
      'die. It folded them in.',
      'I will burn this place.',
    ],
  },
  {
    perkId: null,
    title: 'Encrypted Telex',
    sector: '10/19/93 - Pentagon Oversight',
    leftLines: [
      'TO: DR. J. VANCE',
      'FROM: OVERSIGHT',
      '',
      'Unexplained radio static',
      'and missing deer logged',
      'outside the north fence.',
      'Oakridge grid shows',
      'bleed-through.',
    ],
    rightLines: [
      'We are not burying a',
      'second Utah.',
      '',
      'If the tear crosses',
      'Main St or the town',
      'perimeter, Protocol',
      'BLACKOUT is authorized.',
    ],
  },
  {
    perkId: null,
    title: 'Bloodstained Notebook',
    sector: '11/09/93 - E. Rostova',
    leftLines: [
      'He locked the lifts.',
      '',
      'While my team was still',
      'below, Vance killed the',
      'Substructure relays. I',
      'could hear Paul banging',
      'on the steel doors.',
    ],
    rightLines: [
      'Hid my 8 spring \'93',
      'fatality reels in Hotel',
      'TVs before his sweep',
      'crew could burn them.',
      '',
      'Decrypt my 4 floppies,',
      'watch the tapes, and',
      'get them to Security.',
    ],
  },
  {
    perkId: null,
    title: 'Civil Defense Flyer',
    sector: '11/12/93 - Oakridge Notice',
    leftLines: [
      'NOTICE TO OAKRIDGE',
      'RESIDENTS',
      '',
      'Due to a chemical spill',
      'at the Velum complex,',
      'stay indoors and await',
      'county shuttles along',
      'Main St.',
    ],
    rightLines: [
      'Leave personal vehicles',
      'parked off Maple Ave',
      'and Oak St.',
      '',
      'Do not travel north past',
      'the Velum fence line',
      'until further notice.',
    ],
  },
  {
    perkId: null,
    title: 'Final Audio Transcript',
    sector: '11/12/93 21:40 - Dr. J. Vance',
    leftLines: [
      'If that purge actually',
      'fires... God, I never',
      'figured a Level-2 night',
      'tech for making it back.',
      '',
      'If it holds, Main St',
      'becomes a problem.',
      'No witnesses left.',
    ],
    rightLines: [
      'Gate B to Sector 04',
      'keeps Oakridge alive',
      'under the static until',
      'Washington cools off.',
      '',
      'Seal every road. Forgive',
      'me later—erase Oakridge',
      'off the map tonight.',
    ],
  },
]

export function getJournalEntryCount() {
  return JOURNAL_FALLBACKS.length
}

export function getJournalContent(seed = 0, noteId = 0) {
  const passwords = getWorldPasswords(seed)
  const count = JOURNAL_FALLBACKS.length
  const rawIdx = Number.isFinite(noteId) ? Math.floor(noteId) : 0
  const idx = ((rawIdx % count) + count) % count
  const fb = JOURNAL_FALLBACKS[idx]
  const hasPassword = Boolean(fb.perkId)

  let leftLines
  let rightLines
  if (hasLangKey(`form.ui.journal.note.${idx}.left`) || hasLangKey(`form.ui.journal.note.${idx}.right`)) {
    leftLines = String(t(`form.ui.journal.note.${idx}.left`, null, (fb.leftLines || []).join('\n'))).split('\n')
    rightLines = String(t(`form.ui.journal.note.${idx}.right`, null, (fb.rightLines || []).join('\n'))).split('\n')
  } else if (hasLangKey(`form.ui.journal.note.${idx}.lines`)) {
    const legacyLines = String(t(`form.ui.journal.note.${idx}.lines`, null, [...(fb.leftLines || []), ...(fb.rightLines || [])].join('\n'))).split('\n')
    const splitAt = Math.ceil(legacyLines.length / 2)
    leftLines = legacyLines.slice(0, splitAt)
    rightLines = legacyLines.slice(splitAt)
  } else {
    leftLines = Array.isArray(fb.leftLines) ? fb.leftLines.slice() : []
    rightLines = Array.isArray(fb.rightLines) ? fb.rightLines.slice() : []
  }

  return {
    noteId: idx,
    title: t(`form.ui.journal.note.${idx}.title`, null, fb.title),
    sector: t(`form.ui.journal.note.${idx}.sector`, null, fb.sector),
    hasPassword,
    perkId: hasPassword ? fb.perkId : null,
    perkName: hasPassword && PERK_DEFS[fb.perkId] ? PERK_DEFS[fb.perkId].name : null,
    password: hasPassword ? passwords[fb.perkId] : null,
    leftLines,
    rightLines,
    lines: [...leftLines, '', ...rightLines],
  }
}

export function getShopCatalog(seed = 0) {
  const materials = Registry.getMaterialItems()
  const rng = createSeededRng(seed, 44117)
  const catalog = []

  for (let i = 0; i < materials.length; i++) {
    const item = materials[i]
    if (!item || item.id === 'coin') continue

    let idHash = 0
    for (let c = 0; c < item.id.length; c++) {
      idHash = (Math.imul(idHash, 31) + item.id.charCodeAt(c)) >>> 0
    }
    const itemRng = createSeededRng(seed ^ idHash, 7731 + Math.floor(rng() * 1000))

    let minP = 2
    let maxP = 7
    if (item.id === 'flashlight') {
      minP = 10
      maxP = 18
    } else if (item.id === 'battery') {
      minP = 4
      maxP = 9
    } else if (item.id === 'wires' || item.id === 'metal_scraps') {
      minP = 2
      maxP = 6
    } else if (item.id === 'glass_shard') {
      minP = 2
      maxP = 5
    } else if (item.id === 'marker') {
      minP = 3
      maxP = 6
    } else if (item.id === 'pistol_ammo') {
      minP = 1
      maxP = 3
    } else {
      minP = 3
      maxP = 9
    }

    const price = minP + Math.floor(itemRng() * (maxP - minP + 1))
    catalog.push({
      id: item.id,
      name: item.name || item.id.toUpperCase(),
      category: item.category || 'material',
      maxStack: item.maxStack ?? 64,
      price,
    })
  }

  return catalog
}

function getLangLines(key, fallbackLines, params = null) {
  if (hasLangKey(key)) {
    return String(t(key, params)).split('\n')
  }
  return Array.isArray(fallbackLines) ? fallbackLines : [String(fallbackLines || '')]
}

export function getDesktopFolders(seed = 0, playerStats = null) {
  const rng = createSeededRng(seed, 5150)
  const nodeNum = 100 + Math.floor(rng() * 899)
  const sectorTag = `NODE-${nodeNum}`
  const hpText = `${Math.ceil(playerStats?.health ?? 20)}/${playerStats?.maxHealth ?? 20}`
  const stmText = `${Math.round(playerStats?.stamina ?? 100)}%`
  const unlockedCount = Array.isArray(playerStats?.unlockedPerks) ? playerStats.unlockedPerks.length : 0
  const totalMods = Object.keys(PERK_DEFS).length

  const { dimensions, logs, unlockableLogIds } = getSysLogsCatalog()
  const dimNameMap = new Map(
    dimensions.map((d) => [d.id, t(`syslog.dimension.${d.id}`, null, d.name || String(d.id).toUpperCase())])
  )
  const unlockedSet = new Set(Array.isArray(playerStats?.unlockedSysLogs) ? playerStats.unlockedSysLogs : [])
  const unlockedLogsCount = unlockableLogIds.filter((id) => unlockedSet.has(id)).length
  const totalLogsCount = unlockableLogIds.length

  const interpolate = (line) =>
    String(line || '')
      .replaceAll('{sectorTag}', sectorTag)
      .replaceAll('{hpText}', hpText)
      .replaceAll('{stmText}', stmText)
      .replaceAll('{unlockedMods}', String(unlockedCount))
      .replaceAll('{totalMods}', String(totalMods))
      .replaceAll('{unlockedLogs}', String(unlockedLogsCount))
      .replaceAll('{totalLogs}', String(totalLogsCount))

  const sysLogFiles = logs.map((entry) => {
    const unlocked = Boolean(entry.alwaysUnlocked || unlockedSet.has(entry.id))
    const dimLabel = dimNameMap.get(entry.dimension) || String(entry.dimension || 'MAIN SECTOR').toUpperCase()
    const kindLabel = String(entry.kind || 'biome').toUpperCase()
    if (!unlocked) {
      const lockedTitle = t(`syslog.${entry.id}.locked_title`, null, entry.lockedTitle || t('form.ui.computer.encrypted_default'))
      const lockedHint = t(`syslog.${entry.id}.locked_hint`, null, entry.lockedHint || t('form.ui.computer.encrypted_hint_default'))
      return {
        id: entry.id,
        label: entry.label,
        unlocked: false,
        dimension: entry.dimension || 'backrooms',
        dimensionLabel: dimLabel,
        biome: entry.biome || null,
        kind: entry.kind || 'biome',
        title: lockedTitle,
        lines: [
          t('form.ui.computer.encrypted_status'),
          t('form.ui.computer.encrypted_origin', { dimension: dimLabel }),
          t('form.ui.computer.encrypted_class', { kind: kindLabel }),
          '',
          t('form.ui.computer.encrypted_hint', { hint: lockedHint }),
        ],
      }
    }
    const rawLines = getLangLines(`syslog.${entry.id}.lines`, Array.isArray(entry.lines) ? entry.lines : [])
    return {
      id: entry.id,
      label: entry.label,
      unlocked: true,
      dimension: entry.dimension || 'backrooms',
      dimensionLabel: dimLabel,
      biome: entry.biome || null,
      kind: entry.kind || 'biome',
      title: t(`syslog.${entry.id}.title`, null, entry.title || entry.label),
      lines: rawLines.map(interpolate),
    }
  })

  const hashHex = hashSeed(seed, 1337).toString(16).toUpperCase()

  return [
    {
      id: 'SYS_LOGS',
      label: t('form.ui.computer.folder.sys_logs', null, 'SYS_LOGS/'),
      unlockedCount: unlockedLogsCount,
      totalUnlockable: totalLogsCount,
      files: sysLogFiles,
    },
    {
      id: 'PERSONNEL',
      label: t('form.ui.computer.folder.personnel', null, 'PERSONNEL/'),
      files: [
        {
          id: 'COURIER_PROTOCOL.TXT',
          label: 'COURIER_PROTOCOL.TXT',
          lines: getLangLines('form.ui.computer.file.courier_protocol.lines', [
            'AUTOMATED COURIER DISPATCH POLICY:',
            '1. OPEN SUPPLY_SHOP.EXE TO ORDER MATERIALS.',
            '2. SELECT ITEMS & CONFIRM COIN PAYMENT.',
            '3. A FIELD MAILMAN WILL SPAWN NEARBY AND',
            '   HAND-DELIVER YOUR PARCEL ON FOOT.',
            '4. REMAIN CLOSE UNTIL DROP COMPLETE.',
          ]),
        },
        {
          id: 'ADMIN_KEY_HELP.TXT',
          label: 'ADMIN_KEY_HELP.TXT',
          lines: getLangLines('form.ui.computer.file.admin_key_help.lines', [
            'ADMIN_PANEL.EXE ACCESS CREDENTIALS:',
            'READ JOURNALS ON MAP FOR OVERRIDE KEYS.',
            '',
            'AVAILABLE KERNEL UPGRADES:',
            '- VITALITY UPGRADE (MAX HP 20 -> 30)',
            '- ENDURANCE MODULE (-45% STAMINA DRAIN)',
            '- KINETIC SERVOS (+15% SPRINT SPEED)',
            '- SUBDERMAL PLATING (+2 PASSIVE ARMOR)',
            '- HIGH-CAPACITY CELL (-50% BATTERY DRAIN)',
            '- HEAVY STRIKE (+2 MELEE DAMAGE)',
          ]),
        },
        {
          id: 'OUTPOST_REPORT.TXT',
          label: 'OUTPOST_REPORT.TXT',
          lines: getLangLines('form.ui.computer.file.outpost_report.lines', [
            'FOREST OUTPOST SURVIVOR OBSERVATIONS:',
            '- CAMPFIRES REPEL HOSTILE ENTITIES AND',
            '  SLOWLY RESTORE WARMTH VITALITY.',
            '- SURVIVORS REMAIN FRIENDLY UNLESS',
            '  REPEATEDLY PROVOKED OR KILLED.',
          ]),
        },
      ],
    },
    {
      id: 'UTILS',
      label: t('form.ui.computer.folder.utils', null, 'UTILS/'),
      files: [
        {
          id: 'README.TXT',
          label: 'README.TXT',
          lines: getLangLines('form.ui.computer.file.readme.lines', [
            'shroudOS DESKTOP QUICK REFERENCE:',
            '- USE SEARCH BAR AT TOP TO FIND PROGRAMS,',
            '  FOLDERS, OR LOGS.',
            '- LAUNCH ADMIN_PANEL.EXE TO ENTER KEYS.',
            '- LAUNCH SUPPLY_SHOP.EXE FOR DELIVERIES.',
            '- LAUNCH PONG.EXE FOR RECREATION.',
          ]),
        },
        {
          id: 'SEED_INFO.SYS',
          label: 'SEED_INFO.SYS',
          lines: String(
            t('form.ui.computer.file.seed_info.lines', { seed, hash: hashHex }, [
              `WORLD SEED   : ${seed}`,
              `KERNEL HASH  : ${hashHex}`,
              'SHOP PRICES & PASSWORDS ARE BOUND TO SEED.',
            ].join('\n'))
          ).split('\n'),
        },
      ],
    },
  ]
}

export const DESKTOP_PROGRAMS = [
  {
    id: 'decrypt',
    get label() {
      return t('form.ui.computer.prog.decrypt.label', null, 'DECRYPT.EXE')
    },
    get desc() {
      return t('form.ui.computer.prog.decrypt.desc', null, 'DECRYPT FLOPPY DISKS & RECOVER LOGS')
    },
  },
  {
    id: 'admin',
    get label() {
      return t('form.ui.computer.prog.admin.label', null, 'ADMIN_PANEL.EXE')
    },
    get desc() {
      return t('form.ui.computer.prog.admin.desc', null, 'ENTER JOURNAL KEYS FOR PERMANENT PERKS')
    },
  },
  {
    id: 'shop',
    get label() {
      return t('form.ui.computer.prog.shop.label', null, 'SUPPLY_SHOP.EXE')
    },
    get desc() {
      return t('form.ui.computer.prog.shop.desc', null, 'ORDER MATERIALS FOR COURIER DELIVERY')
    },
  },
  {
    id: 'pong',
    get label() {
      return t('form.ui.computer.prog.pong.label', null, 'PONG.EXE')
    },
    get desc() {
      return t('form.ui.computer.prog.pong.desc', null, 'CLASSIC TERMINAL PADDLE GAME')
    },
  },
]

export function searchDesktopEntries(seed = 0, query = '', playerStats = null) {
  const q = String(query || '').trim().toUpperCase()
  const folders = getDesktopFolders(seed, playerStats)
  const results = []

  for (const prog of DESKTOP_PROGRAMS) {
    if (!q || prog.label.toUpperCase().includes(q) || prog.desc.toUpperCase().includes(q)) {
      results.push({
        kind: 'program',
        id: prog.id,
        label: prog.label,
        subtitle: prog.desc,
      })
    }
  }

  for (const folder of folders) {
    if (!q || folder.label.toUpperCase().includes(q) || folder.id.toUpperCase().includes(q)) {
      results.push({
        kind: 'folder',
        id: folder.id,
        folderId: folder.id,
        label: folder.label,
        subtitle: t('form.ui.computer.folder_subtitle', { count: folder.files.length }),
      })
    }
    for (const file of folder.files) {
      if (file.unlocked === false) continue
      const hay = `${file.label} ${file.title || ''} ${file.lines.join(' ')}`.toUpperCase()
      if (!q || hay.includes(q)) {
        results.push({
          kind: 'file',
          id: file.id,
          folderId: folder.id,
          label: `${folder.id}/${file.label}`,
          subtitle: file.title || file.lines[0] || t('form.ui.computer.text_doc'),
        })
      }
    }
  }

  return results
}
