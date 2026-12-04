import { z } from 'zod';
import type { MeetRealtimeServerMessage } from './messages';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import { isMeetRoomAdmin } from './room-admins';
import { queueUploadDelete } from './room-attachment-deletes';

type RoomChatEntry = Extract<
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
  clears?: {
    at: number;
    byAccountId: string;
    byName: string;
    messages: number;
  }[];
};

type ChatViewer = {
  userId: string;
  accountId?: string;
  role: string;
  scopes?: readonly string[];
  guest?: boolean;
  participantKind?: string;
  roomAdmin?: boolean;
};

const identityOf = (viewer: Pick<ChatViewer, 'userId' | 'accountId'>) =>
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

const clearCommand = z.object({ action: z.literal('chat.clear') }).strict();

/**
 * Clears the room chat for everyone. Only a room admin may. Message bodies
 * and the files they shared are erased; the room keeps how many messages were
 * cleared, who cleared them and when.
 */
export function applyRoomChatClear<State extends MeetRoomSnapshot>(
  state: State,
  token: MeetRealtimeTokenPayload,
  input: unknown,
  now = Date.now()
): {
  state: State;
  body: unknown;
  status?: number;
  messages?: MeetRealtimeServerMessage[];
} | null {
  if (!clearCommand.safeParse(input).success) return null;
  if (!isMeetRoomAdmin(token))
    return {
      state,
      status: 403,
      body: { error: 'Only room admins can clear the chat' },
    };
  const accountId = identityOf(token);
  const byName =
    state.presence[token.userId]?.displayName ??
    (token.displayName || (token.role === 'host' ? 'Host' : 'Room admin'));
  const cleared = state.chat ?? [];
  let next: State = state;
  for (const id of new Set(
    cleared.flatMap((entry) => entry.attachmentIds ?? [])
  )) {
    const file = next.attachments?.[id];
    if (!file || file.deleting) continue;
    if (file.generation && file.ownerAccountId)
      next = queueUploadDelete(
        next,
        id,
        {
          accountId: file.ownerAccountId,
          bytes: file.size,
          at: now,
          generation: file.generation,
          path: file.path,
          storageWsId: file.storageWsId,
        },
        now
      );
    next = {
      ...next,
      attachments: {
        ...next.attachments,
        [id]: {
          ...(next.attachments?.[id] ?? file),
          discarded: true,
          deleting: true,
        },
      },
    };
  }
  const clearedAt = new Date(now).toISOString();
  const line: RoomChatEntry = {
    type: 'chat.message',
    retained: true,
    id: crypto.randomUUID(),
    userId: token.userId,
    accountId: token.accountId,
    displayName: byName,
    body: `Chat was cleared by ${byName}`,
    createdAt: clearedAt,
    system: { kind: 'chat.cleared', by: byName },
  };
  const history = state.chatHistory ?? {};
  next = {
    ...next,
    chat: [line],
    chatHistory: {
      ...history,
      clearedAt: now,
      clearedMessages: (history.clearedMessages ?? 0) + cleared.length,
      clears: [
        ...(history.clears ?? []),
        { at: now, byAccountId: accountId, byName, messages: cleared.length },
      ].slice(-MEET_CHAT_CLEAR_AUDIT_LIMIT),
    },
  };
  console.info('Meet room chat cleared', {
    roomId: token.roomId,
    byAccountId: accountId,
    messages: cleared.length,
    at: clearedAt,
  });
  return {
    state: next,
    body: { ok: true, cleared: cleared.length },
    messages: [{ type: 'chat.cleared', clearedAt, by: byName }, line],
  };
}

/** Messages the meeting has carried, counting the ones a clear erased. */
export function roomChatMessageCount(state: MeetRoomSnapshot) {
  const live = (state.chat ?? []).filter((entry) => !entry.system).length;
  return live + (state.chatHistory?.clearedMessages ?? 0);
}
