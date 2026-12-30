const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { zstdCompressSync } = require('node:zlib');
const { evaluateExpression } = require('./github-expression-test-helper');
const { codeDigest, pack } = require('./turbo-snapshot');
const { encode } = require('./turbo-snapshot-transfer');
const { names } = require('./turbo-snapshot-watch');
const {
  check,
  contradiction,
  resultsDigest,
  stop,
  write,
} = require('./turbo-snapshot-writer');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const repo = 'tutur3u/platform';
const event = { repository: { full_name: repo } };
const runId = 52_000_000_000;
const now = Date.parse('2027-01-01T11:00:00Z');
const minutes = (n) => new Date(now - n * 60_000).toISOString();

function archive() {
  const header = Buffer.alloc(512);
  header.write('out.txt', 0);
  header.write('00000000001', 124);
  header.write('0', 156);
  header.write('ustar\x0000', 257);
  header.fill(32, 148, 156);
  const sum = header.reduce((n, b) => n + b, 0);
  header.write(sum.toString(8).padStart(7, '0') + '\0', 148);
  return zstdCompressSync(Buffer.concat([header, Buffer.alloc(1536)]));
}

function fixture(t, origin = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-writer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const source = path.join(root, 'cache');
  const signed = path.join(root, 'signed');
  fs.mkdirSync(source);
  fs.mkdirSync(signed);
  const entry = 'a'.repeat(16);
  fs.writeFileSync(path.join(source, entry + '.tar.zst'), archive());
  fs.writeFileSync(path.join(source, entry + '-meta.json'), '{}');
  assert.ok(
    pack({
      source,
      target: signed,
      family: 'type-check',
      scope: 'main',
      key: privateKey,
      code: codeDigest(),
      origin: { run: runId, commit: 'a'.repeat(40), ...origin },
    })
  );
  const file = path.join(signed, 'snapshot.json');
  const { body } = encode(signed);
  fs.writeFileSync(file, body);
  const env = {
    GITHUB_REPOSITORY: repo,
    GITHUB_ACTOR: 'author',
    GITHUB_TRIGGERING_ACTOR: 'maintainer',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_WORKFLOW_SHA: 'a'.repeat(40),
    GITHUB_WORKFLOW_REF:
      repo + '/.github/workflows/type-check.yaml@refs/heads/main',
    GITHUB_RUN_ID: String(runId),
    GITHUB_RUN_ATTEMPT: '1',
    RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_TEMP: root,
    GH_TOKEN: 'github-token',
    ACTIONS_ID_TOKEN_REQUEST_URL:
      'https://run.actions.githubusercontent.com/token?api=1',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
    SNAPSHOT_WRITER: 'enabled',
    SNAPSHOT_PUBLIC_KEY: publicKey,
    SNAPSHOT_ACCESS_ID: 'access-id',
    SNAPSHOT_ACCESS_SECRET: 'access-secret',
  };
  const manifest = JSON.parse(JSON.parse(body).index.body);
  return { env, file, body, results: resultsDigest(manifest) };
}

const main = { head_branch: 'main', head_repository_id: 1, repository_id: 1 };

// Answers GitHub's artifact list by name.
function github(entries = []) {
  const state = { calls: [], ok: true };
  state.send = async (url, options) => {
    const { hostname, searchParams } = new URL(url);
    assert.equal(hostname, 'api.github.com');
    assert.equal(options.redirect, 'error');
    const name = searchParams.get('name');
    state.calls.push(name);
    if (!state.ok) return new Response(null, { status: 503 });
    return Response.json({
      artifacts: entries
        .filter((entry) => entry.name === name)
        .map((entry) => ({ expired: false, workflow_run: main, ...entry })),
    });
  };
  return state;
}

