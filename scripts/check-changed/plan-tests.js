const path = require('node:path');
const {
  selectedContractTests,
  selectedVitestContracts,
  vitestStep,
} = require('./ci-contracts.js');
const { workspaceReferenceTests } = require('./app-references.js');
const { findManifestTests } = require('./pinning-tests.js');
const { nodeStep } = require('./plan-guards.js');
const { isPausedPath, workspaceOf, MOBILE_PREFIX } = require('./plan-paths.js');
const { isPausedTanstackToolingTest } = require('../paused-runtimes.js');
const {
  BUILD_COMMAND: MEET_BUILD_COMMAND,
  REQUIRED_DIST_FILES: MEET_DIST_FILES,
  WORKFLOW: MEET_WORKFLOW,
} = require('./meet-durable-room.js');

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const NODE_TEST_FILE = /\.test\.(?:c?js|mjs)$/;
const WORKFLOW_POLICY_TESTS = [
  'scripts/ci/protected-workflow-concurrency.test.js',
  'scripts/ci/bun-workflow-pins.test.js',
  'scripts/ci/check-workflow-config.test.js',
  'scripts/ci/pr-label-gate.test.js',
];
const MIGRATION_GUARD_TEST =
  /^scripts\/ci\/production-migration-sql-[^/]+\.test\.mjs$/;
// A change to a pinned staging or Cloudflare Web producer needs its marker
// contract tests even when no test file changes.
const MIGRATION_CONTRACT_TESTS = [
  'scripts/ci/staging-contract-allowlist.test.js',
  'scripts/ci/production-migration-target.test.js',
  'scripts/ci/staging-descendant-marker.test.js',
  'scripts/ci/verify-cloudflare-web-production.test.mjs',
  'scripts/ci/verify-github-deployment-marker-producer.test.mjs',
];
const PINNED_CONTRACT_FILES = new Set([
  '.github/workflows/supabase-production.yaml',
  '.github/workflows/supabase-staging.yaml',
  '.github/workflows/vercel-production.yaml',
  '.github/workflows/web-cloudflare-production.yaml',
  'scripts/ci/verify-cloudflare-web-production.mjs',
  'scripts/ci/fixtures/supabase-staging-legacy.yaml',
  'scripts/ci/record-deployment-marker.ts',
]);

// Colocated tests: `foo.ts` -> `foo.test.ts(x)`, `__tests__/foo.test.ts(x)`.
function siblingTests(file, exists) {
  if (TEST_FILE.test(file)) return exists(file) ? [file] : [];
  const extension = path.posix.extname(file);
  if (!/^\.[cm]?[jt]sx?$/.test(extension)) return [];
  const directory = path.posix.dirname(file);
  const base = path.posix.basename(file, extension);
  const candidates = [];
  for (const suffix of ['.test', '.spec']) {
    for (const ext of ['.ts', '.tsx', '.js', '.mjs']) {
      candidates.push(path.posix.join(directory, `${base}${suffix}${ext}`));
      candidates.push(
        path.posix.join(directory, '__tests__', `${base}${suffix}${ext}`)
      );
    }
  }
  return candidates.filter(exists);
}

// Vitest receives changed source via `vitest related`. Node and Bun test files
// stay on their own runners. A source file is included when it has a Vitest
// sibling, or when it has no sibling test yet.
function vitestRelatedInputs(files, relatedTests, runnerOf, exists) {
  const inputs = [];
  for (const file of files) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    if (TEST_FILE.test(file)) {
      const runner = relatedTests.get(file) ?? runnerOf(file);
      if (runner === 'vitest') inputs.push(file);
      continue;
    }
    const siblings = siblingTests(file, exists);
    if (!siblings.length) {
      inputs.push(file);
      continue;
    }
    const runners = siblings.map(
      (sibling) => relatedTests.get(sibling) ?? runnerOf(sibling)
    );
    if (runners.includes('vitest')) inputs.push(file);
  }
  return inputs;
}

