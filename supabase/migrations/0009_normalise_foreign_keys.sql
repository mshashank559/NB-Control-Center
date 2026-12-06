-- NetBounce Control Center - Migration 0009
-- Normalises every foreign key referencing software_registry, admin_users and
-- control_operations to the intended ON DELETE actions, whatever name or action
-- the live constraint currently has:
--   control_operations.software_id, software_health_checks.software_id  -> CASCADE
--   every audit/reference link (activity logs, security events,
--   created_by / requested_by / performed_by)                            -> SET NULL
-- Background: the live database was created with different actions on some of
-- these constraints (e.g. security_events.target_software_id ON DELETE CASCADE),
-- which made the append-only audit triggers raise during application deletion.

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
