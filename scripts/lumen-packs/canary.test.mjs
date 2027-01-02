import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import { workers } from './build.mjs';
import { ZIP } from './canary.mjs';
import worker from './canary.worker.mjs';

const base = 'https://tuturuuu.com/desktop/canary/';
const LIST = 'latest/releases.json';
const FILE = `1.2.3/${ZIP}`;
const Authorization = 'Bearer made.up.token';
const data = new Map([
  ['current/releases.json', '{"currentRelease":"1.2.3"}'],
  [`fixed/${FILE}`, 'canary-zip'],
]);

/** Records each read, so a refusal can be shown to come before any. */
function bucket() {
  const reads = [];
  const CANARY = {
    async head(key) {
      reads.push(key);
      const body = data.get(key);
      return body && { etag: body, httpEtag: '"test"', size: body.length };
    },
    async get(key, { range } = {}) {
      reads.push(key);
      const body = data.get(key);
      const { offset = 0, length = body.length } = range ?? {};
      return { body: body.slice(offset, offset + length) };
    },
  };
  return { reads, env: { CANARY } };
}

/** The website's answers in turn. The last one stays. */
function website(...answers) {
  return mock.method(globalThis, 'fetch', async () => {
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (next instanceof Error) throw next;
    return next instanceof Response
      ? next.clone()
      : new Response(null, { status: next });
  }).mock;
}

const ask = (env, path, { headers = { Authorization }, ...init } = {}) =>
  worker.fetch(new Request(new URL(path, base), { headers, ...init }), env);

const isPrivate = (response) =>
  assert.match(response.headers.get('Cache-Control'), /^private, no-store/u);

afterEach(() => mock.restoreAll());

test('asks the website again for the list, the file and each part of it', async () => {
  const { env } = bucket();
  const site = website(204);
  const list = await ask(env, LIST);
  assert.equal(await list.text(), data.get('current/releases.json'));
  const file = await ask(env, FILE);
  assert.equal(file.headers.get('Content-Type'), 'application/zip');
  assert.equal(await file.text(), 'canary-zip');
  const part = await ask(env, FILE, {
    headers: { Authorization, Range: 'bytes=7-' },
  });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'zip');
  const head = await ask(env, FILE, { method: 'HEAD' });
  assert.equal(head.headers.get('Content-Length'), '10');
  const same = await ask(env, FILE, {
    headers: { Authorization, 'If-None-Match': '"test"' },
  });
  assert.equal(same.status, 304);
  for (const response of [list, file, part, head, same]) isPrivate(response);
  assert.equal(site.callCount(), 5);
});

test('sends the website the token, its own name and nothing else of the request', async () => {
  const { env } = bucket();
  const site = website(204);
  await ask(env, LIST, {
    headers: {
      Authorization,
      Cookie: 'made-up=1',
      'X-Forwarded-For': '192.0.2.1',
      'User-Agent': 'test',
    },
  });
  const [url, init] = site.calls[0].arguments;
  assert.equal(url, 'https://tuturuuu.com/api/v1/desktop/canary-access');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.body, undefined);
  assert.deepEqual(init.headers, {
    Authorization,
    'User-Agent': 'Tuturuuu-Desktop-Canary/1',
  });
});

test('only a clear yes opens a file', async () => {
  for (const [answer, status] of [
    [401, 401],
    [403, 403],
    [200, 503],
    [302, 503],
    [404, 503],
    [429, 503],
    [500, 503],
    [new Error('made up'), 503],
  ]) {
    for (const path of [LIST, FILE]) {
      for (const method of ['GET', 'HEAD']) {
        const { env, reads } = bucket();
        website(answer);
        const response = await ask(env, path, { method });
        assert.equal(response.status, status, `${answer} ${method} ${path}`);
        assert.equal(await response.text(), '');
        isPrivate(response);
        assert.deepEqual(reads, []);
        mock.restoreAll();
      }
    }
  }
});

test('a missing second step asks to sign in, not to give up', async () => {
  const { env, reads } = bucket();
  const guard = (assurance) =>
    new Response('{"code":"MFA_REQUIRED"}', {
      status: 403,
      headers: { 'X-Tuturuuu-Auth-Assurance': assurance },
    });
  website(guard('required'), guard('other'));
  const first = await ask(env, FILE);
  assert.equal(first.status, 401);
  assert.equal(await first.text(), '');
  assert.equal((await ask(env, FILE)).status, 403);
  assert.deepEqual(reads, []);
});

test('access that ends counts from the next request', async () => {
  const { env } = bucket();
  website(204, 403);
  assert.equal((await ask(env, LIST)).status, 200);
  assert.equal((await ask(env, FILE)).status, 403);
});

test('without a token nobody is asked and nothing is read', async () => {
  const { env, reads } = bucket();
  const site = website(204);
  for (const headers of [
    {},
    { Cookie: 'made-up=1' },
    { Authorization: 'Basic made.up.token' },
    { Authorization: 'Bearer made-up' },
    { Authorization: `${Authorization}, ${Authorization}` },
    { Authorization: `Bearer made.up.${'a'.repeat(9000)}` },
  ]) {
    const response = await ask(env, FILE, { headers });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('WWW-Authenticate'), 'Bearer');
    isPrivate(response);
  }
  assert.equal(site.callCount(), 0);
  assert.deepEqual(reads, []);
});

test('a version that is missing is told only to people with access', async () => {
  const { env } = bucket();
  website(403, 204);
  assert.equal((await ask(env, `9.9.9/${ZIP}`)).status, 403);
  assert.equal((await ask(env, `9.9.9/${ZIP}`)).status, 404);
});

test('other addresses and methods are refused before the website is asked', async () => {
  const { env, reads } = bucket();
  const site = website(204);
  for (const path of [
    '',
    'latest.json',
    'current/releases.json',
    `${LIST}?token=1`,
    `01.2.3/${ZIP}`,
    `1.2.3/${ZIP}/extra`,
    '1.2.3/Tuturuuu-Nightly-macos-arm64.zip',
    '/desktop/nightly/latest/releases.json',
    `http://tuturuuu.com/desktop/canary/${LIST}`,
    `https://example.org/desktop/canary/${LIST}`,
  ])
    assert.equal((await ask(env, path)).status, 404, path);
  for (const method of ['POST', 'PUT', 'DELETE'])
    assert.equal((await ask(env, LIST, { method })).status, 405);
  assert.equal(site.callCount(), 0);
  assert.deepEqual(reads, []);
});

test('the Worker reads one bucket, keeps no logs and reaches the live website', () => {
  const { canary } = workers;
  assert.deepEqual(canary.env, {
    CANARY: { type: 'r2', name: 'tuturuuu-desktop-canary' },
  });
  assert.deepEqual(canary.compatibilityFlags, ['global_fetch_strictly_public']);
  assert.equal(canary.observability.enabled, false);
  assert.equal(canary.workersDev, false);
  assert.equal(canary.previewUrls, false);
  for (const [name, { compatibilityFlags }] of Object.entries(workers))
    if (name !== 'canary') assert.deepEqual(compatibilityFlags, []);
});
