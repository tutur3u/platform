import type { MessageKey } from '../l10n';
import type { HabitEntryValue } from '../logic/habits';
import { isRecord, type JsonRecord } from '../logic/shared/json';
import { parseDateKey, parseTimestamp } from '../logic/shared/zonedTime';
import { parseBody } from './calendar-api';
import { type HabitEntryContent, sameContent } from './habits-api';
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
  /**
   * Stays the same when the entry gets another key, so that what the person
   * decides about it reaches it. It is the first key.
   */
  readonly id: string;
  /** The server applies it once, however often it is sent. */
  readonly key: string;
  readonly habitId: string;
  /** What the person wants the server to have. */
  readonly content: HabitEntryContent;
  /** When the person logged it, which is not when it is sent. */
  readonly loggedAt: string;
  /** Null while it is sent by itself. */
  readonly stopped: StoppedEntry | null;
  /**
   * Noted before the phone looks for another entry on the day, until it knows
   * that there is none. Once the app ended in between, nobody knows what it
   * found, so the entry may be settled but not logged without asking.
   */
  readonly checking: boolean;
  /**
   * What the server may have of it, oldest first. The first one belongs to
   * `key`. Empty as long as nothing left the phone.
   */
  readonly sent: readonly HabitEntryContent[];
  /** Taken back, while the server may still have it. It counts nowhere. */
  readonly undone: boolean;
}

export type NewWaitingEntry = Pick<
  WaitingEntry,
  'key' | 'habitId' | 'content' | 'loggedAt'
>;

/**
 * What came of deleting one: it is deleted, or will be once the server has
 * answered. `sent` asks for the agreement to that, and nothing happened. With
 * `missing` nothing happened either, and the server may have it.
 */
export type DroppedEntry = 'deleted' | 'sent' | 'missing';

/**
 * Whether an entry may leave the phone: it was noted, the person changed it
 * after it was read, or it was deleted or taken back.
 */
export type NotedEntry = 'noted' | 'changed' | 'missing';

/**
 * What is kept for one person in one workspace, oldest first. What the person
 * does names an entry by its `id`, and what is sent by its `key`.
 */
