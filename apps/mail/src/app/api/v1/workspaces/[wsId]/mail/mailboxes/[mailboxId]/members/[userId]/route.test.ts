import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const removeMailboxMemberMock = vi.fn();

vi.mock('@/lib/mail/repository', () => ({
  removeMailboxMember: (...args: unknown[]) => removeMailboxMemberMock(...args),
}));
vi.mock('@/lib/mail/route-utils', () => ({
  withMailContext: (
    _request: unknown,
    _wsId: string,
    run: (ctx: unknown) => unknown
  ) => run({ user: { id: 'actor' } }),
}));

import { DELETE } from './route';

const mailboxId = '6c9b30b1-770d-4196-921b-ad21e25f9864';

const remove = (userId: string) =>
  DELETE(
    new NextRequest('https://mail.example/members', { method: 'DELETE' }),
    {
      params: Promise.resolve({ mailboxId, userId, wsId: 'personal' }),
    }
  );

describe('DELETE mailbox member', () => {
  beforeEach(() => {
    removeMailboxMemberMock.mockReset().mockResolvedValue({ ok: true });
  });

  it.each([
    '6c9b30b1-770d-4196-921b-ad21e25f9864',
    '00000000-0000-0000-0000-000000000002',
  ])('removes the account %s', async (userId) => {
    expect((await remove(userId)).status).toBe(204);
    expect(removeMailboxMemberMock).toHaveBeenCalledWith(
      expect.objectContaining({ mailboxId, userId })
    );
  });

  it('refuses a malformed account id before any lookup', async () => {
    expect((await remove("x' or 1=1")).status).toBe(400);
    expect(removeMailboxMemberMock).not.toHaveBeenCalled();
  });

  it('passes a refused removal on to the caller', async () => {
    removeMailboxMemberMock.mockResolvedValue({
      code: 'last_owner',
      error: 'refused',
      ok: false,
      status: 409,
    });
    expect((await remove(mailboxId)).status).toBe(409);
  });
});
