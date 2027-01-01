import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LabsFile, labsTable } from '../src/main/labs/labs-file.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import type { Lab } from '../src/shared/labs.ts';

const page = { project: null, isCurrent: () => true };
const way = { wasClicked: () => false, page };
const fine = { ok: true, value: null };
const notAllowed = { ok: false, why: 'not-allowed' };

function start(t: test.TestContext, here: readonly Lab[] = ['tabs']) {
  const root = mkdtempSync(join(tmpdir(), 'labs-'));
  t.after(() => rmSync(root, { recursive: true }));
  const path = join(root, 'labs.json');
  let changes = 0;
  const open = (now = here) =>
    new LabsFile(path, () => void (changes += 1), now);
  const labs = open();
  const calls = createOwnCalls([labsTable(labs)], () => true);
  const ask = (name: string, value: unknown = null) => calls(name, value, way);
  return { path, open, labs, ask, changes: () => changes };
}

test('an experiment is off until somebody turns it on, also after a restart', async (t) => {
  const { path, open, labs, ask, changes } = start(t);
  assert.deepEqual(await ask('labs.state'), {
    ok: true,
    value: { tabs: false, search: false, home: false, stage: false },
  });
  assert.deepEqual(await ask('labs.set', { lab: 'tabs', on: true }), fine);
  assert.equal(labs.isOn('tabs'), true);
  assert.equal(open().isOn('tabs'), true);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  // The same choice again changes nothing.
  assert.deepEqual(await ask('labs.set', { lab: 'tabs', on: true }), fine);
  assert.equal(changes(), 1);
  assert.deepEqual(await ask('labs.set', { lab: 'tabs', on: false }), fine);
  assert.equal(open().isOn('tabs'), false);
});

test('only a clear yes turns one on', (t) => {
  const { path, open } = start(t);
  for (const text of ['{"tabs":"yes"}', '{"tabs":1}', '[]', 'null', '{"ta']) {
    writeFileSync(path, text);
    assert.equal(open().isOn('tabs'), false, text);
  }
});

test('a build without the experiment keeps it off and the choice as it was', async (t) => {
  const { path, ask, labs, changes } = start(t, []);
  assert.deepEqual(
    await ask('labs.set', { lab: 'tabs', on: true }),
    notAllowed
  );
  assert.equal(labs.isOn('tabs'), false);
  assert.equal(changes(), 0);
  writeFileSync(path, '{"tabs":true}');
  const without = new LabsFile(path, undefined, []);
  assert.deepEqual(without.state, {
    tabs: false,
    search: false,
    home: false,
    stage: false,
  });
  assert.equal(readFileSync(path, 'utf8'), '{"tabs":true}');
  assert.equal(new LabsFile(path, undefined, ['tabs']).isOn('tabs'), true);
});

test('a page can only name an experiment and say yes or no', async (t) => {
  const { ask, changes } = start(t);
  for (const value of [
    ...[null, undefined, 'tabs', [], {}, { lab: 'tabs' }, { on: true }],
    ...[
      { lab: 'other', on: true },
      { lab: 'toString', on: true },
    ],
    ...[
      { lab: 'tabs', on: 'yes' },
      { lab: 'tabs', on: true, more: 1 },
    ],
  ])
    assert.deepEqual(
      await ask('labs.set', value),
      notAllowed,
      JSON.stringify(value)
    );
  assert.equal(changes(), 0);
});

test('Computer use is session-only and the page cannot name a task or mode', async (t) => {
  const { ask, labs, path, open } = start(t);
  const set = { lab: 'computer', on: true };
  assert.deepEqual(await ask('labs.set', set), notAllowed);
  const computer = {
    enabled: false,
    turn(on: boolean) {
      this.enabled = on;
      return true;
    },
  };
  const calls = createOwnCalls([labsTable(labs, computer)], () => true);
  for (const extra of [{ mode: 'full' }, { task: 'test' }, { path: 'other' }])
    assert.deepEqual(
      await calls('labs.set', { ...set, ...extra }, way),
      notAllowed
    );
  assert.equal(computer.enabled, false);
  assert.deepEqual(await calls('labs.set', set, way), fine);
  assert.equal(computer.enabled, true);
  assert.deepEqual(await calls('labs.state', null, way), {
    ok: true,
    value: { ...labs.state, computer: true },
  });
  labs.turn('tabs', true);
  assert.equal('computer' in JSON.parse(readFileSync(path, 'utf8')), false);
  writeFileSync(path, '{"computer":true}');
  assert.equal('computer' in open().state, false);
});
