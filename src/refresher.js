// -----------------------------------------------------------------------------
// The one loop that asks data.gov.sg: every source at its own rhythm, one
// call in flight, a gap between two calls, the pauses.
//
// Rhythm: a source is asked again when NEA should have published its next
// value (its update time + its period + 2 min), never sooner than 5 min after
// the previous call, restarts included (the call time is in /data before the
// call). When the expected update is late, it is asked again after `retry`.
//
// Failures:
//   - 429: the whole API pauses (60 s doubling up to 6 h, longer when
//     Retry-After asks), persisted;
//   - 5xx, other statuses, an answer that is not the weather service, a
//     network failure: that source only waits (doubling, 5 min to 6 h);
//   - 401/403 on a call that carried the API key: the key is set aside (see
//     keyGuard.js) only when both primary routes (temperature, two-hour
//     forecast) refused it and no route ever accepted it since it is in the
//     config. Otherwise only that route is "not read": asked again without
//     the key, its wait doubling from 5 min up to 1 h. Without a key, 401/403
//     is an ordinary failure of that source.
//
// Clocks: decisions on the monotonic clock; the wall clock only for /data.
// -----------------------------------------------------------------------------

import {
  API_BASE,
  CLOCK_SKEW,
  FLOOR,
  GAP_WITHOUT_KEY,
  GAP_WITH_KEY,
  GRACE,
  KEY_PRIMARY_SOURCES,
  PAUSE_MAX,
  PAUSE_MIN,
  SAVE_WAIT,
  SOURCES,
  SOURCE_NAMES,
  ROUTE_REFUSED_MAX,
  STATE_DATA_MAX_BYTES,
} from './constants.js';
import { NetworkError, getJson } from './http.js';
import { KeyGuard } from './keyGuard.js';
import { ParseError, parseSource, unwrap } from './sources.js';

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** Growing wait after `n` failures in a row (n >= 1), at least `base`. */
export function backoff(base, n, asked) {
  const growing = base * 2 ** Math.min(Math.max(n - 1, 0), 12);
  return clamp(Math.max(growing, asked ?? 0), base, PAUSE_MAX);
}

export class Refresher {
  /**
   * @param {object} deps
   * @param {() => number} deps.now wall clock (ms)
   * @param {() => number} deps.monotonic monotonic clock (ms)
   * @param {object} deps.timers setTimeout/clearTimeout
   * @param {Function} [deps.fetchImpl]
   * @param {object} [deps.store] see store.js
   * @param {object} [deps.logger]
   * @param {(name: string) => void} [deps.onUpdate] after every call
   */
  constructor({ now, monotonic, timers, fetchImpl, store, logger, onUpdate }) {
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.fetchImpl = fetchImpl;
    this.store = store;
    this.logger = logger;
    this.onUpdate = onUpdate ?? (() => {});
    this.guard = new KeyGuard();
    this.config = { apiKey: null };
    // No config set yet in this process: the first one (start, restart) is
    // judged by the fingerprints in /data, never taken for a new key.
    this.configured = false;
    // The key being tried (memory only): accepted by a route yet, refused by
    // which primary routes.
    this.keyTrial = { key: null, accepted: false, refusedBy: new Set() };
    // false: the first save of this process failed (see refresh).
    this.firstSaveSeen = false;
    this.lastSuccessWall = undefined;
    this.sources = new Map(SOURCE_NAMES.map((name) => [name, this.emptySource()]));
    this.pause = { untilMono: 0, streak: 0 };
    this.failuresInRow = 0;
    this.lastSuccessMono = undefined;
    this.startMono = monotonic();
    this.lastCallMono = -Infinity;
    this.running = false;
    this.generation = 0;
    this.timer = undefined;
    this.wake = undefined;
    this.inFlight = undefined;
    this.firstRound = new Set(['temperature', 'nowcast']);
    this.firstRoundWaiters = [];
  }

  emptySource() {
    return {
      record: undefined,
      data: undefined,
      serverDate: undefined,
      fetchedWall: undefined,
      fetchedMono: undefined,
      attemptWall: undefined,
      dueMono: -Infinity,
      failures: 0,
      lastError: undefined,
      // A key this route refused without a clear refusal of the key (memory
      // only): { key, untilMono, streak }, the route goes without it until
      // `untilMono` (5 min doubling up to 1 h), then tries it again.
      keyless: undefined,
    };
  }

  // --- /data -----------------------------------------------------------------

