import 'dotenv/config';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().default(3306),
  DB_USER: z.string().default('root'),
  DB_PASSWORD: z.string().default(''),
  DB_NAME: z.string().default('dailyhomecare'),
  DB_SSL: bool.default(false),
  DB_SSL_CA: z.string().trim().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  OTP_PEPPER: z.string().min(16, 'OTP_PEPPER must be at least 16 characters'),
  OTP_DEV_MODE: bool.default(false),
  MAX_SEARCH_KM: z.coerce.number().default(10),
  GOOGLE_MAPS_KEY: z.string().trim().optional(),
  ROUTING_PROVIDER: z.enum(['google', 'osrm', 'fallback']).optional(),
  REDIS_URL: z.string().trim().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:\n', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const env = parsed.data;

if (env.NODE_ENV === 'production') {
  if (env.OTP_DEV_MODE) {
    console.warn('WARNING: OTP_DEV_MODE is enabled in production (SMS gateway not configured yet).');
  }
  if (/change-me/.test(env.JWT_SECRET) || /change-me/.test(env.OTP_PEPPER)) {
    console.error('Default secrets are not allowed in production'); process.exit(1);
  }
}
