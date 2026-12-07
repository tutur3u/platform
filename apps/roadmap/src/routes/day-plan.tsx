import { createFileRoute } from '@tanstack/react-router';
import { DayPlanPage } from '@tuturuuu/roadmap-core/pages/day-plan.tsx';
import { dayPlanHead } from '@tuturuuu/roadmap-core/pages/day-plan-head.ts';
import { loadDayPlan } from '../day-plan-loader';

/** The staff Day plan: private, read from Tasks with the viewer's session. */
export const Route = createFileRoute('/day-plan')({
  head: () => dayPlanHead('en'),
  loader: () => loadDayPlan(),
  // Every visit asks Tasks again; a signed-out tab never shows a kept plan.
  gcTime: 0,
  component: () => {
    const { dayPlan, now } = Route.useLoaderData();
    return <DayPlanPage lang="en" dayPlan={dayPlan} now={now} />;
  },
});
