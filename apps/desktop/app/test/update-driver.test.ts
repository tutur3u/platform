import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { brotliCompressSync } from 'node:zlib';
import { copiesIn } from '../src/main/update-core/copies.ts';
import { createUpdates } from '../src/main/update-core/driver.ts';
import {
  type Offer,
  type Rule,
  signedText,
  UpdateFailed,
} from '../src/main/update-core/offer.ts';
import { ATTEMPTED } from '../src/main/update-core/receive.ts';
import type { Store } from '../src/main/update-core/store.ts';

const HOUR = 3_600_000;
const NAME = 'Test.app';
const ours = generateKeyPairSync('ed25519');
const rule: Rule = {
  channel: 'dev',
  app: 'com.example.test',
  arch: 'arm64',
  offerKeys: [
    ours.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  ],
  requirement: 'anchor apple generic',
  longestMs: 24 * HOUR,
};
const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');
const content = Buffer.from('the new app');
const hash = sha256(content);
const list = brotliCompressSync(
  JSON.stringify({
    schema: 1,
    entries: [
      {
        ...{ path: 'program', is: 'file', runs: true },
        pieces: [[hash, content.length]],
      },
    ],
  })
);

function setUp(t: TestContext) {
  const top = mkdtempSync(join(realpathSync(tmpdir()), 'driver-'));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const root = join(top, 'root');
  const live = join(top, NAME);
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(live);
  writeFileSync(join(live, 'program'), 'the old app');
  const state = {
    time: 1_800_000_000_000,
    asked: 0,
    offer: {} as Partial<Offer>,
    fault: null as Error | null,
    bad: false,
    left: [] as string[],
    leaves: true,
  };
  const store: Store = {
    async offer() {
      state.asked += 1;
      if (state.fault) throw state.fault;
      const record: Offer = {
        ...{ schema: 1, channel: 'dev', app: rule.app },
        ...{ target: 'darwin-arm64', source: 'a'.repeat(40) },
        ...{ build: '101', minimumBuild: '90' },
        ...{ issued: 1_800_000_000_000, expires: 1_800_000_000_000 + 5 * HOUR },
        ...{ cdHash: 'c'.repeat(40), seal: 'd'.repeat(64) },
        ...{ list: { sha256: sha256(list), size: list.length } },
        ...(state.offer as object),
      };
      const bytes = Buffer.from(JSON.stringify(record));
      return Buffer.concat([
        sign(null, signedText(bytes), ours.privateKey),
        bytes,
      ]);
    },
    list: async () => list,
    piece: async () =>
      brotliCompressSync(state.bad ? Buffer.from('something') : content),
  };
  const shown: string[] = [];
  const updates = createUpdates({
    ...{ root, live, rule, name: NAME, build: '100', stores: [store] },
    now: () => state.time,
    free: async () => 1e12,
    assess: async () => {},
    async leave(slot) {
      state.left.push(slot);
      return state.leaves;
    },
    changed() {
      const { is, progress } = updates?.driver.read() ?? { is: '' };
      const now = progress ? `${is} ${progress.done}/${progress.total}` : is;
      if (now && shown.at(-1) !== now) shown.push(now);
    },
  });
  const until = async (is: string) => {
    for (let tries = 0; tries < 200; tries += 1) {
      if (updates.driver.read().is === is) return updates.driver.read();
      await delay(10);
    }
    return assert.fail(`${updates.driver.read().is}, not ${is}`);
  };
  return { ...updates, root, shown, state, until };
}

test('it loads what is offered, shows how much is here, and waits for a word', async (t) => {
  const { driver, root, shown, state, tick } = setUp(t);
  await tick();
  const news = driver.read();
  assert.deepEqual(
    [news.is, news.current, news.available, news.progress],
    ['ready', '100', '101', null]
  );
  assert.equal(news.checkedAt, state.time);
  assert.deepEqual(shown, ['checking', 'loading 0/11', 'preparing', 'ready']);
  assert.deepEqual(state.left, []);
  // The clock asks again only after an hour.
  await tick();
  assert.equal(state.asked, 1);
  assert.equal(await driver.install(), true);
  assert.deepEqual(state.left, [join(root, `stage-${'c'.repeat(40)}`)]);
  assert.equal(driver.read().is, 'installing');
  assert.equal(await driver.install(), false);
});

