import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { parseSource } from '../src/sources.js';
import { buildSnapshot } from '../src/snapshot.js';
import { NoTemperatureError, toPivot } from '../src/pivot.js';
import { normalizeConfig } from '../src/config.js';
import { buildAirQualityContent, pickHouse } from '../src/widgets.js';
import { HOUSE, allBodies, nowcastBody } from './helpers/fixtures.js';
import { SOURCES } from '../src/constants.js';

const AT = Date.UTC(2026, 0, 5, 2, 0); // 10:00 in Singapore

const PATHS = Object.fromEntries(Object.entries(SOURCES).map(([name, s]) => [s.path, name]));

/** Records of every source, as seen at server time `now`. */
function entriesAt(now, bodies = allBodies(AT)) {
  const entries = new Map();
  for (const [path, body] of Object.entries(bodies)) {
    entries.set(PATHS[path], { record: parseSource(PATHS[path], body.data), serverAt: () => now });
  }
  return entries;
}

const config = normalizeConfig({});

test('the pivot: nearest station, metric, days, no hours', () => {
  const now = AT + 60_000;
  const snapshot = buildSnapshot(entriesAt(now), HOUSE);
  assert.equal(snapshot.region, 'central');
  assert.equal(snapshot.temperature.station, 'Station north-central');
  const w = toPivot(snapshot, HOUSE, { units: 'metric', language: 'en', config, now });
  assert.equal(w.temperature, 27.5);
  assert.equal(w.weather, 'partly-cloudy');
  assert.equal(w.is_day, true);
  assert.equal(w.humidity, 80);
  assert.equal(w.wind_speed, 2.1); // 4 kn
  assert.equal(w.wind_direction, 45);
  assert.equal(w.uv_index, 3);
  assert.equal(w.hours, undefined);
  assert.equal(w.days.length, 5);
  assert.deepEqual(
    w.days.map((d) => d.datetime.slice(0, 10)),
    ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09'],
  );
  assert.equal(w.days[1].weather, 'rain');
  assert.equal(w.alerts, undefined);
  assert.ok(w.sunrise < w.sunset);
});

test('us units: °F and mph', () => {
  const now = AT + 60_000;
  const w = toPivot(buildSnapshot(entriesAt(now), HOUSE), HOUSE, {
    units: 'us',
    language: 'en',
    config,
    now,
  });
  assert.equal(w.temperature, 81.5);
  assert.equal(w.wind_speed, 4.6);
  assert.equal(w.days[0].temperature_max, 89.6);
});

test('a reading past its age is unknown, never the last one seen', () => {
  const now = AT + SOURCES.temperature.maxAge + 60_000;
  const snapshot = buildSnapshot(entriesAt(now), HOUSE);
  assert.equal(snapshot.temperature, undefined);
  assert.equal(snapshot.humidity, undefined);
  assert.throws(
    () => toPivot(snapshot, HOUSE, { units: 'metric', config, now }),
    NoTemperatureError,
  );
});

test('a reading dated far in the future is not fresh either', () => {
  const now = AT - SOURCES.temperature.maxAge - 60_000;
  assert.equal(buildSnapshot(entriesAt(now), HOUSE).temperature, undefined);
});

test('a reading ahead of the server clock: 2 min of skew read, 15 min unknown', () => {
  // The source clock ahead by 1 min: still the reading of now.
  assert.equal(buildSnapshot(entriesAt(AT - 60_000), HOUSE).temperature.value, 27.5);
  // Dated 15 min ahead (within maxAge): never published as fresh.
  const snapshot = buildSnapshot(entriesAt(AT - 15 * 60_000), HOUSE);
  assert.equal(snapshot.temperature, undefined);
  assert.equal(snapshot.humidity, undefined);
});

test('a two-hour forecast text we cannot read falls back on the 24-hour period', () => {
  const now = AT + 60_000;
  const bodies = allBodies(AT, {
    'two-hr-forecast': nowcastBody({ at: AT, text: 'Volcanic Ash' }),
  });
  const snapshot = buildSnapshot(entriesAt(now, bodies), HOUSE);
  assert.equal(snapshot.nowcast.text, 'Volcanic Ash');
  assert.ok(snapshot.day?.periodText, 'the 24-hour period covers now');
  const w = toPivot(snapshot, HOUSE, { units: 'metric', config, now });
  // The 24-hour period 06:00-12:00 says "Cloudy".
  assert.equal(w.weather, 'cloud');
});

test('the two-hour forecast outside its period falls back on the 24-hour period', () => {
  const now = AT + 3 * 3600_000; // nowcast over; 24-h: 12:00 -> Thundery Showers
  const bodies = allBodies(AT);
  const entries = entriesAt(now, bodies);
  // The stations are re-dated so the temperature stays fresh.
  entries.set('temperature', {
    ...entries.get('temperature'),
    record: { ...entries.get('temperature').record, at: now },
  });
  const w = toPivot(buildSnapshot(entries, HOUSE), HOUSE, { units: 'metric', config, now });
  assert.equal(w.weather, 'thunderstorm');
});

