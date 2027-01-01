import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as remove, POST as report } from '../installs/route';
import { POST } from './route';

const api = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
  access: vi.fn(),
  suspended: vi.fn(),
  admin: vi.fn(),
  approval: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createDetachedClient: () => ({
    auth: { getClaims: api.getClaims, getUser: api.getUser },
  }),
  createAdminClient: api.admin,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  isUserCurrentlySuspended: api.suspended,
}));

const url = 'https://tuturuuu.com/api/v1/desktop/canary-access';
const token = [randomUUID(), randomUUID(), randomUUID()].join('.');
const authorization = `Bearer ${token}`;
const id = randomUUID();
const session = randomUUID();
const now = 1_800_000_000;
const staff = {
  id,
  email: 'fixture@tuturuuu.com',
  email_confirmed_at: new Date((now - 100) * 1000).toISOString(),
  identities: [{ provider: 'email' }],
  app_metadata: {},
  is_anonymous: false,
};
const claims = {
  sub: id,
  role: 'authenticated',
  session_id: session,
  is_anonymous: false,
  exp: now + 60,
};
const state = {
  authentication: null,
  role: null,
  roleIds: [],
  sessionExpiresAt: null,
};

function setUser(fields: Record<string, unknown>) {
  api.getUser.mockResolvedValue({
    data: { user: { ...staff, ...fields } },
    error: null,
  });
}

function setClaims(fields: Record<string, unknown>) {
  api.getClaims.mockResolvedValue({
    data: { claims: { ...claims, ...fields } },
    error: null,
  });
}

