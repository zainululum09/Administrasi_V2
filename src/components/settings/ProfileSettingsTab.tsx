import { useEffect, useState, type FormEvent } from 'react';
import { RotateCcw, Upload } from 'lucide-react';
import { notifyError, notifySuccess } from '../../lib/alerts';
import { DEFAULT_LOGO_URL, IS_PROD, apiFetch, resolveLogoUrl } from '../../lib/api';
import type { SchoolProfile } from '../../types';

interface ProfileSettingsTabProps {
  profile: SchoolProfile;
  onMsg: (msg: { type: 'ok' | 'err'; text: string } | null) => void;
  onSaved: () => void;
}

export function ProfileSettingsTab({ profile: initialProfile, onMsg, onSaved }: ProfileSettingsTabProps) {
  const [profile, setProfile] = useState({
    ...initialProfile,
    app_name: initialProfile.app_name || 'KasSekolah',
  });

  useEffect(() => {
    setProfile({
      ...initialProfile,
      app_name: initialProfile.app_name || 'KasSekolah',
    });
  }, [initialProfile]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onMsg({ type: 'err', text: 'Logo harus berformat PNG, JPG, atau WebP.' });
      return;
    }
    if (file.size > 500 * 1024) {
      onMsg({ type: 'err', text: 'Ukuran file logo maksimal 500 KB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProfile((prev) => ({ ...prev, logo_url: reader.result as string }));
        onMsg({
          type: 'ok',
          text: 'Logo dipilih. Klik "Simpan Profil & Logo" untuk menerapkan ke seluruh aplikasi & kwitansi.',
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    onMsg(null);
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
      onMsg({
        type: 'ok',
        text: 'Nama aplikasi, profil, logo yayasan, favicon, & kop kwitansi berhasil diperbarui.',
      });
      notifySuccess('Pengaturan aplikasi & profil disimpan');
      onSaved();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan profil.';
      onMsg({ type: 'err', text });
      notifyError('Gagal menyimpan profil', text);
    }
  };

  return (
    <form onSubmit={saveProfile} className="ks-card ks-page-enter max-w-2xl space-y-5 p-6">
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
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleLogoUpload}
                className="hidden"
              />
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
        <label className="mb-1 block text-xs font-medium text-slate-700">
          Nama Sekolah / Satuan Pendidikan
        </label>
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
        <label className="mb-1 block text-xs font-medium text-slate-700">
          Catatan Kaki Kwitansi 80mm
        </label>
        <input
          value={profile.footer_kwitansi}
          onChange={(e) => setProfile({ ...profile, footer_kwitansi: e.target.value })}
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </div>
      <button type="submit" className="ks-btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold">
        Simpan Profil & Logo
      </button>
    </form>
  );
}
