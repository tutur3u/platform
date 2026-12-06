import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { describe, expect, it } from 'vitest';
import {
  listAccessibleWorkspaceSummaries,
  resolveWorkspaceContextState,
} from './workspace-context';

type QueryState = {
  table: string;
  filters: Array<[string, string, unknown]>;
};

class WorkspaceContextSupabaseMock {
  public readonly states: QueryState[] = [];

  from(table: string) {
    const state: QueryState = {
      table,
      filters: [],
    };
    this.states.push(state);

    const respond = async () => this.respond(state);

    const makeBuilder = () =>
      Object.assign(
        Promise.resolve().then(() => respond()),
        {
          select: () => makeBuilder(),
          eq: (column: string, value: unknown) => {
            state.filters.push(['eq', column, value]);
            return makeBuilder();
          },
          in: (column: string, value: unknown) => {
            state.filters.push(['in', column, value]);
            return makeBuilder();
          },
        }
      );

    return makeBuilder();
  }

  private async respond(state: QueryState) {
    if (state.table !== 'workspace_members') {
      return { data: null, error: null };
    }

    const userFilter = state.filters.find(
      ([method, column]) => method === 'eq' && column === 'user_id'
    );
    if (userFilter?.[2] === 'user-1') {
      return {
        data: [
          {
            ws_id: 'personal-ws',
            workspaces: {
              id: 'personal-ws',
              name: 'Personal',
              personal: true,
              creator_id: 'user-1',
            },
          },
          {
            ws_id: 'team-ws',
            workspaces: {
              id: 'team-ws',
              name: 'Team Alpha',
              personal: false,
              creator_id: 'user-9',
            },
          },
        ],
        error: null,
      };
    }

    // user-2 holds a legacy member row in user-1's personal workspace, which
    // also sorts first by name.
    if (userFilter?.[2] === 'user-2') {
      return {
        data: [
          {
            ws_id: 'personal-ws',
            workspaces: {
              id: 'personal-ws',
              name: 'A Personal',
              personal: true,
              creator_id: 'user-1',
            },
          },
          {
            ws_id: 'own-personal-ws',
            workspaces: {
              id: 'own-personal-ws',
              name: 'Z Personal',
              personal: true,
              creator_id: 'user-2',
            },
          },
          {
            ws_id: 'team-ws',
            workspaces: {
              id: 'team-ws',
              name: 'Team Alpha',
              personal: false,
              creator_id: 'user-9',
            },
          },
        ],
        error: null,
      };
    }

    const workspaceIdsFilter = state.filters.find(
      ([method, column]) => method === 'in' && column === 'ws_id'
    );
    if (
      Array.isArray(workspaceIdsFilter?.[2]) &&
      workspaceIdsFilter[2].includes('personal-ws') &&
      workspaceIdsFilter[2].includes('team-ws')
    ) {
      return {
        data: [
          { ws_id: 'personal-ws' },
          { ws_id: 'team-ws' },
          { ws_id: 'team-ws' },
        ],
        error: null,
      };
    }

    return { data: [], error: null };
  }
}

describe('workspace context security', () => {
  it('lists only accessible workspaces for the current user', async () => {
    const supabaseMock = new WorkspaceContextSupabaseMock();
    const supabase = supabaseMock as unknown as TypedSupabaseClient;

    await expect(
      listAccessibleWorkspaceSummaries(supabase, 'user-1')
    ).resolves.toEqual([
      {
        id: 'personal-ws',
        memberCount: 1,
        name: 'Personal',
        personal: true,
      },
      {
        id: 'team-ws',
        memberCount: 2,
        name: 'Team Alpha',
        personal: false,
      },
    ]);
    expect(supabaseMock.states[0]?.filters).toContainEqual([
      'eq',
      'user_id',
      'user-1',
    ]);
    expect(supabaseMock.states[0]?.filters).toContainEqual([
      'eq',
      'type',
      'MEMBER',
    ]);
    expect(supabaseMock.states[1]?.filters).toContainEqual([
      'in',
      'ws_id',
      ['personal-ws', 'team-ws'],
    ]);
  });

  it('restricts workspace discovery and context switching to the personal workspace when requested', async () => {
    const supabaseMock = new WorkspaceContextSupabaseMock();
    const supabase = supabaseMock as unknown as TypedSupabaseClient;

    await expect(
      listAccessibleWorkspaceSummaries(supabase, 'user-1', {
        restrictToPersonal: true,
      })
    ).resolves.toEqual([
      {
        id: 'personal-ws',
        memberCount: 0,
        name: 'Personal',
        personal: true,
      },
    ]);

    await expect(
      resolveWorkspaceContextState({
        supabase,
        userId: 'user-1',
        requestedWorkspaceContextId: 'team-ws',
        fallbackWorkspaceId: 'personal-ws',
        strict: true,
        restrictToPersonal: true,
      })
    ).rejects.toThrow('Workspace "team-ws" is not accessible for this user.');
  });

  it('rejects inaccessible workspace context switches in strict mode', async () => {
    const supabaseMock = new WorkspaceContextSupabaseMock();
    const supabase = supabaseMock as unknown as TypedSupabaseClient;

    await expect(
      resolveWorkspaceContextState({
        supabase,
        userId: 'user-1',
        requestedWorkspaceContextId: 'outside-ws',
        fallbackWorkspaceId: 'team-ws',
        strict: true,
      })
    ).rejects.toThrow(
      'Workspace "outside-ws" is not accessible for this user.'
    );
    expect(supabaseMock.states[0]?.filters).toContainEqual([
      'eq',
      'user_id',
      'user-1',
    ]);
  });

  it("never lists or resolves another user's personal workspace through a legacy member row", async () => {
    const supabaseMock = new WorkspaceContextSupabaseMock();
    const supabase = supabaseMock as unknown as TypedSupabaseClient;

    const listed = await listAccessibleWorkspaceSummaries(supabase, 'user-2');
    expect(listed.map((workspace) => workspace.id)).toEqual([
      'own-personal-ws',
      'team-ws',
    ]);
    expect(supabaseMock.states[1]?.filters).toContainEqual([
      'in',
      'ws_id',
      ['own-personal-ws', 'team-ws'],
    ]);

    await expect(
      resolveWorkspaceContextState({ supabase, userId: 'user-2' })
    ).resolves.toMatchObject({
      wsId: 'own-personal-ws',
      workspaceContextId: 'personal',
    });
    await expect(
      resolveWorkspaceContextState({
        supabase,
        userId: 'user-2',
        requestedWorkspaceContextId: 'personal-ws',
        strict: true,
      })
    ).rejects.toThrow(
      'Workspace "personal-ws" is not accessible for this user.'
    );
    await expect(
      resolveWorkspaceContextState({
        supabase,
        userId: 'user-2',
        fallbackWorkspaceId: 'personal-ws',
      })
    ).resolves.toMatchObject({ wsId: 'own-personal-ws' });
  });
});
