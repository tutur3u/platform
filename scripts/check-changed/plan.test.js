const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  BRANCH_NAME_PATTERN,
  isBranchNameValid,
  nodeScriptTests,
  planChecks,
  siblingTests,
  workspaceOf,
} = require('./plan.js');

const { addWorkspaceTests } = require('./plan-tests.js');

const ROOT = path.resolve(__dirname, '../..');
const MEET_CI_TEST = 'apps/meet-realtime/src/room-do-recovery.test.ts';

function context(existing = [], overrides = {}) {
  const files = new Set(existing);
  return {
    base: 'abc123',
    oxfmtBinary: '/repo/node_modules/.bin/oxfmt',
    branch: 'chore/gate',
    exists: (file) => files.has(file),
    hasVitest: (workspace) => workspace !== 'apps/no-vitest',
    root: ROOT,
    readMeetDurableRoomTests: () => [MEET_CI_TEST],
    ...overrides,
  };
}

const ids = (plan) =>
  plan.steps.map((step) => step.id).filter((id) => id !== 'staging-hosts');
const changed = (...files) => files.map((file) => ({ status: 'M', file }));

test('Meet durable room tests follow Worker, dependency and workflow changes', () => {
  const planFor = (changes) => planChecks(changes, context([MEET_CI_TEST]));
  for (const changes of [
    changed('apps/meet-realtime/src/room-do.ts'),
    [{ status: 'D', file: 'packages/realtime/src/meet/room-lifecycle.ts' }],
    changed('packages/realtime/src/core/token.ts'),
    changed('packages/realtime/src/collaboration/server.ts'),
    changed('packages/realtime/package.json'),
    changed('packages/utils/src/playground-schema.ts'),
    changed('.github/workflows/meet-cloudflare.yaml'),
    changed('bun.lock'),
    changed('package.json'),
  ]) {
    const step = planFor(changes).steps.find(
      (entry) => entry.id === 'meet-durable-room-tests'
    );
    assert.equal(step.command, 'bun');
    assert.deepEqual(step.args, ['test', path.resolve(ROOT, MEET_CI_TEST)]);
    assert.equal(step.temporaryCwd, true);
    assert.equal(step.heavy, true);
    assert.deepEqual(step.requiredFiles, [
      'packages/types/dist/index.d.ts',
      'packages/types/dist/index.js',
      'packages/types/dist/primitives/playgrounds.d.ts',
      'packages/types/dist/primitives/playgrounds.js',
      'packages/supabase/dist/index.d.ts',
      'packages/supabase/dist/index.js',
    ]);
    assert.deepEqual(step.inputPaths, [
      'apps/meet-realtime',
      'packages/realtime',
      'packages/utils',
    ]);
  }
  for (const file of [
    'apps/meet/src/worker.ts',
    'apps/meet-realtime-example/src/worker.ts',
    'packages/realtime/README.md',
    'packages/utils/src/playground-schema.test.ts',
    'packages/meet-core/src/routes/og/route.tsx',
  ]) {
    assert.equal(
      ids(planFor(changed(file))).includes('meet-durable-room-tests'),
      false,
      file
    );
  }
});

test('workspace Vitest excludes tests from every matching contract step', () => {
  const workspace = 'packages/feature-flags';
  const first = 'src/first.test.ts';
  const second = 'src/second.test.ts';
  const uncovered = 'src/uncovered.test.ts';
  const present = [first, second, uncovered].map(
    (file) => `${workspace}/${file}`
  );
  const steps = [];
  addWorkspaceTests({
    present,
    context: context(present),
    steps,
    relatedTests: new Map(),
    runnerOf: () => 'vitest',
    vitestContracts: [
      { cwd: workspace, explicitVitestTests: [first] },
      { cwd: workspace, explicitVitestTests: [second] },
      { cwd: 'packages/utils', explicitVitestTests: [uncovered] },
    ],
  });

  assert.deepEqual(
    steps.map(({ id }) => id),
    [`vitest:${workspace}`]
  );
  assert.deepEqual(steps[0].explicitVitestTests, [uncovered]);
  assert.deepEqual(steps[0].args, [
    'x',
    'vitest',
    'related',
    '--maxWorkers=2',
    '--exclude',
    first,
    '--exclude',
    second,
    uncovered,
  ]);
});