function nodeScriptTests(files, exists) {
  const selected = new Set();
  for (const file of files) {
    if (NODE_TEST_FILE.test(file)) {
      if (/-built-worker\.test\.mjs$/.test(file)) continue;
      if (exists(file)) selected.add(file);
      continue;
    }
    if (!/^(scripts|\.github\/actions|plugins)\//.test(file)) continue;
    const extension = path.posix.extname(file);
    if (!['.js', '.mjs', '.cjs', '.ts'].includes(extension)) continue;
    const stem = file.slice(0, -extension.length);
    for (const candidate of [`${stem}.test.js`, `${stem}.test.mjs`]) {
      if (exists(candidate)) selected.add(candidate);
    }
  }
  // test:scripts drops the paused TanStack cutover tooling, so selecting it
  // here would run a suite no other gate runs.
  return [...selected]
    .filter((file) => !isPausedTanstackToolingTest(file))
    .sort();
}

function runtimeImports(source, filename) {
  const { parse } = require('@babel/parser');
  const ast = parse(source, {
    sourceType: 'unambiguous',
    sourceFilename: filename,
    plugins: ['typescript', 'jsx'],
    createImportExpressions: true,
    allowReturnOutsideFunction: true,
  });
  const imports = new Set();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    let specifier;
    if (
      node.type === 'ImportDeclaration' &&
      node.importKind !== 'type' &&
      (node.specifiers.length === 0 ||
        node.specifiers.some((entry) => entry.importKind !== 'type'))
    ) {
      specifier = node.source;
    } else if (
      (node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      node.exportKind !== 'type'
    ) {
      specifier = node.source;
    } else if (node.type === 'ImportExpression') {
      specifier = node.source;
    } else if (
      node.type === 'CallExpression' &&
      node.callee.type === 'Identifier' &&
      node.callee.name === 'require'
    ) {
      specifier = node.arguments[0];
    } else if (
      node.type === 'TSImportEqualsDeclaration' &&
      node.importKind !== 'type' &&
      node.moduleReference.type === 'TSExternalModuleReference'
    ) {
      specifier = node.moduleReference.expression;
    }
    if (specifier?.type === 'StringLiteral') imports.add(specifier.value);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child?.type) visit(child);
    }
  }
  visit(ast);
  return imports;
}

/**
 * Which runner owns a test file: 'playwright', 'vitest', 'node' (node --test) or 'bun'
 * (`bun test`, for Worker/Durable Object suites that CI runs with Bun and that
 * Node cannot load because of extensionless workspace imports).
 */
function testRunnerOf(file, context) {
  if (/-built-worker\.test\.mjs$/.test(file)) return 'ci';
  const workspace = workspaceOf(file);
  const script = context.workspaces?.find(
    (entry) => entry.workspace === workspace
  )?.testScript;
  const source = context.readSource?.(file) ?? '';
  const imports = runtimeImports(source, file);
  if (imports.has('@playwright/test')) return 'playwright';
  if (imports.has('vitest')) return 'vitest';
  if (imports.has('bun:test')) return 'bun';
  if (imports.has('node:test')) return 'node';
  if (!workspace) return NODE_TEST_FILE.test(file) ? 'node' : 'vitest';
  return /\bnode\s+--test(?:\s|$)/.test(script ?? '') ? 'node' : 'vitest';
}

