import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  entriesOf,
  watchRemoval,
} from '../src/main/key-window/removed-entry.ts';
import { aFolder } from './lumen-help.ts';

const NEW = '0011223344556677';
const OLD = '8899aabbccddeeff';

/** The engine's folder with its own records, and the start of its names. */
function aStore(t: TestContext, generations: unknown, removals?: unknown) {
  const folder = aFolder(t);
  const data = join(folder, 'data');
  mkdirSync(data);
  const write = (name: string, value: unknown) =>
    writeFileSync(
      join(data, name),
      typeof value === 'string' ? value : JSON.stringify(value)
    );
  if (generations) write('key-generations.json', generations);
  if (removals) write('key-removals.json', removals);
  const real = realpathSync.native(data);
  const home = createHash('sha256').update(real).digest('hex').slice(0, 16);
  return { folder, home };
}

test('the entries of a key are found by the names that the engine gave them', (t) => {
  const generations = { openai: OLD, 'openai.0123abcd': NEW };
  const { folder, home } = aStore(t, { generations });
  assert.deepEqual(entriesOf(folder, 'openai', 'default'), [
    `${home}:openai:${OLD}`,
  ]);
  assert.deepEqual(entriesOf(folder, 'openai', '0123abcd'), [
    `${home}:openai.0123abcd:${NEW}`,
  ]);
  assert.deepEqual(entriesOf(folder, 'google', 'default'), []);
  // A removal that didn't end has an entry of its own.
  const waiting = {
    name: 'openai',
    account: `${'0'.repeat(16)}:openai:${OLD}`,
  };
  const both = aStore(
    t,
    { generations: { openai: NEW } },
    { removals: [waiting] }
  );
  assert.deepEqual(entriesOf(both.folder, 'openai', 'default'), [
    `${both.home}:openai:${NEW}`,
    waiting.account,
  ]);
});

test('only what was there before and is gone after counts as removed', async (t) => {
  const { folder, home } = aStore(t, { generations: { openai: NEW } });
  const asked: string[] = [];
  const isGone = async (...says: (boolean | null)[]) => {
    const look = async (service: string, account: string) => {
      asked.push(`${service} ${account}`);
      return says.shift() ?? null;
    };
    const watched = await watchRemoval(
      folder,
      'openai',
      'default',
      look,
      'darwin'
    );
    return watched();
  };
  assert.equal(await isGone(true, false), true);
  const entry = `com.tutur3u.lumen ${home}:openai:${NEW}`;
  assert.deepEqual(asked, [entry, entry]);
  assert.equal(await isGone(true, true), false);
  // Another keychain, or a damaged one, doesn't have it either.
  assert.equal(await isGone(false, false), false);
  // No clear answer, before or after.
  assert.equal(await isGone(null, false), false);
  assert.equal(await isGone(true, null), false);
});

test('without a record that can be read nothing counts as removed', async (t) => {
  const never = async () => assert.fail('asked without a name');
  for (const record of [null, 'no list', '{}', { generations: {} }]) {
    const { folder } = aStore(t, record);
    const at = [folder, 'openai', 'default', never] as const;
    assert.equal(await (await watchRemoval(...at, 'darwin'))(), false);
    // Elsewhere the engine's own answer counts.
    assert.equal(await (await watchRemoval(...at, 'linux'))(), true);
  }
});
