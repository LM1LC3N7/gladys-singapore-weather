# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.1] - 2026-12-20

### Added

- Weather provider for Singapore from the NEA open data (data.gov.sg API
  v2): current temperature, humidity and wind from the nearest station, sky
  from the two-hour forecast, UV index, today and the four-day outlook.
- Unhealthy air (PSI above 100) and high heat stress (WBGT) alerts, each
  with its option; Gladys is asked to pull the weather again when they change.
- Widget "Air, UV and heat": PSI, PM2.5, UV index, heat stress and recent
  rain, with the official bands and the licence attribution.
- Optional API key; a refused key is set aside and the integration goes on
  without it.
- Each source asked at its own rhythm (never sooner than 5 min, restarts
  included), one call at a time, 429 and 5xx pauses, state kept in `/data`.

### Fixed

- A refused API key is no longer sent again after a restart (the
  fingerprints in `/data` now judge the key of the first configuration).
- A 401/403 on one route only, or on a key another route accepts, no longer
  sets the key aside: that route alone is asked without it, the key tried
  there again after 5 min doubling up to 1 h.
- After a restart with stale answers in `/data`, the weather request waits
  for the first calls instead of failing at once.
- When `/data` cannot be written, a start waits 5 min before its first
  calls: restarts never ask faster than the floor.
- Answers larger than 64 KB are not kept in `/data` (the state file stays
  under its bound).
- A value dated more than 2 minutes ahead of the server clock is unknown.
- An unknown heat stress category keeps the station, its level read from
  the WBGT.
- Attribution: the licence's exact notice with the access date in the
  status, also after "key refused" and "key invalid"; the widget caption
  links to the licence; trademark notice names the holders read in the NEA
  and data.gov.sg terms.

[Unreleased]: https://github.com/LM1LC3N7/gladys-singapore-weather/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/LM1LC3N7/gladys-singapore-weather/releases/tag/v0.1.1
