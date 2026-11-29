import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  connection: vi.fn(),
  consent: vi.fn(),
  list: vi.fn(),
  member: vi.fn(),
  normalize: vi.fn(),
  remember: vi.fn(),
  search: vi.fn(),
}));

vi.mock('@tuturuuu/utils/ai-data-consent-store', () => ({
  AI_DATA_CONSENT_POLICY_VERSION: 'synthetic-policy',
  lookupAiDataConsent: mocks.consent,
}));

vi.mock('@tuturuuu/ai/memory', () => ({
  AI_MEMORY_PRODUCTS: ['mira', 'memories'],
  listAiMemories: mocks.list,
  rememberAiMemory: mocks.remember,
  resolveAiMemoryScope: (scope: unknown) => scope,
  searchAiMemories: mocks.search,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: mocks.client,
}));

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async (client: { user: unknown }) => ({
    user: client.user,
  }),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalize,
  verifyWorkspaceMembershipType: mocks.member,
}));

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: mocks.connection,
}));

import { GET, HEAD, POST } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const params = { params: Promise.resolve({ wsId: 'personal' }) };

function makeRequest(
  method: 'GET' | 'POST' | 'HEAD',
  {
    auth = 'Bearer synthetic-valid',
    body,
    query = '',
  }: { auth?: string; body?: string; query?: string } = {}
) {
  const headers: Record<string, string> = {};
  if (auth) headers.authorization = auth;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest(
    `https://example.test/api/v1/workspaces/personal/ai/memory/items${query}`,
    { method, headers, body }
  );
}

