// Source-bound findings for the workspace storage ASCII root migrations.
module.exports = [
  ...['definer-public', 'function-acl'].map((rule) => ({
    path: 'apps/database/supabase/migrations/20261122181200_workspace_storage_ascii_roots.sql',
    line: 6,
    rule,
    fileDigest:
      '71caf459cd0aa9b657f2f02319f0df45ed77f783d089bda39fa792ba2d789cdc',
    digest: '001cc9d9b31d45c1064c43b3479d794ec749f4af2607ba5008cdf0ac53d4259b',
    class: 'fixed-forward',
    requiredMigration:
      'apps/database/supabase/migrations/20261122182652_workspace_storage_ascii_root_grants.sql',
    reason:
      'The follow-up revokes EXECUTE on this exact SECURITY DEFINER signature from PUBLIC and anon and grants it only to authenticated and service_role; the definer guard binds that follow-up by digest and rejects later regrants.',
  })),
  {
    path: 'apps/database/supabase/migrations/20261130012500_workspace_review_grant_entitlement_boundaries.sql',
    line: 35,
    rule: 'function-acl',
    fileDigest:
      '78bb65ef80c9f2496557aadc3c696cf22c00da204cbf5b074ebfed9bb6d11619',
    digest: '57a9228e7e88347537b4fd1bdea6aa684ccd0f2cb1d74af5e5a18dcc37649881',
    reason:
      'Reviewed SECURITY DEFINER public.get_workspace_storage_limit(uuid) with a pinned search_path and a caller check that rejects non-members before the grant-aware tier lookup. The file revokes EXECUTE from PUBLIC and anon and grants only authenticated and service_role under the signature-reviewed existing-authenticated-storage-contract marker, matching the applied 20261030113003 ACL; pgTAP workspace-review-grant-boundaries asserts anon has no EXECUTE. Only the literal REVOKE ALL ... authenticated spelling is missing. The applied bytes stay pinned by security-definer-blocks and the production manifest, so no edit or new migration is made. Owner: Iris (platform landing) with the Security desk; follow-up: restate this ACL with REVOKE ALL in the next reviewed forward migration and delete this entry; expires 2026-12-07.',
  },
];
