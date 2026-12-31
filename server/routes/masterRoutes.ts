import { Router } from 'express';
import { z } from 'zod';
import { normalizeKodeSekolah } from '../../src/lib/siswaStatus';
import { DEFAULT_PRINT_SETTINGS } from '../../src/types';
import {
  buildKelasId,
  enqueueSync,
  getDb,
  saveDb,
  writeAudit,
} from '../db';
import { requireAuth, requireRoles } from '../http/auth';

const router = Router();

const MASTER_TYPES = ['jenjang', 'kelas', 'tahun_ajaran', 'jenis_bayar', 'jenis_masuk', 'jenis_keluar'] as const;
type MasterType = (typeof MASTER_TYPES)[number];

const profileSchema = z.object({
  app_name: z.string().trim().min(2).max(50).optional(),
  kode_sekolah: z.string().trim().max(12).regex(/^[a-zA-Z0-9]*$/).optional(),
  nama_sekolah: z.string().min(2).max(100),
  alamat_singkat: z.string().max(160),
  telepon: z.string().max(40),
  header_kop: z.string().max(120),
  footer_kwitansi: z.string().max(160),
  logo_url: z.string().max(750000).optional(),
});

const printSettingsSchema = z.object({
  thermal: z.object({
    paper_width_mm: z.number().min(48).max(110),
    content_width_mm: z.number().min(40).max(106),
    margin_top_mm: z.number().min(0).max(30),
    margin_right_mm: z.number().min(0).max(30),
    margin_bottom_mm: z.number().min(0).max(30),
    margin_left_mm: z.number().min(0).max(30),
    font_size_px: z.number().min(8).max(18),
    show_logo: z.boolean(),
    show_footer: z.boolean(),
  }),
  a4: z.object({
    paper_size: z.enum(['A4', 'F4', 'Letter']),
    orientation: z.enum(['portrait', 'landscape']),
    margin_top_mm: z.number().min(0).max(50),
    margin_right_mm: z.number().min(0).max(50),
    margin_bottom_mm: z.number().min(0).max(50),
    margin_left_mm: z.number().min(0).max(50),
    font_size_px: z.number().min(8).max(16),
    show_logo: z.boolean(),
    show_kop: z.boolean(),
  }),
});

const simpleMasterSchema = z.object({
  id: z.string().min(1).max(12).regex(/^[a-zA-Z0-9_-]+$/),
  nama: z.string().min(1).max(80),
  nominal_default: z.number().int().min(0).optional(),
  ket: z.string().max(120).optional(),
  is_spp: z.boolean().optional(),
});

function isSafeLogoUrl(url?: string): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/webp;base64,')
  );
}

router.get('/api/master', requireAuth, (_req, res) => {
  const db = getDb();
  res.json({
    profile: db.school_profile,
    jenjang: db.jenjang,
    kelas: [...(db.kelas || [])].sort((a, b) => a.nama.localeCompare(b.nama)),
    tahun_ajaran: db.tahun_ajaran,
    bulan_akademik: db.bulan_akademik,
    jenis_bayar: db.jenis_bayar,
    jenis_masuk: db.jenis_masuk,
    jenis_keluar: db.jenis_keluar,
  });
});

router.put('/api/master/profile', requireAuth, requireRoles('superadmin'), (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data profil sekolah tidak valid (nama aplikasi 2–50 karakter, logo maks. ~500KB).' });
    return;
  }
  if (!isSafeLogoUrl(parsed.data.logo_url)) {
    res.status(400).json({ error: 'Format logo harus berupa PNG, JPG, atau WebP.' });
    return;
  }
  const db = getDb();
  db.school_profile = {
    ...db.school_profile,
    ...parsed.data,
    app_name: parsed.data.app_name?.trim() || db.school_profile.app_name || 'KasSekolah',
    kode_sekolah:
      parsed.data.kode_sekolah !== undefined
        ? normalizeKodeSekolah(parsed.data.kode_sekolah)
        : normalizeKodeSekolah(db.school_profile.kode_sekolah),
    logo_url: parsed.data.logo_url !== undefined ? parsed.data.logo_url.trim() : db.school_profile.logo_url,
    updated_at: new Date().toISOString(),
  };
  enqueueSync('school_profile', '1', 'upsert', db.school_profile as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'UPDATE', 'profil', 'Memperbarui nama aplikasi, profil, logo, & kop kwitansi sekolah.');
  saveDb();
  res.json(db.school_profile);
});

