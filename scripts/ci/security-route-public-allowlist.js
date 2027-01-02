// Routes that authenticate by something other than a signed-in permission check:
// public by design, or a service credential. Each entry pins the route file by
// SHA-256. `also` names the module holding its logic when the route only wires
// it up; security-route-shared-reviews.json pins that file. An edit to a pinned
// file flags it for another review.
const REVIEWED_PUBLIC_ROUTES = {
  'apps/web/src/app/api/v1/auth/desktop-sign-in/start/route.ts': {
    digest: 'fad6b1670105f02092afc3aab0227bd9f227e959af0ce713c3fa11f138bfe492',
    reason:
      'POST follows a switch that is off and refuses browser requests. It stores an attempt with its challenge and a loopback port, within a limit per address. Nobody is signed in by it.',
    returns: 'The name of the attempt or an empty refusal.',
    also: [
      'apps/web/src/lib/auth/desktop-sign-in/attempt.ts',
      'apps/web/src/lib/auth/desktop-sign-in/channels.ts',
      'apps/web/src/lib/auth/desktop-sign-in/config.ts',
      'apps/web/src/lib/auth/desktop-sign-in/offer.ts',
      'apps/web/src/lib/auth/desktop-sign-in/proof.ts',
      'apps/web/src/lib/auth/desktop-sign-in/request.ts',
      'apps/web/src/lib/auth/desktop-sign-in/start.ts',
    ],
  },
  'apps/web/src/app/api/v1/auth/desktop-sign-in/approve/route.ts': {
    digest: '076424994ead87bf2e8f185bd4213c5dd91f9833d20aa0b40719779c0bcd9d85',
    reason:
      'POST follows a switch that is off and accepts only the form of its own page. A code needs a recent interactive sign-in, the second factor of the account and a signed approval for this session and attempt. Anybody who knows an attempt may cancel it.',
    returns:
      'A page that leads to the loopback address with a one-time code, or a plain page.',
    also: [
      'apps/web/src/lib/auth/desktop-sign-in/approve.ts',
      'apps/web/src/lib/auth/desktop-sign-in/attempt.ts',
      'apps/web/src/lib/auth/desktop-sign-in/browser-session.ts',
      'apps/web/src/lib/auth/desktop-sign-in/channels.ts',
      'apps/web/src/lib/auth/desktop-sign-in/code.ts',
      'apps/web/src/lib/auth/desktop-sign-in/config.ts',
      'apps/web/src/lib/auth/desktop-sign-in/offer.ts',
      'apps/web/src/lib/auth/desktop-sign-in/request.ts',
      'apps/web/src/lib/auth/desktop-sign-in/store.ts',
    ],
  },
  'apps/web/src/app/api/v1/auth/desktop-sign-in/exchange/route.ts': {
    digest: 'a1613a66a22768369811e5d7ca1c04ecf41543b41743d75f4613d3365a16f13f',
    reason:
      'POST follows a switch that is off and refuses browser requests. It uses up a one-time code, then compares the verifier and the state, and emails the account before the session goes out.',
    returns: 'Session cookies and a success flag or an empty refusal.',
    also: [
      'apps/web/src/lib/auth/desktop-sign-in/app-session.ts',
      'apps/web/src/lib/auth/desktop-sign-in/channels.ts',
      'apps/web/src/lib/auth/desktop-sign-in/code.ts',
      'apps/web/src/lib/auth/desktop-sign-in/config.ts',
      'apps/web/src/lib/auth/desktop-sign-in/exchange.ts',
      'apps/web/src/lib/auth/desktop-sign-in/notice.ts',
      'apps/web/src/lib/auth/desktop-sign-in/offer.ts',
      'apps/web/src/lib/auth/desktop-sign-in/proof.ts',
      'apps/web/src/lib/auth/desktop-sign-in/request.ts',
      'apps/web/src/lib/auth/desktop-sign-in/store.ts',
    ],
  },
  'apps/web/src/app/api/v1/auth/desktop-sign-in/ways/route.ts': {
    digest: 'f819bb723c943034dd21fb4c61a1734f83eed05a7bd84169adfb73ae2fcd0865',
    reason:
      'Public GET that follows a switch that is off and validates the channel and version. It reads no account.',
    returns: 'The names of the browser sign-in ways for this build.',
    also: [
      'apps/web/src/lib/auth/desktop-sign-in/attempt.ts',
      'apps/web/src/lib/auth/desktop-sign-in/channels.ts',
      'apps/web/src/lib/auth/desktop-sign-in/config.ts',
      'apps/web/src/lib/auth/desktop-sign-in/offer.ts',
      'apps/web/src/lib/auth/desktop-sign-in/ways.ts',
    ],
  },
  'apps/web/src/legacy-api-routes/auth/dev-session/route.ts': {
    digest: 'c9fd612ab6e8bdd54896f2224961f8c9871b311a7a51029aad1bfeccecaeec05',
    reason:
      'POST requires an enabled local test environment, local Supabase endpoints and an admitted local request before creating a test session.',
    returns: 'Session cookies and a success flag or an error.',
    also: [
      'apps/web/src/lib/auth/local-e2e.ts',
      'apps/web/src/lib/auth/web-identity.ts',
    ],
  },
  'apps/web/src/legacy-api-routes/v1/auth/recovery/consume/route.ts': {
    digest: '4be995dde6bb48f71294039d670f020b1790dd86be25391ada92687e3670be12',
    reason:
      'POST consumes the recovery credential before setting cookies for the returned account. OPTIONS is preflight only.',
    returns: 'Email and redirect on success or a generic failure.',
    also: [
      'apps/web/src/lib/auth/recovery.ts',
      'apps/web/src/lib/auth/web-identity.ts',
    ],
  },
  'apps/web/src/legacy-api-routes/v1/auth/password-login/route.ts': {
    digest: '0e9ffdfe57d52f24fcd42e2e19419b704d5633c1817e430d5e73d960909acc8b',
    reason:
      'POST validates the request and authenticates the password with the provider. OPTIONS is preflight only.',
    returns: 'Sign-in result including session credentials for mobile clients.',
    also: [
      'apps/web/src/lib/auth/password.ts',
      'apps/web/src/lib/auth/web-identity.ts',
    ],
  },
  'apps/web/src/app/api/v1/auth/mobile/provider-login/route.ts': {
    digest: 'cb256f3fbaae07e45484e7f4f1b40d374b8d855e467835905c77f138d66154f0',
    reason:
      'POST refuses browser requests, follows a switch that is off by default and authenticates the Google or Apple ID token with the provider. OPTIONS is preflight only.',
    returns: 'Sign-in result including session credentials for mobile clients.',
    also: [
      'apps/web/src/lib/auth/mobile-provider-login.ts',
      'apps/web/src/lib/auth/provider-id-token.ts',
      'apps/web/src/lib/auth/browser-request.ts',
      'apps/web/src/lib/auth/mobile-client-credential.ts',
      'apps/web/src/lib/mobile-version-policy.ts',
    ],
  },
  'apps/web/src/legacy-api-routes/v1/auth/otp/settings/route.ts': {
    digest: '00c437bda93964cd6d8683932c85df5ba71b7b78aebb981ef27fa06a5d254a6d',
    reason:
      'Public GET validates the client and platform and reads the published sign-in switches. OPTIONS is preflight only.',
    returns: 'Whether email codes and mobile provider sign-in are offered.',
    also: [
      'apps/web/src/lib/auth/otp.ts',
      'apps/web/src/lib/mobile-version-policy.ts',
    ],
  },
  'apps/web/src/legacy-api-routes/v1/auth/otp/verify/route.ts': {
    digest: '7c949d1a8873b15079ec9e45c005452936be4f1b53d52c1d4aa2c4ec6d8dc0ef',
    reason:
      'POST validates the request and verifies the provider OTP. OPTIONS is preflight only.',
    returns: 'Sign-in result including session credentials for mobile clients.',
    also: [
      'apps/web/src/lib/auth/otp.ts',
      'apps/web/src/lib/auth/web-identity.ts',
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/external-projects/delivery/credits/route.ts':
    {
      digest:
        'bcfb793dd66e6c9b864121cb9e7a696912ae04633ab819d7bddeca3d34d5bca6',
      reason:
        'Public GET and HEAD require IP then workspace admission and check primary, explicit workspace opt-in and active custom app binding before validating published settings and evaluating conditional headers.',
      returns:
        'Only bounded plain-text credits or null. HEAD and errors have no body.',
    },
  'apps/admin/src/app/api/build-info/route.ts': {
    digest: 'f847860f2e526fdd5ff1c5773f9e7c55b1157462110aa1672a5426724def830c',
    also: ['packages/utils/src/build-info-route.ts'],
    reason:
      'Public deploy probe via createPublicBuildInfoHandler; reads no session.',
    returns: 'App name, commit hash and build time only.',
  },
  'apps/contacts/src/app/api/build-info/route.ts': {
    digest: '863f559e071d311ddeb889f60160dffcac1ef85c833782b7f80b16b74da9ea96',
    also: ['packages/utils/src/build-info-route.ts'],
    reason: 'Public build stamp via createPublicBuildInfoHandler.',
    returns: 'App name, commit hash, short commit hash and build time.',
  },
  'apps/docs-app/src/app/api/auth/refresh-app-session/route.ts': {
    digest: 'ba5102fd875bae15c290d3b2a756063940ca14f81e102b33e1fada8fc05a0d43',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'Sign-in exchange authenticated by the refresh token it renews.',
    returns: 'A renewed app session for the token owner.',
  },
  'apps/docs-app/src/app/api/auth/verify-app-token/route.ts': {
    digest: '786c3cdd4e14edab873042c50edd94c80fe16ed323020c56e3b869d4673f0419',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'Sign-in exchange authenticated by a single-use cross-app token.',
    returns: 'An app session for the token owner.',
  },
  'apps/docs-app/src/app/api/build-info/route.ts': {
    digest: '1b4143453b56917d14137f7787abe8442d76e5d9dc4f79cc0976f7b094ef352a',
    also: ['packages/utils/src/build-info-route.ts'],
    reason: 'Public build metadata via createBuildInfoHandler.',
    returns: 'App version, commit and release metadata.',
  },
  'apps/lettin/src/app/api/build-info/route.ts': {
    digest: '4accaf16b8b7a44047fd56ebfdcdc7bb279832a744694c8f55f20e5687464e61',
    also: ['packages/utils/src/platform-release.ts'],
    reason:
      'Public build metadata via getPlatformReleaseInfo (appName, commit, commitHash, shortCommitHash, builtAt).',
    returns: 'Public app name, commit hash and build timestamp.',
  },
  'apps/mail/src/app/api/v1/mail/admin/redeliver/route.ts': {
    digest: '06bf46780f42d05ead1bc22f06347dabf376a98cb7744557cc0b0e7bb09bd241',
    also: ['apps/mail/src/lib/mail/redelivery/redeliver.ts'],
    reason:
      'CLI bearer session under the account MFA policy, and a fresh MFA proof to apply. The database function mail_redelivery_target checks that the actor is a mail admin.',
    returns: 'The outcome of one catch-all redelivery or its dry run.',
  },
  'apps/meet/src/app/api/meet-call/chat-upload-deletes/route.ts': {
    digest: '6998186414d586b7403bd5f5e26c2aa15463192be2b5409ae5379dfc939985cd',
    also: [
      'packages/meet-core/src/features/call/server/chat-upload-cleanup.ts',
      'packages/meet-core/src/routes/api/meet-call/chat-upload-deletes/route.ts',
    ],
    reason: 'Authenticated by the room service bearer credential.',
    returns: 'Which queued chat uploads were deleted.',
  },
  'apps/sheets/src/app/api/auth/refresh-app-session/route.ts': {
    digest: '2adf886cd412aa8995c6faa0ebc2c01bda7178b4eeae08a8ae580cea1f03069d',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'Sign-in exchange authenticated by the refresh token it renews.',
    returns: 'A renewed app session for the token owner.',
  },
  'apps/sheets/src/app/api/auth/verify-app-token/route.ts': {
    digest: '011b54bedb046a6e39c61c3c32e29ced933b9dcd7848a0c74942109217689615',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'Sign-in exchange authenticated by a single-use cross-app token.',
    returns: 'An app session for the token owner.',
  },
  'apps/sheets/src/app/api/build-info/route.ts': {
    digest: 'b6821c26614f07866517c09f5e2f8c2c3b8d792a847b39715566406b23d22e66',
    also: ['packages/utils/src/build-info-route.ts'],
    reason: 'Public build metadata via createBuildInfoHandler.',
    returns: 'App version, commit and release metadata.',
  },
  'apps/slides/src/app/api/auth/refresh-app-session/route.ts': {
    digest: 'ef8ed4ecc798b3a084424a244f4295473509bf76e3367ef21d85f6a80482466e',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'Sign-in exchange authenticated by the refresh token it renews.',
    returns: 'A renewed app session for the token owner.',
  },
  'apps/slides/src/app/api/auth/verify-app-token/route.ts': {
    digest: '370a8440f757e6db33a9ea72a49707e61839ab4a332d7bb02ecc28882d3d295f',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'Sign-in exchange authenticated by a single-use cross-app token.',
    returns: 'An app session for the token owner.',
  },
  'apps/slides/src/app/api/build-info/route.ts': {
    digest: '8756c89c532fb9f0cd122de2cd777b336e61d641f2abdc8fdd617a450b57f5bf',
    also: ['packages/utils/src/build-info-route.ts'],
    reason: 'Public build metadata via createBuildInfoHandler.',
    returns: 'App version, commit and release metadata.',
  },
  'apps/tasks/src/app/api/v1/webhooks/tasks/embedding/route.ts': {
    digest: 'b7fd422a5e0b8f2f58b9ae401ede9c39a637fc438b0c88cf2b6066dc56ee09a4',
    reason: 'Database webhook authenticated by the webhook secret header.',
    returns: 'A status message and the task id.',
  },
  'apps/web/src/app/api/auth/callback/route.ts': {
    digest: 'fc5842a8676fea8ae2dae9c5a512dbbebb815920afa55d56ad7b0f03449d745e',
    also: [
      'apps/web/src/lib/auth/web-identity.ts',
      'apps/web/src/lib/auth/worlds-return.ts',
    ],
    reason: 'OAuth callback authenticated by the provider authorization code.',
    returns: 'A sign-in redirect.',
  },
  'apps/web/src/app/api/cli/auth/remote/exchange/route.ts': {
    digest: '921e926beacdd7c09ba00334b486ecbf59448d433609ee401be4f3aa9e7cc077',
    also: ['apps/web/src/lib/cli-sessions/remote-login-handlers.ts'],
    reason:
      'CLI sign-in authenticated by a short-lived, single-use bearer token. The exchange does not check which host redeems it.',
    returns:
      'A CLI session for the token owner, with their id, email and session label.',
  },
  'apps/web/src/app/api/v1/auth/app-token/exchange/route.ts': {
    digest: '0cbf9810abff6874de7d177233c99041120e715044e13ed78681900e537ae80d',
    also: [
      'packages/utils/src/required-mfa-policy.ts',
      'packages/utils/src/session-assurance.ts',
      'apps/web/src/lib/auth/external-app-refresh.ts',
      'packages/utils/src/required-mfa-app-session.ts',
      'apps/web/src/lib/auth/external-app-exchange-profile.ts',
    ],
    reason:
      'External app token exchange that requires the app secret and one user credential: an app refresh token, or a cross-app token with a code verifier where PKCE applies.',
    returns: 'An app session scoped to that app.',
  },
  'apps/web/src/app/api/v1/auth/app-token/introspect/route.ts': {
    digest: 'b6e87ea6419cb8e25c2893c4c4ef4b555affd8fcb013dad49f62d121e9333bb0',
    also: ['apps/web/src/lib/auth/external-session-http.ts'],
    reason:
      'External app session endpoint that requires both the app secret and a token issued to that app.',
    returns:
      'Whether the token is active; if so the user id, workspace, roles, authentication method, expiry and, within its scopes, the profile.',
  },
  'apps/web/src/app/api/v1/auth/app-token/revoke/route.ts': {
    digest: 'a5086065b42946b06925f448edef884d064c4978e545cfca00c98d3293872e52',
    also: ['apps/web/src/lib/auth/external-session-http.ts'],
    reason:
      'External app session endpoint that requires both the app secret and a token issued to that app.',
    returns: 'The revocation result for the presented app token.',
  },
  'apps/web/src/app/api/v1/auth/app-token/userinfo/route.ts': {
    digest: 'fcc354fb24060a222b483fa2f775e0c54a3aff7fd9d0123b062880ca6aa4147b',
    also: ['apps/web/src/lib/auth/external-session-http.ts'],
    reason:
      'External app session endpoint that requires both the app secret and a token issued to that app.',
    returns: 'The profile of the presented app session, within its scopes.',
  },
  'apps/web/src/app/api/v1/auth/cross-app-session/refresh/route.ts': {
    digest: '80827d01608da50efa4cdd9b041b56667b903e6bd8b9ba97a798e787cbcf5f45',
    also: [
      'apps/web/src/lib/auth/app-session-end.ts',
      'packages/utils/src/required-mfa-policy.ts',
      'packages/utils/src/session-assurance.ts',
    ],
    reason:
      'Cross-app refresh authenticated by the refresh token; Worker-only target apps also need a redeem proof.',
    returns: 'A renewed session for the token owner.',
  },
  'apps/web/src/app/api/v1/auth/cross-app-token/verify/route.ts': {
    digest: 'cc4423dcc2dcbd9f9e405b41392b4f0761c143e6fb0d6002f0688d70588ed2bc',
    reason:
      'Cross-app sign-in authenticated by a single-use token; Worker-only target apps also need a code verifier and a redeem proof.',
    returns: 'A session for the token owner.',
  },
  'apps/web/src/app/api/v1/meet/event-rooms/[slug]/join/route.ts': {
    digest: '0a3c859dfc0b97c866326ee9c5f864aceb2ab3ebe1ab322ccdda4c2121902c6f',
    reason:
      'Event room entry: link-mode rooms admit anyone with the slug, other modes require a session.',
    returns: 'Room slug, title, access mode, meeting id and call path.',
  },
  'apps/web/src/app/api/v1/realtime/docs/[operation]/route.ts': {
    digest: '4eb4a2fcf8b90999129a0486de80afd8ba2684a0c660048f1df6fc69afa35ede',
    reason:
      'Realtime server call authenticated by a signed ticket scoped to one document.',
    returns: 'Status code only.',
  },
  'apps/web/src/app/api/v1/realtime/documents/checkpoint/route.ts': {
    digest: 'd84272fed282b4d6a9a94456e622580d48e7ddf439a31d37529ae8a8fb897336',
    reason:
      'Realtime server call authenticated by a signed ticket scoped to one document.',
    returns: 'The stored revision.',
  },
  'apps/web/src/app/api/v1/realtime/meet/event-room-policy/route.ts': {
    digest: '9d1fb249c49ddafb1b098c81cd84d55bd08414d6fd004f217f5814a1d4a6c0ec',
    also: ['packages/realtime/src/meet/event-room-policy-ticket.ts'],
    reason: 'Realtime server call authenticated by a signed policy ticket.',
    returns: 'Status code only.',
  },
  'apps/web/src/app/api/v1/realtime/whiteboard/checkpoint/route.ts': {
    digest: 'f6351345dea0c303c30e8cc7bd30130ab8d91d885e26b6dc203ed041196f3c02',
    reason:
      'Realtime server call authenticated by a signed ticket scoped to one board.',
    returns:
      "That board's elements, the ids of elements it preserves, and its update time.",
  },
  'apps/web/src/app/api/v1/wiki/share/exchange/route.ts': {
    digest: '957c44931e90ae21819720fa764ea31ba2f8562355378dad2532b0a7d2a26bc1',
    also: [
      'apps/web/src/lib/wiki/public-share.ts',
      'apps/web/src/lib/wiki/share-token.ts',
    ],
    reason:
      'Share link exchange authenticated by the share token of one wiki space.',
    returns: 'The reader URL of that space and a cookie scoped to it.',
  },
  'apps/web/src/legacy-api-routes/ai/generate/route.ts': {
    digest: '3e4228601bd16fdffd648ae689c9672551cf9714f44e857cce52ada3ed13aad1',
    also: [
      'packages/ai/src/generate/request.ts',
      'packages/ai/src/generate/route.ts',
    ],
    reason: 'Authenticated by a workspace access key.',
    returns:
      "Model output with token usage and cost, billed to the key's workspace.",
  },
  'apps/web/src/legacy-api-routes/cli/auth/verify/route.ts': {
    digest: 'd3820c288840c03eaf81c0bb72569c84b71414027ba9cdcbf14e2018753b8f39',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'CLI sign-in authenticated by a single-use cross-app token.',
    returns: 'A CLI session for the token owner.',
  },
  'apps/web/src/legacy-api-routes/invite/[code]/route.ts': {
    digest: '722491385fe816554ca7215031947581946e0a29ef92de71478f4558ac20a35f',
    reason:
      'Invite landing page read by a 10-character random code under the anonymous rate limit; joining requires a session.',
    returns:
      'GET: workspace id, name and branding, member type and count, seat availability. POST, signed in: the join result and a workspace summary.',
  },
  'apps/wiki/src/app/api/auth/refresh-app-session/route.ts': {
    digest: '239c7c083d0e7838187de264552cfd37b28fedb42979230f83f47fa8900754dc',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'Sign-in exchange authenticated by the refresh token it renews.',
    returns: 'A renewed app session for the token owner.',
  },
  'apps/wiki/src/app/api/auth/verify-app-token/route.ts': {
    digest: '55e5dc5833107d9298bab8eb2ba590aa5d11b57bcfd9e453eac85c11a72c2a04',
    also: ['packages/auth/src/cross-app/server.ts'],
    reason: 'Sign-in exchange authenticated by a single-use cross-app token.',
    returns: 'An app session for the token owner.',
  },
  'apps/wiki/src/app/api/build-info/route.ts': {
    digest: '1461895ab890b867ce568d24a2db8ffd17eb2787937bb98a75bfaf66439558ca',
    also: ['packages/utils/src/build-info-route.ts'],
    reason: 'Public build metadata via createBuildInfoHandler.',
    returns: 'App version, commit and release metadata.',
  },
};

module.exports = { REVIEWED_PUBLIC_ROUTES };