test('NEA "(Night)" sets is_day false', () => {
  const now = AT + 60_000;
  const bodies = allBodies(AT);
  bodies['two-hr-forecast'].data.items[0].forecasts[0].forecast = 'Partly Cloudy (Night)';
  const w = toPivot(buildSnapshot(entriesAt(now, bodies), HOUSE), HOUSE, {
    units: 'metric',
    config,
    now,
  });
  assert.equal(w.weather, 'partly-cloudy');
  assert.equal(w.is_day, false);
});

test('alerts: unhealthy PSI (untyped, stable event) and high heat stress (heat)', () => {
  const now = AT + 60_000;
  const bodies = allBodies(AT);
  bodies.psi.data.items[0].readings.psi_twenty_four_hourly.central = 150;
  bodies['weather?api=wbgt'].data.records[0].item.readings[0].heatStress = 'High';
  bodies['weather?api=wbgt'].data.records[0].item.readings[0].wbgt = '33.2';
  const snapshot = buildSnapshot(entriesAt(now, bodies), HOUSE);
  const w = toPivot(snapshot, HOUSE, { units: 'metric', language: 'fr', config, now });
  assert.equal(w.alerts.length, 2);
  assert.deepEqual(
    w.alerts.map((a) => [a.type, a.severity, a.event]),
    [
      [undefined, 'moderate', 'Air mauvais pour la santé (PSI)'],
      ['heat', 'moderate', 'Stress thermique élevé'],
    ],
  );
  assert.match(w.alerts[0].description, /150/);
  // The event text does not move with the value (the core diffs on it).
  bodies.psi.data.items[0].readings.psi_twenty_four_hourly.central = 250;
  const w2 = toPivot(buildSnapshot(entriesAt(now, bodies), HOUSE), HOUSE, {
    units: 'metric',
    language: 'fr',
    config,
    now,
  });
  assert.equal(w2.alerts[0].event, w.alerts[0].event);
  assert.equal(w2.alerts[0].severity, 'severe');
  // Options off: no alert.
  const off = normalizeConfig({ air_quality_alerts: false, heat_alerts: false });
  assert.equal(toPivot(snapshot, HOUSE, { units: 'metric', config: off, now }).alerts, undefined);
});

test('PSI 100 is no alert; a region missing its PSI is no alert either', () => {
  const now = AT + 60_000;
  const bodies = allBodies(AT);
  bodies.psi.data.items[0].readings.psi_twenty_four_hourly = {
    north: 300,
    south: 100,
    east: 100,
    west: 100,
    central: 100,
  };
  assert.equal(
    toPivot(buildSnapshot(entriesAt(now, bodies), HOUSE), HOUSE, { config, now }).alerts,
    undefined,
  );
  bodies.psi.data.items[0].readings.psi_twenty_four_hourly = { north: 300 };
  const snapshot = buildSnapshot(entriesAt(now, bodies), HOUSE);
  assert.equal(snapshot.psi, undefined);
});

test('the widget: valid content, unknown values say unknown, attribution caption', () => {
  const now = AT + 60_000;
  const content = buildAirQualityContent(buildSnapshot(entriesAt(now), HOUSE), {
    units: 'metric',
    house: { name: 'Home' },
  });
  assert.deepEqual(validateWidgetContent(content), []);
  const status = content.components.find((c) => c.type === 'status');
  assert.equal(status.items[0].value.en, '40 – Good');
  const empty = buildAirQualityContent(
    { region: 'central' },
    { units: 'metric', house: { name: 'Home' } },
  );
  assert.deepEqual(validateWidgetContent(empty), []);
  for (const item of empty.components.find((c) => c.type === 'status').items) {
    assert.deepEqual(item.value, { en: 'Unknown', fr: 'Inconnu' });
  }
  const caption = content.components.find((c) => c.variant === 'caption').text;
  for (const text of Object.values(caption)) {
    // The licence asks for a link to it; a caption holds 80 characters.
    assert.match(text, /data\.gov\.sg\/open-data-licence/);
    assert.match(text, /Open Data Licence 1\.0/);
    assert.ok(text.length <= 80, text);
  }
});

test('widget house: by name, else the first located house in Singapore', () => {
  const houses = [
    { name: 'Paris', latitude: 48.85, longitude: 2.35 },
    { name: 'Home', latitude: 1.35, longitude: 103.82 },
    { name: 'Nowhere', latitude: null, longitude: null },
  ];
  assert.equal(pickHouse(houses, '').name, 'Home');
  assert.equal(pickHouse(houses, 'paris').name, 'Paris');
  assert.equal(pickHouse(houses, 'nowhere'), undefined);
});

test('a station farther than 30 km is never used', () => {
  const now = AT + 60_000;
  const bodies = allBodies(AT);
  // Only the eastern station reports; the house is at the far west (Tuas).
  bodies['air-temperature'].data.readings[0].data = [{ stationId: 'S24', value: 30 }];
  const west = { latitude: 1.29, longitude: 103.62 };
  assert.equal(buildSnapshot(entriesAt(now, bodies), west).temperature, undefined);
  assert.equal(buildSnapshot(entriesAt(now, bodies), HOUSE).temperature.value, 30);
});
