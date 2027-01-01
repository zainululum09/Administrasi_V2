import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import writeXlsxFile, { type Feature, type FileContent, type Row } from 'write-excel-file/node';
import { insertElementMarkupAccordingToOrderOfSiblings } from 'write-excel-file/utility';
import {
  EMPTY_KELAS_FILTER,
  buildSortedActiveKelasNames,
  buildTaCode4,
  extractTingkatKelas,
  isAlumniKelas,
  matchesSiswaQuery,
  normalizeKodeSekolah,
} from '../../src/lib/siswaStatus';
import type { Kelas, TahunAjaran } from '../../src/types';
import {
  buildKelasId,
  enqueueSync,
  enqueueSyncBatch,
  getDb,
  saveDb,
  writeAudit,
  type SyncBatchEntry,
} from '../db';
import { requireAuth, requireRoles } from '../http/auth';
import { XLSX_MIME, enrichPembayaran, parseTahunAjaranRank, xlsHeader } from '../http/receipts';
import { listPembayaran } from '../txRepo';

const router = Router();

function ensureKelasInMaster(
  db: ReturnType<typeof getDb>,
  namaKelas: string,
  idJenjang: string,
  options?: { enqueue?: boolean }
): { created: boolean; kelas: Kelas } | null {
  const namaClean = namaKelas.trim();
  if (!namaClean) return null;
  if (!Array.isArray(db.kelas)) db.kelas = [];
  const existing = db.kelas.find(
    (k) => k.nama.trim().toLowerCase() === namaClean.toLowerCase()
  );
  if (existing) {
    return { created: false, kelas: existing };
  }
  let id = buildKelasId(namaClean);
  if (db.kelas.some((k) => k.id === id)) {
    let seq = 2;
    const base = id.slice(0, 16);
    while (db.kelas.some((k) => k.id === `${base}-${seq}`)) seq++;
    id = `${base}-${seq}`;
  }
  const rec = {
    id,
    nama: namaClean,
    id_jenjang: idJenjang.trim().toUpperCase(),
    is_active: true,
  };
  db.kelas.push(rec);
  if (options?.enqueue !== false) {
    enqueueSync('kelas', rec.id, 'upsert', rec as unknown as Record<string, unknown>);
  }
  return { created: true, kelas: rec };
}

const siswaSchema = z.object({
  nis: z.string().min(2).max(30),
  nama: z.string().min(2).max(100),
  id_jenjang: z.string().min(1).max(10),
  kelas: z.string().max(30).optional().default(''),
  spp_nominal: z.number().int().min(0),
  angkatan: z.number().int().min(2000).max(2100),
  ttl: z.string().max(100).optional(),
  kelamin: z.enum(['', 'L', 'P']).optional(),
});

const mappingSchema = z.object({
  id_tahun: z.string().min(2).max(12),
  nama_kelas_baru: z.string().min(1).max(30),
  id_jenjang_baru: z.string().min(1).max(10).optional(),
  nis_list: z.array(z.string().min(1)).min(1),
});

const importMappingSchema = z.object({
  rows: z
    .array(
      z.object({
        nis: z.string().min(1).max(30),
        id_tahun: z.string().min(2).max(40),
        nama_kelas_baru: z.string().min(1).max(40),
        id_jenjang_baru: z.string().max(12).optional(),
      })
    )
    .min(1)
    .max(5000),
});

const importSiswaRowSchema = siswaSchema.extend({
  nis: z.string().max(30).optional().default(''),
});

const importSiswaSchema = z.object({
  rows: z.array(importSiswaRowSchema).min(1).max(500),
});

