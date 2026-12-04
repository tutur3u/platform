import {
  isPollArchived,
  type ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';

/** The poll list's tabs; Active, the default, leaves archived polls out. */
export const POLL_LIST_TABS = ['active', 'all', 'archived'] as const;
export type PollListTab = (typeof POLL_LIST_TABS)[number];

export const isPollListTab = (value: string): value is PollListTab =>
  (POLL_LIST_TABS as readonly string[]).includes(value);

export function filterPollList(
  polls: readonly ProjectedPoll[],
  tab: PollListTab
): ProjectedPoll[] {
  if (tab === 'all') return [...polls];
  const archived = tab === 'archived';
  return polls.filter((poll) => isPollArchived(poll) === archived);
}

export function pollListCounts(
  polls: readonly ProjectedPoll[]
): Record<PollListTab, number> {
  const archived = polls.filter(isPollArchived).length;
  return {
    active: polls.length - archived,
    all: polls.length,
    archived,
  };
}

/** Closed polls a host can archive in one step. */
export const endedUnarchived = (polls: readonly ProjectedPoll[]) =>
  polls.filter((poll) => poll.status === 'closed' && !isPollArchived(poll))
    .length;