const refused = [
  { SNAPSHOT_WRITER: '' },
  { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/7/merge' },
  { GITHUB_EVENT_NAME: 'workflow_dispatch' },
  { GITHUB_REF: 'refs/heads/land/x' },
  { GITHUB_RUN_ATTEMPT: '2' },
  { GITHUB_WORKFLOW_REF: 'other' },
  { GITHUB_REPOSITORY: 'someone/platform' },
  { GITHUB_TRIGGERING_ACTOR: 'dependabot[bot]' },
  { RUNNER_ENVIRONMENT: 'self-hosted' },
  { SNAPSHOT_PUBLIC_KEY: '' },
];

test('only the first hosted attempt of a main push contacts anything', async (t) => {
  const { env, file } = fixture(t);
  const list = github();
  const never = async () => assert.fail('no request expected');
  for (const changes of [...refused, { GH_TOKEN: '' }])
    assert.equal(
      await check({ ...env, ...changes }, event, file, list.send, now),
      null,
      JSON.stringify(changes)
    );
  assert.deepEqual(list.calls, []);
  for (const changes of [
    ...refused,
    { SNAPSHOT_ACCESS_SECRET: '' },
    { ACTIONS_ID_TOKEN_REQUEST_URL: '' },
  ])
    assert.equal(
      await write({ ...env, ...changes }, event, file, never),
      'refused',
      JSON.stringify(changes)
    );
});

test('an attempt in the last hour blocks the next one, whatever became of it', async (t) => {
  const { env, file, results } = fixture(t);
  const due = (...entries) =>
    check(env, event, file, github(entries).send, now);
  const attempt = (created_at, extra) => ({
    name: 'turbo-cache-attempt',
    created_at,
    ...extra,
  });
  assert.equal(await due(), results);
  assert.equal(await due(attempt(minutes(60))), results);
  assert.equal(await due(attempt(minutes(59))), null);
  assert.equal(await due(attempt(minutes(500)), attempt(minutes(1))), null);
  // An unclear time counts as recent.
  assert.equal(await due(attempt(minutes(-5))), null);
  assert.equal(await due(attempt('unknown')), null);
  // Artifacts of other branches and forks decide nothing.
  for (const change of [{ head_branch: 'x' }, { head_repository_id: 2 }])
    assert.equal(
      await due(attempt(minutes(1), { workflow_run: { ...main, ...change } })),
      results
    );
});

test('results stored in the last 12 hours are not written again', async (t) => {
  const { env, file, results } = fixture(t);
  const name = 'turbo-cache-stored-' + results;
  const list = github([{ name, created_at: minutes(300) }]);
  assert.equal(await check(env, event, file, list.send, now), null);
  assert.deepEqual(list.calls, ['turbo-cache-attempt', contradiction, name]);
  // Machines accept a result for 24 hours, so the same set is stored again.
  const older = github([{ name, created_at: minutes(720) }]);
  assert.equal(await check(env, event, file, older.send, now), results);
  const gone = github([{ name, created_at: minutes(1500), expired: true }]);
  assert.equal(await check(env, event, file, gone.send, now), results);
});

test('nothing is stored while main reports a contradiction', async (t) => {
  assert.equal(contradiction, names.stop);
  const { env, file, results } = fixture(t);
  const due = (extra) =>
    check(
      env,
      event,
      file,
      github([{ name: contradiction, created_at: minutes(5000), ...extra }])
        .send,
      now
    );
  assert.equal(await due(), null);
  assert.equal(await due({ expired: true }), results);
  // A pull request can upload any name.
  assert.equal(
    await due({ workflow_run: { ...main, head_branch: 'x' } }),
    results
  );
});

test('a stop needs main, not the writer, and is tried three times', async (t) => {
  const { env } = fixture(t);
  const answers = (...statuses) => {
    const calls = [];
    const send = async (url, options) => {
      const { hostname, pathname } = new URL(url);
      if (hostname !== 'cache.tuturuuu.com')
        return Response.json({ value: 'a.b.c' });
      calls.push(options.method + ' ' + pathname);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.authorization, 'Bearer a.b.c');
      const status = statuses.shift();
      if (!status) throw new Error('down');
      return new Response(null, { status });
    };
    return { calls, send };
  };
  const route = 'PUT /v1/stops/type-check';
  const first = answers(200);
  const without = { ...env, SNAPSHOT_WRITER: '', SNAPSHOT_PUBLIC_KEY: '' };
  assert.equal(await stop(without, event, first.send, 0), true);
  assert.deepEqual(first.calls, [route]);
  const third = answers(503, 0, 200);
  assert.equal(await stop(env, event, third.send, 0), true);
  assert.deepEqual(third.calls, [route, route, route]);
  const never = answers(503, 503, 503, 200);
  assert.equal(await stop(env, event, never.send, 0), false);
  assert.equal(never.calls.length, 3);
  for (const changes of [
    ...refused.filter(
      (entry) =>
        !('SNAPSHOT_WRITER' in entry) && !('SNAPSHOT_PUBLIC_KEY' in entry)
    ),
    { SNAPSHOT_ACCESS_ID: '' },
  ]) {
    const none = answers(200);
    assert.equal(
      await stop({ ...env, ...changes }, event, none.send, 0),
      false,
      JSON.stringify(changes)
    );
    assert.deepEqual(none.calls, []);
  }
});

