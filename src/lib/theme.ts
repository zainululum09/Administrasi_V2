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
    gradient: 'linear-gradient(170deg, #1d4ed8 0%, #2563eb 52%, #0284c7 100%)',
    swatch: 'linear-gradient(135deg, #2563eb 0%, #06b6d4 100%)',
    iconAccent: '#1d4ed8',
    softAccent: '#bae6fd',
  },
  {
    id: 'sky',
    label: 'Biru Langit',
    gradient: 'linear-gradient(170deg, #0369a1 0%, #0284c7 52%, #0891b2 100%)',
    swatch: 'linear-gradient(135deg, #0ea5e9 0%, #22d3ee 100%)',
    iconAccent: '#0284c7',
    softAccent: '#cffafe',
  },
  {
    id: 'emerald',
    label: 'Hijau Zamrud',
    gradient: 'linear-gradient(170deg, #047857 0%, #059669 52%, #0d9488 100%)',
    swatch: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)',
    iconAccent: '#059669',
    softAccent: '#a7f3d0',
  },
  {
    id: 'leaf',
    label: 'Hijau Daun',
    gradient: 'linear-gradient(170deg, #15803d 0%, #16a34a 52%, #4d7c0f 100%)',
    swatch: 'linear-gradient(135deg, #16a34a 0%, #84cc16 100%)',
    iconAccent: '#15803d',
    softAccent: '#d9f99d',
  },
  {
    id: 'violet',
    label: 'Ungu Cerah',
    gradient: 'linear-gradient(170deg, #6d28d9 0%, #7c3aed 52%, #9333ea 100%)',
    swatch: 'linear-gradient(135deg, #7c3aed 0%, #a855f7 100%)',
    iconAccent: '#7c3aed',
    softAccent: '#e9d5ff',
  },
  {
    id: 'magenta',
    label: 'Merah Fusia',
    gradient: 'linear-gradient(170deg, #be185d 0%, #db2777 52%, #e11d48 100%)',
    swatch: 'linear-gradient(135deg, #ec4899 0%, #f43f5e 100%)',
    iconAccent: '#db2777',
    softAccent: '#fbcfe8',
  },
  {
    id: 'crimson',
    label: 'Merah Terang',
    gradient: 'linear-gradient(170deg, #b91c1c 0%, #dc2626 52%, #ea580c 100%)',
    swatch: 'linear-gradient(135deg, #dc2626 0%, #f97316 100%)',
    iconAccent: '#dc2626',
    softAccent: '#fecaca',
  },
  {
    id: 'orange',
    label: 'Oranye Senja',
    gradient: 'linear-gradient(170deg, #c2410c 0%, #ea580c 52%, #d97706 100%)',
    swatch: 'linear-gradient(135deg, #ea580c 0%, #fbbf24 100%)',
    iconAccent: '#c2410c',
    softAccent: '#fed7aa',
  },
  {
    id: 'gold',
    label: 'Kuning Emas',
    gradient: 'linear-gradient(170deg, #fef08a 0%, #facc15 52%, #f59e0b 100%)',
    swatch: 'linear-gradient(135deg, #fde047 0%, #f59e0b 100%)',
    iconAccent: '#facc15',
    isLight: true,
    activeBg: '#1c1917',
    activeText: '#ffffff',
    softAccent: '#78350f',
  },
  {
    id: 'light',
    label: 'Putih Bersih',
    gradient: 'linear-gradient(175deg, #ffffff 0%, #f8fafc 55%, #e2e8f0 100%)',
    swatch: 'linear-gradient(135deg, #ffffff 0%, #cbd5e1 100%)',
    iconAccent: '#ffffff',
    isLight: true,
    activeBg: '#1d4ed8',
    activeText: '#ffffff',
    softAccent: '#1d4ed8',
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
      ? 'linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%)'
      : option.gradient;
  const primarySolid = isGold ? '#f59e0b' : isLight ? '#1d4ed8' : option.iconAccent;
  const primaryFg = isGold ? '#1c1917' : '#ffffff';

  root.dataset.sidebarTheme = option.id;
  root.style.setProperty('--ks-sidebar-bg', option.gradient);
  root.style.setProperty('--ks-sidebar-fg', isLight ? '#0f172a' : '#ffffff');
  root.style.setProperty('--ks-sidebar-fg-muted', isLight ? '#334155' : 'rgba(255, 255, 255, 0.85)');
  root.style.setProperty('--ks-sidebar-border', isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.18)');
  root.style.setProperty('--ks-sidebar-control-bg', isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.14)');
  root.style.setProperty('--ks-sidebar-control-hover', isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.26)');
  root.style.setProperty('--ks-sidebar-icon-bg', isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.20)');
  root.style.setProperty('--ks-sidebar-icon-fg', isLight ? '#0f172a' : '#ffffff');
  root.style.setProperty('--ks-primary-bg', primaryBg);
  root.style.setProperty('--ks-primary-solid', primarySolid);
  root.style.setProperty('--ks-primary-fg', primaryFg);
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
