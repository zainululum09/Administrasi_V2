@echo off
title Menghentikan Server KasSekolah
for /f "tokens=5" %%a in ('netstat -ano 2^>nul ^| findstr ":3847 " ^| findstr "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)
powershell -NoProfile -Command "$conns = Get-NetTCPConnection -LocalPort 3847 -State Listen -ErrorAction SilentlyContinue; foreach ($c in $conns) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1
exit /b 0
