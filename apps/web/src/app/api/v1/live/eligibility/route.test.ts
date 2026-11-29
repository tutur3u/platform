import type { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
  resolveLiveEligibility: vi.fn(),
}));

vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@tuturuuu/supabase/next/server', () => mocks);
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => mocks);
vi.mock('@tuturuuu/utils/workspace-helper', () => mocks);
vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({}));
vi.mock('@/lib/live/eligibility', () => ({
  ...mocks,
  LIVE_PAID_TIERS: ['PLUS', 'PRO', 'ENTERPRISE'],
  serializeLiveEligibility: (value: unknown) => value,
}));

import { GET } from './route';

const actor = '00000000-0000-4000-8000-000000000001';
const personal = '00000000-0000-4000-8000-000000000002';
const selected = '00000000-0000-4000-8000-000000000003';
const client = {};
const eligibility = { eligible: true, tier: 'PRO' };

function check(
  wsId: string,
  creditSource: 'personal' | 'workspace',
  creditWsId?: string
) {
  const query = new URLSearchParams({ wsId, creditSource });
  if (creditWsId) query.set('creditWsId', creditWsId);
  return GET(
    new Request(
      `https://tuturuuu.com/api/v1/live/eligibility?${query}`
    ) as NextRequest
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  const personalQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { id: personal } }),
  };
  mocks.createClient.mockResolvedValue(client);
  mocks.createAdminClient.mockResolvedValue({ from: () => personalQuery });
  mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
    user: { id: actor },
  });
  mocks.normalizeWorkspaceId.mockImplementation(async (wsId: string) =>
    wsId.toLowerCase() === 'personal' ? personal : wsId
  );
  mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
  mocks.resolveLiveEligibility.mockResolvedValue(eligibility);
});

it('uses the selected workspace for access and workspace credits when the caller sends Personal', async () => {
  const response = await check('personal', 'workspace', selected);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(eligibility);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith({
    supabase: client,
    userId: actor,
    wsId: selected,
  });
  expect(mocks.resolveLiveEligibility).toHaveBeenCalledWith({
    userId: actor,
    billingWsId: selected,
  });
});

it('returns role_not_allowed without checking credits when the selected workspace refuses membership', async () => {
  mocks.verifyWorkspaceMembershipType.mockImplementation(async ({ wsId }) => ({
    ok: wsId === personal,
  }));
  const response = await check('personal', 'workspace', selected);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    eligible: false,
    reason: 'role_not_allowed',
  });
  expect(mocks.resolveLiveEligibility).not.toHaveBeenCalled();
});

it('rejects a mismatch when the request names an explicit access workspace', async () => {
  const response = await check(personal, 'workspace', selected);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({
    code: 'INVALID_CREDIT_SOURCE',
  });
  expect(mocks.resolveLiveEligibility).not.toHaveBeenCalled();
});

it('keeps the explicit access workspace and bills the actor when Personal credits are selected', async () => {
  const response = await check(selected, 'personal', personal);
  expect(response.status).toBe(200);
  expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith({
    supabase: client,
    userId: actor,
    wsId: selected,
  });
  expect(mocks.resolveLiveEligibility).toHaveBeenCalledWith({
    userId: actor,
    billingWsId: personal,
  });
});
