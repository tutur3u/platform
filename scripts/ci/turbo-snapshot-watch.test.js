const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fetchBaseline } = require('./turbo-snapshot-artifact');
const { strictDigests } = require('./turbo-snapshot-strict');
const {
  compare,
  contradictions,
  goodRuns,
  names,
  record,
} = require('./turbo-snapshot-watch');

const toolchain = {
  node: 'v24.1.0',
  bun: '1.5.0',
  platform: 'linux',
  arch: 'x64',
  image: 'ubuntu24/1',
};

// app depends on lib; other is unrelated; meet is excluded by name.
function repository(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd, encoding: 'utf8' }
    ).trim();
  const commit = (files = {}) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      fs.writeFileSync(path.join(cwd, file), text);
    }
    git('add', '-A');
    git('commit', '-qm', 'fixture', '--allow-empty');
    return git('rev-parse', 'HEAD');
  };
  const pkg = (name, dependencies) =>
    JSON.stringify({
      name: '@tuturuuu/' + name,
      scripts: { 'type-check': 'tsc' },
      dependencies,
    });
  git('init', '-q');
  commit({
    'package.json': '{"workspaces":["apps/*","packages/*"]}',
    'bun.lock': '1',
    'apps/app/package.json': pkg('app', { '@tuturuuu/lib': 'workspace:*' }),
    'apps/meet/package.json': pkg('meet'),
    'packages/lib/package.json': pkg('lib'),
    'packages/lib/src/index.ts': 'export {}',
    'packages/other/package.json': pkg('other'),
  });
  return { cwd, commit };
}

// The record of a run at HEAD in which the named workspaces fail.
function runOf(cwd, failing = []) {
  const { digests } = strictDigests({ cwd, toolchain });
  const all = ['apps/app', 'apps/meet', 'packages/lib', 'packages/other'];
  const stored = {};
  if (!failing.length)
    for (const [workspace, { digest }] of digests)
      stored[workspace] = { workspace, digest };
  return record({
    summary: {
      tasks: all.map((directory) => ({
        task: 'type-check',
        directory,
        execution: { exitCode: failing.includes(directory) ? 2 : 0 },
      })),
    },
    stored,
    digests,
  });
}

// Answers like the GitHub API. `unzip` returns the stored content as it is.
function github() {
  const artifacts = [];
  const contents = new Map();
  let finished = [];
  const reads = [];
  const add = (name, run, content, changes = {}) => {
    const id = artifacts.length + 1;
    artifacts.unshift({
      id,
      name,
      expired: false,
      size_in_bytes: 1,
      ...changes,
      workflow_run: {
        id: run,
        head_branch: 'main',
        head_sha: 'a'.repeat(40),
        repository_id: 1,
        head_repository_id: 1,
        ...changes.workflow_run,
      },
    });
    contents.set(id, JSON.stringify(content ?? {}));
  };
  const send = async (url) => {
    const [, zip] = /\/artifacts\/(\d+)\/zip$/.exec(url) ?? [];
    if (zip) {
      reads.push(Number(zip));
      return new Response(contents.get(Number(zip)));
    }
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/runs'))
      return Response.json({ workflow_runs: finished });
    const size = Number(searchParams.get('per_page'));
    const start = (Number(searchParams.get('page') ?? 1) - 1) * size;
    const found = artifacts.filter(
      ({ name }) => name === searchParams.get('name')
    );
    return Response.json({
      total_count: found.length,
      artifacts: found.slice(start, start + size),
    });
  };
  // Finished runs, newest first. An object replaces some of the properties.
  const finish = (list, age = 60000) => {
    const run = {
      event: 'push',
      status: 'completed',
      conclusion: 'success',
      run_attempt: 1,
      created_at: new Date(Date.now() - age).toISOString(),
      run_started_at: new Date(Date.now() - age).toISOString(),
    };
    finished = list.map((entry) =>
      typeof entry === 'object' ? { ...run, ...entry } : { ...run, id: entry }
    );
  };
  return {
    add,
    finish,
    reads,
    send,
    request: (url) => send(url),
    unzip: (_program, _args, { input }) => input,
  };
}

