@echo off
title Build Installer ^& Portable KasSekolah v2.0.0
echo ======================================================
echo   1/4 Membangun Frontend ^& Backend KasSekolah v2.0.0...
echo ======================================================
cd /d "%~dp0..\.."
call npm install
if errorlevel 1 goto err
call npm run build
if errorlevel 1 goto err

echo ======================================================
echo   2/4 Menyiapkan Paket Server Lokal (app-bundle)...
echo ======================================================
cd /d "%~dp0"
node prepare-bundle.cjs
if errorlevel 1 goto err

if not exist "%~dp0runtime\node.exe" (
  echo.
  echo [ERROR] File runtime\node.exe tidak ditemukan.
  echo Pastikan build-windows.bat dijalankan di komputer Windows dengan Node.js terpasang.
  goto err
)

echo ======================================================
echo   3/4 Membuat Versi Portable Trial ^& Error (.zip)...
echo ======================================================
node prepare-portable.cjs
if errorlevel 1 goto err

set "PORTABLE_DIR=%~dp0release\KasSekolah-Portable-2.0.0"
set "PORTABLE_ZIP=%~dp0release\KasSekolah-Portable-2.0.0.zip"
if exist "%PORTABLE_ZIP%" del /f /q "%PORTABLE_ZIP%" >nul 2>&1
powershell -NoProfile -Command "Compress-Archive -Path '%PORTABLE_DIR%' -DestinationPath '%PORTABLE_ZIP%' -Force"
if errorlevel 1 (
  echo [WARN] Gagal mengompres ZIP otomatis. Folder portable tetap tersedia di:
  echo %PORTABLE_DIR%
) else (
  echo Portable ZIP siap di: %PORTABLE_ZIP%
)

echo ======================================================
echo   4/4 Membuat Installer Windows (.exe) via Inno Setup...
echo ======================================================
set "ISCC="
if exist "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" set "ISCC=C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
if exist "C:\Program Files\Inno Setup 6\ISCC.exe" set "ISCC=C:\Program Files\Inno Setup 6\ISCC.exe"
if not defined ISCC (
  where iscc >nul 2>&1
  if not errorlevel 1 set "ISCC=iscc"
)

if not defined ISCC (
  echo.
  echo [INFO] Inno Setup 6 belum terpasang — Installer (.exe) dilewati.
  echo Unduh gratis di: https://jrsoftware.org/isdl.php
  echo Paket app-bundle siap di : %~dp0app-bundle
  echo Versi Portable siap di   : %PORTABLE_DIR%
  if exist "%PORTABLE_ZIP%" echo Arsip Portable siap di   : %PORTABLE_ZIP%
  pause
  exit /b 1
)

"%ISCC%" "%~dp0kassekolah.iss"
if errorlevel 1 goto err

echo.
echo ======================================================
echo   SELESAI! Kedua paket Windows v2.0.0 siap:
echo ======================================================
echo   Installer : %~dp0release\KasSekolah-Setup-2.0.0.exe
echo   Portable  : %PORTABLE_DIR%
if exist "%PORTABLE_ZIP%" echo   Arsip ZIP : %PORTABLE_ZIP%
echo ======================================================
pause
exit /b 0

:err
echo.
echo TERJADI KESALAHAN SAAT BUILD. Periksa pesan di atas.
pause
exit /b 1
