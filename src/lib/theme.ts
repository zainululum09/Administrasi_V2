import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

export type SidebarThemeId =
  | 'ocean'
  | 'sky'
  | 'emerald'
  | 'leaf'
  | 'violet'
  | 'magenta'
  | 'crimson'
  | 'orange'
  | 'gold'
  | 'light';

export interface SidebarThemeOption {
  id: SidebarThemeId;
  label: string;
  gradient: string;
  swatch: string;
  iconAccent: string;
  /** WCAG-safe accent color for text & icons on light neutral surfaces */
  textAccent?: string;
  /** WCAG-safe accent color for text & icons on dark neutral surfaces */
  textAccentDark?: string;
  /** True for bright/light sidebar backgrounds that use dark ink for contrast */
  isLight?: boolean;
  /** Background color for active nav pill (defaults to white on vivid sidebars) */
  activeBg?: string;
  /** Text color for active nav pill (defaults to dark slate on vivid sidebars) */
  activeText?: string;
  /** Subtle icon/feature accent for light or brand panels */
  softAccent?: string;
}

export const SIDEBAR_THEMES: SidebarThemeOption[] = [
  {
    id: 'ocean',
    label: 'Biru Royal',
    gradient: 'linear-gradient(170deg, #1e3a8a 0%, #1d4ed8 56%, #0369a1 100%)',
    swatch: 'linear-gradient(135deg, #1e40af 0%, #0284c7 100%)',
    iconAccent: '#1d4ed8',
    textAccent: '#1d4ed8',
    textAccentDark: '#93c5fd',
    softAccent: '#bae6fd',
  },
  {
    id: 'sky',
    label: 'Biru Laut',
    gradient: 'linear-gradient(170deg, #0c4a6e 0%, #0369a1 56%, #0f766e 100%)',
    swatch: 'linear-gradient(135deg, #0284c7 0%, #0d9488 100%)',
    iconAccent: '#0369a1',
    textAccent: '#0369a1',
    textAccentDark: '#7dd3fc',
    softAccent: '#cffafe',
  },
  {
    id: 'emerald',
    label: 'Hijau Zamrud',
    gradient: 'linear-gradient(170deg, #065f46 0%, #047857 56%, #0f766e 100%)',
    swatch: 'linear-gradient(135deg, #059669 0%, #0d9488 100%)',
    iconAccent: '#047857',
    textAccent: '#047857',
    textAccentDark: '#6ee7b7',
    softAccent: '#a7f3d0',
  },
  {
    id: 'leaf',
    label: 'Hijau Botani',
    gradient: 'linear-gradient(170deg, #14532d 0%, #15803d 56%, #3f6212 100%)',
    swatch: 'linear-gradient(135deg, #15803d 0%, #65a30d 100%)',
    iconAccent: '#15803d',
    textAccent: '#15803d',
    textAccentDark: '#86efac',
    softAccent: '#d9f99d',
  },
  {
    id: 'violet',
    label: 'Ungu Elegan',
    gradient: 'linear-gradient(170deg, #4c1d95 0%, #6d28d9 58%, #7e22ce 100%)',
    swatch: 'linear-gradient(135deg, #6d28d9 0%, #9333ea 100%)',
    iconAccent: '#6d28d9',
    textAccent: '#6d28d9',
    textAccentDark: '#c4b5fd',
    softAccent: '#e9d5ff',
  },
  {
    id: 'magenta',
    label: 'Merah Berry',
    gradient: 'linear-gradient(170deg, #831843 0%, #9d174d 56%, #be123c 100%)',
    swatch: 'linear-gradient(135deg, #be185d 0%, #e11d48 100%)',
    iconAccent: '#be185d',
    textAccent: '#be185d',
    textAccentDark: '#f9a8d4',
    softAccent: '#fbcfe8',
  },
  {
    id: 'crimson',
    label: 'Merah Marun',
    gradient: 'linear-gradient(170deg, #7f1d1d 0%, #991b1b 56%, #b45309 100%)',
    swatch: 'linear-gradient(135deg, #b91c1c 0%, #d97706 100%)',
    iconAccent: '#b91c1c',
    textAccent: '#b91c1c',
    textAccentDark: '#fca5a5',
    softAccent: '#fecaca',
  },
  {
    id: 'orange',
    label: 'Oranye Terakota',
    gradient: 'linear-gradient(170deg, #7c2d12 0%, #c2410c 56%, #b45309 100%)',
    swatch: 'linear-gradient(135deg, #c2410c 0%, #d97706 100%)',
    iconAccent: '#c2410c',
    textAccent: '#c2410c',
    textAccentDark: '#fdba74',
    softAccent: '#fed7aa',
  },
  {
    id: 'gold',
    label: 'Kuning Emas',
    gradient: 'linear-gradient(170deg, #fef3c7 0%, #fde047 52%, #f59e0b 100%)',
    swatch: 'linear-gradient(135deg, #fde047 0%, #d97706 100%)',
    iconAccent: '#b45309',
    textAccent: '#b45309',
    textAccentDark: '#fcd34d',
    isLight: true,
    activeBg: '#1c1917',
    activeText: '#ffffff',
    softAccent: '#78350f',
  },
  {
    id: 'light',
    label: 'Putih Bersih',
    gradient: 'linear-gradient(175deg, #ffffff 0%, #f8fafc 60%, #edf1f5 100%)',
    swatch: 'linear-gradient(135deg, #ffffff 0%, #cbd5e1 100%)',
    iconAccent: '#1e3a8a',
    textAccent: '#1e3a8a',
    textAccentDark: '#93c5fd',
    isLight: true,
    activeBg: '#1e3a8a',
    activeText: '#ffffff',
    softAccent: '#1e3a8a',
  },
];

