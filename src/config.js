// -----------------------------------------------------------------------------
// Configuration filled in by the user (manifest `config_schema`).
//
// The API key is OPTIONAL: data.gov.sg answers without one (lower rate limit).
// It is a secret: kept by Gladys in its database, never shown again, sent only
// to data.gov.sg in the `x-api-key` header. Never logged, never in /data,
// never in a status nor an error message.
// -----------------------------------------------------------------------------

export const DEFAULT_CONFIG = Object.freeze({
  apiKey: null,
  apiKeyInvalid: false,
  airQualityAlerts: true,
  heatAlerts: true,
});

const KEY_MAX_LENGTH = 200;

/**
 * A usable key: printable ASCII without spaces, 200 characters at most. CR,
 * LF and every control character are refused (a header injection).
 * @returns {{ apiKey: string|null, apiKeyInvalid: boolean }}
 */
export function parseApiKey(raw) {
  if (raw === null || raw === undefined) {
    return { apiKey: null, apiKeyInvalid: false };
  }
  if (typeof raw !== 'string') {
    return { apiKey: null, apiKeyInvalid: true };
  }
  const key = raw.trim();
  if (key === '') {
    return { apiKey: null, apiKeyInvalid: false };
  }
  if (key.length > KEY_MAX_LENGTH || !/^[\x21-\x7e]+$/.test(key)) {
    return { apiKey: null, apiKeyInvalid: true };
  }
  return { apiKey: key, apiKeyInvalid: false };
}

/** The raw config of the SDK -> the config of the code (never undefined). */
export function normalizeConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    ...parseApiKey(source.api_key),
    airQualityAlerts: source.air_quality_alerts !== false,
    heatAlerts: source.heat_alerts !== false,
  };
}
