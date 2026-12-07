import { createServerFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';
import type { DayPlanState } from '@tuturuuu/roadmap-core/day-plan/model.ts';
import { type DayPlanEnv, readStaffDayPlan } from './day-plan-read';

/**
 * The staff Day plan page's data. Only the private Day plan routes load it;
 * the public documents never import this module (cache-policy.test.ts), so
 * their cached HTML never depends on who is viewing. The viewer's Cookie
 * header is passed to Tasks unread (day-plan-read.ts).
 */
export const loadDayPlan = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ dayPlan: DayPlanState; now: number }> => {
    const now = Date.now();
    try {
      const { env } = await import('cloudflare:workers');
      const dayPlan = await readStaffDayPlan({
        env: env as DayPlanEnv,
        cookie: getRequest().headers.get('cookie'),
        now,
      });
      return { dayPlan, now };
    } catch {
      return { dayPlan: { kind: 'unavailable' }, now };
    }
  }
);
