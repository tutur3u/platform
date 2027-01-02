// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as finishFile } from './easy/parent/children/[childId]/daily/[dailyId]/files/[fileId]/route';
import { POST as startFile } from './easy/parent/children/[childId]/daily/[dailyId]/files/route';
import { POST as saveHomework } from './easy/parent/children/[childId]/daily/[dailyId]/homework/route';
import { GET as classDay } from './easy/parent/children/[childId]/daily/[dailyId]/route';
import { GET as invoice } from './easy/parent/children/[childId]/invoices/[invoiceId]/route';
import { GET as report } from './easy/parent/children/[childId]/reports/[reportId]/route';
import { GET as reports } from './easy/parent/children/[childId]/reports/route';
import { GET as detail } from './easy/parent/children/[childId]/route';
import { GET as list } from './easy/parent/children/route';
import { POST as removeDevice } from './easy/parent/devices/remove/route';
import { POST as saveDevice } from './easy/parent/devices/route';
import { POST as markRead } from './easy/parent/notifications/read/route';
import { GET as message } from './easy/parent/notifications/[noticeId]/route';
import { GET as notices } from './easy/parent/notifications/route';
import { GET as servers } from './easy/parent/servers/route';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  claims: vi.fn(),
  user: { id: '', email: 'listed@example.test' },
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: () => ({ rpc: mocks.rpc }) }),
}));
vi.mock('@tuturuuu/utils/required-mfa-supabase-session', () => ({
  resolveVerifiedSupabaseMfa: async () => ({
    status: 'allowed',
    userId: mocks.user.id,
    proof: null,
  }),
}));
// Session admission itself is covered by parent-portal.test.ts.
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handle: (...args: unknown[]) => Promise<NextResponse>) =>
    async (
      request: NextRequest,
      context?: { params: Promise<Record<string, string>> }
    ) =>
      handle(
        request,
        { user: mocks.user, supabase: { auth: { getClaims: mocks.claims } } },
        (await context?.params) ?? {}
      ),
}));

const TESTERS = 'PARENT_PORTAL_TESTER_IDS';
const TEST_ACCOUNTS = 'PARENT_PORTAL_TEST_ACCOUNT_IDS';
const tester = '0a000000-0000-4000-8000-00000000000b';
const testAccount = '0a000000-0000-4000-8000-00000000000a';
const parent = '0a000000-0000-4000-8000-000000000001';
const childId = '0a000000-0000-4000-8000-000000000002';
const itemId = '0a000000-0000-4000-8000-000000000003';
const token = 'synthetic-device-token:1';
const others = [4, 5, 6, 7, 8].map(
  (digit) => `0a000000-0000-4000-8000-00000000000${digit}`
);

type Handler = (
  request: NextRequest,
  context?: { params: Promise<Record<string, string>> }
) => Promise<NextResponse>;

const routes: [string, Handler, body?: object][] = [
  ['children', list],
  ['child', detail],
  ['reports', reports],
  ['report', report],
  ['invoice', invoice],
  ['class day', classDay],
  ['save homework', saveHomework, {}],
  ['start a file', startFile, {}],
  ['finish a file', finishFile, {}],
  ['notices', notices],
  ['message', message],
  ['mark read', markRead, { ids: [itemId] }],
  ['save phone', saveDevice, { token, platform: 'ios', language: 'vi' }],
  ['remove phone', removeDevice, { token }],
];
const reading = routes.filter(([name]) => name !== 'save phone');
const production = { 'x-easy-server': 'production' };
const staging = { 'x-easy-server': 'staging' };

