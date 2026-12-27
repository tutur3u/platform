import type { TestContext } from 'node:test';
import { settle } from './profile-fixtures.ts';

export type Asked = { url: string; init: RequestInit };

/**
 * Lets the time pass at once, and says how much was asked by then. The clock
 * may be `behind` the timers.
 */
export function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = Math.ceil(performance.now());
  t.mock.method(performance, 'now', () => now);
  return async (ms: number, asked: Asked[], behind = 0) => {
    now += ms - behind;
    t.mock.timers.tick(ms);
    await settle();
    return asked.length;
  };
}
