import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/v1/infrastructure/canary-access/route';

const mock = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  claims: vi.fn(),
  rpc: vi.fn(),
  bind: vi.fn(),
  satisfies: vi.fn(),
  provider: vi.fn(),
}));
vi.mock('./admin-access/manager', () => ({
  authorizeAdminAccessManager: mock.read,
  authorizeAdminAccessChange: mock.write,
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  getAppSessionClaimsFromRequest: mock.claims,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ auth: { getClaims: mock.provider } }),
}));
vi.mock('@tuturuuu/utils/required-mfa-lineage', () => ({
  bindCurrentMfaFactor: mock.bind,
}));
vi.mock('@tuturuuu/utils/required-mfa-policy', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/required-mfa-policy')>()),
  readRequiredMfaPolicy: () => ({}),
  satisfiesRequiredMfaPolicy: mock.satisfies,
}));

const url = 'https://tuturuuu.com/admin/api/v1/infrastructure/canary-access';
const actor = randomUUID();
const id = randomUUID();
const invite = {
  action: 'invite',
  id,
  email: ' Visitor@Example.test ',
  endsOn: '2027-03-01',
};
const item = {
  id,
  email: 'visitor@example.test',
  state: 'invited',
  invitedAt: '2027-01-01T00:00:00+00:00',
  acceptedAt: null,
  openUntil: '2027-01-31T00:00:00+00:00',
  endsAt: '2027-03-01T00:00:00+00:00',
  endedAt: null,
};
const change = (body: unknown) =>
  POST(new Request(url, { method: 'POST', body: JSON.stringify(body) }));
