import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  DISK_IMAGE,
  RELEASE_FILES,
  UPDATE,
} from '../desktop-nightly/release-files.mjs';
import { workers } from './build.mjs';
import { APP, describeDesktop, FILES, newestVersion } from './desktop.mjs';
import { assertEntries, planDesktop, STEPS } from './desktop.upload.mjs';
import worker from './desktop.worker.mjs';

const BASE = 'https://tuturuuu.com/desktop/download/';
const YEAR = 'public, max-age=31536000, immutable, no-transform';
const SHORT = 'public, max-age=300, no-transform';
const PUBLISHED = '2026-12-25T11:00:00.000Z';
const [DMG, ZIP] = [FILES.image.name, FILES.zip.name];
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** The Info.plist values of a correct app of this version. */
const info = (version) => ({
  CFBundleIdentifier: APP.id,
  CFBundleName: APP.name,
  CFBundleShortVersionString: version,
  CFBundleVersion: '100',
  LSMinimumSystemVersion: '13.0',
});

/** Writes an invented build. `change` edits its files before they are summed. */
async function build(t, version, change = () => {}) {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-downloads-'));
  t.after(() => rm(directory, { recursive: true }));
  const files = {
    [DISK_IMAGE]: `image ${version}`,
    [UPDATE]: `zip ${version}`,
  };
  files['releases.json'] = JSON.stringify({
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          pub_date: PUBLISHED,
          url: `${BASE}${version}/${ZIP}`,
          sha256: sha256(files[UPDATE]),
          size: files[UPDATE].length,
        },
      },
    ],
  });
  change(files);
  files.SHA256SUMS = Object.keys(files)
    .sort()
    .map((name) => `${sha256(files[name])}  ${name}\n`)
    .join('');
  for (const [name, content] of Object.entries(files))
    await writeFile(join(directory, name), content);
  return { directory, approved: sha256(files.SHA256SUMS) };
}
async function planned(t, version, { change, plist = info(version) } = {}) {
  const { directory, approved } = await build(t, version, change);
  return planDesktop(directory, approved, () => plist);
}

/** All three steps of a release, in their order. */
async function publishDesktop(plan, call) {
  const done = [];
  for (const step of ['files', 'feed', 'latest'])
    done.push(...(await STEPS[step](plan, call)));
  return done;
}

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
  const DESKTOP = {
    head: async (key) => open(key),
    get: async (key) =>
      open(key) && {
        ...open(key),
        body: new Response(files.get(key)).body,
        text: async () => String(files.get(key)),
      },
  };
  const ask = (path, method = 'GET', env = { DESKTOP }) =>
    worker.fetch(new Request(new URL(path, BASE), { method }), env);
  return { ask, call, files, writes };
}
const named = ({ files }) => JSON.parse(files.get('current/latest.json'));

test('only the two app files of a version have a path', () => {
  // Lumen's upgrade holds this address and can't learn another one.
  assert.equal(ZIP, 'Tuturuuu-macos-arm64.zip');
  assert.equal(DMG, 'Tuturuuu-macos-arm64.dmg');
  assert.deepEqual(
    [...RELEASE_FILES].sort(),
    [DISK_IMAGE, UPDATE, 'releases.json'].sort()
  );
  for (const { name, type } of Object.values(FILES))
    assert.deepEqual(describeDesktop(`0.1.9/${name}`), {
      key: `fixed/0.1.9/${name}`,
      type,
      cache: YEAR,
    });
  assert.deepEqual(describeDesktop('latest/releases.json'), {
    key: 'current/releases.json',
    type: 'application/json',
    cache: SHORT,
  });
  for (const path of [
    '',
    '0.1.9',
    '0.1.9/',
    `0.1/${ZIP}`,
    `0.01.9/${ZIP}`,
    `v0.1.9/${ZIP}`,
    `0.1.9/${ZIP}/`,
    `0.1.9/${ZIP}\n`,
    `0.1.9\n/${ZIP}`,
    '0.1.9/releases.json',
    '0.1.9/Tuturuuu-Nightly-macos-arm64.zip',
    '0.1.9/SHA256SUMS',
    '0.1.9/toString',
    '0.1.9/__proto__',
    `fixed/0.1.9/${ZIP}`,
    'current/latest.json',
    `latest/${ZIP}`,
  ])
    assert.equal(describeDesktop(path), null, path);
  for (const text of ['{}', 'null', '[]', '{"version":"../x"}'])
    assert.equal(newestVersion(text), null, text);
});

