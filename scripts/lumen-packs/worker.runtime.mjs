// Runs the built Worker in workerd with a local bucket:
//   node --test scripts/lumen-packs/worker.runtime.mjs
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createLoopbackTlsFixture } from '../ci/fixtures/native-loopback-tls.mjs';
import { build, workers } from './build.mjs';
import { describe } from './files.mjs';

const require = createRequire(
  new URL('../../apps/fleet-status/package.json', import.meta.url)
);
const { convertV4MiniflareOptions, Miniflare } = await import(
  pathToFileURL(require.resolve('miniflare')).href
);
const content = randomBytes(100_000_000);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const ZIP = `hotel/4/${sha256(content)}.zip`;
const YEAR = 'public, max-age=31536000, immutable, no-transform';
let directory;
let httpsKey;
let ca;
let runtime;
let address;

/** Starts one built Worker with an empty local bucket. */
async function start(which, binding, folder = which) {
  const output = await build(which, join(directory, folder));
  const { compatibilityDate, manifest } = workers[which];
  return new Miniflare(
    convertV4MiniflareOptions({
      modules: await Promise.all(
        Object.keys(manifest.modules).map(async (path) => ({
          type: 'ESModule',
          path,
          contents: await readFile(
            join(output, 'workers/default/bundle', path),
            'utf8'
          ),
        }))
      ),
      compatibilityDate,
      r2Buckets: [binding],
      https: true,
      httpsKey,
      httpsCert: ca,
      host: '127.0.0.1',
      telemetry: { enabled: false },
    })
  );
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'lumen-packs-runtime-'));
  const tls = await createLoopbackTlsFixture(directory);
  httpsKey = await readFile(tls.httpsKeyPath, 'utf8');
  ca = tls.ca;
  runtime = await start('packs', 'PACKS');
  address = await runtime.ready;
  const bucket = await runtime.getR2Bucket('PACKS');
  await bucket.put(describe(ZIP).key, content);
  for (const name of ['1.json', '1.json.sig', 'latest.json'])
    await bucket.put(
      describe(`catalogue/${name}`).key,
      `{"number": 1, "text": "${'a'.repeat(4000)}"}`
    );
});

after(async () => {
  await runtime?.dispose();
  await rm(directory, { recursive: true });
});

/** Reads the answer as it is sent, without a client changing its headers. */
const ask = (
  path,
  headers = {},
  method = 'GET',
  to = address,
  at = '/lumen/packs/'
) =>
  new Promise((done, fail) => {
    request(
      {
        host: to.hostname,
        port: to.port,
        path: `${at}${path}`,
        method,
        // Trust only the certificate of this run, and check it against the address.
        ca,
        servername: '',
        headers: { Host: 'tuturuuu.com', ...headers },
      },
      async (response) =>
        done({
          status: response.statusCode,
          headers: response.headers,
          body: await buffer(response),
        })
    )
      .on('error', fail)
      .end();
  });

test('the largest file arrives whole, with its length', async () => {
  const { status, headers, body } = await ask(ZIP, {
    'Accept-Encoding': 'gzip, br',
  });
  assert.equal(status, 200);
  assert.equal(headers['content-length'], '100000000');
  assert.equal(headers['content-type'], 'application/zip');
  assert.equal(headers['cache-control'], YEAR);
  assert.equal(headers['content-encoding'], undefined);
  assert.equal(headers['set-cookie'], undefined);
  assert.match(headers.etag, /^"[^"]+"$/u);
  assert.equal(sha256(body), sha256(content));
});

test('HEAD gives the length without a body', async () => {
  const { status, headers, body } = await ask(ZIP, {}, 'HEAD');
  assert.equal(status, 200);
  assert.equal(headers['content-length'], '100000000');
  assert.equal(body.length, 0);
});

test('a broken download can continue', async () => {
  const { etag } = (await ask(ZIP, {}, 'HEAD')).headers;
  for (const [range, start, end] of [
    ['bytes=0-0', 0, 1],
    ['bytes=60000000-', 60_000_000, 100_000_000],
    ['bytes=-5', 99_999_995, 100_000_000],
  ]) {
    const part = await ask(ZIP, { Range: range, 'If-Range': etag });
    assert.equal(part.status, 206, range);
    assert.equal(part.headers['content-length'], String(end - start));
    assert.equal(
      part.headers['content-range'],
      `bytes ${start}-${end - 1}/100000000`
    );
    assert.ok(part.body.equals(content.subarray(start, end)));
  }
  const outside = await ask(ZIP, { Range: 'bytes=100000000-' });
  assert.equal(outside.status, 416);
  assert.equal(outside.headers['content-range'], 'bytes */100000000');
  const changed = await ask(ZIP, { Range: 'bytes=5-', 'If-Range': '"x"' });
  assert.equal(changed.status, 200);
});

test('catalogues are read, and nothing else is', async () => {
  for (const [name, type, cache] of [
    ['1.json', 'application/json', YEAR],
    ['1.json.sig', 'text/plain; charset=utf-8', YEAR],
    ['latest.json', 'application/json', 'public, max-age=300, no-transform'],
  ]) {
    const { status, headers } = await ask(`catalogue/${name}`);
    assert.equal(status, 200, name);
    assert.equal(headers['content-type'], type);
    assert.equal(headers['cache-control'], cache);
    const again = await ask(`catalogue/${name}`, {
      'If-None-Match': headers.etag,
    });
    assert.equal(again.status, 304);
  }
  for (const path of [
    '',
    'catalogue/',
    'catalogue/2.json',
    'fixed/',
    ZIP + 'x',
  ])
    assert.equal((await ask(path)).status, 404, path);
  assert.equal((await ask(ZIP, {}, 'DELETE')).status, 405);
  assert.equal((await ask(ZIP, {}, 'HEAD')).status, 200);
});

