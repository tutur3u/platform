import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleStaffAccounts } from './staff-accounts';
import { parentInviteContent, parentInviteUrl } from './staff-accounts-email';

const deps = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  rpc: vi.fn(),
  send: vi.fn(),
}));
const gate = vi.hoisted(() => ({
  CONTACTS_EDUCATION_EXTRAS: false,
  CONTACTS_PARENT_ACCOUNTS: true,
}));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => gate);
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: deps.getPermissions,
}));
vi.mock('@tuturuuu/email-service', () => ({ EmailService: {} }));
vi.mock('@/lib/topic-announcements-email', () => ({
  htmlEscape: (value: string) => value.replaceAll('&', '&amp;'),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => {
    throw new Error('tests must inject the rpc');
  }),
}));

// Synthetic identifiers only.
const wsId = '7a000000-0000-4000-8000-000000000001';
const staff = { id: '7a000000-0000-4000-8000-000000000002', email: null };
const contactId = '7a000000-0000-4000-8000-000000000003';
const guardianId = '7a000000-0000-4000-8000-000000000004';
const base = { p_partner: 'easy', p_ws_id: wsId };
const invite = {
  action: 'invite',
  contactId,
  name: ' Lan ',
  email: 'lan@example.test',
};
const counts = { all: 60, attention: 1, none: 2, invited: 3, verified: 54 };

const allow = (...granted: string[]) =>
  deps.getPermissions.mockResolvedValue({
    wsId,
    containsPermission: (permission: string) => granted.includes(permission),
  });
