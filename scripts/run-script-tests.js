#!/usr/bin/env node

const fs = require('node:fs');
const { availableParallelism } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isPausedImplementationTest } = require('./paused-runtimes.js');

// Includes the production Worker origin contract in scripts/ci.
const DEFAULT_ROOTS = ['scripts'];
// These files assert real subprocess deadlines. Isolate them from concurrent
// fixture setup so that contention cannot consume the process-start budget.
const TIMING_SENSITIVE_TESTS = new Set([
  'scripts/check-cli-options.test.js',
  'scripts/ci/cf-worker-settings-cli.test.mjs',
  'scripts/ci/mail-node-imports.test.mjs',
  'scripts/ci/meet-build-metadata.test.js',
  'scripts/desktop-deployment/vault-hydrator.test.mjs',
  'scripts/e2e-owned-process-group.test.js',
  'scripts/ci/normalize-release-notes.test.js',
  'scripts/ci/production-publication-policy.test.js',
  'scripts/ci/sdk-dev-pack-process.test.js',
  'scripts/sdk-rollout-descriptor.test.js',
  'scripts/sdk-rollout-race.test.js',
  'scripts/worktree-footprint.test.js',
]);
const DEFAULT_SUPPLEMENTAL_PATHS = [
  '.github/actions/setup-turbo-fallback-cache/action.test.js',
  '.github/actions/run-with-turbo-remote-cache/action.test.js',
  'apps/database/scripts/atomic-file.test.mjs',
  'apps/database/scripts/confirm-reset.test.mjs',
  'apps/database/scripts/email-blacklist-appeals.test.mjs',
  'apps/database/scripts/email-blacklist-appeals-cooldown.test.mjs',
  'apps/database/scripts/email-blacklist-appeals-flag.test.mjs',
  'apps/database/scripts/email-blacklist-appeals-feedback.test.mjs',
  'apps/database/scripts/email-blacklist-appeals-guards.test.mjs',
  'apps/database/scripts/email-blacklist-appeals-review.test.mjs',
  'apps/database/scripts/declarative-schema-readiness.test.js',
  'apps/database/scripts/delete-storage-buckets.test.js',
  'apps/database/scripts/hosted-write-fence.test.mjs',
  'apps/database/scripts/new-migration.test.js',
  'apps/database/scripts/policy-notice-ledger.test.mjs',
  'apps/database/scripts/rls-perf-initplan-migration.test.js',
  'apps/database/scripts/seed-sql.test.js',
  'apps/database/scripts/ses-delivery-notifications.test.mjs',
  'apps/database/scripts/storage-bucket-inserts.test.js',
  'apps/database/scripts/supabase-wrapper-contract.test.mjs',
  'apps/database/scripts/verify-declarative-parity-psql.test.mjs',
  'apps/database/scripts/verify-declarative-parity.test.mjs',
  'apps/database/scripts/worlds-labs-simulation.test.mjs',
  'apps/hive/maintenance/prepare-tunnel.test.mjs',
  'apps/hive/maintenance/worker.test.mjs',
  'apps/admin/cloudflare/server-artifact.test.mjs',
  'plugins/tuturuuu/skills/tuturuuu-pr-merge-sync/scripts/watchers.test.mjs',
];

// These trees contain dependencies, generated output, fixtures, or test output.
// They are not repository-owned Node test roots.
const DEFAULT_EXCLUDED_DIRECTORIES = new Set([
  '__fixtures__',
  'coverage',
  'dist',
  'fixtures',
  'generated',
  'node_modules',
]);

function toRepoPath(repoRoot, filePath) {
  return path.relative(repoRoot, filePath).split(path.sep).join('/');
}

function isScriptTest(filePath) {
  return filePath.endsWith('.test.js') || filePath.endsWith('.test.mjs');
}

