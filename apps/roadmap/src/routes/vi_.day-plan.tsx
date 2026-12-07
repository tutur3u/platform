import { createFileRoute } from '@tanstack/react-router';
import { DayPlanPage } from '@tuturuuu/roadmap-core/pages/day-plan.tsx';
import { dayPlanHead } from '@tuturuuu/roadmap-core/pages/day-plan-head.ts';
import { loadDayPlan } from '../day-plan-loader';

/** The Vietnamese staff Day plan: private, like the English one. */
export const Route = createFileRoute('/vi_/day-plan')({
  head: () => dayPlanHead('vi'),
  loader: () => loadDayPlan(),
  gcTime: 0,
  component: () => {
    const { dayPlan, now } = Route.useLoaderData();
    return <DayPlanPage lang="vi" dayPlan={dayPlan} now={now} />;
  },
});