const call = (body?: unknown, query = '') =>
  handleStaffAccounts(
    new Request(`https://example.test/x${query}`, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    staff,
    'route-ws',
    async () => deps.rpc,
    deps.send
  );
const refuse = (message: string, code: string) =>
  deps.rpc.mockResolvedValue({ data: null, error: { message, code } });

describe('parent accounts of a workspace', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    gate.CONTACTS_PARENT_ACCOUNTS = true;
    allow('manage_users', 'view_users_private_info', 'view_invoices');
    deps.rpc.mockResolvedValue({ data: guardianId, error: null });
    deps.send.mockResolvedValue(true);
  });

  it('is for managers only, and only while the accounts are on', async () => {
    allow('send_user_group_post_emails', 'view_user_groups_reports');
    expect((await call()).status).toBeGreaterThanOrEqual(403);
    expect((await call(invite)).status).toBeGreaterThanOrEqual(403);
    allow('manage_users', 'view_users_private_info', 'view_invoices');
    gate.CONTACTS_PARENT_ACCOUNTS = false;
    expect((await call()).status).toBe(404);
    expect((await call(invite)).status).toBe(404);
    expect(deps.rpc).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('lists one page and counts every state', async () => {
    deps.rpc.mockResolvedValue({ data: { counts, students: [] }, error: null });
    const response = await call(
      undefined,
      `?q=lan&classId=${contactId}&state=verified&offset=50`
    );
    expect(await response.json()).toEqual({
      counts,
      students: [],
      page: { limit: 50, offset: 50, total: 54 },
    });
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_accounts', {
      ...base,
      p_search: 'lan',
      p_group_id: contactId,
      p_state: 'verified',
      p_limit: 50,
      p_offset: 50,
    });
  });

  it.each(['?state=other', '?offset=-1', '?q=a&q=b', '?extra=1'])(
    'refuses the query %s',
    async (query) => {
      expect((await call(undefined, query)).status).toBe(400);
      expect(deps.rpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    { ...invite, email: 'not-an-email' },
    { ...invite, name: ' ' },
    { ...invite, contactId: 'x' },
    { action: 'cancel' },
    { action: 'disconnect', guardianId },
    { action: 'rename', guardianId, name: ' ' },
    { action: 'rename', linkId: contactId, name: 'x'.repeat(121) },
    { action: 'other', guardianId },
  ])('refuses the change %j', async (body) => {
    expect((await call(body)).status).toBe(400);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('stores only the hash of the token it emails, for 14 days', async () => {
    const before = Date.now();
    const response = await call(invite);
    expect(response.status).toBe(201);
    const answer = await response.text();
    const [name, args] = deps.rpc.mock.calls[0] as [
      string,
      Record<string, string>,
    ];
    const [[{ token, ...email }]] = deps.send.mock.calls as [
      [Record<string, string>],
    ];
    expect(name).toBe('staff_parent_portal_invite');
    expect(args).toMatchObject({
      ...base,
      p_actor: staff.id,
      p_contact_id: contactId,
      p_guardian_id: null,
      p_link_id: null,
      p_name: 'Lan',
      p_token_hash: createHash('sha256')
        .update(token as string)
        .digest('hex'),
    });
    expect(JSON.stringify(args)).not.toContain(token);
    expect(answer).not.toContain(token);
    const days =
      (Date.parse(args.p_expires_at as string) - before) / 86_400_000;
    expect(days).toBeCloseTo(14, 2);
    expect(email).toEqual({
      actorId: staff.id,
      email: 'lan@example.test',
      guardianId,
      wsId,
    });
  });

  it('cancels exactly the invite whose email was not sent', async () => {
    deps.send.mockResolvedValue(false);
    const response = await call(invite);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ code: 'email_failed' });
    const [, invited] = deps.rpc.mock.calls[0] as [
      string,
      Record<string, string>,
    ];
    expect(deps.rpc.mock.calls[1]).toEqual([
      'staff_parent_portal_cancel_invite',
      {
        ...base,
        p_actor: staff.id,
        p_guardian_id: guardianId,
        p_token_hash: invited.p_token_hash,
      },
    ]);
  });

  it.each([
    ['parent_portal_guardian_exists', '23505', 409, 'parent_exists'],
    ['parent_portal_guardian_limit', '54000', 409, 'parent_limit'],
    ['parent_portal_guardian_linked', '55000', 409, 'parent_linked'],
    ['parent_portal_invite_recent', '55000', 429, 'invite_recent'],
    ['parent_portal_self_verification', '42501', 403, 'own_family'],
  ])(
    'answers %s without sending an email',
    async (message, code, status, name) => {
      refuse(message, code);
      const response = await call(invite);
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code: name });
      expect(deps.send).not.toHaveBeenCalled();
    }
  );

  it('renames a recorded or a linked parent', async () => {
    await call({ action: 'rename', guardianId, name: ' Lan ' });
    const response = await call({
      action: 'rename',
      linkId: contactId,
      name: 'Minh',
    });
    expect(await response.json()).toEqual({ renamed: true });
    const actor = { ...base, p_actor: staff.id };
    expect(deps.rpc.mock.calls).toEqual([
      [
        'staff_parent_portal_rename_parent',
        { ...actor, p_guardian_id: guardianId, p_link_id: null, p_name: 'Lan' },
      ],
      [
        'staff_parent_portal_rename_parent',
        {
          ...actor,
          p_guardian_id: null,
          p_link_id: contactId,
          p_name: 'Minh',
        },
      ],
    ]);
  });

  it('cancels, disconnects and removes as the signed-in staff member', async () => {
    await call({ action: 'cancel', guardianId });
    await call({ action: 'disconnect', linkId: contactId });
    await call({ action: 'remove', linkId: contactId });
    const actor = { ...base, p_actor: staff.id };
    expect(deps.rpc.mock.calls).toEqual([
      [
        'staff_parent_portal_cancel_invite',
        { ...actor, p_guardian_id: guardianId },
      ],
      ['staff_parent_portal_disconnect', { ...actor, p_link_id: contactId }],
      [
        'staff_parent_portal_remove_guardian',
        { ...actor, p_guardian_id: null, p_link_id: contactId },
      ],
    ]);
  });
});

it('emails a link to the accept page, escaped in HTML', () => {
  const url = parentInviteUrl(wsId, 'synthetic');
  expect(new URL(url).pathname).toBe('/parent-invite');
  expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
    app: 'easy',
    token: 'synthetic',
    workspace: wsId,
  });
  const { html, text } = parentInviteContent(url);
  expect(html).toContain(`href="${url.replaceAll('&', '&amp;')}"`);
  expect(text).toContain(url);
});
