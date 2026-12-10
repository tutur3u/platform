import type { CollaborationTicket } from '@tuturuuu/realtime/collaboration/server';
import { describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { serializeJsonHeader } from '../../../packages/realtime/src/core/json-header';
import { signRealtimePayload } from '../../../packages/realtime/src/core/token';
import {
  applyCollaborationAccess as applyAccess,
  readCollaborationAccess,
  type CollaborationAccess,
  effectiveTicket,
  REJECTED_UPDATE,
  ticketAccess,
  visiblePresence,
} from './collaboration-access';

import { CollaborationRoomDurableObject } from './collaboration-room-do';
import { collaborationRequest } from './collaboration-worker';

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
    connectionId: userId,
    windowAt: Date.now(),
    messages: 0,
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
    deserializeAttachment: () => structuredClone(attachment),
    serializeAttachment: (value: typeof attachment) => {
      attachment = structuredClone(value);
    },
    send: (message: string) => sent.push(message),
    close: () => {
      throw new Error('Unexpected WebSocket close');
    },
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

async function applyCollaborationAccess(
  request: Request,
  signed: CollaborationTicket,
  sockets: WebSocket[],
  current?: CollaborationAccess,
  now?: number
) {
  const body = await readCollaborationAccess(request, signed);
  if (body instanceof Response) return { response: body, access: undefined };
  return applyAccess(body, sockets, current, now);
}

describe('collaboration access push', () => {
  it('drops a revoked editor to viewer at once and keeps others', async () => {
    const revoked = socket(EDITOR, 'editor');
    const kept = socket(KEPT, 'editor');
    const { request, ticket: signed } = push({
      downgrade: [EDITOR],
      viewerCursors: false,
      revision: 2,
    });
    const result = await applyCollaborationAccess(request, signed, [
      revoked,
      kept,
    ] as unknown as WebSocket[]);
    expect(await result.response.json()).toEqual({ downgraded: 1 });
    expect(result.access).toMatchObject({ viewerCursors: false, revision: 2 });
    expect(result.access?.revokedAt?.[EDITOR]).toBeNumber();
    expect(revoked.attachment.ticket.role).toBe('viewer');
    expect(revoked.sent).toEqual([
      JSON.stringify({ type: 'role', role: 'viewer' }),
    ]);
    expect(kept.attachment.ticket.role).toBe('editor');
  });

  it('refuses a push without an owner ticket or with a bad body', async () => {
    const forged = push(
      { downgrade: [], viewerCursors: true, revision: 1 },
      'editor'
    );
    expect(
      (await applyCollaborationAccess(forged.request, forged.ticket, []))
        .response.status
    ).toBe(403);
    const malformed = push({
      downgrade: ['not-an-id'],
      viewerCursors: true,
      revision: 1,
    });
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
      revision: 2,
    });
    await applyCollaborationAccess(request, signed, [
      owner,
    ] as unknown as WebSocket[]);
    expect(owner.attachment.ticket.role).toBe('owner');
  });
});

