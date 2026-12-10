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
    'ba8eae8f8516235b0e2c867d12f149dd715d6d5830bd1d90ecd005178abc36b3',
  'packages/auth/src/app-session-policy.ts':
    '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
  'packages/auth/src/app-session-user.ts':
    '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
  'packages/auth/src/app-session.ts':
    '0f74ac429a24eb5131959ffdf889675662c63a272a907790975fe40bfdb7a07d',
  'packages/supabase/src/next/auth-session-user.ts':
    'f032d69bd3949b56f7a1199e5fd7aba9ef60cb190caa808862ac81d3e8f6b13a',
  'packages/supabase/src/next/server.ts':
    '3111c531a34c61ebbbdda83d168889ab3a1c2fe85a23976a6e679fea4376ff41',
};

const review = { reviewer: 'Codex', review_by: '2027-01-08' };

module.exports = {
  'apps/web/src/app/api/v1/workspaces/[wsId]/office/context/route.ts': {
    ...review,
    digest: '8149644f8d0016638d9ad6d8b75c26fe8574d7382c33a12b379841b01ca0465e',
    scope:
      'GET requires a Supabase cookie or access bearer or Slides/Sheets app session, workspace membership and an enabled Office kind. The app session is restricted to its own kind.',
    imports: {
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'ba6cd267cb02fafdf4e44dedc0391a02d289d37338f983431a41dda0d46e62de',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/office/access.ts':
        '5a772917dba18af287ce7608e7414fcea12ecd56ea289823663a1b6e3f96e480',
      'apps/web/src/lib/office/http.ts':
        '81d831df5bf184356d9d9cc00a9d4013d145582278f35d8412d10c9a4bc5cc27',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '5ebe96b2851d7dcb735ebe2fcfe3df1e6a580be4ae15eee40dda6ce66b7d3cb8',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/office/items/route.ts': {
    ...review,
    digest: '57f67f9e06ec7b3a6198864a07756ebe3ef2e0bc4febeb315aee1296020bbc5a',
    scope:
      'GET and POST require a Supabase cookie or access bearer or Slides/Sheets app session. The kind must be enabled. App sessions only reach their own kind at the root or without a parent filter. A non-root parent must be an active folder, so this path requires the signed-in Supabase branch. For a parent-filtered GET, a matching X-Office-Share-Token on a public parent can satisfy the folder read check. The list RPC restricts results to the workspace and enabled kinds and requires item membership or workspace membership with visibility or manage_documents. POST requires edit access to the parent folder or workspace membership and manage_documents at the root.',
    imports: {
      'apps/database/supabase/migrations/20261129100000_add_office_items.sql':
        'be3fdc05b65dc7a363fbc20d2b7ed14b28d619b99ce7ecda2b747b646a0fdfdf',
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'ba6cd267cb02fafdf4e44dedc0391a02d289d37338f983431a41dda0d46e62de',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/office/access.ts':
        '5a772917dba18af287ce7608e7414fcea12ecd56ea289823663a1b6e3f96e480',
      'apps/web/src/lib/office/http.ts':
        '81d831df5bf184356d9d9cc00a9d4013d145582278f35d8412d10c9a4bc5cc27',
      'apps/web/src/lib/office/items.ts':
        'b6d51176881c70756bdc38e67b4e445db8017c66e563f4a649f045b41fb5ac6a',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '5ebe96b2851d7dcb735ebe2fcfe3df1e6a580be4ae15eee40dda6ce66b7d3cb8',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        '12c78df5bf82235a2916a1acdebe0c40ebfd213f25a387451be6ac4cc4154931',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/wiki/context/route.ts': {
    ...review,
    digest: '1750a20b2746b68a99c71409e4b6faf6be60336b7ff5189fcee0ca3e9738183b',
    scope:
      'GET requires a Supabase cookie or access bearer, Wiki app session or scoped CLI bearer and workspace membership. manage_documents determines the returned management capability. Wiki must be enabled except for root-workspace reads.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/utils/src/feature-flags/core.ts':
        '2ffdbe74b66d1b6072a4516d3bb91ebefe8795b522a4547c2c88271ccaa205ea',
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'ba6cd267cb02fafdf4e44dedc0391a02d289d37338f983431a41dda0d46e62de',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '5ebe96b2851d7dcb735ebe2fcfe3df1e6a580be4ae15eee40dda6ce66b7d3cb8',
      'apps/web/src/lib/wiki/http.ts':
        '4d212b9fc1e51f8769a59658f7ddc3d2e6cfd4c76efdecd3a5b43d1aa2e2ed56',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        '12c78df5bf82235a2916a1acdebe0c40ebfd213f25a387451be6ac4cc4154931',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/wiki/recent/route.ts': {
    ...review,
    digest: 'ea4215e6c534888089618443de24505ca52fb62dfbf4ae065e48d78691f86c73',
    scope:
      'GET requires a Supabase cookie or access bearer, Wiki app session or scoped CLI bearer. It lists recent pages only in spaces readable under the viewer’s membership, role and visibility policy. Wiki must be enabled except for root-workspace reads.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/utils/src/feature-flags/core.ts':
        '2ffdbe74b66d1b6072a4516d3bb91ebefe8795b522a4547c2c88271ccaa205ea',
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'ba6cd267cb02fafdf4e44dedc0391a02d289d37338f983431a41dda0d46e62de',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '5ebe96b2851d7dcb735ebe2fcfe3df1e6a580be4ae15eee40dda6ce66b7d3cb8',
      'apps/web/src/lib/wiki/http.ts':
        '4d212b9fc1e51f8769a59658f7ddc3d2e6cfd4c76efdecd3a5b43d1aa2e2ed56',
      'apps/web/src/lib/wiki/search.ts':
        'd0230ae47d5d2019396d3dfcadd1982dd34b0e8775c418b4fef79fd2f18b3918',
      'apps/web/src/lib/wiki/spaces.ts':
        'd2b49ef2748b27982d87a4cce768d8f1de31cb053c34235d6a482987e9631c52',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        '12c78df5bf82235a2916a1acdebe0c40ebfd213f25a387451be6ac4cc4154931',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/wiki/search/route.ts': {
    ...review,
    digest: 'b9c17ed01e124fdcf2d81c4a13d8cef17f6790eab87a840bc8996f8b3b8df378',
    scope:
      'GET requires a Supabase cookie or access bearer, Wiki app session or scoped CLI bearer. It searches spaces allowed by the actor’s membership, role and visibility. With the space query set, a matching X-Wiki-Share-Token can grant that signed-in actor access to the selected public, unarchived space. Wiki must be enabled except for root-workspace reads.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/utils/src/feature-flags/core.ts':
        '2ffdbe74b66d1b6072a4516d3bb91ebefe8795b522a4547c2c88271ccaa205ea',
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'ba6cd267cb02fafdf4e44dedc0391a02d289d37338f983431a41dda0d46e62de',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '5ebe96b2851d7dcb735ebe2fcfe3df1e6a580be4ae15eee40dda6ce66b7d3cb8',
      'apps/web/src/lib/wiki/http.ts':
        '4d212b9fc1e51f8769a59658f7ddc3d2e6cfd4c76efdecd3a5b43d1aa2e2ed56',
      'apps/web/src/lib/wiki/search.ts':
        'd0230ae47d5d2019396d3dfcadd1982dd34b0e8775c418b4fef79fd2f18b3918',
      'apps/web/src/lib/wiki/spaces.ts':
        'd2b49ef2748b27982d87a4cce768d8f1de31cb053c34235d6a482987e9631c52',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        '12c78df5bf82235a2916a1acdebe0c40ebfd213f25a387451be6ac4cc4154931',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/wiki/spaces/route.ts': {
    ...review,
    digest: '39c5e935b1f8080c44185b4a27a854f18ce68b8067e83e3a6e8ec5e4f42f5008',
    scope:
      'GET and POST require a Supabase cookie or access bearer, Wiki app session or scoped CLI bearer. GET lists only readable spaces by membership, role and visibility. POST requires workspace membership and manage_documents. Wiki must be enabled except for root-workspace reads.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/utils/src/feature-flags/core.ts':
        '2ffdbe74b66d1b6072a4516d3bb91ebefe8795b522a4547c2c88271ccaa205ea',
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'ba6cd267cb02fafdf4e44dedc0391a02d289d37338f983431a41dda0d46e62de',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '5ebe96b2851d7dcb735ebe2fcfe3df1e6a580be4ae15eee40dda6ce66b7d3cb8',
      'apps/web/src/lib/wiki/http.ts':
        '4d212b9fc1e51f8769a59658f7ddc3d2e6cfd4c76efdecd3a5b43d1aa2e2ed56',
      'apps/web/src/lib/wiki/search.ts':
        'd0230ae47d5d2019396d3dfcadd1982dd34b0e8775c418b4fef79fd2f18b3918',
      'apps/web/src/lib/wiki/spaces.ts':
        'd2b49ef2748b27982d87a4cce768d8f1de31cb053c34235d6a482987e9631c52',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        '12c78df5bf82235a2916a1acdebe0c40ebfd213f25a387451be6ac4cc4154931',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/wiki/starred/route.ts': {
    ...review,
    digest: 'fe202a2c8ef21f06af0a10fa897f979f6bda0f90819694ab2454a798c800e32e',
    scope:
      'GET requires a Supabase cookie or access bearer, Wiki app session or scoped CLI bearer. Stars are filtered by the caller and readable spaces. Wiki must be enabled except for root-workspace reads.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/utils/src/feature-flags/core.ts':
        '2ffdbe74b66d1b6072a4516d3bb91ebefe8795b522a4547c2c88271ccaa205ea',
      ...webSessionImports,
      ...workspaceRoleImports,
      ...commonImports,
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'ba6cd267cb02fafdf4e44dedc0391a02d289d37338f983431a41dda0d46e62de',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '5ebe96b2851d7dcb735ebe2fcfe3df1e6a580be4ae15eee40dda6ce66b7d3cb8',
      'apps/web/src/lib/wiki/http.ts':
        '4d212b9fc1e51f8769a59658f7ddc3d2e6cfd4c76efdecd3a5b43d1aa2e2ed56',
      'apps/web/src/lib/wiki/search.ts':
        'd0230ae47d5d2019396d3dfcadd1982dd34b0e8775c418b4fef79fd2f18b3918',
      'apps/web/src/lib/wiki/spaces.ts':
        'd2b49ef2748b27982d87a4cce768d8f1de31cb053c34235d6a482987e9631c52',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        '12c78df5bf82235a2916a1acdebe0c40ebfd213f25a387451be6ac4cc4154931',
    },
  },
};
