@echo off
setlocal EnableExtensions EnableDelayedExpansion
title Menghentikan Server KasSekolah

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "APP_ROOT=%%~fI"
set "ENV_FILE=%APP_ROOT%\app-bundle\.env"
set "TARGET_PORT="

if exist "%ENV_FILE%" (
  for /f "usebackq delims=" %%V in (`cscript //Nologo "%SCRIPT_DIR%read-env.vbs" "%ENV_FILE%" PORT 2^>nul`) do set "TARGET_PORT=%%V"
  if not defined TARGET_PORT (
    for /f "usebackq delims=" %%V in (`cscript //Nologo "%SCRIPT_DIR%read-env.vbs" "%ENV_FILE%" KS_PORT 2^>nul`) do set "TARGET_PORT=%%V"
  )
)
if not defined TARGET_PORT if defined PORT set "TARGET_PORT=%PORT%"
if not defined TARGET_PORT if defined KS_PORT set "TARGET_PORT=%KS_PORT%"
if not defined TARGET_PORT set "TARGET_PORT=3847"

set "PORT_VALID=0"
for /f "delims=0123456789" %%X in ("!TARGET_PORT!") do set "PORT_VALID=INVALID"
if "!PORT_VALID!"=="INVALID" set "TARGET_PORT=3847"
if !TARGET_PORT! LSS 1 set "TARGET_PORT=3847"
if !TARGET_PORT! GTR 65535 set "TARGET_PORT=3847"

for /f "tokens=5" %%a in ('netstat -ano 2^>nul ^| findstr ":!TARGET_PORT! " ^| findstr "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)
powershell -NoProfile -Command "$conns = Get-NetTCPConnection -LocalPort !TARGET_PORT! -State Listen -ErrorAction SilentlyContinue; foreach ($c in $conns) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1
exit /b 0
