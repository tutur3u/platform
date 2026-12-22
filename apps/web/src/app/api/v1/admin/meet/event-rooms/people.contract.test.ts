import { createClient } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { createEventRoom } from '@tuturuuu/utils/meet-event-room-contract';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * People lookup contract. The real session wrapper, platform admin guard,
 * request validation and Redis rate limiter run; only the session source,
 * shared IP protection, the Redis transport and PostgREST are replaced. The
 * PostgREST fixture applies the filters, order and limit the lookup sends, and
 * returns private columns so the response projection is observable.
 */
const mocks = vi.hoisted(() => ({
  appToken: vi.fn(),
  browserSession: vi.fn(),
  permissions: vi.fn(),
  mfa: vi.fn(),
  appMfa: vi.fn(),
  verifyAppSession: vi.fn(),
  ipRateLimit: vi.fn(),
  readRoom: vi.fn(),
  writeRoom: vi.fn(),
  directory: vi.fn(),
  rateWindows: new Map<string, number>(),
  redisFailure: { current: false },
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));
vi.mock('@tuturuuu/auth/app-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/auth/app-session')>()),
  getAppSessionTokenFromRequest: mocks.appToken,
  attachSupabaseAuthUser: vi.fn(),
}));
vi.mock('@/lib/api-auth-app-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-auth-app-session')>()),
  verifyConfiguredAppSessionRequest: mocks.verifyAppSession,
}));
vi.mock('@/lib/server-timing', () => ({
  resolveTimedSessionUser: mocks.browserSession,
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  extractIPFromHeaders: () => 'unknown',
  isIPBlocked: async () => null,
  recordApiAuthFailure: vi.fn(),
}));
vi.mock(
  '@tuturuuu/utils/abuse-protection/backend-rate-limit',
  async (load) => ({
    ...(await load<object>()),
    isBackendRateLimitError: () => false,
  })
);
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: false }),
}));
vi.mock('@/lib/abuse-risk', () => ({
  resolveWebAbuseDecision: async () => ({ tier: 'trusted' }),
  enforceAdaptiveStepUpChallenge: async () => null,
  getAdaptiveRateLimitConfig: (config: unknown) => ({ config }),
  recordResponseAbuseSignal: vi.fn(),
}));
// Shared IP and session protection is replaced; the lookup's own
// checkRateLimitRedis stays real and counts in the Redis fixture below.
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  checkRateLimit: mocks.ipRateLimit,
}));
vi.mock('@/lib/web-identity-abuse-guard', () => ({
  configureWebIdentityAbuseGuard: () => {},
}));
vi.mock('@tuturuuu/utils/abuse-guard/select', () => ({
  isAbuseGuardFamilyAssigned: () => false,
}));
vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  hasUpstashRestEnv: () => true,
  getUpstashRestRedisClient: async () => ({
    incrRateWindow: async (key: string, windowMs: number) => {
      if (mocks.redisFailure.current) throw new Error('fixture outage');
      const n = (mocks.rateWindows.get(key) ?? 0) + 1;
      mocks.rateWindows.set(key, n);
      return { n, ttlMs: windowMs };
    },
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/utils/required-mfa-request', () => ({
  checkRequiredAccountMfa: mocks.mfa,
}));
vi.mock('@tuturuuu/utils/required-mfa-app-session', () => ({
  isRequiredMfaAppSessionAllowed: mocks.appMfa,
}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRooms: mocks.readRoom,
  writeMeetEventRoom: mocks.writeRoom,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
  createAdminClient: async () =>
    createClient<Database>('https://directory.example.test', 'fixture-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input: RequestInfo | URL) => mocks.directory(input) },
    }),
}));

import { POST as archiveRoom } from './[slug]/archive/route';
import { DELETE, GET, PATCH } from './[slug]/route';

const origin = 'https://tuturuuu.com';
const endpoint = `${origin}/api/v1/admin/meet/event-rooms`;
const adminA = '8ea60000-0000-4000-8000-00000000000a';
const adminB = '8ea60000-0000-4000-8000-00000000000b';
const accountId = (index: number) =>
  `8ea60000-0000-4000-8000-${String(index).padStart(12, '0')}`;

