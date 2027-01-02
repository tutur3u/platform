const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const FILE = 'easy-android-internal.yaml';
const APP = 'apps/easy-learning-center-react-native';
const { jobs, ...shared } = readWorkflow(FILE, { raw: true });
const text = (value) => JSON.stringify(value);
const load = () => import(`../../${APP}/distribution/play-internal.mjs`);
const sha = 'a'.repeat(40);

test('only main starts a delivery, and nothing can be chosen', () => {
  assert.deepEqual(shared.on, {
    push: { branches: ['main'], paths: [`${APP}/**`, 'bun.lock'] },
    workflow_dispatch: null,
  });
  assert.deepEqual(shared.permissions, { contents: 'read' });
  assert.equal(shared.concurrency['cancel-in-progress'], false);
  assert.equal(jobs['check-ci'].if, "vars.EASY_ANDROID_DELIVERY == 'on'");
  assert.match(jobs.admit.if, /github\.ref == 'refs\/heads\/main'/u);
  assert.equal(shared.env.EASY_ANDROID_SAMPLE, 'false');
  assert.doesNotMatch(text([shared, jobs]), /inputs\.|android-sample/u);
});

test('the jobs run in one line, so a failed one stops the delivery', () => {
  const needs = Object.entries(jobs).map(([name, job]) => [name, job.needs]);
  assert.deepEqual(needs, [
    ['check-ci', undefined],
    ['admit', ['check-ci']],
    ['compile', ['admit']],
    ['sign', ['admit', 'compile']],
    ['check', ['admit', 'sign']],
    ['deliver', ['admit', 'check']],
    ['record', ['admit', 'check', 'deliver']],
  ]);
  for (const job of Object.values(jobs)) {
    assert.doesNotMatch(job.if ?? '', /always|cancelled|failure/u);
    assert.equal(job['continue-on-error'], undefined);
    for (const step of job.steps ?? [])
      assert.equal(step['continue-on-error'], undefined);
  }
});

test('admission waits for slow checks on main and ends before its job does', () => {
  const { run } = jobs.admit.steps.find(({ id }) => id === 'admit');
  const minutes = Number(/admit\.mjs --wait (\d+)$/u.exec(run)?.[1]);
  assert.ok(minutes >= 120);
  assert.ok(jobs.admit['timeout-minutes'] >= minutes + 15);
});

