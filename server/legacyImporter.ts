import crypto from 'crypto';
import type {
  Jenjang,
  JenisBayar,
  JenisKas,
  KasEntry,
  Kelas,
  KelasSiswa,
  Pembayaran,
  Siswa,
  TahunAjaran,
  UserRole,
} from '../src/types';
import { normalizeKodeSekolah } from '../src/lib/siswaStatus';
import { buildKelasId, enqueueSyncBatch, getDb, saveDb, writeAudit, type SyncBatchEntry } from './db';
import { validateSyncEndpointUrl } from './security';
import {
  findActiveSppDuplicate,
  getKasById,
  getPembayaranById,
  upsertKasBatch,
  upsertPembayaranBatch,
} from './txRepo';

export type LegacyTargetTable =
  | 'skip'
  | 'jenjang'
  | 'tahun_ajaran'
  | 'jenis_bayar'
  | 'jenis_masuk'
  | 'jenis_keluar'
  | 'siswa'
  | 'kelas_siswa'
  | 'pembayaran'
  | 'pemasukan'
  | 'pengeluaran'
  | 'school_profile';

export const LEGACY_TARGET_META: Array<{
  target: Exclude<LegacyTargetTable, 'skip'>;
  label: string;
  adjustmentNote: string;
}> = [
  { target: 'jenjang', label: 'Jenjang Pendidikan', adjustmentNote: 'Menambahkan status is_active = aktif otomatis' },
  { target: 'tahun_ajaran', label: 'Tahun Ajaran', adjustmentNote: 'Menyesuaikan id_tahun, label, dan status aktif' },
  { target: 'jenis_bayar', label: 'Jenis Bayar', adjustmentNote: 'Menggabungkan kode lama SP menjadi SPP tunggal' },
  { target: 'jenis_masuk', label: 'Kategori Pemasukan', adjustmentNote: 'Menyelaraskan kode & nominal default' },
  { target: 'jenis_keluar', label: 'Kategori Pengeluaran', adjustmentNote: 'Menyelaraskan kode & nominal default' },
  { target: 'siswa', label: 'Data Siswa', adjustmentNote: 'Merampingkan kolom orang tua/alamat/foto kosong' },
  { target: 'kelas_siswa', label: 'Mapping Kelas Siswa', adjustmentNote: 'Memetakan riwayat kelas per tahun ajaran' },
  { target: 'pembayaran', label: 'Pembayaran Siswa (SPP & Lain)', adjustmentNote: 'Menyatukan SP→SPP, format bulan 001A–012L, kode struk, soft-delete' },
  { target: 'pemasukan', label: 'Pemasukan Lain', adjustmentNote: 'Menambahkan UUID, updated_at, dan antrean sync' },
  { target: 'pengeluaran', label: 'Pengeluaran', adjustmentNote: 'Menambahkan UUID, updated_at, dan antrean sync' },
  { target: 'school_profile', label: 'Profil Sekolah / Kop', adjustmentNote: 'Memperbarui nama, alamat, telepon, kop kwitansi' },
];

export interface DiscoveredLegacyTable {
  name: string;
  row_count: number | null;
  suggested_target: LegacyTargetTable;
  selected_default: boolean;
  adjustment_note: string;
}

export interface LegacyImportMappingItem {
  name: string;
  target: LegacyTargetTable;
}

export interface LegacyImportTableSummary {
  source_table: string;
  target: Exclude<LegacyTargetTable, 'skip'>;
  read_count: number;
  inserted: number;
  updated: number;
  skipped: number;
  adjustments: string[];
}

export interface LegacyImportResult {
  ok: boolean;
  source: 'phpmyadmin' | 'dump';
  total_read: number;
  total_inserted: number;
  total_updated: number;
  total_skipped: number;
  tables: LegacyImportTableSummary[];
  warnings: string[];
}

export interface PmaCredentials {
  pma_url: string;
  username: string;
  password: string;
  db_name: string;
}

export interface SiswaImportFilter {
  jenjang?: string[];
  angkatan?: number[];
  angkatan_min?: number | null;
  angkatan_max?: number | null;
  filter_related?: boolean;
  id_tahun?: string[];
  pembayaran_years?: number[];
  only_existing_siswa?: boolean;
}

export function isSiswaFilterActive(filter?: SiswaImportFilter): boolean {
  if (!filter) return false;
  if (filter.jenjang && filter.jenjang.some((j) => j.trim() !== '')) return true;
  if (filter.angkatan && filter.angkatan.length > 0) return true;
  if (typeof filter.angkatan_min === 'number' && Number.isFinite(filter.angkatan_min)) return true;
  if (typeof filter.angkatan_max === 'number' && Number.isFinite(filter.angkatan_max)) return true;
  return false;
}

const MAX_RESPONSE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_REDIRECTS = 4;

const SAFE_IDENT_RE = /^[a-zA-Z0-9_$-]+$/;

export function suggestTargetForTable(tableName: string): LegacyTargetTable {
  const n = tableName.trim().toLowerCase();
  if (n === 'jenjang' || n === 'tbl_jenjang' || n === 'tb_jenjang' || n === 'unit' || n === 'kelas' || n === 'tbl_kelas' || n === 'tb_kelas') return 'jenjang';
  if (n === 'tahun' || n === 'tahun_ajaran' || n === 'tapel' || n === 'thn_ajaran' || n === 'tbl_tahun') return 'tahun_ajaran';
  if (n === 'jenis_bayar' || n === 'jenis_pembayaran' || n === 'pos_bayar' || n === 'jns_bayar') return 'jenis_bayar';
  if (n === 'jenis_masuk' || n === 'jenis_pemasukan' || n === 'jns_masuk' || n === 'kat_masuk') return 'jenis_masuk';
  if (n === 'jenis_keluar' || n === 'jenis_pengeluaran' || n === 'jns_keluar' || n === 'kat_keluar') return 'jenis_keluar';
  if (n === 'siswa' || n === 'tbl_siswa' || n === 'tb_siswa' || n === 'data_siswa') return 'siswa';
  if (n === 'kelas_siswa' || n === 'riwayat_kelas' || n === 'mapping_kelas' || n === 'tbl_kelas_siswa') return 'kelas_siswa';
  if (
    n === 'pembayaran' ||
    n === 'bayar' ||
    n === 'stor' ||
    n === 'tbl_stor' ||
    n === 'tb_stor' ||
    n === 'spp' ||
    n === 'bayar_spp' ||
    n === 'pembayaran_spp' ||
    n === 'pembayaran_lain' ||
    n === 'transaksi' ||
    n === 'transaksi_bayar'
  ) {
    return 'pembayaran';
  }
  if (n === 'pemasukan' || n === 'kas_masuk' || n === 'uang_masuk' || n === 'masuk') return 'pemasukan';
  if (n === 'pengeluaran' || n === 'kas_keluar' || n === 'uang_keluar' || n === 'keluar') return 'pengeluaran';
  if (n === 'profil' || n === 'profile' || n === 'setting' || n === 'settings' || n === 'sekolah' || n === 'school_profile' || n === 'instansi') {
    return 'school_profile';
  }
  return 'skip';
}

export function getAdjustmentNote(target: LegacyTargetTable): string {
  if (target === 'skip') return 'Tidak diimpor';
  return LEGACY_TARGET_META.find((m) => m.target === target)?.adjustmentNote || '';
}

// ---------- Ephemeral Cookie Jar (in-memory only, never persisted) ----------
class EphemeralCookieJar {
  private cookies = new Map<string, string>();

  capture(res: Response): void {
    const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
    const setCookies: string[] =
      typeof anyHeaders.getSetCookie === 'function'
        ? anyHeaders.getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie') as string]
          : [];

    for (const raw of setCookies) {
      const firstPart = raw.split(';')[0]?.trim();
      if (!firstPart) continue;
      const eq = firstPart.indexOf('=');
      if (eq <= 0) continue;
      const name = firstPart.slice(0, eq).trim();
      const val = firstPart.slice(eq + 1).trim();
      if (val === 'deleted' || val === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  header(): string {
    if (this.cookies.size === 0) return '';
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

async function readResponseTextBounded(res: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) {
    const txt = await res.text();
    if (Buffer.byteLength(txt, 'utf8') > maxBytes) {
      throw new Error('Ukuran respons dari phpMyAdmin melebihi batas aman 25 MB.');
    }
    return txt;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Ukuran respons dari phpMyAdmin melebihi batas aman 25 MB.');
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

async function pmaFetch(
  initialUrl: string,
  opts: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    jar: EphemeralCookieJar;
    basicAuth?: string;
    timeoutMs?: number;
  }
): Promise<{ res: Response; finalUrl: string; text: string }> {
  let currentUrl = initialUrl;
  let method = opts.method || 'GET';
  let body = opts.body;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 25000);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const check = validateSyncEndpointUrl(currentUrl);
      if (!check.ok) {
        throw new Error(check.reason);
      }

      const headers: Record<string, string> = {
        'User-Agent': 'KasSekolah-LegacyMigration/1.0',
        Accept: 'text/html,application/xhtml+xml,application/json,text/plain,*/*',
        ...(opts.headers || {}),
      };
      const cookieHdr = opts.jar.header();
      if (cookieHdr) headers.Cookie = cookieHdr;
      if (opts.basicAuth) headers.Authorization = opts.basicAuth;

      const res = await fetch(check.url.toString(), {
        method,
        headers,
        body: method === 'POST' ? body : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });

      opts.jar.capture(res);

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) break;
        const nextUrl = new URL(loc, check.url).toString();
        const nextCheck = validateSyncEndpointUrl(nextUrl);
        if (!nextCheck.ok) {
          throw new Error(`Redirect diblokir: ${nextCheck.reason}`);
        }
        currentUrl = nextCheck.url.toString();
        // Convert 302/303 to GET after POST
        if (res.status === 303 || (res.status === 302 && method === 'POST')) {
          method = 'GET';
          body = undefined;
          if (opts.headers) delete opts.headers['Content-Type'];
        }
        continue;
      }

      const text = await readResponseTextBounded(res);
      return { res, finalUrl: currentUrl, text };
    }
    throw new Error('Terlalu banyak redirect dari server phpMyAdmin.');
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Koneksi ke phpMyAdmin melewati batas waktu. Periksa URL atau gunakan unggah file .sql/.json.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function normalizePmaBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  const check = validateSyncEndpointUrl(trimmed);
  if (!check.ok) {
    throw new Error(check.reason);
  }
  const u = check.url;
  // Strip trailing index.php if user pasted full login URL
  u.pathname = u.pathname.replace(/\/index\.php$/i, '');
  u.search = '';
  u.hash = '';
  return u.toString().replace(/\/+$/, '');
}

function extractHiddenInputs(html: string): Map<string, string> {
  const map = new Map<string, string>();
  const inputRe = /<input\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = inputRe.exec(html)) !== null) {
    const tag = m[0];
    const typeMatch = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(tag);
    if (!typeMatch || typeMatch[1].toLowerCase() !== 'hidden') continue;
    const nameMatch = /\bname\s*=\s*["']([^"']+)["']/i.exec(tag);
    const valMatch = /\bvalue\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (nameMatch) {
      map.set(nameMatch[1], decodeHtmlEntities(valMatch ? valMatch[1] : ''));
    }
  }
  return map;
}

