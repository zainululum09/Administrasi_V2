import type { Row } from 'write-excel-file/node';
import type { Pembayaran, ReceiptData, TahunAjaran, UserRole } from '../../src/types';
import { getDb } from '../db';
import { getPembayaranByKode } from '../txRepo';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function xlsHeader(labels: string[]): Row {
  return labels.map((v) => ({
    value: v,
    type: String,
    fontWeight: 'bold' as const,
    backgroundColor: '#E0E7FF',
  }));
}

export function parseTahunAjaranRank(ta: TahunAjaran): number {
  const idDigits = ta.id.match(/\d{4}/);
  if (idDigits) return Number(idDigits[0]);
  const labelYear = ta.label.match(/(20\d{2})/);
  if (labelYear) {
    const start = Number(labelYear[1]) % 100;
    return start * 100 + ((start + 1) % 100);
  }
  return 0;
}

export function getServerTodayYmd(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function canRoleVoidDate(role: UserRole, tanggal: string): boolean {
  if (role === 'superadmin' || role === 'admin') return true;
  if (role === 'bendahara') {
    return tanggal.slice(0, 10) === getServerTodayYmd();
  }
  return false;
}

export function enrichPembayaran(rows: Pembayaran[]) {
  const db = getDb();
  const siswaMap = new Map(db.siswa.map((s) => [s.nis, s.nama]));
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));
  return rows.map((r) => ({
    ...r,
    siswa_nama: siswaMap.get(r.nis) || r.nis,
    jenis_nama: jenisMap.get(r.jenis) || r.jenis,
    bulan_nama: r.id_bulan ? bulanMap.get(r.id_bulan) || r.id_bulan : undefined,
    user_nama: userMap.get(r.user_id) || 'Petugas',
  }));
}

export function formatReceiptCode(rawKode: string, fallbackTanggal?: string): string {
  const clean = String(rawKode || '').trim();
  const fallbackYmd = String(fallbackTanggal || '').slice(0, 10).replace(/-/g, '');

  const alreadyFullTr = /^TR(\d{8})(\d+)$/i.exec(clean);
  if (alreadyFullTr) {
    return `TR${alreadyFullTr[1]}${alreadyFullTr[2].padStart(4, '0')}`;
  }
  const kwDash = /^KW-(\d{8})-(\d+)$/i.exec(clean);
  if (kwDash) {
    return `TR${kwDash[1]}${kwDash[2].padStart(4, '0')}`;
  }
  const shortTr = /^TR(\d+)$/i.exec(clean);
  if (shortTr) {
    return `TR${fallbackYmd}${shortTr[1].padStart(4, '0')}`;
  }
  const trailingDigits = /(\d+)$/.exec(clean);
  if (trailingDigits) {
    return `TR${fallbackYmd}${trailingDigits[1].slice(-4).padStart(4, '0')}`;
  }
  return `TR${fallbackYmd}0001`;
}

function deriveSemester(
  rows: Pembayaran[],
  bulanUrutanMap: Map<string, number>
): 'Ganjil' | 'Genap' {
  const first = rows[0];
  if (rows.length === 1 && first.id_bulan) {
    const urutan = bulanUrutanMap.get(first.id_bulan);
    if (urutan !== undefined) {
      return urutan <= 6 ? 'Ganjil' : 'Genap';
    }
  }
  const monthPart = Number(String(first.tanggal || '').slice(5, 7));
  if (Number.isFinite(monthPart) && monthPart >= 1 && monthPart <= 12) {
    return monthPart >= 7 ? 'Ganjil' : 'Genap';
  }
  return 'Ganjil';
}

