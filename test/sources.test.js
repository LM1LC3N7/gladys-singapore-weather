import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ParseError, parseSource, strictNumber, unwrap } from '../src/sources.js';
import { conditionOf } from '../src/conditions.js';
import {
  heatBody,
  nowcastBody,
  outlookBody,
  psiBody,
  stationBody,
  uvBody,
  dayBody,
} from './helpers/fixtures.js';

const AT = Date.UTC(2026, 0, 5, 2, 0); // 10:00 in Singapore

test('the envelope is checked before anything: HTML, errors, empty are failures', () => {
  assert.throws(() => unwrap(undefined), ParseError);
  assert.throws(() => unwrap('<html>busy</html>'), ParseError);
  assert.throws(() => unwrap({ code: 28, name: 'NOT_FOUND', data: null }), ParseError);
  assert.throws(() => unwrap({ code: 0, data: [] }), ParseError);
  // An error code with a data object is still an error.
  assert.throws(() => unwrap({ code: 5, data: { items: [] }, errorMsg: 'x' }), ParseError);
  assert.deepEqual(unwrap({ code: 0, data: { a: 1 } }), { a: 1 });
});

test('strict numbers: empty, null and text are unknown, never 0', () => {
  assert.equal(strictNumber(''), undefined);
  assert.equal(strictNumber(null), undefined);
  assert.equal(strictNumber(' '), undefined);
  assert.equal(strictNumber('n/a'), undefined);
  assert.equal(strictNumber(NaN), undefined);
  assert.equal(strictNumber('26.9'), 26.9);
  assert.equal(strictNumber(0), 0);
});

test('station readings: the latest reading, values bounded, unknown values dropped', () => {
  const body = stationBody({ at: AT, values: { S109: 27.5, S24: '', S50: 99 } });
  body.data.readings.push({
    timestamp: '2026-01-05T09:00:00+08:00',
    data: [{ stationId: 'S24', value: 20 }],
  });
  const r = parseSource('temperature', body.data);
  assert.equal(r.at, AT);
  assert.deepEqual([...r.values], [['S109', 27.5]]);
  assert.equal(r.stations.size, 3);
});

test('wind speed in knots becomes m/s; an unknown unit is a failure', () => {
  const r = parseSource(
    'windSpeed',
    stationBody({ at: AT, values: { S109: 10 }, unit: 'knots' }).data,
  );
  assert.ok(Math.abs(r.values.get('S109') - 5.144) < 0.001);
  assert.throws(
    () => parseSource('windSpeed', stationBody({ at: AT, unit: 'furlongs' }).data),
    ParseError,
  );
  assert.throws(
    () => parseSource('temperature', stationBody({ at: AT, unit: 'deg F' }).data),
    ParseError,
  );
  // Rainfall in mm only: an inch or an unknown unit is a failure, never mm.
  assert.equal(
    parseSource(
      'rainfall',
      stationBody({ at: AT, values: { S109: 1.2 }, unit: 'mm' }).data,
    ).values.get('S109'),
    1.2,
  );
  for (const unit of ['inch', 'in', '']) {
    assert.throws(
      () => parseSource('rainfall', stationBody({ at: AT, values: { S109: 1.2 }, unit }).data),
      ParseError,
      unit,
    );
  }
});

test('a station outside Singapore or with a bad id is ignored; no station is a failure', () => {
  const body = stationBody({ at: AT });
  body.data.stations = [
    { id: 'S1', name: 'x', location: { latitude: 48.8, longitude: 2.3 } },
    { id: '../x', name: 'y', location: { latitude: 1.35, longitude: 103.8 } },
  ];
  assert.throws(() => parseSource('temperature', body.data), ParseError);
});

test('times must carry their offset', () => {
  const body = stationBody({ at: AT });
  body.data.readings[0].timestamp = '2026-01-05 10:00';
  assert.throws(() => parseSource('temperature', body.data), ParseError);
});

test('two-hour forecast: string or object forecast, areas with a location only', () => {
  const r = parseSource('nowcast', nowcastBody({ at: AT }).data);
  assert.equal(r.areas.length, 2);
  const body = nowcastBody({ at: AT });
  body.data.items[0].forecasts = [
    { area: 'Bishan', forecast: { code: 'TL', text: 'Thundery Showers' } },
    { area: 'Nowhere', forecast: 'Fair' },
  ];
  assert.deepEqual(
    parseSource('nowcast', body.data).areas.map((a) => a.text),
    ['Thundery Showers'],
  );
  const bad = nowcastBody({ at: AT, end: AT - 1 });
  assert.throws(() => parseSource('nowcast', bad.data), ParseError);
});

test('24-hour forecast, four-day outlook, PSI, UV and heat stress parse', () => {
  const day = parseSource('day', dayBody({ at: AT }).data);
  assert.equal(day.temperature.high, 32);
  assert.equal(day.periods.length, 2);
  const outlook = parseSource('outlook', outlookBody({ at: AT }).data);
  assert.equal(outlook.days.length, 4);
  const psi = parseSource(
    'psi',
    psiBody({ at: AT, psi: { north: 120, south: '', east: 1.5, west: -1, central: 40 } }).data,
  );
  assert.deepEqual(
    [...psi.psi24],
    [
      ['north', 120],
      ['central', 40],
    ],
  );
  assert.equal(psi.issued, AT + 30 * 60_000);
  const uv = parseSource('uv', uvBody({ at: AT, value: 0 }).data);
  assert.equal(uv.value, 0);
  assert.equal(uv.at, AT);
  const heat = parseSource('heat', heatBody({ at: AT, level: 'High', wbgt: '33.4' }).data);
  assert.deepEqual(
    heat.stations.map((s) => [s.level, s.wbgt]),
    [['high', 33.4]],
  );
  // An unknown category keeps the station, its level from the WBGT (NEA:
  // 33 or more high, 31 to 33 moderate): never dropped in silence.
  const unknownHigh = parseSource(
    'heat',
    heatBody({ at: AT, level: 'Very High', wbgt: '34.1' }).data,
  );
  assert.deepEqual(
    unknownHigh.stations.map((s) => [s.level, s.wbgt]),
    [['high', 34.1]],
  );
  assert.equal(
    parseSource('heat', heatBody({ at: AT, level: 'Scorching', wbgt: '31.5' }).data).stations[0]
      .level,
    'moderate',
  );
  assert.throws(() => parseSource('heat', heatBody({ at: AT, wbgt: '' }).data), ParseError);
});

test('a lookup on a prototype name is not a source', () => {
  assert.throws(() => parseSource('constructor', {}), ParseError);
  assert.throws(() => parseSource('__proto__', {}), ParseError);
});

test('conditions: texts, day and night, unknown stays unknown', () => {
  assert.deepEqual(conditionOf('Thundery Showers'), { weather: 'thunderstorm', night: null });
  assert.deepEqual(conditionOf('Partly Cloudy (Night)'), { weather: 'partly-cloudy', night: true });
  assert.deepEqual(conditionOf('Fair (Day)'), { weather: 'clear', night: false });
  assert.deepEqual(conditionOf('Heavy Showers'), { weather: 'pouring', night: null });
  assert.equal(conditionOf('Hazy').weather, 'fog');
  assert.equal(conditionOf('Volcanic ash').weather, 'unknown');
  assert.equal(conditionOf('').weather, 'unknown');
  assert.equal(conditionOf(undefined).weather, 'unknown');
});