function createNisSequenceTracker(db: ReturnType<typeof getDb>) {
  const activeTa = db.tahun_ajaran.find((t) => t.is_active) || db.tahun_ajaran[0] || null;
  const taCode = buildTaCode4(activeTa);
  const allNisSet = new Set<string>();
  const maxByPrefix = new Map<string, number>();
  const maxByCodeTingkat = new Map<string, number>();

  const jenjangCodeById = new Map<string, string>();
  for (const j of db.jenjang) {
    jenjangCodeById.set(j.id.trim().toUpperCase(), normalizeKodeSekolah(j.kode_sekolah));
  }

  const recordExisting = (nisRaw: string, idJenjangRaw: string, kelasRaw: string) => {
    const nisClean = String(nisRaw || '').trim();
    if (!nisClean) return;
    allNisSet.add(nisClean);

    const kodeSekolah = jenjangCodeById.get(String(idJenjangRaw || '').trim().toUpperCase()) || '0000';
    const tingkat = extractTingkatKelas(kelasRaw);

    if (tingkat) {
      const prefix = `${taCode}${kodeSekolah}${tingkat}`;
      if (nisClean.startsWith(prefix)) {
        const tail = nisClean.slice(prefix.length);
        if (/^\d+$/.test(tail)) {
          const seq = Number(tail);
          if (Number.isFinite(seq) && seq > (maxByPrefix.get(prefix) || 0)) {
            maxByPrefix.set(prefix, seq);
          }
        }
      }
      if (/^\d+$/.test(nisClean) && nisClean.length >= 6) {
        const tail3 = Number(nisClean.slice(-3));
        const key = `${kodeSekolah}\0${tingkat}`;
        if (Number.isFinite(tail3) && tail3 > (maxByCodeTingkat.get(key) || 0)) {
          maxByCodeTingkat.set(key, tail3);
        }
      }
    }

    // Also inspect any exact prefix pattern regardless of student's current class (e.g. already promoted/graduated)
    for (const code of new Set(jenjangCodeById.values())) {
      const basePrefix = `${taCode}${code}`;
      if (!nisClean.startsWith(basePrefix)) continue;
      const rest = nisClean.slice(basePrefix.length);
      // Match 1- or 2-digit grade followed by sequence digits (prefer 2-digit for 10/11/12 when length >= 5)
      if (/^(1[0-2])(\d{3,})$/.test(rest)) {
        const g = rest.slice(0, 2);
        const seq = Number(rest.slice(2));
        const pfx = `${basePrefix}${g}`;
        if (Number.isFinite(seq) && seq > (maxByPrefix.get(pfx) || 0)) maxByPrefix.set(pfx, seq);
      } else if (/^([1-9])(\d{3,})$/.test(rest)) {
        const g = rest.slice(0, 1);
        const seq = Number(rest.slice(1));
        const pfx = `${basePrefix}${g}`;
        if (Number.isFinite(seq) && seq > (maxByPrefix.get(pfx) || 0)) maxByPrefix.set(pfx, seq);
      }
    }
  };

  for (const s of db.siswa) {
    recordExisting(s.nis, s.id_jenjang, s.kelas);
  }

  const nextFor = (idJenjangRaw: string, kelasRaw: string) => {
    const idJenjang = String(idJenjangRaw || '').trim().toUpperCase();
    const tingkat = extractTingkatKelas(kelasRaw);
    if (!tingkat) {
      return { nis: '', prefix: '', seq: 0, ta_code: taCode, kode_sekolah: '', tingkat: '' };
    }
    const kodeSekolah = jenjangCodeById.get(idJenjang) || '0000';
    const prefix = `${taCode}${kodeSekolah}${tingkat}`;
    const key = `${kodeSekolah}\0${tingkat}`;
    let nextSeq = Math.max(maxByPrefix.get(prefix) || 0, maxByCodeTingkat.get(key) || 0) + 1;
    let candidate = `${prefix}${String(nextSeq).padStart(3, '0')}`;
    while (allNisSet.has(candidate)) {
      nextSeq += 1;
      candidate = `${prefix}${String(nextSeq).padStart(3, '0')}`;
    }
    return { nis: candidate, prefix, seq: nextSeq, ta_code: taCode, kode_sekolah: kodeSekolah, tingkat };
  };

  const reserve = (nis: string, idJenjangRaw: string, kelasRaw: string) => {
    recordExisting(nis, idJenjangRaw, kelasRaw);
  };

  return { taCode, jenjangCodeById, nextFor, reserve };
}

function buildReferenceSheet(): Row[] {
  const db = getDb();
  const rows: Row[] = [xlsHeader(['Jenis Referensi', 'Kode', 'Nama / Label', 'Kode Sekolah (NIS)', 'Status'])];
  for (const j of db.jenjang) {
    rows.push([
      'Jenjang',
      j.id,
      j.nama,
      normalizeKodeSekolah(j.kode_sekolah),
      j.is_active !== false ? 'Aktif' : 'Nonaktif',
    ]);
  }
  for (const t of db.tahun_ajaran) {
    rows.push(['Tahun Ajaran', t.id, t.label, '-', t.is_active ? 'Aktif' : 'Arsip']);
  }
  rows.push([
    'Catatan NIS',
    '-',
    'Kosongkan kolom nis saat impor agar dibuat otomatis: [4 digit TA][Kode Sekolah][Tingkat Kelas][3 digit urut].',
    '-',
    'Info',
  ]);
  return rows;
}

