import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RELEASE_FILES } from '../lumen-release/release-files.mjs';
import { describeDownload, latestVersion, TYPES } from './downloads.mjs';
import { planRelease, publishRelease, takeBack } from './downloads.upload.mjs';
import worker from './downloads.worker.mjs';

const DMG = 'Lumen-macos-arm64.dmg';
const BASE = 'https://tuturuuu.com/lumen/download/';
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const trusted = publicKey
  .export({ type: 'spki', format: 'der' })
  .toString('base64');

/** Writes an invented signed release. `change` edits its files afterwards. */
async function release(t, version, change = () => {}) {
  const directory = await mkdtemp(join(tmpdir(), 'lumen-downloads-'));
  t.after(() => rm(directory, { recursive: true }));
  const files = Object.fromEntries(
    RELEASE_FILES.map((name) => [name, `${name} ${version}`])
  );
  files.SHA256SUMS = [...RELEASE_FILES]
    .sort()
    .map((name) => `${sha256(files[name])}  ${name}\n`)
    .join('');
  files['SHA256SUMS.sig'] =
    `${sign(null, Buffer.from(`lumen ${version}\n${files.SHA256SUMS}`), privateKey).toString('base64')}\n`;
  change(files);
  for (const [name, content] of Object.entries(files))
    await writeFile(join(directory, name), content);
  return directory;
}
const planned = async (t, version) =>
  planRelease(await release(t, version), version, trusted);

/** A bucket in memory for the upload and for the Worker. */
function store() {
  const files = new Map();
  const writes = [];
  const etagOf = (value) => `"${sha256(value)}"`;
  const call = async (method, key, headers = {}, body) => {
    const old = files.get(key);
    if (method === 'GET')
      return old
        ? new Response(old, { headers: { etag: etagOf(old) } })
        : new Response(null, { status: 404 });
    if (
      (headers['if-none-match'] === '*' && old) ||
      (headers['if-match'] && headers['if-match'] !== (old && etagOf(old)))
    )
      return new Response(null, { status: 412 });
    files.set(key, body);
    writes.push(key);
    return new Response(null);
  };
  const open = (key) => {
    const old = files.get(key);
    return old
      ? { etag: sha256(old), httpEtag: etagOf(old), size: old.length }
      : null;
  };
  const DOWNLOADS = {
    head: async (key) => open(key),
    get: async (key) =>
      open(key) && {
        ...open(key),
        body: new Response(files.get(key)).body,
        text: async () => String(files.get(key)),
      },
  };
  const ask = (path, method = 'GET') =>
    worker.fetch(new Request(new URL(path, BASE), { method }), { DOWNLOADS });
  return { ask, call, files, writes };
}
const named = ({ files }) => String(files.get('current/latest.json'));

test('exactly the 12 files of a release have a path', () => {
  assert.deepEqual(
    Object.keys(TYPES).sort(),
    [...RELEASE_FILES, 'SHA256SUMS', 'SHA256SUMS.sig'].sort()
  );
  for (const name of Object.keys(TYPES))
    assert.deepEqual(describeDownload(`0.6.1/${name}`), {
      key: `fixed/0.6.1/${name}`,
      type: TYPES[name],
      cache: 'public, max-age=31536000, immutable, no-transform',
    });
  for (const path of [
    '',
    '0.6.1',
    '0.6.1/',
    '0.6/VERSION',
    '0.6.01/VERSION',
    'v0.6.1/VERSION',
    '0.6.1/version',
    '0.6.1/VERSION/',
    '0.6.1/VERSION\n',
    '0.6.1\n/VERSION',
    '0.6.1/toString',
    '0.6.1/__proto__',
    'fixed/0.6.1/VERSION',
    'current/latest.json',
    'current/latest-2.json',
    'latest-3.json',
    'latest/VERSION',
    'latest/latest.json',
    `latest/${DMG}/`,
  ])
    assert.equal(describeDownload(path), null, path);
});

