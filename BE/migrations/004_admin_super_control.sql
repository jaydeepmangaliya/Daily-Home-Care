-- DailyHomeCare: runtime platform settings controlled from the Super-Admin panel.

CREATE TABLE IF NOT EXISTS platform_settings (
  setting_key VARCHAR(64) PRIMARY KEY,
  setting_value VARCHAR(500) NOT NULL,
  description VARCHAR(200) NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ps_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

INSERT IGNORE INTO platform_settings (setting_key, setting_value, description) VALUES
  ('commission_pct', '20', 'Platform commission percentage (carer keeps 100 - commission_pct)'),
  ('emergency_surge_pct', '25', 'Emergency booking surge percentage'),
  ('max_search_km', '10', 'Maximum search radius in kilometers'),
  ('offer_ttl_normal_min', '5', 'Minutes a carer has to accept a normal booking offer'),
  ('offer_ttl_emergency_min', '2', 'Minutes a carer has to accept an emergency booking offer'),
  ('max_offer_tries', '5', 'Maximum nearest carers tried before booking expires'),
  ('support_phone', '+91 00000 00000', 'Customer & family helpline number'),
  ('maintenance_mode', 'false', 'Pause new customer bookings during scheduled maintenance');
