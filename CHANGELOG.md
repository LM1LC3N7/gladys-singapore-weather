# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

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
