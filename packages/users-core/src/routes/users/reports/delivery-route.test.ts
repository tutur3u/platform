import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  admin: vi.fn(),
  permissions: vi.fn(),
  secret: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('../../../reports/email-preview', () => ({
  loadReportEmailPreview: mocks.preview,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifySecret: mocks.secret,
}));
vi.mock('../../../lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: mocks.permissions,
}));
vi.mock('../../../lib/user-groups/route-helpers', () => ({
  resolveUserGroupRouteWorkspaceId: async () => 'workspace-1',
  resolveRequestActorAuthUid: async () => 'actor',
}));
vi.mock('../../../lib/user-groups/groups-utils', () => ({
  getUserGroupMembershipsForActor: async () => [],
}));

import { GET, POST } from './[reportId]/delivery/route';

const context = {
  params: Promise.resolve({ wsId: 'personal', reportId: 'report-1' }),
};
const report = {
  id: 'report-1',
  feedback: 'Teacher comment',
  user_id: 'user-1',
  user_email: 'user@example.com',
  report_approval_status: 'APPROVED',
  delivery_status: 'draft',
};
function database(
  overrides: Record<string, unknown> = {},
  errorTable?: string
) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const rows: Record<string, unknown> = {
    external_user_monthly_reports_workspace_view: report,
    user_report_email_queue: null,
    ...overrides,
  };
  const from = (table: string) => {
    const result = () => ({
      data: rows[table] ?? null,
      error: table === errorTable ? new Error('db failed') : null,
    });
    const proxy = new Proxy(Promise.resolve(), {
      get(_target, property) {
        if (property === 'then') {
          const promise = Promise.resolve(result());
          return promise.then.bind(promise);
        }
        return (...args: unknown[]) => {
          calls.push({ table, method: String(property), args });
          return proxy;
        };
      },
    });
    return proxy;
  };
  mocks.admin.mockResolvedValue({ schema: () => ({ from, rpc: mocks.rpc }) });
  return calls;
}
function request(action: string) {
  return new Request('https://example.com/api/delivery', {
    method: 'POST',
    body: JSON.stringify({ action }),
  });
}

