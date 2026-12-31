<?php
/**
 * Endpoint Sinkronisasi 2 Arah (Backup & Restore) KasSekolah untuk aaPanel / Localhost PHP
 * Mendukung:
 *   - GET  ?action=ping
 *   - POST ?action=push          (Backup perubahan dari PC lokal ke cloud MySQL)
 *   - GET  ?action=pull&since=.. (Ambil perubahan terbaru sejak waktu tertentu)
 *   - GET  ?action=restore       (Pulihkan seluruh database ke PC baru)
 *   - POST ?action=truncate      (Kosongkan tabel terpilih dari Super Admin)
 */

declare(strict_types=1);

@ini_set('display_errors', '0');
@ini_set('display_startup_errors', '0');
error_reporting(E_ALL);
if (ob_get_level() === 0) {
    ob_start();
}

$__jsonFlags = JSON_UNESCAPED_UNICODE | (defined('JSON_INVALID_UTF8_SUBSTITUTE') ? JSON_INVALID_UTF8_SUBSTITUTE : 0);
$__responseStarted = false;
$__configForMask = [];

function sanitizePhpError(string $message): string {
    global $__configForMask;
    $clean = trim(strip_tags(html_entity_decode($message, ENT_QUOTES | ENT_HTML5, 'UTF-8')));
    $clean = (string)preg_replace('/\s+/', ' ', $clean);
    foreach (['db_pass', 'api_token'] as $secretKey) {
        $secret = (string)($__configForMask[$secretKey] ?? '');
        if (strlen($secret) >= 4) {
            $clean = str_replace($secret, '***', $clean);
        }
    }
    if (strlen($clean) > 320) {
        $clean = substr($clean, 0, 320) . '...';
    }
    return $clean;
}

