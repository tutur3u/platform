// Habit trackers. Each digest pins the route. `imports` names the shared files
// its authorization relies on, pinned once in security-route-shared-reviews.json.
const {
  supabaseCookieImports,
} = require('./security-route-reviewed-signed-in-auth-pins');

const review = {
  reviewer: 'independent reviewer (habit trackers)',
  reviewed: '2027-01-01',
  review_by: '2027-01-29',
};

const habitImports = [
  ...supabaseCookieImports,
  'packages/utils/src/required-mfa-policy.ts',
  'packages/utils/src/app-coordination-token.ts',
  'packages/utils/src/session-assurance.ts',
  'packages/supabase/src/app-session-credentials.ts',
  'packages/auth/src/app-coordination.ts',
  'packages/auth/src/app-session-core.ts',
  'packages/auth/src/app-session-policy.ts',
  'packages/auth/src/app-session-user.ts',
  'packages/auth/src/app-session.ts',
  'packages/auth/src/cli-session.ts',
  'packages/auth/src/supabase-session-user.ts',
  'packages/supabase/src/next/auth-session-user.ts',
  'packages/supabase/src/next/protected-tables.ts',
  'packages/supabase/src/next/server.ts',
  'packages/supabase/src/next/user.ts',
  'packages/supabase/src/request/server.ts',
  'packages/utils/src/constants.ts',
  'packages/utils/src/workspace-helper.ts',
  'apps/database/supabase/migrations/20260615210900_secure_habit_tracker_latest_stats_rpc.sql',
  'apps/database/supabase/migrations/20261025125800_add_habit_tracker_entry_receipts.sql',
  'apps/database/supabase/migrations/20261229100041_habit_reads_through_server.sql',
  'apps/tasks/src/lib/app-session-user.ts',
  'apps/tasks/src/lib/habit-trackers/access.ts',
  'apps/tasks/src/lib/habit-trackers/edits.ts',
  'apps/tasks/src/lib/habit-trackers/entry-receipts.ts',
  'apps/tasks/src/lib/habit-trackers/errors.ts',
  'apps/tasks/src/lib/habit-trackers/plan.ts',
  'apps/tasks/src/lib/habit-trackers/route-utils.ts',
  'apps/tasks/src/lib/habit-trackers/schemas.ts',
  'apps/tasks/src/lib/habit-trackers/service.ts',
  'apps/tasks/src/lib/habit-trackers/writes.ts',
];

const entryImports = [
  ...habitImports,
  'apps/database/supabase/migrations/20261229100045_habit_entry_if_absent.sql',
];

const base = 'apps/tasks/src/app/api/v1/workspaces/[wsId]/habit-trackers';
// Membership is read with the client of the request, which has no rights for an
// app session. So an app session alone is refused.
const signedIn = 'a Supabase session and workspace membership';
const visible =
  'The habit must belong to the workspace and be visible to the caller.';

module.exports = {
  [`${base}/route.ts`]: {
    ...review,
    digest: 'b0b4d367a1ca810584f0d66b0dc352d420c6def6509ba207dbfebee5a6798e24',
    scope: `GET and POST require ${signedIn}. GET leaves out private habits of others and shows members each other's values of shared ones. POST creates a habit for the caller only.`,
    imports: habitImports,
  },
  [`${base}/[trackerId]/route.ts`]: {
    ...review,
    digest: '2f18ad1bd6a1e99a1aecdcc10bfb932bb4fd9614103d320df278018c32657920',
    scope: `GET, PATCH and DELETE require ${signedIn}. ${visible} Members see each other's entries of a shared habit and may change it. A stale expected version changes nothing.`,
    imports: habitImports,
  },
  [`${base}/[trackerId]/restore/route.ts`]: {
    ...review,
    digest: 'fef4a0d3ef13201ac652519a0b586fb2589fc7f9bd51c9f7677cd1d2d1184160',
    scope: `POST requires ${signedIn}. ${visible} A stale expected version changes nothing.`,
    imports: habitImports,
  },
  [`${base}/[trackerId]/entries/route.ts`]: {
    ...review,
    digest: '79c07618070601ba8beb3d0f9f8c44f8b826a15e53c103a3a2d37043b071736b',
    scope: `GET and POST require ${signedIn}. ${visible} Members see each other's entries of a shared habit; pages cover only the caller's own. POST writes an entry for the caller only.`,
    imports: entryImports,
  },
  [`${base}/[trackerId]/entries/if-absent/route.ts`]: {
    ...review,
    reviewer: 'independent reviewer (habit settle)',
    digest: 'f7c27f0e9741068c2b6f378270efd74d21b09e4a2a20fd732923cb9c3f22437d',
    scope: `POST requires ${signedIn}. ${visible} It must be unarchived. The caller owns the receipt and entry. A different operation may not replace an occupied daily summary.`,
    imports: entryImports,
  },
  [`${base}/[trackerId]/entries/settle/route.ts`]: {
    ...review,
    reviewer: 'independent reviewer (habit settle)',
    digest: '8b958e363b9e9199b6b4677f9cf074463a5c845372d06958438bb1761026e979',
    scope: `POST requires ${signedIn}. ${visible} It must be unarchived. Settlement claims or reads only the caller's key and reads only their entry and its revision in that workspace and habit.`,
    imports: entryImports,
  },
  [`${base}/[trackerId]/entries/[entryId]/route.ts`]: {
    ...review,
    digest: 'cec261412e5e53c94776979e9f0bbe5d503e4557ca20a1ce1f9c2676302376ca',
    scope: `PATCH and DELETE require ${signedIn}. ${visible} Only the caller's own entry is changed. An expected revision and timestamp must both match when supplied.`,
    imports: entryImports,
  },
  [`${base}/[trackerId]/streak-actions/route.ts`]: {
    ...review,
    digest: 'ea18af6b2886d78a2c330e48a6e03b0a098f9063862ea691a20a6daef1c89601',
    scope: `GET and POST require ${signedIn}. ${visible} Both cover only the caller's own saved days.`,
    imports: habitImports,
  },
};
