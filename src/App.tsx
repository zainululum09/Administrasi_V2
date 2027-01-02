import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  CreditCard,
  Database,
  History,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Menu,
  Pause,
  Printer,
  SlidersHorizontal,
  Trash2,
  UserCog,
  Users,
  Wallet,
  Wifi,
  WifiOff,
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
import {
  AppSidebar,
  LAPORAN_SUB_ITEMS,
  SETTINGS_LABELS,
  type KasSubTab,
  type PageId,
  type SettingsSubItem,
  type TopNavItem,
} from './components/layout/AppSidebar';
import { SyncOverlays, type LegacyBgProgress } from './components/layout/SyncOverlays';
import { LoginView } from './components/LoginView';
import { ReceiptPreviewModal, ThermalReceiptPaper } from './components/ReceiptThermal80';
import { SettingsView, type SettingsTab } from './components/SettingsView';
import { SiswaPortalView } from './components/SiswaPortalView';
import { SiswaView } from './components/SiswaView';
import { SyncView } from './components/SyncView';
import { ThemeToggle } from './components/ThemeToggle';
import { apiFetch, formatEta, resolveLogoUrl, setAuthToken, setDocumentFavicon } from './lib/api';
import { useSidebarTheme, useTheme } from './lib/theme';
import {
  DEFAULT_ROUTE,
  getAllowedSettingsTabs,
  normalizeRouteForRole,
  parseRouteFromPathname,
  syncBrowserUrl,
  type NavRouteState,
} from './lib/router';
import {
  type MasterData,
  type ReceiptData,
  type SyncStatus,
  type UserAccount,
} from './types';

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

function readInitialRoute(): NavRouteState {
  if (typeof window === 'undefined') return DEFAULT_ROUTE;
  const fromUrl = parseRouteFromPathname(window.location.pathname);
  const fromStorage = readStoredNavState();
  if (fromUrl) {
    return {
      page: fromUrl.page || fromStorage.page || DEFAULT_ROUTE.page,
      kas: fromUrl.kas || fromStorage.kas || DEFAULT_ROUTE.kas,
      laporan: fromUrl.laporan || fromStorage.laporan || DEFAULT_ROUTE.laporan,
      settings: fromUrl.settings || fromStorage.settings || DEFAULT_ROUTE.settings,
    };
  }
  return {
    page: fromStorage.page || DEFAULT_ROUTE.page,
    kas: fromStorage.kas || DEFAULT_ROUTE.kas,
    laporan: fromStorage.laporan || DEFAULT_ROUTE.laporan,
    settings: fromStorage.settings || DEFAULT_ROUTE.settings,
  };
}

