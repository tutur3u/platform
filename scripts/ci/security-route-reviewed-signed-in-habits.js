// Habit trackers. Each digest pins the route. `imports` names the shared files
// its authorization relies on, pinned once in security-route-shared-reviews.json.
const {
  supabaseCookieImports,
} = require('./security-route-reviewed-signed-in-auth-pins');

const review = {
  reviewer: 'independent reviewer (habit trackers)',
  reviewed: '2026-12-31',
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
  'packages/supabase/src/next/server.ts',
  'packages/supabase/src/next/user.ts',
  'packages/supabase/src/request/server.ts',
  'packages/utils/src/constants.ts',
  'packages/utils/src/workspace-helper.ts',
  'packages/utils/src/workspace-secrets/read.ts',
  'apps/tasks/src/lib/app-session-user.ts',
  'apps/tasks/src/lib/habits/constants.ts',
  'apps/tasks/src/lib/habit-trackers/access.ts',
  'apps/tasks/src/lib/habit-trackers/edits.ts',
  'apps/tasks/src/lib/habit-trackers/route-utils.ts',
  'apps/tasks/src/lib/habit-trackers/schemas.ts',
  'apps/tasks/src/lib/habit-trackers/service.ts',
  'apps/tasks/src/lib/habit-trackers/writes.ts',
];

const base =
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/habit-trackers';
const signedIn =
  'a Supabase session or a Platform, Calendar or Tasks app session, workspace membership, and habits switched on in that workspace';
const visible =
  'The habit must belong to the workspace and be visible to the caller.';

module.exports = {
  [`${base}/route.ts`]: {
    ...review,
    digest: 'b8c0f2bb2ebf8b9e969790997880445010be2dac334fd5593beb057e69d68030',
    scope: `GET and POST require ${signedIn}. GET leaves out private habits of others. POST creates a habit for the caller only.`,
    imports: habitImports,
  },
  [`${base}/[trackerId]/route.ts`]: {
    ...review,
    digest: 'c35c6c8ced66f30a161835bf085d5feabf21cb7550a5d26e79be120636266460',
    scope: `GET, PATCH and DELETE require ${signedIn}. ${visible} Members may change shared habits.`,
    imports: habitImports,
  },
  [`${base}/[trackerId]/restore/route.ts`]: {
    ...review,
    digest: 'ef59726dd0c35538aaa9a539d43466fab53e66703930deb7a34714cc30c0eb57',
    scope: `POST requires ${signedIn}. ${visible}`,
    imports: habitImports,
  },
  [`${base}/[trackerId]/entries/route.ts`]: {
    ...review,
    digest: '79c07618070601ba8beb3d0f9f8c44f8b826a15e53c103a3a2d37043b071736b',
    scope: `GET and POST require ${signedIn}. ${visible} POST writes an entry for the caller only.`,
    imports: habitImports,
  },
  [`${base}/[trackerId]/entries/[entryId]/route.ts`]: {
    ...review,
    digest: '92bc1bc17df7677a236e791ac807a11fce24874cba5739c14d97d8e4214a2ea1',
    scope: `PATCH and DELETE require ${signedIn}. ${visible} Only the caller's own entry is changed.`,
    imports: habitImports,
  },
  [`${base}/[trackerId]/streak-actions/route.ts`]: {
    ...review,
    digest: 'ea18af6b2886d78a2c330e48a6e03b0a098f9063862ea691a20a6daef1c89601',
    scope: `GET and POST require ${signedIn}. ${visible} Both cover only the caller's own saved days.`,
    imports: habitImports,
  },
};