test('one step holds the signing key and one job can ask Google for access', () => {
  const secrets = [...text([shared, jobs]).matchAll(/secrets[.[\w-]*/gu)];
  assert.deepEqual(
    secrets.map(([name]) => name),
    ['secrets.EASY_ANDROID_UPLOAD_KEY']
  );
  const environments = Object.entries(jobs)
    .filter(([, job]) => job.environment)
    .map(([name, job]) => [name, job.environment]);
  assert.deepEqual(environments, [
    ['sign', 'easy-store-beta'],
    ['deliver', 'easy-play-internal'],
  ]);
  for (const [name, job] of Object.entries(jobs))
    assert.equal(
      job.permissions?.['id-token'],
      name === 'deliver' ? 'write' : undefined
    );
  // No package code runs next to either of them.
  for (const name of ['sign', 'deliver'])
    for (const { uses, run } of jobs[name].steps) {
      assert.doesNotMatch(run ?? '', /\bbunx?\b|npm|npx|gradle/u);
      assert.match(
        uses ?? 'actions/checkout@' + sha,
        /^actions\/(?:checkout|setup-java|upload-artifact|download-artifact)@[0-9a-f]{40}$/u
      );
    }
});

test('a run number gives one version code above every upload by hand', async () => {
  const { buildNumber } = await load();
  assert.equal(buildNumber('1'), '101');
  for (const run of [undefined, '', '0', '1.5', '-1'])
    assert.throws(() => buildNumber(run));
});

const run = (id, jobNames, change = {}) => ({
  id,
  head_branch: 'main',
  head_repository: { full_name: 'tutur3u/platform' },
  path: `.github/workflows/${FILE}`,
  head_sha: String(id).repeat(40),
  jobNames,
  ...change,
});
const github = (runs) => (url) => {
  const found = /^actions\/runs\/(\d+)\/jobs/u.exec(url);
  if (!found) return { workflow_runs: runs };
  const jobs = runs
    .find(({ id }) => id === Number(found[1]))
    .jobNames.map(([name, conclusion]) => ({ name, conclusion }));
  return { jobs, total_count: jobs.length };
};

test('the last delivery is the newest run that recorded one', async () => {
  const { lastDelivery } = await load();
  const record = 'Record the delivery';
  assert.equal(
    lastDelivery(
      github([
        run(3, [['Admit', 'success']]),
        run(2, [[record, 'skipped']]),
        run(1, [[record, 'success']]),
      ])
    ),
    '1'.repeat(40)
  );
  assert.equal(lastDelivery(github([])), null);
  for (const change of [
    { head_branch: 'other' },
    { head_repository: { full_name: 'someone/platform' } },
    { path: '.github/workflows/other.yaml' },
  ])
    assert.throws(() =>
      lastDelivery(github([run(1, [[record, 'success']], change)]))
    );
});

test('only a commit with a new app that main has not replaced is delivered', async () => {
  const { decide } = await load();
  const changed = (base, tip) => base !== tip && tip !== 'docs';
  const answer = (source, last, main) =>
    decide(source, { last, main, changed });
  assert.equal(answer('b', null, 'b'), 'deliver');
  assert.equal(answer('b', 'a', 'b'), 'deliver');
  assert.equal(answer('b', 'a', 'docs'), 'deliver');
  assert.equal(answer('b', 'b', 'c'), 'same');
  assert.equal(answer('b', 'a', 'c'), 'newer');
});

test('nothing is built when the wait ran out or main holds a newer app', () => {
  const { steps, outputs } = jobs.admit;
  const [admit, current] = steps.slice(-2);
  assert.equal(admit.id, 'admit');
  assert.equal(current.id, 'current');
  assert.match(current.run, /play-internal\.mjs current$/u);
  assert.equal(
    current.env.ADMITTED_MAIN_HEAD,
    '${{ steps.admit.outputs.main_head }}'
  );
  assert.equal(outputs.current, '${{ steps.current.outputs.current }}');
  assert.match(jobs.compile.if, /needs\.admit\.outputs\.current == 'true'/u);
});

function delivery(t, change = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easy-android-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'easy-107.aab');
  fs.writeFileSync(file, 'bundle');
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/${FILE}@refs/heads/main`,
    GITHUB_SHA: sha,
    GITHUB_RUN_NUMBER: '7',
    BUILD_NUMBER: '107',
    RUNNER_ENVIRONMENT: 'github-hosted',
    EASY_ANDROID_DELIVERY: 'on',
    EASY_ANDROID_SAMPLE: 'false',
    EASY_CHECKED_SHA256: createHash('sha256').update('bundle').digest('hex'),
    ...change,
  };
  const uploads = [];
  const store = {
    changed: () => false,
    open: async () => 'token',
    has: async () => false,
    upload: async (number, sent, notes, app, recheck, token) => {
      recheck();
      const vi = fs.readFileSync(path.join(notes, 'whatsnew-vi'), 'utf8');
      uploads.push([number, sent, app, token, vi.length > 0]);
    },
  };
  return { env, file, store, uploads };
}

test('sends the checked file to EASY only', async (t) => {
  const { deliver } = await load();
  const { env, file, store, uploads } = delivery(t);
  assert.equal(await deliver(env, file, store), 'delivered');
  assert.deepEqual(uploads, [
    ['107', file, 'com.tuturuuu.partner.easylearningcenter', 'token', true],
  ]);
});

test('a repeated run does not upload again', async (t) => {
  const { deliver } = await load();
  const { env, file, store, uploads } = delivery(t);
  const result = await deliver(env, file, { ...store, has: async () => true });
  assert.equal(result, 'delivered');
  assert.deepEqual(uploads, []);
});

test('a newer EASY app on main stops the upload, also at the last moment', async (t) => {
  const { deliver } = await load();
  for (const answers of [[true], [false, true]]) {
    const { env, file, store, uploads } = delivery(t);
    const changed = () => answers.shift();
    const result = await deliver(env, file, { ...store, changed });
    assert.equal(result, 'superseded');
    assert.deepEqual(uploads, []);
  }
});

test('refuses every other run before it asks Google for access', async (t) => {
  const { deliver } = await load();
  for (const change of [
    { GITHUB_REPOSITORY: 'someone/platform' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/heads/other' },
    { GITHUB_WORKFLOW_REF: 'tutur3u/platform/other.yaml@refs/heads/main' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { EASY_ANDROID_DELIVERY: 'off' },
    { EASY_ANDROID_DELIVERY: undefined },
    { EASY_ANDROID_SAMPLE: 'true' },
    { EASY_STAFF_SAMPLE: 'true' },
    { BUILD_NUMBER: '108' },
    { EASY_CHECKED_SHA256: 'b'.repeat(64) },
    { EASY_CHECKED_SHA256: '' },
  ]) {
    const { env, file, store } = delivery(t, change);
    const open = () => assert.fail('No access expected');
    await assert.rejects(
      deliver(env, file, { ...store, open }),
      (error) => error.message !== 'No access expected',
      text(change)
    );
  }
});

test('asks Google for Play access only, for half an hour', async () => {
  const { connect } = await load();
  const calls = [];
  const answers = [
    { value: 'identity' },
    { access_token: 'exchanged' },
    { accessToken: 'play' },
  ];
  const token = await connect(
    {
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.example/?api-version=2',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request',
    },
    async (url, options) => {
      calls.push({ url, ...options, body: JSON.parse(options.body ?? 'null') });
      return answers.shift();
    }
  );
  assert.equal(token, 'play');
  const [identity, exchange, account] = calls;
  const provider = new URL(identity.url).searchParams.get('audience');
  assert.match(provider, /^https:\/\/iam\.googleapis\.com\/.+\/easy-android$/u);
  assert.equal(exchange.body.audience, provider.replace('https:', ''));
  assert.equal(exchange.body.subjectToken, 'identity');
  assert.equal(account.headers.Authorization, 'Bearer exchanged');
  assert.deepEqual(account.body, {
    lifetime: '1800s',
    scope: ['https://www.googleapis.com/auth/androidpublisher'],
  });
});
