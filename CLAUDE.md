# CLAUDE.md

Project rules for coding assistants and human contributors.

## What this is

A Gladys Assistant **external integration** of type `weather` (Node 22+,
ESM, no build step, `@gladysassistant/integration-sdk` 0.16): a weather
provider for Singapore from the NEA datasets on data.gov.sg (API v2,
real-time). No device. One widget (`air_quality`), one button
(`test_sources`), alerts in the pivot for the core's weather-alert trigger.

## Commands

```bash
npm install
npm test                    # node --test --test-timeout=60000 (no network)
npm run lint && npm run format:check
npm run audit               # npm audit --omit=dev
npm run cover               # cover.png
node scripts/mutants.mjs    # mutants of scripts/mutants.json, one at a time
```

## Architecture

```
index.js          SDK wiring only (real clocks, /data store)
src/app.js        handlers, status, getConfig retries, /data load and re-read
src/refresher.js  the one loop asking data.gov.sg: rhythm, gap, pauses, key
src/http.js       fetch with timeout, bounded body, User-Agent, x-api-key
src/sources.js    answers -> records (strict, bounded, also used on /data)
src/snapshot.js   records + house -> snapshot (nearest station/area/region)
src/pivot.js      snapshot -> pivot weather (units, language, alerts)
src/widgets.js    "Air, UV and heat" widget
src/keyGuard.js   refused API key (memory value, 2 x 8-bit fingerprints)
src/store.js      /data/state.json (atomic, bounded, unreadable != empty)
src/levels.js     PSI, PM2.5, UV bands; src/conditions.js NEA texts -> pivot
test/kit/clock.mjs  virtual and real clocks (from gladys-testkit)
```

## Rules

- **Never ask a source more often than it publishes**, never twice within
  5 min, restarts included; one call in flight; 2 s apart without key.
- **Unknown stays unknown**: stale, empty, HTML, unknown unit -> no value,
  never 0, never the last value as current.
- **The API key is a secret**: never in logs, status, /data, errors.
- **No brand as a display name** (manifest name, descriptions, labels): the
  brand stays in the attribution. Keep the attribution of the Singapore Open
  Data Licence in the config section, the OK status and the widget caption.
- **Keys are forever**: config, action and widget keys, alert event texts.
- **Versions belong to the Release workflow**; changelog under
  `## [Unreleased]`.
- Decisions are in TODO.md "Decisions".
