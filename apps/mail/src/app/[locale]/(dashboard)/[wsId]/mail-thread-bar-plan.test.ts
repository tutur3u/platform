import { expect, it } from 'vitest';
import {
  type MailThreadBarCommand,
  mailThreadBarPlan,
} from './mail-thread-bar-plan';

const ALL: MailThreadBarCommand[] = [
  'reply',
  'reply_all',
  'forward',
  'read',
  'star',
  'labels',
  'preferences',
  'trash',
];

it('gives every command exactly one home at every width', () => {
  for (const control of [32, 44]) {
    for (let width = 280; width <= 1200; width += 20) {
      const plan = mailThreadBarPlan({
        available: new Set(ALL),
        control,
        fixed: 3,
        width,
      });
      expect([...plan.bar, ...plan.more].sort()).toEqual([...ALL].sort());
      const used = (plan.bar.length + 3) * (control + 4) - 4 + 36;
      expect(used, `${width}px with ${control}px controls`).toBeLessThanOrEqual(
        width
      );
    }
  }
});

it('keeps the replies and Delete on the smallest phone', () => {
  const plan = mailThreadBarPlan({
    available: new Set(ALL),
    control: 44,
    fixed: 3,
    width: 320,
  });
  expect(plan.bar).toEqual(['reply', 'reply_all', 'trash']);
  expect(plan.labelled).toBe(false);
});

it('shows every command with words in a desktop pane', () => {
  const plan = mailThreadBarPlan({
    available: new Set(ALL),
    fixed: 3,
    width: 760,
  });
  expect(plan.more).toEqual([]);
  expect(plan.labelled).toBe(true);
});
