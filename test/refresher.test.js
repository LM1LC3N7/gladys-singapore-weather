import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOOR,
  GAP_WITHOUT_KEY,
  GAP_WITH_KEY,
  HOUR,
  MINUTE,
  PAUSE_MAX,
  SOURCE_NAMES,
  STATE_MAX_BYTES,
} from '../src/constants.js';
import { KeyGuard, fingerprint } from '../src/keyGuard.js';
import { memoryStore } from '../src/store.js';
import { START, connected, liveRoutes, makeApp } from './helpers/app.js';

// A key of no real service format, built at run time.
const KEY = ['test', 'key', 'one'].join('-');
const OTHER_KEY = ['test', 'key', 'two'].join('-');

const gapsOf = (calls) => calls.slice(1).map((c, i) => c.at - calls[i].at);

test('first round: every source once, one call in flight, 2 s apart without a key', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  const { calls } = ctx.fetchImpl;
  assert.equal(calls.length, SOURCE_NAMES.length);
  assert.equal(ctx.fetchImpl.peak, 1);
  assert.ok(
    gapsOf(calls).every((g) => g >= GAP_WITHOUT_KEY - 1),
    gapsOf(calls).join(','),
  );
  assert.equal(calls[0].path, 'air-temperature');
  assert.equal(calls[1].path, 'two-hr-forecast');
  assert.ok(calls.every((c) => c.headers['x-api-key'] === undefined));
  assert.match(
    calls[0].headers['User-Agent'],
    /^gladys-singapore-weather\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/LM1LC3N7\/gladys-singapore-weather\)$/,
  );
});

test('with a key: sent in x-api-key, 1 s apart; never in /data nor the logs', async (t) => {
  const ctx = makeApp({ config: { api_key: KEY } });
  t.after(() => ctx.app.stop());
  await connected(ctx);
  const { calls } = ctx.fetchImpl;
  assert.ok(calls.every((c) => c.headers['x-api-key'] === KEY));
  assert.ok(gapsOf(calls).every((g) => g >= GAP_WITH_KEY - 1));
  assert.ok(Math.min(...gapsOf(calls)) < GAP_WITHOUT_KEY);
  assert.ok(!JSON.stringify(ctx.store.value).includes(KEY));
  assert.ok(!ctx.logs.join('\n').includes(KEY));
  assert.ok(!JSON.stringify(ctx.gladys.fake.connectionStatuses).includes(KEY));
});

test('rhythm: no source twice within 5 min; hourly sources wait for their next update', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  await ctx.clock.advance(3 * HOUR);
  for (const path of ['air-temperature', 'psi', 'two-hr-forecast', 'four-day-outlook']) {
    const times = ctx.fetchImpl.calls.filter((c) => c.path === path).map((c) => c.at);
    const gaps = gapsOf(times.map((at) => ({ at })));
    assert.ok(
      gaps.every((g) => g >= FLOOR - 1),
      `${path}: ${gaps}`,
    );
  }
  // Station readings every 5-7 min; PSI about once an hour (published at
  // :30, asked at :32), never more.
  const temps = ctx.fetchImpl.count('air-temperature');
  assert.ok(temps >= (3 * 60) / 7 && temps <= (3 * 60) / 5 + 1, String(temps));
  const psi = ctx.fetchImpl.count('psi');
  assert.ok(psi >= 3 && psi <= 5, String(psi));
  assert.ok(ctx.fetchImpl.count('four-day-outlook') <= 2);
});

test('a late source is asked again after its retry, not every 5 min', async (t) => {
  // PSI stuck on the first hour: never newer.
  const frozen = liveRoutes(() => START);
  const ctx = makeApp({ routes: { ...liveRoutes(() => 0), psi: frozen.psi } });
  ctx.fetchImpl.routes = { ...liveRoutes(ctx.clock.now), psi: frozen.psi };
  t.after(() => ctx.app.stop());
  await connected(ctx);
  await ctx.clock.advance(2 * HOUR);
  const times = ctx.fetchImpl.calls.filter((c) => c.path === 'psi').map((c) => c.at);
  assert.ok(
    gapsOf(times.map((at) => ({ at })))
      .slice(1)
      .every((g) => g >= 15 * MINUTE - 1),
  );
});

