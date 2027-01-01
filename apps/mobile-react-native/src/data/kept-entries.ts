import type { MessageKey } from '../l10n';
import type { HabitEntryValue } from '../logic/habits';
import { isRecord, type JsonRecord } from '../logic/shared/json';
import { parseDateKey, parseTimestamp } from '../logic/shared/zonedTime';
import { parseBody } from './calendar-api';
import type { HabitEntryContent } from './habits-api';
import type { PhoneEntry } from './kept-adds';

/** Why an entry is not sent by itself any more. The person decides. */
export type StoppedEntry =
  /** The day has another entry by now. */
  | 'changed'
  /** The habit was archived or deleted. */
  | 'gone'
  | 'refused';

/** A new habit entry that the server has not confirmed. */
export interface WaitingEntry {
  /** The server applies it once, however often it is sent. */
  readonly key: string;
  readonly habitId: string;
  readonly content: HabitEntryContent;
  /** When the person logged it, which is not when it is sent. */
  readonly loggedAt: string;
  /** Null while it is sent by itself. */
  readonly stopped: StoppedEntry | null;
}

/** What is kept for one person in one workspace, oldest first. */
export interface KeptEntryList {
  readonly userId: string;
  read(): Promise<readonly WaitingEntry[]>;
  /** Fails when the phone could not keep it. */
  add(entry: Omit<WaitingEntry, 'stopped'>): Promise<void>;
  /** With null it is sent again. Does nothing for an entry not kept any more. */
  stop(key: string, reason: StoppedEntry | null): Promise<void>;
  remove(key: string): Promise<void>;
  /** The timer that runs, also while the app is closed. */
  timer(): Promise<KeptTimer | null>;
  /** Replaces the one that ran. Null ends it without logging anything. */
  setTimer(timer: KeptTimer | null): Promise<void>;
  /** Ends the timer and keeps what it measured, both or neither. */
  finishTimer(entries: readonly Omit<WaitingEntry, 'stopped'>[]): Promise<void>;
}

/** Time that is being measured for a habit. */
export interface KeptTimer {
  readonly habitId: string;
  readonly startedAt: string;
}

const VERSION = 1;
/** One encrypted entry holds them all, so their number has an end. */
const MOST = 200;

interface Kept {
  readonly entries: readonly JsonRecord[];
  readonly timers: readonly JsonRecord[];
}
const NOTHING: Kept = { entries: [], timers: [] };

/**
 * Keeps new habit entries until the server confirms them, also while the app is
 * closed. The phone has a single encrypted entry for them, which belongs to one
 * account. It is deleted when another one signs in, and at sign-out. Its steps
 * run one after the other.
 */
export class KeptEntries {
  private last: Promise<unknown> = Promise.resolve();
  /** Undefined until an account is known, null after a sign-out. */
  private owner: string | null | undefined;

  constructor(private readonly entry: PhoneEntry) {}

  for(userId: string, workspaceId: string): KeptEntryList {
    const own = (row: JsonRecord) => row.workspaceId === workspaceId;
    const change = (next: (kept: Kept) => Partial<Kept>) =>
      this.next(async () => {
        this.check(userId);
        const kept = await this.load(userId);
        await this.save(userId, { ...kept, ...next(kept) });
      });
    const changeRows = (next: (rows: readonly JsonRecord[]) => JsonRecord[]) =>
      change(({ entries }) => ({ entries: next(entries) }));
    const added = (
      rows: readonly JsonRecord[],
      { key, habitId, content, loggedAt }: Omit<WaitingEntry, 'stopped'>
    ): JsonRecord[] => {
      const others = rows.filter((row) => row.key !== key);
      if (others.length >= MOST) throw new Error('Too many entries');
      const { entryDate, values, note, tags } = content;
      return [
        ...others,
        {
          key,
          workspaceId,
          habitId,
          content: { entryDate, values, note, tags },
          loggedAt,
          stopped: null,
        },
      ];
    };
    const otherTimers = ({ timers }: Kept) =>
      timers.filter((timer) => !own(timer));
    return {
      userId,
      read: () =>
        this.next(async () => {
          if (!this.isOwner(userId)) return [];
          return (await this.load(userId)).entries
            .filter(own)
            .flatMap((row) => {
              const entry = entryOf(row);
              return entry ? [entry] : [];
            });
        }),
      add: (entry) => changeRows((rows) => added(rows, entry)),
      stop: (key, stopped) =>
        changeRows((rows) =>
          rows.map((row) => (row.key === key ? { ...row, stopped } : row))
        ),
      remove: (key) =>
        changeRows((rows) => rows.filter((row) => row.key !== key)),
      timer: () =>
        this.next(async () => {
          if (!this.isOwner(userId)) return null;
          const { timers } = await this.load(userId);
          const timer = timers.find(own);
          return timer ? timerOf(timer) : null;
        }),
      setTimer: (timer) =>
        change((kept) => ({
          timers: [
            ...otherTimers(kept),
            ...(timer ? [{ workspaceId, ...timer }] : []),
          ],
        })),
      finishTimer: (entries) =>
        change((kept) => ({
          timers: otherTimers(kept),
          entries: entries.reduce<readonly JsonRecord[]>(added, kept.entries),
        })),
    };
  }

