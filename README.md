# Singapore – Weather for Gladys Assistant

Weather provider for [Gladys Assistant](https://gladysassistant.com) (5.3 or
later) from the open data of Singapore's National Environment Agency (NEA),
served by data.gov.sg: temperature, humidity, wind, two-hour, 24-hour and
four-day forecasts, PSI, PM2.5, UV index and heat stress (WBGT), with
unhealthy-air and heat alerts for the core's weather-alert scene trigger.
No account needed; an API key is optional.

> **Not yet tested in a real Gladys** (the API was called live from the
> development machine). Documentation: [English](docs/en.md) ·
> [Français](docs/fr.md).

Unofficial integration: not affiliated with, nor endorsed by, NEA, GovTech or
the Government of Singapore. NEA and its logo are or may be trademarks owned
by, licensed to or controlled by the National Environment Agency (NEA terms of
use); data.gov.sg and its logo are or may be trademarks owned by, licensed to
or controlled by the Singapore Government (data.gov.sg terms of use). None is
used as a name or a logo here.

**Attribution**: contains information from the NEA weather and air quality
datasets accessed on {date} (the date shown in the integration status) from
data.gov.sg which is made available under the terms of the
[Singapore Open Data Licence version 1.0](https://data.gov.sg/open-data-licence)
(https://data.gov.sg/open-data-licence).

## Development

```bash
npm install
npm test               # node --test (no network: fake data.gov.sg, virtual clock)
npm run lint
npm run format:check
npm run cover          # regenerates cover.png
node scripts/mutants.mjs   # mutation check of the guards (slow, one at a time)
```

Licence: Apache-2.0 (see [LICENSE](LICENSE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