test('429: the whole API pauses (Retry-After honored), persisted, then resumes', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  const live = ctx.fetchImpl.routes['air-temperature'];
  ctx.fetchImpl.routes['air-temperature'] = {
    status: 429,
    body: {},
    headers: { 'retry-after': '600' },
  };
  await ctx.gladys.connect();
  await ctx.clock.advance(5_000);
  assert.equal(ctx.fetchImpl.calls.length, 1);
  assert.ok(ctx.store.value.pause.until >= START + 590_000);
  const status = ctx.gladys.fake.connectionStatus;
  assert.equal(status.connected, false);
  await ctx.clock.advance(590_000);
  assert.equal(ctx.fetchImpl.calls.length, 1, 'nothing asked during the pause');
  ctx.fetchImpl.routes['air-temperature'] = live;
  await ctx.clock.advance(40_000);
  assert.ok(ctx.fetchImpl.calls.length > 5);
  assert.equal(ctx.gladys.fake.connectionStatus.connected, true);
});

test('429 without Retry-After: 60 s, then growing, capped at 6 h', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  for (const path of Object.keys(ctx.fetchImpl.routes)) {
    ctx.fetchImpl.routes[path] = { status: 429, body: {} };
  }
  await ctx.gladys.connect();
  for (let i = 0; i < 12; i += 1) {
    await ctx.clock.advance(PAUSE_MAX + 5000);
  }
  const gaps = gapsOf(ctx.fetchImpl.calls);
  assert.equal(ctx.fetchImpl.peak, 1);
  assert.ok(gaps[0] >= 60_000 && gaps[0] < 62_000, String(gaps[0]));
  assert.ok(gaps[1] >= 120_000 && gaps[1] < 122_000, String(gaps[1]));
  assert.ok(
    gaps.every((g) => g <= PAUSE_MAX + 2000),
    gaps.join(','),
  );
  assert.ok(gaps.at(-1) > PAUSE_MAX - 1000);
});

test('5xx on one source pauses that source only; the others go on', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  ctx.fetchImpl.routes.psi = {
    status: 503,
    raw: '<html>maintenance</html>',
    headers: { 'content-type': 'text/html' },
  };
  await connected(ctx);
  await ctx.clock.advance(HOUR);
  assert.ok(ctx.fetchImpl.count('air-temperature') >= 9);
  assert.ok(ctx.fetchImpl.count('psi') <= 3, String(ctx.fetchImpl.count('psi')));
  assert.equal(ctx.store.value.pause.until, 0);
  const w = await ctx.gladys.fake.weatherGet({
    latitude: 1.3521,
    longitude: 103.8198,
    language: 'en',
    units: 'metric',
  });
  assert.equal(w.success, true);
});

test('401 with the key: refused, asked again without it, never sent again by itself', async (t) => {
  const ctx = makeApp({ config: { api_key: KEY } });
  t.after(() => ctx.app.stop());
  const routes = ctx.fetchImpl.routes;
  for (const path of Object.keys(routes)) {
    const live = routes[path];
    routes[path] = (req) =>
      req.headers['x-api-key'] ? { status: 401, body: { code: 401 } } : live(req);
  }
  await connected(ctx, 60_000);
  // Refused by both primary routes (temperature, two-hour forecast), never
  // accepted: set aside.
  const keyed = ctx.fetchImpl.calls.filter((c) => c.headers['x-api-key']);
  assert.deepEqual(
    keyed.map((c) => c.path),
    ['air-temperature', 'two-hr-forecast'],
  );
  const next = ctx.fetchImpl.calls.slice(1).find((c) => c.path === 'air-temperature');
  assert.ok(next && !next.headers['x-api-key'], 'asked again without the key');
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /refused the API key/);
  assert.ok(ctx.store.value.key.refused);
  // Saving the config with the same key does not try it again.
  await ctx.gladys.fake.configUpdated({ api_key: KEY });
  await ctx.clock.advance(HOUR);
  assert.equal(ctx.fetchImpl.calls.filter((c) => c.headers['x-api-key']).length, 2);
  // Another key is tried at once.
  await ctx.gladys.fake.configUpdated({ api_key: OTHER_KEY });
  await ctx.clock.advance(10 * MINUTE);
  assert.ok(ctx.fetchImpl.calls.some((c) => c.headers['x-api-key'] === OTHER_KEY));
});

