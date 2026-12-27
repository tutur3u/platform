import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KnownAnswer } from '../src/main/known-answer.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import {
  agreementTable,
  readAgreed,
  ValAgreement,
} from '../src/main/val/agreement.ts';
import { clearValDecision } from '../src/main/val/start.ts';
import { NOTICE_VERSION } from '../src/shared/val/notice.ts';

const page = { project: null, isCurrent: () => true };

function start(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'val-'));
  t.after(() => rmSync(root, { recursive: true }));
  const path = join(root, 'val.json');
  const seen = { stops: 0, removed: [] as string[] };
  const mac = { keyGoes: true, isSaved: undefined as boolean | undefined };
  const open = (remove?: (file: string) => void) =>
    new ValAgreement({
      known: new KnownAnswer(path, readAgreed, (file) =>
        clearValDecision(file, remove)
      ),
      saved: (person) =>
        mac.isSaved === undefined
          ? new KnownAnswer(path, readAgreed).savedOf(person)
          : mac.isSaved
            ? { version: NOTICE_VERSION, at: '2026-12-27T00:00:00.000Z' }
            : null,
      stop: () => void (seen.stops += 1),
      hasKey: () => true,
      removeKey: async (person) => {
        seen.removed.push(person);
        return mac.keyGoes;
      },
      changed() {},
      clock: () => new Date('2026-12-27T00:00:00Z'),
    });
  return { path, open, seen, mac };
}

const roundOf = (agreement: ValAgreement) => {
  const { state } = agreement;
  assert.notEqual(state.is, 'signed-out');
  return state.is === 'signed-out' ? -1 : state.round;
};
const accept = (agreement: ValAgreement) =>
  agreement.accept(roundOf(agreement), NOTICE_VERSION);

test('Val is off until this person accepts this text, also after a restart', (t) => {
  const { path, open } = start(t);
  const val = open();
  assert.equal(val.isOn, false);
  assert.equal(val.accept(0, NOTICE_VERSION), false);
  val.belongsTo('anna');
  assert.equal(val.isOn, false);
  assert.equal(accept(val), true);
  assert.equal(val.isOn, true);
  const file = readFileSync(path, 'utf8');
  assert.match(file, /2026-12-27T00:00:00\.000Z/);
  assert.doesNotMatch(file, /anna/);
  const again = open();
  assert.equal(again.isOn, false);
  again.belongsTo('anna');
  assert.equal(again.isOn, true);
});

test('another text or a damaged file asks again', (t) => {
  const { path, open } = start(t);
  const first = open();
  first.belongsTo('anna');
  accept(first);
  const file = JSON.parse(readFileSync(path, 'utf8'));
  for (const answer of [
    { ...file.answer, version: 'older' },
    { version: NOTICE_VERSION },
    { version: NOTICE_VERSION, at: 'soon' },
    true,
    null,
  ]) {
    writeFileSync(path, JSON.stringify({ ...file, answer }));
    const val = open();
    val.belongsTo('anna');
    assert.equal(val.isOn, false);
  }
});

test('nobody inherits an agreement, and coming back asks again', (t) => {
  const { open, seen } = start(t);
  const val = open();
  val.belongsTo('anna');
  const round = roundOf(val);
  val.belongsTo('ben');
  // The notice that Anna had open.
  assert.equal(val.accept(round, NOTICE_VERSION), false);
  accept(val);
  const stops = seen.stops;
  val.belongsTo('anna');
  assert.equal(val.isOn, false);
  assert.equal(seen.stops, stops + 1);
  val.belongsTo('ben');
  assert.equal(val.isOn, false);
});

test('taking it back is immediate and does not wait for the key', async (t) => {
  const { open, seen, mac } = start(t);
  const val = open();
  val.belongsTo('anna');
  accept(val);
  mac.keyGoes = false;
  const before = seen.stops;
  const result = val.withdraw(roundOf(val));
  assert.equal(val.isOn, false);
  assert.equal(seen.stops, before + 1);
  assert.equal(await result, 'key-left');
  assert.deepEqual(seen.removed, ['anna']);
  const again = open();
  again.belongsTo('anna');
  assert.equal(again.isOn, false);
});

test('withdrawal always removes the key and reports a failed consent write', async (t) => {
  const { open, seen, mac } = start(t);
  const val = open();
  val.belongsTo('anna');
  accept(val);
  assert.equal(await val.withdraw(roundOf(val)), 'done');
  assert.deepEqual(seen.removed, ['anna']);
  accept(val);
  mac.isSaved = true;
  assert.equal(await val.withdraw(roundOf(val)), 'not-saved');
  assert.equal(val.isOn, false);
});

test('the page needs a click and the exact fields', async (t) => {
  const { open } = start(t);
  const val = open();
  val.belongsTo('anna');
  const calls = createOwnCalls([agreementTable(val)], () => true);
  const ask = (name: string, value: unknown, clicked = true) =>
    calls(name, value, { wasClicked: () => clicked, page });
  const good = { agreed: true, round: roundOf(val), version: NOTICE_VERSION };
  assert.equal((await ask('val.accept', good, false)).ok, false);
  for (const bad of [
    null,
    {},
    { ...good, agreed: false },
    { ...good, agreed: 1 },
    { round: good.round, version: good.version },
    { ...good, person: 'ben' },
    { ...good, version: 'older' },
    { ...good, round: good.round + 1 },
  ])
    assert.equal((await ask('val.accept', bad)).ok, false);
  assert.equal(val.isOn, false);
  assert.equal((await ask('val.accept', good)).ok, true);
  assert.equal(val.isOn, true);
});

test('an unsaved or subsequently damaged decision cannot enable Val', (t) => {
  const { open, mac, path } = start(t);
  const val = open();
  val.belongsTo('anna');
  mac.isSaved = false;
  assert.equal(accept(val), false);
  assert.equal(val.isOn, false);
  mac.isSaved = undefined;
  writeFileSync(path, '{}');
  assert.equal(val.isOn, false);
  assert.equal(accept(val), true);
  writeFileSync(path, '{}');
  assert.equal(val.isOn, false);
});

test('a failed withdrawal and failed deletion are both reported', (t) => {
  const { open, mac } = start(t);
  const val = open();
  val.belongsTo('test');
  assert.equal(accept(val), true);
  mac.isSaved = true;
  mac.keyGoes = false;
  return val.withdraw(roundOf(val)).then((result) => {
    assert.equal(result, 'both-failed');
    assert.equal(val.isOn, false);
  });
});

for (const next of [null, 'ben']) {
  test(`first settled identity ${next} invalidates another saved decision even if removal fails`, (t) => {
    const { path, open } = start(t);
    const first = open();
    first.belongsTo('anna');
    assert.equal(accept(first), true);
    const cold = open(() => {
      throw new Error('removal failed');
    });
    cold.belongsTo(next);
    assert.equal(readFileSync(path, 'utf8'), '{}');
    const restarted = open();
    restarted.belongsTo('anna');
    assert.equal(restarted.isOn, false);
  });
}