async function decision(
  status: 204 | 404 | 401 | 403 | 503,
  init: RequestInit = {},
  path = url
) {
  const request = new Request(path, {
    method: 'POST',
    headers: { authorization },
    ...init,
  });
  const response = await POST(request);
  expect(response.status).toBe(status);
  expect(response.body).toBeNull();
  expect(Object.fromEntries(response.headers)).toEqual({
    'cache-control': 'private, no-store',
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', 'true');
  vi.useFakeTimers();
  vi.setSystemTime(now * 1000);
  setUser({});
  setClaims({});
  const mobile = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    maybeSingle: api.approval,
  };
  api.admin.mockReturnValue({
    rpc: api.rpc,
    from: () => mobile,
    schema: (name: string) =>
      name === 'private' ? { rpc: api.access } : undefined,
  });
  api.access.mockResolvedValue({ data: true, error: null });
  api.approval.mockResolvedValue({ data: null, error: null });
  api.suspended.mockResolvedValue(false);
  api.rpc.mockResolvedValue({ data: state, error: null });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Canary access', () => {
  it.each([undefined, '', 'false', '1', 'TRUE'])(
    'is off unless the setting is exactly true (%#)',
    async (value) => {
      vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', value);
      await decision(404);
      expect(api.getClaims).not.toHaveBeenCalled();
      expect(api.getUser).not.toHaveBeenCalled();
      expect(api.admin).not.toHaveBeenCalled();
    }
  );

  it('checks the same credential, account and session again for each file', async () => {
    await decision(204);
    await decision(204);
    api.rpc.mockResolvedValue({ data: null, error: null });
    await decision(401);
    for (const method of [api.getUser, api.getClaims]) {
      expect(method.mock.calls).toEqual([[token], [token], [token]]);
    }
    expect(api.admin).toHaveBeenCalledWith({ noCookie: true });
    expect(api.suspended.mock.calls).toEqual([[id], [id], [id]]);
    expect(api.access.mock.calls).toEqual([
      [
        'canary_access_v2',
        {
          p_user_id: id,
          p_tenant: process.env.TUTURUUU_AZURE_TENANT_ID ?? null,
        },
      ],
      [
        'canary_access_v2',
        {
          p_user_id: id,
          p_tenant: process.env.TUTURUUU_AZURE_TENANT_ID ?? null,
        },
      ],
    ]);
    expect(api.rpc).toHaveBeenCalledTimes(3);
    expect(api.rpc).toHaveBeenCalledWith('get_external_app_session_state', {
      p_user_id: id,
      p_session_id: session,
    });
  });

  it('rejects ambiguous requests before looking up a user', async () => {
    for (const headers of [
      new Headers(),
      new Headers({ authorization: 'Basic invalid' }),
      new Headers({ authorization: `${authorization}, ${authorization}` }),
    ]) {
      await decision(401, { headers });
    }
    for (const headers of [
      new Headers({ authorization, cookie: 'other=1' }),
      new Headers({ authorization, 'x-api-key': 'other' }),
      new Headers({ authorization, 'proxy-authorization': 'other' }),
    ]) {
      await decision(403, { headers });
    }
    await decision(403, { body: '{}' });
    await decision(403, {}, `${url}?staff=true`);
    await decision(403, { method: 'GET' });
    expect(api.getClaims).not.toHaveBeenCalled();
    expect(api.getUser).not.toHaveBeenCalled();
  });

  it.each([
    [0, 204],
    [1, 403],
  ] as const)('counts the bytes of a stream (%i)', async (size, status) => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(size));
        controller.close();
      },
    });
    await decision(status, { body, duplex: 'half' } as RequestInit);
    expect(api.getUser).toHaveBeenCalledTimes(status === 204 ? 1 : 0);
  });

  it.each([
    { sub: randomUUID() },
    { session_id: undefined },
    { session_id: 'invalid' },
    { role: 'anon' },
    { is_anonymous: true },
    { client_id: randomUUID() },
    { exp: now },
    { exp: undefined },
  ])('requires verified live session claims (%#)', async (fields) => {
    setClaims(fields);
    await decision(401);
    expect(api.admin).not.toHaveBeenCalled();
  });

  it.each([
    { email_confirmed_at: null },
    { identities: [] },
    { app_metadata: { qa_test: true } },
    { app_metadata: null },
    { is_anonymous: true },
  ])('requires a current verified staff account (%#)', async (fields) => {
    setClaims({ email: staff.email });
    setUser(fields);
    await decision(403);
    expect(api.access).not.toHaveBeenCalled();
  });

  it('asks a banned account to sign in', async () => {
    setUser({ banned_until: new Date((now + 30) * 1000).toISOString() });
    await decision(401);
  });

  it.each([
    'fixture@example.invalid',
    'fixture@xwf.tuturuuu.com',
    'fixture@tuturuuu.com.invalid',
  ])(
    'lets an outside address in by its accepted invitation only (%s)',
    async (email) => {
      setUser({ email });
      api.access.mockResolvedValue({ data: false, error: null });
      await decision(403);
      api.access.mockResolvedValue({ data: true, error: null });
      await decision(204);
      setUser({ email, email_confirmed_at: null });
      await decision(403);
    }
  );

  it('refuses a blocked team account and one whose invitation ended', async () => {
    for (const email of [staff.email, 'fixture@example.invalid']) {
      setUser({ email });
      api.access.mockResolvedValue({ data: true, error: null });
      await decision(204);
      api.access.mockResolvedValue({ data: false, error: null });
      await decision(403);
    }
  });

  it('does not reuse staff or suspension decisions', async () => {
    await decision(204);
    api.suspended.mockResolvedValueOnce(true);
    await decision(403);
    api.suspended.mockResolvedValueOnce(undefined);
    await decision(503);
    setUser({ email: 'former@example.invalid' });
    api.access.mockResolvedValue({ data: false, error: null });
    await decision(403);
  });

  it('checks required MFA against the current factor and policy', async () => {
    const policy = { required: true, verifiedAfter: now - 20 };
    setUser({ app_metadata: { tuturuuu_required_mfa: policy } });
    setClaims({ aal: 'aal1', amr: [{ method: 'refresh', timestamp: now }] });
    await decision(401);
    const verifiedAt = now - 5;
    setClaims({
      aal: 'aal2',
      amr: [{ method: 'totp', timestamp: verifiedAt }],
    });
    const factor = randomUUID();
    api.rpc.mockImplementation(async (name: string) => ({
      data: name === 'account_mfa_verified_factor' ? factor : state,
      error: null,
    }));
    await decision(204);
    expect(api.rpc).toHaveBeenCalledWith('account_mfa_verified_factor', {
      p_user_id: id,
      p_session_id: session,
      p_verified_at: verifiedAt,
      p_primary_verified_at: undefined,
    });
    api.rpc.mockImplementation(async (name: string) => ({
      data: name === 'account_mfa_verified_factor' ? null : state,
      error: null,
    }));
    await decision(401);
  });

  it.each([
    ['verified', 'aal1', 401],
    ['verified', undefined, 401],
    ['verified', 'aal2', 204],
    ['unverified', 'aal1', 204],
  ] as const)('needs an own factor (%s, %s)', async (factor, aal, status) => {
    setUser({
      factors: [{ id: randomUUID(), factor_type: 'totp', status: factor }],
    });
    setClaims({ aal });
    await decision(status);
  });

  it.each([
    ['right', 'right', 204],
    ['wrong', 'right', 403],
    ['right', undefined, 403],
  ] as const)(
    'accepts Microsoft staff of our directory only (%s, %s)',
    async (tid, configured, status) => {
      vi.stubEnv('TUTURUUU_AZURE_TENANT_ID', configured);
      setUser({ identities: [{ provider: 'azure', identity_data: { tid } }] });
      await decision(status);
    }
  );

  it.each([
    ['with', { sessionId: session, verifiedAt: now - 20 }],
    ['without', undefined],
  ])(
    'ends an approval from a phone %s a second step at its own time',
    async (_, requiredMfaProof) => {
      setUser({
        factors: [
          { id: randomUUID(), factor_type: 'totp', status: 'verified' },
        ],
      });
      setClaims({ aal: 'aal1' });
      const time = (seconds: number) => new Date(seconds * 1000).toISOString();
      const approval = {
        data: {
          approved_at: time(now - 10),
          approval_metadata: {
            mobileMfaValidUntil: time(now + 30),
            requiredMfaProof,
          },
        },
        error: null,
      };
      api.approval.mockResolvedValue(approval);
      await decision(204);
      // The approval is still good when it is read and ends before the decision.
      api.approval.mockImplementationOnce(async () => {
        vi.setSystemTime((now + 30) * 1000);
        return approval;
      });
      await decision(401);
    }
  );

  it('denies errors even when Auth also returned data', async () => {
    api.getClaims.mockResolvedValueOnce({ data: { claims }, error: {} });
    await decision(401);
    api.getUser.mockResolvedValueOnce({ data: { user: staff }, error: {} });
    await decision(401);
    expect(api.admin).not.toHaveBeenCalled();
  });

  it('denies a missing, malformed or expired session and RPC errors', async () => {
    const sessionExpiresAt = new Date(now * 1000).toISOString();
    for (const data of [null, { ...state, sessionExpiresAt }]) {
      api.rpc.mockResolvedValueOnce({ data, error: null });
      await decision(401);
    }
    api.rpc.mockResolvedValueOnce({ data: {}, error: null });
    await decision(503);
    api.rpc.mockResolvedValueOnce({ data: state, error: {} });
    await decision(503);
  });

  it('rechecks expiry at the end of the decision', async () => {
    api.suspended.mockImplementationOnce(async () => {
      vi.setSystemTime((now + 60) * 1000);
      return false;
    });
    await decision(401);
  });

  it('asks to try later while Auth or the database can not answer', async () => {
    for (const lookup of [api.getClaims, api.getUser]) {
      for (const status of [0, 429, 500]) {
        lookup.mockResolvedValueOnce({
          data: { claims: null, user: null },
          error: { status },
        });
        await decision(503);
      }
    }
    expect(api.access).not.toHaveBeenCalled();
    for (const answer of [
      { data: true, error: {} },
      { data: null, error: null },
      { data: 'true', error: null },
    ]) {
      api.access.mockResolvedValueOnce(answer);
      await decision(503);
    }
  });

  it('returns a bare answer on upstream failures without logging details', async () => {
    const logs = (['log', 'warn', 'error', 'info'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {})
    );
    for (const lookup of [
      api.getClaims,
      api.getUser,
      api.suspended,
      api.rpc,
      api.access,
    ]) {
      lookup.mockRejectedValueOnce(new Error('fixture failure'));
      await decision(503);
    }
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});

