import type { UserRole } from '../types';
import type { ReportCategory } from '../components/laporan/ReportPrintTemplates';
import type { KasSubTab, PageId } from '../components/layout/AppSidebar';
import type { SettingsTab } from '../components/SettingsView';

export interface NavRouteState {
  page: PageId;
  kas: KasSubTab;
  laporan: ReportCategory;
  settings: SettingsTab;
}

const VALID_KAS: ReadonlySet<string> = new Set<KasSubTab>(['pengeluaran', 'pemasukan']);
const VALID_LAPORAN: ReadonlySet<string> = new Set<ReportCategory>([
  'keseluruhan',
  'spp',
  'lain',
  'kas',
  'siswa',
]);
const VALID_SETTINGS: ReadonlySet<string> = new Set<SettingsTab>([
  'profil',
  'cetak',
  'master',
  'users',
  'audit',
  'migrasi',
  'optimasi',
  'kosongkan',
  'password',
]);

export const DEFAULT_ROUTE: NavRouteState = {
  page: 'dashboard',
  kas: 'pengeluaran',
  laporan: 'keseluruhan',
  settings: 'profil',
};

export function parseRouteFromPathname(pathname: string): Partial<NavRouteState> | null {
  const clean = pathname.replace(/\/+$/, '').trim() || '/';
  if (clean === '/') return null;

  const segments = clean.split('/').filter(Boolean).map((s) => s.toLowerCase());
  const head = segments[0];
  const sub = segments[1];

  switch (head) {
    case 'dashboard':
    case 'ringkasan':
      return { page: 'dashboard' };
    case 'kasir':
      return { page: 'kasir' };
    case 'siswa':
      return { page: 'siswa' };
    case 'kas':
      return {
        page: 'kas',
        kas: sub && VALID_KAS.has(sub) ? (sub as KasSubTab) : 'pengeluaran',
      };
    case 'laporan':
      return {
        page: 'laporan',
        laporan: sub && VALID_LAPORAN.has(sub) ? (sub as ReportCategory) : 'keseluruhan',
      };
    case 'sync':
    case 'sinkronisasi':
      return { page: 'sync' };
    case 'settings':
    case 'pengaturan':
      return {
        page: 'settings',
        settings: sub && VALID_SETTINGS.has(sub) ? (sub as SettingsTab) : 'profil',
      };
    default:
      return null;
  }
}

export function buildPathFromRoute(state: NavRouteState): string {
  switch (state.page) {
    case 'dashboard':
      return '/';
    case 'kasir':
      return '/kasir';
    case 'siswa':
      return '/siswa';
    case 'kas':
      return `/kas/${state.kas}`;
    case 'laporan':
      return `/laporan/${state.laporan}`;
    case 'sync':
      return '/sync';
    case 'settings':
      return `/settings/${state.settings}`;
  }
}

export function getAllowedSettingsTabs(role: UserRole): SettingsTab[] {
  const isSuper = role === 'superadmin';
  const canUsers = isSuper || role === 'admin';
  const canAudit = canUsers || role === 'kepsek';
  return [
    ...(isSuper ? (['profil'] as SettingsTab[]) : []),
    ...(canUsers ? (['cetak', 'master', 'users'] as SettingsTab[]) : []),
    ...(canAudit ? (['audit'] as SettingsTab[]) : []),
    ...(isSuper ? (['migrasi', 'optimasi', 'kosongkan'] as SettingsTab[]) : []),
    'password',
  ];
}

export function normalizeRouteForRole(state: NavRouteState, role: UserRole): NavRouteState {
  const allowedSettings = getAllowedSettingsTabs(role);
  const safeSettings = allowedSettings.includes(state.settings)
    ? state.settings
    : allowedSettings[0];

  const canPay = role === 'superadmin' || role === 'admin' || role === 'bendahara';
  const canViewKas = role === 'superadmin' || role === 'admin' || role === 'bendahara' || role === 'kepsek';
  const canViewLaporan = canViewKas;
  const canViewSync = canViewKas;
  const fallbackPage: PageId = role === 'ttusaha' ? 'siswa' : 'dashboard';

  let safePage: PageId = state.page;
  if (safePage === 'kasir' && !canPay) safePage = fallbackPage;
  else if (safePage === 'siswa' && role === 'siswa') safePage = 'dashboard';
  else if (safePage === 'kas' && !canViewKas) safePage = fallbackPage;
  else if (safePage === 'laporan' && !canViewLaporan) safePage = fallbackPage;
  else if (safePage === 'sync' && !canViewSync) safePage = fallbackPage;

  return {
    page: safePage,
    kas: state.kas,
    laporan: state.laporan,
    settings: safeSettings,
  };
}

export function syncBrowserUrl(state: NavRouteState, replace = false): void {
  if (typeof window === 'undefined' || !window.history) return;
  try {
    const targetPath = buildPathFromRoute(state);
    if (window.location.pathname === targetPath) return;
    if (replace) {
      window.history.replaceState(state, '', targetPath);
    } else {
      window.history.pushState(state, '', targetPath);
    }
  } catch {
    // Ignore history restrictions in sandboxed environments
  }
}
