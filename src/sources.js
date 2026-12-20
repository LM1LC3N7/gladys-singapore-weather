// -----------------------------------------------------------------------------
// data.gov.sg answers (NEA datasets) -> records the snapshot reads.
//
// An answer is untrusted: the envelope is checked first (`code` 0 and a
// `data` object, otherwise it is not the weather service), every time must be
// an ISO date with its offset, every number strict (`''`, null, text are
// unknown, never 0), every list bounded. A shape we cannot read throws a
// ParseError: the source failed, it never means "no rain" or "no station".
//
// The same parsers read the answers kept in /data at startup: one path, one
// set of checks.
// -----------------------------------------------------------------------------

import {
  MAX_AREAS,
  MAX_DAYS,
  MAX_STATIONS,
  MAX_TEXT,
  REGIONS,
  SINGAPORE_BOUNDS,
} from './constants.js';

export class ParseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ParseError';
  }
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** An ISO date with its offset -> ms, or undefined. */
export function isoTime(value) {
  if (typeof value !== 'string' || !ISO.test(value)) {
    return undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** A strict number: a finite number or a decimal string; '' / null / text = undefined. */
export function strictNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    return Number(value.trim());
  }
  return undefined;
}

const inRange = (value, min, max) => {
  const n = strictNumber(value);
  return n !== undefined && n >= min && n <= max ? n : undefined;
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);

/** Printable text, bounded; anything else is undefined. */
export function cleanText(value, max = MAX_TEXT) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text === '' ? undefined : text.slice(0, max);
}

function inSingapore(latitude, longitude) {
  const lat = inRange(latitude, SINGAPORE_BOUNDS.south, SINGAPORE_BOUNDS.north);
  const lon = inRange(longitude, SINGAPORE_BOUNDS.west, SINGAPORE_BOUNDS.east);
  return lat !== undefined && lon !== undefined ? { latitude: lat, longitude: lon } : undefined;
}

const STATION_ID = /^[A-Z0-9]{1,12}$/;

/** The envelope of every answer: `{ code: 0, data: {...} }`. */
export function unwrap(body) {
  if (!isObject(body) || body.code !== 0 || !isObject(body.data)) {
    throw new ParseError('not a data.gov.sg answer');
  }
  return body.data;
}

/** The entry with the latest valid time, from a bounded list. */
function latest(items, timeOf) {
  let best;
  let bestTime;
  for (const item of list(items).slice(0, 50)) {
    const time = isObject(item) ? timeOf(item) : undefined;
    if (time !== undefined && (bestTime === undefined || time > bestTime)) {
      best = item;
      bestTime = time;
    }
  }
  return best ? { item: best, time: bestTime } : undefined;
}

// --- Station readings (temperature, humidity, wind, rainfall) ---------------

const UNITS = {
  temperature: {
    test: /^(deg\s*c|°c|celsius|degrees celsius)$/i,
    convert: (v) => v,
    min: 5,
    max: 45,
  },
  humidity: { test: /^(percentage|%|percent)$/i, convert: (v) => v, min: 0, max: 100 },
  windDirection: { test: /^(degrees?|deg|°)$/i, convert: (v) => v, min: 0, max: 360 },
  rainfall: { test: /^mm$/i, convert: (v) => v, min: 0, max: 300 },
};
const WIND_SPEED = [
  // knots -> m/s (the pivot keeps m/s): 1 kn = 1852 m / 3600 s.
  { test: /^(knots?|kn|kt)$/i, factor: 1852 / 3600 },
  { test: /^(m\/s|ms-1)$/i, factor: 1 },
  { test: /^(km\/h|kmh)$/i, factor: 1 / 3.6 },
];

function stationReadings(data, kind) {
  const unit = typeof data.readingUnit === 'string' ? data.readingUnit.trim() : '';
  let convert;
  let min;
  let max;
  if (kind === 'windSpeed') {
    const match = WIND_SPEED.find((u) => u.test.test(unit));
    if (!match) {
      throw new ParseError('unknown wind speed unit');
    }
    convert = (v) => v * match.factor;
    min = 0;
    max = 80; // m/s
  } else {
    const rule = UNITS[kind];
    if (!rule.test.test(unit)) {
      throw new ParseError(`unknown ${kind} unit`);
    }
    ({ convert, min, max } = rule);
  }
  const stations = new Map();
  for (const s of list(data.stations).slice(0, MAX_STATIONS)) {
    const id = isObject(s) && typeof s.id === 'string' && STATION_ID.test(s.id) ? s.id : undefined;
    const place =
      id && isObject(s.location)
        ? inSingapore(s.location.latitude, s.location.longitude)
        : undefined;
    if (place) {
      stations.set(id, { ...place, name: cleanText(s.name, 60) ?? id });
    }
  }
  const reading = latest(data.readings, (r) => isoTime(r.timestamp));
  if (!reading || stations.size === 0) {
    throw new ParseError(`no ${kind} reading`);
  }
  const values = new Map();
  for (const d of list(reading.item.data).slice(0, MAX_STATIONS)) {
    const id = isObject(d) ? d.stationId : undefined;
    if (typeof id === 'string' && stations.has(id)) {
      const raw = strictNumber(d.value);
      const value = raw === undefined ? undefined : convert(raw);
      if (value !== undefined && value >= min && value <= max) {
        values.set(id, value);
      }
    }
  }
  return { at: reading.time, issued: reading.time, stations, values };
}

