# TODO

## Decisions

- **Version 0.1.0** set by hand in package.json, the lock, the manifest and
  `docker_image` (first release; the Release workflow takes over after). No
  test pins it: the User-Agent and every version read package.json.
- **Type `weather`** like the neighbour gladys-environment-canada (lot 32
  brief): one provider answering `onWeatherGet`, no device (the store
  refuses devices on a weather type). PSI, PM2.5, UV and heat stress go to a
  widget and to pivot alerts. Written from scratch on the SDK 0.16.1; only
  `src/sun.js` is copied from the neighbour.
- **Access and terms re-checked 2026-12-20**: `api-open.data.gov.sg/v2/real-time/api/*`
  answers 200 without key for air-temperature, relative-humidity,
  wind-speed, wind-direction, rainfall, two-hr-forecast,
  twenty-four-hr-forecast, four-day-outlook, psi, pm25, uv; WBGT is at
  `weather?api=wbgt` (the old `wbgt` path is 404). Developer guide: APIs
  public "for testing" without key, a key strongly recommended in
  production, header `x-api-key`; limits per 10 s: 6 without key, 12 dev
  key, 30 prod key; 429 beyond (no Retry-After documented, honoured if sent).
  Singapore Open Data Licence v1.0 read in full: worldwide, perpetual,
  royalty-free, commercial use allowed, sub-licence to the app's users;
  conspicuous attribution notice with a link to the licence; no suggestion
  of endorsement; no right to trademarks; "as is"; indemnity.
- **API key optional** (Louis' default, question 5): `secret`, not
  required, no default. data.gov.sg does not check keys today (a random key
  got 200 on 2026-12-20), so a refusal was never seen: a 401/403 on a call
  WITH the key sets the key aside (8-bit HMAC fingerprints under two labels
  and a salt in /data, the value in memory only) and the integration goes on
  without key. A new key is always tried (value compared in process); the
  same key again only after the "Test" button. 401/403 without key is an
  ordinary failure of that source.
- **Refused key across restarts** (review r1, I1): the first `setConfig()`
  of a process is never "another key": the fingerprints restored from /data
  judge it (a refused key stays aside after a restart, even hours later; a
  different key passes, except 1 in 65 536). Only a key change while the
  process runs clears the refusal without fingerprints.
- **What a refusal is** (review r1, I2; fiche § 4 "Identifiants"): the key
  is set aside only when both primary routes (`air-temperature`,
  `two-hr-forecast`, the ones the weather needs) answered 401/403 with it
  and no route accepted it since it is in the config. Any other 401/403
  with the key (a secondary route, or a key accepted elsewhere) is not a
  refusal: that route only is "not read", asked again at once without the
  key (the documented exception to the floor), and goes without the key
  for 5 min doubling up to 1 h before trying it again. This trial is kept
  in memory only: after a restart a primary route may need its 403 again.
- **/data not writable** (review r1, M2): when the first save of a process
  fails (`save()` false, not a slow save), the first calls wait the 5-min
  floor, as when /data cannot be read: restarts cannot outpace the floor.
- **Size of /data** (review r1, M3): an answer over 64 KB (JSON) is not
  kept (12 x 64 KB stays under the 1 MB bound past which /data is read as
  corrupt); its call time is kept, the source waits the floor.
- **Stale /data after a restart** (review r1, M1): a kept answer past its
  maxAge (or ahead by more than the skew) does not skip the first round; the
  weather request waits for it (10 s at most).
- **Clock skew** (review r1, M6): a data time more than 2 min ahead of the
  server time is unknown (was: up to maxAge ahead).
- **Unknown heat stress category** (review r1, M8): the station is kept,
  its level read from the WBGT with NEA's thresholds (>= 33 high, >= 31
  moderate, else low); a known category is taken as given.
- **Two-hour text we cannot read** (review r1, M7): falls back on the
  24-hour period of the region (tested; documented in the docs).
- **Rhythm**: never more often than the source publishes. Next call = the
  data's own update time + period + 2 min, floor 5 min after the previous
  call (restarts included: call time saved before the call, a future time in
  /data is invalid); late update: `retry` (5 min to 1 h). One call in
  flight, 2 s apart without key (5 per 10 s), 1 s with (10 per 10 s).
  About 80 calls an hour without key.
