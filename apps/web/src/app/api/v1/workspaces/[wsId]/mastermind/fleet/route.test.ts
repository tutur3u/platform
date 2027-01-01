import { createMemoryMastermindStore } from '@tuturuuu/utils/mastermind-store/client';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MASTERMIND_FLEET_SESSIONS } from '@/lib/mastermind/fleet/auth';
import { fleetStateSchema } from '@/lib/mastermind/fleet/contract';
import { sampleFleetState } from '@/lib/mastermind/fleet/sample-state.fixture';
import {
  recordFleetAnswer,
  writeFleetState,
} from '@/lib/mastermind/fleet/store';

vi.mock('server-only', () => ({}));

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PERSONAL = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => ({
  user: { id: '' },
  granted: [] as string[],
  store: null as ReturnType<typeof createMemoryMastermindStore> | null,
  workspace: null as Record<string, unknown> | null,
  workspaceError: null as { message: string } | null,
  asked: [] as string[][],
  authOptions: [] as unknown[],
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (r: Request, a: unknown, p: unknown) => Promise<Response>,
    options?: unknown
  ) => {
    mocks.authOptions.push(options);
    const supabase = {
      from: () => ({
        select: () => ({
          eq: (column: string, value: string) => {
            mocks.asked.push([column, value]);
            return {
              maybeSingle: async () => ({
                data: mocks.workspace,
                error: mocks.workspaceError,
              }),
            };
          },
        }),
      }),
    };
    return async (request: Request, context: { params: Promise<unknown> }) =>
      handler(request, { supabase, user: mocks.user }, await context.params);
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (p: string) => mocks.granted.includes(p),
  }),
}));
vi.mock('@/lib/mastermind/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mastermind/store')>()),
  getMastermindStore: async () => mocks.store,
}));

async function read(wsId = PERSONAL) {
  const { GET } = await import('./route');
  return GET(
    new NextRequest(
      `https://tuturuuu.com/api/v1/workspaces/${wsId}/mastermind/fleet`
    ),
    { params: Promise.resolve({ wsId }) }
  );
}

const publish = (overrides: Record<string, unknown> = {}) =>
  writeFleetState(
    mocks.store!,
    fleetStateSchema.parse(sampleFleetState(overrides))
  );