test('401 without a key is a failure of that source, not a key refusal', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  ctx.fetchImpl.routes.uv = { status: 403, body: {} };
  await connected(ctx);
  assert.equal(ctx.store.value.key.refused, null);
  assert.equal(ctx.store.value.pause.until, 0);
});

test('a new key is tried even when its two fingerprints coincide with the refused one', () => {
  const guard = new KeyGuard({ salt: '0123456789abcdef0123456789abcdef' });
  guard.refuse(KEY);
  const target = guard.toJSON().refused;
  let twin;
  for (let i = 0; i < 1_000_000 && !twin; i += 1) {
    const candidate = `k${i}`;
    if (
      candidate !== KEY &&
      fingerprint(guard.salt, 'a', candidate) === target.a &&
      fingerprint(guard.salt, 'b', candidate) === target.b
    ) {
      twin = candidate;
    }
  }
  assert.ok(twin, 'a coinciding key exists');
  assert.equal(guard.isRefused(KEY), true);
  assert.equal(guard.isRefused(twin), false, 'in the same process the value decides');
  // After a restart only the fingerprints remain: the refused key stays refused.
  const restarted = new KeyGuard(guard.toJSON());
  assert.equal(restarted.isRefused(KEY), true);
  assert.equal(restarted.isRefused(OTHER_KEY), false);
});

test('restart: a source asked 1 min ago waits out the floor; a future time is invalid', async (t) => {
  const first = makeApp();
  await connected(first);
  await first.app.stop();
  const saved = JSON.parse(JSON.stringify(first.store.value));
  // One minute later, the container restarts.
  const later = makeApp({ state: saved, start: START + 31_000 + MINUTE });
  t.after(() => later.app.stop());
  await connected(later, 60_000);
  assert.equal(later.fetchImpl.calls.length, 0, 'nothing asked within the floor');
  // The kept answers serve the weather at once.
  const w = await later.gladys.fake.weatherGet({
    latitude: 1.3521,
    longitude: 103.8198,
    language: 'en',
    units: 'metric',
  });
  assert.equal(w.success, true);
  await later.clock.advance(6 * MINUTE);
  assert.ok(later.fetchImpl.count('air-temperature') >= 1);

  const future = JSON.parse(JSON.stringify(saved));
  for (const s of Object.values(future.sources)) {
    s.attemptAt = START + 10 * 365 * 24 * HOUR;
    s.nextAt = s.attemptAt;
  }
  const bad = makeApp({ state: future, start: START + 31_000 + MINUTE });
  t.after(() => bad.app.stop());
  await connected(bad, 60_000);
  assert.equal(bad.fetchImpl.calls.length, 0);
  await bad.clock.advance(FLOOR);
  assert.ok(bad.fetchImpl.calls.length > 0, 'a future date counts as now, never years');
});

test('the call time reaches /data before the call', async (t) => {
  const store = memoryStore();
  const ctx = makeApp({ store });
  t.after(() => ctx.app.stop());
  const live = ctx.fetchImpl.routes['air-temperature'];
  let seen;
  ctx.fetchImpl.routes['air-temperature'] = (req) => {
    seen = store.value?.sources?.temperature?.attemptAt;
    return live(req);
  };
  await connected(ctx, 3000);
  assert.ok(seen >= START);
});

test('stop: no call and no timer left after it', async () => {
  const ctx = makeApp();
  await connected(ctx);
  await ctx.app.stop();
  const count = ctx.fetchImpl.calls.length;
  await ctx.clock.advance(2 * HOUR);
  assert.equal(ctx.fetchImpl.calls.length, count);
});

test('disconnect stops the calls; a reconnection asks nothing sooner', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  const count = ctx.fetchImpl.calls.length;
  await ctx.gladys.disconnect();
  await ctx.clock.advance(HOUR);
  assert.equal(ctx.fetchImpl.calls.length, count);
  await ctx.gladys.connect();
  await ctx.clock.advance(1000);
  // Everything is due after an hour: the gap still holds, one at a time.
  assert.ok(ctx.fetchImpl.calls.length <= count + 1);
});

