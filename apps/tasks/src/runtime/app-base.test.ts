import { listWorkspaceCalendars } from '@tuturuuu/internal-api/calendar';
import { TUTURUUU_WEB_WORKSPACE_API_RESERVED_PATHS } from '@tuturuuu/utils/next-config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TASKS_CENTRAL_FIRST_API_PATTERNS,
  TASKS_OWNED_API_PATTERNS,
  tasksAppBaseResolver,
} from './app-base';

describe('Tasks app-API base resolver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the shared Web workspace reservation policy', () => {
    expect(TASKS_CENTRAL_FIRST_API_PATTERNS).toBe(
      TUTURUUU_WEB_WORKSPACE_API_RESERVED_PATHS
    );
    for (const pattern of TUTURUUU_WEB_WORKSPACE_API_RESERVED_PATHS) {
      expect(tasksAppBaseResolver.owns(pattern.replace(':wsId', 'ws-1'))).toBe(
        false
      );
    }
  });
  it('never treats the /api catch-all as ownership', () => {
    expect(TASKS_OWNED_API_PATTERNS).not.toContain('/api/[...path]');
    expect(TASKS_OWNED_API_PATTERNS.length).toBeGreaterThan(100);
  });

  it('owns explicit Tasks routes', () => {
    for (const path of [
      '/api/workspaces/ws-1',
      '/api/v1/workspaces/ws-1/task-boards',
      '/api/v1/workspaces/ws-1/task-boards/b-1/sprints/unplanned',
      '/api/v1/workspaces/ws-1/task-drafts',
    ]) {
      expect(tasksAppBaseResolver.owns(path)).toBe(true);
    }
  });

  it('leaves Web routes to Web', () => {
    for (const path of [
      '/api/workspaces/invitations',
      '/api/v1/workspaces',
      '/api/v1/users/me/profile',
      '/api/v1/auth/accounts',
      '/api/v1/workspaces/ws-1/members',
    ]) {
      expect(tasksAppBaseResolver.owns(path)).toBe(false);
      expect(tasksAppBaseResolver(path)).toBe(path);
    }
  });

  it('uses the same-origin Calendar mount from a mounted Tasks browser', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://tuturuuu.com' } });
    vi.stubGlobal('__tuturuuuAppBase', '/tasks');

    for (const path of [
      '/api/v1/workspaces/ws-1/calendars',
      '/api/v1/workspaces/ws-1/calendar/sync-status',
      '/api/v1/workspaces/ws-1/calendar/default-source',
      '/api/v1/workspaces/ws-1/calendar/sync-preferences',
      '/api/v1/workspaces/ws-1/calendar/series?ref=a%2Fb&ref=x',
    ]) {
      expect(tasksAppBaseResolver(path)).toBe(`/calendar${path}`);
      expect(tasksAppBaseResolver.owns(path.split('?')[0] ?? path)).toBe(false);
    }
    expect(tasksAppBaseResolver('/api/v1/users/me/profile')).toBe(
      '/api/v1/users/me/profile'
    );
    expect(tasksAppBaseResolver('/api/v1/workspaces/ws-1/task-boards')).toBe(
      '/tasks/api/v1/workspaces/ws-1/task-boards'
    );

    const fetch = vi.fn(async () => Response.json({ calendars: [] }));
    await listWorkspaceCalendars('ws-1', { fetch });
    expect(fetch).toHaveBeenCalledWith(
      '/calendar/api/v1/workspaces/ws-1/calendars',
      expect.objectContaining({ cache: 'no-store' })
    );
  });

  it.each([
    ['https://tasks.tuturuuu.com', ''],
    ['https://preview.example', '/tasks'],
  ])('preserves Calendar forwarding on %s', (origin, basePath) => {
    vi.stubGlobal('window', { location: { origin } });
    vi.stubGlobal('__tuturuuuAppBase', basePath);

    const path = '/api/v1/workspaces/ws-1/calendars';
    expect(tasksAppBaseResolver(path)).toBe(path);
  });
});
