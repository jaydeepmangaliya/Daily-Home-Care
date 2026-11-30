// DEV/TEST DATA ONLY: 20 fake carers around Rajkot, 6 services, and one demo patient.
// Coordinates are approximate and the people are fictional.
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import sharp from 'sharp';
import { env } from '../config/env';
import { UPLOADS_ROOT } from '../common/uploads';
import { PHOTOS_ROOT } from '../modules/carer/photo';
import { generateUniqueCaregiverSlug } from '../modules/carer/slug';
import { exec, one, pool, query } from './pool';

if (env.NODE_ENV === 'production') { console.error('Refusing to seed production.'); process.exit(1); }

const SERVICES = [
  ['nurse_visit', 'Nurse visit', 'नर्स विज़िट', 'નર્સ વિઝિટ', 'Qualified nurse visits for vitals, dressings and medicines', 30000, 80000, 1],
  ['physiotherapy', 'Physiotherapy', 'फिज़ियोथेरेपी', 'ફિઝિયોથેરાપી', 'Exercise and recovery sessions at home', 40000, 100000, 1],
  ['elderly_companion', 'Elderly companion', 'बुज़ुर्गों का साथी', 'વડીલ સાથી', 'Company, daily help, walks and reminders', 15000, 40000, 0],
  ['post_surgery_care', 'Post-surgery care', 'सर्जरी के बाद देखभाल', 'સર્જરી પછીની સંભાળ', 'Recovery support after hospital discharge', 30000, 70000, 1],
  ['baby_care', 'Baby care', 'शिशु देखभाल', 'બાળ સંભાળ', 'Newborn and infant care support', 15000, 40000, 0],
  ['night_shift_care', 'Night-shift care', 'रात की देखभाल', 'રાત્રિ સંભાળ', 'Overnight care and monitoring', 25000, 60000, 0],
] as const;

const AREAS: [string, number, number][] = [
  ['Race Course', 22.2985, 70.7890], ['Kalawad Road', 22.2840, 70.7700], ['University Road', 22.2800, 70.7480],
  ['Raiya Road', 22.2755, 70.7920], ['Mavdi', 22.2650, 70.7700], ['150 Feet Ring Road', 22.3050, 70.7600],
  ['Yagnik Road', 22.3010, 70.7930], ['Gondal Road', 22.2830, 70.8100], ['Bhaktinagar', 22.2920, 70.8130],
  ['Morbi Road', 22.3230, 70.7870], ['Kothariya', 22.2530, 70.8180], ['Jamnagar Road', 22.3100, 70.7200],
  ['Madhapar', 22.3170, 70.7420], ['Aji Dam area', 22.2900, 70.8470], ['Panchnath', 22.3050, 70.8030],
  ['Sadar Bazaar', 22.3020, 70.8010], ['Nana Mava', 22.2950, 70.7650], ['Raiya Circle', 22.2700, 70.7950],
  ['Amin Marg', 22.3080, 70.7750], ['Laxminagar', 22.3140, 70.7960],
];

type C = { name: string; g: 'male' | 'female'; exp: number; rating: number; count: number; rate: number; radius: number;
           langs: string[]; svcs: string[]; avail: 'A' | 'B' | 'C' | 'D'; status: 'approved' | 'pending' | 'suspended'; online?: boolean };