test('versions with the libraries of 1.1.0 lead to their one source', async () => {
  const nightly = '1.1.26123103';
  for (const name of [
    'library-source.tar.gz',
    'library-source.part008',
    'webkit-source.json',
    'blink-source.part016',
    'ffmpeg-source.tar.gz',
  ]) {
    for (const version of ['1.1.1', '1.1.26123102', nightly])
      assert.deepEqual(
        describeDesktop(`${version}/${name}`),
        describeDesktop(`1.1.0/${name}`)
      );
    assert.equal(describeDesktop(`1.1.0/${name}`).key, `fixed/1.1.0/${name}`);
    assert.equal(describeDesktop(`1.1.26123101/${name}`), null);
  }
  assert.equal(describeDesktop(`1.1.1/${ZIP}`).key, `fixed/1.1.1/${ZIP}`);
  // Its app is never found in Stable's place.
  assert.equal(
    describeDesktop(`${nightly}/${ZIP}`).key,
    `fixed/${nightly}/${ZIP}`
  );
  const { ask, files } = store();
  files.set('fixed/1.1.0/library-source.tar.gz', Buffer.from('source'));
  const answer = await ask(`${nightly}/library-source.tar.gz`);
  assert.equal(answer.status, 200);
  assert.equal(await answer.text(), 'source');
  assert.equal((await ask(`${nightly}/${ZIP}`)).status, 404);
});

test('the address says so while no version is public', async () => {
  const { ask } = store();
  const latest = await ask('latest.json');
  assert.equal(latest.status, 200);
  assert.equal(latest.headers.get('Cache-Control'), 'no-store');
  assert.equal(latest.headers.get('Content-Type'), 'application/json');
  assert.equal(await latest.text(), '{"version":null}');
  const file = await ask(`latest/${DMG}`);
  assert.equal(file.status, 404);
  assert.equal(file.headers.get('Cache-Control'), 'no-store');
  assert.match(await file.text(), /no public version/u);
  for (const path of ['latest.json', `latest/${DMG}`]) {
    assert.equal(await (await ask(path, 'HEAD')).text(), '', path);
    assert.equal(
      (await ask(new URL(path, BASE.replace('https', 'http')))).status,
      404
    );
  }
  assert.equal((await ask(`0.1.9/${DMG}`)).status, 404);
  assert.equal((await ask('/desktop/lab')).status, 404);
});

test('the newest and every older version arrive without a redirect', async (t) => {
  const bucket = store();
  const { ask, call } = bucket;
  await publishDesktop(await planned(t, '0.1.9'), call);
  await publishDesktop(await planned(t, '0.1.10'), call);
  for (const [path, body, cache] of [
    [`latest/${ZIP}`, 'zip 0.1.10', SHORT],
    [`latest/${DMG}`, 'image 0.1.10', SHORT],
    [`0.1.10/${ZIP}`, 'zip 0.1.10', YEAR],
    [`0.1.9/${ZIP}`, 'zip 0.1.9', YEAR],
  ]) {
    const response = await ask(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('Cache-Control'), cache);
    assert.equal(response.headers.get('Content-Length'), String(body.length));
    assert.equal(await response.text(), body);
    const head = await ask(path, 'HEAD');
    assert.equal(head.headers.get('Content-Length'), String(body.length));
    assert.equal((await ask(path, 'POST')).status, 405);
  }
  assert.deepEqual(await (await ask('latest.json')).json(), {
    version: '0.1.10',
    build: 100,
    published: PUBLISHED,
    name: 'Tuturuuu',
    app: 'com.tuturuuu.desktop',
    processor: 'arm64',
    macos: '13.0',
    files: {
      image: {
        name: DMG,
        size: 12,
        sha256: sha256('image 0.1.10'),
      },
      zip: { name: ZIP, size: 10, sha256: sha256('zip 0.1.10') },
    },
  });
});

