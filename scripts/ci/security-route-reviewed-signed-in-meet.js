// Scope covers all exported HTTP methods. Digests pin the route and its authorization dependencies.
const {
  supabaseCookieImports,
  workspaceRolePermissionImports,
} = require('./security-route-reviewed-signed-in-auth-pins');
const {
  parleyAccessImports,
} = require('./security-route-reviewed-signed-in-meet-pins');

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

const webSessionImports = {
  'apps/web/src/lib/server-timing.ts':
    '11d4ab701d3b6418c8a88acf663ca2a6c76cd0fe9fef0b1478ae1fd8c18706b0',
};

const commonImports = {
  ...supabaseCookieImports,
  ...appTokenImports,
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
  'packages/supabase/src/next/auth-session-user.ts':
    'f032d69bd3949b56f7a1199e5fd7aba9ef60cb190caa808862ac81d3e8f6b13a',
  'packages/supabase/src/next/server.ts':
    'a097dd3bc27053a6b4a6b59de8e6c1179ab56d3221579b49882dc4469d6c3b5c',
};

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
    imports: {
      ...commonImports,
      'packages/auth/src/supabase-session-user.ts':
        '01ff6cf4358d6fdca5260aa198c4d1a5226d88367b6504d1f700587ef64b9d39',
      'packages/meet-core/src/features/live-assistant/privacy-reset.ts':
        '2541c0dde87341d32e2e6b94857031dbbc71a8bc186277d0683a2871457d5e97',
      'packages/meet-core/src/features/live-assistant/server/account-confirmation.ts':
        'dfb31e5ed763d1f308bdc794f9939103b7a349111c43318784f2fdc4e406fa2f',
      'packages/satellite/src/auth-request.ts':
        '4885cc395ead6b8897cc3de43aa02b711eb962dcb808a1bcec4bc30eac72032c',
      'packages/satellite/src/auth.ts':
        'bae3abd232a2f47077f6a74865420f221f3821c8826507ce1019d8fee1ecfaed',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/meet/settings/route.ts': {
    ...review,
    digest: '59c6be9378490ca8959f3530094cec742c94583b3111d6d0aadb10c03c0986a7',
    scope:
      'GET and PUT require a Supabase cookie or access bearer or an accepted first-party or CLI app session and manage_workspace_settings in the resolved workspace. PUT records the authenticated actor.',
    imports: {
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/legacy-api-routes/v1/users/me/session-auth.ts':
        '46115465b4b811db228b195966cd4db3e3862211ca1ccf1fcdfa0d69081e8c77',
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'c5a1bd74e5c0282a5b084e68eb004ac44ec6bd1f6375383400ddfad6815b1c5f',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/workspace-route-access.ts':
        '23149a5938853c7fcaf1dfed544432ad0285b1324b5d7420a7ad6e6b9cc558f9',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/meetings/[meetingId]/realtime-token/route.ts':
    {
      ...review,
      digest:
        'c75cf461838cbc28d02052585b6f46e53ffec4391dc3e51ad54633c195763e4a',
      scope:
        'POST requires sign-in via Supabase cookie or access bearer or a Meet app session. In an active event room belonging to the requested workspace, link and signed_in modes admit any signed-in account without workspace membership. Allowlist mode admits listed accounts, hosts and co-hosts. Ordinary meetings require workspace membership, matching meeting workspace, and applicable Parley or QA entitlement. For ordinary non-Parley rooms with classroom limits enabled, the capacity policy also gates free-tier rooms on verified staff or the active QA host exception.',
      imports: {
        'packages/utils/src/feature-tier-policy.ts':
          '3faf6cbc6e61c24ce7b134055d69913c79d5c2a7c27fbb930f60e704fc09e915',
        'packages/utils/src/meet-classroom-policy.ts':
          '915f89d70b976e7cc2544ab1020f620334dbe4fe980b7555f2115cb28995ae99',
        'packages/utils/src/meet-duration.ts':
          '29193b3b0317a103298fdec66919d233fd071ef663312a901cb7e8136228f5f9',
        'packages/utils/src/qa-test-account.ts':
          'f6bcfe0fb80454ec37f6643ec37129823665cbdcbd6f4b129c4fa78778b0519d',
        ...parleyAccessImports,
        ...webSessionImports,
        ...workspaceRoleImports,
        ...commonImports,
        'apps/web/src/lib/api-auth-app-session.ts':
          'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
        'apps/web/src/lib/api-auth-audiences.ts':
          'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
        'apps/web/src/lib/api-auth.ts':
          'c5a1bd74e5c0282a5b084e68eb004ac44ec6bd1f6375383400ddfad6815b1c5f',
        'apps/web/src/lib/app-coordination/external-app-bearer.ts':
          'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
        'apps/web/src/lib/app-coordination/external-app-workspace.ts':
          'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
        'apps/web/src/lib/app-coordination/reserved-app-names.ts':
          '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
        'packages/meet-core/src/parley-access.ts':
          '1d9aef7f52902e3481fda2e7f08c0dd3748186dbcd0bf46f5ec9428bdd8de5a1',
        'packages/meet-core/src/parley/repository.ts':
          '32ac8a599773546ff0588fb6cc0d448f0387d62264ad112dc0be337268f238a2',
        'packages/utils/src/meet-event-room-contract.ts':
          '98728be7c4d39ae5be0343aedf8e59a0c5ce617cee5c5d21500e9e3fa80dbdf3',
        'packages/utils/src/meet-event-rooms-server.ts':
          'd771c381dd927c61d9cb78605e6dfa520f25b9e5a58ac28efa9ea3aab754c1c6',
        'packages/utils/src/meet-qa-entitlement.ts':
          '1e12a4c4f636e15580fd25ca624ee61b2883e8735d3788915c84ba5c650198a4',
        'packages/utils/src/permissions.tsx':
          'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
        'packages/utils/src/workspace-helper.ts':
          '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
        ...workspaceRolePermissionImports,
      },
      evidence:
        'apps/docs/platform/features/meet-event-rooms.mdx:58 describes the workspace-scoped token endpoint’s separate attendee policy.',
    },
};
