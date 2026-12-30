const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { zstdCompressSync } = require('node:zlib');
const { codeDigest, pack } = require('./turbo-snapshot');
const { identityToken, newest, upload } = require('./turbo-snapshot-store');
const { decode, encode, transfer } = require('./turbo-snapshot-transfer');

const entry = 'a'.repeat(16);
const runId = 52_000_000_000;
const repo = 'tutur3u/platform';
const event = { repository: { full_name: repo } };
const identity = 'https://run.actions.githubusercontent.com/token?api=1';
const cache = 'https://cache.tuturuuu.com/v1/snapshots/type-check';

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

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const source = path.join(root, 'cache');
  const outgoing = path.join(root, 'outgoing');
  fs.mkdirSync(source);
  fs.mkdirSync(outgoing);
  fs.writeFileSync(path.join(source, entry + '.tar.zst'), archive());
  fs.writeFileSync(path.join(source, entry + '-meta.json'), '{}');
  assert.ok(
    pack({
      source,
      target: outgoing,
      family: 'type-check',
      scope: 'main',
      key: privateKey,
      code: codeDigest(),
      origin: { run: runId, commit: 'a'.repeat(40) },
    })
  );
  const bundle = encode(outgoing);
  fs.writeFileSync(path.join(outgoing, 'snapshot.json'), bundle.body);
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
    GITHUB_RUN_NUMBER: '1000',
    GITHUB_RUN_ATTEMPT: '1',
    RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_TEMP: root,
    ACTIONS_ID_TOKEN_REQUEST_URL: identity,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
    SNAPSHOT_FIRST_RUN: '951',
    SNAPSHOT_START_UTC: new Date(Date.now() - 60000)
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z'),
    SNAPSHOT_FAMILY: 'type-check',
    SNAPSHOT_METHOD: 'PUT',
    SNAPSHOT_PUBLIC_KEY: publicKey,
    SNAPSHOT_TRANSFER: 'enabled',
    SNAPSHOT_ACCESS_ID: 'access-id',
    SNAPSHOT_ACCESS_SECRET: 'access-secret',
  };
  return { root, outgoing, bundle, env, incoming: path.join(root, 'incoming') };
}

// Answers like GitHub's token service and the cache Worker.
function service() {
  const state = { calls: [], run: runId, status: 201, headers: {} };
  state.send = async (url, options) => {
    state.calls.push((options.method ?? 'TOKEN') + ' ' + new URL(url).hostname);
    assert.equal(options.redirect, 'error');
    if (new URL(url).hostname !== 'cache.tuturuuu.com') {
      assert.equal(
        url,
        identity +
          '&audience=' +
          encodeURIComponent('https://cache.tuturuuu.com')
      );
      assert.equal(options.headers.authorization, 'Bearer request-token');
      return Response.json({ value: 'head.body.signature' });
    }
    assert.equal(url, cache);
    assert.equal(options.headers.authorization, 'Bearer head.body.signature');
    assert.equal(options.headers['CF-Access-Client-Secret'], 'access-secret');
    if (options.method === 'PUT') {
      if (state.status === 201) {
        state.body = options.body;
        state.tag = options.headers['x-artifact-tag'];
      }
      return new Response(null, {
        status: state.status,
        headers: state.headers,
      });
    }
    if (!state.body) return new Response(null, { status: 404 });
    return new Response(state.body, {
      headers: {
        'content-length': String(state.body.length),
        'content-type': 'application/octet-stream',
        'x-artifact-tag': state.tag,
        'x-snapshot-run': String(state.run),
      },
    });
  };
  return state;
}

test('only the first hosted main attempt inside the window sends anything', async (t) => {
  const { env, outgoing } = fixture(t);
  const store = service();
  for (const changes of [
    { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/7/merge' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_WORKFLOW_REF: 'other' },
    { GITHUB_TRIGGERING_ACTOR: 'dependabot[bot]' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { SNAPSHOT_TRANSFER: '' },
    { SNAPSHOT_FIRST_RUN: '950' },
    { SNAPSHOT_FIRST_RUN: '1001' },
    { SNAPSHOT_START_UTC: '2000-01-01T00:00:00Z' },
    { SNAPSHOT_START_UTC: '' },
    { SNAPSHOT_FAMILY: 'unit-tests-3' },
    { SNAPSHOT_ACCESS_SECRET: '' },
    { ACTIONS_ID_TOKEN_REQUEST_URL: '' },
  ])
    assert.equal(
      await transfer({ ...env, ...changes }, event, store.send, outgoing),
      false,
      JSON.stringify(changes)
    );
  assert.deepEqual(store.calls, []);
});

test('a window that closes during preparation sends nothing', async (t) => {
  const { env, outgoing } = fixture(t);
  const store = service();
  const start = Date.now();
  const clock = t.mock.method(Date, 'now', () => start);
  const copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (...args) => {
    clock.mock.mockImplementation(() => start + 86_400_000);
    return copy(...args);
  });
  assert.equal(await transfer(env, event, store.send, outgoing), false);
  assert.deepEqual(store.calls, []);
});

test('a verified snapshot goes out once and returns unchanged', async (t) => {
  const { env, outgoing, incoming, bundle } = fixture(t);
  const store = service();
  const file = path.join(outgoing, 'snapshot.json');
  const altered = JSON.parse(bundle.body);
  altered.index.signature += ' ';
  fs.writeFileSync(file, JSON.stringify(altered));
  await assert.rejects(
    transfer(env, event, store.send, outgoing),
    /Invalid snapshot signature/
  );
  assert.deepEqual(store.calls, []);

  // Only the signed manifest and its files leave the machine.
  fs.writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(bundle.body), extra: 'ignored' })
  );
  assert.ok(await transfer(env, event, store.send, outgoing));
  assert.deepEqual(store.body, bundle.body);
  const get = { ...env, SNAPSHOT_METHOD: 'GET' };
  assert.ok(await transfer(get, event, store.send, incoming));
  assert.deepEqual(
    fs.readFileSync(path.join(incoming, 'snapshot.json')),
    bundle.body
  );
  assert.deepEqual(store.calls, [
    'TOKEN run.actions.githubusercontent.com',
    'PUT cache.tuturuuu.com',
    'TOKEN run.actions.githubusercontent.com',
    'GET cache.tuturuuu.com',
  ]);
});

