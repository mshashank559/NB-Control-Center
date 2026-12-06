-- NetBounce Control Center - Migration 0007
-- Allows safe deletion of registered applications from software_registry
-- while preserving immutable audit history in software_activity_logs.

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

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  -- Permit only PostgreSQL ON DELETE SET NULL when parent software_registry row is removed
  IF TG_OP = 'UPDATE'
     AND NEW.software_id IS NULL
     AND OLD.software_id IS NOT NULL
     AND NEW.id = OLD.id
     AND NEW.action_type = OLD.action_type
     AND NEW.created_at = OLD.created_at
     AND NOT EXISTS (SELECT 1 FROM software_registry WHERE id = OLD.software_id)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'software_activity_logs is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;
