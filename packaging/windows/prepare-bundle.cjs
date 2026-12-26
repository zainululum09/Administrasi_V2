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
    'sql.js': rootPkg.dependencies['sql.js'],
  },
};
fs.writeFileSync(path.join(bundleDir, 'package.json'), JSON.stringify(runtimePkg, null, 2));

console.log('Menginstal dependensi runtime produksi di app-bundle...');
execSync('npm install --omit=dev --no-audit --no-fund', { cwd: bundleDir, stdio: 'inherit' });

// Verify sql.js WASM binary exists in bundle
const wasmPath = path.join(bundleDir, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
if (!fs.existsSync(wasmPath)) {
  throw new Error('File sql-wasm.wasm tidak ditemukan di app-bundle/node_modules/sql.js/dist/.');
}

console.log('Bundle v2.0.0 siap di:', bundleDir);