router.put('/api/master/print-settings', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const parsed = printSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pengaturan cetak tidak valid. Periksa batas ukuran kertas, margin, dan font.' });
    return;
  }
  const db = getDb();
  const nextSettings = {
    thermal: {
      ...DEFAULT_PRINT_SETTINGS.thermal,
      ...parsed.data.thermal,
      content_width_mm: Math.min(parsed.data.thermal.content_width_mm, parsed.data.thermal.paper_width_mm),
    },
    a4: {
      ...DEFAULT_PRINT_SETTINGS.a4,
      ...parsed.data.a4,
    },
  };
  db.school_profile.print_settings = nextSettings;
  db.school_profile.updated_at = new Date().toISOString();
  enqueueSync('school_profile', '1', 'upsert', db.school_profile as unknown as Record<string, unknown>);
  writeAudit(
    req.auth!,
    'UPDATE',
    'pengaturan_cetak',
    `Memperbarui pengaturan cetak Thermal (${nextSettings.thermal.paper_width_mm}mm) & ${nextSettings.a4.paper_size} (${nextSettings.a4.orientation}).`
  );
  saveDb();
  res.json(nextSettings);
});

router.post('/api/master/:type', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const type = req.params.type;
  const db = getDb();

  if (type === 'jenjang') {
    const parsed = z
      .object({
        id: z.string().min(2).max(10),
        nama: z.string().min(1).max(60),
        kode_sekolah: z.string().trim().max(12).regex(/^[a-zA-Z0-9]*$/).optional(),
        is_active: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Data jenjang tidak valid.' });
    const id = parsed.data.id.trim().toUpperCase();
    const idx = db.jenjang.findIndex((j) => j.id === id);
    const existingActive = idx >= 0 ? db.jenjang[idx].is_active !== false : true;
    const existingKode = idx >= 0 ? normalizeKodeSekolah(db.jenjang[idx].kode_sekolah) : '0000';
    const rec = {
      id,
      nama: parsed.data.nama.trim(),
      kode_sekolah:
        parsed.data.kode_sekolah !== undefined
          ? normalizeKodeSekolah(parsed.data.kode_sekolah)
          : existingKode,
      is_active: parsed.data.is_active !== undefined ? parsed.data.is_active : existingActive,
    };
    if (idx >= 0) db.jenjang[idx] = rec;
    else db.jenjang.push(rec);
    enqueueSync('jenjang', rec.id, 'upsert', rec);
    writeAudit(
      req.auth!,
      idx >= 0 ? 'UPDATE' : 'CREATE',
      'jenjang',
      `${rec.id} - ${rec.nama} (Kode Sekolah: ${rec.kode_sekolah}, ${rec.is_active ? 'Aktif' : 'Nonaktif'})`
    );
    saveDb();
    return void res.json(rec);
  }

  if (type === 'kelas') {
    const parsed = z
      .object({
        id: z.string().max(30).optional(),
        nama: z.string().trim().min(1).max(40),
        id_jenjang: z.string().max(12).optional(),
        is_active: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Data kelas tidak valid.' });
    if (!Array.isArray(db.kelas)) db.kelas = [];
    const namaClean = parsed.data.nama.trim();
    const rawId = parsed.data.id?.trim().toUpperCase() || '';
    const existingById = rawId ? db.kelas.find((k) => k.id === rawId) : undefined;
    const dupByName = db.kelas.find(
      (k) => k.nama.trim().toLowerCase() === namaClean.toLowerCase() && k.id !== (existingById?.id || '')
    );
    if (dupByName) {
      return void res.status(409).json({ error: `Nama kelas "${namaClean}" sudah ada.` });
    }
    let id = existingById?.id || rawId || buildKelasId(namaClean);
    if (!existingById && db.kelas.some((k) => k.id === id)) {
      let seq = 2;
      const base = id.slice(0, 16);
      while (db.kelas.some((k) => k.id === `${base}-${seq}`)) seq++;
      id = `${base}-${seq}`;
    }
    const rec = {
      id,
      nama: namaClean,
      id_jenjang: parsed.data.id_jenjang?.trim().toUpperCase() || '',
      is_active: parsed.data.is_active !== undefined ? parsed.data.is_active : existingById ? existingById.is_active !== false : true,
    };
    const idx = db.kelas.findIndex((k) => k.id === rec.id);
    if (idx >= 0) db.kelas[idx] = rec;
    else db.kelas.push(rec);
    enqueueSync('kelas', rec.id, 'upsert', rec as unknown as Record<string, unknown>);
    writeAudit(
      req.auth!,
      idx >= 0 ? 'UPDATE' : 'CREATE',
      'kelas',
      `${rec.id} - ${rec.nama}${rec.id_jenjang ? ` (${rec.id_jenjang})` : ''}`
    );
    saveDb();
    return void res.json(rec);
  }

  if (type === 'tahun_ajaran') {
    const parsed = z
      .object({ id: z.string().min(3).max(12), label: z.string().min(4).max(30), is_active: z.boolean().optional() })
      .safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Data tahun ajaran tidak valid.' });
    const hasAnyActive = db.tahun_ajaran.some((t) => t.is_active && t.id !== parsed.data.id.trim().toUpperCase());
    const rec = {
      id: parsed.data.id.trim().toUpperCase(),
      label: parsed.data.label.trim(),
      is_active: parsed.data.is_active !== undefined ? Boolean(parsed.data.is_active) : !hasAnyActive,
    };
    if (!rec.is_active && !hasAnyActive) {
      rec.is_active = true;
    }
    if (rec.is_active) {
      db.tahun_ajaran.forEach((t) => {
        if (t.id !== rec.id) {
          t.is_active = false;
          enqueueSync('tahun_ajaran', t.id, 'upsert', t as unknown as Record<string, unknown>);
        }
      });
    }
    const idx = db.tahun_ajaran.findIndex((t) => t.id === rec.id);
    if (idx >= 0) db.tahun_ajaran[idx] = rec;
    else db.tahun_ajaran.push(rec);
    enqueueSync('tahun_ajaran', rec.id, 'upsert', rec);
    writeAudit(req.auth!, idx >= 0 ? 'UPDATE' : 'CREATE', 'tahun_ajaran', `${rec.id} - ${rec.label}${rec.is_active ? ' (Aktif)' : ''}`);
    saveDb();
    return void res.json(rec);
  }

  if (type === 'jenis_bayar' || type === 'jenis_masuk' || type === 'jenis_keluar') {
    const parsed = simpleMasterSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Data master keuangan tidak valid.' });
    const normalizedId =
      type === 'jenis_bayar' && parsed.data.id.toUpperCase() === 'SP'
        ? 'SPP'
        : parsed.data.id.trim().toUpperCase();
    const rec = {
      id: normalizedId,
      nama: parsed.data.nama.trim(),
      nominal_default: parsed.data.nominal_default ?? 0,
      ket: parsed.data.ket?.trim() || '',
      ...(type === 'jenis_bayar' ? { is_spp: normalizedId === 'SPP' || Boolean(parsed.data.is_spp) } : {}),
    };
    const arr = db[type] as Array<{ id: string; nama: string; nominal_default: number; ket: string }>;
    const idx = arr.findIndex((x) => x.id === rec.id);
    if (idx >= 0) arr[idx] = rec;
    else arr.push(rec);
    enqueueSync(type, rec.id, 'upsert', rec as unknown as Record<string, unknown>);
    writeAudit(req.auth!, idx >= 0 ? 'UPDATE' : 'CREATE', type, `${rec.id} - ${rec.nama}`);
    saveDb();
    return void res.json(rec);
  }

  res.status(404).json({ error: 'Jenis master tidak dikenali.' });
});

router.patch('/api/master/jenjang/:id/toggle', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = db.jenjang.find((j) => j.id === id);
  if (!target) {
    res.status(404).json({ error: 'Jenjang tidak ditemukan.' });
    return;
  }
  const parsed = z.object({ is_active: z.boolean().optional() }).safeParse(req.body || {});
  const nextState = parsed.success && parsed.data.is_active !== undefined
    ? parsed.data.is_active
    : target.is_active === false;
  target.is_active = nextState;
  enqueueSync('jenjang', target.id, 'upsert', target as unknown as Record<string, unknown>);
  writeAudit(
    req.auth!,
    'TOGGLE_STATUS',
    'jenjang',
    `Mengubah status jenjang ${target.id} (${target.nama}) menjadi ${nextState ? 'Aktif' : 'Nonaktif'}.`
  );
  saveDb();
  res.json(target);
});

router.patch('/api/master/kelas/:id/toggle', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = (db.kelas || []).find((k) => k.id.toUpperCase() === id);
  if (!target) {
    res.status(404).json({ error: 'Kelas tidak ditemukan.' });
    return;
  }
  const parsed = z.object({ is_active: z.boolean().optional() }).safeParse(req.body || {});
  const nextState =
    parsed.success && parsed.data.is_active !== undefined
      ? parsed.data.is_active
      : target.is_active === false;
  target.is_active = nextState;
  enqueueSync('kelas', target.id, 'upsert', target as unknown as Record<string, unknown>);
  writeAudit(
    req.auth!,
    'TOGGLE_STATUS',
    'kelas',
    `Mengubah status kelas ${target.nama} menjadi ${nextState ? 'Aktif' : 'Nonaktif'}.`
  );
  saveDb();
  res.json(target);
});

router.patch('/api/master/tahun_ajaran/:id/activate', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = db.tahun_ajaran.find((t) => t.id.toUpperCase() === id);
  if (!target) {
    res.status(404).json({ error: 'Tahun ajaran tidak ditemukan.' });
    return;
  }
  db.tahun_ajaran.forEach((t) => {
    const nextActive = t.id === target.id;
    if (t.is_active !== nextActive) {
      t.is_active = nextActive;
      enqueueSync('tahun_ajaran', t.id, 'upsert', t as unknown as Record<string, unknown>);
    }
  });
  writeAudit(
    req.auth!,
    'ACTIVATE_TA',
    'tahun_ajaran',
    `Menjadikan ${target.id} (${target.label}) sebagai Tahun Ajaran Aktif (default transaksi).`
  );
  saveDb();
  res.json(target);
});

