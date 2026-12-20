import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { HOUR, MINUTE } from '../src/constants.js';
import { connected, liveRoutes, makeApp } from './helpers/app.js';
import { psiBody } from './helpers/fixtures.js';

const HERE = { latitude: 1.3521, longitude: 103.8198, language: 'en', units: 'metric' };

test('onWeatherGet: the pivot of the house', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  const ack = await ctx.gladys.fake.weatherGet(HERE);
  assert.equal(ack.success, true);
  assert.equal(ack.data.weather.temperature, 27.5);
  assert.ok(ack.data.weather.days.length >= 4);
});

test('onWeatherGet right after the start waits for the first round only', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await ctx.gladys.connect();
  const pending = ctx.gladys.fake.weatherGet(HERE);
  await ctx.clock.advance(3000);
  const ack = await pending;
  assert.equal(ack.success, true);
  assert.ok(ctx.fetchImpl.calls.length <= 3);
});

test('a house outside Singapore is refused clearly', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  const ack = await ctx.gladys.fake.weatherGet({ ...HERE, latitude: 48.85, longitude: 2.35 });
  assert.equal(ack.success, false);
  assert.match(JSON.stringify(ack.error), /outside Singapore/);
});

test('no recent temperature: the weather fails, never an old value', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  for (const path of Object.keys(ctx.fetchImpl.routes)) {
    ctx.fetchImpl.routes[path] = { status: 500, body: {} };
  }
  await ctx.clock.advance(HOUR);
  const ack = await ctx.gladys.fake.weatherGet(HERE);
  assert.equal(ack.success, false);
  assert.match(JSON.stringify(ack.error), /No recent temperature/);
  assert.equal(ctx.gladys.fake.connectionStatus.connected, false);
});

test('status: attribution when fine; down after 3 failures in a row', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  assert.equal(ctx.gladys.fake.connectionStatus.connected, true);
  // The licence's own notice, dated (Singapore date of the data read).
  assert.equal(
    ctx.gladys.fake.connectionStatus.message.en,
    'Contains information from the NEA weather and air quality datasets accessed on 2026-01-05 from data.gov.sg which is made available under the terms of the Singapore Open Data Licence version 1.0 https://data.gov.sg/open-data-licence',
  );
  for (const path of Object.keys(ctx.fetchImpl.routes)) {
    ctx.fetchImpl.routes[path] = { raw: '<html>error</html>', status: 200 };
  }
  await ctx.clock.advance(10 * MINUTE);
  assert.equal(ctx.gladys.fake.connectionStatus.connected, false);
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /does not answer/);
});

test('getConfig failing in "connected": retried without end, status, then recovery', async (t) => {
  const ctx = makeApp({ config: { heat_alerts: false } });
  t.after(() => ctx.app.stop());
  const real = ctx.gladys.getConfig.bind(ctx.gladys);
  // The first call is the SDK's own resynchronization in connect().
  let calls = 0;
  let failures = 2;
  t.mock.method(ctx.gladys, 'getConfig', async () => {
    calls += 1;
    if (calls > 1 && failures > 0) {
      failures -= 1;
      throw new Error('503');
    }
    return real();
  });
  const connecting = ctx.gladys.connect();
  await ctx.clock.advance(1000);
  assert.equal(ctx.gladys.fake.connectionStatus.connected, false);
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /configuration could not be read/);
  assert.equal(ctx.fetchImpl.calls.length, 0);
  await ctx.clock.advance(60_000);
  await connecting;
  assert.equal(failures, 0);
  assert.equal(ctx.app.config.heatAlerts, false);
  assert.ok(ctx.fetchImpl.calls.length > 0);
  assert.equal(ctx.gladys.fake.connectionStatus.connected, true);
});

test('the widget: the house of Gladys, valid content; outside or unlocated: a message', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  const ack = await ctx.gladys.fake.widgetGet('air_quality', {
    settings: {},
    units: 'metric',
    language: 'en',
  });
  assert.equal(ack.success, true);
  assert.deepEqual(validateWidgetContent(ack.data.content ?? ack.data), []);
  assert.match(JSON.stringify(ack.data), /Home/);
  ctx.gladys.fake.houses = [
    { id: 'p', name: 'Paris', selector: 'paris', latitude: 48.85, longitude: 2.35 },
  ];
  const outside = await ctx.gladys.fake.widgetGet('air_quality', { settings: {}, units: 'metric' });
  assert.match(JSON.stringify(outside.data), /outside Singapore/);
  const none = await ctx.gladys.fake.widgetGet('air_quality', {
    settings: { house: 'Nope' },
    units: 'metric',
  });
  assert.match(JSON.stringify(none.data), /No located house/);
  assert.ok(!JSON.stringify(none.data).includes('Nope'));
});