function getTahunAjaranGreaterThanActive(list: TahunAjaran[]): {
  activeTa: TahunAjaran | undefined;
  futureList: TahunAjaran[];
  isFallback: boolean;
} {
  const activeTa = list.find((t) => t.is_active) || list[list.length - 1];
  const activeRank = activeTa ? parseTahunAjaranRank(activeTa) : 0;
  const futureList = list
    .filter((t) => !t.is_active && parseTahunAjaranRank(t) > activeRank)
    .sort((a, b) => parseTahunAjaranRank(a) - parseTahunAjaranRank(b));
  if (futureList.length > 0) {
    return { activeTa, futureList, isFallback: false };
  }
  return {
    activeTa,
    futureList: activeTa ? [activeTa] : list.slice(0, 1),
    isFallback: true,
  };
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

interface ExcelDropdownRule {
  sqref: string;
  formula1: string;
  promptTitle?: string;
  prompt?: string;
}

function createDropdownValidationFeature(
  targetSheetIndex: number,
  rules: ExcelDropdownRule[]
): Feature<string | FileContent> {
  return {
    files: {
      transform: {
        'xl/worksheets/sheet{id}.xml': {
          transform(content, _options, properties) {
            if (properties.sheetIndex !== targetSheetIndex || rules.length === 0) {
              return content;
            }
            const items = rules
              .map((rule) => {
                const attrs = [
                  'type="list"',
                  'allowBlank="1"',
                  'showInputMessage="1"',
                  'showErrorMessage="0"',
                  `sqref="${escapeXmlAttr(rule.sqref)}"`,
                  ...(rule.promptTitle ? [`promptTitle="${escapeXmlAttr(rule.promptTitle)}"`] : []),
                  ...(rule.prompt ? [`prompt="${escapeXmlAttr(rule.prompt)}"`] : []),
                ].join(' ');
                return `<dataValidation ${attrs}><formula1>${escapeXmlAttr(rule.formula1)}</formula1></dataValidation>`;
              })
              .join('');
            const block = `<dataValidations count="${rules.length}">${items}</dataValidations>`;
            return insertElementMarkupAccordingToOrderOfSiblings(
              content,
              'xl/worksheets/sheet{id}.xml',
              'worksheet',
              block
            );
          },
        },
      },
    },
  };
}

async function buildMappingKelasWorkbookBuffer(): Promise<Buffer> {
  const db = getDb();
  const activeSiswa = db.siswa
    .filter((s) => !s.deleted_at)
    .sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));

  const sortedActiveKelas = buildSortedActiveKelasNames(
    db.kelas || [],
    (db.kelas || []).length === 0 ? activeSiswa : undefined
  );
  const kelasDropdown = sortedActiveKelas.some((nama) => isAlumniKelas(nama))
    ? sortedActiveKelas
    : [...sortedActiveKelas, 'LULUS'];

  const { activeTa, futureList, isFallback } = getTahunAjaranGreaterThanActive(db.tahun_ajaran);
  const taDropdown = futureList.map((t) => t.id);
  const defaultFutureTa = futureList[0]?.id || activeTa?.id || 'TH2627';

  const activeJenjang = db.jenjang.filter((j) => j.is_active !== false);
  const jenjangDropdown = activeJenjang.map((j) => j.id);

  const mappingRows: Row[] = [
    xlsHeader(['NIS', 'Nama Siswa', 'Kelas Saat Ini', 'Kelas Baru', 'Tahun Ajaran Baru', 'Jenjang Baru (Opsional)']),
    ...activeSiswa.map((s): Row => [
      { value: s.nis, type: String },
      { value: s.nama, type: String },
      { value: s.kelas, type: String },
      { value: '', type: String },
      { value: defaultFutureTa, type: String },
      { value: '', type: String },
    ]),
  ];
  if (activeSiswa.length === 0) {
    mappingRows.push([
      { value: '26001', type: String },
      { value: 'Contoh Siswa', type: String },
      { value: kelasDropdown[0] || '7 A', type: String },
      { value: '', type: String },
      { value: defaultFutureTa, type: String },
      { value: '', type: String },
    ]);
  }

  const refHeader = xlsHeader([
    'Daftar Kelas (Master)',
    isFallback ? 'TA Tujuan (Tambahkan TA Baru)' : 'TA Tujuan (> Aktif)',
    'Kode Jenjang Aktif',
    'Keterangan TA',
  ]);
  const maxLen = Math.max(kelasDropdown.length, taDropdown.length, jenjangDropdown.length, 1);
  const refRows: Row[] = [refHeader];
  for (let i = 0; i < maxLen; i++) {
    const taObj = futureList[i];
    const jObj = activeJenjang[i];
    refRows.push([
      { value: kelasDropdown[i] ?? '', type: String },
      { value: taDropdown[i] ?? '', type: String },
      { value: jenjangDropdown[i] ?? '', type: String },
      {
        value: taObj
          ? `${taObj.id} = ${taObj.label}${isFallback ? ' (Belum ada TA > aktif)' : ''}`
          : jObj
            ? `${jObj.id} = ${jObj.nama}`
            : '',
        type: String,
      },
    ]);
  }

  const lastRow = Math.max(mappingRows.length, 200);
  const refSheetName = "'Referensi Dropdown'";
  const rules: ExcelDropdownRule[] = [];
  if (kelasDropdown.length > 0) {
    rules.push({
      sqref: `D2:D${lastRow}`,
      formula1: `${refSheetName}!$A$2:$A$${kelasDropdown.length + 1}`,
      promptTitle: 'Kelas Baru',
      prompt: 'Pilih kelas dari dropdown Master Kelas. Kosongkan jika siswa tidak dipindahkan.',
    });
  }
  if (taDropdown.length > 0) {
    rules.push({
      sqref: `E2:E${lastRow}`,
      formula1: `${refSheetName}!$B$2:$B$${taDropdown.length + 1}`,
      promptTitle: 'Tahun Ajaran',
      prompt: isFallback
        ? 'Tambahkan TA baru (> aktif) di Data Master > Tahun Ajaran agar muncul di sini.'
        : 'Pilih Tahun Ajaran tujuan (> TA aktif).',
    });
  }
  if (jenjangDropdown.length > 0) {
    rules.push({
      sqref: `F2:F${lastRow}`,
      formula1: `${refSheetName}!$C$2:$C$${jenjangDropdown.length + 1}`,
      promptTitle: 'Jenjang (Opsional)',
      prompt: 'Kosongkan jika jenjang siswa tetap sama.',
    });
  }

  return writeXlsxFile(
    [
      {
        sheet: 'Mapping Kelas',
        data: mappingRows,
        columns: [{ width: 16 }, { width: 28 }, { width: 16 }, { width: 18 }, { width: 20 }, { width: 22 }],
      },
      {
        sheet: 'Referensi Dropdown',
        data: refRows,
        columns: [{ width: 24 }, { width: 26 }, { width: 20 }, { width: 34 }],
      },
    ],
    {
      features: [createDropdownValidationFeature(0, rules)],
    }
  ).toBuffer();
}

