import { Router } from 'express';
import writeXlsxFile, { type Row } from 'write-excel-file/node';
import { buildSortedActiveKelasNames, isAlumniKelas } from '../../src/lib/siswaStatus';
import type { Pembayaran } from '../../src/types';
import { getDb } from '../db';
import { requireAuth, requireRoles } from '../http/auth';
import { XLSX_MIME, enrichPembayaran, getServerTodayYmd, xlsHeader } from '../http/receipts';
import { getSppMatrixByYear, listKas, listPembayaran } from '../txRepo';

const router = Router();

function cmpNatural(a: string, b: string): number {
  return String(a || '').localeCompare(String(b || ''), 'id', { numeric: true, sensitivity: 'base' });
}

function compareByKelasAndNama(
  a: { kelas: string; nama: string; nis?: string },
  b: { kelas: string; nama: string; nis?: string }
): number {
  const aa = isAlumniKelas(a.kelas);
  const ab = isAlumniKelas(b.kelas);
  if (aa !== ab) return aa ? 1 : -1;
  return cmpNatural(a.kelas, b.kelas) || cmpNatural(a.nama, b.nama) || cmpNatural(a.nis || '', b.nis || '');
}

function getLatestKelasHistoryByNis(db: ReturnType<typeof getDb>, tahun: string) {
  const latest = new Map<string, (typeof db.kelas_siswa)[number]>();
  for (const ks of db.kelas_siswa) {
    if (ks.deleted_at || ks.id_tahun !== tahun) continue;
    const prev = latest.get(ks.nis);
    const curKey = `${ks.tgl_upload || ''}|${ks.updated_at || ''}`;
    const prevKey = prev ? `${prev.tgl_upload || ''}|${prev.updated_at || ''}` : '';
    if (!prev || curKey >= prevKey) {
      latest.set(ks.nis, ks);
    }
  }
  return latest;
}

function buildKelasRosterForYear(
  db: ReturnType<typeof getDb>,
  tahun: string,
  activeTa: string,
  kelas: string,
  historicalPays: Pembayaran[]
) {
  const siswaByNis = new Map<string, (typeof db.siswa)[number]>();
  for (const s of db.siswa) {
    const prev = siswaByNis.get(s.nis);
    if (!prev || (prev.deleted_at && !s.deleted_at)) {
      siswaByNis.set(s.nis, s);
    }
  }

  const latestHistoryByNis = getLatestKelasHistoryByNis(db, tahun);
  let students: Array<{
    nis: string;
    nama: string;
    id_jenjang: string;
    kelas: string;
    spp_nominal: number;
  }> = [];

  if (kelas !== 'ALL') {
    const memberMap = new Map<string, string>(); // nis -> id_jenjang fallback
    for (const [nis, ks] of latestHistoryByNis.entries()) {
      if (ks.nama_kelas === kelas) {
        memberMap.set(nis, siswaByNis.get(nis)?.id_jenjang || '');
      }
    }
    for (const p of historicalPays) {
      if (!memberMap.has(p.nis)) {
        memberMap.set(p.nis, p.id_jenjang || siswaByNis.get(p.nis)?.id_jenjang || '');
      }
    }

    if (memberMap.size > 0) {
      students = Array.from(memberMap.entries()).map(([nis, fallbackJenjang]) => {
        const s = siswaByNis.get(nis);
        return {
          nis,
          nama: s?.nama || nis,
          id_jenjang: s?.id_jenjang || fallbackJenjang,
          kelas,
          spp_nominal: s?.spp_nominal || 0,
        };
      });
    } else if (tahun === activeTa) {
      students = db.siswa
        .filter((s) => !s.deleted_at && s.kelas === kelas)
        .map((s) => ({
          nis: s.nis,
          nama: s.nama,
          id_jenjang: s.id_jenjang,
          kelas: s.kelas,
          spp_nominal: s.spp_nominal,
        }));
    } else {
      students = [];
    }
  } else {
    const includedNis = new Set<string>();
    const activeStudents = db.siswa.filter((s) => !s.deleted_at);
    if (tahun === activeTa || latestHistoryByNis.size === 0) {
      for (const s of activeStudents) {
        includedNis.add(s.nis);
        students.push({
          nis: s.nis,
          nama: s.nama,
          id_jenjang: s.id_jenjang,
          kelas: latestHistoryByNis.get(s.nis)?.nama_kelas || s.kelas,
          spp_nominal: s.spp_nominal,
        });
      }
    }
    for (const [nis, ks] of latestHistoryByNis.entries()) {
      if (includedNis.has(nis)) continue;
      includedNis.add(nis);
      const s = siswaByNis.get(nis);
      students.push({
        nis,
        nama: s?.nama || nis,
        id_jenjang: s?.id_jenjang || '',
        kelas: ks.nama_kelas,
        spp_nominal: s?.spp_nominal || 0,
      });
    }
    if (tahun !== activeTa) {
      for (const p of historicalPays) {
        if (includedNis.has(p.nis)) continue;
        includedNis.add(p.nis);
        const s = siswaByNis.get(p.nis);
        students.push({
          nis: p.nis,
          nama: s?.nama || p.nis,
          id_jenjang: s?.id_jenjang || p.id_jenjang || '',
          kelas: p.ket_kelas || s?.kelas || '',
          spp_nominal: s?.spp_nominal || 0,
        });
      }
    }
  }

  students.sort(compareByKelasAndNama);
  return students;
}

