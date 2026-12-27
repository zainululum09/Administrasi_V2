import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import {
  formatHariTanggal,
  formatRupiahDesimal,
  resolveLogoUrl,
  resolvePrintSettings,
  triggerPrint,
} from '../lib/api';
import type { ReceiptData, SchoolProfile } from '../types';

interface ThermalPaperProps {
  receipt: ReceiptData;
  profile: SchoolProfile;
}

/**
 * Layout Kwitansi Thermal 80mm disamakan dengan template repository asli
 * (admin/cetak_kwitansi_hari.php + admin/rule_paper.css):
 * - Logo yayasan + Nama satuan pendidikan + Alamat + Telp
 * - Garis tegas ganda + "Bukti Pembayaran"
 * - Tabel identitas (NIS, Nama, Kelas)
 * - Tabel 3 kolom: Jenis | Ket. (SPP dikelompokkan bernomor + T.A.) | Nominal (Rp. x,00)
 * - Baris Total
 * - Tanda tangan Petugas di kiri bawah + Hari, Tanggal di kanan bawah
 */
export function ThermalReceiptPaper({ receipt, profile }: ThermalPaperProps) {
  const logoSrc = resolveLogoUrl(profile.logo_url);
  const thermal = resolvePrintSettings(profile.print_settings).thermal;
  const contentWidthMm = Math.max(40, Math.min(thermal.content_width_mm, thermal.paper_width_mm));

  // Kelompokkan item SPP seperti cetak_kwitansi_hari.php (1. Juli, 2. Agustus, ... + T.A.)
  const sppItems = receipt.items.filter((i) => i.label.toUpperCase().startsWith('SPP '));
  const otherItems = receipt.items.filter((i) => !i.label.toUpperCase().startsWith('SPP '));
  const sppTotal = sppItems.reduce((sum, i) => sum + i.nominal, 0);

  return (
    <div
      className="print-thermal-80 mx-auto bg-white px-3.5 py-4 text-slate-950"
      style={{
        fontFamily: 'Arial, "Plus Jakarta Sans", sans-serif',
        fontSize: `${thermal.font_size_px}px`,
        width: `${contentWidthMm}mm`,
        maxWidth: `${contentWidthMm}mm`,
      }}
    >
      {/* Header Yayasan + Logo */}
      <div className="text-center">
        {thermal.show_logo && (
          <img
            src={logoSrc}
            alt={profile.nama_sekolah}
            referrerPolicy="no-referrer"
            className="thermal-logo mx-auto mb-1.5 h-10 w-10 object-contain"
          />
        )}
        {profile.header_kop && (
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-900">
            {profile.header_kop}
          </div>
        )}
        <div className="text-[12.5px] font-bold uppercase leading-tight text-slate-950">
          {profile.nama_sekolah}
        </div>
        {profile.alamat_singkat && (
          <div className="mt-0.5 text-[11px] leading-snug text-slate-800">
            {profile.alamat_singkat}
          </div>
        )}
        {profile.telepon && (
          <div className="text-[11px] leading-snug text-slate-800">Telp. {profile.telepon}</div>
        )}

        <div className="mt-2 border-t-2 border-slate-900" />
        <div className="py-1 text-[12px] font-semibold text-slate-950">Bukti Pembayaran</div>
        <div className="mb-2 border-t-2 border-slate-900" />
      </div>

      {/* Identitas Siswa */}
      <table className="w-full text-[11.5px] leading-snug text-slate-900">
        <tbody>
          <tr>
            <td className="w-[50px] align-top py-0.5">NIS</td>
            <td className="w-[10px] align-top py-0.5 font-bold">:</td>
            <td className="align-top py-0.5 font-mono tabular-nums">{receipt.nis}</td>
          </tr>
          <tr>
            <td className="align-top py-0.5">Nama</td>
            <td className="align-top py-0.5 font-bold">:</td>
            <td className="align-top py-0.5 font-semibold">{receipt.nama_siswa}</td>
          </tr>
          <tr>
            <td className="align-top py-0.5">Kelas</td>
            <td className="align-top py-0.5 font-bold">:</td>
            <td className="align-top py-0.5">
              <div className="flex items-start justify-between gap-2">
                <span>{receipt.jenjang}</span>
                <span className="shrink-0 text-right font-semibold whitespace-nowrap">
                  {receipt.semester ? `${receipt.semester} ` : ''}({receipt.kelas})
                </span>
              </div>
            </td>
          </tr>
          <tr>
            <td className="align-top py-0.5">Struk</td>
            <td className="align-top py-0.5 font-bold">:</td>
            <td className="align-top py-0.5 font-mono text-[10.5px] tabular-nums">
              {receipt.kode_transaksi}
            </td>
          </tr>
        </tbody>
      </table>

      <div className="my-2 border-t-[1.5px] border-dashed border-slate-700" />

      {/* Tabel Data 3 Kolom: Jenis | Ket. | Nominal */}
      <table className="w-full border-collapse text-[11px] leading-snug text-slate-950">
        <thead>
          <tr className="border-b-[1.5px] border-dashed border-slate-700">
            <th className="w-[64px] pb-1.5 text-left font-bold">Jenis</th>
            <th className="pb-1.5 text-left font-bold">Ket.</th>
            <th className="w-[96px] pb-1.5 text-right font-bold">Nominal</th>
          </tr>
        </thead>
        <tbody>
          {sppItems.length > 0 && (
            <tr className="border-b border-slate-900">
              <td className="py-1.5 pr-1 align-top font-semibold">SPP</td>
              <td className="py-1.5 pr-1 align-top">
                {sppItems.map((item, idx) => (
                  <div key={idx}>
                    {idx + 1}. {item.label.replace(/^SPP\s+/i, '')}
                  </div>
                ))}
                <div className="mt-1 text-[10.5px] text-slate-700">
                  T.A. {receipt.tahun_ajaran}
                </div>
              </td>
              <td className="py-1.5 text-right align-top font-mono text-[10.5px] tabular-nums whitespace-nowrap">
                {formatRupiahDesimal(sppTotal)}
              </td>
            </tr>
          )}

          {otherItems.map((item, idx) => (
            <tr key={idx} className="border-b border-slate-900">
              <td className="py-1.5 pr-1 align-top font-semibold">{item.label}</td>
              <td className="py-1.5 pr-1 align-top">
                {item.keterangan && <div>{item.keterangan}</div>}
                <div className="text-[10.5px] text-slate-700">T.A. {receipt.tahun_ajaran}</div>
              </td>
              <td className="py-1.5 text-right align-top font-mono text-[10.5px] tabular-nums whitespace-nowrap">
                {formatRupiahDesimal(item.nominal)}
              </td>
            </tr>
          ))}

          <tr className="border-b border-slate-900 font-bold">
            <td colSpan={2} className="py-1.5 pr-2 text-right">
              Total
            </td>
            <td className="py-1.5 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
              {formatRupiahDesimal(receipt.total)}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Footer: Petugas (kiri) + Hari, Tanggal (kanan) */}
      <div className="mt-3 flex items-start justify-between text-[11px]">
        <div className="w-[120px] text-center">
          <div>Petugas</div>
          <div className="h-12" />
          <div className="font-semibold">{receipt.kasir}</div>
        </div>
      </div>

      <div className="mt-2 text-right text-[11px] text-slate-800">
        {formatHariTanggal(receipt.tanggal)}
      </div>

      {thermal.show_footer && profile.footer_kwitansi && (
        <div className="mt-2 border-t border-dashed border-slate-400 pt-1.5 text-center text-[9.5px] text-slate-600">
          {profile.footer_kwitansi}
        </div>
      )}
    </div>
  );
}

interface ModalProps {
  receipt: ReceiptData;
  profile: SchoolProfile;
  onClose: () => void;
  onPreparePrint: (receipt: ReceiptData) => void;
}

export function ReceiptPreviewModal({ receipt, profile, onClose, onPreparePrint }: ModalProps) {
  const thermal = resolvePrintSettings(profile.print_settings).thermal;
  const handlePrint = () => {
    onPreparePrint(receipt);
    triggerPrint('thermal', profile.print_settings);
  };

  return createPortal(
    <div
      className="no-print ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ks-modal-enter my-auto flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Pratinjau Kwitansi {thermal.paper_width_mm}mm
            </h3>
            <p className="text-xs text-slate-500 tabular-nums">{receipt.kode_transaksi}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors duration-200 ease-in-out hover:bg-slate-100 hover:text-slate-900"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-slate-100 p-5">
          <div className="mx-auto w-fit rounded-sm border border-slate-300 bg-white shadow-sm">
            <ThermalReceiptPaper receipt={receipt} profile={profile} />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors duration-200 ease-in-out hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="ks-btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" />
            Cetak Thermal {thermal.paper_width_mm}mm
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
