import { useEffect, useRef, useState } from 'react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import {
  SIDEBAR_THEMES,
  getSidebarThemeOption,
  type SidebarThemeId,
  type ThemeMode,
} from '../lib/theme';

interface ThemeToggleProps {
  mode: ThemeMode;
  onChange: (mode: ThemeMode) => void;
  sidebarThemeId?: SidebarThemeId;
  onChangeSidebarTheme?: (id: SidebarThemeId) => void;
  compact?: boolean;
}

const OPTIONS: Array<{
  value: ThemeMode;
  label: string;
  title: string;
  icon: typeof Sun;
}> = [
  { value: 'light', label: 'Terang', title: 'Mode Terang', icon: Sun },
  { value: 'dark', label: 'Gelap', title: 'Mode Gelap', icon: Moon },
  { value: 'system', label: 'Sistem', title: 'Ikuti Tema Sistem', icon: Monitor },
];

export function ThemeToggle({
  mode,
  onChange,
  sidebarThemeId,
  onChangeSidebarTheme,
  compact = false,
}: ThemeToggleProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const hasSidebarPicker = Boolean(sidebarThemeId && onChangeSidebarTheme);
  const activeModeOpt = OPTIONS.find((o) => o.value === mode) || OPTIONS[2];
  const ActiveIcon = activeModeOpt.icon;
  const activeSidebarTheme = sidebarThemeId ? getSidebarThemeOption(sidebarThemeId) : null;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Pengaturan mode tampilan dan warna sidebar"
        title={`Tema: ${activeModeOpt.label}${activeSidebarTheme ? ` · ${activeSidebarTheme.label}` : ''}`}
        className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition-all duration-150 hover:bg-slate-50 hover:text-slate-900 ${
          open ? 'ring-2 ring-indigo-500/35 border-indigo-400' : ''
        }`}
      >
        <ActiveIcon className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
        {!compact && <span className="hidden sm:inline">{activeModeOpt.label}</span>}
        {activeSidebarTheme && (
          <span
            className="h-3 w-3 shrink-0 rounded-full border border-slate-300 shadow-xs"
            style={{ background: activeSidebarTheme.swatch }}
          />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Pengaturan tema tampilan"
          className="ks-modal-enter absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-[0_18px_40px_-14px_rgba(15,23,42,0.28)]"
        >
          {/* Mode Tampilan */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Mode Tampilan
              </span>
              <span className="text-[11px] font-medium text-slate-500">{activeModeOpt.label}</span>
            </div>
            <div
              role="group"
              aria-label="Pilihan mode tampilan"
              className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1"
            >
              {OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = mode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    title={opt.title}
                    aria-label={opt.title}
                    aria-pressed={active}
                    onClick={() => onChange(opt.value)}
                    className={`inline-flex flex-col items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-all duration-150 ${
                      active
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Warna Sidebar */}
          {hasSidebarPicker && sidebarThemeId && onChangeSidebarTheme && (
            <div className="mt-3.5 border-t border-slate-100 pt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Warna Sidebar
                </span>
                <span className="truncate text-[11px] font-medium text-slate-600">
                  {activeSidebarTheme?.label}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {SIDEBAR_THEMES.map((theme) => {
                  const selected = theme.id === sidebarThemeId;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      title={theme.label}
                      aria-label={`Warna sidebar ${theme.label}`}
                      aria-pressed={selected}
                      onClick={() => onChangeSidebarTheme(theme.id)}
                      style={{ background: theme.swatch }}
                      className={`flex h-9 w-full items-center justify-center rounded-lg border transition-all duration-150 ${
                        selected
                          ? theme.isLight
                            ? 'scale-105 border-slate-900 ring-2 ring-slate-900/25'
                            : 'scale-105 border-white ring-2 ring-indigo-500/70'
                          : theme.isLight
                            ? 'border-slate-300 hover:scale-105 hover:border-slate-500'
                            : 'border-slate-200/70 hover:scale-105 hover:border-slate-400'
                      }`}
                    >
                      {selected && (
                        <Check
                          className={`h-3.5 w-3.5 ${
                            theme.isLight ? 'text-slate-900' : 'text-white drop-shadow'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
