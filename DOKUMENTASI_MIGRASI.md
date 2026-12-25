# Dokumentasi Perubahan & Migrasi — Aplikasi Lama ke KasSekolah

Dokumen ini merangkum seluruh perubahan arsitektur, struktur database, daftar menu beserta fungsinya, hak akses, format cetak/Excel, serta panduan penarikan data dari aplikasi lama (**PHP Native + MySQL**) ke **KasSekolah**.

---

## 1. Perbandingan Arsitektur

| Aspek | Aplikasi Lama (`administrasi`) | Aplikasi Baru (`KasSekolah`) |
| :--- | :--- | :--- |
| **Antarmuka (Frontend)** | PHP render server-side, tampilan kaku | React 19 + TypeScript + Tailwind CSS v4 (responsif, modern, transisi halus) |
| **Server / Backend** | PHP Native + MySQL langsung | Node.js + Express (`server.ts`) + validasi input Zod |
| **Penyimpanan Utama** | Langsung bergantung pada MySQL server | **Offline-first** lokal (`data/kassekolah.db.json`) agar transaksi tetap lancar tanpa internet |
| **Backup & Restore Cloud** | Backup manual phpMyAdmin | Sinkronisasi otomatis di belakang layar ke **PHP + MySQL (aaPanel)** dengan pilihan interval (menit, jam, hari, atau manual) |
| **Keamanan Password & Sesi** | Password/sesi PHP lama | Hash `scrypt` dengan salt acak + sesi Bearer token di memori (tanpa `localStorage`) |
| **Hapus Data Keuangan** | Hapus permanen (rawan selisih) | *Soft delete* (`deleted_at`) sehingga riwayat & backup tetap terjaga |
| **Impor / Ekspor** | CSV / HTML tabel sederhana | **Excel asli (`.xlsx`)** dengan sheet `Referensi Kode` otomatis |
| **Pengemasan Desktop** | Wajib jalankan XAMPP manual | Modul packaging Windows installer tersedia di folder `packaging/` |

---

## 2. Perubahan & Normalisasi Struktur Database

1. **Penggabungan Kode SPP**
   - Pada aplikasi lama terdapat kode terpisah `SP` dan `SPP`.
   - Di KasSekolah keduanya disatukan menjadi satu kode **`SPP`** (`is_spp = true`) agar pelaporan bulanan dan validasi anti-dobel bayar akurat.
2. **Perampingan Tabel `siswa`**
   - Kolom lama yang mayoritas kosong (nama/pekerjaan orang tua, alamat panjang, foto kosong, dll.) **dihapus**.
   - Field inti yang dipertahankan: `nis`, `nama`, `id_jenjang`, `kelas`, `spp_nominal`, `angkatan`, `ttl`, `kelamin`, `created_at`, `updated_at`, `deleted_at`.
3. **Status Aktif/Nonaktif Jenjang (`jenjang.is_active`)**
   - Ditambahkan toggle **Aktif / Nonaktif** per jenjang tanpa menghapus riwayat transaksi lama yang sudah pernah memakai jenjang tersebut.
4. **Standarisasi Bulan Akademik & Nomor Kwitansi**
   - Bulan SPP dinormalisasi ke kode akademik **`001A` (Juli) s/d `012L` (Juni)**.
   - Nomor struk otomatis berformat **`KW-YYYYMMDD-XXXX`**.
5. **Kolom Sinkronisasi & Audit**
   - Setiap entitas transaksi & siswa memiliki `id` unik (UUID / deterministik saat migrasi), `updated_at`, `deleted_at`, serta antrean `sync_queue` untuk dikirim ke server aaPanel saat online.
   - `audit_logs` dibatasi retensi (maks. 1.000 entri terbaru + tombol **Bersihkan Log Lama** untuk Super Admin) agar ukuran database dan backup tetap ringan.

---

## 3. Daftar Lengkap Menu, Submenu & Fungsinya

