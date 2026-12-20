// -----------------------------------------------------------------------------
// Dashboard widget "air_quality": PSI, PM2.5, UV index, heat stress and the
// rain of the last 5 minutes near a house, with the attribution the Singapore
// Open Data Licence asks for. An unknown value says "unknown", never 0.
//
// A widget receives no coordinates: the house comes from its `house` setting
// (name, empty = the first located house in Singapore), from getHouses().
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { isInSingapore } from './geo.js';
import { HEAT_LEVELS, PM25_BANDS, PSI_BANDS, UV_BANDS, bandOf } from './levels.js';
import { converters } from './pivot.js';
import { buildSnapshot } from './snapshot.js';

export const AIR_QUALITY_WIDGET = 'air_quality';

export const WIDGET_CAPTION = {
  en: 'Data: NEA, data.gov.sg. Open Data Licence 1.0: data.gov.sg/open-data-licence',
  fr: 'Source : NEA, data.gov.sg. Open Data Licence 1.0 : data.gov.sg/open-data-licence',
};

const UNKNOWN = { en: 'Unknown', fr: 'Inconnu' };
const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const message = (text) => ({
  ttl_seconds: 300,
  components: [
    { type: 'text', variant: 'body', text },
    { type: 'text', variant: 'caption', text: WIDGET_CAPTION },
  ],
});

/** The house of a widget: by name, or the first located one in Singapore. */
export function pickHouse(houses, name) {
  const located = (Array.isArray(houses) ? houses : []).filter(
    (h) => Number.isFinite(h?.latitude) && Number.isFinite(h?.longitude),
  );
  const wanted = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (wanted) {
    return located.find(
      (h) => String(h.name ?? '').toLowerCase() === wanted || h.selector === wanted,
    );
  }
  return located.find((h) => isInSingapore(h.latitude, h.longitude)) ?? located[0];
}

const both = (fn) => ({ en: fn('en'), fr: fn('fr') });

/** The widget content for a snapshot (pure). */
export function buildAirQualityContent(snapshot, { units, house }) {
  const convert = converters(units);
  const row = (label, icon, value, color) => ({
    label,
    icon,
    value: value ?? UNKNOWN,
    color: value ? color : WIDGET_COLORS.NEUTRAL,
  });

  const psiBand = snapshot.psi ? bandOf(PSI_BANDS, snapshot.psi.value) : undefined;
  const pmBand = snapshot.pm25 ? bandOf(PM25_BANDS, snapshot.pm25.value) : undefined;
  const uvBand = snapshot.uv ? bandOf(UV_BANDS, snapshot.uv.value) : undefined;
  const heat = snapshot.heat ? HEAT_LEVELS[snapshot.heat.level] : undefined;

  const items = [
    row(
      { en: 'PSI (24 h)', fr: 'PSI (24 h)' },
      'wind',
      psiBand && both((l) => truncate(`${snapshot.psi.value} – ${psiBand.label[l]}`, 40)),
      psiBand?.color,
    ),
    row(
      { en: 'PM2.5 (1 h)', fr: 'PM2.5 (1 h)' },
      'cloud',
      pmBand && both((l) => truncate(`${snapshot.pm25.value} µg/m³ – ${pmBand.label[l]}`, 40)),
      pmBand?.color,
    ),
    row(
      { en: 'UV index', fr: 'Indice UV' },
      'sun',
      uvBand && both((l) => truncate(`${snapshot.uv.value} – ${uvBand.label[l]}`, 40)),
      uvBand?.color,
    ),
    row(
      { en: 'Heat stress', fr: 'Stress thermique' },
      'thermometer',
      heat &&
        both((l) =>
          truncate(
            `${heat.label[l]} (WBGT ${convert.temperature(snapshot.heat.wbgt)} ${convert.temperatureUnit})`,
            40,
          ),
        ),
      heat?.color,
    ),
    row(
      { en: 'Rain, last 5 min', fr: 'Pluie, 5 dernières min' },
      'cloud-rain',
      snapshot.rainfall &&
        both(() =>
          units === 'us'
            ? `${Math.round((snapshot.rainfall.value / 25.4) * 100) / 100} in`
            : `${Math.round(snapshot.rainfall.value * 10) / 10} mm`,
        ),
      snapshot.rainfall?.value > 0 ? WIDGET_COLORS.INFO : WIDGET_COLORS.NEUTRAL,
    ),
  ];
  const components = [];
  if (house?.name) {
    components.push({ type: 'text', variant: 'heading', text: truncate(String(house.name), 40) });
  }
  components.push({ type: 'status', items });
  components.push({ type: 'text', variant: 'caption', text: WIDGET_CAPTION });
  return { ttl_seconds: 300, components };
}

/**
 * @param {{ gladys: object, refresher: object }} deps
 */
export function createWidgets({ gladys, refresher }) {
  return {
    [AIR_QUALITY_WIDGET]: {
      async get({ settings = {}, units } = {}) {
        let houses;
        try {
          houses = await gladys.getHouses();
        } catch {
          return message({
            en: 'The houses of Gladys could not be read, try again later.',
            fr: 'Les maisons de Gladys n’ont pas pu être lues, réessayez plus tard.',
          });
        }
        const house = pickHouse(houses, settings.house);
        if (!house) {
          return message(
            settings.house
              ? {
                  en: 'No located house has the name given in the widget settings.',
                  fr: 'Aucune maison localisée ne porte le nom donné dans les réglages du widget.',
                }
              : {
                  en: 'No location yet: place your house on the map in Gladys.',
                  fr: 'Pas encore de position : placez votre maison sur la carte dans Gladys.',
                },
          );
        }
        if (!isInSingapore(house.latitude, house.longitude)) {
          return message({
            en: 'This house is outside Singapore: NEA has no data for it.',
            fr: 'Cette maison est hors de Singapour : la NEA n’a pas de données pour elle.',
          });
        }
        const snapshot = buildSnapshot(refresher.entries(), house);
        return buildAirQualityContent(snapshot, { units, house });
      },
    },
  };
}
