import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as turn } from 'node:timers/promises';
import { brotliCompressSync } from 'node:zlib';
import {
  isNewer,
  notReplaced,
  OfferOver,
  readOffer,
  UpdateFailed,
} from '../../apps/desktop/app/src/main/update-core/offer.ts';
import { receive } from '../../apps/desktop/app/src/main/update-core/receive.ts';
import { httpStore } from '../../apps/desktop/app/src/main/update-core/store.ts';
import { signOffer } from './offer.mjs';
import { clean, offerNow, publish, verifyStore } from './pack.mjs';
import { createStoreServer } from './serve.mjs';

const NAME = 'Tuturuuu (Dev).app';
const HOUR = 3_600_000;
const pem = (key, type) => key.export({ type, format: 'pem' }).toString();
const ours = generateKeyPairSync('ed25519');
const rule = {
  channel: 'dev',
  app: 'com.tuturuuu.desktop.dev',
  arch: 'arm64',
  offerKey: pem(ours.publicKey, 'spki'),
  longestMs: 7 * 24 * HOUR,
};
/** Looks like chance, and is the same in every run. */
const noise = (length, seed) =>
  createHash('shake256', { outputLength: length }).update(seed).digest();
const why = (reason) => (error) =>
  error instanceof UpdateFailed && error.why === reason;

/** An app with what real ones have: links, a program, an empty and a large file. */
function makeApp(app, build, large, engine) {
  const inside = join(app, 'Contents');
  mkdirSync(join(inside, 'MacOS'), { recursive: true });
  mkdirSync(join(inside, 'Frameworks/F.framework/Versions/A'), {
    recursive: true,
  });
  writeFileSync(join(inside, 'Info.plist'), `build ${build}`);
  writeFileSync(join(inside, 'empty'), '');
  writeFileSync(join(inside, 'MacOS/program'), engine);
  chmodSync(join(inside, 'MacOS/program'), 0o755);
  writeFileSync(join(inside, 'app.asar'), large);
  writeFileSync(join(inside, 'Frameworks/F.framework/Versions/A/F'), 'f');
  symlinkSync('A', join(inside, 'Frameworks/F.framework/Versions/Current'));
  symlinkSync('Versions/Current/F', join(inside, 'Frameworks/F.framework/F'));
}
const look = (root, path = '') =>
  readdirSync(join(root, path))
    .sort()
    .flatMap((name) => {
      const one = path ? `${path}/${name}` : name;
      const info = lstatSync(join(root, one));
      if (info.isDirectory()) return [[one], ...look(root, one)];
      if (info.isSymbolicLink()) return [[one, readlinkSync(join(root, one))]];
      const text = readFileSync(join(root, one)).toString('base64');
      return [[one, (info.mode & 0o111) !== 0, text]];
    });