### A. Ringkasan / Info SPP Saya
- **Untuk Staf (`Super Admin`, `Admin`, `Bendahara`, `Kepala Sekolah`)**: Ringkasan pemasukan & pengeluaran hari ini, saldo bersih, grafik/rekap per jenjang, status antrean sinkronisasi, dan akses cepat ke kasir.
- **Untuk Role `Siswa`**: Portal pribadi **Info SPP Saya** — menampilkan status lunas/belum per bulan dan riwayat pembayaran **milik siswa tersebut saja**, dilengkapi tombol cetak **Hari** dan **Detail**.

### B. Kasir Pembayaran
- Pencarian cepat siswa berdasarkan NIS / nama / kelas.
- Status kartu SPP 12 bulan (Juli–Juni) dengan deteksi otomatis bulan yang sudah lunas agar tidak terbayar ganda.
- Keranjang multi-item (gabung beberapa bulan SPP + pos pembayaran lain dalam satu struk).
- Panel **Transaksi Terakhir (Last Transaction)** untuk melihat & mencetak ulang transaksi terakhir yang baru diproses.
- **Riwayat Transaksi Siswa** dilengkapi pagination (`10`, `25`, `50`, `100`, `Semua`) serta **2 tombol cetak terpisah**:
  - **Hari**: menggabungkan seluruh transaksi siswa pada tanggal tersebut (setara `cetak_kwitansi_hari.php`).
  - **Detail**: mencetak struk untuk **1 item transaksi** saja.
- Opsi pembatalan item transaksi (*soft delete*) khusus `Super Admin`, `Admin`, dan `Bendahara`.

### C. Data Siswa
- Daftar siswa lengkap dengan filter pencarian, jenjang (menampilkan penanda nonaktif bila ada), kelas, dan pagination dropdown (`10`, `25`, `50`, `100`, `Semua`).
- Tambah / ubah / hapus siswa (khusus `Super Admin`, `Admin`, `Tata Usaha`).
- **Download Template Excel (`.xlsx`)**:
  - Template **Data Siswa** (2 sheet: `Data Siswa` & `Referensi Kode`).
  - Template **Mapping Kelas** (2 sheet: `Mapping Kelas` & `Referensi Kode`).
- **Impor Excel (`.xlsx` / `.csv`)** untuk Data Siswa & Mapping Kelas massal.
- **Ekspor Excel (`.xlsx`)** seluruh data siswa.

### D. Arus Kas *(Menu Induk dengan Submenu)*
1. **Pengeluaran**: Pencatatan belanja operasional/kasbon/unit jenjang (`PU`, `KB`, `P2`, `MI`, `MP`, `MA`, `MK`), filter rentang tanggal, pagination tabel, dan hapus aman.
2. **Pemasukan**: Pencatatan pemasukan non-siswa (`KB` Kembalian, `LL` Lain-Lain), filter rentang tanggal, pagination tabel, dan hapus aman.

### E. Pusat Laporan *(5 Modul Lengkap Sesuai Repository Lama)*
Seluruh laporan dapat dicetak **A4** (dengan kop logo yayasan dan satu kolom pengesahan **Bendahara / Admin**), **Thermal 80mm**, serta diekspor ke **Excel (`.xlsx`)**:
1. **Keseluruhan**:
   - **Total Harian** *(layout sama persis seperti `laporantoday.php`)*: tabel Pengeluaran, kotak berjajar per Jenjang (SPP di urutan atas + tiap pos > 0 + subtotal `+`), kotak Pemasukan Lain, dan baris **Selisih : Pemasukan − Pengeluaran = Hasil**.
   - **Transaksi Harian**.
   - **Transaksi Periode**.
   - **Keseluruhan Bulanan**.
2. **Pembayaran SPP**:
   - **Per Kelas (Matriks 12 bulan)** dilengkapi pagination (`10`, `25`, `50`, `100`, `Semua`).
   - **Per NIS**.
   - **Per Tanggal Bayar**.
