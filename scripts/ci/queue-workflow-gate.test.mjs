import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gate } from './queue-workflow-gate.mjs';

const TEST = '.github/workflows/turbo-unit-tests.yaml';
const PLAN = '.github/workflows/ci-plan.yaml';
const AT = Date.parse('2027-01-01T12:00:00Z');
const PAGE = 'apps/web/src/page.tsx';
const SHARDS = 'scripts/ci/public-test-shard.js';
const start = (pull, head) =>
  `node scripts/ci/queue-workflow-proof.mjs ${pull} ${head} "<reader>"`;

// A repository that is its own remote, with pull request heads and a queue.
function repository(t) {
  const dir = mkdtempSync(join(tmpdir(), 'queue-gate-'));
  const home = process.cwd();
  process.chdir(dir);
  t.after(() => {
    process.chdir(home);
    rmSync(dir, { recursive: true });
  });
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { encoding: 'utf8' }
    ).trim();
  const commit = (title, files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    git('add', '-A');
    git('commit', '-qm', title);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', dir);
  const base = commit('base', {
    [TEST]: 'a',
    [PLAN]: 'a',
    'scripts/ci/x.js': 'a',
    [SHARDS]: 'a',
    'scripts/fleet-ci/shards.js': 'a',
    [PAGE]: 'a',
  });
  const pull = (number, files) => {
    git('checkout', '-q', '--detach', base);
    const head = commit('work', files);
    git('update-ref', `refs/pull/${number}/head`, head);
    return head;
  };
  // Git answers for GitHub's file listing. Runs and jobs come from `runs`.
  const runs = [];
  const read = async (path) => {
    const url = new URL(path, 'https://api.test/');
    if (path.startsWith('git/trees/')) {
      const rows = git('ls-tree', path.slice(10)).split('\n');
      return {
        truncated: false,
        tree: rows.map((row) => {
          const [meta, name] = row.split('\t');
          const [mode, type, sha] = meta.split(' ');
          return { mode, type, sha, path: name };
        }),
      };
    }
    if (path.startsWith('compare/')) {
      const [from, to] = path.slice(8).split('?')[0].split('...');
      if (to === 'main') return { status: 'identical' };
      return { merge_base_commit: { sha: git('merge-base', from, to) } };
    }
    const named = runs.find((r) => url.pathname === `/check-runs/${r.id}`);
    if (named)
      return {
        id: named.id,
        name: 'Check the changed queue files',
        app: { id: 15368 },
        head_sha: named.head_sha,
        check_suite: { id: named.check_suite_id },
        status: 'completed',
        conclusion: 'success',
        completed_at: named.updated_at,
      };
    if (url.pathname === '/actions/workflows/queue-workflow-proof.yaml')
      return {
        id: 700,
        path: '.github/workflows/queue-workflow-proof.yaml',
      };
    if (url.pathname.startsWith('/actions/workflows/')) {
      assert.equal(url.searchParams.get('event'), 'workflow_dispatch');
      assert.equal(url.searchParams.get('branch'), 'main');
      assert.match(url.searchParams.get('created'), /^>=2026-12-03T12:0/u);
      return { total_count: runs.length, workflow_runs: runs };
    }
    const run = runs.find(
      (r) => url.pathname === `/actions/runs/${r.id}/attempts/1/jobs`
    );
    return {
      total_count: 1,
      jobs: [
        {
          name: 'Check the changed queue files',
          run_id: run.id,
          run_attempt: 1,
          head_sha: run.head_sha,
          conclusion: 'success',
          check_run_url: `https://api.github.com/repos/tutur3u/platform/check-runs/${run.id}`,
          steps: [
            {
              name: 'Compare the pull request with main',
              conclusion: 'success',
            },
          ],
        },
      ],
    };
  };
  const prove = (number, head, change = {}) => {
    const writer = { id: 81307469, type: 'User' };
    const repo = { full_name: 'tutur3u/platform' };
    runs.push({
      id: runs.length + 1,
      workflow_id: 700,
      check_suite_id: 5,
      display_title: `Queue workflow proof: #${number} ${head}`,
      path: '.github/workflows/queue-workflow-proof.yaml',
      event: 'workflow_dispatch',
      head_branch: 'main',
      head_sha: base,
      repository: repo,
      head_repository: repo,
      actor: writer,
      triggering_actor: writer,
      run_attempt: 1,
      status: 'completed',
      conclusion: 'success',
      created_at: '2027-01-01T11:00:00Z',
      updated_at: '2027-01-01T11:01:00Z',
      ...change,
    });
  };
  const waits = [];
  const check = (env, answer = read) => {
    let now = AT;
    return gate(env, answer, {
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });
  };
  return { base, commit, pull, git, read, runs, prove, waits, check };
}

