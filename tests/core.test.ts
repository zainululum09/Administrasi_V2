import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  closeAppDb,
  getAppDbHandle,
  openAppDb,
  pruneExpiredSessionRows,
  readSchemaFromSqlite,
  readSessionRow,
  upsertSessionRow,
  writeSchemaToSqlite,
} from '../server/appDb';
import type { DatabaseSchema } from '../server/db';
import {
  createSession,
  deleteSession,
  getSession,
  hashPassword,
  pruneExpiredSessions,
  validateSyncEndpointUrl,
  verifyPassword,
} from '../server/security';
import { getSqliteDiskSize, openSqliteWithRecovery } from '../server/sqliteDriver';
import {
  clearAllQueue,
  closeSyncQueueDb,
  enqueueQueueItem,
  enqueueQueueItemsBatch,
  getQueueCounts,
  initSyncQueueDb,
  listAllPendingOrFailedQueue,
} from '../server/syncQueueDb';
import {
  countAuditLogs,
  countPembayaran,
  findActiveSppDuplicate,
  forEachPembayaranChunk,
  getDashboardPayStats,
  getPembayaranById,
  insertAuditLog,
  insertPembayaran,
  listAuditLogs,
  listPembayaran,
  mergePembayaranBatch,
  pruneAuditLogsBefore,
} from '../server/txRepo';
import {
  DEFAULT_ROUTE,
  buildPathFromRoute,
  normalizeRouteForRole,
  parseRouteFromPathname,
} from '../src/lib/router';
import {
  buildJenjangCode2,
  buildSortedActiveKelasNames,
  buildTaCode4,
  extractTingkatKelas,
  isAlumniKelas,
  isFinalGradeKelas,
  matchesSiswaQuery,
  normalizeKodeSekolah,
  sortKelasItems,
} from '../src/lib/siswaStatus';
import { DEFAULT_PRINT_SETTINGS } from '../src/types';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kassekolah-test-'));

function buildMinimalSchema(): DatabaseSchema {
  const now = new Date().toISOString();
  return {
    version: 1,
    setup_claimed: true,
    school_profile: {
      id: 1,
      app_name: 'KasSekolah',
      nama_sekolah: 'SD Uji Coba',
      alamat_singkat: 'Jl. Pendidikan No. 1',
      telepon: '021-5550100',
      header_kop: 'YAYASAN PENDIDIKAN',
      footer_kwitansi: 'Terima kasih.',
      logo_url: '',
      print_settings: {
        thermal: {
          ...DEFAULT_PRINT_SETTINGS.thermal,
          paper_width_mm: 58,
          content_width_mm: 52,
          margin_left_mm: 3,
        },
        a4: {
          ...DEFAULT_PRINT_SETTINGS.a4,
          margin_top_mm: 15,
          show_kop: false,
        },
      },
      updated_at: now,
    },
    users: [],
    jenjang: [{ id: 'J01', nama: 'SD', is_active: true }],
    kelas: [{ id: 'K01', nama: '1A', id_jenjang: 'J01', is_active: true }],
    tahun_ajaran: [{ id: 'TH2627', label: '2026/2027', is_active: true }],
    bulan_akademik: [{ id: '07', urutan: 1, nama: 'Juli' }],
    jenis_bayar: [{ id: 'SPP', nama: 'SPP Bulanan', nominal_default: 200000, ket: '', is_spp: true }],
    jenis_masuk: [],
    jenis_keluar: [],
    siswa: [],
    kelas_siswa: [],
    pembayaran: [],
    pemasukan: [],
    pengeluaran: [],
    audit_logs: [],
    sync_config: {
      endpoint_url: '',
      api_token: '',
      interval_mode: '15m',
      auto_sync_enabled: false,
      offline_simulation: false,
      last_sync_at: null,
      last_pull_at: null,
      last_status: 'idle',
      last_message: '',
      device_id: 'test-device',
    },
    receipt_seq: {},
  };
}