router.delete('/api/master/:type/:id', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const { type, id } = req.params;
  const db = getDb();
  if (type === 'jenis_bayar' && id === 'SPP') {
    res.status(400).json({ error: 'Kode SPP adalah pos utama dan tidak boleh dihapus.' });
    return;
  }
  if (type === 'tahun_ajaran') {
    const target = db.tahun_ajaran.find((t) => t.id === id);
    if (target?.is_active) {
      res.status(400).json({ error: 'Tahun ajaran aktif tidak boleh dihapus. Aktifkan tahun ajaran lain terlebih dahulu.' });
      return;
    }
  }
  if (!MASTER_TYPES.includes(type as MasterType)) {
    res.status(404).json({ error: 'Jenis master tidak dikenali.' });
    return;
  }
  const key = type as MasterType;
  const arr = db[key] as Array<{ id: string }>;
  const idx = arr.findIndex((x) => x.id === id);
  if (idx < 0) {
    res.status(404).json({ error: 'Data tidak ditemukan.' });
    return;
  }
  arr.splice(idx, 1);
  enqueueSync(key, id, 'delete', { id });
  writeAudit(req.auth!, 'DELETE', type, `Menghapus kode ${id}`);
  saveDb();
  res.json({ ok: true });
});

router.post('/api/master/:type/batch-delete', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const type = req.params.type;
  if (!MASTER_TYPES.includes(type as MasterType)) {
    res.status(404).json({ error: 'Jenis master tidak dikenali.' });
    return;
  }
  const parsed = z.object({ ids: z.array(z.string().min(1)).min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilih minimal 1 data master untuk dihapus.' });
    return;
  }
  const db = getDb();
  const key = type as MasterType;
  const arr = db[key] as Array<{ id: string; is_active?: boolean }>;
  const targetSet = new Set(parsed.data.ids.map((x) => x.trim()));
  let deleted = 0;
  let skipped = 0;
  const kept: typeof arr = [];

  for (const item of arr) {
    if (!targetSet.has(item.id)) {
      kept.push(item);
      continue;
    }
    if ((type === 'jenis_bayar' && item.id === 'SPP') || (type === 'tahun_ajaran' && item.is_active)) {
      kept.push(item);
      skipped++;
      continue;
    }
    enqueueSync(key, item.id, 'delete', { id: item.id });
    deleted++;
  }

  if (deleted > 0) {
    (db[key] as unknown) = kept;
    writeAudit(
      req.auth!,
      'BATCH_DELETE',
      type,
      `Menghapus ${deleted} data master${skipped > 0 ? ` (${skipped} dilewati karena dilindungi)` : ''}.`
    );
    saveDb();
  }
  res.json({ ok: true, deleted, skipped });
});

router.post('/api/master/:type/batch-toggle', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const type = req.params.type;
  if (type !== 'jenjang' && type !== 'kelas') {
    res.status(400).json({ error: 'Status aktif massal hanya tersedia untuk Jenjang dan Kelas.' });
    return;
  }
  const parsed = z
    .object({
      ids: z.array(z.string().min(1)).min(1),
      is_active: z.boolean(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parameter batch toggle tidak valid.' });
    return;
  }
  const db = getDb();
  const targetSet = new Set(parsed.data.ids.map((x) => x.trim().toUpperCase()));
  const list = type === 'jenjang' ? db.jenjang : db.kelas || [];
  let updated = 0;
  for (const item of list) {
    if (!targetSet.has(item.id.toUpperCase())) continue;
    item.is_active = parsed.data.is_active;
    enqueueSync(type, item.id, 'upsert', item as unknown as Record<string, unknown>);
    updated++;
  }
  if (updated > 0) {
    writeAudit(
      req.auth!,
      'BATCH_TOGGLE',
      type,
      `Mengubah status ${updated} ${type} menjadi ${parsed.data.is_active ? 'Aktif' : 'Nonaktif'}.`
    );
    saveDb();
  }
  res.json({ ok: true, updated });
});

export default router;
