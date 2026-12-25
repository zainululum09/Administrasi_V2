# Panduan Membuat Installer Windows (`.exe`) KasSekolah

Konfigurasi di folder ini menggunakan **Electron + electron-builder (NSIS)** sehingga aplikasi web KasSekolah dan server Node.js lokalnya dikemas menjadi **satu file installer Windows** (`KasSekolah-Setup-1.0.0.exe`).

## Kebutuhan
- Windows 10/11 (64-bit)
- Node.js 20 LTS atau 22 LTS

## Cara Build (Paling Mudah)
Cukup klik dua kali file:
```
packaging\windows\build-windows.bat
```
Setelah selesai, file installer siap pakai akan muncul di:
```
packaging\windows\release\KasSekolah-Setup-1.0.0.exe
```

## Cara Build Manual via Terminal
```bat
:: 1. Di folder utama proyek
npm install
npm run build

:: 2. Di folder packaging/windows
cd packaging\windows
npm install
npm run dist:win
```

## Lokasi Database Lokal di Windows
Data transaksi lokal otomatis disimpan di folder aman pengguna Windows (tidak terhapus saat update atau install ulang aplikasi):
```
%APPDATA%\kassekolah-desktop\data\kassekolah.db.json
```

## Catatan Printer Thermal 80mm
- Pasang driver printer thermal 80mm di Windows dan set ukuran kertas default ke `80mm x 297mm` (atau roll).
- Pada jendela cetak browser/Electron, pilih **Margins: None** dan nonaktifkan **Headers and footers** agar hasil cetak presisi.
- Untuk cetak diam (*silent print*) ke printer default, Electron preload sudah menyediakan helper `window.kasSekolahDesktop.printReceipt({ silent: true })`.