function extractPmaToken(html: string): string {
  const hidden = extractHiddenInputs(html);
  const t = hidden.get('token');
  if (t) return t;
  const jsToken = /token["']?\s*[:=]\s*["']([a-zA-Z0-9._-]+)["']/i.exec(html);
  return jsToken ? jsToken[1] : '';
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function isLoginPage(html: string): boolean {
  return /name\s*=\s*["']pma_username["']/i.test(html) && /id\s*=\s*["']login_form["']|pma_password/i.test(html);
}

function detectPmaVersion(html: string): string {
  if (/route=\//i.test(html) || /phpmyadmin\.net.*5\./i.test(html)) return 'phpMyAdmin 5.x';
  if (/db_structure\.php/i.test(html) || /export\.php/i.test(html)) return 'phpMyAdmin 4.x';
  return 'phpMyAdmin';
}

interface PmaSessionContext {
  baseUrl: string;
  jar: EphemeralCookieJar;
  token: string;
  isV5: boolean;
  basicAuth?: string;
}

async function openPmaSession(creds: PmaCredentials): Promise<PmaSessionContext> {
  const baseUrl = normalizePmaBaseUrl(creds.pma_url);
  if (!SAFE_IDENT_RE.test(creds.db_name.trim())) {
    throw new Error('Nama database hanya boleh berisi huruf, angka, underscore (_), atau strip (-).');
  }
  const jar = new EphemeralCookieJar();
  let basicAuth: string | undefined;

  let initial = await pmaFetch(`${baseUrl}/index.php`, { jar, timeoutMs: 20000 });
  if (initial.res.status === 401) {
    basicAuth = `Basic ${Buffer.from(`${creds.username}:${creds.password || ''}`).toString('base64')}`;
    initial = await pmaFetch(`${baseUrl}/index.php`, { jar, basicAuth, timeoutMs: 20000 });
    if (initial.res.status === 401) {
      throw new Error('Autentikasi HTTP Basic ditolak oleh phpMyAdmin. Periksa username/password.');
    }
  }
  if (!initial.res.ok) {
    throw new Error(`Tidak dapat mengakses phpMyAdmin (HTTP ${initial.res.status}). Pastikan URL mengarah ke halaman phpMyAdmin.`);
  }

  let token = extractPmaToken(initial.text);
  let html = initial.text;

  if (isLoginPage(html)) {
    const hidden = extractHiddenInputs(html);
    const params = new URLSearchParams();
    for (const [k, v] of hidden.entries()) {
      params.set(k, v);
    }
    params.set('pma_username', creds.username);
    params.set('pma_password', creds.password || '');
    if (!params.has('server')) params.set('server', '1');
    if (token) params.set('token', token);
    params.set('target', 'index.php');

    const loginRes = await pmaFetch(`${baseUrl}/index.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      jar,
      basicAuth,
      timeoutMs: 20000,
    });
    html = loginRes.text;
    if (isLoginPage(html)) {
      throw new Error('Login phpMyAdmin gagal. Periksa username, password, atau konfigurasi login (cookie/config).');
    }
    token = extractPmaToken(html) || token;
  }

  const isV5 = /route=\//i.test(html) || /route=\//i.test(initial.text);
  return { baseUrl, jar, token, isV5, basicAuth };
}

function parseTablesFromStructureHtml(html: string, dbName: string): DiscoveredLegacyTable[] {
  const seen = new Set<string>();
  const results: DiscoveredLegacyTable[] = [];

  const pushTable = (rawName: string, rowCount: number | null) => {
    const name = decodeHtmlEntities(rawName).trim();
    if (!name || !SAFE_IDENT_RE.test(name)) return;
    if (name.toLowerCase() === dbName.toLowerCase()) return;
    if (seen.has(name)) return;
    seen.add(name);
    const target = suggestTargetForTable(name);
    results.push({
      name,
      row_count: rowCount,
      suggested_target: target,
      selected_default: target !== 'skip',
      adjustment_note: getAdjustmentNote(target),
    });
  };

  // Match <tr data-filter-row="..."> rows commonly used in PMA 4.x & 5.x
  const trRe = /<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRe.exec(html)) !== null) {
    const attrs = trMatch[1] || '';
    const inner = trMatch[2] || '';
    const nameMatch =
      /\bvalue\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']selected_tbl\[\]["']/i.exec(inner) ||
      /name\s*=\s*["']selected_tbl\[\]["'][^>]*\bvalue\s*=\s*["']([^"']+)["']/i.exec(inner) ||
      /\btable=([a-zA-Z0-9_$-]+)/i.exec(inner) ||
      /data-filter-row\s*=\s*["']([^"']+)["']/i.exec(attrs);

    if (!nameMatch) continue;
    const rawName = decodeURIComponent(nameMatch[1].replace(/\+/g, ' '));
    const countMatch = /class\s*=\s*["'][^"']*tbl_rows[^"']*["'][^>]*>\s*(?:~?\s*)?([\d.,\s]+)/i.exec(inner);
    let rowCount: number | null = null;
    if (countMatch) {
      const cleaned = countMatch[1].replace(/[^\d]/g, '');
      if (cleaned) rowCount = Number(cleaned);
    }
    pushTable(rawName, rowCount);
  }

  // Fallback: scan selected_tbl[] checkboxes anywhere
  if (results.length === 0) {
    const cbRe = /name\s*=\s*["']selected_tbl\[\]["'][^>]*\bvalue\s*=\s*["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = cbRe.exec(html)) !== null) {
      pushTable(m[1], null);
    }
  }

  return results;
}

export async function inspectPhpMyAdminTables(creds: PmaCredentials): Promise<{
  db_name: string;
  pma_version_hint: string;
  tables: DiscoveredLegacyTable[];
}> {
  const ctx = await openPmaSession(creds);
  const dbEnc = encodeURIComponent(creds.db_name.trim());
  const candidates = ctx.isV5
    ? [
        `${ctx.baseUrl}/index.php?route=/database/structure&db=${dbEnc}`,
        `${ctx.baseUrl}/db_structure.php?db=${dbEnc}`,
      ]
    : [
        `${ctx.baseUrl}/db_structure.php?db=${dbEnc}`,
        `${ctx.baseUrl}/index.php?route=/database/structure&db=${dbEnc}`,
      ];

  let bestHtml = '';
  let tables: DiscoveredLegacyTable[] = [];
  for (const url of candidates) {
    const resp = await pmaFetch(url, { jar: ctx.jar, basicAuth: ctx.basicAuth, timeoutMs: 25000 });
    if (!resp.res.ok) continue;
    bestHtml = resp.text;
    const found = parseTablesFromStructureHtml(resp.text, creds.db_name);
    if (found.length > 0) {
      tables = found;
      break;
    }
  }

  if (tables.length === 0) {
    throw new Error(
      `Tidak menemukan tabel di database "${creds.db_name}". Pastikan DB Name benar, user memiliki hak akses, atau gunakan tab "Unggah File Dump (.sql/.json)".`
    );
  }

  return {
    db_name: creds.db_name.trim(),
    pma_version_hint: detectPmaVersion(bestHtml),
    tables,
  };
}

export async function exportTablesFromPhpMyAdmin(
  creds: PmaCredentials,
  tableNames: string[],
  onPhase?: (message: string) => void
): Promise<{ format: 'sql' | 'json'; content: string }> {
  const validTables = tableNames.filter((t) => SAFE_IDENT_RE.test(t));
  if (validTables.length === 0) {
    throw new Error('Tidak ada nama tabel valid yang dipilih.');
  }

  onPhase?.('Menghubungkan ke server phpMyAdmin...');
  const ctx = await openPmaSession(creds);
  const dbName = creds.db_name.trim();
  const dbEnc = encodeURIComponent(dbName);

  // Visit export page first to pick up fresh token
  const exportPageUrl = ctx.isV5
    ? `${ctx.baseUrl}/index.php?route=/database/export&db=${dbEnc}`
    : `${ctx.baseUrl}/db_export.php?db=${dbEnc}`;
  const pageResp = await pmaFetch(exportPageUrl, { jar: ctx.jar, basicAuth: ctx.basicAuth, timeoutMs: 25000 });
  const exportToken = extractPmaToken(pageResp.text) || ctx.token;

  const params = new URLSearchParams();
  params.set('db', dbName);
  params.set('export_type', 'database');
  params.set('export_method', 'custom');
  params.set('quick_or_custom', 'custom');
  params.set('output_format', 'astext');
  params.set('what', 'sql');
  params.set('compression', 'none');
  params.set('sql_include_comments', '0');
  params.set('sql_header_comment', '');
  params.set('sql_structure_or_data', 'data');
  params.set('sql_type', 'INSERT');
  params.set('sql_insert_syntax', 'both');
  params.set('sql_max_query_size', '50000');
  params.set('sql_hex_for_binary', '0');
  params.set('sql_utc_time', '0');
  params.set('charset', 'utf-8');
  if (exportToken) params.set('token', exportToken);
  for (const tbl of validTables) {
    params.append('table_select[]', tbl);
    params.append('table_data[]', tbl);
  }

  const postUrl = ctx.isV5
    ? `${ctx.baseUrl}/index.php?route=/export`
    : `${ctx.baseUrl}/export.php`;

  onPhase?.(`Mengunduh ${validTables.length} tabel dari phpMyAdmin (format SQL)...`);
  const expResp = await pmaFetch(postUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    jar: ctx.jar,
    basicAuth: ctx.basicAuth,
    timeoutMs: 60000,
  });

  const text = expResp.text.trim();
  if (/INSERT\s+INTO/i.test(text)) {
    return { format: 'sql', content: text };
  }

  // Fallback: try JSON export format
  onPhase?.('Format SQL kosong, mencoba unduh dalam format JSON...');
  params.set('what', 'json');
  const jsonResp = await pmaFetch(postUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    jar: ctx.jar,
    basicAuth: ctx.basicAuth,
    timeoutMs: 60000,
  });
  const jsonText = jsonResp.text.trim();
  if (jsonText.startsWith('[') && /"type"\s*:\s*"table"/i.test(jsonText)) {
    return { format: 'json', content: jsonText };
  }

  // Fallback: if tables are empty, return empty SQL rather than HTML error
  if (text.startsWith('<')) {
    throw new Error(
      'phpMyAdmin mengembalikan halaman HTML bukan data ekspor. Pastikan izin ekspor aktif atau unduh file .sql/.json dari phpMyAdmin lalu unggah di tab File Dump.'
    );
  }
  return { format: 'sql', content: text };
}

// ---------- SQL & JSON Dump Parser ----------
export type ParsedDumpMap = Map<string, Array<Map<string, string | number | null>>>;

function unescapeSqlString(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      const next = s[i + 1];
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === '0') out += '\0';
      else if (next === 'Z') out += '\x1a';
      else out += next;
      i++;
    } else {
      out += ch;
    }
  }
  return out;
}

function parseSqlValueToken(raw: string): string | number | null {
  const trimmed = raw.trim();
  if (!trimmed || /^null$/i.test(trimmed)) return null;
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    const inner = trimmed.slice(1, -1).replace(/''/g, "'");
    return unescapeSqlString(inner);
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : trimmed;
  }
  return trimmed;
}

function parseTupleValues(tupleStr: string): Array<string | number | null> {
  const values: Array<string | number | null> = [];
  let i = 0;
  const len = tupleStr.length;
  while (i < len) {
    while (i < len && /\s/.test(tupleStr[i])) i++;
    if (i >= len) break;

    if (tupleStr[i] === "'") {
      const start = i;
      i++;
      while (i < len) {
        if (tupleStr[i] === '\\') {
          i += 2;
          continue;
        }
        if (tupleStr[i] === "'") {
          if (tupleStr[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      values.push(parseSqlValueToken(tupleStr.slice(start, i)));
    } else {
      const start = i;
      while (i < len && tupleStr[i] !== ',') i++;
      values.push(parseSqlValueToken(tupleStr.slice(start, i)));
    }

    while (i < len && tupleStr[i] !== ',') i++;
    if (tupleStr[i] === ',') i++;
  }
  return values;
}

export function parseSqlDump(sql: string): ParsedDumpMap {
  const map: ParsedDumpMap = new Map();
  let i = 0;
  const len = sql.length;

  const skipWhitespaceAndComments = () => {
    while (i < len) {
      if (/\s/.test(sql[i])) {
        i++;
      } else if (sql[i] === '-' && sql[i + 1] === '-') {
        while (i < len && sql[i] !== '\n') i++;
      } else if (sql[i] === '#') {
        while (i < len && sql[i] !== '\n') i++;
      } else if (sql[i] === '/' && sql[i + 1] === '*') {
        i += 2;
        while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
        i += 2;
      } else {
        break;
      }
    }
  };

  while (i < len) {
    skipWhitespaceAndComments();
    if (i >= len) break;

    const insertIdx = sql.slice(i, i + 45).search(/^(?:INSERT\s+(?:LOW_PRIORITY\s+|DELAYED\s+|HIGH_PRIORITY\s+)?(?:IGNORE\s+)?|REPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?)INTO\s+/i);
    if (insertIdx === 0) {
      const headerMatch = /^(?:INSERT\s+(?:LOW_PRIORITY\s+|DELAYED\s+|HIGH_PRIORITY\s+)?(?:IGNORE\s+)?|REPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?)INTO\s+(?:`([^`]+)`|([a-zA-Z0-9_$-]+))(?:\.`?([^`\s(]+)`?)?\s*(?:\(([^)]*)\))?\s*VALUES\s*/i.exec(
        sql.slice(i, i + 8000)
      );
      if (headerMatch) {
        const tableName = (headerMatch[3] || headerMatch[1] || headerMatch[2] || '').trim();
        const colsRaw = headerMatch[4] || '';
        const cols = colsRaw
          ? colsRaw.split(',').map((c) => c.trim().replace(/^`|`$/g, '').toLowerCase())
          : [];
        i += headerMatch[0].length;

        const targetRows = map.get(tableName) || [];
        if (!map.has(tableName)) map.set(tableName, targetRows);

        while (i < len) {
          skipWhitespaceAndComments();
          if (sql[i] !== '(') break;
          i++; // skip '('
          const tupleStart = i;
          let inQuote = false;
          while (i < len) {
            const ch = sql[i];
            if (inQuote) {
              if (ch === '\\') {
                i += 2;
                continue;
              }
              if (ch === "'") {
                if (sql[i + 1] === "'") {
                  i += 2;
                  continue;
                }
                inQuote = false;
              }
            } else {
              if (ch === "'") inQuote = true;
              else if (ch === ')') break;
            }
            i++;
          }
          const tupleContent = sql.slice(tupleStart, i);
          i++; // skip ')'
          const vals = parseTupleValues(tupleContent);
          const row = new Map<string, string | number | null>();
          vals.forEach((v, idx) => {
            const colKey = cols[idx] || `col_${idx}`;
            row.set(colKey, v);
          });
          targetRows.push(row);

          skipWhitespaceAndComments();
          if (sql[i] === ',') {
            i++;
            continue;
          }
          if (sql[i] === ';') {
            i++;
            break;
          }
          break;
        }
        continue;
      }
    }

    // Advance past current statement respecting quotes
    let inQuote = false;
    while (i < len) {
      const ch = sql[i];
      if (inQuote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          inQuote = false;
        }
      } else {
        if (ch === "'") inQuote = true;
        else if (ch === ';') {
          i++;
          break;
        }
      }
      i++;
    }
  }

  return map;
}

export function parseJsonDump(rawJson: string): ParsedDumpMap {
  const map: ParsedDumpMap = new Map();
  const parsed = JSON.parse(rawJson) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('Format JSON export phpMyAdmin tidak valid (harus berupa array).');
  }
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (rec.type === 'table' && typeof rec.name === 'string' && Array.isArray(rec.data)) {
      const rows: Array<Map<string, string | number | null>> = [];
      for (const d of rec.data) {
        if (!d || typeof d !== 'object') continue;
        const row = new Map<string, string | number | null>();
        for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
          if (v === null || v === undefined) row.set(k.toLowerCase(), null);
          else if (typeof v === 'number' || typeof v === 'string') row.set(k.toLowerCase(), v);
          else row.set(k.toLowerCase(), String(v));
        }
        rows.push(row);
      }
      map.set(rec.name, rows);
    }
  }
  return map;
}

export function parseAnyDump(content: string): { format: 'sql' | 'json'; tables: ParsedDumpMap } {
  const trimmed = content.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return { format: 'json', tables: parseJsonDump(trimmed) };
  }
  return { format: 'sql', tables: parseSqlDump(trimmed) };
}

// ---------- Field Helpers ----------
const SISWA_NIS_KEYS = ['nis', 'nisn', 'id_siswa', 'no_induk', 'siswa_id', 'id_sis'];
const SISWA_NAMA_KEYS = ['nama', 'nama_siswa', 'nm_siswa', 'nama_lengkap'];
const SISWA_JENJANG_KEYS = [
  'id_jenjang',
  'jenjang',
  'unit',
  'kode_jenjang',
  'kd_jenjang',
  'jenjang_id',
  'id_unit',
  'kode_unit',
  'nama_jenjang',
  'id_sekolah',
  'sekolah',
  'jenjang_pendidikan',
  'id_kelas', // Struktur lama: field id_kelas pada siswa berisi J01, J02, dst. (relasi ke tabel kelas)
  'tingkat',
  'jurusan',
];
const SISWA_ANGKATAN_KEYS = [
  'angkatan',
  'thn_masuk',
  'tahun_masuk',
  'th_masuk',
  'thn_angkatan',
  'tahun_angkatan',
  'id_angkatan',
  'angkatan_siswa',
  'tahun_ajaran',
  'thn_ajaran',
  'id_tahun',
  'tapel',
  'periode',
];
// Untuk tabel siswa: jangan masukkan id_kelas agar kode J01 tidak menimpa nama kelas siswa
const SISWA_KELAS_KEYS = [
  'ket_kelas',
  'nama_kelas',
  'kelas',
  'rombel',
  'nama_rombel',
  'kls',
  'kelas_siswa',
];
const KELAS_NAMA_KEYS = [
  'nama_kelas',
  'kelas',
  'ket_kelas',
  'rombel',
  'nama_rombel',
  'kls',
  'kelas_siswa',
  'kode_kelas',
  'kd_kelas',
  'id_kelas',
];
const TAHUN_ID_KEYS = [
  'id_tahun',
  'id_tahun_ajaran',
  'tahun_ajaran',
  'tahun_ajar',
  'tahun_akademik',
  'tahun_pelajaran',
  'th_ajaran',
  'thn_ajaran',
  'th_ajar',
  'thn_ajar',
  'thajaran',
  'id_ta',
  'ta',
  'id_tapel',
  'tapel',
  'id_thn',
  'kode_tahun',
  'kd_tahun',
  'tahun',
  'periode',
];

function getTableRows(parsedMap: ParsedDumpMap, tableName: string): Array<Map<string, string | number | null>> | undefined {
  const exact = parsedMap.get(tableName);
  if (exact) return exact;
  const lower = tableName.trim().toLowerCase();
  for (const [k, v] of parsedMap.entries()) {
    if (k.trim().toLowerCase() === lower) return v;
  }
  return undefined;
}

function normalizeNisKey(raw: string): string {
  return raw.trim().slice(0, 30);
}

function parseYearFromAny(raw: string | number | null | undefined): number {
  if (raw === undefined || raw === null) return 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const n = Math.round(raw);
    if (n > 1990 && n < 2100) return n;
    if (n >= 0 && n <= 99) return 2000 + n;
    return 0;
  }
  const s = String(raw).trim();
  if (!s || s.toLowerCase() === 'null') return 0;
  // Match 4-digit year first (handles '2024', '2024/2025', '2024-2025', 'Angkatan 2024', '2024-07-15')
  const y4 = /\b(199\d|20\d{2}|2100)\b/.exec(s);
  if (y4) return Number(y4[1]);
  // Match TH2425 / 2425 format
  const th = /^(?:TH)?(\d{2})(\d{2})$/i.exec(s);
  if (th) {
    const startYr = 2000 + Number(th[1]);
    if (startYr > 1990 && startYr < 2100) return startYr;
  }
  // Match bare 2-digit year like '24' or '25'
  if (/^\d{2}$/.test(s)) {
    const yr = 2000 + Number(s);
    if (yr > 1990 && yr < 2100) return yr;
  }
  // Last fallback: any 4-digit year substring
  const any4 = /(199\d|20\d{2})/.exec(s);
  if (any4) return Number(any4[1]);
  return 0;
}

function pickYear(row: Map<string, string | number | null>, keys: string[], fallback = 0): number {
  for (const k of keys) {
    const yr = parseYearFromAny(row.get(k));
    if (yr > 1990 && yr < 2100) return yr;
  }
  return fallback;
}

function pickStr(row: Map<string, string | number | null>, keys: string[]): string {
  for (const k of keys) {
    const v = row.get(k);
    if (v !== undefined && v !== null) {
      const s = String(v).trim();
      if (s !== '' && s.toLowerCase() !== 'null') return s;
    }
  }
  return '';
}

function parseLegacyNumber(v: string | number | null | undefined): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : null;
  const raw = String(v).trim();
  if (!raw || raw.toLowerCase() === 'null') return null;

  // Strip currency markers and whitespace, keep digits, sign, dot, comma.
  let s = raw.replace(/rp\.?|idr|\s+/gi, '').replace(/[^\d.,-]/g, '');
  if (!s || s === '-') return null;

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');

  if (hasDot && hasComma) {
    // Whichever separator appears last is treated as decimal separator.
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Indonesian style: 1.250.000,00
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US/SQL style: 1,250,000.00
      s = s.replace(/,/g, '');
    }
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  if (hasDot) {
    // Single dot with 1-2 trailing digits (e.g. 195000.00 or 500.5) => SQL decimal.
    if (/^-?\d+\.\d{1,2}$/.test(s)) {
      const n = Number(s);
      return Number.isFinite(n) ? Math.round(n) : null;
    }
    // Otherwise thousands separator (e.g. 195.000 or 1.250.000).
    s = s.replace(/\./g, '');
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  if (hasComma) {
    // Single comma with 1-2 trailing digits (e.g. 195000,00) => decimal.
    if (/^-?\d+,\d{1,2}$/.test(s)) {
      const n = Number(s.replace(',', '.'));
      return Number.isFinite(n) ? Math.round(n) : null;
    }
    // Otherwise thousands separator (e.g. 195,000).
    s = s.replace(/,/g, '');
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function pickNum(row: Map<string, string | number | null>, keys: string[], fallback = 0): number {
  for (const k of keys) {
    const parsed = parseLegacyNumber(row.get(k));
    if (parsed !== null) return parsed;
  }
  return fallback;
}

const KAS_NOMINAL_KEYS = [
  'nominal',
  'jumlah',
  'jml',
  'jlh',
  'nilai',
  'biaya',
  'nominal_masuk',
  'nominal_keluar',
  'jml_masuk',
  'jml_keluar',
  'jumlah_masuk',
  'jumlah_keluar',
  'jumlah_uang',
  'jml_uang',
  'uang',
  'uang_masuk',
  'uang_keluar',
  'besar',
  'besaran',
  'harga',
  'total',
  'total_bayar',
  'total_masuk',
  'total_keluar',
  'tot',
  'sub_total',
  'subtotal',
  'kredit',
  'debet',
  'debit',
  'masuk',
  'keluar',
  'rp',
  'rupiah',
  'nom',
  'nilai_transaksi',
  'biaya_keluar',
  'biaya_masuk',
  'amount',
  'bayar',
  'tarif',
  'dana',
  'anggaran',
  'stor',
  'setor',
];

const KAS_NON_AMOUNT_KEY_RE =
  /^(?:id|tgl|tanggal|date|waktu|time|ket|keterangan|uraian|desk|nama|jenis|jns|kd|kode|no|user|petugas|created|updated|status|th|tahun|bulan|bln|kat|kategori|pos|nip|nis|nik|hp|telp|flag|tipe|type)/i;
const KAS_AMOUNT_HINT_RE =
  /(?:nom|jml|jlh|juml|uang|biaya|harga|total|tot\b|nilai|kredit|debet|debit|masuk|keluar|bayar|tarif|rupiah|^rp$|besar|subtotal|sub_total|amount|dana|anggaran|stor|setor)/i;

function pickKasNominal(
  row: Map<string, string | number | null>,
  preferredKey?: string
): { value: number; key: string | null } {
  if (preferredKey) {
    const parsed = parseLegacyNumber(row.get(preferredKey));
    if (parsed !== null && parsed > 0) return { value: parsed, key: preferredKey };
  }
  for (const k of KAS_NOMINAL_KEYS) {
    if (!row.has(k)) continue;
    const parsed = parseLegacyNumber(row.get(k));
    if (parsed !== null && parsed > 0) return { value: parsed, key: k };
  }
  // Smart fallback: inspect unknown column names that look like money/amount fields.
  for (const [k, v] of row.entries()) {
    if (KAS_NON_AMOUNT_KEY_RE.test(k)) continue;
    if (!KAS_AMOUNT_HINT_RE.test(k)) continue;
    const parsed = parseLegacyNumber(v);
    if (parsed !== null && parsed > 0) return { value: parsed, key: k };
  }
  return { value: 0, key: null };
}

function tryParseDate(raw: string): string | null {
  const s = raw.trim();
  if (!s || /^0{4}-0{2}-0{2}/.test(s) || /^0{1,2}[/-]0{1,2}[/-]0{4}/.test(s)) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s|$)/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return null;
}

function normalizeDate(raw: string): string {
  return tryParseDate(raw) || new Date().toISOString().slice(0, 10);
}

function pickDate(row: Map<string, string | number | null>, keys: string[]): string {
  for (const key of keys) {
    const val = pickStr(row, [key]);
    const parsed = tryParseDate(val);
    if (parsed) return parsed;
  }
  return new Date().toISOString().slice(0, 10);
}

function normalizeBulanId(raw: string): string | null {
  const v = raw.trim().toUpperCase();
  if (!v) return null;
  if (/^0\d{2}[A-L]$/.test(v)) return v;
  const byName: Record<string, string> = {
    JULI: '001A',
    JUL: '001A',
    AGUSTUS: '002B',
    AGU: '002B',
    AUG: '002B',
    SEPTEMBER: '003C',
    SEP: '003C',
    OKTOBER: '004D',
    OKT: '004D',
    OCT: '004D',
    NOVEMBER: '005E',
    NOV: '005E',
    DESEMBER: '006F',
    DES: '006F',
    DEC: '006F',
    JANUARI: '007G',
    JAN: '007G',
    FEBRUARI: '008H',
    FEB: '008H',
    MARET: '009I',
    MAR: '009I',
    APRIL: '010J',
    APR: '010J',
    MEI: '011K',
    MAY: '011K',
    JUNI: '012L',
    JUN: '012L',
  };
  if (byName[v]) return byName[v];
  const byNum: Record<string, string> = {
    '1': '007G', '01': '007G',
    '2': '008H', '02': '008H',
    '3': '009I', '03': '009I',
    '4': '010J', '04': '010J',
    '5': '011K', '05': '011K',
    '6': '012L', '06': '012L',
    '7': '001A', '07': '001A',
    '8': '002B', '08': '002B',
    '9': '003C', '09': '003C',
    '10': '004D',
    '11': '005E',
    '12': '006F',
  };
  return byNum[v] || null;
}

function stableId(prefix: string, rawKey: string): string {
  const hash = crypto.createHash('sha1').update(`${prefix}:${rawKey}`).digest('hex').slice(0, 16);
  return `leg-${prefix}-${hash}`;
}

function normalizeTahunId(raw: string, fallbackId: string): string {
  const s = raw.trim();
  if (!s) return fallbackId;
  if (/^TH\d{4}$/i.test(s)) return s.toUpperCase();
  const yr = /(\d{4})\D+(\d{4})/.exec(s);
  if (yr) return `TH${yr[1].slice(2)}${yr[2].slice(2)}`;
  const yr2 = /^(?:TA|TH|THN)?\s*(\d{2})\s*[\/\-]\s*(\d{2})$/i.exec(s);
  if (yr2) {
    const y1 = Number(yr2[1]);
    const y2 = Number(yr2[2]);
    if (y2 === y1 + 1 && y1 >= 10 && y1 <= 99) return `TH${yr2[1]}${yr2[2]}`;
  }
  const yr4Compact = /^(?:TA|TH)(\d{2})(\d{2})$/i.exec(s);
  if (yr4Compact) {
    const y1 = Number(yr4Compact[1]);
    const y2 = Number(yr4Compact[2]);
    if (y2 === y1 + 1 && y1 >= 10 && y1 <= 99) return `TH${yr4Compact[1]}${yr4Compact[2]}`;
  }
  if (/^\d{4}$/.test(s)) {
    const y1 = Number(s.slice(0, 2));
    const y2 = Number(s.slice(2, 4));
    if (y2 === y1 + 1 && y1 >= 10 && y1 <= 99) return `TH${s}`;
  }
  return s.slice(0, 12).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function inferTahunIdFromDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return '';
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  if (!Number.isInteger(yr) || yr < 1991 || yr > 2099 || mo < 1 || mo > 12) return '';
  const startYr = mo >= 7 ? yr : yr - 1;
  const endYr = startYr + 1;
  return `TH${String(startYr).slice(2)}${String(endYr).slice(2)}`;
}

export function extractSiswaFilterOptions(
  parsedMap: ParsedDumpMap,
  mappings?: LegacyImportMappingItem[]
): {
  jenjang: string[];
  angkatan: number[];
  tahun_ajaran: string[];
  pembayaran_years: number[];
} {
  const jenjangSet = new Set<string>();
  const angkatanSet = new Set<number>();
  const tahunAjaranSet = new Set<string>();
  const payYearSet = new Set<number>();

  const targetSiswaNames = mappings
    ? mappings.filter((m) => m.target === 'siswa').map((m) => m.name)
    : [...parsedMap.keys()].filter((name) => suggestTargetForTable(name) === 'siswa');

  for (const name of targetSiswaNames) {
    const rows = getTableRows(parsedMap, name);
    if (!rows) continue;
    for (const r of rows) {
      const rawJ = pickStr(r, SISWA_JENJANG_KEYS);
      if (rawJ) jenjangSet.add(rawJ);
      const rawA = pickYear(r, SISWA_ANGKATAN_KEYS, 0);
      if (rawA > 1990 && rawA < 2100) angkatanSet.add(rawA);
    }
  }

  const targetTaNames = mappings
    ? mappings.filter((m) => m.target === 'tahun_ajaran').map((m) => m.name)
    : [...parsedMap.keys()].filter((name) => suggestTargetForTable(name) === 'tahun_ajaran');

  for (const name of targetTaNames) {
    const rows = getTableRows(parsedMap, name);
    if (!rows) continue;
    for (const r of rows) {
      const rawId = pickStr(r, ['id_tahun', 'kode_tahun', 'id', 'kode']);
      const label = pickStr(r, ['tahun', 'label', 'nama_tahun', 'tahun_ajaran', 'nama']) || rawId;
      const id = normalizeTahunId(rawId || label, '');
      if (id) tahunAjaranSet.add(id);
    }
  }

  const targetPayNames = mappings
    ? mappings.filter((m) => m.target === 'pembayaran' || m.target === 'kelas_siswa').map((m) => m.name)
    : [...parsedMap.keys()].filter((name) => {
        const t = suggestTargetForTable(name);
        return t === 'pembayaran' || t === 'kelas_siswa';
      });

  for (const name of targetPayNames) {
    const rows = getTableRows(parsedMap, name);
    if (!rows) continue;
    const isStorTable = name.toLowerCase().includes('stor');
    const dateKeys = isStorTable
      ? ['tglupdate', 'tgl_update', 'tanggal', 'tgl_bayar', 'tgl', 'tgl_transaksi', 'created_at']
      : ['tanggal', 'tgl_bayar', 'tgl', 'tgl_transaksi', 'tglupdate', 'tgl_update', 'created_at'];
    for (const r of rows) {
      const rawTa = pickStr(r, TAHUN_ID_KEYS);
      if (rawTa) {
        const idTa = normalizeTahunId(rawTa, '');
        if (idTa) tahunAjaranSet.add(idTa);
      }
      const parsedDate = tryParseDate(pickStr(r, dateKeys));
      if (parsedDate) {
        const yr = Number(parsedDate.slice(0, 4));
        if (Number.isInteger(yr) && yr > 1990 && yr < 2100) payYearSet.add(yr);
      }
    }
  }

  return {
    jenjang: [...jenjangSet].sort((a, b) => a.localeCompare(b, 'id')),
    angkatan: [...angkatanSet].sort((a, b) => b - a),
    tahun_ajaran: [...tahunAjaranSet].sort((a, b) => b.localeCompare(a, 'id')),
    pembayaran_years: [...payYearSet].sort((a, b) => b - a),
  };
}

// ---------- Normalization & Import Engine ----------
export interface LegacyImportProgressEvent {
  phase: 'importing' | 'saving';
  table?: string;
  target?: Exclude<LegacyTargetTable, 'skip'>;
  status?: 'active' | 'done';
  rows?: number;
  done_rows: number;
  total_rows: number;
  done_tables: number;
  total_tables: number;
  message: string;
}

const yieldEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function normalizeAndImportTables(
  parsedMap: ParsedDumpMap,
  mappings: LegacyImportMappingItem[],
  source: 'phpmyadmin' | 'dump',
  actor: { userId: string; username: string; namaLengkap: string; role: UserRole },
  enqueueForCloud = false,
  siswaFilter?: SiswaImportFilter,
  onProgress?: (event: LegacyImportProgressEvent) => void
): Promise<LegacyImportResult> {
  const db = getDb();
  const ts = new Date().toISOString();
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || 'TH2627';

  const summaries: LegacyImportTableSummary[] = [];
  const warnings: string[] = [];

  let totalRead = 0;
  let totalInserted = 0;
  let totalUpdated = 0;
  let totalSkipped = 0;

  // Build quick maps for reference lookups
  const jenjangIdMap = new Map(db.jenjang.map((j) => [j.id.toUpperCase(), j.id]));
  const jenjangNameMap = new Map(db.jenjang.map((j) => [j.nama.toLowerCase(), j.id]));

  const resolveJenjangId = (raw: string): string => {
    const clean = raw.trim();
    if (!clean) return db.jenjang[0]?.id || 'J01';
    const upper = clean.toUpperCase();
    if (jenjangIdMap.has(upper)) return jenjangIdMap.get(upper) as string;
    // Handle numeric legacy jenjang codes like '1', '01', '2', '02' -> 'J01', 'J02'
    if (/^\d{1,2}$/.test(clean)) {
      const padded = `J${clean.padStart(2, '0')}`;
      if (jenjangIdMap.has(padded)) return jenjangIdMap.get(padded) as string;
    }
    const jNumMatch = /^J0*(\d{1,2})$/i.exec(clean);
    if (jNumMatch) {
      const padded = `J${jNumMatch[1].padStart(2, '0')}`;
      if (jenjangIdMap.has(padded)) return jenjangIdMap.get(padded) as string;
    }
    const lower = clean.toLowerCase();
    const byName = jenjangNameMap.get(lower);
    if (byName) return byName;
    for (const j of db.jenjang) {
      const jNameLower = j.nama.toLowerCase();
      const wordRe = new RegExp(`(^|[^a-z0-9])${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
      if (wordRe.test(jNameLower)) return j.id;
    }
    return upper.slice(0, 10);
  };

  // Normalize jenjang token for symmetric matching (e.g. '02', '2', 'j02', 'J2' -> 'num:2')
  const jenjangNumericKey = (val: string): string | null => {
    const m = /^j?0*(\d{1,2})$/i.exec(val.trim());
    return m ? `num:${Number(m[1])}` : null;
  };

  // Precompute active siswa filter predicates
  const filterActive = isSiswaFilterActive(siswaFilter);
  const filterJenjangRaw = (siswaFilter?.jenjang || [])
    .map((j) => j.trim().toLowerCase())
    .filter(Boolean);
  const filterJenjangSet = new Set(filterJenjangRaw);
  const filterJenjangNumericSet = new Set<string>();
  const filterJenjangResolvedNames = new Set<string>();
  for (const fj of filterJenjangRaw) {
    const numKey = jenjangNumericKey(fj);
    if (numKey) filterJenjangNumericSet.add(numKey);
    const matchedDb = db.jenjang.find(
      (j) =>
        j.id.toLowerCase() === fj ||
        j.nama.toLowerCase() === fj ||
        (numKey !== null && jenjangNumericKey(j.id) === numKey)
    );
    if (matchedDb) {
      filterJenjangSet.add(matchedDb.id.toLowerCase());
      filterJenjangResolvedNames.add(matchedDb.nama.trim().toLowerCase());
      const mNum = jenjangNumericKey(matchedDb.id);
      if (mNum) filterJenjangNumericSet.add(mNum);
    }
  }
  const filterAngkatanSet = new Set(
    (siswaFilter?.angkatan || []).filter((n) => Number.isFinite(n))
  );
  const filterAngkatanMin =
    typeof siswaFilter?.angkatan_min === 'number' && Number.isFinite(siswaFilter.angkatan_min)
      ? siswaFilter.angkatan_min
      : null;
  const filterAngkatanMax =
    typeof siswaFilter?.angkatan_max === 'number' && Number.isFinite(siswaFilter.angkatan_max)
      ? siswaFilter.angkatan_max
      : null;
  const filterRelated = Boolean(filterActive && siswaFilter?.filter_related);
  const onlyExistingSiswa = Boolean(siswaFilter?.only_existing_siswa);
  const filterIdTahunSet = new Set(
    (siswaFilter?.id_tahun || []).map((t) => normalizeTahunId(t, '').toUpperCase()).filter(Boolean)
  );
  const filterPayYearsSet = new Set(
    (siswaFilter?.pembayaran_years || []).filter((y) => Number.isInteger(y) && y > 1990 && y < 2100)
  );
  const hasSiswaTableSelected = mappings.some((m) => m.target === 'siswa');
  const existingSiswaNis = new Set(db.siswa.map((s) => normalizeNisKey(s.nis)));
  const keptSiswaNis = new Set<string>();
  const filteredOutSiswaNis = new Set<string>();
  const jenjangNameByIdLower = new Map(db.jenjang.map((j) => [j.id.toLowerCase(), j.nama.trim().toLowerCase()]));

  const matchesSiswaFilter = (rawJenjang: string, resolvedId: string, angkatan: number): boolean => {
    if (!filterActive) return true;
    if (filterJenjangSet.size > 0) {
      const rawLower = rawJenjang.trim().toLowerCase();
      const idLower = resolvedId.trim().toLowerCase();
      const resolvedName = jenjangNameByIdLower.get(idLower) || '';
      const rawNum = jenjangNumericKey(rawLower);
      const idNum = jenjangNumericKey(idLower);

      const jenjangMatched =
        (rawLower !== '' && filterJenjangSet.has(rawLower)) ||
        (idLower !== '' && filterJenjangSet.has(idLower)) ||
        (resolvedName !== '' && filterJenjangSet.has(resolvedName)) ||
        (rawNum !== null && filterJenjangNumericSet.has(rawNum)) ||
        (idNum !== null && filterJenjangNumericSet.has(idNum)) ||
        (rawLower !== '' && filterJenjangResolvedNames.has(rawLower)) ||
        (rawLower !== '' &&
          [...filterJenjangResolvedNames].some((fn) => {
            const esc = rawLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`, 'i').test(fn);
          })) ||
        (resolvedName !== '' && filterJenjangResolvedNames.has(resolvedName));
      if (!jenjangMatched) return false;
    }
    if (filterAngkatanSet.size > 0 && !filterAngkatanSet.has(angkatan)) {
      return false;
    }
    if (filterAngkatanMin !== null && angkatan < filterAngkatanMin) {
      return false;
    }
    if (filterAngkatanMax !== null && angkatan > filterAngkatanMax) {
      return false;
    }
    return true;
  };

  // Ensure master tables & siswa run before dependent tables when filtering is active
  const orderedMappings = [...mappings].sort((a, b) => {
    const rank = (t: LegacyTargetTable) => {
      if (t === 'jenjang' || t === 'tahun_ajaran' || t === 'jenis_bayar' || t === 'jenis_masuk' || t === 'jenis_keluar') return 0;
      if (t === 'siswa') return 1;
      if (t === 'kelas_siswa' || t === 'pembayaran') return 2;
      return 3;
    };
    return rank(a.target) - rank(b.target);
  });

  const activeMappings = orderedMappings.filter((m) => m.target !== 'skip');
  const totalTables = activeMappings.length;
  let totalRowsAll = 0;
  for (const m of activeMappings) {
    const tblRows = getTableRows(parsedMap, m.name);
    if (tblRows) totalRowsAll += tblRows.length;
  }
  let doneTables = 0;
  let doneRows = 0;

  // Buffer sync queue writes and flush in chunks of 2,000 rows to avoid Windows EPERM rename storms
  const ROW_YIELD_CHUNK = 2000;
  const SYNC_FLUSH_CHUNK = 2000;
  const pendingSyncBatch: SyncBatchEntry[] = [];
  let queuedTotal = 0;
  let skippedQueueUnchanged = 0;
  const queueForCloud = (entityType: string, entityId: string, payload: Record<string, unknown>) => {
    if (!enqueueForCloud) return;
    pendingSyncBatch.push({ entityType, entityId, operation: 'upsert', payload });
  };
  const flushSyncBatchIfNeeded = async (force = false) => {
    if (!enqueueForCloud || pendingSyncBatch.length === 0) return;
    if (!force && pendingSyncBatch.length < SYNC_FLUSH_CHUNK) return;
    const toFlush = pendingSyncBatch.splice(0, pendingSyncBatch.length);
    for (let i = 0; i < toFlush.length; i += SYNC_FLUSH_CHUNK) {
      const slice = toFlush.slice(i, i + SYNC_FLUSH_CHUNK);
      enqueueSyncBatch(slice, SYNC_FLUSH_CHUNK);
      queuedTotal += slice.length;
      onProgress?.({
        phase: force ? 'saving' : 'importing',
        done_rows: doneRows,
        total_rows: totalRowsAll,
        done_tables: doneTables,
        total_tables: totalTables,
        message: `Menyimpan antrean sinkronisasi (${queuedTotal.toLocaleString('id-ID')} baris diproses)...`,
      });
      await yieldEventLoop();
    }
  };

  // Pre-build O(1) lookup maps for fast bulk upsert across large datasets
  const jenjangIdxMap = new Map<string, number>();
  db.jenjang.forEach((j, i) => jenjangIdxMap.set(j.id.toUpperCase(), i));
  const tahunIdxMap = new Map<string, number>();
  db.tahun_ajaran.forEach((t, i) => tahunIdxMap.set(t.id, i));
  const jenisBayarIdxMap = new Map<string, number>();
  db.jenis_bayar.forEach((j, i) => jenisBayarIdxMap.set(j.id, i));

  for (const item of orderedMappings) {
    if (item.target === 'skip') continue;
    const rows = getTableRows(parsedMap, item.name);
    if (!rows) {
      warnings.push(`Tabel "${item.name}" tidak ditemukan dalam hasil ekspor.`);
      doneTables++;
      onProgress?.({
        phase: 'importing',
        table: item.name,
        target: item.target,
        status: 'done',
        rows: 0,
        done_rows: doneRows,
        total_rows: totalRowsAll,
        done_tables: doneTables,
        total_tables: totalTables,
        message: `Tabel ${item.name} dilewati (tidak ditemukan dalam ekspor)`,
      });
      await yieldEventLoop();
      continue;
    }

    onProgress?.({
      phase: 'importing',
      table: item.name,
      target: item.target,
      status: 'active',
      rows: rows.length,
      done_rows: doneRows,
      total_rows: totalRowsAll,
      done_tables: doneTables,
      total_tables: totalTables,
      message: `Memproses tabel ${item.name} (0/${rows.length.toLocaleString('id-ID')} baris)...`,
    });
    await yieldEventLoop();

    const summary: LegacyImportTableSummary = {
      source_table: item.name,
      target: item.target,
      read_count: rows.length,
      inserted: 0,
      updated: 0,
      skipped: 0,
      adjustments: [],
    };
    const adjSet = new Set<string>();
    const addAdj = (txt: string) => adjSet.add(txt);

    totalRead += rows.length;

    const tableStartDoneRows = doneRows;
    if (item.target === 'jenjang') {
      for (const r of rows) {
        const usedLegacyKelasCols = !pickStr(r, ['id_jenjang', 'kode_jenjang']) && Boolean(pickStr(r, ['id_kelas']));
        const id = pickStr(r, ['id_jenjang', 'kode_jenjang', 'id_kelas', 'id', 'kode']).toUpperCase().slice(0, 10);
        const nama = pickStr(r, ['nama_jenjang', 'jenjang', 'kelas', 'nama', 'ket', 'keterangan']);
        if (!id || !nama) {
          summary.skipped++;
          continue;
        }
        if (usedLegacyKelasCols) addAdj('Memetakan struktur lama id_kelas | kelas ke Jenjang (id | nama)');
        const activeRaw = pickStr(r, ['is_active', 'aktif', 'status']);
        const isActive = activeRaw ? !['0', 'false', 'nonaktif', 'tidak'].includes(activeRaw.toLowerCase()) : true;
        if (!activeRaw) addAdj('Menambahkan status is_active = aktif otomatis');
        const idx = jenjangIdxMap.get(id) ?? -1;
        const prev = idx >= 0 ? db.jenjang[idx] : undefined;
        const rawKodeSekolah = pickStr(r, ['kode_sekolah', 'kd_sekolah']);
        const kodeSekolah = rawKodeSekolah
          ? normalizeKodeSekolah(rawKodeSekolah)
          : normalizeKodeSekolah(prev?.kode_sekolah);
        const rec: Jenjang = { id, nama, kode_sekolah: kodeSekolah, is_active: isActive };
        let changed = true;
        if (idx >= 0 && prev) {
          changed =
            prev.nama !== rec.nama ||
            prev.is_active !== rec.is_active ||
            normalizeKodeSekolah(prev.kode_sekolah) !== rec.kode_sekolah;
          db.jenjang[idx] = rec;
          summary.updated++;
        } else {
          jenjangIdxMap.set(id, db.jenjang.length);
          db.jenjang.push(rec);
          summary.inserted++;
        }
        jenjangIdMap.set(id, id);
        jenjangNameMap.set(nama.toLowerCase(), id);
        jenjangNameByIdLower.set(id.toLowerCase(), nama.trim().toLowerCase());
        if (changed) {
          queueForCloud('jenjang', rec.id, rec as unknown as Record<string, unknown>);
        } else if (enqueueForCloud) {
          skippedQueueUnchanged++;
        }
      }
      doneRows = tableStartDoneRows + rows.length;
    } else if (item.target === 'tahun_ajaran') {
      for (const r of rows) {
        const rawId = pickStr(r, ['id_tahun', 'kode_tahun', 'id', 'kode']);
        const label = pickStr(r, ['tahun', 'label', 'nama_tahun', 'tahun_ajaran', 'nama']) || rawId;
        const id = normalizeTahunId(rawId || label, '');
        if (!id || !label) {
          summary.skipped++;
          continue;
        }
        const statusRaw = pickStr(r, ['is_active', 'aktif', 'status']);
        const isActive = ['1', 'true', 'aktif', 'y', 'ya'].includes(statusRaw.toLowerCase());
        const idx = tahunIdxMap.get(id) ?? -1;
        const rec: TahunAjaran = { id, label, is_active: isActive };
        let changed = true;
        if (idx >= 0) {
          const prev = db.tahun_ajaran[idx];
          changed = prev.label !== rec.label || prev.is_active !== rec.is_active;
          db.tahun_ajaran[idx] = rec;
          summary.updated++;
        } else {
          tahunIdxMap.set(id, db.tahun_ajaran.length);
          db.tahun_ajaran.push(rec);
          summary.inserted++;
        }
        if (changed) {
          queueForCloud('tahun_ajaran', rec.id, rec as unknown as Record<string, unknown>);
        } else if (enqueueForCloud) {
          skippedQueueUnchanged++;
        }
      }
      doneRows = tableStartDoneRows + rows.length;
    } else if (item.target === 'jenis_bayar') {
      for (const r of rows) {
        let id = pickStr(r, ['id_jenis', 'kode', 'id', 'jenis', 'kd_bayar']).toUpperCase().slice(0, 10);
        if (!id) {
          summary.skipped++;
          continue;
        }
        if (id === 'SP') {
          id = 'SPP';
          addAdj('Kode SP lama digabung menjadi SPP');
        }
        const nama = pickStr(r, ['nama_jenis', 'nama', 'jenis_bayar', 'uraian', 'ket']) || id;
        const nominal = pickNum(r, ['nominal_default', 'nominal', 'biaya', 'tarif'], 0);
        const ket = pickStr(r, ['ket', 'keterangan', 'deskripsi']);
        const rec: JenisBayar = { id, nama, nominal_default: nominal, ket, is_spp: id === 'SPP' };
        const idx = jenisBayarIdxMap.get(id) ?? -1;
        let changed = true;
        if (idx >= 0) {
          const prev = db.jenis_bayar[idx];
          changed =
            prev.nama !== rec.nama ||
            prev.nominal_default !== rec.nominal_default ||
            prev.ket !== rec.ket ||
            prev.is_spp !== rec.is_spp;
          db.jenis_bayar[idx] = { ...prev, ...rec, is_spp: id === 'SPP' };
          summary.updated++;
        } else {
          jenisBayarIdxMap.set(id, db.jenis_bayar.length);
          db.jenis_bayar.push(rec);
          summary.inserted++;
        }
        if (changed) {
          queueForCloud('jenis_bayar', rec.id, rec as unknown as Record<string, unknown>);
        } else if (enqueueForCloud) {
          skippedQueueUnchanged++;
        }
      }
      doneRows = tableStartDoneRows + rows.length;
    } else if (item.target === 'jenis_masuk' || item.target === 'jenis_keluar') {
      const targetList = item.target === 'jenis_masuk' ? db.jenis_masuk : db.jenis_keluar;
      const jenisKasIdxMap = new Map<string, number>();
      targetList.forEach((j, i) => jenisKasIdxMap.set(j.id, i));
      for (const r of rows) {
        const id = pickStr(r, ['id_jenis', 'kode', 'id', 'kd_jenis']).toUpperCase().slice(0, 10);
        if (!id) {
          summary.skipped++;
          continue;
        }
        const nama = pickStr(r, ['nama_jenis', 'nama', 'jenis', 'uraian']) || id;
        const nominal = pickNum(r, ['nominal_default', 'nominal', 'jumlah'], 0);
        const ket = pickStr(r, ['ket', 'keterangan']);
        const rec: JenisKas = { id, nama, nominal_default: nominal, ket };
        const idx = jenisKasIdxMap.get(id) ?? -1;
        let changed = true;
        if (idx >= 0) {
          const prev = targetList[idx];
          changed = prev.nama !== rec.nama || prev.nominal_default !== rec.nominal_default || prev.ket !== rec.ket;
          targetList[idx] = rec;
          summary.updated++;
        } else {
          jenisKasIdxMap.set(id, targetList.length);
          targetList.push(rec);
          summary.inserted++;
        }
        if (changed) {
          queueForCloud(item.target, rec.id, rec as unknown as Record<string, unknown>);
        } else if (enqueueForCloud) {
          skippedQueueUnchanged++;
        }
      }
      doneRows = tableStartDoneRows + rows.length;
    } else if (item.target === 'siswa') {
      addAdj('Kolom orang tua/alamat/foto lama yang tidak digunakan otomatis dirampingkan');
      const siswaIdxMap = new Map<string, number>();
      db.siswa.forEach((s, i) => siswaIdxMap.set(s.nis, i));
      let filteredOutCount = 0;
      let missingKeyCount = 0;
      const seenJenjangSample = new Set<string>();
      const seenAngkatanSample = new Set<string>();
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const nama = pickStr(r, SISWA_NAMA_KEYS);
        if (!nis || !nama) {
          missingKeyCount++;
          summary.skipped++;
        } else {
          const rawJenjang = pickStr(r, SISWA_JENJANG_KEYS);
          const idJenjang = resolveJenjangId(rawJenjang);
          const kelas = pickStr(r, SISWA_KELAS_KEYS) || '-';
          const sppNominal = pickNum(r, ['spp_nominal', 'spp', 'nominal_spp', 'biaya_spp', 'iuran'], 0);
          const rawAngkatanVal = pickStr(r, SISWA_ANGKATAN_KEYS);
          const angkatanParsed = pickYear(r, SISWA_ANGKATAN_KEYS, 0);
          const angkatan = angkatanParsed > 1990 && angkatanParsed < 2100 ? angkatanParsed : new Date().getFullYear();

          if (seenJenjangSample.size < 8) seenJenjangSample.add(rawJenjang || '(kosong)');
          if (seenAngkatanSample.size < 8) seenAngkatanSample.add(rawAngkatanVal || '(kosong)');

          const trimmedNis = normalizeNisKey(nis);
          if (filterActive && !matchesSiswaFilter(rawJenjang, idJenjang, angkatan)) {
            filteredOutSiswaNis.add(trimmedNis);
            filteredOutCount++;
            summary.skipped++;
          } else {
            keptSiswaNis.add(trimmedNis);
            const ttl = pickStr(r, ['ttl', 'tempat_tgl_lahir', 'tgl_lahir']);
            const kelRaw = pickStr(r, ['kelamin', 'jk', 'jenis_kelamin', 'gender']).toUpperCase();
            const kelamin: '' | 'L' | 'P' =
              kelRaw.startsWith('L') ? 'L' : kelRaw.startsWith('P') || kelRaw.startsWith('W') ? 'P' : '';
            const createdAt = normalizeDate(pickStr(r, ['created_at', 'tgl_daftar', 'tgl_input']));

            const rec: Siswa = {
              nis: trimmedNis,
              nama: nama.slice(0, 120),
              id_jenjang: idJenjang,
              kelas: kelas.slice(0, 40),
              spp_nominal: sppNominal,
              angkatan,
              ttl: ttl.slice(0, 100),
              kelamin,
              created_at: createdAt,
              updated_at: ts,
              deleted_at: null,
            };
            const idx = siswaIdxMap.get(rec.nis) ?? -1;
            let changed = true;
            if (idx >= 0) {
              const prev = db.siswa[idx];
              changed =
                prev.nama !== rec.nama ||
                prev.id_jenjang !== rec.id_jenjang ||
                prev.kelas !== rec.kelas ||
                prev.spp_nominal !== rec.spp_nominal ||
                prev.angkatan !== rec.angkatan ||
                prev.ttl !== rec.ttl ||
                prev.kelamin !== rec.kelamin ||
                prev.deleted_at !== null;
              db.siswa[idx] = changed ? rec : prev;
              summary.updated++;
            } else {
              siswaIdxMap.set(rec.nis, db.siswa.length);
              db.siswa.push(rec);
              summary.inserted++;
            }
            if (changed) {
              queueForCloud('siswa', rec.nis, rec as unknown as Record<string, unknown>);
              if (pendingSyncBatch.length >= SYNC_FLUSH_CHUNK) await flushSyncBatchIfNeeded(false);
            } else if (enqueueForCloud) {
              skippedQueueUnchanged++;
            }
          }
        }
        if ((rIdx + 1) % ROW_YIELD_CHUNK === 0) {
          doneRows = tableStartDoneRows + rIdx + 1;
          onProgress?.({
            phase: 'importing',
            table: item.name,
            target: item.target,
            status: 'active',
            rows: rows.length,
            done_rows: doneRows,
            total_rows: totalRowsAll,
            done_tables: doneTables,
            total_tables: totalTables,
            message: `Memproses ${item.name} (${(rIdx + 1).toLocaleString('id-ID')}/${rows.length.toLocaleString('id-ID')} baris)...`,
          });
          await yieldEventLoop();
        }
      }
      doneRows = tableStartDoneRows + rows.length;
      if (missingKeyCount > 0) {
        addAdj(`${missingKeyCount} baris siswa dilewati karena kolom NIS/nama kosong`);
      }
      if (filteredOutCount > 0) {
        addAdj(`${filteredOutCount} siswa dilewati karena tidak sesuai filter Jenjang/Angkatan`);
      }
      if (rows.length > 0 && summary.inserted === 0 && summary.updated === 0) {
        const sampleCols = [...rows[0].keys()].slice(0, 12).join(', ');
        const jSample = [...seenJenjangSample].join(', ') || '-';
        const aSample = [...seenAngkatanSample].join(', ') || '-';
        warnings.push(
          `Tabel "${item.name}": 0 siswa lolos impor. Nilai jenjang terdeteksi: [${jSample}], angkatan: [${aSample}]. Kolom sumber: [${sampleCols}].`
        );
      }
    } else if (item.target === 'kelas_siswa') {
      const ksIdxById = new Map<string, number>();
      const ksIdxByNisTa = new Map<string, number>();
      db.kelas_siswa.forEach((k, i) => {
        ksIdxById.set(k.id, i);
        if (!k.deleted_at) {
          ksIdxByNisTa.set(`${k.nis}\0${k.id_tahun}`, i);
        }
      });
      const seenNisTaThisTable = new Set<string>();
      const collapsedSample: string[] = [];
      let relatedSkipped = 0;
      let missingKeyCount = 0;
      let yearSkipped = 0;
      let inferredTaFromDateCount = 0;
      let fallbackActiveTaCount = 0;
      let collapsedSameNisTaCount = 0;
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const namaKelas = pickStr(r, KELAS_NAMA_KEYS);
        if (!nis || !namaKelas) {
          missingKeyCount++;
          summary.skipped++;
        } else {
          const trimmedNis = normalizeNisKey(nis);
          const blockedByFilterRelated =
            filterRelated &&
            (filteredOutSiswaNis.has(trimmedNis) ||
              (hasSiswaTableSelected && !keptSiswaNis.has(trimmedNis) && !existingSiswaNis.has(trimmedNis)));
          const blockedByExistingOnly =
            onlyExistingSiswa && !existingSiswaNis.has(trimmedNis) && !keptSiswaNis.has(trimmedNis);
          if (blockedByFilterRelated || blockedByExistingOnly) {
            relatedSkipped++;
            summary.skipped++;
          } else {
            const rawDateStr = pickStr(r, ['tgl_upload', 'tanggal', 'tgl_update', 'created_at']);
            const parsedDate = tryParseDate(rawDateStr);
            const tglUpload = parsedDate || normalizeDate(rawDateStr);
            const rawTa = pickStr(r, TAHUN_ID_KEYS);
            let idTahun = normalizeTahunId(rawTa, '');
            if (!idTahun) {
              const inferredTa = parsedDate ? inferTahunIdFromDate(parsedDate) : '';
              if (inferredTa) {
                idTahun = inferredTa;
                inferredTaFromDateCount++;
              } else {
                idTahun = activeTa;
                fallbackActiveTaCount++;
              }
            }
            if (filterIdTahunSet.size > 0 && !filterIdTahunSet.has(idTahun.toUpperCase())) {
              yearSkipped++;
              summary.skipped++;
            } else {
              const rawId = pickStr(r, ['id']);
              const nisTaKey = `${trimmedNis}\0${idTahun}`;
              let idx = -1;
              if (rawId && ksIdxById.has(rawId)) {
                const candidateIdx = ksIdxById.get(rawId)!;
                const candidate = db.kelas_siswa[candidateIdx];
                if (candidate && candidate.nis === trimmedNis && candidate.id_tahun === idTahun) {
                  idx = candidateIdx;
                }
              }
              if (idx < 0) {
                idx = ksIdxByNisTa.get(nisTaKey) ?? -1;
              }
              const deterministicId = stableId('ks', `${trimmedNis}|${idTahun}`);
              const safeId =
                rawId && (!ksIdxById.has(rawId) || idx === ksIdxById.get(rawId))
                  ? rawId
                  : deterministicId;
              const rec: KelasSiswa = {
                id: safeId,
                nis: trimmedNis,
                id_tahun: idTahun,
                nama_kelas: namaKelas.slice(0, 40),
                tgl_upload: tglUpload,
                updated_at: ts,
                deleted_at: null,
              };
              let changed = true;
              let finalRec = rec;
              if (idx >= 0) {
                if (seenNisTaThisTable.has(nisTaKey)) {
                  collapsedSameNisTaCount++;
                  if (collapsedSample.length < 3) {
                    collapsedSample.push(`${trimmedNis}/${idTahun}`);
                  }
                }
                const prev = db.kelas_siswa[idx];
                finalRec = { ...rec, id: prev.id };
                changed =
                  prev.nis !== finalRec.nis ||
                  prev.id_tahun !== finalRec.id_tahun ||
                  prev.nama_kelas !== finalRec.nama_kelas ||
                  prev.tgl_upload !== finalRec.tgl_upload ||
                  prev.deleted_at !== null;
                db.kelas_siswa[idx] = changed ? finalRec : prev;
                ksIdxByNisTa.set(nisTaKey, idx);
                summary.updated++;
              } else {
                const newIdx = db.kelas_siswa.length;
                ksIdxById.set(rec.id, newIdx);
                ksIdxByNisTa.set(nisTaKey, newIdx);
                db.kelas_siswa.push(rec);
                summary.inserted++;
              }
              seenNisTaThisTable.add(nisTaKey);
              if (changed) {
                queueForCloud('kelas_siswa', finalRec.id, finalRec as unknown as Record<string, unknown>);
                if (pendingSyncBatch.length >= SYNC_FLUSH_CHUNK) await flushSyncBatchIfNeeded(false);
              } else if (enqueueForCloud) {
                skippedQueueUnchanged++;
              }
            }
          }
        }
        if ((rIdx + 1) % ROW_YIELD_CHUNK === 0) {
          doneRows = tableStartDoneRows + rIdx + 1;
          onProgress?.({
            phase: 'importing',
            table: item.name,
            target: item.target,
            status: 'active',
            rows: rows.length,
            done_rows: doneRows,
            total_rows: totalRowsAll,
            done_tables: doneTables,
            total_tables: totalTables,
            message: `Memproses ${item.name} (${(rIdx + 1).toLocaleString('id-ID')}/${rows.length.toLocaleString('id-ID')} baris)...`,
          });
          await yieldEventLoop();
        }
      }
      doneRows = tableStartDoneRows + rows.length;
      if (inferredTaFromDateCount > 0) {
        addAdj(`${inferredTaFromDateCount} baris memakai Tahun Ajaran yang diturunkan dari tanggal upload`);
      }
      if (missingKeyCount > 0) {
        addAdj(`${missingKeyCount} baris mapping dilewati karena kolom NIS/kelas kosong`);
      }
      if (relatedSkipped > 0) {
        addAdj(`${relatedSkipped} mapping kelas dilewati mengikuti filter siswa`);
      }
      if (yearSkipped > 0) {
        addAdj(`${yearSkipped} mapping kelas dilewati karena di luar filter Tahun Ajaran`);
      }
      if (fallbackActiveTaCount > 0) {
        const sampleCols = rows.length > 0 ? [...rows[0].keys()].slice(0, 12).join(', ') : '-';
        warnings.push(
          `Tabel "${item.name}": ${fallbackActiveTaCount} baris tidak memiliki kolom Tahun Ajaran yang dikenali sehingga jatuh ke TA aktif (${activeTa}). Kolom sumber: [${sampleCols}].`
        );
      }
      if (collapsedSameNisTaCount > 0) {
        warnings.push(
          `Tabel "${item.name}": ${collapsedSameNisTaCount} baris menimpa riwayat kelas lain karena memiliki kombinasi (NIS, Tahun Ajaran) yang sama${collapsedSample.length > 0 ? ` (contoh: ${collapsedSample.join(', ')})` : ''}.`
        );
      }
      if (rows.length > 0 && summary.inserted === 0 && summary.updated === 0) {
        const sampleCols = [...rows[0].keys()].slice(0, 12).join(', ');
        warnings.push(
          `Tabel "${item.name}": 0 mapping kelas lolos impor${relatedSkipped > 0 ? ' (semua tersaring filter siswa)' : ''}. Kolom sumber: [${sampleCols}].`
        );
      }
    } else if (item.target === 'pembayaran') {
      const siswaByNis = new Map<string, Siswa>();
      for (const s of db.siswa) {
        siswaByNis.set(s.nis, s);
        siswaByNis.set(normalizeNisKey(s.nis), s);
      }
      const PAY_FLUSH_CHUNK = 500;
      const payBatch: Pembayaran[] = [];
      const pendingPayById = new Map<string, Pembayaran>();
      const pendingPayBySppKey = new Map<string, Pembayaran>();
      const flushPayBatch = () => {
        if (payBatch.length === 0) return;
        upsertPembayaranBatch(payBatch);
        payBatch.length = 0;
        pendingPayById.clear();
        pendingPayBySppKey.clear();
      };

      const isStorTable = item.name.toLowerCase().includes('stor');
      const dateKeys = isStorTable
        ? ['tglupdate', 'tgl_update', 'tanggal', 'tgl_bayar', 'tgl', 'tgl_transaksi', 'created_at']
        : ['tanggal', 'tgl_bayar', 'tgl', 'tgl_transaksi', 'tglupdate', 'tgl_update', 'created_at'];
      let unifiedSpCount = 0;
      let relatedSkipped = 0;
      let yearSkipped = 0;
      let usedTglUpdate = false;
      let convertedBulan = false;

      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const nominal = pickNum(r, ['nominal', 'jumlah', 'bayar', 'total'], 0);
        if (!nis || nominal <= 0) {
          summary.skipped++;
        } else {
          const trimmedNis = normalizeNisKey(nis);
          const blockedByFilterRelated =
            filterRelated &&
            (filteredOutSiswaNis.has(trimmedNis) ||
              (hasSiswaTableSelected && !keptSiswaNis.has(trimmedNis) && !existingSiswaNis.has(trimmedNis)));
          const blockedByExistingOnly =
            onlyExistingSiswa && !existingSiswaNis.has(trimmedNis) && !keptSiswaNis.has(trimmedNis);

          if (blockedByFilterRelated || blockedByExistingOnly) {
            relatedSkipped++;
            summary.skipped++;
          } else {
            const rawTanggalStr = pickStr(r, ['tglupdate', 'tgl_update']);
            if (isStorTable && !usedTglUpdate && rawTanggalStr && tryParseDate(rawTanggalStr)) {
              usedTglUpdate = true;
            }
            const tanggal = pickDate(r, dateKeys);
            const idTahun = normalizeTahunId(pickStr(r, TAHUN_ID_KEYS), activeTa);
            const txYear = Number(tanggal.slice(0, 4));
            const outOfTaFilter = filterIdTahunSet.size > 0 && !filterIdTahunSet.has(idTahun.toUpperCase());
            const outOfYearFilter = filterPayYearsSet.size > 0 && !filterPayYearsSet.has(txYear);

            if (outOfTaFilter || outOfYearFilter) {
              yearSkipped++;
              summary.skipped++;
            } else {
              const siswa = siswaByNis.get(trimmedNis) || siswaByNis.get(nis);
              const rawJenis =
                pickStr(r, ['jenis', 'id_jenis', 'kd_bayar', 'jenis_bayar', 'kode_bayar']) ||
                (item.name.toLowerCase().includes('spp') ? 'SPP' : 'LAIN');
              let jenis = rawJenis.trim().toUpperCase();
              if (jenis === 'SP') {
                jenis = 'SPP';
                unifiedSpCount++;
              }
              const rawBulan = pickStr(r, ['id_bulan', 'bulan', 'bln']);
              const idBulan = jenis === 'SPP' ? normalizeBulanId(rawBulan) : null;
              if (!convertedBulan && rawBulan && idBulan) convertedBulan = true;

              const idJenjang = resolveJenjangId(
                pickStr(r, ['id_jenjang', 'jenjang', 'unit', 'id_kelas']) || siswa?.id_jenjang || db.jenjang[0]?.id || 'J01'
              );
              const ketKelas = pickStr(r, ['ket_kelas', 'kelas', 'nama_kelas']) || siswa?.kelas || '-';
              const rawIdBayar = pickStr(r, ['id_bayar', 'id_pembayaran', 'id', 'id_transaksi']);
              const idBayar =
                idBulan && jenis === 'SPP'
                  ? `${nis}-${idBulan}-${idTahun}`
                  : rawIdBayar || `${nis}-${jenis}-${tanggal}-${rIdx}`;
              const kodeTransaksi =
                pickStr(r, ['kode_transaksi', 'no_kwitansi', 'no_struk', 'kode', 'no_transaksi']) ||
                `LEG-${tanggal.replace(/-/g, '')}-${nis}`;
              const keterangan = pickStr(r, ['keterangan', 'ket', 'catatan', 'uraian']);

              const id = stableId('pay', `${item.name}|${rawIdBayar || idBayar}|${tanggal}|${nominal}|${rIdx}`);
              const rec: Pembayaran = {
                id,
                kode_transaksi: kodeTransaksi.slice(0, 40),
                id_bayar: idBayar.slice(0, 80),
                nis: nis.slice(0, 30),
                id_jenjang: idJenjang,
                ket_kelas: ketKelas.slice(0, 40),
                id_tahun: idTahun,
                jenis: jenis.slice(0, 10),
                id_bulan: idBulan,
                nominal,
                tanggal,
                keterangan: keterangan.slice(0, 160),
                user_id: actor.userId,
                updated_at: ts,
                deleted_at: null,
              };

              const sppKey = idBulan && jenis === 'SPP' ? `${trimmedNis}\0${rec.id_tahun}\0${idBulan}` : null;
              const prev =
                pendingPayById.get(rec.id) ??
                (sppKey ? pendingPayBySppKey.get(sppKey) : undefined) ??
                getPembayaranById(rec.id, true) ??
                (idBulan && jenis === 'SPP' ? findActiveSppDuplicate(rec.nis, rec.id_tahun, idBulan) : null);
              let changed = true;
              let finalRec = rec;
              if (prev) {
                finalRec = { ...rec, id: prev.id };
                changed =
                  prev.kode_transaksi !== finalRec.kode_transaksi ||
                  prev.id_jenjang !== finalRec.id_jenjang ||
                  prev.ket_kelas !== finalRec.ket_kelas ||
                  prev.id_tahun !== finalRec.id_tahun ||
                  prev.jenis !== finalRec.jenis ||
                  prev.id_bulan !== finalRec.id_bulan ||
                  prev.nominal !== finalRec.nominal ||
                  prev.tanggal !== finalRec.tanggal ||
                  prev.keterangan !== finalRec.keterangan ||
                  prev.deleted_at !== null;
                if (changed) {
                  payBatch.push(finalRec);
                  pendingPayById.set(finalRec.id, finalRec);
                  if (sppKey) pendingPayBySppKey.set(sppKey, finalRec);
                }
                summary.updated++;
              } else {
                payBatch.push(rec);
                pendingPayById.set(rec.id, rec);
                if (sppKey) pendingPayBySppKey.set(sppKey, rec);
                summary.inserted++;
              }
              if (payBatch.length >= PAY_FLUSH_CHUNK) flushPayBatch();
              if (changed) {
                queueForCloud('pembayaran', finalRec.id, finalRec as unknown as Record<string, unknown>);
                if (pendingSyncBatch.length >= SYNC_FLUSH_CHUNK) await flushSyncBatchIfNeeded(false);
              } else if (enqueueForCloud) {
                skippedQueueUnchanged++;
              }
            }
          }
        }
        if ((rIdx + 1) % ROW_YIELD_CHUNK === 0) {
          doneRows = tableStartDoneRows + rIdx + 1;
          onProgress?.({
            phase: 'importing',
            table: item.name,
            target: item.target,
            status: 'active',
            rows: rows.length,
            done_rows: doneRows,
            total_rows: totalRowsAll,
            done_tables: doneTables,
            total_tables: totalTables,
            message: `Memproses ${item.name} (${(rIdx + 1).toLocaleString('id-ID')}/${rows.length.toLocaleString('id-ID')} baris)...`,
          });
          await yieldEventLoop();
        }
      }
      flushPayBatch();
      doneRows = tableStartDoneRows + rows.length;
      if (usedTglUpdate) addAdj('Tanggal transaksi diambil dari kolom tglupdate');
      if (convertedBulan) addAdj('Nama/angka bulan SPP dikonversi ke kode akademik 001A–012L');
      if (unifiedSpCount > 0) {
        addAdj(`${unifiedSpCount} transaksi berkode SP lama disatukan ke kode SPP`);
      }
      if (relatedSkipped > 0) {
        addAdj(`${relatedSkipped} transaksi pembayaran dilewati (tidak cocok data siswa)`);
      }
      if (yearSkipped > 0) {
        addAdj(`${yearSkipped} transaksi pembayaran dilewati (di luar filter Tahun Ajaran / Tahun)`);
      }
    } else if (item.target === 'pemasukan' || item.target === 'pengeluaran') {
      const kasTarget = item.target;
      const KAS_FLUSH_CHUNK = 500;
      const kasBatch: KasEntry[] = [];
      const pendingKasById = new Map<string, KasEntry>();
      const flushKasBatch = () => {
        if (kasBatch.length === 0) return;
        upsertKasBatch(kasTarget, kasBatch);
        kasBatch.length = 0;
        pendingKasById.clear();
      };
      const defaultKode = kasTarget === 'pemasukan' ? 'LL' : 'PU';
      const jenisKeys = [
        'id_jenis',
        'jenis',
        'jenis_masuk',
        'jenis_keluar',
        'jns_masuk',
        'jns_keluar',
        'jns',
        'kode_jenis',
        'kd_jenis',
        'kd_masuk',
        'kd_keluar',
        'kode_masuk',
        'kode_keluar',
        'kategori',
        'id_kategori',
        'kategori_id',
        'kd_kat',
        'kode_kat',
        'id_pos',
        'pos',
        'kode',
      ];
      const dateKeys = [
        'tanggal',
        'tgl',
        'tgl_masuk',
        'tgl_keluar',
        'tgl_transaksi',
        'tgl_trx',
        'tgl_input',
        'tgl_bayar',
        'tgl_catatan',
        'tglupdate',
        'tgl_update',
        'date',
        'waktu',
        'created_at',
        'timestamp',
      ];
      const ketKeys = [
        'keterangan',
        'ket',
        'ket_masuk',
        'ket_keluar',
        'ket_transaksi',
        'uraian',
        'deskripsi',
        'catatan',
        'rincian',
        'perihal',
        'keperluan',
        'memo',
        'detail',
        'nama',
        'nama_transaksi',
        'nama_masuk',
        'nama_keluar',
        'berita',
        'note',
        'judul',
        'item',
      ];
      const rawIdKeys = [
        'id',
        'id_pemasukan',
        'id_pengeluaran',
        'id_masuk',
        'id_keluar',
        'id_kas',
        'id_trx',
        'id_transaksi',
        'no_bukti',
        'no_kwitansi',
        'no_trx',
        'kode_transaksi',
        'no',
      ];
      let preferredNominalKey: string | undefined;
      const usedNominalCols = new Set<string>();
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const pickedNom = pickKasNominal(r, preferredNominalKey);
        const nominal = pickedNom.value;
        if (pickedNom.key) {
          usedNominalCols.add(pickedNom.key);
          if (!preferredNominalKey) preferredNominalKey = pickedNom.key;
        }
        if (nominal <= 0) {
          summary.skipped++;
        } else {
          const idJenis = (pickStr(r, jenisKeys) || defaultKode)
            .toUpperCase()
            .slice(0, 10);
          const tanggal = pickDate(r, dateKeys);
          const keterangan = pickStr(r, ketKeys) || idJenis;
          const rawId = pickStr(r, rawIdKeys);
          const id = stableId(item.target === 'pemasukan' ? 'in' : 'out', `${item.name}|${rawId || rIdx}|${tanggal}|${nominal}|${keterangan}`);
          const rec: KasEntry = {
            id,
            id_jenis: idJenis,
            nominal,
            tanggal,
            keterangan: keterangan.slice(0, 160),
            user_id: actor.userId,
            updated_at: ts,
            deleted_at: null,
          };
          const prev = pendingKasById.get(rec.id) ?? getKasById(kasTarget, rec.id, true);
          let changed = true;
          if (prev) {
            changed =
              prev.id_jenis !== rec.id_jenis ||
              prev.nominal !== rec.nominal ||
              prev.tanggal !== rec.tanggal ||
              prev.keterangan !== rec.keterangan ||
              prev.deleted_at !== null;
            if (changed) {
              kasBatch.push(rec);
              pendingKasById.set(rec.id, rec);
            }
            summary.updated++;
          } else {
            kasBatch.push(rec);
            pendingKasById.set(rec.id, rec);
            summary.inserted++;
          }
          if (kasBatch.length >= KAS_FLUSH_CHUNK) flushKasBatch();
          if (changed) {
            queueForCloud(kasTarget, rec.id, rec as unknown as Record<string, unknown>);
            if (pendingSyncBatch.length >= SYNC_FLUSH_CHUNK) await flushSyncBatchIfNeeded(false);
          } else if (enqueueForCloud) {
            skippedQueueUnchanged++;
          }
        }
        if ((rIdx + 1) % ROW_YIELD_CHUNK === 0) {
          doneRows = tableStartDoneRows + rIdx + 1;
          onProgress?.({
            phase: 'importing',
            table: item.name,
            target: item.target,
            status: 'active',
            rows: rows.length,
            done_rows: doneRows,
            total_rows: totalRowsAll,
            done_tables: doneTables,
            total_tables: totalTables,
            message: `Memproses ${item.name} (${(rIdx + 1).toLocaleString('id-ID')}/${rows.length.toLocaleString('id-ID')} baris)...`,
          });
          await yieldEventLoop();
        }
      }
      flushKasBatch();
      doneRows = tableStartDoneRows + rows.length;
      if (usedNominalCols.size > 0 && !(usedNominalCols.size === 1 && usedNominalCols.has('nominal'))) {
        addAdj(`Kolom nominal diambil dari "${[...usedNominalCols].join(', ')}"`);
      }
      addAdj('Menambahkan UUID unik, updated_at, dan penanda soft-delete');
      if (rows.length > 0 && summary.inserted === 0 && summary.updated === 0) {
        const sampleCols = [...rows[0].keys()].slice(0, 15).join(', ');
        const sampleVals = [...rows[0].entries()]
          .slice(0, 8)
          .map(([k, v]) => `${k}=${String(v ?? '').slice(0, 24)}`)
          .join(', ');
        warnings.push(
          `Tabel "${item.name}": 0 ${item.target} lolos impor (kolom nominal tidak ditemukan atau <= 0). Kolom sumber: [${sampleCols}]. Contoh baris 1: {${sampleVals}}.`
        );
      }
    } else if (item.target === 'school_profile') {
      const first = rows[0];
      if (!first) {
        summary.skipped++;
      } else {
        const nama = pickStr(first, ['nama_sekolah', 'nama', 'sekolah', 'instansi']);
        const alamat = pickStr(first, ['alamat_singkat', 'alamat']);
        const telp = pickStr(first, ['telepon', 'telp', 'no_telp', 'hp']);
        const kop = pickStr(first, ['header_kop', 'kop', 'yayasan', 'nama_yayasan']);
        const footer = pickStr(first, ['footer_kwitansi', 'footer', 'catatan_kwitansi']);
        if (nama) db.school_profile.nama_sekolah = nama.slice(0, 120);
        if (alamat) db.school_profile.alamat_singkat = alamat.slice(0, 180);
        if (telp) db.school_profile.telepon = telp.slice(0, 40);
        if (kop) db.school_profile.header_kop = kop.slice(0, 120);
        if (footer) db.school_profile.footer_kwitansi = footer.slice(0, 180);
        db.school_profile.updated_at = ts;
        summary.updated++;
        addAdj('Profil sekolah diperbarui tanpa menimpa logo yayasan yang aktif');
      }
      doneRows = tableStartDoneRows + rows.length;
    }

    summary.adjustments = [...adjSet];
    totalInserted += summary.inserted;
    totalUpdated += summary.updated;
    totalSkipped += summary.skipped;
    summaries.push(summary);
    doneTables++;
    onProgress?.({
      phase: 'importing',
      table: item.name,
      target: item.target,
      status: 'done',
      rows: rows.length,
      done_rows: doneRows,
      total_rows: totalRowsAll,
      done_tables: doneTables,
      total_tables: totalTables,
      message: `Selesai ${item.name} (+${summary.inserted} baru, ~${summary.updated} perbarui)`,
    });
    await yieldEventLoop();
  }

  // Auto-sync Master Data Kelas immediately after importing siswa or kelas_siswa
  // so dropdowns and Master Data -> Kelas update without restarting the server.
  const kelasSourceSummaries = summaries.filter(
    (s) => (s.target === 'siswa' || s.target === 'kelas_siswa') && (s.inserted > 0 || s.updated > 0)
  );
  let autoAddedKelas = 0;
  let autoLinkedKelas = 0;
  if (kelasSourceSummaries.length > 0) {
    if (!Array.isArray(db.kelas)) db.kelas = [];
    const byName = new Map<string, Kelas>();
    const usedIds = new Set<string>();
    for (const k of db.kelas) {
      usedIds.add(k.id);
      const key = k.nama.trim().toLowerCase();
      if (key && !byName.has(key)) byName.set(key, k);
    }

    const ensureKelas = (rawNama: string, rawJenjang: string) => {
      const nama = rawNama.trim().slice(0, 40);
      if (!nama || nama === '-') return;
      const key = nama.toLowerCase();
      const existing = byName.get(key);
      if (existing) {
        if (!existing.id_jenjang && rawJenjang) {
          existing.id_jenjang = rawJenjang;
          queueForCloud('kelas', existing.id, existing as unknown as Record<string, unknown>);
          autoLinkedKelas++;
        }
        return;
      }
      const baseId = buildKelasId(nama);
      let candidate = baseId;
      let seq = 2;
      while (usedIds.has(candidate)) {
        candidate = `${baseId.slice(0, 16)}-${seq}`;
        seq++;
      }
      usedIds.add(candidate);
      const rec: Kelas = {
        id: candidate,
        nama,
        id_jenjang: rawJenjang || '',
        is_active: true,
      };
      db.kelas.push(rec);
      byName.set(key, rec);
      queueForCloud('kelas', rec.id, rec as unknown as Record<string, unknown>);
      autoAddedKelas++;
    };

    for (const s of db.siswa) {
      if (s.deleted_at) continue;
      ensureKelas(s.kelas, s.id_jenjang || '');
    }
    for (const ks of db.kelas_siswa) {
      if (ks.deleted_at) continue;
      ensureKelas(ks.nama_kelas, '');
    }

    if (autoAddedKelas > 0 || autoLinkedKelas > 0) {
      const lastTarget = kelasSourceSummaries[kelasSourceSummaries.length - 1];
      const parts: string[] = [];
      if (autoAddedKelas > 0) parts.push(`+${autoAddedKelas} kelas baru`);
      if (autoLinkedKelas > 0) parts.push(`${autoLinkedKelas} kelas dilengkapi jenjang`);
      lastTarget.adjustments.push(`Master Data Kelas disinkronkan otomatis (${parts.join(', ')})`);
    }
  }

  await flushSyncBatchIfNeeded(true);

  if (enqueueForCloud && skippedQueueUnchanged > 0) {
    warnings.push(
      `${skippedQueueUnchanged.toLocaleString('id-ID')} baris yang datanya tidak berubah dilewati dari antrean sinkronisasi.`
    );
  }

  onProgress?.({
    phase: 'saving',
    done_rows: totalRowsAll,
    total_rows: totalRowsAll,
    done_tables: totalTables,
    total_tables: totalTables,
    message: 'Menyimpan perubahan ke database SQLite...',
  });
  await yieldEventLoop();

  // Record audit log WITHOUT storing any URL/username/password!
  const tableSummaryTxt = summaries
    .map((s) => `${s.source_table}→${s.target} (+${s.inserted}/~${s.updated})`)
    .join(', ');
  const filterNoteParts: string[] = [];
  if (filterJenjangSet.size > 0) filterNoteParts.push(`jenjang=${[...filterJenjangSet].join('/')}`);
  if (filterAngkatanSet.size > 0) filterNoteParts.push(`angkatan=${[...filterAngkatanSet].sort().join('/')}`);
  if (filterAngkatanMin !== null) filterNoteParts.push(`min=${filterAngkatanMin}`);
  if (filterAngkatanMax !== null) filterNoteParts.push(`max=${filterAngkatanMax}`);
  if (filterIdTahunSet.size > 0) filterNoteParts.push(`ta=${[...filterIdTahunSet].join('/')}`);
  if (filterPayYearsSet.size > 0) filterNoteParts.push(`tahun_bayar=${[...filterPayYearsSet].sort().join('/')}`);
  if (onlyExistingSiswa) filterNoteParts.push('hanya_siswa_ada');
  const filterSuffix = filterNoteParts.length > 0 ? ` (filter: ${filterNoteParts.join(', ')})` : '';
  writeAudit(
    actor,
    source === 'phpmyadmin' ? 'LEGACY_PULL' : 'LEGACY_IMPORT_DUMP',
    'migrasi',
    `Penarikan data lama (${source}): ${totalInserted} baru, ${totalUpdated} diperbarui, ${totalSkipped} dilewati${filterSuffix} [${tableSummaryTxt || 'kosong'}]`
  );
  saveDb();

  return {
    ok: true,
    source,
    total_read: totalRead,
    total_inserted: totalInserted,
    total_updated: totalUpdated,
    total_skipped: totalSkipped,
    tables: summaries,
    warnings,
  };
}