// Product rule: apps/docs/platform/features/mobile-mastermind.mdx#workspace-fleet-read
describe('GET workspaces/:wsId/mastermind/fleet', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T03:00:30.000Z'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.store = createMemoryMastermindStore();
    mocks.user = { id: OWNER };
    mocks.granted = ['view_infrastructure'];
    mocks.workspace = {
      id: PERSONAL,
      personal: true,
      creator_id: OWNER,
      deleted: false,
    };
    mocks.workspaceError = null;
    mocks.asked = [];
    vi.stubEnv('MASTERMIND_FLEET_OWNER_IDS', OWNER);
    vi.stubEnv('MASTERMIND_PUSH_OWNER_IDS', '');
    vi.stubEnv('MASTERMIND_REQUIRE_EXPLICIT_GRANT', '');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('has the session rules of every fleet route and no exception', async () => {
    await import('./route');
    expect(mocks.authOptions).toEqual([
      {
        ...MASTERMIND_FLEET_SESSIONS,
        rateLimit: { windowMs: 60_000, maxRequests: 60 },
      },
    ]);
  });

  it('gives the owner exactly the agreed fields', async () => {
    await publish();
    await recordFleetAnswer(
      mocks.store!,
      'ship-fleet-sync',
      { action: 'approve', optionId: 'yes' },
      '44444444-4444-4444-8444-444444444444'
    );

    const response = await read();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Authorization, Cookie');
    const body = await response.json();
    expect(body).toEqual({
      version: 1,
      workspaceId: PERSONAL,
      generatedAt: '2026-11-20T03:00:00.000Z',
      receivedAt: expect.any(String),
      orchestrator: {
        label: 'Iris',
        state: 'running',
        lastActiveAt: '2026-11-20T02:59:00.000Z',
      },
      counts: { running: 2, waiting: 1, queued: 0, idle: 4, failed: 1 },
      machines: [
        {
          id: 'skr-m4',
          label: 'M4',
          status: 'online',
          lastSeenAt: '2026-11-20T02:59:30.000Z',
        },
      ],
      lanes: [
        {
          id: 'lane-1a2b',
          title: 'Mobile Mastermind sync',
          project: 'tuturuuu',
          machineId: 'skr-m4',
          state: 'running',
          updatedAt: '2026-11-20T02:58:00.000Z',
        },
      ],
      asks: [
        {
          id: 'ship-fleet-sync',
          title: 'Ship fleet sync to production?',
          urgency: 'high',
          createdAt: '2026-11-20T02:00:00.000Z',
          flags: { hasDetails: false, hasOptions: true },
        },
      ],
      receipts: {
        'ship-fleet-sync': {
          action: 'approve',
          revision: 1,
          answeredAt: expect.any(String),
          pickedUp: false,
        },
      },
    });
  });

  it('keeps the text and choices of an ask out, and says that they exist', async () => {
    const [ask] = sampleFleetState().decisions;
    await publish({ decisions: [{ ...ask, body: 'PRIVATE-BODY' }] });
    const text = await (await read()).text();
    expect(text).not.toMatch(/PRIVATE-BODY|Ship now|recommended|claude/);
    expect(JSON.parse(text).asks[0].flags).toEqual({
      hasDetails: true,
      hasOptions: true,
    });
  });

  it('leaves sign-in, review and secret requests and their answers out', async () => {
    const state = fleetStateSchema.parse(sampleFleetState());
    const [ask] = state.decisions;
    const others = (['login', 'review', 'secret'] as const).map((kind) => ({
      ...ask!,
      id: `other-${kind}`,
      kind,
      title: `PRIVATE-${kind}`,
    }));
    await writeFleetState(mocks.store!, {
      ...state,
      decisions: [ask!, ...others],
    });
    for (const { id } of others)
      await recordFleetAnswer(
        mocks.store!,
        id,
        { action: 'approve', optionId: 'yes' },
        '55555555-5555-4555-8555-555555555555'
      );
    const text = await (await read()).text();
    expect(text).not.toMatch(/PRIVATE-|other-/);
    expect(JSON.parse(text).asks).toHaveLength(1);
  });

  it.each([
    [
      'a person who is not on the owner list',
      () => (mocks.user = { id: OTHER }),
    ],
    ['an owner without the permission', () => (mocks.granted = [])],
    ['an empty owner list', () => vi.stubEnv('MASTERMIND_FLEET_OWNER_IDS', '')],
  ])('refuses %s before it reads a workspace', async (_name, change) => {
    await publish();
    change();
    const response = await read();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden' });
    expect(mocks.asked).toEqual([]);
  });

  it.each([
    ['a shared workspace', { personal: false }],
    ["another person's personal workspace", { creator_id: OTHER }],
    ['a deleted workspace', { deleted: true }],
  ])('refuses %s', async (_name, change) => {
    await publish();
    mocks.workspace = { ...mocks.workspace, ...change };
    const response = await read();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden' });
  });

  it('refuses a missing workspace, a name and the alias in the same way', async () => {
    await publish();
    mocks.workspace = null;
    for (const wsId of [PERSONAL, 'personal', 'internal', 'my-team']) {
      const response = await read(wsId);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'forbidden' });
    }
    expect(mocks.asked).toEqual([['id', PERSONAL]]);
  });

  it('tells nothing published from not available', async () => {
    const empty = await read();
    expect([empty.status, await empty.json()]).toEqual([
      404,
      { error: 'not_published' },
    ]);
    mocks.workspaceError = { message: 'PRIVATE-DATABASE-TEXT' };
    const failed = await read();
    expect([failed.status, await failed.json()]).toEqual([
      503,
      { error: 'unavailable' },
    ]);
    mocks.workspaceError = null;
    mocks.store = null;
    expect((await read()).status).toBe(503);
  });
});
