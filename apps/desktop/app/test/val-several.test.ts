import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { valActions, type ValService } from '../src/main/val/actions.ts';
import { enrollment } from '../src/main/val/enroll.ts';
import { personalVal } from '../src/main/val/personal.ts';
import { startVal } from '../src/main/val/start.ts';
import { type ValRemoval, valRemovalQuestion } from '../src/main/val/words.ts';
import { NOTICE_VERSION } from '../src/shared/val/notice.ts';
import { fakeCrypto } from './val-help.ts';

/** Val as the app has it for one person, with an exchange that sends nothing. */
async function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'val-several-'));
  const typed = { key: 'made-up-1' };
  const asked: (string | undefined)[] = [];
  const removals: ValRemoval[] = [];
  const say: { models: Awaited<ReturnType<ValService['exchange']>> } = {
    models: { kind: 'models', ids: ['model-1'] },
  };
  const personal = personalVal(join(root, 'owner.key'), {
    encryption: fakeCrypto('several'),
    prepare: async () => true,
    allowed: () => true,
    admit: async () => true,
    enter: async () => Buffer.from(typed.key),
  });
  const gate = startVal(join(root, 'agreement.json'), () => {}, personal.api);
  gate.follow(personal.follow('me', Date.now() + 60_000));
  const table = valActions(gate, () => {}, {
    ...personal.api,
    async confirm({ label, others, isUsed }) {
      removals.push({ label, others, isUsed });
      return true;
    },
    enroll: enrollment(() => ({}) as never, personal.api),
    async exchange(action) {
      if (action.kind !== 'models') return { kind: 'text', text: 'example' };
      asked.push(action.key);
      return say.models;
    },
  });
  t.after(() => {
    gate.dispose();
    personal.stop();
    rmSync(root, { recursive: true, force: true });
  });
  const calls = createOwnCalls([gate.table, table], () => true);
  const call = async (name: string, more: object = {}) => {
    const answer = await calls(
      `val.${name}`,
      { round: gate.context()!.round, ...more },
      {
        wasClicked: () => true,
        page: { project: null, isCurrent: () => true },
      }
    );
    return answer.ok ? (answer.value as any) : answer.why;
  };
  assert.notEqual(
    await call('accept', { agreed: true, version: NOTICE_VERSION }),
    'failed'
  );
  const add = (key: string, label: string) => {
    typed.key = key;
    return call('enroll', { label });
  };
  const names = async () => {
    const { active, keys } = await call('keyState');
    return keys.map((one: { id: string; label: string }) =>
      one.id === active ? `[${one.label}]` : one.label
    );
  };
  const idOf = async (label: string) =>
    (await call('keyState')).keys.find((one: any) => one.label === label)?.id;
  return {
    ...{ add, asked, call, idOf, names, removals, root, say },
    ...{ chat: table.chat, typed },
  };
}

test('several named keys, and the person chooses which one is used', async (t) => {
  const { add, asked, call, chat, idOf, names, say } = await fixture(t);
  const done = { kind: 'done', answer: 'accepted', connected: true };
  assert.deepEqual(await add('made-up-1', 'Study'), done);
  say.models = { kind: 'models', ids: ['model-2'] };
  assert.deepEqual(await add('made-up-2', 'Lab'), done);
  assert.deepEqual(await names(), ['[Study]', 'Lab']);
  // The check after saving was about the new key, and not the one in use.
  const lab = await idOf('Lab');
  assert.deepEqual(asked, [undefined, lab]);
  assert.deepEqual(chat.models(), ['model-1']);

  assert.deepEqual(await call('use', { id: lab }), {
    kind: 'done',
    connected: true,
  });
  assert.deepEqual(await names(), ['Study', '[Lab]']);
  assert.deepEqual(chat.models(), ['model-2']);
  assert.equal(asked.length, 2);

  assert.deepEqual(await call('rename', { id: lab, label: 'Office' }), {
    kind: 'done',
  });
  assert.deepEqual(await call('rename', { id: lab, label: 'study' }), {
    kind: 'name-taken',
  });
  assert.deepEqual(await names(), ['Study', '[Office]']);

  // Without the key in use Chat has no model until the person chooses.
  assert.deepEqual(await call('remove', { id: lab }), { kind: 'done' });
  assert.deepEqual(await names(), ['Study']);
  assert.deepEqual(chat.models(), []);
  assert.deepEqual(await call('use', { id: 'default' }), {
    kind: 'done',
    connected: true,
  });
  assert.deepEqual(chat.models(), ['model-1']);
});