router.get('/api/siswa', requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth!.role === 'siswa') {
    const s = db.siswa.find((x) => x.nis === req.auth!.nisLink && !x.deleted_at);
    res.json(s ? [s] : []);
    return;
  }
  const q = String(req.query.q || '').trim();
  const jenjang = String(req.query.jenjang || '').trim();
  const kelas = String(req.query.kelas || '').trim();
  const status = String(req.query.status || 'all').trim().toLowerCase();

  let list = db.siswa.filter((s) => !s.deleted_at);
  if (status === 'aktif') {
    list = list.filter((s) => !isAlumniKelas(s.kelas));
  } else if (status === 'alumni') {
    list = list.filter((s) => isAlumniKelas(s.kelas));
  }
  if (jenjang && jenjang !== 'ALL') list = list.filter((s) => s.id_jenjang === jenjang);
  if (kelas && kelas !== 'ALL') {
    if (kelas === EMPTY_KELAS_FILTER) {
      list = list.filter((s) => !String(s.kelas || '').trim());
    } else {
      list = list.filter((s) => s.kelas === kelas);
    }
  }
  if (q) {
    list = list.filter((s) => matchesSiswaQuery(s, q));
  }
  list.sort((a, b) => {
    const angkatanDiff = (Number(b.angkatan) || 0) - (Number(a.angkatan) || 0);
    if (angkatanDiff !== 0) return angkatanDiff;
    return a.nama.localeCompare(b.nama, 'id', { numeric: true, sensitivity: 'base' });
  });
  res.json(list);
});

router.get('/api/siswa/export/xlsx', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'kepsek', 'bendahara'), async (_req, res) => {
  try {
    const db = getDb();
    const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
    const data: Row[] = [
      xlsHeader(['NIS', 'Nama', 'Kode Jenjang', 'Jenjang', 'Kelas', 'Nominal SPP', 'Angkatan', 'JK', 'TTL']),
      ...db.siswa
        .filter((x) => !x.deleted_at)
        .map((s): Row => [
          { value: s.nis, type: String },
          { value: s.nama, type: String },
          { value: s.id_jenjang, type: String },
          { value: jenjangMap.get(s.id_jenjang) || s.id_jenjang, type: String },
          { value: s.kelas, type: String },
          { value: s.spp_nominal, type: Number },
          { value: s.angkatan, type: Number },
          { value: s.kelamin, type: String },
          { value: s.ttl, type: String },
        ]),
    ];
    const buffer = await writeXlsxFile([
      {
        sheet: 'Data Siswa',
        data,
        columns: [
          { width: 16 }, { width: 28 }, { width: 14 }, { width: 24 },
          { width: 14 }, { width: 15 }, { width: 11 }, { width: 6 }, { width: 24 },
        ],
      },
      {
        sheet: 'Referensi Kode',
        data: buildReferenceSheet(),
        columns: [{ width: 16 }, { width: 12 }, { width: 42 }, { width: 20 }, { width: 12 }],
      },
    ]).toBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', 'attachment; filename="data-siswa-kassekolah.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat file Excel data siswa.' });
  }
});

router.get('/api/siswa/template/siswa', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'kepsek', 'bendahara'), async (_req, res) => {
  try {
    const db = getDb();
    const activeJenjang = db.jenjang.filter((j) => j.is_active !== false);
    const j1Obj = activeJenjang[0] || db.jenjang[0];
    const j2Obj = activeJenjang[1] || j1Obj;
    const j1 = j1Obj?.id || 'J02';
    const j2 = j2Obj?.id || j1;
    const activeTa = db.tahun_ajaran.find((t) => t.is_active) || db.tahun_ajaran[0] || null;
    const taCode = buildTaCode4(activeTa);
    const exampleNis2 = `${taCode}${normalizeKodeSekolah(j2Obj?.kode_sekolah)}10001`;
    const year = new Date().getFullYear();
    const sheet1: Row[] = [
      xlsHeader(['nis', 'nama', 'id_jenjang', 'kelas', 'spp_nominal', 'angkatan', 'kelamin', 'ttl']),
      [{ value: '', type: String }, { value: 'Contoh Siswa Baru (NIS Otomatis)', type: String }, { value: j1, type: String }, { value: '7 A', type: String }, { value: 185000, type: Number }, { value: year, type: Number }, { value: 'L', type: String }, { value: 'Bogor, 12 Mei 2013', type: String }],
      [{ value: exampleNis2, type: String }, { value: 'Contoh Siswa Dua (NIS Manual)', type: String }, { value: j2, type: String }, { value: '10 IPA 1', type: String }, { value: 250000, type: Number }, { value: year, type: Number }, { value: 'P', type: String }, { value: 'Jakarta, 04 Agustus 2010', type: String }],
    ];
    const buffer = await writeXlsxFile([
      {
        sheet: 'Data Siswa',
        data: sheet1,
        columns: [
          { width: 18 }, { width: 32 }, { width: 13 }, { width: 14 },
          { width: 14 }, { width: 11 }, { width: 10 }, { width: 26 },
        ],
      },
      {
        sheet: 'Referensi Kode',
        data: buildReferenceSheet(),
        columns: [{ width: 16 }, { width: 12 }, { width: 42 }, { width: 20 }, { width: 12 }],
      },
    ]).toBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', 'attachment; filename="template-data-siswa.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat template Excel data siswa.' });
  }
});