type DirectoryRow = {
  user_id: string;
  email: string | null;
  deleted: boolean;
  new_email: string;
  full_name: string;
  users: { display_name: string | null; handle: string; bio: string };
};

// 25 active accounts match "ada": 0-23 by email, odd indexes and 24 by
// display name. Account 23 has no display name and account 24 has no email.
const directory: DirectoryRow[] = [
  ...Array.from({ length: 25 }, (_, index) => ({
    user_id: accountId(index),
    email: index === 24 ? null : `ada.${index}@example.test`,
    deleted: false,
    new_email: `private.${index}@example.test`,
    full_name: `Private Legal Name ${index}`,
    users: {
      display_name:
        index === 23
          ? null
          : index === 24
            ? 'Ada Nullmail'
            : index % 2
              ? `Ada ${index}`
              : `Guest ${index}`,
      handle: `handle-${index}`,
      bio: 'private bio',
    },
  })),
  {
    user_id: accountId(99),
    email: 'ada.deleted@example.test',
    deleted: true,
    new_email: 'private.deleted@example.test',
    full_name: 'Deleted Account',
    users: { display_name: 'Ada Deleted', handle: 'deleted', bio: '' },
  },
];

const literal = (text: string) =>
  text.replace(/[\\^$.*+?()[\]{}|/-]/gu, '\\$&');

function likeMatcher(filter: string, column: string) {
  const match = filter.match(new RegExp(`^\\(${column}\\.ilike\\.(.+)\\)$`));
  if (!match?.[1]) throw new Error(`Unexpected filter ${filter}`);
  let value = match[1];
  if (value.startsWith('"'))
    value = value.slice(1, -1).replace(/\\(.)/gu, '$1');
  let source = '';
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index] as string;
    if (char === '\\') source += literal(value[++index] ?? '');
    else if (char === '%' || char === '*') source += '.*';
    else if (char === '_') source += '.';
    else source += literal(char);
  }
  const pattern = new RegExp(`^${source}$`, 'iu');
  return (text: string | null) => text !== null && pattern.test(text);
}

function postgrest(input: RequestInfo | URL) {
  const url = new URL(String(input));
  if (url.pathname !== '/rest/v1/user_private_details')
    return Response.json({ message: 'unknown relation' }, { status: 404 });
  const params = url.searchParams;
  let rows = directory.filter(
    (row) => params.get('deleted') !== 'not.is.true' || row.deleted !== true
  );
  const email = params.get('or');
  if (email) {
    const matches = likeMatcher(email, 'email');
    rows = rows.filter((row) => matches(row.email));
  }
  const name = params.get('users.or');
  if (name) {
    const matches = likeMatcher(name, 'display_name');
    rows = rows.filter((row) => matches(row.users.display_name));
  }
  if (params.get('order') === 'user_id.asc')
    rows = rows.toSorted((a, b) => a.user_id.localeCompare(b.user_id));
  const limit = params.get('limit');
  if (limit) rows = rows.slice(0, Number(limit));
  return Response.json(rows);
}

function signIn(id: string | null) {
  mocks.browserSession.mockResolvedValue({ user: id ? { id } : null });
}

function get(path: string) {
  const slug = path.split(/[/?]/u)[1] ?? '';
  return GET(new NextRequest(`${endpoint}${path}`), {
    params: Promise.resolve({ slug }),
  });
}

const search = (query: string) =>
  get(`/people?query=${encodeURIComponent(query)}`);

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
}

