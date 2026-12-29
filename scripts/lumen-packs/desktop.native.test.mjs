import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from './desktop.worker.mjs';

test('the native list never uses the legacy list or the website marker', async () => {
  const keys = [];
  const bucket = new Map([['current/latest.json', '{"version":"1.0.0"}']]);
  const DESKTOP = {
    async head(key) {
      keys.push(key);
      if (!bucket.has(key)) return null;
      return { size: bucket.get(key).length, etag: 'one', httpEtag: '"one"' };
    },
    async get(key, options) {
      assert.equal(options.onlyIf.etagMatches, 'one');
      return { body: new Response(bucket.get(key)).body };
    },
  };
  const path = 'native/releases.json';
  const ask = (name, method = 'GET') =>
    worker.fetch(
      new Request(`https://tuturuuu.com/desktop/download/${name}`, { method }),
      { DESKTOP }
    );
  // An external probe can distinguish the route even before a list exists.
  const probe = await ask(path, 'OPTIONS');
  assert.equal(probe.status, 405);
  assert.equal(probe.headers.get('Allow'), 'GET, HEAD');
  for (const name of [
    path + '/',
    'native/latest.json',
    'current/releases.json',
    'native/releases.json.bak',
  ])
    assert.equal((await ask(name)).status, 404);
  assert.deepEqual(keys, []);
  for (const method of ['GET', 'HEAD']) {
    const absent = await ask(path, method);
    assert.equal(absent.status, 404);
    assert.equal(absent.headers.get('Cache-Control'), 'no-store');
  }
  const body = '{"currentRelease":"1.1.0"}';
  bucket.set(path, body);
  for (const method of ['GET', 'HEAD']) {
    const response = await ask(path, method);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Length'), String(body.length));
    assert.equal(response.headers.get('Content-Type'), 'application/json');
    assert.equal(
      response.headers.get('Cache-Control'),
      'public, max-age=300, no-transform'
    );
    assert.equal(await response.text(), method === 'HEAD' ? '' : body);
  }
  assert.deepEqual(keys, [path, path, path, path]);
  assert.equal((await ask('latest/releases.json')).status, 404);
  assert.equal(keys.at(-1), 'current/releases.json');
});

test('only the exact library kit, source supplements and bounded parts are addressable', async () => {
  const seen = [];
  const ask = (path) =>
    worker.fetch(
      new Request(`https://tuturuuu.com/desktop/download/${path}`, {
        method: 'HEAD',
      }),
      {
        DESKTOP: {
          async head(key) {
            seen.push(key);
            return { size: 123, httpEtag: '"two"' };
          },
        },
      }
    );
  const parts = (prefix, count) =>
    Array.from(
      { length: count },
      (_, i) => prefix + '.part' + String(i + 1).padStart(3, '0')
    );
  for (const name of [
    'library-source.tar.gz',
    'ffmpeg-source.tar.gz',
    'webkit-source.json',
    ...parts('library-source', 8),
    ...parts('webkit-source', 4),
    'blink-source.json',
    ...parts('blink-source', 16),
  ]) {
    const path = '1.1.0/' + name;
    const result = await ask(path);
    assert.equal(result.status, 200);
    assert.equal(
      result.headers.get('Content-Type'),
      name.endsWith('.gz')
        ? 'application/gzip'
        : name.endsWith('.json')
          ? 'application/json; charset=utf-8'
          : 'application/octet-stream'
    );
    assert.equal(seen.at(-1), 'fixed/' + path);
  }
  for (const path of [
    '1.1.0/webkit-source.part000',
    '1.1.0/webkit-source.part005',
    '1.1.0/blink-source.part017',
    '1.1.0/blink-source.part000',
    '1.1.0/blink-source.part01',
    'latest/blink-source.json',
    '1.1.0/webkit-source.part32',
    '1.1.0/webkit-source.json.bak',
    '1.1.0/ffmpeg-source.part001',
    '1.0.3/ffmpeg-source.tar.gz',
    'latest/webkit-source.json',
    'latest/library-source.tar.gz',
    '1.1.99/library-source.tar.gz',
    '1.1.0/library-source.part000',
    '1.1.0/library-source.part009',
    '1.1.0/library-source.part01',
    '1.1.0/library-source.tar.gz/extra',
    '1.1.0/library-source.tar.gz.bak',
    '1.0.0/library-source.part001',
  ])
    assert.equal((await ask(path)).status, 404, path);
  assert.equal(seen.length, 32);
});
