// -----------------------------------------------------------------------------
// The manifest against the code and the store rules: handlers registered for
// every declared key, defaults equal to the code's, texts within their
// limits, no brand as a display name (the Singapore Open Data Licence grants
// no right to names or marks: they stay in the attribution only).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeConfig } from '../src/config.js';
import { connected, makeApp } from './helpers/app.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const keysOf = (list) => (list ?? []).map((entry) => entry.key);

test('the store essentials: weather type, Singapore, Gladys >= 5.3.0, one category', () => {
  assert.equal(manifest.type, 'weather');
  assert.deepEqual(manifest.countries, ['SG']);
  assert.equal(manifest.gladys_version, '>=5.3.0');
  assert.deepEqual(manifest.categories, ['environment']);
  assert.deepEqual(manifest.transports, ['cloud']);
  assert.equal(manifest.location, true);
  assert.equal(manifest.keywords, undefined);
  assert.equal(manifest.scene_triggers, undefined);
});

test('every action and widget of the manifest answers', async (t) => {
  const ctx = makeApp();
  t.after(() => ctx.app.stop());
  await connected(ctx);
  for (const key of keysOf(manifest.actions)) {
    assert.equal((await ctx.gladys.fake.action(key, {})).success, true, key);
  }
  for (const key of keysOf(manifest.widgets)) {
    assert.equal((await ctx.gladys.fake.widgetGet(key, { settings: {} })).success, true, key);
  }
});

test('config_schema defaults are the defaults of the code; keys never prefixed gladys_', () => {
  const defaults = normalizeConfig({});
  const byKey = { air_quality_alerts: defaults.airQualityAlerts, heat_alerts: defaults.heatAlerts };
  for (const field of manifest.config_schema) {
    assert.ok(!field.key.startsWith('gladys_'), field.key);
    if (field.default !== undefined) {
      assert.equal(byKey[field.key], field.default, field.key);
    }
  }
});

test('the API key is an optional secret without default, described honestly', () => {
  const key = manifest.config_schema.find((f) => f.key === 'api_key');
  assert.equal(key.type, 'secret');
  assert.notEqual(key.required, true);
  assert.equal(key.default, undefined);
  assert.match(key.description.en, /never shown again, sent only to data\.gov\.sg/);
  assert.match(key.description.fr, /jamais réaffichée, envoyée seulement à data\.gov\.sg/);
});

test('sections are presentational; links are https', () => {
  for (const section of manifest.config_schema.filter((f) => f.type === 'section')) {
    assert.equal(section.required, undefined);
    assert.equal(section.default, undefined);
    for (const link of section.links ?? []) {
      assert.match(link.url, /^https:\/\//);
    }
  }
});

test('the catalog description holds 10 to 100 characters per language', () => {
  for (const [lang, text] of Object.entries(manifest.description)) {
    assert.ok(text.length >= 10 && text.length <= 100, `${lang}: ${text.length}`);
  }
});

test('no brand in the display name, the description nor any label', () => {
  const brand =
    /\b(NEA|National Environment Agency|data\.gov\.sg|GovTech|Meteorological Service|MSS)\b/i;
  const labels = [];
  const walk = (value, key) => {
    if (Array.isArray(value)) value.forEach((v) => walk(v, key));
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        if (['label', 'placeholder'].includes(k)) labels.push(JSON.stringify(v));
        else walk(v, k);
      }
    }
  };
  walk(manifest);
  // The API key link names the service whose key it is: a fact, not a name.
  const allowed = new Set(['"Get a free API key"']);
  assert.doesNotMatch(manifest.name, brand);
  assert.doesNotMatch(JSON.stringify(manifest.description), brand);
  for (const label of labels) {
    if (!allowed.has(label)) assert.doesNotMatch(label, brand, label);
  }
  assert.ok(manifest.name.length <= 30);
});

test('the attribution of the licence is in the configuration screen', () => {
  const intro = manifest.config_schema.find((f) => f.type === 'section');
  assert.match(intro.description.en, /Singapore Open Data Licence version 1\.0/);
  assert.match(intro.description.en, /not affiliated/);
  assert.ok(intro.links.some((l) => l.url === 'https://data.gov.sg/open-data-licence'));
});

test('field placeholders and labels are multi-language objects', () => {
  const fields = [
    ...manifest.config_schema,
    ...(manifest.widgets ?? []).flatMap((w) => w.settings ?? []),
  ];
  for (const field of fields) {
    assert.equal(typeof field.label, 'object', field.key);
    if (field.placeholder !== undefined) assert.ok(field.placeholder.en, field.key);
  }
});