test('branch-name pattern mirrors the branch-name-check workflow', () => {
  const workflow = fs.readFileSync(
    path.join(ROOT, '.github/workflows/branch-name-check.yaml'),
    'utf8'
  );
  const match = /\[\[ \$BRANCH_NAME =~ (.+) \]\]/.exec(workflow);
  assert.ok(match, 'workflow regex not found');
  assert.equal(BRANCH_NAME_PATTERN.source, match[1].replaceAll('/', '\\/'));
  assert.equal(isBranchNameValid('chore/tsrs-shadow'), true);
  assert.equal(isBranchNameValid('ci/tsrs-shadow'), false);
  assert.equal(isBranchNameValid('imgbot'), true);
  assert.equal(isBranchNameValid('main'), true);
  assert.equal(isBranchNameValid('Main'), false);
});

test('main passes the publication branch check', () => {
  const plan = planChecks(
    changed('README.md'),
    context([], { branch: 'main' })
  );
  const step = plan.steps.find((entry) => entry.id === 'branch-name');
  assert.equal(step.inline(), true);
});

test('always runs cheap repository guards and flags bad branch names', () => {
  const plan = planChecks(
    changed('README.md'),
    context([], { branch: 'ci/x' })
  );
  assert.deepEqual(ids(plan), [
    'branch-name',
    'source-size',
    'canonical-routes',
    'canonical-links',
    'docs-inventory',
    'app-seo',
    'meet-tsconfig-routes',
  ]);
  assert.equal(plan.steps[0].inline(), false);
  assert.deepEqual(plan.steps[1].args, [
    'scripts/check-source-size.js',
    '--base',
    'abc123',
  ]);
});

test('detached HEAD skips branch validation', () => {
  const plan = planChecks(changed('README.md'), context([], { branch: '' }));
  assert.equal(ids(plan).includes('branch-name'), false);
  assert.deepEqual(plan.skipped[0], ['branch-name', 'detached HEAD']);
});

test('TypeScript changes map to oxc, oxlint, guards, vitest and type-check', () => {
  const plan = planChecks(
    changed('packages/utils/src/date.ts', 'apps/web/src/app/page.tsx'),
    context(['packages/utils/src/date.test.ts'])
  );
  assert.deepEqual(ids(plan), [
    'branch-name',
    'source-size',
    'canonical-routes',
    'canonical-links',
    'docs-inventory',
    'app-seo',
    'meet-tsconfig-routes',
    'sdk-portable',
    'oxfmt',
    'oxlint',
    'shadcn-lint',
    'server-console',
    'fetch-receiver',
    'crypto-update-encoding',
    'internal-app-auth',
    'satellite-cookie-auth',
    'browser-session-surface',
    'public-schema',
    'mounted-client-api',
    'csv-export-safety',
    'route-segment-config',
    'native-dialogs',
    'ui-emoji',
    'satellite-api-catchall',
    // Source an app can render: the translation usage checks.
    'i18n-rendered-keys',
    'i18n-rendered-settings',
    'i18n-namespace',
    // A page is a route: the registries derived from the route tree.
    'web-route-manifest',
    'gateway-routes',
    'vitest:packages/utils',
    'vitest:apps/web',
    'type-check:apps/web',
    'type-check:packages/utils',
  ]);
  const oxc = plan.steps.find((step) => step.id === 'oxfmt');
  assert.equal(oxc.command, '/repo/node_modules/.bin/oxfmt');
  assert.ok(oxc.args.includes('--check'));
  const oxlint = plan.steps.find((step) => step.id === 'oxlint');
  assert.equal(Boolean(oxlint.advisory), false);
  const vitest = plan.steps.find((step) => step.id === 'vitest:packages/utils');
  assert.equal(vitest.cwd, 'packages/utils');
  assert.deepEqual(vitest.args, [
    'x',
    'vitest',
    'related',
    '--maxWorkers=2',
    'src/date.ts',
  ]);
  assert.equal(vitest.heavy, true);
  assert.deepEqual(vitest.explicitVitestTests, []);
  const web = plan.steps.find((step) => step.id === 'vitest:apps/web');
  assert.deepEqual(web.args.slice(-1), ['src/app/page.tsx']);
});

