const {
  supabaseCookieImports,
} = require('./security-route-reviewed-signed-in-auth-pins');
const review = {
  reviewer: 'independent reviewer (route permissions)',
  reviewed: '2026-12-29',
  review_by: '2027-01-25',
};
const managementImports = [
  ...supabaseCookieImports,
  'packages/supabase/src/next/server.ts',
  'packages/utils/src/required-mfa-request.ts',
  'packages/utils/src/required-mfa-policy.ts',
  'packages/utils/src/required-mfa-lineage.ts',
  'packages/supabase/src/request/server.ts',
  'apps/web/src/lib/sso/identity.ts',
  'apps/web/src/lib/sso/store.ts',
  'apps/web/src/lib/sso/config.ts',
  'apps/web/src/lib/sso/trusted-certificates.ts',
  'packages/sso/src/issuance/policy.ts',
  'apps/web/src/lib/sso/management.ts',
  'apps/web/src/lib/sso/management-schema.ts',
  'packages/utils/src/constants.ts',
  'apps/database/supabase/migrations/20261223060094_sso_conflict_code.sql',
  'apps/database/supabase/migrations/20261202202500_harden_qa_workspace_admin_grants.sql',
  'apps/database/supabase/migrations/20261022100004_sso_management_rpcs.sql',
];
module.exports = {
  'apps/mail/src/app/api/v1/mail/domains/[domainId]/catch-all/route.ts': {
    ...review,
    digest: 'dc0811b8e648eea487120a7b2f543c3c4b8b18d6b1f4fecff50a51030a1ed894',
    scope:
      'GET and PATCH require authenticated root workspace membership before domain configuration access. The RPC also checks the actor.',
    imports: [
      ...supabaseCookieImports,
      'packages/supabase/src/next/server.ts',
      'packages/utils/src/workspace-helper.ts',
      'packages/utils/src/constants.ts',
      'apps/database/supabase/migrations/20261126163548_allow_same_workspace_cross_domain_mail_catch_all.sql',
    ],
  },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/[taskId]/share-links/route.ts':
    {
      reviewer: 'independent reviewer (task sharing)',
      reviewed: '2027-01-01',
      review_by: '2027-01-29',
      digest:
        'db7017156c5379b88f90c2a7cf30e9ce2c528630802f7344100e468cfb44504c',
      scope:
        'GET, PATCH and DELETE require full membership (type MEMBER, not a guest) and a task on a board in the requested workspace. No further right is required. GET creates the link if there is none, and only then checks that sharing is allowed. PATCH and DELETE do not check it. Changes are scoped to the link of that task. Setting public access to view, or changing invite-only, is limited to the root workspace.',
      imports: [
        ...supabaseCookieImports,
        'packages/supabase/src/next/server.ts',
        'packages/utils/src/workspace-helper.ts',
        'packages/utils/src/constants.ts',
        'apps/tasks/src/lib/task-perm-helper.ts',
        'apps/tasks/src/lib/app-session-user.ts',
        'apps/tasks/src/lib/workspace-helper.ts',
        'packages/satellite/src/workspace-access.ts',
        'packages/auth/src/app-session.ts',
        'packages/auth/src/app-session-core.ts',
        'packages/auth/src/app-session-policy.ts',
        'packages/auth/src/app-session-user.ts',
        'packages/auth/src/supabase-session-user.ts',
        'packages/supabase/src/request/server.ts',
        'packages/supabase/src/next/auth-session-user.ts',
        'packages/auth/src/app-coordination.ts',
        'packages/auth/src/cli-session.ts',
        'packages/utils/src/app-coordination-token.ts',
        'packages/utils/src/required-mfa-policy.ts',
        'packages/utils/src/session-assurance.ts',
        'apps/database/supabase/migrations/20260107201826_task_sharing.sql',
      ],
    },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/[taskId]/shares/route.ts':
    {
      ...review,
      digest:
        'a9093d76cec241041532d7d214e5e4db42d5dc535bec48b97d42c02cb36947c5',
      scope:
        'GET, POST, DELETE and PATCH require membership and a task on a board in the requested workspace. Creation checks sharing policy and account recipient membership. Changes are scoped to the task.',
      imports: [
        ...supabaseCookieImports,
        'packages/supabase/src/next/server.ts',
        'packages/utils/src/workspace-helper.ts',
        'packages/utils/src/constants.ts',
        'apps/tasks/src/lib/task-perm-helper.ts',
        'apps/tasks/src/lib/app-session-user.ts',
        'apps/tasks/src/lib/workspace-helper.ts',
        'packages/satellite/src/workspace-access.ts',
        'packages/auth/src/app-session.ts',
        'packages/auth/src/app-session-core.ts',
        'packages/auth/src/app-session-policy.ts',
        'packages/auth/src/app-session-user.ts',
        'packages/auth/src/supabase-session-user.ts',
        'packages/supabase/src/request/server.ts',
        'packages/supabase/src/next/auth-session-user.ts',
        'packages/auth/src/app-coordination.ts',
        'packages/auth/src/cli-session.ts',
        'packages/utils/src/app-coordination-token.ts',
        'packages/utils/src/required-mfa-policy.ts',
        'packages/utils/src/session-assurance.ts',
        'apps/database/supabase/migrations/20260107201826_task_sharing.sql',
      ],
    },
  'apps/web/src/app/api/v1/sso/transactions/[transactionId]/name/route.ts': {
    ...review,
    digest: 'be6bb0567421a90ae1223707578d36c03b51f64db2efb589c53cb9f440a4a43a',
    scope:
      'POST requires a bound browser transaction, CSRF validation, verified identity and MFA policy, membership, assignment and approved email. Only the caller can complete their missing name.',
    imports: [
      ...supabaseCookieImports,
      'packages/supabase/src/next/server.ts',
      'packages/utils/src/required-mfa-request.ts',
      'packages/utils/src/required-mfa-policy.ts',
      'packages/utils/src/required-mfa-lineage.ts',
      'packages/supabase/src/request/server.ts',
      'apps/web/src/lib/sso/identity.ts',
      'apps/web/src/lib/sso/store.ts',
      'apps/web/src/lib/sso/config.ts',
      'apps/web/src/lib/sso/trusted-certificates.ts',
      'packages/sso/src/issuance/policy.ts',
      'apps/database/supabase/migrations/20261223060094_sso_conflict_code.sql',
      'apps/database/supabase/migrations/20261223060093_sso_pilot_readiness.sql',
      'apps/database/supabase/migrations/20261022100005_sso_transaction_rpcs.sql',
      'apps/web/src/lib/sso/http.ts',
      'apps/web/src/lib/sso/browser-state.ts',
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/sso/clients/[clientId]/emails/route.ts':
    {
      ...review,
      digest:
        '98f9488b2fceb4ea6171ed7cc3502503ecafe5977a6001ec9a0aea5a6f283860',
      scope:
        'PUT requires manage_sso_clients in this workspace and recent MFA for the same account before changing approved client emails through the scoped RPC.',
      imports: [
        ...managementImports,
        'apps/database/supabase/migrations/20261022100005_sso_transaction_rpcs.sql',
      ],
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/sso/clients/[clientId]/keys/route.ts':
    {
      ...review,
      digest:
        'fedd002406b812940023295ae91e2d10237659e77fc1ea92056c5d296c5529e3',
      scope:
        'POST and PUT require manage_sso_clients in this workspace and recent MFA for the same account before registering or changing client keys through scoped RPCs.',
      imports: managementImports,
    },
  'apps/web/src/legacy-api-routes/ai/objects/year-plan/route.ts': {
    ...review,
    digest: '866ab4e2011fcf5fb7bfe7051faa6e15b18f2629b199d4eaa402562e389dfabc',
    scope:
      'POST requires an authenticated email and enabled AI access for the forwarded session before generation. Provider policy applies. Optional memory settings are scoped to this user and checked for workspace membership. The model is returned unchanged.',
    imports: [
      ...supabaseCookieImports,
      'packages/supabase/src/next/server.ts',
      'apps/web/src/lib/web-identity-abuse-guard.ts',
      'apps/database/supabase/migrations/20260531190000_ai_memory_supermemory_settings.sql',
      'packages/ai/src/memory/scope.ts',
      'packages/ai/src/memory/middleware.ts',
      'packages/ai/src/memory/settings.ts',
      'packages/ai/src/memory/config.ts',
      'apps/web/src/lib/api-auth-app-session.ts',
      'apps/web/src/lib/api-auth-audiences.ts',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts',
      'packages/auth/src/app-session.ts',
      'packages/auth/src/app-session-core.ts',
      'packages/auth/src/app-session-policy.ts',
      'packages/auth/src/app-session-user.ts',
      'apps/web/src/lib/api-auth.ts',
      'apps/web/src/lib/ai-whitelist/email-repository.ts',
      'packages/ai/src/object/year-plan/route.ts',
      'packages/ai/src/routing/legacy-provider-policy.ts',
      'packages/internal-api/src/ai.ts',
      'packages/internal-api/src/client.ts',
      'apps/web/src/app/api/v1/ai/whitelist/me/route.ts',
      'apps/web/src/legacy-api-routes/v1/ai/whitelist/me/route.ts',
    ],
  },
};