router.get('/api/laporan', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const today = getServerTodayYmd();
  const start = String(req.query.start || today);
  const end = String(req.query.end || start);
  const jenjang = String(req.query.jenjang || 'ALL');
  const jenis = String(req.query.jenis || 'ALL');

  const pays = listPembayaran({ start, end, jenjang, jenis, orderBy: 'asc' });

  const masukLain =
    jenjang === 'ALL' && jenis === 'ALL'
      ? listKas('pemasukan', { start, end, orderBy: 'asc' })
      : [];
  const keluar =
    jenjang === 'ALL' && jenis === 'ALL'
      ? listKas('pengeluaran', { start, end, orderBy: 'asc' })
      : [];

  const jenisBayarMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const jenisMasukMap = new Map(db.jenis_masuk.map((j) => [j.id, j.nama]));
  const jenisKeluarMap = new Map(db.jenis_keluar.map((j) => [j.id, j.nama]));

  const rekapPosMap = new Map<string, { kode: string; nama: string; count: number; total: number }>();
  let totalBayar = 0;
  for (const p of pays) {
    totalBayar += p.nominal;
    const cur = rekapPosMap.get(p.jenis) || {
      kode: p.jenis,
      nama: jenisBayarMap.get(p.jenis) || p.jenis,
      count: 0,
      total: 0,
    };
    cur.count += 1;
    cur.total += p.nominal;
    rekapPosMap.set(p.jenis, cur);
  }

  const totalMasukLain = masukLain.reduce((s, p) => s + p.nominal, 0);
  const totalKeluar = keluar.reduce((s, p) => s + p.nominal, 0);

  res.json({
    start,
    end,
    profile: db.school_profile,
    total_pembayaran: totalBayar,
    total_masuk_lain: totalMasukLain,
    total_pemasukan: totalBayar + totalMasukLain,
    total_pengeluaran: totalKeluar,
    saldo_bersih: totalBayar + totalMasukLain - totalKeluar,
    rekap_pos: [...rekapPosMap.values()].sort((a, b) => b.total - a.total),
    pembayaran: enrichPembayaran([...pays].sort((a, b) => a.tanggal.localeCompare(b.tanggal))),
    pemasukan: masukLain.map((r) => ({ ...r, jenis_nama: jenisMasukMap.get(r.id_jenis) || r.id_jenis })),
    pengeluaran: keluar.map((r) => ({ ...r, jenis_nama: jenisKeluarMap.get(r.id_jenis) || r.id_jenis })),
  });
});