test('Vitest receives each explicitly changed test path', () => {
  const files = [
    'packages/utils/src/first.test.ts',
    'packages/utils/src/second.test.ts',
  ];
  const plan = planChecks(changed(...files), context(files));
  const vitest = plan.steps.find((step) => step.id === 'vitest:packages/utils');
  assert.deepEqual(vitest.explicitVitestTests, [
    'src/first.test.ts',
    'src/second.test.ts',
  ]);
});

test('bun:test suites run with bun test from their workspace, never Vitest or node --test', () => {
  const source = {
    'apps/meet-realtime/src/channel-room-do.test.ts':
      "import { test } from 'bun:test';\nimport assert from 'node:assert/strict';",
    'apps/meet-realtime/src/worker.test.ts':
      "import { test } from 'node:test';",
    'apps/meet-realtime/src/token.test.ts': "import { it } from 'vitest';",
    [MEET_CI_TEST]: "import { test } from 'node:test';",
  };
  const plan = planChecks(
    changed(
      'apps/meet-realtime/src/channel-room-do.ts',
      'apps/meet-realtime/src/worker.ts',
      'apps/meet-realtime/src/token.ts',
      MEET_CI_TEST
    ),
    context(Object.keys(source), {
      readSource: (file) => source[file] ?? '',
      workspaces: [{ workspace: 'apps/meet-realtime', testScript: '' }],
    })
  );
  const durable = plan.steps.find(
    (step) => step.id === 'meet-durable-room-tests'
  );
  assert.deepEqual(durable.args, ['test', path.resolve(ROOT, MEET_CI_TEST)]);
  const bun = plan.steps.find(
    (step) => step.id === 'bun-test:apps/meet-realtime'
  );
  assert.equal(bun.command, 'bun');
  assert.equal(bun.cwd, 'apps/meet-realtime');
  assert.deepEqual(bun.args, ['test', 'src/channel-room-do.test.ts']);
  assert.equal(bun.heavy, true);
  const node = plan.steps.find((step) => step.id === 'script-tests');
  assert.deepEqual(
    node.args.filter((arg) => arg.endsWith('.test.ts')),
    ['apps/meet-realtime/src/worker.test.ts']
  );
  const vitest = plan.steps.find(
    (step) => step.id === 'vitest:apps/meet-realtime'
  );
  assert.deepEqual(vitest.args, [
    'x',
    'vitest',
    'related',
    '--maxWorkers=2',
    'src/token.ts',
  ]);
  // A workspace without a Vitest config still runs its Bun suites.
  const bare = planChecks(
    changed('apps/no-vitest/src/room.ts'),
    context(['apps/no-vitest/src/room.test.ts'], {
      readSource: () => "import { test } from 'bun:test';",
      workspaces: [{ workspace: 'apps/no-vitest', testScript: '' }],
    })
  );
  assert.ok(ids(bare).includes('bun-test:apps/no-vitest'));
  assert.equal(ids(bare).includes('vitest:apps/no-vitest'), false);
});

test('falls back to pinned npx Oxc when the local version differs', () => {
  const plan = planChecks(
    changed('scripts/x.js'),
    context([], { oxfmtBinary: null })
  );
  const oxc = plan.steps.find((step) => step.id === 'oxfmt');
  assert.equal(oxc.command, 'npx');
  assert.deepEqual(oxc.args.slice(0, 2), ['--yes', 'oxfmt@0.74.0']);
});

test('deleted and paused-runtime files never reach file-level tools', () => {
  const plan = planChecks(
    [
      { status: 'D', file: 'packages/ui/src/old.tsx' },
      { status: 'M', file: 'apps/tanstack-web/src/router.ts' },
    ],
    context()
  );
  assert.equal(ids(plan).includes('oxfmt'), false);
  assert.equal(ids(plan).includes('type-check:apps/tanstack-web'), false);
  // A deletion can still break importers in its workspace.
  assert.ok(ids(plan).includes('type-check:packages/ui'));
});

test('a removed workspace is not type-checked', () => {
  const plan = planChecks(
    [
      { status: 'D', file: 'packages/gone/package.json' },
      { status: 'D', file: 'packages/gone/src/index.ts' },
      { status: 'M', file: 'apps/web/package.json' },
    ],
    context()
  );
  assert.equal(ids(plan).includes('type-check:packages/gone'), false);
  assert.ok(ids(plan).includes('type-check:apps/web'));
});

