import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it } from 'vitest';
import { hidesMemberEmails, visibleGuestEmail } from './guest-visibility';

function secrets(rows: Array<{ name: string }>, error: unknown = null) {
  const calls: unknown[][] = [];
  const query = {
    select: (...args: unknown[]) => (calls.push(['select', ...args]), query),
    eq: (...args: unknown[]) => (calls.push(['eq', ...args]), query),
    limit: async (...args: unknown[]) => {
      calls.push(['limit', ...args]);
      return { data: error ? null : rows, error };
    },
  };
  const client = {
    from: (table: string) => (calls.push(['from', table]), query),
  } as unknown as TypedSupabaseClient;
  return { client, calls };
}

describe('hidesMemberEmails', () => {
  it('reads only the enabled HIDE_MEMBER_EMAIL secret of the workspace', async () => {
    const { client, calls } = secrets([{ name: 'HIDE_MEMBER_EMAIL' }]);
    await expect(hidesMemberEmails(client, 'ws')).resolves.toBe(true);
    expect(calls).toEqual([
      ['from', 'workspace_secrets'],
      ['select', 'name'],
      ['eq', 'ws_id', 'ws'],
      ['eq', 'name', 'HIDE_MEMBER_EMAIL'],
      ['eq', 'value', 'true'],
      ['limit', 1],
    ]);
  });

  it('shows addresses without the secret and throws on a failed read', async () => {
    await expect(hidesMemberEmails(secrets([]).client, 'ws')).resolves.toBe(
      false
    );
    await expect(
      hidesMemberEmails(secrets([], new Error('down')).client, 'ws')
    ).rejects.toThrow('down');
  });
});

describe('visibleGuestEmail', () => {
  const hidden = { userId: 'viewer', hideMemberEmail: true };
  const member = {
    email: 'm@example.com',
    source: 'member' as const,
    user_id: 'u',
  };

  it('hides account-linked guests except the viewer, and keeps typed or contact addresses', () => {
    expect(visibleGuestEmail(member, hidden)).toBeNull();
    expect(visibleGuestEmail({ ...member, user_id: 'viewer' }, hidden)).toBe(
      'm@example.com'
    );
    expect(visibleGuestEmail({ ...member, user_id: null }, hidden)).toBeNull();
    expect(
      visibleGuestEmail({ ...member, source: 'email', user_id: null }, hidden)
    ).toBe('m@example.com');
    expect(
      visibleGuestEmail({ ...member, source: 'contact', user_id: null }, hidden)
    ).toBe('m@example.com');
    expect(
      visibleGuestEmail(member, { userId: 'viewer', hideMemberEmail: false })
    ).toBe('m@example.com');
  });
});
