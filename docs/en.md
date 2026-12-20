# Singapore – Weather

> **Not yet tested in a real Gladys.** The data.gov.sg API was called live
> from the development machine (2026-12-20); the rest is covered by tests on
> synthetic answers built from the documented shapes.

Weather provider for Gladys Assistant (Gladys 5.3 or later) from the open
data of Singapore's National Environment Agency (NEA), served by data.gov.sg.
It answers the Gladys weather widget, the chat and the weather-alert scene
trigger, and adds one dashboard widget.

Unofficial integration: not affiliated with, nor endorsed by, NEA, GovTech or
the Government of Singapore. NEA, data.gov.sg and their logos are names and
marks of the Government of Singapore; none is used as a name or a logo here.

**Attribution** (Singapore Open Data Licence): contains information from the
NEA weather and air quality datasets (air temperature, relative humidity,
wind speed and direction, rainfall, 2-hour, 24-hour and 4-day forecasts, PSI,
PM2.5, UV index, WBGT) accessed from data.gov.sg, which is made available
under the terms of the
[Singapore Open Data Licence version 1.0](https://data.gov.sg/open-data-licence).
The data are given "as is", without warranty.

## What you get

- **Current weather** of your house: temperature, humidity, wind (speed and
  direction) from the **nearest NEA station that has a recent reading**
  (30 km at most), the sky from the **two-hour forecast of the nearest area**
  (or, outside its period, the 24-hour forecast of your region), the UV index
  of the last hour, sunrise and sunset (computed).
- **Days**: today (24-hour forecast, 6 am to 6 am) and the four-day outlook:
  minimum and maximum temperature, sky, wind direction and the upper bound of
  the wind range NEA gives.
- **No hourly forecast**: NEA publishes none with temperatures, which Gladys
  requires per hour.
- **Alerts** (each can be turned off in the configuration):
  - _Unhealthy air (PSI)_: the 24-hour PSI of your region (north, south,
    east, west, central) above 100. Severity: 101-200 moderate, 201-300
    severe, above 300 extreme. Untyped, one stable event text.
  - _High heat stress_: the heat stress category "High" (WBGT of 33 °C or
    more) at the nearest WBGT station. Type `heat`, severity moderate.
    These alerts drive the core's "weather alert" scene trigger. When the PSI
    band of a region or the heat stress changes, the integration asks Gladys
    to pull the weather again at once (instead of within 30 min).
- **Widget "Air, UV and heat"**: PSI (24 h), PM2.5 (1 h), UV index, heat
  stress and the rain of the last 5 minutes near the house, with the
  official bands and the attribution. Setting: the house name (empty: the
  first located house in Singapore).
- **Button "Test the data sources"**: when each source last gave data, or its
  last error. It asks nothing itself.

## Configuration

| Field                      | Default | Role                                                                                                                                            |
| -------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| API key (optional)         | empty   | A free data.gov.sg key raises the rate limit. Kept by Gladys in its database, never shown again, sent only to data.gov.sg (`x-api-key` header). |
| Unhealthy air alerts (PSI) | on      | PSI alert above.                                                                                                                                |
| Heat stress alerts (WBGT)  | on      | Heat alert above.                                                                                                                               |

Place your house on the map in Gladys: the weather is computed for its
coordinates. A house outside Singapore gets a clear error.

**The API key is optional**: the integration works without one. If
data.gov.sg ever answers 401 or 403 to a call that carried your key, the key
is set aside and the integration goes on **without** it (lower rate limit);
the status says so. Another key is always tried (after a restart, only fingerprints remain:
one key in 65,536 passes for the refused one, press the button then). The same key is tried again
only after pressing "Test the data sources". Only two 8-bit fingerprints of
a refused key (salted) are kept in `/data`, never the key. A key with spaces
or control characters is ignored (status message).

## How often data.gov.sg is asked

- One call at a time, **2 seconds apart without a key** (5 calls per
  10 seconds; data.gov.sg allows 6), 1 second with a key (its limit is 12).
- Each source is asked again when NEA should have published its next value:
  its own time plus its period (stations: 5 min; two-hour forecast: 30 min;
  PSI, PM2.5, UV: 1 hour; heat stress: 15 min; 24-hour and four-day
  forecasts: 6 hours) plus 2 minutes, and **never sooner than 5 minutes**
  after its previous call, restarts included (the call time is written to
  `/data` before the call). Two exceptions, for a call that brought no
  data: after a 429 pause the source that got it goes first, and after a
  refused key the source is asked again at once without the key. An update that is late is checked again after
  5 min (stations), 10 min (two-hour), 15 min (hourly) or 1 hour (forecasts).
- **429** (rate limit): every call pauses, 60 s, then doubling up to 6 hours,
  longer when `Retry-After` asks; kept across restarts. **5xx**, a network
  failure, an answer that is not the weather service: only that source
  waits (5 min doubling up to 6 hours).
- The calls stop while Gladys is disconnected; a reconnection asks nothing
  sooner than planned.

## What is unknown, and stays unknown

- A value older than its limit (stations: 20 min; PSI and PM2.5: 3 hours; UV:
  2 hours; heat stress: 1 hour) is unknown: no last value is shown as current.
  Ages are measured on data.gov.sg's clock (`Date` header).
- Without a recent temperature, the weather request fails (the status says
  data.gov.sg sends no recent temperature); Gladys falls back on another
  provider if it has one.
- An empty answer, an HTML page, an error envelope or an unknown unit is a
  failure of that source, never "no rain" nor 0.
- A sky NEA describes in words this integration does not know is `unknown`.
  Haze ("Hazy", "Slightly Hazy") is shown as fog, the closest icon Gladys has.

## Status

- Connected, with the attribution: all fine.
- Connected, "refused the API key" or "invalid characters": running without
  a key.
- Not connected, "paused until …": data.gov.sg asked to slow down (429).
- Not connected, "does not answer": 3 failed calls in a row, or no recent
  temperature 5 minutes after the start.
- Not connected, "configuration could not be read": retried every 5 s,
  doubling up to 5 min.

## Data kept in `/data`

`state.json`: per source the last call time, the next planned call, the
last answer (the weather is served at once after a restart, judged by its
own data time), the 429 pause, the salted fingerprints of a refused key. A
file that cannot be read (permissions, I/O error) is never written over and
is read again every 10 seconds; meanwhile every source waits 5 minutes.
