import { clamp, createMulberry32Rng as createSeededRng } from './utils.js'

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

export function normalizeDamageCause(cause) {
  if (!cause) return 'melee'
  const c = String(cause).toLowerCase()
  if (c === 'b' || c === 'bullet' || c === 'gun' || c === 'shot') return 'bullet'
  if (c === 'e' || c === 'explosion' || c === 'blast') return 'explosion'
  if (c === 'l' || c === 'light' || c === 'look' || c === 'collapse' || c === 'void') return 'collapse'
  return 'melee'
}

export function encodeDamageCause(cause) {
  const norm = normalizeDamageCause(cause)
  if (norm === 'bullet') return 'b'
  if (norm === 'explosion') return 'e'
  if (norm === 'collapse') return 'l'
  return 'm'
}

export function getRagdollArchetype(entityId) {
  switch (entityId) {
    case 'npc':
    case 'faceling':
    case 'mailman':
      return 'humanoid_standard'
    case 'stalker':
      return 'humanoid_body'
    case 'partygoer':
      return 'partygoer'
    case 'surge':
      return 'surge'
    case 'hound':
      return 'hound'
    case 'recluse':
      return 'recluse'
    case 'hollow_maw':
      return 'hollow_maw'
    case 'angel':
      return 'angel'
    default:
      return 'none'
  }
}

export function isRagdollEntity(entityId) {
  return getRagdollArchetype(entityId) !== 'none'
}

export function getRagdollDuration(entityId, cause = 'melee') {
  const norm = normalizeDamageCause(cause)
  const extraBoss = entityId === 'hollow_maw' ? 0.25 : 0
  if (norm === 'explosion') return 1.75 + extraBoss
  if (norm === 'bullet') return 1.45 + extraBoss
  return 1.24 + extraBoss
}

const ARCHETYPE_ENVELOPES = {
  humanoid_standard: { comY: 0.96, footOff: -0.96, topOff: 0.92, halfX: 0.28, halfZ: 0.16 },
  humanoid_body: { comY: 0.96, footOff: -0.96, topOff: 0.92, halfX: 0.28, halfZ: 0.16 },
  partygoer: { comY: 1.12, footOff: -1.12, topOff: 1.56, halfX: 0.30, halfZ: 0.20 },
  surge: { comY: 1.62, footOff: -1.62, topOff: 1.78, halfX: 0.44, halfZ: 0.24 },
  hound: { comY: 0.46, footOff: -0.46, topOff: 0.46, halfX: 0.26, halfZ: 0.56 },
  recluse: { comY: 0.25, footOff: -0.25, topOff: 0.28, halfX: 0.36, halfZ: 0.36 },
  hollow_maw: { comY: 0.56, footOff: -0.56, topOff: 0.62, halfX: 0.44, halfZ: 0.88 },
  angel: { comY: 0.78, footOff: -0.78, topOff: 0.72, halfX: 0.34, halfZ: 0.24 },
}



function wrapDeg(deg) {
  let d = deg % 360
  if (d > 180) d -= 360
  if (d < -180) d += 360
  return d
}

function nearestFlatAngle(deg) {
  const candidates = [-180, -90, 90, 180]
  let best = 90
  let bestDist = Infinity
  const w = wrapDeg(deg)
  for (let i = 0; i < candidates.length; i++) {
    const d = Math.abs(candidates[i] - w)
    if (d < bestDist) {
      bestDist = d
      best = candidates[i]
    }
  }
  return best
}

function randRange(rng, min, max) {
  return min + rng() * (max - min)
}

function makeJoint(name, rest, initAng, initVel, minLim, maxLim, opts = null) {
  return {
    name,
    rest: [rest[0], rest[1], rest[2]],
    ang: [initAng[0], initAng[1], initAng[2]],
    vel: [initVel[0], initVel[1], initVel[2]],
    min: [minLim[0], minLim[1], minLim[2]],
    max: [maxLim[0], maxLim[1], maxLim[2]],
    stiff: opts?.stiff ?? 32,
    damp: opts?.damp ?? 6.2,
    bounce: opts?.bounce ?? 1.0,
    inertia: opts?.inertia ?? 1.0,
  }
}

