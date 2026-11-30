import type { RoomServiceState } from './room-service';

const accountOf = (person: { accountId?: string; userId: string }) =>
  person.accountId ?? person.userId;

export function admittedMeetAccounts(
  state: RoomServiceState,
  connectedUsers?: ReadonlySet<string>
) {
  if (state.ended) return [];
  return [
    ...new Set(
      Object.values(state.presence)
        .filter(
          (person) =>
            !state.waiting[person.userId] &&
            (connectedUsers?.has(person.userId) ?? true)
        )
        .map(accountOf)
    ),
  ];
}
