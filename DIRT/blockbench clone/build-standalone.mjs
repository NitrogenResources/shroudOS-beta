import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const STAGE_DIR = path.join(APP_ROOT, '.realityforge-stage');
const RELEASE_DIR = path.join(APP_ROOT, 'release');

function run(cmd, cwd) {
  console.log(`> ${cmd}`);
  execSync(cmd, { cwd, stdio: 'inherit' });
}

function main() {
  const args = process.argv.slice(2);
  const targetFlag = args.find((a) => ['--win', '--mac', '--linux'].includes(a)) || (
    process.platform === 'win32' ? '--win' : process.platform === 'darwin' ? '--mac' : '--linux'
  );

  // 1. Build frontend bundle first
  console.log('\n[1/4] Building Reality Forge UI bundle...');
  run('npm run build', APP_ROOT);

  // 2. Prepare lean standalone staging directory (excludes game assets/data/scripts)
  console.log('\n[2/4] Preparing standalone installer staging folder...');
  if (fs.existsSync(path.join(STAGE_DIR, 'dist'))) {
    fs.rmSync(path.join(STAGE_DIR, 'dist'), { recursive: true, force: true });
  }
  if (fs.existsSync(path.join(STAGE_DIR, 'blockbench clone'))) {
    fs.rmSync(path.join(STAGE_DIR, 'blockbench clone'), { recursive: true, force: true });
  }
  fs.mkdirSync(STAGE_DIR, { recursive: true });
  fs.mkdirSync(path.join(STAGE_DIR, 'blockbench clone'), { recursive: true });

  fs.cpSync(path.join(APP_ROOT, 'dist'), path.join(STAGE_DIR, 'dist'), { recursive: true });
  // Remove bundled copy of workspace game assets from dist/ so installer stays compact & game-independent
  const stagedDistAssets = path.join(STAGE_DIR, 'dist', 'assets');
  if (fs.existsSync(stagedDistAssets)) {
    fs.rmSync(stagedDistAssets, { recursive: true, force: true });
  }

  for (const f of ['server.mjs', 'apiHandlers.mjs', 'electron-main.cjs', 'reality-forge-icon.png']) {
    const src = path.join(__dirname, f);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(STAGE_DIR, 'blockbench clone', f));
    }
  }

  const builderCfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'electron-builder.json'), 'utf8'));
  builderCfg.directories = { output: RELEASE_DIR };
  fs.writeFileSync(path.join(STAGE_DIR, 'electron-builder.json'), JSON.stringify(builderCfg, null, 2), 'utf8');

  const stagePkg = {
    name: 'reality-forge',
    version: '1.0.0',
    description: 'Standalone 3D Modeler & Full Game Modding Suite',
    main: 'blockbench clone/electron-main.cjs',
    type: 'module',
    author: 'Reality Forge',
    dependencies: {
      express: '^4.21.2',
    },
    devDependencies: {
      electron: '^35.1.5',
      'electron-builder': '^26.0.12',
    },
  };
  fs.writeFileSync(path.join(STAGE_DIR, 'package.json'), JSON.stringify(stagePkg, null, 2), 'utf8');

  // 3. Install runtime & packaging deps inside isolated stage folder
  if (!fs.existsSync(path.join(STAGE_DIR, 'node_modules', 'electron-builder'))) {
    console.log('\n[3/4] Installing Electron & packaging runtime in staging folder...');
    run('npm install', STAGE_DIR);
  } else {
    console.log('\n[3/4] Reusing cached Electron runtime in .realityforge-stage...');
  }

  // 4. Build standalone installer into /release
  console.log(`\n[4/4] Packaging Reality Forge installer (${targetFlag})...`);
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  run(`${npxBin} electron-builder --config electron-builder.json ${targetFlag}`, STAGE_DIR);

  console.log(`\nDone! Standalone installer built in: ${RELEASE_DIR}`);
}

main();