function buildJointsForArchetype(archetype, cause, rng, power, fDot, leftDot) {
  const joints = []
  const ex = cause === 'explosion' ? 1.55 : cause === 'bullet' ? 1.15 : 0.75
  const chaos = cause === 'explosion' ? 1.65 : cause === 'bullet' ? 1.05 : 0.65
  const whipSign = fDot <= 0 ? 1 : -1 // -fDot pushes torso back; head/arms whip forward-then-back

  const addHumanoid = (names) => {
    const { spine, chest, head, lArm, rArm, lFore, rFore, lLeg, rLeg, lJawU, lJawL, rJawU, rJawL } = names
    const headPitchKick = -whipSign * randRange(rng, 180, 380) * chaos
    const lArmOut = randRange(rng, 22, 68) * (cause === 'explosion' ? 1.3 : 1.0)
    const rArmOut = -randRange(rng, 22, 68) * (cause === 'explosion' ? 1.3 : 1.0)
    const legSpread = randRange(rng, 10, 32)
    const legSplit = randRange(rng, 14, 42) * (rng() < 0.5 ? 1 : -1)

    if (spine) {
      joints.push(makeJoint(
        spine,
        [whipSign * randRange(rng, 8, 22), randRange(rng, -16, 16), -leftDot * randRange(rng, 8, 20)],
        [0, 0, 0],
        [whipSign * randRange(rng, 80, 190) * ex, randRange(rng, -120, 120) * chaos, randRange(rng, -110, 110) * chaos],
        [-38, -32, -32],
        [38, 32, 32],
        { stiff: 26, damp: 5.8, bounce: 0.75, inertia: 0.8 }
      ))
    }
    if (chest) {
      joints.push(makeJoint(
        chest,
        [randRange(rng, -10, 14), randRange(rng, -12, 12), randRange(rng, -10, 10)],
        [0, 0, 0],
        [whipSign * randRange(rng, 60, 150) * ex, randRange(rng, -90, 90) * chaos, randRange(rng, -80, 80) * chaos],
        [-28, -24, -24],
        [28, 24, 24],
        { stiff: 28, damp: 6.0, bounce: 0.7, inertia: 0.7 }
      ))
    }
    if (head) {
      joints.push(makeJoint(
        head,
        [randRange(rng, -24, 28), randRange(rng, -34, 34), randRange(rng, -24, 24)],
        [0, 0, 0],
        [headPitchKick, randRange(rng, -240, 240) * chaos, randRange(rng, -220, 220) * chaos],
        [-48, -56, -42],
        [48, 56, 42],
        { stiff: 22, damp: 5.0, bounce: 1.35, inertia: 1.25 }
      ))
    }
    if (lArm) {
      joints.push(makeJoint(
        lArm,
        [randRange(rng, -42, 48), randRange(rng, -18, 28), lArmOut],
        [0, 0, 0],
        [randRange(rng, -380, 380) * chaos, randRange(rng, -180, 180) * chaos, randRange(rng, 140, 360) * ex],
        [-140, -65, -20],
        [135, 65, 130],
        { stiff: 19, damp: 4.5, bounce: 1.45, inertia: 1.45 }
      ))
    }
    if (rArm) {
      joints.push(makeJoint(
        rArm,
        [randRange(rng, -42, 48), randRange(rng, -28, 18), rArmOut],
        [0, 0, 0],
        [randRange(rng, -380, 380) * chaos, randRange(rng, -180, 180) * chaos, -randRange(rng, 140, 360) * ex],
        [-140, -65, -130],
        [135, 65, 20],
        { stiff: 19, damp: 4.5, bounce: 1.45, inertia: 1.45 }
      ))
    }
    if (lFore) {
      joints.push(makeJoint(
        lFore,
        [-randRange(rng, 16, 52), randRange(rng, -12, 12), randRange(rng, -10, 14)],
        [0, 0, 0],
        [-randRange(rng, 120, 280) * chaos, 0, randRange(rng, -90, 90)],
        [-95, -25, -25],
        [20, 25, 25],
        { stiff: 24, damp: 5.2, bounce: 1.2, inertia: 1.2 }
      ))
    }
    if (rFore) {
      joints.push(makeJoint(
        rFore,
        [-randRange(rng, 16, 52), randRange(rng, -12, 12), randRange(rng, -14, 10)],
        [0, 0, 0],
        [-randRange(rng, 120, 280) * chaos, 0, randRange(rng, -90, 90)],
        [-95, -25, -25],
        [20, 25, 25],
        { stiff: 24, damp: 5.2, bounce: 1.2, inertia: 1.2 }
      ))
    }
    if (lJawU) {
      joints.push(makeJoint(lJawU, [-randRange(rng, 18, 38), 0, 0], [0, 0, 0], [-140 * ex, 0, 0], [-48, -10, -10], [8, 10, 10], { stiff: 26, damp: 5.2 }))
    }
    if (lJawL) {
      joints.push(makeJoint(lJawL, [randRange(rng, 18, 38), 0, 0], [0, 0, 0], [140 * ex, 0, 0], [-8, -10, -10], [48, 10, 10], { stiff: 26, damp: 5.2 }))
    }
    if (rJawU) {
      joints.push(makeJoint(rJawU, [-randRange(rng, 18, 38), 0, 0], [0, 0, 0], [-140 * ex, 0, 0], [-48, -10, -10], [8, 10, 10], { stiff: 26, damp: 5.2 }))
    }
    if (rJawL) {
      joints.push(makeJoint(rJawL, [randRange(rng, 18, 38), 0, 0], [0, 0, 0], [140 * ex, 0, 0], [-8, -10, -10], [48, 10, 10], { stiff: 26, damp: 5.2 }))
    }
    if (lLeg) {
      joints.push(makeJoint(
        lLeg,
        [clamp(legSplit + randRange(rng, -10, 10), -50, 50), randRange(rng, -14, 18), legSpread],
        [0, 0, 0],
        [randRange(rng, -260, 260) * chaos, randRange(rng, -90, 90), randRange(rng, 90, 240) * ex],
        [-75, -35, -12],
        [75, 35, 52],
        { stiff: 23, damp: 5.2, bounce: 1.25, inertia: 1.15 }
      ))
    }
    if (rLeg) {
      joints.push(makeJoint(
        rLeg,
        [clamp(-legSplit + randRange(rng, -10, 10), -50, 50), randRange(rng, -18, 14), -legSpread],
        [0, 0, 0],
        [randRange(rng, -260, 260) * chaos, randRange(rng, -90, 90), -randRange(rng, 90, 240) * ex],
        [-75, -35, -52],
        [75, 35, 12],
        { stiff: 23, damp: 5.2, bounce: 1.25, inertia: 1.15 }
      ))
    }
  }

  if (archetype === 'humanoid_standard') {
    addHumanoid({
      spine: 'torso',
      head: 'head',
      lArm: 'left_arm',
      rArm: 'right_arm',
      lLeg: 'left_leg',
      rLeg: 'right_leg',
    })
  } else if (archetype === 'humanoid_body') {
    addHumanoid({
      spine: 'body',
      head: 'head',
      lArm: 'left_arm',
      rArm: 'right_arm',
      lLeg: 'left_leg',
      rLeg: 'right_leg',
    })
  } else if (archetype === 'partygoer') {
    addHumanoid({
      spine: 'body',
      chest: 'chest',
      head: 'head',
      lArm: 'left_arm',
      rArm: 'right_arm',
      lFore: 'left_forearm',
      rFore: 'right_forearm',
      lJawU: 'left_hand_jaw_upper',
      lJawL: 'left_hand_jaw_lower',
      rJawU: 'right_hand_jaw_upper',
      rJawL: 'right_hand_jaw_lower',
      lLeg: 'left_leg',
      rLeg: 'right_leg',
    })
    joints.push(
      makeJoint('neck', [randRange(rng, -18, 22), randRange(rng, -24, 24), randRange(rng, -18, 18)], [0, 0, 0], [randRange(rng, -180, 180) * chaos, randRange(rng, -160, 160), randRange(rng, -180, 180)], [-32, -32, -28], [36, 32, 28], { stiff: 24, damp: 5.0 }),
      makeJoint('left_shin', [randRange(rng, 10, 48), 0, 0], [0, 0, 0], [randRange(rng, 120, 260) * ex, 0, 0], [0, -8, -8], [88, 8, 8], { stiff: 22, damp: 4.8 }),
      makeJoint('right_shin', [randRange(rng, 10, 48), 0, 0], [0, 0, 0], [randRange(rng, 120, 260) * ex, 0, 0], [0, -8, -8], [88, 8, 8], { stiff: 22, damp: 4.8 })
    )
  } else if (archetype === 'surge') {
    addHumanoid({
      spine: 'waist',
      chest: 'Body',
      head: 'head',
      lArm: 'leftArm',
      rArm: 'rightArm',
      lFore: 'bone',
      rFore: 'bone2',
      lLeg: 'leftLeg',
      rLeg: 'rightLeg',
    })
  } else if (archetype === 'hound') {
    joints.push(
      makeJoint('body', [randRange(rng, -12, 12), randRange(rng, -16, 16), randRange(rng, -12, 12)], [0, 0, 0], [randRange(rng, -140, 140) * chaos, 0, randRange(rng, -160, 160) * chaos], [-26, -24, -24], [26, 24, 24], { stiff: 28, damp: 6.0 }),
      makeJoint('neck', [randRange(rng, 10, 32), randRange(rng, -24, 24), randRange(rng, -18, 18)], [0, 0, 0], [randRange(rng, -220, 240) * chaos, randRange(rng, -180, 180) * chaos, randRange(rng, -140, 140)], [-38, -38, -32], [44, 38, 32], { stiff: 24, damp: 5.2, bounce: 1.2, inertia: 1.2 }),
      makeJoint('head', [randRange(rng, -18, 28), randRange(rng, -30, 30), randRange(rng, -24, 24)], [0, 0, 0], [randRange(rng, -260, 260) * chaos, randRange(rng, -210, 210) * chaos, randRange(rng, -180, 180)], [-45, -48, -40], [45, 48, 40], { stiff: 22, damp: 4.8, bounce: 1.35, inertia: 1.3 }),
      makeJoint('jaw', [randRange(rng, 22, 46), 0, randRange(rng, -6, 6)], [0, 0, 0], [randRange(rng, 160, 320) * ex, 0, 0], [-6, -8, -12], [56, 8, 12], { stiff: 20, damp: 4.6, bounce: 1.4 }),
      makeJoint('tail', [randRange(rng, -30, 35), randRange(rng, -38, 38), randRange(rng, -28, 28)], [0, 0, 0], [randRange(rng, -340, 340) * chaos, randRange(rng, -280, 280) * chaos, randRange(rng, -240, 240)], [-58, -55, -45], [58, 55, 45], { stiff: 18, damp: 4.2, bounce: 1.5, inertia: 1.5 })
    )
    const houndLegs = [
      ['leg_front_left', 1],
      ['leg_front_right', -1],
      ['leg_back_left', 1],
      ['leg_back_right', -1],
    ]
    for (let i = 0; i < houndLegs.length; i++) {
      const [lName, side] = houndLegs[i]
      joints.push(makeJoint(
        lName,
        [randRange(rng, -48, 48), randRange(rng, -18, 18), side * randRange(rng, 16, 48)],
        [0, 0, 0],
        [randRange(rng, -360, 360) * chaos, randRange(rng, -120, 120), side * randRange(rng, 120, 320) * ex],
        [-78, -32, side > 0 ? -12 : -72],
        [78, 32, side > 0 ? 72 : 12],
        { stiff: 20, damp: 4.6, bounce: 1.4, inertia: 1.35 }
      ))
    }
  } else if (archetype === 'recluse') {
    joints.push(
      makeJoint('abdomen', [randRange(rng, -24, 18), randRange(rng, -22, 22), randRange(rng, -18, 18)], [0, 0, 0], [randRange(rng, -240, 220) * chaos, randRange(rng, -180, 180), randRange(rng, -160, 160)], [-42, -36, -32], [38, 36, 32], { stiff: 24, damp: 5.2, bounce: 1.25, inertia: 1.3 }),
      makeJoint('head', [randRange(rng, -18, 24), randRange(rng, -22, 22), randRange(rng, -14, 14)], [0, 0, 0], [randRange(rng, -190, 210) * chaos, randRange(rng, -160, 160), 0], [-36, -36, -28], [36, 36, 28], { stiff: 26, damp: 5.5, bounce: 1.15 }),
      makeJoint('mandible_left', [-randRange(rng, 12, 32), randRange(rng, 10, 28), 0], [0, 0, 0], [-140 * ex, 120, 0], [-42, -12, -18], [16, 38, 18], { stiff: 22, damp: 4.8 }),
      makeJoint('mandible_right', [-randRange(rng, 12, 32), -randRange(rng, 10, 28), 0], [0, 0, 0], [-140 * ex, -120, 0], [-42, -38, -18], [16, 12, 18], { stiff: 22, damp: 4.8 }),
      makeJoint('palp_left', [randRange(rng, 14, 34), randRange(rng, 6, 22), 0], [0, 0, 0], [180 * chaos, 90, 0], [-32, -28, -22], [48, 32, 22], { stiff: 20, damp: 4.5 }),
      makeJoint('palp_right', [randRange(rng, 14, 34), -randRange(rng, 6, 22), 0], [0, 0, 0], [180 * chaos, -90, 0], [-32, -32, -22], [48, 28, 22], { stiff: 20, damp: 4.5 })
    )
    for (let li = 0; li < 4; li++) {
      for (const side of ['left', 'right']) {
        const s = side === 'left' ? 1 : -1
        // Dead spider curl: upper legs pull inward/up, lower segments curl tighter
        const curlUp = -s * randRange(rng, 22, 54)
        const swingY = randRange(rng, -24, 24)
        joints.push(makeJoint(
          `leg_${side}_${li}_upper`,
          [randRange(rng, -18, 18), swingY, curlUp],
          [0, 0, 0],
          [randRange(rng, -240, 240) * chaos, randRange(rng, -260, 260) * chaos, -s * randRange(rng, 180, 420) * ex],
          [-45, -45, -75],
          [45, 45, 75],
          { stiff: 19, damp: 4.3, bounce: 1.5, inertia: 1.45 }
        ))
        joints.push(makeJoint(
          `leg_${side}_${li}_lower`,
          [randRange(rng, -16, 16), randRange(rng, -14, 14), s * randRange(rng, 35, 78)],
          [0, 0, 0],
          [randRange(rng, -180, 180) * chaos, randRange(rng, -160, 160), s * randRange(rng, 220, 460) * ex],
          [-42, -35, -92],
          [42, 35, 92],
          { stiff: 21, damp: 4.4, bounce: 1.55, inertia: 1.5 }
        ))
      }
    }
  } else if (archetype === 'hollow_maw') {
    joints.push(
      makeJoint('head_core', [randRange(rng, -20, 26), randRange(rng, -28, 28), randRange(rng, -22, 22)], [0, 0, 0], [randRange(rng, -180, 210) * chaos, randRange(rng, -220, 220) * chaos, randRange(rng, -160, 160)], [-38, -42, -35], [40, 42, 35], { stiff: 22, damp: 5.0, bounce: 1.25 }),
      makeJoint('jaw_upper_left', [-randRange(rng, 18, 42), randRange(rng, 8, 24), -randRange(rng, 6, 18)], [0, 0, 0], [-190 * ex, 110, -80], [-52, -16, -28], [14, 34, 20], { stiff: 20, damp: 4.8 }),
      makeJoint('jaw_upper_right', [-randRange(rng, 18, 42), -randRange(rng, 8, 24), randRange(rng, 6, 18)], [0, 0, 0], [-190 * ex, -110, 80], [-52, -34, -20], [14, 16, 28], { stiff: 20, damp: 4.8 }),
      makeJoint('jaw_lower', [randRange(rng, 24, 52), randRange(rng, -10, 10), randRange(rng, -10, 10)], [0, 0, 0], [240 * ex, 0, 0], [-10, -18, -18], [62, 18, 18], { stiff: 19, damp: 4.5 })
    )
    const coilSign = rng() < 0.5 ? 1 : -1
    const segNames = ['seg_1', 'seg_2', 'seg_3', 'seg_4', 'seg_5', 'tail_tip']
    for (let si = 0; si < segNames.length; si++) {
      const segFade = 1 + si * 0.18
      joints.push(makeJoint(
        segNames[si],
        [randRange(rng, -18, 22), coilSign * randRange(rng, 12, 34) * (si % 2 === 0 ? 1 : 0.7), randRange(rng, -14, 14)],
        [0, 0, 0],
        [randRange(rng, -180, 180) * chaos * segFade, coilSign * randRange(rng, 120, 280) * chaos, randRange(rng, -140, 140) * segFade],
        [-42, -52, -38],
        [42, 52, 38],
        { stiff: 20 - si * 1.4, damp: 4.4, bounce: 1.2 + si * 0.12, inertia: 1.1 + si * 0.18 }
      ))
    }
    for (let li = 1; li <= 3; li++) {
      for (const side of ['left', 'right']) {
        const s = side === 'left' ? 1 : -1
        joints.push(makeJoint(
          `limb_${side}_${li}`,
          [randRange(rng, -35, 35), randRange(rng, -24, 24), s * randRange(rng, 20, 56)],
          [0, 0, 0],
          [randRange(rng, -300, 300) * chaos, randRange(rng, -220, 220), s * randRange(rng, 180, 380) * ex],
          [-68, -42, -72],
          [68, 42, 72],
          { stiff: 18, damp: 4.2, bounce: 1.45, inertia: 1.4 }
        ))
      }
    }
  } else if (archetype === 'angel') {
    joints.push(
      makeJoint('body', [randRange(rng, -14, 14), randRange(rng, -16, 16), randRange(rng, -14, 14)], [0, 0, 0], [randRange(rng, -120, 120) * chaos, 0, randRange(rng, -120, 120) * chaos], [-28, -28, -28], [28, 28, 28], { stiff: 24, damp: 5.5 }),
      makeJoint('upper_lid', [randRange(rng, 14, 28), 0, 0], [0, 0, 0], [160 * ex, 0, 0], [-10, -5, -5], [34, 5, 5], { stiff: 28, damp: 6.0 }),
      makeJoint('lower_lid', [-randRange(rng, 14, 26), 0, 0], [0, 0, 0], [-150 * ex, 0, 0], [-32, -5, -5], [10, 5, 5], { stiff: 28, damp: 6.0 }),
      makeJoint('left_wing', [randRange(rng, -28, 34), -randRange(rng, 26, 62), -randRange(rng, 24, 58)], [0, 0, 0], [randRange(rng, -260, 260) * chaos, -randRange(rng, 140, 360) * ex, -randRange(rng, 140, 340) * ex], [-65, -78, -78], [65, 42, 42], { stiff: 18, damp: 4.3, bounce: 1.45, inertia: 1.4 }),
      makeJoint('right_wing', [randRange(rng, -28, 34), randRange(rng, 26, 62), randRange(rng, 24, 58)], [0, 0, 0], [randRange(rng, -260, 260) * chaos, randRange(rng, 140, 360) * ex, randRange(rng, 140, 340) * ex], [-65, -42, -42], [65, 78, 78], { stiff: 18, damp: 4.3, bounce: 1.45, inertia: 1.4 }),
      makeJoint('tendril_left', [randRange(rng, -32, 42), randRange(rng, -24, 24), randRange(rng, 16, 48)], [0, 0, 0], [randRange(rng, -280, 280) * chaos, 0, randRange(rng, 120, 280)], [-58, -38, -20], [58, 38, 68], { stiff: 16, damp: 3.8, bounce: 1.5, inertia: 1.5 }),
      makeJoint('tendril_right', [randRange(rng, -32, 42), randRange(rng, -24, 24), -randRange(rng, 16, 48)], [0, 0, 0], [randRange(rng, -280, 280) * chaos, 0, -randRange(rng, 120, 280)], [-58, -38, -68], [58, 38, 20], { stiff: 16, damp: 3.8, bounce: 1.5, inertia: 1.5 }),
      makeJoint('tendril_back', [randRange(rng, 20, 56), randRange(rng, -28, 28), randRange(rng, -20, 20)], [0, 0, 0], [randRange(rng, 180, 340) * ex, randRange(rng, -200, 200), 0], [-45, -42, -32], [68, 42, 32], { stiff: 16, damp: 3.8, bounce: 1.5, inertia: 1.5 })
    )
  }

  return joints
}