function walkDirectory(directory, options, selected) {
  const entries = options.fsImpl.readdirSync(directory, {
    withFileTypes: true,
  });

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!options.excludedDirectories.has(entry.name)) {
        walkDirectory(entryPath, options, selected);
      }
      continue;
    }

    if (entry.isFile() && isScriptTest(entry.name)) {
      selected.add(toRepoPath(options.repoRoot, entryPath));
    }
  }
}

function addConfiguredPath(configuredPath, options, selected) {
  const absolutePath = path.resolve(options.repoRoot, configuredPath);
  if (!options.fsImpl.existsSync(absolutePath)) {
    throw new Error(
      `Configured script-test root is missing: ${configuredPath}`
    );
  }

  const stat = options.fsImpl.statSync(absolutePath);
  if (stat.isDirectory()) {
    walkDirectory(absolutePath, options, selected);
    return;
  }

  if (!stat.isFile() || !isScriptTest(absolutePath)) {
    throw new Error(
      `Configured script-test path is not a test: ${configuredPath}`
    );
  }
  selected.add(toRepoPath(options.repoRoot, absolutePath));
}

function discoverScriptTests({
  repoRoot = path.resolve(__dirname, '..'),
  roots = DEFAULT_ROOTS,
  supplementalPaths = DEFAULT_SUPPLEMENTAL_PATHS,
  excludedDirectories = DEFAULT_EXCLUDED_DIRECTORIES,
  fsImpl = fs,
} = {}) {
  const options = {
    excludedDirectories: new Set(excludedDirectories),
    fsImpl,
    repoRoot,
  };
  const selected = new Set();

  for (const root of roots) {
    addConfiguredPath(root, options, selected);
  }
  for (const supplementalPath of supplementalPaths) {
    addConfiguredPath(supplementalPath, options, selected);
  }

  const files = [...selected]
    .filter((file) => !isPausedImplementationTest(file))
    .sort((left, right) => left.localeCompare(right));
  if (files.length === 0) {
    throw new Error(
      `Script-test discovery returned zero files for roots: ${roots.join(', ')}`
    );
  }
  return files;
}

function runScriptTests({
  repoRoot = path.resolve(__dirname, '..'),
  listOnly = false,
  spawnImpl = spawnSync,
  ...discoveryOptions
} = {}) {
  const files = discoverScriptTests({ repoRoot, ...discoveryOptions });
  console.log(`Discovered ${files.length} script test files.`);

  if (listOnly) {
    for (const file of files) console.log(file);
    return 0;
  }

  const timingSensitive = files.filter((file) =>
    TIMING_SENSITIVE_TESTS.has(file)
  );
  const parallel = files.filter((file) => !TIMING_SENSITIVE_TESTS.has(file));
  const groups = [
    { files: timingSensitive, concurrency: 1 },
    {
      files: parallel,
      concurrency: Math.max(1, Math.min(4, availableParallelism())),
    },
  ];
  let exitCode = 0;
  for (const group of groups) {
    if (!group.files.length) continue;
    const result = spawnImpl(
      process.execPath,
      [
        '--experimental-strip-types',
        '--test',
        `--test-concurrency=${group.concurrency}`,
        ...group.files,
      ],
      { cwd: repoRoot, stdio: 'inherit' }
    );
    if (result.error) throw result.error;
    if (exitCode === 0) exitCode = result.status ?? 1;
  }
  return exitCode;
}

function main(argv = process.argv.slice(2)) {
  const unknownArguments = argv.filter((argument) => argument !== '--list');
  if (unknownArguments.length > 0) {
    throw new Error(`Unknown argument: ${unknownArguments[0]}`);
  }
  return runScriptTests({ listOnly: argv.includes('--list') });
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

module.exports = {
  DEFAULT_EXCLUDED_DIRECTORIES,
  DEFAULT_ROOTS,
  DEFAULT_SUPPLEMENTAL_PATHS,
  discoverScriptTests,
  isScriptTest,
  main,
  runScriptTests,
};