describe('collaboration access handoff', () => {
  it('refuses requests when the room binding is missing', async () => {
    const { request } = push({});
    const response = await collaborationRequest(request, {
      COLLABORATION_ROOM: undefined as unknown as DurableObjectNamespace,
      MEET_REALTIME_TOKEN_SECRET: randomUUID(),
    });
    expect(response.status).toBe(503);
  });

  it('rejects a signed expired ticket before looking up the room', async () => {
    const secret = randomUUID();
    const { request, ticket: owner } = push({});
    const expired = signRealtimePayload({ ...owner, exp: 1 }, secret);
    request.headers.set('Authorization', `Bearer ${expired}`);
    const response = await collaborationRequest(request, {
      COLLABORATION_ROOM: {
        idFromName: () => {
          throw new Error('Expired ticket reached the room namespace');
        },
      } as unknown as DurableObjectNamespace,
      MEET_REALTIME_TOKEN_SECRET: secret,
    });
    expect(response.status).toBe(401);
  });

  it('checks the internal ticket before persisting a revocation', async () => {
    const { ticket: owner } = push({});
    const writes = new Map<string, unknown>();
    const state = {
      storage: {
        get: async (key: string) => (key === 'metadata' ? owner : undefined),
        put: async (key: string, value: unknown) => {
          writes.set(key, structuredClone(value));
        },
      },
      getWebSockets: () => [],
      blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    } as unknown as DurableObjectState;
    const room = new CollaborationRoomDurableObject(state, {
      COLLABORATION_ROOM: {} as DurableObjectNamespace,
      MEET_REALTIME_TOKEN_SECRET: randomUUID(),
    });
    for (const [credential, status] of [
      [null, 401],
      [{ ...owner, exp: 1 }, 401],
      [{ ...owner, roomId: 'other-room' }, 403],
    ] as const) {
      const { request } = push({ viewerCursors: true });
      if (credential)
        request.headers.set(
          'x-collaboration-ticket',
          serializeJsonHeader(credential)
        );
      expect((await room.fetch(request)).status).toBe(status);
    }
    expect(writes.size).toBe(0);

    const { request } = push({
      downgrade: [EDITOR],
      viewerCursors: false,
      revision: 2,
    });
    request.headers.set('x-collaboration-ticket', serializeJsonHeader(owner));
    expect((await room.fetch(request)).status).toBe(200);
    expect(writes.get('metadata')).toMatchObject({
      access: {
        revision: 2,
        viewerCursors: false,
        revokedAt: { [EDITOR]: expect.any(Number) },
      },
    });
  });
});

function policyBody(
  revision: number,
  downgrade: string[],
  viewerCursors: boolean
) {
  return JSON.stringify({ downgrade, viewerCursors, revision });
}

function accessRoom(
  put: (key: string, value: { access: CollaborationAccess }) => Promise<void>,
  onAccept?: (accepted: ReturnType<typeof socket>) => void
) {
  const owner = ticket(EDITOR, 'owner', 'access');
  const secret = randomUUID();
  const sockets: ReturnType<typeof socket>[] = [];
  const room = new CollaborationRoomDurableObject(
    {
      storage: {
        get: async (key: string) => (key === 'metadata' ? owner : undefined),
        put,
        getAlarm: async () => 1,
      },
      getWebSockets: () => [...sockets],
      acceptWebSocket: (accepted: ReturnType<typeof socket>) => {
        onAccept?.(accepted);
        sockets.push(accepted);
      },
      blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    } as unknown as DurableObjectState,
    {
      COLLABORATION_ROOM: {} as DurableObjectNamespace,
      MEET_REALTIME_TOKEN_SECRET: secret,
    }
  );
  function message(target: ReturnType<typeof socket>, message: unknown) {
    return room.webSocketMessage(
      target as unknown as WebSocket,
      JSON.stringify(message)
    );
  }
  return {
    sockets,
    message,
    join(joinTicket: CollaborationTicket) {
      return room.fetch(
        new Request('https://realtime.test/collaboration', {
          headers: {
            Upgrade: 'websocket',
            'x-collaboration-ticket': serializeJsonHeader(joinTicket),
          },
        })
      );
    },
    refresh(
      target: ReturnType<typeof socket>,
      joinTicket: CollaborationTicket
    ) {
      return message(target, {
        type: 'authenticate',
        token: signRealtimePayload(joinTicket, secret),
      });
    },
    push(body?: BodyInit) {
      return room.fetch(
        new Request('https://realtime.test/collaboration/access', {
          method: 'POST',
          headers: { 'x-collaboration-ticket': serializeJsonHeader(owner) },
          body,
        })
      );
    },
  };
}

