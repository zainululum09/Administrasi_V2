const ALUMNI_CLASS_REGEX = /(?:^|[^a-z])(lulus|alumni)(?:$|[^a-z])/i;

export function isAlumniKelas(kelas: string | null | undefined): boolean {
  return ALUMNI_CLASS_REGEX.test(String(kelas || '').trim());
}

export function matchesSiswaQuery(
  siswa: { nis: string; nama: string; kelas: string },
  rawQuery: string
): boolean {
  const cleaned = String(rawQuery || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!cleaned) return true;

  const haystack = `${siswa.nis || ''} ${siswa.nama || ''} ${siswa.kelas || ''}`
    .toLowerCase()
    .replace(/\s+/g, ' ');

  const tokens = cleaned.split(' ');
  return tokens.every((tok) => haystack.includes(tok));
}
