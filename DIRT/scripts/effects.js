import { t } from './lang.js'

export const EFFECT_DEFS = {
  energy: {
    id: 'energy',
    name: 'ENERGY',
    shortName: 'ENG',
    negative: false,
    infiniteStamina: true,
    maxHealthPenalty: 0,
    speedMultiplier: 1.0,
    visionBlur: 0.0,
    restDrainMultiplier: 1.0,
    onExpireEffect: { id: 'crash', duration: 60 },
    color: [0.18, 0.96, 0.82],
  },
  poisoning: {
    id: 'poisoning',
    name: 'POISONING',
    shortName: 'PSN',
    negative: true,
    infiniteStamina: false,
    maxHealthPenalty: 8,
    speedMultiplier: 0.62,
    visionBlur: 1.0,
    color: [0.46, 0.92, 0.24],
  },
  adrenaline: {
    id: 'adrenaline',
    name: 'ADRENALINE',
    shortName: 'ADR',
    negative: false,
    infiniteStamina: true,
    maxHealthPenalty: 0,
    speedMultiplier: 1.22,
    visionBlur: 0.0,
    restDrainMultiplier: 1.0,
    color: [0.98, 0.28, 0.24],
  },
  crash: {
    id: 'crash',
    name: 'ENERGY CRASH',
    shortName: 'CRS',
    negative: true,
    infiniteStamina: false,
    maxHealthPenalty: 0,
    speedMultiplier: 0.92,
    visionBlur: 0.0,
    restDrainMultiplier: 2.5,
    color: [0.68, 0.42, 0.96],
  },
}

const EMPTY_EFFECTS = Object.freeze([])

export class StatusEffectManager {
  constructor() {
    this.active = new Map()
  }

  get(id) {
    return this.active.get(id) || null
  }

  apply(id, durationSeconds = 30) {
    const def = EFFECT_DEFS[id]
    if (!def) return false
    const dur = Math.max(0.1, Number(durationSeconds) || 30)
    const prev = this.active.get(id)
    this.active.set(id, {
      id,
      duration: Math.max(prev?.duration || 0, dur),
      maxDuration: Math.max(prev?.maxDuration || 0, dur),
      def,
    })
    return true
  }

  remove(id) {
    return this.active.delete(id)
  }

  has(id) {
    return this.active.has(id)
  }

  clear() {
    this.active.clear()
  }

  clearNegative() {
    let removed = 0
    for (const [id, entry] of this.active.entries()) {
      if (entry.def?.negative) {
        this.active.delete(id)
        removed++
      }
    }
    return removed
  }

  update(dt, callbacks = null) {
    if (!(dt > 0) || this.active.size === 0) return
    const pendingFollowups = []
    for (const [id, entry] of this.active.entries()) {
      entry.duration -= dt
      if (entry.duration <= 0) {
        this.active.delete(id)
        if (entry.def?.onExpireEffect?.id) {
          pendingFollowups.push(entry.def.onExpireEffect)
        }
      }
    }
    for (let i = 0; i < pendingFollowups.length; i++) {
      const f = pendingFollowups[i]
      if (this.apply(f.id, f.duration)) {
        if (f.id === 'crash') callbacks?.onEnergyCrash?.()
      }
    }
  }

  hasInfiniteStamina() {
    if (this.active.size === 0) return false
    for (const entry of this.active.values()) {
      if (entry.def?.infiniteStamina) return true
    }
    return false
  }

  getMaxHealthPenalty() {
    if (this.active.size === 0) return 0
    let penalty = 0
    for (const entry of this.active.values()) {
      if (entry.def?.maxHealthPenalty) {
        penalty += entry.def.maxHealthPenalty
      }
    }
    return penalty
  }

  getSpeedMultiplier() {
    if (this.active.size === 0) return 1.0
    let mult = 1.0
    for (const entry of this.active.values()) {
      if (typeof entry.def?.speedMultiplier === 'number' && entry.def.speedMultiplier !== 1.0) {
        mult *= entry.def.speedMultiplier
      }
    }
    return Math.max(0.2, mult)
  }

  getVisionBlur() {
    if (this.active.size === 0) return 0.0
    let blur = 0.0
    for (const entry of this.active.values()) {
      if (typeof entry.def?.visionBlur === 'number' && entry.def.visionBlur > blur) {
        blur = entry.def.visionBlur
      }
    }
    return Math.max(0.0, Math.min(1.0, blur))
  }

  getRestDrainMultiplier() {
    if (this.active.size === 0) return 1.0
    let mult = 1.0
    for (const entry of this.active.values()) {
      if (typeof entry.def?.restDrainMultiplier === 'number' && entry.def.restDrainMultiplier !== 1.0) {
        mult *= entry.def.restDrainMultiplier
      }
    }
    return Math.max(0.1, mult)
  }

  getList() {
    if (this.active.size === 0) return EMPTY_EFFECTS
    const out = []
    for (const entry of this.active.values()) {
      out.push({
        id: entry.id,
        name: t(`effect.${entry.id}.name`, null, entry.def.name),
        shortName: t(`effect.${entry.id}.short`, null, entry.def.shortName || entry.def.name),
        negative: Boolean(entry.def.negative),
        remaining: entry.duration,
        duration: entry.maxDuration,
        maxDuration: entry.maxDuration,
        color: entry.def.color || [0.3, 0.9, 0.3],
      })
    }
    return out
  }

  serialize() {
    const list = []
    for (const entry of this.active.values()) {
      if (entry.duration > 0.05) {
        list.push({
          id: entry.id,
          duration: Number(entry.duration.toFixed(2)),
          maxDuration: Number(entry.maxDuration.toFixed(2)),
        })
      }
    }
    return list
  }

  deserialize(data) {
    this.active.clear()
    if (!Array.isArray(data)) return
    for (const row of data) {
      if (!row || typeof row.id !== 'string') continue
      const def = EFFECT_DEFS[row.id]
      if (!def) continue
      const dur = Number(row.duration)
      if (!Number.isFinite(dur) || dur <= 0) continue
      const maxDur = Number(row.maxDuration)
      this.active.set(row.id, {
        id: row.id,
        duration: dur,
        maxDuration: Number.isFinite(maxDur) && maxDur >= dur ? maxDur : dur,
        def,
      })
    }
  }
}