test('the digest names results and ignores bytes that differ on every run', () => {
  const hash = 'b'.repeat(16);
  const manifest = {
    version: 3,
    files: { [hash + '.tar.zst']: '1', [hash + '-meta.json']: '2' },
    tasks: { [hash]: { workspace: 'packages/a', digest: 'c'.repeat(64) } },
  };
  const digest = resultsDigest(manifest);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(
    resultsDigest({
      ...manifest,
      run: 7,
      expires: 9,
      files: { [hash + '-meta.json']: '3', [hash + '.tar.zst']: '4' },
    }),
    digest
  );
  for (const change of [
    { version: 4 },
    { files: { ...manifest.files, ['d'.repeat(16) + '.tar.zst']: '1' } },
    { tasks: { [hash]: { workspace: 'packages/a', digest: 'd' } } },
  ])
    assert.notEqual(resultsDigest({ ...manifest, ...change }), digest);
});

test('an unreadable list or a file of another run writes nothing', async (t) => {
  const { env, file, body } = fixture(t);
  const down = github();
  down.ok = false;
  await assert.rejects(check(env, event, file, down.send, now), /unavailable/);
  const never = async () => assert.fail('no request expected');
  await assert.rejects(
    write({ ...env, GITHUB_RUN_ID: String(runId + 1) }, event, file, never),
    /Invalid snapshot scope/
  );
  const sha = 'b'.repeat(40);
  await assert.rejects(
    write(
      { ...env, GITHUB_SHA: sha, GITHUB_WORKFLOW_SHA: sha },
      event,
      file,
      never
    ),
    /another commit/
  );
  const changed = JSON.parse(body);
  changed.files[0][1] = 'YWJj';
  fs.writeFileSync(file, JSON.stringify(changed));
  await assert.rejects(
    write(env, event, file, never),
    /Invalid snapshot entry/
  );
});

test('a write sends the verified bytes once and never retries', async (t) => {
  const { env, file, body } = fixture(t);
  fs.writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(body), extra: 'ignored' })
  );
  for (const [status, denied, expected] of [
    [201, undefined, 'stored'],
    [409, 'not-newer', 'older'],
    [503, 'fenced', 'refused'],
    [403, undefined, 'refused'],
  ]) {
    const calls = [];
    const send = async (url, options) => {
      const { hostname, pathname } = new URL(url);
      calls.push((options.method ?? 'TOKEN') + ' ' + hostname);
      if (hostname !== 'cache.tuturuuu.com')
        return Response.json({ value: 'a.b.c' });
      assert.equal(pathname, '/v1/snapshots/type-check');
      assert.deepEqual(options.body, body);
      return new Response(null, {
        status,
        headers: denied ? { 'x-turbo-cache-denied': denied } : {},
      });
    };
    assert.equal(await write(env, event, file, send), expected);
    assert.deepEqual(calls, [
      'TOKEN run.actions.githubusercontent.com',
      'PUT cache.tuturuuu.com',
    ]);
  }
});

const workflows = readAllWorkflows();

test('the writer starts only for due main results and cannot fail the run', () => {
  const { jobs } = workflows['type-check.yaml'];
  const job = jobs['write-shared-cache'];
  const base = {
    github: {
      event_name: 'push',
      ref: 'refs/heads/main',
      repository: repo,
      actor: 'owner',
      triggering_actor: 'owner',
      run_attempt: 1,
      event: {},
    },
    vars: { TURBO_CACHE_WRITER: 'enabled', TURBO_PILOT_PUBLIC_KEY: '' },
    needs: {
      'publish-snapshots': { result: 'success', outputs: { results: 'a' } },
      'watch-snapshots': { outputs: { verdict: names.good } },
    },
  };
  const starts = (part = {}, change = {}) =>
    Boolean(
      evaluateExpression(job.if, {
        ...base,
        ...(part && { [part]: { ...base[part], ...change } }),
      })
    );
  assert.equal(starts('github'), true);
  for (const change of [
    { event_name: 'pull_request', ref: 'refs/pull/1/merge' },
    { event_name: 'merge_group' },
    { event_name: 'workflow_dispatch' },
    { ref: 'refs/heads/land/x' },
    { repository: 'someone/platform' },
    { run_attempt: 2 },
    { actor: 'dependabot[bot]' },
  ])
    assert.equal(starts('github', change), false, JSON.stringify(change));
  assert.equal(starts('vars', { TURBO_CACHE_WRITER: '' }), false);
  assert.equal(starts('vars', { TURBO_PILOT_PUBLIC_KEY: 'key' }), false);
  assert.equal(
    starts('needs', {
      'publish-snapshots': { result: 'success', outputs: { results: '' } },
    }),
    false
  );
  for (const verdict of ['', names.stop])
    assert.equal(
      starts('needs', { 'watch-snapshots': { outputs: { verdict } } }),
      false
    );
  assert.equal(job['continue-on-error'], true);
  assert.deepEqual(job.concurrency, {
    group: 'turbo-shared-cache-writer',
    'cancel-in-progress': false,
    queue: 'max',
  });
  // Nothing waits for the writer, so it cannot hold back a required check.
  for (const [id, { needs }] of Object.entries(jobs))
    for (const last of ['write-shared-cache', 'stop-shared-cache'])
      assert.ok(![needs].flat().includes(last), id);
});

