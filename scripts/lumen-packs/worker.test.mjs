import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describe, readRange } from './files.mjs';
import worker from './worker.mjs';

const SHA = 'a'.repeat(64);
const ZIP = `hotel/4/${SHA}.zip`;
const BASE = 'https://tuturuuu.com/lumen/packs/';

/** Holds files like an R2 binding and fails on anything but a read. */
function fixture(entries) {
  const files = new Map(Object.entries(entries));
  const calls = [];
  const open = (key) => {
    const content = files.get(key);
    const etag = `etag-${content}`;
    return { etag, httpEtag: `"${etag}"`, size: content?.length, content };
  };
  const PACKS = new Proxy(
    {
      head: async (key) => {
        calls.push(`head ${key}`);
        return files.has(key) ? open(key) : null;
      },
      get: async (key, { onlyIf, range }) => {
        calls.push(`get ${key}`);
        const { content, ...object } = open(key);
        if (onlyIf.etagMatches !== object.etag) return object;
        const { offset = 0, length = content.length } = range ?? {};
        return {
          ...object,
          body: new Response(content.slice(offset, offset + length)).body,
        };
      },
    },
    {
      get(target, name) {
        assert.ok(Object.hasOwn(target, name), `unexpected ${String(name)}`);
        return target[name];
      },
    }
  );
  const ask = (path, headers = {}, method = 'GET') =>
    worker.fetch(new Request(new URL(path, BASE), { method, headers }), {
      PACKS,
    });
  return { ask, calls, files };
}

test('only the published path forms have a file behind them', () => {
  assert.deepEqual(describe(ZIP), {
    key: `fixed/${ZIP}`,
    type: 'application/zip',
    cache: 'public, max-age=31536000, immutable, no-transform',
    sha256: SHA,
  });
  assert.equal(describe(`city-hall/4.1.0/${SHA}.webp`).type, 'image/webp');
  assert.equal(describe('catalogue/12.json').key, 'fixed/catalogue/12.json');
  assert.equal(
    describe('catalogue/12.json.sig').type,
    'text/plain; charset=utf-8'
  );
  assert.deepEqual(describe('catalogue/latest.json'), {
    key: 'current/catalogue/latest.json',
    type: 'application/json',
    cache: 'public, max-age=300, no-transform',
  });
  for (const path of [
    '',
    'catalogue/',
    'catalogue/0.json',
    'catalogue/01.json',
    'catalogue/latest.json.sig',
    'catalogue/latest.json/',
    'fixed/catalogue/1.json',
    'hotel/',
    `hotel/${SHA}.zip`,
    `Hotel/4/${SHA}.zip`,
    `-hotel/4/${SHA}.zip`,
    `hotel--a/4/${SHA}.zip`,
    `${'a'.repeat(41)}/4/${SHA}.zip`,
    `hotel/v4/${SHA}.zip`,
    `hotel/4.1.0.0/${SHA}.zip`,
    `hotel/4/${SHA.toUpperCase()}.zip`,
    `hotel/4/${SHA.slice(1)}.zip`,
    `hotel/4/${SHA}.pdf`,
    `hotel/4/${SHA}.zip\n`,
    `hotel/4/${SHA}.zip/x`,
    `x/hotel/4/${SHA}.zip`,
    `hotel%2F4/${SHA}.zip`,
  ])
    assert.equal(describe(path), null, path);
});

test('other paths, protocols and methods never reach the bucket', async () => {
  const { ask, calls } = fixture({ [`fixed/${ZIP}`]: 'pack' });
  for (const path of [
    '.',
    'hotel/4/',
    '/lumen/packsx',
    '/lumen',
    '%2e%2e/x',
    `/aaaaa/bbbbb/${ZIP}`,
  ]) {
    const response = await ask(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
  assert.equal(
    (await ask(`http://tuturuuu.com/lumen/packs/${ZIP}`)).status,
    404
  );
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const response = await ask(ZIP, {}, method);
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('Allow'), 'GET, HEAD');
  }
  assert.deepEqual(calls, []);
});

