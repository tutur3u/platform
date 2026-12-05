import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import {
  DOCK_TASKS,
  RESEARCH_TASKS,
  researchProjectNavigation,
  TASK_ROUTES,
} from './navigation';

const items = researchProjectNavigation('en', 'internal', 'lumen');

describe('research navigation', () => {
  it('lists every task route in plain words with an icon and permission', () => {
    expect(items.map((item) => item.id)).toEqual([...RESEARCH_TASKS]);
    expect(items.map((item) => en.nav[item.label])).toEqual([
      'Home',
      'Add data',
      'Review',
      'Explore',
      'Quality',
      'Sessions',
      'Settings',
    ]);
    for (const item of items) {
      expect(item.icon).toBeTruthy();
      expect(item.permissions).toEqual(['research_app']);
      expect(item.href).toBe(`/en/internal/lumen/${item.id}`);
    }
  });

  it('routes every task to its own page', () => {
    for (const id of RESEARCH_TASKS)
      expect(TASK_ROUTES[id]).toBe(`/$locale/$wsId/$projectId/${id}`);
  });

  it('keeps the phone dock within the shared five-slot limit with More', () => {
    expect(DOCK_TASKS.length + 1).toBeLessThanOrEqual(5);
  });
});
