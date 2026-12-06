-- NetBounce Control Center - Initial PostgreSQL Schema
-- Requires PostgreSQL 15+ (Supabase)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Enum types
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

-- Shared updated_at trigger function
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. admin_users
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

-- 2. software_registry
CREATE TABLE IF NOT EXISTS software_registry (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  software_name        TEXT NOT NULL UNIQUE,
  software_url         TEXT NOT NULL UNIQUE,
  normalized_hostname  TEXT NOT NULL UNIQUE,
  hosting_provider     hosting_provider_enum NOT NULL,
  application_type     TEXT NOT NULL,
  origin_reference     JSONB NOT NULL,
  gateway_reference    JSONB NOT NULL,
  access_status        access_status_enum NOT NULL DEFAULT 'ON',
  health_status        health_status_enum NOT NULL DEFAULT 'UNKNOWN',
  registration_status  registration_status_enum NOT NULL DEFAULT 'PENDING_VERIFICATION',
  state_version        BIGINT NOT NULL DEFAULT 1,
  domain_verified_at   TIMESTAMPTZ,
  origin_verified_at   TIMESTAMPTZ,
  gateway_verified_at  TIMESTAMPTZ,
  created_by           UUID NOT NULL REFERENCES admin_users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_software_registry_updated_at ON software_registry;
CREATE TRIGGER trg_software_registry_updated_at
BEFORE UPDATE ON software_registry
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. control_operations
CREATE TABLE IF NOT EXISTS control_operations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  software_id       UUID NOT NULL REFERENCES software_registry(id) ON DELETE RESTRICT,
  requested_by      UUID NOT NULL REFERENCES admin_users(id),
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

-- 4. software_activity_logs (Append-only immutable audit trail)
CREATE TABLE IF NOT EXISTS software_activity_logs (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  software_id          UUID NOT NULL REFERENCES software_registry(id) ON DELETE RESTRICT,
  operation_id         UUID REFERENCES control_operations(id),
  performed_by         UUID NOT NULL REFERENCES admin_users(id),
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
  RAISE EXCEPTION 'software_activity_logs is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_activity_logs ON software_activity_logs;
CREATE TRIGGER trg_immutable_activity_logs
BEFORE UPDATE OR DELETE ON software_activity_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- 5. software_health_checks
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

-- 6. control_settings (Non-secret platform settings only)
CREATE TABLE IF NOT EXISTS control_settings (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key   TEXT NOT NULL UNIQUE,
  setting_value JSONB NOT NULL,
  updated_by    UUID REFERENCES admin_users(id),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_control_settings_updated_at ON control_settings;
CREATE TRIGGER trg_control_settings_updated_at
BEFORE UPDATE ON control_settings
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Indexes
CREATE INDEX IF NOT EXISTS idx_activity_logs_software_created ON software_activity_logs (software_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_created    ON software_activity_logs (performed_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_health_checks_software_checked ON software_health_checks (software_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_control_ops_status             ON control_operations (operation_status, created_at DESC);