const CARERS: C[] = [
  { name: 'Meena Patel', g: 'female', exp: 6, rating: 4.8, count: 56, rate: 30000, radius: 8, langs: ['gu', 'hi'], svcs: ['elderly_companion', 'post_surgery_care'], avail: 'A', status: 'approved', online: true },
  { name: 'Hetal Joshi', g: 'female', exp: 4, rating: 4.6, count: 31, rate: 28000, radius: 7, langs: ['gu', 'hi', 'en'], svcs: ['elderly_companion', 'baby_care'], avail: 'B', status: 'approved', online: true },
  { name: 'Ramesh Solanki', g: 'male', exp: 8, rating: 4.9, count: 88, rate: 55000, radius: 10, langs: ['gu', 'hi'], svcs: ['physiotherapy', 'post_surgery_care'], avail: 'A', status: 'approved' },
  { name: 'Kinjal Mehta', g: 'female', exp: 10, rating: 4.7, count: 64, rate: 60000, radius: 9, langs: ['gu', 'en'], svcs: ['nurse_visit', 'post_surgery_care'], avail: 'C', status: 'approved', online: true },
  { name: 'Dipak Rathod', g: 'male', exp: 3, rating: 4.3, count: 12, rate: 22000, radius: 6, langs: ['gu'], svcs: ['elderly_companion'], avail: 'B', status: 'approved' },
  { name: 'Pooja Vyas', g: 'female', exp: 5, rating: 4.5, count: 40, rate: 26000, radius: 8, langs: ['gu', 'hi'], svcs: ['baby_care', 'elderly_companion'], avail: 'A', status: 'approved' },
  { name: 'Sunita Chauhan', g: 'female', exp: 7, rating: 4.4, count: 27, rate: 35000, radius: 10, langs: ['hi', 'gu'], svcs: ['night_shift_care', 'elderly_companion'], avail: 'D', status: 'approved', online: true },
  { name: 'Jignesh Makwana', g: 'male', exp: 9, rating: 4.8, count: 71, rate: 70000, radius: 12, langs: ['gu', 'hi', 'en'], svcs: ['physiotherapy'], avail: 'C', status: 'approved' },
  { name: 'Bhavna Trivedi', g: 'female', exp: 12, rating: 4.9, count: 102, rate: 65000, radius: 10, langs: ['gu', 'hi', 'en'], svcs: ['nurse_visit', 'night_shift_care'], avail: 'D', status: 'approved' },
  { name: 'Nilesh Parmar', g: 'male', exp: 2, rating: 4.0, count: 6, rate: 20000, radius: 5, langs: ['gu'], svcs: ['elderly_companion'], avail: 'A', status: 'approved' },
  { name: 'Rekha Dave', g: 'female', exp: 6, rating: 4.6, count: 38, rate: 32000, radius: 8, langs: ['gu', 'hi'], svcs: ['post_surgery_care', 'elderly_companion'], avail: 'B', status: 'approved' },
  { name: 'Alpa Shah', g: 'female', exp: 3, rating: 4.2, count: 14, rate: 24000, radius: 6, langs: ['gu', 'en'], svcs: ['baby_care'], avail: 'A', status: 'approved' },
  { name: 'Vijay Gohil', g: 'male', exp: 5, rating: 4.5, count: 33, rate: 45000, radius: 9, langs: ['gu', 'hi'], svcs: ['physiotherapy', 'elderly_companion'], avail: 'B', status: 'approved' },
  { name: 'Manisha Bhatt', g: 'female', exp: 8, rating: 4.7, count: 59, rate: 58000, radius: 11, langs: ['gu', 'hi', 'en'], svcs: ['nurse_visit'], avail: 'A', status: 'approved' },
  { name: 'Harsh Dobariya', g: 'male', exp: 1, rating: 0, count: 0, rate: 18000, radius: 5, langs: ['gu', 'hi'], svcs: ['elderly_companion'], avail: 'B', status: 'approved' },
  { name: 'Geeta Kotak', g: 'female', exp: 11, rating: 4.8, count: 94, rate: 40000, radius: 10, langs: ['gu', 'hi'], svcs: ['elderly_companion', 'night_shift_care', 'post_surgery_care'], avail: 'B', status: 'approved' },
  { name: 'Prakash Jadeja', g: 'male', exp: 4, rating: 4.1, count: 19, rate: 27000, radius: 7, langs: ['gu'], svcs: ['elderly_companion', 'night_shift_care'], avail: 'D', status: 'approved' },
  { name: 'Komal Sheth', g: 'female', exp: 5, rating: 4.6, count: 35, rate: 29000, radius: 8, langs: ['gu', 'hi', 'en'], svcs: ['baby_care', 'elderly_companion'], avail: 'C', status: 'approved' },
  { name: 'Anita Rabari', g: 'female', exp: 2, rating: 0, count: 0, rate: 21000, radius: 6, langs: ['gu'], svcs: ['elderly_companion'], avail: 'A', status: 'pending' },
  { name: 'Mahesh Zala', g: 'male', exp: 7, rating: 3.2, count: 22, rate: 30000, radius: 8, langs: ['gu', 'hi'], svcs: ['elderly_companion'], avail: 'B', status: 'suspended' },
];

