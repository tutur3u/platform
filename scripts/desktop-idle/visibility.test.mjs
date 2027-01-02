import assert from 'node:assert/strict';
import test from 'node:test';
import { observe } from './proof.mjs';
import {
  ANSWER_FINDING,
  checkChat,
  findingsOf,
  LABELS,
  verifyFindings,
} from './visibility.mjs';

const match = {
  label: 'Start on this Mac',
  role: 'AXButton',
  position: [32, 50, 80, 24],
  window: [0, 0, 640, 480],
  screen: [0, 0, 800, 600],
  sampled: [32, 50, 80, 24],
  chatHits: 5,
  overlap: true,
  visible: false,
};
const field = { role: 'AXTextArea', field: true };
const node = (role) => ({ role, field: false });
const reading = { complete: true, hitPath: [field], matches: [match] };

function input() {
  let value = '';
  return {
    click: () => true,
    focus: (text) => text === value,
    type: () => {
      value = 'x';
    },
    clear: () => {
      value = '';
    },
  };
}

const behind = { complete: true, hitPath: [node('AXWebArea')], matches: [] };
const uncertain = { ...match, visible: 'unknown' };

function scene(...readings) {
  let time = 0;
  const log = [];
  const limits = [];
  const pictures = [];
  return {
    log,
    limits,
    pictures,
    run: (options) =>
      checkChat({
        preparing: true,
        now: () => time,
        sleep: (ms) => {
          time += ms;
        },
        read: (remaining) => {
          limits.push(remaining);
          const next = readings.length > 1 ? readings.shift() : readings[0];
          if (next instanceof Error) throw next;
          return next;
        },
        probe: input(),
        picture: () => pictures.push(time),
        log: (...line) => log.push(line),
        ...options,
      }),
  };
}

async function stops(trial, reason, options) {
  await assert.rejects(trial.run(options), { message: reason });
  assert.deepEqual(trial.log.at(-1), ['Chat proof failed', reason]);
  assert.ok(trial.pictures.length > 0);
}

test('a hidden match is captured before input and remains a distinct finding', async () => {
  assert.deepEqual(LABELS, [
    'AI models and keys',
    'Not Now',
    'Start on this Mac',
    'Sign in to continue',
  ]);
  for (const label of LABELS) {
    const matches = [{ ...match, label }];
    const trial = scene({ ...reading, matches });
    const previous = await trial.run({
      probe: {
        ...input(),
        click: () => trial.pictures.length === 1,
      },
    });
    assert.deepEqual(trial.log, [
      [
        'Chat accessibility',
        { elapsed_ms: 0, complete: true, fieldHit: true, matches },
      ],
    ]);
    const report = findingsOf(previous);
    assert.equal(
      report[0].finding,
      'text of another page is still readable behind the chat'
    );
    assert.equal(report[0].label, label);
    assert.equal(report[0].role, match.role);
    assert.deepEqual(report[0].position, match.position);
    assert.ok(report[0].proof);
    verifyFindings({
      deleted: [],
      clean: report,
      draft: [],
      answer: [...report, ANSWER_FINDING],
    });
    assert.throws(() =>
      verifyFindings({
        deleted: [],
        clean: [],
        draft: [],
        answer: [ANSWER_FINDING, ...report],
      })
    );
    assert.throws(() =>
      verifyFindings({ deleted: [], clean: report, draft: [] })
    );
    // No input or repeated screen capture during the quiet interval.
    await trial.run({ preparing: false, previous, probe: null });
    assert.deepEqual(trial.pictures, [0]);
  }
});

