import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileSpreadsheet, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { readSheet } from 'read-excel-file/browser';
import { confirmDialog, notifyError, notifySuccess } from '../lib/alerts';
import { IS_PROD, apiDownload, apiFetch, formatRupiah } from '../lib/api';
import { TablePagination, usePagination } from './TablePagination';
import type { MasterData, Siswa } from '../types';

async function readSpreadsheetRows(file: File): Promise<string[][]> {
  if (file.name.toLowerCase().endsWith('.xlsx')) {
    const rawRows = await readSheet(file);
    return rawRows.map((row) =>
      row.map((cell) => {
        if (cell == null) return '';
        if (cell instanceof Date) return cell.toISOString().slice(0, 10);
        return String(cell).trim();
      })
    );
  }
  const text = (await file.text()).replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const sep = lines[0].includes(';') ? ';' : ',';
  return lines.map((l) => parseCsvLine(l, sep));
}

function parseCsvLine(line: string, sep: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

interface SiswaViewProps {
  master: MasterData;
  canEdit: boolean;
  onSyncPendingChanged: () => void;
}

export function SiswaView({ master, canEdit, onSyncPendingChanged }: SiswaViewProps) {
  const [subTab, setSubTab] = useState<'data' | 'mapping'>('data');
  const [list, setList] = useState<Siswa[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [jenjangFilter, setJenjangFilter] = useState('ALL');
  const [kelasFilter, setKelasFilter] = useState('ALL');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNis, setEditingNis] = useState<string | null>(null);
  const [form, setForm] = useState({
    nis: '',
    nama: '',
    id_jenjang: master.jenjang[0]?.id || 'J02',
    kelas: '',
    spp_nominal: '185000',
    angkatan: String(new Date().getFullYear()),
    kelamin: '' as '' | 'L' | 'P',
    ttl: '',
  });

  // Batch select & Mapping kelas massal
  const [selectedNis, setSelectedNis] = useState<string[]>([]);
  const [targetTa, setTargetTa] = useState(
    master.tahun_ajaran.find((t) => t.is_active)?.id || master.tahun_ajaran[0]?.id || 'TH2627'
  );
  const [targetKelas, setTargetKelas] = useState('');
  const [targetJenjang, setTargetJenjang] = useState('');
  const [templateOpen, setTemplateOpen] = useState(false);

  const activeJenjang = useMemo(
    () => master.jenjang.filter((j) => j.is_active !== false),
    [master.jenjang]
  );

  const activeKelas = useMemo(
    () => (master.kelas || []).filter((k) => k.is_active !== false),
    [master.kelas]
  );

  const filterKelasOptions = useMemo(() => {
    const all = master.kelas || [];
    const byJenjang =
      jenjangFilter === 'ALL'
        ? all
        : all.filter((k) => !k.id_jenjang || k.id_jenjang === jenjangFilter);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const k of byJenjang) {
      if (!seen.has(k.nama)) {
        seen.add(k.nama);
        out.push(k.nama);
      }
    }
    return out;
  }, [master.kelas, jenjangFilter]);

  const selectedJenjangSet = useMemo(() => {
    const s = new Set<string>();
    const nisSet = new Set(selectedNis);
    for (const row of list) {
      if (nisSet.has(row.nis) && row.id_jenjang) s.add(row.id_jenjang);
    }
    return Array.from(s);
  }, [list, selectedNis]);

  const hasMixedSelectedJenjang = selectedJenjangSet.length > 1 && !targetJenjang;

  const mappingJenjangScope = useMemo(() => {
    if (targetJenjang) return targetJenjang;
    if (selectedJenjangSet.length === 1) return selectedJenjangSet[0];
    if (selectedJenjangSet.length === 0 && jenjangFilter !== 'ALL') return jenjangFilter;
    return null;
  }, [targetJenjang, selectedJenjangSet, jenjangFilter]);

  const mappingKelasOptions = useMemo(() => {
    if (hasMixedSelectedJenjang) return [];
    if (mappingJenjangScope) {
      return activeKelas.filter((k) => k.id_jenjang === mappingJenjangScope);
    }
    return activeKelas;
  }, [activeKelas, mappingJenjangScope, hasMixedSelectedJenjang]);

  useEffect(() => {
    if (targetKelas && !mappingKelasOptions.some((k) => k.nama === targetKelas)) {
      setTargetKelas('');
    }
  }, [mappingKelasOptions, targetKelas]);

  const pager = usePagination(list, 10);

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('q', search.trim());
      if (jenjangFilter !== 'ALL') qs.set('jenjang', jenjangFilter);
      if (kelasFilter !== 'ALL') qs.set('kelas', kelasFilter);
      const res = await apiFetch<Siswa[]>(`/api/siswa?${qs.toString()}`);
      setList(res);
      setSelectedNis((prev) => {
        const allowed = new Set(res.map((r) => r.nis));
        return prev.filter((n) => allowed.has(n));
      });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat siswa.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => void load(), 150);
    return () => clearTimeout(t);
  }, [search, jenjangFilter, kelasFilter]);

  const jenjangMap = useMemo(() => new Map(master.jenjang.map((j) => [j.id, j.nama])), [master.jenjang]);

  const openAdd = () => {
    setEditingNis(null);
    setForm({
      nis: '',
      nama: '',
      id_jenjang: activeJenjang[0]?.id || master.jenjang[0]?.id || 'J02',
      kelas: '',
      spp_nominal: '185000',
      angkatan: String(new Date().getFullYear()),
      kelamin: '',
      ttl: '',
    });
    setModalOpen(true);
  };

  const openEdit = (s: Siswa) => {
    setEditingNis(s.nis);
    setForm({
      nis: s.nis,
      nama: s.nama,
      id_jenjang: s.id_jenjang,
      kelas: s.kelas,
      spp_nominal: String(s.spp_nominal),
      angkatan: String(s.angkatan),
      kelamin: s.kelamin,
      ttl: s.ttl,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const payload = {
      nis: form.nis.trim(),
      nama: form.nama.trim(),
      id_jenjang: form.id_jenjang,
      kelas: form.kelas.trim(),
      spp_nominal: Math.round(Number(form.spp_nominal) || 0),
      angkatan: Math.round(Number(form.angkatan) || new Date().getFullYear()),
      kelamin: form.kelamin,
      ttl: form.ttl.trim(),
    };
    try {
      if (editingNis) {
        await apiFetch(`/api/siswa/${encodeURIComponent(editingNis)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMsg({ type: 'ok', text: `Data siswa ${payload.nama} diperbarui.` });
        notifySuccess('Data siswa diperbarui', payload.nama);
      } else {
        await apiFetch('/api/siswa', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMsg({ type: 'ok', text: `Siswa baru ${payload.nama} ditambahkan.` });
        notifySuccess('Siswa baru ditambahkan', payload.nama);
      }
      setModalOpen(false);
      onSyncPendingChanged();
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan siswa.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menyimpan siswa', text);
    }
  };

  const handleDelete = async (s: Siswa) => {
    const ok = await confirmDialog({
      title: 'Hapus Data Siswa?',
      text: `Siswa ${s.nama} (${s.nis}) akan dihapus (soft-delete untuk sinkronisasi).`,
      confirmText: 'Ya, Hapus',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/siswa/${encodeURIComponent(s.nis)}`, { method: 'DELETE' });
      setSelectedNis((prev) => prev.filter((n) => n !== s.nis));
      setMsg({ type: 'ok', text: `Siswa ${s.nama} dihapus (soft-delete untuk sinkronisasi).` });
      notifySuccess('Siswa dihapus', `${s.nama} (${s.nis})`);
      onSyncPendingChanged();
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menghapus.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menghapus siswa', text);
    }
  };

  const handleBatchDelete = async () => {
    if (selectedNis.length === 0) return;
    const ok = await confirmDialog({
      title: `Hapus ${selectedNis.length} Siswa Terpilih?`,
      text: `${selectedNis.length} data siswa akan dihapus sekaligus (soft-delete untuk sinkronisasi).`,
      confirmText: 'Ya, Hapus Semua',
      danger: true,
    });
    if (!ok) return;
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; deleted: number }>('/api/siswa/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ nis_list: selectedNis }),
      });
      setSelectedNis([]);
      const text = `${res.deleted} data siswa berhasil dihapus.`;
      setMsg({ type: 'ok', text });
      notifySuccess('Hapus massal selesai', text);
      onSyncPendingChanged();
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menghapus data siswa terpilih.';
      setMsg({ type: 'err', text });
      notifyError('Gagal hapus massal', text);
    }
  };

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const sheetRows = await readSpreadsheetRows(file);
      if (sheetRows.length < 2) throw new Error('File Excel kosong atau hanya berisi header.');
      const rows = sheetRows.slice(1).map((cols) => ({
        nis: cols[0] || '',
        nama: cols[1] || '',
        id_jenjang: cols[2] || activeJenjang[0]?.id || 'J02',
        kelas: cols[3] || '',
        spp_nominal: Number(String(cols[4] || '0').replace(/[^\d]/g, '')) || 0,
        angkatan: Number(cols[5]) || new Date().getFullYear(),
        kelamin: (cols[6]?.toUpperCase() === 'L' || cols[6]?.toUpperCase() === 'P' ? cols[6].toUpperCase() : '') as '' | 'L' | 'P',
        ttl: cols[7] || '',
      })).filter((r) => r.nis && r.nama && r.kelas);

      if (rows.length === 0) throw new Error('Tidak ada baris valid. Unduh Template Excel Siswa untuk melihat format kolom.');
      const res = await apiFetch<{ inserted: number; updated: number }>('/api/siswa/import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      setMsg({ type: 'ok', text: `Impor Excel siswa selesai: ${res.inserted} baru, ${res.updated} diperbarui.` });
      notifySuccess('Impor Excel siswa selesai', `${res.inserted} baru, ${res.updated} diperbarui.`);
      onSyncPendingChanged();
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengimpor file Excel.';
      setMsg({ type: 'err', text });
      notifyError('Gagal mengimpor file Excel', text);
    }
  };

  const handleMappingExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const sheetRows = await readSpreadsheetRows(file);
      if (sheetRows.length < 2) throw new Error('File Excel mapping kelas kosong atau hanya berisi header.');

      const headerJoined = sheetRows[0].map((h) => h.toLowerCase()).join('|');
      const isNewSixColFormat =
        headerJoined.includes('kelas saat ini') ||
        (sheetRows[0].length >= 5 && headerJoined.includes('kelas baru'));

      const rows = sheetRows
        .slice(1)
        .map((cols) => {
          if (isNewSixColFormat) {
            return {
              nis: cols[0] || '',
              nama_kelas_baru: cols[3] || '',
              id_tahun: cols[4] || targetTa,
              id_jenjang_baru: cols[5] || '',
            };
          }
          return {
            nis: cols[0] || '',
            id_tahun: cols[1] || targetTa,
            nama_kelas_baru: cols[2] || '',
            id_jenjang_baru: cols[3] || '',
          };
        })
        .filter((r) => r.nis && r.nama_kelas_baru.trim());

      if (rows.length === 0) {
        throw new Error(
          isNewSixColFormat
            ? 'Kolom "Kelas Baru" belum ada yang diisi. Pilih kelas dari dropdown lalu impor kembali file tersebut.'
            : 'Tidak ada baris valid. Ekspor Excel Mapping untuk format kolom yang benar.'
        );
      }
      const res = await apiFetch<{ updated: number; skipped: number }>('/api/siswa/mapping/import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      const text = `Impor Excel kelas selesai: ${res.updated} siswa dipindahkan${res.skipped > 0 ? `, ${res.skipped} NIS dilewati` : ''}.`;
      setMsg({ type: 'ok', text });
      notifySuccess('Impor Excel kelas selesai', text);
      onSyncPendingChanged();
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengimpor file Excel mapping kelas.';
      setMsg({ type: 'err', text });
      notifyError('Gagal mengimpor Excel kelas', text);
    }
  };

  const toggleSelect = (nis: string) => {
    setSelectedNis((prev) => (prev.includes(nis) ? prev.filter((n) => n !== nis) : [...prev, nis]));
  };

  const toggleSelectAll = () => {
    if (selectedNis.length === list.length) setSelectedNis([]);
    else setSelectedNis(list.map((s) => s.nis));
  };

  const handleMapping = async () => {
    if (selectedNis.length === 0 || !targetKelas.trim()) {
      setMsg({ type: 'err', text: 'Pilih minimal 1 siswa dan isi nama kelas tujuan.' });
      return;
    }
    try {
      const res = await apiFetch<{ updated: number }>('/api/siswa/mapping', {
        method: 'POST',
        body: JSON.stringify({
          id_tahun: targetTa,
          nama_kelas_baru: targetKelas.trim(),
          id_jenjang_baru: targetJenjang || undefined,
          nis_list: selectedNis,
        }),
      });
      setMsg({ type: 'ok', text: `${res.updated} siswa berhasil dipindahkan ke kelas ${targetKelas.trim()}.` });
      setSelectedNis([]);
      setTargetKelas('');
      onSyncPendingChanged();
      await load();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Mapping kelas gagal.' });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Data Siswa & Mapping Kelas</h1>
          {!IS_PROD && (
            <p className="mt-0.5 text-sm text-slate-500">
              Skema ramping — kolom orang tua, wali, alamat, dan foto yang tidak terpakai telah dihilangkan.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTemplateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Template Excel
          </button>
          <button
            type="button"
            onClick={() => void apiDownload('/api/siswa/export/xlsx', 'data-siswa-kassekolah.xlsx')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Ekspor Excel
          </button>
          {canEdit && (
            <>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/80 px-3.5 py-2 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100 whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5" />
                Impor Excel Siswa
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={handleExcelImport}
                  className="hidden"
                />
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50/80 px-3.5 py-2 text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-100 whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5" />
                Impor Excel Kelas
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={handleMappingExcelImport}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={openAdd}
                className="ks-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Siswa
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sub Tabs */}
      {canEdit && (
        <div className="inline-flex rounded-lg bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => {
              setSubTab('data');
              setSelectedNis([]);
            }}
            className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'data' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Daftar Siswa ({list.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('mapping');
              setSelectedNis([]);
            }}
            className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'mapping' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Mapping / Kenaikan Kelas
          </button>
        </div>
      )}

      {msg && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            msg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari NIS, nama, atau kelas..."
            className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
          />
        </div>
        <select
          value={jenjangFilter}
          onChange={(e) => {
            const nextJenjang = e.target.value;
            setJenjangFilter(nextJenjang);
            if (kelasFilter !== 'ALL' && nextJenjang !== 'ALL') {
              const stillValid = (master.kelas || []).some(
                (k) => k.nama === kelasFilter && (!k.id_jenjang || k.id_jenjang === nextJenjang)
              );
              if (!stillValid) setKelasFilter('ALL');
            }
          }}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 outline-none"
        >
          <option value="ALL">Semua Jenjang</option>
          {master.jenjang.map((j) => (
            <option key={j.id} value={j.id}>
              {j.id} — {j.nama}
            </option>
          ))}
        </select>
        <select
          value={kelasFilter}
          onChange={(e) => setKelasFilter(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 outline-none"
        >
          <option value="ALL">Semua Kelas</option>
          {filterKelasOptions.map((namaKelas) => (
            <option key={namaKelas} value={namaKelas}>
              {namaKelas}
            </option>
          ))}
        </select>
      </div>

      {/* Batch delete bar on Daftar Siswa tab */}
      {subTab === 'data' && canEdit && selectedNis.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-2.5">
          <div className="text-xs font-semibold text-rose-900">
            {selectedNis.length} siswa dipilih
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedNis([])}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              Batal Pilih
            </button>
            <button
              type="button"
              onClick={() => void handleBatchDelete()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Hapus Terpilih
            </button>
          </div>
        </div>
      )}

      {/* Bulk mapping bar */}
      {subTab === 'mapping' && canEdit && (
        <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/70 pb-3">
            <p className="text-xs text-blue-950">
              Ekspor daftar siswa & kelas saat ini ke Excel (dilengkapi dropdown <strong>Kelas Baru</strong> dari Data Master & <strong>TA &gt; aktif</strong>), ubah isinya, lalu klik <strong>Impor Excel Kelas</strong> dengan file yang sama.
            </p>
            <button
              type="button"
              onClick={() =>
                void apiDownload(
                  '/api/siswa/mapping/export/xlsx',
                  `mapping-kelas-${new Date().toISOString().slice(0, 10)}.xlsx`
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-indigo-800 shadow-xs transition-colors hover:bg-indigo-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Ekspor Excel Mapping (Dropdown)
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="text-xs font-semibold text-blue-900">
              {selectedNis.length} siswa dipilih
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Tahun Ajaran</label>
              <select
                value={targetTa}
                onChange={(e) => setTargetTa(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                {master.tahun_ajaran.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}{t.is_active ? ' (Aktif)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Jenjang (Opsional)</label>
              <select
                value={targetJenjang}
                onChange={(e) => setTargetJenjang(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="">Sesuai Jenjang Asal</option>
                {activeJenjang.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.nama}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                Kelas Baru{mappingJenjangScope ? ` (${jenjangMap.get(mappingJenjangScope) || mappingJenjangScope})` : ''}
              </label>
              <select
                value={targetKelas}
                onChange={(e) => setTargetKelas(e.target.value)}
                disabled={hasMixedSelectedJenjang || mappingKelasOptions.length === 0}
                className="min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-400"
              >
                <option value="">
                  {hasMixedSelectedJenjang
                    ? 'Pilih Jenjang Tujuan dulu'
                    : mappingKelasOptions.length === 0
                      ? 'Tidak ada kelas di jenjang ini'
                      : '-- Pilih Kelas Baru --'}
                </option>
                {mappingKelasOptions.map((k) => (
                  <option key={k.id} value={k.nama}>
                    {mappingJenjangScope
                      ? k.nama
                      : `${k.nama}${k.id_jenjang ? ` (${jenjangMap.get(k.id_jenjang) || k.id_jenjang})` : ''}`}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => void handleMapping()}
              className="ks-btn-primary rounded-xl px-4 py-1.5 text-xs font-semibold whitespace-nowrap"
            >
              Terapkan Kenaikan / Pindah Kelas
            </button>
            {selectedNis.length > 0 && (
              <button
                type="button"
                onClick={() => void handleBatchDelete()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hapus Terpilih
              </button>
            )}
          </div>
          {hasMixedSelectedJenjang && (
            <p className="text-[11px] font-medium text-amber-800">
              Siswa yang dipilih berasal dari lebih dari 1 jenjang ({selectedJenjangSet.map((j) => jenjangMap.get(j) || j).join(', ')}). Pilih <strong>Jenjang (Opsional)</strong> di atas atau filter satu jenjang agar dropdown Kelas Baru tampil.
            </p>
          )}
        </div>
      )}

      <datalist id="master-kelas-options">
        {activeKelas.map((k) => (
          <option key={k.id} value={k.nama} />
        ))}
      </datalist>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              <tr>
                {canEdit && (
                  <th className="w-10 px-4 py-2.5">
                    <input
                      type="checkbox"
                      checked={list.length > 0 && selectedNis.length === list.length}
                      onChange={toggleSelectAll}
                      aria-label="Pilih semua siswa"
                      className="h-4 w-4 rounded border-slate-300 accent-blue-700"
                    />
                  </th>
                )}
                <th className="px-4 py-2.5">NIS</th>
                <th className="px-4 py-2.5">Nama Siswa</th>
                <th className="px-4 py-2.5">Jenjang / Kelas</th>
                <th className="px-4 py-2.5">Angkatan</th>
                <th className="px-4 py-2.5">TTL / JK</th>
                <th className="px-4 py-2.5 text-right">SPP / Bulan</th>
                {canEdit && <th className="px-4 py-2.5 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                    Memuat data siswa...
                  </td>
                </tr>
              ) : list.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                    Tidak ada data siswa yang cocok.
                  </td>
                </tr>
              ) : (
                pager.paginatedItems.map((s) => (
                  <tr key={s.nis} className={`hover:bg-slate-50 ${selectedNis.includes(s.nis) ? 'bg-indigo-50/30' : ''}`}>
                    {canEdit && (
                      <td className="px-4 py-2.5">
                        <input
                          type="checkbox"
                          checked={selectedNis.includes(s.nis)}
                          onChange={() => toggleSelect(s.nis)}
                          aria-label={`Pilih ${s.nama}`}
                          className="h-4 w-4 rounded border-slate-300 accent-blue-700"
                        />
                      </td>
                    )}
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-slate-700 tabular-nums">
                      {s.nis}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{s.nama}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">
                      <span className="font-medium">{s.kelas}</span>
                      <span className="text-slate-400"> · {jenjangMap.get(s.id_jenjang) || s.id_jenjang}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-600 tabular-nums">
                      {s.angkatan}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">
                      {s.ttl || '-'}
                      {s.kelamin ? ` · ${s.kelamin}` : ''}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {formatRupiah(s.spp_nominal)}
                    </td>
                    {canEdit && (
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="mr-1.5 rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 shadow-xs transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
                          aria-label="Edit siswa"
                          title="Edit siswa"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(s)}
                          className="rounded-lg border border-rose-200 bg-rose-50/70 p-1.5 text-rose-600 shadow-xs transition-colors hover:border-rose-300 hover:bg-rose-100 hover:text-rose-700"
                          aria-label="Hapus siswa"
                          title="Hapus siswa"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={pager.page}
          pageSize={pager.pageSize}
          totalItems={pager.totalItems}
          totalPages={pager.totalPages}
          onPageChange={pager.setPage}
          onPageSizeChange={pager.setPageSize}
        />
      </div>

      {/* Modal Add / Edit */}
      {modalOpen &&
        createPortal(
          <div
            className="ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalOpen(false);
            }}
          >
            <div className="ks-modal-enter my-auto w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingNis ? 'Edit Data Siswa' : 'Tambah Siswa Baru'}
                </h3>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-4 p-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">NIS</label>
                  <input
                    required
                    disabled={Boolean(editingNis)}
                    value={form.nis}
                    onChange={(e) => setForm({ ...form, nis: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Jenjang</label>
                  <select
                    value={form.id_jenjang}
                    onChange={(e) => setForm({ ...form, id_jenjang: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {master.jenjang
                      .filter((j) => j.is_active !== false || j.id === form.id_jenjang)
                      .map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.id} — {j.nama}{j.is_active === false ? ' (Nonaktif)' : ''}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Nama Lengkap</label>
                  <input
                    required
                    value={form.nama}
                    onChange={(e) => setForm({ ...form, nama: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Kelas</label>
                  <input
                    required
                    list="master-kelas-options"
                    value={form.kelas}
                    onChange={(e) => setForm({ ...form, kelas: e.target.value })}
                    placeholder="Contoh: 11 BDR 1"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Nominal SPP / Bulan (Rp)</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={form.spp_nominal}
                    onChange={(e) => setForm({ ...form, spp_nominal: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Angkatan</label>
                  <input
                    type="number"
                    required
                    value={form.angkatan}
                    onChange={(e) => setForm({ ...form, angkatan: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Jenis Kelamin (Opsional)</label>
                  <select
                    value={form.kelamin}
                    onChange={(e) => setForm({ ...form, kelamin: e.target.value as '' | 'L' | 'P' })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">-</option>
                    <option value="L">Laki-laki (L)</option>
                    <option value="P">Perempuan (P)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Tempat, Tanggal Lahir (Opsional)
                  </label>
                  <input
                    value={form.ttl}
                    onChange={(e) => setForm({ ...form, ttl: e.target.value })}
                    placeholder="Contoh: Bogor, 12 Mei 2010"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="ks-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal Unduh Template Data Siswa & Mapping Kelas */}
      {templateOpen &&
        createPortal(
          <div
            className="ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
            onClick={(e) => {
              if (e.target === e.currentTarget) setTemplateOpen(false);
            }}
          >
            <div className="ks-modal-enter my-auto w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Unduh Template Excel (.xlsx)</h3>
                {!IS_PROD && (
                  <p className="text-xs text-slate-500">
                    File Excel asli dilengkapi sheet <strong>Referensi Kode</strong> untuk jenjang aktif & tahun ajaran.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setTemplateOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="text-xs font-bold text-slate-900">1. Template Data Siswa (.xlsx)</div>
                  {!IS_PROD && (
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      Kolom: <span className="font-mono">nis, nama, id_jenjang, kelas, spp_nominal, angkatan, kelamin, ttl</span>
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => void apiDownload('/api/siswa/template/siswa', 'template-data-siswa.xlsx')}
                    className="ks-btn-primary mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Unduh Excel Siswa
                  </button>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="text-xs font-bold text-slate-900">2. Mapping Kelas Siswa (.xlsx Dropdown)</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                    Berisi daftar seluruh siswa & kelas saat ini + dropdown <strong>Kelas Baru</strong> & <strong>TA &gt; aktif</strong>. Cukup ubah lalu impor kembali file yang sama.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void apiDownload(
                        '/api/siswa/mapping/export/xlsx',
                        `mapping-kelas-${new Date().toISOString().slice(0, 10)}.xlsx`
                      )
                    }
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-600 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Ekspor Excel Mapping
                  </button>
                </div>
              </div>

              <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Referensi Kode Jenjang Aktif
                  </div>
                  <div className="space-y-1 text-xs">
                    {activeJenjang.map((j) => (
                      <div key={j.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1">
                        <span className="font-mono font-semibold text-indigo-700">{j.id}</span>
                        <span className="text-slate-700">{j.nama}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Referensi Kode Tahun Ajaran
                  </div>
                  <div className="space-y-1 text-xs">
                    {master.tahun_ajaran.map((t) => (
                      <div key={t.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1">
                        <span className="font-mono font-semibold text-teal-700">{t.id}</span>
                        <span className="text-slate-700">
                          {t.label}
                          {t.is_active ? ' · Aktif' : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
