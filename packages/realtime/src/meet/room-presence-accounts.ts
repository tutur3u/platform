import type { RoomServiceState } from './room-service';

const accountOf = (person: { accountId?: string; userId: string }) =>
  person.accountId ?? person.userId;

export function admittedMeetAccounts(
  state: RoomServiceState,
  connectedUsers?: ReadonlySet<string>
) {
  return [
    ...new Set(
      Object.values(state.presence)
        .filter((person) => connectedUsers?.has(person.userId) ?? true)
        .map(accountOf)
    ),
  ];
}
