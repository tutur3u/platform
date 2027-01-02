import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { brotliCompressSync } from 'node:zlib';
import { checkList, readList } from '../src/main/update-core/list.ts';
import {
  isUpdate,
  type Offer,
  OfferOver,
  readOffer,
  type Rule,
  signedText,
  UpdateFailed,
} from '../src/main/update-core/offer.ts';
import { cut, LARGEST, sha256 } from '../src/main/update-core/pieces.ts';
import { storeAddress } from '../src/main/update-core/store.ts';

const HOUR = 3_600_000;
const now = 1_800_000_000_000;
const ours = generateKeyPairSync('ed25519');
const theirs = generateKeyPairSync('ed25519');
const pem = ({ publicKey }: typeof ours) =>
  publicKey.export({ type: 'spki', format: 'pem' }).toString();
const rule: Rule = {
  channel: 'dev',
  app: 'com.tuturuuu.desktop.dev',
  arch: 'arm64',
  offerKeys: [pem(ours)],
  requirement: 'anchor apple generic',
  longestMs: 7 * 24 * HOUR,
};
const offer: Offer = {
  schema: 1,
  channel: 'dev',
  app: rule.app,
  target: 'darwin-arm64',
  source: 'a'.repeat(40),
  build: '1057',
  minimumBuild: '1050',
  issued: now - HOUR,
  expires: now + HOUR,
  cdHash: 'b'.repeat(40),
  seal: 'c'.repeat(64),
  list: { sha256: 'd'.repeat(64), size: 9 },
};
const signed = (record: Buffer, key = ours.privateKey, text = signedText) =>
  Buffer.concat([sign(null, text(record), key), record]);
const fileOf = (change: object, key = ours.privateKey) =>
  signed(Buffer.from(JSON.stringify({ ...offer, ...change })), key);
const isRefused = (error: unknown) =>
  error instanceof UpdateFailed && error.why === 'refused';

test('an offer counts only with our signature, for this purpose and unchanged', () => {
  const good = fileOf({});
  assert.deepEqual(readOffer(good, rule, now), offer);
  assert.throws(
    () => readOffer(fileOf({}, theirs.privateKey), rule, now),
    isRefused
  );
  const record = Buffer.from(JSON.stringify(offer));
  assert.throws(
    () =>
      readOffer(
        signed(record, ours.privateKey, (text) => text),
        rule,
        now
      ),
    isRefused
  );
  for (let at = 0; at < good.length; at += 7) {
    const changed = Buffer.from(good);
    changed[at]! ^= 1;
    assert.throws(() => readOffer(changed, rule, now), isRefused, String(at));
  }
  for (const bytes of [
    Buffer.alloc(0),
    good.subarray(0, 64),
    Buffer.alloc(5000),
  ])
    assert.throws(() => readOffer(bytes, rule, now), isRefused);
});

test('an offer that we signed for something else does not count here', () => {
  const wrong: object[] = [
    { channel: 'canary' },
    { app: 'com.tuturuuu.desktop.canary' },
    { target: 'darwin-x64' },
    { schema: 2 },
    { extra: true },
    { source: 'main' },
    { build: '01057' },
    { build: 1057 },
    { minimumBuild: '1057' },
    { cdHash: 'b'.repeat(39) },
    { seal: 'C'.repeat(64) },
    { list: { sha256: 'd'.repeat(64), size: 0 } },
    { list: { sha256: 'd'.repeat(64), size: 9e9 } },
    { list: { sha256: '../'.repeat(21) + 'd', size: 9 } },
    { issued: now + HOUR, expires: now + 2 * HOUR },
    { issued: now - HOUR, expires: now + 8 * 24 * HOUR },
  ];
  for (const change of wrong)
    assert.throws(
      () => readOffer(fileOf(change), rule, now),
      isRefused,
      JSON.stringify(change)
    );
  // The same record written in another way is not what we make.
  const spaced = Buffer.from(JSON.stringify(offer, null, 1));
  assert.throws(() => readOffer(signed(spaced), rule, now), isRefused);
});

