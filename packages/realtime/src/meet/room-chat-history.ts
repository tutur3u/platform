import { liveQaQuestionFiles } from './live-qa-files';
import type { LiveQaState } from './live-qa-schema';
import type { MeetRealtimeServerMessage } from './messages';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import { isMeetRoomAdmin, withMeetRoomAdmin } from './room-admins';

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
  const since = roomChatCutoff(state, viewer);
  return (state.chat ?? []).filter(
    (entry) => Date.parse(entry.createdAt) >= since
  );
}

/** The earliest chat time this viewer may receive. */
function roomChatCutoff(state: MeetRoomSnapshot, viewer: ChatViewer) {
  const cleared = state.chatHistory?.clearedAt ?? Number.NEGATIVE_INFINITY;
  if (!hidesEarlierChat(state.settings) || isMeetRoomAdmin(viewer))
    return cleared;
  return Math.max(cleared, joinedSince(state, viewer));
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

function isLiveQaFile(
  state: MeetRoomSnapshot & { liveQa?: LiveQaState },
  id: string
) {
  return !!state.liveQa?.questions.some((question) =>
    liveQaQuestionFiles(question).includes(id)
  );
}

/** Whether a room file may be read: hidden with the message that shared it. */
export function roomAttachmentVisibleTo(
  state: MeetRoomSnapshot,
  id: string,
  viewer: MeetRealtimeTokenPayload
) {
  const sharedAt = state.attachments?.[id]?.sharedAt;
  if (sharedAt)
    return (
      Date.parse(sharedAt) >=
      roomChatCutoff(state, withMeetRoomAdmin(state, viewer))
    );
  // Files shared before the share time was kept: find the sharing message.
  const reader = withMeetRoomAdmin(state, viewer);
  const sharing = (state.chat ?? []).filter((entry) =>
    entry.attachmentIds?.includes(id)
  );
  if (!sharing.length) {
    // Unshared uploads and Q&A files keep their own rules. A chat file whose
    // message was evicted is unknown, so it stays hidden whenever chat is.
    if (!state.attachments?.[id]?.published || isLiveQaFile(state, id))
      return true;
    return (
      isMeetRoomAdmin(reader) ||
      (!hidesEarlierChat(state.settings) &&
        state.chatHistory?.clearedAt === undefined)
    );
  }
  const visible = new Set(
    roomChatVisibleTo(state, reader).map((entry) => entry.id)
  );
  return sharing.some((entry) => visible.has(entry.id));
}

type ErasureTarget = { all?: boolean; userId?: string; guestId?: string };

/** Every key the subject's chat history can sit under: account, guest, devices. */
function subjectKeys(state: MeetRoomSnapshot, target: ErasureTarget) {
  const keys = new Set<string>();
  if (target.userId) keys.add(target.userId);
  if (target.guestId) keys.add(target.guestId);
  for (const interval of state.attendance ?? [])
    if (
      (target.userId && interval.userId === target.userId) ||
      (target.guestId && interval.guestId === target.guestId)
    )
      keys.add(interval.deviceUserId);
  return keys;
}

/** The clear line keeps no trace of who cleared once that person is erased. */
function anonymousClearLine(entry: RoomChatEntry): RoomChatEntry {
  const { accountId: _accountId, ...rest } = entry;
  return {
    ...rest,
    userId: '',
    displayName: '',
    body: 'Chat was cleared',
    system: { kind: 'chat.cleared', by: '' },
  };
}

/**
 * An attendance erasure also removes the subject's first-join times (under
 * their account, guest and device ids), and the name and ids on the chat
 * clears they made, in the audit trail and on the clear line; counts stay.
 */
export function eraseChatHistorySubject<State extends MeetRoomSnapshot>(
  state: State,
  target: ErasureTarget
): State {
  const keys = subjectKeys(state, target);
  if (!target.all && !keys.size) return state;
  const erases = (key: string | null | undefined) =>
    !!target.all || (!!key && keys.has(key));
  const history = state.chatHistory;
  const joined = history?.firstJoinedAt ?? {};
  const firstJoinedAt = Object.fromEntries(
    Object.entries(joined).filter(([key]) => !erases(key))
  );
  const clears = history?.clears?.map((clear) =>
    clear.byAccountId !== null && erases(clear.byAccountId)
      ? { ...clear, byAccountId: null, byName: null }
      : clear
  );
  const chat = state.chat?.map((entry) =>
    entry.system?.kind === 'chat.cleared' &&
    (entry.userId || entry.system.by) &&
    (erases(entry.accountId) || erases(entry.userId))
      ? anonymousClearLine(entry)
      : entry
  );
  const historyChanged =
    Object.keys(firstJoinedAt).length !== Object.keys(joined).length ||
    clears?.some((clear, index) => clear !== history?.clears?.[index]);
  const chatChanged = chat?.some(
    (entry, index) => entry !== state.chat?.[index]
  );
  if (!historyChanged && !chatChanged) return state;
  return {
    ...state,
    ...(chatChanged ? { chat } : {}),
    ...(history && historyChanged
      ? {
          chatHistory: {
            ...history,
            ...(history.firstJoinedAt ? { firstJoinedAt } : {}),
            ...(clears ? { clears } : {}),
          },
        }
      : {}),
  };
}
