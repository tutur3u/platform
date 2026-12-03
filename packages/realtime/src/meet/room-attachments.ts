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
export const MEET_CHAT_ACTOR_FILE_LIMIT = 50;
const HOUR_MS = 60 * 60 * 1000;
const RESERVATION_TTL_MS = 15 * 60 * 1000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

export type ChatAttachmentReservation = {
  accountId: string;
  bytes: number;
  at: number;
  committed?: boolean;
};

export type ChatAttachmentLedger = {
  reservations?: Record<string, ChatAttachmentReservation>;
  actorFiles?: Record<string, number[]>;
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
    openReservationBytes(snapshot)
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
  id: string
): State {
  const row = snapshot.chatFiles?.reservations?.[id];
  if (!row || row.committed) return snapshot;
  const reservations = { ...snapshot.chatFiles?.reservations };
  delete reservations[id];
  return forgetActorSlot(
    {
      ...snapshot,
      chatFiles: { ...snapshot.chatFiles, reservations },
    },
    row.accountId,
    row.at
  );
}

function expireReservations<State extends MeetRoomSnapshot>(
  snapshot: State,
  now: number
): State {
  let next = snapshot;
  for (const [id, row] of Object.entries(
    snapshot.chatFiles?.reservations ?? {}
  )) {
    if (!row.committed && now - row.at > RESERVATION_TTL_MS)
      next = dropReservation(next, id);
  }
  return next;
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
  if (!admitted || snapshot.ended) return fail('Join the active meeting first');
  const state = expireReservations(snapshot, now);
  const mayRemove = (file: RoomAttachment) =>
    file.ownerAccountId === accountId || (!!file.released && admin);
  if (command.action === 'attachment.deleted') {
    const file = state.attachments?.[command.id];
    if (!file) return { state, body: { ok: true } };
    if (!mayRemove(file) || !file.discarded || file.published)
      return fail('Attachment cannot be removed');
    const attachments = { ...state.attachments };
    delete attachments[command.id];
    return { state: { ...state, attachments }, body: { ok: true } };
  }
  if (command.action === 'attachment.discard') {
    const file = state.attachments?.[command.id];
    if (!file || !mayRemove(file)) return fail('Attachment unavailable', 404);
    if (file.published) return fail('Attachment is already shared', 409);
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
    if (!row || row.accountId !== accountId)
      return { state, body: { ok: true } };
    if (file?.published) return fail('Attachment is already shared', 409);
    if (!row.committed || !file)
      return {
        state: dropReservation(state, command.clientUploadId),
        body: { ok: true },
      };
    const released = forgetActorSlot(
      {
        ...state,
        attachments: {
          ...state.attachments,
          [command.clientUploadId]: { ...file, discarded: true },
        },
        chatFiles: {
          ...state.chatFiles,
          reservations: {
            ...state.chatFiles?.reservations,
            [command.clientUploadId]: { ...row, committed: false },
          },
        },
      },
      accountId,
      row.at
    );
    return {
      state: dropReservation(released, command.clientUploadId),
      body: { id: file.id, path: file.path, storageWsId: file.storageWsId },
    };
  }
  if (command.action === 'attachment.reserve') {
    const existing = state.chatFiles?.reservations?.[command.clientUploadId];
    if (existing) {
      if (existing.accountId !== accountId)
        return fail('Attachment unavailable', 404);
      const stored = state.attachments?.[command.clientUploadId];
      if (existing.committed && stored && !stored.discarded)
        return {
          state,
          body: { already: true, ...roomAttachmentRead(stored) },
        };
      if (!existing.committed) return { state, body: { reserved: true } };
    }
    if (
      retainedBytes(state) + command.size > MEET_CHAT_ROOM_BYTE_BUDGET ||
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
    if (reservation && reservation.accountId !== accountId)
      return fail('Attachment unavailable', 404);
    if (reservation?.committed) return { state, body: { ok: true } };
    if (reservation && command.attachment.size > reservation.bytes)
      return fail('Files must be 25 MB or smaller', 413);
    if (!reservation) {
      if (
        retainedBytes(state) + command.attachment.size >
          MEET_CHAT_ROOM_BYTE_BUDGET ||
        recentActorFiles(state.chatFiles?.actorFiles?.[accountId], now)
          .length >= MEET_CHAT_ACTOR_FILE_LIMIT
      )
        return fail('Room attachment limit reached', 429);
    }
    if (Object.keys(state.attachments ?? {}).length >= 1000)
      return fail('Room attachment limit reached', 409);
    const reservations = reservation
      ? {
          ...state.chatFiles?.reservations,
          [command.attachment.id]: { ...reservation, committed: true },
        }
      : state.chatFiles?.reservations;
    const actorFiles = reservation
      ? state.chatFiles?.actorFiles
      : {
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
