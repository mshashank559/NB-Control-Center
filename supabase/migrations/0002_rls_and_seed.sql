-- NetBounce Control Center - RLS Policies & Default Settings
-- All writes are restricted to the backend service role; clients cannot directly mutate tables.

ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE software_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE software_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE software_health_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_settings ENABLE ROW LEVEL SECURITY;

-- Helper function checking whether the current JWT belongs to an active Control Admin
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

-- Read-only policies for active authenticated admins (all mutations go through Backend API)
DROP POLICY IF EXISTS "Admins read admin_users" ON admin_users;
CREATE POLICY "Admins read admin_users"
  ON admin_users FOR SELECT
  TO authenticated
  USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read software_registry" ON software_registry;
CREATE POLICY "Admins read software_registry"
  ON software_registry FOR SELECT
  TO authenticated
  USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read control_operations" ON control_operations;
CREATE POLICY "Admins read control_operations"
  ON control_operations FOR SELECT
  TO authenticated
  USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read software_activity_logs" ON software_activity_logs;
CREATE POLICY "Admins read software_activity_logs"
  ON software_activity_logs FOR SELECT
  TO authenticated
  USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read software_health_checks" ON software_health_checks;
CREATE POLICY "Admins read software_health_checks"
  ON software_health_checks FOR SELECT
  TO authenticated
  USING (is_active_control_admin());

DROP POLICY IF EXISTS "Admins read control_settings" ON control_settings;
CREATE POLICY "Admins read control_settings"
  ON control_settings FOR SELECT
  TO authenticated
  USING (is_active_control_admin());

-- Non-sensitive default configuration
INSERT INTO control_settings (setting_key, setting_value)
VALUES
  ('health_monitor', '{"intervalSeconds": 60, "timeoutMs": 8000, "enabled": true}'::jsonb),
  ('unavailable_response', '{"title": "Site Unreachable", "message": "Check your internet connection or verify that the host is accepting connections.", "statusCode": 503}'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;

-- NOTE: Bootstrap Process Analyst and Man Patel after creating their Supabase Auth users:
-- INSERT INTO admin_users (auth_user_id, name, email, role, is_active)
-- VALUES
--   ('<AUTH_UUID_PROCESS_ANALYST>', 'Process Analyst', 'process-analyst@netbounce.example', 'CONTROL_ADMIN', TRUE),
--   ('<AUTH_UUID_MAN_PATEL>', 'Man Patel', 'man.patel@netbounce.example', 'CONTROL_ADMIN', TRUE);
