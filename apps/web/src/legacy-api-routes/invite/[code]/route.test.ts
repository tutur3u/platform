import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  assignSeatToMember: vi.fn(),
  enforceSeatLimit: vi.fn(),
  from: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
}));

vi.mock('@tuturuuu/payment/polar/server', () => ({
  createPolarClient: vi.fn(),
}));
vi.mock('@tuturuuu/payment-core/polar-seat-helper', () => ({
  assignSeatToMember: mocks.assignSeatToMember,
  revokeSeatFromMember: vi.fn(),
}));
vi.mock('@tuturuuu/payment-core/seat-limits', () => ({
  enforceSeatLimit: mocks.enforceSeatLimit,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolveAuthenticatedSessionUser,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({ from: mocks.from })),
  createClient: vi.fn(async () => ({})),
}));
vi.mock('@/lib/workspace-branding-image-url', () => ({
  resolveWorkspaceBrandingUrlsForNext: vi.fn(async () => ({})),
}));
vi.mock('@/lib/workspace-invite-links', () => ({
  memberTypeFromInviteStatsRow: () => 'MEMBER',
}));

const SEAT_STATUS = {
  availableSeats: 0,
  canAddMember: false,
  isSeatBased: true,
  memberCount: 7,
  pricePerSeat: 1234,
  seatCount: 7,
};

function query(result: unknown) {
  const builder = {
    eq: () => builder,
    select: () => builder,
    single: async () => result,
    // biome-ignore lint/suspicious/noThenProperty: mimics the query builder
    then: (resolve: (value: unknown) => unknown) => resolve(result),
  };
  return builder;
}

const context = { params: Promise.resolve({ code: 'abcdefghij' }) };
const request = new Request('https://tuturuuu.test/api/invite/abcdefghij');

describe('invite code route', () => {
  beforeEach(() => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'workspaces') return query({ data: { personal: false } });
      if (table === 'workspace_members') return query({ count: 7 });
      return query({
        data: {
          ws_id: 'ws-1',
          workspaces: { id: 'ws-1', name: 'Example' },
        },
        error: null,
      });
    });
    mocks.enforceSeatLimit.mockResolvedValue({
      allowed: false,
      message: 'Seat limit reached (7/7).',
      status: SEAT_STATUS,
    });
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: { id: 'user-1' },
    });
  });

  it('tells a code holder the workspace is full without seat counts or price', async () => {
    const response = await GET(request, context);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      memberCount: 7,
      memberType: 'MEMBER',
      seatLimitReached: true,
      workspace: { id: 'ws-1', name: 'Example' },
    });
    expect(JSON.stringify(body)).not.toMatch(
      /seatStatus|seatCount|pricePerSeat|availableSeats|1234/
    );
  });

  it('refuses a join on a full workspace without seat counts or price', async () => {
    const response = await POST(request, context);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      errorCode: 'SEAT_LIMIT_REACHED',
      message: 'This workspace has no free seats.',
    });
  });

  it('keeps the payment provider error out of a failed join', async () => {
    mocks.enforceSeatLimit.mockResolvedValue({ allowed: true });
    mocks.assignSeatToMember.mockResolvedValue({
      error: 'subscription sub_123 has no seats left',
      required: true,
      success: false,
    });

    const response = await POST(request, context);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      errorCode: 'POLAR_SEAT_ASSIGNMENT_FAILED',
      message: 'A seat could not be assigned.',
    });
  });

  const freePlanFull = {
    allowed: false,
    code: 'FREE_MEMBER_LIMIT_REACHED',
    freePlaces: { maxMembers: 50, pending: 3, used: 50 },
    message: 'This workspace is full.',
  };

  it('says that a Free workspace is full, without its numbers', async () => {
    mocks.enforceSeatLimit.mockResolvedValue(freePlanFull);

    const shown = await (await GET(request, context)).json();
    expect(shown).toMatchObject({ freePlanFull: true, seatLimitReached: true });
    expect(shown).not.toHaveProperty('freePlaces');

    const response = await POST(request, context);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: 'FREE_MEMBER_LIMIT_REACHED',
      error: 'FREE_MEMBER_LIMIT_REACHED',
      errorCode: 'FREE_MEMBER_LIMIT_REACHED',
      message: 'This workspace is full.',
    });
  });

  it('gives the same answer when somebody else took the last place', async () => {
    mocks.enforceSeatLimit.mockResolvedValue({ allowed: true });
    mocks.assignSeatToMember.mockResolvedValue({ required: false });
    const insert = vi.fn(async () => ({
      error: { code: 'P0001', message: 'FREE_MEMBER_LIMIT_REACHED' },
    }));
    const from = mocks.from.getMockImplementation();
    mocks.from.mockImplementation((table: string) =>
      table === 'workspace_members' ? { insert } : from?.(table)
    );

    const response = await POST(request, context);
    expect(insert).toHaveBeenCalledOnce();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      errorCode: 'FREE_MEMBER_LIMIT_REACHED',
    });
  });
});