describe('Voluntary desktop reports', () => {
  const installId = randomUUID();
  const body = { installId, channel: 'nightly', version: '1.0.0', build: 1 };
  const send = (
    payload: unknown = body,
    headers: HeadersInit = { authorization },
    method = 'POST'
  ) =>
    (method === 'POST' ? report : remove)(
      new Request('https://tuturuuu.com/api/v1/desktop/installs', {
        headers,
        method,
        body: JSON.stringify(payload),
      })
    );
  it.each(['POST', 'DELETE'])(
    'requires a live first-party bearer for %s',
    async (method) => {
      const sendAs = (headers: HeadersInit) =>
        send(method === 'POST' ? body : { installId }, headers, method);
      for (const headers of [
        new Headers(),
        new Headers({ authorization, cookie: 'session=fixture' }),
      ])
        expect((await sendAs(headers)).status).toBe(401);
      setClaims({ client_id: randomUUID() });
      expect((await sendAs({ authorization })).status).toBe(401);
      setClaims({});
      api.rpc.mockResolvedValueOnce({ data: null, error: null });
      expect((await sendAs({ authorization })).status).toBe(401);
      vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', 'false');
      expect(api.access).not.toHaveBeenCalled();
      expect((await sendAs({ authorization })).status).toBe(
        method === 'POST' ? 404 : 204
      );
      expect(api.access).toHaveBeenCalledTimes(method === 'POST' ? 0 : 1);
    }
  );
  it('reports an exhausted daily quota', async () => {
    api.access.mockResolvedValueOnce({ data: null, error: { code: 'PT429' } });
    const response = await send();
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 'rate_limited' });
  });
  it('allows ordinary accounts and non-root staff independently of access', async () => {
    for (const email of ['ordinary@example.test', 'staff@tuturuuu.com']) {
      setUser({ email });
      expect((await send()).status).toBe(204);
      expect(
        (await send({ installId }, { authorization }, 'DELETE')).status
      ).toBe(204);
    }
    expect(api.access.mock.calls).toEqual(
      Array(2)
        .fill([
          [
            'canary_report',
            {
              p_user_id: id,
              p_install_id: installId,
              p_channel: 'nightly',
              p_version: '1.0.0',
              p_build: 1,
            },
          ],
          ['canary_report', { p_user_id: id, p_install_id: installId }],
        ])
        .flat()
    );
  });
  it('refuses unexpected fields, dev and malformed versions and builds', async () => {
    for (const fields of [
      { channel: 'dev' },
      { name: 'fixture' },
      { version: '1.2' },
      { version: '12345678901234567.0.1' },
      { build: 0 },
      { build: 2 ** 53 },
      { extra: 'x'.repeat(1024) },
    ])
      expect((await send({ ...body, ...fields })).status).toBe(400);
    expect(api.access).not.toHaveBeenCalled();
  });
});
