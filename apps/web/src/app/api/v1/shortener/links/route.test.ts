import { createCliAppSession } from '@tuturuuu/auth/cli-session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET as GET_LINK, PATCH } from './[linkId]/route';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  browserAuth: vi.fn(),
  admin: vi.fn(),
  schema: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.browserAuth,
}));

const id = '12345678-1234-4234-8234-123456789abc';
const otherId = '12345678-1234-4234-8234-123456789abd';
const origin = 'https://tuturuuu.com';
const endpoint = origin + '/api/v1/shortener/links';
const slug = 'demo-link';
const url = 'https://example.com/event';
const configKey = 'TUTURUUU_APP_COORDINATION_SECRET';
const fixtureKey = 'synthetic-key-for-shortener-vitest';
let bearer: string;

function params(linkId = slug) {
  return { params: Promise.resolve({ linkId }) };
}

function request(method = 'GET', path = '', body?: unknown, auth = bearer) {
  return new Request(endpoint + path, {
    method,
    headers: { authorization: auth },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv(configKey, fixtureKey);
  bearer =
    'Bearer ' +
    createCliAppSession({ userId: id }, { secret: fixtureKey }).access.token;
  mocks.browserAuth.mockResolvedValue({ user: null });
  mocks.admin.mockResolvedValue({ schema: mocks.schema });
  mocks.schema.mockReturnValue({ rpc: mocks.rpc });
  mocks.rpc.mockImplementation(async (_name, { p_action }) =>
    p_action === 'invalid'
      ? { error: { code: '22023' } }
      : { data: { result: p_action } }
  );
});

afterEach(() => vi.unstubAllEnvs());

describe('platform Shortener API', () => {
  it('accepts the existing CLI bearer and binds the verified ID on the admin client', async () => {
    expect((await GET(request('GET', '?search=demo'))).status).toBe(200);
    expect(mocks.admin).toHaveBeenCalledWith({
      noCookie: true,
      auditActorId: id,
    });
    expect(mocks.rpc).toHaveBeenCalledWith('manage_platform_shortener_links', {
      p_actor_id: id,
      p_action: 'list',
      p_input: { search: 'demo' },
    });
    expect(mocks.schema).toHaveBeenCalledWith('private');
    expect(mocks.browserAuth).not.toHaveBeenCalled();
  });

  it('uses the database role decision on every operation, including invalid input', async () => {
    mocks.rpc.mockResolvedValue({ error: { code: '42501' } });
    const responses = await Promise.all([
      GET(request()),
      GET_LINK(request(), params()),
      GET_LINK(request('GET', '/' + slug + '?view=stats'), params()),
      POST(request('POST', '', { slug, url })),
      POST(request('POST', '', { url: 'file:///tmp/item' })),
      PATCH(request('PATCH', '/' + slug, { title: 'Demo' }), params()),
      DELETE(request('DELETE', '/' + slug, { yes: true }), params()),
    ]);
    expect(responses.map(({ status }) => status)).toEqual(Array(7).fill(403));
    expect(responses[0]?.headers.get('cache-control')).toBe(
      'private, no-store'
    );
  });

  it('rejects missing, invalid, expired and refresh credentials without a database call', async () => {
    const { access, refresh } = createCliAppSession(
      { userId: id, accessExpiresInSeconds: 60 },
      { secret: fixtureKey, now: new Date('2020-01-01T00:00:00Z') }
    );
    expect((await GET(new Request(endpoint))).status).toBe(401);
    for (const token of ['ttr_app_invalid', access.token, refresh.token]) {
      expect(
        (await GET(request('GET', '', undefined, 'Bearer ' + token))).status
      ).toBe(401);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('applies the same role gate to browser sessions and enforces same-origin writes', async () => {
    mocks.browserAuth.mockResolvedValue({ user: { id: otherId } });
    expect((await GET(new Request(endpoint))).status).toBe(200);
    expect(mocks.admin).toHaveBeenLastCalledWith({
      noCookie: true,
      auditActorId: otherId,
    });
    const crossOrigin = new Request(endpoint, {
      method: 'POST',
      headers: { origin: 'https://unrelated.example' },
      body: JSON.stringify({ slug, url }),
    });
    expect((await POST(crossOrigin)).status).toBe(403);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/plain,hello',
    'vbscript:msgbox(1)',
    'file:///etc/hosts',
    'ftp://example.com',
    'https://example.com/\npath',
    'https://example.com/%0d',
    'https://user@example.com',
    'https:////example.com',
    'https://example.com\\path',
  ])('rejects unsafe redirect targets in create and update', async (target) => {
    expect(
      (await POST(request('POST', '', { slug, url: target }))).status
    ).toBe(400);
    expect(
      (await PATCH(request('PATCH', '', { url: target }), params())).status
    ).toBe(400);
    expect(mocks.rpc.mock.calls.map(([, args]) => args.p_action)).toEqual([
      'invalid',
      'invalid',
    ]);
  });

  it.each([
    'api',
    'admin',
    'login',
    'auth',
    'health',
    'status',
    '_next',
    'meet',
    'MixedCase',
    'path/nested',
    'a b',
    '-leading',
    'a'.repeat(51),
  ])('rejects reserved and malformed slugs', async (badSlug) => {
    expect(
      (await POST(request('POST', '', { slug: badSlug, url }))).status
    ).toBe(400);
    expect((await GET_LINK(request(), params(badSlug))).status).toBe(400);
  });

  it('returns dry-run plans, with explicit confirmation and override flags', async () => {
    const plan = { dryRun: true, wouldChange: true };
    mocks.rpc.mockImplementation(async (_name, { p_action }) => ({
      data: { ...plan, action: p_action },
    }));
    expect(
      await (
        await POST(
          request('POST', '', { slug, url, dryRun: true, expires: '2h' })
        )
      ).json()
    ).toEqual({ ...plan, action: 'create' });
    expect(
      await (
        await PATCH(
          request('PATCH', '', {
            title: 'Demo',
            dryRun: true,
            forceProtected: true,
          }),
          params()
        )
      ).json()
    ).toEqual({ ...plan, action: 'update' });
    expect(
      await (
        await DELETE(
          request('DELETE', '', {
            yes: true,
            dryRun: true,
            forceProtected: true,
          }),
          params()
        )
      ).json()
    ).toEqual({ ...plan, action: 'delete' });
    expect(mocks.rpc.mock.calls.map(([, args]) => args.p_input)).toEqual([
      expect.objectContaining({ slug, dryRun: true, expiresInSeconds: 7200 }),
      expect.objectContaining({ slug, dryRun: true, forceProtected: true }),
      { slug, yes: true, dryRun: true, forceProtected: true },
    ]);
  });

  it('returns 409 for protected links and passes only boolean overrides', async () => {
    mocks.rpc.mockImplementation(async (_name, { p_action, p_input }) => {
      if (p_action === 'invalid') return { error: { code: '22023' } };
      if (!p_input.forceProtected) return { error: { code: '55000' } };
      return { data: { result: p_action } };
    });
    expect(
      (await PATCH(request('PATCH', '', { protected: false }), params())).status
    ).toBe(409);
    expect(
      (await DELETE(request('DELETE', '', { yes: true }), params())).status
    ).toBe(409);
    expect(
      (await DELETE(request('DELETE', '', { dryRun: true }), params())).status
    ).toBe(400);
    expect(
      (
        await DELETE(
          request('DELETE', '', { yes: true, forceProtected: 'true' }),
          params()
        )
      ).status
    ).toBe(400);
    expect(
      (
        await PATCH(
          request('PATCH', '', { protected: false, forceProtected: true }),
          params()
        )
      ).status
    ).toBe(200);
    expect(
      (
        await DELETE(
          request('DELETE', '', { yes: true, forceProtected: true }),
          params()
        )
      ).status
    ).toBe(200);
  });

  it('distinguishes a new create from an idempotent replay', async () => {
    const link = { slug, link: url };
    mocks.rpc
      .mockResolvedValueOnce({ data: { created: true, link } })
      .mockResolvedValueOnce({ data: { created: false, link } });
    const first = await POST(request('POST', '', { url, slug }));
    const replay = await POST(request('POST', '', { url, slug }));
    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ created: false, link });
  });
});
