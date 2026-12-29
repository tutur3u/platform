// Scope covers all exported HTTP methods. Each digest pins
// the route. `imports` names the shared files its authorization relies on, which
// security-route-shared-reviews.json pins once for every route.
const {
  supabaseCookieImports,
} = require('./security-route-reviewed-signed-in-auth-pins');
const review = {
  reviewer: 'helper t1',
  reviewed: '2026-12-23',
  review_by: '2027-01-21',
};

module.exports = {
  'apps/web/src/app/api/cli/auth/start/route.ts': {
    ...review,
    digest: '08f83bb4a5977836175ec680f45e271ae606045e61e8f8112ea5664e5c08d9d9',
    scope:
      'GET mints a CLI handoff only on canonical top-level navigation, with a verified Supabase browser session, matching subject, valid callback or copy mode and required MFA. With no session it only redirects to /login and returns no token (route.ts:291–292,131–138). On this refusal the handler sets no cookie and writes no database state. After successful sign-in and authorization it mints the handoff through a database RPC, with Worker-only audiences excluded by the mint. Its cookie client may refresh or clear the caller’s stale cookie (route.ts:288). The returnUrl uses the pinned path (route.ts:269) and request origin. Only a wildcard bind origin (route.ts:65,107) uses the configured origin (route.ts:74–80,111). Without a configured origin it tries x-forwarded-host (route.ts:116), then falls back to the canonical origin (route.ts:121). There is no registered-origin check. The OpenNext build of Web configures NEXT_PUBLIC_WEB_APP_URL and NEXT_PUBLIC_APP_URL as https://tuturuuu.com.',
    evidence:
      '.github/workflows/web-opennext.yaml:154–155,276–277 sets those origins. The vinext build reads both from its environment (.github/workflows/web-vinext-families-build.yaml:144,151).',
    imports: [
      'packages/auth/src/app-redeem-proof.ts',
      'packages/utils/src/required-mfa-transfer.ts',
      ...supabaseCookieImports,
      'apps/web/src/lib/auth/cli-login-page-headers.ts',
      'packages/auth/src/cross-app/generate-server.ts',
      'packages/auth/src/cross-app/server.ts',
      'packages/supabase/src/next/auth-session-user.ts',
      'packages/supabase/src/next/server.ts',
      'packages/utils/src/required-mfa-policy.ts',
      'packages/utils/src/required-mfa-request.ts',
      'packages/utils/src/request-verified-user.ts',
      'packages/utils/src/session-assurance.ts',
    ],
  },
};
