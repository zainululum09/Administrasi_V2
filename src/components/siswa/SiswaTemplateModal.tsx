import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import { IS_PROD, apiDownload } from '../../lib/api';
import { normalizeKodeSekolah } from '../../lib/siswaStatus';
import type { Jenjang, TahunAjaran } from '../../types';

interface SiswaTemplateModalProps {
  open: boolean;
  activeJenjang: Jenjang[];
  tahunAjaran: TahunAjaran[];
  onClose: () => void;
}

export function SiswaTemplateModal({
  open,
  activeJenjang,
  tahunAjaran,
  onClose,
}: SiswaTemplateModalProps) {
  if (!open) return null;

  return createPortal(
    <div
      className="ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ks-modal-enter my-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div
          data-ks-brand="true"
          className="ks-modal-header flex items-center justify-between px-5 py-3.5"
        >
          <div>
            <h3 className="ks-modal-header-title text-sm font-bold">Unduh Template Excel (.xlsx)</h3>
            {!IS_PROD && (
              <p className="ks-modal-header-subtitle text-xs">
                File Excel asli dilengkapi sheet <strong>Referensi Kode</strong> untuk jenjang aktif &amp; tahun ajaran.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ks-modal-header-btn rounded-lg p-1.5"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="text-xs font-bold text-slate-900">1. Template Data Siswa (.xlsx)</div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                Kolom <strong>nis</strong> boleh dikosongkan untuk dibuat otomatis saat impor (wajib isi{' '}
                <strong>id_jenjang</strong> &amp; <strong>kelas</strong>). Format file ekspor juga bisa langsung diimpor kembali.
              </p>
              {!IS_PROD && (
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  Kolom: <span className="font-mono">nis, nama, id_jenjang, kelas, spp_nominal, angkatan, kelamin, ttl</span>
                </p>
              )}
              <button
                type="button"
                onClick={() => void apiDownload('/api/siswa/template/siswa', 'template-data-siswa.xlsx')}
                className="ks-btn-primary mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                Unduh Excel Siswa
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="text-xs font-bold text-slate-900">2. Mapping Kelas Siswa (.xlsx Dropdown)</div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                Berisi daftar seluruh siswa & kelas saat ini + dropdown <strong>Kelas Baru</strong> & <strong>TA &gt; aktif</strong>. Cukup ubah lalu impor kembali file yang sama.
              </p>
              <button
                type="button"
                onClick={() =>
                  void apiDownload(
                    '/api/siswa/mapping/export/xlsx',
                    `mapping-kelas-${new Date().toISOString().slice(0, 10)}.xlsx`
                  )
                }
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-600 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100"
              >
                <Download className="h-3.5 w-3.5" />
                Ekspor Excel Mapping
              </button>
            </div>
          </div>

          <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Referensi Kode Jenjang Aktif
              </div>
              <div className="space-y-1 text-xs">
                {activeJenjang.map((j) => (
                  <div key={j.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-indigo-700">{j.id}</span>
                      <span className="rounded bg-indigo-100/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-800">
                        {normalizeKodeSekolah(j.kode_sekolah)}
                      </span>
                    </div>
                    <span className="truncate text-slate-700">{j.nama}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Referensi Kode Tahun Ajaran
              </div>
              <div className="space-y-1 text-xs">
                {tahunAjaran.map((t) => (
                  <div key={t.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1">
                    <span className="font-mono font-semibold text-teal-700">{t.id}</span>
                    <span className="text-slate-700">
                      {t.label}
                      {t.is_active ? ' · Aktif' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