function queued(r, ...pulls) {
  r.git('checkout', '-q', '--detach', r.base);
  for (const [number, files] of pulls) r.commit(`change (#${number})`, files);
  return {
    EVENT_NAME: 'merge_group',
    BASE: r.base,
    HEAD: r.git('rev-parse', 'HEAD'),
  };
}

test('the queue stops without a proof and names file, reason and command', async (t) => {
  const r = repository(t);
  const head = r.pull(7, { [TEST]: 'b' });
  const env = queued(r, [7, { [TEST]: 'b' }]);
  await assert.rejects(r.check(env), (error) => {
    assert.ok(error.message.includes(TEST));
    assert.ok(error.message.includes('its proof is missing'));
    assert.ok(error.message.endsWith(start(7, head)));
    return true;
  });
  assert.equal(r.waits.length, 4);
  r.prove(7, head);
  const [proof] = await r.check(env);
  assert.deepEqual(proof.changed, [TEST]);
});

test('a group needs the proof of each pull request with a change', async (t) => {
  const r = repository(t);
  r.pull(6, { [PAGE]: 'b' });
  const seven = r.pull(7, { [TEST]: 'b' });
  const env = queued(r, [6, { [PAGE]: 'b' }], [7, { [TEST]: 'b' }]);
  await assert.rejects(r.check(env), /proof\.mjs 7 /u);
  r.prove(7, seven);
  assert.equal((await r.check(env)).length, 1);

  const eight = r.pull(8, { [PLAN]: 'b' });
  const both = queued(r, [7, { [TEST]: 'b' }], [8, { [PLAN]: 'b' }]);
  r.prove(8, eight);
  await assert.rejects(r.check(both), /main has changed .*turbo-unit-tests/u);
});

test('a file that only the rules read must be the one of the proof', async (t) => {
  const r = repository(t);
  r.pull(6, { [SHARDS]: 'b' });
  const seven = r.pull(7, { [TEST]: 'b' });
  r.prove(7, seven);
  const env = queued(r, [6, { [SHARDS]: 'b' }], [7, { [TEST]: 'b' }]);
  await assert.rejects(
    r.check(env),
    /main has changed scripts\/ci\/public-test-shard\.js since the proof/u
  );
  // So must everything that the checks execute.
  const script = queued(r, [6, { 'scripts/x.js': 'b' }], [7, { [TEST]: 'b' }]);
  await assert.rejects(
    r.check(script),
    /main has changed scripts\/x\.js since/u
  );
  // Alone it needs no proof.
  assert.deepEqual(await r.check(queued(r, [6, { [SHARDS]: 'b' }])), []);
});

test('the pull request shows the missing proof before it is queued', async (t) => {
  const r = repository(t);
  const head = r.pull(7, { [TEST]: 'b' });
  r.git('checkout', '-q', '--detach', r.base);
  r.commit('main moved', { 'scripts/ci/x.js': 'c' });
  r.git('merge', '-q', '--no-ff', '-m', 'merge', head);
  const env = {
    EVENT_NAME: 'pull_request',
    HEAD: r.git('rev-parse', 'HEAD'),
    PULL_REQUEST: '7',
    PULL_HEAD: head,
  };
  await assert.rejects(r.check(env), (error) =>
    error.message.endsWith(start(7, head))
  );
  r.prove(7, head);
  // Main executes another script by now. That matters only in the queue.
  assert.equal((await r.check(env)).length, 1);
});