  /** What signing out would delete, in words. */
  readonly unsaved = (userId: string): Promise<readonly MessageKey[]> =>
    this.next(async () => {
      if (!this.isOwner(userId)) return [];
      const { entries, timers } = await this.load(userId);
      return [
        ...(entries.length > 0 ? (['habitsEntriesKept'] as const) : []),
        ...(timers.length > 0 ? (['habitsTimerKept'] as const) : []),
      ];
    });

  /** Deletes everything. Called at sign-out. */
  readonly forget = (): Promise<void> => {
    this.owner = null;
    return this.next(() => this.clear()).catch(() => {});
  };

  /** Deletes what another account left. Called once `userId` is signed in. */
  readonly keepOnlyFor = (userId: string): Promise<void> => {
    this.owner = userId;
    return this.next(async () => {
      if (this.isOwner(userId)) await this.load(userId);
    }).catch(() => {});
  };

  private isOwner(userId: string): boolean {
    return this.owner === undefined || this.owner === userId;
  }

  /** An account that was left must not touch the next one's entries. */
  private check(userId: string): void {
    if (!this.isOwner(userId)) throw new Error('Another account');
  }

  private clear(): Promise<void> {
    // An entry that cannot be deleted can often still be overwritten.
    return this.entry.remove().catch(() => this.entry.set('{}'));
  }

  private next<T>(step: () => Promise<T>): Promise<T> {
    const result = this.last.then(step);
    this.last = result.catch(() => {});
    return result;
  }

  private async load(userId: string): Promise<Kept> {
    const text = await this.entry.get();
    if (text === null) return NOTHING;
    const value = parseBody(text);
    if (
      value?.version !== VERSION ||
      value.userId !== userId ||
      !Array.isArray(value.entries)
    ) {
      await this.clear();
      return NOTHING;
    }
    const timers = Array.isArray(value.timers) ? value.timers : [];
    return {
      entries: value.entries.filter(
        (row): row is JsonRecord => isRecord(row) && entryOf(row) !== null
      ),
      timers: timers.filter(
        (row): row is JsonRecord => isRecord(row) && timerOf(row) !== null
      ),
    };
  }

  private save(userId: string, kept: Kept): Promise<void> {
    return kept.entries.length + kept.timers.length === 0
      ? this.clear()
      : this.entry.set(JSON.stringify({ version: VERSION, userId, ...kept }));
  }
}

const REASONS: readonly unknown[] = ['changed', 'gone', 'refused'];

/** Null for what this app did not write. */
function timerOf({
  workspaceId,
  habitId,
  startedAt,
}: JsonRecord): KeptTimer | null {
  return typeof workspaceId === 'string' &&
    typeof habitId === 'string' &&
    typeof startedAt === 'string' &&
    parseTimestamp(startedAt)
    ? { habitId, startedAt }
    : null;
}

/** Null for what this app did not write. */
function entryOf({
  key,
  workspaceId,
  habitId,
  content,
  loggedAt,
  stopped,
}: JsonRecord): WaitingEntry | null {
  if (
    typeof key !== 'string' ||
    !key ||
    typeof workspaceId !== 'string' ||
    typeof habitId !== 'string' ||
    !isRecord(content) ||
    typeof loggedAt !== 'string' ||
    !parseTimestamp(loggedAt)
  ) {
    return null;
  }
  const { entryDate, values, note, tags } = content;
  if (
    typeof entryDate !== 'string' ||
    !parseDateKey(entryDate) ||
    !isRecord(values) ||
    (note !== null && typeof note !== 'string') ||
    !Array.isArray(tags) ||
    !tags.every((tag): tag is string => typeof tag === 'string')
  ) {
    return null;
  }
  return {
    key,
    habitId,
    content: {
      entryDate,
      values: values as Record<string, HabitEntryValue>,
      note,
      tags,
    },
    loggedAt,
    stopped: REASONS.includes(stopped) ? (stopped as StoppedEntry) : null,
  };
}