test('only the field itself or a proven descendant passes during idle', async () => {
  const text = node('AXStaticText');
  const group = node('AXGroup');
  const page = node('AXWebArea');
  const previous = [match];
  const quiet = { preparing: false, previous, probe: null };
  for (const hitPath of [[field], [text, field], [text, group, field]]) {
    const trial = scene({ ...reading, hitPath });
    assert.equal(await trial.run(quiet), previous);
    assert.deepEqual(trial.limits, [undefined]);
  }

  for (const hitPath of [
    [node('AXButton'), group, page],
    [text, node('AXTextArea'), page],
    [text, group],
    [text, page, field],
    [text, { role: 'AXGroup' }, field],
    [node('AXUnknown'), field],
    [node('AXUnrecognized'), field],
    [null, field],
    [...Array(64).fill(group), field],
  ]) {
    const trial = scene({ ...reading, hitPath }, reading);
    await stops(trial, 'field covered', quiet);
    assert.deepEqual(trial.limits, [undefined]);
  }
});

test('a covered field logs only well-formed hit and parent roles', async () => {
  const hitPath = [
    { ...node('AXButton'), name: 'untrusted label' },
    node('AXGroup'),
    node('AXUnrecognized'),
    node('AX' + 'a'.repeat(49)),
    node('untrusted text'),
    node('AXWebArea'),
  ];
  const trial = scene({ ...behind, hitPath });
  await stops(trial, 'field covered', {
    preparing: false,
    previous: [],
    probe: null,
  });
  assert.deepEqual(trial.log[0], [
    'Chat accessibility',
    {
      elapsed_ms: 0,
      complete: true,
      fieldHit: false,
      hitRole: 'AXButton',
      parents: ['AXGroup', 'AXUnrecognized', 'unknown', 'unknown', 'AXWebArea'],
      matches: [],
    },
  ]);
  assert.doesNotMatch(JSON.stringify(trial.log), /untrusted/u);
});

test('only preparation can wait for Chat to come to the front', async () => {
  const early = { ...behind, matches: [uncertain] };
  const trial = scene(early, behind, reading);
  assert.deepEqual(await trial.run(), [match]);
  assert.deepEqual(trial.limits, [10000, 9800, 9600]);
  assert.deepEqual(
    trial.log,
    [early, behind, reading].map((sample, index) => [
      'Chat accessibility',
      {
        elapsed_ms: index * 200,
        complete: true,
        fieldHit: index === 2,
        ...(index < 2 ? { hitRole: 'AXWebArea', parents: [] } : {}),
        matches: sample.matches,
      },
    ])
  );
  assert.deepEqual(trial.pictures, [0, 400]);

  const unreadable = scene(early, null);
  await stops(unreadable, 'incomplete reading');
  assert.deepEqual(unreadable.pictures, [0, 5200]);

  const last = scene(behind, { ...reading, matches: [uncertain] }, reading);
  await stops(last, 'match uncertain');
  assert.equal(last.limits.length, 2);
});

test('the entire wait is bounded and stops without sending input', async () => {
  const trial = scene(behind);
  await stops(trial, 'field covered', { probe: null });
  assert.equal(trial.limits.length, 50);
  assert.equal(trial.limits.at(-1), 200);
  assert.equal(trial.log.length, 52);
  assert.deepEqual(trial.log.at(-2), [
    'Chat wait expired',
    { elapsed_ms: 10000 },
  ]);
  assert.deepEqual(trial.pictures, [10000]);

  const late = scene(reading);
  let elapsed = 0;
  await stops(late, 'field covered', {
    now: () => elapsed,
    read: (limit) => {
      elapsed += limit;
      return reading;
    },
    probe: null,
  });
});

test('the two centre waits consume the preparation and incomplete budgets', async () => {
  for (const preparing of [true, false]) {
    let elapsed = 0;
    const limits = [];
    const trial = scene();
    await stops(trial, preparing ? 'field covered' : 'incomplete reading', {
      preparing,
      previous: preparing ? undefined : [match],
      probe: null,
      now: () => elapsed,
      sleep: (ms) => {
        elapsed += ms;
      },
      read: (remaining) => {
        limits.push(remaining);
        if (limits.length === 1) {
          elapsed += 600;
          return preparing
            ? behind
            : { complete: false, hitPath: [], matches: [] };
        }
        elapsed += remaining;
        return reading;
      },
    });
    assert.deepEqual(limits, preparing ? [10000, 9200] : [undefined, 4800]);
  }
});

