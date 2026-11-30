-- DailyHomeCare: initial schema (MySQL 8+)
-- Money = paise (BIGINT). Times = UTC. Public IDs = uuid.

CREATE TABLE users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  phone VARCHAR(15) NOT NULL UNIQUE,
  email VARCHAR(255) NULL UNIQUE,
  password_hash VARCHAR(255) NULL,
  full_name VARCHAR(120) NULL,
  gender ENUM('male','female','other') NULL,
  dob DATE NULL,
  photo_url VARCHAR(500) NULL,
  language ENUM('en','hi','gu') NOT NULL DEFAULT 'en',
  status ENUM('active','blocked','deleted') NOT NULL DEFAULT 'active',
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE user_roles (
  user_id BIGINT UNSIGNED NOT NULL,
  role ENUM('PATIENT','FAMILY','CARER','ADMIN','SUPPORT','AGENCY','PARTNER') NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, role),
  CONSTRAINT fk_ur_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE otp_codes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id CHAR(36) NOT NULL UNIQUE,
  phone VARCHAR(15) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  purpose VARCHAR(20) NOT NULL DEFAULT 'login',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_otp_phone_created (phone, created_at)
) ENGINE=InnoDB;

CREATE TABLE otp_lockouts (
  phone VARCHAR(15) PRIMARY KEY,
  locked_until DATETIME NOT NULL
) ENGINE=InnoDB;

CREATE TABLE refresh_tokens (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  family_id CHAR(36) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  device_id VARCHAR(100) NULL,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  replaced_by CHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_rt_user (user_id),
  INDEX idx_rt_family (family_id),
  CONSTRAINT fk_rt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE consents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  type ENUM('terms','privacy','health_data','location','marketing') NOT NULL,
  version VARCHAR(20) NOT NULL,
  granted TINYINT(1) NOT NULL,
  ip VARCHAR(64) NULL,
  device VARCHAR(100) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_consent_user (user_id, type, created_at),
  CONSTRAINT fk_consent_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE cities (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  state VARCHAR(80) NOT NULL,
  center_lat DECIMAL(9,6) NOT NULL,
  center_lng DECIMAL(9,6) NOT NULL,
  default_radius_km DECIMAL(4,1) NOT NULL DEFAULT 10.0,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB;

CREATE TABLE services (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name_en VARCHAR(100) NOT NULL,
  name_hi VARCHAR(100) NOT NULL,
  name_gu VARCHAR(100) NOT NULL,
  description_en VARCHAR(300) NULL,
  min_rate_paise INT UNSIGNED NOT NULL,
  max_rate_paise INT UNSIGNED NOT NULL,
  is_clinical TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB;

CREATE TABLE addresses (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  label VARCHAR(40) NOT NULL,
  line1 VARCHAR(200) NOT NULL,
  line2 VARCHAR(200) NULL,
  landmark VARCHAR(120) NULL,
  city_id INT UNSIGNED NULL,
  pincode CHAR(6) NULL,
  lat DECIMAL(9,6) NOT NULL,
  lng DECIMAL(9,6) NOT NULL,
  deleted_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_addr_user (user_id),
  CONSTRAINT fk_addr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_addr_city FOREIGN KEY (city_id) REFERENCES cities(id)
) ENGINE=InnoDB;

CREATE TABLE care_recipients (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  dob DATE NULL,
  gender ENUM('male','female','other') NULL,
  relation VARCHAR(40) NOT NULL DEFAULT 'self',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rec_owner FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE carer_profiles (
  user_id BIGINT UNSIGNED PRIMARY KEY,
  bio VARCHAR(1000) NULL,
  experience_years TINYINT UNSIGNED NOT NULL DEFAULT 0,
  -- Home location (used for future bookings)
  home_lat DECIMAL(9,6) NOT NULL,
  home_lng DECIMAL(9,6) NOT NULL,
  -- Live location (used for "now" / emergency bookings; set only while online)
  live_lat DECIMAL(9,6) NULL,
  live_lng DECIMAL(9,6) NULL,
  last_location_at DATETIME NULL,
  service_radius_km DECIMAL(4,1) NOT NULL DEFAULT 8.0,
  is_online TINYINT(1) NOT NULL DEFAULT 0,
  verification_status ENUM('draft','pending','approved','rejected','suspended') NOT NULL DEFAULT 'draft',
  verified_at DATETIME NULL,
  level ENUM('bronze','silver','gold') NOT NULL DEFAULT 'bronze',
  rating_avg DECIMAL(3,2) NOT NULL DEFAULT 0,
  rating_count INT UNSIGNED NOT NULL DEFAULT 0,
  jobs_completed INT UNSIGNED NOT NULL DEFAULT 0,
  -- Map-aware column, reserved for the scale-up path (SPATIAL INDEX). SRID 4326 is latitude-first.
  home_location POINT GENERATED ALWAYS AS (ST_SRID(POINT(home_lat, home_lng), 4326)) STORED NOT NULL SRID 4326,
  SPATIAL INDEX sp_carer_home (home_location),
  INDEX idx_carer_search (verification_status, is_online),
  INDEX idx_carer_home_ll (home_lat, home_lng),
  CONSTRAINT fk_cp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE carer_languages (
  carer_id BIGINT UNSIGNED NOT NULL,
  language_code VARCHAR(5) NOT NULL,
  PRIMARY KEY (carer_id, language_code),
  CONSTRAINT fk_cl_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE carer_services (
  carer_id BIGINT UNSIGNED NOT NULL,
  service_id INT UNSIGNED NOT NULL,
  hourly_rate_paise INT UNSIGNED NOT NULL,
  PRIMARY KEY (carer_id, service_id),
  CONSTRAINT fk_cs_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_cs_service FOREIGN KEY (service_id) REFERENCES services(id)
) ENGINE=InnoDB;

CREATE TABLE availability_slots (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  carer_id BIGINT UNSIGNED NOT NULL,
  weekday TINYINT UNSIGNED NOT NULL,           -- 0=Sunday ... 6=Saturday (IST)
  start_time TIME NOT NULL,                    -- IST wall-clock
  end_time TIME NOT NULL,
  INDEX idx_av (carer_id, weekday),
  CONSTRAINT fk_av_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE carer_time_off (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  carer_id BIGINT UNSIGNED NOT NULL,
  start_at DATETIME NOT NULL,
  end_at DATETIME NOT NULL,
  reason VARCHAR(200) NULL,
  INDEX idx_to (carer_id, start_at, end_at),
  CONSTRAINT fk_to_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Needed now so search can exclude carers that already have an overlapping booking.
CREATE TABLE bookings (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  customer_user_id BIGINT UNSIGNED NOT NULL,
  recipient_id BIGINT UNSIGNED NULL,
  address_id BIGINT UNSIGNED NULL,
  carer_id BIGINT UNSIGNED NULL,
  service_id INT UNSIGNED NOT NULL,
  start_at DATETIME NOT NULL,
  end_at DATETIME NOT NULL,
  status ENUM('requested','accepted','on_the_way','in_progress','completed','cancelled','expired') NOT NULL DEFAULT 'requested',
  is_emergency TINYINT(1) NOT NULL DEFAULT 0,
  total_paise BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_b_carer_time (carer_id, start_at, end_at, status),
  INDEX idx_b_customer (customer_user_id, start_at),
  INDEX idx_b_status_time (status, start_at),
  CONSTRAINT fk_b_customer FOREIGN KEY (customer_user_id) REFERENCES users(id),
  CONSTRAINT fk_b_service FOREIGN KEY (service_id) REFERENCES services(id)
) ENGINE=InnoDB;
