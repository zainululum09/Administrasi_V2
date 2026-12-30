import { useEffect, useState } from 'react';
import { confirmDialog, notifyError, notifySuccess } from '../../lib/alerts';
import { apiFetch, formatWaktu } from '../../lib/api';
import { ROLE_LABELS, type AuditLog } from '../../types';
import { TablePagination, usePagination } from '../TablePagination';

interface AuditLogTabProps {
  isSuperAdmin: boolean;
  onMsg: (msg: { type: 'ok' | 'err'; text: string } | null) => void;
}

export function AuditLogTab({ isSuperAdmin, onMsg }: AuditLogTabProps) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [pruneDays, setPruneDays] = useState('90');
  const logsPager = usePagination(logs, 10);

  useEffect(() => {
    void apiFetch<AuditLog[]>('/api/audit').then(setLogs).catch(() => {});
  }, []);

  const pruneOldLogs = async () => {
    const ok = await confirmDialog({
      title: 'Bersihkan Audit Log Lama?',
      text: `Log audit yang lebih lama dari ${pruneDays} hari akan dihapus. Data transaksi keuangan tidak akan terpengaruh.`,
      confirmText: 'Ya, Bersihkan',
      danger: true,
    });
    if (!ok) return;
    onMsg(null);
    try {
      const res = await apiFetch<{ removed: number; remaining: number }>(
        `/api/audit/prune?days=${encodeURIComponent(pruneDays)}`,
        { method: 'DELETE' }
      );
      setLogs(await apiFetch<AuditLog[]>('/api/audit'));
      const txt = `Berhasil membersihkan ${res.removed} log lama. Tersisa ${res.remaining} log audit terbaru.`;
      onMsg({ type: 'ok', text: txt });
      notifySuccess('Audit log dibersihkan', txt);
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal membersihkan log.';
      onMsg({ type: 'err', text });
      notifyError('Gagal membersihkan log', text);
    }
  };

  return (
    <div className="ks-page-enter space-y-3">
      {isSuperAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
          <div className="text-slate-600">
            Log audit bersifat <strong className="text-slate-900">sementara (retensi)</strong> agar ukuran database tetap ringan. Data transaksi keuangan tetap tersimpan permanen.
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <select
              value={pruneDays}
              onChange={(e) => setPruneDays(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="90">&gt; 90 hari</option>
              <option value="180">&gt; 180 hari</option>
              <option value="365">&gt; 1 tahun</option>
            </select>
            <button
              type="button"
              onClick={() => void pruneOldLogs()}
              className="whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100"
            >
              Bersihkan Log Lama
            </button>
          </div>
        </div>
      )}

      <div className="ks-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Waktu</th>
                <th className="px-4 py-2.5">Pengguna</th>
                <th className="px-4 py-2.5">Aksi</th>
                <th className="px-4 py-2.5">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    Belum ada aktivitas tercatat.
                  </td>
                </tr>
              ) : (
                logsPager.paginatedItems.map((l) => (
                  <tr key={l.id} className="hover:bg-indigo-50/30">
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums text-slate-500">
                      {formatWaktu(l.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">
                      <span className="font-medium text-slate-900">{l.nama_user}</span>
                      <span className="text-slate-400"> · {ROLE_LABELS[l.role]}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 font-mono font-semibold text-indigo-700">
                      {l.aksi}
                    </td>
                    <td className="px-4 py-2 text-slate-700">{l.detail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={logsPager.page}
          pageSize={logsPager.pageSize}
          totalItems={logsPager.totalItems}
          totalPages={logsPager.totalPages}
          onPageChange={logsPager.setPage}
          onPageSizeChange={logsPager.setPageSize}
        />
      </div>
    </div>
  );
}