test('latest.json holds one version and nothing else', () => {
  assert.equal(latestVersion('{"version":"0.6.1"}'), '0.6.1');
  for (const text of [
    '{}',
    'null',
    '[]',
    '"0.6.1"',
    '{"version":1}',
    '{"version":["0.6.1"]}',
    '{"version":"0.6.1/../x"}',
    '{"version":"//example.com"}',
    '{"version":"0.6.1","x":1}',
  ])
    assert.equal(latestVersion(text), null, text);
});

test('the fixed link leads to the disk image of the latest version', async (t) => {
  const bucket = store();
  const { ask, call, files } = bucket;
  const missing = await ask(`latest/${DMG}`);
  assert.equal(missing.status, 503);
  assert.equal(missing.headers.get('Cache-Control'), 'no-store');
  await publishRelease(await planned(t, '0.6.1'), '0.6.1', call);
  for (const method of ['GET', 'HEAD']) {
    const response = await ask(`latest/${DMG}`, method);
    assert.equal(response.status, 302);
    assert.deepEqual(Object.fromEntries(response.headers), {
      'cache-control': 'public, max-age=300, no-transform',
      location: `/lumen/download/0.6.1/${DMG}`,
      'x-content-type-options': 'nosniff',
    });
  }
  assert.equal((await ask(`latest/${DMG}`, 'POST')).status, 405);
  const file = await ask(`0.6.1/${DMG}`);
  assert.equal(
    file.headers.get('Content-Type'),
    'application/x-apple-diskimage'
  );
  assert.equal(await file.text(), `${DMG} 0.6.1`);
  for (const text of ['{"version":"//example.com"}', 'not JSON']) {
    files.set('current/latest-2.json', Buffer.from(text));
    const response = await ask(`latest/${DMG}`);
    assert.equal(response.status, 503, text);
    assert.equal(response.headers.get('Location'), null);
  }
});

test('only a complete release signed for its version passes', async (t) => {
  assert.equal((await planned(t, '0.6.1')).length, 12);
  const refused = async (reason, change, version = '0.6.1') =>
    assert.rejects(
      planRelease(await release(t, '0.6.1', change), version, trusted),
      reason
    );
  await refused(/not signed for this version/u, undefined, '0.6.2');
  await refused(/X\.Y\.Z/u, undefined, 'latest');
  await refused(/differ from SHA256SUMS/u, (files) => {
    files['install.sh'] += 'x';
  });
  await refused(/not signed/u, (files) => {
    files.SHA256SUMS += 'x';
  });
  await refused(/not signed/u, (files) => {
    files['SHA256SUMS.sig'] = files['SHA256SUMS.sig'].trim();
  });
  await refused(/Unexpected set/u, (files) => {
    files['notes.txt'] = 'x';
  });
  await refused(/Unexpected set/u, (files) => {
    delete files[DMG];
  });
  await refused(/is not a file/u, (files) => {
    files.VERSION = '';
  });
  // The key that installed copies trust did not sign this invented release.
  await assert.rejects(
    planRelease(await release(t, '0.6.1'), '0.6.1'),
    /not signed/u
  );
  const linked = await release(t, '0.6.1');
  await rm(join(linked, 'VERSION'));
  await symlink('/dev/null', join(linked, 'VERSION'));
  await assert.rejects(planRelease(linked, '0.6.1', trusted), /is not a file/u);
});

test('the two names of the newest version are written last and never go back', async (t) => {
  const bucket = store();
  const { call, files, writes } = bucket;
  const first = await planned(t, '0.6.9');
  await publishRelease(first, '0.6.9', call);
  assert.equal(writes.length, 14);
  assert.deepEqual(writes.slice(-2), [
    'current/latest.json',
    'current/latest-2.json',
  ]);
  const again = await publishRelease(first, '0.6.9', call);
  assert.ok(again.every((line) => line.startsWith('unchanged ')));
  assert.equal(writes.length, 14);
  await publishRelease(await planned(t, '0.6.10'), '0.6.10', call);
  assert.equal(named(bucket), '{"version":"0.6.10"}');
  await assert.rejects(
    publishRelease(await planned(t, '0.6.2'), '0.6.2', call),
    /already names 0\.6\.10/u
  );
  assert.ok(!files.has('fixed/0.6.2/VERSION'));
  assert.equal(named(bucket), '{"version":"0.6.10"}');
});

