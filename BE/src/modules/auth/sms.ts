import { logger } from '../../common/logger';
import { env } from '../../config/env';

export interface SmsProvider { sendOtp(phone: string, code: string): Promise<void> }

/** Dev provider: prints the OTP. Replace with MSG91/Gupshup (DLT-registered template) for test/production. */
class ConsoleSms implements SmsProvider {
  async sendOtp(phone: string, code: string) {
    if (env.OTP_DEV_MODE) logger.info(`[DEV OTP] ${phone} -> ${code}`);
  }
}

let provider: SmsProvider = new ConsoleSms();
export const getSmsProvider = () => provider;
export const setSmsProvider = (p: SmsProvider) => { provider = p; };
