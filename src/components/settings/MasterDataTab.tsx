import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { confirmDialog, notifyError, notifySuccess } from '../../lib/alerts';
import { apiFetch, formatRupiah } from '../../lib/api';
import { DEFAULT_KODE_SEKOLAH, normalizeKodeSekolah, sortKelasItems } from '../../lib/siswaStatus';
import type { MasterData } from '../../types';

type MasterType =
  | 'jenis_bayar'
  | 'jenis_masuk'
  | 'jenis_keluar'
  | 'jenjang'
  | 'kelas'
  | 'tahun_ajaran';

const MASTER_TYPE_LABELS: Record<MasterType, string> = {
  jenis_bayar: 'Jenis Bayar',
  jenis_masuk: 'Jenis Masuk',
  jenis_keluar: 'Jenis Keluar',
  jenjang: 'Jenjang',
  kelas: 'Kelas',
  tahun_ajaran: 'Tahun Ajaran',
};

interface MasterDataTabProps {
  master: MasterData;
  onMsg: (msg: { type: 'ok' | 'err'; text: string } | null) => void;
  onMasterUpdated: () => void;
}

export function MasterDataTab({ master, onMsg, onMasterUpdated }: MasterDataTabProps) {
  const [masterType, setMasterType] = useState<MasterType>('jenis_bayar');

  // Create modal state (for ALL master types)
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [mId, setMId] = useState('');
  const [mNama, setMNama] = useState('');
  const [mNom, setMNom] = useState('0');
  const [mKet, setMKet] = useState('');
  const [mKelasJenjang, setMKelasJenjang] = useState('');
  const [mJenjangKode, setMJenjangKode] = useState(DEFAULT_KODE_SEKOLAH);
  const [mTaActive, setMTaActive] = useState(true);
  const [creating, setCreating] = useState(false);
  const [cError, setCError] = useState<string | null>(null);

  // Edit modal state (for ALL master types)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [eNama, setENama] = useState('');
  const [eNom, setENom] = useState('0');
  const [eKet, setEKet] = useState('');
  const [eKelasJenjang, setEKelasJenjang] = useState('');
  const [eJenjangKode, setEJenjangKode] = useState(DEFAULT_KODE_SEKOLAH);
  const [eActive, setEActive] = useState(true);
  const [eSaving, setESaving] = useState(false);
  const [eError, setEError] = useState<string | null>(null);

  const [selectedMasterIds, setSelectedMasterIds] = useState<string[]>([]);

  const resetCreateForm = () => {
    setMId('');
    setMNama('');
    setMNom('0');
    setMKet('');
    setMKelasJenjang('');
    setMJenjangKode(DEFAULT_KODE_SEKOLAH);
    setMTaActive(true);
    setCError(null);
  };

  const openCreateModal = () => {
    resetCreateForm();
    setCreateModalOpen(true);
  };

  const closeCreateModal = () => {
    setCreateModalOpen(false);
    resetCreateForm();
    setCreating(false);
  };

  const closeEditModal = () => {
    setEditingId(null);
    setENama('');
    setENom('0');
    setEKet('');
    setEKelasJenjang('');
    setEJenjangKode(DEFAULT_KODE_SEKOLAH);
    setEActive(true);
    setEError(null);
    setESaving(false);
  };

  useEffect(() => {
    if (!createModalOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !creating) closeCreateModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createModalOpen, creating]);

  useEffect(() => {
    if (!editingId) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !eSaving) closeEditModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingId, eSaving]);

  const isMasterProtected = (item: { id: string; is_active?: boolean }) =>
    (masterType === 'jenis_bayar' && item.id === 'SPP') ||
    (masterType === 'tahun_ajaran' && Boolean(item.is_active));

  const openEditModal = (item: MasterData[MasterType][number]) => {
    setEditingId(item.id);
    setENama('nama' in item ? item.nama : item.label);
    setENom('nominal_default' in item ? String(item.nominal_default ?? 0) : '0');
    setEKet('ket' in item ? item.ket || '' : '');
    setEKelasJenjang('id_jenjang' in item ? item.id_jenjang || '' : '');
    setEJenjangKode(
      'kode_sekolah' in item && typeof item.kode_sekolah === 'string' && item.kode_sekolah.trim()
        ? item.kode_sekolah.trim()
        : DEFAULT_KODE_SEKOLAH
    );
    setEActive('is_active' in item ? item.is_active !== false : true);
    setEError(null);
  };

  const addMasterItem = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCError(null);
    onMsg(null);
    setCreating(true);
    const idToSend = mId.trim();
    try {
      const body =
        masterType === 'jenjang'
          ? {
              id: idToSend,
              nama: mNama.trim(),
              kode_sekolah: normalizeKodeSekolah(mJenjangKode),
            }
          : masterType === 'kelas'
            ? {
                ...(idToSend ? { id: idToSend } : {}),
                nama: mNama.trim(),
                id_jenjang: mKelasJenjang,
              }
            : masterType === 'tahun_ajaran'
              ? { id: idToSend, label: mNama.trim(), is_active: mTaActive }
              : {
                  id: idToSend,
                  nama: mNama.trim(),
                  nominal_default: Number(mNom) || 0,
                  ket: mKet.trim(),
                };
      await apiFetch(`/api/master/${masterType}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      closeCreateModal();
      const txt =
        masterType === 'kelas' ? 'Data kelas berhasil disimpan.' : 'Data master berhasil disimpan.';
      onMsg({ type: 'ok', text: txt });
      onMasterUpdated();
      notifySuccess('Data master disimpan');
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan data master.';
      setCError(text);
      onMsg({ type: 'err', text });
      notifyError('Gagal menyimpan data master', text);
    } finally {
      setCreating(false);
    }
  };

  const saveEditItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingId || eSaving) return;
    setEError(null);
    onMsg(null);
    setESaving(true);
    try {
      const body =
        masterType === 'jenjang'
          ? {
              id: editingId,
              nama: eNama.trim(),
              kode_sekolah: normalizeKodeSekolah(eJenjangKode),
              is_active: eActive,
            }
          : masterType === 'kelas'
            ? {
                id: editingId,
                nama: eNama.trim(),
                id_jenjang: eKelasJenjang,
                is_active: eActive,
              }
            : masterType === 'tahun_ajaran'
              ? { id: editingId, label: eNama.trim(), is_active: eActive }
              : {
                  id: editingId,
                  nama: eNama.trim(),
                  nominal_default: Number(eNom) || 0,
                  ket: eKet.trim(),
                };
      await apiFetch(`/api/master/${masterType}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      closeEditModal();
      const txt = `Perubahan ${MASTER_TYPE_LABELS[masterType]} berhasil disimpan.`;
      onMsg({ type: 'ok', text: txt });
      onMasterUpdated();
      notifySuccess('Data master diperbarui');
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan perubahan data master.';
      setEError(text);
      onMsg({ type: 'err', text });
      notifyError('Gagal memperbarui data master', text);
    } finally {
      setESaving(false);
    }
  };

  const toggleStatus = async (kind: 'jenjang' | 'kelas', id: string, currentActive: boolean) => {
    onMsg(null);
    try {
      const updated = await apiFetch<{ id: string; nama: string; is_active: boolean }>(
        `/api/master/${kind}/${encodeURIComponent(id)}/toggle`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_active: !currentActive }),
        }
      );
      const label =
        kind === 'jenjang' ? `Jenjang ${updated.id} (${updated.nama})` : `Kelas ${updated.nama}`;
      const txt = `${label} kini ${updated.is_active ? 'Aktif' : 'Nonaktif'}.`;
      onMsg({ type: 'ok', text: txt });
      notifySuccess(`Status ${kind} diperbarui`, txt);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : `Gagal mengubah status ${kind}.`;
      onMsg({ type: 'err', text });
      notifyError(`Gagal mengubah status ${kind}`, text);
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
      if (editingId === id) closeEditModal();
      notifySuccess('Data master dihapus', id);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menghapus.';
      onMsg({ type: 'err', text });
      notifyError('Gagal menghapus', text);
    }
  };

  const batchDeleteMaster = async () => {
    if (selectedMasterIds.length === 0) return;
    const ok = await confirmDialog({
      title: `Hapus ${selectedMasterIds.length} Data Master Terpilih?`,
      text: 'Item yang dipilih akan dihapus sekaligus. Kode SPP & Tahun Ajaran aktif tetap dilindungi.',
      confirmText: 'Ya, Hapus Semua',
      danger: true,
    });
    if (!ok) return;
    onMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; deleted: number; skipped: number }>(
        `/api/master/${masterType}/batch-delete`,
        {
          method: 'POST',
          body: JSON.stringify({ ids: selectedMasterIds }),
        }
      );
      if (editingId && selectedMasterIds.includes(editingId)) closeEditModal();
      setSelectedMasterIds([]);
      const txt = `${res.deleted} data master dihapus${res.skipped > 0 ? ` (${res.skipped} dilewati karena dilindungi)` : ''}.`;
      onMsg({ type: 'ok', text: txt });
      notifySuccess('Hapus massal selesai', txt);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menghapus massal data master.';
      onMsg({ type: 'err', text });
      notifyError('Gagal hapus massal', text);
    }
  };

  const batchToggleMaster = async (isActive: boolean) => {
    if (selectedMasterIds.length === 0 || (masterType !== 'jenjang' && masterType !== 'kelas')) return;
    onMsg(null);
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
      onMsg({ type: 'ok', text: txt });
      notifySuccess('Status massal diperbarui', txt);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengubah status massal.';
      onMsg({ type: 'err', text });
      notifyError('Gagal mengubah status massal', text);
    }
  };

  const activateTahunAjaran = async (id: string) => {
    onMsg(null);
    try {
      const updated = await apiFetch<{ id: string; label: string }>(
        `/api/master/tahun_ajaran/${encodeURIComponent(id)}/activate`,
        { method: 'PATCH' }
      );
      const txt = `Tahun ajaran ${updated.label} (${updated.id}) kini aktif sebagai default transaksi.`;
      onMsg({ type: 'ok', text: txt });
      notifySuccess('Tahun ajaran aktif diubah', `${updated.label} (${updated.id})`);
      onMasterUpdated();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengaktifkan tahun ajaran.';
      onMsg({ type: 'err', text });
      notifyError('Gagal mengaktifkan tahun ajaran', text);
    }
  };

  const cmpText = (a: string, b: string) =>
    a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
  const rawRows = master[masterType] || [];
  const masterRows =
    masterType === 'kelas'
      ? (sortKelasItems(rawRows as MasterData['kelas']) as MasterData[MasterType])
      : masterType === 'tahun_ajaran'
        ? ([...rawRows].sort((a, b) => {
            const c = cmpText(a.id, b.id);
            if (c !== 0) return c;
            const la = 'label' in a ? a.label : '';
            const lb = 'label' in b ? b.label : '';
            return cmpText(la, lb);
          }) as MasterData[MasterType])
        : masterType === 'jenis_bayar' ||
            masterType === 'jenis_masuk' ||
            masterType === 'jenis_keluar'
          ? ([...rawRows].sort((a, b) => {
              const na = 'nama' in a ? a.nama : '';
              const nb = 'nama' in b ? b.nama : '';
              return cmpText(na, nb) || cmpText(a.id, b.id);
            }) as MasterData[MasterType])
          : ([...rawRows].sort((a, b) => cmpText(a.id, b.id)) as MasterData[MasterType]);
  const selectableIds = masterRows
    .filter((row) => !isMasterProtected(row as { id: string; is_active?: boolean }))
    .map((row) => row.id);
  const allSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedMasterIds.includes(id));

  const editingRow = editingId ? masterRows.find((r) => r.id === editingId) : undefined;
  const editingIsProtectedTa =
    masterType === 'tahun_ajaran' && Boolean(editingRow && 'is_active' in editingRow && editingRow.is_active);
  const isFinanceType =
    masterType === 'jenis_bayar' || masterType === 'jenis_masuk' || masterType === 'jenis_keluar';

  return (
    <div className="ks-page-enter space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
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
                closeCreateModal();
                closeEditModal();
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

        <button
          type="button"
          onClick={openCreateModal}
          className="ks-btn-primary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-semibold shadow-sm"
        >
          <Plus className="h-3.5 w-3.5" />
          Tambah {MASTER_TYPE_LABELS[masterType]}
        </button>
      </div>

      {masterType === 'kelas' && (
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 px-4 py-2.5 text-xs text-indigo-900">
          Master <strong>Kelas</strong> terisi otomatis dari migrasi <strong>siswa</strong> &amp;{' '}
          <strong>kelas_siswa</strong>, berlaku lintas Tahun Ajaran, dan dipakai sebagai{' '}
          <strong>dropdown Kelas Baru</strong> pada Mapping Kelas dan file Excel Mapping.
        </div>
      )}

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

      <div className="ks-card overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
            <tr>
              <th className="w-10 px-4 py-2.5">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={selectableIds.length === 0}
                  onChange={() => setSelectedMasterIds(allSelected ? [] : selectableIds)}
                  aria-label="Pilih semua data master"
                  className="h-4 w-4 rounded border-slate-300 accent-indigo-600 disabled:opacity-40"
                />
              </th>
              <th className="px-4 py-2.5">Kode</th>
              <th className="px-4 py-2.5">{masterType === 'kelas' ? 'Nama Kelas' : 'Nama'}</th>
              <th className="px-4 py-2.5">
                {masterType === 'kelas' ? 'Jenjang / Status' : 'Info'}
              </th>
              <th className="px-4 py-2.5 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {masterRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  Belum ada data {MASTER_TYPE_LABELS[masterType].toLowerCase()}. Klik tombol{' '}
                  <strong>Tambah {MASTER_TYPE_LABELS[masterType]}</strong> untuk menambahkan.
                </td>
              </tr>
            ) : (
              masterRows.map((item) => {
                const isJenjang = masterType === 'jenjang';
                const isKelas = masterType === 'kelas';
                const isProtected = isMasterProtected(item as { id: string; is_active?: boolean });
                const isChecked = selectedMasterIds.includes(item.id);
                const rowActive = !('is_active' in item) || item.is_active !== false;
                const jenjangLabel =
                  isKelas && 'id_jenjang' in item && typeof item.id_jenjang === 'string' && item.id_jenjang
                    ? master.jenjang.find((j) => j.id === item.id_jenjang)?.nama || item.id_jenjang
                    : '';
                return (
                  <tr
                    key={item.id}
                    className={`transition-colors hover:bg-indigo-50/30 ${
                      isChecked
                        ? 'bg-indigo-50/40'
                        : (isJenjang || isKelas) && !rowActive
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
                        (isJenjang || isKelas) && !rowActive
                          ? 'text-slate-400 line-through'
                          : 'text-slate-900'
                      }`}
                    >
                      {'nama' in item ? item.nama : item.label}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500">
                      {isJenjang || isKelas ? (
                        <div className="flex flex-wrap items-center gap-3">
                          {isJenjang && (
                            <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-800">
                              Kode: {normalizeKodeSekolah('kode_sekolah' in item ? (item.kode_sekolah as string | undefined) : undefined)}
                            </span>
                          )}
                          {isKelas && jenjangLabel && (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                              {jenjangLabel}
                            </span>
                          )}
                          <button
                            type="button"
                            role="switch"
                            aria-checked={rowActive}
                            onClick={() => void toggleStatus(isJenjang ? 'jenjang' : 'kelas', item.id, rowActive)}
                            className="inline-flex items-center gap-1.5 rounded-lg py-0.5 text-xs font-medium transition-colors"
                          >
                            <span
                              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ease-in-out ${
                                rowActive ? 'bg-teal-600' : 'bg-slate-300'
                              }`}
                            >
                              <span
                                className={`pointer-events-none mt-0.5 inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-200 ease-in-out ${
                                  rowActive ? 'translate-x-4.5' : 'translate-x-0.5'
                                }`}
                              />
                            </span>
                            <span className={rowActive ? 'font-semibold text-teal-700' : 'text-slate-500'}>
                              {rowActive ? 'Aktif' : 'Nonaktif'}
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
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        title="Edit data master"
                        aria-label="Edit data master"
                        className="mr-1.5 rounded-lg border border-indigo-400 bg-indigo-50 p-1.5 text-indigo-700 shadow-xs transition-colors hover:border-indigo-500 hover:bg-indigo-100 hover:text-indigo-900"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {!isProtected && (
                        <button
                          type="button"
                          onClick={() => void deleteMasterItem(item.id)}
                          title="Hapus data master"
                          aria-label="Hapus data master"
                          className="rounded-lg border border-rose-400 bg-rose-50 p-1.5 text-rose-700 shadow-xs transition-colors hover:border-rose-500 hover:bg-rose-100 hover:text-rose-800"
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

      {createModalOpen &&
        createPortal(
          <div
            className="no-print ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
            onClick={(e) => {
              if (e.target === e.currentTarget && !creating) closeCreateModal();
            }}
          >
            <form
              onSubmit={addMasterItem}
              className="ks-modal-enter my-auto w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              <div
                data-ks-brand="true"
                className="ks-modal-header flex items-center justify-between px-5 py-3.5"
              >
                <div>
                  <h3 className="ks-modal-header-title text-sm font-semibold">
                    Tambah {MASTER_TYPE_LABELS[masterType]} Baru
                  </h3>
                  <p className="ks-modal-header-subtitle text-xs">
                    Lengkapi informasi {MASTER_TYPE_LABELS[masterType].toLowerCase()} di bawah ini.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={creating}
                  onClick={closeCreateModal}
                  className="ks-modal-header-btn rounded-lg p-1.5 disabled:opacity-50"
                  aria-label="Tutup"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3.5 px-5 py-4">
                {cError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {cError}
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    {masterType === 'kelas' ? 'Kode (Opsional)' : 'Kode'}
                  </label>
                  <input
                    required={masterType !== 'kelas'}
                    autoFocus={masterType !== 'kelas'}
                    value={mId}
                    onChange={(e) => setMId(e.target.value.toUpperCase())}
                    placeholder={
                      masterType === 'kelas'
                        ? 'Otomatis jika dikosongkan'
                        : masterType === 'tahun_ajaran'
                          ? 'Contoh: TH2627'
                          : masterType === 'jenjang'
                            ? 'Contoh: J02'
                            : 'Contoh: EX'
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    {masterType === 'tahun_ajaran'
                      ? 'Label Tahun Ajaran'
                      : masterType === 'kelas'
                        ? 'Nama Kelas'
                        : 'Nama'}
                  </label>
                  <input
                    required
                    autoFocus={masterType === 'kelas'}
                    value={mNama}
                    onChange={(e) => setMNama(e.target.value)}
                    placeholder={
                      masterType === 'kelas'
                        ? 'Contoh: 10 BDR 1 atau 7 A'
                        : masterType === 'tahun_ajaran'
                          ? 'Contoh: 2026/2027'
                          : ''
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                {masterType === 'jenjang' && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Kode Sekolah (Format NIS)
                    </label>
                    <input
                      maxLength={12}
                      value={mJenjangKode}
                      onChange={(e) => setMJenjangKode(e.target.value.replace(/[^a-zA-Z0-9]/g, ''))}
                      placeholder="0000"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Contoh NIS:{' '}
                      <span className="font-mono font-semibold text-slate-700">
                        2627{normalizeKodeSekolah(mJenjangKode)}7001
                      </span>
                      . Jenjang dengan kode sama akan melanjutkan nomor urut NIS.
                    </p>
                  </div>
                )}

                {masterType === 'kelas' && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Jenjang (Opsional)
                    </label>
                    <select
                      value={mKelasJenjang}
                      onChange={(e) => setMKelasJenjang(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    >
                      <option value="">Umum / Tanpa Jenjang</option>
                      {master.jenjang.map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.id} — {j.nama}
                          {j.is_active === false ? ' (Nonaktif)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {masterType === 'tahun_ajaran' && (
                  <div className="pt-1">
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

                {isFinanceType && (
                  <>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Default (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={mNom}
                        onChange={(e) => setMNom(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Keterangan
                      </label>
                      <textarea
                        rows={2}
                        value={mKet}
                        onChange={(e) => setMKet(e.target.value)}
                        className="min-h-[64px] w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5">
                <button
                  type="button"
                  disabled={creating}
                  onClick={closeCreateModal}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-100 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="ks-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creating ? 'Menyimpan...' : 'Simpan Data'}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {editingId &&
        createPortal(
          <div
            className="no-print ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
            onClick={(e) => {
              if (e.target === e.currentTarget && !eSaving) closeEditModal();
            }}
          >
            <form
              onSubmit={saveEditItem}
              className="ks-modal-enter my-auto w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              <div
                data-ks-brand="true"
                className="ks-modal-header flex items-center justify-between px-5 py-3.5"
              >
                <div>
                  <h3 className="ks-modal-header-title text-sm font-semibold">
                    Edit {MASTER_TYPE_LABELS[masterType]}
                  </h3>
                  <p className="ks-modal-header-subtitle font-mono text-xs">{editingId}</p>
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
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Kode</label>
                  <input
                    disabled
                    value={editingId}
                    className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 font-mono text-xs text-slate-600"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    {masterType === 'tahun_ajaran'
                      ? 'Label Tahun Ajaran'
                      : masterType === 'kelas'
                        ? 'Nama Kelas'
                        : 'Nama'}
                  </label>
                  <input
                    required
                    autoFocus
                    value={eNama}
                    onChange={(e) => setENama(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                {masterType === 'jenjang' && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Kode Sekolah (Format NIS)
                    </label>
                    <input
                      maxLength={12}
                      value={eJenjangKode}
                      onChange={(e) => setEJenjangKode(e.target.value.replace(/[^a-zA-Z0-9]/g, ''))}
                      placeholder="0000"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Contoh NIS:{' '}
                      <span className="font-mono font-semibold text-slate-700">
                        2627{normalizeKodeSekolah(eJenjangKode)}7001
                      </span>
                      . Jenjang dengan kode sama akan melanjutkan nomor urut NIS.
                    </p>
                  </div>
                )}

                {masterType === 'kelas' && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Jenjang (Opsional)
                    </label>
                    <select
                      value={eKelasJenjang}
                      onChange={(e) => setEKelasJenjang(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    >
                      <option value="">Umum / Tanpa Jenjang</option>
                      {master.jenjang.map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.id} — {j.nama}
                          {j.is_active === false ? ' (Nonaktif)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {isFinanceType && (
                  <>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Default (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={eNom}
                        onChange={(e) => setENom(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Keterangan
                      </label>
                      <textarea
                        rows={2}
                        value={eKet}
                        onChange={(e) => setEKet(e.target.value)}
                        className="min-h-[64px] w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                    </div>
                  </>
                )}

                {(masterType === 'jenjang' || masterType === 'kelas') && (
                  <div className="pt-1">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={eActive}
                        onChange={(e) => setEActive(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                      />
                      Status Aktif
                    </label>
                  </div>
                )}

                {masterType === 'tahun_ajaran' && (
                  <div className="pt-1">
                    <label
                      className={`inline-flex items-center gap-2 text-xs ${
                        editingIsProtectedTa ? 'cursor-not-allowed text-slate-400' : 'cursor-pointer text-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={eActive}
                        disabled={editingIsProtectedTa}
                        onChange={(e) => setEActive(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500 disabled:opacity-50"
                      />
                      Jadikan Tahun Ajaran Aktif (default transaksi)
                    </label>
                    {editingIsProtectedTa && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Untuk menonaktifkan TA ini, aktifkan Tahun Ajaran lain terlebih dahulu.
                      </p>
                    )}
                  </div>
                )}

                {masterType === 'jenis_bayar' && editingId === 'SPP' && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                    Kode <strong>SPP</strong> adalah pos utama pembayaran bulanan dan tidak dapat dihapus.
                  </p>
                )}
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

