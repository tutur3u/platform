import type { HabitsService } from '../data/habits-api';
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
 * the server had it. It is deleted only while the server can say that the entry
 * is still the version this phone wrote. Equal values and times do not prove that.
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
  const { key, habitId } = entry;
  const settle = async () => {
    const today = habitToday(clock());
    // This says whether the habit itself is gone.
    await api
      .detail(workspaceId, habitId, today, signal)
      .catch((error: unknown) => {
        // The server refused the phone's date, which says nothing of the entry.
        throw requestFailureOf(error, signal) === 'refused'
          ? new RequestError('unavailable')
          : error;
      });
    // Not finding the entry says nothing while the first request may still come.
    return api.settleEntry(workspaceId, habitId, key, signal);
  };
  try {
    const { entry: found, outcome, ownRevision } = await settle();
    // Without a word on it the first request may still come.
    if (!found) return outcome ? GONE : { outcome: 'unavailable' };
    if (ownRevision === null) return { outcome: 'conflict' };
    try {
      await api.deleteEntry(workspaceId, found, signal, ownRevision);
    } catch (error) {
      const failure = requestFailureOf(error, signal);
      // A server that cannot compare the version has deleted nothing.
      if (failure === 'unavailable') return { outcome: 'conflict' };
      if (failure !== 'gone') throw error;
    }
    return { outcome: 'saved', removed: found };
  } catch (error) {
    return { outcome: requestFailureOf(error, signal) };
  }
}