after(() => {
  closeSyncQueueDb();
  closeAppDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Native node:sqlite WAL driver', () => {
  it('supports CRUD, nested savepoint rollback/commit, checkpoint, and disk size', () => {
    const dbPath = path.join(tmpDir, 'driver.sqlite');
    const { handle, existed } = openSqliteWithRecovery(dbPath);
    assert.equal(existed, false);

    handle.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL)');
    handle.transaction(() => {
      handle.run('INSERT INTO items (id, label) VALUES (?, ?)', [1, 'outer']);
      assert.throws(() => {
        handle.transaction(() => {
          handle.run('INSERT INTO items (id, label) VALUES (?, ?)', [2, 'inner-fail']);
          throw new Error('force rollback');
        });
      }, /force rollback/);
      handle.transaction(() => {
        handle.run('INSERT INTO items (id, label) VALUES (?, ?)', [3, 'inner-ok']);
      });
    });

    const rows = handle.all('SELECT id, label FROM items ORDER BY id');
    assert.deepEqual(rows, [
      { id: 1, label: 'outer' },
      { id: 3, label: 'inner-ok' },
    ]);

    handle.checkpoint('TRUNCATE');
    assert.ok(getSqliteDiskSize(dbPath) > 0);
    handle.close();
  });
});

describe('appDb persistence (print_settings, kelas, sessions)', () => {
  it('persists school_profile.print_settings_json and kelas across close/reopen', async () => {
    const dataDir = path.join(tmpDir, 'appdb');
    await openAppDb(dataDir);

    const schema = buildMinimalSchema();
    writeSchemaToSqlite(schema, true);
    closeAppDb();

    await openAppDb(dataDir);
    const restored = readSchemaFromSqlite(buildMinimalSchema());
    assert.equal(restored.school_profile.print_settings?.thermal.paper_width_mm, 58);
    assert.equal(restored.school_profile.print_settings?.thermal.margin_left_mm, 3);
    assert.equal(restored.school_profile.print_settings?.a4.margin_top_mm, 15);
    assert.equal(restored.school_profile.print_settings?.a4.show_kop, false);
    assert.equal(restored.kelas.length, 1);
    assert.equal(restored.kelas[0].nama, '1A');
  });

  it('stores, reads, and prunes persistent SQLite sessions', () => {
    const now = Date.now();
    upsertSessionRow({
      token: 'tok-expired',
      userId: 'u1',
      username: 'admin',
      namaLengkap: 'Admin',
      role: 'admin',
      nisLink: null,
      createdAt: now - 5000,
      expiresAt: now - 1000,
    });
    upsertSessionRow({
      token: 'tok-valid',
      userId: 'u1',
      username: 'admin',
      namaLengkap: 'Admin',
      role: 'admin',
      nisLink: null,
      createdAt: now,
      expiresAt: now + 60_000,
    });

    const pruned = pruneExpiredSessionRows(now);
    assert.equal(pruned, 1);
    assert.equal(readSessionRow('tok-expired'), null);
    assert.equal(readSessionRow('tok-valid')?.username, 'admin');
  });

  it('handles 5,000 pembayaran rows with fast indexed query', () => {
    const db = getAppDbHandle();
    assert.ok(db, 'appDb handle should be open');

    const totalRows = 5000;
    const expectedSum = totalRows * 150000;
    const stmt = db.prepare(`
      INSERT INTO pembayaran (
        id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun,
        jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    `);
    const now = new Date().toISOString();

    db.transaction(() => {
      for (let i = 0; i < totalRows; i++) {
        stmt.run(
          `PAY-${i}`,
          `KS-${i}`,
          `BAY-${i}`,
          `100${i % 500}`,
          'J01',
          '1A',
          'TH2627',
          'SPP',
          String((i % 12) + 1).padStart(2, '0'),
          150000,
          '2026-10-15',
          '',
          'u1',
          now
        );
      }
    });

    const start = performance.now();
    const row = db.get(
      `SELECT COUNT(*) AS cnt, SUM(nominal) AS total FROM pembayaran WHERE id_tahun = ? AND jenis = ? AND deleted_at IS NULL`,
      ['TH2627', 'SPP']
    );
    const elapsedMs = performance.now() - start;

    assert.equal(Number(row?.cnt), totalRows);
    assert.equal(Number(row?.total), expectedSum);
    assert.ok(elapsedMs < 200, `Indexed aggregation took ${elapsedMs.toFixed(1)}ms (expected < 200ms)`);
  });
});