test('a no from Val about one key changes nothing about another', async (t) => {
  const { add, call, chat, idOf, names, say } = await fixture(t);
  await add('made-up-1', 'Study');
  for (const [models, answer] of [
    [{ kind: 'refused', code: 'access' }, 'refused'],
    [{ kind: 'refused', code: 'limited' }, 'limited'],
    [{ kind: 'failed', why: 'no_connection' }, 'no_connection'],
    [{ kind: 'failed', why: 'no_answer' }, 'no_answer'],
    [{ kind: 'failed', why: 'service_down' }, 'service_down'],
    [{ kind: 'failed', why: 'unclear' }, 'unclear'],
  ] as const) {
    say.models = models;
    // The key is saved, whatever Val says to it.
    assert.deepEqual(await add(`made-up-${answer}`, answer), {
      ...{ kind: 'done', answer, connected: true },
    });
    assert.deepEqual(await call('list', { id: await idOf(answer) }), models);
    assert.deepEqual(chat.models(), ['model-1']);
    await call('remove', { id: await idOf(answer) });
  }
  assert.deepEqual(await names(), ['[Study]']);
});

test('the same key again makes no second entry, and its name stays', async (t) => {
  const { add, asked, call, names, root, typed } = await fixture(t);
  await add('made-up-1', 'Study');
  await add('made-up-2', 'Lab');
  const files = readdirSync(root).sort();
  assert.deepEqual(await add('made-up-2', 'Again'), { kind: 'already-saved' });
  typed.key = 'made-up-2';
  assert.deepEqual(await call('enroll', { replace: 'default' }), {
    kind: 'already-saved',
  });
  assert.deepEqual(await add('made-up-3', 'lab'), { kind: 'name-taken' });
  assert.deepEqual(readdirSync(root).sort(), files);
  assert.deepEqual(await names(), ['[Study]', 'Lab']);
  assert.equal(asked.length, 2);
});

test('a call about a key that is not there, or with more words, is refused', async (t) => {
  const { add, call, names } = await fixture(t);
  await add('made-up-1', 'Study');
  for (const [name, more] of [
    ['use', { id: '0123abcd' }],
    ['use', {}],
    ['use', { id: '../owner.key' }],
    ['rename', { id: 'default' }],
    ['rename', { id: 'default', label: 'two\nlines' }],
    ['remove', { id: '0123abcd' }],
    ['list', { id: '0123abcd' }],
    ['enroll', { replace: '0123abcd' }],
    ['enroll', { replace: 'default', label: 'Both' }],
    ['enroll', { label: 'Lab', key: 'made-up-4' }],
  ] as const)
    assert.equal(typeof (await call(name, more)), 'string', name);
  assert.deepEqual(await names(), ['[Study]']);
});

test('the question before a key goes says whether it is the one in use, and Return says no', async (t) => {
  const { add, call, idOf, removals } = await fixture(t);
  await add('made-up-1', 'Study');
  await add('made-up-2', 'Lab');
  await call('remove', { id: await idOf('Lab') });
  await add('made-up-3', 'Home');
  await call('remove', { id: await idOf('Study') });
  const other = { label: 'Lab', others: ['Study', 'Lab'], isUsed: false };
  const used = { label: 'Study', others: ['Study', 'Home'], isUsed: true };
  assert.deepEqual(removals, [other, used]);
  for (const [language, gone, until] of [
    ['en', /You can’t undo this/, /can’t be used until you choose or add/],
    ['vi', /không thể hoàn tác/, /chưa dùng được RMIT Val cho đến khi/],
  ] as const) {
    const question = valRemovalQuestion(used, language);
    assert.match(question.detail, /“Study”/);
    assert.match(question.detail, gone);
    assert.match(question.detail, until);
    assert.deepEqual([question.defaultId, question.cancelId], [0, 0]);
    const { detail } = valRemovalQuestion(other, language);
    assert.match(detail, gone);
    assert.doesNotMatch(detail, until);
  }
});
