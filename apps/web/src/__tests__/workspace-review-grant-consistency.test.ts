import { createClient } from '@supabase/supabase-js';
import { getAiCreditsStatus } from '@tuturuuu/payment-core/ai-credits-helper';
import type { Database } from '@tuturuuu/types/supabase';
import { getHostMeetingDurationSeconds } from '@tuturuuu/utils/meet-duration';
import { getWorkspaceTierMap } from '@tuturuuu/utils/workspace-tier';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/v1/workspaces/[wsId]/app-access/route';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@/legacy-api-routes/v1/users/me/session-auth', () => ({
  CURRENT_USER_APP_SESSION_AUTH: {},
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: Request,
        context: { user: { id: string; email: string } },
        params: { wsId: string }
      ) => Promise<Response>
    ) =>
    async (request: Request, context: { params: Promise<{ wsId: string }> }) =>
      handler(
        request,
        { user: { id: actorId, email: 'reviewer@example.test' } },
        await context.params
      ),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/ai-temp-auth', () => ({
  writeAiCreditSnapshot: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/workspace-helper')
  >()),
  getPermissions: mocks.getPermissions,
}));

const actorId = '5c460000-0000-4000-8000-000000000010';
const reviewPersonal = '5c460000-0000-4000-8000-000000000011';
const otherTeam = '5c460000-0000-4000-8000-000000000012';
const reviewGrant = {
  ws_id: reviewPersonal,
  tier: 'PRO',
  expires_at: '2027-01-02T00:00:00.000Z',
} as const;

function createGrantClient() {
  return createClient<Database>('https://fixture.test', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(input.toString());
        const workspace = url.searchParams.get('ws_id');
        switch (url.pathname.split('/').at(-1)) {
          case 'workspace_review_plan_grants': {
            const ids = workspace?.slice(4, -1).split(',') ?? [];
            return Response.json(
              ids.includes(reviewGrant.ws_id) ? [reviewGrant] : []
            );
          }
          case '_resolve_workspace_tier': {
            const args = JSON.parse(String(init?.body)) as { p_ws_id: string };
            return Response.json(
              args.p_ws_id === reviewGrant.ws_id ? reviewGrant.tier : 'FREE'
            );
          }
          case 'workspace_members':
            return Response.json(
              workspace &&
                [reviewPersonal, otherTeam].some(
                  (wsId) => workspace === `eq.${wsId}`
                ) &&
                url.searchParams.get('user_id') === `eq.${actorId}`
                ? [{ type: 'MEMBER' }]
                : []
            );
          case 'workspaces':
            return Response.json(
              url.searchParams.get('creator_id') === `eq.${actorId}` &&
                url.searchParams.get('personal') === 'eq.true'
                ? [{ id: reviewPersonal }]
                : []
            );
          case 'workspace_secrets':
            return Response.json([{ name: 'ENABLE_AI', value: 'true' }]);
          case 'get_or_create_credit_balance':
            return Response.json([
              {
                id: 'balance',
                total_allocated: 100,
                total_used: 0,
                period_start: '2027-01-01T00:00:00.000Z',
                period_end: '2027-02-01T00:00:00.000Z',
              },
            ]);
          case 'workspace_subscriptions':
          case 'workspace_credit_pack_purchases':
          case 'ai_credit_plan_allocations':
          case 'ai_credit_transactions':
            return Response.json([]);
          default:
            throw new Error(`Unexpected review tier request: ${url.pathname}`);
        }
      },
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'));
  mocks.getPermissions.mockImplementation(
    async ({ wsId }: { wsId: string }) => ({
      wsId,
      containsPermission: (permission: string) =>
        permission === 'ai_lab' || permission === 'view_chat',
    })
  );
});

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

async function readAppAccess(wsId: string, search = '') {
  const request = new NextRequest(
    `https://fixture.test/api/v1/workspaces/${wsId}/app-access${search}`
  );
  const response = await GET(request, {
    params: Promise.resolve({ wsId }),
  });
  expect(response.status).toBe(200);
  return response.json();
}

it('uses the same Pro grant for the switcher badge, app gate, Meet limit, and AI credits', async () => {
  const client = createGrantClient();
  mocks.createAdminClient.mockResolvedValue(client);

  const [badgeTiers, apps, durationSeconds, credits] = await Promise.all([
    getWorkspaceTierMap(client, [reviewPersonal, otherTeam]),
    readAppAccess(reviewPersonal),
    getHostMeetingDurationSeconds(actorId),
    getAiCreditsStatus({
      accessClient: client,
      userId: actorId,
      wsId: reviewPersonal,
    }),
  ]);

  expect(badgeTiers.get(reviewPersonal)).toBe('PRO');
  expect(badgeTiers.get(otherTeam)).toBe('FREE');
  expect(apps.available).toEqual(expect.arrayContaining(['ai', 'chat']));
  expect(durationSeconds).toBe(24 * 3600);
  expect(credits).toMatchObject({ tier: 'PRO', balanceScope: 'workspace' });
});

it('keeps another workspace free when an app request includes a paid tier hint', async () => {
  const client = createGrantClient();
  mocks.createAdminClient.mockResolvedValue(client);

  const [apps, credits] = await Promise.all([
    readAppAccess(otherTeam, '?tier=PRO'),
    getAiCreditsStatus({
      accessClient: client,
      userId: actorId,
      wsId: otherTeam,
    }),
  ]);

  expect(apps.available).not.toContain('ai');
  expect(apps.available).not.toContain('chat');
  expect(credits).toMatchObject({ tier: 'FREE', balanceScope: 'user' });
});
