import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Printer, RefreshCw, Users, Wallet } from 'lucide-react';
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
  const maxJenjangBayar = Math.max(1, ...data.by_jenjang.map((j) => j.total_bayar));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Dashboard Keuangan</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {formatTanggal(data.today)} · {summary.trx_hari_ini} transaksi hari ini
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="ks-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Segarkan
          </button>
        </div>
      </div>

      {/* Colored KPI Strip — responds to Light/Dark mode and active Color Theme */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div data-ks-brand className="ks-kpi-card ks-kpi-income p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="ks-kpi-label text-xs font-medium">Pemasukan Hari Ini</span>
            <span className="ks-kpi-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
              <ArrowDownLeft className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {formatRupiah(summary.masuk_hari_ini)}
          </div>
          <div className="ks-kpi-meta mt-1.5 text-xs tabular-nums">
            {summary.trx_hari_ini} kwitansi siswa tercatat
          </div>
        </div>

        <div data-ks-brand className="ks-kpi-card ks-kpi-expense p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="ks-kpi-label text-xs font-medium">Pengeluaran Hari Ini</span>
            <span className="ks-kpi-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
              <ArrowUpRight className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {formatRupiah(summary.keluar_hari_ini)}
          </div>
          <div className="ks-kpi-meta mt-1.5 text-xs">
            Belanja &amp; operasional sekolah
          </div>
        </div>

        <div data-ks-brand className="ks-kpi-card ks-kpi-theme p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="ks-kpi-label text-xs font-medium">Saldo Bersih Bulan Ini</span>
            <span className="ks-kpi-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
              <Wallet className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tracking-tight tabular-nums">
              {formatRupiah(summary.saldo_bulan_ini)}
            </span>
            {summary.saldo_bulan_ini < 0 && (
              <span className="rounded-md bg-rose-950/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-100">
                Defisit
              </span>
            )}
          </div>
          <div className="ks-kpi-meta mt-1.5 text-xs tabular-nums">
            <span className="ks-kpi-pos font-semibold">+{formatAngka(summary.masuk_bulan_ini)}</span>
            <span className="ks-kpi-divider mx-1.5">·</span>
            <span className="ks-kpi-neg font-semibold">-{formatAngka(summary.keluar_bulan_ini)}</span>
          </div>
        </div>

        <div data-ks-brand className="ks-kpi-card ks-kpi-secondary flex flex-col justify-between p-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="ks-kpi-label text-xs font-medium">Siswa Aktif</span>
              <span className="ks-kpi-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
                <Users className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-3 font-mono text-2xl font-bold tracking-tight tabular-nums">
              {formatAngka(summary.total_siswa)}
            </div>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="ks-kpi-meta tabular-nums">
              {summary.total_alumni ? `+${formatAngka(summary.total_alumni)} alumni` : 'Semua jenjang aktif'}
            </span>
            <button
              type="button"
              onClick={onOpenSync}
              className={`font-semibold transition-opacity hover:opacity-80 whitespace-nowrap ${
                data.sync_pending > 0 ? 'ks-kpi-sync-pending' : 'ks-kpi-sync-ok'
              }`}
            >
              {data.sync_pending > 0
                ? `${data.sync_pending} belum sync`
                : 'Tersinkron'}
            </button>
          </div>
        </div>
      </div>

      {/* Chart + Jenjang Split */}
      <div className="grid items-stretch gap-5 lg:grid-cols-12">
        <div className="ks-card flex flex-col p-5 lg:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Arus Kas 7 Hari Terakhir</h2>
              <p className="text-xs text-slate-500">Perbandingan pemasukan dan pengeluaran harian</p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium">
              <span className="text-emerald-700">Pemasukan</span>
              <span className="text-rose-700">Pengeluaran</span>
            </div>
          </div>
          <div className="min-h-[260px] flex-1 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.trend} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barGap={4}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.28)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${Math.round(v / 1000)}rb`}
                />
                <Tooltip
                  formatter={(value: unknown) => formatRupiah(Number(value))}
                  wrapperClassName="ks-recharts-tooltip-wrap"
                  contentStyle={{
                    borderRadius: '10px',
                    border: 'none',
                    padding: '8px 12px',
                    fontSize: '12px',
                    boxShadow: 'none',
                    backgroundColor: 'transparent',
                  }}
                  wrapperStyle={{
                    outline: 'none',
                  }}
                  content={({ active, payload, label }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    return (
                      <div className="ks-recharts-tooltip px-3 py-2">
                        <div className="mb-1 text-[11px] font-semibold text-slate-500">{String(label || '')}</div>
                        <div className="space-y-1">
                          {payload.map((entry) => (
                            <div key={String(entry.dataKey)} className="flex items-center justify-between gap-4 text-xs">
                              <span
                                className={
                                  entry.dataKey === 'masuk' ? 'font-medium text-emerald-700' : 'font-medium text-rose-700'
                                }
                              >
                                {String(entry.name)}
                              </span>
                              <span className="font-mono font-semibold tabular-nums">
                                {formatRupiah(Number(entry.value) || 0)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="masuk" name="Pemasukan" fill="#059669" radius={[5, 5, 0, 0]} maxBarSize={32} />
                <Bar dataKey="keluar" name="Pengeluaran" fill="#e11d48" radius={[5, 5, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ks-card flex flex-col p-5 lg:col-span-4">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Ringkasan per Jenjang</h2>
              <p className="text-xs text-slate-500">Siswa aktif &amp; realisasi bayar</p>
            </div>
            <select
              aria-label="Filter Tahun Ajaran Ringkasan per Jenjang"
              value={tahunFilter}
              onChange={(e) => setTahunFilter(e.target.value)}
              className="ks-input rounded-lg px-2.5 py-1 text-[11px] font-semibold"
            >
              {master.tahun_ajaran.map((t) => (
                <option key={t.id} value={t.id}>
                  TA {t.label}{t.is_active ? ' (Aktif)' : ''}
                </option>
              ))}
              <option value="ALL">Semua TA</option>
            </select>
          </div>
          <div className="flex-1 space-y-3.5">
            {data.by_jenjang.map((j) => {
              const pct = j.total_bayar > 0 ? Math.max(4, Math.round((j.total_bayar / maxJenjangBayar) * 100)) : 0;
              return (
                <div key={j.id} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <span className="truncate font-semibold text-slate-900">{j.nama}</span>
                      <span className="ml-2 text-xs text-slate-500 tabular-nums">{j.siswa_count} siswa</span>
                    </div>
                    <div className="shrink-0 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {formatRupiah(j.total_bayar)}
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: 'var(--ks-primary-solid, #1d4ed8)',
                      }}
                    />
                  </div>
                </div>
              );
            })}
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
                  <td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-500">
                    <div>Belum ada transaksi pembayaran tercatat.</div>
                    {canPay && (
                      <button
                        type="button"
                        onClick={onOpenKasir}
                        className="ks-btn-primary mt-3 inline-flex items-center rounded-xl px-4 py-2 text-xs font-semibold"
                      >
                        Catat Transaksi Pertama
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                data.recent_payments.map((p) => (
                  <tr key={p.id} className="transition-colors duration-150 hover:bg-slate-50/80">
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
                        className="ks-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold"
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
