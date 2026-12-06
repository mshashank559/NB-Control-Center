-- NetBounce Control Center - Migration 0008 (v2)
-- Makes application deletion fully safe while keeping both audit tables append-only:
--   1. security_events: permit ON DELETE SET NULL of software/admin references.
--   2. software_activity_logs: extend the 0007 permit clause so the CASCADE delete of
--      control_operations (which nulls activity_logs.operation_id) is also permitted.

-- ----------------------------------------------------------------------------
-- 1. security_events
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_security_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  -- Permit only PostgreSQL ON DELETE SET NULL when the referenced parent row is removed
  IF TG_OP = 'UPDATE'
     AND NEW.id = OLD.id
     AND NEW.event_type = OLD.event_type
     AND NEW.outcome = OLD.outcome
     AND NEW.actor_email IS NOT DISTINCT FROM OLD.actor_email
     AND NEW.ip_address IS NOT DISTINCT FROM OLD.ip_address
     AND NEW.user_agent IS NOT DISTINCT FROM OLD.user_agent
     AND NEW.details IS NOT DISTINCT FROM OLD.details
     AND NEW.created_at = OLD.created_at
     AND (
       NEW.target_software_id = OLD.target_software_id
       OR (
         NEW.target_software_id IS NULL
         AND OLD.target_software_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM software_registry WHERE id = OLD.target_software_id)
       )
     )
     AND (
       NEW.actor_admin_id = OLD.actor_admin_id
       OR (
         NEW.actor_admin_id IS NULL
         AND OLD.actor_admin_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM admin_users WHERE id = OLD.actor_admin_id)
       )
     )
     AND (
       NEW.target_admin_id = OLD.target_admin_id
       OR (
         NEW.target_admin_id IS NULL
         AND OLD.target_admin_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM admin_users WHERE id = OLD.target_admin_id)
       )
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

-- ----------------------------------------------------------------------------
-- 2. software_activity_logs (extends migration 0007)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE'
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
     AND (
       NEW.software_id IS NOT DISTINCT FROM OLD.software_id
       OR (
         NEW.software_id IS NULL
         AND OLD.software_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM software_registry WHERE id = OLD.software_id)
       )
     )
     AND (
       NEW.operation_id IS NOT DISTINCT FROM OLD.operation_id
       OR (
         NEW.operation_id IS NULL
         AND OLD.operation_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM control_operations WHERE id = OLD.operation_id)
       )
     )
     AND (
       NEW.performed_by IS NOT DISTINCT FROM OLD.performed_by
       OR (
         NEW.performed_by IS NULL
         AND OLD.performed_by IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM admin_users WHERE id = OLD.performed_by)
       )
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