router.get('/api/laporan/siswa', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek', 'ttusaha'), (req, res) => {
  const db = getDb();
  const angkatan = String(req.query.angkatan || 'ALL');
  const jenjang = String(req.query.jenjang || 'ALL');
  const kelas = String(req.query.kelas || 'ALL');
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));

  const activeSiswa = db.siswa.filter((s) => !s.deleted_at);
  let list = activeSiswa;
  if (angkatan !== 'ALL') list = list.filter((s) => String(s.angkatan) === angkatan);
  if (jenjang !== 'ALL') list = list.filter((s) => s.id_jenjang === jenjang);
  if (kelas !== 'ALL') list = list.filter((s) => s.kelas === kelas);
  list.sort(compareByKelasAndNama);

  const angkatanOptions = [...new Set(activeSiswa.map((s) => s.angkatan))].sort((a, b) => b - a);
  const kelasOptions = buildSortedActiveKelasNames(db.kelas || [], activeSiswa);

  res.json({
    profile: db.school_profile,
    angkatan,
    jenjang,
    kelas,
    angkatan_options: angkatanOptions,
    kelas_options: kelasOptions,
    total_siswa: list.length,
    total_potensi_spp: list.reduce((s, r) => s + r.spp_nominal, 0),
    rows: list.map((s) => ({ ...s, jenjang_nama: jenjangMap.get(s.id_jenjang) || s.id_jenjang })),
  });
});

