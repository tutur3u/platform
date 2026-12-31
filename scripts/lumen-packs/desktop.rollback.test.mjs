import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  checksums,
  DISK_IMAGE,
  UPDATE,
  updateFeed,
} from '../desktop-nightly/release-files.mjs';
import {
  isNewer,
  readRelease,
} from '../../apps/desktop/app/src/main/update-notice.ts';
import { APP } from './desktop.mjs';
import { PREVIOUS, readPrevious } from './desktop.rollback.mjs';
import { sha256 } from './upload.mjs';

const latest = 'current/latest.json';
const feed = 'native/releases.json';
const legacy = 'current/releases.json';
const invent = (text, size) => Buffer.from(text.padEnd(size - 1) + '\n');
const previous = invent('{"version":"1.1.0"}', 436);
const previousFeed = invent(
  JSON.stringify(
    updateFeed('1.1.0', '2026-12-28T05:00:00.000Z', {
      sha256: '0'.repeat(64),
      size: 7,
    })
  ),
  440
);
const previousTag = PREVIOUS.latest.etag;
const feedTag = PREVIOUS.feed.etag;
const pins = [
  [PREVIOUS.latest.sha256, sha256(previous)],
  [PREVIOUS.feed.sha256, sha256(previousFeed)],
];

// Isolate the invented preimages in a second module graph. The live CLI has
// no pin override. Exercise its real pins separately below.
async function syntheticPublisher() {
  const upload = new URL('./desktop.stable.mjs?fixture', import.meta.url);
  const helper = new URL('./desktop.rollback.mjs?fixture', import.meta.url);
  const state = new URL(
    '../desktop-publish/state.mjs?fixture',
    import.meta.url
  );
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (
        (context.parentURL === upload.href ||
          context.parentURL === state.href) &&
        specifier.endsWith('/desktop.rollback.mjs')
      )
        return { url: helper.href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      const result = next(url, context);
      if (url !== helper.href) return result;
      let source = Buffer.from(result.source).toString();
      for (const [pin, invented] of pins) {
        assert.ok(source.includes(pin));
        source = source.replace(pin, invented);
      }
      return { ...result, source };
    },
  });
  try {
    return { ...(await import(upload.href)), ...(await import(state.href)) };
  } finally {
    hooks.deregister();
  }
}

const {
  planDesktop,
  STEPS,
  inventory,
  snapshot,
  pack,
  restore,
  verifyRestored,
} = await syntheticPublisher();

function bucket() {
  const objects = new Map([
    [latest, { bytes: previous, etag: previousTag }],
    [feed, { bytes: previousFeed, etag: feedTag }],
  ]);
  const changes = [];
  const call = async (method, key, headers, body) => {
    assert.notEqual(key, 'latest/releases.json');
    const old = objects.get(key);
    if (method === 'GET')
      return old
        ? new Response(old.bytes, { headers: { etag: old.etag } })
        : new Response(null, { status: 404 });
    assert.notEqual(key, legacy);
    if (key === latest || key === feed) {
      assert.ok(headers['if-match']);
      if (headers['if-match'] !== old?.etag)
        return new Response(null, { status: 412 });
    } else {
      assert.equal(headers['if-none-match'], '*');
      if (old) return new Response(null, { status: 412 });
    }
    changes.push([method, key]);
    assert.equal(method, 'PUT');
    const etag = body.equals(previous)
      ? previousTag
      : body.equals(previousFeed)
        ? feedTag
        : `"${sha256(body).slice(0, 32)}"`;
    objects.set(key, { bytes: Buffer.from(body), etag });
    return new Response(null, { headers: { etag } });
  };
  return { objects, changes, call };
}