  /** The persisted state (plain JSON, wall times). Never the API key. */
  toJSON() {
    const wall = this.now();
    const mono = this.monotonic();
    const sources = {};
    for (const [name, s] of this.sources) {
      sources[name] = {
        attemptAt: s.attemptWall ?? null,
        nextAt: finite(s.dueMono) ? Math.round(wall + (s.dueMono - mono)) : null,
        failures: s.failures,
        data: s.data ?? null,
        serverDate: s.serverDate ?? null,
        fetchedAt: s.fetchedWall ?? null,
      };
    }
    return {
      v: 1,
      key: this.guard.toJSON(),
      pause:
        this.pause.untilMono > mono
          ? { until: Math.round(wall + (this.pause.untilMono - mono)), streak: this.pause.streak }
          : { until: 0, streak: this.pause.streak },
      sources,
    };
  }

  /**
   * Restore a persisted state (untrusted: every field checked, every time
   * bounded; a time in the future is invalid). `conservative`: /data could
   * not be read, every source waits the floor.
   */
  restore(raw, { conservative = false } = {}) {
    const wall = this.now();
    const mono = this.monotonic();
    if (conservative) {
      for (const s of this.sources.values()) {
        s.dueMono = Math.max(s.dueMono, mono + FLOOR);
      }
      return;
    }
    if (!raw || typeof raw !== 'object' || raw.v !== 1) {
      return;
    }
    this.guard = new KeyGuard(raw.key ?? {});
    const pause = raw.pause ?? {};
    if (finite(pause.until) && pause.until > wall) {
      this.pause.untilMono = mono + Math.min(pause.until - wall, PAUSE_MAX);
    }
    this.pause.streak = finite(pause.streak) ? clamp(Math.round(pause.streak), 0, 12) : 0;
    const saved = raw.sources && typeof raw.sources === 'object' ? raw.sources : {};
    for (const name of SOURCE_NAMES) {
      const entry = Object.hasOwn(saved, name) ? saved[name] : undefined;
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const s = this.sources.get(name);
      // A call time in the future is invalid: as if the call were now.
      const attemptAt =
        finite(entry.attemptAt) && entry.attemptAt > 0
          ? Math.min(entry.attemptAt, wall)
          : undefined;
      if (attemptAt !== undefined) {
        s.attemptWall = attemptAt;
      }
      const floorAt =
        finite(entry.attemptAt) && entry.attemptAt > 0
          ? (entry.attemptAt > wall ? wall : entry.attemptAt) + FLOOR
          : 0;
      // A call time in the future makes the due time untrustworthy too.
      const future = finite(entry.attemptAt) && entry.attemptAt > wall;
      const nextAt = finite(entry.nextAt) && !future ? Math.min(entry.nextAt, wall + PAUSE_MAX) : 0;
      s.dueMono = mono + clamp(Math.max(floorAt, nextAt) - wall, 0, PAUSE_MAX);
      s.failures = finite(entry.failures) ? clamp(Math.round(entry.failures), 0, 12) : 0;
      if (
        entry.data &&
        finite(entry.fetchedAt) &&
        entry.fetchedAt <= wall &&
        finite(entry.serverDate)
      ) {
        try {
          s.record = parseSource(name, entry.data);
          s.data = entry.data;
          s.serverDate = entry.serverDate;
          s.fetchedWall = entry.fetchedAt;
          s.fetchedMono = undefined;
          // A kept answer still fresh serves the weather at once: no first
          // round to wait. A stale one waits for the round like no answer.
          const time = s.record.at ?? s.record.issued;
          const age = entry.serverDate + (wall - entry.fetchedAt) - time;
          if (age <= SOURCES[name].maxAge && age >= -CLOCK_SKEW) {
            this.firstRound.delete(name);
          }
        } catch {
          // An answer kept in /data that no longer parses is dropped.
        }
      }
    }
  }

  save() {
    if (!this.store) {
      return Promise.resolve(false);
    }
    return this.store.save(this.toJSON()).catch(() => false);
  }

  // --- What the snapshot reads -------------------------------------------------

  /** The server time now, as seen by the answer of a source. */
  serverAt(s) {
    if (s.fetchedMono !== undefined) {
      return s.serverDate + (this.monotonic() - s.fetchedMono);
    }
    // Restored from /data: the wall clock is all we have (never negative).
    return s.serverDate + Math.max(0, this.now() - s.fetchedWall);
  }

