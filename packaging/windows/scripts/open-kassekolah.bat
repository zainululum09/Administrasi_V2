@echo off
title Membuka KasSekolah
set "SCRIPT_DIR=%~dp0"
set "URL=http://127.0.0.1:3847"

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel% equ 0 goto openbrowser

wscript.exe "%SCRIPT_DIR%start-server-hidden.vbs"
set /a tries=0

:waitloop
set /a tries+=1
timeout /t 1 /nobreak >nul
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel% equ 0 goto openbrowser
if %tries% lss 20 goto waitloop

:openbrowser
start "" "%URL%"
exit /b 0
