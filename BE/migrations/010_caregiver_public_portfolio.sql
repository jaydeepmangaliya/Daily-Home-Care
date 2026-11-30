-- 010_caregiver_public_portfolio.sql
-- Additive migration for public caregiver portfolio pages (/c/:slug),
-- anonymous view counter, average response time, and caregiver review replies.

ALTER TABLE carer_profiles
  ADD COLUMN slug VARCHAR(80) NULL UNIQUE AFTER user_id,
  ADD COLUMN public_views_count INT UNSIGNED NOT NULL DEFAULT 0 AFTER jobs_completed,
  ADD COLUMN avg_response_min SMALLINT UNSIGNED NULL AFTER public_views_count;

ALTER TABLE booking_reviews
  ADD COLUMN carer_reply VARCHAR(400) NULL AFTER comment,
  ADD COLUMN carer_replied_at DATETIME NULL AFTER carer_reply;

-- Backfill unique, non-guessable, non-PII slugs (first name + last initial + 5 random hex chars)
UPDATE carer_profiles cp
JOIN users u ON u.id = cp.user_id
SET cp.slug = LOWER(
  CONCAT(
    COALESCE(
      NULLIF(
        REGEXP_REPLACE(SUBSTRING_INDEX(TRIM(COALESCE(u.full_name, 'caregiver')), ' ', 1), '[^a-zA-Z0-9]', ''),
        ''
      ),
      'caregiver'
    ),
    '-',
    IF(
      LOCATE(' ', TRIM(COALESCE(u.full_name, ''))) > 0,
      COALESCE(
        NULLIF(
          REGEXP_REPLACE(LEFT(SUBSTRING_INDEX(TRIM(u.full_name), ' ', -1), 1), '[^a-zA-Z0-9]', ''),
          ''
        ),
        'c'
      ),
      'c'
    ),
    '-',
    SUBSTRING(REPLACE(UUID(), '-', ''), 1, 5)
  )
)
WHERE cp.slug IS NULL;
