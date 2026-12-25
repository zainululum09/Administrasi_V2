# Panduan Installer Windows KasSekolah (Mode Browser + Auto-Start)

KasSekolah dikemas sebagai **aplikasi web lokal yang tetap dibuka lewat browser** (bukan jendela aplikasi desktop Electron).

Saat installer `KasSekolah-Setup-1.0.0.exe` dipasang di komputer Windows:
- **Server otomatis berjalan di latar belakang setiap Windows start** (tanpa jendela hitam CMD) melalui folder Startup pengguna (`KasSekolah Server.lnk`).
- **Shortcut Desktop & Start Menu** otomatis menjalankan server jika belum aktif, lalu **membuka KasSekolah di browser default** (`http://127.0.0.1:3847`).
- **Data lokal aman** disimpan di `%APPDATA%\KasSekolah\data\kassekolah.db.json` (tidak ikut terhapus saat update atau uninstall).

## Kebutuhan
- **Di komputer target (kasir/admin)**: Windows 10/11 (64-bit) + **Node.js 20 LTS atau 22 LTS**.
- **Di komputer pembuat installer (build)**: tambahan **Inno Setup 6** (gratis di `https://jrsoftware.org/isdl.php`).

## Cara Membuat File Installer (`.exe`)
Cukup klik dua kali file:
```
packaging\windows\build-windows.bat
```
File installer akan dihasilkan di:
```
packaging\windows\release\KasSekolah-Setup-1.0.0.exe
```

## Opsi Menjalankan Tanpa Installer (Langsung dari Folder Proyek)
Jika tidak ingin membuat installer `.exe`, jalankan:
```
packaging\windows\start-browser.bat
```
Skrip ini akan membuild pertama kali, menyalakan server di `http://127.0.0.1:3000`, dan membukanya di browser default.

## Menghentikan Server Latar Belakang
Jalankan `Hentikan Server KasSekolah` dari Start Menu (atau `packaging\windows\scripts\stop-server.bat`).

## Catatan Printer Thermal 80mm
- Pasang driver printer thermal 80mm di Windows dan atur ukuran kertas ke `80mm x 297mm` (atau roll).
- Pada dialog cetak browser, pilih **Margins: None** dan nonaktifkan **Headers and footers** agar lebar struk presisi.

## Catatan Migrasi dari phpMyAdmin Lokal (XAMPP)
Jika ingin menarik data dari `http://127.0.0.1/phpmyadmin` di komputer yang sama, tambahkan file `.env` di dalam `%LOCALAPPDATA%\KasSekolah\app-bundle\.env` berisi:
```env
ALLOW_LOCAL_SYNC_TARGET=true
```
lalu hentikan dan jalankan ulang server KasSekolah.
