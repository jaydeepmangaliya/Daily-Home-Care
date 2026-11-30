-- DailyHomeCare: live chat between the patient and the assigned carer of a booking.

CREATE TABLE IF NOT EXISTS booking_messages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL UNIQUE,
  booking_id BIGINT UNSIGNED NOT NULL,
  sender_user_id BIGINT UNSIGNED NULL,
  sender_role ENUM('PATIENT','CARER','SYSTEM') NOT NULL,
  body VARCHAR(1000) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  read_at DATETIME(3) NULL,
  INDEX idx_bm_booking (booking_id, id),
  INDEX idx_bm_unread (booking_id, sender_role, read_at),
  CONSTRAINT fk_bm_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_bm_sender FOREIGN KEY (sender_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;