test('a file is sent whole with its fixed headers', async () => {
  const { ask } = fixture({ [`fixed/${ZIP}`]: '0123456789' });
  const response = await ask(ZIP);
  assert.equal(response.status, 200);
  assert.deepEqual(Object.fromEntries(response.headers), {
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=31536000, immutable, no-transform',
    'content-length': '10',
    'content-type': 'application/zip',
    etag: '"etag-0123456789"',
    'x-content-type-options': 'nosniff',
  });
  assert.equal(await response.text(), '0123456789');
  const head = await ask(ZIP, { Range: 'bytes=0-1' }, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('Content-Length'), '10');
  assert.equal(await head.text(), '');
});

test('a missing file is not found and not cached', async () => {
  const response = await fixture({}).ask(ZIP);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('ranges follow the size of the file', () => {
  const part = (offset, length) => ({ offset, length });
  for (const [header, expected] of [
    [null, null],
    ['bytes=0-0', part(0, 1)],
    ['bytes=2-4', part(2, 3)],
    ['Bytes=8-', part(8, 2)],
    ['bytes=8-99', part(8, 2)],
    ['bytes=-3', part(7, 3)],
    ['bytes=-99', part(0, 10)],
    ['bytes=10-', false],
    ['bytes=99999999999999999999-', false],
    ['bytes=-0', false],
    ['bytes=4-2', null],
    ['bytes=-', null],
    ['bytes=0-1,3-4', null],
    ['bytes=a-b', null],
    ['items=0-1', null],
  ])
    assert.deepEqual(readRange(header, 10), expected, String(header));
  assert.equal(readRange('bytes=0-', 0), false);
});

test('one range is answered with exactly those bytes', async () => {
  const { ask } = fixture({ [`fixed/${ZIP}`]: '0123456789' });
  const part = await ask(ZIP, { Range: 'bytes=2-4' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), 'bytes 2-4/10');
  assert.equal(part.headers.get('Content-Length'), '3');
  assert.equal(await part.text(), '234');
  const outside = await ask(ZIP, { Range: 'bytes=10-' });
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get('Content-Range'), 'bytes */10');
});

test('If-Range continues only the same file', async () => {
  const { ask } = fixture({ [`fixed/${ZIP}`]: '0123456789' });
  const ask206 = (value) => ask(ZIP, { Range: 'bytes=5-', 'If-Range': value });
  assert.equal((await ask206('"etag-0123456789"')).status, 206);
  for (const value of [
    '"other"',
    'W/"etag-0123456789"',
    'Thu, 24 Dec 2026 00:00:00 GMT',
  ]) {
    const response = await ask206(value);
    assert.equal(response.status, 200, value);
    assert.equal(await response.text(), '0123456789');
  }
});

test('an unchanged file is not sent again', async () => {
  const { ask } = fixture({ 'current/catalogue/latest.json': '{"number":1}' });
  const path = 'catalogue/latest.json';
  const etag = (await ask(path)).headers.get('ETag');
  for (const value of [etag, `W/${etag}`, `"x", ${etag}`, '*']) {
    const response = await ask(path, { 'If-None-Match': value });
    assert.equal(response.status, 304, value);
    assert.equal(
      response.headers.get('Cache-Control'),
      'public, max-age=300, no-transform'
    );
  }
  assert.equal((await ask(path, { 'If-None-Match': '"x"' })).status, 200);
});

test('a file that changes between two reads is not mixed', async () => {
  const { ask, files } = fixture({ 'current/catalogue/latest.json': 'old' });
  const { get } = files;
  let reads = 0;
  files.get = (key) => (++reads > 1 ? 'newer' : get.call(files, key));
  const response = await ask('catalogue/latest.json');
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('a bucket failure says nothing about its cause', async () => {
  const failing = async () => {
    throw new Error('private detail');
  };
  const response = await worker.fetch(new Request(BASE + ZIP), {
    PACKS: { head: failing, get: failing },
  });
  assert.equal(response.status, 503);
  assert.equal(await response.text(), '');
});
