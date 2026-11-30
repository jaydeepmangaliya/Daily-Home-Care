-- DailyHomeCare: Rich Carer Onboarding, Fixed Skills, Past Roles, Qualifications, Photo/Bio Moderation, and DPDP Private Fields.
-- Additive migration only.

CREATE TABLE IF NOT EXISTS skills (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name_en VARCHAR(80) NOT NULL,
  name_hi VARCHAR(80) NOT NULL,
  name_gu VARCHAR(80) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB;

INSERT IGNORE INTO skills (code, name_en, name_hi, name_gu) VALUES
  ('vital_signs', 'BP & Sugar Monitoring', 'बीपी और शुगर जांच', 'BP અને શુગર તપાસ'),
  ('medication_mgmt', 'Medication Reminders', 'दवा समय पर देना', 'દવા સમયસર આપવી'),
  ('mobility_assist', 'Walking & Mobility Support', 'चलने-फिरने में सहायता', 'ચાલવા-ફરવામાં મદદ'),
  ('post_surgery', 'Post-Surgery Recovery', 'सर्जरी के बाद देखभाल', 'સર્જરી પછીની સંભાળ'),
  ('dementia_care', 'Dementia & Alzheimer Care', 'डिमेंशिया देखभाल', 'ડિમેન્શિયા સંભાળ'),
  ('physiotherapy_assist', 'Physio Exercise Assist', 'फिजियो व्यायाम सहायता', 'ફિઝિયો કસરતમાં મદદ'),
  ('wound_dressing', 'Wound Dressing', 'घाव की पट्टी', 'ઘા પર પાટો'),
  ('feeding_assist', 'Feeding & Nutrition Care', 'भोजन और पोषण सहायता', 'ખોરાક અને પોષણ સહાય'),
  ('hygiene_care', 'Bathing & Personal Hygiene', 'स्नान और व्यक्तिगत स्वच्छता', 'સ્નાન અને વ્યક્તિગત સ્વચ્છતા'),
  ('night_vigil', 'Overnight Supervision', 'रात्रि देखभाल', 'રાત્રિ દેખરેખ'),
  ('wheelchair_transfer', 'Wheelchair & Bed Transfer', 'व्हीलचेयर सहायता', 'વ્હીલચેર સહાય'),
  ('stroke_rehab', 'Stroke Recovery Support', 'स्ट्रोक रिकवरी सहायता', 'સ્ટ્રોક રિકવરી સહાય'),
  ('oxygen_monitor', 'Oxygen / SpO2 Monitoring', 'ऑक्सीजन जांच', 'ઓક્સિજન તપાસ'),
  ('companionship', 'Elderly Companionship', 'बुज़ुर्गों का साथ', 'વડીલોનો સાથ');

CREATE TABLE IF NOT EXISTS carer_skills (
  carer_id BIGINT UNSIGNED NOT NULL,
  skill_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (carer_id, skill_id),
  CONSTRAINT fk_csk_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_csk_skill FOREIGN KEY (skill_id) REFERENCES skills(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS carer_past_roles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  carer_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(60) NOT NULL,
  place_type ENUM('hospital','clinic','home_care','nursing_home','ngo','other') NOT NULL DEFAULT 'home_care',
  years TINYINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cpr_carer (carer_id),
  CONSTRAINT fk_cpr_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS carer_qualifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  carer_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  institute VARCHAR(120) NOT NULL,
  year SMALLINT UNSIGNED NOT NULL,
  document_id BIGINT UNSIGNED NULL,
  verified TINYINT(1) NOT NULL DEFAULT 0,
  verified_at DATETIME NULL,
  reject_reason VARCHAR(200) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cq_carer (carer_id),
  CONSTRAINT fk_cq_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_cq_doc FOREIGN KEY (document_id) REFERENCES carer_documents(id) ON DELETE SET NULL
) ENGINE=InnoDB;

ALTER TABLE carer_profiles
  ADD COLUMN headline VARCHAR(60) NULL AFTER bio,
  ADD COLUMN pending_headline VARCHAR(60) NULL AFTER headline,
  ADD COLUMN pending_bio VARCHAR(300) NULL AFTER pending_headline,
  ADD COLUMN bio_status ENUM('none','pending','approved','rejected') NOT NULL DEFAULT 'none' AFTER pending_bio,
  ADD COLUMN bio_reject_reason VARCHAR(200) NULL AFTER bio_status,
  ADD COLUMN photo_file_key VARCHAR(255) NULL AFTER bio_reject_reason,
  ADD COLUMN photo_thumb_key VARCHAR(255) NULL AFTER photo_file_key,
  ADD COLUMN pending_photo_file_key VARCHAR(255) NULL AFTER photo_thumb_key,
  ADD COLUMN pending_photo_thumb_key VARCHAR(255) NULL AFTER pending_photo_file_key,
  ADD COLUMN photo_status ENUM('none','pending','approved','rejected') NOT NULL DEFAULT 'none' AFTER pending_photo_thumb_key,
  ADD COLUMN photo_reject_reason VARCHAR(200) NULL AFTER photo_status,
  ADD COLUMN service_area_name VARCHAR(80) NULL AFTER service_radius_km,
  ADD COLUMN verified_badges_json JSON NULL AFTER verified_at,
  ADD COLUMN onboarding_step TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER verified_badges_json,
  ADD COLUMN dob DATE NULL AFTER onboarding_step,
  ADD COLUMN references_json JSON NULL AFTER dob,
  ADD COLUMN emergency_contact_json JSON NULL AFTER references_json,
  ADD COLUMN rejected_at DATETIME NULL AFTER rejection_reason;

-- Backfill existing approved carers so their existing bio stays live
UPDATE carer_profiles
SET bio_status = 'approved'
WHERE verification_status = 'approved' AND bio IS NOT NULL AND bio_status = 'none';
