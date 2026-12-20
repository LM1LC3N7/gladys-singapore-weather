// -----------------------------------------------------------------------------
// Synthetic data.gov.sg answers, built from the documented shapes (no real
// answer is redistributed here). Times are given in ms and written in
// Singapore time (+08:00), like the API does.
// -----------------------------------------------------------------------------

export const HOUSE = { latitude: 1.3521, longitude: 103.8198 }; // central Singapore

/** ms -> "2026-01-01T08:00:00+08:00" */
export function sgt(ms) {
  return `${new Date(ms + 8 * 3600_000).toISOString().slice(0, 19)}+08:00`;
}

const STATIONS = [
  { id: 'S109', name: 'Station north-central', location: { latitude: 1.3793, longitude: 103.85 } },
  { id: 'S24', name: 'Station east', location: { latitude: 1.3678, longitude: 103.9823 } },
  { id: 'S50', name: 'Station west', location: { latitude: 1.3318, longitude: 103.7762 } },
];

export function stationBody({
  at,
  values = { S109: 27.5, S24: 28, S50: 26.5 },
  unit = 'deg C',
  readingType = 'DBT 1M F',
}) {
  return {
    code: 0,
    data: {
      stations: STATIONS.map((s) => ({ ...s, deviceId: s.id })),
      readings: [
        {
          timestamp: sgt(at),
          data: Object.entries(values).map(([stationId, value]) => ({ stationId, value })),
        },
      ],
      readingType,
      readingUnit: unit,
    },
    errorMsg: '',
  };
}

export const AREAS = [
  { name: 'Bishan', label_location: { latitude: 1.350772, longitude: 103.839 } },
  { name: 'Changi', label_location: { latitude: 1.357, longitude: 103.987 } },
];

export function nowcastBody({
  at,
  start = at,
  end = at + 2 * 3600_000,
  text = 'Partly Cloudy (Day)',
}) {
  return {
    code: 0,
    data: {
      area_metadata: AREAS,
      items: [
        {
          update_timestamp: sgt(at),
          timestamp: sgt(at),
          valid_period: { start: sgt(start), end: sgt(end), text: 'x' },
          forecasts: AREAS.map((a) => ({ area: a.name, forecast: text })),
        },
      ],
    },
    errorMsg: '',
  };
}

/** Local midnight (SGT) of the day of `ms`. */
export const sgtMidnight = (ms) => {
  const local = ms + 8 * 3600_000;
  return local - (local % 86_400_000) - 8 * 3600_000;
};

export function dayBody({ at, text = 'Thundery Showers' }) {
  const start = sgtMidnight(at) + 6 * 3600_000;
  const regions = (t) =>
    Object.fromEntries(
      ['north', 'south', 'east', 'west', 'central'].map((r) => [r, { code: 'XX', text: t }]),
    );
  return {
    code: 0,
    data: {
      records: [
        {
          date: sgt(start).slice(0, 10),
          updatedTimestamp: sgt(at),
          timestamp: sgt(at),
          general: {
            forecast: { code: 'TL', text },
            relativeHumidity: { high: 95, low: 65, unit: 'Percentage' },
            temperature: { high: 32, low: 24, unit: 'Degrees Celsius' },
            validPeriod: { start: sgt(start), end: sgt(start + 86_400_000), text: 'x' },
            wind: { direction: 'NNE', speed: { high: 20, low: 10 } },
          },
          periods: [
            {
              timePeriod: { start: sgt(start), end: sgt(start + 6 * 3600_000) },
              regions: regions('Cloudy'),
            },
            {
              timePeriod: { start: sgt(start + 6 * 3600_000), end: sgt(start + 86_400_000) },
              regions: regions(text),
            },
          ],
        },
      ],
    },
    errorMsg: '',
  };
}

