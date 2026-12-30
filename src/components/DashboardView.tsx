import { useEffect, useState } from 'react';
import { Printer, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, formatAngka, formatRupiah, formatTanggal } from '../lib/api';
import type { MasterData, Pembayaran, ReceiptData } from '../types';

interface DashboardData {
  today: string;
  tahun_ajaran?: string;
  summary: {
    total_siswa: number;
    total_alumni?: number;
    masuk_hari_ini: number;
    keluar_hari_ini: number;
    trx_hari_ini: number;
    masuk_bulan_ini: number;
    keluar_bulan_ini: number;
    saldo_bulan_ini: number;
  };
  trend: Array<{ tanggal: string; label: string; masuk: number; keluar: number }>;
  by_jenjang: Array<{ id: string; nama: string; siswa_count: number; total_bayar: number }>;
  recent_payments: Pembayaran[];
  sync_pending: number;
}

interface DashboardViewProps {
  master: MasterData;
  onOpenKasir: () => void;
  onOpenSync: () => void;
  onPrintReceipt: (receipt: ReceiptData) => void;
  canPay: boolean;
}

export function DashboardView({
  master,
  onOpenKasir,
  onOpenSync,
  onPrintReceipt,
  canPay,
}: DashboardViewProps) {
  const defaultTa =
    master.tahun_ajaran.find((t) => t.is_active)?.id || master.tahun_ajaran[0]?.id || 'ALL';
  const [tahunFilter, setTahunFilter] = useState(defaultTa);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (
      tahunFilter !== 'ALL' &&
      master.tahun_ajaran.length > 0 &&
      !master.tahun_ajaran.some((t) => t.id === tahunFilter)
    ) {
      setTahunFilter(defaultTa);
    }
  }, [master.tahun_ajaran, defaultTa, tahunFilter]);

  const load = async (ta = tahunFilter) => {
    setLoading(true);
    setError('');
    try {
      const qs = ta ? `?tahun=${encodeURIComponent(ta)}` : '';
      const res = await apiFetch<DashboardData>(`/api/dashboard${qs}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(tahunFilter);
  }, [tahunFilter]);

  const handleReprint = async (kode: string) => {
    try {
      const rec = await apiFetch<ReceiptData>(`/api/pembayaran/receipt/${encodeURIComponent(kode)}`);
      onPrintReceipt(rec);
    } catch {
      // handled silently
    }
  };

  if (loading && !data) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
        ))}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
        {error || 'Data ringkasan belum tersedia.'}
      </div>
    );
  }

  const { summary } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Dashboard Keuangan</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Data lokal aktif · {formatTanggal(data.today)} · {summary.trx_hari_ini} transaksi hari ini
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-400 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-xs transition-colors duration-200 ease-in-out hover:border-slate-500 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Segarkan
          </button>
          {canPay && (
            <button
              type="button"
              onClick={onOpenKasir}
              className="ks-btn-primary rounded-xl px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Buka Kasir Pembayaran
            </button>
          )}
        </div>
      </div>

      {/* Modern KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="ks-card ks-card-hover border-transparent bg-emerald-600 bg-gradient-to-br from-emerald-600 to-teal-700 p-5 text-white">
          <div className="text-xs font-medium text-emerald-100">Pemasukan Hari Ini</div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {formatRupiah(summary.masuk_hari_ini)}
          </div>
          <div className="mt-1 text-xs text-emerald-100/90">
            {summary.trx_hari_ini} kwitansi siswa · lokal
          </div>
        </div>

        <div className="ks-card ks-card-hover border-transparent bg-rose-600 bg-gradient-to-br from-rose-600 to-orange-600 p-5 text-white">
          <div className="text-xs font-medium text-rose-100">Pengeluaran Hari Ini</div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {formatRupiah(summary.keluar_hari_ini)}
          </div>
          <div className="mt-1 text-xs text-rose-100/90">Belanja & operasional</div>
        </div>

        <div className="ks-card ks-card-hover border-transparent bg-blue-700 bg-gradient-to-br from-blue-700 to-teal-600 p-5 text-white">
          <div className="text-xs font-medium text-blue-100">Saldo Bersih Bulan Ini</div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {formatRupiah(summary.saldo_bulan_ini)}
          </div>
          <div className="mt-1 text-xs text-blue-100/90 tabular-nums">
            Masuk {formatAngka(summary.masuk_bulan_ini)} · Keluar {formatAngka(summary.keluar_bulan_ini)}
          </div>
        </div>

        <div className="ks-card ks-card-hover border-transparent bg-indigo-700 bg-gradient-to-br from-indigo-700 to-violet-700 p-5 text-white">
          <div className="text-xs font-medium text-indigo-100">Siswa Aktif & Antrean Cloud</div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {formatAngka(summary.total_siswa)}
          </div>
          {summary.total_alumni ? (
            <div className="mt-0.5 text-[11px] font-medium text-indigo-100/90 tabular-nums">
              + {formatAngka(summary.total_alumni)} alumni / lulus
            </div>
          ) : null}
          <button
            type="button"
            onClick={onOpenSync}
            className={`mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold shadow-xs transition-colors ${
              data.sync_pending > 0
                ? 'border-amber-200 bg-amber-300 text-slate-950 hover:bg-amber-200'
                : 'border-white/40 bg-white/95 text-indigo-800 hover:bg-white'
            }`}
          >
            {data.sync_pending > 0
              ? `${data.sync_pending} perubahan menunggu sync`
              : 'Semua antrean tersinkron'}
          </button>
        </div>
      </div>

      {/* Chart + Jenjang Split */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="ks-card p-5 lg:col-span-8">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Arus Kas 7 Hari Terakhir</h2>
              <p className="text-xs text-slate-500">Perbandingan pemasukan dan pengeluaran harian</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="font-medium text-blue-700">Masuk</span>
              <span className="font-medium text-teal-600">Keluar</span>
            </div>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.trend} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${Math.round(v / 1000)}rb`}
                />
                <Tooltip
                  formatter={(value: unknown) => formatRupiah(Number(value))}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="masuk" name="Pemasukan" fill="#2563eb" radius={[6, 6, 0, 0]} />
                <Bar dataKey="keluar" name="Pengeluaran" fill="#14b8a6" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ks-card p-5 lg:col-span-4">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Ringkasan per Jenjang</h2>
              <p className="text-xs text-slate-500">Sebaran siswa aktif &amp; total pembayaran</p>
            </div>
            <select
              aria-label="Filter Tahun Ajaran Ringkasan per Jenjang"
              value={tahunFilter}
              onChange={(e) => setTahunFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 shadow-xs outline-none focus:border-indigo-500"
            >
              {master.tahun_ajaran.map((t) => (
                <option key={t.id} value={t.id}>
                  TA {t.label}{t.is_active ? ' (Aktif)' : ''}
                </option>
              ))}
              <option value="ALL">Semua TA</option>
            </select>
          </div>
          <div className="divide-y divide-slate-100">
            {data.by_jenjang.map((j) => (
              <div key={j.id} className="flex items-center justify-between py-2.5 text-sm">
                <div className="min-w-0 pr-3">
                  <div className="truncate font-semibold text-slate-900">{j.nama}</div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {j.id} · {j.siswa_count} siswa
                  </div>
                </div>
                <div className="shrink-0 font-mono text-xs font-semibold text-indigo-700 tabular-nums">
                  {formatRupiah(j.total_bayar)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent payments */}
      <div className="ks-card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Transaksi Pembayaran Terbaru</h2>
          <p className="text-xs text-slate-500">Klik 80mm untuk pratinjau ulang kwitansi thermal</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              <tr>
                <th className="px-5 py-2.5">Tanggal</th>
                <th className="px-4 py-2.5">Kwitansi</th>
                <th className="px-4 py-2.5">Siswa</th>
                <th className="px-4 py-2.5">Pos Bayar</th>
                <th className="px-4 py-2.5 text-right">Nominal</th>
                <th className="px-5 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.recent_payments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-sm text-slate-500">
                    Belum ada transaksi pembayaran tercatat.
                  </td>
                </tr>
              ) : (
                data.recent_payments.map((p) => (
                  <tr key={p.id} className="transition-colors duration-150 hover:bg-indigo-50/30">
                    <td className="whitespace-nowrap px-5 py-2.5 text-xs text-slate-600 tabular-nums">
                      {formatTanggal(p.tanggal)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-slate-700 tabular-nums">
                      {p.kode_transaksi}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{p.siswa_nama}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {p.nis} · {p.ket_kelas}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">
                      {p.jenis === 'SPP' && p.bulan_nama ? `SPP ${p.bulan_nama}` : p.jenis_nama}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                      {formatRupiah(p.nominal)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleReprint(p.kode_transaksi)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-400 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-800 shadow-xs transition-colors hover:border-indigo-500 hover:bg-indigo-100"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        80mm
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
