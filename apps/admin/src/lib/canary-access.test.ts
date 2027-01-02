import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/v1/infrastructure/canary-access/route';

import { GET as record } from '../app/api/v1/infrastructure/canary-access/record/route';
import { GET as installs } from '../app/api/v1/infrastructure/canary-access/installs/route';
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
const requestId = randomUUID();
const change = (body: unknown) =>
  POST(
    new Request(url, {
      method: 'POST',
      body: JSON.stringify({ ...(body as object), requestId, revision: 0 }),
    })
  );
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
  mock.rpc.mockResolvedValue({
    data: { ok: true, revision: 1, item },
    error: null,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('Canary access in Admin', () => {
  it('identifies the same block on a refused allowance and a report', async () => {
    const block = { id: randomUUID(), email: 'base@tuturuuu.com' };
    mock.rpc.mockResolvedValueOnce({
      data: { ok: false, code: 'blocked', block },
      error: null,
    });
    const conflict = await change({
      action: 'except',
      rule: 'allowed',
      id,
      email: 'other@tuturuuu.com',
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      code: 'blocked',
      error: 'blocked',
      block,
    });
    const person = {
      personId: id,
      email: 'other@tuturuuu.com',
      access: 'blocked',
      block,
      installs: [],
    };
    mock.rpc.mockResolvedValueOnce({
      data: { people: [person], next: null },
      error: null,
    });
    expect(
      await (await installs(new Request(url + '/installs'))).json()
    ).toEqual({ people: [person], next: null });
    mock.rpc.mockResolvedValueOnce({
      data: { people: [{ ...person, block: null }], next: null },
      error: null,
    });
    expect((await installs(new Request(url + '/installs'))).status).toBe(503);
  });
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
    signIn({ client_id: randomUUID() });
    expect((await change(invite)).status).toBe(403);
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
    invite,
    { action: 'end', id },
    { action: 'forget', id },
    { action: 'except', id, email: 'Team@tuturuuu.com', rule: 'allowed' },
    { action: 'unexcept', id },
    { action: 'team', isOn: true },
  ])('makes one atomic change (%#)', async (body) => {
    const response = await change(body);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mock.rpc.mock.calls).toEqual([
      [
        'canary_change',
        {
          p_actor: actor,
          p_tenant: process.env.TUTURUUU_AZURE_TENANT_ID ?? null,
          p_valid_until: expect.any(String),
          p_change: {
            ...body,
            ...(typeof body.email === 'string' && {
              email: body.email.trim().toLowerCase(),
            }),
            requestId,
            revision: 0,
          },
        },
      ],
    ]);
  });
  it.each([401, 403])('denies all views and changes (%i)', async (status) => {
    const deny = { ok: false, response: new Response(null, { status }) };
    mock.read.mockResolvedValue(deny);
    mock.write.mockResolvedValue(deny);
    for (const request of [
      list(),
      record(new Request(url + '/record')),
      installs(new Request(url + '/installs')),
      change(invite),
    ])
      expect((await request).status).toBe(status);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('validates both page shapes and opaque cursors', async () => {
    mock.rpc.mockResolvedValueOnce({
      data: { more: false, items: [] },
      error: null,
    });
    expect((await record(new Request(url + '/record'))).status).toBe(200);
    mock.rpc.mockResolvedValueOnce({
      data: { next: null, people: [] },
      error: null,
    });
    expect(
      (await installs(new Request(url + '/installs?after=' + id))).status
    ).toBe(200);
    expect(
      (await installs(new Request(url + '/installs?after=bad'))).status
    ).toBe(400);
    expect(
      (
        await installs(
          new Request(url + '/installs?after=' + id + '&after=' + id)
        )
      ).status
    ).toBe(400);
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });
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

  it('refuses delegated provider sessions even on reads', async () => {
    mock.claims.mockReturnValue(null);
    mock.provider.mockResolvedValue({
      data: { claims: { sub: actor, client_id: randomUUID() } },
      error: null,
    });
    for (const response of [
      list(),
      record(new Request(url + '/record')),
      installs(new Request(url + '/installs')),
    ])
      expect((await response).status).toBe(401);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('lists in pages and passes on nothing unknown', async () => {
    const page = {
      items: [item],
      more: true,
      blocks: [],
      revision: 0,
      team: { isOn: false, changedBy: null, changedAt: null },
      exceptions: [],
    };
    mock.rpc.mockResolvedValue({ data: page, error: null });
    expect(await (await list()).json()).toEqual(page);
    const before = '2027-01-01T00:00:00.123456+00:00';
    await list(`?${new URLSearchParams({ before, beforeId: id })}`);
    expect(mock.rpc.mock.calls).toEqual([
      ['canary_admin_list', { p_actor: actor }],
      [
        'canary_admin_list',
        { p_actor: actor, p_before: before, p_before_id: id },
      ],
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
    ['PT409', 'CANARY_CHANGED', 409, 'changed'],
    ['40001', 'CANARY_CHANGED', 409, 'changed'],
    ['42501', 'CANARY_SECOND_STEP', 403, 'second_step'],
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
