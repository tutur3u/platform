import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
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
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { signedWith } from '../src/main/update-core/assess.ts';
import {
  type Change,
  changeArgs,
  type Place,
  returnArgs,
  withData,
} from '../src/main/update-core/change.ts';
import {
  exchange,
  recovery,
  STAYED,
} from '../src/main/update-core/exchange.ts';
import { pendingSwap } from '../src/main/update-core/journal.ts';
import type { Offer, Rule } from '../src/main/update-core/offer.ts';
import { worldOf } from './exchange-world.ts';

const PROGRAM = 'Example (Dev)';
const NAME = `${PROGRAM}.app`;
const NONCE = 'd'.repeat(48);
/** No process has this number on macOS. */
const GONE = 999_999;
const options = { skip: process.platform !== 'darwin' };
const rule: Rule = {
  channel: 'dev',
  app: 'com.example.test',
  arch: 'arm64',
  offerKeys: [],
  requirement: signedWith('ABCDE12345', 'A'.repeat(40)),
  longestMs: 1,
};
const offer: Offer = {
  schema: 1,
  channel: 'dev',
  app: rule.app,
  target: 'darwin-arm64',
  source: 'a'.repeat(40),
  build: '101',
  minimumBuild: '90',
  issued: 1000,
  expires: Date.now() + 3_600_000,
  cdHash: 'f'.repeat(40),
  seal: createHash('sha256').update('next').digest('hex'),
  list: { sha256: 'b'.repeat(64), size: 1 },
};

/**
 * Two small apps that really start, and a folder of data. Each app says so, and
 * says which data it found. The new one writes to it, and then does `does`.
 */
function twoApps(t: TestContext, does = 'exit 1') {
  const top = mkdtempSync(join(realpathSync(tmpdir()), 'update-change-'));
  t.after(() => rmSync(top, { force: true, recursive: true }));
  const root = join(top, 'Updates');
  const slot = join(root, `stage-${offer.cdHash}`);
  mkdirSync(slot, { recursive: true, mode: 0o700 });
  const live = join(top, NAME);
  const staged = join(slot, NAME);
  const data = join(top, 'Data');
  const log = join(top, 'started');
  const seen = join(root, 'issued');
  writeFileSync(seen, String(offer.issued), { mode: 0o600 });
  mkdirSync(join(data, 'deep/er'), { recursive: true, mode: 0o700 });
  writeFileSync(join(data, 'work'), 'mine');
  writeFileSync(join(data, 'deep/er/tệp'), 'more', { mode: 0o400 });
  symlinkSync('work', join(data, 'link'));
  const receipt = join(slot, `healthy-${NONCE}`);
  for (const [path, name, then] of [
    [live, 'old', 'exit 0'],
    [
      staged,
      'next',
      `echo newer > '${data}/work'; ${does.replaceAll('RECEIPT', `'${receipt}'`)}`,
    ],
  ] as const) {
    const program = join(path, 'Contents/MacOS');
    mkdirSync(program, { recursive: true });
    mkdirSync(join(path, 'Contents/_CodeSignature'));
    writeFileSync(join(path, 'Contents/_CodeSignature/CodeResources'), name);
    writeFileSync(join(path, 'marker'), name);
    const lines = [
      ...['#!/bin/sh', 'umask 077'],
      `echo "${name}$${STAYED} $(cat '${data}/work')" >> '${log}'`,
      then,
    ];
    writeFileSync(join(program, PROGRAM), `${lines.join('\n')}\n`);
    chmodSync(join(program, PROGRAM), 0o755);
  }
  const place: Place = { live, name: NAME, program: PROGRAM, data };
  const change: Change = {
    ...{ place, slot, rule, offer, seen },
    ...{ oldHash: 'c'.repeat(40), before: '99' },
  };
  const ruby = (script: string, args: string[], fault: string, full: string) =>
    spawnSync(
      '/usr/bin/ruby',
      ['--disable-gems', '-e', worldOf(PROGRAM) + script, '--', ...args],
      {
        env: {
          ...{ FAULT: fault, FULL: full, LEFT: '', TMPDIR: tmpdir() },
          ...{ PATH: '/usr/bin:/bin', LC_ALL: 'en_US.UTF-8' },
        },
        encoding: 'utf8',
        input: 'Y',
        timeout: 20_000,
      }
    );
  const run = (fault = '', full = '', other: Partial<Offer> = {}) =>
    ruby(
      exchange(withData(PROGRAM)),
      changeArgs({ ...change, offer: { ...offer, ...other } }, NONCE, GONE),
      fault,
      full
    );
  const pending = () => pendingSwap(root, live, NAME);
  const recover = (fault = '', full = '') => {
    const swap = pending();
    assert.ok(swap);
    return ruby(
      recovery(withData(PROGRAM)),
      returnArgs(place, rule, swap, GONE),
      fault,
      full
    );
  };
  const marks = () =>
    [live, staged].map((path) => readFileSync(join(path, 'marker'), 'utf8'));
  const work = (folder = data) =>
    readFileSync(join(folder, 'work'), 'utf8').trim();
  const starts = async (...expected: string[]) => {
    const now = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
    const wanted = expected.map((one) => `${one}\n`).join('');
    for (let tries = 0; tries < 100 && now() !== wanted; tries += 1)
      await delay(50);
    assert.equal(now(), wanted);
  };
  const outcome = () =>
    existsSync(join(slot, 'outcome.json'))
      ? JSON.parse(readFileSync(join(slot, 'outcome.json'), 'utf8')).outcome
      : null;
  const copy = join(slot, 'data');
  return {
    ...{ copy, data, live, marks, outcome, pending, recover, run, seen },
    ...{ slot, starts, work },
  };
}
const well = 'printf "%s:101" $$ > RECEIPT; sleep 1; exit 0';

