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

function formatKelasLabel(jenjang: string, kelas: string, semester?: string): string {
  const cleanJenjang = (jenjang || '').trim();
  const cleanKelas = (kelas || '').trim();
  const semShort =
    semester === 'Ganjil' ? 'Sem.1' : semester === 'Genap' ? 'Sem.2' : (semester || '').trim();

  const parts = [
    cleanJenjang && cleanJenjang !== '-' ? cleanJenjang : '',
    cleanKelas && cleanKelas !== '-' ? cleanKelas : '',
    semShort,
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(' - ') : '-';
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

  const ACADEMIC_MONTH_ORDER: Record<string, number> = {
    juli: 1,
    agustus: 2,
    september: 3,
    oktober: 4,
    november: 5,
    desember: 6,
    januari: 7,
    februari: 8,
    maret: 9,
    april: 10,
    mei: 11,
    juni: 12,
  };
  const sppItems = receipt.items
    .filter((i) => i.label.toUpperCase().startsWith('SPP '))
    .slice()
    .sort((a, b) => {
      const aMonth = a.label.replace(/^SPP\s+/i, '').trim().toLowerCase();
      const bMonth = b.label.replace(/^SPP\s+/i, '').trim().toLowerCase();
      const aOrd = ACADEMIC_MONTH_ORDER[aMonth] ?? 999;
      const bOrd = ACADEMIC_MONTH_ORDER[bMonth] ?? 999;
      if (aOrd !== bOrd) return aOrd - bOrd;
      const aIsPartial = /bayar sebagian|sebagian|cicil/i.test(a.keterangan || '');
      const bIsPartial = /bayar sebagian|sebagian|cicil/i.test(b.keterangan || '');
      if (aIsPartial !== bIsPartial) return aIsPartial ? -1 : 1;
      return 0;
    });
  const otherItems = receipt.items.filter((i) => !i.label.toUpperCase().startsWith('SPP '));
  const sppTotal = sppItems.reduce((sum, i) => sum + i.nominal, 0);

  const otherTotal = otherItems.reduce((sum, i) => sum + i.nominal, 0);
  const hasBothGroups = sppItems.length > 0 && otherItems.length > 0;

  const getShortSppTag = (item: ReceiptData['items'][number]): string => {
    const ket = (item.keterangan || '').trim();
    if (!ket) return '';
    if (/bayar sebagian|sebagian|cicil/i.test(ket)) return 'Bayar Sebagian';
    if (/pelunasan/i.test(ket)) return 'Pelunasan';
    return '';
  };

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
    const shortTag = getShortSppTag(item);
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
                {formatKelasLabel(receipt.jenjang, receipt.kelas, receipt.semester)}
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
              {shortTag && (
                <tr>
                  <td className="py-0.5 align-top">Ket.</td>
                  <td className="py-0.5 align-top font-bold">:</td>
                  <td className="py-0.5 align-top font-semibold whitespace-nowrap">
                    {shortTag}
                  </td>
                </tr>
              )}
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
                {formatKelasLabel(receipt.jenjang, receipt.kelas)}
              </td>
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
              {formatKelasLabel(receipt.jenjang, receipt.kelas)}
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
          {sppItems.map((item, idx) => {
            const bulanText = item.label.replace(/^SPP\s+/i, '').trim();
            const shortTag = getShortSppTag(item);
            const isLastSpp = idx === sppItems.length - 1;
            return (
              <tr
                key={`spp-${idx}`}
                className={isLastSpp ? 'border-b border-dashed border-slate-500' : undefined}
              >
                <td className={`${idx === 0 ? 'pt-2' : 'pt-1.5'} ${isLastSpp ? 'pb-2' : 'pb-1.5'} pr-1 align-top font-semibold`}>
                  {idx === 0 ? 'SPP' : ''}
                </td>
                <td className={`${idx === 0 ? 'pt-2' : 'pt-1.5'} ${isLastSpp ? 'pb-2' : 'pb-1.5'} pr-1 align-top`}>
                  <div>
                    {idx + 1}. {bulanText}
                  </div>
                  {shortTag && (
                    <div className="pl-3 pt-0.5 text-[10px] font-semibold">
                      {shortTag}
                    </div>
                  )}
                  {isLastSpp && !hasBothGroups && (
                    <div className="mt-1 text-[10px] text-slate-700">
                      T.A. {receipt.tahun_ajaran}
                    </div>
                  )}
                </td>
                <td className={`${idx === 0 ? 'pt-2' : 'pt-1.5'} ${isLastSpp ? 'pb-2' : 'pb-1.5'} text-right align-top font-mono text-[10.5px] tabular-nums whitespace-nowrap`}>
                  {formatRupiahDesimal(item.nominal)}
                </td>
              </tr>
            );
          })}

          {hasBothGroups && (
            <>
              <tr className="border-b border-slate-900 font-semibold">
                <td colSpan={2} className="py-1.5 pr-2 text-left text-[10.5px]">
                  <div>Subtotal SPP</div>
                  <div className="text-[10px] font-normal text-slate-700">T.A. {receipt.tahun_ajaran}</div>
                </td>
                <td className="py-1.5 text-right align-top font-mono text-[10.5px] tabular-nums whitespace-nowrap">
                  {formatRupiahDesimal(sppTotal)}
                </td>
              </tr>
              <tr aria-hidden="true">
                <td colSpan={3} className="h-3.5" />
              </tr>
            </>
          )}

          {otherItems.map((item, idx) => {
            const isLastOther = idx === otherItems.length - 1;
            return (
              <tr
                key={`other-${idx}`}
                className={
                  isLastOther && hasBothGroups
                    ? 'border-b border-dashed border-slate-500'
                    : isLastOther
                      ? 'border-b border-slate-900'
                      : undefined
                }
              >
                <td className={`${idx === 0 ? 'pt-2' : 'pt-1.5'} ${isLastOther ? 'pb-2' : 'pb-1.5'} pr-1 align-top font-semibold`}>
                  {item.label}
                </td>
                <td className={`${idx === 0 ? 'pt-2' : 'pt-1.5'} ${isLastOther ? 'pb-2' : 'pb-1.5'} pr-1 align-top`}>
                  {item.keterangan && <div>{item.keterangan}</div>}
                  {!hasBothGroups && isLastOther && (
                    <div className="mt-1 text-[10px] text-slate-700">T.A. {receipt.tahun_ajaran}</div>
                  )}
                </td>
                <td className={`${idx === 0 ? 'pt-2' : 'pt-1.5'} ${isLastOther ? 'pb-2' : 'pb-1.5'} text-right align-top font-mono text-[10.5px] tabular-nums whitespace-nowrap`}>
                  {formatRupiahDesimal(item.nominal)}
                </td>
              </tr>
            );
          })}

          {hasBothGroups && (
            <tr className="border-b border-slate-900 font-semibold">
              <td colSpan={2} className="py-1.5 pr-2 text-left text-[10.5px]">
                <div>Subtotal Pembayaran Lain</div>
                <div className="text-[10px] font-normal text-slate-700">T.A. {receipt.tahun_ajaran}</div>
              </td>
              <td className="py-1.5 text-right align-top font-mono text-[10.5px] tabular-nums whitespace-nowrap">
                {formatRupiahDesimal(otherTotal)}
              </td>
            </tr>
          )}

          <tr className="border-b border-slate-900 font-bold">
            <td colSpan={2} className="py-2 pr-2 text-right">
              Total
            </td>
            <td className="py-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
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
        <div
          data-ks-brand="true"
          className="ks-modal-header flex items-center justify-between px-5 py-3.5"
        >
          <div>
            <h3 className="ks-modal-header-title text-sm font-semibold">
              Pratinjau Kwitansi {thermal.paper_width_mm}mm
            </h3>
            <p className="ks-modal-header-subtitle text-xs tabular-nums">{receipt.kode_transaksi}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ks-modal-header-btn rounded-lg p-1.5"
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
            className="rounded-lg bg-slate-200 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors duration-200 ease-in-out hover:bg-slate-300 whitespace-nowrap shrink-0"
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
