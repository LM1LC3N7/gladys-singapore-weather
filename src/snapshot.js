// -----------------------------------------------------------------------------
// Records of the sources + a house -> snapshot (metric, language-free).
//
// Every value is judged on the server's clock: the age of a value is the
// `Date` header of its answer (plus the time spent since, on the monotonic
// clock) minus the time NEA gives it. Past its source's maxAge it is unknown,
// never the last one seen. A station, area or region farther than 30 km is
// never used.
// -----------------------------------------------------------------------------

import { CLOCK_SKEW, SOURCES } from './constants.js';
import { nearest, regionOf } from './geo.js';

/**
 * @param {Map<string, { record: object, serverAt: (now?: number) => number }>} entries
 *   per source: the record and the server time now (see Refresher.entries)
 * @param {{ latitude: number, longitude: number }} house
 */
export function buildSnapshot(entries, house) {
  const region = regionOf(house);
  const snapshot = { region };

  const fresh = (name, time) => {
    const entry = entries.get(name);
    if (!entry || !Number.isFinite(time)) {
      return false;
    }
    const age = entry.serverAt() - time;
    // Ahead of the server clock by more than a skew: not a reading of now.
    return age <= SOURCES[name].maxAge && age >= -CLOCK_SKEW;
  };

  // Station readings: the nearest station that has a value in the last reading.
  for (const name of ['temperature', 'humidity', 'windSpeed', 'windDirection', 'rainfall']) {
    const record = entries.get(name)?.record;
    if (!record || !fresh(name, record.at)) {
      continue;
    }
    const places = [...record.stations.entries()].map(([id, s]) => ({ id, ...s }));
    const found = nearest(house, places, (p) => record.values.has(p.id));
    if (found) {
      snapshot[name] = {
        value: record.values.get(found.place.id),
        at: record.at,
        station: found.place.name,
        distanceKm: found.distanceKm,
      };
    }
  }

  // Two-hour forecast: the nearest area, while its period is running.
  const nowcast = entries.get('nowcast');
  if (nowcast) {
    const now = nowcast.serverAt();
    const { record } = nowcast;
    if (now >= record.start && now < record.end) {
      const found = nearest(house, record.areas);
      if (found) {
        snapshot.nowcast = { text: found.place.text, area: found.place.name, end: record.end };
      }
    }
  }

  // 24-hour forecast: the running period of the house's region, and the day.
  const day = entries.get('day');
  if (day) {
    const now = day.serverAt();
    const { record } = day;
    if (now >= record.start && now < record.end) {
      const period = record.periods.find((p) => now >= p.start && now < p.end);
      snapshot.day = {
        start: record.start,
        end: record.end,
        text: record.text,
        temperature: record.temperature,
        humidity: record.humidity,
        wind: record.wind,
        periodText: period && region ? period.regions.get(region) : undefined,
      };
    }
  }

  // Four-day outlook: the days not over yet.
  const outlook = entries.get('outlook');
  if (outlook && fresh('outlook', outlook.record.issued)) {
    const now = outlook.serverAt();
    snapshot.outlook = outlook.record.days.filter((d) => d.at + 24 * 3600_000 > now);
  }

  // PSI (24-hour) and PM2.5 (one-hour) of the region.
  const psi = entries.get('psi')?.record;
  if (psi && region && fresh('psi', psi.at)) {
    if (psi.psi24.has(region)) {
      snapshot.psi = { value: psi.psi24.get(region), at: psi.at };
    }
  }
  const pm25 = entries.get('pm25')?.record;
  if (pm25 && region && fresh('pm25', pm25.at) && pm25.pm25hour.has(region)) {
    snapshot.pm25 = { value: pm25.pm25hour.get(region), at: pm25.at };
  }

  // UV index: islandwide, the last hour given.
  const uv = entries.get('uv')?.record;
  if (uv && fresh('uv', uv.at)) {
    snapshot.uv = { value: uv.value, at: uv.at };
  }

  // Heat stress: the nearest WBGT station.
  const heat = entries.get('heat')?.record;
  if (heat && fresh('heat', heat.at)) {
    const found = nearest(house, heat.stations);
    if (found) {
      snapshot.heat = {
        wbgt: found.place.wbgt,
        level: found.place.level,
        station: found.place.name,
        at: heat.at,
      };
    }
  }

  return snapshot;
}

/**
 * Islandwide signature of what drives the alerts (PSI band per region, heat
 * stations at "high"): when it changes, Gladys is asked to pull the weather
 * again, whatever the house.
 */
export function alertSignature(entries) {
  const parts = [];
  const psi = entries.get('psi')?.record;
  if (psi) {
    for (const [region, value] of psi.psi24) {
      parts.push(`${region}:${value > 300 ? 3 : value > 200 ? 2 : value > 100 ? 1 : 0}`);
    }
  }
  const heat = entries.get('heat')?.record;
  if (heat) {
    parts.push(`heat:${heat.stations.filter((s) => s.level === 'high').length > 0 ? 1 : 0}`);
  }
  return parts.sort().join(',');
}
