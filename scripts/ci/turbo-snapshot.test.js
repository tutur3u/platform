const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const { zstdCompressSync, zstdDecompressSync } = require('node:zlib');
const {
  policy,
  pack,
  restore,
  codeDigest,
  version,
} = require('./turbo-snapshot');
const { safeArchive } = require('./turbo-snapshot-archive');

// One tar member: a file by default, or a link to `link`.
function archive(name = 'out.txt', size = 1, type = '0', link = '') {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(size.toString(8).padStart(11, '0'), 124);
  header.write(type, 156);
  header.write(link, 157);
  header.write('ustar\x0000', 257);
  header.fill(32, 148, 156);
  header.write(
    header
      .reduce((n, b) => n + b, 0)
      .toString(8)
      .padStart(7, '0') + '\0',
    148
  );
  const data = Buffer.alloc(Math.ceil(size / 512) * 512);
  return zstdCompressSync(Buffer.concat([header, data, Buffer.alloc(1024)]));
}
const entryBytes = archive().length + 2;

const repo = { full_name: 'tutur3u/platform' };
const event = {
  repository: repo,
  pull_request: {
    number: 7,
    head: { repo },
    base: { repo, ref: 'main' },
    user: { login: 'author' },
  },
};
const main = {
  GITHUB_REPOSITORY: repo.full_name,
  GITHUB_ACTOR: 'author',
  GITHUB_TRIGGERING_ACTOR: 'maintainer',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'push',
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_WORKFLOW_SHA: 'a'.repeat(40),
};
const pr = {
  ...main,
  GITHUB_REF: 'refs/pull/7/merge',
  GITHUB_EVENT_NAME: 'pull_request',
};

