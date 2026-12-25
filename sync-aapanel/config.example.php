<?php
/**
 * Konfigurasi Endpoint Sinkronisasi KasSekolah (aaPanel / Localhost)
 * Salin file ini menjadi config.php dan isi sesuai kredensial database MySQL Anda.
 * JANGAN commit config.php berisi password asli ke repositori publik.
 */

return [
    'db_host' => getenv('KS_DB_HOST') ?: '127.0.0.1',
    'db_name' => getenv('KS_DB_NAME') ?: 'kassekolah_cloud',
    'db_user' => getenv('KS_DB_USER') ?: 'root',
    'db_pass' => getenv('KS_DB_PASS') ?: '',

    // Samakan token ini dengan SYNC_API_TOKEN di aplikasi desktop/lokal KasSekolah
    // Buat token acak minimal 32 karakter (contoh: openssl rand -hex 24)
    'api_token' => getenv('KS_API_TOKEN') ?: 'GANTI_DENGAN_TOKEN_ACAK_MINIMAL_32_KARAKTER',

    // Opsional: batasi origin jika dipanggil langsung dari browser
    'allowed_origins' => [],
];