router.get('/api/laporan/spp', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || 'kelas');
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627';
  const tahun = String(req.query.tahun || activeTa);
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const tahunLabel = db.tahun_ajaran.find((t) => t.id === tahun)?.label || tahun;
  const kelasOptions = buildSortedActiveKelasNames(
    db.kelas || [],
    db.siswa.filter((s) => !s.deleted_at)
  );

  if (mode === 'nis') {
    const nis = String(req.query.nis || '').trim();
    const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at) || null;
    const pays = siswa ? listPembayaran({ nis, idTahun: tahun, jenis: 'SPP', orderBy: 'asc' }) : [];
    const byBulan = new Map<string, Pembayaran[]>();
    for (const p of pays) {
      if (!p.id_bulan) continue;
      const list = byBulan.get(p.id_bulan);
      if (list) list.push(p);
      else byBulan.set(p.id_bulan, [p]);
    }
    const tarif = Math.max(0, Number(siswa?.spp_nominal) || 0);
    const rows = db.bulan_akademik.map((b) => {
      const items = byBulan.get(b.id) || [];
      const totalPaid = items.reduce((s, p) => s + p.nominal, 0);
      const isLunas = totalPaid > 0 && (tarif === 0 || totalPaid >= tarif);
      const isCicil = totalPaid > 0 && tarif > 0 && totalPaid < tarif;
      const status: 'lunas' | 'cicil' | 'belum' = isLunas ? 'lunas' : isCicil ? 'cicil' : 'belum';
      const sisa = isCicil ? tarif - totalPaid : 0;
      const uniqueKelas = [...new Set(items.map((p) => p.ket_kelas).filter(Boolean))];
      const uniqueKodes = [...new Set(items.map((p) => p.kode_transaksi).filter(Boolean))];
      const uniqueDates = [...new Set(items.map((p) => p.tanggal).filter(Boolean))];
      return {
        id_bulan: b.id,
        bulan: b.nama,
        lunas: isLunas,
        cicil: isCicil,
        status,
        tarif,
        sisa,
        cicilan_count: items.length,
        tanggal: items.length > 0 ? items[items.length - 1].tanggal : null,
        tanggal_list: uniqueDates,
        kode_transaksi: uniqueKodes.length > 0 ? uniqueKodes.join(', ') : null,
        ket_kelas: uniqueKelas.length > 0 ? uniqueKelas.join(', ') : null,
        nominal: totalPaid,
        payments: items.map((p) => ({
          id: p.id,
          tanggal: p.tanggal,
          kode_transaksi: p.kode_transaksi,
          ket_kelas: p.ket_kelas,
          nominal: p.nominal,
          keterangan: p.keterangan,
        })),
      };
    });
    res.json({
      mode,
      profile: db.school_profile,
      tahun,
      tahun_label: tahunLabel,
      kelas_options: kelasOptions,
      siswa: siswa ? { ...siswa, jenjang_nama: jenjangMap.get(siswa.id_jenjang) || siswa.id_jenjang } : null,
      rows,
      total: rows.reduce((s, r) => s + r.nominal, 0),
      total_sisa_cicilan: rows.reduce((s, r) => s + r.sisa, 0),
    });
    return;
  }

  if (mode === 'tanggal') {
    const today = getServerTodayYmd();
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const rows = enrichPembayaran(listPembayaran({ jenis: 'SPP', start, end, orderBy: 'asc' }));
    res.json({
      mode,
      profile: db.school_profile,
      start,
      end,
      kelas_options: kelasOptions,
      rows,
      total: rows.reduce((s, r) => s + r.nominal, 0),
    });
    return;
  }

  const kelas = String(req.query.kelas || 'ALL');
  const historicalPays =
    kelas !== 'ALL'
      ? listPembayaran({ idTahun: tahun, kelas, jenis: 'SPP' })
      : tahun !== activeTa
        ? listPembayaran({ idTahun: tahun, jenis: 'SPP' })
        : [];
  const students = buildKelasRosterForYear(db, tahun, activeTa, kelas, historicalPays);

  const payIndex = getSppMatrixByYear(tahun);

  const rows = students.map((s) => {
    const bulanStatus: Record<string, number> = {};
    let total = 0;
    let lunasCount = 0;
    let cicilCount = 0;
    const tarif = Math.max(0, Number(s.spp_nominal) || 0);
    for (const b of db.bulan_akademik) {
      const val = payIndex.get(`${s.nis}:${b.id}`) || 0;
      bulanStatus[b.id] = val;
      if (val > 0) {
        total += val;
        if (tarif > 0 && val < tarif) {
          cicilCount += 1;
        } else {
          lunasCount += 1;
        }
      }
    }
    return {
      nis: s.nis,
      nama: s.nama,
      kelas: s.kelas,
      jenjang: jenjangMap.get(s.id_jenjang) || s.id_jenjang,
      spp_nominal: s.spp_nominal,
      bulan: bulanStatus,
      lunas_count: lunasCount,
      cicil_count: cicilCount,
      total,
    };
  });

  res.json({
    mode: 'kelas',
    profile: db.school_profile,
    tahun,
    tahun_label: tahunLabel,
    kelas,
    kelas_options: kelasOptions,
    bulan_list: db.bulan_akademik,
    rows,
    total: rows.reduce((s, r) => s + r.total, 0),
  });
});

