-- DailyHomeCare: support booking care for someone else (e.g. Father, Mother, family member in another city).

ALTER TABLE care_recipients
  ADD COLUMN phone VARCHAR(15) NULL AFTER relation,
  ADD COLUMN deleted_at DATETIME NULL AFTER created_at;

ALTER TABLE bookings
  ADD COLUMN booked_for ENUM('self','other') NOT NULL DEFAULT 'self' AFTER recipient_id,
  ADD COLUMN recipient_name VARCHAR(120) NULL AFTER booked_for,
  ADD COLUMN recipient_relation VARCHAR(40) NULL AFTER recipient_name,
  ADD COLUMN recipient_phone VARCHAR(15) NULL AFTER recipient_relation,
  ADD CONSTRAINT fk_b_recipient FOREIGN KEY (recipient_id) REFERENCES care_recipients(id) ON DELETE SET NULL;
