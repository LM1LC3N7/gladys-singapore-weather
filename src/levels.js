// -----------------------------------------------------------------------------
// The official bands (pure): PSI and one-hour PM2.5 (NEA), UV index (WHO),
// heat stress (NEA WBGT categories, given by the API itself). Each band has a
// key (stable), a widget color and its texts.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';

const band = (max, key, color, en, fr) => ({ max, key, color, label: { en, fr } });

// NEA: PSI 24-hour descriptors.
export const PSI_BANDS = [
  band(50, 'good', WIDGET_COLORS.SUCCESS, 'Good', 'Bon'),
  band(100, 'moderate', WIDGET_COLORS.INFO, 'Moderate', 'Modéré'),
  band(200, 'unhealthy', WIDGET_COLORS.WARNING, 'Unhealthy', 'Mauvais pour la santé'),
  band(300, 'very_unhealthy', WIDGET_COLORS.DANGER, 'Very unhealthy', 'Très mauvais'),
  band(Infinity, 'hazardous', WIDGET_COLORS.DANGER, 'Hazardous', 'Dangereux'),
];

// NEA: one-hour PM2.5 concentration bands (µg/m³).
export const PM25_BANDS = [
  band(55, 'normal', WIDGET_COLORS.SUCCESS, 'Normal', 'Normal'),
  band(150, 'elevated', WIDGET_COLORS.WARNING, 'Elevated', 'Élevé'),
  band(250, 'high', WIDGET_COLORS.DANGER, 'High', 'Haut'),
  band(Infinity, 'very_high', WIDGET_COLORS.DANGER, 'Very high', 'Très haut'),
];

// WHO UV index categories (NEA uses the same).
export const UV_BANDS = [
  band(2, 'low', WIDGET_COLORS.SUCCESS, 'Low', 'Faible'),
  band(5, 'moderate', WIDGET_COLORS.INFO, 'Moderate', 'Modéré'),
  band(7, 'high', WIDGET_COLORS.WARNING, 'High', 'Élevé'),
  band(10, 'very_high', WIDGET_COLORS.DANGER, 'Very high', 'Très élevé'),
  band(Infinity, 'extreme', WIDGET_COLORS.DANGER, 'Extreme', 'Extrême'),
];

export const HEAT_LEVELS = {
  low: { color: WIDGET_COLORS.SUCCESS, label: { en: 'Low', fr: 'Faible' } },
  moderate: { color: WIDGET_COLORS.WARNING, label: { en: 'Moderate', fr: 'Modéré' } },
  high: { color: WIDGET_COLORS.DANGER, label: { en: 'High', fr: 'Élevé' } },
};

/** The band of a value (bands sorted by `max`); undefined for an unknown value. */
export function bandOf(bands, value) {
  if (!Number.isFinite(value) || value < 0) {
    return undefined;
  }
  // UV values can be decimal: the band holds every value up to its max + 1.
  return bands.find((b) => value <= b.max || value < b.max + 1);
}

/** PSI severity for the pivot alert (CAP): unhealthy and worse only. */
export function psiSeverity(psi) {
  if (!Number.isFinite(psi) || psi <= 100) {
    return undefined;
  }
  if (psi <= 200) {
    return 'moderate';
  }
  return psi <= 300 ? 'severe' : 'extreme';
}