router.get('/api/siswa/mapping/export/xlsx', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'kepsek', 'bendahara'), async (_req, res) => {
  try {
    const buffer = await buildMappingKelasWorkbookBuffer();
    const today = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="mapping-kelas-${today}.xlsx"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat file Excel mapping kelas.' });
  }
});

router.get('/api/siswa/template/kelas', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'kepsek', 'bendahara'), async (_req, res) => {
  try {
    const buffer = await buildMappingKelasWorkbookBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', 'attachment; filename="template-mapping-kelas.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat template Excel mapping kelas.' });
  }
});

router.get(
  '/api/siswa/next-nis',
  requireAuth,
  requireRoles('superadmin', 'admin', 'ttusaha', 'bendahara'),
  (req, res) => {
    const db = getDb();
    const idJenjang = String(req.query.id_jenjang || '').trim();
    const kelas = String(req.query.kelas || '').trim();
    const tracker = createNisSequenceTracker(db);
    res.json(tracker.nextFor(idJenjang, kelas));
  }
);

router.get('/api/siswa/:nis', requireAuth, (req, res) => {
  const db = getDb();
  const nis = req.params.nis.trim();
  if (req.auth!.role === 'siswa' && req.auth!.nisLink !== nis) {
    res.status(403).json({ error: 'Tidak dapat melihat data siswa lain.' });
    return;
  }
  const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!siswa) {
    res.status(404).json({ error: 'Siswa dengan NIS tersebut tidak ditemukan.' });
    return;
  }
  const tahun = String(req.query.tahun || db.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627');
  const payments = enrichPembayaran(listPembayaran({ nis, orderBy: 'desc' }));
  const sppPaidTotals: Record<string, number> = {};
  for (const p of payments) {
    if (p.jenis === 'SPP' && p.id_tahun === tahun && p.id_bulan) {
      sppPaidTotals[p.id_bulan] = (sppPaidTotals[p.id_bulan] || 0) + (Number(p.nominal) || 0);
    }
  }
  const sppTarget = Math.max(0, Number(siswa.spp_nominal) || 0);
  const sppPaidMonths: string[] = [];
  const sppPartialMonths: string[] = [];
  for (const [bulanId, totalPaid] of Object.entries(sppPaidTotals)) {
    if (totalPaid <= 0) continue;
    if (sppTarget > 0 && totalPaid < sppTarget) {
      sppPartialMonths.push(bulanId);
    } else {
      sppPaidMonths.push(bulanId);
    }
  }

  const tahunMap = new Map(db.tahun_ajaran.map((t) => [t.id, t.label]));
  const kelasHistory = db.kelas_siswa
    .filter((k) => !k.deleted_at && k.nis === nis)
    .sort((a, b) => {
      const taCmp = b.id_tahun.localeCompare(a.id_tahun, 'id', { numeric: true });
      if (taCmp !== 0) return taCmp;
      return `${b.tgl_upload || ''}|${b.updated_at || ''}`.localeCompare(
        `${a.tgl_upload || ''}|${a.updated_at || ''}`
      );
    })
    .map((k) => ({
      id: k.id,
      id_tahun: k.id_tahun,
      tahun_label: tahunMap.get(k.id_tahun) || k.id_tahun,
      nama_kelas: k.nama_kelas,
      tgl_upload: k.tgl_upload,
      updated_at: k.updated_at,
    }));

  res.json({
    siswa,
    tahun_ajaran: tahun,
    spp_paid_months: sppPaidMonths,
    spp_partial_months: sppPartialMonths,
    spp_paid_totals: sppPaidTotals,
    kelas_history: kelasHistory,
    payments,
  });
});

