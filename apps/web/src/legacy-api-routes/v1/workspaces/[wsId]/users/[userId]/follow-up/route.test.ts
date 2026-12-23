import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), send: vi.fn() }));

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

function send() {
  return POST(
    new NextRequest('https://example.invalid/follow-up', {
      body: JSON.stringify({ content: '<p>Report</p>', subject: 'Report' }),
      method: 'POST',
    }),
    { params: Promise.resolve({ userId: 'lead-1', wsId: 'ws-1' }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.rpc.mockResolvedValue({ data: { mail_id: 'mail-1' }, error: null });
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