function sendJsonError(int $statusCode, string $message): void {
    global $__jsonFlags, $__responseStarted;
    if ($__responseStarted) {
        exit;
    }
    while (ob_get_level() > 0) {
        @ob_end_clean();
    }
    if (!headers_sent()) {
        http_response_code($statusCode);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode(['ok' => false, 'error' => sanitizePhpError($message)], $__jsonFlags);
    exit;
}

set_exception_handler(function (Throwable $e): void {
    sendJsonError(500, 'Error PHP: ' . $e->getMessage());
});

register_shutdown_function(function (): void {
    $err = error_get_last();
    if (!$err) return;
    $fatalTypes = [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR];
    if (in_array($err['type'], $fatalTypes, true)) {
        sendJsonError(500, 'Fatal error PHP: ' . (string)($err['message'] ?? 'Unknown fatal error'));
    }
});

header('Content-Type: application/json; charset=utf-8');

$configFile = __DIR__ . '/config.php';
if (!file_exists($configFile)) {
    sendJsonError(500, 'File config.php belum dibuat. Salin dari config.example.php');
}
$config = require $configFile;
if (is_array($config)) {
    $__configForMask = $config;
}

// Validasi Token dengan dukungan Apache/XAMPP/Nginx/aaPanel + fallback X-Sync-Token
function getProvidedToken(): string {
    $authCandidates = [
        $_SERVER['HTTP_AUTHORIZATION'] ?? '',
        $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '',
    ];
    $syncHeaderCandidates = [
        $_SERVER['HTTP_X_SYNC_TOKEN'] ?? '',
        $_SERVER['REDIRECT_HTTP_X_SYNC_TOKEN'] ?? '',
    ];

    $headersFn = function_exists('getallheaders')
        ? 'getallheaders'
        : (function_exists('apache_request_headers') ? 'apache_request_headers' : null);

    if ($headersFn !== null) {
        $allHeaders = $headersFn();
        if (is_array($allHeaders)) {
            foreach ($allHeaders as $key => $val) {
                if (!is_string($val)) continue;
                $lower = strtolower((string)$key);
                if ($lower === 'authorization') {
                    $authCandidates[] = $val;
                } elseif ($lower === 'x-sync-token') {
                    $syncHeaderCandidates[] = $val;
                }
            }
        }
    }

    foreach ($authCandidates as $hdr) {
        if (preg_match('/^Bearer\s+(.+)$/i', trim((string)$hdr), $m)) {
            return trim($m[1]);
        }
    }
    foreach ($syncHeaderCandidates as $tok) {
        $trimmed = trim((string)$tok);
        if ($trimmed !== '') {
            return $trimmed;
        }
    }
    return '';
}

$expectedToken = trim((string)($config['api_token'] ?? ''));
$providedToken = getProvidedToken();

if ($expectedToken === '' || $expectedToken === 'GANTI_DENGAN_TOKEN_ACAK_MINIMAL_32_KARAKTER') {
    http_response_code(401);
    echo json_encode([
        'ok' => false,
        'error' => 'api_token di config.php belum diganti dari nilai bawaan atau masih kosong.',
    ]);
    exit;
}

if ($providedToken === '') {
    http_response_code(401);
    echo json_encode([
        'ok' => false,
        'error' => 'Header token tidak diterima server PHP (kemungkinan dipotong Apache/Nginx). Perbarui api_sync.php & aktifkan penerusan header Authorization.',
    ]);
    exit;
}

if (!hash_equals($expectedToken, $providedToken)) {
    http_response_code(401);
    echo json_encode([
        'ok' => false,
        'error' => 'Token autentikasi tidak cocok dengan api_token di config.php.',
    ]);
    exit;
}

// Koneksi PDO
try {
    $dsn = sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', $config['db_host'], $config['db_name']);
    $pdo = new PDO($dsn, $config['db_user'], $config['db_pass'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Koneksi database MySQL gagal.']);
    exit;
}

function isoToMysql(?string $iso): ?string {
    if ($iso === null) return null;
    $trimmed = trim($iso);
    if ($trimmed === '' || strpos($trimmed, '0000-00-00') === 0) return null;
    $ts = strtotime($trimmed);
    if ($ts === false) return null;
    return gmdate('Y-m-d H:i:s', $ts);
}

function mysqlToIso(?string $dt): ?string {
    if ($dt === null) return null;
    $trimmed = trim($dt);
    if ($trimmed === '' || strpos($trimmed, '0000-00-00') === 0) return null;
    $ts = strtotime($trimmed . ' UTC');
    return $ts !== false ? gmdate('c', $ts) : null;
}

function getExistingTables(PDO $pdo): array {
    $stmt = $pdo->query('SHOW TABLES');
    $tables = [];
    while ($row = $stmt->fetch(PDO::FETCH_NUM)) {
        if (isset($row[0]) && is_string($row[0])) {
            $tables[strtolower($row[0])] = true;
        }
    }
    $stmt->closeCursor();
    return $tables;
}

function tableHasColumn(PDO $pdo, string $table, string $column): bool {
    $stmt = $pdo->query("SHOW COLUMNS FROM `{$table}` LIKE " . $pdo->quote($column));
    $exists = (bool)$stmt->fetch(PDO::FETCH_ASSOC);
    $stmt->closeCursor();
    return $exists;
}

function formatStreamRow(array $r): array {
    if (array_key_exists('updated_at', $r) && $r['updated_at'] !== null) {
        $r['updated_at'] = mysqlToIso((string)$r['updated_at']);
    }
    if (array_key_exists('deleted_at', $r)) {
        $r['deleted_at'] = $r['deleted_at'] !== null ? mysqlToIso((string)$r['deleted_at']) : null;
    }
    if (isset($r['nominal'])) $r['nominal'] = (int)$r['nominal'];
    if (isset($r['spp_nominal'])) $r['spp_nominal'] = (int)$r['spp_nominal'];
    if (isset($r['angkatan'])) $r['angkatan'] = (int)$r['angkatan'];
    return $r;
}

$action = $_GET['action'] ?? 'ping';

if ($action === 'ping') {
    echo json_encode(['ok' => true, 'server_time' => gmdate('c')]);
    exit;
}

if ($action === 'push' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $raw = file_get_contents('php://input');
    $body = json_decode($raw ?: '', true);
    if (!is_array($body) || !isset($body['items']) || !is_array($body['items'])) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Payload JSON tidak valid.']);
        exit;
    }

    $deviceId = substr((string)($body['device_id'] ?? 'UNKNOWN'), 0, 40);
    $processed = 0;

    $pdo->beginTransaction();
    try {
        foreach ($body['items'] as $item) {
            $type = (string)($item['entity_type'] ?? '');
            $op = (string)($item['operation'] ?? 'upsert');
            $entityId = (string)($item['entity_id'] ?? '');
            $p = $item['payload'] ?? [];
            if (!is_array($p)) continue;

            // Master delete symmetry
            if ($op === 'delete' && in_array($type, ['jenjang', 'kelas', 'tahun_ajaran', 'jenis_bayar', 'jenis_masuk', 'jenis_keluar'], true)) {
                $delId = $entityId !== '' ? $entityId : (string)($p['id'] ?? '');
                if ($delId !== '') {
                    if ($type === 'jenis_bayar' && strtoupper($delId) === 'SPP') {
                        continue;
                    }
                    $delStmt = $pdo->prepare("DELETE FROM {$type} WHERE id = :id");
                    $delStmt->execute([':id' => $delId]);
                    $processed++;
                }
                continue;
            }

            if ($type === 'school_profile') {
                $logoUrl = (string)($p['logo_url'] ?? '');
                $isSafeLogo =
                    $logoUrl === '' ||
                    strlen($logoUrl) <= 750000 && (
                        str_starts_with($logoUrl, '/src/assets/') ||
                        str_starts_with($logoUrl, 'data:image/png;base64,') ||
                        str_starts_with($logoUrl, 'data:image/jpeg;base64,') ||
                        str_starts_with($logoUrl, 'data:image/webp;base64,')
                    );
                if (!$isSafeLogo) {
                    $logoUrl = '';
                }
                $hasAppName = tableHasColumn($pdo, 'school_profile', 'app_name');
                $hasPrintSettings = tableHasColumn($pdo, 'school_profile', 'print_settings_json');
                $cols = ['id', 'nama_sekolah', 'alamat_singkat', 'telepon', 'header_kop', 'footer_kwitansi', 'logo_url', 'updated_at'];
                $vals = ['1', ':nama', ':alamat', ':telp', ':kop', ':footer', ':logo', ':updated'];
                $updates = [
                    'nama_sekolah=VALUES(nama_sekolah)',
                    'alamat_singkat=VALUES(alamat_singkat)',
                    'telepon=VALUES(telepon)',
                    'header_kop=VALUES(header_kop)',
                    'footer_kwitansi=VALUES(footer_kwitansi)',
                    'logo_url=VALUES(logo_url)',
                    'updated_at=VALUES(updated_at)',
                ];
                $params = [
                    ':nama' => (string)($p['nama_sekolah'] ?? ''),
                    ':alamat' => (string)($p['alamat_singkat'] ?? ''),
                    ':telp' => (string)($p['telepon'] ?? ''),
                    ':kop' => (string)($p['header_kop'] ?? ''),
                    ':footer' => (string)($p['footer_kwitansi'] ?? ''),
                    ':logo' => $logoUrl,
                    ':updated' => isoToMysql($p['updated_at'] ?? null) ?? gmdate('Y-m-d H:i:s'),
                ];
                if ($hasAppName) {
                    $cols[] = 'app_name';
                    $vals[] = ':app_name';
                    $updates[] = 'app_name=VALUES(app_name)';
                    $params[':app_name'] = substr(trim((string)($p['app_name'] ?? 'KasSekolah')) ?: 'KasSekolah', 0, 80);
                }
                if ($hasPrintSettings) {
                    $printJson = null;
                    if (array_key_exists('print_settings', $p) && is_array($p['print_settings'])) {
                        $encoded = json_encode($p['print_settings'], $__jsonFlags);
                        if ($encoded !== false) $printJson = $encoded;
                    } elseif (isset($p['print_settings_json']) && is_string($p['print_settings_json']) && trim($p['print_settings_json']) !== '') {
                        $decoded = json_decode($p['print_settings_json'], true);
                        if (is_array($decoded)) $printJson = json_encode($decoded, $__jsonFlags);
                    }
                    $cols[] = 'print_settings_json';
                    $vals[] = ':print_settings_json';
                    $updates[] = 'print_settings_json=VALUES(print_settings_json)';
                    $params[':print_settings_json'] = $printJson;
                }
                $stmt = $pdo->prepare(
                    'INSERT INTO school_profile (' . implode(', ', $cols) . ') VALUES (' . implode(', ', $vals) . ') ' .
                    'ON DUPLICATE KEY UPDATE ' . implode(', ', $updates)
                );
                $stmt->execute($params);
                $processed++;
            } elseif ($type === 'jenjang') {
                $hasKodeSekolah = tableHasColumn($pdo, 'jenjang', 'kode_sekolah');
                $rawKode = preg_replace('/[^A-Za-z0-9]/', '', (string)($p['kode_sekolah'] ?? ''));
                $kodeSekolah = $rawKode !== '' ? substr($rawKode, 0, 12) : '0000';
                if ($hasKodeSekolah) {
                    $stmt = $pdo->prepare(
                        'INSERT INTO jenjang (id, nama, kode_sekolah, is_active) VALUES (:id, :nama, :kode, :active)
                         ON DUPLICATE KEY UPDATE nama=VALUES(nama), kode_sekolah=VALUES(kode_sekolah), is_active=VALUES(is_active)'
                    );
                    $stmt->execute([
                        ':id' => (string)($p['id'] ?? ''),
                        ':nama' => (string)($p['nama'] ?? ''),
                        ':kode' => $kodeSekolah,
                        ':active' => array_key_exists('is_active', $p) ? (!empty($p['is_active']) ? 1 : 0) : 1,
                    ]);
                } else {
                    $stmt = $pdo->prepare(
                        'INSERT INTO jenjang (id, nama, is_active) VALUES (:id, :nama, :active)
                         ON DUPLICATE KEY UPDATE nama=VALUES(nama), is_active=VALUES(is_active)'
                    );
                    $stmt->execute([
                        ':id' => (string)($p['id'] ?? ''),
                        ':nama' => (string)($p['nama'] ?? ''),
                        ':active' => array_key_exists('is_active', $p) ? (!empty($p['is_active']) ? 1 : 0) : 1,
                    ]);
                }
                $processed++;
            } elseif ($type === 'kelas') {
                $stmt = $pdo->prepare(
                    'INSERT INTO kelas (id, nama, id_jenjang, is_active) VALUES (:id, :nama, :jenjang, :active)
                     ON DUPLICATE KEY UPDATE nama=VALUES(nama), id_jenjang=VALUES(id_jenjang), is_active=VALUES(is_active)'
                );
                $stmt->execute([
                    ':id' => (string)($p['id'] ?? ''),
                    ':nama' => (string)($p['nama'] ?? ''),
                    ':jenjang' => (string)($p['id_jenjang'] ?? ''),
                    ':active' => array_key_exists('is_active', $p) ? (!empty($p['is_active']) ? 1 : 0) : 1,
                ]);
                $processed++;
            } elseif ($type === 'tahun_ajaran') {
                $stmt = $pdo->prepare(
                    'INSERT INTO tahun_ajaran (id, label, is_active) VALUES (:id, :label, :active)
                     ON DUPLICATE KEY UPDATE label=VALUES(label), is_active=VALUES(is_active)'
                );
                $stmt->execute([
                    ':id' => (string)($p['id'] ?? ''),
                    ':label' => (string)($p['label'] ?? ''),
                    ':active' => !empty($p['is_active']) ? 1 : 0,
                ]);
                $processed++;
            } elseif ($type === 'jenis_bayar') {
                $stmt = $pdo->prepare(
                    'INSERT INTO jenis_bayar (id, nama, nominal_default, ket, is_spp)
                     VALUES (:id, :nama, :nom, :ket, :is_spp)
                     ON DUPLICATE KEY UPDATE nama=VALUES(nama), nominal_default=VALUES(nominal_default), ket=VALUES(ket), is_spp=VALUES(is_spp)'
                );
                $stmt->execute([
                    ':id' => (string)($p['id'] ?? ''),
                    ':nama' => (string)($p['nama'] ?? ''),
                    ':nom' => (int)($p['nominal_default'] ?? 0),
                    ':ket' => (string)($p['ket'] ?? ''),
                    ':is_spp' => !empty($p['is_spp']) ? 1 : 0,
                ]);
                $processed++;
            } elseif ($type === 'jenis_masuk' || $type === 'jenis_keluar') {
                $table = $type === 'jenis_masuk' ? 'jenis_masuk' : 'jenis_keluar';
                $stmt = $pdo->prepare(
                    "INSERT INTO {$table} (id, nama, nominal_default, ket) VALUES (:id, :nama, :nom, :ket)
                     ON DUPLICATE KEY UPDATE nama=VALUES(nama), nominal_default=VALUES(nominal_default), ket=VALUES(ket)"
                );
                $stmt->execute([
                    ':id' => (string)($p['id'] ?? ''),
                    ':nama' => (string)($p['nama'] ?? ''),
                    ':nom' => (int)($p['nominal_default'] ?? 0),
                    ':ket' => (string)($p['ket'] ?? ''),
                ]);
                $processed++;
            } elseif ($type === 'siswa') {
                $stmt = $pdo->prepare(
                    'INSERT INTO siswa (nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at)
                     VALUES (:nis, :nama, :jenjang, :kelas, :spp, :angkatan, :ttl, :jk, :created, :updated, :deleted)
                     ON DUPLICATE KEY UPDATE
                       nama=VALUES(nama), id_jenjang=VALUES(id_jenjang), kelas=VALUES(kelas),
                       spp_nominal=VALUES(spp_nominal), angkatan=VALUES(angkatan), ttl=VALUES(ttl),
                       kelamin=VALUES(kelamin), updated_at=VALUES(updated_at), deleted_at=VALUES(deleted_at)'
                );
                $stmt->execute([
                    ':nis' => (string)($p['nis'] ?? ''),
                    ':nama' => (string)($p['nama'] ?? ''),
                    ':jenjang' => (string)($p['id_jenjang'] ?? ''),
                    ':kelas' => (string)($p['kelas'] ?? ''),
                    ':spp' => (int)($p['spp_nominal'] ?? 0),
                    ':angkatan' => (int)($p['angkatan'] ?? 0),
                    ':ttl' => (string)($p['ttl'] ?? ''),
                    ':jk' => (string)($p['kelamin'] ?? ''),
                    ':created' => !empty($p['created_at']) ? substr((string)$p['created_at'], 0, 10) : null,
                    ':updated' => isoToMysql($p['updated_at'] ?? null) ?? gmdate('Y-m-d H:i:s'),
                    ':deleted' => isoToMysql($p['deleted_at'] ?? null),
                ]);
                $processed++;
            } elseif ($type === 'kelas_siswa') {
                $stmt = $pdo->prepare(
                    'INSERT INTO kelas_siswa (id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at)
                     VALUES (:id, :nis, :tahun, :kelas, :tgl, :updated, :deleted)
                     ON DUPLICATE KEY UPDATE
                       nis=VALUES(nis), id_tahun=VALUES(id_tahun), nama_kelas=VALUES(nama_kelas),
                       updated_at=VALUES(updated_at), deleted_at=VALUES(deleted_at)'
                );
                $stmt->execute([
                    ':id' => (string)($p['id'] ?? ''),
                    ':nis' => (string)($p['nis'] ?? ''),
                    ':tahun' => (string)($p['id_tahun'] ?? ''),
                    ':kelas' => (string)($p['nama_kelas'] ?? ''),
                    ':tgl' => !empty($p['tgl_upload']) ? substr((string)$p['tgl_upload'], 0, 10) : null,
                    ':updated' => isoToMysql($p['updated_at'] ?? null) ?? gmdate('Y-m-d H:i:s'),
                    ':deleted' => isoToMysql($p['deleted_at'] ?? null),
                ]);
                $processed++;
            } elseif ($type === 'pembayaran') {
                $jenis = strtoupper((string)($p['jenis'] ?? ''));
                if ($jenis === 'SP') $jenis = 'SPP';
                $stmt = $pdo->prepare(
                    'INSERT INTO pembayaran (id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
                     VALUES (:id, :kode, :id_bayar, :nis, :jenjang, :kelas, :tahun, :jenis, :bulan, :nominal, :tanggal, :ket, :uid, :updated, :deleted)
                     ON DUPLICATE KEY UPDATE
                       nominal=VALUES(nominal), keterangan=VALUES(keterangan), updated_at=VALUES(updated_at), deleted_at=VALUES(deleted_at)'
                );
                $stmt->execute([
                    ':id' => (string)($p['id'] ?? ''),
                    ':kode' => (string)($p['kode_transaksi'] ?? ''),
                    ':id_bayar' => (string)($p['id_bayar'] ?? ''),
                    ':nis' => (string)($p['nis'] ?? ''),
                    ':jenjang' => (string)($p['id_jenjang'] ?? ''),
                    ':kelas' => (string)($p['ket_kelas'] ?? ''),
                    ':tahun' => (string)($p['id_tahun'] ?? ''),
                    ':jenis' => $jenis,
                    ':bulan' => !empty($p['id_bulan']) ? (string)$p['id_bulan'] : null,
                    ':nominal' => (int)($p['nominal'] ?? 0),
                    ':tanggal' => substr((string)($p['tanggal'] ?? gmdate('Y-m-d')), 0, 10),
                    ':ket' => (string)($p['keterangan'] ?? ''),
                    ':uid' => (string)($p['user_id'] ?? ''),
                    ':updated' => isoToMysql($p['updated_at'] ?? null) ?? gmdate('Y-m-d H:i:s'),
                    ':deleted' => isoToMysql($p['deleted_at'] ?? null),
                ]);
                $processed++;
            } elseif ($type === 'pemasukan' || $type === 'pengeluaran') {
                $table = $type === 'pemasukan' ? 'pemasukan' : 'pengeluaran';
                $stmt = $pdo->prepare(
                    "INSERT INTO {$table} (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
                     VALUES (:id, :id_jenis, :nominal, :tanggal, :ket, :uid, :updated, :deleted)
                     ON DUPLICATE KEY UPDATE
                       id_jenis=VALUES(id_jenis), nominal=VALUES(nominal), tanggal=VALUES(tanggal),
                       keterangan=VALUES(keterangan), updated_at=VALUES(updated_at), deleted_at=VALUES(deleted_at)"
                );
                $stmt->execute([
                    ':id' => (string)($p['id'] ?? ''),
                    ':id_jenis' => (string)($p['id_jenis'] ?? ''),
                    ':nominal' => (int)($p['nominal'] ?? 0),
                    ':tanggal' => substr((string)($p['tanggal'] ?? gmdate('Y-m-d')), 0, 10),
                    ':ket' => (string)($p['keterangan'] ?? ''),
                    ':uid' => (string)($p['user_id'] ?? ''),
                    ':updated' => isoToMysql($p['updated_at'] ?? null) ?? gmdate('Y-m-d H:i:s'),
                    ':deleted' => isoToMysql($p['deleted_at'] ?? null),
                ]);
                $processed++;
            }
        }

        $logStmt = $pdo->prepare('INSERT INTO sync_log (device_id, items_count, received_at) VALUES (:d, :c, :t)');
        $logStmt->execute([':d' => $deviceId, ':c' => $processed, ':t' => gmdate('Y-m-d H:i:s')]);
        $pdo->commit();

        echo json_encode(['ok' => true, 'processed' => $processed, 'server_time' => gmdate('c')]);
    } catch (Throwable $e) {
        $pdo->rollBack();
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal menyimpan batch sinkronisasi.']);
    }
    exit;
}

if (($action === 'pull' || $action === 'restore') && $_SERVER['REQUEST_METHOD'] === 'GET') {
    @set_time_limit(180);
    @ini_set('memory_limit', '256M');

    try {
        $since = $action === 'pull' ? isoToMysql(isset($_GET['since']) ? (string)$_GET['since'] : null) : null;
        $existingTables = getExistingTables($pdo);

        $requiredTables = [
            'jenjang',
            'tahun_ajaran',
            'jenis_bayar',
            'jenis_masuk',
            'jenis_keluar',
            'siswa',
            'kelas_siswa',
            'pembayaran',
            'pemasukan',
            'pengeluaran',
        ];
        foreach ($requiredTables as $reqTbl) {
            if (empty($existingTables[$reqTbl])) {
                sendJsonError(500, "Tabel '{$reqTbl}' belum ada di database MySQL server. Jalankan schema_mysql.sql di phpMyAdmin.");
            }
        }

        $fetchSmallTable = function (string $table) use ($pdo, $existingTables): array {
            if (empty($existingTables[$table])) return [];
            $stmt = $pdo->query("SELECT * FROM `{$table}`");
            $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
            $stmt->closeCursor();
            return is_array($rows) ? $rows : [];
        };

        $profile = null;
        if (!empty($existingTables['school_profile'])) {
            $profRows = $fetchSmallTable('school_profile');
            if (!empty($profRows[0])) {
                $profile = $profRows[0];
                $profile['id'] = (int)($profile['id'] ?? 1);
                if (array_key_exists('print_settings_json', $profile)) {
                    $rawPrint = $profile['print_settings_json'];
                    unset($profile['print_settings_json']);
                    if (is_string($rawPrint) && trim($rawPrint) !== '') {
                        $decodedPrint = json_decode($rawPrint, true);
                        if (is_array($decodedPrint)) {
                            $profile['print_settings'] = $decodedPrint;
                        }
                    }
                }
                $profile['updated_at'] = isset($profile['updated_at']) ? mysqlToIso((string)$profile['updated_at']) : null;
            }
        }

        $tahunRows = array_map(function ($r) {
            $r['is_active'] = !empty($r['is_active']);
            return $r;
        }, $fetchSmallTable('tahun_ajaran'));

        $jenisBayarRows = array_map(function ($r) {
            $r['nominal_default'] = (int)($r['nominal_default'] ?? 0);
            $r['is_spp'] = !empty($r['is_spp']);
            return $r;
        }, $fetchSmallTable('jenis_bayar'));

        $jenjangRows = array_map(function ($r) {
            $r['is_active'] = !array_key_exists('is_active', $r) || !empty($r['is_active']);
            if (array_key_exists('kode_sekolah', $r)) {
                $cleanKode = preg_replace('/[^A-Za-z0-9]/', '', (string)($r['kode_sekolah'] ?? ''));
                $r['kode_sekolah'] = $cleanKode !== '' ? substr($cleanKode, 0, 12) : '0000';
            }
            return $r;
        }, $fetchSmallTable('jenjang'));

        $kelasRows = [];
        if (!empty($existingTables['kelas'])) {
            $kelasRows = array_map(function ($r) {
                $r['is_active'] = !array_key_exists('is_active', $r) || !empty($r['is_active']);
                return $r;
            }, $fetchSmallTable('kelas'));
        }

        $streamTables = ['siswa', 'kelas_siswa', 'pembayaran', 'pemasukan', 'pengeluaran'];
        $streamHasUpdatedAt = [];
        if ($since !== null) {
            foreach ($streamTables as $tbl) {
                $streamHasUpdatedAt[$tbl] = tableHasColumn($pdo, $tbl, 'updated_at');
            }
        }

        $headerPayload = [
            'ok' => true,
            'server_time' => gmdate('c'),
            'data' => [
                'school_profile' => $profile,
                'jenjang' => $jenjangRows,
                'kelas' => $kelasRows,
                'tahun_ajaran' => $tahunRows,
                'jenis_bayar' => $jenisBayarRows,
                'jenis_masuk' => $fetchSmallTable('jenis_masuk'),
                'jenis_keluar' => $fetchSmallTable('jenis_keluar'),
            ],
        ];
        $prefix = json_encode($headerPayload, $__jsonFlags);
        if ($prefix === false || substr($prefix, -2) !== '}}') {
            sendJsonError(500, 'Gagal menyusun data JSON header dari database MySQL.');
        }

        while (ob_get_level() > 0) {
            @ob_end_clean();
        }
        if (!headers_sent()) {
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            header('X-Accel-Buffering: no');
        }
        $__responseStarted = true;

        echo substr($prefix, 0, -2);
        unset($headerPayload, $prefix, $tahunRows, $jenisBayarRows, $jenjangRows, $kelasRows, $profile);

        // Stream baris satu per satu agar pemakaian RAM PHP tetap rendah (< 2 MB)
        try {
            $pdo->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, false);
        } catch (Throwable $ignored) {
            // Abaikan bila driver tidak mendukung perubahan mode buffer saat runtime
        }

        foreach ($streamTables as $tbl) {
            echo ',"' . $tbl . '":[';
            if ($since !== null && !empty($streamHasUpdatedAt[$tbl])) {
                $stmt = $pdo->prepare("SELECT * FROM `{$tbl}` WHERE `updated_at` >= :since");
                $stmt->execute([':since' => $since]);
            } else {
                $stmt = $pdo->query("SELECT * FROM `{$tbl}`");
            }

            $first = true;
            $count = 0;
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $encoded = json_encode(formatStreamRow($row), $__jsonFlags);
                if ($encoded === false) {
                    continue;
                }
                if (!$first) {
                    echo ',';
                }
                echo $encoded;
                $first = false;
                $count++;
                if ($count % 500 === 0) {
                    @flush();
                }
            }
            $stmt->closeCursor();
            echo ']';
        }

        echo '}}';
        @flush();
    } catch (Throwable $e) {
        sendJsonError(500, 'Gagal mengambil data dari database MySQL: ' . $e->getMessage());
    }
    exit;
}

