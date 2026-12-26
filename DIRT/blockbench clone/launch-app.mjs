import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStandaloneServer } from './server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const DIST_INDEX = path.join(APP_ROOT, 'dist', 'index.html');

function getNewestMtimeMs(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = stat.mtimeMs;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const child = path.join(targetPath, entry.name);
    const mtime = getNewestMtimeMs(child);
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

function ensureDependencies() {
  const required = [
    ['node_modules', 'express'],
    ['node_modules', 'react'],
    ['node_modules', 'react-dom'],
    ['node_modules', 'three'],
    ['node_modules', 'lucide-react'],
    ['node_modules', '@vitejs', 'plugin-react'],
    ['node_modules', '@tailwindcss', 'vite'],
  ];
  const hasPkg = (parts) =>
    fs.existsSync(path.join(APP_ROOT, ...parts)) ||
    fs.existsSync(path.join(APP_ROOT, '..', ...parts));
  const missing = required.some((parts) => !hasPkg(parts));
  if (missing) {
    console.log('Installing Reality Forge dependencies...');
    execSync('npm install', { cwd: APP_ROOT, stdio: 'inherit' });
  }
}

function ensureBuilt() {
  ensureDependencies();
  const distAssetsDir = path.join(APP_ROOT, 'dist', 'assets');
  const hasBundleJs =
    fs.existsSync(distAssetsDir) &&
    fs.readdirSync(distAssetsDir).some((f) => f.endsWith('.js'));
  const distMtime = fs.existsSync(DIST_INDEX) && hasBundleJs ? fs.statSync(DIST_INDEX).mtimeMs : 0;
  const srcMtime = Math.max(
    getNewestMtimeMs(path.join(__dirname, 'src')),
    getNewestMtimeMs(path.join(__dirname, 'server.mjs')),
    getNewestMtimeMs(path.join(__dirname, 'apiHandlers.mjs')),
    getNewestMtimeMs(path.join(APP_ROOT, 'src')),
    getNewestMtimeMs(path.join(APP_ROOT, 'index.html')),
    getNewestMtimeMs(path.join(APP_ROOT, 'vite.config.ts')),
    getNewestMtimeMs(path.join(APP_ROOT, 'package.json')),
    getNewestMtimeMs(path.join(APP_ROOT, 'tsconfig.json'))
  );
  if (!distMtime || srcMtime > distMtime) {
    console.log('Building Reality Forge bundle...');
    execSync('npm run build', { cwd: APP_ROOT, stdio: 'inherit' });
  }
}

function purgeProfileCache(profileDir) {
  const cacheSubdirs = [
    path.join(profileDir, 'Default', 'Cache'),
    path.join(profileDir, 'Default', 'Code Cache'),
    path.join(profileDir, 'Default', 'GPUCache'),
    path.join(profileDir, 'Default', 'Service Worker', 'CacheStorage'),
    path.join(profileDir, 'GrShaderCache'),
    path.join(profileDir, 'ShaderCache'),
  ];
  for (const dir of cacheSubdirs) {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // ignore if locked by running browser
    }
  }
}

function findDesktopBrowser() {
  if (process.platform === 'win32') {
    const candidates = [
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.LocalAppData || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env.LocalAppData || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
    return candidates.find((p) => p && fs.existsSync(p)) || null;
  }
  if (process.platform === 'darwin') {
    const candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    return candidates.find((p) => fs.existsSync(p)) || null;
  }
  const linuxCandidates = ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'];
  for (const cmd of linuxCandidates) {
    try {
      const found = execSync(`command -v ${cmd}`, { encoding: 'utf8' }).trim();
      if (found) return found;
    } catch {
      // continue
    }
  }
  return null;
}

async function main() {
  ensureBuilt();
  const { server, port, getGameRoot } = await startStandaloneServer({
    host: '127.0.0.1',
    port: Number(process.env.PORT) || 3090,
    fallbackRandomPort: true,
  });

  const url = `http://127.0.0.1:${port}/`;
  console.log(`Reality Forge running at ${url}`);
  console.log(`Game root: ${getGameRoot()}`);

  const browser = findDesktopBrowser();
  if (browser) {
    const profileDir = path.join(os.tmpdir(), 'reality-forge-profile');
    purgeProfileCache(profileDir);
    const startedAt = Date.now();
    const child = spawn(
      browser,
      [
        `--app=${url}`,
        `--user-data-dir=${profileDir}`,
        '--disk-cache-size=1',
        '--media-cache-size=1',
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1440,900',
      ],
      { stdio: 'ignore' }
    );
    child.on('exit', () => {
      // Only auto-exit if the browser stayed open as an independent app window
      if (Date.now() - startedAt > 2000) {
        server.close(() => process.exit(0));
      }
    });
  } else if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  } else {
    spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  }
}

main().catch((err) => {
  console.error('Failed to launch Reality Forge:', err);
  process.exit(1);
});