test('the centre waits count towards the ten-second observation gap', async () => {
  async function held(otherMs) {
    let elapsed = 0;
    const pause = (ms) => {
      elapsed += ms;
    };
    const now = () => elapsed;
    await observe(
      () =>
        scene().run({
          preparing: false,
          previous: [match],
          probe: null,
          now,
          sleep: pause,
          read: () => {
            pause(otherMs + 600);
            return reading;
          },
        }),
      now,
      pause
    );
  }
  await held(7400);
  await assert.rejects(held(7401), /Observation gap/u);
});

test('a visible match ends the wait immediately', async () => {
  for (const overlap of [false, true]) {
    const visible = {
      ...behind,
      matches: [{ ...match, visible: true, overlap }],
    };
    const trial = scene(behind, visible, reading);
    await stops(trial, 'match visible');
    assert.deepEqual(trial.limits, [10000, 9800]);
    assert.deepEqual(trial.pictures, [200]);
  }
});

const unreadable = [
  null,
  { ...reading, complete: false },
  { ...reading, hitPath: null },
  { ...reading, matches: null },
  new Error('untrusted message'),
];

test('an incomplete reading is read again and decides nothing', async () => {
  for (const invalid of unreadable) {
    const trial = scene(invalid, invalid, reading);
    assert.deepEqual(await trial.run(), [match]);
    assert.deepEqual(trial.limits, [10000, 4800, 4600]);
    assert.deepEqual(trial.pictures, [400]);
    assert.deepEqual(
      trial.log.map(([, { complete }]) => complete),
      [false, false, true]
    );
    assert.doesNotMatch(JSON.stringify(trial.log), /untrusted/u);

    // The quiet interval reads again too, without any input.
    const quiet = scene(invalid, reading);
    const previous = [match];
    const options = { preparing: false, previous, probe: null };
    assert.equal(await quiet.run(options), previous);
    assert.deepEqual(quiet.limits, [undefined, 4800]);
    assert.deepEqual(quiet.pictures, []);
    assert.equal(quiet.log.length, 1);
  }
});

test('incomplete readings stop after five seconds and never extend the wait', async () => {
  for (const invalid of unreadable) {
    for (const options of [{}, { preparing: false, previous: [match] }]) {
      const trial = scene(invalid);
      await stops(trial, 'incomplete reading', { ...options, probe: null });
      assert.equal(trial.limits.length, 25);
      assert.equal(trial.limits.at(-1), 200);
      assert.deepEqual(trial.pictures, [5000]);
      assert.doesNotMatch(JSON.stringify(trial.log), /untrusted/u);
    }
  }
  const late = scene(...Array(40).fill(behind), null);
  await stops(late, 'incomplete reading', { probe: null });
  assert.equal(late.limits.length, 50);
  assert.deepEqual(late.pictures, [10000]);
});

test('a complete reading after an incomplete one keeps every rule', async () => {
  const quiet = { preparing: false, previous: [match], probe: null };
  const visible = { ...match, visible: true };
  for (const [next, reason] of [
    [{ ...reading, matches: [visible] }, 'match visible'],
    [{ ...reading, complete: false, matches: [visible] }, 'match visible'],
    [behind, 'field covered'],
    [{ ...reading, matches: [uncertain] }, 'match uncertain'],
    [{ ...reading, matches: [{ ...match, label: 'Not Now' }] }, 'new match'],
  ]) {
    const trial = scene(null, next, reading);
    await stops(trial, reason, quiet);
    assert.equal(trial.limits.length, 2);
  }
});

test('no retry after the first proof, including when it found no labels', async () => {
  for (const previous of [[], [match]]) {
    for (const preparing of [false, true]) {
      const trial = scene(behind, reading);
      await stops(trial, 'field covered', { preparing, previous, probe: null });
      assert.deepEqual(trial.limits, [undefined]);
    }
  }
  await stops(scene(reading), 'new match', { preparing: false, previous: [] });
});