type Person = { id: string; displayName: string | null; email: string | null };
async function people(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const body = (await response.json()) as { people: Person[] };
  expect(Object.keys(body)).toEqual(['people']);
  return body.people;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  mocks.rateWindows.clear();
  mocks.redisFailure.current = false;
  signIn(adminA);
  mocks.ipRateLimit.mockResolvedValue({ allowed: true, headers: {} });
  mocks.mfa.mockResolvedValue({ status: 'allowed' });
  mocks.appMfa.mockResolvedValue(true);
  mocks.permissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: (permission: string) => permission === 'admin',
  });
  mocks.directory.mockImplementation(postgrest);
  mocks.readRoom.mockResolvedValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('people lookup authorization', () => {
  it('returns 401 without a session before permission, MFA, limiter or directory', async () => {
    signIn(null);
    await expectError(await search('ada'), 401, 'unauthorized');
    expect(mocks.permissions).not.toHaveBeenCalled();
    expect(mocks.mfa).not.toHaveBeenCalled();
    expect(mocks.rateWindows.size).toBe(0);
    expect(mocks.directory).not.toHaveBeenCalled();
  });

  it.each([
    ['a root member without admin', 'MEMBER', ['manage_workspace_roles']],
    ['a root guest with admin', 'GUEST', ['admin']],
    ['a non-member', undefined, []],
  ] as const)('returns 403 forbidden for %s', async (_who, type, granted) => {
    mocks.permissions.mockResolvedValue(
      type
        ? {
            membershipType: type,
            containsPermission: (permission: string) =>
              (granted as readonly string[]).includes(permission),
          }
        : null
    );
    await expectError(await search('ada'), 403, 'forbidden');
    expect(mocks.permissions).toHaveBeenCalledWith({
      user: { id: adminA },
      wsId: ROOT_WORKSPACE_ID,
    });
    expect(mocks.directory).not.toHaveBeenCalled();
  });

  it('returns 403 mfa_required for a root admin browser session without MFA', async () => {
    mocks.mfa.mockResolvedValue({ status: 'required' });
    await expectError(await search('ada'), 403, 'mfa_required');
    expect(mocks.rateWindows.size).toBe(0);
    expect(mocks.directory).not.toHaveBeenCalled();
  });

  it('returns 403 mfa_required for a CLI session without MFA', async () => {
    const token = 'ttr_app_people_fixture';
    mocks.appToken.mockReturnValue(token);
    mocks.verifyAppSession.mockResolvedValue({
      ok: true,
      token,
      claims: {
        iat: 1_796_000_000,
        sub: adminA,
        origin_app: 'cli',
        target_app: 'platform',
        scopes: ['internal-app:session', 'cli:access'],
      },
    });
    mocks.appMfa.mockResolvedValue(false);
    const response = await GET(
      new NextRequest(`${endpoint}/people?query=ada`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      { params: Promise.resolve({ slug: 'people' }) }
    );
    await expectError(response, 403, 'mfa_required');
    expect(mocks.directory).not.toHaveBeenCalled();
  });

  it('works with the event-room flag off', async () => {
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'false');
    expect((await people(await search('ada'))).length).toBeGreaterThan(0);
  });
});

describe('people lookup validation', () => {
  it.each(['ab', '  ab  ', '', 'a'.repeat(161), 'ad*a', 'ad\u0007a'])(
    'rejects %j with 400 invalid_input',
    async (query) => {
      await expectError(await search(query), 400, 'invalid_input');
      expect(mocks.directory).not.toHaveBeenCalled();
    }
  );

  it.each(['ada', '  ada  ', 'a'.repeat(160)])(
    'accepts %j after trimming',
    async (query) => {
      expect(Array.isArray(await people(await search(query)))).toBe(true);
      expect(mocks.directory).toHaveBeenCalled();
    }
  );
});

describe('people lookup results', () => {
  it('returns at most 20 distinct active accounts from 25 matches', async () => {
    const found = await people(await search('ADA'));
    expect(found).toHaveLength(20);
    expect(new Set(found.map((person) => person.id)).size).toBe(20);
    expect(found.map((person) => person.id)).not.toContain(accountId(99));
    const ids = new Set(directory.slice(0, 25).map((row) => row.user_id));
    for (const person of found) expect(ids.has(person.id)).toBe(true);
  });

  it('projects each match to exactly id, displayName and email', async () => {
    const found = [
      ...(await people(await search('ada'))),
      ...(await people(await search('ada nullmail'))),
      ...(await people(await search('ada.23@'))),
    ];
    expect(found.length).toBeGreaterThan(20);
    for (const person of found)
      expect(Object.keys(person).toSorted()).toEqual([
        'displayName',
        'email',
        'id',
      ]);
    expect(found).toContainEqual({
      id: accountId(24),
      displayName: 'Ada Nullmail',
      email: null,
    });
    expect(found).toContainEqual({
      id: accountId(23),
      displayName: null,
      email: 'ada.23@example.test',
    });
    const serialized = JSON.stringify(found);
    for (const secret of ['private', 'handle-', 'deleted', 'Legal Name'])
      expect(serialized).not.toContain(secret);
  });
});

