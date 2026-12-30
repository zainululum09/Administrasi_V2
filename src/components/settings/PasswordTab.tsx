import { useState, type FormEvent } from 'react';
import { notifyError, notifySuccess } from '../../lib/alerts';
import { apiFetch } from '../../lib/api';

interface PasswordTabProps {
  onMsg: (msg: { type: 'ok' | 'err'; text: string } | null) => void;
}

export function PasswordTab({ onMsg }: PasswordTabProps) {
  const [oldPass, setOldPass] = useState('');
  const [newPass, setNewPass] = useState('');

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    onMsg(null);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ old_password: oldPass, new_password: newPass }),
      });
      setOldPass('');
      setNewPass('');
      onMsg({ type: 'ok', text: 'Password berhasil diperbarui dengan enkripsi aman.' });
      notifySuccess('Password berhasil diperbarui');
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengubah password.';
      onMsg({ type: 'err', text });
      notifyError('Gagal mengubah password', text);
    }
  };

  return (
    <form onSubmit={changePassword} className="ks-card ks-page-enter max-w-md space-y-4 p-6">
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-700">Password Lama</label>
        <input
          type="password"
          required
          value={oldPass}
          onChange={(e) => setOldPass(e.target.value)}
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-700">
          Password Baru (min. 6 karakter)
        </label>
        <input
          type="password"
          required
          minLength={6}
          value={newPass}
          onChange={(e) => setNewPass(e.target.value)}
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
      </div>
      <button type="submit" className="ks-btn-primary rounded-xl px-4 py-2 text-xs font-semibold">
        Simpan Password Baru
      </button>
    </form>
  );
}