test('only main writes main and only same-repository pull requests write their own scope', () => {
  assert.equal(policy(main, event), 'main');
  assert.equal(policy(pr, event), 'pr-7');
  for (const env of [main, pr]) {
    for (const override of [
      { GITHUB_EVENT_NAME: 'merge_group' },
      { GITHUB_EVENT_NAME: 'release' },
      { GITHUB_EVENT_NAME: 'pull_request_target' },
      { GITHUB_ACTOR: 'dependabot[bot]' },
      { GITHUB_TRIGGERING_ACTOR: 'dependabot[bot]' },
      { GITHUB_REF: 'refs/heads/production' },
      { GITHUB_REF: 'refs/pull/8/merge' },
    ])
      assert.equal(policy({ ...env, ...override }, event), null);
  }
  assert.equal(
    policy({ ...main, GITHUB_WORKFLOW_SHA: 'b'.repeat(40) }, event),
    null
  );
  assert.equal(policy({ ...pr, GITHUB_REF: main.GITHUB_REF }, event), null);
  for (const override of [
    { head: { repo: { full_name: 'fork/platform' } } },
    { user: { login: 'dependabot[bot]' } },
  ])
    assert.equal(
      policy(pr, {
        ...event,
        pull_request: { ...event.pull_request, ...override },
      }),
      null
    );
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turbo-snapshot-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const target = path.join(root, 'archive');
  fs.mkdirSync(source);
  fs.mkdirSync(target);
  const { privateKey: key, publicKey } = generateKeyPairSync('ed25519');
  const family = 'type-check';
  const scope = 'main';
  function write(hash, bytes = archive()) {
    fs.writeFileSync(path.join(source, hash + '.tar.zst'), bytes);
    fs.writeFileSync(path.join(source, hash + '-meta.json'), '{}');
  }
  return {
    write,
    save: { source, target, family, scope, key, code: 'code' },
    load: {
      source: target,
      target: path.join(root, 'cache'),
      family,
      scope,
      publicKey,
      code: 'code',
    },
  };
}
const a = 'a'.repeat(16);
const b = 'b'.repeat(16);
test('a signed task restores as a unit while an updated input has no matching entry', (t) => {
  const { write, save, load } = fixture(t);
  write(a);
  write(b, Buffer.concat([archive(), Buffer.alloc(entryBytes)]));
  assert.ok(pack({ ...save, limit: entryBytes }));
  assert.deepEqual(restore(load), new Set([a]));
  assert.equal(fs.existsSync(path.join(load.target, b + '.tar.zst')), false);
  assert.equal(fs.existsSync(path.join(load.target, a + '-meta.json')), true);
});
test('wrong key, family or damaged bytes leave the task cache untouched', (t) => {
  const { write, save, load } = fixture(t);
  write(a);
  write(b);
  pack(save);
  assert.throws(
    () =>
      restore({ ...load, publicKey: generateKeyPairSync('ed25519').publicKey }),
    /signature/
  );
  assert.throws(() => restore({ ...load, family: 'unit-tests-2' }), /scope/);
  fs.writeFileSync(path.join(save.target, b + '.tar.zst'), 'changed');
  assert.throws(() => restore(load), /entry/);
  assert.equal(fs.existsSync(load.target), false);
});
test('private snapshots exclude inherited results and cannot seed main or another PR', (t) => {
  const { write, save, load } = fixture(t);
  write(a);
  write(b);
  assert.ok(
    pack({ ...save, key: undefined, scope: 'pr-7', inherited: new Set([a]) })
  );
  assert.throws(() => restore(load));
  assert.throws(() => restore({ ...load, scope: 'pr-8' }), /scope/);
  assert.deepEqual(restore({ ...load, scope: 'pr-7' }), new Set([b]));
});
test('a snapshot expires and is bound to the code that produced it', (t) => {
  const { write, save, load } = fixture(t);
  write(a);
  const now = Date.now();
  assert.ok(pack({ ...save, now }));
  assert.throws(() => restore({ ...load, code: 'other' }), /code/);
  assert.throws(
    () => restore({ ...load, now: now + 73 * 60 * 60 * 1000 }),
    /Expired/
  );
  assert.throws(
    () => restore({ ...load, now: now - 60 * 60 * 1000 }),
    /Expired/
  );
  assert.equal(fs.existsSync(load.target), false);
  assert.ok(restore(load));
});

test('a failed restore leaves the task cache as it was', (t) => {
  const { write, save, load } = fixture(t);
  write(a);
  write(b);
  assert.ok(pack(save));
  fs.mkdirSync(load.target, { recursive: true });
  fs.writeFileSync(path.join(load.target, b + '-meta.json'), 'local');
  assert.throws(() => restore(load), /exist/i);
  assert.deepEqual(fs.readdirSync(load.target), [b + '-meta.json']);
  assert.deepEqual(fs.readdirSync(path.dirname(load.target)).sort(), [
    'archive',
    'cache',
    'source',
  ]);
});

test('only archives of plain files inside the workspace are signed', (t) => {
  const { write, save } = fixture(t);
  const file = path.join(save.source, a + '.tar.zst');
  for (const [bytes, safe] of [
    [archive('dist/a'), true],
    [archive('dist/a', 0, '2', 'b'), false],
    [archive('extended', 20, 'x'), false],
    [archive('long', 20, 'L'), false],
    [zstdCompressSync(zstdDecompressSync(archive()).subarray(0, -1)), false],
    [
      zstdCompressSync(
        Buffer.concat([zstdDecompressSync(archive()), Buffer.from('truncated')])
      ),
      false,
    ],
    [archive('../a'), false],
    [archive('/a'), false],
    [archive('dist/a', 0, '2', '../../a'), false],
    [archive('dist/a', 0, '2', '/etc/a'), false],
    [archive('dist/a', 0, '1', 'b'), false],
    [Buffer.from('not zstd'), false],
  ]) {
    write(a, bytes);
    assert.equal(safeArchive(file), safe);
  }
  assert.equal(pack(save), false);
  write(a, archive('a', 4096));
  assert.equal(safeArchive(file, 1024), false);
});

test('full hits and incomplete or linked files produce no new archive', (t) => {
  const { write, save } = fixture(t);
  write(a);
  fs.symlinkSync(a + '.tar.zst', path.join(save.source, b + '.tar.zst'));
  fs.writeFileSync(path.join(save.source, b + '-meta.json'), '{}');
  assert.equal(pack({ ...save, inherited: new Set([a]) }), false);
  assert.equal(fs.existsSync(path.join(save.target, 'index.json')), false);
});

test('only a queue targeting main may restore its signed baseline', () => {
  const queue = {
    ...main,
    GITHUB_EVENT_NAME: 'merge_group',
    GITHUB_REF: 'refs/heads/gh-readonly-queue/main/pr-7-123',
  };
  const group = { base_ref: 'refs/heads/main', base_sha: 'b'.repeat(40) };
  assert.equal(
    policy(queue, { repository: repo, merge_group: group }),
    'queue'
  );
  assert.equal(
    policy(queue, {
      repository: repo,
      merge_group: { ...group, base_ref: 'refs/heads/other' },
    }),
    null
  );
});

test('a separate main publisher signs staged bytes and the merge queue only restores them', (t) => {
  const { write, save, load } = fixture(t);
  write(a);
  const cwd = path.dirname(save.source);
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      {
        cwd,
      }
    );
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'fixture');
  assert.match(codeDigest(cwd), /^[a-f0-9]{64}$/);
  const candidate = path.join(cwd, '.turbo/candidate-type-check');
  fs.mkdirSync(candidate, { recursive: true });
  assert.ok(
    pack({ ...save, target: candidate, key: undefined, stageOnly: true })
  );
  assert.deepEqual(fs.readdirSync(candidate).sort(), [
    a + '-meta.json',
    a + '.tar.zst',
  ]);
  const env = {
    ...main,
    GITHUB_EVENT_PATH: path.join(cwd, 'event.json'),
    GITHUB_OUTPUT: path.join(cwd, 'result'),
    SNAPSHOT_PUBLIC_KEY: load.publicKey.export({ format: 'pem', type: 'spki' }),
    SNAPSHOT_FAMILY: 'type-check',
    RUNNER_TEMP: cwd,
  };
  const run = (phase, overrides = {}) => {
    fs.writeFileSync(env.GITHUB_OUTPUT, '');
    execFileSync(process.execPath, [require.resolve('./turbo-snapshot')], {
      cwd,
      env: { ...env, ...overrides, SNAPSHOT_PHASE: phase },
    });
    return fs.readFileSync(env.GITHUB_OUTPUT, 'utf8');
  };
  fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(event));
  const signing = {
    SNAPSHOT_SIGNING_KEY: save.key.export({ format: 'pem', type: 'pkcs8' }),
  };
  assert.equal(run('publish', { ...pr, ...signing }), '');
  assert.equal(run('publish'), '');
  assert.equal(run('publish', signing), 'ready=true\n');
  const queue = {
    GITHUB_EVENT_NAME: 'merge_group',
    GITHUB_REF: 'refs/heads/gh-readonly-queue/main/pr-7-123',
  };
  fs.writeFileSync(
    env.GITHUB_EVENT_PATH,
    JSON.stringify({
      repository: repo,
      merge_group: { base_ref: 'refs/heads/main', base_sha: main.GITHUB_SHA },
    })
  );
  assert.equal(
    run('plan', queue),
    'scope=queue\nbase=' + main.GITHUB_SHA + '\n'
  );
  run('restore', queue);
  assert.ok(fs.existsSync(path.join(cwd, '.turbo/cache', a + '.tar.zst')));
  assert.equal(run('save', queue), '');
  assert.equal(run('publish', { ...queue, ...signing }), '');
});

