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
// These reviews ended early, so the scan lists their routes until a new review.
const endedReview = { reviewer: 'Codex', review_by: '2026-12-21' };

module.exports = {
  'apps/calendar/src/app/api/v1/calendar/auth/accounts/route.ts': {
    ...review,
    digest: 'd912f496a90f188704272216e743662bb74d076defcda3cecce8c8b83e0c7875',
    scope:
      'GET and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session. Reads filter by caller and workspace. DELETE checks the same ownership and workspace before clearing that account and disabling its same-workspace connections.',
    imports: {
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts':
        '05a3572ab5a5a9025819fabce0751da931c188b88cbed6fcd55c17a0cf61d79e',
      'apps/calendar/src/lib/private-calendar-response.ts':
        '45d930f698f47f6443a3a8d24fbece0ee706d1d89929b215feb0887b23415454',
      'apps/calendar/src/lib/workspace-helper.ts':
        '9848aed7c9cbea825b5fa5c9d363eacf600d721d8cb6266fcdd1f54c9b2c1e47',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/calendar/src/app/api/v1/calendar/auth/tokens/route.ts': {
    ...review,
    digest: '48b341394558d3abeb55e44a34ec887d546f358f5ccd7bf083a194781a76b4ef',
    scope:
      'GET and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session. GET reads only the caller’s token metadata and additionally verifies membership when a workspace is supplied. DELETE requires a workspace and membership, then deletes only the caller’s tokens there.',
    imports: {
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts':
        '05a3572ab5a5a9025819fabce0751da931c188b88cbed6fcd55c17a0cf61d79e',
      'apps/calendar/src/lib/private-calendar-response.ts':
        '45d930f698f47f6443a3a8d24fbece0ee706d1d89929b215feb0887b23415454',
      'apps/calendar/src/lib/workspace-helper.ts':
        '9848aed7c9cbea825b5fa5c9d363eacf600d721d8cb6266fcdd1f54c9b2c1e47',
      'packages/utils/src/calendar-auth-token.ts':
        'eb25d2e48a481533af60f928912f19534de8caf1ee50b92cbc256e861f85cf7e',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/calendar/src/app/api/v1/calendar/connections/route.ts': {
    ...review,
    digest: '58b37b3b401e0a7f48e328cd96715c990deedead1f00de219590a2167c7e4067',
    scope:
      'GET, POST, PATCH and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session and workspace membership. GET lists that workspace; POST checks ownership of any supplied account token. PATCH checks membership against the saved connection workspace or requested workspace and binds the update to it. DELETE is bound to the authorized workspace.',
    imports: {
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts':
        '05a3572ab5a5a9025819fabce0751da931c188b88cbed6fcd55c17a0cf61d79e',
      'apps/calendar/src/lib/private-calendar-response.ts':
        '45d930f698f47f6443a3a8d24fbece0ee706d1d89929b215feb0887b23415454',
      'apps/calendar/src/lib/workspace-helper.ts':
        '9848aed7c9cbea825b5fa5c9d363eacf600d721d8cb6266fcdd1f54c9b2c1e47',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
      ...workspaceRolePermissionImports,
    },
  },
  'apps/calendar/src/app/api/v1/workspaces/[wsId]/calendar/schedule/route.ts': {
    ...endedReview,
    digest: 'bc531d002a7e1ba8434fec4d0ebd3eadc76f8c19e84211bde6cae3cdaed42efb',
    scope:
      'GET and the user branch of POST require a Supabase cookie or access bearer or Calendar/Tasks app session plus workspace MEMBER access and canReadWorkspaceTasks. A personal workspace also requires creator ownership. POST also accepts a configured cron bearer (CRON_SECRET with VERCEL_CRON_SECRET fallback). POST uses an admin client to read the workspace personal flag before user authentication and withholds it on refusal (route.ts:117–131). The cron branch refuses workspaces identified as personal. A missing classification is treated as non-personal (route.ts:117–122,148–154).',
    imports: {
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts':
        'b9c62cff73db2315b81e3b435df17fa1e0da0038e9b3fca576409628edef77fe',
      'apps/calendar/src/lib/calendar/task-workspace-access.ts':
        'aa09e919a93b46d02c306876788bd0b80c986c7c2c4a427b06d6e88fea614406',
      'packages/utils/src/permissions.tsx':
        'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
      'packages/utils/src/workspace-helper.ts':
        'f985b8b4577a058fbc9d88434d67b4c41d9518699107793d9c227a70ac6a7f6c',
      ...workspaceRolePermissionImports,
      'packages/utils/src/workspace-task-read-access.ts':
        '44a734add5c3c975470a00366f51d749da65ed8cc7cf65690e35c10b3522b0c8',
    },
    evidence:
      'Security Desk approval. CLASSIFICATION-corrections.tsv SHA-256 6ccde46e22e1737082161a94635d71daeddae83f5a96db5a85d79164105068bc. GET: resolveSessionAuthContext({allowAppSessionAuth: true}); refuseCalendarTaskWorkspace() || POST: either a Bearer CRON_SECRET (fallback VERCEL_CRON_SECRET) service credential, non-personal workspaces only, never accepted when no secret is configured (route.ts:110-147), or resolveSessionAuthContext({allowAppSessionAuth: true}); refuseCalendarTaskWorkspace(). User branches accept a Supabase session or Calendar/Tasks app session and require membership, plus creator ownership in a personal workspace. GH-1151 tracks the service credential comparison with ===.',
  },
  'apps/learn/src/app/api/v1/tulearn/parent-links/route.ts': {
    ...review,
    digest: 'c75476e58d5d3bcce4e9efbc5e51d07ce89291d9be226d13cb0a4f9e5ee7bc12',
    scope:
      'GET requires a verified Learn app session or its Supabase session fallback. Only pending links where the caller is the parent are returned, from education-enabled workspaces.',
    imports: {
      'packages/education-core/src/education/education-flag.ts':
        'b0aaf8ba81413080f5517bd3e2d50ab7b0b17212596bcfb395e8fd9ea2eb9ff5',
      'packages/education-core/src/tulearn/access.ts':
        '38107b8a3279f130210c123460bfc1bcd3b1f2339537c42caf2816aea90356cf',
      ...commonImports,
      'apps/learn/src/lib/parent-pending-links.ts':
        '3763c9fc41c9be10ed8c52ca0584d22fd949ab0ce63d16b054ad3a5e5e734df9',
      'packages/auth/src/supabase-session-user.ts':
        '01ff6cf4358d6fdca5260aa198c4d1a5226d88367b6504d1f700587ef64b9d39',
      'packages/education-core/src/tulearn/service.ts':
        'fc9b6468a91ac63f792f0fe390f80ecdda6ce35207606cf27b11b5b127ccc431',
      'packages/satellite/src/auth-request.ts':
        '4885cc395ead6b8897cc3de43aa02b711eb962dcb808a1bcec4bc30eac72032c',
      'packages/satellite/src/auth.ts':
        'bae3abd232a2f47077f6a74865420f221f3821c8826507ce1019d8fee1ecfaed',
    },
  },
  'apps/learn/src/app/api/v1/workspaces/[wsId]/tulearn/parent-links/[linkId]/accept/route.ts':
    {
      ...review,
      digest:
        'a7523b95f719aa416116f6ff85e8639eb16842f5811dffb7b5e0062e78794b10',
      scope:
        'POST requires a verified Learn app session or its Supabase session fallback. It accepts only the caller’s own link in the specified education-enabled workspace and verifies the student binding before activating a pending link.',
      imports: {
        'packages/education-core/src/education/education-flag.ts':
          'b0aaf8ba81413080f5517bd3e2d50ab7b0b17212596bcfb395e8fd9ea2eb9ff5',
        'packages/education-core/src/tulearn/access.ts':
          '38107b8a3279f130210c123460bfc1bcd3b1f2339537c42caf2816aea90356cf',
        ...workspaceRoleImports,
        ...commonImports,
        'apps/learn/src/lib/parent-links.ts':
          'db92e68e8679320d802f943df4f9605463605f6f342a191199b3d15c7f121812',
        'packages/auth/src/supabase-session-user.ts':
          '01ff6cf4358d6fdca5260aa198c4d1a5226d88367b6504d1f700587ef64b9d39',
        'packages/education-core/src/tulearn/service.ts':
          'fc9b6468a91ac63f792f0fe390f80ecdda6ce35207606cf27b11b5b127ccc431',
        'packages/satellite/src/auth-request.ts':
          '4885cc395ead6b8897cc3de43aa02b711eb962dcb808a1bcec4bc30eac72032c',
        'packages/satellite/src/auth.ts':
          'bae3abd232a2f47077f6a74865420f221f3821c8826507ce1019d8fee1ecfaed',
        'packages/utils/src/permissions.tsx':
          'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
        'packages/utils/src/workspace-helper.ts':
          '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
        ...workspaceRolePermissionImports,
      },
    },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/[taskId]/embedding/route.ts':
    {
      ...review,
      digest:
        'f54bf153a578b1be20e97acbbf98b57c912009b54aa12942ecfdc596c60a0ece',
      scope:
        'POST requires a Supabase cookie or access bearer or Platform/Calendar/Tasks app session (including Platform-target CLI access), applicable AI data consent and workspace membership. The task lookup and write are scoped to the checked workspace.',
      imports: {
        'packages/auth/src/cli-session.ts':
          '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
        'packages/ai/src/chat/ai-data-consent.ts':
          '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
        'packages/supabase/src/request/server.ts':
          'e4c2741e3828c767a703d89f5e5c7260ecd35a13c798314c72e7ede1f2529e57',
        'packages/utils/src/ai-consent-session.ts':
          'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
        'packages/utils/src/ai-data-consent-store.ts':
          '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
        ...workspaceRoleImports,
        ...commonImports,
        'apps/tasks/src/lib/app-session-user.ts':
          'f9ffd2b966a4073399ce2f7e06e9d9d593dae0c6c2cee2577a752f008f9e99d9',
        'packages/auth/src/supabase-session-user.ts':
          '01ff6cf4358d6fdca5260aa198c4d1a5226d88367b6504d1f700587ef64b9d39',
        'packages/utils/src/permissions.tsx':
          'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
        'packages/utils/src/workspace-helper.ts':
          '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
        ...workspaceRolePermissionImports,
      },
    },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/embeddings/generate/route.ts':
    {
      ...review,
      digest:
        'bbbc1123956396fd08f1ca50a8e955b180907d552df23081d1a085eb41cc6e10',
      scope:
        'POST requires a Supabase browser cookie or Platform/Calendar/Tasks app session (including Platform-target CLI access), applicable AI data consent and membership before generating embeddings for that workspace’s tasks.',
      imports: {
        'packages/auth/src/cli-session.ts':
          '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
        'packages/ai/src/chat/ai-data-consent.ts':
          '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
        'packages/supabase/src/request/server.ts':
          'e4c2741e3828c767a703d89f5e5c7260ecd35a13c798314c72e7ede1f2529e57',
        'packages/utils/src/ai-consent-session.ts':
          'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
        'packages/utils/src/ai-data-consent-store.ts':
          '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
        ...workspaceRoleImports,
        ...commonImports,
        'apps/tasks/src/lib/app-session-user.ts':
          'f9ffd2b966a4073399ce2f7e06e9d9d593dae0c6c2cee2577a752f008f9e99d9',
        'packages/auth/src/supabase-session-user.ts':
          '01ff6cf4358d6fdca5260aa198c4d1a5226d88367b6504d1f700587ef64b9d39',
        'packages/utils/src/permissions.tsx':
          'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
        'packages/utils/src/workspace-helper.ts':
          '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
        ...workspaceRolePermissionImports,
      },
    },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/journal/route.ts': {
    ...review,
    digest: '58b0d0847828fc4bfb0b9239117bcf57c4400e22145a02e344514861e1f7ff8d',
    scope:
      'POST requires a Supabase cookie or access bearer or Platform/Calendar/Tasks app session (including Platform-target CLI access) and workspace membership. Task creation is scoped to the authorized workspace and selected list. AI generation also enforces the caller’s AI data consent policy.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/supabase/src/request/server.ts':
        'e4c2741e3828c767a703d89f5e5c7260ecd35a13c798314c72e7ede1f2529e57',
      ...workspaceRoleImports,
      ...appTokenImports,
      ...commonImports,
      'apps/tasks/src/lib/app-session-user.ts':
        'f9ffd2b966a4073399ce2f7e06e9d9d593dae0c6c2cee2577a752f008f9e99d9',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/auth/src/supabase-session-user.ts':
        '01ff6cf4358d6fdca5260aa198c4d1a5226d88367b6504d1f700587ef64b9d39',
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
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/suggestions/route.ts': {
    ...review,
    digest: '0ac7651a88988453077313b1d31431404ea380394fe7de7c3328678173058eac',
    scope:
      'POST requires a Supabase cookie or access bearer or Platform/Calendar/Tasks app session (including Platform-target CLI access), the caller’s AI data consent policy and workspace membership. The board and all suggestion data are scoped to the authorized workspace.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      'packages/supabase/src/request/server.ts':
        'e4c2741e3828c767a703d89f5e5c7260ecd35a13c798314c72e7ede1f2529e57',
      ...workspaceRoleImports,
      ...appTokenImports,
      ...commonImports,
      'apps/tasks/src/lib/app-session-user.ts':
        'f9ffd2b966a4073399ce2f7e06e9d9d593dae0c6c2cee2577a752f008f9e99d9',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/auth/src/supabase-session-user.ts':
        '01ff6cf4358d6fdca5260aa198c4d1a5226d88367b6504d1f700587ef64b9d39',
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
};