describe('concurrent collaboration access pushes', () => {
  it('serializes overlapping writes and persists both revocations', async () => {
    const firstWrite = Promise.withResolvers<void>();
    const finishWrite = Promise.withResolvers<void>();
    const writes: CollaborationAccess[] = [];
    let started = 0;
    const room = accessRoom(async (_key, { access }) => {
      const snapshot = structuredClone(access);
      if (++started === 1) {
        firstWrite.resolve();
        await finishWrite.promise;
      }
      writes.push(snapshot);
    });
    const first = room.push(policyBody(1, [EDITOR], true));
    await firstWrite.promise;
    const second = room.push(policyBody(2, [KEPT], false));
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(started).toBe(1);
    } finally {
      finishWrite.resolve();
      await Promise.all([first, second]);
    }
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual({
      revision: 2,
      viewerCursors: false,
      revokedAt: { [EDITOR]: expect.any(Number), [KEPT]: expect.any(Number) },
    });
  });

  it('demotes an editor socket admitted while the access body is being read', async () => {
    const reading = Promise.withResolvers<void>();
    const joined = Promise.withResolvers<void>();
    const writes: CollaborationAccess[] = [];
    const room = accessRoom(async (_key, { access }) => {
      writes.push(structuredClone(access));
    });
    const editor = socket(EDITOR, 'editor');
    const pending = room.push(
      new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            reading.resolve();
            await joined.promise;
            controller.enqueue(
              new TextEncoder().encode(policyBody(2, [EDITOR], false))
            );
            controller.close();
          },
        },
        { highWaterMark: 0 }
      )
    );
    await reading.promise;
    try {
      room.sockets.push(editor);
      const newer = await room.push(policyBody(3, [KEPT], true));
      expect(newer.status).toBe(200);
    } finally {
      joined.resolve();
    }
    expect(await (await pending).json()).toEqual({
      downgraded: 1,
      stale: true,
    });
    expect(editor.attachment.ticket.role).toBe('viewer');
    expect(writes.at(-1)).toEqual({
      revision: 3,
      viewerCursors: true,
      revokedAt: { [EDITOR]: expect.any(Number), [KEPT]: expect.any(Number) },
    });
  });
});

function roomWithPendingTicketPolicy(
  onAccept?: (accepted: ReturnType<typeof socket>) => void
) {
  const policyWrite = Promise.withResolvers<void>();
  const finishPolicy = Promise.withResolvers<void>();
  const room = accessRoom(async (_key, { access }) => {
    if (access.revision === 1) {
      policyWrite.resolve();
      await finishPolicy.promise;
    }
  }, onAccept);
  const editorTicket = {
    ...ticket(EDITOR, 'editor'),
    viewerCursors: true,
    accessRevision: 1,
    iat: Date.now(),
  };
  return {
    room,
    editorTicket,
    async revokeDuringPolicyWrite() {
      try {
        await policyWrite.promise;
        return await (await room.push(policyBody(2, [EDITOR], false))).json();
      } finally {
        finishPolicy.resolve();
      }
    },
  };
}

describe('collaboration ticket acceptance during revocation', () => {
  it('accepts a join as viewer after a concurrent revocation during its policy write', async () => {
    const acceptedRoles: string[] = [];
    const { room, editorTicket, revokeDuringPolicyWrite } =
      roomWithPendingTicketPolicy((accepted) => {
        acceptedRoles.push(accepted.attachment.ticket.role);
      });
    const editor = socket(EDITOR, 'editor');
    const nativePair = Object.getOwnPropertyDescriptor(
      globalThis,
      'WebSocketPair'
    );
    const NativeResponse = globalThis.Response;
    Object.defineProperty(globalThis, 'WebSocketPair', {
      configurable: true,
      value: class {
        0 = socket(EDITOR, 'editor');
        1 = editor;
      },
    });
    // Bun's Response does not support the Worker-only 101 upgrade response.
    globalThis.Response = class extends NativeResponse {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        super(body, init?.status === 101 ? { ...init, status: 200 } : init);
      }
    };
    try {
      const joining = room.join(editorTicket);
      expect(await revokeDuringPolicyWrite()).toEqual({ downgraded: 0 });
      expect((await joining).ok).toBe(true);
      expect(acceptedRoles).toEqual(['viewer']);
      await room.message(editor, { type: 'update', update: 'AA==' });
      expect(editor.sent).toContain(REJECTED_UPDATE);
    } finally {
      globalThis.Response = NativeResponse;
      if (nativePair)
        Object.defineProperty(globalThis, 'WebSocketPair', nativePair);
      else Reflect.deleteProperty(globalThis, 'WebSocketPair');
    }
  });

  it('keeps a live editor demoted when its pending refresh finishes', async () => {
    const { room, editorTicket, revokeDuringPolicyWrite } =
      roomWithPendingTicketPolicy();
    const editor = socket(EDITOR, 'editor');
    room.sockets.push(editor);

    const refreshing = room.refresh(editor, editorTicket);
    expect(await revokeDuringPolicyWrite()).toEqual({ downgraded: 1 });
    await refreshing;
    expect(editor.attachment.ticket.role).toBe('viewer');
    await room.message(editor, { type: 'update', update: 'AA==' });
    expect(editor.sent).toContain(REJECTED_UPDATE);
  });
});

