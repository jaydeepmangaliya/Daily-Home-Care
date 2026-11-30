import { logger } from '../common/logger';
import { expireDueOffers } from '../modules/bookings/service';

/**
 * Background worker: checks every 15 seconds for offers past expires_at,
 * marks them expired, and auto-offers to the next nearest eligible carer.
 */
export function startOfferExpiryJob(intervalMs = 15_000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const res = await expireDueOffers();
      if (res.expired > 0) logger.info({ expired: res.expired }, 'Expired offers advanced to next carer');
    } catch (err) {
      logger.error({ err }, 'Offer expiry job tick failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
