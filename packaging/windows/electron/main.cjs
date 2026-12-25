const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const SERVER_PORT = process.env.KS_PORT || '3847';
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;

let mainWindow = null;
let serverProc = null;

function checkHealth() {
  return new Promise((resolve) => {
    const req = http.get(`${SERVER_URL}/api/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await checkHealth()) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

function startLocalBackend() {
  const appRoot = app.isPackaged
    ? path.join(process.resourcesPath, 'app-bundle')
    : path.resolve(__dirname, '../../..');

  const serverEntry = path.join(appRoot, 'server.mjs');
  const dataDir = path.join(app.getPath('userData'), 'data');

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: SERVER_PORT,
    DATA_DIR: dataDir,
    // Electron runs Node runtime directly via ELECTRON_RUN_AS_NODE
    ELECTRON_RUN_AS_NODE: '1',
  };

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: appRoot,
    env,
    stdio: 'ignore',
    windowsHide: true,
  });

  serverProc.on('error', (err) => {
    console.error('Gagal menjalankan server lokal:', err);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'KasSekolah — Administrasi & Pembayaran Sekolah',
    autoHideMenuBar: true,
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(SERVER_URL);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('ks:print-silent', async (_event, options = {}) => {
  if (!mainWindow) return { ok: false };
  return new Promise((resolve) => {
    mainWindow.webContents.print(
      {
        silent: Boolean(options.silent),
        printBackground: true,
        margins: { marginType: 'none' },
      },
      (success, failureReason) => {
        resolve({ ok: success, error: failureReason || null });
      }
    );
  });
});

ipcMain.handle('ks:get-app-info', () => ({
  version: app.getVersion(),
  dataPath: path.join(app.getPath('userData'), 'data'),
  platform: process.platform,
}));

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    startLocalBackend();
    const ready = await waitForServer();
    if (!ready) {
      console.error('Server lokal tidak merespons dalam batas waktu.');
    }
    createWindow();
  });
}

app.on('window-all-closed', () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill();
  }
});
