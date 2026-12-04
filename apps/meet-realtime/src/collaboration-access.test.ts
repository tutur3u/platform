import type { CollaborationTicket } from '@tuturuuu/realtime/collaboration/server';
import { describe, expect, it } from 'bun:test';
import {
  applyCollaborationAccess,
  REJECTED_UPDATE,
  visiblePresence,
} from './collaboration-access';

const EDITOR = '00000000-0000-4000-8000-0000000000e1';
const KEPT = '00000000-0000-4000-8000-0000000000e2';

function ticket(
  userId: string,
  role: CollaborationTicket['role'],
  kind: CollaborationTicket['kind'] = 'join'
): CollaborationTicket {
  return {
    aud: 'tuturuuu.collaboration',
    kind,
    roomId: 'meeting:room',
    resourceId: '00000000-0000-4000-8000-0000000000f1',
    ownerId: '00000000-0000-4000-8000-0000000000f2',
    userId,
    resource: 'playground',
    role,
    displayName: 'Person',
    exp: Math.floor(Date.now() / 1000) + 60,
  };
}

function socket(userId: string, role: CollaborationTicket['role']) {
  let attachment = {
    ticket: ticket(userId, role),
    presence: {
      userId: `presence-${userId}`,
      displayName: 'Person',
      connectionId: userId,
      file: 'main.py',
      cursor: { line: 3, column: 2 },
      pointer: { x: 0.5, y: 0.5 },
      selection: null,
    },
  };
  const sent: string[] = [];
  return {
    sent,
    get attachment() {
      return attachment;
    },
    deserializeAttachment: () => attachment,
    serializeAttachment: (value: typeof attachment) => {
      attachment = value;
    },
    send: (message: string) => sent.push(message),
  };
}

function push(body: unknown, role: CollaborationTicket['role'] = 'owner') {
  return {
    request: new Request('https://realtime.test/collaboration/access', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    ticket: ticket(EDITOR, role, 'access'),
  };
}

describe('collaboration access push', () => {
  it('drops a revoked editor to viewer at once and keeps others', async () => {
    const revoked = socket(EDITOR, 'editor');
    const kept = socket(KEPT, 'editor');
    const { request, ticket: signed } = push({
      downgrade: [EDITOR],
      viewerCursors: false,
    });
    const result = await applyCollaborationAccess(request, signed, [
      revoked,
      kept,
    ] as unknown as WebSocket[]);
    expect(await result.response.json()).toEqual({ downgraded: 1 });
    expect(result.access).toEqual({ viewerCursors: false });
    expect(revoked.attachment.ticket.role).toBe('viewer');
    expect(revoked.sent).toEqual([
      JSON.stringify({ type: 'role', role: 'viewer' }),
    ]);
    expect(kept.attachment.ticket.role).toBe('editor');
  });

  it('refuses a push without an owner ticket or with a bad body', async () => {
    const forged = push({ downgrade: [], viewerCursors: true }, 'editor');
    expect(
      (await applyCollaborationAccess(forged.request, forged.ticket, []))
        .response.status
    ).toBe(403);
    const malformed = push({ downgrade: ['not-an-id'], viewerCursors: true });
    expect(
      (await applyCollaborationAccess(malformed.request, malformed.ticket, []))
        .response.status
    ).toBe(400);
  });

  it('never downgrades the owner', async () => {
    const owner = socket(EDITOR, 'owner');
    const { request, ticket: signed } = push({
      downgrade: [EDITOR],
      viewerCursors: false,
    });
    await applyCollaborationAccess(request, signed, [
      owner,
    ] as unknown as WebSocket[]);
    expect(owner.attachment.ticket.role).toBe('owner');
  });
});

describe('viewer presence', () => {
  it('strips a viewer cursor unless the host shows everyone’s cursors', () => {
    const viewer = socket(EDITOR, 'viewer').attachment;
    expect(visiblePresence(viewer, undefined)).toMatchObject({
      file: 'main.py',
      cursor: null,
      pointer: null,
      selection: null,
      role: 'viewer',
    });
    expect(visiblePresence(viewer, { viewerCursors: true })).toMatchObject({
      cursor: { line: 3, column: 2 },
    });
  });

  it('keeps editor and owner cursors', () => {
    expect(
      visiblePresence(socket(EDITOR, 'editor').attachment, undefined)
    ).toMatchObject({ cursor: { line: 3, column: 2 }, role: 'editor' });
  });

  it('answers a dropped edit with a resync signal', () => {
    expect(JSON.parse(REJECTED_UPDATE)).toEqual({ type: 'rejected' });
  });
});