export interface KeptEntryList {
  readonly userId: string;
  read(): Promise<readonly WaitingEntry[]>;
  /** Fails when the phone could not keep it. */
  add(entry: NewWaitingEntry, checking?: boolean): Promise<void>;
  /** Notes `checking`. False as for `change`. */
  check(key: string, checking: boolean): Promise<boolean>;
  /**
   * Notes that `content` is about to leave the phone, which it must not unless
   * the answer is `noted`.
   */
  sending(key: string, content: HabitEntryContent): Promise<NotedEntry>;
  /** Removes it, unless it was changed or taken back after `content` was sent. */
  confirmed(key: string, content: HabitEntryContent): Promise<void>;
  /** Replaces the content in one step. False when it is not kept any more. */
  change(id: string, content: HabitEntryContent): Promise<boolean>;
  /**
   * Keeps `entry` for the person to decide about, in one step and not to be sent
   * by itself. `sent` is what the server may have of it.
   */
  hold(
    entry: NewWaitingEntry,
    sent: readonly HabitEntryContent[]
  ): Promise<void>;
  /**
   * Puts `entry` in the place of `key` in one step. What waits for a decision
   * goes on waiting for it, and `checking` and `id` stay. What the person changed
   * after `known` was read stays as well. The answer is the content that is kept
   * now, or null when the entry was deleted or taken back.
   */
  renew(
    key: string,
    entry: NewWaitingEntry,
    known: HabitEntryContent
  ): Promise<HabitEntryContent | null>;
  /**
   * Removes what never left the phone. Anything else stays as `undone` until
   * the server no longer has it. False when it is not kept any more.
   */
  takeBack(id: string): Promise<boolean>;
  /**
   * Deletes it when it never left the phone. What was sent is taken back as by
   * `takeBack`, but only with `alsoSent`. What is being taken back already stays
   * until the server has answered.
   */
  drop(id: string, alsoSent: boolean): Promise<DroppedEntry>;
  /**
   * With null it is sent again. An answer to sending it says nothing about
   * taking it back, so this does nothing once `undone` is not what was sent, or
   * the entry is not kept any more. With `only` it also does nothing once the
   * entry has another content.
   */
  stop(
    entry: Pick<WaitingEntry, 'key' | 'undone'>,
    reason: StoppedEntry | null,
    only?: HabitEntryContent
  ): Promise<void>;
  remove(key: string): Promise<void>;
  /** The timer that runs, also while the app is closed. */
  timer(): Promise<KeptTimer | null>;
  /** Replaces the one that ran. Null ends it without logging anything. */
  setTimer(timer: KeptTimer | null): Promise<void>;
  /** Ends the timer and keeps what it measured, both or neither. */
  finishTimer(entries: readonly NewWaitingEntry[]): Promise<void>;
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
      { key, habitId, content, loggedAt }: NewWaitingEntry
    ): JsonRecord[] => {
      const known = rows.find((row) => row.key === key);
      const others = rows.filter((row) => row !== known);
      if (others.length >= MOST) throw new Error('Too many entries');
      return [
        ...others,
        {
          id: known ? entryOf(known)?.id : key,
          key,
          workspaceId,
          habitId,
          content: plain(content),
          loggedAt,
          stopped: null,
          checking: false,
          sent: known ? (entryOf(known)?.sent ?? []) : [],
          undone: known?.undone === true,
        },
      ];
    };
    /** Changes one that is kept and was not taken back. */
    const changeOne = async (
      name: string,
      next: (entry: WaitingEntry) => Partial<WaitingEntry> | null,
      by: 'id' | 'key' = 'key'
    ): Promise<boolean> => {
      let found = false;
      await changeRows((rows) =>
        rows.flatMap((row) => {
          const entry = entryOf(row);
          if (entry?.[by] !== name || entry.undone) return [row];
          found = true;
          const changed = next(entry);
          return changed ? [{ ...row, ...changed }] : [];
        })
      );
      return found;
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
      add: (entry, checking = false) =>
        changeRows((rows) =>
          added(rows, entry).map((row) =>
            row.key === entry.key ? { ...row, checking } : row
          )
        ),
      check: (key, checking) => changeOne(key, () => ({ checking })),
      hold: (entry, sent) =>
        changeRows((rows) => {
          const known = rows.find((row) => row.key === entry.key);
          // One that was taken back meanwhile stays that way.
          if (known?.undone === true) return [...rows];
          return added(rows, entry).map((row) => {
            if (row.key !== entry.key) return row;
            const before = entryOf(row)?.sent ?? [];
            const more = sent.filter(
              (one) => !before.some((other) => sameContent(other, one))
            );
            return {
              ...row,
              sent: [...before, ...more.map(plain)],
              stopped: 'changed',
            };
          });
        }),
      sending: async (key, content) => {
        let result: NotedEntry = 'missing';
        await changeOne(key, (entry) => {
          result = sameContent(entry.content, content) ? 'noted' : 'changed';
          const isNew =
            result === 'noted' &&
            !entry.sent.some((known) => sameContent(known, content));
          return isNew ? { sent: [...entry.sent, plain(content)] } : {};
        });
        return result;
      },
      confirmed: async (key, content) => {
        await changeOne(key, (entry) =>
          sameContent(entry.content, content) ? null : {}
        );
      },
      change: (id, content) =>
        changeOne(id, () => ({ content: plain(content), stopped: null }), 'id'),
      renew: async (key, entry, known) => {
        let now: HabitEntryContent | null = null;
        await changeRows((rows) => {
          const old = rows.find((row) => row.key === key);
          const before = old && entryOf(old);
          if (!before || before.undone) return [...rows];
          const content = sameContent(before.content, known)
            ? entry.content
            : before.content;
          now = content;
          return added(
            rows.filter((row) => row !== old),
            { ...entry, content }
          ).map((row) =>
            row.key === entry.key
              ? {
                  ...row,
                  id: before.id,
                  stopped: before.stopped,
                  checking: before.checking,
                }
              : row
          );
        });
        return now;
      },
      takeBack: (id) =>
        changeOne(
          id,
          ({ sent }) =>
            sent.length > 0 ? { undone: true, stopped: null } : null,
          'id'
        ),
      drop: async (id, alsoSent) => {
        let result: DroppedEntry = 'missing';
        await changeRows((rows) =>
          rows.flatMap((row) => {
            const entry = entryOf(row);
            if (entry?.id !== id) return [row];
            result = 'deleted';
            // The server has answered, and keeps what somebody changed.
            if (entry.undone) return entry.stopped === 'changed' ? [] : [row];
            if (entry.sent.length === 0) return [];
            if (alsoSent) return [{ ...row, undone: true, stopped: null }];
            result = 'sent';
            return [row];
          })
        );
        return result;
      },
      stop: ({ key, undone }, stopped, only) =>
        changeRows((rows) =>
          rows.map((row) => {
            const entry = entryOf(row);
            const isMeant =
              entry?.key === key &&
              entry.undone === undone &&
              (!only || sameContent(entry.content, only));
            return isMeant ? { ...row, stopped, checking: false } : row;
          })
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

/** Only the parts of an entry that the person chose. */
const plain = ({ entryDate, values, note, tags }: HabitEntryContent) => ({
  entryDate,
  values,
  note,
  tags,
});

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
  id,
  key,
  workspaceId,
  habitId,
  content,
  loggedAt,
  stopped,
  checking,
  sent,
  undone,
}: JsonRecord): WaitingEntry | null {
  const wanted = contentOf(content);
  if (
    typeof key !== 'string' ||
    !key ||
    typeof workspaceId !== 'string' ||
    typeof habitId !== 'string' ||
    !wanted ||
    typeof loggedAt !== 'string' ||
    !parseTimestamp(loggedAt)
  ) {
    return null;
  }
  return {
    id: typeof id === 'string' && id ? id : key,
    key,
    habitId,
    content: wanted,
    loggedAt,
    stopped: REASONS.includes(stopped) ? (stopped as StoppedEntry) : null,
    checking: checking === true,
    // Without a note of it, nobody knows whether it left the phone.
    sent: Array.isArray(sent)
      ? sent.flatMap((one) => contentOf(one) ?? [])
      : [wanted],
    undone: undone === true,
  };
}

function contentOf(content: unknown): HabitEntryContent | null {
  if (!isRecord(content)) return null;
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
    entryDate,
    values: values as Record<string, HabitEntryValue>,
    note,
    tags,
  };
}
