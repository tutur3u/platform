import { registerDefaultAppBaseResolver } from '@tuturuuu/internal-api/client';
import { listWorkspaceTaskBoardCapacityRules } from '@tuturuuu/internal-api/tasks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  tasksApiPath,
  tasksBrowserApiOptions,
  withDocumentAppBase,
} from './tasks-paths';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
});

function register(app: string, base: string) {
  const resolver = Object.assign(
    (path: string) =>
      path.includes('/task-boards') || path.includes('/habits')
        ? `${base}${path}`
        : path,
    { owns: (path: string) => path.includes('/task-boards') }
  );
  cleanups.push(registerDefaultAppBaseResolver(resolver, { app }));
}

describe('tasksApiPath', () => {
  it('resolves Tasks-owned paths under the mount inside Tasks', () => {
    register('tasks', '/tasks');
    expect(tasksApiPath('/api/v1/workspaces/w/task-boards')).toBe(
      '/tasks/api/v1/workspaces/w/task-boards'
    );
    expect(tasksApiPath('/api/v1/workspaces/w/members')).toBe(
      '/api/v1/workspaces/w/members'
    );
  });

  it('leaves paths unchanged in another app (Web)', () => {
    register('web', '/web');
    expect(tasksApiPath('/api/v1/workspaces/w/task-boards')).toBe(
      '/api/v1/workspaces/w/task-boards'
    );
  });

  it('leaves paths unchanged with no resolver', () => {
    expect(tasksApiPath('/api/v1/x')).toBe('/api/v1/x');
  });
});

describe('withDocumentAppBase', () => {
  it('prefixes the mounted document base once', () => {
    vi.stubGlobal('__tuturuuuAppBase', '/tasks');
    expect(withDocumentAppBase('/ws/tasks/1')).toBe('/tasks/ws/tasks/1');
    expect(withDocumentAppBase('/tasks/ws')).toBe('/tasks/ws');
    expect(withDocumentAppBase('/')).toBe('/tasks');
    expect(withDocumentAppBase('//evil.example')).toBe('//evil.example');
    expect(withDocumentAppBase('https://x.test/a')).toBe('https://x.test/a');
  });

  it('is the identity at a host root', () => {
    vi.stubGlobal('__tuturuuuAppBase', '');
    expect(withDocumentAppBase('/ws/tasks/1')).toBe('/ws/tasks/1');
    vi.stubGlobal('__tuturuuuAppBase', undefined);
    expect(withDocumentAppBase('/ws/tasks/1')).toBe('/ws/tasks/1');
  });
});

describe('tasksBrowserApiOptions', () => {
  it('returns undefined when window is unavailable', () => {
    vi.stubGlobal('window', undefined);
    expect(tasksBrowserApiOptions()).toBeUndefined();
  });

  it('defers to the registered tasks app-base resolver on tuturuuu.com/tasks', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://tuturuuu.com' } });
    register('tasks', '/tasks');
    const fetchMock = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ rules: [] })
    );
    vi.stubGlobal('fetch', fetchMock);

    expect(tasksBrowserApiOptions()).toBeUndefined();
    await listWorkspaceTaskBoardCapacityRules(
      'ws-1',
      'board-1',
      tasksBrowserApiOptions()
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/tasks/api/v1/workspaces/ws-1/task-boards/board-1/capacity-rules',
      expect.anything()
    );
  });

  it('keeps window.location.origin outside Tasks', () => {
    vi.stubGlobal('window', { location: { origin: 'https://tuturuuu.com' } });
    expect(tasksBrowserApiOptions()).toEqual({
      baseUrl: 'https://tuturuuu.com',
    });

    register('web', '/web');
    expect(tasksBrowserApiOptions()).toEqual({
      baseUrl: 'https://tuturuuu.com',
    });
  });
});
