import fs from 'fs';
import path from 'path';

const SMALL_RETRY_DELAYS_MS = [25, 50, 100, 150, 250];
const LARGE_RETRY_DELAYS_MS = [50, 150, 300, 600, 1000];
const LARGE_FILE_THRESHOLD = 20 * 1024 * 1024; // 20 MB
const sleepBuf = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  try {
    Atomics.wait(sleepBuf, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // fallback busy wait only if SharedArrayBuffer is unavailable
    }
  }
}

function isTransientFileError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  // Windows Defender / NTFS lock errors often surface as EPERM, EBUSY, EACCES, or UNKNOWN (-4094)
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES' || code === 'UNKNOWN';
}

function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup failure
  }
}

/**
 * Windows-safe atomic file writer for SQLite exports.
 * Uses a single Buffer reference to minimize memory spikes on large files,
 * retries on transient EPERM/EBUSY/EACCES/UNKNOWN locks (common with Windows
 * Defender on large SQLite files), and falls back to copy-in-place/direct write.
 */
export function writeFileAtomicSafe(targetPath: string, data: Uint8Array | Buffer): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const delays = buf.byteLength >= LARGE_FILE_THRESHOLD ? LARGE_RETRY_DELAYS_MS : SMALL_RETRY_DELAYS_MS;
  const tmpPath = `${targetPath}.${process.pid}.tmp`;

  try {
    fs.writeFileSync(tmpPath, buf);
  } catch (tmpErr) {
    safeUnlink(tmpPath);
    throw tmpErr;
  }

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (err) {
      lastErr = err;
      if (!isTransientFileError(err)) {
        safeUnlink(tmpPath);
        throw err;
      }
      if (attempt < delays.length) {
        sleepSync(delays[attempt]);
      }
    }
  }

  // Fallback 1: copy temp file over target in-place (works when rename is blocked by a handle)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.copyFileSync(tmpPath, targetPath);
      safeUnlink(tmpPath);
      return;
    } catch (copyErr) {
      lastErr = copyErr;
      if (!isTransientFileError(copyErr)) break;
      sleepSync(delays[attempt] ?? 200);
    }
  }

  // Fallback 2: direct overwrite with retry (avoids leaving stale .tmp behind)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(targetPath, buf);
      safeUnlink(tmpPath);
      return;
    } catch (directErr) {
      lastErr = directErr;
      if (!isTransientFileError(directErr)) break;
      sleepSync(delays[attempt] ?? 300);
    }
  }

  safeUnlink(tmpPath);
  const sizeMb = (buf.byteLength / (1024 * 1024)).toFixed(1);
  const baseMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  throw new Error(
    `Gagal menulis "${path.basename(targetPath)}" (${sizeMb} MB) karena file sedang dikunci oleh Windows/antivirus. ${baseMsg}`
  );
}
