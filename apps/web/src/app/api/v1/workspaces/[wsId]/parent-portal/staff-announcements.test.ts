import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleStaffAnnouncements,
  type StaffAnnouncementAction,
} from './staff-announcements';

const deps = vi.hoisted(() => ({ getPermissions: vi.fn(), rpc: vi.fn() }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: deps.getPermissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => {
    throw new Error('tests must inject the rpc');
  }),
}));

// Synthetic identifiers only.
const wsId = '7a000000-0000-4000-8000-000000000001';
const staff = { id: '7a000000-0000-4000-8000-000000000002', email: null };
const id = '7a000000-0000-4000-8000-000000000003';
const message = { requestId: id, title: ' Holiday ', body: 'Closed.' };
const base = { p_partner: 'easy', p_ws_id: wsId };

const allow = (...granted: string[]) =>
  deps.getPermissions.mockResolvedValue({
    wsId,
    containsPermission: (permission: string) => granted.includes(permission),
  });

const call = (action: StaffAnnouncementAction, body?: unknown, query = '') =>
  handleStaffAnnouncements(
    new Request(`https://example.test/x${query}`, {
      method: action.type === 'list' ? 'GET' : 'POST',
      ...(action.type !== 'list' && { body: JSON.stringify(body) }),
    }),
    staff,
    'route-ws',
    action,
    async () => deps.rpc
  );

const list = { type: 'list' } as const;
const announce = { type: 'announce' } as const;
const withdraw = { type: 'withdraw', announcementId: id } as const;
const portal = ['manage_users', 'view_users_private_info', 'view_invoices'];

describe('staff messages to families', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(...portal);
  });

  it.each([list, announce, withdraw])(
    '$type needs the portal permissions',
    async (action) => {
      for (const missing of portal) {
        allow(...portal.filter((permission) => permission !== missing));
        expect((await call(action, message)).status).toBe(403);
      }
      deps.getPermissions.mockResolvedValue(null);
      expect((await call(action, message)).status).toBe(404);
      expect(deps.rpc).not.toHaveBeenCalled();
    }
  );

  it('lists messages with how many families got and read them', async () => {
    const data = {
      recipients: 2,
      announcements: [
        {
          id,
          title: 'Holiday',
          body: 'Closed.',
          sentAt: '2026-12-24T01:00:00+00:00',
          withdrawn: false,
          recipients: 2,
          read: 1,
        },
      ],
    };
    deps.rpc.mockResolvedValue({ data, error: null });
    const response = await call(list);
    expect(await response.json()).toEqual(data);
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_announcements',
      base
    );
    expect((await call(list, undefined, '?ws=other')).status).toBe(400);
  });

  it('sends as the signed-in staff member to the resolved workspace', async () => {
    deps.rpc.mockResolvedValue({ data: { id, recipients: 2 }, error: null });
    const response = await call(announce, message);
    expect(response.status).toBe(201);
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_announce', {
      ...base,
      p_actor: staff.id,
      p_request_id: id,
      p_title: 'Holiday',
      p_body: 'Closed.',
    });
  });

  it.each([
    ['no request ID', { title: 'a', body: 'b' }],
    ['a blank title', { ...message, title: '  ' }],
    ['a long title', { ...message, title: 'a'.repeat(121) }],
    ['a long text', { ...message, body: 'a'.repeat(2001) }],
    ['another sender', { ...message, actor: id }],
  ])('refuses %s', async (_, body) => {
    expect((await call(announce, body)).status).toBe(400);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['54000', 429, 'daily_limit'],
    ['55000', 409, 'no_recipients'],
    ['0A000', 403, 'portal_disabled'],
    ['PGRST202', 503, 'unavailable'],
  ])('answers %s with %i', async (code, status, error) => {
    deps.rpc.mockResolvedValue({ data: null, error: { code } });
    const response = await call(announce, message);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error });
  });

  it('withdraws a message of this workspace', async () => {
    deps.rpc.mockResolvedValue({ data: null, error: null });
    expect((await call(withdraw)).status).toBe(200);
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_withdraw_announcement',
      { ...base, p_actor: staff.id, p_announcement_id: id }
    );
    expect((await call({ type: 'withdraw', announcementId: 'x' })).status).toBe(
      404
    );
  });
});
