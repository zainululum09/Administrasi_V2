import { useEffect, useState } from 'react';
import { Check, Clock, Printer } from 'lucide-react';
import { apiFetch, formatAngka, formatRupiah, formatTanggal } from '../lib/api';
import { TablePagination, usePagination } from './TablePagination';
import type { MasterData, Pembayaran, ReceiptData, Siswa } from '../types';

interface SiswaPortalViewProps {
  master: MasterData;
  onPrintReceipt: (receipt: ReceiptData) => void;
}

export function SiswaPortalView({ master, onPrintReceipt }: SiswaPortalViewProps) {
  const [student, setStudent] = useState<Siswa | null>(null);
  const [payments, setPayments] = useState<Pembayaran[]>([]);
  const [loading, setLoading] = useState(true);
  const pager = usePagination(payments, 10);

  useEffect(() => {
    void apiFetch<{ student: Siswa | null; payments: Pembayaran[] }>('/api/dashboard')
      .then((res) => {
        setStudent(res.student);
        setPayments(res.payments);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />;
  }

  if (!student) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">
        Akun Anda belum ditautkan ke NIS siswa. Hubungi Tata Usaha atau Admin sekolah.
      </div>
    );
  }

  const activeTa = master.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627';
  const paidTotalsByMonth = new Map<string, number>();
  for (const p of payments) {
    if (p.jenis === 'SPP' && p.id_tahun === activeTa && p.id_bulan) {
      paidTotalsByMonth.set(p.id_bulan, (paidTotalsByMonth.get(p.id_bulan) || 0) + (Number(p.nominal) || 0));
    }
  }
  const sppTarget = Math.max(0, Number(student.spp_nominal) || 0);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="text-lg font-bold text-slate-900">{student.nama}</div>
        <div className="mt-1 text-sm text-slate-500 tabular-nums">
          NIS {student.nis} · Kelas {student.kelas} · Angkatan {student.angkatan} · SPP {formatRupiah(student.spp_nominal)} / bulan
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Status SPP Tahun Ajaran {master.tahun_ajaran.find((t) => t.id === activeTa)?.label || activeTa}
        </h2>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
          {master.bulan_akademik.map((b) => {
            const paid = paidTotalsByMonth.get(b.id) || 0;
            const lunas = paid > 0 && (sppTarget === 0 || paid >= sppTarget);
            const cicil = paid > 0 && sppTarget > 0 && paid < sppTarget;
            const sisa = cicil ? sppTarget - paid : 0;
            return (
              <div
                key={b.id}
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  lunas
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : cicil
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>{b.nama}</span>
                  {lunas && <Check className="h-3.5 w-3.5 text-emerald-700" />}
                  {cicil && <Clock className="h-3.5 w-3.5 text-amber-700" />}
                </div>
                <div className="mt-0.5 text-[11px] tabular-nums">
                  {lunas ? 'Lunas' : cicil ? `Sebagian · Sisa ${formatAngka(sisa)}` : 'Belum dibayar'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">Riwayat Pembayaran</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Tanggal</th>
                <th className="px-4 py-2.5">No. Struk</th>
                <th className="px-4 py-2.5">Pembayaran</th>
                <th className="px-4 py-2.5 text-right">Nominal</th>
                <th className="px-4 py-2.5 text-right">Kwitansi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pager.paginatedItems.map((p) => (
                <tr key={p.id} className="hover:bg-indigo-50/30">
                  <td className="px-4 py-2.5 tabular-nums">{formatTanggal(p.tanggal)}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">{p.kode_transaksi}</td>
                  <td className="px-4 py-2.5">
                    <div>{p.jenis === 'SPP' && p.bulan_nama ? `SPP ${p.bulan_nama}` : p.jenis_nama}</div>
                    {p.jenis === 'SPP' && p.keterangan && /bayar sebagian|sebagian|cicil|pelunasan|sisa/i.test(p.keterangan) && (
                      <div
                        className={`mt-0.5 text-[10px] font-medium ${
                          /pelunasan/i.test(p.keterangan) ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {p.keterangan}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                    {formatRupiah(p.nominal)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const rec = await apiFetch<ReceiptData>(
                            `/api/pembayaran/receipt-day/${encodeURIComponent(p.nis)}/${encodeURIComponent(p.tanggal.slice(0, 10))}`
                          );
                          onPrintReceipt(rec);
                        }}
                        className="ks-btn-primary-solid inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold"
                      >
                        <Printer className="h-3 w-3" />
                        Hari
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const rec = await apiFetch<ReceiptData>(
                            `/api/pembayaran/receipt-item/${encodeURIComponent(p.id)}`
                          );
                          onPrintReceipt(rec);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-800 transition-colors hover:bg-slate-300"
                      >
                        <Printer className="h-3 w-3" />
                        Detail
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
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
    </div>
  );
}
