-- NetBounce Control Center - Migration 0010 (FINAL - complete delete fix)
-- Safe to run multiple times. Fixes application deletion regardless of the
-- current trigger/constraint state of the database:
--   Step 1: remove every non-internal trigger on the two audit tables
--   Step 2: re-create the append-only triggers WITH the ON DELETE SET NULL permit
--   Step 3: normalise every foreign key action (audit links -> SET NULL,
--           operations/health checks -> CASCADE)

-- ============================================================================
-- Step 1: Drop ALL non-internal triggers on the audit tables (any name)
-- ============================================================================
DO $$
DECLARE
  t RECORD;
BEGIN
  DROP TABLE IF EXISTS _nb_trig_cleanup;
  CREATE TEMP TABLE _nb_trig_cleanup AS
  SELECT tgname, tgrelid::regclass AS tbl
  FROM pg_trigger
  WHERE tgrelid IN ('security_events'::regclass, 'software_activity_logs'::regclass)
    AND NOT tgisinternal;

  FOR t IN SELECT * FROM _nb_trig_cleanup LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %s', t.tgname, t.tbl);
    RAISE NOTICE 'Dropped trigger % on %', t.tgname, t.tbl;
  END LOOP;

  DROP TABLE _nb_trig_cleanup;
END $$;

-- ============================================================================
-- Step 2: Re-create both append-only triggers with the permit clause
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_security_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  -- Permit only PostgreSQL ON DELETE SET NULL referential actions: they run
  -- their UPDATE from inside the RI trigger (pg_trigger_depth() = 2). The
  -- previous parent-gone NOT EXISTS() check failed inside the RI context
  -- because the parent row was still visible there.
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

DROP TRIGGER IF EXISTS trg_immutable_activity_logs ON software_activity_logs;
CREATE TRIGGER trg_immutable_activity_logs
BEFORE UPDATE OR DELETE ON software_activity_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- ============================================================================
-- Step 3: Normalise every foreign key action
-- ============================================================================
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
      ELSE 'n'  -- SET NULL for all audit and reference links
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

-- ============================================================================
-- Step 4 (verification): show the live state after the fix
-- ============================================================================
SELECT conrelid::regclass AS table_name, conname,
       CASE confdeltype
         WHEN 'c' THEN 'CASCADE'
         WHEN 'n' THEN 'SET NULL'
         WHEN 'a' THEN 'NO ACTION'
         WHEN 'r' THEN 'RESTRICT'
         WHEN 'd' THEN 'SET DEFAULT'
       END AS on_delete
FROM pg_constraint
WHERE contype = 'f'
  AND confrelid IN ('software_registry'::regclass, 'admin_users'::regclass, 'control_operations'::regclass)
ORDER BY 1;
