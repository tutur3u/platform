import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createSharedMailbox: vi.fn(),
  deleteSharedMailbox: vi.fn(),
  listExistingMailboxes: vi.fn(),
  listMailboxMembers: vi.fn(),
  removeMailboxMember: vi.fn(),
  resolveMailRouteContext: vi.fn(),
  upsertMailboxMember: vi.fn(),
}));

vi.mock('@/lib/mail/auth', () => ({
  resolveMailRouteContext: (...args: unknown[]) =>
    mocks.resolveMailRouteContext(...args),
}));

vi.mock('@/lib/mail/repository', () => ({
  createSharedMailbox: (...args: unknown[]) =>
    mocks.createSharedMailbox(...args),
  deleteSharedMailbox: (...args: unknown[]) =>
    mocks.deleteSharedMailbox(...args),
  listMailboxMembers: (...args: unknown[]) => mocks.listMailboxMembers(...args),
  removeMailboxMember: (...args: unknown[]) =>
    mocks.removeMailboxMember(...args),
  upsertMailboxMember: (...args: unknown[]) =>
    mocks.upsertMailboxMember(...args),
}));

vi.mock('@/lib/mail/repository/existing-mailboxes', () => ({
  listExistingMailboxes: (...args: unknown[]) =>
    mocks.listExistingMailboxes(...args),
}));

import { DELETE as deleteMailbox } from './[mailboxId]/route';
import { DELETE as deleteMember } from './[mailboxId]/members/[userId]/route';
import { POST as postMember } from './[mailboxId]/members/route';
import { POST as createMailbox, GET as listMailboxes } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveMailRouteContext.mockResolvedValue({
    context: {
      normalizedWsId: '00000000-0000-0000-0000-000000000000',
      supabase: {},
      user: { email: 'phucvo@tuturuuu.com', id: 'actor-1' },
    },
    isStaff: true,
    ok: true,
  });
});

