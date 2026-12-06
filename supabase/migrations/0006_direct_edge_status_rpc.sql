-- Public-safe RPC returning ONLY ON/OFF edge state for apps explicitly enrolled in DIRECT_VERCEL_MIDDLEWARE mode.
-- Never exposes origin URLs, secrets, admin identities, or Cloudflare-routed applications.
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
