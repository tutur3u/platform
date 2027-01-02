import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DESKTOP_BUCKET } from './desktop.upload.mjs';
import { IMAGE, ZIP } from './nightly.mjs';
import {
  APP,
  feedVersion,
  latestVersion,
  NIGHTLY_BUCKET,
  planNightly,
  prepare,
  STEPS,
} from './nightly.upload.mjs';
import worker from './nightly.worker.mjs';

const base = 'https://tuturuuu.com/desktop/nightly/';
const commit = 'c'.repeat(40);
const [first, second] = ['27010701', '27010801'];
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const infoOf = (build, more = {}) => ({
  CFBundleIdentifier: APP.id,
  CFBundleName: APP.name,
  CFBundleExecutable: APP.name,
  CFBundleShortVersionString: `1.1.${build}`,
  TuturuuuBuild: build,
  LSMinimumSystemVersion: '13.0',
  ...more,
});
/** Stands in for the check of signatures, which needs a signed app. */
const check = async ({ zip, image, build, commit: source }) => {
  assert.equal(source, commit);
  assert.equal(String(zip), `zip ${build}`);
  assert.equal(String(image), `image ${build}`, 'The image is another one');
};
const ways = (info) => ({
  readInfo: () => info,
  commitOf: async () => commit,
  check,
  now: () => new Date('2027-01-07T01:00:00Z'),
});