describe('syncQueueDb master & batch operations', () => {
  it('enqueues master upsert/delete (including kelas) and counts accurately', async () => {
    const qDir = path.join(tmpDir, 'queue');
    await initSyncQueueDb(qDir);
    clearAllQueue();

    enqueueQueueItem({
      id: 'q1',
      entity_type: 'kelas',
      entity_id: 'K01',
      operation: 'upsert',
      payload: { id: 'K01', nama: '1A', id_jenjang: 'J01', is_active: true },
      status: 'pending',
      attempts: 0,
      last_error: null,
      created_at: new Date().toISOString(),
      synced_at: null,
    });

    enqueueQueueItemsBatch([
      {
        id: 'q2',
        entity_type: 'kelas',
        entity_id: 'K02',
        operation: 'delete',
        payload: { id: 'K02' },
        status: 'pending',
        attempts: 0,
        last_error: null,
        created_at: new Date().toISOString(),
        synced_at: null,
      },
      {
        id: 'q3',
        entity_type: 'jenjang',
        entity_id: 'J09',
        operation: 'delete',
        payload: { id: 'J09' },
        status: 'pending',
        attempts: 0,
        last_error: null,
        created_at: new Date().toISOString(),
        synced_at: null,
      },
    ]);

    const counts = getQueueCounts();
    assert.equal(counts.pending_count, 3);
    const pending = listAllPendingOrFailedQueue();
    assert.ok(pending.some((p) => p.entity_type === 'kelas' && p.operation === 'upsert'));
    assert.ok(pending.some((p) => p.entity_type === 'kelas' && p.operation === 'delete'));
    assert.ok(pending.some((p) => p.entity_type === 'jenjang' && p.operation === 'delete'));
  });
});

describe('security helpers', () => {
  it('hashes and verifies passwords with scrypt timingSafeEqual', () => {
    const hash = hashPassword('Rahasia123!');
    assert.equal(verifyPassword('Rahasia123!', hash), true);
    assert.equal(verifyPassword('SalahPassword', hash), false);
    assert.equal(verifyPassword('Rahasia123!', 'malformed'), false);
  });

  it('validates sync endpoint URLs and blocks SSRF targets', () => {
    const prev = process.env.ALLOW_LOCAL_SYNC_TARGET;
    delete process.env.ALLOW_LOCAL_SYNC_TARGET;
    try {
      assert.equal(validateSyncEndpointUrl('https://school.example.com/api_sync.php').ok, true);
      assert.equal(validateSyncEndpointUrl('javascript:alert(1)').ok, false);
      assert.equal(validateSyncEndpointUrl('http://127.0.0.1/api_sync.php').ok, false);
      assert.equal(validateSyncEndpointUrl('http://192.168.1.10/api_sync.php').ok, false);
      assert.equal(validateSyncEndpointUrl('http://169.254.169.254/latest/meta-data/').ok, false);
    } finally {
      if (prev !== undefined) process.env.ALLOW_LOCAL_SYNC_TARGET = prev;
    }
  });

  it('manages session lifecycle in memory + SQLite', () => {
    const rec = createSession({
      id: 'u-test',
      username: 'tester',
      nama_lengkap: 'Tester',
      role: 'bendahara',
      nis_link: null,
    });
    assert.equal(getSession(rec.token)?.userId, 'u-test');
    deleteSession(rec.token);
    assert.equal(getSession(rec.token), null);
    assert.equal(typeof pruneExpiredSessions(), 'number');
  });
});