async function setUp(t) {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'update-store-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const at = (name) => join(base, name);
  const large = noise(3_000_000, 'large');
  const engine = noise(300_000, 'engine');
  makeApp(at('old.app'), 1056, large, engine);
  // Four new lines, far from each other, so at least four pieces are new.
  const moved = Buffer.concat(
    [0, 1, 2, 3].flatMap((i) => [
      large.subarray(i * 750_000, i * 750_000 + 400_000),
      Buffer.from(`new line ${i}`),
      large.subarray(i * 750_000 + 400_000, (i + 1) * 750_000),
    ])
  );
  makeApp(at('new.app'), 1057, moved, engine);
  mkdirSync(at('root'), { mode: 0o700 });
  await publish(at('old.app'), at('store'));
  const { list, added } = await publish(at('new.app'), at('store'));
  const now = Date.now();
  const record = {
    ...{ schema: 1, channel: 'dev', app: rule.app, target: 'darwin-arm64' },
    ...{ source: 'a'.repeat(40), build: '1057', minimumBuild: '1050' },
    ...{ issued: now, expires: now + HOUR },
    ...{ cdHash: 'b'.repeat(40), seal: 'c'.repeat(64), list },
  };
  const file = signOffer(record, pem(ours.privateKey, 'pkcs8'), rule);
  await offerNow(at('store'), file);
  const server = createStoreServer(at('store'));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const close = () =>
    new Promise((done) => {
      server.closeAllConnections();
      server.close(done);
    });
  t.after(close);
  const { port } = server.address();
  const asked = [];
  const store = httpStore(`http://127.0.0.1:${port}`, (url, init) => {
    asked.push(new URL(url).pathname);
    return fetch(url, init);
  });
  const current = async () =>
    readOffer(await store.offer(AbortSignal.timeout(5000)), rule, Date.now());
  const go = async (change = {}) =>
    receive({
      root: at('root'),
      name: NAME,
      installed: at('old.app'),
      offer: change.offer ?? (await current()),
      store,
      signal: new AbortController().signal,
      assess: async () => {},
      ...change,
    });
  /** No finished build, no half one, and the app that runs is as it was. */
  const before = look(at('old.app'));
  const isUntouched = () => {
    const left = readdirSync(at('root')).filter((name) => name !== 'pieces');
    assert.deepEqual(left, []);
    assert.deepEqual(look(at('old.app')), before);
  };
  return {
    at,
    added,
    asked,
    close,
    go,
    isUntouched,
    port,
    record,
    store,
    list,
  };
}

test('a new build arrives whole, and only its new pieces travel', async (t) => {
  const { at, added, asked, go, list, store } = await setUp(t);
  const steps = [];
  const slot = await go({ progress: (now) => steps.push(now) });
  assert.deepEqual(look(join(slot, NAME)), look(at('new.app')));
  const pieces = asked.filter((path) => path.startsWith('/pieces/'));
  assert.equal(pieces.length, added.pieces);
  // Four places and Info.plist. A cut next to one of them may move too.
  assert.ok(pieces.length >= 5 && pieces.length <= 9, String(pieces.length));
  const { done, total } = steps.at(-1);
  assert.equal(done, total);
  assert.ok(total < 1_500_000);
  assert.ok(steps.every((one, i) => i === 0 || one.done >= steps[i - 1].done));
  assert.ok((await verifyStore(at('store'), list)) > 20);
  assert.deepEqual(readdirSync(at('root')), [`stage-${'b'.repeat(40)}`]);
  // It is there already, so nothing is loaded again, but it is verified again.
  asked.length = 0;
  let times = 0;
  await go({ assess: async () => void times++ });
  assert.deepEqual(asked, ['/offer']);
  assert.equal(times, 1);
  assert.ok(store);
});

test('a changed, cut off or wrong file in the store is never taken', async (t) => {
  const { at, go, isUntouched, asked, list } = await setUp(t);
  const seen = [];
  const good = await go();
  for (const path of asked) if (path.startsWith('/pieces/')) seen.push(path);
  rmSync(good, { recursive: true });
  const victim = join(at('store'), seen[0]);
  const packed = readFileSync(victim);
  const bad = {
    'another piece': brotliCompressSync(noise(20_000, 'other')),
    'not packed': noise(20_000, 'other'),
    'cut off': packed.subarray(0, packed.length - 9),
    'grows without end': brotliCompressSync(Buffer.alloc(50_000_000)),
  };
  for (const [name, bytes] of Object.entries(bad)) {
    writeFileSync(victim, bytes);
    await assert.rejects(go(), why('refused'), name);
    isUntouched();
  }
  writeFileSync(victim, noise(2_000_000, 'other'));
  await assert.rejects(go(), why('server'), 'too large');
  isUntouched();
  rmSync(victim);
  await assert.rejects(go(), why('server'), 'gone');
  isUntouched();
  writeFileSync(victim, packed);
  const listFile = join(at('store'), 'lists', list.sha256);
  const listBytes = readFileSync(listFile);
  writeFileSync(listFile, Buffer.concat([listBytes, Buffer.from(' ')]));
  await assert.rejects(go(), why('refused'), 'a longer list');
  isUntouched();
  // As long as the right one, but not the one that the offer names.
  const other = Buffer.from(listBytes);
  other[other.length - 1] ^= 1;
  writeFileSync(listFile, other);
  let isBuilt = false;
  const assess = async () => void (isBuilt = true);
  await assert.rejects(go({ assess }), why('refused'), 'a changed list');
  assert.equal(isBuilt, false);
  isUntouched();
  writeFileSync(listFile, listBytes);
  // With the right files again, the next attempt works.
  await go();
});