export function outlookBody({ at }) {
  const first = sgtMidnight(at) + 86_400_000;
  return {
    code: 0,
    data: {
      records: [
        {
          date: sgt(at).slice(0, 10),
          updatedTimestamp: sgt(at),
          timestamp: sgt(at),
          forecasts: [0, 1, 2, 3].map((i) => ({
            day: 'Monday',
            timestamp: sgt(first + i * 86_400_000),
            forecast: { code: 'SH', text: i === 0 ? 'Showers' : 'Fair', summary: 'x' },
            temperature: { high: 33 + (i % 2), low: 24, unit: 'Degrees Celsius' },
            relativeHumidity: { high: 90, low: 55, unit: 'Percentage' },
            wind: { direction: 'N', speed: { low: 15, high: 25 } },
          })),
        },
      ],
    },
    errorMsg: '',
  };
}

const REGION_META = ['north', 'south', 'east', 'west', 'central'].map((name) => ({
  name,
  labelLocation: {},
}));
const regionValues = (v) =>
  typeof v === 'object' ? v : { north: v, south: v, east: v, west: v, central: v };

export function psiBody({ at, psi = 40, pm25 = 10 }) {
  return {
    code: 0,
    data: {
      regionMetadata: REGION_META,
      items: [
        {
          date: sgt(at).slice(0, 10),
          updatedTimestamp: sgt(at + 30 * 60_000),
          timestamp: sgt(at),
          readings: {
            psi_twenty_four_hourly: regionValues(psi),
            pm25_twenty_four_hourly: regionValues(pm25),
          },
        },
      ],
    },
    errorMsg: '',
  };
}

export function pm25Body({ at, value = 8 }) {
  return {
    code: 0,
    data: {
      regionMetadata: REGION_META,
      items: [
        {
          date: sgt(at).slice(0, 10),
          updatedTimestamp: sgt(at + 30 * 60_000),
          timestamp: sgt(at),
          readings: { pm25_one_hourly: regionValues(value) },
        },
      ],
    },
    errorMsg: '',
  };
}

export function uvBody({ at, value = 3 }) {
  return {
    code: 0,
    data: {
      records: [
        {
          date: sgt(at).slice(0, 10),
          updatedTimestamp: sgt(at + 10 * 60_000),
          timestamp: sgt(at),
          index: [
            { hour: sgt(at), value },
            { hour: sgt(at - 3600_000), value: 1 },
          ],
        },
      ],
    },
    errorMsg: '',
  };
}

export function heatBody({ at, level = 'Low', wbgt = '27.0' }) {
  return {
    code: 0,
    data: {
      records: [
        {
          datetime: sgt(at),
          updatedTimestamp: sgt(at + 5 * 60_000),
          item: {
            type: 'observation',
            isStationData: true,
            readings: [
              {
                station: { id: 'S124', name: 'Heat station central' },
                location: { latitude: '1.3500', longitude: '103.8300' },
                wbgt,
                heatStress: level,
              },
            ],
          },
        },
      ],
    },
    errorMsg: '',
  };
}

/** A body per API path, for the data time `at` (ms). */
export function allBodies(at, overrides = {}) {
  return {
    'air-temperature': stationBody({ at }),
    'relative-humidity': stationBody({
      at,
      values: { S109: 80, S24: 75, S50: 85 },
      unit: 'percentage',
    }),
    'wind-speed': stationBody({ at, values: { S109: 4, S24: 6, S50: 2 }, unit: 'knots' }),
    'wind-direction': stationBody({ at, values: { S109: 45, S24: 90, S50: 180 }, unit: 'degrees' }),
    rainfall: stationBody({ at, values: { S109: 0.2, S24: 0, S50: 0 }, unit: 'mm' }),
    'two-hr-forecast': nowcastBody({ at }),
    'twenty-four-hr-forecast': dayBody({ at }),
    'four-day-outlook': outlookBody({ at }),
    psi: psiBody({ at }),
    pm25: pm25Body({ at }),
    uv: uvBody({ at }),
    'weather?api=wbgt': heatBody({ at }),
    ...overrides,
  };
}
