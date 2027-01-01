import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Save, Trash2, X } from 'lucide-react';
import { confirmDialog, notifyError, notifySuccess } from '../../lib/alerts';
import { apiFetch } from '../../lib/api';
import { ROLE_LABELS, type UserAccount, type UserRole } from '../../types';
import { TablePagination, usePagination } from '../TablePagination';

interface UsersTabProps {
  currentUser: UserAccount;
  onMsg: (msg: { type: 'ok' | 'err'; text: string } | null) => void;
  onCurrentUserUpdated?: (user: UserAccount) => void;
}

export function UsersTab({ currentUser, onMsg, onCurrentUserUpdated }: UsersTabProps) {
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

  // Edit user modal state
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [eForm, setEForm] = useState({
    username: '',
    nama_lengkap: '',
    role: 'bendahara' as UserRole,
    nis_link: '',
    password: '',
  });
  const [eSaving, setESaving] = useState(false);
  const [eError, setEError] = useState<string | null>(null);

  const closeEditModal = () => {
    setEditingUser(null);
    setEForm({ username: '', nama_lengkap: '', role: 'bendahara', nis_link: '', password: '' });
    setEError(null);
    setESaving(false);
  };

  const openEditModal = (u: UserAccount) => {
    setEditingUser(u);
    setEForm({
      username: u.username,
      nama_lengkap: u.nama_lengkap,
      role: u.role,
      nis_link: u.nis_link || '',
      password: '',
    });
    setEError(null);
  };

  useEffect(() => {
    if (!editingUser) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !eSaving) closeEditModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingUser, eSaving]);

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

  const saveEditUser = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingUser || eSaving) return;
    setEError(null);
    onMsg(null);
    setESaving(true);
    try {
      const payload: {
        username: string;
        nama_lengkap: string;
        role: UserRole;
        nis_link: string | null;
        password?: string;
      } = {
        username: eForm.username.trim(),
        nama_lengkap: eForm.nama_lengkap.trim(),
        role: eForm.role,
        nis_link: eForm.role === 'siswa' ? eForm.nis_link.trim() || null : null,
      };
      if (eForm.password !== '') {
        payload.password = eForm.password;
      }

      const updated = await apiFetch<UserAccount>(`/api/users/${encodeURIComponent(editingUser.id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setUsers(await apiFetch<UserAccount[]>('/api/users'));
      if (updated.id === currentUser.id) {
        onCurrentUserUpdated?.(updated);
      }
      closeEditModal();
      const text = `Akun "${updated.username}" berhasil diperbarui.`;
      onMsg({ type: 'ok', text });
      notifySuccess('Akun diperbarui', updated.nama_lengkap);
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal memperbarui akun.';
      setEError(text);
    } finally {
      setESaving(false);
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
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  {(isSuperAdmin || u.role !== 'superadmin') && (
                    <button
                      type="button"
                      onClick={() => openEditModal(u)}
                      title="Edit pengguna"
                      aria-label="Edit pengguna"
                      className="mr-1.5 rounded-lg border border-indigo-400 bg-indigo-50 p-1.5 text-indigo-700 shadow-xs transition-colors hover:border-indigo-500 hover:bg-indigo-100 hover:text-indigo-900"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {u.id !== currentUser.id && (isSuperAdmin || u.role !== 'superadmin') && (
                    <button
                      type="button"
                      onClick={() => void deleteUser(u)}
                      title="Hapus pengguna"
                      aria-label="Hapus pengguna"
                      className="rounded-lg border border-rose-400 bg-rose-50 p-1.5 text-rose-700 shadow-xs transition-colors hover:border-rose-500 hover:bg-rose-100 hover:text-rose-800"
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

      {editingUser &&
        createPortal(
          <div
            className="no-print ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
            onClick={(e) => {
              if (e.target === e.currentTarget && !eSaving) closeEditModal();
            }}
          >
            <form
              onSubmit={saveEditUser}
              className="ks-modal-enter my-auto w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              <div
                data-ks-brand="true"
                className="ks-modal-header flex items-center justify-between px-5 py-3.5"
              >
                <div>
                  <h3 className="ks-modal-header-title text-sm font-semibold">Edit Akun Pengguna</h3>
                  <p className="ks-modal-header-subtitle font-mono text-xs">{editingUser.username}</p>
                </div>
                <button
                  type="button"
                  disabled={eSaving}
                  onClick={closeEditModal}
                  className="ks-modal-header-btn rounded-lg p-1.5 disabled:opacity-50"
                  aria-label="Tutup"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3.5 px-5 py-4">
                {eError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {eError}
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    Username
                  </label>
                  <input
                    required
                    minLength={3}
                    maxLength={30}
                    pattern="^[a-zA-Z0-9._-]+$"
                    value={eForm.username}
                    onChange={(e) => setEForm({ ...eForm, username: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    Min. 3 karakter, huruf/angka/titik/garis bawah tanpa spasi.
                  </p>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    Nama Lengkap
                  </label>
                  <input
                    required
                    autoFocus
                    minLength={2}
                    maxLength={60}
                    value={eForm.nama_lengkap}
                    onChange={(e) => setEForm({ ...eForm, nama_lengkap: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Role</label>
                  <select
                    value={eForm.role}
                    disabled={editingUser.id === currentUser.id}
                    onChange={(e) => setEForm({ ...eForm, role: e.target.value as UserRole })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    {(Object.keys(ROLE_LABELS) as UserRole[])
                      .filter((r) => isSuperAdmin || r !== 'superadmin' || r === editingUser.role)
                      .map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                  </select>
                  {editingUser.id === currentUser.id && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Role akun yang sedang aktif digunakan tidak dapat diubah.
                    </p>
                  )}
                </div>

                {eForm.role === 'siswa' && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      NIS Siswa
                    </label>
                    <input
                      required
                      value={eForm.nis_link}
                      onChange={(e) => setEForm({ ...eForm, nis_link: e.target.value })}
                      placeholder="262707101"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    Password Baru (Opsional)
                  </label>
                  <input
                    type="password"
                    minLength={6}
                    value={eForm.password}
                    onChange={(e) => setEForm({ ...eForm, password: e.target.value })}
                    placeholder="Kosongkan jika tidak ingin mengubah password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                  {editingUser.id !== currentUser.id && (eForm.password !== '' || eForm.role !== editingUser.role) && (
                    <p className="mt-1 text-[11px] text-amber-700">
                      Mengubah password atau role akan mengeluarkan sesi login aktif akun ini.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5">
                <button
                  type="button"
                  disabled={eSaving}
                  onClick={closeEditModal}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-100 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={eSaving}
                  className="ks-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" />
                  {eSaving ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}
