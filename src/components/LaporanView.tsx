import { useEffect, useState } from 'react';
import { Check, Clock, Download, Printer } from 'lucide-react';
import {
  apiDownload,
  apiFetch,
  formatAngka,
  formatHariTanggal,
  formatRupiah,
  formatRupiahDesimal,
  formatTanggal,
  todayIsoDate,
  triggerPrint,
} from '../lib/api';
import { notifyError } from '../lib/alerts';
import {
  UniversalReportPrintA4,
  UniversalReportPrintThermal,
  type PrintableReportPayload,
  type ReportCategory,
  type TotalHarianBox,
  type TotalHarianData,
} from './laporan/ReportPrintTemplates';
import { TablePagination, usePagination } from './TablePagination';
import type { KasEntry, MasterData, Pembayaran, SchoolProfile } from '../types';

export {
  UniversalReportPrintA4,
  UniversalReportPrintThermal,
  type PrintableReportPayload,
  type ReportCategory,
  type TotalHarianBox,
  type TotalHarianData,
};

const BULAN_KALENDER = [
  ['07', 'Juli'],
  ['08', 'Agustus'],
  ['09', 'September'],
  ['10', 'Oktober'],
  ['11', 'November'],
  ['12', 'Desember'],
  ['01', 'Januari'],
  ['02', 'Februari'],
  ['03', 'Maret'],
  ['04', 'April'],
  ['05', 'Mei'],
  ['06', 'Juni'],
];

interface LaporanViewProps {
  master: MasterData;
  initialCategory?: ReportCategory;
  hideCategoryTabs?: boolean;
  onPrepareReportPrint: (payload: PrintableReportPayload) => void;
}