test('unknown evidence stops on the deciding reading and never prints page text', async () => {
  for (const change of [
    { visible: 'unknown' },
    { position: undefined },
    { position: [0, 0, 0, 0] },
    { overlap: 'unknown' },
    { role: 'unknown' },
    { label: 'untrusted page text' },
  ]) {
    const trial = scene({ ...reading, matches: [{ ...match, ...change }] });
    await stops(trial, 'match uncertain');
    assert.doesNotMatch(JSON.stringify(trial.log), /untrusted/u);
  }
  await stops(scene(reading), 'match visible', {
    read: () => ({ ...reading, matches: [{ ...match, visible: true }] }),
  });
});

test('failed input proofs print only their fixed reason', async () => {
  for (const [reason, change] of [
    ['click', { click: () => false }],
    ['focus', { focus: () => false }],
    ['typing', { type: () => {} }],
    [
      'typing',
      {
        type: () => {
          throw new Error('untrusted command');
        },
      },
    ],
    ['clearing', { clear: () => {} }],
  ]) {
    const trial = scene(reading);
    await stops(trial, reason, { probe: { ...input(), ...change } });
    assert.doesNotMatch(JSON.stringify(trial.log), /untrusted/u);
  }
  assert.deepEqual(await scene({ ...reading, matches: [] }).run(), []);
});

test('a wrong or missing typed value stops after a single click and key', async () => {
  for (const observed of ['xx', '', null]) {
    const events = [];
    let value = '';
    const probe = {
      click: () => {
        events.push('click');
        return true;
      },
      focus: (expected) => value === expected,
      type: () => {
        events.push('type');
        value = observed;
      },
      clear: () => events.push('clear'),
    };
    await stops(scene(reading), 'typing', { probe });
    assert.deepEqual(events, ['click', 'type']);
  }
});

test('a clipped match needs the entire intersection for all five hits', async () => {
  const clipped = {
    ...match,
    window: [10, 10, 500, 400],
    screen: [0, 0, 480, 500],
    position: [440, 380, 100, 64],
    sampled: [440, 380, 40, 30],
  };
  const trial = (row) => scene({ ...reading, matches: [row] });
  const previous = await trial(clipped).run();
  assert.deepEqual(previous, [clipped]);
  const report = findingsOf(previous);
  assert.match(report[0].proof, /five points/u);
  verifyFindings({
    deleted: [],
    clean: report,
    draft: [],
    answer: [ANSWER_FINDING],
  });
  for (const change of [
    { sampled: [] },
    { chatHits: 4 },
    { chatHits: undefined },
    { sampled: [440, 380, 39, 30] },
    { sampled: clipped.position },
    { window: null },
    { screen: [0, 0, 0, 0] },
    { visible: 'unknown' },
  ]) {
    await stops(trial({ ...clipped, ...change }), 'match uncertain');
    assert.throws(() =>
      verifyFindings({
        deleted: [],
        clean: [{ ...report[0], ...change }],
        draft: [],
        answer: [ANSWER_FINDING],
      })
    );
  }
  await stops(trial({ ...clipped, visible: true }), 'match visible');
  await stops(trial({ ...clipped, window: [5, 10, 500, 400] }), 'new match', {
    preparing: false,
    previous,
    probe: null,
  });
});

test('no part in the window or on screen needs separate evidence', async () => {
  for (const [x, width] of [
    [640, 640],
    [800, 900],
    [-100, 640],
  ]) {
    const row = {
      ...match,
      window: [0, 0, width, 480],
      position: [x, 10, 80, 24],
      overlap: false,
      sampled: [],
      chatHits: 0,
    };
    const trial = scene({ ...reading, matches: [row] });
    const report = findingsOf(await trial.run());
    assert.deepEqual(trial.pictures, [0]);
    assert.match(report[0].finding, /outside the visible window/u);
    assert.match(report[0].proof, /No part/u);
    assert.doesNotMatch(report[0].proof, /five points/u);
    verifyFindings({
      deleted: [],
      clean: [],
      draft: report,
      answer: [ANSWER_FINDING],
    });
    assert.throws(() => findingsOf([{ ...row, position: match.position }]));
    await stops(scene({ ...reading, matches: [row] }), 'click', {
      probe: null,
    });
  }
});
