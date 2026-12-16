import { productionPublicationExemptions } from '../../tuturuuu.ci.ts';

// Apps whose planner selection logic tests still exercise. Their exemptions
// hold them from the planner, which publishes nothing, so a test that checks
// how the planner selects them lifts those records first.
export const PLANNER_SELECTION_APPS = Object.freeze([
  'tasks',
  'mastermind',
  'meet',
  'coordination',
  'cron-control',
  'devbox-control',
  'deploy-coordinator',
]);

export function liftPlannerSelectionExemptions() {
  for (const app of PLANNER_SELECTION_APPS)
    delete productionPublicationExemptions[app];
}
