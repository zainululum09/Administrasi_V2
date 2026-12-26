@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "APP_ROOT=%%~fI"
set "BUNDLE_DIR=%APP_ROOT%\app-bundle"
set "DATA_ROOT=%APPDATA%\KasSekolah"
set "LOG_FILE=%DATA_ROOT%\server.log"

if not exist "%DATA_ROOT%" mkdir "%DATA_ROOT%" >nul 2>&1

echo.>> "%LOG_FILE%"
echo [%DATE% %TIME%] === Memulai Server KasSekolah ===>> "%LOG_FILE%"

REM Ambil folder Documents pengguna (aman untuk OneDrive maupun path berspasi)
set "DOCS_DIR="
for /f "usebackq delims=" %%D in (`powershell -NoProfile -Command "[Environment]::GetFolderPath('MyDocuments')" 2^>nul`) do set "DOCS_DIR=%%D"
if not defined DOCS_DIR set "DOCS_DIR=%USERPROFILE%\Documents"
set "DB_DIR=%DOCS_DIR%\KasSekolah\data"

REM Baca override direktori dari queue-dir.cfg jika ada
set "CFG_FILE=%APP_ROOT%\queue-dir.cfg"
if exist "%CFG_FILE%" (
  set "CFG_LINE="
  for /f "usebackq tokens=* delims=" %%L in ("%CFG_FILE%") do (
    if not defined CFG_LINE set "CFG_LINE=%%L"
  )
  if defined CFG_LINE set "DB_DIR=!CFG_LINE!"
)

REM Buat folder database SQLite (rekursif), fallback ke %APPDATA% jika gagal
if not exist "!DB_DIR!" mkdir "!DB_DIR!" >nul 2>&1
if not exist "!DB_DIR!" (
  echo [%DATE% %TIME%] WARN: Gagal membuat folder "!DB_DIR!", beralih ke "%DATA_ROOT%\data">>"%LOG_FILE%"
  set "DB_DIR=%DATA_ROOT%\data"
  if not exist "!DB_DIR!" mkdir "!DB_DIR!" >nul 2>&1
)

REM Cari runtime node.exe: prioritaskan runtime portabel bawaan installer
set "NODE_EXE="
if exist "%APP_ROOT%\runtime\node.exe" set "NODE_EXE=%APP_ROOT%\runtime\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE (
  for /f "usebackq delims=" %%N in (`where node 2^>nul`) do (
    if not defined NODE_EXE set "NODE_EXE=%%N"
  )
)

if not defined NODE_EXE (
  echo [%DATE% %TIME%] ERROR: node.exe tidak ditemukan di runtime maupun sistem.>>"%LOG_FILE%"
  exit /b 1
)

if not exist "%BUNDLE_DIR%\server.mjs" (
  echo [%DATE% %TIME%] ERROR: File "%BUNDLE_DIR%\server.mjs" tidak ditemukan.>>"%LOG_FILE%"
  exit /b 1
)

if not exist "%BUNDLE_DIR%\node_modules\express" (
  echo [%DATE% %TIME%] ERROR: Folder node_modules belum lengkap di "%BUNDLE_DIR%".>>"%LOG_FILE%"
  exit /b 1
)

if not exist "%BUNDLE_DIR%\dist\index.html" (
  echo [%DATE% %TIME%] ERROR: Folder dist\index.html tidak ditemukan di "%BUNDLE_DIR%".>>"%LOG_FILE%"
  exit /b 1
)

set "NODE_ENV=production"
set "PORT=3847"
set "DATA_DIR=!DB_DIR!"
set "SQLITE_QUEUE_DIR=!DB_DIR!"

echo [%DATE% %TIME%] NODE_EXE=!NODE_EXE!>>"%LOG_FILE%"
echo [%DATE% %TIME%] BUNDLE_DIR=%BUNDLE_DIR%>>"%LOG_FILE%"
echo [%DATE% %TIME%] DB_DIR=!DB_DIR!>>"%LOG_FILE%"

cd /d "%BUNDLE_DIR%" || (
  echo [%DATE% %TIME%] ERROR: Gagal masuk ke folder "%BUNDLE_DIR%".>>"%LOG_FILE%"
  exit /b 1
)

"!NODE_EXE!" "server.mjs" >>"%LOG_FILE%" 2>&1
set "EXIT_CODE=%ERRORLEVEL%"
echo [%DATE% %TIME%] Server berhenti dengan kode keluar: %EXIT_CODE%>>"%LOG_FILE%"
exit /b %EXIT_CODE%