test('mobile changes run gen-l10n first, dart format and flutter analyze', () => {
  const plan = planChecks(
    changed(
      'apps/mobile/lib/l10n/arb/app_en.arb',
      'apps/mobile/lib/features/a.dart',
      'apps/mobile/lib/features/a.g.dart',
      'apps/mobile/lib/l10n/gen/app_localizations.dart'
    ),
    context(['apps/mobile/.dart_tool/package_config.json'])
  );
  const mobile = plan.steps.filter((step) => step.cwd === 'apps/mobile');
  assert.deepEqual(
    mobile.map((step) => step.id),
    ['flutter-gen-l10n', 'dart-format', 'flutter-analyze']
  );
  assert.deepEqual(mobile[1].args.slice(-1), ['lib/features/a.dart']);
  assert.deepEqual(mobile[2].args, ['analyze', 'lib', 'test']);
  assert.equal(ids(plan).includes('oxfmt'), false);
  assert.ok(ids(plan).includes('mobile-api-mappings'));
  assert.ok(ids(plan).includes('mobile-shadcn-ratchet'));
});

test('unresolved mobile packages are fetched before dart format runs', () => {
  const plan = planChecks(
    changed('apps/mobile/lib/features/a.dart'),
    context()
  );
  const mobile = plan.steps.filter((step) => step.cwd === 'apps/mobile');
  assert.deepEqual(
    mobile.map((step) => step.id),
    ['flutter-pub-get', 'dart-format', 'flutter-analyze']
  );
  assert.deepEqual(mobile[0].args, ['pub', 'get']);
});

test('web Lucide version changes run the mobile icon sync check', () => {
  for (const file of [
    'bun.lock',
    'apps/mobile/lib/core/ui/icons/generated/lucide_manifest.json',
    'scripts/mobile-lucide/generate.mjs',
  ]) {
    assert.ok(
      ids(planChecks(changed(file), context())).includes('mobile-lucide-sync'),
      file
    );
  }
});

test('path-gated guards cover i18n, migrations, docs and API routes', () => {
  const plan = planChecks(
    changed(
      'apps/web/messages/en.json',
      'apps/database/supabase/migrations/20261023000000_x.sql',
      'apps/docs/build/x.mdx',
      'apps/web/src/app/api/v1/x/route.ts'
    ),
    context()
  );
  for (const id of [
    'i18n-sort',
    'i18n-key-parity',
    'migration-timestamps',
    'public-schema',
    'docs-audit',
    'api-route-wrappers',
    'mobile-api-mappings',
  ]) {
    assert.ok(ids(plan).includes(id), `missing ${id}`);
  }
});

test('guidance scans affected paths against the requested source', () => {
  const paths = [
    { status: 'M', file: '.claude/skills/agent-browser' },
    { status: 'M', file: 'apps/contacts/CLAUDE.md' },
    { status: 'A', file: 'apps/contacts/src/AGENTS.md' },
    { status: 'D', file: 'scripts/ci/old-guard.js' },
  ];
  for (const change of paths) {
    const plan = planChecks([change], {
      ...context(),
      committedRefs: ['a'.repeat(40)],
      guidanceAffected: (paths) => paths.length > 0,
    });
    const step = plan.steps.find((item) => item.id === 'agent-guidance-paths');
    assert.deepEqual(
      step?.args,
      ['scripts/check-agent-guidance-paths.js', '--commit', 'a'.repeat(40)],
      change.file
    );
  }
  const plan = planChecks(paths, context());
  assert.deepEqual(
    plan.steps.find((item) => item.id === 'agent-guidance-paths')?.args,
    ['scripts/check-agent-guidance-paths.js']
  );
});

test('docs changes check large deletions in the pushed commits', () => {
  const docs = planChecks(
    [{ status: 'D', file: 'apps/docs/build/old.mdx' }],
    context()
  );
  const step = docs.steps.find((entry) => entry.id === 'docs-deletions');
  assert.deepEqual(step.args, [
    'scripts/check-docs-deletions.js',
    '--base',
    'abc123',
  ]);
  assert.ok(
    !ids(planChecks(changed('apps/web/src/x.ts'), context())).includes(
      'docs-deletions'
    )
  );
  assert.ok(
    !ids(
      planChecks(changed('apps/docs/build/x.mdx'), context([], { base: null }))
    ).includes('docs-deletions')
  );
});

