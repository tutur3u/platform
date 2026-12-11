import { describe, expect, it } from 'vitest';
import { isNavLinkActive } from './nav-link-matching';

describe('isNavLinkActive excludePaths', () => {
  const tasks = {
    title: 'Tasks',
    href: '/ws/tasks',
    aliases: ['/ws/tasks/*', '/ws/boards/*'],
    excludePaths: ['/ws/tasks/new'],
  };

  it('stays active on its own routes and aliases', () => {
    expect(isNavLinkActive(tasks, '/ws/tasks')).toBe(true);
    expect(isNavLinkActive(tasks, '/ws/tasks/task-1')).toBe(true);
    expect(isNavLinkActive(tasks, '/ws/boards/board-1')).toBe(true);
  });

  it('is inactive on an excluded path and below it', () => {
    expect(isNavLinkActive(tasks, '/ws/tasks/new')).toBe(false);
    expect(isNavLinkActive(tasks, '/ws/tasks/new/draft')).toBe(false);
  });

  it('does not treat a sibling with a shared prefix as excluded', () => {
    expect(isNavLinkActive(tasks, '/ws/tasks/newsletter')).toBe(true);
  });
});
