// -----------------------------------------------------------------------------
// Constants: the data.gov.sg real-time API (NEA datasets), the rhythm of each
// source, the rate limits and the bounds.
//
// The version is read from package.json, never written here: the Release
// workflow only bumps package.json, the lock and the manifest.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const PACKAGE_NAME = pkg.name;
export const VERSION = pkg.version;
export const USER_AGENT = `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`;

export const API_BASE = 'https://api-open.data.gov.sg/v2/real-time/api/';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

/** Singapore Standard Time: UTC+8 all year (no daylight saving time). */
export const SGT_OFFSET_MINUTES = 8 * 60;

/**
 * The sources, in the order of the first round (the weather widget needs the
 * temperature and the two-hour forecast first).
 *   period  how often NEA publishes a new value (we never ask more often)
 *   retry   wait when the source has not published the expected update yet
 *   maxAge  past this age (data time -> server time) a value is unknown
 */
export const SOURCES = Object.freeze({
  temperature: {
    path: 'air-temperature',
    period: 5 * MINUTE,
    retry: 5 * MINUTE,
    maxAge: 20 * MINUTE,
  },
  nowcast: { path: 'two-hr-forecast', period: 30 * MINUTE, retry: 10 * MINUTE, maxAge: 3 * HOUR },
  humidity: {
    path: 'relative-humidity',
    period: 5 * MINUTE,
    retry: 5 * MINUTE,
    maxAge: 20 * MINUTE,
  },
  windSpeed: { path: 'wind-speed', period: 5 * MINUTE, retry: 5 * MINUTE, maxAge: 20 * MINUTE },
  windDirection: {
    path: 'wind-direction',
    period: 5 * MINUTE,
    retry: 5 * MINUTE,
    maxAge: 20 * MINUTE,
  },
  outlook: { path: 'four-day-outlook', period: 6 * HOUR, retry: HOUR, maxAge: 36 * HOUR },
  day: { path: 'twenty-four-hr-forecast', period: 6 * HOUR, retry: HOUR, maxAge: 30 * HOUR },
  uv: { path: 'uv', period: HOUR, retry: 15 * MINUTE, maxAge: 2 * HOUR },
  psi: { path: 'psi', period: HOUR, retry: 15 * MINUTE, maxAge: 3 * HOUR },
  pm25: { path: 'pm25', period: HOUR, retry: 15 * MINUTE, maxAge: 3 * HOUR },
  heat: { path: 'weather?api=wbgt', period: 15 * MINUTE, retry: 5 * MINUTE, maxAge: HOUR },
  rainfall: { path: 'rainfall', period: 5 * MINUTE, retry: 5 * MINUTE, maxAge: 20 * MINUTE },
});
export const SOURCE_NAMES = Object.freeze(Object.keys(SOURCES));

/** No source is ever read twice within this floor, restarts included. */
export const FLOOR = 5 * MINUTE;
/** Expected update + this margin: NEA publishes a little after the hour. */
export const GRACE = 2 * MINUTE;

// data.gov.sg: 6 calls per 10 s without a key, 12 with a dev key, 30 with a
// production key (developer guide, "API Rate Limits"). We stay well under:
// one call in flight, two seconds between two calls without a key (5 / 10 s),
// one second with a key (10 / 10 s, under the dev limit).
export const GAP_WITHOUT_KEY = 2 * SECOND;
export const GAP_WITH_KEY = 1 * SECOND;

export const HTTP_TIMEOUT = 8 * SECOND;
export const MAX_BODY_BYTES = 512 * 1024;

/** 429 (whole API) and 5xx (one source): growing pause, 60 s to 6 h. */
export const PAUSE_MIN = 60 * SECOND;
export const PAUSE_MAX = 6 * HOUR;

/** Outage visible after 3 failed calls in a row or 5 min without success. */
export const OUTAGE_FAILURES = 3;
export const OUTAGE_SILENCE = 5 * MINUTE;

/** onWeatherGet waits at most this for the first round (Gladys: 15 s). */
export const FIRST_ROUND_WAIT = 10 * SECOND;

/** /data: the state file, re-read on its own timer when unreadable. */
export const STATE_FILE = 'state.json';
export const STATE_MAX_BYTES = 1024 * 1024;
export const STATE_RETRY = 10 * SECOND;
export const STATE_READ_TIMEOUT = 5 * SECOND;
export const SAVE_WAIT = 1 * SECOND;

/** Nearest station or area: farther than this, the value is unknown. */
export const MAX_DISTANCE_KM = 30;

/** Bounds of the stored lists (stations, areas, days). */
export const MAX_STATIONS = 200;
export const MAX_AREAS = 100;
export const MAX_DAYS = 8;
export const MAX_TEXT = 120;

/** Singapore, with a margin (main island, Jurong Island, Ubin, Tekong, Semakau). */
export const SINGAPORE_BOUNDS = { south: 1.13, north: 1.48, west: 103.58, east: 104.1 };

/** The five regions of the PSI, PM2.5 and 24-hour forecast (NEA label points). */
export const REGIONS = Object.freeze({
  north: { latitude: 1.41803, longitude: 103.82 },
  south: { latitude: 1.29587, longitude: 103.82 },
  east: { latitude: 1.35735, longitude: 103.94 },
  west: { latitude: 1.35735, longitude: 103.7 },
  central: { latitude: 1.35735, longitude: 103.82 },
});

/** Primary routes: the key is set aside only when both refuse it (401/403)
 * and no route ever accepted it. A refusal elsewhere pauses that route only. */
export const KEY_PRIMARY_SOURCES = Object.freeze(['temperature', 'nowcast']);
/** A route that refused a key accepted elsewhere: retried without the key,
 * its wait doubling from the floor up to this. */
export const ROUTE_REFUSED_MAX = HOUR;

/** A data time this far ahead of the server time is still read (clock skew);
 * further ahead, the value is unknown. */
export const CLOCK_SKEW = 2 * MINUTE;

/** An answer bigger than this (JSON) is not kept in /data (12 sources stay
 * well under STATE_MAX_BYTES); it is asked again after the floor. */
export const STATE_DATA_MAX_BYTES = 64 * 1024;

export const LICENCE_URL = 'https://data.gov.sg/open-data-licence';

/** The date (Singapore time) of `ms`, YYYY-MM-DD. */
export const sgtDate = (ms) =>
  new Date(ms + SGT_OFFSET_MINUTES * MINUTE).toISOString().slice(0, 10);

/**
 * The attribution notice of the Singapore Open Data Licence v1.0, in its own
 * words ("Contains information from {dataset} accessed on {date} from {source}
 * which is made available under the terms of the Singapore Open Data Licence
 * version 1.0 {URL}"), `date` the Singapore date of the data shown.
 */
export function attribution(date) {
  return {
    en: `Contains information from the NEA weather and air quality datasets accessed on ${date} from data.gov.sg which is made available under the terms of the Singapore Open Data Licence version 1.0 ${LICENCE_URL}`,
    fr: `Contient des informations des jeux de données météo et qualité de l’air de la NEA consultés le ${date} sur data.gov.sg, mises à disposition selon les termes de la Singapore Open Data Licence version 1.0 ${LICENCE_URL}`,
  };
}
