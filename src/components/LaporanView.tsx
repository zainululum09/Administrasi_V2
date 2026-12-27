import { useEffect, useState } from 'react';
import { Check, Download, Printer } from 'lucide-react';
import {
  apiDownload,
  apiFetch,
  formatAngka,
  formatHariTanggal,
  formatRupiah,
  formatRupiahDesimal,
  formatTanggal,
  resolveLogoUrl,
  resolvePrintSettings,
  todayIsoDate,
  triggerPrint,
} from '../lib/api';
import { TablePagination, usePagination } from './TablePagination';
import type { KasEntry, MasterData, Pembayaran, SchoolProfile } from '../types';

export type ReportCategory = 'siswa' | 'spp' | 'lain' | 'keseluruhan' | 'kas';

export interface TotalHarianBox {
  id: string;
  nama: string;
  is_active?: boolean;
  items: Array<{ nama: string; total: number }>;
  subtotal: number;
}

export interface TotalHarianData {
  tanggalLabel: string;
  pengeluaran: Array<{ jenis_nama: string; keterangan: string; nominal: number }>;
  totalPengeluaran: number;
  jenjangBoxes: TotalHarianBox[];
  pemasukanLainBox: Array<{ nama: string; total: number }>;
  totalMasukLain: number;
  totalPemasukan: number;
  selisih: number;
}

export interface PrintableReportPayload {
  category: ReportCategory;
  title: string;
  subtitle: string;
  profile: SchoolProfile;
  mode: 'a4' | 'thermal';
  summary?: Array<{ label: string; value: string }>;
  columns?: string[];
  rows?: Array<Array<string | number>>;
  sections?: Array<{
    heading: string;
    columns: string[];
    rows: Array<Array<string | number>>;
    subtotalLabel?: string;
    subtotalValue?: string;
  }>;
  totalHarian?: TotalHarianData;
  footerTotal?: { label: string; value: string };
}