describe('txRepo on-demand SQLite queries', () => {
  it('keeps high-volume transaction arrays empty in RAM when reopening DB with 5,000 rows', () => {
    const reopened = readSchemaFromSqlite(buildMinimalSchema());
    assert.equal(reopened.pembayaran.length, 0);
    assert.equal(reopened.pemasukan.length, 0);
    assert.equal(reopened.pengeluaran.length, 0);
    assert.equal(reopened.audit_logs.length, 0);
    assert.equal(countPembayaran(), 5000);
  });

  it('supports insert, duplicate SPP detection, filtering, dashboard stats, and last-write-wins merge', async () => {
    const olderTs = '2026-10-01T08:00:00.000Z';
    const newerTs = '2026-10-02T08:00:00.000Z';

    insertPembayaran({
      id: 'TX-DUP-1',
      kode_transaksi: 'TR202610010001',
      id_bayar: 'NIS-Q-01-TH2627',
      nis: 'NIS-Q',
      id_jenjang: 'J01',
      ket_kelas: '1A',
      id_tahun: 'TH2627',
      jenis: 'SPP',
      id_bulan: '01',
      nominal: 200000,
      tanggal: '2026-10-01',
      keterangan: 'SPP Juli',
      user_id: 'u1',
      updated_at: olderTs,
      deleted_at: null,
    });

    assert.equal(findActiveSppDuplicate('NIS-Q', 'TH2627', '01')?.id, 'TX-DUP-1');
    assert.equal(findActiveSppDuplicate('NIS-Q', 'TH2627', '02'), null);

    const filtered = listPembayaran({ q: 'july-missing', matchedNis: ['NIS-Q'] });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 'TX-DUP-1');

    // Stale remote write must not overwrite newer/equal-or-later logic
    const staleMerged = mergePembayaranBatch([
      {
        ...filtered[0],
        nominal: 1,
        updated_at: '2026-09-01T00:00:00.000Z',
      },
    ]);
    assert.equal(staleMerged, 0);
    assert.equal(getPembayaranById('TX-DUP-1')?.nominal, 200000);

    // Newer remote write wins
    const freshMerged = mergePembayaranBatch([
      {
        ...filtered[0],
        nominal: 250000,
        updated_at: newerTs,
      },
    ]);
    assert.equal(freshMerged, 1);
    assert.equal(getPembayaranById('TX-DUP-1')?.nominal, 250000);

    const stats = getDashboardPayStats('2026-10-01', '2026-10', '2026-09-25');
    assert.equal(stats.bayarHariIni, 250000);
    assert.equal(stats.trxHariIni, 1);
    assert.equal(stats.recent.length, 8);

    let streamed = 0;
    await forEachPembayaranChunk(1000, (rows) => {
      streamed += rows.length;
    });
    assert.equal(streamed, countPembayaran());
  });

  it('inserts, lists, and prunes audit logs directly in SQLite', () => {
    const oldIso = new Date(Date.now() - 120 * 86400 * 1000).toISOString();
    const newIso = new Date().toISOString();
    insertAuditLog({
      id: 'AUD-OLD',
      user_id: 'u1',
      username: 'admin',
      nama_user: 'Admin',
      role: 'admin',
      aksi: 'LOGIN',
      entitas: 'auth',
      detail: 'Old login',
      created_at: oldIso,
    });
    insertAuditLog({
      id: 'AUD-NEW',
      user_id: 'u1',
      username: 'admin',
      nama_user: 'Admin',
      role: 'admin',
      aksi: 'LOGIN',
      entitas: 'auth',
      detail: 'New login',
      created_at: newIso,
    });

    const cutoff = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    const removed = pruneAuditLogsBefore(cutoff);
    assert.equal(removed, 1);
    assert.equal(countAuditLogs(), 1);
    assert.equal(listAuditLogs()[0].id, 'AUD-NEW');
  });
});

