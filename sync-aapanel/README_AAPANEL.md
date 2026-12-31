# Panduan Pemasangan Endpoint Sinkronisasi PHP (aaPanel & Localhost)

Folder `sync-aapanel/` ini digunakan sebagai tujuan **backup otomatis** dan **restore saat pindah komputer** dari aplikasi KasSekolah.

## 1. Uji Coba Cepat di Localhost (XAMPP / Laragon / PHP CLI)
1. Buat database MySQL bernama `kassekolah_cloud` melalui phpMyAdmin.
2. Impor file `schema_mysql.sql`.
3. Salin `config.example.php` menjadi `config.php`, sesuaikan `db_user`, `db_pass`, dan isi `api_token` acak minimal 32 karakter.
4. Jalankan server PHP lokal:
   ```bash
   cd sync-aapanel
   php -S 127.0.0.1:8088
   ```
5. Pada aplikasi KasSekolah lokal, set `.env`:
   ```env
   ALLOW_LOCAL_SYNC_TARGET=true
   SYNC_API_TOKEN=<token_yang_sama_dengan_config.php>
   ```
6. Buka menu **Sinkronisasi** di KasSekolah → isi URL `http://127.0.0.1:8088/api_sync.php` → pilih interval → klik **Simpan** → **Backup Penuh** / **Sync Sekarang**.

## 2. Pasang di Server aaPanel (Produksi)
1. Buat Website PHP baru di aaPanel (aktifkan **SSL / HTTPS** Let's Encrypt).
2. Buat database MySQL baru di menu **Databases** aaPanel, lalu impor `schema_mysql.sql`.
3. Upload `api_sync.php` dan `config.php` ke folder web (disarankan di subdomain khusus, mis. `https://sync.sekolahanda.sch.id/api_sync.php`).
4. Pastikan header `Authorization` diteruskan oleh Nginx/Apache (umumnya default aktif; untuk Apache sudah disertakan file `.htaccess`, dan `api_sync.php` juga menerima header cadangan `X-Sync-Token`).
5. Di PC Windows KasSekolah, masukkan URL HTTPS tersebut dan token yang sama di menu **Sinkronisasi**.
6. Saat ganti PC baru: instal KasSekolah → buka menu **Sinkronisasi** → isi URL & token → klik **Restore dari Cloud**.

## 3. Troubleshooting HTTP 401
- Pastikan `api_token` di `config.php` **sudah diganti** (bukan `GANTI_DENGAN_TOKEN_ACAK_MINIMAL_32_KARAKTER`) dan tidak kosong.
- Pastikan nilai `api_token` di `config.php` **sama persis** dengan **Token API** di menu **Sinkronisasi** KasSekolah (atau `SYNC_API_TOKEN` di `.env`).
- Jika memakai Apache/XAMPP, salin ulang `api_sync.php` terbaru dan file `.htaccess` ke folder `htdocs/sync-aapanel/`.

## 4. Pembaruan Skema MySQL Lama (aaPanel)
Jika database MySQL cloud sudah terpasang dari versi sebelumnya, jalankan perintah SQL berikut di phpMyAdmin agar `kode_sekolah` per jenjang, `app_name`, dan pengaturan cetak ikut tersinkronisasi:
```sql
ALTER TABLE `school_profile`
  ADD COLUMN `app_name` VARCHAR(80) NOT NULL DEFAULT 'KasSekolah' AFTER `id`,
  ADD COLUMN `print_settings_json` MEDIUMTEXT NULL AFTER `logo_url`;

ALTER TABLE `jenjang`
  ADD COLUMN `kode_sekolah` VARCHAR(12) NOT NULL DEFAULT '0000' AFTER `nama`;
```
