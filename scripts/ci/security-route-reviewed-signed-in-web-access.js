// Scope covers all exported HTTP methods. Each digest pins
// the route. `imports` names the shared files its authorization relies on, which
// security-route-shared-reviews.json pins once for every route.
const {
  supabaseCookieImports,
  workspaceRolePermissionImports,
} = require('./security-route-reviewed-signed-in-auth-pins');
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

const review = {
  reviewer: 'helper t1',
  reviewed: '2026-12-23',
  review_by: '2027-01-21',
};
const voiceReview = {
  ...review,
  reviewer: 'independent reviewer (chat and voice routes)',
};

const cliRegistryImports = [
  'apps/database/supabase/migrations/20261130001500_cli_remote_sessions.sql',
];

module.exports = {
  'apps/web/src/legacy-api-routes/auth/logout/route.ts': {
    reviewer: 'independent reviewer (Web identity)',
    reviewed: '2026-12-28',
    review_by: '2027-01-22',
    digest: '5bd764c9e782fb89acbdf4f03b5f968d342cbc0de462e8bef8ee483ca6a8df0f',
    scope:
      'POST accepts an approved origin or an absent Origin with same-origin Fetch Metadata. Revocation uses the resolved caller and sign-out is local.',
    imports: [
      ...supabaseCookieImports,
      'apps/web/src/legacy-api-routes/v1/auth/accounts/cors.ts',
      'packages/utils/src/first-party-cors.ts',
      'apps/web/src/lib/auth/sign-out-credentials.ts',
      'packages/supabase/src/next/auth-session-user.ts',
    ],
  },
  'apps/web/src/app/api/cli/auth/refresh/route.ts': {
    ...review,
    reviewer: 'independent reviewer (session renewal)',
    reviewed: '2026-12-28',
    review_by: '2027-01-22',
    digest: '874281358a8d6c0d5a3f947d623299759fc54d9e4a290fe8519a03db4464e40d',
    scope:
      'POST requires a verified CLI refresh token from the request body. Replay and rate-limit checks apply. The refresh is refused when the replay store is missing or fails. Only a non-production runtime with no store configured continues. A token issued before the account ended its sessions is refused, and so is every token while that time cannot be read. Current account and renewal policy checks, including required MFA, run before token use is recorded. A registered token refreshes only its owner’s active registry session. After those checks, a legacy token with no registry ID attempts interactive registration and can reissue unregistered if registration fails. Credentials are reissued only for the verified owner under the configured lifetime policy. Registered remote access tokens also use the shorter remote lifetime cap.',
    imports: [
      ...cliRegistryImports,
      'apps/web/src/lib/app-coordination/session-policy.ts',
      'apps/web/src/lib/auth/app-session-end.ts',
      'apps/web/src/lib/auth/external-app-refresh.ts',
      'apps/web/src/lib/cli-sessions/remote-token.ts',
      'packages/utils/src/abuse-guard/replay-guard.ts',
      'packages/utils/src/abuse-guard/select.ts',
      'packages/utils/src/abuse-guard/source.ts',
      ...appTokenImports,
      'apps/web/src/lib/cli-sessions/store.ts',
      'packages/auth/src/app-coordination.ts',
      'packages/auth/src/app-session-core.ts',
      'packages/auth/src/app-session-policy.ts',
      'packages/auth/src/app-session-user.ts',
      'packages/auth/src/app-session.ts',
      'packages/auth/src/cli-session.ts',
      'packages/supabase/src/next/user.ts',
      'packages/utils/src/email/staff-session.ts',
      'packages/utils/src/required-mfa-policy.ts',
    ],
  },
  'apps/web/src/app/api/cli/auth/remote/token/route.ts': {
    ...review,
    reviewer: 'independent reviewer (session renewal)',
    reviewed: '2026-12-26',
    digest: '0f840c87b8c81b42ea38cd03610065be982da879f13d0aa9f59e7df1269ab3b9',
    scope:
      'POST requires a verified CLI access bearer with a recognized session ID and a CLI refresh proof for the same user and session. Current identity and required MFA are rechecked before the registry call. The mint is refused when the account ended its sessions after the proof was issued, and while that time cannot be read. The mint requires an active interactive session owned by the caller. Requested scopes must be a nonempty subset of the minting session, or inherit that session’s scopes when omitted. The registry rate limits mints and records bounded allow and deny attempts. A new single-use remote token is bound to that owner and originating session.',
    imports: [
      ...cliRegistryImports,
      'apps/web/src/lib/app-coordination/session-policy.ts',
      'apps/web/src/lib/auth/app-session-end.ts',
      ...appTokenImports,
      'apps/web/src/lib/cli-sessions/remote-login-handlers.ts',
      'apps/web/src/lib/cli-sessions/remote-token.ts',
      'apps/web/src/lib/cli-sessions/store.ts',
      'packages/auth/src/app-coordination.ts',
      'packages/auth/src/app-session-core.ts',
      'packages/auth/src/app-session-policy.ts',
      'packages/auth/src/app-session-user.ts',
      'packages/auth/src/app-session.ts',
      'packages/auth/src/cli-session.ts',
      'packages/supabase/src/next/user.ts',
      'packages/utils/src/email/staff-session.ts',
      'packages/utils/src/required-mfa-policy.ts',
    ],
  },
  'apps/web/src/app/api/cli/sessions/[sessionId]/route.ts': {
    ...review,
    digest: 'cf0386c31c1374d52160d38a962ddcae66a85ad4dae216aea5d471b1e6e587cf',
    scope:
      'DELETE requires a verified CLI access bearer carrying a recognized session ID and an active caller session. Interactive callers may revoke sessions owned by their account. Remote callers may revoke their own session only. The registry audits the ownership and revocation outcome.',
    imports: [
      ...cliRegistryImports,
      ...appTokenImports,
      'apps/web/src/lib/cli-sessions/remote-token.ts',
      'apps/web/src/lib/cli-sessions/session-handlers.ts',
      'apps/web/src/lib/cli-sessions/store.ts',
      'packages/auth/src/app-coordination.ts',
      'packages/auth/src/app-session-core.ts',
      'packages/auth/src/app-session-policy.ts',
      'packages/auth/src/app-session-user.ts',
      'packages/auth/src/app-session.ts',
      'packages/auth/src/cli-session.ts',
    ],
  },
  'apps/web/src/app/api/cli/sessions/route.ts': {
    ...review,
    digest: '26b511cea7a643720a58d4c0e563d59dfd58934f0ffb390f536a207cf5976bc7',
    scope:
      'GET requires a verified CLI access bearer carrying a recognized session ID. The registry requires the caller’s session to be active and lists only the caller’s unexpired account sessions, including revoked sessions.',
    imports: [
      ...cliRegistryImports,
      ...appTokenImports,
      'apps/web/src/lib/cli-sessions/remote-token.ts',
      'apps/web/src/lib/cli-sessions/session-handlers.ts',
      'apps/web/src/lib/cli-sessions/store.ts',
      'packages/auth/src/app-coordination.ts',
      'packages/auth/src/app-session-core.ts',
      'packages/auth/src/app-session-policy.ts',
      'packages/auth/src/app-session-user.ts',
      'packages/auth/src/app-session.ts',
      'packages/auth/src/cli-session.ts',
    ],
  },
  'apps/web/src/app/api/v1/assistant/live/eligibility/route.ts': {
    ...review,
    digest: '2c81c120dfef376e5a6326d64a96b73943d1f3da8601b69c45c423993b6f5892',
    scope:
      'POST requires a Supabase cookie or access bearer and workspace membership before returning actor-specific Live eligibility and personal billing. A signed-in nonmember receives a generic role_not_allowed result. Mobile eligibility also checks AI consent.',
    imports: [
      ...supabaseCookieImports,
      ...workspaceRoleImports,
      ...appTokenImports,
      'apps/web/src/app/api/v1/live/eligibility/shared.ts',
      'apps/web/src/lib/live/eligibility.ts',
      'apps/web/src/lib/live/mobile-billing.ts',
      'packages/ai/src/chat/ai-data-consent.ts',
      'packages/supabase/src/next/auth-session-user.ts',
      'packages/supabase/src/next/server.ts',
      'packages/utils/src/ai-consent-session.ts',
      'packages/utils/src/ai-data-consent-store.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/web/src/app/api/v1/assistant/live/token/route.ts': {
    ...voiceReview,
    digest: '20e1c0ad8125da9d037696dfdf8151da867cf65271afeafde1a941a580037636',
    scope:
      'POST requires a Supabase cookie or access bearer or a valid x-tuturuuu-ai-temp-auth token. A bound temporary token must match the requested workspace. An unbound token can continue to the same actor membership check. Workspace membership, voice tier, stored AI consent and personal billing eligibility gate all Live token minting.',
    imports: [
      'packages/utils/src/feature-tier-policy.ts',
      ...supabaseCookieImports,
      ...workspaceRoleImports,
      ...appTokenImports,
      'apps/web/src/lib/feature-tiers.ts',
      'apps/web/src/lib/live/eligibility.ts',
      'apps/web/src/lib/live/mobile-billing.ts',
      'packages/ai/src/chat/ai-data-consent.ts',
      'packages/supabase/src/next/auth-session-user.ts',
      'packages/supabase/src/next/server.ts',
      'packages/utils/src/ai-consent-session.ts',
      'packages/utils/src/ai-data-consent-store.ts',
      'packages/utils/src/ai-temp-auth-constants.ts',
      'packages/utils/src/ai-temp-auth.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/required-mfa-app-session.ts',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/web/src/app/api/v1/live/eligibility/route.ts': {
    ...review,
    digest: '7d1cdc02a248d68fbd9a3300a5d9ce34f36da8dad3e18389a3660a687a086846',
    scope:
      'GET requires a Supabase cookie or access bearer and workspace membership for actor-specific Live eligibility and billing. Billing is limited to the caller’s personal workspace or authorized access workspace. A signed-in nonmember receives only a generic role_not_allowed result.',
    imports: [
      ...supabaseCookieImports,
      ...workspaceRoleImports,
      'apps/web/src/app/api/v1/live/eligibility/shared.ts',
      'apps/web/src/lib/live/eligibility.ts',
      'apps/web/src/lib/live/web-billing.ts',
      'packages/supabase/src/next/auth-session-user.ts',
      'packages/supabase/src/next/server.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/web/src/app/api/v1/live/token/route.ts': {
    ...voiceReview,
    digest: 'b4efa74fcb5fad34f3904a0ad32d4e567edd89f1fe994e23c27d1bb93d7d2a15',
    scope:
      'POST requires a Supabase cookie or access bearer, applicable AI data consent, workspace membership and Live billing/plan eligibility for the caller’s personal workspace or authorized access workspace. Token and relay creation are bound to the authenticated caller.',
    imports: [
      ...supabaseCookieImports,
      ...workspaceRoleImports,
      ...appTokenImports,
      'apps/web/src/lib/live/dashboard-relay.ts',
      'apps/web/src/lib/live/dashboard-token.ts',
      'apps/web/src/lib/live/eligibility.ts',
      'apps/web/src/lib/live/web-billing.ts',
      'packages/ai/src/chat/ai-data-consent.ts',
      'packages/supabase/src/next/auth-session-user.ts',
      'packages/supabase/src/next/server.ts',
      'packages/utils/src/ai-consent-session.ts',
      'packages/utils/src/ai-data-consent-store.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
};