test('Git may not combine a listed file with a change of main', async (t) => {
  const r = repository(t);
  const lines = (first, last) => `${first}\n1\n2\n3\n4\n${last}`;
  r.git('checkout', '-q', '--detach', r.base);
  r.base = r.commit('long page', { [PAGE]: lines('a', 'z') });
  const head = r.commit('work', { [TEST]: 'b', [PAGE]: lines('b', 'z') });
  r.git('update-ref', 'refs/pull/7/head', head);
  r.prove(7, head, { head_sha: r.base });
  const env = queued(r, [6, { [PAGE]: lines('a', 'y') }]);
  r.git('cherry-pick', '--no-commit', head);
  r.git('commit', '-qm', 'change (#7)');
  env.HEAD = r.git('rev-parse', 'HEAD');
  assert.equal(r.git('show', `${env.HEAD}:${PAGE}`), lines('b', 'y'));
  await assert.rejects(
    r.check(env),
    /covers other contents of apps\/web\/src\/page\.tsx.*Rebase #7/u
  );
});

test('a landing branch never takes a protected file, with or without a proof', async (t) => {
  const r = repository(t);
  const head = r.pull(7, { [TEST]: 'b' });
  const env = { ...queued(r, [7, { [TEST]: 'b' }]), EVENT_NAME: 'push' };
  const expected =
    /turbo-unit-tests\.yaml cannot land directly\. Open a pull request and follow "Changing a queue workflow"/u;
  await assert.rejects(r.check(env), expected);
  r.prove(7, head);
  await assert.rejects(r.check(env), expected);
  const other = {
    ...queued(r, [6, { 'scripts/ci/x.js': 'b' }]),
    EVENT_NAME: 'push',
  };
  assert.deepEqual(await r.check(other), []);
});

test('the gate also runs when it is started through a link', (t) => {
  const r = repository(t);
  const env = {
    ...process.env,
    ...queued(r, [7, { [TEST]: 'b' }]),
    EVENT_NAME: 'push',
  };
  symlinkSync(fileURLToPath(new URL('.', import.meta.url)), 'linked');
  const run = spawnSync(process.execPath, ['linked/queue-workflow-gate.mjs'], {
    env,
    encoding: 'utf8',
  });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^::error::.*cannot land directly/mu);
});

const { readWorkflow } = createRequire(import.meta.url)(
  './workflow-yaml-test-helper'
);
const stepOf = () =>
  readWorkflow('ci-plan.yaml', { raw: true }).jobs.plan.steps.find(
    (step) => step.id === 'workflow_proof'
  );

