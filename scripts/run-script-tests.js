#!/usr/bin/env node

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { availableParallelism } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { splitByHostTools } = require('./host-tools.js');
const { isPausedImplementationTest } = require('./paused-runtimes.js');

// Includes the production Worker origin contract in scripts/ci.
const DEFAULT_ROOTS = ['scripts'];
// These files assert real subprocess deadlines. Isolate them from concurrent
// fixture setup so that contention cannot consume the process-start budget.
const TIMING_SENSITIVE_TESTS = new Set([
  'scripts/auth-ops/fleet-qa-main.test.mjs',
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
// Every test that ran passed, but this host could not run all of them.
const INCOMPLETE_EXIT = 3;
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
      // These tests require the staged layout assembled by the Canary builder.
      if (
        toRepoPath(options.repoRoot, entryPath) ===
        'scripts/desktop-canary/template'
      )
        continue;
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

// Approximate hosted seconds for the long tail in Test run 49057616294.
// These are scheduling hints only. Discovery owns membership, including new files.
const HOSTED_SECONDS = new Map([
  ['scripts/ci/production-publication-policy.test.js', 57],
  ['scripts/ci/cf-worker-settings-cli.test.mjs', 23],
  ['scripts/ci/normalize-release-notes.test.js', 11],
  ['scripts/ci/sql-grant-guard.test.js', 48],
  ['scripts/ci/wave1-native-history-baseline.test.mjs', 45],
  ['scripts/ci/sql-grant-inherited-acl.test.js', 30],
  ['scripts/ci/tasks-release-fence.test.mjs', 34],
  ['scripts/ci/satellite-upload-gate.test.mjs', 27],
  ['scripts/ci/security-definer-acl.test.js', 19],
  ['scripts/check-staging-hosts.test.js', 18],
  ['scripts/ci/e2e-result-plan.test.js', 17],
]);

function planScriptShards(files) {
  const shards = Array.from({ length: 4 }, () => ({ files: [], load: 0 }));
  // A serial second occupies the whole runner. Start the longest parallel
  // files first so a late 45-second test cannot strand three idle workers.
  const cost = (file) =>
    (HOSTED_SECONDS.get(file) ?? 1) *
    (TIMING_SENSITIVE_TESTS.has(file) ? 4 : 1);
  // Use code-unit order for equal weights across different runner locales.
  const ranked = [...files].sort().sort((a, b) => cost(b) - cost(a));
  for (const file of ranked) {
    const target = shards.reduce((a, b) => (a.load <= b.load ? a : b));
    target.files.push(file);
    target.load += cost(file);
  }
  return shards.map((shard) => shard.files);
}

function scriptTestConcurrency(env = process.env) {
  const raw = (env.SCRIPT_TEST_CONCURRENCY ?? '').trim();
  if (/^(?:[1-9]|1[0-6])$/.test(raw)) return Number(raw);
  return Math.max(1, Math.min(8, availableParallelism()));
}

function runScriptTests({
  repoRoot = path.resolve(__dirname, '..'),
  listOnly = false,
  spawnImpl = spawnSync,
  shard,
  outputPath,
  hasRuby,
  ...discoveryOptions
} = {}) {
  const all = discoverScriptTests({ repoRoot, ...discoveryOptions });
  const plan = shard === undefined ? undefined : planScriptShards(all);
  const files = plan ? plan[shard] : all;
  if (!files?.length) throw new Error('Invalid or empty script-test shard');
  console.log(`Discovered ${files.length} script test files.`);

  if (listOnly) {
    for (const file of files) console.log(file);
    return 0;
  }

  const { runnable, notice } = splitByHostTools(files, {
    root: repoRoot,
    available: hasRuby,
  });
  if (notice) console.log(`NOT RUN: ${notice}`);

  const timingSensitive = runnable.filter((file) =>
    TIMING_SENSITIVE_TESTS.has(file)
  );
  const parallel = runnable.filter((file) => !TIMING_SENSITIVE_TESTS.has(file));
  const groups = [
    { files: timingSensitive, concurrency: 1 },
    {
      files: parallel,
      concurrency: scriptTestConcurrency(),
    },
  ];
  // Workflow fixtures can emit outputs of their own. Only this runner writes
  // the shard receipt into the enclosing step's output file.
  const env = { ...process.env };
  delete env.GITHUB_OUTPUT;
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
      { cwd: repoRoot, env, stdio: 'inherit' }
    );
    if (result.error) throw result.error;
    if (exitCode === 0) exitCode = result.status ?? 1;
  }
  if (notice && exitCode === 0) {
    console.log(`INCOMPLETE, not a pass: ${notice}`);
    return INCOMPLETE_EXIT;
  }
  if (plan && exitCode === 0 && outputPath) {
    const digest = createHash('sha256')
      .update(JSON.stringify(plan))
      .digest('hex');
    fs.appendFileSync(outputPath, `shard${shard}=${shard}-${digest}\n`);
  }
  return exitCode;
}

function main(argv = process.argv.slice(2)) {
  const args = argv.filter((argument) => argument !== '--list');
  if (args.length > 1 || (args.length && !/^--shard=[0-3]$/u.test(args[0]))) {
    throw new Error(`Unknown argument: ${args.join(' ')}`);
  }
  return runScriptTests({
    listOnly: argv.includes('--list'),
    shard: args.length ? Number(args[0].at(-1)) : undefined,
    outputPath: process.env.GITHUB_OUTPUT,
  });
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
  TIMING_SENSITIVE_TESTS,
  discoverScriptTests,
  isScriptTest,
  main,
  planScriptShards,
  runScriptTests,
  scriptTestConcurrency,
};
