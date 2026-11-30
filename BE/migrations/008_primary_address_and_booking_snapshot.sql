-- DailyHomeCare: Single primary address per patient + booking visit address snapshot for "Someone else" bookings.
-- Additive migration only. Leaves older address rows untouched in DB.

ALTER TABLE addresses
  ADD COLUMN house_flat VARCHAR(120) NULL AFTER label,
  ADD COLUMN city_name VARCHAR(80) NULL AFTER area,
  ADD COLUMN state_name VARCHAR(80) NULL AFTER city_name,
  ADD COLUMN is_primary TINYINT(1) NOT NULL DEFAULT 0 AFTER lng;

-- Migrate existing data: mark each user's most recent non-deleted address as primary (is_primary = 1).
UPDATE addresses a
JOIN (
  SELECT user_id, MAX(id) AS latest_id
  FROM addresses
  WHERE deleted_at IS NULL
  GROUP BY user_id
) latest ON latest.latest_id = a.id
SET a.is_primary = 1;

-- Allow bookings for "Someone else" to store an inline address snapshot without requiring an address-book row.
ALTER TABLE bookings
  MODIFY COLUMN address_id BIGINT UNSIGNED NULL,
  ADD COLUMN visit_house_flat VARCHAR(120) NULL AFTER address_id,
  ADD COLUMN visit_line1 VARCHAR(200) NULL AFTER visit_house_flat,
  ADD COLUMN visit_area VARCHAR(100) NULL AFTER visit_line1,
  ADD COLUMN visit_landmark VARCHAR(120) NULL AFTER visit_area,
  ADD COLUMN visit_city VARCHAR(80) NULL AFTER visit_landmark,
  ADD COLUMN visit_state VARCHAR(80) NULL AFTER visit_city,
  ADD COLUMN visit_pincode CHAR(6) NULL AFTER visit_state,
  ADD COLUMN visit_lat DECIMAL(9,6) NULL AFTER visit_pincode,
  ADD COLUMN visit_lng DECIMAL(9,6) NULL AFTER visit_lat,
  ADD COLUMN visit_contact_name VARCHAR(120) NULL AFTER visit_lng,
  ADD COLUMN visit_contact_phone VARCHAR(20) NULL AFTER visit_contact_name;
