import Swal from 'sweetalert2';

const Toast = Swal.mixin({
  toast: true,
  position: 'top-end',
  showConfirmButton: false,
  timer: 3200,
  timerProgressBar: true,
  customClass: {
    popup: 'ks-swal-toast',
  },
  didOpen: (toast) => {
    toast.addEventListener('mouseenter', Swal.stopTimer);
    toast.addEventListener('mouseleave', Swal.resumeTimer);
  },
});

export function notifySuccess(title: string, text?: string): void {
  void Toast.fire({
    icon: 'success',
    title,
    ...(text ? { text } : {}),
  });
}

export function notifyError(title: string, text?: string): void {
  void Swal.fire({
    icon: 'error',
    title,
    ...(text ? { text } : {}),
    confirmButtonText: 'Tutup',
    confirmButtonColor: '#1d4ed8',
    customClass: {
      popup: 'ks-swal-popup',
    },
  });
}

export function notifyWarning(title: string, text?: string): void {
  void Toast.fire({
    icon: 'warning',
    title,
    ...(text ? { text } : {}),
    timer: 4200,
  });
}

export function notifyInfo(title: string, text?: string): void {
  void Toast.fire({
    icon: 'info',
    title,
    ...(text ? { text } : {}),
  });
}

export async function confirmDialog(options: {
  title: string;
  text: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}): Promise<boolean> {
  const result = await Swal.fire({
    icon: options.danger ? 'warning' : 'question',
    title: options.title,
    text: options.text,
    showCancelButton: true,
    confirmButtonText: options.confirmText || (options.danger ? 'Ya, Hapus' : 'Ya, Lanjutkan'),
    cancelButtonText: options.cancelText || 'Batal',
    confirmButtonColor: options.danger ? '#e11d48' : '#0d9488',
    cancelButtonColor: '#64748b',
    reverseButtons: true,
    focusCancel: Boolean(options.danger),
    customClass: {
      popup: 'ks-swal-popup',
    },
  });
  return result.isConfirmed;
}

export async function promptVoidReasonDialog(options: {
  title: string;
  text: string;
  confirmText?: string;
}): Promise<string | null> {
  const result = await Swal.fire({
    icon: 'warning',
    title: options.title,
    text: options.text,
    input: 'textarea',
    inputLabel: 'Alasan pembatalan (wajib diisi, tercatat di Audit Log)',
    inputPlaceholder: 'Contoh: Salah nominal, salah pilih bulan SPP, salah siswa, atau dobel input...',
    inputAttributes: {
      maxlength: '200',
      rows: '3',
    },
    showCancelButton: true,
    confirmButtonText: options.confirmText || 'Ya, Batalkan',
    cancelButtonText: 'Batal',
    confirmButtonColor: '#e11d48',
    cancelButtonColor: '#64748b',
    reverseButtons: true,
    focusCancel: false,
    customClass: {
      popup: 'ks-swal-popup',
    },
    inputValidator: (value) => {
      const trimmed = (value || '').trim();
      if (trimmed.length < 3) {
        return 'Alasan pembatalan wajib diisi minimal 3 karakter.';
      }
      return null;
    },
  });
  if (!result.isConfirmed) return null;
  return String(result.value || '').trim();
}
