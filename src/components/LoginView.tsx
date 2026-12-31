import { useState, type FormEvent } from 'react';
import { HardDrive, Printer, RefreshCw, ShieldCheck } from 'lucide-react';
import { DEFAULT_LOGO_URL, IS_PROD, apiFetch, resolveLogoUrl, setAuthToken } from '../lib/api';
import { useSidebarTheme, useTheme } from '../lib/theme';
import { ThemeToggle } from './ThemeToggle';
import type { UserAccount } from '../types';

interface LoginViewProps {
  setupRequired: boolean;
  appName?: string;
  schoolName: string;
  logoUrl?: string;
  defaultQueueDir?: string;
  onAuthenticated: (user: UserAccount) => void;
}

export function LoginView({
  setupRequired,
  appName = 'KasSekolah',
  schoolName,
  logoUrl,
  defaultQueueDir = '',
  onAuthenticated,
}: LoginViewProps) {
  const { mode, setMode } = useTheme();
  const { sidebarThemeId, sidebarTheme, setSidebarThemeId } = useSidebarTheme();
  const brandLogo = logoUrl ? resolveLogoUrl(logoUrl) : DEFAULT_LOGO_URL;
  const [username, setUsername] = useState(setupRequired ? 'superadmin' : '');
  const [password, setPassword] = useState('');
  const [namaLengkap, setNamaLengkap] = useState('Administrator Utama');
  const [namaSekolah, setNamaSekolah] = useState(schoolName || 'Sekolah Terpadu Nusantara');
  const [sqliteDir, setSqliteDir] = useState(defaultQueueDir);
  const [loadDemo, setLoadDemo] = useState(!IS_PROD);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (setupRequired) {
        const res = await apiFetch<{ token: string; user: UserAccount }>('/api/auth/setup', {
          method: 'POST',
          body: JSON.stringify({
            nama_sekolah: namaSekolah,
            username,
            nama_lengkap: namaLengkap,
            password,
            sqlite_dir: sqliteDir.trim() || undefined,
            load_demo_data: loadDemo,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ token: string; user: UserAccount }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses permintaan.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#f4f6fb] px-4 py-10 md:flex md:items-center md:justify-center">
      <div className="absolute right-4 top-4 z-10">
        <ThemeToggle
          mode={mode}
          onChange={setMode}
          sidebarThemeId={sidebarThemeId}
          onChangeSidebarTheme={setSidebarThemeId}
        />
      </div>
      <div className="ks-page-enter mx-auto grid w-full max-w-5xl items-stretch overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_24px_60px_-30px_rgba(30,58,138,0.28)] lg:grid-cols-12">
        {/* Left brand panel */}
        {(() => {
          const isLight = Boolean(sidebarTheme.isLight);
          const titleCls = isLight ? 'text-slate-900' : 'text-white';
          const bodyCls = isLight ? 'text-slate-800' : 'text-white/90';
          const subCls = isLight ? 'text-slate-700' : 'text-white/85';
          const dividerCls = isLight ? 'border-slate-900/15' : 'border-white/20';
          const iconStyle = { color: sidebarTheme.softAccent || (isLight ? '#1d4ed8' : '#e0f2fe') };
          return (
            <div
              data-ks-brand="true"
              className={`flex flex-col justify-between p-8 lg:col-span-5 lg:p-10 ${titleCls}`}
              style={{ background: sidebarTheme.gradient }}
            >
              <div>
                <div className="flex items-center gap-3.5">
                  <img
                    src={brandLogo}
                    alt={schoolName || appName}
                    referrerPolicy="no-referrer"
                    className={`h-12 w-12 shrink-0 rounded-xl bg-white object-contain p-1 ${
                      isLight ? 'shadow-sm ring-1 ring-slate-900/10' : 'shadow-md'
                    }`}
                  />
                  <div>
                    <div className={`text-xl font-bold tracking-tight ${titleCls}`}>{appName}</div>
                    <div className={`text-xs ${subCls}`}>Administrasi Keuangan Sekolah</div>
                  </div>
                </div>
                <p className={`mt-5 text-sm leading-relaxed ${bodyCls}`}>
                  Sistem administrasi pembayaran sekolah multi-jenjang yang cepat untuk kasir, tetap
                  berjalan saat internet terputus, dan mencadangkan data otomatis ke server aaPanel Anda.
                </p>
              </div>

              <div className={`mt-10 space-y-5 border-t pt-7 text-sm ${dividerCls}`}>
                <div className="flex items-start gap-3">
                  <HardDrive className="mt-0.5 h-4 w-4 shrink-0" style={iconStyle} />
                  <div>
                    <div className={`font-medium ${titleCls}`}>Penyimpanan Lokal Offline-First</div>
                    <div className={`mt-0.5 text-xs ${subCls}`}>
                      Transaksi tetap tercatat di komputer lokal saat koneksi internet padam.
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <RefreshCw className="mt-0.5 h-4 w-4 shrink-0" style={iconStyle} />
                  <div>
                    <div className={`font-medium ${titleCls}`}>Sinkronisasi 2 Arah ke PHP aaPanel</div>
                    <div className={`mt-0.5 text-xs ${subCls}`}>
                      Backup berkala otomatis dan fitur restore penuh saat berganti komputer.
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Printer className="mt-0.5 h-4 w-4 shrink-0" style={iconStyle} />
                  <div>
                    <div className={`font-medium ${titleCls}`}>Kwitansi Thermal 80mm &amp; Laporan A4</div>
                    <div className={`mt-0.5 text-xs ${subCls}`}>
                      Cetak struk pembayaran langsung di kasir dan laporan lengkap sesuai format sekolah.
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" style={iconStyle} />
                  <div>
                    <div className={`font-medium ${titleCls}`}>6 Role &amp; Audit Aktivitas</div>
                    <div className={`mt-0.5 text-xs ${subCls}`}>
                      Super Admin, Admin, Bendahara, Kepala Sekolah, Tata Usaha, dan Portal Siswa.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Right form panel */}
        <div className="flex flex-col justify-center p-8 lg:col-span-7 lg:p-12">
          <div className="mx-auto w-full max-w-md">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {setupRequired ? 'Aktivasi Awal Akun Super Admin' : `Masuk ke ${appName}`}
            </h1>
            <p className="mt-1.5 text-sm text-slate-500">
              {setupRequired
                ? 'Buat akun Super Admin pertama untuk mengamankan aplikasi dan mulai bekerja.'
                : schoolName}
            </p>

            {error && (
              <div className="mt-5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {setupRequired && (
                <>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">
                      Nama Sekolah / Yayasan
                    </label>
                    <input
                      type="text"
                      required
                      value={namaSekolah}
                      onChange={(e) => setNamaSekolah(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-all duration-200 ease-in-out focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20"
                      placeholder="Contoh: SMK Nusantara Bogor"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">
                      Nama Lengkap Admin
                    </label>
                    <input
                      type="text"
                      required
                      value={namaLengkap}
                      onChange={(e) => setNamaLengkap(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-all duration-200 ease-in-out focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20"
                      placeholder="Nama lengkap petugas"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">
                      Direktori Database Data &amp; Sync (SQLite)
                    </label>
                    <input
                      type="text"
                      value={sqliteDir}
                      onChange={(e) => setSqliteDir(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 outline-none transition-all duration-200 ease-in-out focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20"
                      placeholder={defaultQueueDir || 'C:\\KasSekolah\\data'}
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Otomatis terisi dari konfigurasi instalasi (satu folder untuk <code>kassekolah.sqlite</code> &amp; <code>sync_queue.sqlite</code>). Ubah hanya jika ingin memindahkan lokasi.
                    </p>
                  </div>
                </>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  Username
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-all duration-200 ease-in-out focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20"
                  placeholder="Masukkan username"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={setupRequired ? 6 : 1}
                  autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-all duration-200 ease-in-out focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20"
                  placeholder={setupRequired ? 'Minimal 6 karakter' : 'Masukkan password'}
                />
              </div>

              {setupRequired && !IS_PROD && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-3 text-xs text-slate-700 transition-colors duration-200 hover:bg-slate-100/70">
                  <input
                    type="checkbox"
                    checked={loadDemo}
                    onChange={(e) => setLoadDemo(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-700"
                  />
                  <span>
                    <strong className="font-semibold text-slate-900">
                      Muat data contoh (fiktif & aman)
                    </strong>
                    <br />
                    Menambahkan 18 siswa contoh lintas 6 jenjang beserta transaksi SPP, kas masuk/keluar agar siap diuji coba.
                  </span>
                </label>
              )}

              <button
                type="submit"
                disabled={loading}
                className="ks-btn-primary w-full rounded-xl px-4 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading
                  ? 'Memproses...'
                  : setupRequired
                    ? 'Aktifkan & Masuk'
                    : 'Masuk'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
