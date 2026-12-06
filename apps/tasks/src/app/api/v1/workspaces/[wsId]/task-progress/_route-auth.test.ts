import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceAccessClient,
  type WorkspaceAccessStore,
} from '@/__tests__/workspace-access-store';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const VICTIM_ID = '44444444-4444-4444-8444-444444444444';
const TEAM_WS_ID = '22222222-2222-4222-8222-222222222222';
const OWN_PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const VICTIM_PERSONAL_WS_ID = '66666666-6666-4666-8666-666666666666';

// The caller holds a legacy MEMBER row in the victim's personal workspace, so
// the MEMBER-type check passes there; only the personal rule refuses it.
const STORE: WorkspaceAccessStore = {
  workspaces: [
    { id: TEAM_WS_ID, personal: false, creator_id: VICTIM_ID },
    { id: OWN_PERSONAL_WS_ID, personal: true, creator_id: USER_ID },
    { id: VICTIM_PERSONAL_WS_ID, personal: true, creator_id: VICTIM_ID },
  ],
  members: [
    { ws_id: TEAM_WS_ID, user_id: USER_ID },
    { ws_id: OWN_PERSONAL_WS_ID, user_id: USER_ID },
    { ws_id: VICTIM_PERSONAL_WS_ID, user_id: USER_ID },
  ],
};

const mocks = vi.hoisted(() => ({
  admin: null as unknown,
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.admin)),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: vi.fn((wsId: string) => Promise.resolve(wsId)),
  verifyWorkspaceMembershipType: (
    ...args: Parameters<typeof mocks.verifyWorkspaceMembershipType>
  ) => mocks.verifyWorkspaceMembershipType(...args),
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: vi.fn(() =>
    Promise.resolve({ ok: true, supabase: {}, user: { id: USER_ID } })
  ),
}));

async function resolveFor(wsId: string) {
  const { resolveTaskProgressRouteAuth } = await import('./_utils');
  return resolveTaskProgressRouteAuth(
    new Request(
      `http://localhost/api/v1/workspaces/${wsId}/task-progress/recommendations`
    ) as NextRequest,
    { params: Promise.resolve({ wsId }) }
  );
}

describe('resolveTaskProgressRouteAuth workspace scope', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.admin = createWorkspaceAccessClient(STORE);
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
  });

  it.each([
    ['their own personal workspace', OWN_PERSONAL_WS_ID],
    ['a workspace they are a member of', TEAM_WS_ID],
  ])('admits %s', async (_label, wsId) => {
    const auth = await resolveFor(wsId);

    expect(auth).not.toBeInstanceOf(NextResponse);
    expect(auth).toMatchObject({ user: { id: USER_ID }, wsId });
  });

  it("refuses another user's personal workspace despite a legacy MEMBER row", async () => {
    const auth = await resolveFor(VICTIM_PERSONAL_WS_ID);

    expect(auth).toBeInstanceOf(NextResponse);
    const response = auth as NextResponse;
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: 'Workspace access denied',
    });
  });

  it('answers 500 when the scope lookup fails', async () => {
    mocks.admin = createWorkspaceAccessClient({
      ...STORE,
      failOn: 'workspaces',
    });

    const auth = await resolveFor(TEAM_WS_ID);

    expect(auth).toBeInstanceOf(NextResponse);
    expect((auth as NextResponse).status).toBe(500);
  });
});