export function computeEnvelopeLift(env, pitchDeg, rollDeg, airClearance = 0) {
  if (!env) return 0
  const px = pitchDeg * DEG_TO_RAD
  const rz = rollDeg * DEG_TO_RAD
  const cx = Math.cos(px)
  const sx = Math.sin(px)
  const cz = Math.cos(rz)
  const sz = Math.sin(rz)

  // Match matrix order: R = Ry * Rx(pitch) * Rz(roll)
  // Row 1 (world Y component of rotated local vector (lx, ly, lz)):
  // Rz rotates (lx, ly, lz) -> (lx*cz - ly*sz, lx*sz + ly*cz, lz)
  // Rx rotates that -> y' = (lx*sz + ly*cz)*cx - lz*sx
  const wyX = cx * sz
  const wyY = cx * cz
  const wyZ = -sx

  const minCornerY =
    -Math.abs(wyX) * env.halfX +
    Math.min(wyY * env.footOff, wyY * env.topOff) -
    Math.abs(wyZ) * env.halfZ

  const groundLift = -(env.comY + minCornerY)
  const clearanceFade = airClearance <= 0.08 ? 1.0 : Math.max(0, 1 - (airClearance - 0.08) / 0.65)
  return groundLift * clearanceFade
}

export function createRagdollState(entityId, options = null) {
  const archetype = getRagdollArchetype(entityId)
  if (archetype === 'none') return null

  const cause = normalizeDamageCause(options?.cause)
  const seed = (Number.isFinite(options?.seed) ? Math.floor(options.seed) : ((Math.random() * 65534) | 0) + 1) >>> 0
  const rng = createSeededRng(seed)
  const mobYaw = Number.isFinite(options?.yaw) ? options.yaw : 0

  const rawDir = Array.isArray(options?.dir) ? options.dir : [Math.sin(mobYaw), 0.15, Math.cos(mobYaw)]
  const rawMag = Math.hypot(rawDir[0] || 0, rawDir[1] || 0, rawDir[2] || 0)
  const hx = rawMag > 1e-4 ? rawDir[0] / rawMag : Math.sin(mobYaw)
  const hy = rawMag > 1e-4 ? rawDir[1] / rawMag : 0.15
  const hz = rawMag > 1e-4 ? rawDir[2] / rawMag : Math.cos(mobYaw)
  const power = clamp(Number.isFinite(options?.power) ? options.power : (rawMag > 0.25 ? rawMag : 1.0), 0.4, 3.0)

  // Entity forward in world: (+sin(yaw), +cos(yaw)), local +X (left) in world: (-cos(yaw), +sin(yaw))
  const fwdX = Math.sin(mobYaw)
  const fwdZ = Math.cos(mobYaw)
  const leftX = -fwdZ
  const leftZ = fwdX
  const fDot = clamp(hx * fwdX + hz * fwdZ, -1, 1)
  const leftDot = clamp(hx * leftX + hz * leftZ, -1, 1)

  const massScale =
    archetype === 'hollow_maw' ? 0.58 :
    archetype === 'surge' ? 0.82 :
    archetype === 'recluse' ? 1.25 :
    archetype === 'hound' ? 1.15 : 1.0

  // Compute initial linear launch impulse velocity
  let horizSpeed = 0
  let upVel = 0
  let tumblePitchVel = 0
  let tumbleRollVel = 0
  let tumbleYawVel = 0

  // Map horizontal hit dir into body pitch/roll torque
  // Moving backward (fDot < 0) -> rotateX(+) pitches top backward onto back!
  // Moving toward local -X (leftDot < 0) -> rotateZ(+) rolls toward right!
  let basePitchDir = -fDot
  let baseRollDir = -leftDot
  if (basePitchDir * basePitchDir + baseRollDir * baseRollDir < 0.0484) {
    const a = randRange(rng, 0, Math.PI * 2)
    basePitchDir = Math.cos(a)
    baseRollDir = Math.sin(a)
  } else {
    const bl = Math.hypot(basePitchDir, baseRollDir) || 1
    basePitchDir /= bl
    baseRollDir /= bl
  }

  if (cause === 'explosion') {
    horizSpeed = randRange(rng, 10.5, 15.8) * Math.min(1.6, 0.72 + power * 0.45) * massScale
    upVel = randRange(rng, 5.8, 9.4) * Math.min(1.45, 0.75 + power * 0.35) * massScale
    const spinMul = (rng() < 0.5 ? 1 : -1)
    tumblePitchVel = (basePitchDir * randRange(rng, 320, 560) + randRange(rng, -180, 180)) * massScale
    tumbleRollVel = (baseRollDir * randRange(rng, 260, 520) + spinMul * randRange(rng, 90, 260)) * massScale
    tumbleYawVel = (rng() < 0.5 ? 1 : -1) * randRange(rng, 220, 440) * massScale
  } else if (cause === 'bullet') {
    horizSpeed = randRange(rng, 7.2, 10.8) * Math.min(1.35, 0.8 + power * 0.25) * massScale
    upVel = randRange(rng, 2.7, 4.3) * massScale
    tumblePitchVel = (basePitchDir * randRange(rng, 260, 420) + randRange(rng, -65, 65)) * massScale
    tumbleRollVel = (baseRollDir * randRange(rng, 190, 340) + randRange(rng, -85, 85)) * massScale
    tumbleYawVel = (leftDot * 140 + (rng() < 0.5 ? 1 : -1) * randRange(rng, 85, 220)) * massScale
  } else if (cause === 'collapse') {
    horizSpeed = randRange(rng, 0.6, 1.8) * massScale
    upVel = archetype === 'angel' || archetype === 'recluse' ? randRange(rng, -0.5, 0.6) : randRange(rng, 0.6, 1.5)
    tumblePitchVel = basePitchDir * randRange(rng, 175, 270)
    tumbleRollVel = baseRollDir * randRange(rng, 150, 260)
    tumbleYawVel = (rng() < 0.5 ? 1 : -1) * randRange(rng, 45, 115)
  } else {
    // Melee / mob attack
    horizSpeed = randRange(rng, 3.1, 4.9) * massScale
    upVel = randRange(rng, 1.3, 2.3) * massScale
    tumblePitchVel = basePitchDir * randRange(rng, 195, 310) + randRange(rng, -40, 40)
    tumbleRollVel = baseRollDir * randRange(rng, 155, 265) + randRange(rng, -45, 45)
    tumbleYawVel = (leftDot * 80 + (rng() < 0.5 ? 1 : -1) * randRange(rng, 55, 130))
  }

  let startPitch = 0
  let startRoll = 0
  if (archetype === 'recluse' && Array.isArray(options?.climbNormal)) {
    const cnx = Number(options.climbNormal[0]) || 0
    const cny = Number(options.climbNormal[1]) || 0
    const cnz = Number(options.climbNormal[2]) || 0
    if (cny < -0.5) {
      startRoll = 174 + randRange(rng, -10, 10)
      upVel = Math.min(upVel, 0.8)
    } else if (Math.abs(cnx) > 0.5 || Math.abs(cnz) > 0.5) {
      const nForward = cnx * fwdX + cnz * fwdZ
      const nLeft = cnx * leftX + cnz * leftZ
      startPitch = -nForward * 78
      startRoll = -nLeft * 78
    }
  }

  const hLen = Math.hypot(hx, hz)
  const nhx = hLen > 1e-4 ? hx / hLen : fwdX
  const nhz = hLen > 1e-4 ? hz / hLen : fwdZ

  const env = ARCHETYPE_ENVELOPES[archetype]
  const bounceRestitution = cause === 'explosion' ? 0.36 : cause === 'bullet' ? 0.25 : 0.14
  const floorRestitution = cause === 'explosion' ? 0.32 : cause === 'bullet' ? 0.22 : 0.12

  return {
    archetype,
    cause,
    seed,
    comY: env.comY,
    lift: 0,
    pitchDeg: startPitch,
    rollDeg: startRoll,
    yawDeg: 0,
    pitchVel: tumblePitchVel,
    rollVel: tumbleRollVel,
    yawVel: tumbleYawVel,
    launchVel: [nhx * horizSpeed, upVel + Math.max(0, hy * 1.4), nhz * horizSpeed],
    wallBounce: bounceRestitution,
    floorBounce: floorRestitution,
    dragAir: cause === 'explosion' ? 0.95 : cause === 'bullet' ? 1.4 : 2.8,
    dragGround: cause === 'explosion' ? 4.8 : cause === 'bullet' ? 5.8 : 8.5,
    airClearance: 0,
    impactBounces: 0,
    joints: buildJointsForArchetype(archetype, cause, rng, power, fDot, leftDot),
  }
}