test('the baseline download verifies one bundle before writing it', async (t) => {
  const { download } = require('./turbo-snapshot-artifact');
  const { encode } = require('./turbo-snapshot-transfer');
  const { save, load, write } = fixture(t);
  write(a);
  assert.ok(pack(save));
  const bundle = encode(save.target).body;
  const root = path.dirname(save.source);
  const run = { head_branch: 'main', repository_id: 1, head_repository_id: 1 };
  const env = {
    GH_TOKEN: 'fixture',
    RUNNER_TEMP: root,
    SNAPSHOT_FAMILY: save.family,
    SNAPSHOT_PUBLIC_KEY: load.publicKey,
  };
  const send = (workflowRun) => async (url) =>
    url.endsWith('/zip')
      ? new Response('zip')
      : Response.json({
          artifacts: [{ id: 5, size_in_bytes: 1, workflow_run: workflowRun }],
        });
  const dir = path.join(root, 'baseline');
  for (const other of [
    { ...run, head_branch: 'feature' },
    { ...run, head_repository_id: 2 },
  ])
    assert.equal(await download(env, dir, send(other), () => bundle), false);
  const tampered = JSON.parse(bundle);
  tampered.files[0][1] = 'YWJj';
  await assert.rejects(
    download(env, dir, send(run), () => Buffer.from(JSON.stringify(tampered))),
    /Invalid snapshot entry/
  );
  assert.equal(fs.existsSync(dir), false);
  fs.writeFileSync(path.join(root, 'snapshot.json'), bundle);
  const zip = execFileSync('zip', ['-q', '-', 'snapshot.json'], { cwd: root });
  assert.ok(
    await download(env, dir, async (url) =>
      url.endsWith('/zip') ? new Response(zip) : send(run)(url)
    )
  );
  assert.deepEqual(restore({ ...load, source: dir }), new Set([a]));
});