- **Failures**: 429 pauses everything (60 s doubling to 6 h, Retry-After
  honoured, persisted); 5xx, network, other statuses, envelope `code != 0`,
  unknown unit: that source only (5 min doubling to 6 h). Outage status
  after 3 failures in a row, or no fresh temperature 5 min after start.
- **Freshness on the server clock**: age = `Date` header (+ monotonic time
  since) minus the data time; past maxAge the value is unknown. Answers
  kept in /data are re-parsed by the same parsers at start (one path of
  checks) and aged on the wall clock (no monotonic across a restart).
- **Haze -> `fog`**: the pivot has no haze value. Codes ignored, texts read:
  "SH" means "Showers" in the four-day outlook and was "Slightly Hazy" in
  the old two-hour list.
- **Days**: wind speed = upper bound of NEA's range (km/h -> m/s); no
  humidity per day (a range, the pivot wants one value). No `hours`: NEA has
  no hourly temperatures.
- **Alerts are ours** from official values: PSI 24 h > 100 of the house's
  region (untyped, stable event text: the core diffs untyped alerts on it;
  severity from the NEA bands) and heat stress "High" at the nearest WBGT
  station (`heat`, moderate). Islandwide signature change ->
  `requestWeatherRefresh()`.
- **No logo, cover without logo**: the licence grants no right to
  trademarks. Holders as read on 2026-12-20 (review r1, M5): the NEA terms
  of use (§ 2.2) say the site's contents, marks included, are "owned by,
  licensed to or controlled by NEA"; the data.gov.sg terms
  (/privacy-and-terms, § 4) say the same of the Singapore Government. The
  notice says "are or may be trademarks owned by, licensed to or controlled
  by" each holder read, nothing stronger.
  Cover generated in Node (sun, cloud, rain, three gauges), own colours.
  Trademark notice in README, docs/en.md, docs/fr.md, THIRD_PARTY_NOTICES.md.
- **No brand as a display name**: store name "Singapore – Weather" (19
  characters), descriptions and labels without NEA / data.gov.sg (test in
  test/manifest.test.js); the brand stays in the attribution (config
  section, status, widget caption, docs) and in the API key link label's
  target. Repository name kept.
- **Attribution** (review r1, M4): the licence's own example text, "Contains
  information from {dataset} accessed on {date} from {source} which is made
  available under the terms of the Singapore Open Data Licence version 1.0
  {URL}" (re-read 2026-12-20). In the status, {date} is the Singapore date
  of the last data read (today before any): the status is sent again when
  it moves. The notice follows the "key refused" and "key invalid" statuses
  too (connected, data shown). Config section, docs, README and notices
  say "the date shown in the status". The widget caption (80 characters
  max) cannot hold the whole notice: "Data: NEA, data.gov.sg. Open Data
  Licence 1.0: data.gov.sg/open-data-licence" (76; fr "Source : …", 80),
  the link the licence asks for.
- **Widget house** from `getHouses()` (`location: true`), as the neighbour;
  a house name that matches nothing is not echoed back.
- **No `keywords`**, one category `environment`, `countries: ["SG"]`,
  `gladys_version: ">=5.3.0"`.
- **No supported_options**: no device; the hygiene test asserts it.
- **`ws`** moved to 8.23.2 in the lock by `npm audit fix` (only change).

## Before the first release

- [x] Check the CI (Docker build, Node 22 and 24): `heavy gi ci` green
      after review r1; the suite 20 times green under Node 22 (node:22-alpine,
      3 GB); mutants of scripts/mutants.json all killed (34).
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Run the store validator once the image is published.
- [ ] Test in a real Gladys 5.3+: weather widget, alerts in the scene
      trigger, the "Air, UV and heat" widget.

## To check when it happens

- [ ] A real 401/403 or 429 from data.gov.sg (never seen; shapes assumed).
- [ ] A haze episode: PSI above 100, the alert and its severity changes.
- [ ] "High" heat stress at a WBGT station (the alert).
- [ ] New two-hour forecast wordings (an unknown one shows `unknown`).

## Ideas

- [ ] Lightning (`weather?api=lightning`) as an alert or a widget row.
- [ ] PUB flood alerts, if an open API exists.

## Next patch

Next patch: r2 minors (revoked key set aside and shown in status, key typed mid-run, 5 surviving mutants, WBGT over API category, {date} in docs, keep Singapore in widget caption).