test('damaged or misnamed answers never replace a baseline', async (t) => {
  const { env, outgoing, incoming, bundle } = fixture(t);
  const store = service();
  const get = { ...env, SNAPSHOT_METHOD: 'GET' };
  assert.equal(await transfer(get, event, store.send, incoming), false);
  assert.ok(await transfer(env, event, store.send, outgoing));
  assert.ok(await transfer(get, event, store.send, incoming));
  const kept = fs.readFileSync(path.join(incoming, entry + '.tar.zst'));

  const changed = JSON.parse(bundle.body);
  changed.files[0][1] = 'YWJj';
  store.body = Buffer.from(JSON.stringify(changed));
  await assert.rejects(
    transfer(get, event, store.send, incoming),
    /Invalid snapshot entry/
  );
  store.body = bundle.body;
  store.tag = 'wrong';
  await assert.rejects(
    transfer(get, event, store.send, incoming),
    /Invalid snapshot signature/
  );
  store.tag = bundle.tag;
  store.run = runId + 1;
  assert.equal(await transfer(get, event, store.send, incoming), false);
  store.run = runId;
  assert.equal(
    await transfer(
      {
        ...get,
        GITHUB_SHA: 'b'.repeat(40),
        GITHUB_WORKFLOW_SHA: 'b'.repeat(40),
      },
      event,
      store.send,
      incoming
    ),
    false
  );
  // A correctly signed snapshot of another run is refused as well.
  assert.throws(
    () =>
      decode(
        bundle.body,
        bundle.tag,
        incoming,
        'type-check',
        env.SNAPSHOT_PUBLIC_KEY,
        runId + 1
      ),
    /Invalid snapshot scope/
  );
  await assert.rejects(
    transfer(
      get,
      event,
      async () => {
        throw new Error('unreachable');
      },
      incoming
    ),
    /unreachable/
  );
  assert.deepEqual(
    fs.readFileSync(path.join(incoming, entry + '.tar.zst')),
    kept
  );
});

test('an older run is a normal answer, a refusal is not retried', async (t) => {
  const { env, bundle } = fixture(t);
  const store = service();
  store.status = 409;
  store.headers = { 'x-turbo-cache-denied': 'not-newer' };
  assert.equal(await upload(env, bundle.body, bundle.tag, store.send), 'older');
  store.status = 503;
  store.headers = { 'x-turbo-cache-denied': 'fenced' };
  assert.equal(
    await upload(env, bundle.body, bundle.tag, store.send),
    'refused'
  );
  assert.equal(store.calls.filter((c) => c.startsWith('PUT')).length, 2);
});

test('answers with a wrong size, type or run are no snapshot', async (t) => {
  const { env } = fixture(t);
  const good = {
    'content-length': '3',
    'content-type': 'application/octet-stream',
    'x-snapshot-run': '5',
  };
  const answer = (headers) => async (url) =>
    url === cache
      ? new Response('abc', { headers: { ...good, ...headers } })
      : Response.json({ value: 'a.b.c' });
  assert.equal((await newest(env, answer({}))).run, 5);
  for (const headers of [
    { 'content-length': '0' },
    { 'content-length': String(97 * 1024 * 1024) },
    { 'content-type': 'text/html' },
    { 'x-snapshot-run': '' },
    { 'x-snapshot-run': '-1' },
  ])
    assert.equal(await newest(env, answer(headers)), null);
  await assert.rejects(newest(env, answer({ 'content-length': '2' })));
  await assert.rejects(newest(env, answer({ 'content-length': '4' })));
});

test('the request token goes only to GitHub', async () => {
  let calls = 0;
  const send = async () => {
    calls++;
    return Response.json({ value: 'not a token' });
  };
  const env = { ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token' };
  for (const url of [
    'http://run.actions.githubusercontent.com/',
    'https://example.com/',
    'https://actions.githubusercontent.com.example.com/',
  ])
    await assert.rejects(
      identityToken({ ...env, ACTIONS_ID_TOKEN_REQUEST_URL: url }, 'a', send),
      /No GitHub identity/
    );
  assert.equal(calls, 0);
  await assert.rejects(
    identityToken(
      { ...env, ACTIONS_ID_TOKEN_REQUEST_URL: identity },
      'a',
      send
    ),
    /No GitHub identity/
  );
  assert.equal(calls, 1);
});
