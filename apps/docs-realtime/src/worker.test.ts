import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';

it.each([
  ['ticket', 'service'],
  ['ticket', 'stop'],
  ['service', 'stop'],
] as const)(
  'rejects equal %s and %s Worker secrets at ingress',
  async (left, right) => {
    const { default: worker } = await import('./worker');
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
    const { default: worker } = await import('./worker');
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