describe('Workspace AI memory items route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.client.mockImplementation(async (request: Request) => ({
      user:
        request.headers.get('authorization') === 'Bearer synthetic-valid' ||
        request.headers.get('cookie') === 'session=synthetic-valid'
          ? { id: ACTOR_ID }
          : null,
    }));
    mocks.normalize.mockResolvedValue(WS_ID);
    mocks.member.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    mocks.consent.mockResolvedValue(true);
    mocks.list.mockResolvedValue({
      ok: true,
      value: [{ id: 'mem-1', value: 'Prefers concise answers' }],
    });
    mocks.search.mockResolvedValue({
      ok: true,
      value: [{ id: 'mem-2', value: 'Matched memory' }],
    });
    mocks.remember.mockResolvedValue({
      ok: true,
      skipped: false,
      value: { id: 'mem-3', value: 'Saved note' },
    });
  });

  it.each(['GET', 'POST', 'HEAD'] as const)(
    'returns 401 when signed out on %s without touching membership or memory stores',
    async (method) => {
      const req = makeRequest(method, {
        auth: 'Bearer invalid',
        body: method === 'POST' ? JSON.stringify({ value: 'note' }) : undefined,
      });
      const res =
        method === 'GET'
          ? await GET(req, params)
          : method === 'POST'
            ? await POST(req, params)
            : await HEAD(req, params);

      expect(res.status).toBe(401);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      if (method !== 'HEAD') {
        expect(await res.json()).toEqual({ error: 'Unauthorized' });
      }
      expect(mocks.normalize).not.toHaveBeenCalled();
      expect(mocks.member).not.toHaveBeenCalled();
      expect(mocks.list).not.toHaveBeenCalled();
      expect(mocks.remember).not.toHaveBeenCalled();
    }
  );

  it('returns 403 for non-members and guests, and uses the request-scoped client for membership', async () => {
    mocks.member.mockResolvedValueOnce({
      ok: false,
      error: 'membership_missing',
    });
    const nonMemberRes = await GET(makeRequest('GET'), params);
    expect(nonMemberRes.status).toBe(403);
    expect(await nonMemberRes.json()).toEqual({ error: 'Forbidden' });

    const requestClient = await mocks.client.mock.results[0]?.value;
    expect(mocks.member).toHaveBeenCalledWith({
      requiredType: 'MEMBER',
      supabase: requestClient,
      userId: ACTOR_ID,
      wsId: WS_ID,
    });

    mocks.member.mockResolvedValueOnce({
      ok: false,
      error: 'membership_type_mismatch',
    });
    const guestRes = await POST(
      makeRequest('POST', { body: JSON.stringify({ value: 'guest note' }) }),
      params
    );
    expect(guestRes.status).toBe(403);
    expect(await guestRes.json()).toEqual({ error: 'Forbidden' });
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.remember).not.toHaveBeenCalled();
  });

  it('enforces AI data consent before embedding search queries or storing items on Bearer auth', async () => {
    mocks.consent.mockResolvedValue(false);

    const listRes = await GET(makeRequest('GET'), params);
    expect(listRes.status).toBe(200);
    expect(mocks.consent).not.toHaveBeenCalled();

    const searchRes = await GET(
      makeRequest('GET', { query: '?q=find' }),
      params
    );
    expect(searchRes.status).toBe(403);
    expect(await searchRes.json()).toMatchObject({
      code: 'ai_consent_required',
    });
    expect(mocks.search).not.toHaveBeenCalled();

    const postRes = await POST(
      makeRequest('POST', { body: JSON.stringify({ value: 'secret' }) }),
      params
    );
    expect(postRes.status).toBe(403);
    expect(await postRes.json()).toMatchObject({
      code: 'ai_consent_required',
    });
    expect(mocks.remember).not.toHaveBeenCalled();
  });

  it('hides internal error details on workspace resolution, membership lookup, and store failures', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.normalize.mockRejectedValueOnce(new Error('sensitive postgres DSN'));
    const badWs = await GET(makeRequest('GET'), {
      params: Promise.resolve({ wsId: 'bad-ws' }),
    });
    expect(badWs.status).toBe(422);
    const badWsBody = await badWs.json();
    expect(badWsBody).toEqual({ error: 'Invalid workspace identifier' });
    expect(JSON.stringify(badWsBody)).not.toContain('postgres');

    mocks.member.mockResolvedValueOnce({
      ok: false,
      error: 'membership_lookup_failed',
    });
    const lookupFail = await GET(makeRequest('GET'), params);
    expect(lookupFail.status).toBe(500);
    expect(await lookupFail.json()).toEqual({ error: 'Internal server error' });

    mocks.list.mockResolvedValueOnce({
      ok: false,
      error: 'secret vector DB credential error',
    });
    const loadFail = await GET(makeRequest('GET'), params);
    expect(loadFail.status).toBe(500);
    const loadFailBody = await loadFail.json();
    expect(loadFailBody).toEqual({ error: 'Failed to load memory items' });
    expect(JSON.stringify(loadFailBody)).not.toContain('vector DB');

    mocks.remember.mockResolvedValueOnce({
      ok: false,
      error: 'upstream API key sk-secret',
    });
    const createFail = await POST(
      makeRequest('POST', { body: JSON.stringify({ value: 'valid' }) }),
      params
    );
    expect(createFail.status).toBe(500);
    const createFailBody = await createFail.json();
    expect(createFailBody).toEqual({ error: 'Failed to create memory item' });
    expect(JSON.stringify(createFailBody)).not.toContain('sk-secret');
  });

  it('rejects malformed JSON, oversized payloads, invalid fields, and unexpected fields on POST', async () => {
    const malformed = await POST(
      makeRequest('POST', { body: '{invalid-json' }),
      params
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({
      error: 'Invalid request data',
    });

    const oversized = await POST(
      makeRequest('POST', {
        body: JSON.stringify({ value: 'a'.repeat(70 * 1024) }),
      }),
      params
    );
    expect(oversized.status).toBe(413);

    const tooLongValue = await POST(
      makeRequest('POST', {
        body: JSON.stringify({ value: 'x'.repeat(16_001) }),
      }),
      params
    );
    expect(tooLongValue.status).toBe(400);

    const unexpectedField = await POST(
      makeRequest('POST', {
        body: JSON.stringify({
          value: 'legit',
          userId: 'other-user',
          wsId: OTHER_WS_ID,
        }),
      }),
      params
    );
    expect(unexpectedField.status).toBe(400);

    const blankValue = await POST(
      makeRequest('POST', { body: JSON.stringify({ value: '   ' }) }),
      params
    );
    expect(blankValue.status).toBe(400);
    expect(mocks.remember).not.toHaveBeenCalled();
  });

  it('clamps GET limit bounds and enforces normalized workspace scoping on GET, HEAD, and POST', async () => {
    mocks.normalize.mockResolvedValue(OTHER_WS_ID);

    const getRes = await GET(
      makeRequest('GET', { query: '?product=mira&category=prefs&limit=-10' }),
      { params: Promise.resolve({ wsId: OTHER_WS_ID }) }
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(await getRes.json()).toEqual({
      items: [{ id: 'mem-1', value: 'Prefers concise answers' }],
      product: 'mira',
      total: 1,
    });
    expect(mocks.list).toHaveBeenCalledWith({
      category: 'prefs',
      ignoreSettings: true,
      limit: 1,
      scope: {
        customId: 'memory-items-mira',
        product: 'mira',
        source: 'memory_controls',
        surface: 'memory_controls',
        userId: ACTOR_ID,
        wsId: OTHER_WS_ID,
      },
    });

    const headRes = await HEAD(
      makeRequest('HEAD', { query: '?product=unknown&limit=9999' }),
      { params: Promise.resolve({ wsId: OTHER_WS_ID }) }
    );
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');
    expect(mocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        limit: 500,
        scope: expect.objectContaining({
          product: 'memories',
          wsId: OTHER_WS_ID,
        }),
      })
    );

    const postRes = await POST(
      makeRequest('POST', {
        body: JSON.stringify({
          category: 'work',
          key: 'tz',
          product: 'mira',
          source: 'manual',
          value: 'UTC+7',
        }),
      }),
      { params: Promise.resolve({ wsId: OTHER_WS_ID }) }
    );
    expect(postRes.status).toBe(200);
    expect(postRes.headers.get('cache-control')).toBe('private, no-store');
    expect(await postRes.json()).toEqual({
      memory: { id: 'mem-3', value: 'Saved note' },
      product: 'mira',
      skipped: false,
    });
    expect(mocks.remember).toHaveBeenCalledWith({
      category: 'work',
      ignoreSettings: true,
      key: 'tz',
      scope: expect.objectContaining({
        metadata: { source: 'manual' },
        product: 'mira',
        source: 'manual',
        surface: 'memory_explorer',
        userId: ACTOR_ID,
        wsId: OTHER_WS_ID,
      }),
      value: 'UTC+7',
    });
  });

  it('returns exact skipped shape when memory creation is skipped', async () => {
    mocks.remember.mockResolvedValueOnce({
      ok: true,
      reason: 'duplicate',
      skipped: true,
    });

    const res = await POST(
      makeRequest('POST', { body: JSON.stringify({ value: 'duplicate' }) }),
      params
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      memory: null,
      product: 'memories',
      reason: 'duplicate',
      skipped: true,
    });
  });
});