test('the download link leads to the newest disk image', async () => {
  const downloads = await start('downloads', 'DOWNLOADS');
  try {
    const to = await downloads.ready;
    const from = (path, method = 'GET') =>
      ask(path, {}, method, to, '/lumen/download/');
    const link = 'latest/Lumen-macos-arm64.dmg';
    assert.equal((await from(link)).status, 503);
    const bucket = await downloads.getR2Bucket('DOWNLOADS');
    await bucket.put('current/latest-2.json', '{"version":"0.6.1"}');
    await bucket.put('fixed/0.6.1/Lumen-macos-arm64.dmg', 'image');
    for (const method of ['GET', 'HEAD']) {
      const { status, headers, body } = await from(link, method);
      assert.equal(status, 302);
      assert.equal(
        headers.location,
        '/lumen/download/0.6.1/Lumen-macos-arm64.dmg'
      );
      assert.equal(
        headers['cache-control'],
        'public, max-age=300, no-transform'
      );
      assert.equal(body.length, 0);
    }
    const file = await from('0.6.1/Lumen-macos-arm64.dmg');
    assert.equal(file.status, 200);
    assert.equal(file.headers['content-type'], 'application/x-apple-diskimage');
    assert.equal(String(file.body), 'image');
    assert.equal((await from('0.6.1/VERSION')).status, 404);
  } finally {
    await downloads.dispose();
  }
});

test('the newest desktop app arrives whole without a redirect', async () => {
  const desktop = await start('desktop', 'DESKTOP');
  try {
    const to = await desktop.ready;
    const from = (path, method = 'GET', headers = {}) =>
      ask(path, headers, method, to, '/desktop/download/');
    const zip = 'Tuturuuu-macos-arm64.zip';
    const none = await from('latest.json');
    assert.equal(none.status, 200);
    assert.equal(String(none.body), '{"version":null}');
    assert.equal((await from(`latest/${zip}`)).status, 404);
    const bucket = await desktop.getR2Bucket('DESKTOP');
    await bucket.put(`fixed/0.1.9/${zip}`, content);
    await bucket.put('current/latest.json', '{"version":"0.1.9"}');
    for (const [path, cache] of [
      [`latest/${zip}`, 'public, max-age=300, no-transform'],
      [`0.1.9/${zip}`, YEAR],
    ]) {
      const file = await from(path);
      assert.equal(file.status, 200, path);
      assert.equal(file.headers['content-length'], '100000000');
      assert.equal(file.headers['cache-control'], cache);
      assert.equal(sha256(file.body), sha256(content));
      const { etag } = file.headers;
      const part = await from(path, 'GET', {
        Range: 'bytes=99999995-',
        'If-Range': etag,
      });
      assert.equal(part.status, 206);
      assert.ok(part.body.equals(content.subarray(99_999_995)));
      const head = await from(path, 'HEAD');
      assert.equal(head.headers['content-length'], '100000000');
      assert.equal(head.body.length, 0);
    }
  } finally {
    await desktop.dispose();
  }
});

test('withdraw Nightly offers and retain the signed file path', async () => {
  const nightly = await start('nightly', 'NIGHTLY');
  let stable;
  try {
    stable = await start('desktop', 'DESKTOP', 'stable-control');
    const address = await stable.ready;
    const control = await stable.getR2Bucket('DESKTOP');
    await control.put('current/releases.json', 'stable-feed');
    await control.put('current/latest.json', 'stable-list');
    const unchanged = async () => {
      for (const [path, text] of [
        ['latest/releases.json', 'stable-feed'],
        ['latest.json', 'stable-list'],
      ]) {
        const read = (method) =>
          ask(path, {}, method, address, '/desktop/download/');
        const body = await read('GET');
        assert.equal(body.status, 200);
        assert.equal(String(body.body), text);
        const head = await read('HEAD');
        assert.equal(head.status, 200);
        assert.equal(head.headers.etag, body.headers.etag);
      }
    };
    await unchanged();
    const to = await nightly.ready;
    const from = (path, method = 'GET') =>
      ask(path, {}, method, to, '/desktop/nightly/');
    const bucket = await nightly.getR2Bucket('NIGHTLY');
    const file = '1.2.3/Tuturuuu-Nightly-macos-arm64.zip';
    await bucket.put(`fixed/${file}`, 'test-zip');
    await bucket.put('current/releases.json', '{"currentRelease":"1.2.3"}');
    await bucket.put('current/latest.json', '{"version":"1.2.3"}');
    for (const [path, key] of [
      ['latest/releases.json', 'current/releases.json'],
      ['latest.json', 'current/latest.json'],
    ]) {
      const response = await from(path);
      assert.equal(response.status, 200);
      assert.equal(response.headers['cache-control'], 'no-store');
      await bucket.delete(key);
      assert.equal((await from(path)).status, 404);
      assert.equal((await from(path, 'HEAD')).status, 404);
      assert.equal(String((await from(file)).body), 'test-zip');
      const head = await from(file, 'HEAD');
      assert.equal(head.status, 200);
      assert.equal(head.headers['content-length'], '8');
      assert.equal(head.headers['cache-control'], YEAR);
      assert.equal(head.body.length, 0);
      await unchanged();
    }
    const other = await ask('latest.json', {}, 'GET', to, '/desktop/download/');
    assert.equal(other.status, 404);
  } finally {
    await Promise.all([nightly.dispose(), stable?.dispose()]);
  }
});