test('old data on arrival (late publication): still never asked twice within 5 min', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  const routes = liveRoutes(() => ctx.clock.now() - 10 * MINUTE);
  ctx.fetchImpl.routes['air-temperature'] = routes['air-temperature'];
  await connected(ctx);
  await ctx.clock.advance(HOUR);
  const times = ctx.fetchImpl.calls
    .filter((c) => c.path === 'air-temperature')
    .map((c) => ({ at: c.at }));
  assert.ok(times.length >= 8, String(times.length));
  assert.ok(
    gapsOf(times).every((g) => g >= FLOOR - 1),
    gapsOf(times).join(','),
  );
});

// --- Review r1 -----------------------------------------------------------------

const HERE = { latitude: 1.3521, longitude: 103.8198, language: 'en', units: 'metric' };
const clone = (v) => JSON.parse(JSON.stringify(v));
const keyedCalls = (ctx, path) =>
  ctx.fetchImpl.calls.filter((c) => c.headers['x-api-key'] && (!path || c.path === path));

/** Routes answering 403 to a call with a key (on `paths`, or all). */
function refuseKey(ctx, paths = Object.keys(ctx.fetchImpl.routes), when = () => true) {
  for (const path of paths) {
    const live = ctx.fetchImpl.routes[path];
    ctx.fetchImpl.routes[path] = (req) =>
      req.headers['x-api-key'] && when() ? { status: 403, body: { code: 403 } } : live(req);
  }
}

test('restart after a refusal: the same key never sent again (fingerprints), another tried', async () => {
  const first = makeApp({ config: { api_key: KEY } });
  refuseKey(first);
  await connected(first, 60_000);
  await first.app.stop();
  assert.equal(keyedCalls(first).length, 2);
  const saved = clone(first.store.value);
  assert.ok(saved.key.refused);
  // Restarted 6 min later, and again after more than an hour: same key.
  for (const delay of [6 * MINUTE, HOUR + 6 * MINUTE]) {
    const again = makeApp({ config: { api_key: KEY }, state: clone(saved), start: START + delay });
    await connected(again, 10 * MINUTE);
    await again.app.stop();
    assert.ok(again.fetchImpl.calls.length > 0);
    assert.equal(keyedCalls(again).length, 0, 'the refused key is not sent after a restart');
    assert.match(again.gladys.fake.connectionStatus.message.en, /refused the API key/);
  }
  // Another key in the config after the restart: tried.
  const other = makeApp({
    config: { api_key: OTHER_KEY },
    state: clone(saved),
    start: START + 6 * MINUTE,
  });
  await connected(other, 10 * MINUTE);
  await other.app.stop();
  assert.ok(keyedCalls(other).length > 0);
  assert.ok(keyedCalls(other).every((c) => c.headers['x-api-key'] === OTHER_KEY));
});

test('403 on one secondary route, the key accepted elsewhere: that route only, key kept', async (t) => {
  const ctx = makeApp({ config: { api_key: KEY } });
  t.after(() => ctx.app.stop());
  refuseKey(ctx, ['weather?api=wbgt']);
  await connected(ctx, 60_000);
  assert.equal(ctx.store.value.key.refused, null);
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /^Contains information/);
  const others = ctx.fetchImpl.calls.filter((c) => c.path !== 'weather?api=wbgt');
  assert.ok(others.every((c) => c.headers['x-api-key'] === KEY));
  // The route is asked again without the key at once.
  const wbgt = ctx.fetchImpl.calls.filter((c) => c.path === 'weather?api=wbgt');
  assert.equal(wbgt.length, 2);
  assert.ok(wbgt[0].headers['x-api-key'] && !wbgt[1].headers['x-api-key']);
  // Then the key is tried again on it 5 min doubling up to 1 h later.
  await ctx.clock.advance(3 * HOUR);
  const tries = keyedCalls(ctx, 'weather?api=wbgt').map((c) => c.at);
  assert.ok(tries.length >= 3 && tries.length <= 7, String(tries.length));
  const gaps = gapsOf(tries.map((at) => ({ at })));
  // Growing (the route keeps its own 15-min rhythm in between).
  assert.ok(gaps.at(-1) > 2 * gaps[0], gaps.join(','));
  assert.ok(
    gaps.every((g) => g >= FLOOR - 1 && g <= HOUR + 20 * MINUTE),
    gaps.join(','),
  );
  assert.equal(ctx.store.value.key.refused, null);
  assert.ok(keyedCalls(ctx, 'air-temperature').length > 20);
});

