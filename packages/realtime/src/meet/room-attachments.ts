import { z } from 'zod';
import {
  dropReservation,
  expireChatUploadReservations,
  MEET_CHAT_DELETE_MAX_ATTEMPTS,
  MEET_CHAT_DELETE_RETRY_MS,
  MEET_CHAT_UPLOAD_ORPHAN_TTL_MS,
  MEET_CHAT_UPLOAD_WRITING_TTL_MS,
  nextChatUploadAlarm,
  queueUploadDelete,
  RESERVATION_TTL_MS,
} from './room-attachment-deletes';
import type { MeetRoomSnapshot } from './room';

export const roomAttachmentSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(255),
  size: z.number().int().positive().max(100_000_000),
  contentType: z.string().max(255),
  path: z.string().trim().min(1).max(1024),
  storageWsId: z.uuid(),
});
export type RoomAttachment = z.infer<typeof roomAttachmentSchema> & {
  ownerAccountId?: string;
  discarded?: boolean;
  published?: boolean;
  /** On a hidden Q&A question: only hosts may read it. */
  withheld?: boolean;
  /**
   * Taken back from a deleted Q&A answer. Its uploader or a host may then
   * remove the stored bytes, although someone else's answer carried it.
   */
  released?: boolean;
  /** Storage key generation for this attempt. Cleanup acks must match it. */
  generation?: string;
  /** Set before a key is returned for deletion, so it cannot be published. */
  deleting?: boolean;
  /** When a chat message shared it; chat visibility gates reading it. */
  sharedAt?: string;
};

export const MEET_CHAT_ROOM_BYTE_BUDGET = 200 * 1024 * 1024;
export const MEET_CHAT_ACTOR_BYTE_BUDGET = 50 * 1024 * 1024;
export const MEET_CHAT_ACTOR_FILE_LIMIT = 50;
const HOUR_MS = 60 * 60 * 1000;
/** How many expired objects one files request claims. */
export const MEET_CHAT_REAP_LIMIT = 20;
const CHAT_UPLOAD_CLEANUP_ACTIONS = new Set([
  'attachment.reap',
  'attachment.reaped',
  'attachment.reapFailed',
]);

export function chatUploadCleanupAction(action: string | undefined) {
  return action !== undefined && CHAT_UPLOAD_CLEANUP_ACTIONS.has(action);
}
const MAX_FILE_BYTES = 25 * 1024 * 1024;

export type ChatAttachmentReservation = {
  accountId: string;
  bytes: number;
  at: number;
  committed?: boolean;
  /** Set before the storage write. A later cancel does not refund the slot. */
  writing?: boolean;
  /** The client cancelled after the write started. */
  cancelled?: boolean;
  /** Set after the storage write. A later release does not refund the slot. */
  stored?: boolean;
  /** When storage finished. The orphan deadline is measured from here. */
  storedAt?: number;
  /** One storage key for this attempt. A later attempt uses a new one. */
  generation?: string;
  path?: string;
  storageWsId?: string;
};

export type ChatUploadDelete = {
  generation: string;
  clientUploadId: string;
  path: string;
  storageWsId: string;
  accountId: string;
  attempts: number;
  /** Still counts against the room and actor budgets until the delete is acked. */
  bytes: number;
  nextAttemptAt?: number;
};

export type ChatAttachmentLedger = {
  reservations?: Record<string, ChatAttachmentReservation>;
  actorFiles?: Record<string, number[]>;
  pendingDeletes?: Record<string, ChatUploadDelete>;
  /** Stops attachment delete alarms. Set only by an explicit stop fence. */
  cleanupStopped?: boolean;
};

