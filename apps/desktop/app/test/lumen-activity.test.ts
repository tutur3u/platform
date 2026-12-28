import assert from 'node:assert/strict';
import test from 'node:test';
import { chatDisplay } from '../src/main/chat/display.ts';
import { activityOf } from '../src/shared/lumen-activity.ts';

test('the timeline contains only known names and is bounded', () => {
  const steps = [
    { kind: 'search', lookup: { words: 'private' } },
    { kind: 'unknown' },
    { kind: 'answer' },
  ];
  assert.deepEqual(activityOf({ steps, thinking: { text: 'private' } }), [
    'search',
    'thinking',
    'answer',
  ]);
  assert.deepEqual(activityOf({ steps: [null, {}, 'search'] }), []);
  assert.equal(activityOf({ steps: Array(80).fill(steps[0]) }).length, 32);
});

test('activity starts closed, accepts only a boolean and resets on account change', async () => {
  const display = chatDisplay(() => {});
  const run = (name: string, data = {}, current = true) =>
    display.table.run(name, data, () => current, {
      project: null,
      isCurrent: () => current,
    });
  assert.deepEqual(display.table.afterClick, ['settings.expandActivity']);
  assert.deepEqual(await run('chat.display'), { ok: true, value: false });
  for (const data of [{ expanded: 'yes' }, { expanded: true, extra: true }])
    assert.equal((await run('settings.expandActivity', data)).ok, false);
  assert.equal(
    (await run('settings.expandActivity', { expanded: true }, false)).ok,
    false
  );
  await run('settings.expandActivity', { expanded: true });
  assert.deepEqual(await run('chat.display'), { ok: true, value: true });
  display.reset();
  assert.deepEqual(await run('settings.chatDisplay'), {
    ok: true,
    value: false,
  });
});

test('tool names and timing are projected without inputs or unbounded fields', () => {
  assert.deepEqual(
    activityOf({
      steps: [
        {
          kind: 'search',
          elapsedMs: 44,
          lookup: { kind: 'open', words: 'private' },
          count: 0,
        },
        { kind: 'links', count: -1, elapsedMs: Infinity },
        { kind: 'answer', count: 'private' },
      ],
      thinking: { ms: 87, text: 'private' },
    }),
    [
      { kind: 'search', elapsedMs: 44, tool: 'open', count: 0 },
      'links',
      { kind: 'thinking', durationMs: 87 },
      'answer',
    ]
  );
});

test('an existing thinking stage retains its measurement without a duplicate', () => {
  const steps = [{ kind: 'thinking', elapsedMs: 75 }, { kind: 'answer' }];
  assert.deepEqual(
    activityOf({ steps, thinking: { ms: 51, text: 'private' } }),
    [{ kind: 'thinking', elapsedMs: 75, durationMs: 51 }, 'answer']
  );
  assert.deepEqual(activityOf({ steps, thinking: { ms: -1 } }), [
    { kind: 'thinking', elapsedMs: 75 },
    'answer',
  ]);
});
