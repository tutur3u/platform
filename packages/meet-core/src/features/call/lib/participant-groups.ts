import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';

export type ParticipantGroupKey = 'hosts' | 'speakers' | 'attendees';

export interface ParticipantGroup {
  key: ParticipantGroupKey;
  people: MeetRealtimePresence[];
}

const GROUP_ORDER: readonly ParticipantGroupKey[] = [
  'hosts',
  'speakers',
  'attendees',
];

/** Lowercase without diacritics, so "an" finds "Ân" and "Nguyễn" finds "nguyen". */
export function foldSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function matchesParticipantSearch(name: string, query: string) {
  const needle = foldSearchText(query);
  return !needle || foldSearchText(name).includes(needle);
}

/**
 * The host, co-hosts and room admins manage the room; everyone else groups by
 * stage role. A room-admin grant arrives as the presence flag, so it moves
 * the person into Admins as soon as it lands.
 */
export function participantGroupOf(
  person: Pick<
    MeetRealtimePresence,
    'role' | 'canManageParticipants' | 'roomAdmin'
  >
): ParticipantGroupKey {
  if (
    person.role === 'host' ||
    person.canManageParticipants ||
    person.roomAdmin
  )
    return 'hosts';
  return person.role === 'viewer' ? 'attendees' : 'speakers';
}

/**
 * The roster in display order: groups in a fixed order with empty groups
 * dropped. Within a group, raised hands come first in the order they were
 * raised, then the person viewing, then the host, then everyone else by name.
 */
export function groupParticipants({
  participants,
  query = '',
  raisedHandUserIds = [],
  selfUserId,
}: {
  participants: readonly MeetRealtimePresence[];
  query?: string;
  raisedHandUserIds?: readonly string[];
  selfUserId?: string | null;
}): ParticipantGroup[] {
  const handOrder = new Map(raisedHandUserIds.map((id, index) => [id, index]));
  const buckets = new Map<ParticipantGroupKey, MeetRealtimePresence[]>();
  for (const person of participants) {
    if (!matchesParticipantSearch(person.displayName, query)) continue;
    const key = participantGroupOf(person);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(person);
    else buckets.set(key, [person]);
  }
  const rank = (person: MeetRealtimePresence) => {
    const hand = handOrder.get(person.userId);
    if (hand !== undefined) return hand;
    return person.userId === selfUserId ? handOrder.size : handOrder.size + 1;
  };
  // The host leads their group ahead of co-hosts.
  const lead = (person: MeetRealtimePresence) =>
    person.role === 'host' ? 0 : 1;
  return GROUP_ORDER.flatMap((key) => {
    const people = buckets.get(key);
    if (!people?.length) return [];
    people.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        lead(a) - lead(b) ||
        a.displayName.localeCompare(b.displayName) ||
        a.userId.localeCompare(b.userId)
    );
    return [{ key, people }];
  });
}
