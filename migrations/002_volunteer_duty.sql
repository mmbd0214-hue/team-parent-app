-- Explicit, non-destructive migration. Existing Google/legacy volunteer tables are untouched.
BEGIN;
SELECT pg_advisory_xact_lock(39173002);
CREATE TABLE IF NOT EXISTS volunteer_duty_slots (
  id BIGSERIAL PRIMARY KEY,
  duty_date DATE NOT NULL,
  group_name TEXT NOT NULL CHECK (group_name IN ('少棒','青少棒')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','cancelled')),
  note TEXT NOT NULL DEFAULT '',
  legacy_label TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(duty_date,group_name)
);
ALTER TABLE volunteer_duty_slots ADD COLUMN IF NOT EXISTS legacy_label TEXT NOT NULL DEFAULT '';
-- Historical player ID/name/team are snapshots: deleting a player does not erase service history.
CREATE TABLE IF NOT EXISTS volunteer_duty_assignments (
  id BIGSERIAL PRIMARY KEY,
  slot_id BIGINT NOT NULL REFERENCES volunteer_duty_slots(id),
  player_id BIGINT NOT NULL,
  player_name TEXT NOT NULL,
  player_number TEXT NOT NULL DEFAULT '',
  player_team TEXT NOT NULL,
  signup_parent_id BIGINT REFERENCES parents(id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK(source IN ('self','manual','auto')),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','completed','absent','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS volunteer_duty_one_per_slot
 ON volunteer_duty_assignments(slot_id) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS volunteer_duty_assignment_player ON volunteer_duty_assignments(player_id);
CREATE TABLE IF NOT EXISTS volunteer_duty_pauses (
  player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL CHECK(end_date>=start_date),
  reason TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS volunteer_duty_reminders (
  assignment_id BIGINT NOT NULL REFERENCES volunteer_duty_assignments(id),
  days_before SMALLINT NOT NULL CHECK(days_before IN (1,3)),
  status TEXT NOT NULL CHECK(status IN ('sent','failed','no_recipient')),
  attempts INTEGER NOT NULL DEFAULT 1,
  last_attempt TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  error TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(assignment_id,days_before)
);
-- Only the trusted backend DB role may access these tables (not Supabase anon/authenticated API).
ALTER TABLE volunteer_duty_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE volunteer_duty_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE volunteer_duty_pauses ENABLE ROW LEVEL SECURITY;
ALTER TABLE volunteer_duty_reminders ENABLE ROW LEVEL SECURITY;
INSERT INTO schema_migrations(version) VALUES('002_volunteer_duty') ON CONFLICT DO NOTHING;
COMMIT;
