import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Cloud, Loader2, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { notifyError, notifySuccess, notifyWarning } from '../lib/alerts';
import { apiFetch } from '../lib/api';

interface DbTableInfo {
  key: string;
  group: 'transaksi' | 'operasional' | 'sistem' | 'master';
  label: string;
  desc: string;
  count: number;
}

const GROUP_LABELS: Record<DbTableInfo['group'], string> = {
  transaksi: 'Transaksi Keuangan',
  operasional: 'Data Siswa & Kelas',
  sistem: 'Log & Antrean Sistem',
  master: 'Data Master',
};

interface TruncateRemoteResult {
  ok: boolean;
  skipped: boolean;
  total_removed: number;
  truncated: Array<{ table: string; removed: number }>;
  message: string;
}

interface TruncateResult {
  ok: boolean;
  total_removed: number;
  tables: Array<{ key: string; label: string; removed: number }>;
  remote?: TruncateRemoteResult;
}

interface TruncateTablesPanelProps {
  onTruncated: () => void;
}

export function TruncateTablesPanel({ onTruncated }: TruncateTablesPanelProps) {
  const [tables, setTables] = useState<DbTableInfo[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmText, setConfirmText] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TruncateResult | null>(null);

  const loadTables = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<DbTableInfo[]>('/api/admin/db-tables');
      setTables(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar tabel database.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTables();
  }, []);

  const toggleKey = (key: string) => {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectPreset = (preset: 'transaksi' | 'operasional' | 'all' | 'none') => {
    if (preset === 'none') {
      setSelected([]);
      return;
    }
    if (preset === 'transaksi') {
      setSelected(tables.filter((t) => t.group === 'transaksi').map((t) => t.key));
      return;
    }
    if (preset === 'operasional') {
      setSelected(
        tables
          .filter((t) => t.group === 'transaksi' || t.group === 'operasional')
          .map((t) => t.key)
      );
      return;
    }
    setSelected(tables.map((t) => t.key));
  };

  const canSubmit =
    selected.length > 0 &&
    confirmText.trim().toUpperCase() === 'KOSONGKAN' &&
    password.length > 0 &&
    !submitting;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setResult(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<TruncateResult>('/api/admin/truncate-tables', {
        method: 'POST',
        body: JSON.stringify({
          tables: selected,
          confirm_text: confirmText.trim(),
          password,
        }),
      });
      setResult(res);
      if (res.remote && !res.remote.ok) {
        notifyWarning(
          'Tabel lokal dikosongkan',
          `${res.total_removed.toLocaleString('id-ID')} baris lokal dihapus. ${res.remote.message}`
        );
      } else {
        notifySuccess(
          'Tabel berhasil dikosongkan',
          `${res.total_removed.toLocaleString('id-ID')} baris lokal dihapus.${res.remote && !res.remote.skipped ? ` aaPanel: ${res.remote.total_removed.toLocaleString('id-ID')} baris.` : ''}`
        );
      }
      setSelected([]);
      setConfirmText('');
      setPassword('');
      await loadTables();
      onTruncated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengosongkan tabel.';
      setError(text);
      notifyError('Gagal mengosongkan tabel', text);
    } finally {
      setSubmitting(false);
    }
  };

  const groups: DbTableInfo['group'][] = ['transaksi', 'operasional', 'sistem', 'master'];

  return (
    <div className="ks-page-enter space-y-5">
      {/* Warning Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-xs text-rose-900">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
        <div className="space-y-1">
          <div className="font-semibold">Khusus Super Admin · Tindakan Permanen (Lokal &amp; Server aaPanel)</div>
          <p className="text-rose-800/90">
            Data pada tabel yang dicentang akan dihapus permanen dari <strong>database lokal PC ini</strong> dan ikut dikosongkan di{' '}
            <strong>database MySQL aaPanel</strong> yang terhubung (kecuali tabel lokal seperti{' '}
            <code className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[10px]">receipt_seq</code>,{' '}
            <code className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[10px]">sync_queue</code>, dan{' '}
            <code className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[10px]">audit_logs</code>).
            Akun pengguna, profil/logo yayasan, kode utama <strong>SPP</strong>, dan tahun ajaran aktif selalu dilindungi.
          </p>
        </div>
      </div>

      {/* Checklist Card */}
      <div className="ks-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">
              Pilih Tabel yang Ingin Dikosongkan
            </div>
            <div className="text-[11px] text-slate-500">
              {selected.length} dari {tables.length} tabel dipilih
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => selectPreset('transaksi')}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 shadow-xs transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
            >
              Transaksi Saja
            </button>
            <button
              type="button"
              onClick={() => selectPreset('operasional')}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 shadow-xs transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
            >
              Transaksi + Siswa
            </button>
            <button
              type="button"
              onClick={() => selectPreset('all')}
              className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-700 shadow-xs transition-colors hover:bg-rose-100"
            >
              Centang Semua
            </button>
            <button
              type="button"
              onClick={() => selectPreset('none')}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-600 shadow-xs transition-colors hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void loadTables()}
              title="Muat ulang jumlah data"
              className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 shadow-xs transition-colors hover:bg-slate-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Memuat jumlah data tabel...</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {groups.map((grp) => {
              const items = tables.filter((t) => t.group === grp);
              if (items.length === 0) return null;
              return (
                <div key={grp} className="p-4">
                  <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    {GROUP_LABELS[grp]}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {items.map((t) => {
                      const checked = selected.includes(t.key);
                      return (
                        <label
                          key={t.key}
                          className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 transition-all duration-150 ${
                            checked
                              ? 'border-rose-400 bg-rose-50/50'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleKey(t.key)}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900">{t.label}</div>
                              <div className="mt-0.5 text-[11px] text-slate-500">{t.desc}</div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                            {t.count.toLocaleString('id-ID')}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Confirmation Form */}
      <form onSubmit={handleSubmit} className="ks-card space-y-4 p-5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          Konfirmasi Keamanan Sebelum Mengosongkan
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Ketik <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-rose-700">KOSONGKAN</code>
            </label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="KOSONGKAN"
              autoComplete="off"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs uppercase focus:border-rose-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Password Super Admin Saat Ini
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Masukkan password Anda"
              autoComplete="current-password"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-rose-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-[11px] text-slate-500">
            Disarankan unduh backup JSON terlebih dahulu di menu <strong>Sinkronisasi</strong> sebelum mengosongkan data.
          </span>
          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            {submitting
              ? 'Mengosongkan...'
              : `Kosongkan Tabel Terpilih (${selected.length})`}
          </button>
        </div>
      </form>

      {error && (
        <div className="ks-page-enter rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {result && (
        <div className="ks-card ks-page-enter space-y-3 p-4">
          <div className="flex items-start gap-2.5 text-xs">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div>
              <div className="font-semibold text-slate-900">
                Pengosongan lokal selesai — total {result.total_removed.toLocaleString('id-ID')} baris dihapus.
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                {result.tables.map((t) => (
                  <span key={t.key}>
                    <strong>{t.label}</strong>: {t.removed.toLocaleString('id-ID')}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {result.remote && (
            <div
              className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                result.remote.ok && !result.remote.skipped
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : result.remote.skipped
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              <Cloud className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                <div className="font-semibold">
                  Status Server aaPanel:{' '}
                  {result.remote.ok && !result.remote.skipped
                    ? 'Ikut Dikosongkan'
                    : result.remote.skipped
                      ? 'Dilewati'
                      : 'Gagal'}
                </div>
                <div className="text-[11px] leading-relaxed">{result.remote.message}</div>
                {result.remote.truncated.length > 0 && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] opacity-90">
                    {result.remote.truncated.map((item) => (
                      <span key={item.table}>
                        <strong>{item.table}</strong>: {item.removed.toLocaleString('id-ID')}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
