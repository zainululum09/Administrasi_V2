const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '../..');
const bundleDir = path.resolve(__dirname, 'app-bundle');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

fs.rmSync(bundleDir, { recursive: true, force: true });
fs.mkdirSync(bundleDir, { recursive: true });

const serverSrc = path.join(rootDir, 'server.mjs');
if (!fs.existsSync(serverSrc)) {
  throw new Error('File "server.mjs" tidak ditemukan. Jalankan "npm run build" di root proyek terlebih dahulu.');
}
fs.copyFileSync(serverSrc, path.join(bundleDir, 'server.mjs'));

const distSrc = path.join(rootDir, 'dist');
if (!fs.existsSync(path.join(distSrc, 'index.html'))) {
  throw new Error('Folder "dist" belum lengkap. Jalankan "npm run build" di root proyek terlebih dahulu.');
}
copyDir(distSrc, path.join(bundleDir, 'dist'));

const syncSrc = path.join(rootDir, 'sync-aapanel');
if (fs.existsSync(syncSrc)) {
  copyDir(syncSrc, path.join(bundleDir, 'sync-aapanel'));
}

// Copy .env.example and migration documentation if present
for (const docFile of ['.env.example', 'DOKUMENTASI_MIGRASI.md']) {
  const srcFile = path.join(rootDir, docFile);
  if (fs.existsSync(srcFile)) {
    fs.copyFileSync(srcFile, path.join(bundleDir, docFile));
  }
}

// Bundle .env if provided before running build-windows.bat (prefer packaging/windows/.env over root .env)
const envCandidates = [
  { label: 'packaging/windows/.env', filePath: path.resolve(__dirname, '.env') },
  { label: '.env (root)', filePath: path.join(rootDir, '.env') },
];
const matchedEnv = envCandidates.find((c) => fs.existsSync(c.filePath));
if (matchedEnv) {
  fs.copyFileSync(matchedEnv.filePath, path.join(bundleDir, '.env'));
  console.log(`Menyertakan konfigurasi dari ${matchedEnv.label} ke app-bundle/.env`);
} else {
  console.log('Info: file .env tidak ditemukan; default bawaan akan dipakai (bisa ditambahkan setelah instalasi di app-bundle\\.env).');
}

// Verify icon exists for Inno Setup
const iconPath = path.resolve(__dirname, 'kassekolah.ico');
if (!fs.existsSync(iconPath)) {
  console.warn('Peringatan: kassekolah.ico tidak ditemukan di packaging/windows/.');
}

// Create clean production-only package.json for server.mjs runtime dependencies
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const runtimePkg = {
  name: 'kassekolah-server-bundle',
  version: '2.0.0',
  type: 'module',
  private: true,
  dependencies: {
    express: rootPkg.dependencies.express,
    dotenv: rootPkg.dependencies.dotenv,
    zod: rootPkg.dependencies.zod,
    'write-excel-file': rootPkg.dependencies['write-excel-file'],
  },
};
fs.writeFileSync(path.join(bundleDir, 'package.json'), JSON.stringify(runtimePkg, null, 2));

console.log('Menginstal dependensi runtime produksi di app-bundle...');
execSync('npm install --omit=dev --no-audit --no-fund', { cwd: bundleDir, stdio: 'inherit' });

// Embed portable Windows node.exe runtime so target PCs do NOT need Node.js installed
const runtimeDir = path.resolve(__dirname, 'runtime');
const bundledNodePath = path.join(runtimeDir, 'node.exe');
fs.mkdirSync(runtimeDir, { recursive: true });
if (process.platform === 'win32') {
  console.log('Menyalin runtime portabel Node.js ke:', bundledNodePath);
  fs.copyFileSync(process.execPath, bundledNodePath);
  const sizeMb = (fs.statSync(bundledNodePath).size / (1024 * 1024)).toFixed(1);
  console.log(`Runtime node.exe siap (${sizeMb} MB) — installer tidak memerlukan Node.js di PC target.`);
} else if (!fs.existsSync(bundledNodePath)) {
  console.warn(
    'Peringatan: dijalankan di non-Windows dan runtime/node.exe belum ada.\n' +
    'Saat build di Windows, build-windows.bat akan menyalin node.exe otomatis.\n' +
    'Atau unduh manual dari https://nodejs.org/dist/latest-v22.x/win-x64/node.exe ke packaging/windows/runtime/node.exe.'
  );
}

console.log('Bundle standalone v2.0.0 siap di:', bundleDir);
