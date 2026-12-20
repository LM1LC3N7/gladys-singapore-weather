// -----------------------------------------------------------------------------
// Snapshot (metric, language-free) -> pivot weather format of Gladys (B.18),
// in the unit system and the language of the request.
//
// NEA gives no hourly forecast with temperatures: `hours` stays out (the
// pivot requires a temperature per hour). `days` comes from the 24-hour
// forecast (today) and the four-day outlook. The alerts are ours, built from
// official values: unhealthy PSI (untyped) and high heat stress (`heat`).
// -----------------------------------------------------------------------------

import { MAX_DAYS, SGT_OFFSET_MINUTES } from './constants.js';
import { conditionOf } from './conditions.js';
import { PSI_BANDS, bandOf, psiSeverity } from './levels.js';
import { isDaylight, sunTimes } from './sun.js';

export const UNITS = { METRIC: 'metric', US: 'us' };

export const pickLanguage = (language) =>
  typeof language === 'string' && language.toLowerCase().startsWith('fr') ? 'fr' : 'en';

const round = (value, digits = 1) => {
  if (!Number.isFinite(value)) {
    return undefined;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const COMPASS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
];
export const compassToDegrees = (point) => {
  const index = COMPASS.indexOf(point);
  return index < 0 ? undefined : index * 22.5;
};

export function converters(units) {
  const us = units === UNITS.US;
  return {
    temperature: (c) => round(us ? (c * 9) / 5 + 32 : c, 1),
    speed: (ms) => round(us ? ms * 2.2369362920544 : ms, 1),
    temperatureUnit: us ? '°F' : '°C',
  };
}

/** Local (SGT) calendar date of an instant. */
export const localDate = (ms) =>
  new Date(ms + SGT_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);

/** Local noon of a calendar day, as an instant. */
const localNoon = (date) =>
  new Date(Date.parse(`${date}T12:00:00Z`) - SGT_OFFSET_MINUTES * 60_000).toISOString();

function sun(target, date, house) {
  const { sunrise, sunset } = sunTimes(date, house.latitude, house.longitude);
  if (sunrise && sunset) {
    target.sunrise = sunrise.toISOString();
    target.sunset = sunset.toISOString();
  }
}

const set = (target, key, value) => {
  if (value !== undefined) {
    target[key] = value;
  }
};

function dayEntry({ date, temperature, text, wind }, convert, house) {
  const entry = {
    datetime: localNoon(date),
    temperature_min: convert.temperature(temperature.low),
    temperature_max: convert.temperature(temperature.high),
  };
  const weather = conditionOf(text).weather;
  if (weather !== 'unknown') {
    entry.weather = weather;
  }
  // NEA gives a wind range in km/h: the pivot keeps its upper bound.
  set(
    entry,
    'wind_speed',
    Number.isFinite(wind?.speed?.high) ? convert.speed(wind.speed.high / 3.6) : undefined,
  );
  set(entry, 'wind_direction', compassToDegrees(wind?.direction));
  sun(entry, date, house);
  return entry;
}

const REGION_NAMES = {
  north: { en: 'north', fr: 'nord' },
  south: { en: 'south', fr: 'sud' },
  east: { en: 'east', fr: 'est' },
  west: { en: 'west', fr: 'ouest' },
  central: { en: 'central', fr: 'centre' },
};

export const ALERT_EVENTS = {
  psi: { en: 'Unhealthy air (PSI)', fr: 'Air mauvais pour la santé (PSI)' },
  heat: { en: 'High heat stress', fr: 'Stress thermique élevé' },
};

/** The alerts of a snapshot, in a language (the config decides which). */
export function buildAlerts(snapshot, { language, config, convert }) {
  const lang = pickLanguage(language);
  const alerts = [];
  const psi = snapshot.psi;
  const severity = psi ? psiSeverity(psi.value) : undefined;
  if (config.airQualityAlerts && severity) {
    const band = bandOf(PSI_BANDS, psi.value).label[lang];
    const region = REGION_NAMES[snapshot.region]?.[lang] ?? snapshot.region;
    alerts.push({
      event: ALERT_EVENTS.psi[lang],
      severity,
      start: new Date(psi.at).toISOString(),
      description:
        lang === 'fr'
          ? `PSI sur 24 h : ${psi.value} dans la région ${region} (${band.toLowerCase()}). Les conseils de santé dépendent du niveau et des personnes : voir haze.gov.sg.`
          : `24-hour PSI ${psi.value} in the ${region} region (${band.toLowerCase()}). Health advice depends on the level and on the person: see haze.gov.sg.`,
    });
  }
  const heat = snapshot.heat;
  if (config.heatAlerts && heat?.level === 'high') {
    const wbgt = `${convert.temperature(heat.wbgt)} ${convert.temperatureUnit}`;
    alerts.push({
      type: 'heat',
      event: ALERT_EVENTS.heat[lang],
      severity: 'moderate',
      start: new Date(heat.at).toISOString(),
      description:
        lang === 'fr'
          ? `Stress thermique élevé à ${heat.station} (WBGT ${wbgt}). Limitez les efforts en plein air, buvez souvent, cherchez l’ombre.`
          : `High heat stress at ${heat.station} (WBGT ${wbgt}). Limit strenuous outdoor activity, drink often, seek shade.`,
    });
  }
  return alerts;
}

/** Thrown when no recent temperature is known (the pivot requires one). */
export class NoTemperatureError extends Error {
  constructor() {
    super('No recent temperature from the NEA stations');
    this.name = 'NoTemperatureError';
  }
}

/**
 * @param {object} snapshot see buildSnapshot
 * @param {{ latitude: number, longitude: number }} house
 * @param {{ units?: string, language?: string, config: object, now: number }} options
 *   `now` the server time (ms) for day/night and today's date
 */
export function toPivot(snapshot, house, { units, language, config, now }) {
  if (!snapshot.temperature) {
    throw new NoTemperatureError();
  }
  const convert = converters(units);
  const nowcast = snapshot.nowcast ? conditionOf(snapshot.nowcast.text) : undefined;
  const fallback = snapshot.day?.periodText ? conditionOf(snapshot.day.periodText) : undefined;
  const condition = nowcast?.weather !== 'unknown' && nowcast ? nowcast : fallback;

  const weather = {
    temperature: convert.temperature(snapshot.temperature.value),
    weather: condition?.weather ?? 'unknown',
    datetime: new Date(snapshot.temperature.at).toISOString(),
  };
  set(weather, 'humidity', round(snapshot.humidity?.value, 0));
  set(
    weather,
    'wind_speed',
    snapshot.windSpeed ? convert.speed(snapshot.windSpeed.value) : undefined,
  );
  set(weather, 'wind_direction', round(snapshot.windDirection?.value, 0));
  set(weather, 'uv_index', round(snapshot.uv?.value, 1));
  const today = localDate(now);
  sun(weather, today, house);
  weather.is_day =
    typeof condition?.night === 'boolean'
      ? !condition.night
      : isDaylight(now, house.latitude, house.longitude);

  const days = [];
  const day = snapshot.day;
  if (day && day.temperature.low !== undefined && day.temperature.high !== undefined) {
    // The 24-hour forecast runs 6 am -> 6 am: it is the day it starts on.
    days.push(dayEntry({ date: localDate(day.start), ...day }, convert, house));
  }
  for (const d of snapshot.outlook ?? []) {
    const date = localDate(d.at);
    if (!days.some((e) => e.datetime === localNoon(date))) {
      days.push(dayEntry({ date, ...d }, convert, house));
    }
  }
  days.sort((a, b) => Date.parse(a.datetime) - Date.parse(b.datetime));
  if (days.length > 0) {
    weather.days = days.slice(0, MAX_DAYS);
  }

  const alerts = buildAlerts(snapshot, { language, config, convert });
  if (alerts.length > 0) {
    weather.alerts = alerts;
  }
  return weather;
}
