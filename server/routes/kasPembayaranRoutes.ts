import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { isAlumniKelas } from '../../src/lib/siswaStatus';
import type { Pembayaran } from '../../src/types';
import {
  enqueueSync,
  enqueueSyncBatch,
  getDb,
  nextReceiptCode,
  saveDb,
  writeAudit,
  type SyncBatchEntry,
} from '../db';
import { getQueueCounts } from '../syncQueueDb';
import { requireAuth, requireRoles } from '../http/auth';
import {
  buildReceiptFromCode,
  buildReceiptFromRows,
  canRoleVoidDate,
  enrichPembayaran,
  getServerTodayYmd,
} from '../http/receipts';
import {
  getDashboardKasStats,
  getDashboardPayStats,
  getKasById,
  getPembayaranById,
  getPembayaranByKode,
  getPembayaranByNisTanggal,
  getRecentReceiptRows,
  getSppPaidSummaryByMonth,
  insertKas,
  listKas,
  listPembayaran,
  softDeleteKas,
  softDeletePembayaranByIds,
  upsertPembayaranBatch,
} from '../txRepo';

const router = Router();

const paySchema = z.object({
  nis: z.string().min(1).max(30),
  id_tahun: z.string().min(1).max(12),
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z
    .array(
      z.object({
        jenis: z.string().min(1).max(10),
        id_bulan: z.string().nullable().optional(),
        nominal: z.number().int().positive(),
        keterangan: z.string().max(150).optional(),
      })
    )
    .min(1),
});

const voidPaymentReasonSchema = z.object({
  reason: z.string().trim().min(3, 'Alasan pembatalan minimal 3 karakter.').max(200, 'Alasan maksimal 200 karakter.'),
});

const kasSchema = z.object({
  id_jenis: z.string().min(1).max(10),
  nominal: z.number().int().positive(),
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  keterangan: z.string().min(1).max(160),
});

// SQL-aggregated dashboard endpoint — constant low RAM regardless of row count
router.get('/api/dashboard', requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth!.role === 'siswa') {
    const nis = req.auth!.nisLink;
    const student = nis ? db.siswa.find((s) => s.nis === nis && !s.deleted_at) : undefined;
    const pays = nis ? enrichPembayaran(listPembayaran({ nis, orderBy: 'desc' })) : [];
    res.json({ student: student || null, payments: pays });
    return;
  }

  const todayStr = getServerTodayYmd();
  const monthPrefix = todayStr.slice(0, 7);

  const trend: Array<{ tanggal: string; label: string; masuk: number; keluar: number }> = [];
  const trendMap = new Map<string, { tanggal: string; label: string; masuk: number; keluar: number }>();
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const label = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
    const entry = { tanggal: key, label, masuk: 0, keluar: 0 };
    trend.push(entry);
    trendMap.set(key, entry);
  }
  const trendStartDate = trend[0]?.tanggal || todayStr;

  const siswaCountByJenjang = new Map<string, number>();
  let totalSiswa = 0;
  let totalAlumni = 0;
  for (const s of db.siswa) {
    if (s.deleted_at) continue;
    if (isAlumniKelas(s.kelas)) {
      totalAlumni++;
      continue;
    }
    totalSiswa++;
    siswaCountByJenjang.set(s.id_jenjang, (siswaCountByJenjang.get(s.id_jenjang) || 0) + 1);
  }

  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || 'ALL';
  const rawTahun = String(req.query.tahun || '').trim();
  const selectedTahun = rawTahun || activeTa;

  const payStats = getDashboardPayStats(todayStr, monthPrefix, trendStartDate, selectedTahun);
  const inStats = getDashboardKasStats('pemasukan', todayStr, monthPrefix, trendStartDate);
  const outStats = getDashboardKasStats('pengeluaran', todayStr, monthPrefix, trendStartDate);

  for (const [tgl, amt] of payStats.trendByDate) {
    const bucket = trendMap.get(tgl);
    if (bucket) bucket.masuk += amt;
  }
  for (const [tgl, amt] of inStats.trendByDate) {
    const bucket = trendMap.get(tgl);
    if (bucket) bucket.masuk += amt;
  }
  for (const [tgl, amt] of outStats.trendByDate) {
    const bucket = trendMap.get(tgl);
    if (bucket) bucket.keluar += amt;
  }

  const byJenjang = db.jenjang
    .map((j) => ({
      id: j.id,
      nama: j.nama,
      is_active: j.is_active !== false,
      siswa_count: siswaCountByJenjang.get(j.id) || 0,
      total_bayar: payStats.totalByJenjang.get(j.id) || 0,
    }))
    .filter((j) => j.is_active || j.siswa_count > 0 || j.total_bayar > 0);

  const counts = getQueueCounts();
  res.json({
    today: todayStr,
    tahun_ajaran: selectedTahun,
    summary: {
      total_siswa: totalSiswa,
      total_alumni: totalAlumni,
      masuk_hari_ini: payStats.bayarHariIni + inStats.hariIni,
      keluar_hari_ini: outStats.hariIni,
      trx_hari_ini: payStats.trxHariIni,
      masuk_bulan_ini: payStats.bayarBulanIni + inStats.bulanIni,
      keluar_bulan_ini: outStats.bulanIni,
      saldo_bulan_ini: payStats.bayarBulanIni + inStats.bulanIni - outStats.bulanIni,
    },
    trend,
    by_jenjang: byJenjang,
    recent_payments: enrichPembayaran(payStats.recent),
    sync_pending: counts.pending_count + counts.failed_count,
  });
});

