// These modules select and validate Supabase cookies for both server clients.
const supabaseCookieImports = {
  'packages/supabase/src/shared-cookie-domains.ts':
    '55f71d1a74601f039b4835ec337186d3a4732c0fff6d8cc4da48477aa72429b2',
  'packages/supabase/src/forwarded-host.ts':
    'fd0f64b2e69518d17ff9a71b2b004f7c02bb2c6fd2c52ec0d4121fd52740e8ce',
  'packages/supabase/src/next/auth-cookie-sanitizer.ts':
    '7f2e81cb7c4c8e24e6704a0c3ef97b28b9df141d9d91d8447eadeb6b6aa13e4c',
  'packages/supabase/src/next/common.ts':
    '774b113b96fad4f329ca38db4b3bfbc66143a6d7838e083aa7ec6440f79fc8b9',
};

const workspaceRolePermissionImports = {
  'apps/database/supabase/migrations/20261202141608_qa_workspace_admin_grants.sql':
    '51638b0982670a803d39b7de75d13838ce30728f73a3958160829b215f5e6be6',
  'packages/utils/src/workspace-role-permissions.ts':
    '675d63d40b7e628ddfc28f985b241e596338d13dd01652b3e8d0485e7be3a129',
};

module.exports = { supabaseCookieImports, workspaceRolePermissionImports };
