import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Page } from '../src/main/pages/bridge.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { pressQuestion } from '../src/main/pages/press-question.ts';
import { createPresses, type Spot } from '../src/main/pages/presses.ts';
import { REPORTED } from '../src/main/pages/reported.ts';
import { aChatApp, CLOUD, NETWORK } from './chat-help.ts';

const REFUSED = { ok: false, why: 'failed' };

function aPlace() {
  const now = {
    at: 10_000,
    spot: { page: {}, place: 'tuturuuu://app/#/apps', lockTurn: 0 } as Spot,
    isLocked: false,
  };
  const presses = createPresses(
    () => (now.isLocked ? null : now.spot),
    () => now.at
  );
  const wait = (ms: number) => {
    now.at += ms;
  };
  return { now, presses, wait };
}

test('a reported press counts once, for a second', () => {
  const { presses, wait } = aPlace();
  assert.equal(presses.wasReported(), null);
  presses.report();
  assert.equal(presses.wasClicked(), false);
  assert.equal(presses.wasReported()?.(), true);
  assert.equal(presses.wasReported(), null);
  wait(600);
  presses.report();
  wait(1_000);
  assert.ok(presses.wasReported());
  wait(600);
  presses.report();
  wait(1_001);
  assert.equal(presses.wasReported(), null);
});

test('two reports at once are one press', () => {
  const { presses, wait } = aPlace();
  presses.report();
  assert.ok(presses.wasReported());
  wait(499);
  presses.report();
  assert.equal(presses.wasReported(), null);
  wait(1);
  presses.report();
  assert.ok(presses.wasReported());
});

test('no report counts beside a real press, used or not', () => {
  const real = [
    (one: ReturnType<typeof createPresses>) => {
      one.mouse('mouseDown');
      one.mouse('mouseUp');
    },
    ...['Enter', ' '].map((key) => (one: ReturnType<typeof createPresses>) => {
      one.key('keyDown', key, false);
      one.key('keyUp', key, false);
    }),
  ];
  for (const press of real)
    for (const isUsed of [true, false]) {
      const { presses, wait } = aPlace();
      press(presses);
      if (isUsed) assert.ok(presses.wasClicked());
      presses.report();
      assert.equal(presses.wasReported(), null);
      wait(999);
      presses.report();
      assert.equal(presses.wasReported(), null);
      wait(1);
      presses.report();
      assert.ok(presses.wasReported());
      // A real press ends a report that came just before it.
      wait(500);
      presses.report();
      press(presses);
      assert.equal(presses.wasReported(), null);
    }
});

test('a button that is held reports nothing until it was surely let go', () => {
  const { presses, wait } = aPlace();
  presses.mouse('mouseDown');
  wait(9_999);
  presses.report();
  assert.equal(presses.wasReported(), null);
  wait(1);
  presses.report();
  assert.ok(presses.wasReported());
  // Loss of focus ends it at once, but not the second after a real press.
  presses.mouse('mouseDown');
  presses.forget();
  wait(1_000);
  presses.report();
  assert.ok(presses.wasReported());
});

test('mouse and keyboard count as they always did', () => {
  const { presses, wait } = aPlace();
  presses.mouse('mouseDown');
  assert.ok(presses.wasClicked());
  // One press opens one thing, also when it is let go after the call.
  presses.mouse('mouseUp');
  assert.equal(presses.wasClicked(), false);
  presses.mouse('mouseDown');
  wait(5_000);
  presses.mouse('mouseUp');
  wait(1_000);
  assert.ok(presses.wasClicked());
  presses.key('keyDown', 'Enter', true);
  presses.key('keyDown', 'a', false);
  presses.key('keyUp', ' ', false);
  assert.equal(presses.wasClicked(), false);
  presses.key('keyDown', ' ', false);
  wait(1_001);
  assert.equal(presses.wasClicked(), false);
});

test('a reported press ends when the page, the place or the lock changes', () => {
  const changes: ((
    now: ReturnType<typeof aPlace>['now'],
    presses: ReturnType<typeof createPresses>
  ) => void)[] = [
    (now) => {
      now.spot = { ...now.spot, page: {} };
    },
    (now) => {
      now.spot = { ...now.spot, place: 'tuturuuu://app/#/chat' };
    },
    (now) => {
      now.spot = { ...now.spot, lockTurn: 1 };
    },
    (now) => {
      now.isLocked = true;
    },
    (_now, presses) => presses.setBehind(true),
  ];
  for (const change of changes) {
    const before = aPlace();
    before.presses.report();
    change(before.now, before.presses);
    assert.equal(before.presses.wasReported(), null);
    // Also while a question is open.
    const during = aPlace();
    during.presses.report();
    const isStill = during.presses.wasReported();
    assert.equal(isStill?.(), true);
    change(during.now, during.presses);
    assert.equal(isStill?.(), false);
  }
  const { presses } = aPlace();
  presses.report();
  presses.forget();
  assert.equal(presses.wasReported(), null);
  presses.setBehind(true);
  presses.report();
  presses.setBehind(false);
  assert.equal(presses.wasReported(), null);
});