test(
  'a new app that works keeps the data, and the copy from before stays',
  options,
  async (t) => {
    const { copy, data, marks, outcome, pending, run, starts, work } = twoApps(
      t,
      well
    );
    const { status, stderr } = run();
    assert.equal(status, 0, stderr);
    assert.deepEqual(marks(), ['next', 'old']);
    assert.equal(outcome(), 'healthy');
    assert.equal(pending(), null);
    await starts('next mine');
    assert.deepEqual([work(), work(copy)], ['newer', 'mine']);
    assert.deepEqual(readdirSync(copy).sort(), ['deep', 'link', 'work']);
    assert.equal(readlinkSync(join(copy, 'link')), 'work');
    assert.equal(readFileSync(join(copy, 'deep/er/tệp'), 'utf8'), 'more');
    assert.ok(existsSync(data));
  }
);

test(
  'a new app that does not work: the old one is back with its data',
  options,
  async (t) => {
    const { copy, marks, outcome, pending, run, starts, work } = twoApps(t);
    run();
    assert.deepEqual(marks(), ['old', 'next']);
    assert.equal(outcome(), 'rollback');
    assert.equal(pending(), null);
    await starts('next mine', 'old mine');
    // What the new one wrote is kept aside, neither merged nor deleted.
    assert.deepEqual([work(), work(copy)], ['mine', 'newer']);
  }
);

// The first exchange puts the new app in place. On the way back, the second one
// is that of the data, and the third that of the apps.
for (const [step, apps, work] of [
  ['before exchange 2', ['next', 'old'], 'newer'],
  ['after exchange 2', ['next', 'old'], 'mine'],
  ['before exchange 3', ['next', 'old'], 'mine'],
  ['after exchange 3', ['old', 'next'], 'mine'],
] as const)
  test(
    `a way back that is cut off ${step} is finished by the next start`,
    options,
    async (t) => {
      const app = twoApps(t);
      app.run(`killed ${step}`);
      assert.deepEqual(app.marks(), apps);
      assert.equal(app.work(), work);
      if (apps[0] === 'next') {
        const { status, stderr } = app.recover();
        assert.equal(status, 0, stderr);
        await app.starts('next mine', 'old mine');
      }
      assert.deepEqual(app.marks(), ['old', 'next']);
      assert.deepEqual([app.work(), app.work(app.copy)], ['mine', 'newer']);
      assert.equal(app.pending(), null);
    }
  );

test(
  'nothing changes places when the offer, the data or the disk is not as it was',
  options,
  async (t) => {
    const same = async (app: ReturnType<typeof twoApps>) => {
      assert.deepEqual(app.marks(), ['old', 'next']);
      assert.equal(app.work(), 'mine');
      assert.equal(app.pending(), null);
      assert.equal(existsSync(join(app.slot, 'attempted')), false);
      await app.starts('old mine');
    };
    const replaced = twoApps(t);
    writeFileSync(replaced.seen, '1001');
    replaced.run();
    await same(replaced);

    const ended = twoApps(t);
    ended.run('', '', { expires: Date.now() - 1 });
    await same(ended);

    const full = twoApps(t);
    full.run('', 'attempted');
    await same(full);
    // The copy of that try is made anew, with what was written since.
    writeFileSync(join(full.data, 'work'), 'later');
    full.run();
    await full.starts('old mine', 'next later', 'old later');
    assert.deepEqual([full.work(), full.work(full.copy)], ['later', 'newer']);
  }
);