test('an improper build number or time is left out', async (t) => {
  const written = async (options) =>
    JSON.parse(JSON.stringify((await planned(t, '1.0.0', options)).latest));
  const { build, published, ...rest } = await written();
  assert.deepEqual([build, published], [100, PUBLISHED]);
  for (const value of [undefined, '', '0', '007', '1.0.0', '12a', '1\n'])
    assert.deepEqual(
      await written({ plist: { ...info('1.0.0'), CFBundleVersion: value } }),
      { published, ...rest },
      String(value)
    );
  for (const value of [
    null,
    1,
    '',
    'soon',
    '2026-12-25',
    '2026-13-01T11:00:00.000Z',
  ])
    assert.deepEqual(
      await written({
        change(files) {
          const feed = JSON.parse(files['releases.json']);
          feed.releases[0].updateTo.pub_date = value;
          files['releases.json'] = JSON.stringify(feed);
        },
      }),
      { build, ...rest },
      String(value)
    );
});

test('each step waits for the one before it', async (t) => {
  const { ask, call, files } = store();
  const plan = await planned(t, '1.0.0');
  assert.equal((await ask('latest/releases.json')).status, 404);
  await assert.rejects(STEPS.feed(plan, call), /must be published first/u);
  await assert.rejects(STEPS.latest(plan, call), /name this version first/u);
  assert.equal(files.size, 0);

  await STEPS.files(plan, call);
  assert.equal((await ask(`1.0.0/${ZIP}`)).status, 200);
  assert.equal((await ask('latest/releases.json')).status, 404);
  await assert.rejects(STEPS.latest(plan, call), /name this version first/u);

  // Installed copies find it now, and nobody else is offered it.
  await STEPS.feed(plan, call);
  const feed = await ask('latest/releases.json');
  assert.equal(feed.status, 200);
  assert.equal(feed.headers.get('Content-Type'), 'application/json');
  assert.equal(feed.headers.get('Cache-Control'), SHORT);
  assert.equal(await feed.text(), String(plan.feed));
  assert.equal(await (await ask('latest.json')).text(), '{"version":null}');
  assert.equal((await ask(`latest/${DMG}`)).status, 404);

  await STEPS.latest(plan, call);
  assert.equal((await ask(`latest/${DMG}`)).status, 200);

  const older = await planned(t, '0.9.0');
  await STEPS.files(older, call);
  await assert.rejects(STEPS.feed(older, call), /already names 1\.0\.0/u);
});

