const fs = require('fs');
const path = require('path');

const winDir = __dirname;
const version = '2.0.0';
const bundleSrc = path.join(winDir, 'app-bundle');
const runtimeNodeSrc = path.join(winDir, 'runtime', 'node.exe');
const iconSrc = path.join(winDir, 'kassekolah.ico');
const releaseDir = path.join(winDir, 'release');
const portableDir = path.join(releaseDir, `KasSekolah-Portable-${version}`);

function copyDir(src, dest, opts = {}) {
  const skipFiles = new Set((opts.skipFiles || []).map((f) => f.toLowerCase()));
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (opts.rootOnlySkip && skipFiles.has(entry.name.toLowerCase())) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

if (!fs.existsSync(path.join(bundleSrc, 'server.mjs'))) {
  throw new Error('app-bundle/server.mjs belum ditemukan. Jalankan prepare-bundle.cjs terlebih dahulu.');
}
if (!fs.existsSync(path.join(bundleSrc, 'dist', 'index.html'))) {
  throw new Error('app-bundle/dist/index.html belum ditemukan. Jalankan npm run build terlebih dahulu.');
}

fs.mkdirSync(releaseDir, { recursive: true });
fs.rmSync(portableDir, { recursive: true, force: true });
fs.mkdirSync(portableDir, { recursive: true });

// 1. Copy app-bundle WITHOUT .env so trial-and-error never accidentally uses production cloud sync or DB path
copyDir(bundleSrc, path.join(portableDir, 'app-bundle'), {
  rootOnlySkip: true,
  skipFiles: ['.env', '.kassekolah_data_dir', 'queue-dir.cfg'],
});

// 2. Copy embedded Node.js runtime if available (Windows builds)
const portableRuntimeDir = path.join(portableDir, 'runtime');
fs.mkdirSync(portableRuntimeDir, { recursive: true });
if (fs.existsSync(runtimeNodeSrc)) {
  fs.copyFileSync(runtimeNodeSrc, path.join(portableRuntimeDir, 'node.exe'));
} else {
  console.warn('Peringatan: runtime/node.exe belum ditemukan — folder runtime di portable belum terisi.');
}

// 3. Copy icon if present
if (fs.existsSync(iconSrc)) {
  fs.copyFileSync(iconSrc, path.join(portableDir, 'kassekolah.ico'));
}

// 4. Create isolated trial data folder marker
const dataDir = path.join(portableDir, 'data');
fs.mkdirSync(dataDir, { recursive: true });

// 5. Launcher: Jalankan-KasSekolah-Portable.bat
const runPortableBat = [
  '@echo off',
  'setlocal EnableExtensions EnableDelayedExpansion',
  'title KasSekolah Portable v' + version + ' [MODE TRIAL ^& ERROR]',
  '',
  'set "PORTABLE_ROOT=%~dp0"',
  'if "%PORTABLE_ROOT:~-1%"=="\\" set "PORTABLE_ROOT=%PORTABLE_ROOT:~0,-1%"',
  'set "BUNDLE_DIR=%PORTABLE_ROOT%\\app-bundle"',
  'set "DATA_DIR=%PORTABLE_ROOT%\\data"',
  'set "SQLITE_QUEUE_DIR=%DATA_DIR%"',
  'set "DATA_DIR_CONFIG_FILE=%DATA_DIR%\\.kassekolah_data_dir"',
  'set "LOG_FILE=%DATA_DIR%\\server-portable.log"',
  'set "NODE_ENV=production"',
  'set "PORT=3947"',
  '',
  'if exist "%PORTABLE_ROOT%\\portable-port.txt" (',
  '  set "CUSTOM_PORT="',
  '  for /f "usebackq tokens=* delims=" %%P in ("%PORTABLE_ROOT%\\portable-port.txt") do (',
  '    if not defined CUSTOM_PORT set "CUSTOM_PORT=%%P"',
  '  )',
  '  if defined CUSTOM_PORT set "PORT=!CUSTOM_PORT!"',
  ')',
  '',
  'set "PORT_VALID=0"',
  'for /f "delims=0123456789" %%X in ("!PORT!") do set "PORT_VALID=INVALID"',
  'if "!PORT_VALID!"=="INVALID" set "PORT=3947"',
  'if !PORT! LSS 1 set "PORT=3947"',
  'if !PORT! GTR 65535 set "PORT=3947"',
  'set "URL=http://127.0.0.1:!PORT!"',
  '',
  'if not exist "%DATA_DIR%" mkdir "%DATA_DIR%" >nul 2>&1',
  '',
  'set "NODE_EXE="',
  'if exist "%PORTABLE_ROOT%\\runtime\\node.exe" set "NODE_EXE=%PORTABLE_ROOT%\\runtime\\node.exe"',
  'if not defined NODE_EXE if exist "%ProgramFiles%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles%\\nodejs\\node.exe"',
  'if not defined NODE_EXE if exist "%ProgramFiles(x86)%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\\nodejs\\node.exe"',
  'if not defined NODE_EXE (',
  '  for /f "usebackq delims=" %%N in (`where node 2^>nul`) do (',
  '    if not defined NODE_EXE set "NODE_EXE=%%N"',
  '  )',
  ')',
  '',
  'if not defined NODE_EXE (',
  '  echo [ERROR] runtime\\node.exe tidak ditemukan.',
  '  pause',
  '  exit /b 1',
  ')',
  '',
  'echo ==============================================================',
  'echo   KasSekolah v' + version + ' - MODE PORTABLE (TRIAL ^& ERROR)',
  'echo ==============================================================',
  'echo   URL Browser  : !URL!',
  'echo   Data Trial   : !DATA_DIR!',
  'echo   Log Portable : !LOG_FILE!',
  'echo --------------------------------------------------------------',
  'echo   AMAN: Database terpisah dari versi Installer (port 3847).',
  'echo   Jangan tutup jendela ini selama uji coba berlangsung.',
  'echo   Tekan Ctrl+C atau tutup jendela untuk menghentikan server.',
  'echo ==============================================================',
  'echo.',
  '',
  'REM Buka browser otomatis setelah server siap',
  'start "" /b powershell -NoProfile -Command "for ($i = 0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri \'!URL!/api/health\' -TimeoutSec 1; if ($r.StatusCode -eq 200) { Start-Process \'!URL!\'; exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }"',
  '',
  'cd /d "%BUNDLE_DIR%" || (',
  '  echo [ERROR] Gagal membuka folder app-bundle.',
  '  pause',
  '  exit /b 1',
  ')',
  '',
  '"!NODE_EXE!" "server.mjs" >>"!LOG_FILE!" 2>&1',
  'set "EXIT_CODE=%ERRORLEVEL%"',
  'if not "%EXIT_CODE%"=="0" (',
  '  echo.',
  '  echo [INFO] Server berhenti dengan kode %EXIT_CODE%. Cek log di:',
  '  echo !LOG_FILE!',
  '  pause',
  ')',
  'exit /b %EXIT_CODE%',
  '',
].join('\r\n');
fs.writeFileSync(path.join(portableDir, 'Jalankan-KasSekolah-Portable.bat'), runPortableBat, 'utf8');

// 6. Stop helper: Hentikan-KasSekolah-Portable.bat
const stopPortableBat = [
  '@echo off',
  'setlocal EnableExtensions EnableDelayedExpansion',
  'title Hentikan KasSekolah Portable',
  '',
  'set "PORTABLE_ROOT=%~dp0"',
  'if "%PORTABLE_ROOT:~-1%"=="\\" set "PORTABLE_ROOT=%PORTABLE_ROOT:~0,-1%"',
  'set "TARGET_PORT=3947"',
  '',
  'if exist "%PORTABLE_ROOT%\\portable-port.txt" (',
  '  set "CUSTOM_PORT="',
  '  for /f "usebackq tokens=* delims=" %%P in ("%PORTABLE_ROOT%\\portable-port.txt") do (',
  '    if not defined CUSTOM_PORT set "CUSTOM_PORT=%%P"',
  '  )',
  '  if defined CUSTOM_PORT set "TARGET_PORT=!CUSTOM_PORT!"',
  ')',
  '',
  'set "PORT_VALID=0"',
  'for /f "delims=0123456789" %%X in ("!TARGET_PORT!") do set "PORT_VALID=INVALID"',
  'if "!PORT_VALID!"=="INVALID" set "TARGET_PORT=3947"',
  'if !TARGET_PORT! LSS 1 set "TARGET_PORT=3947"',
  'if !TARGET_PORT! GTR 65535 set "TARGET_PORT=3947"',
  '',
  'echo Menghentikan server KasSekolah Portable di port !TARGET_PORT! ...',
  'for /f "tokens=5" %%a in (\'netstat -ano 2^>nul ^| findstr ":!TARGET_PORT! " ^| findstr "LISTENING"\') do (',
  '  taskkill /F /PID %%a >nul 2>&1',
  ')',
  'powershell -NoProfile -Command "$conns = Get-NetTCPConnection -LocalPort !TARGET_PORT! -State Listen -ErrorAction SilentlyContinue; foreach ($c in $conns) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1',
  'echo Selesai. Server portable (port !TARGET_PORT!) telah dihentikan.',
  'timeout /t 2 >nul',
  'exit /b 0',
  '',
].join('\r\n');
fs.writeFileSync(path.join(portableDir, 'Hentikan-KasSekolah-Portable.bat'), stopPortableBat, 'utf8');

// 7. Reset trial database helper: Reset-Data-Trial.bat
const resetTrialBat = [
  '@echo off',
  'setlocal EnableExtensions EnableDelayedExpansion',
  'title Reset Data Trial - KasSekolah Portable',
  '',
  'set "PORTABLE_ROOT=%~dp0"',
  'if "%PORTABLE_ROOT:~-1%"=="\\" set "PORTABLE_ROOT=%PORTABLE_ROOT:~0,-1%"',
  'set "DATA_DIR=%PORTABLE_ROOT%\\data"',
  '',
  'echo ==============================================================',
  'echo   RESET DATABASE TRIAL KASSEKOLAH PORTABLE',
  'echo ==============================================================',
  'echo Folder yang akan dikosongkan:',
  'echo   !DATA_DIR!',
  'echo.',
  'echo Versi Installer di Documents\\KasSekolah\\data TIDAK disentuh.',
  'echo ==============================================================',
  'set /p "CONFIRM=Lanjutkan hapus semua data trial portable? (Y/N): "',
  'if /I not "!CONFIRM!"=="Y" (',
  '  echo Dibatalkan.',
  '  timeout /t 2 >nul',
  '  exit /b 0',
  ')',
  '',
  'call "%PORTABLE_ROOT%\\Hentikan-KasSekolah-Portable.bat"',
  'if exist "!DATA_DIR!" (',
  '  rmdir /S /Q "!DATA_DIR!"',
  ')',
  'mkdir "!DATA_DIR!" >nul 2>&1',
  'echo.',
  'echo Data trial portable berhasil direset.',
  'echo Jalankan Jalankan-KasSekolah-Portable.bat untuk memulai dari awal.',
  'pause',
  'exit /b 0',
  '',
].join('\r\n');
fs.writeFileSync(path.join(portableDir, 'Reset-Data-Trial.bat'), resetTrialBat, 'utf8');

// 8. Usage guide: BACA-SAYA-PORTABLE.txt
const readmePortable = [
  `KasSekolah Portable v${version} — Mode Trial & Error`,
  '===================================================',
  '',
  'Paket ini dirancang khusus untuk uji coba (trial & error) tanpa',
  'mengganggu aplikasi KasSekolah versi Installer.',
  '',
  'Cara Pakai:',
  '1. Ekstrak seluruh isi ZIP ke folder bebas (misal D:\\KasSekolah-Trial).',
  '2. Klik dua kali: Jalankan-KasSekolah-Portable.bat',
  '3. Browser akan otomatis terbuka ke: http://127.0.0.1:3947',
  '4. Selama uji coba, biarkan jendela hitam tetap terbuka.',
  '   Tutup jendela atau tekan Ctrl+C untuk menghentikan server.',
  '',
  'Keamanan & Isolasi Trial:',
  '- Database SQLite trial disimpan di dalam folder: .\\data\\',
  '  (tidak menyentuh Documents\\KasSekolah\\data milik Installer).',
  '- Port default: 3947 (berbeda dari Installer di port 3847),',
  '  sehingga keduanya bisa dijalankan bersamaan di satu komputer.',
  '- File .env produksi TIDAK ikut disalin agar uji coba tidak',
  '  sengaja mengirim data ke server cloud/aaPanel produksi.',
  '- Tidak membuat shortcut Desktop, Start Menu, maupun auto-start Windows.',
  '',
  'Mengulang Data Uji Coba dari Awal:',
  '- Klik dua kali Reset-Data-Trial.bat (konfirmasi Y), lalu jalankan lagi.',
  '',
  'Mengubah Port Portable (Opsional):',
  '- Buat file portable-port.txt di folder ini berisi angka port (misal 3950).',
  '',
].join('\r\n');
fs.writeFileSync(path.join(portableDir, 'BACA-SAYA-PORTABLE.txt'), readmePortable, 'utf8');

console.log(`Paket Portable Trial & Error siap di: ${portableDir}`);
