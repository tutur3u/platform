import type { MeetRoomSnapshot } from './room';
import { applyRoomAttachment } from './room-attachments';
import { MEET_CHAT_DELETE_MAX_ATTEMPTS } from './room-attachment-deletes';
import {
  MEET_SERVICE_TTL_SECONDS,
  signMeetServiceCredential,
} from './service-credential';

/** Service binding the realtime room uses to delete chat objects. */
export const MEET_CHAT_UPLOADS_BINDING = 'MEET_CHAT_UPLOADS';
export const MEET_CHAT_UPLOAD_CLEANUP_URL =
  'https://meet.internal/api/meet-call/chat-upload-deletes';
const BATCH = 20;

type Fetcher = { fetch(request: Request): Promise<Response> };

export function chatUploadBinding(
  env: object | null | undefined
): Fetcher | null {
  const value =
    env && Object.hasOwn(env, MEET_CHAT_UPLOADS_BINDING)
      ? Reflect.get(env, MEET_CHAT_UPLOADS_BINDING)
      : undefined;
  return value && typeof (value as Fetcher).fetch === 'function'
    ? (value as Fetcher)
    : null;
}

function cleanupFenced(env: object | null | undefined) {
  const value =
    env && Object.hasOwn(env, 'MEET_CHAT_UPLOAD_CLEANUP_DISABLED')
      ? Reflect.get(env, 'MEET_CHAT_UPLOAD_CLEANUP_DISABLED')
      : undefined;
  return value === 'true' || value === '1';
}

function dueDeletes(snapshot: MeetRoomSnapshot, now: number) {
  return Object.values(snapshot.chatFiles?.pendingDeletes ?? {})
    .filter(
      (item) =>
        item.attempts < MEET_CHAT_DELETE_MAX_ATTEMPTS &&
        (item.nextAttemptAt ?? 0) <= now
    )
    .slice(0, BATCH);
}

function readAcked(body: unknown) {
  if (!body || typeof body !== 'object' || !('acked' in body)) return [];
  const acked = (body as { acked?: unknown }).acked;
  if (!Array.isArray(acked)) return [];
  return acked.filter((item): item is string => typeof item === 'string');
}

/**
 * One bounded delete of pending chat objects. The room has no storage
 * credentials, so this posts the due keys to the Meet Worker and applies
 * only the generations that worker confirms. A missing binding does not
 * hot-loop the alarm. The stop fence persists and skips storage I/O.
 */
export async function runChatUploadReaper<T extends MeetRoomSnapshot>(input: {
  env: object | null | undefined;
  secret: string | undefined;
  roomName: string | undefined;
  now: number;
  read: () => T;
  commit: (state: T) => Promise<void>;
}): Promise<'unbound' | 'fenced' | 'ran'> {
  const snapshot = input.read();
  if (cleanupFenced(input.env)) {
    if (!snapshot.chatFiles?.cleanupStopped)
      await input.commit({
        ...snapshot,
        chatFiles: { ...snapshot.chatFiles, cleanupStopped: true },
      });
    return 'fenced';
  }
  if (snapshot.chatFiles?.cleanupStopped) return 'fenced';
  const binding = chatUploadBinding(input.env);
  const due = dueDeletes(snapshot, input.now);
  if (!binding) return due.length ? 'unbound' : 'ran';
  if (!due.length) return 'ran';
  const roomName = input.roomName || snapshot.roomName;
  if (!input.secret || !roomName) return 'unbound';
  let acked: string[] = [];
  let refused = false;
  try {
    const response = await binding.fetch(
      new Request(MEET_CHAT_UPLOAD_CLEANUP_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${signMeetServiceCredential(
            {
              aud: 'meet-service',
              purpose: 'chat-upload-delete',
              roomId: roomName,
              exp: Math.floor(input.now / 1000) + MEET_SERVICE_TTL_SECONDS,
            },
            input.secret
          )}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId: roomName,
          items: due.map((item) => ({
            generation: item.generation,
            path: item.path,
            storageWsId: item.storageWsId,
          })),
        }),
      })
    );
    if (response.ok) acked = readAcked(await response.json().catch(() => null));
    else {
      refused = true;
      console.warn(`[meet-chat-upload] cleanup refused (${response.status})`);
    }
  } catch {
    refused = true;
    console.warn('[meet-chat-upload] cleanup failed');
  }
  const actor = {
    accountId: 'chat-upload-reaper',
    admin: true,
    admitted: true,
  };
  let next = input.read();
  const confirmed = new Set(acked);
  if (!refused && confirmed.size) {
    next = applyRoomAttachment(
      next,
      {
        action: 'attachment.reaped',
        acks: [...confirmed].map((generation) => ({ generation })),
      },
      actor,
      input.now
    ).state;
  }
  for (const item of due) {
    if (!refused && confirmed.has(item.generation)) continue;
    next = applyRoomAttachment(
      next,
      { action: 'attachment.reapFailed', generation: item.generation },
      actor,
      input.now
    ).state;
  }
  if (next !== input.read()) await input.commit(next);
  return 'ran';
}