router.post('/api/siswa', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'bendahara'), (req, res) => {
  const parsed = siswaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data siswa tidak valid.' });
    return;
  }
  const db = getDb();
  const nis = parsed.data.nis.trim();
  const existing = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (existing) {
    res.status(409).json({ error: `NIS ${nis} sudah terdaftar.` });
    return;
  }
  const rawKelas = parsed.data.kelas.trim();
  const idJenjang = parsed.data.id_jenjang.trim();
  const ensuredKelas = rawKelas ? ensureKelasInMaster(db, rawKelas, idJenjang) : null;
  const finalKelas = ensuredKelas ? ensuredKelas.kelas.nama : rawKelas;
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  const rec = {
    nis,
    nama: parsed.data.nama.trim(),
    id_jenjang: idJenjang,
    kelas: finalKelas,
    spp_nominal: parsed.data.spp_nominal,
    angkatan: parsed.data.angkatan,
    ttl: parsed.data.ttl?.trim() || '',
    kelamin: (parsed.data.kelamin || '') as '' | 'L' | 'P',
    created_at: today,
    updated_at: ts,
    deleted_at: null,
  };
  db.siswa.push(rec);
  enqueueSync('siswa', rec.nis, 'upsert', rec);

  if (rec.kelas) {
    const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || 'TH2627';
    const existingKs = db.kelas_siswa.find(
      (k) => !k.deleted_at && k.nis === rec.nis && k.id_tahun === activeTa
    );
    if (existingKs) {
      if (existingKs.nama_kelas !== rec.kelas) {
        existingKs.nama_kelas = rec.kelas;
        existingKs.tgl_upload = today;
        existingKs.updated_at = ts;
        enqueueSync('kelas_siswa', existingKs.id, 'upsert', existingKs as unknown as Record<string, unknown>);
      }
    } else {
      const ks = {
        id: crypto.randomUUID(),
        nis: rec.nis,
        id_tahun: activeTa,
        nama_kelas: rec.kelas,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null,
      };
      db.kelas_siswa.push(ks);
      enqueueSync('kelas_siswa', ks.id, 'upsert', ks);
    }
  }

  writeAudit(
    req.auth!,
    'CREATE',
    'siswa',
    `Menambahkan siswa ${rec.nis} - ${rec.nama}${rec.kelas ? ` (${rec.kelas})` : ' (belum ada kelas)'}${ensuredKelas?.created ? ` · master kelas "${ensuredKelas.kelas.nama}" dibuat otomatis` : ''}.`
  );
  saveDb();
  res.status(201).json({ ...rec, kelas_created: Boolean(ensuredKelas?.created) });
});

router.put('/api/siswa/:nis', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const nis = req.params.nis.trim();
  const parsed = siswaSchema.omit({ nis: true }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data perubahan siswa tidak valid.' });
    return;
  }
  const db = getDb();
  const rec = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!rec) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }
  const prevKelas = rec.kelas;
  const rawNextKelas = parsed.data.kelas.trim();
  const nextJenjang = parsed.data.id_jenjang.trim();
  const ensuredKelas = rawNextKelas ? ensureKelasInMaster(db, rawNextKelas, nextJenjang) : null;
  const nextKelas = ensuredKelas ? ensuredKelas.kelas.nama : rawNextKelas;
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  Object.assign(rec, {
    nama: parsed.data.nama.trim(),
    id_jenjang: nextJenjang,
    kelas: nextKelas,
    spp_nominal: parsed.data.spp_nominal,
    angkatan: parsed.data.angkatan,
    ttl: parsed.data.ttl?.trim() || '',
    kelamin: parsed.data.kelamin || '',
    updated_at: ts,
  });
  enqueueSync('siswa', rec.nis, 'upsert', rec as unknown as Record<string, unknown>);

  // Keep active academic year kelas_siswa in sync when student class is edited directly
  if (nextKelas) {
    const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || 'TH2627';
    const existingKs = db.kelas_siswa.find(
      (k) => !k.deleted_at && k.nis === rec.nis && k.id_tahun === activeTa
    );
    if (existingKs) {
      if (existingKs.nama_kelas !== nextKelas) {
        existingKs.nama_kelas = nextKelas;
        existingKs.tgl_upload = today;
        existingKs.updated_at = ts;
        enqueueSync('kelas_siswa', existingKs.id, 'upsert', existingKs as unknown as Record<string, unknown>);
      }
    } else if (prevKelas !== nextKelas || nextKelas) {
      const ks = {
        id: crypto.randomUUID(),
        nis: rec.nis,
        id_tahun: activeTa,
        nama_kelas: nextKelas,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null,
      };
      db.kelas_siswa.push(ks);
      enqueueSync('kelas_siswa', ks.id, 'upsert', ks as unknown as Record<string, unknown>);
    }
  }

  writeAudit(
    req.auth!,
    'UPDATE',
    'siswa',
    `Memperbarui siswa ${rec.nis} - ${rec.nama}${ensuredKelas?.created ? ` · master kelas "${ensuredKelas.kelas.nama}" dibuat otomatis` : ''}.`
  );
  saveDb();
  res.json({ ...rec, kelas_created: Boolean(ensuredKelas?.created) });
});

router.delete('/api/siswa/:nis', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const nis = req.params.nis.trim();
  const db = getDb();
  const rec = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!rec) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }
  rec.deleted_at = new Date().toISOString();
  rec.updated_at = rec.deleted_at;
  enqueueSync('siswa', rec.nis, 'delete', rec as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'DELETE', 'siswa', `Menghapus siswa ${rec.nis} - ${rec.nama}.`);
  saveDb();
  res.json({ ok: true });
});