test('an offer that has ended says so, and only if all else is right', () => {
  const over = { expires: now };
  assert.throws(
    () => readOffer(fileOf(over), rule, now),
    (error: unknown) => error instanceof OfferOver && error.endedAt === now
  );
  assert.throws(
    () => readOffer(fileOf({ ...over, channel: 'canary' }), rule, now),
    isRefused
  );
});

const seenIn = (t: TestContext) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'offer-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return join(root, 'issued');
};

test('only a newer build is an update, and only from a build that may take it', (t) => {
  const seen = seenIn(t);
  assert.equal(isUpdate(offer, seen, '1056'), true);
  assert.equal(isUpdate(offer, seen, '1050'), true);
  assert.equal(isUpdate(offer, seen, '1057'), false);
  assert.equal(isUpdate(offer, seen, '1058'), false);
  // As numbers: in text, "999" comes after "1057".
  assert.throws(() => isUpdate(offer, seen, '999'), isRefused);
  assert.throws(() => isUpdate(offer, seen, undefined), UpdateFailed);
});

test('a withdrawal is remembered, although it offers nothing new', (t) => {
  const seen = seenIn(t);
  assert.equal(isUpdate(offer, seen, '1056'), true);
  const back = { ...offer, build: '1056', issued: offer.issued + 1 };
  assert.equal(isUpdate(back, seen, '1056'), false);
  assert.throws(() => isUpdate(offer, seen, '1056'), isRefused);
  assert.equal(readFileSync(seen, 'utf8'), String(back.issued));
  for (const broken of ['', 'x', '1'.repeat(40)]) {
    writeFileSync(seen, broken);
    assert.throws(() => isUpdate(back, seen, '1055'), UpdateFailed, broken);
  }
});

test('a private key can not stand in the rule of an app', () => {
  const whole = ours.privateKey.export({ type: 'pkcs8', format: 'pem' });
  for (const key of [
    whole.toString(),
    rule.offerKeys[0] + whole.toString(),
    whole.toString() + rule.offerKeys[0],
  ])
    assert.throws(
      () => readOffer(fileOf({}), { ...rule, offerKeys: [key] }, now),
      isRefused
    );
});

test('a list can not reach anything outside of the app', () => {
  const folder = { path: 'Contents', is: 'folder' };
  const hash = 'e'.repeat(64);
  const file = {
    path: 'Contents/a',
    is: 'file',
    runs: false,
    pieces: [[hash, 5]],
  };
  const link = { path: 'Contents/b', is: 'link', to: 'a' };
  const check = (...entries: unknown[]) => checkList({ schema: 1, entries });
  check(folder, file, link);
  check(folder, { ...link, to: '../Contents/a' });
  const at = (path: string, to: string) => ({ path, is: 'link', to });
  const deep = ['F', 'F/Versions', 'F/Versions/A'].map((path) => ({
    path,
    is: 'folder',
  }));
  // As in each framework of a Mac app.
  check(
    ...deep,
    at('F/Versions/Current', 'A'),
    at('F/Code', 'Versions/Current/Code')
  );
  const wrong: unknown[][] = [
    [],
    [null],
    [file],
    [folder, { ...file, path: '../a' }],
    [folder, { ...file, path: '/a' }],
    [folder, { ...file, path: 'Contents//a' }],
    [folder, { ...file, path: 'Contents/./a' }],
    [folder, { ...file, path: 'Contents/a\0' }],
    [folder, file, file],
    [folder, file, { ...file, path: 'Contents/A' }],
    [
      folder,
      { ...file, path: 'Contents/é' },
      { ...file, path: 'Contents/e\u0301' },
    ],
    [folder, { ...link, to: '/etc' }],
    [folder, { ...link, to: '../../x' }],
    [folder, { ...link, to: '../../App.app/Contents' }],
    // Nothing is written through a link or below a file.
    [folder, { ...link, to: '.' }],
    // Each step looks harmless, and together they lead out.
    [
      ...deep,
      at('F/Versions/A/up', '../..'),
      at('F/out', 'Versions/A/up/../../x'),
    ],
    [folder, at('Contents/b', 'c'), at('Contents/c', 'b')],
    [folder, link, { ...file, path: 'Contents/b/c' }],
    [folder, file, { ...file, path: 'Contents/a/c' }],
    [folder, { ...file, runs: 1 }],
    [folder, { ...file, mode: 0o4755 }],
    [folder, { ...file, pieces: [[hash, 0]] }],
    [folder, { ...file, pieces: [[hash, LARGEST + 1]] }],
    [folder, { ...file, pieces: [['../x', 5]] }],
    [folder, { ...file, is: 'device' }],
    [folder, { ...file, pieces: Array(9000).fill([hash, LARGEST]) }],
  ];
  for (const entries of wrong)
    assert.throws(
      () => check(...entries),
      isRefused,
      JSON.stringify(entries).slice(0, 200)
    );
});