async function setup(t, version = '1.1.1', build = '10101') {
  const root = await mkdtemp(join(tmpdir(), 'desktop-rollback-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, 'release');
  await mkdir(folder);
  const zip = Buffer.from('signed zip');
  const list = updateFeed(version, '2026-12-29T05:00:00.000Z', {
    sha256: sha256(zip),
    size: zip.length,
  });
  await writeFile(join(folder, UPDATE), zip);
  await writeFile(join(folder, DISK_IMAGE), 'signed image');
  await writeFile(join(folder, 'releases.json'), JSON.stringify(list));
  const sums = await checksums(folder);
  await writeFile(join(folder, 'SHA256SUMS'), sums);
  const plan = () =>
    planDesktop(folder, sha256(sums), () => ({
      CFBundleName: APP.name,
      CFBundleIdentifier: APP.id,
      CFBundleShortVersionString: version,
      CFBundleVersion: build,
      LSMinimumSystemVersion: '13.0',
    }));
  const store = bucket();
  const run = async (name, call = store.call) =>
    STEPS[name](await plan(), call);
  return { ...store, run, plan, receipt: `${folder}.rollback` };
}

test('the real pins of 1.1.0 reject invented bytes of the same size', async () => {
  assert.equal(previous.length, PREVIOUS.latest.size);
  assert.equal(previousFeed.length, PREVIOUS.feed.size);
  for (const name of ['latest', 'feed'])
    await assert.rejects(
      readPrevious(bucket().call, name),
      /unexpected previous/iu
    );
});

test('private checks and altered plans cannot enter any step', async (t) => {
  for (const [version, build] of [
    ['1.1.99', '10101'],
    ['1.1.1', '10199'],
  ]) {
    const { plan } = await setup(t, version, build);
    await assert.rejects(plan(), /private check/u);
  }
  const { plan } = await setup(t);
  for (const step of Object.values(STEPS)) {
    const bad = await plan();
    bad.latest.build = 10199;
    await assert.rejects(step(bad, assert.fail), /private check/u);
    const changed = await plan();
    changed.items[0].bytes[0] ^= 1;
    await assert.rejects(step(changed, assert.fail), /changed/u);
  }
});

test('publish and restore exact bytes across separate plans', async (t) => {
  const { run, plan, objects, changes, receipt } = await setup(t);
  await run('files');
  const fixed = (await plan()).items.map((item) => item.key);
  assert.deepEqual(await readFile(join(receipt, 'previous.json')), previous);
  assert.deepEqual(
    await readFile(join(receipt, 'previous-feed.json')),
    previousFeed
  );
  await assert.rejects(run('latest'), /must name this version/u);
  await run('feed');
  await run('feed');
  await run('latest');
  await run('latest');
  assert.deepEqual(
    JSON.parse(objects.get(latest).bytes),
    (await plan()).latest
  );
  // Version 1.1.0 finds the release in the list, and the release finds nothing.
  const offered = readRelease(objects.get(feed).bytes.toString());
  assert.equal(offered.version, '1.1.1');
  assert.equal(isNewer(offered.version, '1.1.0'), true);
  assert.equal(isNewer(offered.version, '1.1.1'), false);
  await run('rollback');
  assert.deepEqual(objects.get(feed).bytes, previousFeed);
  const list = readRelease(objects.get(feed).bytes.toString());
  assert.equal(list.version, '1.1.0');
  for (const version of ['1.1.0', '1.1.1'])
    assert.equal(isNewer(list.version, version), false);
  assert.deepEqual(await run('rollback'), []);
  assert.deepEqual(changes, [
    ...fixed.map((key) => ['PUT', key]),
    ['PUT', feed],
    ['PUT', latest],
    ['PUT', latest],
    ['PUT', feed],
  ]);
  assert.deepEqual(objects.get(latest).bytes, previous);
  for (const item of (await plan()).items)
    assert.deepEqual(objects.get(item.key).bytes, item.bytes);
  await assert.rejects(run('files'), /Rollback has started/u);
});

test('legacy presence and drift of either previous file stop writes', async (t) => {
  for (const change of [
    (objects) => objects.set(legacy, objects.get(latest)),
    (objects) => objects.delete(latest),
    (objects) => {
      objects.get(latest).etag = '"different"';
    },
    (objects) => {
      objects.get(latest).bytes = Buffer.alloc(436);
    },
    (objects) => objects.delete(feed),
    (objects) => {
      objects.get(feed).etag = '"different"';
    },
    (objects) => {
      objects.get(feed).bytes = Buffer.alloc(440);
    },
  ]) {
    const { objects, changes, run } = await setup(t);
    change(objects);
    await assert.rejects(run('files'), /absent|previous/u);
    assert.deepEqual(changes, []);
  }
});

test('both pointers require matching immutable files and no legacy feed', async (t) => {
  for (const name of ['feed', 'latest']) {
    const { run, objects, plan } = await setup(t);
    await run('files');
    if (name === 'latest') await run('feed');
    objects.set(legacy, objects.get(latest));
    await assert.rejects(run(name), /must be absent/u);
    objects.delete(legacy);
    const key = (await plan()).items[1].key;
    objects.get(key).bytes = Buffer.from('different');
    await assert.rejects(run(name), /must be published first/u);
    assert.deepEqual(objects.get(latest).bytes, previous);
  }
});

test('matching bytes without our receipt never grant ownership', async (t) => {
  const { run, objects, plan, changes } = await setup(t);
  await run('files');
  objects.set(feed, { bytes: (await plan()).feed, etag: previousTag });
  for (const name of ['feed', 'latest', 'rollback'])
    await assert.rejects(run(name), /ownership/u);
  assert.equal(changes.length, 2);
});

test('failed readback of either successful PUT leaves enough to roll back', async (t) => {
  for (const key of [feed, latest]) {
    const { run, call, objects } = await setup(t);
    await run('files');
    if (key === latest) await run('feed');
    let written = false;
    const failRead = async (method, path, ...args) => {
      if (path === key && written) return new Response(null, { status: 503 });
      if (path === key && method === 'PUT') written = true;
      return call(method, path, ...args);
    };
    await assert.rejects(
      run(key === feed ? 'feed' : 'latest', failRead),
      /503/u
    );
    await run('rollback');
    assert.deepEqual(objects.get(latest).bytes, previous);
    assert.deepEqual(objects.get(feed).bytes, previousFeed);
  }
});

test('changed ETag or bytes on either pointer prevent rollback writes', async (t) => {
  for (const key of [feed, latest]) {
    for (const field of ['etag', 'bytes']) {
      const { run, objects, changes } = await setup(t);
      await run('files');
      await run('feed');
      await run('latest');
      objects.get(key)[field] =
        field === 'etag' ? previousTag : Buffer.from('foreign');
      await assert.rejects(run('rollback'), /ownership/u);
      assert.equal(changes.length, 4);
    }
  }
});

test('both conditional restores fail closed on races', async (t) => {
  for (const key of [latest, feed]) {
    const { run, call, objects, changes } = await setup(t);
    await run('files');
    await run('feed');
    await run('latest');
    const race = async (method, path, ...args) => {
      if (method !== 'GET' && path === key)
        objects.get(key).etag = '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"';
      return call(method, path, ...args);
    };
    await assert.rejects(run('rollback', race), /412/u);
    assert.ok(objects.has(feed));
    assert.equal(changes.length, key === latest ? 4 : 5);
  }
});

test('a failed list restore resumes without rewriting the restored marker', async (t) => {
  const { run, call, objects, changes } = await setup(t);
  await run('files');
  await run('feed');
  await run('latest');
  const fail = (method, ...args) =>
    method === 'PUT' && args[0] === feed
      ? new Response(null, { status: 503 })
      : call(method, ...args);
  await assert.rejects(run('rollback', fail), /503/u);
  assert.deepEqual(objects.get(latest).bytes, previous);
  assert.ok(objects.has(feed));
  await run('rollback');
  assert.equal(changes.length, 6);
  assert.deepEqual(objects.get(feed).bytes, previousFeed);
});

test('partial immutable upload can resume without replacing the first file', async (t) => {
  const { run, call, objects, changes, plan } = await setup(t);
  const [first, second] = (await plan()).items;
  const fail = (method, path, ...args) =>
    method === 'PUT' && path === second.key
      ? new Response(null, { status: 503 })
      : call(method, path, ...args);
  await assert.rejects(run('files', fail), /503/u);
  await assert.rejects(run('feed'), /must be published first/u);
  assert.deepEqual(changes, [['PUT', first.key]]);
  await run('files');
  await run('rollback');
  assert.equal(changes.length, 2);
  assert.deepEqual(objects.get(first.key).bytes, first.bytes);
  assert.deepEqual(objects.get(second.key).bytes, second.bytes);
});

test('a lost PUT response cannot be turned into an ownership receipt', async (t) => {
  for (const key of [feed, latest]) {
    const { run, call, changes } = await setup(t);
    await run('files');
    if (key === latest) await run('feed');
    const lose = async (method, path, ...args) => {
      const result = await call(method, path, ...args);
      if (method === 'PUT' && path === key) throw new Error('lost response');
      return result;
    };
    const step = key === feed ? 'feed' : 'latest';
    await assert.rejects(run(step, lose), /lost response/u);
    await assert.rejects(run(step), /ownership/u);
    await assert.rejects(run('rollback'), /ownership/u);
    assert.equal(changes.length, key === feed ? 3 : 4);
  }
});

test('a rejected latest PUT permits feed-only rollback', async (t) => {
  const { run, call, objects, changes } = await setup(t);
  await run('files');
  await run('feed');
  const reject = (method, path, ...args) =>
    method === 'PUT' && path === latest
      ? new Response(null, { status: 412 })
      : call(method, path, ...args);
  await assert.rejects(run('latest', reject), /412/u);
  assert.deepEqual(await run('rollback'), ['restored native/releases.json']);
  assert.deepEqual(objects.get(latest).bytes, previous);
  assert.equal(changes.length, 4);
});

test('corrupt backup or a legacy feed blocks restoration', async (t) => {
  const { run, objects, changes, receipt } = await setup(t);
  await run('files');
  await run('feed');
  await run('latest');
  objects.set(legacy, objects.get(feed));
  await assert.rejects(run('rollback'), /must be absent/u);
  objects.delete(legacy);
  await writeFile(join(receipt, 'previous.json'), Buffer.alloc(436));
  await assert.rejects(run('rollback'), /previous/u);
  assert.equal(changes.length, 4);
});

test('a fresh decision may count only unchanged fixed files and the list of 1.1.0', async (t) => {
  const { objects, changes, plan, call, run } = await setup(t);
  const selected = await plan();
  const [image, zip] = selected.items;
  const initial = await inventory(selected, call);
  objects.set(image.key, { bytes: image.bytes });
  assert.deepEqual(
    await inventory(selected, call),
    [...initial, image.key].sort()
  );
  objects.delete(image.key);
  objects.set(zip.key, { bytes: Buffer.from('other zip') });
  await assert.rejects(inventory(selected, call), /Different fixed/u);
  await assert.rejects(run('files'), /Different fixed/u);
  assert.deepEqual(changes, []);
  objects.delete(zip.key);
  objects.set(feed, { bytes: selected.feed });
  await assert.rejects(inventory(selected, call));
});
test('an independent restore consumes the saved record and compares the public list to the expected bytes', async (t) => {
  const { objects, plan, call, receipt } = await setup(t);
  const selected = await plan();
  const approved = sha256('receipt');
  const worker = 'worker';
  const publicRead = async (path) =>
    new Response(
      objects.get(path.endsWith('/latest.json') ? latest : feed)?.bytes ?? null
    );
  const directory = receipt + '-stage';
  const saved = receipt + '-record';
  // Use the plan's checked digest, as the run does across process boundaries.
  const actual = sha256(
    await readFile(join(receipt.slice(0, -9), 'SHA256SUMS'))
  );
  await snapshot(
    { ...selected, approved: actual, directory },
    call,
    {
      worker,
      keys: await inventory(selected, call),
      previous_version: '1.1.0',
    },
    '123',
    publicRead
  );
  for (const step of ['files', 'feed', 'latest'])
    await STEPS[step](selected, call, directory);
  const journal_sha256 = await pack(directory, saved);
  const bytes = await readFile(saved);
  await assert.rejects(
    restore(
      bytes,
      { worker, publication_run: '123', journal_sha256: approved },
      receipt,
      call,
      publicRead
    )
  );
  await restore(
    bytes,
    { worker, publication_run: '123', journal_sha256 },
    receipt,
    call,
    publicRead
  );
  assert.deepEqual(objects.get(latest).bytes, previous);
  assert.deepEqual(objects.get(feed).bytes, previousFeed);
  await verifyRestored(call, publicRead);
  // The website may still give out the release, or nothing.
  for (const answer of ['wrong', null])
    await assert.rejects(verifyRestored(call, () => new Response(answer)));
  objects.set(feed, { bytes: selected.feed, etag: feedTag });
  await assert.rejects(verifyRestored(call, publicRead));
  objects.delete(feed);
  await assert.rejects(verifyRestored(call, publicRead));
});

test('a list that somebody else put back is never replaced again', async (t) => {
  const { run, objects, changes } = await setup(t);
  await run('files');
  await run('feed');
  objects.set(feed, { bytes: previousFeed, etag: feedTag });
  for (const name of ['feed', 'latest'])
    await assert.rejects(run(name), /ownership/u);
  // The way back has nothing left to do then.
  assert.deepEqual(await run('rollback'), []);
  assert.equal(changes.length, 3);
});