describe('URL router', () => {
  it('parses and builds routes cleanly', () => {
    assert.equal(parseRouteFromPathname('/'), null);
    assert.equal(parseRouteFromPathname('/unknown/foo'), null);
    assert.deepEqual(parseRouteFromPathname('/kasir/'), { page: 'kasir' });
    assert.deepEqual(parseRouteFromPathname('/kas/pemasukan'), { page: 'kas', kas: 'pemasukan' });
    assert.deepEqual(parseRouteFromPathname('/laporan/spp'), { page: 'laporan', laporan: 'spp' });
    assert.deepEqual(parseRouteFromPathname('/pengaturan/migrasi'), { page: 'settings', settings: 'migrasi' });

    assert.equal(buildPathFromRoute(DEFAULT_ROUTE), '/');
    assert.equal(buildPathFromRoute({ ...DEFAULT_ROUTE, page: 'kas', kas: 'pemasukan' }), '/kas/pemasukan');
    assert.equal(buildPathFromRoute({ ...DEFAULT_ROUTE, page: 'laporan', laporan: 'spp' }), '/laporan/spp');
    assert.equal(buildPathFromRoute({ ...DEFAULT_ROUTE, page: 'settings', settings: 'migrasi' }), '/settings/migrasi');
  });

  it('normalizes unauthorized routes based on user role', () => {
    const siswaAttempt = normalizeRouteForRole(
      { page: 'kasir', kas: 'pengeluaran', laporan: 'spp', settings: 'migrasi' },
      'siswa'
    );
    assert.equal(siswaAttempt.page, 'dashboard');
    assert.equal(siswaAttempt.settings, 'password');

    const ttusahaAttempt = normalizeRouteForRole(
      { page: 'laporan', kas: 'pengeluaran', laporan: 'spp', settings: 'users' },
      'ttusaha'
    );
    assert.equal(ttusahaAttempt.page, 'siswa');
    assert.equal(ttusahaAttempt.settings, 'password');

    const bendaharaAttempt = normalizeRouteForRole(
      { page: 'settings', kas: 'pemasukan', laporan: 'spp', settings: 'migrasi' },
      'bendahara'
    );
    assert.equal(bendaharaAttempt.page, 'settings');
    assert.equal(bendaharaAttempt.settings, 'password');

    const superAttempt = normalizeRouteForRole(
      { page: 'settings', kas: 'pemasukan', laporan: 'spp', settings: 'migrasi' },
      'superadmin'
    );
    assert.equal(superAttempt.page, 'settings');
    assert.equal(superAttempt.settings, 'migrasi');
  });
});