async function folderIn(t) {
  const folder = await mkdtemp(join(tmpdir(), 'nightly-upload-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}
/** A signing run with invented bytes, and the folder made from it. */
async function made(t, build = first, info = infoOf(build)) {
  const folder = await folderIn(t);
  await writeFile(join(folder, 'Nightly.zip'), `zip ${build}`);
  await writeFile(join(folder, 'Nightly.dmg'), `image ${build}`);
  const to = join(folder, 'public');
  const sums = await prepare(folder, sha256(`zip ${build}`), to, ways(info));
  return { folder, to, sums };
}
const planned = async (t, build) => {
  const { to, sums } = await made(t, build);
  return planNightly(to, sums, ways(infoOf(build)));
};

/** A bucket in memory, for the upload and for the Worker. */
function store(entries = {}) {
  const files = new Map(
    Object.entries(entries).map(([key, value]) => [key, Buffer.from(value)])
  );
  const changes = [];
  const etagOf = (bytes) => `"${sha256(bytes)}"`;
  const call = async (method, key, headers = {}, body) => {
    const old = files.get(key);
    if (method === 'GET')
      return old
        ? new Response(old, { headers: { etag: etagOf(old) } })
        : new Response(null, { status: 404 });
    if (method === 'DELETE') {
      files.delete(key);
      changes.push(`-${key}`);
      return new Response(null, { status: 204 });
    }
    if (
      (headers['if-none-match'] === '*' && old) ||
      (headers['if-match'] && headers['if-match'] !== (old && etagOf(old)))
    )
      return new Response(null, { status: 412 });
    files.set(key, body);
    changes.push(key);
    return new Response(null);
  };
  const open = (key) => {
    const old = files.get(key);
    return old
      ? { etag: sha256(old), httpEtag: etagOf(old), size: old.length }
      : null;
  };
  const NIGHTLY = {
    head: async (key) => open(key),
    get: async (key) =>
      open(key) && {
        ...open(key),
        body: files.get(key),
        json: async () => JSON.parse(String(files.get(key))),
      },
  };
  const ask = (path) =>
    worker.fetch(new Request(new URL(path, base)), { NIGHTLY });
  return { files, changes, call, ask };
}
const publish = async (plan, call) => {
  for (const step of ['files', 'feed', 'latest']) await STEPS[step](plan, call);
};

test('a signed run becomes the files that the website, the app and the switch read', async (t) => {
  const { to, sums } = await made(t);
  assert.deepEqual(
    (await readdir(to)).sort(),
    [IMAGE, ZIP, 'SHA256SUMS', 'latest.json', 'releases.json'].sort()
  );
  const plan = await planNightly(to, sums, ways(infoOf(first)));
  const latest = JSON.parse(String(plan.latest));
  assert.deepEqual(latest, {
    version: `1.1.${first}`,
    build: Number(first),
    name: 'Tuturuuu (Nightly)',
    app: 'com.tuturuuu.desktop.nightly',
    processor: 'arm64',
    macos: '13.0',
    commit,
    files: {
      image: { name: IMAGE, size: 14, sha256: sha256(`image ${first}`) },
      zip: { name: ZIP, size: 12, sha256: sha256(`zip ${first}`) },
    },
  });
  const [{ updateTo }] = JSON.parse(String(plan.feed)).releases;
  assert.equal(updateTo.url, `${base}1.1.${first}/${ZIP}`);
  assert.equal(updateTo.sha256, latest.files.zip.sha256);

  const { ask, call } = store();
  await publish(plan, call);
  const offered = await (await ask('latest.json')).json();
  const published = offered.published;
  assert.deepEqual(offered, { ...latest, published });
  assert.equal(
    (await (await ask('latest/releases.json')).json()).releases[0].updateTo
      .pub_date,
    published
  );
  assert.ok(Date.now() - Date.parse(published) < 60_000);
  assert.equal(await (await ask(`1.1.${first}/${ZIP}`)).text(), `zip ${first}`);
});

test('another app, version, build, system or zip is never prepared', async (t) => {
  for (const wrong of [
    { CFBundleIdentifier: 'com.tuturuuu.desktop' },
    { CFBundleName: 'Tuturuuu' },
    { CFBundleExecutable: 'Tuturuuu' },
    { CFBundleShortVersionString: '1.0.1' },
    { CFBundleShortVersionString: `1.1.${second}` },
    { CFBundleShortVersionString: `1.1.${first}-beta` },
    { TuturuuuBuild: undefined },
    { TuturuuuBuild: '27010700' },
    { LSMinimumSystemVersion: '<b>' },
  ])
    await assert.rejects(made(t, first, infoOf(first, wrong)));
  const { folder } = await made(t);
  await assert.rejects(
    prepare(folder, sha256('other'), join(folder, 'b'), ways(infoOf(first))),
    /not the zip/u
  );
  await rm(join(folder, 'Nightly.dmg'));
  await symlink('/etc/hosts', join(folder, 'Nightly.dmg'));
  await assert.rejects(
    prepare(
      folder,
      sha256(`zip ${first}`),
      join(folder, 'b'),
      ways(infoOf(first))
    ),
    /is not a file/u
  );
});

test('an image that fails the check of the signing run is never prepared', async (t) => {
  const { folder } = await made(t);
  const to = join(folder, 'again');
  const approved = sha256(`zip ${first}`);
  await writeFile(join(folder, 'Nightly.dmg'), 'image from elsewhere');
  await assert.rejects(
    prepare(folder, approved, to, ways(infoOf(first))),
    /The image is another one/u
  );
  // Nothing stands in for the check unless a test says so.
  const { check: _, ...real } = ways(infoOf(first));
  await assert.rejects(
    prepare(folder, approved, to, real),
    /sign\.mjs verify/u
  );
  assert.ok(!(await readdir(folder)).includes('again'));
});

test('a changed, extra or unapproved file stops the plan', async (t) => {
  const info = ways(infoOf(first));
  const refuses = async (change, message, again = false) => {
    const { to, sums } = await made(t);
    await change(to);
    let approved = sums;
    if (again) {
      const names = [IMAGE, ZIP, 'latest.json', 'releases.json'].sort();
      let list = '';
      for (const name of names)
        list += `${sha256(await readFile(join(to, name)))}  ${name}\n`;
      await writeFile(join(to, 'SHA256SUMS'), list);
      approved = sha256(list);
    }
    await assert.rejects(planNightly(to, approved, info), message);
  };
  await refuses((to) => writeFile(join(to, ZIP), 'x'), /differ from/u);
  await refuses((to) => writeFile(join(to, 'more'), 'x'), /set of files/u);
  await refuses((to) => rm(join(to, IMAGE)), /set of files/u);
  await refuses((to) => writeFile(join(to, 'SHA256SUMS'), 'x'), /approved/u);
  // Even with new checksums, a list has to be the one that these files give.
  for (const name of ['latest.json', 'releases.json'])
    await refuses(
      async (to) => {
        const path = join(to, name);
        const list = await readFile(path, 'utf8');
        await writeFile(path, list.replace('1.1.', '1.2.'));
      },
      /does not describe/u,
      true
    );
  await refuses((to) => writeFile(join(to, ZIP), 'x'), /describe/u, true);
});

test('no step runs before the one in front of it, and none goes back', async (t) => {
  const [older, newer] = [await planned(t, first), await planned(t, second)];
  const { call, changes, files } = store();
  await assert.rejects(STEPS.feed(older, call), /published first/u);
  await assert.rejects(STEPS.latest(older, call), /first/u);
  assert.deepEqual(changes, []);
  await publish(older, call);
  await publish(newer, call);
  assert.equal(
    latestVersion(files.get('current/latest.json')),
    `1.1.${second}`
  );
  const count = changes.length;
  await publish(newer, call);
  await assert.rejects(STEPS.feed(older, call), /already names/u);
  await assert.rejects(STEPS.latest(older, call), /first/u);
  assert.equal(changes.length, count);
  // A version is public once and for all.
  const other = {
    ...newer,
    items: newer.items.map((item) => ({ ...item, bytes: Buffer.from('x') })),
  };
  await assert.rejects(STEPS.files(other, call), /with other bytes/u);
  assert.equal(changes.length, count);
});

test('a withdrawn version is offered nowhere, and its files stay', async (t) => {
  const [older, newer] = [await planned(t, first), await planned(t, second)];
  const { call, changes, ask } = store();
  await publish(older, call);
  const count = changes.length;
  await assert.rejects(STEPS.withdraw(newer, call), /Another version/u);
  assert.equal(changes.length, count);
  await STEPS.withdraw(older, call);
  assert.deepEqual(changes.slice(count), [
    '-current/releases.json',
    '-current/latest.json',
  ]);
  for (const path of ['latest.json', 'latest/releases.json'])
    assert.equal((await ask(path)).status, 404);
  assert.equal((await ask(`1.1.${first}/${ZIP}`)).status, 200);
  assert.deepEqual(await STEPS.withdraw(older, call), [
    'absent latest/releases.json',
    'absent latest.json',
  ]);
  await publish(newer, call);
  assert.equal((await ask('latest.json')).status, 200);
});

test('a version that only the updates offer is withdrawn, and the older listing stays', async (t) => {
  const [older, newer] = [await planned(t, first), await planned(t, second)];
  const { call, changes, ask } = store();
  await publish(older, call);
  await STEPS.files(newer, call);
  await STEPS.feed(newer, call);
  const count = changes.length;
  assert.deepEqual(await STEPS.withdraw(newer, call), [
    'withdrawn latest/releases.json',
    'unchanged latest.json',
  ]);
  assert.deepEqual(changes.slice(count), ['-current/releases.json']);
  assert.equal((await ask('latest/releases.json')).status, 404);
  assert.equal(
    (await (await ask('latest.json')).json()).version,
    older.version
  );
  await assert.rejects(STEPS.withdraw(newer, call), /Another version/u);
});

test('Nightly and Stable never write into the place of the other', async (t) => {
  assert.notEqual(NIGHTLY_BUCKET, DESKTOP_BUCKET);
  const plan = await planned(t, first);
  const stableFeed = JSON.stringify({
    currentRelease: '1.1.0',
    releases: [
      {
        version: '1.1.0',
        updateTo: {
          version: '1.1.0',
          url: 'https://tuturuuu.com/desktop/download/1.1.0/Tuturuuu-macos-arm64.zip',
        },
      },
    ],
  });
  const stableLatest = JSON.stringify({
    version: '1.1.0',
    app: 'com.tuturuuu.desktop',
    name: 'Tuturuuu',
  });
  assert.equal(feedVersion(stableFeed), null);
  assert.equal(latestVersion(stableLatest), null);
  for (const entries of [
    { 'current/latest.json': stableLatest },
    { 'current/releases.json': stableFeed },
    {
      'current/latest.json': stableLatest,
      'current/releases.json': stableFeed,
    },
    { 'current/latest.json': 'no list' },
  ]) {
    const { call, changes } = store(entries);
    for (const step of Object.keys(STEPS))
      await assert.rejects(STEPS[step](plan, call), /not one of Nightly's/u);
    assert.deepEqual(changes, []);
  }
  // desktop.test.mjs shows that Stable's tool refuses an app of Nightly.
});

test('a canonical journal prohibits legacy feed writes', async (t) => {
  const { call, files } = store();
  const plan = await planned(t, first);
  await STEPS.files(plan, call);
  files.set('current/publication.json', Buffer.from('{}'));
  await assert.rejects(STEPS.feed(plan, call), /publication transaction/u);
});
