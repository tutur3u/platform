import { describe, expect, it } from 'vitest';
import {
  isReservedWorkspaceHandle,
  RESERVED_WORKSPACE_HANDLES,
  WORKSPACE_HANDLE_REGEX,
} from '../workspace-handle';

describe('reserved workspace handles', () => {
  it('reserves the workspace routes and every mounted app path', () => {
    for (const handle of [
      'personal',
      'admin',
      'login',
      'tasks',
      'calendar',
      'finance',
      'track',
      'drive',
      'learn',
      'forms',
      'teach',
      'tools',
      'cms',
      'meet',
      'mail',
      'store',
      'apps',
      'roadmap',
      'design',
      'integrations',
    ]) {
      expect(isReservedWorkspaceHandle(handle)).toBe(true);
    }
  });

  it.each(['docs', 'wiki', 'slides', 'sheets', 'p', 's'])(
    'reserves the Office URL segment %s',
    (handle) => {
      expect(isReservedWorkspaceHandle(handle)).toBe(true);
      expect(isReservedWorkspaceHandle(`${handle}-team`)).toBe(false);
    }
  );

  it('matches case-insensitively after trimming', () => {
    expect(isReservedWorkspaceHandle(' Tasks ')).toBe(true);
    expect(isReservedWorkspaceHandle('CALENDAR')).toBe(true);
  });

  it('reserves the public Playground mount without reserving neighboring handles', () => {
    for (const handle of ['playground', 'PLAYGROUND', ' Playground ']) {
      expect(isReservedWorkspaceHandle(handle)).toBe(true);
    }
    for (const handle of [
      'playgroundful',
      'playground-team',
      'my-playground',
    ]) {
      expect(isReservedWorkspaceHandle(handle)).toBe(false);
    }
  });

  it('only reserves whole handles', () => {
    expect(isReservedWorkspaceHandle('tasks-team')).toBe(false);
    expect(isReservedWorkspaceHandle('my-calendar')).toBe(false);
    expect(isReservedWorkspaceHandle('acme')).toBe(false);
  });

  it('lists only lowercase handles that the handle format could produce', () => {
    for (const handle of RESERVED_WORKSPACE_HANDLES) {
      expect(handle).toBe(handle.toLowerCase());
      expect(WORKSPACE_HANDLE_REGEX.test(handle)).toBe(true);
    }
    expect(new Set(RESERVED_WORKSPACE_HANDLES).size).toBe(
      RESERVED_WORKSPACE_HANDLES.length
    );
  });
});
