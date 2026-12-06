-- NetBounce Control Center - Migration 0012
-- Fixes get_edge_access_status(): the live version was returning an empty row
-- set for EVERY hostname (even correctly registered, ACTIVE, gateway-verified
-- apps), so edge middleware always "failed open" and OFF never blocked.
--
-- Change: match purely on normalized_hostname (case-insensitive). The
-- gateway_reference->>'dnsMode' = 'DIRECT_VERCEL_MIDDLEWARE' filter is removed
-- so apps registered under any gateway mode (including rows whose mode drifted,
-- e.g. the Demo CRM showing CLOUDFLARE_DNS) still resolve. Access decisions stay
-- in the middleware: it blocks only when registration_status = 'ACTIVE' AND
-- access_status = 'OFF'.
--
-- NOTE: the live function's OUT/return row type differs from ours (42P13), so a
-- plain CREATE OR REPLACE fails. DROP first, then recreate with the signature
-- the middleware's RPC call expects (target_hostname TEXT).

DROP FUNCTION IF EXISTS public.get_edge_access_status(TEXT);

CREATE FUNCTION public.get_edge_access_status(target_hostname TEXT)
RETURNS TABLE (
  access_status TEXT,
  registration_status TEXT,
  state_version BIGINT
) AS $$
  SELECT
    s.access_status::TEXT,
    s.registration_status::TEXT,
    s.state_version::BIGINT
  FROM public.software_registry s
  WHERE LOWER(s.normalized_hostname) = LOWER(TRIM(target_hostname))
  LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER STABLE;

-- Middleware calls this with the publishable (anon) key.
REVOKE ALL ON FUNCTION public.get_edge_access_status(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_edge_access_status(TEXT) TO anon, authenticated, service_role;
