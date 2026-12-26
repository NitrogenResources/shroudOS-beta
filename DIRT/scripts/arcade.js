export const CRT_W = 240
export const CRT_H = 180

export const ARCADE_GAMES = [
  {
    id: 'astro_blitz',
    title: 'ASTRO BLITZ',
    tagline: 'DEFEND SECTOR // WAVE SHOOTER',
    controls: 'MOVE: A/D OR ARROWS   FIRE: SPACE',
    defaultHighScores: [
      { initials: 'REX', score: 2850 },
      { initials: 'KAI', score: 2200 },
      { initials: 'NEO', score: 1650 },
      { initials: 'VOX', score: 1150 },
      { initials: 'ACE', score: 750 },
    ],
  },
  {
    id: 'brick_smash',
    title: 'BRICK SMASH',
    tagline: 'NEON PADDLE // BREAKER CRT',
    controls: 'MOVE: A/D OR ARROWS   LAUNCH: SPACE',
    defaultHighScores: [
      { initials: 'NEO', score: 3600 },
      { initials: 'KAI', score: 2800 },
      { initials: 'ZED', score: 2100 },
      { initials: 'BIT', score: 1450 },
      { initials: 'ACE', score: 900 },
    ],
  },
  {
    id: 'neon_viper',
    title: 'NEON VIPER',
    tagline: 'GRID SERPENT // DATA HARVEST',
    controls: 'STEER: WASD OR ARROWS   BOOST: SPACE',
    defaultHighScores: [
      { initials: 'KAI', score: 1250 },
      { initials: 'VOX', score: 950 },
      { initials: 'REX', score: 700 },
      { initials: 'SYS', score: 500 },
      { initials: 'ACE', score: 325 },
    ],
  },
  {
    id: 'bit_chomp',
    title: 'BIT CHOMP',
    tagline: 'MAZE RUNNER // PHANTOM DODGE',
    controls: 'STEER: WASD OR ARROWS   START: SPACE',
    defaultHighScores: [
      { initials: 'VOX', score: 2800 },
      { initials: 'REX', score: 2150 },
      { initials: 'NEO', score: 1600 },
      { initials: 'ZED', score: 1100 },
      { initials: 'ACE', score: 700 },
    ],
  },
]

export const ARCADE_GAME_BY_ID = new Map(ARCADE_GAMES.map((g) => [g.id, g]))

export function sanitizeInitials(raw) {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3)
  return cleaned.padEnd(3, 'A')
}

export function createDefaultArcadeHighScores() {
  const out = {}
  for (const game of ARCADE_GAMES) {
    out[game.id] = game.defaultHighScores.map((e) => ({
      initials: sanitizeInitials(e.initials),
      score: Math.max(0, Math.floor(Number(e.score) || 0)),
    }))
  }
  return out
}

export function normalizeArcadeHighScores(raw) {
  const out = createDefaultArcadeHighScores()
  if (!raw || typeof raw !== 'object') return out
  for (const game of ARCADE_GAMES) {
    const incoming = raw[game.id]
    if (!Array.isArray(incoming) || incoming.length === 0) continue
    const merged = []
    for (const entry of incoming) {
      if (!entry || typeof entry !== 'object') continue
      const score = Math.max(0, Math.floor(Number(entry.score) || 0))
      if (score <= 0) continue
      merged.push({
        initials: sanitizeInitials(entry.initials || 'AAA'),
        score,
      })
    }
    if (merged.length > 0) {
      // Ensure defaults aren't accidentally wiped below 5 entries
      const combined = [...merged]
      for (const defEntry of game.defaultHighScores) {
        if (combined.length < 5) {
          combined.push({ initials: defEntry.initials, score: defEntry.score })
        }
      }
      combined.sort((a, b) => b.score - a.score)
      out[game.id] = combined.slice(0, 5)
    }
  }
  return out
}

// 19 x 15 Pac-Maze layout ('#' wall, '.' dot, 'o' power pellet, ' ' empty, 'P' player start, 'G' ghost start)
const BIT_CHOMP_MAP = [
  '###################',
  '#o.......#.......o#',
  '#.##.###.#.###.##.#',
  '#.................#',
  '#.##.#.#####.#.##.#',
  '#....#...#...#....#',
  '####.### # ###.####',
  '#   .G   G   .    #',
  '####.#.#####.#.####',
  '#....#.......#....#',
  '#.##.#.#####.#.##.#',
  '#..o.....P.....o..#',
  '#.##.###.#.###.##.#',
  '#........#........#',
  '###################',
]

