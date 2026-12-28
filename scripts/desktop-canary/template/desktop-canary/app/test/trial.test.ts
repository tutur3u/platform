import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createLumenService } from '../src/main/lumen/service.ts';
import { IS_TRIAL, mayOpen, trialTime } from '../src/main/lumen/trial.ts';
import { aFolder, aProgram } from './lumen-help.ts';

const onMac = { skip: process.platform !== 'darwin', timeout: 60_000 };

const AT = new Date(2026, 11, 24, 18, 45).getTime();
const OFF = ['background', 'cloud', 'elsewhere', 'folders', 'meaning', 'web'];
/** Exactly what the tool writes. */
const COMPLETE = {
  id: '6f2c1c1e-0000-4000-8000-000000000000',
  at: AT,
  trial: true,
  off: OFF,
};
/** Copies that may be read, or be online, or that nobody can tell about. */
const INCOMPLETE = [
  '',
  '{',
  'null',
  '[]',
  '"trial"',
  JSON.stringify({ trial: true }),
  JSON.stringify({ ...COMPLETE, off: undefined }),
  JSON.stringify({ ...COMPLETE, off: [] }),
  JSON.stringify({ ...COMPLETE, off: OFF.join() }),
  JSON.stringify({ ...COMPLETE, off: OFF.toReversed() }),
  JSON.stringify({ ...COMPLETE, off: [...OFF, 'more'] }),
  ...OFF.map((one) =>
    JSON.stringify({ ...COMPLETE, off: OFF.filter((name) => name !== one) })
  ),
  JSON.stringify({ ...COMPLETE, trial: 'true' }),
  JSON.stringify({ ...COMPLETE, trial: false }),
  JSON.stringify({ ...COMPLETE, at: undefined }),
  JSON.stringify({ ...COMPLETE, at: String(AT) }),
  JSON.stringify({ ...COMPLETE, at: 1e300 }),
  JSON.stringify({ ...COMPLETE, at: -1 }),
];
function noteIn(folder: string, text: string) {
  mkdirSync(join(folder, 'data'), { recursive: true });
  writeFileSync(join(folder, 'data/copied.json'), text);
}

test('a trial opens a complete copy only, and the other app none of them', (t) => {
  const folder = aFolder(t);
  assert.equal(mayOpen(folder, true), false);
  assert.equal(mayOpen(folder, false), true);
  noteIn(folder, JSON.stringify(COMPLETE));
  assert.equal(trialTime(folder), AT);
  assert.equal(mayOpen(folder, true), true);
  assert.equal(mayOpen(folder, false), false);
  for (const text of INCOMPLETE) {
    noteIn(folder, text);
    assert.equal(mayOpen(folder, true), false, text);
    assert.equal(mayOpen(folder, false), false, text);
  }
  // Data that was moved here to stay.
  noteIn(folder, JSON.stringify({ id: COMPLETE.id, at: AT }));
  assert.equal(mayOpen(folder, true), false);
  assert.equal(mayOpen(folder, false), true);
});

/** This app's own way to the engine, with a stand-in for it. */
function aService(t: test.TestContext) {
  const folder = join(aFolder(t), 'Lumen');
  const service = createLumenService({
    folder,
    engine: aProgram(t),
    language: 'en',
    keychain: true,
    offline: false,
    contract: { version: '0.0.1', format: 23 },
    refused: async () => null,
    ask: async () => 0,
  });
  t.after(() => service.close());
  return { service, folder };
}

test(
  'a wrong folder stays closed, and nothing in it changes',
  onMac,
  async (t) => {
    const { service, folder } = aService(t);
    const text = JSON.stringify(
      IS_TRIAL ? { ...COMPLETE, off: OFF.slice(1) } : COMPLETE
    );
    noteIn(folder, text);
    assert.equal(await service.open(), false);
    assert.equal(service.session, null);
    assert.equal(existsSync(join(folder, 'engine.log')), false);
    assert.equal(existsSync(join(folder, 'port')), false);
    assert.equal(readFileSync(join(folder, 'data/copied.json'), 'utf8'), text);
  }
);

test(
  'the right folder opens, and a trial has no key store and reaches nobody',
  onMac,
  async (t) => {
    const { service, folder } = aService(t);
    if (IS_TRIAL) noteIn(folder, JSON.stringify(COMPLETE));
    assert.equal(await service.open(), true);
    const { session } = service;
    assert.ok(session);
    const answer = await fetch(`${session.origin}/api/meta`, {
      headers: { 'x-lumen-token': session.secret },
    });
    const { env } = (await answer.json()) as { env: Record<string, string> };
    // The engine finds the person's keychain by the home folder it is given.
    assert.equal(env.LUMEN_KEYCHAIN, IS_TRIAL ? 'off' : undefined);
    assert.equal(env.HOME, IS_TRIAL ? folder : process.env.HOME);
    assert.equal(env.LUMEN_OFFLINE, IS_TRIAL ? '1' : '0');
  }
);