test('workflow edits run workflow policy tests with changed script tests', () => {
  const plan = planChecks(
    changed('.github/workflows/type-check.yaml', 'scripts/oxc.js'),
    context([
      'scripts/oxc.test.js',
      'scripts/ci/protected-workflow-concurrency.test.js',
      'scripts/ci/bun-workflow-pins.test.js',
      'scripts/ci/check-workflow-config.test.js',
      'scripts/ci/pr-label-gate.test.js',
    ])
  );
  const step = plan.steps.find((entry) => entry.id === 'script-tests');
  assert.deepEqual(step.args.slice(2), [
    'scripts/oxc.test.js',
    'scripts/ci/protected-workflow-concurrency.test.js',
    'scripts/ci/bun-workflow-pins.test.js',
    'scripts/ci/check-workflow-config.test.js',
    'scripts/ci/pr-label-gate.test.js',
  ]);
  const formatter = plan.steps.find((entry) => entry.id === 'oxfmt');
  assert.ok(formatter.args.includes('scripts/oxc.js'));
  assert.ok(!formatter.args.includes('.github/workflows/type-check.yaml'));
});

test('workflow edits also run every repository-wide workflow scanner', () => {
  const scanners = [
    'scripts/ci/production-secret-scope.test.js',
    'scripts/ci/workflow-permissions.test.js',
  ];
  const plan = planChecks(
    changed('.github/workflows/supabase-backup-export.yaml'),
    context(scanners, { workflowScanningTests: () => scanners })
  );
  const step = plan.steps.find((entry) => entry.id === 'script-tests');
  for (const scanner of scanners) assert.ok(step.args.includes(scanner));

  const untouched = planChecks(
    changed('scripts/oxc.js'),
    context(['scripts/oxc.test.js', ...scanners], {
      workflowScanningTests: () => scanners,
    })
  );
  const scriptTests = untouched.steps.find(
    (entry) => entry.id === 'script-tests'
  );
  for (const scanner of scanners) {
    assert.ok(!scriptTests.args.includes(scanner));
  }
});

test('ignored formats do not claim formatter execution or omit workflow guards', () => {
  const files = [
    '.github/workflows/type-check.yaml',
    '.github/actions/example/action.yml',
    'README.md',
    'docs/example.mdx',
    'example.html',
  ];
  const config = JSON.parse(
    fs.readFileSync(path.join(ROOT, '.oxfmtrc.json'), 'utf8')
  );
  for (const file of files) {
    assert.ok(config.ignorePatterns.includes(`**/*${path.extname(file)}`));
  }
  const policyTests = [
    'scripts/ci/protected-workflow-concurrency.test.js',
    'scripts/ci/bun-workflow-pins.test.js',
    'scripts/ci/check-workflow-config.test.js',
  ];
  const plan = planChecks(changed(...files), context(policyTests));
  assert.equal(ids(plan).includes('oxfmt'), false);
  assert.ok(
    plan.skipped.some(
      ([id, reason]) => id === 'oxfmt' && reason.includes('.oxfmtrc.json')
    )
  );
  const tests = plan.steps.find((entry) => entry.id === 'script-tests');
  for (const file of policyTests) assert.ok(tests.args.includes(file));
  assert.ok(
    ids(plan).includes('staging-hosts') ||
      plan.steps.some((step) => step.id === 'staging-hosts')
  );
});

test('siblingTests finds colocated and __tests__ files', () => {
  const exists = (file) =>
    [
      'packages/ui/src/a.test.tsx',
      'packages/ui/src/__tests__/a.test.ts',
    ].includes(file);
  assert.deepEqual(siblingTests('packages/ui/src/a.tsx', exists), [
    'packages/ui/src/__tests__/a.test.ts',
    'packages/ui/src/a.test.tsx',
  ]);
  assert.deepEqual(siblingTests('packages/ui/src/a.test.tsx', exists), [
    'packages/ui/src/a.test.tsx',
  ]);
  assert.deepEqual(siblingTests('packages/ui/src/a.css', exists), []);
});

