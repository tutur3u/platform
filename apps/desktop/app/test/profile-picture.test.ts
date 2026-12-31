import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { session } = await import('./fake-electron.ts');
const { lookAt, pictureAddress, readPicture } =
  await import('../src/main/profile/picture.ts');
import type { MayAsk } from '../src/main/profile/account.ts';
const { Account } = await import('../src/main/profile/account.ts');

const FOLDER =
  'https://nzamlzqfdwaaxdefwraj.supabase.co/storage/v1/object/public/avatars/';
const MINE = `${FOLDER}anna/0b1c.webp`;

/** The beginning of a picture with this size. */
const png = (width: number, height = width) => {
  const bytes = Buffer.alloc(40);
  bytes.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};
const jpeg = (width: number, height: number) => {
  const bytes = Buffer.from('ffd8ffe000040000ffc2000b080000000003', 'hex');
  bytes.writeUInt16BE(height, 13);
  bytes.writeUInt16BE(width, 15);
  return bytes;
};
const webp = (part: string, rest: string) =>
  Buffer.concat([
    Buffer.from(`RIFF\0\0\0\0WEBP${part}\0\0\0\0`, 'latin1'),
    Buffer.from(rest, 'hex'),
  ]);

type Asked = { name: string; url: string; init: RequestInit };
/** The website answers like this, whatever session asks it. */
function answering(
  t: test.TestContext,
  answer: (stop: AbortSignal) => Promise<Response> | Response
) {
  const asked: Asked[] = [];
  const { fromPartition } = session;
  t.mock.method(session, 'fromPartition', (name: string) =>
    Object.assign(Object.create(fromPartition(name)), {
      fetch: async (url: string, init: RequestInit) => {
        asked.push({ name, url, init });
        return answer(init.signal as AbortSignal);
      },
    })
  );
  return asked;
}
const never = new AbortController().signal;
const body = (bytes: Buffer, init?: ResponseInit) =>
  new Response(new Uint8Array(bytes), init);

test('only our own folder of pictures counts as an address', () => {
  for (const good of [
    MINE,
    `${FOLDER}anna/1770694181366.jpg`,
    `${FOLDER}0b1c-22`,
  ])
    assert.equal(pictureAddress(good), good);
  const { host } = new URL(FOLDER);
  const elsewhere = [
    ...[null, undefined, 7, {}, '', 'anna/0b1c.webp', FOLDER],
    'https://evil.example/storage/v1/object/public/avatars/a.webp',
    FOLDER.replace(host, `${host}.evil.example`) + 'a.webp',
    FOLDER.replace(host, `anna@${host}`) + 'a.webp',
    FOLDER.replace(host, `${host}:8443`) + 'a.webp',
    FOLDER.replace(host, `${host}:443`) + 'a.webp',
    FOLDER.replace('https:', 'http:') + 'a.webp',
    FOLDER.replace('avatars', 'banners') + 'a.webp',
  ];
  const names = [
    ...['../banners/a.webp', 'anna/../ben/a.webp', './a.webp', 'anna//a.webp'],
    ...['%2e%2e/a.webp', 'anna/%2e%2e/a.webp', 'anna\\a.webp', 'anna/'],
    ...['a.webp?x=1', 'a.webp#x', 'a.webp ', 'a.webp\n', 'ảnh.webp'],
  ];
  for (const bad of [...elsewhere, ...names.map((name) => FOLDER + name)])
    assert.equal(pictureAddress(bad), null, String(bad));
});

test('the request carries nothing of the sign-in and leads nowhere else', async (t) => {
  // The server says something else than the bytes do.
  const headers = { 'content-type': 'image/svg+xml' };
  const asked = answering(t, () => body(png(64), { headers }));
  const picture = await readPicture(MINE, never);
  assert.equal(picture, `data:image/png;base64,${png(64).toString('base64')}`);
  assert.equal(asked.length, 1);
  const [{ name, url, init } = assert.fail()] = asked;
  assert.equal(url, MINE);
  // A session of its own, which is never written to disk.
  assert.equal(name, 'app-picture');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'error');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.headers, undefined);
  assert.equal(init.body, undefined);
});

test('kind and size are read from the first bytes', () => {
  const kinds: [Buffer, string, number, number][] = [
    [png(300, 200), 'png', 300, 200],
    [jpeg(640, 480), 'jpeg', 640, 480],
    [webp('VP8X', '00000000ff0300ff0100'), 'webp', 1024, 512],
    [webp('VP8L', '2f3f004000'), 'webp', 64, 257],
    [webp('VP8 ', '0000009d012a40004100'), 'webp', 64, 65],
  ];
  for (const [bytes, kind, width, height] of kinds)
    assert.deepEqual(lookAt(bytes), { kind, width, height });
});