router.post('/api/siswa/batch-delete', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = z.object({ nis_list: z.array(z.string().min(1)).min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilih minimal 1 siswa untuk dihapus.' });
    return;
  }
  const db = getDb();
  const targetSet = new Set(parsed.data.nis_list.map((n) => n.trim()));
  const ts = new Date().toISOString();
  const entries: SyncBatchEntry[] = [];

  for (const rec of db.siswa) {
    if (rec.deleted_at || !targetSet.has(rec.nis)) continue;
    rec.deleted_at = ts;
    rec.updated_at = ts;
    entries.push({
      entityType: 'siswa',
      entityId: rec.nis,
      operation: 'delete',
      payload: rec as unknown as Record<string, unknown>,
    });
  }

  if (entries.length > 0) {
    enqueueSyncBatch(entries, 2000);
    writeAudit(req.auth!, 'BATCH_DELETE', 'siswa', `Menghapus ${entries.length} data siswa secara massal (soft-delete).`);
    saveDb();
  }
  res.json({ ok: true, deleted: entries.length });
});

router.post('/api/siswa/mapping', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = mappingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data mapping kelas tidak valid.' });
    return;
  }
  const db = getDb();
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  const siswaMap = new Map(db.siswa.filter((s) => !s.deleted_at).map((s) => [s.nis, s]));
  const ksByKey = new Map(
    db.kelas_siswa.filter((k) => !k.deleted_at).map((k) => [`${k.nis}:${k.id_tahun}`, k])
  );
  const entries: SyncBatchEntry[] = [];
  const namaKelasBaru = parsed.data.nama_kelas_baru.trim();
  let updated = 0;

  for (const nis of parsed.data.nis_list) {
    const siswa = siswaMap.get(nis);
    if (!siswa) continue;
    siswa.kelas = namaKelasBaru;
    if (parsed.data.id_jenjang_baru) siswa.id_jenjang = parsed.data.id_jenjang_baru;
    siswa.updated_at = ts;
    entries.push({
      entityType: 'siswa',
      entityId: siswa.nis,
      operation: 'upsert',
      payload: siswa as unknown as Record<string, unknown>,
    });

    const ksKey = `${nis}:${parsed.data.id_tahun}`;
    const existingKs = ksByKey.get(ksKey);
    if (existingKs) {
      existingKs.nama_kelas = namaKelasBaru;
      existingKs.tgl_upload = today;
      existingKs.updated_at = ts;
      entries.push({
        entityType: 'kelas_siswa',
        entityId: existingKs.id,
        operation: 'upsert',
        payload: existingKs as unknown as Record<string, unknown>,
      });
    } else {
      const ks = {
        id: crypto.randomUUID(),
        nis,
        id_tahun: parsed.data.id_tahun,
        nama_kelas: namaKelasBaru,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null,
      };
      db.kelas_siswa.push(ks);
      ksByKey.set(ksKey, ks);
      entries.push({
        entityType: 'kelas_siswa',
        entityId: ks.id,
        operation: 'upsert',
        payload: ks,
      });
    }
    updated++;
  }

  enqueueSyncBatch(entries, 2000);
  writeAudit(
    req.auth!,
    'MAPPING_KELAS',
    'kelas_siswa',
    `Memindahkan ${updated} siswa ke kelas "${parsed.data.nama_kelas_baru}" (${parsed.data.id_tahun}).`
  );
  saveDb();
  res.json({ ok: true, updated });
});

router.post('/api/siswa/mapping/import', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = importMappingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Format baris Excel mapping kelas tidak valid.' });
    return;
  }
  const db = getDb();
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  let updated = 0;
  let skipped = 0;

  const siswaMap = new Map(db.siswa.filter((s) => !s.deleted_at).map((s) => [s.nis, s]));
  const ksByKey = new Map(
    db.kelas_siswa.filter((k) => !k.deleted_at).map((k) => [`${k.nis}:${k.id_tahun}`, k])
  );

  const resolveTaId = (raw: string): string => {
    const clean = raw.trim();
    const byId = db.tahun_ajaran.find((t) => t.id.toUpperCase() === clean.toUpperCase());
    if (byId) return byId.id;
    const byLabel = db.tahun_ajaran.find((t) => t.label.trim().toLowerCase() === clean.toLowerCase());
    if (byLabel) return byLabel.id;
    return clean.toUpperCase();
  };

  const pendingSyncEntries: SyncBatchEntry[] = [];
  for (const row of parsed.data.rows) {
    const nis = row.nis.trim();
    const siswa = siswaMap.get(nis);
    if (!siswa) {
      skipped++;
      continue;
    }
    const idTahun = resolveTaId(row.id_tahun);
    const namaKelasBaru = row.nama_kelas_baru.trim();
    siswa.kelas = namaKelasBaru;
    if (row.id_jenjang_baru && row.id_jenjang_baru.trim()) {
      siswa.id_jenjang = row.id_jenjang_baru.trim().toUpperCase();
    }
    siswa.updated_at = ts;
    pendingSyncEntries.push({
      entityType: 'siswa',
      entityId: siswa.nis,
      operation: 'upsert',
      payload: siswa as unknown as Record<string, unknown>,
    });

    const ksKey = `${nis}:${idTahun}`;
    const existingKs = ksByKey.get(ksKey);
    if (existingKs) {
      existingKs.nama_kelas = namaKelasBaru;
      existingKs.tgl_upload = today;
      existingKs.updated_at = ts;
      pendingSyncEntries.push({
        entityType: 'kelas_siswa',
        entityId: existingKs.id,
        operation: 'upsert',
        payload: existingKs as unknown as Record<string, unknown>,
      });
    } else {
      const ks = {
        id: crypto.randomUUID(),
        nis,
        id_tahun: idTahun,
        nama_kelas: namaKelasBaru,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null,
      };
      db.kelas_siswa.push(ks);
      ksByKey.set(ksKey, ks);
      pendingSyncEntries.push({
        entityType: 'kelas_siswa',
        entityId: ks.id,
        operation: 'upsert',
        payload: ks,
      });
    }
    updated++;
  }

  enqueueSyncBatch(pendingSyncEntries, 2000);
  writeAudit(
    req.auth!,
    'IMPORT_MAPPING_KELAS',
    'kelas_siswa',
    `Impor Excel mapping kelas: ${updated} siswa dipindahkan, ${skipped} NIS tidak ditemukan.`
  );
  saveDb();
  res.json({ ok: true, updated, skipped });
});

