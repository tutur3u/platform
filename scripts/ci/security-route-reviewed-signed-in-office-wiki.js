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
const reviewByT3 = { ...review, reviewer: 'helper t3' };

module.exports = {
  'apps/web/src/app/api/v1/workspaces/[wsId]/office/context/route.ts': {
    ...reviewByT3,
    digest: 'b26f2314bdc1e5803a18a0c8935098b4c43cc5a6f6dcf6118190ba61319d3a2c',
    scope:
      'GET requires a Supabase cookie or access bearer or Slides/Sheets app session and workspace membership. The app session is restricted to its own kind.',
    imports: {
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
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/office/access.ts':
        'f196324e899959325118aa77ce440a60fca6c2b71b3a9dbe0be3d24cc9af4dc1',
      'apps/web/src/lib/office/http.ts':
        '5bb455789a651b10f1b5f8e9efa780b0f5a8bdc42fbb1d1aac2259e6e6a02570',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '3412130d3aa32961fa89b62463d3a7ea3dd1a10230387140a5a657c8fac7b689',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/office/items/route.ts': {
    ...review,
    digest: '57f67f9e06ec7b3a6198864a07756ebe3ef2e0bc4febeb315aee1296020bbc5a',
    scope:
      'GET and POST require a Supabase cookie or access bearer or Slides/Sheets app session. App sessions only reach their own kind at the root or without a parent filter. A non-root parent must be an active folder, so this path requires the signed-in Supabase branch. For a parent-filtered GET, a matching X-Office-Share-Token on a public parent can satisfy the folder read check. The list RPC restricts results to the workspace and requires item membership, or workspace membership for items that are not restricted. Restricted items are listed only for their explicit members. POST requires edit access to the parent folder or workspace membership and manage_documents at the root. Sharing beyond the workspace also requires managing the destination.',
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
        'c5a1bd74e5c0282a5b084e68eb004ac44ec6bd1f6375383400ddfad6815b1c5f',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/office/access.ts':
        'f196324e899959325118aa77ce440a60fca6c2b71b3a9dbe0be3d24cc9af4dc1',
      'apps/web/src/lib/office/http.ts':
        '5bb455789a651b10f1b5f8e9efa780b0f5a8bdc42fbb1d1aac2259e6e6a02570',
      'apps/web/src/lib/office/items.ts':
        'd643f15f9546f2029b773e4f99158574f202e1a8974f3c8bf330984d3c5b5d09',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '3412130d3aa32961fa89b62463d3a7ea3dd1a10230387140a5a657c8fac7b689',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        'e149e8e93ce358a86d189b33b039d18088d11477c96ee95b4b8f930e91929f61',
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
        '07ad2d88401b70793220c72180660fce3ee9d2d5cb97b71e16cd63c5496e8c33',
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
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '3412130d3aa32961fa89b62463d3a7ea3dd1a10230387140a5a657c8fac7b689',
      'apps/web/src/lib/wiki/http.ts':
        '17fcc3f8d3bec3d42a37f02cb518c5c49dd725399628da62cf722a69f847e592',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        'e149e8e93ce358a86d189b33b039d18088d11477c96ee95b4b8f930e91929f61',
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
        '07ad2d88401b70793220c72180660fce3ee9d2d5cb97b71e16cd63c5496e8c33',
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
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '3412130d3aa32961fa89b62463d3a7ea3dd1a10230387140a5a657c8fac7b689',
      'apps/web/src/lib/wiki/http.ts':
        '17fcc3f8d3bec3d42a37f02cb518c5c49dd725399628da62cf722a69f847e592',
      'apps/web/src/lib/wiki/search.ts':
        'd0230ae47d5d2019396d3dfcadd1982dd34b0e8775c418b4fef79fd2f18b3918',
      'apps/web/src/lib/wiki/spaces.ts':
        'e5393b899c1ba340bd89334b0e51c13ca42c3c7158ef11c9c7601f13365c939a',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        'e149e8e93ce358a86d189b33b039d18088d11477c96ee95b4b8f930e91929f61',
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
        '07ad2d88401b70793220c72180660fce3ee9d2d5cb97b71e16cd63c5496e8c33',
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
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '3412130d3aa32961fa89b62463d3a7ea3dd1a10230387140a5a657c8fac7b689',
      'apps/web/src/lib/wiki/http.ts':
        '17fcc3f8d3bec3d42a37f02cb518c5c49dd725399628da62cf722a69f847e592',
      'apps/web/src/lib/wiki/search.ts':
        'd0230ae47d5d2019396d3dfcadd1982dd34b0e8775c418b4fef79fd2f18b3918',
      'apps/web/src/lib/wiki/spaces.ts':
        'e5393b899c1ba340bd89334b0e51c13ca42c3c7158ef11c9c7601f13365c939a',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        'e149e8e93ce358a86d189b33b039d18088d11477c96ee95b4b8f930e91929f61',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/wiki/spaces/route.ts': {
    ...reviewByT3,
    digest: 'f5a86680e50e3ad4473c3ce30281db35340b78fb18e0d02357c4d70831bb12b2',
    scope:
      'GET and POST require a Supabase cookie or access bearer, Wiki app session or scoped CLI bearer. GET lists only readable spaces by membership, role and visibility. POST requires workspace membership and manage_documents. Wiki must be enabled except for root-workspace reads.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/utils/src/feature-flags/core.ts':
        '07ad2d88401b70793220c72180660fce3ee9d2d5cb97b71e16cd63c5496e8c33',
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
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '3412130d3aa32961fa89b62463d3a7ea3dd1a10230387140a5a657c8fac7b689',
      'apps/web/src/lib/wiki/http.ts':
        '17fcc3f8d3bec3d42a37f02cb518c5c49dd725399628da62cf722a69f847e592',
      'apps/web/src/lib/wiki/search.ts':
        'd0230ae47d5d2019396d3dfcadd1982dd34b0e8775c418b4fef79fd2f18b3918',
      'apps/web/src/lib/wiki/spaces.ts':
        'e5393b899c1ba340bd89334b0e51c13ca42c3c7158ef11c9c7601f13365c939a',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        'e149e8e93ce358a86d189b33b039d18088d11477c96ee95b4b8f930e91929f61',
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
        '07ad2d88401b70793220c72180660fce3ee9d2d5cb97b71e16cd63c5496e8c33',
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
      'apps/web/src/lib/app-session-actor.ts':
        'c5649a0b28e5bf74b6c091e64dcb291b86ec2666669c709a406a591b4920ca9e',
      'apps/web/src/lib/supabase-session-request.ts':
        'e203206a4a451f686405eb74df30822ba0cae3cf447adc7329e45e5791843e9c',
      'apps/web/src/lib/wiki/access.ts':
        '3412130d3aa32961fa89b62463d3a7ea3dd1a10230387140a5a657c8fac7b689',
      'apps/web/src/lib/wiki/http.ts':
        '17fcc3f8d3bec3d42a37f02cb518c5c49dd725399628da62cf722a69f847e592',
      'apps/web/src/lib/wiki/search.ts':
        'd0230ae47d5d2019396d3dfcadd1982dd34b0e8775c418b4fef79fd2f18b3918',
      'apps/web/src/lib/wiki/spaces.ts':
        'e5393b899c1ba340bd89334b0e51c13ca42c3c7158ef11c9c7601f13365c939a',
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
      'packages/wiki-core/src/source/access.ts':
        '5f9f028e774fb2e42db2863c03726cbe6284087d51fd205490f9ab2762beeea1',
      'packages/wiki-core/src/source/index.ts':
        'e149e8e93ce358a86d189b33b039d18088d11477c96ee95b4b8f930e91929f61',
    },
  },
};
