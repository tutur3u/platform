import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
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
  isUpdate,
  OfferOver,
  readOffer,
  signedText,
  UpdateFailed,
} from '../../apps/desktop/app/src/main/update-core/offer.ts';
import {
  ATTEMPTED,
  receive,
} from '../../apps/desktop/app/src/main/update-core/receive.ts';
import {
  folderStore,
  httpStore,
  latestOffer,
} from '../../apps/desktop/app/src/main/update-core/store.ts';
import { makeOffer, offerAgain, signWith } from './offer.mjs';
import {
  alone,
  clean,
  makeRoom,
  offerNow,
  publish,
  verifyStore,
} from './pack.mjs';
import { createStoreServer } from './serve.mjs';

const signAs =
  ({ privateKey }) =>
  (record) =>
    sign(null, signedText(record), privateKey);
const M3 = '100.64.0.3';
const M3_6 = 'fd7a:115c:a1e0::3';
const NAME = 'Tuturuuu (Dev).app';
const PACK = new URL('./pack.mjs', import.meta.url).href;
const HOUR = 3_600_000;
const pem = (key, type) => key.export({ type, format: 'pem' }).toString();
const ours = generateKeyPairSync('ed25519');
const rule = {
  channel: 'dev',
  app: 'com.tuturuuu.desktop.dev',
  arch: 'arm64',
  offerKeys: [pem(ours.publicKey, 'spki')],
  requirement: 'anchor apple generic',
  longestMs: 24 * HOUR,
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
  const file = await makeOffer(record, signAs(ours), rule);
  await offerNow(at('store'), file);
  const server = createStoreServer(at('store'), [M3, M3_6]);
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
    return fetch(url, { ...init, headers: { 'x-forwarded-for': M3 } });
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
  await assert.rejects(makeOffer(record, signAs(other), rule));
  for (const change of [
    { app: 'com.tuturuuu.desktop.canary' },
    { expires: Date.now() - 1 },
  ])
    await assert.rejects(
      makeOffer({ ...record, ...change }, signAs(ours), rule)
    );
  // A withdrawal: a newer offer names the build that is good.
  const seen = join(at('root'), 'issued');
  const first = await store.offer(AbortSignal.timeout(5000));
  assert.equal(
    isUpdate(readOffer(first, rule, Date.now()), seen, '1056'),
    true
  );
  const back = { ...record, build: '1056', issued: record.issued + 1 };
  await offerNow(
    at('store'),
    await makeOffer(back, signAs(ours), rule, Date.now() + 1)
  );
  const now = Date.now() + 1;
  const next = readOffer(
    await store.offer(AbortSignal.timeout(5000)),
    rule,
    now
  );
  assert.equal(isUpdate(next, seen, '1056'), false);
  await offerNow(at('store'), first);
  const old = readOffer(
    await store.offer(AbortSignal.timeout(5000)),
    rule,
    now
  );
  assert.throws(() => isUpdate(old, seen, '1056'), why('refused'));
});

test('the server gives out the three kinds of files and nothing else', async (t) => {
  const { at, port } = await setUp(t);
  writeFileSync(at('secret'), 'secret');
  const hash = 'f'.repeat(64);
  symlinkSync(at('secret'), join(at('store'), 'pieces', hash));
  // Not with `fetch`, which tidies the path before it asks.
  const from = { 'x-forwarded-for': M3 };
  const ask = (path, options = { headers: from }) =>
    new Promise((done, fail) => {
      request({ host: '127.0.0.1', port, path, ...options }, (answer) => {
        answer.resume();
        answer.on('end', () => done(answer.statusCode));
      })
        .on('error', fail)
        .end();
    });
  assert.equal(await ask('/offer'), 200);
  assert.equal(await ask('/offer', { method: 'HEAD', headers: from }), 200);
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
  assert.equal(await ask('/offer', { method: 'PUT', headers: from }), 405);
  const other = { headers: { 'x-forwarded-for': M3_6 } };
  assert.equal(await ask('/offer', other), 200);
  // Nor to another device, or to the internet were it ever opened to it.
  for (const headers of [
    { ...from, 'tailscale-funnel-request': '?1' },
    { 'x-forwarded-for': '100.64.0.4' },
    { 'x-forwarded-for': `100.64.0.4, ${M3}` },
    {},
  ])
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
  // Too little room: the offer stays, and the next one is not made.
  await assert.rejects(makeRoom(at('store'), 1000), why('space'));
  // The newest three, and the one that is offered, which is older than they are.
  assert.equal(listOf('lists'), 4);
  const { bytes } = await makeRoom(at('store'));
  assert.ok(bytes > 1000);
  await clean(at('store'), 2);
  assert.equal(listOf('lists'), 3);
  await verifyStore(at('store'), list);
  const offer = readFileSync(join(at('store'), 'offer'));
  rmSync(join(at('store'), 'offer'));
  await clean(at('store'), 2);
  assert.equal(listOf('lists'), 2);
  writeFileSync(join(at('store'), 'offer'), offer);
  await assert.rejects(go({ root: fresh(at) }), why('server'));
});
const fresh = (at) => {
  mkdirSync(at('root2'), { mode: 0o700 });
  return at('root2');
};

