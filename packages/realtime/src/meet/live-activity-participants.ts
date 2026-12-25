import type { Activities } from './live-activity-views';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';

/**
 * One person is one participant in the room's activities, however many tabs
 * or devices they use and after they reopen the link. Everything a person
 * does is stored under the room id of one of their devices, because that id
 * is what the room shows; the account it belongs to stays in the room.
 */
type Room = Pick<MeetRoomSnapshot, 'presence' | 'waiting'>;

/** Each account's devices in the room, in join order. */
function accountDevices({ presence, waiting }: Room) {
  const devices = new Map<string, string[]>();
  for (const { accountId, guest, userId } of Object.values(presence)) {
    if (!accountId || guest || waiting[userId]) continue;
    const held = devices.get(accountId);
    if (held) held.push(userId);
    else devices.set(accountId, [userId]);
  }
  return devices;
}

/** Everyone with an answer, a mark, a score or a role. */
function participantIds({
  assessment,
  flashcards,
  game,
  icebreaker,
  parley,
}: Activities) {
  return new Set([
    ...assessment.responses.map(({ participantId }) => participantId),
    ...Object.keys(flashcards.progress),
    ...Object.keys(game.scores),
    ...(game.phase === 'idle' ? [] : Object.keys(game.answers)),
    ...icebreaker.responses.map(({ participantId }) => participantId),
    ...(parley?.claims ?? []).map(({ participantId }) => participantId),
  ]);
}

/** What `from` did, now under `to`; it wins where `to` did the same. */
function renameParticipant(
  activities: Activities,
  from: string,
  to: string
): Activities {
  const entries = <T extends { participantId: string }>(
    list: T[],
    slot: (entry: T) => string = () => ''
  ) => {
    const moved = new Set(
      list.filter(({ participantId }) => participantId === from).map(slot)
    );
    return list
      .filter((entry) => entry.participantId !== to || !moved.has(slot(entry)))
      .map((entry) =>
        entry.participantId === from ? { ...entry, participantId: to } : entry
      );
  };
  const record = <T>(values: Record<string, T>) => {
    const { [from]: value, ...rest } = values;
    return value === undefined ? values : { ...rest, [to]: value };
  };
  const { assessment, flashcards, game, icebreaker, parley } = activities;
  const scores = record(game.scores);
  return {
    ...activities,
    assessment: {
      ...assessment,
      responses: entries(assessment.responses, ({ itemId }) => itemId),
    },
    flashcards: { ...flashcards, progress: record(flashcards.progress) },
    game:
      game.phase === 'idle'
        ? { ...game, scores }
        : { ...game, scores, answers: record(game.answers) },
    icebreaker: { ...icebreaker, responses: entries(icebreaker.responses) },
    ...(parley
      ? { parley: { ...parley, claims: entries(parley.claims) } }
      : {}),
  };
}

/** The response references an analysis or its report holds, renamed too. */
function renameReferences<
  T extends { responseKeys?: (number | string)[]; responseSlots?: string[] },
>(run: T | undefined, from: string, to: string): T | undefined {
  if (!run) return run;
  const rename = <K extends number | string>(key: K) =>
    typeof key === 'string' ? (key.replaceAll(from, to) as K) : key;
  return {
    ...run,
    ...(run.responseKeys ? { responseKeys: run.responseKeys.map(rename) } : {}),
    ...(run.responseSlots
      ? { responseSlots: run.responseSlots.map(rename) }
      : {}),
  };
}

/**
 * Moves everyone whose device left to another of their devices in the room,
 * so the room can still name them. `renamed` maps each old id to its new one.
 */
export function followParticipantDevices(state: MeetRoomSnapshot): {
  state: MeetRoomSnapshot;
  renamed: ReadonlyMap<string, string>;
} {
  const renamed = new Map<string, string>();
  const gone = Object.entries(state.liveActivities?.accounts ?? {}).filter(
    ([, participantId]) => !state.presence[participantId]
  );
  if (!state.liveActivities || !gone.length) return { state, renamed };
  const devices = accountDevices(state);
  let activities = state.liveActivities;
  let { assessmentAnalysis, assessmentAnalysisRelease } = state;
  for (const [accountId, from] of gone) {
    const to = devices.get(accountId)?.[0];
    if (!to) continue;
    renamed.set(from, to);
    activities = {
      ...renameParticipant(activities, from, to),
      accounts: { ...activities.accounts, [accountId]: to },
    };
    assessmentAnalysis = renameReferences(assessmentAnalysis, from, to);
    assessmentAnalysisRelease = renameReferences(
      assessmentAnalysisRelease,
      from,
      to
    );
  }
  if (!renamed.size) return { state, renamed };
  return {
    state: {
      ...state,
      liveActivities: activities,
      ...(assessmentAnalysis ? { assessmentAnalysis } : {}),
      ...(assessmentAnalysisRelease ? { assessmentAnalysisRelease } : {}),
    },
    renamed,
  };
}

/** The id this person's answers are stored under. */
export function activityParticipant(
  state: Room,
  activities: Activities,
  { accountId, guest, userId }: MeetRealtimeTokenPayload
): string {
  if (!accountId || guest) return userId;
  const linked = activities.accounts?.[accountId];
  if (linked) return linked;
  // Answers stored before rooms linked devices name only the device.
  const known = participantIds(activities);
  if (known.has(userId)) return userId;
  const devices = accountDevices(state).get(accountId) ?? [];
  return devices.find((device) => known.has(device)) ?? userId;
}

/** Remembers whose answers these are, for that person's next device. */
export function linkActivityParticipant(
  activities: Activities,
  { accountId, guest }: MeetRealtimeTokenPayload,
  participantId: string
): Activities {
  if (!accountId || guest) return activities;
  if (activities.accounts?.[accountId] === participantId) return activities;
  // People whose answers are all gone need no link.
  const known = participantIds(activities);
  return {
    ...activities,
    accounts: {
      ...Object.fromEntries(
        Object.entries(activities.accounts ?? {}).filter(([, id]) =>
          known.has(id)
        )
      ),
      [accountId]: participantId,
    },
  };
}

/** Every device in the room of the person stored under this id. */
export function participantDevices(
  state: Room,
  { accounts }: Activities,
  participantId: string
): string[] {
  const accountId = Object.entries(accounts ?? {}).find(
    ([, id]) => id === participantId
  )?.[0];
  return accountId
    ? (accountDevices(state).get(accountId) ?? [])
    : [participantId];
}
