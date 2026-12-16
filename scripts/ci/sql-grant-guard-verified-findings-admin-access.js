// Source-bound Admin panel access grant findings: two trigger functions whose
// EXECUTE is revoked in the same file but which lack the no-grant (trigger)
// marker. The migration has been applied, so its bytes stay unchanged.
const path =
  'apps/database/supabase/migrations/20261216164500_admin_panel_access_grants.sql';
const fileDigest =
  'a770b3d90ae3a9cfff0e5b1463398b05cfd3f798a700d3457ff3d6c4b83c76ab';
module.exports = [
  {
    path,
    line: 78,
    rule: 'function-acl',
    fileDigest,
    digest: '84627abe3cd5deee38446e90c28037cb6bbf4d8ff3d1cc452bbca634871255d0',
    reason:
      'SECURITY INVOKER trigger function private.admin_panel_access_grants_guard() with search_path pg_catalog, pg_temp, attached only by the BEFORE UPDATE OR DELETE and BEFORE TRUNCATE triggers on private.admin_panel_access_grants; the REVOKE ALL at :114 removes PUBLIC, anon and authenticated and no later statement grants it; a direct call fails because trigger functions run only as triggers; only the no-grant marker is missing; preserve applied 20261216164500 bytes',
  },
  {
    path,
    line: 123,
    rule: 'function-acl',
    fileDigest,
    digest: 'e60855ae585a770ec4e9e3f33e0e886cf099d318cd316a688d5963759b74a41c',
    reason:
      'SECURITY INVOKER trigger function private.admin_panel_access_audit_append_only() with search_path pg_catalog, pg_temp, attached only by the BEFORE UPDATE OR DELETE and BEFORE TRUNCATE triggers on private.admin_panel_access_audit; the REVOKE ALL at :147 removes PUBLIC, anon and authenticated and no later statement grants it; a direct call fails because trigger functions run only as triggers; only the no-grant marker is missing; preserve applied 20261216164500 bytes',
  },
];