test('only a hosted main attempt can transfer a verified snapshot, with no retries', async (t) => {
  const { transfer, encode } = require('./turbo-snapshot-transfer');
  const { save, load, write } = fixture(t);
  write(a);
  save.code = codeDigest();
  assert.ok(pack(save));
  fs.writeFileSync(
    path.join(save.target, 'snapshot.json'),
    encode(save.target).body
  );
  const env = {
    ...main,
    RUNNER_TEMP: path.dirname(save.source),
    GITHUB_RUN_NUMBER: '1000',
    SNAPSHOT_FIRST_RUN: '951',
    SNAPSHOT_START_UTC: new Date(Date.now() - 60000)
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z'),
    GITHUB_WORKFLOW_REF:
      repo.full_name + '/.github/workflows/type-check.yaml@refs/heads/main',
    RUNNER_ENVIRONMENT: 'github-hosted',
    GITHUB_RUN_ATTEMPT: '1',
    SNAPSHOT_FAMILY: save.family,
    SNAPSHOT_METHOD: 'PUT',
    SNAPSHOT_PUBLIC_KEY: load.publicKey,
    SNAPSHOT_TRANSFER: 'enabled',
    SNAPSHOT_ACCESS_ID: 'fixture',
    SNAPSHOT_ACCESS_SECRET: 'fixture',
    SNAPSHOT_WORKER_TOKEN: 'fixture',
  };
  let calls = 0;
  let payload;
  const send = async (url, req) => {
    calls++;
    assert.match(
      url,
      /^https:\/\/cache\.tuturuuu\.com\/v8\/artifacts\/[a-f0-9]{64}$/
    );
    assert.equal(req.redirect, 'error');
    assert.equal(req.headers.authorization, 'Bearer fixture');
    assert.equal(req.headers['CF-Access-Client-Secret'], 'fixture');
    if (req.method === 'PUT') {
      payload = req;
      return new Response(null, { status: 202 });
    }
    return new Response(payload.body, {
      headers: {
        'content-length': String(payload.body.length),
        'content-type': 'application/octet-stream',
        'x-artifact-tag': payload.headers['x-artifact-tag'],
      },
    });
  };
  for (const changes of [
    pr,
    { GITHUB_RUN_ATTEMPT: '2' },
    { SNAPSHOT_TRANSFER: '' },
    { SNAPSHOT_FIRST_RUN: '950' },
    { SNAPSHOT_FIRST_RUN: '1001' },
    { SNAPSHOT_START_UTC: '2000-01-01T00:00:00Z' },
    { SNAPSHOT_START_UTC: '' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { SNAPSHOT_ACCESS_SECRET: '' },
    { GITHUB_WORKFLOW_REF: 'other' },
    { SNAPSHOT_FAMILY: 'unit-tests-3' },
    { GITHUB_TRIGGERING_ACTOR: 'dependabot[bot]' },
  ]) {
    assert.equal(
      await transfer({ ...env, ...changes }, event, send, save.target),
      false
    );
  }
  assert.equal(calls, 0);
  const clock = Date.now();
  const mockClock = t.mock.method(Date, 'now', () => clock);
  const copy = fs.copyFileSync;
  const pause = t.mock.method(fs, 'copyFileSync', (...args) => {
    mockClock.mock.mockImplementation(() => clock + 86400000);
    return copy(...args);
  });
  assert.equal(await transfer(env, event, send, save.target), false);
  assert.equal(calls, 0);
  pause.mock.restore();
  mockClock.mock.restore();
  const outgoing = path.join(save.target, 'snapshot.json');
  const original = fs.readFileSync(outgoing);
  const altered = JSON.parse(original);
  altered.index.signature += ' ';
  fs.writeFileSync(outgoing, JSON.stringify(altered));
  await assert.rejects(
    transfer(env, event, send, save.target),
    /Invalid snapshot signature/
  );
  assert.equal(calls, 0);
  fs.writeFileSync(
    outgoing,
    JSON.stringify({ ...JSON.parse(original), extra: 'ignored' })
  );
  assert.ok(await transfer(env, event, send, save.target));
  assert.deepEqual(payload.body, original);
  const get = { ...env, SNAPSHOT_METHOD: 'GET' };
  assert.ok(await transfer(get, event, send, load.target));
  assert.equal(calls, 2);
  const entry = path.join(load.target, a + '.tar.zst');
  const bytes = fs.readFileSync(entry);
  const changed = JSON.parse(payload.body);
  changed.files[0][1] = 'YWJj';
  payload.body = Buffer.from(JSON.stringify(changed));
  await assert.rejects(
    transfer(get, event, send, load.target),
    /Invalid snapshot entry/
  );
  assert.deepEqual(fs.readFileSync(entry), bytes);
  assert.equal(calls, 3);
  assert.equal(
    await transfer(
      get,
      event,
      async () => {
        calls++;
        return new Response(null, { status: 403 });
      },
      load.target
    ),
    false
  );
  assert.equal(calls, 4);
  const missing = path.join(path.dirname(save.source), 'missing');
  assert.equal(
    await transfer(
      get,
      event,
      async () => new Response(null, { status: 503 }),
      missing
    ),
    false
  );
  await assert.rejects(
    transfer(
      get,
      event,
      async () => {
        throw new Error('unreachable');
      },
      missing
    ),
    /unreachable/
  );
  payload.headers['x-artifact-tag'] = 'wrong';
  await assert.rejects(
    transfer(get, event, send, missing),
    /Invalid snapshot signature/
  );
  assert.equal(fs.existsSync(missing), false);
});

test('repacking after 71 hours cannot renew an inherited task', (t) => {
  const { write, save, load } = fixture(t);
  const hour = 3600000;
  write(a);
  assert.ok(pack({ ...save, now: 0 }));
  const inherited = restore({ ...load, now: 71 * hour });
  write(b);
  const target = fs.mkdtempSync(save.target + '-next-');
  assert.ok(pack({ ...save, target, inherited, stageOnly: true }));
  assert.deepEqual(fs.readdirSync(target).sort(), [
    b + '-meta.json',
    b + '.tar.zst',
  ]);
  const signed = fs.mkdtempSync(save.target + '-signed-');
  assert.ok(pack({ ...save, source: target, target: signed, now: 71 * hour }));
  assert.throws(() => restore({ ...load, now: 73 * hour }), /Expired/);
  assert.deepEqual(
    restore({
      ...load,
      source: signed,
      target: load.target + '-new',
      now: 73 * hour,
    }),
    new Set([b])
  );
});

test('a failed directory exchange preserves existing entries', (t) => {
  const { save, load, write } = fixture(t);
  write(a);
  assert.ok(pack(save));
  fs.mkdirSync(load.target);
  const sentinel = path.join(load.target, 'existing');
  fs.writeFileSync(sentinel, 'old');
  const oldPath = process.env.PATH;
  t.mock.method(fs, 'renameSync', () => {
    throw new Error('rename failed');
  });
  try {
    process.env.PATH = load.target;
    assert.throws(() => restore(load), /rename failed|ENOENT/);
  } finally {
    process.env.PATH = oldPath;
  }
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(load.target), ['existing']);
});