router.get('/api/pembayaran', requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth!.role === 'siswa') {
    const nis = req.auth!.nisLink;
    const rows = nis ? listPembayaran({ nis, orderBy: 'desc', limit: 300 }) : [];
    res.json(enrichPembayaran(rows));
    return;
  }

  const start = String(req.query.start || '') || undefined;
  const end = String(req.query.end || '') || undefined;
  const jenis = String(req.query.jenis || '') || undefined;
  const jenjang = String(req.query.jenjang || '') || undefined;
  const q = String(req.query.q || '').trim().toLowerCase() || undefined;
  const matchedNis = q
    ? db.siswa.filter((s) => s.nama.toLowerCase().includes(q)).map((s) => s.nis)
    : undefined;

  const rows = listPembayaran({ start, end, jenis, jenjang, q, matchedNis, orderBy: 'desc', limit: 300 });
  res.json(enrichPembayaran(rows));
});

router.post('/api/pembayaran', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const parsed = paySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data transaksi pembayaran tidak valid.' });
    return;
  }
  const db = getDb();
  const siswa = db.siswa.find((s) => s.nis === parsed.data.nis.trim() && !s.deleted_at);
  if (!siswa) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }

  if (!db.tahun_ajaran.some((t) => t.id === parsed.data.id_tahun)) {
    res.status(400).json({ error: 'Tahun ajaran tidak valid.' });
    return;
  }

  const seenBulan = new Set<string>();
  const normalizedItems = parsed.data.items.map((item) => {
    const normalizedJenis = item.jenis.trim().toUpperCase() === 'SP' ? 'SPP' : item.jenis.trim().toUpperCase();
    const rawBulan = typeof item.id_bulan === 'string' ? item.id_bulan.trim() : '';
    const idBulan = normalizedJenis === 'SPP' ? rawBulan || null : null;
    return { item, normalizedJenis, idBulan };
  });

  // Validate all SPP items against academic month list & remaining monthly balance BEFORE inserting any row
  const sppSummary = getSppPaidSummaryByMonth(siswa.nis, parsed.data.id_tahun);
  const sppTarget = Math.max(0, Number(siswa.spp_nominal) || 0);
  for (const { item, normalizedJenis, idBulan } of normalizedItems) {
    if (normalizedJenis === 'SPP') {
      if (!idBulan) {
        res.status(400).json({ error: 'Bulan pembayaran SPP wajib dipilih.' });
        return;
      }
      const bulanRow = db.bulan_akademik.find((b) => b.id === idBulan);
      if (!bulanRow) {
        res.status(400).json({ error: `Bulan akademik SPP (${idBulan}) tidak valid.` });
        return;
      }
      const bName = bulanRow.nama;
      if (seenBulan.has(idBulan)) {
        res.status(409).json({ error: `SPP bulan ${bName} tercatat lebih dari sekali dalam transaksi ini.` });
        return;
      }
      seenBulan.add(idBulan);
      const prev = sppSummary.get(idBulan) || { total: 0, count: 0 };
      if (sppTarget > 0) {
        if (prev.total >= sppTarget) {
          res.status(409).json({ error: `SPP bulan ${bName} untuk tahun ajaran ini sudah lunas.` });
          return;
        }
        const sisa = sppTarget - prev.total;
        if (item.nominal > sisa) {
          res.status(409).json({
            error: `Nominal SPP bulan ${bName} melebihi sisa tagihan (Rp ${sisa.toLocaleString('id-ID')}).`,
          });
          return;
        }
      } else if (prev.count > 0) {
        res.status(409).json({ error: `SPP bulan ${bName} untuk tahun ajaran ini sudah dibayar.` });
        return;
      }
    }
  }

  const ts = new Date().toISOString();
  const kodeTransaksi = nextReceiptCode(parsed.data.tanggal);
  const taLabel = db.tahun_ajaran.find((t) => t.id === parsed.data.id_tahun)?.label || parsed.data.id_tahun;
  const created: Pembayaran[] = normalizedItems.map(({ item, normalizedJenis, idBulan }, idx) => {
    const prev = idBulan ? sppSummary.get(idBulan) || { total: 0, count: 0 } : null;
    const isInstallmentFollowUp = Boolean(idBulan && prev && prev.count > 0);
    const uniqueSuffix = `${idx + 1}-${crypto.randomBytes(2).toString('hex')}`;
    const idBayar = idBulan
      ? isInstallmentFollowUp
        ? `${siswa.nis}-${idBulan}-${parsed.data.id_tahun}-C${prev!.count + 1}-${uniqueSuffix}`
        : `${siswa.nis}-${idBulan}-${parsed.data.id_tahun}`
      : `${siswa.nis}-${normalizedJenis}-${Date.now().toString(36).slice(-4)}-${uniqueSuffix}`;

    let keterangan = item.keterangan?.trim() || '';
    if (normalizedJenis === 'SPP' && idBulan && !keterangan) {
      const bName = db.bulan_akademik.find((b) => b.id === idBulan)?.nama || idBulan;
      const prevTotal = prev?.total || 0;
      if (sppTarget > 0 && prevTotal + item.nominal < sppTarget) {
        keterangan = `Bayar Sebagian SPP ${bName} (${taLabel}) · Sisa Rp ${(sppTarget - prevTotal - item.nominal).toLocaleString('id-ID')}`;
      } else if (prevTotal > 0) {
        keterangan = `Pelunasan SPP ${bName} (${taLabel})`;
      } else {
        keterangan = `SPP ${bName} (${taLabel})`;
      }
    }

    return {
      id: crypto.randomUUID(),
      kode_transaksi: kodeTransaksi,
      id_bayar: idBayar,
      nis: siswa.nis,
      id_jenjang: siswa.id_jenjang,
      ket_kelas: siswa.kelas,
      id_tahun: parsed.data.id_tahun,
      jenis: normalizedJenis,
      id_bulan: idBulan,
      nominal: item.nominal,
      tanggal: parsed.data.tanggal,
      keterangan,
      user_id: req.auth!.userId,
      updated_at: ts,
      deleted_at: null,
    };
  });

  upsertPembayaranBatch(created);
  for (const pay of created) {
    enqueueSync('pembayaran', pay.id, 'upsert', pay as unknown as Record<string, unknown>);
  }

  const total = created.reduce((s, i) => s + i.nominal, 0);
  writeAudit(
    req.auth!,
    'PEMBAYARAN',
    'pembayaran',
    `${kodeTransaksi} · ${siswa.nis} (${siswa.nama}) · ${created.length} item · Rp ${total.toLocaleString('id-ID')}`
  );
  saveDb();

  res.status(201).json({
    kode_transaksi: kodeTransaksi,
    receipt: buildReceiptFromCode(kodeTransaksi),
    items: enrichPembayaran(created),
  });
});