const STORAGE_KEY = 'ks_theme_mode';
const SIDEBAR_STORAGE_KEY = 'ks_sidebar_theme';

function isThemeMode(value: string | null): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

function isSidebarThemeId(value: string | null): value is SidebarThemeId {
  return SIDEBAR_THEMES.some((t) => t.id === value);
}

export function getSidebarThemeOption(id: SidebarThemeId): SidebarThemeOption {
  return SIDEBAR_THEMES.find((t) => t.id === id) || SIDEBAR_THEMES[0];
}

export function getStoredSidebarTheme(): SidebarThemeId {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    return isSidebarThemeId(raw) ? raw : 'ocean';
  } catch {
    return 'ocean';
  }
}

export function applySidebarTheme(id: SidebarThemeId): SidebarThemeOption {
  const option = getSidebarThemeOption(id);
  const root = document.documentElement;
  const isLight = Boolean(option.isLight);
  const isGold = option.id === 'gold';
  const primaryBg = isGold
    ? 'linear-gradient(135deg, #facc15 0%, #f59e0b 100%)'
    : isLight
      ? 'linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 100%)'
      : option.gradient;
  const primarySolid = isGold ? '#f59e0b' : isLight ? '#1e3a8a' : option.iconAccent;
  const primaryFg = isGold ? '#1c1917' : '#ffffff';
  const accentTextLight = option.textAccent || primarySolid;
  const accentTextDark = option.textAccentDark || '#93c5fd';

  root.dataset.sidebarTheme = option.id;
  root.style.setProperty('--ks-sidebar-bg', option.gradient);
  root.style.setProperty('--ks-sidebar-fg', isLight ? '#0f172a' : '#ffffff');
  root.style.setProperty('--ks-sidebar-fg-muted', isLight ? '#475569' : 'rgba(255, 255, 255, 0.82)');
  root.style.setProperty('--ks-sidebar-border', isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.16)');
  root.style.setProperty('--ks-sidebar-control-bg', isLight ? 'rgba(15, 23, 42, 0.05)' : 'rgba(255, 255, 255, 0.12)');
  root.style.setProperty('--ks-sidebar-control-hover', isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.22)');
  root.style.setProperty('--ks-sidebar-icon-bg', isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.18)');
  root.style.setProperty('--ks-sidebar-icon-fg', isLight ? '#0f172a' : '#ffffff');
  root.style.setProperty('--ks-primary-bg', primaryBg);
  root.style.setProperty('--ks-primary-solid', primarySolid);
  root.style.setProperty('--ks-primary-fg', primaryFg);
  root.style.setProperty('--ks-accent', primarySolid);
  root.style.setProperty('--ks-accent-text-light', accentTextLight);
  root.style.setProperty('--ks-accent-text-dark', accentTextDark);
  root.style.setProperty('--ks-kpi-theme-muted', isGold ? 'rgba(28, 25, 23, 0.78)' : 'rgba(255, 255, 255, 0.86)');
  root.style.setProperty('--ks-kpi-theme-icon-bg', isGold ? 'rgba(28, 25, 23, 0.12)' : 'rgba(255, 255, 255, 0.2)');
  root.style.setProperty('--ks-kpi-theme-icon-fg', isGold ? '#1c1917' : '#ffffff');
  root.style.setProperty('--ks-kpi-theme-border', isGold ? 'rgba(180, 83, 9, 0.35)' : 'rgba(255, 255, 255, 0.18)');
  root.style.setProperty('--ks-kpi-theme-divider', isGold ? 'rgba(28, 25, 23, 0.35)' : 'rgba(255, 255, 255, 0.45)');
  root.style.setProperty('--ks-kpi-theme-pos', isGold ? '#065f46' : '#ffffff');
  root.style.setProperty('--ks-kpi-theme-neg', isGold ? '#9f1239' : '#ffffff');
  return option;
}

export function getStoredThemeMode(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return isThemeMode(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') return getSystemPrefersDark() ? 'dark' : 'light';
  return mode;
}

export function applyTheme(mode: ThemeMode): 'light' | 'dark' {
  const resolved = resolveTheme(mode);
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.dataset.theme = resolved;
  root.dataset.themeMode = mode;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? '#0b1220' : '#1e3a8a');
  }
  return resolved;
}

export function useTheme() {
  const [mode, setModeState] = useState<ThemeMode>(() => getStoredThemeMode());
  const [resolved, setResolved] = useState<'light' | 'dark'>(() => resolveTheme(getStoredThemeMode()));

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage quota / privacy mode errors
    }
    setResolved(applyTheme(next));
  }, []);

  useEffect(() => {
    setResolved(applyTheme(mode));
    if (mode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setResolved(applyTheme('system'));
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [mode]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      const next = isThemeMode(e.newValue) ? e.newValue : 'system';
      setModeState(next);
      setResolved(applyTheme(next));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  return { mode, resolved, setMode };
}

export function useSidebarTheme() {
  const [sidebarThemeId, setSidebarThemeIdState] = useState<SidebarThemeId>(() => getStoredSidebarTheme());

  const setSidebarThemeId = useCallback((next: SidebarThemeId) => {
    setSidebarThemeIdState(next);
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next);
    } catch {
      // ignore storage quota / privacy mode errors
    }
    applySidebarTheme(next);
  }, []);

  useEffect(() => {
    applySidebarTheme(sidebarThemeId);
  }, [sidebarThemeId]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SIDEBAR_STORAGE_KEY) return;
      const next = isSidebarThemeId(e.newValue) ? e.newValue : 'ocean';
      setSidebarThemeIdState(next);
      applySidebarTheme(next);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const sidebarTheme = getSidebarThemeOption(sidebarThemeId);

  return { sidebarThemeId, sidebarTheme, setSidebarThemeId };
}
