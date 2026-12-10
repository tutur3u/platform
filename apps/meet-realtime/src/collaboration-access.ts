import {
  type CollaborationPresence,
  type CollaborationTicket,
  collaborationAccessBody,
} from '@tuturuuu/realtime/collaboration/server';

type AccessAttachment = {
  ticket: CollaborationTicket;
  presence: CollaborationPresence;
};

/**
 * The room-wide policy the Durable Object keeps beside its metadata: the
 * viewer-cursor switch, the Meet policy revision it came from, and when each
 * revoked editor lost edit (account id -> milliseconds).
 */
export type CollaborationAccess = {
  viewerCursors?: boolean;
  revision?: number;
  revokedAt?: Record<string, number>;
};

/** A revoked editor's cached ticket lives at most this long. */
const REVOCATION_TTL_MS = 120_000;
/**
 * Bounds the stored map. Past this many revocations inside the TTL the oldest
 * entries are evicted early; an evicted editor's cached ticket still expires
 * within its 60-second lifetime, and their open sockets were already demoted.
 */
const REVOCATION_LIMIT = 256;

function pruneRevocations(revokedAt: Record<string, number>, now: number) {
  const kept = Object.entries(revokedAt)
    .filter(([, at]) => now - at < REVOCATION_TTL_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, REVOCATION_LIMIT);
  return Object.fromEntries(kept);
}

/**
 * The role a ticket may act with. An editor ticket minted before its holder
 * lost edit acts as viewer, so a cached ticket cannot be replayed to regain
 * edit inside its 60-second lifetime.
 */
export function effectiveTicket(
  ticket: CollaborationTicket,
  access: CollaborationAccess | undefined
): CollaborationTicket {
  const revoked = access?.revokedAt?.[ticket.userId];
  if (ticket.role !== 'editor' || revoked === undefined) return ticket;
  return (ticket.iat ?? 0) <= revoked ? { ...ticket, role: 'viewer' } : ticket;
}

/**
 * The policy a seed or join ticket carries. It replaces the stored switch
 * only when it is at least as new, so a stale ticket cannot undo a push.
 */
export function ticketAccess(
  current: CollaborationAccess | undefined,
  ticket: CollaborationTicket
): CollaborationAccess | undefined {
  if (ticket.viewerCursors === undefined) return current;
  const revision = ticket.accessRevision ?? 0;
  if (current?.revision !== undefined && revision < current.revision)
    return current;
  if (
    current?.viewerCursors === ticket.viewerCursors &&
    current.revision === revision
  )
    return current;
  return { ...current, viewerCursors: ticket.viewerCursors, revision };
}

const ACCESS_BODY_LIMIT = 8192;

export async function readCollaborationAccess(
  request: Request,
  ticket: CollaborationTicket
) {
  if (request.method !== 'POST' || ticket.role !== 'owner')
    return new Response(null, { status: 403 });
  if (Number(request.headers.get('Content-Length') ?? 0) > ACCESS_BODY_LIMIT)
    return new Response(null, { status: 413 });
  if (!request.body) return new Response(null, { status: 400 });

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let raw = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > ACCESS_BODY_LIMIT) {
        void reader.cancel().catch(() => undefined);
        return new Response(null, { status: 413 });
      }
      raw += decoder.decode(value, { stream: true });
    }
    return collaborationAccessBody.parse(JSON.parse(raw + decoder.decode()));
  } catch {
    return new Response(null, { status: 400 });
  } finally {
    reader.releaseLock();
  }
}

/**
 * Applies a signed server push. Sockets of revoked editors drop to viewer at
 * once instead of at their next ticket refresh, and their earlier tickets stop
 * granting edit. A push older than the stored revision still demotes its
 * revoked editors, but cannot roll back the viewer-cursor switch.
 */
export function applyCollaborationAccess(
  parsed: { downgrade: string[]; viewerCursors: boolean; revision: number },
  sockets: WebSocket[],
  current?: CollaborationAccess,
  now = Date.now()
) {
  const stale =
    current?.revision !== undefined && parsed.revision < current.revision;
  const revokedAt = pruneRevocations({ ...current?.revokedAt }, now);
  for (const userId of parsed.downgrade) revokedAt[userId] = now;
  const revoked = new Set(parsed.downgrade);
  let downgraded = 0;
  for (const socket of sockets) {
    const attachment = socket.deserializeAttachment() as AccessAttachment;
    if (
      attachment.ticket.role !== 'editor' ||
      !revoked.has(attachment.ticket.userId)
    )
      continue;
    attachment.ticket = { ...attachment.ticket, role: 'viewer' };
    socket.serializeAttachment(attachment);
    try {
      socket.send(JSON.stringify({ type: 'role', role: 'viewer' }));
    } catch {
      // A closed socket rejoins with a freshly minted ticket.
    }
    downgraded += 1;
  }
  return {
    response: Response.json(stale ? { downgraded, stale } : { downgraded }),
    access: {
      viewerCursors: stale ? current?.viewerCursors : parsed.viewerCursors,
      revision: stale ? current?.revision : parsed.revision,
      revokedAt: pruneRevocations(revokedAt, now),
    },
  };
}

/**
 * The presence a socket may broadcast. A view-only participant shares which
 * file they follow, but their cursor, selection and pointer reach the room
 * only when the host shows everyone's cursors.
 */
export function visiblePresence(
  attachment: AccessAttachment,
  access: CollaborationAccess | undefined
): CollaborationPresence {
  const role = attachment.ticket.role;
  if (role !== 'viewer' || access?.viewerCursors)
    return { ...attachment.presence, role };
  return {
    ...attachment.presence,
    role,
    cursor: null,
    pointer: null,
    selection: null,
  };
}

/** The reply to a dropped edit: the client rebuilds its document from the room. */
export const REJECTED_UPDATE = JSON.stringify({ type: 'rejected' });
