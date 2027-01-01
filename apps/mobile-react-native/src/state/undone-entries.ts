import {
  entryWasRemoved,
  type HabitsService,
  sameContent,
} from '../data/habits-api';
import type { WaitingEntry } from '../data/kept-entries';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import { type HabitClock, type HabitEntry, habitToday } from '../logic/habits';
import { parseTimestamp } from '../logic/shared/zonedTime';

export type UndoneResult =
  /** The server does not have it any more, or never had it. */
  | { readonly outcome: 'saved'; readonly removed: HabitEntry | null }
  /** With `conflict` it may have been changed since, so it stays. */
  | { readonly outcome: RequestFailure };

/**
 * Whether the server's entry is the one this phone logged. A timer that ran past
 * midnight logs one for each day at the same moment.
 */
export const isCopyOf = (
  { occurredAt, entryDate }: HabitEntry,
  { loggedAt, content }: Pick<WaitingEntry, 'loggedAt' | 'content'>
): boolean =>
  entryDate.slice(0, 10) === content.entryDate &&
  isSameMoment(occurredAt, loggedAt);

/**
 * Whether nobody changed it after it was logged, not even to what it says now.
 * The server sets both times to the same one, and a later one at every change.
 */
export const isUntouched = ({ createdAt, updatedAt }: HabitEntry): boolean =>
  createdAt !== '' && createdAt === updatedAt;

/** The server and the phone write the same time in different ways. */
export function isSameMoment(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const time = a ? parseTimestamp(a)?.getTime() : undefined;
  return time !== undefined && time === parseTimestamp(b ?? '')?.getTime();
}

const GONE: UndoneResult = { outcome: 'saved', removed: null };

/**
 * Takes an entry away that was undone on the phone while nobody knew whether
 * the server had it. Only what this phone logged, as it logged it, is deleted.
 */
export async function finishUndo(
  entry: WaitingEntry,
  {
    api,
    workspaceId,
    clock,
    signal,
  }: {
    readonly api: HabitsService;
    readonly workspaceId: string;
    readonly clock: () => HabitClock;
    readonly signal: AbortSignal;
  }
): Promise<UndoneResult> {
  const { key, habitId, content, loggedAt, sent } = entry;
  const occurredAt = new Date(loggedAt);
  const find = async (): Promise<HabitEntry | null> => {
    const today = habitToday(clock());
    const { tracker } = await api
      .detail(workspaceId, habitId, today, signal)
      .catch((error: unknown) => {
        // The server refused the phone's date, which says nothing of the entry.
        throw requestFailureOf(error, signal) === 'refused'
          ? new RequestError('unavailable')
          : error;
      });
    if (tracker.trackingMode === 'daily_summary') {
      // Sending it again could replace what another device logged on that day,
      // and not finding it says nothing while the first request may still come.
      return api.settleEntry(workspaceId, habitId, key, signal);
    }
    try {
      // The answer to its key is the entry, however late the first one arrives.
      const first = { ...(sent[0] ?? content), occurredAt };
      return await api.createEntry(workspaceId, habitId, key, first, signal);
    } catch (error) {
      if (entryWasRemoved(error)) return null;
      throw error;
    }
  };
  try {
    const found = await find();
    if (!found) return GONE;
    if (
      !isUntouched(found) ||
      !isCopyOf(found, entry) ||
      !sent.some((known) => sameContent(known, found))
    ) {
      return { outcome: 'conflict' };
    }
    try {
      await api.deleteEntry(workspaceId, found, signal);
    } catch (error) {
      if (requestFailureOf(error, signal) !== 'gone') throw error;
    }
    return { outcome: 'saved', removed: found };
  } catch (error) {
    return { outcome: requestFailureOf(error, signal) };
  }
}
