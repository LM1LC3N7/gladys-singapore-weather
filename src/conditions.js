// -----------------------------------------------------------------------------
// NEA forecast wording -> pivot condition of Gladys (B.18 enum) and day/night.
//
// The text is read, not the code: NEA codes are reused across products ("SH"
// is "Showers" in the 4-day outlook and was "Slightly Hazy" in the old
// two-hour list), the texts are not. An unknown text is `unknown`, never a
// guess. Haze has no pivot value: `fog` (reduced visibility) is the closest
// icon, documented in docs/en.md.
// -----------------------------------------------------------------------------

const TEXTS = new Map([
  ['fair', 'clear'],
  ['fair and warm', 'clear'],
  ['sunny', 'clear'],
  ['partly cloudy', 'partly-cloudy'],
  ['cloudy', 'cloud'],
  ['overcast', 'cloud'],
  ['hazy', 'fog'],
  ['slightly hazy', 'fog'],
  ['mist', 'fog'],
  ['fog', 'fog'],
  ['windy', 'wind'],
  ['strong winds', 'wind'],
  ['drizzle', 'drizzle'],
  ['light rain', 'rain'],
  ['moderate rain', 'rain'],
  ['heavy rain', 'pouring'],
  ['passing showers', 'rain'],
  ['light showers', 'rain'],
  ['showers', 'rain'],
  ['heavy showers', 'pouring'],
  ['strong winds, showers', 'rain'],
  ['strong winds, rain', 'rain'],
  ['windy, showers', 'rain'],
  ['windy, rain', 'rain'],
  ['thundery showers', 'thunderstorm'],
  ['heavy thundery showers', 'thunderstorm'],
  ['heavy thundery showers with gusty winds', 'thunderstorm'],
  ['snow', 'snow'],
  ['snow showers', 'snow'],
  ['sleet', 'sleet'],
  ['hail', 'hail'],
]);

/** "Partly Cloudy (Night)" -> { base: 'partly cloudy', night: true }. */
function split(text) {
  const lower = String(text).toLowerCase().replace(/\s+/g, ' ').trim();
  const match = /^(.*?)\s*\((day|night)\)$/.exec(lower);
  return match ? { base: match[1], night: match[2] === 'night' } : { base: lower, night: null };
}

/**
 * @param {string} text NEA wording ("Thundery Showers", "Fair (Night)")
 * @returns {{ weather: string, night: boolean|null }} night when NEA says so
 */
export function conditionOf(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    return { weather: 'unknown', night: null };
  }
  const { base, night } = split(text);
  return { weather: TEXTS.get(base) ?? 'unknown', night };
}
