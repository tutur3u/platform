import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  getHostMeetingDurationSeconds,
  STAFF_MEETING_DURATION_SECONDS,
} from './meet-duration';

const fixtures = vi.hoisted(() => ({
  identity: vi.fn(),
  personalWorkspace: vi.fn(),
  tier: vi.fn(),
  eq: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => ({
    auth: { admin: { getUserById: fixtures.identity } },
    from: () => {
      const query = {
        select: vi.fn().mockReturnThis(),
        eq: fixtures.eq.mockReturnThis(),
        or: vi.fn().mockReturnThis(),
        maybeSingle: fixtures.personalWorkspace,
      };
      return query;
    },
    rpc: fixtures.tier,
  }),
}));

const staff = {
  id: 'staff',
  email: 'creator@tuturuuu.com',
  email_confirmed_at: '2026-01-01',
  identities: [
    { provider: 'azure', identity_data: { tid: 'staff-directory' } },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('TUTURUUU_AZURE_TENANT_ID', 'staff-directory');
  fixtures.identity.mockResolvedValue({ data: { user: null }, error: null });
  fixtures.personalWorkspace.mockResolvedValue({
    data: { id: 'personal' },
    error: null,
  });
  fixtures.tier.mockResolvedValue({ data: 'FREE', error: null });
});

afterEach(() => vi.unstubAllEnvs());

it('gives a confirmed @tuturuuu.com creator seven days without an Azure identity', async () => {
  vi.stubEnv('TUTURUUU_AZURE_TENANT_ID', undefined);
  fixtures.identity.mockResolvedValue({
    data: { user: { ...staff, identities: [{ provider: 'email' }] } },
    error: null,
  });
  expect(await getHostMeetingDurationSeconds(staff.id)).toBe(7 * 24 * 3600);
});

it.each([
  { tenant: undefined, identities: staff.identities },
  { tenant: 'different-directory', identities: staff.identities },
])(
  'keeps ordinary limits for an Azure identity outside the staff tenant (%#)',
  async ({ tenant, identities }) => {
    vi.stubEnv('TUTURUUU_AZURE_TENANT_ID', tenant);
    fixtures.identity.mockResolvedValue({
      data: { user: { ...staff, identities } },
      error: null,
    });
    expect(await getHostMeetingDurationSeconds(staff.id)).toBe(7200);
  }
);

it('gives a verified meeting creator seven days without a paid plan', async () => {
  fixtures.identity.mockResolvedValue({ data: { user: staff }, error: null });
  expect(await getHostMeetingDurationSeconds(staff.id)).toBe(
    STAFF_MEETING_DURATION_SECONDS
  );
  expect(STAFF_MEETING_DURATION_SECONDS).toBe(604800);
  expect(fixtures.tier).not.toHaveBeenCalled();
});

it.each([
  ['FREE', 2],
  ['PLUS', 10],
  ['PRO', 24],
  ['ENTERPRISE', 24],
])('keeps the %s creator at %s hours', async (tier, hours) => {
  fixtures.tier.mockResolvedValue({ data: tier, error: null });
  expect(await getHostMeetingDurationSeconds('creator')).toBe(hours * 3600);
});

it('uses the meeting creator rather than staff who received workspace ownership', async () => {
  fixtures.identity.mockImplementation(async (id: string) => ({
    data: {
      user: id === staff.id ? staff : { id, email: 'former@example.com' },
    },
    error: null,
  }));
  expect(await getHostMeetingDurationSeconds('original-meeting-creator')).toBe(
    7200
  );
  expect(fixtures.identity).toHaveBeenCalledExactlyOnceWith(
    'original-meeting-creator'
  );
  expect(fixtures.eq).toHaveBeenCalledWith(
    'creator_id',
    'original-meeting-creator'
  );
});

it('keeps the ordinary plan in Parley', async () => {
  expect(await getHostMeetingDurationSeconds(staff.id, 'parley')).toBe(7200);
  expect(fixtures.identity).not.toHaveBeenCalled();
});
