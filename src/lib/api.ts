// In-memory auth token storage (never stored in localStorage/sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export const IS_PROD: boolean = Boolean(import.meta.env.PROD);

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { credentials: 'same-origin', ...options, headers });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const errMsg =
      (data && typeof data === 'object' && 'error' in data && typeof (data as { error?: string }).error === 'string'
        ? (data as { error: string }).error
        : null) || `Permintaan gagal (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function apiDownload(path: string, fallbackName: string): Promise<void> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(path, { credentials: 'same-origin', headers });
  if (!res.ok) {
    throw new Error(`Gagal mengunduh file (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatRupiah(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(num);
}

export function formatAngka(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('id-ID').format(num);
}

export function formatTanggal(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const clean = dateStr.slice(0, 10);
  const d = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatWaktu(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatEta(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds === 0) return 'Selesai sebentar lagi';
  const total = Math.round(seconds);
  if (total < 60) return `± ${total} dtk lagi`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m < 60) return s > 0 ? `± ${m} mnt ${s} dtk lagi` : `± ${m} mnt lagi`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `± ${h} jam ${rm} mnt lagi` : `± ${h} jam lagi`;
}

export function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const DEFAULT_LOGO_URL = '/src/assets/images/logo_yayasan_default_1798185986002.jpg';

export function resolveLogoUrl(logoUrl?: string | null): string {
  if (!logoUrl || !logoUrl.trim()) return DEFAULT_LOGO_URL;
  const trimmed = logoUrl.trim();
  if (
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/webp;base64,')
  ) {
    return trimmed;
  }
  return DEFAULT_LOGO_URL;
}

export function setDocumentFavicon(logoUrl?: string | null): void {
  const url = resolveLogoUrl(logoUrl);
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href = url;
}

export function formatRupiahDesimal(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return `Rp. ${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num)}`;
}

export function formatHariTanggal(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const clean = dateStr.slice(0, 10);
  const d = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

export function triggerPrint(mode: 'thermal' | 'a4'): void {
  document.body.classList.remove('print-mode-thermal', 'print-mode-a4');
  document.body.classList.add(mode === 'thermal' ? 'print-mode-thermal' : 'print-mode-a4');
  setTimeout(() => {
    window.print();
  }, 60);
}
