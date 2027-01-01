import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Plus, Trash2 } from 'lucide-react';
import { confirmDialog, notifyError, notifySuccess } from '../lib/alerts';
import { apiFetch, formatRupiah, formatTanggal, todayIsoDate } from '../lib/api';
import { TablePagination, usePagination } from './TablePagination';
import type { KasEntry, MasterData } from '../types';

interface KasViewProps {
  master: MasterData;
  kind: 'pengeluaran' | 'pemasukan';
  canEdit: boolean;
  onKindChange?: (kind: 'pengeluaran' | 'pemasukan') => void;
  onSyncPendingChanged: () => void;
}

export function KasView({ master, kind, canEdit, onKindChange, onSyncPendingChanged }: KasViewProps) {
  const [rows, setRows] = useState<KasEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const kategoriList = kind === 'pemasukan' ? master.jenis_masuk : master.jenis_keluar;
  const [idJenis, setIdJenis] = useState(kategoriList[0]?.id || '');
  const [nominal, setNominal] = useState('');
  const [tanggal, setTanggal] = useState(todayIsoDate());
  const [keterangan, setKeterangan] = useState('');

  useEffect(() => {
    setIdJenis((kind === 'pemasukan' ? master.jenis_masuk : master.jenis_keluar)[0]?.id || '');
    setMsg(null);
  }, [kind, master.jenis_masuk, master.jenis_keluar]);

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (start) qs.set('start', start);
      if (end) qs.set('end', end);
      const res = await apiFetch<KasEntry[]>(`/api/kas/${kind}?${qs.toString()}`);
      setRows(res);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat data kas.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [kind, start, end]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const val = Math.round(Number(nominal));
    if (!Number.isFinite(val) || val <= 0) {
      setMsg({ type: 'err', text: 'Nominal harus lebih dari 0.' });
      return;
    }
    try {
      await apiFetch(`/api/kas/${kind}`, {
        method: 'POST',
        body: JSON.stringify({
          id_jenis: idJenis,
          nominal: val,
          tanggal,
          keterangan: keterangan.trim(),
        }),
      });
      setNominal('');
      setKeterangan('');
      const okMsg = `${kind === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} berhasil dicatat di lokal.`;
      setMsg({ type: 'ok', text: okMsg });
      notifySuccess(okMsg, `${keterangan.trim()} · ${formatRupiah(val)}`);
      onSyncPendingChanged();
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan data.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menyimpan catatan', text);
    }
  };

  const handleDelete = async (row: KasEntry) => {
    const ok = await confirmDialog({
      title: `Hapus ${kind === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}?`,
      text: `Catatan "${row.keterangan}" sebesar ${formatRupiah(row.nominal)} akan dihapus.`,
      confirmText: 'Ya, Hapus',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/kas/${kind}/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
      notifySuccess('Catatan berhasil dihapus', row.keterangan);
      onSyncPendingChanged();
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menghapus.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menghapus catatan', text);
    }
  };

  const total = rows.reduce((s, r) => s + r.nominal, 0);
  const pager = usePagination(rows, 10);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Arus Kas</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {kind === 'pengeluaran'
            ? 'Pencatatan kasbon, belanja harian kantor, dan operasional unit sekolah.'
            : 'Pencatatan pemasukan non-siswa seperti kembalian dana dan penerimaan lain-lain.'}
        </p>
      </div>

      {!canEdit && onKindChange && (
        <div className="inline-flex rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => onKindChange('pengeluaran')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              kind === 'pengeluaran'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'
            }`}
          >
            <ArrowUpCircle className="h-3.5 w-3.5" />
            Pengeluaran
          </button>
          <button
            type="button"
            onClick={() => onKindChange('pemasukan')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              kind === 'pemasukan'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'
            }`}
          >
            <ArrowDownCircle className="h-3.5 w-3.5" />
            Pemasukan
          </button>
        </div>
      )}

      {msg && (
        <div
          className={`ks-page-enter rounded-xl border px-4 py-2.5 text-xs font-medium ${
            msg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className={`grid gap-5 ${canEdit ? 'xl:grid-cols-12 xl:items-start' : ''}`}>
        {canEdit && (
          <form onSubmit={handleSubmit} className="ks-card space-y-4 p-5 xl:sticky xl:top-20 xl:col-span-4">
            {onKindChange && (
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => onKindChange('pengeluaran')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    kind === 'pengeluaran'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  <ArrowUpCircle className="h-3.5 w-3.5" />
                  Pengeluaran
                </button>
                <button
                  type="button"
                  onClick={() => onKindChange('pemasukan')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    kind === 'pemasukan'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  <ArrowDownCircle className="h-3.5 w-3.5" />
                  Pemasukan
                </button>
              </div>
            )}
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                {kind === 'pengeluaran' ? 'Catat Pengeluaran Baru' : 'Catat Pemasukan Baru'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Lengkapi rincian transaksi lalu simpan ke database lokal.
              </p>
            </div>
            <div>
              <label htmlFor="kas-tanggal" className="mb-1.5 block text-xs font-medium text-slate-700">
                Tanggal
              </label>
              <input
                id="kas-tanggal"
                type="date"
                required
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <div>
              <label htmlFor="kas-kategori" className="mb-1.5 block text-xs font-medium text-slate-700">
                Kategori
              </label>
              <select
                id="kas-kategori"
                value={idJenis}
                onChange={(e) => setIdJenis(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              >
                {kategoriList.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.id} — {k.nama}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="kas-nominal" className="mb-1.5 block text-xs font-medium text-slate-700">
                Nominal (Rp)
              </label>
              <input
                id="kas-nominal"
                type="number"
                required
                min={1000}
                value={nominal}
                onChange={(e) => setNominal(e.target.value)}
                placeholder="150000"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <div>
              <label htmlFor="kas-keterangan" className="mb-1.5 block text-xs font-medium text-slate-700">
                Keterangan
              </label>
              <textarea
                id="kas-keterangan"
                rows={2}
                required
                value={keterangan}
                onChange={(e) => setKeterangan(e.target.value)}
                placeholder="Uraian lengkap transaksi..."
                className="min-h-[64px] w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <button
              type="submit"
              className="ks-btn-primary inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold"
            >
              <Plus className="h-4 w-4" />
              {kind === 'pengeluaran' ? 'Simpan Pengeluaran' : 'Simpan Pemasukan'}
            </button>
          </form>
        )}

        <div className={`space-y-4 ${canEdit ? 'xl:col-span-8' : ''}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 tabular-nums focus:border-indigo-500 focus:outline-none"
              />
              <span className="text-slate-400">s/d</span>
              <input
                type="date"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 tabular-nums focus:border-indigo-500 focus:outline-none"
              />
              {(start || end) && (
                <button
                  type="button"
                  onClick={() => {
                    setStart('');
                    setEnd('');
                  }}
                  className="rounded-lg bg-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-300"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
              Total: {formatRupiah(total)}
            </div>
          </div>

          <div className="ks-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Tanggal</th>
                    <th className="px-4 py-2.5">Kategori</th>
                    <th className="px-4 py-2.5">Keterangan</th>
                    <th className="px-4 py-2.5">Petugas</th>
                    <th className="px-4 py-2.5 text-right">Nominal</th>
                    {canEdit && <th className="px-4 py-2.5 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                        Memuat data...
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                        Belum ada catatan {kind}.
                      </td>
                    </tr>
                  ) : (
                    pager.paginatedItems.map((r) => (
                      <tr key={r.id} className="transition-colors hover:bg-indigo-50/30">
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-600 tabular-nums">
                          {formatTanggal(r.tanggal)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs font-medium text-slate-800">
                          {r.id_jenis} · {r.jenis_nama}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-700 whitespace-pre-line">{r.keterangan}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">{r.user_nama}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {formatRupiah(r.nominal)}
                        </td>
                        {canEdit && (
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDelete(r)}
                              className="rounded-lg bg-rose-600 p-1.5 text-white transition-colors hover:bg-rose-700"
                              aria-label="Hapus"
                              title="Hapus catatan"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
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
      </div>
    </div>
  );
}
