const assert = require('node:assert/strict');
const { test } = require('node:test');

const app = 'apps/easy-learning-center-react-native';
const head = 'a'.repeat(40);
const repository = { full_name: 'tutur3u/platform' };
const pending = { status: 'in_progress', conclusion: null };
const failed = { status: 'completed', conclusion: 'failure' };

async function admit(event, states, wait, minutes) {
  const { admitPush } =
    await import('../../apps/easy-learning-center-react-native/distribution/admit.mjs');
  const env = {
    GITHUB_EVENT_NAME: event,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: head,
    SOURCE_SHA: head,
    GITHUB_REPOSITORY: repository.full_name,
    EASY_OFFLINE_DEMO: 'true',
  };
  const gh = ([, url]) => {
    if (url.includes('/git/ref/'))
      return { ref: env.GITHUB_REF, object: { sha: head } };
    if (url.includes('/jobs?')) return { total_count: 0, jobs: [] };
    const workflow = url.split('/workflows/')[1].split('/')[0];
    return {
      workflow_runs: [
        {
          id: 11,
          run_attempt: 1,
          run_number: 1,
          head_sha: head,
          head_branch: 'main',
          event: 'push',
          repository,
          head_repository: repository,
          status: 'completed',
          conclusion: 'success',
          ...states[workflow],
        },
      ],
    };
  };
  return admitPush(
    env,
    head,
    gh,
    wait,
    ({ source }) => new Proxy({}, { get: () => ({ source }) }),
    minutes
  );
}

for (const event of ['schedule', 'workflow_dispatch', 'push']) {
  test(
    event + ' waits for pinned main checks and rechecks the result',
    async () => {
      const states = { 'turbo-unit-tests.yaml': pending };
      assert.equal(
        await admit(event, states, (id, timeout) => {
          assert.equal(id, 11);
          assert.ok(timeout > 0 && timeout <= 45 * 60 * 1000);
          delete states['turbo-unit-tests.yaml'];
        }),
        head
      );
    }
  );
}

test('a longer wait reaches the watcher, and only whole minutes are accepted', async () => {
  const { waitMinutes } =
    await import('../../apps/easy-learning-center-react-native/distribution/admit.mjs');
  assert.equal(waitMinutes(undefined), 45);
  assert.equal(waitMinutes('150'), 150);
  for (const value of ['', '0', '-1', '1.5', '1e3', '1000', 'long'])
    assert.throws(() => waitMinutes(value), /Invalid wait/u, value);

  const states = { 'turbo-unit-tests.yaml': pending };
  const seen = [];
  const wait = (id, timeout) => {
    seen.push(timeout);
    delete states['turbo-unit-tests.yaml'];
  };
  assert.equal(await admit('push', states, wait, 150), head);
  assert.equal(seen.length, 1);
  assert.ok(seen[0] > 149 * 60 * 1000 && seen[0] <= 150 * 60 * 1000);
});

test('only pending evidence produces a waiting line and no main output', async () => {
  const { reportAdmission } =
    await import('../../apps/easy-learning-center-react-native/distribution/admit.mjs');
  const states = { 'turbo-unit-tests.yaml': pending };
  const lines = [];
  reportAdmission(
    await admit('schedule', states, () => {}),
    (line) => lines.push(line),
    assert.fail
  );
  assert.deepEqual(lines, ['EASY_ADMISSION_WAITING']);
  await assert.rejects(
    admit('schedule', states, () => {
      states['turbo-unit-tests.yaml'] = failed;
    }),
    /must pass/u
  );
  await assert.rejects(
    admit(
      'schedule',
      { 'security-checks.yaml': pending, ...states },
      assert.fail
    ),
    /must pass/u
  );
  await assert.rejects(
    admit(
      'schedule',
      { 'security-checks.yaml': { head_sha: 'b'.repeat(40) } },
      assert.fail
    ),
    /Missing main check/u
  );
});