export default function App() {
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const { sidebarThemeId, setSidebarThemeId } = useSidebarTheme();
  const initialNav = readInitialRoute();
  const isPopStateRef = useRef(false);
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

  const [laporanOpen, setLaporanOpen] = useState(initialNav.page === 'laporan');
  const [settingsOpen, setSettingsOpen] = useState(initialNav.page === 'settings');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Browser real connectivity status
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isMigrating, setIsMigrating] = useState(false);
  const [heavySyncModalMode, setHeavySyncModalMode] = useState<'open' | 'minimized' | 'closed'>('open');
  const prevHeavySyncRunningRef = useRef(false);
  const [legacyBgDismissed, setLegacyBgDismissed] = useState(false);
  const prevLegacyBgActiveRef = useRef(false);
  const [legacyBgProgress, setLegacyBgProgress] = useState<LegacyBgProgress | null>(null);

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

  // Persist non-sensitive UI navigation state & keep browser URL synchronized
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        NAV_STATE_KEY,
        JSON.stringify({ page: activePage, kas: kasSubTab, laporan: laporanTab, settings: settingsTab })
      );
    } catch {
      // ignore storage errors
    }
    if (!user) return;
    if (isPopStateRef.current) {
      isPopStateRef.current = false;
      return;
    }
    syncBrowserUrl({ page: activePage, kas: kasSubTab, laporan: laporanTab, settings: settingsTab });
  }, [user, activePage, kasSubTab, laporanTab, settingsTab]);

  // Handle browser Back / Forward buttons
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseRouteFromPathname(window.location.pathname);
      const next: NavRouteState = {
        page: parsed?.page || DEFAULT_ROUTE.page,
        kas: parsed?.kas || kasSubTab,
        laporan: parsed?.laporan || laporanTab,
        settings: parsed?.settings || settingsTab,
      };
      const safe = user ? normalizeRouteForRole(next, user.role) : next;
      isPopStateRef.current = true;
      setActivePage(safe.page);
      setKasSubTab(safe.kas);
      setLaporanTab(safe.laporan);
      setSettingsTab(safe.settings);
      setLaporanOpen(safe.page === 'laporan');
      setSettingsOpen(safe.page === 'settings');
      if (user) {
        syncBrowserUrl(safe, true);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [user, kasSubTab, laporanTab, settingsTab]);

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

  // Keep route and settingsTab valid for the current user role after session restore / direct URL entry
  useEffect(() => {
    if (!user) return;
    const current: NavRouteState = {
      page: activePage,
      kas: kasSubTab,
      laporan: laporanTab,
      settings: settingsTab,
    };
    const safe = normalizeRouteForRole(current, user.role);
    if (safe.page !== activePage) setActivePage(safe.page);
    if (safe.settings !== settingsTab) setSettingsTab(safe.settings);
    if (safe.page !== activePage || safe.settings !== settingsTab) {
      syncBrowserUrl(safe, true);
    }
  }, [user, activePage, kasSubTab, laporanTab, settingsTab]);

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
      setHeavySyncModalMode('open');
    } else if (!isHeavySyncRunning && prevHeavySyncRunningRef.current) {
      setHeavySyncModalMode('open');
    }
    prevHeavySyncRunningRef.current = isHeavySyncRunning;
  }, [isHeavySyncRunning]);

  // Allow Escape key to close the heavy sync modal without canceling
  useEffect(() => {
    if (!isHeavySyncRunning || heavySyncModalMode !== 'open') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHeavySyncModalMode('closed');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isHeavySyncRunning, heavySyncModalMode]);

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
    if (hasLegacyBgActive && !prevLegacyBgActiveRef.current) {
      setLegacyBgDismissed(false);
    } else if (!hasLegacyBgActive && prevLegacyBgActiveRef.current) {
      setLegacyBgDismissed(false);
    }
    prevLegacyBgActiveRef.current = hasLegacyBgActive;
  }, [hasLegacyBgActive]);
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
    syncBrowserUrl(DEFAULT_ROUTE, true);
    try {
      window.sessionStorage.removeItem(NAV_STATE_KEY);
    } catch {
      // ignore
    }
  };

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f5f6f8] text-sm text-slate-500">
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
          const fromUrl = parseRouteFromPathname(window.location.pathname);
          const next = normalizeRouteForRole(
            {
              page: fromUrl?.page || (u.role === 'ttusaha' ? 'siswa' : 'dashboard'),
              kas: fromUrl?.kas || kasSubTab,
              laporan: fromUrl?.laporan || laporanTab,
              settings: fromUrl?.settings || getAllowedSettingsTabs(u.role)[0],
            },
            u.role
          );
          setActivePage(next.page);
          setKasSubTab(next.kas);
          setLaporanTab(next.laporan);
          setSettingsTab(next.settings);
          setLaporanOpen(next.page === 'laporan');
          setSettingsOpen(next.page === 'settings');
          syncBrowserUrl(next, true);
        }}
      />
    );
  }

  if (!master) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f5f6f8] text-sm text-slate-500">
        Menyiapkan data sekolah...
      </div>
    );
  }

  // Role permissions
  const isSuperAdmin = user.role === 'superadmin';
  const canPay = ['superadmin', 'admin', 'bendahara'].includes(user.role);
  const canEditSiswa = ['superadmin', 'admin', 'ttusaha'].includes(user.role);
  const canCreateSiswa = ['superadmin', 'admin', 'ttusaha', 'bendahara'].includes(user.role);
  const canViewKas = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canEditKas = ['superadmin', 'admin', 'bendahara'].includes(user.role);
  const canViewLaporan = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canViewSync = ['superadmin', 'admin', 'bendahara', 'kepsek'].includes(user.role);
  const canConfigSync = ['superadmin', 'admin'].includes(user.role);
  const canManageUsers = ['superadmin', 'admin'].includes(user.role);
  const canViewAudit = ['superadmin', 'admin', 'kepsek'].includes(user.role);

  const logoSrc = resolveLogoUrl(master.profile.logo_url);
  const brandAppName = master.profile.app_name || appName || 'KasSekolah';

  const settingsSubItems: SettingsSubItem[] = [
    ...(isSuperAdmin ? [{ id: 'profil' as SettingsTab, label: 'Profil & Logo', icon: Building2 }] : []),
    ...(canManageUsers
      ? [
          { id: 'cetak' as SettingsTab, label: 'Pengaturan Cetak', icon: Printer },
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

  const topNavItems: TopNavItem[] = [
    { id: 'dashboard', label: user.role === 'siswa' ? 'Info SPP Saya' : 'Dashboard', icon: LayoutDashboard, show: true },
    { id: 'kasir', label: 'Kasir Pembayaran', icon: CreditCard, show: canPay },
    { id: 'siswa', label: 'Data Siswa', icon: Users, show: user.role !== 'siswa' },
    { id: 'kas', label: 'Arus Kas', icon: Wallet, show: canViewKas },
  ];

  const headerSection =
    activePage === 'kas'
      ? 'Arus Kas'
      : activePage === 'laporan'
        ? 'Laporan'
        : activePage === 'settings'
          ? 'Pengaturan'
          : null;
  const headerTitle =
    activePage === 'kas'
      ? kasSubTab === 'pengeluaran'
        ? 'Pengeluaran'
        : 'Pemasukan'
      : activePage === 'laporan'
        ? LAPORAN_SUB_ITEMS.find((l) => l.id === laporanTab)?.label || 'Keseluruhan'
        : activePage === 'settings'
          ? SETTINGS_LABELS[settingsTab] || 'Pengaturan'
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

  const selectLaporanSub = (cat: ReportCategory, closeDrawer = false) => {
    setLaporanTab(cat);
    setActivePage('laporan');
    setLaporanOpen(true);
    setSettingsOpen(false);
    if (closeDrawer) setMobileMenuOpen(false);
  };

  const selectSettingsSub = (tab: SettingsTab, closeDrawer = false) => {
    setSettingsTab(tab);
    setActivePage('settings');
    setSettingsOpen(true);
    setLaporanOpen(false);
    if (closeDrawer) setMobileMenuOpen(false);
  };

  const selectTopPage = (page: PageId, closeDrawer = false) => {
    setActivePage(page);
    setLaporanOpen(page === 'laporan');
    setSettingsOpen(page === 'settings');
    if (closeDrawer) setMobileMenuOpen(false);
  };

  const pageKey =
    activePage === 'laporan'
      ? `laporan-${laporanTab}`
      : activePage === 'settings'
        ? `settings-${settingsTab}`
        : activePage;

  return (
    <>
      <div className="no-print flex min-h-screen bg-[#f5f6f8] text-slate-900">
        <AppSidebar
          logoSrc={logoSrc}
          brandAppName={brandAppName}
          schoolName={master.profile.nama_sekolah}
          user={user}
          topNavItems={topNavItems}
          settingsSubItems={settingsSubItems}
          activePage={activePage}
          laporanTab={laporanTab}
          settingsTab={settingsTab}
          canViewLaporan={canViewLaporan}
          canViewSync={canViewSync}
          laporanOpen={laporanOpen}
          settingsOpen={settingsOpen}
          isActivelySyncing={isActivelySyncing}
          pendingTotal={pendingTotal}
          mobileMenuOpen={mobileMenuOpen}
          sidebarThemeId={sidebarThemeId}
          onToggleLaporan={() =>
            setLaporanOpen((prev) => {
              const next = !prev;
              if (next) setSettingsOpen(false);
              return next;
            })
          }
          onToggleSettings={() =>
            setSettingsOpen((prev) => {
              const next = !prev;
              if (next) setLaporanOpen(false);
              return next;
            })
          }
          onCloseMobileMenu={() => setMobileMenuOpen(false)}
          onSelectPage={selectTopPage}
          onSelectLaporanSub={selectLaporanSub}
          onSelectSettingsSub={selectSettingsSub}
          onLogout={() => void handleLogout()}
        />

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-md lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg bg-slate-100 p-1.5 text-slate-700 transition-colors hover:bg-slate-200 lg:hidden"
                aria-label="Buka menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="flex min-w-0 items-center gap-2 truncate text-sm">
                {headerSection && (
                  <>
                    <span className="hidden text-slate-500 sm:inline">{headerSection}</span>
                    <span className="hidden text-slate-300 sm:inline" aria-hidden="true">/</span>
                  </>
                )}
                <span className="truncate font-semibold text-slate-900">{headerTitle}</span>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              <ThemeToggle
                mode={themeMode}
                onChange={setThemeMode}
                sidebarThemeId={sidebarThemeId}
                onChangeSidebarTheme={setSidebarThemeId}
                compact
              />
              {canViewSync && (
                <button
                  type="button"
                  onClick={() => selectTopPage('sync')}
                  title={
                    isActivelySyncing
                      ? isSyncPaused
                        ? 'Sinkronisasi dijeda — klik untuk membuka halaman Sinkronisasi'
                        : `Sinkronisasi ${syncModeLabel} sedang berjalan — Jangan tutup browser atau matikan komputer`
                      : 'Buka halaman Sinkronisasi'
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 whitespace-nowrap ${
                    isActivelySyncing
                      ? isSyncPaused
                        ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        : 'ks-accent-soft hover:opacity-90'
                      : isEffectivelyOffline
                        ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        : pendingTotal > 0
                          ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  {isActivelySyncing ? (
                    isSyncPaused ? (
                      <Pause className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    )
                  ) : isEffectivelyOffline ? (
                    <WifiOff className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>
                    {isActivelySyncing
                      ? isSyncPaused
                        ? 'Dijeda'
                        : 'Menyinkronkan'
                      : isEffectivelyOffline
                        ? 'Offline'
                        : 'Online'}
                  </span>
                  {pendingTotal > 0 && (
                    <span className="font-mono text-[11px] font-semibold tabular-nums opacity-85">
                      · {pendingTotal}
                    </span>
                  )}
                </button>
              )}
              {canPay && activePage !== 'kasir' && (
                <button
                  type="button"
                  onClick={() => selectTopPage('kasir')}
                  className="ks-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap"
                >
                  Transaksi Baru
                </button>
              )}
            </div>
          </header>

          <main className="w-full flex-1 p-4 md:p-6 lg:p-8">
            <div key={pageKey} className="ks-page-enter">
              {activePage === 'dashboard' && user.role === 'siswa' && (
                <SiswaPortalView master={master} onPrintReceipt={openReceipt} />
              )}
              {activePage === 'dashboard' && user.role !== 'siswa' && (
                <DashboardView
                  master={master}
                  canPay={canPay}
                  onOpenKasir={() => selectTopPage('kasir')}
                  onOpenSync={() => selectTopPage('sync')}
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
                  canCreate={canCreateSiswa}
                  onSyncPendingChanged={() => void refreshSyncStatus()}
                  onMasterUpdated={() => void refreshMaster()}
                />
              )}
              {activePage === 'kas' && canViewKas && (
                <KasView
                  master={master}
                  kind={kasSubTab}
                  canEdit={canEditKas}
                  onKindChange={setKasSubTab}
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
                  onOpenSyncModal={
                    isHeavySyncMode && heavySyncModalMode !== 'open'
                      ? () => setHeavySyncModalMode('open')
                      : undefined
                  }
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
                  onCurrentUserUpdated={setUser}
                  onMigratingChange={setIsMigrating}
                />
              )}
            </div>
          </main>
        </div>
      </div>

      <SyncOverlays
        canViewSync={canViewSync}
        isSuperAdmin={isSuperAdmin}
        isActivelySyncing={isActivelySyncing}
        isHeavySyncMode={isHeavySyncMode}
        isSyncPaused={isSyncPaused}
        canPauseSync={canPauseSync}
        syncStatus={syncStatus}
        syncModeLabel={syncModeLabel}
        syncEtaText={syncEtaText}
        progressDone={progressDone}
        progressTotal={progressTotal}
        progressPct={progressPct}
        pendingTotal={pendingTotal}
        heavySyncModalMode={heavySyncModalMode}
        legacyBgProgress={legacyBgProgress}
        legacyBgDismissed={legacyBgDismissed}
        activePage={activePage}
        settingsTab={settingsTab}
        onChangeHeavySyncModalMode={setHeavySyncModalMode}
        onToggleSyncPause={() => void handleToggleSyncPause()}
        onDismissLegacyBg={() => setLegacyBgDismissed(true)}
        onOpenMigrasiSettings={() => selectSettingsSub('migrasi')}
      />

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