test('unsigned additions must pass the same inner archive checks', (t) => {
  const { save, load, write } = fixture(t);
  write(a, archive('link', 0, '2', 'local'));
  assert.ok(pack({ ...save, stageOnly: true }));
  const files = {};
  for (const name of fs.readdirSync(save.target))
    files[name] = require('node:crypto')
      .createHash('sha256')
      .update(fs.readFileSync(path.join(save.target, name)))
      .digest('hex');
  const body = JSON.stringify({
    scope: 'pr-7',
    family: save.family,
    version,
    code: save.code,
    expires: Date.now() + 60000,
    files,
  });
  fs.writeFileSync(
    path.join(save.target, 'index.json'),
    JSON.stringify({ body })
  );
  assert.throws(() => restore({ ...load, scope: 'pr-7' }), /Incomplete/);
  assert.equal(fs.existsSync(load.target), false);
});

test('without strict digests every family requires an identical tree', (t) => {
  const { write, save, load } = fixture(t);
  const cwd = path.dirname(save.source);
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd }
    );
  git('init', '-q');
  git('commit', '--allow-empty', '-qm', 'base');
  const code = codeDigest(cwd);
  git('commit', '--allow-empty', '-qm', 'same tree');
  assert.equal(codeDigest(cwd), code);
  fs.mkdirSync(path.join(cwd, 'apps/other'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'apps/other/indirect.txt'), 'new');
  git('add', 'apps');
  git('commit', '-qm', 'other workspace');
  const changed = codeDigest(cwd);
  assert.notEqual(changed, code);
  write(a, archive('packages/fixture-pure/.turbo/turbo-test.log'));
  for (const family of ['unit-tests-0', 'type-check', 'app-web']) {
    const target = fs.mkdtempSync(save.target + '-');
    assert.ok(pack({ ...save, target, family, code }));
    const input = {
      ...load,
      source: target,
      target: load.target + family,
      family,
    };
    for (const different of [undefined, changed]) {
      assert.throws(
        () => restore({ ...input, code: different }),
        /code mismatch/
      );
      assert.equal(fs.existsSync(input.target), false);
    }
    assert.deepEqual(restore({ ...input, code }), new Set([a]));
  }
});

