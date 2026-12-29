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

const webSessionImports = ['apps/web/src/lib/server-timing.ts'];

const commonImports = [
  ...supabaseCookieImports,
  ...workspaceRoleImports,
  ...appTokenImports,
  'packages/auth/src/app-coordination.ts',
  'packages/auth/src/app-session-core.ts',
  'packages/auth/src/app-session-policy.ts',
  'packages/auth/src/app-session-user.ts',
  'packages/auth/src/app-session.ts',
  'packages/supabase/src/next/auth-session-user.ts',
  'packages/supabase/src/next/server.ts',
  'packages/utils/src/permissions.tsx',
  'packages/utils/src/workspace-helper.ts',
  ...workspaceRolePermissionImports,
];

const mindReadReview = {
  reviewer: 'independent reviewer (Mind recovery)',
  reviewed: '2026-12-28',
  review_by: '2027-01-21',
};

const review = {
  reviewer: 'helper t1',
  reviewed: '2026-12-23',
  review_by: '2027-01-21',
};
// These reviews ended early, so the scan lists their routes until a new review.
const endedReview = { reviewer: 'Codex', review_by: '2026-12-21' };

module.exports = {
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/boards/[boardId]/graph/route.ts':
    {
      ...mindReadReview,
      digest:
        'efb2f3d5776976911897805a69eaa612d68e48f90f0df5126edd539bd0613527',
      scope:
        'GET reads and PUT saves only that workspace’s board graph. Each requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
      imports: [
        'packages/utils/src/abuse-protection/user-suspension.ts',
        ...webSessionImports,
        ...commonImports,
        'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts',
        'apps/web/src/lib/api-auth-app-session.ts',
        'apps/web/src/lib/api-auth-audiences.ts',
        'apps/web/src/lib/api-auth.ts',
        'apps/web/src/lib/app-coordination/external-app-bearer.ts',
        'apps/web/src/lib/app-coordination/external-app-workspace.ts',
        'apps/web/src/lib/app-coordination/reserved-app-names.ts',
        'packages/mind-core/src/access-core.ts',
        'packages/mind-core/src/access.ts',
        'packages/mind-core/src/index.ts',
        'packages/mind-core/src/repository-graph.ts',
        'packages/mind-core/src/repository-snapshot.ts',
      ],
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/boards/[boardId]/patches/route.ts':
    {
      ...review,
      digest:
        'bc47f878e9adc5c60b0346fe91a7de1aaa0bbcbbfbb828ce7396b14bc6295f51',
      scope:
        'GET requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. It lists patches only for the board in that workspace. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
      imports: [
        'packages/utils/src/abuse-protection/user-suspension.ts',
        ...webSessionImports,
        ...commonImports,
        'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts',
        'apps/web/src/lib/api-auth-app-session.ts',
        'apps/web/src/lib/api-auth-audiences.ts',
        'apps/web/src/lib/api-auth.ts',
        'apps/web/src/lib/app-coordination/external-app-bearer.ts',
        'apps/web/src/lib/app-coordination/external-app-workspace.ts',
        'apps/web/src/lib/app-coordination/reserved-app-names.ts',
        'packages/mind-core/src/access-core.ts',
        'packages/mind-core/src/access.ts',
        'packages/mind-core/src/index.ts',
        'packages/mind-core/src/repository-snapshot.ts',
      ],
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/boards/[boardId]/route.ts': {
    ...review,
    digest: '0a6cc3fd8d8424ad9fbf00c13025fdd698d7fa56d7f630dd0d1e6b9f10671100',
    scope:
      'GET reads, PATCH updates, and DELETE archives only the named board in the authorized workspace. Each requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
    imports: [
      'packages/utils/src/abuse-protection/user-suspension.ts',
      ...webSessionImports,
      ...commonImports,
      'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts',
      'apps/web/src/lib/api-auth-app-session.ts',
      'apps/web/src/lib/api-auth-audiences.ts',
      'apps/web/src/lib/api-auth.ts',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts',
      'packages/mind-core/src/access-core.ts',
      'packages/mind-core/src/access.ts',
      'packages/mind-core/src/index.ts',
      'packages/mind-core/src/repository-boards.ts',
      'packages/mind-core/src/repository-snapshot.ts',
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/boards/route.ts': {
    ...mindReadReview,
    digest: '9accce6363d690640c0cacc53a54bf09aa0b036aa01f30a6c505793e81dae674',
    scope:
      'GET lists and POST creates boards in the authorized workspace. Each requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
    imports: [
      'packages/utils/src/abuse-protection/user-suspension.ts',
      ...webSessionImports,
      ...commonImports,
      'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts',
      'apps/web/src/lib/api-auth-app-session.ts',
      'apps/web/src/lib/api-auth-audiences.ts',
      'apps/web/src/lib/api-auth.ts',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts',
      'packages/mind-core/src/access-core.ts',
      'packages/mind-core/src/access.ts',
      'packages/mind-core/src/index.ts',
      'packages/mind-core/src/repository-boards.ts',
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/search/route.ts': {
    ...review,
    digest: '9cbca5c33ddc43ff33ccdf1170be7f341c58ebc7ff7f08c6f56f31e8e5c758b2',
    scope:
      'GET requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. Node searches are scoped to that workspace and the requested board when supplied. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
    imports: [
      'packages/utils/src/abuse-protection/user-suspension.ts',
      ...webSessionImports,
      ...commonImports,
      'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts',
      'apps/web/src/lib/api-auth-app-session.ts',
      'apps/web/src/lib/api-auth-audiences.ts',
      'apps/web/src/lib/api-auth.ts',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts',
      'packages/mind-core/src/access-core.ts',
      'packages/mind-core/src/access.ts',
      'packages/mind-core/src/index.ts',
      'packages/mind-core/src/repository-snapshot.ts',
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/learners/[userId]/preferences/route.ts':
    {
      ...review,
      digest:
        '8a990a1d62363d27762b79a30befc6ed82c260f9524b2fb4501ffc9e3c38eeab',
      scope:
        'GET and PUT require a Supabase cookie or access bearer or Contacts/Platform app session (including Platform-target CLI access) and tutoring enabled for the workspace. GET requires view_user_groups and reports edit capability separately. PUT requires update_user_groups_scores and a resolved actor. Both bind the learner to the authorized workspace.',
      imports: [
        'packages/auth/src/cli-session.ts',
        ...commonImports,
        'apps/web/src/lib/tutoring/learner-preferences.ts',
        'apps/web/src/lib/tutoring/module-gate.ts',
        'apps/web/src/lib/tutoring/route-access.ts',
      ],
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/queue/route.ts': {
    ...review,
    digest: '4ba65c83a30e27a20e6e28d121bc2812f58f82c43a37770aa2190055ceefc7b2',
    scope:
      'GET and HEAD (through GET) require a Supabase cookie or access bearer or Contacts/Platform app session (including Platform-target CLI access), tutoring enabled, and view_user_groups. Class post text additionally requires view_user_groups_posts. Queue rows are restricted to that workspace. An email address stands in for a missing name only with view_users_private_info or for the caller’s own person.',
    imports: [
      'packages/auth/src/cli-session.ts',
      ...commonImports,
      'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/queue/queue-lesson-content.ts',
      'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/queue/queue-membership.ts',
      'apps/web/src/legacy-api-routes/head.ts',
      'apps/web/src/lib/tutoring/module-gate.ts',
      'apps/web/src/lib/tutoring/read-scope.ts',
      'apps/web/src/lib/tutoring/route-access.ts',
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/sessions/[id]/message-preview/route.ts':
    {
      ...review,
      digest:
        'b74f994eea78dd237ac571cf83e8bc0230460e614235eb3f646aa163768e67a0',
      scope:
        'POST requires a Supabase cookie or access bearer or Contacts/Platform app session (including Platform-target CLI access), tutoring enabled, and update_user_groups_scores. The workspace session must be in the actor’s teaching scope or the actor must have view_payroll. The operation persists parent_message_preview on that session using the same workspace and teacher filters as the read, then returns the preview. Names in the preview never use an email address.',
      imports: [
        'packages/auth/src/cli-session.ts',
        ...commonImports,
        'apps/web/src/lib/tutoring/module-gate.ts',
        'apps/web/src/lib/tutoring/read-scope.ts',
        'apps/web/src/lib/tutoring/route-access.ts',
      ],
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/sessions/route.ts': {
    ...review,
    digest: '7feedc377466cc4565a8288cae33f26e298d78030a4a399a9e346f1a306119bd',
    scope:
      'GET, HEAD and POST require a Supabase cookie or access bearer or Contacts/Platform app session (including Platform-target CLI access) and tutoring enabled. GET and HEAD need view_user_groups and scope reads to the caller’s linked teacher unless they have view_payroll. Email addresses are returned only with view_users_private_info or for the caller’s own person. POST needs update_user_groups_scores, the corresponding write scope and resolved actor, with class exclusions and weak-content policy enforced.',
    imports: [
      'packages/auth/src/cli-session.ts',
      ...commonImports,
      'apps/web/src/legacy-api-routes/head.ts',
      'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/tutoring/sessions/session-create-helpers.ts',
      'apps/web/src/lib/tutoring/group-exclusion.ts',
      'apps/web/src/lib/tutoring/module-gate.ts',
      'apps/web/src/lib/tutoring/read-scope.ts',
      'apps/web/src/lib/tutoring/route-access.ts',
      'apps/web/src/lib/tutoring/weak-content-access.ts',
    ],
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/users/reports/[reportId]/generate/route.ts':
    {
      ...review,
      digest:
        'f1fb6b8a32bfe5b772bcd60f5ae483c4aed4027032f9c8a92704bf12ecfad8ca',
      scope:
        'POST requires a Supabase cookie or access bearer or Contacts/Platform/Teach app session (including Platform-target CLI access) with manage_user_report_automation or create_user_groups_reports. Consent-required requests must also resolve a Supabase user with AI data consent. The report, learner and group must match the authorized workspace.',
      imports: [
        'packages/auth/src/cli-session.ts',
        ...appTokenImports,
        ...commonImports,
        'apps/web/src/lib/user-report-automation/context.ts',
        'packages/ai/src/chat/ai-data-consent.ts',
        'packages/users-core/src/lib/user-groups/route-auth.ts',
        'packages/users-core/src/lib/user-groups/route-helpers.ts',
        'packages/utils/src/ai-consent-session.ts',
        'packages/utils/src/ai-data-consent-store.ts',
      ],
    },
};
