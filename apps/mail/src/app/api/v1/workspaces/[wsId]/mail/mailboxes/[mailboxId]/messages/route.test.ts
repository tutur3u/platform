import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mail/repository', () => ({ sendMailMessage: send }));
vi.mock('@/lib/mail/route-utils', () => ({
  parseJsonBody: async () => ({ ok: true, data: {} }),
  withMailContext: (
    _req: unknown,
    _ws: unknown,
    fn: (ctx: unknown) => unknown
  ) => fn({}),
}));
import { POST } from './route';
it.each([
  ['failed', 422],
  ['sending', 409],
  ['sent', 200],
] as const)('only confirms a sent message (%s)', async (status, expected) => {
  send.mockResolvedValueOnce({ status });
  const response = await POST(
    new NextRequest('https://mail.example.test/messages', { method: 'POST' }),
    { params: Promise.resolve({ wsId: 'team', mailboxId: 'box' }) }
  );
  expect(response.status).toBe(expected);
  if (status === 'failed')
    expect(await response.json()).toMatchObject({
      code: 'MAIL_DELIVERY_REJECTED',
    });
});
