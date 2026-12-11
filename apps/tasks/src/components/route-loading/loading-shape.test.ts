import { describe, expect, it } from 'vitest';
import {
  rendersInWorkspaceShell,
  tasksLoadingShape,
  tasksPathSegments,
} from './loading-shape';

describe('tasksPathSegments', () => {
  it.each([
    ['/en/ws/boards/b1', ['ws', 'boards', 'b1']],
    ['/vi/ws', ['ws']],
    ['/ws/tasks/?task=1#x', ['ws', 'tasks']],
    ['//ws//cycles', ['ws', 'cycles']],
    ['/', []],
    ['/en', []],
  ])('normalizes %s', (pathname, segments) => {
    expect(tasksPathSegments(pathname)).toEqual(segments);
  });
});

describe('tasksLoadingShape', () => {
  it.each([
    ['/ws/boards/b1', 'board'],
    ['/en/ws/boards', 'board'],
    ['/ws/tasks', 'board'],
    ['/ws/tasks/boards/b1', 'board'],
    ['/vi/ws/tasks/task-1', 'board'],
    ['/ws', 'board'],
    ['/ws/tasks/new', 'composer'],
    ['/ws/calendar', 'calendar'],
    ['/ws/cycles', 'list'],
    ['/ws/cycles/planning', 'list'],
    ['/ws/progress/overview', 'list'],
    ['/ws/goals', 'list'],
    ['/ws/analytics', 'list'],
    ['/ws/leaderboard', 'list'],
  ] as const)('gives %s the %s shape', (pathname, shape) => {
    expect(tasksLoadingShape(pathname)).toBe(shape);
  });
});

describe('rendersInWorkspaceShell', () => {
  it.each(['/ws/boards/b1', '/en/personal/cycles', '/internal/tasks'])(
    'keeps the shell for %s',
    (pathname) => {
      expect(rendersInWorkspaceShell(pathname)).toBe(true);
    }
  );

  it.each([
    '/',
    '/en',
    '/login',
    '/vi/login',
    '/verify-token',
    '/shared/task/abc',
    '/en/shared/task-boards/code',
    '/task-link-preview',
  ])('replaces the whole page for %s', (pathname) => {
    expect(rendersInWorkspaceShell(pathname)).toBe(false);
  });
});
