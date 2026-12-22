// Scope covers all exported HTTP methods. Digests pin the route and its authorization dependencies.
const {
  supabaseCookieImports,
  workspaceRolePermissionImports,
} = require('./security-route-reviewed-signed-in-auth-pins');
const appTokenImports = {
  'packages/utils/src/required-mfa-policy.ts':
    '93c91e5e5a3e808db9e28df33659c74cfefa8ef6a34c87159402acf14dbe9a12',
  'packages/utils/src/app-coordination-token.ts':
    '4181a4157bf4080ddcc4eaaaf4f87d6acf0261953974c076ec12640499f089c1',
  'packages/utils/src/session-assurance.ts':
    '5caf06a962827a4bbac95983dbe626aaf926d28e79e242b47f09b3c2cad10504',
};

const workspaceRoleImports = {
  'packages/utils/src/creator-grant-permissions.ts':
    '5724ea06fffde342eef16b8f4893a12800ea4f60cf113d4ef5d74860721fc980',
  'packages/utils/src/explicit-grant-permissions.ts':
    '40743b07abf38a67f83ffbe8b7e4850f0c59ea87f4360177592f0dfb59eb0eda',
};

const review = {
  reviewer: 'helper t1',
  reviewed: '2026-12-23',
  review_by: '2027-01-21',
};
// These reviews ended early, so the scan lists their routes until a new review.
const endedReview = { reviewer: 'Codex', review_by: '2026-12-21' };

const cliRegistryImports = {
  'apps/database/supabase/migrations/20261130001500_cli_remote_sessions.sql':
    '5987d8a8eb35656406b330770d14821e4900d6143b436c935b3ce2833a80ac45',
};

