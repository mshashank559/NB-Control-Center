-- ==============================================================================
-- NetBounce Control Center - Consolidated Supabase SQL Setup
-- Run this entire script once in Supabase Dashboard -> SQL Editor -> New Query
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Enum Types
DO $$ BEGIN
  CREATE TYPE hosting_provider_enum AS ENUM ('VERCEL', 'AWS');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE access_status_enum AS ENUM ('ON', 'OFF');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE health_status_enum AS ENUM ('HEALTHY', 'UNHEALTHY', 'UNREACHABLE', 'UNKNOWN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE registration_status_enum AS ENUM ('ACTIVE', 'INACTIVE', 'PENDING_VERIFICATION');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE operation_status_enum AS ENUM ('PENDING', 'IN_PROGRESS', 'SUCCEEDED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE admin_role_enum AS ENUM ('CONTROL_ADMIN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE security_event_outcome_enum AS ENUM ('SUCCEEDED', 'FAILED', 'DENIED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Shared updated_at trigger
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. Core Tables
CREATE TABLE IF NOT EXISTS admin_users (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id     UUID NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  email            TEXT NOT NULL UNIQUE,
  role             admin_role_enum NOT NULL DEFAULT 'CONTROL_ADMIN',
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  emergency_pubkey TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_admin_users_updated_at ON admin_users;
CREATE TRIGGER trg_admin_users_updated_at
BEFORE UPDATE ON admin_users
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS software_registry (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  software_name            TEXT NOT NULL UNIQUE,
  software_url             TEXT NOT NULL UNIQUE,
  normalized_hostname      TEXT NOT NULL UNIQUE,
  hosting_provider         hosting_provider_enum NOT NULL,
  application_type         TEXT NOT NULL,
  origin_reference         JSONB NOT NULL,
  gateway_reference        JSONB NOT NULL,
  access_status            access_status_enum NOT NULL DEFAULT 'ON',
  health_status            health_status_enum NOT NULL DEFAULT 'UNKNOWN',
  registration_status      registration_status_enum NOT NULL DEFAULT 'PENDING_VERIFICATION',
  state_version            BIGINT NOT NULL DEFAULT 1,
  domain_verified_at       TIMESTAMPTZ,
  origin_verified_at       TIMESTAMPTZ,
  gateway_verified_at      TIMESTAMPTZ,
  encrypted_origin_secret  TEXT,
  origin_secret_version    INTEGER NOT NULL DEFAULT 1,
  origin_secret_rotated_at TIMESTAMPTZ,
  created_by               UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_software_registry_updated_at ON software_registry;
CREATE TRIGGER trg_software_registry_updated_at
BEFORE UPDATE ON software_registry
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS control_operations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  software_id       UUID NOT NULL REFERENCES software_registry(id) ON DELETE CASCADE,
  requested_by      UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  requested_status  access_status_enum NOT NULL,
  target_version    BIGINT NOT NULL,
  operation_status  operation_status_enum NOT NULL DEFAULT 'PENDING',
  idempotency_key   TEXT NOT NULL,
  execution_channel TEXT NOT NULL DEFAULT 'DASHBOARD',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at      TIMESTAMPTZ,
  error_details     TEXT,
  UNIQUE (software_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS software_activity_logs (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  software_id          UUID REFERENCES software_registry(id) ON DELETE SET NULL,
  operation_id         UUID REFERENCES control_operations(id) ON DELETE SET NULL,
  performed_by         UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  actor_name_snapshot  TEXT NOT NULL,
  actor_email_snapshot TEXT NOT NULL,
  action_type          TEXT NOT NULL,
  previous_status      TEXT,
  new_status           TEXT,
  operation_status     TEXT NOT NULL,
  execution_channel    TEXT NOT NULL DEFAULT 'DASHBOARD',
  error_message        TEXT,
  metadata             JSONB,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  -- Permit only PostgreSQL ON DELETE SET NULL referential actions: they run
  -- their UPDATE from inside the RI trigger (pg_trigger_depth() = 2).
  IF TG_OP = 'UPDATE'
     AND pg_trigger_depth() = 2
     AND NEW.id = OLD.id
     AND NEW.action_type = OLD.action_type
     AND NEW.created_at = OLD.created_at
     AND NEW.operation_status IS NOT DISTINCT FROM OLD.operation_status
     AND NEW.actor_name_snapshot IS NOT DISTINCT FROM OLD.actor_name_snapshot
     AND NEW.actor_email_snapshot IS NOT DISTINCT FROM OLD.actor_email_snapshot
     AND NEW.previous_status IS NOT DISTINCT FROM OLD.previous_status
     AND NEW.new_status IS NOT DISTINCT FROM OLD.new_status
     AND NEW.execution_channel IS NOT DISTINCT FROM OLD.execution_channel
     AND NEW.error_message IS NOT DISTINCT FROM OLD.error_message
     AND NEW.metadata IS NOT DISTINCT FROM OLD.metadata
     AND (NEW.software_id IS NOT DISTINCT FROM OLD.software_id
          OR (NEW.software_id IS NULL AND OLD.software_id IS NOT NULL))
     AND (NEW.operation_id IS NOT DISTINCT FROM OLD.operation_id
          OR (NEW.operation_id IS NULL AND OLD.operation_id IS NOT NULL))
     AND (NEW.performed_by IS NOT DISTINCT FROM OLD.performed_by
          OR (NEW.performed_by IS NULL AND OLD.performed_by IS NOT NULL))
     AND (
          (NEW.software_id   IS NULL AND OLD.software_id   IS NOT NULL)
       OR (NEW.operation_id  IS NULL AND OLD.operation_id  IS NOT NULL)
       OR (NEW.performed_by  IS NULL AND OLD.performed_by  IS NOT NULL)
     )
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'software_activity_logs is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_activity_logs ON software_activity_logs;
CREATE TRIGGER trg_immutable_activity_logs
BEFORE UPDATE OR DELETE ON software_activity_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE TABLE IF NOT EXISTS software_health_checks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  software_id   UUID NOT NULL REFERENCES software_registry(id) ON DELETE CASCADE,
  probe_target  TEXT NOT NULL CHECK (probe_target IN ('GATEWAY', 'ORIGIN')),
  health_status health_status_enum NOT NULL,
  response_time INTEGER,
  response_code INTEGER,
  error_details TEXT,
  checked_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS control_settings (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key   TEXT NOT NULL UNIQUE,
  setting_value JSONB NOT NULL,
  updated_by    UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_control_settings_updated_at ON control_settings;
CREATE TRIGGER trg_control_settings_updated_at
BEFORE UPDATE ON control_settings
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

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
  -- Permit only PostgreSQL ON DELETE SET NULL referential actions: they run
  -- their UPDATE from inside the RI trigger (pg_trigger_depth() = 2).
  IF TG_OP = 'UPDATE'
     AND pg_trigger_depth() = 2
     AND NEW.id = OLD.id
     AND NEW.event_type = OLD.event_type
     AND NEW.outcome = OLD.outcome
     AND NEW.actor_email IS NOT DISTINCT FROM OLD.actor_email
     AND NEW.ip_address IS NOT DISTINCT FROM OLD.ip_address
     AND NEW.user_agent IS NOT DISTINCT FROM OLD.user_agent
     AND NEW.details IS NOT DISTINCT FROM OLD.details
     AND NEW.created_at = OLD.created_at
     AND (NEW.target_software_id IS NOT DISTINCT FROM OLD.target_software_id
          OR (NEW.target_software_id IS NULL AND OLD.target_software_id IS NOT NULL))
     AND (NEW.actor_admin_id IS NOT DISTINCT FROM OLD.actor_admin_id
          OR (NEW.actor_admin_id IS NULL AND OLD.actor_admin_id IS NOT NULL))
     AND (NEW.target_admin_id IS NOT DISTINCT FROM OLD.target_admin_id
          OR (NEW.target_admin_id IS NULL AND OLD.target_admin_id IS NOT NULL))
     AND (
          (NEW.target_software_id IS NULL AND OLD.target_software_id IS NOT NULL)
       OR (NEW.actor_admin_id    IS NULL AND OLD.actor_admin_id    IS NOT NULL)
       OR (NEW.target_admin_id   IS NULL AND OLD.target_admin_id   IS NOT NULL)
     )
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'security_events is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_security_events ON security_events;
CREATE TRIGGER trg_immutable_security_events
BEFORE UPDATE OR DELETE ON security_events
FOR EACH ROW EXECUTE FUNCTION prevent_security_event_mutation();

-- 4. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_activity_logs_software_created ON software_activity_logs (software_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_created    ON software_activity_logs (performed_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_health_checks_software_checked ON software_health_checks (software_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_control_ops_status             ON control_operations (operation_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_created        ON security_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_type           ON security_events (event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_emergency_nonce  ON software_activity_logs ((metadata->>'emergencyNonce'))
  WHERE metadata ? 'emergencyNonce';

-- 5. Row Level Security (Read-only for active authenticated admins; writes strictly via backend service key)
ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE software_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE software_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE software_health_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION is_active_control_admin()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM admin_users
    WHERE auth_user_id = auth.uid()
      AND is_active = TRUE
      AND role = 'CONTROL_ADMIN'
  );
$$ LANGUAGE sql SECURITY DEFINER STABLE;

DROP POLICY IF EXISTS "Admins read admin_users" ON admin_users;
CREATE POLICY "Admins read admin_users" ON admin_users FOR SELECT TO authenticated USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read software_registry" ON software_registry;
CREATE POLICY "Admins read software_registry" ON software_registry FOR SELECT TO authenticated USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read control_operations" ON control_operations;
CREATE POLICY "Admins read control_operations" ON control_operations FOR SELECT TO authenticated USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read software_activity_logs" ON software_activity_logs;
CREATE POLICY "Admins read software_activity_logs" ON software_activity_logs FOR SELECT TO authenticated USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read software_health_checks" ON software_health_checks;
CREATE POLICY "Admins read software_health_checks" ON software_health_checks FOR SELECT TO authenticated USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read control_settings" ON control_settings;
CREATE POLICY "Admins read control_settings" ON control_settings FOR SELECT TO authenticated USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read security_events" ON security_events;
CREATE POLICY "Admins read security_events" ON security_events FOR SELECT TO authenticated USING (is_active_control_admin());

-- 5b. Role Privileges (Required for Supabase API service_role & authenticated RLS reads)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;

-- 5c. Public-safe RPC for Direct Vercel Edge Middleware ON/OFF status reads
CREATE OR REPLACE FUNCTION get_edge_access_status(target_hostname TEXT)
RETURNS TABLE (
  access_status TEXT,
  registration_status TEXT,
  state_version BIGINT
) AS $$
  SELECT
    s.access_status::TEXT,
    s.registration_status::TEXT,
    s.state_version
  FROM software_registry s
  WHERE LOWER(s.normalized_hostname) = LOWER(TRIM(target_hostname))
    AND (s.gateway_reference->>'dnsMode') = 'DIRECT_VERCEL_MIDDLEWARE'
  LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER STABLE;

REVOKE ALL ON FUNCTION get_edge_access_status(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_edge_access_status(TEXT) TO anon, authenticated, service_role;

-- 6. Default Non-Sensitive Settings
INSERT INTO control_settings (setting_key, setting_value)
VALUES
  ('health_monitor', '{"intervalSeconds": 60, "timeoutMs": 8000, "enabled": true}'::jsonb),
  ('unavailable_response', '{"title": "Site Unreachable", "message": "Check your internet connection or verify that the host is accepting connections.", "statusCode": 503}'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;

-- 7. Link Initial Administrators After Creating Their Auth Users in Authentication -> Users
-- (Create them in Supabase Dashboard -> Authentication -> Users with Auto Confirm User = ON, then re-run this INSERT block)
INSERT INTO admin_users (auth_user_id, name, email, role, is_active)
SELECT
  u.id,
  CASE LOWER(u.email)
    WHEN 'shashank.m@netbouncplacement.com' THEN 'Shashank (Process Analyst)'
    WHEN 'shashank.m@netbounceplacement.com' THEN 'Shashank (Process Analyst)'
    WHEN 'aditi.m@netbounceplacement.com' THEN 'Aditi (Process Analyst)'
    WHEN 'sneha.a@netbounceplacement.com' THEN 'Sneha (Process Analyst)'
    WHEN 'man@netbounceplacement.com' THEN 'Man Patel'
    ELSE SPLIT_PART(u.email, '@', 1)
  END,
  LOWER(u.email),
  'CONTROL_ADMIN',
  TRUE
FROM auth.users u
WHERE LOWER(u.email) IN (
  'shashank.m@netbouncplacement.com',
  'shashank.m@netbounceplacement.com',
  'aditi.m@netbounceplacement.com',
  'sneha.a@netbounceplacement.com',
  'man@netbounceplacement.com'
)
ON CONFLICT (email) DO NOTHING;

-- 8. Delete-Safe Foreign Keys (applies migration 0007 to existing databases)
-- Needed so DELETE on software_registry works even though the tables above
-- already exist (CREATE TABLE IF NOT EXISTS does not update their constraints).
ALTER TABLE control_operations
  DROP CONSTRAINT IF EXISTS control_operations_software_id_fkey,
  ADD CONSTRAINT control_operations_software_id_fkey
    FOREIGN KEY (software_id) REFERENCES software_registry(id) ON DELETE CASCADE;

ALTER TABLE software_activity_logs
  DROP CONSTRAINT IF EXISTS software_activity_logs_operation_id_fkey,
  ADD CONSTRAINT software_activity_logs_operation_id_fkey
    FOREIGN KEY (operation_id) REFERENCES control_operations(id) ON DELETE SET NULL;

ALTER TABLE software_activity_logs
  ALTER COLUMN software_id DROP NOT NULL;

ALTER TABLE software_activity_logs
  DROP CONSTRAINT IF EXISTS software_activity_logs_software_id_fkey,
  ADD CONSTRAINT software_activity_logs_software_id_fkey
    FOREIGN KEY (software_id) REFERENCES software_registry(id) ON DELETE SET NULL;

-- 9. Normalise Foreign Key Actions (applies migration 0009 to existing databases)
DO $$
DECLARE
  r RECORD;
  desired CHAR;
  changed INTEGER := 0;
BEGIN
  DROP TABLE IF EXISTS _nb_fk_fix;
  CREATE TEMP TABLE _nb_fk_fix AS
  SELECT
    con.conname,
    con.conrelid::regclass  AS child_table,
    con.confrelid::regclass AS parent_table,
    con.confdeltype,
    (SELECT a.attname
       FROM unnest(con.conkey) AS k
       JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k
      ORDER BY a.attnum LIMIT 1) AS child_col,
    (SELECT a.attname
       FROM unnest(con.confkey) AS k
       JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k
      ORDER BY a.attnum LIMIT 1) AS parent_col
  FROM pg_constraint con
  WHERE con.contype = 'f'
    AND con.connamespace = 'public'::regnamespace
    AND con.confrelid IN (
      'software_registry'::regclass,
      'admin_users'::regclass,
      'control_operations'::regclass
    );

  FOR r IN SELECT * FROM _nb_fk_fix LOOP
    desired := CASE
      WHEN r.child_table::text = 'control_operations' AND r.child_col = 'software_id' THEN 'c'
      WHEN r.child_table::text = 'software_health_checks' AND r.child_col = 'software_id' THEN 'c'
      ELSE 'n'
    END;

    IF r.confdeltype IS DISTINCT FROM desired THEN
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.child_table, r.conname);
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s (%I) ON DELETE %s',
        r.child_table, r.conname, r.child_col, r.parent_table, r.parent_col,
        CASE desired WHEN 'c' THEN 'CASCADE' ELSE 'SET NULL' END
      );
      changed := changed + 1;
      RAISE NOTICE 'Fixed %.% -> ON DELETE %', r.child_table, r.conname,
        CASE desired WHEN 'c' THEN 'CASCADE' ELSE 'SET NULL' END;
    END IF;
  END LOOP;

  DROP TABLE _nb_fk_fix;
  RAISE NOTICE 'Foreign keys normalised. Constraints changed: %', changed;
END $$;
