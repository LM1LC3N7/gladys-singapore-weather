// -----------------------------------------------------------------------------
// The integration: SDK handlers, the refresh loop, /data and the status.
//
// Everything is injected (Gladys client, fetch, clocks, store) so the tests
// run it on the SDK's fake Gladys with a virtual clock and no network.
// -----------------------------------------------------------------------------

import {
  FIRST_ROUND_WAIT,
  MINUTE,
  OUTAGE_FAILURES,
  OUTAGE_SILENCE,
  SECOND,
  SOURCES,
  SOURCE_NAMES,
  STATE_RETRY,
  attribution,
  sgtDate,
} from './constants.js';
import { normalizeConfig } from './config.js';
import { isInSingapore } from './geo.js';
import { NoTemperatureError, toPivot } from './pivot.js';
import { Refresher } from './refresher.js';
import { alertSignature, buildSnapshot } from './snapshot.js';
import { LOAD } from './store.js';
import { AIR_QUALITY_WIDGET, createWidgets } from './widgets.js';

export class OutsideSingaporeError extends Error {
  constructor() {
    super('This house is outside Singapore: NEA publishes no weather for it');
    this.name = 'OutsideSingaporeError';
  }
}

const WIDGET_SOURCES = new Set(['psi', 'pm25', 'uv', 'heat', 'rainfall']);

const hhmm = (ms) => new Date(ms + 8 * 3600_000).toISOString().slice(11, 16); // Singapore time

/**
 * @param {object} deps
 * @param {object} deps.gladys GladysIntegration (or the SDK fake)
 * @param {Function} [deps.fetchImpl]
 * @param {{ now: Function, monotonic: Function, timers: object }} deps.clock
 * @param {object} deps.store see store.js
 * @param {object} [deps.logger]
 */
