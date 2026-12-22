// Scope covers all exported HTTP methods. Digests pin the route and its authorization dependencies.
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
    imports: {
      'packages/auth/src/app-redeem-proof.ts':
        'a49d2d1f8e7895c6f65d31ab40b8511b8aa69e9a07381678b43e5c6cf15142e0',
      'packages/utils/src/required-mfa-transfer.ts':
        '155c55f2237fc9fc52aee8dc1bf4540069e7935bc516aa2da8e9d198b1336ad6',
      ...supabaseCookieImports,
      'apps/web/src/lib/auth/cli-login-page-headers.ts':
        'd30de10350d2b7eea5f6161dd3eabcf649c3ee5fa0c685f77b8dd693a8f177f0',
      'packages/auth/src/cross-app/generate-server.ts':
        'c0629f800b4171e99e3b238e14d16e0eaa43727adcb48e349a8c95090793166b',
      'packages/auth/src/cross-app/server.ts':
        '34ba16ed51665d9d4cb8d24cc6a5fd098eff21d4a1294322e33d403f42e18d51',
      'packages/supabase/src/next/auth-session-user.ts':
        'f032d69bd3949b56f7a1199e5fd7aba9ef60cb190caa808862ac81d3e8f6b13a',
      'packages/supabase/src/next/server.ts':
        'a097dd3bc27053a6b4a6b59de8e6c1179ab56d3221579b49882dc4469d6c3b5c',
      'packages/utils/src/required-mfa-policy.ts':
        '93c91e5e5a3e808db9e28df33659c74cfefa8ef6a34c87159402acf14dbe9a12',
      'packages/utils/src/required-mfa-request.ts':
        '93537881e8e4d657594ee011c6bcee57ed216364ed9dbdcc30670ee21ccd385e',
    },
  },
};
