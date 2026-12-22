// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { filterReadableWorkspaceTasks } from '../workspace-task-read-access';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const MEMBER_WS_ID = '22222222-2222-4222-8222-222222222222';
const PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_PERSONAL_WS_ID = '66666666-6666-4666-8666-666666666666';
const FORMER_WS_ID = '77777777-7777-4777-8777-777777777777';

const WORKSPACES: Record<string, { personal: boolean; creator_id: string }> = {
  [MEMBER_WS_ID]: { personal: false, creator_id: 'other' },
  [PERSONAL_WS_ID]: { personal: true, creator_id: USER_ID },
  [OTHER_PERSONAL_WS_ID]: { personal: true, creator_id: 'other' },
  [FORMER_WS_ID]: { personal: false, creator_id: 'other' },
};
const MEMBER_OF = [MEMBER_WS_ID, OTHER_PERSONAL_WS_ID];

function createStore(membershipError: { message: string } | null = null) {
  const from = vi.fn((table: string) => {
    const filters: Record<string, string> = {};
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (column: string, value: string) => {
        filters[column] = value;
        return query;
      },
      maybeSingle: async () => {
        if (table === 'workspaces') {
          return { data: WORKSPACES[filters.id ?? ''] ?? null, error: null };
        }
        if (membershipError) return { data: null, error: membershipError };
        return {
          data: MEMBER_OF.includes(filters.ws_id ?? '')
            ? { user_id: USER_ID }
            : null,
          error: null,
        };
      },
    };
    return query;
  });
  return { client: { from } as never, from };
}

const row = (id: string, wsId?: string | null) => ({ id, wsId });

describe('filterReadableWorkspaceTasks', () => {
  it('keeps the rows of readable workspaces in order', async () => {
    const { client } = createStore();

    const rows = await filterReadableWorkspaceTasks(
      client,
      USER_ID,
      [
        row('former', FORMER_WS_ID),
        row('member', MEMBER_WS_ID),
        row('other-personal', OTHER_PERSONAL_WS_ID),
        row('no-workspace', null),
        row('own-personal', PERSONAL_WS_ID),
        row('member-again', MEMBER_WS_ID),
      ],
      (item) => item.wsId
    );

    expect(rows.map((item) => item.id)).toEqual([
      'member',
      'own-personal',
      'member-again',
    ]);
  });

  it('checks each workspace once and reads nothing without rows', async () => {
    const { client, from } = createStore();
    const readFrom = (table: string) =>
      from.mock.calls.filter(([name]) => name === table).length;

    await filterReadableWorkspaceTasks(client, USER_ID, [], () => null);
    expect(from).not.toHaveBeenCalled();

    await filterReadableWorkspaceTasks(
      client,
      USER_ID,
      [row('a', MEMBER_WS_ID), row('b', MEMBER_WS_ID)],
      (item) => item.wsId
    );
    expect(readFrom('workspaces')).toBe(1);
    expect(readFrom('workspace_members')).toBe(1);
  });

  it('throws when a lookup fails', async () => {
    const { client } = createStore({ message: 'lookup failed' });

    await expect(
      filterReadableWorkspaceTasks(
        client,
        USER_ID,
        [row('member', MEMBER_WS_ID)],
        (item) => item.wsId
      )
    ).rejects.toEqual({ message: 'lookup failed' });
  });
});