export function createApp({ gladys, fetchImpl, clock, store, logger }) {
  const { now, monotonic, timers } = clock;
  let config = normalizeConfig();
  let lastStatus;
  let lastSignature;
  let configTimer;
  let stateTimer;
  let closed = false;
  let connection = 0;

  const refresher = new Refresher({
    now,
    monotonic,
    timers,
    fetchImpl,
    store,
    logger,
    onUpdate: (name, { ok, isNew }) => {
      if (ok && isNew && WIDGET_SOURCES.has(name)) {
        gladys.requestWidgetRefresh(AIR_QUALITY_WIDGET);
      }
      if (ok && (name === 'psi' || name === 'heat')) {
        const signature = alertSignature(refresher.entries());
        if (lastSignature !== undefined && signature !== lastSignature) {
          gladys.requestWeatherRefresh();
        }
        lastSignature = signature;
      }
      reportStatus();
    },
  });

  // --- /data -------------------------------------------------------------------

  async function loadState() {
    const result = await store.load();
    if (closed) {
      return;
    }
    if (result.status === LOAD.OK) {
      refresher.restore(result.value);
    } else if (result.status === LOAD.UNREADABLE) {
      // Not an empty file: nothing written over it, read again on a timer.
      refresher.restore(null, { conservative: true });
      const retry = () => {
        stateTimer = timers.setTimeout(async () => {
          stateTimer = undefined;
          const again = await store.load();
          if (closed) {
            return;
          }
          if (again.status === LOAD.OK) {
            refresher.mergeFrom(again.value);
            refresher.save();
          } else if (again.status === LOAD.UNREADABLE) {
            retry();
          } else {
            refresher.save();
          }
        }, STATE_RETRY);
      };
      retry();
    }
    lastSignature = alertSignature(refresher.entries());
  }
  const loaded = loadState().catch((err) => {
    logger?.error?.(`State not loaded: ${err?.message ?? err}`);
  });

  // --- Status --------------------------------------------------------------------

  function temperatureFresh() {
    const entry = refresher.entries().get('temperature');
    return Boolean(entry) && entry.serverAt() - entry.record.at <= SOURCES.temperature.maxAge;
  }

  /** The status shown in the Configuration screen, sent only when it changes. */
  function reportStatus(override) {
    let key;
    let connected;
    let message;
    const health = refresher.health();
    // The licence notice, dated with the last data read (or today): shown
    // whenever the data is shown (connected), sent again when the date moves.
    const date = sgtDate(refresher.lastSuccessWall ?? now());
    const notice = attribution(date);
    const withNotice = (text) => ({ en: `${text.en} ${notice.en}`, fr: `${text.fr} ${notice.fr}` });
    if (override) {
      ({ key, connected, message } = override);
    } else if (health.paused) {
      key = `paused:${hhmm(now() + health.pauseLeftMs)}`;
      connected = false;
      message = {
        en: `data.gov.sg asks to slow down: paused until ${hhmm(now() + health.pauseLeftMs)} (Singapore time).`,
        fr: `data.gov.sg demande de ralentir : en pause jusqu’à ${hhmm(now() + health.pauseLeftMs)} (heure de Singapour).`,
      };
    } else if (
      health.failuresInRow >= OUTAGE_FAILURES ||
      (health.sinceStartMs > OUTAGE_SILENCE && !temperatureFresh())
    ) {
      key = 'down';
      connected = false;
      message = {
        en: 'data.gov.sg does not answer or sends no recent temperature: the weather is unknown. See the logs.',
        fr: 'data.gov.sg ne répond pas ou n’envoie pas de température récente : la météo est inconnue. Voir les logs.',
      };
    } else if (health.keyRefused) {
      key = `key-refused:${date}`;
      connected = true;
      message = withNotice({
        en: 'data.gov.sg refused the API key: running without it (lower rate limit). Change the key, or press "Test" to try it once more.',
        fr: 'data.gov.sg a refusé la clé d’API : fonctionnement sans clé (débit réduit). Changez la clé, ou appuyez sur « Tester » pour la réessayer une fois.',
      });
    } else if (config.apiKeyInvalid) {
      key = `key-invalid:${date}`;
      connected = true;
      message = withNotice({
        en: 'The API key holds spaces or invalid characters: it is ignored, running without a key.',
        fr: 'La clé d’API contient des espaces ou des caractères invalides : elle est ignorée, fonctionnement sans clé.',
      });
    } else {
      key = `ok:${date}`;
      connected = true;
      message = notice;
    }
    if (key === lastStatus) {
      return;
    }
    lastStatus = key;
    gladys.setConnectionStatus(connected, message).catch(() => {});
  }

  // --- Weather (manifest type "weather", contract B.18) -----------------------------

  async function getWeather({ latitude, longitude, language, units } = {}) {
    const house = { latitude: Number(latitude), longitude: Number(longitude) };
    if (!isInSingapore(house.latitude, house.longitude)) {
      throw new OutsideSingaporeError();
    }
    // Right after a start, the first round (temperature, two-hour forecast)
    // is waited for, within Gladys' 15 s.
    await refresher.firstRoundDone(FIRST_ROUND_WAIT);
    const snapshot = buildSnapshot(refresher.entries(), house);
    try {
      return toPivot(snapshot, house, { units, language, config, now: refresher.serverNow() });
    } catch (err) {
      if (err instanceof NoTemperatureError) {
        reportStatus();
      }
      throw err;
    }
  }

  // --- "Test" button: what each source last gave; never asks sooner. -----------------

  function testSources() {
    const retried = refresher.retryKey();
    const lines = { en: [], fr: [] };
    const entries = refresher.entries();
    for (const name of SOURCE_NAMES) {
      const s = refresher.sources.get(name);
      const entry = entries.get(name);
      const time = entry?.record.at ?? entry?.record.issued;
      const ok = entry ? `${hhmm(time)}` : undefined;
      const path = SOURCES[name].path.replace(/\?.*$/, '').replace('weather', 'wbgt');
      if (s.lastError) {
        lines.en.push(`${path}: failed (${s.lastError})${ok ? `, last data ${ok}` : ''}`);
        lines.fr.push(`${path} : échec (${s.lastError})${ok ? `, dernière donnée ${ok}` : ''}`);
      } else if (ok) {
        lines.en.push(`${path}: data of ${ok}`);
        lines.fr.push(`${path} : donnée de ${ok}`);
      } else {
        lines.en.push(`${path}: not asked yet`);
        lines.fr.push(`${path} : pas encore demandé`);
      }
    }
    const header = retried
      ? {
          en: 'The refused API key will be tried once more at the next call.',
          fr: 'La clé d’API refusée sera réessayée une fois au prochain appel.',
        }
      : {
          en: refresher.keyToSend() ? 'With the API key.' : 'Without API key.',
          fr: refresher.keyToSend() ? 'Avec la clé d’API.' : 'Sans clé d’API.',
        };
    reportStatus();
    return {
      en: `${header.en} Times in Singapore time.\n${lines.en.join('\n')}`.slice(0, 1500),
      fr: `${header.fr} Heures de Singapour.\n${lines.fr.join('\n')}`.slice(0, 1500),
    };
  }

  // --- Lifecycle ------------------------------------------------------------------------

  /** getConfig, retried without end (5 s doubling up to 5 min) with a status. */
  function readConfig(generation, attempt = 0) {
    return gladys.getConfig().then(
      (raw) => raw,
      (err) => {
        if (generation !== connection || closed) {
          return undefined;
        }
        logger?.warn?.(`Configuration not read: ${err?.message ?? err}`);
        reportStatus({
          key: 'config',
          connected: false,
          message: {
            en: 'The configuration could not be read from Gladys: trying again.',
            fr: 'La configuration n’a pas pu être lue depuis Gladys : nouvel essai.',
          },
        });
        const wait = Math.min(5 * SECOND * 2 ** attempt, 5 * MINUTE);
        return new Promise((resolve) => {
          configTimer = timers.setTimeout(() => {
            configTimer = undefined;
            resolve(
              generation === connection && !closed
                ? readConfig(generation, attempt + 1)
                : undefined,
            );
          }, wait);
        });
      },
    );
  }

  async function onConnected() {
    connection += 1;
    const generation = connection;
    await loaded;
    const raw = await readConfig(generation);
    if (generation !== connection || closed || raw === undefined) {
      return;
    }
    config = normalizeConfig(raw);
    refresher.setConfig(config);
    // The status shown in Gladys may be stale after a reconnection.
    lastStatus = undefined;
    refresher.start();
    reportStatus();
    gladys.requestWidgetRefresh(AIR_QUALITY_WIDGET);
  }

  function onDisconnected() {
    connection += 1;
    if (configTimer !== undefined) {
      timers.clearTimeout(configTimer);
      configTimer = undefined;
    }
    refresher.stop();
  }

  function onConfigUpdated(raw) {
    config = normalizeConfig(raw);
    refresher.setConfig(config);
    // The alert options may have changed: Gladys pulls the weather again.
    gladys.requestWeatherRefresh();
    reportStatus();
  }

  /** Stop: nothing asked after this, /data written once (bounded). */
  async function stop() {
    closed = true;
    connection += 1;
    for (const t of [configTimer, stateTimer]) {
      if (t !== undefined) {
        timers.clearTimeout(t);
      }
    }
    configTimer = undefined;
    stateTimer = undefined;
    refresher.stop();
    await Promise.race([
      refresher.save(),
      new Promise((resolve) => {
        const t = timers.setTimeout(resolve, 2 * SECOND);
        t?.unref?.();
      }),
    ]);
    store.close?.();
  }

  // --- SDK wiring (handlers before connect) ---------------------------------------------------

  function register() {
    gladys.onWeatherGet((options) => getWeather(options));
    for (const [key, widget] of Object.entries(createWidgets({ gladys, refresher }))) {
      gladys.onWidgetGet(key, (request) => widget.get(request));
    }
    gladys.onAction('test_sources', async () => testSources());
    gladys.onConfigUpdated(async (raw) => onConfigUpdated(raw));
    gladys.on('connected', () =>
      onConnected().catch((err) => logger?.error?.(`Start failed: ${err?.message ?? err}`)),
    );
    gladys.on('disconnected', onDisconnected);
  }

  return {
    register,
    stop,
    loaded,
    refresher,
    getWeather,
    testSources,
    onConnected,
    get config() {
      return config;
    },
  };
}
