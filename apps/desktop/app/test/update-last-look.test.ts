import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lastLook, waitAfter } from '../src/main/update-core/last-look.ts';
import {
  type Offer,
  OfferOver,
  UpdateFailed,
} from '../src/main/update-core/offer.ts';
import { ATTEMPTED, slotOf } from '../src/main/update-core/receive.ts';

const offer: Offer = {
  schema: 1,
  channel: 'dev',
  app: 'com.example.test',
  target: 'darwin-arm64',
  source: 'a'.repeat(40),
  build: '1057',
  minimumBuild: '1050',
  issued: 1000,
  expires: 2000,
  cdHash: 'c'.repeat(40),
  seal: 'd'.repeat(64),
  list: { sha256: 'b'.repeat(64), size: 1 },
};

test('a build is marked as tried only after everything was looked at again', async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'look-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const slot = slotOf(root, offer);
  const mark = join(slot, ATTEMPTED);
  const seen = join(root, 'issued');
  mkdirSync(slot, { mode: 0o700 });
  let time = 1500;
  const assessed: string[] = [];
  const base = {
    ...{ root, name: 'Test.app', offer, seen, installed: '1056' },
    now: () => time,
    assess: async (app: string) => {
      assert.equal(existsSync(mark), false);
      assessed.push(app);
    },
  };
  const refuses = async (change: object, error: object = UpdateFailed) => {
    await assert.rejects(
      lastLook({ ...base, ...change }, {}),
      (thrown) => thrown instanceof (error as typeof Error)
    );
    assert.equal(existsSync(mark), false);
  };
  await refuses({ now: () => 2000 }, OfferOver);
  await refuses({ installed: '1057' });
  await refuses({
    assess: async () => {
      throw new UpdateFailed('refused');
    },
  });
  // It ends, or a newer offer comes, while macOS still reads the files.
  await refuses({ assess: async () => void (time = 2000) }, OfferOver);
  time = 1500;
  await refuses({ assess: async () => writeFileSync(seen, '1001') });
  await refuses({});
  writeFileSync(seen, '1000');

  assert.equal(await lastLook(base, { before: '1056' }), slot);
  assert.deepEqual(assessed, [join(slot, 'Test.app')]);
  assert.equal(readFileSync(mark, 'utf8'), '{"before":"1056"}');
  await assert.rejects(lastLook(base, {}), UpdateFailed);
  assert.equal(readFileSync(mark, 'utf8'), '{"before":"1056"}');
});

test('each refusal in a row makes the wait longer, up to a day', () => {
  const minutes = [0, 1, 2, 3, 8, 1000].map(
    (count) => waitAfter(count) / 60_000
  );
  assert.deepEqual(minutes, [0, 15, 30, 60, 1440, 1440]);
});
