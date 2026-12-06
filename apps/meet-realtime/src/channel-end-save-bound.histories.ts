/**
 * The histories the meeting document save oracle
 * (channel-end-save-bound.oracle.ts) judges: their grammar, the plan each one
 * resolves to, and the constructed histories that enter the states its laws
 * depend on.
 *
 * A history is a room kind, the platform's first answer mode, how slow alarm
 * reads are, and a list of actions: an editor or viewer joins with a
 * 1 minute, 5 minute or 1 hour ticket; someone in the room leaves (optionally
 * as a closing socket the runtime still lists); an editor with a live ticket
 * types; time passes (short, minutes, or up to 15 minutes, so alarms and
 * ticket expiry run); the platform switches between an outage (503), a
 * conflict (409) and a stale answer (a stored revision ahead of the version,
 * returned without a write); or the runtime evicts the room between two
 * steps.
 *
 * - Reconstruction: the regression shapes (three minutes of rejoins, one
 *   editor staying while another rejoins, rejoins after a conflict, an
 *   editor staying through a conflict, a conflict after retries, a meeting ended by a ticket lapse, an eviction
 *   right after an editor returns) are all sequences of these actions.
 * - Ablation: roles separate editors (who keep a room open) from viewers
 *   (who must not); ticket lengths make presence end by expiry as well as by
 *   leaving; the listed-closing leave exercises sockets the runtime still
 *   lists; the mode switch makes a conflict land after outage retries; slow
 *   alarm reads let overlapping alarm updates interleave; evictions drop
 *   everything the room had not stored; a plain channel room has no meeting
 *   document at all.
 * - Range: generated histories of fast-check's medium size (up to about 100
 *   actions), waits up to 15 minutes, at most 8 people picked from; the
 *   constructed openings reach 450 actions, within the 600-action limit.
 * - Exclusion: a leave or type with nobody to do it, and a type from an
 *   editor whose ticket has lapsed, are not legal; `resolve` drops them.
 *   Successful saves and storage failures are outside the grammar, and an
 *   eviction happens only between steps, never during a request.
 */
import type { ConstructedHistory } from '@tanstack/oracles';
import fc from 'fast-check';

export type Mode = 'down' | 'conflict' | 'stale';
export type Ttl = 60 | 300 | 3_600;
export type RoomKind = 'document' | 'channel';
export type Action =
  | { kind: 'join'; role: 'editor' | 'viewer'; ttl: Ttl }
  | { kind: 'leave'; pick: number; keepListed: boolean }
  | { kind: 'type'; pick: number }
  | { kind: 'wait'; ms: number }
  | { kind: 'mode'; mode: Mode }
  | { kind: 'restart' };
export interface History {
  room: RoomKind;
  mode: Mode;
  /** Microtask turns each alarm read takes, so alarm updates can overlap. */
  storageTicks: 0 | 2;
  actions: Action[];
}

const action: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('join' as const),
      role: fc.constantFrom(
        'editor' as const,
        'editor' as const,
        'viewer' as const
      ),
      ttl: fc.constantFrom<Ttl>(60, 300, 3_600),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('leave' as const),
      pick: fc.nat(7),
      keepListed: fc.boolean(),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('type' as const),
      pick: fc.nat(7),
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant('wait' as const),
      ms: fc.oneof(
        fc.integer({ min: 0, max: 3_000 }),
        fc.integer({ min: 0, max: 120_000 }),
        fc.integer({ min: 0, max: 900_000 })
      ),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('mode' as const),
      mode: fc.constantFrom<Mode>('down', 'conflict', 'stale'),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('restart' as const) }),
  }
);
export const histories: fc.Arbitrary<History> = fc.record({
  room: fc.constantFrom<RoomKind>('document', 'document', 'channel'),
  mode: fc.constantFrom<Mode>('down', 'conflict', 'stale'),
  storageTicks: fc.constantFrom<0 | 2>(0, 2),
  actions: fc.array(action, { maxLength: 600, size: 'medium' }),
});

/** The plan: each legal action with the person it names and when it happens. */
export type Step =
  | {
      kind: 'join';
      id: number;
      role: 'editor' | 'viewer';
      ttl: Ttl;
      at: number;
    }
  | { kind: 'leave'; id: number; keepListed: boolean; at: number }
  | { kind: 'type'; id: number; at: number }
  | { kind: 'wait'; ms: number; at: number }
  | { kind: 'mode'; mode: Mode; at: number }
  | { kind: 'restart'; at: number };
export interface Plan {
  room: RoomKind;
  mode: Mode;
  storageTicks: 0 | 2;
  steps: Step[];
  end: number;
}

/** When a ticket issued at `at` (ms after the start) lapses: whole seconds. */
export const lapse = (at: number, ttl: number) =>
  (Math.floor(at / 1_000) + ttl) * 1_000;