router.get('/api/pembayaran/last', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 30);
  const db = getDb();
  const siswaMap = new Map(db.siswa.map((s) => [s.nis, s.nama]));
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));

  const groups = new Map<
    string,
    {
      kode_transaksi: string;
      tanggal: string;
      updated_at: string;
      nis: string;
      siswa_nama: string;
      kelas: string;
      jenjang: string;
      labels: string[];
      item_count: number;
      total: number;
      kasir: string;
    }
  >();

  const active = getRecentReceiptRows(limit);

  for (const p of active) {
    let g = groups.get(p.kode_transaksi);
    if (!g) {
      if (groups.size >= limit) continue;
      g = {
        kode_transaksi: p.kode_transaksi,
        tanggal: p.tanggal,
        updated_at: p.updated_at,
        nis: p.nis,
        siswa_nama: siswaMap.get(p.nis) || p.nis,
        kelas: p.ket_kelas,
        jenjang: jenjangMap.get(p.id_jenjang) || p.id_jenjang,
        labels: [],
        item_count: 0,
        total: 0,
        kasir: userMap.get(p.user_id) || 'Petugas',
      };
      groups.set(p.kode_transaksi, g);
    }
    let lbl = p.jenis === 'SPP' && p.id_bulan ? `SPP ${bulanMap.get(p.id_bulan) || p.id_bulan}` : jenisMap.get(p.jenis) || p.jenis;
    if (p.jenis === 'SPP' && p.keterangan) {
      if (/bayar sebagian|sebagian|cicil/i.test(p.keterangan)) {
        lbl += ' (Bayar Sebagian)';
      } else if (/pelunasan/i.test(p.keterangan)) {
        lbl += ' (Pelunasan)';
      }
    }
    g.labels.push(lbl);
    g.item_count += 1;
    g.total += p.nominal;
  }

  res.json(
    [...groups.values()].map((g) => ({
      kode_transaksi: g.kode_transaksi,
      tanggal: g.tanggal,
      nis: g.nis,
      siswa_nama: g.siswa_nama,
      kelas: g.kelas,
      jenjang: g.jenjang,
      ringkasan: g.labels.slice(0, 3).join(', ') + (g.labels.length > 3 ? ` +${g.labels.length - 3}` : ''),
      item_count: g.item_count,
      total: g.total,
      kasir: g.kasir,
    }))
  );
});

