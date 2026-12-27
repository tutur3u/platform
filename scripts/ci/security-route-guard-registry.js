// Guards the route scanner trusts, each pinned to the file that defines it, so a
// local function or a foreign import with the same name does not count. Add a
// guard only after reading it: it must deny on missing permission, membership,
// staff status or a verified credential. Sign-in alone is not enough.

// The wiki, office and Meet room wrappers apply the resource's own policy: an
// `authenticated` wiki or office item, or a `signed_in` event room, admits any
// signed-in user.

const WIKI = 'apps/web/src/lib/wiki/http.ts';
const OFFICE = 'apps/web/src/lib/office/http.ts';
const ROOM = 'packages/meet-core/src/features/call/server/room-service.ts';

// `export const GET = wrapper(...)`: the wrapper denies before the handler runs.
const BOUND_WRAPPERS = {
  aiProviderKeysRoute: ['apps/web/src/lib/ai-provider-keys/http.ts'],
  officeItemRoute: [OFFICE],
  wikiPageRoute: ['apps/web/src/lib/wiki/page-http.ts'],
  wikiSpaceRoute: [WIKI],
  withApiAuth: [
    'apps/tasks/src/lib/api-middleware.ts',
    'apps/web/src/lib/api-middleware.ts',
  ],
  withCatalogAdmin: [
    'apps/web/src/app/api/v1/admin/ai-model-catalog/access.ts',
  ],
  withEventRoomAdmin: [
    'apps/web/src/app/api/v1/admin/meet/event-rooms/operations.ts',
  ],
  withGrantAccess: ['apps/web/src/lib/resource-grants/route-support.ts'],
  withMindWorkspaceAuth: [
    'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts',
  ],
  withPlatformAdmin: ['apps/web/src/lib/platform-admin-api.ts'],
  withStorageAccess: ['apps/external/src/lib/storage-access.ts'],
};

// `return wrapper(request, ..., callback)`: the callback runs only once access
// is resolved.
const RETURNED_WRAPPERS = {
  guestPollRoomRoute: [ROOM],
  meetCallRoomRoute: [ROOM],
  meetRoomVoiceRoute: [
    'packages/meet-core/src/features/live-assistant/server/room-voice-route.ts',
  ],
  roomRoute: [ROOM],
  withMailContext: ['apps/mail/src/lib/mail/route-utils.ts'],
};

// `return wrapper(..., callback)` where the wrapper only runs its last argument
// (request logging), so the callback is judged on its own.
const RUN_WRAPPERS = {
  withHiveRoute: ['apps/hive/src/app/api/v1/hive/_shared.ts'],
  withRequestLogDrain: [
    'apps/admin/src/lib/infrastructure/log-drain.ts',
    'apps/calendar/src/lib/infrastructure/log-drain.ts',
    'apps/hive/src/lib/infrastructure/log-drain.ts',
  ],
};

// `const x = await guard(...)` followed by one of the listed denial returns.
const RESULT_GUARDS = {
  authorizeAiCreditGrantRequest: {
    files: ['apps/admin/src/lib/ai-credit-grants/server.ts'],
    denials: ['ok'],
  },
  authorizeAiCreditsAdminRequest: {
    files: ['apps/admin/src/app/api/v1/admin/ai-credits/access.ts'],
    denials: ['ok'],
  },
  authorizeAiStudioWorkspaceRequest: {
    files: ['apps/ai/src/lib/session-api.ts'],
    denials: ['ok'],
  },
  authorizeCalendarEventManagement: {
    files: ['apps/calendar/src/lib/calendar-event-permission.ts'],
    denials: ['errorIn'],
  },
  authorizeDocumentsRequest: {
    files: ['apps/web/src/lib/documents/authorize.ts'],
    denials: ['errorIn'],
  },
  authorizeGuestVerificationStaffRequest: {
    files: ['apps/admin/src/lib/guest-verification/authorization.ts'],
    denials: ['ok'],
  },
  authorizeIpOperator: {
    files: ['apps/admin/src/lib/infrastructure/ip-operator.ts'],
    denials: ['ok'],
  },
  getUserGroupRoutePermissions: {
    files: ['packages/users-core/src/lib/user-groups/route-auth.ts'],
    denials: ['falsy'],
  },
  refuseCalendarTaskWorkspace: {
    files: ['apps/calendar/src/lib/calendar/task-workspace-access.ts'],
    denials: ['refusal'],
  },
  requireAiAgentAdmin: {
    files: ['apps/admin/src/app/api/v1/infrastructure/ai-agents/access.ts'],
    denials: ['ok'],
  },
  requireHiveAccess: {
    files: [
      'apps/hive/src/app/api/v1/hive/_shared.ts',
      'packages/auth/src/hive-access.ts',
    ],
    denials: ['ok'],
  },
  requireHiveAdmin: {
    files: [
      'apps/hive/src/app/api/v1/hive/_shared.ts',
      'packages/auth/src/hive-access.ts',
    ],
    denials: ['ok'],
  },
  requireLabsAccess: {
    files: ['apps/web/src/lib/hive/labs-access.ts'],
    denials: ['ok'],
  },
  resolveLabsAccess: {
    files: ['apps/web/src/lib/hive/labs-access.ts'],
    denials: ['ok'],
  },
  requireMailboxAccess: {
    files: ['apps/mail/src/lib/mail/repository/bootstrap.ts'],
    denials: ['falsy'],
  },
  requireMeetQaOperator: {
    files: ['packages/meet-core/src/features/call/server/qa-guest-operator.ts'],
    denials: ['ok'],
  },
  requirePostEmailQueueRootAdmin: {
    files: [
      'apps/admin/src/app/api/v1/infrastructure/post-email-queue/auth.ts',
    ],
    denials: ['error'],
  },
  resolveMeetShortLinkContext: {
    files: ['apps/web/src/lib/meet-short-links/request-context.ts'],
    denials: ['ok'],
  },
  resolveMemoryRequestContext: {
    files: [
      'apps/web/src/app/api/v1/workspaces/[wsId]/ai/memory/items/[memoryId]/request-context.ts',
    ],
    denials: ['ok'],
  },
  resolveTaskProgressRouteAuth: {
    files: [
      'apps/tasks/src/app/api/v1/workspaces/[wsId]/task-progress/_utils.ts',
    ],
    denials: ['instance'],
  },
  resolveWorkspaceRouteAccess: {
    files: ['apps/web/src/lib/workspace-route-access.ts'],
    denials: ['ok'],
  },
  verifyWorkspaceMembershipType: {
    files: ['packages/utils/src/workspace-helper.ts'],
    denials: ['notOk'],
  },
};

module.exports = {
  BOUND_WRAPPERS,
  RESULT_GUARDS,
  RETURNED_WRAPPERS,
  RUN_WRAPPERS,
};
