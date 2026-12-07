import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import {
  hidesMemberEmails,
  loadGuestEmailPolicy,
  visibleGuestEmail,
} from './guest-visibility';

function secrets(
  rows: Array<{ name: string; value: string }>,
  error: unknown = null
) {
  const calls: unknown[][] = [];
  const query = {
    select: (...args: unknown[]) => (calls.push(['select', ...args]), query),
    eq: (...args: unknown[]) => (calls.push(['eq', ...args]), query),
    in: (...args: unknown[]) => (calls.push(['in', ...args]), query),
    order: async (...args: unknown[]) => {
      calls.push(['order', ...args]);
      return { data: error ? null : rows, error };
    },
  };
  const client = {
    from: (table: string) => (calls.push(['from', table]), query),
  } as unknown as TypedSupabaseClient;
  return { client, calls };
}

describe('hidesMemberEmails', () => {
  it('reads the workspace HIDE_MEMBER_EMAIL secret through the shared reader', async () => {
    const { client, calls } = secrets([
      { name: 'HIDE_MEMBER_EMAIL', value: 'true' },
    ]);
    await expect(hidesMemberEmails(client, 'ws')).resolves.toBe(true);
    expect(calls).toEqual([
      ['from', 'workspace_secrets'],
      ['select', 'name, value'],
      ['eq', 'ws_id', 'ws'],
      ['in', 'name', ['HIDE_MEMBER_EMAIL']],
      ['order', 'created_at', { ascending: false }],
    ]);
  });

  it('hides addresses only when the secret is true', async () => {
    await expect(hidesMemberEmails(secrets([]).client, 'ws')).resolves.toBe(
      false
    );
    await expect(
      hidesMemberEmails(
        secrets([{ name: 'HIDE_MEMBER_EMAIL', value: 'false' }]).client,
        'ws'
      )
    ).resolves.toBe(false);
  });

  it('throws on a failed read or an empty workspace ID', async () => {
    await expect(
      hidesMemberEmails(secrets([], new Error('down')).client, 'ws')
    ).rejects.toThrow('down');
    const { client, calls } = secrets([]);
    await expect(hidesMemberEmails(client, ' ')).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe('loadGuestEmailPolicy', () => {
  function client(
    permission: { data: boolean | null; error: unknown },
    hidden = false
  ) {
    const rpc = vi.fn(async () => permission);
    const { client: base } = secrets(
      hidden ? [{ name: 'HIDE_MEMBER_EMAIL', value: 'true' }] : []
    );
    return {
      rpc,
      client: Object.assign(base, { rpc }) as unknown as TypedSupabaseClient,
    };
  }

  it('asks for view_users_private_info of the caller in the workspace', async () => {
    const { client: sb, rpc } = client({ data: true, error: null }, true);
    await expect(loadGuestEmailPolicy(sb, 'ws', 'user')).resolves.toEqual({
      hideMemberEmail: true,
      canViewPrivateInfo: true,
    });
    expect(rpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_ws_id: 'ws',
      p_user_id: 'user',
      p_permission: 'view_users_private_info',
    });
  });

  it('treats a missing grant as no access and a failed read as an error', async () => {
    await expect(
      loadGuestEmailPolicy(
        client({ data: null, error: null }).client,
        'ws',
        'u'
      )
    ).resolves.toEqual({ hideMemberEmail: false, canViewPrivateInfo: false });
    await expect(
      loadGuestEmailPolicy(
        client({ data: null, error: new Error('rpc down') }).client,
        'ws',
        'u'
      )
    ).rejects.toThrow('rpc down');
  });
});

describe('visibleGuestEmail', () => {
  const hidden = {
    userId: 'viewer',
    hideMemberEmail: true,
    canViewPrivateInfo: true,
  };
  const shown = { ...hidden, hideMemberEmail: false };
  const member = {
    email: 'm@example.com',
    source: 'member' as const,
    user_id: 'u',
  };
  const contact = { ...member, source: 'contact' as const, user_id: null };

  it('hides account-linked guests except the viewer, and keeps typed addresses', () => {
    expect(visibleGuestEmail(member, hidden)).toBeNull();
    expect(visibleGuestEmail({ ...member, user_id: 'viewer' }, hidden)).toBe(
      'm@example.com'
    );
    expect(visibleGuestEmail({ ...member, user_id: null }, hidden)).toBeNull();
    expect(
      visibleGuestEmail({ ...member, source: 'email', user_id: null }, hidden)
    ).toBe('m@example.com');
    expect(visibleGuestEmail(member, shown)).toBe('m@example.com');
    expect(
      visibleGuestEmail(member, { ...shown, canViewPrivateInfo: false })
    ).toBe('m@example.com');
  });

  it('shows a contact address only with private info access and emails shown', () => {
    expect(visibleGuestEmail(contact, hidden)).toBeNull();
    expect(
      visibleGuestEmail(contact, { ...shown, canViewPrivateInfo: false })
    ).toBeNull();
    expect(
      visibleGuestEmail(contact, { ...hidden, canViewPrivateInfo: false })
    ).toBeNull();
    expect(visibleGuestEmail(contact, shown)).toBe('m@example.com');
  });
});
