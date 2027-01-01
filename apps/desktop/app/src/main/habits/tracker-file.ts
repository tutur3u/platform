import {
  lstatSync,
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  initial,
  validPlan,
  validTime,
  type Pomodoro,
} from '../../shared/pomodoro.ts';
import type { DayMinutes, Session } from '../../shared/time-tracker.ts';
import { isThere, writeWhole } from '../this-mac/disk.ts';
import type { Keychain } from '../this-mac/keys.ts';
import type { History } from './time-history.ts';

export type Interval = Pick<Session, 'id' | 'start' | 'end'>;
export type Tracker = History & {
  intervals: Interval[];
  plan: Pomodoro;
  ordinary: { id: string; start: number } | null;
  pending: (Session & { first: number[] }) | null;
  overlap: boolean;
};
export const emptyTracker = (): Tracker => ({
  intervals: [],
  plan: initial(),
  ordinary: null,
  pending: null,
  sessions: [],
  folded: [],
  overlap: false,
});
const limit = 4 * 1024 * 1024;
const uuid = (id: unknown) =>
  typeof id === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
function validDay(d: DayMinutes) {
  return (
    !!d &&
    typeof d.day === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(d.day) &&
    new Date(d.day + 'T12:00:00Z').toISOString().slice(0, 10) === d.day &&
    Number.isSafeInteger(d.minutes) &&
    d.minutes > 0
  );
}
function validSession(s: Session) {
  return (
    !!s &&
    uuid(s.id) &&
    validTime(s.start) &&
    validTime(s.end) &&
    s.end >= s.start &&
    (s.kind === 'timer' || s.kind === 'manual' || s.kind === 'focus') &&
    (s.note === undefined ||
      (typeof s.note === 'string' && s.note.length <= 500)) &&
    Array.isArray(s.days) &&
    s.days.length > 0 &&
    s.days.every(validDay) &&
    new Set(s.days.map((d) => d.day)).size === s.days.length &&
    (s.kind !== 'focus' || s.days.reduce((n, d) => n + d.minutes, 0) <= 120)
  );
}
function validTracker(state: Tracker) {
  return (
    !!state &&
    validPlan(state.plan) &&
    typeof state.overlap === 'boolean' &&
    (!state.plan.run || uuid(state.plan.run.id)) &&
    (state.ordinary === null ||
      (!state.plan.run &&
        !!state.ordinary &&
        uuid(state.ordinary.id) &&
        validTime(state.ordinary.start))) &&
    (state.pending === null ||
      (!state.ordinary &&
        !state.plan.run &&
        validSession(state.pending) &&
        state.pending.kind === 'focus' &&
        state.pending.days.length <= 120 &&
        Array.isArray(state.pending.first) &&
        state.pending.first.length === state.pending.days.length &&
        state.pending.first.every(
          (time, index, list) =>
            validTime(time) &&
            time <= state.pending!.end &&
            (index === 0
              ? time === state.pending!.start
              : time > list[index - 1]!)
        ))) &&
    Array.isArray(state.intervals) &&
    state.intervals.length <= 1003 &&
    state.intervals.every(
      (i) =>
        i &&
        Object.keys(i).length === 3 &&
        typeof i.id === 'string' &&
        uuid(i.id.slice(0, 36)) &&
        /^-\d{4}-\d{2}-\d{2}$/.test(i.id.slice(36)) &&
        validTime(i.start) &&
        validTime(i.end) &&
        i.end >= i.start
    ) &&
    new Set(state.intervals.map((i) => i.id)).size === state.intervals.length &&
    Array.isArray(state.sessions) &&
    state.sessions.length <= 1000 &&
    state.sessions.every(validSession) &&
    new Set(state.sessions.map((s) => s.id)).size === state.sessions.length &&
    Array.isArray(state.folded) &&
    state.folded.every(validDay) &&
    new Set(state.folded.map((d) => d.day)).size === state.folded.length
  );
}
export type Loaded = { state: Tracker; revision: string; unreadable: boolean };
export function trackerFile(
  folder: string,
  owner: string,
  keys: Keychain,
  valid: () => boolean
) {
  const path = join(folder, 'pomodoro-' + owner);
  function fingerprint() {
    const stat = lstatSync(path, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n)
      throw new Error('Not a single file');
    return [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join(
      '-'
    );
  }
  const check = () => {
    if (!valid()) throw new Error('Session changed');
  };
  /** One passing fault of the disk or the key is not taken for a broken file. */
  const load = async (): Promise<Loaded> => {
    const first = await tryLoad();
    return first.unreadable ? tryLoad() : first;
  };
  const tryLoad = async (): Promise<Loaded> => {
    check();
    let observed: string | undefined;
    try {
      if (!isThere(path))
        return { state: emptyTracker(), revision: 'new', unreadable: false };
      observed = fingerprint();
      const file = openSync(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      );
      let bytes: Buffer;
      try {
        const stat = fstatSync(file);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit)
          throw new Error('Invalid history file');
        bytes = readFileSync(file);
      } finally {
        closeSync(file);
      }
      const { result } = await keys.decryptStringAsync(bytes);
      check();
      const value = JSON.parse(result);
      if (
        value.version !== 1 ||
        value.owner !== owner ||
        !uuid(value.revision) ||
        !validTracker(value.state)
      )
        throw new Error('Invalid history');
      return {
        state: value.state,
        revision: value.revision,
        unreadable: false,
      };
    } catch {
      check();
      return {
        state: emptyTracker(),
        revision: 'unreadable-' + (observed ?? 'unsafe'),
        unreadable: true,
      };
    }
  };
  const save = async (
    previous: Loaded,
    state: Tracker,
    replace = false
  ): Promise<Loaded> => {
    check();
    if (previous.unreadable !== replace || !validTracker(state))
      throw new Error('Cannot save');
    const revision = randomUUID();
    const sealed = await keys.encryptStringAsync(
      JSON.stringify({ version: 1, owner, revision, state })
    );
    check();
    if (sealed.length > limit) throw new Error('History full');
    writeWhole(path, sealed, undefined, () => {
      check();
      if (replace && previous.revision !== 'unreadable-' + fingerprint())
        throw new Error('History changed');
    });
    return { state, revision, unreadable: false };
  };
  return { load, save };
}
