import fs from 'fs';
import path from 'path';

const RETRY_DELAYS_MS = [25, 50, 100, 150, 250];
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

function isTransientRenameError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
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
 * Retries rename on transient EPERM/EBUSY/EACCES locks (e.g., Windows Defender
 * or NTFS indexers) and falls back to copy-in-place if rename stays blocked.
 */
export function writeFileAtomicSafe(targetPath: string, data: Uint8Array | Buffer): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, Buffer.isBuffer(data) ? data : Buffer.from(data));

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (err) {
      lastErr = err;
      if (!isTransientRenameError(err)) {
        safeUnlink(tmpPath);
        throw err;
      }
      if (attempt < RETRY_DELAYS_MS.length) {
        sleepSync(RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  // Fallback for Windows handles that block atomic rename over an existing file
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.copyFileSync(tmpPath, targetPath);
      safeUnlink(tmpPath);
      return;
    } catch (copyErr) {
      lastErr = copyErr;
      if (!isTransientRenameError(copyErr)) break;
      sleepSync(RETRY_DELAYS_MS[attempt] ?? 100);
    }
  }

  // Last resort: direct overwrite (keeps tmp removed so no stale .tmp remains)
  try {
    fs.writeFileSync(targetPath, Buffer.isBuffer(data) ? data : Buffer.from(data));
    safeUnlink(tmpPath);
    return;
  } catch (directErr) {
    safeUnlink(tmpPath);
    throw directErr || lastErr;
  }
}