test('every stop verdict on main reaches the shared cache', () => {
  const { jobs } = workflows['type-check.yaml'];
  const job = jobs['stop-shared-cache'];
  const starts = (verdict, github = {}, vars = {}) =>
    Boolean(
      evaluateExpression(job.if, {
        github: {
          event_name: 'push',
          ref: 'refs/heads/main',
          repository: repo,
          actor: 'owner',
          triggering_actor: 'owner',
          run_attempt: 1,
          event: {},
          ...github,
        },
        // A disabled writer does not hold back a stop.
        vars: { TURBO_CACHE_WRITER: '', TURBO_PILOT_PUBLIC_KEY: '', ...vars },
        needs: { 'watch-snapshots': { outputs: { verdict } } },
      })
    );
  assert.equal(
    jobs['watch-snapshots'].outputs.verdict,
    '${{ steps.verdict.outputs.name }}'
  );
  assert.equal(starts(names.stop), true);
  for (const verdict of [names.good, '']) assert.equal(starts(verdict), false);
  for (const change of [
    { event_name: 'pull_request', ref: 'refs/pull/1/merge' },
    { ref: 'refs/heads/land/x' },
    { repository: 'someone/platform' },
    { run_attempt: 2 },
  ])
    assert.equal(starts(names.stop, change), false, JSON.stringify(change));
  assert.equal(job['continue-on-error'], true);
  assert.equal(job.concurrency, undefined);
});

test('two jobs in the repository can prove an identity to the cache', () => {
  const found = [];
  for (const [file, workflow] of Object.entries(workflows))
    for (const [id, job] of Object.entries(workflow?.jobs ?? {})) {
      const permissions = job.permissions ?? workflow.permissions;
      if (
        job.environment === 'turbo-cache-main' &&
        (permissions === 'write-all' || permissions?.['id-token'] === 'write')
      )
        found.push(file + ' ' + id);
    }
  assert.deepEqual(found.sort(), [
    'type-check.yaml stop-shared-cache',
    'type-check.yaml write-shared-cache',
  ]);
});

// A missing file only shows as a quiet "nothing stored".
test('jobs with a fixed file list check out everything their script loads', () => {
  const load = (name, seen = new Set()) => {
    if (seen.has(name)) return seen;
    seen.add(name);
    const source = fs.readFileSync(path.join(__dirname, name), 'utf8');
    for (const [, next] of source.matchAll(/require\('\.\/([\w-]+)'\)/g))
      load(next + '.js', seen);
    return seen;
  };
  let checked = 0;
  for (const [file, workflow] of Object.entries(workflows))
    for (const [id, job] of Object.entries(workflow?.jobs ?? {})) {
      const list = job.steps
        ?.find((step) => step.uses?.startsWith('actions/checkout@'))
        ?.with?.['sparse-checkout']?.split('\n');
      if (!list) continue;
      for (const { run } of job.steps) {
        const script =
          /node scripts\/ci\/(turbo-(?:snapshot|domain)[\w-]*\.js)/.exec(
            run ?? ''
          )?.[1];
        if (!script) continue;
        checked++;
        for (const name of load(script))
          assert.ok(
            list.some((pattern) =>
              path.matchesGlob('/scripts/ci/' + name, pattern.trim())
            ),
            `${file} ${id}: ${script} needs ${name}`
          );
      }
    }
  assert.ok(checked >= 6);
});
