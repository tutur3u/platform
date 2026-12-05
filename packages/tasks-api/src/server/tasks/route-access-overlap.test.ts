import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  USER_ID,
  mocks,
  queueResult,
  resetTaskRouteFixtures,
} from './task-route.test-fixture';

async function loadGetTasks() {
  const { handleTaskRouteGET } = await import('./route.js');
  return () =>
    handleTaskRouteGET(
      new NextRequest('http://localhost/api/v1/workspaces/ws-1/tasks'),
      { params: Promise.resolve({ wsId: 'ws-1' }) },
      {
        supabase: mocks.memberClient as never,
        user: { email: 'member@example.com', id: USER_ID } as never,
      }
    );
}

describe('workspace task route access overlap', () => {
  beforeEach(resetTaskRouteFixtures);

  it('reads the workspace row only after membership resolves', async () => {
    let resolveMembership!: (value: { ok: boolean }) => void;
    mocks.verifyWorkspaceMembershipType.mockReturnValue(
      new Promise((resolve) => {
        resolveMembership = resolve;
      })
    );
    queueResult(mocks.adminQueues, 'workspaces', {
      data: { personal: false },
      error: null,
    });
    queueResult(mocks.adminQueues, 'tasks', {
      count: 0,
      data: [],
      error: null,
    });

    const getTasks = await loadGetTasks();
    const pending = getTasks();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.adminClient.from).not.toHaveBeenCalledWith('workspaces');

    resolveMembership({ ok: true });
    expect((await pending).status).toBe(200);
    expect(mocks.adminClient.from).toHaveBeenCalledWith('workspaces');
  });

  it('forwards the scoped transport to the board access permission lookup', async () => {
    const boardId = '00000000-0000-4000-8000-000000000010';
    // The session client misses the membership the admin lookup confirms.
    mocks.verifyWorkspaceMembershipType
      .mockResolvedValueOnce({ error: 'membership_missing', ok: false })
      .mockResolvedValueOnce({ ok: true });
    mocks.getPermissions.mockResolvedValue({
      containsPermission: () => false,
    });
    queueResult(mocks.adminQueues, 'workspace_boards', {
      data: { id: boardId, ws_id: 'ws-1' },
      error: null,
    });
    queueResult(mocks.adminQueues, 'workspaces', {
      data: { personal: false },
      error: null,
    });
    const readFetch = vi.fn<typeof fetch>();
    const { handleTaskRouteGET } = await import('./route.js');

    await handleTaskRouteGET(
      new NextRequest(
        `http://localhost/api/v1/workspaces/ws-1/tasks?boardId=${boardId}`
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) },
      {
        supabase: mocks.memberClient as never,
        user: { email: 'member@example.com', id: USER_ID } as never,
      },
      true,
      readFetch
    );

    expect(mocks.getPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ adminFetch: readFetch })
    );
  });

  it('still denies a non-member before the workspace row is read', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      error: 'membership_missing',
      ok: false,
    });
    queueResult(mocks.adminQueues, 'workspaces', {
      data: null,
      error: { message: 'workspace lookup failed' },
    });

    const response = await (await loadGetTasks())();

    expect(response.status).toBe(403);
    expect(mocks.adminClient.from).not.toHaveBeenCalledWith('tasks');
  });

  it('still answers a membership lookup failure with 500', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      error: 'membership_lookup_failed',
      ok: false,
    });

    const response = await (await loadGetTasks())();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to verify workspace membership',
    });
  });
});
