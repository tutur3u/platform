import { randomUUID } from 'node:crypto';
import { signRealtimePayload } from '@tuturuuu/realtime/core/token';
import { docsRoomKey } from '@tuturuuu/realtime/documents/server';
import { expect, it, vi } from 'vitest';
import type { Env } from './service';
import worker from './worker';

it.each([
  ['ticket', 'service'],
  ['ticket', 'stop'],
  ['service', 'stop'],
] as const)(
  'rejects equal %s and %s Worker secrets at ingress',
  async (left, right) => {
    const keys = {
      ticket: randomUUID(),
      service: randomUUID(),
      stop: randomUUID(),
    };
    keys[right] = ` ${keys[left]} `;
    const response = await worker.fetch(new Request('https://docs.example/'), {
      DOCS_REALTIME_TICKET_SECRET: keys.ticket,
      DOCS_REALTIME_SERVICE_SECRET: keys.service,
      DOCS_REALTIME_STOP_SECRET: keys.stop,
      DOCS_ROOM: {} as never,
    });
    expect(response.status).toBe(503);
  }
);

it.each([
  ['disabled', 'false'],
  ['enabled for other documents', 'true'],
] as const)(
  'authenticates sockets before revealing a %s pilot',
  async (_label, enabled) => {
    const env = {
      DOCS_REALTIME_TICKET_SECRET: randomUUID(),
      DOCS_REALTIME_SERVICE_SECRET: randomUUID(),
      DOCS_REALTIME_STOP_SECRET: randomUUID(),
      DOCS_REALTIME_ENABLED: enabled,
      DOCS_REALTIME_DOCUMENT_IDS: randomUUID(),
      DOCS_REALTIME_ORIGIN: 'https://tuturuuu.com',
      DOCS_ROOM: {} as never,
    };
    const path = `/socket/${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    const plain = await worker.fetch(
      new Request(`https://docs.example${path}`),
      env
    );
    expect(plain.status).toBe(426);
    const forged = await worker.fetch(
      new Request(`https://docs.example${path}?token=forged`, {
        headers: { Upgrade: 'websocket', Origin: 'https://tuturuuu.com' },
      }),
      env
    );
    expect(forged.status).toBe(401);
  }
);

function pilot(enabled: boolean) {
  const scope = {
    workspace: randomUUID(),
    document: randomUUID(),
    epoch: randomUUID(),
  };
  const other = { ...scope, document: randomUUID() };
  const roomFetch = vi.fn(async () => new Response(null, { status: 204 }));
  const idFromName = vi.fn((name: string) => name);
  const env = {
    DOCS_REALTIME_TICKET_SECRET: randomUUID(),
    DOCS_REALTIME_SERVICE_SECRET: randomUUID(),
    DOCS_REALTIME_STOP_SECRET: randomUUID(),
    DOCS_REALTIME_ENABLED: String(enabled),
    DOCS_REALTIME_DOCUMENT_IDS: [scope.document, other.document].join(','),
    DOCS_REALTIME_ORIGIN: 'https://web.example',
    DOCS_ROOM: {
      idFromName,
      get: () => ({ fetch: roomFetch }),
    } as unknown as DurableObjectNamespace,
  } satisfies Env;
  const exp = Math.floor(Date.now() / 1000) + 30;
  const ticket = signRealtimePayload(
    {
      ...scope,
      aud: 'tuturuuu.docs',
      actor: randomUUID(),
      role: 'manage_documents',
      exp,
    },
    env.DOCS_REALTIME_TICKET_SECRET
  );

  return {
    scope,
    other,
    roomFetch,
    idFromName,
    socket(target = scope) {
      const url = new URL(
        `https://worker.example/socket/${docsRoomKey(target)}`
      );
      url.searchParams.set('token', ticket);
      return worker.fetch(
        new Request(url, {
          headers: { Upgrade: 'websocket', Origin: env.DOCS_REALTIME_ORIGIN },
        }),
        env
      );
    },
    initialize() {
      const authorization = signRealtimePayload(
        {
          ...scope,
          aud: 'tuturuuu.docs.service',
          operation: 'initialize',
          exp,
        },
        env.DOCS_REALTIME_SERVICE_SECRET
      );
      return worker.fetch(
        new Request(`https://worker.example/initialize/${docsRoomKey(scope)}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authorization}` },
        }),
        env
      );
    },
  };
}

it('refuses a valid join ticket for a different allowlisted document', async () => {
  const { socket, other, scope, idFromName, roomFetch } = pilot(true);

  expect((await socket(other)).status).toBe(401);
  expect(idFromName).not.toHaveBeenCalled();
  expect(roomFetch).not.toHaveBeenCalled();

  expect((await socket()).status).toBe(204);
  expect(idFromName).toHaveBeenCalledExactlyOnceWith(docsRoomKey(scope));
  expect(roomFetch).toHaveBeenCalledOnce();
});

it.each([false, true])(
  'gates authenticated socket and initialize ingress when enabled is %s',
  async (enabled) => {
    const { socket, initialize, idFromName, roomFetch, scope } = pilot(enabled);

    expect((await initialize()).status).toBe(enabled ? 204 : 404);
    expect((await socket()).status).toBe(enabled ? 204 : 404);
    expect(idFromName.mock.calls).toEqual(
      enabled ? [[docsRoomKey(scope)], [docsRoomKey(scope)]] : []
    );
    expect(roomFetch).toHaveBeenCalledTimes(enabled ? 2 : 0);
  }
);