export const roomAttachmentCommands = [
  z.object({ action: z.literal('attach'), attachment: roomAttachmentSchema }),
  z.object({
    action: z.literal('attachment.reserve'),
    clientUploadId: z.uuid(),
    size: z.number().int().positive().max(MAX_FILE_BYTES),
  }),
  z.object({
    action: z.literal('attachment.release'),
    clientUploadId: z.uuid(),
  }),
  z.object({
    action: z.literal('attachment.stored'),
    clientUploadId: z.uuid(),
    path: z.string().trim().min(1).max(1024),
    storageWsId: z.uuid(),
  }),
  z.object({
    action: z.literal('attachment.writing'),
    clientUploadId: z.uuid(),
    generation: z.uuid(),
    path: z.string().trim().min(1).max(1024),
    storageWsId: z.uuid(),
  }),
  z.object({
    action: z.literal('attachment.failed'),
    clientUploadId: z.uuid(),
    conflict: z.literal(true).optional(),
  }),
  z.object({ action: z.literal('attachment.reap') }),
  z.object({
    action: z.literal('attachment.reaped'),
    acks: z.array(z.object({ generation: z.uuid() })).max(MEET_CHAT_REAP_LIMIT),
  }),
  z.object({
    action: z.literal('attachment.reapFailed'),
    generation: z.uuid(),
  }),
  z.object({
    action: z.literal('attachment.purged'),
    clientUploadId: z.uuid(),
  }),
  z.object({ action: z.literal('attachment'), id: z.uuid() }),
  z.object({ action: z.literal('attachment.discard'), id: z.uuid() }),
  z.object({ action: z.literal('attachment.deleted'), id: z.uuid() }),
] as const;
export type RoomAttachmentCommand = z.infer<
  (typeof roomAttachmentCommands)[number]
>;
const ACTIONS = new Set<string>(
  roomAttachmentCommands.map((command) => command.shape.action.value)
);

export function isRoomAttachmentCommand(message: {
  action: string;
}): message is RoomAttachmentCommand {
  return ACTIONS.has(message.action);
}

/**
 * What a signed read needs and nothing more. The uploader and the sharing
 * flags stay in the room, so a file cannot name who uploaded it.
 */
export function roomAttachmentRead(file: RoomAttachment) {
  const { id, name, size, contentType, path, storageWsId } = file;
  return { id, name, size, contentType, path, storageWsId };
}

type Result<State> = { state: State; body: unknown; status?: number };

function recentActorFiles(times: readonly number[] | undefined, now: number) {
  return (times ?? []).filter((at) => now - at < HOUR_MS);
}

function openReservationBytes(snapshot: MeetRoomSnapshot) {
  return Object.values(snapshot.chatFiles?.reservations ?? {})
    .filter((row) => !row.committed)
    .reduce((sum, row) => sum + row.bytes, 0);
}

function retainedBytes(snapshot: MeetRoomSnapshot) {
  return (
    Object.values(snapshot.attachments ?? {})
      .filter((file) => !file.discarded)
      .reduce((sum, file) => sum + file.size, 0) +
    openReservationBytes(snapshot) +
    pendingDeleteBytes(snapshot)
  );
}

function actorRetainedBytes(snapshot: MeetRoomSnapshot, accountId: string) {
  const stored = Object.values(snapshot.attachments ?? {})
    .filter((file) => !file.discarded && file.ownerAccountId === accountId)
    .reduce((sum, file) => sum + file.size, 0);
  const open = Object.values(snapshot.chatFiles?.reservations ?? {})
    .filter((row) => !row.committed && row.accountId === accountId)
    .reduce((sum, row) => sum + row.bytes, 0);
  return stored + open + pendingDeleteBytes(snapshot, accountId);
}

function pendingDeleteBytes(snapshot: MeetRoomSnapshot, accountId?: string) {
  return Object.values(snapshot.chatFiles?.pendingDeletes ?? {})
    .filter((row) => !accountId || row.accountId === accountId)
    .reduce((sum, row) => sum + row.bytes, 0);
}

function presentAccountIds(snapshot: MeetRoomSnapshot) {
  return new Set(
    Object.values(snapshot.presence).map(
      (person) => person.accountId ?? person.userId
    )
  );
}

function releaseAbsentReservations<State extends MeetRoomSnapshot>(
  snapshot: State,
  callerId: string
): State {
  const present = presentAccountIds(snapshot);
  let next = snapshot;
  for (const [id, row] of Object.entries(
    snapshot.chatFiles?.reservations ?? {}
  )) {
    if (
      row.accountId !== callerId &&
      !row.committed &&
      !row.stored &&
      !row.writing &&
      !present.has(row.accountId)
    )
      next = dropReservation(next, id, true);
  }
  return next;
}

export {
  expireChatUploadReservations,
  MEET_CHAT_DELETE_MAX_ATTEMPTS,
  MEET_CHAT_DELETE_RETRY_MS,
  MEET_CHAT_UPLOAD_ORPHAN_TTL_MS,
  MEET_CHAT_UPLOAD_WRITING_TTL_MS,
  nextChatUploadAlarm,
  RESERVATION_TTL_MS,
};

