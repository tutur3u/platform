import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { workers } from './build.mjs';
import stable from './desktop.worker.mjs';
import { IMAGE, ZIP } from './nightly.mjs';
import worker from './nightly.worker.mjs';

const base = 'https://tuturuuu.com/desktop/nightly/';
const files = {
  'current/latest.json': '{"version":"1.2.3"}',
  'current/releases.json': '{"currentRelease":"1.2.3"}',
  [`fixed/1.2.3/${ZIP}`]: 'nightly-zip',
  [`fixed/1.2.3/${IMAGE}`]: 'nightly-image',
};

function bucket(entries) {
  const data = new Map(Object.entries(entries));
  const binding = {
    async head(key) {
      const body = data.get(key);
      if (!body) return null;
      return { etag: body, httpEtag: '"test"', size: body.length };
    },
    async get(key, { onlyIf, range } = {}) {
      const body = data.get(key);
      if (!body) return null;
      if (!onlyIf) return { text: async () => body };
      assert.equal(onlyIf.etagMatches, body);
      const { offset = 0, length = body.length } = range ?? {};
      return { body: body.slice(offset, offset + length) };
    },
  };
  return { data, binding };
}

test('withdraw Nightly offers without changing Stable', async () => {
  const nightly = bucket(files);
  const desktop = bucket({
    'current/latest.json': 'stable-list',
    'current/releases.json': 'stable-feed',
  });
  const env = { NIGHTLY: nightly.binding, DESKTOP: desktop.binding };
  const ask = (name, init) =>
    worker.fetch(new Request(new URL(name, base), init), env);
  const checkStable = async () => {
    for (const [path, expected] of [
      ['latest.json', 'stable-list'],
      ['latest/releases.json', 'stable-feed'],
    ]) {
      const request = new Request(base.replace('nightly/', 'download/') + path);
      assert.equal(await (await stable.fetch(request, env)).text(), expected);
      assert.equal((await worker.fetch(request, env)).status, 404);
    }
  };
  await checkStable();
  for (const [path, key] of [
    ['latest/releases.json', 'current/releases.json'],
    ['latest.json', 'current/latest.json'],
  ]) {
    const before = await ask(path);
    assert.equal(before.headers.get('Cache-Control'), 'no-store');
    assert.equal(await before.text(), files[key]);
    nightly.data.delete(key);
    assert.equal((await ask(path)).status, 404);
    await checkStable();
    assert.equal(await (await ask(`1.2.3/${ZIP}`)).text(), 'nightly-zip');
  }
  const partial = await ask(`1.2.3/${IMAGE}`, {
    headers: { Range: 'bytes=0-2' },
  });
  assert.equal(partial.status, 206);
  assert.equal(await partial.text(), 'nig');
  assert.equal((await ask('latest.json', { method: 'PUT' })).status, 405);
});

test('one withdrawn zip is missing, and nothing beside it', async () => {
  const version = '1.1.26123102';
  const next = '1.1.26123103';
  const { binding } = bucket({
    ...files,
    [`fixed/${version}/${ZIP}`]: 'withdrawn',
    [`fixed/${version}/${IMAGE}`]: 'its-image',
    [`fixed/${next}/${ZIP}`]: 'next-zip',
  });
  const ask = (path, init) =>
    worker.fetch(new Request(new URL(path, base), init), { NIGHTLY: binding });
  for (const init of [
    {},
    { method: 'HEAD' },
    { headers: { Range: 'bytes=0-2' } },
    { headers: { 'If-None-Match': '"test"' } },
  ]) {
    const response = await ask(`${version}/${ZIP}`, init);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), '');
  }
  for (const [path, body] of [
    [`${version}/${IMAGE}`, 'its-image'],
    [`${next}/${ZIP}`, 'next-zip'],
    [`1.2.3/${ZIP}`, 'nightly-zip'],
    ['latest.json', files['current/latest.json']],
    ['latest/releases.json', files['current/releases.json']],
  ]) {
    const response = await ask(path);
    assert.equal(response.status, 200, path);
    assert.equal(await response.text(), body);
  }
});

test('reject adjacent paths, retired links and other channels', async () => {
  for (const path of [
    '/desktop/nightly-more/latest.json',
    '/desktop/lab',
    '/download',
    '/vi/desktop/nightly/latest.json',
    'https://example.org/desktop/nightly/latest.json',
    'http://tuturuuu.com/desktop/nightly/latest.json',
    'latest.json?channel=stable',
    'latest/Tuturuuu-macos-arm64.zip',
    '1.2.3/Tuturuuu-macos-arm64.zip',
    `01.2.3/${ZIP}`,
    `1.2.3/${ZIP}/extra`,
    'latest%2Freleases.json',
    'current/releases.json',
  ]) {
    const response = await worker.fetch(new Request(new URL(path, base)), {});
    assert.equal(response.status, 404, path);
  }
});

test('page addresses lead to the Nightly tab of the download page', async () => {
  const at = (url, method = 'GET') =>
    worker.fetch(new Request(url, { method }), {});
  for (const [path, page] of [
    ['', 'https://tuturuuu.com/download?channel=nightly'],
    ['vi/', 'https://tuturuuu.com/vi/download?channel=nightly'],
  ]) {
    for (const url of [base + path, (base + path).slice(0, -1)]) {
      for (const method of ['GET', 'HEAD']) {
        const response = await at(url, method);
        assert.equal(response.status, 302, url);
        assert.equal(response.headers.get('Location'), page);
        assert.equal(response.headers.get('Cache-Control'), 'no-store');
        assert.equal(await response.text(), '');
      }
      assert.equal((await at(url, 'POST')).status, 405);
    }
  }
});

test('listings and files answer without a redirect', async () => {
  const { binding } = bucket(files);
  for (const path of [
    'latest.json',
    'latest/releases.json',
    `1.2.3/${ZIP}`,
    `1.2.3/${IMAGE}`,
  ])
    for (const [env, status] of [
      [{ NIGHTLY: binding }, 200],
      [{ NIGHTLY: bucket({}).binding }, 404],
    ]) {
      const response = await worker.fetch(new Request(base + path), env);
      assert.equal(response.status, status, path);
      assert.equal(response.headers.get('Location'), null);
    }
});

test('the Nightly Worker has its own bucket and complete bundle', async () => {
  const config = workers.nightly;
  assert.deepEqual(config.env, {
    NIGHTLY: { type: 'r2', name: 'tuturuuu-desktop-nightly' },
  });
  assert.equal(config.workersDev, false);
  assert.equal(config.previewUrls, false);
  assert.equal(config.observability.enabled, false);
  const { mainModule, modules } = config.manifest;
  assert.equal(mainModule, 'nightly.worker.mjs');
  for (const name of Object.keys(modules)) {
    const source = await readFile(new URL(name, import.meta.url), 'utf8');
    for (const [, path] of source.matchAll(/from '\.\/([^']+)'/gu))
      assert.ok(Object.hasOwn(modules, path), `${name} needs ${path}`);
  }
});
