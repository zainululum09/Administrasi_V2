import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  consumeLegacyJsonQueue,
  getDefaultQueueDir,
  initMainDb,
  removeLegacyJsonDbFile,
} from './server/db';
import { closeAppDb } from './server/appDb';
import {
  closeSyncQueueDb,
  initSyncQueueDb,
  migrateLegacyJsonQueue,
} from './server/syncQueueDb';
import { restartSyncScheduler } from './server/syncWorker';
import authRoutes from './server/routes/authRoutes';
import masterRoutes from './server/routes/masterRoutes';
import usersAuditRoutes from './server/routes/usersAuditRoutes';
import siswaRoutes from './server/routes/siswaRoutes';
import kasPembayaranRoutes from './server/routes/kasPembayaranRoutes';
import laporanRoutes from './server/routes/laporanRoutes';
import syncRoutes from './server/routes/syncRoutes';
import maintenanceRoutes from './server/routes/maintenanceRoutes';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
const defaultJsonParser = express.json({ limit: '10mb' });
app.use((req, res, next) => {
  if (
    req.path === '/api/legacy/parse-dump' ||
    req.path === '/api/legacy/import-dump' ||
    req.path === '/api/legacy/upload-dump'
  ) {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});

// Security headers (iframe-safe)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// API Routers
app.use(authRoutes);
app.use(masterRoutes);
app.use(usersAuditRoutes);
app.use(siswaRoutes);
app.use(kasPembayaranRoutes);
app.use(laporanRoutes);
app.use(syncRoutes);
app.use(maintenanceRoutes);

function registerShutdownHandlers(): void {
  const shutdown = (signal: string) => {
    console.log(`[${new Date().toISOString()}] Menerima ${signal}, menutup database SQLite WAL dengan aman...`);
    try {
      closeSyncQueueDb();
      closeAppDb();
    } catch {
      // ignore close errors during exit
    }
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

async function startServer() {
  const mainDbInfo = await initMainDb();
  if (mainDbInfo.migratedFromJson) {
    console.log(`Migrated main database from kassekolah.db.json into SQLite (${mainDbInfo.dbPath})`);
  }

  const initialQueueDir = getDefaultQueueDir();
  await initSyncQueueDb(initialQueueDir);
  const legacyItems = consumeLegacyJsonQueue();
  if (legacyItems.length > 0) {
    const migrated = migrateLegacyJsonQueue(legacyItems);
    console.log(`Migrated ${migrated} sync queue items from JSON into SQLite (${initialQueueDir})`);
  }

  if (removeLegacyJsonDbFile()) {
    console.log('Removed legacy kassekolah.db.json (all data now stored in SQLite)');
  }

  restartSyncScheduler();
  registerShutdownHandlers();

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const distCandidates = [
      path.resolve(moduleDir, 'dist'),
      path.resolve(process.cwd(), 'dist'),
    ];
    const distDir = distCandidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) || distCandidates[0];
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[${new Date().toISOString()}] KasSekolah server listening on http://127.0.0.1:${PORT} (env=${process.env.NODE_ENV || 'development'}, main_db=${mainDbInfo.dbPath}, queue_dir=${initialQueueDir})`
    );
  });
}

void startServer();
