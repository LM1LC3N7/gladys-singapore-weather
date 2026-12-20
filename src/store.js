// -----------------------------------------------------------------------------
// /data: one JSON file, written atomically (a .tmp file, then a rename).
//
// What survives a restart: when each source was last asked and when it is
// due (a restart loop never asks faster), the last answer of each source (the
// weather is served at once after a restart, judged by its own data time),
// the 429 pause, the 5xx pauses, the two 8-bit fingerprints of a refused API
// key with their salt. Never the key itself.
//
// Reading is bounded (5 s, 1 MB) and one at a time. A file that cannot be
// READ (EACCES, EIO, EISDIR, a read that hangs) is not an empty file: nothing
// is written over it, and the app reads it again on its own timer. A file
// that reads but does not parse (truncated JSON, too large, another version)
// is a first start, and the next save replaces it.
// -----------------------------------------------------------------------------

import { promises as fsp } from 'node:fs';
import { dirname, join } from 'node:path';
import { STATE_FILE, STATE_MAX_BYTES, STATE_READ_TIMEOUT } from './constants.js';

export const LOAD = { OK: 'ok', MISSING: 'missing', CORRUPT: 'corrupt', UNREADABLE: 'unreadable' };

/**
 * @param {string} dir the data directory (/data in the container)
 * @param {{ fs?: object, timers?: object, logger?: object }} options `fs`: the
 *   promises API (readFile, writeFile, rename, mkdir, stat), injected by tests
 */
export function createFileStore(dir, { fs = fsp, timers = globalThis, logger } = {}) {
  const path = join(dir, STATE_FILE);
  let reading;
  let writing = Promise.resolve();
  let writable = false;
  let closed = false;
  const warned = new Set();
  const warnOnce = (kind, text) => {
    if (!warned.has(kind)) {
      warned.add(kind);
      logger?.warn?.(text);
    }
  };

  async function readOnce() {
    try {
      const info = await fs.stat(path);
      if (info.isDirectory?.()) {
        return { status: LOAD.UNREADABLE, code: 'EISDIR' };
      }
      if (info.size > STATE_MAX_BYTES) {
        return { status: LOAD.CORRUPT, code: 'TOO_LARGE' };
      }
      const text = await fs.readFile(path, 'utf8');
      if (Buffer.byteLength(text) > STATE_MAX_BYTES) {
        return { status: LOAD.CORRUPT, code: 'TOO_LARGE' };
      }
      try {
        return { status: LOAD.OK, value: JSON.parse(text) };
      } catch {
        return { status: LOAD.CORRUPT, code: 'JSON' };
      }
    } catch (err) {
      if (err?.code === 'ENOENT') {
        return { status: LOAD.MISSING };
      }
      return { status: LOAD.UNREADABLE, code: String(err?.code ?? 'ERROR').slice(0, 20) };
    }
  }

  return {
    path,
    get writable() {
      return writable;
    },

    /** Read the file (one read at a time, 5 s at most). */
    load() {
      if (reading) {
        return reading;
      }
      reading = new Promise((resolve) => {
        const timer = timers.setTimeout(
          () => resolve({ status: LOAD.UNREADABLE, code: 'TIMEOUT' }),
          STATE_READ_TIMEOUT,
        );
        readOnce().then((result) => {
          timers.clearTimeout(timer);
          resolve(result);
        });
      }).then((result) => {
        reading = undefined;
        if (result.status === LOAD.UNREADABLE) {
          warnOnce(
            `read-${result.code}`,
            `State file unreadable (${result.code}): kept as is, read again later`,
          );
        } else {
          if (result.status === LOAD.CORRUPT) {
            warnOnce('corrupt', `State file unusable (${result.code}): starting afresh`);
          }
          writable = true;
        }
        return result;
      });
      return reading;
    },

    /**
     * Write the state (writes are queued, never two at once). Resolves true
     * once written, false when not allowed (file not read yet) or failed.
     */
    save(value) {
      if (!writable || closed) {
        return Promise.resolve(false);
      }
      const text = JSON.stringify(value);
      const next = writing.then(async () => {
        try {
          await fs.mkdir(dirname(path), { recursive: true });
          const tmp = `${path}.tmp`;
          await fs.writeFile(tmp, text);
          await fs.rename(tmp, path);
          return true;
        } catch (err) {
          warnOnce(
            'write',
            `State file not writable (${String(err?.code ?? 'ERROR').slice(0, 20)}): kept in memory`,
          );
          return false;
        }
      });
      writing = next.catch(() => false);
      return next;
    },

    close() {
      closed = true;
    },
  };
}

/** A store in memory (tests). */
export function memoryStore(initial) {
  let value = initial;
  const saves = [];
  return {
    saves,
    writable: true,
    load: async () => (value === undefined ? { status: LOAD.MISSING } : { status: LOAD.OK, value }),
    save: async (next) => {
      value = JSON.parse(JSON.stringify(next));
      saves.push(value);
      return true;
    },
    get value() {
      return value;
    },
    close() {},
  };
}