test('task jobs cannot read unrelated artifacts or retain checkout credentials', () => {
  const { readWorkflow } = require('./workflow-yaml-test-helper');
  for (const [file, ids] of [
    ['type-check.yaml', ['type-check', 'type-check-pr']],
    ['turbo-unit-tests.yaml', ['test-shards', 'test-shards-pr']],
    ['app-builds-affected.yaml', ['build']],
  ]) {
    const { jobs } = readWorkflow(file);
    for (const id of ids) {
      const job = jobs[id];
      assert.equal(job.permissions.actions, undefined);
      assert.equal(
        job.steps.find((step) => step.uses?.startsWith('actions/checkout@'))
          .with['persist-credentials'],
        false
      );
      assert.ok(job.needs.includes('fetch-snapshots'));
    }
    const fetchJob = jobs['fetch-snapshots'];
    assert.equal(fetchJob.permissions.actions, 'read');
    assert.equal(fetchJob.steps[0].with.ref, 'refs/heads/main');
    // Each has its own switch, so that none turns on another.
    const switches = {
      'type-check.yaml': 'TURBO_TYPE_CHECK_SNAPSHOT_PUBLIC_KEY',
      'turbo-unit-tests.yaml': 'TURBO_UNIT_TEST_PUBLIC_KEY',
    };
    const name = switches[file] ?? 'TURBO_SNAPSHOT_PUBLIC_KEY';
    assert.ok(fetchJob.if.includes(`vars.${name} != ''`));
  }
});

test('expanded archives share one limit before any entry is installed', (t) => {
  const { save, load, write } = fixture(t);
  for (let i = 0; i < 16; i++)
    write(i.toString(16).repeat(16), archive('out', 65536));
  assert.ok(pack(save));
  assert.throws(
    () => restore({ ...load, expandedLimit: 1024 * 1024 }),
    /Incomplete snapshot/
  );
  assert.equal(fs.existsSync(load.target), false);
});

test('failed cleanup after exchange leaves no active cache for the next task', (t) => {
  const { save, load, write } = fixture(t);
  write(a);
  assert.ok(pack(save));
  fs.mkdirSync(load.target);
  fs.writeFileSync(path.join(load.target, 'old'), 'old');
  const remove = fs.rmSync;
  const mock = t.mock.method(fs, 'rmSync', (file, options) => {
    if (file.startsWith(load.target + '-staged-'))
      throw new Error('cleanup failed');
    remove(file, options);
  });
  try {
    assert.throws(() => restore(load), /cleanup failed/);
    assert.equal(fs.existsSync(load.target), false);
  } finally {
    mock.mock.restore();
  }
});
