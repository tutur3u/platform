// A job that holds a deploy or production secret, an environment or
// `id-token: write` restores no cache. Build jobs on main save the shared
// Actions caches and the Turbo remote cache, and build-time code from any
// package runs in them, so whatever such a job restores could run with the
// job's credentials.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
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

// Jobs that sign, move or check cache snapshots. Each entry covers the whole
// job and the workflow settings it inherits, so any change to what the job runs
// fails here until someone reads it again and records the new digest.
const REVIEWED_SNAPSHOT_JOBS = {
  'app-builds-affected.yaml publish-snapshots':
    '474412de05583f9c4ca71a934964efb51c833e40cbe94084d00adb45e1e0cbbc',
  'turbo-cache-closed-check.yaml verify':
    'cefc7babc695034ec12e9349c66f3c313294ec0880d5749b8b74fe121e388a2c',
  'turbo-unit-tests.yaml publish-snapshots':
    '6a8a1a74bf8fbfde1d7f1633984179dde54d36255320168bfff423314263b001',
  'turbo-unit-tests.yaml mirror-snapshots':
    '8f49554494fcfde156dbf1700931014c796b732fd301b96635b747e0f361a67e',
  'turbo-unit-tests.yaml recover-snapshots':
    '3ef22acde2f88c3c46ed783e2a9c04036ccafd25bf9bdee40c6ecf78ed3b53e6',
  'type-check.yaml publish-snapshots':
    '7859ad9bd22dc8d2690c28f04766140703308a1d872562bcf1a9bd717c2f81a7',
  'type-check.yaml mirror-snapshots':
    'b29ce05a0c6761e211334a94faa42e4b423d5d733858b62ae43455aca8bfd519',
  'type-check.yaml recover-snapshots':
    'ef13630549705d930eef780284e994c43f71f8419b12ad54b2dbc89bf7321670',
};

const sorted = (value) =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sorted(value[key])])
        )
      : value;

function snapshotJobDigest(job, workflow) {
  const { env, defaults, permissions } = workflow;
  return createHash('sha256')
    .update(JSON.stringify(sorted({ job, env, defaults, permissions })))
    .digest('hex');
}

const isReviewedSnapshotJob = (file, name, job, workflow) =>
  Object.hasOwn(REVIEWED_SNAPSHOT_JOBS, `${file} ${name}`) &&
  REVIEWED_SNAPSHOT_JOBS[`${file} ${name}`] ===
    snapshotJobDigest(job, workflow);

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
      if (turbo && !isReviewedSnapshotJob(file, name, job, workflow))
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

test('a reviewed snapshot job fails once anything it runs changes', () => {
  const workflows = readAllWorkflows();
  const usesStep = (job, action) =>
    job.steps.find((step) => step.uses?.startsWith(`actions/${action}@`));
  const changes = {
    'a build step': (job) =>
      job.steps.push({ run: 'git clone x && bun turbo run build' }),
    'another command': (job) => {
      job.steps.find((step) => step.run).run = 'curl https://example.com';
    },
    'checkout ref': (job) => {
      const step = usesStep(job, 'checkout');
      if (step) step.with.ref = 'refs/pull/1/merge';
      return Boolean(step);
    },
    'checkout repository': (job) => {
      const step = usesStep(job, 'checkout');
      if (step) step.with.repository = 'someone/else';
      return Boolean(step);
    },
    'download path': (job) => {
      const step = usesStep(job, 'download-artifact');
      if (step) step.with.path = '.';
      return Boolean(step);
    },
    container: (job) => {
      job.container = 'example.com/image';
    },
    services: (job) => {
      job.services = { db: { image: 'example.com/image' } };
    },
    'job defaults': (job) => {
      job.defaults = { run: { shell: 'node {0}' } };
    },
    'step shell': (job) => {
      job.steps.find((step) => step.run).shell = 'node {0}';
    },
    'step working-directory': (job) => {
      job.steps.find((step) => step.run)['working-directory'] = '.turbo';
    },
    'step NODE_OPTIONS': (job) => {
      const step = job.steps.find((entry) => entry.run);
      step.env = { ...step.env, NODE_OPTIONS: '--require ./x.js' };
    },
    'job NODE_OPTIONS': (job) => {
      job.env = { ...job.env, NODE_OPTIONS: '--require ./x.js' };
    },
    'another secret': (job) => {
      job.env = { ...job.env, T: '${{ secrets.TURBO_TOKEN }}' };
    },
    'more permissions': (job) => {
      job.permissions = { contents: 'write' };
    },
    environment: (job) => {
      job.environment = 'production';
    },
    runner: (job) => {
      job['runs-on'] = 'self-hosted';
    },
    condition: (job) => {
      job.if = 'always()';
    },
    'workflow NODE_OPTIONS': (_job, workflow) => {
      workflow.env = { ...workflow.env, NODE_OPTIONS: '--require ./x.js' };
    },
    'workflow defaults': (_job, workflow) => {
      workflow.defaults = { run: { shell: 'node {0}' } };
    },
  };
  for (const entry of Object.keys(REVIEWED_SNAPSHOT_JOBS)) {
    const [file, name] = entry.split(' ');
    const only = () => {
      const { jobs, ...workflow } = structuredClone(workflows[file]);
      return { ...workflow, jobs: { [name]: jobs[name] } };
    };
    const refused = (found) =>
      found.some((reason) => reason.includes(': Turbo remote cache ('));
    assert.deepEqual(violations({ [file]: only() }), [], entry);
    for (const [change, apply] of Object.entries(changes)) {
      const workflow = only();
      if (apply(workflow.jobs[name], workflow) === false) continue;
      assert.ok(
        refused(violations({ [file]: workflow })),
        `${entry}: ${change}`
      );
    }
    assert.ok(refused(violations({ 'other.yaml': only() })), entry);
    const renamed = only();
    renamed.jobs = { other: renamed.jobs[name] };
    assert.ok(refused(violations({ [file]: renamed })), entry);
  }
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
