-- NetBounce Control Center - Migration 0011
-- Replaces the permit clause of both append-only triggers.
--
-- Root cause (confirmed via GET STACKED DIAGNOSTICS): when PostgreSQL executes
-- the ON DELETE SET NULL referential action, the RI trigger's UPDATE statement
-- fires our BEFORE UPDATE trigger, but inside that RI context the parent row
-- still appears to exist for the permit's NOT EXISTS() check, so the permit
-- failed and every application deletion raised
--   'security_events is append-only and cannot be modified or deleted'.
--
-- New permit: PostgreSQL RI actions run their SET NULL UPDATE from inside the
-- RI trigger (pg_trigger_depth() = 2); normal client/server-side updates run
-- at depth 1. We therefore allow an UPDATE only when
--   * it runs at trigger depth 2 (i.e. from a referential action),
--   * every audited (non-reference) column is unchanged, and
--   * reference columns are either unchanged or set to NULL,
--     with at least one reference column actually being nulled.

-- ============================================================================
-- security_events: append-only, RI SET NULL permit (depth-based)
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_security_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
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

-- ============================================================================
-- software_activity_logs: append-only, RI SET NULL permit (depth-based)
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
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

-- NOTE: the triggers themselves (trg_immutable_security_events,
-- trg_immutable_activity_logs) keep pointing at these functions; replacing the
-- function body is enough. DELETE stays fully blocked, UPDATE is only allowed
-- for the referential-action pattern described above.