test('a workspace that passes and fails with the same inputs is a contradiction', async (t) => {
  const { cwd, commit } = repository(t);
  const hub = github();
  const check = (current) => contradictions({ ...hub, current, runId: 9, cwd });
  const first = commit();
  hub.add(names.passed, 1, runOf(cwd), { workflow_run: { head_sha: first } });

  // Nothing that app reads has changed since run 1, where it passed.
  commit({ 'packages/other/src/index.ts': '1' });
  const failure = runOf(cwd, ['apps/app']);
  assert.deepEqual(failure.passed, []);
  assert.deepEqual(
    (await check(failure)).map(({ workspace, run }) => [workspace, run]),
    [['apps/app', 1]]
  );
  // Its own run does not count, and the excluded workspace has no digest.
  assert.deepEqual(
    await contradictions({ ...hub, current: failure, runId: 1, cwd }),
    []
  );
  assert.deepEqual(runOf(cwd, ['apps/meet']).failed, []);

  // The opposite order: a failure, then a pass that would be offered.
  const failed = commit();
  hub.add(names.failed, 2, failure, { workflow_run: { head_sha: failed } });
  assert.deepEqual(
    (await check(runOf(cwd))).map(({ workspace, run }) => [workspace, run]),
    [['apps/app', 2]]
  );
});

test('a failure caused by an edit in the closure is no contradiction and reads no record', async (t) => {
  const { cwd, commit } = repository(t);
  const hub = github();
  const first = commit();
  hub.add(names.passed, 1, runOf(cwd), { workflow_run: { head_sha: first } });
  commit({ 'packages/lib/src/index.ts': 'broken' });
  const current = runOf(cwd, ['apps/app', 'packages/lib']);
  assert.equal(current.failed.length, 2);
  assert.deepEqual(
    await contradictions({ ...hub, current, runId: 9, cwd }),
    []
  );
  assert.deepEqual(hub.reads, []);
  // A shared file changes the digest but no closure directory.
  commit({ 'packages/lib/src/index.ts': 'export {}', 'bun.lock': '2' });
  assert.deepEqual(
    await contradictions({
      ...hub,
      current: runOf(cwd, ['apps/app']),
      runId: 9,
      cwd,
    }),
    []
  );
  assert.deepEqual(hub.reads, [1]);
});

test('a finding survives an unreadable record, and without one the run has no verdict', async (t) => {
  const { cwd, commit } = repository(t);
  const hub = github();
  const first = commit();
  const passed = runOf(cwd);
  const run = { workflow_run: { head_sha: first } };
  const check = (send) =>
    contradictions({
      ...hub,
      request: send,
      current: runOf(cwd, ['apps/app']),
      runId: 9,
      cwd,
    });
  const broken = async (url) =>
    url.endsWith('/artifacts/1/zip')
      ? new Response('', { status: 502 })
      : hub.send(url);
  hub.add(names.passed, 1, passed, run);
  await assert.rejects(check(broken), /answered 502/);
  hub.add(names.passed, 2, passed, run);
  assert.deepEqual(
    (await check(broken)).map((found) => found.run),
    [2]
  );
});

test('a check ended by a signal says nothing about its types', (t) => {
  const { cwd } = repository(t);
  const { digests } = strictDigests({ cwd, toolchain });
  const failed = (exitCode) =>
    record({
      summary: {
        tasks: [
          {
            task: 'type-check',
            directory: 'apps/app',
            execution: { exitCode },
          },
        ],
      },
      stored: {},
      digests,
    }).failed.length;
  assert.equal(failed(1), 1);
  assert.equal(failed(137), 0);
});

test('a run without a result for a workspace gives no record', () => {
  assert.throws(
    () =>
      record({
        summary: { tasks: [{ task: 'type-check', directory: 'apps/app' }] },
        stored: {},
        digests: new Map(),
      }),
    /No result/
  );
  assert.throws(
    () => record({ summary: { tasks: [] }, stored: {}, digests: new Map() }),
    /Incomplete/
  );
});

test('the verdict names the workspace and reaches the upload step', async (t) => {
  const { cwd, commit } = repository(t);
  const hub = github();
  const first = commit();
  hub.add(names.passed, 1, runOf(cwd), { workflow_run: { head_sha: first } });
  const env = {
    GH_TOKEN: 'fixture',
    GITHUB_RUN_ID: '9',
    GITHUB_OUTPUT: path.join(cwd, 'output'),
    GITHUB_STEP_SUMMARY: path.join(cwd, 'summary'),
  };
  const log = t.mock.method(console, 'log', () => {});
  fs.mkdirSync(path.join(cwd, '.turbo/watch'), { recursive: true });
  for (const [failing, verdict] of [
    [[], names.good],
    [['apps/app'], names.stop],
  ]) {
    fs.writeFileSync(
      path.join(cwd, '.turbo/watch/watch.json'),
      JSON.stringify(runOf(cwd, failing))
    );
    await compare(env, cwd, hub.send, hub.unzip);
    assert.ok(
      fs
        .readFileSync(env.GITHUB_OUTPUT, 'utf8')
        .endsWith('name=' + verdict + '\n')
    );
  }
  assert.match(log.mock.calls.at(-1).arguments[0], /^::error .*apps\/app/);
  assert.match(fs.readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /stopped/);
});

