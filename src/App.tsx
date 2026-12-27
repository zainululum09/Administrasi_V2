import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Building2,
  ChevronDown,
  CreditCard,
  Database,
  FileText,
  History,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  Maximize2,
  Menu,
  Minus,
  Pause,
  Play,
  RefreshCw,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  UserCog,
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
  type ReportCategory,
} from './components/LaporanView';
import { LoginView } from './components/LoginView';
import { ReceiptPreviewModal, ThermalReceiptPaper } from './components/ReceiptThermal80';
import { SettingsView, type SettingsTab } from './components/SettingsView';
import { SiswaPortalView } from './components/SiswaPortalView';
import { SiswaView } from './components/SiswaView';
import { SyncView } from './components/SyncView';
import { apiFetch, formatEta, resolveLogoUrl, setAuthToken, setDocumentFavicon } from './lib/api';
import {
  ROLE_LABELS,
  type MasterData,
  type ReceiptData,
  type SyncStatus,
  type UserAccount,
} from './types';

type PageId = 'dashboard' | 'kasir' | 'siswa' | 'kas' | 'laporan' | 'sync' | 'settings';
type KasSubTab = 'pengeluaran' | 'pemasukan';

const NAV_STATE_KEY = 'kassekolah_nav_state';

function readStoredNavState(): {
  page?: PageId;
  kas?: KasSubTab;
  laporan?: ReportCategory;
  settings?: SettingsTab;
} {
  try {
    const raw = window.sessionStorage.getItem(NAV_STATE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const LAPORAN_SUB_ITEMS: Array<{ id: ReportCategory; label: string }> = [
  { id: 'keseluruhan', label: 'Keseluruhan' },
  { id: 'spp', label: 'Pembayaran SPP' },
  { id: 'lain', label: 'Pembayaran Lain' },
  { id: 'kas', label: 'Keluar Masuk' },
  { id: 'siswa', label: 'Data Siswa' },
];

const SETTINGS_LABELS: Record<SettingsTab, string> = {
  profil: 'Profil & Logo',
  master: 'Data Master',
  users: 'Pengguna',
  audit: 'Audit Log',
  migrasi: 'Migrasi Data Lama',
  optimasi: 'Optimasi & Arsip',
  kosongkan: 'Kosongkan Tabel',
  password: 'Ubah Password',
};

export default function App() {
  const initialNav = typeof window !== 'undefined' ? readStoredNavState() : {};
  const [booting, setBooting] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [appName, setAppName] = useState('KasSekolah');
  const [schoolName, setSchoolName] = useState('KasSekolah');
  const [statusLogoUrl, setStatusLogoUrl] = useState('');
  const [defaultQueueDir, setDefaultQueueDir] = useState('');
  const [user, setUser] = useState<UserAccount | null>(null);
  const [master, setMaster] = useState<MasterData | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);

  const [activePage, setActivePage] = useState<PageId>(initialNav.page || 'dashboard');
  const [kasSubTab, setKasSubTab] = useState<KasSubTab>(initialNav.kas || 'pengeluaran');
  const [laporanTab, setLaporanTab] = useState<ReportCategory>(initialNav.laporan || 'keseluruhan');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(initialNav.settings || 'profil');

  const [arusKasOpen, setArusKasOpen] = useState(initialNav.page === 'kas');
  const [laporanOpen, setLaporanOpen] = useState(initialNav.page === 'laporan');
  const [settingsOpen, setSettingsOpen] = useState(initialNav.page === 'settings');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Browser real connectivity status
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isMigrating, setIsMigrating] = useState(false);
  const [heavySyncMinimized, setHeavySyncMinimized] = useState(false);
  const prevHeavySyncRunningRef = useRef(false);
  const [legacyBgProgress, setLegacyBgProgress] = useState<{
    active: boolean;
    phase?: string;
    current_table?: string | null;
    done_rows?: number;
    total_rows?: number;
    done_tables?: number;
    total_tables?: number;
    percent: number;
    eta_seconds?: number | null;
    message?: string;
  } | null>(null);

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

  // Persist non-sensitive UI navigation state so F5 stays on same menu
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        NAV_STATE_KEY,
        JSON.stringify({ page: activePage, kas: kasSubTab, laporan: laporanTab, settings: settingsTab })
      );
    } catch {
      // ignore storage errors
    }
  }, [activePage, kasSubTab, laporanTab, settingsTab]);

  // On boot (including F5 reload), check app status and restore session from HttpOnly cookie
  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const status = await apiFetch<{
          setup_required: boolean;
          app_name?: string;
          school_name: string;
          logo_url?: string;
          default_queue_dir?: string;
        }>('/api/auth/status');
        if (!active) return;
        setSetupRequired(status.setup_required);
        setAppName(status.app_name || 'KasSekolah');
        setSchoolName(status.school_name);
        if (status.logo_url) setStatusLogoUrl(status.logo_url);
        if (status.default_queue_dir) setDefaultQueueDir(status.default_queue_dir);

        if (!status.setup_required) {
          try {
            const me = await apiFetch<{ user: UserAccount }>('/api/auth/me');
            if (active && me.user) {
              setUser(me.user);
            }
          } catch {
            // Not logged in or session expired — show login screen
          }
        }
      } catch {
        // ignore network hiccup on boot
      } finally {
        if (active) setBooting(false);
      }
    };
    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  const refreshMaster = useCallback(async () => {
    try {
      const m = await apiFetch<MasterData>('/api/master');
      setMaster(m);
      setSchoolName(m.profile.nama_sekolah);
      setAppName(m.profile.app_name || 'KasSekolah');
      if (m.profile.logo_url) setStatusLogoUrl(m.profile.logo_url);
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

  // Sinkronkan favicon browser & title dengan profil aplikasi
  useEffect(() => {
    setDocumentFavicon(master?.profile.logo_url || statusLogoUrl);
  }, [master?.profile.logo_url, statusLogoUrl]);

  useEffect(() => {
    const cleanApp = appName || 'KasSekolah';
    const cleanSchool = master?.profile.nama_sekolah || schoolName;
    document.title = cleanSchool && cleanSchool !== cleanApp ? `${cleanApp} — ${cleanSchool}` : cleanApp;
  }, [appName, master?.profile.nama_sekolah, schoolName]);

  // Keep settingsTab valid for the current user role after session restore
  useEffect(() => {
    if (!user) return;
    const isSuper = user.role === 'superadmin';
    const canUsers = isSuper || user.role === 'admin';
    const canAudit = canUsers || user.role === 'kepsek';
    const allowed: SettingsTab[] = [
      ...(isSuper ? (['profil'] as SettingsTab[]) : []),
      ...(canUsers ? (['master', 'users'] as SettingsTab[]) : []),
      ...(canAudit ? (['audit'] as SettingsTab[]) : []),
      ...(isSuper ? (['migrasi', 'optimasi', 'kosongkan'] as SettingsTab[]) : []),
      'password',
    ];
    if (!allowed.includes(settingsTab)) {
      setSettingsTab(allowed[0]);
    }
  }, [user, settingsTab]);

  // Continuous background UI sync-status polling (faster while actively syncing)
  const isActivelySyncing = Boolean(syncStatus?.is_syncing);
  const isHeavySyncRunning = Boolean(
    user &&
      ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role) &&
      isActivelySyncing &&
      (syncStatus?.sync_mode === 'snapshot' || syncStatus?.sync_mode === 'restore')
  );

  // Reopen modal automatically when a new heavy sync begins (false -> true)
  useEffect(() => {
    if (isHeavySyncRunning && !prevHeavySyncRunningRef.current) {
      setHeavySyncMinimized(false);
    } else if (!isHeavySyncRunning && prevHeavySyncRunningRef.current) {
      setHeavySyncMinimized(false);
    }
    prevHeavySyncRunningRef.current = isHeavySyncRunning;
  }, [isHeavySyncRunning]);

  // Allow Escape key to minimize the heavy sync modal without canceling
  useEffect(() => {
    if (!isHeavySyncRunning || heavySyncMinimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHeavySyncMinimized(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isHeavySyncRunning, heavySyncMinimized]);

  useEffect(() => {
    if (!user || user.role === 'siswa' || user.role === 'ttusaha') return;
    const intervalMs = isActivelySyncing ? 1500 : 4000;
    const t = setInterval(() => {
      void refreshSyncStatus();
    }, intervalMs);
    return () => clearInterval(t);
  }, [user, isActivelySyncing, refreshSyncStatus]);

  // Track background legacy migration status for superadmin so floating pill survives menu switches
  const hasLegacyBgActive = Boolean(legacyBgProgress?.active);
  useEffect(() => {
    if (!user || user.role !== 'superadmin') {
      setLegacyBgProgress(null);
      return;
    }
    let cancelled = false;
    const checkProgress = async () => {
      try {
        const res = await apiFetch<{
          active: boolean;
          phase?: string;
          current_table?: string | null;
          done_rows?: number;
          total_rows?: number;
          done_tables?: number;
          total_tables?: number;
          percent: number;
          eta_seconds?: number | null;
          message?: string;
        }>('/api/legacy/progress');
        if (!cancelled) {
          setLegacyBgProgress(res.active ? res : null);
        }
      } catch {
        // ignore transient poll hiccups
      }
    };
    void checkProgress();
    if (!isMigrating && !hasLegacyBgActive) {
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setInterval(() => {
      void checkProgress();
    }, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [user, isMigrating, hasLegacyBgActive]);

  // Warn before closing tab/browser or refreshing during manual/auto sync or migration
  useEffect(() => {
    if (!isActivelySyncing && !isMigrating && !hasLegacyBgActive) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isActivelySyncing, isMigrating, hasLegacyBgActive]);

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
    try {
      window.sessionStorage.removeItem(NAV_STATE_KEY);
    } catch {
      // ignore
    }
  };

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f6fb] text-sm text-slate-500">
        Memuat {appName}...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        setupRequired={setupRequired}
        appName={appName}
        schoolName={schoolName}
        logoUrl={statusLogoUrl}
        defaultQueueDir={defaultQueueDir}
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
  const isSuperAdmin = user.role === 'superadmin';
  const canPay = ['superadmin', 'admin', 'bendahara'].includes(user.role);
  const canEditSiswa = ['superadmin', 'admin', 'ttusaha'].includes(user.role);
  const canViewKas = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canEditKas = ['superadmin', 'admin', 'bendahara'].includes(user.role);
  const canViewLaporan = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canViewSync = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canConfigSync = ['superadmin', 'admin'].includes(user.role);
  const canManageUsers = ['superadmin', 'admin'].includes(user.role);
  const canViewAudit = ['superadmin', 'admin', 'kepsek'].includes(user.role);

  const logoSrc = resolveLogoUrl(master.profile.logo_url);
  const brandAppName = master.profile.app_name || appName || 'KasSekolah';

  const settingsSubItems: Array<{
    id: SettingsTab;
    label: string;
    icon: typeof Settings;
    danger?: boolean;
  }> = [
    ...(isSuperAdmin ? [{ id: 'profil' as SettingsTab, label: 'Profil & Logo', icon: Building2 }] : []),
    ...(canManageUsers
      ? [
          { id: 'master' as SettingsTab, label: 'Data Master', icon: SlidersHorizontal },
          { id: 'users' as SettingsTab, label: 'Pengguna', icon: UserCog },
        ]
      : []),
    ...(canViewAudit ? [{ id: 'audit' as SettingsTab, label: 'Audit Log', icon: History }] : []),
    ...(isSuperAdmin
      ? [
          { id: 'migrasi' as SettingsTab, label: 'Migrasi Data Lama', icon: Database },
          { id: 'optimasi' as SettingsTab, label: 'Optimasi & Arsip', icon: SlidersHorizontal },
          { id: 'kosongkan' as SettingsTab, label: 'Kosongkan Tabel', icon: Trash2, danger: true },
        ]
      : []),
    { id: 'password', label: 'Ubah Password', icon: KeyRound },
  ];

  const topNavItems: Array<{ id: PageId; label: string; icon: typeof LayoutDashboard; show: boolean }> = [
    { id: 'dashboard', label: user.role === 'siswa' ? 'Info SPP Saya' : 'Ringkasan', icon: LayoutDashboard, show: true },
    { id: 'kasir', label: 'Kasir Pembayaran', icon: CreditCard, show: canPay },
    { id: 'siswa', label: 'Data Siswa', icon: Users, show: user.role !== 'siswa' },
  ];

  const headerTitle =
    activePage === 'kas'
      ? `Arus Kas · ${kasSubTab === 'pengeluaran' ? 'Pengeluaran' : 'Pemasukan'}`
      : activePage === 'laporan'
        ? `Laporan · ${LAPORAN_SUB_ITEMS.find((l) => l.id === laporanTab)?.label || 'Keseluruhan'}`
        : activePage === 'settings'
          ? `Pengaturan · ${SETTINGS_LABELS[settingsTab] || 'Pengaturan'}`
          : activePage === 'sync'
            ? 'Sinkronisasi'
            : topNavItems.find((n) => n.id === activePage)?.label || brandAppName;

  const isEffectivelyOffline = !browserOnline || syncStatus?.offline_simulation || syncStatus?.last_status === 'offline';
  const pendingTotal = (syncStatus?.pending_count || 0) + (syncStatus?.failed_count || 0);
  const progressDone = syncStatus?.progress_done || 0;
  const progressTotal = syncStatus?.progress_total || 0;
  const progressPct = progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0;
  const isSyncPaused = Boolean(syncStatus?.is_paused);
  const canPauseSync = syncStatus?.sync_mode === 'push' || syncStatus?.sync_mode === 'snapshot';
  const syncEtaText = isSyncPaused ? 'Dijeda' : formatEta(syncStatus?.eta_seconds);
  const isHeavySyncMode =
    syncStatus?.sync_mode === 'snapshot' || syncStatus?.sync_mode === 'restore';
  const syncModeLabel =
    syncStatus?.sync_mode === 'snapshot'
      ? 'Upload Ulang Snapshot'
      : syncStatus?.sync_mode === 'restore'
        ? 'Pemulihan dari Cloud'
        : syncStatus?.sync_mode === 'pull'
          ? 'Tarik Data Cloud'
          : syncStatus?.auto_sync_enabled
            ? 'Otomatis / Manual'
            : 'Manual';

  const handleToggleSyncPause = async () => {
    try {
      const endpoint = isSyncPaused ? '/api/sync/resume' : '/api/sync/pause';
      const res = await apiFetch<{ ok: boolean; status: SyncStatus }>(endpoint, { method: 'POST' });
      if (res.status) setSyncStatus(res.status);
    } catch {
      void refreshSyncStatus();
    }
  };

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

  const selectLaporanSub = (cat: ReportCategory, closeDrawer = false) => {
    setLaporanTab(cat);
    setActivePage('laporan');
    setLaporanOpen(true);
    if (closeDrawer) setMobileMenuOpen(false);
  };

  const selectSettingsSub = (tab: SettingsTab, closeDrawer = false) => {
    setSettingsTab(tab);
    setActivePage('settings');
    setSettingsOpen(true);
    if (closeDrawer) setMobileMenuOpen(false);
  };

  const renderSidebarNav = (closeOnSelect: boolean) => (
    <nav className="ks-sidebar-scroll flex-1 space-y-1 overflow-y-auto px-3 py-3">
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
                  ? 'bg-white text-indigo-950 shadow-sm'
                  : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 transition-colors duration-200 ${active ? 'text-teal-600' : 'text-blue-200/80'}`} />
              <span className="truncate">{n.label}</span>
            </button>
          );
        })}

      {/* Arus Kas expandable submenu */}
      {canViewKas && (
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => setArusKasOpen((prev) => !prev)}
            aria-expanded={arusKasOpen}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
              activePage === 'kas'
                ? 'bg-white/15 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]'
                : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Wallet className={`h-4 w-4 shrink-0 ${activePage === 'kas' ? 'text-teal-300' : 'text-blue-200/80'}`} />
              <span className="truncate">Arus Kas</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-blue-200/70 transition-transform duration-200 ease-in-out ${
                arusKasOpen ? 'rotate-180 text-white' : ''
              }`}
            />
          </button>

          <div className="ks-collapse" data-open={arusKasOpen ? 'true' : 'false'}>
            <div>
              <div className="ml-4 mt-1 space-y-0.5 border-l border-white/15 pl-3">
                <button
                  type="button"
                  onClick={() => selectKasSub('pengeluaran', closeOnSelect)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                    activePage === 'kas' && kasSubTab === 'pengeluaran'
                      ? 'bg-white text-indigo-950 shadow-sm'
                      : 'text-blue-100/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <ArrowUpCircle className={`h-3.5 w-3.5 shrink-0 ${activePage === 'kas' && kasSubTab === 'pengeluaran' ? 'text-indigo-700' : ''}`} />
                  <span>Pengeluaran</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectKasSub('pemasukan', closeOnSelect)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                    activePage === 'kas' && kasSubTab === 'pemasukan'
                      ? 'bg-white text-indigo-950 shadow-sm'
                      : 'text-blue-100/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <ArrowDownCircle className={`h-3.5 w-3.5 shrink-0 ${activePage === 'kas' && kasSubTab === 'pemasukan' ? 'text-teal-600' : ''}`} />
                  <span>Pemasukan</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Laporan expandable submenu */}
      {canViewLaporan && (
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => setLaporanOpen((prev) => !prev)}
            aria-expanded={laporanOpen}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
              activePage === 'laporan'
                ? 'bg-white/15 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]'
                : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <FileText className={`h-4 w-4 shrink-0 ${activePage === 'laporan' ? 'text-teal-300' : 'text-blue-200/80'}`} />
              <span className="truncate">Laporan</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-blue-200/70 transition-transform duration-200 ease-in-out ${
                laporanOpen ? 'rotate-180 text-white' : ''
              }`}
            />
          </button>

          <div className="ks-collapse" data-open={laporanOpen ? 'true' : 'false'}>
            <div>
              <div className="ml-4 mt-1 space-y-0.5 border-l border-white/15 pl-3">
                {LAPORAN_SUB_ITEMS.map((sub) => {
                  const active = activePage === 'laporan' && laporanTab === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => selectLaporanSub(sub.id, closeOnSelect)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                        active
                          ? 'bg-white text-indigo-950 shadow-sm'
                          : 'text-blue-100/80 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          active ? 'bg-teal-600' : 'bg-blue-200/45'
                        }`}
                      />
                      <span className="truncate">{sub.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sinkronisasi */}
      {canViewSync && (
        <button
          type="button"
          onClick={() => {
            setActivePage('sync');
            if (closeOnSelect) setMobileMenuOpen(false);
          }}
          className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
            activePage === 'sync'
              ? 'bg-white text-indigo-950 shadow-sm'
              : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
          }`}
        >
          <span className="flex items-center gap-3 min-w-0">
            <RefreshCw
              className={`h-4 w-4 shrink-0 ${
                isActivelySyncing ? 'animate-spin' : ''
              } ${activePage === 'sync' ? 'text-teal-600' : 'text-blue-200/80'}`}
            />
            <span className="truncate">Sinkronisasi</span>
          </span>
          {isActivelySyncing ? (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                activePage === 'sync'
                  ? 'bg-indigo-100 text-indigo-800'
                  : 'bg-teal-400/25 text-teal-100'
              }`}
            >
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              {pendingTotal > 0 ? pendingTotal : '...'}
            </span>
          ) : pendingTotal > 0 ? (
            <span
              className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                activePage === 'sync'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-amber-400 text-slate-950'
              }`}
            >
              {pendingTotal}
            </span>
          ) : null}
        </button>
      )}

      {/* Pengaturan expandable submenu */}
      <div className="pt-0.5">
        <button
          type="button"
          onClick={() => setSettingsOpen((prev) => !prev)}
          aria-expanded={settingsOpen}
          className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
            activePage === 'settings'
              ? 'bg-white/15 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]'
              : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
          }`}
        >
          <span className="flex items-center gap-3 min-w-0">
            <Settings className={`h-4 w-4 shrink-0 ${activePage === 'settings' ? 'text-teal-300' : 'text-blue-200/80'}`} />
            <span className="truncate">Pengaturan</span>
          </span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-blue-200/70 transition-transform duration-200 ease-in-out ${
              settingsOpen ? 'rotate-180 text-white' : ''
            }`}
          />
        </button>

        <div className="ks-collapse" data-open={settingsOpen ? 'true' : 'false'}>
          <div>
            <div className="ml-4 mt-1 space-y-0.5 border-l border-white/15 pl-3">
              {settingsSubItems.map((sub) => {
                const SubIcon = sub.icon;
                const active = activePage === 'settings' && settingsTab === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => selectSettingsSub(sub.id, closeOnSelect)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                      active
                        ? sub.danger
                          ? 'bg-rose-500 text-white shadow-sm'
                          : 'bg-white text-indigo-950 shadow-sm'
                        : sub.danger
                          ? 'text-rose-200/90 hover:bg-rose-500/20 hover:text-rose-100'
                          : 'text-blue-100/80 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <SubIcon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active
                          ? sub.danger
                            ? 'text-white'
                            : 'text-teal-600'
                          : sub.danger
                            ? 'text-rose-300'
                            : 'text-blue-200/75'
                      }`}
                    />
                    <span className="truncate">{sub.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </nav>
  );

  const pageKey =
    activePage === 'kas'
      ? `kas-${kasSubTab}`
      : activePage === 'laporan'
        ? `laporan-${laporanTab}`
        : activePage === 'settings'
          ? `settings-${settingsTab}`
          : activePage;

  const sidebarBgStyle = {
    background: 'linear-gradient(175deg, #172554 0%, #1e3a8a 52%, #0f4c5c 100%)',
  };

  return (
    <>
      <div className="no-print flex min-h-screen bg-[#f4f6fb] text-slate-900">
        {/* Fixed Desktop Sidebar */}
        <aside
          className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[264px] lg:shrink-0 lg:flex-col lg:overflow-hidden lg:border-r lg:border-white/10 lg:shadow-[4px_0_24px_-12px_rgba(15,23,42,0.35)]"
          style={sidebarBgStyle}
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-white/10 px-4 py-4">
            <img
              src={logoSrc}
              alt={master.profile.nama_sekolah}
              referrerPolicy="no-referrer"
              className="h-10 w-10 shrink-0 rounded-xl bg-white object-contain p-0.5 shadow-sm"
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold tracking-tight text-white">{brandAppName}</div>
              <div className="truncate text-[11px] text-blue-100/80">{master.profile.nama_sekolah}</div>
            </div>
          </div>

          {renderSidebarNav(false)}

          <div className="shrink-0 border-t border-white/10 bg-black/15 p-4">
            <div className="truncate text-sm font-semibold text-white">{user.nama_lengkap}</div>
            <div className="text-xs text-blue-200/80">{ROLE_LABELS[user.role]}</div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-medium text-white transition-all duration-200 ease-in-out hover:bg-white/20"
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
              className="ks-backdrop-enter fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div
              className="ks-modal-enter relative z-50 flex h-full w-72 flex-col shadow-2xl"
              style={sidebarBgStyle}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={logoSrc}
                    alt={master.profile.nama_sekolah}
                    referrerPolicy="no-referrer"
                    className="h-9 w-9 shrink-0 rounded-lg bg-white object-contain p-0.5"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-white">{brandAppName}</div>
                    <div className="truncate text-[11px] text-blue-100/80">{master.profile.nama_sekolah}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Tutup menu"
                  className="rounded-lg border border-white/20 bg-white/10 p-1.5 text-white transition-colors hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {renderSidebarNav(true)}
              <div className="shrink-0 border-t border-white/10 bg-black/15 p-4">
                <div className="truncate text-sm font-semibold text-white">{user.nama_lengkap}</div>
                <div className="text-xs text-blue-200/80">{ROLE_LABELS[user.role]}</div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-white/20"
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
                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 shadow-xs transition-colors hover:bg-slate-50 lg:hidden"
                aria-label="Buka menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="truncate text-sm font-semibold text-slate-900">{headerTitle}</div>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
              {canViewSync && (
                <button
                  type="button"
                  onClick={() => setActivePage('sync')}
                  title="Buka halaman Sinkronisasi"
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold shadow-xs transition-all duration-200 ease-in-out whitespace-nowrap ${
                    isActivelySyncing
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                      : isEffectivelyOffline
                        ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        : pendingTotal > 0
                          ? 'border-amber-300 bg-amber-50/80 text-amber-900 hover:bg-amber-100'
                          : 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  {isActivelySyncing ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600" />
                  ) : isEffectivelyOffline ? (
                    <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  )}
                  <span>
                    {isActivelySyncing
                      ? progressTotal > 0
                        ? `Sync ${progressDone}/${progressTotal}`
                        : 'Menyinkronkan...'
                      : isEffectivelyOffline
                        ? 'Offline'
                        : 'Online'}
                  </span>
                  {pendingTotal > 0 && (
                    <span
                      className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                        isActivelySyncing
                          ? 'bg-indigo-600 text-white'
                          : 'bg-amber-500 text-white'
                      }`}
                    >
                      {pendingTotal} antrean
                    </span>
                  )}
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

          {/* Persistent warning banner for manual & automatic background sync */}
          {canViewSync && isActivelySyncing && (
            <div
              role="alert"
              className="no-print border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-amber-950 lg:px-8"
            >
              <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  {isSyncPaused ? (
                    <Pause className="h-4 w-4 shrink-0 text-amber-700" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-bold">
                        {isSyncPaused
                          ? `Sinkronisasi ${syncModeLabel} sedang dijeda — Klik Lanjutkan saat siap.`
                          : `Sinkronisasi ${syncModeLabel} sedang berjalan — Jangan tutup browser atau matikan komputer sampai selesai.`}
                      </span>
                      <span className="rounded-md bg-amber-200/80 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-amber-950">
                        {progressTotal > 0
                          ? `${progressDone.toLocaleString('id-ID')}/${progressTotal.toLocaleString('id-ID')}`
                          : `sisa ${pendingTotal.toLocaleString('id-ID')}`}
                      </span>
                      {syncEtaText && (
                        <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-amber-300">
                          {syncEtaText}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-3">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-amber-200/80">
                        {progressTotal > 0 ? (
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isSyncPaused ? 'bg-amber-500' : 'bg-gradient-to-r from-amber-600 to-indigo-600'
                            }`}
                            style={{ width: `${Math.max(8, progressPct)}%` }}
                          />
                        ) : (
                          <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-amber-600 to-indigo-600" />
                        )}
                      </div>
                      <span className="hidden max-w-60 truncate text-[11px] text-amber-900/90 sm:inline">
                        {syncStatus?.progress_message || `Sisa antrean: ${pendingTotal.toLocaleString('id-ID')}`}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {canPauseSync && (
                    <button
                      type="button"
                      onClick={() => void handleToggleSyncPause()}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        isSyncPaused
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-amber-400 bg-white text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {isSyncPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                      {isSyncPaused ? 'Lanjutkan' : 'Jeda'}
                    </button>
                  )}
                  {isHeavySyncMode && heavySyncMinimized && (
                    <button
                      type="button"
                      onClick={() => setHeavySyncMinimized(false)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100"
                    >
                      <Maximize2 className="h-3 w-3" />
                      Tampilkan Jendela
                    </button>
                  )}
                  {activePage !== 'sync' && (
                    <button
                      type="button"
                      onClick={() => setActivePage('sync')}
                      className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100"
                    >
                      Lihat Detail
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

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
                  userRole={user.role}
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
                  initialCategory={laporanTab}
                  hideCategoryTabs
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
                  activeTab={settingsTab}
                  onTabChange={setSettingsTab}
                  hideTabs
                  onMasterUpdated={() => void refreshMaster()}
                  onMigratingChange={setIsMigrating}
                />
              )}
            </div>
          </main>
        </div>
      </div>

      {/* Minimizable/closable warning modal overlay for heavy manual sync (snapshot / restore) */}
      {canViewSync &&
        isActivelySyncing &&
        isHeavySyncMode &&
        !heavySyncMinimized &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="no-print ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="heavy-sync-modal-title"
            onClick={() => setHeavySyncMinimized(true)}
          >
            <div
              className="ks-modal-enter w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="border-b border-slate-100 bg-amber-50/80 px-5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm">
                      {isSyncPaused ? <Pause className="h-5 w-5" /> : <Loader2 className="h-5 w-5 animate-spin" />}
                    </div>
                    <div className="min-w-0">
                      <h3 id="heavy-sync-modal-title" className="text-sm font-bold text-slate-900">
                        {isSyncPaused
                          ? 'Sinkronisasi Penuh Dijeda'
                          : syncStatus?.sync_mode === 'snapshot'
                            ? 'Upload Ulang Snapshot Berjalan'
                            : 'Pemulihan Data dari Cloud Berjalan'}
                      </h3>
                      <p className="text-xs text-slate-600">
                        Proses sinkronisasi penuh ke server aaPanel
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setHeavySyncMinimized(true)}
                      title="Minimize jendela (proses tetap berjalan)"
                      aria-label="Minimize jendela sinkronisasi"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-amber-200/70 hover:text-slate-800"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setHeavySyncMinimized(true)}
                      title="Tutup jendela (proses tetap berjalan)"
                      aria-label="Tutup jendela sinkronisasi"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-amber-200/70 hover:text-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
              <div className="space-y-4 p-5">
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-950">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <div className="font-bold">
                      {isSyncPaused ? 'Proses sedang dijeda sementara' : 'Jangan tutup browser atau matikan komputer!'}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900/90">
                      {isSyncPaused
                        ? 'Klik tombol Lanjutkan di bawah untuk meneruskan sisa pengiriman dari posisi terakhir.'
                        : 'Anda boleh menutup atau me-minimize jendela ini — sinkronisasi tetap berjalan aman di latar belakang sampai selesai.'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-slate-700">
                      {syncStatus?.progress_message || 'Menyinkronkan seluruh data...'}
                    </span>
                    <span className="shrink-0 font-mono font-bold tabular-nums text-indigo-700">
                      {progressTotal > 0 ? `${progressPct}%` : '...'}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                    {progressTotal > 0 ? (
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isSyncPaused ? 'bg-amber-500' : 'bg-gradient-to-r from-amber-500 to-indigo-600'
                        }`}
                        style={{ width: `${Math.max(8, progressPct)}%` }}
                      />
                    ) : (
                      <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-amber-500 to-indigo-600" />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                    <span>
                      Progres:{' '}
                      <strong className="text-slate-800">
                        {progressTotal > 0
                          ? `${progressDone.toLocaleString('id-ID')}/${progressTotal.toLocaleString('id-ID')}`
                          : 'Memproses...'}
                      </strong>
                    </span>
                    <span>
                      {syncEtaText ? `${syncEtaText} · ` : ''}Sisa antrean: {pendingTotal.toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <span className="text-[11px] text-slate-500">
                    Menutup jendela tidak membatalkan proses.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setHeavySyncMinimized(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                    >
                      <Minus className="h-3.5 w-3.5" />
                      Minimize
                    </button>
                    {canPauseSync && (
                      <button
                        type="button"
                        onClick={() => void handleToggleSyncPause()}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                          isSyncPaused
                            ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                            : 'border border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
                        }`}
                      >
                        {isSyncPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                        {isSyncPaused ? 'Lanjutkan' : 'Jeda'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Floating minimized progress widget for heavy manual sync */}
      {canViewSync &&
        isActivelySyncing &&
        isHeavySyncMode &&
        heavySyncMinimized &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="no-print fixed right-4 bottom-4 z-50 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-amber-300 bg-white shadow-xl"
            role="status"
            aria-live="polite"
          >
            <div className="space-y-2.5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white">
                    {isSyncPaused ? <Pause className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900">
                      {isSyncPaused ? 'Sync Dijeda' : syncModeLabel}
                    </div>
                    <div className="truncate text-[10px] text-slate-500">
                      {syncStatus?.progress_message || 'Berjalan di latar belakang...'}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {canPauseSync && (
                    <button
                      type="button"
                      onClick={() => void handleToggleSyncPause()}
                      title={isSyncPaused ? 'Lanjutkan sinkronisasi' : 'Jeda sinkronisasi'}
                      aria-label={isSyncPaused ? 'Lanjutkan sinkronisasi' : 'Jeda sinkronisasi'}
                      className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                        isSyncPaused
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      {isSyncPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setHeavySyncMinimized(false)}
                    title="Perbesar jendela sinkronisasi"
                    aria-label="Perbesar jendela sinkronisasi"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  {progressTotal > 0 ? (
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isSyncPaused ? 'bg-amber-500' : 'bg-gradient-to-r from-amber-500 to-indigo-600'
                      }`}
                      style={{ width: `${Math.max(8, progressPct)}%` }}
                    />
                  ) : (
                    <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-amber-500 to-indigo-600" />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 tabular-nums">
                  <span>
                    {progressTotal > 0
                      ? `${progressDone.toLocaleString('id-ID')}/${progressTotal.toLocaleString('id-ID')} (${progressPct}%)`
                      : 'Memproses...'}
                  </span>
                  <span className="font-medium text-amber-800">
                    {syncEtaText || `Sisa ${pendingTotal.toLocaleString('id-ID')}`}
                  </span>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Floating background migration widget when superadmin leaves Pengaturan -> Migrasi Data Lama */}
      {isSuperAdmin &&
        legacyBgProgress?.active &&
        !(activePage === 'settings' && settingsTab === 'migrasi') &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={`no-print fixed right-4 z-[60] w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-indigo-300 bg-white shadow-xl ${
              canViewSync && isActivelySyncing && isHeavySyncMode && heavySyncMinimized
                ? 'bottom-32'
                : 'bottom-4'
            }`}
            role="status"
            aria-live="polite"
          >
            <div className="space-y-2.5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900">
                      Migrasi Data Berjalan
                    </div>
                    <div className="truncate text-[10px] text-slate-500">
                      {legacyBgProgress.message || legacyBgProgress.current_table || 'Memproses tabel...'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => selectSettingsSub('migrasi')}
                  title="Buka jendela migrasi"
                  aria-label="Buka jendela migrasi"
                  className="flex h-7 shrink-0 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 text-[10px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
                >
                  <Maximize2 className="h-3 w-3" />
                  Buka
                </button>
              </div>
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  {legacyBgProgress.percent > 0 ? (
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500 transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(4, legacyBgProgress.percent))}%` }}
                    />
                  ) : (
                    <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500" />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 tabular-nums">
                  <span>
                    {typeof legacyBgProgress.total_rows === 'number' && legacyBgProgress.total_rows > 0
                      ? `${(legacyBgProgress.done_rows ?? 0).toLocaleString('id-ID')}/${legacyBgProgress.total_rows.toLocaleString('id-ID')} (${legacyBgProgress.percent}%)`
                      : `Tabel ${legacyBgProgress.done_tables ?? 0}/${legacyBgProgress.total_tables ?? 0} (${legacyBgProgress.percent}%)`}
                  </span>
                  {legacyBgProgress.eta_seconds != null && (
                    <span className="font-medium text-indigo-700">
                      {formatEta(legacyBgProgress.eta_seconds)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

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
