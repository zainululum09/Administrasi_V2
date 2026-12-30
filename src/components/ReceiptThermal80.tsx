import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import {
  formatHariTanggal,
  formatRupiahDesimal,
  formatTanggalPanjang,
  resolveLogoUrl,
  resolvePrintSettings,
  triggerPrint,
} from '../lib/api';
import type { ReceiptData, SchoolProfile } from '../types';

interface ThermalPaperProps {
  receipt: ReceiptData;
  profile: SchoolProfile;
}

function formatRupiahDesimalCompact(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return `Rp.${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num)}`;
}

function formatSppKelasLabel(jenjang: string, kelas: string, semester?: string): string {
  const semShort =
    semester === 'Ganjil' ? 'Sem.1' : semester === 'Genap' ? 'Sem.2' : semester ? semester : '';
  const cleanKelas = (kelas || '').trim();
  const cleanJenjang = (jenjang || '').trim();

  // Derive "Kelas 7" from kelas like "7 G" or "7G" unless jenjang already starts with "Kelas".
  let gradeLabel = cleanJenjang;
  if (!/^kelas\b/i.test(cleanJenjang)) {
    const gradeMatch = /^(\d{1,2})\b|^(\d{1,2})[A-Za-z]/.exec(cleanKelas);
    const gradeNum = gradeMatch?.[1] || gradeMatch?.[2];
    if (gradeNum) gradeLabel = `Kelas ${gradeNum}`;
  }

  const head = [gradeLabel, semShort].filter(Boolean).join(' ');
  if (cleanKelas && cleanKelas !== '-') {
    return `${head}  ( ${cleanKelas} )`;
  }
  return head || '-';
}

function formatTahunAjaranSpaced(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s*\/\s*/g, ' - ')
    .replace(/\s*-\s*/g, ' - ');
}