describe('periodic report delivery route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.preview.mockResolvedValue({
      html: '<html>Branded report</html>',
      recipient: 'user@example.com',
    });
    mocks.permissions.mockResolvedValue({
      wsId: 'workspace-1',
      containsPermission: () => true,
    });
    mocks.secret.mockResolvedValue(true);
    mocks.rpc.mockResolvedValue({
      data: { code: 200, queued: true, status: 'queued' },
      error: null,
    });
  });
  it('requires view permission before loading private diagnostics', async () => {
    mocks.permissions.mockResolvedValue({ containsPermission: () => false });
    expect((await GET(request('preview'), context)).status).toBe(403);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it('scopes diagnostics to the normalized workspace and disables caching', async () => {
    const calls = database();
    const response = await GET(request('preview'), context);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(calls).toContainEqual({
      table: 'external_user_monthly_reports_workspace_view',
      method: 'eq',
      args: ['user_ws_id', 'workspace-1'],
    });
    expect(calls).toContainEqual({
      table: 'user_report_email_queue',
      method: 'eq',
      args: ['ws_id', 'workspace-1'],
    });
  });
  it('does not query delivery history for a report outside the workspace', async () => {
    const calls = database({
      external_user_monthly_reports_workspace_view: null,
    });
    expect((await GET(request('preview'), context)).status).toBe(404);
    expect(calls.some((call) => call.table === 'user_report_email_queue')).toBe(
      false
    );
  });
  it('returns an error rather than a misleading empty delivery history', async () => {
    database({}, 'user_report_email_queue');
    expect((await GET(request('preview'), context)).status).toBe(500);
  });
  it('returns the shared email HTML for read-only previews without queueing', async () => {
    mocks.permissions.mockResolvedValue({
      wsId: 'workspace-1',
      containsPermission: (permission: string) =>
        permission === 'view_user_groups_reports' ||
        permission === 'manage_users',
    });
    database();
    const response = await GET(
      new Request('https://example.com/delivery?preview=true'),
      context
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      html: '<html>Branded report</html>',
    });
    expect(mocks.preview).toHaveBeenCalledWith(
      expect.anything(),
      'workspace-1',
      'report-1',
      null,
      false
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('previews without adding a delivery', async () => {
    const calls = database();
    const response = await POST(request('preview'), context);
    expect(await response.json()).toMatchObject({
      queued: false,
      preview: { recipient: 'user@example.com' },
    });
    expect(calls.some((call) => call.method === 'upsert')).toBe(false);
  });
  it.each(['queued', 'processing', 'sent'])(
    'rejects a repeat send while %s',
    async (status) => {
      const calls = database({
        external_user_monthly_reports_workspace_view: {
          ...report,
          delivery_status: status,
        },
      });
      expect((await POST(request('send'), context)).status).toBe(409);
      expect(calls.some((call) => call.method === 'upsert')).toBe(false);
    }
  );
  it.each(['PENDING', 'REJECTED'])(
    'does not queue a %s report',
    async (status) => {
      const calls = database({
        external_user_monthly_reports_workspace_view: {
          ...report,
          report_approval_status: status,
        },
      });
      expect((await POST(request('send'), context)).status).toBe(409);
      expect(calls.some((call) => call.method === 'upsert')).toBe(false);
    }
  );
  it('blocks sends while either email gate is disabled', async () => {
    const calls = database();
    mocks.secret.mockResolvedValue(false);
    mocks.rpc.mockResolvedValue({
      data: { code: 409, message: 'Email delivery is disabled.' },
      error: null,
    });
    expect((await POST(request('send'), context)).status).toBe(409);
    expect(calls.some((call) => call.method === 'upsert')).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'request_periodic_report_delivery',
      expect.objectContaining({ p_delivery_enabled: false })
    );
  });
  it('returns the atomic request conflict without claiming it queued a delivery', async () => {
    database();
    mocks.rpc.mockResolvedValue({
      data: {
        code: 409,
        queued: true,
        message: 'Delivery is already active or sent.',
      },
      error: null,
    });
    const response = await POST(request('send'), context);
    expect(response.status).toBe(409);
    expect((await response.json()).queued).toBe(false);
  });
  it.each(['PGRST202', '42883'])(
    'returns a retryable response before the migration is ready (%s)',
    async (code) => {
      database();
      mocks.rpc.mockResolvedValue({ data: null, error: { code } });
      const response = await POST(request('send'), context);
      expect(response.status).toBe(503);
      expect(response.headers.get('Retry-After')).toBe('60');
      expect(await response.json()).toMatchObject({
        code: 'REPORT_DELIVERY_UPDATING',
        queued: false,
      });
    }
  );

  describe('without contact details', () => {
    beforeEach(() => {
      mocks.permissions.mockResolvedValue({
        wsId: 'workspace-1',
        containsPermission: (permission: string) =>
          permission !== 'view_users_private_info',
      });
    });
    const history = {
      external_user_monthly_reports_workspace_view: {
        ...report,
        last_delivery_error: 'Rejected: user@example.com',
      },
      user_report_email_queue: {
        id: 'queue-1',
        recipient_email: 'user@example.com',
        last_error: 'Rejected: <user@example.com>',
      },
      user_report_email_attempts: [
        { id: 'attempt-1', error_message: 'Bounced for user@example.com.' },
      ],
    };

    it('returns the delivery status without any address', async () => {
      database(history);
      const response = await GET(request('preview'), context);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(JSON.stringify(body)).not.toContain('@');
      expect(body).toMatchObject({
        report: {
          has_user_email: true,
          last_delivery_error: 'Rejected: [hidden]',
        },
        queue: { id: 'queue-1', last_error: 'Rejected: <[hidden]>' },
        attempts: [{ id: 'attempt-1' }],
      });
    });
    it('says when no address is on file', async () => {
      database({
        external_user_monthly_reports_workspace_view: {
          ...report,
          user_email: ' ',
        },
      });
      const body = await (await GET(request('preview'), context)).json();
      expect(body).toMatchObject({
        report: { has_user_email: false, user_email: null },
        queue: null,
      });
    });
    it('returns both previews without the recipient', async () => {
      database();
      const read = await GET(
        new Request('https://example.com/delivery?preview=true'),
        context
      );
      expect(await read.json()).toEqual({
        html: '<html>Branded report</html>',
        recipient: null,
      });
      const { preview } = await (
        await POST(request('preview'), context)
      ).json();
      expect(preview.recipient).toBeNull();
    });
    it('sends by report id to the address the server holds', async () => {
      database();
      expect((await POST(request('send'), context)).status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'request_periodic_report_delivery',
        {
          p_report_id: 'report-1',
          p_ws_id: 'workspace-1',
          p_action: 'send',
          p_delivery_enabled: true,
        }
      );
    });
    it('refuses a person without an address whatever the client says', async () => {
      database();
      mocks.rpc.mockResolvedValue({
        data: { code: 409, message: 'Subject profile email is missing.' },
        error: null,
      });
      const response = await POST(
        new Request('https://example.com/api/delivery', {
          method: 'POST',
          body: JSON.stringify({
            action: 'send',
            has_user_email: true,
            user_email: 'client@example.com',
          }),
        }),
        context
      );
      expect(response.status).toBe(409);
      expect((await response.json()).queued).toBe(false);
      expect(JSON.stringify(mocks.rpc.mock.calls)).not.toMatch(
        /client@|has_user_email/
      );
    });
  });
  it('returns the addresses to viewers with contact details', async () => {
    database({ user_report_email_queue: { recipient_email: 'a@example.com' } });
    const body = await (await GET(request('preview'), context)).json();
    expect(body.report.user_email).toBe('user@example.com');
    expect(body.queue.recipient_email).toBe('a@example.com');
  });

  it('cannot mark a sent report cancelled', async () => {
    const calls = database({
      external_user_monthly_reports_workspace_view: {
        ...report,
        delivery_status: 'sent',
      },
    });
    expect((await POST(request('cancel'), context)).status).toBe(409);
    expect(calls.some((call) => call.method === 'update')).toBe(false);
  });
  it('queues an approved report to the workspace user email', async () => {
    const calls = database();
    expect((await POST(request('send'), context)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('request_periodic_report_delivery', {
      p_report_id: 'report-1',
      p_ws_id: 'workspace-1',
      p_action: 'send',
      p_delivery_enabled: true,
    });
    expect(
      calls.some((call) => call.method === 'upsert' || call.method === 'update')
    ).toBe(false);
  });
});

it.each(['send', 'retry', 'test'])(
  'refuses %s of an approved empty report without queueing',
  async (action) => {
    vi.clearAllMocks();
    mocks.permissions.mockResolvedValue({
      wsId: 'workspace-1',
      containsPermission: () => true,
    });
    database({
      external_user_monthly_reports_workspace_view: {
        ...report,
        feedback: ' \n\t',
      },
    });
    const response = await POST(request(action), context);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: 'REPORT_FEEDBACK_REQUIRED',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  }
);