function SppKelasMatrixTable({
  rows,
  bulanAkademik,
}: {
  rows: Array<{
    nis: string;
    nama: string;
    kelas: string;
    spp_nominal?: number;
    bulan: Record<string, number>;
    lunas_count?: number;
    cicil_count?: number;
    total: number;
  }>;
  bulanAkademik: MasterData['bulan_akademik'];
}) {
  const pager = usePagination(rows, 10);
  const grandTotal = rows.reduce((acc, r) => acc + (Number(r.total) || 0), 0);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-4 border-b border-slate-100 bg-slate-50/40 px-4 py-2 text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <Check className="h-3.5 w-3.5 text-emerald-600" />
          Lunas
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-amber-600" />
          Bayar Sebagian (belum lunas)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="text-slate-300">-</span>
          Belum bayar
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              <th className="px-3 py-2.5">No</th>
              <th className="px-3 py-2.5">NIS</th>
              <th className="px-3 py-2.5">Nama Siswa</th>
              <th className="px-3 py-2.5">Kelas</th>
              {bulanAkademik.map((b) => (
                <th key={b.id} className="px-2 py-2.5 text-center" title={b.nama}>
                  {b.nama.slice(0, 3)}
                </th>
              ))}
              <th className="px-3 py-2.5 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={5 + bulanAkademik.length}
                  className="px-4 py-8 text-center text-slate-500"
                >
                  Tidak ada data siswa pada filter kelas dan tahun ajaran ini.
                </td>
              </tr>
            ) : (
              pager.paginatedItems.map((r, idx) => {
                const rowNo = (pager.pageSize === 0 ? 0 : (pager.page - 1) * pager.pageSize) + idx + 1;
                const tarif = Math.max(0, Number(r.spp_nominal) || 0);
                return (
                  <tr key={r.nis} className="transition-colors hover:bg-indigo-50/30">
                    <td className="px-3 py-2 text-slate-500 tabular-nums">{rowNo}</td>
                    <td className="px-3 py-2 font-mono text-slate-700">{r.nis}</td>
                    <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">{r.nama}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.kelas}</td>
                    {bulanAkademik.map((b) => {
                      const val = Number(r.bulan?.[b.id]) || 0;
                      const isCicil = val > 0 && tarif > 0 && val < tarif;
                      return (
                        <td
                          key={b.id}
                          className="px-2 py-2 text-center"
                          title={
                            val <= 0
                              ? `${b.nama}: Belum bayar`
                              : isCicil
                                ? `${b.nama}: Bayar Sebagian ${formatRupiah(val)} / ${formatRupiah(tarif)} (Sisa ${formatRupiah(tarif - val)})`
                                : `${b.nama}: Lunas ${formatRupiah(val)}`
                          }
                        >
                          {val <= 0 ? (
                            <span className="text-slate-300">-</span>
                          ) : isCicil ? (
                            <Clock className="mx-auto h-3.5 w-3.5 text-amber-600" />
                          ) : (
                            <Check className="mx-auto h-3.5 w-3.5 text-emerald-600" />
                          )}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatAngka(r.total)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                <td colSpan={4 + bulanAkademik.length} className="px-3 py-2.5 text-right">
                  Total Keseluruhan ({rows.length} siswa)
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                  {formatRupiah(grandTotal)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <TablePagination
        page={pager.page}
        pageSize={pager.pageSize}
        totalItems={pager.totalItems}
        totalPages={pager.totalPages}
        onPageChange={pager.setPage}
        onPageSizeChange={pager.setPageSize}
      />
    </div>
  );
}

export function LaporanView({
  master,
  initialCategory = 'keseluruhan',
  hideCategoryTabs = false,
  onPrepareReportPrint,
}: LaporanViewProps) {
  const today = todayIsoDate();
  const activeTa = master.tahun_ajaran.find((t) => t.is_active)?.id || master.tahun_ajaran[0]?.id || 'TH2627';

  const [category, setCategory] = useState<ReportCategory>(initialCategory);
  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  // Sub-modes matching original repository
  const [sppMode, setSppMode] = useState<'nis' | 'kelas' | 'tanggal'>('kelas');
  const [lainMode, setLainMode] = useState<'nis' | 'kelas' | 'tanggal'>('tanggal');
  const [allMode, setAllMode] = useState<'total_harian' | 'transaksi_harian' | 'transaksi_periode' | 'bulanan'>('total_harian');
  const [kasKind, setKasKind] = useState<'pengeluaran' | 'pemasukan'>('pengeluaran');

  // Shared filters
  const [nis, setNis] = useState('');
  const [kelas, setKelas] = useState('ALL');
  const [jenjang, setJenjang] = useState('ALL');
  const [tahun, setTahun] = useState(activeTa);
  const [angkatan, setAngkatan] = useState('ALL');
  const [jenisBayar, setJenisBayar] = useState('ALL');
  const [jenisKas, setJenisKas] = useState('ALL');
  const [tanggal, setTanggal] = useState(today);
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [bulanKal, setBulanKal] = useState(today.slice(5, 7));
  const [tahunKal, setTahunKal] = useState(today.slice(0, 4));

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [kelasOptions, setKelasOptions] = useState<string[]>([]);
  const [angkatanOptions, setAngkatanOptions] = useState<number[]>([]);

  const fetchReport = async () => {
    setLoading(true);
    try {
      let url = '';
      if (category === 'siswa') {
        url = `/api/laporan/siswa?${new URLSearchParams({ angkatan, jenjang, kelas }).toString()}`;
      } else if (category === 'spp') {
        url = `/api/laporan/spp?${new URLSearchParams({ mode: sppMode, nis, kelas, tahun, start, end }).toString()}`;
      } else if (category === 'lain') {
        url = `/api/laporan/lain?${new URLSearchParams({ mode: lainMode, nis, kelas, tahun, jenjang, jenis: jenisBayar, start, end }).toString()}`;
      } else if (category === 'keseluruhan') {
        url = `/api/laporan/keseluruhan?${new URLSearchParams({
          mode: allMode,
          tanggal,
          start,
          end,
          jenjang,
          bulan: bulanKal,
          tahun: tahunKal,
        }).toString()}`;
      } else {
        url = `/api/laporan/kas?${new URLSearchParams({ kind: kasKind, start, end, jenis: jenisKas }).toString()}`;
      }
      const data = await apiFetch<Record<string, unknown>>(url);
      setResult(data);
      if (Array.isArray(data.kelas_options)) setKelasOptions(data.kelas_options as string[]);
      if (Array.isArray(data.angkatan_options)) setAngkatanOptions(data.angkatan_options as number[]);
    } catch (err) {
      setResult(null);
      notifyError(
        'Gagal memuat laporan',
        err instanceof Error ? err.message : 'Terjadi kesalahan saat mengambil data laporan.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchReport();
  }, [category, sppMode, lainMode, allMode, kasKind, kelas, jenjang, tahun, angkatan, jenisBayar, jenisKas, tanggal, start, end, bulanKal, tahunKal]);

  const buildPrintablePayload = (mode: 'a4' | 'thermal'): PrintableReportPayload | null => {
    if (!result) return null;
    const profile = (result.profile as SchoolProfile) || master.profile;

    if (category === 'siswa') {
      const rows = (result.rows as Array<Record<string, unknown>>) || [];
      return {
        category,
        mode,
        profile,
        title: 'LAPORAN DATA SISWA',
        subtitle: `Angkatan: ${angkatan} · Jenjang: ${jenjang} · Kelas: ${kelas}`,
        summary: [
          { label: 'Total Siswa', value: String(rows.length) },
          { label: 'Potensi SPP/Bulan', value: formatRupiah(Number(result.total_potensi_spp) || 0) },
        ],
        columns: ['No', 'NIS', 'Nama', 'Jenjang', 'Kelas', 'Angkatan', 'SPP/Bulan'],
        rows: rows.map((r, i) => [
          i + 1,
          String(r.nis),
          String(r.nama),
          String(r.jenjang_nama || r.id_jenjang),
          String(r.kelas),
          String(r.angkatan),
          formatRupiah(Number(r.spp_nominal) || 0),
        ]),
      };
    }

    const formatSppReportDetail = (p: Pembayaran) => {
      if (p.jenis === 'SPP' && p.bulan_nama) {
        const base = `SPP ${p.bulan_nama}`;
        if (p.keterangan && /bayar sebagian|sebagian|cicil/i.test(p.keterangan)) {
          const sisaMatch = /sisa\s+rp\s*[\d.,]+/i.exec(p.keterangan);
          return `${base} (Bayar Sebagian${sisaMatch ? ` · ${sisaMatch[0]}` : ''})`;
        }
        if (p.keterangan && /pelunasan/i.test(p.keterangan)) {
          return `${base} (Pelunasan)`;
        }
        return base;
      }
      return p.jenis_nama || p.jenis;
    };

    if (category === 'spp') {
      if (sppMode === 'nis') {
        const siswa = result.siswa as Record<string, unknown> | null;
        const rows = (result.rows as Array<Record<string, unknown>>) || [];
        const totalSisa = Number(result.total_sisa_cicilan) || 0;
        return {
          category,
          mode,
          profile,
          title: 'LAPORAN SPP PER SISWA',
          subtitle: siswa
            ? `${siswa.nis} · ${siswa.nama} · ${siswa.kelas} · TA ${result.tahun_label}`
            : `NIS ${nis || '-'} · TA ${result.tahun_label}`,
          summary:
            totalSisa > 0
              ? [
                  { label: 'Total Dibayar', value: formatRupiah(Number(result.total) || 0) },
                  { label: 'Sisa Tagihan', value: formatRupiah(totalSisa) },
                ]
              : undefined,
          columns: ['No', 'Bulan', 'Status', 'Kelas Bayar', 'Tanggal Bayar', 'No. Struk', 'Nominal'],
          rows: rows.map((r, i) => {
            const nominal = Number(r.nominal) || 0;
            const sisa = Number(r.sisa) || 0;
            const status = String(r.status || (r.lunas ? 'lunas' : r.cicil ? 'cicil' : 'belum'));
            const hasPaid = status === 'lunas' || status === 'cicil';
            const dateList = Array.isArray(r.tanggal_list)
              ? (r.tanggal_list as string[]).map((d) => formatTanggal(d)).join(', ')
              : r.tanggal
                ? formatTanggal(String(r.tanggal))
                : '-';
            return [
              i + 1,
              String(r.bulan),
              status === 'lunas'
                ? 'Lunas'
                : status === 'cicil'
                  ? `Bayar Sebagian (${Number(r.cicilan_count) || 1}x)`
                  : 'Belum',
              hasPaid ? String(r.ket_kelas || siswa?.kelas || '-') : '-',
              hasPaid ? dateList : '-',
              hasPaid ? String(r.kode_transaksi || '-') : '-',
              status === 'lunas'
                ? formatRupiahDesimal(nominal)
                : status === 'cicil'
                  ? `${formatRupiahDesimal(nominal)} (sisa ${formatRupiah(sisa)})`
                  : '-',
            ];
          }),
          footerTotal: {
            label: totalSisa > 0 ? `Total Dibayar (Sisa Tagihan: ${formatRupiah(totalSisa)})` : 'Total Dibayar',
            value: formatRupiahDesimal(Number(result.total) || 0),
          },
        };
      }
      if (sppMode === 'tanggal') {
        const rows = (result.rows as Pembayaran[]) || [];
        return {
          category,
          mode,
          profile,
          title: 'LAPORAN PEMBAYARAN SPP PER TANGGAL',
          subtitle: `${formatTanggal(start)} s/d ${formatTanggal(end)}`,
          columns: ['Tanggal', 'Struk', 'NIS / Nama', 'Kelas', 'Bulan / Ket.', 'Nominal'],
          rows: rows.map((r) => [
            formatTanggal(r.tanggal),
            r.kode_transaksi,
            `${r.nis} · ${r.siswa_nama}`,
            r.ket_kelas,
            formatSppReportDetail(r),
            formatRupiah(r.nominal),
          ]),
          footerTotal: { label: 'Total SPP', value: formatRupiah(Number(result.total) || 0) },
        };
      }
      const rows =
        (result.rows as Array<{
          nis: string;
          nama: string;
          kelas: string;
          lunas_count: number;
          cicil_count?: number;
          total: number;
        }>) || [];
      return {
        category,
        mode,
        profile,
        title: 'LAPORAN SPP PER KELAS',
        subtitle: `Kelas: ${kelas} · TA ${result.tahun_label}`,
        columns: ['No', 'NIS', 'Nama', 'Kelas', 'Status', 'Total'],
        rows: rows.map((r, i) => [
          i + 1,
          r.nis,
          r.nama,
          r.kelas,
          `${r.lunas_count}/12 bln${r.cicil_count ? ` (${r.cicil_count} sebagian)` : ''}`,
          formatRupiah(r.total),
        ]),
        footerTotal: { label: 'Total Kelas', value: formatRupiah(Number(result.total) || 0) },
      };
    }

    if (category === 'lain') {
      const rows = (result.rows as Pembayaran[]) || [];
      return {
        category,
        mode,
        profile,
        title: 'LAPORAN PEMBAYARAN LAIN',
        subtitle:
          lainMode === 'nis'
            ? `NIS: ${nis || '-'} · Jenis: ${jenisBayar}`
            : lainMode === 'kelas'
              ? `Kelas: ${kelas} · TA ${tahun} · Jenis: ${jenisBayar}`
              : `${formatTanggal(start)} s/d ${formatTanggal(end)} · Jenjang: ${jenjang} · Jenis: ${jenisBayar}`,
        columns: ['Tanggal', 'Struk', 'NIS / Nama', 'Kelas', 'Jenis Bayar', 'Nominal'],
        rows: rows.map((r) => [
          formatTanggal(r.tanggal),
          r.kode_transaksi,
          `${r.nis} · ${r.siswa_nama}`,
          r.ket_kelas,
          r.jenis_nama || r.jenis,
          formatRupiah(r.nominal),
        ]),
        footerTotal: { label: 'Total Pembayaran Lain', value: formatRupiah(Number(result.total) || 0) },
      };
    }

    if (category === 'kas') {
      const rows = (result.rows as KasEntry[]) || [];
      return {
        category,
        mode,
        profile,
        title: kasKind === 'pengeluaran' ? 'LAPORAN PENGELUARAN' : 'LAPORAN PEMASUKAN LAIN',
        subtitle: `${formatTanggal(start)} s/d ${formatTanggal(end)} · Kategori: ${jenisKas}`,
        columns: ['No', 'Tanggal', 'Kategori', 'Keterangan', 'Petugas', 'Nominal'],
        rows: rows.map((r, i) => [
          i + 1,
          formatTanggal(r.tanggal),
          r.jenis_nama || r.id_jenis,
          r.keterangan,
          r.user_nama || '-',
          formatRupiah(r.nominal),
        ]),
        footerTotal: {
          label: kasKind === 'pengeluaran' ? 'Total Pengeluaran' : 'Total Pemasukan Lain',
          value: formatRupiah(Number(result.total) || 0),
        },
      };
    }

    // Keseluruhan
    const byJenjang = (result.by_jenjang as Array<{
      id: string;
      nama: string;
      is_active?: boolean;
      subtotal: number;
      rekap_pos: Array<{ kode: string; nama: string; count: number; total: number }>;
      items: Pembayaran[];
    }>) || [];
    const pengeluaran = (result.pengeluaran as KasEntry[]) || [];
    const rekapMasukLain = (result.rekap_pemasukan_lain as Array<{ kode: string; nama: string; count: number; total: number }>) || [];

    if (allMode === 'total_harian') {
      const totalPemasukan = Number(result.total_pemasukan) || 0;
      const totalPengeluaran = Number(result.total_pengeluaran) || 0;
      const selisih = totalPemasukan - totalPengeluaran;
      return {
        category,
        mode,
        profile,
        title: 'LAPORAN TOTAL PER HARIAN',
        subtitle: '',
        totalHarian: {
          tanggalLabel: formatHariTanggal(tanggal),
          pengeluaran: pengeluaran.map((k) => ({
            jenis_nama: k.jenis_nama || k.id_jenis,
            keterangan: k.keterangan,
            nominal: k.nominal,
          })),
          totalPengeluaran,
          jenjangBoxes: byJenjang.map((j) => ({
            id: j.id,
            nama: j.nama,
            is_active: j.is_active,
            items: j.rekap_pos.map((rp) => ({ nama: rp.nama, total: rp.total })),
            subtotal: j.subtotal,
          })),
          pemasukanLainBox: rekapMasukLain.map((r) => ({ nama: r.nama, total: r.total })),
          totalMasukLain: Number(result.total_masuk_lain) || 0,
          totalPemasukan,
          selisih,
          detailItems: byJenjang
            .filter((j) => j.items.length > 0)
            .map((j) => ({
              heading: `${j.nama}${j.is_active === false ? ' (Nonaktif)' : ''}`,
              rows: j.items.map((p) => ({
                tanggal: formatTanggal(p.tanggal),
                label: `${p.nis} · ${p.siswa_nama}`,
                detail: formatSppReportDetail(p),
                nominal: p.nominal,
              })),
            })),
        },
      };
    }

    const sections: PrintableReportPayload['sections'] = [];
    for (const j of byJenjang) {
      if (j.items.length === 0) continue;
      sections.push({
        heading: `Unit — ${j.nama}${j.is_active === false ? ' (Nonaktif)' : ''}`,
        columns: ['Tanggal', 'NIS / Nama', 'Pos', 'Nominal'],
        rows: j.items.map((p) => [
          formatTanggal(p.tanggal),
          `${p.nis} · ${p.siswa_nama}`,
          formatSppReportDetail(p),
          formatRupiah(p.nominal),
        ]),
        subtotalLabel: `Subtotal ${j.nama}`,
        subtotalValue: formatRupiah(j.subtotal),
      });
    }

    const titleMap = {
      total_harian: 'LAPORAN TOTAL PER HARIAN',
      transaksi_harian: 'LAPORAN TRANSAKSI HARIAN',
      transaksi_periode: 'LAPORAN TRANSAKSI PERIODE',
      bulanan: 'LAPORAN KESELURUHAN BULANAN',
    };
    return {
      category,
      mode,
      profile,
      title: titleMap[allMode],
      subtitle:
        allMode === 'bulanan'
          ? `Bulan ${BULAN_KALENDER.find((b) => b[0] === bulanKal)?.[1] || bulanKal} ${tahunKal} · Jenjang: ${jenjang}`
          : allMode === 'transaksi_periode'
            ? `${formatTanggal(start)} s/d ${formatTanggal(end)}`
            : formatHariTanggal(tanggal),
      summary: [
        { label: 'Bayar Siswa', value: formatRupiah(Number(result.total_pembayaran) || 0) },
        { label: 'Masuk Lain', value: formatRupiah(Number(result.total_masuk_lain) || 0) },
        { label: 'Pengeluaran', value: formatRupiah(Number(result.total_pengeluaran) || 0) },
        { label: 'Saldo Bersih', value: formatRupiah(Number(result.saldo_bersih) || 0) },
      ],
      sections,
      footerTotal: { label: 'SELISIH (MASUK - KELUAR)', value: formatRupiahDesimal(Number(result.saldo_bersih) || 0) },
    };
  };

  const handlePrint = (mode: 'a4' | 'thermal') => {
    const payload = buildPrintablePayload(mode);
    if (!payload) return;
    onPrepareReportPrint(payload);
    triggerPrint(mode, payload.profile.print_settings);
  };

  const categories: Array<{ id: ReportCategory; label: string }> = [
    { id: 'keseluruhan', label: 'Keseluruhan' },
    { id: 'spp', label: 'Pembayaran SPP' },
    { id: 'lain', label: 'Pembayaran Lain' },
    { id: 'kas', label: 'Keluar Masuk' },
    { id: 'siswa', label: 'Data Siswa' },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Pusat Laporan</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Lengkap sesuai struktur repository: Keseluruhan, SPP, Pembayaran Lain, Keluar Masuk, dan Laporan Siswa.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void apiDownload(
                `/api/laporan/export/xlsx?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
                `laporan-${start}-sd-${end}.xlsx`
              )
            }
            className="ks-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-emerald-600" />
            Ekspor Excel
          </button>
          <button
            type="button"
            disabled={!result}
            onClick={() => handlePrint('thermal')}
            className="ks-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            Cetak 80mm
          </button>
          <button
            type="button"
            disabled={!result}
            onClick={() => handlePrint('a4')}
            className="ks-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            Cetak A4
          </button>
        </div>
      </div>

      {/* Category Switcher (hidden when navigated via sidebar submenu) */}
      {!hideCategoryTabs && (
        <div className="inline-flex flex-wrap rounded-xl bg-slate-200/70 p-1">
          {categories.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 whitespace-nowrap ${
                category === c.id ? 'ks-accent-text bg-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}

      {/* Filter Bar per Category */}
      <div className="ks-card space-y-3 p-4">
        {category === 'keseluruhan' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="inline-flex flex-wrap gap-1.5">
              {(
                [
                  ['total_harian', 'Total Harian'],
                  ['transaksi_harian', 'Transaksi Harian'],
                  ['transaksi_periode', 'Transaksi Periode'],
                  ['bulanan', 'Keseluruhan Bulanan'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAllMode(m)}
                  className={`rounded-lg px-3 py-1.5 font-semibold transition-all duration-150 ${
                    allMode === m
                      ? 'ks-btn-primary-solid shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {(allMode === 'total_harian' || allMode === 'transaksi_harian') && (
              <input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
            )}
            {allMode === 'transaksi_periode' && (
              <>
                <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
                <span className="text-slate-400">s/d</span>
                <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
              </>
            )}
            {allMode === 'bulanan' && (
              <>
                <select value={jenjang} onChange={(e) => setJenjang(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
                  <option value="ALL">Semua Jenjang</option>
                  {master.jenjang.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.nama}{j.is_active === false ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
                </select>
                <select value={bulanKal} onChange={(e) => setBulanKal(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
                  {BULAN_KALENDER.map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
                <input type="number" value={tahunKal} onChange={(e) => setTahunKal(e.target.value)} className="w-24 rounded-lg border border-slate-300 px-3 py-1.5 font-mono tabular-nums" />
              </>
            )}
          </div>
        )}

        {category === 'spp' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="inline-flex flex-wrap gap-1.5">
              {([['kelas', 'Per Kelas (Matriks)'], ['nis', 'Per NIS'], ['tanggal', 'Per Tanggal Bayar']] as const).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSppMode(m)}
                  className={`rounded-lg px-3 py-1.5 font-semibold transition-all duration-150 ${
                    sppMode === m ? 'ks-btn-primary-solid shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {sppMode === 'nis' && (
              <>
                <input
                  value={nis}
                  onChange={(e) => setNis(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void fetchReport()}
                  placeholder="Masukkan NIS lalu Enter..."
                  className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
                />
                <button type="button" onClick={() => void fetchReport()} className="ks-btn-primary-solid rounded-lg px-3.5 py-1.5 font-semibold">
                  Cari
                </button>
                <select value={tahun} onChange={(e) => setTahun(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
                  {master.tahun_ajaran.map((t) => <option key={t.id} value={t.id}>{t.label}{t.is_active ? ' (Aktif)' : ''}</option>)}
                </select>
              </>
            )}
            {sppMode === 'kelas' && (
              <>
                <select value={kelas} onChange={(e) => setKelas(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
                  <option value="ALL">Semua Kelas</option>
                  {kelasOptions.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
                <select value={tahun} onChange={(e) => setTahun(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
                  {master.tahun_ajaran.map((t) => <option key={t.id} value={t.id}>{t.label}{t.is_active ? ' (Aktif)' : ''}</option>)}
                </select>
              </>
            )}
            {sppMode === 'tanggal' && (
              <>
                <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
                <span className="text-slate-400">s/d</span>
                <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
              </>
            )}
          </div>
        )}

        {category === 'lain' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="inline-flex flex-wrap gap-1.5">
              {([['tanggal', 'Per Tanggal Bayar'], ['kelas', 'Per Kelas'], ['nis', 'Per NIS']] as const).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setLainMode(m)}
                  className={`rounded-lg px-3 py-1.5 font-semibold transition-all duration-150 ${
                    lainMode === m ? 'ks-btn-primary-solid shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {lainMode === 'nis' && (
              <>
                <input value={nis} onChange={(e) => setNis(e.target.value)} placeholder="NIS siswa" className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono" />
                <button type="button" onClick={() => void fetchReport()} className="ks-btn-primary-solid rounded-lg px-3.5 py-1.5 font-semibold">Cari</button>
              </>
            )}
            {lainMode === 'kelas' && (
              <>
                <select value={kelas} onChange={(e) => setKelas(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
                  <option value="ALL">Semua Kelas</option>
                  {kelasOptions.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
                <select value={tahun} onChange={(e) => setTahun(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
                  {master.tahun_ajaran.map((t) => <option key={t.id} value={t.id}>{t.label}{t.is_active ? ' (Aktif)' : ''}</option>)}
                </select>
              </>
            )}
            {lainMode === 'tanggal' && (
              <>
                <select value={jenjang} onChange={(e) => setJenjang(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
                  <option value="ALL">Semua Jenjang</option>
                  {master.jenjang.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.nama}{j.is_active === false ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
                </select>
                <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
                <span className="text-slate-400">s/d</span>
                <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
              </>
            )}
            <select value={jenisBayar} onChange={(e) => setJenisBayar(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
              <option value="ALL">Semua Jenis Bayar</option>
              {master.jenis_bayar.filter((j) => !j.is_spp).map((j) => (
                <option key={j.id} value={j.id}>{j.id} — {j.nama}</option>
              ))}
            </select>
          </div>
        )}

        {category === 'kas' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="inline-flex gap-1.5">
              {([['pengeluaran', 'Laporan Pengeluaran'], ['pemasukan', 'Laporan Pemasukan Lain']] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setKasKind(k);
                    setJenisKas('ALL');
                  }}
                  className={`rounded-lg px-3 py-1.5 font-semibold transition-all duration-150 ${
                    kasKind === k ? 'ks-btn-primary-solid shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
            <span className="text-slate-400">s/d</span>
            <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums" />
            <select value={jenisKas} onChange={(e) => setJenisKas(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
              <option value="ALL">Semua Kategori</option>
              {(kasKind === 'pengeluaran' ? master.jenis_keluar : master.jenis_masuk).map((j) => (
                <option key={j.id} value={j.id}>{j.id} — {j.nama}</option>
              ))}
            </select>
          </div>
        )}

        {category === 'siswa' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <select value={angkatan} onChange={(e) => setAngkatan(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
              <option value="ALL">Semua Angkatan</option>
              {angkatanOptions.map((a) => <option key={a} value={String(a)}>Angkatan {a}</option>)}
            </select>
            <select value={jenjang} onChange={(e) => setJenjang(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
              <option value="ALL">Semua Jenjang</option>
              {master.jenjang.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.nama}{j.is_active === false ? ' (Nonaktif)' : ''}
                </option>
              ))}
            </select>
            <select value={kelas} onChange={(e) => setKelas(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5">
              <option value="ALL">Semua Kelas</option>
              {kelasOptions.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Live Preview Table */}
      <div className="ks-card ks-page-enter overflow-hidden">
        {loading || !result ? (
          <div className="p-8 text-center text-xs text-slate-500">Menyiapkan data laporan...</div>
        ) : category === 'spp' && sppMode === 'kelas' ? (
          <SppKelasMatrixTable
            rows={
              (result.rows as Array<{
                nis: string;
                nama: string;
                kelas: string;
                spp_nominal?: number;
                bulan: Record<string, number>;
                lunas_count?: number;
                cicil_count?: number;
                total: number;
              }>) || []
            }
            bulanAkademik={master.bulan_akademik}
          />
        ) : (
          <div className="p-4">
            {(() => {
              const p = buildPrintablePayload('a4');
              return p ? <UniversalReportPrintA4 payload={p} /> : null;
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
