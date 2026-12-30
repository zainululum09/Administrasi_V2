import {
  ArrowDownCircle,
  ArrowUpCircle,
  ChevronDown,
  FileText,
  LayoutDashboard,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  Wallet,
  X,
} from 'lucide-react';
import { ROLE_LABELS, type UserAccount } from '../../types';
import type { ReportCategory } from '../laporan/ReportPrintTemplates';
import type { SettingsTab } from '../SettingsView';

export type PageId = 'dashboard' | 'kasir' | 'siswa' | 'kas' | 'laporan' | 'sync' | 'settings';
export type KasSubTab = 'pengeluaran' | 'pemasukan';

export const LAPORAN_SUB_ITEMS: Array<{ id: ReportCategory; label: string }> = [
  { id: 'keseluruhan', label: 'Keseluruhan' },
  { id: 'spp', label: 'Pembayaran SPP' },
  { id: 'lain', label: 'Pembayaran Lain' },
  { id: 'kas', label: 'Keluar Masuk' },
  { id: 'siswa', label: 'Data Siswa' },
];

export const SETTINGS_LABELS: Record<SettingsTab, string> = {
  profil: 'Profil & Logo',
  cetak: 'Pengaturan Cetak',
  master: 'Data Master',
  users: 'Pengguna',
  audit: 'Audit Log',
  migrasi: 'Migrasi Data Lama',
  optimasi: 'Optimasi & Arsip',
  kosongkan: 'Kosongkan Tabel',
  password: 'Ubah Password',
};

export interface TopNavItem {
  id: PageId;
  label: string;
  icon: typeof LayoutDashboard;
  show: boolean;
}

export interface SettingsSubItem {
  id: SettingsTab;
  label: string;
  icon: typeof Settings;
  danger?: boolean;
}

interface AppSidebarProps {
  logoSrc: string;
  brandAppName: string;
  schoolName: string;
  user: UserAccount;
  topNavItems: TopNavItem[];
  settingsSubItems: SettingsSubItem[];
  activePage: PageId;
  kasSubTab: KasSubTab;
  laporanTab: ReportCategory;
  settingsTab: SettingsTab;
  canViewKas: boolean;
  canViewLaporan: boolean;
  canViewSync: boolean;
  arusKasOpen: boolean;
  laporanOpen: boolean;
  settingsOpen: boolean;
  isActivelySyncing: boolean;
  pendingTotal: number;
  mobileMenuOpen: boolean;
  onToggleArusKas: () => void;
  onToggleLaporan: () => void;
  onToggleSettings: () => void;
  onCloseMobileMenu: () => void;
  onSelectPage: (page: PageId, closeDrawer: boolean) => void;
  onSelectKasSub: (sub: KasSubTab, closeDrawer: boolean) => void;
  onSelectLaporanSub: (cat: ReportCategory, closeDrawer: boolean) => void;
  onSelectSettingsSub: (tab: SettingsTab, closeDrawer: boolean) => void;
  onLogout: () => void;
}

const SIDEBAR_BG_STYLE = {
  background: 'linear-gradient(175deg, #172554 0%, #1e3a8a 52%, #0f4c5c 100%)',
};

export function AppSidebar({
  logoSrc,
  brandAppName,
  schoolName,
  user,
  topNavItems,
  settingsSubItems,
  activePage,
  kasSubTab,
  laporanTab,
  settingsTab,
  canViewKas,
  canViewLaporan,
  canViewSync,
  arusKasOpen,
  laporanOpen,
  settingsOpen,
  isActivelySyncing,
  pendingTotal,
  mobileMenuOpen,
  onToggleArusKas,
  onToggleLaporan,
  onToggleSettings,
  onCloseMobileMenu,
  onSelectPage,
  onSelectKasSub,
  onSelectLaporanSub,
  onSelectSettingsSub,
  onLogout,
}: AppSidebarProps) {
  const renderNav = (closeOnSelect: boolean) => (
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
              onClick={() => onSelectPage(n.id, closeOnSelect)}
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
            onClick={onToggleArusKas}
            aria-expanded={arusKasOpen}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
              activePage === 'kas'
                ? 'bg-white/15 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]'
                : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="flex min-w-0 items-center gap-3">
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
                  onClick={() => onSelectKasSub('pengeluaran', closeOnSelect)}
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
                  onClick={() => onSelectKasSub('pemasukan', closeOnSelect)}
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
            onClick={onToggleLaporan}
            aria-expanded={laporanOpen}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
              activePage === 'laporan'
                ? 'bg-white/15 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]'
                : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="flex min-w-0 items-center gap-3">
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
                      onClick={() => onSelectLaporanSub(sub.id, closeOnSelect)}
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
          onClick={() => onSelectPage('sync', closeOnSelect)}
          className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
            activePage === 'sync'
              ? 'bg-white text-indigo-950 shadow-sm'
              : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
          }`}
        >
          <span className="flex min-w-0 items-center gap-3">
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
          onClick={onToggleSettings}
          aria-expanded={settingsOpen}
          className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
            activePage === 'settings'
              ? 'bg-white/15 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]'
              : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
          }`}
        >
          <span className="flex min-w-0 items-center gap-3">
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
                    onClick={() => onSelectSettingsSub(sub.id, closeOnSelect)}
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

  const renderUserFooter = () => (
    <div className="shrink-0 border-t border-white/10 bg-black/15 p-4">
      <div className="truncate text-sm font-semibold text-white">{user.nama_lengkap}</div>
      <div className="text-xs text-blue-200/80">{ROLE_LABELS[user.role]}</div>
      <button
        type="button"
        onClick={onLogout}
        className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-medium text-white transition-all duration-200 ease-in-out hover:bg-white/20"
      >
        <LogOut className="h-3.5 w-3.5" />
        Keluar
      </button>
    </div>
  );

  return (
    <>
      {/* Fixed Desktop Sidebar */}
      <aside
        className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[264px] lg:shrink-0 lg:flex-col lg:overflow-hidden lg:border-r lg:border-white/10 lg:shadow-[4px_0_24px_-12px_rgba(15,23,42,0.35)]"
        style={SIDEBAR_BG_STYLE}
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-white/10 px-4 py-4">
          <img
            src={logoSrc}
            alt={schoolName}
            referrerPolicy="no-referrer"
            className="h-10 w-10 shrink-0 rounded-xl bg-white object-contain p-0.5 shadow-sm"
          />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold tracking-tight text-white">{brandAppName}</div>
            <div className="truncate text-[11px] text-blue-100/80">{schoolName}</div>
          </div>
        </div>
        {renderNav(false)}
        {renderUserFooter()}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="ks-backdrop-enter fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={onCloseMobileMenu}
          />
          <div
            className="ks-modal-enter relative z-50 flex h-full w-72 flex-col shadow-2xl"
            style={SIDEBAR_BG_STYLE}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src={logoSrc}
                  alt={schoolName}
                  referrerPolicy="no-referrer"
                  className="h-9 w-9 shrink-0 rounded-lg bg-white object-contain p-0.5"
                />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white">{brandAppName}</div>
                  <div className="truncate text-[11px] text-blue-100/80">{schoolName}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={onCloseMobileMenu}
                aria-label="Tutup menu"
                className="rounded-lg border border-white/20 bg-white/10 p-1.5 text-white transition-colors hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderNav(true)}
            {renderUserFooter()}
          </div>
        </div>
      )}
    </>
  );
}
