import { createApp } from './app';
import { env } from './config/env';
import { logger } from './common/logger';
import { pool } from './db/pool';
import { startOfferExpiryJob } from './jobs/offerExpiry';
import { startLocationLogPurgeJob } from './jobs/locationLogPurge';
import { startRejectedFilesPurgeJob } from './jobs/rejectedFilesPurge';
import { attachWebSocketServer } from './realtime/hub';
import { attachTrackingSocketServer } from './modules/tracking/socket';

const app = createApp();
const stopExpiryJob = startOfferExpiryJob(15_000);
const stopPurgeJob = startLocationLogPurgeJob();
const stopRejectedPurgeJob = startRejectedFilesPurgeJob();
const server = app.listen(env.PORT, () =>
  logger.info(`DailyHomeCare API (${env.NODE_ENV}) listening on :${env.PORT}`),
);
const stopWs = attachWebSocketServer(server);
const stopTrackingIo = attachTrackingSocketServer(server);

const shutdown = () => {
  stopExpiryJob();
  stopPurgeJob();
  stopRejectedPurgeJob();
  stopWs();
  stopTrackingIo();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