router.get('/api/laporan/lain', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || 'tanggal');
  const rawJenis = String(req.query.jenis || 'ALL').trim();
  const selectedJenisIds =
    !rawJenis || rawJenis === 'ALL'
      ? []
      : [...new Set(rawJenis.split(',').map((s) => s.trim()).filter((s) => s && s !== 'ALL'))];
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627';
  const tahun = String(req.query.tahun || activeTa);
  const tahunLabel = db.tahun_ajaran.find((t) => t.id === tahun)?.label || tahun;
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const kelasOptions = buildSortedActiveKelasNames(
    db.kelas || [],
    db.siswa.filter((s) => !s.deleted_at)
  );

  if (mode === 'kelas') {
    const kelas = String(req.query.kelas || 'ALL');
    const allYearRows = listPembayaran({
      idTahun: tahun,
      jenisIn: selectedJenisIds.length > 0 ? selectedJenisIds : undefined,
      jenisNot: 'SPP',
      orderBy: 'asc',
    });
    const historicalPays =
      kelas !== 'ALL' ? allYearRows.filter((p) => p.ket_kelas === kelas) : allYearRows;
    const students = buildKelasRosterForYear(db, tahun, activeTa, kelas, historicalPays);
    const studentNisSet = new Set(students.map((s) => s.nis));
    const relevantPays = allYearRows.filter((p) => studentNisSet.has(p.nis));

    const masterNonSpp = db.jenis_bayar.filter((j) => !j.is_spp);
    const masterNonSppMap = new Map(masterNonSpp.map((j) => [j.id, j]));
    const jenisList: Array<{ id: string; nama: string }> = [];
    const addedJenis = new Set<string>();

    if (selectedJenisIds.length > 0) {
      const selectedSet = new Set(selectedJenisIds);
      for (const j of masterNonSpp) {
        if (selectedSet.has(j.id)) {
          jenisList.push({ id: j.id, nama: j.nama });
          addedJenis.add(j.id);
        }
      }
      for (const id of selectedJenisIds) {
        if (!addedJenis.has(id)) {
          jenisList.push({ id, nama: masterNonSppMap.get(id)?.nama || id });
          addedJenis.add(id);
        }
      }
    } else {
      for (const j of masterNonSpp) {
        jenisList.push({ id: j.id, nama: j.nama });
        addedJenis.add(j.id);
      }
      for (const p of relevantPays) {
        if (!addedJenis.has(p.jenis)) {
          jenisList.push({ id: p.jenis, nama: p.jenis });
          addedJenis.add(p.jenis);
        }
      }
    }

    const cellMap = new Map<
      string,
      {
        total: number;
        items: Array<{ tanggal: string; nominal: number; kode_transaksi: string; keterangan: string }>;
      }
    >();
    const colTotals: Record<string, number> = {};
    for (const j of jenisList) colTotals[j.id] = 0;

    for (const p of relevantPays) {
      if (!addedJenis.has(p.jenis)) continue;
      const key = `${p.nis}:${p.jenis}`;
      let cell = cellMap.get(key);
      if (!cell) {
        cell = { total: 0, items: [] };
        cellMap.set(key, cell);
      }
      cell.total += p.nominal;
      cell.items.push({
        tanggal: p.tanggal,
        nominal: p.nominal,
        kode_transaksi: p.kode_transaksi,
        keterangan: p.keterangan || '',
      });
      colTotals[p.jenis] = (colTotals[p.jenis] || 0) + p.nominal;
    }

    const matrixRows = students.map((s) => {
      const byJenis: Record<
        string,
        {
          total: number;
          items: Array<{ tanggal: string; nominal: number; kode_transaksi: string; keterangan: string }>;
        }
      > = {};
      let rowTotal = 0;
      for (const j of jenisList) {
        const cell = cellMap.get(`${s.nis}:${j.id}`);
        if (cell) {
          byJenis[j.id] = cell;
          rowTotal += cell.total;
        }
      }
      return {
        nis: s.nis,
        nama: s.nama,
        kelas: s.kelas,
        jenjang: jenjangMap.get(s.id_jenjang) || s.id_jenjang,
        by_jenis: byJenis,
        total: rowTotal,
      };
    });

    res.json({
      mode: 'kelas',
      profile: db.school_profile,
      tahun,
      tahun_label: tahunLabel,
      kelas,
      kelas_options: kelasOptions,
      jenis_list: jenisList,
      col_totals: colTotals,
      rows: matrixRows,
      total: matrixRows.reduce((s, r) => s + r.total, 0),
    });
    return;
  }

  let rows: Pembayaran[] = [];
  if (mode === 'nis') {
    const nis = String(req.query.nis || '').trim();
    if (nis) {
      rows = listPembayaran({
        nis,
        jenisIn: selectedJenisIds.length > 0 ? selectedJenisIds : undefined,
        jenisNot: 'SPP',
        orderBy: 'asc',
      });
    }
  } else {
    const today = getServerTodayYmd();
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const jenjang = String(req.query.jenjang || 'ALL');
    rows = listPembayaran({
      start,
      end,
      jenjang,
      jenisIn: selectedJenisIds.length > 0 ? selectedJenisIds : undefined,
      jenisNot: 'SPP',
      orderBy: 'asc',
    });
  }
  const enriched = enrichPembayaran(rows);
  res.json({
    mode,
    profile: db.school_profile,
    kelas_options: kelasOptions,
    rows: enriched,
    total: enriched.reduce((s, r) => s + r.nominal, 0),
  });
});