export function injectRagdollImpactImpulse(ragdoll, strength = 1.0, seedBias = 0) {
  if (!ragdoll || !Array.isArray(ragdoll.joints)) return
  const s = clamp(strength, 0.15, 2.5)
  const r = createSeededRng(((ragdoll.seed || 1) + Math.floor(seedBias * 997)) >>> 0)
  for (let i = 0; i < ragdoll.joints.length; i++) {
    const j = ragdoll.joints[i]
    const b = (j.bounce ?? 1.0) * s
    j.vel[0] += randRange(r, -170, 170) * b
    j.vel[1] += randRange(r, -120, 120) * b
    j.vel[2] += randRange(r, -170, 170) * b
  }
  ragdoll.pitchVel += randRange(r, -85, 85) * s
  ragdoll.rollVel += randRange(r, -85, 85) * s
  ragdoll.yawVel += randRange(r, -55, 55) * s
}

export function stepRagdollState(ragdoll, dt, { onGround = false, velocity = null, airClearance = 0 } = {}) {
  if (!ragdoll || dt <= 0) return
  const subDt = Math.min(0.04, dt)
  ragdoll.airClearance = airClearance

  const speed = velocity ? Math.hypot(velocity[0], velocity[1], velocity[2]) : 0
  const env = ARCHETYPE_ENVELOPES[ragdoll.archetype]

  // Body orientation integration
  if (!onGround || Math.abs(velocity?.[1] || 0) > 1.3) {
    // Airborne: mostly conserved rotational momentum with gentle gravity topple
    const airDrag = Math.exp(-0.85 * subDt)
    ragdoll.pitchVel *= airDrag
    ragdoll.rollVel *= airDrag
    ragdoll.yawVel *= Math.exp(-1.15 * subDt)
  } else {
    // Grounded: topple smoothly onto nearest horizontal lying face and settle with friction
    const wPitch = wrapDeg(ragdoll.pitchDeg)
    const wRoll = wrapDeg(ragdoll.rollDeg)
    // Pick dominant horizontal collapse axis (either forward/back pitch OR side/back roll)
    const usePitchDominant = Math.abs(wPitch) >= Math.abs(wRoll) * 0.92
    if (usePitchDominant) {
      const targetPitch = nearestFlatAngle(ragdoll.pitchDeg)
      const pErr = targetPitch - ragdoll.pitchDeg
      ragdoll.pitchVel += (pErr * 34 - ragdoll.pitchVel * 7.2) * subDt
      ragdoll.rollVel *= Math.exp(-6.5 * subDt)
      // Gently align slight roll offset so ribs don't float awkwardly
      const rErr = clamp(wRoll, -24, 24) - ragdoll.rollDeg
      if (Math.abs(wRoll) > 120) {
        const flipErr = (wRoll > 0 ? 180 : -180) - ragdoll.rollDeg
        ragdoll.rollVel += (flipErr * 28 - ragdoll.rollVel * 7.5) * subDt
      } else if (Math.abs(wRoll) > 30) {
        ragdoll.rollVel += (-wRoll * 18 - ragdoll.rollVel * 6.5) * subDt
      }
      void rErr
    } else {
      const targetRoll = nearestFlatAngle(ragdoll.rollDeg)
      const rErr = targetRoll - ragdoll.rollDeg
      ragdoll.rollVel += (rErr * 34 - ragdoll.rollVel * 7.2) * subDt
      if (Math.abs(wPitch) > 30) {
        ragdoll.pitchVel += (-wPitch * 18 - ragdoll.pitchVel * 6.5) * subDt
      } else {
        ragdoll.pitchVel *= Math.exp(-6.5 * subDt)
      }
    }
    ragdoll.yawVel *= Math.exp(-7.5 * subDt)
  }

  ragdoll.pitchDeg += ragdoll.pitchVel * subDt
  ragdoll.rollDeg += ragdoll.rollVel * subDt
  ragdoll.yawDeg += ragdoll.yawVel * subDt

  if (env) {
    const targetLift = computeEnvelopeLift(env, ragdoll.pitchDeg, ragdoll.rollDeg, airClearance)
    ragdoll.lift += (targetLift - ragdoll.lift) * Math.min(1, 24 * subDt)
  }

  // Articulated limb spring-damper solver
  const joints = ragdoll.joints
  const airStiffScale = onGround ? 1.0 : 0.16
  const dampScale = onGround ? 1.0 : 0.42
  const aeroFlail = (!onGround && speed > 2.0) ? Math.min(1.6, speed * 0.14) : 0

  for (let i = 0; i < joints.length; i++) {
    const j = joints[i]
    const k = j.stiff * airStiffScale
    const d = j.damp * dampScale
    for (let ax = 0; ax < 3; ax++) {
      let acc = (j.rest[ax] - j.ang[ax]) * k - j.vel[ax] * d
      if (aeroFlail > 0) {
        // Centripetal/aerodynamic flutter from body tumble + speed
        const spinKick = ax === 0 ? ragdoll.pitchVel : ax === 1 ? ragdoll.yawVel : ragdoll.rollVel
        acc -= spinKick * 0.22 * j.inertia * aeroFlail
      }
      j.vel[ax] += acc * subDt
      j.ang[ax] += j.vel[ax] * subDt
      if (j.ang[ax] < j.min[ax]) {
        j.ang[ax] = j.min[ax]
        if (j.vel[ax] < 0) j.vel[ax] *= -0.25
      } else if (j.ang[ax] > j.max[ax]) {
        j.ang[ax] = j.max[ax]
        if (j.vel[ax] > 0) j.vel[ax] *= -0.25
      }
    }
  }
}

const _savedBoneRotBuf = []

export function applyRagdollBoneOffsets(rig, ragdoll) {
  _savedBoneRotBuf.length = 0
  if (!rig?.bonesByName || !ragdoll?.joints) return _savedBoneRotBuf
  const joints = ragdoll.joints
  for (let i = 0; i < joints.length; i++) {
    const j = joints[i]
    const bone = rig.bonesByName.get(j.name)
    if (!bone) continue
    const r = bone.rotation
    _savedBoneRotBuf.push(bone, r[0], r[1], r[2])
    r[0] += j.ang[0]
    r[1] += j.ang[1]
    r[2] += j.ang[2]
  }
  return _savedBoneRotBuf
}

export function restoreRagdollBoneOffsets(savedBuf = _savedBoneRotBuf) {
  if (!Array.isArray(savedBuf) || savedBuf.length === 0) return
  for (let i = 0; i < savedBuf.length; i += 4) {
    const bone = savedBuf[i]
    const r = bone.rotation
    r[0] = savedBuf[i + 1]
    r[1] = savedBuf[i + 2]
    r[2] = savedBuf[i + 3]
  }
  savedBuf.length = 0
}
