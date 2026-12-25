import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  ChevronDown,
  CreditCard,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Settings,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { DashboardView } from './components/DashboardView';
import { KasView } from './components/KasView';
import { KasirView } from './components/KasirView';
import {
  LaporanView,
  UniversalReportPrintA4,
  UniversalReportPrintThermal,
  type PrintableReportPayload,
} from './components/LaporanView';
import { LoginView } from './components/LoginView';
import { ReceiptPreviewModal, ThermalReceiptPaper } from './components/ReceiptThermal80';
import { SettingsView } from './components/SettingsView';
import { SiswaPortalView } from './components/SiswaPortalView';
import { SiswaView } from './components/SiswaView';
import { SyncView } from './components/SyncView';
import { apiFetch, resolveLogoUrl, setAuthToken, setDocumentFavicon } from './lib/api';
import {
  ROLE_LABELS,
  type MasterData,
  type ReceiptData,
  type SyncStatus,
  type UserAccount,
} from './types';

type PageId = 'dashboard' | 'kasir' | 'siswa' | 'kas' | 'laporan' | 'sync' | 'settings';
type KasSubTab = 'pengeluaran' | 'pemasukan';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [schoolName, setSchoolName] = useState('KasSekolah');
  const [user, setUser] = useState<UserAccount | null>(null);
  const [master, setMaster] = useState<MasterData | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [kasSubTab, setKasSubTab] = useState<KasSubTab>('pengeluaran');
  const [arusKasOpen, setArusKasOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Browser real connectivity status
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Print mount state
  const [receiptModal, setReceiptModal] = useState<ReceiptData | null>(null);
  const [printTarget, setPrintTarget] = useState<
    | { kind: 'receipt'; receipt: ReceiptData }
    | { kind: 'report'; payload: PrintableReportPayload }
    | null
  >(null);

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    void apiFetch<{ setup_required: boolean; school_name: string }>('/api/auth/status')
      .then((res) => {
        setSetupRequired(res.setup_required);
        setSchoolName(res.school_name);
      })
      .catch(() => {})
      .finally(() => setBooting(false));
  }, []);

  const refreshMaster = useCallback(async () => {
    try {
      const m = await apiFetch<MasterData>('/api/master');
      setMaster(m);
      setSchoolName(m.profile.nama_sekolah);
    } catch {
      // handled gracefully
    }
  }, []);

  const refreshSyncStatus = useCallback(async () => {
    if (!user || user.role === 'siswa' || user.role === 'ttusaha') return;
    try {
      const s = await apiFetch<SyncStatus>('/api/sync/status');
      setSyncStatus(s);
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void refreshMaster();
      void refreshSyncStatus();
    }
  }, [user, refreshMaster, refreshSyncStatus]);

  // Sinkronkan favicon browser dengan logo yayasan
  useEffect(() => {
    setDocumentFavicon(master?.profile.logo_url);
  }, [master?.profile.logo_url]);

  // Periodic UI sync-status polling when logged in
  useEffect(() => {
    if (!user || user.role === 'siswa' || user.role === 'ttusaha') return;
    const t = setInterval(() => {
      void refreshSyncStatus();
    }, 30000);
    return () => clearInterval(t);
  }, [user, refreshSyncStatus]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setMaster(null);
    setSyncStatus(null);
    setSetupRequired(false);
    setActivePage('dashboard');
  };

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f6fb] text-sm text-slate-500">
        Memuat KasSekolah...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        setupRequired={setupRequired}
        schoolName={schoolName}
        onAuthenticated={(u) => {
          setSetupRequired(false);
          setUser(u);
          setActivePage(u.role === 'ttusaha' ? 'siswa' : 'dashboard');
        }}
      />
    );
  }

  if (!master) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f6fb] text-sm text-slate-500">
        Menyiapkan data sekolah...
      </div>
    );
  }

  // Role permissions
  const canPay = ['superadmin', 'admin', 'bendahara'].includes(user.role);
  const canEditSiswa = ['superadmin', 'admin', 'ttusaha'].includes(user.role);
  const canViewKas = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canEditKas = ['superadmin', 'admin', 'bendahara'].includes(user.role);
  const canViewLaporan = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canViewSync = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canConfigSync = ['superadmin', 'admin'].includes(user.role);

  const logoSrc = resolveLogoUrl(master.profile.logo_url);

  const topNavItems: Array<{ id: Exclude<PageId, 'kas'>; label: string; icon: typeof LayoutDashboard; show: boolean }> = [
    { id: 'dashboard', label: user.role === 'siswa' ? 'Info SPP Saya' : 'Ringkasan', icon: LayoutDashboard, show: true },
    { id: 'kasir', label: 'Kasir Pembayaran', icon: CreditCard, show: canPay },
    { id: 'siswa', label: 'Data Siswa', icon: Users, show: user.role !== 'siswa' },
  ];

  const bottomNavItems: Array<{ id: Exclude<PageId, 'kas'>; label: string; icon: typeof LayoutDashboard; show: boolean }> = [
    { id: 'laporan', label: 'Laporan', icon: FileText, show: canViewLaporan },
    { id: 'sync', label: 'Sinkronisasi', icon: RefreshCw, show: canViewSync },
    { id: 'settings', label: 'Pengaturan', icon: Settings, show: true },
  ];

  const headerTitle =
    activePage === 'kas'
      ? `Arus Kas · ${kasSubTab === 'pengeluaran' ? 'Pengeluaran' : 'Pemasukan'}`
      : [...topNavItems, ...bottomNavItems].find((n) => n.id === activePage)?.label || 'KasSekolah';

  const isEffectivelyOffline = !browserOnline || syncStatus?.offline_simulation || syncStatus?.last_status === 'offline';
  const pendingTotal = (syncStatus?.pending_count || 0) + (syncStatus?.failed_count || 0);

  const openReceipt = (receipt: ReceiptData) => {
    setPrintTarget({ kind: 'receipt', receipt });
    setReceiptModal(receipt);
  };

  const selectKasSub = (sub: KasSubTab, closeDrawer = false) => {
    setKasSubTab(sub);
    setActivePage('kas');
    setArusKasOpen(true);
    if (closeDrawer) setMobileMenuOpen(false);
  };

  const renderSidebarNav = (closeOnSelect: boolean) => (
    <nav className="flex-1 space-y-1 overflow-y-auto p-3">
      {topNavItems
        .filter((n) => n.show)
        .map((n) => {
          const Icon = n.icon;
          const active = activePage === n.id;
          return (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                setActivePage(n.id);
                if (closeOnSelect) setMobileMenuOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                active
                  ? 'bg-gradient-to-r from-blue-50 to-teal-50/70 text-blue-800 shadow-[inset_0_0_0_1px_rgba(37,99,235,0.12)]'
                  : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 transition-colors duration-200 ${active ? 'text-blue-700' : 'text-slate-500'}`} />
              <span className="truncate">{n.label}</span>
            </button>
          );
        })}

      {/* Arus Kas expandable parent menu */}
      {canViewKas && (
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => setArusKasOpen((prev) => !prev)}
            aria-expanded={arusKasOpen}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
              activePage === 'kas'
                ? 'bg-gradient-to-r from-blue-50 to-teal-50/70 text-blue-800'
                : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Wallet className={`h-4 w-4 shrink-0 transition-colors duration-200 ${activePage === 'kas' ? 'text-blue-700' : 'text-slate-500'}`} />
              <span className="truncate">Arus Kas</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ease-in-out ${
                arusKasOpen ? 'rotate-180 text-blue-700' : ''
              }`}
            />
          </button>

          <div className="ks-collapse" data-open={arusKasOpen ? 'true' : 'false'}>
            <div>
              <div className="ml-4 mt-1 space-y-0.5 border-l border-slate-200 pl-3">
                <button
                  type="button"
                  onClick={() => selectKasSub('pengeluaran', closeOnSelect)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                    activePage === 'kas' && kasSubTab === 'pengeluaran'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>Pengeluaran</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectKasSub('pemasukan', closeOnSelect)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                    activePage === 'kas' && kasSubTab === 'pemasukan'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <ArrowDownCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>Pemasukan</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {bottomNavItems
        .filter((n) => n.show)
        .map((n) => {
          const Icon = n.icon;
          const active = activePage === n.id;
          return (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                setActivePage(n.id);
                if (closeOnSelect) setMobileMenuOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                active
                  ? 'bg-gradient-to-r from-blue-50 to-teal-50/70 text-blue-800 shadow-[inset_0_0_0_1px_rgba(37,99,235,0.12)]'
                  : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 transition-colors duration-200 ${active ? 'text-blue-700' : 'text-slate-500'}`} />
              <span className="truncate">{n.label}</span>
            </button>
          );
        })}
    </nav>
  );

  const pageKey = activePage === 'kas' ? `kas-${kasSubTab}` : activePage;

  return (
    <>
      <div className="no-print flex min-h-screen bg-[#f4f6fb] text-slate-900">
        {/* Desktop Sidebar */}
        <aside className="hidden w-[260px] shrink-0 flex-col border-r border-slate-200/80 bg-white lg:flex">
          <div className="flex items-center gap-3 border-b border-slate-200/80 px-4 py-4">
            <img
              src={logoSrc}
              alt={master.profile.nama_sekolah}
              referrerPolicy="no-referrer"
              className="h-10 w-10 shrink-0 rounded-xl border border-slate-200/80 bg-white object-contain p-0.5 shadow-xs"
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold tracking-tight text-slate-900">KasSekolah</div>
              <div className="truncate text-[11px] text-slate-500">{master.profile.nama_sekolah}</div>
            </div>
          </div>

          {renderSidebarNav(false)}

          <div className="border-t border-slate-200/80 p-4">
            <div className="truncate text-sm font-semibold text-slate-900">{user.nama_lengkap}</div>
            <div className="text-xs text-slate-500">{ROLE_LABELS[user.role]}</div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs font-medium text-slate-700 transition-all duration-200 ease-in-out hover:border-slate-300 hover:bg-slate-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Keluar
            </button>
          </div>
        </aside>

        {/* Mobile Slide-Over Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              className="ks-backdrop-enter fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="ks-modal-enter relative z-50 flex w-72 flex-col bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-3.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={logoSrc}
                    alt={master.profile.nama_sekolah}
                    referrerPolicy="no-referrer"
                    className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-slate-900">KasSekolah</div>
                    <div className="truncate text-[11px] text-slate-500">{master.profile.nama_sekolah}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {renderSidebarNav(true)}
              <div className="border-t border-slate-200/80 p-4">
                <div className="truncate text-sm font-semibold text-slate-900">{user.nama_lengkap}</div>
                <div className="text-xs text-slate-500">{ROLE_LABELS[user.role]}</div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Keluar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-md lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg p-1.5 text-slate-600 transition-colors hover:bg-slate-100 lg:hidden"
                aria-label="Buka menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="truncate text-sm font-semibold text-slate-900">{headerTitle}</div>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              {canViewSync && (
                <button
                  type="button"
                  onClick={() => setActivePage('sync')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 transition-colors duration-200 ease-in-out hover:text-blue-700 whitespace-nowrap"
                >
                  {isEffectivelyOffline ? (
                    <WifiOff className="h-3.5 w-3.5 text-amber-600" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5 text-teal-600" />
                  )}
                  <span className={isEffectivelyOffline ? 'text-amber-700' : 'text-slate-700'}>
                    {isEffectivelyOffline ? 'Offline' : 'Online'}
                    {pendingTotal > 0 ? ` · ${pendingTotal} antrean` : ''}
                  </span>
                </button>
              )}
              {canPay && activePage !== 'kasir' && (
                <button
                  type="button"
                  onClick={() => setActivePage('kasir')}
                  className="ks-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap"
                >
                  Transaksi Baru
                </button>
              )}
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1320px] flex-1 p-4 md:p-6 lg:p-8">
            <div key={pageKey} className="ks-page-enter">
              {activePage === 'dashboard' && user.role === 'siswa' && (
                <SiswaPortalView master={master} onPrintReceipt={openReceipt} />
              )}
              {activePage === 'dashboard' && user.role !== 'siswa' && (
                <DashboardView
                  canPay={canPay}
                  onOpenKasir={() => setActivePage('kasir')}
                  onOpenSync={() => setActivePage('sync')}
                  onPrintReceipt={openReceipt}
                />
              )}
              {activePage === 'kasir' && canPay && (
                <KasirView
                  master={master}
                  onPaymentComplete={openReceipt}
                  onSyncPendingChanged={() => void refreshSyncStatus()}
                />
              )}
              {activePage === 'siswa' && user.role !== 'siswa' && (
                <SiswaView
                  master={master}
                  canEdit={canEditSiswa}
                  onSyncPendingChanged={() => void refreshSyncStatus()}
                />
              )}
              {activePage === 'kas' && canViewKas && (
                <KasView
                  master={master}
                  kind={kasSubTab}
                  canEdit={canEditKas}
                  onSyncPendingChanged={() => void refreshSyncStatus()}
                />
              )}
              {activePage === 'laporan' && canViewLaporan && (
                <LaporanView
                  master={master}
                  onPrepareReportPrint={(payload) => {
                    setPrintTarget({ kind: 'report', payload });
                  }}
                />
              )}
              {activePage === 'sync' && canViewSync && (
                <SyncView
                  canConfigure={canConfigSync}
                  onStatusChange={(s) => setSyncStatus(s)}
                />
              )}
              {activePage === 'settings' && (
                <SettingsView
                  currentUser={user}
                  master={master}
                  onMasterUpdated={() => void refreshMaster()}
                />
              )}
            </div>
          </main>
        </div>
      </div>

      {/* Receipt Preview Modal */}
      {receiptModal && (
        <ReceiptPreviewModal
          receipt={receiptModal}
          profile={master.profile}
          onClose={() => setReceiptModal(null)}
          onPreparePrint={(r) => setPrintTarget({ kind: 'receipt', receipt: r })}
        />
      )}

      {/* Dedicated Hidden Print Container */}
      <div className="print-only-container">
        {printTarget?.kind === 'receipt' && (
          <ThermalReceiptPaper receipt={printTarget.receipt} profile={master.profile} />
        )}
        {printTarget?.kind === 'report' && printTarget.payload.mode === 'a4' && (
          <UniversalReportPrintA4 payload={printTarget.payload} />
        )}
        {printTarget?.kind === 'report' && printTarget.payload.mode === 'thermal' && (
          <UniversalReportPrintThermal payload={printTarget.payload} />
        )}
      </div>
    </>
  );
}
