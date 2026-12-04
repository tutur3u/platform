import type {
  MeetRealtimePresence,
  ProgrammingAccess,
  ProgrammingCapabilities,
} from '@tuturuuu/realtime/meet';
import {
  DEFAULT_PROGRAMMING_ACCESS,
  programmingCapabilities,
} from '@tuturuuu/realtime/meet';

export type CoprogrammingPerson = {
  key: string;
  userId: string;
  name: string;
  host: boolean;
  admin: boolean;
  edit: boolean;
  run: boolean;
  requested: boolean;
  self: boolean;
};

type Presence = Pick<
  MeetRealtimePresence,
  'userId' | 'displayName' | 'role' | 'roomAdmin' | 'accountId'
> & { guest?: boolean };

function isAdmin(person: Presence) {
  return person.role === 'host' || !!person.roomAdmin;
}

/**
 * Everyone in the call with what Co-programming lets them do, admins first,
 * then editors, raised hands and viewers. Mirrors the room's own rule; the
 * room and the Meet API stay authoritative.
 */
export function coprogrammingRoster(
  participants: Record<string, Presence>,
  access: ProgrammingAccess | undefined,
  selfUserId: string | null
): CoprogrammingPerson[] {
  const policy = access ?? DEFAULT_PROGRAMMING_ACCESS;
  const seen = new Set<string>();
  const people: CoprogrammingPerson[] = [];
  for (const person of Object.values(participants)) {
    const key = person.accountId ?? person.userId;
    if (seen.has(key)) continue;
    seen.add(key);
    const admin = isAdmin(person);
    const caps = programmingCapabilities(policy, { key, admin });
    people.push({
      key,
      userId: person.userId,
      name: person.displayName,
      host: person.role === 'host',
      admin,
      edit: caps.edit,
      run: caps.run,
      requested: caps.requested,
      self: person.userId === selfUserId,
    });
  }
  const rank = (person: CoprogrammingPerson) =>
    person.host
      ? 0
      : person.admin
        ? 1
        : person.edit
          ? 2
          : person.requested
            ? 3
            : 4;
  return people.sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)
  );
}

export type CoprogrammingRole = 'admin' | 'editor' | 'viewer';

export function coprogrammingRole(
  capabilities: Pick<ProgrammingCapabilities, 'admin' | 'edit'>
): CoprogrammingRole {
  if (capabilities.admin) return 'admin';
  return capabilities.edit ? 'editor' : 'viewer';
}

/** Changes whenever this person's own permissions change. */
export function coprogrammingAccessKey(
  capabilities: Pick<ProgrammingCapabilities, 'edit' | 'run' | 'cursors'>
) {
  return `${capabilities.edit ? 'e' : '-'}${capabilities.run ? 'r' : '-'}${capabilities.cursors ? 'c' : '-'}`;
}

/** Raised hands an admin has not answered yet, oldest first. */
export function pendingEditRequests(access: ProgrammingAccess | undefined) {
  return [...(access?.requests ?? [])].sort((a, b) => a.at - b.at);
}

export const CODE_FONT_SIZES = [12, 13, 14, 16, 18, 20] as const;
