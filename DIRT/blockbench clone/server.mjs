import express from 'express';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiMiddleware } from './apiHandlers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(APP_ROOT, 'dist');
const CONFIG_FILE = path.join(os.homedir(), '.reality-forge.json');
const LEGACY_CONFIG_FILE = path.join(os.homedir(), '.voxelforge-studio.json');

function readSavedConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) || {};
    }
    if (fs.existsSync(LEGACY_CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(LEGACY_CONFIG_FILE, 'utf8')) || {};
    }
  } catch {
    // ignore corrupt config
  }
  return {};
}

function saveConfig(patch) {
  try {
    const prev = readSavedConfig();
    const next = { ...prev, ...patch };
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2) + '\n', 'utf8');
  } catch {
    // ignore write failures
  }
}

function recordRecentRoot(dir) {
  if (!dir) return;
  const resolved = path.resolve(dir);
  const prev = Array.isArray(readSavedConfig().recentRoots) ? readSavedConfig().recentRoots : [];
  const next = [resolved, ...prev.filter((p) => p && path.resolve(p) !== resolved)].slice(0, 6);
  saveConfig({ gameRoot: resolved, recentRoots: next });
}

function getRecentRoots() {
  const raw = readSavedConfig().recentRoots;
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => typeof p === 'string' && fs.existsSync(p));
}

function openNativeFolderDialog(initialDir = '') {
  return new Promise((resolve) => {
    const safeInitialDir =
      initialDir && fs.existsSync(initialDir) && fs.statSync(initialDir).isDirectory()
        ? path.resolve(initialDir)
        : '';

    if (process.platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        'Add-Type -AssemblyName System.Drawing',
        '$owner = New-Object System.Windows.Forms.Form',
        '$owner.TopMost = $true',
        '$owner.ShowInTaskbar = $false',
        '$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None',
        '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
        '$owner.Size = New-Object System.Drawing.Size(1, 1)',
        '$owner.Opacity = 0',
        '$owner.Show()',
        '$owner.Activate()',
        '$owner.BringToFront()',
        'try {',
        '  $dlg = New-Object System.Windows.Forms.OpenFileDialog',
        "  $dlg.Title = 'Select Game Root Folder (containing assets/ and data/)'",
        '  $dlg.AutoUpgradeEnabled = $true',
        '  $dlg.ValidateNames = $false',
        '  $dlg.CheckFileExists = $false',
        '  $dlg.CheckPathExists = $true',
        "  $dlg.FileName = 'Select This Folder'",
        "  $dlg.Filter = 'Folders|*.__folder_select__'",
        '  if ($env:RF_INITIAL_DIR -and (Test-Path -LiteralPath $env:RF_INITIAL_DIR -PathType Container)) {',
        '    $dlg.InitialDirectory = $env:RF_INITIAL_DIR',
        '  }',
        '  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {',
        '    $picked = $dlg.FileName',
        '    if (-not (Test-Path -LiteralPath $picked -PathType Container)) {',
        '      $picked = Split-Path -Parent $picked',
        '    }',
        '    if ($picked -and (Test-Path -LiteralPath $picked -PathType Container)) {',
        '      [Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        '      Write-Output $picked',
        '    }',
        '  }',
        '} finally {',
        '  $owner.Close()',
        '  $owner.Dispose()',
        '}',
      ].join('\n');
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      execFile(
        'powershell',
        ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        { windowsHide: true, env: { ...process.env, RF_INITIAL_DIR: safeInitialDir } },
        (err, stdout) => {
          if (err) return resolve(null);
          const out = String(stdout || '').trim();
          resolve(out || null);
        }
      );
      return;
    }
    if (process.platform === 'darwin') {
      execFile('osascript', ['-e', 'POSIX path of (choose folder with prompt "Select Game Root Folder")'], (err, stdout) => {
        if (err) return resolve(null);
        const out = String(stdout || '').trim();
        resolve(out || null);
      });
      return;
    }
    const zenityArgs = ['--file-selection', '--directory', '--title=Select Game Root Folder'];
    if (safeInitialDir) zenityArgs.push(`--filename=${safeInitialDir}/`);
    execFile('zenity', zenityArgs, (err, stdout) => {
      if (!err && stdout && stdout.trim()) return resolve(stdout.trim());
      execFile('kdialog', ['--getexistingdirectory', safeInitialDir || os.homedir()], (err2, stdout2) => {
        if (err2) return resolve(null);
        const out = String(stdout2 || '').trim();
        resolve(out || null);
      });
    });
  });
}