describe('shared mailbox & membership API routes', () => {
  it('POST /mailboxes creates a shared @tuturuuu.com mailbox with 201 and auditId', async () => {
    mocks.createSharedMailbox.mockResolvedValue({
      auditId: 'audit-create-1',
      mailbox: {
        address: 'marketing@tuturuuu.com',
        displayName: 'Marketing',
        id: 'mb-1',
        role: 'owner',
        type: 'shared',
      },
      ok: true,
    });

    const response = await createMailbox(
      new NextRequest(
        'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes',
        {
          body: JSON.stringify({
            address: 'Marketing@Tuturuuu.com',
            displayName: 'Marketing',
          }),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        }
      ),
      { params: Promise.resolve({ wsId: 'ws' }) }
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      auditId: 'audit-create-1',
      mailbox: { address: 'marketing@tuturuuu.com', type: 'shared' },
    });
  });

  it('GET /mailboxes lists for the caller without asking for a change', async () => {
    const list = {
      mailboxes: [
        {
          address: 'team@example.invalid',
          displayName: 'Team',
          id: 'mb-1',
          role: 'viewer',
          type: 'shared',
        },
      ],
      user: { id: 'actor-1' },
    };
    mocks.listExistingMailboxes.mockResolvedValue(list);

    const response = await listMailboxes(
      new NextRequest(
        'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes'
      ),
      { params: Promise.resolve({ wsId: 'ws' }) }
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(list);
    expect(mocks.listExistingMailboxes).toHaveBeenCalledWith(
      expect.objectContaining({
        readOnly: true,
        user: expect.objectContaining({ id: 'actor-1' }),
      })
    );
  });

  it('/mailboxes refuses a caller without access before it does anything', async () => {
    mocks.resolveMailRouteContext.mockImplementation(async () => ({
      ok: false,
      response: Response.json({ error: 'Forbidden' }, { status: 403 }),
    }));
    const url = 'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes';
    const context = { params: Promise.resolve({ wsId: 'ws' }) };
    const post = new NextRequest(url, { body: '{', method: 'POST' });

    expect((await listMailboxes(new NextRequest(url), context)).status).toBe(
      403
    );
    expect((await createMailbox(post, context)).status).toBe(403);
    expect(post.bodyUsed).toBe(false);
    expect(mocks.listExistingMailboxes).not.toHaveBeenCalled();
    expect(mocks.createSharedMailbox).not.toHaveBeenCalled();
  });

  it('POST /mailboxes rejects non-tuturuuu.com addresses with 400', async () => {
    const response = await createMailbox(
      new NextRequest(
        'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes',
        {
          body: JSON.stringify({ address: 'marketing@example.com' }),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        }
      ),
      { params: Promise.resolve({ wsId: 'ws' }) }
    );

    expect(response.status).toBe(400);
    expect(mocks.createSharedMailbox).not.toHaveBeenCalled();
  });

  it('DELETE /mailboxes/[mailboxId] returns 400 for a non-UUID mailboxId', async () => {
    const response = await deleteMailbox(
      new NextRequest(
        'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes/not-a-uuid',
        { method: 'DELETE' }
      ),
      { params: Promise.resolve({ mailboxId: 'not-a-uuid', wsId: 'ws' }) }
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'invalid_input' });
    expect(mocks.deleteSharedMailbox).not.toHaveBeenCalled();
  });

  it('DELETE /mailboxes/[mailboxId] returns 409 when mailbox is active catch-all target', async () => {
    const validId = '11111111-1111-4111-8111-111111111111';
    mocks.deleteSharedMailbox.mockResolvedValue({
      code: 'catch_all_target',
      error: 'Reassign catch-all first',
      ok: false,
      status: 409,
    });

    const response = await deleteMailbox(
      new NextRequest(
        `https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes/${validId}`,
        { method: 'DELETE' }
      ),
      { params: Promise.resolve({ mailboxId: validId, wsId: 'ws' }) }
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'catch_all_target' });
  });

  it('POST /members returns 409 last_owner when demoting the sole owner', async () => {
    mocks.upsertMailboxMember.mockResolvedValue({
      code: 'last_owner',
      error: 'Must keep at least one owner',
      ok: false,
      status: 409,
    });

    const response = await postMember(
      new NextRequest(
        'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes/mb-1/members',
        {
          body: JSON.stringify({
            role: 'sender',
            userId: '11111111-1111-4111-8111-111111111111',
          }),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        }
      ),
      { params: Promise.resolve({ mailboxId: 'mb-1', wsId: 'ws' }) }
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'last_owner' });
  });

  it('DELETE /members/[userId] returns 409 last_member when removing the sole member', async () => {
    mocks.removeMailboxMember.mockResolvedValue({
      code: 'last_member',
      error: 'Cannot remove last member',
      ok: false,
      status: 409,
    });

    const response = await deleteMember(
      new NextRequest(
        'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes/11111111-1111-4111-8111-111111111111/members/22222222-2222-4222-8222-222222222222',
        { method: 'DELETE' }
      ),
      {
        params: Promise.resolve({
          mailboxId: '11111111-1111-4111-8111-111111111111',
          userId: '22222222-2222-4222-8222-222222222222',
          wsId: 'ws',
        }),
      }
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'last_member' });
  });

  it('DELETE /members/[userId] rejects non-UUID path params with 400', async () => {
    const response = await deleteMember(
      new NextRequest(
        'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes/11111111-1111-4111-8111-111111111111/members/not-a-uuid',
        { method: 'DELETE' }
      ),
      {
        params: Promise.resolve({
          mailboxId: '11111111-1111-4111-8111-111111111111',
          userId: 'not-a-uuid',
          wsId: 'ws',
        }),
      }
    );

    expect(response.status).toBe(400);
    expect(mocks.removeMailboxMember).not.toHaveBeenCalled();
  });

  it('DELETE /members/[userId] returns 204 when audited removal succeeds', async () => {
    mocks.removeMailboxMember.mockResolvedValue({
      auditId: 'audit-rm-1',
      ok: true,
    });

    const response = await deleteMember(
      new NextRequest(
        'https://mail.tuturuuu.com/api/v1/workspaces/ws/mail/mailboxes/11111111-1111-4111-8111-111111111111/members/33333333-3333-4333-8333-333333333333',
        { method: 'DELETE' }
      ),
      {
        params: Promise.resolve({
          mailboxId: '11111111-1111-4111-8111-111111111111',
          userId: '33333333-3333-4333-8333-333333333333',
          wsId: 'ws',
        }),
      }
    );

    expect(response.status).toBe(204);
  });
});