test('403 on the first route, 200 with the key on the others: the key is kept', async (t) => {
  const ctx = makeApp({ config: { api_key: KEY } });
  t.after(() => ctx.app.stop());
  refuseKey(ctx, ['air-temperature']);
  await connected(ctx, 60_000);
  assert.equal(ctx.store.value.key.refused, null);
  assert.ok(keyedCalls(ctx, 'two-hr-forecast').length > 0);
  const temps = ctx.fetchImpl.calls.filter((c) => c.path === 'air-temperature');
  assert.ok(temps[0].headers['x-api-key'] && !temps[1].headers['x-api-key']);
  assert.equal((await ctx.gladys.fake.weatherGet(HERE)).success, true);
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /^Contains information/);
});

test('both primary routes refuse a key they accepted before: not a refusal', async (t) => {
  const ctx = makeApp({ config: { api_key: KEY } });
  t.after(() => ctx.app.stop());
  let refuse = false;
  refuseKey(ctx, ['air-temperature', 'two-hr-forecast'], () => refuse);
  await connected(ctx, 60_000);
  refuse = true;
  await ctx.clock.advance(HOUR);
  assert.ok(ctx.fetchImpl.calls.some((c) => c.path === 'two-hr-forecast' && c.at > START + MINUTE));
  assert.equal(ctx.store.value.key.refused, null);
  assert.ok(keyedCalls(ctx, 'relative-humidity').length > 3);
});

test('restart with /data 40 min old: the weather waits for the first round', async (t) => {
  const first = makeApp();
  await connected(first);
  await first.app.stop();
  const later = makeApp({ state: clone(first.store.value), start: START + 31_000 + 40 * MINUTE });
  t.after(() => later.app.stop());
  // The first temperature answer takes 3 s to come.
  const live = later.fetchImpl.routes['air-temperature'];
  later.fetchImpl.routes['air-temperature'] = (req) =>
    new Promise((resolve) => later.clock.timers.setTimeout(() => resolve(live(req)), 3000));
  await later.gladys.connect();
  await later.clock.advance(100);
  const pending = later.gladys.fake.weatherGet(HERE);
  await later.clock.advance(10_000);
  const w = await pending;
  assert.equal(w.success, true, JSON.stringify(w.error));
});

test('/data not writable: restarts never ask faster than every 5 min', async () => {
  const unwritable = () => {
    const base = memoryStore();
    return { load: base.load, save: async () => false, close() {} };
  };
  let calls = 0;
  // Six restarts, 40 s apart.
  for (let i = 0; i < 6; i += 1) {
    const ctx = makeApp({ store: unwritable(), start: START + i * 40_000 });
    await connected(ctx, 30_000);
    await ctx.app.stop();
    calls += ctx.fetchImpl.calls.length;
  }
  assert.equal(calls, 0);
  const ctx = makeApp({ store: unwritable() });
  await connected(ctx, FLOOR + 30_000);
  await ctx.app.stop();
  assert.equal(ctx.fetchImpl.count('air-temperature'), 1);
});

test('huge answers are not kept in /data: the state file stays under its bound', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  for (const path of Object.keys(ctx.fetchImpl.routes)) {
    const live = ctx.fetchImpl.routes[path];
    ctx.fetchImpl.routes[path] = (req) => {
      const body = live(req);
      return { ...body, data: { ...body.data, note: 'x'.repeat(300 * 1024) } };
    };
  }
  await connected(ctx);
  const size = Buffer.byteLength(JSON.stringify(ctx.store.value));
  assert.ok(size < STATE_MAX_BYTES / 4, String(size));
  assert.equal(ctx.store.value.sources.temperature.data, null);
  assert.ok(ctx.store.value.sources.temperature.attemptAt >= START);
  assert.equal((await ctx.gladys.fake.weatherGet(HERE)).success, true);
});
