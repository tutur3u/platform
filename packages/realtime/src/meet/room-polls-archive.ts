import type { MeetRealtimeServerMessage } from './messages';
import type { RoomPoll } from './room-polls';

type ArchiveFields = Pick<
  RoomPoll,
  'status' | 'resultsVisible' | 'resultsWithheld'
>;
type PollChange = Extract<MeetRealtimeServerMessage, { type: 'polls.changed' }>;

export const isPollArchived = (poll: Pick<RoomPoll, 'archivedAt'>) =>
  typeof poll.archivedAt === 'number';

/**
 * Whether a closed poll shows participants its results, model answer and
 * quiz key. Closing shares them, except when archiving closed a poll whose
 * results were hidden: archiving never shares more than the room saw.
 */
export const pollRevealed = (poll: ArchiveFields) =>
  poll.status === 'closed' && poll.resultsWithheld !== true;

/** Whether participants get the poll's results. */
export const pollResultsShared = (poll: ArchiveFields) =>
  pollRevealed(poll) || poll.resultsVisible;

/**
 * Archives a poll: a running poll closes first, so it takes no more
 * responses. Responses and results are kept, and unarchiving restores it as
 * a closed poll. A draft never reached participants, so its archive is not
 * announced.
 */
export function archivePoll(
  poll: RoomPoll,
  actorId: string,
  now: number
): { poll: RoomPoll; message?: PollChange } {
  if (isPollArchived(poll)) return { poll };
  const live = poll.status === 'active';
  const next: RoomPoll = {
    ...poll,
    status: live ? 'closed' : poll.status,
    archivedAt: now,
    archivedBy: actorId,
    ...(live && !poll.resultsVisible ? { resultsWithheld: true } : {}),
  };
  if (poll.status === 'draft') return { poll: next };
  return {
    poll: next,
    message: {
      type: 'polls.changed',
      pollId: poll.id,
      archived: true,
      ...(live ? { status: 'closed' as const } : {}),
    },
  };
}

export function unarchivePoll(poll: RoomPoll): {
  poll: RoomPoll;
  message?: PollChange;
} {
  if (!isPollArchived(poll)) return { poll };
  const { archivedAt: _at, archivedBy: _by, ...rest } = poll;
  if (poll.status === 'draft') return { poll: rest };
  return {
    poll: rest,
    message: { type: 'polls.changed', pollId: poll.id, archived: false },
  };
}

/** Archives every closed poll that is not archived yet. */
export function archiveEndedPolls(
  polls: readonly RoomPoll[],
  actorId: string,
  now: number
): { polls: RoomPoll[]; messages: PollChange[]; archived: number } {
  const messages: PollChange[] = [];
  let archived = 0;
  const next = polls.map((poll) => {
    if (poll.status !== 'closed' || isPollArchived(poll)) return poll;
    const result = archivePoll(poll, actorId, now);
    archived += 1;
    if (result.message) messages.push(result.message);
    return result.poll;
  });
  return { polls: next, messages, archived };
}
