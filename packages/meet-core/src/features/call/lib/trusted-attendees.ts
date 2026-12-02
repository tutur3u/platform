import type {
  MeetApprovedParticipant,
  MeetRealtimePresence,
  MeetRealtimeWaitingParticipant,
} from '@tuturuuu/realtime/meet';
import {
  groupParticipants,
  matchesParticipantSearch,
} from './participant-groups';

/**
 * Joins the room's trusted list (people who rejoin without the lobby) with
 * who is in the call. The room keys a trusted entry by account where one
 * exists, so a present person matches by account or by their call id.
 */
export function trustedAttendees(
  approved: readonly MeetApprovedParticipant[],
  participants: readonly MeetRealtimePresence[]
) {
  const byId = new Map(approved.map((entry) => [entry.userId, entry]));
  const present = new Set(
    participants.flatMap((person) =>
      person.accountId ? [person.userId, person.accountId] : [person.userId]
    )
  );
  const entryFor = (person: MeetRealtimePresence) =>
    byId.get(person.userId) ??
    (person.accountId ? byId.get(person.accountId) : undefined);
  return {
    /**
     * The trusted entry for someone in the call. Forget it by this entry's id,
     * which is the account where one exists, not the call id.
     */
    entryFor,
    isTrusted: (person: MeetRealtimePresence) => !!entryFor(person),
    /** Trusted people who are not in the call right now. */
    away: approved.filter((entry) => !present.has(entry.userId)),
  };
}

export type AttendeesFilter = 'all' | 'in_call' | 'trusted';

/** Rooms with this many people (in the call, waiting or trusted) get search. */
export const ATTENDEES_SEARCH_FROM = 5;

/**
 * What the Attendees list shows for one filter and search. Trust is the
 * host's list, so only the host gets trusted marks, the away group and
 * filters; everyone else always sees the whole call. Filters appear once the
 * host trusts anyone and stay while one other than All is chosen, so emptying
 * the list keeps its empty state. The waiting room is a queue to act on, not
 * part of the roster, so it shows under every filter.
 */
export function attendeesView({
  approved,
  participants,
  waiting,
  raisedHandUserIds,
  selfUserId,
  isHost,
  canManage,
  filter: chosen,
  search,
}: {
  approved: readonly MeetApprovedParticipant[];
  participants: readonly MeetRealtimePresence[];
  waiting: readonly MeetRealtimeWaitingParticipant[];
  raisedHandUserIds: readonly string[];
  selfUserId: string | null;
  isHost: boolean;
  canManage: boolean;
  filter: AttendeesFilter;
  search: string;
}) {
  const trust = isHost ? trustedAttendees(approved, participants) : null;
  const filter = trust ? chosen : 'all';
  const showFilters = !!trust && (approved.length > 0 || filter !== 'all');
  const searchable =
    participants.length + waiting.length + (trust?.away.length ?? 0) >=
    ATTENDEES_SEARCH_FROM;
  const query = searchable ? search : '';
  const matches = (name: string) => matchesParticipantSearch(name, query);
  const trustedHere = trust ? participants.filter(trust.isTrusted) : [];
  return {
    trust,
    filter,
    counts:
      trust && showFilters
        ? {
            all: participants.length + trust.away.length,
            in_call: participants.length,
            trusted: trustedHere.length + trust.away.length,
          }
        : undefined,
    searchable,
    query,
    groups: groupParticipants({
      participants: filter === 'trusted' ? trustedHere : participants,
      query,
      raisedHandUserIds,
      selfUserId,
    }),
    waiting: canManage
      ? waiting.filter((entry) => matches(entry.displayName))
      : [],
    /** Mira's row matches the filter and search; it shows while she is here. */
    miraMatches: filter !== 'trusted' && matches('Mira'),
    away:
      trust && filter !== 'in_call'
        ? trust.away.filter((entry) => matches(entry.displayName))
        : [],
  };
}
