# Panduan Installer Windows KasSekolah v2.0.0 (Mode Browser + Auto-Start)

KasSekolah dikemas sebagai **aplikasi web lokal yang tetap dibuka lewat browser** (bukan jendela aplikasi desktop Electron).

Saat installer `KasSekolah-Setup-2.0.0.exe` dipasang di komputer Windows:
- **Server otomatis berjalan diam di latar belakang setiap Windows start** (tanpa jendela hitam CMD) melalui folder Startup pengguna (`KasSekolah Server.lnk`).
- **Shortcut Desktop & Start Menu** memakai ikon `kassekolah.ico`, otomatis menyalakan server secara diam jika belum aktif, lalu **membuka KasSekolah di browser default** sesuai `PORT` di `.env` (default `http://127.0.0.1:3847` jika belum diatur).
- **Mode produksi aktif otomatis** (`NODE_ENV=production`) kecuali diubah di `.env`.
- **Database SQLite utama & antrean aman** disimpan di `Documents\KasSekolah\data` (`kassekolah.sqlite` & `sync_queue.sqlite`) — folder bisa disesuaikan saat wizard instalasi dan tidak ikut terhapus saat update atau uninstall.
- **Log server** tersimpan di `%APPDATA%\KasSekolah\server.log` untuk memudahkan diagnosa jika server gagal aktif.

## Kebutuhan
- **Di komputer target (kasir/admin)**: Windows 10/11 (64-bit) — **TIDAK perlu instal Node.js** karena runtime portabel `node.exe` sudah ikut terpaket otomatis di dalam installer (`{app}\runtime\node.exe`).
- **Di komputer pembuat installer (build)**: Windows + **Node.js 20 LTS atau 22 LTS** (akan disalin otomatis ke `runtime\node.exe`) + **Inno Setup 6** (gratis di `https://jrsoftware.org/isdl.php`).

## Cara Membuat File Installer (`.exe`) & Portable Trial (`.zip`)
Cukup klik dua kali file:
```
packaging\windows\build-windows.bat
```
Kedua paket akan dihasilkan di folder `packaging\windows\release\`:
- **Installer (Produksi)**: `KasSekolah-Setup-2.0.0.exe` (auto-start, port `3847`, data di `Documents\KasSekolah\data`)
- **Portable (Trial & Error)**: `KasSekolah-Portable-2.0.0\` dan `KasSekolah-Portable-2.0.0.zip`
  - **100% terisolasi** dari versi Installer: data trial tersimpan di dalam folder `.\data\`, port default `3947`, tanpa auto-start, dan tanpa menyalin `.env` produksi.
  - Dilengkapi `Jalankan-KasSekolah-Portable.bat`, `Hentikan-KasSekolah-Portable.bat`, dan `Reset-Data-Trial.bat` untuk mengulang uji coba dari awal.

Isi paket `app-bundle` yang sudah disertakan otomatis:
- Frontend hasil build (`dist/`) & backend (`server.mjs`) + dependensi produksi (`express`, `dotenv`, `zod`, `write-excel-file`) dengan SQLite bawaan Node.js 22 (`node:sqlite`, mode WAL).
- Folder `sync-aapanel/` terbaru (`api_sync.php` dengan dukungan `Authorization` & `X-Sync-Token`, `.htaccess`, `config.example.php`, `schema_mysql.sql`, `README_AAPANEL.md`).
- File `.env.example`, `DOKUMENTASI_MIGRASI.md`, serta `.env` (khusus Installer — jika ada di `packaging/windows/.env` atau root `.env` saat menjalankan `build-windows.bat`).

## Opsi Menjalankan Tanpa Installer (Langsung dari Folder Proyek)
Jika tidak ingin membuat installer `.exe`, jalankan:
```
packaging\windows\start-browser.bat
```
Skrip ini akan membuild jika belum ada, menyalakan server produksi di `http://127.0.0.1:3000`, menunggu server siap, lalu membukanya di browser default.

## Menghentikan Server Latar Belakang
Jalankan `Hentikan Server KasSekolah` dari Start Menu (atau `packaging\windows\scripts\stop-server.bat`).

## Fitur Utama Versi 2.0.0
- Sidebar tetap (fixed) berwarna dengan submenu lipat untuk **Arus Kas**, **Laporan**, dan **Pengaturan**.
- Nama aplikasi dapat diubah dari **Pengaturan → Profil & Logo**.
- Sesi login bertahan saat reload (`F5`) menggunakan cookie `HttpOnly`.
- Tombol **Impor Excel Siswa** dan **Impor Excel Kelas** terpisah jelas beserta **Template Excel (.xlsx)**, **Export Mapping Kelas dengan dropdown asli (Kelas & TA >= aktif)**, dan **Ekspor Excel**.
- Tab **Kelas** di **Data Master** (CRUD nama kelas independen dari Tahun Ajaran).
- Menu **Optimasi & Arsip** (khusus Super Admin): statistik SQLite, `VACUUM`, dan arsip/pulihkan per Tahun Ajaran (`data/archives/`).
- Sinkronisasi cloud dengan **banner peringatan tetap, modal overlay untuk snapshot/restore, konfirmasi tutup tab (`beforeunload`), live update antrean, dan progress bar**.
- Migrasi data lama (`id_kelas | kelas`), filter jenjang/angkatan, serta **modal overlay progres *real-time* + checklist tabel** yang tidak bisa ditutup selama berjalan.

## Catatan Printer Thermal 80mm
- Pasang driver printer thermal 80mm di Windows dan atur ukuran kertas ke `80mm x 297mm` (atau roll).
- Pada dialog cetak browser, pilih **Margins: None** dan nonaktifkan **Headers and footers** agar lebar struk presisi.

## Pengaturan `.env` (Sebelum Build & Setelah Instalasi)
- **Sebelum `build-windows.bat`**: letakkan `.env` di `packaging/windows/.env` (prioritas utama) atau di root proyek (`.env`). `prepare-bundle.cjs` akan menyalinnya ke `app-bundle/.env`.
- **Setelah instalasi**: semua konfigurasi (`PORT`, `NODE_ENV`, `DATA_DIR`, `SQLITE_QUEUE_DIR`, `ALLOW_LOCAL_SYNC_TARGET`, `SYNC_API_TOKEN`, dll.) dibaca dari `%LOCALAPPDATA%\KasSekolah\app-bundle\.env`. Saat update/install ulang, file `.env` yang sudah ada di PC target **tidak akan tertimpa**.
- Skrip `run-server.bat`, `open-kassekolah.vbs`, dan `stop-server.bat` otomatis mengikuti `PORT` dari `.env` (default `3847` jika kosong).

Contoh isi `.env` untuk mengubah port dan mengizinkan koneksi lokal (phpMyAdmin / XAMPP / Sync Localhost):
```env
PORT=3005
ALLOW_LOCAL_SYNC_TARGET=true
```
Setelah mengubah `.env`, hentikan lalu jalankan ulang server KasSekolah agar pengaturan baru aktif.

