// The real clock, sped up 120 times (5 min = 2.5 s): the period of the
// station readings is measured on the decisions of the loop, never shorter
// than the 5-min floor, and nothing is left running after stop().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOOR, GRACE } from '../src/constants.js';
import { measurePeriod, realClock } from './kit/clock.mjs';
import { makeApp } from './helpers/app.js';
import { liveRoutes } from './helpers/app.js';

test('real clock: the temperature is asked every 5 to 7 min, the gap holds', async (t) => {
  const clock = realClock({ speed: 120 });
  const ctx = makeApp({ clock, routes: liveRoutes(clock.now) });
  t.after(async () => {
    await ctx.app.stop();
    clock.close();
  });
  const spy = { clock, calls: [] };
  const original = ctx.app.refresher.refresh.bind(ctx.app.refresher);
  ctx.app.refresher.refresh = (name, generation) => {
    if (name === 'temperature') {
      spy.calls.push({ at: clock.monotonic(), args: [name] });
    }
    return original(name, generation);
  };
  // The send time each call is spaced from (set just before it leaves; a
  // pause of the process between the two shows as hundreds of simulated ms
  // at this speed, so the spacing is checked where it is decided).
  const sent = [];
  const fetchImpl = ctx.app.refresher.fetchImpl;
  ctx.app.refresher.fetchImpl = (url, init) => {
    sent.push(ctx.app.refresher.lastCallMono);
    return fetchImpl(url, init);
  };
  await ctx.gladys.connect();
  const gaps = await measurePeriod(spy, {
    count: 4,
    min: FLOOR,
    max: FLOOR + GRACE + 2 * 60_000,
    timeoutMs: 45_000,
  });
  assert.equal(gaps.length, 3);
  assert.equal(ctx.fetchImpl.peak, 1);
  const minGap = Math.min(...sent.slice(1).map((v, i) => v - sent[i]));
  assert.ok(minGap >= 2000, `calls ${minGap} ms apart`);
  await ctx.app.stop();
  const count = ctx.fetchImpl.calls.length;
  await clock.sleep(15 * 60_000);
  assert.equal(ctx.fetchImpl.calls.length, count, 'nothing asked after stop()');
});
