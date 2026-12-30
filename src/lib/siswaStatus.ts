const ALUMNI_CLASS_REGEX = /(?:^|[^a-z])(lulus|alumni)(?:$|[^a-z])/i;
const FINAL_GRADE_REGEX = /^(?:kelas\s+)?(?:(?:6|9|12)(?=$|[^0-9])|(?:xii|ix|vi)(?=$|[^a-z]))/i;

export const EMPTY_KELAS_FILTER = '__EMPTY__';

export function isAlumniKelas(kelas: string | null | undefined): boolean {
  return ALUMNI_CLASS_REGEX.test(String(kelas || '').trim());
}

export function isFinalGradeKelas(kelas: string | null | undefined): boolean {
  const clean = String(kelas || '').trim();
  if (!clean || isAlumniKelas(clean)) return false;
  return FINAL_GRADE_REGEX.test(clean);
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

function cmpNatural(a: string, b: string): number {
  return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
}

export function sortKelasItems<T extends { id?: string; nama: string; id_jenjang?: string }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const aa = isAlumniKelas(a.nama);
    const ab = isAlumniKelas(b.nama);
    if (aa !== ab) return aa ? 1 : -1;
    const ja = String(a.id_jenjang || '').trim();
    const jb = String(b.id_jenjang || '').trim();
    if (ja && !jb) return -1;
    if (!ja && jb) return 1;
    if (ja !== jb) {
      const jCmp = cmpNatural(ja, jb);
      if (jCmp !== 0) return jCmp;
    }
    const nCmp = cmpNatural(a.nama || '', b.nama || '');
    if (nCmp !== 0) return nCmp;
    return cmpNatural(a.id || '', b.id || '');
  });
}

export function buildSortedActiveKelasNames(
  masterKelas: Array<{ nama: string; id_jenjang?: string; is_active?: boolean }>,
  extraStudents?: Array<{ kelas: string; id_jenjang?: string }>
): string[] {
  const inactiveNames = new Set(
    masterKelas
      .filter((k) => k.is_active === false)
      .map((k) => k.nama.trim())
      .filter(Boolean)
  );
  const activeNames = new Set(
    masterKelas
      .filter((k) => k.is_active !== false)
      .map((k) => k.nama.trim())
      .filter(Boolean)
  );

  const byName = new Map<string, string>();
  const register = (namaRaw: string, jenjangRaw?: string) => {
    const nama = String(namaRaw || '').trim();
    if (!nama) return;
    if (inactiveNames.has(nama) && !activeNames.has(nama)) return;
    const j = String(jenjangRaw || '').trim();
    const prev = byName.get(nama);
    if (prev === undefined) {
      byName.set(nama, j);
    } else if ((!prev && j) || (prev && j && cmpNatural(j, prev) < 0)) {
      byName.set(nama, j);
    }
  };

  for (const k of masterKelas) {
    if (k.is_active !== false) register(k.nama, k.id_jenjang);
  }
  if (extraStudents) {
    for (const s of extraStudents) {
      if (s.kelas && s.kelas.trim()) register(s.kelas, s.id_jenjang);
    }
  }

  return sortKelasItems(
    Array.from(byName.entries()).map(([nama, id_jenjang]) => ({ nama, id_jenjang }))
  ).map((x) => x.nama);
}

