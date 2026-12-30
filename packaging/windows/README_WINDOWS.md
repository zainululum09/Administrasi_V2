# Panduan Installer Windows KasSekolah v2.0.0 (Mode Browser + Auto-Start)

KasSekolah dikemas sebagai **aplikasi web lokal yang tetap dibuka lewat browser** (bukan jendela aplikasi desktop Electron).

Saat installer `KasSekolah-Setup-2.0.0.exe` dipasang di komputer Windows:
- **Server otomatis berjalan diam di latar belakang setiap Windows start** (tanpa jendela hitam CMD) melalui folder Startup pengguna (`KasSekolah Server.lnk`).
- **Shortcut Desktop & Start Menu** memakai ikon `kassekolah.ico`, otomatis menyalakan server secara diam jika belum aktif, lalu **membuka KasSekolah di browser default** (`http://127.0.0.1:3847`).
- **Mode produksi aktif otomatis** (`NODE_ENV=production`) sehingga label bantu / simulasi disembunyikan.
- **Database SQLite utama & antrean aman** disimpan di `Documents\KasSekolah\data` (`kassekolah.sqlite` & `sync_queue.sqlite`) — folder bisa disesuaikan saat wizard instalasi dan tidak ikut terhapus saat update atau uninstall.
- **Log server** tersimpan di `%APPDATA%\KasSekolah\server.log` untuk memudahkan diagnosa jika server gagal aktif.

## Kebutuhan
- **Di komputer target (kasir/admin)**: Windows 10/11 (64-bit) — **TIDAK perlu instal Node.js** karena runtime portabel `node.exe` sudah ikut terpaket otomatis di dalam installer (`{app}\runtime\node.exe`).
- **Di komputer pembuat installer (build)**: Windows + **Node.js 20 LTS atau 22 LTS** (akan disalin otomatis ke `runtime\node.exe`) + **Inno Setup 6** (gratis di `https://jrsoftware.org/isdl.php`).

## Cara Membuat File Installer (`.exe`)
Cukup klik dua kali file:
```
packaging\windows\build-windows.bat
```
File installer akan dihasilkan di:
```
packaging\windows\release\KasSekolah-Setup-2.0.0.exe
```

Isi paket `app-bundle` yang sudah disertakan otomatis:
- Frontend hasil build (`dist/`) & backend (`server.mjs`) + dependensi produksi (`express`, `dotenv`, `zod`, `write-excel-file`) dengan SQLite bawaan Node.js 22 (`node:sqlite`, mode WAL).
- Folder `sync-aapanel/` terbaru (`api_sync.php` dengan dukungan `Authorization` & `X-Sync-Token`, `.htaccess`, `config.example.php`, `schema_mysql.sql`, `README_AAPANEL.md`).
- File `.env.example` dan `DOKUMENTASI_MIGRASI.md`.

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

## Catatan Koneksi Lokal (phpMyAdmin / XAMPP / Sync Localhost)
Jika ingin menarik data dari `http://127.0.0.1/phpmyadmin` atau sinkronisasi ke `http://localhost/sync-aapanel/api_sync.php` di komputer yang sama, buat file `.env` di dalam `%LOCALAPPDATA%\KasSekolah\app-bundle\.env` berisi:
```env
ALLOW_LOCAL_SYNC_TARGET=true
```
(file `.env` tidak akan tertimpa saat update installer), lalu hentikan dan jalankan ulang server KasSekolah.
