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
const connectionsReview = {
  reviewer: 'independent reviewers (calendar connections)',
  reviewed: '2026-12-28',
  review_by: '2027-01-26',
};
const defaultCalendarReview = {
  reviewer: 'independent reviewer (default calendar)',
  reviewed: '2026-12-31',
  review_by: '2027-01-29',
};
const taskAnswersReview = {
  ...review,
  reviewer: 'independent reviewer (task answers)',
};
const certificatesReview = {
  ...review,
  reviewer: 'independent reviewer (certificates of deposit)',
};
// The Finance routes for certificates only pass the request on. Each handler
// in packages/apis checks the permission itself.
const certificatesImports = [
  ...workspaceRoleImports,
  ...commonImports,
  'packages/apis/src/finance/instruments/shared.ts',
  'packages/apis/src/finance/request-access.ts',
  'packages/auth/src/cli-session.ts',
  'packages/finance-core/src/route-auth.ts',
  'packages/utils/src/ai-consent-session.ts',
  'packages/utils/src/permissions.tsx',
  'packages/utils/src/workspace-helper.ts',
  ...workspaceRolePermissionImports,
];
const scheduleReview = {
  reviewer: 'independent reviewer (shared route files)',
  reviewed: '2026-12-24',
  review_by: '2027-01-22',
};
const mailboxReview = {
  reviewer: 'independent reviewer (Mail mailbox list)',
  reviewed: '2026-12-31',
  review_by: '2027-01-27',
};

