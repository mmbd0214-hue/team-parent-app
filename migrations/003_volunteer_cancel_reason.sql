-- Add a separate cancellation reason; existing notes and records remain intact.
BEGIN;
SELECT pg_advisory_xact_lock(39173002);
ALTER TABLE volunteer_duty_slots ADD COLUMN IF NOT EXISTS cancel_reason TEXT NOT NULL DEFAULT '';
INSERT INTO schema_migrations(version) VALUES('003_volunteer_cancel_reason') ON CONFLICT DO NOTHING;
COMMIT;