const SLOTS: Record<C['avail'], [number, string, string][]> = {
  A: [1, 2, 3, 4, 5, 6].map((d) => [d, '08:00:00', '20:00:00'] as [number, string, string]),
  B: [0, 1, 2, 3, 4, 5, 6].map((d) => [d, '06:00:00', '22:00:00'] as [number, string, string]),
  C: [1, 2, 3, 4, 5].map((d) => [d, '09:00:00', '17:00:00'] as [number, string, string]),
  D: [0, 1, 2, 3, 4, 5, 6].flatMap((d) => [[d, '20:00:00', '23:59:59'], [d, '00:00:00', '07:00:00']] as [number, string, string][]),
};

async function main() {
  // Ensure seeded demo carer avatar JPEG files exist so approved demo carer photo URLs render cleanly.
  const seedPhotoDir = path.join(PHOTOS_ROOT, 'seed');
  fs.mkdirSync(seedPhotoDir, { recursive: true });
  const seedFull = path.join(seedPhotoDir, 'demo-carer.jpg');
  const seedThumb = path.join(seedPhotoDir, 'demo-carer-thumb.jpg');
  if (!fs.existsSync(seedFull) || !fs.existsSync(seedThumb)) {
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
        <rect width="800" height="800" fill="#E6F4F1"/>
        <circle cx="400" cy="300" r="140" fill="#0D7A63" opacity="0.22"/>
        <path d="M160 720 C160 540 640 540 640 720" fill="#0D7A63" opacity="0.22"/>
      </svg>`,
    );
    await sharp(svg).resize(800, 800).jpeg({ quality: 82 }).toFile(seedFull);
    await sharp(svg).resize(200, 200).jpeg({ quality: 80 }).toFile(seedThumb);
  }

  await exec(`INSERT INTO cities (id, name, state, center_lat, center_lng, default_radius_km)
              VALUES (1, 'Rajkot', 'Gujarat', 22.3039, 70.8022, 10.0)
              ON DUPLICATE KEY UPDATE name = VALUES(name)`);

  for (const s of SERVICES) {
    await exec(`INSERT INTO services (code, name_en, name_hi, name_gu, description_en, min_rate_paise, max_rate_paise, is_clinical)
                VALUES (?,?,?,?,?,?,?,?)
                ON DUPLICATE KEY UPDATE name_en = VALUES(name_en), name_hi = VALUES(name_hi), name_gu = VALUES(name_gu),
                  description_en = VALUES(description_en), min_rate_paise = VALUES(min_rate_paise), max_rate_paise = VALUES(max_rate_paise)`, s as any);
  }
  const svcRows = await query<{ id: number; code: string }>('SELECT id, code FROM services');
  const svcId = Object.fromEntries(svcRows.map((s) => [s.code, s.id]));

  for (let i = 0; i < CARERS.length; i++) {
    const c = CARERS[i];
    const [, lat, lng] = AREAS[i];
    const phone = `+9190000000${String(i + 1).padStart(2, '0')}`;
    await exec('INSERT IGNORE INTO users (uuid, phone, full_name, gender, language) VALUES (?,?,?,?,?)',
      [randomUUID(), phone, c.name, c.g, 'gu'] as any);
    const u = (await one<any>('SELECT id FROM users WHERE phone = :p', { p: phone }))!;
    await exec('INSERT IGNORE INTO user_roles (user_id, role) VALUES (:u, "CARER")', { u: u.id });

    // Online carers get a "live" location a little away from home (fresh for 5 min after seeding).
    const live = c.online ? { lat: lat + 0.004, lng: lng + 0.003 } : { lat: null, lng: null };
    const headline = `${c.exp}+ yrs experienced home caregiver in Rajkot`;
    const isApproved = c.status === 'approved';
    const existingSlug = await one<{ slug: string | null }>('SELECT slug FROM carer_profiles WHERE user_id = :u', { u: u.id });
    const slug = existingSlug?.slug || (await generateUniqueCaregiverSlug(c.name));
    await exec(
      `INSERT INTO carer_profiles (user_id, slug, headline, bio, bio_status, service_area_name, verified_badges_json,
         photo_status, photo_file_key, photo_thumb_key, experience_years, home_lat, home_lng, live_lat, live_lng, last_location_at,
         service_radius_km, is_online, verification_status, verified_at, rating_avg, rating_count, jobs_completed, avg_response_min, onboarding_step)
       VALUES (:u, :slug, :headline, :bio, :bioStatus, :areaName, :badges, :photoStatus, :photoKey, :thumbKey, :exp, :lat, :lng, :llat, :llng, :lat_at, :radius, :online, :status, :verified_at, :rating, :count, :count, 4, 5)
       ON DUPLICATE KEY UPDATE slug = COALESCE(slug, VALUES(slug)), headline = VALUES(headline), bio_status = VALUES(bio_status), service_area_name = VALUES(service_area_name),
         verified_badges_json = VALUES(verified_badges_json), photo_status = VALUES(photo_status),
         photo_file_key = VALUES(photo_file_key), photo_thumb_key = VALUES(photo_thumb_key),
         home_lat = VALUES(home_lat), home_lng = VALUES(home_lng), live_lat = VALUES(live_lat), live_lng = VALUES(live_lng),
         last_location_at = VALUES(last_location_at), is_online = VALUES(is_online), verification_status = VALUES(verification_status),
         rating_avg = VALUES(rating_avg), rating_count = VALUES(rating_count), service_radius_km = VALUES(service_radius_km), avg_response_min = VALUES(avg_response_min)`,
      {
        u: u.id,
        slug,
        headline,
        bio: `Compassionate home caregiver based near ${AREAS[i][0]}, Rajkot with ${c.exp} years of hands-on patient care.`,
        bioStatus: isApproved ? 'approved' : 'pending',
        areaName: `${AREAS[i][0]}, Rajkot`,
        badges: isApproved ? JSON.stringify(['id_verified', 'cert_verified']) : null,
        photoStatus: isApproved ? 'approved' : 'none',
        photoKey: isApproved ? 'seed/demo-carer.jpg' : null,
        thumbKey: isApproved ? 'seed/demo-carer-thumb.jpg' : null,
        exp: c.exp,
        lat,
        lng,
        llat: live.lat,
        llng: live.lng,
        lat_at: c.online ? new Date() : null,
        radius: c.radius,
        online: c.online ? 1 : 0,
        status: c.status,
        verified_at: isApproved ? new Date() : null,
        rating: c.rating,
        count: c.count,
      },
    );

    await exec('DELETE FROM carer_languages WHERE carer_id = :u', { u: u.id });
    for (const l of c.langs) await exec('INSERT INTO carer_languages VALUES (:u, :l)', { u: u.id, l });
    await exec('DELETE FROM carer_services WHERE carer_id = :u', { u: u.id });
    for (const s of c.svcs) await exec('INSERT INTO carer_services VALUES (:u, :s, :r)', { u: u.id, s: svcId[s], r: c.rate });
    await exec('DELETE FROM availability_slots WHERE carer_id = :u', { u: u.id });
    for (const [wd, st, en] of SLOTS[c.avail]) await exec('INSERT INTO availability_slots (carer_id, weekday, start_time, end_time) VALUES (:u,:w,:s,:e)', { u: u.id, w: wd, s: st, e: en });

    // Seed skills, a past role, and a verified qualification for approved demo carers so completeness = 100%.
    if (isApproved) {
      const skillRows = await query<{ id: number }>('SELECT id FROM skills WHERE is_active = 1 ORDER BY id LIMIT 3');
      await exec('DELETE FROM carer_skills WHERE carer_id = :u', { u: u.id });
      for (const sk of skillRows) {
        await exec('INSERT IGNORE INTO carer_skills (carer_id, skill_id) VALUES (:u, :s)', { u: u.id, s: sk.id });
      }
      const existingRoles = await one<{ c: number }>('SELECT COUNT(*) AS c FROM carer_past_roles WHERE carer_id = :u', { u: u.id });
      if (!existingRoles || Number(existingRoles.c) === 0) {
        await exec(
          `INSERT INTO carer_past_roles (carer_id, title, place_type, years) VALUES (:u, 'Home Care Attendant', 'home_care', :y)`,
          { u: u.id, y: Math.max(1, Math.min(c.exp, 10)) },
        );
      }
      const existingQuals = await one<{ c: number }>('SELECT COUNT(*) AS c FROM carer_qualifications WHERE carer_id = :u', { u: u.id });
      if (!existingQuals || Number(existingQuals.c) === 0) {
        await exec(
          `INSERT INTO carer_qualifications (uuid, carer_id, name, institute, year, verified, verified_at)
           VALUES (:uuid, :u, 'Certified Home Care Aide', 'Gujarat Healthcare Training Institute', 2021, 1, UTC_TIMESTAMP())`,
          { uuid: randomUUID(), u: u.id },
        );
      }
    }

    // Seed sample KYC documents for the pending demo carer (Anita Rabari) so Admin can inspect & review them immediately.
    if (c.status === 'pending') {
      await exec('UPDATE carer_profiles SET submitted_at = COALESCE(submitted_at, UTC_TIMESTAMP()) WHERE user_id = :u', { u: u.id });
      const existingDocs = await one<{ c: number }>('SELECT COUNT(*) AS c FROM carer_documents WHERE carer_id = :u', { u: u.id });
      if (!existingDocs || Number(existingDocs.c) === 0) {
        const assetsDir = path.resolve(__dirname, 'assets');
        const samples: { file: string; docType: 'aadhaar' | 'certificate'; idLast4: string | null; originalName: string; mime: string }[] = [
          { file: 'sample-masked-aadhaar.png', docType: 'aadhaar', idLast4: '4321', originalName: 'anita-masked-aadhaar.png', mime: 'image/png' },
          { file: 'sample-care-certificate.pdf', docType: 'certificate', idLast4: null, originalName: 'anita-homecare-certificate.pdf', mime: 'application/pdf' },
        ];
        const destDir = path.join(UPLOADS_ROOT, String(u.id));
        fs.mkdirSync(destDir, { recursive: true });
        for (const s of samples) {
          const src = path.join(assetsDir, s.file);
          if (!fs.existsSync(src)) continue;
          const buf = fs.readFileSync(src);
          const ext = path.extname(s.file);
          const destName = `${randomUUID()}${ext}`;
          fs.writeFileSync(path.join(destDir, destName), buf);
          await exec(
            `INSERT INTO carer_documents (uuid, carer_id, doc_type, id_last4, original_name, mime_type, size_bytes, file_key, status)
             VALUES (:uuid, :cid, :type, :last4, :orig, :mime, :size, :key, 'pending')`,
            {
              uuid: randomUUID(), cid: u.id, type: s.docType, last4: s.idLast4,
              orig: s.originalName, mime: s.mime, size: buf.length, key: `${u.id}/${destName}`,
            },
          );
        }
      }
    }
  }

  // Demo patient with one saved address (Kalawad Road, Rajkot).
  const pPhone = '+919999900001';
  await exec('INSERT IGNORE INTO users (uuid, phone, full_name, gender, language) VALUES (?,?,?,?,?)', [randomUUID(), pPhone, 'Ramesh Patel', 'male', 'en'] as any);
  const p = (await one<any>('SELECT id FROM users WHERE phone = :p', { p: pPhone }))!;
  await exec('INSERT IGNORE INTO user_roles (user_id, role) VALUES (:u, "PATIENT")', { u: p.id });
  if (!(await one('SELECT id FROM addresses WHERE user_id = :u', { u: p.id }))) {
    await exec(`INSERT INTO addresses (uuid, user_id, label, line1, area, city_id, pincode, lat, lng)
                VALUES (:uuid, :u, 'Home', 'Flat 402, Shiv Residency, Kalawad Road, Rajkot', 'Kalawad Road, Rajkot', 1, '360005', 22.2900, 70.7700)`, { uuid: randomUUID(), u: p.id });
  } else {
    await exec(`UPDATE addresses SET area = 'Kalawad Road, Rajkot' WHERE user_id = :u AND area IS NULL`, { u: p.id });
  }

  // Dev/test-only demo admin (never seeded in production).
  const aPhone = '+919999900099';
  const aEmail = 'admin@dailyhomecare.local';
  const aHash = await bcrypt.hash('AdminDemo1234!', 10);
  await exec(
    `INSERT INTO users (uuid, phone, email, password_hash, full_name, language)
     VALUES (:u, :p, :e, :h, 'Rajkot Ops Admin', 'en')
     ON DUPLICATE KEY UPDATE email = VALUES(email), password_hash = VALUES(password_hash)`,
    { u: randomUUID(), p: aPhone, e: aEmail, h: aHash },
  );
  const adm = (await one<any>('SELECT id FROM users WHERE phone = :p', { p: aPhone }))!;
  await exec('INSERT IGNORE INTO user_roles (user_id, role) VALUES (:u, "ADMIN")', { u: adm.id });

  console.log(`Seeded: 6 services, ${CARERS.length} caregivers (1 pending, 1 suspended), demo patient ${pPhone}, demo admin ${aEmail}.`);
  console.log('Note: caregivers marked online have a live location that stays "fresh" for 5 minutes. Re-run `npm run seed` to refresh it for emergency tests.');
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
