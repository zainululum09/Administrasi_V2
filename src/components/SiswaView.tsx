import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { readSheet } from 'read-excel-file/browser';
import { confirmDialog, notifyError, notifySuccess } from '../lib/alerts';
import { IS_PROD, apiDownload, apiFetch, formatRupiah } from '../lib/api';
import {
  EMPTY_KELAS_FILTER,
  isAlumniKelas,
  isFinalGradeKelas,
  matchesSiswaQuery,
  sortKelasItems,
} from '../lib/siswaStatus';
import { SiswaFormModal, type SiswaFormState } from './siswa/SiswaFormModal';
import { SiswaTemplateModal } from './siswa/SiswaTemplateModal';
import { TablePagination, usePagination } from './TablePagination';
import type { KelasHistoryItem, MasterData, Siswa } from '../types';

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
  canCreate?: boolean;
  onSyncPendingChanged: () => void;
  onMasterUpdated?: () => void;
}

export function SiswaView({
  master,
  canEdit,
  canCreate = canEdit,
  onSyncPendingChanged,
  onMasterUpdated,
}: SiswaViewProps) {
  const [subTab, setSubTab] = useState<'data' | 'mapping'>('data');
  const [autoNisLoading, setAutoNisLoading] = useState(false);
  const nisManuallyEditedRef = useRef(false);
  const nextNisSeqRef = useRef(0);
  const [list, setList] = useState<Siswa[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'aktif' | 'alumni' | 'all'>('aktif');
  const [jenjangFilter, setJenjangFilter] = useState('ALL');
  const [kelasFilter, setKelasFilter] = useState('ALL');
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [sortPreset, setSortPreset] = useState<
    | 'angkatan_nama'
    | 'nama_asc'
    | 'nama_desc'
    | 'jenjang_asc'
    | 'jenjang_desc'
    | 'kelas_asc'
    | 'kelas_desc'
    | 'angkatan_desc'
    | 'angkatan_asc'
    | 'kombinasi'
  >('angkatan_nama');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNis, setEditingNis] = useState<string | null>(null);
  const [kelasHistory, setKelasHistory] = useState<KelasHistoryItem[]>([]);
  const [kelasHistoryLoading, setKelasHistoryLoading] = useState(false);
  const [form, setForm] = useState<SiswaFormState>({
    nis: '',
    nama: '',
    id_jenjang: master.jenjang[0]?.id || 'J02',
    kelas: '',
    spp_nominal: '185000',
    angkatan: String(new Date().getFullYear()),
    kelamin: '',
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
    () => sortKelasItems((master.kelas || []).filter((k) => k.is_active !== false)),
    [master.kelas]
  );

  const filterKelasOptions = useMemo(() => {
    const matchesStatus = (nama: string) => {
      if (statusFilter === 'aktif') return !isAlumniKelas(nama);
      if (statusFilter === 'alumni') return isAlumniKelas(nama);
      return true;
    };
    const byName = new Map<string, string>();
    const add = (namaRaw: string, idJenjangRaw?: string) => {
      const nama = namaRaw.trim();
      if (!nama || !matchesStatus(nama)) return;
      const j = (idJenjangRaw || '').trim();
      const prev = byName.get(nama);
      if (prev === undefined) {
        byName.set(nama, j);
      } else if ((!prev && j) || (prev && j && j.localeCompare(prev, 'id', { numeric: true, sensitivity: 'base' }) < 0)) {
        byName.set(nama, j);
      }
    };

    for (const k of activeKelas) {
      if (jenjangFilter !== 'ALL' && k.id_jenjang && k.id_jenjang !== jenjangFilter) continue;
      add(k.nama, k.id_jenjang);
    }

    // Pada tab Alumni / Lulus, tetap tampilkan nama kelas alumni historis yang sedang dipakai siswa
    if (statusFilter === 'alumni') {
      for (const s of list) {
        if (jenjangFilter !== 'ALL' && s.id_jenjang !== jenjangFilter) continue;
        if (s.kelas && isAlumniKelas(s.kelas)) add(s.kelas, s.id_jenjang);
      }
    }

    return sortKelasItems(
      Array.from(byName.entries()).map(([nama, id_jenjang]) => ({ nama, id_jenjang }))
    ).map((x) => x.nama);
  }, [activeKelas, list, jenjangFilter, statusFilter]);

  const hasUnassignedSiswa = useMemo(() => {
    if (statusFilter === 'alumni') return false;
    return kelasFilter === EMPTY_KELAS_FILTER || list.some((s) => !String(s.kelas || '').trim());
  }, [list, statusFilter, kelasFilter]);

  const selectedStudents = useMemo(() => {
    const nisSet = new Set(selectedNis);
    return list.filter((row) => nisSet.has(row.nis));
  }, [list, selectedNis]);

  const selectedJenjangSet = useMemo(() => {
    const s = new Set<string>();
    for (const row of selectedStudents) {
      if (row.id_jenjang) s.add(row.id_jenjang);
    }
    return Array.from(s);
  }, [selectedStudents]);

  const hasMixedSelectedJenjang = selectedJenjangSet.length > 1 && !targetJenjang;

  const canShowAlumniInMapping = useMemo(() => {
    if (statusFilter === 'alumni') return false;
    const filterIsFinal =
      kelasFilter !== 'ALL' && kelasFilter !== EMPTY_KELAS_FILTER && isFinalGradeKelas(kelasFilter);
    const allSelectedAreFinal =
      selectedStudents.length > 0 && selectedStudents.every((s) => isFinalGradeKelas(s.kelas));
    return filterIsFinal || allSelectedAreFinal;
  }, [statusFilter, kelasFilter, selectedStudents]);

  const alumniMappingOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: typeof activeKelas = [];
    for (const k of activeKelas) {
      if (isAlumniKelas(k.nama) && !seen.has(k.nama)) {
        seen.add(k.nama);
        out.push(k);
      }
    }
    if (out.length === 0) {
      out.push({ id: '__LULUS__', nama: 'LULUS', id_jenjang: '', is_active: true });
    }
    return out;
  }, [activeKelas]);

  const mappingJenjangScope = useMemo(() => {
    if (targetJenjang) return targetJenjang;
    if (selectedJenjangSet.length === 1) return selectedJenjangSet[0];
    if (selectedJenjangSet.length === 0 && jenjangFilter !== 'ALL') return jenjangFilter;
    return null;
  }, [targetJenjang, selectedJenjangSet, jenjangFilter]);

  const mappingKelasOptions = useMemo(() => {
    const regular: typeof activeKelas = [];
    if (!hasMixedSelectedJenjang) {
      const seen = new Set<string>();
      for (const k of activeKelas) {
        if (isAlumniKelas(k.nama)) continue;
        if (mappingJenjangScope && k.id_jenjang && k.id_jenjang !== mappingJenjangScope) continue;
        if (!seen.has(k.nama)) {
          seen.add(k.nama);
          regular.push(k);
        }
      }
    }
    if (!canShowAlumniInMapping) return regular;
    const usedNames = new Set(regular.map((k) => k.nama));
    return [...regular, ...alumniMappingOptions.filter((k) => !usedNames.has(k.nama))];
  }, [activeKelas, mappingJenjangScope, hasMixedSelectedJenjang, canShowAlumniInMapping, alumniMappingOptions]);

  useEffect(() => {
    if (targetKelas && !mappingKelasOptions.some((k) => k.nama === targetKelas)) {
      setTargetKelas('');
    }
  }, [mappingKelasOptions, targetKelas]);

  const jenjangMap = useMemo(() => new Map(master.jenjang.map((j) => [j.id, j.nama])), [master.jenjang]);

  const sortedList = useMemo(() => {
    const cmpText = (a: string, b: string) =>
      a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
    const cmpJenjang = (a: Siswa, b: Siswa) =>
      cmpText(jenjangMap.get(a.id_jenjang) || a.id_jenjang, jenjangMap.get(b.id_jenjang) || b.id_jenjang);
    const cmpKelas = (a: Siswa, b: Siswa) => cmpText(a.kelas || '', b.kelas || '');
    const cmpNama = (a: Siswa, b: Siswa) => cmpText(a.nama || '', b.nama || '');
    const cmpAngkatanDesc = (a: Siswa, b: Siswa) => (Number(b.angkatan) || 0) - (Number(a.angkatan) || 0);

    // Filter sinkron di client agar paginasi selalu mengikuti query pencarian & filter terbaru
    const filtered = list.filter((s) => {
      if (statusFilter === 'aktif' && isAlumniKelas(s.kelas)) return false;
      if (statusFilter === 'alumni' && !isAlumniKelas(s.kelas)) return false;
      if (jenjangFilter !== 'ALL' && s.id_jenjang !== jenjangFilter) return false;
      if (kelasFilter === EMPTY_KELAS_FILTER) {
        if (String(s.kelas || '').trim()) return false;
      } else if (kelasFilter !== 'ALL' && s.kelas !== kelasFilter) {
        return false;
      }
      if (search.trim() && !matchesSiswaQuery(s, search)) return false;
      return true;
    });

    filtered.sort((a, b) => {
      switch (sortPreset) {
        case 'nama_asc':
          return cmpNama(a, b) || cmpAngkatanDesc(a, b);
        case 'nama_desc':
          return cmpNama(b, a) || cmpAngkatanDesc(a, b);
        case 'jenjang_asc':
          return cmpJenjang(a, b) || cmpKelas(a, b) || cmpNama(a, b);
        case 'jenjang_desc':
          return cmpJenjang(b, a) || cmpKelas(a, b) || cmpNama(a, b);
        case 'kelas_asc':
          return cmpKelas(a, b) || cmpJenjang(a, b) || cmpNama(a, b);
        case 'kelas_desc':
          return cmpKelas(b, a) || cmpJenjang(a, b) || cmpNama(a, b);
        case 'angkatan_desc':
          return cmpAngkatanDesc(a, b) || cmpNama(a, b);
        case 'angkatan_asc':
          return -cmpAngkatanDesc(a, b) || cmpNama(a, b);
        case 'kombinasi':
          return cmpAngkatanDesc(a, b) || cmpJenjang(a, b) || cmpKelas(a, b) || cmpNama(a, b);
        case 'angkatan_nama':
        default:
          return cmpAngkatanDesc(a, b) || cmpNama(a, b);
      }
    });
    return filtered;
  }, [list, sortPreset, jenjangMap, statusFilter, jenjangFilter, kelasFilter, search]);

  const pager = usePagination(sortedList, 10);

  // Reset halaman ke 1 setiap kali query pencarian, filter, atau urutan berubah
  useEffect(() => {
    pager.resetPage();
  }, [search, statusFilter, jenjangFilter, kelasFilter, sortPreset]);

  const toggleHeaderSort = (field: 'nama' | 'jenjang' | 'kelas' | 'angkatan') => {
    setSortPreset((prev) => {
      if (field === 'nama') return prev === 'nama_asc' ? 'nama_desc' : 'nama_asc';
      if (field === 'jenjang') return prev === 'jenjang_asc' ? 'jenjang_desc' : 'jenjang_asc';
      if (field === 'kelas') return prev === 'kelas_asc' ? 'kelas_desc' : 'kelas_asc';
      return prev === 'angkatan_desc' || prev === 'angkatan_nama' ? 'angkatan_asc' : 'angkatan_desc';
    });
  };

  const renderSortIcon = (field: 'nama' | 'jenjang' | 'kelas' | 'angkatan') => {
    const isAsc =
      (field === 'nama' && (sortPreset === 'nama_asc' || sortPreset === 'angkatan_nama')) ||
      (field === 'jenjang' && sortPreset === 'jenjang_asc') ||
      (field === 'kelas' && sortPreset === 'kelas_asc') ||
      (field === 'angkatan' && sortPreset === 'angkatan_asc');
    const isDesc =
      (field === 'nama' && sortPreset === 'nama_desc') ||
      (field === 'jenjang' && sortPreset === 'jenjang_desc') ||
      (field === 'kelas' && sortPreset === 'kelas_desc') ||
      (field === 'angkatan' && (sortPreset === 'angkatan_desc' || sortPreset === 'angkatan_nama'));
    if (isAsc) return <ArrowUp className="h-3.5 w-3.5 text-indigo-700" />;
    if (isDesc) return <ArrowDown className="h-3.5 w-3.5 text-indigo-700" />;
    return <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />;
  };

  const load = async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++requestSeqRef.current;

    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('status', statusFilter);
      if (search.trim()) qs.set('q', search.trim());
      if (jenjangFilter !== 'ALL') qs.set('jenjang', jenjangFilter);
      if (kelasFilter !== 'ALL') qs.set('kelas', kelasFilter);
      const res = await apiFetch<Siswa[]>(`/api/siswa?${qs.toString()}`, {
        signal: controller.signal,
      });
      if (seq !== requestSeqRef.current) return;
      setList(res);
      setSelectedNis((prev) => {
        const allowed = new Set(res.map((r) => r.nis));
        return prev.filter((n) => allowed.has(n));
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (seq !== requestSeqRef.current) return;
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat siswa.' });
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    const t = setTimeout(() => void load(), 150);
    return () => {
      clearTimeout(t);
      abortControllerRef.current?.abort();
    };
  }, [search, statusFilter, jenjangFilter, kelasFilter]);

  const fetchAutoNis = async (idJenjang: string, kelas: string) => {
    const cleanKelas = kelas.trim();
    if (!idJenjang || !cleanKelas) {
      if (!nisManuallyEditedRef.current) {
        setForm((prev) => ({ ...prev, nis: '' }));
      }
      setAutoNisLoading(false);
      return;
    }
    const seq = ++nextNisSeqRef.current;
    setAutoNisLoading(true);
    try {
      const qs = new URLSearchParams({ id_jenjang: idJenjang, kelas: cleanKelas });
      const data = await apiFetch<{ nis: string }>(`/api/siswa/next-nis?${qs.toString()}`);
      if (seq !== nextNisSeqRef.current) return;
      if (!nisManuallyEditedRef.current) {
        setForm((prev) => ({ ...prev, nis: data.nis || '' }));
      }
    } catch {
      // Ignore silent auto-NIS fetch errors so user can still enter NIS manually
    } finally {
      if (seq === nextNisSeqRef.current) setAutoNisLoading(false);
    }
  };

  const handleFormChange = (next: SiswaFormState) => {
    if (editingNis) {
      setForm(next);
      return;
    }
    const jenjangChanged = next.id_jenjang !== form.id_jenjang;
    let resolvedKelas = next.kelas;
    if (jenjangChanged && resolvedKelas.trim()) {
      const validForJenjang = (master.kelas || []).some(
        (k) =>
          k.is_active !== false &&
          !isAlumniKelas(k.nama) &&
          k.nama.trim() === resolvedKelas.trim() &&
          (!String(k.id_jenjang || '').trim() || k.id_jenjang === next.id_jenjang)
      );
      if (!validForJenjang) resolvedKelas = '';
    }
    const updated = { ...next, kelas: resolvedKelas };
    const kelasChanged = updated.kelas !== form.kelas;
    setForm(updated);
    if ((jenjangChanged || kelasChanged) && !nisManuallyEditedRef.current) {
      void fetchAutoNis(updated.id_jenjang, updated.kelas);
    }
  };

  const handleNisManualEdit = (val: string) => {
    nisManuallyEditedRef.current = true;
    setForm((prev) => ({ ...prev, nis: val }));
  };

  const handleRegenerateNis = () => {
    nisManuallyEditedRef.current = false;
    void fetchAutoNis(form.id_jenjang, form.kelas);
  };

  const openAdd = () => {
    setEditingNis(null);
    setKelasHistory([]);
    setKelasHistoryLoading(false);
    nisManuallyEditedRef.current = false;
    nextNisSeqRef.current += 1;
    setAutoNisLoading(false);
    const defaultJenjang = activeJenjang[0]?.id || master.jenjang[0]?.id || 'J02';
    setForm({
      nis: '',
      nama: '',
      id_jenjang: defaultJenjang,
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
    setKelasHistory([]);
    setKelasHistoryLoading(true);
    nisManuallyEditedRef.current = true;
    nextNisSeqRef.current += 1;
    setAutoNisLoading(false);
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
    void apiFetch<{ kelas_history?: KelasHistoryItem[] }>(`/api/siswa/${encodeURIComponent(s.nis)}`)
      .then((res) => {
        setKelasHistory(Array.isArray(res.kelas_history) ? res.kelas_history : []);
      })
      .catch(() => {
        setKelasHistory([]);
      })
      .finally(() => {
        setKelasHistoryLoading(false);
      });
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
      let kelasCreated = false;
      if (editingNis) {
        const res = await apiFetch<{ kelas_created?: boolean }>(`/api/siswa/${encodeURIComponent(editingNis)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        kelasCreated = Boolean(res?.kelas_created);
        setMsg({
          type: 'ok',
          text: `Data siswa ${payload.nama} diperbarui${kelasCreated ? ` (kelas "${payload.kelas}" ditambahkan ke Data Master & Mapping TA aktif)` : ''}.`,
        });
        notifySuccess('Data siswa diperbarui', payload.nama);
      } else {
        const res = await apiFetch<{ kelas_created?: boolean }>('/api/siswa', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        kelasCreated = Boolean(res?.kelas_created);
        setMsg({
          type: 'ok',
          text: `Siswa baru ${payload.nama} ditambahkan${kelasCreated ? ` (kelas "${payload.kelas}" ditambahkan ke Data Master & Mapping TA aktif)` : ''}.`,
        });
        notifySuccess('Siswa baru ditambahkan', payload.nama);
      }
      setModalOpen(false);
      onSyncPendingChanged();
      if (kelasCreated) onMasterUpdated?.();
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

      const header = sheetRows[0].map((h) => h.trim().toLowerCase());
      const isExportFormat =
        header.length >= 9 &&
        (header[2]?.includes('kode jenjang') || header[3] === 'jenjang');

      const rows = sheetRows
        .slice(1)
        .map((cols) => {
          const nis = (cols[0] || '').trim();
          const nama = (cols[1] || '').trim();
          const id_jenjang = (cols[2] || '').trim() || activeJenjang[0]?.id || 'J02';
          const offset = isExportFormat ? 1 : 0;
          const kelas = (cols[3 + offset] || '').trim();
          const spp_nominal =
            Number(String(cols[4 + offset] || '0').replace(/[^\d]/g, '')) || 0;
          const angkatan =
            Number(cols[5 + offset]) || new Date().getFullYear();
          const jkRaw = (cols[6 + offset] || '').trim().toUpperCase();
          const kelamin = (jkRaw === 'L' || jkRaw === 'P' ? jkRaw : '') as '' | 'L' | 'P';
          const ttl = (cols[7 + offset] || '').trim();
          return { nis, nama, id_jenjang, kelas, spp_nominal, angkatan, kelamin, ttl };
        })
        .filter((r) => r.nama.length >= 2);

      if (rows.length === 0) {
        throw new Error('Tidak ada baris valid. Unduh Template Excel Siswa untuk melihat format kolom.');
      }
      const res = await apiFetch<{
        inserted: number;
        updated: number;
        generated_nis?: number;
        skipped?: number;
      }>('/api/siswa/import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      const autoNote =
        res.generated_nis && res.generated_nis > 0
          ? ` (${res.generated_nis} NIS otomatis)`
          : '';
      const skipNote =
        res.skipped && res.skipped > 0
          ? `, ${res.skipped} dilewati (NIS kosong tanpa tingkat kelas valid)`
          : '';
      const summary = `${res.inserted} baru${autoNote}, ${res.updated} diperbarui${skipNote}.`;
      setMsg({ type: 'ok', text: `Impor Excel siswa selesai: ${summary}` });
      notifySuccess('Impor Excel siswa selesai', summary);
      onSyncPendingChanged();
      onMasterUpdated?.();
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
    if (selectedNis.length === sortedList.length && sortedList.length > 0) setSelectedNis([]);
    else setSelectedNis(sortedList.map((s) => s.nis));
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
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Template Excel
          </button>
          <button
            type="button"
            onClick={() => void apiDownload('/api/siswa/export/xlsx', 'data-siswa-kassekolah.xlsx')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Ekspor Excel
          </button>
          {canEdit && (
            <>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5" />
                Impor Excel Siswa
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={handleExcelImport}
                  className="hidden"
                />
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-teal-700 whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5" />
                Impor Excel Kelas
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={handleMappingExcelImport}
                  className="hidden"
                />
              </label>
            </>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={openAdd}
              className="ks-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-sm whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Tambah Siswa
            </button>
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
            Daftar Siswa ({sortedList.length})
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

      {/* Status Filter (Siswa Aktif vs Alumni / Lulus) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex rounded-lg border border-slate-300 bg-slate-100 p-1">
          {([
            { id: 'aktif', label: 'Siswa Aktif' },
            { id: 'alumni', label: 'Alumni / Lulus' },
            { id: 'all', label: 'Semua Status' },
          ] as const).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setStatusFilter(opt.id);
                setKelasFilter('ALL');
                setSelectedNis([]);
              }}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === opt.id
                  ? opt.id === 'alumni'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-indigo-700 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white/80 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {statusFilter === 'alumni' && (
          <p className="text-xs font-medium text-amber-800">
            Menampilkan siswa kelas Lulus / Alumni. Alumni tetap bisa dicari di Kasir Pembayaran untuk pelunasan tunggakan.
          </p>
        )}
      </div>

      {/* Filter & Sort Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 shadow-xs focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-100">
          <Search className="h-4 w-4 text-slate-500" />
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
            if (kelasFilter !== 'ALL' && kelasFilter !== EMPTY_KELAS_FILTER && nextJenjang !== 'ALL') {
              const stillValid = activeKelas.some(
                (k) => k.nama === kelasFilter && (!k.id_jenjang || k.id_jenjang === nextJenjang)
              );
              if (!stillValid) setKelasFilter('ALL');
            }
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-xs outline-none focus:border-indigo-500"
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
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-xs outline-none focus:border-indigo-500"
        >
          <option value="ALL">Semua Kelas</option>
          {hasUnassignedSiswa && (
            <option value={EMPTY_KELAS_FILTER}>Belum Ada Kelas</option>
          )}
          {filterKelasOptions.map((namaKelas) => (
            <option key={namaKelas} value={namaKelas}>
              {namaKelas}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50/70 px-2.5 py-1.5 shadow-xs">
          <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-indigo-700" />
          <label htmlFor="siswa-sort" className="text-[11px] font-semibold text-indigo-900 whitespace-nowrap">
            Urutkan:
          </label>
          <select
            id="siswa-sort"
            value={sortPreset}
            onChange={(e) => setSortPreset(e.target.value as typeof sortPreset)}
            className="bg-transparent text-xs font-semibold text-indigo-900 outline-none"
          >
            <option value="angkatan_nama">Angkatan Terbaru, Nama (A–Z)</option>
            <option value="kombinasi">Kombinasi (Angkatan, Jenjang, Kelas, Nama)</option>
            <option value="nama_asc">Nama Siswa (A–Z)</option>
            <option value="nama_desc">Nama Siswa (Z–A)</option>
            <option value="jenjang_asc">Jenjang (A–Z)</option>
            <option value="jenjang_desc">Jenjang (Z–A)</option>
            <option value="kelas_asc">Kelas (A–Z)</option>
            <option value="kelas_desc">Kelas (Z–A)</option>
            <option value="angkatan_desc">Angkatan Terbaru</option>
            <option value="angkatan_asc">Angkatan Terlama</option>
          </select>
        </div>
      </div>

      {/* Batch delete bar on Daftar Siswa tab */}
      {subTab === 'data' && canEdit && selectedNis.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5">
          <div className="text-xs font-semibold text-rose-900">
            {selectedNis.length} siswa dipilih
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedNis([])}
              className="rounded-lg bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-xs transition-colors hover:bg-slate-300"
            >
              Batal Pilih
            </button>
            <button
              type="button"
              onClick={() => void handleBatchDelete()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-rose-700"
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
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-teal-700 whitespace-nowrap shrink-0"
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
                disabled={mappingKelasOptions.length === 0}
                className="min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-400"
              >
                <option value="">
                  {mappingKelasOptions.length === 0
                    ? hasMixedSelectedJenjang
                      ? 'Pilih Jenjang Tujuan dulu'
                      : 'Tidak ada kelas aktif di jenjang ini'
                    : '-- Pilih Kelas Baru --'}
                </option>
                {mappingKelasOptions.map((k) => (
                  <option key={`${k.id}-${k.nama}`} value={k.nama}>
                    {isAlumniKelas(k.nama)
                      ? `${k.nama} (Semua Jenjang)`
                      : mappingJenjangScope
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
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-rose-700 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hapus Terpilih
              </button>
            )}
          </div>
          {hasMixedSelectedJenjang && !canShowAlumniInMapping && (
            <p className="text-[11px] font-medium text-amber-800">
              Siswa yang dipilih berasal dari lebih dari 1 jenjang ({selectedJenjangSet.map((j) => jenjangMap.get(j) || j).join(', ')}). Pilih <strong>Jenjang (Opsional)</strong> di atas atau filter satu jenjang agar dropdown Kelas Baru tampil.
            </p>
          )}
          {hasMixedSelectedJenjang && canShowAlumniInMapping && (
            <p className="text-[11px] font-medium text-emerald-800">
              Seluruh siswa terpilih berada di kelas akhir (6/9/12). Anda bisa memindahkannya ke <strong>LULUS</strong> sekaligus sambil mempertahankan jenjang asal masing-masing.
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
                      checked={sortedList.length > 0 && selectedNis.length === sortedList.length}
                      onChange={toggleSelectAll}
                      aria-label="Pilih semua siswa"
                      className="h-4 w-4 rounded border-slate-300 accent-blue-700"
                    />
                  </th>
                )}
                <th className="px-4 py-2.5">NIS</th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('nama')}
                    className="inline-flex items-center gap-1 font-semibold text-slate-700 transition-colors hover:text-indigo-800"
                  >
                    Nama Siswa
                    {renderSortIcon('nama')}
                  </button>
                </th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('jenjang')}
                    className="inline-flex items-center gap-1 font-semibold text-slate-700 transition-colors hover:text-indigo-800"
                  >
                    Jenjang
                    {renderSortIcon('jenjang')}
                  </button>
                </th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('kelas')}
                    className="inline-flex items-center gap-1 font-semibold text-slate-700 transition-colors hover:text-indigo-800"
                  >
                    Kelas
                    {renderSortIcon('kelas')}
                  </button>
                </th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleHeaderSort('angkatan')}
                    className="inline-flex items-center gap-1 font-semibold text-slate-700 transition-colors hover:text-indigo-800"
                  >
                    Angkatan
                    {renderSortIcon('angkatan')}
                  </button>
                </th>
                <th className="px-4 py-2.5 text-right">SPP / Bulan</th>
                {canEdit && <th className="px-4 py-2.5 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={canEdit ? 8 : 6} className="px-4 py-8 text-center text-xs text-slate-500">
                    Memuat data siswa...
                  </td>
                </tr>
              ) : sortedList.length === 0 ? (
                <tr>
                  <td colSpan={canEdit ? 8 : 6} className="px-4 py-8 text-center text-xs text-slate-500">
                    {statusFilter === 'alumni'
                      ? 'Tidak ada data alumni / kelas lulus yang cocok.'
                      : 'Tidak ada data siswa yang cocok.'}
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
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs font-medium text-slate-700">
                      {jenjangMap.get(s.id_jenjang) || s.id_jenjang}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs font-semibold text-slate-900">
                      {String(s.kelas || '').trim() ? (
                        <>
                          <span>{s.kelas}</span>
                          {isAlumniKelas(s.kelas) && (
                            <span className="ml-1.5 inline-block rounded border border-amber-400 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Alumni
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="inline-block rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          Belum ada kelas
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700 tabular-nums">
                      {s.angkatan}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {formatRupiah(s.spp_nominal)}
                    </td>
                    {canEdit && (
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="mr-1.5 rounded-lg bg-indigo-600 p-1.5 text-white shadow-xs transition-colors hover:bg-indigo-700"
                          aria-label="Edit siswa"
                          title="Edit siswa"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(s)}
                          className="rounded-lg bg-rose-600 p-1.5 text-white shadow-xs transition-colors hover:bg-rose-700"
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

      <SiswaFormModal
        open={modalOpen}
        editingNis={editingNis}
        form={form}
        master={master}
        autoNisLoading={autoNisLoading}
        kelasHistory={kelasHistory}
        kelasHistoryLoading={kelasHistoryLoading}
        onChange={handleFormChange}
        onNisManualEdit={handleNisManualEdit}
        onRegenerateNis={handleRegenerateNis}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSave}
      />

      <SiswaTemplateModal
        open={templateOpen}
        activeJenjang={activeJenjang}
        tahunAjaran={master.tahun_ajaran}
        onClose={() => setTemplateOpen(false)}
      />
    </div>
  );
}
