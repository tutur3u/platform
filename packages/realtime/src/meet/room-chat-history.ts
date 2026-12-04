import type { MeetRealtimeServerMessage } from './messages';
import type { MeetRoomSnapshot } from './room';
import { isMeetRoomAdmin } from './room-admins';

export type RoomChatEntry = Extract<
  MeetRealtimeServerMessage,
  { type: 'chat.message' }
>;

/** Most first-join times one room keeps; later people fall back to presence. */
export const MEET_CHAT_JOIN_LIMIT = 4096;
/** Most chat clears one room keeps in its audit trail. */
export const MEET_CHAT_CLEAR_AUDIT_LIMIT = 100;

/**
 * Room chat visibility and clear state. `firstJoinedAt` is keyed by the stable
 * identity (account, else guest or device id) so a rejoin keeps the cutoff.
 * `clearedAt` fences every replay and read after a room admin clears the chat;
 * `clears` is the audit trail and `clearedMessages` the running count of
 * erased messages, so the meeting's message totals survive a clear.
 */
export type RoomChatHistory = {
  firstJoinedAt?: Record<string, number>;
  clearedAt?: number;
  clearedMessages?: number;
  /** Who cleared and when; an attendance erasure sets the name and account to null. */
  clears?: {
    at: number;
    byAccountId: string | null;
    byName: string | null;
    messages: number;
  }[];
};

export type ChatViewer = {
  userId: string;
  accountId?: string;
  role: string;
  scopes?: readonly string[];
  guest?: boolean;
  participantKind?: string;
  roomAdmin?: boolean;
};

export const identityOf = (viewer: Pick<ChatViewer, 'userId' | 'accountId'>) =>
  viewer.accountId ?? viewer.userId;

/** On unless a host turned it off; a room without the setting hides. */
export function hidesEarlierChat(
  settings: { hideEarlierChat?: boolean } | undefined
) {
  return settings?.hideEarlierChat !== false;
}

/** The earliest attendance this identity has, for rooms older than the stamp. */
function attendedSince(state: MeetRoomSnapshot, key: string) {
  let earliest: number | undefined;
  for (const interval of state.attendance ?? []) {
    if (
      interval.userId !== key &&
      interval.guestId !== key &&
      interval.deviceUserId !== key
    )
      continue;
    const at = Date.parse(interval.joinedAt);
    if (Number.isFinite(at) && (earliest === undefined || at < earliest))
      earliest = at;
  }
  return earliest;
}

/** Records the first time this identity entered the room; rejoins keep it. */
export function stampChatFirstJoin(
  state: MeetRoomSnapshot,
  viewer: Pick<ChatViewer, 'userId' | 'accountId'>,
  now: number
): RoomChatHistory | undefined {
  const key = identityOf(viewer);
  const joined = state.chatHistory?.firstJoinedAt ?? {};
  if (joined[key] !== undefined) return state.chatHistory;
  if (Object.keys(joined).length >= MEET_CHAT_JOIN_LIMIT)
    return state.chatHistory;
  const earlier = attendedSince(state, key);
  return {
    ...state.chatHistory,
    firstJoinedAt: {
      ...joined,
      [key]: earlier === undefined ? now : Math.min(earlier, now),
    },
  };
}

/** When this viewer first joined, or Infinity when the room never saw them. */
function joinedSince(state: MeetRoomSnapshot, viewer: ChatViewer) {
  const key = identityOf(viewer);
  const stamped = state.chatHistory?.firstJoinedAt?.[key];
  if (stamped !== undefined) return stamped;
  const attended = attendedSince(state, key);
  if (attended !== undefined) return attended;
  const present = state.presence[viewer.userId]?.joinedAt;
  const at = present ? Date.parse(present) : Number.NaN;
  return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
}

/**
 * The room chat one viewer may receive: nothing before the last clear, and,
 * while the room hides earlier chat, nothing sent before the viewer first
 * joined. Room admins (the host included) see everything after the last clear.
 */
export function roomChatVisibleTo(
  state: MeetRoomSnapshot,
  viewer: ChatViewer
): RoomChatEntry[] {
  const cleared = state.chatHistory?.clearedAt;
  const chat = (state.chat ?? []).filter(
    (entry) => cleared === undefined || Date.parse(entry.createdAt) >= cleared
  );
  if (!hidesEarlierChat(state.settings) || isMeetRoomAdmin(viewer)) return chat;
  const since = joinedSince(state, viewer);
  return chat.filter((entry) => Date.parse(entry.createdAt) >= since);
}

/** A person's message, not a system line, notice or Mira answer. */
export function isRoomChatUserMessage(entry: RoomChatEntry) {
  return !entry.system && !entry.notice && !entry.assistant;
}

/** People's messages the meeting has carried, counting the ones a clear erased. */
export function roomChatMessageCount(state: MeetRoomSnapshot) {
  const live = (state.chat ?? []).filter(isRoomChatUserMessage).length;
  return live + (state.chatHistory?.clearedMessages ?? 0);
}

/** Whether a room Mira request was reserved before the latest chat clear. */
export function reservedBeforeChatClear(
  state: MeetRoomSnapshot,
  request: { startedAt?: number }
) {
  const cleared = state.chatHistory?.clearedAt;
  return cleared !== undefined && (request.startedAt ?? 0) <= cleared;
}

/**
 * An attendance erasure also removes the subject's first-join time and the
 * name and account on the chat clears they made; the counts stay.
 */
export function eraseChatHistorySubject<State extends MeetRoomSnapshot>(
  state: State,
  target: { all?: boolean; userId?: string; guestId?: string }
): State {
  const history = state.chatHistory;
  if (!history) return state;
  const id = target.userId ?? target.guestId;
  if (!target.all && !id) return state;
  const erases = (key: string | null) => !!target.all || key === id;
  const firstJoinedAt = Object.fromEntries(
    Object.entries(history.firstJoinedAt ?? {}).filter(([key]) => !erases(key))
  );
  const clears = history.clears?.map((clear) =>
    clear.byAccountId !== null && erases(clear.byAccountId)
      ? { ...clear, byAccountId: null, byName: null }
      : clear
  );
  const changed =
    Object.keys(firstJoinedAt).length !==
      Object.keys(history.firstJoinedAt ?? {}).length ||
    clears?.some((clear, index) => clear !== history.clears?.[index]);
  if (!changed) return state;
  return {
    ...state,
    chatHistory: {
      ...history,
      ...(history.firstJoinedAt ? { firstJoinedAt } : {}),
      ...(clears ? { clears } : {}),
    },
  };
}