export function resolve(history: History): Plan {
  const steps: Step[] = [];
  const people: { id: number; role: string; lapse: number }[] = [];
  let at = 0;
  let joins = 0;
  for (const next of history.actions) {
    if (next.kind === 'join') {
      const id = joins++;
      people.push({ id, role: next.role, lapse: lapse(at, next.ttl) });
      steps.push({ ...next, id, at });
    } else if (next.kind === 'leave') {
      if (!people.length) continue;
      const [person] = people.splice(next.pick % people.length, 1);
      steps.push({
        kind: 'leave',
        id: person!.id,
        keepListed: next.keepListed,
        at,
      });
    } else if (next.kind === 'type') {
      const typists = people.filter(
        (person) => person.role === 'editor' && person.lapse > at
      );
      if (!typists.length) continue;
      steps.push({
        kind: 'type',
        id: typists[next.pick % typists.length]!.id,
        at,
      });
    } else if (next.kind === 'wait') {
      steps.push({ ...next, at });
      at += next.ms;
    } else steps.push({ ...next, at });
  }
  return {
    room: history.room,
    mode: history.mode,
    storageTicks: history.storageTicks,
    steps,
    end: at,
  };
}

/** Constructed histories: a fixed opening, then the generated actions. */
const join = (ttl: Ttl = 300) =>
  ({ kind: 'join', role: 'editor', ttl }) as const;
const wait = (ms: number) => ({ kind: 'wait', ms }) as const;
const leave = (pick = 0) =>
  ({ kind: 'leave', pick, keepListed: false }) as const;
const type = (pick = 0) => ({ kind: 'type', pick }) as const;
const cycle = (stay: number): Action[] => [
  join(),
  type(),
  wait(stay),
  leave(),
  wait(500),
];
const churn = (cycles: number, stay = 1_500) =>
  Array.from({ length: cycles }, () => cycle(stay)).flat();
const endedMeeting: Action[] = [join(), type(), leave(), wait(1_000)];
/** The staying editor is first in the room, so a churning leave picks the newest. */
const stayingChurn = (cycles: number): Action[] =>
  Array.from({ length: cycles }, () => [
    join(),
    type(1),
    wait(1_500),
    leave(1),
    wait(500),
  ]).flat();
const from = (
  base: History,
  mode: Mode,
  opening: Action[],
  room: RoomKind = 'document'
): History => ({
  room,
  mode,
  storageTicks: base.storageTicks,
  actions: [...opening, ...base.actions],
});

export const constructed: ConstructedHistory<History>[] = [
  {
    name: 'three minutes of rejoins while the platform is down',
    enters: ['end save failed', 'editor back after a failed end save'],
    build: (base) =>
      from(base, 'down', churn(90, 1_000 + (base.actions.length % 3) * 500)),
  },
  {
    name: 'three minutes of rejoins while the Document conflicts',
    enters: ['end save failed', 'editor types after a conflict'],
    build: (base) => from(base, 'conflict', churn(90)),
  },
  {
    name: 'an editor stays while another rejoins',
    enters: [
      'editor back after a failed end save',
      'editor stays while others rejoin',
    ],
    build: (base) =>
      from(base, 'down', [
        ...endedMeeting,
        join(3_600),
        type(),
        ...stayingChurn(60),
      ]),
  },
  {
    name: 'an end save conflicts after outage retries',
    enters: [
      'end save conflicted after retries',
      'editor types after a conflict',
    ],
    build: (base) =>
      from(base, 'down', [
        ...endedMeeting,
        wait(30_000),
        { kind: 'mode', mode: 'conflict' },
        wait(120_000),
        wait(30_000),
        join(3_600),
        type(),
        wait(900_000),
      ]),
  },
  {
    name: 'editors rejoin after a conflict without new content',
    enters: ['editor back after a conflict without new content'],
    build: (base) =>
      from(
        {
          ...base,
          actions: base.actions.filter((next) => next.kind !== 'type'),
        },
        'conflict',
        [
          ...endedMeeting,
          ...Array.from({ length: 10 }, () => [
            join(),
            wait(1_500),
            leave(),
            wait(500),
          ]).flat(),
          join(3_600),
          wait(600_000),
        ]
      ),
  },
  {
    name: 'an editor stays through a conflict, then leaves',
    enters: [
      'editor stays through a conflict',
      'end save after a conflict while editing',
    ],
    build: (base) =>
      from(base, 'conflict', [
        join(3_600),
        type(),
        wait(150_000),
        leave(),
        wait(5_000),
      ]),
  },
  {
    name: 'an editor stays through a stale answer',
    enters: ['stale answer', 'editor stays through a conflict'],
    build: (base) => from(base, 'stale', [join(3_600), type(), wait(600_000)]),
  },
  {
    name: 'an outage outlasts the end-save budget',
    enters: ['end save budget spent', 'editor back after a failed end save'],
    build: (base) =>
      from(base, 'down', [
        ...endedMeeting,
        ...Array.from({ length: 4 }, () => wait(900_000)),
        ...churn(10),
      ]),
  },
  {
    name: 'a meeting ends when the last ticket lapses',
    enters: ['meeting ended by a ticket lapse'],
    build: (base) => from(base, 'down', [join(60), type(), wait(61_000)]),
  },
  {
    name: 'the room is evicted right after an editor returns',
    enters: ['room evicted after an editor returned'],
    build: (base) =>
      from(base, 'down', [
        ...endedMeeting,
        wait(30_000),
        join(3_600),
        { kind: 'restart' },
        wait(120_000),
      ]),
  },
  {
    name: 'a plain channel room',
    enters: ['plain channel room'],
    build: (base) =>
      from(
        base,
        'down',
        [join(60), type(), wait(30_000), join(300), leave(0), wait(120_000)],
        'channel'
      ),
  },
];