async function open(
  [, handler, body]: (typeof routes)[number],
  account: string,
  headers: Record<string, string> = {}
) {
  mocks.user.id = account;
  mocks.claims.mockResolvedValue({
    data: {
      claims: {
        sub: account,
        session_id: 'synthetic',
        role: 'authenticated',
        aal: 'aal1',
      },
    },
    error: null,
  });
  const { NextRequest: Request } = await import('next/server');
  return handler(
    new Request('https://example.test/api', {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer test-session', ...headers },
      ...(body && { body: JSON.stringify(body) }),
    }),
    {
      params: Promise.resolve({
        childId,
        reportId: itemId,
        dailyId: itemId,
        fileId: itemId,
        invoiceId: itemId,
        noticeId: itemId,
      }),
    }
  );
}

const partnersRead = () => [
  ...new Set(mocks.rpc.mock.calls.map(([, args]) => args.p_partner)),
];

describe('the server a parent account reads', () => {
  let logged: ReturnType<typeof vi.spyOn>;
  const complaints = () =>
    logged.mock.calls
      .map((call: unknown[]) => call.join(' '))
      .filter((line: string) => line.includes(TESTERS));

  beforeEach(() => {
    mocks.rpc.mockReset().mockResolvedValue({ data: true, error: null });
    logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv(TESTERS, tester);
    vi.stubEnv(TEST_ACCOUNTS, testAccount);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(reading)(
    '%s: reads exactly the server that was chosen',
    async (...route) => {
      for (const [account, headers, partner] of [
        [parent, {}, 'easy'],
        [parent, production, 'easy'],
        [tester, {}, 'easy'],
        [tester, production, 'easy'],
        [tester, staging, 'easy-test'],
        [testAccount, {}, 'easy-test'],
        [testAccount, staging, 'easy-test'],
        [tester.toUpperCase(), staging, 'easy-test'],
      ] as const) {
        mocks.rpc.mockClear();
        const response = await open(route, account, headers);
        expect(partnersRead()).toEqual([partner]);
        if (response.ok) {
          expect(response.headers.get('x-easy-server')).toBe(
            partner === 'easy' ? 'production' : 'staging'
          );
        }
        expect(mocks.rpc.mock.calls[0]?.[1].p_parent_id).toBe(account);
      }
    }
  );

  it.each([...routes, ['servers', servers] as (typeof routes)[number]])(
    '%s: refuses a server that is not allowed or not known',
    async (...route) => {
      for (const [account, wish, status, error] of [
        [parent, 'staging', 403, 'forbidden'],
        [testAccount, 'production', 403, 'forbidden'],
        [tester, 'production, staging', 400, 'invalid_request'],
        [tester, 'Staging', 400, 'invalid_request'],
        [tester, '', 400, 'invalid_request'],
        [parent, 'easy-test', 400, 'invalid_request'],
      ] as const) {
        const response = await open(route, account, { 'x-easy-server': wish });
        expect([wish, response.status]).toEqual([wish, status]);
        expect(await response.json()).toEqual({ error });
        expect(response.headers.has('x-easy-server')).toBe(false);
      }
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it('tells each account which servers it may use', async () => {
    const answer = async (account: string, headers = {}) =>
      (await open(['servers', servers], account, headers)).json();
    expect(await answer(parent)).toEqual({ servers: ['production'] });
    expect(await answer(testAccount)).toEqual({ servers: ['staging'] });
    for (const headers of [{}, production, staging]) {
      expect(await answer(tester, headers)).toEqual({
        servers: ['production', 'staging'],
      });
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(reading)(
    '%s: a failing staging never falls back',
    async (...route) => {
      mocks.rpc.mockResolvedValue({ data: null, error: { code: '0A000' } });
      expect((await open(route, tester, staging)).status).toBe(503);
      mocks.rpc.mockRejectedValue(new Error('internal'));
      expect((await open(route, testAccount)).status).toBe(503);
      expect(partnersRead()).toEqual(['easy-test']);
    }
  );

  it('answers a closed staging like a closed production', async () => {
    // The database answers a closed center like an account without a child.
    const closed: Record<string, unknown> = {
      children: { children: [] },
      child: { child: null },
      reports: { child: null },
      report: { child: null },
      invoice: { child: null },
      notices: { notices: [] },
      message: { message: null },
      'save phone': false,
    };
    for (const route of routes) {
      const [name] = route;
      mocks.rpc.mockResolvedValue({ data: closed[name] ?? null, error: null });
      const test = await open(route, tester, staging);
      const real = await open(route, tester, production);
      expect([name, test.status]).toEqual([name, real.status]);
      expect([name, real.ok || real.status === 404]).toEqual([name, true]);
      expect(await test.json()).toEqual(await real.json());
      expect(test.headers.get('x-easy-server')).toBe('staging');
      expect(real.headers.get('x-easy-server')).toBe('production');
      const others = ({ headers }: NextResponse) =>
        [...headers].filter(([header]) => header !== 'x-easy-server');
      expect(others(test)).toEqual(others(real));
    }
  });

  it('stores no phone in staging and keeps it in production', async () => {
    const save = routes.find(([name]) => name === 'save phone');
    if (!save) throw new Error('missing route');
    for (const response of [
      await open(save, tester, staging),
      await open(save, testAccount),
    ]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'not_found' });
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await open(save, tester, production)).status).toBe(200);
    expect(partnersRead()).toEqual(['easy']);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['blank', '  '],
  ])('is off while the lists are %s', async (_, value) => {
    vi.stubEnv(TESTERS, value);
    vi.stubEnv(TEST_ACCOUNTS, value);
    for (const route of routes) {
      await open(route, tester);
      await open(route, testAccount);
      expect((await open(route, tester, staging)).status).toBe(403);
    }
    expect(partnersRead()).toEqual(['easy']);
    expect(complaints()).toEqual([]);
  });

  it.each([
    ['an email address', `${tester},listed@example.test`],
    ['a part of an ID', `${tester},0a000000`],
    ['an empty entry', `${tester},`],
    ['another separator', `${tester};${others[0]}`],
    ['the same ID twice', `${tester},${tester.toUpperCase()}`],
    ['six IDs', [tester, ...others].join(',')],
    ['an ID of the other list', `${tester},${testAccount}`],
  ])('ignores both lists for %s and says so once', async (_, value) => {
    vi.stubEnv(TESTERS, value);
    for (const route of routes) {
      await open(route, parent);
      await open(route, testAccount);
      expect((await open(route, tester, staging)).status).toBe(403);
      expect((await open(route, testAccount, staging)).status).toBe(403);
    }
    expect(partnersRead()).toEqual(['easy']);
    expect(complaints()).toHaveLength(1);
    expect(complaints()[0]).not.toMatch(/0a000000|example\.test/iu);
  });

  it('accepts five accounts in a list, with spaces and capitals', async () => {
    vi.stubEnv(
      TESTERS,
      [` ${tester.toUpperCase()} `, ...others.slice(1)].join(' , ')
    );
    expect(await (await open(['servers', servers], tester)).json()).toEqual({
      servers: ['production', 'staging'],
    });
  });

  it('decides nothing before the session is verified', async () => {
    for (const route of [...routes, ['servers', servers] as const]) {
      const response = await open(route as (typeof routes)[number], tester, {
        ...staging,
        cookie: 'a=b',
      });
      expect(response.status).toBe(401);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('is decided in one file, for every route', () => {
    const files = readdirSync(__dirname, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
    const routeFiles = files.filter((file) => file.endsWith('route.ts'));
    expect(routeFiles).toHaveLength(routes.length + 1);
    for (const file of files) {
      const source = readFileSync(join(__dirname, file), 'utf8');
      const names = /['"`]easy(?:-test)?['"`]/u.test(source);
      expect([file, names]).toEqual([file, file === 'parent-partner.ts']);
      if (file.endsWith('route.ts')) {
        expect(source).toMatch(
          /^export \{ \w+ as (?:GET|POST) \} from '(?:\.\.\/)+parent-portal';\n$/u
        );
      }
    }
  });
});
