import { useEffect, useState, type FormEvent } from 'react';
import { Printer, RotateCcw } from 'lucide-react';
import { notifyError, notifySuccess } from '../../lib/alerts';
import { apiFetch, resolvePrintSettings } from '../../lib/api';
import { DEFAULT_PRINT_SETTINGS, type PrintSettings } from '../../types';

interface PrintSettingsTabProps {
  printSettings?: PrintSettings;
  onMsg: (msg: { type: 'ok' | 'err'; text: string } | null) => void;
  onSaved: () => void;
}

const MARGIN_FIELDS = [
  ['margin_top_mm', 'Atas'],
  ['margin_right_mm', 'Kanan'],
  ['margin_bottom_mm', 'Bawah'],
  ['margin_left_mm', 'Kiri'],
] as const;

export function PrintSettingsTab({ printSettings, onMsg, onSaved }: PrintSettingsTabProps) {
  const [printForm, setPrintForm] = useState<PrintSettings>(() =>
    resolvePrintSettings(printSettings)
  );

  useEffect(() => {
    setPrintForm(resolvePrintSettings(printSettings));
  }, [printSettings]);

  const savePrintSettings = async (e: FormEvent) => {
    e.preventDefault();
    onMsg(null);
    const thermalPaperW = Math.max(40, Math.min(120, Number(printForm.thermal.paper_width_mm) || 80));
    const payload: PrintSettings = {
      thermal: {
        ...printForm.thermal,
        paper_width_mm: thermalPaperW,
        content_width_mm: Math.max(
          36,
          Math.min(thermalPaperW, Number(printForm.thermal.content_width_mm) || thermalPaperW - 6)
        ),
        margin_top_mm: Math.max(0, Math.min(30, Number(printForm.thermal.margin_top_mm) || 0)),
        margin_right_mm: Math.max(0, Math.min(30, Number(printForm.thermal.margin_right_mm) || 0)),
        margin_bottom_mm: Math.max(0, Math.min(30, Number(printForm.thermal.margin_bottom_mm) || 0)),
        margin_left_mm: Math.max(0, Math.min(30, Number(printForm.thermal.margin_left_mm) || 0)),
        font_size_px: Math.max(8, Math.min(18, Number(printForm.thermal.font_size_px) || 11.5)),
      },
      a4: {
        ...printForm.a4,
        margin_top_mm: Math.max(0, Math.min(40, Number(printForm.a4.margin_top_mm) || 0)),
        margin_right_mm: Math.max(0, Math.min(40, Number(printForm.a4.margin_right_mm) || 0)),
        margin_bottom_mm: Math.max(0, Math.min(40, Number(printForm.a4.margin_bottom_mm) || 0)),
        margin_left_mm: Math.max(0, Math.min(40, Number(printForm.a4.margin_left_mm) || 0)),
        font_size_px: Math.max(8, Math.min(18, Number(printForm.a4.font_size_px) || 11)),
      },
    };
    try {
      await apiFetch('/api/master/print-settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setPrintForm(payload);
      onMsg({ type: 'ok', text: 'Pengaturan cetak printer Thermal & A4 berhasil disimpan.' });
      notifySuccess('Pengaturan cetak disimpan');
      onSaved();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan cetak.';
      onMsg({ type: 'err', text });
      notifyError('Gagal menyimpan pengaturan cetak', text);
    }
  };

  return (
    <form onSubmit={savePrintSettings} className="ks-page-enter space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Printer Thermal */}
        <div className="ks-card flex flex-col justify-between space-y-4 p-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <Printer className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Printer Thermal (Struk)</h2>
                  <p className="text-[11px] text-slate-500">
                    Digunakan untuk kwitansi pembayaran & laporan struk.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPrintForm((prev) => ({
                    ...prev,
                    thermal: { ...DEFAULT_PRINT_SETTINGS.thermal },
                  }))
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Preset Ukuran Kertas
              </label>
              <div className="flex flex-wrap gap-2">
                {[
                  { label: '58 mm', paper: 58, content: 52 },
                  { label: '80 mm', paper: 80, content: 74 },
                ].map((preset) => {
                  const active = printForm.thermal.paper_width_mm === preset.paper;
                  return (
                    <button
                      key={preset.paper}
                      type="button"
                      onClick={() =>
                        setPrintForm((prev) => ({
                          ...prev,
                          thermal: {
                            ...prev.thermal,
                            paper_width_mm: preset.paper,
                            content_width_mm: preset.content,
                          },
                        }))
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-teal-600 bg-teal-50 text-teal-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Lebar Kertas (mm)
                </label>
                <input
                  type="number"
                  min={40}
                  max={120}
                  step={1}
                  value={printForm.thermal.paper_width_mm}
                  onChange={(e) =>
                    setPrintForm((prev) => ({
                      ...prev,
                      thermal: { ...prev.thermal, paper_width_mm: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Lebar Konten (mm)
                </label>
                <input
                  type="number"
                  min={36}
                  max={120}
                  step={1}
                  value={printForm.thermal.content_width_mm}
                  onChange={(e) =>
                    setPrintForm((prev) => ({
                      ...prev,
                      thermal: { ...prev.thermal, content_width_mm: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Ukuran Font (px)
                </label>
                <input
                  type="number"
                  min={8}
                  max={18}
                  step={0.5}
                  value={printForm.thermal.font_size_px}
                  onChange={(e) =>
                    setPrintForm((prev) => ({
                      ...prev,
                      thermal: { ...prev.thermal, font_size_px: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Margin Halaman (mm)
              </label>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {MARGIN_FIELDS.map(([field, label]) => (
                  <div key={field}>
                    <label className="mb-1 block text-[11px] text-slate-500">{label}</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      step={0.5}
                      value={printForm.thermal[field]}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          thermal: { ...prev.thermal, [field]: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-5 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={printForm.thermal.show_logo}
                  onChange={(e) =>
                    setPrintForm((prev) => ({
                      ...prev,
                      thermal: { ...prev.thermal, show_logo: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 accent-teal-600"
                />
                Tampilkan Logo Yayasan
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={printForm.thermal.show_footer}
                  onChange={(e) =>
                    setPrintForm((prev) => ({
                      ...prev,
                      thermal: { ...prev.thermal, show_footer: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 accent-teal-600"
                />
                Tampilkan Catatan Kaki
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
            Ringkasan:{' '}
            <strong className="text-slate-900">{printForm.thermal.paper_width_mm} mm</strong> (konten{' '}
            {Math.min(printForm.thermal.content_width_mm, printForm.thermal.paper_width_mm)} mm) ·
            Margin {printForm.thermal.margin_top_mm}/{printForm.thermal.margin_right_mm}/
            {printForm.thermal.margin_bottom_mm}/{printForm.thermal.margin_left_mm} mm · Font{' '}
            {printForm.thermal.font_size_px} px
          </div>
        </div>

        {/* Printer A4 / Biasa */}
        <div className="ks-card flex flex-col justify-between space-y-4 p-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                  <Printer className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Printer A4 / Biasa</h2>
                  <p className="text-[11px] text-slate-500">
                    Digunakan untuk laporan lengkap & cetak dokumen resmi.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPrintForm((prev) => ({
                    ...prev,
                    a4: { ...DEFAULT_PRINT_SETTINGS.a4 },
                  }))
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Ukuran Kertas
                </label>
                <select
                  value={printForm.a4.paper_size}
                  onChange={(e) =>
                    setPrintForm((prev) => ({
                      ...prev,
                      a4: {
                        ...prev.a4,
                        paper_size: e.target.value as PrintSettings['a4']['paper_size'],
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="A4">A4 (210 × 297 mm)</option>
                  <option value="F4">F4 / Folio (215 × 330 mm)</option>
                  <option value="Letter">Letter (216 × 279 mm)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Orientasi</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['portrait', 'Portrait'],
                      ['landscape', 'Landscape'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() =>
                        setPrintForm((prev) => ({
                          ...prev,
                          a4: { ...prev.a4, orientation: val },
                        }))
                      }
                      className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                        printForm.a4.orientation === val
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                Ukuran Font Dasar (px)
              </label>
              <input
                type="number"
                min={8}
                max={18}
                step={0.5}
                value={printForm.a4.font_size_px}
                onChange={(e) =>
                  setPrintForm((prev) => ({
                    ...prev,
                    a4: { ...prev.a4, font_size_px: Number(e.target.value) },
                  }))
                }
                className="w-32 rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Margin Halaman (mm)
              </label>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {MARGIN_FIELDS.map(([field, label]) => (
                  <div key={field}>
                    <label className="mb-1 block text-[11px] text-slate-500">{label}</label>
                    <input
                      type="number"
                      min={0}
                      max={40}
                      step={0.5}
                      value={printForm.a4[field]}
                      onChange={(e) =>
                        setPrintForm((prev) => ({
                          ...prev,
                          a4: { ...prev.a4, [field]: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-5 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={printForm.a4.show_kop}
                  onChange={(e) =>
                    setPrintForm((prev) => ({
                      ...prev,
                      a4: { ...prev.a4, show_kop: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                />
                Tampilkan Kop Sekolah
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={printForm.a4.show_logo}
                  disabled={!printForm.a4.show_kop}
                  onChange={(e) =>
                    setPrintForm((prev) => ({
                      ...prev,
                      a4: { ...prev.a4, show_logo: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 accent-indigo-600 disabled:opacity-50"
                />
                Tampilkan Logo Yayasan
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
            Ringkasan:{' '}
            <strong className="text-slate-900">
              {printForm.a4.paper_size}{' '}
              {printForm.a4.orientation === 'landscape' ? 'Landscape' : 'Portrait'}
            </strong>{' '}
            · Margin {printForm.a4.margin_top_mm}/{printForm.a4.margin_right_mm}/
            {printForm.a4.margin_bottom_mm}/{printForm.a4.margin_left_mm} mm · Font{' '}
            {printForm.a4.font_size_px} px
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button type="submit" className="ks-btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold">
          Simpan Pengaturan Cetak
        </button>
      </div>
    </form>
  );
}
