@echo off
title Build Installer KasSekolah v2.0.0 (Mode Browser + Auto-Start Windows)
echo ======================================================
echo   1/3 Membangun Frontend ^& Backend KasSekolah v2.0.0...
echo ======================================================
cd /d "%~dp0..\.."
call npm install
if errorlevel 1 goto err
call npm run build
if errorlevel 1 goto err

echo ======================================================
echo   2/3 Menyiapkan Paket Server Lokal (app-bundle)...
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
echo   3/3 Membuat Installer Windows (.exe) via Inno Setup...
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
  echo [INFO] Inno Setup 6 belum terpasang.
  echo Unduh gratis di: https://jrsoftware.org/isdl.php
  echo Setelah terpasang, jalankan ulang build-windows.bat.
  echo Paket app-bundle sudah siap di: %~dp0app-bundle
  pause
  exit /b 1
)

"%ISCC%" "%~dp0kassekolah.iss"
if errorlevel 1 goto err

echo.
echo SELESAI! Installer browser-mode v2.0.0 siap di:
echo %~dp0release\KasSekolah-Setup-2.0.0.exe
pause
exit /b 0

:err
echo.
echo TERJADI KESALAHAN SAAT BUILD. Periksa pesan di atas.
pause
exit /b 1
