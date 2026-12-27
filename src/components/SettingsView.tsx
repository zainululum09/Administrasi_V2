import { useEffect, useState, type FormEvent } from 'react';
import { Pencil, Plus, Printer, RotateCcw, Trash2, Upload } from 'lucide-react';
import { confirmDialog, notifyError, notifySuccess } from '../lib/alerts';
import {
  DEFAULT_LOGO_URL,
  IS_PROD,
  apiFetch,
  formatRupiah,
  formatWaktu,
  resolveLogoUrl,
  resolvePrintSettings,
} from '../lib/api';
import { DbOptimizeArchivePanel } from './DbOptimizeArchivePanel';
import { LegacyMigrationPanel } from './LegacyMigrationPanel';
import { TablePagination, usePagination } from './TablePagination';
import { TruncateTablesPanel } from './TruncateTablesPanel';
import {
  DEFAULT_PRINT_SETTINGS,
  ROLE_LABELS,
  type AuditLog,
  type MasterData,
  type PrintSettings,
  type UserAccount,
  type UserRole,
} from '../types';

export type SettingsTab = 'profil' | 'cetak' | 'master' | 'users' | 'audit' | 'migrasi' | 'optimasi' | 'kosongkan' | 'password';

interface SettingsViewProps {
  currentUser: UserAccount;
  master: MasterData;
  activeTab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
  hideTabs?: boolean;
  onMasterUpdated: () => void;
  onMigratingChange?: (busy: boolean) => void;
}