test('a damaged latest.json or a broken bucket offers nothing', async () => {
  const { ask, files } = store();
  for (const text of ['{"version":"//example.com"}', '{}', 'not JSON']) {
    files.set('current/latest.json', Buffer.from(text));
    const response = await ask(`latest/${ZIP}`);
    assert.equal(response.status, 503, text);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
  const fail = async () => {
    throw new Error('down');
  };
  for (const path of ['latest.json', `latest/${ZIP}`])
    assert.equal(
      (await ask(path, 'GET', { DESKTOP: { get: fail, head: fail } })).status,
      503,
      path
    );
});

test('only the approved, complete build of this app passes', async (t) => {
  assert.equal((await planned(t, '0.1.9')).items.length, 2);
  const { directory, approved } = await build(t, '0.1.9');
  const plan = (sum = approved) =>
    planDesktop(directory, sum, () => info('0.1.9'));
  await assert.rejects(plan('0'.repeat(64)), /not the approved one/u);
  await writeFile(join(directory, UPDATE), 'changed');
  await assert.rejects(plan(), /differ from SHA256SUMS/u);
  await rm(join(directory, UPDATE));
  await assert.rejects(plan(), /Unexpected set/u);
  await symlink('/dev/null', join(directory, UPDATE));
  await assert.rejects(plan(), /is not a file/u);

  await assert.rejects(
    planned(t, '0.1.9', {
      change(files) {
        files[UPDATE] = 'another zip';
      },
    }),
    /does not describe this zip/u
  );
  for (const [from, to] of [
    [BASE, 'https://example.com/'],
    [`"currentRelease":"0.1.9"`, '"currentRelease":"0.2.0"'],
  ])
    await assert.rejects(
      planned(t, '0.1.9', {
        change(files) {
          files['releases.json'] = files['releases.json'].replace(from, to);
        },
      }),
      /does not describe this zip/u
    );
  for (const [key, value, reason] of [
    ['CFBundleIdentifier', 'com.tuturuuu.app.mobile', /CFBundleIdentifier/u],
    [
      'CFBundleIdentifier',
      'com.tuturuuu.desktop.nightly',
      /CFBundleIdentifier/u,
    ],
    ['CFBundleName', 'Tuturuuu (Nightly)', /CFBundleName/u],
    ['CFBundleShortVersionString', '0.1.8', /CFBundleShortVersionString/u],
    ['LSMinimumSystemVersion', undefined, /lowest macOS version/u],
  ])
    await assert.rejects(
      planned(t, '0.1.9', { plist: { ...info('0.1.9'), [key]: value } }),
      reason
    );
});

test('the zip holds the app and nothing hidden beside it', () => {
  const app = 'Tuturuuu.app/\nTuturuuu.app/Contents/Info.plist\n';
  assertEntries(app);
  for (const list of [
    '',
    `${app}Tuturuuu.app/Contents/._Info.plist\n`,
    `${app}._Tuturuuu.app\n`,
    `${app}__MACOSX/Tuturuuu.app/x\n`,
    `${app}README\n`,
    'Tuturuuu (Nightly).app/\n',
  ])
    assert.throws(() => assertEntries(list), /no hidden/u, list);
});

test('latest.json is written last and never goes back', async (t) => {
  const bucket = store();
  const { call, files, writes } = bucket;
  const first = await planned(t, '0.1.9');
  const broken = (method, key, ...rest) =>
    method === 'PUT' && key.endsWith('.zip')
      ? new Response(null, { status: 500 })
      : call(method, key, ...rest);
  await assert.rejects(publishDesktop(first, broken), /with 500/u);
  assert.ok(!files.has('current/latest.json'));
  await publishDesktop(first, call);
  assert.equal(writes.length, 4);
  assert.deepEqual(writes.slice(-2), [
    'current/releases.json',
    'current/latest.json',
  ]);
  const again = await publishDesktop(first, call);
  assert.ok(again.every((line) => line.startsWith('unchanged ')));
  assert.equal(writes.length, 4);

  const other = await planned(t, '0.1.9', {
    change(files) {
      files[DISK_IMAGE] = 'another image';
    },
  });
  await assert.rejects(publishDesktop(other, call), /with other bytes/u);
  await publishDesktop(await planned(t, '0.1.10'), call);
  await assert.rejects(
    publishDesktop(await planned(t, '0.1.2'), call),
    /already names 0\.1\.10/u
  );

  // Another upload writes the same file in between.
  const next = await planned(t, '0.2.0');
  const late = (method, key, ...rest) => {
    if (method === 'PUT' && key.startsWith('current/'))
      files.set(key, Buffer.from('{"version":"0.3.0"}'));
    return call(method, key, ...rest);
  };
  await STEPS.files(next, call);
  const before = files.get('current/releases.json');
  await assert.rejects(STEPS.feed(next, late), /with 412/u);
  files.set('current/releases.json', before);
  await STEPS.feed(next, call);
  await assert.rejects(STEPS.latest(next, late), /with 412/u);
  assert.equal(named(bucket).version, '0.3.0');
});

test('the built Worker holds every module it imports', async () => {
  const { mainModule, modules } = workers.desktop.manifest;
  assert.equal(mainModule, 'desktop.worker.mjs');
  for (const name of Object.keys(modules)) {
    const source = await readFile(new URL(name, import.meta.url), 'utf8');
    for (const [, path] of source.matchAll(/from '\.\/([^']+)'/gu))
      assert.ok(Object.hasOwn(modules, path), `${name} needs ${path}`);
  }
});
