@echo off
title Build Installer KasSekolah (Windows)
echo ============================================
echo   1/3 Membangun Frontend & Backend Lokal...
echo ============================================
cd /d "%~dp0..\.."
call npm install
if errorlevel 1 goto err
call npm run build
if errorlevel 1 goto err

echo ============================================
echo   2/3 Menyiapkan Dependensi Electron...
echo ============================================
cd /d "%~dp0"
call npm install
if errorlevel 1 goto err

echo ============================================
echo   3/3 Membuat Installer KasSekolah (.exe)...
echo ============================================
call npm run dist:win
if errorlevel 1 goto err

echo.
echo SELESAI! File installer berada di:
echo %~dp0release\
pause
exit /b 0

:err
echo.
echo TERJADI KESALAHAN SAAT BUILD. Periksa log di atas.
pause
exit /b 1
