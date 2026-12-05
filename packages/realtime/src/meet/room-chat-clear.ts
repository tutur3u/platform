import { z } from 'zod';
import type { MeetRealtimeServerMessage } from './messages';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import { isMeetRoomAdmin, withMeetRoomAdmin } from './room-admins';
import { queueUploadDelete } from './room-attachment-deletes';
import {
  identityOf,
  isRoomChatUserMessage,
  MEET_CHAT_CLEAR_AUDIT_LIMIT,
  type RoomChatEntry,
} from './room-chat-history';
import type { RoomServiceState } from './room-service';

const clearCommand = z.object({ action: z.literal('chat.clear') }).strict();

type AssistantRequests = NonNullable<RoomServiceState['aiRequests']>;

const uuid =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const chatKey = new RegExp(
  `^Meet/(${uuid})/Chat/${uuid}\\.(${uuid})\\.[a-z0-9]+$`
);

/**
 * The generation in this room's chat storage key, the format cleanup accepts.
 * @internal
 */
export function roomChatKeyGeneration(roomId: string, path: string) {
  const [, meetingId, ...rest] = roomId.split(':');
  const match = chatKey.exec(path);
  if (rest.length || !meetingId || !match) return undefined;
  return match[1]?.toLowerCase() === meetingId.toLowerCase()
    ? match[2]
    : undefined;
}

/**
 * The meeting creator's storage workspace, as the upload route recorded it on
 * the room's reservations; the room has no other source for it.
 */
function roomStorageWorkspace(state: MeetRoomSnapshot) {
  for (const row of Object.values(state.chatFiles?.reservations ?? {}))
    if (row.storageWsId) return row.storageWsId;
  return undefined;
}

/** Files the cleared chat shared, including ones whose message was evicted. */
function clearedFileIds(
  state: MeetRoomSnapshot,
  cleared: readonly RoomChatEntry[],
  now: number
) {
  const ids = new Set(cleared.flatMap((entry) => entry.attachmentIds ?? []));
  for (const [id, file] of Object.entries(state.attachments ?? {}))
    if (!file.discarded && file.sharedAt && Date.parse(file.sharedAt) <= now)
      ids.add(id);
  return ids;
}

/** Erases the files the cleared messages shared, keeping no name or path. */
function eraseClearedFiles<State extends MeetRoomSnapshot>(
  state: State,
  cleared: readonly RoomChatEntry[],
  roomId: string,
  now: number
): State {
  let next = state;
  const workspace = roomStorageWorkspace(state);
  for (const id of clearedFileIds(state, cleared, now)) {
    const file = next.attachments?.[id];
    if (!file || file.deleting) continue;
    if (!file.generation || !file.ownerAccountId) {
      const attachments = { ...next.attachments };
      delete attachments[id];
      next = { ...next, attachments };
      // Only this room's chat key in the creator's workspace is one the
      // cleanup route accepts; any other record is dropped, not queued.
      const generation = roomChatKeyGeneration(roomId, file.path);
      if (
        generation &&
        workspace !== undefined &&
        file.storageWsId === workspace &&
        (!file.generation ||
          file.generation.toLowerCase() === generation.toLowerCase())
      )
        next = queueUploadDelete(
          next,
          id,
          {
            // No owner: charge no one's upload budget.
            accountId: file.ownerAccountId ?? '',
            bytes: file.size,
            at: now,
            generation,
            path: file.path,
            storageWsId: file.storageWsId,
          },
          now
        );
      continue;
    }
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
    // The pending delete keeps the storage key the reaper needs; the
    // published record keeps no file name.
    next = {
      ...next,
      attachments: {
        ...next.attachments,
        [id]: {
          ...(next.attachments?.[id] ?? file),
          name: '',
          published: false,
          discarded: true,
          deleting: true,
        },
      },
    };
  }
  return next;
}

/**
 * Room Mira drafts were written from the cleared chat, so their text,
 * continuation and pending actions are erased. A request still running
 * finishes without posting (see `reservedBeforeChatClear`).
 */
function eraseAssistantDrafts(requests: AssistantRequests | undefined) {
  if (!requests) return undefined;
  return Object.fromEntries(
    Object.entries(requests).map(([id, request]) => [
      id,
      request.review
        ? {
            ...request,
            review: {
              ...request.review,
              text: '',
              continuation: '',
              approvals: [],
              status: 'discarded' as const,
            },
          }
        : request,
    ])
  );
}

/**
 * Clears the room chat for everyone. Only a room admin may. Message bodies,
 * the files they shared and Mira drafts written from them are erased; the
 * room keeps how many messages were cleared, who cleared them and when.
 * @internal
 */
export function applyRoomChatClear<State extends MeetRoomSnapshot>(
  state: State,
  signed: MeetRealtimeTokenPayload,
  input: unknown,
  now = Date.now()
): {
  state: State;
  body: unknown;
  status?: number;
  messages?: MeetRealtimeServerMessage[];
} | null {
  if (!clearCommand.safeParse(input).success) return null;
  // The room's own grant list decides, whatever scope the token was signed with.
  const token = withMeetRoomAdmin(state, signed);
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
  const messages = cleared.filter(isRoomChatUserMessage).length;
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
  const requests = eraseAssistantDrafts(
    (state as Partial<RoomServiceState>).aiRequests
  );
  const next: State = {
    ...eraseClearedFiles(state, cleared, token.roomId, now),
    ...(requests ? { aiRequests: requests } : {}),
    chat: [line],
    chatHistory: {
      ...history,
      clearedAt: now,
      clearedMessages: (history.clearedMessages ?? 0) + messages,
      clears: [
        ...(history.clears ?? []),
        { at: now, byAccountId: accountId, byName, messages },
      ].slice(-MEET_CHAT_CLEAR_AUDIT_LIMIT),
    },
  };
  console.info('Meet room chat cleared', {
    roomId: token.roomId,
    messages,
    at: clearedAt,
  });
  return {
    state: next,
    body: { ok: true, cleared: messages },
    messages: [{ type: 'chat.cleared', clearedAt, by: byName }, line],
  };
}
