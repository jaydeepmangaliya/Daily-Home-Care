-- DailyHomeCare: bookings, offers, status history, carer documents, and admin audit logs.

ALTER TABLE addresses
  ADD COLUMN area VARCHAR(100) NULL AFTER landmark;

ALTER TABLE carer_profiles
  ADD COLUMN rejection_reason VARCHAR(300) NULL AFTER verified_at,
  ADD COLUMN verification_checklist JSON NULL AFTER rejection_reason,
  ADD COLUMN submitted_at DATETIME NULL AFTER verification_checklist,
  ADD COLUMN reviewed_by BIGINT UNSIGNED NULL AFTER submitted_at;

ALTER TABLE bookings
  ADD COLUMN duration_min INT UNSIGNED NOT NULL DEFAULT 120 AFTER end_at,
  ADD COLUMN booking_mode ENUM('direct','nearest') NOT NULL DEFAULT 'nearest' AFTER status,
  ADD COLUMN offer_round TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER booking_mode,
  ADD COLUMN surge_pct TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER is_emergency,
  ADD COLUMN hourly_rate_paise BIGINT NOT NULL DEFAULT 0 AFTER surge_pct,
  ADD COLUMN service_paise BIGINT NOT NULL DEFAULT 0 AFTER hourly_rate_paise,
  ADD COLUMN surge_paise BIGINT NOT NULL DEFAULT 0 AFTER service_paise,
  ADD COLUMN commission_pct TINYINT UNSIGNED NOT NULL DEFAULT 20 AFTER total_paise,
  ADD COLUMN commission_paise BIGINT NOT NULL DEFAULT 0 AFTER commission_pct,
  ADD COLUMN carer_earning_paise BIGINT NOT NULL DEFAULT 0 AFTER commission_paise,
  ADD COLUMN payment_mode ENUM('test_online','cash') NOT NULL DEFAULT 'test_online' AFTER carer_earning_paise,
  ADD COLUMN payment_status ENUM('pending','test_paid','cash_due','cash_collected','refunded') NOT NULL DEFAULT 'pending' AFTER payment_mode,
  ADD COLUMN cancelled_by ENUM('customer','carer','admin','system') NULL AFTER payment_status,
  ADD COLUMN cancel_reason VARCHAR(300) NULL AFTER cancelled_by,
  ADD COLUMN cancel_fee_paise BIGINT NOT NULL DEFAULT 0 AFTER cancel_reason,
  ADD COLUMN notes VARCHAR(500) NULL AFTER cancel_fee_paise,
  ADD COLUMN checkin_otp CHAR(4) NULL AFTER notes,
  ADD COLUMN accepted_at DATETIME NULL AFTER checkin_otp,
  ADD COLUMN on_the_way_at DATETIME NULL AFTER accepted_at,
  ADD COLUMN checked_in_at DATETIME NULL AFTER on_the_way_at,
  ADD COLUMN completed_at DATETIME NULL AFTER checked_in_at,
  ADD COLUMN cancelled_at DATETIME NULL AFTER completed_at,
  ADD CONSTRAINT fk_b_address FOREIGN KEY (address_id) REFERENCES addresses(id),
  ADD CONSTRAINT fk_b_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id);

CREATE TABLE booking_offers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  booking_id BIGINT UNSIGNED NOT NULL,
  attempt_round TINYINT UNSIGNED NOT NULL DEFAULT 1,
  carer_id BIGINT UNSIGNED NOT NULL,
  rank_no TINYINT UNSIGNED NOT NULL,
  distance_km DECIMAL(6,2) NOT NULL,
  hourly_rate_paise BIGINT NOT NULL,
  carer_earning_paise BIGINT NOT NULL,
  status ENUM('pending','accepted','rejected','expired','cancelled') NOT NULL DEFAULT 'pending',
  reject_reason VARCHAR(200) NULL,
  offered_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  responded_at DATETIME NULL,
  UNIQUE KEY uq_offer_round (booking_id, attempt_round, carer_id),
  INDEX idx_offer_booking (booking_id, attempt_round, rank_no),
  INDEX idx_offer_carer_status (carer_id, status, expires_at),
  INDEX idx_offer_pending_exp (status, expires_at),
  CONSTRAINT fk_bo_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_bo_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id)
) ENGINE=InnoDB;

CREATE TABLE booking_status_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NOT NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  actor_role VARCHAR(20) NULL,
  note VARCHAR(300) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_bsh_booking (booking_id, created_at),
  CONSTRAINT fk_bsh_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_bsh_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE carer_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  carer_id BIGINT UNSIGNED NOT NULL,
  doc_type ENUM('aadhaar','pan','certificate','police','photo') NOT NULL,
  id_last4 VARCHAR(10) NULL,
  original_name VARCHAR(200) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  file_key VARCHAR(255) NOT NULL,
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  reviewed_by BIGINT UNSIGNED NULL,
  reject_reason VARCHAR(300) NULL,
  uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME NULL,
  INDEX idx_cd_carer (carer_id, doc_type),
  CONSTRAINT fk_cd_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_cd_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  before_json JSON NULL,
  after_json JSON NULL,
  note VARCHAR(300) NULL,
  ip VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_al_entity (entity_type, entity_id),
  INDEX idx_al_created (created_at),
  CONSTRAINT fk_al_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
) ENGINE=InnoDB;
