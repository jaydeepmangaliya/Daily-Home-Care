-- DailyHomeCare: post-visit customer ratings and reviews for carers.

CREATE TABLE IF NOT EXISTS booking_reviews (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  booking_id BIGINT UNSIGNED NOT NULL UNIQUE,
  carer_id BIGINT UNSIGNED NOT NULL,
  customer_user_id BIGINT UNSIGNED NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  tags JSON NULL,
  comment VARCHAR(600) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_br_carer (carer_id, created_at),
  CONSTRAINT fk_br_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_br_carer FOREIGN KEY (carer_id) REFERENCES carer_profiles(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_br_customer FOREIGN KEY (customer_user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
