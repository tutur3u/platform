// A job that holds a deploy or production secret, an environment or
// `id-token: write` restores no cache. Build jobs on main save the shared
// Actions caches and the Turbo remote cache, and build-time code from any
// package runs in them, so whatever such a job restores could run with the
// job's credentials.
const assert = require('node:assert/strict');
const test = require('node:test');

const { readAllWorkflows } = require('./workflow-yaml-test-helper.js');

// Not deploy or production credentials: the build caches' own credentials,
// and the proxy and coverage keys that main test and package build jobs hand
// to the code they build and test, which can read them without any cache.
const CACHE_CREDENTIAL =
  /^(?:GITHUB_TOKEN|TURBO_[A-Z0-9_]+|PROXY_API_KEY|NEXT_PUBLIC_PROXY_API_KEY|CODECOV_TOKEN)$/iu;

const isFalse = (value) => String(value) === 'false';
const unset = (value) => value === undefined || value === '' || isFalse(value);

// The only actions a job holding credentials may use, each with the inputs
// that keep it from restoring a cache. Anything else fails until reviewed.
const ALLOWED = {
  'actions/checkout': () => undefined,
  'actions/download-artifact': () => undefined,
  'actions/upload-artifact': () => undefined,
  'actions/github-script': () => undefined,
  'actions/create-github-app-token': () => undefined,
  'actions/attest-build-provenance': () => undefined,
  'actions/cache/save': () => undefined,
  'codecov/codecov-action': () => undefined,
  'googleapis/release-please-action': () => undefined,
  'dtolnay/rust-toolchain': () => undefined,
  'actions/setup-node': (inputs) =>
    unset(inputs.cache) && unset(inputs['package-manager-cache'])
      ? undefined
      : 'setup-node cache',
  'actions/setup-java': (inputs) =>
    unset(inputs.cache) ? undefined : 'setup-java cache',
  'actions/setup-python': (inputs) =>
    unset(inputs.cache) ? undefined : 'setup-python cache',
  'astral-sh/setup-uv': (inputs) =>
    isFalse(inputs['enable-cache']) ? undefined : 'setup-uv cache',
  './.github/actions/deploy-coordinator': () => undefined,
  './.github/actions/recheck-beta-release': () => undefined,
  './.github/actions/select-xcode-ios-sdk': () => undefined,
  './.github/actions/setup-supabase-cli-with-retry': () => undefined,
  './.github/actions/install-native-runtime-prerequisites': () => undefined,
  './.github/actions/setup-bun-with-retry': (inputs) => {
    if (!isFalse(inputs['cache-enabled'])) return 'Bun cache-enabled';
    if (inputs['turbo-cache-family']) return 'Bun turbo-cache-family';
    if (!unset(inputs['node-package-manager-cache']))
      return 'Bun node-package-manager-cache';
    return undefined;
  },
  './.github/actions/setup-flutter-with-cache': (inputs) =>
    isFalse(inputs.cache) ? undefined : 'Flutter cache',
  './.github/actions/run-with-turbo-remote-cache': (inputs) =>
    inputs.token ? 'Turbo remote cache token' : undefined,
};

