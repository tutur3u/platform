import { verifyRealtimePayload } from '@tuturuuu/realtime/core/token';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  admin: vi.fn(),
  authorize: vi.fn(),
  billSplitAllowed: vi.fn(),
  billSplitEnabled: vi.fn(),
  capturedOptions: undefined as unknown,
  rpc: vi.fn(),
  signedIn: true,
  user: {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'member@example.test',
    user_metadata: { full_name: 'Member' },
  },
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: state.admin,
}));

vi.mock('@/app/api/v1/workspaces/[wsId]/finance/bill-splits/access', () => ({
  authorize: state.authorize,
}));

vi.mock('@/lib/finance/bill-splits/realtime', async (original) => {
  const actual =
    await original<typeof import('@/lib/finance/bill-splits/realtime')>();
  return {
    ...actual,
    billSplitRealtimeEnabled: state.billSplitEnabled,
    billSplitRealtimeAllowed: state.billSplitAllowed,
  };
});

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (...args: unknown[]) => Promise<Response>,
    options?: unknown
  ) => {
    state.capturedOptions = options;
    return async (request: NextRequest) => {
      if (!state.signedIn) {
        return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
      }
      const maxPayloadSize = (
        options as { maxPayloadSize?: number } | undefined
      )?.maxPayloadSize;
      if (maxPayloadSize) {
        const raw = await request.clone().text();
        if (new TextEncoder().encode(raw).length > maxPayloadSize) {
          return NextResponse.json(
            { error: 'Payload Too Large' },
            { status: 413 }
          );
        }
      }
      return handler(request, { user: state.user, supabase: {} }, undefined);
    };
  },
}));

import { POST } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const SPLIT_ID = '33333333-3333-4333-8333-333333333333';
const SECRET = 'synthetic-realtime-secret-32-bytes';

