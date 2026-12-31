const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

function readEnvFile(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  try {
    const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith(';')) continue;
      const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
      const eq = cleaned.indexOf('=');
      if (eq <= 0) continue;
      const key = cleaned.slice(0, eq).trim();
      let val = cleaned.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      } else {
        const hashIdx = val.search(/\s+#/);
        if (hashIdx >= 0) val = val.slice(0, hashIdx).trim();
      }
      if (key && val !== '') {
        vars[key] = val;
      }
    }
  } catch {
    // ignore unreadable .env
  }
  return vars;
}

function getAppRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app-bundle')
    : path.resolve(__dirname, '../../..');
}

function resolvePort(fileEnv) {
  const candidates = [process.env.PORT, process.env.KS_PORT, fileEnv.PORT, fileEnv.KS_PORT];
  for (const raw of candidates) {
    if (!raw) continue;
    const n = Number(String(raw).trim());
    if (Number.isInteger(n) && n >= 1 && n <= 65535) return String(n);
  }
  return '3847';
}

const initialFileEnv = readEnvFile(path.join(getAppRoot(), '.env'));
let SERVER_PORT = resolvePort(initialFileEnv);
let SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;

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
  const appRoot = getAppRoot();
  const fileEnv = readEnvFile(path.join(appRoot, '.env'));
  SERVER_PORT = resolvePort(fileEnv);
  SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;

  const serverEntry = path.join(appRoot, 'server.mjs');
  const defaultDataDir = path.join(app.getPath('userData'), 'data');

  const env = {
    ...fileEnv,
    ...process.env,
    NODE_ENV: process.env.NODE_ENV || fileEnv.NODE_ENV || 'production',
    PORT: SERVER_PORT,
    DATA_DIR: process.env.DATA_DIR || fileEnv.DATA_DIR || defaultDataDir,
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