function buildAstroWave(wave) {
  const aliens = []
  const rows = 3
  const cols = 8
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      aliens.push({
        x: 34 + c * 22,
        y: 26 + r * 16,
        row: r,
        alive: true,
        points: (rows - r) * 15,
      })
    }
  }
  const shields = [44, 114, 184].map((sx) => ({ x: sx, y: 138, hp: 4 }))
  return {
    playerX: 112,
    playerW: 16,
    shots: [],
    enemyShots: [],
    aliens,
    shields,
    dir: 1,
    stepTimer: 0,
    enemyFireTimer: Math.max(0.55, 1.3 - wave * 0.08),
    shootCooldown: 0,
    ufo: null,
    ufoTimer: 9.0,
    invulnTimer: 0,
  }
}

function buildBrickLevel() {
  const bricks = []
  const rows = 5
  const cols = 10
  const rowColors = [
    [0.98, 0.34, 0.56],
    [0.98, 0.68, 0.22],
    [0.26, 0.96, 0.44],
    [0.24, 0.88, 0.94],
    [0.52, 0.96, 0.32],
  ]
  const rowPoints = [50, 40, 30, 20, 15]
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      bricks.push({
        x: 12 + c * 22,
        y: 24 + r * 11,
        w: 19,
        h: 8,
        alive: true,
        color: rowColors[r],
        points: rowPoints[r],
      })
    }
  }
  return {
    paddleX: 98,
    paddleW: 44,
    ballX: 120,
    ballY: 152,
    ballVX: 84,
    ballVY: -102,
    launched: false,
    bricks,
    combo: 0,
  }
}

function buildSnakeState() {
  const cols = 24
  const rows = 15
  const snake = [
    { x: 12, y: 8 },
    { x: 11, y: 8 },
    { x: 10, y: 8 },
    { x: 9, y: 8 },
  ]
  const spawnFood = (blocked) => {
    for (let tries = 0; tries < 200; tries++) {
      const fx = Math.floor(Math.random() * cols)
      const fy = Math.floor(Math.random() * rows)
      if (!blocked.some((s) => s.x === fx && s.y === fy)) return { x: fx, y: fy }
    }
    return { x: 4, y: 4 }
  }
  return {
    cols,
    rows,
    snake,
    dir: { x: 1, y: 0 },
    nextDir: { x: 1, y: 0 },
    food: spawnFood(snake),
    bonusFood: null,
    bonusTimer: 0,
    eatenCount: 0,
    moveTimer: 0,
  }
}

function buildBitChompState(keepMaze = null) {
  let maze = keepMaze
  if (!maze) {
    maze = BIT_CHOMP_MAP.map((row) => row.split(''))
  }
  let px = 9
  let py = 11
  const ghosts = []
  const cols = BIT_CHOMP_MAP[0].length
  const rows = BIT_CHOMP_MAP.length
  let dotsRemaining = 0
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const ch = BIT_CHOMP_MAP[y][x]
      if (ch === 'P') {
        px = x
        py = y
      } else if (ch === 'G') {
        ghosts.push({
          x,
          y,
          homeX: x,
          homeY: y,
          dx: ghosts.length === 0 ? -1 : 1,
          dy: 0,
          color: ghosts.length === 0 ? [0.98, 0.30, 0.36] : [0.24, 0.92, 0.96],
          stepTimer: 0,
        })
      }
      if (maze[y][x] === '.' || maze[y][x] === 'o') dotsRemaining++
    }
  }
  return {
    cols,
    rows,
    maze,
    dotsRemaining,
    pac: { x: px, y: py, dx: 0, dy: 0, wantDx: 0, wantDy: 0, stepTimer: 0, mouth: 0 },
    ghosts,
    frightTimer: 0,
    invulnTimer: 0,
  }
}

export function createArcadeSession(bx, by, bz, defaultGameIdx = 0) {
  const safeIdx = ((Math.floor(defaultGameIdx) % ARCADE_GAMES.length) + ARCADE_GAMES.length) % ARCADE_GAMES.length
  const game = ARCADE_GAMES[safeIdx]
  return {
    x: bx,
    y: by,
    z: bz,
    gameIndex: safeIdx,
    gameId: game.id,
    phase: 'attract', // 'attract' | 'playing' | 'initials' | 'gameover'
    score: 0,
    lives: 3,
    wave: 1,
    clock: 0,
    initials: 'AAA',
    initialsPos: 0,
    lastSubmittedRank: -1,
    lastWasNewTop: false,
    state: buildGameState(game.id, 1),
  }
}

