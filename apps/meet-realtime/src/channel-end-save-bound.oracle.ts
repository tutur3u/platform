/**
 * How a meeting document room spends checkpoint requests while saves fail,
 * as laws.
 *
 * Authority: apps/docs/platform/features/meet-calls.mdx, meeting document
 * saves (the end-save, Rate, Budget, 409 and recovery bullets).
 *
 * - save bound: while every request fails, the room sends at most
 *   5 + ceil(T / 60 s) + 1 requests in any span T, whatever editors join,
 *   stay, type or leave and whatever mix of outages and conflicts answers.
 * - request spacing: a request after a failed one waits for the room's
 *   schedule (the failure backoff, and after an end save its reserved delay),
 *   capped at a minute: an editor joining never brings it closer. Only the
 *   first end save skips the schedule.
 * - prompt end save: when the last editor leaves or its ticket lapses with
 *   unsaved typing, the first end save goes out within the end-save gap.
 * - editor return: while the platform is down, an editor in the room gets
 *   the next request by the later of a second after joining and that capped
 *   schedule; the room never leaves them waiting longer.
 * - refused content: content the platform refused with a 409 is never sent
 *   again.
 * - conflict hold: after a 409 on an end save, nobody joining brings the next
 *   request closer than the final-save delay reserved for that attempt.
 * - lapsed tickets: every socket is closed once its ticket has lapsed.
 * - alarm writes: the room only ever moves its alarm earlier.
 * - only meeting documents save: a plain channel room sends nothing.
 * - alarms make progress: a wait of T runs at most 50 + T / 1 s alarms, so the
 *   room never re-arms a due alarm in a loop.
 * - no step fails: joins, leaves, edits, alarms and evictions never throw.
 *
 * Limits: one room per history, the primary meeting document or a plain
 * channel; every request fails, so no success resets the budget; evictions
 * happen between steps, never during a request; no storage failures; editors
 * type only while their ticket is live. The platform API, hosted alarm
 * delivery and Durable Object hosting are not covered. The grammar and its
 * controls are in channel-end-save-bound.histories.ts.
 */
import {
  type Observation,
  oracleProperty,
  pass,
  violation,
} from '@tanstack/oracles';
import { fixture, START } from './channel-end-flush-fixture';
import {
  constructed,
  histories,
  lapse,
  type Mode,
  type Plan,
  resolve,
} from './channel-end-save-bound.histories';

/** The contract's numbers, written from the docs rather than imported. */
const ATTEMPTS = 5;
const MINUTE = 60_000;
/** Final-save delays after end saves 1 to 4; the fifth waits out the hour. */
const FINAL_DELAYS = [30_000, 120_000, 600_000, 1_800_000];
const WINDOW = 3_600_000;
/** A join asks for a save this long after it at the earliest. */
const JOIN_SAVE_DELAY = 1_000;
/** End saves stay this far apart. */
const END_SAVE_GAP = 2_000;
/** The most alarms a wait of `ms` may run. */
const alarmLimit = (ms: number) => 50 + Math.floor(ms / 1_000);
/** The failure backoff after n failed requests: 20 s, 40 s, then a minute. */
const backoff = (failures: number) =>
  Math.min(MINUTE, 10_000 * 2 ** Math.min(failures, 3));

/**
 * The model. It knows nothing of the room's scheduling: from the plan alone it
 * says when each person is in the room, from its join step until it leaves or
 * its ticket lapses, and when the history ends. An editor in the room is the
 * contract's meaning of a meeting still running; a request with no editor in
 * it is an end save. The check judges the recorded requests, alarm writes and
 * open sockets with those facts and the contract's numbers.
 */