// --- Two-hour forecast (nowcast, by area) -----------------------------------

function nowcast(data) {
  const entry = latest(data.items, (i) => isoTime(i.update_timestamp) ?? isoTime(i.timestamp));
  if (!entry) {
    throw new ParseError('no two-hour forecast');
  }
  const start = isoTime(entry.item.valid_period?.start);
  const end = isoTime(entry.item.valid_period?.end);
  if (start === undefined || end === undefined || end <= start) {
    throw new ParseError('two-hour forecast without a valid period');
  }
  const places = new Map();
  for (const a of list(data.area_metadata).slice(0, MAX_AREAS)) {
    const name = isObject(a) ? cleanText(a.name, 60) : undefined;
    const place =
      name && isObject(a.label_location)
        ? inSingapore(a.label_location.latitude, a.label_location.longitude)
        : undefined;
    if (place) {
      places.set(name, place);
    }
  }
  const areas = [];
  for (const f of list(entry.item.forecasts).slice(0, MAX_AREAS)) {
    const name = isObject(f) ? cleanText(f.area, 60) : undefined;
    const text = isObject(f)
      ? cleanText(isObject(f.forecast) ? f.forecast.text : f.forecast)
      : undefined;
    if (name && text && places.has(name)) {
      areas.push({ name, text, ...places.get(name) });
    }
  }
  if (areas.length === 0) {
    throw new ParseError('two-hour forecast without areas');
  }
  return { issued: entry.time, start, end, areas };
}

// --- 24-hour forecast (by region and period) ---------------------------------

const range = (v, min, max) =>
  isObject(v)
    ? { low: inRange(v.low, min, max), high: inRange(v.high, min, max) }
    : { low: undefined, high: undefined };

const COMPASS = /^(N|NNE|NE|ENE|E|ESE|SE|SSE|S|SSW|SW|WSW|W|WNW|NW|NNW)$/;
const compass = (v) => (typeof v === 'string' && COMPASS.test(v.trim()) ? v.trim() : undefined);

function day(data) {
  const entry = latest(data.records, (r) => isoTime(r.updatedTimestamp) ?? isoTime(r.timestamp));
  if (!entry) {
    throw new ParseError('no 24-hour forecast');
  }
  const general = isObject(entry.item.general) ? entry.item.general : {};
  const start = isoTime(general.validPeriod?.start);
  const end = isoTime(general.validPeriod?.end);
  if (start === undefined || end === undefined || end <= start) {
    throw new ParseError('24-hour forecast without a valid period');
  }
  const periods = [];
  for (const p of list(entry.item.periods).slice(0, 12)) {
    const pStart = isoTime(p?.timePeriod?.start);
    const pEnd = isoTime(p?.timePeriod?.end);
    if (pStart === undefined || pEnd === undefined || pEnd <= pStart || !isObject(p.regions)) {
      continue;
    }
    const regions = new Map();
    for (const region of Object.keys(REGIONS)) {
      const text = cleanText(p.regions[region]?.text);
      if (text) {
        regions.set(region, text);
      }
    }
    periods.push({ start: pStart, end: pEnd, regions });
  }
  return {
    issued: entry.time,
    start,
    end,
    text: cleanText(general.forecast?.text),
    temperature: range(general.temperature, 10, 45),
    humidity: range(general.relativeHumidity, 0, 100),
    wind: {
      direction: compass(general.wind?.direction),
      speed: range(general.wind?.speed, 0, 200),
    },
    periods,
  };
}

// --- Four-day outlook ----------------------------------------------------------

function outlook(data) {
  const entry = latest(data.records, (r) => isoTime(r.updatedTimestamp) ?? isoTime(r.timestamp));
  if (!entry) {
    throw new ParseError('no four-day outlook');
  }
  const days = [];
  for (const f of list(entry.item.forecasts).slice(0, MAX_DAYS)) {
    const at = isObject(f) ? isoTime(f.timestamp) : undefined;
    const temperature = isObject(f) ? range(f.temperature, 10, 45) : undefined;
    if (at === undefined || temperature.low === undefined || temperature.high === undefined) {
      continue;
    }
    if (temperature.low > temperature.high) {
      continue;
    }
    days.push({
      at,
      text: cleanText(f.forecast?.text),
      summary: cleanText(f.forecast?.summary),
      temperature,
      humidity: range(f.relativeHumidity, 0, 100),
      wind: { direction: compass(f.wind?.direction), speed: range(f.wind?.speed, 0, 200) },
    });
  }
  if (days.length === 0) {
    throw new ParseError('four-day outlook without days');
  }
  return { issued: entry.time, days };
}