function buildGameState(gameId, wave = 1) {
  if (gameId === 'brick_smash') return buildBrickLevel()
  if (gameId === 'neon_viper') return buildSnakeState()
  if (gameId === 'bit_chomp') return buildBitChompState()
  return buildAstroWave(wave)
}

export function switchArcadeGame(session, gameIndex) {
  if (!session) return
  const safeIdx = ((Math.floor(gameIndex) % ARCADE_GAMES.length) + ARCADE_GAMES.length) % ARCADE_GAMES.length
  const game = ARCADE_GAMES[safeIdx]
  session.gameIndex = safeIdx
  session.gameId = game.id
  session.phase = 'attract'
  session.score = 0
  session.lives = 3
  session.wave = 1
  session.lastSubmittedRank = -1
  session.lastWasNewTop = false
  session.state = buildGameState(game.id, 1)
}

export function startArcadeRound(session) {
  if (!session) return
  session.phase = 'playing'
  session.score = 0
  session.lives = 3
  session.wave = 1
  session.lastSubmittedRank = -1
  session.lastWasNewTop = false
  session.state = buildGameState(session.gameId, 1)
}

function finishArcadeGame(session, onSound, onGameOver) {
  if (!session || session.phase !== 'playing') return
  onSound?.('arcade_gameover')
  const qualifies = typeof onGameOver === 'function' ? Boolean(onGameOver(session.gameId, session.score)) : false
  if (qualifies && session.score > 0) {
    session.phase = 'initials'
    session.initialsPos = 0
  } else {
    session.phase = 'gameover'
  }
}