function makeReq(body: string) {
  return new NextRequest('https://example.test/api/v1/realtime/channels', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
}

describe('Realtime channels join token route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', SECRET);
    vi.stubEnv(
      'CLOUDFLARE_CHANNELS_URL',
      'wss://meet-realtime.tuturuuu.com/channels'
    );
    state.signedIn = true;
    state.billSplitEnabled.mockReturnValue(true);
    state.billSplitAllowed.mockResolvedValue(true);
    state.authorize.mockResolvedValue({ wsId: WS_ID, actorId: state.user.id });
    state.admin.mockResolvedValue({ schema: () => ({ rpc: state.rpc }) });
    state.rpc.mockResolvedValue({ data: 'editor', error: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('configures bounded payload size and returns 401 when signed out without touching admin client', async () => {
    expect(state.capturedOptions).toMatchObject({ maxPayloadSize: 1024 });

    state.signedIn = false;
    const res = await POST(
      makeReq(JSON.stringify({ topic: `board:${WS_ID}` })),
      { params: Promise.resolve({}) }
    );
    expect(res.status).toBe(401);
    expect(state.admin).not.toHaveBeenCalled();
    expect(state.authorize).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON, invalid topics, oversized bodies, and unexpected fields', async () => {
    const badJson = await POST(makeReq('{invalid'), {
      params: Promise.resolve({}),
    });
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ error: 'Invalid request' });

    const badTopic = await POST(
      makeReq(JSON.stringify({ topic: '../secret/channel?x=1' })),
      { params: Promise.resolve({}) }
    );
    expect(badTopic.status).toBe(400);
    expect(await badTopic.json()).toEqual({ error: 'Invalid topic' });

    const extraField = await POST(
      makeReq(JSON.stringify({ topic: `board:${WS_ID}`, role: 'editor' })),
      { params: Promise.resolve({}) }
    );
    expect(extraField.status).toBe(400);
    expect(await extraField.json()).toEqual({ error: 'Invalid topic' });

    const oversized = await POST(
      makeReq(JSON.stringify({ topic: 'a'.repeat(1200) })),
      { params: Promise.resolve({}) }
    );
    expect(oversized.status).toBe(413);

    expect(state.admin).not.toHaveBeenCalled();
  });

  it('enforces workspace membership, permission, and cross-workspace isolation on finance bill-split topics', async () => {
    const topic = `finance-bill-split:${WS_ID}:${SPLIT_ID}`;

    state.authorize.mockResolvedValueOnce({
      response: NextResponse.json({ message: 'Not found' }, { status: 404 }),
    });
    const nonMember = await POST(makeReq(JSON.stringify({ topic })), {
      params: Promise.resolve({}),
    });
    expect(nonMember.status).toBe(404);

    state.authorize.mockResolvedValueOnce({
      response: NextResponse.json(
        { message: 'Insufficient permissions' },
        { status: 403 }
      ),
    });
    const noPerm = await POST(makeReq(JSON.stringify({ topic })), {
      params: Promise.resolve({}),
    });
    expect(noPerm.status).toBe(403);

    // Cross-workspace mismatch: authorize resolves a different workspace than the topic
    state.authorize.mockResolvedValueOnce({
      wsId: OTHER_WS_ID,
      actorId: state.user.id,
    });
    const crossWs = await POST(makeReq(JSON.stringify({ topic })), {
      params: Promise.resolve({}),
    });
    expect(crossWs.status).toBe(503);
    expect(await crossWs.json()).toEqual({ error: 'Realtime unavailable' });

    // Split does not belong to actor/workspace -> empty read_finance_bill_splits result -> 403
    state.rpc.mockResolvedValueOnce({ data: [], error: null });
    const foreignSplit = await POST(makeReq(JSON.stringify({ topic })), {
      params: Promise.resolve({}),
    });
    expect(foreignSplit.status).toBe(403);
    expect(await foreignSplit.json()).toEqual({ error: 'Access denied' });
  });

  it('denies unauthorized private channel roles and hides backend errors', async () => {
    state.rpc.mockResolvedValueOnce({ data: null, error: null });
    const denied = await POST(
      makeReq(JSON.stringify({ topic: `board:${OTHER_WS_ID}` })),
      { params: Promise.resolve({}) }
    );
    expect(denied.status).toBe(403);
    expect(denied.headers.get('cache-control')).toBe('private, no-store');
    expect(await denied.json()).toEqual({ error: 'Access denied' });

    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'private.cloudflare_channel_role internal SQL stack' },
    });
    const failed = await POST(
      makeReq(JSON.stringify({ topic: `board:${WS_ID}` })),
      { params: Promise.resolve({}) }
    );
    expect(failed.status).toBe(503);
    const failedBody = await failed.json();
    expect(failedBody).toEqual({ error: 'Realtime unavailable' });
    expect(JSON.stringify(failedBody)).not.toContain('SQL');
  });

  it('mints a signed viewer token for authorized finance bill-split topics and editor token for general channels', async () => {
    const splitTopic = `finance-bill-split:${WS_ID}:${SPLIT_ID}`;
    state.rpc.mockResolvedValueOnce({ data: [{ id: SPLIT_ID }], error: null });

    const splitRes = await POST(
      makeReq(JSON.stringify({ topic: splitTopic })),
      { params: Promise.resolve({}) }
    );
    expect(splitRes.status).toBe(200);
    expect(splitRes.headers.get('cache-control')).toBe('private, no-store');
    expect(splitRes.headers.get('x-content-type-options')).toBe('nosniff');

    const splitBody = (await splitRes.json()) as {
      endpoint: string;
      role: string;
      token: string;
      user: typeof state.user;
    };
    expect(splitBody).toEqual({
      endpoint: 'wss://meet-realtime.tuturuuu.com/channels',
      role: 'viewer',
      token: expect.any(String),
      user: state.user,
    });
    expect(verifyRealtimePayload(splitBody.token, SECRET)).toEqual({
      aud: 'tuturuuu.channels',
      kind: 'join',
      topic: splitTopic,
      userId: state.user.id,
      role: 'viewer',
      exp: expect.any(Number),
    });
    expect(state.authorize).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({ user: state.user }),
      WS_ID,
      'view_transactions'
    );

    const boardTopic = `board:${WS_ID}`;
    state.rpc.mockResolvedValueOnce({ data: 'editor', error: null });
    const boardRes = await POST(
      makeReq(JSON.stringify({ topic: boardTopic })),
      { params: Promise.resolve({}) }
    );
    expect(boardRes.status).toBe(200);
    const boardBody = (await boardRes.json()) as {
      endpoint: string;
      role: string;
      token: string;
      user: typeof state.user;
    };
    expect(boardBody.role).toBe('editor');
    expect(verifyRealtimePayload(boardBody.token, SECRET)).toMatchObject({
      aud: 'tuturuuu.channels',
      kind: 'join',
      topic: boardTopic,
      userId: state.user.id,
      role: 'editor',
    });
    expect(state.rpc).toHaveBeenCalledWith('cloudflare_channel_role', {
      p_actor: state.user.id,
      p_topic: boardTopic,
    });
  });
});
