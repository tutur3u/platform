import assert from 'node:assert/strict';
import test from 'node:test';
import { decide } from './affected-gate.mjs';
import {
  SECURITY_WORKFLOWS,
  fileSelectsWorkflow,
  loadPullRequestWorkflows,
  parsePullRequestFilters,
  runsAvoided,
  workflowsForChanges,
} from './pr-blast-radius.mjs';

const inventory = loadPullRequestWorkflows();
const CALENDAR_FILE = 'apps/calendar/src/app/page.tsx';
const CALENDAR_STARTS = [
  'app-builds-affected.yaml',
  'calendar-cloudflare.yaml',
  'mail-calendar-tasks-builds.yaml',
  'pr-checks.yaml',
  'route-permissions.yaml',
  'security-checks.yaml',
  'turbo-unit-tests.yaml',
  'type-check.yaml',
];

test('a flow path list and a block path list select the same file', () => {
  const flow = parsePullRequestFilters(`on:
  pull_request:
    paths:
      [
        'apps/calendar/**',
        '!**/*.md',
      ]
`);
  const block = parsePullRequestFilters(`on:
  pull_request:
    paths:
      - 'apps/calendar/**'
      - '!**/*.md'
`);
  assert.deepEqual(flow, block);
  assert.equal(fileSelectsWorkflow(flow, CALENDAR_FILE), true);
  assert.equal(fileSelectsWorkflow(flow, 'apps/calendar/README.md'), false);
  assert.equal(
    fileSelectsWorkflow(flow, 'apps/finance/src/app/page.tsx'),
    false
  );
});

test('calendar-only page avoids 98 of 106 pull_request workflows', () => {
  const result = runsAvoided(inventory, [CALENDAR_FILE]);
  assert.equal(result.total, 106);
  assert.deepEqual(result.started, CALENDAR_STARTS);
  assert.equal(result.avoided, 98);
  for (const unrelated of [
    'ai-cloudflare.yaml',
    'finance-cloudflare.yaml',
    'mobile-e2e-framework-report-only.yaml',
    'pay-cloudflare.yaml',
    'teach-cloudflare.yaml',
    'worlds-browser-fixture.yaml',
  ])
    assert.equal(result.started.includes(unrelated), false, unrelated);
});

test('changes to task board rollback and verification inputs start database contracts', () => {
  for (const file of [
    'apps/database/rollbacks/20261229100040_task_notification_names.rollback.sql',
    'apps/database/verification/function-catalog.sql',
    'apps/database/supabase/tests/habit-tracker-write-rls.sql',
    'apps/database/supabase/tests/task-notification-names.sql',
    'apps/database/supabase/tests/20261027151200_definer-execute-inventory.sql',
  ])
    assert.ok(
      workflowsForChanges(inventory, [file]).includes(
        'database-contracts.yaml'
      ),
      file
    );
});

test('security workflows stay selected: Security Checks always', () => {
  const started = workflowsForChanges(inventory, [CALENDAR_FILE]);
  const security = inventory.find(
    (item) => item.file === 'security-checks.yaml'
  );
  assert.deepEqual(
    security.paths.filter((pattern) => !pattern.startsWith('!')),
    []
  );
  assert.equal(started.includes('security-checks.yaml'), true);
  for (const file of [
    'apps/web/src/app/api/v1/workspaces/[wsId]/route.ts',
    'apps/database/supabase/migrations/20990101000000_example.sql',
    'packages/auth/src/index.ts',
    'packages/internal-api/src/tasks.ts',
    'apps/calendar/src/proxy.ts',
    'packages/utils/src/session-token.ts',
    '.github/workflows/pr-checks.yaml',
  ])
    assert.equal(
      workflowsForChanges(inventory, [file]).includes('security-checks.yaml'),
      true,
      file
    );
  const prose = runsAvoided(inventory, ['README.md']);
  assert.equal(prose.started.includes('security-checks.yaml'), true);
});

const FULL_SUITE = [
  'app-builds-affected.yaml',
  'pr-checks.yaml',
  'security-checks.yaml',
  'turbo-unit-tests.yaml',
  'type-check.yaml',
];

test('lockfile, root config, workflow and test files keep the full suite', () => {
  for (const file of [
    'bun.lock',
    'package.json',
    'turbo.json',
    'tsconfig.json',
    '.github/workflows/pr-checks.yaml',
    'apps/calendar/src/app/page.test.tsx',
  ]) {
    const started = workflowsForChanges(inventory, [file]);
    for (const workflow of FULL_SUITE)
      assert.equal(
        started.includes(workflow),
        true,
        `${file} dropped ${workflow}`
      );
  }
  const closed = { paths: ['apps/calendar/**'], ignore: [] };
  assert.equal(fileSelectsWorkflow(closed, 'bun.lock'), false);
  assert.equal(
    fileSelectsWorkflow(closed, 'apps/calendar/src/app/page.test.tsx'),
    true
  );
});

test('root and shared CI inputs use the affected build plan without app source runs', () => {
  const sources = inventory.filter(({ file }) =>
    /-cloudflare(?:-artifact)?\.yaml$|-start-candidate\.yaml$|^mail-calendar-tasks-builds\.yaml$/.test(
      file
    )
  );
  assert.ok(sources.length > 0);
  for (const input of [
    'package.json',
    'bun.lock',
    'scripts/ci/generate-build-metadata.ts',
    'scripts/ci/apps-native-artifact.py',
    'scripts/ci/check-workflow-config.ts',
  ]) {
    assert.deepEqual(workflowsForChanges(sources, [input]), [], input);
    assert.ok(
      workflowsForChanges(inventory, [input]).includes(
        'app-builds-affected.yaml'
      )
    );
  }
  for (const [app, helper] of [
    ['drive', 'drive-native-artifact.py'],
    ['drive', 'satellite-upload-gate-drive-ack.mjs'],
    ['drive', 'wave1-native-drive-profile.test.mjs'],
    ['mail', 'wave1-mail-release-shell.test.mjs'],
    ['mail', 'wave1-native-mail-profile.test.mjs'],
    ['calendar', 'wave1-native-calendar-profile.test.mjs'],
    ['lms', 'lms-native-artifact.py'],
    ['research', 'research-native-artifact.py'],
  ]) {
    const workflow =
      app === 'drive'
        ? 'drive-cloudflare-artifact.yaml'
        : `${app}-cloudflare.yaml`;
    assert.ok(
      workflowsForChanges(sources, [`scripts/ci/${helper}`]).includes(workflow),
      helper
    );
  }
  const mixed = workflowsForChanges(sources, [
    'bun.lock',
    'apps/finance/src/page.tsx',
  ]);
  assert.ok(mixed.includes('finance-cloudflare.yaml'));
  assert.ok(!mixed.includes('calendar-cloudflare.yaml'));
});

test('a shared utils file still creates app runs the gate can skip', () => {
  const result = runsAvoided(inventory, [
    'packages/utils/src/internal-domains.ts',
  ]);
  assert.equal(result.started.includes('finance-cloudflare.yaml'), true);
  assert.ok(result.started.length > CALENDAR_STARTS.length);
  assert.equal(
    decide({
      eventName: 'pull_request',
      apps: 'finance',
      result: {
        mode: 'affected',
        apps: ['apps/calendar'],
        reason: 'app-local closure',
      },
    }).run,
    false
  );
});
