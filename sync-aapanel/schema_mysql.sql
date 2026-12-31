-- Skema MySQL / MariaDB Cloud Backup & Restore (KasSekolah)
-- Cocok untuk aaPanel (MySQL 5.7+ / MariaDB 10.4+) atau localhost XAMPP/Laragon.
-- Struktur dirampingkan: kolom orang tua/alamat/foto kosong dihapus & SP digabung ke SPP.

CREATE TABLE IF NOT EXISTS `school_profile` (
  `id` TINYINT PRIMARY KEY,
  `app_name` VARCHAR(80) NOT NULL DEFAULT 'KasSekolah',
  `nama_sekolah` VARCHAR(120) NOT NULL,
  `alamat_singkat` VARCHAR(180) DEFAULT '',
  `telepon` VARCHAR(40) DEFAULT '',
  `header_kop` VARCHAR(120) DEFAULT '',
  `footer_kwitansi` VARCHAR(180) DEFAULT '',
  `logo_url` MEDIUMTEXT NULL,
  `print_settings_json` MEDIUMTEXT NULL,
  `updated_at` DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `jenjang` (
  `id` VARCHAR(10) PRIMARY KEY,
  `nama` VARCHAR(80) NOT NULL,
  `kode_sekolah` VARCHAR(12) NOT NULL DEFAULT '0000',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `kelas` (
  `id` VARCHAR(30) PRIMARY KEY,
  `nama` VARCHAR(60) NOT NULL,
  `id_jenjang` VARCHAR(12) NOT NULL DEFAULT '',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `tahun_ajaran` (
  `id` VARCHAR(12) PRIMARY KEY,
  `label` VARCHAR(40) NOT NULL,
  `is_active` TINYINT(1) DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `jenis_bayar` (
  `id` VARCHAR(10) PRIMARY KEY,
  `nama` VARCHAR(80) NOT NULL,
  `nominal_default` BIGINT NOT NULL DEFAULT 0,
  `ket` VARCHAR(120) DEFAULT '',
  `is_spp` TINYINT(1) DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `jenis_masuk` (
  `id` VARCHAR(10) PRIMARY KEY,
  `nama` VARCHAR(80) NOT NULL,
  `nominal_default` BIGINT NOT NULL DEFAULT 0,
  `ket` VARCHAR(120) DEFAULT ''
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `jenis_keluar` (
  `id` VARCHAR(10) PRIMARY KEY,
  `nama` VARCHAR(80) NOT NULL,
  `nominal_default` BIGINT NOT NULL DEFAULT 0,
  `ket` VARCHAR(120) DEFAULT ''
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `siswa` (
  `nis` VARCHAR(30) PRIMARY KEY,
  `nama` VARCHAR(120) NOT NULL,
  `id_jenjang` VARCHAR(10) NOT NULL,
  `kelas` VARCHAR(40) NOT NULL,
  `spp_nominal` BIGINT NOT NULL DEFAULT 0,
  `angkatan` INT NOT NULL,
  `ttl` VARCHAR(100) DEFAULT '',
  `kelamin` CHAR(1) DEFAULT '',
  `created_at` DATE NULL,
  `updated_at` DATETIME NOT NULL,
  `deleted_at` DATETIME NULL,
  INDEX `idx_siswa_updated` (`updated_at`),
  INDEX `idx_siswa_jenjang` (`id_jenjang`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `kelas_siswa` (
  `id` VARCHAR(64) PRIMARY KEY,
  `nis` VARCHAR(30) NOT NULL,
  `id_tahun` VARCHAR(12) NOT NULL,
  `nama_kelas` VARCHAR(40) NOT NULL,
  `tgl_upload` DATE NULL,
  `updated_at` DATETIME NOT NULL,
  `deleted_at` DATETIME NULL,
  INDEX `idx_ks_updated` (`updated_at`),
  INDEX `idx_ks_nis` (`nis`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `pembayaran` (
  `id` VARCHAR(64) PRIMARY KEY,
  `kode_transaksi` VARCHAR(40) NOT NULL,
  `id_bayar` VARCHAR(80) NOT NULL,
  `nis` VARCHAR(30) NOT NULL,
  `id_jenjang` VARCHAR(10) NOT NULL,
  `ket_kelas` VARCHAR(40) DEFAULT '',
  `id_tahun` VARCHAR(12) NOT NULL,
  `jenis` VARCHAR(10) NOT NULL,
  `id_bulan` VARCHAR(10) NULL,
  `nominal` BIGINT NOT NULL DEFAULT 0,
  `tanggal` DATE NOT NULL,
  `keterangan` VARCHAR(160) DEFAULT '',
  `user_id` VARCHAR(64) DEFAULT '',
  `updated_at` DATETIME NOT NULL,
  `deleted_at` DATETIME NULL,
  INDEX `idx_pay_tanggal` (`tanggal`),
  INDEX `idx_pay_nis` (`nis`),
  INDEX `idx_pay_updated` (`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `pemasukan` (
  `id` VARCHAR(64) PRIMARY KEY,
  `id_jenis` VARCHAR(10) NOT NULL,
  `nominal` BIGINT NOT NULL DEFAULT 0,
  `tanggal` DATE NOT NULL,
  `keterangan` VARCHAR(160) DEFAULT '',
  `user_id` VARCHAR(64) DEFAULT '',
  `updated_at` DATETIME NOT NULL,
  `deleted_at` DATETIME NULL,
  INDEX `idx_in_updated` (`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `pengeluaran` (
  `id` VARCHAR(64) PRIMARY KEY,
  `id_jenis` VARCHAR(10) NOT NULL,
  `nominal` BIGINT NOT NULL DEFAULT 0,
  `tanggal` DATE NOT NULL,
  `keterangan` VARCHAR(160) DEFAULT '',
  `user_id` VARCHAR(64) DEFAULT '',
  `updated_at` DATETIME NOT NULL,
  `deleted_at` DATETIME NULL,
  INDEX `idx_out_updated` (`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `sync_log` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `device_id` VARCHAR(40) NOT NULL,
  `items_count` INT NOT NULL DEFAULT 0,
  `received_at` DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
