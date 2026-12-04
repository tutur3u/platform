import {
  isPollArchived,
  type ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';

/**
 * The poll list's views. Active, the default, holds the polls still in play:
 * not ended and not archived. All adds ended and archived polls.
 */
export const POLL_LIST_TABS = ['active', 'all', 'archived'] as const;
export type PollListTab = (typeof POLL_LIST_TABS)[number];

export const isPollListTab = (value: string): value is PollListTab =>
  (POLL_LIST_TABS as readonly string[]).includes(value);

/** A poll not ended and not archived. */
export const isPollInPlay = (poll: ProjectedPoll) =>
  poll.status !== 'closed' && !isPollArchived(poll);

export function filterPollList(
  polls: readonly ProjectedPoll[],
  tab: PollListTab
): ProjectedPoll[] {
  if (tab === 'all') return [...polls];
  return polls.filter(tab === 'active' ? isPollInPlay : isPollArchived);
}

export function pollListCounts(
  polls: readonly ProjectedPoll[]
): Record<PollListTab, number> {
  return {
    active: polls.filter(isPollInPlay).length,
    all: polls.length,
    archived: polls.filter(isPollArchived).length,
  };
}

/** Closed polls a host can archive in one step. */
export const endedUnarchived = (polls: readonly ProjectedPoll[]) =>
  polls.filter((poll) => poll.status === 'closed' && !isPollArchived(poll))
    .length;