router.post('/api/siswa/import', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = importSiswaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Format baris impor tidak valid.' });
    return;
  }
  const db = getDb();
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627';
  const siswaMap = new Map(db.siswa.filter((s) => !s.deleted_at).map((s) => [s.nis, s]));
  const nisTracker = createNisSequenceTracker(db);
  let inserted = 0;
  let updated = 0;
  let generatedNisCount = 0;
  let skipped = 0;

  const pendingSyncEntries: SyncBatchEntry[] = [];
  for (const row of parsed.data.rows) {
    let nis = row.nis.trim();
    const idJenjang = row.id_jenjang.trim();
    const rawKelas = row.kelas.trim();
    const ensuredKelas = rawKelas ? ensureKelasInMaster(db, rawKelas, idJenjang, { enqueue: false }) : null;
    if (ensuredKelas?.created) {
      pendingSyncEntries.push({
        entityType: 'kelas',
        entityId: ensuredKelas.kelas.id,
        operation: 'upsert',
        payload: ensuredKelas.kelas as unknown as Record<string, unknown>,
      });
    }
    const kelas = ensuredKelas ? ensuredKelas.kelas.nama : rawKelas;

    if (!nis) {
      const gen = nisTracker.nextFor(idJenjang, kelas);
      if (!gen.nis) {
        skipped++;
        continue;
      }
      nis = gen.nis;
      generatedNisCount++;
    } else if (nis.length < 2) {
      skipped++;
      continue;
    }

    const existing = siswaMap.get(nis);
    if (existing) {
      Object.assign(existing, {
        nama: row.nama.trim(),
        id_jenjang: idJenjang,
        kelas,
        spp_nominal: row.spp_nominal,
        angkatan: row.angkatan,
        ttl: row.ttl?.trim() || existing.ttl,
        kelamin: row.kelamin ?? existing.kelamin,
        updated_at: ts,
      });
      pendingSyncEntries.push({
        entityType: 'siswa',
        entityId: nis,
        operation: 'upsert',
        payload: existing as unknown as Record<string, unknown>,
      });
      nisTracker.reserve(nis, idJenjang, kelas);
      updated++;
    } else {
      const rec = {
        nis,
        nama: row.nama.trim(),
        id_jenjang: idJenjang,
        kelas,
        spp_nominal: row.spp_nominal,
        angkatan: row.angkatan,
        ttl: row.ttl?.trim() || '',
        kelamin: (row.kelamin || '') as '' | 'L' | 'P',
        created_at: today,
        updated_at: ts,
        deleted_at: null,
      };
      db.siswa.push(rec);
      siswaMap.set(nis, rec);
      nisTracker.reserve(nis, idJenjang, kelas);
      pendingSyncEntries.push({
        entityType: 'siswa',
        entityId: nis,
        operation: 'upsert',
        payload: rec,
      });
      if (rec.kelas) {
        const ks = {
          id: crypto.randomUUID(),
          nis: rec.nis,
          id_tahun: activeTa,
          nama_kelas: rec.kelas,
          tgl_upload: today,
          updated_at: ts,
          deleted_at: null,
        };
        db.kelas_siswa.push(ks);
        pendingSyncEntries.push({
          entityType: 'kelas_siswa',
          entityId: ks.id,
          operation: 'upsert',
          payload: ks,
        });
      }
      inserted++;
    }
  }
  enqueueSyncBatch(pendingSyncEntries, 2000);
  writeAudit(
    req.auth!,
    'IMPORT_SISWA',
    'siswa',
    `Impor massal: ${inserted} baru${generatedNisCount > 0 ? ` (${generatedNisCount} NIS otomatis)` : ''}, ${updated} diperbarui${skipped > 0 ? `, ${skipped} dilewati` : ''}.`
  );
  saveDb();
  res.json({ ok: true, inserted, updated, generated_nis: generatedNisCount, skipped });
});

export default router;
