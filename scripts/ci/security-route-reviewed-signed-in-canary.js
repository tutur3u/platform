// Desktop Canary access. Each digest pins the route. `imports` names the shared
// files its authorization relies on, pinned in security-route-shared-reviews.json.
const review = {
  reviewer: 'Desktop Canary implementation owner',
  reviewed: '2027-01-01',
  review_by: '2027-01-29',
};

const sharedImports = [
  'apps/database/supabase/migrations/20260505193000_add_qr_login_challenges.sql',
  'apps/database/supabase/migrations/20260923130000_required_account_mfa.sql',
  'apps/database/supabase/migrations/20261229100043_desktop_canary_access.sql',
  'apps/database/supabase/migrations/20261229100046_desktop_canary_admin.sql',
  'apps/web/src/lib/auth/device-mfa/registry.ts',
  'apps/web/src/lib/auth/mfa-mobile-approval-context.ts',
  'apps/web/src/lib/auth/mfa-mobile-approval.ts',
  'packages/auth/src/mfa-mobile-approval.ts',
  'packages/supabase/src/next/common.ts',
  'packages/supabase/src/next/secret-env.ts',
  'packages/supabase/src/next/server.ts',
  'packages/supabase/src/shared-cookie-domains.ts',
  'packages/utils/src/request-verified-user.ts',
  'packages/utils/src/required-mfa-lineage.ts',
  'packages/utils/src/required-mfa-policy.ts',
  'packages/utils/src/required-mfa-request.ts',
  'packages/utils/src/required-mfa-supabase-session.ts',
  'packages/utils/src/session-assurance.ts',
];

const adminImports = [
  'apps/gateway/src/worker.ts',
  'apps/gateway/src/forwarding-headers.ts',
  'apps/admin/src/lib/admin-access/gate.ts',
  'apps/admin/src/lib/admin-access/manager.ts',
  'apps/admin/src/lib/admin-access/same-origin.ts',
  'apps/admin/src/lib/canary-access.ts',
  'apps/admin/src/lib/infrastructure-admin-access.ts',
  'apps/admin/src/proxy.ts',
  'apps/admin/src/runtime/mounted-bearer.ts',
  'apps/database/supabase/migrations/20261202141608_qa_workspace_admin_grants.sql',
  'apps/database/supabase/migrations/20261202202500_harden_qa_workspace_admin_grants.sql',
  'apps/database/supabase/migrations/20261204020543_personal_workspace_access_boundary.sql',
  'packages/auth/src/app-coordination.ts',
  'packages/auth/src/app-session-core.ts',
  'packages/auth/src/app-session-policy.ts',
  'packages/auth/src/app-session-user.ts',
  'packages/auth/src/app-session.ts',
  'packages/auth/src/csrf.ts',
  'packages/auth/src/proxy/index.ts',
  'packages/auth/src/proxy/logout-fence.ts',
  'packages/auth/src/proxy/mounted-shared-session.ts',
  'packages/auth/src/proxy/response-cookies.ts',
  'packages/auth/src/proxy/signed-refresh.ts',
  'packages/auth/src/proxy/supabase-app-claims.ts',
  'packages/auth/src/supabase-session-user.ts',
  'packages/satellite/src/auth-request.ts',
  'packages/satellite/src/auth.ts',
  'packages/supabase/src/app-session-credentials.ts',
  'packages/supabase/src/forwarded-host.ts',
  'packages/supabase/src/next/auth-cookie-sanitizer.ts',
  'packages/supabase/src/next/auth-session-user.ts',
  'packages/supabase/src/next/ended-sessions.ts',
  'packages/supabase/src/next/moved-account.ts',
  'packages/supabase/src/next/proxy.ts',
  'packages/supabase/src/next/session-renewal.ts',
  'packages/utils/src/api-proxy-assurance.ts',
  'packages/utils/src/api-proxy-guard.ts',
  'packages/utils/src/app-coordination-token.ts',
  'packages/utils/src/app-mounts.ts',
  'packages/utils/src/constants.ts',
  'packages/utils/src/creator-grant-permissions.ts',
  'packages/utils/src/explicit-grant-permissions.ts',
  'packages/utils/src/permissions.tsx',
  'packages/utils/src/required-mfa-app-session.ts',
  'packages/utils/src/required-mfa-credentials.ts',
  'packages/utils/src/required-mfa-proxy.ts',
  'packages/utils/src/required-mfa-runtime.ts',
  'packages/utils/src/required-mfa-session-state.ts',
  'packages/utils/src/workspace-helper.ts',
  'packages/utils/src/workspace-role-permissions.ts',
];

