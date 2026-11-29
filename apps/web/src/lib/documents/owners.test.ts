import { describe, expect, it, vi } from 'vitest';
import { loadDocumentOwners } from './owners';

vi.mock('server-only', () => ({}));

function client(members: string[], profiles: { user_id: string }[]) {
  const reads: string[] = [];
  const from = vi.fn((table: string) => {
    reads.push(table);
    const rows =
      table === 'workspace_members'
        ? members.map((user_id) => ({ user_id }))
        : profiles.map((row) => ({ ...row, full_name: row.user_id }));
    const query = {
      select: () => query,
      eq: () => query,
      in: async (_column: string, ids: string[]) => ({
        data: rows.filter((row) => ids.includes(row.user_id)),
        error: null,
      }),
    };
    return query;
  });
  return { supabase: { from } as never, reads };
}

describe('document owner names', () => {
  it('reads profiles through the viewer session without a member filter', async () => {
    const { supabase, reads } = client([], [{ user_id: 'a' }]);
    await expect(
      loadDocumentOwners({ supabase, wsId: 'ws', appSession: false }, ['a'])
    ).resolves.toEqual([{ user_id: 'a', full_name: 'a' }]);
    expect(reads).toEqual(['user_private_details']);
  });

  it('limits a Docs app session to current workspace members', async () => {
    const { supabase, reads } = client(
      ['member'],
      [{ user_id: 'member' }, { user_id: 'former' }]
    );
    await expect(
      loadDocumentOwners({ supabase, wsId: 'ws', appSession: true }, [
        'member',
        'former',
      ])
    ).resolves.toEqual([{ user_id: 'member', full_name: 'member' }]);
    expect(reads).toEqual(['workspace_members', 'user_private_details']);
  });

  it('skips the profile read when no owner is still a member', async () => {
    const { supabase, reads } = client([], [{ user_id: 'former' }]);
    await expect(
      loadDocumentOwners({ supabase, wsId: 'ws', appSession: true }, ['former'])
    ).resolves.toEqual([]);
    expect(reads).toEqual(['workspace_members']);
  });
});
