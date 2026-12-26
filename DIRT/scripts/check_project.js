import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const lintMode = process.argv.includes('--lint')

function collectFiles(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'saves' || entry.name === 'logs') continue
      collectFiles(full, ext, out)
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      out.push(full)
    }
  }
  return out
}

const jsFiles = [path.join(ROOT, 'index.js'), ...collectFiles(path.join(ROOT, 'scripts'), '.js')]
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
}

let errors = 0
function fail(msg) {
  console.error(`[LINT] ${msg}`)
  errors++
}

if (lintMode) {
  const jsonDirs = [
    path.join(ROOT, 'data'),
    path.join(ROOT, 'recipes'),
    path.join(ROOT, 'assets', 'models'),
    path.join(ROOT, 'assets', 'animations'),
    path.join(ROOT, 'mods'),
  ]
  let jsonCount = 0
  for (const dir of jsonDirs) {
    for (const file of collectFiles(dir, '.json')) {
      const rel = path.relative(ROOT, file)
      const raw = fs.readFileSync(file, 'utf8')
      let parsed = null
      try {
        parsed = JSON.parse(raw)
        jsonCount++
      } catch (err) {
        fail(`Invalid JSON in ${rel}: ${err.message}`)
        continue
      }

      if (raw.includes('minecraft:')) {
        fail(`Forbidden legacy "minecraft:" namespace in ${rel}`)
      }
      if (raw.includes('VOXEL_OS') || raw.includes('ASYNC-VOXEL')) {
        fail(`Legacy brand string found in ${rel} (use shroudOS / Velum)`)
      }

      if (rel.endsWith('.geo.json')) {
        const hasVelum = Array.isArray(parsed?.['velum:geometry'])
        const hasLegacyGeo = parsed && typeof parsed === 'object' && Object.keys(parsed).some((k) => k.startsWith('geometry.'))
        if (!hasVelum && !hasLegacyGeo) {
          fail(`Geometry file ${rel} missing "velum:geometry" array`)
        }
      }

      if (rel.startsWith(path.join('data', 'blocks') + path.sep) && parsed && typeof parsed === 'object') {
        if (parsed.minToolTier !== undefined && (typeof parsed.minToolTier !== 'number' || parsed.minToolTier < 0)) {
          fail(`Block ${rel} has invalid minToolTier: ${parsed.minToolTier}`)
        }
        if (parsed.breakTime !== undefined && (typeof parsed.breakTime !== 'number' || parsed.breakTime < 0)) {
          fail(`Block ${rel} has invalid breakTime: ${parsed.breakTime}`)
        }
        const comps = parsed.components
        if (comps?.protected_in_dimensions !== undefined) {
          if (!Array.isArray(comps.protected_in_dimensions) || !comps.protected_in_dimensions.every((s) => typeof s === 'string')) {
            fail(`Block ${rel} has invalid components.protected_in_dimensions`)
          }
        }
        if (comps?.stone_chipping !== undefined) {
          if (!comps.stone_chipping || typeof comps.stone_chipping.tools !== 'object') {
            fail(`Block ${rel} has invalid components.stone_chipping.tools`)
          }
        }
      }
    }
  }

  for (const file of jsFiles) {
    if (path.resolve(file) === path.resolve(__dirname, 'check_project.js')) continue
    const rel = path.relative(ROOT, file)
    const raw = fs.readFileSync(file, 'utf8')
    if (raw.includes('minecraft:')) {
      fail(`Forbidden legacy "minecraft:" namespace in ${rel}`)
    }
    if (raw.includes('VOXEL_OS') || raw.includes('ASYNC-VOXEL')) {
      fail(`Legacy brand string found in ${rel} (use shroudOS / Velum)`)
    }
  }

  const studioSrc = path.join(ROOT, 'blockbench clone', 'src')
  for (const ext of ['.ts', '.tsx']) {
    for (const file of collectFiles(studioSrc, ext)) {
      const rel = path.relative(ROOT, file)
      const raw = fs.readFileSync(file, 'utf8')
      if (raw.includes('minecraft:')) {
        fail(`Forbidden legacy "minecraft:" namespace in ${rel}`)
      }
      if (raw.includes('VOXEL_OS') || raw.includes('ASYNC-VOXEL')) {
        fail(`Legacy brand string found in ${rel} (use shroudOS / Velum)`)
      }
    }
  }

  if (errors > 0) {
    console.error(`Lint failed with ${errors} error(s).`)
    process.exit(1)
  }
  console.log(`Checked ${jsFiles.length} JS modules + ${jsonCount} JSON assets + velum:/shroudOS invariants successfully.`)
} else {
  console.log(`Checked ${jsFiles.length} JS modules successfully.`)
}