test('an offer is repeated only for its own app, also when its time is over', async (t) => {
  const { at, record } = await setUp(t);
  const facts = {
    app: record.app,
    build: record.build,
    cdHash: record.cdHash,
    seal: record.seal,
  };
  const file = readFileSync(join(at('store'), 'offer'));
  for (const later of [HOUR, 72 * HOUR]) {
    const now = record.issued + later;
    const again = offerAgain(file, facts, rule, now);
    assert.deepEqual(again, {
      ...record,
      issued: now,
      expires: now + rule.longestMs,
    });
    readOffer(await makeOffer(again, signAs(ours), rule, now), rule, now);
  }
  const now = record.issued + HOUR;
  for (const change of Object.keys(facts))
    assert.throws(
      () => offerAgain(file, { ...facts, [change]: '1' }, rule, now),
      why('refused')
    );
  const changed = Buffer.from(file);
  changed[changed.length - 3] ^= 1;
  assert.throws(() => offerAgain(changed, facts, rule, now));
  assert.throws(
    () => offerAgain(file, facts, rule, record.issued),
    why('refused')
  );
});

test('only one program at a time changes the store', async (t) => {
  const { at } = await setUp(t);
  const busy = join(at('store'), '.busy');
  writeFileSync(busy, String(process.ppid));
  await assert.rejects(alone(at('store')), /Another program/);
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(busy, String(gone));
  await alone(at('store'));
  assert.equal(readFileSync(busy, 'utf8'), String(process.pid));
  await assert.rejects(alone(at('store')), /Another program/);
  rmSync(busy);
  // Several find what the same lost program has left. At most one goes on.
  writeFileSync(busy, String(gone));
  const claim = `import { alone } from ${JSON.stringify(PACK)};
    await alone(process.argv[1]); await new Promise((go) => setTimeout(go, 3000));`;
  const ends = await Promise.all(
    Array.from({ length: 4 }, async () => {
      const args = ['--input-type=module', '-e', claim, at('store')];
      const [code] = await once(spawn(process.execPath, args), 'exit');
      return code;
    })
  );
  assert.ok(ends.filter((code) => code === 0).length <= 1, String(ends));
});

test('a build that was made on this Mac does not travel at all', async (t) => {
  const { at, asked, close, go } = await setUp(t);
  const near = folderStore(at('store'));
  const signal = AbortSignal.timeout(5000);
  const offer = await latestOffer([near], rule, signal);
  await close();
  const slot = await go({ near, offer });
  assert.deepEqual(look(join(slot, NAME)), look(at('new.app')));
  assert.deepEqual(asked, []);
});

test('what the near store lacks or has wrong comes from the other one', async (t) => {
  const { at, asked, go } = await setUp(t);
  cpSync(at('store'), at('near'), { recursive: true });
  const slot = await go();
  rmSync(slot, { recursive: true });
  const used = asked.filter((path) => path.startsWith('/pieces/'));
  const [gone, changed, linked] = used.map((path) => join(at('near'), path));
  rmSync(gone);
  writeFileSync(changed, brotliCompressSync(noise(20_000, 'other')));
  cpSync(linked, at('elsewhere'));
  rmSync(linked);
  symlinkSync(at('elsewhere'), linked);
  asked.length = 0;
  const again = await go({ near: folderStore(at('near')) });
  assert.deepEqual(look(join(again, NAME)), look(at('new.app')));
  assert.deepEqual(asked.slice(1).sort(), used.slice(0, 3).sort());
});