module.exports = {
  'apps/mail/src/app/api/v1/workspaces/[wsId]/mail/mailboxes/route.ts': {
    ...mailboxReview,
    digest: 'c5ebd91dd3879273e1ab6ec8a890440ff2939b025fce2b3cc77708f57990b4a7',
    scope:
      'GET and POST require a Supabase cookie or access bearer, or a Mail or Platform app session including Platform-target CLI access, and ANY membership in the route workspace. Non-staff also need a personal workspace and a managed mailbox or reviewer eligibility. GET, and HEAD through it, lists only the active mailboxes where the caller is a member, in any role and independently of the route workspace. A group mailbox is listed only while the caller has a confirmed active personal mailbox in the same domain. The answer holds the address, display name, id, role and type of each mailbox and the id of the caller. GET creates and changes nothing in Mail. POST creates a shared mailbox with the caller as owner. The database function create_shared_mailbox allows it only for a verified staff account with admin permission in the root workspace.',
    imports: [
      ...commonImports,
      'packages/auth/src/cli-session.ts',
      'packages/supabase/src/next/user.ts',
      'packages/utils/src/email/staff-session.ts',
      'packages/utils/src/workspace-helper.ts',
      'apps/database/supabase/migrations/20261201042501_mail_admin_operations.sql',
      'apps/database/supabase/migrations/20261217033050_mail_shared_mailbox_rpcs.sql',
      'apps/mail/src/lib/mail/auth.ts',
      'apps/mail/src/lib/mail/groups/policy.ts',
      'apps/mail/src/lib/mail/mailbox-notification-access.ts',
      'apps/mail/src/lib/mail/repository.ts',
      'apps/mail/src/lib/mail/repository/existing-mailboxes.ts',
      'apps/mail/src/lib/mail/repository/mailbox-access.ts',
      'apps/mail/src/lib/mail/repository/shared-mailboxes.ts',
      'apps/mail/src/lib/mail/repository/shared.ts',
      'apps/mail/src/lib/mail/reviewer-access.ts',
      'apps/mail/src/lib/mail/route-utils.ts',
    ],
  },
  'apps/mail/src/app/api/v1/workspaces/[wsId]/mail/mailboxes/[mailboxId]/messages/route.ts':
    {
      ...mailboxReview,
      digest:
        'd9b1a89906ff9405edf8dfd3fc6ef39e20f93d71dce7ccf5fbf84166be305240',
      scope:
        'GET and POST require a Supabase cookie or access bearer, or a Mail or Platform app session including Platform-target CLI access, and ANY membership in the route workspace. Non-staff also need a personal workspace and a managed mailbox or reviewer eligibility. Access to the active mailbox depends on the caller’s mailbox membership independently of the route workspace. GET permits any mailbox role. POST requires owner, admin or sender, with group sending governed by group policy instead. Group access requires a confirmed active personal mailbox in the same domain and limits reads, changes and sends to messages created by the caller. The authorized mailbox supplies the sender address. The mailbox lookup of POST can initialize system labels. GET, and HEAD through it, never does.',
      imports: [
        ...commonImports,
        'packages/auth/src/cli-session.ts',
        'packages/supabase/src/next/user.ts',
        'packages/utils/src/email/staff-session.ts',
        'packages/utils/src/workspace-helper.ts',
        'apps/mail/src/lib/mail/auth.ts',
        'apps/mail/src/lib/mail/groups/policy.ts',
        'apps/mail/src/lib/mail/mailbox-notification-access.ts',
        'apps/mail/src/lib/mail/repository.ts',
        'apps/mail/src/lib/mail/repository/bootstrap.ts',
        'apps/mail/src/lib/mail/repository/mailbox-access.ts',
        'apps/mail/src/lib/mail/repository/shared.ts',
        'apps/mail/src/lib/mail/reviewer-access.ts',
        'apps/mail/src/lib/mail/route-utils.ts',
        'apps/mail/src/lib/mail/repository/attachments.ts',
        'apps/mail/src/lib/mail/repository/drafts.ts',
        'apps/mail/src/lib/mail/repository/messages.ts',
        'apps/mail/src/lib/mail/repository/search.ts',
        'apps/mail/src/lib/mail/repository/send.ts',
      ],
    },

  'apps/calendar/src/app/api/v1/calendar/auth/accounts/route.ts': {
    ...defaultCalendarReview,
    digest: 'd0179828d72d69f799bd22ff9230712009f507def0c438ebecf33a9d46f30157',
    scope:
      'GET and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session. Reads filter by caller and workspace. DELETE checks the same ownership and workspace before clearing that account and disabling its same-workspace connections. It then moves the same-workspace default calendars that point at those connections to the workspace’s own calendar.',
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
    ...connectionsReview,
    reviewed: '2026-12-31',
    review_by: '2027-01-29',
    digest: '8bffe94bce226e050995779a000678d1a221991609737feaf4308453ffa1166a',
    scope:
      'GET, POST, PATCH and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session and workspace membership of type MEMBER. GET lists the connections of that workspace with an admin client. calendar-visible-connections.ts then decides what the caller sees: their own in full, of others the id, workspace calendar, color and state, and with manage_calendar also the name, provider and provider calendar id. The account of someone else is never sent. POST refuses the id of a connection as a calendar. POST with an account needs an active account of the caller in that workspace; without one it needs manage_calendar. The server then adds the row with an admin client. PATCH and DELETE read and change the saved connection with an admin client and use its workspace and account. PATCH without an id uses the workspace and account in the request. The owner of the account can change everything. Others need manage_calendar, and with it can only switch off or remove a connection that has an account; they can also manage one without an account. Every update and delete is bound to the checked workspace and account.',
    imports: [
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts',
      'apps/calendar/src/lib/private-calendar-response.ts',
      'apps/calendar/src/lib/workspace-helper.ts',
      'packages/utils/src/calendar-visible-connections.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/calendar/src/app/api/v1/workspaces/[wsId]/calendar/schedule/route.ts': {
    ...scheduleReview,
    digest: '53037cab1e111989ddd9f2620a9c02b6929243fb1106879444d5a3a588789048',
    scope:
      'GET and the user branch of POST require a Supabase cookie or access bearer or Calendar/Tasks app session, a workspace MEMBER row and canReadWorkspaceTasks; a personal workspace also requires its creator. The user branch of POST also requires manage_calendar. POST alternatively accepts a configured cron bearer (CRON_SECRET with VERCEL_CRON_SECRET fallback), which is refused for a personal workspace or one that cannot be read, and which plans no tasks. POST reads the workspace personal flag with an admin client before user authentication and withholds it on refusal. A run moves or deletes only unlocked events of this workspace whose habits and tasks it plans: the workspace’s habits and the caller’s own tasks. Locked and provider calendar events stay in place. Task and habit ids from the client are limited to sources the caller may read and this run plans. GET returns counts and the status of the last run.',
    imports: [
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts',
      'apps/calendar/src/lib/calendar/schedulable-tasks.ts',
      'apps/calendar/src/lib/calendar/schedule-apply.ts',
      'apps/calendar/src/lib/calendar/schedule-fixed-time.ts',
      'apps/calendar/src/lib/calendar/schedule-source-access.ts',
      'apps/calendar/src/lib/calendar/task-workspace-access.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
      'packages/utils/src/workspace-task-read-access.ts',
    ],
  },
  'apps/calendar/src/app/api/v1/workspaces/[wsId]/calendars/route.ts': {
    ...review,
    reviewer: 'independent reviewer (calendar connections)',
    digest: '178b496d61048cb01791ed78d7c5c5b5c73ba2f86d5f8110fc631d6d3e984cb4',
    scope:
      'GET, POST, PATCH and DELETE require a Supabase session (cookie or access bearer) or Calendar/Tasks app session and workspace membership of type MEMBER. GET also accepts a CLI session, which needs manage_calendar. POST and DELETE need manage_calendar. PATCH needs it too, except that a member may show or hide a calendar that is not a system calendar and that only their own accounts feed. Calendars and events are read and written with an admin client, bound to the checked workspace.',
    imports: [
      ...workspaceRoleImports,
      ...commonImports,
      'apps/calendar/src/lib/api-auth.ts',
      'apps/calendar/src/lib/calendar/own-calendars.ts',
      'apps/calendar/src/lib/cli-calendar-read.ts',
      'apps/calendar/src/lib/cli-session-claims.ts',
      'apps/calendar/src/lib/workspace-helper.ts',
      'packages/auth/src/cli-session.ts',
      'packages/utils/src/permissions.tsx',
      'packages/utils/src/workspace-helper.ts',
      ...workspaceRolePermissionImports,
    ],
  },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/lots/[lotId]/coupons/route.ts':
    {
      ...certificatesReview,
      digest:
        'dbe30589d81dcb1e176745f53ac341f90085d9b6fadd7fac5873b6d6ea6d242e',
      scope:
        'GET, POST, PATCH and DELETE require a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. GET needs manage_finance or view_transactions; the others need manage_finance. Every database function gets the checked workspace and the caller. New money entries first read the certificate’s currency in the checked workspace and are refused if it has cents. PATCH and DELETE each find the record by its own id in that workspace; the certificate in the address is not compared. Confidential amounts are masked without view_confidential_amount.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/lots/[lotId]/coupons/route.ts',
      ],
    },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/lots/[lotId]/dispose/route.ts':
    {
      ...certificatesReview,
      digest:
        '3c277da4802eccd0a519bc276561e293a2eed5b217c36ecdded416196aa52011',
      scope:
        'POST and DELETE require a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. Both need manage_finance. Every database function gets the checked workspace and the caller. New money entries first read the certificate’s currency in the checked workspace and are refused if it has cents. DELETE finds the record by its own id in that workspace; the certificate in the address is not compared. Confidential amounts are masked without view_confidential_amount.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/lots/[lotId]/dispose/route.ts',
      ],
    },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/lots/[lotId]/route.ts':
    {
      ...certificatesReview,
      digest:
        '35cc2d5beed0ed10774c750b18fb9318a925784debde797dd6f15e70b02fc183',
      scope:
        'GET, PATCH and DELETE require a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. GET needs manage_finance or view_transactions; PATCH and DELETE need manage_finance. PATCH also needs update_confidential_transactions to change the confidential mark. Every database call carries the checked workspace and the caller. Confidential amounts are masked without view_confidential_amount.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/lots/[lotId]/route.ts',
      ],
    },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/lots/route.ts':
    {
      ...certificatesReview,
      digest:
        '7eae20ca2eb68dace675961b9ddd23e85c3c4de4dc38ad5a08a361a6f392951f',
      scope:
        'GET and POST require a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. GET needs manage_finance or view_transactions; POST needs manage_finance, and create_confidential_transactions for a confidential certificate. Every database function gets the checked workspace and the caller. New money entries first read the certificate’s currency in the checked workspace and are refused if it has cents. A new certificate without a chosen tier also reads the product’s rate tables and their tiers in the checked workspace, and is refused if there are several tiers. Confidential amounts are masked without view_confidential_amount.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/lots/route.ts',
      ],
    },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/portfolio/route.ts':
    {
      ...certificatesReview,
      digest:
        '54c79888cc6aa24de14272fc56c7ad4a20d978ab4be06f2c509108449c0ac2a7',
      scope:
        'GET requires a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. It needs manage_finance or view_transactions. The database call carries the checked workspace and the caller.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/portfolio/route.ts',
      ],
    },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/products/route.ts':
    {
      ...certificatesReview,
      digest:
        '828a4d01a26c9692afe5005c8be4f2cdfe50e88d564d9089c9070c1fcf951cd0',
      scope:
        'GET, POST and PATCH require a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. GET needs manage_finance or view_transactions; POST and PATCH need manage_finance. Every read and write is limited to the checked workspace.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/products/route.ts',
      ],
    },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/rate-tables/[tableId]/route.ts':
    {
      ...certificatesReview,
      digest:
        '0cca1ea8bcca4adf9095475ed8be2db1eec779f80ac361909a1aa2f8aa83746d',
      scope:
        'PATCH and POST require a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. Both need manage_finance. Every database call carries the checked workspace and the caller.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/rate-tables/[tableId]/route.ts',
        'packages/apis/src/finance/instruments/rate-tables/route.ts',
      ],
    },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/rate-tables/route.ts':
    {
      ...certificatesReview,
      digest:
        'c977ce74fea79fa2b4866f4bea85f13c12d991dc925838cd29a954e86cb589f7',
      scope:
        'GET and POST require a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. GET needs manage_finance or view_transactions; POST needs manage_finance. Every database call carries the checked workspace and the caller.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/rate-tables/route.ts',
      ],
    },
  'apps/finance/src/app/api/v1/workspaces/[wsId]/finance/instruments/series/route.ts':
    {
      ...certificatesReview,
      digest:
        'caa6af25af46eb1ba9caaa1a4c4bd204e7a1cbae0b705e055ce6c420774228b7',
      scope:
        'GET and POST require a Supabase cookie or access bearer or Finance/Platform app session (including Platform-target CLI access) and workspace access. GET needs manage_finance or view_transactions; POST needs manage_finance. Every database call carries the checked workspace and the caller.',
      imports: [
        ...certificatesImports,
        'packages/apis/src/finance/instruments/series/route.ts',
      ],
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
  'apps/tasks/src/app/api/v1/mira/tasks/route.ts': {
    ...review,
    reviewer: 'independent reviewer (task lists)',
    digest: 'ce1cbe893d7e268eaecfaff7eded5790f5bdf68974296af49abd83ba965e0bfd',
    scope:
      'GET requires a Supabase session (cookie or access bearer) or Platform/Calendar/Tasks app session (including Platform-target CLI access). With a workspace filter, canReadWorkspaceTasks must allow that workspace before tasks are read. Every listed task is then kept only if the caller may read its board, through its workspace or a live share; a task without a board is left out. Daily stats are read by the caller’s id.',
    imports: [
      ...commonImports,
      'apps/tasks/src/lib/app-session-user.ts',
      'packages/auth/src/cli-session.ts',
      'packages/auth/src/supabase-session-user.ts',
      'packages/supabase/src/next/user.ts',
      'packages/supabase/src/request/server.ts',
      'packages/utils/src/workspace-task-read-access.ts',
    ],
  },
  'apps/tasks/src/app/api/v1/task-projects/resolve-workspace/route.ts': {
    reviewer: 'independent reviewer (task projects)',
    reviewed: '2027-01-01',
    review_by: '2027-01-29',
    digest: '6907e7d4b152b0f562916379c0ad91dc01adfac7e3162de74ca42f425210c5f0',
    scope:
      'POST requires a Supabase session (cookie or access bearer) or Platform/Calendar/Tasks app session (including Platform-target CLI access). Projects are looked up only in workspaces where the caller is a full member (type MEMBER, not a guest), and a board counts only if the caller is a full member of its workspace. IDs from other workspaces count as not found. Only a workspace ID is returned.',
    imports: [
      'packages/auth/src/cli-session.ts',
      'packages/supabase/src/request/server.ts',
      ...workspaceRoleImports,
      ...commonImports,
      'apps/tasks/src/lib/app-session-user.ts',
      'packages/auth/src/supabase-session-user.ts',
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
    ...review,
    reviewer: 'independent reviewer (sign-in and account tasks)',
    digest: '7621f96ef631b75d6b9e3550a451b981ee709e1aeb7f004b10af80330fe31cc2',
    scope:
      'POST requires a Supabase cookie or access bearer or Platform/Calendar/Tasks app session (including Platform-target CLI access) and workspace membership. Task creation is scoped to the authorized workspace and selected list. A request that names an assignee outside that workspace is refused before any task is saved. AI generation also enforces the caller’s AI data consent policy.',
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