3. **Pembayaran Lain**: Filter per Tanggal Bayar, Per Kelas, atau Per NIS + filter jenis bayar & jenjang.
4. **Keluar Masuk**: Laporan Pengeluaran & Laporan Pemasukan Lain per periode dan kategori.
5. **Data Siswa**: Filter angkatan, jenjang, dan kelas lengkap dengan total potensi SPP/bulan.

### F. Sinkronisasi (aaPanel / Localhost PHP)
- Status koneksi Online / Offline & jumlah antrean perubahan (`pending`, `gagal`, `terkirim`).
- Pengaturan URL endpoint `api_sync.php`, token API, mode simulasi offline, dan **interval sinkronisasi otomatis** (`Manual`, `1m`, `5m`, `15m`, `30m`, `1h`, `6h`, `1d`, `3d`, `7d`).
- Tombol **Sync Sekarang**, **Backup Penuh**, **Restore dari Cloud** (untuk pindah komputer), serta unduh backup JSON lokal.
- Unduh langsung paket file server (`api_sync.php`, `config.example.php`, `schema_mysql.sql`, `README_AAPANEL.md`).

### G. Pengaturan & Audit
1. **Profil & Logo** *(Super Admin)*: Ganti nama sekolah, header kop, alamat, telepon, catatan kaki kwitansi, dan **unggah Logo Yayasan (PNG/JPG/WebP)** yang otomatis diterapkan ke sidebar header, favicon browser, halaman login, laporan A4, dan kwitansi thermal 80mm.
2. **Data Master** *(Super Admin, Admin)*: Kelola `Jenis Bayar`, `Jenis Masuk`, `Jenis Keluar`, `Jenjang` (dengan **toggle Aktif/Nonaktif**), dan `Tahun Ajaran`.
3. **Pengguna** *(Super Admin, Admin)*: Kelola akun 6 role tetap + tautan NIS untuk akun `Siswa` + pagination.
4. **Audit Log** *(Super Admin, Admin, Kepsek)*: Pantau riwayat aktivitas dengan pagination. Super Admin memiliki kontrol **Bersihkan Log Lama** (`> 90 hari`, `> 180 hari`, `> 1 tahun`).
5. **Migrasi Data Lama** *(Khusus Super Admin)*: Tarik data dari aplikasi lama via **phpMyAdmin langsung** atau **File Dump `.sql` / `.json`** (kredensial tidak pernah disimpan ke DB).
6. **Ubah Password** *(Semua Role)*: Mengganti password akun masing-masing.

---

## 4. Matriks Hak Akses (6 Role Tetap)

| Fitur / Menu | Super Admin | Admin | Bendahara | Kepsek | Tata Usaha | Siswa |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Ringkasan / Dashboard | Ya | Ya | Ya | Ya | — | Portal Pribadi |
| Kasir Pembayaran & Transaksi | Ya | Ya | Ya | — | — | — |
| Data Siswa (Lihat) | Ya | Ya | Ya | Ya | Ya | — |
| Data Siswa (Tambah/Edit/Impor) | Ya | Ya | — | — | Ya | — |
| Arus Kas (Lihat) | Ya | Ya | Ya | Ya | — | — |
| Arus Kas (Input/Hapus) | Ya | Ya | Ya | — | — | — |
| Pusat Laporan & Ekspor Excel | Ya | Ya | Ya | Ya | — | — |
| Sinkronisasi (Lihat Status) | Ya | Ya | Ya | Ya | — | — |
| Sinkronisasi (Konfig/Restore) | Ya | Ya | — | — | — | — |
| Profil & Logo Yayasan | Ya | — | — | — | — | — |
| Data Master & Pengguna | Ya | Ya | — | — | — | — |
| Audit Log (Lihat) | Ya | Ya | — | Ya | — | — |
| Audit Log (Bersihkan Log Lama) | Ya | — | — | — | — | — |
| **Migrasi Data Lama (phpMyAdmin)** | **Ya** | — | — | — | — | — |

---

## 5. Panduan Penarikan Data dari Aplikasi Lama

Fitur ini berada di **Pengaturan → Migrasi Data Lama** dan **hanya dapat diakses oleh `Super Admin`**.

