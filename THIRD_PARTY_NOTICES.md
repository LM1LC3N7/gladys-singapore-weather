# Third-party notices

Singapore – Weather for Gladys (gladys-singapore-weather)
Copyright 2026 the gladys-singapore-weather contributors, Apache License 2.0
(see LICENSE).

## Code

This product includes software adapted from:

- integration-template-js
  (https://github.com/GladysAssistant/integration-template-js), licensed
  under the Apache License 2.0: the GitHub workflows, the release script, the
  Dockerfile and the lint configuration.
- gladys-environment-canada
  (https://github.com/LM1LC3N7/gladys-environment-canada), licensed under the
  Apache License 2.0: src/sun.js and the structure of the weather provider.
- gladys-swiss-hydro and gladys-london-transit (same author, Apache License
  2.0): the bounded HTTP read, the mutation runner, the cover generator and
  the hygiene tests.
- gladys-testkit (same author, Apache License 2.0): test/kit/clock.mjs.

The only runtime dependency, @gladysassistant/integration-sdk, is licensed
under the Apache License 2.0.

## Data

The data shown by this product come from the National Environment Agency
(NEA) datasets on data.gov.sg (air temperature, relative humidity, wind speed
and direction, rainfall, 2-hour, 24-hour and 4-day weather forecasts, PSI,
PM2.5, UV index, WBGT), fetched at run time; none is bundled.

Contains information from the NEA weather and air quality datasets accessed
on {date} from data.gov.sg (https://data.gov.sg) which is made available
under the terms of the Singapore Open Data Licence version 1.0
(https://data.gov.sg/open-data-licence). The datasets are read at run time:
{date} is the date of the data shown, given in the integration status.

The datasets are provided "as is" and "as available", without warranty.
Their use here does not suggest any official status, nor that NEA, GovTech
or the Government of Singapore endorses this software. The licence grants no
right to trademarks or logos. NEA and its logo are or may be trademarks owned
by, licensed to or controlled by the National Environment Agency (NEA terms
of use, https://www.nea.gov.sg/terms-of-use); data.gov.sg and its logo are or
may be trademarks owned by, licensed to or controlled by the Singapore
Government (https://data.gov.sg/privacy-and-terms). None is used as a name or
a logo by this product.
