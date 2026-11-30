import { logger } from '../common/logger';
import { purgeExpiredLocationLogs } from '../modules/tracking/service';

/**
 * Background retention job: purges carer_location_log rows older than 90 days (DPDP data minimization).
 */
export function startLocationLogPurgeJob(intervalMs = 60 * 60 * 1000, retentionDays = 90) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const res = await purgeExpiredLocationLogs(retentionDays);
      if (res.deleted > 0) logger.info({ deleted: res.deleted, retentionDays }, 'Purged expired carer_location_log rows');
    } catch (err) {
      logger.error({ err }, 'Location log purge job failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
