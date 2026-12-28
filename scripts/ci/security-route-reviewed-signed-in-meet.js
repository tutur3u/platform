// Scope covers all exported HTTP methods. Each digest pins
// the route. `imports` names the shared files its authorization relies on, which
// security-route-shared-reviews.json pins once for every route.
const {
  supabaseCookieImports,
  workspaceRolePermissionImports,
} = require('./security-route-reviewed-signed-in-auth-pins');
const {
  parleyAccessImports,
} = require('./security-route-reviewed-signed-in-meet-pins');

const appTokenImports = [
  'packages/utils/src/required-mfa-policy.ts',
  'packages/utils/src/app-coordination-token.ts',
  'packages/utils/src/session-assurance.ts',
  'packages/supabase/src/app-session-credentials.ts',
];

const workspaceRoleImports = [
  'packages/utils/src/creator-grant-permissions.ts',
  'packages/utils/src/explicit-grant-permissions.ts',
];

const webSessionImports = ['apps/web/src/lib/server-timing.ts'];

const commonImports = [
  ...supabaseCookieImports,
  ...appTokenImports,
  'packages/auth/src/app-coordination.ts',
  'packages/auth/src/app-session-core.ts',
  'packages/auth/src/app-session-policy.ts',
  'packages/auth/src/app-session-user.ts',
  'packages/auth/src/app-session.ts',
  'packages/supabase/src/next/auth-session-user.ts',
  'packages/supabase/src/next/server.ts',
];

const review = {
  reviewer: 'helper t1',
  reviewed: '2026-12-23',
  review_by: '2027-01-21',
};

module.exports = {
  'apps/meet/src/app/api/meet-mira/account/route.ts': {
    ...review,
    digest: '218c0002b66ce87109491918b4e88ab391ba7d5d9bc2deb1387e07edab0893d3',
    scope:
      'GET and POST require a Meet app session or Supabase session fallback. GET reads only the caller’s confirmation. POST requires same origin and expectedActorId equal to the caller for confirmation or withdrawal. Withdrawal resets the caller’s sessions and those tied to meetings they own.',
    imports: [
      ...commonImports,
      'packages/auth/src/supabase-session-user.ts',
      'packages/meet-core/src/features/live-assistant/privacy-reset.ts',
      'packages/meet-core/src/features/live-assistant/server/account-confirmation.ts',
      'packages/satellite/src/auth-request.ts',
      'packages/satellite/src/auth.ts',
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/meet/settings/route.ts': {
    ...review,
    digest: '59c6be9378490ca8959f3530094cec742c94583b3111d6d0aadb10c03c0986a7',
    scope:
      'GET and PUT require a Supabase cookie or access bearer or an accepted first-party or CLI app session and manage_workspace_settings in the resolved workspace. PUT records the authenticated actor.',
    imports: [
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/legacy-api-routes/v1/users/me/session-auth.ts',
      'apps/web/src/lib/api-auth-app-session.ts',
      'apps/web/src/lib/api-auth-audiences.ts',
      'apps/web/src/lib/api-auth.ts',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts',
      'apps/web/src/lib/workspace-route-access.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/meetings/[meetingId]/realtime-token/route.ts':
    {
      ...review,
      digest:
        'c75cf461838cbc28d02052585b6f46e53ffec4391dc3e51ad54633c195763e4a',
      scope:
        'POST requires sign-in via Supabase cookie or access bearer or a Meet app session. In an active event room belonging to the requested workspace, link and signed_in modes admit any signed-in account without workspace membership. Allowlist mode admits listed accounts, hosts and co-hosts. Ordinary meetings require workspace membership, matching meeting workspace, and applicable Parley or QA entitlement. For ordinary non-Parley rooms with classroom limits enabled, the capacity policy also gates free-tier rooms on verified staff or the active QA host exception.',
      imports: [
        'packages/utils/src/feature-tier-policy.ts',
        'packages/utils/src/meet-classroom-policy.ts',
        'packages/utils/src/meet-duration.ts',
        'packages/utils/src/qa-test-account.ts',
        ...parleyAccessImports,
        ...webSessionImports,
        ...workspaceRoleImports,
        ...commonImports,
        'apps/web/src/lib/api-auth-app-session.ts',
        'apps/web/src/lib/api-auth-audiences.ts',
        'apps/web/src/lib/api-auth.ts',
        'apps/web/src/lib/app-coordination/external-app-bearer.ts',
        'apps/web/src/lib/app-coordination/external-app-workspace.ts',
        'apps/web/src/lib/app-coordination/reserved-app-names.ts',
        'packages/meet-core/src/parley-access.ts',
        'packages/meet-core/src/parley/repository.ts',
        'packages/utils/src/meet-event-room-contract.ts',
        'packages/utils/src/meet-event-rooms-server.ts',
        'packages/utils/src/meet-qa-entitlement.ts',
        'packages/utils/src/permissions.tsx',
        'packages/utils/src/workspace-helper.ts',
        ...workspaceRolePermissionImports,
      ],
      evidence:
        'apps/docs/platform/features/meet-event-rooms.mdx:58 describes the workspace-scoped token endpoint’s separate attendee policy.',
    },
};