export function buildReceiptFromRows(rows: Pembayaran[], kodeOverride?: string): ReceiptData | null {
  if (rows.length === 0) return null;
  const db = getDb();
  const first = rows[0];
  const siswa = db.siswa.find((s) => s.nis === first.nis);
  const jenjang = db.jenjang.find((j) => j.id === first.id_jenjang);
  const tahun = db.tahun_ajaran.find((t) => t.id === first.id_tahun);
  const user = db.users.find((u) => u.id === first.user_id);
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const bulanUrutanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.urutan]));

  const tahunMap = new Map(db.tahun_ajaran.map((t) => [t.id, t.label]));
  const getTaLabel = (idTahun: string) => tahunMap.get(idTahun) || idTahun;
  const getItemSemester = (r: Pembayaran): 'Ganjil' | 'Genap' => {
    if (r.id_bulan) {
      const urutan = bulanUrutanMap.get(r.id_bulan);
      if (urutan !== undefined) return urutan <= 6 ? 'Ganjil' : 'Genap';
    }
    const monthPart = Number(String(r.tanggal || '').slice(5, 7));
    if (Number.isFinite(monthPart) && monthPart >= 1 && monthPart <= 12) {
      return monthPart >= 7 ? 'Ganjil' : 'Genap';
    }
    return 'Ganjil';
  };

  const sortedRows = [...rows].sort((a, b) => {
    const taCmp = getTaLabel(a.id_tahun).localeCompare(getTaLabel(b.id_tahun), 'id', { numeric: true });
    if (taCmp !== 0) return taCmp;
    const aIsSpp = a.jenis === 'SPP' && Boolean(a.id_bulan);
    const bIsSpp = b.jenis === 'SPP' && Boolean(b.id_bulan);
    if (aIsSpp && bIsSpp) {
      const aOrd = bulanUrutanMap.get(a.id_bulan!) ?? 999;
      const bOrd = bulanUrutanMap.get(b.id_bulan!) ?? 999;
      if (aOrd !== bOrd) return aOrd - bOrd;
      const aIsPartial = /bayar sebagian|sebagian|cicil/i.test(a.keterangan || '');
      const bIsPartial = /bayar sebagian|sebagian|cicil/i.test(b.keterangan || '');
      if (aIsPartial !== bIsPartial) return aIsPartial ? -1 : 1;
      const updCmp = (a.updated_at || '').localeCompare(b.updated_at || '');
      if (updCmp !== 0) return updCmp;
      return a.id.localeCompare(b.id);
    }
    if (aIsSpp !== bIsSpp) return aIsSpp ? -1 : 1;
    const updCmp = (a.updated_at || '').localeCompare(b.updated_at || '');
    if (updCmp !== 0) return updCmp;
    return a.id.localeCompare(b.id);
  });

  const items = sortedRows.map((r) => ({
    label:
      r.jenis === 'SPP' && r.id_bulan
        ? `SPP ${bulanMap.get(r.id_bulan) || r.id_bulan}`
        : jenisMap.get(r.jenis) || r.jenis,
    keterangan: r.keterangan || '',
    nominal: r.nominal,
    is_spp: r.jenis === 'SPP' && Boolean(r.id_bulan),
    tahun_ajaran: getTaLabel(r.id_tahun),
    semester: getItemSemester(r),
  }));

  const primaryTaId = sortedRows[0]?.id_tahun || first.id_tahun;
  const primaryTahun = db.tahun_ajaran.find((t) => t.id === primaryTaId) || tahun;
  const latestRow = rows[rows.length - 1] || first;
  const latestJenjang = db.jenjang.find((j) => j.id === latestRow.id_jenjang) || jenjang;

  return {
    kode_transaksi: formatReceiptCode(kodeOverride || latestRow.kode_transaksi, latestRow.tanggal),
    tanggal: latestRow.tanggal,
    kasir: user?.nama_lengkap || 'Petugas',
    nis: first.nis,
    nama_siswa: siswa?.nama || first.nis,
    jenjang: latestJenjang?.nama || latestRow.id_jenjang,
    kelas: latestRow.ket_kelas || siswa?.kelas || '-',
    semester: deriveSemester(sortedRows, bulanUrutanMap),
    tahun_ajaran: primaryTahun?.label || primaryTaId,
    items,
    total: items.reduce((sum, i) => sum + i.nominal, 0),
  };
}

export function buildReceiptFromCode(kodeTransaksi: string): ReceiptData | null {
  const rows = getPembayaranByKode(kodeTransaksi);
  return buildReceiptFromRows(rows);
}