// --- PSI and PM2.5 (by region) ---------------------------------------------------

function byRegion(values, max) {
  const out = new Map();
  if (!isObject(values)) {
    return out;
  }
  for (const region of Object.keys(REGIONS)) {
    const v = strictNumber(values[region]);
    if (v !== undefined && Number.isInteger(v) && v >= 0 && v <= max) {
      out.set(region, v);
    }
  }
  return out;
}

function regional(data, fields) {
  const entry = latest(data.items, (i) => isoTime(i.timestamp));
  if (!entry || !isObject(entry.item.readings)) {
    throw new ParseError('no regional reading');
  }
  const out = { at: entry.time, issued: isoTime(entry.item.updatedTimestamp) ?? entry.time };
  let any = false;
  for (const [key, field] of Object.entries(fields)) {
    out[key] = byRegion(entry.item.readings[field], 1000);
    any ||= out[key].size > 0;
  }
  if (!any) {
    throw new ParseError('regional reading without values');
  }
  return out;
}

const psi = (data) =>
  regional(data, { psi24: 'psi_twenty_four_hourly', pm25day: 'pm25_twenty_four_hourly' });
const pm25 = (data) => regional(data, { pm25hour: 'pm25_one_hourly' });

// --- UV index (islandwide, hourly) -----------------------------------------------

function uv(data) {
  const record = latest(data.records, (r) => isoTime(r.updatedTimestamp) ?? isoTime(r.timestamp));
  if (!record) {
    throw new ParseError('no UV record');
  }
  const hour = latest(record.item.index, (i) =>
    inRange(i.value, 0, 20) !== undefined ? isoTime(i.hour) : undefined,
  );
  if (!hour) {
    throw new ParseError('UV record without a value');
  }
  return { issued: record.time, at: hour.time, value: inRange(hour.item.value, 0, 20) };
}

// --- Heat stress (WBGT, by station) ------------------------------------------------

const HEAT_LEVELS = new Map([
  ['low', 'low'],
  ['moderate', 'moderate'],
  ['high', 'high'],
]);

/** NEA WBGT categories: below 31 low, 31 to below 33 moderate, 33 or more high. */
export const heatLevelOf = (wbgt) => (wbgt >= 33 ? 'high' : wbgt >= 31 ? 'moderate' : 'low');

function heat(data) {
  const record = latest(data.records, (r) => isoTime(r.datetime));
  if (!record || !isObject(record.item.item)) {
    throw new ParseError('no heat stress record');
  }
  const stations = [];
  for (const r of list(record.item.item.readings).slice(0, MAX_STATIONS)) {
    if (!isObject(r) || !isObject(r.location)) {
      continue;
    }
    const place = inSingapore(r.location.latitude, r.location.longitude);
    const wbgt = inRange(r.wbgt, 10, 45);
    // A category we do not know (a new wording) keeps the station: its level
    // comes from the WBGT itself, never a silent drop that would let a farther
    // "Low" station hush the alert.
    const level =
      wbgt === undefined
        ? undefined
        : (HEAT_LEVELS.get(
            String(r.heatStress ?? '')
              .trim()
              .toLowerCase(),
          ) ?? heatLevelOf(wbgt));
    if (place && wbgt !== undefined && level) {
      stations.push({
        ...place,
        name: cleanText(r.station?.name, 60) ?? cleanText(r.station?.id, 12) ?? '?',
        wbgt,
        level,
      });
    }
  }
  if (stations.length === 0) {
    throw new ParseError('heat stress record without stations');
  }
  return {
    at: record.time,
    issued: isoTime(record.item.updatedTimestamp) ?? record.time,
    stations,
  };
}

const PARSERS = {
  temperature: (d) => stationReadings(d, 'temperature'),
  humidity: (d) => stationReadings(d, 'humidity'),
  windSpeed: (d) => stationReadings(d, 'windSpeed'),
  windDirection: (d) => stationReadings(d, 'windDirection'),
  rainfall: (d) => stationReadings(d, 'rainfall'),
  nowcast,
  day,
  outlook,
  psi,
  pm25,
  uv,
  heat,
};

/** The `data` of an answer of source `name` -> its record (throws ParseError). */
export function parseSource(name, data) {
  const parser = Object.hasOwn(PARSERS, name) ? PARSERS[name] : undefined;
  if (!parser) {
    throw new ParseError('unknown source');
  }
  if (!isObject(data)) {
    throw new ParseError('not a data.gov.sg answer');
  }
  return parser(data);
}