export function stepArcadeSession(session, dt, input, callbacks = {}) {
  if (!session) return
  const clampedDt = Math.min(0.05, Math.max(0, dt || 0))
  session.clock += clampedDt
  if (session.phase !== 'playing') return

  const { onSound, onGameOver } = callbacks
  const left = Boolean(input?.left)
  const right = Boolean(input?.right)
  const up = Boolean(input?.up)
  const down = Boolean(input?.down)
  const action = Boolean(input?.action)
  const st = session.state

  if (session.gameId === 'astro_blitz') {
    const moveDir = (right ? 1 : 0) - (left ? 1 : 0)
    st.playerX = Math.max(12, Math.min(CRT_W - 12 - st.playerW, st.playerX + moveDir * 124 * clampedDt))
    if (st.shootCooldown > 0) st.shootCooldown = Math.max(0, st.shootCooldown - clampedDt)
    if (st.invulnTimer > 0) st.invulnTimer = Math.max(0, st.invulnTimer - clampedDt)

    if (action && st.shootCooldown <= 0 && st.shots.length < 2) {
      st.shots.push({ x: st.playerX + st.playerW * 0.5, y: 158 })
      st.shootCooldown = 0.24
      onSound?.('arcade_shoot')
    }

    // UFO bonus craft
    if (!st.ufo) {
      st.ufoTimer -= clampedDt
      if (st.ufoTimer <= 0) {
        const fromLeft = Math.random() < 0.5
        st.ufo = { x: fromLeft ? -16 : CRT_W + 4, y: 12, vx: fromLeft ? 58 : -58 }
        st.ufoTimer = 11 + Math.random() * 6
      }
    } else {
      st.ufo.x += st.ufo.vx * clampedDt
      if (st.ufo.x < -24 || st.ufo.x > CRT_W + 24) st.ufo = null
    }

    // Move player laser shots
    for (let i = st.shots.length - 1; i >= 0; i--) {
      const s = st.shots[i]
      s.y -= 215 * clampedDt
      if (s.y < 6) {
        st.shots.splice(i, 1)
        continue
      }
      if (st.ufo && s.x >= st.ufo.x && s.x <= st.ufo.x + 16 && s.y >= st.ufo.y && s.y <= st.ufo.y + 8) {
        session.score += 150
        st.ufo = null
        st.shots.splice(i, 1)
        onSound?.('arcade_score')
        continue
      }
      let hit = false
      for (const sh of st.shields) {
        if (sh.hp > 0 && s.x >= sh.x && s.x <= sh.x + 22 && s.y >= sh.y && s.y <= sh.y + 8) {
          sh.hp--
          hit = true
          break
        }
      }
      if (hit) {
        st.shots.splice(i, 1)
        continue
      }
      for (const al of st.aliens) {
        if (!al.alive) continue
        if (s.x >= al.x - 1 && s.x <= al.x + 13 && s.y >= al.y && s.y <= al.y + 9) {
          al.alive = false
          session.score += al.points
          hit = true
          onSound?.('arcade_hit')
          break
        }
      }
      if (hit) st.shots.splice(i, 1)
    }

    const aliveAliens = st.aliens.filter((a) => a.alive)
    if (aliveAliens.length === 0) {
      session.wave++
      session.score += 100
      onSound?.('arcade_score')
      session.state = buildAstroWave(session.wave)
      return
    }

    // Alien formation march
    const stepPeriod = Math.max(0.08, (0.44 - session.wave * 0.03) * (0.28 + 0.72 * (aliveAliens.length / st.aliens.length)))
    st.stepTimer += clampedDt
    if (st.stepTimer >= stepPeriod) {
      st.stepTimer = 0
      let hitEdge = false
      for (const al of aliveAliens) {
        const nx = al.x + st.dir * 5
        if (nx <= 10 || nx + 12 >= CRT_W - 10) {
          hitEdge = true
          break
        }
      }
      if (hitEdge) {
        st.dir *= -1
        for (const al of aliveAliens) {
          al.y += 7
          if (al.y + 9 >= 156) {
            finishArcadeGame(session, onSound, onGameOver)
            return
          }
        }
      } else {
        for (const al of aliveAliens) al.x += st.dir * 5
      }
    }

    // Enemy shooting
    st.enemyFireTimer -= clampedDt
    if (st.enemyFireTimer <= 0) {
      st.enemyFireTimer = Math.max(0.42, 1.25 - session.wave * 0.09)
      const shooter = aliveAliens[Math.floor(Math.random() * aliveAliens.length)]
      st.enemyShots.push({ x: shooter.x + 6, y: shooter.y + 9 })
    }

    for (let i = st.enemyShots.length - 1; i >= 0; i--) {
      const es = st.enemyShots[i]
      es.y += (112 + session.wave * 8) * clampedDt
      if (es.y > CRT_H) {
        st.enemyShots.splice(i, 1)
        continue
      }
      let absorbed = false
      for (const sh of st.shields) {
        if (sh.hp > 0 && es.x >= sh.x && es.x <= sh.x + 22 && es.y >= sh.y && es.y <= sh.y + 8) {
          sh.hp--
          absorbed = true
          break
        }
      }
      if (absorbed) {
        st.enemyShots.splice(i, 1)
        onSound?.('arcade_hit')
        continue
      }
      if (st.invulnTimer <= 0 && es.x >= st.playerX && es.x <= st.playerX + st.playerW && es.y >= 158 && es.y <= 168) {
        st.enemyShots.splice(i, 1)
        session.lives--
        st.invulnTimer = 1.2
        onSound?.('arcade_hit')
        if (session.lives <= 0) {
          finishArcadeGame(session, onSound, onGameOver)
          return
        }
      }
    }
    return
  }

  if (session.gameId === 'brick_smash') {
    const moveDir = (right ? 1 : 0) - (left ? 1 : 0)
    st.paddleX = Math.max(8, Math.min(CRT_W - 8 - st.paddleW, st.paddleX + moveDir * 145 * clampedDt))
    if (!st.launched) {
      st.ballX = st.paddleX + st.paddleW * 0.5
      st.ballY = 154
      if (action) {
        st.launched = true
        st.ballVX = (moveDir !== 0 ? moveDir : (Math.random() < 0.5 ? -1 : 1)) * 86
        st.ballVY = -(106 + session.wave * 6)
        onSound?.('arcade_shoot')
      }
      return
    }

    const prevY = st.ballY
    st.ballX += st.ballVX * clampedDt
    st.ballY += st.ballVY * clampedDt

    if (st.ballX <= 6) {
      st.ballX = 6
      st.ballVX = Math.abs(st.ballVX)
      onSound?.('arcade_bleep')
    } else if (st.ballX >= CRT_W - 6) {
      st.ballX = CRT_W - 6
      st.ballVX = -Math.abs(st.ballVX)
      onSound?.('arcade_bleep')
    }
    if (st.ballY <= 16) {
      st.ballY = 16
      st.ballVY = Math.abs(st.ballVY)
      onSound?.('arcade_bleep')
    }

    // Paddle bounce
    if (st.ballVY > 0 && prevY <= 160 && st.ballY >= 158 && st.ballY <= 167 && st.ballX >= st.paddleX - 3 && st.ballX <= st.paddleX + st.paddleW + 3) {
      const rel = ((st.ballX - (st.paddleX + st.paddleW * 0.5)) / (st.paddleW * 0.5))
      const speed = Math.min(185, Math.hypot(st.ballVX, st.ballVY) + 2.5)
      const angle = rel * 1.1
      st.ballVX = Math.sin(angle) * speed
      st.ballVY = -Math.max(58, Math.cos(angle) * speed)
      st.ballY = 157
      st.combo = 0
      onSound?.('arcade_bleep')
    }

    // Brick collision
    for (const br of st.bricks) {
      if (!br.alive) continue
      if (st.ballX >= br.x - 3 && st.ballX <= br.x + br.w + 3 && st.ballY >= br.y - 3 && st.ballY <= br.y + br.h + 3) {
        br.alive = false
        st.combo++
        session.score += br.points + Math.min(25, (st.combo - 1) * 5)
        const overlapX = Math.min(Math.abs(st.ballX - br.x), Math.abs(st.ballX - (br.x + br.w)))
        const overlapY = Math.min(Math.abs(st.ballY - br.y), Math.abs(st.ballY - (br.y + br.h)))
        if (overlapX < overlapY) st.ballVX *= -1
        else st.ballVY *= -1
        onSound?.('arcade_hit')
        break
      }
    }

    if (st.bricks.every((b) => !b.alive)) {
      session.wave++
      session.score += 120
      onSound?.('arcade_score')
      session.state = buildBrickLevel()
      return
    }

    if (st.ballY > CRT_H + 4) {
      session.lives--
      onSound?.('arcade_hit')
      if (session.lives <= 0) {
        finishArcadeGame(session, onSound, onGameOver)
      } else {
        st.launched = false
      }
    }
    return
  }

  if (session.gameId === 'neon_viper') {
    if (up && st.dir.y !== 1) st.nextDir = { x: 0, y: -1 }
    else if (down && st.dir.y !== -1) st.nextDir = { x: 0, y: 1 }
    else if (left && st.dir.x !== 1) st.nextDir = { x: -1, y: 0 }
    else if (right && st.dir.x !== -1) st.nextDir = { x: 1, y: 0 }

    if (st.bonusFood) {
      st.bonusTimer -= clampedDt
      if (st.bonusTimer <= 0) st.bonusFood = null
    }

    const basePeriod = Math.max(0.068, 0.135 - Math.min(0.055, session.score * 0.00012))
    const tickPeriod = action ? basePeriod * 0.62 : basePeriod
    st.moveTimer += clampedDt
    if (st.moveTimer < tickPeriod) return
    st.moveTimer = 0
    st.dir = { ...st.nextDir }

    const head = st.snake[0]
    const nx = head.x + st.dir.x
    const ny = head.y + st.dir.y
    const hitWall = nx < 0 || nx >= st.cols || ny < 0 || ny >= st.rows
    const hitSelf = st.snake.some((seg, idx) => idx < st.snake.length - 1 && seg.x === nx && seg.y === ny)

    if (hitWall || hitSelf) {
      session.lives--
      onSound?.('arcade_hit')
      if (session.lives <= 0) {
        finishArcadeGame(session, onSound, onGameOver)
        return
      }
      const resetState = buildSnakeState()
      session.state = resetState
      return
    }

    const ateNormal = st.food && nx === st.food.x && ny === st.food.y
    const ateBonus = st.bonusFood && nx === st.bonusFood.x && ny === st.bonusFood.y
    st.snake.unshift({ x: nx, y: ny })
    if (!ateNormal && !ateBonus) {
      st.snake.pop()
    } else {
      if (ateNormal) {
        session.score += 25
        st.eatenCount++
        onSound?.('arcade_score')
        for (let tries = 0; tries < 200; tries++) {
          const fx = Math.floor(Math.random() * st.cols)
          const fy = Math.floor(Math.random() * st.rows)
          if (!st.snake.some((s) => s.x === fx && s.y === fy)) {
            st.food = { x: fx, y: fy }
            break
          }
        }
        if (st.eatenCount % 4 === 0 && !st.bonusFood) {
          for (let tries = 0; tries < 100; tries++) {
            const bx = Math.floor(Math.random() * st.cols)
            const by = Math.floor(Math.random() * st.rows)
            if (!st.snake.some((s) => s.x === bx && s.y === by) && (bx !== st.food.x || by !== st.food.y)) {
              st.bonusFood = { x: bx, y: by }
              st.bonusTimer = 6.5
              break
            }
          }
        }
      }
      if (ateBonus) {
        session.score += 75
        st.bonusFood = null
        onSound?.('arcade_score')
      }
    }
    return
  }

  if (session.gameId === 'bit_chomp') {
    const pac = st.pac
    if (up) { pac.wantDx = 0; pac.wantDy = -1 }
    else if (down) { pac.wantDx = 0; pac.wantDy = 1 }
    else if (left) { pac.wantDx = -1; pac.wantDy = 0 }
    else if (right) { pac.wantDx = 1; pac.wantDy = 0 }

    const canWalk = (tx, ty) => {
      if (ty < 0 || ty >= st.rows || tx < 0 || tx >= st.cols) return false
      return st.maze[ty][tx] !== '#'
    }

    if (st.frightTimer > 0) st.frightTimer = Math.max(0, st.frightTimer - clampedDt)
    if (st.invulnTimer > 0) st.invulnTimer = Math.max(0, st.invulnTimer - clampedDt)

    pac.mouth += clampedDt * 11
    pac.stepTimer += clampedDt
    const pacPeriod = 0.14
    if (pac.stepTimer >= pacPeriod) {
      pac.stepTimer = 0
      if ((pac.wantDx !== 0 || pac.wantDy !== 0) && canWalk(pac.x + pac.wantDx, pac.y + pac.wantDy)) {
        pac.dx = pac.wantDx
        pac.dy = pac.wantDy
      }
      if ((pac.dx !== 0 || pac.dy !== 0) && canWalk(pac.x + pac.dx, pac.y + pac.dy)) {
        pac.x += pac.dx
        pac.y += pac.dy
        const cell = st.maze[pac.y][pac.x]
        if (cell === '.' || cell === 'o') {
          st.maze[pac.y][pac.x] = ' '
          st.dotsRemaining--
          if (cell === 'o') {
            session.score += 50
            st.frightTimer = 6.5
            onSound?.('arcade_score')
          } else {
            session.score += 10
            onSound?.('arcade_bleep')
          }
          if (st.dotsRemaining <= 0) {
            session.wave++
            session.score += 150
            onSound?.('arcade_score')
            session.state = buildBitChompState(null)
            return
          }
        }
      }
    }

    const ghostPeriod = Math.max(0.14, (st.frightTimer > 0 ? 0.25 : 0.18 - session.wave * 0.01))
    for (let gi = 0; gi < st.ghosts.length; gi++) {
      const g = st.ghosts[gi]
      g.stepTimer += clampedDt
      if (g.stepTimer >= ghostPeriod) {
        g.stepTimer = 0
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]]
        const options = dirs.filter(([dx, dy]) => canWalk(g.x + dx, g.y + dy) && !(dx === -g.dx && dy === -g.dy))
        const candidates = options.length > 0 ? options : dirs.filter(([dx, dy]) => canWalk(g.x + dx, g.y + dy))
        if (candidates.length > 0) {
          let chosen = candidates[Math.floor(Math.random() * candidates.length)]
          if (st.frightTimer <= 0 && Math.random() < (gi === 0 ? 0.72 : 0.50)) {
            let bestD = Infinity
            for (const cand of candidates) {
              const dist = Math.hypot(g.x + cand[0] - pac.x, g.y + cand[1] - pac.y)
              if (dist < bestD) {
                bestD = dist
                chosen = cand
              }
            }
          } else if (st.frightTimer > 0 && Math.random() < 0.7) {
            let bestD = -1
            for (const cand of candidates) {
              const dist = Math.hypot(g.x + cand[0] - pac.x, g.y + cand[1] - pac.y)
              if (dist > bestD) {
                bestD = dist
                chosen = cand
              }
            }
          }
          g.dx = chosen[0]
          g.dy = chosen[1]
          g.x += g.dx
          g.y += g.dy
        }
      }

      if (g.x === pac.x && g.y === pac.y) {
        if (st.frightTimer > 0) {
          session.score += 120
          g.x = g.homeX
          g.y = g.homeY
          onSound?.('arcade_score')
        } else if (st.invulnTimer <= 0) {
          session.lives--
          onSound?.('arcade_hit')
          if (session.lives <= 0) {
            finishArcadeGame(session, onSound, onGameOver)
            return
          }
          pac.x = 9
          pac.y = 11
          pac.dx = 0
          pac.dy = 0
          st.invulnTimer = 1.6
          for (const rg of st.ghosts) {
            rg.x = rg.homeX
            rg.y = rg.homeY
          }
          return
        }
      }
    }
  }
}
