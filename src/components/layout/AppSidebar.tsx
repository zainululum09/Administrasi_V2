import {
  ChevronDown,
  FileText,
  LayoutDashboard,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import { getSidebarThemeOption, type SidebarThemeId } from '../../lib/theme';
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
  laporanTab: ReportCategory;
  settingsTab: SettingsTab;
  canViewLaporan: boolean;
  canViewSync: boolean;
  laporanOpen: boolean;
  settingsOpen: boolean;
  isActivelySyncing: boolean;
  pendingTotal: number;
  mobileMenuOpen: boolean;
  sidebarThemeId: SidebarThemeId;
  onToggleLaporan: () => void;
  onToggleSettings: () => void;
  onCloseMobileMenu: () => void;
  onSelectPage: (page: PageId, closeDrawer: boolean) => void;
  onSelectLaporanSub: (cat: ReportCategory, closeDrawer: boolean) => void;
  onSelectSettingsSub: (tab: SettingsTab, closeDrawer: boolean) => void;
  onLogout: () => void;
}

export function AppSidebar({
  logoSrc,
  brandAppName,
  schoolName,
  user,
  topNavItems,
  settingsSubItems,
  activePage,
  laporanTab,
  settingsTab,
  canViewLaporan,
  canViewSync,
  laporanOpen,
  settingsOpen,
  isActivelySyncing,
  pendingTotal,
  mobileMenuOpen,
  sidebarThemeId,
  onToggleLaporan,
  onToggleSettings,
  onCloseMobileMenu,
  onSelectPage,
  onSelectLaporanSub,
  onSelectSettingsSub,
  onLogout,
}: AppSidebarProps) {
  const currentSidebarTheme = getSidebarThemeOption(sidebarThemeId);
  const isLight = Boolean(currentSidebarTheme.isLight);
  const sidebarBgStyle = { background: currentSidebarTheme.gradient };
  const activePillStyle = {
    backgroundColor: currentSidebarTheme.activeBg || '#ffffff',
    color: currentSidebarTheme.activeText || '#0f172a',
  };

  const navInactiveCls = isLight
    ? 'text-slate-800 hover:bg-slate-900/[0.06] hover:text-slate-950'
    : 'text-white/95 hover:bg-white/15 hover:text-white';
  const navIconInactiveCls = isLight ? 'text-slate-700' : 'text-white/85';
  const navGroupActiveCls = isLight
    ? 'bg-slate-900/[0.08] text-slate-950 shadow-[inset_0_0_0_1px_rgba(15,23,42,0.12)]'
    : 'bg-white/20 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.22)]';
  const subRailCls = isLight ? 'border-slate-900/15' : 'border-white/25';
  const subInactiveCls = isLight
    ? 'text-slate-700 hover:bg-slate-900/[0.06] hover:text-slate-950'
    : 'text-white/90 hover:bg-white/15 hover:text-white';
  const chevronCls = isLight ? 'text-slate-700' : 'text-white/80';
  const headerBorderCls = isLight ? 'border-slate-900/10' : 'border-white/15';
  const brandTitleCls = isLight ? 'text-slate-900' : 'text-white';
  const brandSubCls = isLight ? 'text-slate-700' : 'text-white/85';

  const renderNav = (closeOnSelect: boolean) => (
    <nav className={`${isLight ? 'ks-sidebar-scroll-light' : 'ks-sidebar-scroll'} flex-1 space-y-1 overflow-y-auto px-3 py-3`}>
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
              style={active ? activePillStyle : undefined}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                active ? 'shadow-sm' : navInactiveCls
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 transition-colors duration-200 ${active ? '' : navIconInactiveCls}`}
                style={active ? { color: currentSidebarTheme.iconAccent } : undefined}
              />
              <span className="truncate">{n.label}</span>
            </button>
          );
        })}

      {/* Laporan expandable submenu */}
      {canViewLaporan && (
        <div className="pt-0.5">
          <button
            type="button"
            onClick={onToggleLaporan}
            aria-expanded={laporanOpen}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
              activePage === 'laporan' ? navGroupActiveCls : navInactiveCls
            }`}
          >
            <span className="flex min-w-0 items-center gap-3">
              <FileText
                className={`h-4 w-4 shrink-0 ${activePage === 'laporan' ? '' : navIconInactiveCls}`}
                style={activePage === 'laporan' ? { color: currentSidebarTheme.softAccent } : undefined}
              />
              <span className="truncate">Laporan</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform duration-200 ease-in-out ${chevronCls} ${
                laporanOpen ? (isLight ? 'rotate-180 text-slate-950' : 'rotate-180 text-white') : ''
              }`}
            />
          </button>

          <div className="ks-collapse" data-open={laporanOpen ? 'true' : 'false'}>
            <div>
              <div className={`ml-4 mt-1 space-y-0.5 border-l pl-3 ${subRailCls}`}>
                {LAPORAN_SUB_ITEMS.map((sub) => {
                  const active = activePage === 'laporan' && laporanTab === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => onSelectLaporanSub(sub.id, closeOnSelect)}
                      style={active ? activePillStyle : undefined}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                        active ? 'shadow-sm' : subInactiveCls
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          active ? '' : isLight ? 'bg-slate-900/30' : 'bg-white/55'
                        }`}
                        style={active ? { backgroundColor: currentSidebarTheme.iconAccent } : undefined}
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

      {/* Divider between core operations and system settings */}
      <div className={`my-2 border-t ${headerBorderCls}`} />

      {/* Sinkronisasi */}
      {canViewSync && (
        <button
          type="button"
          onClick={() => onSelectPage('sync', closeOnSelect)}
          style={activePage === 'sync' ? activePillStyle : undefined}
          className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
            activePage === 'sync' ? 'shadow-sm' : navInactiveCls
          }`}
        >
          <span className="flex min-w-0 items-center gap-3">
            <RefreshCw
              className={`h-4 w-4 shrink-0 ${
                isActivelySyncing ? 'animate-spin' : ''
              } ${activePage === 'sync' ? '' : navIconInactiveCls}`}
              style={activePage === 'sync' ? { color: currentSidebarTheme.iconAccent } : undefined}
            />
            <span className="truncate">Sinkronisasi</span>
          </span>
          {isActivelySyncing ? (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                activePage === 'sync'
                  ? isLight
                    ? 'bg-white/20 text-white'
                    : 'bg-indigo-100 text-indigo-800'
                  : isLight
                    ? 'bg-slate-900/15 text-slate-900'
                    : 'bg-white/25 text-white'
              }`}
            >
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              {pendingTotal > 0 ? pendingTotal : '...'}
            </span>
          ) : pendingTotal > 0 ? (
            <span
              className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                activePage === 'sync'
                  ? isLight
                    ? 'bg-amber-300 text-slate-950'
                    : 'bg-amber-100 text-amber-800'
                  : 'bg-slate-950 text-amber-300'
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
            activePage === 'settings' ? navGroupActiveCls : navInactiveCls
          }`}
        >
          <span className="flex min-w-0 items-center gap-3">
            <Settings
              className={`h-4 w-4 shrink-0 ${activePage === 'settings' ? '' : navIconInactiveCls}`}
              style={activePage === 'settings' ? { color: currentSidebarTheme.softAccent } : undefined}
            />
            <span className="truncate">Pengaturan</span>
          </span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform duration-200 ease-in-out ${chevronCls} ${
              settingsOpen ? (isLight ? 'rotate-180 text-slate-950' : 'rotate-180 text-white') : ''
            }`}
          />
        </button>

        <div className="ks-collapse" data-open={settingsOpen ? 'true' : 'false'}>
          <div>
            <div className={`ml-4 mt-1 space-y-0.5 border-l pl-3 ${subRailCls}`}>
              {settingsSubItems.map((sub) => {
                const SubIcon = sub.icon;
                const active = activePage === 'settings' && settingsTab === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => onSelectSettingsSub(sub.id, closeOnSelect)}
                    style={active && !sub.danger ? activePillStyle : undefined}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-200 ease-in-out whitespace-nowrap ${
                      active
                        ? sub.danger
                          ? 'bg-rose-600 text-white shadow-sm ring-1 ring-white/40'
                          : 'shadow-sm'
                        : sub.danger
                          ? isLight
                            ? 'text-rose-700 hover:bg-rose-600/10 hover:text-rose-800'
                            : 'text-white/95 hover:bg-black/20 hover:text-white'
                          : subInactiveCls
                    }`}
                  >
                    <SubIcon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active
                          ? sub.danger
                            ? 'text-white'
                            : ''
                          : sub.danger
                            ? isLight
                              ? 'text-rose-700'
                              : 'text-white/90'
                            : navIconInactiveCls
                      }`}
                      style={active && !sub.danger ? { color: currentSidebarTheme.iconAccent } : undefined}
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
    <div
      className={`shrink-0 border-t p-4 ${
        isLight ? 'border-slate-900/10 bg-black/[0.04]' : 'border-white/15 bg-black/15'
      }`}
    >
      <div className={`truncate text-sm font-semibold ${brandTitleCls}`}>{user.nama_lengkap}</div>
      <div className={`text-xs ${brandSubCls}`}>{ROLE_LABELS[user.role]}</div>

      <button
        type="button"
        onClick={onLogout}
        className={`mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-all duration-200 ease-in-out ${
          isLight
            ? 'border-slate-900/15 bg-white/80 text-slate-900 hover:bg-white'
            : 'border-white/25 bg-white/15 text-white hover:bg-white/25'
        }`}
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
        data-ks-brand="true"
        className={`hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[264px] lg:shrink-0 lg:flex-col lg:overflow-hidden lg:border-r lg:shadow-[4px_0_24px_-12px_rgba(15,23,42,0.28)] ${
          isLight ? 'lg:border-slate-200/90' : 'lg:border-white/15'
        }`}
        style={sidebarBgStyle}
      >
        <div className={`flex shrink-0 items-center gap-3 border-b px-4 py-4 ${headerBorderCls}`}>
          <img
            src={logoSrc}
            alt={schoolName}
            referrerPolicy="no-referrer"
            className={`h-10 w-10 shrink-0 rounded-xl bg-white object-contain p-0.5 ${
              isLight ? 'ring-1 ring-slate-200' : 'shadow-sm'
            }`}
          />
          <div className="min-w-0">
            <div className={`truncate text-sm font-bold tracking-tight ${brandTitleCls}`}>{brandAppName}</div>
            <div className={`truncate text-[11px] ${brandSubCls}`}>{schoolName}</div>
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
            data-ks-brand="true"
            className="ks-modal-enter relative z-50 flex h-full w-72 flex-col shadow-2xl"
            style={sidebarBgStyle}
          >
            <div className={`flex shrink-0 items-center justify-between border-b px-4 py-3.5 ${headerBorderCls}`}>
              <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src={logoSrc}
                  alt={schoolName}
                  referrerPolicy="no-referrer"
                  className={`h-9 w-9 shrink-0 rounded-lg bg-white object-contain p-0.5 ${
                    isLight ? 'ring-1 ring-slate-200' : ''
                  }`}
                />
                <div className="min-w-0">
                  <div className={`truncate text-sm font-bold ${brandTitleCls}`}>{brandAppName}</div>
                  <div className={`truncate text-[11px] ${brandSubCls}`}>{schoolName}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={onCloseMobileMenu}
                aria-label="Tutup menu"
                className={`rounded-lg border p-1.5 transition-colors ${
                  isLight
                    ? 'border-slate-900/15 bg-white/80 text-slate-800 hover:bg-white'
                    : 'border-white/25 bg-white/15 text-white hover:bg-white/25'
                }`}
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
