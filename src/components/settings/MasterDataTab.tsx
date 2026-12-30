import { useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { confirmDialog, notifyError, notifySuccess } from '../../lib/alerts';
import { apiFetch, formatRupiah } from '../../lib/api';
import type { MasterData } from '../../types';

type MasterType =
  | 'jenis_bayar'
  | 'jenis_masuk'
  | 'jenis_keluar'
  | 'jenjang'
  | 'kelas'
  | 'tahun_ajaran';

interface MasterDataTabProps {
  master: MasterData;
  onMsg: (msg: { type: 'ok' | 'err'; text: string } | null) => void;
  onMasterUpdated: () => void;
}

export function MasterDataTab({ master, onMsg, onMasterUpdated }: MasterDataTabProps) {
  const [masterType, setMasterType] = useState<MasterType>('jenis_bayar');
  const [mId, setMId] = useState('');
  const [mNama, setMNama] = useState('');
  const [mNom, setMNom] = useState('0');
  const [mKet, setMKet] = useState('');
  const [mKelasJenjang, setMKelasJenjang] = useState('');
  const [editingMasterId, setEditingMasterId] = useState<string | null>(null);
  const [selectedMasterIds, setSelectedMasterIds] = useState<string[]>([]);
  const [mTaActive, setMTaActive] = useState(true);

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

  const startEditMaster = (item: MasterData[MasterType][number]) => {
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
    onMsg(null);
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
      onMsg({ type: 'ok', text: txt });
      onMasterUpdated();
      notifySuccess(wasEditing ? 'Data master diperbarui' : 'Data master disimpan');
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan data master.';
      onMsg({ type: 'err', text });
      notifyError('Gagal menyimpan data master', text);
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
      const label = kind === 'jenjang' ? `Jenjang ${updated.id} (${updated.nama})` : `Kelas ${updated.nama}`;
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
      if (editingMasterId === id) resetMasterForm();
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
      if (editingMasterId && selectedMasterIds.includes(editingMasterId)) resetMasterForm();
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

  const masterRows = master[masterType] || [];
  const selectableIds = masterRows
    .filter((row) => !isMasterProtected(row as { id: string; is_active?: boolean }))
    .map((row) => row.id);
  const allSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedMasterIds.includes(id));

  return (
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
        <div className="md:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-slate-600">
            {masterType === 'kelas' ? 'Kode (Opsional)' : 'Kode'}
          </label>
          <input
            required={masterType !== 'kelas'}
            disabled={Boolean(editingMasterId)}
            value={editingMasterId || mId}
            onChange={(e) => setMId(e.target.value.toUpperCase())}
            placeholder={masterType === 'kelas' ? 'Otomatis' : 'EX'}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs disabled:bg-slate-100"
          />
        </div>
        <div className="md:col-span-4">
          <label className="mb-1 block text-[11px] font-medium text-slate-600">
            {masterType === 'tahun_ajaran'
              ? 'Label Tahun Ajaran'
              : masterType === 'kelas'
                ? 'Nama Kelas'
                : 'Nama'}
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
            <label className="mb-1 block text-[11px] font-medium text-slate-600">
              Jenjang (Opsional)
            </label>
            <select
              value={mKelasJenjang}
              onChange={(e) => setMKelasJenjang(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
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
          <div className="flex items-center pb-2 md:col-span-4">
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
              <input
                type="number"
                min={0}
                value={mNom}
                onChange={(e) => setMNom(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Keterangan</label>
              <input
                value={mKet}
                onChange={(e) => setMKet(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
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
          <button
            type="submit"
            className="ks-btn-primary inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold"
          >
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
                  Belum ada data {masterType === 'kelas' ? 'kelas' : 'master'}. Tambahkan menggunakan form di atas.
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
                  isKelas && 'id_jenjang' in item && item.id_jenjang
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
    </div>
  );
}