it('applies the next push after a failed access write', async () => {
  const diskError = new Error('Injected storage write error');
  const writes: CollaborationAccess[] = [];
  const room = accessRoom(async (_key, { access }) => {
    if (access.revision === 1) throw diskError;
    writes.push(structuredClone(access));
  });
  const editor = socket(EDITOR, 'editor');
  room.sockets.push(editor);

  await expect(room.push(policyBody(1, [], true))).rejects.toBe(diskError);
  const next = await room.push(policyBody(2, [EDITOR], false));
  expect(next.status).toBe(200);
  expect(await next.json()).toEqual({ downgraded: 1 });
  expect(editor.attachment.ticket.role).toBe('viewer');
  expect(writes).toMatchObject([{ revision: 2, viewerCursors: false }]);
});

it('returns 400 for an access push without a body', async () => {
  const room = accessRoom(async () => {
    throw new Error('An empty push cannot write access state');
  });
  expect((await room.push()).status).toBe(400);
});

it('accepts an 8192-byte access body and rejects 8193 bytes', async () => {
  const room = accessRoom(async () => {});
  const body = policyBody(1, [], true);
  expect((await room.push(body.padEnd(8192))).status).toBe(200);
  expect((await room.push(body.padEnd(8193))).status).toBe(413);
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

describe('ordering and replay', () => {
  it('keeps the newer cursor switch but still demotes on a stale push', async () => {
    // A revoke at revision 3 lands after a cursor toggle at revision 4.
    const editor = socket(EDITOR, 'editor');
    const { request, ticket: signed } = push({
      downgrade: [EDITOR],
      viewerCursors: false,
      revision: 3,
    });
    const result = await applyCollaborationAccess(
      request,
      signed,
      [editor] as unknown as WebSocket[],
      { viewerCursors: true, revision: 4 },
      1_000
    );
    expect(await result.response.json()).toEqual({
      downgraded: 1,
      stale: true,
    });
    expect(editor.attachment.ticket.role).toBe('viewer');
    expect(result.access).toEqual({
      viewerCursors: true,
      revision: 4,
      revokedAt: { [EDITOR]: 1_000 },
    });
    expect(effectiveTicket(ticket(EDITOR, 'editor'), result.access).role).toBe(
      'viewer'
    );
  });

  it('reads a push without a revision as revision 0', async () => {
    const { request, ticket: signed } = push({
      downgrade: [EDITOR],
      viewerCursors: true,
    });
    const result = await applyCollaborationAccess(request, signed, []);
    expect(result.response.status).toBe(200);
    expect(result.access).toMatchObject({ viewerCursors: true, revision: 0 });
  });

  it('turns a cached editor ticket issued before a revocation into viewer', async () => {
    const { request, ticket: signed } = push({
      downgrade: [EDITOR],
      viewerCursors: false,
      revision: 4,
    });
    const revokedAt = 1_000_000;
    const { access } = await applyCollaborationAccess(
      request,
      signed,
      [],
      undefined,
      revokedAt
    );
    const cached = { ...ticket(EDITOR, 'editor'), iat: revokedAt - 5_000 };
    expect(effectiveTicket(cached, access).role).toBe('viewer');
    expect(effectiveTicket({ ...cached, iat: revokedAt }, access).role).toBe(
      'viewer'
    );
    // A ticket without an issue time is treated as older than the revocation.
    expect(effectiveTicket(ticket(EDITOR, 'editor'), access).role).toBe(
      'viewer'
    );
    // A grant after the revocation mints a newer ticket that keeps edit.
    const regranted = { ...ticket(EDITOR, 'editor'), iat: revokedAt + 1 };
    expect(effectiveTicket(regranted, access).role).toBe('editor');
    expect(effectiveTicket(ticket(KEPT, 'editor'), access).role).toBe('editor');
  });

  it('forgets revocations after the longest ticket lifetime', async () => {
    const first = push({
      downgrade: [EDITOR],
      viewerCursors: false,
      revision: 1,
    });
    const { access } = await applyCollaborationAccess(
      first.request,
      first.ticket,
      [],
      undefined,
      1_000
    );
    const later = push({ downgrade: [], viewerCursors: false, revision: 2 });
    const next = await applyCollaborationAccess(
      later.request,
      later.ticket,
      [],
      access,
      1_000 + 121_000
    );
    expect(next.access?.revokedAt).toEqual({});
  });

  it('refuses an oversize push before reading it', async () => {
    const { ticket: signed } = push({});
    const request = new Request('https://realtime.test/collaboration/access', {
      method: 'POST',
      headers: { 'Content-Length': '9000' },
      body: 'x',
    });
    expect(
      (await applyCollaborationAccess(request, signed, [])).response.status
    ).toBe(413);
  });

  it.each([undefined, '1'])(
    'stops reading an oversize stream with Content-Length %s',
    async (length) => {
      const { ticket: signed } = push({});
      const chunk = new TextEncoder().encode('é'.repeat(2049));
      let pulls = 0;
      let cancelled = false;
      const request = new Request(
        'https://realtime.test/collaboration/access',
        {
          method: 'POST',
          headers: length ? { 'Content-Length': length } : {},
          body: new ReadableStream<Uint8Array>(
            {
              pull(controller) {
                if (++pulls <= 2) controller.enqueue(chunk);
                else controller.close();
              },
              cancel() {
                cancelled = true;
              },
            },
            { highWaterMark: 0 }
          ),
        }
      );
      expect(request.headers.get('Content-Length')).toBe(length ?? null);
      const response = await readCollaborationAccess(request, signed);
      expect(response).toBeInstanceOf(Response);
      expect((response as Response).status).toBe(413);
      expect(pulls).toBe(2);
      expect(cancelled).toBe(true);
    }
  );
});

describe('policy carried by seed and join tickets', () => {
  it('starts a new room with the ticket cursor switch', () => {
    expect(
      ticketAccess(undefined, {
        ...ticket(EDITOR, 'owner', 'seed'),
        viewerCursors: true,
        accessRevision: 7,
      })
    ).toEqual({ viewerCursors: true, revision: 7 });
    expect(
      ticketAccess(undefined, ticket(EDITOR, 'owner', 'seed'))
    ).toBeUndefined();
  });

  it('lets a newer join ticket update the switch but never an older one', () => {
    const stored = { viewerCursors: false, revision: 5, revokedAt: { a: 1 } };
    expect(
      ticketAccess(stored, {
        ...ticket(EDITOR, 'viewer'),
        viewerCursors: true,
        accessRevision: 6,
      })
    ).toEqual({ viewerCursors: true, revision: 6, revokedAt: { a: 1 } });
    expect(
      ticketAccess(stored, {
        ...ticket(EDITOR, 'viewer'),
        viewerCursors: true,
        accessRevision: 4,
      })
    ).toBe(stored);
  });
});
