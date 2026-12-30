import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { MasterData } from '../../types';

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
  onChange: (next: SiswaFormState) => void;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function SiswaFormModal({
  open,
  editingNis,
  form,
  master,
  onChange,
  onClose,
  onSubmit,
}: SiswaFormModalProps) {
  if (!open) return null;

  return createPortal(
    <div
      className="ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ks-modal-enter my-auto w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">
            {editingNis ? 'Edit Data Siswa' : 'Tambah Siswa Baru'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">NIS</label>
              <input
                required
                disabled={Boolean(editingNis)}
                value={form.nis}
                onChange={(e) => onChange({ ...form, nis: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Jenjang</label>
              <select
                value={form.id_jenjang}
                onChange={(e) => onChange({ ...form, id_jenjang: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {master.jenjang
                  .filter((j) => j.is_active !== false || j.id === form.id_jenjang)
                  .map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.id} — {j.nama}{j.is_active === false ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
              </select>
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
              <label className="mb-1 block text-xs font-medium text-slate-700">Kelas (Opsional)</label>
              <input
                list="master-kelas-options"
                value={form.kelas}
                onChange={(e) => onChange({ ...form, kelas: e.target.value })}
                placeholder="Contoh: 7 A (kosongkan jika belum ada)"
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
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">-</option>
                <option value="L">Laki-laki (L)</option>
                <option value="P">Perempuan (P)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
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
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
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
