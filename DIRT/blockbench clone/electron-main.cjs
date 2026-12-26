const { app, BrowserWindow, Menu, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mainWindow = null;
let serverHandle = null;

async function pickGameFolder() {
  const res = await dialog.showOpenDialog(mainWindow || undefined, {
    title: 'Select Game Folder (contains assets/ & data/)',
    buttonLabel: 'Use Game Folder',
    properties: ['openDirectory'],
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return null;
  }
  return res.filePaths[0];
}

function buildAppMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Pick Game Folder...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const picked = await pickGameFolder();
            if (picked && serverHandle) {
              serverHandle.setGameRoot(picked);
              if (mainWindow) mainWindow.webContents.reload();
            }
          },
        },
        {
          label: 'Disconnect Game Folder (File Mode)',
          click: () => {
            if (serverHandle) {
              serverHandle.setGameRoot('');
              if (mainWindow) mainWindow.webContents.reload();
            }
          },
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  const serverUrl = pathToFileURL(path.join(__dirname, 'server.mjs')).href;
  const { startStandaloneServer } = await import(serverUrl);

  serverHandle = await startStandaloneServer({
    host: '127.0.0.1',
    port: 0,
    selectFolderDialog: pickGameFolder,
  });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'Reality Forge',
    icon: path.join(__dirname, 'reality-forge-icon.png'),
    backgroundColor: '#0d0f13',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  buildAppMenu();
  mainWindow.webContents.on('render-process-gone', (_ev, details) => {
    console.error('[Reality Forge] Renderer process exited:', details?.reason, details?.exitCode);
    if (details?.reason !== 'clean-exit' && mainWindow && !mainWindow.isDestroyed()) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.reload();
        }
      }, 400);
    }
  });
  mainWindow.on('unresponsive', () => {
    console.warn('[Reality Forge] Main window became unresponsive.');
  });
  await mainWindow.webContents.session.clearCache().catch(() => {});
  await mainWindow.webContents.session.clearStorageData({ storages: ['cachestorage', 'shadercache'] }).catch(() => {});
  await mainWindow.loadURL(`http://127.0.0.1:${serverHandle.port}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

process.on('uncaughtException', (err) => {
  console.error('[Reality Forge] Uncaught exception:', err);
});
process.on('unhandledRejection', (err) => {
  console.error('[Reality Forge] Unhandled rejection:', err);
});
app.on('child-process-gone', (_ev, details) => {
  console.warn('[Reality Forge] Child process gone:', details?.type, details?.reason);
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (serverHandle && serverHandle.server) {
    try { serverHandle.server.close(); } catch {}
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