/** The calls of a page, with a box that waits until the test answers it. */
function someCalls() {
  const now = { isOpen: true, isCurrent: true, isStill: true, reports: 0 };
  const ran: unknown[][] = [];
  const boxes: { name: string; answer(yes: boolean): void }[] = [];
  const own = createOwnCalls(
    [
      {
        names: ['apps.open', 'keys.use', 'keys.remove', 'later', 'free'],
        afterClick: ['apps.open', 'keys.use', 'keys.remove', 'later'],
        asks: ['keys.remove'],
        run(name, _value, _isCurrent, _page, isReported) {
          ran.push([name, isReported]);
          return { ok: true, value: null };
        },
      },
    ],
    () => now.isOpen,
    Date.now,
    (name) =>
      new Promise((answer) => {
        boxes.push({ name, answer });
      })
  );
  const page: Page = { project: null, isCurrent: () => now.isCurrent };
  const call = (name: string, clicked = false) =>
    own(
      name,
      {},
      {
        wasClicked: () => clicked,
        wasReported() {
          if (!now.reports) return null;
          now.reports -= 1;
          return () => now.isStill;
        },
        page,
      }
    );
  return { boxes, call, now, ran };
}

test('a reported press starts only what is in its list', async () => {
  const { call, now, ran } = someCalls();
  assert.deepEqual(await call('apps.open'), REFUSED);
  now.reports = 1;
  assert.ok((await call('apps.open')).ok);
  // Two calls after one press.
  assert.deepEqual(await call('apps.open'), REFUSED);
  now.reports = 1;
  assert.deepEqual(await call('later'), REFUSED);
  assert.equal(now.reports, 0);
  assert.ok((await call('later', true)).ok);
  // A call without a click leaves the press for the one that needs it.
  now.reports = 1;
  assert.ok((await call('free')).ok);
  assert.equal(now.reports, 1);
  assert.deepEqual(ran, [
    ['apps.open', true],
    ['later', false],
    ['free', false],
  ]);
});

test('what needs a yes runs only after it, one box at a time', async () => {
  const { boxes, call, now, ran } = someCalls();
  now.reports = 5;
  const first = call('keys.use');
  for (const name of ['keys.use', 'apps.open', 'keys.remove'])
    assert.deepEqual(await call(name), REFUSED);
  assert.deepEqual(
    boxes.map(({ name }) => name),
    ['keys.use']
  );
  assert.deepEqual(ran, []);
  boxes[0]?.answer(true);
  assert.ok((await first).ok);
  assert.deepEqual(ran, [['keys.use', true]]);
  const second = call('keys.use');
  boxes[1]?.answer(false);
  assert.deepEqual(await second, REFUSED);
  assert.equal(ran.length, 1);
  // The box is gone, so the next press counts again.
  now.reports = 1;
  assert.ok((await call('apps.open')).ok);
  // The mouse needs no box.
  assert.ok((await call('keys.use', true)).ok);
  assert.equal(boxes.length, 2);
});

test('while an answer is awaited, other apps and the lock still hear a press', async () => {
  const boxes: string[] = [];
  let finish = () => {};
  const own = createOwnCalls(
    [
      {
        names: ['chat.ask', 'apps.open', 'lockNow', 'keys.use', 'keys.add'],
        afterClick: [
          ...['chat.ask', 'apps.open', 'lockNow', 'keys.use', 'keys.add'],
        ],
        asks: ['chat.ask', 'keys.add'],
        async run(name) {
          if (name === 'chat.ask')
            await new Promise<void>((done) => {
              finish = done;
            });
          return { ok: true, value: name };
        },
      },
    ],
    () => true,
    Date.now,
    async (name) => {
      boxes.push(name);
      return true;
    }
  );
  const call = (name: string, clicked = false) =>
    own(
      name,
      {},
      {
        wasClicked: () => clicked,
        wasReported: () => () => true,
        page: { project: null, isCurrent: () => true },
      }
    );
  const answer = call('chat.ask', true);
  for (const name of ['apps.open', 'lockNow'])
    assert.deepEqual(await call(name), { ok: true, value: name });
  for (const name of ['keys.use', 'keys.add'])
    assert.deepEqual(await call(name), REFUSED);
  assert.deepEqual(boxes, []);
  finish();
  assert.ok((await answer).ok);
  assert.ok((await call('keys.use')).ok);
  assert.deepEqual(boxes, ['keys.use']);
});

