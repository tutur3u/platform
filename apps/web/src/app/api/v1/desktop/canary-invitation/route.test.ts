import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const api = vi.hoisted(() => ({
  user: { id: '' },
  rpc: vi.fn(),
  options: undefined as unknown,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (request: NextRequest, context: unknown) => unknown,
    options: unknown
  ) => {
    api.options = options;
    return (request: NextRequest) => handler(request, { user: api.user });
  },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: (name: string) =>
      name === 'private' ? { rpc: api.rpc } : undefined,
  }),
  createClient: vi.fn(),
}));

const origin = 'https://tuturuuu.com';
const id = randomUUID();

async function send(
  body: unknown,
  headers: Record<string, string> = { origin }
) {
  const response = await POST(
    new NextRequest(`${origin}/api/v1/desktop/canary-invitation`, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', 'true');
  api.user = { id: randomUUID() };
  api.rpc.mockReset().mockResolvedValue({ data: true, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Canary invitation answer', () => {
  it.each([
    ['accept', 'canary_accept', 'accepted'],
    ['leave', 'canary_leave', 'left'],
  ])('saves the own answer only (%s)', async (action, name, outcome) => {
    expect(await send({ action, id })).toEqual({
      status: 200,
      body: { outcome },
    });
    expect(api.rpc.mock.calls).toEqual([
      [name, { p_user_id: api.user.id, p_id: id }],
    ]);
  });

  it('says when the invitation is not open for this account', async () => {
    api.rpc.mockResolvedValue({ data: false, error: null });
    expect((await send({ action: 'accept', id })).status).toBe(409);
  });

  it('asks the database nothing for a refused request', async () => {
    const good = { action: 'accept', id };
    expect((await send(good, {})).status).toBe(403);
    for (const other of ['https://example.test', 'null'])
      expect((await send(good, { origin: other })).status).toBe(403);
    expect(
      (await send(good, { origin, 'sec-fetch-site': 'same-site' })).status
    ).toBe(403);
    for (const body of [
      '{',
      {},
      { action: 'invite', id },
      { action: 'accept', id: '1' },
      { ...good, userId: randomUUID() },
    ])
      expect((await send(body)).status).toBe(400);
    vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', 'false');
    expect((await send(good)).status).toBe(404);
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it('allows withdrawal with the flag off and still requires the same origin', async () => {
    vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', '');
    expect((await send({ action: 'leave', id }, {})).status).toBe(403);
    expect(await send({ action: 'leave', id })).toEqual({
      status: 200,
      body: { outcome: 'left' },
    });
    expect(api.rpc.mock.calls).toEqual([
      ['canary_leave', { p_user_id: api.user.id, p_id: id }],
    ]);
  });

  it('reports a failed save without details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    api.rpc.mockResolvedValue({ data: null, error: { message: 'private' } });
    for (const action of ['accept', 'leave'])
      expect(await send({ action, id })).toEqual({
        status: 503,
        body: { error: 'Try again later' },
      });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('keeps the limits on size and rate', () => {
    expect(api.options).toEqual({
      maxPayloadSize: 1024,
      rateLimit: { windowMs: 60_000, maxRequests: 20 },
    });
  });
});
