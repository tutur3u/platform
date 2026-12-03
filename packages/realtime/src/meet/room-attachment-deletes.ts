import type { MeetRoomSnapshot } from './room';
import type { ChatAttachmentReservation } from './room-attachments';

export const RESERVATION_TTL_MS = 15 * 60 * 1000;
export const MEET_CHAT_UPLOAD_ORPHAN_TTL_MS = 5 * 60 * 1000;
/** A write that never reports back is deleted after this, not left in flight. */
export const MEET_CHAT_UPLOAD_WRITING_TTL_MS = 60 * 60 * 1000;
export const MEET_CHAT_DELETE_MAX_ATTEMPTS = 8;
export const MEET_CHAT_DELETE_RETRY_MS = 30_000;

export function dropReservation<State extends MeetRoomSnapshot>(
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

export function queueUploadDelete<State extends MeetRoomSnapshot>(
  snapshot: State,
  clientUploadId: string,
  row: ChatAttachmentReservation,
  now: number
): State {
  if (!row.path || !row.storageWsId || !row.generation) return snapshot;
  const existing = snapshot.chatFiles?.pendingDeletes?.[row.generation];
  if (existing && existing.path !== row.path) return snapshot;
  return {
    ...snapshot,
    chatFiles: {
      ...snapshot.chatFiles,
      pendingDeletes: {
        ...snapshot.chatFiles?.pendingDeletes,
        [row.generation]: {
          generation: row.generation,
          clientUploadId,
          path: row.path,
          storageWsId: row.storageWsId,
          accountId: row.accountId,
          attempts: existing?.attempts ?? 0,
          bytes: row.bytes,
          nextAttemptAt: existing?.nextAttemptAt ?? now,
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
    if (row.writing && !row.stored) {
      if (now - row.at <= MEET_CHAT_UPLOAD_WRITING_TTL_MS) continue;
      if (row.path && row.storageWsId && row.generation) {
        next = queueUploadDelete(next, id, row, now);
        next = dropReservation(next, id, false);
      } else next = dropReservation(next, id, true);
      continue;
    }
    const started = row.stored ? (row.storedAt ?? row.at) : row.at;
    const ttl = row.stored
      ? MEET_CHAT_UPLOAD_ORPHAN_TTL_MS
      : RESERVATION_TTL_MS;
    if (now - started <= ttl) continue;
    if (!row.stored) {
      next = dropReservation(next, id, true);
      continue;
    }
    next = queueUploadDelete(next, id, row, now);
    next = dropReservation(next, id, false);
  }
  return queueEndedDrafts(next, now);
}

/** After the meeting ends, an unpublished file is an orphan, not a draft. */
function queueEndedDrafts<State extends MeetRoomSnapshot>(
  snapshot: State,
  now: number
): State {
  if (!snapshot.ended || snapshot.chatFiles?.cleanupStopped) return snapshot;
  let next = snapshot;
  for (const [id, file] of Object.entries(snapshot.attachments ?? {})) {
    if (file.published || file.discarded || file.deleting) continue;
    if (!file.generation || !file.path || !file.storageWsId) continue;
    if (!file.ownerAccountId) continue;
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
    const current = next.attachments?.[id] ?? file;
    next = {
      ...next,
      attachments: {
        ...next.attachments,
        [id]: { ...current, discarded: true, deleting: true },
      },
    };
  }
  return next;
}

export function nextChatUploadAlarm(
  snapshot: MeetRoomSnapshot,
  now: number,
  options?: { pending?: boolean }
): number | undefined {
  let earliest: number | undefined;
  for (const row of Object.values(snapshot.chatFiles?.reservations ?? {})) {
    if (row.committed) continue;
    const due =
      row.writing && !row.stored
        ? row.at + MEET_CHAT_UPLOAD_WRITING_TTL_MS
        : (row.stored ? (row.storedAt ?? row.at) : row.at) +
          (row.stored ? MEET_CHAT_UPLOAD_ORPHAN_TTL_MS : RESERVATION_TTL_MS);
    if (due <= now) return now;
    if (earliest === undefined || due < earliest) earliest = due;
  }
  if (options?.pending !== false && !snapshot.chatFiles?.cleanupStopped) {
    for (const item of Object.values(
      snapshot.chatFiles?.pendingDeletes ?? {}
    )) {
      if (item.attempts >= MEET_CHAT_DELETE_MAX_ATTEMPTS) continue;
      const due = item.nextAttemptAt ?? now;
      if (due <= now) return now + MEET_CHAT_DELETE_RETRY_MS;
      if (earliest === undefined || due < earliest) earliest = due;
    }
  }
  return earliest;
}