function ReceiptHeader({
  profile,
  logoSrc,
  showLogo,
  title,
  kodeTransaksi,
}: {
  profile: SchoolProfile;
  logoSrc: string;
  showLogo: boolean;
  title: string;
  kodeTransaksi: string;
}) {
  return (
    <div className="text-center">
      {showLogo && (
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
      <div className="text-[13px] font-bold uppercase leading-tight text-slate-950">
        {profile.nama_sekolah}
      </div>
      {profile.alamat_singkat && (
        <div className="mt-0.5 whitespace-pre-line text-[11px] leading-snug text-slate-900">
          {profile.alamat_singkat}
        </div>
      )}
      {profile.telepon && (
        <div className="text-[11px] leading-snug text-slate-900">Telp. {profile.telepon}</div>
      )}

      <div className="mt-2 border-t-2 border-slate-900" />
      <div className="py-1">
        <div className="text-[12.5px] font-semibold leading-tight text-slate-950">{title}</div>
        {kodeTransaksi && (
          <div className="mt-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-slate-800">
            {kodeTransaksi}
          </div>
        )}
      </div>
      <div className="mb-2 border-t-2 border-slate-900" />
    </div>
  );
}

function ReceiptDetailFooter({
  kasir,
  tanggal,
  showFooter,
  footerText,
}: {
  kasir: string;
  tanggal: string;
  showFooter: boolean;
  footerText?: string;
}) {
  return (
    <>
      <div className="mt-2.5 flex items-start justify-between text-[11.5px]">
        <div className="min-w-[116px] pl-1">
          <div className="pl-3">Petugas</div>
          <div className="h-11" />
          <div className="font-semibold">{kasir}</div>
        </div>
      </div>

      <div className="mt-1.5 text-right text-[11.5px] text-slate-900">
        {formatTanggalPanjang(tanggal)}
      </div>

      {showFooter && footerText && (
        <div className="mt-2 border-t border-dashed border-slate-400 pt-1.5 text-center text-[9.5px] text-slate-600">
          {footerText}
        </div>
      )}
    </>
  );
}

/**
 * Layout Kwitansi Thermal 80mm dengan 3 varian:
 * 1. Detail SPP tunggal (1 item SPP) -> "Bukti Pembayaran SPP" (sesuai bayar_spp)
 * 2. Detail Non-SPP tunggal (1 item selain SPP) -> "Bukti Pembayaran" (sesuai bayar_lain)
 * 3. Gabungan / Harian (multi-item) -> Tabel 3 kolom Jenis | Ket. | Nominal + Total
 */
export function ThermalReceiptPaper({ receipt, profile }: ThermalPaperProps) {
  const logoSrc = resolveLogoUrl(profile.logo_url);
  const thermal = resolvePrintSettings(profile.print_settings).thermal;
  const contentWidthMm = Math.max(40, Math.min(thermal.content_width_mm, thermal.paper_width_mm));

  // Kelompokkan item SPP seperti cetak_kwitansi_hari.php (1. Juli, 2. Agustus, ... + T.A.)
  const sppItems = receipt.items.filter((i) => i.label.toUpperCase().startsWith('SPP '));
  const otherItems = receipt.items.filter((i) => !i.label.toUpperCase().startsWith('SPP '));
  const sppTotal = sppItems.reduce((sum, i) => sum + i.nominal, 0);

  const isSingleSpp = receipt.items.length === 1 && sppItems.length === 1;
  const isSingleOther = receipt.items.length === 1 && otherItems.length === 1;

  const paperStyle = {
    fontFamily: 'Arial, "Plus Jakarta Sans", sans-serif',
    fontSize: `${thermal.font_size_px}px`,
    width: `${contentWidthMm}mm`,
    maxWidth: `${contentWidthMm}mm`,
  };

  if (isSingleSpp) {
    const item = sppItems[0];
    const bulanLabel = item.label.replace(/^SPP\s+/i, '').trim() || '-';
    return (
      <div
        className="print-thermal-80 mx-auto bg-white px-3.5 py-4 text-slate-950"
        style={paperStyle}
      >
        <ReceiptHeader
          profile={profile}
          logoSrc={logoSrc}
          showLogo={thermal.show_logo}
          title="Bukti Pembayaran SPP"
          kodeTransaksi={receipt.kode_transaksi}
        />

        <table className="w-full text-[11.5px] leading-snug text-slate-950">
          <tbody>
            <tr>
              <td className="w-[62px] py-0.5 align-top font-semibold">NIS</td>
              <td className="w-[10px] py-0.5 align-top font-bold">:</td>
              <td className="py-0.5 align-top font-semibold tabular-nums">{receipt.nis}</td>
            </tr>
            <tr>
              <td className="py-0.5 align-top font-semibold">Nama</td>
              <td className="py-0.5 align-top font-bold">:</td>
              <td className="py-0.5 align-top font-semibold uppercase">{receipt.nama_siswa}</td>
            </tr>
            <tr>
              <td className="py-0.5 align-top font-semibold">Kelas</td>
              <td className="py-0.5 align-top font-bold">:</td>
              <td className="py-0.5 align-top font-semibold">
                {formatSppKelasLabel(receipt.jenjang, receipt.kelas, receipt.semester)}
              </td>
            </tr>
          </tbody>
        </table>

        <div className="my-2 border-t border-dashed border-slate-800" />

        <div className="flex items-start justify-between gap-2 text-[11.5px] leading-snug text-slate-950">
          <table className="border-collapse">
            <tbody>
              <tr>
                <td className="w-[62px] py-0.5 align-top">Bulan</td>
                <td className="w-[10px] py-0.5 align-top font-bold">:</td>
                <td className="py-0.5 align-top">{bulanLabel}</td>
              </tr>
              <tr>
                <td className="py-0.5 align-top">TA.</td>
                <td className="py-0.5 align-top font-bold">:</td>
                <td className="py-0.5 align-top tabular-nums whitespace-nowrap">
                  {formatTahunAjaranSpaced(receipt.tahun_ajaran)}
                </td>
              </tr>
            </tbody>
          </table>

          <div className="shrink-0 text-right">
            <div className="py-0.5 text-center">Nominal</div>
            <div className="py-0.5 font-bold tabular-nums whitespace-nowrap">
              {formatRupiahDesimalCompact(item.nominal)}
            </div>
          </div>
        </div>

        <div className="my-2 border-t border-dashed border-slate-800" />

        <ReceiptDetailFooter
          kasir={receipt.kasir}
          tanggal={receipt.tanggal}
          showFooter={thermal.show_footer}
          footerText={profile.footer_kwitansi}
        />
      </div>
    );
  }

  if (isSingleOther) {
    const item = otherItems[0];
    return (
      <div
        className="print-thermal-80 mx-auto bg-white px-3.5 py-4 text-slate-950"
        style={paperStyle}
      >
        <ReceiptHeader
          profile={profile}
          logoSrc={logoSrc}
          showLogo={thermal.show_logo}
          title="Bukti Pembayaran"
          kodeTransaksi={receipt.kode_transaksi}
        />

        <table className="w-full text-[11.5px] leading-snug text-slate-950">
          <tbody>
            <tr>
              <td className="w-[68px] py-0.5 align-top font-semibold">NIS</td>
              <td className="w-[10px] py-0.5 align-top font-bold">:</td>
              <td className="py-0.5 align-top">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold tabular-nums">{receipt.nis}</span>
                  {receipt.kelas && receipt.kelas !== '-' && (
                    <span className="shrink-0 font-bold whitespace-nowrap">
                      ( {receipt.kelas} )
                    </span>
                  )}
                </div>
              </td>
            </tr>
            <tr>
              <td className="py-0.5 align-top font-semibold">Nama</td>
              <td className="py-0.5 align-top font-bold">:</td>
              <td className="py-0.5 align-top font-semibold uppercase">{receipt.nama_siswa}</td>
            </tr>
          </tbody>
        </table>

        <div className="my-2 border-t border-dashed border-slate-800" />

        <table className="w-full text-[11.5px] leading-snug text-slate-950">
          <tbody>
            <tr>
              <td className="w-[68px] py-0.5 align-top whitespace-nowrap">Jenis Bayar</td>
              <td className="w-[10px] py-0.5 align-top font-bold">:</td>
              <td className="py-0.5 align-top">{item.label}</td>
            </tr>
            <tr>
              <td className="py-0.5 align-top">Ket.</td>
              <td className="py-0.5 align-top font-bold">:</td>
              <td className="py-0.5 align-top">{item.keterangan || '-'}</td>
            </tr>
            <tr>
              <td className="py-0.5 align-top">Nominal</td>
              <td className="py-0.5 align-top font-bold">:</td>
              <td className="py-0.5 align-top font-bold tabular-nums whitespace-nowrap">
                {formatRupiahDesimal(item.nominal)}
              </td>
            </tr>
          </tbody>
        </table>

        <div className="my-2 border-t border-dashed border-slate-800" />

        <ReceiptDetailFooter
          kasir={receipt.kasir}
          tanggal={receipt.tanggal}
          showFooter={thermal.show_footer}
          footerText={profile.footer_kwitansi}
        />
      </div>
    );
  }

  return (
    <div
      className="print-thermal-80 mx-auto bg-white px-3.5 py-4 text-slate-950"
      style={paperStyle}
    >
      <ReceiptHeader
        profile={profile}
        logoSrc={logoSrc}
        showLogo={thermal.show_logo}
        title="Bukti Pembayaran"
        kodeTransaksi={receipt.kode_transaksi}
      />

      {/* Identitas Siswa */}
      <table className="w-full text-[11.5px] leading-snug text-slate-900">
        <tbody>
          <tr>
            <td className="w-[50px] align-top py-0.5 font-semibold">NIS</td>
            <td className="w-[10px] align-top py-0.5 font-bold">:</td>
            <td className="align-top py-0.5 font-mono font-semibold tabular-nums">{receipt.nis}</td>
          </tr>
          <tr>
            <td className="align-top py-0.5 font-semibold">Nama</td>
            <td className="align-top py-0.5 font-bold">:</td>
            <td className="align-top py-0.5 font-semibold uppercase">{receipt.nama_siswa}</td>
          </tr>
          <tr>
            <td className="align-top py-0.5 font-semibold">Kelas</td>
            <td className="align-top py-0.5 font-bold">:</td>
            <td className="align-top py-0.5">
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold">{receipt.jenjang}</span>
                <span className="shrink-0 text-right font-bold whitespace-nowrap">
                  {receipt.semester ? `${receipt.semester} ` : ''}({receipt.kelas})
                </span>
              </div>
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
