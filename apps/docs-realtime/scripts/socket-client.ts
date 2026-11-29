import assert from 'node:assert/strict';
import { signRealtimePayload } from '@tuturuuu/realtime/core/token';
import {
  type DocsScope,
  docsRoomKey,
} from '@tuturuuu/realtime/documents/server';

type Payloads = {
  'docs-snapshot': { update: number[]; cursor: number };
  'docs-delta': { update: number[] };
  'docs-ack': { cursor: number };
  'document-checkpoint': { status: string };
};

export function connect(
  scope: DocsScope,
  user: string,
  ttl: number,
  ticketSecret: string,
  origin: string
) {
  const token = signRealtimePayload(
    {
      ...scope,
      aud: 'tuturuuu.docs',
      actor: user,
      role: 'manage_documents',
      exp: Math.floor(Date.now() / 1000) + ttl,
    },
    ticketSecret
  );
  const endpoint = `ws://127.0.0.1:8794/socket/${docsRoomKey(scope)}?token=${token}`;
  const socket = new WebSocket(endpoint, { headers: { Origin: origin } });
  const queue: { event: string; payload: Payloads[keyof Payloads] }[] = [];
  const closed = Promise.withResolvers<number>();
  socket.addEventListener('message', ({ data }) =>
    queue.push(JSON.parse(String(data)))
  );
  socket.addEventListener('close', (event) => closed.resolve(event.code));
  return {
    socket,
    closed: closed.promise,
    async wait<T extends keyof Payloads>(event: T, timeout = 12_000) {
      await until(
        () => queue.some((item) => item.event === event),
        timeout,
        event
      );
      const i = queue.findIndex((frame) => frame.event === event);
      return queue.splice(i, 1)[0]!.payload as Payloads[T];
    },
    change(id: number, update: Uint8Array | number[]) {
      socket.send(
        JSON.stringify({
          type: 'broadcast',
          event: 'docs-update',
          payload: { id, update: Array.from(update) },
        })
      );
    },
  };
}

export async function until(test: () => unknown, ms: number, name: string) {
  const untilAt = Date.now() + ms;
  while (!test()) {
    assert(Date.now() < untilAt, `Timed out waiting for ${name}`);
    await Bun.sleep(40);
  }
}
