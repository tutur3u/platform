import { describe, expect, it, vi } from 'vitest';
import type { MiraToolContext } from '../mira-tool-types';
import { executeGetMyTasks } from './my-tasks';

const WS_ID = '00000000-0000-4000-8000-000000000002';
const DENIED = { error: 'Tasks are not available for this workspace' };

type Rows = {
  workspace: { personal: boolean; creator_id: string } | null;
  membership: { user_id: string } | null;
  lookupError?: { message: string };
};

function createAdminClient(rows: Rows) {
  const rpc = vi.fn(async () => ({
    data: [
      {
        task_id: 'task-1',
        task_name: 'Ship report',
        task_priority: null,
        task_end_date: null,
        task_completed_at: null,
        task_closed_at: null,
      },
    ],
    error: null,
  }));
  const from = vi.fn((table: string) => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      maybeSingle: async () => {
        if (rows.lookupError) return { data: null, error: rows.lookupError };
        return {
          data: table === 'workspaces' ? rows.workspace : rows.membership,
          error: null,
        };
      },
    };
    return builder;
  });
  return { client: { from, rpc }, from, rpc };
}

function channelContext(client: unknown, wsId = WS_ID): MiraToolContext {
  return {
    userId: 'user-1',
    wsId,
    supabase: client,
  } as unknown as MiraToolContext;
}

describe('get_my_tasks workspace task-read rule on the RPC path', () => {
  it("denies another user's personal workspace despite a member row, without calling the RPC", async () => {
    const { client, rpc } = createAdminClient({
      workspace: { personal: true, creator_id: 'user-2' },
      membership: { user_id: 'user-1' },
    });

    expect(await executeGetMyTasks({}, channelContext(client))).toEqual(DENIED);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('gives the same denial for a missing workspace and a malformed id', async () => {
    const missing = createAdminClient({ workspace: null, membership: null });
    expect(await executeGetMyTasks({}, channelContext(missing.client))).toEqual(
      DENIED
    );
    const malformed = createAdminClient({
      workspace: { personal: false, creator_id: 'user-9' },
      membership: { user_id: 'user-1' },
    });
    expect(
      await executeGetMyTasks({}, channelContext(malformed.client, 'ws-1'))
    ).toEqual(DENIED);
    expect(missing.rpc).not.toHaveBeenCalled();
    expect(malformed.rpc).not.toHaveBeenCalled();
  });

  it('denies a shared workspace without a member row and fails closed on a lookup error', async () => {
    const outsider = createAdminClient({
      workspace: { personal: false, creator_id: 'user-9' },
      membership: null,
    });
    expect(
      await executeGetMyTasks({}, channelContext(outsider.client))
    ).toEqual(DENIED);
    const broken = createAdminClient({
      workspace: null,
      membership: null,
      lookupError: { message: 'relation lookup failed' },
    });
    expect(await executeGetMyTasks({}, channelContext(broken.client))).toEqual(
      DENIED
    );
    expect(outsider.rpc).not.toHaveBeenCalled();
    expect(broken.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['a shared workspace member', { personal: false, creator_id: 'user-9' }],
    [
      'the personal workspace creator',
      { personal: true, creator_id: 'user-1' },
    ],
  ])('calls the RPC for %s', async (_label, workspace) => {
    const { client, rpc } = createAdminClient({
      workspace,
      membership: workspace.personal ? null : { user_id: 'user-1' },
    });

    const result = await executeGetMyTasks({}, channelContext(client));

    expect(rpc).toHaveBeenCalledWith(
      'get_user_accessible_tasks',
      expect.objectContaining({ p_user_id: 'user-1', p_ws_id: WS_ID })
    );
    expect(result).toMatchObject({ totalActive: 1 });
  });

  it('checks access through the admin client when one is supplied', async () => {
    const userClient = createAdminClient({ workspace: null, membership: null });
    const admin = createAdminClient({
      workspace: { personal: false, creator_id: 'user-9' },
      membership: { user_id: 'user-1' },
    });
    const ctx = {
      ...channelContext(userClient.client),
      adminSupabase: admin.client,
    } as unknown as MiraToolContext;

    expect(await executeGetMyTasks({}, ctx)).toMatchObject({ totalActive: 1 });
    expect(admin.from).toHaveBeenCalledWith('workspaces');
    expect(userClient.rpc).toHaveBeenCalledTimes(1);
  });
});