describe('people lookup rate limit', () => {
  it('limits the 31st search per admin per minute without affecting another admin', async () => {
    for (let index = 0; index < 30; index += 1)
      expect((await search('ada')).status).toBe(200);
    const limited = await search('ada');
    await expectError(limited, 429, 'rate_limited');
    const retryAfter = Number(limited.headers.get('retry-after'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(61);
    expect(mocks.directory).toHaveBeenCalledTimes(60);

    signIn(adminB);
    expect((await people(await search('ada'))).length).toBe(20);
  });

  it('fails closed with 503 when the limiter is unavailable', async () => {
    mocks.redisFailure.current = true;
    await expectError(await search('ada'), 503, 'unavailable');
    expect(mocks.directory).not.toHaveBeenCalled();
  });
});

describe('people slug routing', () => {
  const room = {
    id: '8ea60000-0000-4000-8000-0000000000f1',
    ws_id: '8ea60000-0000-4000-8000-0000000000f2',
    slug: 'people',
    short_slug: 'people',
    meeting_id: '8ea60000-0000-4000-8000-0000000000f3',
    title: 'People',
    host_ids: [accountId(1)],
    co_host_ids: [],
    allowlist_user_ids: [],
    access_mode: 'signed_in',
    waiting_room: true,
    recording: false,
    transcription: false,
    mira: false,
    pinned_qr: false,
    default_activities: [],
    capacity: 100,
    enabled: true,
    archived_at: null,
    deleted_at: null,
    created_at: '2026-11-30T00:00:00Z',
    updated_at: '2026-11-30T00:00:00Z',
    created_by: adminA,
    updated_by: adminA,
  };

  it('accepts people as an event room slug', () => {
    expect(
      createEventRoom.safeParse({
        slug: 'people',
        wsId: room.ws_id,
        title: 'People',
        hostIds: [accountId(1)],
      }).success
    ).toBe(true);
  });

  it('reads the people room without a query and searches with one', async () => {
    mocks.readRoom.mockResolvedValue(room);
    const read = await get('/people');
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      room: { slug: 'people', id: room.id },
    });
    expect(mocks.readRoom).toHaveBeenCalledExactlyOnceWith({
      p_slug: 'people',
    });
    expect(mocks.directory).not.toHaveBeenCalled();

    expect((await people(await search('ada'))).length).toBe(20);
    expect(mocks.readRoom).toHaveBeenCalledTimes(1);
  });

  it('treats an empty query parameter as a search', async () => {
    await expectError(await get('/people?query='), 400, 'invalid_input');
    expect(mocks.readRoom).not.toHaveBeenCalled();
  });

  it('keeps PATCH, archive and DELETE on the people room', async () => {
    mocks.writeRoom.mockResolvedValue({ dryRun: true });
    const context = { params: Promise.resolve({ slug: 'people' }) };
    const mutation = (method: 'PATCH' | 'POST' | 'DELETE', path: string) =>
      new NextRequest(`${endpoint}${path}?dryRun=1&query=ada`, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: method === 'PATCH' ? JSON.stringify({ title: 'P' }) : undefined,
      });
    for (const response of [
      await PATCH(mutation('PATCH', '/people'), context),
      await archiveRoom(mutation('POST', '/people/archive'), context),
      await DELETE(mutation('DELETE', '/people'), context),
    ]) {
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ dryRun: true });
    }
    expect(mocks.writeRoom.mock.calls.map(([call]) => call)).toEqual([
      expect.objectContaining({ p_action: 'update', p_slug: 'people' }),
      expect.objectContaining({ p_action: 'archive', p_slug: 'people' }),
      expect.objectContaining({ p_action: 'delete', p_slug: 'people' }),
    ]);
    expect(mocks.directory).not.toHaveBeenCalled();
  });
});