router.get('/api/pembayaran/receipt/:kode', requireAuth, (req, res) => {
  const receipt = buildReceiptFromCode(req.params.kode);
  if (!receipt) {
    res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
    return;
  }
  if (req.auth!.role === 'siswa' && receipt.nis !== req.auth!.nisLink) {
    res.status(403).json({ error: 'Tidak memiliki akses ke kwitansi ini.' });
    return;
  }
  res.json(receipt);
});

router.get('/api/pembayaran/receipt-day/:nis/:tanggal', requireAuth, (req, res) => {
  const nis = req.params.nis.trim();
  const tanggal = req.params.tanggal.trim().slice(0, 10);
  if (req.auth!.role === 'siswa' && nis !== req.auth!.nisLink) {
    res.status(403).json({ error: 'Tidak memiliki akses ke kwitansi siswa lain.' });
    return;
  }
  const rows = getPembayaranByNisTanggal(nis, tanggal);
  const receipt = buildReceiptFromRows(rows);
  if (!receipt) {
    res.status(404).json({ error: 'Tidak ada transaksi siswa pada tanggal tersebut.' });
    return;
  }
  res.json(receipt);
});

router.get('/api/pembayaran/receipt-item/:id', requireAuth, (req, res) => {
  const row = getPembayaranById(req.params.id.trim());
  if (!row) {
    res.status(404).json({ error: 'Item transaksi tidak ditemukan.' });
    return;
  }
  if (req.auth!.role === 'siswa' && row.nis !== req.auth!.nisLink) {
    res.status(403).json({ error: 'Tidak memiliki akses ke transaksi siswa lain.' });
    return;
  }
  res.json(buildReceiptFromRows([row]));
});

router.delete('/api/pembayaran/receipt/:kode', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const rawReason = req.body?.reason ?? req.query?.reason ?? '';
  const parsedReason = voidPaymentReasonSchema.safeParse({ reason: String(rawReason) });
  if (!parsedReason.success) {
    res.status(400).json({ error: parsedReason.error.issues[0]?.message || 'Alasan pembatalan wajib diisi.' });
    return;
  }
  const kode = String(req.params.kode || '').trim();
  const rows = getPembayaranByKode(kode);
  if (rows.length === 0) {
    res.status(404).json({ error: 'Kwitansi tidak ditemukan atau sudah dibatalkan.' });
    return;
  }
  if (rows.some((r) => !canRoleVoidDate(req.auth!.role, r.tanggal))) {
    res.status(403).json({
      error: 'Bendahara hanya dapat membatalkan transaksi hari ini. Hubungi Admin atau Super Admin untuk transaksi tanggal sebelumnya.',
    });
    return;
  }
  const ts = new Date().toISOString();
  const total = rows.reduce((sum, r) => sum + r.nominal, 0);
  softDeletePembayaranByIds(rows.map((r) => r.id), ts);
  const entries: SyncBatchEntry[] = rows.map((row) => ({
    entityType: 'pembayaran',
    entityId: row.id,
    operation: 'delete',
    payload: { ...row, deleted_at: ts, updated_at: ts } as unknown as Record<string, unknown>,
  }));
  enqueueSyncBatch(entries, 2000);
  writeAudit(
    req.auth!,
    'DELETE',
    'pembayaran',
    `Membatalkan kwitansi ${kode} (${rows.length} item, total Rp ${total.toLocaleString('id-ID')}) · Alasan: ${parsedReason.data.reason}`
  );
  res.json({ ok: true, voided_count: rows.length });
});