test('anything but a usual picture leaves the first letters', async (t) => {
  const type = { headers: { 'content-type': 'image/png' } };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const answers: Record<string, () => Promise<Response> | Response> = {
    'an SVG': () => new Response(svg, type),
    'a GIF': () => new Response('GIF89a', type),
    'a page': () => new Response('<!doctype html>', type),
    'too wide': () => body(png(4097, 10), type),
    'too high': () => body(png(10, 4097), type),
    'without a width': () => body(png(0, 10), type),
    'cut short': () => body(jpeg(9, 9).subarray(0, 12), type),
    nothing: () => new Response(null, type),
    'too large': () => body(Buffer.concat([png(9), Buffer.alloc(1e6)]), type),
    refused: () => body(png(9), { status: 403 }),
    // As Electron does it when an address leads on and may not.
    'a redirect': () => Promise.reject(new TypeError('Redirect')),
  };
  for (const [name, answer] of Object.entries(answers)) {
    answering(t, answer);
    const picture = await readPicture(MINE, never).catch(() => null);
    assert.equal(picture, null, name);
    t.mock.restoreAll();
  }
  // The largest that counts.
  answering(t, () => body(png(4096)));
  assert.ok(await readPicture(MINE, never));
});

/** Somebody with a picture, whose bytes come when the test says so. */
function follow(t: test.TestContext, mayAsk: MayAsk = 'always') {
  const asked: string[] = [];
  const waiting: ((picture: string | null) => void)[] = [];
  const stops: AbortSignal[] = [];
  let now = 0;
  let address: unknown = MINE;
  let person = 'anna';
  t.mock.method(performance, 'now', () => now);
  const account = new Account({
    read: async () => ({
      person,
      about: { id: person, display_name: person, avatar_url: address },
    }),
    picture: (at, stop) => {
      asked.push(at);
      stops.push(stop);
      return new Promise((resolve) => waiting.push(resolve));
    },
    changed() {},
    mayAsk: () => mayAsk,
  });
  t.after(() => {
    setLocked(false);
    account.close();
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    ...{ account, asked, stops, waiting, settle },
    setAddress(next: unknown) {
      address = next;
    },
    setPerson(next: string) {
      person = next;
      account.belongsTo(next);
    },
    async look(byHand = false) {
      now += 60_000;
      void account.look(byHand);
      await settle();
    },
  };
}

test('the name does not wait for the picture, and each is read once', async (t) => {
  const now = follow(t);
  now.setPerson('anna');
  await now.look();
  assert.equal(now.account.profile?.name, 'anna');
  assert.equal(now.account.profile?.picture, '');
  now.waiting[0]?.('data:mine');
  await now.settle();
  assert.equal(now.account.profile?.picture, 'data:mine');
  await now.look();
  assert.deepEqual(now.asked, [MINE]);
  // Another one takes its place, and without any the letters are back.
  now.setAddress(`${FOLDER}anna/2.webp`);
  await now.look();
  assert.equal(now.asked.length, 2);
  now.waiting[1]?.(null);
  await now.settle();
  assert.equal(now.account.profile?.picture, '');
  // It could not be read, so it is asked for again.
  await now.look();
  now.waiting[2]?.('data:second');
  await now.settle();
  assert.equal(now.account.profile?.picture, 'data:second');
  now.setAddress('https://evil.example/a.webp');
  await now.look();
  assert.equal(now.account.profile?.picture, '');
  assert.equal(now.asked.length, 3);
});

test('a picture that comes too late belongs to nobody', async (t) => {
  const leave: Record<string, (now: ReturnType<typeof follow>) => void> = {
    'signing out': ({ account }) => account.belongsTo(null),
    'another person': ({ setPerson }) => setPerson('ben'),
    'an unsure sign-in': ({ account }) => account.unsure(),
    'the lock': () => setLocked(true),
  };
  for (const [name, go] of Object.entries(leave)) {
    const now = follow(t);
    now.setPerson('anna');
    await now.look();
    assert.equal(now.asked.length, 1, name);
    go(now);
    assert.equal(now.stops[0]?.aborted, true, name);
    now.waiting[0]?.('data:late');
    await now.settle();
    assert.equal(now.account.profile?.picture ?? '', '', name);
    setLocked(false);
    now.account.close();
    t.mock.restoreAll();
  }
});

test('the picture is gone with the person, and comes again by itself', async (t) => {
  const now = follow(t);
  now.setPerson('anna');
  await now.look();
  now.waiting[0]?.('data:mine');
  await now.settle();
  setLocked(true);
  assert.deepEqual([now.account.profile], [null]);
  await now.look(true);
  assert.equal(now.asked.length, 1);
  setLocked(false);
  await now.settle();
  assert.deepEqual(now.asked, [MINE, MINE]);
  now.waiting[1]?.('data:mine');
  await now.settle();
  assert.equal(now.account.profile?.picture, 'data:mine');
});

test('with this Mac chosen, the picture comes only with the open menu', async (t) => {
  const now = follow(t, 'nothing');
  now.setPerson('anna');
  await now.look();
  assert.equal(now.asked.length, 0);
  await now.look(true);
  assert.deepEqual(now.asked, [MINE]);
});
