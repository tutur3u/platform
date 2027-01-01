import { createHash } from 'node:crypto';

export const fullSprintFixtures = [
  'fixtures/task-board-sprints/task-board-sprints.sql',
  'fixtures/task-board-sprints/task-board-sprint-transitions.sql',
  'fixtures/task-board-sprints/task-board-sprint-horizon.sql',
  'fixtures/task-board-sprints/task-cycle-one-per-task.sql',
  'tests/task-project-ticket-keys.sql',
];

// Each migration is rolled back, checked and applied again on the retained schema.
export const rollbackRoundTrips = [
  {
    migration:
      'apps/database/supabase/migrations/20261229100040_task_notification_names.sql',
    rollback:
      'apps/database/rollbacks/20261229100040_task_notification_names.rollback.sql',
    check:
      'apps/database/verification/task-notification-names-rollback-roundtrip.sql',
    test: 'apps/database/supabase/tests/task-notification-names.sql',
  },
  {
    migration:
      'apps/database/supabase/migrations/20261229100041_habit_reads_through_server.sql',
    rollback:
      'apps/database/rollbacks/20261229100041_habit_reads_through_server.rollback.sql',
    check:
      'apps/database/verification/habit-reads-through-server-rollback-roundtrip.sql',
    test: 'apps/database/supabase/tests/habit-tracker-write-rls.sql',
  },
  {
    migration:
      'apps/database/supabase/migrations/20261229100042_habit_skips_through_server.sql',
    rollback:
      'apps/database/rollbacks/20261229100042_habit_skips_through_server.rollback.sql',
    check:
      'apps/database/verification/habit-skips-through-server-rollback-roundtrip.sql',
    test: 'apps/database/supabase/tests/habit-skips-through-server.sql',
  },
  {
    migration:
      'apps/database/supabase/migrations/20261229100043_desktop_canary_access.sql',
    rollback:
      'apps/database/rollbacks/20261229100043_desktop_canary_access.rollback.sql',
    check:
      'apps/database/verification/desktop-canary-access-rollback-roundtrip.sql',
    test: 'apps/database/supabase/tests/desktop-canary-access.sql',
  },
  {
    migration:
      'apps/database/supabase/migrations/20261229100044_habit_plan.sql',
    rollback: 'apps/database/rollbacks/20261229100044_habit_plan.rollback.sql',
    check: 'apps/database/verification/habit-plan-rollback-roundtrip.sql',
    test: 'apps/database/supabase/tests/habit-plan.sql',
  },
  {
    migration:
      'apps/database/supabase/migrations/20261229100046_desktop_canary_admin.sql',
    rollback:
      'apps/database/rollbacks/20261229100046_desktop_canary_admin.rollback.sql',
    check:
      'apps/database/verification/desktop-canary-admin-rollback-roundtrip.sql',
    test: 'apps/database/supabase/tests/desktop-canary-admin.sql',
  },
];

const retainedBarrierSources = {
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/task-boards/[boardId]/sprints/_lib.ts':
    'e0276a55e3d8798c57017aa2df6ebf6fce29f26f75db5e2db8247abb863541c7',
  'apps/tasks/src/app/api/v1/workspaces/[wsId]/task-boards/[boardId]/sprints/release-barrier.test.ts':
    '8977c1f6671a8504918d803c4a91777ff944bcdac0951d449aae6533a075e5c7',
};
const heldSprintVersions = [
  '20261101100000',
  '20261101100010',
  '20261101100020',
  '20261101100030',
  '20261105082000',
  '20261105082010',
];

export function taskBoardContractFixtures({ args, trackedFiles, readSource }) {
  if (args.length === 0) return [...fullSprintFixtures];
  if (args.length !== 1 || args[0] !== '--profile=retained-workspace-cycles') {
    throw new Error('Unknown task-board database contract profile');
  }
  for (const [file, expected] of Object.entries(retainedBarrierSources)) {
    const actual = createHash('sha256').update(readSource(file)).digest('hex');
    if (actual !== expected) {
      throw new Error(`Retained board-cycle release barrier changed: ${file}`);
    }
  }
  if (
    trackedFiles.some(
      (file) =>
        /\/(migrations|rollbacks)\//.test(file) &&
        heldSprintVersions.some((version) =>
          file.split('/').at(-1).startsWith(version)
        )
    )
  ) {
    throw new Error(
      'Retained profile contains a held sprint migration or rollback'
    );
  }
  const fixtures = [
    'tests/task-board-retained-cycles.sql',
    'tests/task-cycle-workspace-guard.sql',
    'tests/task-project-ticket-keys.sql',
    'tests/task-notification-names.sql',
    'tests/habit-tracker-write-rls.sql',
    'tests/habit-tracker-latest-stats-rpc.sql',
    'tests/habit-tracker-idempotency.sql',
    'tests/habit-skips-through-server.sql',
    'tests/20261027151200_definer-execute-inventory.sql',
    'tests/desktop-canary-access.sql',
    'tests/habit-plan.sql',
    'tests/desktop-canary-admin.sql',
  ];
  const required = [
    ...fullSprintFixtures.map((file) => `apps/database/supabase/${file}`),
    ...fixtures.map((file) => `apps/database/supabase/${file}`),
    'apps/database/supabase/migrations/20261105223308_assign_task_cycle_legacy_schema.sql',
    'apps/database/supabase/migrations/20261029050300_guard_task_cycle_task_workspace.sql',
    ...rollbackRoundTrips.flatMap((files) => Object.values(files)),
  ];
  for (const file of required) {
    if (!trackedFiles.includes(file))
      throw new Error(`Missing contract source: ${file}`);
    readSource(file);
  }
  return fixtures;
}