router.delete('/api/pembayaran/:id', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const rawReason = req.body?.reason ?? req.query?.reason ?? '';
  const parsedReason = voidPaymentReasonSchema.safeParse({ reason: String(rawReason) });
  if (!parsedReason.success) {
    res.status(400).json({ error: parsedReason.error.issues[0]?.message || 'Alasan pembatalan wajib diisi.' });
    return;
  }
  const row = getPembayaranById(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    return;
  }
  if (!canRoleVoidDate(req.auth!.role, row.tanggal)) {
    res.status(403).json({
      error: 'Bendahara hanya dapat membatalkan transaksi hari ini. Hubungi Admin atau Super Admin untuk transaksi tanggal sebelumnya.',
    });
    return;
  }
  const ts = new Date().toISOString();
  softDeletePembayaranByIds([row.id], ts);
  enqueueSync('pembayaran', row.id, 'delete', { ...row, deleted_at: ts, updated_at: ts } as unknown as Record<string, unknown>);
  writeAudit(
    req.auth!,
    'DELETE',
    'pembayaran',
    `Membatalkan ${row.kode_transaksi} (${row.jenis}) Rp ${row.nominal.toLocaleString('id-ID')} · Alasan: ${parsedReason.data.reason}`
  );
  res.json({ ok: true });
});

router.get('/api/kas/:kind', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'pemasukan' && kind !== 'pengeluaran') {
    res.status(404).json({ error: 'Jenis kas tidak dikenali.' });
    return;
  }
  const db = getDb();
  const start = String(req.query.start || '');
  const end = String(req.query.end || '');
  const jenisMap = new Map(
    (kind === 'pemasukan' ? db.jenis_masuk : db.jenis_keluar).map((j) => [j.id, j.nama])
  );
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));

  const rows = listKas(kind, {
    start: start || undefined,
    end: end || undefined,
    orderBy: 'desc',
    limit: start || end ? undefined : 500,
  });

  res.json(
    rows.map((r) => ({
      ...r,
      jenis_nama: jenisMap.get(r.id_jenis) || r.id_jenis,
      user_nama: userMap.get(r.user_id) || 'Petugas',
    }))
  );
});

router.post('/api/kas/:kind', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'pemasukan' && kind !== 'pengeluaran') {
    res.status(404).json({ error: 'Jenis kas tidak dikenali.' });
    return;
  }
  const parsed = kasSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data transaksi kas tidak valid.' });
    return;
  }
  const entry = {
    id: crypto.randomUUID(),
    id_jenis: parsed.data.id_jenis.trim().toUpperCase(),
    nominal: parsed.data.nominal,
    tanggal: parsed.data.tanggal,
    keterangan: parsed.data.keterangan.trim(),
    user_id: req.auth!.userId,
    updated_at: new Date().toISOString(),
    deleted_at: null,
  };
  insertKas(kind, entry);
  enqueueSync(kind, entry.id, 'upsert', entry as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'CREATE', kind, `${entry.id_jenis} · ${entry.keterangan} · Rp ${entry.nominal.toLocaleString('id-ID')}`);
  res.status(201).json(entry);
});

router.delete('/api/kas/:kind/:id', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'pemasukan' && kind !== 'pengeluaran') {
    res.status(404).json({ error: 'Jenis kas tidak dikenali.' });
    return;
  }
  const row = getKasById(kind, req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Data kas tidak ditemukan.' });
    return;
  }
  const ts = new Date().toISOString();
  softDeleteKas(kind, row.id, ts);
  enqueueSync(kind, row.id, 'delete', { ...row, deleted_at: ts, updated_at: ts } as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'DELETE', kind, `Menghapus ${row.keterangan} (Rp ${row.nominal})`);
  res.json({ ok: true });
});

export default router;