  /** Map name -> { record, serverAt() } of the sources that have one. */
  entries() {
    const out = new Map();
    for (const [name, s] of this.sources) {
      if (s.record) {
        out.set(name, { record: s.record, serverAt: () => this.serverAt(s) });
      }
    }
    return out;
  }

  /** The server time now (the freshest answer), or the wall clock. */
  serverNow() {
    let best;
    for (const s of this.sources.values()) {
      if (s.record && (best === undefined || (s.fetchedWall ?? 0) > (best.fetchedWall ?? 0))) {
        best = s;
      }
    }
    return best ? this.serverAt(best) : this.now();
  }

  // --- Key and config ----------------------------------------------------------

  setConfig(config) {
    const previous = this.config.apiKey;
    const first = !this.configured;
    this.configured = true;
    this.config = config;
    if (config.apiKey !== previous) {
      this.resetKeyTrial();
    }
    if (!first && config.apiKey !== previous && config.apiKey) {
      // Another key in this process: always tried, even when its
      // fingerprints coincide. The first config after a start is not
      // "another key": the fingerprints in /data judge it.
      this.guard.clear();
      this.save();
    }
    this.poke();
  }

  resetKeyTrial() {
    this.keyTrial = { key: this.config.apiKey ?? null, accepted: false, refusedBy: new Set() };
    for (const s of this.sources.values()) {
      s.keyless = undefined;
    }
  }

  /** The key sent with the next call, or null. */
  keyToSend() {
    const key = this.config.apiKey;
    return key && !this.guard.isRefused(key) ? key : null;
  }

  /** The key sent to this source, or null (a route that refused it goes without). */
  keyFor(name, mono = this.monotonic()) {
    const key = this.keyToSend();
    const off = this.sources.get(name).keyless;
    return key && !(off?.key === key && mono < off.untilMono) ? key : null;
  }

  get keyRefused() {
    return Boolean(this.config.apiKey) && this.guard.isRefused(this.config.apiKey);
  }

  /** "Test" button: one more try for a refused key, nothing asked sooner. */
  retryKey() {
    if (this.keyRefused) {
      this.guard.clear();
      this.resetKeyTrial();
      this.save();
      return true;
    }
    return false;
  }

  // --- The loop --------------------------------------------------------------------

  start() {
    if (this.running) {
      return;
    }
    this.running = true;
    this.generation += 1;
    this.loop(this.generation).catch((err) => {
      this.logger?.error?.(`Refresh loop stopped: ${err?.message ?? err}`);
    });
  }

  stop() {
    this.running = false;
    this.generation += 1;
    this.inFlight?.abort();
    this.poke();
    for (const resolve of this.firstRoundWaiters.splice(0)) {
      resolve(false);
    }
  }

  /** Wake the loop up to re-evaluate (config changed, stop). */
  poke() {
    if (this.timer !== undefined) {
      this.timers.clearTimeout(this.timer);
      this.timer = undefined;
    }
    const wake = this.wake;
    this.wake = undefined;
    wake?.();
  }

  sleep(ms) {
    return new Promise((resolve) => {
      this.wake = resolve;
      this.timer = this.timers.setTimeout(() => {
        this.timer = undefined;
        this.wake = undefined;
        resolve();
      }, ms);
    });
  }

  gap() {
    return this.keyToSend() ? GAP_WITH_KEY : GAP_WITHOUT_KEY;
  }

  /** The most overdue source, or undefined. */
  dueSource(mono) {
    let best;
    for (const name of SOURCE_NAMES) {
      const s = this.sources.get(name);
      if (s.dueMono <= mono && (best === undefined || s.dueMono < this.sources.get(best).dueMono)) {
        best = name;
      }
    }
    return best;
  }

  /** How long until something can be asked (0: now). */
  waitFor(mono) {
    const nextDue = Math.min(...[...this.sources.values()].map((s) => s.dueMono));
    return Math.max(
      0,
      this.pause.untilMono - mono,
      this.lastCallMono + this.gap() - mono,
      nextDue - mono,
    );
  }

  async loop(generation) {
    while (this.running && generation === this.generation) {
      const mono = this.monotonic();
      const wait = this.waitFor(mono);
      if (wait > 0) {
        await this.sleep(wait);
        continue;
      }
      const name = this.dueSource(mono);
      if (!name) {
        await this.sleep(1000);
        continue;
      }
      this.lastCallMono = mono;
      await this.refresh(name, generation);
    }
  }