test('of several stores the newest good offer counts', async (t) => {
  const { at, close, record, store } = await setUp(t);
  const signal = AbortSignal.timeout(20_000);
  const near = folderStore(at('near'));
  mkdirSync(at('near'));
  const say = async (change, who = ours, now) =>
    offerNow(
      at('near'),
      now
        ? await makeOffer({ ...record, ...change }, signAs(who), rule, now)
        : Buffer.concat(
            [Buffer.from(JSON.stringify({ ...record, ...change }))].flatMap(
              (bytes) => [signAs(who)(bytes), bytes]
            )
          )
    );
  const first = () => latestOffer([near, store], rule, signal);
  // Nothing near, something wrong near, and something older near.
  assert.equal((await first()).build, '1057');
  await say({ build: '1099' }, generateKeyPairSync('ed25519'));
  assert.equal((await first()).build, '1057');
  await say({ build: '1056', issued: record.issued - 1 });
  assert.equal((await first()).build, '1057');
  await say({ build: '1058', issued: record.issued + 1 }, ours, Date.now() + 1);
  assert.equal((await first()).build, '1058');
  // The other store is away. Then an old or wrong one near is no offer either.
  await close();
  assert.equal((await first()).build, '1058');
  await say({ build: '1099' }, generateKeyPairSync('ed25519'));
  await assert.rejects(first(), why('offline'));
  await assert.rejects(
    latestOffer([store, near], rule, signal),
    why('refused')
  );
});

test('the program that signs gets only the record, and a refusal stops the offer', async (t) => {
  const { at, record } = await setUp(t);
  const program = at('signer');
  // Stands in for signer.swift, which needs a Mac.
  writeFileSync(
    program,
    `#!/bin/sh\n[ "$*" = "sign 1 /an app" ] || exit 3\ncat > "${at('got')}"\nexit 1\n`,
    { mode: 0o755 }
  );
  await assert.rejects(
    makeOffer(record, signWith(program, '1', '/an app'), rule)
  );
  assert.equal(readFileSync(at('got'), 'utf8'), JSON.stringify(record));
});

test('a damaged build is made again, and a tried one is kept and never retried', async (t) => {
  const { at, asked, go } = await setUp(t);
  const slot = await go();
  const unused = join(at('root'), `stage-${'c'.repeat(40)}`);
  const last = join(at('root'), `stage-${'d'.repeat(40)}`);
  for (const folder of [unused, last]) mkdirSync(folder, { mode: 0o700 });
  writeFileSync(join(last, ATTEMPTED), '{}');
  const plist = join(slot, NAME, 'Contents/Info.plist');
  writeFileSync(plist, 'damaged');
  const assess = async (app) => {
    const text = readFileSync(join(app, 'Contents/Info.plist'), 'utf8');
    if (text !== 'build 1057') throw new UpdateFailed('refused');
  };
  assert.equal(await go({ assess }), slot);
  assert.equal(readFileSync(plist, 'utf8'), 'build 1057');
  assert.equal(existsSync(unused), false);
  // It may hold the last app and the way back.
  assert.equal(existsSync(last), true);
  // Without an answer from macOS, nobody knows that it is damaged.
  const unclear = async () => {
    throw new UpdateFailed('unknown');
  };
  await assert.rejects(go({ assess: unclear }), why('unknown'));
  assert.equal(existsSync(plist), true);
  writeFileSync(join(slot, ATTEMPTED), '{}');
  asked.length = 0;
  await assert.rejects(go(), why('refused'));
  assert.deepEqual(asked, ['/offer']);
  assert.equal(existsSync(plist), true);
});

test('a refusal does not make it load everything again', async (t) => {
  const { at, asked, go } = await setUp(t);
  const assess = async () => {
    throw new UpdateFailed('refused');
  };
  await assert.rejects(go({ assess }), why('refused'));
  const pieces = readdirSync(join(at('root'), 'pieces'));
  const damaged = join(at('root'), 'pieces', pieces[0]);
  const { size } = lstatSync(damaged);
  writeFileSync(damaged, noise(size, 'damaged'));
  asked.length = 0;
  // Only the piece that the disk has damaged is loaded once more, and until it
  // is here and right, nobody is told that everything is.
  const steps = [];
  await go({ progress: (now) => steps.push(now) });
  assert.equal(asked.filter((path) => path.startsWith('/pieces/')).length, 1);
  const last = steps.at(-1);
  assert.equal(last.done, last.total);
  assert.ok(
    steps.slice(0, -1).every(({ done, total }) => done <= total - size),
    'the damaged piece was counted'
  );
});

test('an unchanged file that changes while it is copied is not taken', async (t) => {
  const { at, go } = await setUp(t);
  const program = join(at('old.app'), 'Contents/MacOS/program');
  const progress = () => writeFileSync(program, noise(300_000, 'changed'));
  await assert.rejects(go({ progress }), why('refused'));
});