const webImports = [
  'apps/web/src/lib/desktop/provider-session.ts',
  'apps/database/supabase/migrations/20260217110000_add_user_suspensions.sql',
  'apps/database/supabase/migrations/20261129094200_external_app_session_state.sql',
  'apps/web/src/lib/auth/external-session-state.ts',
  'packages/utils/src/abuse-protection/user-suspension.ts',
  'packages/utils/src/email/client.ts',
  'packages/utils/src/email/staff-session.ts',
  'packages/utils/src/qa-test-account.ts',
];

module.exports = {
  'apps/admin/src/app/api/v1/infrastructure/canary-access/route.ts': {
    ...review,
    digest: '2253ef2aa50b5d025ab33bb08a918fafdd3da86f1bfe1457881989fde8b2a971',
    scope:
      'GET lists invitations, policy and account exceptions only for a signed-in Infrastructure app session or shared Supabase browser session whose actor currently has root-workspace MEMBER status and the admin permission. POST requires the same authority, passes the same-origin CSRF check, and permits a revision-checked, idempotent team switch, exception or invitation change only with the same actor’s current-factor MFA proof still unexpired and at most ten minutes old when the mutation is dispatched. Both require DESKTOP_CANARY_ACCESS_ENABLED to equal true, and the private RPCs recheck the actor’s root authority.',
    imports: [...sharedImports, ...adminImports],
  },
  'apps/web/src/app/api/v1/desktop/canary-access/route.ts': {
    ...review,
    digest: '375dbe2c3dafc56337776054f851ac5f8efba36daaaf1de8e16cc03c627a6104',
    scope:
      'POST requires DESKTOP_CANARY_ACCESS_ENABLED to equal true and accepts only the caller’s first-party Supabase access bearer on a bodyless, queryless, cookie-free request. It returns 204 only when the token identifies a live session for the same current, confirmed, unsuspended account, applicable MFA is still valid, and the private RPC confirms an unblocked verified team account with the switch on or an individual allowance, or a current unblocked accepted invitation bound to the same outside account and address. All decisions are bodyless and private no-store.',
    imports: [...sharedImports, ...webImports],
  },
  'apps/admin/src/app/api/v1/infrastructure/canary-access/record/route.ts': {
    ...review,
    digest: '772a756ea57855493719aaa81993806402799c5bdf05a7307bfd2a5149c4e764',
    scope:
      'Disabled unless DESKTOP_CANARY_ACCESS_ENABLED equals true. GET exposes the paginated read-only change record only to verified Admin or first-party sessions with current root MEMBER and admin permission, rechecked in the private RPC.',
    imports: [...sharedImports, ...adminImports],
  },
  'apps/admin/src/app/api/v1/infrastructure/canary-access/installs/route.ts': {
    ...review,
    digest: 'aaf65b1aaeb61d22431d3248454c262dac4dd0ea7e19e9215cb20c1e6a566a89',
    scope:
      'Disabled unless DESKTOP_CANARY_ACCESS_ENABLED equals true. GET returns eligible grouped version reports with independent display keys only to verified Admin or first-party sessions with current root MEMBER and admin permission, rechecked in the private RPC.',
    imports: [...sharedImports, ...adminImports],
  },
  'apps/web/src/app/api/v1/desktop/installs/route.ts': {
    ...review,
    digest: 'f1065417c918f866907d9be2ac920fd34a7378faea84455c9ac3f3d2a4dc8253',
    scope:
      'POST requires DESKTOP_CANARY_ACCESS_ENABLED to equal true. DELETE remains available for withdrawal. Both require a live first-party provider bearer with applicable MFA and no cookie. Only the verified account can write or remove its own report. The RPC bounds daily writes and retained installs per account and grants no access.',
    imports: [...sharedImports, ...webImports],
  },
};