test('only receipt comparisons exclude admission files and still detect release inputs', async () => {
  const { affected } =
    await import('../../apps/easy-learning-center-react-native/distribution/train.mjs');
  const lock = {
    workspaces: {
      [app]: { name: 'easy', dependencies: { shared: 'workspace:*' } },
      'packages/shared': { name: 'shared', dependencies: { widget: '1' } },
    },
    packages: {
      shared: ['shared@workspace:packages/shared'],
      widget: ['widget@1'],
    },
  };
  const files = ['admit', 'branch-ci', 'train'].map((name) => ({
    filename: app + '/distribution/' + name + '.mjs',
  }));
  const changed = (extra = [], previous = lock, receipt = true) =>
    affected(
      'old',
      'new',
      lock,
      () => ({
        status: 'ahead',
        merge_base_commit: { sha: 'old' },
        files: [...files, ...extra],
      }),
      () => previous,
      assert.fail,
      receipt
    );
  assert.equal(changed(), false);
  assert.equal(changed([], lock, false), true);
  for (const filename of [
    app + '/App.tsx',
    app + '/app.config.ts',
    app + '/ios/Info.plist',
    app + '/distribution/sign.mjs',
    'packages/shared/index.ts',
  ])
    assert.equal(changed([{ filename }]), true, filename);
  assert.equal(
    changed([
      {
        filename: files[0].filename,
        status: 'renamed',
        previous_filename: app + '/App.tsx',
      },
    ]),
    true
  );
  const previous = structuredClone(lock);
  previous.packages.widget = ['widget@0'];
  assert.equal(changed([{ filename: 'bun.lock' }], previous), true);
});

test('wide receipt comparison expands distribution without dropping other files', async () => {
  const { treeDiff } =
    await import('../../apps/easy-learning-center-react-native/distribution/train.mjs');
  const refs = 'abcdefgh'.split('').map((_, i) => String(i).repeat(40));
  const trees = new Map();
  for (const i of [0, 4]) {
    trees.set(refs[i], [{ path: 'apps', sha: refs[i + 1] }]);
    trees.set(refs[i + 1], [{ path: app.slice(5), sha: refs[i + 2] }]);
    trees.set(refs[i + 2], [
      { path: 'distribution', type: 'tree', sha: refs[i + 3] },
    ]);
    trees.set(refs[i + 3], [{ path: 'admit.mjs', sha: refs[i] }]);
  }
  const diff = () =>
    treeDiff(
      [app],
      refs[0],
      refs[4],
      (url) => ({ truncated: false, tree: trees.get(url.split('/').at(-1)) }),
      true
    );
  assert.deepEqual(diff(), []);
  trees.get(refs[7]).push({ path: 'sign.mjs', sha: refs[2] });
  assert.deepEqual(diff(), [app]);
});

