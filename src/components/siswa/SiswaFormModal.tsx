import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { History, RefreshCw, X } from 'lucide-react';
import { isAlumniKelas, normalizeKodeSekolah, sortKelasItems } from '../../lib/siswaStatus';
import type { KelasHistoryItem, MasterData } from '../../types';

export interface SiswaFormState {
  nis: string;
  nama: string;
  id_jenjang: string;
  kelas: string;
  spp_nominal: string;
  angkatan: string;
  kelamin: '' | 'L' | 'P';
  ttl: string;
}

interface SiswaFormModalProps {
  open: boolean;
  editingNis: string | null;
  form: SiswaFormState;
  master: MasterData;
  autoNisLoading?: boolean;
  kelasHistory?: KelasHistoryItem[];
  kelasHistoryLoading?: boolean;
  onChange: (next: SiswaFormState) => void;
  onNisManualEdit?: (nis: string) => void;
  onRegenerateNis?: () => void;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function SiswaFormModal({
  open,
  editingNis,
  form,
  master,
  autoNisLoading = false,
  kelasHistory = [],
  kelasHistoryLoading = false,
  onChange,
  onNisManualEdit,
  onRegenerateNis,
  onClose,
  onSubmit,
}: SiswaFormModalProps) {
  if (!open) return null;

  const filteredKelas = sortKelasItems(
    (master.kelas || []).filter((k) => {
      if (k.is_active === false) return false;
      if (!editingNis && isAlumniKelas(k.nama)) return false;
      const kj = String(k.id_jenjang || '').trim();
      if (!form.id_jenjang) return true;
      return !kj || kj === form.id_jenjang;
    })
  );

  const uniqueKelasNames: string[] = [];
  const seen = new Set<string>();
  for (const k of filteredKelas) {
    const nama = k.nama.trim();
    if (!nama || seen.has(nama.toLowerCase())) continue;
    seen.add(nama.toLowerCase());
    uniqueKelasNames.push(nama);
  }
  const allMasterKelasLower = new Set(
    (master.kelas || []).map((k) => k.nama.trim().toLowerCase()).filter(Boolean)
  );
  const currentKelas = form.kelas.trim();
  const hasCurrentOutOfList = Boolean(currentKelas && !seen.has(currentKelas.toLowerCase()));
  const isNewMasterKelas = Boolean(currentKelas && !allMasterKelasLower.has(currentKelas.toLowerCase()));

  return createPortal(
    <div
      className="ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ks-modal-enter my-auto w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div
          data-ks-brand="true"
          className="ks-modal-header flex items-center justify-between px-5 py-3.5"
        >
          <h3 className="ks-modal-header-title text-sm font-semibold">
            {editingNis ? 'Edit Data Siswa' : 'Tambah Siswa Baru'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="ks-modal-header-btn rounded-lg p-1.5"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Jenjang</label>
              <select
                value={form.id_jenjang}
                onChange={(e) => onChange({ ...form, id_jenjang: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {master.jenjang
                  .filter((j) => j.is_active !== false || j.id === form.id_jenjang)
                  .map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.id} — {j.nama}
                      {j.is_active === false ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label htmlFor="siswa-form-kelas" className="mb-1 block text-xs font-medium text-slate-700">
                Kelas (Opsional)
              </label>
              <input
                id="siswa-form-kelas"
                type="text"
                list="siswa-form-kelas-options"
                maxLength={40}
                value={form.kelas}
                onChange={(e) => onChange({ ...form, kelas: e.target.value })}
                placeholder="Pilih atau ketik kelas baru"
                autoComplete="off"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              />
              <datalist id="siswa-form-kelas-options">
                {hasCurrentOutOfList && <option value={currentKelas} />}
                {uniqueKelasNames.map((nama) => (
                  <option key={nama} value={nama} />
                ))}
              </datalist>
              {isNewMasterKelas && (
                <p className="mt-1 text-[11px] font-medium text-emerald-700">
                  Kelas baru &ldquo;{currentKelas}&rdquo; akan otomatis ditambahkan ke Data Master &amp; Mapping TA aktif.
                </p>
              )}
            </div>
            <div className="sm:col-span-2">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700">
                  NIS
                  {!editingNis && (
                    <span className="ml-1.5 font-normal text-slate-500">
                      ({autoNisLoading ? 'Menyusun otomatis...' : 'Otomatis, bisa diubah'})
                    </span>
                  )}
                </label>
                {!editingNis && onRegenerateNis && (
                  <button
                    type="button"
                    disabled={autoNisLoading || !form.kelas.trim()}
                    onClick={onRegenerateNis}
                    title="Buat ulang NIS otomatis sesuai TA, kode sekolah, dan tingkat kelas"
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-indigo-700 transition-colors hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <RefreshCw className={`h-3 w-3 ${autoNisLoading ? 'animate-spin' : ''}`} />
                    Generate Ulang
                  </button>
                )}
              </div>
              <input
                required
                disabled={Boolean(editingNis)}
                value={form.nis}
                onChange={(e) => {
                  const val = e.target.value;
                  if (onNisManualEdit) onNisManualEdit(val);
                  else onChange({ ...form, nis: val });
                }}
                placeholder={
                  editingNis
                    ? undefined
                    : `Pilih kelas untuk NIS otomatis (contoh: 2627${normalizeKodeSekolah(
                        master.jenjang.find((j) => j.id === form.id_jenjang)?.kode_sekolah
                      )}7001)`
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm disabled:bg-slate-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Nama Lengkap</label>
              <input
                required
                value={form.nama}
                onChange={(e) => onChange({ ...form, nama: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Nominal SPP / Bulan (Rp)</label>
              <input
                type="number"
                required
                min={0}
                value={form.spp_nominal}
                onChange={(e) => onChange({ ...form, spp_nominal: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Angkatan</label>
              <input
                type="number"
                required
                value={form.angkatan}
                onChange={(e) => onChange({ ...form, angkatan: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Jenis Kelamin (Opsional)</label>
              <select
                value={form.kelamin}
                onChange={(e) => onChange({ ...form, kelamin: e.target.value as '' | 'L' | 'P' })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">-</option>
                <option value="L">Laki-laki (L)</option>
                <option value="P">Perempuan (P)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Tempat, Tanggal Lahir (Opsional)
              </label>
              <input
                value={form.ttl}
                onChange={(e) => onChange({ ...form, ttl: e.target.value })}
                placeholder="Contoh: Bogor, 12 Mei 2010"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          {editingNis && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <History className="h-3.5 w-3.5 text-indigo-700" />
                <span>Riwayat Kelas (per Tahun Ajaran)</span>
              </div>
              {kelasHistoryLoading ? (
                <p className="text-[11px] text-slate-500">Memuat riwayat kelas...</p>
              ) : kelasHistory.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  Belum ada catatan riwayat kelas untuk siswa ini.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {kelasHistory.map((h) => {
                    const isTaActive = master.tahun_ajaran.find((t) => t.id === h.id_tahun)?.is_active;
                    return (
                      <div
                        key={h.id}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] ${
                          isTaActive
                            ? 'border-indigo-300 bg-indigo-50 text-indigo-900'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        <span className="font-mono font-medium tabular-nums">{h.tahun_label}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold">{h.nama_kelas}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="mt-2 text-[11px] text-slate-500">
                Perubahan kelas di form ini hanya menyinkronkan Tahun Ajaran aktif. Gunakan Mapping Kelas untuk kenaikan tahun ajaran.
              </p>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-slate-200 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-300"
            >
              Batal
            </button>
            <button
              type="submit"
              className="ks-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
            >
              Simpan
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

