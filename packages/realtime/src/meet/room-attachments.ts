import { z } from 'zod';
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
};

export const MEET_CHAT_ROOM_BYTE_BUDGET = 200 * 1024 * 1024;
export const MEET_CHAT_ACTOR_BYTE_BUDGET = 50 * 1024 * 1024;
export const MEET_CHAT_ACTOR_FILE_LIMIT = 50;
const HOUR_MS = 60 * 60 * 1000;
const RESERVATION_TTL_MS = 15 * 60 * 1000;
/** Stored bytes that never attach are deleted after this. */
export const MEET_CHAT_UPLOAD_ORPHAN_TTL_MS = 5 * 60 * 1000;
/** How many expired objects one files request claims. */
export const MEET_CHAT_REAP_LIMIT = 20;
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
  /** One storage key for this attempt. A later attempt uses a new one. */
  generation?: string;
  path?: string;
  storageWsId?: string;
};

export type ChatUploadDelete = {
  path: string;
  storageWsId: string;
  accountId: string;
  attempts: number;
  /** Still counts against the room and actor budgets until the delete is acked. */
  bytes: number;
};

export type ChatAttachmentLedger = {
  reservations?: Record<string, ChatAttachmentReservation>;
  actorFiles?: Record<string, number[]>;
  pendingDeletes?: Record<string, ChatUploadDelete>;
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
    ids: z.array(z.uuid()).max(20),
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

function forgetActorSlot<State extends MeetRoomSnapshot>(
  snapshot: State,
  accountId: string,
  at: number
): State {
  const times = snapshot.chatFiles?.actorFiles?.[accountId];
  if (!times) return snapshot;
  const index = times.indexOf(at);
  if (index < 0) return snapshot;
  return {
    ...snapshot,
    chatFiles: {
      ...snapshot.chatFiles,
      actorFiles: {
        ...snapshot.chatFiles?.actorFiles,
        [accountId]: times.slice(0, index).concat(times.slice(index + 1)),
      },
    },
  };
}

function dropReservation<State extends MeetRoomSnapshot>(
  snapshot: State,
  id: string,
  refundSlot = true
): State {
  const row = snapshot.chatFiles?.reservations?.[id];
  if (!row) return snapshot;
  const reservations = { ...snapshot.chatFiles?.reservations };
  delete reservations[id];
  const next = {
    ...snapshot,
    chatFiles: { ...snapshot.chatFiles, reservations },
  };
  return refundSlot ? forgetActorSlot(next, row.accountId, row.at) : next;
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

function queueUploadDelete<State extends MeetRoomSnapshot>(
  snapshot: State,
  id: string,
  row: ChatAttachmentReservation
): State {
  if (!row.path || !row.storageWsId) return snapshot;
  const existing = snapshot.chatFiles?.pendingDeletes?.[id];
  return {
    ...snapshot,
    chatFiles: {
      ...snapshot.chatFiles,
      pendingDeletes: {
        ...snapshot.chatFiles?.pendingDeletes,
        [id]: {
          path: row.path,
          storageWsId: row.storageWsId,
          accountId: row.accountId,
          attempts: existing?.attempts ?? 0,
          bytes: row.bytes,
        },
      },
    },
  };
}

export function expireChatUploadReservations<State extends MeetRoomSnapshot>(
  snapshot: State,
  now: number
): State {
  let next = snapshot;
  for (const [id, row] of Object.entries(
    snapshot.chatFiles?.reservations ?? {}
  )) {
    if (row.committed) continue;
    // An upload that has started but not finished keeps its bytes. Expiring
    // it here would free the quota while the write can still land.
    if (row.writing && !row.stored) {
      if (now - row.at <= RESERVATION_TTL_MS) continue;
      next = queueUploadDelete(next, id, row);
      next = dropReservation(next, id, false);
      continue;
    }
    const ttl = row.stored
      ? MEET_CHAT_UPLOAD_ORPHAN_TTL_MS
      : RESERVATION_TTL_MS;
    if (now - row.at <= ttl) continue;
    if (!row.committed && now - row.at > RESERVATION_TTL_MS)
      if (!row.stored && !row.writing) {
        next = dropReservation(next, id, true);
        continue;
      }
    if (!row.stored) continue;
    next = queueUploadDelete(next, id, row);
    next = dropReservation(next, id, false);
  }
  return next;
}

export function nextChatUploadAlarm(
  snapshot: MeetRoomSnapshot,
  now: number
): number | undefined {
  let earliest: number | undefined;
  for (const row of Object.values(snapshot.chatFiles?.reservations ?? {})) {
    if (row.committed) continue;
    const due =
      row.at +
      (row.stored && !row.writing
        ? MEET_CHAT_UPLOAD_ORPHAN_TTL_MS
        : RESERVATION_TTL_MS);
    if (due <= now) return now;
    if (earliest === undefined || due < earliest) earliest = due;
  }
  return earliest;
}

export function applyRoomAttachment<State extends MeetRoomSnapshot>(
  snapshot: State,
  command: RoomAttachmentCommand,
  {
    accountId,
    admin,
    admitted,
  }: { accountId: string; admin: boolean; admitted: boolean },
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
    if (!mayRemove(file)) return fail('Attachment unavailable', 404);
    return {
      state: {
        ...state,
        attachments: {
          ...state.attachments,
          [command.id]: { ...file, discarded: true },
        },
      },
      body: { path: file.path, storageWsId: file.storageWsId },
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
    if (file)
      return {
        state,
        body: { id: file.id, path: file.path, storageWsId: file.storageWsId },
      };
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
    if (row?.stored)
      return {
        state,
        body: {
          id: command.clientUploadId,
          path: row.path,
          storageWsId: row.storageWsId,
        },
      };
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
    const pending = state.chatFiles?.pendingDeletes?.[command.clientUploadId];
    if (row && row.accountId !== accountId && !admin)
      return fail('Attachment unavailable', 404);
    if (pending && pending.accountId !== accountId && !admin)
      return fail('Attachment unavailable', 404);
    if (file?.published) return fail('Attachment is already shared', 409);
    if (file && !mayRemove(file)) return fail('Attachment unavailable', 404);
    const attachments = { ...state.attachments };
    delete attachments[command.clientUploadId];
    const reservations = { ...state.chatFiles?.reservations };
    delete reservations[command.clientUploadId];
    const pendingDeletes = { ...state.chatFiles?.pendingDeletes };
    delete pendingDeletes[command.clientUploadId];
    return {
      state: {
        ...state,
        attachments,
        chatFiles: { ...state.chatFiles, reservations, pendingDeletes },
      },
      body: { ok: true },
    };
  }
  if (command.action === 'attachment.reap') {
    const pendingDeletes = { ...state.chatFiles?.pendingDeletes };
    const deletes: { id: string; path: string; storageWsId: string }[] = [];
    for (const [id, item] of Object.entries(pendingDeletes)) {
      if (deletes.length >= MEET_CHAT_REAP_LIMIT) break;
      if (item.attempts >= 2) continue;
      if (!admin && item.accountId !== accountId) continue;
      deletes.push({
        id,
        path: item.path,
        storageWsId: item.storageWsId,
      });
      pendingDeletes[id] = { ...item, attempts: item.attempts + 1 };
    }
    return {
      state: {
        ...state,
        chatFiles: { ...state.chatFiles, pendingDeletes },
      },
      body: { deletes },
    };
  }
  if (command.action === 'attachment.reaped') {
    const pendingDeletes = { ...state.chatFiles?.pendingDeletes };
    for (const id of command.ids) {
      const item = pendingDeletes[id];
      if (!item || (!admin && item.accountId !== accountId)) continue;
      delete pendingDeletes[id];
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
    const queued = queueUploadDelete(state, command.clientUploadId, row);
    return {
      state: dropReservation(queued, command.clientUploadId, !row.writing),
      body: {
        id: command.clientUploadId,
        path: row.path,
        storageWsId: row.storageWsId,
      },
    };
  }
  if (command.action === 'attachment.stored') {
    const row = state.chatFiles?.reservations?.[command.clientUploadId];
    if (
      !row ||
      row.accountId !== accountId ||
      row.committed ||
      row.cancelled ||
      (row.path !== undefined && row.path !== command.path)
    )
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
              stored: true,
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
          },
        },
      },
      body: { ok: true },
    };
  }
  const file = state.attachments?.[command.id];
  return file && !file.discarded && (!file.withheld || admin)
    ? { state, body: roomAttachmentRead(file) }
    : fail('Attachment unavailable', 404);
}