test('nodeScriptTests maps scripts to sibling node tests only', () => {
  const exists = (file) =>
    ['scripts/a.test.js', 'scripts/ci/b.test.mjs'].includes(file);
  assert.deepEqual(
    nodeScriptTests(
      ['scripts/a.js', 'scripts/ci/b.mjs', 'packages/x/src/a.ts'],
      exists
    ),
    ['scripts/a.test.js', 'scripts/ci/b.test.mjs']
  );
});

test('workspaceOf recognises apps and packages', () => {
  assert.equal(workspaceOf('apps/web/src/a.ts'), 'apps/web');
  assert.equal(workspaceOf('packages/ui/package.json'), 'packages/ui');
  assert.equal(workspaceOf('scripts/a.js'), null);
});

test('REV-6467-2: shared changes type-check transitive reverse dependents', () => {
  const workspaces = [
    { workspace: 'packages/types', name: '@tuturuuu/types', dependencies: [] },
    {
      workspace: 'packages/utils',
      name: '@tuturuuu/utils',
      dependencies: ['@tuturuuu/types'],
    },
    {
      workspace: 'apps/web',
      name: '@tuturuuu/web',
      dependencies: ['@tuturuuu/utils'],
    },
    {
      workspace: 'apps/unrelated',
      name: '@tuturuuu/unrelated',
      dependencies: [],
    },
  ];
  const plan = planChecks(
    changed('packages/types/src/task.ts'),
    context([], { workspaces })
  );
  assert.deepEqual(
    ids(plan).filter((id) => id.startsWith('type-check:')),
    [
      'type-check:apps/web',
      'type-check:packages/types',
      'type-check:packages/utils',
    ]
  );
});

test('a turbo dry scope replaces reverse-dependent expansion', () => {
  const workspaces = [
    { workspace: 'packages/types', name: '@tuturuuu/types', dependencies: [] },
    {
      workspace: 'packages/utils',
      name: '@tuturuuu/utils',
      dependencies: ['@tuturuuu/types'],
    },
    {
      workspace: 'apps/web',
      name: '@tuturuuu/web',
      dependencies: ['@tuturuuu/utils'],
    },
  ];
  const plan = planChecks(
    changed('packages/types/src/task.ts'),
    context([], {
      workspaces,
      affectedWorkspaces: ['packages/types', 'apps/web'],
    })
  );
  assert.deepEqual(
    ids(plan).filter((id) => id.startsWith('type-check:')),
    ['type-check:apps/web', 'type-check:packages/types']
  );
});

test('REV-6467-2: root/shared configuration explicitly requires CI coverage', () => {
  for (const file of [
    'tsconfig.json',
    'turbo.json',
    'package.json',
    'bun.lock',
    'bunfig.toml',
    '.npmrc',
    'vitest.config.ts',
    '.oxlintrc.json',
    '.oxfmtrc.json',
    'packages/typescript-config/base.json',
  ]) {
    const plan = planChecks(changed(file), context());
    assert.ok(
      plan.skipped.some(
        ([id, reason]) =>
          id === 'shared-config' &&
          reason.includes('not covered; CI only') &&
          reason.includes(file)
      ),
      file
    );
  }
});

test('REV-6467-4: option-like repository/workspace-relative paths cannot reach file tools', () => {
  for (const file of ['-a.ts', './-a.ts', 'packages/utils/-a.test.ts']) {
    assert.throws(() => planChecks(changed(file), context()), /[Oo]ption-like/);
  }
});

test('REV-6467-6: Git app dash route directories remain valid tool arguments', () => {
  const file = 'apps/git/src/app/[locale]/-/[wsId]/page.tsx';
  const plan = planChecks(changed(file), context([file]));
  assert.ok(plan.steps.some((step) => step.id === 'type-check:apps/git'));
  assert.ok(plan.steps.find((step) => step.id === 'oxfmt').args.includes(file));
});

test('staging host isolation always runs', () => {
  const plan = planChecks(changed('README.md'), context());
  assert.deepEqual(
    plan.steps.find((step) => step.id === 'staging-hosts').args,
    ['scripts/check-staging-hosts.js']
  );
});

test('emitted Worker acceptance remains with its owning build', () => {
  const plan = planChecks(
    changed('apps/apps/cloudflare/native-built-worker.test.mjs'),
    context()
  );
  assert.ok(plan.skipped.some(([id]) => id === 'emitted-worker-tests'));
  assert.ok(!plan.steps.find((step) => step.id === 'script-tests'));
});
