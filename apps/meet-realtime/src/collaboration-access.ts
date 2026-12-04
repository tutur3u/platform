import {
  type CollaborationPresence,
  type CollaborationTicket,
  collaborationAccessBody,
} from '@tuturuuu/realtime/collaboration/server';

type AccessAttachment = {
  ticket: CollaborationTicket;
  presence: CollaborationPresence;
};

/** The room-wide policy the Durable Object keeps beside its metadata. */
export type CollaborationAccess = { viewerCursors?: boolean };

/**
 * Applies a signed server push. Sockets of revoked editors drop to viewer at
 * once instead of at their next ticket refresh; a later refresh can only
 * restore edit when the Meet API mints an editor ticket again.
 */
export async function applyCollaborationAccess(
  request: Request,
  ticket: CollaborationTicket,
  sockets: WebSocket[]
): Promise<{ response: Response; access?: CollaborationAccess }> {
  if (request.method !== 'POST' || ticket.role !== 'owner')
    return { response: new Response(null, { status: 403 }) };
  const raw = await request.text();
  if (raw.length > 8192)
    return { response: new Response(null, { status: 413 }) };
  let parsed: { downgrade: string[]; viewerCursors: boolean };
  try {
    parsed = collaborationAccessBody.parse(JSON.parse(raw));
  } catch {
    return { response: new Response(null, { status: 400 }) };
  }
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
    response: Response.json({ downgraded }),
    access: { viewerCursors: parsed.viewerCursors },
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
