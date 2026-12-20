// -----------------------------------------------------------------------------
// Entry point of the Singapore weather integration for Gladys Assistant
// (NEA datasets from data.gov.sg). SDK wiring only, the logic is in src/app.js.
//
// The GLADYS_* environment variables are injected by the Gladys supervisor
// and read by the SDK. /data is the one writable volume (SG_WEATHER_DATA_DIR
// overrides it for a local run).
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { createApp } from './src/app.js';
import { createFileStore } from './src/store.js';

const gladys = new GladysIntegration();
const clock = {
  now: () => Date.now(),
  monotonic: () => performance.now(),
  timers: { setTimeout, clearTimeout },
};
const store = createFileStore(process.env.SG_WEATHER_DATA_DIR || '/data', { logger });
const app = createApp({ gladys, clock, store, logger, fetchImpl: (...args) => fetch(...args) });

app.register();

gladys.handleShutdown(async (signal) => {
  logger.info(`Received ${signal} -> graceful shutdown`);
  await app.stop();
});

logger.info('Starting the Singapore weather integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
