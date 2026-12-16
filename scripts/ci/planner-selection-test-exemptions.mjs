import { productionPublicationExemptions } from '../../tuturuuu.ci.ts';

// Planner selection tests still exercise how the planner selects these apps.
// Their exemptions hold them from the planner, which publishes nothing, so a
// test lifts the records of the apps it selects. node --test runs each file in
// its own process, so the lift stays inside the importing file.
export function liftPlannerSelectionExemptions(apps) {
  for (const app of apps) {
    if (!Object.hasOwn(productionPublicationExemptions, app))
      throw new Error(`${app} has no production publication exemption`);
    delete productionPublicationExemptions[app];
  }
}