test('older copies are led to 0.7.3 for good, and everything else goes on', async (t) => {
  const { ask, call } = store();
  const says = async (path) => (await ask(path)).text();
  for (const version of ['0.7.2', '0.7.3', '0.7.4', '0.8.0', '1.0.0']) {
    const items = await planned(t, version);
    // The Worker itself answers whether the new address works.
    const done = await publishRelease(items, version, call, (url) => ask(url));
    const old = version === '0.7.2' ? '0.7.2' : '0.7.3';
    assert.equal(await says('latest.json'), `{"version":"${old}"}`);
    assert.equal(await says('latest-2.json'), `{"version":"${version}"}`);
    assert.equal(done.includes('uploaded latest.json'), version === old);
    const page = await ask(`latest/${DMG}`);
    assert.equal(
      page.headers.get('Location'),
      `/lumen/download/${version}/${DMG}`
    );
  }
  await assert.rejects(
    publishRelease(await planned(t, '0.7.3'), '0.7.3', call),
    /latest-2\.json already names 1\.0\.0/u
  );
});

test('a version above 0.7.3 waits until the new address works', async (t) => {
  const { call, writes } = store();
  const missing = async () => new Response(null, { status: 404 });
  await assert.rejects(
    publishRelease(await planned(t, '0.7.4'), '0.7.4', call, missing),
    /names no version/u
  );
  assert.equal(writes.length, 0);
});

test('latest.json alone goes back to an earlier version', async (t) => {
  const { ask, call, writes } = store();
  await assert.rejects(takeBack('0.7.2', call), /not as expected/u);
  for (const version of ['0.7.2', '0.7.3'])
    await publishRelease(await planned(t, version), version, call);
  const before = writes.length;
  await assert.rejects(takeBack('0.7.1', call), /never published/u);
  await assert.rejects(takeBack('0.8.0', call), /is older/u);
  await assert.rejects(takeBack('latest', call), /X\.Y\.Z/u);
  assert.equal(writes.length, before);
  await takeBack('0.7.2', call);
  assert.deepEqual(writes.slice(before), ['current/latest.json']);
  const says = async (path) => (await ask(path)).text();
  assert.equal(await says('latest.json'), '{"version":"0.7.2"}');
  assert.equal(await says('latest-2.json'), '{"version":"0.7.3"}');
  assert.equal(await takeBack('0.7.2', call), 'unchanged latest.json');
  // The version can be offered again later.
  await publishRelease(await planned(t, '0.7.3'), '0.7.3', call);
  assert.equal(await says('latest.json'), '{"version":"0.7.3"}');
});

test('an interrupted, changed or competing upload does not win', async (t) => {
  const bucket = store();
  const { call, files } = bucket;
  const items = await planned(t, '0.6.1');
  const broken = (method, key, ...rest) =>
    method === 'PUT' && key.endsWith('VERSION')
      ? new Response(null, { status: 500 })
      : call(method, key, ...rest);
  await assert.rejects(publishRelease(items, '0.6.1', broken), /with 500/u);
  assert.ok(![...files.keys()].some((name) => name.startsWith('current/')));
  await publishRelease(items, '0.6.1', call);
  const late = (method, key, ...rest) => {
    if (method === 'PUT' && key.startsWith('current/'))
      files.set(key, Buffer.from('{"version":"0.7.0"}'));
    return call(method, key, ...rest);
  };
  await assert.rejects(
    publishRelease(await planned(t, '0.6.2'), '0.6.2', late),
    /with 412/u
  );
  assert.equal(named(bucket), '{"version":"0.7.0"}');
  files.set('current/latest-2.json', Buffer.from('{}'));
  await assert.rejects(
    publishRelease(
      await planned(t, '0.8.0'),
      '0.8.0',
      call,
      async () => new Response('{"version":"0.7.3"}')
    ),
    /not as expected/u
  );
});
