// Usage: ADMIN_PHONE=9XXXXXXXXX ADMIN_EMAIL=you@x.com ADMIN_PASSWORD='long-password' npm run create-admin
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { normalizeIndianPhone } from '../common/phone';
import { exec, one, pool } from './pool';

async function main() {
  const { ADMIN_PHONE, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_PHONE || !ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error('Set ADMIN_PHONE, ADMIN_EMAIL and ADMIN_PASSWORD');
  if (ADMIN_PASSWORD.length < 12) throw new Error('Admin password must be at least 12 characters');
  const phone = normalizeIndianPhone(ADMIN_PHONE);
  const hash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  await exec(`INSERT INTO users (uuid, phone, email, password_hash, full_name) VALUES (:u,:p,:e,:h,'Admin')
              ON DUPLICATE KEY UPDATE email = VALUES(email), password_hash = VALUES(password_hash)`,
    { u: randomUUID(), p: phone, e: ADMIN_EMAIL.toLowerCase(), h: hash });
  const u = (await one<any>('SELECT id FROM users WHERE phone = :p', { p: phone }))!;
  await exec('INSERT IGNORE INTO user_roles (user_id, role) VALUES (:u, "ADMIN")', { u: u.id });
  console.log('Admin ready:', ADMIN_EMAIL);
  await pool.end();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
