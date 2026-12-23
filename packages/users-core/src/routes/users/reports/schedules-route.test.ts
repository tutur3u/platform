import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  permissions: vi.fn(),
  upsert: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({ verifySecret: vi.fn() }));
vi.mock('@tuturuuu/utils/workspace-user-link', () => ({
  getWorkspaceUserLinkForUser: vi.fn(),
}));
vi.mock('../../../lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: mocks.permissions,
}));
vi.mock('../../../lib/user-groups/route-helpers', () => ({
  resolveUserGroupRouteWorkspaceId: async () => 'workspace-1',
  resolveRequestActorAuthUid: vi.fn(),
}));

import { GET, PUT } from './schedules/route';

const context = { params: Promise.resolve({ wsId: 'personal' }) };
function request(value: unknown) {
  return new Request('https://example.com/schedules', {
    method: 'PUT',
    body: JSON.stringify(value),
  });
}

describe('monthly report automatic sending configuration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permissions.mockResolvedValue({ containsPermission: () => true });
    mocks.admin.mockResolvedValue({
      from: () => ({ upsert: mocks.upsert }),
      schema: () => ({ rpc: mocks.rpc }),
    });
    mocks.rpc.mockResolvedValue({ data: { code: 400 }, error: null });
    mocks.upsert.mockResolvedValue({ error: null });
  });
  it.each(['manage_user_report_automation', 'send_user_group_report_emails'])(
    'requires %s',
    async (missing) => {
      mocks.permissions.mockResolvedValue({
        containsPermission: (name: string) => name !== missing,
      });
      expect(
        (await PUT(request({ autoSendAfterApproval: true }), context)).status
      ).toBe(403);
      expect(mocks.upsert).not.toHaveBeenCalled();
    }
  );
  it.each([true, false])(
    'saves %s to the normalized workspace',
    async (enabled) => {
      expect(
        (await PUT(request({ autoSendAfterApproval: enabled }), context)).status
      ).toBe(200);
      expect(mocks.upsert).toHaveBeenCalledWith(
        {
          ws_id: 'workspace-1',
          id: 'AUTO_SEND_APPROVED_REPORTS',
          value: String(enabled),
          updated_at: expect.any(String),
        },
        { onConflict: 'ws_id,id' }
      );
    }
  );
  it('rejects non-boolean and mixed setting payloads', async () => {
    expect(
      (await PUT(request({ autoSendAfterApproval: 'true' }), context)).status
    ).toBe(400);
    expect(
      (
        await PUT(
          request({
            autoSendAfterApproval: true,
            cadence: 'monthly',
            enabled: true,
            generation_mode: 'manual',
            timezone: 'Asia/Ho_Chi_Minh',
          }),
          context
        )
      ).status
    ).toBe(400);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it.each(['PGRST202', '42883'])(
    'waits for the migration before enabling (%s)',
    async (code) => {
      mocks.rpc.mockResolvedValue({ data: null, error: { code } });
      const response = await PUT(
        request({ autoSendAfterApproval: true }),
        context
      );
      expect(response.status).toBe(503);
      expect(response.headers.get('Retry-After')).toBe('60');
      expect(mocks.upsert).not.toHaveBeenCalled();
    }
  );
  it('can disable automatic sending while the migration is pending', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    expect(
      (await PUT(request({ autoSendAfterApproval: false }), context)).status
    ).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('does not report success when saving fails', async () => {
    mocks.upsert.mockResolvedValue({ error: new Error('unavailable') });
    expect(
      (await PUT(request({ autoSendAfterApproval: true }), context)).status
    ).toBe(500);
  });
});

describe('recent delivery errors', () => {
  const attempts = [
    { id: 'a', status: 'failed', error_message: 'Rejected: x@example.invalid' },
    {
      id: 'b',
      status: 'blocked',
      error_message: 'Subject profile email is missing.',
    },
    { id: 'c', status: 'sent', error_message: null },
  ];
  const runs = [
    { id: 'r', status: 'failed', last_error: 'No access: x@example.invalid' },
  ];
  async function load(...denied: string[]) {
    mocks.permissions.mockResolvedValue({
      containsPermission: (name: string) => !denied.includes(name),
    });
    function from(table: string) {
      const data =
        table === 'user_report_email_attempts'
          ? attempts.map((row) => ({
              ...row,
              user_report_email_queue: { ws_id: 'workspace-1' },
            }))
          : table === 'workspaces'
            ? { timezone: 'UTC' }
            : table === 'user_report_automation_runs'
              ? runs
              : table.startsWith('user_report_')
                ? []
                : null;
      const builder = Object.assign(
        Promise.resolve({ data, error: null }),
        {} as Record<string, unknown>
      );
      for (const method of [
        'select',
        'eq',
        'order',
        'limit',
        'single',
        'maybeSingle',
      ])
        builder[method] = () => builder;
      return builder;
    }
    mocks.admin.mockResolvedValue({ from, schema: () => ({ from }) });
    const response = await GET(
      new Request('https://contacts.example/schedules'),
      context
    );
    expect(response.status).toBe(200);
    return response.json();
  }

  it('gives a short reason without contact details', async () => {
    const body = await load('view_users_private_info');
    expect(body.recentRuns).toEqual([
      { id: 'r', status: 'failed', last_error: null },
    ]);
    expect(body.recentDeliveries).toEqual([
      {
        id: 'a',
        status: 'failed',
        error_message: null,
        error_reason: 'sending_failed',
      },
      {
        id: 'b',
        status: 'blocked',
        error_message: null,
        error_reason: 'address_missing',
      },
      { id: 'c', status: 'sent', error_message: null, error_reason: null },
    ]);
  });

  it('keeps the stored messages with contact details', async () => {
    const body = await load();
    expect(body.recentRuns).toEqual(runs);
    expect(body.recentDeliveries).toEqual(attempts);
  });
});

describe('server-computed report email gate capability', () => {
  it.each([
    ['manage_workspace_secrets', false, true],
    ['send_user_group_report_emails', false, true],
    ['none', true, true],
    ['root access', false, false],
  ])(
    'requires both permissions (%s)',
    async (missing, expected, rootGranted) => {
      // The secrets permission must come from the root workspace; a workspace
      // owner implies it for their own workspace.
      mocks.permissions.mockImplementation(async (wsId: string) =>
        !rootGranted && wsId === '00000000-0000-0000-0000-000000000000'
          ? null
          : {
              // manage_workspace_roles is the other root grant for the gate.
              containsPermission: (name: string) =>
                name !== missing && name !== 'manage_workspace_roles',
            }
      );
      const rows: Record<string, unknown> = {
        user_report_schedules: [],
        workspaces: { timezone: 'UTC' },
        workspace_email_credentials: { id: 'sender-1' },
        user_report_automation_runs: [],
        user_report_email_attempts: [],
        workspace_configs: { value: 'false' },
      };
      function from(table: string) {
        const result = { data: rows[table], error: null };
        const builder = Object.assign(
          Promise.resolve(result),
          {} as Record<string, unknown>
        );
        for (const method of [
          'select',
          'eq',
          'order',
          'limit',
          'single',
          'maybeSingle',
        ])
          builder[method] = () => builder;
        return builder;
      }
      mocks.admin.mockResolvedValue({ from, schema: () => ({ from }) });
      const response = await GET(
        new Request('https://contacts.example/schedules'),
        context
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.emailDelivery.canConfigureReportEmailGate).toBe(expected);
      expect(JSON.stringify(body)).not.toContain('sender-1');
    }
  );
});
