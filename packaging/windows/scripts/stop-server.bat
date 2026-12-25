@echo off
title Menghentikan Server KasSekolah
powershell -NoProfile -Command "$conns = Get-NetTCPConnection -LocalPort 3847 -State Listen -ErrorAction SilentlyContinue; foreach ($c in $conns) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1
exit /b 0
