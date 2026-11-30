import pino from 'pino';
import { env } from '../config/env';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  // Never log secrets, tokens, OTPs or medical data.
  redact: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.otp', '*.refreshToken', '*.accessToken'],
});
