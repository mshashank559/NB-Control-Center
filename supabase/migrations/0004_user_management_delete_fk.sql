-- NetBounce Control Center - Migration 0004
-- Enables safe administrator account deletion while preserving immutable audit logs and software records.

ALTER TABLE software_registry
  ALTER COLUMN created_by DROP NOT NULL;

ALTER TABLE software_registry
  DROP CONSTRAINT IF EXISTS software_registry_created_by_fkey,
  ADD CONSTRAINT software_registry_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES admin_users(id) ON DELETE SET NULL;

ALTER TABLE control_operations
  ALTER COLUMN requested_by DROP NOT NULL;

ALTER TABLE control_operations
  DROP CONSTRAINT IF EXISTS control_operations_requested_by_fkey,
  ADD CONSTRAINT control_operations_requested_by_fkey
    FOREIGN KEY (requested_by) REFERENCES admin_users(id) ON DELETE SET NULL;

ALTER TABLE software_activity_logs
  ALTER COLUMN performed_by DROP NOT NULL;

ALTER TABLE software_activity_logs
  DROP CONSTRAINT IF EXISTS software_activity_logs_performed_by_fkey,
  ADD CONSTRAINT software_activity_logs_performed_by_fkey
    FOREIGN KEY (performed_by) REFERENCES admin_users(id) ON DELETE SET NULL;