  /** Ask one source, record the outcome. */
  async refresh(name, generation) {
    const s = this.sources.get(name);
    // The call time reaches /data before the call (bounded wait).
    s.attemptWall = this.now();
    s.dueMono = this.monotonic() + FLOOR;
    const saved = await Promise.race([
      this.save(),
      new Promise((resolve) => {
        const t = this.timers.setTimeout(resolve, SAVE_WAIT);
        t?.unref?.();
      }),
    ]);
    if (!this.running || generation !== this.generation) {
      return;
    }
    const firstSave = !this.firstSaveSeen;
    this.firstSaveSeen = true;
    if (firstSave && saved === false && this.store) {
      // /data cannot be written: the call times never reach the disk, so a
      // restart could not know them. The first call of the process waits
      // the floor instead (as when /data cannot be read): restarts never ask
      // faster than every 5 min. Within the process the memory holds.
      const mono = this.monotonic();
      for (const other of this.sources.values()) {
        other.dueMono = Math.max(other.dueMono, mono + FLOOR);
      }
      this.logger?.warn?.('State not written to /data: first calls held for 5 min');
      return;
    }
    const key = this.keyFor(name);
    // The gap counts from the moment the call leaves, after the save.
    this.lastCallMono = this.monotonic();
    const controller = new AbortController();
    this.inFlight = controller;
    let outcome;
    try {
      const answer = await getJson(API_BASE + SOURCES[name].path, {
        apiKey: key,
        fetchImpl: this.fetchImpl,
        now: this.now,
        signal: controller.signal,
      });
      outcome = this.judge(name, answer, key);
    } catch (err) {
      outcome = {
        ok: false,
        reason: err instanceof NetworkError ? err.message : 'network failure',
      };
    } finally {
      this.inFlight = undefined;
    }
    if (controller.signal.aborted) {
      // Stopped during the call: it may have reached data.gov.sg, the floor
      // set above stands, nothing is counted.
      return;
    }
    const isNew = this.record(name, outcome);
    this.firstRound.delete(name);
    if (this.firstRound.size === 0) {
      for (const resolve of this.firstRoundWaiters.splice(0)) {
        resolve(true);
      }
    }
    this.save();
    this.onUpdate(name, { ok: outcome.ok, isNew });
  }

  /** An answer -> outcome (never throws). */
  judge(name, answer, key) {
    const { status, body, retryAfterMs, serverDate } = answer;
    if (status === 429) {
      return { ok: false, limited: true, retryAfterMs, reason: 'HTTP 429 (rate limit)' };
    }
    if ((status === 401 || status === 403) && key) {
      return { ok: false, keyDenied: key, reason: `HTTP ${status} with the API key` };
    }
    if (status >= 500) {
      return { ok: false, retryAfterMs, reason: `HTTP ${status}` };
    }
    if (status !== 200) {
      return { ok: false, reason: `HTTP ${status}` };
    }
    try {
      const data = unwrap(body);
      const record = parseSource(name, data);
      return { ok: true, data, record, serverDate, key };
    } catch (err) {
      return { ok: false, reason: err instanceof ParseError ? err.message : 'unreadable answer' };
    }
  }