const list = (query = '') => GET(new Request(url + query));
const nowSeconds = () => Math.floor(Date.now() / 1000);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', 'true');
  const access = {
    ok: true,
    user: { id: actor, app_metadata: {} },
    sbAdmin: {
      schema: (name: string) =>
        name === 'private' ? { rpc: mock.rpc } : undefined,
    },
  };
  mock.read.mockResolvedValue(access);
  mock.write.mockResolvedValue(access);
  mock.claims.mockReturnValue({
    sub: actor,
    mfa: { verifiedAt: nowSeconds() - 590 },
  });
  mock.provider.mockResolvedValue({ data: null, error: null });
  mock.satisfies.mockReturnValue(true);
  mock.bind.mockResolvedValue(true);
  mock.rpc.mockResolvedValue({ data: item, error: null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('Canary access in Admin', () => {
  it('is off unless the setting is exactly true', async () => {
    for (const value of [undefined, '', '1', 'TRUE']) {
      vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', value);
      expect((await list()).status).toBe(404);
      expect((await change(invite)).status).toBe(404);
    }
    expect(mock.read).not.toHaveBeenCalled();
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('asks the manager check again for every read and change', async () => {
    const denied = { ok: false, response: new Response(null, { status: 403 }) };
    mock.read.mockResolvedValue(denied);
    mock.write.mockResolvedValue(denied);
    expect((await list()).status).toBe(403);
    expect((await change(invite)).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('needs a fresh second step of this person for a change', async () => {
    const fresh = { verifiedAt: nowSeconds() };
    for (const claims of [
      null,
      { sub: actor },
      { sub: randomUUID(), mfa: fresh },
      { sub: actor, mfa: { verifiedAt: nowSeconds() - 605 } },
    ]) {
      mock.claims.mockReturnValueOnce(claims);
      const response = await change(invite);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'second_step' });
    }
    mock.satisfies.mockReturnValueOnce(false);
    expect((await change(invite)).status).toBe(403);
    mock.bind.mockResolvedValueOnce(false);
    expect((await change(invite)).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('needs the second step to be fresh when the change is made', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = nowSeconds();
    for (const mfa of [
      { verifiedAt: now - 599 },
      { verifiedAt: now - 5, expiresAt: now + 1 },
    ]) {
      vi.setSystemTime(now * 1000);
      mock.claims.mockReturnValueOnce({ sub: actor, mfa });
      mock.bind.mockImplementationOnce(async () => {
        vi.setSystemTime((now + 2) * 1000);
        return true;
      });
      expect((await change(invite)).status).toBe(403);
    }
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('takes the second step of the shared sign-in when Admin has no own session', async () => {
    mock.claims.mockReturnValue(null);
    const signIn = (fields: object, error: unknown = null) =>
      mock.provider.mockResolvedValueOnce({
        data: {
          claims: {
            sub: actor,
            session_id: randomUUID(),
            aal: 'aal2',
            amr: [{ method: 'totp', timestamp: nowSeconds() - 5 }],
            ...fields,
          },
        },
        error,
      });
    signIn({});
    expect((await change(invite)).status).toBe(200);
    expect(mock.bind).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      expect.objectContaining({ verifiedAt: expect.any(Number) }),
      true
    );
    mock.rpc.mockClear();
    signIn({ sub: randomUUID() });
    expect((await change(invite)).status).toBe(403);
    signIn({ aal: 'aal1', amr: [] });
    expect((await change(invite)).status).toBe(403);
    signIn({ amr: [{ method: 'totp', timestamp: nowSeconds() - 605 }] });
    expect((await change(invite)).status).toBe(403);
    signIn({}, new Error('fixture'));
    expect((await change(invite)).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [
      invite,
      'canary_invite',
      { p_email: 'visitor@example.test', p_ends_at: '2027-03-01T00:00:00Z' },
    ],
    [{ action: 'end', id }, 'canary_end', {}],
    [{ action: 'forget', id }, 'canary_forget', {}],
    [
      { action: 'block', id, email: 'Team@tuturuuu.com' },
      'canary_block',
      { p_email: 'team@tuturuuu.com' },
    ],
    [{ action: 'unblock', id }, 'canary_unblock', {}],
  ])(
    'calls one function as the verified person (%#)',
    async (body, name, more) => {
      const response = await change(body);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(mock.rpc.mock.calls).toEqual([
        [name, { p_actor: actor, p_id: id, ...more }],
      ]);
    }
  );

  it('refuses a wrong body before it asks the database', async () => {
    for (const body of [
      null,
      { ...invite, actor: randomUUID() },
      { ...invite, email: 'team@tuturuuu.com' },
      { ...invite, email: 'visitor' },
      { ...invite, endsOn: '2027-02-30' },
      { ...invite, id: '1' },
      { action: 'block', id, email: 'visitor@example.test' },
      { action: 'cleanup', id },
    ])
      expect((await change(body)).status).toBe(400);
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('lists in pages and passes on nothing unknown', async () => {
    const page = { items: [item], more: true, blocks: [] };
    mock.rpc.mockResolvedValue({ data: page, error: null });
    expect(await (await list()).json()).toEqual(page);
    const before = '2027-01-01T00:00:00.123456+00:00';
    await list(`?${new URLSearchParams({ before, beforeId: id })}`);
    expect(mock.rpc.mock.calls).toEqual([
      ['canary_list', { p_actor: actor }],
      ['canary_list', { p_actor: actor, p_before: before, p_before_id: id }],
    ]);
    for (const query of [
      `?beforeId=${id}`,
      '?email=visitor@example.test',
      `?before=${encodeURIComponent(before)}&beforeId=${id}&beforeId=${id}`,
    ])
      expect((await list(query)).status).toBe(400);
    mock.rpc.mockResolvedValue({
      data: { ...page, items: [{ ...item, note: 'private' }] },
      error: null,
    });
    const response = await list();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private');
  });

  it.each([
    ['42501', '', 403, 'forbidden'],
    ['23505', 'CANARY_ALREADY_INVITED', 409, 'already_invited'],
    ['23505', 'CANARY_ID_USED', 409, 'id_used'],
    ['23514', 'private', 400, 'invalid'],
    ['42883', 'private', 503, 'unavailable'],
  ])(
    'names a refusal without details (%s %s)',
    async (code, message, status, error) => {
      mock.rpc.mockResolvedValue({ data: null, error: { code, message } });
      const response = await change(invite);
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ code: error, error });
    }
  );
});