export function applyRoomAttachment<State extends MeetRoomSnapshot>(
  snapshot: State,
  command: RoomAttachmentCommand,
  {
    accountId,
    admin,
    admitted,
    visible = () => true,
  }: {
    accountId: string;
    admin: boolean;
    admitted: boolean;
    /** Whether the reader may see the chat message that shared the file. */
    visible?: (id: string) => boolean;
  },
  now = Date.now()
): Result<State> {
  const fail = (error: string, status = 403): Result<State> => ({
    state: snapshot,
    body: { error },
    status,
  });
  const state = releaseAbsentReservations(
    expireChatUploadReservations(snapshot, now),
    accountId
  );
  const mayRemove = (file: RoomAttachment) =>
    !file.published && (file.ownerAccountId === accountId || admin);
  const gated = !admitted || snapshot.ended;
  if (command.action === 'attachment.deleted') {
    const file = state.attachments?.[command.id];
    if (!file) return { state, body: { ok: true } };
    if (!mayRemove(file) || !file.discarded || file.published)
      return fail('Attachment cannot be removed');
    const attachments = { ...state.attachments };
    delete attachments[command.id];
    const reservations = { ...state.chatFiles?.reservations };
    delete reservations[command.id];
    return {
      state: {
        ...state,
        attachments,
        chatFiles: { ...state.chatFiles, reservations },
      },
      body: { ok: true },
    };
  }
  if (command.action === 'attachment.discard') {
    const file = state.attachments?.[command.id];
    if (!file) return fail('Attachment unavailable', 404);
    if (file.published) return fail('Attachment is already shared', 409);
    if (file.deleting) return fail('Attachment is being removed', 409);
    if (!mayRemove(file)) return fail('Attachment unavailable', 404);
    const queued = file.generation
      ? queueUploadDelete(
          state,
          file.id,
          {
            accountId: file.ownerAccountId ?? accountId,
            bytes: file.size,
            at: now,
            generation: file.generation,
            path: file.path,
            storageWsId: file.storageWsId,
          },
          now
        )
      : state;
    return {
      state: {
        ...queued,
        attachments: {
          ...queued.attachments,
          [command.id]: { ...file, discarded: true, deleting: true },
        },
      },
      body: {
        path: file.path,
        storageWsId: file.storageWsId,
        generation: file.generation,
      },
    };
  }
  if (command.action === 'attachment.release') {
    const row = state.chatFiles?.reservations?.[command.clientUploadId];
    const file = state.attachments?.[command.clientUploadId];
    if (!row && !file) return { state, body: { ok: true } };
    if (file?.published) return fail('Attachment is already shared', 409);
    if (file && !mayRemove(file)) return fail('Attachment unavailable', 404);
    if (row && row.accountId !== accountId && !admin)
      return fail('Attachment unavailable', 404);
    if (file) {
      if (file.deleting) return fail('Attachment is being removed', 409);
      const generation = file.generation ?? row?.generation;
      const queued =
        generation && file.path && file.storageWsId
          ? queueUploadDelete(
              state,
              file.id,
              {
                accountId: file.ownerAccountId ?? accountId,
                bytes: file.size,
                at: row?.at ?? now,
                generation,
                path: file.path,
                storageWsId: file.storageWsId,
              },
              now
            )
          : state;
      return {
        state: {
          ...queued,
          attachments: {
            ...queued.attachments,
            [file.id]: { ...file, discarded: true, deleting: true },
          },
        },
        body: {
          id: file.id,
          path: file.path,
          storageWsId: file.storageWsId,
          generation,
        },
      };
    }
    if (row?.writing && !row.stored && !file) {
      return {
        state: {
          ...state,
          chatFiles: {
            ...state.chatFiles,
            reservations: {
              ...state.chatFiles?.reservations,
              [command.clientUploadId]: { ...row, cancelled: true },
            },
          },
        },
        body: { ok: true },
      };
    }
    if (row?.stored) {
      const queued = queueUploadDelete(state, command.clientUploadId, row, now);
      return {
        state: dropReservation(queued, command.clientUploadId, false),
        body: {
          id: command.clientUploadId,
          path: row.path,
          storageWsId: row.storageWsId,
          generation: row.generation,
        },
      };
    }
    if (!row) return { state, body: { ok: true } };
    if (!row.committed || !file)
      return {
        state: dropReservation(state, command.clientUploadId),
        body: { ok: true },
      };
    return { state, body: { ok: true } };
  }
  if (command.action === 'attachment.purged') {
    const file = state.attachments?.[command.clientUploadId];
    const row = state.chatFiles?.reservations?.[command.clientUploadId];
    if (row && row.accountId !== accountId && !admin)
      return fail('Attachment unavailable', 404);
    if (file?.published) return fail('Attachment is already shared', 409);
    if (file && !mayRemove(file)) return fail('Attachment unavailable', 404);
    const attachments = { ...state.attachments };
    delete attachments[command.clientUploadId];
    const reservations = { ...state.chatFiles?.reservations };
    delete reservations[command.clientUploadId];
    return {
      state: {
        ...state,
        attachments,
        chatFiles: { ...state.chatFiles, reservations },
      },
      body: { ok: true },
    };
  }
  if (command.action === 'attachment.reap') {
    if (state.chatFiles?.cleanupStopped)
      return { state, body: { deletes: [] } };
    const pendingDeletes = { ...state.chatFiles?.pendingDeletes };
    const deletes: {
      generation: string;
      path: string;
      storageWsId: string;
    }[] = [];
    for (const [generation, item] of Object.entries(pendingDeletes)) {
      if (deletes.length >= MEET_CHAT_REAP_LIMIT) break;
      if (item.attempts >= MEET_CHAT_DELETE_MAX_ATTEMPTS) continue;
      if ((item.nextAttemptAt ?? 0) > now) continue;
      if (item.generation !== generation) continue;
      if (!admin && item.accountId !== accountId) continue;
      deletes.push({
        generation,
        path: item.path,
        storageWsId: item.storageWsId,
      });
    }
    return {
      state,
      body: { deletes },
    };
  }
  if (command.action === 'attachment.reapFailed') {
    const item = state.chatFiles?.pendingDeletes?.[command.generation];
    if (!item || item.generation !== command.generation)
      return { state, body: { ok: true } };
    if (!admin && item.accountId !== accountId)
      return fail('Attachment unavailable', 404);
    return {
      state: {
        ...state,
        chatFiles: {
          ...state.chatFiles,
          pendingDeletes: {
            ...state.chatFiles?.pendingDeletes,
            [command.generation]: {
              ...item,
              attempts: item.attempts + 1,
              nextAttemptAt: now + MEET_CHAT_DELETE_RETRY_MS,
            },
          },
        },
      },
      body: { ok: true },
    };
  }
  if (command.action === 'attachment.reaped') {
    const pendingDeletes = { ...state.chatFiles?.pendingDeletes };
    for (const ack of command.acks) {
      const item = pendingDeletes[ack.generation];
      if (!item || item.generation !== ack.generation) continue;
      if (!admin && item.accountId !== accountId) continue;
      delete pendingDeletes[ack.generation];
    }
    return {
      state: {
        ...state,
        chatFiles: { ...state.chatFiles, pendingDeletes },
      },
      body: { ok: true },
    };
  }
  if (gated) return fail('Join the active meeting first');
  if (command.action === 'attachment.writing') {
    const row = state.chatFiles?.reservations?.[command.clientUploadId];
    if (
      !row ||
      row.accountId !== accountId ||
      row.committed ||
      row.stored ||
      row.cancelled
    )
      return fail('Attachment unavailable', 409);
    if (row.generation && row.generation !== command.generation)
      return fail('Attachment unavailable', 409);
    return {
      state: {
        ...state,
        chatFiles: {
          ...state.chatFiles,
          reservations: {
            ...state.chatFiles?.reservations,
            [command.clientUploadId]: {
              ...row,
              writing: true,
              generation: command.generation,
              path: command.path,
              storageWsId: command.storageWsId,
            },
          },
        },
      },
      body: {
        ok: true,
        path: command.path,
        generation: command.generation,
      },
    };
  }
  if (command.action === 'attachment.failed') {
    const row = state.chatFiles?.reservations?.[command.clientUploadId];
    if (row && row.accountId !== accountId && !admin)
      return fail('Attachment unavailable', 404);
    if (!row) return { state, body: { ok: true } };
    if (command.conflict)
      return {
        state: dropReservation(state, command.clientUploadId, !row.cancelled),
        body: { ok: true },
      };
    const queued = queueUploadDelete(state, command.clientUploadId, row, now);
    return {
      state: dropReservation(queued, command.clientUploadId, !row.writing),
      body: {
        id: command.clientUploadId,
        path: row.path,
        storageWsId: row.storageWsId,
        generation: row.generation,
      },
    };
  }
  if (command.action === 'attachment.stored') {
    const row = state.chatFiles?.reservations?.[command.clientUploadId];
    if (
      !row ||
      row.accountId !== accountId ||
      row.committed ||
      (row.path !== undefined && row.path !== command.path)
    )
      return fail('Attachment unavailable', 409);
    if (row.cancelled) {
      const recorded = {
        ...row,
        path: command.path,
        storageWsId: command.storageWsId,
      };
      const queued = queueUploadDelete(
        state,
        command.clientUploadId,
        recorded,
        now
      );
      return {
        state: dropReservation(queued, command.clientUploadId, false),
        body: {
          cancelled: true,
          id: command.clientUploadId,
          path: command.path,
          storageWsId: command.storageWsId,
          generation: row.generation,
        },
      };
    }
    return {
      state: {
        ...state,
        chatFiles: {
          ...state.chatFiles,
          reservations: {
            ...state.chatFiles?.reservations,
            [command.clientUploadId]: {
              ...row,
              stored: true,
              writing: false,
              storedAt: now,
              path: command.path,
              storageWsId: command.storageWsId,
            },
          },
        },
      },
      body: { ok: true },
    };
  }
  if (command.action === 'attachment.reserve') {
    const existing = state.chatFiles?.reservations?.[command.clientUploadId];
    const stored = state.attachments?.[command.clientUploadId];
    if (stored && !stored.discarded && !existing)
      return fail('Attachment already exists', 409);
    if (existing) {
      if (existing.accountId !== accountId)
        return fail('Attachment unavailable', 404);
      if (existing.committed && stored && !stored.discarded)
        return {
          state,
          body: { already: true, ...roomAttachmentRead(stored) },
        };
      return fail('Upload already in progress', 409);
    }
    if (
      retainedBytes(state) + command.size > MEET_CHAT_ROOM_BYTE_BUDGET ||
      actorRetainedBytes(state, accountId) + command.size >
        MEET_CHAT_ACTOR_BYTE_BUDGET ||
      recentActorFiles(state.chatFiles?.actorFiles?.[accountId], now).length >=
        MEET_CHAT_ACTOR_FILE_LIMIT
    )
      return fail('Room attachment limit reached', 429);
    const reservations = {
      ...state.chatFiles?.reservations,
      [command.clientUploadId]: {
        accountId,
        bytes: command.size,
        at: now,
      },
    };
    const actorFiles = {
      ...state.chatFiles?.actorFiles,
      [accountId]: [
        ...recentActorFiles(state.chatFiles?.actorFiles?.[accountId], now),
        now,
      ],
    };
    return {
      state: {
        ...state,
        chatFiles: { ...state.chatFiles, reservations, actorFiles },
      },
      body: { reserved: true },
    };
  }
  if (command.action === 'attach') {
    const reservation = state.chatFiles?.reservations?.[command.attachment.id];
    if (
      !reservation ||
      reservation.accountId !== accountId ||
      reservation.committed ||
      state.attachments?.[command.attachment.id]
    )
      return fail('Attachment unavailable', 409);
    if (
      reservation.path !== undefined &&
      command.attachment.path !== reservation.path
    )
      return fail('Attachment unavailable', 409);
    if (command.attachment.size > reservation.bytes)
      return fail('Files must be 25 MB or smaller', 413);
    if (Object.keys(state.attachments ?? {}).length >= 1000)
      return fail('Room attachment limit reached', 409);
    return {
      state: {
        ...state,
        chatFiles: {
          ...state.chatFiles,
          reservations: {
            ...state.chatFiles?.reservations,
            [command.attachment.id]: { ...reservation, committed: true },
          },
        },
        attachments: {
          ...state.attachments,
          [command.attachment.id]: {
            ...command.attachment,
            ownerAccountId: accountId,
            generation: reservation.generation,
          },
        },
      },
      body: { ok: true },
    };
  }
  const file = state.attachments?.[command.id];
  return file &&
    !file.discarded &&
    (!file.withheld || admin) &&
    visible(command.id)
    ? { state, body: roomAttachmentRead(file) }
    : fail('Attachment unavailable', 404);
}