test('a yes for something that has changed meanwhile does nothing', async () => {
  for (const field of ['isOpen', 'isCurrent', 'isStill'] as const) {
    const { boxes, call, now, ran } = someCalls();
    now.reports = 1;
    const answer = call('keys.use');
    now[field] = false;
    boxes[0]?.answer(true);
    assert.deepEqual(await answer, REFUSED, field);
    assert.deepEqual(ran, []);
  }
});

const VALUES: Record<string, unknown> = {
  'keys.rename': { provider: 'openai', id: 'default', label: 'Shop' },
  'keys.use': { provider: 'openai', id: 'default' },
  'models.choose': { chosen: { provider: 'ollama', model: 'small' } },
  'models.turnOn': {},
  'settings.accept': { version: '1.1.1' },
  'settings.updateAuto': { on: false },
  'settings.updateWhen': { when: 'quit' },
};

test('each call that needs a yes has a question, and Return says no', () => {
  const asks = Object.keys(REPORTED).filter((name) => REPORTED[name] === 'ask');
  assert.ok(asks.length > 10);
  for (const name of asks) {
    const [en, vi] = (['en', 'vi'] as const).map((language) =>
      pressQuestion(name, VALUES[name] ?? {}, language)
    );
    assert.ok(en && vi, name);
    assert.notEqual(en.message, vi.message);
    assert.deepEqual([en.defaultId, en.cancelId], [1, 1]);
    assert.deepEqual(en.buttons, ['Continue', 'Cancel']);
    assert.ok(!/[{}]/.test(en.message + vi.message + (vi.detail ?? '')), name);
  }
  for (const name of Object.keys(REPORTED))
    if (!asks.includes(name))
      assert.equal(pressQuestion(name, {}, 'en'), null, name);
  assert.equal(pressQuestion('constructor', {}, 'en'), null);
});

test('the question names what it is about, and nothing it doesn’t know', () => {
  const said = (name: string, value: unknown) => {
    const box = pressQuestion(name, value, 'en');
    return box && [box.message, box.detail];
  };
  assert.deepEqual(said('keys.rename', VALUES['keys.rename']), [
    'Rename this OpenAI key?',
    'New name: “Shop”',
  ]);
  assert.deepEqual(said('settings.accept', { version: '1.1.1' }), [
    'Download version 1.1.1?',
    undefined,
  ]);
  const model = 'b'.repeat(195);
  const long = said('models.choose', { chosen: { provider: 'ollama', model } });
  assert.equal(long?.[1], `${model} (oll…`);
  for (const [name, value] of [
    ['keys.use', { provider: 'somebody', id: 'default' }],
    ['keys.rename', { provider: 'openai', id: 'default', label: 'a\nb' }],
    ['models.choose', {}],
    ['settings.accept', { version: 'one\ntwo' }],
    ['settings.updateAuto', { on: 'yes' }],
    ['settings.updateWhen', { when: 'never' }],
  ] as const)
    assert.equal(said(name, value), null, name);
});

/** Chat, and a question by a press that only the page heard. */
async function aPressedChat(t: TestContext) {
  const app = await aChatApp(t);
  const own = createOwnCalls([app.table], () => app.now.isOpen);
  const report = async (more: object) => {
    const answer = await own('chat.ask', await app.question(more), {
      wasClicked: () => false,
      wasReported: () => () => true,
      page: app.page,
    });
    return answer.ok
      ? (answer.value as { value?: unknown; code?: string })
      : {};
  };
  return { ...app, report };
}

test('Chat asks each time after a reported press', async (t) => {
  const { ask, now, report } = await aPressedChat(t);
  assert.ok((await ask(CLOUD))?.value);
  assert.ok((await ask(CLOUD))?.value);
  assert.equal(now.asked.length, 1);
  // The yes from before is not enough.
  assert.ok((await report(CLOUD)).value);
  assert.ok((await report(CLOUD)).value);
  assert.equal(now.asked.length, 3);
});

// An app of its own, because only four answers are read at once.
test('after a no nothing is sent, and what stays here asks nothing', async (t) => {
  const { ask, call, now, question, report, sent } = await aPressedChat(t);
  assert.ok((await ask(CLOUD))?.value);
  assert.equal(now.asked.length, 1);
  now.button = 0;
  const before = sent().length;
  for (const place of [CLOUD, NETWORK])
    assert.deepEqual(await report(place), { code: 'cancelled' });
  assert.equal(sent().length, before);
  assert.equal(now.asked.length, 3);
  // On this Mac nothing leaves, so nothing is asked.
  assert.ok((await report({})).value);
  assert.equal(now.asked.length, 3);
  assert.equal(await call('ask', await question()), null);
});