test('an app that macOS does not find signed by us is thrown away', async (t) => {
  const { go, isUntouched } = await setUp(t);
  const assess = async () => {
    throw new UpdateFailed('refused');
  };
  await assert.rejects(go({ assess }), why('refused'));
  isUntouched();
});

test('without the store nothing happens, and what is loaded stays', async (t) => {
  const { at, close, go, isUntouched, record, store } = await setUp(t);
  const offer = readOffer(
    await store.offer(AbortSignal.timeout(5000)),
    rule,
    Date.now()
  );
  const first = [];
  const broken = {
    ...store,
    async piece(hash, signal) {
      if (first.length < 2) {
        first.push(store.piece(hash, signal));
        return first.at(-1);
      }
      // The network goes away once two pieces are on the disk.
      await Promise.all(first);
      const folder = join(at('root'), 'pieces');
      while (
        readdirSync(folder).filter((name) => name.length === 64).length < 2
      )
        await turn(5);
      throw new UpdateFailed('offline');
    },
  };
  await assert.rejects(go({ offer, store: broken }), why('offline'));
  isUntouched();
  const kept = readdirSync(join(at('root'), 'pieces'));
  assert.equal(kept.length, 2);
  const again = [];
  const counted = {
    ...store,
    piece(hash, signal) {
      again.push(hash);
      return store.piece(hash, signal);
    },
  };
  const slot = await go({ offer, store: counted });
  assert.ok(kept.every((hash) => !again.includes(hash)));
  await close();
  await assert.rejects(store.offer(AbortSignal.timeout(5000)), why('offline'));
  // The build that is set aside can still be verified and used.
  assert.equal(await go({ offer }), slot);
  assert.equal(record.build, '1057');
});

test('it stops when it is called off, when the offer ends and when the disk is full', async (t) => {
  const { go, isUntouched, record } = await setUp(t);
  const stop = new AbortController();
  await assert.rejects(
    go({ signal: stop.signal, progress: () => stop.abort() }),
    { name: 'AbortError' }
  );
  isUntouched();
  let isLate = false;
  await assert.rejects(
    go({
      now: () => (isLate ? record.expires : Date.now()),
      assess: async () => {
        isLate = true;
      },
    }),
    OfferOver
  );
  isUntouched();
  await assert.rejects(go({ free: async () => 2 ** 30 }), why('space'));
  isUntouched();
});

test('what a power loss has left is cleared, and a half build never counts', async (t) => {
  const { at, go } = await setUp(t);
  mkdirSync(join(at('root'), '.build-lost'));
  mkdirSync(join(at('root'), 'pieces'), { mode: 0o700 });
  writeFileSync(join(at('root'), 'pieces/abc.new'), 'half');
  await go();
  assert.equal(existsSync(join(at('root'), '.build-lost')), false);
  assert.equal(readdirSync(at('root')).length, 1);
});

test('the app that runs changes meanwhile: nothing mixed comes out', async (t) => {
  const { at, go } = await setUp(t);
  const other = {
    progress() {
      writeFileSync(
        join(at('old.app'), 'Contents/app.asar'),
        noise(3_000_000, 'changed')
      );
    },
  };
  await assert.rejects(go(other), why('refused'));
  assert.deepEqual(
    readdirSync(at('root')).filter((name) => name !== 'pieces'),
    []
  );
});