  record(name, outcome) {
    const s = this.sources.get(name);
    const mono = this.monotonic();
    const wall = this.now();
    const def = SOURCES[name];
    if (outcome.ok) {
      const previous = s.record;
      const serverDate = outcome.serverDate ?? wall;
      s.record = outcome.record;
      // A huge answer is not kept in /data: the state file stays far under
      // its bound (past it, /data is read as corrupt and every source asked).
      s.data =
        Buffer.byteLength(JSON.stringify(outcome.data)) <= STATE_DATA_MAX_BYTES
          ? outcome.data
          : undefined;
      s.serverDate = serverDate;
      s.fetchedWall = wall;
      s.fetchedMono = mono;
      s.failures = 0;
      s.lastError = undefined;
      this.failuresInRow = 0;
      this.pause.streak = 0;
      this.lastSuccessMono = mono;
      this.lastSuccessWall = wall;
      if (outcome.key) {
        s.keyless = undefined;
        this.guard.accepted(outcome.key);
        if (this.keyTrial.key === outcome.key) {
          this.keyTrial.accepted = true;
        }
      }
      const isNew = !previous || previous.issued !== outcome.record.issued;
      const age = serverDate - outcome.record.issued;
      const wait = isNew
        ? clamp(def.period - age + GRACE, FLOOR, def.period + GRACE)
        : Math.max(def.retry, FLOOR);
      s.dueMono = mono + wait;
      return isNew;
    }
    s.lastError = outcome.reason;
    this.failuresInRow += 1;
    if (outcome.keyDenied) {
      const key = outcome.keyDenied;
      if (this.keyTrial.key !== key) {
        this.keyTrial = { key, accepted: false, refusedBy: new Set() };
      }
      const trial = this.keyTrial;
      if (KEY_PRIMARY_SOURCES.includes(name)) {
        trial.refusedBy.add(name);
      }
      if (!trial.accepted && KEY_PRIMARY_SOURCES.every((n) => trial.refusedBy.has(n))) {
        // A clear refusal: set aside (fingerprints in /data), asked again
        // without the key after the usual gap.
        this.guard.refuse(key);
        s.dueMono = mono;
        this.logger?.warn?.('data.gov.sg refused the API key: going on without it');
        return false;
      }
      // One route only (or a key accepted elsewhere): not a refusal of the
      // key. This route is not read, asked again without the key after the
      // usual gap, and goes without it for 5 min doubling up to 1 h.
      const streak = Math.min((s.keyless?.key === key ? s.keyless.streak : 0) + 1, 12);
      s.keyless = {
        key,
        streak,
        untilMono: mono + clamp(FLOOR * 2 ** (streak - 1), FLOOR, ROUTE_REFUSED_MAX),
      };
      s.dueMono = mono;
      this.logger?.warn?.(`${def.path}: ${outcome.reason} (this route only)`);
      return false;
    }
    if (outcome.limited) {
      this.pause.streak = Math.min(this.pause.streak + 1, 12);
      const wait = backoff(PAUSE_MIN, this.pause.streak, outcome.retryAfterMs);
      this.pause.untilMono = mono + wait;
      // The source keeps its turn after the pause.
      s.dueMono = mono;
      this.logger?.warn?.(`data.gov.sg asks to slow down: pause of ${Math.round(wait / 1000)} s`);
      return false;
    }
    s.failures = Math.min(s.failures + 1, 12);
    s.dueMono = mono + backoff(Math.max(FLOOR, def.retry), s.failures, outcome.retryAfterMs);
    this.logger?.warn?.(`${def.path}: ${outcome.reason}`);
    return false;
  }

  /**
   * /data became readable after a start without it: keep the stricter of
   * the two (later due times, longer pause, a refused key), and the answers
   * the memory does not have yet.
   */
  mergeFrom(raw) {
    const other = new Refresher({ now: this.now, monotonic: this.monotonic, timers: this.timers });
    other.restore(raw);
    for (const [name, s] of this.sources) {
      const o = other.sources.get(name);
      s.dueMono = Math.max(s.dueMono, o.dueMono);
      s.attemptWall = Math.max(s.attemptWall ?? 0, o.attemptWall ?? 0) || undefined;
      if (!s.record && o.record) {
        Object.assign(s, {
          record: o.record,
          data: o.data,
          serverDate: o.serverDate,
          fetchedWall: o.fetchedWall,
          fetchedMono: undefined,
        });
      }
    }
    this.pause.untilMono = Math.max(this.pause.untilMono, other.pause.untilMono);
    this.pause.streak = Math.max(this.pause.streak, other.pause.streak);
    if (this.guard.refusedValue === undefined && !this.guard.saved) {
      this.guard = other.guard;
    }
    this.poke();
  }

  /**
   * Resolves true once the first round (temperature, two-hour forecast) was
   * asked, false after `ms` or a stop. Never asks anything itself.
   */
  firstRoundDone(ms) {
    if (this.firstRound.size === 0) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (!done) {
          done = true;
          this.timers.clearTimeout(timer);
          resolve(value);
        }
      };
      const timer = this.timers.setTimeout(() => finish(false), ms);
      this.firstRoundWaiters.push(finish);
    });
  }

  // --- Status ------------------------------------------------------------------------

  /** A status summary (no secret, no query). */
  health() {
    const mono = this.monotonic();
    return {
      paused: this.pause.untilMono > mono,
      pauseLeftMs: Math.max(0, this.pause.untilMono - mono),
      failuresInRow: this.failuresInRow,
      sinceStartMs: mono - this.startMono,
      sinceSuccessMs: this.lastSuccessMono === undefined ? undefined : mono - this.lastSuccessMono,
      keyRefused: this.keyRefused,
    };
  }
}