interface Presence {
  id: number;
  editor: boolean;
  join: number;
  leave: number;
  from: number;
  until: number;
  lapse: number;
}
interface Expected {
  people: Presence[];
  editors: Presence[];
  end: number;
}
function model(plan: Plan): Expected {
  const people: Presence[] = [];
  plan.steps.forEach((step, index) => {
    if (step.kind !== 'join') return;
    const leave = plan.steps.findIndex(
      (other, after) =>
        after > index && other.kind === 'leave' && other.id === step.id
    );
    people.push({
      id: step.id,
      editor: step.role === 'editor',
      join: index,
      leave: leave < 0 ? Infinity : leave,
      from: step.at,
      until: leave < 0 ? Infinity : plan.steps[leave]!.at,
      lapse: lapse(step.at, step.ttl),
    });
  });
  return {
    people,
    editors: people.filter((person) => person.editor),
    end: plan.end,
  };
}

/** Requests happen only while time passes, in the step that observed them. */
interface Request {
  step: number;
  at: number;
  status: number;
  /** Which content it carried: equal numbers mean the same content. */
  content: number;
}
const observed = <T>(trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace
    .filter((entry) => entry.checkpoint === checkpoint)
    .map((entry) => entry.value as T);
const present = (editor: Presence, moment: { step: number; at: number }) =>
  editor.join < moment.step &&
  editor.leave > moment.step &&
  editor.lapse > moment.at;
const bound = (span: number) => ATTEMPTS + Math.ceil(span / MINUTE) + 1;

/** Which requests are end saves, and each one's place among them. */
function endSaves(requests: Request[], expected: Expected) {
  let count = 0;
  return requests.map((request) =>
    expected.editors.some((editor) => present(editor, request)) ? 0 : ++count
  );
}
/** The delay an end save reserves before the next attempt. */
const reserved = (end: number) => (end ? (FINAL_DELAYS[end - 1] ?? WINDOW) : 0);
/** The room's own wait after request `index`, capped at a minute. */
const scheduled = (index: number, ends: number[]) =>
  Math.min(MINUTE, Math.max(backoff(index + 1), reserved(ends[index]!)));

/**
 * The first moment the room empties of editors, from the plan: the last
 * editor leaving, or the last editor's ticket lapsing during a wait.
 */
function firstEmptying(plan: Plan, expected: Expected) {
  const empty = (moment: { step: number; at: number }) =>
    !expected.editors.some((editor) => present(editor, moment));
  const moments: { step: number; at: number }[] = [];
  for (const editor of expected.editors) {
    // Judged at the step after the leave, when the editor is gone.
    if (editor.leave < Infinity && editor.lapse > editor.until) {
      const after = { step: editor.leave + 1, at: editor.until };
      if (empty(after)) moments.push(after);
    }
    // A lapse during a wait, with the editor still listed.
    const wait = plan.steps.findIndex(
      (step, index) =>
        step.kind === 'wait' &&
        index > editor.join &&
        index < editor.leave &&
        editor.lapse >= step.at &&
        editor.lapse <= step.at + step.ms
    );
    if (wait >= 0 && empty({ step: wait, at: editor.lapse }))
      moments.push({ step: wait, at: editor.lapse });
  }
  return moments.sort((a, b) => a.at - b.at || a.step - b.step)[0];
}

/**
 * The check. The driver records, in order: every request the platform
 * received (`request`: its step, time, content and answer), every alarm write
 * (`alarm`: the new deadline and the alarm stored before it), the open sockets
 * after each wait (`open`), and any error a step threw (`error`).
 */
function check(
  plan: Plan,
  trace: ReadonlyArray<Observation>,
  expected: Expected
) {
  const loop = observed<{ step: number; ms: number; runs: number }>(
    trace,
    'alarms'
  ).find((wait) => wait.runs > alarmLimit(wait.ms));
  if (loop)
    return violation(
      'alarms',
      `step ${loop.step} ran ${loop.runs} alarms in ${loop.ms} ms`,
      'alarms make progress',
      { actual: loop.runs, expected: alarmLimit(loop.ms) }
    );
  const error = observed<{ step: number; message: string }>(trace, 'error')[0];
  if (error)
    return violation(
      'error',
      `step ${error.step} threw: ${error.message}`,
      'no step fails'
    );
  const requests = observed<Request>(trace, 'request');
  if (plan.room === 'channel' && requests.length)
    return violation(
      'request',
      `a plain channel room sent ${requests.length} checkpoint requests`,
      'only meeting documents save'
    );
  const writes = observed<{ step: number; at: number; before: number | null }>(
    trace,
    'alarm'
  );
  for (const write of writes)
    if (write.before !== null && write.at >= write.before)
      return violation(
        'alarm',
        `step ${write.step} moved the alarm from ${write.before} ms to ${write.at} ms`,
        'alarm writes'
      );
  const opens = observed<{ step: number; at: number; ids: number[] }>(
    trace,
    'open'
  );
  for (const open of opens) {
    const lapsed = expected.people.find(
      (person) => open.ids.includes(person.id) && person.lapse <= open.at
    );
    if (lapsed)
      return violation(
        'open',
        `socket ${lapsed.id} is open at ${open.at} ms; its ticket lapsed at ${lapsed.lapse} ms`,
        'lapsed tickets'
      );
  }
  // The save laws below describe meeting documents only.
  if (plan.room === 'channel') return pass;
  // Save bound: every window between two requests, both included.
  for (let first = 0; first < requests.length; first++)
    for (let last = first; last < requests.length; last++) {
      const span = requests[last]!.at - requests[first]!.at;
      if (last - first + 1 > bound(span))
        return violation(
          'request',
          `${last - first + 1} requests in ${span} ms, from request ${first}`,
          'save bound',
          { actual: last - first + 1, expected: bound(span) }
        );
    }
  // Refused content: content a 409 refused never comes back.
  const refused = new Map<number, number>();
  for (const [index, request] of requests.entries()) {
    if (refused.has(request.content))
      return violation(
        'request',
        `request ${index} resends the content request ${refused.get(request.content)} had refused`,
        'refused content'
      );
    if (request.status === 409) refused.set(request.content, index);
  }
  const ends = endSaves(requests, expected);
  // Prompt end save: the first time the room empties with typing that no
  // end save or conflict has answered, a request follows within the gap.
  const emptying = firstEmptying(plan, expected);
  if (emptying && emptying.at + END_SAVE_GAP <= expected.end) {
    const answered = requests.some(
      (request, index) =>
        request.at <= emptying.at && (request.status === 409 || ends[index])
    );
    const typed = plan.steps.some(
      (step, index) => step.kind === 'type' && index < emptying.step
    );
    const rejoined = expected.editors.some(
      (editor) =>
        editor.from >= emptying.at && editor.from <= emptying.at + END_SAVE_GAP
    );
    if (
      typed &&
      !answered &&
      !rejoined &&
      !requests.some(
        (request) =>
          request.at >= emptying.at && request.at <= emptying.at + END_SAVE_GAP
      )
    )
      return violation(
        'request',
        `no end save within ${END_SAVE_GAP} ms of the room emptying at ${emptying.at} ms`,
        'prompt end save'
      );
  }
  // Request spacing: every request but the first end save waits out the
  // room's schedule after the request before it.
  for (let index = 1; index < requests.length; index++) {
    if (ends[index] === 1) continue;
    const gap = requests[index]!.at - requests[index - 1]!.at;
    const wait = scheduled(index - 1, ends);
    if (gap < wait)
      return violation(
        'request',
        `request ${index} came ${gap} ms after the one before it`,
        'request spacing',
        { actual: gap, expected: wait }
      );
  }
  // Editor return: after a 503, an editor in the room gets the next request
  // by the later of a second after joining and the room's capped schedule.
  for (const [index, request] of requests.entries()) {
    if (request.status !== 503) continue;
    const next = requests[index + 1];
    for (const editor of expected.editors) {
      const due = Math.max(
        editor.from + JOIN_SAVE_DELAY,
        request.at + scheduled(index, ends)
      );
      // The editor must be in the room from the later of its join and the
      // request until the request is due.
      if (due > editor.until || due >= editor.lapse || due > expected.end)
        continue;
      if (!next || next.at > due)
        return violation(
          'request',
          `no request by ${due} ms for the editor who joined at ${editor.from} ms`,
          'editor return',
          { actual: next?.at ?? null, expected: due }
        );
    }
  }
  // Conflict hold: an end save refused with a 409 keeps its reserved delay.
  for (const [index, request] of requests.entries()) {
    const next = requests[index + 1];
    const hold = reserved(ends[index]!);
    if (request.status === 409 && next && next.at < request.at + hold)
      return violation(
        'request',
        `request ${index + 1} came ${next.at - request.at} ms after end save ${ends[index]} was refused`,
        'conflict hold',
        { actual: next.at - request.at, expected: hold }
      );
  }
  return pass;
}

/** The states the laws depend on, judged from the plan and the trace. */
function reached(
  plan: Plan,
  trace: ReadonlyArray<Observation>,
  expected: Expected
) {
  const states = new Set<string>();
  if (plan.room === 'channel') {
    if (plan.steps.some((step) => step.kind === 'wait'))
      states.add('plain channel room');
    return states;
  }
  const requests = observed<Request>(trace, 'request');
  const ends = endSaves(requests, expected);
  for (const [index, request] of requests.entries()) {
    const end = ends[index]!;
    if (!end) continue;
    states.add('end save failed');
    if (end >= ATTEMPTS) states.add('end save budget spent');
    if (end >= 2 && request.status === 409)
      states.add('end save conflicted after retries');
    if (
      end === 1 &&
      expected.editors.some((editor) => editor.lapse === request.at)
    )
      states.add('meeting ended by a ticket lapse');
  }
  const latestBefore = (step: number) =>
    requests.filter((request) => request.step < step).at(-1);
  plan.steps.forEach((step, index) => {
    const latest = latestBefore(index);
    if (step.kind === 'join' && step.role === 'editor' && latest) {
      if (latest.status === 503 && ends[requests.indexOf(latest)]) {
        states.add('editor back after a failed end save');
        const evicted = plan.steps.findIndex(
          (other, after) => after > index && other.kind === 'restart'
        );
        if (
          evicted > 0 &&
          plan.steps
            .slice(index + 1, evicted)
            .every((other) => other.kind !== 'wait')
        )
          states.add('room evicted after an editor returned');
      }
      if (
        latest.status === 409 &&
        !plan.steps.some((other, at) => other.kind === 'type' && at > index)
      )
        states.add('editor back after a conflict without new content');
      const staying = expected.editors.some(
        (editor) =>
          editor.join < index &&
          editor.leave > index &&
          editor.lapse > step.at &&
          plan.steps.filter(
            (other, at) =>
              other.kind === 'join' &&
              other.role === 'editor' &&
              at > editor.join &&
              at < index
          ).length >= 3
      );
      if (staying && latest.status === 503)
        states.add('editor stays while others rejoin');
    }
    if (step.kind === 'type' && latest?.status === 409)
      states.add('editor types after a conflict');
  });
  return states;
}

/**
 * The driver: the room and platform fixture, driven step by step through the
 * Durable Object's fetch, socket, alarm and constructor entry points. A step
 * that throws is recorded and ends the history.
 */
async function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void
) {
  const f = fixture(
    plan.room === 'document' ? undefined : 'channel-oracle-room',
    { storageTicks: plan.storageTicks, document: plan.room === 'document' }
  );
  const sockets = new Map<number, { readyState: number }>();
  const left = new Set<number>();
  // Every failed request logs; thousands of histories would flood the run.
  const { warn, error } = console;
  console.warn = console.error = () => undefined;
  const answer = (mode: Mode) => {
    f.platform.down = mode === 'down';
    // Docs saving outside the room makes every later checkpoint conflict.
    if (mode === 'conflict') f.platform.docsAutosave();
  };
  // Content hashes depend on random document client ids, so the trace
  // records which earlier request carried the same content instead.
  const contents = new Map<string, number>();
  let requests = 0;
  let writes = 0;
  let runs = 0;
  const looping = new Error('alarm loop');
  const record = (step: number) => {
    for (; requests < f.platform.statuses.length; requests++) {
      const hash = f.platform.hashes[requests]!;
      if (!contents.has(hash)) contents.set(hash, contents.size);
      observe('request', {
        step,
        at: f.platform.times[requests]! - START,
        status: f.platform.statuses[requests]!,
        content: contents.get(hash)!,
      });
    }
    for (; writes < f.alarmWrites.length; writes++) {
      const { at, before } = f.alarmWrites[writes]!;
      observe('alarm', {
        step,
        at: at - START,
        before: before === null ? null : before - START,
      });
    }
  };
  try {
    answer(plan.mode);
    for (const [index, step] of plan.steps.entries()) {
      try {
        if (step.kind === 'join')
          sockets.set(step.id, await f.join(step.role, step.ttl));
        else if (step.kind === 'leave') {
          f.leave(sockets.get(step.id), step.keepListed);
          left.add(step.id);
        } else if (step.kind === 'type')
          f.type(sockets.get(step.id), ` ${index}`);
        else if (step.kind === 'wait') {
          // A room that re-arms a due alarm never lets the clock move; stop
          // it one alarm past the limit so the law can judge it.
          runs = 0;
          await f.runFor(step.ms, () => {
            if (++runs > alarmLimit(step.ms)) throw looping;
          });
        } else if (step.kind === 'restart') await f.restart();
        else answer(step.mode);
      } catch (thrown) {
        record(index);
        if (thrown === looping && step.kind === 'wait')
          return observe('alarms', { step: index, ms: step.ms, runs });
        observe('error', {
          step: index,
          message: thrown instanceof Error ? thrown.message : String(thrown),
        });
        return;
      }
      record(index);
      if (step.kind === 'wait')
        observe('alarms', { step: index, ms: step.ms, runs });
      if (step.kind === 'wait')
        observe('open', {
          step: index,
          at: step.at + step.ms,
          ids: [...sockets]
            .filter(([id, socket]) => !left.has(id) && socket.readyState === 1)
            .map(([id]) => id),
        });
    }
  } finally {
    f.close();
    Object.assign(console, { warn, error });
  }
}