test('only the list that the offer names is read, however good another one is', async () => {
  const pack = (path: string) =>
    brotliCompressSync(
      JSON.stringify({ schema: 1, entries: [{ path, is: 'folder' }] })
    );
  const [named, other] = [pack('Contents'), pack('Elsewhere')];
  const list = { sha256: sha256(named), size: named.length };
  const { entries } = await readList(named, { list });
  assert.equal(entries[0]?.path, 'Contents');
  await assert.rejects(
    readList(other, { list: { ...list, size: other.length } }),
    isRefused
  );
  await assert.rejects(
    readList(named, { list: { ...list, size: list.size + 1 } }),
    isRefused
  );
});

test('the store is an address inside of our private network, and nothing else', () => {
  const good = 'https://a-mac.tail-name.ts.net:8453';
  assert.equal(storeAddress(good), good);
  for (const bad of [
    undefined,
    '',
    'http://a-mac.tail-name.ts.net',
    'https://example.com',
    'https://ts.net',
    'https://a.b.ts.net.example.com',
    'https://me:pw@a-mac.tail-name.ts.net',
    'https://a-mac.tail-name.ts.net/path',
    'https://a-mac.tail-name.ts.net?x=1',
  ])
    assert.throws(() => storeAddress(bad), UpdateFailed, String(bad));
});

test('the cuts stay the same for both sides', () => {
  const bytes = Buffer.alloc(1024 * 1024);
  for (let i = 0, x = 1; i < bytes.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    bytes[i] = x >>> 24;
  }
  const cuts: number[] = [];
  for (let at = 0; at < bytes.length;) cuts.push((at = cut(bytes, at, true)));
  // Fixed numbers: other cuts would make every app load everything once more.
  assert.deepEqual(cuts.slice(0, 4), [101794, 137180, 172125, 245316]);
  assert.ok(cuts.length > 4);
  assert.equal(cut(Buffer.alloc(LARGEST * 2), 0, false), LARGEST);
  assert.equal(cut(Buffer.alloc(100), 0, false), 0);
  assert.equal(cut(Buffer.alloc(100), 0, true), 100);
});

test('while one key replaces another, both count, and afterwards only the new one', (t) => {
  const first = { ...rule, offerKeys: [pem(ours)] };
  const between = { ...rule, offerKeys: [pem(ours), pem(theirs)] };
  const after = { ...rule, offerKeys: [pem(theirs)] };
  const byOld = fileOf({});
  const byNew = fileOf({ issued: offer.issued + 1 }, theirs.privateKey);
  assert.throws(() => readOffer(byNew, first, now), isRefused);
  assert.equal(readOffer(byOld, between, now).build, '1057');
  const newer = readOffer(byNew, between, now);
  assert.throws(() => readOffer(byOld, after, now), isRefused);
  assert.equal(readOffer(byNew, after, now).build, '1057');
  // What was seen counts for both keys, so neither brings an older one back.
  const path = seenIn(t);
  assert.equal(isUpdate(newer, path, '1056'), true);
  assert.throws(
    () => isUpdate(readOffer(byOld, between, now), path, '1056'),
    isRefused
  );
  const third = generateKeyPairSync('ed25519');
  for (const offerKeys of [
    [],
    [pem(ours), pem(ours)],
    [pem(ours), pem(ours).trimEnd()],
    [pem(ours), pem(theirs), pem(third)],
    [pem(ours), ''],
    pem(ours) as unknown as string[],
  ])
    assert.throws(
      () => readOffer(byOld, { ...rule, offerKeys }, now),
      isRefused
    );
});