test('the plan runs the gate of the base, never the one of the candidate', (t) => {
  const r = repository(t);
  const files = {};
  for (const name of ['gate', 'rules']) {
    const path = `scripts/ci/queue-workflow-${name}.mjs`;
    files[path] = readFileSync(
      new URL(`../../${path}`, import.meta.url),
      'utf8'
    );
  }
  r.base = r.commit('gate', files);
  const other = { 'scripts/ci/x.js': 'b' };
  const open = { 'scripts/ci/queue-workflow-gate.mjs': 'process.exit(0)' };
  const run = (env, head = env.HEAD) => {
    r.git('checkout', '-q', '--detach', head);
    const temp = mkdtempSync(join(tmpdir(), 'queue-gate-run-'));
    t.after(() => rmSync(temp, { recursive: true }));
    const offline =
      'globalThis.fetch = async () => new Response("", { status: 503 })';
    const done = spawnSync('bash', ['-c', stepOf().run], {
      encoding: 'utf8',
      env: {
        ...process.env,
        BASE: '',
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(offline)}`,
        RUNNER_TEMP: temp,
        ...env,
      },
    });
    return [done.status, done.stdout];
  };
  const landing = { EVENT_NAME: 'push' };
  assert.equal(run({ ...queued(r, [6, other]), ...landing })[0], 0);
  assert.equal(run(queued(r, [6, other]))[0], 0);
  for (const change of [{ [TEST]: 'b' }, open]) {
    const [status, output] = run({ ...queued(r, [7, change]), ...landing });
    assert.equal(status, 1);
    assert.match(output, /^::error::.* cannot land directly/mu);
    // Without an answer from GitHub, nothing counts as proven.
    const queue = run(queued(r, [7, change]));
    assert.equal(queue[0], 1);
    assert.match(queue[1], /^::error::GitHub answered 503/mu);
  }

  // A pull request is a merge commit. Its first parent is the base.
  r.git('checkout', '-q', '--detach', r.base);
  const pull = r.commit('work', open);
  r.git('checkout', '-q', '--detach', r.base);
  r.git('merge', '-q', '--no-ff', '-m', 'merge', pull);
  const merged = r.git('rev-parse', 'HEAD');
  const request = {
    EVENT_NAME: 'pull_request',
    HEAD: merged,
    PULL_REQUEST: '7',
    PULL_HEAD: pull,
  };
  assert.match(run(request)[1], /GitHub answered 503/u);
  // Another checkout than the requested commit.
  assert.equal(run({ ...queued(r, [6, other]), ...landing }, r.base)[0], 1);
});

test('the plan asks for the proof wherever a verdict can turn green', () => {
  const step = stepOf();
  assert.equal(step['continue-on-error'], undefined);
  const decide = (event, ref, selector, checkout) =>
    Function(
      'github',
      'inputs',
      'steps',
      'startsWith',
      `return ${step.if}`
    )(
      { event_name: event, ref },
      { selector },
      { verify_checkout: { outcome: checkout } },
      (text, start) => text.startsWith(start)
    );
  const main = 'refs/heads/main';
  const land = 'refs/heads/land/a-b';
  for (const selector of ['test', 'typecheck'])
    for (const checkout of ['success', 'failure']) {
      assert.equal(decide('merge_group', 'x', selector, checkout), true);
      assert.equal(decide('push', land, selector, checkout), true);
      assert.equal(decide('push', main, selector, checkout), false);
      assert.equal(
        decide('pull_request', 'x', selector, checkout),
        checkout === 'success'
      );
    }
  assert.equal(decide('merge_group', 'x', 'lint', 'success'), false);
  for (const name of ['turbo-unit-tests.yaml', 'type-check.yaml']) {
    const { jobs } = readWorkflow(name, { raw: true });
    assert.ok(jobs['queue-verdict'].needs.includes('plan'));
    assert.match(
      JSON.stringify(jobs['queue-verdict'].steps),
      /needs\.plan\.result == 'success' &&/u
    );
  }
  // GitHub refuses to start a caller that grants less than the plan asks for.
  const workflows = fileURLToPath(
    new URL('../../.github/workflows/', import.meta.url)
  );
  const callers = readdirSync(workflows).filter((name) =>
    readFileSync(join(workflows, name), 'utf8').includes(
      'uses: ./.github/workflows/ci-plan.yaml'
    )
  );
  assert.equal(callers.length, 4);
  for (const name of ['ci-plan.yaml', ...callers])
    assert.deepEqual(readWorkflow(name, { raw: true }).jobs.plan.permissions, {
      actions: 'read',
      checks: 'read',
      contents: 'read',
    });
});

test('an unfinished proof is awaited, a failed or repeated one is not', async (t) => {
  const r = repository(t);
  const head = r.pull(7, { [TEST]: 'b' });
  const env = queued(r, [7, { [TEST]: 'b' }]);
  r.prove(7, head, { status: 'in_progress', conclusion: null });
  await assert.rejects(r.check(env), /its proof is still running/u);
  assert.ok(r.waits.length > 0);
  r.waits.length = 0;
  Object.assign(r.runs[0], { status: 'completed', conclusion: 'failure' });
  await assert.rejects(
    r.check(env),
    /its proof failed.*Push a new commit to #7/u
  );
  Object.assign(r.runs[0], { conclusion: 'success', run_attempt: 2 });
  await assert.rejects(r.check(env), /wrong origin/u);
  assert.deepEqual(r.waits, []);
});

test('refuses a listing that hides the change', async (t) => {
  const r = repository(t);
  r.pull(7, { [TEST]: 'b' });
  const env = queued(r, [7, { [TEST]: 'b' }]);
  const hiding = (path) => r.read(path.replace(env.HEAD, r.base));
  await assert.rejects(r.check(env, hiding), /Git and GitHub disagree/u);
});

test('refuses a queue without pull request numbers or with merges', async (t) => {
  const r = repository(t);
  r.git('checkout', '-q', '--detach', r.base);
  const head = r.commit('no number', { [TEST]: 'b' });
  const env = { EVENT_NAME: 'merge_group', BASE: r.base, HEAD: head };
  await assert.rejects(r.check(env), /No pull request found/u);
  r.git('checkout', '-q', '--detach', r.base);
  r.git('merge', '-q', '--no-ff', '-m', 'merge (#7)', head);
  await assert.rejects(
    r.check({ ...env, HEAD: r.git('rev-parse', 'HEAD') }),
    /Expected a linear queue/u
  );
});
