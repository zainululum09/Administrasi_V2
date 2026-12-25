@echo off
title KasSekolah (Mode Browser)
cd /d "%~dp0..\.."

if not exist "node_modules" (
  echo Menginstal dependensi pertama kali...
  call npm install
)

if not exist "dist\index.html" (
  echo Membuild aplikasi pertama kali...
  call npm run build
)

echo Menjalankan server lokal KasSekolah di http://127.0.0.1:3000 ...
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:3000"
call npm start