### Jaminan Keamanan Kredensial
- URL phpMyAdmin, Username, Password, dan Nama Database **tidak disimpan** di database lokal, file konfigurasi, maupun log audit.
- Seluruh koneksi berjalan sementara di memori selama satu proses penarikan, lalu kolom password langsung dikosongkan otomatis setelah selesai.

### Opsi 1 — Tarik Langsung dari phpMyAdmin
1. Buka **Pengaturan → Migrasi Data Lama → Tarik Langsung phpMyAdmin**.
2. Isi:
   - **URL phpMyAdmin** (misal `https://server-lama.sch.id/phpmyadmin` atau `http://127.0.0.1/phpmyadmin`).
   - **Username** (misal `root`).
   - **Password** (boleh dikosongkan untuk XAMPP lokal tanpa password).
   - **DB Name** (nama database aplikasi lama).
   > *Catatan lokal*: Jika menarik dari `localhost` / IP LAN, jalankan KasSekolah secara lokal dengan `ALLOW_LOCAL_SYNC_TARGET=true` pada file `.env`.
3. Klik **Cek & Ambil Daftar Tabel**.
4. Sistem menampilkan seluruh tabel yang ditemukan di database lama beserta estimasi baris dan rekomendasi pemetaan ke tabel baru.
5. **Centang tabel** yang ingin diambil (sesuaikan dropdown tujuan jika ada nama tabel berbeda).
6. *(Opsional)* Centang *Masukkan hasil migrasi ke antrean sinkronisasi cloud aaPanel* bila ingin langsung disiapkan untuk backup cloud.
7. Klik **Tarik & Sesuaikan**. Sistem otomatis melakukan penyesuaian struktur (`SP → SPP`, perampingan kolom siswa, konversi bulan `001A–012L`, `is_active` jenjang, UUID, `updated_at`, dan `deleted_at`) lalu menampilkan ringkasan hasil.

### Opsi 2 — Unggah File Dump (`.sql` / `.json`)
Gunakan opsi ini jika phpMyAdmin lama berada di jaringan tertutup/firewall atau tidak bisa dijangkau dari server aplikasi:
1. Di phpMyAdmin lama, pilih database → **Export** → format **SQL** atau **JSON** (pastikan opsi **Data** aktif) → unduh file.
2. Buka **Pengaturan → Migrasi Data Lama → Unggah File Dump (.sql / .json)**.
3. Pilih file dump tersebut → ceklis tabel & periksa pemetaan → klik **Tarik & Sesuaikan**.

### Penyesuaian Otomatis Saat Migrasi

| Tabel Lama | Target Baru | Penyesuaian Otomatis |
| :--- | :--- | :--- |
| `jenjang` | `jenjang` | Menambahkan status `is_active = true` bila belum ada |
| `tahun` / `tahun_ajaran` | `tahun_ajaran` | Menormalisasi kode `THxxxx` dan label tahun |
| `jenis_bayar` | `jenis_bayar` | Menggabungkan kode lama `SP` → `SPP` |
| `jenis_masuk` / `jenis_keluar` | `jenis_masuk` / `jenis_keluar` | Menyelaraskan kode & nominal default |
| `siswa` | `siswa` | Menghapus kolom orang tua/alamat/foto kosong; menormalisasi L/P, angkatan, tanggal |
| `kelas_siswa` | `kelas_siswa` | Memetakan riwayat kelas per tahun ajaran dengan ID deterministik |
| `pembayaran` / `bayar` / `spp` | `pembayaran` | Menyatukan `SP → SPP`, mengubah nama/angka bulan ke `001A–012L`, membuat kode struk & anti-duplikat |
| `pemasukan` / `pengeluaran` | `pemasukan` / `pengeluaran` | Menambahkan ID unik stabil, `updated_at`, dan `deleted_at = null` |
| `profil` / `setting` / `sekolah` | `school_profile` | Memperbarui informasi sekolah tanpa menimpa logo yayasan aktif |
