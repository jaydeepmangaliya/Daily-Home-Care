-- DailyHomeCare: Live Carer Tracking (carer_location_log, fraud_flags, family tracking permissions, arrival notification flag).

ALTER TABLE bookings
  ADD COLUMN arriving_notified_at DATETIME NULL AFTER on_the_way_at;

CREATE TABLE IF NOT EXISTS carer_location_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  carer_id BIGINT UNSIGNED NOT NULL,
  lat DECIMAL(9,6) NOT NULL,
  lng DECIMAL(9,6) NOT NULL,
  heading DECIMAL(5,2) NULL,
  speed_kmh DECIMAL(5,2) NULL,
  accuracy_m DECIMAL(6,2) NULL,
  recorded_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cll_booking_time (booking_id, recorded_at),
  INDEX idx_cll_created (created_at),
  CONSTRAINT fk_cll_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_cll_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fraud_flags (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  booking_id BIGINT UNSIGNED NULL,
  carer_id BIGINT UNSIGNED NOT NULL,
  flag_type ENUM('speed_jump','mock_location','other') NOT NULL,
  details_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ff_booking (booking_id, created_at),
  INDEX idx_ff_carer (carer_id, created_at),
  CONSTRAINT fk_ff_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL,
  CONSTRAINT fk_ff_carer FOREIGN KEY (carer_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS booking_tracking_permissions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  can_track TINYINT(1) NOT NULL DEFAULT 1,
  granted_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_btp_booking_user (booking_id, user_id),
  CONSTRAINT fk_btp_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_btp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_btp_granted_by FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;