/** Secret names read in the `${{ }}` expressions of `value`. */
function secretNames(value) {
  const names = [];
  for (const [expression] of JSON.stringify(value ?? {}).matchAll(
    /\$\{\{[\s\S]*?\}\}/gu
  )) {
    for (const match of expression.matchAll(
      /(?<![\w.-])secrets\.([A-Za-z_][\w-]*)/gu
    ))
      names.push(match[1]);
    if (/(?<![\w.-])secrets\s*\[/u.test(expression)) names.push('*');
  }
  return names;
}

function holdsCredentials(job, workflow = {}) {
  const permissions = job.permissions ?? workflow.permissions;
  return (
    permissions?.['id-token'] === 'write' ||
    permissions === 'write-all' ||
    job.environment != null ||
    [...secretNames(job), ...secretNames(workflow.env)].some(
      (name) => !CACHE_CREDENTIAL.test(name)
    )
  );
}

const SNAPSHOT_ACTIONS =
  /^actions\/(?:checkout|download-artifact|cache\/save)@/u;
const SNAPSHOT_COMMANDS = new Set([
  'node scripts/ci/turbo-snapshot.js',
  'node scripts/ci/turbo-snapshot-transfer.js',
]);

/**
 * A job that signs, moves or checks cache snapshots holds only the snapshot
 * credentials and never runs Turbo. It either runs the two reviewed scripts
 * from its checkout, or uses no action, so no other code reaches it.
 */
function handlesSnapshotsOnly(job, workflow) {
  const steps = job.steps ?? [];
  const permissions = job.permissions ?? workflow.permissions;
  return (
    job.environment === 'turbo-cache-main' &&
    permissions != null &&
    typeof permissions === 'object' &&
    Object.entries(permissions).every(
      ([scope, access]) => scope === 'contents' && access === 'read'
    ) &&
    [...secretNames(job), ...secretNames(workflow.env)].every((name) =>
      /^TURBO_SNAPSHOT_(?:SIGNING_KEY|ACCESS_ID|ACCESS_SECRET|WORKER_TOKEN)$/u.test(
        name
      )
    ) &&
    (steps.every((step) => !step.uses) ||
      steps.every((step) =>
        step.uses
          ? SNAPSHOT_ACTIONS.test(step.uses)
          : SNAPSHOT_COMMANDS.has(step.run?.trim())
      ))
  );
}

/** Why a step may restore a cache, or undefined. */
function cacheRestore(step) {
  const text = JSON.stringify(step);
  if (/type=gha|ACTIONS_RUNTIME_TOKEN|ACTIONS_CACHE_URL/u.test(text))
    return 'Actions cache runtime';
  if (!step.uses) return undefined;
  const name = step.uses.replace(/@.*$/u, '');
  const check = ALLOWED[name];
  if (!check) return `${name} is not reviewed for jobs that hold credentials`;
  return check(step.with ?? {});
}

function violations(workflows) {
  const found = [];
  for (const [file, workflow] of Object.entries(workflows))
    for (const [name, job] of Object.entries(workflow?.jobs ?? {})) {
      if (!job || job.uses || !holdsCredentials(job, workflow)) continue;
      const turbo = [...secretNames(job), ...secretNames(workflow.env)].find(
        (secret) => /^TURBO_/iu.test(secret)
      );
      if (turbo && !handlesSnapshotsOnly(job, workflow))
        found.push(`${file} ${name}: Turbo remote cache (${turbo})`);
      for (const env of [workflow.env, job.env]) {
        const reason = cacheRestore({ env });
        if (reason) found.push(`${file} ${name}: ${reason}`);
      }
      for (const step of job.steps ?? []) {
        const reason = cacheRestore(step);
        if (reason) found.push(`${file} ${name}: ${reason}`);
      }
    }
  return found;
}

test('no job that holds credentials restores a cache', () => {
  assert.deepEqual(violations(readAllWorkflows()), []);
});

test('the check sees each way a cache comes back', () => {
  const job = (steps, extra = {}) => ({
    w: {
      jobs: { j: { permissions: { 'id-token': 'write' }, steps, ...extra } },
    },
  });
  const bun = (inputs) =>
    job([{ uses: './.github/actions/setup-bun-with-retry', with: inputs }]);
  assert.deepEqual(violations(bun({ 'cache-enabled': 'false' })), []);
  assert.deepEqual(violations(bun({ 'cache-enabled': false })), []);
  assert.deepEqual(
    violations(
      job([
        { uses: 'astral-sh/setup-uv@abc', with: { 'enable-cache': false } },
        { uses: 'actions/setup-python@abc', with: { 'python-version': '3' } },
        { run: 'docker build --cache-from type=registry,ref=x .' },
      ])
    ),
    []
  );
  assert.deepEqual(
    violations(
      job([
        {
          uses: './.github/actions/run-with-turbo-remote-cache',
          with: { command: 'turbo run build', token: '' },
        },
      ])
    ),
    []
  );
  for (const workflows of [
    bun({}),
    bun({ 'cache-enabled': 'true' }),
    bun({ 'cache-enabled': '${{ inputs.cache }}' }),
    bun({ 'cache-enabled': 'false', 'turbo-cache-family': 'build' }),
    bun({ 'cache-enabled': 'false', 'node-package-manager-cache': 'true' }),
    job([{ uses: 'actions/cache@abc', with: { path: 'x', key: 'y' } }]),
    job([{ uses: 'actions/cache/restore@abc', with: { path: 'x', key: 'y' } }]),
    job([{ uses: './.github/actions/setup-flutter-with-cache' }]),
    job([{ uses: './.github/actions/setup-turbo-fallback-cache' }]),
    job([{ uses: 'oven-sh/setup-bun@v2' }]),
    job([
      {
        uses: './.github/actions/run-with-turbo-remote-cache',
        with: { command: 'turbo run build', token: '${{ vars.T }}' },
      },
    ]),
    job([{ uses: 'actions/setup-node@abc', with: { cache: 'npm' } }]),
    job([
      {
        uses: 'docker/build-push-action@abc',
        with: { 'cache-from': 'type=gha' },
      },
    ]),
    job([{ run: 'turbo run build' }], {
      env: { TURBO_TOKEN: '${{ secrets.TURBO_TOKEN }}' },
    }),
    job([{ uses: 'Swatinem/rust-cache@abc', with: { 'shared-key': 'x' } }]),
    job([{ uses: 'astral-sh/setup-uv@abc', with: { 'enable-cache': 'auto' } }]),
    job([{ uses: 'astral-sh/setup-uv@abc' }]),
    job([{ uses: 'actions/setup-go@abc' }]),
    job([{ uses: 'gradle/actions/setup-gradle@abc' }]),
    job([{ uses: 'ruby/setup-ruby@abc', with: { 'bundler-cache': true } }]),
    job([{ uses: 'crazy-max/ghaction-github-runtime@abc' }]),
    job([{ run: 'docker buildx build --cache-from type=gha .' }]),
    job([{ run: 'make' }], { env: { CACHE_FROM: 'type=gha,scope=web' } }),
    job([{ uses: 'actions/setup-python@abc', with: { cache: 'pip' } }]),
  ])
    assert.equal(violations(workflows).length, 1, JSON.stringify(workflows));
});

test('snapshot credentials are admitted only where no other code runs', () => {
  const steps = [
    { uses: 'actions/checkout@abc' },
    {
      run: 'node scripts/ci/turbo-snapshot-transfer.js',
      env: { T: '${{ secrets.TURBO_SNAPSHOT_WORKER_TOKEN }}' },
    },
  ];
  const reviewed = {
    environment: 'turbo-cache-main',
    permissions: { contents: 'read' },
    steps,
  };
  const check = (job) => violations({ w: { jobs: { j: job } } }).length;
  assert.equal(check(reviewed), 0);
  assert.equal(
    check({
      ...reviewed,
      permissions: {},
      steps: [{ ...steps[1], run: 'curl https://example.com' }],
    }),
    0
  );
  for (const change of [
    { environment: 'production' },
    { permissions: undefined },
    { permissions: 'read-all' },
    { permissions: { contents: 'read', 'id-token': 'write' } },
    { env: { T: '${{ secrets.TURBO_TOKEN }}' } },
    { env: { K: '${{ secrets.DEPLOY_KEY }}' } },
    { steps: [...steps, { run: 'bun turbo run build' }] },
    { steps: [...steps, { run: 'node scripts/ci/other.js' }] },
    { steps: [...steps, { uses: 'actions/setup-node@abc' }] },
  ])
    assert.equal(check({ ...reviewed, ...change }), 1, JSON.stringify(change));
});

test('a secret, an environment or id-token makes a job hold credentials', () => {
  assert.equal(holdsCredentials({ steps: [] }), false);
  assert.equal(
    holdsCredentials({ env: { T: '${{ secrets.TURBO_TOKEN }}' } }),
    false
  );
  assert.equal(holdsCredentials({ environment: 'production' }), true);
  assert.equal(holdsCredentials({ environment: { name: 'x' } }), true);
  assert.equal(
    holdsCredentials({ permissions: { 'id-token': 'write' } }),
    true
  );
  assert.equal(holdsCredentials({ permissions: 'write-all' }), true);
  assert.equal(
    holdsCredentials({ env: { K: '${{ secrets.DEPLOY_KEY }}' } }),
    true
  );
  assert.equal(
    holdsCredentials({ env: { K: '${{ secrets[inputs.name] }}' } }),
    true
  );
  assert.equal(
    holdsCredentials({ steps: [{ run: 'echo "${turbo_secrets[@]}"' }] }),
    false
  );
  assert.equal(holdsCredentials({ steps: [{ run: 'cat secrets.js' }] }), false);
  assert.equal(
    holdsCredentials({ env: { K: '${{ secrets.deploy_key }}' } }),
    true
  );
  assert.equal(
    holdsCredentials({ env: { K: '${{ secrets.CODECOV_TOKEN }}' } }),
    false
  );
  assert.equal(
    holdsCredentials({}, { permissions: { 'id-token': 'write' } }),
    true
  );
  assert.equal(
    holdsCredentials({ permissions: {} }, { permissions: 'write-all' }),
    false
  );
  assert.equal(
    holdsCredentials({}, { env: { K: '${{ secrets.DEPLOY_KEY }}' } }),
    true
  );
  const workflowWide = {
    w: {
      permissions: { 'id-token': 'write' },
      jobs: { j: { steps: [{ uses: 'actions/cache/restore@abc' }] } },
    },
  };
  assert.equal(violations(workflowWide).length, 1);
});

module.exports = { violations };
