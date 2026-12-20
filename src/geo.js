// -----------------------------------------------------------------------------
// Distances and the nearest station, area or region (pure functions).
// -----------------------------------------------------------------------------

import { MAX_DISTANCE_KM, REGIONS, SINGAPORE_BOUNDS } from './constants.js';

const RAD = Math.PI / 180;

/** Great-circle distance in km. */
export function distanceKm(a, b) {
  const dLat = (b.latitude - a.latitude) * RAD;
  const dLon = (b.longitude - a.longitude) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * RAD) * Math.cos(b.latitude * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A house inside the area NEA covers. */
export function isInSingapore(latitude, longitude) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= SINGAPORE_BOUNDS.south &&
    latitude <= SINGAPORE_BOUNDS.north &&
    longitude >= SINGAPORE_BOUNDS.west &&
    longitude <= SINGAPORE_BOUNDS.east
  );
}

/**
 * The nearest of `places` (objects with latitude/longitude) accepted by
 * `keep`, within MAX_DISTANCE_KM; undefined otherwise. Ties: the first.
 */
export function nearest(house, places, keep = () => true) {
  let best;
  let bestDistance = MAX_DISTANCE_KM;
  for (const place of places) {
    if (!keep(place)) {
      continue;
    }
    const d = distanceKm(house, place);
    if (d <= bestDistance && (best === undefined || d < bestDistance)) {
      best = place;
      bestDistance = d;
    }
  }
  return best ? { place: best, distanceKm: bestDistance } : undefined;
}

/** The PSI / forecast region of a house (north, south, east, west, central). */
export function regionOf(house) {
  const places = Object.entries(REGIONS).map(([name, p]) => ({ name, ...p }));
  return nearest(house, places)?.place.name;
}