router.get('/api/laporan/keseluruhan', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || 'total_harian');
  const today = getServerTodayYmd();
  const tanggal = String(req.query.tanggal || today);
  const start = mode === 'total_harian' || mode === 'transaksi_harian' ? tanggal : String(req.query.start || today);
  const end = mode === 'total_harian' || mode === 'transaksi_harian' ? tanggal : String(req.query.end || start);
  const jenjangFilter = String(req.query.jenjang || 'ALL');
  const bulan = String(req.query.bulan || today.slice(5, 7)).padStart(2, '0');
  const tahunKalender = String(req.query.tahun || today.slice(0, 4));

  const filterStart = mode === 'bulanan' ? `${tahunKalender}-${bulan}-01` : start;
  const filterEnd = mode === 'bulanan' ? `${tahunKalender}-${bulan}-31` : end;

  const pays = listPembayaran({
    start: filterStart,
    end: filterEnd,
    jenjang: mode === 'bulanan' ? jenjangFilter : 'ALL',
    orderBy: 'asc',
  });
  const paysByJenjang = new Map<string, Pembayaran[]>();
  let totalBayar = 0;
  for (const p of pays) {
    totalBayar += p.nominal;
    const bucket = paysByJenjang.get(p.id_jenjang);
    if (bucket) bucket.push(p);
    else paysByJenjang.set(p.id_jenjang, [p]);
  }

  const masukLain =
    mode === 'bulanan' && jenjangFilter !== 'ALL'
      ? []
      : listKas('pemasukan', { start: filterStart, end: filterEnd, orderBy: 'asc' });
  const keluar =
    mode === 'bulanan' && jenjangFilter !== 'ALL'
      ? []
      : listKas('pengeluaran', { start: filterStart, end: filterEnd, orderBy: 'asc' });

  const jenisBayarMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const jenisMasukMap = new Map(db.jenis_masuk.map((j) => [j.id, j.nama]));
  const jenisKeluarMap = new Map(db.jenis_keluar.map((j) => [j.id, j.nama]));

  const byJenjang = db.jenjang
    .filter((j) => {
      if (mode === 'bulanan' && jenjangFilter !== 'ALL' && j.id !== jenjangFilter) return false;
      const hasData = paysByJenjang.has(j.id);
      return j.is_active !== false || hasData;
    })
    .map((j) => {
      const rawPays = paysByJenjang.get(j.id) || [];
      rawPays.sort((a, b) => a.tanggal.localeCompare(b.tanggal));
      const jPays = enrichPembayaran(rawPays);
      const posMap = new Map<string, { kode: string; nama: string; count: number; total: number }>();
      let subtotal = 0;
      for (const p of jPays) {
        subtotal += p.nominal;
        const cur = posMap.get(p.jenis) || {
          kode: p.jenis,
          nama: p.jenis === 'SPP' ? 'SPP' : jenisBayarMap.get(p.jenis) || p.jenis,
          count: 0,
          total: 0,
        };
        cur.count += 1;
        cur.total += p.nominal;
        posMap.set(p.jenis, cur);
      }
      const rekapPos = [...posMap.values()].sort((a, b) => {
        if (a.kode === 'SPP') return -1;
        if (b.kode === 'SPP') return 1;
        return a.nama.localeCompare(b.nama);
      });
      return {
        id: j.id,
        nama: j.nama,
        is_active: j.is_active !== false,
        subtotal,
        rekap_pos: rekapPos,
        items: jPays,
      };
    });

  const masukLainMap = new Map<string, { kode: string; nama: string; count: number; total: number }>();
  let totalMasukLain = 0;
  for (const m of masukLain) {
    totalMasukLain += m.nominal;
    const cur = masukLainMap.get(m.id_jenis) || {
      kode: m.id_jenis,
      nama: jenisMasukMap.get(m.id_jenis) || m.id_jenis,
      count: 0,
      total: 0,
    };
    cur.count += 1;
    cur.total += m.nominal;
    masukLainMap.set(m.id_jenis, cur);
  }

  const totalKeluar = keluar.reduce((s, p) => s + p.nominal, 0);

  res.json({
    mode,
    profile: db.school_profile,
    start: filterStart,
    end: filterEnd,
    bulan,
    tahun: tahunKalender,
    total_pembayaran: totalBayar,
    total_masuk_lain: totalMasukLain,
    total_pemasukan: totalBayar + totalMasukLain,
    total_pengeluaran: totalKeluar,
    saldo_bersih: totalBayar + totalMasukLain - totalKeluar,
    by_jenjang: byJenjang,
    rekap_pemasukan_lain: [...masukLainMap.values()],
    pemasukan: masukLain.map((r) => ({ ...r, jenis_nama: jenisMasukMap.get(r.id_jenis) || r.id_jenis })),
    pengeluaran: keluar.map((r) => ({ ...r, jenis_nama: jenisKeluarMap.get(r.id_jenis) || r.id_jenis })),
  });
});