/** Corrupt traces: the request list replaced, other observations kept. */
const withRequests = (
  trace: ReadonlyArray<Observation>,
  requests: Request[]
): Observation[] => [
  ...trace.filter((entry) => entry.checkpoint !== 'request'),
  ...requests.map((value) => ({ checkpoint: 'request', value })),
];
const appended = (
  trace: ReadonlyArray<Observation>,
  checkpoint: string,
  value: unknown
): Observation[] => [...trace, { checkpoint, value }];

oracleProperty({
  id: 'meet-end-save-bound',
  law: {
    statement:
      'While every checkpoint request fails, a meeting document room sends at most 5 + ceil(T / 60 s) + 1 requests in any span T; every request but the first end save waits out the failure backoff or reserved delay, capped at a minute, after the one before it; the first end save goes out within 2 s of the last editor leaving or lapsing with unsaved typing; an editor in the room gets the next request by the later of a second after joining and that capped wait; refused content is never resent and a refused end save keeps its delay; sockets close when their tickets lapse; alarms only move earlier and a wait of T runs at most 50 + T / 1 s of them; plain channel rooms send nothing; and no step throws, whatever editors join, stay, type or leave and whenever the room is evicted.',
    authority:
      'apps/docs/platform/features/meet-calls.mdx, meeting document saves: the end-save, Rate, Budget, 409 and recovery bullets; release review REVIEW-6443599f finding H1.',
    limits:
      'One room per history, the primary meeting document or a plain channel; every request fails; evictions only between steps; no storage failures; editors type only with a live ticket; hosted alarms and the platform API are not covered.',
  },
  histories: {
    arbitrary: histories,
    runs: 60,
    fixedSeeds: [20_261_206, 6_443_599],
    bases: 2,
    constructed,
    states: [
      'end save failed',
      'editor back after a failed end save',
      'editor stays while others rejoin',
      'end save conflicted after retries',
      'editor types after a conflict',
      'editor back after a conflict without new content',
      'end save budget spent',
      'meeting ended by a ticket lapse',
      'room evicted after an editor returned',
      'plain channel room',
    ],
  },
  resolve,
  model,
  reached,
  driver,
  check,
  calibrations: [
    {
      name: 'a burst of requests at one moment',
      law: 'save bound',
      history: {
        constructed: 'three minutes of rejoins while the platform is down',
      },
      corrupt: (trace) => {
        const requests = observed<Request>(trace, 'request');
        const last = requests.at(-1);
        return last
          ? withRequests(trace, [
              ...requests,
              ...Array(ATTEMPTS + 2).fill(last),
            ])
          : undefined;
      },
    },
    {
      name: 'refused content sent again',
      law: 'refused content',
      history: {
        constructed: 'editors rejoin after a conflict without new content',
      },
      corrupt: (trace) => {
        const requests = observed<Request>(trace, 'request');
        const refused = requests.find((request) => request.status === 409);
        return refused
          ? withRequests(trace, [
              ...requests,
              { ...refused, at: requests.at(-1)!.at + WINDOW },
            ])
          : undefined;
      },
    },
    {
      name: 'no end save when the last ticket lapses',
      law: 'prompt end save',
      history: { constructed: 'a meeting ends when the last ticket lapses' },
      corrupt: (trace) => withRequests(trace, []),
    },
    {
      name: 'a join hurries the request after an end save',
      law: 'request spacing',
      history: { constructed: 'an editor stays while another rejoins' },
      corrupt: (trace) => {
        const requests = observed<Request>(trace, 'request');
        if (requests.length < 2) return undefined;
        return withRequests(trace, [
          requests[0]!,
          { ...requests[1]!, at: requests[0]!.at + 2 * JOIN_SAVE_DELAY },
          ...requests.slice(2),
        ]);
      },
    },
    {
      name: 'an editor left waiting after a failure',
      law: 'editor return',
      history: { constructed: 'an editor stays while another rejoins' },
      corrupt: (trace) =>
        withRequests(trace, observed<Request>(trace, 'request').slice(0, 1)),
    },
    {
      name: 'a join hurries the request after a conflict',
      law: 'conflict hold',
      history: { constructed: 'an end save conflicts after outage retries' },
      corrupt: (trace) => {
        const requests = observed<Request>(trace, 'request');
        const refused = requests.findIndex((request) => request.status === 409);
        const next = requests[refused + 1];
        if (refused < 0 || !next) return undefined;
        return withRequests(trace, [
          ...requests.slice(0, refused + 1),
          { ...next, at: requests[refused]!.at + MINUTE },
          ...requests.slice(refused + 2),
        ]);
      },
    },
    {
      name: 'a socket kept open after its ticket lapsed',
      law: 'lapsed tickets',
      history: { constructed: 'a meeting ends when the last ticket lapses' },
      corrupt: (trace) =>
        appended(trace, 'open', { step: 2, at: 61_000, ids: [0] }),
    },
    {
      name: 'an alarm moved later',
      law: 'alarm writes',
      history: { constructed: 'a plain channel room' },
      corrupt: (trace) =>
        appended(trace, 'alarm', { step: 0, at: 2_000, before: 1_000 }),
    },
    {
      name: 'a plain channel room saving',
      law: 'only meeting documents save',
      history: { constructed: 'a plain channel room' },
      corrupt: (trace) =>
        withRequests(trace, [{ step: 2, at: 0, status: 503, content: 0 }]),
    },
    {
      name: 'an alarm re-armed in a loop',
      law: 'alarms make progress',
      history: { constructed: 'a plain channel room' },
      corrupt: (trace) =>
        appended(trace, 'alarms', { step: 2, ms: 30_000, runs: 81 }),
    },
    {
      name: 'a step that throws',
      law: 'no step fails',
      history: { constructed: 'a plain channel room' },
      corrupt: (trace) =>
        appended(trace, 'error', { step: 0, message: 'broken' }),
    },
  ],
  // A failing unit stops shrinking after 5 s, so mutant runs stay judged.
  timeout: 10_000,
  owns: [
    'src/channel-room-do.ts#ChannelRoomDurableObject.fetch',
    'src/channel-room-do.ts#ChannelRoomDurableObject.checkpointDocument',
    'src/channel-room-do.ts#ChannelRoomDurableObject.scheduleAlarm',
    'src/channel-room-do.ts#ChannelRoomDurableObject.alarm',
  ],
});