test('a PSI that turns unhealthy asks Gladys to pull the weather again', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  const before = ctx.gladys.fake.weatherRefreshes;
  ctx.fetchImpl.routes.psi = () => {
    const now = ctx.clock.now();
    return psiBody({ at: now - (now % HOUR), psi: 180 });
  };
  await ctx.clock.advance(2 * HOUR);
  assert.equal(ctx.gladys.fake.weatherRefreshes, before + 1);
  const ack = await ctx.gladys.fake.weatherGet(HERE);
  assert.equal(ack.data.weather.alerts[0].severity, 'moderate');
});

test('the Test button: what each source gave, nothing asked sooner', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  const count = ctx.fetchImpl.calls.length;
  const ack = await ctx.gladys.fake.action('test_sources', {});
  assert.equal(ack.success, true);
  const text = JSON.stringify(ack.data);
  assert.match(text, /air-temperature: data of 10:00/);
  assert.match(text, /wbgt/);
  await ctx.clock.advance(1000);
  assert.equal(ctx.fetchImpl.calls.length, count);
});

test('the Test button gives a refused key one more try', async (t) => {
  const key = ['test', 'key', 'x'].join('-');
  const ctx = makeApp({ config: { api_key: key } });
  t.after(() => ctx.app.stop());
  const routes = liveRoutes(ctx.clock.now);
  let refuse = true;
  for (const path of Object.keys(routes)) {
    const live = routes[path];
    ctx.fetchImpl.routes[path] = (req) =>
      refuse && req.headers['x-api-key'] ? { status: 403, body: {} } : live(req);
  }
  await connected(ctx);
  // Both primary routes refused it: set aside.
  assert.equal(ctx.fetchImpl.calls.filter((c) => c.headers['x-api-key']).length, 2);
  // The status still carries the licence notice (the data is shown).
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /refused the API key/);
  assert.match(
    ctx.gladys.fake.connectionStatus.message.en,
    /accessed on 2026-01-05 from data\.gov\.sg .*Open Data Licence version 1\.0/,
  );
  refuse = false;
  const ack = await ctx.gladys.fake.action('test_sources', {});
  assert.match(JSON.stringify(ack.data), /tried once more/);
  await ctx.clock.advance(10 * MINUTE);
  assert.ok(ctx.fetchImpl.calls.filter((c) => c.headers['x-api-key']).length > 1);
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /Open Data Licence/);
});

test('an API key with a line break is ignored, never sent; the status says so', async (t) => {
  const ctx = makeApp({ config: { api_key: 'abc\r\nX-Evil: 1' } });
  t.after(() => ctx.app.stop());
  await connected(ctx);
  assert.ok(ctx.fetchImpl.calls.every((c) => c.headers['x-api-key'] === undefined));
  assert.match(ctx.gladys.fake.connectionStatus.message.en, /invalid characters/);
  assert.match(ctx.gladys.fake.connectionStatus.message.fr, /Singapore Open Data Licence/);
  assert.ok(!JSON.stringify(ctx.gladys.fake.connectionStatuses).includes('Evil'));
});

test('a config update with the alert options off: no alert, Gladys pulls again', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  ctx.fetchImpl.routes.psi = () =>
    psiBody({ at: ctx.clock.now() - (ctx.clock.now() % HOUR), psi: 250 });
  await connected(ctx);
  assert.equal((await ctx.gladys.fake.weatherGet(HERE)).data.weather.alerts.length, 1);
  const before = ctx.gladys.fake.weatherRefreshes;
  await ctx.gladys.fake.configUpdated({ air_quality_alerts: false });
  assert.equal(ctx.gladys.fake.weatherRefreshes, before + 1);
  assert.equal((await ctx.gladys.fake.weatherGet(HERE)).data.weather.alerts, undefined);
});

test('an empty or HTML answer is never "no rain": the value is unknown', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  ctx.fetchImpl.routes.rainfall = {
    status: 200,
    body: { code: 0, data: { stations: [], readings: [] } },
  };
  await connected(ctx);
  const ack = await ctx.gladys.fake.widgetGet('air_quality', { settings: {}, units: 'metric' });
  const rain = (ack.data.content ?? ack.data).components
    .find((c) => c.type === 'status')
    .items.find((i) => i.icon === 'cloud-rain');
  assert.deepEqual(rain.value, { en: 'Unknown', fr: 'Inconnu' });
});