router.get('/api/laporan/kas', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const kind = req.query.kind === 'pemasukan' ? 'pemasukan' : 'pengeluaran';
  const today = getServerTodayYmd();
  const start = String(req.query.start || today);
  const end = String(req.query.end || start);
  const jenis = String(req.query.jenis || 'ALL');
  const jenisMap = new Map(
    (kind === 'pemasukan' ? db.jenis_masuk : db.jenis_keluar).map((j) => [j.id, j.nama])
  );
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));

  const rows = listKas(kind, { start, end, idJenis: jenis, orderBy: 'asc' });

  res.json({
    kind,
    start,
    end,
    jenis,
    profile: db.school_profile,
    rows: rows.map((r) => ({
      ...r,
      jenis_nama: jenisMap.get(r.id_jenis) || r.id_jenis,
      user_nama: userMap.get(r.user_id) || 'Petugas',
    })),
    total: rows.reduce((s, r) => s + r.nominal, 0),
  });
});

router.get('/api/laporan/export/xlsx', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), async (req, res) => {
  try {
    const db = getDb();
    const today = getServerTodayYmd();
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const rawStart = String(req.query.start || '');
    const rawEnd = String(req.query.end || '');
    const start = datePattern.test(rawStart) ? rawStart : today;
    const end = datePattern.test(rawEnd) ? rawEnd : start;
    const pays = enrichPembayaran(listPembayaran({ start, end, orderBy: 'asc' }));
    const data: Row[] = [
      xlsHeader(['Tanggal', 'No Kwitansi', 'NIS', 'Nama Siswa', 'Kelas', 'Pos Bayar', 'Bulan', 'Nominal', 'Keterangan', 'Petugas']),
      ...pays.map((r): Row => [
        { value: r.tanggal, type: String },
        { value: r.kode_transaksi, type: String },
        { value: r.nis, type: String },
        { value: r.siswa_nama || r.nis, type: String },
        { value: r.ket_kelas, type: String },
        { value: r.jenis_nama || r.jenis, type: String },
        { value: r.bulan_nama || '', type: String },
        { value: r.nominal, type: Number },
        { value: r.keterangan || '', type: String },
        { value: r.user_nama || '', type: String },
      ]),
    ];
    const buffer = await writeXlsxFile(data, {
      sheet: 'Laporan Transaksi',
      columns: [
        { width: 12 }, { width: 18 }, { width: 14 }, { width: 24 }, { width: 12 },
        { width: 20 }, { width: 12 }, { width: 14 }, { width: 26 }, { width: 16 },
      ],
    }).toBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="laporan-${start}-sd-${end}.xlsx"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat file Excel laporan.' });
  }
});

export default router;