test('only the key that the app trusts can make an offer', async (t) => {
  const { at, record, store } = await setUp(t);
  const other = generateKeyPairSync('ed25519');
  assert.throws(() => signOffer(record, pem(other.privateKey, 'pkcs8'), rule));
  const key = pem(ours.privateKey, 'pkcs8');
  for (const change of [
    { app: 'com.tuturuuu.desktop.canary' },
    { expires: Date.now() - 1 },
  ])
    assert.throws(() => signOffer({ ...record, ...change }, key, rule));
  // A withdrawal: a newer offer names the build that is good.
  const seen = join(at('root'), 'issued');
  const first = await store.offer(AbortSignal.timeout(5000));
  notReplaced(seen, readOffer(first, rule, Date.now()));
  const back = { ...record, build: '1056', issued: record.issued + 1 };
  await offerNow(at('store'), signOffer(back, key, rule, Date.now() + 1));
  const now = Date.now() + 1;
  const next = readOffer(
    await store.offer(AbortSignal.timeout(5000)),
    rule,
    now
  );
  notReplaced(seen, next);
  assert.equal(isNewer(next, '1056'), false);
  await offerNow(at('store'), first);
  const old = readOffer(
    await store.offer(AbortSignal.timeout(5000)),
    rule,
    now
  );
  assert.throws(() => notReplaced(seen, old), why('refused'));
});

test('the server gives out the three kinds of files and nothing else', async (t) => {
  const { at, port } = await setUp(t);
  writeFileSync(at('secret'), 'secret');
  const hash = 'f'.repeat(64);
  symlinkSync(at('secret'), join(at('store'), 'pieces', hash));
  // Not with `fetch`, which tidies the path before it asks.
  const ask = (path, options = {}) =>
    new Promise((done, fail) => {
      request({ host: '127.0.0.1', port, path, ...options }, (answer) => {
        answer.resume();
        answer.on('end', () => done(answer.statusCode));
      })
        .on('error', fail)
        .end();
    });
  assert.equal(await ask('/offer'), 200);
  assert.equal(await ask('/offer', { method: 'HEAD' }), 200);
  for (const path of [
    '/',
    '/pieces',
    '/pieces/',
    `/pieces/${hash}`,
    `/pieces/${'e'.repeat(64)}`,
    '/../secret',
    '/pieces/../../secret',
    '/pieces/%2e%2e/%2e%2e/secret',
    '/offer?x',
    '//offer',
  ])
    assert.equal(await ask(path), 404, path);
  assert.equal(await ask('/offer', { method: 'PUT' }), 405);
  // Were it ever opened to the internet, it still gives nothing out.
  const headers = { 'tailscale-funnel-request': '?1' };
  assert.equal(await ask('/offer', { headers }), 404);
});

test('cleaning keeps all that the kept lists need', async (t) => {
  const { at, go, list } = await setUp(t);
  for (const build of [1, 2, 3]) {
    cpSync(at('new.app'), at(`x${build}`), {
      recursive: true,
      verbatimSymlinks: true,
    });
    writeFileSync(
      join(at(`x${build}`), 'Contents/own'),
      noise(50_000, `own ${build}`)
    );
    // So each list, also the last one that is kept, has a piece of its own.
    writeFileSync(join(at(`x${build}`), 'Contents/Info.plist'), `x ${build}`);
    await publish(at(`x${build}`), at('store'));
  }
  await assert.rejects(clean(at('store'), 1));
  const listOf = (name) => readdirSync(join(at('store'), name)).length;
  const before = listOf('pieces');
  // Only the lists of the first build and its own pieces are old now.
  const removed = await clean(at('store'), 4);
  assert.ok(removed > 0);
  assert.equal(listOf('pieces'), before - removed);
  assert.equal(listOf('lists'), 4);
  await verifyStore(at('store'), list);
  await go();
  await clean(at('store'), 2);
  assert.equal(listOf('lists'), 2);
  await assert.rejects(go({ root: fresh(at) }), why('server'));
});
const fresh = (at) => {
  mkdirSync(at('root2'), { mode: 0o700 });
  return at('root2');
};
