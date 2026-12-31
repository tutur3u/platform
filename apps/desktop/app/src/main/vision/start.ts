import { join } from 'node:path';
import { app } from 'electron';
import { isInBuild } from '../../shared/apps/only-in-dev.ts';
import type { PlannerRules } from '../dev/planner.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { convertHeic } from './heic.ts';
import { VISION } from './layout.ts';
import { visionTable } from './table.ts';
import { Vision } from './vision.ts';

/**
 * Opens nothing yet. It looks at the disk when somebody opens the app. The
 * rules are those of the planner, as Tuturuuu (Dev) has its own.
 */
export function startVision(
  rules: Pick<PlannerRules, 'refused' | 'keychain' | 'places' | 'guard'>
): OwnTable {
  const vision = new Vision({
    places: rules.places(join(app.getPath('userData'), 'Vision Board'), VISION),
    keychain: rules.keychain,
    now: () => new Date(),
    refused: rules.refused,
    copyFailed: () =>
      console.warn('[vision] The copy of today could not be made'),
  });
  // Closing it properly folds the log into the database.
  app.on('will-quit', () => vision.close());
  return rules.guard(visionTable(vision, convertHeic));
}

/** Nothing in a version that doesn't have the app: no call and no file. */
export const visionHere = (
  rules: Parameters<typeof startVision>[0]
): OwnTable[] => (isInBuild('vision') ? [startVision(rules)] : []);