if ($action === 'truncate' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $raw = file_get_contents('php://input');
    $body = json_decode($raw ?: '', true);
    if (!is_array($body) || !isset($body['tables']) || !is_array($body['tables'])) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Payload JSON tabel tidak valid.']);
        exit;
    }

    // Allowlist ketat: hanya tabel yang diizinkan dan dengan proteksi data utama
    $allowedTruncate = [
        'pembayaran'   => 'DELETE FROM pembayaran',
        'pemasukan'    => 'DELETE FROM pemasukan',
        'pengeluaran'  => 'DELETE FROM pengeluaran',
        'siswa'        => 'DELETE FROM siswa',
        'kelas_siswa'  => 'DELETE FROM kelas_siswa',
        'jenis_bayar'  => "DELETE FROM jenis_bayar WHERE id <> 'SPP' AND (is_spp = 0 OR is_spp IS NULL)",
        'jenis_masuk'  => 'DELETE FROM jenis_masuk',
        'jenis_keluar' => 'DELETE FROM jenis_keluar',
        'jenjang'      => 'DELETE FROM jenjang',
        'kelas'        => 'DELETE FROM kelas',
        'tahun_ajaran' => 'DELETE FROM tahun_ajaran WHERE is_active = 0 OR is_active IS NULL',
    ];

    $targets = [];
    foreach ($body['tables'] as $tbl) {
        if (!is_string($tbl)) continue;
        $key = trim($tbl);
        if (array_key_exists($key, $allowedTruncate) && !in_array($key, $targets, true)) {
            $targets[] = $key;
        }
    }

    if (count($targets) === 0) {
        echo json_encode([
            'ok' => true,
            'truncated' => [],
            'total_removed' => 0,
            'server_time' => gmdate('c'),
        ]);
        exit;
    }

    $results = [];
    $totalRemoved = 0;

    $pdo->beginTransaction();
    try {
        foreach ($targets as $tbl) {
            $stmt = $pdo->prepare($allowedTruncate[$tbl]);
            $stmt->execute();
            $removed = (int)$stmt->rowCount();
            $results[] = ['table' => $tbl, 'removed' => $removed];
            $totalRemoved += $removed;
        }
        $pdo->commit();

        echo json_encode([
            'ok' => true,
            'truncated' => $results,
            'total_removed' => $totalRemoved,
            'server_time' => gmdate('c'),
        ]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'Gagal mengosongkan tabel di database MySQL server.']);
    }
    exit;
}

http_response_code(400);
echo json_encode(['ok' => false, 'error' => 'Aksi tidak dikenali.']);