test('a missing verdict blocks every tied result in either API order', async () => {
  const hub = github();
  hub.add(names.good, 1);
  hub.add(names.good, 3);
  for (const order of [
    [1, 2],
    [2, 1],
  ]) {
    hub.finish(order);
    await assert.rejects(goodRuns(hub.request), /Run 2 .*no good verdict/);
    hub.finish([{ id: 3, run_started_at: new Date().toISOString() }, ...order]);
    assert.deepEqual(await goodRuns(hub.request), new Set([3]));
  }
  hub.finish([{ id: 1, run_started_at: 'unknown' }]);
  await assert.rejects(goodRuns(hub.request), /Unknown main run start/);
});

test('results are used only after a good verdict from the newest finished run', async () => {
  const hub = github();
  hub.add(names.good, 1);
  hub.finish([1]);
  assert.deepEqual(await goodRuns(hub.request), new Set([1]));

  // The newest run was not watched, for example because it was cancelled.
  hub.finish([2, 1]);
  await assert.rejects(goodRuns(hub.request), /no good verdict/);
  // Neither a fork's branch called main nor an expired verdict helps.
  hub.add(names.good, 2, {}, { workflow_run: { head_repository_id: 2 } });
  hub.add(names.good, 2, {}, { workflow_run: { head_branch: 'feature' } });
  hub.add(names.good, 2, {}, { expired: true });
  await assert.rejects(goodRuns(hub.request), /no good verdict/);
  hub.add(names.good, 2);
  assert.deepEqual(await goodRuns(hub.request), new Set([1, 2]));

  // Results stored before an unwatched run are not used: it may have failed.
  hub.add(names.good, 4);
  hub.finish([{ id: 4, run_started_at: new Date().toISOString() }, 3, 2, 1]);
  assert.deepEqual(await goodRuns(hub.request), new Set([4]));
  for (const [run, expected] of [
    // The first attempt of a new run may still be going on.
    [{ id: 5, status: 'in_progress' }, [2, 1]],
    [{ id: 5, event: 'workflow_dispatch' }, [2, 1]],
    [{ id: 5, event: 'pull_request', conclusion: 'failure' }, [2, 1]],
    // Neither of these records what it finds.
    [{ id: 4, status: 'in_progress', run_attempt: 2 }],
    [{ id: 4, run_attempt: 2 }],
    [{ id: 5, event: 'workflow_dispatch', conclusion: 'failure' }],
  ]) {
    hub.finish([run, 2, 1]);
    if (expected)
      assert.deepEqual(await goodRuns(hub.request), new Set(expected));
    else await assert.rejects(goodRuns(hub.request), /no good verdict/);
  }
  // An old run that is repeated comes first, whatever its age.
  const run_started_at = new Date().toISOString();
  hub.finish([2, { id: 1, run_attempt: 2, run_started_at }]);
  await assert.rejects(goodRuns(hub.request), /Run 1 .*no good verdict/);
  hub.finish([2, 1], 25 * 60 * 60 * 1000);
  await assert.rejects(goodRuns(hub.request), /No recent/);

  // One stop outweighs every later good verdict, on any page of the list.
  hub.finish([2, 1]);
  hub.add(names.stop, 1);
  for (let i = 0; i < 150; i++)
    hub.add(names.stop, 5, {}, { workflow_run: { head_branch: 'feature' } });
  await assert.rejects(goodRuns(hub.request), /stopped/);
});

test('an unanswered or incomplete list allows no reuse', async () => {
  await assert.rejects(
    goodRuns(async () => new Response('', { status: 403 })),
    /answered 403/
  );
  for (const body of [
    {},
    { total_count: 2, artifacts: [] },
    { total_count: 5000, artifacts: [{}] },
  ])
    await assert.rejects(
      goodRuns(async () => Response.json(body)),
      /Cannot list/
    );
});

