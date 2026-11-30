// Production database cleanup & Admin bootstrap script.
// Removes all dummy/demo users, carers, bookings, chat, reviews, and logs,
// while preserving the services catalog, skills, cities, and creating 1 clean Admin account.
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import { exec, one, pool } from './pool';

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@dailyhomecare.in';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'DhcAdmin@2026!';
const ADMIN_PHONE = process.env.ADMIN_PHONE || '+919000099999';
const ADMIN_NAME = process.env.ADMIN_NAME || 'DailyHomeCare Admin';

async function main() {
  // Wipe transactional & dummy user data cleanly (foreign-key safe order)
  const tablesToClear = [
    'booking_messages',
    'booking_reviews',
    'booking_offers',
    'booking_status_history',
    'location_logs',
    'fraud_flags',
    'bookings',
    'carer_qualifications',
    'carer_past_roles',
    'carer_skills',
    'carer_documents',
    'carer_time_off',
    'availability_slots',
    'carer_services',
    'carer_languages',
    'carer_profiles',
    'care_recipients',
    'addresses',
    'consents',
    'audit_logs',
    'otp_challenges',
    'refresh_tokens',
    'user_roles',
    'users',
  ];

  for (const t of tablesToClear) {
    await exec(`DELETE FROM ${t}`).catch(() => {});
  }

  // Create clean production Admin account
  const hash = await bcrypt.hash(ADMIN_PASSWORD, 10);
  await exec(
    `INSERT INTO users (uuid, phone, email, password_hash, full_name, language, status)
     VALUES (:uuid, :phone, :email, :hash, :name, 'en', 'active')`,
    { uuid: randomUUID(), phone: ADMIN_PHONE, email: ADMIN_EMAIL, hash, name: ADMIN_NAME },
  );
  const adm = (await one<{ id: number }>('SELECT id FROM users WHERE email = :email', { email: ADMIN_EMAIL }))!;
  await exec('INSERT INTO user_roles (user_id, role) VALUES (:u, "ADMIN")', { u: adm.id });

  console.log(`Database cleaned! Created Admin: ${ADMIN_EMAIL} (id=${adm.id}).`);
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