function addRepositoryTests({
  changes,
  all,
  present,
  context,
  selected,
  steps,
  skipped,
}) {
  const { exists } = context;
  const any = (pattern) => all.some((file) => pattern.test(file));
  const workflowTouched = any(/^\.github\/(workflows|actions)\//);
  const meetDurableRoomTests = new Set(
    selected.has('meet-durable-room-tests')
      ? context.readMeetDurableRoomTests()
      : []
  );
  const runnerOf = (file) =>
    meetDurableRoomTests.has(file)
      ? 'meet-durable-room'
      : testRunnerOf(file, context);
  if (meetDurableRoomTests.size) {
    steps.push({
      id: 'meet-durable-room-tests',
      label: `Meet durable room lifecycle and recovery (${meetDurableRoomTests.size} files)`,
      command: 'bun',
      args: [
        'test',
        ...Array.from(meetDurableRoomTests, (file) =>
          path.resolve(context.root, file)
        ),
      ],
      temporaryCwd: true,
      requiredFiles: MEET_DIST_FILES,
      missingFilesHint: `build workspace deps first: ${MEET_BUILD_COMMAND}`,
      inputPaths: ['apps/meet-realtime', 'packages/realtime', 'packages/utils'],
      heavy: true,
    });
  }
  const relatedTests = new Map();
  for (const file of present) {
    if (!workspaceOf(file) || file.startsWith(MOBILE_PREFIX)) continue;
    for (const related of siblingTests(file, exists)) {
      relatedTests.set(related, runnerOf(related));
    }
  }
  const references = new Set(workspaceReferenceTests(changes, context));
  const readers = new Set([...findManifestTests(all, context), ...references]);
  for (const file of readers) {
    if (file.endsWith('.py')) {
      steps.push({
        id: `python:${file}`,
        label: `python3 ${file}`,
        command: 'python3',
        args: ['-B', file],
        inputPaths: [path.posix.dirname(file)],
        heavy: true,
      });
    } else if (!relatedTests.has(file)) {
      relatedTests.set(file, runnerOf(file));
    }
  }
  if ([...relatedTests.values()].includes('playwright')) {
    skipped.push([
      'playwright',
      'browser specs require separate E2E runtime verification',
    ]);
  }
  if (
    [...relatedTests.values()].includes('ci') ||
    present.some((file) => /-built-worker\.test\.mjs$/.test(file))
  )
    skipped.push([
      'emitted-worker-tests',
      'owning exact-commit CI build and emitted Worker acceptance required',
    ]);
  const scriptTests = nodeScriptTests(
    all.filter((file) => !isPausedPath(file)),
    exists
  ).filter((file) => !workspaceOf(file) || runnerOf(file) === 'node');
  const nodeTests = [
    ...new Set([
      ...scriptTests,
      ...selectedContractTests(changes),
      ...(context.pinningTests?.(all.filter((file) => !isPausedPath(file))) ??
        []),
      ...(selected.has('mobile-api-mappings')
        ? ['scripts/check-mobile-api-mappings.test.js']
        : []),
      ...(selected.has('meet-ai-containment')
        ? ['scripts/check-meet-ai-containment.test.js']
        : []),
      ...[...relatedTests]
        .filter(([, runner]) => runner === 'node')
        .map(([file]) => file),
      ...(workflowTouched
        ? [
            ...WORKFLOW_POLICY_TESTS,
            ...(context.workflowScanningTests?.() ?? []),
          ]
        : []),
      ...(all.some((file) => PINNED_CONTRACT_FILES.has(file))
        ? MIGRATION_CONTRACT_TESTS
        : []),
      ...(all.includes(MEET_WORKFLOW) ||
      all.includes('scripts/check-changed/meet-durable-room.js')
        ? ['scripts/ci/meet-room-lifecycle-workflow.test.js']
        : []),
    ]),
  ].filter(exists);
  // Each migration guard test process holds the Postgres parser (about 700 MB).
  // In one shared batch on a loaded gate host, other script tests' child
  // processes overran their timeouts, so the guard tests run as their own step.
  const guardTests = nodeTests.filter((file) =>
    MIGRATION_GUARD_TEST.test(file)
  );
  const otherTests = nodeTests.filter(
    (file) => !MIGRATION_GUARD_TEST.test(file)
  );
  if (otherTests.length) {
    steps.push(
      nodeStep(
        'script-tests',
        `node --test (${otherTests.length} files)`,
        ['--test', '--test-concurrency=2', ...otherTests],
        { heavy: true }
      )
    );
  }
  if (guardTests.length) {
    steps.push(
      nodeStep(
        'migration-guard-tests',
        `migration guard node --test (${guardTests.length} files)`,
        ['--test', '--test-concurrency=2', ...guardTests],
        { heavy: true }
      )
    );
  }
  const vitestContracts = selectedVitestContracts(all, context);
  const groups = new Map();
  for (const file of readers) {
    if (relatedTests.get(file) !== 'vitest') continue;
    const workspace = workspaceOf(file) ?? path.posix.dirname(file);
    let cwd = path.posix.dirname(file);
    while (cwd !== workspace && !context.hasVitest(cwd))
      cwd = path.posix.dirname(cwd);
    if (!context.hasVitest(cwd) && !references.has(file)) continue;
    const relative = path.posix.relative(cwd, file);
    if (
      vitestContracts.some(
        (step) =>
          step.cwd === cwd && step.explicitVitestTests?.includes(relative)
      )
    )
      continue;
    if (!groups.has(cwd)) groups.set(cwd, []);
    groups.get(cwd).push(relative);
  }
  for (const [cwd, tests] of groups) {
    const isReference = (file) => references.has(path.posix.join(cwd, file));
    const kind = tests.some(isReference) ? 'workspace' : 'manifest';
    vitestContracts.push(
      vitestStep({
        id: `vitest:${kind}:${cwd}`,
        label: `${kind} readers ${cwd} (${tests.length} files)`,
        cwd,
        tests,
      })
    );
  }
  steps.push(...vitestContracts);
  return { relatedTests, runnerOf, vitestContracts };
}

function addWorkspaceTests({
  present,
  context,
  steps,
  relatedTests,
  runnerOf,
  vitestContracts,
}) {
  const { exists } = context;
  const byWorkspace = new Map();
  for (const file of present) {
    const workspace = workspaceOf(file);
    if (!workspace || workspace === 'apps/mobile') continue;
    if (!byWorkspace.has(workspace)) byWorkspace.set(workspace, []);
    byWorkspace.get(workspace).push(file);
  }

  const bunDirectory = (file) => workspaceOf(file) ?? path.posix.dirname(file);
  for (const [file, runner] of relatedTests) {
    if (runner !== 'bun') continue;
    const workspace = bunDirectory(file);
    if (!byWorkspace.has(workspace)) byWorkspace.set(workspace, []);
  }
  for (const [workspace, files] of byWorkspace) {
    const bunTests = [...relatedTests]
      .filter(
        ([file, runner]) => runner === 'bun' && bunDirectory(file) === workspace
      )
      .map(([file]) => file);
    if (bunTests.length) {
      // `bun test` from the repository root would run the root `test` script.
      steps.push({
        id: `bun-test:${workspace}`,
        label: `bun test ${workspace} (${bunTests.length} related files)`,
        command: 'bun',
        args: [
          'test',
          ...bunTests.map((file) => path.posix.relative(workspace, file)),
        ],
        cwd: workspace,
        heavy: true,
      });
    }
    if (!context.hasVitest(workspace)) continue;
    const covered = vitestContracts
      .filter(
        (step) =>
          step.cwd === workspace || step.cwd?.startsWith(`${workspace}/`)
      )
      .flatMap((step) =>
        (step.explicitVitestTests ?? []).map((file) =>
          path.posix.relative(workspace, path.posix.join(step.cwd, file))
        )
      );
    const inputs = vitestRelatedInputs(files, relatedTests, runnerOf, exists)
      .map((file) => path.posix.relative(workspace, file))
      .filter((file) => !covered.includes(file));
    if (!inputs.length) continue;
    steps.push({
      id: `vitest:${workspace}`,
      explicitVitestTests: inputs.filter((file) => TEST_FILE.test(file)),
      label: `vitest related ${workspace} (${inputs.length} changed files)`,
      command: 'bun',
      args: [
        'x',
        'vitest',
        'related',
        '--maxWorkers=2',
        ...covered.flatMap((file) => ['--exclude', file]),
        ...inputs,
      ],
      cwd: workspace,
      heavy: true,
    });
  }
}

module.exports = {
  addRepositoryTests,
  addWorkspaceTests,
  nodeScriptTests,
  siblingTests,
  PINNED_CONTRACT_FILES,
  MIGRATION_CONTRACT_TESTS,
  WORKFLOW_POLICY_TESTS,
};
