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

  // Ensure default launch city & 6 core services catalog exist on a fresh RDS database
  await exec(
    `INSERT INTO cities (id, name, state, center_lat, center_lng, default_radius_km)
     VALUES (1, 'Rajkot', 'Gujarat', 22.3039, 70.8022, 10.0)
     ON DUPLICATE KEY UPDATE name = VALUES(name)`,
  );

  const SERVICES = [
    ['nurse_visit', 'Nurse visit', 'नर्स विज़िट', 'નર્સ વિઝિટ', 'Qualified nurse visits for vitals, dressings and medicines', 30000, 80000, 1],
    ['physiotherapy', 'Physiotherapy', 'फिज़ियोथेरेपी', 'ફિઝિયોથેરાપી', 'Exercise and recovery sessions at home', 40000, 100000, 1],
    ['elderly_companion', 'Elderly companion', 'बुज़ुर्गों का साथी', 'વડીલ સાથી', 'Company, daily help, walks and reminders', 15000, 40000, 0],
    ['post_surgery_care', 'Post-surgery care', 'सर्जरी के बाद देखभाल', 'સર્જરી પછીની સંભાળ', 'Recovery support after hospital discharge', 30000, 70000, 1],
    ['baby_care', 'Baby care', 'शिशु देखभाल', 'બાળ સંભાળ', 'Newborn and infant care support', 15000, 40000, 0],
    ['night_shift_care', 'Night-shift care', 'रात की देखभाल', 'રાત્રિ સંભાળ', 'Overnight care and monitoring', 25000, 60000, 0],
  ] as const;

  for (const s of SERVICES) {
    await exec(
      `INSERT INTO services (code, name_en, name_hi, name_gu, description_en, min_rate_paise, max_rate_paise, is_clinical)
       VALUES (?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE name_en = VALUES(name_en), description_en = VALUES(description_en),
         min_rate_paise = VALUES(min_rate_paise), max_rate_paise = VALUES(max_rate_paise)`,
      s as any,
    );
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