module.exports = {
  'apps/web/src/app/api/cli/auth/refresh/route.ts': {
    ...review,
    digest: 'caa5d8f848ca02b27581d4c5ee037e860ae8b3b6b3463f149e6717403de04fbb',
    scope:
      'POST requires a verified CLI refresh token from the request body. Replay and rate-limit checks apply. Store failure denies when replay ownership is assigned and the legacy configuration can continue. A registered token refreshes only its owner’s active registry session before current identity and required MFA checks. After those checks, a legacy token with no registry ID attempts interactive registration and can reissue unregistered if registration fails. Credentials are reissued only for the verified owner under the configured lifetime policy. Registered remote access tokens also use the shorter remote lifetime cap.',
    imports: {
      ...cliRegistryImports,
      'apps/web/src/lib/app-coordination/session-policy.ts':
        '0b5a2cee4ce7bd02b2cf1d9780b4774abdc7cce3927c0e1f54c29ca4a2b883a4',
      'apps/web/src/lib/cli-sessions/remote-token.ts':
        'b92a2334bf0d4b8c4d74a0e0fecd7cf018e2a276c8176ea456c12f1e8d1d37f6',
      'packages/utils/src/abuse-guard/replay-guard.ts':
        'e4e5ef7ac5a1c29344bea4f605beac5657fd37c86385325453f319cb6b1a1571',
      'packages/utils/src/abuse-guard/select.ts':
        '6501ec94858c561f20c9cb774efe1b1e485af2b20d41a4534baad6023e2a6aa2',
      'packages/utils/src/abuse-guard/source.ts':
        'd22b61695aade7605b95dc213112f8c5c8099f4b046503d6f097d89a00374065',
      ...appTokenImports,
      'apps/web/src/lib/cli-sessions/store.ts':
        'baa0324f0097d39d3c9872d28252405e2d23a2e0ee35e47d4edd5f9e506083cb',
      'packages/auth/src/app-coordination.ts':
        '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
      'packages/auth/src/app-session-core.ts':
        '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
      'packages/auth/src/app-session-policy.ts':
        '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
      'packages/auth/src/app-session-user.ts':
        '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
      'packages/auth/src/app-session.ts':
        '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/supabase/src/next/user.ts':
        '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
      'packages/utils/src/email/staff-session.ts':
        '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      'packages/utils/src/required-mfa-policy.ts':
        '93c91e5e5a3e808db9e28df33659c74cfefa8ef6a34c87159402acf14dbe9a12',
    },
  },
  'apps/web/src/app/api/cli/auth/remote/token/route.ts': {
    ...review,
    digest: '0f840c87b8c81b42ea38cd03610065be982da879f13d0aa9f59e7df1269ab3b9',
    scope:
      'POST requires a verified CLI access bearer with a recognized session ID and a CLI refresh proof for the same user and session. Current identity and required MFA are rechecked before the registry call. The mint requires an active interactive session owned by the caller. Requested scopes must be a nonempty subset of the minting session, or inherit that session’s scopes when omitted. The registry rate limits mints and records bounded allow and deny attempts. A new single-use remote token is bound to that owner and originating session.',
    imports: {
      ...cliRegistryImports,
      'apps/web/src/lib/app-coordination/session-policy.ts':
        '0b5a2cee4ce7bd02b2cf1d9780b4774abdc7cce3927c0e1f54c29ca4a2b883a4',
      ...appTokenImports,
      'apps/web/src/lib/cli-sessions/remote-login-handlers.ts':
        'a2ff16082543d254d884f055d1108f4af702218db2e9de746724d6784c0fe110',
      'apps/web/src/lib/cli-sessions/remote-token.ts':
        'b92a2334bf0d4b8c4d74a0e0fecd7cf018e2a276c8176ea456c12f1e8d1d37f6',
      'apps/web/src/lib/cli-sessions/store.ts':
        'baa0324f0097d39d3c9872d28252405e2d23a2e0ee35e47d4edd5f9e506083cb',
      'packages/auth/src/app-coordination.ts':
        '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
      'packages/auth/src/app-session-core.ts':
        '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
      'packages/auth/src/app-session-policy.ts':
        '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
      'packages/auth/src/app-session-user.ts':
        '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
      'packages/auth/src/app-session.ts':
        '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/supabase/src/next/user.ts':
        '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
      'packages/utils/src/email/staff-session.ts':
        '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      'packages/utils/src/required-mfa-policy.ts':
        '93c91e5e5a3e808db9e28df33659c74cfefa8ef6a34c87159402acf14dbe9a12',
    },
  },
  'apps/web/src/app/api/cli/sessions/[sessionId]/route.ts': {
    ...review,
    digest: 'cf0386c31c1374d52160d38a962ddcae66a85ad4dae216aea5d471b1e6e587cf',
    scope:
      'DELETE requires a verified CLI access bearer carrying a recognized session ID and an active caller session. Interactive callers may revoke sessions owned by their account. Remote callers may revoke their own session only. The registry audits the ownership and revocation outcome.',
    imports: {
      ...cliRegistryImports,
      ...appTokenImports,
      'apps/web/src/lib/cli-sessions/remote-token.ts':
        'b92a2334bf0d4b8c4d74a0e0fecd7cf018e2a276c8176ea456c12f1e8d1d37f6',
      'apps/web/src/lib/cli-sessions/session-handlers.ts':
        'e793bf98c6590ce132923d7ef1f507d1ed6021f30d24095dde0dad86814226c6',
      'apps/web/src/lib/cli-sessions/store.ts':
        'baa0324f0097d39d3c9872d28252405e2d23a2e0ee35e47d4edd5f9e506083cb',
      'packages/auth/src/app-coordination.ts':
        '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
      'packages/auth/src/app-session-core.ts':
        '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
      'packages/auth/src/app-session-policy.ts':
        '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
      'packages/auth/src/app-session-user.ts':
        '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
      'packages/auth/src/app-session.ts':
        '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
    },
  },
  'apps/web/src/app/api/cli/sessions/route.ts': {
    ...review,
    digest: '26b511cea7a643720a58d4c0e563d59dfd58934f0ffb390f536a207cf5976bc7',
    scope:
      'GET requires a verified CLI access bearer carrying a recognized session ID. The registry requires the caller’s session to be active and lists only the caller’s unexpired account sessions, including revoked sessions.',
    imports: {
      ...cliRegistryImports,
      ...appTokenImports,
      'apps/web/src/lib/cli-sessions/remote-token.ts':
        'b92a2334bf0d4b8c4d74a0e0fecd7cf018e2a276c8176ea456c12f1e8d1d37f6',
      'apps/web/src/lib/cli-sessions/session-handlers.ts':
        'e793bf98c6590ce132923d7ef1f507d1ed6021f30d24095dde0dad86814226c6',
      'apps/web/src/lib/cli-sessions/store.ts':
        'baa0324f0097d39d3c9872d28252405e2d23a2e0ee35e47d4edd5f9e506083cb',
      'packages/auth/src/app-coordination.ts':
        '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
      'packages/auth/src/app-session-core.ts':
        '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
      'packages/auth/src/app-session-policy.ts':
        '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
      'packages/auth/src/app-session-user.ts':
        '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
      'packages/auth/src/app-session.ts':
        '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
    },
  },
  'apps/web/src/app/api/v1/assistant/live/eligibility/route.ts': {
    ...review,
    digest: '2c81c120dfef376e5a6326d64a96b73943d1f3da8601b69c45c423993b6f5892',
    scope:
      'POST requires a Supabase cookie or access bearer and workspace membership before returning actor-specific Live eligibility and personal billing. A signed-in nonmember receives a generic role_not_allowed result. Mobile eligibility also checks AI consent.',
    imports: {
      ...supabaseCookieImports,
      ...workspaceRoleImports,
      ...appTokenImports,
      'apps/web/src/app/api/v1/live/eligibility/shared.ts':
        'f2e8e8a6723d2c2c7c636cc403174171c79b62f8ec8d47ee060b8c2ab006fc92',
      'apps/web/src/lib/live/eligibility.ts':
        '54c8d5c517e83bfabcc6fc42a1c9a760a8f3e13ad9cba1406f2fa29eaa2a871a',
      'apps/web/src/lib/live/mobile-billing.ts':
        'c4cfb124a258fd458837d20818682e0625f4597ea34a0456e4e4018c75b5aa0b',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/supabase/src/next/auth-session-user.ts':
        'f032d69bd3949b56f7a1199e5fd7aba9ef60cb190caa808862ac81d3e8f6b13a',
      'packages/supabase/src/next/server.ts':
        'a097dd3bc27053a6b4a6b59de8e6c1179ab56d3221579b49882dc4469d6c3b5c',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/web/src/app/api/v1/assistant/live/token/route.ts': {
    ...endedReview,
    digest: '20e1c0ad8125da9d037696dfdf8151da867cf65271afeafde1a941a580037636',
    scope:
      'POST requires a Supabase cookie or access bearer or a valid x-tuturuuu-ai-temp-auth token. A bound temporary token must match the requested workspace. An unbound token can continue to the same actor membership check. Workspace membership, voice tier, stored AI consent and personal billing eligibility gate all Live token minting.',
    imports: {
      'packages/utils/src/feature-tier-policy.ts':
        '3faf6cbc6e61c24ce7b134055d69913c79d5c2a7c27fbb930f60e704fc09e915',
      ...supabaseCookieImports,
      ...workspaceRoleImports,
      ...appTokenImports,
      'apps/web/src/lib/feature-tiers.ts':
        '9e0988ad29fbfcc068df9e24088763971e1cba14511bf243404bb3a5718ac901',
      'apps/web/src/lib/live/eligibility.ts':
        '54c8d5c517e83bfabcc6fc42a1c9a760a8f3e13ad9cba1406f2fa29eaa2a871a',
      'apps/web/src/lib/live/mobile-billing.ts':
        'c4cfb124a258fd458837d20818682e0625f4597ea34a0456e4e4018c75b5aa0b',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/supabase/src/next/auth-session-user.ts':
        'f032d69bd3949b56f7a1199e5fd7aba9ef60cb190caa808862ac81d3e8f6b13a',
      'packages/supabase/src/next/server.ts':
        '3111c531a34c61ebbbdda83d168889ab3a1c2fe85a23976a6e679fea4376ff41',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/ai-temp-auth-constants.ts':
        '9d4a0a02d3caf079239a5299b256ed59a92ed0c510c045540e00b561cac94fe9',
      'packages/utils/src/ai-temp-auth.ts':
        'f6d4fae1d02294dc920aa85622fc1dc8948a71e39f7eda62ebe29a3a7bea3978',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/required-mfa-app-session.ts':
        'de5b53167454d8069ebbe8636d06dcb07b3d9034e4d023db87d7dc8a31ebccb2',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/web/src/app/api/v1/live/eligibility/route.ts': {
    ...review,
    digest: '7d1cdc02a248d68fbd9a3300a5d9ce34f36da8dad3e18389a3660a687a086846',
    scope:
      'GET requires a Supabase cookie or access bearer and workspace membership for actor-specific Live eligibility and billing. Billing is limited to the caller’s personal workspace or authorized access workspace. A signed-in nonmember receives only a generic role_not_allowed result.',
    imports: {
      ...supabaseCookieImports,
      ...workspaceRoleImports,
      'apps/web/src/app/api/v1/live/eligibility/shared.ts':
        'f2e8e8a6723d2c2c7c636cc403174171c79b62f8ec8d47ee060b8c2ab006fc92',
      'apps/web/src/lib/live/eligibility.ts':
        '54c8d5c517e83bfabcc6fc42a1c9a760a8f3e13ad9cba1406f2fa29eaa2a871a',
      'apps/web/src/lib/live/web-billing.ts':
        'e90754699f1020c21407d1b63c404a3cd455ba4afd32ddd05729d87c16b52302',
      'packages/supabase/src/next/auth-session-user.ts':
        'f032d69bd3949b56f7a1199e5fd7aba9ef60cb190caa808862ac81d3e8f6b13a',
      'packages/supabase/src/next/server.ts':
        'a097dd3bc27053a6b4a6b59de8e6c1179ab56d3221579b49882dc4469d6c3b5c',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/web/src/app/api/v1/live/token/route.ts': {
    ...endedReview,
    digest: 'b4efa74fcb5fad34f3904a0ad32d4e567edd89f1fe994e23c27d1bb93d7d2a15',
    scope:
      'POST requires a Supabase cookie or access bearer, applicable AI data consent, workspace membership and Live billing/plan eligibility for the caller’s personal workspace or authorized access workspace. Token and relay creation are bound to the authenticated caller.',
    imports: {
      ...supabaseCookieImports,
      ...workspaceRoleImports,
      ...appTokenImports,
      'apps/web/src/lib/live/dashboard-relay.ts':
        '1f492e7d204075c6984c3b15ffbfd6a1f30e92a19e6d4f2f45c7f88350862254',
      'apps/web/src/lib/live/dashboard-token.ts':
        '50ff3a75c1c58f19b8664c05e1f9d713749834c751b6a6499c917abd0cf226f0',
      'apps/web/src/lib/live/eligibility.ts':
        '54c8d5c517e83bfabcc6fc42a1c9a760a8f3e13ad9cba1406f2fa29eaa2a871a',
      'apps/web/src/lib/live/web-billing.ts':
        'e90754699f1020c21407d1b63c404a3cd455ba4afd32ddd05729d87c16b52302',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/supabase/src/next/auth-session-user.ts':
        'f032d69bd3949b56f7a1199e5fd7aba9ef60cb190caa808862ac81d3e8f6b13a',
      'packages/supabase/src/next/server.ts':
        '3111c531a34c61ebbbdda83d168889ab3a1c2fe85a23976a6e679fea4376ff41',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
    },
  },
};
