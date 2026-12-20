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
  const keyed = ctx.fetchImpl.calls.filter((c) => c.headers['x-api-key']);
  assert.equal(keyed.length, 1);
  const next = ctx.fetchImpl.calls.slice(1).find((c) => c.path === 'air-temperature');
  assert.ok(next && !next.headers['x-api-key'], 'asked again without the key');
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /refused the API key/);
  assert.ok(ctx.store.value.key.refused);
  // Saving the config with the same key does not try it again.
  await ctx.gladys.fake.configUpdated({ api_key: KEY });
  await ctx.clock.advance(HOUR);
  assert.equal(ctx.fetchImpl.calls.filter((c) => c.headers['x-api-key']).length, 1);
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
