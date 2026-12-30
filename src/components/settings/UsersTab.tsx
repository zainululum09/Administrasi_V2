import { useEffect, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { confirmDialog, notifyError, notifySuccess } from '../../lib/alerts';
import { apiFetch } from '../../lib/api';
import { ROLE_LABELS, type UserAccount, type UserRole } from '../../types';
import { TablePagination, usePagination } from '../TablePagination';

interface UsersTabProps {
  currentUser: UserAccount;
  onMsg: (msg: { type: 'ok' | 'err'; text: string } | null) => void;
}

export function UsersTab({ currentUser, onMsg }: UsersTabProps) {
  const isSuperAdmin = currentUser.role === 'superadmin';
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [uForm, setUForm] = useState({
    username: '',
    nama_lengkap: '',
    password: '',
    role: 'bendahara' as UserRole,
    nis_link: '',
  });
  const usersPager = usePagination(users, 10);

  useEffect(() => {
    void apiFetch<UserAccount[]>('/api/users').then(setUsers).catch(() => {});
  }, []);

  const addUser = async (e: FormEvent) => {
    e.preventDefault();
    onMsg(null);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          ...uForm,
          nis_link: uForm.role === 'siswa' ? uForm.nis_link || null : null,
        }),
      });
      setUForm({ username: '', nama_lengkap: '', password: '', role: 'bendahara', nis_link: '' });
      onMsg({ type: 'ok', text: 'Pengguna baru ditambahkan.' });
      notifySuccess('Pengguna baru ditambahkan');
      setUsers(await apiFetch<UserAccount[]>('/api/users'));
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menambahkan user.';
      onMsg({ type: 'err', text });
      notifyError('Gagal menambahkan pengguna', text);
    }
  };

  const deleteUser = async (u: UserAccount) => {
    const ok = await confirmDialog({
      title: 'Hapus Akun Pengguna?',
      text: `Akun "${u.username}" (${u.nama_lengkap}) akan dihapus.`,
      confirmText: 'Ya, Hapus',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/users/${encodeURIComponent(u.id)}`, { method: 'DELETE' });
      notifySuccess('Akun dihapus', u.username);
      setUsers(await apiFetch<UserAccount[]>('/api/users'));
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menghapus user.';
      onMsg({ type: 'err', text });
      notifyError('Gagal menghapus pengguna', text);
    }
  };

  return (
    <div className="ks-page-enter space-y-4">
      <form onSubmit={addUser} className="ks-card grid gap-3 p-4 md:grid-cols-12 md:items-end">
        <div className="md:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Username</label>
          <input
            required
            value={uForm.username}
            onChange={(e) => setUForm({ ...uForm, username: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div className="md:col-span-3">
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Nama Lengkap</label>
          <input
            required
            value={uForm.nama_lengkap}
            onChange={(e) => setUForm({ ...uForm, nama_lengkap: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Role</label>
          <select
            value={uForm.role}
            onChange={(e) => setUForm({ ...uForm, role: e.target.value as UserRole })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            {(Object.keys(ROLE_LABELS) as UserRole[])
              .filter((r) => isSuperAdmin || r !== 'superadmin')
              .map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-slate-600">
            {uForm.role === 'siswa' ? 'NIS Siswa' : 'Password'}
          </label>
          {uForm.role === 'siswa' ? (
            <input
              required
              value={uForm.nis_link}
              onChange={(e) => setUForm({ ...uForm, nis_link: e.target.value })}
              placeholder="262707101"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          ) : (
            <input
              type="password"
              required
              minLength={6}
              value={uForm.password}
              onChange={(e) => setUForm({ ...uForm, password: e.target.value })}
              placeholder="Min 6 kar."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          )}
        </div>
        {uForm.role === 'siswa' && (
          <div className="md:col-span-2">
            <label className="mb-1 block text-[11px] font-medium text-slate-600">Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={uForm.password}
              onChange={(e) => setUForm({ ...uForm, password: e.target.value })}
              placeholder="Min 6 kar."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
        )}
        <div className="md:col-span-1">
          <button
            type="submit"
            className="ks-btn-primary inline-flex w-full items-center justify-center rounded-lg px-3 py-2 text-xs font-semibold"
          >
            Tambah
          </button>
        </div>
      </form>

      <div className="ks-card overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Username</th>
              <th className="px-4 py-2.5">Nama Lengkap</th>
              <th className="px-4 py-2.5">Role</th>
              <th className="px-4 py-2.5">Tautan NIS</th>
              <th className="px-4 py-2.5 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {usersPager.paginatedItems.map((u) => (
              <tr key={u.id} className="hover:bg-indigo-50/30">
                <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">{u.username}</td>
                <td className="px-4 py-2.5 text-slate-900">{u.nama_lengkap}</td>
                <td className="px-4 py-2.5 text-slate-600">{ROLE_LABELS[u.role]}</td>
                <td className="px-4 py-2.5 font-mono text-slate-500">{u.nis_link || '-'}</td>
                <td className="px-4 py-2.5 text-right">
                  {u.id !== currentUser.id && (
                    <button
                      type="button"
                      onClick={() => void deleteUser(u)}
                      title="Hapus pengguna"
                      aria-label="Hapus pengguna"
                      className="rounded-lg border border-rose-200 bg-rose-50/70 p-1.5 text-rose-600 shadow-xs transition-colors hover:border-rose-300 hover:bg-rose-100 hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <TablePagination
          page={usersPager.page}
          pageSize={usersPager.pageSize}
          totalItems={usersPager.totalItems}
          totalPages={usersPager.totalPages}
          onPageChange={usersPager.setPage}
          onPageSizeChange={usersPager.setPageSize}
        />
      </div>
    </div>
  );
}
