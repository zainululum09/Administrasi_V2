import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, CalendarDays, Check, Clock, History, Plus, Printer, ReceiptText, Search, Trash2 } from 'lucide-react';
import { notifyError, notifySuccess, promptVoidReasonDialog } from '../lib/alerts';
import { IS_PROD, apiFetch, formatAngka, formatRupiah, formatTanggal, todayIsoDate } from '../lib/api';
import { isAlumniKelas } from '../lib/siswaStatus';
import { TablePagination, usePagination } from './TablePagination';
import type { KelasHistoryItem, LastTransactionSummary, MasterData, Pembayaran, ReceiptData, Siswa, UserRole } from '../types';

interface CartItem {
  key: string;
  jenis: string;
  label: string;
  id_bulan: string | null;
  nominal: number;
  keterangan: string;
}

interface KasirViewProps {
  master: MasterData;
  userRole: UserRole;
  onPaymentComplete: (receipt: ReceiptData) => void;
  onSyncPendingChanged: () => void;
}

export function KasirView({ master, userRole, onPaymentComplete, onSyncPendingChanged }: KasirViewProps) {
  const defaultTa = master.tahun_ajaran.find((t) => t.is_active)?.id || master.tahun_ajaran[0]?.id || 'TH2627';
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Siswa[]>([]);
  const [selectedSiswa, setSelectedSiswa] = useState<Siswa | null>(null);
  const [tahunAjaran, setTahunAjaran] = useState(defaultTa);

  useEffect(() => {
    setTahunAjaran(defaultTa);
  }, [defaultTa]);
  const [tanggal, setTanggal] = useState(todayIsoDate());
  const [paidMonths, setPaidMonths] = useState<string[]>([]);
  const [kelasHistory, setKelasHistory] = useState<KelasHistoryItem[]>([]);
  const [history, setHistory] = useState<Pembayaran[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [lastTx, setLastTx] = useState<LastTransactionSummary[]>([]);

  const nonSppTypes = useMemo(() => master.jenis_bayar.filter((j) => !j.is_spp), [master.jenis_bayar]);
  const [otherJenis, setOtherJenis] = useState(nonSppTypes[0]?.id || 'PS');
  const [otherNominal, setOtherNominal] = useState(String(nonSppTypes[0]?.nominal_default || 135000));
  const [otherKet, setOtherKet] = useState('');

  const [tab, setTab] = useState<'spp' | 'lain' | 'riwayat'>('spp');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const loadLastTransactions = async () => {
    try {
      const res = await apiFetch<LastTransactionSummary[]>('/api/pembayaran/last?limit=8');
      setLastTx(res);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    searchInputRef.current?.focus();
    void loadLastTransactions();
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || (selectedSiswa && q === `${selectedSiswa.nis} - ${selectedSiswa.nama}`)) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<Siswa[]>(`/api/siswa?q=${encodeURIComponent(q)}`);
        setSuggestions(res.slice(0, 8));
      } catch {
        setSuggestions([]);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery, selectedSiswa]);

  const loadStudent = async (nis: string, ta = tahunAjaran) => {
    setMessage(null);
    try {
      const res = await apiFetch<{
        siswa: Siswa;
        tahun_ajaran: string;
        spp_paid_months: string[];
        kelas_history?: KelasHistoryItem[];
        payments: Pembayaran[];
      }>(`/api/siswa/${encodeURIComponent(nis)}?tahun=${encodeURIComponent(ta)}`);
      setSelectedSiswa(res.siswa);
      setPaidMonths(res.spp_paid_months);
      setKelasHistory(Array.isArray(res.kelas_history) ? res.kelas_history : []);
      setHistory(res.payments);
      setSearchQuery(`${res.siswa.nis} - ${res.siswa.nama}`);
      setSuggestions([]);
      setCart([]);
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Siswa tidak ditemukan.' });
    }
  };

  const openStudentHistory = async (nis: string) => {
    await loadStudent(nis);
    setTab('riwayat');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const getSelectedLabel = (s: Siswa | null) => (s ? `${s.nis} - ${s.nama}` : '');

  const clearSearchForNextStudent = () => {
    if (selectedSiswa && searchQuery === getSelectedLabel(selectedSiswa)) {
      setSearchQuery('');
      setSuggestions([]);
    }
  };

  const handleSearchBlur = () => {
    if (selectedSiswa && !searchQuery.trim()) {
      setSearchQuery(getSelectedLabel(selectedSiswa));
      setSuggestions([]);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (selectedSiswa) {
        setSearchQuery(getSelectedLabel(selectedSiswa));
      } else {
        setSearchQuery('');
      }
      setSuggestions([]);
      searchInputRef.current?.blur();
      return;
    }
    if (e.key === 'Enter' && searchQuery.trim()) {
      e.preventDefault();
      if (suggestions.length > 0) {
        void loadStudent(suggestions[0].nis);
      } else {
        void loadStudent(searchQuery.trim());
      }
    }
  };

  const handleChangeTahun = (newTa: string) => {
    setTahunAjaran(newTa);
    if (selectedSiswa) {
      void loadStudent(selectedSiswa.nis, newTa);
    }
  };

  const toggleSppMonth = (bulanId: string, bulanNama: string) => {
    if (!selectedSiswa || paidMonths.includes(bulanId)) return;
    const key = `SPP-${bulanId}`;
    setCart((prev) => {
      if (prev.some((c) => c.key === key)) {
        return prev.filter((c) => c.key !== key);
      }
      const taLabel = master.tahun_ajaran.find((t) => t.id === tahunAjaran)?.label || tahunAjaran;
      return [
        ...prev,
        {
          key,
          jenis: 'SPP',
          label: `SPP ${bulanNama}`,
          id_bulan: bulanId,
          nominal: selectedSiswa.spp_nominal,
          keterangan: `SPP ${bulanNama} (${taLabel})`,
        },
      ];
    });
  };

  const handleSelectOtherJenis = (kode: string) => {
    setOtherJenis(kode);
    const meta = nonSppTypes.find((j) => j.id === kode);
    if (meta && meta.nominal_default > 0) {
      setOtherNominal(String(meta.nominal_default));
    }
  };

  const addOtherItem = () => {
    const nom = Math.round(Number(otherNominal));
    if (!Number.isFinite(nom) || nom <= 0) {
      setMessage({ type: 'err', text: 'Masukkan nominal pembayaran yang valid.' });
      return;
    }
    const meta = nonSppTypes.find((j) => j.id === otherJenis);
    setCart((prev) => [
      ...prev,
      {
        key: `${otherJenis}-${Date.now()}`,
        jenis: otherJenis,
        label: meta?.nama || otherJenis,
        id_bulan: null,
        nominal: nom,
        keterangan: otherKet.trim() || meta?.nama || otherJenis,
      },
    ]);
    setOtherKet('');
    setMessage(null);
  };

  const removeCartItem = (key: string) => {
    setCart((prev) => prev.filter((c) => c.key !== key));
  };

  const cartTotal = cart.reduce((sum, i) => sum + i.nominal, 0);

  const handleSubmit = async () => {
    if (!selectedSiswa || cart.length === 0) return;
    setSubmitting(true);
    setMessage(null);
    try {
      const res = await apiFetch<{ kode_transaksi: string; receipt: ReceiptData }>('/api/pembayaran', {
        method: 'POST',
        body: JSON.stringify({
          nis: selectedSiswa.nis,
          id_tahun: tahunAjaran,
          tanggal,
          items: cart.map((c) => ({
            jenis: c.jenis,
            id_bulan: c.id_bulan,
            nominal: c.nominal,
            keterangan: c.keterangan,
          })),
        }),
      });
      await Promise.all([loadStudent(selectedSiswa.nis, tahunAjaran), loadLastTransactions()]);
      onSyncPendingChanged();
      const okMsg = `Pembayaran ${res.kode_transaksi} berhasil disimpan di lokal & masuk antrean sinkronisasi.`;
      setMessage({ type: 'ok', text: okMsg });
      notifySuccess('Pembayaran tersimpan', res.kode_transaksi);
      onPaymentComplete(res.receipt);
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan pembayaran.';
      setMessage({ type: 'err', text });
      notifyError('Gagal menyimpan pembayaran', text);
    } finally {
      setSubmitting(false);
    }
  };

  const historyPager = usePagination(history, 10);

  const handleReprint = async (kode: string) => {
    try {
      const rec = await apiFetch<ReceiptData>(`/api/pembayaran/receipt/${encodeURIComponent(kode)}`);
      onPaymentComplete(rec);
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat kwitansi.' });
    }
  };

  const handleReprintDay = async (nis: string, tgl: string) => {
    try {
      const rec = await apiFetch<ReceiptData>(
        `/api/pembayaran/receipt-day/${encodeURIComponent(nis)}/${encodeURIComponent(tgl.slice(0, 10))}`
      );
      onPaymentComplete(rec);
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat kwitansi harian.' });
    }
  };

  const handleReprintItem = async (id: string) => {
    try {
      const rec = await apiFetch<ReceiptData>(`/api/pembayaran/receipt-item/${encodeURIComponent(id)}`);
      onPaymentComplete(rec);
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat detail transaksi.' });
    }
  };

  const canVoidDate = (tgl: string): boolean => {
    if (userRole === 'superadmin' || userRole === 'admin') return true;
    if (userRole === 'bendahara') {
      return tgl.slice(0, 10) === todayIsoDate();
    }
    return false;
  };

  const handleVoidItem = async (item: Pembayaran) => {
    const label = item.jenis === 'SPP' && item.bulan_nama ? `SPP ${item.bulan_nama}` : item.jenis_nama || item.jenis;
    const reason = await promptVoidReasonDialog({
      title: 'Batalkan Transaksi?',
      text: `${item.kode_transaksi} · ${label} (${formatRupiah(item.nominal)}). Data tetap tersimpan sebagai arsip pembatalan (soft-delete).`,
      confirmText: 'Ya, Batalkan',
    });
    if (!reason) return;
    setMessage(null);
    try {
      await apiFetch(`/api/pembayaran/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason }),
      });
      notifySuccess('Transaksi dibatalkan', `${item.kode_transaksi} · ${label}`);
      setMessage({ type: 'ok', text: `Transaksi ${item.kode_transaksi} (${label}) dibatalkan. Alasan: ${reason}` });
      await Promise.all([
        selectedSiswa ? loadStudent(selectedSiswa.nis, tahunAjaran) : Promise.resolve(),
        loadLastTransactions(),
      ]);
      onSyncPendingChanged();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal membatalkan transaksi.';
      setMessage({ type: 'err', text });
      notifyError('Gagal membatalkan transaksi', text);
    }
  };

  const handleVoidReceipt = async (tx: LastTransactionSummary) => {
    const reason = await promptVoidReasonDialog({
      title: 'Batalkan Kwitansi?',
      text: `${tx.kode_transaksi} · ${tx.siswa_nama} (${formatRupiah(tx.total)}, ${tx.item_count} item). Data tetap tersimpan sebagai arsip pembatalan dan nomor struk tidak dipakai ulang.`,
      confirmText: 'Ya, Batalkan Kwitansi',
    });
    if (!reason) return;
    setMessage(null);
    try {
      await apiFetch(`/api/pembayaran/receipt/${encodeURIComponent(tx.kode_transaksi)}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason }),
      });
      notifySuccess('Kwitansi dibatalkan', tx.kode_transaksi);
      setMessage({ type: 'ok', text: `Kwitansi ${tx.kode_transaksi} dibatalkan. Alasan: ${reason}` });
      await Promise.all([
        selectedSiswa && selectedSiswa.nis === tx.nis
          ? loadStudent(selectedSiswa.nis, tahunAjaran)
          : Promise.resolve(),
        loadLastTransactions(),
      ]);
      onSyncPendingChanged();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal membatalkan kwitansi.';
      setMessage({ type: 'err', text });
      notifyError('Gagal membatalkan kwitansi', text);
    }
  };

  const jenjangName = (id: string) => master.jenjang.find((j) => j.id === id)?.nama || id;
  const tahunLabelMap = useMemo(
    () => new Map(master.tahun_ajaran.map((t) => [t.id, t.label])),
    [master.tahun_ajaran]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Kasir Pembayaran</h1>
          {!IS_PROD && (
            <p className="mt-0.5 text-sm text-slate-500">
              Scan barcode NIS atau ketik nama siswa untuk memproses SPP dan pembayaran lain dalam satu kwitansi 80mm.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-1.5 shadow-xs">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            <label htmlFor="kasir-tanggal" className="text-[11px] font-semibold text-slate-600 whitespace-nowrap">
              Tanggal Transaksi
            </label>
            <input
              id="kasir-tanggal"
              type="date"
              value={tanggal}
              onChange={(e) => setTanggal(e.target.value || todayIsoDate())}
              className="border-l border-slate-200 pl-2 text-xs font-semibold text-slate-900 outline-none tabular-nums"
            />
            {tanggal !== todayIsoDate() && (
              <button
                type="button"
                onClick={() => setTanggal(todayIsoDate())}
                className="rounded-md border border-indigo-400 bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-800 transition-colors hover:bg-indigo-200 whitespace-nowrap"
              >
                Hari Ini
              </button>
            )}
          </div>
          <select
            value={tahunAjaran}
            onChange={(e) => handleChangeTahun(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-xs outline-none transition-all duration-200 ease-in-out focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
          >
            {master.tahun_ajaran.map((t) => (
              <option key={t.id} value={t.id}>
                TA {t.label}{t.is_active ? ' (Aktif)' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Quick Search / Scanner Bar */}
      <div className="relative">
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm transition-all duration-200 ease-in-out focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/15">
          <Search className="h-4 w-4 shrink-0 text-indigo-600" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onFocus={clearSearchForNextStudent}
            onClick={clearSearchForNextStudent}
            onBlur={handleSearchBlur}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={
              selectedSiswa
                ? 'Ketik nama / scan NIS siswa berikutnya lalu tekan Enter...'
                : 'Scan NIS atau ketik nama / kelas siswa lalu tekan Enter...'
            }
            className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
          />
          {selectedSiswa && (
            <button
              type="button"
              onClick={() => {
                setSelectedSiswa(null);
                setSearchQuery('');
                setCart([]);
                searchInputRef.current?.focus();
              }}
              className="rounded-lg border border-indigo-400 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-800 shadow-xs transition-colors hover:border-indigo-500 hover:bg-indigo-100 whitespace-nowrap shrink-0"
            >
              Ganti Siswa
            </button>
          )}
        </div>

        {suggestions.length > 0 && (
          <div className="ks-modal-enter absolute left-0 right-0 top-full z-20 mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            {suggestions.map((s) => (
              <button
                key={s.nis}
                type="button"
                onClick={() => void loadStudent(s.nis)}
                className="flex w-full items-center justify-between border-b border-slate-100 px-4 py-2.5 text-left text-sm transition-colors duration-150 ease-in-out last:border-b-0 hover:bg-indigo-50/60"
              >
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                    <span>{s.nama}</span>
                    {isAlumniKelas(s.kelas) && (
                      <span className="rounded border border-amber-400 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Alumni
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {s.nis} · {s.kelas} · {jenjangName(s.id_jenjang)}
                  </div>
                </div>
                <div className="font-mono text-xs font-semibold text-teal-700 tabular-nums">
                  SPP {formatAngka(s.spp_nominal)}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {message && (
        <div
          className={`ks-page-enter rounded-xl border px-4 py-2.5 text-xs font-medium ${
            message.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {message.text}
        </div>
      )}

      {!selectedSiswa ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/80 px-6 py-12 text-center">
          <p className="text-sm font-semibold text-slate-700">Cari atau scan NIS siswa untuk memulai transaksi</p>
          <p className="mt-1 text-xs text-slate-500">
            Mendukung barcode scanner USB. Kode pembayaran SPP otomatis dinormalisasi ke satu pos SPP.
          </p>
        </div>
      ) : (
        <div className="ks-page-enter grid gap-6 lg:grid-cols-12">
          {/* Left selection panel */}
          <div className="space-y-4 lg:col-span-8">
            <div className="ks-card flex flex-wrap items-center justify-between gap-4 px-5 py-4">
              <div>
                <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <span>{selectedSiswa.nama}</span>
                  {isAlumniKelas(selectedSiswa.kelas) && (
                    <span className="rounded border border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                      Alumni
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  NIS {selectedSiswa.nis} · Kelas {selectedSiswa.kelas} · {jenjangName(selectedSiswa.id_jenjang)} · Angkatan {selectedSiswa.angkatan}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Tarif SPP / Bulan</div>
                <div className="font-mono text-base font-bold text-indigo-700 tabular-nums">
                  {formatRupiah(selectedSiswa.spp_nominal)}
                </div>
              </div>
            </div>

            {/* Segmented tabs */}
            <div className="inline-flex rounded-xl bg-slate-200/70 p-1">
              {(['spp', 'lain', 'riwayat'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-all duration-200 ease-in-out whitespace-nowrap ${
                    tab === t
                      ? 'bg-white text-indigo-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t === 'spp'
                    ? `SPP 12 Bulan (${paidMonths.length}/12)`
                    : t === 'lain'
                      ? 'Pembayaran Lain'
                      : `Riwayat (${history.length})`}
                </button>
              ))}
            </div>

            {tab === 'spp' && (
              <div className="ks-card ks-page-enter p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Pilih Bulan SPP (Juli – Juni)</h2>
                  <span className="text-xs text-slate-500">Klik bulan yang belum lunas</span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                  {master.bulan_akademik.map((b) => {
                    const isPaid = paidMonths.includes(b.id);
                    const inCart = cart.some((c) => c.key === `SPP-${b.id}`);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        disabled={isPaid}
                        onClick={() => toggleSppMonth(b.id, b.nama)}
                        className={`flex flex-col items-start rounded-xl border px-3.5 py-3 text-left transition-all duration-200 ease-in-out ${
                          isPaid
                            ? 'cursor-not-allowed border-emerald-200 bg-emerald-50/80 text-emerald-800'
                            : inCart
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-600'
                              : 'border-slate-200 bg-white text-slate-800 hover:border-indigo-400 hover:bg-indigo-50/30'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="text-xs font-semibold">{b.nama}</span>
                          {isPaid && <Check className="h-3.5 w-3.5 text-emerald-700" />}
                        </div>
                        <span className="mt-1 font-mono text-[11px] tabular-nums opacity-80">
                          {isPaid ? 'Lunas' : inCart ? 'Dipilih' : formatAngka(selectedSiswa.spp_nominal)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === 'lain' && (
              <div className="ks-card ks-page-enter p-5">
                <h2 className="text-sm font-semibold text-slate-900">Tambah Pos Pembayaran Non-SPP</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">Jenis Pembayaran</label>
                    <select
                      value={otherJenis}
                      onChange={(e) => handleSelectOtherJenis(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500"
                    >
                      {nonSppTypes.map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.id} — {j.nama}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">Nominal (Rp)</label>
                    <input
                      type="number"
                      min={1000}
                      step={1000}
                      value={otherNominal}
                      onChange={(e) => setOtherNominal(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-indigo-500 tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">
                      Keterangan (Opsional)
                    </label>
                    <textarea
                      rows={2}
                      value={otherKet}
                      onChange={(e) => setOtherKet(e.target.value)}
                      placeholder="Contoh: Cicilan DSP tahap 1 / Lunas PAS Semester 1"
                      className="min-h-[64px] w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={addOtherItem}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-indigo-600 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-800 shadow-xs transition-colors duration-200 ease-in-out hover:bg-indigo-600 hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Masukkan ke Daftar Bayar
                </button>
              </div>
            )}

            {tab === 'riwayat' && (
              <div className="ks-card ks-page-enter overflow-hidden">
                {kelasHistory.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                      <History className="h-3.5 w-3.5 text-indigo-700" />
                      Riwayat Kelas:
                    </span>
                    {kelasHistory.map((kh) => {
                      const isTaActive = master.tahun_ajaran.find((t) => t.id === kh.id_tahun)?.is_active;
                      return (
                        <span
                          key={kh.id}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${
                            isTaActive
                              ? 'border-indigo-300 bg-indigo-50 text-indigo-900'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                          }`}
                        >
                          <span className="font-mono tabular-nums">{kh.tahun_label}</span>
                          <span className="text-slate-400">·</span>
                          <span className="font-semibold">{kh.nama_kelas}</span>
                        </span>
                      );
                    })}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="h-3.5 w-3.5 text-indigo-700" />
                    Struk Harian
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ReceiptText className="h-3.5 w-3.5 text-slate-700" />
                    Struk Detail Item
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Trash2 className="h-3.5 w-3.5 text-rose-700" />
                    Batalkan
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5">Tanggal</th>
                        <th className="px-4 py-2.5">Kelas</th>
                        <th className="px-4 py-2.5">TA</th>
                        <th className="px-4 py-2.5">Pos</th>
                        <th className="px-4 py-2.5 text-right">Nominal</th>
                        <th className="px-4 py-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {history.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                            Belum ada riwayat pembayaran.
                          </td>
                        </tr>
                      ) : (
                        historyPager.paginatedItems.map((h) => (
                          <tr key={h.id} className="transition-colors hover:bg-indigo-50/30">
                            <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-slate-600">
                              {formatTanggal(h.tanggal)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-800">
                              {h.ket_kelas || '-'}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600 tabular-nums">
                              {tahunLabelMap.get(h.id_tahun) || h.id_tahun || '-'}
                            </td>
                            <td className="px-4 py-2.5 text-slate-800">
                              {h.jenis === 'SPP' && h.bulan_nama ? `SPP ${h.bulan_nama}` : h.jenis_nama}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {formatRupiah(h.nominal)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  title="Cetak struk harian (gabungan seluruh transaksi siswa pada hari tersebut)"
                                  aria-label="Cetak struk harian"
                                  onClick={() => void handleReprintDay(h.nis, h.tanggal)}
                                  className="inline-flex items-center justify-center rounded-md border border-indigo-400 bg-indigo-50 p-1.5 text-indigo-800 shadow-xs transition-colors hover:border-indigo-500 hover:bg-indigo-100"
                                >
                                  <CalendarDays className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Cetak struk detail satu transaksi ini"
                                  aria-label="Cetak struk detail item"
                                  onClick={() => void handleReprintItem(h.id)}
                                  className="inline-flex items-center justify-center rounded-md border border-slate-400 bg-white p-1.5 text-slate-800 shadow-xs transition-colors hover:border-slate-500 hover:bg-slate-100"
                                >
                                  <ReceiptText className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!canVoidDate(h.tanggal)}
                                  title={
                                    canVoidDate(h.tanggal)
                                      ? 'Batalkan transaksi ini (soft-delete + alasan wajib)'
                                      : 'Bendahara hanya dapat membatalkan transaksi hari ini. Hubungi Admin/Super Admin.'
                                  }
                                  aria-label="Batalkan transaksi"
                                  onClick={() => void handleVoidItem(h)}
                                  className="inline-flex items-center justify-center rounded-md border border-rose-400 bg-rose-50 p-1.5 text-rose-700 shadow-xs transition-colors hover:border-rose-500 hover:bg-rose-100 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  page={historyPager.page}
                  pageSize={historyPager.pageSize}
                  totalItems={historyPager.totalItems}
                  totalPages={historyPager.totalPages}
                  onPageChange={historyPager.setPage}
                  onPageSizeChange={historyPager.setPageSize}
                />
              </div>
            )}
          </div>

          {/* Right Cart panel */}
          <div className="lg:col-span-4">
            <div className="ks-card sticky top-20 p-5">
              <h2 className="text-sm font-semibold text-slate-900">Ringkasan Kwitansi</h2>
              <p className="text-xs text-slate-500">Thermal 80mm · {cart.length} item</p>

              <div className="my-4 divide-y divide-slate-100 border-y border-slate-100">
                {cart.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    Belum ada item dipilih
                  </div>
                ) : (
                  cart.map((c) => (
                    <div key={c.key} className="flex items-start justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">{c.label}</div>
                        <div className="truncate text-[11px] text-slate-500">{c.keterangan}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono text-xs font-medium text-slate-800 tabular-nums">
                          {formatAngka(c.nominal)}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeCartItem(c.key)}
                          className="rounded-lg border border-rose-400 bg-rose-50 p-1.5 text-rose-700 shadow-xs transition-colors hover:border-rose-500 hover:bg-rose-100 hover:text-rose-800"
                          aria-label="Hapus item"
                          title="Hapus dari keranjang"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">Total Bayar</span>
                <span className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {formatRupiah(cartTotal)}
                </span>
              </div>

              <button
                type="button"
                disabled={cart.length === 0 || submitting}
                onClick={() => void handleSubmit()}
                className="ks-btn-primary mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                {submitting ? 'Menyimpan...' : 'Simpan & Cetak Struk 80mm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Last Transactions Section */}
      <div className="ks-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-indigo-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Transaksi Terakhir (Last Transaction)</h2>
              <p className="text-xs text-slate-500">
                Kwitansi terbaru — klik baris untuk melihat riwayat transaksi siswa
              </p>
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/80 font-medium text-slate-600">
              <tr>
                <th className="px-5 py-2.5">Tanggal</th>
                <th className="px-4 py-2.5">Siswa</th>
                <th className="px-4 py-2.5">Rincian</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-5 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lastTx.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    Belum ada transaksi tercatat.
                  </td>
                </tr>
              ) : (
                lastTx.map((tx) => (
                  <tr
                    key={tx.kode_transaksi}
                    tabIndex={0}
                    title="Klik baris untuk melihat riwayat transaksi siswa ini"
                    onClick={() => void openStudentHistory(tx.nis)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void openStudentHistory(tx.nis);
                      }
                    }}
                    className="cursor-pointer transition-colors duration-150 ease-in-out hover:bg-indigo-50/70 focus-visible:bg-indigo-50 focus-visible:outline-none active:bg-indigo-100/70"
                  >
                    <td className="whitespace-nowrap px-5 py-2.5 text-slate-600 tabular-nums">
                      {formatTanggal(tx.tanggal)}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{tx.siswa_nama}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                        {tx.nis} · {tx.kelas}
                      </div>
                    </td>
                    <td className="max-w-[260px] truncate px-4 py-2.5 text-slate-600">
                      {tx.ringkasan}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {formatRupiah(tx.total)}
                    </td>
                    <td
                      className="whitespace-nowrap px-5 py-2.5 text-right"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          title="Cetak ulang kwitansi 80mm"
                          aria-label="Cetak ulang kwitansi 80mm"
                          onClick={() => void handleReprint(tx.kode_transaksi)}
                          className="inline-flex items-center justify-center rounded-lg border border-indigo-400 bg-indigo-50 p-1.5 text-indigo-800 shadow-xs transition-colors duration-150 hover:border-indigo-500 hover:bg-indigo-100"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!canVoidDate(tx.tanggal)}
                          title={
                            canVoidDate(tx.tanggal)
                              ? 'Batalkan seluruh item dalam kwitansi ini (wajib alasan)'
                              : 'Bendahara hanya dapat membatalkan transaksi hari ini. Hubungi Admin/Super Admin.'
                          }
                          aria-label="Batalkan kwitansi"
                          onClick={() => void handleVoidReceipt(tx)}
                          className="inline-flex items-center justify-center rounded-lg border border-rose-400 bg-rose-50 p-1.5 text-rose-700 shadow-xs transition-colors duration-150 hover:border-rose-500 hover:bg-rose-100 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