function resolveInitialGameRoot(explicitRoot) {
  const noAuto = process.argv.includes('--standalone');
  const cliArg = process.argv.find((a) => a.startsWith('--game-root='));
  const cliRoot = cliArg ? cliArg.slice('--game-root='.length) : '';
  const candidate = explicitRoot || cliRoot || process.env.GAME_ROOT || '';
  if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    return path.resolve(candidate);
  }
  const saved = readSavedConfig();
  if (typeof saved.gameRoot === 'string') {
    if (saved.gameRoot === '') return '';
    if (fs.existsSync(saved.gameRoot) && fs.statSync(saved.gameRoot).isDirectory()) {
      return path.resolve(saved.gameRoot);
    }
  }
  if (!noAuto && fs.existsSync(path.join(APP_ROOT, 'assets', 'models'))) {
    return APP_ROOT;
  }
  return '';
}

export function startStandaloneServer(options = {}) {
  let activeGameRoot = resolveInitialGameRoot(options.gameRoot);
  const host = options.host || '0.0.0.0';
  const preferredPort = options.port !== undefined ? Number(options.port) : Number(process.env.PORT) || 3090;
  const folderDialog =
    options.selectFolderDialog || (() => openNativeFolderDialog(activeGameRoot || getRecentRoots()[0] || ''));

  const setRootDir = (nextDir) => {
    if (!nextDir) {
      activeGameRoot = '';
      saveConfig({ gameRoot: '' });
      if (typeof options.onRootChanged === 'function') options.onRootChanged('');
      return '';
    }
    activeGameRoot = path.resolve(nextDir);
    recordRecentRoot(activeGameRoot);
    if (typeof options.onRootChanged === 'function') {
      options.onRootChanged(activeGameRoot);
    }
    return activeGameRoot;
  };

  const app = express();
  app.set('etag', false);
  const noCacheHeaders = (res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  };
  app.use((_req, res, next) => {
    noCacheHeaders(res);
    next();
  });

  app.use(
    createApiMiddleware({
      getRootDir: () => activeGameRoot,
      setRootDir,
      getRecentRoots,
      selectFolderDialog: folderDialog,
    })
  );

  // Serve /assets and /data dynamically when a game folder is connected
  app.use('/assets', (req, res, next) => {
    if (!activeGameRoot) return res.status(404).end();
    express.static(path.join(activeGameRoot, 'assets'), { etag: false, lastModified: false, setHeaders: noCacheHeaders })(req, res, next);
  });
  app.use('/data', (req, res, next) => {
    if (!activeGameRoot) return res.status(404).end();
    express.static(path.join(activeGameRoot, 'data'), { etag: false, lastModified: false, setHeaders: noCacheHeaders })(req, res, next);
  });
  app.use(express.static(DIST_DIR, { etag: false, lastModified: false, setHeaders: noCacheHeaders }));

  app.get('*', (_req, res) => {
    noCacheHeaders(res);
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });

  const makeHandle = (srv, actualPort) => ({
    app,
    server: srv,
    port: actualPort,
    getGameRoot: () => activeGameRoot,
    setGameRoot: setRootDir,
  });

  return new Promise((resolve, reject) => {
    const server = app.listen(preferredPort, host, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : preferredPort;
      resolve(makeHandle(server, actualPort));
    });
    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE' && preferredPort !== 0 && options.fallbackRandomPort) {
        const fallback = app.listen(0, host, () => {
          const addr = fallback.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : 3090;
          resolve(makeHandle(fallback, actualPort));
        });
        fallback.on('error', reject);
      } else {
        reject(err);
      }
    });
  });
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  startStandaloneServer().then(({ port, getGameRoot }) => {
    const root = getGameRoot();
    console.log(`Reality Forge running at http://localhost:${port}`);
    console.log(root ? `Game root: ${root}` : 'Workspace: Standalone File Mode (no game folder linked)');
  });
}