function formatAngkaDesimal(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function UniversalReportPrintA4({ payload }: { payload: PrintableReportPayload }) {
  const logoSrc = resolveLogoUrl(payload.profile.logo_url);
  const a4 = resolvePrintSettings(payload.profile.print_settings).a4;
  const th = payload.totalHarian;
  return (
    <div
      className="print-a4-sheet bg-white p-8 text-slate-900"
      style={{ fontSize: `${a4.font_size_px}px` }}
    >
      {/* Kop Resmi dengan Logo Yayasan */}
      {a4.show_kop && (
        <div className="flex items-center gap-4 border-b-2 border-slate-900 pb-4">
          {a4.show_logo && (
            <img
              src={logoSrc}
              alt={payload.profile.nama_sekolah}
              referrerPolicy="no-referrer"
              className="h-16 w-16 shrink-0 object-contain"
            />
          )}
          <div className="flex-1 text-center">
            <div className="text-xs font-medium tracking-wide text-slate-600">
              {payload.profile.header_kop}
            </div>
            <div className="text-xl font-bold text-slate-950">{payload.profile.nama_sekolah}</div>
            <div className="text-xs text-slate-600">
              {payload.profile.alamat_singkat} · Telp. {payload.profile.telepon}
            </div>
          </div>
          {a4.show_logo && <div className="w-16 shrink-0" />}
        </div>
      )}

      <div className="mt-4 text-center">
        <div className="text-sm font-bold uppercase tracking-wide text-slate-950">{payload.title}</div>
        <div className="text-xs text-slate-600">{payload.subtitle}</div>
      </div>

      {payload.summary && payload.summary.length > 0 && (
        <div className="my-4 grid grid-cols-2 gap-3 border border-slate-300 p-3 text-xs sm:grid-cols-4">
          {payload.summary.map((s) => (
            <div key={s.label}>
              <div className="text-slate-500">{s.label}</div>
              <div className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">{s.value}</div>
            </div>
          ))}
        </div>
      )}

      {th ? (
        <div className="mt-4 space-y-6 text-xs">
          {/* Tanggal kanan atas seperti laporantoday.php */}
          <div className="text-right font-bold text-slate-900">{th.tanggalLabel}</div>

          {/* Tabel Pengeluaran */}
          <div>
            <div className="mb-1.5 text-xs font-bold text-slate-900">Pengeluaran</div>
            <table className="w-full border-collapse border border-slate-400 text-[11px]">
              <thead>
                <tr className="bg-slate-100">
                  <th className="w-10 border border-slate-400 px-2 py-1.5 text-center font-bold">NO</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-center font-bold">JENIS PENGELUARAN</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-center font-bold">KETERANGAN</th>
                  <th className="w-40 border border-slate-400 px-2 py-1.5 text-center font-bold">NOMINAL</th>
                </tr>
              </thead>
              <tbody>
                {th.pengeluaran.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="border border-slate-400 px-2 py-2.5 text-center text-slate-500">
                      Tidak ada pengeluaran pada tanggal ini.
                    </td>
                  </tr>
                ) : (
                  th.pengeluaran.map((item, i) => (
                    <tr key={i}>
                      <td className="border border-slate-400 px-2 py-1 text-center">{i + 1}</td>
                      <td className="border border-slate-400 px-2 py-1 text-center">{item.jenis_nama}</td>
                      <td className="border border-slate-400 px-2 py-1 text-center">{item.keterangan || '-'}</td>
                      <td className="border border-slate-400 px-2 py-1 text-center font-mono font-semibold tabular-nums text-slate-800">
                        {formatRupiahDesimal(item.nominal)}
                      </td>
                    </tr>
                  ))
                )}
                <tr className="bg-slate-50 font-bold">
                  <td colSpan={3} className="border border-slate-400 px-2 py-1.5 text-right">
                    Total Pengeluaran
                  </td>
                  <td className="border border-slate-400 px-2 py-1.5 text-center font-mono tabular-nums">
                    {formatRupiahDesimal(th.totalPengeluaran)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Pemasukan per Jenjang (kotak berjajar seperti laporantoday.php) */}
          <div>
            <div className="mb-2.5 text-xs font-bold text-slate-900">Pemasukan</div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {th.jenjangBoxes.map((box) => (
                <div
                  key={box.id}
                  className="break-inside-avoid rounded border-2 border-slate-900 bg-white px-3.5 py-2.5 text-[11px]"
                >
                  <div className="mb-2 text-center font-bold underline">
                    {box.nama}
                    {box.is_active === false ? ' (Nonaktif)' : ''}
                  </div>
                  {box.items.length === 0 ? (
                    <div className="py-2 text-center text-slate-400">-</div>
                  ) : (
                    <table className="w-full border-collapse">
                      <tbody>
                        {box.items.map((row, idx) => (
                          <tr key={idx}>
                            <td className="pr-1 py-0.5 text-left text-slate-800">{row.nama}</td>
                            <td className="px-1 py-0.5 text-center">:</td>
                            <td className="pl-1 py-0.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                              {formatAngkaDesimal(row.total)}
                            </td>
                            <td className="w-3 pl-1" />
                          </tr>
                        ))}
                        <tr>
                          <td colSpan={3} className="pt-1">
                            <div className="border-t border-slate-900" />
                          </td>
                          <td className="pl-1 text-center font-bold">+</td>
                        </tr>
                        <tr>
                          <td colSpan={2} />
                          <td className="pt-0.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                            {formatAngkaDesimal(box.subtotal)}
                          </td>
                          <td />
                        </tr>
                      </tbody>
                    </table>
                  )}
                </div>
              ))}

              {/* Kotak Pemasukan Lain */}
              {th.pemasukanLainBox.length > 0 && (
                <div className="break-inside-avoid rounded border-2 border-slate-900 bg-white px-3.5 py-2.5 text-[11px]">
                  <div className="mb-2 text-center font-bold underline">Pemasukan Lain</div>
                  <table className="w-full border-collapse">
                    <tbody>
                      {th.pemasukanLainBox.map((row, idx) => (
                        <tr key={idx}>
                          <td className="pr-1 py-0.5 text-left text-slate-800">{row.nama}</td>
                          <td className="px-1 py-0.5 text-center">:</td>
                          <td className="pl-1 py-0.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                            {formatAngkaDesimal(row.total)}
                          </td>
                          <td className="w-3 pl-1" />
                        </tr>
                      ))}
                      <tr>
                        <td colSpan={3} className="pt-1">
                          <div className="border-t border-slate-900" />
                        </td>
                        <td className="pl-1 text-center font-bold">+</td>
                      </tr>
                      <tr>
                        <td colSpan={2} />
                        <td className="pt-0.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                          {formatAngkaDesimal(th.totalMasukLain)}
                        </td>
                        <td />
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Selisih Masuk - Keluar sesuai laporantoday.php */}
          <div className="rounded-lg border border-slate-900 bg-slate-50 px-4 py-3 text-center text-xs font-semibold text-slate-950">
            Selisih :{' '}
            <span className="font-mono font-bold tabular-nums">{formatRupiahDesimal(th.totalPemasukan)}</span>
            {' - '}
            <span className="font-mono font-bold tabular-nums">{formatRupiahDesimal(th.totalPengeluaran)}</span>
            {' = '}
            <span
              className={`font-mono font-bold tabular-nums ${
                th.selisih < 0 ? 'text-rose-700' : 'text-slate-950'
              }`}
            >
              {formatRupiahDesimal(th.selisih)}
            </span>
          </div>
        </div>
      ) : payload.sections && payload.sections.length > 0 ? (
        <div className="mt-4 space-y-5">
          {payload.sections.map((sec, idx) => (
            <div key={idx}>
              <div className="mb-1.5 text-xs font-bold text-slate-900">{sec.heading}</div>
              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <thead>
                  <tr className="bg-slate-100">
                    {sec.columns.map((c) => (
                      <th key={c} className="border border-slate-300 px-2 py-1.5 text-left font-semibold">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sec.rows.length === 0 ? (
                    <tr>
                      <td colSpan={sec.columns.length} className="border border-slate-300 px-3 py-3 text-center text-slate-500">
                        Tidak ada data.
                      </td>
                    </tr>
                  ) : (
                    sec.rows.map((r, rIdx) => (
                      <tr key={rIdx}>
                        {r.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`border border-slate-300 px-2 py-1 ${
                              cIdx === r.length - 1 ? 'text-right font-mono tabular-nums' : ''
                            }`}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                  {sec.subtotalLabel && sec.subtotalValue && (
                    <tr className="bg-slate-50 font-bold">
                      <td colSpan={sec.columns.length - 1} className="border border-slate-300 px-2 py-1.5 text-right">
                        {sec.subtotalLabel}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums">
                        {sec.subtotalValue}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : payload.columns && payload.rows ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse border border-slate-300 text-[11px]">
            <thead>
              <tr className="bg-slate-100">
                {payload.columns.map((c) => (
                  <th key={c} className="border border-slate-300 px-2 py-1.5 text-left font-semibold">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {payload.rows.length === 0 ? (
                <tr>
                  <td colSpan={payload.columns.length} className="border border-slate-300 px-3 py-4 text-center text-slate-500">
                    Tidak ada data pada filter yang dipilih.
                  </td>
                </tr>
              ) : (
                payload.rows.map((r, idx) => (
                  <tr key={idx}>
                    {r.map((cell, cIdx) => (
                      <td key={cIdx} className="border border-slate-300 px-2 py-1">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))
              )}
              {payload.footerTotal && (
                <tr className="bg-slate-50 font-bold">
                  <td colSpan={payload.columns.length - 1} className="border border-slate-300 px-2 py-1.5 text-right">
                    {payload.footerTotal.label}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums">
                    {payload.footerTotal.value}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="mt-10 flex justify-end text-center text-xs">
        <div className="w-56">
          <div>{formatHariTanggal(todayIsoDate())}</div>
          <div className="font-semibold text-slate-900">Bendahara / Admin</div>
          <div className="mt-14 border-t border-slate-400 pt-1 text-slate-500">
            ( _______________________ )
          </div>
        </div>
      </div>
    </div>
  );
}

export function UniversalReportPrintThermal({ payload }: { payload: PrintableReportPayload }) {
  const logoSrc = resolveLogoUrl(payload.profile.logo_url);
  const thermal = resolvePrintSettings(payload.profile.print_settings).thermal;
  const contentWidthMm = Math.max(40, Math.min(thermal.content_width_mm, thermal.paper_width_mm));
  return (
    <div
      className="print-thermal-80 mx-auto bg-white px-3.5 py-4 text-slate-950"
      style={{
        fontFamily: 'Arial, "Plus Jakarta Sans", sans-serif',
        fontSize: `${thermal.font_size_px}px`,
        width: `${contentWidthMm}mm`,
        maxWidth: `${contentWidthMm}mm`,
      }}
    >
      <div className="text-center">
        {thermal.show_logo && (
          <img
            src={logoSrc}
            alt={payload.profile.nama_sekolah}
            referrerPolicy="no-referrer"
            className="thermal-logo mx-auto mb-1 h-9 w-9 object-contain"
          />
        )}
        <div className="text-[12px] font-bold uppercase">{payload.profile.nama_sekolah}</div>
        <div className="mt-1 border-t-2 border-slate-900" />
        <div className="py-1 text-[11px] font-bold uppercase">{payload.title}</div>
        <div className="text-[10px] text-slate-700">{payload.subtitle}</div>
        <div className="mt-1 border-t-2 border-slate-900" />
      </div>

      {payload.totalHarian ? (
        <div className="my-2 space-y-2.5 text-[10.5px]">
          <div className="border-b border-dashed border-slate-600 pb-2">
            <div className="mb-1 font-bold underline">Pengeluaran</div>
            {payload.totalHarian.pengeluaran.length === 0 ? (
              <div className="text-slate-500">-</div>
            ) : (
              payload.totalHarian.pengeluaran.map((k, idx) => (
                <div key={idx} className="flex justify-between gap-2">
                  <span className="truncate">{k.jenis_nama}</span>
                  <span className="shrink-0 font-mono tabular-nums">{formatAngkaDesimal(k.nominal)}</span>
                </div>
              ))
            )}
            <div className="mt-1 flex justify-between border-t border-slate-500 pt-1 font-bold">
              <span>Total Keluar</span>
              <span className="font-mono tabular-nums">{formatRupiahDesimal(payload.totalHarian.totalPengeluaran)}</span>
            </div>
          </div>

          {payload.totalHarian.jenjangBoxes
            .filter((b) => b.subtotal > 0)
            .map((box) => (
              <div key={box.id} className="border border-slate-800 px-2 py-1.5">
                <div className="mb-0.5 text-center font-bold underline">{box.nama}</div>
                {box.items.map((r, idx) => (
                  <div key={idx} className="flex justify-between gap-2">
                    <span className="truncate">{r.nama}</span>
                    <span className="shrink-0 font-mono tabular-nums">{formatAngkaDesimal(r.total)}</span>
                  </div>
                ))}
                <div className="mt-1 flex justify-between border-t border-slate-600 pt-0.5 font-bold">
                  <span>+ Subtotal</span>
                  <span className="font-mono tabular-nums">{formatAngkaDesimal(box.subtotal)}</span>
                </div>
              </div>
            ))}

          {payload.totalHarian.pemasukanLainBox.length > 0 && (
            <div className="border border-slate-800 px-2 py-1.5">
              <div className="mb-0.5 text-center font-bold underline">Pemasukan Lain</div>
              {payload.totalHarian.pemasukanLainBox.map((r, idx) => (
                <div key={idx} className="flex justify-between gap-2">
                  <span className="truncate">{r.nama}</span>
                  <span className="shrink-0 font-mono tabular-nums">{formatAngkaDesimal(r.total)}</span>
                </div>
              ))}
              <div className="mt-1 flex justify-between border-t border-slate-600 pt-0.5 font-bold">
                <span>+ Subtotal</span>
                <span className="font-mono tabular-nums">{formatAngkaDesimal(payload.totalHarian.totalMasukLain)}</span>
              </div>
            </div>
          )}

          <div className="border-t-2 border-slate-900 pt-1.5 text-[10.5px]">
            <div className="flex justify-between">
              <span>Total Masuk</span>
              <span className="font-mono font-bold tabular-nums">{formatRupiahDesimal(payload.totalHarian.totalPemasukan)}</span>
            </div>
            <div className="flex justify-between">
              <span>Total Keluar</span>
              <span className="font-mono font-bold tabular-nums">{formatRupiahDesimal(payload.totalHarian.totalPengeluaran)}</span>
            </div>
            <div className="mt-1 flex justify-between border-t border-dashed border-slate-700 pt-1 text-[11px] font-bold">
              <span>Selisih</span>
              <span className="font-mono tabular-nums">{formatRupiahDesimal(payload.totalHarian.selisih)}</span>
            </div>
          </div>
        </div>
      ) : (
        <>
          {payload.summary && payload.summary.length > 0 && (
            <div className="my-2 space-y-1 border-b-[1.5px] border-dashed border-slate-700 pb-2 text-[11px]">
              {payload.summary.map((s) => (
                <div key={s.label} className="flex justify-between gap-2">
                  <span>{s.label}</span>
                  <span className="font-mono font-semibold tabular-nums">{s.value}</span>
                </div>
              ))}
            </div>
          )}

          {payload.sections &&
            payload.sections.map((sec, idx) => (
              <div key={idx} className="my-2 border-b border-dashed border-slate-500 pb-2 text-[10.5px]">
                <div className="mb-1 font-bold">{sec.heading}</div>
                {sec.rows.length === 0 ? (
                  <div className="text-slate-500">-</div>
                ) : (
                  sec.rows.map((r, rIdx) => (
                    <div key={rIdx} className="flex justify-between gap-2">
                      <span className="truncate">{String(r[0])}</span>
                      <span className="shrink-0 font-mono tabular-nums">{String(r[r.length - 1])}</span>
                    </div>
                  ))
                )}
                {sec.subtotalLabel && sec.subtotalValue && (
                  <div className="mt-1 flex justify-between border-t border-slate-400 pt-1 font-bold">
                    <span>{sec.subtotalLabel}</span>
                    <span className="font-mono tabular-nums">{sec.subtotalValue}</span>
                  </div>
                )}
              </div>
            ))}

          {payload.footerTotal && (
            <div className="mt-2 flex justify-between text-[12px] font-bold">
              <span>{payload.footerTotal.label}</span>
              <span className="font-mono tabular-nums">{payload.footerTotal.value}</span>
            </div>
          )}
        </>
      )}

      <div className="mt-3 text-right text-[10px] text-slate-700">
        {formatHariTanggal(todayIsoDate())}
      </div>
      {thermal.show_footer && payload.profile.footer_kwitansi && (
        <div className="mt-2 border-t border-dashed border-slate-400 pt-1.5 text-center text-[9.5px] text-slate-600">
          {payload.profile.footer_kwitansi}
        </div>
      )}
    </div>
  );
}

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
  rows: Array<{ nis: string; nama: string; kelas: string; bulan: Record<string, number>; total: number }>;
  bulanAkademik: MasterData['bulan_akademik'];
}) {
  const pager = usePagination(rows, 10);
  const grandTotal = rows.reduce((acc, r) => acc + (Number(r.total) || 0), 0);

  return (
    <div>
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
                return (
                  <tr key={r.nis} className="transition-colors hover:bg-indigo-50/30">
                    <td className="px-3 py-2 text-slate-500 tabular-nums">{rowNo}</td>
                    <td className="px-3 py-2 font-mono text-slate-700">{r.nis}</td>
                    <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">{r.nama}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.kelas}</td>
                    {bulanAkademik.map((b) => {
                      const val = Number(r.bulan?.[b.id]) || 0;
                      return (
                        <td
                          key={b.id}
                          className="px-2 py-2 text-center"
                          title={val > 0 ? `${b.nama}: ${formatRupiah(val)}` : `${b.nama}: Belum bayar`}
                        >
                          {val > 0 ? (
                            <Check className="mx-auto h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <span className="text-slate-300">-</span>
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

    if (category === 'spp') {
      if (sppMode === 'nis') {
        const siswa = result.siswa as Record<string, unknown> | null;
        const rows = (result.rows as Array<Record<string, unknown>>) || [];
        return {
          category,
          mode,
          profile,
          title: 'LAPORAN SPP PER SISWA',
          subtitle: siswa
            ? `${siswa.nis} · ${siswa.nama} · ${siswa.kelas} · TA ${result.tahun_label}`
            : `NIS ${nis || '-'} · TA ${result.tahun_label}`,
          columns: ['No', 'Bulan', 'Status', 'Tanggal Bayar', 'No. Struk', 'Nominal'],
          rows: rows.map((r, i) => [
            i + 1,
            String(r.bulan),
            r.lunas ? 'Lunas' : 'Belum',
            r.tanggal ? formatTanggal(String(r.tanggal)) : '-',
            String(r.kode_transaksi || '-'),
            r.lunas ? formatRupiahDesimal(Number(r.nominal)) : '-',
          ]),
          footerTotal: { label: 'Total Dibayar', value: formatRupiahDesimal(Number(result.total) || 0) },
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
          columns: ['Tanggal', 'Struk', 'NIS / Nama', 'Kelas', 'Bulan', 'Nominal'],
          rows: rows.map((r) => [
            formatTanggal(r.tanggal),
            r.kode_transaksi,
            `${r.nis} · ${r.siswa_nama}`,
            r.ket_kelas,
            r.bulan_nama || '-',
            formatRupiah(r.nominal),
          ]),
          footerTotal: { label: 'Total SPP', value: formatRupiah(Number(result.total) || 0) },
        };
      }
      const rows = (result.rows as Array<{ nis: string; nama: string; kelas: string; lunas_count: number; total: number }>) || [];
      return {
        category,
        mode,
        profile,
        title: 'LAPORAN SPP PER KELAS',
        subtitle: `Kelas: ${kelas} · TA ${result.tahun_label}`,
        columns: ['No', 'NIS', 'Nama', 'Kelas', 'Lunas', 'Total'],
        rows: rows.map((r, i) => [i + 1, r.nis, r.nama, r.kelas, `${r.lunas_count}/12 bln`, formatRupiah(r.total)]),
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
          p.jenis === 'SPP' && p.bulan_nama ? `SPP ${p.bulan_nama}` : p.jenis_nama || p.jenis,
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
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Ekspor Excel (.xlsx)
          </button>
          <button
            type="button"
            disabled={!result}
            onClick={() => handlePrint('thermal')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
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
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out whitespace-nowrap ${
                category === c.id ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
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
                  className={`rounded-lg border px-3 py-1.5 font-medium transition-all duration-150 ${
                    allMode === m
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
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
                  className={`rounded-lg border px-3 py-1.5 font-medium transition-all duration-150 ${
                    sppMode === m ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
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
                <button type="button" onClick={() => void fetchReport()} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white">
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
                  className={`rounded-lg border px-3 py-1.5 font-medium transition-all duration-150 ${
                    lainMode === m ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {lainMode === 'nis' && (
              <>
                <input value={nis} onChange={(e) => setNis(e.target.value)} placeholder="NIS siswa" className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono" />
                <button type="button" onClick={() => void fetchReport()} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white">Cari</button>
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
                  className={`rounded-lg border px-3 py-1.5 font-medium transition-all duration-150 ${
                    kasKind === k ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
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
            rows={(result.rows as Array<{ nis: string; nama: string; kelas: string; bulan: Record<string, number>; total: number }>) || []}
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
