// These modules select and validate Supabase cookies for both server clients.
const supabaseCookieImports = [
  'packages/supabase/src/shared-cookie-domains.ts',
  'packages/supabase/src/forwarded-host.ts',
  'packages/supabase/src/next/auth-cookie-sanitizer.ts',
  'packages/supabase/src/next/common.ts',
];

const workspaceRolePermissionImports = [
  'apps/database/supabase/migrations/20261202141608_qa_workspace_admin_grants.sql',
  'packages/utils/src/workspace-role-permissions.ts',
];

module.exports = { supabaseCookieImports, workspaceRolePermissionImports };
