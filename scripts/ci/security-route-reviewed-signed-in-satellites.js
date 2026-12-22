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
];

const workspaceRoleImports = [
  'packages/utils/src/creator-grant-permissions.ts',
  'packages/utils/src/explicit-grant-permissions.ts',
];

const commonImports = [
  ...supabaseCookieImports,
  ...appTokenImports,
  'packages/auth/src/app-coordination.ts',
  'packages/auth/src/app-session-core.ts',
  'packages/auth/src/app-session-policy.ts',
  'packages/auth/src/app-session-user.ts',
  'packages/auth/src/app-session.ts',
  'packages/supabase/src/next/auth-session-user.ts',
  'packages/supabase/src/next/server.ts',
];

const review = {
  reviewer: 'helper t1',
  reviewed: '2026-12-23',
  review_by: '2027-01-21',
};
const taskAnswersReview = {
  ...review,
  reviewer: 'independent reviewer (task answers)',
};
// These reviews ended early, so the scan lists their routes until a new review.
const endedReview = { reviewer: 'Codex', review_by: '2026-12-21' };

module.exports = {
  'apps/calendar/src/app/api/v1/calendar/auth/accounts/route.ts': {
    ...review,
    digest: 'd912f496a90f188704272216e743662bb74d076defcda3cecce8c8b83e0c7875',
    scope:
      'GET and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session. Reads filter by caller and workspace. DELETE checks the same ownership and workspace before clearing that account and disabling its same-workspace connections.',
    imports: [
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts',
      'apps/calendar/src/lib/private-calendar-response.ts',
      'apps/calendar/src/lib/workspace-helper.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/calendar/src/app/api/v1/calendar/auth/tokens/route.ts': {
    ...review,
    digest: '48b341394558d3abeb55e44a34ec887d546f358f5ccd7bf083a194781a76b4ef',
    scope:
      'GET and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session. GET reads only the caller’s token metadata and additionally verifies membership when a workspace is supplied. DELETE requires a workspace and membership, then deletes only the caller’s tokens there.',
    imports: [
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts',
      'apps/calendar/src/lib/private-calendar-response.ts',
      'apps/calendar/src/lib/workspace-helper.ts',
      'packages/utils/src/calendar-auth-token.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/calendar/src/app/api/v1/calendar/connections/route.ts': {
    ...review,
    digest: '58b37b3b401e0a7f48e328cd96715c990deedead1f00de219590a2167c7e4067',
    scope:
      'GET, POST, PATCH and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session and workspace membership. GET lists that workspace; POST checks ownership of any supplied account token. PATCH checks membership against the saved connection workspace or requested workspace and binds the update to it. DELETE is bound to the authorized workspace.',
    imports: [
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts',
      'apps/calendar/src/lib/private-calendar-response.ts',
      'apps/calendar/src/lib/workspace-helper.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/calendar/src/app/api/v1/workspaces/[wsId]/calendar/schedule/route.ts': {
    ...endedReview,
    digest: 'bc531d002a7e1ba8434fec4d0ebd3eadc76f8c19e84211bde6cae3cdaed42efb',
    scope:
      'GET and the user branch of POST require a Supabase cookie or access bearer or Calendar/Tasks app session plus workspace MEMBER access and canReadWorkspaceTasks. A personal workspace also requires creator ownership. POST also accepts a configured cron bearer (CRON_SECRET with VERCEL_CRON_SECRET fallback). POST uses an admin client to read the workspace personal flag before user authentication and withholds it on refusal (route.ts:117–131). The cron branch refuses workspaces identified as personal. A missing classification is treated as non-personal (route.ts:117–122,148–154).',
    imports: [
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts',
      'apps/calendar/src/lib/calendar/task-workspace-access.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
      'packages/utils/src/workspace-task-read-access.ts',
    ],
    evidence:
      'Security Desk approval. CLASSIFICATION-corrections.tsv SHA-256 6ccde46e22e1737082161a94635d71daeddae83f5a96db5a85d79164105068bc. GET: resolveSessionAuthContext({allowAppSessionAuth: true}); refuseCalendarTaskWorkspace() || POST: either a Bearer CRON_SECRET (fallback VERCEL_CRON_SECRET) service credential, non-personal workspaces only, never accepted when no secret is configured (route.ts:110-147), or resolveSessionAuthContext({allowAppSessionAuth: true}); refuseCalendarTaskWorkspace(). User branches accept a Supabase session or Calendar/Tasks app session and require membership, plus creator ownership in a personal workspace. GH-1151 tracks the service credential comparison with ===.',
  },
  'apps/learn/src/app/api/v1/tulearn/parent-links/route.ts': {
    ...review,
    digest: 'c75476e58d5d3bcce4e9efbc5e51d07ce89291d9be226d13cb0a4f9e5ee7bc12',
    scope:
      'GET requires a verified Learn app session or its Supabase session fallback. Only pending links where the caller is the parent are returned, from education-enabled workspaces.',
    imports: [
      'packages/education-core/src/education/education-flag.ts',
      'packages/education-core/src/tulearn/access.ts',
      ...commonImports,
      'apps/learn/src/lib/parent-pending-links.ts',
      'packages/auth/src/supabase-session-user.ts',
      'packages/education-core/src/tulearn/service.ts',
      'packages/satellite/src/auth-request.ts',
      'packages/satellite/src/auth.ts',
    ],
  },
  'apps/learn/src/app/api/v1/workspaces/[wsId]/tulearn/parent-links/[linkId]/accept/route.ts':
    {
      ...review,
      digest:
        'a7523b95f719aa416116f6ff85e8639eb16842f5811dffb7b5e0062e78794b10',
      scope:
        'POST requires a verified Learn app session or its Supabase session fallback. It accepts only the caller’s own link in the specified education-enabled workspace and verifies the student binding before activating a pending link.',
      imports: [
        'packages/education-core/src/education/education-flag.ts',
        'packages/education-core/src/tulearn/access.ts',
        ...workspaceRoleImports,
        ...commonImports,
        'apps/learn/src/lib/parent-links.ts',
        'packages/auth/src/supabase-session-user.ts',
        'packages/education-core/src/tulearn/service.ts',
        'packages/satellite/src/auth-request.ts',
        'packages/satellite/src/auth.ts',
        'packages/utils/src/permissions.tsx',
        'packages/utils/src/workspace-helper.ts',
        ...workspaceRolePermissionImports,
      ],
    },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/[taskId]/embedding/route.ts':
    {
      ...taskAnswersReview,
      digest:
        'ceb817fe8dff1ebdf1a792c21ac3ce9709d7b9e697264da4d665f5b3321dfbcc',
      scope:
        'POST requires a Supabase cookie or access bearer or Platform/Calendar/Tasks app session (including Platform-target CLI access), applicable AI data consent and workspace membership. The task lookup and write are scoped to the checked workspace.',
      imports: [
        'packages/auth/src/cli-session.ts',
        'packages/ai/src/chat/ai-data-consent.ts',
        'packages/supabase/src/request/server.ts',
        'packages/utils/src/ai-consent-session.ts',
        'packages/utils/src/ai-data-consent-store.ts',
        ...workspaceRoleImports,
        ...commonImports,
        'apps/tasks/src/lib/app-session-user.ts',
        'packages/auth/src/supabase-session-user.ts',
        'packages/utils/src/permissions.tsx',
        'packages/utils/src/workspace-helper.ts',
        ...workspaceRolePermissionImports,
      ],
    },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/embeddings/generate/route.ts':
    {
      ...taskAnswersReview,
      digest:
        '1b4c43d6cab689ecbe9466eb8ed3bdcefa8e6158528651a2eaa26fd876e723ec',
      scope:
        'POST requires a Supabase browser cookie or Platform/Calendar/Tasks app session (including Platform-target CLI access), applicable AI data consent and membership before generating embeddings for that workspace’s tasks.',
      imports: [
        'packages/auth/src/cli-session.ts',
        'packages/ai/src/chat/ai-data-consent.ts',
        'packages/supabase/src/request/server.ts',
        'packages/utils/src/ai-consent-session.ts',
        'packages/utils/src/ai-data-consent-store.ts',
        ...workspaceRoleImports,
        ...commonImports,
        'apps/tasks/src/lib/app-session-user.ts',
        'packages/auth/src/supabase-session-user.ts',
        'packages/utils/src/permissions.tsx',
        'packages/utils/src/workspace-helper.ts',
        ...workspaceRolePermissionImports,
      ],
    },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/journal/route.ts': {
    ...taskAnswersReview,
    digest: '4f405f15394cc32557c1a4b970da9de5416042771c564666c9e599dcb22d9b29',
    scope:
      'POST requires a Supabase cookie or access bearer or Platform/Calendar/Tasks app session (including Platform-target CLI access) and workspace membership. Task creation is scoped to the authorized workspace and selected list. Assignees are limited to members of that workspace. AI generation also enforces the caller’s AI data consent policy.',
    imports: [
      'packages/auth/src/cli-session.ts',
      'packages/supabase/src/request/server.ts',
      ...workspaceRoleImports,
      ...appTokenImports,
      ...commonImports,
      'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/journal/assignees.ts',
      'apps/tasks/src/lib/app-session-user.ts',
      'packages/ai/src/chat/ai-data-consent.ts',
      'packages/auth/src/supabase-session-user.ts',
      'packages/utils/src/ai-consent-session.ts',
      'packages/utils/src/ai-data-consent-store.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/tasks/suggestions/route.ts': {
    ...review,
    digest: '0ac7651a88988453077313b1d31431404ea380394fe7de7c3328678173058eac',
    scope:
      'POST requires a Supabase cookie or access bearer or Platform/Calendar/Tasks app session (including Platform-target CLI access), the caller’s AI data consent policy and workspace membership. The board and all suggestion data are scoped to the authorized workspace.',
    imports: [
      'packages/auth/src/cli-session.ts',
      'packages/supabase/src/request/server.ts',
      ...workspaceRoleImports,
      ...appTokenImports,
      ...commonImports,
      'apps/tasks/src/lib/app-session-user.ts',
      'packages/ai/src/chat/ai-data-consent.ts',
      'packages/auth/src/supabase-session-user.ts',
      'packages/utils/src/ai-consent-session.ts',
      'packages/utils/src/ai-data-consent-store.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
};