test('an app that stays open can be told again, but not after the offer has ended', async (t) => {
  const { driver, state, tick } = setUp(t);
  await tick();
  state.leaves = false;
  assert.equal(await driver.install(), false);
  assert.equal(driver.read().is, 'ready');
  state.time += 6 * HOUR;
  assert.equal(driver.read().is, 'unoffered');
  assert.equal(await driver.install(), false);
  assert.equal(state.left.length, 1);
});

test('without a newer offer it is up to date, as of the last check', async (t) => {
  const { driver, state, tick, until } = setUp(t);
  const first = state.time;
  state.offer = { build: '100' };
  await tick();
  assert.deepEqual(
    [driver.read().is, driver.read().checkedAt],
    ['none', first]
  );
  // The Mac that signs is off, so nobody has signed this again.
  state.time += 30 * HOUR;
  driver.check();
  const over = await until('none');
  assert.deepEqual([over.checkedAt, over.why], [first, null]);
  // By the clock, a store that is away is no news either.
  state.fault = new UpdateFailed('offline');
  state.time += 2 * HOUR;
  await tick();
  assert.equal(driver.read().is, 'none');
  driver.check();
  assert.equal((await until('failed')).why, 'offline');
});

test('something wrong is refused, and the wait gets longer', async (t) => {
  const { driver, root, state, tick } = setUp(t);
  state.bad = true;
  await tick();
  const { is, failed, why } = driver.read();
  assert.deepEqual([is, failed, why], ['failed', 'download', 'refused']);
  assert.ok(!readdirSync(root).some((name) => name.startsWith('stage-')));
  for (let asked = 1; asked < 4; asked += 1) {
    state.time += HOUR;
    await tick();
  }
  const { asked } = state;
  // After four in a row, it is two hours.
  state.time += HOUR;
  await tick();
  assert.equal(state.asked, asked);
  state.bad = false;
  state.time += HOUR;
  state.offer = { expires: state.time + HOUR };
  await tick();
  assert.equal(driver.read().is, 'ready');
});

test('a build that did not work here is never put in place again', async (t) => {
  const { driver, root, state, tick, until } = setUp(t);
  await tick();
  const slot = join(root, `stage-${'c'.repeat(40)}`);
  writeFileSync(join(slot, ATTEMPTED), '{}');
  driver.check();
  const news = await until('failed');
  assert.deepEqual([news.why, news.canRetry], ['skipped', false]);
  assert.equal(await driver.install(), false);
  assert.ok(existsSync(slot));
  // The next one is another build.
  state.offer = {
    ...{ build: '102', cdHash: 'e'.repeat(40) },
    issued: state.time + 1000,
  };
  state.time += HOUR;
  await tick();
  assert.equal(driver.read().available, '102');
});

test('it asks before it loads once the person has turned it off', async (t) => {
  const { driver, state, tick, until } = setUp(t);
  driver.prefer({ auto: false, when: 'ask' });
  await tick();
  assert.equal(driver.read().is, 'available');
  driver.accept?.('99');
  await delay(20);
  assert.equal(driver.read().is, 'available');
  driver.accept?.('101');
  await until('ready');
  assert.deepEqual([driver.read().auto, state.left.length], [false, 0]);
});

test('only kept copies of the data are counted, and links are not followed', async (t) => {
  const { root } = setUp(t);
  assert.deepEqual(await copiesIn(root), { count: 0, bytes: 0 });
  const slot = join(root, `stage-${'a'.repeat(40)}`);
  mkdirSync(join(slot, 'data', 'folder'), { recursive: true });
  writeFileSync(
    join(slot, 'data', 'folder', 'notes'),
    Buffer.alloc(100_000, 1)
  );
  const only = await copiesIn(root);
  assert.equal(only.count, 1);
  assert.ok(only.bytes >= 100_000 && only.bytes < 200_000, String(only.bytes));
  // An app that was set aside without a copy, and something else.
  mkdirSync(join(root, `stage-${'b'.repeat(40)}`));
  mkdirSync(join(root, 'pieces', 'data'), { recursive: true });
  symlinkSync(root, join(slot, 'data', 'link'));
  assert.equal((await copiesIn(root)).count, 1);
  assert.ok((await copiesIn(root)).bytes < 200_000);
});
