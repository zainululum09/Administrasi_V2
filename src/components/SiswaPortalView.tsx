import { useEffect, useState } from 'react';
import { Check, Printer } from 'lucide-react';
import { apiFetch, formatRupiah, formatTanggal } from '../lib/api';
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
  const paidMonths = new Set(
    payments.filter((p) => p.jenis === 'SPP' && p.id_tahun === activeTa && p.id_bulan).map((p) => p.id_bulan!)
  );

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
            const lunas = paidMonths.has(b.id);
            return (
              <div
                key={b.id}
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  lunas
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>{b.nama}</span>
                  {lunas && <Check className="h-3.5 w-3.5 text-emerald-700" />}
                </div>
                <div className="mt-0.5 text-[11px]">{lunas ? 'Lunas' : 'Belum dibayar'}</div>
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
                    {p.jenis === 'SPP' && p.bulan_nama ? `SPP ${p.bulan_nama}` : p.jenis_nama}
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
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-1 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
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
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50"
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
