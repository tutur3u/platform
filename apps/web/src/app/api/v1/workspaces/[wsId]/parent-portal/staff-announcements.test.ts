import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleStaffAnnouncements,
  type StaffAnnouncementAction,
} from './staff-announcements';

const deps = vi.hoisted(() => ({ getPermissions: vi.fn(), rpc: vi.fn() }));
const gate = vi.hoisted(() => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => gate);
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
const audience = { everyone: false, classIds: [id], parentIds: [staff.id] };
const audienceArgs = {
  p_everyone: false,
  p_group_ids: [id],
  p_parent_ids: [staff.id],
};
const message = {
  requestId: id,
  revision: 2,
  title: ' Holiday ',
  body: 'Closed.',
  ...audience,
};
const draft = { revision: 2, title: '', body: 'Closed.', ...audience };
const base = { p_partner: 'easy', p_ws_id: wsId };

const allow = (...granted: string[]) =>
  deps.getPermissions.mockResolvedValue({
    wsId,
    containsPermission: (permission: string) => granted.includes(permission),
  });

const call = (
  action: StaffAnnouncementAction,
  body?: unknown,
  query = ['list', 'announce'].includes(action.type) ? '?version=2' : ''
) =>
  handleStaffAnnouncements(
    new Request(`https://example.test/x${query}`, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    staff,
    'route-ws',
    action,
    async () => deps.rpc
  );

const list = { type: 'list' } as const;
const announce = { type: 'announce' } as const;
const people = { type: 'people' } as const;
const save = { type: 'save_draft', draftId: id } as const;
const remove = { type: 'delete_draft', draftId: id } as const;
const more = { type: 'send_more', announcementId: id } as const;
const withdraw = { type: 'withdraw', announcementId: id } as const;
const portal = ['manage_users', 'view_users_private_info', 'view_invoices'];

describe('staff messages to families', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(...portal);
  });

  it.each([list, people, announce, save, remove, more, withdraw])(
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

  it('keeps the legacy shape and refuses to broaden a targeted request', async () => {
    const data = { recipients: 1, announcements: [] };
    deps.rpc.mockResolvedValue({ data, error: null });
    expect(await (await call(list, undefined, '')).json()).toEqual(data);
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_announcements',
      base
    );
    expect((await call(announce, message, '')).status).toBe(400);
    expect(deps.rpc).toHaveBeenCalledTimes(1);
  });

  it('lists drafts and sent messages', async () => {
    const data = {
      drafts: [
        {
          id,
          title: '',
          body: 'Closed.',
          everyone: false,
          classIds: [id],
          classNames: ['Math'],
          // Seeded local accounts have no UUID version.
          parentIds: ['00000000-0000-0000-0000-000000000005'],
          revision: 2,
          savedAt: '2026-12-24T01:00:00+00:00',
          savedBy: null,
        },
      ],
      announcements: [
        {
          id,
          title: 'Holiday',
          body: 'Closed.',
          sentAt: '2026-12-24T01:00:00+00:00',
          withdrawn: false,
          everyone: false,
          classNames: ['Math'],
          chosen: true,
          recipients: 2,
          read: 1,
        },
      ],
    };
    deps.rpc.mockResolvedValue({ data, error: null });
    const response = await call(list);
    expect(await response.json()).toEqual(data);
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_announcements_v2',
      base
    );
    expect((await call(list, undefined, '?ws=other')).status).toBe(400);
  });

  it('lists whom a message can go to, and who has it', async () => {
    const data = {
      classes: [{ id, name: 'Math' }],
      people: [
        {
          parentId: '00000000-0000-0000-0000-000000000005',
          parentName: 'Alex',
          childName: null,
          classIds: [id],
          ready: true,
        },
      ],
      received: [{ parentId: staff.id, read: false }],
    };
    deps.rpc.mockResolvedValue({ data, error: null });
    expect(await (await call(people)).json()).toEqual({
      ...data,
      actorId: staff.id,
    });
    expect(deps.rpc).toHaveBeenLastCalledWith(
      'staff_parent_portal_message_people',
      base
    );
    await call(people, undefined, `?announcementId=${id}`);
    expect(deps.rpc).toHaveBeenLastCalledWith(
      'staff_parent_portal_message_people',
      { ...base, p_announcement_id: id }
    );
    for (const query of [
      '?announcementId=x',
      '?ws=other',
      `?announcementId=${id}&ws=other`,
    ]) {
      expect((await call(people, undefined, query)).status).toBe(400);
    }
    expect(deps.rpc).toHaveBeenCalledTimes(2);
  });

  it('sends as the signed-in staff member to the resolved workspace', async () => {
    deps.rpc.mockResolvedValue({ data: { id, recipients: 2 }, error: null });
    const response = await call(announce, message);
    expect(response.status).toBe(201);
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_announce_v2', {
      ...base,
      p_actor: staff.id,
      p_request_id: id,
      p_revision: 2,
      p_title: 'Holiday',
      p_body: 'Closed.',
      ...audienceArgs,
    });
  });

  it('saves an unfinished draft and deletes it', async () => {
    const data = { id, revision: 3, savedAt: '2026-12-24T01:00:00+00:00' };
    deps.rpc.mockResolvedValue({ data, error: null });
    expect(await (await call(save, draft)).json()).toEqual(data);
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_save_draft', {
      ...base,
      p_actor: staff.id,
      p_id: id,
      p_revision: 2,
      p_title: '',
      p_body: 'Closed.',
      ...audienceArgs,
    });
    deps.rpc.mockResolvedValue({ data: null, error: null });
    expect((await call(remove, { revision: 1 })).status).toBe(200);
    expect(deps.rpc).toHaveBeenLastCalledWith(
      'staff_parent_portal_delete_draft',
      { ...base, p_id: id, p_revision: 1 }
    );
  });

  it('sends and saves formatted text, with its plain text read from it', async () => {
    const content = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hi', marks: [{ type: 'bold' }] }],
        },
        {
          type: 'media',
          attrs: { mediaId: id, kind: 'image', width: 8, height: 6 },
        },
      ],
    };
    deps.rpc.mockResolvedValue({ data: { id, recipients: 2 }, error: null });
    const words = { p_body: 'Hi\n[Hình ảnh]', p_content: content };
    expect(
      (await call(announce, { ...message, body: 'Other', content })).status
    ).toBe(201);
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_announce_v3',
      expect.objectContaining(words)
    );
    await call(save, { ...draft, content });
    expect(deps.rpc).toHaveBeenLastCalledWith(
      'staff_parent_portal_save_draft_v2',
      expect.objectContaining(words)
    );
    deps.rpc.mockClear();
    const script = { type: 'doc', content: [{ type: 'script' }] };
    const long = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'a'.repeat(2001) }],
        },
      ],
    };
    const empty = { type: 'doc', content: [] };
    for (const refused of [script, long, empty, null]) {
      const response = await call(announce, { ...message, content: refused });
      expect(response.status).toBe(400);
    }
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('sends a message to more parents, with its words untouched', async () => {
    deps.rpc.mockResolvedValue({ data: { id, recipients: 1 }, error: null });
    expect((await call(more, { ...audience, requestId: id })).status).toBe(200);
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_send_more', {
      ...base,
      p_actor: staff.id,
      p_announcement_id: id,
      p_request_id: id,
      ...audienceArgs,
    });
    expect((await call(more, { ...audience, title: 'New' })).status).toBe(400);
  });

  it.each([
    { type: 'save_draft', draftId: 'x' } as const,
    { type: 'delete_draft', draftId: 'x' } as const,
    { type: 'send_more', announcementId: 'x' } as const,
  ])('finds nothing for a made-up ID: $type', async (action) => {
    expect((await call(action, draft)).status).toBe(404);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['no request ID', { title: 'a', body: 'b', ...audience }],
    ['no audience', { requestId: id, title: 'a', body: 'b' }],
    ['a made-up class', { ...message, classIds: ['x'] }],
    ['too many parents', { ...message, parentIds: Array(5001).fill(id) }],
    ['a blank title', { ...message, title: '  ' }],
    ['a long title', { ...message, title: 'a'.repeat(121) }],
    ['a long text', { ...message, body: 'a'.repeat(2001) }],
    ['another sender', { ...message, actor: id }],
  ])('refuses %s', async (_, body) => {
    expect((await call(announce, body)).status).toBe(400);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['40001', 409, 'message_changed'],
    ['PT409', 409, 'message_changed'],
    ['54000', 409, 'draft_limit'],
    ['55000', 409, 'no_recipients'],
    ['0A000', 403, 'portal_disabled'],
    ['PGRST202', 503, 'unavailable'],
  ])('answers %s with %i', async (code, status, error) => {
    deps.rpc.mockResolvedValue({ data: null, error: { code } });
    const response = await call(announce, message);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error });
  });

  it('refuses a stale draft without making another save', async () => {
    deps.rpc.mockResolvedValue({ data: null, error: { code: 'PT409' } });
    const response = await call(save, draft);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'message_changed' });
    expect(deps.rpc).toHaveBeenCalledTimes(1);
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

it('refuses access before any database call when disabled', async () => {
  gate.CONTACTS_EDUCATION_EXTRAS = false;
  try {
    deps.rpc.mockClear();
    expect((await call({ type: 'list' })).status).toBe(404);
    expect(deps.rpc).not.toHaveBeenCalled();
  } finally {
    gate.CONTACTS_EDUCATION_EXTRAS = true;
  }
});
