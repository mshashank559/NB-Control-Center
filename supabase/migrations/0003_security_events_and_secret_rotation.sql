-- NetBounce Control Center - Phase 3/5 Migration
-- Adds encrypted per-app origin secret rotation columns and immutable security_events audit table.

ALTER TABLE software_registry
  ADD COLUMN IF NOT EXISTS encrypted_origin_secret TEXT,
  ADD COLUMN IF NOT EXISTS origin_secret_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS origin_secret_rotated_at TIMESTAMPTZ;

DO $$ BEGIN
  CREATE TYPE security_event_outcome_enum AS ENUM ('SUCCEEDED', 'FAILED', 'DENIED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS security_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type         TEXT NOT NULL,
  actor_admin_id     UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  actor_email        TEXT,
  target_admin_id    UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  target_software_id UUID REFERENCES software_registry(id) ON DELETE SET NULL,
  outcome            security_event_outcome_enum NOT NULL,
  ip_address         TEXT,
  user_agent         TEXT,
  details            JSONB,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION prevent_security_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'security_events is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_security_events ON security_events;
CREATE TRIGGER trg_immutable_security_events
BEFORE UPDATE OR DELETE ON security_events
FOR EACH ROW EXECUTE FUNCTION prevent_security_event_mutation();

ALTER TABLE security_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read security_events" ON security_events;
CREATE POLICY "Admins read security_events"
  ON security_events FOR SELECT
  TO authenticated
  USING (is_active_control_admin());

CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_type ON security_events (event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_emergency_nonce ON software_activity_logs ((metadata->>'emergencyNonce'))
  WHERE metadata ? 'emergencyNonce';