export function SettingsView({
  currentUser,
  master,
  activeTab,
  onTabChange,
  hideTabs = false,
  onMasterUpdated,
  onMigratingChange,
}: SettingsViewProps) {
  const isSuperAdmin = currentUser.role === 'superadmin';
  const canManageUsers = currentUser.role === 'superadmin' || currentUser.role === 'admin';
  const canViewAudit = ['superadmin', 'admin', 'kepsek'].includes(currentUser.role);

  const defaultTab: SettingsTab = isSuperAdmin ? 'profil' : canManageUsers ? 'users' : canViewAudit ? 'audit' : 'password';
  const [internalTab, setInternalTab] = useState<SettingsTab>(activeTab || defaultTab);
  const tab = activeTab ?? internalTab;
  const setTab = (next: SettingsTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  useEffect(() => {
    if (activeTab) setInternalTab(activeTab);
  }, [activeTab]);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Profil + Logo Yayasan
  const [profile, setProfile] = useState({
    ...master.profile,
    app_name: master.profile.app_name || 'KasSekolah',
  });
  useEffect(
    () =>
      setProfile({
        ...master.profile,
        app_name: master.profile.app_name || 'KasSekolah',
      }),
    [master.profile]
  );

  // Pengaturan Cetak (Thermal & A4)
  const [printForm, setPrintForm] = useState<PrintSettings>(() =>
    resolvePrintSettings(master.profile.print_settings)
  );
  useEffect(() => {
    setPrintForm(resolvePrintSettings(master.profile.print_settings));
  }, [master.profile.print_settings]);

  // Master add / edit / batch
  const [masterType, setMasterType] = useState<'jenis_bayar' | 'jenis_masuk' | 'jenis_keluar' | 'jenjang' | 'kelas' | 'tahun_ajaran'>('jenis_bayar');
  const [mId, setMId] = useState('');
  const [mNama, setMNama] = useState('');
  const [mNom, setMNom] = useState('0');
  const [mKet, setMKet] = useState('');
  const [mKelasJenjang, setMKelasJenjang] = useState('');
  const [editingMasterId, setEditingMasterId] = useState<string | null>(null);
  const [selectedMasterIds, setSelectedMasterIds] = useState<string[]>([]);
  const [mTaActive, setMTaActive] = useState(true);

  // Users
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [uForm, setUForm] = useState({
    username: '',
    nama_lengkap: '',
    password: '',
    role: 'bendahara' as UserRole,
    nis_link: '',
  });

  // Audit
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [pruneDays, setPruneDays] = useState('90');
  const usersPager = usePagination(users, 10);
  const logsPager = usePagination(logs, 10);

  // Password
  const [oldPass, setOldPass] = useState('');
  const [newPass, setNewPass] = useState('');

  useEffect(() => {
    if (tab === 'users' && canManageUsers) {
      void apiFetch<UserAccount[]>('/api/users').then(setUsers).catch(() => {});
    }
    if (tab === 'audit' && canViewAudit) {
      void apiFetch<AuditLog[]>('/api/audit').then(setLogs).catch(() => {});
    }
  }, [tab, canManageUsers, canViewAudit]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setMsg({ type: 'err', text: 'Logo harus berformat PNG, JPG, atau WebP.' });
      return;
    }
    if (file.size > 500 * 1024) {
      setMsg({ type: 'err', text: 'Ukuran file logo maksimal 500 KB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProfile((prev) => ({ ...prev, logo_url: reader.result as string }));
        setMsg({ type: 'ok', text: 'Logo dipilih. Klik "Simpan Profil & Logo" untuk menerapkan ke seluruh aplikasi & kwitansi.' });
      }
    };
    reader.readAsDataURL(file);
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/master/profile', {
        method: 'PUT',
        body: JSON.stringify({
          app_name: (profile.app_name || 'KasSekolah').trim(),
          nama_sekolah: profile.nama_sekolah,
          alamat_singkat: profile.alamat_singkat,
          telepon: profile.telepon,
          header_kop: profile.header_kop,
          footer_kwitansi: profile.footer_kwitansi,
          logo_url: profile.logo_url || DEFAULT_LOGO_URL,
        }),
      });
      setMsg({ type: 'ok', text: 'Nama aplikasi, profil, logo yayasan, favicon, & kop kwitansi berhasil diperbarui.' });
      notifySuccess('Pengaturan aplikasi & profil disimpan');
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan profil.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menyimpan profil', text);
    }
  };

  const savePrintSettings = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const thermalPaperW = Math.max(40, Math.min(120, Number(printForm.thermal.paper_width_mm) || 80));
    const payload: PrintSettings = {
      thermal: {
        ...printForm.thermal,
        paper_width_mm: thermalPaperW,
        content_width_mm: Math.max(36, Math.min(thermalPaperW, Number(printForm.thermal.content_width_mm) || thermalPaperW - 6)),
        margin_top_mm: Math.max(0, Math.min(30, Number(printForm.thermal.margin_top_mm) || 0)),
        margin_right_mm: Math.max(0, Math.min(30, Number(printForm.thermal.margin_right_mm) || 0)),
        margin_bottom_mm: Math.max(0, Math.min(30, Number(printForm.thermal.margin_bottom_mm) || 0)),
        margin_left_mm: Math.max(0, Math.min(30, Number(printForm.thermal.margin_left_mm) || 0)),
        font_size_px: Math.max(8, Math.min(18, Number(printForm.thermal.font_size_px) || 11.5)),
      },
      a4: {
        ...printForm.a4,
        margin_top_mm: Math.max(0, Math.min(40, Number(printForm.a4.margin_top_mm) || 0)),
        margin_right_mm: Math.max(0, Math.min(40, Number(printForm.a4.margin_right_mm) || 0)),
        margin_bottom_mm: Math.max(0, Math.min(40, Number(printForm.a4.margin_bottom_mm) || 0)),
        margin_left_mm: Math.max(0, Math.min(40, Number(printForm.a4.margin_left_mm) || 0)),
        font_size_px: Math.max(8, Math.min(18, Number(printForm.a4.font_size_px) || 11)),
      },
    };
    try {
      await apiFetch('/api/master/print-settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setPrintForm(payload);
      setMsg({ type: 'ok', text: 'Pengaturan cetak printer Thermal & A4 berhasil disimpan.' });
      notifySuccess('Pengaturan cetak disimpan');
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan cetak.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menyimpan pengaturan cetak', text);
    }
  };

  const resetMasterForm = () => {
    setMId('');
    setMNama('');
    setMNom('0');
    setMKet('');
    setMKelasJenjang('');
    setMTaActive(true);
    setEditingMasterId(null);
  };

  const isMasterProtected = (item: { id: string; is_active?: boolean }) =>
    (masterType === 'jenis_bayar' && item.id === 'SPP') ||
    (masterType === 'tahun_ajaran' && Boolean(item.is_active));

  const startEditMaster = (item: (typeof master)[typeof masterType][number]) => {
    setEditingMasterId(item.id);
    setMId(item.id);
    setMNama('nama' in item ? item.nama : item.label);
    setMNom('nominal_default' in item ? String(item.nominal_default ?? 0) : '0');
    setMKet('ket' in item ? item.ket || '' : '');
    setMKelasJenjang('id_jenjang' in item ? item.id_jenjang || '' : '');
    setMTaActive('is_active' in item ? Boolean(item.is_active) : true);
  };

  const addMasterItem = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const idToSend = (editingMasterId || mId).trim();
    try {
      const body =
        masterType === 'jenjang'
          ? { id: idToSend, nama: mNama.trim() }
          : masterType === 'kelas'
            ? {
                ...(editingMasterId ? { id: editingMasterId } : mId.trim() ? { id: mId.trim() } : {}),
                nama: mNama.trim(),
                id_jenjang: mKelasJenjang,
              }
            : masterType === 'tahun_ajaran'
              ? { id: idToSend, label: mNama.trim(), is_active: mTaActive }
              : { id: idToSend, nama: mNama.trim(), nominal_default: Number(mNom) || 0, ket: mKet.trim() };
      await apiFetch(`/api/master/${masterType}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const wasEditing = Boolean(editingMasterId);
      resetMasterForm();
      const txt = wasEditing
        ? 'Perubahan data master berhasil disimpan.'
        : masterType === 'kelas'
          ? 'Data kelas berhasil disimpan.'
          : 'Data master berhasil disimpan.';
      setMsg({ type: 'ok', text: txt });
      onMasterUpdated();
      notifySuccess(wasEditing ? 'Data master diperbarui' : 'Data master disimpan');
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan data master.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menyimpan data master', text);
    }
  };

  const toggleKelas = async (id: string, currentActive: boolean) => {
    setMsg(null);
    try {
      const updated = await apiFetch<{ id: string; nama: string; is_active: boolean }>(
        `/api/master/kelas/${encodeURIComponent(id)}/toggle`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_active: !currentActive }),
        }
      );
      const txt = `Kelas ${updated.nama} kini ${updated.is_active ? 'Aktif' : 'Nonaktif'}.`;
      setMsg({ type: 'ok', text: txt });
      notifySuccess('Status kelas diperbarui', txt);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengubah status kelas.';
      setMsg({ type: 'err', text });
      notifyError('Gagal mengubah status kelas', text);
    }
  };

  const deleteMasterItem = async (id: string) => {
    const ok = await confirmDialog({
      title: 'Hapus Data Master?',
      text: `Kode master ${id} akan dihapus.`,
      confirmText: 'Ya, Hapus',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/master/${masterType}/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setSelectedMasterIds((prev) => prev.filter((x) => x !== id));
      if (editingMasterId === id) resetMasterForm();
      notifySuccess('Data master dihapus', id);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menghapus.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menghapus', text);
    }
  };

  const batchDeleteMaster = async () => {
    if (selectedMasterIds.length === 0) return;
    const ok = await confirmDialog({
      title: `Hapus ${selectedMasterIds.length} Data Master Terpilih?`,
      text: `Item yang dipilih akan dihapus sekaligus. Kode SPP & Tahun Ajaran aktif tetap dilindungi.`,
      confirmText: 'Ya, Hapus Semua',
      danger: true,
    });
    if (!ok) return;
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; deleted: number; skipped: number }>(
        `/api/master/${masterType}/batch-delete`,
        {
          method: 'POST',
          body: JSON.stringify({ ids: selectedMasterIds }),
        }
      );
      if (editingMasterId && selectedMasterIds.includes(editingMasterId)) resetMasterForm();
      setSelectedMasterIds([]);
      const txt = `${res.deleted} data master dihapus${res.skipped > 0 ? ` (${res.skipped} dilewati karena dilindungi)` : ''}.`;
      setMsg({ type: 'ok', text: txt });
      notifySuccess('Hapus massal selesai', txt);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menghapus massal data master.';
      setMsg({ type: 'err', text });
      notifyError('Gagal hapus massal', text);
    }
  };

  const batchToggleMaster = async (isActive: boolean) => {
    if (selectedMasterIds.length === 0 || (masterType !== 'jenjang' && masterType !== 'kelas')) return;
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; updated: number }>(
        `/api/master/${masterType}/batch-toggle`,
        {
          method: 'POST',
          body: JSON.stringify({ ids: selectedMasterIds, is_active: isActive }),
        }
      );
      const txt = `${res.updated} data ${masterType} kini ${isActive ? 'Aktif' : 'Nonaktif'}.`;
      setSelectedMasterIds([]);
      setMsg({ type: 'ok', text: txt });
      notifySuccess('Status massal diperbarui', txt);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengubah status massal.';
      setMsg({ type: 'err', text });
      notifyError('Gagal mengubah status massal', text);
    }
  };

  const toggleJenjang = async (id: string, currentActive: boolean) => {
    setMsg(null);
    try {
      const updated = await apiFetch<{ id: string; nama: string; is_active: boolean }>(
        `/api/master/jenjang/${encodeURIComponent(id)}/toggle`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_active: !currentActive }),
        }
      );
      const txt = `Jenjang ${updated.id} (${updated.nama}) kini ${updated.is_active ? 'Aktif' : 'Nonaktif'}.`;
      setMsg({ type: 'ok', text: txt });
      notifySuccess('Status jenjang diperbarui', txt);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengubah status jenjang.';
      setMsg({ type: 'err', text });
      notifyError('Gagal mengubah status jenjang', text);
    }
  };

  const activateTahunAjaran = async (id: string) => {
    setMsg(null);
    try {
      const updated = await apiFetch<{ id: string; label: string }>(
        `/api/master/tahun_ajaran/${encodeURIComponent(id)}/activate`,
        { method: 'PATCH' }
      );
      const txt = `Tahun ajaran ${updated.label} (${updated.id}) kini aktif sebagai default transaksi.`;
      setMsg({ type: 'ok', text: txt });
      notifySuccess('Tahun ajaran aktif diubah', `${updated.label} (${updated.id})`);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengaktifkan tahun ajaran.';
      setMsg({ type: 'err', text });
      notifyError('Gagal mengaktifkan tahun ajaran', text);
    }
  };

  const addUser = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          ...uForm,
          nis_link: uForm.role === 'siswa' ? uForm.nis_link || null : null,
        }),
      });
      setUForm({ username: '', nama_lengkap: '', password: '', role: 'bendahara', nis_link: '' });
      setMsg({ type: 'ok', text: 'Pengguna baru ditambahkan.' });
      notifySuccess('Pengguna baru ditambahkan');
      setUsers(await apiFetch<UserAccount[]>('/api/users'));
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menambahkan user.';
      setMsg({ type: 'err', text });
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
      setMsg({ type: 'err', text });
      notifyError('Gagal menghapus pengguna', text);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ old_password: oldPass, new_password: newPass }),
      });
      setOldPass('');
      setNewPass('');
      setMsg({ type: 'ok', text: 'Password berhasil diperbarui dengan enkripsi aman.' });
      notifySuccess('Password berhasil diperbarui');
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengubah password.';
      setMsg({ type: 'err', text });
      notifyError('Gagal mengubah password', text);
    }
  };

  const pruneOldLogs = async () => {
    const ok = await confirmDialog({
      title: 'Bersihkan Audit Log Lama?',
      text: `Log audit yang lebih lama dari ${pruneDays} hari akan dihapus. Data transaksi keuangan tidak akan terpengaruh.`,
      confirmText: 'Ya, Bersihkan',
      danger: true,
    });
    if (!ok) return;
    setMsg(null);
    try {
      const res = await apiFetch<{ removed: number; remaining: number }>(
        `/api/audit/prune?days=${encodeURIComponent(pruneDays)}`,
        { method: 'DELETE' }
      );
      setLogs(await apiFetch<AuditLog[]>('/api/audit'));
      const txt = `Berhasil membersihkan ${res.removed} log lama. Tersisa ${res.remaining} log audit terbaru.`;
      setMsg({ type: 'ok', text: txt });
      notifySuccess('Audit log dibersihkan', txt);
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal membersihkan log.';
      setMsg({ type: 'err', text });
      notifyError('Gagal membersihkan log', text);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Pengaturan & Audit</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Kelola profil & logo yayasan, data master keuangan, akun 6 role, dan riwayat aktivitas.
        </p>
      </div>

      {!hideTabs && (
        <div className="inline-flex flex-wrap rounded-xl bg-slate-200/70 p-1">
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setTab('profil')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out ${
                tab === 'profil' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              Profil & Logo
            </button>
          )}
          {canManageUsers && (
            <>
              <button
                type="button"
                onClick={() => setTab('cetak')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out ${
                  tab === 'cetak' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600'
                }`}
              >
                Pengaturan Cetak
              </button>
              <button
                type="button"
                onClick={() => setTab('master')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out ${
                  tab === 'master' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600'
                }`}
              >
                Data Master
              </button>
              <button
                type="button"
                onClick={() => setTab('users')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out ${
                  tab === 'users' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600'
                }`}
              >
                Pengguna
              </button>
            </>
          )}
          {canViewAudit && (
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out ${
                tab === 'audit' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600'
              }`}
            >
              Audit Log
            </button>
          )}
          {isSuperAdmin && (
            <>
              <button
                type="button"
                onClick={() => setTab('migrasi')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out whitespace-nowrap ${
                  tab === 'migrasi' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600'
                }`}
              >
                Migrasi Data Lama
              </button>
              <button
                type="button"
                onClick={() => setTab('optimasi')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out whitespace-nowrap ${
                  tab === 'optimasi' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600'
                }`}
              >
                Optimasi & Arsip
              </button>
              <button
                type="button"
                onClick={() => setTab('kosongkan')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out whitespace-nowrap ${
                  tab === 'kosongkan' ? 'bg-white text-rose-700 shadow-sm' : 'text-slate-600 hover:text-rose-700'
                }`}
              >
                Kosongkan Tabel
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setTab('password')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out ${
              tab === 'password' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600'
            }`}
          >
            Ubah Password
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

      {tab === 'profil' && isSuperAdmin && (
        <form onSubmit={saveProfile} className="ks-card ks-page-enter max-w-2xl space-y-5 p-6">
          {/* Logo Yayasan Upload */}
          <div className="flex flex-wrap items-center gap-5 border-b border-slate-100 pb-5">
            <img
              src={resolveLogoUrl(profile.logo_url)}
              alt="Logo Yayasan"
              referrerPolicy="no-referrer"
              className="h-20 w-20 rounded-2xl border border-slate-200 bg-white object-contain p-1.5 shadow-sm"
            />
            <div className="space-y-2">
              <div className="text-sm font-semibold text-slate-900">Logo Yayasan / Sekolah</div>
              <p className="text-xs text-slate-500">
                Digunakan otomatis di header sidebar, favicon browser, halaman login, laporan A4, dan kwitansi thermal 80mm.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-600 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100">
                  <Upload className="h-3.5 w-3.5" />
                  Ganti Logo (PNG/JPG/WebP)
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleLogoUpload} className="hidden" />
                </label>
                <button
                  type="button"
                  onClick={() => setProfile((prev) => ({ ...prev, logo_url: DEFAULT_LOGO_URL }))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset Default
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Nama Aplikasi</label>
            <input
              required
              minLength={2}
              maxLength={50}
              value={profile.app_name || ''}
              onChange={(e) => setProfile({ ...profile, app_name: e.target.value })}
              placeholder="Contoh: KasSekolah"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            {!IS_PROD && (
              <p className="mt-1 text-[11px] text-slate-500">
                Ditampilkan di header sidebar, halaman login, dan judul tab browser.
              </p>
            )}
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Header Kop Yayasan</label>
            <input
              value={profile.header_kop}
              onChange={(e) => setProfile({ ...profile, header_kop: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Nama Sekolah / Satuan Pendidikan</label>
            <input
              required
              value={profile.nama_sekolah}
              onChange={(e) => setProfile({ ...profile, nama_sekolah: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Alamat Singkat</label>
              <input
                value={profile.alamat_singkat}
                onChange={(e) => setProfile({ ...profile, alamat_singkat: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Telepon</label>
              <input
                value={profile.telepon}
                onChange={(e) => setProfile({ ...profile, telepon: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Catatan Kaki Kwitansi 80mm</label>
            <input
              value={profile.footer_kwitansi}
              onChange={(e) => setProfile({ ...profile, footer_kwitansi: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="ks-btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold"
          >
            Simpan Profil & Logo
          </button>
        </form>
      )}

      {tab === 'cetak' && canManageUsers && (
        <form onSubmit={savePrintSettings} className="ks-page-enter space-y-5">
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Printer Thermal */}
            <div className="ks-card flex flex-col justify-between space-y-4 p-5">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                      <Printer className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Printer Thermal (Struk)</h2>
                      <p className="text-[11px] text-slate-500">Digunakan untuk kwitansi pembayaran & laporan struk.</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPrintForm((prev) => ({ ...prev, thermal: { ...DEFAULT_PRINT_SETTINGS.thermal } }))
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">Preset Ukuran Kertas</label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: '58 mm', paper: 58, content: 52 },
                      { label: '80 mm', paper: 80, content: 74 },
                    ].map((preset) => {
                      const active = printForm.thermal.paper_width_mm === preset.paper;
                      return (
                        <button
                          key={preset.paper}
                          type="button"
                          onClick={() =>
                            setPrintForm((prev) => ({
                              ...prev,
                              thermal: {
                                ...prev.thermal,
                                paper_width_mm: preset.paper,
                                content_width_mm: preset.content,
                              },
                            }))
                          }
                          className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                            active
                              ? 'border-teal-600 bg-teal-50 text-teal-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">Lebar Kertas (mm)</label>
                    <input
                      type="number"
                      min={40}
                      max={120}
                      step={1}
                      value={printForm.thermal.paper_width_mm}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          thermal: { ...prev.thermal, paper_width_mm: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">Lebar Konten (mm)</label>
                    <input
                      type="number"
                      min={36}
                      max={120}
                      step={1}
                      value={printForm.thermal.content_width_mm}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          thermal: { ...prev.thermal, content_width_mm: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">Ukuran Font (px)</label>
                    <input
                      type="number"
                      min={8}
                      max={18}
                      step={0.5}
                      value={printForm.thermal.font_size_px}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          thermal: { ...prev.thermal, font_size_px: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">Margin Halaman (mm)</label>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(
                      [
                        ['margin_top_mm', 'Atas'],
                        ['margin_right_mm', 'Kanan'],
                        ['margin_bottom_mm', 'Bawah'],
                        ['margin_left_mm', 'Kiri'],
                      ] as const
                    ).map(([field, label]) => (
                      <div key={field}>
                        <label className="mb-1 block text-[11px] text-slate-500">{label}</label>
                        <input
                          type="number"
                          min={0}
                          max={30}
                          step={0.5}
                          value={printForm.thermal[field]}
                          onChange={(e) =>
                            setPrintForm((prev) => ({
                              ...prev,
                              thermal: { ...prev.thermal, [field]: Number(e.target.value) },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-5 pt-1">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={printForm.thermal.show_logo}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          thermal: { ...prev.thermal, show_logo: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 accent-teal-600"
                    />
                    Tampilkan Logo Yayasan
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={printForm.thermal.show_footer}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          thermal: { ...prev.thermal, show_footer: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 accent-teal-600"
                    />
                    Tampilkan Catatan Kaki
                  </label>
                </div>
              </div>

              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
                Ringkasan: <strong className="text-slate-900">{printForm.thermal.paper_width_mm} mm</strong> (konten {Math.min(printForm.thermal.content_width_mm, printForm.thermal.paper_width_mm)} mm) · Margin {printForm.thermal.margin_top_mm}/{printForm.thermal.margin_right_mm}/{printForm.thermal.margin_bottom_mm}/{printForm.thermal.margin_left_mm} mm · Font {printForm.thermal.font_size_px} px
              </div>
            </div>

            {/* Printer A4 / Biasa */}
            <div className="ks-card flex flex-col justify-between space-y-4 p-5">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                      <Printer className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Printer A4 / Biasa</h2>
                      <p className="text-[11px] text-slate-500">Digunakan untuk laporan lengkap & cetak dokumen resmi.</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPrintForm((prev) => ({ ...prev, a4: { ...DEFAULT_PRINT_SETTINGS.a4 } }))
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">Ukuran Kertas</label>
                    <select
                      value={printForm.a4.paper_size}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          a4: { ...prev.a4, paper_size: e.target.value as PrintSettings['a4']['paper_size'] },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="A4">A4 (210 × 297 mm)</option>
                      <option value="F4">F4 / Folio (215 × 330 mm)</option>
                      <option value="Letter">Letter (216 × 279 mm)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">Orientasi</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ['portrait', 'Portrait'],
                          ['landscape', 'Landscape'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() =>
                            setPrintForm((prev) => ({
                              ...prev,
                              a4: { ...prev.a4, orientation: val },
                            }))
                          }
                          className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                            printForm.a4.orientation === val
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Ukuran Font Dasar (px)</label>
                  <input
                    type="number"
                    min={8}
                    max={18}
                    step={0.5}
                    value={printForm.a4.font_size_px}
                    onChange={(e) =>
                      setPrintForm((prev) => ({
                        ...prev,
                        a4: { ...prev.a4, font_size_px: Number(e.target.value) },
                      }))
                    }
                    className="w-32 rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">Margin Halaman (mm)</label>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(
                      [
                        ['margin_top_mm', 'Atas'],
                        ['margin_right_mm', 'Kanan'],
                        ['margin_bottom_mm', 'Bawah'],
                        ['margin_left_mm', 'Kiri'],
                      ] as const
                    ).map(([field, label]) => (
                      <div key={field}>
                        <label className="mb-1 block text-[11px] text-slate-500">{label}</label>
                        <input
                          type="number"
                          min={0}
                          max={40}
                          step={0.5}
                          value={printForm.a4[field]}
                          onChange={(e) =>
                            setPrintForm((prev) => ({
                              ...prev,
                              a4: { ...prev.a4, [field]: Number(e.target.value) },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-5 pt-1">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={printForm.a4.show_kop}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          a4: { ...prev.a4, show_kop: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                    />
                    Tampilkan Kop Sekolah
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={printForm.a4.show_logo}
                      disabled={!printForm.a4.show_kop}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          a4: { ...prev.a4, show_logo: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 accent-indigo-600 disabled:opacity-50"
                    />
                    Tampilkan Logo Yayasan
                  </label>
                </div>
              </div>

              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
                Ringkasan: <strong className="text-slate-900">{printForm.a4.paper_size} {printForm.a4.orientation === 'landscape' ? 'Landscape' : 'Portrait'}</strong> · Margin {printForm.a4.margin_top_mm}/{printForm.a4.margin_right_mm}/{printForm.a4.margin_bottom_mm}/{printForm.a4.margin_left_mm} mm · Font {printForm.a4.font_size_px} px
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="ks-btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold"
            >
              Simpan Pengaturan Cetak
            </button>
          </div>
        </form>
      )}

      {tab === 'master' && canManageUsers && (
        <div className="ks-page-enter space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['jenis_bayar', 'Jenis Bayar'],
                ['jenis_masuk', 'Jenis Masuk'],
                ['jenis_keluar', 'Jenis Keluar'],
                ['jenjang', 'Jenjang'],
                ['kelas', 'Kelas'],
                ['tahun_ajaran', 'Tahun Ajaran'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setMasterType(k);
                  setSelectedMasterIds([]);
                  resetMasterForm();
                }}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                  masterType === k
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {masterType === 'kelas' && (
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 px-4 py-2.5 text-xs text-indigo-900">
              Master <strong>Kelas</strong> berlaku lintas Tahun Ajaran (tidak terikat TA) dan dipakai otomatis sebagai <strong>dropdown Kelas Baru</strong> pada Mapping Kelas dan file Excel Mapping.
            </div>
          )}

          <form onSubmit={addMasterItem} className="ks-card grid gap-3 p-4 md:grid-cols-12 md:items-end">
            {masterType !== 'kelas' ? (
              <div className="md:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Kode</label>
                <input
                  required
                  disabled={Boolean(editingMasterId)}
                  value={editingMasterId || mId}
                  onChange={(e) => setMId(e.target.value.toUpperCase())}
                  placeholder="EX"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
            ) : (
              <div className="md:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Kode (Opsional)</label>
                <input
                  disabled={Boolean(editingMasterId)}
                  value={editingMasterId || mId}
                  onChange={(e) => setMId(e.target.value.toUpperCase())}
                  placeholder="Otomatis"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
            )}
            <div className="md:col-span-4">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                {masterType === 'tahun_ajaran' ? 'Label Tahun Ajaran' : masterType === 'kelas' ? 'Nama Kelas' : 'Nama'}
              </label>
              <input
                required
                value={mNama}
                onChange={(e) => setMNama(e.target.value)}
                placeholder={masterType === 'kelas' ? 'Contoh: 10 BDR 1 atau 7 A' : ''}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            {masterType === 'kelas' && (
              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Jenjang (Opsional)</label>
                <select
                  value={mKelasJenjang}
                  onChange={(e) => setMKelasJenjang(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Umum / Tanpa Jenjang</option>
                  {master.jenjang.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.id} — {j.nama}{j.is_active === false ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {masterType === 'tahun_ajaran' && (
              <div className="md:col-span-4 flex items-center pb-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={mTaActive}
                    onChange={(e) => setMTaActive(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  Jadikan Tahun Ajaran Aktif (default transaksi)
                </label>
              </div>
            )}
            {masterType !== 'jenjang' && masterType !== 'kelas' && masterType !== 'tahun_ajaran' && (
              <>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Default (Rp)</label>
                  <input type="number" min={0} value={mNom} onChange={(e) => setMNom(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums" />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Keterangan</label>
                  <input value={mKet} onChange={(e) => setMKet(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                </div>
              </>
            )}
            <div className="flex gap-2 md:col-span-2">
              {editingMasterId && (
                <button
                  type="button"
                  onClick={resetMasterForm}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Batal
                </button>
              )}
              <button type="submit" className="ks-btn-primary inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold">
                <Plus className="h-3.5 w-3.5" />
                {editingMasterId ? 'Update' : 'Simpan'}
              </button>
            </div>
          </form>

          {selectedMasterIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5">
              <div className="text-xs font-semibold text-indigo-950">
                {selectedMasterIds.length} data master dipilih
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(masterType === 'jenjang' || masterType === 'kelas') && (
                  <>
                    <button
                      type="button"
                      onClick={() => void batchToggleMaster(true)}
                      className="rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-100"
                    >
                      Aktifkan
                    </button>
                    <button
                      type="button"
                      onClick={() => void batchToggleMaster(false)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
                    >
                      Nonaktifkan
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedMasterIds([])}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                >
                  Batal Pilih
                </button>
                <button
                  type="button"
                  onClick={() => void batchDeleteMaster()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Hapus Terpilih
                </button>
              </div>
            </div>
          )}

          {(() => {
            const masterRows = master[masterType] || [];
            const selectableIds = masterRows
              .filter((row) => !isMasterProtected(row as { id: string; is_active?: boolean }))
              .map((row) => row.id);
            const allSelected =
              selectableIds.length > 0 && selectableIds.every((id) => selectedMasterIds.includes(id));

            return (
              <div className="ks-card overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                    <tr>
                      <th className="w-10 px-4 py-2.5">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          disabled={selectableIds.length === 0}
                          onChange={() =>
                            setSelectedMasterIds(allSelected ? [] : selectableIds)
                          }
                          aria-label="Pilih semua data master"
                          className="h-4 w-4 rounded border-slate-300 accent-indigo-600 disabled:opacity-40"
                        />
                      </th>
                      <th className="px-4 py-2.5">Kode</th>
                      <th className="px-4 py-2.5">{masterType === 'kelas' ? 'Nama Kelas' : 'Nama'}</th>
                      <th className="px-4 py-2.5">{masterType === 'kelas' ? 'Jenjang / Status' : 'Info'}</th>
                      <th className="px-4 py-2.5 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {masterRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          Belum ada data {masterType === 'kelas' ? 'kelas' : 'master'}. Tambahkan menggunakan form di atas.
                        </td>
                      </tr>
                    ) : (
                      masterRows.map((item) => {
                        const isJenjang = masterType === 'jenjang';
                        const isKelas = masterType === 'kelas';
                        const isProtected = isMasterProtected(item as { id: string; is_active?: boolean });
                        const isChecked = selectedMasterIds.includes(item.id);
                        const jenjangActive = isJenjang && (!('is_active' in item) || item.is_active !== false);
                        const kelasActive = isKelas && (!('is_active' in item) || item.is_active !== false);
                        const jenjangLabel =
                          isKelas && 'id_jenjang' in item && item.id_jenjang
                            ? master.jenjang.find((j) => j.id === item.id_jenjang)?.nama || item.id_jenjang
                            : '';
                        return (
                          <tr
                            key={item.id}
                            className={`transition-colors hover:bg-indigo-50/30 ${
                              isChecked
                                ? 'bg-indigo-50/40'
                                : (isJenjang && !jenjangActive) || (isKelas && !kelasActive)
                                  ? 'bg-slate-50/60 text-slate-400'
                                  : ''
                            }`}
                          >
                            <td className="px-4 py-2.5">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={isProtected}
                                title={isProtected ? 'Data sistem ini dilindungi dari hapus massal' : undefined}
                                onChange={() =>
                                  setSelectedMasterIds((prev) =>
                                    prev.includes(item.id)
                                      ? prev.filter((x) => x !== item.id)
                                      : [...prev, item.id]
                                  )
                                }
                                aria-label={`Pilih ${item.id}`}
                                className="h-4 w-4 rounded border-slate-300 accent-indigo-600 disabled:opacity-40"
                              />
                            </td>
                            <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">{item.id}</td>
                            <td
                              className={`px-4 py-2.5 font-medium ${
                                (isJenjang && !jenjangActive) || (isKelas && !kelasActive) ? 'text-slate-400 line-through' : 'text-slate-900'
                              }`}
                            >
                              {'nama' in item ? item.nama : item.label}
                            </td>
                            <td className="px-4 py-2.5 text-slate-500">
                              {isJenjang ? (
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={jenjangActive}
                                  onClick={() => void toggleJenjang(item.id, jenjangActive)}
                                  className="inline-flex items-center gap-2 rounded-lg py-0.5 text-xs font-medium transition-colors"
                                >
                                  <span
                                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ease-in-out ${
                                      jenjangActive ? 'bg-teal-600' : 'bg-slate-300'
                                    }`}
                                  >
                                    <span
                                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-200 ease-in-out ${
                                        jenjangActive ? 'translate-x-4.5' : 'translate-x-0.5'
                                      } mt-0.5`}
                                    />
                                  </span>
                                  <span className={jenjangActive ? 'text-teal-700 font-semibold' : 'text-slate-500'}>
                                    {jenjangActive ? 'Aktif' : 'Nonaktif'}
                                  </span>
                                </button>
                              ) : isKelas ? (
                                <div className="flex flex-wrap items-center gap-3">
                                  {jenjangLabel && (
                                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                      {jenjangLabel}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={kelasActive}
                                    onClick={() => void toggleKelas(item.id, kelasActive)}
                                    className="inline-flex items-center gap-1.5 rounded-lg py-0.5 text-xs font-medium transition-colors"
                                  >
                                    <span
                                      className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ease-in-out ${
                                        kelasActive ? 'bg-teal-600' : 'bg-slate-300'
                                      }`}
                                    >
                                      <span
                                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-200 ease-in-out ${
                                          kelasActive ? 'translate-x-4.5' : 'translate-x-0.5'
                                        } mt-0.5`}
                                      />
                                    </span>
                                    <span className={kelasActive ? 'text-teal-700 font-semibold' : 'text-slate-500'}>
                                      {kelasActive ? 'Aktif' : 'Nonaktif'}
                                    </span>
                                  </button>
                                </div>
                              ) : masterType === 'tahun_ajaran' && 'is_active' in item ? (
                                item.is_active ? (
                                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800">
                                    <span className="h-1.5 w-1.5 rounded-full bg-teal-600" />
                                    Aktif (Default Transaksi)
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => void activateTahunAjaran(item.id)}
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-800"
                                  >
                                    Jadikan Aktif
                                  </button>
                                )
                              ) : 'nominal_default' in item ? (
                                `${formatRupiah(item.nominal_default)}${item.ket ? ` · ${item.ket}` : ''}`
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => startEditMaster(item)}
                                title="Edit data master"
                                aria-label="Edit data master"
                                className="mr-1.5 rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 shadow-xs transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              {!isProtected && (
                                <button
                                  type="button"
                                  onClick={() => void deleteMasterItem(item.id)}
                                  title="Hapus data master"
                                  aria-label="Hapus data master"
                                  className="rounded-lg border border-rose-200 bg-rose-50/70 p-1.5 text-rose-600 shadow-xs transition-colors hover:border-rose-300 hover:bg-rose-100 hover:text-rose-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>
      )}

      {tab === 'users' && canManageUsers && (
        <div className="ks-page-enter space-y-4">
          <form onSubmit={addUser} className="ks-card grid gap-3 p-4 md:grid-cols-12 md:items-end">
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Username</label>
              <input required value={uForm.username} onChange={(e) => setUForm({ ...uForm, username: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            </div>
            <div className="md:col-span-3">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Nama Lengkap</label>
              <input required value={uForm.nama_lengkap} onChange={(e) => setUForm({ ...uForm, nama_lengkap: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Role</label>
              <select value={uForm.role} onChange={(e) => setUForm({ ...uForm, role: e.target.value as UserRole })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs">
                {(Object.keys(ROLE_LABELS) as UserRole[])
                  .filter((r) => isSuperAdmin || r !== 'superadmin')
                  .map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">{uForm.role === 'siswa' ? 'NIS Siswa' : 'Password'}</label>
              {uForm.role === 'siswa' ? (
                <input required value={uForm.nis_link} onChange={(e) => setUForm({ ...uForm, nis_link: e.target.value })} placeholder="262707101" className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs" />
              ) : (
                <input type="password" required minLength={6} value={uForm.password} onChange={(e) => setUForm({ ...uForm, password: e.target.value })} placeholder="Min 6 kar." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              )}
            </div>
            {uForm.role === 'siswa' && (
              <div className="md:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Password</label>
                <input type="password" required minLength={6} value={uForm.password} onChange={(e) => setUForm({ ...uForm, password: e.target.value })} placeholder="Min 6 kar." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
            )}
            <div className="md:col-span-1">
              <button type="submit" className="ks-btn-primary inline-flex w-full items-center justify-center rounded-lg px-3 py-2 text-xs font-semibold">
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
      )}

      {tab === 'audit' && canViewAudit && (
        <div className="ks-page-enter space-y-3">
          {isSuperAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
              <div className="text-slate-600">
                Log audit bersifat <strong className="text-slate-900">sementara (retensi)</strong> agar ukuran database tetap ringan. Data transaksi keuangan tetap tersimpan permanen.
              </div>
              <div className="flex items-center gap-2 shrink-0">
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
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 whitespace-nowrap"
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
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-500">Belum ada aktivitas tercatat.</td>
                    </tr>
                  ) : (
                    logsPager.paginatedItems.map((l) => (
                      <tr key={l.id} className="hover:bg-indigo-50/30">
                        <td className="whitespace-nowrap px-4 py-2 tabular-nums text-slate-500">{formatWaktu(l.created_at)}</td>
                        <td className="whitespace-nowrap px-4 py-2">
                          <span className="font-medium text-slate-900">{l.nama_user}</span>
                          <span className="text-slate-400"> · {ROLE_LABELS[l.role]}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 font-mono font-semibold text-indigo-700">{l.aksi}</td>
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
      )}

      {tab === 'migrasi' && isSuperAdmin && (
        <LegacyMigrationPanel
          jenjangList={master.jenjang}
          onImported={onMasterUpdated}
          onImportingChange={onMigratingChange}
        />
      )}

      {tab === 'optimasi' && isSuperAdmin && (
        <DbOptimizeArchivePanel onChanged={onMasterUpdated} />
      )}

      {tab === 'kosongkan' && isSuperAdmin && (
        <TruncateTablesPanel onTruncated={onMasterUpdated} />
      )}

      {tab === 'password' && (
        <form onSubmit={changePassword} className="ks-card ks-page-enter max-w-md space-y-4 p-6">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Password Lama</label>
            <input type="password" required value={oldPass} onChange={(e) => setOldPass(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Password Baru (min. 6 karakter)</label>
            <input type="password" required minLength={6} value={newPass} onChange={(e) => setNewPass(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="ks-btn-primary rounded-xl px-4 py-2 text-xs font-semibold">
            Simpan Password Baru
          </button>
        </form>
      )}
    </div>
  );
}
