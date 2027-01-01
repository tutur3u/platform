import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  attendance: 2 as number,
  guest: true,
  rpc: vi.fn(),
  send: vi.fn(),
  threshold: 2 as number | null,
}));

vi.mock('@tuturuuu/email-service', () => ({ sendWorkspaceEmail: mocks.send }));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    user: { id: 'staff-1' },
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => {
  const query = {
    eq: (): unknown => query,
    in: async () => ({ count: mocks.attendance, error: null }),
    maybeSingle: async () => ({
      data: { guest_user_checkup_threshold: mocks.threshold },
      error: null,
    }),
    select: (): unknown => query,
    single: async () => ({
      data: { email: 'lead@example.invalid', id: 'lead-1' },
      error: null,
    }),
  };
  return {
    createAdminClient: async () => ({ from: () => query, rpc: mocks.rpc }),
    createClient: async () => ({
      rpc: async () => ({ data: true, error: null }),
    }),
  };
});
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  extractIPFromHeaders: () => 'unknown',
  isIPBlocked: async () => null,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    withoutPermission: () => false,
    wsId: 'ws-1',
  }),
}));

import { POST } from './route';

function send(extra: Record<string, unknown> = {}) {
  return POST(
    new NextRequest('https://example.invalid/follow-up', {
      body: JSON.stringify({
        content: '<p>Report</p>',
        subject: 'Report',
        ...extra,
      }),
      method: 'POST',
    }),
    { params: Promise.resolve({ userId: 'lead-1', wsId: 'ws-1' }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.attendance = 2;
  mocks.guest = true;
  mocks.threshold = 2;
  mocks.rpc.mockImplementation(async (name: string) =>
    name === 'is_user_guest'
      ? { data: mocks.guest, error: null }
      : { data: { mail_id: 'mail-1' }, error: null }
  );
});

it('uses the stored email when the request names no recipient', async () => {
  mocks.send.mockResolvedValue({ messageId: 'message-1', success: true });

  const body = await (await send()).json();

  expect(mocks.send).toHaveBeenCalledWith(
    'ws-1',
    expect.objectContaining({ recipients: { to: ['lead@example.invalid'] } })
  );
  expect(body.emailSent).toBe(true);
  expect(JSON.stringify(body)).not.toContain('@');
});

it('answers a failed send with a fixed text', async () => {
  mocks.send.mockResolvedValue({
    error: 'Rejected: lead@example.invalid',
    success: false,
  });

  await expect((await send()).json()).resolves.toMatchObject({
    emailSent: false,
    message: 'Failed to send email',
  });
});

it('sends to the stored email whatever the request names', async () => {
  mocks.send.mockResolvedValue({ messageId: 'message-1', success: true });

  await send({ to_email: 'someone-else@example.invalid' });

  expect(mocks.send).toHaveBeenCalledWith(
    'ws-1',
    expect.objectContaining({ recipients: { to: ['lead@example.invalid'] } })
  );
});

it.each([
  ['not_a_guest', () => (mocks.guest = false)],
  ['no_threshold', () => (mocks.threshold = null)],
  ['below_threshold', () => (mocks.attendance = 1)],
])('refuses before sending: %s', async (reason, arrange) => {
  arrange();

  const response = await send();

  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toMatchObject({ reason });
  expect(mocks.send).not.toHaveBeenCalled();
});
