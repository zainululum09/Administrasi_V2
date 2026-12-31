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

setlocal EnableExtensions EnableDelayedExpansion
set "ENV_FILE=%CD%\.env"
set "READ_ENV=%~dp0scripts\read-env.vbs"
set "ENV_PORT="
set "ENV_KS_PORT="
set "ENV_NODE_ENV="

if exist "%ENV_FILE%" if exist "%READ_ENV%" (
  for /f "usebackq delims=" %%V in (`cscript //Nologo "%READ_ENV%" "%ENV_FILE%" PORT 2^>nul`) do set "ENV_PORT=%%V"
  for /f "usebackq delims=" %%V in (`cscript //Nologo "%READ_ENV%" "%ENV_FILE%" KS_PORT 2^>nul`) do set "ENV_KS_PORT=%%V"
  for /f "usebackq delims=" %%V in (`cscript //Nologo "%READ_ENV%" "%ENV_FILE%" NODE_ENV 2^>nul`) do set "ENV_NODE_ENV=%%V"
)

if defined ENV_NODE_ENV (
  set "NODE_ENV=!ENV_NODE_ENV!"
) else if not defined NODE_ENV (
  set "NODE_ENV=production"
)

if defined ENV_PORT (
  set "PORT=!ENV_PORT!"
) else if defined ENV_KS_PORT (
  set "PORT=!ENV_KS_PORT!"
) else if not defined PORT (
  set "PORT=3000"
)
set "URL=http://127.0.0.1:!PORT!"

echo Menjalankan server lokal KasSekolah di %URL% ...
start "" /b powershell -NoProfile -Command "for ($i = 0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { Start-Process '%URL%'; exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }"
call npm start
exit /b 0

:err
echo.
echo Gagal menyiapkan KasSekolah. Periksa pesan error di atas.
pause
exit /b 1
