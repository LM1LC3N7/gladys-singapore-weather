// -----------------------------------------------------------------------------
// The app on the SDK's fake Gladys, a virtual clock (test/kit/clock.mjs, from
// gladys-testkit) and the fake data.gov.sg. The fake answers are dated from
// the clock: station readings at the last whole minute, the others at the
// last whole hour (published half an hour later), like NEA.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { createApp } from '../../src/app.js';
import { memoryStore } from '../../src/store.js';
import { testClock } from '../kit/clock.mjs';
import { createFakeFetch } from './fakeFetch.js';
import { allBodies } from './fixtures.js';

export const START = Date.UTC(2026, 0, 5, 2, 0); // 10:00 in Singapore

/** Routes that always answer fresh data, dated from `now()`. */
export function liveRoutes(now, overrides = {}) {
  const routes = {};
  for (const path of Object.keys(allBodies(0))) {
    routes[path] = () => {
      const t = now();
      const minute = t - (t % 60_000);
      const hour = t - (t % 3600_000);
      const hourly = ['psi', 'pm25', 'uv', 'twenty-four-hr-forecast', 'four-day-outlook'].includes(
        path,
      );
      return allBodies(hourly ? hour : minute)[path];
    };
  }
  return Object.assign(routes, overrides);
}

export function makeApp({
  config = {},
  state,
  store,
  routes,
  houses,
  start = START,
  clock: given,
} = {}) {
  const clock = given ?? testClock({ start });
  const fetchImpl = createFakeFetch({ routes: routes ?? liveRoutes(clock.now), date: clock.now });
  const gladys = createFakeGladys({
    config,
    houses: houses ?? [
      { id: 'h', name: 'Home', selector: 'home', latitude: 1.3521, longitude: 103.8198 },
    ],
  });
  const logs = [];
  const logger = {
    info: (t) => logs.push(String(t)),
    warn: (t) => logs.push(String(t)),
    error: (t) => logs.push(String(t)),
    debug: () => {},
  };
  const theStore = store ?? memoryStore(state);
  const app = createApp({ gladys, fetchImpl, clock, store: theStore, logger });
  app.register();
  return { app, gladys, clock, fetchImpl, store: theStore, logs };
}

/** Connect, then let the first round run (12 sources, 2 s apart). */
export async function connected(ctx, ms = 30_000) {
  await ctx.gladys.connect();
  await ctx.clock.advance(ms);
}