describe('legacyImporter pemasukan/pengeluaran mapping', () => {
  it('imports diverse legacy column aliases, SQL decimal strings, and warns on unrecognized columns', async () => {
    const importerDir = path.join(tmpDir, 'importer');
    fs.mkdirSync(importerDir, { recursive: true });
    process.env.DATA_DIR = importerDir;

    const { initMainDb } = await import('../server/db');
    const { normalizeAndImportTables } = await import('../server/legacyImporter');
    const { listKas } = await import('../server/txRepo');

    await initMainDb();

    const parsedTables = new Map<string, Array<Map<string, string | number | null>>>();
    parsedTables.set('pemasukan', [
      new Map<string, string | number | null>([
        ['id_masuk', 1],
        ['kd_masuk', 'LL'],
        ['tgl_masuk', '2026-12-10'],
        ['jml_masuk', '195000.00'],
        ['ket_masuk', 'Sumbangan Donatur'],
      ]),
      new Map<string, string | number | null>([
        ['id_masuk', 2],
        ['kd_masuk', 'KB'],
        ['tgl_masuk', '15-12-2026'],
        ['jml_masuk', 'Rp. 1.250.000,00'],
        ['ket_masuk', 'Kembalian Kas'],
      ]),
    ]);
    parsedTables.set('pengeluaran', [
      new Map<string, string | number | null>([
        ['id_keluar', 10],
        ['jns_keluar', 'PU'],
        ['tgl_keluar', '2026-12-20'],
        ['debet', 0],
        ['kredit', '250.000,00'],
        ['keperluan', 'ATK Kantor'],
      ]),
      new Map<string, string | number | null>([
        ['id_keluar', 11],
        ['jns_keluar', 'MI'],
        ['tgl_keluar', '2026-12-21'],
        ['debet', '300000'],
        ['kredit', 0],
        ['keperluan', 'Listrik MI'],
      ]),
    ]);
    parsedTables.set('kas_keluar', [
      new Map<string, string | number | null>([
        ['id_x', 1],
        ['kolom_aneh', 'abc'],
      ]),
    ]);

    const result = await normalizeAndImportTables(
      parsedTables,
      [
        { name: 'pemasukan', target: 'pemasukan' },
        { name: 'pengeluaran', target: 'pengeluaran' },
        { name: 'kas_keluar', target: 'pengeluaran' },
      ],
      'dump',
      { userId: 'u-test', username: 'tester', namaLengkap: 'Tester', role: 'superadmin' },
      false
    );

    const pemasukanSummary = result.tables.find((s) => s.source_table === 'pemasukan');
    const pengeluaranSummary = result.tables.find((s) => s.source_table === 'pengeluaran');
    const unknownSummary = result.tables.find((s) => s.source_table === 'kas_keluar');

    assert.equal(pemasukanSummary?.inserted, 2);
    assert.equal(pemasukanSummary?.skipped, 0);
    assert.equal(pengeluaranSummary?.inserted, 2);
    assert.equal(pengeluaranSummary?.skipped, 0);
    assert.equal(unknownSummary?.skipped, 1);
    assert.ok(result.warnings.some((w) => w.includes('kas_keluar') && w.includes('kolom_aneh')));

    const inRows = listKas('pemasukan');
    assert.equal(inRows.length, 2);
    assert.ok(inRows.some((r) => r.nominal === 195000 && r.id_jenis === 'LL' && r.keterangan === 'Sumbangan Donatur'));
    assert.ok(inRows.some((r) => r.nominal === 1250000 && r.id_jenis === 'KB' && r.tanggal === '2026-12-15'));

    const outRows = listKas('pengeluaran');
    assert.equal(outRows.length, 2);
    assert.ok(outRows.some((r) => r.nominal === 250000 && r.id_jenis === 'PU' && r.keterangan === 'ATK Kantor'));
    assert.ok(outRows.some((r) => r.nominal === 300000 && r.id_jenis === 'MI' && r.keterangan === 'Listrik MI'));
  });

  it('auto-syncs Master Data Kelas immediately after importing siswa and kelas_siswa', async () => {
    const { getDb } = await import('../server/db');
    const { normalizeAndImportTables } = await import('../server/legacyImporter');
    const db = getDb();
    db.kelas = [];
    db.siswa = [];
    db.kelas_siswa = [];

    const parsedTables = new Map<string, Array<Map<string, string | number | null>>>();
    parsedTables.set('jenjang', [
      new Map<string, string | number | null>([
        ['id', 'SMP'],
        ['nama', 'SMP'],
      ]),
    ]);
    parsedTables.set('siswa', [
      new Map<string, string | number | null>([
        ['nis', '262707001'],
        ['nama', 'Siswa Satu'],
        ['id_jenjang', 'SMP'],
        ['kelas', '7 A'],
        ['spp', 185000],
        ['angkatan', 2026],
      ]),
    ]);
    parsedTables.set('kelas_siswa', [
      new Map<string, string | number | null>([
        ['nis', '262707001'],
        ['id_tahun', 'TH2627'],
        ['nama_kelas', '8 B'],
      ]),
    ]);

    await normalizeAndImportTables(
      parsedTables,
      [
        { name: 'jenjang', target: 'jenjang' },
        { name: 'siswa', target: 'siswa' },
        { name: 'kelas_siswa', target: 'kelas_siswa' },
      ],
      'dump',
      { userId: 'u-test', username: 'tester', namaLengkap: 'Tester', role: 'superadmin' },
      false
    );

    const k7a = db.kelas.find((k) => k.nama === '7 A');
    const k8b = db.kelas.find((k) => k.nama === '8 B');
    assert.ok(k7a && k7a.id_jenjang === 'SMP' && k7a.is_active === true);
    assert.ok(k8b && k8b.is_active === true);
    assert.equal(db.kelas.length, 2);
  });

  it('preserves multi-TA kelas_siswa history with alternate TA columns, colliding IDs, and date fallback', async () => {
    const { getDb } = await import('../server/db');
    const { normalizeAndImportTables } = await import('../server/legacyImporter');
    const db = getDb();
    db.siswa = [
      {
        nis: '24250001',
        nama: 'Budi Kelas 9',
        id_jenjang: 'SMP',
        kelas: '9 A',
        spp_nominal: 200000,
        angkatan: 2024,
        ttl: '',
        kelamin: 'L',
        created_at: '2024-07-15',
        updated_at: new Date().toISOString(),
        deleted_at: null,
      },
    ];
    db.kelas_siswa = [];

    const parsedTables = new Map<string, Array<Map<string, string | number | null>>>();
    parsedTables.set('kelas_siswa', [
      new Map<string, string | number | null>([
        ['id', 'dup-id'],
        ['nis', '24250001'],
        ['thn_ajaran', '2024/2025'],
        ['nama_kelas', '7 A'],
      ]),
      new Map<string, string | number | null>([
        ['id', 'dup-id'],
        ['nis', '24250001'],
        ['id_ta', '25/26'],
        ['nama_kelas', '8 A'],
      ]),
      new Map<string, string | number | null>([
        ['id', ''],
        ['nis', '24250001'],
        ['tgl_upload', '2026-07-15'],
        ['nama_kelas', '9 A'],
      ]),
    ]);

    const res = await normalizeAndImportTables(
      parsedTables,
      [{ name: 'kelas_siswa', target: 'kelas_siswa' }],
      'dump',
      { userId: 'u-test', username: 'tester', namaLengkap: 'Tester', role: 'superadmin' },
      false
    );

    const history = db.kelas_siswa.filter((k) => k.nis === '24250001' && !k.deleted_at);
    assert.equal(history.length, 3);
    assert.deepEqual(
      history.map((h) => `${h.id_tahun}:${h.nama_kelas}`).sort(),
      ['TH2425:7 A', 'TH2526:8 A', 'TH2627:9 A']
    );
    assert.equal(new Set(history.map((h) => h.id)).size, 3);
    assert.ok(res.tables[0].adjustments.some((a) => a.includes('diturunkan dari tanggal upload')));

    // Verify clear warnings when TA column AND date are missing and rows collapse onto active TA
    db.kelas_siswa = [];
    const noTaTables = new Map<string, Array<Map<string, string | number | null>>>();
    noTaTables.set('kelas_siswa', [
      new Map<string, string | number | null>([
        ['nis', '24250001'],
        ['nama_kelas', '7 A'],
        ['kolom_aneh', 'foo'],
      ]),
      new Map<string, string | number | null>([
        ['nis', '24250001'],
        ['nama_kelas', '9 A'],
        ['kolom_aneh', 'bar'],
      ]),
    ]);
    const warnRes = await normalizeAndImportTables(
      noTaTables,
      [{ name: 'kelas_siswa', target: 'kelas_siswa' }],
      'dump',
      { userId: 'u-test', username: 'tester', namaLengkap: 'Tester', role: 'superadmin' },
      false
    );
    assert.ok(warnRes.warnings.some((w) => w.includes('tidak memiliki kolom Tahun Ajaran') && w.includes('kolom_aneh')));
    assert.ok(warnRes.warnings.some((w) => w.includes('menimpa riwayat kelas lain')));
  });
});