test('the baseline comes from a watched run, and its run and commit are printed', async (t) => {
  const { encode } = require('./turbo-snapshot-transfer');
  const { codeDigest, pack } = require('./turbo-snapshot');
  const { zstdCompressSync } = require('node:zlib');
  const { cwd, commit } = repository(t);
  commit();
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = (key, type) => key.export({ type, format: 'pem' });
  const source = path.join(cwd, 'source');
  fs.mkdirSync(source);
  const hash = 'a'.repeat(16);
  const log = 'apps/app/.turbo/turbo-type-check.log';
  fs.mkdirSync(path.dirname(path.join(cwd, log)), { recursive: true });
  fs.writeFileSync(path.join(cwd, log), 'ok');
  const tar = execFileSync('tar', ['--format=ustar', '-cf', '-', log], { cwd });
  fs.writeFileSync(path.join(source, hash + '.tar.zst'), zstdCompressSync(tar));
  fs.writeFileSync(
    path.join(source, hash + '-meta.json'),
    JSON.stringify({ hash, duration: 1 })
  );
  const target = path.join(cwd, 'signed');
  fs.mkdirSync(target);
  const { digest } = strictDigests({ cwd, toolchain }).digests.get('apps/app');
  assert.ok(
    pack({
      source,
      target,
      family: 'type-check',
      scope: 'main',
      key: pem(privateKey, 'pkcs8'),
      code: codeDigest(cwd),
      tasks: { [hash]: { workspace: 'apps/app', digest } },
    })
  );
  const bundle = encode(target).body;

  const hub = github();
  const name = 'turbo-snapshot-type-check';
  hub.add(name, 1, JSON.parse(bundle));
  hub.add(name, 2, JSON.parse(bundle));
  hub.add(names.good, 1);
  hub.finish([1]);
  const env = {
    GH_TOKEN: 'fixture',
    SNAPSHOT_FAMILY: 'type-check',
    SNAPSHOT_PUBLIC_KEY: pem(publicKey, 'spki'),
    GITHUB_EVENT_PATH: path.join(cwd, 'event.json'),
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_ACTOR: 'owner',
    GITHUB_TRIGGERING_ACTOR: 'owner',
    GITHUB_SHA: 'b'.repeat(40),
    GITHUB_WORKFLOW_SHA: 'b'.repeat(40),
  };
  fs.writeFileSync(
    env.GITHUB_EVENT_PATH,
    JSON.stringify({ repository: { full_name: 'tutur3u/platform' } })
  );
  const printed = t.mock.method(console, 'log', () => {});
  const before = process.cwd();
  process.chdir(cwd);
  try {
    // Run 2 is newer, but its verdict is still missing.
    assert.equal(await fetchBaseline(env, hub.send, hub.unzip), true);
    assert.ok(fs.existsSync('.turbo/snapshot-main/index.json'));
    assert.equal(
      printed.mock.calls.at(-1).arguments[0],
      'Signed results from run 1, commit ' + 'a'.repeat(40)
    );
    fs.rmSync('.turbo/snapshot-main', { recursive: true });
    hub.add(names.stop, 2);
    await assert.rejects(fetchBaseline(env, hub.send, hub.unzip), /stopped/);
    assert.equal(fs.existsSync('.turbo/snapshot-main'), false);
  } finally {
    process.chdir(before);
  }
});

test('main records failed and passed checks, and only a first main push is watched', () => {
  const { readWorkflow } = require('./workflow-yaml-test-helper');
  const { evaluateExpression } = require('./github-expression-test-helper');
  const { jobs } = readWorkflow('type-check.yaml');
  const watch = jobs['watch-snapshots'];
  const step = jobs['type-check'].steps.find(({ id }) => id === 'record');
  const active = (changes = {}, key = 'key', outcome = 'failure') => {
    const context = {
      github: {
        event_name: 'push',
        ref: 'refs/heads/main',
        repository: 'tutur3u/platform',
        run_attempt: 1,
        event: {},
        ...changes,
      },
      vars: {
        TURBO_TYPE_CHECK_SNAPSHOT_PUBLIC_KEY: key,
        TURBO_PILOT_PUBLIC_KEY: '',
      },
      steps: { compile: { outcome } },
      needs: { 'type-check': { outputs: { recorded: '1' } } },
    };
    return [step.if, watch.if].map((condition) =>
      Boolean(evaluateExpression(condition, context))
    );
  };
  assert.deepEqual(active(), [true, true]);
  assert.deepEqual(active({}, 'key', 'success'), [true, true]);
  assert.equal(active({}, 'key', 'cancelled')[0], false);
  assert.deepEqual(active({}, ''), [false, false]);
  assert.deepEqual(active({ run_attempt: 2 }), [false, false]);
  assert.deepEqual(active({ ref: 'refs/heads/land/x' }), [false, false]);
  assert.deepEqual(active({ event_name: 'merge_group' }), [false, false]);
  assert.deepEqual(watch.permissions, { contents: 'read', actions: 'read' });
  assert.equal(watch['continue-on-error'], true);
  assert.equal(watch.environment, undefined);
  assert.doesNotMatch(JSON.stringify(watch), /secrets\./);
  // The record must read the audited results before anything can remove them.
  const ids = jobs['type-check'].steps.map(({ id }) => id);
  assert.deepEqual(
    ['compile', 'audit', 'record', 'record_save', 'snapshot_save'].map((id) =>
      ids.indexOf(id)
    ),
    [0, 1, 2, 3, 4].map((offset) => ids.indexOf('compile') + offset)
  );
});
