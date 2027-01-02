import {
  formatHariTanggal,
  formatRupiahDesimal,
  resolveLogoUrl,
  resolvePrintSettings,
  todayIsoDate,
} from '../../lib/api';
import type { SchoolProfile } from '../../types';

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
  /** Optional itemized transaction list included on thermal prints */
  detailItems?: Array<{
    heading: string;
    rows: Array<{ tanggal: string; label: string; detail: string; nominal: number }>;
  }>;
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

          {/* Pemasukan per Jenjang */}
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
                            <td className="py-0.5 pr-1 text-left text-slate-800">{row.nama}</td>
                            <td className="px-1 py-0.5 text-center">:</td>
                            <td className="py-0.5 pl-1 text-right font-mono font-bold tabular-nums whitespace-nowrap">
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
                          <td className="py-0.5 pr-1 text-left text-slate-800">{row.nama}</td>
                          <td className="px-1 py-0.5 text-center">:</td>
                          <td className="py-0.5 pl-1 text-right font-mono font-bold tabular-nums whitespace-nowrap">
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

          {/* Selisih Masuk - Keluar */}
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
                      <td
                        key={cIdx}
                        className={`border border-slate-300 px-2 py-1 align-top whitespace-pre-line ${
                          payload.footerTotal && cIdx === r.length - 1
                            ? 'text-right font-mono tabular-nums whitespace-nowrap'
                            : ''
                        }`}
                      >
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
          <div className="border-b border-dashed border-slate-700 pb-1 text-center font-bold text-slate-900">
            {payload.totalHarian.tanggalLabel}
          </div>

          <div className="border-b border-dashed border-slate-600 pb-2">
            <div className="mb-1 font-bold underline">Pengeluaran</div>
            {payload.totalHarian.pengeluaran.length === 0 ? (
              <div className="text-slate-500">-</div>
            ) : (
              payload.totalHarian.pengeluaran.map((k, idx) => (
                <div key={idx} className="py-0.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words font-medium">{k.jenis_nama}</span>
                    <span className="shrink-0 font-mono tabular-nums">{formatAngkaDesimal(k.nominal)}</span>
                  </div>
                  {k.keterangan && (
                    <div className="whitespace-pre-line break-words pl-1 text-[9.5px] leading-snug text-slate-700">
                      {k.keterangan}
                    </div>
                  )}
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
                  <div key={idx} className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words">{r.nama}</span>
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
                <div key={idx} className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words">{r.nama}</span>
                  <span className="shrink-0 font-mono tabular-nums">{formatAngkaDesimal(r.total)}</span>
                </div>
              ))}
              <div className="mt-1 flex justify-between border-t border-slate-600 pt-0.5 font-bold">
                <span>+ Subtotal</span>
                <span className="font-mono tabular-nums">{formatAngkaDesimal(payload.totalHarian.totalMasukLain)}</span>
              </div>
            </div>
          )}

          {payload.totalHarian.detailItems && payload.totalHarian.detailItems.length > 0 && (
            <div className="space-y-2 border-t border-dashed border-slate-700 pt-2">
              <div className="text-center font-bold uppercase underline">Rincian Item</div>
              {payload.totalHarian.detailItems.map((group, gIdx) => (
                <div key={gIdx} className="border-b border-dotted border-slate-400 pb-1.5 last:border-b-0">
                  <div className="mb-0.5 font-bold">{group.heading}</div>
                  {group.rows.map((item, iIdx) => (
                    <div key={iIdx} className="py-0.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 break-words font-medium">{item.label}</span>
                        <span className="shrink-0 font-mono tabular-nums">
                          {formatAngkaDesimal(item.nominal)}
                        </span>
                      </div>
                      <div className="whitespace-pre-line break-words pl-1 text-[9.5px] leading-snug text-slate-700">
                        {item.tanggal}
                        {item.detail ? ` · ${item.detail}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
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

          {payload.sections && payload.sections.length > 0
            ? payload.sections.map((sec, idx) => (
                <div key={idx} className="my-2 border-b border-dashed border-slate-500 pb-2 text-[10.5px]">
                  <div className="mb-1 font-bold underline">{sec.heading}</div>
                  {sec.rows.length === 0 ? (
                    <div className="text-slate-500">-</div>
                  ) : (
                    sec.rows.map((r, rIdx) => {
                      const valColIdx = r.length - 1;
                      const cols = sec.columns || [];
                      const tglColIdx = cols.findIndex((c) => /tanggal/i.test(c));
                      const labelColIdx = cols.findIndex(
                        (c, cIdx) => cIdx !== valColIdx && cIdx !== tglColIdx && !/^no$/i.test(c.trim())
                      );
                      const primaryIdx = labelColIdx >= 0 ? labelColIdx : 0;
                      const detailParts: string[] = [];
                      for (let cIdx = 0; cIdx < valColIdx; cIdx++) {
                        if (cIdx === primaryIdx) continue;
                        const colName = cols[cIdx] || '';
                        if (/^no$/i.test(colName.trim())) continue;
                        const cellText = String(r[cIdx] ?? '').trim();
                        if (!cellText || cellText === '-') continue;
                        detailParts.push(colName ? `${colName}: ${cellText}` : cellText);
                      }
                      return (
                        <div key={rIdx} className="border-b border-dotted border-slate-300 py-1 last:border-b-0">
                          <div className="flex items-start justify-between gap-2">
                            <span className="min-w-0 break-words font-semibold">
                              {String(r[primaryIdx] ?? '')}
                            </span>
                            <span className="shrink-0 font-mono font-semibold tabular-nums">
                              {String(r[valColIdx] ?? '')}
                            </span>
                          </div>
                          {detailParts.length > 0 && (
                            <div className="whitespace-pre-line break-words pl-1 text-[9.5px] leading-snug text-slate-700">
                              {detailParts.join('\n')}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                  {sec.subtotalLabel && sec.subtotalValue && (
                    <div className="mt-1 flex justify-between border-t border-slate-400 pt-1 font-bold">
                      <span>{sec.subtotalLabel}</span>
                      <span className="font-mono tabular-nums">{sec.subtotalValue}</span>
                    </div>
                  )}
                </div>
              ))
            : payload.columns && payload.rows
              ? (
                <div className="my-2 border-b border-dashed border-slate-500 pb-2 text-[10.5px]">
                  {payload.rows.length === 0 ? (
                    <div className="py-1 text-center text-slate-500">
                      Tidak ada data pada filter yang dipilih.
                    </div>
                  ) : (
                    payload.rows.map((r, rIdx) => {
                      const cols = payload.columns || [];
                      const valColIdx = r.length - 1;
                      const tglColIdx = cols.findIndex((c) => /tanggal/i.test(c));
                      const labelColIdx = cols.findIndex(
                        (c, cIdx) => cIdx !== valColIdx && cIdx !== tglColIdx && !/^no$/i.test(c.trim())
                      );
                      const primaryIdx = labelColIdx >= 0 ? labelColIdx : 0;
                      const detailParts: string[] = [];
                      for (let cIdx = 0; cIdx < valColIdx; cIdx++) {
                        if (cIdx === primaryIdx) continue;
                        const colName = cols[cIdx] || '';
                        if (/^no$/i.test(colName.trim())) continue;
                        const cellText = String(r[cIdx] ?? '').trim();
                        if (!cellText || cellText === '-') continue;
                        detailParts.push(colName ? `${colName}: ${cellText}` : cellText);
                      }
                      return (
                        <div key={rIdx} className="border-b border-dotted border-slate-300 py-1 last:border-b-0">
                          <div className="flex items-start justify-between gap-2">
                            <span className="min-w-0 break-words font-semibold">
                              {String(r[primaryIdx] ?? '')}
                            </span>
                            <span className="shrink-0 font-mono font-semibold tabular-nums">
                              {String(r[valColIdx] ?? '')}
                            </span>
                          </div>
                          {detailParts.length > 0 && (
                            <div className="whitespace-pre-line break-words pl-1 text-[9.5px] leading-snug text-slate-700">
                              {detailParts.join('\n')}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )
              : null}

          {payload.footerTotal && (
            <div className="mt-2 flex justify-between text-[12px] font-bold">
              <span>{payload.footerTotal.label}</span>
              <span className="font-mono tabular-nums">{payload.footerTotal.value}</span>
            </div>
          )}
        </>
      )}

      <div className="mt-3 text-right text-[10px] text-slate-700">
        {payload.totalHarian?.tanggalLabel || formatHariTanggal(todayIsoDate())}
      </div>
      {thermal.show_footer && payload.profile.footer_kwitansi && (
        <div className="mt-2 border-t border-dashed border-slate-400 pt-1.5 text-center text-[9.5px] text-slate-600">
          {payload.profile.footer_kwitansi}
        </div>
      )}
    </div>
  );
}