describe('siswaStatus helpers', () => {
  it('classifies alumni/lulus classes accurately without false positives', () => {
    for (const k of ['LULUS', 'Lulus 2025', 'LULUS2025', 'LULUS_2025', 'Kelas Lulus', 'ALUMNI', 'Alumni 2024']) {
      assert.equal(isAlumniKelas(k), true, `Expected alumni for "${k}"`);
    }
    for (const k of ['7 A', '9 G', '12 IPA 1', 'KELAS 10', 'Kelulusan', '']) {
      assert.equal(isAlumniKelas(k), false, `Expected active for "${k}"`);
    }
  });

  it('matches multi-token, case-insensitive, whitespace-normalized queries across nis, nama, kelas', () => {
    const siswa = { nis: '2026001', nama: 'Muhammad Ali Akbar', kelas: '7 A' };
    assert.equal(matchesSiswaQuery(siswa, ''), true);
    assert.equal(matchesSiswaQuery(siswa, '   '), true);
    assert.equal(matchesSiswaQuery(siswa, 'ali'), true);
    assert.equal(matchesSiswaQuery(siswa, '  muhammad   7  '), true);
    assert.equal(matchesSiswaQuery(siswa, '2026001 akbar'), true);
    assert.equal(matchesSiswaQuery(siswa, 'ali 8'), false);
    assert.equal(matchesSiswaQuery(siswa, 'budi'), false);
  });

  it('detects final grade classes (6, 9, 12 and Roman VI, IX, XII) accurately', () => {
    for (const k of ['6', '6A', '6 A', 'KELAS 6', 'VI', 'VI-A', '9', '9 G', 'IX', 'IX B', '12', '12 IPA 1', 'XII', 'XII TKJ 2']) {
      assert.equal(isFinalGradeKelas(k), true, `Expected final grade for "${k}"`);
    }
    for (const k of ['1 A', '5 A', '7 A', '8 G', '10 IPA 1', '11 TKJ', '16 A', '19', '120', 'VII A', 'VIII B', 'XI A', 'LULUS', 'LULUS 2025', '']) {
      assert.equal(isFinalGradeKelas(k), false, `Expected non-final grade for "${k}"`);
    }
  });

  it('sorts classes by id_jenjang (J01-J06) then nama and excludes inactive master classes', () => {
    const masterKelas = [
      { id: 'K4', nama: '10 A', id_jenjang: 'J03', is_active: true },
      { id: 'K1', nama: '7 B', id_jenjang: 'J02', is_active: true },
      { id: 'K2', nama: '7 A', id_jenjang: 'J02', is_active: true },
      { id: 'K0', nama: '1 A', id_jenjang: 'J01', is_active: true },
      { id: 'K5', nama: 'LAMA 9 Z', id_jenjang: 'J02', is_active: false },
      { id: 'K6', nama: 'LULUS', id_jenjang: '', is_active: true },
      { id: 'K7', nama: '12 A', id_jenjang: 'J06', is_active: true },
    ];
    assert.deepEqual(
      sortKelasItems(masterKelas.filter((k) => k.is_active)).map((k) => k.nama),
      ['1 A', '7 A', '7 B', '10 A', '12 A', 'LULUS']
    );
    const names = buildSortedActiveKelasNames(masterKelas, [
      { kelas: 'LAMA 9 Z', id_jenjang: 'J02' },
      { kelas: '8 C', id_jenjang: 'J02' },
      { kelas: '', id_jenjang: 'J01' },
    ]);
    assert.deepEqual(names, ['1 A', '7 A', '7 B', '8 C', '10 A', '12 A', 'LULUS']);
  });

  it('extracts grade levels and builds TA/jenjang codes for auto-generated NIS', () => {
    assert.equal(extractTingkatKelas('7 A'), '7');
    assert.equal(extractTingkatKelas('8C'), '8');
    assert.equal(extractTingkatKelas('10 IPA 1'), '10');
    assert.equal(extractTingkatKelas('12 TKJ 2'), '12');
    assert.equal(extractTingkatKelas('VI A'), '6');
    assert.equal(extractTingkatKelas('VII B'), '7');
    assert.equal(extractTingkatKelas('XII A'), '12');
    assert.equal(extractTingkatKelas('LULUS'), '');
    assert.equal(extractTingkatKelas(''), '');

    assert.equal(buildTaCode4({ id: 'TH2627', label: '2026/2027' }), '2627');
    assert.equal(buildTaCode4({ id: 'TH2526', label: '2025 - 2026' }), '2526');
    assert.equal(buildTaCode4({ id: 'TH2425', label: '' }), '2425');

    assert.equal(buildJenjangCode2('J02'), '02');
    assert.equal(buildJenjangCode2('J1'), '01');
    assert.equal(buildJenjangCode2('J06'), '06');

    assert.equal(normalizeKodeSekolah(''), '0000');
    assert.equal(normalizeKodeSekolah(null), '0000');
    assert.equal(normalizeKodeSekolah('1234'), '1234');
    assert.equal(normalizeKodeSekolah(' 09-87 '), '0987');
  });
});
