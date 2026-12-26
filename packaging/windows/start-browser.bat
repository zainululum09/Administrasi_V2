@echo off
title KasSekolah v2.0.0 (Mode Browser)
cd /d "%~dp0..\.."

if not exist "node_modules" (
  echo Menginstal dependensi pertama kali...
  call npm install
  if errorlevel 1 goto err
)

if not exist "dist\index.html" (
  echo Membuild aplikasi pertama kali...
  call npm run build
  if errorlevel 1 goto err
)

if not exist "server.mjs" (
  echo Membuild server produksi pertama kali...
  call npm run build
  if errorlevel 1 goto err
)

set "NODE_ENV=production"
if not defined PORT set "PORT=3000"
set "URL=http://127.0.0.1:%PORT%"

echo Menjalankan server lokal KasSekolah di %URL% ...
start "" /b powershell -NoProfile -Command "for ($i = 0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { Start-Process '%URL%'; exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }"
call npm start
exit /b 0

:err
echo.
echo Gagal menyiapkan KasSekolah. Periksa pesan error di atas.
pause
exit /b 1
