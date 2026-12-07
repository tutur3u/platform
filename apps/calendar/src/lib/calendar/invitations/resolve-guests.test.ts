import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it } from 'vitest';
import {
  dedupeGuests,
  type ResolvedGuest,
  resolveGuests,
} from './resolve-guests';

const MEMBER = '00000000-0000-4000-8000-000000000001';
const CONTACT = '00000000-0000-4000-8000-000000000002';

function admin() {
  const calls: Array<[string, ...unknown[]]> = [];
  const rows: Record<string, unknown[]> = {
    workspace_members: [
      {
        user_id: MEMBER,
        users: {
          display_name: 'Lan',
          user_private_details: { email: 'Lan@Example.com' },
        },
      },
    ],
    workspace_users: [
      {
        id: CONTACT,
        email: 'dan@example.com',
        display_name: 'Dan',
        full_name: null,
      },
    ],
  };
  const client = {
    from(table: string) {
      calls.push(['from', table]);
      const query = {
        select: (...args: unknown[]) => (
          calls.push(['select', ...args]),
          query
        ),
        eq: (...args: unknown[]) => (calls.push(['eq', table, ...args]), query),
        in: async (...args: unknown[]) => {
          calls.push(['in', table, ...args]);
          return { data: rows[table], error: null };
        },
      };
      return query;
    },
  } as unknown as TypedSupabaseClient;
  return { client, calls };
}

const open = { hideMemberEmail: false, canViewPrivateInfo: true };

describe('resolveGuests contact addresses', () => {
  it.each([
    ['the workspace hides member emails', { ...open, hideMemberEmail: true }],
    ['the caller lacks private info', { ...open, canViewPrivateInfo: false }],
  ])('refuses a contact when %s, before reading it', async (_, policy) => {
    const { client, calls } = admin();
    await expect(
      resolveGuests(
        client,
        'ws',
        [{ source: 'contact', contactId: CONTACT }],
        policy
      )
    ).rejects.toMatchObject({ status: 403, code: 'contact_email_hidden' });
    expect(calls.some(([, table]) => table === 'workspace_users')).toBe(false);
  });

  it('resolves a contact for a caller who may see contact emails', async () => {
    const { client } = admin();
    await expect(
      resolveGuests(
        client,
        'ws',
        [{ source: 'contact', contactId: CONTACT }],
        open
      )
    ).resolves.toEqual([
      {
        email: 'dan@example.com',
        display_name: 'Dan',
        user_id: null,
        contact_id: CONTACT,
        source: 'contact',
        is_optional: false,
      },
    ]);
  });

  it('still resolves members under hidden emails, from MEMBER rows only', async () => {
    const { client, calls } = admin();
    const [guest] = await resolveGuests(
      client,
      'ws',
      [{ source: 'member', userId: MEMBER }],
      { hideMemberEmail: true, canViewPrivateInfo: false }
    );
    expect(guest).toMatchObject({
      email: 'lan@example.com',
      user_id: MEMBER,
      source: 'member',
    });
    expect(calls).toContainEqual(['eq', 'workspace_members', 'type', 'MEMBER']);
    expect(calls).toContainEqual(['eq', 'workspace_members', 'ws_id', 'ws']);
  });
});

describe('dedupeGuests', () => {
  const guest = (
    source: ResolvedGuest['source'],
    extra: Partial<ResolvedGuest> = {}
  ): ResolvedGuest => ({
    email: 'lan@example.com',
    display_name: null,
    user_id: null,
    contact_id: null,
    source,
    is_optional: false,
    ...extra,
  });

  it('keeps the member entry when a typed or contact copy comes first', () => {
    const member = guest('member', { user_id: MEMBER, display_name: 'Lan' });
    const contact = guest('contact', { contact_id: CONTACT });
    expect(dedupeGuests([guest('email'), contact, member])).toEqual([member]);
    expect(dedupeGuests([guest('email'), contact])).toEqual([contact]);
    expect(dedupeGuests([member, guest('email')])).toEqual([member]);
  });
});
