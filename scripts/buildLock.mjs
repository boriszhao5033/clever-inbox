import { closeSync, existsSync, openSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";

const LOCK_PATH = join(process.cwd(), ".build.lock");
const STALE_AFTER_MS = 15 * 60 * 1000;
const waitCell = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(waitCell, 0, 0, ms);
}

function clearStaleLock() {
  try {
    if (existsSync(LOCK_PATH) && Date.now() - statSync(LOCK_PATH).mtimeMs > STALE_AFTER_MS) {
      unlinkSync(LOCK_PATH);
    }
  } catch {
    /* a concurrent process owns the lock; keep waiting */
  }
}

export function withBuildLock(task, options = {}) {
  const timeoutMs = options.timeoutMs ?? 600_000;
  const startedAt = Date.now();
  let handle = null;
  while (handle === null) {
    try {
      handle = openSync(LOCK_PATH, "wx");
    } catch (error) {
      if (error && error.code === "EEXIST") {
        if (Date.now() - startedAt > timeoutMs) {
          throw new Error(`build lock at ${LOCK_PATH} was not released within ${timeoutMs}ms`);
        }
        clearStaleLock();
        sleepSync(200);
      } else {
        throw error;
      }
    }
  }
  try {
    writeSync(handle, String(process.pid));
    return task();
  } finally {
    try {
      closeSync(handle);
    } catch {
      /* handle already closed */
    }
    try {
      unlinkSync(LOCK_PATH);
    } catch {
      /* lock already removed */
    }
  }
}