test('schedule and ship-now wire --wait through the CLI without writing a pending head', () => {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'easy-admit-')
  );
  try {
    const output = path.join(dir, 'output');
    fs.writeFileSync(output, '');
    fs.writeFileSync(path.join(dir, 'git'), '#!/bin/sh\necho ' + head + '\n', {
      mode: 0o700,
    });
    const payload = JSON.stringify({
      workflow_runs: [
        {
          id: 12,
          run_attempt: 1,
          run_number: 1,
          head_sha: head,
          head_branch: 'main',
          event: 'push',
          repository,
          head_repository: repository,
          ...pending,
        },
      ],
    });
    fs.writeFileSync(
      path.join(dir, 'gh'),
      `#!/bin/sh
if [ "$1" = api ]; then echo '${payload}'; exit 0; fi
[ "$1 $2 $3" = "run watch 12" ] || exit 1
echo watched >> "$GITHUB_OUTPUT.watches"
`,
      { mode: 0o700 }
    );
    for (const event of ['schedule', 'workflow_dispatch']) {
      const result = execFileSync(
        process.execPath,
        [
          path.resolve(__dirname, '../..', app, 'distribution/admit.mjs'),
          '--wait',
        ],
        {
          encoding: 'utf8',
          timeout: 10000,
          env: {
            PATH: dir,
            GITHUB_EVENT_NAME: event,
            GITHUB_REF: 'refs/heads/main',
            GITHUB_SHA: head,
            SOURCE_SHA: head,
            GITHUB_REPOSITORY: repository.full_name,
            EASY_OFFLINE_DEMO: 'true',
            GITHUB_OUTPUT: output,
          },
        }
      );
      assert.equal(result, 'EASY_ADMISSION_WAITING\n');
      assert.equal(fs.readFileSync(output, 'utf8'), '');
      assert.ok(
        fs.readFileSync(output + '.watches', 'utf8').includes('watched')
      );
      fs.truncateSync(output + '.watches');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function admitTested(change = () => {}, wait) {
  const { admitPush } =
    await import('../../apps/easy-learning-center-react-native/distribution/admit.mjs');
  const fixture = await import('./queue-test-proof-fixture.mjs');
  const queue = fixture.queueFixture(head);
  const main = fixture.mainFixture(head);
  change(queue, main);
  const answers = fixture.testAnswers(queue, main, head);
  const passed = {
    ...main.run,
    status: 'completed',
    conclusion: 'success',
  };
  const gh = ([, url]) => {
    const path = url.replace('repos/tutur3u/platform/', '');
    if (path.startsWith('git/ref/'))
      return { ref: 'refs/heads/main', object: { sha: head } };
    if (path in answers) return answers[path];
    assert.match(
      path,
      /^actions\/workflows\/(?:security-checks|type-check|oxc-check)\.yaml\/runs\?head_sha=/u
    );
    return { workflow_runs: [passed] };
  };
  const env = {
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: head,
    SOURCE_SHA: head,
    GITHUB_REPOSITORY: repository.full_name,
  };
  const verify = ({ source }) => new Proxy({}, { get: () => ({ source }) });
  return admitPush(env, head, gh, wait, verify);
}

test('a complete Test run of the merge queue replaces the wait for the same tests on main', async () => {
  assert.equal(await admitTested(undefined, assert.fail), head);
  // The signing job asks again and never waits.
  assert.equal(await admitTested(), head);
});

test('an incomplete, failed or foreign queue run replaces nothing', async () => {
  const { REFUSED } = await import('./queue-test-proof-fixture.mjs');
  // requireAppReleaseCi looks for executed tests in a run that passed.
  const cases = Object.entries(REFUSED).filter(
    ([name]) => name !== 'a main run that passed without tests'
  );
  assert.ok(cases.length >= 10);
  for (const [name, change] of cases)
    await assert.rejects(admitTested(change), /must pass/u, name);
});

test('reads are repeated only when GitHub did not answer', async () => {
  const { steady } =
    await import('../../apps/easy-learning-center-react-native/distribution/steady.mjs');
  const failing = (error, times) => {
    const calls = [];
    const pauses = [];
    const read = () => {
      calls.push(1);
      if (calls.length <= times) throw error;
      return 'answer';
    };
    return {
      calls,
      pauses,
      run: () => steady(read, { pause: (ms) => pauses.push(ms) }),
    };
  };
  for (const error of [
    Object.assign(new Error('slow'), { code: 'ETIMEDOUT' }),
    Object.assign(new Error('gh'), { stderr: 'gh: Bad gateway (HTTP 502)' }),
    Object.assign(new Error('gh'), {
      stderr: 'read: connection reset by peer',
    }),
    new SyntaxError('Unexpected end of JSON input'),
  ]) {
    const once = failing(error, 1);
    assert.equal(once.run(), 'answer');
    assert.deepEqual(once.pauses, [5000]);
    const always = failing(error, 99);
    assert.throws(always.run, error);
    assert.equal(always.calls.length, 4);
  }
  for (const stderr of [
    'gh: Not Found (HTTP 404)',
    'gh: Resource not accessible (HTTP 403)',
    'gh: Bad credentials (HTTP 401)',
    '',
  ]) {
    const refused = failing(Object.assign(new Error('gh'), { stderr }), 1);
    assert.throws(refused.run);
    assert.equal(refused.calls.length, 1, stderr);
  }
});

test('the wait goes on after one bad answer and ends at its deadline', async () => {
  const { waitForRun } =
    await import('../../apps/easy-learning-center-react-native/distribution/admit.mjs');
  const limits = [];
  const answers = [{ stderr: 'gh: Server Error (HTTP 500)' }, null];
  waitForRun(
    12,
    60_000,
    (file, args, { timeout }) => {
      assert.deepEqual(
        [file, ...args.slice(0, 3)],
        ['gh', 'run', 'watch', '12']
      );
      limits.push(timeout);
      const error = answers.shift();
      if (error) throw Object.assign(new Error('gh'), error);
    },
    () => {}
  );
  assert.equal(limits.length, 2);
  assert.ok(limits.every((left) => left > 0 && left <= 60_000));
  waitForRun(12, 60_000, () => {
    throw Object.assign(new Error('gh'), { code: 'ETIMEDOUT' });
  });
  waitForRun(12, 0, assert.fail);
});
