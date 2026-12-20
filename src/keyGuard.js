// -----------------------------------------------------------------------------
// The refused API key: never sent again by itself, a new key always tried.
//
// data.gov.sg answers without a key, so a refused key (401 or 403 with it on
// both primary routes, never accepted by any route: see refresher.js) is
// dropped and the integration goes on WITHOUT a key at the lower rate limit;
// the status says so. After a restart the first config is judged by the
// fingerprints below, never taken for a new key. The refusal is lifted by another
// key in the config, or by the "Test" button (which allows one more try).
//
// What is kept: in memory, the refused value itself (a new key is tried even
// when its fingerprints coincide); in /data, two 8-bit HMAC fingerprints
// under two labels and a random salt (1 chance in 65 536 that another key
// passes for the refused one after a restart, and nothing that helps guess
// the key: 16 bits of a salted HMAC).
// -----------------------------------------------------------------------------

import { createHmac, randomBytes } from 'node:crypto';

export const newSalt = () => randomBytes(16).toString('hex');

/** An 8-bit fingerprint of a key under a label. */
export function fingerprint(salt, label, key) {
  return createHmac('sha256', salt).update(`${label}\n${key}`).digest()[0];
}

export class KeyGuard {
  /**
   * @param {{ salt?: string, refused?: { a: number, b: number } | null }} saved
   */
  constructor({ salt, refused } = {}) {
    this.salt = typeof salt === 'string' && /^[0-9a-f]{32}$/.test(salt) ? salt : newSalt();
    this.saved =
      refused &&
      Number.isInteger(refused.a) &&
      Number.isInteger(refused.b) &&
      refused.a >= 0 &&
      refused.a < 256 &&
      refused.b >= 0 &&
      refused.b < 256
        ? { a: refused.a, b: refused.b }
        : null;
    // The refused value, in memory only (never written anywhere).
    this.refusedValue = undefined;
  }

  /** Is this key the refused one? */
  isRefused(key) {
    if (!key) {
      return false;
    }
    if (this.refusedValue !== undefined) {
      // In this process the value itself decides: a new key is always tried.
      return key === this.refusedValue;
    }
    return (
      this.saved !== null &&
      fingerprint(this.salt, 'a', key) === this.saved.a &&
      fingerprint(this.salt, 'b', key) === this.saved.b
    );
  }

  /** 401/403 on a call that carried `key`. */
  refuse(key) {
    this.refusedValue = key;
    this.saved = { a: fingerprint(this.salt, 'a', key), b: fingerprint(this.salt, 'b', key) };
  }

  /** The key in the config changed, or the button asks for one more try. */
  clear() {
    this.refusedValue = undefined;
    this.saved = null;
  }

  /** The key worked: whatever was refused before is not this key. */
  accepted(key) {
    if (this.isRefused(key)) {
      this.clear();
    }
  }

  toJSON() {
    return { salt: this.salt, refused: this.saved };
  }
}
